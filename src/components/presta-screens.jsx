import { useState, useEffect, useRef } from "react";
import { supabase } from "../lib/supabase.js";
import { enregistrerDocument, enregistrerReference, maPhoto, deposerPhoto } from "../lib/documents.js";
import { VALIDATION_PRESTA } from "../constants/editeur.js";
import { C, font, r } from "../constants/colors.js";
import { ABONNEMENTS_PRESTA, prixClient, formatE, prixPlan, formatMontant, TAUX_COTISATIONS, regimeDuMetier, tauxCotisations, pourcentage } from "../constants/plans.js";
import { SECTORS, METIERS, METIERS_TARIFS, DOCS_REQUIS, docsRequisPour, JOURS, PLAGES, LANGUES_LIST, NIVEAUX, COMPETENCES_PAR_SECTEUR, COMPETENCES_PAR_METIER, niveauGlobal, experienceGlobale } from "../constants/data.js";
import { MAX_REFERENCES, referenceVivante, statutAffiche } from "../../api/_references_regles.js";
import { titresNonCouverts, metiersDeclares, casierExige, casierValide } from "../../api/_qualifications.js";
import { Btn, Badge, Input, StepHeader, Select, IbanInput, LaunchBadge, fetchOffreLancement, AddressAutocomplete, formatPhone, showToast, showConfirm, BlocPropositionResolution, ouvrirFacture, BoutonFacturesDuMois, checkIban } from "./ui.jsx";
import { fenetrePointage, fenetrePartagePosition, finPrestationMs, dateDuJourFr } from "../../api/_temps.js";
import { joursCouverts } from "../../api/_creneaux.js";
import { libellePeriode } from "../lib/periode.js";
import { joursAbsents } from "../../api/_absences.js";
import { libelleReport } from "../../api/_report.js";
import { prixHeuresSupp, joursFactures, tarifSuppFixe } from "../../api/_heures_supp.js";
import { nombreDeJours } from "../../api/_montant.js";
import { manquesCv, metiersSansExperience, nettoyerCv, CV_LIMITES } from "../../api/_cv.js";
import { debutLocalMs, prochainePrestation } from "../lib/prochaine-prestation.js";
import { MONTANT_MIN, PLAFOND_MOIS_PAR_AN, PARRAINAGE_FILLEULS } from "../../api/_invitation_regles.js";
import { InfoQualificationMetier } from "./qualification-metier.jsx";

// Quota mensuel de la formule Premium, depuis la seule liste qui fasse foi.
const quotaPremium = () => ABONNEMENTS_PRESTA.find(p => p.id === "premium")?.missions ?? 8;

// Mêmes formats que ceux qu'accepte le bucket `Documents` (allowed_mime_types :
// PDF, JPEG, PNG, HEIC/HEIF). Le WebP était proposé ici et refusé par le
// stockage : le prestataire recevait une erreur d'envoi sans comprendre pourquoi.
const ACCEPTED_TYPES = new Set(["application/pdf","image/jpeg","image/jpg","image/png","image/heic","image/heif"]);
const ACCEPTED_EXTS  = new Set(["pdf","jpg","jpeg","png","heic","heif"]);
const ACCEPT_ATTR    = ".pdf,.jpg,.jpeg,.png,.heic,.heif";
const PENDING_DOCS_KEY = 'jober_pending_docs_v1';

// Ce que le prestataire perçoit réellement : tarif × heures × jours.
//
// Six copies d'une même formule privilégiaient `montant_total`, qui porte ce que le
// CLIENT a payé — frais de service d'ALANE compris. Tous les montants affichés au
// prestataire étaient donc surévalués : son revenu du mois, sa fiche de fin de
// prestation, son historique, ses totaux, et jusqu'à son export comptable. Pour un
// auto-entrepreneur qui déclare son chiffre d'affaires à partir de cet export, cela
// revenait à déclarer un revenu jamais encaissé.
//
// Les heures réellement effectuées priment sur les heures prévues.
// Volontairement non exportée : exporter une fonction depuis un fichier de
// composants casse le rafraîchissement à chaud (react-refresh).
// Libellés des états de versement — une seule source.
//
// L'historique des revenus affichait « Versé » EN DUR sous chaque montant,
// quel que soit l'état réel. Un prestataire lisait donc « Versé » sous une
// somme programmée pour dans deux jours, retenue au titre de l'article 7.4, ou
// dont le virement avait échoué.
//
// Sur un écran qui parle d'argent, annoncer un versement qui n'a pas eu lieu
// n'est pas un raccourci d'affichage : c'est ce qui fait qu'on ne réclame pas
// une somme qu'on croit reçue.
const ETATS_VERSEMENT = {
  pending:     "en attente",
  processing:  "en cours",
  transferred: "versé",
  held:        "retenu",
  failed:      "bloqué",
};

function montantPrestataire(m) {
  // Une prestation clôturée porte le montant exact qui lui sera versé, figé par
  // le serveur (`payout_amount`). Il fait foi : le recalcul ci-dessous ignore le
  // plafonnement des heures appliqué quand un décalage d'horaire n'a jamais été
  // arbitré, et afficherait donc plus que ce que le prestataire touchera.
  if (m?.payout_amount != null) return Number(m.payout_amount);
  const heures = Number(m?.actual_hours ?? m?.hours ?? 0);
  const tarif  = Number(m?.tarif_horaire || 0);
  const jours  = (m?.date_debut && m?.date_fin)
    ? Math.max(1, Math.round((new Date(m.date_fin) - new Date(m.date_debut)) / 86400000) + 1)
    : 1;
  // Une prolongation acceptée est payée au tarif que le prestataire a annoncé,
  // pas au tarif de la commande. Même découpage que `partHoraire` dans
  // api/_cloture.js, qui fait foi : les deux doivent rester alignés.
  const supp = Math.min(heures, Math.max(0, Number(m?.extra_hours_appliquees) || 0));
  const tarifSupp = Number(m?.extra_hours_tarif) > 0 ? Number(m.extra_hours_tarif) : tarif;
  // Heures ajoutées à certaines journées (06/10/2026) : un montant à part.
  const ajout = Math.max(0, Number(m?.montant_heures_ajoutees) || 0);
  return Math.round((((heures - supp) * tarif + supp * tarifSupp) * jours + ajout) * 100) / 100;
}

function validateDocSync(file) {
  const ext = file.name ? file.name.split(".").pop().toLowerCase() : "";
  if (!ACCEPTED_TYPES.has(file.type) && !ACCEPTED_EXTS.has(ext)) {
    return "Format non accepté — envoyez un PDF ou une photo (JPG, PNG, HEIC).";
  }
  if (file.size > 10 * 1024 * 1024) return "Fichier trop lourd (max 10 Mo).";
  if (file.size < 1 * 1024) return "Fichier trop petit — vérifiez que c'est le bon document.";
  return null;
}

async function validateDoc(file, typeDoc) {
  const ext = file.name.split(".").pop().toLowerCase();
  if (!ACCEPTED_TYPES.has(file.type) && !ACCEPTED_EXTS.has(ext)) {
    return "Format non accepté — envoyez un PDF ou une photo (JPG, PNG, HEIC).";
  }
  if (file.size > 10 * 1024 * 1024) return "Fichier trop lourd (max 10 Mo).";
  if (file.size < 1 * 1024) return "Fichier trop petit — vérifiez que c'est le bon document.";

  if (file.type === "application/pdf" || ext === "pdf") {
    try {
      const buf = await file.slice(0, 5).arrayBuffer();
      const header = String.fromCharCode(...new Uint8Array(buf));
      if (!header.startsWith("%PDF")) return "PDF corrompu ou illisible — régénérez-le ou envoyez une photo du document.";
    } catch { /* ignore — laisser passer si ArrayBuffer indisponible */ }
    return null;
  }

  // Pas de test <img> BLOQUANT : URL.createObjectURL échoue silencieusement sur
  // iOS Safari pour les photos de la pellicule (HEIC déguisés en JPEG, Live
  // Photos…). Les vérifications type/taille sont suffisantes ; le serveur
  // rejette les fichiers invalides.
  //
  // LA PHOTO DE PROFIL FAIT EXCEPTION (16/09/2026), et seulement elle.
  //
  // C'est la seule pièce que le CLIENT verra, sur son palier, pour reconnaître
  // la personne qui sonne. Une vignette de 120 pixels ne sert à rien là.
  //
  // Le contrôle est donc tenté, mais il NE BLOQUE JAMAIS S'IL NE PEUT PAS
  // S'EXÉCUTER : sur les appareils où le décodage échoue, on laisse passer.
  // Un contrôle qui refuse quand il ne sait pas empêcherait la moitié des
  // prestataires iPhone de déposer leur dossier — et c'est exactement le piège
  // que le commentaire ci-dessus documentait.
  //
  // Il ne porte que sur les DIMENSIONS. Pas de netteté, pas de luminosité : une
  // heuristique de « qualité » fondée sur la clarté de l'image écarterait les
  // peaux foncées, ce qui serait discriminatoire — et faux. La qualité se juge
  // à l'œil, par le back-office, à côté de la pièce d'identité.
  if (typeDoc === "photo") {
    const dimensions = await dimensionsImage(file);
    if (dimensions && (dimensions.largeur < PHOTO_MIN_PX || dimensions.hauteur < PHOTO_MIN_PX)) {
      return `Photo trop petite (${dimensions.largeur}×${dimensions.hauteur} px). `
           + `Il en faut au moins ${PHOTO_MIN_PX}×${PHOTO_MIN_PX} : c'est cette photo que vos clients verront pour vous reconnaître.`;
    }
  }

  return null;
}

/** Côté le plus court exigé d'une photo de profil. */
const PHOTO_MIN_PX = 400;

/**
 * Les dimensions d'une image, ou `null` si le navigateur ne sait pas la lire.
 *
 * `null` ne veut pas dire « mauvaise » : il veut dire « je ne sais pas ». Les
 * appelants doivent laisser passer dans ce cas.
 */
async function dimensionsImage(file) {
  try {
    const src = await lireEnDataUrl(file);
    return await new Promise((resolve) => {
      const img = new Image();
      // Une image qui ne se charge pas en trois secondes ne se chargera pas :
      // sans ce garde-fou, le dépôt resterait bloqué sur « Envoi… ».
      const minuteur = setTimeout(() => resolve(null), 3000);
      img.onload = () => { clearTimeout(minuteur); resolve({ largeur: img.naturalWidth, hauteur: img.naturalHeight }); };
      img.onerror = () => { clearTimeout(minuteur); resolve(null); };
      img.src = src;
    });
  } catch (e) {
    console.error("[document] dimensions illisibles :", e.message);
    return null;
  }
}

/**
 * Le fichier en adresse `data:`. PAS `URL.createObjectURL` : la politique de
 * sécurité du site (img-src, vercel.json) n'autorise pas les adresses `blob:`,
 * et l'image ne se chargeait jamais. Le contrôle des 400 px, qui laisse passer
 * quand il ne sait pas lire, laissait donc TOUT passer en production
 * (constaté en recette le 30/09/2026, e2e/27).
 */
function lireEnDataUrl(file) {
  return new Promise((resolve, reject) => {
    const lecteur = new FileReader();
    lecteur.onload = () => resolve(lecteur.result);
    lecteur.onerror = () => reject(lecteur.error || new Error("fichier illisible"));
    lecteur.readAsDataURL(file);
  });
}

function ContractModal({ title, contractText, onSign, onClose }) {
  const [accepted, setAccepted] = useState(false);
  return (
    <div style={{ position:"fixed", overflowY:"auto", top:0, left:0, right:0, bottom:0, background:"rgba(0,0,0,0.85)", zIndex:9999, display:"flex", alignItems:"safe center", justifyContent:"safe center" }}>
      <div style={{ background:"#0D1B3E", borderRadius:20, padding:24, margin:20, maxWidth:560, width:"100%", maxHeight:"80vh", display:"flex", flexDirection:"column" }}>
        <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center", marginBottom:16, flexShrink:0 }}>
          <h3 style={{ color:C.violet, fontSize:16, fontWeight:800, margin:0, fontFamily:font.display }}>{title}</h3>
          <button onClick={onClose} style={{ background:"transparent", border:"none", color:C.textSub, cursor:"pointer", fontSize:20, lineHeight:1, padding:"0 4px" }}>×</button>
        </div>
        <div style={{ overflowY:"auto", flex:1, marginBottom:16, WebkitOverflowScrolling:"touch" }}>
          <pre style={{ color:C.textSub, fontSize:13, lineHeight:1.7, whiteSpace:"pre-wrap", fontFamily:"inherit", margin:0 }}>{contractText}</pre>
        </div>
        <div style={{ flexShrink:0 }}>
          <label style={{ display:"flex", alignItems:"flex-start", gap:10, cursor:"pointer", marginBottom:16 }}>
            <div onClick={()=>setAccepted(v=>!v)} style={{ width:20, height:20, borderRadius:5, border:`2px solid ${accepted ? C.violet : "#334"}`, background: accepted ? C.violet : "transparent", flexShrink:0, display:"flex", alignItems:"center", justifyContent:"center", cursor:"pointer", transition:"all 0.15s", marginTop:1 }}>
              {accepted && <span style={{ color:"#fff", fontSize:13, fontWeight:800, lineHeight:1 }}>✓</span>}
            </div>
            <span style={{ color:C.textSub, fontSize:13, lineHeight:1.5 }}>J'ai lu et j'accepte les termes de ce contrat</span>
          </label>
          <button
            disabled={!accepted}
            onClick={()=>{ if(accepted) onSign(new Date().toISOString()); }}
            style={{ width:"100%", padding:"14px", borderRadius:12, border:"none", background:C.violet, color:"#fff", fontWeight:800, fontSize:15, cursor:accepted?"pointer":"not-allowed", opacity:accepted?1:0.4, fontFamily:"inherit", transition:"opacity 0.15s" }}>
            Signer électroniquement →
          </button>
        </div>
      </div>
    </div>
  );
}



// ── Se faire remplacer (CGPS art. 9) ────────────────────────────────────────
//
// Un salarié ne peut jamais envoyer quelqu'un à sa place ; un prestataire de
// services le peut, parce que le contrat porte sur un service et non sur sa
// personne. Ce droit figurait dans les CGPS sans exister dans le produit : la
// seule issue était l'annulation, qui renvoyait la prestation à la place de
// marché sans que le sortant n'ait son mot à dire.
//
// Le sortant choisit dans une liste fermée, il ne saisit pas d'identifiant : le
// serveur ne propose que des professionnels du bon métier, libres sur le créneau
// et dont le tarif tient dans la commande.
// Déclarer l'absence d'une journée d'une série (23/12/2026) : la journée est rendue
// au client, et ni versée ni comptée au quota. Règles : api/_absences.js.
function AbsenceModal({ mission, onClose, onDeclaree }) {
  const absents = joursAbsents(mission).map(e => e.jour);
  const tous = joursCouverts(mission);
  const aujourdHui = dateDuJourFr();
  const possibles = tous.filter((j, i) => i > 0 && j >= aujourdHui && !absents.includes(j));
  const [choisi, setChoisi] = useState(possibles[0] || "");
  const [envoi, setEnvoi] = useState(false);
  const jourFr = (j) => new Date(`${j}T12:00:00Z`).toLocaleDateString("fr-FR", { weekday:"long", day:"numeric", month:"long", timeZone:"Europe/Paris" });
  const majuscule = (t) => t.charAt(0).toUpperCase() + t.slice(1);
  const declarer = async () => {
    if (!choisi || envoi) return;
    if (!await showConfirm(`Signaler que vous n'assurerez pas la journée du ${jourFr(choisi)} ? Cette journée sera remboursée au client et ne vous sera pas versée.`)) return;
    setEnvoi(true);
    try {
      const { data: sd } = await supabase.auth.getSession();
      const r = await fetch("/api/missions", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Authorization": `Bearer ${sd?.session?.access_token || ""}` },
        body: JSON.stringify({ action: "declarer_absence", mission_id: mission.id, jour: choisi }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) { showToast(j.error || "La journée n'a pas pu être signalée.", "error"); setEnvoi(false); return; }
      onDeclaree(choisi);
    } catch (e) {
      console.error("[absence] déclaration impossible :", e?.message);
      showToast("Envoi impossible — vérifiez votre connexion.", "error");
      setEnvoi(false);
    }
  };
  return (
    <div style={{ position:"fixed", overflowY:"auto", inset:0, background:"rgba(0,0,0,0.85)", zIndex:9999, display:"flex", alignItems:"safe center", justifyContent:"safe center" }}>
      <div style={{ background:"#0D1B3E", borderRadius:20, padding:24, margin:20, maxWidth:480, width:"100%" }}>
        <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center", marginBottom:6 }}>
          <h3 style={{ color:C.violet, fontSize:16, fontWeight:800, margin:0, fontFamily:font.display }}>Signaler une journée non assurée</h3>
          <button onClick={onClose} style={{ background:"transparent", border:"none", color:C.textSub, cursor:"pointer", fontSize:20, lineHeight:1, padding:"0 4px" }}>×</button>
        </div>
        <div style={{ color:C.textSub, fontSize:12, lineHeight:1.6, marginBottom:14 }}>
          Vous ne pourrez pas assurer une journée de cette prestation ? Signalez-la dès que possible :
          le client est prévenu et cette journée lui est remboursée. Elle ne vous est pas versée et ne compte pas
          dans votre quota. Les autres journées sont maintenues.
        </div>
        {possibles.length === 0 ? (
          <div style={{ color:C.textSub, fontSize:13, textAlign:"center", padding:"12px 0" }}>Aucune journée à venir ne peut être déclarée.</div>
        ) : (
          <div style={{ display:"flex", flexDirection:"column", gap:6, marginBottom:16, maxHeight:"45vh", overflowY:"auto" }}>
            {possibles.map(j => (
              <button key={j} onClick={() => setChoisi(j)}
                style={{ textAlign:"left", padding:"11px 12px", borderRadius:10, cursor:"pointer", fontFamily:"inherit", fontSize:13,
                         border:`1px solid ${choisi===j ? C.violet : "rgba(255,255,255,0.12)"}`, background: choisi===j ? "rgba(124,111,224,0.15)" : "transparent", color:C.text }}>
                {majuscule(jourFr(j))}{j === aujourdHui ? " (aujourd'hui)" : ""}
              </button>
            ))}
          </div>
        )}
        <button onClick={declarer} disabled={!choisi || envoi}
          style={{ width:"100%", padding:"12px", borderRadius:10, border:"none", background: choisi && !envoi ? C.violet : "rgba(255,255,255,0.1)", color:"#fff", fontWeight:800, fontSize:13, cursor: choisi && !envoi ? "pointer" : "default", fontFamily:"inherit" }}>
          {envoi ? "Envoi…" : "Confirmer"}
        </button>
      </div>
    </div>
  );
}

function RemplacementModal({ missionId, onClose, onEnvoye }) {
  const [candidats, setCandidats] = useState(null);   // null = chargement
  const [erreur, setErreur]       = useState(null);
  const [choisi, setChoisi]       = useState(null);
  const [motif, setMotif]         = useState("");
  const [envoi, setEnvoi]         = useState(false);

  useEffect(() => {
    let vivant = true;
    (async () => {
      try {
        const { data: sd } = await supabase.auth.getSession();
        const r = await fetch("/api/missions", {
          method: "POST",
          headers: { "Content-Type": "application/json", "Authorization": `Bearer ${sd?.session?.access_token || ""}` },
          body: JSON.stringify({ action: "remplacants_possibles", mission_id: missionId }),
        });
        const j = await r.json().catch(() => ({}));
        if (!vivant) return;
        if (!r.ok) { setErreur(j.error || "Liste indisponible."); setCandidats([]); return; }
        setCandidats(Array.isArray(j.candidats) ? j.candidats : []);
      } catch {
        if (vivant) { setErreur("Connexion impossible."); setCandidats([]); }
      }
    })();
    return () => { vivant = false; };
  }, [missionId]);

  const envoyer = async () => {
    if (!choisi || envoi) return;
    setEnvoi(true);
    try {
      const { data: sd } = await supabase.auth.getSession();
      const r = await fetch("/api/missions", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Authorization": `Bearer ${sd?.session?.access_token || ""}` },
        body: JSON.stringify({ action: "proposer_remplacant", mission_id: missionId, remplacant_id: choisi, motif: motif.trim() || null }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) { showToast(j.error || "La demande n'a pas pu être envoyée."); setEnvoi(false); return; }
      onEnvoye();
    } catch {
      showToast("Envoi impossible — vérifiez votre connexion.");
      setEnvoi(false);
    }
  };

  return (
    <div style={{ position:"fixed", overflowY:"auto", inset:0, background:"rgba(0,0,0,0.85)", zIndex:9999, display:"flex", alignItems:"safe center", justifyContent:"safe center" }}>
      <div style={{ background:"#0D1B3E", borderRadius:20, padding:24, margin:20, maxWidth:520, width:"100%", maxHeight:"85vh", display:"flex", flexDirection:"column" }}>
        <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center", marginBottom:6, flexShrink:0 }}>
          <h3 style={{ color:C.violet, fontSize:16, fontWeight:800, margin:0, fontFamily:font.display }}>Me faire remplacer</h3>
          <button onClick={onClose} style={{ background:"transparent", border:"none", color:C.textSub, cursor:"pointer", fontSize:20, lineHeight:1, padding:"0 4px" }}>×</button>
        </div>
        <div style={{ color:C.textSub, fontSize:12, lineHeight:1.6, marginBottom:14, flexShrink:0 }}>
          Vous proposez à un confrère indépendant de reprendre cette prestation.
          Le remplacement n&apos;a lieu que si <strong style={{ color:C.text }}>le confrère et le client
          l&apos;acceptent tous les deux</strong>. Tant que ce n&apos;est pas le cas, la prestation
          reste à votre charge. Vous restez responsable de la bonne exécution devant le client.
        </div>

        <div style={{ overflowY:"auto", flex:1, marginBottom:14, WebkitOverflowScrolling:"touch" }}>
          {candidats === null && <div style={{ color:C.textSub, fontSize:13, textAlign:"center", padding:"20px 0" }}>Recherche de confrères disponibles…</div>}
          {candidats !== null && candidats.length === 0 && (
            <div style={{ background:"rgba(255,255,255,0.04)", borderRadius:10, padding:"14px 12px", textAlign:"center" }}>
              <div style={{ color:C.text, fontSize:13, fontWeight:700, marginBottom:4 }}>Aucun confrère disponible</div>
              <div style={{ color:C.textSub, fontSize:12, lineHeight:1.5 }}>
                {erreur || "Personne ne correspond au métier et au créneau pour l'instant. Vous pouvez réessayer plus tard ou annuler la prestation."}
              </div>
            </div>
          )}
          {(candidats || []).map(c => (
            <button key={c.id} onClick={() => setChoisi(c.id)}
              style={{ width:"100%", textAlign:"left", display:"flex", alignItems:"center", gap:12, padding:"11px 12px", marginBottom:8, borderRadius:12, cursor:"pointer", fontFamily:"inherit",
                       border:`1px solid ${choisi===c.id ? C.violet : "rgba(255,255,255,0.12)"}`,
                       background: choisi===c.id ? "rgba(124,111,224,0.15)" : "rgba(255,255,255,0.03)" }}>
              <div style={{ width:34, height:34, borderRadius:"50%", background:C.violet, color:"#fff", display:"flex", alignItems:"center", justifyContent:"center", fontWeight:800, fontSize:14, flexShrink:0 }}>
                {(c.prenom || "?").slice(0,1).toUpperCase()}
              </div>
              <div style={{ flex:1, minWidth:0 }}>
                <div style={{ color:C.text, fontWeight:700, fontSize:13 }}>{c.prenom}{c.initiale ? ` ${c.initiale}.` : ""}</div>
                <div style={{ color:C.textSub, fontSize:11 }}>{c.metier || "Professionnel qualifié"}{c.note ? ` · ★ ${Number(c.note).toFixed(1)}` : ""}</div>
              </div>
              {choisi===c.id && <span style={{ color:C.violet, fontWeight:800, fontSize:16 }}>✓</span>}
            </button>
          ))}
        </div>

        {candidats !== null && candidats.length > 0 && (
          <div style={{ flexShrink:0 }}>
            <textarea value={motif} onChange={e => setMotif(e.target.value.slice(0, 500))}
              placeholder="Motif communiqué au client (facultatif) — ex. empêchement familial"
              rows={2}
              style={{ width:"100%", padding:"10px 12px", borderRadius:10, border:"1px solid rgba(255,255,255,0.12)", background:"rgba(255,255,255,0.04)", color:C.text, fontSize:13, fontFamily:"inherit", resize:"vertical", marginBottom:12 }} />
            <button disabled={!choisi || envoi} onClick={envoyer}
              style={{ width:"100%", padding:"13px", borderRadius:12, border:"none", background:C.violet, color:"#fff", fontWeight:800, fontSize:15, fontFamily:"inherit",
                       cursor:(!choisi||envoi)?"not-allowed":"pointer", opacity:(!choisi||envoi)?0.4:1 }}>
              {envoi ? "Envoi…" : "Proposer ce remplaçant →"}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

function haversineKm(lat1, lon1, lat2, lon2) {
  const R = 6371;
  const dLat = (lat2-lat1)*Math.PI/180;
  const dLon = (lon2-lon1)*Math.PI/180;
  const a = Math.sin(dLat/2)**2 + Math.cos(lat1*Math.PI/180)*Math.cos(lat2*Math.PI/180)*Math.sin(dLon/2)**2;
  return +(R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1-a))).toFixed(1);
}

function DocRowItem({ doc, isSent, isVerified, onUploaded }) {
  const [renewed, setRenewed] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState(null);
  const [pendingFile, setPendingFile] = useState(null);
  const fileInputRef = useRef(null);
  // Trois états distincts. « Envoyé » n'est pas « validé » : le backoffice doit
  // encore examiner le document, et il peut le refuser. Un document renvoyé
  // (renewed) repart toujours en attente de vérification.
  const sent     = isSent || renewed;
  const verified = isVerified && !renewed;

  // Étape 1 : sélection du fichier — AUCUN réseau, juste stocker le fichier en mémoire.
  // iOS ne peut pas interférer avec des opérations purement locales.
  const handleFileChange = (e) => {
    const file = e.target.files?.[0];
    if (fileInputRef.current) fileInputRef.current.value = "";
    if (!file) return;
    const validErr = validateDocSync(file);
    if (validErr) { setUploadError(validErr); return; }
    setUploadError(null);
    setPendingFile(file);
  };

  // Étape 2 : envoi — déclenché par un clic bouton, contexte réseau normal (pas file-picker).
  // iOS ne restreint PAS les fetch initiés depuis un événement click standard.
  const handleSend = async () => {
    if (!pendingFile) return;
    const file = pendingFile;
    setPendingFile(null);
    setUploading(true);
    setUploadError(null);
    try {
      const { data: sd } = await supabase.auth.getSession();
      const at = sd?.session?.access_token || "";
      let userId;
      try { userId = JSON.parse(atob(at.split(".")[1].replace(/-/g,"+").replace(/_/g,"/")))?.sub; } catch { /* JWT illisible → userId reste undefined, rejeté juste après */ }
      if (!userId || !at) throw new Error("Session expirée — reconnectez-vous.");

      // Nom stable par (prestataire, type) : un remplacement écrase le fichier
      // précédent au lieu d'en accumuler. Pas d'extension : le Content-Type stocké
      // suffit à l'affichage (les URLs signées du BO ignorent l'extension).
      const storagePath = `${userId}/${doc.id}`;
      const SB_URL = import.meta.env.VITE_SUPABASE_URL;
      const SB_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY;

      // Storage upload — x-upsert écrase le fichier existant (même chemin)
      const upRes = await fetch(`${SB_URL}/storage/v1/object/Documents/${storagePath}`, {
        method: "POST",
        headers: { "Authorization": `Bearer ${at}`, "apikey": SB_KEY, "x-upsert": "true", "Content-Type": file.type || "application/octet-stream" },
        body: file,
      });
      if (!upRes.ok) {
        const err = await upRes.json().catch(() => ({}));
        throw new Error("Erreur upload: " + (err.message || err.error || upRes.status));
      }

      // La ligne en base est écrite par le serveur (voir src/lib/documents.js) :
      // l'upsert du navigateur était refusé par la base à chaque dépôt.
      try {
        await enregistrerDocument(doc.id, { renouvellement: true });
      } catch (e) {
        // Réessayé à la prochaine ouverture de l'espace, si c'est le réseau qui a lâché.
        try {
          const pending = JSON.parse(localStorage.getItem(PENDING_DOCS_KEY)||'[]');
          pending.push({ uid: userId, type: doc.id, sp: storagePath });
          localStorage.setItem(PENDING_DOCS_KEY, JSON.stringify(pending));
        } catch { /* localStorage indisponible (Safari privé) → pas de réessai, l'erreur ci-dessous suffit */ }
        throw e;
      }
      setRenewed(true);
      onUploaded?.(doc.id);
    } catch (err) {
      setUploadError(err?.message || "Erreur lors de l'envoi. Réessayez.");
    } finally {
      setUploading(false);
    }
  };

  return (
    <div style={{ marginBottom:8 }}>
      <div style={{ background:"#0D1B3E", borderRadius:13, padding:"12px", display:"flex", gap:10, alignItems:"center", border:`1px solid ${uploadError?C.danger+"60":verified?C.border:C.accent+"30"}` }}>
        <input ref={fileInputRef} type="file" accept={ACCEPT_ATTR} style={{ display:"none" }} onChange={handleFileChange} />
        <div style={{ width:38, height:38, borderRadius:10, background:verified?`${C.success}18`:`${C.accent}15`, display:"flex", alignItems:"center", justifyContent:"center", fontSize:16 }}>{doc.icon}</div>
        <div style={{ flex:1 }}>
          <div style={{ fontWeight:700, color:C.text, fontSize:12 }}>{doc.label}</div>
          <div style={{ color:verified?C.success:(pendingFile||sent?C.accentGold:C.textSub), fontSize:11, fontWeight:verified?700:400 }}>
            {verified ? "✓ Validé"
              : pendingFile ? (pendingFile.name||"Fichier prêt")
              : sent ? "⏳ En cours de vérification"
              : (doc.required===false?"Recommandé":"En attente")}
          </div>
        </div>
        <div style={{ display:"flex", gap:6, alignItems:"center" }}>
          {!pendingFile && (
            <button onClick={()=>{ setUploadError(null); fileInputRef.current?.click(); }} disabled={uploading}
              style={{ padding:"4px 10px", borderRadius:8, border:`1px solid ${C.violet}`, background:"transparent", color:C.violet, fontSize:10, fontWeight:700, cursor:"pointer", fontFamily:"inherit" }}>
              {sent ? "Remplacer" : "+ Charger"}
            </button>
          )}
          {pendingFile && !uploading && (
            <>
              <button onClick={handleSend}
                style={{ padding:"4px 10px", borderRadius:8, border:"none", background:C.violet, color:"#fff", fontSize:10, fontWeight:700, cursor:"pointer", fontFamily:"inherit" }}>
                Envoyer
              </button>
              <button onClick={()=>setPendingFile(null)}
                style={{ padding:"4px 8px", borderRadius:8, border:`1px solid ${C.border}`, background:"transparent", color:C.textSub, fontSize:10, cursor:"pointer", fontFamily:"inherit" }}>
                ✕
              </button>
            </>
          )}
          {uploading && <span style={{ fontSize:10, color:C.textSub }}>Envoi…</span>}
          {verified && !pendingFile && (
            <Badge color={C.success} small>OK</Badge>
          )}
          {sent && !verified && !pendingFile && (
            <Badge color={C.accentGold} small>À vérifier</Badge>
          )}
          {!sent && !pendingFile && (
            <Badge color={doc.required===false?C.textSub:C.accent} small>{doc.required===false?"Optionnel":"Requis"}</Badge>
          )}
        </div>
      </div>
      {uploadError && (
        <div style={{ background:`${C.danger}15`, border:`1px solid ${C.danger}44`, borderRadius:8, padding:"6px 10px", marginTop:4, fontSize:11, color:C.danger, fontWeight:600 }}>
          ⚠️ {uploadError}
        </div>
      )}
    </div>
  );
}

export function DocUploadCard({ doc, value, onChange, required }) {
  const [uploading, setUploading] = useState(false);
  const [uploadErr, setUploadErr] = useState(null);
  const inputRef = useRef(null);
  const loaded = !!value;

  const handleFile = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadErr(null);
    const validErr = await validateDoc(file, doc.id);
    if (validErr) { setUploadErr(validErr); if (inputRef.current) inputRef.current.value = ""; return; }
    setUploading(true);
    try {
      await onChange(file);
    } catch (err) {
      setUploadErr(err?.message || "Échec de l'envoi — réessayez.");
      if (inputRef.current) inputRef.current.value = "";
    } finally {
      setUploading(false);
    }
  };

  const acceptAttr = doc.id === "photo" ? "image/*" : ACCEPT_ATTR;

  return (
    <div style={{ marginBottom:9 }}>
      <div style={{ background:"#0D1B3E", borderRadius:r, padding:"13px", border:`2px solid ${uploadErr?C.danger:loaded?C.success:C.grayLight}`, display:"flex", gap:11, alignItems:"flex-start" }}>
        <input ref={inputRef} type="file" accept={acceptAttr} style={{ display:"none" }} onChange={handleFile} />
        <div style={{ width:40, height:40, borderRadius:11, background:loaded?`${C.success}18`:C.grayLight, display:"flex", alignItems:"center", justifyContent:"center", fontSize:18, flexShrink:0 }}>{doc.icon}</div>
        <div style={{ flex:1 }}>
          <div style={{ fontWeight:700, color:C.text, fontSize:13 }}>{doc.label}</div>
          <div style={{ color:C.textSub, fontSize:11, marginTop:2 }}>{doc.info}</div>
          <button onClick={()=>inputRef.current?.click()} disabled={uploading} style={{ marginTop:6, background:"none", border:"none", color:loaded?C.success:C.violet, fontSize:12, fontWeight:700, cursor:"pointer", padding:0, fontFamily:"inherit" }}>
            {uploading ? "Envoi…" : loaded ? "✓ Chargé — Remplacer" : "+ Charger le fichier"}
          </button>
        </div>
        <Badge color={required?C.accent:C.gray} small>{required?"Obligatoire":"Optionnel"}</Badge>
      </div>
      {uploadErr && (
        <div style={{ background:`${C.danger}15`, border:`1px solid ${C.danger}44`, borderRadius:8, padding:"6px 10px", marginTop:4, fontSize:11, color:C.danger, fontWeight:600 }}>
          ⚠️ {uploadErr}
        </div>
      )}
    </div>
  );
}


export function PrestaOnboarding({ onComplete, onBack }) {
  const [step,setStep]=useState(1);
  const TOTAL=8;
  const [infos,setInfos]=useState({prenom:"",nom:"",email:"",tel:"",password:"",dateNaissance:"",lieuNaissance:"",nationalite:"France",nif:"",residenceFiscale:"France"});
  const [adresse,setAdresse]=useState({rue:"",ville:"",cp:"",pays:"France",rayon:"20"});
  const [ae,setAe]=useState({siret:"",siren:"",activite:"",dateCreation:"",codeAPE:"",regime:"micro-entreprise"});
  const [siretStatus,setSiretStatus]=useState(null); // null | "loading" | "ok" | "error"
  const siretTimerRef=useRef(null);
  const handleSiretChange=(v)=>{
    const clean=v.replace(/\D/g,"").slice(0,14);
    setAe(prev=>({...prev,siret:clean,siren:clean.slice(0,9)}));
    setSiretStatus(null);
    clearTimeout(siretTimerRef.current);
    if(clean.length===14){
      setSiretStatus("loading");
      siretTimerRef.current=setTimeout(async()=>{
        try{
          const res=await fetch(`https://api.annuaire-entreprises.data.gouv.fr/entreprise/${clean.slice(0,9)}`);
          if(!res.ok){setSiretStatus("error");return;}
          const d=await res.json();
          setSiretStatus("ok");
          setAe(prev=>({
            ...prev,
            siren:clean.slice(0,9),
            activite:prev.activite||d.libelle_activite_principale||"",
            codeAPE:prev.codeAPE||d.activite_principale||"",
            dateCreation:prev.dateCreation||d.date_creation||"",
          }));
        }catch{setSiretStatus("error");}
      },600);
    }
  };
  const [docs,setDocs]=useState({});
  const [metiers,setMetiers]=useState([]);
  const [newMetier,setNewMetier]=useState({sector:"",metier:"",niveau:"Confirmé",experienceAns:2,certifs:"",tarifNet:12});
  // Régime URSSAF choisi dans le simulateur ; null = celui du métier (regimeDuMetier).
  const [regimeChoisi,setRegimeChoisi]=useState(null);
  const [langues,setLangues]=useState(["Français"]);
  const [bio,setBio]=useState("");
  const [dispos,setDispos]=useState({});
  const [prefs,setPrefs]=useState({contrat:"Journée complète",tarifMin:"12",vehicule:false,permis:false,mobilite:"20"});
  const [showGuide,setShowGuide]=useState(false);
  const [choixAE,setChoixAE]=useState(null);
  const [abonnement,setAbonnement]=useState("free");
  const [justAdded,setJustAdded]=useState(false);

  const toggleDispo=(jour,plage)=>setDispos(prev=>{const curr=prev[jour]||[];const next=curr.includes(plage)?curr.filter(p=>p!==plage):[...curr,plage];return{...prev,[jour]:next};});
  const justAddedRef = useRef(null);
  const addMetier=()=>{
    if(!newMetier.sector||!newMetier.metier)return;
    setMetiers(prev=>[...prev,{...newMetier,id:Date.now()}]);
    setNewMetier({sector:"",metier:"",niveau:"Confirmé",experienceAns:2,certifs:"",tarifNet:12});
    setJustAdded(true);
    clearTimeout(justAddedRef.current);
    justAddedRef.current=setTimeout(()=>setJustAdded(false),1500);
  };
  const toggleLangue=(l)=>setLangues(prev=>prev.includes(l)?prev.filter(x=>x!==l):[...prev,l]);
  const [submitting,setSubmitting]=useState(false);
  const [submitError,setSubmitError]=useState("");
  const [cguAccepted,setCguAccepted]=useState(false);
  // La liste dépend de la nationalité ET des métiers déclarés : le titre de
  // séjour n'est exigé que des ressortissants hors UE, et le justificatif de
  // qualification que des métiers dont l'exercice suppose un titre — carte
  // CNAPS pour la sécurité, CAP pour les métiers de bouche, carte VTC…
  const docsAttendus=docsRequisPour(infos.nationalite, metiers);
  const docsOk=docsAttendus.filter(d=>d.required).every(d=>docs[d.id]);
  const dispoStep=6;
  const recapStep=8;

  const handleSubmitDossier=async()=>{
    setSubmitting(true);
    setSubmitError("");
    try {
      const { data, error:authErr } = await supabase.auth.getUser();
      if(authErr || !data?.user) throw new Error("Session expirée, reconnectez-vous");
      const user = data.user;
      const existingMeta = user.user_metadata || {};

      // Update profiles table for prenom/nom
      await supabase.from("profiles").update({ prenom:infos.prenom, nom:infos.nom }).eq("id",user.id);

      // Store everything else in user_metadata (merge with existing to not overwrite rib/role/etc.)
      await supabase.auth.updateUser({
        data: {
          ...existingMeta,
          prenom: infos.prenom,
          nom: infos.nom,
          telephone: infos.tel || existingMeta.telephone,
          ae_siret: ae.siret,
          ae_siren: ae.siren,
          ae_activite: ae.activite,
          ae_dateCreation: ae.dateCreation,
          ae_codeAPE: ae.codeAPE,
          ae_regime: ae.regime,
          adresse: adresse.rue,
          ville: adresse.ville,
          cp: adresse.cp,
          zone_km: parseInt(adresse.rayon) || 20,
          bio,
          secteur: metiers[0]?.sector || existingMeta.secteur,
          // Le métier principal suit le premier de la liste, comme à
          // l'inscription : seul `tarif_net` le suivait, et `metier` gardait le
          // choix de l'inscription — le taux et le métier se contredisaient
          // dès qu'un autre métier passait en tête (relecture du 18/12/2026).
          metier: metiers[0]?.metier || existingMeta.metier,
          metiers_list: metiers.map(m => ({ sector: m.sector, metier: m.metier, niveau: m.niveau, experienceAns: m.experienceAns ?? null, tarifNet: m.tarifNet, certifs: m.certifs })),
          // Dérivés de la liste, jamais saisis à part.
          niveau: niveauGlobal(metiers),
          experience_ans: experienceGlobale(metiers),
          tarif_net: metiers[0]?.tarifNet || existingMeta.tarif_net,
          langues,
          dispon_jours_creneaux: dispos,
          plan_abonnement: abonnement !== "free" ? abonnement : (existingMeta.plan_abonnement || "free"),
          dossier_soumis: true,
          // Nationalité et numéro fiscal : la première détermine si un titre de
          // séjour est exigé, le second est une donnée déclarable au titre de
          // DAC7. Elles n'étaient conservées nulle part.
          nationalite: infos.nationalite,
          nif: infos.nif || null,
        },
      });
      // `profiles` porte les données fiscales : c'est la table que lit l'export
      // DAC7. Les écrire dans les seules métadonnées les rendrait invisibles au
      // moment où il faut déclarer.
      const { data: uNow } = await supabase.auth.getUser();
      if (uNow?.user?.id) {
        const { error: fiscalErr } = await supabase.from("profiles").update({
          nif: infos.nif || null,
          nif_collecte_at: infos.nif ? new Date().toISOString() : null,
          residence_fiscale: infos.residenceFiscale === "France" ? "FR" : null,
        }).eq("id", uNow.user.id);
        // Journalisé, non bloquant : le dossier est déjà envoyé, et l'export
        // signale de toute façon les données manquantes.
        if (fiscalErr) console.error("[onboarding] données fiscales non enregistrées :", fiscalErr.message);
      }
    } catch(e){
      setSubmitError("Une erreur est survenue lors de l'envoi. Réessayez.");
      setSubmitting(false);
      return;
    }
    setSubmitting(false);
    onComplete();
  };
  const stepValid=()=>{
    if(step===1)return infos.prenom&&infos.nom&&infos.email&&infos.tel&&infos.password&&infos.nif;
    if(step===2)return adresse.rue&&adresse.ville&&adresse.cp;
    if(step===3)return ae.siret&&ae.siren&&ae.activite;
    if(step===4)return true;
    if(step===5)return true;
    if(step===dispoStep)return Object.keys(dispos).some(j=>(dispos[j]||[]).length>0);
    if(step===7)return true;
    return true;
  };
  const TITLES=["Informations personnelles","Adresse & zone","Statut auto-entrepreneur","Documents administratifs","Métiers & compétences","Disponibilités","Votre abonnement","Récapitulatif"];
  const SUBS=["Vos coordonnées","Résidence et intervention","Informations légales","Obligatoires pour valider","Vos savoir-faire","Vos créneaux","Choisissez votre plan","Vérifiez avant envoi"];

  return (
    <div style={{ minHeight:"100%", background:C.bg, paddingBottom:100 }}>
      <StepHeader step={step} total={TOTAL} title={TITLES[step-1]} subtitle={SUBS[step-1]} onBack={step===1?onBack:()=>setStep(s=>s-1)} />
      <div style={{ padding:"22px 18px" }}>
        {step===1 && <>
          <div style={{ display:"flex", gap:10 }}><div style={{ flex:1 }}><Input label="Prénom *" placeholder="Jean" value={infos.prenom} onChange={e=>setInfos({...infos,prenom:e.target.value})} /></div><div style={{ flex:1 }}><Input label="Nom *" placeholder="Dupont" value={infos.nom} onChange={e=>setInfos({...infos,nom:e.target.value})} /></div></div>
          <Input label="Email *" type="email" placeholder="jean@exemple.fr" icon="✉️" value={infos.email} onChange={e=>setInfos({...infos,email:e.target.value})} />
          <Input label="Téléphone *" placeholder="06 12 34 56 78" icon="📱" value={infos.tel} onChange={e=>setInfos({...infos,tel:formatPhone(e.target.value)})} />
          <Input label="Mot de passe *" type="password" placeholder="Minimum 8 caractères" icon="🔒" value={infos.password} onChange={e=>setInfos({...infos,password:e.target.value})} />
          <Input label="Date de naissance" type="date" placeholder="AAAA-MM-JJ" value={infos.dateNaissance} onChange={e=>setInfos({...infos,dateNaissance:e.target.value})} />
          <Input label="Lieu de naissance" placeholder="Paris" value={infos.lieuNaissance} onChange={e=>setInfos({...infos,lieuNaissance:e.target.value})} />
          <Select label="Nationalité" options={["France","Autre UE","Hors UE"]} value={infos.nationalite} onChange={e=>setInfos({...infos,nationalite:e.target.value})} />
          {/* Numéro fiscal — exigé de l'opérateur de plateforme par la directive
              DAC7 (art. 1649 ter A du CGI), qui lui impose de déclarer chaque
              année l'identité de ses prestataires et les sommes versées. Il est
              distinct du SIRET, et rien ne le collectait. */}
          <Input label="Numéro fiscal (NIF)" placeholder="13 chiffres" icon="🧾"
            value={infos.nif} onChange={e=>setInfos({...infos,nif:e.target.value.replace(/\s/g,"")})}
            hint="Figure sur votre avis d'imposition. Obligatoire : ALANE doit déclarer chaque année vos revenus à l'administration fiscale." />
          {/* La résidence fiscale ne se déduit pas de la nationalité : un
              Français peut résider fiscalement ailleurs, et l'inverse. On la
              demande plutôt que de l'inventer. */}
          <Select label="Pays de résidence fiscale" options={["France","Autre pays"]}
            value={infos.residenceFiscale} onChange={e=>setInfos({...infos,residenceFiscale:e.target.value})} />
          <div style={{ background:`${C.violet}10`, border:`1px solid ${C.violet}33`, borderRadius:12, padding:"12px 14px", marginBottom:16 }}>
            <div style={{ fontWeight:700, color:C.text, fontSize:13, marginBottom:8 }}>📸 Photo de profil</div>
            <div style={{ display:"flex", gap:10 }}>
              <div style={{ flex:1, background:"#0D1B3E", border:`2px dashed ${C.grayLight}`, borderRadius:12, padding:"14px", textAlign:"center", cursor:"pointer" }}><div style={{ fontSize:24 }}>📷</div><div style={{ fontSize:11, color:C.textSub, marginTop:4 }}>Prendre</div></div>
              <div style={{ flex:1, background:"#0D1B3E", border:`2px dashed ${C.grayLight}`, borderRadius:12, padding:"14px", textAlign:"center", cursor:"pointer" }}><div style={{ fontSize:24 }}>🖼️</div><div style={{ fontSize:11, color:C.textSub, marginTop:4 }}>Galerie</div></div>
            </div>
          </div>
        </>}
        {step===2 && <>
          <AddressAutocomplete label="Adresse *" value={adresse.rue} onChange={v=>setAdresse({...adresse,rue:v})} onSelect={s=>setAdresse({...adresse,rue:s.rue,ville:s.ville,cp:s.codePostal})} />
          <div style={{ display:"flex", gap:10 }}><div style={{ flex:2 }}><Input label="Ville *" placeholder="Paris" value={adresse.ville} onChange={e=>setAdresse({...adresse,ville:e.target.value})} /></div><div style={{ flex:1 }}><Input label="CP *" placeholder="75001" value={adresse.cp} onChange={e=>setAdresse({...adresse,cp:e.target.value})} /></div></div>
          <Select label="Pays" options={["France","Belgique","Suisse","Luxembourg"]} value={adresse.pays} onChange={e=>setAdresse({...adresse,pays:e.target.value})} />
          <div style={{ background:"#0D1B3E", borderRadius:16, padding:"16px", boxShadow:"0 2px 12px rgba(0,0,0,0.4)" }}>
            <div style={{ fontWeight:800, color:C.text, fontSize:14, marginBottom:4 }}>🗺️ Rayon d'intervention</div>
            <p style={{ color:C.textSub, fontSize:12, margin:"0 0 12px" }}>Distance max pour une prestation</p>
            <div style={{ display:"flex", gap:8, flexWrap:"wrap" }}>
              {["5","10","20","30","50","100"].map(km=><button key={km} onClick={()=>setAdresse({...adresse,rayon:km})} style={{ padding:"9px 16px", borderRadius:20, border:"none", cursor:"pointer", background:adresse.rayon===km?C.violet:C.grayLight, color:adresse.rayon===km?C.white:C.text, fontWeight:700, fontSize:13, fontFamily:"inherit" }}>{km} km</button>)}
            </div>
            <p style={{ color:C.violet, fontSize:12, fontWeight:700, marginTop:10 }}>Zone : {adresse.rayon} km autour de chez vous</p>
          </div>
        </>}
        {step===3 && <>
          <div style={{ background:`${C.accentGold}15`, border:`1px solid ${C.accentGold}55`, borderRadius:r, padding:"14px", marginBottom:18, fontSize:13, lineHeight:1.5 }}>⚠️ <strong>Auto-entrepreneur obligatoire</strong><br/><span style={{ color:C.textSub }}>ALANE travaille exclusivement avec des AE. Vos infos seront vérifiées.</span></div>
          <div style={{ marginBottom:16 }}>
            <label style={{ display:"block", fontSize:11, color:C.textSub, marginBottom:7, fontWeight:600, letterSpacing:0.8, textTransform:"uppercase" }}>N° SIRET *</label>
            <div style={{ position:"relative" }}>
              <span style={{ position:"absolute", left:14, top:"50%", transform:"translateY(-50%)", fontSize:16, opacity:0.5 }}>🔢</span>
              <input type="text" inputMode="numeric" placeholder="12345678900010" value={ae.siret} onChange={e=>handleSiretChange(e.target.value)} autoComplete="off"
                style={{ width:"100%", padding:"13px 44px 13px 44px", borderRadius:r, border:`1px solid ${siretStatus==="error"?"#F25E5E55":siretStatus==="ok"?"#10D98F55":C.border}`, fontSize:14, fontFamily:"inherit", color:C.text, background:"#112240", outline:"none", boxSizing:"border-box", transition:"border 0.2s" }} />
              {siretStatus==="loading" && <span style={{ position:"absolute", right:14, top:"50%", transform:"translateY(-50%)", fontSize:13, color:C.textSub }}>⏳</span>}
              {siretStatus==="ok"      && <span style={{ position:"absolute", right:14, top:"50%", transform:"translateY(-50%)", fontSize:15 }}>✅</span>}
              {siretStatus==="error"   && <span style={{ position:"absolute", right:14, top:"50%", transform:"translateY(-50%)", fontSize:15 }}>❌</span>}
            </div>
            {siretStatus==="ok"    && <p style={{ fontSize:11, color:"#10D98F", margin:"5px 0 0 2px" }}>Entreprise trouvée — infos auto-remplies ✓</p>}
            {siretStatus==="error" && <p style={{ fontSize:11, color:"#F25E5E", margin:"5px 0 0 2px" }}>SIRET introuvable — vérifiez le numéro</p>}
            {siretStatus===null    && <p style={{ fontSize:11, color:C.textMuted, margin:"5px 0 0 2px" }}>14 chiffres — visible sur votre extrait KBIS</p>}
          </div>
          <Input label="N° SIREN" placeholder="XXX XXX XXX" icon="🏢" value={ae.siren} onChange={e=>setAe({...ae,siren:e.target.value})} hint="Auto-rempli depuis le SIRET" />
          <Input label="Activité déclarée *" placeholder="Prestation de services…" value={ae.activite} onChange={e=>setAe({...ae,activite:e.target.value})} />
          <Input label="Code APE / NAF" placeholder="7022Z" value={ae.codeAPE} onChange={e=>setAe({...ae,codeAPE:e.target.value})} />
          <Input label="Date de création" type="date" placeholder="AAAA-MM-JJ" value={ae.dateCreation} onChange={e=>setAe({...ae,dateCreation:e.target.value})} />
          <Select label="Régime fiscal" options={["micro-entreprise","entreprise individuelle","autre"]} value={ae.regime} onChange={e=>setAe({...ae,regime:e.target.value})} />
          {/* Guide création micro-entreprise */}
          <div onClick={()=>setShowGuide(!showGuide)} style={{ background:showGuide?C.violet+"14":"rgba(255,255,255,0.04)", border:`1px solid ${showGuide?C.violet+"55":C.border}`, borderRadius:r, padding:"13px 15px", marginBottom:12, cursor:"pointer", display:"flex", alignItems:"center", gap:12 }}>
            <div style={{ width:38, height:38, borderRadius:11, background:C.violet+"20", display:"flex", alignItems:"center", justifyContent:"center", fontSize:18, flexShrink:0 }}>🚀</div>
            <div style={{ flex:1 }}>
              <div style={{ fontWeight:700, color:C.text, fontSize:13 }}>Pas encore auto-entrepreneur ?</div>
              <div style={{ color:C.textSub, fontSize:12 }}>Créez votre micro-entreprise en 24h — on vous guide</div>
            </div>
            <span style={{ color:C.violet, fontSize:18, display:"inline-block", transform:showGuide?"rotate(90deg)":"none", transition:"transform 0.2s" }}>›</span>
          </div>
          {showGuide && (
            <div style={{ marginBottom:14 }}>
              {[
                { id:"legalstart", nom:"LegalStart",        logo:"⚖️", color:"#4F46E5", badge:"Recommandé", info:"0€ · SIRET en 48h · Validation juridique incluse", lien:"https://www.legalstart.fr/micro-entreprise/" },
                // Depuis le 1er janvier 2023, TOUTE création d'entreprise passe par le
                // Guichet unique des formalités, tenu par l'INPI. Le portail
                // autoentrepreneur.urssaf.fr informe encore, mais ne permet plus de
                // s'immatriculer : il y renvoie. Envoyer le prestataire à l'URSSAF,
                // c'est lui faire faire un détour au début d'un parcours où on lui
                // demande déjà beaucoup.
                { id:"urssaf",     nom:"Guichet unique (officiel)", logo:"🏛️", color:"#059669", badge:"100% gratuit", info:"Gratuit · Site officiel de l’État · SIRET sous quelques jours", lien:"https://procedures.inpi.fr/" },
              ].map(p=>(
                <div key={p.id} onClick={()=>setChoixAE(choixAE===p.id?null:p.id)} style={{ background:choixAE===p.id?p.color+"15":"#0D1B3E", border:`2px solid ${choixAE===p.id?p.color:C.border}`, borderRadius:r+2, padding:"13px", marginBottom:8, cursor:"pointer" }}>
                  <div style={{ display:"flex", gap:10, alignItems:"center" }}>
                    <div style={{ width:40, height:40, borderRadius:11, background:p.color+"20", display:"flex", alignItems:"center", justifyContent:"center", fontSize:20, flexShrink:0 }}>{p.logo}</div>
                    <div style={{ flex:1 }}>
                      <div style={{ display:"flex", gap:8, alignItems:"center", marginBottom:2 }}>
                        <span style={{ fontWeight:700, color:C.text, fontSize:14 }}>{p.nom}</span>
                        <span style={{ background:p.color+"22", color:p.color, fontSize:10, fontWeight:700, borderRadius:6, padding:"2px 8px" }}>{p.badge}</span>
                      </div>
                      <div style={{ color:C.textSub, fontSize:11 }}>{p.info}</div>
                    </div>
                    <div style={{ width:20, height:20, borderRadius:"50%", border:`2px solid ${choixAE===p.id?p.color:C.border}`, background:choixAE===p.id?p.color:"transparent", display:"flex", alignItems:"center", justifyContent:"center", flexShrink:0 }}>
                      {choixAE===p.id && <div style={{ width:7, height:7, borderRadius:"50%", background:"#fff" }}/>}
                    </div>
                  </div>
                  {choixAE===p.id && (
                    <a href={p.lien} target="_blank" rel="noopener noreferrer" onClick={e=>e.stopPropagation()} style={{ display:"block", marginTop:12, padding:"11px", borderRadius:r, background:`linear-gradient(135deg,${p.color},${p.color}cc)`, color:"#fff", fontWeight:700, fontSize:13, textAlign:"center", textDecoration:"none" }}>
                      Créer ma micro-entreprise sur {p.nom} →
                    </a>
                  )}
                </div>
              ))}
              <div style={{ fontSize:11, color:C.textMuted, lineHeight:1.6, padding:"10px 0" }}>
                ℹ️ ALANE ne perçoit aucune commission sur la création de votre entreprise. Revenez avec votre SIRET pour finaliser votre inscription.
              </div>
            </div>
          )}
        </>}
        {step===4 && <>
          <div style={{ background:docsOk?`${C.success}15`:`${C.accent}15`, border:`1px solid ${docsOk?C.success:C.accent}44`, borderRadius:r, padding:"13px 16px", marginBottom:18, display:"flex", gap:10 }}>
            <span style={{ fontSize:20 }}>{docsOk?"✅":"⚠️"}</span>
            <div>
              <div style={{ fontWeight:700, color:C.text, fontSize:13 }}>{docsOk?"Tous les documents obligatoires chargés !":"Documents manquants"}</div>
              <div style={{ color:C.textSub, fontSize:11 }}>Formats acceptés : PDF, JPG, PNG</div>
            </div>
          </div>
          <p style={{ fontWeight:800, color:C.text, fontSize:13, marginBottom:10 }}>Documents obligatoires</p>
          {docsAttendus.filter(d=>d.required).map(doc=>(
            <DocUploadCard key={doc.id} doc={doc} value={docs[doc.id]} onChange={async(file)=>{
              if(!file) return;
              // getSession() rafraîchit le token expiré ; getUser() renvoyait un user
              // alors que la requête suivante partait avec un JWT périmé, donc en rôle
              // anon, et la RLS de `documents` la rejetait silencieusement.
              const { data:_sd } = await supabase.auth.getSession();
              const user = _sd?.session?.user;
              if(!user) throw new Error("Session expirée — reconnectez-vous pour envoyer vos documents.");
              const path = `${user.id}/${doc.id}`;
              const { error } = await supabase.storage.from("Documents").upload(path, file, { upsert:true });
              if(error) throw new Error("Erreur d'envoi : " + (error.message || "inconnue"));
              setDocs(prev=>({...prev,[doc.id]:path}));
              await enregistrerDocument(doc.id);
            }} required />
          ))}
          <p style={{ fontWeight:800, color:C.text, fontSize:13, margin:"18px 0 10px" }}>Documents optionnels</p>
          {docsAttendus.filter(d=>!d.required).map(doc=>(
            <DocUploadCard key={doc.id} doc={doc} value={docs[doc.id]} onChange={async(file)=>{
              if(!file) return;
              const { data:_sd } = await supabase.auth.getSession();
              const user = _sd?.session?.user;
              if(!user) throw new Error("Session expirée — reconnectez-vous pour envoyer vos documents.");
              const path = `${user.id}/${doc.id}`;
              const { error } = await supabase.storage.from("Documents").upload(path, file, { upsert:true });
              if(error) throw new Error("Erreur d'envoi : " + (error.message || "inconnue"));
              setDocs(prev=>({...prev,[doc.id]:path}));
              await enregistrerDocument(doc.id);
            }} required={false} />
          ))}
        </>}
        {step===5 && <>
          {/* Liste des métiers ajoutés */}
          {metiers.length>0 && (
            <div style={{ marginBottom:18 }}>
              <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center", marginBottom:10 }}>
                <p style={{ fontWeight:800, color:C.text, fontSize:13, margin:0 }}>Vos métiers ({metiers.length})</p>
                <span style={{ background:`${C.success}20`, color:C.success, fontSize:11, fontWeight:700, borderRadius:8, padding:"3px 10px" }}>✓ {metiers.length} ajouté{metiers.length>1?"s":""}</span>
              </div>
              {metiers.map((m,i)=>(
                <div key={m.id} style={{ background:"#0D1B3E", borderRadius:r, padding:"13px 14px", marginBottom:8, border:`1px solid ${C.border}`, display:"flex", alignItems:"center", gap:10 }}>
                  <div style={{ width:38, height:38, borderRadius:10, background:`${C.violet}15`, display:"flex", alignItems:"center", justifyContent:"center", fontSize:18, flexShrink:0 }}>
                    {SECTORS.find(s=>s.id===m.sector)?.icon||"💼"}
                  </div>
                  <div style={{ flex:1 }}>
                    <div style={{ fontWeight:700, color:C.text, fontSize:13 }}>{m.metier}</div>
                    <div style={{ color:C.textSub, fontSize:11, marginTop:1 }}>{SECTORS.find(s=>s.id===m.sector)?.label} · {m.niveau}</div>
                    {m.certifs&&<div style={{ color:C.violet, fontSize:11, marginTop:2 }}>🎓 {m.certifs}</div>}
                    <div style={{ display:"flex", gap:12, marginTop:5, alignItems:"center" }}>
                      <span style={{ fontSize:13, fontWeight:800, color:C.success }}>Vous : {formatE(m.tarifNet||12)}</span>
                      <span style={{ fontSize:11, color:C.textMuted }}>→ Client : {formatE(prixClient(m.tarifNet||12, m.sector||"divers"))}</span>
                    </div>
                  </div>
                  <button onClick={()=>setMetiers(prev=>prev.filter((_,j)=>j!==i))} style={{ background:"rgba(242,94,94,0.1)", border:"none", borderRadius:8, width:32, height:32, color:C.accent, cursor:"pointer", fontSize:16, display:"flex", alignItems:"center", justifyContent:"center", flexShrink:0 }}>×</button>
                </div>
              ))}
            </div>
          )}

          {/* Formulaire ajout métier */}
          <div style={{ background:"#0D1B3E", borderRadius:16, padding:"16px", marginBottom:18, boxShadow:"0 2px 12px rgba(0,0,0,0.4)", border:`1px dashed ${C.border}` }}>
            <p style={{ fontWeight:800, color:C.text, fontSize:13, margin:"0 0 2px" }}>
              {metiers.length===0 ? "+ Ajouter un métier" : "+ Ajouter un autre métier"}
            </p>
            <p style={{ color:C.textSub, fontSize:12, margin:"0 0 14px" }}>
              {metiers.length===0
                ? "Optionnel — vous pourrez compléter après validation"
                : "Chaque métier peut avoir son propre taux horaire"}
            </p>
            <Select label="Secteur" options={SECTORS.map(s=>s.label)} value={SECTORS.find(s=>s.id===newMetier.sector)?.label||""} onChange={e=>{const s=SECTORS.find(x=>x.label===e.target.value);setNewMetier({...newMetier,sector:s?.id||"",metier:""}); }} />
            {newMetier.sector && <Select label="Métier" options={METIERS[newMetier.sector]||[]} value={newMetier.metier} onChange={e=>{
              setRegimeChoisi(null);
              const tarif = METIERS_TARIFS[newMetier.sector]?.[e.target.value];
              setNewMetier({...newMetier, metier:e.target.value, tarifNet: tarif?.default || tarif?.min || 12});
            }} />}
            {newMetier.sector && newMetier.metier && (() => {
              const t    = METIERS_TARIFS[newMetier.sector]?.[newMetier.metier];
              const net  = newMetier.tarifNet || t?.default || t?.min || 12;
              const clientPrice = prixClient(net, newMetier.sector||"divers");
              const belowMarket = t && net < t.min;
              const aboveMarket = t && net > t.max;
              return (
                <div style={{ background:`${C.violet}08`, border:`1px solid ${C.violet}22`, borderRadius:r, padding:"16px", marginBottom:14 }}>

                  {/* Moyenne prestataire */}
                  {t && (
                    <div style={{ background:`${C.accentGold}15`, border:`1px solid ${C.accentGold}44`, borderRadius:10, padding:"10px 12px", marginBottom:14, display:"flex", justifyContent:"space-between", alignItems:"center" }}>
                      <span style={{ fontSize:12, color:C.text, fontWeight:600 }}>📊 Moyenne prestataire</span>
                      <span style={{ fontSize:13, color:C.accentGold, fontWeight:800 }}>{formatE(Math.round(((t.min + t.max) / 2) * 10) / 10)}</span>
                    </div>
                  )}

                  {/* Saisie libre du taux */}
                  <div style={{ marginBottom:12 }}>
                    <label style={{ display:"block", fontSize:12, color:C.textSub, fontWeight:600, marginBottom:8 }}>
                      Votre taux horaire souhaité (libre)
                    </label>
                    <div style={{ display:"flex", alignItems:"center", gap:10 }}>
                      <div style={{ flex:1, position:"relative" }}>
                        <input
                          type="number" min={1} step={0.1}
                          value={net}
                          onChange={e => setNewMetier({...newMetier, tarifNet: Math.max(1, Math.round(+(e.target.value||1)*100)/100)})}
                          style={{ width:"100%", padding:"14px 48px 14px 16px", borderRadius:12, border:`2px solid ${belowMarket||aboveMarket ? C.accentGold : C.violet}`, fontSize:20, fontWeight:800, color:C.violet, fontFamily:"inherit", outline:"none", boxSizing:"border-box", textAlign:"center" }}
                        />
                        <span style={{ position:"absolute", right:14, top:"50%", transform:"translateY(-50%)", color:C.textSub, fontSize:13, fontWeight:600 }}>€/h</span>
                      </div>
                      <div style={{ display:"flex", flexDirection:"column", gap:4 }}>
                        <button onClick={()=>setNewMetier({...newMetier, tarifNet: Math.round((net+0.1)*100)/100})} style={{ width:36, height:32, borderRadius:8, border:`1px solid ${C.border}`, background:"#0D1B3E", cursor:"pointer", fontSize:16, display:"flex", alignItems:"center", justifyContent:"center" }}>＋</button>
                        <button onClick={()=>setNewMetier({...newMetier, tarifNet: Math.max(1, Math.round((net-0.1)*100)/100)})} style={{ width:36, height:32, borderRadius:8, border:`1px solid ${C.border}`, background:"#0D1B3E", cursor:"pointer", fontSize:16, display:"flex", alignItems:"center", justifyContent:"center" }}>－</button>
                      </div>
                    </div>

                    {/* Alerte si hors fourchette — indicatif seulement */}
                    {belowMarket && (
                      <div style={{ marginTop:8, fontSize:11, color:C.warning, fontWeight:600 }}>
                        ⚠️ En dessous du marché — vous pouvez tout à fait le garder
                      </div>
                    )}
                    {aboveMarket && (
                      <div style={{ marginTop:8, fontSize:11, color:C.accentGold, fontWeight:600 }}>
                        📈 Au-dessus du marché — assurez-vous que votre profil le justifie
                      </div>
                    )}
                  </div>

                  {/* Résumé net → client */}
                  <div style={{ background:"#0D1B3E", borderRadius:12, padding:"12px 14px", display:"flex", justifyContent:"space-between", alignItems:"center" }}>
                    <div>
                      <div style={{ fontSize:11, color:C.textSub, fontWeight:600 }}>Vous encaissez</div>
                      <div style={{ fontSize:22, fontWeight:800, color:C.success }}>{formatE(net)}</div>
                    </div>
                    <div style={{ textAlign:"center", color:C.grayLight, fontSize:20 }}>→</div>
                    <div style={{ textAlign:"right" }}>
                      <div style={{ fontSize:11, color:C.textSub, fontWeight:600 }}>Affiché aux clients</div>
                      <div style={{ fontSize:22, fontWeight:800, color:C.text }}>{formatE(clientPrice)}</div>
                    </div>
                  </div>
                  <p style={{ fontSize:11, color:C.textSub, margin:"8px 0 0", textAlign:"center", lineHeight:1.4 }}>
                    Le tarif client inclut les frais de service ALANE
                  </p>

                  {/* Simulateur de charges auto-entrepreneur */}
                  {(() => {
                    const regime = regimeChoisi || regimeDuMetier(newMetier.metier);
                    const taux = tauxCotisations(regime);
                    const charges = Math.round(net * taux * 100) / 100;
                    const netApres = Math.round((net - charges) * 100) / 100;
                    const scenarios = [
                      { label:"Prestation 4h",      gain: Math.round(netApres * 4 * 10) / 10 },
                      { label:"Prestation 8h",      gain: Math.round(netApres * 8 * 10) / 10 },
                      { label:"4 prestations/mois", gain: Math.round(netApres * 8 * 4 * 10) / 10 },
                    ];
                    return (
                      <div style={{ background:"rgba(16,217,143,0.06)", border:`1px solid ${C.success}25`, borderRadius:12, padding:"13px 14px", marginTop:12 }}>
                        <div style={{ fontWeight:800, color:C.text, fontSize:12, marginBottom:10 }}>🧮 Simulateur de charges auto-entrepreneur</div>
                        <div style={{ fontSize:11, color:C.textSub, marginBottom:6 }}>Votre activité, telle que déclarée à l'URSSAF :</div>
                        <div style={{ display:"flex", gap:6, marginBottom:10 }}>
                          {Object.entries(TAUX_COTISATIONS).map(([id, t]) => (
                            <button key={id} type="button" onClick={()=>setRegimeChoisi(id)} style={{ flex:1, padding:"7px 6px", borderRadius:8, border:`1px solid ${regime===id?C.success:"rgba(255,255,255,0.15)"}`, background:regime===id?`${C.success}1F`:"transparent", color:regime===id?C.success:C.textSub, fontSize:11, fontWeight:regime===id?700:500, cursor:"pointer", fontFamily:"inherit" }}>
                              {t.libelle} ({pourcentage(t.plein)})
                            </button>
                          ))}
                        </div>
                        <div style={{ display:"flex", justifyContent:"space-between", padding:"5px 0", borderBottom:`1px solid rgba(255,255,255,0.06)` }}>
                          <span style={{ fontSize:12, color:C.textSub }}>Cotisations URSSAF ({pourcentage(taux)})</span>
                          <span style={{ fontSize:12, fontWeight:700, color:C.accent }}>− {formatE(charges)}</span>
                        </div>
                        <div style={{ display:"flex", justifyContent:"space-between", padding:"7px 0 8px", borderBottom:`1px solid rgba(255,255,255,0.06)` }}>
                          <span style={{ fontSize:12, color:C.textSub, fontWeight:700 }}>Net après charges</span>
                          <span style={{ fontSize:14, fontWeight:800, color:C.success }}>{formatE(netApres)}/h</span>
                        </div>
                        <div style={{ marginTop:10, display:"flex", gap:6 }}>
                          {scenarios.map(s => (
                            <div key={s.label} style={{ flex:1, background:"#0D1B3E", borderRadius:8, padding:"7px 4px", textAlign:"center" }}>
                              <div style={{ fontSize:10, color:C.textSub, marginBottom:2 }}>{s.label}</div>
                              <div style={{ fontSize:13, fontWeight:800, color:C.success }}>{formatE(s.gain)}</div>
                            </div>
                          ))}
                        </div>
                      </div>
                    );
                  })()}
                </div>
              );
            })()}
            <Select label="Niveau sur ce métier" options={NIVEAUX} value={newMetier.niveau} onChange={e=>setNewMetier({...newMetier,niveau:e.target.value})} />
            {/* Une expérience par métier, comme à l'inscription : elle valait
                pour le compte entier, si bien qu'un prestataire ayant huit ans
                sur un métier et six mois sur un autre en annonçait forcément
                un de faux. */}
            <label style={{ display:"block", fontSize:12, color:C.textSub, fontWeight:600, marginBottom:8, textTransform:"uppercase", letterSpacing:0.8 }}>
              Expérience sur ce métier : <span style={{ color:C.violet, fontWeight:800 }}>{newMetier.experienceAns === 0 ? "moins d'un an" : `${newMetier.experienceAns} an${newMetier.experienceAns>1?"s":""}`}</span>
            </label>
            <input type="range" min={0} max={20} value={newMetier.experienceAns}
              onChange={e=>setNewMetier({...newMetier,experienceAns:Number(e.target.value)})}
              style={{ width:"100%", accentColor:C.violet, marginBottom:16 }} />
            {/* Ce que suppose le métier choisi, dit AU MOMENT DU CHOIX et pas
                trois écrans plus loin. Deux registres bien distincts : ce qui
                est exigé par un texte et que la plateforme réclamera, et ce
                qu'il faut simplement savoir. Les mélanger ferait prendre une
                information pour une obligation, et l'inverse. */}
            {/* Le même encart qu'à l'inscription (qualification-metier.jsx) :
                il dit aussi quand AUCUN diplôme n'est exigé (04/11/2026). */}
            {newMetier.metier && <InfoQualificationMetier metier={newMetier.metier} />}
            <Input label="Certifications (optionnel)" placeholder="Ex : CACES 1, HACCP, SST…" value={newMetier.certifs} onChange={e=>setNewMetier({...newMetier,certifs:e.target.value})} hint="Laissez vide si aucune certification" />
            <Btn
              full
              onClick={addMetier}
              disabled={!newMetier.sector||!newMetier.metier}
              variant={justAdded?"success":"primary"}
              style={{ padding:"13px", fontSize:15 }}
            >
              {justAdded ? "✓ Métier ajouté !" : `${metiers.length===0?"+ Ajouter ce métier":"+ Ajouter un autre métier"}`}
            </Btn>
          </div>
          <div style={{ background:"#0D1B3E", borderRadius:16, padding:"16px", marginBottom:18, boxShadow:"0 2px 12px rgba(0,0,0,0.4)" }}>
            <p style={{ fontWeight:800, color:C.text, fontSize:13, margin:"0 0 12px" }}>🌍 Langues parlées</p>
            <div style={{ display:"flex", flexWrap:"wrap", gap:8 }}>
              {["Français","Anglais","Espagnol","Arabe","Portugais","Allemand","Italien","Mandarin"].map(l=><button key={l} onClick={()=>toggleLangue(l)} style={{ padding:"8px 14px", borderRadius:20, border:"none", cursor:"pointer", background:langues.includes(l)?C.violet:C.grayLight, color:langues.includes(l)?C.white:C.text, fontWeight:langues.includes(l)?700:500, fontSize:13, fontFamily:"inherit" }}>{l}</button>)}
            </div>
          </div>
          <div style={{ marginBottom:8 }}>
            <label style={{ display:"block", fontSize:12, color:C.textSub, marginBottom:5, fontWeight:600 }}>Présentation libre</label>
            <textarea placeholder="Décrivez votre parcours…" value={bio} onChange={e=>setBio(e.target.value)} style={{ width:"100%", padding:"13px", borderRadius:12, border:`1px solid ${C.border}`, fontSize:14, fontFamily:"inherit", resize:"none", height:90, boxSizing:"border-box", outline:"none", color:C.text }} />
          </div>
        </>}
        {step===7 && <>
          <div style={{ background:`${C.violet}10`, border:`1px solid ${C.violet}30`, borderRadius:r, padding:"13px 15px", marginBottom:18 }}>
            <div style={{ fontWeight:700, color:C.text, fontSize:13, marginBottom:4 }}>Choisissez votre plan ALANE</div>
            <div style={{ color:C.textSub, fontSize:12 }}>Tarif transparent · prix affiché = prix réel. Changez de plan à tout moment.</div>
          </div>
          <div style={{ background:"rgba(124,111,224,0.1)", border:"1px solid rgba(124,111,224,0.3)", borderRadius:r, padding:"10px 14px", marginBottom:14, fontSize:12, color:C.textSub }}>
            💡 Vous pourrez changer de plan à tout moment depuis votre espace.
          </div>
          {ABONNEMENTS_PRESTA.map(plan=>{
            const active=abonnement===plan.id;
            return (
              <div key={plan.id} onClick={()=>setAbonnement(plan.id)} style={{ background:active?plan.color+"15":"#0D1B3E", border:`2px solid ${active?plan.color:C.border}`, borderRadius:r+4, padding:"14px", marginBottom:10, cursor:"pointer", position:"relative" }}>
                {plan.popular&&<div style={{ position:"absolute", top:10, right:10, background:plan.color, borderRadius:6, padding:"2px 8px", color:"#fff", fontSize:10, fontWeight:700 }}>Populaire</div>}
                <div style={{ display:"flex", gap:10, alignItems:"center", marginBottom:8 }}>
                  <div style={{ width:40, height:40, borderRadius:11, background:plan.color+"20", display:"flex", alignItems:"center", justifyContent:"center", fontSize:18, flexShrink:0 }}>{plan.icon}</div>
                  <div style={{ flex:1 }}>
                    <div style={{ fontWeight:700, color:C.text, fontSize:14 }}>{plan.label}</div>
                    {/* `plan.price + " €/mois"` affichait « 29.99 €/mois », avec
                        un point décimal. En français, c'est la virgule. */}
                    <div style={{ fontWeight:800, color:plan.color, fontSize:17 }}>{plan.price===0?"Gratuit":`${formatMontant(plan.price)}/mois`}</div>
                  </div>
                  <div style={{ width:22, height:22, borderRadius:"50%", border:`2px solid ${active?plan.color:C.border}`, background:active?plan.color:"transparent", display:"flex", alignItems:"center", justifyContent:"center", flexShrink:0 }}>
                    {active&&<div style={{ width:8, height:8, borderRadius:"50%", background:"#fff" }}/>}
                  </div>
                </div>
                {plan.features.map((f,i)=>(
                  <div key={i} style={{ display:"flex", gap:8, padding:"2px 0" }}>
                    <span style={{ color:plan.color, fontSize:12 }}>✓</span>
                    <span style={{ color:C.textSub, fontSize:12 }}>{f}</span>
                  </div>
                ))}
              </div>
            );
          })}
        </>}
        {step===dispoStep && <>
          <div style={{ background:"#0D1B3E", borderRadius:16, padding:"16px", marginBottom:18, boxShadow:"0 2px 12px rgba(0,0,0,0.4)" }}>
            <p style={{ fontWeight:800, color:C.text, fontSize:14, margin:"0 0 4px" }}>📅 Disponibilités hebdomadaires</p>
            <p style={{ color:C.textSub, fontSize:12, margin:"0 0 16px" }}>Modifiables à tout moment depuis votre profil</p>
            {JOURS.map(jour=>{
              const sel=dispos[jour]||[];
              return (
                <div key={jour} style={{ marginBottom:10, borderRadius:12, border:`2px solid ${sel.length>0?C.violet+"44":C.grayLight}`, overflow:"hidden" }}>
                  <div style={{ padding:"10px 14px", background:sel.length>0?`${C.violet}08`:C.white, display:"flex", alignItems:"center", justifyContent:"space-between" }}>
                    <span style={{ fontWeight:800, color:sel.length>0?C.violet:C.text, fontSize:14 }}>{jour}</span>
                    {sel.length>0?<Badge color={C.violet} small>{sel.length} plage{sel.length>1?"s":""}</Badge>:<span style={{ color:C.textSub, fontSize:12 }}>Non disponible</span>}
                  </div>
                  <div style={{ padding:"8px 14px", display:"flex", gap:6, flexWrap:"wrap", borderTop:`1px solid ${C.border}` }}>
                    {PLAGES.map(plage=>{const a=sel.includes(plage);return(<button key={plage} onClick={()=>toggleDispo(jour,plage)} style={{ padding:"6px 12px", borderRadius:10, border:"none", cursor:"pointer", background:a?C.violet:C.grayLight, color:a?C.white:C.text, fontWeight:a?700:500, fontSize:11, fontFamily:"inherit" }}>{plage.split(" ")[0]}</button>);})}
                  </div>
                </div>
              );
            })}
          </div>
          <div style={{ background:"#0D1B3E", borderRadius:16, padding:"16px", boxShadow:"0 2px 12px rgba(0,0,0,0.4)" }}>
            <p style={{ fontWeight:800, color:C.text, fontSize:14, margin:"0 0 14px" }}>⚙️ Préférences de prestation</p>
            <div style={{ marginBottom:14 }}>
              <label style={{ display:"block", fontSize:11, color:C.textSub, marginBottom:8, fontWeight:600, letterSpacing:0.8, textTransform:"uppercase" }}>Type de prestations souhaitées</label>
              <div style={{ display:"flex", flexWrap:"wrap", gap:8 }}>
                {["Journée complète","Demi-journée","Semaine complète","Prestations urgentes","Week-end"].map(type=>(
                  <button key={type} onClick={()=>setPrefs(p=>({ ...p, contrat:p.contrat===type?"":type }))} style={{ padding:"9px 14px", borderRadius:20, border:"none", cursor:"pointer", fontFamily:"inherit", fontSize:12, fontWeight:prefs.contrat===type?700:500, background:prefs.contrat===type?C.violet:"rgba(255,255,255,0.06)", color:prefs.contrat===type?C.white:C.textSub, transition:"all 0.2s" }}>
                    {type}
                  </button>
                ))}
              </div>
              <p style={{ color:C.textMuted, fontSize:11, marginTop:8 }}>Sélectionnez votre préférence principale — modifiable à tout moment</p>
            </div>
            <Input label="Rayon max (km)" type="number" placeholder="20" value={prefs.mobilite} onChange={e=>setPrefs({...prefs,mobilite:e.target.value})} />
            <div style={{ display:"flex", gap:10 }}>
              {[{key:"vehicule",label:"🚗 Véhiculé(e)"},{key:"permis",label:"📋 Permis B"}].map(({key,label})=><button key={key} onClick={()=>setPrefs({...prefs,[key]:!prefs[key]})} style={{ flex:1, padding:"12px", borderRadius:12, border:`2px solid ${prefs[key]?C.violet:C.grayLight}`, background:prefs[key]?`${C.violet}10`:C.white, color:prefs[key]?C.violet:C.gray, fontWeight:prefs[key]?700:500, fontSize:13, cursor:"pointer", fontFamily:"inherit" }}>{label}</button>)}
            </div>
          </div>
        </>}
        {step===recapStep && <>
          <div style={{ background:`${C.success}15`, border:`1px solid ${C.success}44`, borderRadius:r, padding:"14px 16px", marginBottom:18, display:"flex", gap:12, alignItems:"center" }}>
            <span style={{ fontSize:28 }}>🎉</span>
            <div><div style={{ fontWeight:800, color:C.text, fontSize:14 }}>Profil complet !</div><div style={{ color:C.textSub, fontSize:12 }}>Vérifiez avant envoi</div></div>
          </div>
          {[
            {title:"👤 Identité",items:[`${infos.prenom} ${infos.nom}`,infos.email,infos.tel]},
            {title:"📍 Adresse",items:[`${adresse.rue}, ${adresse.cp} ${adresse.ville}`,`Zone : ${adresse.rayon} km`]},
            {title:"🏢 Auto-entrepreneur",items:[`SIRET : ${ae.siret||"—"}`,`Activité : ${ae.activite||"—"}`]},
            {title:"📎 Documents",items:[`${Object.values(docs).filter(Boolean).length}/${docsAttendus.length} chargés`]},
            {title:"💼 Métiers & taux nets",items:metiers.map(m=>m.tarifNet?`${m.metier} — ${formatE(m.tarifNet)} net`:m.metier)},
            {title:"📅 Disponibilités",items:JOURS.filter(j=>(dispos[j]||[]).length>0).map(j=>`${j} : ${(dispos[j]||[]).map(p=>p.split(" ")[0]).join(", ")}`)},
            ...[{title:"💎 Abonnement",items:[(ABONNEMENTS_PRESTA.find(p=>p.id===abonnement)||ABONNEMENTS_PRESTA[0]).label+" — "+prixPlan(abonnement)+(ABONNEMENTS_PRESTA.find(p=>p.id===abonnement)?.price===0?"":"/mois")]}],
          ].map(section=>(
            <div key={section.title} style={{ background:"#0D1B3E", borderRadius:r, padding:"14px", marginBottom:10, boxShadow:"0 2px 12px rgba(0,0,0,0.4)" }}>
              <div style={{ fontWeight:800, color:C.text, fontSize:13, marginBottom:8 }}>{section.title}</div>
              {section.items.filter(Boolean).map((item,i)=><div key={i} style={{ color:C.textSub, fontSize:13, padding:"4px 0" }}>{item}</div>)}
              {section.items.filter(Boolean).length===0 && <div style={{ color:C.accent, fontSize:13 }}>⚠️ Non renseigné</div>}
            </div>
          ))}
          <div style={{ background:"#0D1B3E", borderRadius:r, padding:"14px", marginBottom:14, boxShadow:"0 2px 12px rgba(0,0,0,0.4)" }}>
            <label style={{ display:"flex", gap:10, alignItems:"flex-start", cursor:"pointer" }}>
              <input type="checkbox" checked={cguAccepted} onChange={e=>setCguAccepted(e.target.checked)} style={{ marginTop:2, accentColor:C.violet }} />
              <span style={{ fontSize:13, color:C.textSub, lineHeight:1.5 }}>J'accepte les <strong style={{ color:C.violet }}>CGU</strong> et la <strong style={{ color:C.violet }}>Politique de confidentialité</strong> de ALANE</span>
            </label>
          </div>
          <div style={{ background:`${C.accentGold}15`, border:`1px solid ${C.accentGold}44`, borderRadius:12, padding:"12px 14px", marginBottom:18, fontSize:12, color:C.text, lineHeight:1.5 }}>⏱️ {VALIDATION_PRESTA.encart}</div>
          {submitError && <div style={{ background:"#F25E5E22", border:"1px solid #F25E5E55", borderRadius:r, padding:"10px 14px", marginBottom:14, color:"#F25E5E", fontSize:13 }}>{submitError}</div>}
          <Btn full variant="success" onClick={handleSubmitDossier} disabled={submitting||!cguAccepted} style={{ fontSize:16, padding:"18px" }}>{submitting?"Envoi en cours…":"✅ Envoyer mon dossier"}</Btn>
        </>}
        {step<TOTAL && <div style={{ marginTop:18 }}><Btn full onClick={()=>setStep(s=>s+1)} disabled={!stepValid()} style={{ fontSize:16, padding:"17px" }}>Continuer →</Btn></div>}
      </div>
    </div>
  );
}

export function PrestaProfilTab({ onNavigate }) {
  const [meta, setMeta] = useState(null);
  // Données fiscales — voir le bloc plus bas. Elles vivent dans `profiles`, pas
  // dans les métadonnées : c'est la table que lit l'export DAC7.
  const [fiscal, setFiscal] = useState(null);
  const [nifSaisi, setNifSaisi] = useState("");
  const [residenceSaisie, setResidenceSaisie] = useState("France");
  const [fiscalEnCours, setFiscalEnCours] = useState(false);

  useEffect(()=>{
    supabase.auth.getUser().then(({data})=>{
      if(!data?.user) return;
      setMeta(data.user.user_metadata||{});
      supabase.from("profiles").select("nif,residence_fiscale").eq("id", data.user.id).single()
        .then(({ data: f, error }) => {
          // Sans trace, un dossier fiscal incomplet resterait invisible au
          // prestataire comme à nous, jusqu'au jour de la déclaration.
          if (error) { console.error("[profil] données fiscales illisibles :", error.message); return; }
          setFiscal(f || {});
          if (f?.nif) setNifSaisi(f.nif);
          if (f?.residence_fiscale) setResidenceSaisie(f.residence_fiscale === "FR" ? "France" : "Autre pays");
        });
    });
  },[]);

  const enregistrerFiscal = async () => {
    const nif = nifSaisi.replace(/\s/g, "");
    if (!nif) { showToast("Renseignez votre numéro fiscal."); return; }
    setFiscalEnCours(true);
    try {
      const { data: u } = await supabase.auth.getUser();
      const { error } = await supabase.from("profiles").update({
        nif,
        nif_collecte_at: new Date().toISOString(),
        residence_fiscale: residenceSaisie === "France" ? "FR" : null,
      }).eq("id", u?.user?.id);
      if (error) { showToast(error.message || "Enregistrement impossible."); setFiscalEnCours(false); return; }
      setFiscal({ nif, residence_fiscale: residenceSaisie === "France" ? "FR" : null });
      showToast("Informations fiscales enregistrées.");
    } catch (e) { showToast(e?.message || "Erreur réseau"); }
    setFiscalEnCours(false);
  };

  const secteurInfo = meta?.secteur ? SECTORS.find(s=>s.id===meta.secteur) : null;
  const color = secteurInfo?.color || C.accentGold;

  return (
    <div>
      {/* Informations fiscales — obligatoires depuis le 16/08/2026 au titre de la
          directive DAC7, qui impose à la plateforme de déclarer chaque année
          l'identité de ses prestataires et les sommes versées.
          Le champ n'existait qu'à l'inscription : les comptes créés avant
          restaient incomplets, et rien ne leur permettait de se mettre à jour. */}
      {fiscal && !fiscal.nif && (
        <div style={{ background:"rgba(240,180,41,0.10)", border:"1px solid rgba(240,180,41,0.35)", borderRadius:r, padding:"16px", marginBottom:12 }}>
          <div style={{ color:"#F0B429", fontWeight:800, fontSize:14, marginBottom:6 }}>
            Votre numéro fiscal est manquant
          </div>
          <div style={{ color:C.textSub, fontSize:12, lineHeight:1.6, marginBottom:12 }}>
            ALANE doit déclarer chaque année à l'administration fiscale les sommes qui vous ont été
            versées, et votre numéro fiscal en fait partie. Il figure sur votre avis d'imposition,
            et compte treize chiffres. Il est distinct de votre SIRET.
          </div>
          <Input label="Numéro fiscal (NIF)" placeholder="13 chiffres" icon="🧾"
            value={nifSaisi} onChange={e=>setNifSaisi(e.target.value.replace(/\s/g,""))} />
          <Select label="Pays de résidence fiscale" options={["France","Autre pays"]}
            value={residenceSaisie} onChange={e=>setResidenceSaisie(e.target.value)} />
          <button onClick={enregistrerFiscal} disabled={fiscalEnCours} style={{
            marginTop:10, padding:"11px 18px", borderRadius:10, border:"none", background:"#F0B429",
            color:"#0A1628", fontWeight:800, fontSize:13, cursor:"pointer", fontFamily:"inherit",
            opacity:fiscalEnCours?0.6:1,
          }}>
            {fiscalEnCours ? "…" : "Enregistrer"}
          </button>
        </div>
      )}

      {/* Carte profil métier */}
      {meta && (meta.secteur || meta.metier || meta.tarif_net) && (
        <div style={{ background:"#0D1B3E", borderRadius:r, padding:"16px", marginBottom:12, border:`1px solid ${color}33` }}>
          <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center", marginBottom:12 }}>
            <div style={{ fontWeight:700, color:C.text, fontSize:14 }}>Mon profil professionnel</div>
            <button onClick={()=>onNavigate("presta_profile_edit")} style={{ background:`${color}20`, border:`1px solid ${color}44`, borderRadius:8, padding:"5px 12px", color:color, fontSize:11, fontWeight:700, cursor:"pointer", fontFamily:"inherit" }}>✏️ Modifier</button>
          </div>
          <div style={{ display:"flex", flexWrap:"wrap", gap:8, marginBottom:12 }}>
            {secteurInfo && <Badge color={color} small>{secteurInfo.icon} {secteurInfo.label}</Badge>}
            {meta.metier && <Badge color={C.violet} small>💼 {meta.metier}</Badge>}
            {/* Le niveau et l'expérience sont propres à chaque métier : les
                afficher une seule fois pour tout le compte laissait croire
                qu'ils valaient partout. Les pastilles suivent donc les métiers
                déclarés, et retombent sur les valeurs globales pour les
                comptes antérieurs, qui ne portent pas encore le détail. */}
            {(Array.isArray(meta.metiers_list) && meta.metiers_list.length > 0
              ? meta.metiers_list
              : (meta.metier ? [{ metier: meta.metier, niveau: meta.niveau, experienceAns: meta.experience_ans }] : [])
            ).map((m,i) => (m.niveau || m.experienceAns != null) && (
              <Badge key={`${m.metier}-${i}`} color={C.textSub} small>
                {m.niveau==="Débutant"?"🌱":m.niveau==="Expert"?"🏆":"💪"} {m.metier} · {m.niveau || "Confirmé"}
                {m.experienceAns != null ? ` · ${m.experienceAns === 0 ? "< 1 an" : `${m.experienceAns} an${m.experienceAns>1?"s":""}`}` : ""}
              </Badge>
            ))}
          </div>
          {meta.tarif_net && (
            <div style={{ background:`${color}15`, borderRadius:10, padding:"10px 12px", marginBottom:meta.langues?.length?10:0, display:"flex", justifyContent:"space-between", alignItems:"center" }}>
              <span style={{ color:C.textSub, fontSize:12 }}>Tarif net</span>
              <span style={{ color:color, fontWeight:800, fontSize:15 }}>{formatMontant(meta.tarif_net)}/h</span>
            </div>
          )}
          {meta.langues?.length > 0 && (
            <div style={{ display:"flex", gap:6, flexWrap:"wrap" }}>
              {meta.langues.map(l=><span key={l} style={{ background:"rgba(255,255,255,0.06)", borderRadius:6, padding:"3px 8px", color:C.textSub, fontSize:11 }}>🌐 {l}</span>)}
            </div>
          )}
        </div>
      )}

      {/* Disponibilités
          `dispon_creneaux` — sans « _jours » — est un champ de l'ancien modèle,
          LU à quatre endroits et ÉCRIT nulle part. La ligne des créneaux était
          donc toujours vide : le prestataire voyait « Lun · Jeu · Ven » sans
          jamais retrouver les plages horaires qu'il avait saisies, alors
          qu'elles sont bien enregistrées dans `dispon_jours_creneaux`. */}
      {meta && meta.dispon_jours?.length > 0 && (
        <div style={{ background:"#0D1B3E", borderRadius:r, padding:"14px 16px", marginBottom:12 }}>
          <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center", marginBottom:10 }}>
            <div style={{ fontWeight:700, color:C.text, fontSize:13 }}>📅 Disponibilités</div>
            <button onClick={()=>onNavigate("presta_profile_edit")} style={{ background:"transparent", border:"none", color:C.violet, fontSize:11, fontWeight:600, cursor:"pointer", fontFamily:"inherit" }}>Modifier</button>
          </div>
          <div style={{ display:"flex", flexDirection:"column", gap:5 }}>
            {meta.dispon_jours.map(j => {
              const plages = (meta.dispon_jours_creneaux || {})[j] || [];
              return (
                <div key={j} style={{ display:"flex", alignItems:"center", gap:8 }}>
                  <span style={{ background:`${C.violet}20`, border:`1px solid ${C.violet}44`, borderRadius:6, padding:"3px 9px", color:C.violet, fontSize:11, fontWeight:600, minWidth:38, textAlign:"center" }}>{j.slice(0,3)}</span>
                  <span style={{ color:C.textSub, fontSize:11 }}>
                    {plages.length > 0 ? plages.map(c => c.split(" ")[0]).join(" · ") : "toute la journée"}
                  </span>
                </div>
              );
            })}
          </div>
          {meta.dispo_immediat && <div style={{ color:C.success, fontSize:11, fontWeight:600, marginTop:8 }}>🟢 Disponible immédiatement</div>}
        </div>
      )}

      {/* Si aucune donnée d'inscription → incitation à compléter */}
      {meta && !meta.secteur && (
        <div style={{ background:`${C.accentGold}12`, border:`1px solid ${C.accentGold}35`, borderRadius:r, padding:"14px 16px", marginBottom:12 }}>
          <div style={{ fontWeight:700, color:C.accentGold, fontSize:13, marginBottom:6 }}>⚠️ Profil incomplet</div>
          <div style={{ color:C.textSub, fontSize:12, lineHeight:1.6, marginBottom:10 }}>Complétez votre profil pour apparaître dans les résultats et recevoir des prestations.</div>
          <button onClick={()=>onNavigate("presta_profile_edit")} style={{ background:C.accentGold, border:"none", borderRadius:10, padding:"9px 16px", color:"#000", fontWeight:700, fontSize:12, cursor:"pointer", fontFamily:"inherit" }}>Compléter mon profil →</button>
        </div>
      )}

      {/* Liens fixes */}
      {[
        {icon:"📂",label:"Mes documents",sub:"Uploader & renouveler mes docs", action:()=>onNavigate("doc_upload")},
        {icon:"👤",label:"Informations personnelles",sub:"Nom, email, téléphone", action:()=>onNavigate("settings")},
        {icon:"💎",label:"Mon abonnement",sub:`100 premiers validés → 8 jours de prestation/mois gratuits · Premium ${prixPlan("premium")} · Elite ${prixPlan("elite")}`,action:()=>onNavigate("abonnement_presta")},
        {icon:"🔔",label:"Notifications",sub:"Gérer mes alertes", action:()=>onNavigate("notifications")},
      ].map((item,i)=>(
        <div key={i} onClick={item.action} style={{ background:"#0D1B3E", borderRadius:r, padding:"13px", marginBottom:9, display:"flex", alignItems:"center", gap:12, cursor:"pointer", boxShadow:"0 2px 12px rgba(0,0,0,0.4)", transition:"transform 0.15s" }}
          onMouseEnter={e=>e.currentTarget.style.transform="translateX(4px)"}
          onMouseLeave={e=>e.currentTarget.style.transform="translateX(0)"}
        >
          <div style={{ width:40, height:40, borderRadius:12, background:`${C.accent}15`, display:"flex", alignItems:"center", justifyContent:"center", fontSize:18 }}>{item.icon}</div>
          <div style={{ flex:1 }}><div style={{ fontWeight:700, color:C.text, fontSize:13 }}>{item.label}</div><div style={{ color:C.textSub, fontSize:11 }}>{item.sub}</div></div>
          <span style={{ color:C.textSub, fontSize:17 }}>›</span>
        </div>
      ))}
    </div>
  );
}

/**
 * Ce qui manque au CV, et les métiers déclarés sans expérience correspondante
 * (api/_cv.js). Le premier bloque l'accès aux prestations ; le second n'est
 * qu'un avertissement — un débutant peut être sérieux.
 */
export function AlerteCv({ cv, metiers }) {
  const manques = manquesCv(cv);
  const sansExp = metiersSansExperience(cv, metiers);
  if (!manques.length && !sansExp.length) return null;
  return (
    <div style={{ marginBottom:14, display:"flex", flexDirection:"column", gap:8 }}>
      {manques.length > 0 && (
        <div style={{ background:"rgba(242,94,94,0.10)", border:"1px solid rgba(242,94,94,0.40)", borderRadius:10, padding:"10px 12px", fontSize:12, color:C.text, lineHeight:1.55 }}>
          <strong style={{ color:"#F25E5E" }}>CV incomplet</strong> — il manque {manques.join(", ")}. Sans CV complet, votre accès aux prestations ne peut pas être ouvert.
        </div>
      )}
      {sansExp.length > 0 && (
        <div style={{ background:"rgba(240,180,41,0.10)", border:"1px solid rgba(240,180,41,0.40)", borderRadius:10, padding:"10px 12px", fontSize:12, color:C.text, lineHeight:1.55 }}>
          <strong style={{ color:"#F0B429" }}>⚠️ Aucune expérience en lien avec {sansExp.length === 1 ? "votre métier" : "vos métiers"} « {sansExp.join(" », « ")} »</strong>. Ajoutez-la si vous en avez une : c'est ce que le client regarde en premier.
        </div>
      )}
    </div>
  );
}

export function CvEditor({ cv, onChange, color }) {
  const [titre,    setTitre]    = useState(cv?.titre    || "");
  const [accroche, setAccroche] = useState(cv?.accroche || "");
  const [exps,     setExps]     = useState(cv?.experiences || []);
  const [forms,    setForms]    = useState(cv?.formations  || []);
  const [permis,   setPermis]   = useState(cv?.permis   || "");

  const notify = (updates) => onChange({ titre, accroche, experiences:exps, formations:forms, permis, ...updates, hasCV:true });

  return (
    <div>
      <Input label="Titre professionnel" placeholder="Ex: Cariste CACES 1/3/5 — Logisticien" value={titre} onChange={e=>{ setTitre(e.target.value); notify({titre:e.target.value}); }} />
      <div style={{ marginBottom:14 }}>
        <label style={{ display:"block", fontSize:12, color:C.textSub, fontWeight:600, marginBottom:6 }}>Accroche</label>
        <textarea maxLength={CV_LIMITES.accroche} value={accroche} onChange={e=>{ setAccroche(e.target.value); notify({accroche:e.target.value}); }} placeholder="Décrivez votre profil en 2-3 phrases…" style={{ width:"100%", padding:"11px 13px", borderRadius:12, border:`1px solid ${C.border}`, fontSize:13, fontFamily:"inherit", resize:"vertical", height:80, boxSizing:"border-box", outline:"none", background:"#112240", color:C.text, lineHeight:1.5 }} />
      </div>
      <div style={{ fontWeight:700, color:C.text, fontSize:12, marginBottom:8 }}>💼 Expériences</div>
      {exps.map((e,i) => (
        <div key={i} style={{ background:"rgba(255,255,255,0.04)", borderRadius:10, padding:"10px 12px", marginBottom:8, position:"relative" }}>
          <button onClick={()=>{ const n=[...exps]; n.splice(i,1); setExps(n); notify({experiences:n}); }} style={{ position:"absolute", top:8, right:8, background:"rgba(242,94,94,0.15)", border:"none", borderRadius:6, color:"#F25E5E", cursor:"pointer", fontSize:11, padding:"2px 7px", fontFamily:"inherit" }}>✕</button>
          <Input label="Poste" value={e.poste||""} onChange={ev=>{ const n=[...exps]; n[i]={...n[i],poste:ev.target.value}; setExps(n); notify({experiences:n}); }} />
          <Input label="Entreprise" value={e.entreprise||""} onChange={ev=>{ const n=[...exps]; n[i]={...n[i],entreprise:ev.target.value}; setExps(n); notify({experiences:n}); }} />
          <Input label="Période" placeholder="2022 – 2025" value={e.periode||""} onChange={ev=>{ const n=[...exps]; n[i]={...n[i],periode:ev.target.value}; setExps(n); notify({experiences:n}); }} />
          <Input label="Description" value={e.desc||""} onChange={ev=>{ const n=[...exps]; n[i]={...n[i],desc:ev.target.value}; setExps(n); notify({experiences:n}); }} />
        </div>
      ))}
      <button onClick={()=>{ const n=[...exps,{poste:"",entreprise:"",periode:"",desc:""}]; setExps(n); notify({experiences:n}); }} style={{ width:"100%", padding:"9px", border:`1px dashed ${color}`, borderRadius:10, background:"transparent", color, cursor:"pointer", fontSize:12, fontWeight:700, fontFamily:"inherit", marginBottom:14 }}>+ Ajouter une expérience</button>
      <div style={{ fontWeight:700, color:C.text, fontSize:12, marginBottom:8 }}>🎓 Formations</div>
      {forms.map((f,i) => (
        <div key={i} style={{ background:"rgba(255,255,255,0.04)", borderRadius:10, padding:"10px 12px", marginBottom:8, position:"relative" }}>
          <button onClick={()=>{ const n=[...forms]; n.splice(i,1); setForms(n); notify({formations:n}); }} style={{ position:"absolute", top:8, right:8, background:"rgba(242,94,94,0.15)", border:"none", borderRadius:6, color:"#F25E5E", cursor:"pointer", fontSize:11, padding:"2px 7px", fontFamily:"inherit" }}>✕</button>
          <Input label="Diplôme / Certification" value={f.diplome||""} onChange={ev=>{ const n=[...forms]; n[i]={...n[i],diplome:ev.target.value}; setForms(n); notify({formations:n}); }} />
          <Input label="Établissement" value={f.etablissement||""} onChange={ev=>{ const n=[...forms]; n[i]={...n[i],etablissement:ev.target.value}; setForms(n); notify({formations:n}); }} />
          <Input label="Année" placeholder="2023" value={f.annee||""} onChange={ev=>{ const n=[...forms]; n[i]={...n[i],annee:ev.target.value}; setForms(n); notify({formations:n}); }} />
        </div>
      ))}
      <button onClick={()=>{ const n=[...forms,{diplome:"",etablissement:"",annee:""}]; setForms(n); notify({formations:n}); }} style={{ width:"100%", padding:"9px", border:`1px dashed ${color}`, borderRadius:10, background:"transparent", color, cursor:"pointer", fontSize:12, fontWeight:700, fontFamily:"inherit", marginBottom:14 }}>+ Ajouter une formation</button>
      <Input label="Permis / Mobilité" placeholder="Permis B — véhiculé" value={permis} onChange={e=>{ setPermis(e.target.value); notify({permis:e.target.value}); }} />
    </div>
  );
}


function TarifSimulateur({ secteur, metier, tarifNet, color }) {
  const [open, setOpen]           = useState(false);
  // Le régime suit le métier tant que le prestataire n'en a pas choisi un : le métier
  // arrive après le premier affichage (profil chargé ensuite), et un `useState` initial
  // le figeait sur « commerciale ou artisanale » (relecture du 20/12/2026).
  const [regimeChoisi, setRegime] = useState(null);
  const regime = regimeChoisi || regimeDuMetier(metier);
  const [netSouhaite, setNetSouhaite] = useState(tarifNet || 13);

  const tarifInfo = secteur && metier ? METIERS_TARIFS[secteur]?.[metier] : null;
  const taux      = tauxCotisations(regime);
  const tarifFact = netSouhaite / (1 - taux);
  const charges   = tarifFact - netSouhaite;

  // Position du curseur sur la barre (range 0–50€ pour la lisibilité)
  const barMax = Math.max(tarifInfo?.max || 30, tarifNet, netSouhaite) + 5;
  const pct = v => `${Math.min(Math.max((v / barMax) * 100, 0), 100)}%`;

  return (
    <div style={{ marginTop: 12 }}>
      {/* ── Fourchette marché ALANE ── */}
      {tarifInfo && (
        <div style={{ background: "rgba(255,255,255,0.03)", border: `1px solid ${C.border}`, borderRadius: 10, padding: "12px 14px", marginBottom: 10 }}>
          <div style={{ fontSize: 11, color: C.textSub, marginBottom: 8 }}>
            📊 <strong style={{ color: C.text }}>Fourchette marché ALANE — {metier}</strong>
          </div>
          {/* Barre visuelle */}
          <div style={{ position: "relative", height: 8, background: "rgba(255,255,255,0.08)", borderRadius: 4, margin: "10px 0 6px" }}>
            {/* Zone marché */}
            <div style={{ position: "absolute", left: pct(tarifInfo.min), width: `calc(${pct(tarifInfo.max)} - ${pct(tarifInfo.min)})`, height: "100%", background: `${C.success}55`, borderRadius: 4 }} />
            {/* Curseur tarif actuel */}
            <div style={{ position: "absolute", left: pct(tarifNet), top: "50%", transform: "translate(-50%, -50%)", width: 14, height: 14, borderRadius: "50%", background: color || C.violet, border: "2px solid #fff", boxShadow: "0 1px 4px rgba(0,0,0,0.4)", transition: "left 0.2s" }} />
          </div>
          <div style={{ display: "flex", justifyContent: "space-between", fontSize: 10, color: C.textMuted }}>
            <span>0 €</span>
            <span style={{ color: C.success, fontWeight: 700 }}>{formatMontant(tarifInfo.min).replace(" €", "")} – {formatMontant(tarifInfo.max)}/h</span>
            <span>{formatMontant(barMax)}</span>
          </div>
          <div style={{ marginTop: 8, fontSize: 11, color: tarifNet < tarifInfo.min ? "#F25E5E" : tarifNet > tarifInfo.max ? C.accentGold : C.success, fontWeight: 700 }}>
            {tarifNet < tarifInfo.min ? "⚠️ En dessous du marché" : tarifNet > tarifInfo.max ? "📈 Au-dessus du marché" : "✅ Dans la fourchette marché"}
          </div>
        </div>
      )}

      {/* ── Simulateur de charges ── */}
      <div style={{ background: "rgba(255,255,255,0.03)", border: `1px solid ${C.border}`, borderRadius: 10, overflow: "hidden" }}>
        <button onClick={() => setOpen(o => !o)} style={{ width: "100%", display: "flex", alignItems: "center", justifyContent: "space-between", padding: "11px 14px", background: "transparent", border: "none", cursor: "pointer", fontFamily: "inherit" }}>
          <span style={{ fontSize: 12, fontWeight: 700, color: C.text }}>🧮 Simulateur de charges URSSAF</span>
          <span style={{ fontSize: 11, color: C.textMuted }}>{open ? "▲" : "▼"}</span>
        </button>
        {open && (
          <div style={{ padding: "0 14px 14px", borderTop: `1px solid ${C.border}` }}>
            <div style={{ fontSize: 11, color: C.textSub, margin: "10px 0 12px", lineHeight: 1.5 }}>
              Indiquez votre revenu net souhaité. Le simulateur calcule le tarif à facturer selon votre régime.
            </div>

            {/* Régime */}
            <div style={{ display: "flex", gap: 6, marginBottom: 12 }}>
              {Object.entries(TAUX_COTISATIONS).map(([val, t]) => [val, `${t.libelle} (${pourcentage(t.plein)})`]).map(([val, lbl]) => (
                <button key={val} onClick={() => setRegime(val)} style={{ flex: 1, padding: "8px 6px", borderRadius: 8, border: `1px solid ${regime === val ? color || C.violet : C.border}`, background: regime === val ? `${color || C.violet}18` : "transparent", color: regime === val ? color || C.violet : C.textSub, fontSize: 10, fontWeight: regime === val ? 700 : 400, cursor: "pointer", fontFamily: "inherit", lineHeight: 1.4, textAlign: "center" }}>
                  {lbl}
                </button>
              ))}
            </div>

            {/* Input net souhaité */}
            <div style={{ marginBottom: 12 }}>
              <div style={{ fontSize: 11, color: C.textSub, marginBottom: 6 }}>Revenu net souhaité (€/h)</div>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <input
                  type="number" min={1} max={200} step={0.5}
                  value={netSouhaite}
                  onChange={e => setNetSouhaite(Math.max(1, Number(e.target.value)))}
                  style={{ width: 80, padding: "8px 10px", borderRadius: 8, border: `1px solid ${C.border}`, background: "rgba(255,255,255,0.06)", color: C.text, fontSize: 14, fontWeight: 700, fontFamily: "inherit", textAlign: "center" }}
                />
                <span style={{ color: C.textSub, fontSize: 12 }}>€/h net</span>
              </div>
            </div>

            {/* Résultat */}
            <div style={{ background: "#0D1B3E", borderRadius: 10, padding: "12px 14px", border: `1px solid ${color || C.violet}33` }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
                <span style={{ fontSize: 12, color: C.textSub }}>Revenu net</span>
                <span style={{ fontSize: 13, fontWeight: 700, color: C.text }}>{formatMontant(netSouhaite)}/h</span>
              </div>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
                <span style={{ fontSize: 12, color: C.textSub }}>Charges URSSAF ({pourcentage(taux)})</span>
                <span style={{ fontSize: 13, fontWeight: 700, color: "#F25E5E" }}>+{formatMontant(charges)}/h</span>
              </div>
              <div style={{ height: 1, background: C.border, marginBottom: 8 }} />
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <span style={{ fontSize: 12, fontWeight: 700, color: C.text }}>Tarif à facturer</span>
                <span style={{ fontSize: 17, fontWeight: 800, color: color || C.violet }}>{formatMontant(tarifFact)}/h</span>
              </div>
            </div>

            <div style={{ fontSize: 10, color: C.textMuted, marginTop: 8, lineHeight: 1.5 }}>
              * Taux 2026 de l'URSSAF. N'inclut pas la CFE (~200–600 €/an) ni la TVA (franchise en base si CA &lt; 37 500 €).
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export function PrestaProfileEditScreen({ onBack }) {
  const [meta, setMeta] = useState(null);
  const [dispos, setDispos] = useState({});
  const [dispoImmediat, setDispoImmediat] = useState(true);
  const [tarifNet, setTarifNet] = useState(13);
  const [langues, setLangues] = useState(["Français"]);
  const [competences, setCompetences] = useState([]);
  const [statutPro, setStatutPro] = useState("auto-entrepreneur");
  const [rayon, setRayon] = useState(20);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [saveError, setSaveError] = useState(null);
  const [sessionExpired, setSessionExpired] = useState(false);
  const [telephone, setTelephone] = useState("");
  const [iban, setIban]           = useState("");
  const [photoUrl, setPhotoUrl]       = useState(null);
  // null : aucune photo déposée ; sinon « verifiee » ou « attente ».
  const [photoStatut, setPhotoStatut] = useState(null);
  const [previewUrl, setPreviewUrl]   = useState(null);
  const [photoAuth, setPhotoAuth]     = useState(false);
  const [photoUploading, setPhotoUploading] = useState(false);
  // Change quand le CV arrive de `profiles` : l'éditeur, qui prend sa valeur au
  // montage, est alors remonté avec le bon contenu.
  const [cvVersion, setCvVersion] = useState(0);

  useEffect(()=>{
    (async () => {
      const { data: { session } } = await supabase.auth.getSession().catch(() => ({ data: {} }));
      const m = session?.user?.user_metadata || {};
      setMeta(m);
      // La photo est le document `photo` du bucket — celle que les clients
      // voient une fois validée —, et non plus profiles.avatar_url (30/09/2026).
      if (session?.user?.id) {
        // L'IBAN vit dans profiles.rib — c'est là que le back-office et les
        // virements le lisent. user_metadata n'est qu'un repli pour les comptes
        // qui l'y avaient enregistré avant le 24/09/2026.
        // Le CV aussi, depuis le 29/09/2026 (profiles.cv) ; user_metadata.cv
        // n'est qu'un repli pour les comptes pas encore réenregistrés.
        maPhoto(session.user.id).then(ph => {
          setPhotoUrl(ph.url);
          setPhotoStatut(ph.deposee ? (ph.verifiee ? "verifiee" : "attente") : null);
        });
        supabase.from("profiles").select("rib,cv").eq("id", session.user.id).single()
          .then(({ data, error }) => {
            if (error) console.error("[profil] lecture du profil :", error.message);
            if (data?.rib) setIban(data.rib);
            if (data?.cv) { setMeta(mm => ({ ...(mm || {}), cv: data.cv })); setCvVersion(v => v + 1); }
          });
      }
      // Charge le nouvel objet par jour, ou reconstruit depuis l'ancien format plat
      if (m.dispon_jours_creneaux && Object.keys(m.dispon_jours_creneaux).length > 0) {
        setDispos(m.dispon_jours_creneaux);
      } else if (m.dispon_jours?.length) {
        // Repli pour les comptes antérieurs au format par jour. Il lisait
        // `m.dispon_creneaux`, un champ que plus rien n'écrit : chaque jour
        // était donc reconstruit VIDE. L'écran s'ouvrait sans aucune plage
        // cochée, et le premier enregistrement effaçait les disponibilités —
        // `dispon_jours` se déduit des jours ayant au moins une plage.
        // À défaut de savoir quelles plages, on les prend toutes : un jour
        // déclaré disponible l'était, au minimum, pour quelque chose.
        const rebuilt = {};
        (m.dispon_jours || []).forEach(j => { rebuilt[j] = [...PLAGES]; });
        setDispos(rebuilt);
      }
      setDispoImmediat(m.dispo_immediat !== false);
      setTarifNet(m.tarif_net || 13);
      setLangues(m.langues?.length ? m.langues : ["Français"]);
      setCompetences(m.competences || []);
      setStatutPro(m.statut_pro || "auto-entrepreneur");
      setRayon(m.zone_km || 20);
      setTelephone(m.telephone||"");
      setIban(m.rib||"");
      setPhotoAuth(m.photo_public_auth || false);
    })();
  },[]);

  const toggle = (arr, setArr, item) =>
    setArr(prev => prev.includes(item) ? prev.filter(x=>x!==item) : [...prev, item]);

  const handlePhotoUpload = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    // Mêmes contrôles que la carte de dépôt : type, poids, et au moins
    // 400 × 400 px quand le navigateur sait lire l'image.
    const refus = await validateDoc(file, "photo");
    if (refus) { showToast(refus); return; }
    setPhotoUploading(true);
    try {
      // Convertie en JPEG quand c'est possible : un HEIC d'iPhone ne s'affiche
      // pas dans Chrome, et le client verrait une image cassée. 1000 px au plus.
      // Si le navigateur ne sait pas décoder (pellicule iOS), on envoie le
      // fichier d'origine plutôt que de bloquer — comme la carte de dépôt.
      let envoi = file;
      let apercu = null;
      try {
        const source = await lireEnDataUrl(file);
        apercu = await new Promise((resolve, reject) => {
          const img = new Image();
          const minuteur = setTimeout(() => reject(new Error("décodage trop long")), 3000);
          img.onload = () => {
            clearTimeout(minuteur);
            const MAX = 1000;
            const ratio = Math.min(MAX / img.width, MAX / img.height, 1);
            const canvas = document.createElement("canvas");
            canvas.width  = Math.round(img.width  * ratio);
            canvas.height = Math.round(img.height * ratio);
            canvas.getContext("2d").drawImage(img, 0, 0, canvas.width, canvas.height);
            // toBlob, et non fetch(dataURL) : la politique de sécurité du site
            // (connect-src) refuse les adresses data:, et l'envoi repartait en
            // silence avec le fichier d'origine (constaté en recette, e2e/27).
            canvas.toBlob(b => b
              ? resolve({ blob: b, apercu: canvas.toDataURL("image/jpeg", 0.85) })
              : reject(new Error("conversion JPEG refusée par le navigateur")), "image/jpeg", 0.85);
          };
          img.onerror = () => { clearTimeout(minuteur); reject(new Error("image illisible par le navigateur")); };
          img.src = source;
        });
        envoi = apercu.blob;
        apercu = apercu.apercu;
      } catch (err) {
        console.error("[profil] conversion JPEG impossible, envoi du fichier d'origine :", err?.message);
      }
      // Envoyée tout de suite, comme les autres pièces : elle repasse en
      // attente de vérification, et le back-office la voit.
      const { data: { session } } = await supabase.auth.getSession();
      const uid = session?.user?.id;
      if (!uid) throw new Error("Session expirée — reconnectez-vous.");
      await deposerPhoto(uid, envoi, { remplacement: photoStatut !== null });
      if (apercu) { setPreviewUrl(apercu); setPhotoUrl(apercu); }
      else maPhoto(uid).then(ph => setPhotoUrl(ph.url));
      setPhotoStatut("attente");
      showToast("Photo envoyée — visible des clients après vérification par ALANE");
    } catch (err) {
      console.error("[profil] photo non envoyée :", err?.message);
      showToast(err?.message || "La photo n'a pas pu être envoyée.");
    }
    setPhotoUploading(false);
  };

  const handleSave = async () => {
    setSaving(true); setSaveError(null); setSessionExpired(false);
    try {
      // Force-refresh session before update to ensure valid token
      const { data: refreshData, error: refreshErr } = await supabase.auth.refreshSession();
      if (refreshErr || !refreshData?.session) {
        setSaving(false);
        setSessionExpired(true);
        return;
      }

      // L'IBAN s'enregistre dans profiles.rib, jamais dans user_metadata.
      //
      // Cet écran l'écrivait dans user_metadata SEULEMENT : une coordonnée
      // bancaire voyageait dans chaque jeton (CLAUDE.md §1.1), et profiles.rib,
      // que lisent le back-office et les virements, restait vide. Depuis le
      // 24/09/2026 l'IBAN ne se saisit plus à l'inscription mais ici, une fois
      // l'adresse e-mail confirmée : ce chemin doit donc être juste.
      const ibanPropre = (iban || "").replace(/\s/g, "").toUpperCase();
      if (ibanPropre && checkIban(ibanPropre) !== true) {
        setSaving(false);
        setSaveError("IBAN incorrect : vérifiez les chiffres (la clé de contrôle ne correspond pas).");
        return;
      }
      const uidRib = refreshData.session.user.id;
      const { data: ribRows, error: ribErr } = await supabase.from("profiles")
        .update({ rib: ibanPropre || null }).eq("id", uidRib).select("id");
      if (ribErr || !ribRows?.length) {
        throw new Error("Votre IBAN n'a pas pu être enregistré. Réessayez." + (ribErr?.message ? ` (${ribErr.message})` : ""));
      }
      // Le CV dans profiles, vérifié : c'est seulement s'il y est bien écrit
      // qu'on le retire ensuite du jeton. Sinon, il serait perdu.
      const { data: cvRows, error: cvErr } = await supabase.from("profiles")
        .update({ cv: nettoyerCv(meta?.cv) }).eq("id", uidRib).select("id");
      if (cvErr || !cvRows?.length) {
        throw new Error("Votre parcours n'a pas pu être enregistré. Réessayez." + (cvErr?.message ? ` (${cvErr.message})` : ""));
      }

      const profileData = {
        dispon_jours: JOURS.filter(j => (dispos[j]||[]).length > 0),
        dispon_jours_creneaux: dispos,
        dispo_immediat: dispoImmediat,
        tarif_net: Number(tarifNet), langues, competences, statut_pro: statutPro, zone_km: rayon,
        // `rib: null` retire du jeton l'IBAN qu'y avaient laissé les anciennes
        // versions de cet écran — il vient d'être enregistré dans profiles.
        telephone, rib: null,
        photo_public_auth: photoAuth,
        // Le CV est enregistré dans profiles juste au-dessus ; on le retire du
        // jeton, où il n'a rien à faire (CLAUDE.md règle 1.1).
        cv: null,
      };
      // photo_url ne doit JAMAIS retourner dans user_metadata : ce champ est encodé
      // dans le JWT, et un data URI de 60 Ko y dépasse la limite d'en-tête HTTP.
      const { error } = await supabase.auth.updateUser({ data: profileData });
      if (error) {
        if (error.status === 401 || error.message?.toLowerCase().includes("token") || error.message?.toLowerCase().includes("session")) {
          setSaving(false);
          setSessionExpired(true);
          return;
        }
        throw new Error(error.message);
      }

      setSaving(false);
      setSaved(true);
      setTimeout(() => { setSaved(false); onBack(); }, 1200);
    } catch (e) {
      setSaving(false);
      setSaveError(e?.message || "Erreur lors de l'enregistrement.");
      setTimeout(() => setSaveError(null), 5000);
    }
  };

  const secteurInfo = meta?.secteur ? SECTORS.find(s=>s.id===meta?.secteur) : null;
  const color = secteurInfo?.color || C.accentGold;
  const sliderMin = 1;
  const sliderMax = 100;
  const compListe = COMPETENCES_PAR_METIER[meta?.metier] || COMPETENCES_PAR_SECTEUR[meta?.secteur] || [];

  const hasDispos = Object.values(dispos).some(slots => slots.length > 0);
  const completePct = (
    (photoUrl ? 15 : 0) +
    (meta?.bio ? 15 : 0) +
    (tarifNet > 0 ? 10 : 0) +
    (hasDispos ? 20 : 0) +
    (langues.filter(l => l !== "Français").length > 0 ? 10 : 0) +
    (telephone ? 10 : 0) +
    (iban ? 10 : 0) +
    (dispoImmediat ? 10 : 0)
  );
  const completeColor = completePct >= 80 ? "#22c55e" : completePct >= 50 ? "#f59e0b" : "#ef4444";
  // Indicateur coloré : rouge si manquant, couleur secteur si rempli
  const dot = (filled) => <span style={{ color: filled ? color : "#ef4444", fontWeight:700, fontSize:13 }}>●</span>;

  return (
    <div style={{ minHeight:"100%", background:`linear-gradient(180deg,#0A1628,#0D1B3E)`, paddingBottom:100 }}>
      <div style={{ background:`linear-gradient(135deg,${color}55,${color}22)`, padding:"52px 22px 22px" }}>
        <button onClick={onBack} style={{ background:"rgba(255,255,255,0.15)", border:"none", borderRadius:10, padding:"7px 14px", color:"#fff", cursor:"pointer", fontSize:13, marginBottom:14 }}>← Retour</button>
        <h2 style={{ color:"#fff", fontSize:20, fontWeight:700, margin:0, fontFamily:font.display }}>✏️ Modifier mon profil</h2>
        {meta?.metier && <div style={{ color:"rgba(255,255,255,0.7)", fontSize:13, marginTop:4 }}>{secteurInfo?.label} · {meta.metier}</div>}
        <div style={{ marginTop:14 }}>
          <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center", marginBottom:5 }}>
            <span style={{ color:"rgba(255,255,255,0.75)", fontSize:12, fontWeight:600 }}>Profil complété à</span>
            <span style={{ color:completeColor, fontSize:13, fontWeight:800 }}>{completePct}%</span>
          </div>
          <div style={{ height:6, borderRadius:3, background:"rgba(255,255,255,0.15)", overflow:"hidden" }}>
            <div style={{ height:"100%", width:`${completePct}%`, background:completeColor, borderRadius:3, transition:"width 0.5s" }} />
          </div>
        </div>
      </div>

      <div style={{ padding:"20px 18px" }}>
        {/* Photo de profil */}
        <div style={{ background:"#0D1B3E", border:`1px solid ${C.border}`, borderRadius:r, padding:"16px", marginBottom:14 }}>
          <label style={{ display:"block", fontSize:12, color:C.textSub, fontWeight:600, marginBottom:12, textTransform:"uppercase", letterSpacing:0.8 }}>
            Photo de profil {dot(!!(previewUrl || photoUrl))}
          </label>
          <div style={{ display:"flex", alignItems:"center", gap:14, marginBottom:14 }}>
            <div style={{ width:68, height:68, borderRadius:"50%", background:`${color}22`, border:`2px solid ${color}44`, overflow:"hidden", display:"flex", alignItems:"center", justifyContent:"center", fontSize:30, flexShrink:0 }}>
              {(previewUrl || photoUrl)
                ? <img src={previewUrl || photoUrl} alt="Photo de profil" style={{ width:"100%", height:"100%", objectFit:"cover" }} onError={() => { setPreviewUrl(null); setPhotoUrl(null); console.error("[profil] photo non affichable"); }} />
                : "📷"}
            </div>
            <div>
              <label style={{ display:"inline-block", padding:"9px 16px", background:`${color}22`, border:`1px solid ${color}55`, borderRadius:10, color, fontWeight:700, fontSize:13, cursor: photoUploading ? "not-allowed" : "pointer" }}>
                {photoUploading ? "Envoi en cours…" : (previewUrl || photoUrl) ? "Changer la photo" : "Ajouter une photo"}
                <input type="file" accept="image/*" style={{ display:"none" }} onChange={handlePhotoUpload} disabled={photoUploading} />
              </label>
              {!photoUploading && photoStatut === "verifiee" && <div style={{ color:C.success, fontSize:12, marginTop:6 }}>✓ Photo vérifiée par ALANE</div>}
              {!photoUploading && photoStatut === "attente" && <div style={{ color:C.accentGold, fontSize:12, marginTop:6, lineHeight:1.4 }}>⏳ En attente de vérification — les clients la verront une fois validée par ALANE</div>}
              {!photoUploading && photoStatut === null && <div style={{ color:C.textSub, fontSize:12, marginTop:6, lineHeight:1.4 }}>Visage de face, bien éclairé : c'est la photo que vos clients verront, après vérification.</div>}
            </div>
          </div>
          <label style={{ display:"flex", alignItems:"flex-start", gap:10, cursor:"pointer" }}>
            <input type="checkbox" checked={photoAuth} onChange={e=>setPhotoAuth(e.target.checked)} style={{ accentColor:color, width:16, height:16, marginTop:2, flexShrink:0 }} />
            <span style={{ color:C.textSub, fontSize:13, lineHeight:1.4 }}>J'autorise l'affichage de ma photo sur mon profil public visible par les clients</span>
          </label>
        </div>

        {/* Tarif */}
        <div style={{ background:"#0D1B3E", border:`1px solid ${C.border}`, borderRadius:r, padding:"16px", marginBottom:14 }}>
          <label style={{ display:"block", fontSize:12, color:C.textSub, fontWeight:600, marginBottom:12, textTransform:"uppercase", letterSpacing:0.8 }}>
            Tarif horaire net : <span style={{ color, fontWeight:800, fontSize:15 }}>{formatMontant(tarifNet)}/h</span>
          </label>
          <input type="range" min={sliderMin} max={sliderMax} step={0.5} value={tarifNet} onChange={e=>setTarifNet(Number(e.target.value))} style={{ width:"100%", accentColor:color, marginBottom:6 }} />
          <div style={{ display:"flex", justifyContent:"space-between", color:C.textMuted, fontSize:11 }}><span>{sliderMin} €</span><span>{sliderMax} €</span></div>
          <TarifSimulateur secteur={meta?.secteur} metier={meta?.metier} tarifNet={tarifNet} color={color} />
        </div>

        {/* Disponibilités par jour */}
        <div style={{ background:"#0D1B3E", border:`1px solid ${C.border}`, borderRadius:r, padding:"16px", marginBottom:14 }}>
          <div style={{ fontWeight:700, color:C.text, fontSize:13, marginBottom:4 }}>📅 Disponibilités {dot(hasDispos)}</div>
          <div style={{ color:C.textSub, fontSize:12, marginBottom:14 }}>Sélectionnez vos créneaux jour par jour</div>
          {JOURS.map(jour => {
            const sel = dispos[jour] || [];
            const hasSel = sel.length > 0;
            return (
              <div key={jour} style={{ marginBottom:8, borderRadius:10, border:`2px solid ${hasSel?color:C.border}`, overflow:"hidden", transition:"border-color 0.2s" }}>
                <div style={{ padding:"9px 13px", background:hasSel?`${color}10`:"transparent", display:"flex", alignItems:"center", justifyContent:"space-between" }}>
                  <span style={{ fontWeight:700, color:hasSel?color:C.text, fontSize:13 }}>{jour}</span>
                  {hasSel
                    ? <span style={{ fontSize:11, color:color, fontWeight:600 }}>{sel.map(c=>c.split(" ")[0]).join(" · ")}</span>
                    : <span style={{ color:C.textSub, fontSize:11 }}>Non disponible</span>}
                </div>
                <div style={{ padding:"7px 13px", display:"flex", gap:6, flexWrap:"wrap", borderTop:`1px solid ${C.border}`, background:"rgba(0,0,0,0.1)" }}>
                  {PLAGES.map(plage => {
                    const active = sel.includes(plage);
                    return (
                      <button key={plage} onClick={()=>setDispos(prev=>{ const cur=prev[jour]||[]; return {...prev,[jour]:active?cur.filter(x=>x!==plage):[...cur,plage]}; })}
                        style={{ padding:"6px 12px", borderRadius:8, border:"none", cursor:"pointer", fontFamily:"inherit", fontSize:12, fontWeight:active?700:500, background:active?color:"rgba(255,255,255,0.07)", color:active?C.white:C.textSub, transition:"all 0.15s" }}>
                        {plage.split(" ")[0]}
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
          <div style={{ height:8 }} />
          <div onClick={()=>setDispoImmediat(!dispoImmediat)} style={{ display:"flex", alignItems:"center", justifyContent:"space-between", cursor:"pointer" }}>
            <span style={{ color:C.text, fontSize:13 }}>Disponible immédiatement</span>
            <div style={{ width:40, height:22, borderRadius:11, background:dispoImmediat?color:"rgba(255,255,255,0.15)", position:"relative", transition:"background 0.2s" }}>
              <div style={{ position:"absolute", top:2, left:dispoImmediat?20:2, width:18, height:18, borderRadius:"50%", background:"#fff", transition:"left 0.2s" }} />
            </div>
          </div>
        </div>

        {/* Langues */}
        <div style={{ background:"#0D1B3E", border:`1px solid ${C.border}`, borderRadius:r, padding:"16px", marginBottom:14 }}>
          <div style={{ fontWeight:700, color:C.text, fontSize:13, marginBottom:12 }}>🌐 Langues parlées</div>
          <div style={{ display:"flex", flexWrap:"wrap", gap:8 }}>
            {LANGUES_LIST.map(l=>(
              <button key={l} onClick={()=>{ if(l==="Français") return; toggle(langues,setLangues,l); }} style={{ padding:"7px 12px", borderRadius:100, border:`1px solid ${langues.includes(l)?color:C.border}`, background:langues.includes(l)?`${color}25`:"transparent", color:langues.includes(l)?color:C.textSub, fontSize:12, fontWeight:langues.includes(l)?700:400, cursor:l==="Français"?"default":"pointer", fontFamily:"inherit", opacity:l==="Français"?0.6:1 }}>{l}{l==="Français"?" ✓":""}</button>
            ))}
          </div>
        </div>

        {/* Compétences */}
        {compListe.length > 0 && (
          <div style={{ background:"#0D1B3E", border:`1px solid ${C.border}`, borderRadius:r, padding:"16px", marginBottom:14 }}>
            <div style={{ fontWeight:700, color:C.text, fontSize:13, marginBottom:4 }}>🎯 Vos spécialités</div>
            <div style={{ fontSize:11, color:C.textSub, marginBottom:12, lineHeight:1.5 }}>Sélectionnez ce que vous maîtrisez — ces tags apparaissent sur votre profil et aident les clients à vous trouver</div>
            <div style={{ display:"flex", flexWrap:"wrap", gap:8 }}>
              {compListe.map(c=>(
                <button key={c} onClick={()=>toggle(competences,setCompetences,c)} style={{ padding:"7px 12px", borderRadius:100, border:`1px solid ${competences.includes(c)?color:C.border}`, background:competences.includes(c)?`${color}25`:"transparent", color:competences.includes(c)?color:C.textSub, fontSize:12, fontWeight:competences.includes(c)?700:400, cursor:"pointer", fontFamily:"inherit", transition:"all 0.2s" }}>{c}</button>
              ))}
            </div>
          </div>
        )}

        {/* Rayon géographique */}
        <div style={{ background:"#0D1B3E", border:`1px solid ${C.border}`, borderRadius:r, padding:"16px", marginBottom:20 }}>
          <div style={{ fontWeight:700, color:C.text, fontSize:13, marginBottom:12 }}>📍 Rayon d'intervention</div>
          <div style={{ display:"flex", flexWrap:"wrap", gap:8, marginBottom:10 }}>
            {["5","10","20","30","50","100"].map(km=>(
              <button key={km} onClick={()=>setRayon(parseInt(km))} style={{ padding:"9px 16px", borderRadius:20, border:"none", cursor:"pointer", background:rayon===parseInt(km)?color:C.grayLight, color:rayon===parseInt(km)?C.white:C.text, fontWeight:700, fontSize:13, fontFamily:"inherit" }}>{km} km</button>
            ))}
          </div>
          <p style={{ color:color, fontSize:12, fontWeight:700, margin:0 }}>Zone : {rayon} km autour de chez vous</p>
        </div>

        {/* Statut pro */}
        <div style={{ background:"#0D1B3E", border:`1px solid ${C.border}`, borderRadius:r, padding:"16px", marginBottom:20 }}>
          <div style={{ fontWeight:700, color:C.text, fontSize:13, marginBottom:12 }}>🧾 Statut professionnel</div>
          <div style={{ display:"flex", flexDirection:"column", gap:8 }}>
            {[
              { id:"auto-entrepreneur", label:"Auto-entrepreneur / Micro-entreprise", icon:"🧾" },
            ].map(s=>(
              <button key={s.id} onClick={()=>setStatutPro(s.id)} style={{ padding:"12px 14px", borderRadius:r, border:`2px solid ${statutPro===s.id?color:C.border}`, background:statutPro===s.id?`${color}20`:"rgba(255,255,255,0.03)", cursor:"pointer", fontFamily:"inherit", textAlign:"left", display:"flex", gap:10, alignItems:"center", transition:"all 0.2s" }}>
                <span style={{ fontSize:16 }}>{s.icon}</span>
                <span style={{ color:statutPro===s.id?color:C.text, fontWeight:statutPro===s.id?700:500, fontSize:13 }}>{s.label}</span>
              </button>
            ))}
          </div>
        </div>

        {/* Coordonnées */}
        <div style={{ background:"#0D1B3E", border:`1px solid ${C.border}`, borderRadius:r, padding:"16px", marginBottom:14 }}>
          <div style={{ fontWeight:700, color:C.text, fontSize:13, marginBottom:12 }}>📞 Coordonnées & paiement {dot(!!(telephone && iban))}</div>
          {meta?.date_naissance && (
            <div style={{ marginBottom:14 }}>
              <div style={{ fontSize:12, color:C.textSub, fontWeight:600, marginBottom:4 }}>🎂 Date de naissance</div>
              <div style={{ background:"#050E20", border:`1px solid ${C.border}`, borderRadius:10, padding:"11px 14px", color:C.textMuted, fontSize:14 }}>
                {(() => {
                  const dob = new Date(meta.date_naissance);
                  const today = new Date();
                  const age = today.getFullYear() - dob.getFullYear() - (today < new Date(today.getFullYear(), dob.getMonth(), dob.getDate()) ? 1 : 0);
                  return `${dob.toLocaleDateString("fr-FR")} · ${age} ans`;
                })()}
              </div>
              <div style={{ fontSize:11, color:C.textMuted, marginTop:4 }}>Non modifiable — contactez le support si erreur.</div>
            </div>
          )}
          <Input label="Téléphone" placeholder="06 12 34 56 78" icon="📱" value={telephone} onChange={e=>setTelephone(formatPhone(e.target.value))} />
          <IbanInput label="IBAN (pour recevoir vos virements)" placeholder="FR76 3000 6000 0112 3456 7890 189" value={iban} onChange={e=>setIban(e.target.value.toUpperCase())} />
        </div>

        {/* CV */}
        <div style={{ background:"#0D1B3E", border:`1px solid ${C.border}`, borderRadius:r, padding:"16px", marginBottom:20 }}>
          <div style={{ fontWeight:700, color:C.text, fontSize:13, marginBottom:4 }}>📄 Mon parcours</div>
          <div style={{ color:C.textSub, fontSize:12, marginBottom:14, lineHeight:1.5 }}>Obligatoire : les clients le consultent avant de réserver, et votre accès aux prestations n'est ouvert qu'une fois votre parcours renseigné.</div>
          <AlerteCv cv={meta?.cv} metiers={metiersDeclares(meta)} />
          <CvEditor key={cvVersion} cv={meta?.cv||{}} onChange={newCv=>setMeta(m=>({...m,cv:newCv}))} color={color} />
        </div>

        {sessionExpired && (
          <div style={{ background:"rgba(242,94,94,0.12)", border:"1px solid rgba(242,94,94,0.5)", borderRadius:12, padding:"14px 16px", marginBottom:12, textAlign:"center" }}>
            <div style={{ color:"#F25E5E", fontWeight:700, fontSize:13, marginBottom:10 }}>⚠️ Session expirée — vous devez vous reconnecter</div>
            <button onClick={async () => { await supabase.auth.signOut(); }} style={{ padding:"10px 20px", borderRadius:10, border:"none", background:"#F25E5E", color:"#fff", fontWeight:700, fontSize:13, cursor:"pointer", fontFamily:"inherit" }}>
              Se déconnecter
            </button>
          </div>
        )}
        {saveError && <div style={{ background:"rgba(242,94,94,0.12)", border:"1px solid rgba(242,94,94,0.4)", borderRadius:10, padding:"10px 14px", marginBottom:12, fontSize:13, color:"#F25E5E", textAlign:"center" }}>❌ {saveError}</div>}
        <Btn full onClick={handleSave} disabled={saving || sessionExpired} style={{ background:saveError?C.accent:color, boxShadow:`0 8px 24px ${color}44`, padding:"16px", fontSize:15 }}>
          {saving ? "Enregistrement…" : saved ? "✅ Sauvegardé !" : "Enregistrer les modifications"}
        </Btn>
      </div>
    </div>
  );
}

// `PrestaPointageScreen` vivait ici — supprimé le 11/09/2026.
//
// Écran de pointage par code à quatre chiffres, strictement injoignable :
// aucune navigation n'y menait, et il n'était même pas listé dans le panneau de
// test du back-office. Sa validation n'écrivait qu'une clé de navigateur, sans
// aucun appel serveur — le vrai pointage passe par l'action `checkin_mission`
// de `/api/missions`.
//
// Le code lui-même ne prouvait rien : dérivé de l'identifiant du prestataire et
// de la date, il se générait sans jamais voir le client.

/**
 * Pointe l'arrivée, position jointe (29/09/2026).
 *
 * Le serveur compare UNE FOIS cette position à l'adresse de la prestation et
 * ne garde que le constat (sur place, éloigné, position refusée) et la
 * distance — jamais les coordonnées. Le pointage n'est pas bloqué sans
 * position : un GPS muet en immeuble ne doit pas empêcher un prestataire
 * honnête de travailler. Le constat, lui, le dit.
 *
 * `position` : celle que la détection automatique vient de relever ; sinon,
 * un relevé est tenté ici, huit secondes au plus.
 *
 * Renvoie la réponse du serveur (objet), ou {} si elle est illisible.
 */
async function pointerArrivee(missionId, position = null) {
  let pos = position;
  if (!pos && navigator.geolocation) {
    pos = await new Promise(resolve => {
      navigator.geolocation.getCurrentPosition(
        p => resolve({ lat: p.coords.latitude, lng: p.coords.longitude, precision: p.coords.accuracy }),
        () => resolve(null), // refus ou GPS muet : le serveur le consignera comme tel
        { enableHighAccuracy: true, timeout: 8000, maximumAge: 30000 }
      );
    });
  }
  try {
    const { data: sd } = await supabase.auth.getSession();
    const token = sd?.session?.access_token;
    const r = await fetch("/api/missions", {
      method: "POST",
      headers: { "Content-Type": "application/json", "Authorization": `Bearer ${token || ""}` },
      body: JSON.stringify({ action: "checkin_mission", mission_id: missionId, ...(pos ? { lat: pos.lat, lng: pos.lng, precision: pos.precision } : {}) }),
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) console.error("[pointage] refusé :", r.status, d?.error);
    return d;
  } catch (e) {
    console.error("[pointage] envoi impossible :", e.message);
    return { error: "Erreur réseau — votre arrivée n'a pas été enregistrée. Réessayez." };
  }
}

// ═══════════════════════════════════════════════════════════════════════════
// Configurer ses virements (Stripe Connect)
// ═══════════════════════════════════════════════════════════════════════════
//
// Un virement ne part que vers un compte Stripe actif. Ce compte est créé à la
// validation du dossier, et un lien de configuration part dans l'e-mail de
// bienvenue — un lien qui EXPIRE EN 24 HEURES, décision de Stripe.
//
// Passé ce délai, le prestataire n'avait plus aucun moyen d'y revenir : pas de
// bouton, pas de renvoi, et rien à l'écran pour lui dire que ses virements
// n'étaient pas configurés. Il voyait ses prestations validées, ses factures
// émises, et aucun argent arriver.
//
// Ce bloc redemande un lien à la demande, autant de fois qu'il le faut.
export function CarteVirements({ compact = false }) {
  const [etat, setEtat] = useState(null);   // null = en cours de lecture
  const [envoi, setEnvoi] = useState(false);

  const lire = async () => {
    try {
      const { data: sd } = await supabase.auth.getSession();
      const tok = sd?.session?.access_token; if (!tok) return;
      const r = await fetch("/api/stripe-connect", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Authorization": `Bearer ${tok}` },
        body: JSON.stringify({ action: "statut" }),
      });
      const j = await r.json();
      if (r.ok) setEtat(j);
      // Un échec de lecture ne doit pas afficher « tout va bien » : sans
      // réponse, on n'affiche rien plutôt que de rassurer à tort.
      else console.error("[virements] statut illisible :", j?.error);
    } catch (e) { console.error("[virements] statut injoignable :", e.message); }
  };
  useEffect(() => { lire(); }, []);

  const configurer = async () => {
    setEnvoi(true);
    // L'onglet est ouvert DANS le clic : appelé après un `await`, Safari le
    // bloque en silence. Même parade que pour les factures.
    const onglet = window.open("", "_blank");
    try {
      const { data: sd } = await supabase.auth.getSession();
      const tok = sd?.session?.access_token;
      const r = await fetch("/api/stripe-connect", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Authorization": `Bearer ${tok}` },
        body: JSON.stringify({}),
      });
      const j = await r.json();
      if (r.ok && j.url) { if (onglet) onglet.location = j.url; else window.location.href = j.url; }
      else { onglet?.close(); showToast(j?.error || "La configuration n'a pas pu être ouverte."); }
    } catch (e) {
      onglet?.close();
      showToast(`Configuration injoignable : ${e.message}`);
    }
    setEnvoi(false);
  };

  if (!etat || etat.versable) return null;   // rien à dire quand tout est en place

  return (
    <div style={{ background:"rgba(240,180,41,0.08)", border:`1px solid ${C.accentGold}55`, borderRadius:14, padding:compact ? "12px 14px" : "16px", marginBottom:14 }}>
      <div style={{ fontWeight:800, color:C.accentGold, fontSize:13, marginBottom:6 }}>
        🏦 Vos virements ne sont pas encore configurés
      </div>
      <div style={{ color:C.textSub, fontSize:12, lineHeight:1.6, marginBottom:10 }}>
        {etat.compte
          ? "Votre compte de paiement est créé mais la configuration n'est pas terminée. Tant qu'elle ne l'est pas, aucun virement ne peut vous être envoyé — vos prestations restent payées, l'argent attend."
          : "Il vous faut un compte de paiement pour recevoir vos virements. Comptez deux minutes : votre IBAN, et les conditions de Stripe à signer."}
      </div>
      <button onClick={configurer} disabled={envoi}
        style={{ width:"100%", padding:"11px", borderRadius:12, border:"none", background:C.accentGold, color:"#231A04", fontWeight:800, fontSize:13, cursor:envoi?"default":"pointer", fontFamily:"inherit", opacity:envoi?0.6:1 }}>
        {envoi ? "Ouverture…" : etat.compte ? "Terminer la configuration →" : "Configurer mes virements →"}
      </button>
    </div>
  );
}

const STATUTS_REFERENCE = {
  en_attente: { texte: "⏳ En attente de réponse", couleur: "#F0B429" },
  confirmee:  { texte: "✅ Confirmée",              couleur: "#2ECC8F" },
  refusee:    { texte: "❌ Non confirmée",          couleur: "#F25E5E" },
  expiree:    { texte: "⌛ Sans réponse",           couleur: "#8890A8" },
};

/**
 * Les références d'expérience (09/11/2026, décision d'Alexandre) : pour les
 * métiers sans diplôme, l'expérience du CV se vérifie par une personne citée,
 * à qui ALANE écrit elle-même. Une réponse positive donne « Référence
 * confirmée ». La lecture passe par la RLS (ses propres lignes, sans la
 * réponse détaillée) ; l'ajout et l'envoi, par /api/references.
 */
function MesReferences() {
  const [refs, setRefs] = useState(null);
  const [indispo, setIndispo] = useState(false);
  const [metiers, setMetiers] = useState([]);
  const [ouvert, setOuvert] = useState(false);
  const vide = { siret:"", metier:"", annee_debut:"", annee_fin:"", contact_nom:"", contact_email:"", accord:false };
  const [f, setF] = useState(vide);
  const [etat, setEtat] = useState({ envoi:false, message:null, ok:false });

  const charger = async () => {
    const { data:u } = await supabase.auth.getUser();
    setMetiers([...new Set(metiersDeclares(u?.user?.user_metadata).map(m => (typeof m === "string" ? m : m?.metier)).filter(Boolean))]);
    const { data, error } = await supabase.from("references_experience")
      .select("id,entreprise,metier,annee_debut,annee_fin,contact_nom,statut,created_at").order("created_at");
    if (error) { console.error("[references] lecture :", error.message); setIndispo(true); return; }
    setRefs(data || []);
  };
  useEffect(() => { charger(); }, []);

  const envoyer = async () => {
    setEtat({ envoi:true, message:null, ok:false });
    try {
      const { data } = await supabase.auth.getSession();
      const jeton = data?.session?.access_token;
      if (!jeton) throw new Error("Session expirée — reconnectez-vous.");
      const r = await fetch("/api/references", { method:"POST", headers:{ "Content-Type":"application/json", "Authorization":`Bearer ${jeton}` },
        body: JSON.stringify({ action:"ajouter", ...f, annee_debut:Number(f.annee_debut), annee_fin:f.annee_fin ? Number(f.annee_fin) : null }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || `La référence n'a pas pu être envoyée (${r.status}).`);
      setEtat({ envoi:false, message:`Demande envoyée à votre référence chez ${j.entreprise}.`, ok:true });
      setF(vide); setOuvert(false); charger();
    } catch (e) {
      setEtat({ envoi:false, message:e.message, ok:false });
    }
  };

  const champ = { width:"100%", background:"rgba(255,255,255,0.06)", border:`1px solid ${C.border}`, borderRadius:10, padding:"9px 11px", color:C.text, fontSize:13, fontFamily:"inherit", marginBottom:8 };
  if (indispo) return null;
  return (
    <div style={{ background:"rgba(255,255,255,0.04)", border:`1px solid ${C.border}`, borderRadius:14, padding:"13px 14px", margin:"14px 0 10px" }}>
      <div style={{ fontWeight:700, color:C.text, fontSize:13, marginBottom:4 }}>🤝 Mes références</div>
      <div style={{ color:C.textSub, fontSize:11.5, lineHeight:1.5, marginBottom:10 }}>
        Facultatif. Citez un responsable d'une entreprise où vous avez travaillé : ALANE lui écrit, et sa confirmation s'affiche sur votre profil (« Référence confirmée »). Prévenez-le avant.
      </div>
      {(refs || []).map(x => {
        // Lien expiré (30 jours) : « sans réponse », même avant le balayage du matin.
        const statut = statutAffiche(x);
        const st = STATUTS_REFERENCE[statut] || STATUTS_REFERENCE.en_attente;
        return (
          <div key={x.id} style={{ display:"flex", justifyContent:"space-between", gap:8, padding:"8px 0", borderTop:`1px solid ${C.border}` }}>
            <div style={{ minWidth:0 }}>
              <div style={{ color:C.text, fontSize:12.5, fontWeight:600 }}>{x.entreprise}</div>
              <div style={{ color:C.textMuted, fontSize:11 }}>{x.metier} · {x.annee_fin && x.annee_fin !== x.annee_debut ? `${x.annee_debut}–${x.annee_fin}` : x.annee_debut} · {x.contact_nom}</div>
            </div>
            <span style={{ color:st.couleur, fontSize:11, fontWeight:700, whiteSpace:"nowrap" }}>{st.texte}</span>
          </div>
        );
      })}
      {etat.message && <div style={{ margin:"8px 0", fontSize:11.5, color: etat.ok ? C.success : "#F25E5E" }}>{etat.message}</div>}
      {refs && refs.filter(x => referenceVivante(x)).length < MAX_REFERENCES && !ouvert && (
        <button onClick={()=>{ setOuvert(true); setEtat({ envoi:false, message:null, ok:false }); }}
          style={{ marginTop:8, background:"none", border:`1px solid ${C.violet}66`, color:C.violet, borderRadius:10, padding:"8px 12px", fontWeight:700, fontSize:12, cursor:"pointer" }}>
          + Ajouter une référence
        </button>
      )}
      {ouvert && (
        <div style={{ marginTop:10 }}>
          <input style={champ} inputMode="numeric" placeholder="SIRET de l'entreprise (14 chiffres)" value={f.siret} onChange={e=>setF({...f, siret:e.target.value})} />
          <select style={champ} value={f.metier} onChange={e=>setF({...f, metier:e.target.value})}>
            <option value="">Métier exercé…</option>
            {metiers.map(m => <option key={m} value={m}>{m}</option>)}
          </select>
          <div style={{ display:"flex", gap:8 }}>
            <input style={champ} inputMode="numeric" placeholder="Année de début" value={f.annee_debut} onChange={e=>setF({...f, annee_debut:e.target.value})} />
            <input style={champ} inputMode="numeric" placeholder="Année de fin (vide = en cours)" value={f.annee_fin} onChange={e=>setF({...f, annee_fin:e.target.value})} />
          </div>
          <input style={champ} placeholder="Nom de votre responsable" value={f.contact_nom} onChange={e=>setF({...f, contact_nom:e.target.value})} />
          <input style={champ} type="email" placeholder="Son adresse e-mail professionnelle" value={f.contact_email} onChange={e=>setF({...f, contact_email:e.target.value})} />
          <label style={{ display:"flex", gap:8, alignItems:"flex-start", color:C.textSub, fontSize:11.5, lineHeight:1.45, margin:"4px 0 10px" }}>
            <input type="checkbox" checked={f.accord} onChange={e=>setF({...f, accord:e.target.checked})} />
            Cette personne m'a donné son accord pour qu'ALANE la contacte.
          </label>
          <div style={{ display:"flex", gap:8 }}>
            <button onClick={()=>setOuvert(false)} style={{ flex:1, background:"none", border:`1px solid ${C.border}`, color:C.textSub, borderRadius:10, padding:"9px", fontSize:12, cursor:"pointer" }}>Annuler</button>
            <button onClick={envoyer} disabled={etat.envoi || !f.accord}
              style={{ flex:2, background:C.violet, color:"#fff", border:"none", borderRadius:10, padding:"9px", fontWeight:700, fontSize:12, cursor:"pointer", opacity:(etat.envoi || !f.accord) ? 0.5 : 1 }}>
              {etat.envoi ? "Envoi…" : "Envoyer la demande"}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * La référence d'un titre : numéro de carte professionnelle (CNAPS, éducateur
 * sportif…) ou clé de vérification diplome.gouv.fr. Facultative ; elle permet
 * au back-office de vérifier le titre en un clic sur le site officiel, au lieu
 * de lire un numéro sur un scan ou de rappeler le prestataire (09/11/2026).
 */
function ChampReferenceTitre() {
  const [valeur, setValeur] = useState("");
  const [etat, setEtat] = useState({ envoi: false, message: null, ok: false });
  const envoyer = async () => {
    setEtat({ envoi: true, message: null, ok: false });
    try {
      await enregistrerReference(valeur.trim());
      setEtat({ envoi: false, message: "Référence enregistrée : ALANE vérifiera votre titre sur le site officiel.", ok: true });
    } catch (e) {
      setEtat({ envoi: false, message: e.message, ok: false });
    }
  };
  return (
    <div style={{ background:"rgba(255,255,255,0.04)", border:`1px solid ${C.border}`, borderRadius:14, padding:"12px 14px", marginBottom:10 }}>
      <div style={{ fontWeight:700, color:C.text, fontSize:12.5, marginBottom:4 }}>🔎 Accélérer la vérification de vos titres</div>
      <div style={{ color:C.textSub, fontSize:11.5, lineHeight:1.5, marginBottom:8 }}>
        Facultatif : le numéro de votre carte professionnelle (CNAPS, éducateur sportif…) ou la clé de vérification de votre diplôme obtenue sur diplome.gouv.fr.
      </div>
      <div style={{ display:"flex", gap:8 }}>
        <input value={valeur} onChange={e=>setValeur(e.target.value)} maxLength={80} placeholder="Numéro ou clé"
          style={{ flex:1, minWidth:0, background:"rgba(255,255,255,0.06)", border:`1px solid ${C.border}`, borderRadius:10, padding:"9px 11px", color:C.text, fontSize:13, fontFamily:"inherit" }} />
        <button onClick={envoyer} disabled={etat.envoi || valeur.trim().length < 3}
          style={{ background:C.violet, color:"#fff", border:"none", borderRadius:10, padding:"9px 14px", fontWeight:700, fontSize:12, cursor:"pointer", opacity:(etat.envoi || valeur.trim().length < 3) ? 0.5 : 1 }}>
          {etat.envoi ? "Envoi…" : "Enregistrer"}
        </button>
      </div>
      {etat.message && <div style={{ marginTop:7, fontSize:11.5, color: etat.ok ? C.success : "#F25E5E" }}>{etat.message}</div>}
    </div>
  );
}

/**
 * Un métier réglementé ajouté après l'activation reste fermé tant que son titre
 * n'est pas vérifié (décision d'Alexandre, 29/09/2026 — peutExercer()). Le
 * document « diplômes » peut pourtant s'afficher « validé » : il l'a été pour
 * les titres d'alors. Sans ce bandeau, le prestataire ne saurait pas pourquoi
 * ce métier ne lui propose rien.
 */
export function AlerteTitresACompleter({ onNavigate }) {
  const [manquants, setManquants] = useState([]);
  // Les métiers au contact d'enfants fermés faute d'extrait de casier vérifié et
  // valable (09/11/2026) : peutExercer() les retire, ce bandeau dit pourquoi.
  const [casierManquant, setCasierManquant] = useState([]);
  useEffect(() => {
    supabase.auth.getUser().then(async ({ data }) => {
      const u = data?.user;
      if (!u) return;
      const { data: rows, error } = await supabase.from("documents")
        .select("type,verified,verified_at,titres_couverts,expires_at").eq("prestataire_id", u.id).in("type", ["diplomes", "casier"]);
      if (error) { console.error("[titres] justificatif illisible :", error.message); return; }
      // Le métier principal compte même quand metiers_list est rempli : le
      // back-office le contrôle (#972), le prestataire doit voir ce qu'on lui
      // demande (relecture du 03/10/2026).
      const metiers = metiersDeclares(u.user_metadata);
      setManquants(titresNonCouverts(metiers, (rows || []).find(r => r.type === "diplomes") || null));
      const casier = (rows || []).find(r => r.type === "casier");
      const libelles = [...new Set(metiers.map(m => (typeof m === "string" ? m : m?.metier)).filter(Boolean))];
      setCasierManquant(casierValide({ casier: casier || null }) ? [] : libelles.filter(casierExige));
    });
  }, []);
  if (!manquants.length && !casierManquant.length) return null;
  return (
    <div style={{ background:"rgba(240,180,41,0.10)", border:"1px solid rgba(240,180,41,0.40)", borderRadius:16, padding:"14px 16px", marginBottom:14 }}>
      <div style={{ fontWeight:800, color:"#F0B429", fontSize:13, marginBottom:4 }}>⚖️ Justificatif à fournir</div>
      <div style={{ color:C.textSub, fontSize:12, lineHeight:1.55 }}>
        {manquants.map(q => (
          <div key={q.titre}>« {q.metiers.join(" », « ")} » : <strong style={{ color:C.text }}>{q.titre}</strong> ({q.texte}).</div>
        ))}
        {casierManquant.length > 0 && (
          <div>« {casierManquant.join(" », « ")} » : <strong style={{ color:C.text }}>extrait de casier judiciaire (bulletin n° 3)</strong> de moins de 3 mois, vérifié et renouvelé chaque année.</div>
        )}
        <div style={{ marginTop:6 }}>Ce métier ne vous est pas proposé tant que ce justificatif n'a pas été vérifié. Vos autres métiers restent ouverts.</div>
      </div>
      <button onClick={() => onNavigate("doc_upload")} style={{ marginTop:10, padding:"9px 14px", borderRadius:10, border:"none", background:"#F0B429", color:"#050E20", fontWeight:800, fontSize:12, cursor:"pointer", fontFamily:"inherit" }}>
        Déposer le justificatif
      </button>
    </div>
  );
}

// Le prestataire déclare son SIRET, une seule fois (13/11/2026). Vérifié par
// le serveur — format, clé de contrôle, registre des entreprises — avant
// d'être enregistré : le navigateur n'a pas le droit d'écrire ce champ.
function SaisieSiret({ onEnregistre }) {
  const [valeur, setValeur] = useState("");
  const [etat, setEtat] = useState({ envoi:false, erreur:"" });
  const envoyer = async () => {
    setEtat({ envoi:true, erreur:"" });
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const r = await fetch("/api/support", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Authorization": `Bearer ${session?.access_token || ""}` },
        body: JSON.stringify({ action: "declarer_siret", siret: valeur }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || `Erreur ${r.status}`);
      setEtat({ envoi:false, erreur:"" });
      onEnregistre(valeur.replace(/[\s.-]/g, ""), j.entreprise || "votre entreprise");
    } catch (e) {
      console.error("[siret] déclaration refusée :", e.message);
      setEtat({ envoi:false, erreur:e.message });
    }
  };
  const chiffres = valeur.replace(/[\s.-]/g, "");
  return (
    <div onClick={e => e.stopPropagation()} style={{ marginTop:8 }}>
      <div style={{ display:"flex", gap:8 }}>
        <input type="text" inputMode="numeric" autoComplete="off" placeholder="14 chiffres" value={valeur}
          onChange={e => setValeur(e.target.value)} aria-label="Numéro SIRET"
          style={{ flex:1, minWidth:0, padding:"8px 10px", borderRadius:8, border:`1px solid ${C.violet}55`, background:"rgba(255,255,255,0.06)", color:C.text, fontFamily:"inherit" }} />
        <button disabled={etat.envoi || chiffres.length !== 14} onClick={envoyer}
          style={{ padding:"8px 12px", borderRadius:8, border:"none", background: chiffres.length === 14 ? C.violet : "rgba(255,255,255,0.12)", color:"#fff", fontWeight:700, fontSize:12, cursor: chiffres.length === 14 && !etat.envoi ? "pointer" : "default", fontFamily:"inherit" }}>
          {etat.envoi ? "Vérification…" : "Enregistrer"}
        </button>
      </div>
      {etat.erreur && <div style={{ color:C.danger || "#F25E5E", fontSize:11, marginTop:6, lineHeight:1.5 }}>{etat.erreur}</div>}
      <div style={{ color:C.textMuted, fontSize:10, marginTop:6, lineHeight:1.5 }}>
        Pas encore immatriculé ? Créez votre micro-entreprise, gratuitement, sur procedures.inpi.fr. Une fois enregistré, votre SIRET ne se modifie que par le support.
      </div>
    </div>
  );
}

export function PrestaOnboardingChecklist({ onNavigate }) {
  // ═══════════════════════════════════════════════════════════════════════
  // CE QUI RESTE À FAIRE, ET RIEN D'AUTRE
  // ═══════════════════════════════════════════════════════════════════════
  //
  // Cette liste répétait ce que l'inscription venait de collecter — secteur,
  // métier, disponibilités, tarif — et omettait les deux seules choses qui
  // empêchent réellement de travailler : les documents justificatifs et les
  // mandats.
  //
  // Elle annonçait donc « 4/5 étapes complétées » à un prestataire qui, faute
  // de documents vérifiés, n'apparaissait dans aucun catalogue et ne recevait
  // aucune proposition. Un guide qui rassure au lieu d'orienter est pire que
  // pas de guide : il fait croire que l'attente est normale.
  //
  // Les quatre premières lignes sont retirées : elles sont obligatoires dans le
  // parcours d'inscription, donc toujours vertes.
  const [meta, setMeta] = useState(null);
  const [profil, setProfil] = useState(null);
  const [nbDocs, setNbDocs] = useState(null);
  const [siretEnregistre, setSiretEnregistre] = useState("");
  const [dismissed, setDismissed] = useState(() => { try { return localStorage.getItem("alane_presta_checklist_dismissed") === "1"; } catch { return false; } });

  useEffect(() => {
    supabase.auth.getUser().then(async ({ data }) => {
      const u = data?.user;
      if (!u) return;
      setMeta(u.user_metadata || {});
      // Les mandats et l'accès aux prestations vivent dans `profiles`, jamais
      // dans le jeton : c'est le serveur qui les accorde.
      const { data: p, error } = await supabase
        .from("profiles")
        .select("mandat_facturation_at,mandat_encaissement_at,missions_enabled,missions_enabled_at,status,rib,stripe_account_id,stripe_account_status,cv,siret")
        .eq("id", u.id).single();
      if (error) console.error("[premiers pas] profil illisible :", error.message);
      setProfil(p || {});
      const { count, error: eDocs } = await supabase
        .from("documents").select("id", { count: "exact", head: true }).eq("prestataire_id", u.id);
      if (eDocs) console.error("[premiers pas] documents illisibles :", eDocs.message);
      setNbDocs(count ?? 0);
    });
  }, []);

  if (!meta || !profil || nbDocs === null) return null;
  // Le SIRET se déclare ICI, et nulle part ailleurs : tant qu'il manque, la
  // liste reste affichée même si elle a été fermée — la relance et l'e-mail de
  // validation y renvoient (13/11/2026).
  const siretComplet = /^\d{14}$/.test(String(profil.siret || ""));
  // Accès déjà ouvert une fois : le SIRET passe par le support (le serveur
  // refuse), la ligne n'a rien à proposer et ne s'affiche pas — sans quoi un
  // bandeau impossible à fermer restait sur l'accueil (13/11/2026).
  // Mêmes règles que le serveur (`declarer_siret`), sinon la saisie est
  // proposée puis refusée à chaque envoi, sous un bandeau impossible à fermer
  // (relecture du 14/11/2026) : rien d'enregistré — fiche ni compte — ou un
  // SIREN de 9 chiffres à compléter ; et jamais un accès déjà ouvert.
  const siretActuel = String(profil.siret || meta.siret || "").replace(/\s/g, "");
  const siretAttendu = !siretComplet && !profil.missions_enabled && !profil.missions_enabled_at
    && (!siretActuel || /^\d{9}$/.test(siretActuel));
  if (dismissed && !siretAttendu && !siretEnregistre) return null;

  // Le compte dépend du prestataire : titre de séjour hors UE, justificatif de
  // qualification pour les métiers réglementés. Compter `DOCS_REQUIS` brut
  // annonçait « 7/7 déposés » à quelqu'un à qui il en manquait un.
  const requis = docsRequisPour(meta.nationalite, metiersDeclares(meta)).filter(d => d.required).length;
  const items = [
    // Le SIRET se déclarait seulement à l'inscription : sans lui, il fallait
    // l'envoyer par e-mail (13/11/2026). Il se saisit désormais ici, une fois.
    // Sur la FICHE, en 14 chiffres : c'est là que lisent l'échéance URSSAF et
    // les factures. Un SIREN de 9 chiffres admis à l'inscription se complète ici.
    ...(siretAttendu || siretEnregistre ? [{ id:"siret", label:"Numéro SIRET renseigné",
      aide:"Obligatoire pour exercer comme indépendant — saisissez-le ci-dessous",
      done:siretComplet, action:null }] : []),
    { id:"docs",    label:"Documents justificatifs déposés",
      aide:`${nbDocs}/${requis} déposés — sans eux, votre profil reste invisible`,
      done:nbDocs >= requis, action:"doc_upload" },
    // Obligatoire depuis le 29/09/2026 : enable_missions le refuse sans lui.
    { id:"cv",      label:"CV renseigné",
      aide:(() => { const m = manquesCv(profil.cv || meta.cv); return m.length ? `Il manque ${m.join(", ")} — les clients le consultent avant de réserver` : "Visible par les clients sur votre profil"; })(),
      done:manquesCv(profil.cv || meta.cv).length === 0, action:"presta_profile_edit" },
    { id:"rib",     label:"IBAN renseigné",
      aide:"Sans IBAN, aucun versement ne peut partir",
      // profiles.rib seul : c'est là que les virements le lisent. Un IBAN resté
      // dans user_metadata était compté « renseigné » sans jamais servir.
      done:!!profil.rib, action:"settings" },
    { id:"mandats", label:"Mandats de facturation et d'encaissement acceptés",
      aide:"Onglet Revenus — sans eux, pas de facture à votre nom",
      done:!!(profil.mandat_facturation_at && profil.mandat_encaissement_at), action:"p_revenus" },
    // L'IBAN au-dessus sert à la facture ; celui-ci sert au virement. Ce sont
    // deux choses différentes, et la liste n'en montrait qu'une : un
    // prestataire pouvait avoir tout coché et ne jamais être payé.
    { id:"virements", label:"Compte de virement configuré",
      aide:"Deux minutes chez Stripe — sans lui, aucun virement ne peut partir",
      done:!!(profil.stripe_account_id && profil.stripe_account_status === "enabled"), action:"p_home" },
  ];

  const doneCount = items.filter(i => i.done).length;
  if (doneCount === items.length && profil.missions_enabled) return null;
  const pct = Math.round((doneCount / items.length) * 100);

  // L'attente de validation n'est pas une étape à cocher : le prestataire n'y
  // peut rien. On la dit, pour qu'il ne cherche pas ce qu'il a mal fait.
  const enAttente = doneCount === items.length && !profil.missions_enabled;

  return (
    <div style={{ background:"linear-gradient(135deg,#0D1B3E,#162547)", border:`1px solid ${C.violet}44`, borderRadius:16, padding:"16px", marginBottom:14 }}>
      <div style={{ display:"flex", justifyContent:"space-between", alignItems:"flex-start", marginBottom:10 }}>
        <div>
          <div style={{ fontWeight:800, color:C.text, fontSize:13 }}>🚀 Pour recevoir des prestations</div>
          <div style={{ color:C.textSub, fontSize:11, marginTop:2 }}>{doneCount}/{items.length} étapes complétées</div>
        </div>
        <button onClick={() => { try { localStorage.setItem("alane_presta_checklist_dismissed","1"); } catch { /* préférence non conservée, sans conséquence */ } setDismissed(true); }}
          style={{ background:"transparent", border:"none", color:C.textMuted, fontSize:18, cursor:"pointer", lineHeight:1, padding:0 }}>×</button>
      </div>
      <div style={{ background:"rgba(255,255,255,0.08)", borderRadius:99, height:6, marginBottom:14, overflow:"hidden" }}>
        <div style={{ width:`${pct}%`, height:"100%", background:`linear-gradient(90deg,${C.violet},${C.violetLight})`, borderRadius:99, transition:"width 0.3s" }} />
      </div>
      {items.map((item, idx) => (
        <div key={item.id}
          onClick={() => !item.done && item.action && onNavigate(item.action)}
          style={{ display:"flex", alignItems:"flex-start", gap:10, padding:"9px 0", borderBottom: idx < items.length-1 ? `1px solid rgba(255,255,255,0.05)` : "none", cursor: item.done ? "default" : "pointer" }}>
          <div style={{ width:22, height:22, borderRadius:"50%", flexShrink:0, marginTop:1,
            background: item.done ? `${C.success}22` : `${C.violet}22`,
            border:`1.5px solid ${item.done ? C.success : C.violet}`,
            display:"flex", alignItems:"center", justifyContent:"center", fontSize:11, color:item.done?C.success:C.violet }}>
            {item.done ? "✓" : "→"}
          </div>
          <div style={{ flex:1 }}>
            <div style={{ fontSize:13, color: item.done ? C.textMuted : C.text, textDecoration: item.done ? "line-through" : "none" }}>{item.label}</div>
            {!item.done && <div style={{ fontSize:11, color:C.textSub, marginTop:2 }}>{item.aide}</div>}
            {!item.done && item.id === "siret" && <SaisieSiret onEnregistre={(siret, entreprise) => { setSiretEnregistre(entreprise); setProfil(p => ({ ...p, siret })); }} />}
            {item.done && item.id === "siret" && siretEnregistre && (
              <div style={{ fontSize:11, color:C.success, marginTop:2 }}>Entreprise retrouvée : {siretEnregistre}. Si ce n'est pas la vôtre, écrivez à support@alane.fr.</div>
            )}
          </div>
          {!item.done && item.action && <span style={{ color:C.violet, fontSize:12, fontWeight:700, flexShrink:0, marginTop:1 }}>Compléter →</span>}
        </div>
      ))}
      {enAttente && (
        <div style={{ marginTop:12, padding:"10px 12px", borderRadius:10, background:`${C.accentGold}12`, border:`1px solid ${C.accentGold}33`, fontSize:12, color:C.textSub, lineHeight:1.6 }}>
          ⏳ <strong style={{ color:C.accentGold }}>Tout est complet.</strong> Vos documents sont en cours de vérification par ALANE.
          Vous recevrez une notification dès que l'accès aux prestations sera ouvert — vous n'avez rien d'autre à faire.
        </div>
      )}
    </div>
  );
}

export function UpgradeNudge({ onNavigate, plan: planProp }) {
  const [plan, setPlan] = useState(null);
  const [trialExhausted, setTrialExhausted] = useState(false);
  useEffect(() => {
    // N'effectue la requête que si le parent n'a pas fourni de plan
    if (planProp !== undefined) return;
    supabase.auth.getUser().then(({ data }) => {
      const uid = data?.user?.id;
      const metaPlan = data?.user?.user_metadata?.plan_abonnement || "free";
      if (uid) {
        supabase.from("profiles").select("trial_exhausted,plan_abonnement").eq("id", uid).single()
          .then(({ data: p }) => {
            const RANK = { free:0, premium:1, elite:2 };
            const pp = p?.plan_abonnement || "free";
            const resolvedPlan = (RANK[metaPlan]||0) > (RANK[pp]||0) ? metaPlan : pp;
            setPlan(resolvedPlan);
            if (resolvedPlan !== "free") setTrialExhausted(false);
            else if (p?.trial_exhausted) setTrialExhausted(true);
          });
      } else {
        setPlan(metaPlan);
      }
    });
  }, [planProp]);
  const effectivePlan = planProp !== undefined ? planProp : plan;
  if (effectivePlan === null) return null;
  if (effectivePlan !== "free") return null;
  if (trialExhausted) {
    return (
      <div onClick={() => onNavigate("abonnement_presta")} style={{ background:`linear-gradient(135deg,rgba(242,94,94,0.12),rgba(240,180,41,0.08))`, border:`1px solid rgba(242,94,94,0.4)`, borderRadius:r, padding:"13px 16px", marginBottom:14, cursor:"pointer", display:"flex", justifyContent:"space-between", alignItems:"center" }}>
        <div>
          <div style={{ fontWeight:700, color:"#F25E5E", fontSize:13 }}>⛔ Jours de prestation gratuits épuisés</div>
          <div style={{ color:C.textSub, fontSize:11, marginTop:2 }}>Votre quota gratuit a déjà été utilisé. Passez Premium pour accéder aux prestations.</div>
        </div>
        <span style={{ color:C.violet, fontWeight:700, fontSize:13 }}>{prixPlan("premium")}/mois ›</span>
      </div>
    );
  }
  return (
    <div onClick={() => onNavigate("abonnement_presta")} style={{ background:`linear-gradient(135deg,${C.violet}20,${C.accentGold}15)`, border:`1px solid ${C.violet}44`, borderRadius:r, padding:"13px 16px", marginBottom:14, cursor:"pointer", display:"flex", justifyContent:"space-between", alignItems:"center" }}>
      <div>
        <div style={{ fontWeight:700, color:C.text, fontSize:13 }}>💎 Passez Premium</div>
        {/* Ce que Premium change réellement (plans.js) : il annonçait « Prestations
            illimitées · Badge vérifié · Urgences » — illimité, c'est Elite ; les
            urgences sont ouvertes à tous (étude du 13/10/2026). */}
        <div style={{ color:C.textSub, fontSize:11, marginTop:2 }}>{quotaPremium()} jours de prestation/mois · Badge ✓ Certifié</div>
      </div>
      <span style={{ color:C.violet, fontWeight:700, fontSize:13 }}>{prixPlan("premium")}/mois ›</span>
    </div>
  );
}

function DeadlineCountdown({ deadline }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  if (!deadline) return null;
  const secs = Math.floor((new Date(deadline).getTime() - now) / 1000);
  const label = secs <= 0 ? "Délai dépassé" : (() => {
    const h = Math.floor(secs / 3600);
    const m = Math.floor((secs % 3600) / 60);
    return h > 0 ? `${h}h ${String(m).padStart(2,"0")}min restant` : `${String(m).padStart(2,"0")}min restant`;
  })();
  const expired = secs <= 0;
  return (
    <div style={{ textAlign:"right", flexShrink:0 }}>
      <span style={{ fontSize:11, color:expired?C.textMuted:C.accentGold, fontWeight:700 }}>⏱ {label}</span>
    </div>
  );
}

function ElapsedTimer({ startedAt, maxMs, onEnd }) {
  const [now, setNow] = useState(Date.now());
  const onEndFiredRef = useRef(false);
  const prevMaxMsRef = useRef(maxMs);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  // Reset fired flag when maxMs increases (extra hours accepted)
  useEffect(() => {
    if (maxMs > prevMaxMsRef.current) {
      onEndFiredRef.current = false;
    }
    prevMaxMsRef.current = maxMs;
  }, [maxMs]);
  const elapsed = Math.min(now - new Date(startedAt).getTime(), maxMs);
  const done = elapsed >= maxMs;
  useEffect(() => {
    if (done && !onEndFiredRef.current) {
      onEndFiredRef.current = true;
      onEnd?.();
    }
  }, [done]); // eslint-disable-line react-hooks/exhaustive-deps
  const s = Math.floor(elapsed / 1000);
  const ph = Math.floor(s / 3600);
  const pm = Math.floor((s % 3600) / 60);
  const ps = s % 60;
  const timerStr = ph > 0 ? `${ph}h${String(pm).padStart(2,"0")}` : `${String(pm).padStart(2,"0")}:${String(ps).padStart(2,"0")}`;
  const col = done ? "#F0B429" : C.success;
  return (
    <div style={{ background:`${col}12`, border:`1px solid ${col}40`, borderRadius:10, padding:"10px 14px", marginBottom:10, display:"flex", alignItems:"center", justifyContent:"space-between" }}>
      <div>
        <div style={{ color:col, fontWeight:700, fontSize:12 }}>{done ? "✓ Temps écoulé" : "🚀 Prestation en cours"}</div>
        <div style={{ color:C.textSub, fontSize:11, marginTop:2 }}>Démarrée à {new Date(startedAt).toLocaleTimeString("fr-FR",{hour:"2-digit",minute:"2-digit"})}</div>
      </div>
      <div style={{ textAlign:"right" }}>
        <div style={{ color:col, fontWeight:800, fontSize:18, fontVariantNumeric:"tabular-nums" }}>{timerStr}</div>
        <div style={{ color:C.textMuted, fontSize:10 }}>{done ? "durée totale" : "écoulé"}</div>
      </div>
    </div>
  );
}

export function PMissionsTab({ onNavigate, onResume }) {
  // Comptes remontés par les listes filles (demandes ouvertes, remplacements
  // proposés), pour le résumé de l'accueil (relecture du 13/10/2026).
  const [nbOuvertes, setNbOuvertes] = useState(0);
  const [nbRemplacements, setNbRemplacements] = useState(0);
  // Tarif proposé pour une prolongation, par prestation. Vide = le tarif
  // habituel du prestataire.
  const [tarifSupp, setTarifSupp] = useState({});
  const [pendingMissions, setPendingMissions] = useState([]);
  // Échec du chargement des demandes : il était avalé, et la liste vide disait
  // « Aucune prestation en cours » — le prestataire manquait des demandes sans
  // le savoir (audit des écrans, 01/10/2026).
  const [erreurChargement, setErreurChargement] = useState(false);
  const [assignedMissions, setAssignedMissions] = useState([]);
  const [loading, setLoading]     = useState(true);
  const [renderTick, setRenderTick] = useState(0);
  const [userId, setUserId]       = useState(null);
  const [userName, setUserName]   = useState("");
  const [actioning, setActioning] = useState(null);
  const [confirmRefuse, setConfirmRefuse] = useState(null);
  const [expandedDetail, setExpandedDetail] = useState(null);
  const [contractMission, setContractMission] = useState(null);
  const [contractSignedAt, setContractSignedAt] = useState({});
  const [contractAcceptMission, setContractAcceptMission] = useState(null);
  const [validatingMission, setValidatingMission] = useState(null);
  const [validatedSummary, setValidatedSummary] = useState(null);
  // Le partage de position était un simple état React : perdu à chaque
  // rechargement, le bouton réaffichait « Partager ma position » alors que la
  // dernière position restait visible côté client. Le prestataire pouvait donc
  // croire avoir coupé le partage sans que ce soit le cas — question de
  // consentement autant que de cohérence d'affichage.
  const [sharingLocation, setSharingLocation] = useState(() => {
    try { return JSON.parse(localStorage.getItem("alane_partage_position") || "{}"); }
    catch { return {}; }
  });
  useEffect(() => {
    try { localStorage.setItem("alane_partage_position", JSON.stringify(sharingLocation)); }
    catch { /* stockage indisponible : le partage reste actif pour la session */ }
  }, [sharingLocation]);
  const [checkingInId, setCheckingInId] = useState(null);
  const [arrivedAtMap, setArrivedAtMap] = useState({});
  const [checkInGeoError, setCheckInGeoError] = useState({});
  const [startedAtMap, setStartedAtMap] = useState({});
  const [startingMission, setStartingMission] = useState(null);
  const [missionCoordCache, setMissionCoordCache] = useState({});
  const arrivedAtMapRef = useRef({});
  const autoCheckinLockRef = useRef(new Set());
  const geocodedRef = useRef(new Set());
  const geoWatchRef = useRef(null);
  const [trialExhausted, setTrialExhausted] = useState(false);
  const [userPlan, setUserPlan] = useState("free");
  // Remplacement (CGPS art. 9) : id de la prestation dont on ouvre la modale,
  // et demandes déjà en attente pour ne pas en proposer deux.
  const [remplacementPour, setRemplacementPour] = useState(null);
  const [absencePour, setAbsencePour] = useState(null);
  const [remplacementsEnCours, setRemplacementsEnCours] = useState({});

  const chargerRemplacements = async () => {
    try {
      const { data: sd } = await supabase.auth.getSession();
      if (!sd?.session?.access_token) return;
      const r = await fetch("/api/missions", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Authorization": `Bearer ${sd.session.access_token}` },
        body: JSON.stringify({ action: "mes_remplacements" }),
      });
      const j = await r.json().catch(() => ({}));
      const parMission = {};
      for (const d of (j.remplacements || [])) {
        if (d.role === "sortant") parMission[d.mission_id] = d;
      }
      setRemplacementsEnCours(parMission);
    } catch (e) {
      // Échec silencieux acceptable : le bouton reste proposé, et le serveur
      // refusera une seconde demande (index unique). Journalisé pour le suivi.
      console.error("[remplacements] chargement échoué :", e.message);
    }
  };
  useEffect(() => { chargerRemplacements(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, []);

  const toggleTracking = async (missionId) => {
    // Plus rien à arrêter : il n'y a plus de suivi en cours, seulement des envois
    // ponctuels. Un second clic renvoie la position plutôt que de couper quelque
    // chose qui ne tourne pas.
    if (!navigator.geolocation) { showToast("Géolocalisation non supportée par votre navigateur."); return; }
    // Le serveur refuse la position hors de la fenêtre de la prestation : elle
    // s'ouvre une heure avant le début. On attend donc sa réponse pour dire au
    // prestataire ce qui s'est réellement passé — un « position transmise »
    // affiché sans regarder le résultat lui faisait croire que le client la
    // voyait, alors qu'elle n'était pas enregistrée.
    const sendPos = async (lat, lng) => {
      const { data: sd } = await supabase.auth.getSession();
      const token = sd?.session?.access_token;
      if (!token) return;
      try {
        const r = await fetch("/api/missions", {
          method: "POST",
          headers: { "Content-Type": "application/json", "Authorization": `Bearer ${token}` },
          body: JSON.stringify({ action: "update_position", mission_id: missionId, lat, lng }),
        });
        const j = await r.json().catch(() => ({}));
        if (j?.success) {
          showToast("Position transmise au client.", "success");
          setSharingLocation(s => ({ ...s, [missionId]: true }));
        } else {
          showToast(j?.error || "La position n'a pas pu être transmise.");
        }
      } catch (e) {
        console.error("[position] envoi échoué :", e.message);
        showToast("Erreur réseau — la position n'a pas été transmise.");
      }
    };
    // UN SEUL RELEVÉ, à la demande — plus de suivi continu.
    //
    // La position était transmise toutes les quinze secondes pendant toute la
    // prestation. Le conseil prudentiel recommande de la réduire au strict
    // nécessaire : un tel suivi ressemble à un contrôle des horaires, et
    // l'article 10C.3 des CGPS affirme précisément le contraire — les
    // déclarations ne constituent « ni un décompte du temps de travail, ni un
    // dispositif de contrôle des horaires ». Une clause qui dit l'inverse de ce
    // que fait le produit ne protège personne.
    //
    // Le client garde ce qui lui sert : savoir que son prestataire est en route,
    // et où il en est au moment où il le demande.
    navigator.geolocation.getCurrentPosition(
      p => { sendPos(p.coords.latitude, p.coords.longitude); },
      () => showToast("Position indisponible — vérifiez les autorisations de votre navigateur."),
      { enableHighAccuracy: true, timeout: 10000 }
    );
  };

  const loadPending = async () => {
    const { data: sd } = await supabase.auth.getSession();
    const token = sd?.session?.access_token;
    if (!token) return;
    try {
      const r = await fetch("/api/missions", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Authorization": `Bearer ${token}` },
        body: JSON.stringify({ action: "my_missions" }),
      });
      if (!r.ok) throw new Error(`chargement refusé (${r.status})`);
      const data = await r.json();
      setPendingMissions(Array.isArray(data.pending)  ? data.pending.filter(m => m.status !== "cancelled")  : []);
      const assigned = Array.isArray(data.assigned) ? data.assigned.filter(m => m.status !== "cancelled") : [];
      setAssignedMissions(assigned);
      const arrivedMap = {};
      const startedMap = {};
      assigned.forEach(m => {
        if (m.arrived_at) arrivedMap[m.id] = m.arrived_at;
        if (m.started_at) startedMap[m.id] = m.started_at;
      });
      setArrivedAtMap(prev => { const n = { ...prev, ...arrivedMap }; arrivedAtMapRef.current = n; return n; });
      setStartedAtMap(prev => ({ ...prev, ...startedMap }));
      setErreurChargement(false);
    } catch (e) {
      console.error("[mes prestations] chargement impossible :", e?.message);
      setErreurChargement(true);
    }
  };
  // Le résumé de l'accueil suit la liste : même lecture, même rafraîchissement.
  useEffect(() => {
    if (loading) return;
    onResume?.({ demandes: pendingMissions.length, assigned: assignedMissions, ouvertes: nbOuvertes, remplacements: nbRemplacements, erreur: erreurChargement });
  }, [loading, pendingMissions, assignedMissions, nbOuvertes, nbRemplacements, erreurChargement, onResume]);

  useEffect(() => {
    (async () => {
      try {
        const { data } = await supabase.auth.getUser();
        const u = data?.user;
        if (!u) { setLoading(false); return; }
        setUserId(u.id);
        const meta = u.user_metadata || {};
        setUserName([meta.prenom, meta.nom].filter(Boolean).join(" ") || "");
        supabase.from("profiles").select("trial_exhausted,plan_abonnement").eq("id", u.id).single()
          .then(({ data: pr }) => {
            const RANK = { free:0, premium:1, elite:2 };
            const pp = pr?.plan_abonnement || "free";
            const mp = meta.plan_abonnement || "free";
            const plan = (RANK[mp]||0) > (RANK[pp]||0) ? mp : pp;
            setUserPlan(plan);
            if (plan !== "free") setTrialExhausted(false);
            else if (pr?.trial_exhausted) setTrialExhausted(true);
          });
        await loadPending();
      } catch { /* profil ou docs en attente indisponibles → l'écran s'affiche quand même */
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  useEffect(() => {
    if (!userId) return;
    const t = setInterval(loadPending, 30000);
    return () => clearInterval(t);
  }, [userId]);

  // Ticker 30s pour recalculer isPast / badge sans attendre un refresh
  useEffect(() => {
    const t = setInterval(() => setRenderTick(n => n + 1), 30000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    if (!userId) return;
    const channel = supabase
      .channel(`pmissions_${userId}`)
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "missions" }, () => loadPending())
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "notifications", filter: `user_id=eq.${userId}` }, () => loadPending())
      .subscribe();
    return () => { supabase.removeChannel(channel); };
  }, [userId]);

  // Sync arrivedAtMap to ref so GPS callbacks always see fresh value
  useEffect(() => { arrivedAtMapRef.current = arrivedAtMap; }, [arrivedAtMap]);


  // Geocode mission addresses for auto-checkin detection
  useEffect(() => {
    for (const m of assignedMissions) {
      if (geocodedRef.current.has(m.id)) continue;
      if (arrivedAtMap[m.id]) { geocodedRef.current.add(m.id); continue; }
      const addr = [m.adresse, m.ville].filter(Boolean).join(" ");
      if (!addr) { geocodedRef.current.add(m.id); setMissionCoordCache(prev => ({ ...prev, [m.id]: "error" })); continue; }
      geocodedRef.current.add(m.id);
      setMissionCoordCache(prev => ({ ...prev, [m.id]: "loading" }));
      fetch(`https://api-adresse.data.gouv.fr/search/?${new URLSearchParams({ q: addr, limit: "1" })}`)
        .then(r => r.json())
        .then(d => {
          const feat = d.features?.[0];
          if (feat) {
            const [lng, lat] = feat.geometry.coordinates;
            setMissionCoordCache(prev => ({ ...prev, [m.id]: { lat, lng } }));
          } else {
            setMissionCoordCache(prev => ({ ...prev, [m.id]: "error" }));
          }
        })
        .catch(() => setMissionCoordCache(prev => ({ ...prev, [m.id]: "error" })));
    }
  }, [assignedMissions]);

  // GPS watch for automatic check-in (< 150m)
  useEffect(() => {
    const now = Date.now(); // snapshot local à cet effet seulement
    const watchable = assignedMissions.filter(m => {
      const c = missionCoordCache[m.id];
      if (!c || typeof c !== "object" || arrivedAtMap[m.id]) return false;
      // N'activer la détection que si la mission commence dans moins de 60 min ou a déjà commencé
      if (m.date && m.heure_debut) {
        try {
          const [yr, mo, dy] = m.date.split("-").map(Number);
          const [hh, mm] = m.heure_debut.split(":").map(Number);
          const missionStart = new Date(yr, mo - 1, dy, hh, mm).getTime();
          if (now < missionStart - 60 * 60 * 1000) return false;
        } catch { /* ignore */ }
      }
      return true;
    });

    if (geoWatchRef.current != null) { navigator.geolocation?.clearWatch(geoWatchRef.current); geoWatchRef.current = null; }
    if (!watchable.length || !navigator.geolocation) return;

    geoWatchRef.current = navigator.geolocation.watchPosition(async (pos) => {
      const { latitude, longitude } = pos.coords;
      for (const m of watchable) {
        const coords = missionCoordCache[m.id];
        if (!coords || typeof coords !== "object") continue;
        if (arrivedAtMapRef.current[m.id]) continue;
        if (autoCheckinLockRef.current.has(m.id)) continue;
        if (haversineKm(latitude, longitude, coords.lat, coords.lng) > 0.15) continue;
        autoCheckinLockRef.current.add(m.id);
        try {
          const d = await pointerArrivee(m.id, { lat: latitude, lng: longitude, precision: pos.coords.accuracy });
          if (d.arrived_at) setArrivedAtMap(prev => { const n = { ...prev, [m.id]: d.arrived_at }; arrivedAtMapRef.current = n; return n; });
        } catch { /* ignore */ }
        autoCheckinLockRef.current.delete(m.id);
      }
    }, (_err) => {
      // GPS denied/unavailable → mark all as error so fallback button shows
      watchable.forEach(m => setMissionCoordCache(prev => ({ ...prev, [m.id]: "error" })));
    }, { enableHighAccuracy: true, maximumAge: 20000 });

    return () => { if (geoWatchRef.current != null) { navigator.geolocation.clearWatch(geoWatchRef.current); geoWatchRef.current = null; } };
  }, [assignedMissions, missionCoordCache, arrivedAtMap]);

  const handleAccept = async (m) => {
    setActioning(m.id + "_acc");
    const { data: sd } = await supabase.auth.getSession();
    const token = sd?.session?.access_token;
    const r = await fetch("/api/missions", {
      method: "POST",
      headers: { "Content-Type": "application/json", "Authorization": `Bearer ${token}` },
      // N'est appelée qu'après la signature du contrat (ContractModal, onSign).
      body: JSON.stringify({ action: "respond_mission", mission_id: m.id, response: "accept", presta_name: userName, contrat_signe: true }),
    });
    const data = await r.json();
    if (data.success) {
      setPendingMissions(prev => prev.filter(x => x.id !== m.id));
      setAssignedMissions(prev => [...prev, { ...m, status: "assigned" }]);
    }
    setActioning(null);
  };

  const handleRefuse = async (m) => {
    setConfirmRefuse(null);
    setActioning(m.id + "_ref");
    const { data: sd } = await supabase.auth.getSession();
    const token = sd?.session?.access_token;
    const r = await fetch("/api/missions", {
      method: "POST",
      headers: { "Content-Type": "application/json", "Authorization": `Bearer ${token}` },
      body: JSON.stringify({ action: "respond_mission", mission_id: m.id, response: "refuse", presta_name: userName }),
    });
    const data = await r.json();
    if (data.success) {
      setPendingMissions(prev => prev.filter(x => x.id !== m.id));
    }
    setActioning(null);
  };



  const computeEndTime = (heureDebut, hours) => {
    if (!heureDebut) return null;
    const [h, m] = heureDebut.split(":").map(Number);
    const endMin = h * 60 + m + Math.round(Number(hours) * 60);
    return `${String(Math.floor(endMin / 60) % 24).padStart(2, "0")}:${String(endMin % 60).padStart(2, "0")}`;
  };

  // Retourne HH:MM depuis un timestamp ISO
  const isoToHHMM = (iso) => {
    if (!iso) return null;
    return new Date(iso).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Paris" });
  };

  // Horaires affichés pour une mission avec démarrage réel
  // start = toujours l'heure réelle si started_at, sinon heure_debut
  // end   = started_at + hours si started_at connu, sinon heure_debut + hours
  const computeMissionTimes = (m) => {
    const startedAt = startedAtMap[m.id];
    const displayStart = startedAt ? isoToHHMM(startedAt) : m.heure_debut;
    const displayEnd = computeEndTime(displayStart, m.hours);
    return { displayStart, displayEnd };
  };


  if (loading) return <div style={{ textAlign:"center", color:C.textSub, padding:40 }}>Chargement…</div>;

  return (
    <div>
      {/* Remplacements qu'un confrère propose à ce prestataire (CGPS art. 9) */}
      <RemplacementsProposes onRepondu={()=>{ loadPending?.(); chargerRemplacements(); }} onCompte={setNbRemplacements} />

      {/* Demandes diffusées par des clients qui n'ont désigné personne */}
      <DemandesOuvertes onRepris={()=>loadPending?.()} onCompte={setNbOuvertes} />

      {/* Contrat électronique prestataire */}
      {/* Contrat de prestation — acceptation prestation */}
      {contractAcceptMission && (
        <ContractModal
          title="Contrat de prestation de service"
          contractText={`CONTRAT DE PRESTATION DE SERVICE

Prestation :
Métier : ${contractAcceptMission.metier || contractAcceptMission.sector || ""}
Date : ${contractAcceptMission.date || ""}
Durée : ${contractAcceptMission.hours || ""} heure(s)
Tarif horaire : ${formatMontant(contractAcceptMission.tarif_horaire)}/h

En signant ce contrat, je m'engage à réaliser la prestation dans les conditions convenues, à respecter les délais et à me conformer aux conditions générales de la plateforme ALANE.

Signé électroniquement le ${new Date().toLocaleDateString("fr-FR")}`}
          onSign={async () => {
            const prestation = contractAcceptMission;
            setContractAcceptMission(null);
            await handleAccept(prestation);
          }}
          onClose={() => setContractAcceptMission(null)}
        />
      )}

      {validatedSummary && (
        <div style={{ position:"fixed", overflowY:"auto", inset:0, background:"rgba(0,0,0,0.75)", zIndex:1000, display:"flex", alignItems:"safe center", justifyContent:"safe center", padding:16 }} onClick={()=>setValidatedSummary(null)}>
          <div style={{ background:"#0D1B3E", borderRadius:20, padding:28, maxWidth:380, width:"100%", border:"1px solid rgba(16,217,143,0.3)", boxShadow:"0 8px 40px rgba(0,0,0,0.5)" }} onClick={e=>e.stopPropagation()}>
            <div style={{ textAlign:"center", marginBottom:20 }}>
              <div style={{ fontSize:48, marginBottom:8 }}>✅</div>
              <div style={{ fontWeight:800, fontSize:18, color:"#10D98F", marginBottom:4 }}>Prestation validée !</div>
              <div style={{ color:"rgba(255,255,255,0.6)", fontSize:13 }}>En attente de validation par le client</div>
            </div>
            <div style={{ background:"rgba(255,255,255,0.04)", borderRadius:12, padding:"14px 16px", marginBottom:16 }}>
              {[
                ["Prestation",   validatedSummary.metier || validatedSummary.sector || "—"],
                ["Date",      validatedSummary.date || (validatedSummary.date_debut ? `${validatedSummary.date_debut} → ${validatedSummary.date_fin||""}` : "—")],
                ["Durée",     validatedSummary.actual_hours != null ? `${String(Math.round(validatedSummary.actual_hours * 100) / 100).replace(".", ",")} h (réelles)` : validatedSummary.hours ? `${validatedSummary.hours}h` : "—"],
                ["Tarif",     validatedSummary.tarif_horaire ? `${formatMontant(validatedSummary.tarif_horaire)}/h` : "—"],
                ["Montant",   validatedSummary.tarif_horaire && (validatedSummary.actual_hours ?? validatedSummary.hours) ? `${formatMontant((validatedSummary.actual_hours ?? validatedSummary.hours) * validatedSummary.tarif_horaire)} HT` : "—"],
                ["Ville",     validatedSummary.ville || "—"],
              ].map(([l, v]) => (
                <div key={l} style={{ display:"flex", justifyContent:"space-between", padding:"5px 0", borderBottom:"1px solid rgba(255,255,255,0.06)" }}>
                  <span style={{ color:"rgba(255,255,255,0.6)", fontSize:12 }}>{l}</span>
                  <span style={{ color:"#E8EAF0", fontWeight:600, fontSize:12 }}>{v}</span>
                </div>
              ))}
            </div>
            <div style={{ background:"rgba(16,217,143,0.07)", border:"1px solid rgba(16,217,143,0.2)", borderRadius:10, padding:"10px 14px", fontSize:12, color:"rgba(255,255,255,0.6)", lineHeight:1.6, marginBottom:16 }}>
              Une notification a été envoyée au client. Dès sa validation, votre paiement sera déclenché automatiquement.
            </div>
            <button onClick={()=>setValidatedSummary(null)} style={{ width:"100%", padding:"12px", borderRadius:12, border:"none", background:"#10D98F", color:"#fff", fontWeight:700, fontSize:14, cursor:"pointer", fontFamily:"inherit" }}>
              Fermer
            </button>
          </div>
        </div>
      )}

      {contractMission && (
        <ContractModal
          title="Attestation de réalisation de prestation"
          contractText={`ATTESTATION DE RÉALISATION DE MISSION

Prestation :
Métier : ${contractMission.metier || contractMission.sector || ""}
Date : ${contractMission.date || ""}
Durée : ${contractMission.hours || ""} heure(s)
Tarif horaire : ${formatMontant(contractMission.tarif_horaire)}/h

En signant cette attestation, je certifie avoir réalisé la prestation conformément aux termes convenus et autorise le déblocage du paiement.

Signé électroniquement le ${new Date().toLocaleDateString("fr-FR")}`}
          onSign={async (ts) => {
            setContractSignedAt(prev => ({ ...prev, [contractMission.id]: ts }));
            const prestation = contractMission;
            setContractMission(null);
            const { data:{ session } } = await supabase.auth.getSession();
            const r = await fetch("/api/missions", { method:"POST", headers:{"Content-Type":"application/json","Authorization":`Bearer ${session?.access_token||""}`}, body: JSON.stringify({ action:"validate_presta", mission_id:prestation.id }) });
            if(r.ok) { setAssignedMissions(prev=>prev.map(x=>x.id===prestation.id?{...x,validation_prestataire:true}:x)); setValidatedSummary(prestation); }
            else { const e = await r.json().catch(()=>({})); showToast(e.error || "Erreur lors de la validation — réessayez."); }
          }}
          onClose={() => setContractMission(null)}
        />
      )}

      {/* Prestations en attente de confirmation */}
      {pendingMissions.length > 0 && (
        <div style={{ marginBottom:18 }}>
          <div style={{ display:"flex", alignItems:"center", gap:8, marginBottom:10 }}>
            <div style={{ width:8, height:8, borderRadius:"50%", background:C.accent, boxShadow:`0 0 8px ${C.accent}`, animation:"pulse 1.5s ease-in-out infinite" }} />
            <p style={{ fontWeight:800, color:C.accent, fontSize:13, margin:0 }}>🔔 En attente de votre réponse ({pendingMissions.length})</p>
          </div>
          {pendingMissions.map(m => {
            const sector = SECTORS.find(s => s.id === m.sector);
            const expired = m.acceptance_deadline && new Date(m.acceptance_deadline).getTime() < Date.now();
            const isAct = actioning === m.id+"_acc" || actioning === m.id+"_ref";
            return (
              <div key={m.id} style={{ background:"#0D1B3E", borderRadius:16, padding:"15px", marginBottom:12, border:`2px solid ${expired ? C.textMuted : C.accent}55` }}>
                <div style={{ display:"flex", gap:12, alignItems:"flex-start", marginBottom:10 }}>
                  <div style={{ width:44, height:44, borderRadius:12, background:`${sector?.color||C.violet}22`, display:"flex", alignItems:"center", justifyContent:"center", fontSize:20, flexShrink:0 }}>{sector?.icon||"📋"}</div>
                  <div style={{ flex:1 }}>
                    <div style={{ fontWeight:700, color:C.text, fontSize:14 }}>{m.titre || m.metier || sector?.label || "Prestation"}</div>
                    <div style={{ color:C.textSub, fontSize:12 }}>📅 {libellePeriode(m)}{m.heure_debut ? ` · ${m.heure_debut}${computeEndTime(m.heure_debut,m.hours) ? ` – ${computeEndTime(m.heure_debut,m.hours)}` : ""}` : ` · ${m.hours}h`}</div>
                    {m.heure_debut && <div style={{ color:C.textSub, fontSize:12 }}>⏱ {m.hours}h de travail</div>}
                    {m.tarif_horaire > 0 && <div style={{ color:C.success, fontSize:12, fontWeight:700 }}>💶 {Number(m.tarif_horaire).toFixed(2).replace(".",",")} € HT/h</div>}
                  </div>
                  {m.acceptance_deadline && <DeadlineCountdown deadline={m.acceptance_deadline} />}
                </div>
                {/* La distance, avant même d'ouvrir les détails : c'est la
                    question que se pose le prestataire, et elle doit se lire
                    sans un geste de plus. Le tilde et « à vol d'oiseau »
                    empêchent de la confondre avec un temps de trajet. */}
                {m.distance_km != null && (
                  <div style={{ fontSize:12, color:C.textSub, marginBottom:8 }}>
                    📍 <strong style={{ color:C.text }}>~{m.distance_km} km</strong> de {m.ville || "votre secteur"}
                    <span style={{ color:C.textMuted }}> · à vol d'oiseau</span>
                  </div>
                )}
                {(m.ville || m.adresse || m.description) && (
                  <div style={{ marginBottom:8 }}>
                    <button onClick={()=>setExpandedDetail(expandedDetail===m.id?null:m.id)} style={{ background:"transparent", border:`1px solid rgba(255,255,255,0.12)`, borderRadius:8, padding:"5px 12px", color:"rgba(255,255,255,0.6)", fontSize:11, fontWeight:600, cursor:"pointer", fontFamily:"inherit", width:"100%" }}>
                      {expandedDetail===m.id ? "▲ Masquer les détails" : "▼ Voir les détails"}
                    </button>
                    {expandedDetail===m.id && (
                      <div style={{ marginTop:8, padding:"10px 12px", background:"rgba(255,255,255,0.03)", borderRadius:10, border:"1px solid rgba(255,255,255,0.07)", display:"flex", flexDirection:"column", gap:6 }}>
                        {/* L'adresse exacte n'est plus transmise avant
                            l'acceptation : le serveur ne l'envoie pas. On
                            annonce la ville, et on dit pourquoi — sans quoi le
                            prestataire croirait à un oubli. */}
                        {(m.ville||m.adresse) && (
                          <div style={{ fontSize:12, color:C.textSub }}>
                            📍 {[m.adresse, m.ville].filter(Boolean).join(", ")}
                            {!m.adresse && <span style={{ color:C.textMuted }}> — adresse exacte communiquée dès l'acceptation</span>}
                          </div>
                        )}
                        {m.description && <div style={{ fontSize:12, color:C.textSub }}>📝 {m.description}</div>}
                        {m.tarif_horaire && m.hours && <div style={{ fontSize:12, color:C.success, fontWeight:700 }}>💶 Total estimé : {(Number(m.tarif_horaire)*Number(m.hours)).toFixed(2).replace(".",",")} € HT</div>}
                      </div>
                    )}
                  </div>
                )}
                {expired ? (
                  <div style={{ padding:"9px", borderRadius:10, background:"rgba(255,255,255,0.04)", color:C.textMuted, fontSize:12, textAlign:"center" }}>Délai dépassé — cette prestation a été annulée automatiquement</div>
                ) : (
                  <div style={{ display:"flex", gap:8, flexDirection:"column" }}>
                    {confirmRefuse === m.id ? (
                      <div style={{ background:`${C.accent}12`, border:`1px solid ${C.accent}44`, borderRadius:10, padding:"12px", textAlign:"center" }}>
                        <div style={{ color:C.accent, fontWeight:700, fontSize:13, marginBottom:8 }}>Confirmer le refus ?</div>
                        <div style={{ display:"flex", gap:8 }}>
                          <button onClick={()=>setConfirmRefuse(null)} style={{ flex:1, padding:"9px", borderRadius:8, border:`1px solid rgba(255,255,255,0.2)`, background:"transparent", color:"rgba(255,255,255,0.7)", fontWeight:700, fontSize:12, cursor:"pointer", fontFamily:"inherit" }}>Annuler</button>
                          <button onClick={()=>handleRefuse(m)} disabled={isAct} style={{ flex:1, padding:"9px", borderRadius:8, border:"none", background:C.accent, color:"#fff", fontWeight:700, fontSize:12, cursor:"pointer", fontFamily:"inherit" }}>{actioning===m.id+"_ref" ? "…" : "Oui, refuser"}</button>
                        </div>
                      </div>
                    ) : (
                      <div style={{ display:"flex", gap:8, flexDirection:"column" }}>
                        {trialExhausted && userPlan === "free" ? (
                          <div style={{ background:`rgba(242,94,94,0.1)`, border:`1px solid rgba(242,94,94,0.35)`, borderRadius:10, padding:"12px 14px", textAlign:"center" }}>
                            <div style={{ color:"#F25E5E", fontWeight:700, fontSize:13, marginBottom:4 }}>⛔ Quota épuisé — acceptation impossible</div>
                            <div style={{ color:"rgba(255,255,255,0.6)", fontSize:11, marginBottom:10 }}>Passez Premium pour accepter jusqu'à {quotaPremium()} jours de prestation par mois</div>
                            <button onClick={()=>onNavigate&&onNavigate("abonnement_presta")} style={{ padding:"9px 18px", borderRadius:8, border:"none", background:C.violet, color:"#fff", fontWeight:700, fontSize:12, cursor:"pointer", fontFamily:"inherit" }}>
                              💎 Passer Premium — {prixPlan("premium")}/mois
                            </button>
                          </div>
                        ) : (
                          <div style={{ display:"flex", gap:8 }}>
                            <button onClick={()=>setConfirmRefuse(m.id)} disabled={isAct} style={{ flex:1, padding:"11px", border:`1px solid ${C.accent}44`, borderRadius:10, background:C.accent+"10", color:C.accent, fontWeight:700, fontSize:13, cursor:"pointer", fontFamily:"inherit" }}>✗ Refuser</button>
                            <button onClick={()=>{ if(!isAct) setContractAcceptMission(m); }} disabled={isAct} style={{ flex:2, padding:"11px", border:"none", borderRadius:10, background:C.success, color:"#fff", fontWeight:700, fontSize:13, cursor:"pointer", fontFamily:"inherit" }}>
                              {actioning===m.id+"_acc" ? "…" : "✅ Accepter la prestation"}
                            </button>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Prestations assignées : à venir et en cours */}
      {assignedMissions.length > 0 && (() => {
        // Le titre annonçait « en cours » pour toute prestation assignée, y compris
        // celles qui n'avaient pas commencé — la carte affichait « À venir » juste à
        // côté. Une prestation n'est en cours que lorsque le prestataire a pointé son
        // démarrage, exactement comme le calcule la carte plus bas.
        const maintenant = Date.now();
        const enCours = assignedMissions.filter(m => {
          const debut = startedAtMap[m.id] ? new Date(startedAtMap[m.id]).getTime() : 0;
          return debut > 0 && debut < maintenant;
        }).length;
        const aVenir = assignedMissions.length - enCours;
        const titre = enCours === 0
          ? `Prestation${aVenir > 1 ? "s" : ""} à venir (${aVenir})`
          : aVenir === 0
            ? `Prestation${enCours > 1 ? "s" : ""} en cours (${enCours})`
            : `${enCours} en cours · ${aVenir} à venir`;
        const couleur = enCours > 0 ? C.success : C.accentGold;
        return (
        <div style={{ marginBottom:18 }}>
          <p style={{ fontWeight:800, color:couleur, fontSize:13, margin:"0 0 10px", display:"flex", alignItems:"center", gap:6 }}>
            <span style={{ width:8, height:8, borderRadius:"50%", background:couleur, display:"inline-block" }} />
            {titre}
          </p>
          {assignedMissions.map(m => {
            const sector = SECTORS.find(s => s.id === m.sector);
            const missionStart = m.date
              ? (m.heure_debut
                  ? new Date(`${m.date}T${m.heure_debut}`).getTime()
                  : new Date(m.date + 'T00:00:00').getTime())
              : 0;
            // Pour les missions en cours, toujours utiliser hours (actual_hours est réservé aux missions terminées)
            const effectiveHours = m.hours ?? 1;
            void renderTick; // forces re-render every 30s via state change
            const renderNow = Date.now();

            // Une prestation ne démarre et ne se termine que sur pointage RÉEL du
            // prestataire. Le code se rabattait auparavant sur l'horaire prévu :
            // sans aucune action de sa part, la prestation passait « en cours »
            // puis « terminée — pensez à valider », et le bouton de pointage
            // disparaissait. Le client voyait donc une prestation exécutée que
            // personne n'avait déclaré avoir commencée.
            const debutReel = startedAtMap[m.id] ? new Date(startedAtMap[m.id]).getTime() : 0;
            const finPrevue = missionStart > 0 ? missionStart + (Number(effectiveHours) * 3600000) : 0;
            // Un démarrage tardif décalait la fin d'autant, sans que le client ait
            // accepté quoi que ce soit. La prestation s'arrête à l'heure prévue tant
            // qu'il n'a pas donné son accord — c'est lui qui a réservé ce créneau.
            const decalageAccepte = m.delay_status === "approved";
            const finReelle = debutReel
              ? ((!decalageAccepte && finPrevue > 0 && finPrevue > debutReel)
                  ? Math.min(finPrevue, debutReel + (Number(effectiveHours) * 3600000))
                  : debutReel + (Number(effectiveHours) * 3600000))
              : 0;

            const isStarted = debutReel > 0 && debutReel < renderNow;
            // Série de plusieurs jours : elle finit le DERNIER jour (`finPrestationMs`,
            // la règle du serveur). La carte comptait la fin depuis le démarrage, donc
            // celle du premier jour : dès son soir, elle annonçait « Prestation
            // terminée — pensez à valider ! », et le bouton « Valider » échouait —
            // le serveur refuse, à raison, une série pas finie (capture du 23/12/2026).
            const serie = joursCouverts(m).length > 1;
            const finSerie = serie ? finPrestationMs({ ...m, started_at: null, actual_hours: null }) : null;
            const isPast    = serie ? (!!finSerie && finSerie < renderNow) : (finReelle > 0 && finReelle < renderNow);
            // Retard : l'heure de début est passée et rien n'a été pointé. Compté
            // dès le début prévu, et non à la fin : sur une prestation d'une heure,
            // attendre la fin prévue pour alerter revient à alerter trop tard.
            const retardMin = (!debutReel && missionStart > 0 && missionStart < renderNow)
              ? Math.floor((renderNow - missionStart) / 60000) : 0;
            const enRetard = retardMin > 0;
            const pointageManquant = !debutReel && finPrevue > 0 && finPrevue < renderNow;

            const badgeColor = isPast ? C.accentGold : pointageManquant ? C.danger : enRetard ? C.danger : isStarted ? C.success : C.violet;
            const badgeLabel = isPast ? "À valider" : pointageManquant ? "Arrivée non signalée" : enRetard ? `Retard ${retardMin} min` : isStarted ? "En cours" : "À venir";
            const borderColor = isPast ? C.accentGold+"88" : (pointageManquant||enRetard) ? C.danger+"66" : isStarted ? C.success+"44" : C.violet+"44";
            return (
              <div key={m.id} style={{ background:"#0D1B3E", borderRadius:16, padding:"15px", marginBottom:12, border:`2px solid ${borderColor}` }}>
                {enRetard && !pointageManquant && (
                  <div style={{ background:`${C.danger}15`, border:`1px solid ${C.danger}55`, borderRadius:10, padding:"8px 12px", marginBottom:10, display:"flex", alignItems:"center", gap:8 }}>
                    <span style={{ fontSize:16 }}>⏰</span>
                    <span style={{ color:C.danger, fontSize:12, fontWeight:700 }}>
                      {retardMin} min de retard — signalez votre arrivée, le client est informé
                    </span>
                  </div>
                )}
                {pointageManquant && (
                  <div style={{ background:`${C.danger}15`, border:`1px solid ${C.danger}55`, borderRadius:10, padding:"8px 12px", marginBottom:10, display:"flex", alignItems:"center", gap:8 }}>
                    <span style={{ fontSize:16 }}>⚠️</span>
                    <span style={{ color:C.danger, fontSize:12, fontWeight:700 }}>Horaire dépassé — signalez votre arrivée pour démarrer la prestation</span>
                  </div>
                )}
                {isPast && (
                  <div style={{ background:`${C.accentGold}15`, border:`1px solid ${C.accentGold}44`, borderRadius:10, padding:"8px 12px", marginBottom:10, display:"flex", gap:8, alignItems:"center" }}>
                    <span style={{ fontSize:16 }}>⚠️</span>
                    <span style={{ color:C.accentGold, fontSize:12, fontWeight:700 }}>Prestation terminée — pensez à valider !</span>
                  </div>
                )}
                {/* Proposition envoyée, en attente du règlement du client. */}
                {m.extra_hours_status === "accepte_presta" && (
                  <div style={{ background:`${C.accentGold}12`, border:`1px solid ${C.accentGold}44`, borderRadius:12, padding:"12px 14px", marginBottom:10, fontSize:12, color:C.textSub, lineHeight:1.6 }}>
                    <div style={{ fontWeight:700, color:C.accentGold, fontSize:13, marginBottom:3 }}>⏳ Prolongation en attente de règlement</div>
                    Le client doit régler le complément. La durée sera prolongée à ce moment-là, pas avant.
                  </div>
                )}
                {/* Demande d'heures supplémentaires en attente */}
                {m.extra_hours_status === "pending" && m.extra_hours_requested > 0 && (
                  <div style={{ background:"rgba(124,111,224,0.1)", border:`1px solid ${C.violet}44`, borderRadius:12, padding:"14px", marginBottom:10 }}>
                    {/* Sur plusieurs jours (06/10/2026), la demande porte sur la
                        journée en cours, ou — modification de la commande —
                        sur chacune des journées pas encore commencées. */}
                    <div style={{ fontWeight:700, color:C.violet, fontSize:13, marginBottom:4 }}>
                      {m.extra_hours_portee === "commande" ? "✏️ Modification de la commande" : "⏱ Demande de prolongation"}
                    </div>
                    <div style={{ color:C.textSub, fontSize:12, marginBottom:12 }}>
                      {m.extra_hours_portee === "commande" ? (
                        <>Le client souhaite ajouter <strong style={{ color:C.text }}>{m.extra_hours_requested}h</strong> à chacune des <strong style={{ color:C.text }}>{joursFactures(m, nombreDeJours(m))} journée(s)</strong> qui n'ont pas encore commencé.</>
                      ) : (
                        <>Le client souhaite prolonger {m.extra_hours_portee === "jour" ? "la journée en cours" : "la prestation"} de <strong style={{ color:C.text }}>{m.extra_hours_requested} h</strong>.</>
                      )}
                    </div>

                    {/* Le tarif de la prolongation est le vôtre.
                        Vous fixez librement votre prix (CGPS art. 6.1), et une
                        prolongation imprévue n'a pas de raison d'être vendue au
                        tarif d'un créneau réservé à l'avance. Le client voit le
                        montant exact et reste libre de refuser. */}
                    <div style={{ marginBottom:12 }}>
                      <label style={{ display:"block", color:C.textMuted, fontSize:11, fontWeight:700, letterSpacing:0.4, textTransform:"uppercase", marginBottom:6 }}>
                        Votre tarif pour ces heures
                      </label>
                      <div style={{ display:"flex", alignItems:"center", gap:8 }}>
                        <input
                          type="number" min={1} max={500} step="0.5"
                          value={tarifSuppFixe(m) ?? tarifSupp[m.id] ?? (m.tarif_horaire ?? "")}
                          readOnly={tarifSuppFixe(m) !== null}
                          onChange={e => setTarifSupp(t => ({ ...t, [m.id]: e.target.value }))}
                          style={{ width:110, padding:"9px 12px", borderRadius:10, border:`1px solid ${C.border}`, background:"rgba(255,255,255,0.06)", color:C.text, fontSize:14, fontFamily:"inherit", textAlign:"center" }}
                        />
                        <span style={{ color:C.textSub, fontSize:13 }}>€ HT/h</span>
                        <span style={{ color:C.textMuted, fontSize:11, marginLeft:"auto" }}>
                          Habituel : {Number(m.tarif_horaire || 0).toFixed(2).replace(".", ",")} €
                        </span>
                      </div>
                      {/* Les heures supplémentaires déjà réglées sont versées à ce tarif :
                          il ne change plus sur cette prestation (étude du 13/10/2026). */}
                      {tarifSuppFixe(m) !== null && (
                        <div style={{ color:C.textMuted, fontSize:11, marginTop:6 }}>
                          Tarif des prestations supplémentaires déjà réglées par le client.
                        </div>
                      )}
                    </div>

                    {/* Ce que le prestataire va toucher, avant d'accepter.
                        Il ne l'apprenait que dans le message de confirmation,
                        une fois sa réponse envoyée. Sur une prestation
                        récurrente le calcul n'a rien d'évident : le tarif est
                        multiplié par le nombre de jours, si bien que « 17 €/h »
                        saisi pour une prolongation d'une heure sur cinq jours
                        représente 85 €. Même fonction que le serveur. */}
                    {(() => {
                      const tarifSaisi = Number(tarifSuppFixe(m) ?? tarifSupp[m.id] ?? m.tarif_horaire);
                      const d = prixHeuresSupp(m.extra_hours_requested, tarifSaisi, joursFactures(m, nombreDeJours(m)));
                      const fr = (v) => Number(v || 0).toFixed(2).replace(".", ",");
                      return d.partPrestataire > 0 ? (
                        <div style={{ background:"rgba(16,217,143,0.08)", border:"1px solid rgba(16,217,143,0.25)", borderRadius:10, padding:"10px 12px", marginBottom:12, fontSize:12, color:C.text, lineHeight:1.6 }}>
                          Vous percevrez <strong style={{ color:"#10D98F" }}>{fr(d.partPrestataire)} €</strong> HT.
                          <div style={{ color:C.textMuted, fontSize:11, marginTop:2 }}>
                            Le client réglera {fr(d.total)} € — dont {fr(d.fraisService)} € de frais de service ALANE. Rien n'est acquis tant qu'il n'a pas payé.
                          </div>
                        </div>
                      ) : (
                        <div style={{ background:"rgba(242,94,94,0.08)", border:"1px solid rgba(242,94,94,0.3)", borderRadius:10, padding:"10px 12px", marginBottom:12, fontSize:12, color:"#F25E5E" }}>
                          Indiquez un tarif compris entre 1 € et 500 € pour pouvoir accepter.
                        </div>
                      );
                    })()}

                    <div style={{ display:"flex", gap:8 }}>
                      <button onClick={async () => {
                        const { data: sd } = await supabase.auth.getSession();
                        const token = sd?.session?.access_token;
                        const r = await fetch("/api/missions", { method:"POST", headers:{"Content-Type":"application/json","Authorization":`Bearer ${token||""}`}, body: JSON.stringify({ action:"respond_extra_hours", mission_id:m.id, response:"refuse" }) });
                        if (r.ok) setAssignedMissions(prev => prev.map(x => x.id===m.id ? {...x, extra_hours_status:"refused", extra_hours_requested:null, extra_hours_portee:null, extra_hours_jours:null} : x));
                        else {
                          // Le refus échouait sans un mot : la demande restait
                          // affichée, et le prestataire pouvait la croire traitée.
                          const j = await r.json().catch(() => ({}));
                          console.error("[heures supp] refus non enregistré :", j?.error || r.status);
                          showToast(j?.error || "Votre refus n'a pas pu être enregistré — réessayez.");
                        }
                      }} style={{ flex:1, padding:"10px", borderRadius:10, border:"1px solid rgba(242,94,94,0.4)", background:"rgba(242,94,94,0.1)", color:"#F25E5E", fontWeight:700, fontSize:12, cursor:"pointer", fontFamily:"inherit" }}>
                        ✗ Refuser
                      </button>
                      <button onClick={async () => {
                        const { data: sd } = await supabase.auth.getSession();
                        const token = sd?.session?.access_token;
                        const tarif = Number(tarifSuppFixe(m) ?? tarifSupp[m.id] ?? m.tarif_horaire);
                        const r = await fetch("/api/missions", { method:"POST", headers:{"Content-Type":"application/json","Authorization":`Bearer ${token||""}`}, body: JSON.stringify({ action:"respond_extra_hours", mission_id:m.id, response:"accept", tarif_horaire: tarif }) });
                        const d = await r.json().catch(() => ({}));
                        if (r.ok && d.ok) {
                          // La durée ne change PAS ici : elle ne bouge qu'au
                          // règlement du client. L'annoncer maintenant ferait
                          // croire à une prolongation acquise.
                          setAssignedMissions(prev => prev.map(x => x.id===m.id ? {...x, extra_hours_status:"accepte_presta", extra_hours_tarif: tarif} : x));
                          showToast(`Proposition envoyée — ${Number(d.devis?.total || 0).toFixed(2).replace(".", ",")} € à régler par le client.`, "success");
                        } else {
                          showToast(d.error || "Votre réponse n'a pas pu être enregistrée.");
                        }
                      }} style={{ flex:2, padding:"10px", borderRadius:10, border:"none", background:C.violet, color:"#fff", fontWeight:700, fontSize:12, cursor:"pointer", fontFamily:"inherit" }}>
                        ✅ Accepter +{m.extra_hours_requested}h
                      </button>
                    </div>
                  </div>
                )}
                <div style={{ display:"flex", gap:12, alignItems:"flex-start", marginBottom:10 }}>
                  <div style={{ width:44, height:44, borderRadius:12, background:`${sector?.color||C.success}22`, display:"flex", alignItems:"center", justifyContent:"center", fontSize:20, flexShrink:0 }}>{sector?.icon||"✅"}</div>
                  <div style={{ flex:1 }}>
                    <div style={{ fontWeight:700, color:C.text, fontSize:14 }}>{m.titre || m.metier || sector?.label || "Prestation"}</div>
                    {(() => { const {displayStart,displayEnd} = computeMissionTimes(m); return (
                      <div style={{ color:C.textSub, fontSize:12 }}>📅 {libellePeriode(m)}{displayStart ? ` · ${displayStart}${displayEnd ? ` – ${displayEnd}` : ""}` : ` · ${m.hours}h`}</div>
                    ); })()}
                    {m.heure_debut && <div style={{ color:C.textSub, fontSize:12 }}>⏱ {m.hours}h de travail</div>}
                    {m.ville && <div style={{ color:C.textSub, fontSize:12 }}>📍 {m.ville}{m.adresse ? `, ${m.adresse}` : ""}</div>}
                    {m.tarif_horaire > 0 && <div style={{ color:C.success, fontSize:12, fontWeight:700 }}>💶 {Number(m.tarif_horaire).toFixed(2).replace(".",",")} € HT/h</div>}
                    {m.description && <div style={{ color:C.textMuted, fontSize:12, marginTop:4, fontStyle:"italic" }}>"{m.description}"</div>}
                  </div>
                  <span style={{ background:`${badgeColor}20`, border:`1px solid ${badgeColor}44`, borderRadius:20, padding:"3px 9px", color:badgeColor, fontSize:10, fontWeight:700, flexShrink:0 }}>{badgeLabel}</span>
                </div>
                {/* Timer / Checkin / Start */}
                {startedAtMap[m.id] && serie ? (
                    // Une série n'a pas de minuteur unique : celui du premier jour
                    // affichait « Temps écoulé — durée totale » dès le lendemain.
                    (() => {
                      const jours = joursCouverts(m);
                      const rang = jours.indexOf(dateDuJourFr()) + 1;
                      return (
                        <div style={{ background:`${C.success}10`, border:`1px solid ${C.success}30`, borderRadius:10, padding:"10px 12px", marginBottom:10, color:isPast ? C.accentGold : C.success, fontWeight:700, fontSize:12 }}>
                          {isPast ? "✓ Série terminée" : rang > 0 ? `🚀 Série en cours — jour ${rang} sur ${jours.length}` : `🚀 Série en cours — ${jours.length} jours`}
                        </div>
                      );
                    })()
                  ) : startedAtMap[m.id] ? (
                    <ElapsedTimer
                      key={`${m.id}-${m.hours ?? 1}`}
                      startedAt={startedAtMap[m.id]}
                      maxMs={(m.hours ?? 1) * 3600 * 1000}
                      onEnd={async () => {
                        const { data: sd } = await supabase.auth.getSession();
                        const tok = sd?.session?.access_token;
                        if (!tok) return;
                        fetch("/api/missions", {
                          method: "POST",
                          headers: { "Content-Type": "application/json", "Authorization": `Bearer ${tok}` },
                          body: JSON.stringify({ action: "notify_end", mission_id: m.id }),
                        }).catch(() => {});
                      }}
                    />
                  ) : arrivedAtMap[m.id] ? (
                  // ── Sur place, pas encore démarré : bouton "Je commence" ──
                  <div style={{ marginBottom:10 }}>
                    <div style={{ background:`${C.success}10`, border:`1px solid ${C.success}30`, borderRadius:10, padding:"8px 12px", marginBottom:8, display:"flex", alignItems:"center", gap:8 }}>
                      <span style={{ fontSize:14 }}>✅</span>
                      <div>
                        <div style={{ color:C.success, fontWeight:700, fontSize:12 }}>Arrivé(e) sur place — client notifié</div>
                        <div style={{ color:C.textSub, fontSize:11 }}>Arrivé(e) à {new Date(arrivedAtMap[m.id]).toLocaleTimeString("fr-FR",{hour:"2-digit",minute:"2-digit"})}</div>
                      </div>
                    </div>
                    {(() => {
                      // Cinquième copie de la règle, avec une cinquième borne :
                      // cinq minutes d'avance, là où l'autre bouton s'ouvrait une
                      // heure avant. Tout passe désormais par `fenetrePointage`.
                      const fd = fenetrePointage(debutLocalMs(m));
                      const tooEarly = !fd.demarrage && !fd.horaireInconnu;
                      const unlockTime = fd.ouvreDemarrage
                        ? new Date(fd.ouvreDemarrage).toLocaleTimeString("fr-FR", { hour:"2-digit", minute:"2-digit" })
                        : null;
                      return (
                        <>
                          {tooEarly && (
                            <div style={{ background:"rgba(255,255,255,0.04)", border:"1px solid rgba(255,255,255,0.1)", borderRadius:10, padding:"8px 12px", marginBottom:8, textAlign:"center" }}>
                              <span style={{ color:C.textSub, fontSize:12 }}>🔒 Démarrage disponible à <strong style={{ color:C.text }}>{unlockTime}</strong></span>
                            </div>
                          )}
                          <button disabled={startingMission === m.id || tooEarly} onClick={async () => {
                            setStartingMission(m.id);
                            const { data: sd } = await supabase.auth.getSession();
                            const token = sd?.session?.access_token;
                            const r = await fetch("/api/missions", { method:"POST", headers:{"Content-Type":"application/json","Authorization":`Bearer ${token||""}`}, body: JSON.stringify({ action:"start_mission", mission_id:m.id }) });
                            const d = await r.json();
                            if (d.started_at) setStartedAtMap(prev => ({ ...prev, [m.id]: d.started_at }));
                            setStartingMission(null);
                          }} style={{ width:"100%", padding:"13px", borderRadius:12, border:"none", background:tooEarly?"rgba(255,255,255,0.07)":startingMission===m.id?"rgba(16,217,143,0.4)":"linear-gradient(135deg,#10D98F,#0aad72)", color:tooEarly?"rgba(255,255,255,0.3)":"#fff", fontWeight:800, fontSize:15, cursor:tooEarly||startingMission===m.id?"default":"pointer", fontFamily:"inherit", letterSpacing:0.3 }}>
                            {startingMission===m.id ? "Démarrage…" : tooEarly ? "🔒 Démarrage à l'heure prévue" : "🚀 Je commence la prestation"}
                          </button>
                        </>
                      );
                    })()}
                  </div>
                ) : !isPast && (
                  // ── Pas encore arrivé : détection GPS ou fallback manuel ──
                  <div style={{ marginBottom:10 }}>
                    {missionCoordCache[m.id] === "loading" || (missionCoordCache[m.id] && typeof missionCoordCache[m.id] === "object") ? (() => {
                      // La règle vit dans `api/_temps.js` — la même que celle
                      // appliquée par le serveur. Elle était recopiée ici quatre
                      // fois, avec quatre bornes différentes : le bouton
                      // apparaissait une heure avant, et le serveur refusait
                      // pendant cinquante-cinq minutes.
                      const f = fenetrePointage(debutLocalMs(m));
                      const tooEarly = !f.arrivee;
                      const missionStarted = f.arrivee;
                      const checkinBtn = (
                        <button disabled={checkingInId === m.id} onClick={async () => {
                          setCheckingInId(m.id);
                          setCheckInGeoError(prev => ({ ...prev, [m.id]: null }));
                          const d = await pointerArrivee(m.id);
                          if (d.arrived_at) setArrivedAtMap(prev => { const n = { ...prev, [m.id]: d.arrived_at }; arrivedAtMapRef.current = n; return n; });
                          else if (d.error) setCheckInGeoError(prev => ({ ...prev, [m.id]: d.error }));
                          setCheckingInId(null);
                        }} style={{ width:"100%", padding:"12px", borderRadius:12, border:"none", background:checkingInId===m.id?"rgba(16,217,143,0.4)":"linear-gradient(135deg,#10D98F,#0aad72)", color:"#fff", fontWeight:800, fontSize:14, cursor:checkingInId===m.id?"default":"pointer", fontFamily:"inherit", letterSpacing:0.3 }}>
                          {checkingInId===m.id ? "Enregistrement…" : "📍 Je suis sur place"}
                        </button>
                      );
                      return tooEarly ? (
                        <div style={{ background:"rgba(255,255,255,0.04)", border:"1px solid rgba(255,255,255,0.1)", borderRadius:10, padding:"10px 13px", display:"flex", alignItems:"center", gap:10 }}>
                          <div style={{ fontSize:16, flexShrink:0 }}>⏳</div>
                          <div>
                            <div style={{ color:C.textSub, fontWeight:700, fontSize:12 }}>Détection automatique d'arrivée inactive</div>
                            <div style={{ color:C.textMuted, fontSize:11 }}>Elle s'activera 1h avant le début et confirmera votre présence sur place. Sans rapport avec le partage de position ci-dessous.</div>
                          </div>
                        </div>
                      ) : (
                        <div style={{ display:"flex", flexDirection:"column", gap:8 }}>
                          <div style={{ background:"rgba(124,111,224,0.08)", border:"1px solid rgba(124,111,224,0.25)", borderRadius:10, padding:"10px 13px", display:"flex", alignItems:"center", gap:10 }}>
                            <div style={{ width:8, height:8, borderRadius:"50%", background:C.violet, boxShadow:`0 0 8px ${C.violet}`, flexShrink:0, animation:"pulse 1.5s ease-in-out infinite" }} />
                            <div>
                              <div style={{ color:C.violet, fontWeight:700, fontSize:12 }}>Détection de présence active</div>
                              <div style={{ color:C.textSub, fontSize:11 }}>Vous recevrez automatiquement la confirmation d'arrivée dès que vous serez à moins de 150m.</div>
                            </div>
                          </div>
                          {missionStarted && checkinBtn}
                        </div>
                      );
                    })() : (
                      // Fallback : GPS refusé ou adresse non géocodable → bouton manuel à l'heure de début
                      (() => {
                        const missionStarted = fenetrePointage(debutLocalMs(m)).arrivee;
                        return missionStarted ? (
                          <button disabled={checkingInId === m.id} onClick={async () => {
                            setCheckingInId(m.id);
                            setCheckInGeoError(prev => ({ ...prev, [m.id]: null }));
                            const d = await pointerArrivee(m.id);
                            if (d.arrived_at) setArrivedAtMap(prev => { const n = { ...prev, [m.id]: d.arrived_at }; arrivedAtMapRef.current = n; return n; });
                            else if (d.error) setCheckInGeoError(prev => ({ ...prev, [m.id]: d.error }));
                            setCheckingInId(null);
                          }} style={{ width:"100%", padding:"12px", borderRadius:12, border:"none", background:checkingInId===m.id?"rgba(16,217,143,0.4)":"linear-gradient(135deg,#10D98F,#0aad72)", color:"#fff", fontWeight:800, fontSize:14, cursor:checkingInId===m.id?"default":"pointer", fontFamily:"inherit", letterSpacing:0.3 }}>
                            {checkingInId===m.id ? "Enregistrement…" : "📍 Je suis sur place"}
                          </button>
                        ) : (
                          <div style={{ background:"rgba(255,255,255,0.04)", border:"1px solid rgba(255,255,255,0.1)", borderRadius:10, padding:"10px 13px", display:"flex", alignItems:"center", gap:10 }}>
                            <div style={{ fontSize:16, flexShrink:0 }}>⏳</div>
                            <div style={{ color:C.textMuted, fontSize:12 }}>Le bouton de présence sera disponible à l'heure de début de la prestation.</div>
                          </div>
                        );
                      })()
                    )}
                    {checkInGeoError[m.id] && (
                      <div style={{ marginTop:8, background:"rgba(242,94,94,0.1)", border:"1px solid rgba(242,94,94,0.35)", borderRadius:10, padding:"10px 13px", fontSize:12, color:"#F25E5E", lineHeight:1.5 }}>
                        {checkInGeoError[m.id]}
                      </div>
                    )}
                  </div>
                )}
                <div style={{ display:"flex", gap:8, flexDirection:"column" }}>
                  {/* Bouton "Je suis là" — visible si prestation démarrée, pas encore validée, pas encore checké */}
                  {isStarted && !isPast && !m.arrived_at && (
                    <button onClick={async () => {
                      const d = await pointerArrivee(m.id);
                      if (d.arrived_at) {
                        setAssignedMissions(prev => prev.map(x => x.id === m.id ? { ...x, arrived_at: d.arrived_at } : x));
                      } else if (d.error) showToast(d.error);
                    }}
                      style={{ width:"100%", padding:"10px", borderRadius:10, border:"none", background:"linear-gradient(135deg,#10D98F,#0ABF7A)", color:"#fff", fontWeight:700, fontSize:13, cursor:"pointer", fontFamily:"inherit" }}>
                      📍 Je suis là
                    </button>
                  )}
                  {isStarted && !isPast && m.arrived_at && (
                    <div style={{ padding:"9px 12px", borderRadius:10, background:"rgba(16,217,143,0.1)", border:"1px solid rgba(16,217,143,0.3)", color:"#10D98F", fontWeight:700, fontSize:12, textAlign:"center" }}>
                      📍 Arrivée confirmée — client notifié ✅
                    </div>
                  )}
                  <div style={{ display:"flex", gap:8 }}>
                    {isPast && !m.validation_prestataire && (
                      <button disabled={validatingMission === m.id} onClick={async()=>{
                        if (!contractSignedAt[m.id]) {
                          setContractMission(m);
                        } else {
                          setValidatingMission(m.id);
                          const { data:{ session } } = await supabase.auth.getSession();
                          const r = await fetch("/api/missions", { method:"POST", headers:{"Content-Type":"application/json","Authorization":`Bearer ${session?.access_token||""}`}, body: JSON.stringify({ action:"validate_presta", mission_id:m.id }) });
                          if(r.ok) { setAssignedMissions(prev=>prev.map(x=>x.id===m.id?{...x,validation_prestataire:true}:x)); setValidatedSummary(m); }
                          else { const e = await r.json().catch(()=>({})); showToast(e.error || "Erreur lors de la validation — réessayez."); }
                          setValidatingMission(null);
                        }
                      }}
                        style={{ flex:1, padding:"9px", borderRadius:10, border:"none", background:validatingMission===m.id?"rgba(240,180,41,0.5)":C.accentGold, color:"#fff", fontWeight:700, fontSize:12, cursor:validatingMission===m.id?"default":"pointer", fontFamily:"inherit" }}>
                        {validatingMission === m.id ? "Validation…" : "✅ Valider la prestation"}
                      </button>
                    )}
                    {isPast && m.validation_prestataire && (
                      <div style={{ flex:1, padding:"9px", borderRadius:10, background:`${C.success}20`, border:`1px solid ${C.success}44`, color:C.success, fontWeight:700, fontSize:12, textAlign:"center" }}>
                        ✅ Validé — en attente client
                      </div>
                    )}
                  </div>
                  {m.client_id && (
                    <button onClick={()=>onNavigate("chat", { id: m.client_id, name: m.client_name || "Client", avatar: "👤", color: "#4FC3F7", clientId: m.client_id })}
                      style={{ width:"100%", padding:"9px", borderRadius:10, border:"1px solid rgba(79,195,247,0.3)", background:"rgba(79,195,247,0.08)", color:"#4FC3F7", fontWeight:700, fontSize:12, cursor:"pointer", fontFamily:"inherit" }}>
                      💬 Chat avec le client
                    </button>
                  )}
                  {/* Le partage de position n'a de sens que tant que le client
                      attend quelqu'un. Le bouton restait affiché après la fin de
                      la prestation, proposant d'envoyer sa position à un client
                      qui n'attendait plus rien — et le serveur, lui, refuse
                      passé sa fenêtre (`fenetrePartagePosition`).

                      On réutilise `isPast`, déjà calculé plus haut, plutôt que
                      de recopier ici une borne horaire : c'est exactement de
                      cette façon que les quatre fenêtres de pointage avaient
                      divergé. */}
                  {/* Le partage de position n'a de sens QUE pendant la fenêtre où
                      le client attend quelqu'un — une heure avant le début, une
                      heure après la fin. C'est exactement ce que le serveur
                      applique (`fenetrePartagePosition`).

                      Le bouton s'affichait pourtant sur une prestation prévue le
                      lendemain : le prestataire l'aurait touché et le serveur
                      l'aurait refusé, sans qu'il comprenne pourquoi. Le même
                      défaut avait été corrigé le 24/08 pour l'APRÈS ; il restait
                      l'AVANT.

                      La fenêtre est lue par la fonction partagée, jamais
                      recopiée : c'est ainsi que les quatre bornes de pointage
                      avaient divergé. */}
                  {fenetrePartagePosition({ date:m.date, heure_debut:m.heure_debut, hours:m.hours, actual_hours:m.actual_hours, started_at:startedAtMap[m.id] }).ouverte && (
                    /* Le bouton passait au ROUGE une fois la position envoyée.
                       Le rouge signale partout ailleurs un danger, un refus ou
                       une annulation : ici, tout s'est bien passé. Le
                       prestataire lisait donc une alerte là où il n'y avait
                       qu'une confirmation. Une position transmise est un
                       succès — elle reste verte, en second plan pour se
                       distinguer de l'action encore à faire. */
                    <button onClick={() => toggleTracking(m.id)}
                      style={{ width:"100%", padding:"9px", borderRadius:10, border:`1px solid ${sharingLocation[m.id] ? "rgba(16,217,143,0.25)" : "rgba(16,217,143,0.3)"}`, background:sharingLocation[m.id] ? "rgba(255,255,255,0.03)" : "rgba(16,217,143,0.08)", color:sharingLocation[m.id] ? "rgba(16,217,143,0.75)" : "#10D98F", fontWeight:700, fontSize:12, cursor:"pointer", fontFamily:"inherit" }}>
                      {sharingLocation[m.id] ? "✅ Position transmise — envoyer à nouveau" : "📍 Envoyer ma position au client"}
                    </button>
                  )}
                  {/* Se faire remplacer plutôt qu'annuler : la prestation reste
                      honorée, le client garde son créneau, et le droit prévu par
                      les CGPS devient réellement exerçable. */}
                  {!startedAtMap[m.id] && (
                    remplacementsEnCours[m.id] ? (
                      <div style={{ marginTop:8, background:"rgba(124,111,224,0.1)", border:"1px solid rgba(124,111,224,0.3)", borderRadius:10, padding:"10px 12px" }}>
                        <div style={{ color:C.violet, fontWeight:700, fontSize:12, marginBottom:3 }}>🔄 Remplacement proposé</div>
                        <div style={{ color:C.textSub, fontSize:11, lineHeight:1.5, marginBottom:8 }}>
                          En attente de {remplacementsEnCours[m.id].accord_entrant ? "" : "l'accord du confrère"}
                          {!remplacementsEnCours[m.id].accord_entrant && !remplacementsEnCours[m.id].accord_client ? " et de " : ""}
                          {remplacementsEnCours[m.id].accord_client ? "" : "l'accord du client"}.
                          {" "}La prestation reste à votre charge tant que les deux ne sont pas donnés.
                        </div>
                        <button onClick={async()=>{
                          const { data:{ session } } = await supabase.auth.getSession();
                          const r = await fetch("/api/missions", { method:"POST", headers:{"Content-Type":"application/json","Authorization":`Bearer ${session?.access_token||""}`}, body: JSON.stringify({ action:"annuler_remplacement", remplacement_id: remplacementsEnCours[m.id].id }) });
                          const j = await r.json().catch(()=>({}));
                          if (r.ok) chargerRemplacements();
                          else showToast(j.error || "Retrait impossible.");
                        }} style={{ width:"100%", padding:"8px", borderRadius:8, border:"1px solid rgba(255,255,255,0.2)", background:"transparent", color:C.textSub, fontWeight:700, fontSize:11, cursor:"pointer", fontFamily:"inherit" }}>
                          Retirer ma demande
                        </button>
                      </div>
                    ) : (
                      <button onClick={()=>setRemplacementPour(m.id)}
                        style={{ width:"100%", marginTop:8, padding:"10px", borderRadius:10, border:"1px solid rgba(124,111,224,0.4)", background:"rgba(124,111,224,0.08)", color:C.violet, fontWeight:700, fontSize:12, cursor:"pointer", fontFamily:"inherit" }}>
                        🔄 Me faire remplacer
                      </button>
                    )
                  )}
                  {/* Demande de report du client (23/12/2026) : le prestataire est
                      libre d'accepter ou de refuser. */}
                  {m.report_demande && m.report_demande.date && (
                    <div style={{ marginTop:8, padding:"12px", borderRadius:10, background:"rgba(124,111,224,0.08)", border:"1px solid rgba(124,111,224,0.35)" }}>
                      <div style={{ color:C.text, fontSize:12, fontWeight:700, marginBottom:4 }}>📅 Le client demande un report</div>
                      <div style={{ color:C.textSub, fontSize:12, lineHeight:1.5, marginBottom:10 }}>
                        Nouvelle date proposée : <strong style={{ color:C.text }}>{libelleReport(m.report_demande)}</strong>. Vous êtes libre d'accepter ou de refuser ; sans réponse, la prestation reste prévue à sa date.
                      </div>
                      <div style={{ display:"flex", gap:8 }}>
                        {["refuse", "accept"].map(rep => (
                          <button key={rep} onClick={async()=>{
                            const { data:{ session } } = await supabase.auth.getSession();
                            try {
                              const r = await fetch("/api/missions", { method:"POST", headers:{"Content-Type":"application/json","Authorization":`Bearer ${session?.access_token||""}`}, body: JSON.stringify({ action:"repondre_report", mission_id:m.id, reponse:rep }) });
                              const j = await r.json().catch(()=>({}));
                              if (!r.ok) { showToast(j.error || "La réponse n'a pas pu être enregistrée.", "error"); return; }
                              showToast(rep === "accept" ? "Report accepté : le client est prévenu." : "Report refusé : la prestation reste à sa date.", "success");
                              loadPending();
                            } catch { showToast("Réponse impossible — vérifiez votre connexion.", "error"); }
                          }} style={{ flex:1, padding:"9px", borderRadius:9, border: rep === "accept" ? "none" : `1px solid ${C.border}`, background: rep === "accept" ? C.violet : "transparent", color: rep === "accept" ? "#fff" : C.textSub, fontWeight:700, fontSize:12, cursor:"pointer", fontFamily:"inherit" }}>
                            {rep === "accept" ? "Accepter" : "Refuser"}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                  {/* Série commencée : une journée à venir peut être déclarée absente
                      (23/12/2026). Avant le début, le remplacement et l'annulation
                      ci-dessus s'en chargent. */}
                  {startedAtMap[m.id] && joursCouverts(m).length > 1 && !m.validation_prestataire && (
                    <>
                      {joursAbsents(m).length > 0 && (
                        <div style={{ marginTop:8, color:C.textSub, fontSize:11, lineHeight:1.5 }}>
                          📅 Journées non assurées : {joursAbsents(m).map(e => new Date(`${e.jour}T12:00:00Z`).toLocaleDateString("fr-FR", { day:"numeric", month:"short", timeZone:"Europe/Paris" })).join(", ")}
                        </div>
                      )}
                      <button onClick={()=>setAbsencePour(m)}
                        style={{ width:"100%", marginTop:8, padding:"10px", borderRadius:10, border:"1px solid rgba(240,180,41,0.4)", background:"rgba(240,180,41,0.08)", color:C.accentGold, fontWeight:700, fontSize:12, cursor:"pointer", fontFamily:"inherit" }}>
                        📅 Signaler une journée non assurée
                      </button>
                    </>
                  )}
                  {/* Le bouton d'annulation disparaît dès que la prestation est
                      faite : le prestataire l'a confirmée, ou l'heure de fin est
                      passée. Il restait affiché sous « Validé — en attente
                      client », c'est-à-dire au moment où annuler aurait
                      remboursé intégralement un client déjà servi et privé le
                      prestataire de son dû. Le serveur refuse aussi ces deux
                      cas : masquer un bouton ne protège de rien si l'action
                      reste possible. */}
                  {/* Une prestation commencée — pointée, ou série dont le premier
                      jour est passé — ne s'annule plus d'ici : le serveur le refuse
                      (`presta_cancel`, code serie_commencee). Le bouton restait
                      affiché et échouait à chaque fois (revue du 23/12/2026). On
                      montre directement la marche à suivre à la place. */}
                  {!m.validation_prestataire && !(finPrestationMs(m) && Date.now() > finPrestationMs(m)) && (startedAtMap[m.id] || (nombreDeJours(m) > 1 && dateDuJourFr() > String(m.date_debut || m.date || "").slice(0, 10))) && (
                    <>
                      {/* Arrêt par le prestataire (malade, blessé, empêché) — décision
                          du 23/12/2026 : les heures faites lui sont payées, le reste
                          est rendu au client, frais de service de cette part compris.
                          Sur une série, seule la journée en cours s'arrête. */}
                      {(() => {
                        const auj = dateDuJourFr();
                        const jours = joursCouverts(m);
                        const aujourdhuiPrevu = jours.includes(auj) && !joursAbsents(m).some(e => e.jour === auj);
                        if (!aujourdhuiPrevu) return null;
                        return (
                          <button onClick={async()=>{
                            const serie = jours.length > 1;
                            if (!await showConfirm(serie
                              ? "Arrêter la journée d'aujourd'hui ? Les heures déjà faites vous seront payées ; le reste de la journée est remboursé au client. Les autres journées sont maintenues."
                              : "Arrêter la prestation maintenant ? Les heures déjà faites vous seront payées ; le reste est remboursé au client.")) return;
                            const { data:{ session } } = await supabase.auth.getSession();
                            try {
                              const r = await fetch("/api/missions", { method:"POST", headers:{"Content-Type":"application/json","Authorization":`Bearer ${session?.access_token||""}`}, body: JSON.stringify({ action:"cancel_in_progress", mission_id:m.id, par:"prestataire" }) });
                              const j = await r.json().catch(()=>({}));
                              if (!r.ok) { showToast(j.error || "L'arrêt n'a pas pu être enregistré. Réessayez.", "error"); return; }
                              showToast(`Arrêt enregistré : ${String(j.heuresDuJour ?? 0).replace(".", ",")} h faites aujourd'hui. Le client est prévenu.`, "success");
                              if (j.annulee) setAssignedMissions(prev => prev.filter(x => x.id !== m.id));
                            } catch { showToast("Arrêt impossible — vérifiez votre connexion.", "error"); }
                          }} style={{ width:"100%", marginTop:8, padding:"10px", borderRadius:10, border:"1px solid rgba(242,94,94,0.35)", background:"transparent", color:"#F25E5E", fontWeight:600, fontSize:12, cursor:"pointer", fontFamily:"inherit" }}>
                            ⏹ Je dois arrêter maintenant
                          </button>
                        );
                      })()}
                      <div style={{ marginTop:8, color:C.textMuted, fontSize:11, lineHeight:1.5, textAlign:"center" }}>
                        {nombreDeJours(m) > 1
                          ? "Pour arrêter toute la série, écrivez à direction@alane.fr — ce que vous avez déjà fait vous reste dû."
                          : "Ce que vous avez déjà fait vous reste dû."}
                      </div>
                    </>
                  )}
                  {!m.validation_prestataire && !(finPrestationMs(m) && Date.now() > finPrestationMs(m)) && !(startedAtMap[m.id] || (nombreDeJours(m) > 1 && dateDuJourFr() > String(m.date_debut || m.date || "").slice(0, 10))) && (
                  <button onClick={async()=>{
                    if(!await showConfirm("Annuler cette prestation ?")) return;
                    const { data:{ session } } = await supabase.auth.getSession();
                    // La mission n'est retirée de la liste que si le serveur a
                    // réellement annulé. Elle disparaissait auparavant quoi qu'il
                    // arrive : le prestataire croyait avoir annulé, le client
                    // l'attendait toujours le jour J.
                    try {
                      const r = await fetch("/api/missions", { method:"POST", headers:{"Content-Type":"application/json","Authorization":`Bearer ${session?.access_token||""}`}, body: JSON.stringify({ action:"presta_cancel", mission_id:m.id }) });
                      const j = await r.json().catch(()=>({}));
                      if (r.ok) setAssignedMissions(prev => prev.filter(x => x.id !== m.id));
                      else showToast(j.error || "Annulation refusée — la prestation reste à votre charge.");
                    } catch { showToast("Annulation impossible — vérifiez votre connexion."); }
                  }} style={{ width:"100%", marginTop:8, padding:"10px", borderRadius:10, border:"1px solid rgba(242,94,94,0.35)", background:"transparent", color:"#F25E5E", fontWeight:600, fontSize:12, cursor:"pointer", fontFamily:"inherit" }}>
                    ✕ Annuler la prestation
                  </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
        );
      })()}

      {erreurChargement && (
        <div style={{ background:"rgba(242,94,94,0.1)", border:"1px solid rgba(242,94,94,0.4)", borderRadius:16, padding:"16px", marginBottom:16, textAlign:"center" }}>
          <div style={{ color:"#F25E5E", fontSize:13, fontWeight:700, marginBottom:6 }}>Vos prestations n'ont pas pu être chargées</div>
          <div style={{ color:C.textMuted, fontSize:12, lineHeight:1.6, marginBottom:10 }}>Des demandes peuvent vous attendre. Vérifiez votre connexion, puis réessayez.</div>
          <button onClick={()=>loadPending()} style={{ padding:"9px 18px", borderRadius:10, border:"none", background:"#F25E5E", color:"#fff", fontWeight:700, fontSize:13, cursor:"pointer", fontFamily:"inherit" }}>Réessayer</button>
        </div>
      )}

      {/* État vide — jamais affiché quand le chargement a échoué : ce serait faux */}
      {!erreurChargement && assignedMissions.length === 0 && pendingMissions.length === 0 && (
        <div style={{ background:"rgba(255,255,255,0.04)", border:`1px solid ${C.border}`, borderRadius:16, padding:"28px 16px", textAlign:"center", marginBottom:16 }}>
          <div style={{ fontSize:36, marginBottom:8 }}>🔔</div>
          <div style={{ color:C.text, fontSize:13, fontWeight:600, marginBottom:4 }}>Aucune prestation en cours</div>
          <div style={{ color:C.textMuted, fontSize:12, lineHeight:1.6 }}>Vous serez notifié dès qu'un client vous choisit pour une prestation.</div>
        </div>
      )}

      {absencePour && (
        <AbsenceModal
          mission={absencePour}
          onClose={()=>setAbsencePour(null)}
          onDeclaree={(jour)=>{ setAbsencePour(null); showToast("Absence déclarée : le client est prévenu et remboursé de cette journée.", "success");
            setAssignedMissions(prev => Array.isArray(prev) ? prev.map(x => x.id === absencePour.id ? { ...x, jours_absents: [...(Array.isArray(x.jours_absents) ? x.jours_absents : []), { jour, par:"prestataire" }] } : x) : prev); }}
        />
      )}
      {remplacementPour && (
        <RemplacementModal
          missionId={remplacementPour}
          onClose={()=>setRemplacementPour(null)}
          onEnvoye={()=>{ setRemplacementPour(null); chargerRemplacements(); showToast("Demande envoyée. Le confrère et le client doivent l'accepter."); }}
        />
      )}
    </div>
  );
}

// ── Remplacements proposés à ce prestataire ─────────────────────────────────
//
// Le remplaçant est un indépendant : il ne peut pas être volontaire d'office
// pour une prestation qu'il n'a pas acceptée. Son accord est donc requis, au
// même titre que celui du client.
// ── Demandes ouvertes : « Ne pas choisir le prestataire » ─────────────
//
// Un client a décrit un besoin sans désigner personne. Le prestataire du métier
// voit la demande — la ville, jamais l'adresse — et se propose d'un clic ; le
// client choisit parmi ceux qui se sont proposés, puis réserve et paie. Aucun
// écran ne permettait de se proposer : ces demandes ne pouvaient pas aboutir.
// Le contrat que le prestataire signe en s'engageant sur une prestation — même
// texte qu'à l'acceptation d'une demande (ContractModal plus haut).
function texteContratPrestation(m) {
  return `CONTRAT DE PRESTATION DE SERVICE

Prestation :
Métier : ${m.metier || m.titre || m.sector || ""}
Date : ${m.date || ""}
Durée : ${m.hours || ""} heure(s)${m.tarif_horaire ? `
Tarif horaire : ${formatMontant(m.tarif_horaire)}/h` : ""}

En signant ce contrat, je m'engage à réaliser la prestation dans les conditions convenues, à respecter les délais et à me conformer aux conditions générales de la plateforme ALANE.

Signé électroniquement le ${new Date().toLocaleDateString("fr-FR")}`;
}

export function DemandesOuvertes({ onRepris, onCompte }) {
  const [demandes, setDemandes] = useState([]);
  const [enCours, setEnCours]   = useState(null);
  const [erreur, setErreur]     = useState(null);
  // Reprise d'une prestation déjà payée : elle est attribuée sur-le-champ, le
  // contrat se signe donc avant (décision d'Alexandre du 01/10/2026).
  const [aSigner, setASigner]   = useState(null);

  const appel = async (corps) => {
    const { data: sd } = await supabase.auth.getSession();
    if (!sd?.session?.access_token) throw new Error("Session expirée — reconnectez-vous.");
    const r = await fetch("/api/missions", {
      method: "POST",
      headers: { "Content-Type": "application/json", "Authorization": `Bearer ${sd.session.access_token}` },
      body: JSON.stringify(corps),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || `Erreur ${r.status}`);
    return j;
  };

  const charger = async () => {
    try {
      const j = await appel({ action: "list_open" });
      setDemandes(Array.isArray(j.demandes) ? j.demandes : []);
      onCompte?.((Array.isArray(j.demandes) ? j.demandes : []).filter(d => !d.ma_candidature).length);
      setErreur(null);
    } catch (e) {
      console.error("[demandes ouvertes] chargement échoué :", e.message);
      setErreur(e.message);
    }
  };
  useEffect(() => { charger(); }, []);

  const proposer = async (id, contratSigne = false) => {
    setEnCours(id);
    try {
      const j = await appel({ action: "candidater", mission_id: id, ...(contratSigne ? { contrat_signe: true } : {}) });
      // Prestation déjà payée par le client : elle est attribuée tout de suite.
      showToast(j.attribuee
        ? "La prestation est à vous : elle apparaît dans vos prestations à venir."
        : "C'est noté : le client est prévenu que vous êtes disponible.", "success");
      await charger();
      if (j.attribuee) onRepris?.();
    } catch (e) {
      showToast(e.message, "error");
    }
    setEnCours(null);
  };

  if (erreur) return <div style={{ color:C.textMuted, fontSize:11, marginBottom:12 }}>Demandes ouvertes indisponibles : {erreur}</div>;
  if (!demandes.length) return null;

  const jourFr = (d) => new Date(`${d}T12:00:00Z`).toLocaleDateString("fr-FR", { weekday:"long", day:"numeric", month:"long", timeZone:"Europe/Paris" });
  return (
    <div style={{ marginBottom:16 }}>
      {aSigner && (
        <ContractModal
          title="Contrat de prestation de service"
          contractText={texteContratPrestation(aSigner)}
          onSign={async () => { const d = aSigner; setASigner(null); await proposer(d.id, true); }}
          onClose={() => setASigner(null)}
        />
      )}
      <div style={{ color:C.text, fontWeight:800, fontSize:14, marginBottom:8 }}>📢 Demandes ouvertes ({demandes.length})</div>
      <div style={{ color:C.textMuted, fontSize:11, lineHeight:1.5, marginBottom:10 }}>
        Des clients cherchent quelqu'un dans votre métier. Proposez-vous si vous êtes disponible : le client choisit,
        puis réserve et paie à votre tarif. Rien ne vous engage tant qu'il n'a pas réservé.
      </div>
      {demandes.map(d => {
        // Sur une prestation déjà payée, une proposition antérieure (faite avant
        // la reprise directe) ne doit pas bloquer le bouton : le client n'a
        // aucun écran pour la retenir, seule la reprise la fait aboutir.
        const propose = !!d.ma_candidature && !(d.deja_payee && d.ma_candidature === "pending");
        return (
          <div key={d.id} style={{ background:"rgba(16,217,143,0.07)", border:"1px solid rgba(16,217,143,0.3)", borderRadius:14, padding:"14px 14px", marginBottom:10 }}>
            <div style={{ color:C.text, fontSize:13, fontWeight:700, marginBottom:2 }}>
              {d.metier || "Prestation"}{d.ville ? ` — ${d.ville}` : ""}
            </div>
            <div style={{ color:C.textSub, fontSize:12, marginBottom:d.description?6:10 }}>
              {jourFr(d.date)}{d.heure_debut ? ` à ${String(d.heure_debut).slice(0,5).replace(":","h")}` : ""}{d.hours ? ` · ${d.hours} h` : ""}
            </div>
            {d.description && <div style={{ color:C.textMuted, fontSize:11, fontStyle:"italic", marginBottom:10 }}>« {d.description} »</div>}
            {d.deja_payee && (
              <div style={{ color:C.success, fontSize:11, fontWeight:700, marginBottom:10 }}>
                Déjà réservée et payée{d.tarif_horaire ? ` à ${formatMontant(d.tarif_horaire)}/h` : ""} — elle est à vous si vous la prenez.
              </div>
            )}
            <button disabled={propose || enCours===d.id} onClick={()=> d.deja_payee ? setASigner(d) : proposer(d.id)}
              style={{ width:"100%", padding:"10px", borderRadius:10, border:"none", background: propose ? "rgba(255,255,255,0.08)" : C.success, color: propose ? C.textSub : "#fff", fontWeight:800, fontSize:12, cursor: propose ? "default" : "pointer", fontFamily:"inherit", opacity:enCours===d.id?0.5:1 }}>
              {enCours===d.id ? "…" : propose ? (d.ma_candidature === "rejected" ? "Le client a choisi quelqu'un d'autre" : "✓ Proposé — en attente du client") : d.deja_payee ? "✅ Je prends cette prestation" : "🙋 Je suis disponible"}
            </button>
          </div>
        );
      })}
    </div>
  );
}

export function RemplacementsProposes({ onRepondu, onCompte }) {
  const [demandes, setDemandes] = useState([]);
  const [enCours, setEnCours]   = useState(null);
  // Accepter de remplacer, c'est s'engager à exécuter la prestation : le
  // contrat se signe avant (décision d'Alexandre du 01/10/2026).
  const [aSigner, setASigner]   = useState(null);

  const charger = async () => {
    try {
      const { data: sd } = await supabase.auth.getSession();
      if (!sd?.session?.access_token) return;
      const r = await fetch("/api/missions", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Authorization": `Bearer ${sd.session.access_token}` },
        body: JSON.stringify({ action: "mes_remplacements" }),
      });
      const j = await r.json().catch(() => ({}));
      const entrants = (j.remplacements || []).filter(d => d.role === "entrant" && !d.deja_repondu);
      setDemandes(entrants);
      onCompte?.(entrants.length);
    } catch (e) {
      console.error("[remplacements proposés] chargement échoué :", e.message);
    }
  };
  useEffect(() => { charger(); }, []);

  const repondre = async (id, reponse) => {
    setEnCours(id);
    try {
      const { data: sd } = await supabase.auth.getSession();
      const r = await fetch("/api/missions", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Authorization": `Bearer ${sd?.session?.access_token || ""}` },
        body: JSON.stringify({ action: "repondre_remplacement", remplacement_id: id, reponse, ...(reponse === "accepter" ? { contrat_signe: true } : {}) }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) { showToast(j.error || "Réponse non enregistrée."); setEnCours(null); return; }
      showToast(reponse === "accepter"
        ? (j.statut === "accepte" ? "Vous reprenez cette prestation." : "Accord enregistré — en attente du client.")
        : "Vous avez décliné.");
      await charger();
      onRepondu?.();
    } catch {
      showToast("Connexion impossible.");
    }
    setEnCours(null);
  };

  if (!demandes.length) return null;

  return (
    <div style={{ marginBottom:16 }}>
      {aSigner && (
        <ContractModal
          title="Contrat de prestation de service"
          contractText={texteContratPrestation(aSigner.mission || {})}
          onSign={async () => { const d = aSigner; setASigner(null); await repondre(d.id, "accepter"); }}
          onClose={() => setASigner(null)}
        />
      )}
      {demandes.map(d => {
        const m = d.mission || {};
        const quand = [m.date, m.heure_debut ? String(m.heure_debut).slice(0,5).replace(":","h") : null].filter(Boolean).join(" à ");
        return (
          <div key={d.id} style={{ background:"rgba(124,111,224,0.1)", border:"1px solid rgba(124,111,224,0.35)", borderRadius:14, padding:"14px 14px", marginBottom:10 }}>
            <div style={{ color:C.violet, fontWeight:800, fontSize:13, marginBottom:4 }}>🤝 On vous propose un remplacement</div>
            <div style={{ color:C.text, fontSize:13, fontWeight:700, marginBottom:2 }}>
              {m.titre || m.metier || "Prestation"}{m.ville ? ` — ${m.ville}` : ""}
            </div>
            <div style={{ color:C.textSub, fontSize:12, marginBottom:d.motif?6:10 }}>
              {quand}{m.hours ? ` · ${m.hours}h` : ""} · proposé par {d.sortant?.prenom}{d.sortant?.initiale ? ` ${d.sortant.initiale}.` : ""}
            </div>
            {d.motif && <div style={{ color:C.textMuted, fontSize:11, fontStyle:"italic", marginBottom:10 }}>« {d.motif} »</div>}
            <div style={{ color:C.textMuted, fontSize:11, lineHeight:1.5, marginBottom:10 }}>
              Vous êtes libre de refuser. Le client doit également donner son accord : rien n&apos;est acquis avant.
            </div>
            <div style={{ display:"flex", gap:8 }}>
              <button disabled={enCours===d.id} onClick={()=>repondre(d.id,"refuser")}
                style={{ flex:1, padding:"10px", borderRadius:10, border:"1px solid rgba(255,255,255,0.2)", background:"transparent", color:C.textSub, fontWeight:700, fontSize:12, cursor:"pointer", fontFamily:"inherit" }}>
                Décliner
              </button>
              <button disabled={enCours===d.id} onClick={()=>setASigner(d)}
                style={{ flex:2, padding:"10px", borderRadius:10, border:"none", background:C.violet, color:"#fff", fontWeight:800, fontSize:12, cursor:"pointer", fontFamily:"inherit", opacity:enCours===d.id?0.5:1 }}>
                {enCours===d.id ? "…" : "J'accepte de remplacer"}
              </button>
            </div>
          </div>
        );
      })}
    </div>
  );
}

// ── PRESTA TOUR ───────────────────────────────────────────────────
//
// CE QUE CE GUIDE MONTRE, ET POURQUOI IL A CHANGÉ
//
// L'ancien tutoriel racontait le fonctionnement d'ALANE en cinq écrans —
// « complétez votre profil », « recevez des demandes », « acceptez ou
// refusez ». Trois défauts :
//
//   1. il répétait ce que le prestataire venait de lire à l'inscription ;
//   2. il ne disait jamais OÙ se trouvent les choses, alors que c'est la seule
//      question qu'on se pose devant un écran inconnu ;
//   3. il faisait doublon avec la liste « Pour recevoir des prestations » du
//      tableau de bord, qui, elle, dit ce qui manque réellement.
//
// Il montre désormais la barre d'onglets telle qu'elle apparaît à l'écran,
// onglet par onglet, avec ce qu'on y fait et ce qui arrive si on ne le fait
// pas. Chaque étape ouvre l'onglet dont elle parle : on ne lit pas un mode
// d'emploi, on est emmené à l'endroit.
//
// La barre du bas de l'espace prestataire, telle qu'elle apparaît vraiment
// (`PrestaNav`, src/App.jsx) — mêmes identifiants, même ordre. Depuis le
// 12/10/2026, c'est la seule barre : la seconde, sous la photo, a disparu.
const ONGLETS_PRESTA_GUIDE = [
  { id:"p_home",      l:"Accueil" },
  { id:"p_missions",  l:"Prestations" },
  { id:"calendar",    l:"Planning" },
  { id:"p_revenus",   l:"Revenus" },
  { id:"p_dashboard", l:"Profil" },
];

// Chaque vue du tableau de bord, selon l'écran ouvert par la barre du bas.
// « Planning » en fait partie depuis le 13/10/2026 : affiché hors du tableau de
// bord, il démontait la liste des prestations — et avec elle le pointage
// automatique à l'arrivée, alors que c'est un onglet principal de la barre.
const VUE_PAR_ECRAN = { p_home:"accueil", p_missions:"prestations", calendar:"planning", p_revenus:"revenus", p_dashboard:"profil" };
const TITRE_VUE = { prestations:"Mes prestations", revenus:"Mes revenus", profil:"Mon profil" };

// Ce qu'ouvre chaque étape du guide : [écran, onglet du profil].
const CIBLES_GUIDE = {
  docs:        ["p_dashboard", "docs"],
  revenus:     ["p_revenus"],
  profil:      ["p_dashboard", "profil"],
  prestations: ["p_missions"],
};

const PRESTA_TOUR_STEPS = [
  {
    cible:null,
    icon:"🧭",
    title:"Tout se passe dans cette barre",
    desc:"Votre espace tient en cinq onglets, en bas de l'écran. Deux choses doivent être complétées avant de recevoir votre première prestation — on vous les montre maintenant.",
    color:"#7C6FE0",
  },
  {
    cible:"docs",
    icon:"📎",
    title:"Profil › Documents — vos justificatifs",
    desc:"C'est ici que vous déposez vos sept documents : pièce d'identité, justificatif d'immatriculation, attestation URSSAF, justificatif de domicile, RIB, photo et attestation RC Pro.",
    consequence:"Tant qu'ils ne sont pas déposés et vérifiés, votre profil n'apparaît dans aucune recherche : vous ne recevrez aucune proposition.",
    color:"#F0B429",
  },
  {
    cible:"revenus",
    icon:"✍️",
    title:"Onglet Revenus — vos deux mandats",
    desc:"Deux autorisations à signer une seule fois : le mandat de facturation (ALANE établit vos factures en votre nom) et le mandat d'encaissement (ALANE encaisse le client et vous reverse).",
    // « … donc aucun versement ne peut partir » était FAUX : rien dans le
    // chemin du virement ne lit ces mandats, l'argent part quand même. Ce qui
    // change réellement, c'est le document : `api/invoice.js` n'attribue de
    // numéro de facture que si `mandat_facturation_at` est renseigné ; sinon
    // il émet une attestation sans numéro, qui ne vaut pas facture pour la
    // comptabilité du prestataire. Annoncer une conséquence qui ne se produit
    // pas décrédibilise toutes les autres.
    consequence:"Sans ces deux signatures, ALANE ne peut pas émettre de facture numérotée à votre nom : vous ne recevez qu'une attestation, qui ne vaut pas facture pour votre comptabilité.",
    color:"#10D98F",
  },
  {
    cible:"profil",
    icon:"👤",
    title:"Profil › Mon profil — votre tarif et vos créneaux",
    desc:"Votre tarif horaire, vos métiers, votre rayon d'intervention et vos disponibilités. Vous les fixez librement et vous pouvez les modifier à tout moment.",
    consequence:"Ce sont ces critères qui déterminent les prestations qui vous sont proposées : un rayon trop court ou des créneaux trop étroits réduisent ce que vous recevez.",
    color:"#4FC3F7",
  },
  {
    cible:"prestations",
    icon:"🔔",
    title:"Onglet Prestations — vos propositions",
    desc:"Les prestations qui vous sont proposées arrivent ici, et une notification vous prévient sur votre téléphone. L'Accueil vous signale aussi celles qui attendent votre réponse. Vous acceptez ou vous refusez, sans avoir à vous justifier.",
    // Trois délais, pas deux. Celui des prestations urgentes — 20 minutes —
    // manquait : un prestataire persuadé d'avoir une heure la perdait sans
    // comprendre. Les valeurs viennent de la réservation (src/App.jsx) :
    // urgent 20 min, jour même 60 min, sinon 240 min.
    consequence:"Vous avez 20 minutes pour répondre à une prestation urgente, 1 heure pour une prestation du jour, 4 heures pour les autres. Passé ce délai, elle est proposée à quelqu'un d'autre.",
    color:"#F06292",
  },
];

// La barre d'onglets telle qu'elle apparaît vraiment, avec l'onglet visé mis en
// avant. Reproduire la barre plutôt que la désigner par une flèche évite de
// mesurer la position d'un élément qui défile horizontalement — une flèche
// posée au mauvais endroit désigne pire que rien.
function BarreOngletsGuide({ cible, couleur }) {
  const onglet = CIBLES_GUIDE[cible]?.[0] || null;
  return (
    <div style={{ display:"flex", background:"#162547", borderRadius:12, padding:4, gap:2, overflow:"hidden" }}>
      {ONGLETS_PRESTA_GUIDE.map(t => {
        const vise = t.id === onglet;
        return (
          <div key={t.id} style={{
            flex:"1 0 auto", padding:"8px 4px", borderRadius:9, textAlign:"center",
            fontSize:10, fontWeight:vise?800:500, fontFamily:"inherit",
            background: vise ? couleur : "transparent",
            color: vise ? "#0A1628" : (cible ? "rgba(255,255,255,0.35)" : "rgba(255,255,255,0.7)"),
            boxShadow: vise ? `0 0 0 3px ${couleur}44` : "none",
            transition:"all 0.25s",
          }}>{t.l}</div>
        );
      })}
    </div>
  );
}

export function PrestaTour({ onDone, onOuvrirOnglet }) {
  const [step, setStep] = useState(0);
  const s = PRESTA_TOUR_STEPS[step];
  const isLast = step === PRESTA_TOUR_STEPS.length - 1;
  return (
    <div style={{ position:"fixed", inset:0, zIndex:9999, background:"rgba(5,14,32,0.92)", display:"flex", flexDirection:"column", alignItems:"safe center", justifyContent:"safe center", padding:"24px 22px", overflowY:"auto" }}>
      <div style={{ width:"100%", maxWidth:380, background:"#0D1B3E", borderRadius:24, overflow:"hidden", boxShadow:"0 24px 80px rgba(0,0,0,0.7)" }}>
        <div style={{ display:"flex", gap:6, justifyContent:"center", padding:"18px 0 0" }}>
          {PRESTA_TOUR_STEPS.map((_,i) => (
            <div key={i} style={{ width:i===step?22:7, height:7, borderRadius:4, background:i===step?s.color:"rgba(255,255,255,0.3)", transition:"all 0.3s" }} />
          ))}
        </div>

        <div style={{ padding:"20px 22px 0" }}>
          <BarreOngletsGuide cible={s.cible} couleur={s.color} />
        </div>

        <div style={{ textAlign:"center", padding:"18px 22px 0" }}>
          <div style={{ width:64, height:64, borderRadius:"50%", background:s.color+"20", border:`2px solid ${s.color}44`, display:"flex", alignItems:"center", justifyContent:"center", fontSize:30, margin:"0 auto 14px" }}>{s.icon}</div>
          <h2 style={{ color:"#fff", fontSize:18, fontWeight:800, margin:"0 0 10px", fontFamily:font.display, lineHeight:1.25 }}>{s.title}</h2>
          <p style={{ color:"rgba(255,255,255,0.7)", fontSize:13.5, lineHeight:1.65, margin:0 }}>{s.desc}</p>
          {s.consequence && (
            <p style={{ marginTop:12, padding:"10px 12px", borderRadius:10, background:`${s.color}12`, border:`1px solid ${s.color}33`, color:"rgba(255,255,255,0.75)", fontSize:12, lineHeight:1.6, textAlign:"left" }}>
              <strong style={{ color:s.color }}>À savoir&nbsp;:</strong> {s.consequence}
            </p>
          )}
        </div>

        <div style={{ padding:"20px 22px 22px", display:"flex", gap:10 }}>
          {step > 0 && (
            <button onClick={()=>setStep(v=>v-1)} style={{ flex:1, padding:"13px", border:"1px solid rgba(255,255,255,0.15)", borderRadius:14, background:"transparent", color:"rgba(255,255,255,0.7)", fontSize:14, cursor:"pointer", fontFamily:"inherit", fontWeight:600 }}>← Retour</button>
          )}
          <button onClick={()=>{ if(isLast) onDone(); else setStep(v=>v+1); }} style={{ flex:2, padding:"13px", border:"none", borderRadius:14, background:s.color, color:"#0A1628", fontSize:14, fontWeight:800, cursor:"pointer", fontFamily:"inherit" }}>
            {isLast ? "J'ai compris 🚀" : "Suivant →"}
          </button>
        </div>

        {s.cible && (
          <button onClick={()=>{ onOuvrirOnglet?.(s.cible); onDone(); }}
            style={{ display:"block", width:"100%", padding:"0 0 14px", background:"none", border:"none", color:s.color, fontSize:12.5, fontWeight:700, cursor:"pointer", fontFamily:"inherit" }}>
            Ouvrir {s.cible === "docs" ? "mes documents" : `l’onglet ${ONGLETS_PRESTA_GUIDE.find(t=>t.id===CIBLES_GUIDE[s.cible]?.[0])?.l}`} maintenant →
          </button>
        )}
        {!isLast && (
          <button onClick={onDone} style={{ display:"block", width:"100%", padding:"0 0 18px", background:"none", border:"none", color:"rgba(255,255,255,0.6)", fontSize:12, cursor:"pointer", fontFamily:"inherit" }}>Passer le guide</button>
        )}
      </div>
    </div>
  );
}

export function PrestaClientsTab() {
  const [clients, setClients] = useState([]);
  const [erreurClients, setErreurClients] = useState(false);
  const [blocked, setBlocked] = useState([]);
  const [loading, setLoading] = useState(true);

  useEffect(()=>{
    let blockedList = []; try { blockedList = JSON.parse(localStorage.getItem("alane_blocked_clients")||"[]"); } catch { /* ignore */ }
    setBlocked(blockedList);
    supabase.auth.getUser().then(async ({data})=>{
      const uid = data?.user?.id; if(!uid){ setLoading(false); return; }
      // `closed` figure dans la liste : c'est l'état d'une prestation dont le
      // litige s'est dénoué par un remboursement. Le travail a bien eu lieu et
      // le client existe bien — l'exclure le faisait disparaître du carnet
      // d'adresses, alors que c'est précisément le client qu'on veut retrouver
      // avant d'en accepter une seconde prestation.
      const {data:prestations, error} = await supabase.from("missions").select("client_id,date,sector,metier,montant_total,status").eq("prestataire_id",uid).in("status",["completed","assigned","closed"]).order("date",{ascending:false});
      // Un échec affichait « Aucun client pour le moment » (relecture du 13/10/2026).
      if(error){ console.error("[clients] prestations illisibles :", error.message); setErreurClients(true); setLoading(false); return; }
      if(!prestations){ setLoading(false); return; }
      const seen = new Map();
      for(const m of prestations){
        // Client dont le compte a été supprimé : la prestation reste (factures,
        // virements), mais plus personne à recontacter.
        if(!m.client_id) continue;
        if(!seen.has(m.client_id)) seen.set(m.client_id, { clientId:m.client_id, lastDate:m.date, sector:m.sector, metier:m.metier, missionCount:0, total:0 });
        const c = seen.get(m.client_id);
        c.missionCount++;
        c.total += Number(m.montant_total||0);
      }
      const ids = [...seen.keys()];
      if(ids.length){
        const {data:profiles} = await supabase.from("profiles").select("id,prenom,nom").in("id",ids);
        for(const p of (profiles||[])){
          const c = seen.get(p.id);
          if(c) c.name = `${p.prenom||""} ${p.nom||""}`.trim() || "Client";
        }
      }
      setClients([...seen.values()]);
      setLoading(false);
    });
  },[]);

  const toggleBlock = (clientId) => {
    setBlocked(prev=>{
      const next = prev.includes(clientId) ? prev.filter(id=>id!==clientId) : [...prev, clientId];
      try { localStorage.setItem("alane_blocked_clients", JSON.stringify(next)); } catch { /* ignore */ }
      return next;
    });
  };

  if(loading) return <div style={{ textAlign:"center", padding:30, color:C.textSub }}>Chargement…</div>;

  return (
    <div>
      <div style={{ background:`${C.violet}12`, border:`1px solid ${C.violet}30`, borderRadius:r, padding:"12px 14px", marginBottom:16, fontSize:12, color:C.textSub, lineHeight:1.6 }}>
        👥 Historique de vos clients. Bloquez un client pour ne plus recevoir ses prestations.
      </div>
      {erreurClients ? (
        <div style={{ background:"rgba(242,94,94,0.12)", border:"1px solid rgba(242,94,94,0.4)", borderRadius:12, padding:"12px 14px", fontSize:12, color:"#F25E5E", lineHeight:1.5 }}>
          Vos clients n'ont pas pu être chargés. Rechargez la page.
        </div>
      ) : clients.length === 0 ? (
        <div style={{ textAlign:"center", padding:"28px 16px", color:C.textSub, fontSize:13 }}>
          <div style={{ fontSize:36, marginBottom:10 }}>👥</div>
          Aucun client pour le moment
        </div>
      ) : clients.map(c=>{
        const isBlocked = blocked.includes(c.clientId);
        const sector = SECTORS.find(s=>s.id===c.sector);
        return (
          <div key={c.clientId} style={{ background:"#0D1B3E", border:`1.5px solid ${isBlocked?"rgba(242,94,94,0.4)":C.border}`, borderRadius:14, padding:"13px 14px", marginBottom:10, display:"flex", gap:12, alignItems:"center" }}>
            <div style={{ width:42, height:42, borderRadius:12, background:isBlocked?"rgba(242,94,94,0.15)":`${C.violet}20`, display:"flex", alignItems:"center", justifyContent:"center", fontSize:20, flexShrink:0 }}>
              {isBlocked?"🚫":"🏢"}
            </div>
            <div style={{ flex:1 }}>
              <div style={{ fontWeight:700, color:isBlocked?C.accent:C.text, fontSize:14 }}>{c.name||"Client"}</div>
              <div style={{ color:C.textSub, fontSize:11, marginTop:2 }}>
                {c.missionCount} prestation{c.missionCount>1?"s":""} · {sector?.label||c.sector||""}
                {c.total>0 && ` · ${formatMontant(c.total)}`}
              </div>
              {c.lastDate && <div style={{ color:C.textMuted, fontSize:10, marginTop:1 }}>Dernière prestation : {c.lastDate}</div>}
            </div>
            <button onClick={()=>toggleBlock(c.clientId)} style={{ padding:"7px 11px", borderRadius:9, border:`1px solid ${isBlocked?"rgba(242,94,94,0.5)":C.border}`, background:isBlocked?"rgba(242,94,94,0.12)":"rgba(255,255,255,0.05)", color:isBlocked?C.accent:C.textSub, fontSize:11, fontWeight:700, cursor:"pointer", fontFamily:"inherit", flexShrink:0 }}>
              {isBlocked?"Débloquer":"Bloquer"}
            </button>
          </div>
        );
      })}
    </div>
  );
}


// Sélecteur à deux ou trois positions, pour les sous-parties d'une vue
// (Prestations : en cours / terminées / clients ; Profil : profil / documents).
function SelecteurVue({ valeur, onChange, options }) {
  return (
    <div role="tablist" style={{ display:"flex", background:"#162547", borderRadius:12, padding:4, marginBottom:18 }}>
      {options.map(o => {
        const actif = valeur === o.id;
        return (
          <button key={o.id} role="tab" aria-selected={actif} onClick={()=>onChange(o.id)} style={{ flex:1, padding:"9px 4px", border:"none", borderRadius:10, cursor:"pointer", background:actif?C.white:"transparent", color:actif?C.navy:C.gray, fontWeight:actif?700:500, fontSize:12, fontFamily:"inherit", boxShadow:actif?"0 2px 8px rgba(0,0,0,0.1)":"none" }}>{o.l}</button>
        );
      })}
    </div>
  );
}

const fmtJourCourt = (iso) => {
  const d = new Date(`${String(iso).slice(0, 10)}T12:00:00`);
  return Number.isNaN(d.getTime()) ? String(iso || "") : d.toLocaleDateString("fr-FR", { weekday:"long", day:"numeric", month:"long" });
};

// Résumé de l'accueil : ce qui attend une action, en une carte par sujet. Le
// détail et les boutons d'action restent dans « Prestations » ; l'accueil ne
// fait qu'y conduire (12/10/2026 — il affichait auparavant la même liste).
//
// Il ne lit rien lui-même : il reçoit ce qu'a lu la liste des prestations
// (`resume`), qui se rafraîchit toutes les 30 s et en temps réel. Sa propre
// lecture de `my_missions` doublait celle de la liste — l'action expire les
// demandes échues et prévient le client, qui l'était deux fois — et ne se
// rafraîchissait jamais (relecture du 13/10/2026).
function ResumeDuJour({ onNavigate, actif, nbLitiges, resume }) {
  const carte = (couleur, icone, titre, sous, action) => (
    <div onClick={()=>onNavigate("p_missions")} role="button" style={{ background:`${couleur}14`, border:`1px solid ${couleur}55`, borderRadius:14, padding:"13px 14px", marginBottom:12, display:"flex", alignItems:"center", gap:12, cursor:"pointer" }}>
      <span style={{ fontSize:22 }}>{icone}</span>
      <div style={{ flex:1, minWidth:0 }}>
        <div style={{ fontWeight:800, color:C.text, fontSize:13 }}>{titre}</div>
        {sous && <div style={{ color:C.textSub, fontSize:11.5, marginTop:2 }}>{sous}</div>}
      </div>
      <span style={{ color:couleur, fontSize:12, fontWeight:700, flexShrink:0 }}>{action} ›</span>
    </div>
  );
  const pl = (n, mot) => `${n} ${mot}${n > 1 ? "s" : ""}`;
  const { prochaine, nb } = prochainePrestation(resume?.assigned);
  const p = prochaine?.m;
  const quand = p && (prochaine.enCours
    ? `En cours jusqu'au ${fmtJourCourt(p.date_fin)}`
    : `${fmtJourCourt(p.date_debut || p.date)}${p.heure_debut ? ` à ${String(p.heure_debut).slice(0,5)}` : ""}`);
  const rien = resume && !resume.erreur && !resume.demandes && !resume.ouvertes && !resume.remplacements && !p;

  return <>
    {nbLitiges > 0 && carte("#F2A65E", "⚠️", `${pl(nbLitiges, "litige")} en cours`, "Une réponse est attendue de votre part.", "Voir")}
    {actif && resume?.erreur && (
      <div style={{ background:"rgba(242,94,94,0.12)", border:"1px solid rgba(242,94,94,0.4)", borderRadius:12, padding:"11px 14px", marginBottom:12, fontSize:12, color:"#F25E5E", lineHeight:1.5 }}>
        Le résumé de vos prestations n'a pas pu être chargé. Ouvrez l'onglet <strong>Prestations</strong> pour les voir.
      </div>
    )}
    {actif && resume && !resume.erreur && <>
      {resume.demandes > 0 && carte(C.accent, "🔔", `${pl(resume.demandes, "demande")} attend${resume.demandes>1?"ent":""} votre réponse`, "Le délai de réponse est limité : passé ce délai, elle est proposée à un autre prestataire.", "Répondre")}
      {resume.remplacements > 0 && carte(C.violet, "🤝", `${pl(resume.remplacements, "remplacement")} proposé${resume.remplacements>1?"s":""} par un confrère`, "Acceptez ou refusez dans l'onglet Prestations.", "Voir")}
      {resume.ouvertes > 0 && carte(C.success, "📢", `${pl(resume.ouvertes, "demande ouverte")} dans votre métier`, "Des clients attendent qu'un prestataire se propose.", "Voir")}
      {p && carte(C.success, "📅", prochaine.enCours ? "Prestation en cours" : "Prochaine prestation",
        `${quand} · ${p.titre || p.metier || "Prestation"}${p.ville ? ` · ${p.ville}` : ""}${nb > 1 ? ` (+${nb - 1} autre${nb > 2 ? "s" : ""})` : ""}`,
        "Voir")}
      {rien && (
        <div style={{ background:"rgba(255,255,255,0.04)", border:`1px solid ${C.border}`, borderRadius:14, padding:"13px 14px", marginBottom:12, fontSize:12, color:C.textSub, lineHeight:1.6 }}>
          📭 Aucune prestation à venir pour l'instant. Les nouvelles demandes arrivent dans l'onglet <strong>Prestations</strong>, et une notification vous prévient.
        </div>
      )}
    </>}
  </>;
}

export function PrestaDashboard({ onNavigate, activeScreen, docsRefreshKey=0, notifCount=0, ongletInitial=null, planning=null }) {
  // Opposition à une proposition de résolution (CGPS art. 17.1). Même geste
  // que côté client, même endpoint : c'est le serveur qui vérifie que
  // l'appelant est bien partie au litige.
  const opposerResolution = async (missionId) => {
    try {
      const { data:sd } = await supabase.auth.getSession();
      const res = await fetch("/api/missions", {
        method:"POST",
        headers:{ "Content-Type":"application/json", "Authorization":`Bearer ${sd?.session?.access_token}` },
        body: JSON.stringify({ action:"opposer_resolution", mission_id: missionId }),
      });
      const j = await res.json();
      if (j.success) {
        const at = new Date().toISOString();
        setHistoryMissions(ms => ms.map(m => m.id === missionId ? { ...m, resolution_opposition_at: at } : m));
        showToast("Opposition enregistrée — les fonds restent bloqués.", "success");
      } else {
        showToast(j.error || "Votre opposition n'a pas pu être enregistrée.");
      }
    } catch (e) {
      console.error("[opposer_resolution] échec :", e.message);
      showToast("Erreur réseau — votre opposition n'a pas été enregistrée, réessayez.");
    }
  };

  // Accepter, et pas seulement s'opposer. Même chemin serveur : l'acceptation
  // engage le déblocage des fonds, elle ne s'écrit pas depuis le navigateur.
  const accepterResolution = async (missionId) => {
    try {
      const { data:sd } = await supabase.auth.getSession();
      const res = await fetch("/api/missions", {
        method:"POST",
        headers:{ "Content-Type":"application/json", "Authorization":`Bearer ${sd?.session?.access_token}` },
        body: JSON.stringify({ action:"accepter_resolution", mission_id: missionId }),
      });
      const j = await res.json();
      if (j.success) {
        const at = new Date().toISOString();
        setHistoryMissions(ms => ms.map(m => m.id === missionId ? { ...m, resolution_acceptation_prestataire_at: at } : m));
        showToast(j.accord
          ? "Accord trouvé — le litige sera dénoué dans les prochaines heures."
          : "Acceptation enregistrée. Elle sera exécutée dès que l'autre partie aura accepté.", "success");
      } else {
        showToast(j.error || "Votre acceptation n'a pas pu être enregistrée.");
      }
    } catch (e) {
      console.error("[accepter_resolution] échec :", e.message);
      showToast("Erreur réseau — votre acceptation n'a pas été enregistrée, réessayez.");
    }
  };

  // `ongletInitial` : ouvrir le tableau de bord DIRECTEMENT sur un onglet.
  //
  // Le tutoriel disait quelles pièces déposer sans dire où, et son bouton ne
  // pouvait que déposer le prestataire sur l'onglet « Prestations », à charge
  // pour lui de trouver « Docs ». Montrer l'endroit vaut mieux que le décrire.
  // La valeur n'est retenue que si elle correspond à un onglet réel.
  //
  // Depuis le 12/10/2026, chaque bouton de la barre du bas ouvre SA vue :
  // Accueil, Prestations, Revenus et Profil affichaient le même écran, avec une
  // seconde barre d'onglets (Prestations · Profil · Docs · Revenus · Historique
  // · Clients) qui répétait la première. « Accueil » et « Prestations » étaient
  // identiques au titre près (constat d'Alexandre). Il ne reste qu'une barre ;
  // les sous-parties d'une vue se choisissent par un sélecteur à deux ou trois
  // positions.
  const vue = VUE_PAR_ECRAN[activeScreen] || "accueil";
  const [sousPrestations,setSousPrestations]=useState(ongletInitial === "terminees" ? "terminees" : "en_cours");
  // Ce que la liste des prestations a lu : le résumé de l'accueil en vit.
  const [resume,setResume]=useState(null);
  const [erreurTableau,setErreurTableau]=useState(false);
  const [sousProfil,setSousProfil]=useState(ongletInitial === "docs" ? "docs" : "profil");
  // L'IBAN du prestataire. Le bandeau d'alerte plus bas était branché sur un
  // état que PERSONNE ne mettait jamais à vrai : il ne s'est donc jamais
  // affiché. La donnée était pourtant chargée juste à côté.
  const [userRib,setUserRib]=useState(null);
  const [ribCharge,setRibCharge]=useState(false);
  const [spotsLeft,setSpotsLeft]=useState(null);
  const [planActuel,setPlanActuel]=useState("free");
  const [planLoaded,setPlanLoaded]=useState(false);
  const [userName,setUserName]=useState("");
  const [userStatus,setUserStatus]=useState(null);
  const [missionsEnabled,setMissionsEnabled]=useState(false);
  const [dispoRapide,setDispoRapide]=useState(true);
  const [showTour,setShowTour]=useState(false);
  const [statsData,setStatsData]=useState({prestations:0,revenuMois:0,note:null,taux:null});
  const [completedMissions,setCompletedMissions]=useState([]);
  const [historyMissions,setHistoryMissions]=useState([]);
  // Les litiges en cours : un dossier ouvert, pas de l'histoire.
  const [litiges,setLitiges]=useState([]);
  // Sommes dues à ALANE (CGPS art. 8B.3). La notification envoyée au prestataire
  // lors d'une retenue lui annonce que « le détail figure dans votre espace » :
  // sans cet écran, la promesse était vide et la retenue restait inexpliquée.
  const [creances,setCreances]=useState([]);
  // Mandat de facturation : sans lui, ALANE ne peut pas établir de facture au
  // nom du prestataire (art. 289 I-2 du CGI). Le document reste alors une simple
  // attestation, sans numéro — donc inutilisable pour sa comptabilité.
  const [mandatFacturation,setMandatFacturation]=useState(null); // null = inconnu
  const [mandatEnCours,setMandatEnCours]=useState(false);
  // Mandat d'encaissement — distinct des CGPS et du mandat de facturation. Il
  // autorise ALANE à encaisser le prix au nom du prestataire ; c'est la pièce
  // sur laquelle repose la qualification de l'activité.
  const [mandatEncaissement,setMandatEncaissement]=useState(null);
  const [encaissementEnCours,setEncaissementEnCours]=useState(false);

  const accepterMandatEncaissement = async () => {
    setEncaissementEnCours(true);
    try {
      const { data: sd } = await supabase.auth.getSession();
      const jwt = sd?.session?.access_token;
      if (!jwt) { showToast("Session expirée — reconnectez-vous"); setEncaissementEnCours(false); return; }
      const r = await fetch("/api/missions", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Authorization": `Bearer ${jwt}` },
        body: JSON.stringify({ action: "accepter_mandat_encaissement" }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || !d.success) { showToast(d.error || `Erreur ${r.status}`); setEncaissementEnCours(false); return; }
      setMandatEncaissement(new Date().toISOString());
      showToast("Mandat d'encaissement accepté.");
    } catch (e) { showToast(e?.message || "Erreur réseau"); }
    setEncaissementEnCours(false);
  };

  // Export comptable. Un auto-entrepreneur déclare son chiffre d'affaires chaque
  // trimestre et le récapitule chaque année : il lui fallait jusqu'ici rouvrir
  // ses prestations une par une. L'article 242 bis du CGI imposera de toute façon
  // un récapitulatif annuel — autant produire un fichier qui serve aux deux.
  //
  // Les montants sont ceux RÉELLEMENT versés (`payout_amount` quand il existe),
  // jamais un recalcul : c'est sur ce chiffre que se déclare le revenu, et un
  // écart d'un euro entre l'export et la banque coûte une heure de vérification
  // à quelqu'un qui n'est pas comptable.
  const exporterComptabilite = () => {
    const annee = new Date().getFullYear();
    const lignes = completedMissions
      .filter(m => (m.date || "").startsWith(String(annee)))
      .sort((a, b) => (a.date || "").localeCompare(b.date || ""));

    if (!lignes.length) { showToast(`Aucune prestation terminée en ${annee}.`); return; }

    const champ = (v) => {
      const t = String(v ?? "");
      return /[";\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
    };
    const etats = ETATS_VERSEMENT;
    const entete = ["Date","Prestation","Ville","Heures","Tarif horaire","Montant net","Retenue","Versement","N° de facture"];
    const corps = lignes.map(m => [
      m.date || "",
      m.titre || m.metier || SECTORS.find(x => x.id === m.sector)?.label || "Prestation",
      m.ville || "",
      String(m.actual_hours ?? m.hours ?? ""),
      String(m.tarif_horaire ?? ""),
      Number(m.payout_amount ?? montantPrestataire(m)).toFixed(2),
      Number(m.payout_compensation || 0).toFixed(2),
      etats[m.payout_status] || "",
      m.invoice_number || "",
    ].map(champ).join(";"));

    const total = lignes.reduce((t, m) => t + Number(m.payout_amount ?? montantPrestataire(m)), 0);
    corps.push(["", "TOTAL " + annee, "", "", "", total.toFixed(2), "", "", ""].map(champ).join(";"));

    // Point-virgule et BOM : sans eux, Excel en français ouvre tout dans une
    // seule colonne et massacre les accents.
    const csv = "\uFEFF" + [entete.map(champ).join(";"), ...corps].join("\r\n");
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8;" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `alane-prestations-${annee}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    showToast(`${lignes.length} prestation${lignes.length>1?"s":""} exportée${lignes.length>1?"s":""}.`);
  };

  const accepterMandat = async () => {
    setMandatEnCours(true);
    try {
      const { data: sd } = await supabase.auth.getSession();
      const jwt = sd?.session?.access_token;
      if (!jwt) { showToast("Session expirée — reconnectez-vous"); setMandatEnCours(false); return; }
      const r = await fetch("/api/missions", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Authorization": `Bearer ${jwt}` },
        body: JSON.stringify({ action: "accepter_mandat_facturation" }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || !d.success) { showToast(d.error || `Erreur ${r.status}`); setMandatEnCours(false); return; }
      setMandatFacturation(new Date().toISOString());
      showToast("Mandat accepté — vos factures sont désormais établies à votre nom.");
    } catch (e) { showToast(e?.message || "Erreur réseau"); }
    setMandatEnCours(false);
  };
  const [missionsUsedMonth,setMissionsUsedMonth]=useState(0);
  // Limite mensuelle telle que le serveur l'applique réellement. Le front la
  // déduisait d'une constante où le plan gratuit annonce 8 prestations, alors que
  // `plan_limits` en accorde 2 hors offre de lancement : un prestataire pouvait lire
  // « 2/10 » en étant déjà bloqué. Seul /api/missions connaît la vraie valeur.
  const [limiteMensuelle,setLimiteMensuelle]=useState(null);
  const [ratedMissions, setRatedMissions] = useState(new Set());
  const [ratingTarget, setRatingTarget] = useState(null);
  const [streak, setStreak] = useState(0);
  const [recapCard, setRecapCard] = useState(null);
  const [ratingValue, setRatingValue] = useState(0);
  const [ratingComment, setRatingComment] = useState("");
  const [ratingLoading, setRatingLoading] = useState(false);
  const [profilPct,setProfilPct]=useState(0);
  const [_missingDocs,setMissingDocs]=useState([]);
  const [uploadedDocIds,setUploadedDocIds]=useState([]);
  // La liste des documents attendus dépend du prestataire : nationalité pour le
  // titre de séjour, métiers déclarés pour le justificatif de qualification.
  // L'onglet « Docs » affichait `DOCS_REQUIS` brut, donc la même liste pour
  // tout le monde — un agent de sécurité y lisait « Diplômes & certifications,
  // facultatif ».
  const [docsAttendus,setDocsAttendus]=useState(DOCS_REQUIS);
  const [verifiedDocIds,setVerifiedDocIds]=useState([]);
  const [launchPhaseActive,setLaunchPhaseActive]=useState(false);
  const [dashPhotoUrl,setDashPhotoUrl]=useState(null);
  useEffect(()=>{
    if(activeScreen==="p_dashboard") setSousProfil(ongletInitial === "docs" ? "docs" : "profil");
    if(activeScreen==="p_missions") setSousPrestations(ongletInitial === "terminees" ? "terminees" : "en_cours");
  },[activeScreen, ongletInitial]);
  useEffect(()=>{
    (async()=>{
      const { data: { session } } = await supabase.auth.getSession().catch(() => ({ data: {} }));
      const u = session?.user; if(!u) return;
      setDispoRapide(u.user_metadata?.dispo_immediat !== false);
      setUserName([u.user_metadata?.prenom,u.user_metadata?.nom].filter(Boolean).join(" ")||"Mon espace");
      // La photo déposée comme pièce — celle que les clients voient une fois
      // validée —, plus profiles.avatar_url (30/09/2026).
      maPhoto(u.id).then(ph => setDashPhotoUrl(ph.url));
      // L'IBAN vit dans profiles.rib, jamais dans user_metadata (24/09/2026) : le
      // bandeau « IBAN manquant » et la complétude du profil le lisaient encore
      // dans le jeton, où l'écran de profil l'efface — tout prestataire en règle
      // lisait « Ajoutez votre IBAN avant d'accepter une prestation » (étude
      // d'octobre 2026). Illisible : ni bandeau ni pourcentage faux.
      const m=u.user_metadata||{};
      const completude=(ribPresent)=>{
        const checks=[!!m.prenom,!!m.nom,!!m.telephone,ribPresent,!!(m.secteur||m.metiers_list?.length),!!(m.ae_siret||m.siret),!!m.bio,!!(m.adresse||m.rue),Object.values(m.dispon_jours_creneaux||{}).some(v=>v?.length>0),!!m.langues?.length];
        setProfilPct(Math.round(checks.filter(Boolean).length/checks.length*100));
      };
      supabase.from("profiles").select("mandat_facturation_at,mandat_encaissement_at,rib").eq("id", u.id).single()
        .then(({ data, error }) => {
          if (error) { console.error("[espace prestataire] profil illisible :", error.message); return; }
          setMandatFacturation(data?.mandat_facturation_at || null);
          setMandatEncaissement(data?.mandat_encaissement_at || null);
          setUserRib(data?.rib || null);
          setRibCharge(true);
          completude(!!data?.rib);
        });
      // Le guide des onglets vient APRÈS l'accueil (App.jsx), jamais par-dessus :
      // un nouveau prestataire voyait les deux fenêtres empilées (02/10/2026,
      // décision d'Alexandre). Accueil pas encore vu : le guide attend le signal
      // « alane:accueil-termine », envoyé quand l'accueil se referme.
      const tourKey=`alane_presta_tour_done_${u.id}`;
      let prestaTourDone, accueilVu;
      try { prestaTourDone = localStorage.getItem(tourKey); accueilVu = localStorage.getItem(`alane_onboarded_${u.id}`); }
      catch { /* stockage indisponible (navigation privée) : le guide s'affiche, comme avant */ }
      if(!prestaTourDone) {
        if(accueilVu) setShowTour(true);
        else window.addEventListener("alane:accueil-termine", () => setShowTour(true), { once:true });
      }
      const token = session?.access_token || "";
      const [prof,{data:mData,error:mErr},{data:rData},planJson]=await Promise.all([
        fetch("/api/get-profile",{method:"POST",headers:{"Content-Type":"application/json","Authorization":`Bearer ${token}`},body:JSON.stringify({})}).then(async r=>{
          if(r.status===404){await supabase.auth.signOut();return "__deleted__";}
          return r.ok?r.json():null;
        }).catch(()=>null),
        supabase.from("missions").select("id,client_id,montant_total,tarif_horaire,hours,actual_hours,date,date_debut,date_fin,heure_debut,sector,metier,titre,status,payout_status,payout_amount,payout_due_at,resolution_proposee,resolution_motif,resolution_montant,resolution_echeance_at,resolution_opposition_at,resolution_acceptation_client_at,resolution_acceptation_prestataire_at,resolution_executee_cause").eq("prestataire_id",u.id).in("status",["assigned","completed","closed","refused","cancelled","disputed"]),
        supabase.from("ratings").select("rating").eq("reviewee_provider_id",u.id),
        fetch("/api/missions",{method:"POST",headers:{"Content-Type":"application/json","Authorization":`Bearer ${token}`},body:JSON.stringify({action:"refresh_plan"})}).then(r=>r.json()).catch(()=>null),
      ]);
      if(prof==="__deleted__") return;
      if(prof) {
        setUserStatus(prof.status);
        setMissionsEnabled(prof.missions_enabled === true);
      }
      // Le plan affiché suit le serveur, qui ne retient plus que `profiles`. Il était
      // calculé comme le plus élevé des trois sources, user_metadata compris : le
      // prestataire lisait « Elite » — choisi à l'inscription, jamais payé — tout en
      // étant limité au quota gratuit.
      setPlanActuel(planJson?.plan || prof?.plan_abonnement || "free");
      if (planJson?.limite_mensuelle != null) setLimiteMensuelle(Number(planJson.limite_mensuelle));
      // Les jours comptés par le serveur, avec la règle de l'acceptation (23/12/2026).
      const joursServeur = planJson?.jours_utilises != null ? Number(planJson.jours_utilises) : null;
      setPlanLoaded(true);
      const getAmt = montantPrestataire;
      // L'échec était ignoré : chiffres à 0, historique, litiges et revenus vides,
      // sans un mot — la même faute que le Planning (relecture du 13/10/2026).
      if(mErr) console.error("[tableau de bord] prestations illisibles :", mErr.message);
      setErreurTableau(!!mErr);
      const allM=Array.isArray(mData)?mData:[];
      const done=allM.filter(m=>m.status==="completed");
      const refused=allM.filter(m=>m.status==="refused");
      const som=new Date(new Date().getFullYear(),new Date().getMonth(),1);
      const doneMois=done.filter(m=>m.date&&new Date(m.date)>=som);
      const revenuMois=doneMois.reduce((s,m)=>s+getAmt(m),0);
      const rList=(Array.isArray(rData)?rData:[]).map(r=>r.rating).filter(Boolean);
      const avgNote=rList.length?(rList.reduce((a,b)=>a+b,0)/rList.length):null;
      const totalR=done.length+refused.length;
      const taux=totalR>0?Math.round((done.length/totalR)*100):null;
      setStatsData({prestations:done.length,revenuMois:Math.round(revenuMois*100)/100,note:avgNote?avgNote.toFixed(1):null,taux:taux!==null?taux+"%":null});
      setCompletedMissions(done);
      // L'HISTORIQUE NE GARDE QUE CE QUI EST FINI
      //
      // `disputed` y figurait — c'était mieux que rien, un prestataire dont la
      // prestation était contestée ne la voyait nulle part. Mais un litige en
      // cours n'est pas de l'histoire : c'est un dossier ouvert qui attend une
      // réponse sous 48 h. Rangé dans l'historique, il se lit comme une affaire
      // classée, et le délai court pendant qu'on ne le regarde pas.
      //
      // Les litiges vivent donc dans l'onglet « Prestations », en tête. Ils
      // rejoignent l'historique une fois dénoués — c'est-à-dire quand leur
      // statut devient `completed`, `closed` ou `cancelled`.
      //
      // `closed` manquait aux deux listes : c'est pourtant l'état d'une
      // prestation dont le litige s'est dénoué par un remboursement, et celui
      // d'une prestation clôturée depuis le back-office. Elle disparaissait
      // alors de tous les écrans du prestataire.
      setHistoryMissions([...done, ...allM.filter(m => ["closed","cancelled","refused"].includes(m.status))].sort((a,b) => (b.date||"").localeCompare(a.date||"")));
      setLitiges(allM.filter(m => m.status === "disputed").sort((a,b) => (b.date||"").localeCompare(a.date||"")));

      // Lecture directe : la RLS n'autorise que ses propres créances.
      supabase.from("creances_prestataires")
        .select("id,montant_initial,montant_restant,motif,statut,notifiee_at,exigible_at,created_at")
        .in("statut", ["active","contestee"])
        .order("created_at", { ascending: false })
        .then(({ data, error }) => {
          // Une erreur silencieuse afficherait « aucune somme due » à quelqu'un
          // qui en doit une (règle 1.2).
          if (error) { console.error("[presta] créances illisibles :", error.message); return; }
          setCreances(Array.isArray(data) ? data : []);
        });

      // Streak: consecutive calendar days with ≥1 completed mission, backwards from yesterday
      const missionDays = new Set(done.map(m => m.date?.slice(0,10)).filter(Boolean));
      let s = 0;
      const ref = new Date(); ref.setDate(ref.getDate() - 1); // start from yesterday
      for (let i = 0; i < 365; i++) {
        const key = ref.toISOString().slice(0,10);
        if (missionDays.has(key)) { s++; ref.setDate(ref.getDate() - 1); }
        else break;
      }
      setStreak(s);

      // Recap card: show for newest completed mission not yet seen
      const seenKey = `alane_presta_recap_seen_${u.id}`;
      let seenIds; try { seenIds = new Set(JSON.parse(localStorage.getItem(seenKey)||"[]")); } catch(e) { seenIds = new Set(); }
      const unseen = done.filter(m => !seenIds.has(m.id)).sort((a,b) => (b.date||"") > (a.date||"") ? 1 : -1);
      if (unseen.length > 0) setRecapCard(unseen[0]);

      // Même raison que côté client : filtrer sur `reviewer_id` imposait de
      // laisser cette colonne lisible par tous.
      try {
        const rAvis = await fetch("/api/missions", {
          method: "POST",
          headers: { "Content-Type": "application/json", "Authorization": `Bearer ${token}` },
          body: JSON.stringify({ action: "mes_avis" }),
        });
        const jAvis = await rAvis.json();
        if (Array.isArray(jAvis.mission_ids)) setRatedMissions(new Set(jAvis.mission_ids));
        else console.error("[avis] liste illisible :", jAvis?.error);
      } catch (e) {
        console.error("[avis] relecture impossible :", e.message);
      }
      // En jours, comme le quota (CGPS 6B.2) : le serveur fait foi ; à défaut,
      // le même calcul ici. Il comptait des prestations — « 1/2 » pour une
      // série de dix jours (23/12/2026).
      const assignedNow = allM.filter(m=>m.status==="assigned").reduce((t,m)=>t+nombreDeJours(m),0);
      setMissionsUsedMonth(joursServeur != null ? joursServeur : doneMois.reduce((t,m)=>t+nombreDeJours(m),0) + assignedNow);
      const { data: docsArr } = await supabase.from("documents").select("type,verified").eq("prestataire_id", u.id);
      const uploaded = (Array.isArray(docsArr)?docsArr:[]).map(d=>d.type);
      // « Envoyé » et « validé par le backoffice » sont deux états distincts :
      // l'écran affichait « ✓ Validé » dès le dépôt, alors que le backoffice
      // affichait encore « En attente ».
      setVerifiedDocIds((Array.isArray(docsArr)?docsArr:[]).filter(d=>d.verified).map(d=>d.type));
      // La photo ne compte que déposée comme pièce : profiles.avatar_url, que
      // personne ne vérifie, n'est plus montrée aux clients (30/09/2026).

      // Réessayer les inserts en attente (docs uploadés sur iOS dont le fetch DB a été annulé)
      try {
        const pending = JSON.parse(localStorage.getItem(PENDING_DOCS_KEY)||'[]');
        const mine = pending.filter(e=>e.uid===u.id && !uploaded.includes(e.type));
        if (mine.length) {
          const done = [];
          for (const e of mine) {
            try { await enregistrerDocument(e.type); done.push(e.sp); uploaded.push(e.type); }
            catch (err) { console.error(`[documents] réessai de ${e.type} sans succès :`, err.message); }
          }
          if (done.length) {
            localStorage.setItem(PENDING_DOCS_KEY, JSON.stringify(pending.filter(e=>!done.includes(e.sp))));
          }
        }
      } catch { /* file d'attente illisible → on repart de la liste serveur ci-dessous */ }

      setUploadedDocIds(uploaded);
      // Même règle que dans l'inscription : le titre de séjour n'est réclamé
      // qu'aux ressortissants hors UE. Le lire depuis user_metadata évite un
      // aller-retour et suit la déclaration faite à l'inscription.
      const attendus = docsRequisPour(u?.user_metadata?.nationalite, metiersDeclares(u?.user_metadata));
      setDocsAttendus(attendus);
      const required = attendus.filter(d=>d.required).map(d=>d.id);
      setMissingDocs(required.filter(id=>!uploaded.includes(id)));
    })();
    // Les places se comptent sur l'ÉLIGIBILITÉ — les comptes dont l'accès aux
    // prestations est ouvert —, exactement comme la règle serveur. C'est la
    // question que se pose celui qui lit : reste-t-il de la place pour moi ?
    // Compter autre chose annoncerait des places qui n'existent pas, ou en
    // cacherait qui existent : c'est le défaut corrigé le 24/08/2026, et il se
    // reproduirait à chaque changement de règle si les deux comptes ne lisaient
    // pas la même chose.
    // Le serveur décide et compte : réglage ouvert ET places restantes. Compter
    // ici de son côté, c'est la divergence qui s'est produite trois fois.
    // Seule la réponse du serveur compte : une lecture directe de `launch_phase`,
    // arrivée après elle, la réécrivait — l'offre s'affichait avec « 0 place
    // restante sur 100 » (étude d'octobre 2026, constaté en recette).
    fetchOffreLancement().then(o => { setLaunchPhaseActive(o.ouverte); setSpotsLeft(o.restantes); });
  },[docsRefreshKey]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const refresh = async () => {
      if (document.visibilityState !== "visible") return;
      const { data: { session: sess2 } } = await supabase.auth.getSession().catch(() => ({ data: {} }));
      const u = sess2?.user; if (!u) return;
      const token = sess2?.access_token || "";
      const [profRes, planJson] = await Promise.all([
        supabase.from("profiles").select("status,missions_enabled,plan_abonnement").eq("id", u.id).single(),
        fetch("/api/missions",{method:"POST",headers:{"Content-Type":"application/json","Authorization":`Bearer ${token}`},body:JSON.stringify({action:"refresh_plan"})}).then(r=>r.json()).catch(()=>null),
      ]);
      if (profRes.data) {
        setUserStatus(profRes.data.status);
        setMissionsEnabled(profRes.data.missions_enabled === true);
      }
      setPlanActuel(planJson?.plan || profRes.data?.plan_abonnement || "free");
      if (planJson?.limite_mensuelle != null) setLimiteMensuelle(Number(planJson.limite_mensuelle));
      if (planJson?.jours_utilises != null) setMissionsUsedMonth(Number(planJson.jours_utilises));
    };
    document.addEventListener("visibilitychange", refresh);
    return () => document.removeEventListener("visibilitychange", refresh);
  }, []);

  const dismissTour = async () => {
    setShowTour(false);
    const {data} = await supabase.auth.getUser();
    const u = data?.user;
    if(u) { try { localStorage.setItem(`alane_presta_tour_done_${u.id}`,"1"); } catch { /* ignore */ } }
    // App.jsx attend ce signal pour poser, s'il y a lieu, la question de la
    // géolocalisation : jamais par-dessus le guide (03/10/2026).
    window.dispatchEvent(new Event("alane:guide-termine"));
  };

  const dismissRecap = async () => {
    if (!recapCard) return;
    const { data } = await supabase.auth.getUser();
    const uid = data?.user?.id; if (!uid) { setRecapCard(null); return; }
    const seenKey = `alane_presta_recap_seen_${uid}`;
    let seenIds; try { seenIds = new Set(JSON.parse(localStorage.getItem(seenKey)||"[]")); } catch(e) { seenIds = new Set(); }
    seenIds.add(recapCard.id);
    // Cap à 500 pour éviter un localStorage illimité — on garde les plus récents
    const seenArr = [...seenIds];
    const capped = seenArr.length > 500 ? seenArr.slice(seenArr.length - 500) : seenArr;
    try { localStorage.setItem(seenKey, JSON.stringify(capped)); } catch { /* ignore */ }
    setRecapCard(null);
  };

  const listeVisible = vue==="prestations" && sousPrestations==="en_cours";
  const alertesAcceptation = <>
          {ribCharge && !userRib && (
      <div style={{ background:"rgba(242,94,94,0.12)", border:"1px solid rgba(242,94,94,0.4)", borderRadius:12, padding:"12px 14px", marginBottom:14, fontSize:13, color:"#F25E5E", lineHeight:1.6 }}>
        🏦 <strong>IBAN / RIB manquant</strong><br/>Ajoutez votre IBAN dans vos réglages avant d'accepter une prestation.
      </div>
    )}
    {planLoaded && (() => {
      const plan = ABONNEMENTS_PRESTA.find(p=>p.id===planActuel)||ABONNEMENTS_PRESTA[0];
      // La constante ne sert que de repli le temps que le serveur réponde.
      const limitBrute = limiteMensuelle != null ? limiteMensuelle : plan.missions;
      const limit = limitBrute >= 999 ? null : limitBrute;
      if(!limit) return null;
      const pct = Math.min(100, Math.round((missionsUsedMonth/limit)*100));
      const remaining = Math.max(0, limit - missionsUsedMonth);
      return (
        <div style={{ background:"rgba(255,255,255,0.04)", border:`1px solid ${remaining===0?"#F25E5E44":C.border}`, borderRadius:12, padding:"10px 14px", marginBottom:14 }}>
          <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center", marginBottom:6 }}>
            <span style={{ fontSize:12, color:C.textSub }}>Jours de prestation ce mois</span>
            <span style={{ fontSize:12, fontWeight:700, color:remaining===0?"#F25E5E":C.text }}>{missionsUsedMonth}/{limit}</span>
          </div>
          <div style={{ height:5, borderRadius:99, background:"rgba(255,255,255,0.1)", overflow:"hidden" }}>
            <div style={{ width:`${pct}%`, height:"100%", borderRadius:99, background:remaining===0?"#F25E5E":C.violet, transition:"width .3s" }} />
          </div>
          {remaining===0 && <div style={{ marginTop:6, fontSize:11, color:"#F25E5E" }}>Limite atteinte — passez en {planActuel==="free"?"Premium":"Elite"} pour continuer</div>}
          {remaining>0 && remaining<=2 && <div style={{ marginTop:6, fontSize:11, color:C.accentGold }}>Plus que {remaining} jour{remaining>1?"s":""} de prestation disponible{remaining>1?"s":""} ce mois</div>}
        </div>
      );
    })()}
  </>;

  return (
    <div style={{ minHeight:"100%", background:`linear-gradient(180deg, #0A1628 0%, #0D1B3E 100%)`, paddingBottom:80 }}>
      {/* ── Recap Card ── */}
      {recapCard && (() => {
        const getAmt = montantPrestataire;
        const amt = getAmt(recapCard);
        const billedHours = recapCard.actual_hours ?? recapCard.hours;
        const sector = SECTORS.find(s => s.id === recapCard.sector);
        const dateLabel = recapCard.date
          ? (() => { try { return new Date(recapCard.date).toLocaleDateString("fr-FR",{day:"numeric",month:"long",year:"numeric"}); } catch(e) { return recapCard.date; } })()
          : "";
        return (
          <div style={{ position:"fixed", overflowY:"auto", inset:0, background:"rgba(0,0,0,0.55)", display:"flex", alignItems:"safe flex-end", justifyContent:"safe center", zIndex:9990, backdropFilter:"blur(3px)", WebkitBackdropFilter:"blur(3px)" }}>
            <div style={{ background:"linear-gradient(180deg,#0D1B3E,#091224)", borderRadius:"24px 24px 0 0", padding:"14px 20px 0", paddingBottom:"calc(96px + env(safe-area-inset-bottom, 16px))", width:"100%", maxWidth:480, border:`1px solid rgba(16,217,143,0.25)`, borderBottom:"none", textAlign:"center", maxHeight:"80vh", overflowY:"auto" }}>
              <div style={{ width:36, height:4, background:"rgba(255,255,255,0.15)", borderRadius:2, margin:"0 auto 14px" }} />
              <div style={{ display:"flex", alignItems:"center", justifyContent:"center", gap:12, marginBottom:10 }}>
                <div style={{ width:52, height:52, borderRadius:"50%", background:"linear-gradient(135deg,rgba(16,217,143,0.2),rgba(10,191,122,0.1))", border:"2px solid rgba(16,217,143,0.4)", display:"flex", alignItems:"center", justifyContent:"center", fontSize:24, flexShrink:0, boxShadow:"0 0 20px rgba(16,217,143,0.25)" }}>
                  {sector?.icon || "✅"}
                </div>
                <div style={{ textAlign:"left" }}>
                  <h2 style={{ color:"#10D98F", fontSize:18, fontWeight:900, margin:"0 0 2px", fontFamily:"inherit" }}>Prestation validée ! 🎉</h2>
                  <p style={{ color:C.textSub, fontSize:12, margin:0 }}>{recapCard.metier || sector?.label || "Prestation"} · {dateLabel}</p>
                </div>
              </div>
              <div style={{ display:"grid", gridTemplateColumns:"1fr 1fr", gap:10, marginBottom:12 }}>
                <div style={{ background:"rgba(16,217,143,0.08)", border:"1px solid rgba(16,217,143,0.2)", borderRadius:12, padding:"12px 10px" }}>
                  <div style={{ fontSize:20, fontWeight:900, color:"#10D98F" }}>{amt > 0 ? `${amt.toFixed(2).replace(".",",")} €` : "—"}</div>
                  <div style={{ fontSize:11, color:C.textSub, marginTop:3 }}>Montant gagné</div>
                </div>
                <div style={{ background:"rgba(162,155,254,0.08)", border:"1px solid rgba(162,155,254,0.2)", borderRadius:12, padding:"12px 10px" }}>
                  <div style={{ fontSize:20, fontWeight:900, color:C.violet }}>{billedHours ? `${billedHours}h` : "—"}</div>
                  <div style={{ fontSize:11, color:C.textSub, marginTop:3 }}>Durée réalisée</div>
                </div>
              </div>
              {streak >= 2 && (
                <div style={{ background:"rgba(240,180,41,0.1)", border:"1px solid rgba(240,180,41,0.3)", borderRadius:10, padding:"8px 12px", marginBottom:12, display:"flex", alignItems:"center", justifyContent:"center", gap:6 }}>
                  <span style={{ fontSize:16 }}>🔥</span>
                  <span style={{ color:C.accentGold, fontWeight:700, fontSize:12 }}>{streak} jours de suite — continuez comme ça !</span>
                </div>
              )}
              <button onClick={dismissRecap} style={{ width:"100%", padding:"13px", borderRadius:13, border:"none", background:"linear-gradient(135deg,#10D98F,#0ABF7A)", color:"#fff", fontWeight:800, fontSize:15, cursor:"pointer", fontFamily:"inherit" }}>
                Super ! 🚀
              </button>
            </div>
          </div>
        );
      })()}
      {ratingTarget && (
        <div style={{ position:"fixed", overflowY:"auto", inset:0, background:"rgba(0,0,0,0.7)", display:"flex", alignItems:"safe flex-end", justifyContent:"safe center", zIndex:500, backdropFilter:"blur(4px)", WebkitBackdropFilter:"blur(4px)" }}>
          <div style={{ background:"#0D1B3E", borderRadius:"22px 22px 0 0", padding:"28px 22px 40px", width:"100%", maxWidth:480, border:`1px solid ${C.border}`, borderBottom:"none" }}>
            <div style={{ width:40, height:4, background:C.border, borderRadius:2, margin:"0 auto 20px" }} />
            <h3 style={{ color:C.text, fontSize:17, fontWeight:800, margin:"0 0 4px", textAlign:"center" }}>⭐ Noter le client</h3>
            <p style={{ color:C.textMuted, fontSize:12, textAlign:"center", margin:"0 0 20px" }}>Prestation du {ratingTarget.date} — {ratingTarget.metier || ratingTarget.sector}</p>
            <div style={{ display:"flex", justifyContent:"center", gap:10, marginBottom:20 }}>
              {[1,2,3,4,5].map(s => (
                <button key={s} onClick={()=>setRatingValue(s)}
                  style={{ fontSize:32, background:"none", border:"none", cursor:"pointer", opacity: s <= ratingValue ? 1 : 0.25, transform: s <= ratingValue ? "scale(1.1)" : "scale(1)", transition:"all 0.15s" }}>
                  ⭐
                </button>
              ))}
            </div>
            <textarea
              value={ratingComment}
              onChange={e=>setRatingComment(e.target.value)}
              placeholder="Commentaire optionnel…"
              style={{ width:"100%", padding:"12px", borderRadius:12, border:`1px solid ${C.border}`, background:"#112240", color:C.text, fontSize:13, fontFamily:"inherit", resize:"none", height:80, boxSizing:"border-box", outline:"none", marginBottom:16 }}
            />
            <div style={{ display:"flex", gap:10 }}>
              <button onClick={()=>{ setRatingTarget(null); setRatingValue(0); setRatingComment(""); }}
                style={{ flex:1, padding:"12px", borderRadius:12, border:`1px solid ${C.border}`, background:"none", color:C.textSub, fontWeight:600, fontSize:14, cursor:"pointer", fontFamily:"inherit" }}>
                Annuler
              </button>
              <button
                disabled={ratingValue === 0 || ratingLoading}
                onClick={async()=>{
                  if(ratingValue === 0) return;
                  setRatingLoading(true);
                  const { data:{ session } } = await supabase.auth.getSession();
                  if(!session) { setRatingLoading(false); return; }
                  // Aucun contrôle n'existait de ce côté : l'écriture partait du
                  // navigateur, sans vérifier que le prestataire avait bien travaillé
                  // avec ce client ni qu'il n'avait pas déjà noté. Le serveur tranche.
                  const rN = await fetch("/api/missions", {
                    method: "POST",
                    headers: { "Content-Type": "application/json", "Authorization": `Bearer ${session.access_token || ""}` },
                    body: JSON.stringify({ action: "submit_rating", mission_id: ratingTarget.id, rating: ratingValue, comment: ratingComment.trim() || null }),
                  }).catch(() => null);
                  if (!rN || !rN.ok) {
                    const jN = rN ? await rN.json().catch(() => ({})) : {};
                    console.error("[avis] dépôt impossible :", jN.error || rN?.status);
                    showToast(jN.error || "Avis non enregistré — réessayez.", "error");
                    setRatingLoading(false);
                    return;
                  }
                  setRatedMissions(prev => new Set([...prev, ratingTarget.id]));
                  setRatingTarget(null);
                  setRatingValue(0);
                  setRatingComment("");
                  setRatingLoading(false);
                }}
                style={{ flex:2, padding:"12px", borderRadius:12, border:"none", background: ratingValue === 0 ? C.grayLight : `linear-gradient(135deg,${C.violet},${C.indigo})`, color: ratingValue === 0 ? C.textMuted : C.white, fontWeight:700, fontSize:14, cursor: ratingValue === 0 ? "not-allowed" : "pointer", fontFamily:"inherit" }}>
                {ratingLoading ? "Envoi…" : "Envoyer la note"}
              </button>
            </div>
          </div>
        </div>
      )}
      {showTour && <PrestaTour onDone={dismissTour} onOuvrirOnglet={(cible)=>{ const [ecran, onglet] = CIBLES_GUIDE[cible] || ["p_home"]; onNavigate(ecran, onglet ? { onglet } : undefined); if(ecran==="p_dashboard") setSousProfil(onglet==="docs"?"docs":"profil"); }} />}
      {/* Le planning porte son propre en-tête. */}
      {vue==="planning" ? planning : vue!=="accueil" ? (
        <div style={{ background:"linear-gradient(135deg, #0A1628, #162547)", padding:"44px 22px 20px", borderRadius:"0 0 26px 26px", display:"flex", alignItems:"center", gap:12 }}>
          <div style={{ flex:1 }}>
            <p style={{ color:"rgba(255,255,255,0.6)", fontSize:11, margin:0 }}>Espace prestataire</p>
            <h2 style={{ color:C.white, fontSize:20, fontWeight:800, margin:"2px 0 0" }}>{TITRE_VUE[vue]}</h2>
          </div>
          <button onClick={()=>onNavigate("notifications")} aria-label="Notifications" style={{ position:"relative", background:"rgba(255,255,255,0.1)", border:"none", borderRadius:12, width:42, height:42, display:"flex", alignItems:"center", justifyContent:"center", fontSize:20, cursor:"pointer", flexShrink:0 }}>
            🔔
            {notifCount > 0 && (
              <div style={{ position:"absolute", top:-4, right:-4, background:"#E74C3C", borderRadius:"50%", width:18, height:18, fontSize:10, fontWeight:900, color:"#fff", display:"flex", alignItems:"center", justifyContent:"center" }}>{notifCount > 9 ? "9+" : notifCount}</div>
            )}
          </button>
        </div>
      ) : (
      <div style={{ background:"linear-gradient(135deg, #0A1628, #162547)", padding:"48px 22px 28px", borderRadius:"0 0 26px 26px" }}>
        <div style={{ display:"flex", gap:14, alignItems:"center", marginBottom:18 }}>
          <div style={{ width:58, height:58, borderRadius:18, background:`${C.accent}44`, overflow:"hidden", display:"flex", alignItems:"center", justifyContent:"center", fontSize:28, border:"2px solid rgba(255,255,255,0.2)", flexShrink:0 }}>
      {dashPhotoUrl
        ? <img src={dashPhotoUrl} alt="Photo de profil" style={{ width:"100%", height:"100%", objectFit:"cover" }} />
        : "👨‍💼"}
    </div>
          <div style={{ flex:1 }}>
            <p style={{ color:"rgba(255,255,255,0.6)", fontSize:11, margin:0 }}>Espace prestataire</p>
            <h2 style={{ color:C.white, fontSize:18, fontWeight:800, margin:"2px 0 5px" }}>{userName||"Mon espace"}</h2>
            <div style={{ display:"flex", gap:6 }}>
              <div style={{ width:8, height:8, borderRadius:"50%", background:userStatus==="approved"?C.success:userStatus==="rejected"?C.accent:userStatus===null?"rgba(255,255,255,0.3)":C.accentGold }} />
              <span style={{ color:userStatus==="approved"?C.success:userStatus==="rejected"?C.accent:userStatus===null?"rgba(255,255,255,0.4)":C.accentGold, fontSize:11, fontWeight:700 }}>{userStatus==="approved"?"Compte validé":userStatus==="rejected"?"Compte refusé":userStatus===null?"…":"En attente de validation"}</span>
            </div>
          </div>
          <button onClick={()=>onNavigate("notifications")} style={{ position:"relative", background:"rgba(255,255,255,0.1)", border:"none", borderRadius:12, width:42, height:42, display:"flex", alignItems:"center", justifyContent:"center", fontSize:20, cursor:"pointer", flexShrink:0 }}>
            🔔
            {notifCount > 0 && (
              <div style={{ position:"absolute", top:-4, right:-4, background:"#E74C3C", borderRadius:"50%", width:18, height:18, fontSize:10, fontWeight:900, color:"#fff", display:"flex", alignItems:"center", justifyContent:"center" }}>{notifCount > 9 ? "9+" : notifCount}</div>
            )}
          </button>
        </div>
        <div style={{ display:"grid", gridTemplateColumns:"repeat(4,1fr)", gap:8 }}>
          {[
            {l:"Prestations",v:String(statsData.prestations||0),i:"✅"},
            // « 127.5€ » : le nombre brut de la base, point compris, collé au
            // sigle. Et « Streak » en anglais, seul mot non traduit de l'écran.
            {l:"Ce mois",v:statsData.revenuMois>0?formatMontant(Number(statsData.revenuMois)):"—",i:"💶"},
            {l:"Note",v:statsData.note?(String(statsData.note).replace(".", ",")+"★"):"—",i:"⭐"},
            {l:"Jours de suite",v:streak>0?`🔥${streak}j`:"—",i:"",highlight:streak>=3},
          ].map(s=>(
            <div key={s.l} style={{ background:s.highlight?"linear-gradient(135deg,rgba(240,180,41,0.2),rgba(240,120,41,0.12))":"rgba(255,255,255,0.1)", borderRadius:12, padding:"10px 6px", textAlign:"center", border:s.highlight?"1px solid rgba(240,180,41,0.4)":"none" }}>
              {s.i && <div style={{ fontSize:16 }}>{s.i}</div>}
              <div style={{ color:s.highlight?C.accentGold:C.white, fontWeight:800, fontSize:s.highlight?13:12 }}>{s.v}</div>
              <div style={{ color:"rgba(255,255,255,0.6)", fontSize:9 }}>{s.l}</div>
            </div>
          ))}
        </div>
        {/* Complétude du profil */}
        {profilPct < 100 && (
          <div onClick={()=>onNavigate("presta_profile_edit")} style={{ background:"rgba(255,255,255,0.07)", borderRadius:12, padding:"10px 14px", marginTop:10, cursor:"pointer" }}>
            <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center", marginBottom:6 }}>
              <span style={{ color:"rgba(255,255,255,0.7)", fontSize:11, fontWeight:600 }}>Complétude du profil</span>
              <span style={{ color:profilPct>=80?C.success:profilPct>=50?C.accentGold:C.accent, fontSize:11, fontWeight:800 }}>{profilPct}%</span>
            </div>
            <div style={{ height:4, borderRadius:2, background:"rgba(255,255,255,0.15)", overflow:"hidden" }}>
              <div style={{ height:"100%", width:`${profilPct}%`, borderRadius:2, background:profilPct>=80?C.success:profilPct>=50?C.accentGold:C.accent, transition:"width 0.6s" }} />
            </div>
            <p style={{ color:"rgba(255,255,255,0.6)", fontSize:10, margin:"4px 0 0" }}>Complétez votre profil pour être mis en avant →</p>
          </div>
        )}
        {/* Toggle disponibilité rapide */}
        <div style={{ display:"flex", alignItems:"center", justifyContent:"space-between", background:"rgba(255,255,255,0.07)", borderRadius:12, padding:"10px 14px", marginTop:10 }}>
          <div style={{ display:"flex", alignItems:"center", gap:8 }}>
            <div style={{ width:8, height:8, borderRadius:"50%", background:dispoRapide?C.success:"rgba(255,255,255,0.3)" }} />
            <span style={{ color:C.text, fontSize:12, fontWeight:600 }}>
              {dispoRapide ? "Disponible maintenant" : "Non disponible"}
            </span>
          </div>
          <button onClick={async ()=>{
              // Le résultat est lu : en cas d'échec, l'interrupteur affichait un
              // état que les clients ne voyaient pas (14/10/2026).
              const v=!dispoRapide; setDispoRapide(v);
              const { error } = await supabase.auth.updateUser({data:{dispo_immediat:v}});
              if (error) { console.error("[disponibilité] non enregistrée :", error.message); setDispoRapide(!v); showToast("Disponibilité non enregistrée, réessayez", "error"); }
            }}
            style={{ width:44, height:24, borderRadius:12, border:"none", cursor:"pointer", position:"relative",
              background:dispoRapide?C.success:"rgba(255,255,255,0.15)", transition:"background 0.2s" }}>
            <div style={{ position:"absolute", top:3, left:dispoRapide?21:3, width:18, height:18, borderRadius:"50%",
              background:C.white, transition:"left 0.2s" }} />
          </button>
        </div>
        {planLoaded && (() => {
          const plan = ABONNEMENTS_PRESTA.find(p=>p.id===planActuel)||ABONNEMENTS_PRESTA[0];
          return (
            <div onClick={()=>onNavigate("abonnement_presta")} style={{ marginTop:10, display:"flex", alignItems:"center", justifyContent:"space-between", background:"rgba(255,255,255,0.07)", borderRadius:12, padding:"8px 14px", cursor:"pointer" }}>
              <div style={{ display:"flex", alignItems:"center", gap:8 }}>
                <span style={{ fontSize:14 }}>{plan.icon}</span>
                <span style={{ color:plan.color, fontWeight:700, fontSize:12 }}>Plan {plan.label}</span>
                {plan.id==="free" && <span style={{ color:C.textMuted, fontSize:11 }}>· Upgrader →</span>}
              </div>
              <span style={{ color:C.textSub, fontSize:11 }}>Gérer ›</span>
            </div>
          );
        })()}
      </div>
      )}
      <div style={{ padding:"18px 18px 0" }}>
        {erreurTableau && vue!=="profil" && vue!=="planning" && (
          <div style={{ background:"rgba(242,94,94,0.12)", border:"1px solid rgba(242,94,94,0.4)", borderRadius:12, padding:"11px 14px", marginBottom:14, fontSize:12, color:"#F25E5E", lineHeight:1.5 }}>
            Vos prestations n'ont pas toutes pu être chargées : les chiffres, l'historique, les litiges et les revenus affichés peuvent être incomplets. Rechargez la page.
          </div>
        )}
        {vue==="accueil" && launchPhaseActive && <LaunchBadge context="presta" spotsLeft={spotsLeft} ouverte={launchPhaseActive} />}
        {vue==="prestations" && (
          <SelecteurVue valeur={sousPrestations} onChange={setSousPrestations} options={[{id:"en_cours",l:"En cours"},{id:"terminees",l:"Terminées"},{id:"clients",l:"Clients"}]} />
        )}
        {vue==="profil" && (
          <SelecteurVue valeur={sousProfil} onChange={setSousProfil} options={[{id:"profil",l:"Mon profil"},{id:"docs",l:"Documents"}]} />
        )}
        {vue==="prestations" && sousPrestations==="en_cours" && <>
          {/* ── Litiges en cours ─────────────────────────────────────────
              Ils étaient rangés dans l'historique. Un litige n'est pourtant
              pas de l'histoire : c'est un dossier ouvert, avec une réponse
              attendue sous 48 h et de l'argent gelé des deux côtés. Rangé
              parmi les affaires classées, il se lit comme réglé — et le délai
              court pendant qu'on ne le regarde pas.

              Ils passent donc en tête des prestations, avant même la liste
              des choses à faire, et rejoignent l'historique une fois dénoués. */}
          {litiges.map(m => {
            const secteurLitige = SECTORS.find(x => x.id === m.sector);
            return (
              <div key={m.id} style={{ background:"rgba(242,166,94,0.07)", border:"1px solid rgba(242,166,94,0.35)", borderRadius:16, padding:"14px", marginBottom:14 }}>
                <div style={{ display:"flex", gap:12, alignItems:"center" }}>
                  <div style={{ width:40, height:40, borderRadius:11, background:`${secteurLitige?.color||C.violet}22`, display:"flex", alignItems:"center", justifyContent:"center", fontSize:18, flexShrink:0 }}>{secteurLitige?.icon||"📋"}</div>
                  <div style={{ flex:1, minWidth:0 }}>
                    <div style={{ fontWeight:700, color:C.text, fontSize:13 }}>{m.titre||m.metier||secteurLitige?.label||"Prestation"}</div>
                    <div style={{ color:C.textSub, fontSize:11 }}>📅 {libellePeriode(m)}{m.heure_debut?` · ${m.heure_debut}`:""}{m.hours ? ` · ${m.hours}h` : ""}</div>
                  </div>
                  <span style={{ background:"rgba(242,166,94,0.2)", border:"1px solid rgba(242,166,94,0.45)", borderRadius:20, padding:"3px 9px", color:"#F2A65E", fontSize:10, fontWeight:800, flexShrink:0 }}>Litige en cours</span>
                </div>
                {!m.resolution_proposee && (
                  <div style={{ marginTop:10, fontSize:12, color:C.textSub, lineHeight:1.6 }}>
                    Le client a signalé un problème. ALANE examine le dossier et vous proposera une issue, à laquelle vous pourrez vous opposer. Le versement de cette prestation est suspendu jusque-là.
                  </div>
                )}
                {/* Proposition de résolution — le prestataire a exactement le
                    même droit d'opposition que le client (CGPS art. 17.1). */}
                <BlocPropositionResolution mission={m} role="prestataire" onOppose={() => opposerResolution(m.id)} onAccepte={() => accepterResolution(m.id)} />
              </div>
            );
          })}
          {/* Les avertissements à lire AVANT d'accepter : ils n'étaient plus
              qu'à l'accueil depuis le 12/10/2026, alors que c'est ici qu'on
              accepte (relecture du 13/10/2026). */}
          {alertesAcceptation}
          {!missionsEnabled && (
            <div style={{ background:"rgba(240,180,41,0.08)", border:`1px solid rgba(240,180,41,0.35)`, borderRadius:r, padding:"20px 16px", textAlign:"center" }}>
              <div style={{ fontSize:32, marginBottom:10 }}>⏳</div>
              <div style={{ fontWeight:800, color:C.accentGold, fontSize:14, marginBottom:8 }}>Accès aux prestations en attente</div>
              <p style={{ color:C.textSub, fontSize:13, margin:"0 0 12px", lineHeight:1.6 }}>
                L'équipe ALANE doit valider votre dossier avant de vous donner accès aux prestations.<br/>
                Assurez-vous d'avoir uploadé tous vos documents dans <strong>Profil › Documents</strong>.
              </p>
              <button onClick={()=>{ onNavigate("doc_upload"); }} style={{ background:"rgba(240,180,41,0.2)", border:`1px solid rgba(240,180,41,0.5)`, borderRadius:r, padding:"10px 18px", color:C.accentGold, fontSize:13, fontWeight:700, cursor:"pointer", fontFamily:"inherit" }}>
                📎 Compléter mon dossier
              </button>
            </div>
          )}
        </>}
        {/* UNE seule liste, montée tant que le tableau de bord l'est (Accueil,
            Prestations, Revenus, Profil), visible seulement dans
            Prestations › En cours. Elle porte la détection d'arrivée
            (pointage automatique) et alimente le résumé de l'accueil : une
            seule lecture de `my_missions`, rafraîchie toutes les 30 s et en
            temps réel. Deux instances (accueil + onglet) appelaient
            `my_missions` en double — et cette action expire les demandes
            échues en prévenant le client (relecture du 13/10/2026). */}
        {missionsEnabled && (
          <div style={{ display: listeVisible ? "block" : "none" }} aria-hidden={!listeVisible}>
            <PMissionsTab onNavigate={onNavigate} onResume={setResume} />
          </div>
        )}
        {vue==="accueil" && <>
          {/* L'accueil résume ce qui attend une action ; le détail vit dans
              « Prestations ». Avant le 12/10/2026, il affichait la même liste
              que l'onglet Prestations. */}
          <ResumeDuJour onNavigate={onNavigate} actif={missionsEnabled} nbLitiges={litiges.length} resume={resume} />
          <CarteVirements />
          {missionsEnabled && <CarteInviterClients onNavigate={onNavigate} />}
          <PrestaOnboardingChecklist onNavigate={onNavigate} />
          <AlerteTitresACompleter onNavigate={onNavigate} />
          {planLoaded && <UpgradeNudge onNavigate={onNavigate} plan={planActuel} />}
          {alertesAcceptation}
          {/* Bandeau « Prestations urgentes activées — vous êtes prioritaire »
              retiré le 17/08/2026 : aucune priorité de ce genre n'existe.
              `candidatsPourMission` classe par distance puis par charge du mois,
              et s'interdit délibérément de tenir compte de l'abonnement — un
              classement fondé sur autre chose que des critères objectifs
              donnerait prise au reproche d'un pouvoir de direction déguisé
              (CGPS art. 5.2). Annoncer une priorité qui n'existe pas la vendait
              deux fois : au prestataire, et contre la défense de la plateforme. */}
        </>}
        {vue==="profil" && sousProfil==="profil" && <PrestaProfilTab onNavigate={onNavigate} />}
        {vue==="prestations" && sousPrestations==="clients" && <PrestaClientsTab />}
        {vue==="profil" && sousProfil==="docs" && <>
          <div style={{ background:`${C.accentGold}15`, border:`1px solid ${C.accentGold}44`, borderRadius:12, padding:"11px 14px", marginBottom:14, fontSize:12 }}>⚠️ Certains documents doivent être renouvelés annuellement (attestation URSSAF, RC Pro).</div>
          <div onClick={()=>onNavigate("micro_entreprise")} style={{ background:"linear-gradient(135deg,#4F46E515,#0EA5E910)", border:"1px solid #4F46E540", borderRadius:r, padding:"13px 14px", marginBottom:14, cursor:"pointer", display:"flex", alignItems:"center", gap:10 }}>
            <span style={{ fontSize:22 }}>🚀</span>
            <div style={{ flex:1 }}>
              <div style={{ fontWeight:700, color:C.text, fontSize:13 }}>Pas encore auto-entrepreneur ?</div>
              <div style={{ color:C.textSub, fontSize:11, marginTop:2 }}>Créez-la sur le Guichet unique, ou faites-vous accompagner</div>
            </div>
            <span style={{ color:C.textMuted, fontSize:16 }}>›</span>
          </div>
          {docsAttendus.map((doc,i)=>(
            <DocRowItem key={i} doc={doc} isSent={uploadedDocIds.includes(doc.id)} isVerified={verifiedDocIds.includes(doc.id)} onUploaded={(newType)=>{
              setUploadedDocIds(prev => prev.includes(newType) ? prev : [...prev, newType]);
              // Un renvoi repasse le document en attente de vérification
              setVerifiedDocIds(prev => prev.filter(t => t !== newType));
            }} />
          ))}
          {uploadedDocIds.includes("diplomes") && !verifiedDocIds.includes("diplomes") && <ChampReferenceTitre />}
          <MesReferences />
        </>}
        {vue==="prestations" && sousPrestations==="terminees" && (()=>{
          // `disputed` n'apparaît plus ici : un litige en cours vit dans
          // l'onglet « Prestations ». `closed` est l'état d'une prestation
          // dont le litige s'est dénoué par un remboursement — pour le
          // prestataire, elle est terminée sans versement.
          const statusLabels = { completed:"Terminée", closed:"Clôturée", cancelled:"Annulée", refused:"Refusée" };
          const statusColors = { completed:C.success, closed:C.textSub, cancelled:"#F25E5E", refused:C.textMuted };
          const getAmtH = montantPrestataire;
          return historyMissions.length === 0 ? (
            <div style={{ background:"rgba(255,255,255,0.04)", border:`1px solid ${C.border}`, borderRadius:18, padding:"28px 16px", textAlign:"center" }}>
              <div style={{ fontSize:36, marginBottom:10 }}>📂</div>
              <div style={{ color:C.text, fontSize:13, fontWeight:600, marginBottom:6 }}>Aucune prestation dans l'historique</div>
              <div style={{ color:C.textMuted, fontSize:12, lineHeight:1.6 }}>Vos prestations passées (terminées, annulées, refusées) apparaîtront ici.</div>
            </div>
          ) : <>
            {/* Toutes les factures du mois en un seul document, à imprimer ou
                enregistrer en PDF — pour la déclaration de chiffre d'affaires. */}
            {historyMissions.some(m => m.status === "completed" || m.invoice_number) && (
              <BoutonFacturesDuMois
                getSession={async () => (await supabase.auth.getSession()).data?.session?.access_token}
                style={{ marginBottom:12 }}
              />
            )}
            {historyMissions.map(m => {
              const sector = SECTORS.find(s => s.id === m.sector);
              const amt = getAmtH(m);
              const statusColor = statusColors[m.status] || C.textMuted;
              const statusLabel = statusLabels[m.status] || m.status;
              return (
                <div key={m.id} style={{ background:"#0D1B3E", border:`1px solid ${C.border}`, borderRadius:14, padding:"13px 14px", marginBottom:10 }}>
                  <div style={{ display:"flex", gap:12, alignItems:"center" }}>
                    <div style={{ width:40, height:40, borderRadius:11, background:`${sector?.color||C.violet}22`, display:"flex", alignItems:"center", justifyContent:"center", fontSize:18, flexShrink:0 }}>{sector?.icon||"📋"}</div>
                    <div style={{ flex:1 }}>
                      <div style={{ fontWeight:700, color:C.text, fontSize:13 }}>{m.titre||m.metier||sector?.label||"Prestation"}</div>
                      <div style={{ color:C.textSub, fontSize:11 }}>📅 {libellePeriode(m)}{m.heure_debut?` · ${m.heure_debut}`:""}
                        {m.hours ? ` · ${m.hours}h` : ""}
                      </div>
                    </div>
                    <div style={{ textAlign:"right", flexShrink:0 }}>
                      {m.status === "completed" && amt > 0 && (
                        <div style={{ color:C.success, fontWeight:800, fontSize:14 }}>{amt.toFixed(2).replace(".",",")} €</div>
                      )}
                      <span style={{ background:`${statusColor}20`, border:`1px solid ${statusColor}44`, borderRadius:20, padding:"2px 8px", color:statusColor, fontSize:10, fontWeight:700 }}>{statusLabel}</span>
                    </div>
                  </div>
                  {/* `closed` a PLUSIEURS causes, et cette ligne n'en annonçait
                      qu'une : « Litige dénoué par un remboursement du client ».
                      Elle s'affichait donc sur des prestations qui n'ont jamais
                      connu de litige — clôturées par le traitement automatique
                      faute de prestataire, ou à la main depuis le back-office.
                      Constaté le 26/08/2026 sur une prestation du 30/07 dont
                      `resolution_executee_cause` et `payout_status` étaient nuls.

                      On ne dit désormais la cause QUE lorsqu'elle est établie. */}
                  {m.status === "closed" && (
                    <div style={{ marginTop:8, color:C.textSub, fontSize:11, lineHeight:1.5 }}>
                      {m.resolution_executee_cause || m.payout_status === "annule"
                        ? "⚖️ Litige dénoué par un remboursement du client — cette prestation ne donne pas lieu à versement."
                        : "Prestation clôturée — aucun versement n'est attendu. Écrivez à direction@alane.fr si vous pensez qu'une somme vous est due."}
                    </div>
                  )}

                  {m.status === "completed" && (() => {
                    // Le versement n'est plus immédiat : il part à la fermeture du
                    // délai de 48 h dont le client dispose pour signaler un problème
                    // (CGPS art. 17.1). Un prestataire qui ne voit rien arriver et
                    // qu'on n'a pas prévenu ouvre un ticket — puis en perd confiance.
                    if (m.payout_status === "transferred") {
                      return <div style={{ marginTop:8, color:C.success, fontSize:11, fontWeight:600 }}>💸 Versement envoyé sur votre IBAN</div>;
                    }
                    if (m.payout_status === "pending" || m.payout_status === "processing") {
                      const du = m.payout_due_at ? new Date(m.payout_due_at) : null;
                      const aVenir = du && du.getTime() > Date.now();
                      return (
                        <div style={{ marginTop:8, color:C.textSub, fontSize:11, lineHeight:1.5 }}>
                          ⏳ Versement {aVenir
                            ? `prévu le ${du.toLocaleDateString("fr-FR", { day:"numeric", month:"long" })}`
                            : "en cours"} — le client dispose de 48 h après la fin de la prestation pour signaler un problème.
                        </div>
                      );
                    }
                    if (m.payout_status === "failed") {
                      return <div style={{ marginTop:8, color:"#F25E5E", fontSize:11, fontWeight:600 }}>⚠️ Versement bloqué — écrivez à support@alane.fr</div>;
                    }
                    return null;
                  })()}
                  {(m.status === "completed" || m.invoice_number) && (
                    // La facture est celle du PRESTATAIRE au client : elle porte son
                    // nom, son SIRET et son numéro séquentiel, et c'est sur elle qu'il
                    // déclare son chiffre d'affaires. Le serveur l'autorisait déjà à
                    // l'ouvrir — il manquait seulement le bouton, et lui n'avait donc
                    // aucun moyen d'accéder à son propre document comptable.
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        // L'onglet s'ouvre DANS le clic — voir `ouvrirFacture`.
                        // Appelé après un `await`, Safari le bloquait en silence.
                        ouvrirFacture(m.id, {
                          getSession: async () => (await supabase.auth.getSession()).data?.session?.access_token,
                          apiFetch: (jwt) => fetch("/api/missions", {
                            method: "POST",
                            headers: { "Content-Type": "application/json", "Authorization": `Bearer ${jwt}` },
                            body: JSON.stringify({ action: "generate_invoice_token", mission_id: m.id }),
                          }).catch(() => null),
                        });
                      }}
                      style={{ width:"100%", marginTop:10, padding:"10px", borderRadius:10, border:`1px solid ${C.violet}55`, background:`${C.violet}15`, color:C.violet, fontWeight:700, fontSize:12, cursor:"pointer", fontFamily:"inherit" }}
                    >
                      📄 Ma facture
                    </button>
                  )}
                  {m.status === "completed" && !ratedMissions.has(m.id) && (
                    <button
                      onClick={(e) => { e.stopPropagation(); setRatingTarget(m); }}
                      style={{ width:"100%", marginTop:10, padding:"10px", borderRadius:10, border:`1px solid ${C.accentGold}44`, background:`${C.accentGold}12`, color:C.accentGold, fontWeight:700, fontSize:12, cursor:"pointer", fontFamily:"inherit" }}
                    >
                      ⭐ Noter le client
                    </button>
                  )}
                  {m.status === "completed" && ratedMissions.has(m.id) && (
                    <div style={{ marginTop:8, textAlign:"center", color:C.success, fontSize:11, fontWeight:600 }}>✓ Client noté</div>
                  )}
                </div>
              );
            })}
          </>;
        })()}
        {vue==="revenus" && (()=>{
          const getAmt = montantPrestataire;
          const total=completedMissions.reduce((s,m)=>s+getAmt(m),0);
          const resteDu = creances.reduce((t,c)=>t+Number(c.montant_restant||0),0);

          // Ce qui ARRIVE, et non ce qui est déjà arrivé. L'onglet ne montrait que
          // les revenus passés : le prestataire devait ouvrir ses prestations une
          // par une pour savoir ce qu'on lui doit et quand. C'est pourtant la
          // première question qu'un indépendant se pose.
          const enAttente = completedMissions.filter(m => m.payout_status === "pending" || m.payout_status === "processing");
          const retenus   = completedMissions.filter(m => m.payout_status === "held");
          const echoues   = completedMissions.filter(m => m.payout_status === "failed");
          const sommeDe   = (liste) => liste.reduce((t,m) => t + Number(m.payout_amount ?? getAmt(m)), 0);
          const prochaine = enAttente
            .map(m => m.payout_due_at).filter(Boolean).sort()[0] || null;

          return <>
            {(enAttente.length > 0 || retenus.length > 0 || echoues.length > 0) && (
              <div style={{ background:"rgba(124,111,224,0.10)", border:`1px solid ${C.violet}44`, borderRadius:16, padding:"16px 18px", marginBottom:14 }}>
                <div style={{ color:C.violet, fontWeight:800, fontSize:13, marginBottom:10 }}>Vos versements à venir</div>
                {enAttente.length > 0 && (
                  <div style={{ display:"flex", justifyContent:"space-between", alignItems:"baseline", marginBottom:6 }}>
                    <span style={{ color:C.textSub, fontSize:12 }}>
                      {enAttente.length} prestation{enAttente.length>1?"s":""} en attente de versement
                      {prochaine && <span style={{ color:C.textMuted }}> · prochain le {new Date(prochaine).toLocaleDateString("fr-FR",{day:"numeric",month:"long"})}</span>}
                    </span>
                    <span style={{ color:C.text, fontWeight:800, fontSize:15 }}>{sommeDe(enAttente).toFixed(2).replace(".",",")} €</span>
                  </div>
                )}
                {retenus.length > 0 && (
                  <div style={{ display:"flex", justifyContent:"space-between", alignItems:"baseline", marginBottom:6 }}>
                    <span style={{ color:"#E67E22", fontSize:12 }}>{retenus.length} versement{retenus.length>1?"s":""} retenu{retenus.length>1?"s":""} — motif indiqué par e-mail</span>
                    <span style={{ color:"#E67E22", fontWeight:800, fontSize:15 }}>{sommeDe(retenus).toFixed(2).replace(".",",")} €</span>
                  </div>
                )}
                {echoues.length > 0 && (
                  <div style={{ display:"flex", justifyContent:"space-between", alignItems:"baseline" }}>
                    <span style={{ color:"#F25E5E", fontSize:12 }}>{echoues.length} versement{echoues.length>1?"s":""} bloqué{echoues.length>1?"s":""} — écrivez à support@alane.fr</span>
                    <span style={{ color:"#F25E5E", fontWeight:800, fontSize:15 }}>{sommeDe(echoues).toFixed(2).replace(".",",")} €</span>
                  </div>
                )}
                <div style={{ color:C.textMuted, fontSize:11, marginTop:10, lineHeight:1.5 }}>
                  Le virement part 48 h après la fin de la prestation — le délai dont le client dispose
                  pour signaler un problème. Il arrive ensuite sur votre compte sous 2 à 7 jours ouvrés selon votre banque.
                </div>
              </div>
            )}
            {mandatEncaissement === null && (
              <div style={{ background:"rgba(124,111,224,0.10)", border:`1px solid ${C.violet}44`, borderRadius:16, padding:"16px 18px", marginBottom:14 }}>
                <div style={{ color:C.violet, fontWeight:800, fontSize:14, marginBottom:6 }}>
                  Mandat d'encaissement — à accepter
                </div>
                <div style={{ color:C.textSub, fontSize:12, lineHeight:1.6, marginBottom:12 }}>
                  Vous chargez ALANE d'encaisser pour vous le prix de vos prestations auprès du client, en votre
                  nom et pour votre compte. Les sommes encaissées vous appartiennent : elles ne deviennent à
                  aucun moment la propriété d'ALANE.
                  <br /><br />
                  Elles sont conservées jusqu'à la fermeture du délai de 48 heures dont le client dispose pour
                  signaler un problème, puis vous sont versées. ALANE ne peut les retenir au-delà que pour l'un
                  des motifs limitativement énumérés à l'article 7.4 des CGPS, pour 90 jours au maximum, en vous
                  notifiant le motif et le montant — et vous pouvez contester.
                  <br /><br />
                  Vous pouvez révoquer ce mandat à tout moment en clôturant votre compte, sans effet sur les
                  prestations déjà commandées.
                </div>
                <button onClick={accepterMandatEncaissement} disabled={encaissementEnCours} style={{
                  padding:"11px 18px", borderRadius:10, border:"none", background:C.violet,
                  color:"#fff", fontWeight:800, fontSize:13, cursor:"pointer", fontFamily:"inherit",
                  opacity:encaissementEnCours?0.6:1,
                }}>
                  {encaissementEnCours ? "…" : "J'accepte le mandat d'encaissement"}
                </button>
              </div>
            )}
            {mandatFacturation === null && (
              <div style={{ background:"rgba(240,180,41,0.10)", border:"1px solid rgba(240,180,41,0.35)", borderRadius:16, padding:"16px 18px", marginBottom:14 }}>
                <div style={{ color:"#F0B429", fontWeight:800, fontSize:14, marginBottom:6 }}>
                  Vos factures ne sont pas encore établies à votre nom
                </div>
                <div style={{ color:C.textSub, fontSize:12, lineHeight:1.6, marginBottom:12 }}>
                  ALANE peut établir vos factures à votre place, à votre nom et pour votre compte : numérotées,
                  archivées, utilisables pour votre comptabilité et vos déclarations. La loi exige pour cela votre
                  accord préalable et écrit (article 289 du Code général des impôts).
                  <br /><br />
                  Le mandat couvre aussi les avoirs : si une prestation facturée est remboursée, un avoir corrige la facture.
                  Vous restez l'émetteur de vos factures et pouvez contester chacune d'elles depuis votre historique.
                  Tant que vous n'avez pas accepté, vous recevez une simple attestation de prestation, sans numéro —
                  et c'est à vous d'établir vos factures.
                </div>
                <button onClick={accepterMandat} disabled={mandatEnCours} style={{
                  padding:"11px 18px", borderRadius:10, border:"none", background:"#F0B429",
                  color:"#0A1628", fontWeight:800, fontSize:13, cursor:"pointer", fontFamily:"inherit",
                  opacity:mandatEnCours?0.6:1,
                }}>
                  {mandatEnCours ? "…" : "J'accepte le mandat de facturation"}
                </button>
              </div>
            )}
            {creances.length > 0 && (
              <div style={{ background:"rgba(230,126,34,0.10)", border:"1px solid rgba(230,126,34,0.35)", borderRadius:16, padding:"16px 18px", marginBottom:14 }}>
                <div style={{ color:"#E67E22", fontWeight:800, fontSize:14, marginBottom:6 }}>
                  Somme due à ALANE — reste {resteDu.toFixed(2).replace(".",",")} €
                </div>
                <div style={{ color:C.textSub, fontSize:12, lineHeight:1.6, marginBottom:10 }}>
                  Aucune retenue n'est opérée sur vos versements sans votre accord écrit : cette somme
                  se règle d'accord entre nous (CGPS art. 8B.3). Vous pouvez la contester à
                  direction@alane.fr sous quinze jours ; la demande est examinée de façon contradictoire.
                </div>
                {creances.map(c => (
                  <div key={c.id} style={{ borderTop:`1px solid ${C.border}`, paddingTop:10, marginTop:10 }}>
                    <div style={{ color:C.text, fontSize:13, fontWeight:700 }}>
                      {Number(c.montant_restant).toFixed(2).replace(".",",")} € restants
                      <span style={{ color:C.textMuted, fontWeight:400 }}> sur {Number(c.montant_initial).toFixed(2).replace(".",",")} €</span>
                      {c.statut === "contestee" && <span style={{ color:"#E67E22", fontSize:11, fontWeight:700 }}> · contestée, en cours d'examen</span>}
                    </div>
                    <div style={{ color:C.textSub, fontSize:12, marginTop:3 }}>{c.motif}</div>
                    {c.exigible_at && (
                      <div style={{ color:C.textMuted, fontSize:11, marginTop:3 }}>
                        Exigible le {new Date(c.exigible_at).toLocaleDateString("fr-FR", { day:"numeric", month:"long", year:"numeric" })}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
            {completedMissions.length===0 ? (
              <div style={{ background:"rgba(255,255,255,0.04)", border:`1px solid ${C.border}`, borderRadius:18, padding:"28px 16px", textAlign:"center", marginBottom:16 }}>
                <div style={{ fontSize:36, marginBottom:10 }}>💶</div>
                <div style={{ color:C.text, fontSize:13, fontWeight:600, marginBottom:6 }}>Aucun revenu pour le moment</div>
                <div style={{ color:C.textMuted, fontSize:12, lineHeight:1.6 }}>Vos revenus apparaîtront ici une fois vos premières prestations complétées.</div>
              </div>
            ) : <>
              <button onClick={exporterComptabilite} style={{
                width:"100%", marginBottom:12, padding:"12px", borderRadius:12,
                border:`1px solid ${C.violet}55`, background:`${C.violet}12`, color:C.violet,
                fontWeight:700, fontSize:13, cursor:"pointer", fontFamily:"inherit",
              }}>
                📊 Exporter mes prestations {new Date().getFullYear()} (CSV)
              </button>
              <div style={{ background:`linear-gradient(135deg,${C.success}22,${C.success}10)`, border:`1px solid ${C.success}44`, borderRadius:16, padding:"16px 18px", marginBottom:14, display:"flex", justifyContent:"space-between", alignItems:"center" }}>
                <div>
                  <div style={{ color:C.textSub, fontSize:11, marginBottom:2 }}>Total gagné</div>
                  <div style={{ color:C.success, fontWeight:800, fontSize:22 }}>{total.toFixed(2).replace(".",",")} €</div>
                </div>
                <div style={{ textAlign:"right" }}>
                  <div style={{ color:C.textSub, fontSize:11, marginBottom:2 }}>Prestations</div>
                  <div style={{ color:C.text, fontWeight:800, fontSize:18 }}>{completedMissions.length}</div>
                </div>
              </div>
              {/* ── Graphe mensuel ── */}
              {(() => {
                const now = new Date();
                const months = Array.from({length:4}, (_,i) => {
                  const d = new Date(now.getFullYear(), now.getMonth() - (3-i), 1);
                  return { year:d.getFullYear(), month:d.getMonth(), label:["Jan","Fév","Mar","Avr","Mai","Juin","Juil","Aoû","Sep","Oct","Nov","Déc"][d.getMonth()] };
                });
                const getAmt2 = montantPrestataire;
                const byMonth = months.map(({year,month,label}) => {
                  const rev = completedMissions.filter(m => {
                    if (!m.date) return false;
                    const d = new Date(m.date);
                    return d.getFullYear()===year && d.getMonth()===month;
                  }).reduce((s,m) => s+getAmt2(m), 0);
                  return {label, rev};
                });
                const maxRev = Math.max(...byMonth.map(m=>m.rev), 1);
                return (
                  <div style={{ background:"rgba(255,255,255,0.04)", border:`1px solid ${C.border}`, borderRadius:14, padding:"16px 14px", marginBottom:14 }}>
                    <div style={{ fontSize:12, fontWeight:700, color:C.textSub, marginBottom:14 }}>📊 Revenus par mois</div>
                    <div style={{ display:"flex", gap:8, alignItems:"flex-end", height:72 }}>
                      {byMonth.map(({label,rev},i) => {
                        const pct = Math.max(4, Math.round((rev/maxRev)*100));
                        const isCurrentMonth = i === 3;
                        return (
                          <div key={label} style={{ flex:1, display:"flex", flexDirection:"column", alignItems:"center", gap:4 }}>
                            <div style={{ fontSize:10, color:rev>0?C.success:C.textMuted, fontWeight:700 }}>{rev>0?rev.toFixed(0)+"\u00a0€":""}</div>
                            <div style={{ width:"100%", height:60, display:"flex", alignItems:"flex-end" }}>
                              <div style={{ width:"100%", height:`${pct}%`, borderRadius:"6px 6px 3px 3px", background:isCurrentMonth?`linear-gradient(180deg,${C.success},${C.success}88)`:"rgba(16,217,143,0.3)", transition:"height .4s" }} />
                            </div>
                            <div style={{ fontSize:10, color:isCurrentMonth?C.text:C.textSub, fontWeight:isCurrentMonth?700:400 }}>{label}</div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })()}
              {completedMissions.map(m=>{
                const sector=SECTORS.find(s=>s.id===m.sector);
                const amt=getAmt(m);
                return (
                  <div key={m.id} style={{ background:"#0D1B3E", border:`1px solid ${C.border}`, borderRadius:14, padding:"13px 14px", marginBottom:10 }}>
                    <div style={{ display:"flex", gap:12, alignItems:"center" }}>
                      <div style={{ width:40, height:40, borderRadius:11, background:`${sector?.color||C.violet}22`, display:"flex", alignItems:"center", justifyContent:"center", fontSize:18, flexShrink:0 }}>{sector?.icon||"📋"}</div>
                      <div style={{ flex:1 }}>
                        <div style={{ fontWeight:700, color:C.text, fontSize:13 }}>{m.titre||m.metier||sector?.label||"Prestation"}</div>
                        <div style={{ color:C.textSub, fontSize:11 }}>📅 {libellePeriode(m)}{m.hours?` · ${m.hours}h`:""}</div>
                      </div>
                      <div style={{ textAlign:"right", flexShrink:0 }}>
                        <div style={{ color:C.success, fontWeight:800, fontSize:14 }}>{amt>0?amt.toFixed(2).replace(".",",")+" €":"—"}</div>
                        <div style={{ color: m.payout_status === "transferred" ? C.success
                                           : m.payout_status === "failed" ? C.danger
                                           : m.payout_status === "held" ? C.accentGold
                                           : C.textMuted, fontSize:10 }}>
                          {m.payout_status === "pending" && m.payout_due_at
                            ? `à verser le ${new Date(m.payout_due_at).toLocaleDateString("fr-FR")}`
                            : ETATS_VERSEMENT[m.payout_status] || "en attente"}
                        </div>
                      </div>
                    </div>
                    {!ratedMissions.has(m.id) && (
                      <button
                        onClick={(e) => { e.stopPropagation(); setRatingTarget(m); }}
                        style={{ width:"100%", marginTop:10, padding:"10px", borderRadius:10, border:`1px solid ${C.accentGold}44`, background:`${C.accentGold}12`, color:C.accentGold, fontWeight:700, fontSize:12, cursor:"pointer", fontFamily:"inherit" }}
                      >
                        ⭐ Noter le client
                      </button>
                    )}
                    {ratedMissions.has(m.id) && (
                      <div style={{ marginTop:8, textAlign:"center", color:C.success, fontSize:11, fontWeight:600 }}>✓ Client noté</div>
                    )}
                  </div>
                );
              })}
            </>}
            {/* « Ces montants correspondent à… » s'affichait sous « Aucun revenu
                pour le moment » : une explication de montants qui n'existent
                pas. Le plafond auto-entrepreneur, lui, reste visible dès le
                premier jour — c'est une information à connaître avant d'avoir
                encaissé, pas après. */}
            {completedMissions.length > 0 && (
              <div style={{ background:`${C.accentGold}15`, border:`1px solid ${C.accentGold}44`, borderRadius:12, padding:"10px 14px", fontSize:12, color:C.text, marginBottom:12 }}>
                💡 Ces montants correspondent à votre taux horaire net encaissé à chaque prestation.
              </div>
            )}
            <div style={{ background:"rgba(239,68,68,0.10)", border:"1px solid rgba(239,68,68,0.35)", borderRadius:12, padding:"12px 14px", fontSize:12, color:C.text, marginBottom:12, lineHeight:1.6 }}>
              <span style={{ fontWeight:700 }}>⚠️ Plafond auto-entrepreneur</span><br/>
              Le régime micro-entreprise est soumis à un plafond annuel de chiffre d'affaires de <strong>77 700 € pour les prestations de services</strong> (seuil révisé chaque année). Au-delà de ce seuil, vous perdez le bénéfice du régime. Suivez vos revenus toutes sources confondues et consultez l'URSSAF ou un expert-comptable si vous approchez de cette limite.
            </div>
            {completedMissions.length > 0 && (
              <button onClick={()=>{
                const getAmt = montantPrestataire;
                const rows=[["Date","Secteur","Métier","Heures","Montant (€)","Statut"],...completedMissions.map(m=>[m.date||"",SECTORS.find(s=>s.id===m.sector)?.label||m.sector||"",m.metier||"",m.hours||"",getAmt(m).toFixed(2),m.status||""])];
                const csv=rows.map(r=>r.map(v=>`"${String(v).replace(/"/g,'""')}"`).join(",")).join("\n");
                const blob=new Blob(["﻿"+csv],{type:"text/csv;charset=utf-8;"});
                const url=URL.createObjectURL(blob);
                const a=document.createElement("a"); a.href=url; a.download=`alane-revenus-${new Date().toISOString().slice(0,10)}.csv`; a.click();
                URL.revokeObjectURL(url);
              }} style={{ width:"100%", padding:"13px", borderRadius:r, border:`1px solid ${C.border}`, background:"rgba(255,255,255,0.04)", color:C.text, fontSize:13, fontWeight:700, cursor:"pointer", fontFamily:"inherit", display:"flex", alignItems:"center", justifyContent:"center", gap:8 }}>
                📥 Exporter en CSV (comptabilité)
              </button>
            )}
          </>;
        })()}
      </div>
    </div>
  );
}

export function MicroEntrepriseScreen({ onBack }) {
  const services = [
    {
      id: "legalstart",
      name: "LegalStart",
      emoji: "⚖️",
      tagline: "Créez votre micro-entreprise en ligne",
      color: "#4F46E5",
      avantages: [
        "Immatriculation en quelques clics (SIREN/SIRET)",
        "Accompagnement juridique personnalisé",
        "Contrats et statuts rédigés par des avocats",
      ],
      cta: "Créer ma micro-entreprise →",
      url: "https://www.legalstart.fr/micro-entreprise/",
    },
    {
      id: "urssaf_ae",
      name: "Guichet unique (officiel)",
      emoji: "🏛️",
      tagline: "Le portail officiel de création d'entreprise",
      color: "#059669",
      avantages: [
        "100% gratuit · Site officiel de l'État",
        "Déclaration transmise à l'URSSAF et à l'INSEE",
        "SIRET délivré sous quelques jours",
      ],
      cta: "Créer mon auto-entreprise →",
      // Guichet unique des formalités d'entreprises, obligatoire depuis le
      // 1er janvier 2023 — l'ancien portail URSSAF n'immatricule plus.
      //
      // Le délai annoncé passe de « 24 h » à « quelques jours » : le SIRET
      // dépend du traitement par l'INSEE, qu'aucune des deux plateformes ne
      // maîtrise. Promettre 24 h à quelqu'un qui attend son numéro pour
      // travailler, c'est fabriquer une déception.
      url: "https://procedures.inpi.fr/",
    },
  ];

  return (
    <div style={{ minHeight:"100%", background:`linear-gradient(180deg,#0A1628,#0D1B3E)`, paddingBottom:40 }}>
      <div style={{ background:"linear-gradient(135deg,#0A1628,#162547)", borderBottom:`1px solid ${C.border}`, padding:"52px 22px 24px" }}>
        <button onClick={onBack} style={{ background:"transparent", border:"none", color:C.textSub, cursor:"pointer", fontSize:13, marginBottom:14 }}>← Retour</button>
        <h2 style={{ color:C.text, fontSize:22, fontWeight:800, margin:0, fontFamily:font.display }}>Créer ma micro-entreprise</h2>
        <p style={{ color:C.textSub, fontSize:13, margin:"6px 0 0" }}>Nos partenaires vous accompagnent dans vos démarches</p>
      </div>

      <div style={{ padding:"20px 18px" }}>
        <div style={{ background:`${C.violet}18`, border:`1px solid ${C.violet}40`, borderRadius:r, padding:"14px 16px", marginBottom:20, display:"flex", gap:10, alignItems:"flex-start" }}>
          <span style={{ fontSize:18, flexShrink:0 }}>💡</span>
          <p style={{ color:C.textSub, fontSize:13, margin:0, lineHeight:1.6 }}>
            Pour exercer sur ALANE, vous devez être auto-entrepreneur (micro-entreprise). Ces plateformes vous permettent de vous lancer rapidement et légalement.
          </p>
        </div>

        {services.map(s => (
          <div key={s.id} style={{ background:"#0D1B3E", border:`1px solid ${C.border}`, borderRadius:r+4, padding:"20px", marginBottom:16 }}>
            <div style={{ display:"flex", alignItems:"center", gap:12, marginBottom:14 }}>
              <div style={{ width:52, height:52, borderRadius:14, background:`${s.color}20`, border:`1px solid ${s.color}40`, display:"flex", alignItems:"center", justifyContent:"center", fontSize:26, flexShrink:0 }}>
                {s.emoji}
              </div>
              <div>
                <div style={{ fontWeight:800, color:C.text, fontSize:17, fontFamily:font.display }}>{s.name}</div>
                <div style={{ color:C.textSub, fontSize:12, marginTop:2 }}>{s.tagline}</div>
              </div>
            </div>

            <div style={{ marginBottom:16 }}>
              {s.avantages.map((a, i) => (
                <div key={i} style={{ display:"flex", gap:8, alignItems:"flex-start", marginBottom:8 }}>
                  <span style={{ color:s.color, fontSize:14, flexShrink:0, marginTop:1 }}>✓</span>
                  <span style={{ color:C.textSub, fontSize:13, lineHeight:1.5 }}>{a}</span>
                </div>
              ))}
            </div>

            <a href={s.url} target="_blank" rel="noopener noreferrer" style={{ display:"block", textDecoration:"none" }}>
              <button style={{ width:"100%", padding:"13px", borderRadius:r, border:"none", background:s.color, color:"#fff", fontSize:14, fontWeight:800, cursor:"pointer", fontFamily:"inherit" }}>
                {s.cta}
              </button>
            </a>
          </div>
        ))}

        <p style={{ color:C.textMuted, fontSize:11, textAlign:"center", margin:"8px 0 0", lineHeight:1.6 }}>
          ALANE n'est pas affilié à ces services. Ces liens sont fournis à titre informatif pour faciliter vos démarches.
        </p>
      </div>
    </div>
  );
}


// ═══════════════════════════════════════════════════════════════════════════
// « Invitez vos clients » (décision d'Alexandre du 02/11/2026)
// ═══════════════════════════════════════════════════════════════════════════
//
// Le prestataire envoie son lien à ses clients habituels. Le lien les inscrit
// avec lui pour parrain et ouvre directement sa fiche. La récompense est versée
// par le serveur (`api/_invitation.js`), jamais par cet écran : il ne fait
// qu'expliquer les conditions — tirées des mêmes constantes — et montrer le
// bilan, compté côté serveur (le navigateur ne lit que sa propre fiche).

/** Encart de l'accueil qui mène à l'écran. */
export function CarteInviterClients({ onNavigate }) {
  return (
    <div onClick={()=>onNavigate("invite_clients")} style={{ background:`linear-gradient(120deg, ${C.accentGold}18, ${C.violet}12)`, border:`1px solid ${C.accentGold}44`, borderRadius:r, padding:"13px 14px", marginBottom:14, cursor:"pointer", display:"flex", alignItems:"center", gap:10 }}>
      <span style={{ fontSize:22 }}>🎁</span>
      <div style={{ flex:1 }}>
        <div style={{ fontWeight:700, color:C.text, fontSize:13 }}>Invitez vos clients sur ALANE</div>
        <div style={{ color:C.textSub, fontSize:11, marginTop:2 }}>1 mois d'abonnement offert pour chaque nouveau client</div>
      </div>
      <span style={{ color:C.textMuted, fontSize:16 }}>›</span>
    </div>
  );
}

export function InviterClientsScreen({ onBack }) {
  const [uid, setUid] = useState(null);
  const [prenom, setPrenom] = useState("");
  const [bilan, setBilan] = useState(null);
  const [erreurBilan, setErreurBilan] = useState(null);
  const [copie, setCopie] = useState(false);

  useEffect(() => {
    supabase.auth.getUser().then(({ data }) => {
      const u = data?.user;
      if (!u) return;
      setUid(u.id);
      setPrenom(u.user_metadata?.prenom || "");
    });
    supabase.auth.getSession().then(async ({ data: sd }) => {
      const token = sd?.session?.access_token;
      if (!token) return;
      try {
        const r = await fetch("/api/support", {
          method: "POST",
          headers: { "Content-Type": "application/json", "Authorization": `Bearer ${token}` },
          body: JSON.stringify({ action: "mes_invitations" }),
        });
        const j = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(j.error || `erreur ${r.status}`);
        setBilan(j);
      } catch (e) {
        console.error("[invitations] bilan indisponible :", e.message);
        setErreurBilan("Le bilan de vos invitations est indisponible pour le moment.");
      }
    });
  }, []);

  // `ref` inscrit le client avec ce prestataire pour parrain ; `profil` ouvre sa fiche.
  const lien = uid ? `${window.location.origin}/?ref=${uid}&profil=${uid}` : "";
  const message = `Bonjour, je suis désormais sur ALANE${prenom ? ` (${prenom})` : ""}. Vous pouvez me réserver directement ici, `
    + `et vos frais de service vous sont offerts sur votre première prestation (dès ${MONTANT_MIN} €) : ${lien}`;

  const copier = () => {
    navigator.clipboard.writeText(lien)
      .then(() => { setCopie(true); setTimeout(() => setCopie(false), 2000); })
      .catch(e => { console.error("[invitations] copie impossible :", e.message); showToast("Copie impossible : sélectionnez le lien à la main.", "error"); });
  };
  const partager = () => {
    if (navigator.share) {
      navigator.share({ title: "Réservez-moi sur ALANE", text: message, url: lien })
        .catch(e => { if (e?.name !== "AbortError") console.error("[invitations] partage impossible :", e.message); });
    } else copier();
  };

  const conditions = [
    `Le client s'inscrit avec votre lien : il doit être nouveau sur ALANE.`,
    `Sa première prestation vaut au moins ${MONTANT_MIN} € hors frais de service.`,
    `Elle est terminée, et le délai de 48 h pour signaler un problème est passé sans litige.`,
    `Au plus ${PLAFOND_MOIS_PAR_AN} mois offerts par période de 12 mois.`,
    `La carte qui paie la prestation ne doit pas être la vôtre.`,
  ];

  return (
    <div style={{ minHeight:"100%", background:`linear-gradient(180deg, #0A1628 0%, #0D1B3E 100%)`, paddingBottom:80 }}>
      <div style={{ background:`linear-gradient(135deg,${C.accentGold},#e67e22)`, padding:"40px 22px 30px", borderRadius:"0 0 28px 28px", textAlign:"center" }}>
        <button onClick={onBack} style={{ background:"rgba(255,255,255,0.2)", border:"none", borderRadius:10, padding:"7px 14px", color:C.white, cursor:"pointer", fontSize:13, marginBottom:16, display:"block" }}>← Retour</button>
        <div style={{ fontSize:46, marginBottom:8 }}>🎁</div>
        <h2 style={{ color:C.white, fontSize:22, fontWeight:800, margin:"0 0 8px", fontFamily:font.display }}>Invitez vos clients</h2>
        <p style={{ color:"rgba(255,255,255,0.88)", fontSize:14, margin:0, lineHeight:1.5 }}>
          Vos clients habituels vous réservent sur ALANE.<br/>Vous gagnez <strong>1 mois d'abonnement offert</strong> par nouveau client.
        </p>
      </div>
      <div style={{ padding:"22px 18px", maxWidth:560, margin:"0 auto", boxSizing:"border-box" }}>
        <div style={{ display:"grid", gridTemplateColumns:"1fr 1fr", gap:10, marginBottom:16 }}>
          <div style={{ background:"#0D1B3E", borderRadius:r, padding:"14px" }}>
            <div style={{ fontSize:20, marginBottom:4 }}>👑</div>
            <div style={{ color:C.text, fontWeight:700, fontSize:13 }}>Pour vous</div>
            <div style={{ color:C.textSub, fontSize:11.5, lineHeight:1.5, marginTop:2 }}>1 mois offert : déduit de votre prochaine échéance si vous êtes abonné, 1 mois Premium sinon.</div>
          </div>
          <div style={{ background:"#0D1B3E", borderRadius:r, padding:"14px" }}>
            <div style={{ fontSize:20, marginBottom:4 }}>💰</div>
            <div style={{ color:C.text, fontWeight:700, fontSize:13 }}>Pour votre client</div>
            <div style={{ color:C.textSub, fontSize:11.5, lineHeight:1.5, marginTop:2 }}>Ses frais de service de la première prestation lui sont rendus en cashback.</div>
          </div>
        </div>

        <div style={{ background:"#0D1B3E", borderRadius:18, padding:"16px 18px", marginBottom:16 }}>
          <p style={{ color:C.textSub, fontSize:13, margin:"0 0 10px" }}>Votre lien personnel</p>
          <div data-testid="lien-invitation" style={{ background:"rgba(255,255,255,0.05)", borderRadius:r, padding:"10px 12px", marginBottom:12, wordBreak:"break-all", fontSize:12, color:C.text, fontFamily:"monospace" }}>
            {lien || "Chargement…"}
          </div>
          <div style={{ display:"grid", gridTemplateColumns:"1fr 1fr", gap:8 }}>
            <a href={lien ? `https://wa.me/?text=${encodeURIComponent(message)}` : undefined} target="_blank" rel="noopener noreferrer"
              style={{ textDecoration:"none", textAlign:"center", background:"#25D366", color:"#fff", borderRadius:r, padding:"11px 8px", fontSize:13, fontWeight:700 }}>WhatsApp</a>
            <a href={lien ? `sms:?&body=${encodeURIComponent(message)}` : undefined}
              style={{ textDecoration:"none", textAlign:"center", background:C.violet, color:"#fff", borderRadius:r, padding:"11px 8px", fontSize:13, fontWeight:700 }}>SMS</a>
            <Btn full variant="gold" onClick={copier} style={{ fontSize:13 }}>{copie ? "✓ Copié !" : "🔗 Copier le lien"}</Btn>
            <Btn full onClick={partager} style={{ fontSize:13 }}>📤 Partager</Btn>
          </div>
        </div>

        <div style={{ background:"#0D1B3E", borderRadius:18, padding:"16px 18px", marginBottom:16 }}>
          <p style={{ color:C.text, fontSize:13, fontWeight:700, margin:"0 0 10px" }}>Vos invitations</p>
          {erreurBilan && <div style={{ color:C.danger, fontSize:12 }}>{erreurBilan}</div>}
          {!erreurBilan && !bilan && <div style={{ color:C.textSub, fontSize:12 }}>Chargement…</div>}
          {bilan && (
            <div style={{ display:"grid", gridTemplateColumns:"repeat(3,1fr)", gap:8, textAlign:"center" }}>
              {[
                ["Inscrits", bilan.inscrits],
                ["Mois gagnés", bilan.recompenses == null ? "—" : bilan.mois_sur_un_an],
                ["Restants (12 mois)", bilan.mois_sur_un_an == null ? "—" : Math.max(0, PLAFOND_MOIS_PAR_AN - bilan.mois_sur_un_an)],
              ].map(([l, v]) => (
                <div key={l}>
                  <div style={{ color:C.accentGold, fontSize:20, fontWeight:800 }}>{v}</div>
                  <div style={{ color:C.textSub, fontSize:11 }}>{l}</div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Le parrainage entre prestataires vivait dans l'espace CLIENT seul,
            alors que sa récompense vise les prestataires (02/11/2026). Le même
            lien sert : le filleul choisit son rôle à l'inscription. */}
        <div style={{ background:"#0D1B3E", borderRadius:18, padding:"16px 18px", marginBottom:16 }}>
          <p style={{ color:C.text, fontSize:13, fontWeight:700, margin:"0 0 6px" }}>👷 Parrainez aussi des indépendants</p>
          <p style={{ color:C.textSub, fontSize:12, lineHeight:1.6, margin:"0 0 10px" }}>
            Le même lien sert à inscrire un autre prestataire. Dès que {PARRAINAGE_FILLEULS} de vos filleuls souscrivent une formule payante,
            vous recevez 1 mois offert.
          </p>
          {bilan && (
            <div style={{ color:C.textSub, fontSize:12 }}>
              Filleuls inscrits : <strong style={{ color:C.text }}>{bilan.prestataires ?? 0}</strong> · abonnés : <strong style={{ color:C.accentGold }}>{bilan.prestataires_abonnes ?? 0}</strong>
            </div>
          )}
        </div>

        <div style={{ background:`${C.accentGold}10`, border:`1px solid ${C.accentGold}33`, borderRadius:r, padding:"12px 14px", fontSize:12, color:C.textSub, lineHeight:1.6 }}>
          <div style={{ color:C.text, fontWeight:700, marginBottom:6 }}>Conditions (CGPS art. 5B.2)</div>
          {conditions.map((c, i) => <div key={i}>• {c}</div>)}
          <div style={{ marginTop:6 }}>Le mois offert et le cashback sont versés automatiquement, sous quelques heures une fois ces conditions réunies. Ils ne sont pas convertibles en espèces.</div>
        </div>
      </div>
    </div>
  );
}

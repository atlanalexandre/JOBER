import { useState, useEffect, useRef } from "react";
import { C, font, r } from "../constants/colors.js";
import { SECTOR_LABELS, SECTORS, LIBELLE_CONNAISSANCE, correspondRecherche, metiersDuProfil, cleVille, tarifsDuProfil, tarifDansFourchette, lireMontantSaisi } from "../constants/data.js";
import { REGIONS, regionDe } from "../constants/regions.js";
import { origineApp } from "../constants/premiere-visite.js";
import { formatMontant, prixAnnuel } from "../constants/plans.js";
import { etatExpiration, libelleDoc, EXPIRATION_BLOQUANTE } from "../../api/_documents.js";
import { libelleConstat } from "../../api/_localisation.js";
import { totauxJournal } from "../../api/_journal_comptable.js";
import { periodePrestation } from "../lib/statuts.js";

// Fiches de comptes rendues par tranche dans la liste du back-office.
const PAR_PAGE_COMPTES = 100;
import { Btn, Badge, SectionHeader, Card, DonutChart, showToast, showConfirm, showPrompt } from "./ui.jsx";

// La recette tourne sur les adresses Vercel (*.vercel.app) ou en local ; la
// production sur alane.fr. Sert à masquer les outils réservés aux essais —
// le serveur, lui, les refuse en production quoi qu'affiche l'écran.
const estRecette = typeof window !== "undefined"
  && (/\.vercel\.app$/.test(window.location.hostname) || ["localhost", "127.0.0.1"].includes(window.location.hostname));

// Libellés des types de documents. Déclarés une seule fois : deux copies locales
// coexistaient dans le rendu, et celle de la liste des comptes avait oublié `tva`,
// qui s'affichait donc en brut.
const DOC_LABELS = {
  kbis:"KBIS / SIRET", urssaf:"Attestation URSSAF", cni:"Pièce d'identité", rib:"RIB / IBAN",
  tva:"Attestation TVA", rc_pro:"RC Pro", rcpro:"RC Pro", photo:"Photo profil",
  domicile:"Justif. domicile", diplomes:"Diplômes", autre:"Autre document", titre_sejour:"Titre de séjour", casier:"Casier judiciaire",
};

// Icônes des types de documents — même raison que DOC_LABELS ci-dessus : trois
// copies divergentes coexistaient, dont deux sans `tva`.
const DOC_ICONS = {
  kbis:"🏢", urssaf:"🏛️", cni:"🪪", rib:"💳", tva:"📋", rc_pro:"🛡️", rcpro:"🛡️",
  photo:"📸", domicile:"🏠", diplomes:"🎓", autre:"📄", titre_sejour:"🛂", casier:"⚖️",
};

// Helper centralisé pour tous les appels BO — injecte automatiquement le token signé
export function boFetch(body) {
  let token = ""; try { token = sessionStorage.getItem("bo_token") || ""; } catch(e) {}
  return fetch("/api/bo-action", {
    method: "POST",
    headers: { "Content-Type": "application/json", "Authorization": `Bearer ${token}` },
    body: JSON.stringify(body),
  });
}

export function useBoData() {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [visits, setVisits] = useState(null);
  const [authError, setAuthError] = useState(null);

  const fetchAll = () => Promise.all([
    boFetch({ action: "stats" }).then(async r => {
      const j = await r.json();
      if (r.status === 401 || (j && j.error && !j.users)) {
        setAuthError(j.error || "Token invalide");
        return null;
      }
      setAuthError(null);
      return (j && j.users) ? j : null;
    }).catch(e => { setAuthError(e?.message || "Erreur réseau"); return null; }),
    boFetch({ action: "visits_stats" }).then(r => r.json()).catch(() => null),
  ]).then(([stats, vis]) => {
    setData(stats);
    setVisits(vis);
    setLoading(false);
  });

  useEffect(() => {
    fetchAll();
    const iv = setInterval(fetchAll, 60000);
    return () => clearInterval(iv);
  }, []);

  return { data, loading, visits, authError };
}

// AlertRow — backoffice alertes
function AlertRow({ a }) {
  const [done, setDone] = useState(false);
  return (
    <div style={{ background:"#0D1B3E", borderRadius:r, padding:"13px 14px", marginBottom:9, border:`2px solid ${done?C.success+"44":a.color+"33"}`, display:"flex", gap:10, alignItems:"center", opacity:done?0.6:1, transition:"all 0.3s" }}>
      <div style={{ width:40, height:40, borderRadius:12, background:`${done?C.success:a.color}15`, display:"flex", alignItems:"center", justifyContent:"center", fontSize:20, flexShrink:0 }}>{done?"✅":a.icon}</div>
      <div style={{ flex:1 }}>
        <div style={{ fontWeight:700, color:C.text, fontSize:13 }}>{a.text}</div>
        {!done && a.urgent && <Badge color={a.color} small>Urgent</Badge>}
        {done && <span style={{ fontSize:11, color:C.success, fontWeight:600 }}>Traité ✓</span>}
      </div>
      {!done && <button onClick={()=>setDone(true)} style={{ padding:"7px 12px", borderRadius:10, border:"none", background:`${a.color}18`, color:a.color, fontWeight:700, fontSize:12, cursor:"pointer", fontFamily:"inherit" }}>Traiter</button>}
    </div>
  );
}

export function BackofficeLogin({ onLogin, onBack }) {
  const [pwd, setPwd]           = useState("");
  const [show, setShow]         = useState(false);
  const [error, setError]       = useState("");
  const [needsSetup, setNeedsSetup] = useState(false);
  const [checking, setChecking] = useState(false);
  const [attempts, setAttempts] = useState(0);
  const locked = attempts >= 5;

  const handleSubmit = () => {
    if (!pwd.trim() || checking || locked) return;
    setChecking(true); setError("");
    fetch("/api/bo-verify-pin", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ pin: pwd }),
    })
      .then(async r => {
        const text = await r.text();
        let j;
        try { j = JSON.parse(text); } catch { throw new Error(`Réponse serveur (${r.status}): ${text.slice(0, 120)}`); }
        return { status: r.status, ...j };
      })
      .then(j => {
        setChecking(false);
        if (j.ok) { try { sessionStorage.setItem("bo_token", j.token || ""); } catch(e) {} onLogin(); }
        else {
          if (j.needsSetup) setNeedsSetup(true);
          setError(j.error || "Mot de passe incorrect");
          setPwd(""); setAttempts(a => a + 1);
        }
      })
      .catch((e) => { setChecking(false); setError(e?.message || "Erreur réseau inconnue"); setPwd(""); setAttempts(a => a + 1); });
  };

  return (
    <div style={{ minHeight:"100%", background:`linear-gradient(160deg,#050E20,#0A1628,#1E3A7B)`, display:"flex", flexDirection:"column", alignItems:"center", justifyContent:"center", padding:32, position:"relative" }}>
      <button onClick={onBack} style={{ position:"absolute", top:54, left:22, background:"rgba(255,255,255,0.15)", border:"none", borderRadius:10, padding:"7px 14px", color:C.white, cursor:"pointer", fontSize:13 }}>← Retour</button>

      <div style={{ width:72, height:72, borderRadius:22, background:`${C.violet}44`, display:"flex", alignItems:"center", justifyContent:"center", fontSize:32, marginBottom:20, border:`2px solid ${C.violet}66` }}>🔐</div>
      <h2 style={{ color:C.white, fontSize:22, fontWeight:800, margin:"0 0 6px", fontFamily:font.display }}>Backoffice ALANE</h2>
      <p style={{ color:"rgba(255,255,255,0.6)", fontSize:14, margin:"0 0 36px" }}>Accès administrateur uniquement</p>

      {locked && <p style={{ color:C.accent, fontSize:13, marginBottom:16, fontWeight:600 }}>Accès bloqué — trop de tentatives</p>}
      {!locked && error && <p style={{ color:C.accent, fontSize:13, marginBottom:16, fontWeight:600 }}>{error}</p>}
      {/* Le mot de passe de repli était affiché ici, en clair, avec un bouton
          pour s'en servir : une variable d'environnement absente ouvrait le
          backoffice à quiconque ouvrait cette page. Il ne se lit désormais que
          dans les journaux Vercel, auxquels seul le propriétaire a accès. */}
      {needsSetup && (
        <div style={{ background:"rgba(196,169,107,0.12)", border:"1px solid rgba(196,169,107,0.4)", borderRadius:10, padding:"10px 14px", marginBottom:12, maxWidth:320, width:"100%" }}>
          <p style={{ color:"rgba(196,169,107,0.9)", fontSize:11, margin:"0 0 6px", fontWeight:700 }}>BO_PASSWORD n&apos;est pas configuré</p>
          <p style={{ color:"rgba(255,255,255,0.7)", fontSize:11, margin:0, lineHeight:1.6 }}>
            Définissez-le dans Vercel → Settings → Environment Variables, puis redéployez.
            Un mot de passe de repli figure dans les journaux du projet
            (Vercel → Logs, fonction <span style={{ fontFamily:"monospace" }}>bo-verify-pin</span>).
          </p>
        </div>
      )}
      {!locked && !error && !needsSetup && <p style={{ color:"rgba(255,255,255,0.6)", fontSize:13, marginBottom:16 }}>{checking ? "Vérification…" : "Entrez votre mot de passe"}</p>}

      <div style={{ width:"100%", maxWidth:320, position:"relative", marginBottom:16 }}>
        <input
          type={show ? "text" : "password"}
          value={pwd}
          onChange={e => { setPwd(e.target.value); setError(""); }}
          onKeyDown={e => e.key === "Enter" && handleSubmit()}
          disabled={locked || checking}
          placeholder="Mot de passe administrateur"
          autoComplete="current-password"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          style={{ width:"100%", boxSizing:"border-box", background:"rgba(255,255,255,0.08)", border:`2px solid ${error ? C.danger : "rgba(255,255,255,0.15)"}`, borderRadius:14, padding:"15px 48px 15px 18px", color:C.white, fontSize:16, fontFamily:"inherit", outline:"none", transition:"border-color 0.2s" }}
        />
        <button onClick={() => setShow(s => !s)} style={{ position:"absolute", right:14, top:"50%", transform:"translateY(-50%)", background:"transparent", border:"none", color:"rgba(255,255,255,0.6)", cursor:"pointer", fontSize:18, lineHeight:1 }}>
          {show ? "🙈" : "👁️"}
        </button>
      </div>

      <button
        onClick={handleSubmit}
        disabled={!pwd.trim() || locked || checking}
        style={{ width:"100%", maxWidth:320, padding:"15px", borderRadius:14, border:"none", background: (!pwd.trim() || locked || checking) ? "rgba(124,111,224,0.3)" : C.violet, color:C.white, fontSize:16, fontWeight:800, cursor: (!pwd.trim() || locked || checking) ? "default" : "pointer", fontFamily:"inherit", transition:"all 0.2s" }}>
        {checking ? "Vérification…" : "Accéder au backoffice →"}
      </button>
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════════════════
// LES FAUX DOCUMENTS OFFICIELS ONT ÉTÉ SUPPRIMÉS — 24/08/2026
// ═══════════════════════════════════════════════════════════════════════════
//
// `DemoDocPreview` fabriquait sept documents à l'écran pour les comptes de
// démonstration : un extrait Kbis sous en-tête « TRIBUNAL DE COMMERCE DE
// PARIS », une attestation « URSSAF ÎLE-DE-FRANCE » avec son numéro de
// référence, un relevé d'identité bancaire « CRÉDIT AGRICOLE ILE-DE-FRANCE »,
// une carte d'identité « RÉPUBLIQUE FRANÇAISE », une attestation d'assurance,
// un justificatif de domicile et une photo.
//
// Trois raisons de les retirer, par ordre de gravité :
//
// 1. Ce sont des REPRODUCTIONS DE DOCUMENTS OFFICIELS ET BANCAIRES, complètes
//    avec en-têtes, numéros et tampons « EN VIGUEUR ». Elles n'ont jamais servi
//    qu'à peupler un écran de démonstration, mais rien dans le produit ne les
//    distinguait d'un vrai document déposé par un prestataire : même modale,
//    même cadre, même bouton. Une capture d'écran suffit à les sortir de leur
//    contexte.
//
// 2. Le Kbis affichait le code APE « 7820Z — Activité des agences de travail
//    temporaire ». C'est exactement la qualification que l'article 4.1 des
//    CGPS s'emploie à écarter, et qu'un contrôle URSSAF cherche en premier.
//
// 3. Ils portaient une identité de société inventée — « ATLAN SERVICES SAS »,
//    SIRET « 823 456 789 00015 », « 12 Rue de la Paix, 75002 Paris » — qui n'a
//    plus lieu d'être le jour où la vraie société existera.
//
// Les comptes de démonstration affichent désormais un simple encart qui dit ce
// qu'il est. Un écran de démonstration doit s'annoncer comme tel, pas imiter
// une administration.
function DemoDocPreview({ type }) {
  const LIBELLE = {
    kbis:     "Justificatif d'immatriculation",
    urssaf:   "Attestation de vigilance URSSAF",
    rc_pro:   "Attestation d'assurance RC professionnelle",
    rib:      "Relevé d'identité bancaire",
    cni:      "Pièce d'identité",
    domicile: "Justificatif de domicile",
    photo:    "Photo de profil",
  };
  return (
    <div style={{ background:"rgba(255,255,255,0.04)", border:"1px dashed rgba(255,255,255,0.25)", borderRadius:12, padding:"36px 28px", maxWidth:460, margin:"0 auto", textAlign:"center" }}>
      <div style={{ fontSize:40, marginBottom:14 }}>🧪</div>
      <div style={{ color:"#F0F0F5", fontWeight:800, fontSize:15, marginBottom:8 }}>
        {LIBELLE[type] || "Document"} — compte de démonstration
      </div>
      <div style={{ color:"#9BA0BA", fontSize:13, lineHeight:1.7 }}>
        Ce compte sert aux essais : aucun document n'a été déposé, et il n'y a rien à vérifier ici.
        Les documents réels s'affichent tels qu'ils ont été envoyés par le prestataire.
      </div>
    </div>
  );
}

// Les états de dossier proposés par le filtre « 📋 Dossier » — calculés par le
// serveur (`etat_dossier`, `sans_siret` : api/_vagues.js).
const ETATS_DOSSIER = [
  ["a_verifier", "Dossiers complets à vérifier"],
  ["incomplet",  "Pièces manquantes"],
  ["sans_siret", "Sans SIRET"],
];
function correspondDossier(p, etat) {
  if (p.role !== "prestataire") return false;
  if (etat === "sans_siret") return p.sans_siret === true;
  return p.etat_dossier === etat;
}

function BOComptes() {
  const [profiles, setProfiles]   = useState([]);
  const [loading, setLoading]     = useState(true);
  const [filter, setFilter]       = useState("pending");
  const [roleFilter, setRoleFilter] = useState("all");
  const [secteurFilter, setSecteurFilter] = useState("all");
  const [metierFilter, setMetierFilter]   = useState("all");
  const [villeFilter, setVilleFilter]     = useState("all");
  const [regionFilter, setRegionFilter]   = useState("all");
  // Provenance déclarée à l'inscription (« Comment avez-vous connu ALANE ? »).
  // Croisée avec le filtre secteur, elle dit quel canal amène quels métiers.
  const [provenanceFilter, setProvenanceFilter] = useState("all");
  // Où en est le dossier (validation par vagues, 20/10/2026) : « a_verifier »
  // = toutes les pièces déposées, au moins une à contrôler — la liste de
  // travail ; « incomplet » ; « sans_siret » = ne peut pas exercer.
  const [dossierFilter, setDossierFilter] = useState("all");
  // Fourchette de taux horaire NET (14/12/2026) : « les femmes de chambre entre
  // 12 et 14 €/h ». Lue sur le taux du métier filtré, pas sur le seul premier
  // métier (tarifsDuProfil, data.js). Deux saisies libres, chacune facultative.
  const [tarifMin, setTarifMin] = useState("");
  const [tarifMax, setTarifMax] = useState("");
  // Ordre de la liste : du plus récent (défaut) ou par nom, A → Z.
  const [tri, setTri]                     = useState("recent");
  const [actioning, setActioning] = useState(null);
  const [expanded, setExpanded]   = useState(null);
  const [verifs, setVerifs]       = useState({});
  // IBAN révélés dans cette session d'écran, par identifiant de compte.
  const [ibansReveles, setIbansReveles] = useState({});
  const [ibanEnCours, setIbanEnCours]   = useState(null);

  // La valeur complète est demandée au serveur, une fiche à la fois, et
  // l'appel est consigné dans bo_logs.
  // « Je ne reçois pas les notifications » n'avait aucune réponse : rien ne
  // distinguait un abonnement absent, une clé manquante, un refus d'Apple ou un
  // téléphone mal réglé. Ce test rend le résultat de CHAQUE appareil.
  const [testPush, setTestPush] = useState({});
  const [testEnCours, setTestEnCours] = useState(null);
  const testerPush = async (id) => {
    setTestEnCours(id);
    try {
      const r = await fetch("/api/bo-action", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Authorization": `Bearer ${sessionStorage.getItem("bo_token") || ""}` },
        body: JSON.stringify({ action: "test_push", profileId: id }),
      });
      const j = await r.json().catch(() => ({}));
      setTestPush(v => ({ ...v, [id]: r.ok ? j : { diagnostic: j.error || `Erreur ${r.status}`, appareils: [] } }));
    } catch (e) {
      setTestPush(v => ({ ...v, [id]: { diagnostic: e.message, appareils: [] } }));
    }
    setTestEnCours(null);
  };

  const revelerIban = async (id) => {
    setIbanEnCours(id);
    try {
      const r = await fetch("/api/bo-action", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Authorization": `Bearer ${sessionStorage.getItem("bo_token") || ""}` },
        body: JSON.stringify({ action: "reveal_iban", profileId: id }),
      });
      const j = await r.json().catch(() => ({}));
      if (r.ok && j.rib) setIbansReveles(v => ({ ...v, [id]: j.rib }));
      else alert(j.error || "IBAN indisponible");
    } catch (e) {
      console.error("[reveal_iban] échec :", e.message);
      alert("Connexion impossible");
    }
    setIbanEnCours(null);
  };
  const [verifying, setVerifying] = useState(null);
  const [deleteModal, setDeleteModal] = useState(null);
  const [deleteReason, setDeleteReason] = useState("");
  const [docs, setDocs]           = useState({});
  const [docsLoading, setDocsLoading] = useState({});
  const [docVerifying, setDocVerifying] = useState(null);
  const [validatingAll, setValidatingAll] = useState(null);
  const [previewDoc, setPreviewDoc] = useState(null);
  const [editMode, setEditMode]   = useState(null);
  const [editVals, setEditVals]   = useState({});
  // Les valeurs à l'ouverture du formulaire : seuls les champs modifiés partent.
  const [editInitial, setEditInitial] = useState({});
  const [editSaving, setEditSaving] = useState(false);
  const [editResult, setEditResult] = useState(null);
  const [contactModal, setContactModal] = useState(null);
  const [contactSubject, setContactSubject] = useState("");
  const [contactMessage, setContactMessage] = useState("");
  const [contactSending, setContactSending] = useState(false);
  const [contactResult, setContactResult] = useState(null);
  const [docModal, setDocModal] = useState(null); // { profileId, name }
  const [search, setSearch] = useState("");
  // Affichage par tranches : les 4 770 fiches de la recette, rendues d'un coup,
  // figeaient l'écran plusieurs secondes (06/10/2026). Filtres et recherche
  // portent toujours sur TOUS les comptes ; seul le rendu est découpé. La
  // tranche revient à 100 à chaque changement de critère (effet plus bas).
  const [nbAffiches, setNbAffiches] = useState(PAR_PAGE_COMPTES);
  const [cashbackAdj, setCashbackAdj] = useState({});
  const [cashbackSaving, setCashbackSaving] = useState(null);
  const [planRepairSaving, setPlanRepairSaving] = useState(null);
  // « Offrir un abonnement » : formule et durée choisies, par prestataire.
  const [offre, setOffre] = useState({});
  const [offreEnvoi, setOffreEnvoi] = useState(null);

  const handleVerify = async (p) => {
    setVerifying(p.id);
    try {
      const res = await fetch("/api/verify-docs", {
        method:"POST",
        headers:{ "Content-Type":"application/json", "Authorization": `Bearer ${sessionStorage.getItem("bo_token") || ""}` },
        // Le SIRET d'un prestataire est dans `siret` ; `kbis` n'est renseigné que
        // pour les clients professionnels. La vérification partait donc à vide sur
        // tous les prestataires, alors que c'est là qu'elle compte le plus.
        body: JSON.stringify({ iban: ibansReveles[p.id] || "", siret: p.siret || p.kbis || "" }),
      });
      const data = await res.json();
      setVerifs(v => ({ ...v, [p.id]: data }));
    } catch(e) {
      setVerifs(v => ({ ...v, [p.id]: { error: "Erreur réseau" } }));
    }
    setVerifying(null);
  };

  const loadDocs = async (profileId) => {
    if (docs[profileId]) return;
    setDocsLoading(l => ({ ...l, [profileId]: true }));
    try {
      const r = await boFetch({ action:"list_docs", profileId });
      const data = await r.json();
      setDocs(d => ({ ...d, [profileId]: Array.isArray(data) ? data : [] }));
    } catch { setDocs(d => ({ ...d, [profileId]: [] })); }
    setDocsLoading(l => ({ ...l, [profileId]: false }));
  };

  const handleVerifyDoc = async (profileId, docId, docType) => {
    const validite = await demanderValidite(docType);
    if (!validite.ok) return;
    setDocVerifying(docId);
    // L'état n'est mis à jour que si le serveur a réellement validé : l'écran
    // affichait « vérifié » même quand l'appel échouait.
    try {
      const r = await boFetch({ action:"verify_doc", profileId, docId, expiresAt: validite.expiresAt });
      const j = await r.json().catch(() => ({}));
      if (r.ok) setDocs(d => ({ ...d, [profileId]: (d[profileId]||[]).map(doc => doc.id===docId ? { ...doc, verified:true, titres_a_verifier:[] } : doc) }));
      else showToast(j.error || `Erreur ${r.status}`, "error");
    } catch(e) { showToast(e?.message || "Erreur réseau", "error"); }
    setDocVerifying(null);
  };

  // La photo de profil et la pièce d'identité s'ouvrent CÔTE À CÔTE.
  //
  // C'est le seul moment où quelqu'un vérifie que la photo montrée aux clients
  // est bien celle du titulaire du dossier — et jusqu'ici il fallait ouvrir les
  // deux pièces l'une après l'autre, de mémoire. Personne ne le faisait.
  //
  // Le rapprochement se fait ici, une fois, par un humain. La pièce d'identité,
  // elle, ne quitte jamais le back-office : elle porte la date et le lieu de
  // naissance, la nationalité et un numéro de document, dont le client n'a
  // aucun besoin pour reconnaître un visage.
  const pieceEnRegard = (doc, pieces) => {
    const regard = doc.type === "photo" ? "cni" : doc.type === "cni" ? "photo" : null;
    if (!regard || !Array.isArray(pieces)) return {};
    const autre = pieces.find(d => d.type === regard && d.signedUrl);
    if (!autre) return {};
    const estImage = !/\.pdf($|\?)/i.test(autre.signedUrl);
    if (!estImage) return {};
    return { compareUrl: autre.signedUrl, compareLabel: DOC_LABELS[regard] || regard };
  };

  // Renseigner ou corriger la date de fin de validité d'une pièce.
  //
  // Elle passe par le serveur, comme la validation : une date repoussée depuis
  // le navigateur, ce serait une assurance périmée qui reste réputée valide.
  const handleSetExpiration = async (profileId, docId, date) => {
    try {
      const r = await boFetch({ action:"set_expiration", profileId, docId, date: date || null });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) { showToast(j.error || `Erreur ${r.status}`, "error"); return; }
      // On relit la liste plutôt que de recalculer l'état ici : le serveur sait
      // seul si la date rend la pièce « bientôt expirée » ou « suspendable ».
      loadDocs(profileId);
      showToast(date ? "Date enregistrée" : "Date retirée", "success");
    } catch(e) { showToast(e?.message || "Erreur réseau", "error"); }
  };

  // Refus d'un document : le motif est obligatoire, il est envoyé au prestataire
  // dans la notification qui lui demande d'en redéposer un.
  const handleRejectDoc = async (profileId, docId, label) => {
    const motif = await showPrompt(`Motif du refus pour « ${label} » — il sera envoyé au prestataire :`);
    if (motif === null) return;
    if (!String(motif).trim()) { showToast("Motif obligatoire — refus annulé."); return; }
    setDocVerifying(docId);
    try {
      const r = await boFetch({ action:"reject_doc", profileId, docId, motif });
      const j = await r.json().catch(() => ({}));
      if (r.ok) {
        setDocs(d => ({ ...d, [profileId]: (d[profileId]||[]).filter(doc => doc.id !== docId) }));
        showToast("Document refusé — le prestataire est prévenu.", "success");
      } else {
        showToast(j.error || `Erreur ${r.status}`, "error");
      }
    } catch(e) { showToast(e?.message || "Erreur réseau", "error"); }
    setDocVerifying(null);
  };

  const handleVerifyAllDocs = async (profileId) => {
    const unverified = (docs[profileId]||[]).filter(d => !d.verified && !d.isVirtual);
    if (!unverified.length) return;

    // Valider en bloc revient à certifier des pièces qu'on n'a pas forcément
    // ouvertes — un Kbis hors sujet est déjà passé comme ça. La confirmation
    // nomme les documents concernés pour rendre l'acte conscient.
    const liste = unverified.map(d => `• ${DOC_LABELS[d.type] || d.type}`).join("\n");
    const ok = await showConfirm(
      `Vous allez valider ${unverified.length} document${unverified.length > 1 ? "s" : ""} :\n\n${liste}\n\n`
      + "Les avez-vous tous ouverts et contrôlés ? Valider un document revient à certifier "
      + "que vous l'avez vérifié.\n\nConfirmer la validation ?"
    );
    if (!ok) return;

    setValidatingAll(profileId);
    const valides = [];
    const echecs  = [];
    // Le motif renvoyé par le serveur était jeté : l'écran annonçait « Échec sur :
    // … Réessayez » sans jamais dire pourquoi, et réessayer ne servait à rien
    // puisque la cause était la même à chaque fois (règle 1.2).
    let motif = null;
    for (const doc of unverified) {
      try {
        const r = await boFetch({ action:"verify_doc", profileId, docId: doc.id });
        if (r.ok) { valides.push(doc.id); continue; }
        const j = await r.json().catch(() => ({}));
        echecs.push(DOC_LABELS[doc.type] || doc.type);
        if (!motif) motif = j.error || `erreur ${r.status}`;
      } catch (e) {
        echecs.push(DOC_LABELS[doc.type] || doc.type);
        if (!motif) motif = e?.message || "erreur réseau";
      }
    }
    // Seuls les documents réellement validés changent d'état : l'ancien code les
    // marquait tous vérifiés à l'écran, même en cas d'échec côté serveur.
    setDocs(d => ({ ...d, [profileId]: (d[profileId]||[]).map(doc => valides.includes(doc.id) ? { ...doc, verified:true } : doc) }));
    setValidatingAll(null);
    if (echecs.length) {
      console.error("[BO] validation en bloc — échecs :", echecs, "motif :", motif);
      showToast(`Échec sur ${echecs.length} document${echecs.length > 1 ? "s" : ""} — ${motif}`);
    }
  };

  useEffect(() => {
    if (!expanded) return;
    const p = profiles.find(x => x.id === expanded);
    if (p?.role === "prestataire" && !docs[expanded]) loadDocs(expanded);
  }, [expanded]);

  const load = async () => {
    setLoading(true);
    try {
      const res = await boFetch({ action:"list" });
      const data = await res.json();
      setProfiles(Array.isArray(data) ? data : []);
    } catch(e) { setProfiles([]); }
    setLoading(false);
  };

  useEffect(()=>{ load(); },[]);

  const handleAction = async (profileId, action, reason) => {
    setActioning(profileId+action);
    try {
      const r = await boFetch({ action, profileId, reason });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) showToast(j.error || `Erreur ${r.status}`, "error");
      // Un versement encore dû disparaît avec le compte. C'est parfois voulu —
      // on ne paie pas un fraudeur — mais jamais quelque chose qu'on découvre
      // trois semaines plus tard dans les journaux.
      else if (j.versementsDus > 0) {
        showToast(`Compte supprimé. ⚠️ ${formatMontant(j.versementsDus)} de versements dus à ce prestataire ont été annulés — vérifiez que c'était voulu.`, "error");
      }
    } catch(e) { showToast(e?.message || "Erreur réseau", "error"); }
    setActioning(null);
    load();
  };

  const handleContact = async () => {
    if (!contactSubject.trim() || !contactMessage.trim()) return;
    setContactSending(true);
    setContactResult(null);
    try {
      const res = await boFetch({ action:"send_user_email", profileId: contactModal.profileId, subject: contactSubject.trim(), message: contactMessage.trim() });
      const data = await res.json();
      setContactResult(data.success ? "ok" : "error");
      // Un des deux canaux peut manquer : on le dit plutôt que d'afficher un succès complet.
      if (data.success && (!data.email || !data.application)) {
        showToast(data.email ? "E-mail envoyé, mais pas déposé dans l'application." : "Déposé dans l'application, mais l'e-mail n'est pas parti.", "error");
      }
      if (data.success) setTimeout(() => { setContactModal(null); setContactSubject(""); setContactMessage(""); setContactResult(null); }, 1500);
    } catch { setContactResult("error"); }
    setContactSending(false);
  };

  const handleDeleteConfirm = async () => {
    if (!deleteModal) return;
    await handleAction(deleteModal.profileId, "delete", deleteReason.trim());
    setDeleteModal(null);
    setDeleteReason("");
  };

  const startEdit = (p) => {
    const valeurs = {
      prenom: p.prenom || "",
      nom: p.nom || "",
      telephone: p.telephone || "",
      rib: p.rib || "",
      type_compte: p.type_compte || "",
      societe_nom: p.societe_nom || "",
      kbis: p.kbis || "",
      ae_siret: p.ae_siret || "",
      siret: p.siret || "",
      secteur: p.secteur || "",
      metier: p.metier || "",
      tarif_net: p.tarif_net != null ? String(p.tarif_net) : "",
      bio: p.bio || "",
      rue: p.rue || p.adresse || "",
      cp: p.cp || p.code_postal || "",
      ville: p.ville || "",
      frequence_besoins: p.frequence_besoins || "",
      volume_horaire: p.volume_horaire != null ? String(p.volume_horaire) : "",
      plan_abonnement: p.plan_abonnement || "free",
      subscription_end_date: p.subscription_end_date ? p.subscription_end_date.slice(0, 10) : "",
    };
    setEditVals(valeurs);
    setEditInitial(valeurs);
    setEditMode(p.id);
    setEditResult(null);
  };

  const saveEdit = async (profileId) => {
    setEditSaving(true);
    setEditResult(null);
    try {
      // Seuls les champs modifiés partent : le serveur contrôle le SIRET, l'IBAN
      // et le Kbis, et une valeur d'inscription mal formée qu'on ne touche pas ne
      // doit pas bloquer la mise à jour du reste. L'IBAN, masqué dans la liste,
      // s'ouvre vide : laissé vide, il n'est pas effacé.
      const envoi = Object.fromEntries(Object.entries(editVals)
        .filter(([k, v]) => v !== editInitial[k] && !(k === "rib" && !String(v).trim())));
      if (!Object.keys(envoi).length) { setEditSaving(false); setEditMode(null); return; }
      const r = await boFetch({ action: "update_profile", profileId, ...envoi });
      const j = await r.json().catch(() => ({}));
      if (j.success) {
        setEditResult("ok");
        setEditMode(null);
        load();
      } else {
        setEditResult("error");
        if (j.error) showToast(j.error, "error");
      }
    } catch { setEditResult("error"); }
    setEditSaving(false);
  };

  const FI = ({ label, value, field, type = "text", options = null }) => (
    <div style={{ marginBottom: 10 }}>
      <div style={{ color: "rgba(255,255,255,0.4)", fontSize: 10, fontWeight: 600, marginBottom: 3, textTransform: "uppercase", letterSpacing: 0.5 }}>{label}</div>
      {options ? (
        <select value={editVals[field] || ""} onChange={e => setEditVals(v => ({ ...v, [field]: e.target.value }))}
          style={{ width: "100%", background: "rgba(255,255,255,0.06)", border: "1px solid rgba(255,255,255,0.15)", borderRadius: 8, padding: "8px 10px", color: "#fff", fontSize: 12, fontFamily: "inherit" }}>
          {options.map(([val, lbl]) => <option key={val} value={val}>{lbl}</option>)}
        </select>
      ) : type === "textarea" ? (
        <textarea value={editVals[field] || ""} onChange={e => setEditVals(v => ({ ...v, [field]: e.target.value }))} rows={3}
          style={{ width: "100%", background: "rgba(255,255,255,0.06)", border: "1px solid rgba(255,255,255,0.15)", borderRadius: 8, padding: "8px 10px", color: "#fff", fontSize: 12, fontFamily: "inherit", resize: "vertical", boxSizing: "border-box" }} />
      ) : (
        <input type={type} value={editVals[field] || ""} onChange={e => setEditVals(v => ({ ...v, [field]: e.target.value }))} placeholder={type==="date" ? "AAAA-MM-JJ" : type==="time" ? "HH:MM" : undefined}
          style={{ width: "100%", background: "rgba(255,255,255,0.06)", border: "1px solid rgba(255,255,255,0.15)", borderRadius: 8, padding: "8px 10px", color: "#fff", fontSize: 12, fontFamily: "inherit", boxSizing: "border-box" }} />
      )}
    </div>
  );

  const InfoRow = ({ icon, label, value, mono }) => value ? (
    <div style={{ marginBottom: 7 }}>
      <span style={{ color: "rgba(255,255,255,0.4)", fontSize: 11 }}>{icon} {label} : </span>
      <span style={{ color: C.white, fontSize: 12, fontWeight: 600, fontFamily: mono ? "monospace" : "inherit", wordBreak: "break-word" }}>{value}</span>
    </div>
  ) : null;

  const statusColor = { pending:"#FCD34D", approved:C.success, rejected:"#F25E5E" };
  const statusLabel = { pending:"En attente", approved:"Approuvé", rejected:"Refusé" };
  const searchLow = search.toLowerCase().trim();

  // Les valeurs proposées viennent des comptes réellement présents : proposer
  // un secteur ou une ville sans personne dedans ne rend service à personne.
  const optionsFiltres = (() => {
    const secteurs = new Map(), metiers = new Map(), villes = new Map(), regions = new Map(), provenances = new Map();
    for (const p of profiles) {
      // Région et ville valent pour les clients comme pour les prestataires ;
      // secteur et métier, pour les prestataires seulement.
      if (roleFilter !== "all" && p.role !== roleFilter) continue;
      const reg = regionDe(p) || "inconnue";
      regions.set(reg, (regions.get(reg) || 0) + 1);
      if (regionFilter !== "all" && reg !== regionFilter) continue;
      const prov = p.connu_par || "inconnue";
      provenances.set(prov, (provenances.get(prov) || 0) + 1);
      if (p.role === "prestataire") for (const { secteur, metier } of metiersDuProfil(p)) {
        if (secteur) secteurs.set(secteur, (secteurs.get(secteur) || 0) + 1);
        if (metier)  metiers.set(metier,  (metiers.get(metier)  || 0) + 1);
      }
      if (p.ville) {
        const cle = cleVille(p.ville);
        if (cle && !villes.has(cle)) villes.set(cle, { libelle: String(p.ville).trim(), n: 0 });
        if (cle) villes.get(cle).n += 1;
      }
    }
    const parNom = (a, b) => a[0].localeCompare(b[0], "fr");
    return {
      secteurs: [...secteurs.entries()].sort(parNom),
      metiers:  [...metiers.entries()].sort(parNom),
      villes:   [...villes.entries()].map(([cle, v]) => [cle, v.libelle, v.n])
                  .sort((a, b) => a[1].localeCompare(b[1], "fr")),
      // Île-de-France en tête, les autres par ordre alphabétique, « non renseignée » en dernier.
      // Du canal le plus fréquent au moins fréquent, « non renseignée » en dernier.
      provenances: [...provenances.entries()]
                  .sort((a, b) => (a[0] === "inconnue") - (b[0] === "inconnue") || b[1] - a[1]),
      regions:  [...regions.entries()]
                  .sort((a, b) => (a[0] === "idf" ? -1 : b[0] === "idf" ? 1 : a[0] === "inconnue" ? 1 : b[0] === "inconnue" ? -1
                    : (REGIONS[a[0]]?.libelle || "").localeCompare(REGIONS[b[0]]?.libelle || "", "fr"))),
    };
  })();

  // Nouvelle recherche, nouveau filtre : on repart des 100 premiers.
  useEffect(() => { setNbAffiches(PAR_PAGE_COMPTES); },
    [filter, roleFilter, search, secteurFilter, metierFilter, villeFilter, regionFilter, provenanceFilter, dossierFilter, tarifMin, tarifMax, tri]);

  const filtered = profiles.filter(p => {
    if (filter !== "all" && p.status !== filter) return false;
    if (roleFilter !== "all" && p.role !== roleFilter) return false;

    const exerce = metiersDuProfil(p);
    if (secteurFilter !== "all" && !exerce.some(e => e.secteur === secteurFilter)) return false;
    if (metierFilter  !== "all" && !exerce.some(e => e.metier  === metierFilter))  return false;
    if (villeFilter   !== "all" && cleVille(p.ville) !== villeFilter)              return false;
    if (regionFilter  !== "all" && (regionDe(p) || "inconnue") !== regionFilter)   return false;
    if (provenanceFilter !== "all" && (p.connu_par || "inconnue") !== provenanceFilter) return false;
    if (dossierFilter !== "all" && !correspondDossier(p, dossierFilter)) return false;
    if (!tarifDansFourchette(p, tarifMin, tarifMax, { secteur: secteurFilter, metier: metierFilter })) return false;

    if (searchLow) {
      // Identité, coordonnées, localisation : comparaison littérale.
      const hay = [p.email, p.prenom, p.nom, p.telephone, p.societe_nom,
                   p.ville, p.code_postal, p.cp]
        .filter(Boolean).join(" ").toLowerCase();
      if (hay.includes(searchLow)) return true;
      // Les libellés de métier, eux, passent par correspondRecherche :
      // « femme de ménage » ou « gouvernante » ne se trouvent pas par un
      // `includes` sur « Gouvernant(e) d'étage » (CLAUDE.md §4).
      const parMetier = exerce.some(e =>
        (e.metier  && correspondRecherche(e.metier, search)) ||
        (e.secteur && correspondRecherche(SECTOR_LABELS[e.secteur] || e.secteur, search)));
      if (parMetier) return true;
      return false;
    }
    return true;
  });

  // Tri par nom : comparaison à la française (accents, majuscules), les
  // comptes sans nom en dernier. « Plus récents » garde l'ordre du serveur.
  const trier = (liste) => {
    if (tri === "recent") return liste;
    const cle = (p) => (tri === "nom" ? [p.nom, p.prenom] : [p.prenom, p.nom]).filter(Boolean).join(" ").trim();
    return [...liste].sort((a, b) => {
      const ka = cle(a), kb = cle(b);
      if (!ka) return kb ? 1 : 0;
      if (!kb) return -1;
      return ka.localeCompare(kb, "fr", { sensitivity: "base" });
    });
  };

  const filtresActifs = secteurFilter !== "all" || metierFilter !== "all" || villeFilter !== "all" || regionFilter !== "all" || provenanceFilter !== "all" || dossierFilter !== "all"
    || lireMontantSaisi(tarifMin) !== null || lireMontantSaisi(tarifMax) !== null;
  const razFiltres = () => { setSecteurFilter("all"); setMetierFilter("all"); setVilleFilter("all"); setRegionFilter("all"); setProvenanceFilter("all"); setDossierFilter("all"); setTarifMin(""); setTarifMax(""); };
  // Le taux affiché sur chaque fiche : celui du métier (ou du secteur) filtré,
  // sinon ceux de tous ses métiers — du plus bas au plus haut.
  const tarifsAffiches = (p) => {
    const t = [...new Set(tarifsDuProfil(p, { secteur: secteurFilter, metier: metierFilter }))].sort((a, b) => a - b);
    if (!t.length) return null;
    return t.length === 1 ? `${formatMontant(t[0])}/h net` : `${formatMontant(t[0])} à ${formatMontant(t[t.length - 1])}/h net`;
  };

  // Combien de comptes, parmi ceux du statut affiché, à chaque état de dossier.
  const comptesDossier = Object.fromEntries(ETATS_DOSSIER.map(([id]) => [id,
    profiles.filter(p => (filter === "all" || p.status === filter) && correspondDossier(p, id)).length]));

  // Les prestataires en attente de la liste affichée : la vague en cours.
  // Ce qui est réellement affiché : la liste se rend par tranches de 100.
  // Triée une seule fois par rendu : la liste et la vague en dérivent.
  const affiches = trier(filtered).slice(0, nbAffiches);
  const vagueAffichee = affiches.filter(p => p.role === "prestataire" && p.status === "pending");
  const totalEnAttente = profiles.filter(p => p.role === "prestataire" && p.status === "pending").length;

  // Valider un lot de profils : chacun par l'action « approve » habituelle, un
  // par un — même contrôle anti-recréation, même e-mail qui nomme SES pièces.
  const validerProfils = async (liste, cle) => {
    setActioning(cle);
    let valides = 0;
    const echecs = [];
    for (const p of liste) {
      try {
        const r = await boFetch({ action: "approve", profileId: p.id });
        if (r.ok) valides++;
        else {
          const j = await r.json().catch(() => ({}));
          echecs.push(p.email || p.id);
          console.error(`[validation groupée] ${p.email || p.id} :`, r.status, j.error);
        }
      } catch (e) {
        echecs.push(p.email || p.id);
        console.error(`[validation groupée] ${p.email || p.id} :`, e.message);
      }
    }
    showToast(`${valides}/${liste.length} profil(s) prestataire validé(s)`
      + (echecs.length ? ` — échec pour : ${echecs.slice(0, 3).join(", ")}${echecs.length > 3 ? "…" : ""}` : ""),
      echecs.length ? "error" : "success");
    setActioning(null);
    await load();
  };

  // Relance des inscrits sans SIRET : le serveur choisit les destinataires et
  // écrit le texte ; l'écran montre le nombre, puis envoie à ce nombre-là.
  const relancerSansSiret = async () => {
    setActioning("relance_siret");
    try {
      const ra = await boFetch({ action: "relance_sans_siret", mode: "apercu" });
      const ja = await ra.json().catch(() => ({}));
      if (!ra.ok) { showToast(ja.error || `Erreur ${ra.status}`, "error"); setActioning(null); return; }
      if (!ja.destinataires) {
        showToast(`Personne à relancer${ja.dejaRelances ? ` (${ja.dejaRelances} déjà relancé(s) ce mois-ci)` : ""}.`, "success");
        setActioning(null); return;
      }
      const ok = await showConfirm(
        `Envoyer la relance « il manque votre numéro SIRET » à ${ja.destinataires} prestataire(s) en attente ?\n\n`
        + "L'e-mail explique comment créer une micro-entreprise sur le guichet officiel (procedures.inpi.fr), "
        + "et demande d'envoyer le numéro SIRET à support@alane.fr. Vous l'ajouterez ensuite dans « Modifier profil ».\n\n"
        + (ja.dejaRelances ? `${ja.dejaRelances} compte(s) déjà relancé(s) depuis moins de 30 jours sont écartés.` : "Chacun ne sera pas relancé de nouveau avant 30 jours.")
      );
      if (!ok) { setActioning(null); return; }
      const r = await boFetch({ action: "relance_sans_siret", mode: "envoi", attendus: ja.destinataires });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) showToast(j.error || `Erreur ${r.status}`, "error");
      else showToast(`${j.envoyes} relance(s) envoyée(s)${j.echecs ? `, ${j.echecs} échec(s) — voir les journaux` : ""}.`, j.echecs ? "error" : "success");
    } catch (e) {
      showToast(e?.message || "Erreur réseau", "error");
    }
    setActioning(null);
  };

  return (
    <div style={{ padding:"16px 18px" }}>
      <h3 style={{ color:C.white, fontSize:15, fontWeight:800, margin:"0 0 14px" }}>Validation des comptes</h3>

      {/* Rattrapage ponctuel : les clients inscrits entre le 30/07 et le 23/09/2026
          sont restés « en attente » alors qu'un client est validé d'office. */}
      {(() => {
        const clientsEnAttente = profiles.filter(p => p.role === "client" && p.status === "pending").length;
        if (!clientsEnAttente) return null;
        return (
          <button disabled={actioning === "clients_en_attente"} onClick={async () => {
            const ok = await showConfirm(
              `Valider les ${clientsEnAttente} compte(s) client en attente et leur envoyer cet e-mail ?\n\n`
              + "« Votre compte client ALANE est désormais activé : vous pouvez vous connecter dès maintenant. "
              + "La plateforme ouvre ses portes très bientôt. Pour l'instant, aucun prestataire n'est encore disponible : "
              + "nous finalisons la vérification des premiers profils. Nous vous préviendrons dès qu'ils pourront intervenir. »"
            );
            if (!ok) return;
            setActioning("clients_en_attente");
            try {
              const r = await boFetch({ action: "valider_clients_en_attente" });
              const j = await r.json().catch(() => ({}));
              if (!r.ok) showToast(j.error || `Erreur ${r.status}`, "error");
              else {
                showToast(`${j.valides}/${j.total} compte(s) validé(s), ${j.emails} e-mail(s) envoyé(s)`
                  + (j.echecs?.length ? ` — ${j.echecs.length} échec(s), voir les journaux` : ""), j.echecs?.length ? "error" : "success");
                await load();
              }
            } catch (e) {
              showToast(e?.message || "Erreur réseau", "error");
            }
            setActioning(null);
          }} style={{ width:"100%", padding:"11px 14px", marginBottom:14, borderRadius:12, border:`1px solid ${C.success}55`, background:`${C.success}14`, color:C.success, fontWeight:800, fontSize:13, cursor:"pointer", fontFamily:"inherit" }}>
            {actioning === "clients_en_attente" ? "Validation…" : `✅ Valider les ${clientsEnAttente} client(s) en attente et les prévenir`}
          </button>
        );
      })()}

      {/* Prestataires en attente : valider le PROFIL de tous d'un coup (29/09/2026,
          demande d'Alexandre). Chacun passe par l'action « approve » habituelle,
          un par un : même contrôle de liste noire, même courriel qui nomme SES
          pièces à déposer. L'accès aux prestations (`missions_enabled`) n'est PAS
          ouvert : il reste accordé fiche par fiche, dossier vérifié. */}
      {(() => {
        const prestasEnAttente = profiles.filter(p => p.role === "prestataire" && p.status === "pending");
        if (!prestasEnAttente.length) return null;
        const n = prestasEnAttente.length;
        return (
          <button disabled={!!actioning} onClick={async () => {
            const ok = await showConfirm(
              `Valider le profil des ${n} prestataire(s) en attente ?\n\n`
              + "Ils pourront se connecter à leur espace et déposer leurs documents. Chacun reçoit l'e-mail de bienvenue "
              + "avec la liste de SES pièces à fournir.\n\n"
              + "L'accès aux prestations n'est PAS ouvert : vous l'activerez fiche par fiche, une fois le dossier vérifié."
            );
            if (!ok) return;
            await validerProfils(prestasEnAttente, "prestas_en_attente");
          }} style={{ width:"100%", padding:"11px 14px", marginBottom:14, borderRadius:12, border:`1px solid ${C.success}55`, background:`${C.success}14`, color:C.success, fontWeight:800, fontSize:13, cursor:actioning?"default":"pointer", fontFamily:"inherit", opacity:actioning && actioning !== "prestas_en_attente" ? 0.5 : 1 }}>
            {actioning === "prestas_en_attente" ? "Validation en cours…" : `✅ Valider le profil des ${n} prestataire(s) en attente — tous, sans tenir compte des filtres (sans accès aux prestations)`}
          </button>
        );
      })()}

      {/* La vague en cours : les prestataires en attente que les filtres
          affichent (validation par vagues, 20/10/2026). Le bouton ci-dessus,
          lui, valide tout le monde. */}
      {(filtresActifs || searchLow) && filter === "pending" && vagueAffichee.length > 0 && vagueAffichee.length < totalEnAttente && (
        <button disabled={!!actioning} onClick={async () => {
          const ok = await showConfirm(
            `Valider le profil des ${vagueAffichee.length} prestataire(s) affiché(s) ?\n\n`
            + "Seuls ceux que montrent les filtres sont validés. Chacun reçoit l'e-mail de bienvenue avec la liste de SES pièces.\n\n"
            + "L'accès aux prestations n'est PAS ouvert."
          );
          if (!ok) return;
          await validerProfils(vagueAffichee, "vague_affichee");
        }} style={{ width:"100%", padding:"11px 14px", marginBottom:14, borderRadius:12, border:`1px solid ${C.violet}66`, background:`${C.violet}1A`, color:C.text, fontWeight:800, fontSize:13, cursor:actioning?"default":"pointer", fontFamily:"inherit", opacity:actioning?0.6:1 }}>
          {actioning === "vague_affichee" ? "Validation en cours…" : `🌊 Valider les ${vagueAffichee.length} profil(s) affiché(s) — la vague filtrée`}
        </button>
      )}

      {dossierFilter === "sans_siret" && filter === "pending" && comptesDossier.sans_siret > 0 && (
        <button disabled={!!actioning} onClick={relancerSansSiret} style={{ width:"100%", padding:"11px 14px", marginBottom:14, borderRadius:12, border:`1px solid ${C.accentGold}66`, background:`${C.accentGold}14`, color:C.text, fontWeight:800, fontSize:13, cursor:actioning?"default":"pointer", fontFamily:"inherit", opacity:actioning?0.6:1 }}>
          {actioning === "relance_siret" ? "Préparation…" : "✉️ Relancer les inscrits sans SIRET (aperçu avant envoi)"}
        </button>
      )}

      <input type="text" placeholder="🔍 Rechercher par email, prénom, nom, téléphone…" value={search} onChange={e=>setSearch(e.target.value)}
        style={{ width:"100%", padding:"9px 12px", borderRadius:10, border:`1px solid ${C.border}`, background:"rgba(255,255,255,0.05)", color:C.text, fontSize:13, fontFamily:"inherit", marginBottom:12, boxSizing:"border-box", outline:"none" }} />

      {/* Filtre statut */}
      <div style={{ display:"flex", gap:6, marginBottom:10, flexWrap:"wrap" }}>
        {[["pending","⏳ En attente"],["approved","✅ Approuvés"],["rejected","❌ Refusés"],["all","Tous"]].map(([val,label])=>(
          <button key={val} onClick={()=>setFilter(val)} style={{ padding:"6px 12px", borderRadius:20, border:`1px solid ${filter===val?C.violet:"rgba(255,255,255,0.15)"}`, background:filter===val?`${C.violet}33`:"transparent", color:filter===val?C.violet:"rgba(255,255,255,0.5)", fontSize:11, fontWeight:filter===val?700:400, cursor:"pointer", fontFamily:"inherit" }}>{label}</button>
        ))}
      </div>

      {/* Filtre rôle */}
      <div style={{ display:"flex", gap:6, marginBottom:16 }}>
        {[["all","👥 Tous"],["client","🏢 Clients"],["prestataire","👷 Prestataires"]].map(([val,label])=>(
          <button key={val} onClick={()=>{
            setRoleFilter(val);
            // Les filtres propres aux prestataires disparaissent pour les
            // clients : laissés actifs, invisibles, ils vidaient la liste
            // (relecture du 16/12/2026).
            if (val === "client") { setSecteurFilter("all"); setMetierFilter("all"); setDossierFilter("all"); setTarifMin(""); setTarifMax(""); }
          }} style={{ padding:"6px 12px", borderRadius:20, border:`1px solid ${roleFilter===val?"#FCD34D":"rgba(255,255,255,0.1)"}`, background:roleFilter===val?"rgba(252,211,77,0.12)":"transparent", color:roleFilter===val?"#FCD34D":"rgba(255,255,255,0.4)", fontSize:11, fontWeight:roleFilter===val?700:400, cursor:"pointer", fontFamily:"inherit" }}>{label}</button>
        ))}
      </div>

      {/* Tri par région et ville (clients et prestataires), et, pour les
          prestataires, par secteur et métier — seuls renseignés pour eux. */}
      {(
        <div style={{ display:"flex", gap:6, marginBottom:12, flexWrap:"wrap", alignItems:"center" }}>
          {[
            ["🗺️", regionFilter, (v) => { setRegionFilter(v); setVilleFilter("all"); }, "Toutes les régions",
             optionsFiltres.regions.map(([id, n]) => [id, `${id === "inconnue" ? "Région non renseignée" : REGIONS[id]?.libelle || id} (${n})`])],
            ...(roleFilter !== "client" ? [
              ["🗂️", secteurFilter, setSecteurFilter, "Tous les secteurs",
               optionsFiltres.secteurs.map(([id, n]) => [id, `${SECTOR_LABELS[id] || id} (${n})`])],
              ["💼", metierFilter, setMetierFilter, "Tous les métiers",
               optionsFiltres.metiers.map(([m, n]) => [m, `${m} (${n})`])],
            ] : []),
            ["📍", villeFilter, setVilleFilter, "Toutes les villes",
             optionsFiltres.villes.map(([cle, lib, n]) => [cle, `${lib} (${n})`])],
            ["📣", provenanceFilter, setProvenanceFilter, "Toutes les provenances",
             optionsFiltres.provenances.map(([id, n]) => [id, `${id === "inconnue" ? "Provenance non renseignée" : LIBELLE_CONNAISSANCE[id] || id} (${n})`])],
            ...(roleFilter !== "client" ? [
              ["📋", dossierFilter, setDossierFilter, "Tous les dossiers",
               ETATS_DOSSIER.map(([id, libelle]) => [id, `${libelle} (${comptesDossier[id]})`])],
            ] : []),
          ].map(([icone, valeur, setValeur, libelleTout, options]) => (
            <select key={libelleTout} value={valeur} onChange={e => setValeur(e.target.value)}
              disabled={options.length === 0}
              style={{ padding:"6px 10px", borderRadius:10, fontSize:11, fontFamily:"inherit",
                border:`1px solid ${valeur !== "all" ? C.violet : "rgba(255,255,255,0.15)"}`,
                background: valeur !== "all" ? `${C.violet}22` : "#0D1B3E",
                color: options.length === 0 ? "rgba(255,255,255,0.25)" : (valeur !== "all" ? C.violet : "rgba(255,255,255,0.6)"),
                fontWeight: valeur !== "all" ? 700 : 400,
                cursor: options.length === 0 ? "default" : "pointer", outline:"none", maxWidth:200 }}>
              <option value="all">{icone} {libelleTout}</option>
              {options.map(([val, label]) => <option key={val} value={val}>{label}</option>)}
            </select>
          ))}
          {roleFilter !== "client" && (
            <div style={{ display:"flex", alignItems:"center", gap:4 }}>
              {[["min", tarifMin, setTarifMin], ["max", tarifMax, setTarifMax]].map(([borne, valeur, setValeur]) => (
                <input key={borne} type="text" inputMode="decimal" aria-label={`Taux horaire net ${borne === "min" ? "minimum" : "maximum"}`}
                  placeholder={borne === "min" ? "💶 €/h min" : "€/h max"} value={valeur} onChange={e => setValeur(e.target.value)}
                  style={{ width:92, padding:"6px 10px", borderRadius:10, fontSize:11, fontFamily:"inherit", outline:"none", boxSizing:"border-box",
                    border:`1px solid ${lireMontantSaisi(valeur) !== null ? C.violet : "rgba(255,255,255,0.15)"}`,
                    background: lireMontantSaisi(valeur) !== null ? `${C.violet}22` : "#0D1B3E",
                    color: lireMontantSaisi(valeur) !== null ? C.violet : "rgba(255,255,255,0.6)" }} />
              ))}
            </div>
          )}
          {filtresActifs && (
            <button onClick={razFiltres} style={{ padding:"6px 10px", borderRadius:10, border:"1px solid rgba(255,255,255,0.15)",
              background:"transparent", color:"rgba(255,255,255,0.5)", fontSize:11, cursor:"pointer", fontFamily:"inherit" }}>
              ✕ Effacer
            </button>
          )}
        </div>
      )}

      {!loading && (
        <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center", gap:8, marginBottom:10 }}>
          <div style={{ color:"rgba(255,255,255,0.4)", fontSize:11 }}>
            {filtered.length} compte{filtered.length > 1 ? "s" : ""}
            {filtered.length !== profiles.length ? ` sur ${profiles.length}` : ""}
          </div>
          <select value={tri} onChange={e => setTri(e.target.value)}
            style={{ padding:"5px 8px", borderRadius:10, fontSize:11, fontFamily:"inherit", border:"1px solid rgba(255,255,255,0.15)", background:"#0D1B3E", color:"rgba(255,255,255,0.7)", outline:"none" }}>
            <option value="recent">↓ Plus récents</option>
            <option value="nom">🔤 Nom, A → Z</option>
            <option value="prenom">🔤 Prénom, A → Z</option>
          </select>
        </div>
      )}

      {loading ? (
        <div style={{ textAlign:"center", color:"rgba(255,255,255,0.6)", padding:"32px 0", fontSize:13 }}>Chargement…</div>
      ) : filtered.length === 0 ? (
        <div style={{ textAlign:"center", color:"rgba(255,255,255,0.6)", padding:"32px 0", fontSize:13 }}>
          Aucun compte ne correspond{filtresActifs || search ? " aux filtres" : " à cette catégorie"}.
          {(filtresActifs || search) && (
            <div style={{ marginTop:10 }}>
              <button onClick={()=>{ razFiltres(); setSearch(""); }} style={{ padding:"7px 14px", borderRadius:10,
                border:`1px solid ${C.violet}`, background:`${C.violet}22`, color:C.violet, fontSize:12,
                cursor:"pointer", fontFamily:"inherit", fontWeight:600 }}>Tout afficher</button>
            </div>
          )}
        </div>
      ) : affiches.map(p => (
        <div key={p.id} style={{ background:"#0D1B3E", border:`1px solid rgba(255,255,255,0.07)`, borderRadius:14, padding:"14px 16px", marginBottom:10 }}>
          <div style={{ display:"flex", justifyContent:"space-between", alignItems:"flex-start", marginBottom:10 }}>
            <div style={{ flex:1, minWidth:0 }}>
              <div style={{ color:C.white, fontWeight:700, fontSize:14 }}>
                {p.prenom||p.nom ? `${p.prenom||""} ${p.nom||""}`.trim() : "Nom non renseigné"}
              </div>
              <div style={{ color:"rgba(255,255,255,0.6)", fontSize:11, marginTop:2 }}>
                {p.email || "Email non disponible"}
              </div>
              <div style={{ color:"rgba(255,255,255,0.6)", fontSize:10, marginTop:2 }}>
                {p.role==="prestataire"?"👷 Prestataire":"🏢 Client"} · {new Date(p.created_at).toLocaleDateString("fr-FR")}
              </div>
              {p.role==="prestataire" && tarifsAffiches(p) && (
                <div style={{ color:"rgba(255,255,255,0.75)", fontSize:11, marginTop:2 }}>
                  💶 {metierFilter !== "all" ? `${metierFilter} : ` : ""}{tarifsAffiches(p)}
                </div>
              )}
              {/* Accusé de réception automatique de l'inscription (api/_accuse_inscription.js) :
                  qu'Alexandre sache, sans ouvrir la base, s'il est bien parti. Les inscrits
                  d'avant le 29/09/2026 ont été marqués à la migration : ils l'avaient reçu
                  à la main. Tant qu'il n'est pas parti, le traitement automatique réessaie. */}
              {p.role==="prestataire" && p.status==="pending" && (
                p.accuse_inscription_at && new Date(p.created_at) < new Date("2026-09-29T00:00:00+02:00")
                  ? <div style={{ color:"rgba(255,255,255,0.6)", fontSize:10, marginTop:2 }}>📧 Inscrit avant l'envoi automatique : pas d'accusé envoyé par ALANE</div>
                  : p.accuse_inscription_at
                  ? <div style={{ color:C.success, fontSize:10, marginTop:2 }}>📧 Accusé d'inscription envoyé le {new Date(p.accuse_inscription_at).toLocaleString("fr-FR", { timeZone:"Europe/Paris", day:"2-digit", month:"2-digit", hour:"2-digit", minute:"2-digit" })}</div>
                  : <div style={{ color:"#F0B429", fontSize:10, marginTop:2 }}>⏳ Accusé d'inscription pas encore envoyé — nouvel essai automatique</div>
              )}
              {p.role==="prestataire" && docs[p.id] && (() => {
                const total = docs[p.id].length;
                const ok = docs[p.id].filter(d=>d.verified).length;
                return total > 0 ? (
                  <div style={{ marginTop:4, display:"flex", alignItems:"center", gap:6 }}>
                    <div style={{ height:4, flex:1, maxWidth:80, background:"rgba(255,255,255,0.1)", borderRadius:4, overflow:"hidden" }}>
                      <div style={{ height:"100%", width:`${(ok/total)*100}%`, background: ok===total ? C.success : C.accentGold, borderRadius:4, transition:"width 0.3s" }} />
                    </div>
                    <span style={{ fontSize:10, color: ok===total ? C.success : C.accentGold, fontWeight:700 }}>{ok}/{total} docs</span>
                  </div>
                ) : null;
              })()}
            </div>
            <div style={{ display:"flex", flexDirection:"column", alignItems:"flex-end", gap:6 }}>
              <div style={{ background:`${statusColor[p.status]||"#888"}22`, border:`1px solid ${statusColor[p.status]||"#888"}55`, borderRadius:8, padding:"3px 10px", color:statusColor[p.status]||"#888", fontSize:11, fontWeight:700 }}>
                {statusLabel[p.status]||p.status}
              </div>
              {p.blacklisted && (
                <div style={{ background:"rgba(242,94,94,0.18)", border:"1px solid rgba(242,94,94,0.6)", borderRadius:8, padding:"3px 10px", color:"#F25E5E", fontSize:10, fontWeight:700 }}>
                  ⚠️ Compte recréé
                </div>
              )}
              {p.trial_exhausted && (
                <div style={{ background:"rgba(242,94,94,0.15)", border:"1px solid rgba(242,94,94,0.4)", borderRadius:8, padding:"3px 10px", color:"#F25E5E", fontSize:10, fontWeight:700 }}>
                  🔒 Quota épuisé
                </div>
              )}
              <button onClick={()=>setExpanded(expanded===p.id?null:p.id)} style={{ fontSize:10, color:"rgba(255,255,255,0.6)", background:"none", border:"none", cursor:"pointer", fontFamily:"inherit" }}>
                {expanded===p.id?"▲ Masquer":"▼ Détails"}
              </button>
            </div>
          </div>

          {/* Détails étendus */}
          {expanded===p.id && (
            <div style={{ background:"rgba(255,255,255,0.03)", borderRadius:10, padding:"14px", marginBottom:10 }}>

              {/* ── Header section avec bouton modifier ── */}
              <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center", marginBottom:12, paddingBottom:10, borderBottom:"1px solid rgba(255,255,255,0.07)" }}>
                <span style={{ color:"rgba(255,255,255,0.6)", fontSize:11, fontWeight:700, textTransform:"uppercase", letterSpacing:0.5 }}>📋 Informations complètes</span>
                {editMode === p.id ? (
                  <div style={{ display:"flex", gap:8 }}>
                    <button onClick={()=>{ setEditMode(null); setEditResult(null); }} style={{ padding:"5px 12px", borderRadius:8, border:"1px solid rgba(255,255,255,0.2)", background:"transparent", color:"rgba(255,255,255,0.6)", fontSize:11, fontWeight:700, cursor:"pointer", fontFamily:"inherit" }}>Annuler</button>
                    <button onClick={()=>saveEdit(p.id)} disabled={editSaving} style={{ padding:"5px 14px", borderRadius:8, border:"none", background:C.violet, color:"#fff", fontSize:11, fontWeight:700, cursor:"pointer", fontFamily:"inherit", opacity:editSaving?0.6:1 }}>
                      {editSaving ? "Sauvegarde…" : "💾 Sauvegarder"}
                    </button>
                  </div>
                ) : (
                  <button onClick={()=>startEdit(p)} style={{ padding:"5px 12px", borderRadius:8, border:`1px solid ${C.violet}44`, background:"transparent", color:C.violet, fontSize:11, fontWeight:700, cursor:"pointer", fontFamily:"inherit" }}>✏️ Modifier</button>
                )}
              </div>
              {editResult === "ok" && <div style={{ fontSize:12, color:C.success, fontWeight:600, marginBottom:8 }}>✅ Modifications sauvegardées</div>}
              {editResult === "error" && <div style={{ fontSize:12, color:"#F25E5E", fontWeight:600, marginBottom:8 }}>❌ Erreur lors de la sauvegarde</div>}

              {editMode === p.id ? (
                /* ── MODE ÉDITION ── */
                <div>
                  <div style={{ color:"rgba(255,255,255,0.6)", fontSize:10, fontWeight:700, textTransform:"uppercase", letterSpacing:0.5, marginBottom:8 }}>Identité</div>
                  <div style={{ display:"grid", gridTemplateColumns:"1fr 1fr", gap:8, marginBottom:12 }}>
                    <FI label="Prénom" field="prenom" />
                    <FI label="Nom" field="nom" />
                  </div>

                  <div style={{ color:"rgba(255,255,255,0.6)", fontSize:10, fontWeight:700, textTransform:"uppercase", letterSpacing:0.5, marginBottom:8 }}>Contact & paiement</div>
                  <div style={{ marginBottom:12 }}>
                    <FI label="Téléphone" field="telephone" />
                    <FI label={p.rib_present ? `IBAN / RIB — enregistré, finit par ${p.rib_fin} (laisser vide pour le garder)` : "IBAN / RIB"} field="rib" />
                  </div>

                  <div style={{ color:"rgba(255,255,255,0.6)", fontSize:10, fontWeight:700, textTransform:"uppercase", letterSpacing:0.5, marginBottom:8 }}>Profil légal</div>
                  <div style={{ marginBottom:12 }}>
                    <FI label="Type de compte" field="type_compte" options={[["","— Non renseigné —"],["particulier","Particulier"],["professionnel","Professionnel"]]} />
                    <FI label="Nom de la société" field="societe_nom" />
                    {/* Réservé aux clients : saisi pour un prestataire, le numéro partait
                        dans `kbis`, que ni le compteur « Sans SIRET », ni la validation, ni
                        l'échéance URSSAF ne lisent — six SIRET ainsi perdus (19/11/2026).
                        Le SIRET d'un prestataire se saisit plus bas, « SIRET (14 chiffres) ». */}
                    {p.role !== "prestataire" && <FI label="SIRET de la société (client professionnel)" field="kbis" />}
                  </div>

                  {p.role === "prestataire" && <>
                    <div style={{ color:"rgba(255,255,255,0.6)", fontSize:10, fontWeight:700, textTransform:"uppercase", letterSpacing:0.5, marginBottom:8 }}>Activité professionnelle</div>
                    <div style={{ marginBottom:12 }}>
                      <FI label="Secteur" field="secteur" options={[["","— Non renseigné —"],["logistique","Logistique"],["restauration","Restauration"],["proprete","Propreté"],["commercial","Commercial"],["hotellerie","Hôtellerie"],["distribution","Distribution"],["divers","Divers"]]} />
                      <FI label="SIRET (14 chiffres)" field="siret" />
                      <FI label="Métier / Poste" field="metier" />
                      <FI label="Tarif net (€/h)" field="tarif_net" type="number" />
                      <FI label="Bio / Présentation" field="bio" type="textarea" />
                    </div>
                  </>}

                  {p.role === "client" && <>
                    <div style={{ color:"rgba(255,255,255,0.6)", fontSize:10, fontWeight:700, textTransform:"uppercase", letterSpacing:0.5, marginBottom:8 }}>Besoins</div>
                    <div style={{ marginBottom:12 }}>
                      <FI label="Fréquence des besoins" field="frequence_besoins" options={[["","— Non renseigné —"],["occasionnel","Occasionnel"],["regulier","Régulier"],["permanent","Permanent"]]} />
                      <FI label="Volume horaire (h/mois)" field="volume_horaire" type="number" />
                    </div>
                  </>}

                  <div style={{ color:"rgba(255,255,255,0.6)", fontSize:10, fontWeight:700, textTransform:"uppercase", letterSpacing:0.5, marginBottom:8 }}>Adresse</div>
                  <div style={{ marginBottom:12 }}>
                    <FI label="Rue / Adresse" field="rue" />
                    <div style={{ display:"grid", gridTemplateColumns:"1fr 1fr", gap:8 }}>
                      <FI label="Code postal" field="cp" />
                      <FI label="Ville" field="ville" />
                    </div>
                  </div>

                  <div style={{ color:"rgba(255,255,255,0.6)", fontSize:10, fontWeight:700, textTransform:"uppercase", letterSpacing:0.5, marginBottom:8 }}>Abonnement</div>
                  <div style={{ display:"grid", gridTemplateColumns:"1fr 1fr", gap:8, marginBottom:4 }}>
                    <FI label="Plan" field="plan_abonnement" options={[["free","Gratuit"],["premium","Premium"],["elite","Elite"]]} />
                    <FI label="Date de fin" field="subscription_end_date" type="date" />
                  </div>
                </div>
              ) : (
                /* ── MODE LECTURE ── */
                <div style={{ fontSize:12 }}>
                  <div>
                    <InfoRow icon="📧" label="Email" value={p.email} />
                    <InfoRow icon="📱" label="Tél" value={p.telephone} />
                    {/* L'IBAN n'arrive plus dans la liste : il se demande une
                        fiche à la fois, et la demande est tracée (RGPD art. 5.1.c). */}
                    <InfoRow icon="🏦" label="IBAN" mono value={
                      ibansReveles[p.id]
                        ? ibansReveles[p.id]
                        : p.rib_present
                          ? <span>
                              •••• {p.rib_fin}
                              <button onClick={()=>revelerIban(p.id)} disabled={ibanEnCours === p.id}
                                style={{ marginLeft:8, padding:"2px 8px", borderRadius:6, border:`1px solid ${C.violet}66`, background:"transparent", color:C.violet, fontSize:10, fontWeight:700, cursor:"pointer", fontFamily:"inherit" }}>
                                {ibanEnCours === p.id ? "…" : "Afficher"}
                              </button>
                            </span>
                          : null
                    } />
                    <div style={{ padding:"8px 0", borderBottom:`1px solid ${C.border}` }}>
                      <button onClick={()=>testerPush(p.id)} disabled={testEnCours === p.id}
                        style={{ padding:"6px 12px", borderRadius:8, border:`1px solid ${C.violet}66`, background:"transparent", color:C.violet, fontSize:11, fontWeight:700, cursor:"pointer", fontFamily:"inherit" }}>
                        {testEnCours === p.id ? "Envoi…" : "🔔 Tester les notifications"}
                      </button>
                      {testPush[p.id] && (
                        <div style={{ marginTop:8, fontSize:11, color:C.textSub, lineHeight:1.6 }}>
                          {(testPush[p.id].appareils || []).map((a, i) => (
                            <div key={i} style={{ color: a.statut === 201 || a.statut === 200 ? C.success : C.danger }}>
                              {a.service} — {a.lecture}
                            </div>
                          ))}
                          <div style={{ marginTop:4, color:C.textMuted }}>{testPush[p.id].diagnostic}</div>
                        </div>
                      )}
                    </div>
                    <InfoRow icon="👤" label="Type" value={p.type_compte === "professionnel" ? "Professionnel" : p.type_compte === "particulier" ? "Particulier" : p.type_compte} />
                    <InfoRow icon="🏢" label="Société" value={p.societe_nom} />
                    <InfoRow icon="📄" label="KBIS/SIRET" value={p.kbis} />
                    <InfoRow icon="🪪" label="AE SIRET" value={p.ae_siret || p.siret} />
                    <InfoRow icon="📣" label="A connu ALANE par" value={p.connu_par ? (LIBELLE_CONNAISSANCE[p.connu_par] || p.connu_par) : null} />
                    {p.role === "prestataire" && p.date_naissance && (
                      <InfoRow icon="🎂" label="Naissance" value={(() => {
                        const dob = new Date(p.date_naissance);
                        const today = new Date();
                        const age = today.getFullYear() - dob.getFullYear() - (today < new Date(today.getFullYear(), dob.getMonth(), dob.getDate()) ? 1 : 0);
                        return `${dob.toLocaleDateString("fr-FR")} (${age} ans)`;
                      })()} />
                    )}
                    {p.role === "prestataire" && <>
                      <InfoRow icon="🗂️" label="Secteur" value={p.secteur} />
                      <InfoRow icon="💼" label="Métier" value={p.metier} />
                      <InfoRow icon="💶" label="Tarif net" value={p.tarif_net ? `${formatMontant(p.tarif_net)}/h` : null} />
                      <InfoRow icon="📍" label="Adresse" value={[p.rue || p.adresse, p.cp || p.code_postal, p.ville].filter(Boolean).join(", ") || null} />
                      <InfoRow icon="🌐" label="Langues" value={Array.isArray(p.langues) ? p.langues.join(", ") : p.langues} />
                      <InfoRow icon="🎯" label="Rayon" value={p.zone_km ? `${p.zone_km} km` : null} />
                      <InfoRow icon="📊" label="Niveau" value={[p.niveau, p.experience_ans ? `${p.experience_ans} an${p.experience_ans > 1 ? "s" : ""} d'expérience` : null].filter(Boolean).join(" · ") || null} />
                      <InfoRow icon="🏷️" label="Statut" value={p.statut_pro} />
                      <InfoRow icon="📅" label="Disponibilités" value={(() => {
                        const jours = Array.isArray(p.dispon_jours) ? p.dispon_jours.join(", ") : null;
                        return [jours, p.dispo_immediat ? "disponible immédiatement" : null].filter(Boolean).join(" · ") || null;
                      })()} />
                      <InfoRow icon="🧰" label="Autres métiers" value={(() => {
                        if (!Array.isArray(p.metiers_list) || p.metiers_list.length <= 1) return null;
                        return p.metiers_list.map(m => m?.metier || m).filter(Boolean).join(", ");
                      })()} />
                      <InfoRow icon="⭐" label="Compétences" value={Array.isArray(p.competences) ? p.competences.join(", ") : p.competences} />
                      <InfoRow icon="📝" label="Bio" value={p.bio} />
                    </>}
                    {p.role === "client" && <>
                      <InfoRow icon="📍" label="Adresse" value={[p.adresse || p.rue, p.code_postal || p.cp, p.ville].filter(Boolean).join(", ") || null} />
                      <InfoRow icon="🔄" label="Fréquence" value={p.frequence_besoins} />
                      <InfoRow icon="⏱️" label="Volume" value={p.volume_horaire ? `${p.volume_horaire}h/mois` : null} />
                    </>}
                    <InfoRow icon="💳" label="Plan" value={p.plan_abonnement || "free"} />
                    <InfoRow icon="📅" label="Fin abonnement" value={p.subscription_end_date ? new Date(p.subscription_end_date).toLocaleDateString("fr-FR") : null} />
                  </div>
                  {p.role === "prestataire" && (
                    <div style={{ marginTop:10, background:"rgba(240,180,41,0.06)", border:"1px solid rgba(240,180,41,0.25)", borderRadius:10, padding:"10px 12px" }}>
                      <div style={{ color:"#F0B429", fontWeight:700, fontSize:12, marginBottom:8 }}>🔧 Forcer le plan (profiles + user_metadata)</div>
                      <div style={{ display:"flex", gap:6 }}>
                        {[["free","Gratuit","#8B8FA8"],["premium","Premium","#7C6FE0"],["elite","Élite","#F0B429"]].map(([plan,label,color])=>(
                          <button key={plan} disabled={planRepairSaving===p.id} onClick={async()=>{
                            setPlanRepairSaving(p.id);
                            const r = await boFetch({ action:"repair_plan", profileId:p.id, plan });
                            const result = await r.json().catch(()=>null);
                            await load();
                            setPlanRepairSaving(null);
                            if (r.ok && result?.success) {
                              showToast(`Plan "${plan}" appliqué ✓ — profiles + user_metadata mis à jour`);
                            } else {
                              showToast(`Erreur repair_plan: ${result?.error||"inconnu"} — ${result?.detail||""}`);
                            }
                          }} style={{ flex:1, padding:"7px 4px", borderRadius:8, border:`1.5px solid ${color}55`, background:`${color}18`, color, fontWeight:700, fontSize:11, cursor:"pointer", fontFamily:"inherit", opacity:planRepairSaving===p.id?0.5:1 }}>
                            {planRepairSaving===p.id?"…":label}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                  {p.role === "prestataire" && (() => {
                    // Offrir un abonnement (14/12/2026) : une formule payante ET une date
                    // de fin, sans prélèvement ; le prestataire est prévenu (notification,
                    // e-mail). Le serveur refuse s'il paie déjà chez Stripe. Voir
                    // finAbonnementOffert (api/_abonnement.js).
                    const choix = { plan:"premium", mois:1, ...(offre[p.id] || {}) };
                    const choisir = (k, v) => setOffre(o => ({ ...o, [p.id]: { ...choix, [k]: v } }));
                    const qui = [p.prenom, p.nom].filter(Boolean).join(" ") || p.email || "ce prestataire";
                    const formule = choix.plan === "elite" ? "Elite" : "Premium";
                    const offrir = async () => {
                      if (!await showConfirm(`Offrir la formule ${formule} pendant ${choix.mois} mois à ${qui} ?\n\nAucun paiement ne lui sera demandé. Il en est prévenu par notification et par e-mail, et repasse à l'offre gratuite à la fin de la période.`)) return;
                      setOffreEnvoi(p.id);
                      try {
                        const r = await boFetch({ action:"offrir_abonnement", profileId:p.id, plan:choix.plan, mois:choix.mois });
                        const j = await r.json().catch(() => ({}));
                        if (r.ok && j.success) {
                          const fin = new Date(`${j.fin}T12:00:00Z`).toLocaleDateString("fr-FR", { timeZone:"Europe/Paris" });
                          showToast(`🎁 ${formule} offert à ${qui} jusqu'au ${fin}${j.prolonge ? " (prolongé)" : ""}`, "success");
                          await load();
                        } else {
                          showToast(j.error || `L'abonnement n'a pas pu être offert (erreur ${r.status}).`, "error");
                        }
                      } catch (e) {
                        console.error("[offrir_abonnement]", e.message);
                        showToast("L'abonnement n'a pas pu être offert : problème de connexion.", "error");
                      }
                      setOffreEnvoi(null);
                    };
                    const bouton = (actif, couleur) => ({ flex:1, padding:"7px 4px", borderRadius:8, border:`1.5px solid ${actif ? couleur : "rgba(255,255,255,0.12)"}`, background: actif ? `${couleur}22` : "transparent", color: actif ? couleur : "rgba(255,255,255,0.5)", fontWeight:700, fontSize:11, cursor:"pointer", fontFamily:"inherit" });
                    return (
                      <div style={{ marginTop:10, background:"rgba(124,111,224,0.07)", border:"1px solid rgba(124,111,224,0.3)", borderRadius:10, padding:"10px 12px" }}>
                        <div style={{ color:"#A99EF5", fontWeight:700, fontSize:12, marginBottom:8 }}>🎁 Offrir un abonnement</div>
                        <div style={{ display:"flex", gap:6, marginBottom:6 }}>
                          {[["premium","Premium","#7C6FE0"],["elite","Elite","#F0B429"]].map(([plan, label, couleur]) => (
                            <button key={plan} onClick={() => choisir("plan", plan)} style={bouton(choix.plan === plan, couleur)}>{label}</button>
                          ))}
                        </div>
                        <div style={{ display:"flex", flexWrap:"wrap", gap:6, marginBottom:8 }}>
                          {[1, 3, 6, 12].map(m => (
                            <button key={m} onClick={() => choisir("mois", m)} style={{ ...bouton(choix.mois === m, "#A99EF5"), flex:"1 0 60px", whiteSpace:"nowrap" }}>{m} mois</button>
                          ))}
                        </div>
                        <button disabled={offreEnvoi === p.id} onClick={offrir} style={{ width:"100%", padding:"8px 10px", borderRadius:8, border:"none", background:"#7C6FE0", color:"#fff", fontWeight:800, fontSize:12, cursor: offreEnvoi === p.id ? "default" : "pointer", fontFamily:"inherit", opacity: offreEnvoi === p.id ? 0.6 : 1 }}>
                          {offreEnvoi === p.id ? "Envoi…" : `Offrir ${formule} — ${choix.mois} mois`}
                        </button>
                        <div style={{ color:"rgba(255,255,255,0.5)", fontSize:10, marginTop:6, lineHeight:1.5 }}>
                          Sans paiement. S'il a déjà la même formule offerte, elle est prolongée. Refusé s'il paie déjà un abonnement.
                        </div>
                      </div>
                    );
                  })()}
                  {p.role === "client" && (
                    <div style={{ marginTop:10, background:"rgba(16,217,143,0.06)", border:"1px solid rgba(16,217,143,0.2)", borderRadius:10, padding:"10px 12px" }}>
                      <div style={{ color:C.success, fontWeight:700, fontSize:12, marginBottom:8 }}>💰 Cashback client</div>
                      <div style={{ color:C.textSub, fontSize:12, marginBottom:8 }}>Solde actuel : <strong style={{ color:C.success }}>{formatMontant(p.cashback_balance||0)}</strong></div>
                      <div style={{ display:"flex", gap:6, alignItems:"center", flexWrap:"wrap" }}>
                        <input type="text" inputMode="decimal" placeholder="Montant (ex: 5 ou -2)" value={cashbackAdj[p.id]?.delta||""} onChange={e=>setCashbackAdj(a=>({...a,[p.id]:{...a[p.id],delta:e.target.value}}))
                        } style={{ width:120, padding:"6px 10px", borderRadius:8, border:`1px solid ${C.border}`, background:"rgba(255,255,255,0.05)", color:C.text, fontSize:12, fontFamily:"inherit" }} />
                        <input type="text" placeholder="Motif (optionnel)" value={cashbackAdj[p.id]?.reason||""} onChange={e=>setCashbackAdj(a=>({...a,[p.id]:{...a[p.id],reason:e.target.value}}))} style={{ flex:1, minWidth:100, padding:"6px 10px", borderRadius:8, border:`1px solid ${C.border}`, background:"rgba(255,255,255,0.05)", color:C.text, fontSize:12, fontFamily:"inherit" }} />
                        <button disabled={cashbackSaving===p.id||!cashbackAdj[p.id]?.delta} onClick={async()=>{
                          // Confirmation explicite, et le résultat est lu (décision D6,
                          // 14/10/2026) : l'ajustement partait au premier clic, et un
                          // refus du serveur ne s'affichait pas.
                          const delta = parseFloat(String(cashbackAdj[p.id]?.delta||"").replace(",","."));
                          if (!Number.isFinite(delta) || delta === 0) { showToast("Montant invalide : positif pour créditer, négatif pour retirer.", "error"); return; }
                          const qui = [p.prenom, p.nom].filter(Boolean).join(" ") || p.email || "ce client";
                          const solde = Number(p.cashback_balance || 0);
                          const apres = Math.round((solde + delta) * 100) / 100;
                          if (apres < 0) { showToast(`Le retrait dépasse le solde de ${qui} (${formatMontant(solde)}).`, "error"); return; }
                          if (!await showConfirm(`${delta > 0 ? `Créditer ${formatMontant(delta)} de cashback à` : `Retirer ${formatMontant(-delta)} du cashback de`} ${qui} ?\n\nSolde : ${formatMontant(solde)} → ${formatMontant(apres)}. Le client en est prévenu.`)) return;
                          setCashbackSaving(p.id);
                          try {
                            const res = await boFetch({ action:"adjust_cashback", profileId:p.id, delta, reason:cashbackAdj[p.id]?.reason||"" });
                            const j = await res.json().catch(() => ({}));
                            if (res.ok && j.ok) {
                              const nouveau = Number.isFinite(Number(j.solde)) ? Number(j.solde) : apres;
                              setCashbackAdj(a=>({...a,[p.id]:{delta:"",reason:""}}));
                              setProfiles(ps=>ps.map(x=>x.id===p.id?{...x,cashback_balance:nouveau}:x));
                              showToast(`Cashback de ${qui} : ${formatMontant(nouveau)}.`);
                            } else showToast(j.error || `Ajustement refusé (${res.status}) : rien n'a été modifié.`, "error");
                          } catch (e) { showToast(e?.message || "Erreur réseau : rien n'a été modifié.", "error"); }
                          setCashbackSaving(null);
                        }} style={{ padding:"6px 12px", borderRadius:8, border:"none", background:C.success, color:"#fff", fontWeight:700, fontSize:11, cursor:"pointer", fontFamily:"inherit", opacity:cashbackSaving===p.id?0.5:1 }}>
                          {cashbackSaving===p.id?"…":"Appliquer"}
                        </button>
                      </div>
                    </div>
                  )}
                  {p.role === "prestataire" && p.bio && (
                    <div style={{ marginTop:8, padding:"8px 10px", background:"rgba(255,255,255,0.04)", borderRadius:8 }}>
                      <div style={{ color:"rgba(255,255,255,0.6)", fontSize:10, fontWeight:600, marginBottom:4 }}>BIO</div>
                      <div style={{ color:"rgba(255,255,255,0.7)", lineHeight:1.6 }}>{p.bio}</div>
                    </div>
                  )}
                  {p.role === "prestataire" && Array.isArray(p.competences) && p.competences.length > 0 && (
                    <div style={{ marginTop:8 }}>
                      <div style={{ color:"rgba(255,255,255,0.6)", fontSize:10, fontWeight:600, marginBottom:4 }}>COMPÉTENCES</div>
                      <div style={{ display:"flex", flexWrap:"wrap", gap:4 }}>
                        {p.competences.map((c, i) => (
                          <span key={i} style={{ background:"rgba(124,111,224,0.15)", border:"1px solid rgba(124,111,224,0.3)", borderRadius:6, padding:"2px 8px", color:C.violet, fontSize:10, fontWeight:600 }}>{c}</span>
                        ))}
                      </div>
                    </div>
                  )}
                  {p.role === "client" && Array.isArray(p.secteurs_besoins) && p.secteurs_besoins.length > 0 && (
                    <div style={{ marginTop:8 }}>
                      <div style={{ color:"rgba(255,255,255,0.6)", fontSize:10, fontWeight:600, marginBottom:4 }}>SECTEURS RECHERCHÉS</div>
                      <div style={{ display:"flex", flexWrap:"wrap", gap:4 }}>
                        {p.secteurs_besoins.map((s, i) => (
                          <span key={i} style={{ background:"rgba(240,180,41,0.12)", border:"1px solid rgba(240,180,41,0.3)", borderRadius:6, padding:"2px 8px", color:"#F0B429", fontSize:10, fontWeight:600 }}>{s}</span>
                        ))}
                      </div>
                    </div>
                  )}
                  {p.role === "client" && Array.isArray(p.metiers_besoins) && p.metiers_besoins.length > 0 && (
                    <div style={{ marginTop:8 }}>
                      <div style={{ color:"rgba(255,255,255,0.6)", fontSize:10, fontWeight:600, marginBottom:4 }}>MÉTIERS RECHERCHÉS</div>
                      <div style={{ display:"flex", flexWrap:"wrap", gap:4 }}>
                        {p.metiers_besoins.map((m, i) => (
                          <span key={i} style={{ background:"rgba(124,111,224,0.12)", border:"1px solid rgba(124,111,224,0.3)", borderRadius:6, padding:"2px 8px", color:C.violet, fontSize:10, fontWeight:600 }}>{m}</span>
                        ))}
                      </div>
                    </div>
                  )}
                  {p.role === "client" && Array.isArray(p.lieux_intervention) && p.lieux_intervention.length > 0 && (
                    <div style={{ marginTop:8 }}>
                      <div style={{ color:"rgba(255,255,255,0.6)", fontSize:10, fontWeight:600, marginBottom:4 }}>LIEUX D'INTERVENTION</div>
                      {p.lieux_intervention.map((l, i) => (
                        <div key={i} style={{ color:"rgba(255,255,255,0.7)", fontSize:11, marginBottom:2 }}>
                          📍 {[l.adresse, l.codePostal, l.ville].filter(Boolean).join(", ")}
                        </div>
                      ))}
                    </div>
                  )}
                  {!p.telephone && !p.rib && !p.societe_nom && !p.kbis && !p.secteur && !p.adresse && !p.frequence_besoins && (
                    <div style={{ color:"rgba(255,255,255,0.6)" }}>Aucune donnée supplémentaire</div>
                  )}
                </div>
              )}

              {/* ── Documents uploadés (prestataires uniquement) ── */}
              {p.role === "prestataire" && (
                <div style={{ marginTop:12, paddingTop:10, borderTop:"1px solid rgba(255,255,255,0.07)" }}>
                  {/* En-tête section docs */}
                  <div style={{ display:"flex", alignItems:"center", justifyContent:"space-between", marginBottom:10 }}>
                    <span style={{ color:"rgba(255,255,255,0.6)", fontSize:11, fontWeight:700, textTransform:"uppercase", letterSpacing:0.5 }}>
                      📂 Documents
                      {docs[p.id] && ` (${docs[p.id].filter(d=>d.verified).length}/${docs[p.id].length} validés)`}
                    </span>
                    <div style={{ display:"flex", gap:6 }}>
                      {docsLoading[p.id] && <span style={{ fontSize:10, color:"rgba(255,255,255,0.6)" }}>Chargement…</span>}
                      {/* La photo de profil vient de user_metadata, pas de la table
                          `documents` : elle n'est pas validable. Sans l'exclure ici, le
                          bouton s'affichait alors qu'il n'y avait rien à valider, et un
                          clic ne produisait rien du tout. */}
                      {docs[p.id] && docs[p.id].some(d=>!d.verified && !d.isVirtual) && (
                        <button onClick={()=>handleVerifyAllDocs(p.id)} disabled={validatingAll===p.id} style={{ fontSize:10, color:C.success, fontWeight:700, background:`${C.success}15`, border:`1px solid ${C.success}44`, borderRadius:6, padding:"4px 10px", cursor:"pointer", fontFamily:"inherit", opacity:validatingAll===p.id?0.5:1 }}>
                          {validatingAll===p.id ? "Validation…" : "✓ Tout valider"}
                        </button>
                      )}
                      {docs[p.id] && <button onClick={()=>{ setDocs(d=>({...d,[p.id]:undefined})); loadDocs(p.id); }} style={{ fontSize:10, color:"rgba(255,255,255,0.6)", background:"none", border:"none", cursor:"pointer", fontFamily:"inherit" }}>🔄</button>}
                    </div>
                  </div>

                  {/* Références d'expérience (09/11/2026), chargées avec les pièces. */}
                  {docs[p.id] && <ReferencesBO profileId={p.id} />}

                  {/* Checklist docs requis */}
                  {docs[p.id] && (() => {
                    const REQ = p.role === "client" && p.type_compte === "entreprise"
                      ? [
                          { type:"kbis",    label:"KBIS / Sirene",    icon:"🏢" },
                          { type:"rib",     label:"RIB entreprise",   icon:"🏦" },
                          { type:"cni",     label:"CNI du gérant",    icon:"🪪" },
                          { type:"tva",     label:"Attestation TVA",  icon:"📋" },
                        ]
                      : [
                          { type:"photo",   label:"Photo de profil",      icon:"📸" },
                          { type:"cni",     label:"Pièce d'identité",     icon:"🪪" },
                          { type:"kbis",    label:"KBIS / SIRET",         icon:"🏢" },
                          { type:"urssaf",  label:"Attestation URSSAF",   icon:"🏛️" },
                          { type:"rib",     label:"RIB / IBAN",           icon:"💳" },
                          { type:"domicile",label:"Justificatif domicile",icon:"🏠" },
                          { type:"rc_pro",  label:"RC Professionnelle",   icon:"🛡️" },
                        ];
                    const uploaded = docs[p.id].map(d=>d.type);
                    const missing = REQ.filter(r => !uploaded.includes(r.type));
                    if (!missing.length) return null;
                    return (
                      <div style={{ background:"rgba(240,180,41,0.06)", border:"1px solid rgba(240,180,41,0.2)", borderRadius:8, padding:"8px 12px", marginBottom:10 }}>
                        <div style={{ color:C.accentGold, fontSize:10, fontWeight:700, marginBottom:6 }}>⚠️ Documents manquants</div>
                        <div style={{ display:"flex", flexWrap:"wrap", gap:6 }}>
                          {missing.map(r => (
                            <span key={r.type} style={{ fontSize:10, color:"rgba(255,255,255,0.6)", background:"rgba(255,255,255,0.05)", borderRadius:6, padding:"2px 8px" }}>{r.icon} {r.label}</span>
                          ))}
                        </div>
                      </div>
                    );
                  })()}

                  {docs[p.id] && docs[p.id].length === 0 && <div style={{ fontSize:11, color:"rgba(255,255,255,0.6)", marginBottom:8 }}>Aucun document uploadé</div>}
                  {docs[p.id] && docs[p.id].map(doc => {
                    const DOC_ICON = DOC_ICONS;
                    const DOC_LABEL = DOC_LABELS;
                    const isImg = doc.signedUrl && /\.(png|jpe?g|gif|webp)(\?|$)/i.test(doc.signedUrl);
                    // Sur un écran de téléphone, le libellé était comprimé au point de se
                    // couper au milieu d'un mot (« RC » / « Pro ») juste à côté des
                    // boutons, rendant la ligne illisible. La ligne peut désormais passer
                    // à la ligne : les boutons descendent sous le libellé plutôt que de
                    // l'écraser, et le libellé s'abrège proprement.
                    return (
                      <div key={doc.id} onClick={doc.signedUrl ? ()=>setPreviewDoc({ url:doc.signedUrl, isImg, label:DOC_LABEL[doc.type]||doc.type, icon:DOC_ICON[doc.type]||"📄", ...pieceEnRegard(doc, docs[p.id]) }) : undefined} style={{ display:"flex", alignItems:"center", flexWrap:"wrap", rowGap:6, gap:8, padding:"8px 10px", background:"rgba(255,255,255,0.04)", borderRadius:8, marginBottom:5, border:`1px solid ${doc.verified?"rgba(34,197,94,0.2)":"rgba(255,255,255,0.06)"}`, cursor:doc.signedUrl?"pointer":"default" }}>
                        <span style={{ fontSize:16, flexShrink:0 }}>{DOC_ICON[doc.type]||"📄"}</span>
                        <div style={{ flex:"1 1 130px", minWidth:0 }}>
                          <div style={{ fontSize:11, color:"rgba(255,255,255,0.85)", fontWeight:600, whiteSpace:"nowrap", overflow:"hidden", textOverflow:"ellipsis" }}>{DOC_LABEL[doc.type]||doc.type}</div>
                          <div style={{ fontSize:10, color: doc.verified ? C.success : C.accentGold, fontWeight:700, marginTop:1 }}>{doc.verified ? "✓ Vérifié" : "⏳ En attente"}</div>
                          {/* Métier réglementé ajouté après la vérification : la
                              pièce doit porter ce titre, et être revalidée. Le
                              métier reste fermé d'ici là (peutExercer). */}
                          {doc.verified && doc.titres_a_verifier?.length > 0 && (
                            <div style={{ fontSize:10, marginTop:2, fontWeight:700, color:C.accentGold, whiteSpace:"normal" }}>
                              ⚠️ À revérifier : {doc.titres_a_verifier.map(t => `${t.titre} (${t.metiers.join(", ")})`).join(" ; ")}
                            </div>
                          )}
                          {/* La péremption. Un vrai document devenu caduc est le
                              risque le plus concret d'un dossier : personne ne
                              rouvre jamais une pièce validée. */}
                          {doc.expiration && (
                            <div style={{ fontSize:10, marginTop:2, fontWeight:700, color:
                              doc.expiration.etat === "valide" ? "rgba(255,255,255,0.45)"
                              : doc.expiration.etat === "bientot" ? C.accentGold : C.danger }}>
                              {doc.expiration.etat === "valide"   && `valide ${doc.expiration.jours} j`}
                              {doc.expiration.etat === "bientot"  && `⏳ expire dans ${doc.expiration.jours} j`}
                              {doc.expiration.etat === "expire"   && `⚠️ expiré depuis ${-doc.expiration.jours} j`}
                              {doc.expiration.etat === "suspendable" && `⛔ expiré depuis ${-doc.expiration.jours} j — accès retiré`}
                            </div>
                          )}
                          {!doc.expiration && doc.regleValidite && doc.regleValidite.mois !== null && !doc.isVirtual && (
                            <div style={{ fontSize:10, marginTop:2, color:C.accentGold }}>date d'expiration à renseigner</div>
                          )}
                        </div>
                        <div onClick={e=>e.stopPropagation()} style={{ display:"flex", gap:5, flexShrink:0, marginLeft:"auto" }}>
                          {doc.signedUrl && (
                            <a href={doc.signedUrl} download target="_blank" rel="noopener noreferrer" style={{ fontSize:10, color:"rgba(255,255,255,0.6)", fontWeight:700, background:"rgba(255,255,255,0.07)", border:"1px solid rgba(255,255,255,0.1)", borderRadius:6, padding:"4px 8px", cursor:"pointer", textDecoration:"none", display:"inline-block" }}>⬇</a>
                          )}
                          {(!doc.verified || doc.titres_a_verifier?.length > 0) && !doc.isVirtual && (
                            <button title={doc.verified ? "La pièce porte bien les titres à revérifier : valider" : "Valider"} onClick={()=>handleVerifyDoc(p.id, doc.id, doc.type)} disabled={docVerifying===doc.id||validatingAll===p.id} style={{ fontSize:10, color:C.success, fontWeight:700, background:`${C.success}15`, border:`1px solid ${C.success}44`, borderRadius:6, padding:"4px 10px", cursor:"pointer", fontFamily:"inherit", opacity:(docVerifying===doc.id||validatingAll===p.id)?0.5:1 }}>
                              {docVerifying===doc.id ? "…" : "✓"}
                            </button>
                          )}
                          {!doc.isVirtual && (
                            <button title="Refuser ce document" onClick={()=>handleRejectDoc(p.id, doc.id, DOC_LABEL[doc.type]||doc.type)} disabled={docVerifying===doc.id||validatingAll===p.id} style={{ fontSize:10, color:C.danger, fontWeight:700, background:`${C.danger}15`, border:`1px solid ${C.danger}44`, borderRadius:6, padding:"4px 10px", cursor:"pointer", fontFamily:"inherit", opacity:(docVerifying===doc.id||validatingAll===p.id)?0.5:1 }}>
                              ✕
                            </button>
                          )}
                          {/* Le service OFFICIEL de vérification, à côté de la
                              pièce. Trois existent, gratuits, et personne ne s'en
                              servait faute de savoir qu'ils existent : le code de
                              sécurité d'une attestation URSSAF, la validité d'une
                              carte CNAPS, le QR code des diplômes. Regarder le PDF
                              ne distingue pas une vraie attestation d'une
                              reconstitution graphique ; eux, si. */}
                          {doc.verification && (
                            <a href={doc.verification.url} target="_blank" rel="noopener noreferrer"
                               title={doc.verification.mode}
                               style={{ fontSize:10, color:C.violet, fontWeight:700, background:`${C.violet}18`, border:`1px solid ${C.violet}55`, borderRadius:6, padding:"4px 8px", textDecoration:"none", whiteSpace:"nowrap" }}>
                              🔎 {doc.verification.nom}
                            </a>
                          )}
                          {doc.verification?.autre && (
                            <a href={doc.verification.autre.url} target="_blank" rel="noopener noreferrer"
                               style={{ fontSize:10, color:C.violet, fontWeight:700, background:`${C.violet}18`, border:`1px solid ${C.violet}55`, borderRadius:6, padding:"4px 8px", textDecoration:"none", whiteSpace:"nowrap" }}>
                              🔎 {doc.verification.autre.nom}
                            </a>
                          )}
                          {/* La référence donnée par le prestataire (09/11/2026) : du
                              texte à recopier dans le service officiel, jamais un lien. */}
                          {doc.reference_verification && (
                            <button onClick={()=>{ navigator.clipboard?.writeText(doc.reference_verification).then(()=>showToast("Référence copiée", "success"), e=>console.error("[bo] copie de la référence :", e?.message)); }}
                              title="Copier, puis coller dans le service officiel"
                              style={{ fontSize:10, color:"rgba(255,255,255,0.85)", fontWeight:700, background:"rgba(255,255,255,0.07)", border:"1px solid rgba(255,255,255,0.2)", borderRadius:6, padding:"4px 8px", cursor:"pointer", fontFamily:"monospace" }}>
                              Réf. : {doc.reference_verification} 📋
                            </button>
                          )}
                          {!doc.isVirtual && doc.regleValidite && doc.regleValidite.mois !== null && (
                            <input type="date" defaultValue={doc.expires_at ? String(doc.expires_at).slice(0,10) : ""}
                              title={doc.regleValidite.note || "Date de fin de validité"}
                              onChange={e=>handleSetExpiration(p.id, doc.id, e.target.value)}
                              style={{ fontSize:10, color:"rgba(255,255,255,0.8)", background:"rgba(255,255,255,0.07)", border:"1px solid rgba(255,255,255,0.15)", borderRadius:6, padding:"3px 6px", fontFamily:"inherit", colorScheme:"dark" }} />
                          )}
                          {doc.verified && <span style={{ fontSize:14 }}>✅</span>}
                        </div>
                      </div>
                    );
                  })}
                  {/* Bouton valider l'accès aux prestations */}
                  <div style={{ marginTop:10, paddingTop:10, borderTop:"1px solid rgba(255,255,255,0.07)" }}>
                    {p.missions_enabled === true ? (
                      <div style={{ display:"flex", alignItems:"center", gap:10 }}>
                        <div style={{ padding:"9px 14px", borderRadius:10, background:`${C.success}15`, border:`1px solid ${C.success}44`, color:C.success, fontWeight:700, fontSize:12, display:"inline-block" }}>✅ Prestations activées</div>
                        <button onClick={()=>handleAction(p.id,"disable_missions")} disabled={!!actioning} style={{ padding:"7px 14px", borderRadius:10, border:`1px solid rgba(240,80,80,0.4)`, background:"rgba(240,80,80,0.1)", color:"#F25E5E", fontWeight:700, fontSize:12, cursor:"pointer", fontFamily:"inherit", opacity:actioning?0.5:1 }}>
                          {actioning===p.id+"disable_missions" ? "…" : "🚫 Désactiver"}
                        </button>
                      </div>
                    ) : (() => {
                      // Les deux mandats conditionnent l'ouverture de l'accès
                      // (CGPS art. 7.2). Le serveur refuse de toute façon, mais
                      // un bouton qui échoue une fois sur deux sans qu'on sache
                      // pourquoi use la confiance qu'on a dans l'écran : la
                      // raison est écrite avant le clic.
                      const sansFact = !p.mandat_facturation_at;
                      const sansEnc  = !p.mandat_encaissement_at;
                      // CV obligatoire (29/09/2026) : le serveur refuse sans lui.
                      // L'absence d'expérience dans le métier, elle, se regarde
                      // avant de valider, mais ne bloque pas.
                      const cvManques = Array.isArray(p.cv_manques) ? p.cv_manques : [];
                      const sansExp   = Array.isArray(p.metiers_sans_experience) ? p.metiers_sans_experience : [];
                      // Pièces obligatoires non validées (30/09/2026) : le serveur refuse sans elles.
                      const piecesAValider = Array.isArray(p.pieces_a_valider) ? p.pieces_a_valider : [];
                      const bloque   = sansFact || sansEnc || cvManques.length > 0 || piecesAValider.length > 0;
                      return (
                        <>
                          {piecesAValider.length > 0 && (
                            <div style={{ background:"rgba(242,94,94,0.10)", border:"1px solid rgba(242,94,94,0.4)", borderRadius:10, padding:"9px 12px", marginBottom:8, fontSize:11.5, color:C.text, lineHeight:1.6 }}>
                              ⛔ Pièces à valider : {piecesAValider.join(", ")}.
                              <br />L'accès ne peut pas être ouvert avant : validez-les dans l'onglet Documents, ou attendez leur dépôt.
                            </div>
                          )}
                          {cvManques.length > 0 && (
                            <div style={{ background:"rgba(242,94,94,0.10)", border:"1px solid rgba(242,94,94,0.4)", borderRadius:10, padding:"9px 12px", marginBottom:8, fontSize:11.5, color:C.text, lineHeight:1.6 }}>
                              ⛔ CV incomplet : il manque {cvManques.join(", ")}.
                              <br />Le prestataire le complète depuis son profil, rubrique « Mon parcours ». L'accès ne peut pas être ouvert avant.
                            </div>
                          )}
                          {sansExp.length > 0 && (
                            <div style={{ background:"rgba(240,180,41,0.12)", border:"1px solid rgba(240,180,41,0.4)", borderRadius:10, padding:"9px 12px", marginBottom:8, fontSize:11.5, color:C.text, lineHeight:1.6 }}>
                              ⚠️ Aucune expérience dans son CV pour : « {sansExp.join(" », « ")} ».
                              <br />Vérifiez son parcours avant d'ouvrir l'accès. Cet avertissement ne bloque pas : un débutant peut être sérieux.
                            </div>
                          )}
                          {(sansFact || sansEnc) && (
                            <div style={{ background:"rgba(240,180,41,0.12)", border:"1px solid rgba(240,180,41,0.4)", borderRadius:10, padding:"9px 12px", marginBottom:8, fontSize:11.5, color:C.text, lineHeight:1.6 }}>
                              ⚠️ Mandat{sansFact && sansEnc ? "s" : ""} manquant{sansFact && sansEnc ? "s" : ""} :{" "}
                              {[sansFact && "facturation", sansEnc && "encaissement"].filter(Boolean).join(" et ")}.
                              <br />Le prestataire les accepte depuis son espace, onglet Revenus. L'accès ne peut pas être ouvert avant.
                            </div>
                          )}
                          <button onClick={()=>handleAction(p.id,"enable_missions")} disabled={!!actioning || bloque}
                            title={bloque ? (sansFact || sansEnc ? "Mandats non acceptés par le prestataire" : piecesAValider.length > 0 ? "Pièces à valider" : "CV incomplet") : ""}
                            style={{ padding:"9px 18px", borderRadius:10, border:"none", background:bloque?"rgba(255,255,255,0.08)":C.success, color:bloque?C.textMuted:"#fff", fontWeight:700, fontSize:13, cursor:bloque?"not-allowed":"pointer", fontFamily:"inherit", opacity:actioning?0.5:1 }}>
                            {actioning===p.id+"enable_missions" ? "…" : "✅ Activer l'accès aux prestations"}
                          </button>
                        </>
                      );
                    })()}
                  </div>
                </div>
              )}

              {/* ── Vérification IBAN/SIRET ── */}
              {(p.rib || p.kbis) && (
                <div style={{ marginTop:10, paddingTop:10, borderTop:"1px solid rgba(255,255,255,0.07)" }}>
                  <button onClick={()=>handleVerify(p)} disabled={verifying===p.id} style={{ padding:"7px 14px", borderRadius:10, border:"1px solid rgba(124,111,224,0.4)", background:"rgba(124,111,224,0.1)", color:C.violet, fontSize:12, fontWeight:700, cursor:"pointer", fontFamily:"inherit", opacity:verifying===p.id?0.6:1 }}>
                    {verifying===p.id ? "Vérification…" : "🔍 Vérifier IBAN / SIRET"}
                  </button>
                  {verifs[p.id] && (
                    <div style={{ marginTop:10, fontSize:12, lineHeight:1.8 }}>
                      {verifs[p.id].iban && (
                        <div style={{ marginBottom:4 }}>
                          <span style={{ color:verifs[p.id].iban.valid ? C.success : "#F25E5E", fontWeight:700 }}>
                            {verifs[p.id].iban.valid ? "✅" : "❌"} IBAN
                          </span>
                          {!verifs[p.id].iban.valid && <span style={{ color:"#F25E5E", marginLeft:6 }}>{verifs[p.id].iban.error}</span>}
                          {verifs[p.id].iban.valid && <span style={{ color:C.success, marginLeft:6 }}>Valide</span>}
                        </div>
                      )}
                      {verifs[p.id].siret && (
                        <div>
                          <span style={{ color:verifs[p.id].siret.valid && verifs[p.id].siret.exists !== false ? C.success : "#F25E5E", fontWeight:700 }}>
                            {verifs[p.id].siret.valid && verifs[p.id].siret.exists !== false ? "✅" : "❌"} SIRET
                          </span>
                          {verifs[p.id].siret.error && <span style={{ color:"#F25E5E", marginLeft:6 }}>{verifs[p.id].siret.error}</span>}
                          {verifs[p.id].siret.nom && <span style={{ color:C.success, marginLeft:6 }}>{verifs[p.id].siret.nom}</span>}
                          {verifs[p.id].siret.statut && <span style={{ color:verifs[p.id].siret.actif ? C.success : "#F25E5E", marginLeft:6 }}>— {verifs[p.id].siret.statut}</span>}
                          {verifs[p.id].siret.siege && <span style={{ color:"rgba(255,255,255,0.6)", marginLeft:6 }}>({verifs[p.id].siret.siege})</span>}
                          {verifs[p.id].siret.apiError && <span style={{ color:"rgba(255,255,255,0.6)", marginLeft:6 }}>{verifs[p.id].siret.apiError}</span>}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          <div style={{ display:"flex", gap:8, flexWrap:"wrap" }}>
            {p.status==="pending" && <>
              <button onClick={()=>handleAction(p.id,"approve")} disabled={!!actioning} style={{ flex:1, padding:"9px", borderRadius:10, border:"none", background:`${C.success}22`, color:C.success, fontWeight:700, fontSize:12, cursor:"pointer", fontFamily:"inherit", opacity:actioning?0.5:1 }}>
                {actioning===p.id+"approve" ? "…" : "✅ Approuver"}
              </button>
              <button onClick={()=>handleAction(p.id,"reject")} disabled={!!actioning} style={{ flex:1, padding:"9px", borderRadius:10, border:"none", background:"rgba(242,94,94,0.12)", color:"#F25E5E", fontWeight:700, fontSize:12, cursor:"pointer", fontFamily:"inherit", opacity:actioning?0.5:1 }}>
                {actioning===p.id+"reject" ? "…" : "❌ Refuser"}
              </button>
            </>}
            {p.status==="approved" && (<>
              <button onClick={async()=>{ const reason=await showPrompt("Motif de la suspension — OBLIGATOIRE, il est communiqué à l'intéressé qui doit pouvoir le contester (CGPS art. 16.2) :","Motif..."); if(reason===null) return; setActioning(p.id+"suspend"); try { const r = await boFetch({ action:"suspend", profileId:p.id, reason:reason||"" }); const j = await r.json().catch(()=>({})); if (r.ok) { setProfiles(ps=>ps.map(x=>x.id===p.id?{...x,status:"suspended"}:x)); const echecs = Array.isArray(j.echecs) ? j.echecs : []; const demarrees = Array.isArray(j.enCoursDemarrees) ? j.enCoursDemarrees : []; if (echecs.length || demarrees.length) showToast(`Compte suspendu. ${j.annulees||0} prestation(s) annulée(s) et remboursée(s).${echecs.length ? ` ⚠️ ${echecs.length} n'ont pas pu l'être : ${echecs.map(e=>e.message).join(" ")}` : ""}${demarrees.length ? ` ⚠️ ${demarrees.length} déjà démarrée(s), laissée(s) en place : à suivre.` : ""}`, "error"); else if (j.annulees) showToast(`Compte suspendu. ${j.annulees} prestation(s) à venir annulée(s), clients remboursés et prévenus.`); } else showToast(j.error || `Suspension refusée (${r.status})`, "error"); } catch(e) { showToast(e?.message || "Erreur réseau", "error"); } setActioning(null); }} disabled={!!actioning} style={{ padding:"9px 14px", borderRadius:10, border:"1px solid rgba(255,165,0,0.3)", background:"rgba(255,165,0,0.08)", color:"#FFA500", fontWeight:700, fontSize:12, cursor:"pointer", fontFamily:"inherit", opacity:actioning?0.5:1, whiteSpace:"nowrap" }}>
                {actioning===p.id+"suspend"?"…":"🔒 Suspendre"}
              </button>
              <button onClick={async()=>{
                // Résiliation à trente jours : le préavis du règlement P2B. Pour
                // écarter quelqu'un tout de suite, c'est la suspension qui sert.
                const motif=await showPrompt("Motif de la résiliation — OBLIGATOIRE, notifié à l'intéressé qui peut le contester. Le compte reste actif pendant 30 jours (CGPS art. 16.2) :","Motif...");
                if(motif===null) return;
                setActioning(p.id+"resil");
                const r=await boFetch({ action:"programmer_resiliation", profileId:p.id, reason:motif||"" });
                const j=await r.json().catch(()=>({}));
                if(r.ok) showToast(`Résiliation programmée au ${new Date(j.effet).toLocaleDateString("fr-FR")} — l'intéressé est notifié.`, "success");
                else showToast(j.error || `Erreur ${r.status}`, "error");
                setActioning(null);
              }} disabled={!!actioning} style={{ padding:"9px 14px", borderRadius:10, border:"1px solid rgba(230,126,34,0.3)", background:"rgba(230,126,34,0.08)", color:"#E67E22", fontWeight:700, fontSize:12, cursor:"pointer", fontFamily:"inherit", opacity:actioning?0.5:1, whiteSpace:"nowrap" }}>
                ⏳ Résilier à 30j
              </button></>
            )}
            {p.role==="prestataire" && p.trial_exhausted && (
              <button onClick={async()=>{ if(!await showConfirm(`Réinitialiser le quota prestations de ${p.prenom||p.email} ? (trial_exhausted → false, compteur → 0)`)) return; setActioning(p.id+"reset_trial"); await boFetch({ action:"reset_trial", profileId:p.id }); setProfiles(ps=>ps.map(x=>x.id===p.id?{...x,trial_exhausted:false,missions_completed_month:0}:x)); setActioning(null); }} disabled={!!actioning} style={{ padding:"9px 14px", borderRadius:10, border:"1px solid rgba(16,217,143,0.35)", background:"rgba(16,217,143,0.08)", color:"#10D98F", fontWeight:700, fontSize:12, cursor:"pointer", fontFamily:"inherit", opacity:actioning?0.5:1, whiteSpace:"nowrap" }}>
                {actioning===p.id+"reset_trial"?"…":"🔓 Débloquer quota"}
              </button>
            )}
            {p.status==="suspended" && (
              <button onClick={async()=>{ if(!await showConfirm("Réactiver ce compte ?")) return; setActioning(p.id+"unsuspend"); try { const r = await boFetch({ action:"unsuspend", profileId:p.id }); const j = await r.json().catch(()=>({})); if (r.ok) setProfiles(ps=>ps.map(x=>x.id===p.id?{...x,status:"approved"}:x)); else showToast(j.error || `Réactivation refusée (${r.status})`, "error"); } catch(e) { showToast(e?.message || "Erreur réseau", "error"); } setActioning(null); }} disabled={!!actioning} style={{ padding:"9px 14px", borderRadius:10, border:`1px solid ${C.success}44`, background:`${C.success}12`, color:C.success, fontWeight:700, fontSize:12, cursor:"pointer", fontFamily:"inherit", opacity:actioning?0.5:1, whiteSpace:"nowrap" }}>
                {actioning===p.id+"unsuspend"?"…":"🔓 Réactiver"}
              </button>
            )}
            <button onClick={()=>{ setDocModal({ profileId:p.id, name:`${p.prenom||""} ${p.nom||""}`.trim()||p.email }); if(!docs[p.id]) loadDocs(p.id); }} disabled={!!actioning} style={{ padding:"9px 14px", borderRadius:10, border:`1px solid rgba(255,255,255,0.15)`, background:"rgba(255,255,255,0.06)", color:"rgba(255,255,255,0.7)", fontWeight:700, fontSize:12, cursor:"pointer", fontFamily:"inherit", opacity:actioning?0.5:1 }}>
              📂
            </button>
            <button onClick={()=>{ setContactSubject(""); setContactMessage(""); setContactResult(null); setContactModal({ profileId:p.id, name:`${p.prenom||""} ${p.nom||""}`.trim()||p.email, email:p.email }); }} disabled={!!actioning} style={{ padding:"9px 14px", borderRadius:10, border:`1px solid ${C.violet}44`, background:`${C.violet}15`, color:C.violet, fontWeight:700, fontSize:12, cursor:"pointer", fontFamily:"inherit", opacity:actioning?0.5:1 }}>
              📧
            </button>
            <button onClick={()=>{ setDeleteReason(""); setDeleteModal({ profileId:p.id, name:`${p.prenom||""} ${p.nom||""}`.trim()||p.email, email:p.email }); }} disabled={!!actioning} style={{ padding:"9px 14px", borderRadius:10, border:"1px solid rgba(242,94,94,0.3)", background:"transparent", color:"rgba(242,94,94,0.7)", fontWeight:700, fontSize:12, cursor:"pointer", fontFamily:"inherit", opacity:actioning?0.5:1 }}>
              {actioning===p.id+"delete" ? "…" : "🗑️"}
            </button>
          </div>
        </div>
      ))}
      {!loading && filtered.length > nbAffiches && (
        <div style={{ textAlign:"center", margin:"6px 0 16px" }}>
          <div style={{ color:"rgba(255,255,255,0.5)", fontSize:11, marginBottom:8 }}>
            {nbAffiches} affichés sur {filtered.length} — la recherche et les filtres portent sur tous les comptes.
          </div>
          <button onClick={() => setNbAffiches(n => n + PAR_PAGE_COMPTES)} style={{ padding:"9px 18px", borderRadius:10,
            border:`1px solid ${C.violet}`, background:`${C.violet}22`, color:C.violet, fontSize:12,
            cursor:"pointer", fontFamily:"inherit", fontWeight:700 }}>
            Afficher {Math.min(PAR_PAGE_COMPTES, filtered.length - nbAffiches)} de plus
          </button>
        </div>
      )}

      {/* ── Modal prévisualisation document ── */}
      {previewDoc && (
        <div onClick={()=>setPreviewDoc(null)} style={{ position:"fixed", overflowY:"auto", inset:0, background:"rgba(0,0,0,0.85)", display:"flex", flexDirection:"column", alignItems:"safe center", justifyContent:"safe center", zIndex:2000, padding:16 }}>
          <div onClick={e=>e.stopPropagation()} style={{ background:"#0D1B3E", borderRadius:16, width:"100%", maxWidth:700, maxHeight:"90vh", display:"flex", flexDirection:"column", overflow:"hidden", border:"1px solid rgba(255,255,255,0.1)" }}>
            <div style={{ display:"flex", alignItems:"center", justifyContent:"space-between", padding:"14px 18px", borderBottom:"1px solid rgba(255,255,255,0.08)" }}>
              <div style={{ fontWeight:700, color:"#fff", fontSize:14 }}>{previewDoc.icon} {previewDoc.label}</div>
              <div style={{ display:"flex", gap:8 }}>
                {previewDoc.url && <a href={previewDoc.url} target="_blank" rel="noopener noreferrer" style={{ fontSize:11, color:C.violet, fontWeight:700, textDecoration:"none", padding:"5px 12px", border:`1px solid ${C.violet}44`, borderRadius:8 }}>↗ Ouvrir</a>}
                <button onClick={()=>setPreviewDoc(null)} style={{ background:"rgba(255,255,255,0.08)", border:"none", color:"#fff", borderRadius:8, padding:"5px 12px", cursor:"pointer", fontSize:13, fontFamily:"inherit", fontWeight:700 }}>✕</button>
              </div>
            </div>
            <div style={{ flex:1, overflow:"auto", padding:8, minHeight:300, display:"flex", alignItems:"center", justifyContent:"center" }}>
              {previewDoc.isDemo ? (
                <DemoDocPreview type={previewDoc.docType} />
              ) : previewDoc.isImg && previewDoc.compareUrl ? (
                <div style={{ display:"flex", gap:10, flexWrap:"wrap", justifyContent:"center", width:"100%" }}>
                  {[[previewDoc.label, previewDoc.url], [previewDoc.compareLabel, previewDoc.compareUrl]].map(([titre, url]) => (
                    <div key={titre} style={{ flex:"1 1 260px", minWidth:0 }}>
                      <div style={{ color:"rgba(255,255,255,0.65)", fontSize:11, fontWeight:700, marginBottom:5, textAlign:"center" }}>{titre}</div>
                      <img src={url} alt={titre} style={{ width:"100%", maxHeight:"62vh", objectFit:"contain", display:"block", borderRadius:8, background:"rgba(255,255,255,0.04)" }} />
                    </div>
                  ))}
                  <div style={{ flexBasis:"100%", color:"rgba(255,255,255,0.5)", fontSize:11, textAlign:"center", marginTop:4, lineHeight:1.5 }}>
                    Est-ce la même personne, et la photo est-elle exploitable ? C'est elle que vos clients verront
                    pour reconnaître qui sonne à leur porte.
                  </div>
                </div>
              ) : previewDoc.isImg ? (
                <img src={previewDoc.url} alt={previewDoc.label} style={{ maxWidth:"100%", maxHeight:"75vh", display:"block", margin:"0 auto", borderRadius:8 }} />
              ) : (
                <div style={{ textAlign:"center", padding:40 }}>
                  <div style={{ fontSize:48, marginBottom:16 }}>📄</div>
                  <div style={{ color:"rgba(255,255,255,0.7)", fontSize:14, marginBottom:24 }}>Prévisualisation non disponible dans le navigateur</div>
                  <div style={{ display:"flex", gap:10, justifyContent:"center", flexWrap:"wrap" }}>
                    <a href={previewDoc.url} target="_blank" rel="noopener noreferrer" style={{ display:"inline-block", padding:"10px 20px", background:`${C.violet}22`, border:`1px solid ${C.violet}55`, color:C.violet, borderRadius:10, fontWeight:700, fontSize:13, textDecoration:"none" }}>↗ Ouvrir dans un nouvel onglet</a>
                    <a href={previewDoc.url} download style={{ display:"inline-block", padding:"10px 20px", background:"rgba(255,255,255,0.06)", border:"1px solid rgba(255,255,255,0.15)", color:"#fff", borderRadius:10, fontWeight:700, fontSize:13, textDecoration:"none" }}>⬇ Télécharger</a>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {docModal && (() => {
        const DOC_ICON = DOC_ICONS;
        const DOC_LABEL = DOC_LABELS;
        const p = profiles.find(x=>x.id===docModal.profileId)||{};
        const REQ = p.role === "client" && p.type_compte === "entreprise"
          ? [
              { type:"kbis",    label:"KBIS / Sirene",   icon:"🏢" },
              { type:"rib",     label:"RIB entreprise",  icon:"🏦" },
              { type:"cni",     label:"CNI du gérant",   icon:"🪪" },
              { type:"tva",     label:"Attestation TVA", icon:"📋" },
            ]
          : p.role === "client"
            ? [] // client particulier — pas de docs requis
            : [
                { type:"photo",    label:"Photo de profil",      icon:"📸" },
                { type:"cni",      label:"Pièce d'identité",     icon:"🪪" },
                { type:"kbis",     label:"KBIS / SIRET",         icon:"🏢" },
                { type:"urssaf",   label:"Attestation URSSAF",   icon:"🏛️" },
                { type:"rib",      label:"RIB / IBAN",           icon:"💳" },
                { type:"domicile", label:"Justif. domicile",     icon:"🏠" },
                { type:"rc_pro",   label:"RC Professionnelle",   icon:"🛡️" },
              ];
        const userDocs = docs[docModal.profileId];
        const isLoading = docsLoading[docModal.profileId];
        return (
          <div onClick={()=>setDocModal(null)} style={{ position:"fixed", overflowY:"auto", inset:0, background:"rgba(0,0,0,0.82)", display:"flex", alignItems:"safe flex-end", justifyContent:"safe center", zIndex:1500, padding:"0" }}>
            <div onClick={e=>e.stopPropagation()} style={{ background:"#0D1B3E", borderRadius:"20px 20px 0 0", width:"100%", maxWidth:600, maxHeight:"88vh", display:"flex", flexDirection:"column", border:"1px solid rgba(255,255,255,0.1)", borderBottom:"none" }}>
              {/* Header */}
              <div style={{ display:"flex", alignItems:"center", justifyContent:"space-between", padding:"16px 18px", borderBottom:"1px solid rgba(255,255,255,0.08)", flexShrink:0 }}>
                <div>
                  <div style={{ fontWeight:800, color:"#fff", fontSize:15 }}>📂 Documents</div>
                  <div style={{ color:"rgba(255,255,255,0.6)", fontSize:12, marginTop:2 }}>{docModal.name}</div>
                </div>
                <div style={{ display:"flex", gap:8 }}>
                  {/* Recette uniquement : le serveur refuse en production (bo-action seed_docs). */}
                  {estRecette && <button onClick={async()=>{
                    if(!await showConfirm("Insérer 7 documents de démo (validés) pour ce profil ?")) return;
                    const r = await boFetch({ action:"seed_docs", profileId:docModal.profileId });
                    const j = await r.json();
                    if(j.ok){ setDocs(d=>({...d,[docModal.profileId]:undefined})); loadDocs(docModal.profileId); showToast("7 documents de démo insérés ✅"); }
                    else showToast("Erreur : " + (j.error||"?"), "error");
                  }} style={{ background:"rgba(124,111,224,0.15)", border:"1px solid rgba(124,111,224,0.3)", color:"rgba(124,111,224,0.9)", borderRadius:8, padding:"6px 10px", cursor:"pointer", fontSize:11, fontFamily:"inherit", fontWeight:700 }}>🌱 Seed démo</button>}
                  <button onClick={()=>{ setDocs(d=>({...d,[docModal.profileId]:undefined})); loadDocs(docModal.profileId); }} style={{ background:"rgba(255,255,255,0.07)", border:"none", color:"rgba(255,255,255,0.6)", borderRadius:8, padding:"6px 10px", cursor:"pointer", fontSize:13, fontFamily:"inherit" }}>🔄</button>
                  <button onClick={()=>setDocModal(null)} style={{ background:"rgba(255,255,255,0.08)", border:"none", color:"#fff", borderRadius:8, padding:"6px 12px", cursor:"pointer", fontSize:14, fontFamily:"inherit", fontWeight:700 }}>✕</button>
                </div>
              </div>
              {/* Content */}
              <div style={{ flex:1, overflowY:"auto", padding:"16px 18px" }}>
                {isLoading && <div style={{ textAlign:"center", color:"rgba(255,255,255,0.6)", padding:"32px 0" }}>Chargement…</div>}
                {!isLoading && !userDocs && <div style={{ textAlign:"center", color:"rgba(255,255,255,0.6)", padding:"32px 0" }}>Aucun document</div>}
                {!isLoading && userDocs && (() => {
                  const uploaded = userDocs.map(d=>d.type);
                  const missing = REQ.filter(r=>!uploaded.includes(r.type));
                  return (
                    <>
                      {missing.length > 0 && (
                        <div style={{ background:"rgba(240,180,41,0.07)", border:"1px solid rgba(240,180,41,0.22)", borderRadius:10, padding:"10px 14px", marginBottom:14 }}>
                          <div style={{ color:"#F0B429", fontSize:11, fontWeight:700, marginBottom:6 }}>⚠️ Documents manquants ({missing.length})</div>
                          <div style={{ display:"flex", flexWrap:"wrap", gap:6 }}>
                            {missing.map(r=>(
                              <span key={r.type} style={{ fontSize:11, color:"rgba(255,255,255,0.6)", background:"rgba(255,255,255,0.05)", borderRadius:6, padding:"3px 9px" }}>{r.icon} {r.label}</span>
                            ))}
                          </div>
                        </div>
                      )}
                      {userDocs.length === 0 && (
                        <div style={{ textAlign:"center", color:"rgba(255,255,255,0.6)", padding:"16px 0", fontSize:13 }}>Aucun document uploadé</div>
                      )}
                      {userDocs.length > 0 && (
                        <div style={{ marginBottom:8 }}>
                          <div style={{ color:"rgba(255,255,255,0.6)", fontSize:11, fontWeight:700, textTransform:"uppercase", letterSpacing:0.5, marginBottom:10 }}>
                            Documents uploadés ({userDocs.filter(d=>d.verified).length}/{userDocs.length} validés)
                          </div>
                          {userDocs.map(doc => {
                            const isDemo = doc.storage_path?.startsWith("demo/");
                            const isImg = doc.signedUrl && (/\.(png|jpe?g|gif|webp)(\?|$)/i.test(doc.signedUrl) || doc.signedUrl.startsWith("data:image"));
                            const handleClick = doc.signedUrl
                              ? ()=>setPreviewDoc({ url:doc.signedUrl, isImg, label:DOC_LABEL[doc.type]||doc.type, icon:DOC_ICON[doc.type]||"📄" })
                              : isDemo
                                ? ()=>setPreviewDoc({ url:null, isImg:false, isDemo:true, docType:doc.type, label:DOC_LABEL[doc.type]||doc.type, icon:DOC_ICON[doc.type]||"📄" })
                                : undefined;
                            return (
                              <div key={doc.id} onClick={handleClick} style={{ display:"flex", alignItems:"center", gap:10, padding:"10px 12px", background:"rgba(255,255,255,0.04)", borderRadius:10, marginBottom:8, border:`1px solid ${doc.verified?"rgba(34,197,94,0.25)":"rgba(255,255,255,0.07)"}`, cursor:handleClick?"pointer":"default" }}>
                                <span style={{ fontSize:20 }}>{DOC_ICON[doc.type]||"📄"}</span>
                                <div style={{ flex:1, minWidth:0 }}>
                                  <div style={{ fontSize:13, color:"rgba(255,255,255,0.9)", fontWeight:600 }}>{DOC_LABEL[doc.type]||doc.type}</div>
                                  <div style={{ fontSize:11, color:doc.verified?C.success:"#F0B429", fontWeight:700, marginTop:2 }}>{doc.verified?"✓ Vérifié":"⏳ En attente"}{(doc.signedUrl||isDemo)?" · Appuyer pour voir":""}</div>
                                </div>
                                <div onClick={e=>e.stopPropagation()} style={{ display:"flex", gap:6 }}>
                                  {doc.signedUrl && !doc.isVirtual && (
                                    <a href={doc.signedUrl} download target="_blank" rel="noopener noreferrer" style={{ fontSize:11, color:"rgba(255,255,255,0.6)", fontWeight:700, background:"rgba(255,255,255,0.07)", border:"1px solid rgba(255,255,255,0.12)", borderRadius:7, padding:"5px 11px", cursor:"pointer", textDecoration:"none", display:"inline-block" }}>⬇</a>
                                  )}
                                  {!doc.verified && !doc.isVirtual && (
                                    <button onClick={()=>handleVerifyDoc(docModal.profileId, doc.id, doc.type)} disabled={docVerifying===doc.id||validatingAll===docModal.profileId} style={{ fontSize:11, color:C.success, fontWeight:700, background:`${C.success}15`, border:`1px solid ${C.success}44`, borderRadius:7, padding:"5px 11px", cursor:"pointer", fontFamily:"inherit", opacity:(docVerifying===doc.id)?0.5:1 }}>
                                      {docVerifying===doc.id ? "…" : "✓"}
                                    </button>
                                  )}
                                  {doc.verified && <span style={{ fontSize:16 }}>✅</span>}
                                </div>
                              </div>
                            );
                          })}
                          {userDocs.some(d=>!d.verified && !d.isVirtual) && (
                            <button onClick={()=>handleVerifyAllDocs(docModal.profileId)} disabled={validatingAll===docModal.profileId} style={{ width:"100%", marginTop:4, padding:"10px", borderRadius:10, border:`1px solid ${C.success}44`, background:`${C.success}15`, color:C.success, fontWeight:700, fontSize:13, cursor:"pointer", fontFamily:"inherit", opacity:validatingAll===docModal.profileId?0.5:1 }}>
                              {validatingAll===docModal.profileId ? "Validation en cours…" : "✓ Tout valider"}
                            </button>
                          )}
                        </div>
                      )}
                    </>
                  );
                })()}
              </div>
            </div>
          </div>
        );
      })()}

      {contactModal && (
        <div style={{ position:"fixed", overflowY:"auto", inset:0, background:"rgba(0,0,0,0.7)", display:"flex", alignItems:"safe center", justifyContent:"safe center", zIndex:1000, padding:20 }}>
          <div style={{ background:"#0D1B3E", borderRadius:16, padding:24, width:"100%", maxWidth:440, border:`1px solid ${C.violet}44` }}>
            <h3 style={{ color:C.text, fontSize:15, fontWeight:800, margin:"0 0 4px" }}>📧 Contacter</h3>
            <p style={{ color:"rgba(255,255,255,0.6)", fontSize:12, margin:"0 0 16px" }}>
              À : <strong style={{ color:"rgba(255,255,255,0.8)" }}>{contactModal.name}</strong> · {contactModal.email}
              <br/>Envoyé par e-mail <strong>et</strong> dans l'application (notification et téléphone), à tout moment.
            </p>
            <label style={{ color:"rgba(255,255,255,0.6)", fontSize:12, fontWeight:600, display:"block", marginBottom:6 }}>SUJET *</label>
            <input
              value={contactSubject}
              onChange={e=>setContactSubject(e.target.value)}
              placeholder="Ex : Votre inscription ALANE, Demande de documents..."
              style={{ width:"100%", background:"rgba(255,255,255,0.05)", border:"1px solid rgba(255,255,255,0.15)", borderRadius:10, padding:"10px 12px", color:"#fff", fontSize:13, fontFamily:"inherit", boxSizing:"border-box", marginBottom:12 }}
            />
            <label style={{ color:"rgba(255,255,255,0.6)", fontSize:12, fontWeight:600, display:"block", marginBottom:6 }}>MESSAGE *</label>
            <textarea
              value={contactMessage}
              onChange={e=>setContactMessage(e.target.value)}
              placeholder="Écrivez votre message ici…"
              style={{ width:"100%", minHeight:120, background:"rgba(255,255,255,0.05)", border:"1px solid rgba(255,255,255,0.15)", borderRadius:10, padding:"10px 12px", color:"#fff", fontSize:13, fontFamily:"inherit", resize:"vertical", boxSizing:"border-box" }}
            />
            {contactResult === "error" && <div style={{ color:"#F25E5E", fontSize:12, marginTop:8 }}>❌ Erreur lors de l'envoi. Réessayez.</div>}
            {contactResult === "ok"    && <div style={{ color:C.success, fontSize:12, marginTop:8 }}>✅ Email envoyé !</div>}
            <div style={{ display:"flex", gap:10, marginTop:14 }}>
              <button onClick={()=>setContactModal(null)} style={{ flex:1, padding:"10px", borderRadius:10, border:"1px solid rgba(255,255,255,0.15)", background:"transparent", color:"rgba(255,255,255,0.6)", fontWeight:700, fontSize:13, cursor:"pointer", fontFamily:"inherit" }}>Annuler</button>
              <button onClick={handleContact} disabled={contactSending||!contactSubject.trim()||!contactMessage.trim()} style={{ flex:2, padding:"10px", borderRadius:10, border:"none", background:C.violet, color:"#fff", fontWeight:700, fontSize:13, cursor:"pointer", fontFamily:"inherit", opacity:(contactSending||!contactSubject.trim()||!contactMessage.trim())?0.5:1 }}>
                {contactSending ? "Envoi…" : "Envoyer →"}
              </button>
            </div>
          </div>
        </div>
      )}

      {deleteModal && (
        <div style={{ position:"fixed", overflowY:"auto", inset:0, background:"rgba(0,0,0,0.7)", display:"flex", alignItems:"safe center", justifyContent:"safe center", zIndex:1000, padding:20 }}>
          <div style={{ background:"#0D1B3E", borderRadius:16, padding:24, width:"100%", maxWidth:400, border:"1px solid rgba(242,94,94,0.3)" }}>
            <h3 style={{ color:"#F25E5E", fontSize:15, fontWeight:800, margin:"0 0 8px" }}>Supprimer le compte</h3>
            <p style={{ color:"rgba(255,255,255,0.7)", fontSize:13, margin:"0 0 16px" }}>
              Vous allez supprimer définitivement le compte de <strong style={{ color:"#fff" }}>{deleteModal.name}</strong>. Un email sera envoyé à cette personne.
            </p>
            <label style={{ color:"rgba(255,255,255,0.6)", fontSize:12, fontWeight:600, display:"block", marginBottom:6 }}>RAISON (optionnelle)</label>
            <textarea
              value={deleteReason}
              onChange={e=>setDeleteReason(e.target.value)}
              placeholder="Ex : documents non conformes, comportement inapproprié..."
              style={{ width:"100%", minHeight:80, background:"rgba(255,255,255,0.05)", border:"1px solid rgba(255,255,255,0.15)", borderRadius:10, padding:"10px 12px", color:"#fff", fontSize:13, fontFamily:"inherit", resize:"vertical", boxSizing:"border-box" }}
            />
            <div style={{ display:"flex", gap:10, marginTop:16 }}>
              <button onClick={()=>setDeleteModal(null)} style={{ flex:1, padding:"10px", borderRadius:10, border:"1px solid rgba(255,255,255,0.15)", background:"transparent", color:"rgba(255,255,255,0.6)", fontWeight:700, fontSize:13, cursor:"pointer", fontFamily:"inherit" }}>Annuler</button>
              <button onClick={handleDeleteConfirm} disabled={!!actioning} style={{ flex:1, padding:"10px", borderRadius:10, border:"none", background:"#F25E5E", color:"#fff", fontWeight:700, fontSize:13, cursor:"pointer", fontFamily:"inherit", opacity:actioning?0.5:1 }}>
                {actioning ? "…" : "Supprimer"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export function BOSupport() {
  const [tickets, setTickets] = useState([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter]   = useState("open");
  const [actioning, setActioning] = useState(null);
  // Brouillons de réponse, par ticket.
  const [reponses, setReponses] = useState({});

  const load = async () => {
    setLoading(true);
    try {
      const res = await boFetch({ action:"list_tickets" });
      const data = await res.json();
      if (!res.ok) showToast(data?.error || `Tickets illisibles (${res.status})`, "error");
      setTickets(Array.isArray(data) ? data : []);
    } catch (e) {
      console.error("[support] tickets illisibles :", e.message);
      showToast("Tickets illisibles — vérifiez la connexion.", "error");
      setTickets([]);
    }
    setLoading(false);
  };

  useEffect(()=>{ load(); },[]);

  // Le résultat était ignoré : un ticket qui ne se fermait pas semblait fermé
  // jusqu'au rechargement suivant.
  const appeler = async (corps, cle) => {
    setActioning(cle);
    try {
      const res = await boFetch(corps);
      const j = await res.json().catch(() => ({}));
      if (!res.ok) { showToast(j.error || `Erreur ${res.status}`, "error"); return null; }
      return j;
    } catch (e) {
      showToast(e?.message || "Erreur réseau", "error");
      return null;
    } finally {
      setActioning(null);
    }
  };

  const closeTicket = async (id) => {
    if (await appeler({ action:"close_ticket", profileId:id }, id)) load();
  };

  const deleteTicket = async (id) => {
    // Suppression définitive, à côté de « Marquer résolu » : sans confirmation,
    // un geste maladroit effaçait le message du client (comme pour les avis).
    if (!await showConfirm("Supprimer ce ticket définitivement ? Le message du client sera perdu. Pour le classer, utilisez plutôt « Marquer résolu ».")) return;
    if (await appeler({ action:"delete_ticket", profileId:id }, id + "_del")) load();
  };

  const repondre = async (t, fermer) => {
    const texte = (reponses[t.id] || "").trim();
    if (!texte) return;
    const j = await appeler({ action:"repondre_ticket", ticketId:t.id, reponse:texte, fermer }, t.id + "_rep");
    if (!j) return;
    const canaux = [j.email && "e-mail", j.application && "application"].filter(Boolean).join(" et ");
    showToast(`Réponse envoyée (${canaux})${fermer ? (j.ferme ? ", ticket fermé." : " — mais le ticket n'a pas pu être fermé.") : "."}`, fermer && !j.ferme ? "error" : "success");
    setReponses(r => ({ ...r, [t.id]: "" }));
    load();
  };

  const filtered = tickets.filter(t => filter==="all" || t.status===filter);

  return (
    <div style={{ padding:"16px 18px" }}>
      <h3 style={{ color:C.white, fontSize:15, fontWeight:800, margin:"0 0 14px" }}>Tickets support</h3>
      <div style={{ display:"flex", gap:6, marginBottom:16 }}>
        {[["open","🔴 Ouverts"],["closed","✅ Fermés"],["all","Tous"]].map(([val,label])=>(
          <button key={val} onClick={()=>setFilter(val)} style={{ padding:"6px 12px", borderRadius:20, border:`1px solid ${filter===val?C.violet:"rgba(255,255,255,0.15)"}`, background:filter===val?`${C.violet}33`:"transparent", color:filter===val?C.violet:"rgba(255,255,255,0.5)", fontSize:11, fontWeight:filter===val?700:400, cursor:"pointer", fontFamily:"inherit" }}>{label}</button>
        ))}
      </div>
      {loading ? (
        <div style={{ textAlign:"center", color:"rgba(255,255,255,0.6)", padding:"32px 0", fontSize:13 }}>Chargement…</div>
      ) : filtered.length === 0 ? (
        <div style={{ textAlign:"center", color:"rgba(255,255,255,0.6)", padding:"32px 0", fontSize:13 }}>Aucun ticket</div>
      ) : filtered.map(t => (
        <div key={t.id} style={{ background:"#0D1B3E", border:`1px solid rgba(255,255,255,0.07)`, borderRadius:14, padding:"14px 16px", marginBottom:10 }}>
          <div style={{ display:"flex", justifyContent:"space-between", alignItems:"flex-start", marginBottom:8 }}>
            <div>
              <div style={{ color:C.white, fontWeight:700, fontSize:13 }}>{t.subject}</div>
              <div style={{ color:"rgba(255,255,255,0.6)", fontSize:11, marginTop:2 }}>{t.user_name||"Anonyme"} · {t.user_email||""}</div>
              <div style={{ color:"rgba(255,255,255,0.6)", fontSize:10, marginTop:2 }}>{new Date(t.created_at).toLocaleString("fr-FR")}</div>
            </div>
            <div style={{ background:t.status==="open"?"rgba(242,94,94,0.15)":"rgba(34,197,94,0.1)", border:`1px solid ${t.status==="open"?"rgba(242,94,94,0.4)":"rgba(34,197,94,0.3)"}`, borderRadius:8, padding:"3px 10px", color:t.status==="open"?"#F25E5E":C.success, fontSize:10, fontWeight:700 }}>
              {t.status==="open"?"Ouvert":"Fermé"}
            </div>
          </div>
          <div style={{ color:"rgba(255,255,255,0.6)", fontSize:12, lineHeight:1.6, marginBottom:10, background:"rgba(255,255,255,0.03)", borderRadius:8, padding:"10px", whiteSpace:"pre-wrap" }}>
            {t.message}
          </div>
          {(t.reponses || []).map((r, i) => (
            <div key={i} style={{ color:C.white, fontSize:12, lineHeight:1.6, marginBottom:8, marginLeft:18, background:`${C.violet}1A`, border:`1px solid ${C.violet}44`, borderRadius:8, padding:"10px", whiteSpace:"pre-wrap" }}>
              <div style={{ color:C.violet, fontSize:10, fontWeight:700, marginBottom:4 }}>↩︎ Réponse ALANE · {new Date(r.at).toLocaleString("fr-FR")}</div>
              {r.texte}
            </div>
          ))}
          {(t.user_email || t.user_id) ? (
            <div style={{ marginBottom:10 }}>
              <textarea value={reponses[t.id] || ""} onChange={e=>setReponses(r => ({ ...r, [t.id]: e.target.value }))}
                placeholder="Votre réponse — envoyée par e-mail et dans l'application…" rows={3}
                style={{ width:"100%", background:"rgba(255,255,255,0.05)", border:"1px solid rgba(255,255,255,0.15)", borderRadius:10, padding:"10px 12px", color:"#fff", fontSize:13, fontFamily:"inherit", boxSizing:"border-box", resize:"vertical" }} />
              <div style={{ display:"flex", gap:8, marginTop:6, flexWrap:"wrap" }}>
                <button onClick={()=>repondre(t, false)} disabled={!!actioning || !(reponses[t.id]||"").trim()} style={{ padding:"8px 14px", borderRadius:10, border:"none", background:`${C.violet}33`, color:C.violet, fontWeight:700, fontSize:12, cursor:"pointer", fontFamily:"inherit", opacity:(actioning===t.id+"_rep" || !(reponses[t.id]||"").trim())?0.5:1 }}>
                  {actioning===t.id+"_rep" ? "…" : "✉️ Répondre"}
                </button>
                {t.status==="open" && (
                  <button onClick={()=>repondre(t, true)} disabled={!!actioning || !(reponses[t.id]||"").trim()} style={{ padding:"8px 14px", borderRadius:10, border:"none", background:`${C.success}22`, color:C.success, fontWeight:700, fontSize:12, cursor:"pointer", fontFamily:"inherit", opacity:(actioning===t.id+"_rep" || !(reponses[t.id]||"").trim())?0.5:1 }}>
                    ✉️ Répondre et fermer
                  </button>
                )}
              </div>
              {/* Les boutons restent grisés tant que la case est vide : sans cette
                  phrase, on croyait à une panne (constaté par Alexandre, 01/10/2026). */}
              {!(reponses[t.id]||"").trim() && (
                <div style={{ color:"rgba(255,255,255,0.45)", fontSize:11, marginTop:6 }}>Écrivez votre réponse dans la case pour activer l'envoi.</div>
              )}
            </div>
          ) : (
            <div style={{ color:"rgba(255,255,255,0.4)", fontSize:11, marginBottom:10 }}>Ticket anonyme sans adresse : impossible de répondre.</div>
          )}
          <div style={{ display:"flex", gap:8, marginTop:2 }}>
            {t.status==="open" && (
              <button onClick={()=>closeTicket(t.id)} disabled={!!actioning} style={{ padding:"8px 16px", borderRadius:10, border:"none", background:`${C.success}22`, color:C.success, fontWeight:700, fontSize:12, cursor:"pointer", fontFamily:"inherit", opacity:actioning===t.id?0.5:1 }}>
                {actioning===t.id?"…":"✅ Marquer résolu"}
              </button>
            )}
            <button onClick={()=>deleteTicket(t.id)} disabled={!!actioning} style={{ padding:"8px 14px", borderRadius:10, border:"1px solid rgba(242,94,94,0.3)", background:"rgba(242,94,94,0.08)", color:"#F25E5E", fontWeight:700, fontSize:12, cursor:"pointer", fontFamily:"inherit", opacity:actioning===t.id+"_del"?0.5:1 }}>
              {actioning===t.id+"_del"?"…":"🗑 Supprimer"}
            </button>
          </div>
        </div>
      ))}
    </div>
  );
}

// Écran des versements — CGPS art. 7.4 (retenue) et 8B.3 (sommes dues).
//
// Il n'existait rien : le versement au prestataire était devenu un traitement
// automatique toutes les deux heures, sans aucune fenêtre pour voir ce qui
// passe, ce qui bloque, ni ce qui traîne. Un traitement qu'on ne regarde pas
// est un traitement dont on apprend la panne par le prestataire qui réclame.
// Un montant en euros, écrit comme en France.
//
// Le back-office affichait « 20.2€ », « 19.9€ », « 26.9€ » — le nombre brut,
// avec un point et sans les centimes. `BOVersements` avait déjà son propre
// `euro()` local ; les autres écrans s'en passaient. Une seule fonction, en
// tête de fichier, et plus personne n'improvise.
export const euros = (v) => `${Number(v || 0).toFixed(2).replace(".", ",")} €`;

const MOTIFS_RETENUE = [
  { id:"reclamation_client",  l:"Réclamation du client" },
  { id:"opposition_bancaire", l:"Opposition bancaire / rétrofacturation" },
  { id:"suspicion_fraude",    l:"Indices sérieux de fraude" },
  { id:"creance_alane",       l:"Créance ALANE (art. 8B.3)" },
  { id:"demande_autorite",    l:"Demande d'une autorité" },
];
const LIBELLE_MOTIF = Object.fromEntries(MOTIFS_RETENUE.map(m => [m.id, m.l]));

const ETAT_VERSEMENT = {
  pending:    { l:"En attente",  c:"#F39C12" },
  processing: { l:"En cours",    c:"#3498DB" },
  held:       { l:"Retenu",      c:"#E67E22" },
  failed:     { l:"Échoué",      c:"#E74C3C" },
  // `annule` : le versement n'aura pas lieu. Ce n'est ni un échec technique
  // qu'on réessaie, ni une retenue qui se lève au bout de 90 jours.
  annule:     { l:"Annulé",      c:"#8A90AD" },
};

export function BOVersements() {
  const [data, setData] = useState({ versements:[], creances:[], sansVersement:[], noms:{}, versable:{}, enRetard:0, bloques:0 });
  const [programme, setProgramme] = useState(null);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState(null);
  const [filtre, setFiltre] = useState("tous");
  const [dac7EnCours, setDac7EnCours] = useState(false);

  // Export DAC7 de l'année écoulée. La déclaration porte sur l'année N-1 et se
  // dépose en janvier : c'est donc l'année précédente qu'on exporte par défaut.
  const exporterDac7 = async () => {
    const annee = new Date().getFullYear() - 1;
    setDac7EnCours(true);
    try {
      const r = await boFetch({ action:"export_dac7", annee });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) { showToast(d.error || `Erreur ${r.status}`, "error"); setDac7EnCours(false); return; }
      if (!d.lignes?.length) { showToast(`Aucun versement en ${annee}.`); setDac7EnCours(false); return; }

      const champ = (v) => {
        const t = String(v ?? "");
        return /[";\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
      };
      const cols = ["prestataire_id","nom","raison_sociale","email","adresse","siret","nif",
                    "residence_fiscale","iban","nombre_operations","montant_brut","retenues","donnees_manquantes"];
      const csv = "\uFEFF" + [
        cols.join(";"),
        ...d.lignes.map(l => cols.map(c => champ(l[c])).join(";")),
      ].join("\r\n");

      const url = URL.createObjectURL(new Blob([csv], { type:"text/csv;charset=utf-8;" }));
      const a = document.createElement("a");
      a.href = url; a.download = `alane-dac7-${annee}.csv`;
      document.body.appendChild(a); a.click(); document.body.removeChild(a);
      URL.revokeObjectURL(url);

      // Le nombre de dossiers incomplets est l'information utile : c'est lui qui
      // dit s'il reste du travail avant de pouvoir déclarer.
      showToast(d.incomplets > 0
        ? `${d.lignes.length} prestataire(s) exporté(s) — ⚠️ ${d.incomplets} dossier(s) incomplet(s), colonne « donnees_manquantes ».`
        : `${d.lignes.length} prestataire(s) exporté(s), tous les dossiers sont complets.`,
        d.incomplets > 0 ? "error" : "success");
    } catch (e) { showToast(e?.message || "Erreur réseau", "error"); }
    setDac7EnCours(false);
  };

  const load = async () => {
    setLoading(true);
    try {
      const r = await boFetch({ action:"list_versements" });
      const d = await r.json();
      if (r.ok) setData({ versements:d.versements||[], creances:d.creances||[], sansVersement:d.sansVersement||[], noms:d.noms||{}, versable:d.versable||{}, enRetard:d.enRetard||0, bloques:d.bloques||0 });
      // Une liste vide et une lecture impossible se ressemblent à l'écran : on
      // le dit, sinon l'administrateur conclut qu'il n'y a rien à traiter.
      else showToast(d.error || `Versements illisibles (${r.status})`, "error");
    } catch (e) { showToast(`Versements illisibles : ${e.message}`, "error"); }
    setLoading(false);
  };
  useEffect(() => { load(); }, []);

  // Le témoin de vie du traitement automatique. Il répond à la seule question
  // qui compte quand un virement traîne : l'horloge bat-elle encore ?
  const [dernierPassage, setDernierPassage] = useState(undefined);
  const [relance, setRelance] = useState(false);
  useEffect(() => {
    (async () => {
      try {
        const r = await boFetch({ action: "get_settings" });
        const d = await r.json();
        setDernierPassage(d?.cron_dernier_passage?.at || null);
      } catch (e) {
        console.error("[BO] témoin du traitement automatique illisible :", e.message);
        setDernierPassage(null);
      }
    })();
  }, []);

  const nom = (id) => data.noms[id] || (id ? `${id.slice(0,8)}…` : "—");
  const euro = euros;   // conservé : utilisé une vingtaine de fois dans cet écran
  const jour = (d) => d ? new Date(d).toLocaleDateString("fr-FR", { day:"numeric", month:"short", year:"numeric" }) : "—";

  const retenir = async (m) => {
    const choix = await showPrompt(
      `Retenir le versement de ${euro(m.payout_amount)} à ${nom(m.prestataire_id)} ?\n\n`
      + `Motif (obligatoire, il est notifié au prestataire par e-mail) :\n`
      + MOTIFS_RETENUE.map((x,i) => `${i+1}. ${x.l}`).join("\n")
      + `\n\nTapez le numéro :`
    );
    if (!choix) return;
    const motif = MOTIFS_RETENUE[Number(String(choix).trim()) - 1]?.id;
    if (!motif) return showToast("Motif non reconnu — retenue annulée.", "error");
    setBusyId(m.id);
    try {
      const r = await boFetch({ action:"retenir_versement", mission_id:m.id, motif });
      const d = await r.json();
      if (d.success) { showToast("Versement retenu — le prestataire a été notifié.", "success"); load(); }
      else showToast(d.error || "Retenue impossible", "error");
    } catch (e) { showToast(e.message || "Erreur réseau", "error"); }
    setBusyId(null);
  };

  const lever = async (m) => {
    if (!await showConfirm(`Lever la retenue sur le versement de ${euro(m.payout_amount)} à ${nom(m.prestataire_id)} ?`)) return;
    setBusyId(m.id);
    try {
      const r = await boFetch({ action:"lever_retenue", mission_id:m.id });
      const d = await r.json();
      if (d.success) { showToast("Retenue levée — le virement repartira au prochain traitement.", "success"); load(); }
      else showToast(d.error || "Levée impossible", "error");
    } catch (e) { showToast(e.message || "Erreur réseau", "error"); }
    setBusyId(null);
  };

  const relancer = async (m) => {
    if (!await showConfirm(`Relancer le versement de ${euro(m.payout_amount)} à ${nom(m.prestataire_id)} ? Il repartira au prochain traitement (toutes les deux heures).`)) return;
    setBusyId(m.id);
    try {
      const r = await boFetch({ action:"relancer_versement", mission_id:m.id });
      const d = await r.json();
      if (d.success) { showToast("Versement relancé — il repartira au prochain traitement.", "success"); load(); }
      else showToast(d.error || "Relance impossible", "error");
    } catch (e) { showToast(e.message || "Erreur réseau", "error"); }
    setBusyId(null);
  };

  const creerCreance = async (m) => {
    const montant = await showPrompt(`Somme due par ${nom(m.prestataire_id)}, en euros (art. 8B.3) :`);
    if (!montant) return;
    const motif = await showPrompt("Motif — il est communiqué au prestataire par écrit (10 caractères minimum) :");
    if (!motif) return;
    setBusyId(m.id);
    try {
      const r = await boFetch({ action:"creer_creance", prestataire_id:m.prestataire_id,
                                montant:Number(String(montant).replace(",", ".")), motif, mission_id:m.id });
      const d = await r.json();
      if (d.success) { showToast("Créance enregistrée et notifiée au prestataire. Elle se règle d'accord avec lui : aucune retenue sans son accord écrit (CGPS art. 8B.3).", "success"); load(); }
      else showToast(d.error || "Créance non enregistrée", "error");
    } catch (e) { showToast(e.message || "Erreur réseau", "error"); }
    setBusyId(null);
  };

  const statuer = async (c, decision, question) => {
    if (!await showConfirm(question)) return;
    setBusyId(c.id);
    try {
      const r = await boFetch({ action:"statuer_creance", creance_id:c.id, decision });
      const d = await r.json();
      if (d.success) { showToast("Créance mise à jour ✅", "success"); load(); }
      else showToast(d.error || "Mise à jour impossible", "error");
    } catch (e) { showToast(e.message || "Erreur réseau", "error"); }
    setBusyId(null);
  };

  const listee = data.versements.filter(v => filtre === "tous" || v.payout_status === filtre);
  // Un versement annulé ne sera jamais payé : l'inclure dans le total annoncerait
  // une somme à sortir qui n'existe pas.
  const total  = listee.reduce((t,v) => t + (v.payout_status === "annule" ? 0 : Number(v.payout_amount||0)), 0);

  if (loading) return <div style={{ color:C.gray, padding:20 }}>Chargement…</div>;

  return (
    <>
      <SectionHeader title="Versements aux prestataires" />
      {/* Export DAC7 — il ne déclare rien, il prépare la déclaration et rend
          visible ce qui manque. Une déclaration incomplète se répare ; une
          déclaration qu'on découvre incomplète le 31 janvier, non. */}
      <button onClick={exporterDac7} disabled={dac7EnCours} style={{
        width:"100%", marginBottom:12, padding:"11px", borderRadius:10,
        border:`1px solid ${C.violet}55`, background:`${C.violet}12`, color:C.violet,
        fontWeight:700, fontSize:12, cursor:"pointer", fontFamily:"inherit", opacity:dac7EnCours?0.6:1,
      }}>
        {dac7EnCours ? "…" : `📑 Export fiscal DAC7 ${new Date().getFullYear() - 1} (CSV)`}
      </button>
      <div style={{ color:C.gray, fontSize:12, marginTop:-8, marginBottom:14 }}>Retenue (CGPS art. 7.4) et sommes dues (art. 8B.3)</div>

      {/* Prestations clôturées sans versement programmé.
          Elles n'apparaissaient nulle part : la liste des versements filtre sur
          `payout_status`, et celui de ces prestations est NULL. Le prestataire
          attendait donc un virement que rien n'émettrait. */}
      {data.sansVersement.length > 0 && (
        <Card style={{ borderLeft:"3px solid #E74C3C", marginBottom:14 }}>
          <div style={{ color:"#E74C3C", fontWeight:800, fontSize:14 }}>
            ⚠️ {data.sansVersement.length} prestation{data.sansVersement.length>1?"s":""} clôturée{data.sansVersement.length>1?"s":""} sans versement programmé
          </div>
          <div style={{ color:C.gray, fontSize:12, marginTop:6, lineHeight:1.6 }}>
            Le prestataire attend un virement que rien n'émettra. Le montant affiché est calculé
            par la même fonction que la clôture — il n'est pas recalculé ici.
          </div>
          {data.sansVersement.map(m => (
            <div key={m.id} style={{ display:"flex", alignItems:"center", gap:10, flexWrap:"wrap", marginTop:10, paddingTop:10, borderTop:"1px solid #E5E7EB" }}>
              <div style={{ flex:1, minWidth:180 }}>
                <div style={{ fontWeight:700, fontSize:13 }}>{nom(m.prestataire_id)} — {euro(m.montant_du)}</div>
                <div style={{ color:C.gray, fontSize:11 }}>
                  {m.metier || "Prestation"} · {m.date} · échéance {m.echeance ? new Date(m.echeance).toLocaleDateString("fr-FR") : "—"}
                </div>
              </div>
              <button disabled={programme === m.id} onClick={async () => {
                if (!await showConfirm(`Programmer le versement de ${euro(m.montant_du)} à ${nom(m.prestataire_id)} ?`)) return;
                setProgramme(m.id);
                try {
                  const r = await boFetch({ action:"programmer_versement", mission_id:m.id });
                  const j = await r.json();
                  if (j.success) { showToast("Versement programmé 💶", "success"); load(); }
                  else showToast(j.error || "Échec de la programmation");
                } catch { showToast("Erreur réseau"); }
                setProgramme(null);
              }} style={{ padding:"8px 14px", borderRadius:8, border:"none", background:C.violet, color:"#fff", fontWeight:700, fontSize:12, cursor:"pointer", fontFamily:"inherit" }}>
                {programme === m.id ? "…" : "💶 Programmer"}
              </button>
            </div>
          ))}
        </Card>
      )}

      {/* ── Virements impossibles, faute de destinataire ──────────────
          Ce cas était rangé avec les retards du traitement automatique, et la
          bannière conseillait d'aller lire les journaux Vercel. Or le
          traitement tourne parfaitement : il ne peut simplement pas verser,
          faute de compte de paiement en face. On envoyait chercher une panne
          d'horloge là où il manque un destinataire. */}
      {data.bloques > 0 && (
        <Card style={{ borderLeft:"4px solid #E67E22", marginBottom:14 }}>
          <div style={{ fontWeight:800, color:"#E67E22", fontSize:14, marginBottom:6 }}>
            ⛔ {data.bloques} virement{data.bloques>1?"s":""} impossible{data.bloques>1?"s":""} — compte de paiement manquant
          </div>
          <div style={{ color:C.gray, fontSize:12, lineHeight:1.6 }}>
            Ces prestataires n'ont pas de compte Stripe Connect actif. Tant qu'ils n'en ont pas,
            aucun virement ne peut leur être envoyé : ce n'est pas une panne du traitement
            automatique, qui repasse et échoue à chaque fois. Le versement partira tout seul
            à l'activation du compte.
          </div>
        </Card>
      )}

      {data.enRetard > 0 && (
        <Card style={{ borderLeft:`3px solid #E74C3C`, marginBottom:14 }}>
          <div style={{ color:"#E74C3C", fontWeight:800, fontSize:14 }}>
            ⚠️ {data.enRetard} versement{data.enRetard>1?"s":""} en retard de plus de 6 h
          </div>
          {/* La bannière renvoyait aux journaux Vercel — c'est-à-dire qu'elle
              demandait à un non-développeur d'aller lire des journaux serveur
              pour savoir si une horloge battait. Elle le dit maintenant
              elle-même, à partir du témoin que chaque passage inscrit. */}
          <div style={{ color:C.gray, fontSize:12, marginTop:6, lineHeight:1.6 }}>
            L'échéance est passée mais le virement n'est pas parti. Le traitement automatique
            tourne toutes les deux heures et rattrape ce genre de retard.
          </div>
          {(() => {
            if (dernierPassage === undefined) return null;
            if (!dernierPassage) {
              return (
                <div style={{ marginTop:8, padding:"10px 12px", borderRadius:8, background:"rgba(231,76,60,0.12)", border:"1px solid rgba(231,76,60,0.35)", color:"#E74C3C", fontSize:12, lineHeight:1.6 }}>
                  <strong>Le traitement automatique n'a jamais signalé de passage.</strong> C'est lui
                  qui déclenche les virements, l'auto-validation, la clôture des prestations et le
                  dénouement des litiges. Vérifiez la variable <code>CRON_SECRET</code> dans Vercel :
                  une espace invisible suffit à faire refuser chaque appel.
                </div>
              );
            }
            const ecoule = Date.now() - new Date(dernierPassage).getTime();
            const heures = Math.floor(ecoule / 3600000);
            const enPanne = ecoule > 3 * 3600000;
            return (
              <div style={{ marginTop:8, padding:"10px 12px", borderRadius:8,
                background: enPanne ? "rgba(231,76,60,0.12)" : "rgba(16,217,143,0.1)",
                border: `1px solid ${enPanne ? "rgba(231,76,60,0.35)" : "rgba(16,217,143,0.3)"}`,
                color: enPanne ? "#E74C3C" : "#10D98F", fontSize:12, lineHeight:1.6 }}>
                Dernier passage : <strong>{new Date(dernierPassage).toLocaleString("fr-FR", { dateStyle:"long", timeStyle:"short" })}</strong>
                {heures >= 1 ? ` — il y a ${heures} h.` : " — il y a moins d'une heure."}
                {enPanne && <> Il devrait passer toutes les deux heures : <strong>il ne s'exécute plus</strong>.
                  Vérifiez la variable <code>CRON_SECRET</code> dans les réglages Vercel du projet.</>}
              </div>
            );
          })()}
          {/* Le bouton est ici, et pas seulement sur l'écran KPIs : c'est ici
              qu'on constate le retard, et un remède qu'il faut aller chercher
              ailleurs n'est pas un remède. */}
          <button disabled={relance} onClick={async () => {
            setRelance(true);
            try {
              let jeton = ""; try { jeton = sessionStorage.getItem("bo_token") || ""; } catch { /* session illisible */ }
              const r = await fetch("/api/cron-reset-monthly?action=reminders", { headers: { "Authorization": `Bearer ${jeton}` } });
              const d = await r.json();
              if (d.success) { showToast("Traitement lancé — les virements dus sont partis.", "success"); load(); }
              else showToast(d.error || `Le traitement a échoué (${r.status})`, "error");
            } catch (e) { showToast(`Traitement injoignable : ${e.message}`, "error"); }
            setRelance(false);
          }} style={{ marginTop:10, width:"100%", padding:"10px", borderRadius:8, border:"none", background:C.violet, color:"#fff", fontWeight:800, fontSize:12.5, cursor:relance?"default":"pointer", fontFamily:"inherit", opacity:relance?0.6:1 }}>
            {relance ? "Traitement en cours…" : "🔄 Lancer le traitement maintenant"}
          </button>
        </Card>
      )}

      <div style={{ display:"flex", gap:8, flexWrap:"wrap", marginBottom:14 }}>
        {["tous","pending","held","failed","processing","annule"].map(f => (
          <button key={f} onClick={()=>setFiltre(f)} style={{
            padding:"6px 12px", borderRadius:20, cursor:"pointer", fontFamily:"inherit", fontSize:12, fontWeight:700,
            border:`1px solid ${filtre===f?C.violet:"#E5E7EB"}`,
            background: filtre===f ? `${C.violet}18` : "#fff",
            color: filtre===f ? C.violet : C.gray,
          }}>
            {f === "tous" ? "Tous" : ETAT_VERSEMENT[f]?.l || f}
            {" "}({f==="tous" ? data.versements.length : data.versements.filter(v=>v.payout_status===f).length})
          </button>
        ))}
      </div>

      <div style={{ color:C.gray, fontSize:12, marginBottom:10 }}>
        {listee.length} versement{listee.length>1?"s":""} — {euro(total)} au total
      </div>

      {listee.length === 0 ? (
        <Card><div style={{ color:C.gray, fontSize:13 }}>Aucun versement dans cet état.</div></Card>
      ) : listee.map(m => {
        const etat = ETAT_VERSEMENT[m.payout_status] || { l:m.payout_status, c:C.gray };
        const echu = m.payout_status === "pending" && m.payout_due_at && new Date(m.payout_due_at) < new Date();
        return (
          <Card key={m.id} style={{ marginBottom:10 }}>
            <div style={{ display:"flex", gap:12, alignItems:"flex-start", flexWrap:"wrap" }}>
              <div style={{ flex:1, minWidth:220 }}>
                <div style={{ fontWeight:800, fontSize:14 }}>
                  {nom(m.prestataire_id)} — {euro(m.payout_amount)}
                  {m.payout_compensation > 0 && (
                    <span style={{ color:"#E67E22", fontWeight:700, fontSize:12 }}> (dont {euro(m.payout_compensation)} retenus)</span>
                  )}
                </div>
                <div style={{ color:C.gray, fontSize:12, marginTop:3 }}>
                  {SECTOR_LABELS[m.sector] || m.metier || "Prestation"} du {jour(m.date)}
                </div>
                <div style={{ color: echu ? "#E74C3C" : C.gray, fontSize:12, marginTop:3, fontWeight: echu ? 700 : 400 }}>
                  {/* Cette ligne affichait « Retenu pour « null » — fin au plus
                      tard le — » : elle n'envisageait pas qu'une retenue puisse
                      n'avoir ni motif ni échéance, ce qui était pourtant le cas
                      de toutes celles posées par le dénouement d'un litige.
                      Un écran ne montre jamais « null » à un lecteur. */}
                  {m.payout_status === "pending" && data.versable[m.prestataire_id] === false
                    ? "⛔ Aucun compte Stripe Connect actif pour ce prestataire — le virement ne peut pas partir. Il se déclenchera seul à l'activation du compte."
                    : m.payout_status === "annule"
                    // `annule` a plusieurs auteurs (litige, annulation ou suspension
                    // au back-office, arrêt avant toute heure due) : le libellé
                    // n'en suppose aucun (13/11/2026).
                    ? "Versement annulé — rien n'est dû au prestataire."
                    : m.payout_status === "held"
                      ? [
                          LIBELLE_MOTIF[m.payout_hold_reason] || m.payout_hold_reason
                            ? `Retenu pour « ${LIBELLE_MOTIF[m.payout_hold_reason] || m.payout_hold_reason} »`
                            : "Retenu, sans motif enregistré",
                          m.payout_hold_until ? `fin au plus tard le ${jour(m.payout_hold_until)}` : "sans échéance",
                        ].join(" — ")
                      : `Échéance ${jour(m.payout_due_at)}${echu ? " — dépassée" : ""}`}
                </div>
              </div>
              <div style={{ display:"flex", gap:8, alignItems:"center", flexWrap:"wrap" }}>
                <Badge color={etat.c}>{etat.l}</Badge>
                {m.payout_status === "held"
                  ? <Btn variant="secondary" style={{ padding:"6px 12px", fontSize:12 }} onClick={()=>lever(m)} disabled={busyId===m.id}>Lever</Btn>
                  : (m.payout_status === "pending" || m.payout_status === "failed") &&
                    <Btn variant="secondary" style={{ padding:"6px 12px", fontSize:12 }} onClick={()=>retenir(m)} disabled={busyId===m.id}>Retenir</Btn>}
                {m.payout_status === "failed" &&
                  <Btn style={{ padding:"6px 12px", fontSize:12 }} onClick={()=>relancer(m)} disabled={busyId===m.id}>Relancer</Btn>}
                <Btn variant="secondary" style={{ padding:"6px 12px", fontSize:12 }} onClick={()=>creerCreance(m)} disabled={busyId===m.id}>Somme due</Btn>
              </div>
            </div>
          </Card>
        );
      })}

      <div style={{ marginTop:28 }}><SectionHeader title="Sommes dues par les prestataires" /></div>
      <div style={{ color:C.gray, fontSize:12, marginTop:-8, marginBottom:14 }}>Enregistrées et notifiées ; elles se règlent d'accord entre les parties ou par les voies de droit commun — plus aucun prélèvement sur les versements depuis le 16/08/2026 (art. 8B.3)</div>
      {data.creances.length === 0 ? (
        <Card><div style={{ color:C.gray, fontSize:13 }}>Aucune somme due en cours.</div></Card>
      ) : data.creances.map(c => (
        <Card key={c.id} style={{ marginBottom:10 }}>
          <div style={{ display:"flex", gap:12, alignItems:"flex-start", flexWrap:"wrap" }}>
            <div style={{ flex:1, minWidth:220 }}>
              <div style={{ fontWeight:800, fontSize:14 }}>
                {nom(c.prestataire_id)} — reste {euro(c.montant_restant)} sur {euro(c.montant_initial)}
              </div>
              <div style={{ color:C.gray, fontSize:12, marginTop:3 }}>{c.motif}</div>
              <div style={{ color:C.gray, fontSize:12, marginTop:3 }}>
                Notifiée le {jour(c.notifiee_at)} · exigible le {jour(c.exigible_at)}
                {c.statut === "contestee" && " · contestée"}
              </div>
            </div>
            <div style={{ display:"flex", gap:8, alignItems:"center", flexWrap:"wrap" }}>
              <Badge color={c.statut === "contestee" ? "#E67E22" : C.violet}>{c.statut}</Badge>
              {c.statut === "active"
                ? <Btn variant="secondary" style={{ padding:"6px 12px", fontSize:12 }} onClick={()=>statuer(c, "contestee", `Enregistrer une contestation de ${nom(c.prestataire_id)} ? La retenue sera suspendue.`)} disabled={busyId===c.id}>Contestée</Btn>
                : <Btn variant="secondary" style={{ padding:"6px 12px", fontSize:12 }} onClick={()=>statuer(c, "active", "Maintenir la somme due après examen ? La retenue reprendra.")} disabled={busyId===c.id}>Maintenir</Btn>}
              <Btn variant="secondary" style={{ padding:"6px 12px", fontSize:12 }} onClick={()=>statuer(c, "abandonnee", `Abandonner définitivement les ${euro(c.montant_restant)} restants ?`)} disabled={busyId===c.id}>Abandonner</Btn>
            </div>
          </div>
        </Card>
      ))}
    </>
  );
}

// Documents dont la validité est datée : sans cette date, rien ne suit
// l'expiration et l'article 19.1 des CGPS — renouvellement annuel de la RC Pro,
// suspension trente jours après l'échéance — reste une promesse sans effet.
// Le titre de séjour aussi : son expiration retire l'accès (EXPIRATION_BLOQUANTE).
const DOCS_A_ECHEANCE = ["rc_pro", "urssaf", "titre_sejour", "casier"];

const STATUTS_REF_BO = { en_attente:"⏳ en attente", confirmee:"✅ confirmée", refusee:"❌ non confirmée", expiree:"⌛ sans réponse" };

/**
 * Les références d'expérience d'un prestataire (09/11/2026) : la réponse
 * détaillée et les alertes anti-fraude, que le prestataire ne voit pas. Une
 * référence confirmée AIDE à juger un dossier ; elle ne prouve pas seule.
 */
function ReferencesBO({ profileId }) {
  const [refs, setRefs] = useState(null);
  useEffect(() => {
    boFetch({ action:"list_references", profileId })
      .then(r => r.json().then(j => (r.ok && Array.isArray(j) ? j : (console.error("[bo] références :", j?.error || r.status), []))))
      .then(setRefs, e => { console.error("[bo] références :", e?.message); setRefs([]); });
  }, [profileId]);
  if (!refs || refs.length === 0) return null;
  return (
    <div style={{ background:"rgba(255,255,255,0.03)", border:"1px solid rgba(255,255,255,0.08)", borderRadius:8, padding:"8px 10px", marginBottom:10 }}>
      <div style={{ color:"rgba(255,255,255,0.6)", fontSize:10.5, fontWeight:700, textTransform:"uppercase", letterSpacing:0.5, marginBottom:6 }}>🤝 Références ({refs.filter(x=>x.statut==="confirmee").length}/{refs.length} confirmées)</div>
      {refs.map(x => (
        <div key={x.id} style={{ fontSize:11, color:"rgba(255,255,255,0.8)", padding:"5px 0", borderTop:"1px solid rgba(255,255,255,0.06)" }}>
          <div><strong>{x.entreprise}</strong> (SIRET {x.siret}) · {x.metier} · {x.annee_debut}{x.annee_fin ? `–${x.annee_fin}` : "–…"} · {STATUTS_REF_BO[x.statut] || x.statut}</div>
          <div style={{ color:"rgba(255,255,255,0.55)" }}>{x.contact_nom} · {x.contact_email}{x.envoyee_at ? "" : " · e-mail non envoyé"}</div>
          {x.alerte && <div style={{ color:"#F0B429", fontWeight:700 }}>⚠️ {x.alerte}</div>}
          {x.reponse && (
            <div style={{ color:"rgba(255,255,255,0.7)", marginTop:2 }}>
              Réponse{x.reponse.repondant ? ` de ${x.reponse.repondant}` : ""} : {x.reponse.a_travaille ? "a travaillé avec lui" : "ne confirme pas"}
              {x.reponse.recommande === true ? " · recommande" : x.reponse.recommande === false ? " · ne recommande pas" : ""}
              {x.reponse.commentaire ? ` — « ${x.reponse.commentaire} »` : ""}
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

async function demanderValidite(type) {
  if (!DOCS_A_ECHEANCE.includes(type)) return { ok: true };
  // L'extrait de casier n'a pas de date de fin : ALANE le demande chaque année.
  // Son échéance ferme les métiers au contact d'enfants, pas le compte (09/11/2026).
  const saisie = await showPrompt(type === "casier"
    ? `Échéance de l'extrait de casier judiciaire (AAAA-MM-JJ) : un an après sa date d'émission.\n\n`
      + `Avant de valider : au nom de la pièce d'identité, daté de moins de 3 mois, mention « Néant ».\n\n`
      + `À l'échéance, les métiers au contact d'enfants se ferment jusqu'au dépôt d'un nouvel extrait.`
    : `Date de fin de validité de ce document (AAAA-MM-JJ).\n\n`
    + `Elle déclenche la relance du prestataire avant l'échéance, puis la suspension `
    + `de son accès trente jours après (CGPS art. 19.1).\n\n`
    + `Laissez vide si le document n'en porte pas.`
  );
  if (saisie === null) return { ok: false };
  const v = String(saisie).trim();
  if (!v) return { ok: true };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) {
    showToast("Date invalide — attendu AAAA-MM-JJ. Vérification annulée.", "error");
    return { ok: false };
  }
  return { ok: true, expiresAt: v };
}

export function BOLitiges() {
  const [disputes, setDisputes] = useState([]);
  const [loading, setLoading] = useState(true);
  const [processingId, setProcessingId] = useState(null);

  const load = async () => {
    setLoading(true);
    try {
      const r = await boFetch({ action: "list_disputes" });
      const d = await r.json();
      if (Array.isArray(d)) setDisputes(d);
    // Sans trace, la liste reste vide et l'administrateur en conclut qu'il n'y a aucun litige.
    } catch (e) { console.error("[BO] liste des litiges illisible :", e.message); }
    setLoading(false);
  };

  useEffect(() => { load(); }, []);

  // La proposition en cours de rédaction : quelle issue, quel montant, quel
  // motif. Un seul litige à la fois — on ne rédige pas deux propositions.
  const [brouillon, setBrouillon] = useState(null);

  // ALANE propose, elle ne décide pas (CGPS art. 17.1).
  //
  // Ces deux boutons remboursaient ou validaient dans la seconde. Ils ne font
  // plus que formuler une proposition, notifiée aux deux parties, exécutée par
  // le traitement automatique 48 heures plus tard si personne ne s'y oppose.
  // Aucun euro ne bouge ici.
  const proposer = async (m, resolution, motif, montant) => {
    setProcessingId(m.id);
    try {
      const r = await boFetch({ action: "proposer_resolution", mission_id: m.id, resolution, motif, montant });
      const d = await r.json();
      if (d.success) {
        showToast("Proposition notifiée aux deux parties 📩", "success");
        setBrouillon(null);
        load();
      } else {
        showToast(d.error || "La proposition n'a pas pu être enregistrée");
      }
    } catch { showToast("Erreur réseau"); }
    setProcessingId(null);
  };

  // Les deux autres causes de déblocage de l'article 17.1 : une décision de
  // justice, ou une procédure de l'établissement de paiement. Là, ALANE ne
  // propose pas — elle constate et transmet. D'où la justification obligatoire.
  const executer = async (m, resolution, cause) => {
    const quoi = resolution === "rembourser_client" ? "le remboursement du client" : "le versement au prestataire";
    const origine = cause === "justice" ? "d'une décision de justice" : "d'une procédure de l'établissement de paiement";
    const justification = await showPrompt(
      `Exécuter ${quoi} en application ${origine} ?\n\nCette action débloque les fonds sans l'accord des parties. Elle n'est légitime que si la décision existe réellement.`,
      "Référence de la décision ou du dossier…"
    );
    if (justification === null) return;
    setProcessingId(m.id);
    try {
      const r = await boFetch({ action: "executer_decision", mission_id: m.id, resolution, cause, justification });
      const d = await r.json();
      if (d.success) { showToast("Instruction transmise ⚖️", "success"); load(); }
      else showToast(d.error || "L'exécution a échoué");
    } catch { showToast("Erreur réseau"); }
    setProcessingId(null);
  };

  if (loading) return <div style={{ padding:24, textAlign:"center", color:"rgba(255,255,255,0.6)" }}>Chargement…</div>;
  if (!disputes.length) return (
    <div style={{ padding:24, textAlign:"center" }}>
      <div style={{ fontSize:32, marginBottom:8 }}>✅</div>
      <div style={{ color:"rgba(255,255,255,0.6)", fontSize:14 }}>Aucun litige en cours</div>
    </div>
  );

  return (
    <div style={{ padding:16 }}>
      <h3 style={{ color:C.white, fontSize:15, fontWeight:800, margin:"0 0 14px" }}>Litiges en cours ({disputes.length})</h3>
      {disputes.map(m => (
        <div key={m.id} style={{ background:"rgba(242,94,94,0.08)", border:"1px solid rgba(242,94,94,0.3)", borderRadius:12, padding:16, marginBottom:12 }}>
          <div style={{ display:"flex", justifyContent:"space-between", alignItems:"flex-start", marginBottom:8 }}>
            <div>
              <div style={{ fontWeight:700, color:"#F25E5E", fontSize:14 }}>⚠️ {m.titre || m.metier || "Prestation"}</div>
              <div style={{ color:"rgba(255,255,255,0.6)", fontSize:12, marginTop:3 }}>📅 {m.date} · 💶 {euros(m.montant_total)}</div>
              {m.client_email && <div style={{ color:"rgba(255,255,255,0.6)", fontSize:11, marginTop:2 }}>Client : {m.client_email}</div>}
              {m.presta_email && <div style={{ color:"rgba(255,255,255,0.6)", fontSize:11, marginTop:2 }}>Prestataire : {m.presta_email}</div>}
            </div>
          </div>
          {m.dispute_reason && <div style={{ background:"rgba(255,255,255,0.04)", borderRadius:8, padding:"8px 12px", fontSize:12, color:"rgba(255,255,255,0.6)", marginBottom:10 }}>"{m.dispute_reason}"</div>}

          {/* Où en est la proposition. Sans cet état, on en formulerait une
              deuxième par-dessus, ou on croirait qu'il ne s'est rien passé. */}
          {m.resolution_proposee && (
            <div style={{ background:"rgba(255,255,255,0.05)", borderRadius:8, padding:"10px 12px", fontSize:12, color:"rgba(255,255,255,0.7)", marginBottom:10, lineHeight:1.6 }}>
              📩 Proposition en cours : <strong>{m.resolution_proposee === "rembourser_client"
                ? (m.resolution_montant != null
                    ? `rembourser ${Number(m.resolution_montant).toFixed(2).replace(".", ",")} € au client`
                    : "rembourser le client")
                : "payer le prestataire"}</strong>
              {m.resolution_motif && <div style={{ color:"rgba(255,255,255,0.6)", marginTop:3 }}>Motif : {m.resolution_motif}</div>}
              {m.resolution_opposition_at
                ? <div style={{ color:"#F25E5E", marginTop:5, fontWeight:700 }}>⛔ Opposition enregistrée — les fonds restent bloqués. Seul un accord, une décision de justice ou une procédure de l'établissement de paiement peut les débloquer.</div>
                : <div style={{ color:"rgba(255,255,255,0.6)", marginTop:5 }}>Sans opposition, exécutée le {m.resolution_echeance_at ? new Date(m.resolution_echeance_at).toLocaleString("fr-FR") : "—"}.</div>}
            </div>
          )}

          {/* ── Que faire de l'argent ? ────────────────────────────────
              L'écran disait « ALANE propose, elle ne décide pas : la
              proposition est notifiée aux deux parties, qui ont 48 h pour s'y
              opposer », suivi de deux boutons « Proposer le remboursement » /
              « Proposer le versement ». Exact juridiquement, illisible pour
              qui doit décider : la phrase énonce un principe sans dire ce qui
              va se passer, et « versement » ne dit pas à qui.

              Et il n'y avait aucun montant intermédiaire. Or la plupart des
              litiges réels sont partiels — deux heures sur trois faites, une
              partie du travail à refaire. Sans montant, il fallait choisir
              entre tout rendre et ne rien rendre. */}
          {!m.resolution_proposee && (() => {
            const b = brouillon?.id === m.id ? brouillon : null;
            const enCours = processingId === m.id;
            return (
              <>
                <div style={{ background:"rgba(255,255,255,0.04)", borderRadius:8, padding:"10px 12px", marginBottom:10, fontSize:11.5, color:"rgba(255,255,255,0.7)", lineHeight:1.65 }}>
                  Le client a payé <strong style={{ color:C.white }}>{euros(m.montant_total)}</strong>. Cet argent est bloqué : ni chez lui, ni chez le prestataire.<br />
                  ALANE ne tranche pas le litige, elle <strong style={{ color:C.white }}>propose une issue</strong>. Les deux parties sont prévenues et ont 48 h pour dire non. Sans refus de l'une d'elles, l'issue s'applique automatiquement.
                </div>

                {!b && (
                  <div style={{ display:"flex", gap:8 }}>
                    <button disabled={enCours} onClick={() => setBrouillon({ id:m.id, resolution:"rembourser_client", montant:"", motif:"" })}
                      style={{ flex:1, padding:"10px", borderRadius:10, border:"none", background:"#10D98F", color:"#04231A", fontWeight:800, fontSize:12, cursor:"pointer", fontFamily:"inherit" }}>
                      💶 Rembourser le client
                    </button>
                    <button disabled={enCours} onClick={() => setBrouillon({ id:m.id, resolution:"verser_prestataire", montant:"", motif:"" })}
                      style={{ flex:1, padding:"10px", borderRadius:10, border:"1px solid rgba(242,94,94,0.4)", background:"transparent", color:"#F25E5E", fontWeight:800, fontSize:12, cursor:"pointer", fontFamily:"inherit" }}>
                      🤝 Payer le prestataire
                    </button>
                  </div>
                )}

                {b && (
                  <div style={{ background:"rgba(255,255,255,0.05)", borderRadius:10, padding:"12px", border:"1px solid rgba(255,255,255,0.1)" }}>
                    <div style={{ fontWeight:800, color:C.white, fontSize:12.5, marginBottom:8 }}>
                      {b.resolution === "rembourser_client" ? "💶 Rembourser le client" : "🤝 Payer le prestataire"}
                    </div>

                    {b.resolution === "rembourser_client" && (
                      <>
                        <label style={{ display:"block", color:"rgba(255,255,255,0.7)", fontSize:11, marginBottom:4 }}>Montant à rembourser (€)</label>
                        <input value={b.montant} inputMode="decimal"
                          onChange={e => setBrouillon(v => ({ ...v, montant:e.target.value }))}
                          placeholder="Laisser vide = remboursement complet"
                          style={{ width:"100%", padding:"9px 11px", borderRadius:8, border:"1px solid rgba(255,255,255,0.15)", background:"#0A1628", color:C.white, fontSize:13, fontFamily:"inherit", boxSizing:"border-box" }} />
                        {/* Le montant par défaut n'est pas recalculé ici : les frais
                            de service se calculent côté serveur, et une deuxième
                            formule dans le navigateur finirait par diverger. */}
                        <div style={{ color:"rgba(255,255,255,0.6)", fontSize:10.5, margin:"5px 0 10px", lineHeight:1.5 }}>
                          Vide = le prix de la prestation est rendu, les frais de service restant acquis à ALANE. Indiquez une somme pour un remboursement partiel — par exemple si une partie du travail a bien été faite.
                        </div>
                      </>
                    )}

                    <label style={{ display:"block", color:"rgba(255,255,255,0.7)", fontSize:11, marginBottom:4 }}>Motif (lu par le client ET par le prestataire)</label>
                    <textarea value={b.motif} rows={3}
                      onChange={e => setBrouillon(v => ({ ...v, motif:e.target.value }))}
                      placeholder="Ex : seule la première heure a été réalisée, le client a confirmé le départ anticipé du prestataire."
                      style={{ width:"100%", padding:"9px 11px", borderRadius:8, border:"1px solid rgba(255,255,255,0.15)", background:"#0A1628", color:C.white, fontSize:12.5, fontFamily:"inherit", boxSizing:"border-box", resize:"vertical" }} />
                    <div style={{ color: b.motif.trim().length >= 10 ? "rgba(255,255,255,0.6)" : "#F0B429", fontSize:10.5, margin:"4px 0 10px" }}>
                      {b.motif.trim().length >= 10 ? "Chacun pourra s'y opposer sans avoir à se justifier." : "10 caractères minimum — c'est sur ce texte que les parties décident de s'opposer ou non."}
                    </div>

                    <div style={{ display:"flex", gap:8 }}>
                      <button disabled={enCours} onClick={() => setBrouillon(null)}
                        style={{ flex:1, padding:"9px", borderRadius:9, border:"1px solid rgba(255,255,255,0.15)", background:"transparent", color:"rgba(255,255,255,0.7)", fontWeight:700, fontSize:12, cursor:"pointer", fontFamily:"inherit" }}>
                        Annuler
                      </button>
                      <button disabled={enCours || b.motif.trim().length < 10}
                        onClick={() => proposer(m, b.resolution, b.motif.trim(), b.resolution === "rembourser_client" ? b.montant.trim() : undefined)}
                        style={{ flex:2, padding:"9px", borderRadius:9, border:"none", background: b.resolution === "rembourser_client" ? "#10D98F" : "#F25E5E", color:"#fff", fontWeight:800, fontSize:12, cursor:"pointer", fontFamily:"inherit", opacity: (enCours || b.motif.trim().length < 10) ? 0.5 : 1 }}>
                        {enCours ? "…" : "📩 Envoyer la proposition"}
                      </button>
                    </div>
                  </div>
                )}
              </>
            );
          })()}

          {/* Les deux autres causes de l'article 17.1. Volontairement discrètes :
              elles débloquent sans accord, et ne servent qu'adossées à une
              décision réelle. */}
          {m.resolution_opposition_at && (
            <div style={{ display:"flex", gap:8, marginTop:8, flexWrap:"wrap" }}>
              <button disabled={processingId === m.id} onClick={() => executer(m, "rembourser_client", "justice")}
                style={{ flex:1, minWidth:150, padding:"8px", borderRadius:10, border:"1px solid rgba(255,255,255,0.15)", background:"transparent", color:"rgba(255,255,255,0.6)", fontWeight:600, fontSize:11, cursor:"pointer", fontFamily:"inherit" }}>
                ⚖️ Rembourser sur décision
              </button>
              <button disabled={processingId === m.id} onClick={() => executer(m, "verser_prestataire", "justice")}
                style={{ flex:1, minWidth:150, padding:"8px", borderRadius:10, border:"1px solid rgba(255,255,255,0.15)", background:"transparent", color:"rgba(255,255,255,0.6)", fontWeight:600, fontSize:11, cursor:"pointer", fontFamily:"inherit" }}>
                ⚖️ Verser sur décision
              </button>
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

// E-mail d'information à tous les inscrits — clients et prestataires, validés
// ou non (api/_diffusion.js). Aperçu du nombre, test à l'adresse de
// l'administration, puis envoi confirmé sur ce nombre exact.
function InfoMailSection() {
  const [sujet, setSujet]     = useState("Des nouvelles d'ALANE");
  const [message, setMessage] = useState("");
  const [inclureNonConfirmees, setInclure] = useState(false);
  const [apercu, setApercu]   = useState(null);
  const [enCours, setEnCours] = useState(null);
  const [result, setResult]   = useState(null);
  const pret = sujet.trim() && message.trim();
  const appel = async (mode, extra = {}) => {
    const r = await boFetch({ action:"send_info_mail", mode, sujet, message, inclureNonConfirmees, ...extra });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.ok) throw new Error(j.error || `Erreur ${r.status}`);
    return j;
  };
  const lancer = async (mode) => {
    setEnCours(mode); setResult(null);
    try {
      if (mode === "test") {
        const j = await appel("test");
        setResult({ ok:true, msg:`Test envoyé à ${j.test}. Vérifiez-le avant l'envoi à tous.` });
      } else if (mode === "envoi") {
        const a = await appel("apercu");
        setApercu(a);
        if (!await showConfirm(`Envoyer cet e-mail à ${a.destinataires} inscrit(s) ? Cet envoi ne peut pas être annulé.`)) { setEnCours(null); return; }
        const j = await appel("envoi", { attendus: a.destinataires });
        setResult({ ok:!j.echecs, msg: j.echecs ? `${j.envoyes} envoyé(s), ${j.echecs} en échec : ${j.erreur}` : `E-mail envoyé à ${j.envoyes} inscrit(s).` });
        if (!j.echecs) setMessage("");
      }
    } catch (e) { setResult({ ok:false, msg:e.message || "Erreur réseau" }); }
    setEnCours(null);
  };
  const compter = async () => {
    setEnCours("apercu"); setResult(null);
    try { setApercu(await appel("apercu")); }
    catch (e) { setResult({ ok:false, msg:e.message || "Erreur réseau" }); }
    setEnCours(null);
  };
  const champ = { width:"100%", background:"rgba(255,255,255,0.06)", border:`1px solid ${C.border}`, borderRadius:8, padding:"10px 12px", color:C.text, fontSize:13, fontFamily:"inherit", boxSizing:"border-box", marginBottom:8 };
  const bouton = (fond, actif) => ({ padding:"10px 16px", borderRadius:10, border:"none", background:fond, color:C.white, fontWeight:700, fontSize:12, cursor:actif?"pointer":"default", fontFamily:"inherit", opacity:actif?1:0.5 });
  return (
    <>
      <div style={{ fontWeight:800, color:C.text, fontSize:13, margin:"18px 0 10px" }}>✉️ E-mail à tous les inscrits</div>
      <div style={{ background:"#0D1B3E", border:`1px solid ${C.border}`, borderRadius:13, padding:"14px", marginBottom:14 }}>
        <div style={{ color:C.gray, fontSize:11, lineHeight:1.6, marginBottom:10 }}>
          Part à <strong>tous les inscrits</strong>, clients et prestataires, comptes validés ou non
          (sauf refusés et suspendus), un e-mail par personne. Réservé à l'<strong>information sur le
          service</strong> (ouverture, changement important) : aucune offre ni promotion, qui relèvent
          de la Communication globale ci-dessus.
        </div>
        <input value={sujet} onChange={e=>setSujet(e.target.value)} placeholder="Objet de l'e-mail" maxLength={150} style={champ} />
        <textarea value={message} onChange={e=>setMessage(e.target.value)} placeholder="Message (une ligne vide sépare deux paragraphes)…" rows={7} style={{ ...champ, resize:"vertical" }} />
        <label style={{ display:"flex", gap:8, alignItems:"flex-start", color:C.textSub, fontSize:11, lineHeight:1.5, marginBottom:10, cursor:"pointer" }}>
          <input type="checkbox" checked={inclureNonConfirmees} onChange={e=>{ setInclure(e.target.checked); setApercu(null); }} style={{ marginTop:2 }} />
          <span>Inclure les adresses jamais confirmées. Déconseillé : une adresse mal saisie fait rejeter l'e-mail, et trop de rejets envoient tous les e-mails d'ALANE en indésirables.</span>
        </label>
        {apercu && (
          <div style={{ color:C.text, fontSize:12, marginBottom:10 }}>
            <strong>{apercu.destinataires}</strong> destinataire(s).
            {apercu.ecartees?.non_confirmees > 0 && ` ${apercu.ecartees.non_confirmees} adresse(s) jamais confirmée(s) écartée(s).`}
            {apercu.ecartees?.refusees_ou_suspendues > 0 && ` ${apercu.ecartees.refusees_ou_suspendues} compte(s) refusé(s) ou suspendu(s) écarté(s).`}
            {apercu.ecartees?.bannies > 0 && ` ${apercu.ecartees.bannies} compte(s) banni(s) écarté(s).`}
            {apercu.ecartees?.invalides > 0 && ` ${apercu.ecartees.invalides} adresse(s) mal formée(s) écartée(s) — à faire corriger.`}
          </div>
        )}
        <div style={{ display:"flex", gap:8, flexWrap:"wrap" }}>
          <button onClick={compter} disabled={!!enCours} style={bouton("rgba(124,111,224,0.28)", !enCours)}>{enCours==="apercu"?"Calcul…":"👥 Combien de destinataires ?"}</button>
          <button onClick={()=>lancer("test")} disabled={!!enCours||!pret} style={bouton("rgba(124,111,224,0.28)", !enCours&&pret)}>{enCours==="test"?"Envoi…":"🧪 M'envoyer un test"}</button>
          <button onClick={()=>lancer("envoi")} disabled={!!enCours||!pret} style={bouton(C.violet, !enCours&&pret)}>{enCours==="envoi"?"Envoi en cours…":"✉️ Envoyer à tous"}</button>
        </div>
        {result && <div style={{ marginTop:8, fontSize:12, color:result.ok?C.success:C.accent, fontWeight:600 }}>{result.ok?"✅":"❌"} {result.msg}</div>}
      </div>
    </>
  );
}

function BroadcastNotifSection() {
  const [title, setTitle] = useState("");
  const [body, setBody]   = useState("");
  const [target, setTarget] = useState("all");
  const [sending, setSending] = useState(false);
  const [result, setResult]   = useState(null);
  const send = async () => {
    if (!title.trim() || !body.trim()) return;
    // Un envoi de masse ne part plus au premier clic (décision D6, 14/10/2026) :
    // il arrive aussitôt sur les téléphones, et ne se rattrape pas.
    const cible = { all:"tous les utilisateurs", clients:"tous les clients", prestataires:"tous les prestataires" }[target] || target;
    if (!await showConfirm(`Envoyer « ${title.trim()} » à ${cible} ?\n\nLa notification part tout de suite sur les téléphones, et ne peut pas être retirée.`)) return;
    setSending(true); setResult(null);
    try {
      const r = await boFetch({ action:"broadcast_notification", title:title.trim(), body:body.trim(), target });
      const j = await r.json();
      setResult(j.ok ? { ok:true, msg:`✅ Notification envoyée à ${j.sent} utilisateurs` } : { ok:false, msg:`❌ ${j.error}` });
      if (j.ok) { setTitle(""); setBody(""); }
    } catch { setResult({ ok:false, msg:"❌ Erreur réseau" }); }
    setSending(false);
    setTimeout(() => setResult(null), 5000);
  };
  return (
    <>
      <div style={{ fontWeight:800, color:C.text, fontSize:13, margin:"18px 0 10px" }}>📣 Notification in-app</div>
      <div style={{ background:"#0D1B3E", border:`1px solid ${C.border}`, borderRadius:13, padding:"14px", marginBottom:14 }}>
        <input value={title} onChange={e=>setTitle(e.target.value)} placeholder="Titre de la notification" style={{ width:"100%", padding:"8px 10px", borderRadius:8, border:`1px solid ${C.border}`, background:"rgba(255,255,255,0.05)", color:C.text, fontSize:13, fontFamily:"inherit", marginBottom:8, boxSizing:"border-box" }} />
        <textarea value={body} onChange={e=>setBody(e.target.value)} placeholder="Message…" rows={2} style={{ width:"100%", padding:"8px 10px", borderRadius:8, border:`1px solid ${C.border}`, background:"rgba(255,255,255,0.05)", color:C.text, fontSize:13, fontFamily:"inherit", resize:"vertical", marginBottom:8, boxSizing:"border-box" }} />
        <div style={{ display:"flex", gap:8, alignItems:"center" }}>
          <select value={target} onChange={e=>setTarget(e.target.value)} style={{ flex:1, padding:"8px 10px", borderRadius:8, border:`1px solid ${C.border}`, background:"#0D1B3E", color:C.text, fontSize:13, fontFamily:"inherit" }}>
            <option value="all">Tous les utilisateurs</option>
            <option value="clients">Clients uniquement</option>
            <option value="prestataires">Prestataires uniquement</option>
          </select>
          <button onClick={send} disabled={sending||!title.trim()||!body.trim()} style={{ padding:"8px 16px", borderRadius:8, border:"none", background:C.violet, color:"#fff", fontWeight:700, fontSize:12, cursor:"pointer", fontFamily:"inherit", opacity:sending?0.5:1 }}>
            {sending?"Envoi…":"Envoyer 📣"}
          </button>
        </div>
        {result && <div style={{ marginTop:8, fontSize:12, color:result.ok?C.success:"#F25E5E", fontWeight:600 }}>{result.msg}</div>}
      </div>
    </>
  );
}

export function BORatings() {
  const [ratings, setRatings] = useState([]);
  const [loading, setLoading] = useState(true);
  const [deleting, setDeleting] = useState(null);
  // Les avis reçus par les CLIENTS ne sont visibles qu'ici. Décision du
  // 18/08/2026 : ils étaient enregistrés et lus par personne, ce qui est une
  // collecte sans finalité. Les montrer au prestataire avant qu'il accepte
  // aurait été l'usage naturel, mais aurait fait de la note un critère de
  // sélection — donc un pouvoir sur le client, exercé par la plateforme qui
  // l'affiche. Le back-office suffit à repérer un client problématique.
  const [vue, setVue] = useState("prestataires");
  useEffect(() => {
    boFetch({ action:"list_ratings" }).then(r=>r.json()).then(d=>{ setRatings(Array.isArray(d)?d:[]); setLoading(false); }).catch(()=>setLoading(false));
  }, []);
  const handleDelete = async (id) => {
    if (!await showConfirm("Supprimer cet avis définitivement ?")) return;
    setDeleting(id);
    // L'avis n'est retiré de la liste que si le serveur l'a réellement supprimé :
    // il disparaissait de l'écran puis réapparaissait au rechargement.
    try {
      const r = await boFetch({ action:"delete_rating", ratingId:id });
      const j = await r.json().catch(()=>({}));
      if (r.ok) setRatings(rs => rs.filter(x=>x.id!==id));
      else showToast(j.error || `Erreur ${r.status}`, "error");
    } catch(e) { showToast(e?.message || "Erreur réseau", "error"); }
    setDeleting(null);
  };
  if (loading) return <div style={{ color:C.textSub, fontSize:13, padding:"20px 0" }}>Chargement…</div>;

  const surClients = ratings.filter(r => r.reviewee_role === "client");
  const surPrestas = ratings.filter(r => r.reviewee_role !== "client");
  const liste = vue === "clients" ? surClients : surPrestas;

  // Moyenne par client, pour repérer d'un coup d'œil ceux qui posent problème.
  // Affichée à partir de TROIS avis : en dessous, un seul prestataire mécontent
  // condamnerait quelqu'un, et le chiffre ne dirait rien de la réalité.
  const parClient = {};
  for (const r of surClients) {
    const c = (parClient[r.reviewee_id] ||= { nom: r.reviewee_name, notes: [] });
    c.notes.push(Number(r.rating) || 0);
  }
  const synthese = Object.entries(parClient)
    .map(([id, c]) => ({ id, nom: c.nom, nb: c.notes.length,
                         moyenne: c.notes.reduce((a, b) => a + b, 0) / c.notes.length }))
    .filter(c => c.nb >= 3)
    .sort((a, b) => a.moyenne - b.moyenne);

  return (
    <div>
      <div style={{ fontWeight:800, color:C.text, fontSize:16, marginBottom:12 }}>⭐ Gestion des avis</div>

      <div style={{ display:"flex", gap:8, marginBottom:14 }}>
        {[{ id:"prestataires", l:`Sur les prestataires (${surPrestas.length})` },
          { id:"clients",     l:`Sur les clients (${surClients.length})` }].map(o => (
          <button key={o.id} onClick={()=>setVue(o.id)} style={{
            flex:1, padding:"9px 6px", borderRadius:10, cursor:"pointer", fontFamily:"inherit", fontSize:12,
            border:`1px solid ${vue===o.id?C.violet:C.border}`,
            background: vue===o.id ? `${C.violet}18` : "transparent",
            color: vue===o.id ? C.violet : C.textSub, fontWeight: vue===o.id?700:500,
          }}>{o.l}</button>
        ))}
      </div>

      {vue === "clients" && (
        <div style={{ background:"rgba(124,111,224,0.07)", border:`1px solid ${C.border}`, borderRadius:12, padding:"12px 14px", marginBottom:14 }}>
          <div style={{ color:C.textSub, fontSize:11, lineHeight:1.6, marginBottom: synthese.length ? 10 : 0 }}>
            Ces avis sont déposés par les prestataires et ne sont visibles nulle part ailleurs :
            ni le client, ni les autres prestataires n'y ont accès. Ils servent à repérer un
            client à qui parler, pas à le classer.
          </div>
          {synthese.length > 0 && (
            <>
              <div style={{ color:C.accentGold, fontWeight:700, fontSize:12, marginBottom:6 }}>
                Clients avec au moins 3 avis, du moins bien noté au mieux noté
              </div>
              {synthese.map(c => (
                <div key={c.id} style={{ display:"flex", justifyContent:"space-between", alignItems:"center", padding:"5px 0", borderBottom:`1px solid ${C.border}` }}>
                  <span style={{ color:C.text, fontSize:12 }}>{c.nom}</span>
                  <span style={{ color: c.moyenne < 3 ? C.danger : c.moyenne < 4 ? C.accentGold : C.success, fontSize:12, fontWeight:700 }}>
                    {c.moyenne.toFixed(1)} / 5 · {c.nb} avis
                  </span>
                </div>
              ))}
            </>
          )}
        </div>
      )}

      {!liste.length && (
        <div style={{ color:C.textSub, fontSize:13, textAlign:"center", padding:"20px 0" }}>
          {vue === "clients" ? "Aucun avis sur un client pour l'instant" : "Aucun avis pour l'instant"}
        </div>
      )}
      {liste.map(r => (
        <div key={r.id} style={{ background:"#0D1B3E", borderRadius:12, padding:"12px 14px", marginBottom:8, border:`1px solid ${C.border}` }}>
          <div style={{ display:"flex", justifyContent:"space-between", alignItems:"flex-start", gap:8 }}>
            <div style={{ flex:1 }}>
              <div style={{ display:"flex", alignItems:"center", gap:8, marginBottom:4 }}>
                <span style={{ color:C.accentGold, fontSize:14 }}>{"⭐".repeat(r.rating)}</span>
                <span style={{ color:C.textSub, fontSize:11 }}>{new Date(r.created_at).toLocaleDateString("fr-FR")}</span>
              </div>
              <div style={{ color:C.textSub, fontSize:11, marginBottom:4 }}>
                <strong style={{ color:C.text }}>{r.reviewer_name}</strong> → <strong style={{ color:C.violet }}>{r.reviewee_name}</strong>
              </div>
              {r.comment && <div style={{ color:"rgba(255,255,255,0.65)", fontSize:12, lineHeight:1.5, fontStyle:"italic" }}>"{r.comment}"</div>}
            </div>
            <button onClick={()=>handleDelete(r.id)} disabled={deleting===r.id} style={{ padding:"5px 10px", borderRadius:8, border:"1px solid rgba(242,94,94,0.3)", background:"rgba(242,94,94,0.1)", color:"#F25E5E", fontSize:11, fontWeight:600, cursor:"pointer", fontFamily:"inherit", flexShrink:0 }}>
              {deleting===r.id?"…":"🗑 Supprimer"}
            </button>
          </div>
        </div>
      ))}
    </div>
  );
}

export function BOModerationTab({ d }) {
  const [suspendEmail, setSuspendEmail]   = useState("");
  const [suspendReason, setSuspendReason] = useState("");
  const [suspending, setSuspending]       = useState(false);
  const [suspendResult, setSuspendResult] = useState(null);
  const [commMsg, setCommMsg]             = useState("");
  const [commSending, setCommSending]     = useState(false);
  const [commResult, setCommResult]       = useState(null);
  const [lastSync, setLastSync]           = useState(null);
  // Signaux de mise à disposition (CGPS art. 10B). Aucun n'est une preuve : ils
  // désignent les comptes à qui poser une question, première marche de l'escalade.
  const [signaux, setSignaux]             = useState(null);
  const [signauxErr, setSignauxErr]       = useState(null);
  const [traitement, setTraitement]       = useState({});   // clientId → { decision, note, envoi }
  const [historiques, setHistoriques]     = useState({});   // clientId → décisions passées

  const DECISIONS_CONFORMITE = [
    { id:"explications_demandees", l:"Explications demandées" },
    { id:"justificatifs_recus",    l:"Justificatifs reçus" },
    { id:"conforme",               l:"Vérifié — conforme" },
    { id:"suspendu",               l:"Mise en relation suspendue" },
    { id:"sans_suite",             l:"Classé sans suite" },
  ];

  const chargerHistorique = async (clientId) => {
    try {
      const r = await boFetch({ action:"historique_conformite", clientId });
      const j = await r.json().catch(() => []);
      setHistoriques(h => ({ ...h, [clientId]: Array.isArray(j) ? j : [] }));
    } catch (e) { console.error("[conformité] historique illisible :", e?.message); }
  };

  const traiterSignal = async (clientId) => {
    const t = traitement[clientId] || {};
    if (!t.decision) { showToast("Choisissez une décision.", "error"); return; }
    setTraitement(p2 => ({ ...p2, [clientId]: { ...t, envoi:true } }));
    try {
      const r = await boFetch({ action:"traiter_signal", clientId, decision:t.decision, note:t.note || "" });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) { showToast(j.error || `Erreur ${r.status}`, "error"); }
      else {
        showToast("Décision consignée.", "success");
        setTraitement(p2 => ({ ...p2, [clientId]: { decision:"", note:"", envoi:false } }));
        chargerHistorique(clientId);
        return;
      }
    } catch (e) { showToast(e?.message || "Erreur réseau", "error"); }
    setTraitement(p2 => ({ ...p2, [clientId]: { ...t, envoi:false } }));
  };

  useEffect(() => {
    let vivant = true;
    boFetch({ action:"signaux_mise_a_disposition" })
      .then(async r => {
        const j = await r.json().catch(() => null);
        if (!vivant) return;
        if (!r.ok) { setSignauxErr(j?.error || `Erreur ${r.status}`); setSignaux([]); return; }
        setSignaux(Array.isArray(j) ? j : []);
      })
      .catch(e => { if (vivant) { setSignauxErr(e?.message || "Erreur réseau"); setSignaux([]); } });
    return () => { vivant = false; };
  }, []);

  const handleSuspend = async () => {
    if(!suspendEmail.trim()) return;
    setSuspending(true); setSuspendResult(null);
    try {
      const r = await boFetch({ action:"list" });
      const users = await r.json();
      const user = (Array.isArray(users)?users:[]).find(u=>u.email===suspendEmail.trim());
      if(!user) { setSuspendResult({ ok:false, msg:"Email introuvable" }); setSuspending(false); return; }
      const r2 = await boFetch({ action:"suspend", profileId: user.id, reason: suspendReason.trim() });
      const j = await r2.json();
      setSuspendResult(j.success ? { ok:true, msg:`Compte ${suspendEmail} suspendu.` } : { ok:false, msg:"Erreur lors de la suspension" });
      if(j.success) { setSuspendEmail(""); setSuspendReason(""); }
    } catch(e) { setSuspendResult({ ok:false, msg:"Erreur réseau" }); }
    setSuspending(false);
  };

  const handleComm = async () => {
    if(!commMsg.trim()) return;
    // Même règle que la notification à tous (décision D6, 14/10/2026).
    if (!await showConfirm("Envoyer cette communication à tous les prestataires actifs qui ont accepté les communications ?\n\nElle part tout de suite et ne peut pas être rattrapée.")) return;
    setCommSending(true); setCommResult(null);
    try {
      const r = await boFetch({ action:"send_global_comm", message: commMsg });
      const j = await r.json();
      // Le nombre réellement accepté par Resend, et les échecs : « envoyée à
      // tous » s'affichait même quand une partie était refusée (30/10/2026).
      setCommResult(j.success
        ? { ok: !j.echecs, msg: j.echecs ? `Envoyée à ${j.sent} prestataire(s) — ${j.echecs} envoi(s) en échec.` : `Communication envoyée à ${j.sent} prestataire(s).` }
        : { ok:false, msg: j.error || "Erreur lors de l'envoi" });
      if(j.success) setCommMsg("");
    } catch { setCommResult({ ok:false, msg:"Erreur réseau" }); }
    setCommSending(false);
    setTimeout(()=>setCommResult(null), 4000);
  };

  const handleSync = () => setLastSync(new Date().toLocaleTimeString("fr-FR"));

  return (
    <>
      <div style={{ fontWeight:800, color:C.text, fontSize:13, marginBottom:12 }}>🚨 Alertes actives</div>
      {d.users.pending > 0 && <AlertRow a={{ icon:"📋", text:`${d.users.pending} compte(s) en attente de validation`, color:"#F39C12", urgent:true }} />}
      {d.tickets?.open > 0 && <AlertRow a={{ icon:"🎧", text:`${d.tickets.open} ticket(s) support non traités`, color:"#E74C3C", urgent:true }} />}
      {d.users.pending === 0 && !d.tickets?.open && <div style={{ color:C.textMuted, fontSize:12, textAlign:"center", padding:"12px 0" }}>✅ Aucune alerte active</div>}

      <div style={{ fontWeight:800, color:C.text, fontSize:13, margin:"18px 0 10px" }}>🕵️ Schémas de mise à disposition</div>
      <div style={{ background:"#0D1B3E", border:`1px solid ${C.border}`, borderRadius:13, padding:"14px", marginBottom:14 }}>
        <div style={{ color:C.textSub, fontSize:11, lineHeight:1.6, marginBottom:10 }}>
          Intervenir chez un tiers est licite (CGPS art. 10B). Ce qui ne l'est pas, c'est de fournir
          une personne désignée, à l'heure, à un tiers qui la dirige. Ces signaux ne prouvent rien —
          ils indiquent à qui demander des explications.
        </div>
        {signaux === null && <div style={{ color:C.textMuted, fontSize:12 }}>Analyse en cours…</div>}
        {signauxErr && <div style={{ color:C.danger, fontSize:12 }}>Analyse impossible : {signauxErr}</div>}
        {signaux && signaux.length === 0 && !signauxErr && (
          <div style={{ color:C.textMuted, fontSize:12 }}>Aucun schéma récurrent détecté.</div>
        )}
        {signaux && signaux.map(sg => (
          <div key={sg.client_id} style={{ background:"rgba(240,180,41,0.06)", border:"1px solid rgba(240,180,41,0.25)", borderRadius:10, padding:"10px 12px", marginBottom:8 }}>
            <div style={{ color:C.accentGold, fontWeight:700, fontSize:12, marginBottom:4, display:"flex", alignItems:"center", gap:8, flexWrap:"wrap" }}>
              {sg.client}
              {sg.presence_continue && (
                <span style={{ background:"rgba(242,94,94,0.15)", border:"1px solid rgba(242,94,94,0.45)", color:C.danger, borderRadius:6, padding:"2px 7px", fontSize:10, fontWeight:800, letterSpacing:0.3 }}>
                  PRÉSENCE CONTINUE
                </span>
              )}
            </div>
            <div style={{ color:C.textSub, fontSize:11, lineHeight:1.7 }}>
              {sg.occurrences_meme_lieu} interventions <strong style={{ color:C.text }}>non déclarées</strong> au même endroit, hors de sa ville
              {sg.ville_compte ? ` (compte déclaré à ${sg.ville_compte})` : ""}<br/>
              Lieu récurrent : <span style={{ color:C.text }}>{sg.lieu_recurrent || "—"}</span><br/>
              {/* L'axe de la durée. La récurrence dit qu'un endroit revient ;
                  la continuité dit s'il s'agit d'un renfort ponctuel ou d'une
                  place tenue mois après mois. Les chiffres sont donnés bruts,
                  jamais présentés comme un seuil à ne pas franchir : aucun
                  texte n'en fixe, et le prétendre fournirait à l'adversaire la
                  preuve qu'ALANE se croyait protégée. */}
              {sg.mois_distincts > 0 && (
                <>
                  Sur ce lieu : <span style={{ color:C.text }}>{sg.mois_consecutifs} mois consécutif{sg.mois_consecutifs > 1 ? "s" : ""}</span>
                  {sg.mois_distincts !== sg.mois_consecutifs ? ` (${sg.mois_distincts} mois au total)` : ""} ·
                  jusqu'à <span style={{ color:C.text }}>{sg.jours_max_par_mois} jour{sg.jours_max_par_mois > 1 ? "s" : ""}</span> dans un même mois
                  {sg.premiere_intervention ? ` · du ${sg.premiere_intervention} au ${sg.derniere_intervention}` : ""}<br/>
                </>
              )}
              {sg.prestataires_distincts} prestataire{sg.prestataires_distincts > 1 ? "s" : ""} distinct{sg.prestataires_distincts > 1 ? "s" : ""} ·
              durée moyenne {sg.duree_moyenne_h} h · {sg.interventions_hors_ville}/{sg.total_prestations} prestations concernées<br/>
              <span style={{ color: sg.declarations > 0 ? C.success : C.danger, fontWeight:700 }}>
                {sg.declarations > 0
                  ? `${sg.declarations} prestation(s) déclarée(s) par ailleurs — schéma probablement légitime`
                  : "Ce client n'a jamais déclaré le lieu d'aucune prestation"}
              </span>
            </div>
            {sg.exemple_declaration && (
              <div style={{ marginTop:8, paddingTop:8, borderTop:"1px solid rgba(255,255,255,0.08)", color:C.textMuted, fontSize:10.5, lineHeight:1.6 }}>
                <div><strong style={{ color:C.textSub }}>Bénéficiaire :</strong> {sg.exemple_declaration.beneficiaire}</div>
                <div><strong style={{ color:C.textSub }}>Service vendu :</strong> {sg.exemple_declaration.service_vendu}</div>
                <div><strong style={{ color:C.textSub }}>Livrable :</strong> {sg.exemple_declaration.livrable}</div>
                <div><strong style={{ color:C.textSub }}>Organise le travail :</strong> {sg.exemple_declaration.organisateur}</div>
              </div>
            )}
            {/* Une détection qu'on ne traite pas prouve qu'on savait. La décision et
                son motif sont consignés dans bo_logs, horodatés. */}
            <div style={{ marginTop:10, paddingTop:9, borderTop:"1px solid rgba(255,255,255,0.08)" }}>
              <div style={{ display:"flex", flexWrap:"wrap", gap:5, marginBottom:7 }}>
                {DECISIONS_CONFORMITE.map(d => {
                  const actif = traitement[sg.client_id]?.decision === d.id;
                  return (
                    <button key={d.id}
                      onClick={()=>setTraitement(p2=>({ ...p2, [sg.client_id]: { ...(p2[sg.client_id]||{}), decision:d.id } }))}
                      style={{ padding:"5px 9px", borderRadius:7, cursor:"pointer", fontFamily:"inherit", fontSize:10.5, fontWeight:700,
                        border:`1px solid ${actif ? C.violet : C.border}`,
                        background: actif ? `${C.violet}22` : "transparent",
                        color: actif ? C.violet : C.textSub }}>
                      {d.l}
                    </button>
                  );
                })}
              </div>
              <input
                value={traitement[sg.client_id]?.note || ""}
                onChange={e=>setTraitement(p2=>({ ...p2, [sg.client_id]: { ...(p2[sg.client_id]||{}), note:e.target.value } }))}
                placeholder="Motif ou observation — obligatoire pour classer sans suite"
                style={{ width:"100%", background:"rgba(255,255,255,0.05)", border:`1px solid ${C.border}`, borderRadius:7, color:C.text, fontSize:11, padding:"7px 9px", fontFamily:"inherit", marginBottom:7, boxSizing:"border-box" }} />
              <div style={{ display:"flex", gap:7 }}>
                <button onClick={()=>traiterSignal(sg.client_id)} disabled={traitement[sg.client_id]?.envoi}
                  style={{ flex:1, padding:"8px", borderRadius:8, border:"none", background:C.violet, color:"#fff", fontWeight:700, fontSize:11.5, cursor:"pointer", fontFamily:"inherit", opacity:traitement[sg.client_id]?.envoi?0.5:1 }}>
                  {traitement[sg.client_id]?.envoi ? "Enregistrement…" : "Consigner la décision"}
                </button>
                <button onClick={()=>chargerHistorique(sg.client_id)}
                  style={{ padding:"8px 12px", borderRadius:8, border:`1px solid ${C.border}`, background:"transparent", color:C.textSub, fontWeight:700, fontSize:11.5, cursor:"pointer", fontFamily:"inherit" }}>
                  Historique
                </button>
              </div>
              {historiques[sg.client_id] && (
                <div style={{ marginTop:8, color:C.textMuted, fontSize:10.5, lineHeight:1.6 }}>
                  {historiques[sg.client_id].length === 0
                    ? "Aucune décision consignée à ce jour."
                    : historiques[sg.client_id].map((h,i) => (
                        <div key={i}>
                          {new Date(h.created_at).toLocaleDateString("fr-FR")} — {String(h.action).replace("conformite_","").replace(/_/g," ")}
                          {h.reason ? ` · ${h.reason}` : ""}
                        </div>
                      ))}
                </div>
              )}
            </div>
          </div>
        ))}
      </div>

      <div style={{ fontWeight:800, color:C.text, fontSize:13, margin:"18px 0 10px" }}>🔒 Suspendre un compte</div>
      <div style={{ background:"#0D1B3E", border:`1px solid ${C.border}`, borderRadius:13, padding:"14px", marginBottom:14 }}>
        <input value={suspendEmail} onChange={e=>setSuspendEmail(e.target.value)} placeholder="Email du compte à suspendre"
          style={{ width:"100%", background:"rgba(255,255,255,0.06)", border:`1px solid ${C.border}`, borderRadius:8, padding:"10px 12px", color:C.text, fontSize:13, fontFamily:"inherit", boxSizing:"border-box", marginBottom:8 }} />
        <input value={suspendReason} onChange={e=>setSuspendReason(e.target.value)} placeholder="Raison (optionnel)"
          style={{ width:"100%", background:"rgba(255,255,255,0.06)", border:`1px solid ${C.border}`, borderRadius:8, padding:"10px 12px", color:C.text, fontSize:13, fontFamily:"inherit", boxSizing:"border-box", marginBottom:10 }} />
        <button onClick={handleSuspend} disabled={suspending||!suspendEmail.trim()}
          style={{ padding:"10px 20px", borderRadius:10, border:"none", background:C.danger, color:C.white, fontWeight:700, fontSize:13, cursor:"pointer", fontFamily:"inherit", opacity:suspending||!suspendEmail.trim()?0.5:1 }}>
          {suspending?"Suspension…":"🔒 Suspendre"}
        </button>
        {suspendResult && <div style={{ marginTop:8, fontSize:12, color:suspendResult.ok?C.success:C.accent, fontWeight:600 }}>{suspendResult.ok?"✅":"❌"} {suspendResult.msg}</div>}
      </div>

      <div style={{ fontWeight:800, color:C.text, fontSize:13, margin:"18px 0 10px" }}>📧 Communication globale</div>
      <div style={{ background:"#0D1B3E", border:`1px solid ${C.border}`, borderRadius:13, padding:"14px", marginBottom:14 }}>
        <div style={{ color:C.gray, fontSize:11, lineHeight:1.6, marginBottom:10 }}>
          Cet envoi relève de la <strong>prospection commerciale</strong> : il ne part qu'aux prestataires
          ayant expressément consenti à en recevoir (art. L.34-5 du CPCE). Les messages liés à une
          prestation — confirmation, rappel, validation, versement — ne passent pas par ici et partent
          à tout le monde.
        </div>
        <textarea value={commMsg} onChange={e=>setCommMsg(e.target.value)} placeholder="Message commercial, envoyé aux seuls prestataires ayant donné leur accord…" rows={3}
          style={{ width:"100%", background:"rgba(255,255,255,0.06)", border:`1px solid ${C.border}`, borderRadius:8, padding:"10px 12px", color:C.text, fontSize:13, fontFamily:"inherit", boxSizing:"border-box", resize:"vertical", marginBottom:10 }} />
        <button onClick={handleComm} disabled={commSending||!commMsg.trim()}
          style={{ padding:"10px 20px", borderRadius:10, border:"none", background:C.violet, color:C.white, fontWeight:700, fontSize:13, cursor:"pointer", fontFamily:"inherit", opacity:commSending||!commMsg.trim()?0.5:1 }}>
          {commSending?"Envoi…":"📧 Envoyer"}
        </button>
        {commResult && <div style={{ marginTop:8, fontSize:12, color:commResult.ok?C.success:C.accent, fontWeight:600 }}>{commResult.ok?"✅":"❌"} {commResult.msg}</div>}
      </div>

      <InfoMailSection />

      <BroadcastNotifSection />

      <div style={{ fontWeight:800, color:C.text, fontSize:13, margin:"18px 0 10px" }}>🔧 Outils</div>
      <div onClick={handleSync} style={{ background:"#0D1B3E", borderRadius:13, padding:"12px 14px", marginBottom:8, display:"flex", alignItems:"center", gap:10, cursor:"pointer" }}
        onMouseEnter={e=>e.currentTarget.style.transform="translateX(4px)"}
        onMouseLeave={e=>e.currentTarget.style.transform="translateX(0)"}>
        <div style={{ width:38, height:38, borderRadius:11, background:`${C.indigo}15`, display:"flex", alignItems:"center", justifyContent:"center", fontSize:18 }}>🔄</div>
        <div style={{ flex:1 }}>
          <div style={{ fontWeight:600, color:C.text, fontSize:13 }}>Synchroniser les données</div>
          {lastSync && <div style={{ color:C.textMuted, fontSize:11 }}>Dernier sync : {lastSync}</div>}
        </div>
        <span style={{ color:C.textSub, fontSize:16 }}>›</span>
      </div>
    </>
  );
}

function StripeStatsCard() {
  const [stats, setStats]     = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError]     = useState(null);

  useEffect(() => {
    boFetch({ action: "stripe_stats" })
      .then(r => r.json())
      .then(j => {
        if (j.error) { setError(j.error); }
        else { setStats(j); }
        setLoading(false);
      })
      .catch(() => { setError("Erreur réseau"); setLoading(false); });
  }, []);

  const fmt = (n) => typeof n === "number" ? n.toLocaleString("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : "—";

  return (
    <div style={{ background:"#0D1B3E", border:"1px solid rgba(255,255,255,0.08)", borderRadius:16, padding:"16px", marginBottom:16, boxShadow:"0 2px 12px rgba(0,0,0,0.4)" }}>
      <div style={{ fontWeight:800, color:C.text, fontSize:13, marginBottom:12 }}>💳 Données Stripe en temps réel</div>
      {/* Clé de test : argent fictif, et partagé avec la recette jusqu'à la
          bascule de Stripe en réel (IMMATRICULATION.md §7). Ces montants se
          lisaient comme un vrai solde (relecture du 09/10/2026). */}
      {!loading && !error && stats?.mode === "test" && (
        <div style={{ background:"rgba(240,180,41,0.12)", border:"1px solid rgba(240,180,41,0.45)", borderRadius:10, padding:"9px 12px", marginBottom:12, color:C.accentGold, fontSize:12, fontWeight:700, lineHeight:1.5 }}>
          🧪 MODE TEST — argent fictif (carte de test 4242…). Ces montants incluent les essais automatiques de la recette : ils ne reflètent aucune activité réelle.
        </div>
      )}
      {loading && (
        <div style={{ textAlign:"center", color:"rgba(255,255,255,0.6)", padding:"20px 0", fontSize:13 }}>Chargement…</div>
      )}
      {!loading && error && (
        <div style={{ textAlign:"center", color:"rgba(255,255,255,0.6)", padding:"16px 0", fontSize:12 }}>
          ⚠️ {error === "Stripe non configuré" ? "Stripe n'est pas configuré sur ce projet." : error}
        </div>
      )}
      {!loading && !error && stats && (
        <div style={{ display:"grid", gridTemplateColumns:"1fr 1fr", gap:10 }}>
          <div style={{ background:"rgba(255,255,255,0.04)", borderRadius:12, padding:"14px 12px" }}>
            <div style={{ fontSize:20, marginBottom:6 }}>💳</div>
            <div style={{ fontWeight:800, color:C.success, fontSize:18 }}>{fmt(stats.available)} €</div>
            <div style={{ color:C.textSub, fontSize:11, marginTop:2 }}>Solde disponible</div>
          </div>
          <div style={{ background:"rgba(255,255,255,0.04)", borderRadius:12, padding:"14px 12px" }}>
            <div style={{ fontSize:20, marginBottom:6 }}>⏳</div>
            <div style={{ fontWeight:800, color:C.accentGold, fontSize:18 }}>{fmt(stats.pending)} €</div>
            <div style={{ color:C.textSub, fontSize:11, marginTop:2 }}>En attente</div>
          </div>
          <div style={{ background:"rgba(255,255,255,0.04)", borderRadius:12, padding:"14px 12px" }}>
            <div style={{ fontSize:20, marginBottom:6 }}>📊</div>
            <div style={{ fontWeight:800, color:C.violet, fontSize:18 }}>{fmt(stats.last30days.volume)} €</div>
            <div style={{ color:C.textSub, fontSize:11, marginTop:2 }}>Encaissé sur 30 jours, remboursements déduits · <strong style={{ color:C.text }}>{stats.last30days.count}</strong> paiement{stats.last30days.count>1?"s":""}</div>
          </div>
          <div style={{ background:"rgba(240,180,41,0.08)", border:"1px solid rgba(240,180,41,0.2)", borderRadius:12, padding:"14px 12px" }}>
            <div style={{ fontSize:20, marginBottom:6 }}>💰</div>
            <div style={{ fontWeight:800, color:"#F0B429", fontSize:18 }}>{fmt(stats.last30days.verse)} €</div>
            <div style={{ color:C.textSub, fontSize:11, marginTop:2 }}>Versé aux prestataires sur 30 jours</div>
          </div>
          {stats.last30days.complet === false && (
            <div style={{ gridColumn:"1/-1", color:C.textMuted, fontSize:11 }}>⚠️ Plus de 300 opérations sur 30 jours : seules les 300 dernières sont comptées.</div>
          )}
        </div>
      )}
    </div>
  );
}

export function BOExportCSV({ d }) {
  const [exporting, setExporting] = useState(false);
  const doExport = async () => {
    setExporting(true);
    try {
      const r = await boFetch({ action:"list" });
      const users = await r.json();
      // L'IBAN complet ne figure plus dans l'export : un fichier de coordonnées
      // bancaires posé sur un poste de travail est le pire endroit où elles
      // puissent se trouver. Les quatre derniers caractères suffisent à
      // rapprocher une ligne d'un compte ; la valeur complète se consulte fiche
      // par fiche, et cette consultation est tracée.
      const rows = [["ID","Prénom","Nom","Email","Rôle","Statut","Date naissance","Téléphone","IBAN (4 derniers)","Type compte","Société","Créé le"]];
      (Array.isArray(users) ? users : []).forEach(u => {
        rows.push([u.id,u.prenom||"",u.nom||"",u.email||"",u.role||"",u.status||"",u.date_naissance||"",u.telephone||"",u.rib_fin?`••••${u.rib_fin}`:"",u.type_compte||"",u.societe_nom||"",u.created_at?.slice(0,10)||""]);
      });
      const csv = rows.map(r=>r.map(v=>`"${String(v).replace(/"/g,'""')}"`).join(",")).join("\n");
      const blob = new Blob(["﻿"+csv], { type:"text/csv;charset=utf-8;" });
      const url  = URL.createObjectURL(blob);
      const a    = document.createElement("a");
      a.href = url; a.download = `alane-comptes-${new Date().toISOString().slice(0,10)}.csv`;
      a.click(); URL.revokeObjectURL(url);
      // Journaliser l'export (piste d'audit — contient des données sensibles IBAN/KBIS)
      boFetch({ action:"bo_log_export", details:{ type:"csv_comptes", count:(Array.isArray(users)?users.length:0) } }).catch(()=>{});
    } catch (e) { console.error("[BO] export des comptes échoué :", e.message); }
    setExporting(false);
  };
  return (
    <button onClick={doExport} disabled={exporting} style={{ flex:1, padding:"13px", borderRadius:r, border:`1px solid ${C.border}`, background:"#0D1B3E", color:C.text, fontWeight:700, fontSize:13, cursor:"pointer", fontFamily:"inherit", opacity:exporting?0.7:1 }}>
      {exporting?"⏳ Export…":"📊 Export CSV"}
    </button>
  );
}

export function BOExportMissions() {
  const [exporting, setExporting] = useState(false);
  const doExport = async () => {
    setExporting(true);
    try {
      const r = await boFetch({ action: "list_missions_export" });
      const prestations = await r.json();
      if (!r.ok || !Array.isArray(prestations)) throw new Error(prestations?.error || `export refusé (${r.status})`);
      // Uniquement des montants enregistrés. La « commission ALANE » était
      // calculée à 20 % du prix — un taux qui n'existe pas : ALANE se rémunère
      // sur ses frais de service (relecture du 24/10/2026). Un export que le
      // comptable reprendrait tel quel ne doit rien inventer.
      const rows = [["ID","Date création","Date prestation","Secteur","Métier","Heures","Tarif/h (€)","Montant de la prestation (€)","Versement prestataire (€)","État du versement","Statut","Paiement Stripe"]];
      prestations.forEach(m => {
        rows.push([m.id, m.created_at?.slice(0,10)||"", m.date||"", m.sector||"", m.metier||"", m.hours||"", m.tarif_horaire||"",
          m.montant_total ?? "", m.payout_amount ?? "", m.payout_status||"", m.status||"", m.stripe_payment_intent||""]);
      });
      const csv = rows.map(r=>r.map(v=>`"${String(v).replace(/"/g,'""')}"`).join(",")).join("\n");
      const blob = new Blob(["﻿"+csv], { type:"text/csv;charset=utf-8;" });
      const url  = URL.createObjectURL(blob);
      const a    = document.createElement("a");
      a.href = url; a.download = `alane-prestations-comptable-${new Date().toISOString().slice(0,10)}.csv`;
      a.click(); URL.revokeObjectURL(url);
    } catch (e) {
      console.error("[BO] export comptable échoué :", e.message);
      showToast(`Export non produit : ${e.message}`, "error");
    }
    setExporting(false);
  };
  return (
    <button onClick={doExport} disabled={exporting} style={{ flex:1, padding:"13px", borderRadius:r, border:`1px solid ${C.border}`, background:"#0D1B3E", color:C.text, fontWeight:700, fontSize:13, cursor:"pointer", fontFamily:"inherit", opacity:exporting?0.7:1 }}>
      {exporting ? "⏳ Export…" : "🧾 Export comptable"}
    </button>
  );
}

// Journal comptable du mois : chaque mouvement du compte Stripe (paiements,
// remboursements, versements, frais Stripe, virements bancaires), suivi des
// totaux par nature. C'est le fichier à remettre au comptable ; l'export des
// prestations ci-dessus n'en est pas un (api/_journal_comptable.js).
// Pilotage de l'activité (01/11/2026) : les trois chiffres à suivre chaque
// semaine. Demandes servies basses → il manque des prestataires ; délai long →
// les clients attendent ; retour bas → qualité ou prix (api/_pilotage.js).
export function BOPilotage() {
  const [jours, setJours] = useState(30);
  const [p, setP] = useState(null);
  const [erreur, setErreur] = useState("");
  useEffect(() => {
    let actif = true;
    setErreur("");
    boFetch({ action: "pilotage_activite", jours })
      .then(r => r.json().then(j => ({ ok: r.ok, j })))
      .then(({ ok, j }) => { if (!actif) return; if (!ok) throw new Error(j?.error || "tableau indisponible"); setP(j); })
      .catch(e => { console.error("[BO] pilotage :", e.message); if (actif) setErreur(e.message); });
    return () => { actif = false; };
  }, [jours]);
  const pct = (x) => x == null ? "—" : `${Math.round(x * 100)} %`;
  const delai = (min) => {
    if (min == null) return "—";
    if (min < 60) return `${Math.round(min)} min`;
    if (min < 48 * 60) return `${Math.round(min / 6) / 10} h`.replace(".", ",");
    return `${Math.round(min / 144) / 10} j`.replace(".", ",");
  };
  const tuile = (titre, valeur, detail, aide) => (
    <div style={{ flex:"1 1 150px", background:"#091530", borderRadius:12, padding:"12px", border:`1px solid ${C.border}` }}>
      <div style={{ color:C.textSub, fontSize:11, fontWeight:700 }}>{titre}</div>
      <div style={{ color:C.text, fontSize:24, fontWeight:800, margin:"4px 0" }}>{valeur}</div>
      <div style={{ color:C.textSub, fontSize:11, lineHeight:1.4 }}>{detail}</div>
      <div style={{ color:C.textMuted, fontSize:10, marginTop:6, lineHeight:1.4 }}>{aide}</div>
    </div>
  );
  return (
    <div style={{ background:"#0D1B3E", borderRadius:16, padding:"14px 16px", marginBottom:14, boxShadow:"0 2px 12px rgba(0,0,0,0.4)" }}>
      <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center", marginBottom:10, gap:8 }}>
        <div style={{ fontWeight:800, color:C.text, fontSize:13 }}>📈 Pilotage de l'activité</div>
        <select value={jours} onChange={e => setJours(Number(e.target.value))}
          style={{ background:"#091530", color:C.text, border:`1px solid ${C.border}`, borderRadius:8, padding:"6px 8px", fontSize:16, fontFamily:"inherit" }}>
          <option value={7}>7 jours</option><option value={30}>30 jours</option><option value={90}>90 jours</option><option value={365}>1 an</option>
        </select>
      </div>
      {erreur && <div style={{ color:C.danger, fontSize:12 }}>Tableau non calculé : {erreur}</div>}
      {!p && !erreur && <div style={{ color:C.textSub, fontSize:12 }}>Calcul…</div>}
      {p && <>
        <div style={{ display:"flex", gap:8, flexWrap:"wrap" }}>
          {tuile("Demandes servies", pct(p.taux_servies),
            `${p.servies} sur ${p.tranchees} réservation(s) payée(s)${p.annulees ? `, dont ${p.annulees} annulée(s)` : ""}${p.en_attente ? ` · ${p.en_attente} en attente` : ""}`,
            "Bas : il manque des prestataires validés.")}
          {tuile("Délai d'acceptation", p.delai_disponible ? delai(p.delai_mediane_min) : "—",
            p.delai_disponible ? `médiane sur ${p.delai_mesures} acceptation(s)` : "disponible après la mise à jour de la base",
            "Long : les clients attendent et repartent.")}
          {tuile("Clients qui reviennent", pct(p.taux_retour),
            `${p.clients_revenus} sur ${p.clients_servis} client(s) servi(s) ont réservé au moins 2 fois (hors semaines de série, sur 12 mois)`,
            "Bas : qualité ou prix à revoir.")}
        </div>
        {p.par_secteur?.length > 0 && (
          <div style={{ marginTop:10 }}>
            {p.par_secteur.map(s => (
              <div key={s.secteur} style={{ display:"flex", justifyContent:"space-between", fontSize:12, color:C.textSub, padding:"4px 0", borderBottom:`1px solid ${C.grayLight}` }}>
                <span>{s.secteur}</span>
                <span>{s.servies}/{s.demandes} servie(s) · {pct(s.demandes ? s.servies / s.demandes : null)}</span>
              </div>
            ))}
          </div>
        )}
        {p.demandes === 0 && <div style={{ color:C.textMuted, fontSize:11, marginTop:8 }}>Aucune réservation payée sur la période.</div>}
      </>}
    </div>
  );
}

export function BOExportJournal() {
  const moisPrecedent = () => {
    const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - 1);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
  };
  const [mois, setMois] = useState(moisPrecedent);
  const [etat, setEtat] = useState("");
  const enCours = etat !== "";
  const doExport = async () => {
    setEtat("⏳ Lecture…");
    try {
      const lignes = [];
      let apres = null, mode = "test";
      // 60 tranches de 600 mouvements : bien au-delà d'un mois réel. Au-delà,
      // l'export s'arrête et le dit plutôt que de rendre un fichier incomplet.
      for (let tour = 0; tour < 60; tour++) {
        const r = await boFetch({ action: "export_comptable", mois, apres });
        const j = await r.json().catch(() => null);
        if (!r.ok || !j || !Array.isArray(j.lignes)) throw new Error(j?.error || `export refusé (${r.status})`);
        lignes.push(...j.lignes);
        mode = j.mode;
        setEtat(`⏳ ${lignes.length} mouvement(s)…`);
        apres = j.suite;
        if (!apres) break;
      }
      if (apres) throw new Error("plus de 36 000 mouvements sur le mois — export interrompu");
      const montant = (x) => x == null ? "" : Number(x).toFixed(2).replace(".", ",");
      const rows = [];
      if (mode !== "live") rows.push(["ATTENTION : compte Stripe en mode TEST — paiements fictifs, recette et production mêlées"]);
      rows.push(["Date (Paris)","Nature","Montant (€)","Frais Stripe (€)","Net (€)","Dont frais de service ALANE (€)","Prestation","Métier","Prestation connue","Description","Mouvement Stripe","Origine","Paiement","Disponible le"]);
      lignes.forEach(l => rows.push([l.date, l.nature, montant(l.montant), montant(l.frais_stripe), montant(l.net), montant(l.frais_service),
        l.prestation, l.metier, l.connue == null ? "" : (l.connue ? "oui" : "non"), l.description, l.mouvement, l.origine, l.paiement, l.disponible_le]));
      rows.push([]);
      rows.push(["TOTAUX DU MOIS","Nature","Montant (€)","Frais Stripe (€)","Net (€)","Nombre"]);
      totauxJournal(lignes).forEach(t => rows.push(["", t.nature, montant(t.montant), montant(t.frais_stripe), montant(t.net), t.nombre]));
      const csv = rows.map(r=>r.map(v=>`"${String(v ?? "").replace(/"/g,'""')}"`).join(";")).join("\n");
      const blob = new Blob(["\ufeff"+csv], { type:"text/csv;charset=utf-8;" });
      const url  = URL.createObjectURL(blob);
      const a    = document.createElement("a");
      a.href = url; a.download = `alane-journal-comptable-${mois}${mode !== "live" ? "-TEST" : ""}.csv`;
      a.click(); URL.revokeObjectURL(url);
      showToast(`Journal de ${mois} : ${lignes.length} mouvement(s)`, "success");
    } catch (e) {
      console.error("[BO] journal comptable échoué :", e.message);
      showToast(`Journal non produit : ${e.message}`, "error");
    }
    setEtat("");
  };
  return (
    <div style={{ background:"#0D1B3E", borderRadius:16, padding:"14px 16px", marginBottom:16, boxShadow:"0 2px 12px rgba(0,0,0,0.4)" }}>
      <div style={{ fontWeight:800, color:C.text, fontSize:13, marginBottom:4 }}>📒 Journal comptable du mois</div>
      <div style={{ color:C.textSub, fontSize:11, marginBottom:10 }}>Tous les mouvements Stripe du mois — paiements, remboursements, versements, frais — et leurs totaux. Le fichier à remettre au comptable.</div>
      <div style={{ display:"flex", gap:8 }}>
        <input type="month" value={mois} onChange={e => setMois(e.target.value)} disabled={enCours}
          style={{ flex:1, padding:"10px", borderRadius:r, border:`1px solid ${C.border}`, background:"#091530", color:C.text, fontSize:16, fontFamily:"inherit" }} />
        <button onClick={doExport} disabled={enCours || !/^\d{4}-\d{2}$/.test(mois)} style={{ flex:1, padding:"10px", borderRadius:r, border:`1px solid ${C.border}`, background:C.violet, color:"#fff", fontWeight:700, fontSize:13, cursor:"pointer", fontFamily:"inherit", opacity:enCours?0.7:1 }}>
          {etat || "Télécharger"}
        </button>
      </div>
    </div>
  );
}

export function BOExportPDF({ d }) {
  const doPDF = () => {
    const lines = [
      "RAPPORT FINANCIER ALANE",
      `Généré le : ${new Date().toLocaleDateString("fr-FR")}`,
      "",
      "── UTILISATEURS ──",
      `Clients : ${d.users?.clients || 0}`,
      `Prestataires : ${d.users?.prestataires || 0}`,
      `Total : ${d.users?.total || 0}`,
      `En attente validation : ${d.users?.pending || 0}`,
      "",
      "── MISSIONS ──",
      `Total : ${d.missions?.total || 0}`,
      `Ouvertes : ${d.missions?.open || 0}`,
      `Assignées : ${d.missions?.assigned || 0}`,
      `Terminées : ${d.missions?.terminees || 0}`,
      `Taux completion : ${d.missions?.tauxCompletion || 0}%`,
      "",
      "── FINANCE ──",
      `CA Total (prestations terminées) : ${formatMontant(d.finance?.caTotal || 0)}`,
      "",
      "── TICKETS SUPPORT ──",
      `Ouverts : ${d.tickets?.open || 0}`,
      `Total : ${d.tickets?.total || 0}`,
    ];
    const blob = new Blob([lines.join("\n")], { type:"text/plain;charset=utf-8;" });
    const url  = URL.createObjectURL(blob);
    const a    = document.createElement("a");
    a.href = url; a.download = `alane-rapport-${new Date().toISOString().slice(0,10)}.txt`;
    a.click(); URL.revokeObjectURL(url);
  };
  return (
    <button onClick={doPDF} style={{ flex:1, padding:"13px", borderRadius:r, border:"none", background:`linear-gradient(135deg,${C.violet},${C.indigo})`, color:C.white, fontWeight:700, fontSize:13, cursor:"pointer", fontFamily:"inherit" }}>
      📄 Rapport
    </button>
  );
}

export function EmailTestButton() {
  const [status, setStatus] = useState("idle"); // idle | sending | ok | error
  const send = async () => {
    setStatus("sending");
    try {
      const r = await boFetch({ action:"send_test_email" });
      const j = await r.json();
      setStatus(j.success ? "ok" : "error");
    } catch { setStatus("error"); }
    setTimeout(()=>setStatus("idle"), 4000);
  };
  return (
    <button onClick={send} disabled={status==="sending"} style={{ padding:"10px 20px", borderRadius:r, border:"none", background:status==="ok"?C.success:status==="error"?"#E74C3C":C.violet, color:"#fff", fontWeight:700, fontSize:13, cursor:"pointer", fontFamily:"inherit", opacity:status==="sending"?0.7:1 }}>
      {status==="sending"?"Envoi…":status==="ok"?"✅ Envoyé !":status==="error"?"❌ Erreur":"Envoyer email test"}
    </button>
  );
}

// Le back-office est servi sur admin.alane.fr, l'application sur www.alane.fr :
// deux origines, donc deux stockages locaux distincts. Ce bouton effaçait des
// clés qui n'ont jamais existé de son côté — il ne pouvait pas fonctionner.
// Il envoie désormais le navigateur sur l'application avec `?tutoriel=reset` ;
// c'est elle qui efface ses propres repères et relance le tutoriel.
//
// Le rôle est passé explicitement : sans lui, l'application montrait le
// tutoriel correspondant à la session ouverte — donc jamais celui du
// prestataire tant qu'on n'était pas connecté en prestataire. Les deux versions
// sont différentes et doivent toutes deux être relisibles depuis ici.
function ResetOnboardingButton({ role, libelle }) {
  return (
    <button onClick={() => window.location.assign(`${origineApp()}/?tutoriel=reset&role=${role}`)}
      style={{ flex:1, padding:"9px 12px", borderRadius:r, border:`1px solid ${C.border}`, background:"transparent", color:C.textSub, fontSize:12, fontWeight:600, cursor:"pointer", fontFamily:"inherit" }}>
      {libelle}
    </button>
  );
}

export function BOTest({ onNavigate }) {
  const MOCK_P = {
    id:"bo-test-001", name:"Jean Demo", jobTitle:"Agent de démonstration", role:"Agent de démonstration",
    avatar:"🧪", color:C.violet, rating:4.8, reviews:42, hourlyRate:"20 €/h HT", rateNum:20, tarifNet:15,
    available:true, sector:"logistique", skills:["Test","Démo","Présentation"], experience:"5 ans",
    distance:"0,5 km", responseTime:"~2 min", prestations:42, bio:"Prestataire fictif pour les tests BO.",
  };

  const clientScreens = [
    { id:"home",              label:"Accueil client",          icon:"🏠" },
    { id:"catalogue",         label:"Catalogue secteurs",      icon:"🗂️" },
    { id:"search_filters",    label:"Recherche / filtres",     icon:"🔍" },
    { id:"dashboard",         label:"Dashboard client",        icon:"📊" },
    { id:"mission_history",   label:"Historique prestations",     icon:"📋" },
    { id:"cashback",          label:"Cashback",                icon:"💰" },
    { id:"notifications",     label:"Notifications",           icon:"🔔" },
    { id:"favorites",         label:"Favoris",                 icon:"❤️" },
    { id:"mission_request",   label:"Créer une prestation",       icon:"➕" },
    { id:"team_booking",      label:"Réservation équipe",      icon:"👥" },
    { id:"settings",          label:"Paramètres",              icon:"⚙️" },
  ];

  const clientFlowScreens = [
    { id:"profile",     label:"Profil prestataire",   icon:"👤", data:MOCK_P },
    { id:"cv",          label:"Parcours prestataire",        icon:"📄", data:MOCK_P },
    { id:"booking",     label:"Réservation",           icon:"📅", data:MOCK_P },
    { id:"contract",    label:"Contrat",               icon:"✍️", data:MOCK_P },
    { id:"tracking",    label:"Suivi prestation",         icon:"📍", data:MOCK_P },
    { id:"validation",  label:"Validation prestation",    icon:"✅", data:MOCK_P },
    { id:"rating",      label:"Noter le prestataire",  icon:"⭐", data:MOCK_P },
    { id:"cancellation",label:"Annulation",            icon:"❌", data:MOCK_P },
    { id:"invoice",     label:"Facture",               icon:"🧾", data:MOCK_P },
    { id:"payslip",     label:"Facture prestataire",   icon:"🧾", data:MOCK_P },
  ];

  const prestaScreens = [
    { id:"p_home",              label:"Accueil prestataire",  icon:"🏠" },
    { id:"p_missions",          label:"Prestations prestataire", icon:"📦" },
    { id:"p_revenus",           label:"Revenus prestataire",  icon:"💶" },
    { id:"p_dashboard",         label:"Profil prestataire",   icon:"👤" },
    { id:"calendar",            label:"Calendrier",           icon:"📅" },
    { id:"abonnement_presta",   label:"Abonnement",           icon:"💳" },
    { id:"doc_upload",          label:"Documents",            icon:"📎" },
    { id:"presta_profile_edit", label:"Modifier profil",      icon:"✏️" },
  ];

  const sharedScreens = [
    { id:"faq",             label:"FAQ",                  icon:"❓" },
    { id:"legal",           label:"Mentions légales",     icon:"📜" },
    { id:"contact_support", label:"Support",              icon:"🎧" },
    { id:"referral",        label:"Parrainage",           icon:"🎁" },
    { id:"abonnement_presta",label:"Abonnement presta",  icon:"💎" },
  ];

  const NavBtn = ({ s, role }) => (
    <button onClick={()=>onNavigate(s.id, role, s.data||null)} style={{
      display:"flex", alignItems:"center", gap:8, padding:"10px 12px",
      background:"#0D1B3E", border:`1px solid ${C.border}`, borderRadius:10,
      color:C.text, fontSize:12, cursor:"pointer", fontFamily:"inherit",
      fontWeight:500, textAlign:"left", width:"100%",
    }}>
      <span style={{ fontSize:15 }}>{s.icon}</span>
      <span style={{ flex:1 }}>{s.label}</span>
      <span style={{ fontSize:10, color:C.textMuted, fontFamily:"monospace" }}>{s.id} →</span>
    </button>
  );

  const Section = ({ title, color, screens, role, note }) => (
    <div style={{ marginBottom:20 }}>
      <div style={{ fontWeight:700, fontSize:12, color, marginBottom:6, display:"flex", alignItems:"center", gap:6, textTransform:"uppercase", letterSpacing:0.8 }}>
        <div style={{ width:3, height:12, background:color, borderRadius:2 }} />
        {title}
        {note && <span style={{ fontSize:10, color:C.textMuted, fontWeight:400, textTransform:"none", letterSpacing:0 }}>— {note}</span>}
      </div>
      <div style={{ display:"flex", flexDirection:"column", gap:5 }}>
        {screens.map(s => <NavBtn key={s.id+s.label} s={s} role={role} />)}
      </div>
    </div>
  );

  return (
    <div>
      <div style={{ background:`${C.violet}15`, border:`1px solid ${C.violet}30`, borderRadius:12, padding:"12px 14px", marginBottom:18 }}>
        <div style={{ fontWeight:700, color:C.violet, fontSize:13, marginBottom:4 }}>🧪 Mode test</div>
        <div style={{ fontSize:12, color:C.textSub, lineHeight:1.5 }}>
          Navigue vers n'importe quel écran sans compte. Les écrans du flux utilisent un prestataire fictif "Jean Demo".
        </div>
      </div>

      <Section title="Écrans client — navigation" color="#F0B429" screens={clientScreens} role="client" />
      <Section title="Flux client — avec prestataire" color="#F0B429" screens={clientFlowScreens} role="client" note="prestataire fictif injecté" />
      <Section title="Écrans prestataire" color={C.violet} screens={prestaScreens} role="prestataire" />
      <Section title="Écrans partagés" color={C.success} screens={sharedScreens} role="client" />

      <div style={{ background:"#0D1B3E", border:`1px solid ${C.border}`, borderRadius:r, padding:"16px", marginTop:4 }}>
        <div style={{ fontWeight:700, color:C.text, fontSize:13, marginBottom:6 }}>📧 Test email</div>
        <p style={{ color:C.textSub, fontSize:12, margin:"0 0 12px" }}>Envoie un email test à direction@alane.fr pour vérifier Resend.</p>
        <EmailTestButton />
      </div>

      <div style={{ background:"#0D1B3E", border:`1px solid ${C.border}`, borderRadius:r, padding:"16px", marginTop:12 }}>
        <div style={{ fontWeight:700, color:C.text, fontSize:13, marginBottom:6 }}>🎓 Tutoriel first-login</div>
        <p style={{ color:C.textSub, fontSize:12, margin:"0 0 12px" }}>Ouvre l'application, efface ses repères de première visite (tutoriel, guide des onglets, checklist prestataire, bannière d'installation, demande de notifications) et rejoue le tutoriel demandé — sans qu'il soit besoin d'être connecté avec le rôle correspondant. Vous quittez le back-office : revenez-y par admin.alane.fr.</p>
        <div style={{ display:"flex", gap:8 }}>
          <ResetOnboardingButton role="client"      libelle="🔄 Tutoriel client" />
          <ResetOnboardingButton role="prestataire" libelle="🔄 Tutoriel prestataire" />
        </div>
      </div>

    </div>
  );
}

export function BOLogs() {
  const [logs, setLogs] = useState([]);
  const [loading, setLoading] = useState(true);
  const [filterAction, setFilterAction] = useState("all");
  const [search, setSearch] = useState("");
  useEffect(()=>{
    let token = ""; try { token = sessionStorage.getItem("bo_token") || ""; } catch(e) {}
    fetch("/api/bo-action", {
      method:"POST",
      headers:{"Content-Type":"application/json","Authorization":`Bearer ${token}`},
      body: JSON.stringify({ action:"list_logs" }),
    }).then(r=>r.json()).then(d=>{ setLogs(Array.isArray(d)?d:[]); setLoading(false); }).catch(()=>setLoading(false));
  },[]);
  const ACTION_LABELS = { approve:"✅ Approuvé", reject:"❌ Refusé", delete:"🗑️ Supprimé" };
  const ACTION_COLORS = { approve:C.success, reject:"#F25E5E", delete:"#E67E22" };
  const filtered = logs.filter(l=>{
    if(filterAction !== "all" && l.action !== filterAction) return false;
    if(search && !(l.target_email||"").toLowerCase().includes(search.toLowerCase())) return false;
    return true;
  });
  return (
    <div>
      <h3 style={{ color:C.text, fontSize:16, fontWeight:700, margin:"0 0 12px" }}>📋 Journal des actions BO</h3>
      <div style={{ display:"flex", gap:8, marginBottom:14 }}>
        <input value={search} onChange={e=>setSearch(e.target.value)} placeholder="Rechercher un email…" style={{ flex:1, padding:"8px 12px", borderRadius:8, border:`1px solid ${C.border}`, background:"#0D1B3E", color:C.text, fontSize:12, fontFamily:"inherit", outline:"none" }} />
        <select value={filterAction} onChange={e=>setFilterAction(e.target.value)} style={{ padding:"8px 10px", borderRadius:8, border:`1px solid ${C.border}`, background:"#0D1B3E", color:C.text, fontSize:12, fontFamily:"inherit" }}>
          <option value="all">Toutes</option>
          <option value="approve">Approuvés</option>
          <option value="reject">Refusés</option>
          <option value="delete">Supprimés</option>
        </select>
      </div>
      {loading ? <div style={{ color:C.textMuted, fontSize:13 }}>Chargement…</div> :
      filtered.length === 0 ? <div style={{ color:C.textMuted, fontSize:13 }}>Aucune action trouvée.</div> :
      filtered.map(l=>(
        <div key={l.id} style={{ background:"#0D1B3E", border:`1px solid ${C.border}`, borderRadius:10, padding:"10px 14px", marginBottom:8, display:"flex", alignItems:"center", gap:12 }}>
          <div style={{ width:8, height:8, borderRadius:"50%", background:ACTION_COLORS[l.action]||C.textMuted, flexShrink:0 }} />
          <div style={{ flex:1 }}>
            <div style={{ color:C.text, fontSize:13, fontWeight:600 }}>{ACTION_LABELS[l.action]||l.action}</div>
            <div style={{ color:C.textMuted, fontSize:11, marginTop:2 }}>{l.target_email||l.target_id||"—"}{l.reason?` · ${l.reason}`:""}</div>
          </div>
          <div style={{ color:C.textMuted, fontSize:11, flexShrink:0 }}>{l.created_at?new Date(l.created_at).toLocaleString("fr-FR",{day:"2-digit",month:"2-digit",hour:"2-digit",minute:"2-digit"}):"—"}</div>
        </div>
      ))}
    </div>
  );
}


export function BOSettingsTab() {
  // All hooks at top — no early returns before this block
  const [loading, setLoading] = useState(true);
  const [saving, setSaving]   = useState({});
  const [saved, setSaved]     = useState({});
  const [localPl,  setLocalPl]  = useState({ free:2, premium:10, elite:999 });
  const [localSp,  setLocalSp]  = useState({ premium:{ monthly:29.99, yearly:287.9 }, elite:{ monthly:79.99, yearly:767.9 } });
  // Comparaison entre le prix AFFICHÉ (ce réglage) et le prix PRÉLEVÉ (Stripe).
  const [prixVerif, setPrixVerif] = useState(null);
  const verifierPrix = async () => {
    setPrixVerif("chargement");
    try {
      const r = await fetch("/api/bo-action", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Authorization": `Bearer ${sessionStorage.getItem("bo_token") || ""}` },
        body: JSON.stringify({ action: "verifier_prix" }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) { showToast(j.error || `Erreur ${r.status}`, "error"); setPrixVerif(null); return; }
      setPrixVerif(j);
    } catch (e) {
      showToast(e?.message || "Erreur réseau", "error");
      setPrixVerif(null);
    }
  };
  const [localUs,  setLocalUs]  = useState("5");
  const [localFs,  setLocalFs]  = useState({ single:"4.90", range:"2.90", urgent:"9.90" });
  const [localDs,  setLocalDs]  = useState([]);
  // Ouverture forcée d'un secteur sous le seuil, et seuil lui-même (CGPS n/a —
  // règle produit). Voir api/_secteurs.js pour l'ordre de priorité.
  const [localFo,  setLocalFo]  = useState([]);
  const [localSeuil, setLocalSeuil] = useState("20");
  const [localCbr, setLocalCbr] = useState([{ id:"standard",min:0,max:2,rate:"0.5" },{ id:"silver",min:3,max:5,rate:"0.75" },{ id:"gold",min:6,max:9,rate:"1" },{ id:"platinum",min:10,max:999,rate:"1.5" }]);
  const [launchPhase, setLaunchPhase] = useState(true);
  const [sectorCounts, setSectorCounts] = useState({});

  useEffect(() => {
    boFetch({ action: "get_settings" }).then(r => r.json()).then(s => {
      if (s.plan_limits)             setLocalPl(s.plan_limits);
      if (s.subscription_prices)     setLocalSp(s.subscription_prices);
      if (s.urgency_surcharge != null) setLocalUs(String(s.urgency_surcharge));
      if (s.frais_service) setLocalFs({ single: String(s.frais_service.single ?? "4.90"), range: String(s.frais_service.range ?? "2.90"), urgent: String(s.frais_service.urgent ?? "9.90") });
      if (s.disabled_sectors)        setLocalDs(s.disabled_sectors);
      if (s.forced_open_sectors)     setLocalFo(s.forced_open_sectors);
      if (s.sector_min_prestataires != null) setLocalSeuil(String(s.sector_min_prestataires));
      // 2 décimales obligatoires : le palier silver vaut 0,75 %, qu'un arrondi à
      // une décimale transformait en 0,8 % à l'affichage — puis en base au premier
      // enregistrement, soit 0,8 % réellement crédité au client.
      if (s.cashback_rates)          setLocalCbr(s.cashback_rates.map(t => ({ ...t, rate: String(Math.round(t.rate * 10000) / 100) })));
      if (s.launch_phase != null)    setLaunchPhase(Boolean(s.launch_phase));
      setLoading(false);
    }).catch(() => setLoading(false));
    // Charger les compteurs par secteur
    fetch("/api/missions", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "get_sector_status" }),
    }).then(r => r.json()).then(d => {
      if (d && typeof d === "object" && !d.error) setSectorCounts(d);
    }).catch(() => {});
  }, []);

  // `bouton` permet à un seul bouton d'enregistrer plusieurs clés : c'est lui
  // qui porte l'état « … » puis « ✓ Sauvé », pas la clé enregistrée.
  const save = async (key, value, bouton = key) => {
    setSaving(p => ({ ...p, [bouton]: true }));
    const r = await boFetch({ action: "save_settings", key, value });
    const j = await r.json();
    setSaving(p => ({ ...p, [bouton]: false }));
    if (j.ok) { setSaved(p => ({ ...p, [bouton]: true })); setTimeout(() => setSaved(p => ({ ...p, [bouton]: false })), 2000); }
    else showToast("Erreur : " + (j.error || "inconnue"));
    return !!j.ok;
  };

  const SectionTitle = ({ children }) => (
    <div style={{ fontWeight:800, color:C.text, fontSize:14, margin:"20px 0 10px", paddingBottom:6, borderBottom:`1px solid ${C.border}` }}>{children}</div>
  );
  const SaveBtn = ({ k, onClick }) => (
    <button onClick={onClick} disabled={saving[k]} style={{ background:saved[k]?C.success:C.violet, border:"none", color:"#fff", borderRadius:8, padding:"7px 14px", fontSize:12, fontWeight:700, cursor:"pointer", fontFamily:"inherit", minWidth:70, transition:"background 0.2s" }}>
      {saving[k] ? "…" : saved[k] ? "✓ Sauvé" : "Sauvegarder"}
    </button>
  );

  if (loading) return <div style={{ color:C.textSub, fontSize:13, padding:"30px 0", textAlign:"center" }}>Chargement des réglages…</div>;

  return (
    <div style={{ paddingBottom:40 }}>

      {/* ── Plans & Limites ── */}
      <SectionTitle>📦 Plans & Limites jours de prestation/mois</SectionTitle>
      <div style={{ background:"#0D1B3E", borderRadius:12, padding:16, marginBottom:8 }}>
        {[["free","🆓 Gratuit"],["premium","⭐ Premium"],["elite","👑 Elite"]].map(([plan, label]) => (
          <div key={plan} style={{ display:"flex", alignItems:"center", gap:12, marginBottom:10 }}>
            <span style={{ color:C.text, fontSize:13, fontWeight:600, width:120 }}>{label}</span>
            <input type="number" min={1} max={9999} value={localPl[plan]} onChange={e => setLocalPl(p => ({ ...p, [plan]: Number(e.target.value) }))}
              style={{ width:80, padding:"7px 10px", borderRadius:8, border:`1px solid ${C.border}`, background:"rgba(255,255,255,0.06)", color:C.text, fontSize:13, fontFamily:"inherit", textAlign:"center" }} />
            <span style={{ color:C.textSub, fontSize:12 }}>jours de prestation/mois</span>
          </div>
        ))}
        <SaveBtn k="plan_limits" onClick={() => save("plan_limits", localPl)} />
      </div>

      {/* ── Prix abonnements ── */}
      <SectionTitle>💳 Prix des abonnements (€)</SectionTitle>
      <div style={{ background:"#0D1B3E", borderRadius:12, padding:16, marginBottom:8 }}>
        {[["premium","⭐ Premium"],["elite","👑 Elite"]].map(([plan, label]) => (
          <div key={plan} style={{ marginBottom:14 }}>
            <div style={{ color:C.text, fontSize:13, fontWeight:600, marginBottom:8 }}>{label}</div>
            <div style={{ display:"flex", gap:12 }}>
              {[["monthly","Mensuel"],["yearly","Annuel"]].map(([period, plabel]) => (
                <div key={period} style={{ flex:1 }}>
                  <div style={{ color:C.textSub, fontSize:11, marginBottom:4 }}>{plabel}</div>
                  <div style={{ display:"flex", alignItems:"center", gap:6 }}>
                    <input type="text" inputMode="decimal" value={localSp[plan]?.[period] ?? ""} onChange={e => setLocalSp(p => ({ ...p, [plan]: { ...p[plan], [period]: e.target.value } }))}
                      style={{ width:80, padding:"7px 10px", borderRadius:8, border:`1px solid ${C.border}`, background:"rgba(255,255,255,0.06)", color:C.text, fontSize:13, fontFamily:"inherit", textAlign:"center" }} />
                    <span style={{ color:C.textSub, fontSize:12 }}>€</span>
                  </div>
                  {/* Règle : annuel = mensuel × 12 − 20 %. Rappelée ici parce que le
                      montant saisi est affiché tel quel aux prestataires, et doit
                      être celui du tarif annuel créé dans Stripe. */}
                  {period === "yearly" && Number(String(localSp[plan]?.monthly ?? "").replace(",", ".")) > 0 && (
                    <div style={{ color:C.textMuted, fontSize:10, marginTop:3 }}>
                      −20 % : {formatMontant(prixAnnuel(String(localSp[plan].monthly).replace(",", ".")))}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
        ))}
        <SaveBtn k="subscription_prices" onClick={() => {
          const parsed = Object.fromEntries(Object.entries(localSp).map(([plan, periods]) => [
            plan, Object.fromEntries(Object.entries(periods).map(([period, v]) => [period, parseFloat(String(v).replace(",", ".")) || 0]))
          ]));
          save("subscription_prices", parsed);
        }} />

        {/* ── Le prix affiché correspond-il au prix prélevé ? ───────────────
            Ces montants commandent l'AFFICHAGE. Le PRÉLÈVEMENT vient des
            tarifs Stripe, réglés ailleurs, et rien ne rapproche les deux :
            modifier ce champ sans modifier Stripe fait afficher un prix et en
            prélever un second — sur un abonnement récurrent, la réclamation
            n'arrive qu'au premier relevé bancaire. */}
        <div style={{ marginTop:14, paddingTop:12, borderTop:"1px solid rgba(255,255,255,0.08)" }}>
          <div style={{ display:"flex", alignItems:"center", gap:10, flexWrap:"wrap" }}>
            <button onClick={verifierPrix} disabled={prixVerif === "chargement"} style={{ fontSize:11, padding:"7px 14px", borderRadius:8, background:`${C.violet}18`, border:`1px solid ${C.violet}55`, color:C.violet, fontWeight:700, cursor:"pointer", fontFamily:"inherit" }}>
              {prixVerif === "chargement" ? "Vérification…" : "🔎 Comparer avec les tarifs Stripe"}
            </button>
            <span style={{ color:C.textSub, fontSize:11 }}>
              Ces montants sont affichés aux prestataires ; le prélèvement vient de Stripe.
            </span>
          </div>
          {prixVerif && prixVerif !== "chargement" && (
            <div style={{ marginTop:10, borderRadius:10, padding:"11px 13px",
              background: prixVerif.ok ? "rgba(31,122,90,0.10)" : prixVerif.ecarts?.length ? "rgba(240,80,80,0.10)" : "rgba(240,180,41,0.10)",
              border: `1px solid ${prixVerif.ok ? "rgba(31,122,90,0.35)" : prixVerif.ecarts?.length ? "rgba(240,80,80,0.35)" : "rgba(240,180,41,0.35)"}` }}>
              <div style={{ fontWeight:800, fontSize:12, marginBottom:6,
                color: prixVerif.ok ? C.success : prixVerif.ecarts?.length ? C.danger : C.accentGold }}>
                {prixVerif.ok ? "✅ Les quatre tarifs concordent"
                  : prixVerif.ecarts?.length ? `⚠️ ${prixVerif.ecarts.length} écart${prixVerif.ecarts.length>1?"s":""} entre l'affichage et le prélèvement`
                  : "Vérification incomplète"}
              </div>
              {(prixVerif.resumes || []).map((l, i) => (
                <div key={i} style={{ fontSize:11.5, lineHeight:1.7,
                  color: l.etat === "conforme" ? C.textSub : l.etat === "ecart" ? C.danger : C.accentGold }}>
                  {l.etat === "conforme" ? "· " : l.etat === "ecart" ? "⚠️ " : "— "}{l.texte}
                </div>
              ))}
              {!prixVerif.ok && (
                <div style={{ color:C.textMuted, fontSize:10.5, marginTop:8, lineHeight:1.5 }}>
                  Rien n'est corrigé automatiquement : baisser le prélèvement léserait l'entreprise,
                  relever l'affichage léserait le prestataire. C'est un arbitrage, pas une réparation.
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* ── Secteurs ── */}
      <SectionTitle>🗂️ Secteurs d&apos;activité</SectionTitle>
      <div style={{ background:"#0D1B3E", borderRadius:12, padding:16, marginBottom:8 }}>
        <div style={{ color:C.textSub, fontSize:12, marginBottom:14, lineHeight:1.6 }}>
          Un secteur s&apos;ouvre automatiquement dès qu&apos;il compte assez de prestataires
          approuvés et activés. Un secteur ouvert sans prestataire disponible est une promesse
          qu&apos;on ne peut pas tenir : le client commande, personne n&apos;accepte, il est
          remboursé et ne revient pas.
        </div>

        {/* Seuil */}
        <div style={{ display:"flex", alignItems:"center", justifyContent:"space-between", gap:12, padding:"10px 12px", background:"rgba(255,255,255,0.04)", borderRadius:10, marginBottom:14 }}>
          <div style={{ flex:1 }}>
            <div style={{ color:C.text, fontSize:13, fontWeight:700 }}>Seuil d&apos;ouverture automatique</div>
            <div style={{ color:C.textMuted, fontSize:11, marginTop:2 }}>Nombre de prestataires requis. 0 = tous les secteurs ouverts.</div>
          </div>
          <input type="number" min="0" value={localSeuil} onChange={e => setLocalSeuil(e.target.value.replace(/[^0-9]/g, ""))}
            style={{ width:70, padding:"8px 10px", borderRadius:8, border:`1px solid ${C.border}`, background:"#0A1628", color:C.text, fontSize:14, fontWeight:700, textAlign:"center", fontFamily:"inherit" }} />
          <SaveBtn k="sector_min_prestataires" onClick={() => save("sector_min_prestataires", Number(localSeuil) || 0)} />
        </div>

        {/* État par secteur */}
        {Object.entries(SECTOR_LABELS).map(([id, label]) => {
          const ferme  = localDs.includes(id);
          const force  = localFo.includes(id);
          const nb     = sectorCounts[id]?.count ?? 0;
          const seuil  = Number(localSeuil) || 0;
          const atteint = nb >= seuil;
          const ouvert = !ferme && (force || atteint);

          const etiquette = ferme ? "Fermé (décision manuelle)"
                          : force ? `Ouvert de force — ${nb} prestataire${nb > 1 ? "s" : ""}`
                          : atteint ? `Ouvert — ${nb} prestataire${nb > 1 ? "s" : ""}`
                          : `Fermé — ${nb}/${seuil} prestataire${seuil > 1 ? "s" : ""}`;
          const couleur = ferme ? "#F25E5E" : ouvert ? C.success : C.accentGold;

          return (
            <div key={id} style={{ padding:"10px 0", borderBottom:`1px solid ${C.grayLight}` }}>
              <div style={{ display:"flex", alignItems:"center", justifyContent:"space-between", marginBottom:6 }}>
                <span style={{ color: ouvert ? C.text : C.textMuted, fontSize:13, fontWeight:700 }}>
                  {SECTORS.find(sx => sx.id === id)?.icon} {label}
                </span>
                <span style={{ color:couleur, fontSize:11, fontWeight:700 }}>{etiquette}</span>
              </div>
              <div style={{ display:"flex", gap:16, alignItems:"center" }}>
                <label style={{ display:"flex", alignItems:"center", gap:6, cursor:"pointer" }}>
                  <input type="checkbox" checked={ferme}
                    onChange={() => setLocalDs(prev => ferme ? prev.filter(x => x !== id) : [...prev, id])} />
                  <span style={{ color:C.textSub, fontSize:11 }}>Fermer d&apos;autorité</span>
                </label>
                <label style={{ display:"flex", alignItems:"center", gap:6, cursor: ferme ? "not-allowed" : "pointer", opacity: ferme ? 0.4 : 1 }}>
                  <input type="checkbox" checked={force} disabled={ferme}
                    onChange={() => setLocalFo(prev => force ? prev.filter(x => x !== id) : [...prev, id])} />
                  <span style={{ color:C.textSub, fontSize:11 }}>Ouvrir malgré le seuil</span>
                </label>
              </div>
            </div>
          );
        })}

        <div style={{ color:C.textMuted, fontSize:11, lineHeight:1.6, margin:"12px 0" }}>
          « Fermer d&apos;autorité » l&apos;emporte sur tout le reste. « Ouvrir malgré le seuil »
          sert au démarrage : sans lui, il faudrait vingt prestataires pour accepter la première
          commande, et une première commande pour attirer des prestataires.
        </div>

        {/* Un seul bouton pour les deux réglages.
            Il y en avait deux, côte à côte, tous les deux libellés
            « Sauvegarder » : l'un enregistrait les fermetures d'autorité,
            l'autre les ouvertures forcées, et rien ne disait lequel. Cocher
            « Ouvrir malgré le seuil » puis cliquer le bouton de gauche
            enregistrait l'AUTRE réglage — la coche était perdue en silence, et
            le secteur restait invisible aux clients sans qu'on sache pourquoi.

            Les deux clés sont éditées par la même liste de cases : les séparer
            à l'enregistrement ne servait rien. */}
        <div style={{ display:"flex", gap:8 }}>
          <SaveBtn k="secteurs" onClick={async () => {
            // Le second enregistrement n'a lieu que si le premier a réussi :
            // une erreur suivie d'un « ✓ Sauvé » ferait croire que tout est
            // passé alors qu'un seul des deux réglages l'est.
            if (await save("disabled_sectors", localDs, "secteurs")) {
              await save("forced_open_sectors", localFo, "secteurs");
            }
          }} />
        </div>
        <div style={{ color:C.textMuted, fontSize:10, marginTop:8 }}>
          Une ouverture ou une fermeture prend effet immédiatement côté serveur. Seul le
          nombre de prestataires affiché est mis en cache 5 minutes, ainsi que l&apos;affichage
          côté client pendant une minute.
        </div>
      </div>

      {/* ── Frais de service & Urgence ── */}
      <SectionTitle>💶 Tarification plateforme</SectionTitle>
      <div style={{ background:"#0D1B3E", borderRadius:12, padding:16, marginBottom:8 }}>
        <div style={{ color:C.textSub, fontSize:11, marginBottom:12, lineHeight:1.5 }}>Frais de service facturés au client à chaque commande, en plus du tarif du prestataire.</div>
        {[
          { key:"single", label:"Commande standard" },
          { key:"range",  label:"Commande récurrente" },
          { key:"urgent", label:"Commande urgente" },
        ].map(({ key, label }) => (
          <div key={key} style={{ display:"flex", alignItems:"center", gap:12, marginBottom:10 }}>
            <span style={{ color:C.text, fontSize:13, fontWeight:600, width:180 }}>{label}</span>
            <input type="text" inputMode="decimal" value={localFs[key]} onChange={e => setLocalFs(p => ({ ...p, [key]: e.target.value }))}
              style={{ width:70, padding:"7px 10px", borderRadius:8, border:`1px solid ${C.border}`, background:"rgba(255,255,255,0.06)", color:C.text, fontSize:13, fontFamily:"inherit", textAlign:"center" }} />
            <span style={{ color:C.textSub, fontSize:12 }}>€</span>
          </div>
        ))}
        <div style={{ marginBottom:16 }}>
          <SaveBtn k="frais_service" onClick={() => {
            const toNum = v => parseFloat(String(v).replace(",", ".")) || 0;
            save("frais_service", { single: toNum(localFs.single), range: toNum(localFs.range), urgent: toNum(localFs.urgent) });
          }} />
        </div>
        <div style={{ borderTop:`1px solid ${C.border}`, paddingTop:14 }}>
          <div style={{ display:"flex", alignItems:"center", gap:12 }}>
            <span style={{ color:C.text, fontSize:13, fontWeight:600, width:180 }}>Surcoût urgence</span>
            <input type="number" min={0} max={50} step={1} value={localUs} onChange={e => setLocalUs(e.target.value)}
              style={{ width:70, padding:"7px 10px", borderRadius:8, border:`1px solid ${C.border}`, background:"rgba(255,255,255,0.06)", color:C.text, fontSize:13, fontFamily:"inherit", textAlign:"center" }} />
            <span style={{ color:C.textSub, fontSize:12 }}>€/h</span>
            <SaveBtn k="urgency_surcharge" onClick={() => save("urgency_surcharge", Number(localUs))} />
          </div>
        </div>
      </div>

      {/* ── Ouverture secteurs ── */}
      <SectionTitle>🔓 Ouverture des secteurs aux clients</SectionTitle>
      <div style={{ background:"#0D1B3E", borderRadius:12, padding:16, marginBottom:8 }}>
        <div style={{ color:C.textSub, fontSize:12, marginBottom:12, lineHeight:1.5 }}>
          L'ouverture d'un secteur dépend uniquement des interrupteurs « Secteurs d'activité » ci-dessus.
          Un changement met jusqu'à 5 minutes à se propager aux clients.
        </div>
        <div style={{ borderTop:`1px solid ${C.border}`, paddingTop:12 }}>
          <div style={{ color:C.textSub, fontSize:11, marginBottom:8, fontWeight:600, textTransform:"uppercase", letterSpacing:.5 }}>État actuel des secteurs</div>
          {SECTORS.map(s => {
            const sc = sectorCounts[s.id];
            const count = sc?.count ?? 0;
            const isOpen = sc ? sc.open : !localDs.includes(s.id);
            return (
              <div key={s.id} style={{ display:"flex", alignItems:"center", gap:10, marginBottom:10 }}>
                <span style={{ fontSize:16, flexShrink:0 }}>{s.icon}</span>
                <span style={{ color:C.text, fontSize:12, fontWeight:600, width:110, flexShrink:0 }}>{s.label}</span>
                <div style={{ flex:1 }} />
                <span style={{ color:C.textSub, fontSize:11, fontWeight:700, textAlign:"right", flexShrink:0 }}>
                  {count} prestataire{count > 1 ? "s" : ""}
                </span>
                <span style={{ fontSize:11, fontWeight:700, color: isOpen ? "#4CAF8A" : "#F0B429", width:80, textAlign:"right", flexShrink:0 }}>{isOpen ? "✅ Ouvert" : "🔒 Fermé"}</span>
              </div>
            );
          })}
        </div>
      </div>

      {/* ── Phase de lancement ── */}
      <SectionTitle>🚀 Phase de lancement</SectionTitle>
      <div style={{ background:"#0D1B3E", borderRadius:12, padding:16, marginBottom:8 }}>
        {/* Ce libellé ne parlait que des badges et de la mention — il donnait à penser
    que l'interrupteur était cosmétique. Il commande en réalité l'OCTROI du
    quota : le couper retire 8 prestations mensuelles à cent prestataires, et
    c'est très probablement ainsi que l'offre s'est retrouvée désactivée sans
    que ce soit voulu. Un réglage dont le libellé sous-estime la portée finit
    par être actionné à la légère. */}
        <div style={{ color:C.textSub, fontSize:12, marginBottom:12, lineHeight:1.6 }}>
          Commande l&apos;offre elle-même, et pas seulement son affichage.
          <br/><strong style={{ color:C.text }}>Activée</strong> : les 100 premiers prestataires validés reçoivent 8 jours de prestation
          le mois de leur première prestation acceptée, au lieu de 2. Les badges et mentions apparaissent sur la plateforme.
          <br/><strong style={{ color:C.text }}>Désactivée</strong> : tout le monde reste à 2 jours de prestation par mois sur le plan Gratuit,
          et plus rien n&apos;est annoncé.
        </div>
        <div style={{ display:"flex", alignItems:"center", gap:16 }}>
          <button onClick={()=>setLaunchPhase(v=>!v)} style={{ width:48, height:28, borderRadius:99, border:"none", cursor:"pointer", background:launchPhase?"#4CC99B":"rgba(255,255,255,0.15)", transition:"background 0.2s", position:"relative" }}>
            <div style={{ position:"absolute", top:4, left:launchPhase?22:4, width:20, height:20, borderRadius:"50%", background:"#fff", transition:"left 0.2s" }} />
          </button>
          <span style={{ color:launchPhase?"#4CC99B":C.textSub, fontSize:13, fontWeight:600 }}>{launchPhase ? "Active" : "Désactivée"}</span>
          <SaveBtn k="launch_phase" onClick={() => save("launch_phase", launchPhase)} />
        </div>
      </div>

      {/* ── Cashback ── */}
      <SectionTitle>🎁 Taux de cashback par palier</SectionTitle>
      <div style={{ background:"#0D1B3E", borderRadius:12, padding:16, marginBottom:8 }}>
        {localCbr.map((tier, i) => (
          <div key={tier.id} style={{ display:"flex", alignItems:"center", gap:10, marginBottom:10 }}>
            <span style={{ color:C.text, fontSize:13, fontWeight:600, width:90 }}>{tier.id}</span>
            <span style={{ color:C.textSub, fontSize:11, width:80 }}>{tier.min}–{tier.max === 999 ? "∞" : tier.max} prestations</span>
            <input type="number" min={0} max={100} step={0.05} value={tier.rate} onChange={e => setLocalCbr(prev => prev.map((t, j) => j === i ? { ...t, rate: e.target.value } : t))}
              style={{ width:70, padding:"7px 10px", borderRadius:8, border:`1px solid ${C.border}`, background:"rgba(255,255,255,0.06)", color:C.text, fontSize:13, fontFamily:"inherit", textAlign:"center" }} />
            <span style={{ color:C.textSub, fontSize:12 }}>%</span>
          </div>
        ))}
        <SaveBtn k="cashback_rates" onClick={() => save("cashback_rates", localCbr.map(t => ({ ...t, rate: Number(t.rate) / 100 })))} />
      </div>

    </div>
  );
}

export function BOResetMonthly() {
  const [loading, setLoading] = useState(false);
  const [result, setResult]   = useState(null);

  const handleReset = async () => {
    if (!await showConfirm("Remettre les compteurs de prestations à 0 pour tous les prestataires ?")) return;
    setLoading(true); setResult(null);
    try {
      let token = ""; try { token = sessionStorage.getItem("bo_token") || ""; } catch(e) {}
      const r = await fetch("/api/cron-reset-monthly", {
        headers: { "Authorization": `Bearer ${token}` },
      });
      const j = await r.json();
      setResult(j.success ? `✅ Compteurs remis à 0 (${j.downgrades} abonnement(s) expiré(s) downgradé(s))` : `❌ Erreur : ${j.error}`);
    } catch { setResult("❌ Erreur réseau"); }
    setLoading(false);
  };

  return (
    <div style={{ background:"#0D1B3E", borderRadius:12, padding:"12px 16px", marginBottom:10, display:"flex", alignItems:"center", justifyContent:"space-between", gap:12, border:`1px solid ${C.border}` }}>
      <div>
        <div style={{ fontWeight:700, color:C.text, fontSize:13 }}>🔄 Reset compteurs mensuels</div>
        <div style={{ color:C.textSub, fontSize:11, marginTop:2 }}>Automatique le 1er du mois · Déclencher manuellement si besoin</div>
        {result && <div style={{ fontSize:12, marginTop:4, color: result.startsWith("✅") ? C.success : C.danger }}>{result}</div>}
      </div>
      <button onClick={handleReset} disabled={loading} style={{ background:"rgba(124,111,224,0.15)", border:`1px solid ${C.violet}`, color:C.violet, borderRadius:8, padding:"7px 14px", fontSize:12, fontWeight:700, cursor:"pointer", fontFamily:"inherit", whiteSpace:"nowrap" }}>
        {loading ? "…" : "Réinitialiser"}
      </button>
    </div>
  );
}

export function BODocuments() {
  const DOC_ICON = DOC_ICONS;
  const DOC_LABEL = DOC_LABELS;
  const [docs, setDocs]       = useState([]);
  const [loading, setLoading] = useState(false);
  const [filter, setFilter]   = useState("all");   // all | pending | verified
  const [typeFilter, setType] = useState("all");
  const [preview, setPreview] = useState(null);
  const [verifying, setVerifying] = useState(null);
  // Le serveur renvoie une page de pièces filtrées, et calcule sur l'ensemble
  // les compteurs et la liste « à surveiller » (api/bo-action.js, list_all_docs).
  const [infos, setInfos]     = useState({ total:0, filtres:0, enAttente:0, types:[], echeances:[], suivante:null });
  const [erreur, setErreur]   = useState("");
  // Une réponse plus ancienne que la dernière demande est ignorée (filtre changé).
  const demande = useRef(0);

  // `avant` (curseur de la dernière pièce affichée) : ajoute la page suivante. Une erreur s'affiche, au lieu d'une
  // liste vide qui laissait croire qu'aucune pièce n'avait été déposée.
  const load = async (avant = null) => {
    const numero = ++demande.current;
    setLoading(true);
    setErreur("");
    try {
      const r = await fetch("/api/bo-action", { method:"POST", headers:{"Content-Type":"application/json","Authorization":`Bearer ${sessionStorage.getItem("bo_token")||""}`}, body:JSON.stringify({ action:"list_all_docs", statut:filter, type:typeFilter, avant }) });
      const data = await r.json().catch(() => ({}));
      if (numero !== demande.current) return;
      if (!r.ok) throw new Error(data.error || `Erreur ${r.status}`);
      const page = Array.isArray(data.documents) ? data.documents : [];
      setDocs(prev => avant ? [...prev, ...page.filter(p => !prev.some(d => d.id === p.id))] : page);
      setInfos({ total:data.total||0, filtres:data.filtres||0, enAttente:data.enAttente||0, types:Array.isArray(data.types)?data.types:[], echeances:Array.isArray(data.echeances)?data.echeances:[], echeancesTotal:data.echeancesTotal||0, suivante:data.suivante ?? null });
    } catch (e) {
      if (numero !== demande.current) return;
      console.error("[BO documents] chargement impossible :", e.message);
      setErreur(e.message || "Erreur réseau");
    } finally { if (numero === demande.current) setLoading(false); }
  };

  useEffect(() => { load(null); }, [filter, typeFilter]);

  const handleVerify = async (doc) => {
    const validite = await demanderValidite(doc.type);
    if (!validite.ok) return;
    setVerifying(doc.id);
    try {
      // Même précaution que dans l'onglet Comptes : l'écran affichait « vérifié »
      // sans regarder si le serveur avait accepté.
      const r = await fetch("/api/bo-action", { method:"POST", headers:{"Content-Type":"application/json","Authorization":`Bearer ${sessionStorage.getItem("bo_token")||""}`}, body:JSON.stringify({ action:"verify_doc", profileId:doc.prestataire_id, docId:doc.id, expiresAt: validite.expiresAt }) });
      const j = await r.json().catch(()=>({}));
      if (r.ok) {
        setDocs(prev => prev.map(d => d.id===doc.id ? {...d, verified:true} : d));
        if (!doc.verified) setInfos(i => ({ ...i, enAttente: Math.max(0, i.enAttente - 1) }));
      }
      else showToast(j.error || `Erreur ${r.status}`, "error");
    } catch(e) { showToast(e?.message || "Erreur réseau", "error"); }
    finally { setVerifying(null); }
  };

  const displayed = docs;
  const types = infos.types;
  const pendingCount = infos.enAttente;

  // ── Ce qui expire, rassemblé en tête ──────────────────────────────────
  //
  // L'état d'expiration s'affichait déjà sur chaque pièce, mais il fallait
  // ouvrir la fiche de chaque prestataire pour le voir. Sur trois prestataires
  // ça va ; sur trente, personne ne le fait. Le balayage quotidien, lui,
  // prévient le prestataire — et personne d'autre.
  //
  // Cette liste répond à la seule question utile : de quoi dois-je m'occuper
  // aujourd'hui ? Elle est triée par urgence, la plus pressante d'abord.
  // Triée par le serveur, sur TOUTES les pièces — pas seulement la page affichée.
  const echeances = infos.echeances
    .map(d => ({ ...d, exp: etatExpiration(d.expires_at) }))
    .filter(d => d.exp && d.exp.etat !== "valide");

  const nomDe = (d) => [d.prenom, d.nom].filter(Boolean).join(" ") || d.email || "Prestataire";
  const couleurEtat = (e) => e === "suspendable" ? C.danger : e === "expire" ? "#F25E5E" : C.accentGold;
  const texteEtat = (exp) => exp.etat === "suspendable" ? `expiré depuis ${-exp.jours} j — accès retiré`
    : exp.etat === "expire" ? `expiré depuis ${-exp.jours} j`
    : `expire dans ${exp.jours} j`;

  return (
    <div>
      {echeances.length > 0 && (
        <div style={{ background:"rgba(240,180,41,0.08)", border:"1px solid rgba(240,180,41,0.35)", borderRadius:12, padding:"14px 16px", marginBottom:16 }}>
          <div style={{ fontWeight:800, color:C.accentGold, fontSize:14, marginBottom:3 }}>
            ⏳ {Math.max(echeances.length, infos.echeancesTotal||0)} document{Math.max(echeances.length, infos.echeancesTotal||0)>1?"s":""} à surveiller{(infos.echeancesTotal||0) > echeances.length ? ` — les ${echeances.length} plus pressants ci-dessous` : ""}
          </div>
          <div style={{ color:C.textSub, fontSize:11, marginBottom:10, lineHeight:1.5 }}>
            Le prestataire est relancé automatiquement, une fois par semaine. Passé trente jours après
            l'échéance, son accès aux prestations est suspendu — pour les pièces qui le justifient.
          </div>
          {echeances.map(d => (
            <div key={d.id} style={{ display:"flex", alignItems:"center", gap:10, padding:"7px 0", borderTop:"1px solid rgba(255,255,255,0.07)" }}>
              <span style={{ fontSize:14 }}>{DOC_ICON[d.type] || "📄"}</span>
              <div style={{ flex:1, minWidth:0 }}>
                <div style={{ color:C.text, fontSize:12.5, fontWeight:600 }}>
                  {nomDe(d)} — {libelleDoc(d.type)}
                  {!EXPIRATION_BLOQUANTE.has(d.type) && (
                    <span style={{ color:C.textMuted, fontWeight:400, fontSize:11 }}> · ne suspend pas</span>
                  )}
                </div>
                <div style={{ color:couleurEtat(d.exp.etat), fontSize:11, fontWeight:700, marginTop:1 }}>
                  {texteEtat(d.exp)}{d.expires_at ? ` · échéance ${String(d.expires_at).slice(0,10)}` : ""}
                </div>
              </div>
              {d.signedUrl && (
                <a href={d.signedUrl} target="_blank" rel="noopener noreferrer"
                   style={{ fontSize:10, color:C.violet, fontWeight:700, background:`${C.violet}18`, border:`1px solid ${C.violet}55`, borderRadius:6, padding:"4px 9px", textDecoration:"none", whiteSpace:"nowrap" }}>
                  Ouvrir
                </a>
              )}
            </div>
          ))}
        </div>
      )}
      <div style={{ display:"flex", alignItems:"center", justifyContent:"space-between", marginBottom:16, gap:10, flexWrap:"wrap" }}>
        <div>
          <div style={{ fontWeight:800, fontSize:16, color:C.text }}>📂 Documents prestataires</div>
          <div style={{ fontSize:11, color:C.textSub, marginTop:2 }}>{infos.total} document{infos.total>1?"s":""} · {pendingCount} en attente de validation</div>
        </div>
        <button onClick={()=>load(null)} disabled={loading} style={{ fontSize:12, padding:"7px 14px", borderRadius:8, background:`${C.violet}15`, border:`1px solid ${C.violet}44`, color:C.violet, fontWeight:700, cursor:"pointer", fontFamily:"inherit" }}>
          {loading ? "Chargement…" : "🔄 Actualiser"}
        </button>
      </div>

      {/* Filtres */}
      <div style={{ display:"flex", gap:8, marginBottom:14, flexWrap:"wrap" }}>
        {["all","pending","verified"].map(f => (
          <button key={f} onClick={()=>setFilter(f)} style={{ fontSize:11, padding:"5px 12px", borderRadius:20, border:`1px solid ${filter===f?C.violet:C.border}`, background:filter===f?`${C.violet}20`:"transparent", color:filter===f?C.violet:C.textSub, fontWeight:filter===f?700:500, cursor:"pointer", fontFamily:"inherit" }}>
            {f==="all"?"Tous":f==="pending"?"⏳ En attente":"✅ Validés"}
          </button>
        ))}
        <select value={typeFilter} onChange={e=>setType(e.target.value)} style={{ fontSize:11, padding:"5px 10px", borderRadius:8, border:`1px solid ${C.border}`, background:"#112240", color:C.text, fontFamily:"inherit", cursor:"pointer" }}>
          <option value="all">Tous types</option>
          {types.map(t => <option key={t} value={t}>{DOC_LABEL[t]||t}</option>)}
        </select>
      </div>

      {loading && displayed.length === 0 && <div style={{ textAlign:"center", padding:30, color:C.textSub }}>Chargement…</div>}
      {erreur && <div style={{ color:"#F25E5E", fontSize:13, padding:"10px 0" }}>❌ Chargement des documents impossible : {erreur}</div>}
      {!loading && !erreur && displayed.length === 0 && <div style={{ textAlign:"center", padding:30, color:C.textSub }}>Aucun document{filter!=="all"?" dans ce filtre":""}</div>}

      {displayed.map(doc => {
        const isImg = doc.signedUrl && /\.(png|jpe?g|gif|webp)(\?|$)/i.test(doc.signedUrl);
        const name = [doc.prenom, doc.nom].filter(Boolean).join(" ") || doc.email || doc.prestataire_id?.slice(0,8);
        return (
          <div key={doc.id} style={{ background:"rgba(255,255,255,0.03)", border:`1px solid ${doc.verified?"rgba(34,197,94,0.2)":C.border}`, borderRadius:10, padding:"10px 14px", marginBottom:8, display:"flex", alignItems:"center", gap:10, flexWrap:"wrap" }}>
            <span style={{ fontSize:22, flexShrink:0 }}>{DOC_ICON[doc.type]||"📄"}</span>
            <div style={{ flex:1, minWidth:120 }}>
              <div style={{ fontWeight:700, fontSize:13, color:C.text }}>{DOC_LABEL[doc.type]||doc.type}</div>
              <div style={{ fontSize:11, color:C.textSub, marginTop:2 }}>{name} · {new Date(doc.created_at).toLocaleDateString("fr-FR")}</div>
            </div>
            <div style={{ display:"flex", alignItems:"center", gap:6, flexShrink:0 }}>
              <span style={{ fontSize:10, fontWeight:700, color:doc.verified?C.success:C.accentGold }}>{doc.verified?"✅ Validé":"⏳ En attente"}</span>
              {doc.signedUrl && <>
                <button onClick={()=>setPreview({...doc, isImg, name})} style={{ fontSize:11, padding:"5px 10px", borderRadius:7, border:`1px solid ${C.violet}44`, background:`${C.violet}15`, color:C.violet, fontWeight:700, cursor:"pointer", fontFamily:"inherit" }}>
                  {isImg?"🖼 Voir":"📄 Voir"}
                </button>
                <a href={doc.signedUrl} download target="_blank" rel="noopener noreferrer" style={{ fontSize:11, padding:"5px 10px", borderRadius:7, border:`1px solid ${C.border}`, background:"rgba(255,255,255,0.05)", color:C.text, fontWeight:700, textDecoration:"none" }}>⬇ DL</a>
              </>}
              {!doc.verified && (
                <button onClick={()=>handleVerify(doc)} disabled={verifying===doc.id} style={{ fontSize:11, padding:"5px 10px", borderRadius:7, border:`1px solid ${C.success}44`, background:`${C.success}15`, color:C.success, fontWeight:700, cursor:"pointer", fontFamily:"inherit", opacity:verifying===doc.id?0.5:1 }}>
                  {verifying===doc.id?"…":"✓ Valider"}
                </button>
              )}
            </div>
          </div>
        );
      })}

      {infos.suivante !== null && (
        <button onClick={()=>load(infos.suivante)} disabled={loading} style={{ display:"block", margin:"6px auto 0", padding:"9px 18px", borderRadius:10, border:`1px solid ${C.violet}55`, background:`${C.violet}18`, color:C.violet, fontWeight:700, fontSize:12, cursor:"pointer", fontFamily:"inherit", opacity:loading?0.5:1 }}>
          {loading ? "Chargement…" : `Afficher les documents plus anciens (${docs.length} sur ${infos.filtres})`}
        </button>
      )}

      {/* Modal prévisualisation */}
      {preview && (
        <div onClick={()=>setPreview(null)} style={{ position:"fixed", overflowY:"auto", inset:0, background:"rgba(0,0,0,0.9)", display:"flex", flexDirection:"column", alignItems:"safe center", justifyContent:"safe center", zIndex:9000, padding:16 }}>
          <div onClick={e=>e.stopPropagation()} style={{ background:"#0D1B3E", borderRadius:16, width:"100%", maxWidth:780, maxHeight:"92vh", display:"flex", flexDirection:"column", border:"1px solid rgba(255,255,255,0.1)" }}>
            <div style={{ display:"flex", alignItems:"center", justifyContent:"space-between", padding:"12px 18px", borderBottom:"1px solid rgba(255,255,255,0.08)" }}>
              <div style={{ fontWeight:700, fontSize:14, color:C.text }}>{DOC_ICON[preview.type]||"📄"} {DOC_LABEL[preview.type]||preview.type} — {preview.name}</div>
              <div style={{ display:"flex", gap:8 }}>
                <a href={preview.signedUrl} download target="_blank" rel="noopener noreferrer" style={{ fontSize:11, padding:"5px 12px", borderRadius:8, border:`1px solid ${C.violet}44`, background:`${C.violet}15`, color:C.violet, fontWeight:700, textDecoration:"none" }}>⬇ Télécharger</a>
                <a href={preview.signedUrl} target="_blank" rel="noopener noreferrer" style={{ fontSize:11, padding:"5px 12px", borderRadius:8, border:`1px solid ${C.border}`, color:C.text, fontWeight:700, textDecoration:"none" }}>↗ Ouvrir</a>
                <button onClick={()=>setPreview(null)} style={{ background:"rgba(255,255,255,0.08)", border:"none", color:"#fff", borderRadius:8, padding:"5px 12px", cursor:"pointer", fontSize:13, fontFamily:"inherit", fontWeight:700 }}>✕</button>
              </div>
            </div>
            <div style={{ flex:1, overflow:"auto", padding:8, minHeight:300 }}>
              {preview.isImg
                ? <img src={preview.signedUrl} alt={preview.name} style={{ maxWidth:"100%", maxHeight:"80vh", display:"block", margin:"0 auto", borderRadius:8 }} />
                : <div style={{ textAlign:"center", padding:40 }}>
                    <div style={{ fontSize:48, marginBottom:16 }}>📄</div>
                    <div style={{ color:"rgba(255,255,255,0.7)", fontSize:14, marginBottom:24 }}>Prévisualisation non disponible — ouvrez dans un nouvel onglet</div>
                    <div style={{ display:"flex", gap:10, justifyContent:"center", flexWrap:"wrap" }}>
                      <a href={preview.signedUrl} target="_blank" rel="noopener noreferrer" style={{ display:"inline-block", padding:"10px 20px", background:`${C.violet}22`, border:`1px solid ${C.violet}55`, color:C.violet, borderRadius:10, fontWeight:700, fontSize:13, textDecoration:"none" }}>↗ Ouvrir dans un nouvel onglet</a>
                      <a href={preview.signedUrl} download style={{ display:"inline-block", padding:"10px 20px", background:"rgba(255,255,255,0.06)", border:"1px solid rgba(255,255,255,0.15)", color:"#fff", borderRadius:10, fontWeight:700, fontSize:13, textDecoration:"none" }}>⬇ Télécharger</a>
                    </div>
                  </div>
              }
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export function BOReminders() {
  const [loading, setLoading] = useState(false);
  const [result, setResult]   = useState(null);

  const handleTrigger = async () => {
    setLoading(true); setResult(null);
    try {
      let token = ""; try { token = sessionStorage.getItem("bo_token") || ""; } catch(e) {}
      const r = await fetch("/api/cron-reset-monthly?action=reminders", {
        headers: { "Authorization": `Bearer ${token}` },
      });
      const j = await r.json();
      if (j.success) {
        const parts = [];
        if (j.versements)          parts.push(`${j.versements} virement(s) envoyé(s)`);
        if (j.inscriptions)        parts.push(`${j.inscriptions} inscription(s) signalée(s)`);
        if (j.reminders)           parts.push(`${j.reminders} rappel(s) J-1`);
        if (j.validationReminders) parts.push(`${j.validationReminders} relance(s) validation`);
        if (j.autoValidated)       parts.push(`${j.autoValidated} auto-validée(s)`);
        // « Aucun email à envoyer » laissait croire que le traitement ne fait
        // que des emails : on le lançait pour débloquer un virement et il
        // répondait à côté.
        setResult(`✅ ${parts.join(" · ") || "Rien à traiter — tout est à jour"}`);
      } else {
        setResult(`❌ Erreur : ${j.error||"inconnue"}`);
      }
    } catch { setResult("❌ Erreur réseau"); }
    setLoading(false);
  };

  return (
    <div style={{ background:"#0D1B3E", borderRadius:12, padding:"12px 16px", marginBottom:10, display:"flex", alignItems:"center", justifyContent:"space-between", gap:12, border:`1px solid ${C.border}` }}>
      {/* Ce bouton s'appelait « Envoyer les relances » et disait ne faire que
          des rappels J-1. Il lance en réalité TOUT le traitement automatique —
          celui-là même qui passe toutes les deux heures. Le jour où le cron
          s'est arrêté, c'était le seul moyen de débloquer les virements, et
          personne ne pouvait le deviner sous ce nom. */}
      <div>
        <div style={{ fontWeight:700, color:C.text, fontSize:13 }}>🔄 Lancer le traitement automatique</div>
        <div style={{ color:C.textSub, fontSize:11, marginTop:2, lineHeight:1.5 }}>
          Le même passage que celui programmé toutes les deux heures : virements arrivés à
          échéance, auto-validation, clôture et remboursement des prestations sans prestataire,
          dénouement des litiges, alerte des inscriptions en attente, rappels J-1.
        </div>
        {result && <div style={{ fontSize:12, marginTop:4, color: result.startsWith("✅") ? C.success : C.danger }}>{result}</div>}
      </div>
      <button onClick={handleTrigger} disabled={loading} style={{ background:"rgba(240,180,41,0.15)", border:"1px solid rgba(240,180,41,0.5)", color:"#F0B429", borderRadius:8, padding:"7px 14px", fontSize:12, fontWeight:700, cursor:"pointer", fontFamily:"inherit", whiteSpace:"nowrap" }}>
        {loading ? "…" : "Lancer"}
      </button>
    </div>
  );
}

export function BOMissions() {
  // `cancelled` et `needs_replacement` manquaient : le badge affichait alors le
  // statut BRUT de la base — « CANCELLED » en anglais, au milieu de « EN COURS »
  // et « REFUSÉE ». Toute valeur autorisée par la contrainte doit avoir son
  // libellé, sans quoi c'est le nom technique qui sort à l'écran.
  const STATUS_LABELS = { open:"Ouverte", pending_acceptance:"En attente", assigned:"En cours", completed:"Terminée", closed:"Clôturée", cancelled:"Annulée", needs_replacement:"Remplaçant recherché", rejected:"Refusée", refused:"Refusée", disputed:"En litige" };
  const STATUS_COLORS = { open:C.violet, pending_acceptance:"#F0B429", assigned:"#10D98F", completed:"#A29BFE", closed:C.textMuted, cancelled:"#F25E5E", needs_replacement:"#F2A65E", rejected:"#F25E5E", refused:"#F25E5E", disputed:"#F25E5E" };

  const [prestations, setMissions] = useState([]);
  const [loading, setLoading]   = useState(true);
  // Curseur de la page suivante ({ created_at, id }), ou null quand tout est affiché.
  const [suivante, setSuivante] = useState(null);
  // Numéro de la dernière demande : une réponse plus ancienne (filtre changé
  // entre-temps) est ignorée, au lieu d'ajouter à la liste des commandes d'un
  // autre filtre (relecture du 09/10/2026).
  const demande = useRef(0);
  const [erreur, setErreur]     = useState("");
  const [filter, setFilter]     = useState("all");
  const [validating, setValidating] = useState(null);
  const [disputing, setDisputing] = useState(null);
  const [result, setResult]     = useState({});
  const [editingMission, setEditingMission] = useState(null);
  const [editMissionVals, setEditMissionVals] = useState({});
  const [reassignId, setReassignId] = useState(null);
  const [reassignEmail, setReassignEmail] = useState("");
  const [reassignReason, setReassignReason] = useState("");

  // `avant` (curseur) : ajoute la page suivante à la liste au lieu de la remplacer.
  // Une erreur s'affiche : une liste vide laissait croire qu'il n'y avait aucune commande.
  const load = async (status = filter, avant = null) => {
    const numero = ++demande.current;
    setLoading(true);
    setErreur("");
    try {
      const res = await boFetch({ action:"list_missions", status, avant });
      const data = await res.json().catch(() => ({}));
      if (numero !== demande.current) return;
      if (!res.ok) throw new Error(data.error || `Erreur ${res.status}`);
      const page = Array.isArray(data.prestations) ? data.prestations : [];
      setMissions(ms => avant ? [...ms, ...page.filter(p => !ms.some(m => m.id === p.id))] : page);
      setSuivante(data.suivante ?? null);
    } catch (e) {
      if (numero !== demande.current) return;
      console.error("[BO prestations] chargement impossible :", e.message);
      setErreur(e.message || "Erreur réseau");
      if (!avant) { setMissions([]); setSuivante(null); }
    }
    setLoading(false);
  };

  useEffect(() => { load(filter); }, [filter]);

  const handleValidate = async (missionId, sansPointage = false) => {
    // Le montant facturé est calculé sur les heures prévues. Sans pointage, rien
    // ne prouve que la prestation a eu lieu : l'avertissement est explicite.
    const avertissement = sansPointage
      ? "⚠️ Le prestataire n'a JAMAIS signalé son arrivée ni démarré cette prestation.\n\n"
        + "Rien ne prouve qu'elle a eu lieu. En validant, vous facturez au client les heures prévues "
        + "et déclenchez le paiement du prestataire.\n\nConfirmez uniquement après vérification auprès des deux parties.\n\n"
      : "";
    if (!await showConfirm(avertissement + "Valider cette prestation manuellement ? Le cashback sera crédité et les deux parties notifiées.")) return;
    setValidating(missionId);
    try {
      const res = await boFetch({ action:"force_complete_mission", mission_id: missionId });
      const data = await res.json();
      if (data.success) {
        setResult(r => ({ ...r, [missionId]: `✅ Validée — ${formatMontant(data.montantTotal)}${data.cashback > 0 ? ` · cashback +${formatMontant(data.cashback)}` : ""}${data.cashbackNonCredite ? " · ⚠️ cashback NON enregistré pour le client — à corriger à la main (voir le journal)" : ""}` }));
        setMissions(ms => ms.map(m => m.id === missionId ? { ...m, status:"completed" } : m));
      } else {
        setResult(r => ({ ...r, [missionId]: `❌ ${data.error}` }));
      }
    } catch { setResult(r => ({ ...r, [missionId]: "❌ Erreur réseau" })); }
    setValidating(null);
  };

  const handleCancel = async (missionId, withRefund) => {
    const reason = await showPrompt("Motif, ajouté au message envoyé au client et au prestataire (optionnel) :","Motif..."); if (reason === null) return;
    setDisputing(missionId + "_cancel");
    try {
      const res = await boFetch({ action:"cancel_mission", mission_id:missionId, refund:withRefund, reason });
      const data = await res.json();
      if (data.success) { setResult(r=>({...r,[missionId]:`🚫 Annulée${withRefund?" + remboursement initié":""}`})); setMissions(ms=>ms.map(m=>m.id===missionId?{...m,status:"cancelled"}:m)); }
      else setResult(r=>({...r,[missionId]:`❌ ${data.error}`}));
    } catch { setResult(r=>({...r,[missionId]:"❌ Erreur réseau"})); }
    setDisputing(null);
  };

  const handleReassign = async (missionId) => {
    if (!reassignEmail.trim()) return;
    setDisputing(missionId + "_reassign");
    try {
      const res = await boFetch({ action:"reassign_mission", mission_id:missionId, new_presta_email:reassignEmail.trim(), reason:reassignReason.trim()||undefined });
      const data = await res.json();
      if (data.success) { setResult(r=>({...r,[missionId]:`✅ Réassignée → ${data.new_presta_name}`})); setMissions(ms=>ms.map(m=>m.id===missionId?{...m,status:"assigned"}:m)); setReassignId(null); setReassignEmail(""); setReassignReason(""); }
      else setResult(r=>({...r,[missionId]:`❌ ${data.error}`}));
    } catch { setResult(r=>({...r,[missionId]:"❌ Erreur réseau"})); }
    setDisputing(null);
  };

  const handleUpdateMission = async (missionId) => {
    setDisputing(missionId + "_edit");
    try {
      // N'envoyer que les champs que l'administrateur a modifiés, avec les
      // valeurs lues à l'ouverture de la liste : le serveur refuse si la base
      // a changé depuis, au lieu d'écraser (relecture du 13/10/2026). Le
      // formulaire renvoyait tous ses champs, y compris des heures périmées.
      const lue = prestations.find(m => m.id === missionId) || {};
      const changes = {};
      for (const k of ["date","hours","tarif_horaire","ville","metier"]) {
        if (String(editMissionVals[k] ?? "") !== String(lue[k] ?? "")) changes[k] = editMissionVals[k];
      }
      if (!Object.keys(changes).length) { setResult(r=>({...r,[missionId]:"ℹ️ Aucun changement"})); setEditingMission(null); setEditMissionVals({}); setDisputing(null); return; }
      const avant = { date:lue.date ?? null, hours:lue.hours ?? null, tarif_horaire:lue.tarif_horaire ?? null };
      const res = await boFetch({ action:"update_mission", mission_id:missionId, ...changes, avant });
      const data = await res.json();
      if (data.success) { setResult(r=>({...r,[missionId]:data.misAJour&&!Object.keys(data.misAJour).length?"ℹ️ Aucun changement":"✅ Prestation mise à jour"})); setMissions(ms=>ms.map(m=>m.id===missionId?{...m,...(data.misAJour||editMissionVals)}:m)); setEditingMission(null); setEditMissionVals({}); }
      else setResult(r=>({...r,[missionId]:`❌ ${data.error}`}));
    } catch { setResult(r=>({...r,[missionId]:"❌ Erreur réseau"})); }
    setDisputing(null);
  };

  const filtered = prestations;

  return (
    <div>
      <div style={{ fontWeight:800, color:C.text, fontSize:16, marginBottom:14 }}>📋 Gestion des prestations</div>

      {/* Filtres */}
      <div style={{ display:"flex", gap:6, flexWrap:"wrap", marginBottom:16 }}>
        {["all","open","pending_acceptance","assigned","needs_replacement","completed","disputed","closed","cancelled"].map(s => (
          <button key={s} onClick={()=>setFilter(s)} style={{ padding:"6px 12px", borderRadius:8, border:`1px solid ${filter===s?C.violet:C.border}`, background:filter===s?`${C.violet}20`:"transparent", color:filter===s?C.violet:C.textSub, fontWeight:filter===s?700:500, fontSize:11, cursor:"pointer", fontFamily:"inherit" }}>
            {s==="all"?"Toutes":STATUS_LABELS[s]||s}
          </button>
        ))}
        <button onClick={()=>load(filter)} style={{ padding:"6px 12px", borderRadius:8, border:`1px solid ${C.border}`, background:"transparent", color:C.textMuted, fontSize:11, cursor:"pointer", fontFamily:"inherit" }}>🔄</button>
      </div>

      {loading && filtered.length === 0 && <div style={{ color:C.textSub, fontSize:13, padding:"20px 0" }}>Chargement…</div>}

      {erreur && <div style={{ color:"#F25E5E", fontSize:13, padding:"10px 0" }}>❌ Chargement des prestations impossible : {erreur}</div>}

      {!loading && !erreur && filtered.length === 0 && (
        <div style={{ color:C.textSub, fontSize:13, padding:"20px 0", textAlign:"center" }}>Aucune prestation{filter!=="all"?` avec ce statut`:""}</div>
      )}

      {filtered.map(m => {
        const canValidate = ["assigned","pending_acceptance"].includes(m.status);
        // État du pointage : sans lui, l'administrateur validait sans savoir si le
        // prestataire s'était réellement présenté — or c'est précisément le cas
        // qui amène à valider manuellement.
        const pointage = m.started_at
          ? { txt:`Démarrée à ${new Date(m.started_at).toLocaleTimeString("fr-FR",{hour:"2-digit",minute:"2-digit"})}`, col:C.success }
          : m.arrived_at
            ? { txt:`Arrivée signalée à ${new Date(m.arrived_at).toLocaleTimeString("fr-FR",{hour:"2-digit",minute:"2-digit"})}, jamais démarrée`, col:C.accentGold }
            : { txt:"Aucun pointage du prestataire", col:C.danger };
        // Constat de position au pointage (api/_localisation.js), absent avant le 29/09/2026.
        if (m.arrived_at && m.arrivee_localisation) {
          pointage.txt += ` · ${libelleConstat(m.arrivee_localisation, m.arrivee_distance_m)}`;
          if (m.arrivee_localisation !== "sur_place" && pointage.col === C.success) pointage.col = C.accentGold;
        }
        const montant = m.montant_total || Math.round((m.hours||0)*(m.tarif_horaire||0)*100)/100;
        return (
          <div key={m.id} style={{ background:"#0D1B3E", borderRadius:12, padding:"14px 16px", marginBottom:10, border:`1px solid ${(STATUS_COLORS[m.status]||C.border)}22` }}>
            <div style={{ display:"flex", alignItems:"flex-start", justifyContent:"space-between", gap:12 }}>
              <div style={{ flex:1, minWidth:0 }}>
                <div style={{ display:"flex", alignItems:"center", gap:8, marginBottom:6 }}>
                  <span style={{ background:`${STATUS_COLORS[m.status]||C.border}22`, color:STATUS_COLORS[m.status]||C.textMuted, fontSize:10, fontWeight:700, padding:"2px 8px", borderRadius:6, letterSpacing:0.5, textTransform:"uppercase", whiteSpace:"nowrap" }}>
                    {STATUS_LABELS[m.status]||m.status}
                  </span>
                  {m.recurrence && <span style={{ fontSize:10, color:C.violet, fontWeight:600 }}>🔄 {m.recurrence}</span>}
                </div>
                <div style={{ fontWeight:700, color:C.text, fontSize:14, marginBottom:4 }}>
                  {m.metier || m.sector} {m.ville ? `— ${m.ville}` : ""}
                </div>
                <div style={{ display:"flex", gap:12, flexWrap:"wrap", fontSize:12, color:C.textSub, marginBottom:4 }}>
                  <span>📅 {periodePrestation(m)}</span>
                  <span>⏱ {m.hours}h</span>
                  {montant > 0 && <span>💶 {euros(montant)}</span>}
                </div>
                <div style={{ fontSize:12, color:C.textMuted }}>
                  👤 {m.client_name}{m.presta_name ? ` → 👷 ${m.presta_name}` : " → pas de prestataire"}
                </div>
                {m.status === "assigned" && (
                  <div style={{ fontSize:11, color:C.textMuted, marginTop:4 }}>
                    {m.validation_prestataire ? "✅ Prestataire a confirmé" : "⏳ Prestataire n'a pas encore confirmé"}
                    {" · "}
                    {m.validation_client ? "✅ Client a validé" : "⏳ Client n'a pas validé"}
                  </div>
                )}
                {canValidate && (
                  <div style={{ fontSize:11, marginTop:5, color:pointage.col, fontWeight:600 }}>📍 {pointage.txt}</div>
                )}
                {result[m.id] && <div style={{ fontSize:12, marginTop:6, color: result[m.id].startsWith("✅") ? C.success : "#F25E5E" }}>{result[m.id]}</div>}
              </div>
              {canValidate && !result[m.id]?.startsWith("✅") && (
                <button onClick={()=>handleValidate(m.id, !m.started_at)} disabled={validating===m.id} style={{ padding:"9px 14px", borderRadius:10, border:`1px solid ${C.success}44`, background:`${C.success}18`, color:C.success, fontWeight:700, fontSize:12, cursor:"pointer", fontFamily:"inherit", whiteSpace:"nowrap", opacity:validating===m.id?0.5:1, flexShrink:0 }}>
                  {validating===m.id ? "…" : "✅ Valider"}
                </button>
              )}
            </div>
            {["completed","closed"].includes(m.status) && !result[m.id] && (
              <div style={{ marginTop:8 }}>
                <button onClick={async()=>{
                  // Geste d'argent : confirmé sur le montant et le client (décision D6).
                  const montantRb = Number(m.montant_total) > 0 ? formatMontant(m.montant_total) : "le montant payé";
                  if (!await showConfirm(`Rembourser intégralement ${m.client_name || "le client"} (${montantRb}) ?`)) return;
                  const reason = await showPrompt("Motif du remboursement (optionnel) :","Motif...");
                  if (reason === null) return;
                  setDisputing(m.id+"_manual");
                  const res = await boFetch({ action:"manual_refund", mission_id:m.id, reason });
                  const j = await res.json();
                  setResult(r=>({...r,[m.id]:j.success?(j.avertissement?`💰 Remboursement initié — ⚠️ ${j.avertissement}`:"💰 Remboursement initié"):`❌ ${j.error||"Erreur"}`}));
                  if (j.success) setMissions(ms=>ms.map(x=>x.id===m.id?{...x,status:"closed"}:x));
                  setDisputing(null);
                }} disabled={!!disputing} style={{ padding:"7px 12px", borderRadius:8, border:"1px solid rgba(242,94,94,0.25)", background:"rgba(242,94,94,0.08)", color:"#F25E5E", fontWeight:600, fontSize:11, cursor:"pointer", fontFamily:"inherit", opacity:disputing===m.id+"_manual"?0.5:1 }}>
                  {disputing===m.id+"_manual"?"…":"↩ Rembourser"}
                </button>
              </div>
            )}
            {/* Les litiges se traitent depuis l'écran « Litiges », et nulle part
                ailleurs. Ces deux boutons débloquaient les fonds ici en un clic,
                sans proposition ni délai d'opposition — et en double du même
                geste ailleurs, deux chemins qui n'ont pas tardé à diverger. */}
            {m.status === "disputed" && !result[m.id] && (
              <div style={{ marginTop:8, padding:"8px 10px", borderRadius:8, background:"rgba(242,94,94,0.08)", border:"1px solid rgba(242,94,94,0.25)", color:"rgba(255,255,255,0.6)", fontSize:11, lineHeight:1.6 }}>
                ⚠️ Prestation en litige — le dénouement passe par l'écran <strong>Litiges</strong> : ALANE y formule une proposition, notifiée aux deux parties, qui disposent de 48 h pour s'y opposer.
              </div>
            )}
            {/* ── Actions admin : Annuler / Réassigner / Modifier ── */}
            {!["cancelled","closed","completed"].includes(m.status) && !result[m.id] && (
              <div style={{ marginTop:8, display:"flex", gap:6, flexWrap:"wrap" }}>
                <button onClick={async()=>{
                  // « Annuler » arrête tout (décision D6, 14/10/2026). La question
                  // « Rembourser le client en même temps ? » annulait la prestation
                  // même quand on répondait « Annuler » — sans rembourser. Une
                  // prestation payée qu'ALANE annule est remboursée.
                  if (m.stripe_payment_intent) {
                    const montant = Number(m.montant_total) > 0 ? formatMontant(m.montant_total) : "le montant payé";
                    if (!await showConfirm(`Annuler cette prestation et rembourser intégralement ${m.client_name || "le client"} (${montant}) ?`)) return;
                    handleCancel(m.id, true);
                  } else handleCancel(m.id, false);
                }} disabled={!!disputing} style={{ padding:"6px 11px", borderRadius:8, border:"1px solid rgba(242,94,94,0.3)", background:"rgba(242,94,94,0.08)", color:"#F25E5E", fontWeight:700, fontSize:11, cursor:"pointer", fontFamily:"inherit" }}>
                  {disputing===m.id+"_cancel"?"…":"🚫 Annuler"}
                </button>
                <button onClick={()=>{ setReassignId(reassignId===m.id?null:m.id); setReassignEmail(""); setReassignReason(""); }} disabled={!!disputing} style={{ padding:"6px 11px", borderRadius:8, border:"1px solid rgba(162,155,254,0.3)", background:"rgba(162,155,254,0.08)", color:C.violet, fontWeight:700, fontSize:11, cursor:"pointer", fontFamily:"inherit" }}>
                  🔄 Réassigner
                </button>
                <button onClick={()=>{ setEditingMission(editingMission===m.id?null:m.id); setEditMissionVals({ date:m.date||"", hours:m.hours||"", tarif_horaire:m.tarif_horaire||"", ville:m.ville||"", metier:m.metier||"" }); }} disabled={!!disputing} style={{ padding:"6px 11px", borderRadius:8, border:"1px solid rgba(255,255,255,0.15)", background:"rgba(255,255,255,0.05)", color:C.textSub, fontWeight:700, fontSize:11, cursor:"pointer", fontFamily:"inherit" }}>
                  ✏️ Modifier
                </button>
              </div>
            )}
            {/* Formulaire réassignation */}
            {reassignId===m.id && (
              <div style={{ marginTop:8, background:"rgba(162,155,254,0.06)", border:"1px solid rgba(162,155,254,0.2)", borderRadius:10, padding:"12px" }}>
                <div style={{ fontWeight:700, color:C.violet, fontSize:12, marginBottom:8 }}>🔄 Réassigner à un autre prestataire</div>
                <input value={reassignEmail} onChange={e=>setReassignEmail(e.target.value)} placeholder="Email du nouveau prestataire" style={{ width:"100%", background:"rgba(255,255,255,0.06)", border:`1px solid ${C.border}`, borderRadius:7, padding:"8px 10px", color:C.text, fontSize:12, fontFamily:"inherit", boxSizing:"border-box", marginBottom:6 }} />
                <input value={reassignReason} onChange={e=>setReassignReason(e.target.value)} placeholder="Motif (optionnel)" style={{ width:"100%", background:"rgba(255,255,255,0.06)", border:`1px solid ${C.border}`, borderRadius:7, padding:"8px 10px", color:C.text, fontSize:12, fontFamily:"inherit", boxSizing:"border-box", marginBottom:8 }} />
                <button onClick={()=>handleReassign(m.id)} disabled={!reassignEmail.trim()||!!disputing} style={{ padding:"7px 14px", borderRadius:8, border:"none", background:C.violet, color:"#fff", fontWeight:700, fontSize:12, cursor:"pointer", fontFamily:"inherit", opacity:!reassignEmail.trim()||disputing?0.5:1 }}>
                  {disputing===m.id+"_reassign"?"…":"Confirmer la réassignation"}
                </button>
              </div>
            )}
            {/* Formulaire modification */}
            {editingMission===m.id && (
              <div style={{ marginTop:8, background:"rgba(255,255,255,0.03)", border:`1px solid ${C.border}`, borderRadius:10, padding:"12px" }}>
                <div style={{ fontWeight:700, color:C.text, fontSize:12, marginBottom:8 }}>✏️ Modifier la prestation</div>
                <div style={{ display:"grid", gridTemplateColumns:"1fr 1fr", gap:6, marginBottom:8 }}>
                  {[["date","Date","date"],["hours","Heures","number"],["tarif_horaire","Tarif/h €","number"],["ville","Ville","text"],["metier","Métier","text"]].map(([k,label,type])=>(
                    <div key={k} style={{ gridColumn: k==="metier"?"1/-1":"auto" }}>
                      <div style={{ color:C.textMuted, fontSize:10, marginBottom:3 }}>{label}</div>
                      <input type={type} value={editMissionVals[k]||""} onChange={e=>setEditMissionVals(v=>({...v,[k]:e.target.value}))} style={{ width:"100%", background:"rgba(255,255,255,0.06)", border:`1px solid ${C.border}`, borderRadius:7, padding:"7px 9px", color:C.text, fontSize:12, fontFamily:"inherit", boxSizing:"border-box" }} />
                    </div>
                  ))}
                </div>
                <button onClick={()=>handleUpdateMission(m.id)} disabled={!!disputing} style={{ padding:"7px 14px", borderRadius:8, border:"none", background:C.success, color:"#fff", fontWeight:700, fontSize:12, cursor:"pointer", fontFamily:"inherit", opacity:disputing?0.5:1 }}>
                  {disputing===m.id+"_edit"?"…":"Enregistrer"}
                </button>
              </div>
            )}
          </div>
        );
      })}

      {suivante !== null && (
        <button onClick={()=>load(filter, suivante)} disabled={loading} style={{ display:"block", margin:"6px auto 0", padding:"9px 18px", borderRadius:10, border:`1px solid ${C.violet}55`, background:`${C.violet}18`, color:C.violet, fontWeight:700, fontSize:12, cursor:"pointer", fontFamily:"inherit", opacity:loading?0.5:1 }}>
          {loading ? "Chargement…" : `Afficher les prestations plus anciennes (${prestations.length} affichées)`}
        </button>
      )}
    </div>
  );
}

export function BORefundSection() {
  const [prestations, setMissions] = useState([]);
  const [loading, setLoading]   = useState(true);
  const [refunding, setRefunding] = useState(null);
  const [done, setDone]         = useState({});

  useEffect(() => {
    boFetch({ action: "list_paid_missions" })
      .then(r => r.json())
      .then(data => { setMissions(Array.isArray(data) ? data : []); setLoading(false); })
      .catch(() => setLoading(false));
  }, []);

  const handleRefund = async (m) => {
    if (!await showConfirm(`Rembourser ${euros(m.montant_total)} pour la prestation ${m.id.slice(0,8)} ?`)) return;
    setRefunding(m.id);
    let token = ""; try { token = sessionStorage.getItem("bo_token") || ""; } catch(e) {}
    const r = await fetch("/api/stripe-refund", {
      method: "POST",
      headers: { "Content-Type": "application/json", "Authorization": `Bearer ${token}` },
      body: JSON.stringify({ paymentIntentId: m.stripe_payment_intent, missionId: m.id }),
    });
    const j = await r.json();
    setRefunding(null);
    if (j.ok) setDone(prev => ({ ...prev, [m.id]: true }));
    else showToast(`Erreur : ${j.error}`);
  };

  if (loading) return <div style={{ color:C.textSub, fontSize:13, padding:"12px 0" }}>Chargement remboursements…</div>;
  if (!prestations.length) return null;

  return (
    <div style={{ background:"#0D1B3E", borderRadius:16, padding:16, marginTop:4 }}>
      <div style={{ fontWeight:800, color:C.text, fontSize:13, marginBottom:12 }}>↩ Remboursements Stripe</div>
      {prestations.map(m => (
        <div key={m.id} style={{ display:"flex", alignItems:"center", justifyContent:"space-between", padding:"8px 0", borderBottom:`1px solid ${C.grayLight}` }}>
          <div>
            <div style={{ color:C.text, fontSize:12, fontWeight:600 }}>{m.metier||m.sector} · {euros(m.montant_total)}</div>
            <div style={{ color:C.textSub, fontSize:11 }}>{new Date(m.created_at).toLocaleDateString("fr-FR")} · {m.stripe_payment_intent?.slice(0,20)}…</div>
          </div>
          {done[m.id]
            ? <span style={{ color:C.success, fontSize:12, fontWeight:700 }}>✅ Remboursé</span>
            : <button onClick={() => handleRefund(m)} disabled={refunding === m.id} style={{ background:"rgba(242,94,94,0.15)", border:`1px solid ${C.danger}`, color:C.danger, borderRadius:8, padding:"5px 10px", fontSize:11, fontWeight:700, cursor:"pointer", fontFamily:"inherit" }}>
                {refunding === m.id ? "…" : "↩ Rembourser"}
              </button>
          }
        </div>
      ))}
    </div>
  );
}

export function BackofficeDashboard({ onBack, onNavigate }) {
  const [tab, setTab] = useState("dashboard");
  const { data: boData, loading: boLoading, visits: boVisits, authError: boAuthError } = useBoData();
  const d = boData || {
    users:    { clients:0, prestataires:0, total:0, pending:0 },
    missions: { total:0, open:0, assigned:0, terminees:0, closed:0, tauxCompletion:0 },
    finance:  { caTotal:0, caMoyen:0 },
    tickets:  { open:0, total:0 },
    sectors:  [],
    recentUsers: [],
    signupsByMonth: {},
    missionsByMonth: {},
    caByMonth: {},
    monthLabels: [],
  };

  const KPICard = ({ icon, label, value, sub, color=C.violet, onClick }) => (
    <div onClick={onClick} style={{ background:"#0D1B3E", borderRadius:16, padding:"16px 14px", boxShadow:"0 4px 16px rgba(0,0,0,0.5)", cursor:onClick?"pointer":"default" }}>
      <div style={{ display:"flex", justifyContent:"space-between", alignItems:"flex-start", marginBottom:8 }}>
        <div style={{ width:38, height:38, borderRadius:12, background:`${color}18`, display:"flex", alignItems:"center", justifyContent:"center", fontSize:18 }}>{icon}</div>
        {sub && <span style={{ fontSize:10, fontWeight:700, color:C.success, background:`${C.success}15`, borderRadius:6, padding:"2px 6px" }}>{sub}</span>}
      </div>
      <div style={{ fontSize:24, fontWeight:800, color:C.text }}>{value}</div>
      <div style={{ fontSize:12, color:C.textSub, marginTop:2 }}>{label}</div>
    </div>
  );

  return (
    <div style={{ minHeight:"100%", background:`linear-gradient(180deg, #0A1628 0%, #0D1B3E 100%)`, paddingBottom:80 }}>
      {/* Header */}
      <div style={{ background:`linear-gradient(135deg,${C.navy},${C.navyMid})`, padding:"48px 22px 24px", borderRadius:"0 0 26px 26px" }}>
        <button onClick={onBack} style={{ background:"rgba(255,255,255,0.15)", border:"none", borderRadius:10, padding:"7px 14px", color:C.white, cursor:"pointer", fontSize:13, marginBottom:14 }}>← Retour app</button>
        <div style={{ display:"flex", justifyContent:"space-between", alignItems:"flex-start" }}>
          <div>
            <p style={{ color:"rgba(255,255,255,0.6)", fontSize:12, margin:"0 0 2px" }}>Administration</p>
            <h2 style={{ color:C.white, fontSize:20, fontWeight:800, margin:"0 0 2px", fontFamily:font.display }}>⚙️ Backoffice ALANE</h2>
            <p style={{ color:"rgba(255,255,255,0.6)", fontSize:12, margin:0 }}>Tableau de bord · Temps réel</p>
          </div>
          <div style={{ background:`${C.success}33`, borderRadius:8, padding:"4px 10px", color:C.success, fontSize:11, fontWeight:700 }}>● Actif</div>
        </div>
      </div>

      {/* Bannière erreur auth token */}
      {boAuthError && (
        <div style={{ margin:"12px 14px 0", background:"rgba(242,94,94,0.12)", border:"1px solid rgba(242,94,94,0.4)", borderRadius:10, padding:"10px 14px", display:"flex", gap:10, alignItems:"flex-start" }}>
          <span style={{ fontSize:16, flexShrink:0 }}>🔐</span>
          <div>
            <div style={{ color:"#F25E5E", fontWeight:700, fontSize:12, marginBottom:2 }}>Erreur d'authentification API — les données ne se chargent pas</div>
            <div style={{ color:"rgba(255,255,255,0.6)", fontSize:11, fontFamily:"monospace", wordBreak:"break-all" }}>{boAuthError}</div>
            <div style={{ color:"rgba(255,255,255,0.6)", fontSize:11, marginTop:4 }}>Vérifiez que BO_SESSION_SECRET est bien configuré dans Vercel (ou supprimez-le pour utiliser la dérivation automatique).</div>
          </div>
        </div>
      )}

      {/* Layout : sidebar gauche + contenu */}
      <div style={{ display:"flex", gap:0, padding:"18px 14px", alignItems:"flex-start" }}>

        {/* Sidebar onglets */}
        <div style={{ width:130, flexShrink:0, display:"flex", flexDirection:"column", gap:4, marginRight:14, position:"sticky", top:18 }}>
          {[
            {id:"dashboard",  l:"📊 KPIs"},
            {id:"comptes",    l:"✅ Comptes"},
            {id:"documents",  l:"📂 Documents"},
            {id:"prestations",   l:"📋 Prestations"},
            {id:"support",    l:"🎧 Support"},
            {id:"litiges",    l:"⚠️ Litiges"},
            {id:"versements", l:"💸 Versements"},
            {id:"sectors",    l:"🗂️ Secteurs"},
            {id:"users",      l:"👥 Utilisateurs"},
            {id:"finance",    l:"💶 Finance"},
            {id:"moderation", l:"⚠️ Modération"},
            {id:"ratings",    l:"⭐ Avis"},
            {id:"logs",       l:"📋 Logs"},
            {id:"reglages",   l:"⚙️ Réglages"},
            {id:"test",       l:"🧪 Test"},
          ].map(t => (
            <button key={t.id} onClick={()=>setTab(t.id)} style={{
              padding:"10px 10px", border:"none",
              borderRadius:10,
              borderLeft:`3px solid ${tab===t.id?C.violet:"transparent"}`,
              background: tab===t.id ? `${C.violet}18` : "transparent",
              color: tab===t.id ? C.violet : C.gray,
              fontWeight: tab===t.id ? 700 : 500,
              fontSize:12, cursor:"pointer", fontFamily:"inherit",
              textAlign:"left", transition:"all 0.15s",
              whiteSpace:"nowrap",
            }}>{t.l}</button>
          ))}
        </div>

        {/* Contenu */}
        <div style={{ flex:1, minWidth:0 }}>

        {/* ── COMPTES ── */}
        {tab==="comptes" && <BOComptes />}

        {/* ── DOCUMENTS ── */}
        {tab==="documents" && <BODocuments />}

        {/* ── MISSIONS ── */}
        {tab==="prestations" && <BOMissions />}

        {/* ── SUPPORT ── */}
        {tab==="support" && <BOSupport />}

        {/* ── LITIGES ── */}
        {tab==="litiges" && <BOLitiges />}

        {tab==="versements" && <BOVersements />}

        {/* ── TEST ── */}
        {tab==="test" && <BOTest onNavigate={onNavigate} />}

        {/* ── LOGS ── */}
        {tab==="logs" && <BOLogs />}

        {/* ── DASHBOARD ── */}
        {tab==="dashboard" && <>
          {boLoading && <div style={{ textAlign:"center", color:C.textSub, fontSize:13, padding:"30px 0" }}>Chargement des données…</div>}

          <BOPilotage />

          {/* Reset mensuel manuel + relances */}
          <BOResetMonthly />
          <BOReminders />


          {/* Alertes dynamiques */}
          {d.users.pending > 0 && (
            <div style={{ background:"#F39C1215", border:"1px solid #F39C1244", borderRadius:12, padding:"10px 14px", marginBottom:8, display:"flex", gap:10, alignItems:"center" }}>
              <span style={{ fontSize:18 }}>📋</span>
              <span style={{ fontSize:12, color:C.text, fontWeight:600, flex:1 }}>{d.users.pending} compte{d.users.pending>1?"s":""} en attente de validation</span>
              <span style={{ color:"#F39C12", fontSize:12, fontWeight:700, cursor:"pointer" }} onClick={()=>setTab("comptes")}>Traiter →</span>
            </div>
          )}
          {d.tickets?.open > 0 && (
            <div style={{ background:"#E74C3C15", border:"1px solid #E74C3C44", borderRadius:12, padding:"10px 14px", marginBottom:8, display:"flex", gap:10, alignItems:"center" }}>
              <span style={{ fontSize:18 }}>🎧</span>
              <span style={{ fontSize:12, color:C.text, fontWeight:600, flex:1 }}>{d.tickets.open} ticket{d.tickets.open>1?"s":""} support ouverts</span>
              <span style={{ color:"#E74C3C", fontSize:12, fontWeight:700, cursor:"pointer" }} onClick={()=>setTab("support")}>Traiter →</span>
            </div>
          )}

          {/* KPIs grid */}
          <div style={{ display:"grid", gridTemplateColumns:"1fr 1fr", gap:10, margin:"14px 0" }}>
            <KPICard icon="👥" label="Utilisateurs total" value={d.users.total} sub={`${d.users.pending} en attente`} color={C.violet} />
            <KPICard icon="✅" label="Prestations terminées" value={d.missions.terminees} sub={`${d.missions.tauxCompletion}% de taux`} color={C.success} />
            <KPICard icon="💶" label="CA total (€)" value={d.finance.caTotal > 0 ? `${(d.finance.caTotal/1000).toFixed(1).replace(".", ",")}k` : formatMontant(d.finance.caTotal)} sub="Prestations complétées" color={C.accentGold} />
            <KPICard icon="📦" label="Prestations actives" value={d.missions.open + d.missions.assigned} sub={`${d.missions.open} ouvertes · ${d.missions.assigned} assignées`} color="#7C6FE0" />
          </div>

          {/* Visiteurs */}
          <div style={{ background:"#0D1B3E", borderRadius:16, padding:"16px", marginBottom:14, boxShadow:"0 2px 12px rgba(0,0,0,0.4)" }}>
            <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center", marginBottom:14 }}>
              <div style={{ fontWeight:800, color:C.text, fontSize:13 }}>👁️ Visiteurs</div>
              <button onClick={async ()=>{
                if(!await showConfirm("Remettre le compteur de visites à 0 ?")) return;
                await boFetch({ action:"reset_visits" }).catch(()=>{});
                window.location.reload();
              }} style={{ background:"rgba(231,76,60,0.12)", border:"1px solid rgba(231,76,60,0.3)", color:"#E74C3C", borderRadius:8, padding:"4px 10px", fontSize:11, fontWeight:700, cursor:"pointer", fontFamily:"inherit" }}>
                🗑️ Remettre à 0
              </button>
            </div>
            <div style={{ display:"grid", gridTemplateColumns:"1fr 1fr 1fr 1fr", gap:8, marginBottom:16 }}>
              {[
                { l:"Aujourd'hui", v: boVisits?.today ?? "—", c: C.violet },
                { l:"7 jours",     v: boVisits?.week  ?? "—", c: "#7C6FE0" },
                { l:"Ce mois",     v: boVisits?.month  ?? "—", c: C.indigo },
                { l:"Total",       v: boVisits?.total  ?? "—", c: C.textSub },
              ].map(s => (
                <div key={s.l} style={{ textAlign:"center", background:`${s.c}12`, borderRadius:12, padding:"10px 4px" }}>
                  <div style={{ fontWeight:800, color:s.c, fontSize:18 }}>{s.v}</div>
                  <div style={{ color:C.textSub, fontSize:10, marginTop:2 }}>{s.l}</div>
                </div>
              ))}
            </div>
            {boVisits?.byDay && (() => {
              const days = Object.keys(boVisits.byDay).sort().slice(-14);
              const vals = days.map(d => boVisits.byDay[d] || 0);
              const max  = Math.max(...vals, 1);
              return (
                <div>
                  <div style={{ fontSize:11, color:C.textSub, marginBottom:6 }}>Visites / jour (14 derniers jours)</div>
                  <div style={{ display:"flex", gap:3, alignItems:"flex-end", height:48 }}>
                    {vals.map((v,i) => (
                      <div key={i} style={{ flex:1, display:"flex", flexDirection:"column", alignItems:"center", gap:2 }}>
                        <div style={{ width:"100%", background: i===vals.length-1 ? C.violet : `${C.violet}55`, borderRadius:"3px 3px 0 0", height:`${(v/max)*44}px`, minHeight:3, transition:"height 0.3s" }} />
                      </div>
                    ))}
                  </div>
                  <div style={{ display:"flex", justifyContent:"space-between", marginTop:4 }}>
                    <span style={{ fontSize:9, color:C.textMuted }}>{days[0]?.slice(5)}</span>
                    <span style={{ fontSize:9, color:C.textMuted }}>{days[days.length-1]?.slice(5)}</span>
                  </div>
                </div>
              );
            })()}
          </div>

          {/* Prestations par statut */}
          <div style={{ background:"#0D1B3E", borderRadius:16, padding:"16px", marginBottom:14, boxShadow:"0 2px 12px rgba(0,0,0,0.4)" }}>
            <div style={{ fontWeight:800, color:C.text, fontSize:13, marginBottom:14 }}>📋 Statut des prestations</div>
            <div style={{ display:"flex", gap:8, marginBottom:14, flexWrap:"wrap" }}>
              {[
                {l:"Ouvertes",  v:d.missions.open,      c:"#F0B429"},
                {l:"Assignées", v:d.missions.assigned,   c:C.violet},
                {l:"Terminées", v:d.missions.terminees,  c:C.success},
                {l:"Fermées",   v:d.missions.closed,     c:C.textMuted},
              ].map(s=>(
                <div key={s.l} style={{ flex:1, minWidth:60, textAlign:"center", background:`${s.c}12`, borderRadius:12, padding:"10px 6px" }}>
                  <div style={{ fontWeight:800, color:s.c, fontSize:20 }}>{s.v}</div>
                  <div style={{ color:C.textSub, fontSize:10, marginTop:2 }}>{s.l}</div>
                </div>
              ))}
            </div>
            <div style={{ fontSize:12, color:C.textSub, marginBottom:6 }}>Taux de complétion : <strong style={{ color:C.success }}>{d.missions.tauxCompletion}%</strong></div>
            <div style={{ height:8, background:"#162547", borderRadius:4, overflow:"hidden" }}>
              <div style={{ height:"100%", width:`${d.missions.tauxCompletion}%`, background:`linear-gradient(90deg,${C.success},#1e8449)`, borderRadius:4, transition:"width 1s" }} />
            </div>
          </div>

          {/* Prestations créées par mois */}
          {d.monthLabels.length > 0 && (() => {
            const vals = d.monthLabels.map((_,i) => Object.values(d.missionsByMonth)[i] || 0);
            const max = Math.max(...vals, 1);
            return (
              <div style={{ background:"#0D1B3E", borderRadius:16, padding:"16px", marginBottom:14, boxShadow:"0 2px 12px rgba(0,0,0,0.4)" }}>
                <div style={{ fontWeight:800, color:C.text, fontSize:13, marginBottom:12 }}>📅 Prestations créées par mois</div>
                <div style={{ display:"flex", gap:6, alignItems:"flex-end", height:48, marginBottom:6 }}>
                  {vals.map((v,i) => (
                    <div key={i} style={{ flex:1, display:"flex", flexDirection:"column", alignItems:"center" }}>
                      <div style={{ width:"100%", background: i===vals.length-1 ? C.success : `${C.success}55`, borderRadius:"3px 3px 0 0", height:`${Math.max((v/max)*44,3)}px`, transition:"height 0.3s" }} />
                    </div>
                  ))}
                </div>
                <div style={{ display:"flex", gap:6 }}>
                  {d.monthLabels.map((l,i) => (
                    <div key={i} style={{ flex:1, textAlign:"center", fontSize:9, color: i===d.monthLabels.length-1 ? C.success : C.textMuted }}>{l}</div>
                  ))}
                </div>
              </div>
            );
          })()}

          {/* Répartition utilisateurs */}
          <div style={{ display:"grid", gridTemplateColumns:"1fr 1fr 1fr", gap:10 }}>
            {[
              {l:"Total",        v:d.users.total,        c:C.violet},
              {l:"Clients",      v:d.users.clients,      c:C.accentGold},
              {l:"Prestataires", v:d.users.prestataires, c:C.success},
            ].map(s=>(
              <div key={s.l} style={{ background:"#0D1B3E", borderRadius:r, padding:"12px 10px", textAlign:"center", boxShadow:"0 2px 12px rgba(0,0,0,0.4)" }}>
                <div style={{ fontWeight:800, color:s.c, fontSize:20 }}>{s.v}</div>
                <div style={{ color:C.textSub, fontSize:10, marginTop:2 }}>{s.l}</div>
              </div>
            ))}
          </div>
        </>}

        {/* ── SECTEURS ── */}
        {tab==="sectors" && <>
          <div style={{ display:"flex", gap:16, alignItems:"center", marginBottom:20 }}>
            <DonutChart sectors={d.sectors.length > 0 ? d.sectors : [{pct:100,color:"#162547"}]} />
            <div style={{ flex:1 }}>
              <div style={{ fontWeight:800, color:C.text, fontSize:14, marginBottom:4 }}>Répartition des prestations</div>
              <div style={{ color:C.textSub, fontSize:12 }}>Total : {d.missions.total} prestations</div>
              {d.sectors[0] && <div style={{ marginTop:8 }}>
                <div style={{ fontSize:12, color:C.textSub }}>Secteur #1</div>
                <div style={{ fontWeight:800, color:C.text, fontSize:14 }}>{d.sectors[0].icon} {d.sectors[0].label} ({d.sectors[0].pct}%)</div>
              </div>}
              {d.sectors.length === 0 && <div style={{ marginTop:8, fontSize:12, color:C.textMuted }}>Aucune prestation pour l'instant</div>}
            </div>
          </div>
          {d.sectors.map((s,i) => (
            <div key={i} style={{ background:"#0D1B3E", borderRadius:r, padding:"13px 14px", marginBottom:9, boxShadow:"0 2px 12px rgba(0,0,0,0.4)" }}>
              <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center", marginBottom:8 }}>
                <div style={{ display:"flex", gap:8, alignItems:"center" }}>
                  <div style={{ width:34, height:34, borderRadius:10, background:`${s.color}22`, display:"flex", alignItems:"center", justifyContent:"center", fontSize:16 }}>{s.icon}</div>
                  <div>
                    <div style={{ fontWeight:700, color:C.text, fontSize:13 }}>{s.label}</div>
                    <div style={{ color:C.textSub, fontSize:11 }}>{s.missions} prestations</div>
                  </div>
                </div>
                <div style={{ fontWeight:800, color:s.color, fontSize:16 }}>{s.pct}%</div>
              </div>
              <div style={{ height:6, background:"#162547", borderRadius:3, overflow:"hidden" }}>
                <div style={{ height:"100%", width:`${s.pct}%`, background:s.color, borderRadius:3 }} />
              </div>
            </div>
          ))}
        </>}

        {/* ── UTILISATEURS ── */}
        {tab==="users" && <>
          <div style={{ display:"grid", gridTemplateColumns:"1fr 1fr 1fr", gap:10, marginBottom:18 }}>
            {[{l:"Total",v:d.users.total,c:C.violet},{l:"Clients",v:d.users.clients,c:C.indigo},{l:"Prestataires",v:d.users.prestataires,c:C.accent}].map(s=>(
              <div key={s.l} style={{ background:"#0D1B3E", borderRadius:r, padding:"13px 10px", textAlign:"center", boxShadow:"0 2px 12px rgba(0,0,0,0.4)" }}>
                <div style={{ fontWeight:800, color:s.c, fontSize:22 }}>{s.v}</div>
                <div style={{ color:C.textSub, fontSize:11, marginTop:2 }}>{s.l}</div>
              </div>
            ))}
          </div>

          {/* Croissance mensuelle */}
          {d.monthLabels.length > 0 && (() => {
            const vals = d.monthLabels.map((_,i) => Object.values(d.signupsByMonth)[i] || 0);
            const max = Math.max(...vals, 1);
            const thisMonth = vals[vals.length-1];
            const lastMonth = vals[vals.length-2] || 0;
            const delta = thisMonth - lastMonth;
            return (
              <div style={{ background:"#0D1B3E", borderRadius:16, padding:"16px", marginBottom:16, boxShadow:"0 2px 12px rgba(0,0,0,0.4)" }}>
                <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center", marginBottom:12 }}>
                  <div style={{ fontWeight:800, color:C.text, fontSize:13 }}>📈 Inscriptions par mois</div>
                  <div style={{ fontSize:12, fontWeight:700, color: delta>=0 ? C.success : C.danger }}>
                    {delta>=0?"+":""}{delta} vs mois préc.
                  </div>
                </div>
                <div style={{ display:"flex", gap:6, alignItems:"flex-end", height:60, marginBottom:8 }}>
                  {vals.map((v,i) => (
                    <div key={i} style={{ flex:1, display:"flex", flexDirection:"column", alignItems:"center", gap:2 }}>
                      <div style={{ width:"100%", background: i===vals.length-1 ? C.violet : `${C.violet}55`, borderRadius:"3px 3px 0 0", height:`${Math.max((v/max)*56,3)}px`, transition:"height 0.3s", position:"relative" }}>
                        {v > 0 && <div style={{ position:"absolute", top:-16, left:"50%", transform:"translateX(-50%)", fontSize:9, color:C.text, fontWeight:700, whiteSpace:"nowrap" }}>{v}</div>}
                      </div>
                    </div>
                  ))}
                </div>
                <div style={{ display:"flex", gap:6 }}>
                  {d.monthLabels.map((l,i) => (
                    <div key={i} style={{ flex:1, textAlign:"center", fontSize:9, color: i===d.monthLabels.length-1 ? C.violet : C.textMuted, fontWeight: i===d.monthLabels.length-1 ? 700 : 400 }}>{l}</div>
                  ))}
                </div>
              </div>
            );
          })()}

          <div style={{ fontWeight:800, color:C.text, fontSize:13, margin:"18px 0 10px" }}>🕐 Dernières inscriptions</div>
          {d.recentUsers.length === 0 && <div style={{ color:C.textMuted, fontSize:12, textAlign:"center", padding:"20px 0" }}>Aucun utilisateur inscrit</div>}
          {d.recentUsers.map((u,i) => {
            const statusColor = u.status==="approved"?C.success : u.status==="rejected"?C.danger : C.accentGold;
            const statusLabel = u.status==="approved"?"Approuvé" : u.status==="rejected"?"Refusé" : "En attente";
            const dateStr = new Date(u.created_at).toLocaleDateString("fr-FR", { day:"numeric", month:"short" });
            return (
              <div key={i} style={{ background:"#0D1B3E", borderRadius:13, padding:"11px 14px", marginBottom:8, display:"flex", alignItems:"center", gap:10, boxShadow:"0 2px 6px rgba(0,0,0,0.04)" }}>
                <div style={{ width:36, height:36, borderRadius:10, background:`${u.role==="client"?C.violet:C.accent}18`, display:"flex", alignItems:"center", justifyContent:"center", fontSize:16 }}>{u.role==="client"?"🏢":"👷"}</div>
                <div style={{ flex:1 }}>
                  <div style={{ fontWeight:700, color:C.text, fontSize:13 }}>{u.prenom} {u.nom}</div>
                  <div style={{ color:C.textSub, fontSize:11 }}>{u.role==="client"?"Client":"Prestataire"} · {dateStr}</div>
                </div>
                <Badge color={statusColor} small>{statusLabel}</Badge>
              </div>
            );
          })}
        </>}

        {/* ── FINANCE ── */}
        {tab==="finance" && <>
          <StripeStatsCard />
          <div style={{ background:`linear-gradient(135deg,${C.violet},${C.indigo})`, borderRadius:18, padding:"20px", marginBottom:16, textAlign:"center" }}>
            <p style={{ color:"rgba(255,255,255,0.6)", fontSize:12, margin:"0 0 4px" }}>Chiffre d'affaires total plateforme</p>
            <div style={{ color:C.white, fontSize:36, fontWeight:900 }}>{formatMontant(d.finance.caTotal)}</div>
            <div style={{ color:"rgba(255,255,255,0.6)", fontSize:13, marginTop:4 }}>Prestations complétées : <strong style={{ color:C.accentGold }}>{d.missions.terminees}</strong></div>
          </div>

          <div style={{ display:"grid", gridTemplateColumns:"1fr 1fr", gap:10, marginBottom:16 }}>
            {[{l:"CA total",v:formatMontant(d.finance.caTotal),c:C.accentGold,i:"💰"},{l:"Panier moyen",v:formatMontant(d.finance.caMoyen||0),c:C.violet,i:"📊"},{l:"Prestations terminées",v:d.missions.terminees,c:C.success,i:"✅"},{l:"Prestations actives",v:d.missions.open+d.missions.assigned,c:"#7C6FE0",i:"📦"}].map(s=>(
              <div key={s.l} style={{ background:"#0D1B3E", borderRadius:r, padding:"14px", boxShadow:"0 2px 12px rgba(0,0,0,0.4)" }}>
                <div style={{ fontSize:22, marginBottom:6 }}>{s.i}</div>
                <div style={{ fontWeight:800, color:s.c, fontSize:18 }}>{s.v}</div>
                <div style={{ color:C.textSub, fontSize:11, marginTop:2 }}>{s.l}</div>
              </div>
            ))}
          </div>

          {/* CA par mois */}
          {d.monthLabels.length > 0 && (() => {
            const vals = d.monthLabels.map((_,i) => Math.round(Object.values(d.caByMonth)[i] || 0));
            const max = Math.max(...vals, 1);
            const thisMonth = vals[vals.length-1];
            const lastMonth = vals[vals.length-2] || 0;
            const delta = thisMonth - lastMonth;
            return (
              <div style={{ background:"#0D1B3E", borderRadius:16, padding:"16px", marginBottom:16, boxShadow:"0 2px 12px rgba(0,0,0,0.4)" }}>
                <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center", marginBottom:12 }}>
                  <div style={{ fontWeight:800, color:C.text, fontSize:13 }}>💶 CA par mois</div>
                  <div style={{ fontSize:12, fontWeight:700, color: delta>=0 ? C.success : C.danger }}>
                    {delta>=0?"+":""}{delta.toLocaleString("fr-FR")} € vs mois préc.
                  </div>
                </div>
                <div style={{ display:"flex", gap:6, alignItems:"flex-end", height:64, marginBottom:8 }}>
                  {vals.map((v,i) => (
                    <div key={i} style={{ flex:1, display:"flex", flexDirection:"column", alignItems:"center" }}>
                      <div style={{ width:"100%", background: i===vals.length-1 ? C.accentGold : `${C.accentGold}55`, borderRadius:"3px 3px 0 0", height:`${Math.max((v/max)*60,3)}px`, transition:"height 0.3s", position:"relative" }}>
                        {v > 0 && <div style={{ position:"absolute", top:-16, left:"50%", transform:"translateX(-50%)", fontSize:9, color:C.text, fontWeight:700, whiteSpace:"nowrap" }}>{v}€</div>}
                      </div>
                    </div>
                  ))}
                </div>
                <div style={{ display:"flex", gap:6 }}>
                  {d.monthLabels.map((l,i) => (
                    <div key={i} style={{ flex:1, textAlign:"center", fontSize:9, color: i===d.monthLabels.length-1 ? C.accentGold : C.textMuted, fontWeight: i===d.monthLabels.length-1 ? 700 : 400 }}>{l}</div>
                  ))}
                </div>
              </div>
            );
          })()}

          <div style={{ background:"#0D1B3E", borderRadius:16, padding:"16px", marginBottom:14, boxShadow:"0 2px 12px rgba(0,0,0,0.4)" }}>
            <div style={{ fontWeight:800, color:C.text, fontSize:13, marginBottom:12 }}>Commission par secteur</div>
            {d.sectors.slice(0,5).map((s,i) => (
              <div key={i} style={{ display:"flex", justifyContent:"space-between", alignItems:"center", padding:"8px 0", borderBottom:i<4?`1px solid ${C.grayLight}`:"none" }}>
                <div style={{ display:"flex", gap:6, alignItems:"center" }}>
                  <span>{s.icon}</span>
                  <span style={{ fontSize:13, color:C.text, fontWeight:600 }}>{s.label}</span>
                </div>
                <div style={{ textAlign:"right" }}>
                  <div style={{ fontWeight:800, color:C.violet, fontSize:13 }}>{s.pct.toFixed(1)} %</div>
                  <div style={{ color:C.textSub, fontSize:10 }}>du volume total</div>
                </div>
              </div>
            ))}
          </div>

          <div style={{ display:"flex", gap:10, marginBottom:16 }}>
            <BOExportCSV d={d} />
            <BOExportPDF d={d} />
            <BOExportMissions />
          </div>

          <BOExportJournal />

          <BORefundSection />
        </>}

        {/* ── MODÉRATION ── */}
        {tab==="moderation" && <BOModerationTab d={d} />}
        {tab==="ratings"    && <BORatings />}

        {/* ── RÉGLAGES ── */}
        {tab==="reglages" && <BOSettingsTab />}
        </div>{/* fin contenu */}
      </div>{/* fin layout */}
    </div>
  );
}

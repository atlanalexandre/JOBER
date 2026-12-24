import { useState, useEffect, useRef } from "react";

import { supabase, getRawSession } from "../lib/supabase.js";
import { enregistrerDocument } from "../lib/documents.js";
import { C, font, r, shadow } from "../constants/colors.js";
import { calculerFrais } from "../../api/_montant.js";
import { libelleStatut, couleurStatut, ONGLETS_PRESTATIONS } from "../lib/statuts.js";
import { CASHBACK_TIERS, getCashbackTier, tauxCashback, calcCashback, ABONNEMENTS_PRESTA, prixClient, formatE, formatMontant, isLaunchPhase, FRAIS_MER, prixAnnuel, REMISE_ANNUELLE , mentionTaxe } from "../constants/plans.js";
import { SECTORS, METIERS, METIERS_TARIFS, FR_CITY_COORDS, PROVIDERS_CACHE_TTL, cpToCoords, DOCS_REQUIS_CLIENT_PRO, correspondRecherche, metiersDuProfil, cleVille } from "../constants/data.js";
import { defilerVersElement, defilerEnBas } from "../lib/defiler.js";
import { CONTRAT_CADRE_PRO, VERSION_CONTRAT_CADRE } from "../constants/contrat-cadre-pro.js";
import { CGPS } from "../constants/cgps.js";
import { CGU } from "../constants/cgu.js";
import { MAJ_MENTIONS, blocEditeur, blocHebergeurs, blocResponsableTraitement, VALIDATION_PRESTA } from "../constants/editeur.js";
import { Btn, Badge, Input, Card, StepHeader, Stars, AddressAutocomplete, LaunchBadge, formatPhone, IbanInput, showToast, showPrompt, showConfirm, fetchOffreLancement, BlocPropositionResolution, ouvrirFacture, BoutonFacturesDuMois, checkIban, BoutonSignaler } from "./ui.jsx";
import { activerNotifications, envoyerNotificationTest, etatNotifications, LIBELLE_NOTIFICATIONS, messageTest, notifierLocalement } from "../lib/push.js";
import { choisirTheme, themeClairEnregistre } from "../lib/theme.js";
import { useResponsive } from "../hooks/useResponsive.js";
import { etatAccueil, debutMs } from "../lib/accueil.js";
import { fenetreHeuresSupp, finPremierJourMs, dateDuJourFr, debutPrestationMs } from "../../api/_temps.js";
import { joursAbsents, seuilAbsenceMin } from "../../api/_absences.js";
import { prixHeuresSupp, surPlusieursJours, porteeDemande } from "../../api/_heures_supp.js";
import { libelleConstat } from "../../api/_localisation.js";
import { joursCouverts, premiereIndisponibilite } from "../../api/_creneaux.js";
import { lireJsonAvecReprise } from "../lib/lecture.js";
import { prestationsDuMois } from "../lib/planning.js";
import { adresseAProposer, adresseComplete } from "../lib/adresse-facturation.js";
import { libellePeriode } from "../lib/periode.js";
import { arriveeSignaleeATemps } from "../../api/_annulation.js";
import { libelleReport, REPORT_MAX_JOURS } from "../../api/_report.js";
import { StripePaymentScreen } from "./payment.jsx";

// Un prestataire exerce-t-il dans ce secteur, ce métier ?
//
// On interroge `metiers`, pas `sector` ni `jobTitle` : ces deux-là ne portent
// que le premier métier déclaré.
export const exerceSecteur = (p, secteurId) =>
  (p.metiers || []).some(e => e.secteur === secteurId);
export const exerceMetier  = (p, metier) =>
  (p.metiers || []).some(e => e.metier === metier);

// Le métier à afficher pour un prestataire dans un secteur donné : celui par
// lequel il y figure, et non son premier métier — qui peut relever d'un tout
// autre secteur.
export const metierDansSecteur = (p, secteurId) =>
  (p.metiers || []).find(e => e.secteur === secteurId)?.metier || p.jobTitle || null;


const PENDING_DOCS_KEY = 'jober_pending_docs_v1';

function ContractModal({ title, contractText, onSign, onClose, onViewCgps }) {
  const [accepted, setAccepted] = useState(false);
  return (
    <div style={{ position:"fixed", overflowY:"auto", top:0, left:0, right:0, bottom:0, background:"rgba(0,0,0,0.85)", zIndex:9999, display:"flex", alignItems:"safe center", justifyContent:"safe center" }}>
      <div style={{ background:"#0D1B3E", borderRadius:20, padding:24, margin:20, maxWidth:560, width:"100%", maxHeight:"80vh", display:"flex", flexDirection:"column" }}>
        <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center", marginBottom:16, flexShrink:0 }}>
          <h3 style={{ color:C.violet, fontSize:16, fontWeight:800, margin:0, fontFamily:font.display }}>{title}</h3>
          <button onClick={onClose} style={{ background:"transparent", border:"none", color:C.textSub, cursor:"pointer", fontSize:20, lineHeight:1, padding:"0 4px" }}>×</button>
        </div>
        <div style={{ overflowY:"auto", flex:1, marginBottom:12, WebkitOverflowScrolling:"touch" }}>
          <pre style={{ color:C.textSub, fontSize:13, lineHeight:1.7, whiteSpace:"pre-wrap", fontFamily:"inherit", margin:0 }}>{contractText}</pre>
        </div>
        {onViewCgps && (
          <button onClick={onViewCgps} style={{ flexShrink:0, width:"100%", padding:"10px 14px", borderRadius:10, border:`1px solid ${C.violet}44`, background:`${C.violet}12`, color:C.violet, fontWeight:600, fontSize:13, cursor:"pointer", fontFamily:"inherit", marginBottom:14, display:"flex", alignItems:"center", justifyContent:"center", gap:6 }}>
            📄 Lire l'intégralité du contrat →
          </button>
        )}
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


// Retourne un access token valide (refresh manuel si expiré, sans déclencher le SDK)
async function getValidAccessToken() {
  const SB  = import.meta.env.VITE_SUPABASE_URL;
  const KEY = import.meta.env.VITE_SUPABASE_ANON_KEY;
  const rawSess = getRawSession();
  let at = rawSess?.access_token || "";
  const rt = rawSess?.refresh_token || "";
  const expOf = (tok) => {
    try { return JSON.parse(atob(tok.split(".")[1].replace(/-/g,"+").replace(/_/g,"/")))?.exp * 1000; }
    catch { return 0; }
  };
  if (at && expOf(at) > Date.now() + 10000) return at;
  if (!rt) return at;
  try {
    const ctrl = new AbortController();
    setTimeout(() => ctrl.abort(), 8000);
    const r = await fetch(`${SB}/auth/v1/token?grant_type=refresh_token`, {
      method: "POST",
      headers: { "apikey": KEY, "Content-Type": "application/json" },
      body: JSON.stringify({ refresh_token: rt }),
      signal: ctrl.signal,
    });
    if (r.ok) {
      const rd = await r.json();
      if (rd.access_token) {
        at = rd.access_token;
        supabase.auth.setSession({ access_token: rd.access_token, refresh_token: rd.refresh_token }).catch(() => {});
      }
    }
  } catch { /* continuer avec l'ancien token */ }
  return at;
}

// INITIAL_WALLET default (pre-existing)
const INITIAL_WALLET = { balance: 0, missionsThisMonth: 0 };

export function haversineKm(lat1, lon1, lat2, lon2) {
  const R = 6371;
  const dLat = (lat2-lat1)*Math.PI/180;
  const dLon = (lon2-lon1)*Math.PI/180;
  const a = Math.sin(dLat/2)**2 + Math.cos(lat1*Math.PI/180)*Math.cos(lat2*Math.PI/180)*Math.sin(dLon/2)**2;
  return +(R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1-a))).toFixed(1);
}

export function travelTimeStr(km) {
  const mins = Math.round((km / 30) * 60 / 5) * 5;
  return mins < 60 ? `~${mins} min` : `~${Math.round(mins / 60)}h`;
}

export function ContactSupportScreen({ onBack }) {
  const [subject, setSubject] = useState("");
  const [message, setMessage] = useState("");
  const [loading, setLoading] = useState(false);
  const [sent, setSent]       = useState(false);
  const [error, setError]     = useState("");

  const SUBJECTS = [
    "Problème de connexion",
    "Bug dans l'application",
    "Question sur mon compte",
    "Problème de paiement",
    "Signaler un utilisateur",
    "Autre",
  ];

  const handleSend = async () => {
    if (!subject) { setError("Choisissez un sujet"); return; }
    if (!message.trim() || message.length < 20) { setError("Message trop court (20 caractères minimum)"); return; }
    setLoading(true); setError("");

    const { data } = await supabase.auth.getUser();
    const user = data?.user;
    // Le jeton, et non `userId` dans le corps : le serveur ne se fie plus à une
    // identité déclarée. Sans lui, un utilisateur connecté serait traité comme
    // un visiteur anonyme — limite de 3 messages au lieu de 20, et ticket non
    // rattaché à son compte.
    const { data: { session: sessCtc } } = await supabase.auth.getSession();

    try {
      const res = await fetch("/api/support", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(sessCtc?.access_token ? { "Authorization": `Bearer ${sessCtc.access_token}` } : {}),
        },
        body: JSON.stringify({
          subject,
          message,
          userEmail: user?.email || "",
          userName:  user?.user_metadata?.prenom || user?.email || "Inconnu",
        }),
      });
      if (!res.ok) throw new Error("Erreur serveur");
      setSent(true);
    } catch {
      setError("Envoi échoué. Réessayez dans quelques instants.");
    }
    setLoading(false);
  };

  return (
    <div style={{ minHeight:"100%", background:C.bg, paddingBottom:80 }}>
      <div style={{ background:`linear-gradient(135deg,#0A1628,#162547)`, padding:"52px 22px 24px", borderBottom:`1px solid ${C.border}` }}>
        <button onClick={onBack} style={{ background:"transparent", border:"none", color:C.textSub, cursor:"pointer", fontSize:13, marginBottom:14, fontFamily:"inherit" }}>← Retour</button>
        <h2 style={{ color:C.text, fontSize:22, fontWeight:800, margin:0, fontFamily:font.display }}>🎧 Contacter le support</h2>
        <p style={{ color:C.textSub, fontSize:13, margin:"6px 0 0" }}>Notre équipe répond sous 48 h ouvrées</p>
      </div>

      <div style={{ padding:"24px 18px" }}>
        {sent ? (
          <div style={{ textAlign:"center", paddingTop:40 }}>
            <div style={{ fontSize:52, marginBottom:16 }}>✅</div>
            <div style={{ fontWeight:800, color:C.text, fontSize:20, marginBottom:8 }}>Message envoyé !</div>
            <div style={{ color:C.textSub, fontSize:14, lineHeight:1.6, marginBottom:24 }}>
              Notre équipe va traiter votre demande et vous répondre par email sous 48 h ouvrées.
            </div>
            <Btn onClick={onBack} style={{ background:C.violet }}>← Retour aux réglages</Btn>
          </div>
        ) : (
          <>
            <div style={{ background:`${C.violet}12`, border:`1px solid ${C.violet}30`, borderRadius:r, padding:"13px 15px", marginBottom:20, display:"flex", gap:10 }}>
              <span style={{ fontSize:18 }}>💬</span>
              <p style={{ color:C.textSub, fontSize:12, lineHeight:1.6, margin:0 }}>
                Décrivez votre problème en détail. Votre email de compte sera joint automatiquement pour qu'on puisse vous répondre.
              </p>
            </div>

            <div style={{ marginBottom:16 }}>
              <label style={{ display:"block", fontSize:12, color:C.textSub, fontWeight:600, marginBottom:8, textTransform:"uppercase", letterSpacing:0.8 }}>Sujet *</label>
              <div style={{ display:"flex", flexWrap:"wrap", gap:8 }}>
                {SUBJECTS.map(s=>(
                  <button key={s} onClick={()=>setSubject(s)} style={{ padding:"9px 14px", borderRadius:20, border:`2px solid ${subject===s?C.violet:C.border}`, background:subject===s?`${C.violet}20`:"transparent", color:subject===s?C.violet:C.textSub, fontWeight:subject===s?700:500, fontSize:12, cursor:"pointer", fontFamily:"inherit", transition:"all 0.2s" }}>
                    {s}
                  </button>
                ))}
              </div>
            </div>

            <div style={{ marginBottom:20 }}>
              <label style={{ display:"block", fontSize:12, color:C.textSub, fontWeight:600, marginBottom:8, textTransform:"uppercase", letterSpacing:0.8 }}>Votre message *</label>
              <textarea
                value={message} onChange={e=>setMessage(e.target.value)}
                placeholder="Décrivez votre problème ou question en détail : ce qui s'est passé, quand, sur quel écran…"
                style={{ width:"100%", padding:"14px", borderRadius:r, border:`1px solid ${C.border}`, fontSize:14, fontFamily:"inherit", resize:"none", height:140, boxSizing:"border-box", outline:"none", color:C.text, background:"#0D1B3E", lineHeight:1.6 }}
              />
              <div style={{ textAlign:"right", color:C.textMuted, fontSize:11, marginTop:4 }}>{message.length} caractères</div>
            </div>

            {error && <div style={{ background:"#F25E5E22", border:"1px solid #F25E5E55", borderRadius:r, padding:"10px 14px", marginBottom:14, color:"#F25E5E", fontSize:13 }}>{error}</div>}

            <Btn full onClick={handleSend} disabled={loading} style={{ fontSize:15, padding:"16px", background:C.violet, boxShadow:`0 8px 24px ${C.violet}44` }}>
              {loading ? "Envoi en cours…" : "📤 Envoyer ma demande"}
            </Btn>
          </>
        )}
      </div>
    </div>
  );
}

function DeleteAccountSection({ onLogout }) {
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState(null);

  const handleDelete = async () => {
    setDeleting(true); setDeleteError(null);
    try {
      const { data:{ session } } = await supabase.auth.getSession();
      const token = session?.access_token;
      if (!token) throw new Error("Session expirée");
      const r = await fetch("/api/support", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Authorization": `Bearer ${token}` },
        body: JSON.stringify({ action: "delete_account" }),
      });
      const data = await r.json();
      if (!r.ok) throw new Error(data.error || "Erreur suppression");
      await supabase.auth.signOut();
      onLogout?.();
    } catch(e) {
      setDeleteError(e.message);
      setDeleting(false);
    }
  };

  return (
    <div style={{ marginTop:24, borderTop:`1px solid ${C.border}`, paddingTop:20 }}>
      <div style={{ fontWeight:700, color:C.textSub, fontSize:12, marginBottom:10, textTransform:"uppercase", letterSpacing:1 }}>Zone de danger</div>
      {!confirmDelete ? (
        <button onClick={()=>setConfirmDelete(true)} style={{ width:"100%", padding:"13px", borderRadius:r, border:`1px solid ${C.danger}44`, background:"transparent", color:C.danger, fontWeight:600, fontSize:13, cursor:"pointer", fontFamily:"inherit" }}>
          🗑️ Supprimer mon compte (RGPD art. 17)
        </button>
      ) : (
        <div style={{ background:`${C.danger}12`, border:`1px solid ${C.danger}44`, borderRadius:14, padding:"14px 16px" }}>
          <div style={{ fontWeight:700, color:C.danger, fontSize:13, marginBottom:8 }}>⚠️ Cette action est irréversible</div>
          <div style={{ color:C.textSub, fontSize:12, lineHeight:1.6, marginBottom:14 }}>
            Vos données personnelles seront supprimées conformément au RGPD art. 17 (droit à l'effacement). L'historique des prestations sera anonymisé. Cette action ne peut pas être annulée.
          </div>
          {deleteError && <div style={{ color:C.danger, fontSize:12, marginBottom:10, fontWeight:600 }}>⚠️ {deleteError}</div>}
          <div style={{ display:"flex", gap:10 }}>
            <button onClick={()=>{ setConfirmDelete(false); setDeleteError(null); }} disabled={deleting} style={{ flex:1, padding:"11px", borderRadius:r, border:`1px solid ${C.border}`, background:"transparent", color:C.textSub, fontSize:13, cursor:"pointer", fontFamily:"inherit" }}>Annuler</button>
            <button onClick={handleDelete} disabled={deleting} style={{ flex:1, padding:"11px", borderRadius:r, border:"none", background:C.danger, color:"#fff", fontWeight:700, fontSize:13, cursor:deleting?"not-allowed":"pointer", fontFamily:"inherit" }}>{deleting?"Suppression...":"Confirmer la suppression"}</button>
          </div>
        </div>
      )}
    </div>
  );
}

export function SettingsScreen({ role, onNavigate, onBack, onLogout }) {
  const [userEmail, setUserEmail] = useState("");
  const [userName, setUserName]   = useState("");
  const [showPassModal, setShowPassModal] = useState(false);
  const [newPass, setNewPass]     = useState("");
  const [passMsg, setPassMsg]     = useState(null);
  const [passSaving, setPassSaving] = useState(false);
  const handleChangePassword = async () => {
    if (newPass.length < 8) { setPassMsg({ err: true, text: "8 caractères minimum" }); return; }
    setPassSaving(true); setPassMsg(null);
    const { error } = await supabase.auth.updateUser({ password: newPass });
    setPassSaving(false);
    if (error) { setPassMsg({ err: true, text: error.message }); }
    else { setPassMsg({ err: false, text: "Mot de passe modifié ✓" }); setNewPass(""); setTimeout(() => setShowPassModal(false), 1500); }
  };
  // L'état réel des notifications : la ligne affichait « Activées » en dur.
  const [notifEtat, setNotifEtat] = useState(etatNotifications);
  const [notifEnCours, setNotifEnCours] = useState(false);
  const activerNotif = async () => {
    setNotifEnCours(true);
    try { setNotifEtat(await activerNotifications()); }
    catch (e) { showToast(e.message, "error"); }
    setNotifEnCours(false);
  };
  // Notification de test : la seule façon de savoir si ce téléphone reçoit.
  const [notifTest, setNotifTest] = useState(null);
  const [notifTestEnCours, setNotifTestEnCours] = useState(false);
  const testerNotif = async () => {
    setNotifTestEnCours(true);
    setNotifTest("Départ dans 5 secondes : vous pouvez quitter l'application pour la voir arriver.");
    try {
      const m = messageTest(await envoyerNotificationTest());
      setNotifTest(m.texte);
      showToast(m.texte, m.ok ? "success" : "error");
    } catch (e) {
      setNotifTest(e.message);
      showToast(e.message, "error");
    }
    setNotifTestEnCours(false);
  };
  const [lightMode, setLightMode] = useState(themeClairEnregistre);
  const toggleTheme = (v) => { choisirTheme(v); setLightMode(v); };
  const [clientMeta, setClientMeta] = useState(null);
  const [editingProfile, setEditingProfile] = useState(false);
  const [cpAdresse, setCpAdresse]     = useState("");
  const [cpCodePostal, setCpCodePostal] = useState("");
  const [cpVille, setCpVille]         = useState("");
  const [cpVolume, setCpVolume]       = useState("");
  const [cpFrequence, setCpFrequence] = useState("");
  const [cpIban, setCpIban]           = useState("");
  const [cpRibEnregistre, setCpRibEnregistre] = useState("");
  const [cpSaving, setCpSaving]       = useState(false);
  const [savedCard, setSavedCard]     = useState(null); // { pmId, customerId, brand, last4 }
  const [addingCard, setAddingCard]   = useState(false);
  const [cardSaving, setCardSaving]   = useState(false);
  const [cardError, setCardError]     = useState(null);
  const cardMountRef                  = useRef(null);
  const stripeCardRef                 = useRef(null);
  const stripeRef                     = useRef(null);
  const [cpSaved, setCpSaved]         = useState(false);
  const [editingIdentite, setEditingIdentite] = useState(false);
  const [editPrenom, setEditPrenom]   = useState("");
  const [editNom, setEditNom]         = useState("");
  const [editTelephone, setEditTelephone] = useState("");
  const [identiteSaving, setIdentiteSaving] = useState(false);
  const [identiteSaved, setIdentiteSaved]   = useState(false);

  useEffect(()=>{
    supabase.auth.getUser().then(({ data })=>{
      const user = data?.user;
      if(!user) return;
      setUserEmail(user.email||"");
      const m = user.user_metadata || {};
      // L'adresse, sans condition de rôle : à un rechargement direct de /settings, le rôle
      // n'est pas encore connu, et ces champs restaient vides — le prochain enregistrement
      // effaçait alors la rue (23/12/2026). Ils ne s'affichent et ne s'enregistrent que
      // dans le bloc client.
      setCpAdresse(m.adresse||"");
      setCpCodePostal(m.code_postal||"");
      setCpVille(m.ville||"");
      if(role === "client") {
        setClientMeta(m);
        setCpVolume(m.volume_horaire||"");
        setCpFrequence(m.frequence_besoins||"");
        setCpIban(m.rib||"");
        setCpRibEnregistre(m.rib||"");
        if (m.stripe_pm_id) setSavedCard({ pmId: m.stripe_pm_id, customerId: m.stripe_customer_id, brand: m.card_brand||"card", last4: m.card_last4||"••••" });
      }
      // L'IBAN vit dans profiles.rib ; user_metadata n'est qu'un repli pour les
      // comptes qui l'y avaient enregistré avant le 24/09/2026.
      // L'adresse aussi : c'est profiles que lit la facture, et que remplit la carte
      // « Votre adresse de facturation ». Lue dans user_metadata seulement, une copie
      // manquée laissait ces champs vides, et le prochain enregistrement des réglages
      // effaçait l'adresse du profil (relecture du 22/12/2026).
      supabase.from("profiles").select("prenom,nom,rib,adresse,code_postal,ville").eq("id",user.id).single()
        .then(({ data:p, error })=>{
          if (error) { console.error("[réglages client] profil illisible :", error.message); return; }
          if(p){
            setUserName(`${p.prenom||""} ${p.nom||""}`.trim()); setEditPrenom(p.prenom||""); setEditNom(p.nom||"");
            if(p.rib){ setCpIban(p.rib); setCpRibEnregistre(p.rib); }
            // Sans condition de rôle : à un rechargement direct de /settings, l'écran
            // se monte avant que le rôle soit connu. Ces champs n'apparaissent et ne
            // s'enregistrent que dans le bloc client.
            // Champ par champ : un profil qui n'a qu'une ville ou un code postal ne doit
            // pas vider la rue lue dans user_metadata — l'enregistrement suivant
            // l'aurait effacée partout (relecture du 23/12/2026).
            if(p.adresse) setCpAdresse(p.adresse);
            if(p.code_postal) setCpCodePostal(p.code_postal);
            if(p.ville) setCpVille(p.ville);
          }
        });
      setEditTelephone(m.telephone||"");
    });
  },[]);

  const handleOpenCardForm = async () => {
    setAddingCard(true); setCardError(null);
    await new Promise(r => setTimeout(r, 100)); // laisser le DOM se mettre à jour
    const { loadStripe } = await import("@stripe/stripe-js");
    const pk = import.meta.env.VITE_STRIPE_PUBLIC_KEY;
    if (!pk || !cardMountRef.current) return;
    const stripe = await loadStripe(pk);
    stripeRef.current = stripe;
    const elements = stripe.elements();
    const cardEl = elements.create("card", {
      hidePostalCode: true,
      style: { base: { color:"#e2e8f0", fontFamily:"inherit", fontSize:"15px", "::placeholder":{ color:"#64748b" } }, invalid: { color:"#f87171" } },
    });
    stripeCardRef.current = cardEl;
    cardEl.mount(cardMountRef.current);
  };

  const handleSaveCard = async () => {
    if (!stripeRef.current || !stripeCardRef.current) return;
    setCardSaving(true); setCardError(null);
    try {
      const { data: sd } = await supabase.auth.getSession();
      const token = sd?.session?.access_token;
      const r = await fetch("/api/stripe-intent", {
        method: "POST",
        headers: { "Content-Type":"application/json", ...(token?{"Authorization":`Bearer ${token}`}:{}) },
        body: JSON.stringify({ action:"setup_card", customerId: savedCard?.customerId||null }),
      });
      const { clientSecret, customerId, error: apiErr } = await r.json();
      if (apiErr) { setCardError(apiErr); setCardSaving(false); return; }
      const { setupIntent, error: stripeErr } = await stripeRef.current.confirmCardSetup(clientSecret, {
        payment_method: { card: stripeCardRef.current },
      });
      if (stripeErr) { setCardError(stripeErr.message); setCardSaving(false); return; }
      const pmId = setupIntent.payment_method;
      // Récupérer last4 + brand
      const pr = await fetch("/api/stripe-intent", {
        method: "POST",
        headers: { "Content-Type":"application/json", ...(token?{"Authorization":`Bearer ${token}`}:{}) },
        body: JSON.stringify({ action:"get_pm", pmId }),
      });
      const { brand="card", last4="••••" } = await pr.json();
      await supabase.auth.updateUser({ data: { stripe_pm_id: pmId, stripe_customer_id: customerId, card_brand: brand, card_last4: last4 } });
      setSavedCard({ pmId, customerId, brand, last4 });
      stripeCardRef.current.destroy(); stripeCardRef.current = null;
      setAddingCard(false);
    } catch(e) {
      // La cause était perdue : l'utilisateur voyait « Erreur lors de
      // l'enregistrement » sans qu'aucune trace ne permette de diagnostiquer.
      console.error("[carte] enregistrement échoué :", e.message);
      setCardError("Erreur lors de l'enregistrement");
    }
    setCardSaving(false);
  };

  const handleRemoveCard = async () => {
    // La carte est d'abord détachée chez Stripe : n'effacer que l'affichage
    // laissait la donnée bancaire conservée alors que l'utilisateur la croyait
    // supprimée. Si le détachement échoue, on n'efface rien et on le dit —
    // afficher « supprimée » sur une carte toujours enregistrée serait un
    // mensonge sur une donnée personnelle.
    const pmId = savedCard?.pmId;
    if (pmId) {
      try {
        const { data: sd } = await supabase.auth.getSession();
        const r = await fetch("/api/stripe-intent", {
          method: "POST",
          headers: { "Content-Type": "application/json", "Authorization": `Bearer ${sd?.session?.access_token || ""}` },
          body: JSON.stringify({ action: "detach_pm", pmId }),
        });
        if (!r.ok) {
          const j = await r.json().catch(() => ({}));
          showToast(j.error || "La carte n'a pas pu être supprimée. Réessayez.");
          return;
        }
      } catch (e) {
        console.error("[carte] détachement impossible :", e.message);
        showToast("Suppression impossible — vérifiez votre connexion.");
        return;
      }
    }
    await supabase.auth.updateUser({ data: { stripe_pm_id: null, stripe_customer_id: null, card_brand: null, card_last4: null } });
    setSavedCard(null);
  };

  // L'IBAN s'enregistre dans profiles.rib, jamais dans user_metadata : ce
  // dernier voyage dans chaque jeton (CLAUDE.md §1.1). Cet écran l'y écrivait,
  // et ignorait en outre tout échec d'enregistrement (règle 1.2).
  const handleSaveClientProfile = async () => {
    const ibanPropre = (cpIban || "").replace(/\s/g, "").toUpperCase();
    if (ibanPropre && checkIban(ibanPropre) !== true) {
      showToast("IBAN incorrect : vérifiez les chiffres (la clé de contrôle ne correspond pas).", "error");
      return;
    }
    setCpSaving(true);
    const { data:ud } = await supabase.auth.getUser();
    const uid = ud?.user?.id;
    const { data:lignes, error:errProfil } = uid
      ? await supabase.from("profiles").update({ rib: ibanPropre || null, adresse: cpAdresse || null, code_postal: cpCodePostal || null, ville: cpVille || null }).eq("id", uid).select("id")
      : { data:null, error:new Error("session expirée") };
    const { error:errMeta } = await supabase.auth.updateUser({ data: {
      adresse: cpAdresse, code_postal: cpCodePostal, ville: cpVille,
      volume_horaire: cpVolume, frequence_besoins: cpFrequence,
      // Retire du jeton l'IBAN qu'y avaient laissé les versions précédentes.
      rib: null,
    }});
    if (errProfil || !lignes?.length || errMeta) {
      console.error("[profil client] enregistrement incomplet :", errProfil?.message || errMeta?.message || "aucune ligne écrite");
      setCpSaving(false);
      showToast("Votre profil n'a pas pu être enregistré. Réessayez.", "error");
      return;
    }
    setCpRibEnregistre(ibanPropre);
    setCpSaving(false); setCpSaved(true);
    setTimeout(()=>{ setCpSaved(false); setEditingProfile(false); }, 1200);
  };

  const handleSaveIdentite = async () => {
    setIdentiteSaving(true);
    const { data } = await supabase.auth.getUser();
    const uid = data?.user?.id;
    if(uid) {
      await Promise.all([
        supabase.from("profiles").update({ prenom:editPrenom, nom:editNom }).eq("id",uid),
        supabase.auth.updateUser({ data:{ prenom:editPrenom, nom:editNom, telephone:editTelephone } }),
      ]);
      setUserName(`${editPrenom} ${editNom}`.trim());
    }
    setIdentiteSaving(false); setIdentiteSaved(true);
    setTimeout(()=>{ setIdentiteSaved(false); setEditingIdentite(false); }, 1200);
  };

  const sections = [
    {
      title:"Mon compte",
      items:[
        { icon:"👤", label:"Nom", value:userName||"—" },
        { icon:"✉️", label:"Email", value:userEmail||"—" },
        { icon:"🔑", label:"Changer le mot de passe", action:()=>{ setNewPass(""); setPassMsg(null); setShowPassModal(true); }, chevron:true },
      ]
    },
    {
      title:"Application",
      items:[
        { icon:"🔔", label:"Notifications", value:notifEnCours ? "Activation…" : LIBELLE_NOTIFICATIONS[notifEtat],
          action: notifEtat === "a_activer" && !notifEnCours ? activerNotif : undefined, chevron: notifEtat === "a_activer" },
        ...(notifEtat === "actives" ? [{ icon:"📨", label:"Notification de test",
          value: notifTest || "Vérifier que ce téléphone les reçoit",
          action: notifTestEnCours ? undefined : testerNotif, chevron: !notifTestEnCours }] : []),
        { icon:"🌍", label:"Langue", value:"Français" },
        { icon:"📄", label:"CGU & Politique de confidentialité", action:()=>onNavigate("legal","cgu"), chevron:true },
        { icon:"⚖️", label:"Mentions légales", action:()=>onNavigate("mentions_legales"), chevron:true },
      ]
    },
    {
      title:"Aide",
      items:[
        { icon:"🎧", label:"Contacter le support", action:()=>onNavigate("contact_support"), chevron:true, highlight:true },
        { icon:"📖", label:"FAQ", action:()=>onNavigate("faq"), chevron:true },
      ]
    },
  ];

  return (
    <div style={{ minHeight:"100%", background:C.bg, paddingBottom:100 }}>
      <div style={{ background:`linear-gradient(135deg,#0A1628,#162547)`, padding:"52px 22px 24px", borderBottom:`1px solid ${C.border}` }}>
        <button onClick={onBack} style={{ background:"transparent", border:"none", color:C.textSub, cursor:"pointer", fontSize:13, marginBottom:14, fontFamily:"inherit" }}>← Retour</button>
        <h2 style={{ color:C.text, fontSize:22, fontWeight:800, margin:0, fontFamily:font.display }}>⚙️ Réglages</h2>
      </div>

      <div style={{ padding:"20px 18px" }}>
        {/* Avatar */}
        <div style={{ display:"flex", alignItems:"center", gap:14, background:"#0D1B3E", borderRadius:r, padding:"16px", marginBottom:20, border:`1px solid ${C.border}` }}>
          <div style={{ width:52, height:52, borderRadius:"50%", background:`${C.violet}30`, display:"flex", alignItems:"center", justifyContent:"center", fontSize:24 }}>
            {role==="prestataire"?"👷":"🏢"}
          </div>
          <div>
            <div style={{ fontWeight:700, color:C.text, fontSize:16 }}>{userName||"Mon compte"}</div>
            <div style={{ color:C.textSub, fontSize:12, marginTop:2 }}>{userEmail}</div>
            <div style={{ color:C.violet, fontSize:11, fontWeight:600, marginTop:4 }}>{role==="prestataire"?"Prestataire":"Client"} ALANE</div>
          </div>
        </div>

        {/* Profil client éditable */}
        {/* Édition identité */}
        <div style={{ background:"#0D1B3E", border:`1px solid ${C.border}`, borderRadius:r, padding:"16px", marginBottom:20 }}>
          <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center", marginBottom:12 }}>
            <div style={{ fontWeight:700, color:C.text, fontSize:14 }}>Mes informations</div>
            <button onClick={()=>setEditingIdentite(!editingIdentite)} style={{ background:`${C.violet}20`, border:`1px solid ${C.violet}44`, borderRadius:8, padding:"5px 12px", color:C.violet, fontSize:11, fontWeight:700, cursor:"pointer", fontFamily:"inherit" }}>{editingIdentite?"Annuler":"✏️ Modifier"}</button>
          </div>
          {!editingIdentite ? (
            <div style={{ display:"flex", flexDirection:"column", gap:8 }}>
              <div style={{ display:"flex", gap:8, alignItems:"center" }}><span style={{ fontSize:14 }}>👤</span><span style={{ color:C.textSub, fontSize:13 }}>{userName||"—"}</span></div>
              <div style={{ display:"flex", gap:8, alignItems:"center" }}><span style={{ fontSize:14 }}>✉️</span><span style={{ color:C.textSub, fontSize:13 }}>{userEmail||"—"}</span></div>
              {editTelephone && <div style={{ display:"flex", gap:8, alignItems:"center" }}><span style={{ fontSize:14 }}>📱</span><span style={{ color:C.textSub, fontSize:13 }}>{editTelephone}</span></div>}
            </div>
          ) : (
            <div>
              <div style={{ display:"flex", gap:10 }}>
                <div style={{ flex:1 }}><Input label="Prénom" placeholder="Prénom" icon="👤" value={editPrenom} onChange={e=>setEditPrenom(e.target.value)} /></div>
                <div style={{ flex:1 }}><Input label="Nom" placeholder="Nom" value={editNom} onChange={e=>setEditNom(e.target.value)} /></div>
              </div>
              <Input label="Téléphone" placeholder="06 12 34 56 78" icon="📱" value={editTelephone} onChange={e=>setEditTelephone(formatPhone(e.target.value))} />
              <Btn full onClick={handleSaveIdentite} disabled={identiteSaving} style={{ background:C.violet, padding:"13px" }}>
                {identiteSaving?"Enregistrement…":identiteSaved?"✅ Sauvegardé !":"Enregistrer"}
              </Btn>
            </div>
          )}
        </div>

        {role === "client" && (<>
          <div style={{ background:"#0D1B3E", border:`1px solid ${C.border}`, borderRadius:r, padding:"16px", marginBottom:20 }}>
            <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center", marginBottom:12 }}>
              <div style={{ fontWeight:700, color:C.text, fontSize:14 }}>Mon profil client</div>
              <button onClick={()=>setEditingProfile(!editingProfile)} style={{ background:`${C.violet}20`, border:`1px solid ${C.violet}44`, borderRadius:8, padding:"5px 12px", color:C.violet, fontSize:11, fontWeight:700, cursor:"pointer", fontFamily:"inherit" }}>{editingProfile?"Annuler":"✏️ Modifier"}</button>
            </div>
            {!editingProfile ? (
              <div style={{ display:"flex", flexDirection:"column", gap:8 }}>
                {clientMeta?.adresse && <div style={{ display:"flex", gap:8, alignItems:"center" }}><span style={{ fontSize:14 }}>📍</span><span style={{ color:C.textSub, fontSize:13 }}>{clientMeta.adresse}, {clientMeta.code_postal} {clientMeta.ville}</span></div>}
                {clientMeta?.frequence_besoins && <div style={{ display:"flex", gap:8, alignItems:"center" }}><span style={{ fontSize:14 }}>🔄</span><span style={{ color:C.textSub, fontSize:13, textTransform:"capitalize" }}>{clientMeta.frequence_besoins}</span></div>}
                {clientMeta?.volume_horaire && <div style={{ display:"flex", gap:8, alignItems:"center" }}><span style={{ fontSize:14 }}>⏱️</span><span style={{ color:C.textSub, fontSize:13 }}>{clientMeta.volume_horaire} / semaine</span></div>}
                {clientMeta?.secteurs_besoins?.length > 0 && <div style={{ display:"flex", gap:6, flexWrap:"wrap", marginTop:4 }}>{clientMeta.secteurs_besoins.map(sid=>{ const s=SECTORS.find(x=>x.id===sid); return s?<span key={sid} style={{ background:`${s.color}20`, border:`1px solid ${s.color}44`, borderRadius:6, padding:"2px 8px", color:s.color, fontSize:11, fontWeight:600 }}>{s.icon} {s.label}</span>:null; })}</div>}
                {cpRibEnregistre && <div style={{ display:"flex", gap:8, alignItems:"center" }}><span style={{ fontSize:14 }}>🏦</span><span style={{ color:C.textSub, fontSize:13 }}>{cpRibEnregistre.slice(0,8)}••••••••••••••</span></div>}
                {!clientMeta?.adresse && !clientMeta?.frequence_besoins && !cpRibEnregistre && <div style={{ color:C.textSub, fontSize:12 }}>Aucune information de profil renseignée.</div>}
              </div>
            ) : (
              <div>
                <Input label="Adresse" placeholder="12 rue de la Paix" icon="📍" value={cpAdresse} onChange={e=>setCpAdresse(e.target.value)} />
                <div style={{ display:"flex", gap:10 }}>
                  <div style={{ flex:1 }}><Input label="Code postal" placeholder="75001" value={cpCodePostal} onChange={e=>setCpCodePostal(e.target.value)} /></div>
                  <div style={{ flex:2 }}><Input label="Ville" placeholder="Paris" value={cpVille} onChange={e=>setCpVille(e.target.value)} /></div>
                </div>
                <IbanInput label="IBAN (pour remboursements)" placeholder="FR76 XXXX XXXX XXXX XXXX XXXX XXX" value={cpIban} onChange={e=>setCpIban(e.target.value.toUpperCase())} />
                <label style={{ display:"block", fontSize:11, color:C.textSub, fontWeight:600, marginBottom:8, textTransform:"uppercase", letterSpacing:0.8 }}>Fréquence des besoins</label>
                <div style={{ display:"flex", gap:8, marginBottom:14 }}>
                  {[{id:"ponctuel",label:"⏱ Ponctuel"},{id:"regulier",label:"📅 Régulier"},{id:"les-deux",label:"🔄 Les deux"}].map(f=>(
                    <button key={f.id} onClick={()=>setCpFrequence(f.id)} style={{ flex:1, padding:"9px 6px", borderRadius:r, border:`2px solid ${cpFrequence===f.id?C.violet:C.border}`, background:cpFrequence===f.id?`${C.violet}20`:"transparent", color:cpFrequence===f.id?C.violet:C.textSub, fontSize:11, fontWeight:cpFrequence===f.id?700:400, cursor:"pointer", fontFamily:"inherit" }}>{f.label}</button>
                  ))}
                </div>
                <label style={{ display:"block", fontSize:11, color:C.textSub, fontWeight:600, marginBottom:8, textTransform:"uppercase", letterSpacing:0.8 }}>Volume horaire estimé</label>
                <div style={{ display:"grid", gridTemplateColumns:"1fr 1fr", gap:8, marginBottom:14 }}>
                  {[{id:"<8h",l:"< 8h"},{id:"8-20h",l:"8–20h"},{id:"20-40h",l:"20–40h"},{id:">40h",l:"> 40h"}].map(v=>(
                    <button key={v.id} onClick={()=>setCpVolume(v.id)} style={{ padding:"9px", borderRadius:r, border:`2px solid ${cpVolume===v.id?C.violet:C.border}`, background:cpVolume===v.id?`${C.violet}20`:"transparent", color:cpVolume===v.id?C.violet:C.textSub, fontSize:12, fontWeight:cpVolume===v.id?700:400, cursor:"pointer", fontFamily:"inherit" }}>{v.l}</button>
                  ))}
                </div>
                <Btn full onClick={handleSaveClientProfile} disabled={cpSaving} style={{ background:C.violet, padding:"13px" }}>
                  {cpSaving?"Enregistrement…":cpSaved?"✅ Sauvegardé !":"Enregistrer"}
                </Btn>
              </div>
            )}
          </div>

        {/* Carte bancaire enregistrée */}
          <div style={{ background:"#0D1B3E", border:`1px solid ${C.border}`, borderRadius:r, padding:"16px", marginBottom:20 }}>
            <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center", marginBottom: addingCard||savedCard ? 12 : 0 }}>
              <div>
                <div style={{ fontWeight:700, color:C.text, fontSize:14 }}>💳 Ma carte bancaire</div>
                {savedCard && !addingCard && <div style={{ color:C.textSub, fontSize:12, marginTop:3, textTransform:"capitalize" }}>{savedCard.brand} ••••{savedCard.last4}</div>}
                {!savedCard && !addingCard && <div style={{ color:C.textSub, fontSize:12, marginTop:3 }}>Aucune carte enregistrée</div>}
              </div>
              <div style={{ display:"flex", gap:8 }}>
                {savedCard && !addingCard && <button onClick={handleRemoveCard} style={{ background:"transparent", border:`1px solid ${C.border}`, borderRadius:8, padding:"5px 10px", color:C.textSub, fontSize:11, cursor:"pointer", fontFamily:"inherit" }}>Supprimer</button>}
                {!addingCard && <button onClick={handleOpenCardForm} style={{ background:`${C.violet}20`, border:`1px solid ${C.violet}44`, borderRadius:8, padding:"5px 12px", color:C.violet, fontSize:11, fontWeight:700, cursor:"pointer", fontFamily:"inherit" }}>{savedCard?"✏️ Changer":"+ Ajouter"}</button>}
                {addingCard && <button onClick={()=>{ stripeCardRef.current?.destroy(); stripeCardRef.current=null; setAddingCard(false); setCardError(null); }} style={{ background:"transparent", border:`1px solid ${C.border}`, borderRadius:8, padding:"5px 10px", color:C.textSub, fontSize:11, cursor:"pointer", fontFamily:"inherit" }}>Annuler</button>}
              </div>
            </div>
            {addingCard && (
              <div>
                <div style={{ borderRadius:11, border:`1px solid ${C.border}`, background:"#162547", overflow:"hidden", marginBottom:10 }}>
                  <div ref={cardMountRef} style={{ padding:"14px", minHeight:50 }} />
                </div>
                {cardError && <div style={{ color:"#f87171", fontSize:12, marginBottom:8 }}>⚠️ {cardError}</div>}
                <Btn full onClick={handleSaveCard} disabled={cardSaving} style={{ background:C.violet, padding:"13px" }}>
                  {cardSaving?"Enregistrement…":"🔒 Enregistrer la carte"}
                </Btn>
              </div>
            )}
          </div>
        </>)}

        {sections.map(section=>(
          <div key={section.title} style={{ marginBottom:20 }}>
            <div style={{ fontSize:11, color:C.textMuted, fontWeight:700, letterSpacing:1, textTransform:"uppercase", marginBottom:8, paddingLeft:4 }}>{section.title}</div>
            <div style={{ background:"#0D1B3E", borderRadius:r, border:`1px solid ${C.border}`, overflow:"hidden" }}>
              {section.items.map((item, i)=>(
                <div key={item.label} onClick={item.action} style={{ display:"flex", alignItems:"center", gap:12, padding:"14px 16px", borderBottom:i<section.items.length-1?`1px solid ${C.border}`:"none", cursor:item.action?"pointer":"default", background:item.highlight?`${C.violet}08`:"transparent" }}>
                  <div style={{ width:32, height:32, borderRadius:10, background:item.highlight?`${C.violet}20`:`${C.border}`, display:"flex", alignItems:"center", justifyContent:"center", fontSize:16, flexShrink:0 }}>{item.icon}</div>
                  <div style={{ flex:1 }}>
                    <div style={{ fontWeight:600, color:item.highlight?C.violet:C.text, fontSize:14 }}>{item.label}</div>
                    {item.value && <div style={{ color:C.textSub, fontSize:12, marginTop:1 }}>{item.value}</div>}
                  </div>
                  {item.chevron && <span style={{ color:C.textMuted, fontSize:16 }}>›</span>}
                </div>
              ))}
            </div>
          </div>
        ))}

        {role === "client" && clientMeta?.type_compte === "entreprise" && (
          <div style={{ marginBottom:20 }}>
            <div style={{ fontSize:11, color:C.textMuted, fontWeight:700, letterSpacing:1, textTransform:"uppercase", marginBottom:8, paddingLeft:4 }}>Compte professionnel</div>
            <div style={{ background:"#0D1B3E", borderRadius:r, border:`1px solid ${C.border}`, overflow:"hidden" }}>
              <div onClick={()=>onNavigate("client_pro_docs")} style={{ display:"flex", alignItems:"center", gap:12, padding:"14px 16px", cursor:"pointer" }}>
                <div style={{ width:32, height:32, borderRadius:10, background:`${C.violet}20`, display:"flex", alignItems:"center", justifyContent:"center", fontSize:16, flexShrink:0 }}>📂</div>
                <div style={{ flex:1 }}>
                  <div style={{ fontWeight:600, color:C.violet, fontSize:14 }}>Documents entreprise</div>
                  <div style={{ color:C.textSub, fontSize:12, marginTop:1 }}>KBIS, RIB, CNI gérant, Attestation TVA</div>
                </div>
                <span style={{ color:C.textMuted, fontSize:16 }}>›</span>
              </div>
            </div>
          </div>
        )}

        {/* Thème */}
        <div style={{ background:"#0D1B3E", border:`1px solid ${C.border}`, borderRadius:r, padding:"14px 16px", marginBottom:14 }}>
          <div style={{ display:"flex", alignItems:"center", justifyContent:"space-between" }}>
            <div style={{ display:"flex", alignItems:"center", gap:10 }}>
              <span style={{ fontSize:18 }}>{lightMode?"☀️":"🌙"}</span>
              <div>
                <div style={{ fontWeight:600, color:C.text, fontSize:14 }}>Thème {lightMode?"clair":"sombre"}</div>
                <div style={{ color:C.textSub, fontSize:12 }}>Modifier l'apparence de l'application</div>
              </div>
            </div>
            <div onClick={()=>toggleTheme(!lightMode)} style={{ width:44, height:24, borderRadius:12, background:lightMode?C.violet:"rgba(255,255,255,0.15)", position:"relative", cursor:"pointer", transition:"background 0.2s", flexShrink:0 }}>
              <div style={{ position:"absolute", top:3, left:lightMode?22:3, width:18, height:18, borderRadius:"50%", background:"#fff", transition:"left 0.2s", boxShadow:"0 1px 4px rgba(0,0,0,0.3)" }} />
            </div>
          </div>
        </div>

        {/* Déconnexion */}
        <button onClick={onLogout} style={{ width:"100%", padding:"15px", borderRadius:r, border:`1px solid #F25E5E44`, background:"#F25E5E12", color:"#F25E5E", fontWeight:700, fontSize:15, cursor:"pointer", fontFamily:"inherit", marginTop:8 }}>
          🚪 Se déconnecter
        </button>

        {/* Suppression RGPD */}
        <DeleteAccountSection onLogout={onLogout} />

        <p style={{ textAlign:"center", color:C.textMuted, fontSize:11, marginTop:20, lineHeight:1.8 }}>
          ALANE v1.0 · Tous droits réservés<br/>
          <a href="/cgps.html" target="_blank" rel="noopener noreferrer" style={{ color:C.violet, textDecoration:"underline" }}>Conditions Générales (CGPS)</a>
        </p>
      </div>

      {/* Modal changement de mot de passe */}
      {showPassModal && (
        <div style={{ position:"fixed", overflowY:"auto", inset:0, background:"rgba(0,0,0,0.7)", display:"flex", alignItems:"safe center", justifyContent:"safe center", zIndex:1000, padding:20 }}>
          <div style={{ background:"#0D1B3E", borderRadius:16, padding:24, width:"100%", maxWidth:400, border:"1px solid rgba(255,255,255,0.12)" }}>
            <h3 style={{ color:C.text, fontSize:16, fontWeight:800, margin:"0 0 16px" }}>🔑 Changer le mot de passe</h3>
            <Input label="Nouveau mot de passe" type="password" placeholder="8 caractères minimum" value={newPass} onChange={e=>setNewPass(e.target.value)} />
            {passMsg && <div style={{ fontSize:12, color:passMsg.err?C.danger:C.success, fontWeight:600, marginBottom:10 }}>{passMsg.text}</div>}
            <div style={{ display:"flex", gap:10, marginTop:4 }}>
              <button onClick={()=>setShowPassModal(false)} style={{ flex:1, padding:"11px", borderRadius:10, border:"1px solid rgba(255,255,255,0.15)", background:"transparent", color:"rgba(255,255,255,0.6)", fontWeight:700, fontSize:13, cursor:"pointer", fontFamily:"inherit" }}>Annuler</button>
              <button onClick={handleChangePassword} disabled={passSaving} style={{ flex:2, padding:"11px", borderRadius:10, border:"none", background:C.violet, color:"#fff", fontWeight:700, fontSize:13, cursor:"pointer", fontFamily:"inherit", opacity:passSaving?0.6:1 }}>{passSaving?"…":"Modifier"}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export function ResetPasswordScreen({ onDone, resetToken }) {
  const [password, setPassword] = useState("");
  const [confirm, setConfirm]   = useState("");
  const [loading, setLoading]   = useState(false);
  const [error, setError]       = useState("");
  const [done, setDone]         = useState(false);

  useEffect(() => {
    // Nettoyer l'URL pour éviter de recharger l'écran après refresh
    try { window.history.replaceState(null, "", window.location.pathname); } catch {}
  }, []);

  const handleReset = async () => {
    if(!password || password.length < 8){ setError("Minimum 8 caractères"); return; }
    if(password !== confirm){ setError("Les mots de passe ne correspondent pas"); return; }
    setLoading(true); setError("");

    if(resetToken) {
      // Flux custom : token signé HMAC, pas besoin d'être connecté
      try {
        const r = await fetch("/api/reset-password", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ resetToken, newPassword: password }),
        });
        const j = await r.json().catch(() => ({}));
        setLoading(false);
        if(!r.ok){ setError(j.error || "Erreur lors de la réinitialisation"); return; }
        setDone(true);
        setTimeout(()=>onDone(), 2000);
      } catch(e) {
        setLoading(false);
        setError("Erreur réseau, réessayez");
      }
    } else {
      // Flux Supabase implicit (PASSWORD_RECOVERY event)
      const { error:err } = await supabase.auth.updateUser({ password });
      setLoading(false);
      if(err){ setError(err.message); return; }
      setDone(true);
      setTimeout(()=>onDone(), 2000);
    }
  };

  return (
    <div style={{ minHeight:"100%", background:`linear-gradient(160deg,#050E20,#0A1628)`, display:"flex", flexDirection:"column", alignItems:"center", justifyContent:"center", padding:32 }}>
      {done ? (
        <div style={{ textAlign:"center" }}>
          <div style={{ fontSize:48, marginBottom:16 }}>✅</div>
          <div style={{ fontWeight:800, color:C.text, fontSize:20, marginBottom:8 }}>Mot de passe mis à jour !</div>
          <div style={{ color:C.textSub, fontSize:14 }}>Redirection en cours…</div>
        </div>
      ) : (
        <div style={{ width:"100%", maxWidth:380 }}>
          <div style={{ textAlign:"center", marginBottom:32 }}>
            <div style={{ fontSize:40, marginBottom:12 }}>🔑</div>
            <h2 style={{ color:C.text, fontSize:22, fontWeight:800, margin:"0 0 8px", fontFamily:font.display }}>Nouveau mot de passe</h2>
            <p style={{ color:C.textSub, fontSize:14, margin:0 }}>Choisissez un mot de passe sécurisé</p>
          </div>
          <Input label="Nouveau mot de passe" type="password" placeholder="••••••••" icon="🔒" value={password} onChange={e=>setPassword(e.target.value)} />
          <Input label="Confirmer le mot de passe" type="password" placeholder="••••••••" icon="🔒" value={confirm} onChange={e=>setConfirm(e.target.value)} />
          {error && <div style={{ background:"#F25E5E22", border:"1px solid #F25E5E55", borderRadius:r, padding:"10px 14px", marginBottom:14, color:"#F25E5E", fontSize:13 }}>{error}</div>}
          <Btn full onClick={handleReset} disabled={loading} style={{ fontSize:15, padding:"16px", background:C.violet, boxShadow:`0 8px 24px ${C.violet}44` }}>
            {loading ? "Mise à jour…" : "Confirmer →"}
          </Btn>
        </div>
      )}
    </div>
  );
}


// Adresse de facturation proposée après la première réservation (demande
// d'Alexandre du 21/12/2026) : le client ne donne plus d'adresse à l'inscription,
// et sa facture doit en porter une complète. Voir src/lib/adresse-facturation.js.
function PropositionAdresseFacturation() {
  const [proposition, setProposition] = useState(null);
  const [champs, setChamps] = useState({ adresse:"", codePostal:"", ville:"" });
  const [enCours, setEnCours] = useState(false);
  const [masquee, setMasquee] = useState(() => {
    try { return sessionStorage.getItem("alane_adresse_facturation_plus_tard") === "1"; } catch { return false; /* sans stockage : la carte reste proposée */ }
  });

  useEffect(() => {
    if (masquee) return;
    let mounted = true;
    (async () => {
      const { data:ud } = await supabase.auth.getUser();
      const uid = ud?.user?.id;
      if (!uid) return;
      const [{ data:profil, error:errP }, { data:missions, error:errM }] = await Promise.all([
        supabase.from("profiles").select("adresse,code_postal,ville").eq("id", uid).single(),
        supabase.from("missions").select("adresse,ville,tiers_declaration,stripe_payment_intent,created_at")
          .eq("client_id", uid).order("created_at", { ascending:false }).limit(20),
      ]);
      if (errP || errM) {
        console.error("[adresse de facturation] lecture impossible :", errP?.message || errM?.message);
        return;
      }
      const p = adresseAProposer(profil, missions);
      if (!mounted || !p) return;
      setProposition(p); setChamps(p);
    })();
    return () => { mounted = false; };
  }, [masquee]);

  if (masquee || !proposition) return null;

  const plusTard = () => {
    try { sessionStorage.setItem("alane_adresse_facturation_plus_tard", "1"); } catch { /* sans stockage : masquée pour cet affichage seulement */ }
    setMasquee(true);
  };
  const enregistrer = async () => {
    if (!adresseComplete(champs)) { showToast("Indiquez la rue, un code postal à 5 chiffres et la ville.", "error"); return; }
    setEnCours(true);
    const { data:ud } = await supabase.auth.getUser();
    const uid = ud?.user?.id;
    const valeurs = { adresse: champs.adresse.trim(), code_postal: champs.codePostal.trim(), ville: champs.ville.trim() };
    const { data:lignes, error } = uid
      ? await supabase.from("profiles").update(valeurs).eq("id", uid).select("id")
      : { data:null, error:new Error("session expirée") };
    if (error || !lignes?.length) {
      console.error("[adresse de facturation] enregistrement refusé :", error?.message || "aucune ligne écrite");
      setEnCours(false);
      showToast("Votre adresse n'a pas pu être enregistrée. Réessayez.", "error");
      return;
    }
    // Copie courte dans le jeton : l'écran de réservation y lit l'adresse à pré-remplir.
    const { error:errMeta } = await supabase.auth.updateUser({ data: valeurs });
    if (errMeta) console.error("[adresse de facturation] copie dans le compte non faite :", errMeta.message);
    setEnCours(false);
    showToast("Adresse de facturation enregistrée.", "success");
    setMasquee(true);
  };

  return (
    <div style={{ margin:"0 22px 16px", position:"relative", zIndex:2, background:"rgba(255,255,255,0.04)", border:`1px solid ${C.violet}55`, borderRadius:16, padding:"16px" }}>
      <div style={{ color:C.text, fontWeight:700, fontSize:14, marginBottom:4 }}>🧾 Votre adresse de facturation</div>
      <div style={{ color:C.textSub, fontSize:12, lineHeight:1.5, marginBottom:12 }}>
        Elle figurera sur vos factures. Nous l'avons pré-remplie avec l'adresse de votre réservation : vérifiez-la et complétez-la.
      </div>
      <Input label="Adresse" placeholder="12 rue de la Paix" value={champs.adresse} onChange={e=>setChamps({ ...champs, adresse:e.target.value })} />
      <div style={{ display:"flex", gap:10 }}>
        <div style={{ flex:"0 0 110px" }}><Input label="Code postal" placeholder="75001" inputMode="numeric" value={champs.codePostal} onChange={e=>setChamps({ ...champs, codePostal:e.target.value })} /></div>
        <div style={{ flex:1 }}><Input label="Ville" placeholder="Paris" value={champs.ville} onChange={e=>setChamps({ ...champs, ville:e.target.value })} /></div>
      </div>
      <div style={{ display:"flex", gap:10, marginTop:4 }}>
        <button onClick={plusTard} style={{ flex:1, padding:"11px", borderRadius:12, border:`1px solid ${C.border}`, background:"transparent", color:C.textSub, fontSize:13, fontWeight:600, cursor:"pointer", fontFamily:"inherit" }}>Plus tard</button>
        <div style={{ flex:1 }}><Btn full disabled={enCours} onClick={enregistrer}>{enCours ? "Enregistrement…" : "Enregistrer"}</Btn></div>
      </div>
    </div>
  );
}

export function HomeScreen({ onNavigate, notifCount=0 }) {
  const [urgentMode, setUrgentMode] = useState(false);
  const [showPwaBanner, setShowPwaBanner] = useState(false);
  const [missionsToValidate, setMissionsToValidate] = useState([]);
  const [missionsInProgress, setMissionsInProgress] = useState([]);
  const [inProgressTick, setInProgressTick] = useState(Date.now());
  const [inProgressDismissed, setInProgressDismissed] = useState(false);
  const [prochaine, setProchaine] = useState(null);
  useEffect(() => {
    const isIOS = /iPhone|iPad|iPod/i.test(navigator.userAgent);
    const isStandalone = window.matchMedia("(display-mode: standalone)").matches || window.navigator.standalone;
    let dismissed; try { dismissed = localStorage.getItem("alane_pwa_banner"); } catch(e) {}
    if (isIOS && !isStandalone && !dismissed) setShowPwaBanner(true);
  }, []);
  const [userName, setUserName] = useState("");
  const [walletMissions, setWalletMissions] = useState(0);
  const [walletBalance,  setWalletBalance]  = useState(0);
  const [liveStats, setLiveStats] = useState({ openMissions: null, completedMonth: null });
  const [notifAsked, setNotifAsked] = useState(false);
  const { isDesktop } = useResponsive();
  const { providers, loading: providersLoading } = useProviders();
  const sectorStatus = useSectorStatus();
  const [launchPhaseHome, setLaunchPhaseHome] = useState(false);
  // Les places de l'offre, comptées comme la règle serveur les compte : à
  // l'ouverture de l'accès aux prestations, pas au nombre d'approuvés.
  const [placesHome, setPlacesHome] = useState(null);
  useEffect(() => {
    // Une seule question, une seule réponse : le serveur dit si l'offre est
    // annonçable — réglage ouvert ET places restantes.
    fetchOffreLancement().then(o => { setLaunchPhaseHome(o.ouverte); setPlacesHome(o.restantes); });
  }, []);
  const tier = getCashbackTier(walletMissions);
  const nextTier = CASHBACK_TIERS[CASHBACK_TIERS.indexOf(tier) + 1];
  const missionsToNext = nextTier ? nextTier.min - walletMissions : 0;
  const tierProgress = nextTier
    ? Math.min(100, Math.max(8, (walletMissions / nextTier.min) * 100))
    : 8;

  useEffect(()=>{
    let notifAskedFlag; try { notifAskedFlag = localStorage.getItem("alane_notif_asked"); } catch(e) {}
    if("Notification" in window && Notification.permission === "default" && !notifAskedFlag) {
      setNotifAsked(true);
    }
  },[]);

  useEffect(()=>{
    let mounted = true;
    supabase.auth.getUser().then(({ data })=>{
      const user = data?.user;
      if (!user || !mounted) return;
      // Le second tutoriel client (« Bienvenue sur ALANE ! ») s'ouvrait ici, par-dessus
      // l'accueil d'App.jsx qui dit la même chose, en mieux (02/10/2026, décision
      // d'Alexandre) : un nouveau client voyait deux fenêtres empilées. Retiré.
      supabase.from("profiles").select("prenom,cashback_balance,commandes_mois").eq("id", user.id).single()
        .then(({ data: p }) => {
          if (!p || !mounted) return;
          if (p.prenom) setUserName(p.prenom);
          setWalletBalance(p.cashback_balance || 0);
          setWalletMissions(p.commandes_mois || 0);
        });
    });
    return ()=>{ mounted=false; };
  }, []);

  useEffect(()=>{
    let mounted = true;
    // Les demandes ouvertes de TOUS les clients : seul le serveur peut les
    // compter, la base ne laissant plus lire celles d'autrui (01/10/2026).
    const demandesOuvertes = fetch("/api/prestataires?action=demandes_ouvertes")
      .then(r => r.ok ? r.json() : { count: null })
      .catch(e => { console.error("[accueil] demandes ouvertes non comptées :", e?.message); return { count: null }; });
    // Les prestations réalisées viennent aussi du serveur : lues ici, la base
    // ne rendait que celles du client lui-même (« 0 » pour tout nouveau client).
    demandesOuvertes.then((open)=>{
      if (!mounted) return;
      setLiveStats({
        openMissions: open.count ?? 0,
        completedMonth: open.realisees ?? null,
      });
    });
    return ()=>{ mounted=false; };
  }, []);

  useEffect(() => {
    let mounted = true;
    const loadValidations = async () => {
      const { data: sd } = await supabase.auth.getSession();
      const token = sd?.session?.access_token;
      const user = sd?.session?.user;
      if (!user || !token || !mounted) return;
      try {
        const res = await fetch("/api/missions", {
          method: "POST",
          headers: { "Content-Type": "application/json", ...(token ? { "Authorization": `Bearer ${token}` } : {}) },
          body: JSON.stringify({ action: "list_client" }),
        });
        const missions = await res.json();
        if (!mounted || !Array.isArray(missions)) return;

        // Les trois états de l'accueil sont dérivés du MÊME chargement.
        //
        // Ils venaient de deux sources différentes — celle-ci pour « à valider »,
        // une requête Supabase directe toutes les 60 s pour « en cours » — et la
        // seconde oubliait `actual_hours` dans son select : une prestation
        // prolongée disparaissait de l'écran avant d'être finie.
        //
        // Le tri lui-même vit dans `src/lib/accueil.js`, pour être testable :
        // les dates de bord ne se vérifient pas en cliquant dans une interface.
        const { aValider, enCours, prochaine: suivante } = etatAccueil(missions);
        setMissionsToValidate(aValider);
        setMissionsInProgress(enCours);
        setProchaine(suivante);

      // Sans trace, l'écran n'affiche rien et le client ne valide jamais.
      } catch (e) { console.error("[client] prestations du client illisibles :", e.message); }
    };
    loadValidations();
    const t = setInterval(loadValidations, 8000);
    const onVisible = () => { if (document.visibilityState === "visible") loadValidations(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => { mounted = false; clearInterval(t); document.removeEventListener("visibilitychange", onVisible); };
  }, []);

  // Le compte à rebours sert aux deux cartes : celle d'une prestation en cours,
  // et celle d'une prestation qui démarre aujourd'hui. Sans cette seconde
  // condition, le « dans 3 h 20 » restait figé à la valeur du chargement.
  const compteARebours = missionsInProgress.length > 0
    || (!!debutMs(prochaine) && new Date(debutMs(prochaine)).toDateString() === new Date().toDateString());
  useEffect(() => {
    if (!compteARebours) return;
    const t = setInterval(() => setInProgressTick(Date.now()), 1000);
    return () => clearInterval(t);
  }, [compteARebours]);

  const violetLite = "#A29BFE";


  return (
    <div style={{
      minHeight:"100%",
      background:`radial-gradient(120% 80% at 50% -10%, ${C.bgCard} 0%, ${C.bg} 55%, #06101F 100%)`,
      paddingBottom:90,
      position:"relative",
      overflow:"hidden",
    }}>
      {missionsToValidate.length > 0 && (
        <div style={{
          position:"fixed", top:0, left:0, right:0, zIndex:8000,
          background:"linear-gradient(135deg,#F0B429,#E09B10)",
          padding:"14px 18px",
          display:"flex", alignItems:"center", justifyContent:"space-between", gap:12,
          boxShadow:"0 4px 24px rgba(240,180,41,0.4)"
        }}>
          <div style={{ display:"flex", alignItems:"center", gap:10, flex:1, minWidth:0 }}>
            <span style={{ fontSize:22, flexShrink:0 }}>✅</span>
            <div>
              <div style={{ color:"#fff", fontWeight:800, fontSize:13, lineHeight:1.3 }}>
                Prestation à valider ({missionsToValidate.length})
              </div>
              <div style={{ color:"rgba(255,255,255,0.85)", fontSize:11, marginTop:2 }}>
                {missionsToValidate[0].metier || "Prestation"} — le prestataire a confirmé la fin
              </div>
            </div>
          </div>
          <button
            onClick={() => onNavigate("mission_history")}
            style={{ background:"rgba(0,0,0,0.25)", border:"none", borderRadius:10, padding:"8px 14px", color:"#fff", fontWeight:800, fontSize:12, cursor:"pointer", fontFamily:"inherit", flexShrink:0 }}
          >
            Valider →
          </button>
        </div>
      )}

      {/* ── Fenêtre prestations en cours ── */}
      {missionsInProgress.length > 0 && !inProgressDismissed && (
        <div style={{
          position:"fixed", bottom:80, left:12, right:12, zIndex:7500,
          background:"linear-gradient(135deg,#0D1B3E,#162547)",
          border:"1.5px solid rgba(16,217,143,0.45)",
          borderRadius:20,
          boxShadow:"0 8px 40px rgba(0,0,0,0.6), 0 0 0 1px rgba(16,217,143,0.15)",
          overflow:"hidden",
        }}>
          {/* Barre verte animée en haut */}
          <div style={{ height:3, background:"linear-gradient(90deg,#10D98F,#0ABF7A)", position:"relative", overflow:"hidden" }}>
            <div style={{
              position:"absolute", top:0, left:"-100%", width:"60%", height:"100%",
              background:"linear-gradient(90deg,transparent,rgba(255,255,255,0.5),transparent)",
              animation:"shimmer 2s linear infinite",
            }} />
          </div>
          <div style={{ padding:"14px 16px" }}>
            <div style={{ display:"flex", alignItems:"center", justifyContent:"space-between", marginBottom:10 }}>
              <div style={{ display:"flex", alignItems:"center", gap:8 }}>
                <div style={{ width:10, height:10, borderRadius:"50%", background:"#10D98F", boxShadow:"0 0 10px #10D98F", animation:"pulse 1.5s ease-in-out infinite", flexShrink:0 }} />
                <span style={{ color:"#10D98F", fontWeight:800, fontSize:13 }}>Prestation{missionsInProgress.length > 1 ? "s" : ""} en cours</span>
                <span style={{ background:"rgba(16,217,143,0.15)", border:"1px solid rgba(16,217,143,0.3)", borderRadius:20, padding:"1px 8px", color:"#10D98F", fontSize:11, fontWeight:700 }}>{missionsInProgress.length}</span>
              </div>
              <button onClick={() => setInProgressDismissed(true)} style={{ background:"rgba(255,255,255,0.07)", border:"none", borderRadius:8, width:26, height:26, display:"flex", alignItems:"center", justifyContent:"center", cursor:"pointer", color:"rgba(255,255,255,0.6)", fontSize:14, fontFamily:"inherit" }}>✕</button>
            </div>
            {missionsInProgress.map((m, idx) => {
              const mStart = new Date(`${m.date}T${m.heure_debut || "00:00"}`).getTime();
              const mEnd   = mStart + Number(m.actual_hours ?? m.hours ?? 1) * 3600000;
              const now2   = inProgressTick;
              const elapsed = Math.max(0, now2 - mStart);
              const remaining = Math.max(0, mEnd - now2);
              const elapsedH = Math.floor(elapsed / 3600000);
              const elapsedMin = Math.floor((elapsed % 3600000) / 60000);
              const remH = Math.floor(remaining / 3600000);
              const remMin = Math.floor((remaining % 3600000) / 60000);
              const pct = Math.min(100, Math.round(((now2 - mStart) / (mEnd - mStart)) * 100));
              const sector = SECTORS?.find?.(s => s.id === m.sector);
              return (
                <div key={m.id} style={{ marginBottom: idx < missionsInProgress.length - 1 ? 10 : 0 }}>
                  <div style={{ display:"flex", gap:10, alignItems:"center", marginBottom:8 }}>
                    <div style={{ width:38, height:38, borderRadius:11, background:`rgba(16,217,143,0.12)`, border:"1px solid rgba(16,217,143,0.2)", display:"flex", alignItems:"center", justifyContent:"center", fontSize:18, flexShrink:0 }}>{sector?.icon || "🏢"}</div>
                    <div style={{ flex:1, minWidth:0 }}>
                      <div style={{ color:"#fff", fontWeight:700, fontSize:13, overflow:"hidden", textOverflow:"ellipsis", whiteSpace:"nowrap" }}>{m.metier || sector?.label || "Prestation"}</div>
                      <div style={{ color:"rgba(255,255,255,0.6)", fontSize:11 }}>
                        {elapsedH > 0 ? `${elapsedH}h ${elapsedMin}min` : `${elapsedMin}min`} écoulées
                        {" · "}
                        {remH > 0 ? `${remH}h ${remMin}min` : `${remMin}min`} restantes
                      </div>
                    </div>
                    <div style={{ display:"flex", gap:6, flexShrink:0 }}>
                      {m.prestataire_id && (
                        <button onClick={() => onNavigate("tracking", { id: m.prestataire_id, jobTitle: m.metier || "Prestataire", name: m.prestataire_nom ? `${m.prestataire_prenom||""} ${m.prestataire_nom}`.trim() : "Prestataire", _missionId: m.id })} style={{ background:"rgba(162,155,254,0.15)", border:"1px solid rgba(162,155,254,0.3)", borderRadius:10, padding:"6px 10px", color:"#A29BFE", fontWeight:700, fontSize:11, cursor:"pointer", fontFamily:"inherit", whiteSpace:"nowrap" }}>
                          📍
                        </button>
                      )}
                      <button onClick={() => onNavigate("mission_history")} style={{ background:"rgba(16,217,143,0.15)", border:"1px solid rgba(16,217,143,0.3)", borderRadius:10, padding:"6px 12px", color:"#10D98F", fontWeight:700, fontSize:11, cursor:"pointer", fontFamily:"inherit", whiteSpace:"nowrap" }}>
                        Voir →
                      </button>
                    </div>
                  </div>
                  {/* Barre de progression */}
                  <div style={{ height:5, background:"rgba(255,255,255,0.07)", borderRadius:10, overflow:"hidden" }}>
                    <div style={{ height:"100%", width:`${pct}%`, background:"linear-gradient(90deg,#10D98F,#0ABF7A)", borderRadius:10, transition:"width 1s linear" }} />
                  </div>
                  <div style={{ display:"flex", justifyContent:"space-between", marginTop:4 }}>
                    <span style={{ color:"rgba(255,255,255,0.6)", fontSize:10 }}>{m.heure_debut || "—"}</span>
                    <span style={{ color:"rgba(255,255,255,0.6)", fontSize:10 }}>
                      {(() => { const [h,min] = (m.heure_debut||"00:00").split(":").map(Number); const e=h*60+min+Math.round(Number(m.hours||1)*60); return `${String(Math.floor(e/60)%24).padStart(2,"0")}:${String(e%60).padStart(2,"0")}`; })()}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Halo violet ambiant */}
      <div style={{ position:"absolute", top:-120, right:-90, width:340, height:340, borderRadius:"50%", background:`radial-gradient(circle, ${C.violet}38 0%, transparent 65%)`, pointerEvents:"none" }} />

      {/* ── Header ── */}
      <div style={{ padding:missionsToValidate.length > 0 ? "98px 22px 8px" : "54px 22px 8px", display:"flex", alignItems:"center", justifyContent:"space-between", position:"relative", zIndex:2 }}>
        <div style={{ display:"flex", alignItems:"center", gap:10 }}>
          <div style={{
            width:38, height:38, borderRadius:12,
            background:`linear-gradient(135deg, ${C.violet}, ${C.violetDark})`,
            display:"flex", alignItems:"center", justifyContent:"center",
            fontFamily:font.display, fontWeight:800, fontSize:18, color:"#fff",
            boxShadow:`0 8px 22px ${C.violetGlow}`,
          }}>{userName?.charAt(0)?.toUpperCase()||"A"}</div>
          <div>
            <div style={{ fontSize:11, color:C.textMuted, letterSpacing:0.4, lineHeight:1.2 }}>Bonjour 👋</div>
            <div style={{ fontSize:14, fontWeight:600, color:C.text, lineHeight:1.2 }}>{userName || "Mon espace"}</div>
          </div>
        </div>
        <div style={{ display:"flex", gap:8 }}>
          <button onClick={()=>onNavigate("notifications")} style={{ width:38, height:38, borderRadius:12, background:"rgba(255,255,255,0.04)", border:`1px solid ${C.border}`, display:"flex", alignItems:"center", justifyContent:"center", fontSize:15, cursor:"pointer", position:"relative", color:C.text }}>
            🔔
            {notifCount > 0 && (
              <div style={{ position:"absolute", top:-4, right:-4, background:"#E74C3C", borderRadius:"50%", minWidth:18, height:18, fontSize:10, fontWeight:900, color:"#fff", display:"flex", alignItems:"center", justifyContent:"center", padding:"0 3px", lineHeight:1 }}>{notifCount > 9 ? "9+" : notifCount}</div>
            )}
          </button>
          <button onClick={()=>onNavigate("favorites")} style={{ width:38, height:38, borderRadius:12, background:"rgba(255,255,255,0.04)", border:`1px solid ${C.border}`, display:"flex", alignItems:"center", justifyContent:"center", fontSize:15, cursor:"pointer", color:C.text }}>❤️</button>
        </div>
      </div>

      <PropositionAdresseFacturation />

      {/* ── Hero title ── */}
      <div style={{ padding:"14px 22px 18px", position:"relative", zIndex:2 }}>
        <h1 style={{
          fontFamily:font.display, fontSize:34, lineHeight:1.05, fontWeight:700,
          margin:0, color:C.text, letterSpacing:-0.5,
        }}>
          Trouvez le <em style={{ fontStyle:"italic", color:violetLite, fontWeight:600 }}>talent</em><br/>
          qu'il vous faut.
        </h1>
        <p style={{ marginTop:10, fontSize:13, color:C.textSub, lineHeight:1.5, maxWidth:300 }}>
          {providers.length > 0
            ? <>Plus de {providers.length} prestataire{providers.length > 1 ? "s" : ""} vérifié{providers.length > 1 ? "s" : ""}, prêt{providers.length > 1 ? "s" : ""} à intervenir.</>
            : <>Rejoignez la plateforme ALANE et accédez aux meilleurs prestataires.</>}
        </p>
      </div>

      {/* ── Live stats ── */}
      {(liveStats.openMissions !== null) && (
        <div style={{ padding:"0 22px 16px", position:"relative", zIndex:2 }}>
          <div style={{ display:"flex", gap:8 }}>
            {[
              { icon:"📋", value: liveStats.openMissions, label:"prestations ouvertes" },
              // Calculé à l'affichage, comme la rubrique « Dispo maintenant » : gardé
              // dans `liveStats`, il valait le catalogue au moment où le comptage du
              // serveur répondait — souvent encore vide — et affichait « 0 » pendant
              // que la rubrique montrait déjà les prestataires (relecture du 15/10/2026).
              { icon:"🟢", value: providers.filter(p=>p.available).length, label:"pros dispo maintenant" },
              { icon:"✅", value: liveStats.completedMonth ?? "—", label:"prestations réalisées" },
            ].map((s,i)=>(
              <div key={i} style={{
                flex:1, background:"rgba(255,255,255,0.03)", border:`1px solid ${C.border}`,
                borderRadius:12, padding:"10px 8px", textAlign:"center",
              }}>
                <div style={{ fontSize:14, marginBottom:2 }}>{s.icon}</div>
                <div style={{ fontFamily:font.display, fontWeight:700, fontSize:16, color:C.text, lineHeight:1 }}>{s.value}</div>
                <div style={{ fontSize:9, color:C.textMuted, marginTop:3, lineHeight:1.2, letterSpacing:0.2 }}>{s.label}</div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* ── Search bar ── */}
      <div style={{ padding:"0 22px 18px", position:"relative", zIndex:2 }}>
        <div onClick={()=>onNavigate("search_filters")} style={{
          background:"rgba(255,255,255,0.04)",
          border:`1px solid ${C.borderStrong}`,
          borderRadius:r, padding:"13px 16px",
          display:"flex", alignItems:"center", gap:12,
          backdropFilter:"blur(12px)", WebkitBackdropFilter:"blur(12px)", cursor:"pointer",
        }}>
          <span style={{ fontSize:15, opacity:0.6 }}>🔍</span>
          <span style={{ flex:1, color:C.textSub, fontSize:13.5 }}>Rechercher un service, un talent…</span>
          <span style={{ padding:"4px 10px", borderRadius:8, background:`${C.violet}25`, color:violetLite, fontSize:11, fontWeight:600, letterSpacing:0.3 }}>Filtres</span>
        </div>
      </div>

      {launchPhaseHome && <div style={{ padding:"0 22px" }}><LaunchBadge context="home" spotsLeft={placesHome} ouverte={launchPhaseHome} /></div>}

      {showPwaBanner && (
        <div style={{ margin:"0 22px 12px", background:"linear-gradient(135deg,#1a1060,#2d1b69)", border:"1px solid rgba(124,111,224,0.4)", borderRadius:14, padding:"13px 15px", display:"flex", gap:12, alignItems:"center" }}>
          <span style={{ fontSize:22, flexShrink:0 }}>📲</span>
          <div style={{ flex:1 }}>
            <div style={{ fontWeight:700, color:"#fff", fontSize:13 }}>Installer l'app</div>
            <div style={{ color:"rgba(255,255,255,0.6)", fontSize:11, marginTop:2 }}>Appuyez sur <strong style={{color:"#fff"}}>Partager</strong> puis "Sur l'écran d'accueil" pour activer les notifications.</div>
          </div>
          <button onClick={()=>{ try { localStorage.setItem("alane_pwa_banner","1"); } catch(e) {} setShowPwaBanner(false); }} style={{ background:"transparent", border:"none", color:"rgba(255,255,255,0.6)", fontSize:18, cursor:"pointer", padding:"4px", flexShrink:0 }}>✕</button>
        </div>
      )}

      {/* ── Demande notifications push ── */}
      {notifAsked && (
        <div style={{ margin:"0 22px 16px", background:`${C.violet}15`, border:`1px solid ${C.violet}44`, borderRadius:r, padding:"13px 15px", display:"flex", gap:12, alignItems:"center" }}>
          <span style={{ fontSize:20, flexShrink:0 }}>🔔</span>
          <div style={{ flex:1 }}>
            <div style={{ fontWeight:700, color:C.text, fontSize:13 }}>Activer les notifications</div>
            <div style={{ color:C.textSub, fontSize:11, marginTop:2 }}>Soyez alerté en temps réel des nouvelles prestations</div>
          </div>
          <div style={{ display:"flex", gap:6, flexShrink:0 }}>
            <button onClick={()=>{ try { localStorage.setItem("alane_notif_asked","1"); } catch(e) {} setNotifAsked(false); }} style={{ background:"transparent", border:"none", color:C.textSub, fontSize:11, cursor:"pointer", fontFamily:"inherit" }}>Plus tard</button>
            <button onClick={()=>{
              // Abonnement complet, enregistré côté serveur : la demande
              // d'autorisation seule n'abonnait pas l'appareil, et
              // `new Notification()` lève une erreur sur téléphone (14/10/2026).
              try { localStorage.setItem("alane_notif_asked","1"); } catch { /* stockage indisponible : la question reviendra */ }
              setNotifAsked(false);
              activerNotifications().then(etat => {
                if (etat === "actives") showToast("Notifications activées", "success");
                else if (etat === "installer") showToast("Sur iPhone, ajoutez d'abord ALANE à l'écran d'accueil (Partager › Sur l'écran d'accueil)", "info");
                else if (etat === "bloquees") showToast("Notifications bloquées : réactivez-les dans les réglages du téléphone", "info");
              }).catch(e => showToast(e.message, "error"));
            }} style={{ background:C.violet, border:"none", borderRadius:8, padding:"6px 12px", color:"#fff", fontWeight:700, fontSize:11, cursor:"pointer", fontFamily:"inherit" }}>Activer</button>
          </div>
        </div>
      )}

      {/* ── Wallet hero ── */}
      <div style={{ padding:"0 22px 18px", position:"relative", zIndex:2 }}>
        <div onClick={()=>onNavigate("cashback")} style={{
          position:"relative", borderRadius:22, padding:"20px 20px 18px",
          background:`linear-gradient(135deg, ${C.violetDark} 0%, #2D2173 55%, #1a1556 100%)`,
          overflow:"hidden", cursor:"pointer",
          boxShadow:`0 20px 40px -20px ${C.violetGlow}, 0 1px 0 rgba(255,255,255,0.05) inset`,
          border:`1px solid rgba(255,255,255,0.08)`,
        }}>
          <div style={{ position:"absolute", right:-30, top:-30, width:160, height:160, borderRadius:"50%", border:`1px solid rgba(255,255,255,0.08)` }} />
          <div style={{ position:"absolute", right:-60, top:-60, width:240, height:240, borderRadius:"50%", border:`1px solid rgba(255,255,255,0.05)` }} />
          <div style={{ position:"absolute", right:18, top:18, fontSize:28 }}>💎</div>

          <div style={{ display:"flex", alignItems:"center", gap:6, marginBottom:8 }}>
            <span style={{ fontSize:10, letterSpacing:1.6, textTransform:"uppercase", color:"rgba(255,255,255,0.6)", fontWeight:600 }}>Mon cashback</span>
            <span style={{ padding:"2px 7px", borderRadius:999, background:`${C.accentGold}25`, color:C.accentGold, fontSize:9, fontWeight:700, letterSpacing:0.5 }}>{tier.icon} {tier.label.toUpperCase()}</span>
          </div>

          <div style={{ display:"flex", alignItems:"baseline", gap:6, marginBottom:14 }}>
            <span style={{ fontFamily:font.display, fontSize:38, fontWeight:700, color:"#fff", letterSpacing:-1, lineHeight:1 }}>
              {walletBalance.toFixed(2).replace(".", ",")}
            </span>
            <span style={{ fontSize:18, color:"rgba(255,255,255,0.7)", fontWeight:500 }}>€</span>
          </div>

          <div style={{ display:"flex", alignItems:"center", justifyContent:"space-between", gap:14 }}>
            <div style={{ flex:1 }}>
              <div style={{ height:5, borderRadius:99, background:"rgba(255,255,255,0.12)", overflow:"hidden" }}>
                <div style={{ width:`${tierProgress}%`, height:"100%", borderRadius:99, background:`linear-gradient(90deg, ${violetLite}, ${C.accentGold})` }} />
              </div>
              <div style={{ marginTop:6, fontSize:11, color:"rgba(255,255,255,0.6)" }}>
                {nextTier
                  ? <>{missionsToNext} prestation{missionsToNext>1?"s":""} avant le palier <strong style={{ color:C.accentGold }}>{nextTier.label}</strong></>
                  : <>Vous êtes au palier maximum 🎉</>}
              </div>
            </div>
            <div style={{
              background:"rgba(255,255,255,0.12)",
              border:`1px solid rgba(255,255,255,0.18)`,
              color:"#fff", fontSize:12, fontWeight:600,
              padding:"9px 14px", borderRadius:11,
            }}>Utiliser →</div>
          </div>
        </div>
      </div>

      {/* Le portefeuille est supprimé (16/08/2026, avis prudentiel). Aucun
          solde n'existait au moment de la suppression. L'action serveur de
          remboursement et la liste du backoffice subsistent : si un solde
          résiduel apparaissait, il pourrait être rendu. */}
      {/* ── Mode urgence ── */}
      <div style={{ padding:"0 22px 24px", position:"relative", zIndex:2 }}>
        <div onClick={()=>setUrgentMode(!urgentMode)} style={{
          background: urgentMode ? `${C.accent}14` : "rgba(255,255,255,0.025)",
          border:`1px solid ${urgentMode ? `${C.accent}55` : C.border}`,
          borderRadius:r, padding:"12px 14px",
          display:"flex", alignItems:"center", gap:12, cursor:"pointer",
          transition:"all .25s",
          boxShadow: urgentMode ? `0 0 24px ${C.accent}22` : "none",
        }}>
          <div style={{ width:36, height:36, borderRadius:10, background: urgentMode ? `${C.accent}25` : `${C.accent}12`, display:"flex", alignItems:"center", justifyContent:"center", fontSize:17, flexShrink:0 }}>🚨</div>
          <div style={{ flex:1 }}>
            <div style={{ fontWeight:600, fontSize:13.5, color: urgentMode ? C.accent : C.text, lineHeight:1.2 }}>Mode urgence</div>
            <div style={{ fontSize:11.5, color:C.textSub, marginTop:2 }}>
              {urgentMode ? "Actif — sous 1h · surcoût affiché avant paiement" : "Trouvez un prestataire dans l’heure"}
            </div>
          </div>
          <div style={{ width:42, height:24, borderRadius:99, padding:2, background: urgentMode ? C.accent : "rgba(255,255,255,0.1)", border:`1px solid ${urgentMode ? `${C.accent}55` : C.border}`, transition:"all .25s", flexShrink:0 }}>
            <div style={{ width:18, height:18, borderRadius:"50%", background:"#fff", transform:`translateX(${urgentMode ? 18 : 0}px)`, transition:"transform .25s", boxShadow:"0 2px 6px rgba(0,0,0,0.3)" }} />
          </div>
        </div>
      </div>

      {/* ── Prochaine prestation ──────────────────────────────────────────
          Le trou entre les deux bandeaux existants. « À valider » ne s'affiche
          qu'une fois le prestataire arrivé au bout, « En cours » seulement
          pendant le créneau : une prestation réservée pour demain n'apparaissait
          nulle part sur l'accueil. Il fallait ouvrir « Prestations », puis
          l'onglet « Assignées ».

          Volontairement dans le flux, et non en surimpression : trois éléments
          flottants superposés rendraient l'accueil illisible, et celui-ci n'a
          rien d'urgent — il informe, il n'interrompt pas. */}
      {prochaine && (() => {
        const debutTs = debutMs(prochaine);
        if (!debutTs) return null;
        const debut = new Date(debutTs);
        const restantMs = debut.getTime() - inProgressTick;
        const heures    = Math.floor(restantMs / 3600000);
        const minutes   = Math.floor((restantMs % 3600000) / 60000);
        const aujourdHui = debut.toDateString() === new Date().toDateString();
        const attente   = prochaine.status === "pending_acceptance";
        const teinte    = attente ? "#F0B429" : C.violet;
        const nomPresta = [prochaine.prestataire_prenom, prochaine.prestataire_nom].filter(Boolean).join(" ")
          || providers.find(p => p.id === prochaine.prestataire_id)?.name
          || null;

        const quand = aujourdHui
          ? (heures > 0 ? `dans ${heures} h ${String(minutes).padStart(2, "0")}` : `dans ${Math.max(0, minutes)} min`)
          : debut.toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long" })
            + (prochaine.heure_debut ? ` à ${prochaine.heure_debut}` : "");

        return (
          <div style={{ padding:"0 22px 24px", position:"relative", zIndex:2 }}>
            <div onClick={() => onNavigate("mission_history")} className="card-hover"
              style={{
                background:`linear-gradient(135deg, ${teinte}18, ${teinte}08)`,
                border:`1px solid ${teinte}44`, borderRadius:18, padding:"16px 18px",
                cursor:"pointer", position:"relative", overflow:"hidden",
              }}>
              <div style={{ position:"absolute", right:-12, top:-12, fontSize:64, opacity:0.12 }}>
                {attente ? "⏳" : "📅"}
              </div>
              <div style={{ display:"flex", alignItems:"center", gap:8, marginBottom:6 }}>
                <span style={{ color:teinte, fontWeight:800, fontSize:12, letterSpacing:0.4, textTransform:"uppercase" }}>
                  {attente ? "En attente de confirmation" : "Prochaine prestation"}
                </span>
              </div>
              <div style={{ color:C.text, fontWeight:800, fontSize:16, position:"relative" }}>
                {prochaine.metier || prochaine.titre || "Prestation"}
              </div>
              <div style={{ color:C.textSub, fontSize:13, marginTop:4, lineHeight:1.6, position:"relative" }}>
                {aujourdHui ? <>Aujourd&apos;hui, <strong style={{ color:C.text }}>{quand}</strong></> : <>{quand}</>}
                {prochaine.ville ? ` · ${prochaine.ville}` : ""}
              </div>
              {nomPresta && (
                <div style={{ color:C.textMuted, fontSize:12, marginTop:3, position:"relative" }}>
                  {attente ? `Proposée à ${nomPresta}` : `Avec ${nomPresta}`}
                </div>
              )}
              <div style={{ color:teinte, fontSize:12, fontWeight:700, marginTop:10, position:"relative" }}>
                Voir le détail →
              </div>
            </div>
          </div>
        );
      })()}

      {/* ── Dispo maintenant ── */}
      {(() => {
        const dispoNow = providers.filter(p => p.dispo_immediat && p.available);
        if (dispoNow.length === 0) return null;
        return (
          <div style={{ padding:"0 0 24px", position:"relative", zIndex:2 }}>
            <div style={{ padding:"0 22px", marginBottom:12, display:"flex", alignItems:"center", justifyContent:"space-between" }}>
              <div style={{ display:"flex", alignItems:"center", gap:8 }}>
                <div style={{ width:8, height:8, borderRadius:"50%", background:"#10D98F", boxShadow:"0 0 8px #10D98F", animation:"pulse 1.5s ease-in-out infinite" }} />
                <h3 style={{ margin:0, fontFamily:font.display, fontWeight:700, fontSize:18, color:C.text }}>Dispo maintenant</h3>
              </div>
              <span style={{ fontSize:11, color:"#10D98F", fontWeight:700, background:"rgba(16,217,143,0.1)", border:"1px solid rgba(16,217,143,0.3)", borderRadius:99, padding:"2px 8px" }}>{dispoNow.length} pro{dispoNow.length > 1 ? "s" : ""}</span>
            </div>
            <div style={{ display:"flex", gap:12, paddingLeft:22, paddingRight:22, overflowX:"auto", WebkitOverflowScrolling:"touch", scrollbarWidth:"none", msOverflowStyle:"none" }}>
              {/* Douze au plus : la rubrique n'était jamais affichée (champ manquant)
                  et, réparée, aurait rendu d'un coup tous les prestataires
                  disponibles — 1 330 en recette. Le compteur dit le total. */}
              {dispoNow.slice(0, 12).map(p => {
                const sector = SECTORS?.find?.(s => s.id === p.sector);
                const initials = [p.prenom, p.nom].filter(Boolean).map(s => s[0]?.toUpperCase() || "").join("") || "?";
                const name = [p.prenom, p.nom].filter(Boolean).join(" ") || "Prestataire";
                return (
                  <div key={p.id} onClick={() => onNavigate("profile", p)} style={{ flexShrink:0, width:124, background:"rgba(16,217,143,0.05)", border:"1.5px solid rgba(16,217,143,0.22)", borderRadius:16, padding:"14px 11px 12px", cursor:"pointer", display:"flex", flexDirection:"column", alignItems:"center", gap:8, textAlign:"center" }}>
                    <div style={{ position:"relative" }}>
                      <div style={{ width:44, height:44, borderRadius:"50%", background:"linear-gradient(135deg,rgba(16,217,143,0.18),rgba(10,191,122,0.12))", border:"2px solid rgba(16,217,143,0.35)", display:"flex", alignItems:"center", justifyContent:"center", fontWeight:800, fontSize:16, color:"#10D98F", fontFamily:font.display }}>
                        {initials}
                      </div>
                      <div style={{ position:"absolute", bottom:1, right:1, width:11, height:11, borderRadius:"50%", background:"#10D98F", border:"2px solid #0A1628" }} />
                    </div>
                    <div>
                      <div style={{ fontWeight:700, color:C.text, fontSize:12, lineHeight:1.3, overflow:"hidden", textOverflow:"ellipsis", whiteSpace:"nowrap", maxWidth:100 }}>{name}</div>
                      <div style={{ fontSize:10, color:C.textSub, marginTop:2 }}>{sector?.icon || ""} {sector?.label || p.sector || "—"}</div>
                    </div>
                    <div style={{ background:"rgba(16,217,143,0.15)", border:"1px solid rgba(16,217,143,0.3)", borderRadius:8, padding:"5px 8px", color:"#10D98F", fontSize:11, fontWeight:700, width:"100%", boxSizing:"border-box" }}>Voir →</div>
                  </div>
                );
              })}
            </div>
          </div>
        );
      })()}

      {/* ── Secteurs ── */}
      <div style={{ padding:"0 22px 26px", position:"relative", zIndex:2 }}>
        <div style={{ display:"flex", alignItems:"flex-end", justifyContent:"space-between", marginBottom:12 }}>
          <h3 style={{ margin:0, fontFamily:font.display, fontWeight:700, fontSize:20, color:C.text, lineHeight:1.1, letterSpacing:-0.2 }}>Secteurs</h3>
          <span onClick={()=>onNavigate("catalogue")} style={{ fontSize:12, color:violetLite, fontWeight:600, cursor:"pointer" }}>Voir tout ›</span>
        </div>
        <div style={{ display:"grid", gridTemplateColumns:isDesktop?"repeat(8,1fr)":"repeat(4,1fr)", gap:10 }}>
          {SECTORS.map(s=>{
            const ss = sectorStatus[s.id];
            const isOpen = !ss || ss.open;
            return (
              <div key={s.id} onClick={isOpen ? ()=>onNavigate("sector_detail",s) : undefined}
                className={isOpen ? "card-hover" : ""}
                style={{
                  background: isOpen ? "rgba(255,255,255,0.025)" : "rgba(255,255,255,0.01)",
                  border:`1px solid ${isOpen ? C.border : "rgba(255,255,255,0.04)"}`,
                  borderRadius:r, padding:"12px 6px 10px",
                  textAlign:"center", cursor: isOpen ? "pointer" : "default",
                  position:"relative", overflow:"hidden",
                  opacity: isOpen ? 1 : 0.45,
                }}>
                <div style={{ position:"absolute", top:0, left:0, right:0, height:34, background:`radial-gradient(60% 100% at 50% 0%, ${s.color}${isOpen?"25":"10"} 0%, transparent 100%)`, pointerEvents:"none" }} />
                <div style={{ fontSize:22, marginBottom:4, position:"relative" }}>{isOpen ? s.icon : "🔒"}</div>
                <div style={{ fontSize:9.5, fontWeight:600, color: isOpen ? C.text : C.textMuted, letterSpacing:0.3, textTransform:"uppercase", lineHeight:1.2, position:"relative" }}>{s.label}</div>
                <div style={{ fontSize:9, color:C.textMuted, marginTop:2, position:"relative" }}>
                  {/* Un secteur fermé n'affiche aucun chiffre. `ss.min` n'a
                      d'ailleurs jamais existé — l'API renvoie `seuil` — et la
                      tuile affichait donc « 3/undefined presta ». Mais le vrai
                      problème était d'afficher l'effectif : `messageSecteurFerme`
                      s'interdit délibérément de le dire au client, pour ne pas
                      lui donner la mesure exacte de la faiblesse du réseau. */}
                  {isOpen ? `${providers.filter(p=>exerceSecteur(p, s.id)).length} pros` : "Bientôt"}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* ── Top prestataires ── */}
      <div style={{ padding:"0 22px 22px", position:"relative", zIndex:2 }}>
        <div style={{ display:"flex", alignItems:"flex-end", justifyContent:"space-between", marginBottom:12 }}>
          <div>
            <h3 style={{ margin:0, fontFamily:font.display, fontWeight:700, fontSize:20, color:C.text, lineHeight:1.1, letterSpacing:-0.2 }}>Top prestataires</h3>
            <div style={{ fontSize:11.5, color:C.textSub, marginTop:3 }}>Disponibles maintenant</div>
          </div>
          <span onClick={()=>onNavigate("search_filters")} style={{ fontSize:12, color:violetLite, fontWeight:600, cursor:"pointer" }}>Voir tout ›</span>
        </div>
        <div style={{ display:"flex", flexDirection:"column", gap:11 }}>
          {providersLoading ? (
            <div style={{ background:`${C.bgCard}`, border:`1px solid ${C.border}`, borderRadius:16, padding:"28px 16px", textAlign:"center" }}>
              <div style={{ color:C.textMuted, fontSize:13 }}>Chargement…</div>
            </div>
          ) : providers.filter(p=>p.available).length === 0 ? (
            <div style={{ background:`linear-gradient(135deg, ${C.bgCard} 0%, ${C.bgCardAlt} 100%)`, border:`1px solid ${C.border}`, borderRadius:16, padding:"28px 20px", textAlign:"center" }}>
              <div style={{ fontSize:32, marginBottom:10 }}>👷</div>
              <div style={{ fontSize:14, fontWeight:600, color:C.text, marginBottom:6 }}>Bientôt disponible</div>
              <div style={{ fontSize:12, color:C.textSub, lineHeight:1.5 }}>Les premiers prestataires ALANE arrivent très prochainement.</div>
            </div>
          ) : (
            providers
              .filter(p=>p.available)
              .sort((a,b) => {
                const planDiff = (b.planRank||0) - (a.planRank||0);
                if (planDiff !== 0) return planDiff;
                const reviewsDiff = (b.reviews||0) - (a.reviews||0);
                if (reviewsDiff !== 0) return reviewsDiff;
                return (b.rating||0) - (a.rating||0);
              })
              .slice(0,3)
              .map((p,i)=>(
              <div key={p.id} onClick={()=>onNavigate("profile",p)}
                className="card-hover"
                style={{
                  background:`linear-gradient(135deg, ${C.bgCard} 0%, ${C.bgCardAlt} 100%)`,
                  border:`1px solid ${C.border}`,
                  borderRadius:16, padding:13,
                  display:"flex", gap:12, alignItems:"center",
                  cursor:"pointer", position:"relative", overflow:"hidden",
                  animationDelay:`${i*0.08}s`,
                }}>
                <div style={{
                  width:54, height:54, borderRadius:r,
                  background:`linear-gradient(135deg, ${p.color}40, ${p.color}15)`,
                  border:`1px solid ${p.color}40`,
                  display:"flex", alignItems:"center", justifyContent:"center",
                  fontSize:26, flexShrink:0, position:"relative",
                }}>
                  {p.avatar}
                  <div style={{ position:"absolute", bottom:-2, right:-2, width:14, height:14, borderRadius:"50%", background:C.success, border:`2.5px solid ${C.bgCard}`, boxShadow:`0 0 8px ${C.success}` }} />
                </div>
                <div style={{ flex:1, minWidth:0 }}>
                  <div style={{ display:"flex", alignItems:"center", gap:6, marginBottom:2 }}>
                    <span style={{ fontSize:14, fontWeight:600, color:C.text, lineHeight:1.2 }}>{p.name}</span>
                    {p.plan==="elite"   && <span style={{ fontSize:10, fontWeight:700, color:"#F0B429" }}>👑</span>}
                    {p.plan==="premium" && <span style={{ fontSize:11, color:violetLite }}>✓</span>}
                    {(!p.plan||p.plan==="free") && <span style={{ fontSize:11, color:violetLite }}>✓</span>}
                  </div>
                  <div style={{ fontSize:11.5, color:C.textSub, marginBottom:5, overflow:"hidden", textOverflow:"ellipsis", whiteSpace:"nowrap" }}>{p.jobTitle}</div>
                  <div style={{ display:"flex", alignItems:"center", gap:8, fontSize:11, color:C.textMuted }}>
                    <span style={{ display:"inline-flex", alignItems:"center", gap:3 }}>
                      <Stars rating={p.rating} size={10}/>
                      <span style={{ color:C.text, fontWeight:600 }}>{p.rating || "—"}</span>
                    </span>
                    {p.code_postal && <><span>·</span><span>📍 {p.code_postal}</span></>}
                  </div>
                </div>
                <div style={{ textAlign:"right", flexShrink:0 }}>
                  <div style={{ fontFamily:font.display, fontWeight:700, fontSize:15, color:violetLite, lineHeight:1 }}>{p.hourlyRate}</div>
                  <div style={{ fontSize:10, color:C.textMuted, marginTop:4 }}>{mentionTaxe()}/h</div>
                </div>
              </div>
            ))
          )}
        </div>
      </div>

      {/* ── Parrainage ── */}
      <div style={{ padding:"0 22px 28px", position:"relative", zIndex:2 }}>
        <div onClick={()=>onNavigate("referral")} style={{
          background:`linear-gradient(120deg, ${C.bgCard} 0%, ${C.bgCardAlt} 100%)`,
          border:`1px solid ${C.accentGold}30`,
          borderRadius:16, padding:"15px 16px",
          display:"flex", alignItems:"center", gap:13,
          cursor:"pointer", overflow:"hidden", position:"relative",
        }}>
          <div style={{ position:"absolute", right:-10, bottom:-15, fontSize:80, opacity:0.06 }}>🎁</div>
          <div style={{ width:42, height:42, borderRadius:12, background:`${C.accentGold}1F`, display:"flex", alignItems:"center", justifyContent:"center", fontSize:20, flexShrink:0 }}>🎁</div>
          <div style={{ flex:1, position:"relative" }}>
            <div style={{ fontSize:13.5, fontWeight:600, color:C.text, marginBottom:2 }}>
              Recommandez <span style={{ color:C.accentGold }}>ALANE</span>
            </div>
            <div style={{ fontSize:11.5, color:C.textSub }}>Partagez votre lien avec vos proches et partenaires</div>
          </div>
          <span style={{ color:C.accentGold, fontSize:18 }}>›</span>
        </div>
      </div>
    </div>
  );
}

export function CatalogueScreen({ onNavigate }) {
  const [activeSector, setActiveSector] = useState(null);
  const sectorRefs = useRef({});
  const { providers: realProviders } = useProviders();
  const sectorStatus = useSectorStatus();

  // Sous la barre collante des secteurs, et sans décaler la page sur
  // téléphone : le défilement natif déplaçait aussi les cadres masqués (09/11/2026).
  const barreSecteursRef = useRef(null);
  const scrollToSector = (id) => {
    setActiveSector(id);
    defilerVersElement(sectorRefs.current[id], (barreSecteursRef.current?.offsetHeight || 0) + 8);
  };

  return (
    <div style={{ minHeight:"100%", background:`linear-gradient(180deg, #0A1628 0%, #0D1B3E 100%)`, paddingBottom:80 }}>
      {/* Header */}
      <div style={{ background:"linear-gradient(135deg, #0A1628, #162547)", padding:"48px 22px 22px", borderRadius:"0 0 26px 26px" }}>
        <h2 style={{ color:C.white, fontSize:21, fontWeight:800, margin:"0 0 4px", fontFamily:font.display }}>Tous les secteurs</h2>
        <p style={{ color:"rgba(255,255,255,0.6)", fontSize:13, margin:0 }}>Trouvez le professionnel qu'il vous faut</p>
      </div>

      {/* Sticky sector pills */}
      <div ref={barreSecteursRef} style={{ position:"sticky", top:0, background:C.bg, zIndex:50, borderBottom:`1px solid ${C.border}`, padding:"10px 0", width:"100%", boxSizing:"border-box" }}>
        <div style={{ display:"flex", gap:8, overflowX:"auto", padding:"0 18px", scrollbarWidth:"none", WebkitOverflowScrolling:"touch" }}>
          {SECTORS.map(s=>{
            const ss = sectorStatus[s.id];
            const isOpen = !ss || ss.open;
            return (
              <button key={s.id} onClick={()=>scrollToSector(s.id)} style={{ display:"flex", alignItems:"center", gap:5, padding:"8px 14px", borderRadius:20, border:"none", cursor:"pointer", whiteSpace:"nowrap", background:activeSector===s.id?`linear-gradient(135deg,${C.violet},${C.indigo})`:C.offWhite, color:activeSector===s.id?C.white:C.gray, fontWeight:activeSector===s.id?700:500, fontSize:12, fontFamily:"inherit", transition:"all 0.2s", flexShrink:0, opacity:isOpen?1:0.5 }}>
                {isOpen ? s.icon : "🔒"} {s.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Sections par secteur */}
      <div style={{ padding:"8px 0" }}>
        {SECTORS.map(sector=>{
          const sectorProviders = realProviders.filter(p=>exerceSecteur(p, sector.id));
          const ss = sectorStatus[sector.id];
          const isOpen = !ss || ss.open;
          return (
            <div key={sector.id} ref={el=>sectorRefs.current[sector.id]=el} style={{ marginBottom:8 }}>
              <div
                style={{ margin:"0 18px 14px", background: isOpen ? `linear-gradient(135deg,${sector.color}44,${sector.color}22)` : "rgba(255,255,255,0.03)", borderRadius:18, padding:"20px 18px", position:"relative", overflow:"hidden", cursor: isOpen ? "pointer" : "default", opacity: isOpen ? 1 : 0.5, border: isOpen ? "none" : `1px solid rgba(255,255,255,0.06)` }}
                onClick={isOpen ? ()=>onNavigate("sector_detail",sector) : undefined}>
                <div style={{ position:"absolute", right:-10, top:-10, fontSize:64, opacity:0.2 }}>{isOpen ? sector.banner : "🔒"}</div>
                <div style={{ position:"absolute", right:14, bottom:14, fontSize:36 }}>{isOpen ? sector.icon : ""}</div>
                <div style={{ fontWeight:800, color:C.text, fontSize:18 }}>{sector.label}</div>
                {isOpen ? (
                  <>
                    <div style={{ color:C.textSub, fontSize:13, marginTop:4 }}>{sectorProviders.length} prestataires · {sectorProviders.filter(p=>p.available).length} disponibles maintenant</div>
                    <div style={{ marginTop:10 }}><Badge color={sector.color} small>Voir tous les prestataires →</Badge></div>
                  </>
                ) : (
                  <div style={{ color:C.textMuted, fontSize:13, marginTop:6 }}>
                    🔒 Bientôt disponible · Ouverture prochaine
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

let _sectorStatusCache = null;
let _sectorStatusCacheTs = 0;

export function useSectorStatus() {
  const [status, setStatus] = useState(_sectorStatusCache || {});
  useEffect(() => {
    if (_sectorStatusCache && Date.now() - _sectorStatusCacheTs < 60_000) return;
    fetch("/api/missions", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "get_sector_status" }),
    })
      .then(r => r.json())
      .then(d => {
        if (d && typeof d === "object" && !d.error) {
          _sectorStatusCache = d;
          _sectorStatusCacheTs = Date.now();
          setStatus(d);
        }
      })
      .catch(() => {});
  }, []);
  return status;
}

let _providersCache = null;
let _providersCacheTs = 0;
let _providersCachePromise = null;

// Le CV d'un prestataire, lu à la demande. Le catalogue public ne rend plus que
// `a_cv` : le contenu est réservé aux clients connectés (décision d'Alexandre du
// 14/10/2026), et se lit par `/api/prestataires?action=cv` avec le jeton.
// `actif` permet de n'interroger qu'à l'ouverture (fenêtre de la réservation).
function useCv(p, actif = true) {
  const [etat, setEtat] = useState({ id: null, cv: null, statut: "chargement", erreur: "" });
  const id = p?.id, aCv = !!p?.a_cv;
  useEffect(() => {
    if (!actif || !id || !aCv) return;
    let vivant = true;
    (async () => {
      try {
        const { data: { session } } = await supabase.auth.getSession();
        const r = await fetch(`/api/prestataires?action=cv&id=${encodeURIComponent(id)}`, {
          headers: session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {},
        });
        const d = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(d.error || `Parcours indisponible (${r.status})`);
        if (vivant) setEtat({ id, cv: d.cv || null, statut: "pret", erreur: "" });
      } catch (e) {
        console.error("[cv] lecture du parcours impossible :", e.message);
        if (vivant) setEtat({ id, cv: null, statut: "erreur", erreur: e.message });
      }
    })();
    return () => { vivant = false; };
  }, [id, aCv, actif]);
  if (!aCv) return { cv: null, statut: "absent", erreur: "" };
  if (etat.id !== id) return { cv: null, statut: "chargement", erreur: "" };
  return etat;
}

// La fiche telle que les écrans la lisent, depuis une ligne de /api/prestataires.
// Partagée par le chargement du catalogue et sa relecture fraîche.
function mapperPrestataires(prestataires) {
  const PLAN_RANK = { elite: 2, premium: 1, free: 0 };
  return (Array.isArray(prestataires) ? prestataires : []).map(p => {
    const sectorInfo = SECTORS.find(s => s.id === p.secteur);
    const rateNum    = prixClient(p.tarif_net || 12, p.secteur || "divers");
    return {
      id:           p.id,
      name:         p.name,
      prenom:       p.prenom,
      nom:          p.nom,
      sector:       p.secteur,
      jobTitle:     p.metier,
      rateNum,
      hourlyRate:   `${formatMontant(rateNum)} ${mentionTaxe()}/h`,
      available:             p.dispo_immediat !== false && !(p.trial_exhausted && (p.plan_abonnement || "free") === "free"),
      // Lu par l'accueil (« pros dispo maintenant », « Dispo maintenant ») : le
      // champ n'était pas repris ici, si bien que l'accueil affichait toujours 0
      // et ne montrait jamais la rubrique (étude du 13/10/2026).
      dispo_immediat:        p.dispo_immediat !== false,
      dispon_jours:          p.dispon_jours || [],
      dispon_jours_creneaux: p.dispon_jours_creneaux || null,
      code_postal:  p.code_postal,
      // La ville était renvoyée par l'API mais jamais reprise ici : le
      // filtre par ville était donc impossible à écrire.
      ville:        p.ville || null,
      rating:       p.rating || 0,
      reviews:      p.reviews || 0,
      distance:     "—",
      responseTime: "—",
      avatar:       sectorInfo?.icon || "👷",
      color:        sectorInfo?.color || "#7C6FE0",
      niveau:       p.niveau,
      plan:         p.plan_abonnement || "free",
      planRank:     PLAN_RANK[p.plan_abonnement] ?? 0,
      a_cv:         !!p.a_cv,
      bio:          p.bio      || null,
      langues:      Array.isArray(p.langues) ? p.langues : [],
      role:         p.metier   || null,
      skills:       (p.metiers_list || []).flatMap(m =>
        (m.certifs || "").split(",").map(c => c.trim()).filter(Boolean)
      ),
      metiers_list: p.metiers_list || [],
      // Tous les métiers exercés, normalisés une fois pour toutes.
      // `sector` et `jobTitle` ci-dessus ne portent que le premier :
      // s'en contenter rendait un prestataire invisible dans ses
      // autres secteurs, alors qu'il s'y est déclaré.
      metiers:      metiersDuProfil(p),
      photo_url:       p.photo_url || null,
      missions_count:  p.missions_count || 0,
      references_confirmees: p.references_confirmees || 0,
      zone_km:         p.zone_km || 50,
      trial_exhausted: p.trial_exhausted || false,
    };
  });
}

// Relecture FRAÎCHE du catalogue (la réponse ordinaire est gardée 30 s par le
// réseau, et la liste 3 min dans la page). Pour un écran qui reçoit l'identifiant
// d'un prestataire absent de la liste — activé depuis, par exemple — et qui ne
// doit pas le perdre en silence (étude du 13/10/2026).
export async function rechargerPrestataires() {
  const { prestataires = [] } = await lireJsonAvecReprise(`/api/prestataires?frais=${Date.now()}`);
  const mapped = mapperPrestataires(prestataires);
  _providersCache = mapped;
  _providersCacheTs = Date.now();
  return mapped;
}

export function useProviders() {
  const [providers, setProviders] = useState([]);
  const [loading, setLoading]     = useState(true);
  useEffect(() => {
    const cacheValid = _providersCache && (Date.now() - _providersCacheTs < PROVIDERS_CACHE_TTL);
    if (cacheValid) { setProviders(_providersCache); setLoading(false); return; }
    if (!cacheValid) { _providersCachePromise = null; }
    if (!_providersCachePromise) {
      // Une réponse en ERREUR ne devient plus une liste vide mise en mémoire.
      // Le corps d'une erreur (`{ error }`) se lisait comme « aucun
      // prestataire » et restait en cache pour toute la durée de vie de la
      // page : un seul échec passager du serveur, et le catalogue affichait
      // « 0 prestataire » partout jusqu'au rechargement — sans un mot dans la
      // console (recette du 07/10/2026). On réessaie deux fois, et l'échec est
      // journalisé.
      _providersCachePromise = lireJsonAvecReprise("/api/prestataires")
        .then(({ prestataires = [] }) => {
          const mapped = mapperPrestataires(prestataires);
          _providersCache = mapped;
          _providersCacheTs = Date.now();
          return mapped;
        })
        .catch((e) => {
          console.error("[prestataires] liste illisible :", e.message);
          _providersCachePromise = null;
          // Le client est PRÉVENU : sans ce message, chaque secteur affichait
          // « 0 prestataire » comme si la plateforme était vide (relecture
          // du 08/10/2026). Le prochain écran ouvert relance la lecture.
          showToast("La liste des prestataires n'a pas pu être chargée. Réessayez dans un instant ou rechargez la page.", "error");
          return [];
        });
    }
    _providersCachePromise.then(mapped => { setProviders(mapped); setLoading(false); });
  }, []);
  return { providers, loading };
}

// Chargement de Leaflet depuis la copie locale.
//
// La bibliothèque venait d'unpkg.com. Un CDN compromis y exécuterait du code
// arbitraire sur le site — y compris sur admin.alane.fr, qui partage le même
// bundle, avec accès au jeton de session du backoffice.
//
// Les fichiers sont désormais servis par ALANE (`public/leaflet.js` et
// `public/leaflet.css`), et le CSP n'autorise plus aucun script tiers hors
// Stripe. Il n'y a donc plus de repli sur le CDN : il serait bloqué par le CSP,
// et laisser ce chemin donnerait l'illusion d'un filet qui n'existe pas.
const LEAFLET_LOCAL = "/leaflet";

export function loadLeaflet() {
  return new Promise(resolve => {
    if (window.L) { resolve(window.L); return; }

    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = `${LEAFLET_LOCAL}.css`;
    document.head.appendChild(link);

    const script = document.createElement("script");
    script.src = `${LEAFLET_LOCAL}.js`;
    script.onload  = () => resolve(window.L);
    script.onerror = () => {
      console.error(
        `[carte] ${LEAFLET_LOCAL}.js introuvable — la carte ne s'affichera pas. `
        + "Vérifier que public/leaflet.js est bien déployé (voir DOCUMENTATION.md, « Carte »)."
      );
      resolve(null);
    };
    document.head.appendChild(script);
  });
}

export function cityCoords(ville) {
  if (!ville) return null;
  const key = ville.toLowerCase().trim();
  for (const [k, v] of Object.entries(FR_CITY_COORDS)) {
    if (Array.isArray(v) && (key === k || key.startsWith(k))) return v;
  }
  return null;
}

export function LeafletMap({ providers, onNavigate }) {
  const mapRef = useRef(null);
  const instanceRef = useRef(null);

  useEffect(() => {
    let cancelled = false;
    loadLeaflet().then(L => {
      // L vaut null si la bibliothèque n'a pu être chargée d'aucune source :
      // sans ce garde, la carte plantait sur `L.map is not a function`.
      if (cancelled || !L || !mapRef.current || instanceRef.current) return;
      const map = L.map(mapRef.current, { zoomControl: true }).setView([46.603354, 1.8883335], 6);
      instanceRef.current = map;
      L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
        attribution: "© OpenStreetMap",
        maxZoom: 18,
      }).addTo(map);

      providers.forEach(p => {
        const coords = cityCoords(p.ville || p.city);
        if (!coords) return;
        const icon = L.divIcon({
          className: "",
          html: `<div style="background:${p.available?"#10D98F":"#8B8FA8"};color:#fff;border-radius:50%;width:34px;height:34px;display:flex;align-items:center;justify-content:center;font-size:16px;border:2px solid #fff;box-shadow:0 2px 8px rgba(0,0,0,0.4)">${p.avatar}</div>`,
          iconSize: [34, 34],
          iconAnchor: [17, 17],
        });
        const marker = L.marker(coords, { icon }).addTo(map);
        marker.bindPopup(`<div style="font-family:system-ui;min-width:140px"><strong>${p.name}</strong><br/><span style="color:#666;font-size:12px">${p.jobTitle||""}</span><br/><span style="color:#7C6FE0;font-weight:700">${p.hourlyRate}</span><br/><span style="color:${p.available?"#10D98F":"#888"};font-size:12px">${p.available?"● Disponible":"○ Occupé"}</span></div>`);
        marker.on("click", () => { setTimeout(() => onNavigate("profile", p), 300); });
      });
    });
    return () => {
      cancelled = true;
      if (instanceRef.current) { instanceRef.current.remove(); instanceRef.current = null; }
    };
  }, []);

  return (
    <div style={{ borderRadius:14, overflow:"hidden", border:`1px solid ${C.border}`, marginBottom:12 }}>
      <div ref={mapRef} style={{ height:400, width:"100%", background:"#0D1B3E" }} />
      <div style={{ background:"#0D1B3E", padding:"8px 12px", fontSize:11, color:C.textSub }}>
        ● Vert = disponible · ○ Gris = occupé · Cliquer sur un marqueur pour voir le profil
      </div>
    </div>
  );
}

// Cache de géocodage partagé entre les rendus : les prestataires se répartissent
// sur peu de villes distinctes, une seule requête par ville suffit.
const _villeCoordsCache = new Map();
async function coordsVille(ville) {
  if (!ville) return null;
  const cle = String(ville).trim().toLowerCase();
  if (_villeCoordsCache.has(cle)) return _villeCoordsCache.get(cle);
  // Table locale d'abord : instantanée, et elle couvre les grandes villes.
  const locale = cityCoords(ville);
  if (Array.isArray(locale)) {
    const c = { lat: locale[0], lng: locale[1] };
    _villeCoordsCache.set(cle, c);
    return c;
  }
  try {
    const r = await fetch(`https://api-adresse.data.gouv.fr/search/?${new URLSearchParams({ q: cle, limit: "1" })}`);
    const d = await r.json();
    const f = d.features?.[0];
    const c = f ? { lat: f.geometry.coordinates[1], lng: f.geometry.coordinates[0] } : null;
    _villeCoordsCache.set(cle, c);
    return c;
  } catch { _villeCoordsCache.set(cle, null); return null; }
}
const distanceKm = (a, b) => {
  const R = 6371, dLat = (b.lat-a.lat)*Math.PI/180, dLon = (b.lng-a.lng)*Math.PI/180;
  const x = Math.sin(dLat/2)**2 + Math.cos(a.lat*Math.PI/180)*Math.cos(b.lat*Math.PI/180)*Math.sin(dLon/2)**2;
  return R * 2 * Math.atan2(Math.sqrt(x), Math.sqrt(1-x));
};

export function SectorDetailScreen({ sector, onNavigate, clientCoords }) {
  // Masquage des prestataires hors de leur zone d'intervention. Le rayon déclaré
  // était affiché sur la fiche sans jamais filtrer la liste : un client parisien
  // voyait des prestataires niçois. Pré-filtre de confort — le contrôle décisif
  // reste celui de l'écran de réservation, qui connaît l'adresse exacte.
  const [pointRef, setPointRef] = useState(null);
  const [horsZoneIds, setHorsZoneIds] = useState([]);
  const [afficherHorsZone, setAfficherHorsZone] = useState(false);
  const s = sector || SECTORS[0];
  const [selectedJob, setSelectedJob] = useState(null);
  const [urgentMode, setUrgentMode] = useState(false);
  const [filterDispo, setFilterDispo] = useState(false);
  const [filterTarifMax, setFilterTarifMax] = useState(50);
  const [filterNoteMin, setFilterNoteMin] = useState(0);
  const [filterCertified, setFilterCertified] = useState(false);
  const [filterVille, setFilterVille] = useState("all");
  const [sortBy, setSortBy] = useState("rating");
  const [showMap, setShowMap] = useState(false);
  const filterKey = `alane_filters_${s.id}`;
  useEffect(() => {
    try {
      const saved = JSON.parse(sessionStorage.getItem(filterKey)||"{}");
      if(saved.selectedJob!==undefined) setSelectedJob(saved.selectedJob);
      if(saved.filterDispo!==undefined) setFilterDispo(saved.filterDispo);
      if(saved.filterTarifMax!==undefined) setFilterTarifMax(saved.filterTarifMax);
      if(saved.filterNoteMin!==undefined) setFilterNoteMin(saved.filterNoteMin);
      if(saved.filterCertified!==undefined) setFilterCertified(saved.filterCertified);
      if(saved.filterVille!==undefined) setFilterVille(saved.filterVille);
      if(saved.sortBy!==undefined) setSortBy(saved.sortBy);
    } catch(_) {}
  }, []);
  useEffect(() => {
    try {
      sessionStorage.setItem(filterKey, JSON.stringify({ selectedJob, filterDispo, filterTarifMax, filterNoteMin, filterCertified, filterVille, sortBy }));
    } catch(_) {}
  }, [selectedJob, filterDispo, filterTarifMax, filterNoteMin, filterCertified, filterVille, sortBy]);
  const [showFilters, setShowFilters] = useState(false);
  const [jobSearch, setJobSearch] = useState("");
  const [missionDate, setMissionDate] = useState("");
  // Surcoût urgence réglé dans le back-office. `null` tant qu'il n'est pas lu :
  // l'écran affichait 2 € (valeur par défaut) le temps de la lecture, et un
  // client rapide réservait sur ce prix-là. À défaut de réglage lisible, 2 €,
  // la valeur documentée — en le disant dans la console.
  const [surcharge, setSurcharge] = useState(null);
  useEffect(() => {
    supabase.from("platform_settings").select("value").eq("key","urgency_surcharge").single()
      .then(({ data, error }) => {
        const v = Number(data?.value);
        if (data?.value != null && Number.isFinite(v)) { setSurcharge(v); return; }
        console.error("[urgence] surcoût illisible, 2 € par défaut :", error?.message || "réglage absent");
        setSurcharge(2);
      });
  }, []);
  const DAY_NAMES = ["Dimanche","Lundi","Mardi","Mercredi","Jeudi","Vendredi","Samedi"];
  const selectedDay = missionDate ? DAY_NAMES[new Date(missionDate).getDay()] : null;
  // `chargement` : tant que le catalogue n'est pas arrivé, il n'y a « 0
  // prestataire » nulle part. L'écran le disait pourtant, métier par métier —
  // « 0 prestataire · Indisponible », et rien de cliquable —, pendant les deux
  // secondes que prend le catalogue (1 600 Ko pour 1 200 prestataires en
  // recette, le 01/10/2026). Un client pressé repartait.
  const { providers, loading: chargement } = useProviders();


  // Les villes où ce secteur a des prestataires, avec leur effectif.
  const villesDuSecteur = (() => {
    const m = new Map();
    for (const p of providers) {
      if (!exerceSecteur(p, s.id) || !p.ville) continue;
      const cle = cleVille(p.ville);
      if (!cle) continue;
      if (!m.has(cle)) m.set(cle, { libelle: String(p.ville).trim(), n: 0 });
      m.get(cle).n += 1;
    }
    return [...m.entries()].map(([cle, v]) => [cle, v.libelle, v.n])
      .sort((a, b) => a[1].localeCompare(b[1], "fr"));
  })();

  const allServices = (METIERS[s.id]||[]).map(name => {
    const dansLeMetier = providers.filter(p => exerceMetier(p, name)
      && (filterVille === "all" || cleVille(p.ville) === filterVille));
    const count = dansLeMetier.length;
    const availCount = dansLeMetier.filter(p => p.available).length;
    // Le prix du métier part des tarifs RÉELS de ses prestataires — le plus bas,
    // « dès » s'ils diffèrent. Il partait du tarif par défaut du métier : la liste
    // annonçait 17,50 € en urgence, l'écran suivant et la réservation facturaient
    // 18,00 €, le tarif du prestataire. À défaut de prestataire, le tarif par défaut.
    const tarif = METIERS_TARIFS[s.id]?.[name];
    const tarifsReels = dansLeMetier.map(p => Number(p.rateNum)).filter(n => n > 0);
    const base = tarifsReels.length ? Math.min(...tarifsReels) : (tarif ? prixClient(tarif.default, s.id) : 12);
    const des = tarifsReels.length > 1 && Math.max(...tarifsReels) > base;
    const price = urgentMode ? base + (surcharge ?? 0) : base;
    return { name, rate:`${des ? "dès " : ""}${formatMontant(price)} ${mentionTaxe()}/h`, count, availCount, base, price };
  });

  // Point de référence : la position du client si elle est connue, sinon son
  // adresse enregistrée — c'est là que ses prestations ont lieu.
  useEffect(() => {
    if (clientCoords?.lat) { setPointRef(clientCoords); return; }
    let vivant = true;
    supabase.auth.getUser().then(async ({ data }) => {
      const meta = data?.user?.user_metadata || {};
      const lieu = [meta.adresse, meta.ville].filter(Boolean).join(" ") || meta.ville || meta.code_postal;
      const c = await coordsVille(lieu);
      if (vivant && c) setPointRef(c);
    }).catch(() => {});
    return () => { vivant = false; };
  }, [clientCoords]);

  // Détermination des prestataires hors zone, une ville à la fois
  useEffect(() => {
    if (!pointRef) { setHorsZoneIds([]); return; }
    let vivant = true;
    (async () => {
      const hors = [];
      for (const p of providers) {
        if (!p.ville) continue;
        const c = await coordsVille(p.ville);
        if (!vivant) return;
        if (!c) continue;   // ville non géocodable : on ne masque pas
        if (distanceKm(pointRef, c) > (Number(p.zone_km) || 50)) hors.push(p.id);
      }
      if (vivant) setHorsZoneIds(hors);
    })();
    return () => { vivant = false; };
  }, [pointRef, providers]);

  const filteredProviders = providers
    .filter(p => exerceSecteur(p, s.id) && (!selectedJob || exerceMetier(p, selectedJob)))
    .filter(p => filterVille === "all" || cleVille(p.ville) === filterVille)
    .filter(p => !filterDispo || p.available)
    .filter(p => !selectedDay || (p.dispon_jours||[]).includes(selectedDay))
    .filter(p => p.rateNum <= filterTarifMax)
    .filter(p => p.rating >= filterNoteMin)
    .filter(p => !filterCertified || p.plan === "premium" || p.plan === "elite")
    .filter(p => afficherHorsZone || !horsZoneIds.includes(p.id))
    .sort((a,b) => {
      const planDiff = (b.planRank||0) - (a.planRank||0);
      if(planDiff !== 0) return planDiff;
      if(sortBy==="tarif") return a.rateNum - b.rateNum;
      if(sortBy==="distance" && clientCoords) {
        const distOf = p => { const c = cpToCoords(p.code_postal); return c ? haversineKm(clientCoords.lat, clientCoords.lng, c[0], c[1]) : 9999; };
        return distOf(a) - distOf(b);
      }
      return b.rating - a.rating;
    });

  const basePrice = selectedJob
    ? (() => { const t = METIERS_TARIFS[s.id]?.[selectedJob]; return t ? prixClient(t.default, s.id) : 12; })()
    : 0;
  // En urgence, c'est le premier prestataire de la liste qui est réservé : le
  // prix affiché part de SON tarif, comme celui que calcule l'écran de réservation.
  // En urgence, la demande part à UN prestataire : le premier disponible de la
  // liste (et à défaut le premier tout court). Il était pris sans regarder sa
  // disponibilité, alors que l'écran parlait des prestataires disponibles.
  const prestaUrgence = filteredProviders.find(p => p.available) || filteredProviders[0];
  const tarifStandardUrgence = prestaUrgence?.rateNum || basePrice;
  const urgentPrice = tarifStandardUrgence + (surcharge ?? 0);

  // Bouton urgence réutilisable
  const UrgentToggle = ({ showBeforeJob=false }) => (
    <div onClick={()=>setUrgentMode(!urgentMode)} style={{
      background: urgentMode ? C.accent : C.white,
      border: `2px solid ${urgentMode ? C.accent : C.grayLight}`,
      borderRadius:r, padding:"13px 16px",
      marginBottom: showBeforeJob ? 20 : 16,
      cursor:"pointer", display:"flex", alignItems:"center", gap:12,
      transition:"all 0.25s",
      boxShadow: urgentMode ? `0 6px 20px ${C.accent}44` : "0 2px 8px rgba(0,0,0,0.05)",
    }}>
      <span style={{ fontSize:22 }}>🚨</span>
      <div style={{ flex:1 }}>
        <div style={{ fontWeight:800, color:urgentMode?C.white:C.accent, fontSize:14, display:"flex", gap:8, alignItems:"center", flexWrap:"wrap" }}>
          Mode Urgence
          <span style={{
            background: urgentMode ? "rgba(255,255,255,0.25)" : `${C.accent}18`,
            color: urgentMode ? C.white : C.accent,
            borderRadius:6, padding:"1px 8px", fontSize:11, fontWeight:700,
          }}>{surcharge == null ? "…" : `+${formatMontant(surcharge)} ${mentionTaxe()}/h`}</span>
        </div>
        <div style={{ fontSize:12, color:urgentMode?"rgba(255,255,255,0.75)":C.gray, marginTop:2 }}>
          {urgentMode
            ? "Actif — le 1er prestataire disponible accepte la prestation"
            : "Prestataire disponible dans l’heure · Surcoût affiché au récapitulatif"}
        </div>
      </div>
      <div style={{ display:"flex", flexDirection:"column", alignItems:"flex-end", gap:4, flexShrink:0 }}>
        <span style={{ fontWeight:700, color:urgentMode?C.white:C.accent, fontSize:11 }}>{urgentMode?"Actif ✓":"Activer"}</span>
        <div style={{ width:40, height:22, borderRadius:11, background:urgentMode?"rgba(255,255,255,0.3)":C.grayLight, position:"relative", transition:"all 0.25s" }}>
          <div style={{ width:18, height:18, borderRadius:"50%", background:urgentMode?C.white:C.gray, position:"absolute", top:2, left:urgentMode?20:2, transition:"left 0.25s", boxShadow:"0 1px 4px rgba(0,0,0,0.2)" }} />
        </div>
      </div>
    </div>
  );

  return (
    <div style={{ minHeight:"100%", background:`linear-gradient(180deg, #0A1628 0%, #0D1B3E 100%)`, paddingBottom:80 }}>

      {/* Header secteur */}
      <div style={{ background:`linear-gradient(135deg,${s.color}88,${s.color}44)`, padding:"48px 22px 24px", borderRadius:"0 0 26px 26px", position:"relative", overflow:"hidden" }}>
        <button onClick={()=>{ onNavigate("catalogue"); }} style={{ background:"rgba(255,255,255,0.3)", border:"none", borderRadius:10, padding:"7px 14px", color:C.white, cursor:"pointer", fontSize:13, marginBottom:14 }}>← Retour</button>
        <div style={{ position:"absolute", right:-10, bottom:-20, fontSize:100, opacity:0.15 }}>{s.banner}</div>
        <div style={{ fontSize:40, marginBottom:8 }}>{s.icon}</div>
        <h2 style={{ color:C.white, fontSize:26, fontWeight:800, margin:"0 0 4px", fontFamily:font.display }}>{s.label}</h2>
        <p style={{ color:"rgba(255,255,255,0.75)", fontSize:14, margin:0 }}>
          {chargement ? "Recherche des prestataires…" : `${providers.filter(p=>p.sector===s.id).length} prestataires · ${providers.filter(p=>p.sector===s.id&&p.available).length} disponibles`} · <strong>Prix {mentionTaxe()}</strong>
        </p>
      </div>

      <div style={{ padding:"20px 18px" }}>

        {/* ── PAS DE MÉTIER SÉLECTIONNÉ ── */}
        {!selectedJob && <>
          {/* Bouton urgence AVANT le choix du métier */}
          <UrgentToggle showBeforeJob={true} />

          <h4 style={{ margin:"0 0 12px", color:C.text, fontWeight:800 }}>Choisissez un métier pour commander</h4>
          <div style={{ position:"relative", marginBottom:14 }}>
            <span style={{ position:"absolute", left:13, top:"50%", transform:"translateY(-50%)", fontSize:15, opacity:0.5 }}>🔍</span>
            <input
              type="text"
              placeholder="Rechercher un métier…"
              value={jobSearch}
              onChange={e=>setJobSearch(e.target.value)}
              style={{ width:"100%", padding:"11px 14px 11px 40px", borderRadius:r, border:`1px solid ${C.border}`, fontSize:14, fontFamily:"inherit", color:C.text, background:"#112240", outline:"none", boxSizing:"border-box" }}
            />
            {jobSearch && (
              <button onClick={()=>setJobSearch("")} style={{ position:"absolute", right:12, top:"50%", transform:"translateY(-50%)", background:"none", border:"none", color:C.textSub, cursor:"pointer", fontSize:16, lineHeight:1 }}>×</button>
            )}
          </div>

          {(jobSearch ? allServices.filter(s => correspondRecherche(s.name, jobSearch)) : allServices).map((svc,i) => (
            <div key={i} onClick={()=>svc.availCount>0 && setSelectedJob(svc.name)} style={{
              background:"#0D1B3E", borderRadius:r, padding:"14px 16px", marginBottom:8,
              display:"flex", alignItems:"center", boxShadow:"0 2px 12px rgba(0,0,0,0.4)",
              cursor:svc.availCount>0?"pointer":"default", opacity:svc.count===0&&!chargement?0.5:1,
              transition:"transform 0.15s",
              border:`1.5px solid ${urgentMode && svc.availCount>0 ? C.accent+"44" : "transparent"}`,
            }}
              onMouseEnter={e=>{ if(svc.availCount>0) e.currentTarget.style.transform="translateX(4px)"; }}
              onMouseLeave={e=>e.currentTarget.style.transform="translateX(0)"}
            >
              <div style={{ flex:1 }}>
                <div style={{ fontWeight:700, color:C.text, fontSize:14 }}>{svc.name}</div>
                <div style={{ display:"flex", gap:8, marginTop:3, alignItems:"center", flexWrap:"wrap" }}>
                  <span style={{ color:urgentMode?C.accent:C.violet, fontWeight:700, fontSize:12 }}>{svc.rate}</span>
                  {urgentMode && <span style={{ color:C.textSub, fontSize:11, textDecoration:"line-through" }}>{formatMontant(svc.base)}</span>}
                  {!chargement && <span style={{ color:C.textSub, fontSize:11 }}>· {svc.count} prestataire{svc.count>1?"s":""} ({svc.availCount} dispo)</span>}
                </div>
              </div>
              <div style={{ display:"flex", flexDirection:"column", alignItems:"flex-end", gap:6 }}>
                <Badge color={chargement?C.gray:svc.availCount>0?C.success:C.gray} small>{chargement?"Chargement…":svc.availCount>0?"Disponible":"Indisponible"}</Badge>
                {svc.availCount>0 && <span style={{ fontSize:11, color:urgentMode?C.accent:C.violet, fontWeight:700 }}>Voir {svc.availCount} →</span>}
              </div>
            </div>
          ))}
        </>}

        {/* ── MÉTIER SÉLECTIONNÉ ── */}
        {selectedJob && <>

          {/* Lien retour */}
          <div onClick={()=>{ setSelectedJob(null); setUrgentMode(false); setShowFilters(false); }} style={{ display:"flex", alignItems:"center", gap:6, color:C.violet, fontWeight:700, fontSize:13, cursor:"pointer", marginBottom:14 }}>
            ← Tous les métiers
          </div>

          {/* Barre filtres */}
          <div style={{ marginBottom:14 }}>
            <div style={{ display:"flex", gap:8, alignItems:"center", marginBottom:showFilters?12:0 }}>
              <button onClick={()=>setShowFilters(!showFilters)} style={{ flex:1, padding:"10px 14px", borderRadius:r, border:`1.5px solid ${showFilters?s.color:C.border}`, background:showFilters?`${s.color}20`:"rgba(255,255,255,0.04)", color:showFilters?s.color:C.textSub, fontSize:12, fontWeight:600, cursor:"pointer", fontFamily:"inherit", display:"flex", alignItems:"center", gap:6, transition:"all 0.2s" }}>
                🎛️ Filtres {filterDispo||filterNoteMin>0||filterTarifMax<50?<span style={{ background:s.color, color:"#fff", borderRadius:"50%", width:16, height:16, fontSize:10, display:"inline-flex", alignItems:"center", justifyContent:"center", fontWeight:700 }}>!</span>:null}
              </button>
              <select value={sortBy} onChange={e=>setSortBy(e.target.value)} style={{ colorScheme:"dark", flex:1, padding:"10px 10px", borderRadius:r, border:`1.5px solid ${C.border}`, background:"rgba(255,255,255,0.04)", color:C.text, fontSize:12, fontFamily:"inherit", cursor:"pointer" }}>
                <option value="rating">⭐ Par note</option>
                <option value="tarif">💶 Par tarif</option>
                <option value="distance">📍 Par distance</option>
              </select>
            </div>
            {showFilters && (
              <div style={{ background:"#0D1B3E", border:`1px solid ${C.border}`, borderRadius:r, padding:"14px 16px" }}>
                {/* Ville d'intervention. Le rayon déclaré masque déjà les
                    prestataires trop éloignés ; ce filtre sert à viser une
                    ville précise — « je veux quelqu'un de Lyon ». Les villes
                    proposées sont celles où ce secteur a réellement du monde. */}
                {villesDuSecteur.length > 1 && (
                  <div style={{ marginBottom:14 }}>
                    <div style={{ color:C.textSub, fontSize:12, marginBottom:6, fontWeight:600 }}>Ville</div>
                    <select value={filterVille} onChange={e=>setFilterVille(e.target.value)}
                      style={{ width:"100%", padding:"9px 12px", borderRadius:8, border:`1px solid ${filterVille!=="all"?s.color:C.border}`, background:"#0D1B3E", color:C.text, fontSize:13, fontFamily:"inherit", boxSizing:"border-box", outline:"none" }}>
                      <option value="all">📍 Toutes les villes</option>
                      {villesDuSecteur.map(([cle, libelle, n]) => (
                        <option key={cle} value={cle}>{libelle} ({n})</option>
                      ))}
                    </select>
                  </div>
                )}

                <div style={{ marginBottom:14 }}>
                  <div style={{ color:C.textSub, fontSize:12, marginBottom:6, fontWeight:600 }}>Date de la prestation</div>
                  <input type="date" value={missionDate} onChange={e=>setMissionDate(e.target.value)} min={new Date().toISOString().slice(0,10)} placeholder="AAAA-MM-JJ"
                    style={{ width:"100%", padding:"9px 12px", borderRadius:8, border:`1px solid ${C.border}`, background:"#0D1B3E", color:C.text, fontSize:13, fontFamily:"inherit", boxSizing:"border-box" }} />
                  {selectedDay && <div style={{ color:s.color, fontSize:11, fontWeight:700, marginTop:4 }}>📅 {selectedDay} — uniquement les prestataires disponibles ce jour</div>}
                </div>
                <div onClick={()=>setFilterDispo(!filterDispo)} style={{ display:"flex", alignItems:"center", justifyContent:"space-between", marginBottom:14, cursor:"pointer" }}>
                  <span style={{ color:C.text, fontSize:13, fontWeight:600 }}>Disponible maintenant uniquement</span>
                  <div style={{ width:40, height:22, borderRadius:11, background:filterDispo?s.color:"rgba(255,255,255,0.6)", position:"relative", transition:"background 0.2s", flexShrink:0 }}>
                    <div style={{ position:"absolute", top:2, left:filterDispo?20:2, width:18, height:18, borderRadius:"50%", background:"#fff", transition:"left 0.2s" }} />
                  </div>
                </div>
                <div style={{ marginBottom:14 }}>
                  <div style={{ color:C.textSub, fontSize:12, marginBottom:6 }}>Tarif max : <strong style={{ color:s.color }}>{filterTarifMax === 50 ? "Tous" : `${filterTarifMax} €/h`}</strong></div>
                  <input type="range" min={10} max={50} step={1} value={filterTarifMax} onChange={e=>setFilterTarifMax(Number(e.target.value))} style={{ width:"100%", accentColor:s.color }} />
                  <div style={{ display:"flex", justifyContent:"space-between", color:C.textMuted, fontSize:10, marginTop:2 }}><span>10 €/h</span><span>50 €/h</span></div>
                </div>
                <div style={{ marginBottom:14 }}>
                  <div style={{ color:C.textSub, fontSize:12, marginBottom:8 }}>Note minimum</div>
                  <div style={{ display:"flex", gap:8 }}>
                    {[0,3,4,4.5].map(n=>(
                      <button key={n} onClick={()=>setFilterNoteMin(n)} style={{ flex:1, padding:"7px 4px", borderRadius:8, border:`1.5px solid ${filterNoteMin===n?s.color:C.border}`, background:filterNoteMin===n?`${s.color}20`:"transparent", color:filterNoteMin===n?s.color:C.textSub, fontSize:11, fontWeight:filterNoteMin===n?700:400, cursor:"pointer", fontFamily:"inherit" }}>
                        {n===0?"Tous":`${n}★+`}
                      </button>
                    ))}
                  </div>
                </div>
                <div onClick={()=>setFilterCertified(!filterCertified)} style={{ display:"flex", alignItems:"center", justifyContent:"space-between", cursor:"pointer" }}>
                  <span style={{ color:C.text, fontSize:13, fontWeight:600 }}>✓ Certifiés uniquement <span style={{ color:C.textMuted, fontSize:11, fontWeight:400 }}>(Premium & Elite)</span></span>
                  <div style={{ width:40, height:22, borderRadius:11, background:filterCertified?C.violet:"rgba(255,255,255,0.15)", position:"relative", transition:"background 0.2s", flexShrink:0 }}>
                    <div style={{ position:"absolute", top:2, left:filterCertified?20:2, width:18, height:18, borderRadius:"50%", background:"#fff", transition:"left 0.2s" }} />
                  </div>
                </div>
                {(filterDispo||filterNoteMin>0||filterTarifMax<50||missionDate||filterCertified) && (
                  <button onClick={()=>{ setFilterDispo(false); setFilterNoteMin(0); setFilterTarifMax(50); setMissionDate(""); setFilterCertified(false); setFilterVille("all"); }} style={{ width:"100%", marginTop:12, padding:"8px", borderRadius:8, border:`1px solid ${C.border}`, background:"transparent", color:C.textSub, fontSize:12, cursor:"pointer", fontFamily:"inherit" }}>Réinitialiser les filtres</button>
                )}
              </div>
            )}
          </div>

          {/* Bouton broadcast métier sélectionné */}
          <div onClick={()=>onNavigate("mission_request", { ...s, _preselectedJob: selectedJob })} style={{ background:`linear-gradient(135deg,${C.violet}22,${C.indigo}15)`, border:`2px solid ${C.violet}55`, borderRadius:r+4, padding:"16px 18px", marginBottom:14, cursor:"pointer", display:"flex", alignItems:"center", gap:14, transition:"all 0.2s" }}
            onMouseEnter={e=>e.currentTarget.style.borderColor=C.violet}
            onMouseLeave={e=>e.currentTarget.style.borderColor=`${C.violet}55`}
          >
            <div style={{ width:44, height:44, borderRadius:12, background:`${C.violet}25`, display:"flex", alignItems:"center", justifyContent:"center", fontSize:22, flexShrink:0 }}>🚀</div>
            <div style={{ flex:1 }}>
              <div style={{ fontWeight:800, color:C.text, fontSize:14 }}>Ne pas choisir le prestataire</div>
              <div style={{ color:C.textSub, fontSize:12, marginTop:2 }}>Diffusez votre demande · Le premier disponible accepte la prestation</div>
            </div>
            <span style={{ color:C.violet, fontSize:20, fontWeight:300 }}>›</span>
          </div>

          {/* Bouton urgence APRÈS le choix du métier */}
          <UrgentToggle showBeforeJob={false} />

          {/* Récap métier sélectionné */}
          <div style={{ background:urgentMode?`${C.accent}10`:C.offWhite, border:`1.5px solid ${urgentMode?C.accent+"44":C.grayLight}`, borderRadius:12, padding:"12px 14px", marginBottom:16 }}>
            <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center", marginBottom:urgentMode?6:0 }}>
              <div style={{ display:"flex", gap:8, alignItems:"center" }}>
                <span style={{ fontWeight:800, color:C.text, fontSize:14 }}>{selectedJob}</span>
                {urgentMode && <Badge color={C.accent} small>🚨 Urgence</Badge>}
              </div>
              <div style={{ textAlign:"right" }}>
                <div style={{ fontWeight:800, color:urgentMode?C.accent:C.violet, fontSize:14 }}>{formatMontant(urgentMode ? urgentPrice : basePrice)} {mentionTaxe()}/h</div>
                {urgentMode && <div style={{ color:C.textSub, fontSize:11, textDecoration:"line-through" }}>{formatMontant(tarifStandardUrgence)} {mentionTaxe()}/h</div>}
              </div>
            </div>
            {urgentMode && (
              <div style={{ background:`${C.accent}15`, borderRadius:8, padding:"8px 10px", fontSize:12, color:C.text, lineHeight:1.5 }}>
                🚀 <strong>Surcoût urgence : +{formatMontant(surcharge ?? 0)} {mentionTaxe()}/h</strong> — visible et accepté lors du récapitulatif de réservation avant paiement.
              </div>
            )}
          </div>

          {/* ── MODE URGENCE ACTIF → pas de liste ── */}
          {urgentMode ? (
            <div style={{ background:"#0D1B3E", borderRadius:18, padding:"28px 20px", textAlign:"center", boxShadow:"0 4px 24px rgba(0,0,0,0.5)", border:`2px solid ${C.accent}33` }}>
              <div style={{ fontSize:52, marginBottom:12 }}>🚀</div>
              <h3 style={{ color:C.text, fontSize:18, fontWeight:800, margin:"0 0 8px" }}>Réservation urgente</h3>
              <p style={{ color:C.textSub, fontSize:14, lineHeight:1.7, margin:"0 auto 20px", maxWidth:280 }}>
                {/* L'écran annonçait une diffusion à tous les prestataires, « le premier
                    qui accepte assure la prestation ». Ce n'est pas ce qui se passe : la
                    demande part à un seul prestataire, qui a 20 minutes pour répondre. */}
                Votre demande part à <strong style={{ color:C.text }}>{prestaUrgence?.name || "un prestataire disponible"}</strong> en <strong style={{ color:C.text }}>{selectedJob}</strong>, qui a <strong style={{ color:C.accent }}>20 minutes pour accepter</strong>. Sans réponse, elle est proposée à un autre prestataire ou intégralement remboursée.
              </p>

              {/* Détail surcoût */}
              <div style={{ background:`${C.accentGold}15`, border:`1px solid ${C.accentGold}44`, borderRadius:12, padding:"12px 14px", marginBottom:20, textAlign:"left" }}>
                <div style={{ fontWeight:800, color:C.text, fontSize:13, marginBottom:6 }}>💶 Détail du tarif urgence</div>
                {[
                  ["Tarif standard", `${formatMontant(tarifStandardUrgence)} ${mentionTaxe()}/h`],
                  ["Surcoût urgence", `+${formatMontant(surcharge ?? 0)} ${mentionTaxe()}/h`],
                  ["Tarif urgence total", `${formatMontant(urgentPrice)} ${mentionTaxe()}/h`],
                ].map(([l,v],i)=>(
                  <div key={i} style={{ display:"flex", justifyContent:"space-between", padding:"5px 0", borderBottom:i<2?`1px solid ${C.grayLight}`:"none" }}>
                    <span style={{ fontSize:12, color:C.textSub }}>{l}</span>
                    <span style={{ fontSize:12, fontWeight: i===2?800:600, color: i===2?C.accent:C.text }}>{v}</span>
                  </div>
                ))}
                <div style={{ fontSize:11, color:C.textSub, marginTop:6 }}>Le surcoût sera affiché et confirmé avant le paiement.</div>
              </div>

              <Btn full disabled={!prestaUrgence || surcharge == null} onClick={()=>onNavigate("booking", { ...prestaUrgence, urgentMode:true, jobTitle:selectedJob })} style={{ fontSize:15, padding:"16px", marginBottom:10 }}>
                {prestaUrgence ? "🚀 Envoyer la prestation maintenant" : "Aucun prestataire pour ce métier"}
              </Btn>
              <button onClick={()=>setUrgentMode(false)} style={{ background:"none", border:"none", color:C.textSub, fontSize:13, cursor:"pointer", fontFamily:"inherit" }}>
                Annuler — choisir un prestataire manuellement
              </button>
            </div>

          ) : (
            /* ── MODE NORMAL → liste des prestataires ── */
            <>
              {/* Toggle liste / carte */}
              <div style={{ display:"flex", justifyContent:"flex-end", marginBottom:10 }}>
                <div style={{ display:"flex", background:"rgba(255,255,255,0.06)", borderRadius:10, padding:3, border:`1px solid ${C.border}` }}>
                  {[{id:false, label:"📋 Liste"},{id:true, label:"🗺️ Carte"}].map(v => (
                    <button key={String(v.id)} onClick={()=>setShowMap(v.id)} style={{ padding:"6px 14px", borderRadius:8, border:"none", background:showMap===v.id?C.violet:"transparent", color:showMap===v.id?"#fff":C.textSub, fontSize:12, fontWeight:showMap===v.id?700:400, cursor:"pointer", fontFamily:"inherit", transition:"all 0.15s" }}>{v.label}</button>
                  ))}
                </div>
              </div>

              {/* Vue carte */}
              {showMap && <LeafletMap providers={filteredProviders} onNavigate={onNavigate} />}

              {/* Prestataires masqués pour cause de zone : jamais en silence, sinon
                  le client cherche un prestataire qu'il avait vu la veille. */}
              {!afficherHorsZone && horsZoneIds.length > 0 && (
                <div style={{ background:"rgba(124,111,224,0.08)", border:`1px solid ${C.violet}33`, borderRadius:r, padding:"11px 14px", marginBottom:12, display:"flex", alignItems:"center", justifyContent:"space-between", gap:10 }}>
                  <span style={{ color:C.textSub, fontSize:12, lineHeight:1.5 }}>
                    📍 {horsZoneIds.length} prestataire{horsZoneIds.length > 1 ? "s" : ""} masqué{horsZoneIds.length > 1 ? "s" : ""} — hors de {horsZoneIds.length > 1 ? "leur" : "sa"} zone d'intervention
                  </span>
                  <button onClick={()=>setAfficherHorsZone(true)}
                    style={{ flexShrink:0, background:"transparent", border:`1px solid ${C.violet}66`, borderRadius:8, padding:"6px 11px", color:C.violet, fontSize:11, fontWeight:700, cursor:"pointer", fontFamily:"inherit" }}>
                    Afficher
                  </button>
                </div>
              )}
              {afficherHorsZone && horsZoneIds.length > 0 && (
                <div style={{ color:C.textMuted, fontSize:11, marginBottom:12, textAlign:"center" }}>
                  Prestataires hors zone inclus — ils pourront refuser le déplacement.{" "}
                  <button onClick={()=>setAfficherHorsZone(false)} style={{ background:"none", border:"none", color:C.violet, fontSize:11, fontWeight:700, cursor:"pointer", fontFamily:"inherit", textDecoration:"underline" }}>Masquer</button>
                </div>
              )}

              {/* Vue liste */}
              {!showMap && (filteredProviders.length === 0 ? (
                <div style={{ background:"#0D1B3E", borderRadius:r, padding:"24px", textAlign:"center", border:`1px solid ${C.border}` }}>
                  <div style={{ fontSize:32, marginBottom:8 }}>😔</div>
                  <div style={{ fontWeight:700, color:C.text, marginBottom:4 }}>Aucun prestataire disponible</div>
                  <div style={{ color:C.textSub, fontSize:13 }}>Revenez plus tard ou activez le mode urgence</div>
                </div>
              ) : filteredProviders.map(p => {
                const hasCv = !!p.a_cv;
                return (
                  <div key={p.id} style={{
                    background:"#0D1B3E", borderRadius:r, marginBottom:11,
                    border:`1px solid ${C.border}`,
                    opacity: p.available ? 1 : 0.6,
                    overflow:"hidden",
                  }}
                    className="card-hover"
                  >
                    {/* Infos principales */}
                    <div onClick={()=>onNavigate("profile", p)} style={{ padding:"14px", display:"flex", gap:12, alignItems:"center", cursor:"pointer" }}>
                      <div style={{ width:52, height:52, borderRadius:r, background:`${p.color}22`, display:"flex", alignItems:"center", justifyContent:"center", fontSize:26, flexShrink:0, position:"relative" }}>
                        {p.avatar}
                        {p.available && <div style={{ position:"absolute", bottom:1, right:1, width:12, height:12, borderRadius:"50%", background:C.success, border:`2px solid #0D1B3E` }} />}
                      </div>
                      <div style={{ flex:1 }}>
                        <div style={{ display:"flex", gap:6, alignItems:"center", marginBottom:2 }}>
                          <span style={{ fontWeight:700, color:C.text, fontSize:14 }}>{p.name}</span>
                          {p.plan==="elite"   && <span style={{ fontSize:10, fontWeight:700, color:"#F0B429", background:"#F0B42918", borderRadius:6, padding:"1px 6px" }}>👑 Elite</span>}
                          {p.plan==="premium" && <span style={{ fontSize:10, fontWeight:700, color:"#7C6FE0", background:"#7C6FE018", borderRadius:6, padding:"1px 6px" }}>✓ Certifié</span>}
                          {hasCv && <Badge color={C.violet} small>Parcours</Badge>}
                        </div>
                        <div style={{ color:C.textSub, fontSize:12, marginBottom:3 }}>
                          {metierDansSecteur(p, s.id)}
                          {p.ville ? <span style={{ opacity:0.7 }}> · 📍 {p.ville}</span> : null}
                        </div>
                        <div style={{ display:"flex", gap:5, alignItems:"center" }}>
                          <Stars rating={p.rating} size={12}/>
                          <span style={{ color:C.textSub, fontSize:11 }}>{(()=>{ if(clientCoords && p.code_postal){ const coords=cpToCoords(p.code_postal); if(coords){ const km=haversineKm(clientCoords.lat,clientCoords.lng,coords[0],coords[1]); return `🚗 ${travelTimeStr(km)} · ${km} km`; } } return p.distance||"—"; })()}</span>
                        </div>
                      </div>
                      <div style={{ textAlign:"right", flexShrink:0 }}>
                        <div style={{ color:C.violet, fontWeight:800, fontSize:13 }}>{p.hourlyRate}</div>
                        <div style={{ marginTop:4, fontSize:11, fontWeight:600, color:p.available?C.success:C.textMuted }}>
                          {p.available ? "● Dispo" : "○ Occupé"}
                        </div>
                      </div>
                    </div>

                    {/* Boutons actions */}
                    <div style={{ display:"flex", gap:0, borderTop:`1px solid ${C.border}` }}>
                      {hasCv && (
                        <button onClick={()=>onNavigate("cv", p)} style={{ flex:1, padding:"10px", background:"transparent", border:"none", borderRight:`1px solid ${C.border}`, color:C.violet, fontWeight:600, fontSize:12, cursor:"pointer", fontFamily:"inherit", display:"flex", alignItems:"center", justifyContent:"center", gap:5 }}>
                          📄 Voir le parcours
                        </button>
                      )}
                      <button onClick={()=>onNavigate("profile", p)} style={{ flex:1, padding:"10px", background:"transparent", border:"none", borderRight: p.available ? `1px solid ${C.border}` : "none", color:C.textSub, fontWeight:600, fontSize:12, cursor:"pointer", fontFamily:"inherit", display:"flex", alignItems:"center", justifyContent:"center", gap:5 }}>
                        👤 Profil
                      </button>
                      {p.available && (
                        <button onClick={()=>onNavigate("booking", p)} style={{ flex:1, padding:"10px", background:`${C.violet}15`, border:"none", color:C.violet, fontWeight:700, fontSize:12, cursor:"pointer", fontFamily:"inherit", display:"flex", alignItems:"center", justifyContent:"center", gap:5 }}>
                          📅 Réserver
                        </button>
                      )}
                    </div>
                  </div>
                );
              }))}
            </>
          )}

          {/* Note sur les taxes */}
          <div style={{ background:C.bg, border:`1px solid ${C.border}`, borderRadius:10, padding:"10px 14px", marginTop:8, fontSize:11, color:C.textSub, textAlign:"center" }}>
            💡 {mentionTaxe() === "TTC" ? <>Prix <strong>toutes taxes comprises (TTC)</strong> : le montant affiché est celui que vous payez.</> : <>Prix <strong>hors taxes (HT)</strong> : aucune TVA n'est ajoutée à la réservation.</>}
          </div>
        </>}

      </div>
    </div>
  );
}

export function SearchFiltersScreen({ onNavigate }) {
  const [search,setSearch]=useState("");
  const [ratingMin,setRatingMin]=useState(0);
  const [tarifMax,setTarifMax]=useState(50);
  const [dispoNow,setDispoNow]=useState(false);
  const [ville,setVille]=useState("");
  const [showFilters,setShowFilters]=useState(false);
  const [favs,setFavs]=useState([]);
  const [favUserId,setFavUserId]=useState(null);
  const { providers, loading } = useProviders();

  useEffect(()=>{
    supabase.auth.getUser().then(({data})=>{
      const uid=data?.user?.id; if(!uid) return;
      setFavUserId(uid);
      supabase.from("favorites").select("provider_id").eq("user_id",uid)
        .then(({data:fd})=>{ if(fd) setFavs(fd.map(f=>f.provider_id)); });
    });
  },[]);

  const toggleFavSearch = async (pid) => {
    if(!favUserId) return;
    const isFav = favs.includes(pid);
    if(isFav) {
      await supabase.from("favorites").delete().eq("user_id",favUserId).eq("provider_id",pid);
      setFavs(f=>f.filter(id=>id!==pid));
    } else {
      await supabase.from("favorites").upsert({user_id:favUserId,provider_id:pid});
      setFavs(f=>[...f,pid]);
    }
  };

  // Les villes réellement représentées, triées, sans doublon de casse.
  const villesDisponibles = [...new Set(
    providers.map(p => (p.ville || "").trim()).filter(Boolean)
  )].sort((a, b) => a.localeCompare(b, "fr"));

  const filtered = providers.filter(p=>{
    if (search) {
      // `correspondRecherche` plutôt qu'un `includes` sur le texte brut : les
      // libellés en écriture inclusive — « Hôte(sse) de caisse », « Serveur(se) »
      // — ne répondaient à AUCUNE des deux formes que l'on tape réellement.
      // Tous les métiers déclarés, pas seulement le premier : chercher
      // « cariste » ne trouvait pas un prestataire dont c'est le second métier.
      const champs = [p.name, p.prenom, p.nom, p.jobTitle,
                      ...(p.metiers||[]).map(e => e.metier).filter(Boolean),
                      ...(p.skills||[])].filter(Boolean);
      // La ville et le code postal, eux, n'ont pas de terminaison inclusive :
      // une comparaison littérale normalisée y suffit, et fait correspondre
      // « Saint-Étienne » à « saint etienne ».
      const lieu = cleVille([p.ville, p.code_postal].filter(Boolean).join(" "));
      const trouve = champs.some(f => correspondRecherche(f, search))
                  || (lieu && lieu.includes(cleVille(search)));
      if (!trouve) return false;
    }
    if(p.rating < ratingMin) return false;
    if(p.rateNum > tarifMax) return false;
    if(dispoNow && !p.available) return false;
    if(ville && cleVille(p.ville) !== cleVille(ville)) return false;
    return true;
  }).sort((a,b) => (b.planRank||0) - (a.planRank||0));

  return (
    <div style={{ minHeight:"100%", background:`linear-gradient(180deg, #0A1628 0%, #0D1B3E 100%)`, paddingBottom:80 }}>
      <div style={{ background:"linear-gradient(135deg, #0A1628, #162547)", padding:"48px 22px 22px", borderRadius:"0 0 26px 26px" }}>
        <h2 style={{ color:C.white, fontSize:21, fontWeight:800, margin:"0 0 14px", fontFamily:font.display }}>Rechercher</h2>
        <div style={{ position:"relative" }}>
          <span style={{ position:"absolute", left:13, top:"50%", transform:"translateY(-50%)" }}>🔍</span>
          <input value={search} onChange={e=>setSearch(e.target.value)} placeholder="Nom, métier, secteur…" style={{ width:"100%", padding:"13px 44px 13px 40px", borderRadius:13, border:"none", fontSize:14, fontFamily:"inherit", background:"rgba(255,255,255,0.15)", color:C.white, outline:"none", boxSizing:"border-box" }} />
          <button onClick={()=>setShowFilters(!showFilters)} style={{ position:"absolute", right:10, top:"50%", transform:"translateY(-50%)", background:showFilters?C.white:"rgba(255,255,255,0.2)", border:"none", borderRadius:8, padding:"5px 10px", cursor:"pointer", fontSize:12, color:showFilters?C.violet:C.white, fontWeight:700 }}>⚙️</button>
        </div>
      </div>

      {showFilters && (
        <div style={{ background:"#0D1B3E", padding:"16px 18px", borderBottom:`1px solid ${C.border}`, boxShadow:"0 4px 16px rgba(0,0,0,0.08)" }}>
          <div style={{ display:"flex", justifyContent:"space-between", marginBottom:14 }}>
            <span style={{ fontWeight:800, color:C.text, fontSize:14 }}>Filtres</span>
            <button onClick={()=>{setRatingMin(0);setTarifMax(50);setDispoNow(false);setVille("");}} style={{ background:"none", border:"none", color:C.violet, fontWeight:700, fontSize:12, cursor:"pointer" }}>Réinitialiser</button>
          </div>
          <div style={{ marginBottom:12 }}>
            <label style={{ fontSize:12, color:C.textSub, fontWeight:600 }}>Note minimum : {ratingMin > 0 ? `${ratingMin}★` : "Toutes"}</label>
            <div style={{ display:"flex", gap:6, marginTop:6 }}>
              {[0,4,4.5,4.8].map(r=><button key={r} onClick={()=>setRatingMin(r)} style={{ padding:"6px 12px", borderRadius:20, border:"none", cursor:"pointer", background:ratingMin===r?C.violet:C.grayLight, color:ratingMin===r?C.white:C.text, fontSize:12, fontWeight:ratingMin===r?700:500, fontFamily:"inherit" }}>{r===0?"Toutes":`${r}+★`}</button>)}
            </div>
          </div>
          <div style={{ marginBottom:12 }}>
            <label style={{ fontSize:12, color:C.textSub, fontWeight:600 }}>Tarif max : {tarifMax} €/h</label>
            <input type="range" min={10} max={50} value={tarifMax} onChange={e=>setTarifMax(+e.target.value)} style={{ width:"100%", marginTop:6, accentColor:C.violet }} />
          </div>
          {/* Filtre par ville — annoncé par le tutoriel depuis toujours, et
              absent de l'écran. La liste est construite à partir des
              prestataires réellement affichables : on ne propose donc jamais
              une ville qui ne renverrait aucun résultat. */}
          {villesDisponibles.length > 0 && (
            <div style={{ marginBottom:12 }}>
              <label style={{ fontSize:12, color:C.textSub, fontWeight:600 }}>Ville</label>
              <select value={ville} onChange={e=>setVille(e.target.value)}
                style={{ width:"100%", marginTop:6, padding:"9px 12px", borderRadius:10, border:`1px solid ${C.border}`, background:"rgba(255,255,255,0.06)", color:C.text, fontSize:13, fontFamily:"inherit" }}>
                <option value="">Toutes les villes</option>
                {villesDisponibles.map(v => <option key={v} value={v}>{v}</option>)}
              </select>
            </div>
          )}

          <div style={{ display:"flex", gap:10 }}>
            <button onClick={()=>setDispoNow(!dispoNow)} style={{ flex:1, padding:"10px", borderRadius:12, border:`2px solid ${dispoNow?C.success:C.grayLight}`, background:dispoNow?`${C.success}15`:C.white, color:dispoNow?C.success:C.gray, fontWeight:700, fontSize:13, cursor:"pointer", fontFamily:"inherit" }}>● Dispo maintenant</button>
          </div>
        </div>
      )}

      <div style={{ padding:"14px 18px" }}>
        <p style={{ color:C.textSub, fontSize:12, marginBottom:14 }}>{filtered.length} prestataire(s) trouvé(s)</p>
        {filtered.map(p=>(
          <div key={p.id} style={{ background:"#0D1B3E", borderRadius:18, padding:"16px", marginBottom:12, boxShadow:"0 4px 20px rgba(0,0,0,0.5)", cursor:"pointer" }}>
            <div style={{ display:"flex", gap:12, marginBottom:10 }}>
              <div onClick={()=>onNavigate("profile",p)} style={{ width:56, height:56, borderRadius:17, background:`${p.color}22`, display:"flex", alignItems:"center", justifyContent:"center", fontSize:28, flexShrink:0, overflow:"hidden" }}>
                {p.photo_url ? <img src={p.photo_url} alt={p.name} style={{ width:"100%", height:"100%", objectFit:"cover" }} /> : p.avatar}
              </div>
              <div style={{ flex:1 }} onClick={()=>onNavigate("profile",p)}>
                <div style={{ display:"flex", justifyContent:"space-between", alignItems:"flex-start" }}>
                  <div>
                    <div style={{ display:"flex", gap:5, alignItems:"center", marginBottom:1 }}>
                      <div style={{ fontWeight:800, color:C.text, fontSize:15 }}>{p.name}</div>
                      {p.plan==="elite"   && <span style={{ fontSize:10, fontWeight:700, color:"#F0B429", background:"#F0B42918", borderRadius:6, padding:"1px 6px" }}>👑 Elite</span>}
                      {p.plan==="premium" && <span style={{ fontSize:10, fontWeight:700, color:"#7C6FE0", background:"#7C6FE018", borderRadius:6, padding:"1px 6px" }}>✓ Certifié</span>}
                    </div>
                    <div style={{ color:C.textSub, fontSize:12 }}>{p.role}</div>
                  </div>
                  <div style={{ textAlign:"right" }}><div style={{ color:C.violet, fontWeight:800, fontSize:14 }}>{p.hourlyRate}</div><div style={{ fontSize:11, color:p.available?C.success:C.accent, fontWeight:600 }}>{p.available?"● Dispo":"○ Occupé"}</div></div>
                </div>
                <div style={{ marginTop:3, display:"flex", gap:6, alignItems:"center" }}><Stars rating={p.rating} /><span style={{ color:C.textSub, fontSize:11 }}>{p.rating} · {p.distance} · {p.responseTime}</span></div>
              </div>
            </div>
            <div style={{ display:"flex", gap:6, flexWrap:"wrap", marginBottom:10 }}>
              {(p.skills||[]).slice(0,3).map(sk=><Badge key={sk} color={p.color} small>{sk}</Badge>)}
            </div>
            <div style={{ display:"flex", gap:8 }}>
              <button onClick={()=>toggleFavSearch(p.id)} style={{ padding:"9px 14px", borderRadius:12, border:`2px solid ${favs.includes(p.id)?C.accent:C.grayLight}`, background:favs.includes(p.id)?`${C.accent}15`:C.white, cursor:"pointer", fontSize:16 }}>{favs.includes(p.id)?"❤️":"🤍"}</button>
              {p.available && <button onClick={()=>onNavigate("profile",p)} style={{ flex:1, padding:"9px", borderRadius:12, border:"none", background:`linear-gradient(135deg,${C.violet},${C.indigo})`, color:C.white, fontWeight:700, fontSize:13, cursor:"pointer", fontFamily:"inherit" }}>Réserver →</button>}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export function CVScreen({ provider, onBack, onNavigate }) {
  const p = provider;
  const lu = useCv(p);
  if (!p) return null;
  const cvBrut = lu.cv;
  // Un CV jamais rempli est enregistré comme objet vide (presta-screens.jsx:1163),
  // et un objet vide est « vrai » en JavaScript : le garde-fou ci-dessous le
  // laissait passer, puis l'affichage plantait sur cv.experiences.map.
  // On normalise les listes et on ne considère le CV présent que s'il a du contenu.
  const experiences = Array.isArray(cvBrut?.experiences) ? cvBrut.experiences : [];
  const formations  = Array.isArray(cvBrut?.formations)  ? cvBrut.formations  : [];
  const langues     = Array.isArray(cvBrut?.langues)     ? cvBrut.langues     : [];
  const cv = cvBrut && (cvBrut.titre || cvBrut.accroche || cvBrut.permis
    || experiences.length || formations.length || langues.length) ? cvBrut : null;

  if(!cv) return (
    <div style={{ minHeight:"100%", background:`linear-gradient(180deg,#0A1628,#0D1B3E)`, display:"flex", flexDirection:"column", alignItems:"center", justifyContent:"center", padding:32, textAlign:"center" }}>
      <div style={{ fontSize:60, marginBottom:16 }}>📄</div>
      <h3 style={{ color:C.text, fontSize:18, fontWeight:700, margin:"0 0 10px", fontFamily:font.display }}>{lu.statut === "chargement" ? "Chargement du parcours…" : "Parcours non disponible"}</h3>
      <p style={{ color:C.textSub, fontSize:14, lineHeight:1.7, maxWidth:260, margin:"0 auto 28px" }}>
        {lu.statut === "erreur" ? lu.erreur
          : lu.statut === "chargement" ? ""
          : `${p.name} n'a pas encore renseigné son parcours professionnel sur ALANE.`}
      </p>
      <Btn onClick={onBack} variant="ghost">← Retour au profil</Btn>
    </div>
  );

  return (
    <div style={{ minHeight:"100%", background:`linear-gradient(180deg,#0A1628,#0D1B3E)`, paddingBottom:40 }}>

      {/* Header */}
      <div style={{ background:`linear-gradient(135deg,${p.color}55,${p.color}22)`, padding:"52px 22px 28px", position:"relative", overflow:"hidden" }}>
        <div style={{ position:"absolute", top:-40, right:-40, width:200, height:200, borderRadius:"50%", background:`${p.color}15`, pointerEvents:"none" }} />
        <button onClick={onBack} style={{ background:"rgba(255,255,255,0.15)", border:"none", borderRadius:10, padding:"7px 14px", color:C.white, cursor:"pointer", fontSize:13, marginBottom:18 }}>← Retour</button>
        <div style={{ display:"flex", gap:14, alignItems:"center", marginBottom:16 }}>
          <div style={{ width:60, height:60, borderRadius:18, background:`${p.color}44`, display:"flex", alignItems:"center", justifyContent:"center", fontSize:30, border:"2px solid rgba(255,255,255,0.2)" }}>{p.avatar}</div>
          <div>
            <h2 style={{ color:C.white, fontSize:20, fontWeight:700, margin:"0 0 3px", fontFamily:font.display }}>{p.name}</h2>
            <p style={{ color:"rgba(255,255,255,0.7)", fontSize:13, margin:0 }}>{cv.titre}</p>
          </div>
        </div>
        <div style={{ display:"flex", gap:8, flexWrap:"wrap" }}>
          <Badge color="rgba(255,255,255,0.9)" small>⭐ {p.rating}/5</Badge>
          <Badge color="rgba(255,255,255,0.9)" small>📋 {p.missions} prestations</Badge>
          <Badge color="rgba(255,255,255,0.9)" small>🕐 {p.experience}</Badge>
        </div>
      </div>

      <div style={{ padding:"20px 18px" }}>

        {/* Accroche */}
        <div style={{ background:"#0D1B3E", border:`1px solid ${C.border}`, borderRadius:r, padding:"16px", marginBottom:14 }}>
          <div style={{ display:"flex", gap:8, alignItems:"center", marginBottom:10 }}>
            <div style={{ width:28, height:28, borderRadius:8, background:`${C.violet}20`, display:"flex", alignItems:"center", justifyContent:"center", fontSize:14 }}>👤</div>
            <span style={{ fontWeight:700, color:C.text, fontSize:14 }}>Profil</span>
          </div>
          <p style={{ color:C.textSub, fontSize:13, lineHeight:1.7, margin:0 }}>{cv.accroche}</p>
        </div>

        {/* Expériences — masquées si le prestataire n'en a saisi aucune */}
        {experiences.length > 0 && (
        <div style={{ background:"#0D1B3E", border:`1px solid ${C.border}`, borderRadius:r, padding:"16px", marginBottom:14 }}>
          <div style={{ display:"flex", gap:8, alignItems:"center", marginBottom:14 }}>
            <div style={{ width:28, height:28, borderRadius:8, background:`${C.violet}20`, display:"flex", alignItems:"center", justifyContent:"center", fontSize:14 }}>💼</div>
            <span style={{ fontWeight:700, color:C.text, fontSize:14 }}>Expériences professionnelles</span>
          </div>
          {experiences.map((e,i) => (
            <div key={i} style={{ paddingBottom:i<experiences.length-1?16:0, marginBottom:i<experiences.length-1?16:0, borderBottom:i<cv.experiences.length-1?`1px solid ${C.border}`:"none", position:"relative", paddingLeft:18 }}>
              {/* Timeline dot */}
              <div style={{ position:"absolute", left:0, top:4, width:8, height:8, borderRadius:"50%", background:C.violet, boxShadow:`0 0 8px ${C.violet}88` }} />
              {i < experiences.length-1 && (
                <div style={{ position:"absolute", left:3, top:12, width:2, height:"calc(100% - 8px)", background:`${C.violet}30` }} />
              )}
              <div style={{ fontWeight:700, color:C.text, fontSize:13 }}>{e.poste}</div>
              <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center", margin:"3px 0 6px" }}>
                <span style={{ color:C.violet, fontSize:12, fontWeight:600 }}>{e.entreprise}</span>
                <span style={{ color:C.textMuted, fontSize:11, background:"rgba(255,255,255,0.05)", padding:"2px 8px", borderRadius:6 }}>{e.periode}</span>
              </div>
              <p style={{ color:C.textSub, fontSize:12, margin:0, lineHeight:1.6 }}>{e.desc}</p>
            </div>
          ))}
        </div>
        )}

        {/* Formations — masquées si le prestataire n'en a saisi aucune */}
        {formations.length > 0 && (
        <div style={{ background:"#0D1B3E", border:`1px solid ${C.border}`, borderRadius:r, padding:"16px", marginBottom:14 }}>
          <div style={{ display:"flex", gap:8, alignItems:"center", marginBottom:14 }}>
            <div style={{ width:28, height:28, borderRadius:8, background:`${C.accentGold}20`, display:"flex", alignItems:"center", justifyContent:"center", fontSize:14 }}>🎓</div>
            <span style={{ fontWeight:700, color:C.text, fontSize:14 }}>Formations & Diplômes</span>
          </div>
          {formations.map((f,i) => (
            <div key={i} style={{ display:"flex", gap:12, alignItems:"flex-start", marginBottom:i<formations.length-1?12:0, paddingBottom:i<cv.formations.length-1?12:0, borderBottom:i<cv.formations.length-1?`1px solid ${C.border}`:"none" }}>
              <div style={{ width:36, height:36, borderRadius:10, background:`${C.accentGold}18`, display:"flex", alignItems:"center", justifyContent:"center", fontSize:16, flexShrink:0 }}>📜</div>
              <div style={{ flex:1 }}>
                <div style={{ fontWeight:700, color:C.text, fontSize:13 }}>{f.diplome}</div>
                <div style={{ color:C.textSub, fontSize:12, marginTop:2 }}>{f.etablissement}</div>
              </div>
              <span style={{ color:C.textMuted, fontSize:11, fontWeight:600, flexShrink:0 }}>{f.annee}</span>
            </div>
          ))}
        </div>
        )}

        {/* Infos complémentaires */}
        <div style={{ background:"#0D1B3E", border:`1px solid ${C.border}`, borderRadius:r, padding:"16px", marginBottom:20 }}>
          <div style={{ display:"flex", gap:8, alignItems:"center", marginBottom:12 }}>
            <div style={{ width:28, height:28, borderRadius:8, background:`${C.success}20`, display:"flex", alignItems:"center", justifyContent:"center", fontSize:14 }}>ℹ️</div>
            <span style={{ fontWeight:700, color:C.text, fontSize:14 }}>Informations</span>
          </div>
          <div style={{ display:"flex", flexDirection:"column", gap:8 }}>
            {langues.length > 0 && (
            <div style={{ display:"flex", gap:10, alignItems:"center" }}>
              <span style={{ fontSize:16 }}>🌍</span>
              <div>
                <div style={{ fontSize:11, color:C.textMuted, fontWeight:600, textTransform:"uppercase", letterSpacing:0.5 }}>Langues</div>
                <div style={{ color:C.text, fontSize:13 }}>{langues.join(" · ")}</div>
              </div>
            </div>
            )}
            {cv.permis && (
            <div style={{ display:"flex", gap:10, alignItems:"center" }}>
              <span style={{ fontSize:16 }}>🚗</span>
              <div>
                <div style={{ fontSize:11, color:C.textMuted, fontWeight:600, textTransform:"uppercase", letterSpacing:0.5 }}>Mobilité</div>
                <div style={{ color:C.text, fontSize:13 }}>{cv.permis}</div>
              </div>
            </div>
            )}
            <div style={{ display:"flex", gap:10, alignItems:"center" }}>
              <span style={{ fontSize:16 }}>💼</span>
              <div>
                <div style={{ fontSize:11, color:C.textMuted, fontWeight:600, textTransform:"uppercase", letterSpacing:0.5 }}>Compétences clés</div>
                <div style={{ display:"flex", flexWrap:"wrap", gap:5, marginTop:4 }}>
                  {(p.skills||[]).map(sk=><Badge key={sk} color={p.color} small>{sk}</Badge>)}
                </div>
              </div>
            </div>
          </div>
        </div>

        <Btn full onClick={()=>onNavigate("booking", p)} style={{ fontSize:15, padding:"16px" }}>📅 Réserver {p.name}</Btn>
      </div>
    </div>
  );
}

export function ProfileScreen({ provider, onNavigate, onBack }) {
  if (!provider) return null;
  const [fav,setFav]=useState(false);
  const [copied,setCopied]=useState(false);
  const [userId,setUserId]=useState(null);
  const [reviews,setReviews]=useState([]);
  const [enriched,setEnriched]=useState(null);

  const p = {
    rating: 0, reviews: 0, distance: "—", available: false,
    jobTitle: "", experience: "—", prestations: "—", responseTime: "—",
    bio: null, langues: [], skills: [], metiers_list: [], a_cv: false,
    avatar: "👷", color: "#7C6FE0", photo_url: null,
    ...provider,
    ...(enriched || {}),
  };
  const cv = p.a_cv;

  useEffect(()=>{
    if (!provider?.id) return;
    // Si les données clés manquent (navigation depuis carte prestation), on les fetche
    if (!provider.hourlyRate && !provider.jobTitle) {
      fetch("/api/prestataires")
        .then(r=>r.json())
        .then(d=>{
          const found = (d.prestataires||[]).find(x=>x.id===provider.id);
          if (!found) return;
          const sectorInfo = SECTORS.find(s=>s.id===found.secteur);
          const rateNum = prixClient(found.tarif_net||12, found.secteur||"divers");
          setEnriched({
            jobTitle:    found.metier    || "",
            hourlyRate:  `${formatMontant(rateNum)} ${mentionTaxe()}/h`,
            rateNum,
            bio:         found.bio       || null,
            langues:     Array.isArray(found.langues) ? found.langues : [],
            skills:      (found.metiers_list||[]).flatMap(m=>(m.certifs||"").split(",").map(c=>c.trim()).filter(Boolean)),
            metiers_list:found.metiers_list||[],
            dispon_jours:found.dispon_jours||[],
            rating:          found.rating         || 0,
            reviews:         found.reviews        || 0,
            missions_count:  found.missions_count || 0,
            references_confirmees: found.references_confirmees || 0,
            available:       found.dispo_immediat !== false && !(found.trial_exhausted && (found.plan_abonnement || "free") === "free"),
            photo_url:   found.photo_url || provider.photo_url || null,
            color:       sectorInfo?.color || provider.color || "#7C6FE0",
            avatar:      sectorInfo?.icon  || provider.avatar || "👷",
            a_cv:        !!found.a_cv,
          });
        })
        .catch(()=>{});
    }
    supabase.auth.getUser().then(({data})=>{
      const uid=data?.user?.id;
      if(!uid) return;
      setUserId(uid);
      supabase.from("favorites").select("id").eq("user_id",uid).eq("provider_id",provider.id).single()
        .then(({data:fd})=>setFav(!!fd));
    });
    supabase.from("ratings").select("rating,comment,created_at").eq("reviewee_provider_id",provider.id).order("created_at",{ascending:false}).limit(10)
      .then(({data:rd})=>{ if(rd) setReviews(rd); });
  },[provider?.id]);
  const toggleFav=async()=>{
    if(!userId) return;
    if(fav) {
      await supabase.from("favorites").delete().eq("user_id",userId).eq("provider_id",p.id);
    } else {
      await supabase.from("favorites").upsert({user_id:userId,provider_id:p.id});
    }
    setFav(!fav);
  };
  const handleShare=()=>{
    const link=`${window.location.origin}?profil=${p.id}`;
    if(navigator.share) {
      navigator.share({ title:p.name, text:`Découvrez le profil de ${p.name} sur ALANE`, url:link });
    } else {
      navigator.clipboard.writeText(link).then(()=>{ setCopied(true); setTimeout(()=>setCopied(false),2000); });
    }
  };
  return (
    <div style={{ minHeight:"100%", background:C.bg, paddingBottom:100 }}>
      <div style={{ background:`linear-gradient(135deg, #0A1628, ${p.color}99)`, padding:"48px 22px 36px" }}>
        <div style={{ display:"flex", justifyContent:"space-between", alignItems:"flex-start", marginBottom:22 }}>
          <button onClick={onBack} style={{ background:"rgba(255,255,255,0.2)", border:"none", borderRadius:10, padding:"7px 13px", color:C.white, cursor:"pointer", fontSize:13 }}>← Retour</button>
          <div style={{ display:"flex", gap:8 }}>
            <button onClick={handleShare} style={{ background:"rgba(255,255,255,0.2)", border:"none", borderRadius:10, padding:"7px 13px", cursor:"pointer", fontSize:13, color:C.white, fontWeight:600 }}>{copied?"✓ Copié !":"🔗 Partager"}</button>
            <button onClick={toggleFav} style={{ background:"rgba(255,255,255,0.2)", border:"none", borderRadius:10, padding:"7px 13px", cursor:"pointer", fontSize:18 }}>{fav?"❤️":"🤍"}</button>
          </div>
        </div>
        <div style={{ display:"flex", gap:16, alignItems:"flex-end", marginBottom:18 }}>
          <div style={{ width:76, height:76, borderRadius:22, background:`${p.color}44`, display:"flex", alignItems:"center", justifyContent:"center", fontSize:38, border:"3px solid rgba(255,255,255,0.25)", position:"relative", overflow:"hidden" }}>
            {p.photo_url
              ? <img src={p.photo_url} alt={p.name} style={{ width:"100%", height:"100%", objectFit:"cover" }} />
              : p.avatar}
            {p.available && <div style={{ position:"absolute", bottom:2, right:2, width:14, height:14, borderRadius:"50%", background:C.success, border:"2px solid white" }} />}
          </div>
          <div>
            <h2 style={{ color:C.white, fontSize:22, fontWeight:800, margin:"0 0 3px" }}>{p.name}</h2>
            <p style={{ color:"rgba(255,255,255,0.7)", margin:"0 0 8px", fontSize:13 }}>{p.jobTitle}</p>
            <Stars rating={p.rating} size={14} /> <span style={{ color:"rgba(255,255,255,0.7)", fontSize:12, marginLeft:5 }}>{p.rating} · {p.reviews} avis · {p.distance}</span>
            {/* Références d'expérience confirmées par écrit à ALANE (09/11/2026). */}
            {p.references_confirmees > 0 && (
              <div style={{ marginTop:7 }}>
                <span title="Un responsable d'une entreprise où ce prestataire a travaillé l'a confirmé à ALANE"
                  style={{ background:"rgba(16,217,143,0.18)", border:"1px solid rgba(16,217,143,0.45)", color:"#10D98F", borderRadius:8, padding:"3px 9px", fontSize:11, fontWeight:700 }}>
                  ✅ {p.references_confirmees} référence{p.references_confirmees > 1 ? "s" : ""} confirmée{p.references_confirmees > 1 ? "s" : ""}
                </span>
              </div>
            )}
          </div>
        </div>
        <div style={{ display:"flex", gap:8 }}>
          {[
            { v: p.missions_count > 0 ? `${p.missions_count}` : "—", l: "Prestations" },
            { v: p.reviews > 0 ? `${p.rating}/5` : "—", l: "Note" },
            { v: p.available ? "Oui" : "Non", l: "Dispo" },
          ].map((s,i)=>(
            <div key={i} style={{ background:"rgba(255,255,255,0.14)", borderRadius:12, padding:"10px 8px", flex:1, textAlign:"center" }}>
              <div style={{ color: i===2 ? (p.available ? "#10D98F" : "rgba(255,255,255,0.5)") : C.white, fontWeight:800, fontSize:13 }}>{s.v}</div>
              <div style={{ color:"rgba(255,255,255,0.6)", fontSize:10 }}>{s.l}</div>
            </div>
          ))}
        </div>
      </div>
      <div style={{ padding:"22px 18px" }}>

        {/* Badge quota épuisé */}
        {p.trial_exhausted && (p.plan || "free") === "free" && (
          <div style={{ background:"rgba(242,94,94,0.1)", border:"1px solid rgba(242,94,94,0.35)", borderRadius:14, padding:"13px 16px", marginBottom:14, display:"flex", alignItems:"flex-start", gap:12 }}>
            <span style={{ fontSize:20 }}>⛔</span>
            <div>
              <div style={{ color:"#F25E5E", fontWeight:700, fontSize:13, marginBottom:3 }}>Quota mensuel atteint</div>
              <div style={{ color:"rgba(255,255,255,0.6)", fontSize:12, lineHeight:1.6 }}>Ce prestataire a utilisé tous ses jours de prestation gratuits ce mois-ci. Il redevient disponible le 1er du mois prochain, ou en passant sur un plan Premium.</div>
            </div>
          </div>
        )}

        {/* Bouton CV si disponible */}
        {cv && (
          <div onClick={()=>onNavigate("cv",p)} style={{ background:`${C.violet}15`, border:`1px solid ${C.violet}40`, borderRadius:r, padding:"13px 16px", marginBottom:14, cursor:"pointer", display:"flex", alignItems:"center", gap:12, transition:"all 0.2s" }}
            className="card-hover">
            <div style={{ width:40, height:40, borderRadius:11, background:`${C.violet}25`, display:"flex", alignItems:"center", justifyContent:"center", fontSize:20 }}>📄</div>
            <div style={{ flex:1 }}>
              <div style={{ fontWeight:700, color:C.text, fontSize:14 }}>Voir le parcours complet</div>
              <div style={{ color:C.textSub, fontSize:12, marginTop:1 }}>Expériences · Formations · Langues</div>
            </div>
            <span style={{ color:C.violet, fontSize:16, fontWeight:300 }}>›</span>
          </div>
        )}

        {p.bio && (
          <div style={{ background:"#0D1B3E", borderRadius:18, padding:"17px", marginBottom:14, border:`1px solid ${C.border}` }}>
            <h4 style={{ margin:"0 0 10px", color:C.text, fontSize:14, fontWeight:700 }}>À propos</h4>
            <p style={{ color:C.textSub, lineHeight:1.7, margin:0, fontSize:14 }}>{p.bio}</p>
          </div>
        )}
        {p.skills?.length > 0 && (
          <div style={{ background:"#0D1B3E", borderRadius:18, padding:"17px", marginBottom:14, border:`1px solid ${C.border}` }}>
            <h4 style={{ margin:"0 0 10px", color:C.text, fontSize:14, fontWeight:700 }}>Compétences & certifications</h4>
            <div style={{ display:"flex", gap:7, flexWrap:"wrap" }}>{p.skills.map(sk=><Badge key={sk} color={p.color}>{sk}</Badge>)}</div>
          </div>
        )}
        <div style={{ background:"#0D1B3E", borderRadius:18, padding:"17px", marginBottom:14, border:`1px solid ${C.border}` }}>
          <h4 style={{ margin:"0 0 10px", color:C.text, fontSize:14, fontWeight:700 }}>Tarif</h4>
          {p.hourlyRate
            ? <div style={{ fontSize:30, fontWeight:800, color:C.violet }}>{p.hourlyRate}</div>
            : <div style={{ fontSize:16, color:C.textMuted }}>Non renseigné</div>}
          <div style={{ color:C.textSub, fontSize:12, marginTop:2 }}>Taux horaire · Auto-entrepreneur</div>
        </div>
        {/* Métiers, niveau et expérience — le détail, pas un résumé.
            Le profil n'affichait que le métier principal et un niveau valable
            pour tout le compte. Un prestataire expert avec huit ans en propreté
            et débutant depuis six mois en rayon apparaissait « Expert · 8 ans »
            sur les deux : le client choisissait sur une information fausse.
            Chaque métier porte désormais les siennes. */}
        {p.metiers_list?.length > 0 && (
          <div style={{ background:"#0D1B3E", borderRadius:18, padding:"17px", marginBottom:14, border:`1px solid ${C.border}` }}>
            <h4 style={{ margin:"0 0 12px", color:C.text, fontSize:14, fontWeight:700 }}>💼 Métiers et expérience</h4>
            <div style={{ display:"flex", flexDirection:"column", gap:11 }}>
              {p.metiers_list.map((m,i) => {
                const sect = SECTORS.find(x => x.id === m.sector);
                return (
                  <div key={`${m.metier}-${i}`} style={{ display:"flex", gap:11, alignItems:"flex-start", paddingTop: i ? 11 : 0, borderTop: i ? `1px solid ${C.border}` : "none" }}>
                    <div style={{ width:32, height:32, borderRadius:9, background:`${sect?.color || C.violet}22`, display:"flex", alignItems:"center", justifyContent:"center", fontSize:15, flexShrink:0 }}>{sect?.icon || "💼"}</div>
                    <div style={{ flex:1, minWidth:0 }}>
                      <div style={{ color:C.text, fontSize:13.5, fontWeight:700 }}>{m.metier}</div>
                      <div style={{ color:C.textSub, fontSize:11.5, marginTop:2 }}>
                        {m.niveau || "Confirmé"}
                        {m.experienceAns != null && ` · ${m.experienceAns === 0 ? "moins d'un an" : `${m.experienceAns} an${m.experienceAns > 1 ? "s" : ""}`} d'expérience`}
                      </div>
                      {m.certifs && <div style={{ color:C.textMuted, fontSize:11, marginTop:3 }}>🎓 {m.certifs}</div>}
                    </div>
                    {m.tarifNet > 0 && (
                      <div style={{ color:C.violet, fontSize:12.5, fontWeight:800, flexShrink:0, whiteSpace:"nowrap" }}>
                        {formatE(prixClient(m.tarifNet, m.sector || "divers"))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}
        {p.langues?.length > 0 && (
          <div style={{ background:"#0D1B3E", borderRadius:18, padding:"17px", marginBottom:14, border:`1px solid ${C.border}` }}>
            <h4 style={{ margin:"0 0 10px", color:C.text, fontSize:14, fontWeight:700 }}>🌐 Langues</h4>
            <div style={{ display:"flex", gap:7, flexWrap:"wrap" }}>{p.langues.map(l=><Badge key={l} color={C.violet} small>{l}</Badge>)}</div>
          </div>
        )}
        {p.zone_km && (
          <div style={{ background:"#0D1B3E", borderRadius:18, padding:"17px", marginBottom:14, border:`1px solid ${C.border}`, display:"flex", alignItems:"center", gap:12 }}>
            <span style={{ fontSize:22 }}>📍</span>
            <div>
              <div style={{ fontWeight:700, color:C.text, fontSize:14 }}>Rayon d'intervention</div>
              <div style={{ color:C.textSub, fontSize:13, marginTop:2 }}>Intervient jusqu'à <strong style={{ color:C.violet }}>{p.zone_km} km</strong> à la ronde</div>
            </div>
          </div>
        )}

        {p.dispon_jours?.length > 0 && (
          <div style={{ background:"#0D1B3E", borderRadius:18, padding:"17px", marginBottom:14, border:`1px solid ${C.border}` }}>
            <h4 style={{ margin:"0 0 10px", color:C.text, fontSize:14, fontWeight:700 }}>📅 Disponibilités</h4>
            {/* Les jours SEULS induisaient le client en erreur : « Lundi » se lit
                comme « disponible lundi », alors que le prestataire peut n'avoir
                déclaré que le matin. Il réservait l'après-midi, et le
                prestataire refusait. Les plages sont enregistrées dans
                `dispon_jours_creneaux` — autant les montrer. */}
            <div style={{ display:"flex", flexDirection:"column", gap:6 }}>
              {p.dispon_jours.map(j => {
                const plages = (p.dispon_jours_creneaux || {})[j] || [];
                return (
                  <div key={j} style={{ display:"flex", alignItems:"center", gap:8 }}>
                    <span style={{ background:`${C.violet}20`, border:`1px solid ${C.violet}44`, borderRadius:8, padding:"5px 12px", color:C.violet, fontSize:12, fontWeight:600, minWidth:82, textAlign:"center" }}>{j}</span>
                    <span style={{ color:C.textSub, fontSize:12 }}>
                      {plages.length > 0 ? plages.map(c => c.split(" ")[0]).join(" · ") : "toute la journée"}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        )}
        {/* ── Avis clients ── */}
        <div style={{ background:"#0D1B3E", borderRadius:18, padding:"17px", marginBottom:14, border:`1px solid ${C.border}` }}>
          <h4 style={{ margin:"0 0 12px", color:C.text, fontSize:14, fontWeight:700 }}>⭐ Avis clients ({reviews.length})</h4>
          {/* Mentions imposées par l'article L.111-7-2 du Code de la consommation
              et les articles D.111-10 et D.111-11 : elles doivent figurer à
              PROXIMITÉ des avis, là où ils se lisent, et non dans les CGPS.
              Elles disent s'il existe un contrôle, lequel, et ce qui n'est pas
              fait — ne rien dire d'une vérification qu'on ne pratique pas est
              aussi trompeur que la promettre. */}
          <div style={{ background:"rgba(255,255,255,0.04)", border:`1px solid ${C.border}`, borderRadius:12, padding:"10px 12px", marginBottom:12 }}>
            <div style={{ color:C.textSub, fontSize:11, lineHeight:1.6 }}>
              <strong style={{ color:C.text }}>Comment ces avis sont contrôlés.</strong> Seul un client
              ayant réellement commandé et fait exécuter la prestation peut déposer un avis, une seule fois
              par prestation. Les avis ne sont ni sollicités, ni rémunérés, ni achetés. Ils sont publiés
              sans délai, dans leur intégralité, et classés du plus récent au plus ancien ; la date affichée
              est celle du dépôt. Ils sont conservés tant que le profil du prestataire existe.
              <br /><br />
              ALANE ne vérifie pas le contenu d'un avis avant sa publication. Un avis peut être retiré
              après examen s'il est injurieux, diffamatoire, sans rapport avec la prestation ou déposé pour
              nuire — le prestataire évalué en est informé et dispose d'un droit de réponse (CGPS art. 11).
              <br /><br />
              Un doute sur l'authenticité d'un avis ? Écrivez à <strong style={{ color:C.text }}>support@alane.fr</strong> en
              précisant le profil concerné : chaque signalement est examiné.
            </div>
          </div>
          {reviews.length === 0 ? (
            <p style={{ color:C.textSub, fontSize:13, margin:0 }}>Aucun avis pour le moment.</p>
          ) : reviews.map((rv,i)=>(
            <div key={i} style={{ paddingBottom:12, marginBottom:12, borderBottom: i<reviews.length-1?`1px solid ${C.border}`:"none" }}>
              <div style={{ display:"flex", alignItems:"center", gap:8, marginBottom:4 }}>
                <div style={{ display:"flex", gap:2 }}>{[1,2,3,4,5].map(s=><span key={s} style={{ fontSize:12, color: s<=rv.rating?C.accentGold:"rgba(255,255,255,0.2)" }}>★</span>)}</div>
                <span style={{ color:C.textMuted, fontSize:11 }}>{rv.created_at ? new Date(rv.created_at).toLocaleDateString("fr-FR",{month:"short",year:"numeric"}) : ""}</span>
              </div>
              {rv.comment && <p style={{ color:C.textSub, fontSize:13, margin:0, lineHeight:1.6, fontStyle:"italic" }}>"{rv.comment}"</p>}
            </div>
          ))}
        </div>

        {/* ── Actions ── */}
        {p.available && <Btn full onClick={()=>onNavigate("booking",p)} style={{ fontSize:15, padding:"15px" }}>📅 Réserver maintenant</Btn>}
        <div style={{ textAlign:"center", marginTop:10 }}><BoutonSignaler cibleId={p.id} contexte="Fiche d'un prestataire" /></div>
      </div>
    </div>
  );
}

export function BookingScreen({ provider, onNavigate, onBack }) {
  const p = provider;
  const [localUrgent, setLocalUrgent] = useState(false);
  if (!p) return null;
  const isUrgent = p.urgentMode || localUrgent || false;
  const [step,setStep]=useState(1);
  // Venue d'une demande diffusée, la réservation en reprend les termes.
  const prefill = p?.prefill || {};
  const [hours,setHours]=useState(isUrgent ? 4 : (Number(prefill.hours) || 8));
  const [missionType, setMissionType] = useState("single");
  // Série hebdomadaire : chaque semaine est payée à son tour, sur la carte
  // enregistrée, et proposée au même prestataire (api/_recurrence.js).
  const [chaqueSemaine, setChaqueSemaine] = useState(false);
  const [startDate, setStartDate] = useState(prefill.date || "");
  const [endDate, setEndDate] = useState("");
  const [startTime, setStartTime] = useState(prefill.startTime ? String(prefill.startTime).slice(0, 5) : "08:00");
  const [description, setDescription] = useState(prefill.description || "");
  const [adresse, setAdresse]         = useState(prefill.adresse || "");
  const [ville, setVille]             = useState(prefill.ville || "");
  const [cp, setCp]                   = useState("");
  const [instructions, setInstructions] = useState("");
  const [adresseError, setAdresseError] = useState(false);
  const [dateError, setDateError] = useState(false);
  const [availError, setAvailError] = useState("");
  const [tooSoonError, setTooSoonError] = useState(false);
  const [breakMin, setBreakMin] = useState(0);
  const [cvOpen, setCvOpen] = useState(false);
  const cvLu = useCv(p, cvOpen);
  const [showClientContract, setShowClientContract] = useState(false);
  const [clientContractSignedAt, setClientContractSignedAt] = useState(null);
  const [showCgpsFromContract, setShowCgpsFromContract] = useState(false);

  const [walletInfo, setWalletInfo] = useState({ balance: 0, missionsThisMonth: 0 });
  const [savedAddress, setSavedAddress] = useState(null);
  // Contrôle du rayon d'intervention. La fiche annonce « intervient jusqu'à X km »
  // mais rien ne l'appliquait : on pouvait réserver un prestataire de Nice pour
  // une adresse parisienne. Le serveur refuse désormais l'affectation ; on prévient
  // ici avant le paiement plutôt que de laisser l'échec survenir après.
  const [horsZone, setHorsZone] = useState(null);
  // Déclaration d'intervention au bénéfice d'un tiers (CGPS art. 10B). Réservée aux
  // comptes professionnels : c'est chez eux que le schéma de mise à disposition peut
  // apparaître, et leur imposer ces champs oriente la commande vers un livrable
  // plutôt que vers la présence d'une personne — ce qui distingue, en droit, une
  // prestation de services d'une fourniture de main-d'œuvre.
  const [estPro, setEstPro] = useState(false);
  // Le nom du client, pour le contrat.
  //
  // Il s'écrivait « ALANE (plateforme) · Jean Dupont (prestataire) · (client) » :
  // une des trois parties d'un contrat n'était pas nommée. Un document qu'on
  // fait signer électroniquement doit au minimum dire qui signe.
  const [clientNom, setClientNom] = useState("");
  // null tant que le client n'a pas répondu : on ne présume ni l'un ni l'autre.
  const [chezTiers, setChezTiers] = useState(null);
  const [tiersDecl, setTiersDecl] = useState({ beneficiaire:"", service_vendu:"", perimetre:"", livrable:"", organisateur:"" });
  // Adresse de facturation d'un professionnel qui réserve chez un tiers : voir
  // `besoinAdresseFact` plus bas.
  const [adresseProfil, setAdresseProfil] = useState(null);   // null = pas encore lue
  const [adresseFact, setAdresseFact] = useState({ adresse:"", codePostal:"", ville:"" });

  useEffect(() => {
    let vivant = true;
    supabase.auth.getUser().then(({ data }) => {
      if (!vivant) return;
      const mc = data?.user?.user_metadata || {};
      setEstPro((mc.type_compte || "") === "professionnel");
      // Une société signe sous sa raison sociale, un particulier sous son nom.
      setClientNom(mc.societe_nom || `${mc.prenom || ""} ${mc.nom || ""}`.trim());
    }).catch(() => {});
    return () => { vivant = false; };
  }, []);

  // Contrat-cadre Client Professionnel : préalable à toute intervention chez un tiers.
  const [contratCadre, setContratCadre] = useState(undefined);   // undefined = pas encore lu
  const [signataire, setSignataire] = useState("");
  const [qualiteSignataire, setQualiteSignataire] = useState("");
  const [signatureEnCours, setSignatureEnCours] = useState(false);
  const [contratDeplie, setContratDeplie] = useState(false);

  useEffect(() => {
    if (!estPro) return;
    let vivant = true;
    supabase.auth.getUser().then(async ({ data }) => {
      const uid = data?.user?.id;
      if (!uid || !vivant) return;
      const { data: prof, error: errProf } = await supabase.from("profiles").select("contrat_cadre_pro,adresse,code_postal,ville").eq("id", uid).single();
      if (errProf) console.error("[réservation] profil professionnel illisible :", errProf.message);
      if (!vivant) return;
      setContratCadre(prof?.contrat_cadre_pro || null);
      setAdresseProfil(prof ? { adresse: prof.adresse || "", code_postal: prof.code_postal || "", ville: prof.ville || "" } : null);
    }).catch(() => { if (vivant) setContratCadre(null); });
    return () => { vivant = false; };
  }, [estPro]);

  const contratAJour = !!(contratCadre && contratCadre.accepte_le && contratCadre.version === VERSION_CONTRAT_CADRE);

  // Adresse de facturation d'un professionnel qui réserve chez un tiers (22/12/2026).
  // La facture prend l'adresse du profil, sinon celle de la prestation — jamais quand
  // la prestation a lieu chez un tiers : c'est l'adresse du client du client. Sans rue
  // dans le profil, la facture partait sans adresse client (mention obligatoire) et
  // était archivée ainsi. Elle est donc demandée ici, et enregistrée dans le profil.
  const besoinAdresseFact = estPro && chezTiers === true && !!adresseProfil && !adresseProfil.adresse.trim();
  const enregistrerAdresseFacturation = async () => {
    const { data:ud } = await supabase.auth.getUser();
    const uid = ud?.user?.id;
    const valeurs = { adresse: adresseFact.adresse.trim(), code_postal: adresseFact.codePostal.trim(), ville: adresseFact.ville.trim() };
    const { data:lignes, error } = uid
      ? await supabase.from("profiles").update(valeurs).eq("id", uid).select("id")
      : { data:null, error:new Error("session expirée") };
    if (error || !lignes?.length) {
      console.error("[réservation] adresse de facturation non enregistrée :", error?.message || "aucune ligne écrite");
      showToast("Votre adresse de facturation n'a pas pu être enregistrée. Réessayez.", "error");
      return false;
    }
    setAdresseProfil({ adresse: valeurs.adresse, code_postal: valeurs.code_postal, ville: valeurs.ville });
    return true;
  };

  const signerContratCadre = async () => {
    if (signataire.trim().length < 3) { showToast("Indiquez le nom et le prénom du signataire.", "error"); return; }
    setSignatureEnCours(true);
    try {
      const { data: sd } = await supabase.auth.getSession();
      const r = await fetch("/api/missions", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Authorization": `Bearer ${sd?.session?.access_token || ""}` },
        body: JSON.stringify({ action: "accepter_contrat_cadre", version: VERSION_CONTRAT_CADRE, signataire: signataire.trim(), qualite: qualiteSignataire.trim() }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) { showToast(j.error || `Erreur ${r.status}`, "error"); setSignatureEnCours(false); return; }
      setContratCadre(j.contrat || { version: VERSION_CONTRAT_CADRE, accepte_le: new Date().toISOString() });
      showToast("Contrat-cadre accepté.", "success");
    } catch (e) {
      console.error("[contrat-cadre] acceptation impossible :", e?.message);
      showToast(e?.message || "Erreur réseau", "error");
    }
    setSignatureEnCours(false);
  };

  // Réservation chez un tiers : contrat-cadre accepté ET déclaration complète.
  // Hors de ce cas, rien n'est exigé.
  // Un professionnel doit répondre à la question du lieu — c'est elle qui décide de
  // tout le reste, et une absence de réponse ne peut pas valoir « dans mon entreprise ».
  const declarationComplete = !estPro ? true
    : chezTiers === null ? false
    : chezTiers === false ? true
    : (contratAJour
       && ["beneficiaire","service_vendu","perimetre","livrable","organisateur"].every(k => tiersDecl[k].trim())
       && (!besoinAdresseFact || adresseComplete(adresseFact)));
  const [fraisSettings, setFraisSettings] = useState(FRAIS_MER);
  const [launchPhaseBooking, setLaunchPhaseBooking] = useState(isLaunchPhase());
  // Surcoût urgence réglé dans le back-office (2 € HT/h par défaut).
  // `null` tant que le réglage n'est pas lu — même raison que l'écran d'urgence.
  const [surcoutUrgence, setSurcoutUrgence] = useState(null);
  useEffect(() => {
    supabase.auth.getUser().then(({ data }) => {
      if (!data?.user) return;
      supabase.from("profiles").select("cashback_balance,commandes_mois").eq("id", data.user.id).single()
        .then(({ data: prof }) => { if (prof) setWalletInfo({ balance: prof.cashback_balance || 0, missionsThisMonth: prof.commandes_mois || 0 }); });
      const meta = data.user.user_metadata || {};
      if (meta.adresse) setSavedAddress({ adresse: meta.adresse, ville: meta.ville || "", cp: meta.code_postal || "" });
    });
    supabase.from("platform_settings").select("value").eq("key","frais_service").single()
      .then(({ data }) => { if (data?.value) setFraisSettings(data.value); });
    supabase.from("platform_settings").select("value").eq("key","launch_phase").single()
      .then(({ data }) => { if (data?.value != null) setLaunchPhaseBooking(Boolean(data.value)); });
    supabase.from("platform_settings").select("value").eq("key","urgency_surcharge").single()
      .then(({ data, error }) => {
        const v = Number(data?.value);
        if (data?.value != null && Number.isFinite(v)) { setSurcoutUrgence(v); return; }
        console.error("[réservation] surcoût urgence illisible, 2 € par défaut :", error?.message || "réglage absent");
        setSurcoutUrgence(2);
      });
  }, []);


  const baseRate = p?.rateNum || prixClient(p?.tarifNet||14, p?.sector||'divers');
  // Le tarif urgent part du tarif DE CE PRESTATAIRE. Il partait du tarif par
  // défaut du métier, transmis par l'écran d'urgence : un prestataire à 18 €/h
  // dans un métier à 14 €/h était réservé à 16 €/h, sous son propre tarif.
  const tarifHoraire = isUrgent ? baseRate + (surcoutUrgence ?? 0) : baseRate;
  // En urgence, rien ne part tant que le surcoût n'est pas connu : la prestation
  // enregistrerait un tarif faux.
  const surcoutEnAttente = isUrgent && surcoutUrgence == null;

  // Calcul du nombre de jours et total
  const nbJours = (() => {
    if(missionType==="single" || !startDate || !endDate) return 1;
    const d1 = new Date(startDate);
    const d2 = new Date(endDate);
    const diff = Math.ceil((d2 - d1) / (1000*60*60*24)) + 1;
    return diff > 0 ? diff : 1;
  })();

  useEffect(() => {
    setHorsZone(null);
    const lieuPrestation = [adresse, ville].filter(Boolean).join(" ") || ville;
    const lieuPresta = p?.ville;
    const rayonKm = Number(p?.zone_km) || 50;
    if (!lieuPrestation || !lieuPresta) return;
    let vivant = true;
    const geo = (q) => fetch(`https://api-adresse.data.gouv.fr/search/?${new URLSearchParams({ q, limit: "1" })}`)
      .then(r => r.json())
      .then(d => { const f = d.features?.[0]; return f ? { lat: f.geometry.coordinates[1], lon: f.geometry.coordinates[0] } : null; })
      .catch(() => null);
    Promise.all([geo(lieuPresta), geo(lieuPrestation)]).then(([cP, cM]) => {
      if (!vivant || !cP || !cM) return;   // géocodage indisponible : on ne bloque pas
      const R = 6371, dLat = (cM.lat-cP.lat)*Math.PI/180, dLon = (cM.lon-cP.lon)*Math.PI/180;
      const a = Math.sin(dLat/2)**2 + Math.cos(cP.lat*Math.PI/180)*Math.cos(cM.lat*Math.PI/180)*Math.sin(dLon/2)**2;
      const km = Math.round(R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1-a)));
      if (km > rayonKm) setHorsZone({ km, rayonKm, villePresta: p?.ville });
    });
    return () => { vivant = false; };
  }, [adresse, ville, p?.ville, p?.zone_km]);

  const totalParJour = tarifHoraire * hours;
  const totalHT = tarifHoraire * hours * nbJours;
  // La formule vit dans api/_montant.js, appelée aussi par le contrôle serveur.
  // Une grille recopiée des deux côtés finit toujours par diverger, et c'est
  // alors le client qui paie l'écart — ou ALANE qui ne perçoit rien.
  const fraisMission = calculerFrais(
    isUrgent ? "urgent" : missionType === "range" ? "range" : "single",
    totalHT, nbJours, fraisSettings
  );
  // `toFixed(2)` produit « 20.20 », avec un POINT. Le tunnel de commande
  // affichait donc « + 5.20 € frais = 20.20 € total » là où un prix français
  // s'écrit avec une virgule — sur l'écran même où le client décide de payer.
  // Le total, EN NOMBRE.
  //
  // Il était calculé puis immédiatement transformé en texte français —
  // `formatMontant(66.10)` donne « 66,10 € », dont on retirait le sigle pour
  // obtenir « 66,10 ». Deux endroits le relisaient ensuite comme un nombre :
  //
  //   Number("66,10")     → NaN      → l'écran affichait « Cashback +NaN € »
  //   parseFloat("66,10") → 66       → et le client était débité de 66,00 €
  //                                    quand le récapitulatif annonçait 66,10 €.
  //
  // JavaScript ne lit pas la virgule décimale. L'écart valait jusqu'à 99
  // centimes par réservation, toujours au détriment d'ALANE, et le montant
  // débité ne correspondait pas au montant annoncé — ce qui, sur un écran de
  // paiement, n'est pas qu'une question d'affichage.
  //
  // Le nombre reste un nombre. Le formatage n'a lieu qu'à l'affichage.
  const totalGlobalNum = Math.round((totalHT + fraisMission) * 100) / 100;
  const totalGlobal = formatMontant(totalGlobalNum).replace(" €", "");

  // Urgence — départ minimum 45 min, arrondi au quart d'heure supérieur
  const _urgentMs = Date.now() + 45 * 60 * 1000;
  const _urgentRounded = new Date(Math.ceil(_urgentMs / (15 * 60 * 1000)) * (15 * 60 * 1000));
  const urgentStartTime = _urgentRounded.toLocaleTimeString("fr-FR", { hour:"2-digit", minute:"2-digit" });
  const urgentStartDate = _urgentRounded.toLocaleDateString("fr-FR");

  // Formatage date lisible
  const formatDate = (d) => {
    if(!d) return "—";
    return new Date(d).toLocaleDateString("fr-FR", { day:"numeric", month:"long", year:"numeric" });
  };

  // La date du contrat, écrite comme en France. Elle s'affichait « 2026-08-28 »,
  // le format brut de la base, dans un document signé électroniquement.
  const dateContrat = isUrgent ? urgentStartDate : (startDate ? formatDate(startDate) : "—");

  return (
    <div style={{ minHeight:"100%", background:`linear-gradient(180deg, #0A1628 0%, #0D1B3E 100%)`, paddingBottom:80 }}>
      {/* Contrat électronique client */}
      {showCgpsFromContract && (
        <div style={{ position:"fixed", inset:0, zIndex:10000, overflowY:"auto", background:"#0A1628", WebkitOverflowScrolling:"touch" }}>
          <ContractScreen
            provider={p}
            amount={totalGlobalNum}
            hours={hours}
            date={isUrgent ? urgentStartDate : startDate || ""}
            missionId={null}
            onSign={()=>{}}
            onBack={()=>{ setShowCgpsFromContract(false); setShowClientContract(true); }}
          />
        </div>
      )}

      {showClientContract && (
        <ContractModal
          title="Contrat de prestation de services"
          onViewCgps={()=>{ setShowClientContract(false); setShowCgpsFromContract(true); }}
          contractText={`CONTRAT DE PRESTATION DE SERVICES

Parties :
ALANE (plateforme) · ${p.name || ""} (prestataire) · ${clientNom || "le client"} (client)

Prestation :
Métier : ${p.jobTitle || p.role || ""}
Date : ${dateContrat}
Durée : ${hours} heure${hours > 1 ? "s" : ""}
Tarif horaire : ${formatMontant(tarifHoraire)}/h

En confirmant ce contrat, vous acceptez les Conditions Générales de Prestation de Services (CGPS) d'ALANE et vous engagez à honorer la prestation telle que définie ci-dessus.

Le paiement sera versé au prestataire 48 heures après la fin de la prestation, délai pendant lequel un problème peut être signalé.

Signé électroniquement le ${new Date().toLocaleDateString("fr-FR")}`}
          onSign={(ts) => {
            setClientContractSignedAt(ts);
            setShowClientContract(false);
            setStep(2);
          }}
          onClose={() => setShowClientContract(false)}
        />
      )}

      {/* Overlay CV */}
      {cvOpen && (() => {
        const cv = cvLu.cv;
        return (
          <div style={{ position:"fixed", inset:0, zIndex:9000, background:"rgba(5,14,32,0.96)", overflowY:"auto", paddingBottom:40, WebkitOverflowScrolling:"touch" }}>
            <div style={{ background:`linear-gradient(135deg,${p.color}55,${p.color}22)`, padding:"52px 22px 28px", position:"relative", overflow:"hidden" }}>
              <div style={{ position:"absolute", top:-40, right:-40, width:200, height:200, borderRadius:"50%", background:`${p.color}15`, pointerEvents:"none" }} />
              <button onClick={()=>setCvOpen(false)} style={{ background:"rgba(255,255,255,0.15)", border:"none", borderRadius:10, padding:"7px 14px", color:"#fff", cursor:"pointer", fontSize:13, marginBottom:18 }}>← Retour à la réservation</button>
              <div style={{ display:"flex", gap:14, alignItems:"center", marginBottom:16 }}>
                <div style={{ width:60, height:60, borderRadius:18, background:`${p.color}44`, display:"flex", alignItems:"center", justifyContent:"center", fontSize:30, border:"2px solid rgba(255,255,255,0.2)" }}>{p.avatar}</div>
                <div>
                  <h2 style={{ color:"#fff", fontSize:20, fontWeight:700, margin:"0 0 3px", fontFamily:font.display }}>{p.name}</h2>
                  <p style={{ color:"rgba(255,255,255,0.7)", fontSize:13, margin:0 }}>{cv ? cv.titre : p.jobTitle||p.role}</p>
                </div>
              </div>
              <div style={{ display:"flex", gap:8, flexWrap:"wrap" }}>
                <Badge color="rgba(255,255,255,0.9)" small>⭐ {p.rating}/5</Badge>
                <Badge color="rgba(255,255,255,0.9)" small>📋 {p.missions} prestations</Badge>
                <Badge color="rgba(255,255,255,0.9)" small>🕐 {p.experience}</Badge>
              </div>
            </div>
            <div style={{ padding:"20px 18px" }}>
              {!cv ? (
                <div style={{ textAlign:"center", padding:"40px 20px", color:C.textSub, fontSize:14, lineHeight:1.7 }}>
                  <div style={{ fontSize:50, marginBottom:14 }}>📄</div>
                  {cvLu.statut === "chargement" ? <div style={{ fontWeight:700, color:C.text, fontSize:16 }}>Chargement du parcours…</div>
                  : cvLu.statut === "erreur" ? <><div style={{ fontWeight:700, color:C.text, fontSize:16, marginBottom:8 }}>Parcours indisponible</div>{cvLu.erreur}</>
                  : <><div style={{ fontWeight:700, color:C.text, fontSize:16, marginBottom:8 }}>Parcours en cours de rédaction</div>
                  {p.name} n'a pas encore renseigné son parcours complet.<br/>Consultez son profil et ses avis pour vous décider.</>}
                </div>
              ) : (<>
                <div style={{ background:"#0D1B3E", border:`1px solid ${C.border}`, borderRadius:r, padding:"16px", marginBottom:14 }}>
                  <div style={{ display:"flex", gap:8, alignItems:"center", marginBottom:10 }}>
                    <div style={{ width:28, height:28, borderRadius:8, background:`${C.violet}20`, display:"flex", alignItems:"center", justifyContent:"center", fontSize:14 }}>👤</div>
                    <span style={{ fontWeight:700, color:C.text, fontSize:14 }}>Profil</span>
                  </div>
                  <p style={{ color:C.textSub, fontSize:13, lineHeight:1.7, margin:0 }}>{cv.accroche}</p>
                </div>
                <div style={{ background:"#0D1B3E", border:`1px solid ${C.border}`, borderRadius:r, padding:"16px", marginBottom:14 }}>
                  <div style={{ display:"flex", gap:8, alignItems:"center", marginBottom:14 }}>
                    <div style={{ width:28, height:28, borderRadius:8, background:`${C.violet}20`, display:"flex", alignItems:"center", justifyContent:"center", fontSize:14 }}>💼</div>
                    <span style={{ fontWeight:700, color:C.text, fontSize:14 }}>Expériences</span>
                  </div>
                  {(cv.experiences||[]).map((e,i)=>(
                    <div key={i} style={{ paddingBottom:i<(cv.experiences||[]).length-1?16:0, marginBottom:i<(cv.experiences||[]).length-1?16:0, borderBottom:i<cv.experiences.length-1?`1px solid ${C.border}`:"none", paddingLeft:18, position:"relative" }}>
                      <div style={{ position:"absolute", left:0, top:4, width:8, height:8, borderRadius:"50%", background:C.violet }} />
                      <div style={{ fontWeight:700, color:C.text, fontSize:13 }}>{e.poste}</div>
                      <div style={{ color:p.color, fontSize:12, margin:"2px 0" }}>{e.entreprise} · {e.periode}</div>
                      <div style={{ color:C.textSub, fontSize:12, lineHeight:1.6 }}>{e.desc}</div>
                    </div>
                  ))}
                </div>
                <div style={{ background:"#0D1B3E", border:`1px solid ${C.border}`, borderRadius:r, padding:"16px", marginBottom:14 }}>
                  <div style={{ display:"flex", gap:8, alignItems:"center", marginBottom:14 }}>
                    <div style={{ width:28, height:28, borderRadius:8, background:`${C.violet}20`, display:"flex", alignItems:"center", justifyContent:"center", fontSize:14 }}>🎓</div>
                    <span style={{ fontWeight:700, color:C.text, fontSize:14 }}>Formations</span>
                  </div>
                  {(cv.formations||[]).map((f,i)=>(
                    <div key={i} style={{ marginBottom:i<(cv.formations||[]).length-1?10:0, paddingBottom:i<(cv.formations||[]).length-1?10:0, borderBottom:i<cv.formations.length-1?`1px solid ${C.border}`:"none" }}>
                      <div style={{ fontWeight:600, color:C.text, fontSize:13 }}>{f.diplome}</div>
                      <div style={{ color:C.textSub, fontSize:12 }}>{f.etablissement} · {f.annee}</div>
                    </div>
                  ))}
                </div>
                <div style={{ background:"#0D1B3E", border:`1px solid ${C.border}`, borderRadius:r, padding:"14px 16px", display:"flex", gap:16, flexWrap:"wrap" }}>
                  {cv.langues?.length > 0 && <div><div style={{ color:C.textSub, fontSize:11, fontWeight:600, marginBottom:4 }}>LANGUES</div>{cv.langues.map((l,i)=><div key={i} style={{ color:C.text, fontSize:13 }}>🌐 {l}</div>)}</div>}
                  {cv.permis && <div><div style={{ color:C.textSub, fontSize:11, fontWeight:600, marginBottom:4 }}>PERMIS</div><div style={{ color:C.text, fontSize:13 }}>🚗 {cv.permis}</div></div>}
                </div>
                <div style={{ marginTop:14 }}>
                  <div style={{ display:"flex", gap:8, flexWrap:"wrap" }}>
                    {p.skills?.map((s,i)=><Badge key={i} color={p.color} small>{s}</Badge>)}
                  </div>
                </div>
              </>)}
            </div>
          </div>
        );
      })()}

      <StepHeader step={step} total={4}
        title={["Détails prestation","Localisation","Paiement","Confirmation"][step-1]}
        onBack={step===1?onBack:()=>setStep(s=>s-1)} />
      <div style={{ padding:"22px 18px" }}>

        {step===1 && <>
          {/* Carte prestataire */}
          <div style={{ background:"#0D1B3E", border:`1px solid ${C.border}`, borderRadius:r, padding:"14px", marginBottom:16, display:"flex", gap:12, alignItems:"center" }}>
            <div style={{ width:44, height:44, borderRadius:12, background:`${p.color}22`, display:"flex", alignItems:"center", justifyContent:"center", fontSize:24, flexShrink:0 }}>{p.avatar}</div>
            <div style={{ flex:1 }}>
              <div style={{ fontWeight:700, color:C.text, fontSize:14 }}>{p.name}</div>
              <div style={{ color:C.textSub, fontSize:12 }}>{p.jobTitle||p.role} · {formatMontant(tarifHoraire)} {mentionTaxe()}/h</div>
            </div>
            {isUrgent && <Badge color={C.accent} small>🚨 Urgence</Badge>}
          </div>

          {/* Bouton CV */}
          <button onClick={()=>setCvOpen(true)} style={{ width:"100%", background:`${p.color}14`, border:`1px solid ${p.color}44`, borderRadius:12, padding:"11px 16px", marginBottom:14, color:p.color, fontWeight:700, fontSize:13, cursor:"pointer", fontFamily:"inherit", display:"flex", alignItems:"center", justifyContent:"center", gap:8 }}>
            <span>📄</span> Consulter le parcours de {p.name}
          </button>

          {launchPhaseBooking && <LaunchBadge context="booking" />}

          {/* Bandeau urgence */}
          {isUrgent && (
            <div style={{ background:`${C.accent}12`, border:`1px solid ${C.accent}44`, borderRadius:r, padding:"12px 14px", marginBottom:16, display:"flex", gap:10 }}>
              <span style={{ fontSize:20, flexShrink:0 }}>🚀</span>
              <div>
                <div style={{ fontWeight:700, color:C.accent, fontSize:13, marginBottom:3 }}>Mode Urgence actif</div>
                <div style={{ color:C.textSub, fontSize:12, lineHeight:1.6 }}>Date et heure automatiques · <strong style={{ color:C.text }}>Aujourd'hui à {urgentStartTime}</strong> · Seule la durée est modifiable</div>
              </div>
            </div>
          )}

          {!isUrgent && <>
            {/* Toggle prestation simple / plage de dates */}
            <div style={{ marginBottom:16 }}>
              <label style={{ display:"block", fontSize:11, color:C.textSub, marginBottom:8, fontWeight:600, letterSpacing:0.8, textTransform:"uppercase" }}>Type de prestation</label>
              <div style={{ display:"flex", background:"rgba(255,255,255,0.05)", borderRadius:12, padding:4, border:`1px solid ${C.border}` }}>
                {[
                  { id:"single", icon:"📅", label:"Date unique"      },
                  { id:"range",  icon:"📆", label:"Plage de dates"   },
                ].map(t => (
                  <button key={t.id} onClick={()=>setMissionType(t.id)} style={{
                    flex:1, padding:"10px 8px", border:"none", borderRadius:10, cursor:"pointer",
                    background: missionType===t.id ? C.violet : "transparent",
                    color: missionType===t.id ? C.white : C.textSub,
                    fontWeight: missionType===t.id ? 700 : 500,
                    fontSize:13, fontFamily:"inherit",
                    boxShadow: missionType===t.id ? `0 4px 14px ${C.violet}44` : "none",
                    transition:"all 0.2s",
                    display:"flex", alignItems:"center", justifyContent:"center", gap:6,
                  }}>
                    <span>{t.icon}</span>{t.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Chaque semaine : une date unique seulement, et jamais chez un tiers
                — la plateforme y choisit le prestataire (CGPS art. 5.2), alors
                qu'une série revient au même. */}
            {missionType === "single" && !chezTiers && (
              <label style={{ display:"flex", gap:10, alignItems:"flex-start", cursor:"pointer", marginBottom:16, padding:"12px 14px", borderRadius:12, background: chaqueSemaine ? `${C.violet}18` : "rgba(255,255,255,0.03)", border:`1px solid ${chaqueSemaine ? C.violet : C.border}` }}>
                <input type="checkbox" checked={chaqueSemaine} onChange={e=>setChaqueSemaine(e.target.checked)}
                  style={{ width:17, height:17, marginTop:2, accentColor:C.violet, flexShrink:0, cursor:"pointer" }} />
                <span style={{ fontSize:13, color:C.text, lineHeight:1.5 }}>
                  <strong>🔁 Répéter chaque semaine</strong>, même jour, même heure, même prestataire.
                  <span style={{ display:"block", fontSize:11, color:C.textSub, marginTop:3 }}>
                    Vous ne payez que cette semaine. Chaque semaine suivante est débitée sur votre carte
                    une fois la précédente validée, puis proposée à {p?.name || "votre prestataire"}.
                    Arrêt à tout moment depuis vos prestations.
                  </span>
                </span>
              </label>
            )}

            {missionType === "single" ? (
              /* ── Date unique ── */
              <div style={{ display:"flex", gap:10, marginBottom:16 }}>
                <div style={{ flex:2 }}>
                  <Input label="Date de début *" type="date" placeholder="AAAA-MM-JJ" value={startDate} onChange={e=>{ setStartDate(e.target.value); setDateError(false); }} />
                </div>
                <div style={{ flex:1 }}>
                  <Input label="Heure" type="time" placeholder="HH:MM" value={startTime} onChange={e=>setStartTime(e.target.value)} />
                </div>
              </div>
            ) : (
              /* ── Plage de dates ── */
              <>
                <div style={{ background:"#0D1B3E", border:`1px solid ${C.border}`, borderRadius:r, padding:"16px", marginBottom:14 }}>
                  <label style={{ display:"block", fontSize:11, color:C.textSub, marginBottom:12, fontWeight:600, letterSpacing:0.8, textTransform:"uppercase" }}>Période de la prestation</label>

                  <div style={{ display:"flex", gap:10, marginBottom:14 }}>
                    <div style={{ flex:1 }}>
                      <label style={{ display:"block", fontSize:11, color:C.textMuted, marginBottom:6, fontWeight:600 }}>Du</label>
                      <input type="date" value={startDate} onChange={e=>{ setStartDate(e.target.value); setDateError(false); }} placeholder="AAAA-MM-JJ"
                        style={{ width:"100%", padding:"12px 14px", borderRadius:12, border:`1px solid ${C.border}`, fontSize:14, fontFamily:"inherit", color:C.text, background:"#112240", outline:"none", boxSizing:"border-box" }} />
                    </div>
                    <div style={{ display:"flex", alignItems:"flex-end", paddingBottom:12, color:C.textMuted, fontSize:18, fontWeight:300 }}>→</div>
                    <div style={{ flex:1 }}>
                      <label style={{ display:"block", fontSize:11, color:C.textMuted, marginBottom:6, fontWeight:600 }}>Au</label>
                      <input type="date" value={endDate} onChange={e=>{ setEndDate(e.target.value); setDateError(false); }} min={startDate} placeholder="AAAA-MM-JJ"
                        style={{ width:"100%", padding:"12px 14px", borderRadius:12, border:`1px solid ${C.border}`, fontSize:14, fontFamily:"inherit", color:C.text, background:"#112240", outline:"none", boxSizing:"border-box" }} />
                    </div>
                  </div>

                  {/* Heure de début quotidienne */}
                  <div style={{ display:"flex", gap:10, alignItems:"center" }}>
                    <div style={{ flex:1 }}>
                      <label style={{ display:"block", fontSize:11, color:C.textMuted, marginBottom:6, fontWeight:600 }}>Heure de début (chaque jour)</label>
                      <input type="time" value={startTime} onChange={e=>setStartTime(e.target.value)} placeholder="HH:MM"
                        style={{ width:"100%", padding:"12px 14px", borderRadius:12, border:`1px solid ${C.border}`, fontSize:14, fontFamily:"inherit", color:C.text, background:"#112240", outline:"none", boxSizing:"border-box" }} />
                    </div>
                  </div>

                  {/* Résumé plage sélectionnée */}
                  {startDate && endDate && nbJours > 0 && (
                    <div style={{ marginTop:14, background:`${C.violet}15`, border:`1px solid ${C.violet}30`, borderRadius:10, padding:"10px 12px" }}>
                      <div style={{ fontWeight:700, color:C.violet, fontSize:13, marginBottom:4 }}>
                        📅 {nbJours} jour{nbJours>1?"s":" "} · {formatDate(startDate)} → {formatDate(endDate)}
                      </div>
                      <div style={{ color:C.textSub, fontSize:12 }}>
                        {hours}h/jour × {nbJours} jour{nbJours>1?"s":""} = <strong style={{ color:C.text }}>{hours*nbJours}h au total</strong>
                      </div>
                    </div>
                  )}
                </div>
              </>
            )}
          </>}

          {/* Mode urgence — date grisée */}
          {isUrgent && (
            <div style={{ display:"flex", gap:10, marginBottom:16, opacity:0.45 }}>
              <div style={{ flex:2 }}>
                <label style={{ display:"block", fontSize:11, color:C.textSub, marginBottom:7, fontWeight:600, textTransform:"uppercase" }}>Date <span style={{ color:C.accent }}>· Auto</span></label>
                <div style={{ padding:"13px 14px", borderRadius:r, border:`1px solid ${C.border}`, fontSize:14, color:C.textMuted, background:"rgba(255,255,255,0.03)" }}>🔒 {urgentStartDate}</div>
              </div>
              <div style={{ flex:1 }}>
                <label style={{ display:"block", fontSize:11, color:C.textSub, marginBottom:7, fontWeight:600, textTransform:"uppercase" }}>Heure <span style={{ color:C.accent }}>· Auto</span></label>
                <div style={{ padding:"13px 14px", borderRadius:r, border:`1px solid ${C.border}`, fontSize:14, color:C.textMuted, background:"rgba(255,255,255,0.03)" }}>🔒 {urgentStartTime}</div>
              </div>
            </div>
          )}

          {/* Durée par jour */}
          <div style={{ background:"#0D1B3E", border:`1px solid ${C.border}`, borderRadius:r, padding:"14px 16px", marginBottom:14 }}>
            <label style={{ display:"block", fontSize:11, color:C.textSub, marginBottom:10, fontWeight:600, textTransform:"uppercase", letterSpacing:0.8 }}>
              {isUrgent ? "⏱️ Durée (mode urgence)" : missionType==="range" ? "Heures par jour" : "Durée de la prestation"}
            </label>
            <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center", marginBottom:10 }}>
              <span style={{ fontSize:22, fontWeight:800, color:C.violet }}>{hours}h{missionType==="range"?" / jour":""}</span>
              <div style={{ textAlign:"right" }}>
                <div style={{ fontWeight:800, color:isUrgent?C.accent:C.violet, fontSize:16 }}>{formatMontant(totalParJour)} {mentionTaxe()}{missionType==="range"?"/jour":""}</div>
                <div style={{ color:C.textMuted, fontSize:11, marginTop:1 }}>+ {formatMontant(fraisMission)} frais = <span style={{ color:C.accentGold, fontWeight:700 }}>{totalGlobal} € total</span></div>
                {missionType==="range" && nbJours > 1 && (
                  <div style={{ color:C.accentGold, fontSize:12, fontWeight:700 }}>Total : {totalGlobal} € ({nbJours}j)</div>
                )}
              </div>
            </div>
            <input type="range" min={1} max={12} value={hours} onChange={e=>setHours(+e.target.value)}
              style={{ width:"100%", accentColor: isUrgent ? C.accent : C.violet }} />
            <div style={{ display:"flex", justifyContent:"space-between", fontSize:11, color:C.textMuted, marginTop:4 }}>
              <span>1h min</span><span>12h max</span>
            </div>
            {isUrgent && (
              <div style={{ marginTop:10, background:`${C.accentGold}15`, borderRadius:8, padding:"8px 10px", fontSize:11, color:C.text }}>
                💶 Tarif urgence : <strong>{formatMontant(tarifHoraire)} {mentionTaxe()}/h</strong> (tarif du prestataire + {formatMontant(surcoutUrgence ?? 0)} de surcoût urgence)
              </div>
            )}
          </div>

          {/* Description */}
          <div style={{ marginBottom:16 }}>
            <label style={{ display:"block", fontSize:11, color:C.textSub, marginBottom:7, fontWeight:600, letterSpacing:0.8, textTransform:"uppercase" }}>Description de la prestation</label>
            <textarea value={description} onChange={e=>setDescription(e.target.value)}
              placeholder="Décrivez la prestation en détail…"
              style={{ width:"100%", padding:"13px 15px", borderRadius:r, border:`1px solid ${C.border}`, fontSize:14, fontFamily:"inherit", resize:"none", height:80, boxSizing:"border-box", outline:"none", background:"#112240", color:C.text, lineHeight:1.6 }} />
          </div>

          {dateError && <div style={{ background:"rgba(242,94,94,0.12)", border:"1px solid rgba(242,94,94,0.4)", borderRadius:10, padding:"10px 14px", marginBottom:10, fontSize:13, color:"#F25E5E" }}>⚠️ {missionType==="range" && !endDate ? "La date de fin est requise" : "La date de début est requise"}</div>}
          {availError && <div style={{ background:"rgba(242,94,94,0.12)", border:"1px solid rgba(242,94,94,0.4)", borderRadius:10, padding:"10px 14px", marginBottom:10, fontSize:13, color:"#F25E5E" }}>🚫 {availError}</div>}
          {tooSoonError && !isUrgent && (
            <div style={{ background:"rgba(240,180,41,0.08)", border:"1px solid rgba(240,180,41,0.45)", borderRadius:12, padding:"14px 16px", marginBottom:12 }}>
              <div style={{ fontSize:13, color:"#F0B429", marginBottom:12, lineHeight:1.5 }}>
                ⚡ Cette prestation démarre dans moins de 2h — le mode urgence est requis pour cette plage horaire.
              </div>
              <button onClick={()=>{ setLocalUrgent(true); setTooSoonError(false); }} style={{
                width:"100%", padding:"12px 16px", borderRadius:10,
                background:"linear-gradient(135deg,#F0B429,#E09A1A)", border:"none",
                color:"#fff", fontWeight:700, fontSize:14, cursor:"pointer", fontFamily:"inherit",
                display:"flex", alignItems:"center", justifyContent:"center", gap:8,
              }}>
                🚨 Activer le mode urgence (+{surcoutUrgence == null ? "…" : formatMontant(surcoutUrgence)} {mentionTaxe()}/h)
              </button>
              <div style={{ fontSize:11, color:"rgba(240,180,41,0.7)", textAlign:"center", marginTop:8 }}>
                Ou choisissez une date ultérieure
              </div>
            </div>
          )}
          <Btn full onClick={async ()=>{
            if(!isUrgent){
              if(!startDate){ setDateError(true); return; }
              if(missionType==="range" && !endDate){ setDateError(true); return; }
              // Bloquer si la prestation démarre dans moins de 2h → mode urgence requis
              const [yr,mo,dy] = startDate.split("-").map(Number);
              const [hh,mm] = (startTime||"08:00").split(":").map(Number);
              const missionStart = new Date(yr, mo-1, dy, hh, mm);
              const twoHoursFromNow = new Date(Date.now() + 2*60*60*1000);
              if (missionStart < twoHoursFromNow) { setTooSoonError(true); return; }
              setTooSoonError(false);
              // Jours et créneaux déclarés, sur CHACUNE des journées d'une plage
              // de dates : seul le premier jour était contrôlé, et une période
              // passant par un dimanche était acceptée chez un prestataire qui
              // ne travaille pas ce jour-là (06/10/2026).
              const dispoDays = p.dispon_jours || [];
              const indispo = premiereIndisponibilite({
                jours: joursCouverts({ date: startDate, date_fin: (missionType === "range" && nbJours > 1) ? endDate : null }),
                disponJours: dispoDays, creneaux: p.dispon_jours_creneaux || {}, heureDebut: startTime || "",
              });
              if (indispo?.motif === "jour") {
                setAvailError(`${p.name} n'est pas disponible le ${indispo.jourFr}${nbJours > 1 ? ` (${formatDate(indispo.jour)})` : ""}. Jours disponibles : ${dispoDays.join(", ")}.`);
                return;
              }
              if (indispo?.motif === "creneau") {
                setAvailError(`${p.name} n'est pas disponible sur ce créneau le ${indispo.jourFr}${nbJours > 1 ? ` (${formatDate(indispo.jour)})` : ""}. Créneaux déclarés : ${indispo.creneaux.join(", ")}.`);
                return;
              }
            }
            setDateError(false); setAvailError(""); setTooSoonError(false);
            // Le prestataire est-il déjà pris sur ce créneau — sur CHACUNE des
            // journées d'une plage de dates ? Demandé au serveur : la base ne
            // montre au client que ses propres prestations, et la requête faite
            // ici ne voyait donc jamais celles des autres clients. Elle ne
            // comparait en outre que le premier jour (06/10/2026).
            if (!isUrgent && startDate && p?.id) {
              try {
                const { data:{ session: sCr } } = await supabase.auth.getSession();
                const rCr = await fetch("/api/missions", {
                  method:"POST",
                  headers:{ "Content-Type":"application/json", "Authorization":`Bearer ${sCr?.access_token || ""}` },
                  body: JSON.stringify({ action:"verifier_creneau", prestataire_id:p.id, date:startDate,
                    date_fin: (missionType === "range" && nbJours > 1) ? endDate : null,
                    heure_debut: startTime || "08:00", hours }),
                });
                const jCr = await rCr.json().catch(() => ({}));
                if (rCr.ok && jCr.libre === false) {
                  setAvailError(`${p.name} a déjà une prestation le ${formatDate(jCr.jour || startDate)} sur ce créneau. Choisissez une autre date ou un autre horaire.`);
                  return;
                }
                // Contrôle indisponible : on n'empêche pas la réservation — le
                // prestataire reste libre de refuser, et le refus rembourse.
                if (!rCr.ok) console.error("[réservation] créneau non vérifié :", jCr?.error || rCr.status);
              } catch (e) {
                console.error("[réservation] créneau non vérifié :", e.message);
              }
            }
            if (!clientContractSignedAt) {
              setShowClientContract(true);
            } else {
              setStep(2);
            }
          }} disabled={surcoutEnAttente} style={{ fontSize:15, padding:"16px" }}>{surcoutEnAttente ? "Calcul du tarif urgence…" : "Continuer →"}</Btn>
        </>}

        {/* Les blocs « étape 2 » et « étape 3 » existaient EN DOUBLE dans ce
            composant. Le premier exemplaire de l'étape 3 contenait, sous le
            récapitulatif, une copie entière du formulaire de l'étape 1 — type de
            prestation, dates, durée, description et un second bouton
            « Continuer » qui renvoyait à l'étape 2. L'écran de paiement affichait
            donc : récapitulatif, puis le formulaire de réservation, puis à nouveau
            le récapitulatif, puis le paiement.

            Les deux exemplaires de l'étape 2 étaient identiques ; ceux de l'étape 3
            avaient déjà divergé (bloc « Mode Urgence actif » d'un côté, note
            « Prestation urgente » de l'autre). Supprimé le 16/08/2026. */}

        {step===2 && <>
          <div style={{ background:"#0D1B3E", borderRadius:16, overflow:"hidden", marginBottom:14, boxShadow:"0 2px 12px rgba(0,0,0,0.4)" }}>
            {(adresse || ville) ? (
              <iframe
                title="Carte prestation"
                src={`https://maps.google.com/maps?q=${encodeURIComponent([adresse, cp, ville].filter(Boolean).join(" "))}&output=embed&hl=fr&z=15`}
                width="100%"
                height="180"
                style={{ border:0, display:"block" }}
                loading="lazy"
                referrerPolicy="no-referrer-when-downgrade"
              />
            ) : (
              <div style={{ background:`linear-gradient(135deg,${C.navy}18,${C.indigo}18)`, height:150, display:"flex", alignItems:"center", justifyContent:"center" }}>
                <div style={{ textAlign:"center", color:C.textMuted }}>
                  <div style={{ fontSize:32, marginBottom:6 }}>📍</div>
                  <div style={{ fontSize:12 }}>Entrez l'adresse ci-dessous</div>
                </div>
              </div>
            )}
            <div style={{ padding:14, display:"flex", alignItems:"center", justifyContent:"space-between", gap:10 }}>
              <div>
                <div style={{ fontWeight:700, color:C.text, fontSize:14 }}>Lieu de la prestation</div>
                {(adresse || ville) && <div style={{ color:C.textSub, fontSize:12, marginTop:2 }}>{[adresse, ville, cp].filter(Boolean).join(", ")}</div>}
              </div>
              {(adresse || ville) && (
                <a href={`https://maps.apple.com/?q=${encodeURIComponent([adresse, cp, ville].filter(Boolean).join(", "))}`} target="_blank" rel="noreferrer"
                  style={{ background:`${C.violet}20`, border:`1px solid ${C.violet}44`, borderRadius:10, padding:"7px 12px", color:C.violet, fontWeight:700, fontSize:12, textDecoration:"none", whiteSpace:"nowrap", flexShrink:0 }}>
                  🗺 Ouvrir →
                </a>
              )}
            </div>
          </div>
          {savedAddress && (
            <button onClick={()=>{ setAdresse(savedAddress.adresse); setVille(savedAddress.ville); setCp(savedAddress.cp); setAdresseError(false); }} style={{ width:"100%", padding:"12px 16px", borderRadius:12, border:`1px solid ${C.indigo}55`, background:`${C.indigo}15`, color:C.text, fontSize:13, fontWeight:600, cursor:"pointer", fontFamily:"inherit", textAlign:"left", marginBottom:8, display:"flex", alignItems:"center", gap:10 }}>
              <span style={{ fontSize:16 }}>📍</span>
              <div>
                <div style={{ color:C.textSub, fontSize:11, marginBottom:2 }}>Même adresse qu'à l'inscription</div>
                <div>{savedAddress.adresse}{savedAddress.ville ? `, ${savedAddress.ville}` : ""}{savedAddress.cp ? ` ${savedAddress.cp}` : ""}</div>
              </div>
            </button>
          )}
          <AddressAutocomplete label="Adresse *" value={adresse} onChange={v=>{setAdresse(v);setAdresseError(false);}} onSelect={s=>{setAdresse(s.rue);setVille(s.ville);setCp(s.codePostal);}} />
          <Input label="Ville *" placeholder="Paris" value={ville} onChange={e=>setVille(e.target.value)} />
          <Input label="Code postal" placeholder="75001" value={cp} onChange={e=>setCp(e.target.value)} />
          <Input label="Informations complémentaires" placeholder="Digicode, étage, instructions…" value={instructions} onChange={e=>setInstructions(e.target.value)} />
          {adresseError && <div style={{ background:"rgba(242,94,94,0.12)", border:"1px solid rgba(242,94,94,0.4)", borderRadius:10, padding:"10px 14px", marginBottom:10, fontSize:13, color:"#F25E5E" }}>⚠️ L'adresse et la ville sont requises</div>}
          <Btn full onClick={()=>{ if(!adresse.trim()||!ville.trim()){ setAdresseError(true); return; } setStep(3); }}>Confirmer l'adresse →</Btn>
        </>}

        {step===3 && <>
          {/* Récapitulatif */}
          <div style={{ background:"#0D1B3E", border:`1px solid ${C.border}`, borderRadius:r, padding:"16px", marginBottom:14 }}>
            <h4 style={{ margin:"0 0 12px", color:C.text, fontSize:15, fontWeight:700 }}>Récapitulatif</h4>
            {[
              ["Prestataire", p.name],
              ["Métier", p.jobTitle||p.role],
              ["Date", isUrgent ? `Aujourd’hui — ${urgentStartDate}` : missionType==="range" && startDate && endDate ? `${formatDate(startDate)} → ${formatDate(endDate)}` : formatDate(startDate)],
              ["Heure de début", isUrgent ? `${urgentStartTime} (~30 min)` : startTime||"—"],
              ["Heure de fin", (()=>{ const t = isUrgent ? urgentStartTime : (startTime||"08:00"); const [h,m] = t.split(":").map(Number); const endMin = h*60 + m + hours*60; return `${String(Math.floor(endMin/60)%24).padStart(2,"0")}:${String(endMin%60).padStart(2,"0")}`; })()],
              ...(missionType==="range" && nbJours>1 ? [["Durée totale", `${nbJours} jours × ${hours}h = ${hours*nbJours}h`]] : [["Durée", `${hours}h`]]),
              ...(!isUrgent && breakMin>0 ? [["Temps effectif", `${Math.floor((hours*60-breakMin)/60)}h${(hours*60-breakMin)%60>0?` ${(hours*60-breakMin)%60}min`:""}`]] : []),
              [`Tarif ${mentionTaxe()}/h`, `${formatMontant(tarifHoraire)}${isUrgent?" (urgence)":""}`],
              // Écart réel entre le tarif facturé et le tarif du prestataire. Le
              // libellé était figé à « +2,00 € » quel que soit le surcoût appliqué.
              ...(isUrgent && tarifHoraire > baseRate ? [["dont surcoût urgence",`+${formatMontant(tarifHoraire - baseRate)} ${mentionTaxe()}/h`]] : []),
              ["Lieu", [adresse, cp, ville].filter(Boolean).join(", ")||"—"],
            ].map(([l,v])=>(
              <div key={l} style={{ display:"flex", justifyContent:"space-between", padding:"8px 0", borderBottom:`1px solid ${C.border}` }}>
                <span style={{ color:C.textSub, fontSize:13 }}>{l}</span>
                <span style={{ fontWeight:700, color: l.includes("surcoût")?C.accent:C.text, fontSize:13 }}>{v}</span>
              </div>
            ))}
            <div style={{ display:"flex", justifyContent:"space-between", padding:"8px 0", borderBottom:`1px solid ${C.border}` }}>
              <span style={{ color:C.textSub, fontSize:13 }}>Sous-total {mentionTaxe()} {missionType==="range" && nbJours>1 && <span style={{ color:C.textMuted, fontSize:11 }}>({nbJours}j)</span>}</span>
              <span style={{ fontWeight:600, color:C.text, fontSize:13 }}>{formatMontant(totalHT)}</span>
            </div>
            <div style={{ display:"flex", justifyContent:"space-between", padding:"8px 0", borderBottom:`1px solid ${C.border}` }}>
              <span style={{ color:C.textSub, fontSize:13 }}>Frais de service</span>
              <span style={{ fontWeight:600, color:C.accentGold, fontSize:13 }}>{formatMontant(fraisMission)}</span>
            </div>
            <div style={{ display:"flex", justifyContent:"space-between", padding:"12px 0 4px" }}>
              <span style={{ fontWeight:700, color:C.text, fontSize:15 }}>Total TTC</span>
              <span style={{ fontWeight:800, color:isUrgent?C.accent:C.violet, fontSize:18 }}>{totalGlobal} €</span>
            </div>

            {/* Cashback gagné sur cette prestation */}
            {(() => {
              // `+ 1` : le serveur compte la prestation en cours avant de
              // choisir le palier (api/missions.js, action `complete`). L'écran
              // ne la comptait pas, si bien qu'à la charnière d'un palier — la
              // 3e, la 6e, la 10e prestation du mois — il annonçait un taux
              // inférieur à celui qui allait être crédité.
              const missionsAvecCelleCi = (walletInfo.missionsThisMonth || 0) + 1;
              const tier = getCashbackTier(missionsAvecCelleCi);
              const earned = calcCashback(totalGlobalNum, missionsAvecCelleCi);
              return (
                <div style={{ display:"flex", justifyContent:"space-between", padding:"10px 0 0", alignItems:"center" }}>
                  <div style={{ display:"flex", gap:7, alignItems:"center" }}>
                    <span style={{ fontSize:15 }}>💰</span>
                    <div>
                      <div style={{ fontSize:12, fontWeight:700, color:C.success }}>Cashback gagné</div>
                      <div style={{ fontSize:10, color:C.textMuted }}>Palier {tier.icon} {tier.label} · {tauxCashback(tier)} du total</div>
                    </div>
                  </div>
                  <span style={{ fontWeight:800, color:C.success, fontSize:15 }}>+{formatMontant(earned)}</span>
                </div>
              );
            })()}
          </div>

          {/* Second exemplaire du même bouton, retiré pour la même raison. */}
          {/* Le message annonçait une déduction « sur votre prochain paiement par
              portefeuille », moyen de paiement supprimé le 16/08/2026. Le cashback
              s'impute désormais en réduction du paiement par carte, à l'écran
              suivant : on annonce donc ce qui va réellement se passer. */}
          {walletInfo.balance > 0 && (
            <div style={{ background:`${C.success}10`, border:`1px solid ${C.success}30`, borderRadius:r, padding:"13px 15px", marginBottom:14 }}>
              <div style={{ fontWeight:700, color:C.success, fontSize:13, marginBottom:2 }}>💰 Cashback disponible</div>
              <div style={{ color:C.textSub, fontSize:12, lineHeight:1.5 }}>
                {walletInfo.balance.toFixed(2).replace(".", ",")} € seront déduits du montant à régler
                à l'étape suivante.
              </div>
            </div>
          )}

          {isUrgent && (
            <div style={{ background:`${C.accent}10`, border:`1px solid ${C.accent}30`, borderRadius:r, padding:"11px 14px", marginBottom:14, fontSize:12, color:C.text, lineHeight:1.6 }}>
              🚨 <strong>Prestation urgente</strong> — Le premier prestataire disponible qui accepte assure la prestation. Intervention prévue dans l'heure.
            </div>
          )}

          <div style={{ background:`${C.success}10`, border:`1px solid ${C.success}25`, borderRadius:r, padding:"11px 14px", marginBottom:10, fontSize:12, color:C.textSub, lineHeight:1.6 }}>
            🔒 Paiement sécurisé — versé au prestataire 48 h après la fin de la prestation
          </div>
          <div style={{ background:"rgba(255,255,255,0.03)", border:`1px solid ${C.border}`, borderRadius:r, padding:"12px 14px", marginBottom:18 }}>
            <div style={{ fontWeight:700, color:C.text, fontSize:12, marginBottom:8 }}>📋 Politique d'annulation</div>
            {/* Reflète les CGPS art. 8.1 et 8.2 (src/constants/cgps.js), qui font foi.
                La ligne « ≥ 24h avant : remboursement intégral » était fausse : les
                frais de service sont retenus sur toute annulation du client, et c'est
                ce que fait le serveur (cancel_client). Le client lisait 110,98 € et
                recevait 104 €. */}
            {[
              ["Annulation par le prestataire", "Remboursement intégral, frais compris", "#10D98F"],
              // Décision D2 d'Alexandre (14/10/2026) : api/_annulation.js.
              ["Aucun prestataire trouvé", "Remboursement intégral, frais compris", "#10D98F"],
              ["Annulation client ≥ 24h avant", "Prix remboursé, frais de service retenus", "#F0B429"],
              ["Annulation client < 24h avant", "Prix remboursé, frais de service retenus", "#F0B429"],
            ].map(([cas, regle, col]) => (
              <div key={cas} style={{ display:"flex", justifyContent:"space-between", padding:"5px 0", borderBottom:`1px solid rgba(255,255,255,0.05)` }}>
                <span style={{ color:C.textSub, fontSize:11 }}>{cas}</span>
                <span style={{ color:col, fontWeight:700, fontSize:11 }}>{regle}</span>
              </div>
            ))}
          </div>
          {horsZone && (
            <div style={{ background:"rgba(242,94,94,0.12)", border:"1.5px solid rgba(242,94,94,0.45)", borderRadius:r, padding:"14px 16px", marginBottom:12 }}>
              <div style={{ color:"#F25E5E", fontWeight:800, fontSize:13, marginBottom:5 }}>📍 Adresse hors de la zone d'intervention</div>
              <div style={{ color:C.textSub, fontSize:12, lineHeight:1.6 }}>
                {p?.name || "Ce prestataire"} n'intervient que dans un rayon de <strong style={{ color:C.text }}>{horsZone.rayonKm} km</strong>
                {horsZone.villePresta ? <> autour de <strong style={{ color:C.text }}>{horsZone.villePresta}</strong></> : null}.
                L'adresse indiquée est à environ <strong style={{ color:C.text }}>{horsZone.km} km</strong>. Choisissez un prestataire plus proche, ou modifiez l'adresse.
              </div>
            </div>
          )}
          {estPro && (() => {
            const champ = (cle, libelle, exemple, lignes) => (
              <div style={{ marginBottom:10 }}>
                <div style={{ color:C.textSub, fontSize:11, fontWeight:700, marginBottom:4 }}>{libelle}</div>
                <textarea value={tiersDecl[cle]} onChange={e=>setTiersDecl(d=>({ ...d, [cle]: e.target.value }))}
                  placeholder={exemple} rows={lignes||1}
                  style={{ width:"100%", background:"rgba(255,255,255,0.05)", border:`1px solid ${tiersDecl[cle].trim() ? C.border : "rgba(240,180,41,0.45)"}`, borderRadius:9, color:C.text, fontSize:12.5, padding:"9px 11px", fontFamily:"inherit", resize:"vertical", boxSizing:"border-box" }} />
              </div>
            );
            return (
              <div style={{ background:"rgba(240,180,41,0.06)", border:"1px solid rgba(240,180,41,0.25)", borderRadius:r, padding:"14px 15px", marginBottom:16, textAlign:"left" }}>
                {/* Une adresse différente de celle du compte ne signifie pas qu'on
                    intervient chez un tiers : une entreprise multi-sites commande
                    légitimement pour ses propres établissements. Plutôt que de le
                    deviner — et de se tromper —, on pose la question une fois, au
                    moment où la réponse ne coûte rien et où elle a un sens. */}
                <div style={{ color:C.text, fontSize:13, fontWeight:600, marginBottom:9 }}>
                  Où se déroule cette prestation ?
                </div>
                <div style={{ display:"flex", gap:8, marginBottom:2 }}>
                  {[
                    { v:false, l:"Dans mon entreprise", d:"Mes locaux ou l'un de mes établissements" },
                    { v:true,  l:"Chez un tiers",       d:"Au bénéfice de mon propre client" },
                  ].map(opt => {
                    const actif = chezTiers === opt.v;
                    return (
                      <button key={String(opt.v)} onClick={()=>setChezTiers(opt.v)}
                        style={{ flex:1, textAlign:"left", padding:"10px 12px", borderRadius:10, cursor:"pointer", fontFamily:"inherit",
                          border:`1.5px solid ${actif ? C.accentGold : C.border}`,
                          background: actif ? "rgba(240,180,41,0.12)" : "rgba(255,255,255,0.03)" }}>
                        <div style={{ color: actif ? C.accentGold : C.text, fontWeight:700, fontSize:12.5 }}>{opt.l}</div>
                        <div style={{ color:C.textSub, fontSize:10.5, marginTop:2, lineHeight:1.4 }}>{opt.d}</div>
                      </button>
                    );
                  })}
                </div>
                {chezTiers && (
                  <div style={{ marginTop:14, paddingTop:12, borderTop:"1px solid rgba(240,180,41,0.2)" }}>
                    <div style={{ color:C.textSub, fontSize:11, lineHeight:1.6, marginBottom:12 }}>
                      C&apos;est autorisé (CGPS art. 10B) à condition que vous vendiez à ce tiers un <strong style={{ color:C.text }}>service défini par son résultat</strong>,
                      et non la présence d&apos;une personne. Ces éléments sont conservés avec la réservation.
                    </div>
                    {/* Contrat-cadre : préalable obligatoire. Il porte les garanties
                        que les CGPS, acceptées par tous, ne peuvent pas porter. */}
                    {!contratAJour && (
                      <div style={{ background:"rgba(242,94,94,0.07)", border:"1px solid rgba(242,94,94,0.3)", borderRadius:10, padding:"12px 13px", marginBottom:12 }}>
                        <div style={{ color:"#F25E5E", fontWeight:800, fontSize:12.5, marginBottom:6 }}>📄 Contrat-cadre Client Professionnel</div>
                        <div style={{ color:C.textSub, fontSize:11, lineHeight:1.6, marginBottom:10 }}>
                          Une intervention chez un tiers suppose l&apos;acceptation préalable de ce contrat.
                          Il précise ce que vous garantissez : vendre un service défini par son résultat, conserver
                          l&apos;organisation du travail, et déclarer le bénéficiaire final.
                        </div>
                        <button onClick={()=>setContratDeplie(v=>!v)}
                          style={{ background:"none", border:"none", color:C.violet, fontWeight:700, fontSize:11.5, cursor:"pointer", padding:0, marginBottom:8, fontFamily:"inherit" }}>
                          {contratDeplie ? "▲ Masquer le contrat" : "▼ Lire le contrat (8 articles)"}
                        </button>
                        {contratDeplie && (
                          <div style={{ maxHeight:260, overflowY:"auto", background:"rgba(0,0,0,0.25)", borderRadius:8, padding:"10px 12px", marginBottom:10 }}>
                            {CONTRAT_CADRE_PRO.map(a => (
                              <div key={a.titre} style={{ marginBottom:12 }}>
                                <div style={{ color:C.text, fontWeight:700, fontSize:11.5, marginBottom:3 }}>{a.titre}</div>
                                <div style={{ color:C.textSub, fontSize:11, lineHeight:1.65, whiteSpace:"pre-line" }}>{a.texte}</div>
                              </div>
                            ))}
                          </div>
                        )}
                        <input value={signataire} onChange={e=>setSignataire(e.target.value)}
                          placeholder="Nom et prénom du signataire"
                          style={{ width:"100%", background:"rgba(255,255,255,0.05)", border:`1px solid ${C.border}`, borderRadius:8, color:C.text, fontSize:12.5, padding:"9px 11px", fontFamily:"inherit", marginBottom:7, boxSizing:"border-box" }} />
                        <input value={qualiteSignataire} onChange={e=>setQualiteSignataire(e.target.value)}
                          placeholder="Qualité — ex. gérant, directeur d'exploitation (facultatif)"
                          style={{ width:"100%", background:"rgba(255,255,255,0.05)", border:`1px solid ${C.border}`, borderRadius:8, color:C.text, fontSize:12.5, padding:"9px 11px", fontFamily:"inherit", marginBottom:9, boxSizing:"border-box" }} />
                        <button onClick={signerContratCadre} disabled={signatureEnCours}
                          style={{ width:"100%", padding:"11px", borderRadius:9, border:"none", background:signatureEnCours?C.grayLight:`linear-gradient(135deg,${C.violet},${C.indigo})`, color:"#fff", fontWeight:800, fontSize:13, cursor:signatureEnCours?"default":"pointer", fontFamily:"inherit" }}>
                          {signatureEnCours ? "Enregistrement…" : "J'accepte le contrat-cadre"}
                        </button>
                      </div>
                    )}
                    {contratAJour && (
                      <div style={{ color:C.success, fontSize:11, fontWeight:700, marginBottom:12 }}>
                        ✓ Contrat-cadre accepté{contratCadre?.accepte_le ? ` le ${new Date(contratCadre.accepte_le).toLocaleDateString("fr-FR")}` : ""}
                      </div>
                    )}
                    {/* La sélection nominative est le critère même qui distingue une
                        prestation de services d'une fourniture de main-d'œuvre : le
                        client décrit un besoin, la plateforme propose (CGPS art. 5.2).
                        Le vocabulaire compte autant que le mécanisme — « affecter » est
                        le verbe de l'intérim, et un contrôleur URSSAF lit l'écran avant
                        de lire les conditions générales. */}
                    <div style={{ background:"rgba(124,111,224,0.1)", border:"1px solid rgba(124,111,224,0.3)", borderRadius:9, padding:"10px 12px", marginBottom:12 }}>
                      <div style={{ color:C.violet, fontWeight:700, fontSize:12, marginBottom:3 }}>👥 Vous ne choisissez pas le professionnel</div>
                      <div style={{ color:C.textSub, fontSize:11, lineHeight:1.6 }}>
                        Pour une intervention chez un tiers, vous ne pouvez pas désigner une personne
                        déterminée (CGPS art. 5.2) : vous commandez un service, pas quelqu&apos;un.
                        Votre demande est proposée automatiquement aux professionnels indépendants
                        répondant à vos critères — métier, secteur, rayon d&apos;intervention,
                        disponibilité. Chacun reste libre de l&apos;accepter ou non, et vous pouvez
                        renoncer à votre commande avant confirmation. Le tarif ci-dessus reste celui
                        de votre commande.
                      </div>
                    </div>
                    {champ("beneficiaire", "Bénéficiaire final", "Nom et lieu — ex. Hôtel Riviera, Nice")}
                    {champ("service_vendu", "Service que vous lui avez vendu", "Ex. contrôle qualité de l'étage 3", 2)}
                    {champ("perimetre", "Périmètre et critères", "Ex. 24 chambres, grille de contrôle interne", 2)}
                    {champ("livrable", "Livrable attendu du prestataire", "Ex. grille remplie et remise en fin de journée", 2)}
                    {champ("organisateur", "Qui organise le travail sur place", "Nom et fonction — ex. Mme Y, gouvernante générale, notre salariée")}
                    {besoinAdresseFact && (
                      <div style={{ marginTop:6, marginBottom:10, paddingTop:12, borderTop:"1px solid rgba(240,180,41,0.2)" }}>
                        <div style={{ color:C.text, fontWeight:700, fontSize:12.5, marginBottom:4 }}>🧾 Votre adresse de facturation</div>
                        <div style={{ color:C.textSub, fontSize:11, lineHeight:1.6, marginBottom:10 }}>
                          L&apos;adresse de l&apos;intervention est celle de votre client : elle ne peut pas figurer sur votre facture.
                          Indiquez celle de votre entreprise ; elle sera enregistrée dans votre profil.
                        </div>
                        <Input label="Adresse" placeholder="12 rue de la Paix" value={adresseFact.adresse} onChange={e=>setAdresseFact(a=>({ ...a, adresse:e.target.value }))} />
                        <div style={{ display:"flex", gap:10 }}>
                          <div style={{ flex:"0 0 110px" }}><Input label="Code postal" placeholder="75001" inputMode="numeric" value={adresseFact.codePostal} onChange={e=>setAdresseFact(a=>({ ...a, codePostal:e.target.value }))} /></div>
                          <div style={{ flex:1 }}><Input label="Ville" placeholder="Paris" value={adresseFact.ville} onChange={e=>setAdresseFact(a=>({ ...a, ville:e.target.value }))} /></div>
                        </div>
                      </div>
                    )}
                    {!declarationComplete && (
                      <div style={{ color:C.accentGold, fontSize:11.5, fontWeight:600 }}>
                        {besoinAdresseFact
                          ? "Ces cinq éléments et votre adresse de facturation (code postal à 5 chiffres) sont nécessaires pour valider la réservation."
                          : "Ces cinq éléments sont nécessaires pour valider la réservation."}
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })()}
          <Btn full disabled={!!horsZone || !declarationComplete} onClick={async()=>{ if (besoinAdresseFact && !(await enregistrerAdresseFacturation())) return; onNavigate("stripe_pay",{ amount: totalGlobalNum, tarifHoraire, hours, date: startDate||"", dateFin: (!isUrgent && missionType === "range" && nbJours > 1) ? endDate : undefined, startTime: isUrgent ? urgentStartTime : (startTime||"08:00"), isUrgent: isUrgent||false, description: description.trim()||undefined, adresse: adresse.trim()||undefined, ville: ville.trim()||undefined, cp: cp.trim()||undefined, tiersDeclaration: chezTiers ? tiersDecl : undefined, lieuDeclare: estPro ? (chezTiers ? "tiers" : "etablissement_propre") : undefined, recurrence: (chaqueSemaine && !isUrgent && missionType === "single" && !chezTiers) ? "weekly" : undefined, contratSigne: !!clientContractSignedAt }); }} style={{ background: isUrgent?C.accent:undefined }}>
            {isUrgent?"🚀":"✅"} Confirmer & payer {totalGlobal} €
          </Btn>
        </>}

        {step===4 && (
          <div style={{ textAlign:"center", paddingTop:10 }}>
            {/* Cashback gagné — confirmation */}
            {(() => {
              const missionsAvecCelleCi = (walletInfo.missionsThisMonth || 0) + 1;
              const earned = calcCashback(totalGlobalNum, missionsAvecCelleCi);
              const tier = getCashbackTier(missionsAvecCelleCi);
              return (
                <div style={{ background:`${C.success}12`, border:`1px solid ${C.success}30`, borderRadius:r, padding:"16px", marginBottom:20, display:"flex", gap:12, alignItems:"center" }}>
                  <div style={{ width:44, height:44, borderRadius:12, background:`${C.success}20`, display:"flex", alignItems:"center", justifyContent:"center", fontSize:22 }}>💰</div>
                  <div style={{ flex:1, textAlign:"left" }}>
                    <div style={{ fontWeight:700, color:C.success, fontSize:14, marginBottom:2 }}>+{formatMontant(earned)} de cashback gagné !</div>
                    <div style={{ color:C.textSub, fontSize:12 }}>Crédit dans 24h · Palier {tier.icon} {tier.label} ({tauxCashback(tier)})</div>
                  </div>
                </div>
              );
            })()}
            <div style={{ fontSize:60, marginBottom:14 }}>{isUrgent?"🚀":"✅"}</div>
            <h3 style={{ color:C.text, fontSize:21, fontWeight:700, marginBottom:6, fontFamily:font.display }}>
              {isUrgent ? "Prestation urgente envoyée !" : "Réservation confirmée !"}
            </h3>
            <p style={{ color:C.textSub, fontSize:14, marginBottom:24, lineHeight:1.7 }}>
              {isUrgent
                ? <>Votre demande a été envoyée à {p.name || "votre prestataire"}, qui a 20 minutes pour l'accepter. Le paiement de <strong style={{ color:C.accent }}>{totalGlobal} €</strong> est sécurisé via Stripe.</>
                : <>Le paiement de <strong style={{ color:C.violet }}>{totalGlobal} €</strong> est sécurisé via Stripe et sera versé au prestataire 48 h après la fin de la prestation.</>
              }
            </p>
            <div style={{ background:"#0D1B3E", borderRadius:18, padding:"18px", marginBottom:18, boxShadow:"0 2px 12px rgba(0,0,0,0.4)", textAlign:"left" }}>
              <h4 style={{ margin:"0 0 12px", color:C.text, fontSize:14, fontWeight:800 }}>📋 Prochaines étapes</h4>
              {(isUrgent
                ? ["Un prestataire accepte la prestation","Vous recevez une notification immédiate","Suivez son arrivée en temps réel","Validation + paiement libéré"]
                : ["Le prestataire confirme sa venue","Suivez son arrivée en temps réel","Prestation effectuée → Validation mutuelle","Paiement libéré automatiquement"]
              ).map((s,i)=>(
                <div key={i} style={{ display:"flex", gap:10, alignItems:"center", padding:"8px 0", borderBottom:i<3?`1px solid ${C.grayLight}`:"none" }}>
                  <div style={{ width:24, height:24, borderRadius:"50%", background:`${isUrgent?C.accent:C.violet}18`, display:"flex", alignItems:"center", justifyContent:"center", fontSize:12, fontWeight:800, color:isUrgent?C.accent:C.violet, flexShrink:0 }}>{i+1}</div>
                  <span style={{ color:C.textSub, fontSize:13 }}>{s}</span>
                </div>
              ))}
            </div>
            <Btn full onClick={()=>onNavigate("tracking",provider)}>📍 Suivre en temps réel</Btn>
            <button onClick={()=>onNavigate("home")} style={{ background:"none", border:"none", color:C.textSub, cursor:"pointer", marginTop:12, fontSize:13 }}>Retour à l'accueil</button>
          </div>
        )}
      </div>
    </div>
  );
}

export function TrackingScreen({ provider, missionId, onNavigate, clientCoords: clientCoordsFromApp }) {
  const p = provider;
  const [providerName, setProviderName] = useState(p?.name || null);
  const [timelineStatus, setTimelineStatus] = useState("enroute");
  const [eta, setEta] = useState(null);
  const statusMap = ["enroute","enroute","in_progress","done"];
  const [step, setStep] = useState(0);
  const [extraHoursModal, setExtraHoursModal] = useState(false);
  const [extraHoursValue, setExtraHoursValue] = useState(1);
  const [extraHoursStatus, setExtraHoursStatus] = useState(null); // null | "pending" | "accepted" | "refused"
  const [extraHoursSending, setExtraHoursSending] = useState(false);
  // Pointage réel du démarrage : il fixe la fin, donc la fermeture de la
  // fenêtre des heures supplémentaires.
  const [startedAtTrack, setStartedAtTrack] = useState(null);
  // L'horaire prévu de la prestation : sur plusieurs jours, il dit quelle
  // journée est en cours (heures supplémentaires) et lesquelles n'ont pas
  // commencé (modification de la commande).
  const [planTrack, setPlanTrack] = useState(null);
  const [extraHoursPortee, setExtraHoursPortee] = useState("jour"); // "jour" | "commande"
  const [showTrackingCancel, setShowTrackingCancel] = useState(false);
  const [trackingCancelling, setTrackingCancelling] = useState(false);
  const [gpsPosition, setGpsPosition] = useState(null);
  const [clientCoords, setClientCoords] = useState(clientCoordsFromApp || null);
  const [showContractModal, setShowContractModal] = useState(false);
  const [contractMissionData, setContractMissionData] = useState(null);

  const resolvedMissionId = missionId || p?._missionId;

  useEffect(() => {
    if (clientCoords || !navigator.geolocation) return;
    navigator.geolocation.getCurrentPosition(
      pos => setClientCoords({ lat: pos.coords.latitude, lng: pos.coords.longitude }),
      () => {}
    );
  }, []);

  // Nom ET PHOTO du prestataire.
  //
  // Cet écran, ouvert pendant la prestation, n'affichait qu'un émoji 👤 : le
  // client qui s'en servait pour suivre l'arrivée de quelqu'un n'avait, à
  // l'instant où cette personne sonnait, aucun visage à comparer. La photo est
  // lue ici même, sans dépendre du catalogue public — dont le filtrage laissait
  // régulièrement le client sans rien.
  const [photoPresta, setPhotoPresta] = useState(p?.photo_url || null);
  // Le nom complet est lu par le serveur, qui vérifie que la prestation est celle du client : le
  // catalogue ne donne que l'initiale du nom, et la base refuse au navigateur
  // la lecture du profil d'autrui (l'ancienne lecture directe échouait en silence).
  useEffect(() => {
    if (!resolvedMissionId) return;
    let actif = true;
    (async () => {
      try {
        const { data: sd } = await supabase.auth.getSession();
        const r = await fetch("/api/missions", {
          method: "POST",
          headers: { "Content-Type": "application/json", "Authorization": `Bearer ${sd?.session?.access_token || ""}` },
          body: JSON.stringify({ action: "identite_prestataire", mission_id: resolvedMissionId }),
        });
        const j = await r.json().catch(() => ({}));
        if (!r.ok) { console.error("[suivi] identité du prestataire illisible :", r.status, j.error || ""); return; }
        if (!actif) return;
        const complet = [j.prenom, j.nom].filter(Boolean).join(" ");
        if (complet) setProviderName(complet);
      } catch (e) {
        console.error("[suivi] identité du prestataire illisible :", e.message);
      }
    })();
    return () => { actif = false; };
  }, [resolvedMissionId]);

  // Poll prestation status + prestataire GPS every 20s
  useEffect(()=>{
    if(!resolvedMissionId) return;
    let mounted = true;

    const poll = async () => {
      if(!mounted) return;
      // Poll prestation status
      const { data } = await supabase.from("missions").select("status,extra_hours_status,extra_hours_portee,arrived_at,started_at,date,date_debut,date_fin,heure_debut,hours,tarif_horaire,heures_ajoutees_dernier_jour,heures_ajoutees_detail").eq("id",resolvedMissionId).single();
      if(!mounted || !data) return;
      setPlanTrack(data);
      if(data.status==="completed"){ setStep(3); setTimelineStatus("done"); setEta(0); }
      else if(data.status==="closed"||data.status==="cancelled"||data.status==="refused"){ setStep(4); setTimelineStatus("done"); setEta(0); }
      else if(data.started_at || data.status==="in_progress"){ setStep(2); setTimelineStatus("in_progress"); setEta(0); }
      else if(data.status==="assigned" && data.arrived_at){ setStep(1); setTimelineStatus("enroute"); }
      else if(data.status==="assigned"){ setStep(0); setTimelineStatus("enroute"); }
      if(data.extra_hours_status) setExtraHoursStatus(data.extra_hours_status);
      setStartedAtTrack(data.started_at || null);

      // Poll GPS position
      const { data:{ session: posSession } } = await supabase.auth.getSession();
      const posRes = await fetch("/api/missions", {
        method:"POST",
        headers:{"Content-Type":"application/json", ...(posSession?.access_token ? {"Authorization":`Bearer ${posSession.access_token}`} : {})},
        body: JSON.stringify({ action:"get_position", mission_id:resolvedMissionId }),
      }).then(r=>r.json()).catch(()=>null);
      if(posRes?.lat != null && posRes?.lng != null && mounted) {
        setGpsPosition({ lat:posRes.lat, lng:posRes.lng, updated_at:posRes.updated_at });
        // Calculer distance et ETA réels
        setClientCoords(prev => {
          if (prev) {
            const km = haversineKm(prev.lat, prev.lng, posRes.lat, posRes.lng);
            setEta(Math.round(km * 2));  // ~30 km/h en ville → 2 min/km
          }
          return prev;
        });
      }
    };

    poll();
    const iv = setInterval(poll, 20000);
    return ()=>{ mounted=false; clearInterval(iv); };
  },[resolvedMissionId]);

  // Realtime: react instantly when prestataire checks in or mission status changes
  useEffect(() => {
    if (!resolvedMissionId) return;
    const channel = supabase
      .channel(`tracking_${resolvedMissionId}`)
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "missions", filter: `id=eq.${resolvedMissionId}` }, (payload) => {
        const d = payload.new;
        if (!d) return;
        if(d.status==="completed"){ setStep(3); setTimelineStatus("done"); setEta(0); }
        else if(d.status==="closed"||d.status==="cancelled"||d.status==="refused"){ setStep(4); setTimelineStatus("done"); setEta(0); }
        else if(d.started_at || d.status==="in_progress"){ setStep(2); setTimelineStatus("in_progress"); setEta(0); }
        else if(d.status==="assigned" && d.arrived_at){ setStep(1); setTimelineStatus("enroute"); }
        else if(d.status==="assigned"){ setStep(0); setTimelineStatus("enroute"); }
        if(d.extra_hours_status) setExtraHoursStatus(d.extra_hours_status);
        if (d.started_at !== undefined) setStartedAtTrack(d.started_at || null);
      })
      .subscribe();
    return () => { supabase.removeChannel(channel); };
  }, [resolvedMissionId]);

  // « En route » s'affichait dès l'acceptation, même pour une prestation dans
  // trois jours. Le seul signe réel d'un départ est la position que partage le
  // prestataire — et le serveur ne la rend que dans la fenêtre de la prestation.
  // Tant qu'elle n'arrive pas, la prestation est seulement confirmée.
  const enRoute = step === 0 && !!gpsPosition;
  const statusLabels = [enRoute ? "En route vers vous" : "Prestation confirmée","Arrivé sur place","Prestation en cours","Prestation terminée"];
  const etapeFrise = timelineStatus === "enroute" && step === 0 && !enRoute ? "signed" : timelineStatus;

  return (
    <div style={{ minHeight:"100%", background:`linear-gradient(180deg, #0A1628 0%, #0D1B3E 100%)`, paddingBottom:80 }}>
      <div style={{ background:"linear-gradient(135deg,#0A1628,#162547)", borderBottom:`1px solid ${C.border}`, padding:"48px 22px 24px" }}>
        <h2 style={{ color:C.text, fontSize:20, fontWeight:700, margin:"0 0 4px", fontFamily:font.display }}>📍 Suivi en temps réel</h2>
        <div style={{ display:"flex", gap:8, alignItems:"center", marginTop:6 }}>
          <div style={{ width:8, height:8, borderRadius:"50%", background:C.success, boxShadow:`0 0 8px ${C.success}` }} />
          <p style={{ color:C.textSub, fontSize:13, margin:0 }}>{statusLabels[step]}</p>
        </div>
      </div>

      <div style={{ padding:"22px 18px" }}>
        {/* Map */}
        <div style={{ background:"#0D1B3E", border:`1px solid ${C.border}`, borderRadius:r+4, overflow:"hidden", marginBottom:16 }}>
          <div style={{ position:"relative", overflow:"hidden" }}>
            {gpsPosition ? (
              <a href={`https://maps.apple.com/?q=${gpsPosition.lat},${gpsPosition.lng}`} target="_blank" rel="noreferrer" style={{ display:"block", textDecoration:"none" }}>
                <img
                  alt="Position prestataire"
                  width="100%"
                  height="180"
                  style={{ display:"block", objectFit:"cover" }}
                  src={`https://staticmap.openstreetmap.de/staticmap.php?center=${gpsPosition.lat},${gpsPosition.lng}&zoom=15&size=480x180&markers=${gpsPosition.lat},${gpsPosition.lng},red`}
                  onError={e => { e.target.style.display="none"; e.target.nextSibling.style.display="flex"; }}
                />
                <div style={{ display:"none", height:180, background:`linear-gradient(135deg, #0A1628, #162547)`, alignItems:"center", justifyContent:"center", flexDirection:"column", gap:6 }}>
                  <div style={{ fontSize:36 }}>📍</div>
                  <div style={{ color:C.textMuted, fontSize:12 }}>Appuyer pour ouvrir la carte</div>
                </div>
              </a>
            ) : (
              <div style={{ height:180, background:`linear-gradient(135deg, #0A1628, #162547)`, display:"flex", flexDirection:"column", alignItems:"center", justifyContent:"center" }}>
                <div style={{ fontSize:36, marginBottom:6 }}>📍</div>
                <div style={{ color:C.textMuted, fontSize:12 }}>Localisation en attente…</div>
              </div>
            )}
            <div style={{ position:"absolute", bottom:12, right:12, background:C.violet, borderRadius:20, padding:"5px 12px", color:C.white, fontSize:11, fontWeight:700 }}>
              {providerName || p?.name || "Prestataire"} {enRoute && eta!=null && eta>0 ? `· ~${eta} min` : enRoute ? "· En route" : step===0 ? "· Confirmée" : "· Sur place"}
            </div>
          </div>
          <div style={{ padding:"13px 16px", display:"flex", gap:12, alignItems:"center", borderTop:`1px solid ${C.border}` }}>
            <div style={{ width:40, height:40, borderRadius:12, background:`${p?.color||C.violet}22`, display:"flex", alignItems:"center", justifyContent:"center", fontSize:22, overflow:"hidden" }}>
              {photoPresta
                ? <img src={photoPresta} alt={`Photo de ${providerName || "votre prestataire"}`} style={{ width:"100%", height:"100%", objectFit:"cover" }} />
                : (p?.avatar||"👤")}
            </div>
            <div style={{ flex:1 }}>
              <div style={{ fontWeight:700, color:C.text, fontSize:14 }}>{providerName || p?.name || "Prestataire"}</div>
              <div style={{ color:C.textSub, fontSize:12 }}>{p?.jobTitle||p?.role||""}</div>
            </div>
            <button onClick={()=>onNavigate("chat",p)} style={{ background:`${C.violet}15`, border:`1px solid ${C.violet}30`, borderRadius:12, padding:"9px 14px", cursor:"pointer", color:C.violet, fontWeight:700, fontSize:13, fontFamily:"inherit" }}>💬 Chat</button>
          </div>
        </div>

        {/* Timeline */}
        <div style={{ background:"#0D1B3E", border:`1px solid ${C.border}`, borderRadius:r, padding:"18px", marginBottom:16 }}>
          <div style={{ fontWeight:700, color:C.text, fontSize:14, marginBottom:4 }}>Progression de la prestation</div>
          <MissionTimeline status={etapeFrise} />
        </div>

        {/* Bouton voir le contrat */}
        <button onClick={async () => {
          if (!contractMissionData && resolvedMissionId) {
            const { data } = await supabase.from("missions").select("metier,sector,date,heure_debut,hours,tarif_horaire,montant_total,titre,ville,adresse,contrat_presta_signe_at").eq("id", resolvedMissionId).single();
            setContractMissionData(data || {});
          }
          setShowContractModal(true);
        }} style={{ width:"100%", padding:"12px", borderRadius:10, border:"1px solid rgba(124,111,224,0.35)", background:"rgba(124,111,224,0.08)", color:C.violet, fontWeight:600, fontSize:13, cursor:"pointer", fontFamily:"inherit", marginBottom:12, display:"flex", alignItems:"center", justifyContent:"center", gap:8 }}>
          📄 Voir le contrat de prestation
        </button>

        {/* Modal contrat */}
        {showContractModal && (
          <div style={{ position:"fixed", overflowY:"auto", inset:0, background:"rgba(0,0,0,0.85)", zIndex:9999, display:"flex", alignItems:"safe flex-end", justifyContent:"safe center" }}>
            <div style={{ background:"#0D1B3E", borderRadius:"20px 20px 0 0", padding:"28px 22px 40px", width:"100%", maxWidth:480, maxHeight:"85vh", overflowY:"auto" }}>
              <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center", marginBottom:20 }}>
                <h3 style={{ color:C.text, fontSize:17, fontWeight:800, margin:0 }}>📄 Contrat de prestation</h3>
                <button onClick={() => setShowContractModal(false)} style={{ background:"transparent", border:"none", color:C.textMuted, fontSize:22, cursor:"pointer", lineHeight:1, padding:0 }}>×</button>
              </div>
              <div style={{ background:"rgba(16,217,143,0.08)", border:"1px solid rgba(16,217,143,0.25)", borderRadius:10, padding:"10px 14px", marginBottom:18, display:"flex", alignItems:"center", gap:8 }}>
                <span style={{ fontSize:16 }}>✅</span>
                <span style={{ color:C.success, fontWeight:700, fontSize:13 }}>Contrat signé par les deux parties</span>
              </div>
              <div style={{ display:"flex", flexDirection:"column", gap:10 }}>
                {[
                  ["Prestataire", providerName || p?.name || "—"],
                  ["Rôle", p?.jobTitle || p?.role || contractMissionData?.sector || "—"],
                  ["Prestation", contractMissionData?.titre || contractMissionData?.metier || "—"],
                  ["Date", contractMissionData?.date || "—"],
                  ["Heure", contractMissionData?.heure_debut || "—"],
                  ["Durée", contractMissionData?.hours ? `${contractMissionData.hours}h` : "—"],
                  ["Lieu", [contractMissionData?.adresse, contractMissionData?.ville].filter(Boolean).join(", ") || "—"],
                  ["Tarif horaire", contractMissionData?.tarif_horaire ? `${Number(contractMissionData.tarif_horaire).toFixed(2).replace(".", ",")} € ${mentionTaxe()}/h` : "—"],
                  ["Montant total", contractMissionData?.montant_total ? `${Number(contractMissionData.montant_total).toFixed(2).replace(".", ",")} € ${mentionTaxe()}` : "—"],
                ].map(([label, value]) => (
                  <div key={label} style={{ display:"flex", justifyContent:"space-between", alignItems:"flex-start", borderBottom:"1px solid rgba(255,255,255,0.06)", paddingBottom:8 }}>
                    <span style={{ color:C.textSub, fontSize:13 }}>{label}</span>
                    <span style={{ color:C.text, fontWeight:600, fontSize:13, textAlign:"right", maxWidth:"55%" }}>{value}</span>
                  </div>
                ))}
              </div>
              <p style={{ color:C.textMuted, fontSize:11, marginTop:18, textAlign:"center", lineHeight:1.6 }}>
                Ce contrat a été accepté électroniquement par les deux parties via la plateforme ALANE conformément aux CGU.
              </p>
              <button onClick={() => setShowContractModal(false)} style={{ width:"100%", marginTop:16, padding:"13px", borderRadius:12, border:"none", background:C.violet, color:"#fff", fontWeight:700, fontSize:15, cursor:"pointer", fontFamily:"inherit" }}>
                Fermer
              </button>
            </div>
          </div>
        )}

        {/* Heures supplémentaires — dès que le prestataire est sur place, et
            jusqu'à vingt minutes après la fin. La demande n'était bornée par
            rien : elle restait proposée sur une prestation terminée depuis des
            heures, alors que l'accepter rallonge la durée facturée.

            Sur plusieurs jours (06/10/2026), deux demandes distinctes : des
            heures supplémentaires pour la JOURNÉE EN COURS, ou la
            modification de la commande pour les journées PAS ENCORE
            COMMENCÉES. Le même calcul que le serveur (`porteeDemande`). */}
        {(() => {
          const planSuivi = { ...(planTrack || contractMissionData || {}), started_at: startedAtTrack };
          const multiJours = !!planTrack && surPlusieursJours(planSuivi);
          const suppOuverte = step >= 1 && step < 3 && (multiJours
            ? porteeDemande(planSuivi, "jour").ok
            : fenetreHeuresSupp(finPremierJourMs(planSuivi)).ouverte);
          const commandeOuverte = multiJours && step < 3 && porteeDemande(planSuivi, "commande").ok;
          if (!suppOuverte && !commandeOuverte) return null;
          const estCommande = planTrack?.extra_hours_portee === "commande";
          const ouvrir = (portee) => { setExtraHoursPortee(portee); setExtraHoursModal(true); };
          const boutons = (
            <div style={{ display:"flex", flexDirection:"column", gap:8 }}>
              {suppOuverte && (
                <button onClick={()=>ouvrir("jour")} style={{ width:"100%", padding:"13px", borderRadius:r, border:`1px solid ${C.accentGold}55`, background:`${C.accentGold}10`, color:C.accentGold, fontWeight:700, fontSize:14, cursor:"pointer", fontFamily:"inherit", display:"flex", alignItems:"center", justifyContent:"center", gap:8 }}>
                  ⏱ {multiJours ? "Prestation supplémentaire aujourd'hui" : "Demander une prestation supplémentaire"}
                </button>
              )}
              {commandeOuverte && (
                <button onClick={()=>ouvrir("commande")} style={{ width:"100%", padding:"13px", borderRadius:r, border:"1px solid rgba(124,111,224,0.35)", background:"rgba(124,111,224,0.08)", color:C.violet, fontWeight:700, fontSize:14, cursor:"pointer", fontFamily:"inherit", display:"flex", alignItems:"center", justifyContent:"center", gap:8 }}>
                  ✏️ Modifier la commande (journées à venir)
                </button>
              )}
            </div>
          );
          return (
            <div style={{ marginBottom:16 }}>
              {extraHoursStatus === "pending" ? (
                <div style={{ background:`${C.accentGold}10`, border:`1px solid ${C.accentGold}44`, borderRadius:r, padding:"14px 16px", display:"flex", alignItems:"center", gap:10 }}>
                  <div style={{ width:10, height:10, borderRadius:"50%", background:C.accentGold, boxShadow:`0 0 8px ${C.accentGold}`, flexShrink:0, animation:"pulse 1.5s ease-in-out infinite" }} />
                  <div>
                    <div style={{ fontWeight:700, color:C.accentGold, fontSize:13 }}>{estCommande ? "✏️ Modification en attente…" : "⏱ Demande en attente…"}</div>
                    <div style={{ color:C.textSub, fontSize:12, marginTop:2 }}>En attente de la confirmation du prestataire</div>
                  </div>
                </div>
              ) : extraHoursStatus === "accepte_presta" ? (
                <div style={{ background:`${C.accentGold}10`, border:`1px solid ${C.accentGold}44`, borderRadius:r, padding:"12px 16px", fontSize:13, color:C.text, lineHeight:1.6 }}>
                  ✅ Le prestataire a accepté. Réglez le montant depuis <strong>Mes réservations</strong> pour confirmer.
                </div>
              ) : extraHoursStatus === "accepted" ? (
                <>
                  <div style={{ background:`${C.success}10`, border:`1px solid ${C.success}44`, borderRadius:r, padding:"12px 16px", fontSize:13, color:C.success, fontWeight:700, marginBottom:8 }}>
                    ✅ {estCommande ? "Commande modifiée" : "Prestation supplémentaire acceptée par le prestataire"}
                  </div>
                  {multiJours && boutons}
                </>
              ) : extraHoursStatus === "refused" ? (
                <div style={{ background:"rgba(242,94,94,0.08)", border:"1px solid rgba(242,94,94,0.3)", borderRadius:r, padding:"12px 16px", fontSize:13, color:"#F25E5E" }}>
                  <div style={{ marginBottom:10 }}>❌ Le prestataire n'a pas pu accepter la prolongation. Vous pouvez faire une nouvelle demande :</div>
                  {boutons}
                </div>
              ) : boutons}
            </div>
          );
        })()}

        {/* Modal heures supplémentaires */}
        {extraHoursModal && (
          <div style={{ position:"fixed", overflowY:"auto", inset:0, background:"rgba(0,0,0,0.8)", zIndex:9999, display:"flex", alignItems:"safe center", justifyContent:"safe center" }}>
            <div style={{ background:"#0D1B3E", borderRadius:20, padding:24, margin:20, maxWidth:360, width:"100%" }}>
              {(() => {
                const pd = planTrack && surPlusieursJours(planTrack) ? porteeDemande({ ...planTrack, started_at: startedAtTrack }, extraHoursPortee) : null;
                return extraHoursPortee === "commande" ? (
                  <>
                    <h3 style={{ color:C.text, fontSize:17, fontWeight:800, margin:"0 0 6px" }}>✏️ Modifier la commande</h3>
                    <p style={{ color:C.textSub, fontSize:13, margin:"0 0 20px", lineHeight:1.6 }}>
                      Les heures ajoutées valent pour chacune des {pd?.ok ? pd.jours : "—"} journée(s) qui n'ont pas encore commencé. Le prestataire devra accepter. Pour réduire la commande, passez par l'annulation.
                    </p>
                  </>
                ) : (
                  <>
                    <h3 style={{ color:C.text, fontSize:17, fontWeight:800, margin:"0 0 6px" }}>⏱ Prestation supplémentaire{pd ? " aujourd'hui" : ""}</h3>
                    <p style={{ color:C.textSub, fontSize:13, margin:"0 0 20px", lineHeight:1.6 }}>
                      Le prestataire devra accepter cette prolongation. Le montant sera ajusté en conséquence.
                      {pd && " Elle ne vaut que pour la journée en cours ; pour les journées à venir, modifiez la commande."}
                    </p>
                  </>
                );
              })()}
              <div style={{ marginBottom:20 }}>
                <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center", marginBottom:8 }}>
                  <span style={{ color:C.textSub, fontSize:13 }}>{extraHoursPortee === "commande" ? "Heures à ajouter par journée" : "Heures à ajouter"}</span>
                  <span style={{ color:C.text, fontWeight:800, fontSize:20 }}>{extraHoursValue}h</span>
                </div>
                <input type="range" min={1} max={8} step={1} value={extraHoursValue} onChange={e=>setExtraHoursValue(Number(e.target.value))}
                  style={{ width:"100%", accentColor:C.accentGold }} />
                <div style={{ display:"flex", justifyContent:"space-between", fontSize:11, color:C.textMuted, marginTop:4 }}>
                  <span>1h min</span><span>8h max</span>
                </div>
              </div>
              {/* L'estimation annonçait « heures × tarif », arrondie à l'euro :
                  elle oubliait les frais de service, que le client règle
                  pourtant sur une prolongation comme sur la prestation
                  initiale. Le chiffre affiché était donc systématiquement
                  inférieur à ce qui allait être demandé. On passe par
                  `prixHeuresSupp`, la fonction que le serveur utilise pour
                  facturer — un seul calcul, pas deux qui divergent. */}
              {(() => {
                const tarifEstime = Number(planTrack?.tarif_horaire || contractMissionData?.tarif_horaire || p?.rateNum || 0);
                const pd = planTrack && surPlusieursJours(planTrack) ? porteeDemande({ ...planTrack, started_at: startedAtTrack }, extraHoursPortee) : null;
                const nbJours = pd?.ok ? pd.jours : 1;
                const d = prixHeuresSupp(extraHoursValue, tarifEstime, nbJours);
                const fr = (v) => Number(v || 0).toFixed(2).replace(".", ",");
                return (
                  <div style={{ background:`${C.accentGold}12`, borderRadius:10, padding:"10px 14px", marginBottom:20, fontSize:13, color:C.text }}>
                    {d.total > 0 ? (
                      <>
                        💳 Estimation : <strong>{fr(d.total)} €</strong>
                        <div style={{ color:C.textSub, fontSize:11.5, marginTop:4, lineHeight:1.6 }}>
                          {extraHoursValue} h × {fr(tarifEstime)} €{nbJours > 1 ? ` × ${nbJours} journées` : ""} = {fr(d.partPrestataire)} € · frais de service {fr(d.fraisService)} €
                        </div>
                      </>
                    ) : (
                      <>💳 Le montant vous sera indiqué dès que le prestataire aura chiffré la prolongation.</>
                    )}
                    <div style={{ color:C.textMuted, fontSize:11, marginTop:6, lineHeight:1.6 }}>
                      Rien n'est débité maintenant. Le prestataire peut proposer un autre tarif ; vous verrez le montant exact et vous resterez libre de refuser.
                    </div>
                  </div>
                );
              })()}
              <div style={{ display:"flex", gap:10 }}>
                <button onClick={()=>setExtraHoursModal(false)} style={{ flex:1, padding:"12px", borderRadius:12, border:`1px solid ${C.border}`, background:"transparent", color:C.textSub, fontWeight:600, fontSize:14, cursor:"pointer", fontFamily:"inherit" }}>Annuler</button>
                <button disabled={extraHoursSending} onClick={async()=>{
                  setExtraHoursSending(true);
                  const { data:{ session } } = await supabase.auth.getSession();
                  const r = await fetch("/api/missions", {
                    method:"POST",
                    headers:{"Content-Type":"application/json","Authorization":`Bearer ${session?.access_token||""}`},
                    body: JSON.stringify({ action:"request_extra_hours", mission_id:resolvedMissionId, extra_hours:extraHoursValue, portee:extraHoursPortee }),
                  });
                  if (r.ok) { setExtraHoursStatus("pending"); setPlanTrack(prev => prev ? { ...prev, extra_hours_portee: extraHoursPortee } : prev); setExtraHoursModal(false); }
                  else {
                    // Un échec silencieux laissait le client persuadé d'avoir
                    // envoyé sa demande — et attendre une réponse qui ne
                    // viendrait jamais.
                    const j = await r.json().catch(() => ({}));
                    console.error("[heures supp] demande refusée :", j?.error || r.status);
                    showToast(j?.error || "Demande non envoyée — réessayez.", "error");
                  }
                  setExtraHoursSending(false);
                }} style={{ flex:2, padding:"12px", borderRadius:12, border:"none", background:C.accentGold, color:"#fff", fontWeight:800, fontSize:14, cursor:extraHoursSending?"default":"pointer", opacity:extraHoursSending?0.6:1, fontFamily:"inherit" }}>
                  {extraHoursSending ? "Envoi…" : "Envoyer la demande →"}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Annulation prestation — visible step 0 à 2 */}
        {step < 3 && step !== 4 && !showTrackingCancel && (
          <button onClick={()=>setShowTrackingCancel(true)} style={{ width:"100%", marginTop:8, padding:"11px", borderRadius:10, border:"1px solid rgba(242,94,94,0.35)", background:"transparent", color:"#F25E5E", fontWeight:600, fontSize:13, cursor:"pointer", fontFamily:"inherit" }}>
            ✕ Annuler la prestation
          </button>
        )}
        {step === 4 && (
          <div style={{ background:"rgba(242,94,94,0.08)", border:"1px solid rgba(242,94,94,0.3)", borderRadius:r, padding:"20px 16px", textAlign:"center" }}>
            <div style={{ fontSize:14, color:"#F25E5E", fontWeight:700, marginBottom:12 }}>❌ Cette prestation a été annulée</div>
            <button onClick={()=>onNavigate("home")} style={{ padding:"11px 24px", borderRadius:10, border:"none", background:C.violet, color:"#fff", fontWeight:700, fontSize:13, cursor:"pointer", fontFamily:"inherit" }}>
              Retour à l'accueil
            </button>
          </div>
        )}
        {showTrackingCancel && (
          <div style={{ position:"fixed", overflowY:"auto", inset:0, background:"rgba(0,0,0,0.75)", zIndex:9000, display:"flex", alignItems:"safe flex-end", justifyContent:"safe center" }}>
            <div style={{ background:"#0D1B3E", borderRadius:"20px 20px 0 0", padding:"28px 22px 36px", width:"100%", maxWidth:480 }}>
              <div style={{ fontSize:28, textAlign:"center", marginBottom:10 }}>⚠️</div>
              <div style={{ fontWeight:800, color:"#F25E5E", fontSize:17, textAlign:"center", marginBottom:8 }}>Annuler la prestation ?</div>
              <div style={{ color:"rgba(255,255,255,0.65)", fontSize:13, textAlign:"center", lineHeight:1.6, marginBottom:20 }}>L'annulation est immédiate. Le remboursement dépend de la politique d'annulation.</div>
              <div style={{ display:"flex", gap:10 }}>
                <button onClick={()=>setShowTrackingCancel(false)} disabled={trackingCancelling} style={{ flex:1, padding:"12px", borderRadius:10, border:"1px solid rgba(255,255,255,0.15)", background:"transparent", color:"rgba(255,255,255,0.6)", fontWeight:700, fontSize:13, cursor:"pointer", fontFamily:"inherit" }}>Garder</button>
                <button onClick={async()=>{
                  setTrackingCancelling(true);
                  const { data:{ session } } = await supabase.auth.getSession();
                  // L'écran ne passe en « annulée » que si le serveur a accepté.
                  // Il basculait auparavant quoi qu'il arrive : le client repartait
                  // en croyant sa prestation annulée alors qu'elle courait toujours.
                  try {
                    const r = await fetch("/api/missions", { method:"POST", headers:{"Content-Type":"application/json","Authorization":`Bearer ${session?.access_token||""}`}, body: JSON.stringify({ action:"cancel_client", mission_id:resolvedMissionId }) });
                    const j = await r.json().catch(()=>({}));
                    if (r.ok) { setStep(4); setShowTrackingCancel(false); }
                    else showToast(j.error || "Annulation refusée — la prestation est maintenue.");
                  } catch { showToast("Annulation impossible — vérifiez votre connexion."); }
                  setTrackingCancelling(false);
                }} disabled={trackingCancelling} style={{ flex:1, padding:"12px", borderRadius:10, border:"none", background:"#F25E5E", color:"#fff", fontWeight:700, fontSize:13, cursor:trackingCancelling?"default":"pointer", fontFamily:"inherit" }}>
                  {trackingCancelling ? "Annulation…" : "Confirmer"}
                </button>
              </div>
            </div>
          </div>
        )}
        {step===3 && (
          <Btn full variant="success" onClick={()=>onNavigate("validation",provider)} style={{ fontSize:15, padding:"16px" }}>
            ✅ Valider la prestation
          </Btn>
        )}
      </div>
    </div>
  );
}

export function ValidationScreen({ provider, missionId, onNavigate }) {
  // ÉCRAN DU CLIENT SEUL (13/10/2026).
  //
  // Il présentait côte à côte la validation du client ET celle du prestataire,
  // toutes deux sur le téléphone du client ; un curseur « heures réelles » qui
  // n'était envoyé nulle part ; une note et un commentaire écrits directement
  // dans `missions` depuis le navigateur — refusés par la base, donc perdus sans
  // un mot ; et, au bout, l'annonce d'un paiement déjà versé au prestataire —
  // affichée même quand le serveur refusait la validation, et fausse de toute façon : le
  // versement part à la fin du délai de contestation de 48 h (CGPS art. 17.1).
  //
  // Désormais : le prestataire confirme depuis son propre espace ; ici, le
  // client note, puis valide par /api/missions « complete », qui calcule les
  // heures et l'argent. L'avis passe par « submit_rating », une fois la
  // prestation terminée. Rien n'est annoncé que le serveur n'a pas confirmé.
  const p = provider;
  const [mission,setMission]=useState(null);
  const [lectureKo,setLectureKo]=useState(false);
  const [clientRating,setClientRating]=useState(0);
  const [clientComment,setClientComment]=useState("");
  const [validating,setValidating]=useState(false);
  const [resultat,setResultat]=useState(null); // { avisEnregistre, erreurAvis }
  const [dispute,setDispute]=useState(false);
  const [disputeMsg,setDisputeMsg]=useState("");
  const [disputeSending,setDisputeSending]=useState(false);
  const [disputeDone,setDisputeDone]=useState(false);

  useEffect(()=>{
    if(!missionId) return;
    supabase.from("missions").select("id,status,validation_prestataire,started_at,metier,date,heure_debut").eq("id",missionId).single()
      .then(({ data, error })=>{
        if(error){ console.error("[validation] prestation illisible :", error.message); setLectureKo(true); return; }
        setMission(data);
      });
  },[missionId]);

  if (!p) return null;

  const appelApi = async (corps) => {
    const { data:sd } = await supabase.auth.getSession();
    const token = sd?.session?.access_token;
    if (!token) throw new Error("Votre session a expiré — reconnectez-vous.");
    const r = await fetch("/api/missions", {
      method:"POST",
      headers:{ "Content-Type":"application/json", "Authorization":`Bearer ${token}` },
      body: JSON.stringify(corps),
    });
    const j = await r.json().catch(()=>({}));
    if (!r.ok || j.success === false) throw new Error(j.error || `Erreur ${r.status}`);
    return j;
  };

  const valider = async () => {
    if (!missionId || clientRating === 0) return;
    setValidating(true);
    // Le suivi n'ouvre cet écran qu'une fois la prestation terminée : il ne
    // reste alors que l'avis à déposer. Sinon, on valide d'abord.
    const aValider = mission?.status === "assigned";
    if (aValider) {
      try {
        await appelApi({ action:"complete", mission_id: missionId });
      } catch (e) {
        console.error("[validation] clôture refusée :", e.message);
        showToast(e.message || "La validation n'a pas pu être enregistrée. Réessayez.");
        setValidating(false);
        return;
      }
    }
    // La prestation est validée. L'avis se dépose ensuite : un échec ici ne
    // remet pas la validation en cause, mais il se dit.
    let avisEnregistre = false, erreurAvis = null;
    try {
      await appelApi({ action:"submit_rating", mission_id: missionId, rating: clientRating, comment: clientComment.trim() || null });
      avisEnregistre = true;
    } catch (e) {
      console.error("[validation] avis non enregistré :", e.message);
      erreurAvis = e.message;
    }
    if (!aValider && !avisEnregistre) {
      // Rien d'autre n'a été fait : l'échec de l'avis se dit sur place.
      showToast(erreurAvis || "Votre avis n'a pas pu être enregistré. Réessayez.");
      setValidating(false);
      return;
    }
    setResultat({ avisEnregistre, erreurAvis, valide: aValider });
    setValidating(false);
  };

  if (resultat) return (
    <div style={{ minHeight:"100%", background:`linear-gradient(160deg,${C.success},#1e8449)`, display:"flex", flexDirection:"column", alignItems:"center", justifyContent:"center", padding:32, textAlign:"center" }}>
      <div style={{ fontSize:72, marginBottom:20 }}>✅</div>
      <h2 style={{ color:C.white, fontSize:26, fontWeight:800, margin:"0 0 12px", fontFamily:font.display }}>{resultat.valide ? "Prestation validée" : "Merci pour votre avis"}</h2>
      {resultat.valide && (
        <p style={{ color:"rgba(255,255,255,0.85)", fontSize:14, lineHeight:1.7, maxWidth:300, margin:"0 auto 16px" }}>
          Vous disposez encore de 48 heures pour signaler un problème depuis l'onglet <strong>Prestations</strong>. Le versement à {p.name} part à l'issue de ce délai.
        </p>
      )}
      <p style={{ color:"rgba(255,255,255,0.85)", fontSize:13, lineHeight:1.6, maxWidth:300, margin:"0 auto 24px" }}>
        {resultat.avisEnregistre
          ? "⭐ Votre avis est enregistré."
          : `⚠️ Votre avis n'a pas pu être enregistré${resultat.erreurAvis ? ` (${resultat.erreurAvis})` : ""}. Vous pourrez le déposer depuis l'onglet Prestations.`}
      </p>
      <Btn full variant="secondary" onClick={()=>onNavigate("home")} style={{ color:C.success }}>Retour à l'accueil</Btn>
    </div>
  );

  const statut = mission?.status;
  const terminee = statut === "completed" || statut === "closed";
  // Annulée, refusée, en litige : ni validation ni avis ici.
  const horsValidation = !!statut && statut !== "assigned" && !terminee;
  // Même règle que le serveur : sans confirmation du prestataire, seule une
  // prestation jamais pointée peut être validée par le client. Le serveur
  // tranche ; l'écran prévient simplement.
  const attentePresta = statut === "assigned" && !mission?.validation_prestataire && !!mission?.started_at;

  return (
    <div style={{ minHeight:"100%", background:`linear-gradient(180deg, #0A1628 0%, #0D1B3E 100%)`, paddingBottom:80 }}>
      <StepHeader title="Validation de prestation" subtitle="Confirmez que la prestation s'est bien déroulée" onBack={()=>onNavigate("home")} />
      <div style={{ padding:"22px 18px" }}>
        {/* Info prestation */}
        <div style={{ background:"#0D1B3E", borderRadius:16, padding:"16px", marginBottom:16, boxShadow:"0 2px 12px rgba(0,0,0,0.4)" }}>
          <div style={{ display:"flex", gap:12, alignItems:"center" }}>
            <div style={{ fontSize:32 }}>{p.avatar}</div>
            <div>
              <div style={{ fontWeight:800, color:C.text }}>{p.name}</div>
              <div style={{ color:C.textSub, fontSize:13 }}>{mission?.metier || p.role}</div>
            </div>
          </div>
        </div>

        {lectureKo && (
          <div style={{ background:"rgba(242,94,94,0.12)", border:"1px solid rgba(242,94,94,0.4)", borderRadius:12, padding:"11px 14px", marginBottom:14, fontSize:12, color:"#F25E5E", lineHeight:1.5 }}>
            La prestation n'a pas pu être chargée. Vous pouvez la valider depuis l'onglet <strong>Prestations</strong>.
          </div>
        )}

        {horsValidation ? (
          <div style={{ background:"rgba(255,255,255,0.04)", border:`1px solid ${C.border}`, borderRadius:16, padding:"16px", textAlign:"center", color:C.textSub, fontSize:13, lineHeight:1.6 }}>
            Cette prestation ne peut pas être validée ici. Retrouvez-la dans l'onglet <strong>Prestations</strong>.
          </div>
        ) : (
          <div style={{ background:"#0D1B3E", borderRadius:16, padding:"16px", marginBottom:14, boxShadow:"0 2px 12px rgba(0,0,0,0.4)", border:`2px solid ${C.grayLight}` }}>
            {attentePresta && (
              <div style={{ background:`${C.accentGold}15`, borderRadius:10, padding:"10px 12px", marginBottom:12, fontSize:12, color:C.text, lineHeight:1.5 }}>
                ⏳ Le prestataire n'a pas encore confirmé la fin de la prestation. Vous pourrez valider dès qu'il l'aura fait ; sans réponse, la validation se fait automatiquement.
              </div>
            )}
            <div style={{ marginBottom:12 }}>
              <div style={{ fontSize:12, color:C.textSub, fontWeight:600, marginBottom:8 }}>Notez le prestataire :</div>
              <div style={{ display:"flex", gap:6, justifyContent:"center" }}>
                {[1,2,3,4,5].map(i=><span key={i} role="button" aria-label={`${i} étoile${i>1?"s":""}`} onClick={()=>setClientRating(i)} style={{ fontSize:32, cursor:"pointer", color:i<=clientRating?C.accentGold:"#ddd", transition:"color 0.2s" }}>★</span>)}
              </div>
            </div>
            <textarea value={clientComment} onChange={e=>setClientComment(e.target.value)} maxLength={1000} placeholder="Commentaire sur la prestation (facultatif)…" style={{ width:"100%", padding:"10px 12px", borderRadius:10, border:`1px solid ${C.border}`, fontSize:13, fontFamily:"inherit", resize:"none", height:70, boxSizing:"border-box", outline:"none", marginBottom:12 }} />
            <div style={{ display:"flex", gap:8 }}>
              <button onClick={()=>setDispute(true)} style={{ flex:1, padding:"10px", borderRadius:12, border:`2px solid ${C.accent}`, background:"transparent", color:C.accent, fontWeight:700, fontSize:12, cursor:"pointer", fontFamily:"inherit" }}>⚠️ Signaler</button>
              <Btn variant="success" disabled={clientRating===0 || validating || attentePresta || !mission} onClick={valider} style={{ flex:2, padding:"10px", fontSize:13 }}>{validating ? "Envoi…" : terminee ? "⭐ Envoyer mon avis" : "✓ Valider"}</Btn>
            </div>
          </div>
        )}

        {/* Litige */}
        {dispute && (
          <div style={{ marginTop:16, background:`${C.accent}10`, border:`2px solid ${C.accent}44`, borderRadius:16, padding:"16px" }}>
            {disputeDone ? (
              <div style={{ textAlign:"center", padding:"8px 0" }}>
                <div style={{ fontSize:36, marginBottom:10 }}>✅</div>
                <div style={{ fontWeight:800, color:C.success, fontSize:15, marginBottom:6 }}>Litige transmis</div>
                <div style={{ color:C.textSub, fontSize:13, lineHeight:1.6 }}>Notre équipe de médiation vous contactera sous 48 h ouvrées.</div>
              </div>
            ) : <>
              <div style={{ fontWeight:800, color:C.danger, fontSize:14, marginBottom:8 }}>⚠️ Signalement de litige</div>
              <textarea
                value={disputeMsg}
                onChange={e=>setDisputeMsg(e.target.value)}
                placeholder="Décrivez le problème rencontré…"
                style={{ width:"100%", padding:"10px 12px", borderRadius:10, border:`2px solid ${C.accent}44`, fontSize:13, fontFamily:"inherit", resize:"none", height:80, boxSizing:"border-box", outline:"none", marginBottom:12, background:"rgba(255,255,255,0.04)", color:C.text }}
              />
              <Btn full variant="danger" disabled={!disputeMsg.trim() || disputeSending}
                onClick={async () => {
                  if (!disputeMsg.trim()) return;
                  setDisputeSending(true);
                  const { data:authData } = await supabase.auth.getUser();
                  const user = authData?.user;
                  const refNum = "LIT-" + new Date().getFullYear() + "-" + Math.floor(Math.random()*9000+1000);

                  // Ce bouton n'ouvrait PAS de litige : il créait un ticket de
                  // support et envoyait un email. La prestation restait `assigned`,
                  // l'auto-validation la clôturait 24 h plus tard et l'argent
                  // partait au prestataire. Le client croyait s'être opposé au
                  // paiement ; il ne s'était opposé à rien.
                  //
                  // On passe par l'action serveur, seule à faire basculer le statut
                  // en `disputed` — ce qui sort la prestation du filtre de
                  // l'auto-validation et gèle les fonds.
                  let litigeOuvert = false;
                  try {
                    const { data: { session: sessDis } } = await supabase.auth.getSession();
                    const rd = await fetch("/api/missions", {
                      method: "POST",
                      headers: { "Content-Type": "application/json", "Authorization": `Bearer ${sessDis?.access_token || ""}` },
                      body: JSON.stringify({ action: "dispute", mission_id: missionId, message: disputeMsg.trim() }),
                    });
                    const jd = await rd.json().catch(() => ({}));
                    if (rd.ok) litigeOuvert = true;
                    else console.error("[litige] ouverture refusée :", rd.status, jd?.error || "");
                  } catch (err) {
                    console.error("[litige] ouverture impossible :", err.message);
                  }

                  if (!litigeOuvert) {
                    // Ne jamais afficher « litige transmis » si les fonds ne sont
                    // pas gelés : le client cesserait de surveiller.
                    setDisputeSending(false);
                    showToast("Le signalement n'a pas pu être enregistré. Réessayez, ou écrivez à direction@alane.fr.");
                    return;
                  }

                  await supabase.from("support_tickets").insert({
                    subject: `Litige prestation — ${refNum}`,
                    message: `Prestation avec ${p.name}${missionId ? ` (ID: ${missionId})` : ""}.\n\n${disputeMsg.trim()}`,
                    user_id: user?.id || null,
                    user_email: user?.email || null,
                    user_name: user?.user_metadata?.prenom || null,
                    status: "open",
                  });
                  try {
                    const { data: { session: sessLit } } = await supabase.auth.getSession();
                    await fetch("/api/support", {
                      method:"POST",
                      headers:{ "Content-Type":"application/json", ...(sessLit?.access_token ? { "Authorization": `Bearer ${sessLit.access_token}` } : {}) },
                      body: JSON.stringify({ subject:`Litige ${refNum} — ${p.name}`, message: disputeMsg.trim(), userEmail: user?.email, userName: user?.user_metadata?.prenom }),
                    });
                  } catch(err) {
                    // Le litige est déjà enregistré en base juste au-dessus : seul
                    // l'email d'alerte au support a échoué. On journalise plutôt que
                    // d'inquiéter l'utilisateur, mais on ne l'avale pas en silence.
                    console.error("[litige] alerte support non envoyée :", err.message);
                  }
                  setDisputeSending(false);
                  setDisputeDone(true);
                }}
                style={{ fontSize:13, padding:"12px" }}
              >
                {disputeSending ? "Envoi…" : "📞 Contacter la médiation ALANE"}
              </Btn>
            </>}
          </div>
        )}
      </div>
    </div>
  );
}

// Fenêtre de contestation d'une prestation : 48 h après sa fin effective, comme
// l'imposent les CGPS (art. 17.1). Deux règles divergentes coexistaient — « moins de
// 7 jours depuis la date » sur les cartes de l'historique, et aucune limite du tout
// dans la vue détail — et ni l'une ni l'autre ne correspondait au contrat. La règle
// est ici en un seul endroit, et /api/missions la revérifie de son côté : le front ne
// décide pas seul d'un délai contractuel.
//
// Contrairement au serveur, aucune conversion de fuseau n'est nécessaire : le
// navigateur d'un client français interprète déjà « 2026-07-30T08:00 » en heure locale.
export const HEURES_CONTESTATION = 48;

// Une date de prestation, écrite comme en France.
//
// Plusieurs écrans affichaient « 2026-08-28 » — le format brut de la base —
// jusque dans l'en-tête du suivi de prestation et dans le contrat.
export function formatDateFr(d) {
  if (!d) return "";
  const t = new Date(`${d}T00:00:00`);
  if (isNaN(t.getTime())) return String(d);
  return t.toLocaleDateString("fr-FR", { day: "numeric", month: "long", year: "numeric" });
}

// Seuil de retard ouvrant l'annulation sans frais. Un retard se juge en proportion,
// pas en minutes : 30 min sur une prestation d'une heure, c'est la moitié du service
// perdu ; sur huit heures, c'est un contretemps. Doit rester identique au calcul de
// /api/missions (cancel_client), seul juge.
export function seuilAnnulationRetardMin(heures) {
  const dureeMin = Math.max(1, Number(heures) || 1) * 60;
  return Math.min(60, Math.max(20, Math.round(dureeMin * 0.25)));
}

export function finPrestationMs(m) {
  const duree = Math.max(1, Number(m?.hours) || 1) * 3600000;
  if (m?.started_at) {
    const debut = new Date(m.started_at).getTime();
    if (!isNaN(debut)) return debut + duree;
  }
  if (!m?.date) return null;
  const naive = new Date(`${m.date}T${m.heure_debut || "08:00"}:00`);
  if (isNaN(naive.getTime())) return null;
  return naive.getTime() + duree;
}

// Sans date exploitable on n'interdit rien : refuser un litige légitime serait pire
// que d'en accepter un tardif, et le serveur reste le juge.
export function contestationOuverte(m) {
  const fin = finPrestationMs(m);
  if (!fin) return true;
  return Date.now() <= fin + HEURES_CONTESTATION * 3600000;
}

export function ChatScreen({ provider, onBack, chatClientId }) {
  if (!provider) return <div style={{ padding:40, textAlign:"center", color:C.textSub }}><button onClick={onBack} style={{ background:"transparent", border:"none", color:C.textSub, cursor:"pointer", fontSize:13, display:"block", marginBottom:16 }}>← Retour</button>Conversation introuvable.</div>;
  const p = provider;
  const [msg, setMsg] = useState("");
  const [msgs, setMsgs] = useState([]);
  const [loading, setLoading] = useState(true);
  const [userId, setUserId] = useState(null);
  const [senderTag, setSenderTag] = useState("client");
  const [sending, setSending] = useState(false);
  const endRef = useRef(null);

  const fmtTime = (iso) => new Date(iso).toLocaleTimeString("fr", { hour:"2-digit", minute:"2-digit" });

  // Les deux participants — si chatClientId est fourni, l'utilisateur courant
  // est le prestataire. La conversation est lue par ces deux colonnes, plus par
  // une clé fabriquée (migration 2026-09-28_messagerie_participants_explicites).
  const participants = (uid) => ({
    prestataireId: chatClientId ? uid : p.id,
    clientId:      chatClientId ? chatClientId : uid,
  });
  const buildKey = (uid) => {
    const { prestataireId, clientId } = participants(uid);
    return `prov${prestataireId}-user${clientId}`;
  };
  const interlocuteurId = chatClientId ? chatClientId : p.id;

  // « Lu » posé par le serveur, pour cette conversation seulement. Un échec ne
  // gêne pas la lecture : il laisse le badge allumé, et il est dit.
  const marquerLus = async () => {
    try {
      const { data: sd } = await supabase.auth.getSession();
      const r = await fetch("/api/missions", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Authorization": `Bearer ${sd?.session?.access_token || ""}` },
        body: JSON.stringify({ action: "marquer_messages_lus", interlocuteur_id: interlocuteurId }),
      });
      if (!r.ok) console.error("[chat] « lu » non enregistré :", r.status);
    } catch (e) {
      console.error("[chat] « lu » non enregistré :", e.message);
    }
  };

  useEffect(() => {
    supabase.auth.getUser().then(({ data }) => {
      const uid = data?.user?.id || null;
      setUserId(uid);
      setSenderTag(chatClientId ? "prestataire" : "client");
    });
  }, [chatClientId]);

  const loadMsgs = async (uid) => {
    const { prestataireId, clientId } = participants(uid);
    const { data, error } = await supabase
      .from("messages")
      .select("*")
      .eq("client_id", clientId)
      .eq("prestataire_id", prestataireId)
      .order("created_at", { ascending: true });
    // Un échec de lecture affichait une conversation vide, indiscernable d'une
    // conversation qui n'a jamais commencé.
    if (error) {
      console.error("[chat] lecture de la conversation impossible :", error.message);
      showToast("Conversation illisible : " + error.message, "error");
    } else {
      setMsgs(data || []);
      if ((data || []).some(m => m.sender_id !== uid && !m.lu_at)) marquerLus();
    }
    setLoading(false);
  };

  useEffect(() => {
    if (!userId) return;
    loadMsgs(userId);
    const key = buildKey(userId);
    const { prestataireId } = participants(userId);
    // Le temps réel n'accepte qu'un filtre : on filtre sur le client, et le
    // prestataire est vérifié à la réception. (La table n'était pas publiée
    // pour le temps réel jusqu'au 28/09/2026 : cet abonnement ne recevait rien.)
    const channel = supabase
      .channel(`chat:${key}`)
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "messages", filter: `client_id=eq.${participants(userId).clientId}` },
        ({ new: newMsg }) => {
          if (newMsg.prestataire_id !== prestataireId) return;
          if (newMsg.sender_id !== userId) marquerLus();
          setMsgs(prev => {
            if (prev.some(m => m.id === newMsg.id)) return prev;
            if (newMsg.sender_id === userId) {
              const idx = prev.findIndex(m => String(m.id).startsWith("opt-") && m.content === newMsg.content);
              if (idx !== -1) { const next = [...prev]; next[idx] = newMsg; return next; }
            }
            return [...prev, newMsg];
          });
        }
      )
      .subscribe();
    return () => { supabase.removeChannel(channel); };
  }, [userId]);

  // Le dernier message, en bas du fil — sans faire défiler l'écran entier (09/11/2026).
  useEffect(() => { defilerEnBas(endRef.current); }, [msgs]);

  const send = async () => {
    if (!msg.trim() || sending || !userId) return;
    const content = msg.trim();
    const key = buildKey(userId);
    setMsg("");
    setSending(true);
    const optimistic = { id:`opt-${Date.now()}`, sender_tag:senderTag, sender_id:userId, conversation_key:key, content, created_at:new Date().toISOString() };
    setMsgs(m => [...m, optimistic]);
    try {
      // L'insertion passe par le serveur.
      //
      // Elle se faisait ici, depuis le navigateur, qui choisissait lui-même
      // `conversation_key` et `sender_tag` — les deux seules choses qui
      // rattachent un message à une conversation et à son auteur. Le serveur
      // les dérive maintenant de la prestation partagée.
      //
      // L'échec n'est toujours pas avalé : le message optimiste est retiré et
      // le texte rendu à l'utilisateur. Sur une prestation en cours, laisser
      // croire qu'un message est parti est le pire des mensonges.
      const recipientId = chatClientId ? chatClientId : p.id;
      const { data: sdEnvoi } = await supabase.auth.getSession();
      const envoi = await fetch("/api/missions", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Authorization": `Bearer ${sdEnvoi?.session?.access_token || ""}` },
        body: JSON.stringify({ action: "envoyer_message", recipient_id: recipientId, content }),
      });
      const rEnvoi = await envoi.json().catch(() => ({}));
      if (!envoi.ok || !rEnvoi.success) throw new Error(rEnvoi.error || "erreur inconnue");
      // Le destinataire est prévenu par le serveur, à l'enregistrement du message
      // (décision D5, 14/10/2026). Cet écran appelait ensuite `chat_notify` avec
      // le nom et le texte de son choix, qu'ALANE envoyait tels quels par SMS.
    } catch (e) {
      console.error("[chat] envoi impossible :", e?.message);
      // Le message optimiste est retiré : le laisser afficherait un message envoyé
      // qui ne l'est pas. Le texte est rendu à l'utilisateur pour qu'il réessaie
      // sans avoir à le retaper.
      setMsgs(m => m.filter(x => x.id !== optimistic.id));
      setMsg(content);
      showToast("Message non envoyé : " + (e?.message || "erreur réseau"), "error");
    }
    setSending(false);
  };

  const isClient = (m) => m.sender_tag === "client" || m.from === "client";
  // "mine" = le message vient de l'utilisateur courant
  const isMine = (m) => m.sender_id === userId || (!m.sender_id && isClient(m) && senderTag === "client");

  return (
    <div style={{ minHeight:"100%", background:C.bg, display:"flex", flexDirection:"column" }}>
      <div style={{ background:"linear-gradient(135deg, #0A1628, #162547)", padding:"48px 22px 18px", borderRadius:"0 0 22px 22px" }}>
        <button onClick={onBack} style={{ background:"rgba(255,255,255,0.15)", border:"none", borderRadius:10, padding:"7px 14px", color:C.white, cursor:"pointer", fontSize:13, marginBottom:14 }}>← Retour</button>
        <div style={{ display:"flex", gap:12, alignItems:"center" }}>
          <div style={{ width:44, height:44, borderRadius:r, background:`${p.color}44`, display:"flex", alignItems:"center", justifyContent:"center", fontSize:22 }}>{p.avatar}</div>
          <div>
            <div style={{ color:C.white, fontWeight:700, fontSize:15 }}>{p.name}</div>
            <BoutonSignaler cibleId={interlocuteurId} contexte="Messagerie" style={{ color:"rgba(255,255,255,0.6)", fontSize:11, padding:0 }} />
            {/* « ● En ligne », en vert, était écrit en dur : rien dans
                l'application ne mesure la présence de personne. On annonçait
                donc à chaque conversation que l'autre était là, y compris à
                quatre heures du matin. Remplacé par ce qui est vrai — le rôle
                de l'interlocuteur — pour que personne n'attende une réponse
                immédiate sur la foi d'une pastille inventée. */}
            <div style={{ color:C.textSub, fontSize:12, fontWeight:600 }}>{chatClientId ? "Client" : "Prestataire"}</div>
          </div>
        </div>
      </div>
      <div style={{ flex:1, overflowY:"auto", padding:"16px 18px", minHeight:200, WebkitOverflowScrolling:"touch" }}>
        {loading && <div style={{ textAlign:"center", color:C.textMuted, fontSize:13, paddingTop:40 }}>Chargement…</div>}
        {!loading && msgs.length === 0 && (
          <div style={{ textAlign:"center", padding:"40px 20px" }}>
            <div style={{ fontSize:36, marginBottom:12 }}>💬</div>
            <div style={{ color:C.text, fontWeight:700, fontSize:14, marginBottom:6 }}>Démarrez la conversation</div>
            <div style={{ color:C.textMuted, fontSize:12 }}>Envoyez un message à {p.name}</div>
          </div>
        )}
        {msgs.map((m, i) => {
          const mine = isMine(m);
          return (
            <div key={m.id || i} style={{ display:"flex", justifyContent:mine?"flex-end":"flex-start", marginBottom:12 }}>
              {!mine && (
                <div style={{ width:28, height:28, borderRadius:9, background:`${p.color}33`, display:"flex", alignItems:"center", justifyContent:"center", fontSize:14, marginRight:8, flexShrink:0 }}>{p.avatar||"👤"}</div>
              )}
              <div style={{ maxWidth:"75%" }}>
                <div style={{ background:mine?`linear-gradient(135deg,${C.violet},${C.indigo})`:"#1a2d4a", color:C.white, borderRadius:mine?"18px 18px 4px 18px":"18px 18px 18px 4px", padding:"10px 14px", fontSize:14 }}>
                  {m.content || m.text}
                </div>
                <div style={{ fontSize:10, color:C.textSub, marginTop:3, textAlign:mine?"right":"left" }}>
                  {fmtTime(m.created_at || new Date().toISOString())}
                </div>
              </div>
            </div>
          );
        })}
        <div ref={endRef} />
      </div>
      {p.readOnly ? (
        <div style={{ padding:"12px 18px 24px", background:"#0D1B3E", borderTop:`1px solid ${C.border}` }}>
          <div style={{ textAlign:"center", color:C.textMuted, fontSize:12, padding:"8px 0" }}>🔒 Prestation terminée — conversation archivée</div>
        </div>
      ) : (
        <div style={{ padding:"12px 18px 24px", background:"#0D1B3E", borderTop:`1px solid ${C.border}` }}>
          <div style={{ display:"flex", gap:10, alignItems:"center" }}>
            <input
              value={msg}
              onChange={e => setMsg(e.target.value)}
              onKeyDown={e => e.key === "Enter" && send()}
              placeholder="Votre message…"
              style={{ flex:1, padding:"12px 16px", borderRadius:24, border:`1px solid ${C.border}`, fontSize:14, fontFamily:"inherit", outline:"none", background:"#112240", color:C.text }}
            />
            <button onClick={send} disabled={sending || !msg.trim()} style={{ width:44, height:44, borderRadius:"50%", background:`linear-gradient(135deg,${C.violet},${C.indigo})`, border:"none", cursor:"pointer", fontSize:18, display:"flex", alignItems:"center", justifyContent:"center", flexShrink:0, opacity:(!msg.trim()||sending)?0.5:1 }}>➤</button>
          </div>
        </div>
      )}
    </div>
  );
}

export function FavoritesScreen({ onNavigate, onBack }) {
  const { providers, loading } = useProviders();
  const [favIds, setFavIds] = useState([]);
  const [userId, setUserId] = useState(null);
  useEffect(()=>{
    supabase.auth.getUser().then(({data})=>{
      const uid=data?.user?.id;
      if(!uid) return;
      setUserId(uid);
      supabase.from("favorites").select("provider_id").eq("user_id",uid)
        .then(({data:fd})=>{ if(fd) setFavIds(fd.map(f=>f.provider_id)); });
    });
  },[]);
  const removeFav=async(pid)=>{
    if(!userId) return;
    await supabase.from("favorites").delete().eq("user_id",userId).eq("provider_id",pid);
    setFavIds(ids=>ids.filter(id=>id!==pid));
  };
  const favProviders=providers.filter(p=>favIds.includes(p.id));
  return (
    <div style={{ minHeight:"100%", background:`linear-gradient(180deg, #0A1628 0%, #0D1B3E 100%)`, paddingBottom:80 }}>
      <div style={{ background:"linear-gradient(135deg, #0A1628, #162547)", padding:"48px 22px 22px", borderRadius:"0 0 26px 26px" }}>
        <button onClick={onBack} style={{ background:"rgba(255,255,255,0.15)", border:"none", borderRadius:10, padding:"7px 14px", color:C.white, cursor:"pointer", fontSize:13, marginBottom:14 }}>← Retour</button>
        <h2 style={{ color:C.white, fontSize:21, fontWeight:800, margin:0 }}>❤️ Mes favoris</h2>
        {favProviders.length>0 && <p style={{ color:"rgba(255,255,255,0.6)", margin:"6px 0 0", fontSize:13 }}>{favProviders.length} prestataire{favProviders.length>1?"s":""} sauvegardé{favProviders.length>1?"s":""}</p>}
      </div>
      <div style={{ padding:"18px" }}>
        {loading ? (
          <div style={{ textAlign:"center", color:C.textMuted, padding:40, fontSize:13 }}>Chargement…</div>
        ) : favProviders.length===0 ? (
          <div style={{ background:"rgba(255,255,255,0.04)", border:`1px solid ${C.border}`, borderRadius:16, padding:"36px 20px", textAlign:"center" }}>
            <div style={{ fontSize:44, marginBottom:14 }}>❤️</div>
            <div style={{ color:C.text, fontWeight:700, fontSize:15, marginBottom:8 }}>Aucun favori pour l'instant</div>
            <div style={{ color:C.textMuted, fontSize:13, lineHeight:1.6 }}>Les prestataires que vous mettez en favoris apparaîtront ici.</div>
          </div>
        ) : favProviders.map(p=>(
          <div key={p.id} style={{ background:"#0D1B3E", border:`1px solid ${C.border}`, borderRadius:16, padding:"14px 16px", marginBottom:10, display:"flex", alignItems:"center", gap:12 }}>
            <div onClick={()=>onNavigate("profile",p)} style={{ width:46, height:46, borderRadius:13, background:`${p.color}33`, display:"flex", alignItems:"center", justifyContent:"center", fontSize:24, cursor:"pointer", flexShrink:0 }}>{p.avatar}</div>
            <div onClick={()=>onNavigate("profile",p)} style={{ flex:1, cursor:"pointer" }}>
              <div style={{ fontWeight:700, color:C.text, fontSize:14 }}>{p.name}</div>
              <div style={{ color:C.textSub, fontSize:12, marginTop:2 }}>{p.jobTitle||p.role} · {p.hourlyRate}</div>
              <div style={{ display:"flex", alignItems:"center", gap:6, marginTop:4 }}>
                <div style={{ width:7, height:7, borderRadius:"50%", background:p.available?C.success:"#666" }} />
                <span style={{ fontSize:11, color:p.available?C.success:C.textMuted }}>{p.available?"Disponible":"Indisponible"}</span>
              </div>
            </div>
            <div style={{ display:"flex", flexDirection:"column", gap:6, alignItems:"flex-end" }}>
              <Btn onClick={()=>onNavigate("profile",p)} style={{ padding:"7px 12px", fontSize:12 }}>Voir profil</Btn>
              <button onClick={()=>removeFav(p.id)} style={{ background:"transparent", border:"none", color:"#E74C3C", fontSize:18, cursor:"pointer", padding:0, lineHeight:1 }}>❤️</button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export function FAQScreen({ onBack, role }) {
  const [open, setOpen] = useState(null);
  // Les quotas : ceux que le serveur applique (`plan_limits`), à défaut ceux de
  // la liste des formules — comme l'écran des abonnements. Et l'offre de
  // lancement ne s'annonce que si le serveur la dit ouverte (relecture du 23/10/2026).
  const [limites, setLimites] = useState(null);
  const [offreOuverte, setOffreOuverte] = useState(false);
  useEffect(() => {
    if (role !== "prestataire") return;
    supabase.from("platform_settings").select("value").eq("key", "plan_limits").maybeSingle()
      .then(({ data, error }) => {
        if (error) console.error("[faq] lecture de plan_limits impossible :", error.message);
        setLimites(data?.value || null);
      });
    fetchOffreLancement().then(o => setOffreOuverte(o.ouverte === true));
  }, [role]);
  const quota = Object.fromEntries(ABONNEMENTS_PRESTA.map(p => [p.id, limites?.[p.id] ?? p.missions]));
  const taux = CASHBACK_TIERS.map(t => tauxCashback(t));
  const faqs = role === "prestataire" ? [
    { q:"Comment fonctionne ALANE ?", a:"ALANE vous met en relation avec des clients qui ont besoin d'un professionnel indépendant dans votre secteur. Vous recevez des propositions de prestations correspondant à votre profil et vous êtes libre de les accepter ou non. C'est votre acceptation qui forme le contrat avec le client." },
    { q:"Comment mon compte est-il validé ?", a:"En trois temps (CGPS art. 3) :\n\n① ALANE valide votre profil : vous pouvez alors vous connecter à votre espace et déposer vos pièces.\n② ALANE vérifie chaque pièce.\n③ L'accès aux prestations s'ouvre quand toutes les pièces obligatoires sont vérifiées, votre CV complet et les mandats de facturation et d'encaissement acceptés.\n\nUne pièce datée qui expire doit être renouvelée, sinon l'accès aux prestations est suspendu jusqu'à son remplacement." },
    { q:"Quels documents dois-je fournir ?", a:"Un numéro SIRET valide, une pièce d'identité en cours de validité, un extrait Kbis ou justificatif d'immatriculation de moins de 3 mois, une attestation de vigilance URSSAF à jour, un justificatif de domicile, votre RIB, une attestation d'assurance RC Professionnelle et une photo de profil professionnelle.\n\nLe cas échéant : un titre de séjour autorisant à exercer (hors Union européenne) et le diplôme ou la carte professionnelle exigés pour les métiers réglementés — l'application vous l'indique métier par métier. Vous complétez aussi votre CV pour chaque métier déclaré." },
    { q:"Je n'ai pas encore de SIRET, que faire ?", a:"Il faut être immatriculé comme indépendant pour exercer sur ALANE. Créez votre micro-entreprise gratuitement sur le guichet officiel procedures.inpi.fr. Dès que vous recevez votre numéro SIRET (14 chiffres), envoyez-le à support@alane.fr : nous l'ajoutons à votre dossier. Sans SIRET, votre profil ne peut pas être validé." },
    { q:"Comment recevoir ma rémunération ?", a:"Votre rémunération est versée sur votre IBAN à l'expiration du délai de 48 heures dont le client dispose, après la fin de la prestation, pour signaler un problème. Elle arrive ensuite sous 2 à 7 jours ouvrés selon votre banque (CGPS art. 7.2)." },
    { q:"Et si le client ne valide pas la prestation ?", a:"Vous n'avez rien à faire. Sans réponse du client dans les 24 heures qui suivent la fin, la prestation est réputée validée (CGPS art. 5.4). Le versement suit le délai habituel de 48 heures après la fin de la prestation." },
    { q:"Combien de prestations puis-je faire chaque mois ?", a:`Cela dépend de votre formule (CGPS art. 6B) : ${quota.free} jours de prestation par mois en Gratuit, ${quota.premium} en Premium, sans limite en Elite. Le compteur se calcule en jours — une prestation de 3 jours en compte 3 — et repart à zéro le 1er de chaque mois.${offreOuverte ? `\n\nOffre de lancement : les 100 premiers prestataires dont l'accès aux prestations a été ouvert, par ordre d'inscription, ont ${quota.premium} jours au lieu de ${quota.free}, sans abonnement, de leur première prestation acceptée jusqu'à la fin du mois.` : ""}` },
    { q:"Et si aucune prestation ne m'est proposée de tout le mois ?", a:"Si vous êtes abonné Premium ou Elite et qu'aucune prestation ne vous a été proposée pendant un mois civil entier, le mois suivant vous est offert : un avoir déduit de votre prochain prélèvement. Cette garantie s'applique une fois, à partir de décembre 2026, si chaque jour du mois votre abonnement était à jour, votre accès aux prestations ouvert, avec des jours de disponibilité et un rayon d'intervention d'au moins 10 km. Une prestation proposée, même refusée, l'exclut pour ce mois (CGPS art. 6B.3)." },
    { q:"Comment changer de formule ou résilier ?", a:"Depuis l'onglet Abonnement de votre espace. Une formule supérieure est active tout de suite : seule la différence est facturée, au prorata des jours restants de la période en cours — le mois, ou l'année pour un abonnement annuel. Une formule inférieure ou une résiliation prend effet à la fin de la période déjà payée, et vous gardez vos avantages jusque-là. L'abonnement annuel coûte 20 % de moins que douze mois et se règle en une fois." },
    { q:"Que se passe-t-il si je refuse une prestation ?", a:"Rien. Vous êtes libre de refuser toute prestation, sans avoir à vous justifier et sans aucune conséquence : un refus n'entraîne ni pénalité, ni baisse de visibilité, ni restriction d'accès (CGPS art. 4.2). Une proposition reste ouverte pendant un délai affiché avec elle (de 20 minutes à 4 heures selon l'urgence) ; sans réponse de votre part, elle expire simplement, sans plus de conséquence qu'un refus. La prestation est alors proposée à un autre professionnel disponible dans votre secteur." },
    { q:"Et si je dois me désister ?", a:"Prévenez le client et ALANE au plus tôt. Le client est alors intégralement remboursé (CGPS art. 8.2). Vous pouvez aussi proposer un remplaçant parmi les professionnels vérifiés : le remplacement n'est effectif qu'avec son accord et celui du client (CGPS art. 9). Des annulations répétées peuvent entraîner une restriction d'accès, après notification écrite." },
    { q:"Le client me demande une prestation supplémentaire, comment ça marche ?", a:"Vous êtes libre d'accepter ou non, et vous annoncez le tarif horaire de ces heures. Le client voit le montant exact avant de payer ; la prestation n'est prolongée qu'une fois ce complément réglé (CGPS art. 6.2)." },
    { q:"Comment fonctionne le parrainage ?", a:"Envoyez votre lien, depuis « Invitez vos clients » sur votre accueil, à d'autres prestataires : ils s'inscrivent avec lui. Dès que 3 de vos filleuls souscrivent une formule payante (Premium ou Elite), vous recevez un mois offert : déduit de votre prochaine échéance si vous êtes abonné, ou un mois Premium sinon." },
    { q:"Comment inviter mes clients ?", a:"Depuis l'encart « Invitez vos clients » de votre accueil, envoyez votre lien à vos clients habituels. Quand un client nouveau inscrit par ce lien termine sa première prestation d'au moins 50 € hors frais, sans litige, ses frais de service lui sont rendus en cashback et vous recevez 1 mois d'abonnement offert — 6 au plus par période de 12 mois." },
    { q:"Comment contacter le support ?", a:"Via la rubrique Support dans les réglages, ou par e-mail à support@alane.fr." },
  ] : [
    { q:"Comment fonctionne ALANE ?", a:"ALANE vous permet de trouver et réserver des professionnels indépendants dans votre secteur, dont l'immatriculation, l'attestation URSSAF et l'assurance sont vérifiées. Vous décrivez votre besoin, la date et l'horaire, et un prestataire accepte la prestation." },
    { q:"Comment réserver un prestataire ?", a:"Parcourez les profils disponibles, choisissez celui qui correspond à vos besoins, le créneau, puis payez la réservation. Elle est confirmée dès que le prestataire l'accepte — vous êtes prévenu. Si personne ne l'accepte, vous êtes intégralement remboursé, frais de service compris (CGPS art. 8.2 bis)." },
    { q:"Le prix affiché est-il le prix final ?", a:"Le prix total vous est affiché avant tout paiement, sur le récapitulatif : le tarif horaire fixé par le prestataire, multiplié par la durée, plus les frais de service ALANE (CGPS art. 6.2). Il n'y a rien d'autre à payer, sauf une prestation supplémentaire que vous demanderiez vous-même et accepteriez au moment voulu." },
    { q:"Comment payer ?", a:"Par carte bancaire, via Stripe, au moment de la réservation. ALANE ne connaît jamais votre numéro de carte. Votre paiement est conservé jusqu'à la fin du délai de 48 heures dont vous disposez après la prestation pour signaler un problème ; il n'est versé au prestataire qu'ensuite." },
    { q:"Puis-je réserver le même prestataire chaque semaine ?", a:"Oui, pour une prestation dans vos propres locaux. Vous ne réglez que la première semaine ; en cochant la case prévue au paiement, vous acceptez que chaque semaine suivante soit débitée une fois la précédente validée. Le prestataire reste libre d'accepter chaque semaine — s'il refuse, vous êtes remboursé de cette semaine et la série s'arrête. Vous pouvez l'arrêter à tout moment (CGPS art. 5.5). Ce n'est pas proposé pour une prestation urgente ni pour un tiers." },
    { q:"Et si j'ai besoin d'une prestation supplémentaire ?", a:"Demandez-la depuis la prestation en cours, en indiquant la durée souhaitée. Le prestataire est libre d'accepter et annonce son tarif. Vous voyez le montant exact avant de payer, et restez libre de refuser (CGPS art. 6.2)." },
    { q:"Comment valider une prestation ?", a:"À la fin, validez-la depuis vos prestations. Sans réponse de votre part dans les 24 heures, elle est réputée validée. Valider ne vous fait pas perdre votre délai de 48 heures pour signaler un problème (CGPS art. 5.4)." },
    { q:"Un problème pendant ou après la prestation ?", a:"Vous avez 48 heures après la fin de la prestation pour le signaler, depuis « Signaler un problème » dans vos prestations. Le versement au prestataire est alors suspendu, chacun présente ses éléments et ALANE propose une solution amiable (CGPS art. 17.1)." },
    { q:"Que faire si le prestataire ne se présente pas ?", a:"Signalez-le tout de suite depuis la prestation ou au support. Une prestation non assurée par le prestataire vous est intégralement remboursée, frais de service compris (CGPS art. 8.2)." },
    { q:"Comment annuler une réservation ?", a:"Depuis votre espace client (CGPS art. 8.1) :\n\n• plus de 24 heures avant le début : le prix de la prestation vous est remboursé, seuls les frais de service sont retenus ;\n• moins de 24 heures avant : même chose — les frais de service sont retenus à titre d'indemnité, le reste vous est remboursé ;\n• après le début : les heures entamées sont dues au prestataire, le solde vous est remboursé ;\n• si vous n'êtes pas présent : le montant de la prestation reste dû.\n\nSi c'est le prestataire qui annule, vous êtes remboursé de tout, frais de service compris." },
    { q:"J'ai réservé en tant que particulier : ai-je un droit de rétractation ?", a:"Oui, 14 jours (CGPS art. 8.3). Si vous vous rétractez avant la prestation, son prix vous est intégralement remboursé ; les frais de service restent acquis, car la mise en relation a déjà été faite. Une fois la prestation entièrement réalisée à votre demande, le droit est perdu. Écrivez à support@alane.fr. Ce droit ne concerne pas les clients professionnels." },
    { q:"Qu'est-ce que le cashback ?", a:`Chaque prestation validée vous rapporte un crédit ALANE, de ${taux[0]} à ${taux[taux.length - 1]} du montant selon le nombre de prestations validées dans le mois. Il est utilisable sur vos prochaines réservations et n'est pas convertible en argent (CGPS art. 5B).` },
    // Réécrit le 21/12/2026 sur l'avis d'une avocate : ces deux réponses promettaient
    // une sécurité juridique (« sans risque », « trois éléments vous protègent ») qu'aucune
    // plateforme ne peut garantir. La présomption de non-salariat n'est pas une immunité,
    // et c'est l'exécution réelle de la prestation qui compte, pas le contrat. Ne jamais
    // y remettre de promesse : ces textes pourraient être produits contre ALANE.
    { q:"Quelles précautions prendre pour recourir à un prestataire indépendant ?", a:"Un travailleur indépendant régulièrement immatriculé bénéficie d'une présomption légale de non-salariat (art. L. 8221-6 du Code du travail). Cette présomption peut toutefois être renversée lorsque les conditions réelles d'exécution de la prestation caractérisent un lien de subordination juridique : c'est le juge qui en décide, au regard des faits.\n\nALANE met à disposition des outils contractuels et administratifs destinés à favoriser la conformité de la relation : un contrat de prestation signé électroniquement pour chaque prestation, et la vérification des documents de chaque prestataire. La signature d'un contrat ne suffit pas, à elle seule, à exclure tout risque de requalification, et ALANE ne garantit pas l'absence de ce risque.\n\nChaque client et chaque prestataire reste responsable des conditions dans lesquelles il organise et exécute la prestation." },
    { q:"Comment préserver l'indépendance du prestataire ?", a:"Ce sont les conditions réelles de la prestation qui comptent, pas seulement ce que dit le contrat. Le juge recherche notamment si le client exerce, comme un employeur, un pouvoir de direction (donner des ordres et des directives), de contrôle (surveiller l'exécution) et de sanction.\n\nQuelques précautions essentielles :\n\n• définissez une prestation et le résultat attendu, et non la simple mise à disposition d'une personne ;\n• laissez le prestataire organiser les moyens et les modalités de son intervention ;\n• ne l'intégrez pas à votre hiérarchie comme un membre de votre personnel ;\n• ne lui imposez pas d'exclusivité : il reste libre de travailler pour d'autres clients ;\n• évitez de faire appel au même prestataire de façon répétée et exclusive, notamment pour remplacer durablement un salarié.\n\nAvoir plusieurs clients ou être à jour de ses cotisations sont des éléments utiles, mais ils ne suffisent pas à écarter une requalification. Et une prestation qui se réduirait à fournir une personne pour tenir un poste de votre personnel pourrait, selon l'organisation réelle, relever du prêt illicite de main-d'œuvre ou du marchandage (art. L. 8241-1 et L. 8231-1 du Code du travail). En cas de doute, rapprochez-vous de votre conseil." },
    { q:"Comment fonctionne le contrat de prestation ALANE ?", a:"Un contrat de prestation est automatiquement généré et signé électroniquement à chaque prestation. Il a la même valeur juridique qu'une signature manuscrite (règlement eIDAS n°910/2014 et loi du 13 mars 2000).\n\nIl précise : la nature de la prestation, les obligations de chaque partie, l'indépendance du prestataire, les modalités de paiement et de litige. Vous pouvez le consulter et le télécharger depuis votre historique de prestations." },
    { q:"Comment contacter le support ?", a:"Via la rubrique Support dans les réglages, ou par e-mail à support@alane.fr." },
  ];

  return (
    <div style={{ minHeight:"100%", background:C.bg, paddingBottom:80 }}>
      <div style={{ background:"linear-gradient(135deg,#0A1628,#162547)", padding:"52px 22px 24px", borderBottom:`1px solid ${C.border}` }}>
        <button onClick={onBack} style={{ background:"transparent", border:"none", color:C.textSub, cursor:"pointer", fontSize:13, marginBottom:14, fontFamily:"inherit" }}>← Retour</button>
        <h2 style={{ color:C.text, fontSize:22, fontWeight:800, margin:0, fontFamily:font.display }}>📖 FAQ</h2>
        <p style={{ color:C.textSub, fontSize:13, margin:"6px 0 0" }}>Questions fréquentes</p>
      </div>
      <div style={{ padding:"20px 18px" }}>
        {faqs.map((f,i) => (
          <div key={i} onClick={()=>setOpen(open===i?null:i)} style={{ background:"#0D1B3E", borderRadius:r, marginBottom:9, border:`1px solid ${open===i?C.violet+"66":C.border}`, overflow:"hidden", cursor:"pointer", transition:"border-color 0.2s" }}>
            <div style={{ padding:"14px 16px", display:"flex", justifyContent:"space-between", alignItems:"center", gap:12 }}>
              <span style={{ fontWeight:600, color:open===i?C.violet:C.text, fontSize:13, flex:1, lineHeight:1.4 }}>{f.q}</span>
              <span style={{ color:C.textMuted, fontSize:16, flexShrink:0, transform:open===i?"rotate(180deg)":"none", transition:"transform 0.2s" }}>▾</span>
            </div>
            {open===i && (
              <div style={{ padding:"0 16px 16px", color:C.textSub, fontSize:13, lineHeight:1.7, borderTop:`1px solid ${C.border}`, paddingTop:12, whiteSpace:"pre-line" }}>
                {f.a}
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

// « Recommandez ALANE » — l'écran Parrainage de l'espace client (refait le 02/11/2026).
//
// Il promettait « 1 mois Premium offert pour 3 filleuls abonnés » : une
// récompense de PRESTATAIRE (stripe-webhook.js), sans objet pour un client,
// qui n'a pas d'abonnement. Il affichait un « code de parrainage » qu'aucun
// formulaire n'accepte — seul le lien rattache —, et une liste de filleuls
// lue dans d'autres fiches `profiles`, que la RLS refuse : toujours vide.
// Une promesse sans contenu est une pratique trompeuse (code de la
// consommation, art. L121-2). L'écran ne garde que ce qui est vrai : le lien.
// Le parrainage des prestataires vit dans leur espace (« Invitez vos clients »).
export function ReferralScreen({ onBack }) {
  const [copiedLink, setCopiedLink] = useState(false);
  const [userId, setUserId] = useState(null);

  useEffect(()=>{
    supabase.auth.getUser().then(({data})=>{ if(data?.user?.id) setUserId(data.user.id); });
  },[]);

  const referralLink = userId ? `${window.location.origin}/?ref=${userId}` : "";

  const handleCopyLink = () => {
    navigator.clipboard.writeText(referralLink).then(()=>{
      setCopiedLink(true);
      setTimeout(()=>setCopiedLink(false), 2000);
    }).catch(e => { console.error("[recommander] copie impossible :", e.message); showToast("Copie impossible : sélectionnez le lien à la main.", "error"); });
  };

  const handleShare = () => {
    if(navigator.share) {
      navigator.share({ title:"ALANE", text:"Je réserve mes prestataires indépendants sur ALANE : ils sont vérifiés et le prix total est affiché avant le paiement.", url:referralLink })
        .catch(e => { if (e?.name !== "AbortError") console.error("[recommander] partage impossible :", e.message); });
    } else {
      handleCopyLink();
    }
  };

  return (
    <div style={{ minHeight:"100%", background:`linear-gradient(180deg, #0A1628 0%, #0D1B3E 100%)`, paddingBottom:80 }}>
      <div style={{ background:`linear-gradient(135deg,${C.violet},${C.violetLight})`, padding:"48px 22px 36px", borderRadius:"0 0 28px 28px", textAlign:"center" }}>
        <button onClick={onBack} style={{ background:"rgba(255,255,255,0.2)", border:"none", borderRadius:10, padding:"7px 14px", color:C.white, cursor:"pointer", fontSize:13, marginBottom:20, display:"block" }}>← Retour</button>
        <div style={{ fontSize:52, marginBottom:10 }}>💬</div>
        <h2 style={{ color:C.white, fontSize:24, fontWeight:800, margin:"0 0 8px", fontFamily:font.display }}>Recommandez ALANE</h2>
        <p style={{ color:"rgba(255,255,255,0.85)", fontSize:15, margin:0 }}>Partagez ALANE avec vos proches et vos partenaires</p>
      </div>
      <div style={{ padding:"24px 18px" }}>
        <div style={{ background:"#0D1B3E", borderRadius:18, padding:"16px 20px", marginBottom:16 }}>
          <p style={{ color:C.textSub, fontSize:13, margin:"0 0 10px" }}>Votre lien</p>
          <div style={{ background:"rgba(255,255,255,0.05)", borderRadius:r, padding:"10px 12px", marginBottom:12, wordBreak:"break-all", fontSize:12, color:C.text, fontFamily:"monospace" }}>
            {referralLink || "Chargement…"}
          </div>
          <div style={{ display:"flex", gap:10 }}>
            <Btn full variant="gold" onClick={handleCopyLink} style={{ fontSize:13 }}>
              {copiedLink ? "✓ Lien copié !" : "🔗 Copier le lien"}
            </Btn>
            <Btn full onClick={handleShare} style={{ fontSize:13 }}>📤 Partager</Btn>
          </div>
        </div>
        <div style={{ background:`${C.violet}12`, border:`1px solid ${C.violet}33`, borderRadius:r, padding:"12px 14px", fontSize:12, color:C.textSub, lineHeight:1.6 }}>
          💡 Vous connaissez un indépendant de confiance ? Envoyez-lui ce lien : il pourra s'inscrire comme prestataire, et vous le retrouverez sur ALANE.
        </div>
      </div>
    </div>
  );
}

export function CalendarScreen() {
  const DAYS_HEADER = ["L","M","M","J","V","S","D"];
  const DAYS_FULL   = ["Lundi","Mardi","Mercredi","Jeudi","Vendredi","Samedi","Dimanche"];
  // dow: 0=Lundi … 6=Dimanche pour correspondre à JOURS
  const JOURS_TO_DOW = { "Lundi":0, "Mardi":1, "Mercredi":2, "Jeudi":3, "Vendredi":4, "Samedi":5, "Dimanche":6 };

  const today = new Date();
  const [viewYear,  setViewYear]  = useState(today.getFullYear());
  const [viewMonth, setViewMonth] = useState(today.getMonth()); // 0-based
  const [meta, setMeta]           = useState(null);
  const [prestations, setMissions]   = useState([]);
  const [erreurPlanning, setErreurPlanning] = useState(false);
  const [selected, setSelected]   = useState(null);

  useEffect(() => {
    supabase.auth.getUser().then(async ({ data }) => {
      const u = data?.user; if (!u) return;
      setMeta(u.user_metadata || {});
      // Charger les prestations depuis la DB
      // Table "prestations" inexistante → PostgREST répondait 404 et la liste
      // restait vide en silence. Les colonnes ci-dessous sont toutes sur missions.
      //
      // `date` (premier jour) en plus de `date_debut` : seule une prestation sur
      // plusieurs jours a une période (13/10/2026). `open` retiré : une demande
      // ouverte n'a pas de prestataire ; `disputed` ajouté : un litige en cours
      // reste une journée travaillée.
      const { data: m, error } = await supabase
        .from("missions")
        .select("id,titre,metier,client_nom,date,date_debut,date_fin,heure_debut,status,montant_total")
        .eq("prestataire_id", u.id)
        .in("status", ["assigned","completed","disputed"])
        .order("date", { ascending: true });
      // L'échec était ignoré : le planning disait « Aucune prestation ce mois ».
      if (error) { console.error("[planning] prestations illisibles :", error.message); setErreurPlanning(true); return; }
      setMissions(m || []);
    });
  }, []);

  const prevMonth = () => {
    if(viewMonth === 0) { setViewMonth(11); setViewYear(y=>y-1); }
    else setViewMonth(m=>m-1);
  };
  const nextMonth = () => {
    if(viewMonth === 11) { setViewMonth(0); setViewYear(y=>y+1); }
    else setViewMonth(m=>m+1);
  };

  // Construire la grille du mois
  const firstDay = new Date(viewYear, viewMonth, 1);
  const lastDay  = new Date(viewYear, viewMonth+1, 0);
  const startDow = (firstDay.getDay() + 6) % 7; // 0=Lundi
  const daysInMonth = lastDay.getDate();

  const cells = [];
  for (let i = 0; i < startDow; i++) cells.push(null);
  for (let d = 1; d <= daysInMonth; d++) cells.push(d);
  while (cells.length % 7 !== 0) cells.push(null);
  const weeks = [];
  for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i+7));

  // Jours disponibles selon profil (par day-of-week)
  const availDow = new Set(
    (meta?.dispon_jours || []).map(j => JOURS_TO_DOW[j]).filter(x => x !== undefined)
  );

  // Prestations sur ce mois, chaque journée couverte comptée
  const { parJour: missionsByDay, duMois } = prestationsDuMois(prestations, viewYear, viewMonth);

  const isToday = (d) => d === today.getDate() && viewMonth === today.getMonth() && viewYear === today.getFullYear();
  const dow = (d) => (new Date(viewYear, viewMonth, d).getDay() + 6) % 7;

  const MONTH_NAMES = ["Janvier","Février","Mars","Avril","Mai","Juin","Juillet","Août","Septembre","Octobre","Novembre","Décembre"];
  const moisLabel = `${MONTH_NAMES[viewMonth]} ${viewYear}`;

  // Prestations du mois sélectionné à afficher
  const moisMissions = duMois;

  const selectedMissions = selected ? (missionsByDay[selected] || []) : [];

  // Table retirée : les couleurs viennent de `couleurStatut`, comme les libellés.
  // Même source que l'historique : deux tables de libellés, c'était deux mots
  // pour un même état selon l'écran d'où l'on venait.
  const statusLabel = (m) => libelleStatut(m);

  return (
    <div style={{ minHeight:"100%", background:`linear-gradient(180deg, #0A1628 0%, #0D1B3E 100%)`, paddingBottom:80 }}>
      <div style={{ background:"linear-gradient(135deg, #0A1628, #162547)", padding:"48px 22px 22px", borderRadius:"0 0 26px 26px" }}>
        <h2 style={{ color:C.white, fontSize:21, fontWeight:800, margin:"0 0 4px" }}>Planning</h2>
        <p style={{ color:"rgba(255,255,255,0.6)", fontSize:13, margin:0 }}>Vos disponibilités et prestations</p>
      </div>

      <div style={{ padding:"18px 18px 0" }}>
        {/* Légende disponibilités */}
        {meta && (
          <div style={{ background:"#0D1B3E", border:`1px solid ${C.border}`, borderRadius:12, padding:"10px 14px", marginBottom:14, display:"flex", gap:16, flexWrap:"wrap" }}>
            <div style={{ display:"flex", alignItems:"center", gap:6 }}>
              <div style={{ width:10, height:10, borderRadius:3, background:`${C.violet}60` }} />
              <span style={{ color:C.textSub, fontSize:11 }}>Disponible</span>
            </div>
            <div style={{ display:"flex", alignItems:"center", gap:6 }}>
              <div style={{ width:10, height:10, borderRadius:3, background:C.violet }} />
              <span style={{ color:C.textSub, fontSize:11 }}>Prestation</span>
            </div>
            <div style={{ display:"flex", alignItems:"center", gap:6 }}>
              <div style={{ width:10, height:10, borderRadius:"50%", background:C.accentGold }} />
              <span style={{ color:C.textSub, fontSize:11 }}>Aujourd'hui</span>
            </div>
            {availDow.size === 0 && (
              <span style={{ color:C.accent, fontSize:11 }}>⚠️ Configurez vos disponibilités dans votre profil</span>
            )}
          </div>
        )}

        {/* Calendrier */}
        <div style={{ background:"#0D1B3E", borderRadius:18, padding:"18px", marginBottom:16, boxShadow:"0 4px 16px rgba(0,0,0,0.5)" }}>
          <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center", marginBottom:14 }}>
            <button onClick={prevMonth} style={{ background:"#162547", border:"none", borderRadius:8, padding:"5px 14px", cursor:"pointer", color:C.text, fontSize:16 }}>‹</button>
            <span style={{ fontWeight:800, color:C.text, fontSize:15 }}>{moisLabel}</span>
            <button onClick={nextMonth} style={{ background:"#162547", border:"none", borderRadius:8, padding:"5px 14px", cursor:"pointer", color:C.text, fontSize:16 }}>›</button>
          </div>
          <div style={{ display:"grid", gridTemplateColumns:"repeat(7,1fr)", gap:3, textAlign:"center", marginBottom:8 }}>
            {DAYS_HEADER.map((d,i)=><div key={i} style={{ color:C.textMuted, fontSize:11, fontWeight:700, paddingBottom:4 }}>{d}</div>)}
          </div>
          {weeks.map((week,wi)=>(
            <div key={wi} style={{ display:"grid", gridTemplateColumns:"repeat(7,1fr)", gap:3, marginBottom:3 }}>
              {week.map((day,di)=>{
                if (!day) return <div key={di} />;
                const hasMission = !!missionsByDay[day];
                const isAvail = availDow.has(dow(day));
                const isTod = isToday(day);
                const isSel = selected === day;
                let bg = "transparent";
                if (hasMission) bg = C.violet;
                else if (isTod) bg = C.accentGold;
                else if (isAvail) bg = `${C.violet}28`;
                return (
                  <div key={di} onClick={()=>setSelected(isSel ? null : day)}
                    style={{ aspectRatio:"1", borderRadius:9, display:"flex", alignItems:"center", justifyContent:"center", fontSize:12, fontWeight:isTod||hasMission?800:500,
                      background: isSel ? `${C.violet}88` : bg,
                      color: hasMission||isTod ? C.white : isAvail ? C.violet : C.textSub,
                      cursor:"pointer", border: isSel ? `2px solid ${C.violet}` : "2px solid transparent",
                      position:"relative" }}>
                    {day}
                    {hasMission && <div style={{ position:"absolute", bottom:2, right:2, width:4, height:4, borderRadius:"50%", background:C.accentGold }} />}
                  </div>
                );
              })}
            </div>
          ))}
        </div>

        {/* Détail jour sélectionné */}
        {selected && (
          <div style={{ background:"#0D1B3E", border:`1px solid ${C.violet}44`, borderRadius:14, padding:"14px", marginBottom:14 }}>
            <div style={{ fontWeight:700, color:C.text, fontSize:13, marginBottom:10 }}>
              {DAYS_FULL[dow(selected)]} {selected} {MONTH_NAMES[viewMonth]}
            </div>
            {selectedMissions.length > 0 ? selectedMissions.map((m,i) => (
              <div key={i} style={{ display:"flex", gap:10, alignItems:"center", padding:"8px 0", borderTop:i>0?`1px solid ${C.border}`:"none" }}>
                <div style={{ width:4, height:36, borderRadius:2, background:couleurStatut(m, C), flexShrink:0 }} />
                <div style={{ flex:1 }}>
                  <div style={{ fontWeight:600, color:C.text, fontSize:12 }}>{m.titre || m.metier || "Prestation"}</div>
                  <div style={{ color:C.textSub, fontSize:11 }}>{m.client_nom || "Client"}</div>
                </div>
                <Badge color={couleurStatut(m, C)} small>{statusLabel(m)}</Badge>
              </div>
            )) : (
              <div style={{ color:C.textMuted, fontSize:12 }}>
                {availDow.has(dow(selected)) ? "✅ Disponible — aucune prestation prévue" : "❌ Non disponible selon vos préférences"}
              </div>
            )}
          </div>
        )}

        {/* Prestations du mois */}
        {moisMissions.length > 0 ? (
          <>
            <div style={{ fontWeight:700, color:C.text, fontSize:13, marginBottom:10 }}>Prestations de {MONTH_NAMES[viewMonth]}</div>
            {moisMissions.map(({ m, premierJour, nbJours },i) => {
              const d = new Date(`${premierJour}T12:00:00`);
              const label = `${DAYS_FULL[(d.getDay()+6)%7]} ${d.getDate()} ${MONTH_NAMES[d.getMonth()]}${nbJours > 1 ? ` (+${nbJours - 1} j)` : ""}`;
              return (
                <div key={i} style={{ background:"#0D1B3E", borderRadius:r, padding:"13px", marginBottom:9, boxShadow:"0 2px 12px rgba(0,0,0,0.4)", display:"flex", gap:12, alignItems:"center" }}>
                  <div style={{ width:4, height:44, borderRadius:2, background:couleurStatut(m, C), flexShrink:0 }} />
                  <div style={{ flex:1 }}>
                    <div style={{ fontWeight:700, color:C.text, fontSize:13 }}>{m.titre || m.metier || "Prestation"}</div>
                    <div style={{ color:C.textSub, fontSize:11 }}>{m.client_nom || "Client"}{m.heure_debut ? ` · ${String(m.heure_debut).slice(0,5)}` : ""}</div>
                  </div>
                  <div style={{ textAlign:"right" }}>
                    <div style={{ fontWeight:700, color:C.text, fontSize:12 }}>{label}</div>
                    <Badge color={couleurStatut(m, C)} small>{statusLabel(m)}</Badge>
                  </div>
                </div>
              );
            })}
          </>
        ) : erreurPlanning ? (
          <div style={{ background:"rgba(242,94,94,0.12)", border:"1px solid rgba(242,94,94,0.4)", borderRadius:14, padding:"16px", fontSize:13, color:"#F25E5E", lineHeight:1.6 }}>
            Vos prestations n'ont pas pu être chargées. Rechargez la page ; elles restent visibles dans l'onglet <strong>Prestations</strong>.
          </div>
        ) : (
          <div style={{ background:"rgba(255,255,255,0.03)", border:`1px solid ${C.border}`, borderRadius:14, padding:"28px", textAlign:"center" }}>
            <div style={{ fontSize:32, marginBottom:10 }}>📅</div>
            <div style={{ color:C.text, fontWeight:700, fontSize:14, marginBottom:6 }}>Aucune prestation ce mois</div>
            <div style={{ color:C.textMuted, fontSize:12, lineHeight:1.6 }}>Vos prestations confirmées apparaîtront ici une fois planifiées.</div>
          </div>
        )}
      </div>
    </div>
  );
}

export function TeamBookingScreen({ onNavigate, onBack }) {
  const [sector, setSector] = useState("");
  const [date, setDate] = useState("");
  const [timeStart, setTimeStart] = useState("");
  const [hours, setHours] = useState(8);
  const [basket, setBasket] = useState([]);
  const [step, setStep] = useState("select"); // select | configure | payment
  const { providers: allRealProviders, loading: teamLoading } = useProviders();

  const filteredProviders = allRealProviders.filter(p =>
    p.available && (!sector || p.sector === sector)
  );

  const toggleBasket = (p) => setBasket(prev =>
    prev.find(x=>x.id===p.id) ? prev.filter(x=>x.id!==p.id) : [...prev, p]
  );

  const totalTeam = basket.reduce((sum, p) => sum + p.rateNum * hours, 0);

  if(step==="payment") return (
    <StripePaymentScreen
      amount={Math.round(totalTeam)}
      teamMode={true}
      teamProviders={basket}
      onSuccess={()=>onNavigate("home")}
      onBack={()=>setStep("configure")}
    />
  );

  return (
    <div style={{ minHeight:"100%", background:`linear-gradient(180deg, #0A1628 0%, #0D1B3E 100%)`, paddingBottom:80 }}>
      <div style={{ background:"linear-gradient(135deg, #0A1628, #162547)", padding:"48px 22px 24px", borderRadius:"0 0 26px 26px" }}>
        <button onClick={onBack} style={{ background:"rgba(255,255,255,0.15)", border:"none", borderRadius:10, padding:"7px 14px", color:C.white, cursor:"pointer", fontSize:13, marginBottom:14 }}>← Retour</button>
        <h2 style={{ color:C.white, fontSize:20, fontWeight:800, margin:"0 0 4px" }}>👥 Réservation d'équipe</h2>
        <p style={{ color:"rgba(255,255,255,0.6)", fontSize:13, margin:0 }}>Réservez plusieurs prestataires en une fois</p>
      </div>

      <div style={{ padding:"20px 18px" }}>
        {step==="select" && <>
          {/* Filtres */}
          <div style={{ background:"#0D1B3E", borderRadius:16, padding:"16px", marginBottom:16, boxShadow:"0 2px 12px rgba(0,0,0,0.4)" }}>
            <div style={{ fontWeight:800, color:C.text, fontSize:13, marginBottom:10 }}>🔍 Filtrer les prestataires</div>
            <div style={{ display:"flex", gap:8, overflowX:"auto", paddingBottom:4, scrollbarWidth:"none", WebkitOverflowScrolling:"touch" }}>
              <button onClick={()=>setSector("")} style={{ padding:"7px 14px", borderRadius:20, border:"none", cursor:"pointer", background:sector===""?C.violet:C.grayLight, color:sector===""?C.white:C.gray, fontWeight:sector===""?700:500, fontSize:12, fontFamily:"inherit", whiteSpace:"nowrap" }}>Tous</button>
              {SECTORS.map(s => (
                <button key={s.id} onClick={()=>setSector(s.id)} style={{ padding:"7px 14px", borderRadius:20, border:"none", cursor:"pointer", background:sector===s.id?C.violet:C.grayLight, color:sector===s.id?C.white:C.gray, fontWeight:sector===s.id?700:500, fontSize:12, fontFamily:"inherit", whiteSpace:"nowrap" }}>{s.icon} {s.label}</button>
              ))}
            </div>
          </div>

          {/* Liste prestataires */}
          <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center", marginBottom:12 }}>
            <span style={{ fontWeight:800, color:C.text, fontSize:14 }}>{filteredProviders.length} disponible{filteredProviders.length>1?"s":""}</span>
            {basket.length > 0 && <Badge color={C.violet} small>{basket.length} sélectionné{basket.length>1?"s":""}</Badge>}
          </div>

          {teamLoading ? (
            <div style={{ textAlign:"center", color:C.textSub, padding:40 }}>Chargement…</div>
          ) : filteredProviders.length === 0 ? (
            <div style={{ background:"rgba(255,255,255,0.04)", border:`1px solid ${C.border}`, borderRadius:16, padding:"32px 20px", textAlign:"center" }}>
              <div style={{ fontSize:40, marginBottom:12 }}>👷</div>
              <div style={{ color:C.text, fontWeight:700, fontSize:14, marginBottom:6 }}>Aucun prestataire disponible</div>
              <div style={{ color:C.textMuted, fontSize:12, lineHeight:1.6 }}>Des prestataires rejoignent la plateforme chaque semaine. Revenez bientôt !</div>
            </div>
          ) : filteredProviders.map(p => {
            const inBasket = basket.find(x=>x.id===p.id);
            return (
              <div key={p.id} style={{ background:"#0D1B3E", borderRadius:16, padding:"14px", marginBottom:10, boxShadow:"0 2px 12px rgba(0,0,0,0.4)", border:`2px solid ${inBasket?C.violet:C.grayLight}`, transition:"border 0.2s" }}>
                <div style={{ display:"flex", gap:12, alignItems:"center" }}>
                  <div style={{ width:50, height:50, borderRadius:15, background:`${p.color}22`, display:"flex", alignItems:"center", justifyContent:"center", fontSize:24, flexShrink:0 }}>{p.avatar}</div>
                  <div style={{ flex:1 }}>
                    <div style={{ fontWeight:700, color:C.text, fontSize:14 }}>{p.name}</div>
                    <div style={{ color:C.textSub, fontSize:12 }}>{p.role} · {p.distance}</div>
                    <div style={{ marginTop:3 }}><Stars rating={p.rating} size={12}/></div>
                  </div>
                  <div style={{ textAlign:"right" }}>
                    <div style={{ color:C.violet, fontWeight:800, fontSize:13 }}>{p.hourlyRate}</div>
                    <button onClick={()=>toggleBasket(p)} style={{ marginTop:6, padding:"6px 12px", borderRadius:10, border:"none", cursor:"pointer", background:inBasket?C.violet:C.grayLight, color:inBasket?C.white:C.text, fontWeight:700, fontSize:12, fontFamily:"inherit", transition:"all 0.2s" }}>
                      {inBasket ? "✓ Ajouté" : "+ Ajouter"}
                    </button>
                  </div>
                </div>
              </div>
            );
          })}

          {basket.length > 0 && (
            <div style={{ position:"sticky", bottom:90, background:"#0D1B3E", borderRadius:16, padding:"14px 16px", boxShadow:"0 -4px 20px rgba(0,0,0,0.12)", border:`2px solid ${C.violet}`, marginTop:8 }}>
              <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center", marginBottom:10 }}>
                <div>
                  <div style={{ fontWeight:800, color:C.text, fontSize:14 }}>Équipe sélectionnée</div>
                  <div style={{ color:C.textSub, fontSize:12 }}>{basket.length} prestataire{basket.length>1?"s":""}</div>
                </div>
                <div style={{ textAlign:"right" }}>
                  <div style={{ fontSize:11, color:C.textSub }}>Estimation {hours}h</div>
                  <div style={{ fontWeight:800, color:C.violet, fontSize:18 }}>{formatMontant(totalTeam)}</div>
                </div>
              </div>
              <Btn full onClick={()=>setStep("configure")} style={{ padding:"13px", fontSize:14 }}>
                Configurer la prestation →
              </Btn>
            </div>
          )}
        </>}

        {step==="configure" && <>
          <div style={{ background:`${C.violet}08`, border:`1px solid ${C.violet}22`, borderRadius:r, padding:"14px", marginBottom:16 }}>
            <div style={{ fontWeight:800, color:C.text, fontSize:13, marginBottom:10 }}>👥 Équipe ({basket.length} prestataires)</div>
            {basket.map(p => (
              <div key={p.id} style={{ display:"flex", gap:8, alignItems:"center", padding:"6px 0", borderBottom:`1px solid ${C.border}` }}>
                <span style={{ fontSize:18 }}>{p.avatar}</span>
                <span style={{ flex:1, fontSize:13, fontWeight:600, color:C.text }}>{p.name}</span>
                <span style={{ color:C.violet, fontWeight:700, fontSize:12 }}>{p.hourlyRate}</span>
                <button onClick={()=>toggleBasket(p)} style={{ background:"none", border:"none", color:C.accent, cursor:"pointer", fontSize:16 }}>×</button>
              </div>
            ))}
          </div>

          <div style={{ background:"#0D1B3E", borderRadius:16, padding:"16px", marginBottom:16, boxShadow:"0 2px 12px rgba(0,0,0,0.4)" }}>
            <div style={{ fontWeight:800, color:C.text, fontSize:13, marginBottom:12 }}>📅 Détails de la prestation</div>
            <div style={{ marginBottom:14 }}>
              <label style={{ display:"block", fontSize:12, color:C.textSub, fontWeight:600, marginBottom:5 }}>Date</label>
              <input type="date" value={date} onChange={e=>setDate(e.target.value)} placeholder="AAAA-MM-JJ" style={{ width:"100%", padding:"12px 14px", borderRadius:11, border:`1px solid ${C.border}`, fontSize:14, fontFamily:"inherit", outline:"none", boxSizing:"border-box" }} />
            </div>
            <div style={{ marginBottom:14 }}>
              <label style={{ display:"block", fontSize:12, color:C.textSub, fontWeight:600, marginBottom:5 }}>Heure de début</label>
              <input type="time" value={timeStart} onChange={e=>setTimeStart(e.target.value)} placeholder="HH:MM" style={{ width:"100%", padding:"12px 14px", borderRadius:11, border:`1px solid ${C.border}`, fontSize:14, fontFamily:"inherit", outline:"none", boxSizing:"border-box" }} />
            </div>
            <div>
              <label style={{ display:"block", fontSize:12, color:C.textSub, fontWeight:600, marginBottom:5 }}>Durée : {hours}h</label>
              <input type="range" min={1} max={12} value={hours} onChange={e=>setHours(+e.target.value)} style={{ width:"100%", accentColor:C.violet }} />
              <div style={{ display:"flex", justifyContent:"space-between", fontSize:10, color:C.textSub, marginTop:2 }}><span>1h</span><span>12h</span></div>
            </div>
          </div>

          {/* Récap total */}
          <div style={{ background:"#0D1B3E", borderRadius:16, padding:"16px", marginBottom:16, boxShadow:"0 2px 12px rgba(0,0,0,0.4)" }}>
            <div style={{ fontWeight:800, color:C.text, fontSize:13, marginBottom:10 }}>💶 Récapitulatif financier</div>
            {basket.map(p => (
              <div key={p.id} style={{ display:"flex", justifyContent:"space-between", padding:"6px 0", borderBottom:`1px solid ${C.border}` }}>
                <span style={{ color:C.textSub, fontSize:13 }}>{p.name} ({hours}h)</span>
                <span style={{ fontWeight:700, color:C.text, fontSize:13 }}>{formatMontant(p.rateNum*hours)}</span>
              </div>
            ))}
            <div style={{ display:"flex", justifyContent:"space-between", paddingTop:10 }}>
              <span style={{ fontWeight:800, color:C.text, fontSize:15 }}>Total équipe</span>
              <span style={{ fontWeight:800, color:C.violet, fontSize:20 }}>{formatMontant(totalTeam)}</span>
            </div>
            <div style={{ marginTop:8, fontSize:11, color:C.textSub }}>🔒 Sécurisé via Stripe jusqu'à validation de chaque prestataire</div>
          </div>

          <Btn full onClick={()=>setStep("payment")} disabled={!date||!timeStart} style={{ fontSize:15, padding:"16px" }}>
            💳 Procéder au paiement {formatMontant(totalTeam)}
          </Btn>
        </>}
      </div>
    </div>
  );
}

export function HowItWorksScreen({ role, onNext, onBack }) {
  const [step, setStep] = useState(0);
  const [planSettings, setPlanSettings] = useState({ limits: null, prices: null, launchPhase: false });
  // Le nom garde son « Count » d'origine mais porte désormais les PLACES
  // RESTANTES, comptées à l'ouverture de l'accès aux prestations.
  const [prestaCountHIW, setPrestaCountHIW] = useState(null);
  useEffect(() => {
    Promise.all([
      supabase.from("platform_settings").select("value").eq("key","plan_limits").single(),
      supabase.from("platform_settings").select("value").eq("key","subscription_prices").single(),
    ]).then(([l, p]) => {
      setPlanSettings(s => ({ ...s, limits: l.data?.value || null, prices: p.data?.value || null }));
    });
    // L'offre ne s'annonce que si le serveur la dit ouverte (réglage ET places) :
    // le réglage seul l'affichait une fois les 100 places prises (étude d'octobre 2026).
    fetchOffreLancement().then(o => {
      setPlanSettings(s => ({ ...s, launchPhase: o.ouverte === true }));
      if (o.restantes != null) setPrestaCountHIW(o.restantes);
    });
  }, []);
  const effectivePlanCards = ABONNEMENTS_PRESTA.map(p => {
    const price = planSettings.prices?.[p.id]?.monthly ?? p.price;
    const prestations = planSettings.limits?.[p.id] ?? p.missions;
    return { ...p, price, prestations };
  });

  const clientSteps = [
    { icon:"🔍", title:"Cherchez", desc:"Parcourez notre catalogue de prestataires par secteur. Filtrez par note, tarif, distance et disponibilité.", color:C.violet },
    { icon:"📅", title:"Réservez", desc:"Choisissez votre prestataire, sélectionnez la date, l’heure et la durée. Décrivez votre prestation en détail.", color:C.indigo },
    { icon:"💳", title:"Payez en sécurité", desc:"Vous payez en ligne à la réservation, par Stripe. Le prestataire n’est payé que 48 h après la fin de la prestation : un problème signalé d’ici là bloque son versement.", color:C.accentGold },
    { icon:"✅", title:"Validez & notez", desc:"Une fois la prestation terminée, validez-la. Le paiement est libéré et vous pouvez noter le prestataire.", color:C.success },
    { icon:"⚖️", title:"Bien travailler avec un auto-entrepreneur", lines:["✅ Le bon réflexe : variez les prestataires selon vos besoins — c’est ce qui rend la plateforme utile.","⚠️ À éviter : utiliser le même prestataire comme seule ressource de façon répétée sur le long terme."], color:"#4FC3F7" },
  ];

  const prestaSteps = [
    { icon:"📝", title:"Inscrivez-vous", desc:"Créez votre profil auto-entrepreneur en quelques minutes. Renseignez vos métiers, vos documents et vos disponibilités.", color:C.accent },
    { icon:"✅", title:"Faites valider votre compte", desc:VALIDATION_PRESTA.etape, color:C.accentGold },
    { icon:"📋", title:"Acceptez des prestations", desc:"Recevez des propositions correspondant à votre profil. Acceptez celles qui vous conviennent, refusez les autres.", color:C.violet },
    { icon:"💶", title:"Encaissez", desc:"48 heures après la fin de la prestation, votre paiement net est viré directement sur votre compte bancaire.", color:C.success },
  ];

  const steps = role === "prestataire" ? prestaSteps : clientSteps;
  const current = steps[step];

  return (
    <div style={{ minHeight:"100%", background:C.bg, display:"flex", flexDirection:"column" }}>
      <div style={{ background:"linear-gradient(135deg, #0A1628, #162547)", padding:"48px 22px 32px", borderRadius:"0 0 28px 28px" }}>
        <button onClick={onBack} style={{ background:"rgba(255,255,255,0.15)", border:"none", borderRadius:10, padding:"7px 14px", color:C.white, cursor:"pointer", fontSize:13, marginBottom:16 }}>← Retour</button>
        <h2 style={{ color:C.white, fontSize:22, fontWeight:800, margin:"0 0 4px", fontFamily:font.display }}>Comment ça marche ?</h2>
        <p style={{ color:"rgba(255,255,255,0.6)", fontSize:13, margin:0 }}>{role==="prestataire" ? "Votre parcours prestataire" : "Votre parcours client"}</p>
      </div>

      <div style={{ flex:1, padding:"28px 22px", display:"flex", flexDirection:"column" }}>
        {role==="prestataire" && planSettings.launchPhase && (
          <div style={{
            background:"linear-gradient(135deg, rgba(16,217,143,0.12), rgba(16,217,143,0.06))",
            border:"1px solid rgba(16,217,143,0.35)",
            borderRadius:r, padding:"12px 14px", marginBottom:20,
            display:"flex", gap:10, alignItems:"center",
          }}>
            <span style={{ fontSize:18, flexShrink:0 }}>🎁</span>
            <div>
              <div style={{ fontWeight:700, color:"#10D98F", fontSize:12, marginBottom:2 }}>Offre de lancement</div>
              <div style={{ color:C.textSub, fontSize:11, lineHeight:1.5 }}>
                {`8 jours de prestation le mois de votre 1re prestation acceptée · ${prestaCountHIW > 0 ? `Plus que ${prestaCountHIW} place${prestaCountHIW > 1 ? "s" : ""} sur 100` : "Réservé aux 100 premiers prestataires validés"}`}
              </div>
            </div>
          </div>
        )}

        {role==="prestataire" && (
          <div style={{ marginBottom:20 }}>
            <div style={{ background:`linear-gradient(135deg,${C.violet}18,${C.indigo}10)`, border:`1px solid ${C.violet}40`, borderRadius:r+4, padding:"14px 16px", marginBottom:10 }}>
              <div style={{ display:"flex", gap:8, alignItems:"center", marginBottom:6 }}>
                <span style={{ fontSize:16 }}>💎</span>
                <div style={{ fontWeight:800, color:C.text, fontSize:13 }}>Abonnements ALANE</div>
              </div>
              <div style={{ color:C.textSub, fontSize:11, lineHeight:1.5, marginBottom:12 }}>
                Tarif transparent, prix affiché = prix réel. Choisissez le plan adapté à votre activité.
              </div>
              <div style={{ display:"flex", gap:8 }}>
                {effectivePlanCards.map(plan => (
                  <div key={plan.id} style={{ flex:1, background:"#0D1B3E", borderRadius:12, padding:"10px 8px", textAlign:"center", border:`1px solid ${plan.color}33` }}>
                    <div style={{ fontSize:18, marginBottom:4 }}>{plan.icon}</div>
                    <div style={{ fontWeight:700, color:plan.color, fontSize:12 }}>{plan.label}</div>
                    <div style={{ color:C.text, fontSize:13, fontWeight:800, marginTop:2 }}>
                      {plan.price===0 ? "Gratuit" : formatMontant(plan.price)}
                    </div>
                    {plan.price>0 && <div style={{ color:C.textSub, fontSize:10 }}>/mois</div>}
                    <div style={{ color:C.textSub, fontSize:10, marginTop:4 }}>
                      {plan.missions>=999 ? "Illimité" : `${plan.missions} prestations`}
                    </div>
                  </div>
                ))}
              </div>
            </div>
            <div style={{ background:`${C.success}12`, border:`1px solid ${C.success}30`, borderRadius:r, padding:"10px 14px", display:"flex", gap:8, alignItems:"center" }}>
              <span style={{ fontSize:14 }}>✅</span>
              <div style={{ color:C.textSub, fontSize:11, lineHeight:1.5 }}>Votre plan sera sélectionné lors de l'inscription. Changez-le à tout moment depuis votre profil.</div>
            </div>
          </div>
        )}

        {role==="client" && (
          <div style={{ background:`linear-gradient(135deg,${C.violet}12,${C.indigo}08)`, border:`1px solid ${C.violet}35`, borderRadius:r+4, padding:"13px 15px", marginBottom:20, display:"flex", gap:10, alignItems:"flex-start" }}>
            <span style={{ fontSize:20, flexShrink:0 }}>💡</span>
            <div>
              <div style={{ fontWeight:800, color:C.text, fontSize:13, marginBottom:4 }}>Tarification transparente</div>
              <div style={{ color:C.textSub, fontSize:11, lineHeight:1.6 }}>
                Les prestataires ALANE sont abonnés — aucune commission cachée. Le tarif affiché est le vrai tarif de la prestation.
              </div>
            </div>
          </div>
        )}

        {/* Progress dots */}
        <div style={{ display:"flex", gap:8, justifyContent:"center", marginBottom:36 }}>
          {steps.map((_,i) => (
            <div key={i} onClick={()=>setStep(i)} style={{ width: i===step?28:8, height:8, borderRadius:4, background: i===step?current.color:C.grayLight, transition:"all 0.3s", cursor:"pointer" }} />
          ))}
        </div>

        {/* Card */}
        <div style={{ background:"#0D1B3E", borderRadius:24, padding:"36px 24px", marginBottom:24, boxShadow:"0 8px 32px rgba(0,0,0,0.1)", textAlign:"center", flex:1, display:"flex", flexDirection:"column", alignItems:"center", justifyContent:"center" }}>
          <div style={{ width:100, height:100, borderRadius:28, background:`${current.color}18`, display:"flex", alignItems:"center", justifyContent:"center", fontSize:48, marginBottom:24 }}>{current.icon}</div>
          <div style={{ fontSize:13, fontWeight:700, color:current.color, textTransform:"uppercase", letterSpacing:2, marginBottom:10 }}>Étape {step+1}/{steps.length}</div>
          <h3 style={{ fontSize:24, fontWeight:800, color:C.text, margin:"0 0 16px", fontFamily:font.display }}>{current.title}</h3>
          {current.lines ? (
            <div style={{ color:C.textSub, fontSize:15, lineHeight:1.8, maxWidth:280, textAlign:"left" }}>
              {current.lines.map((l,i) => <p key={i} style={{ margin:"0 0 12px" }}>{l}</p>)}
            </div>
          ) : (
            <p style={{ color:C.textSub, fontSize:15, lineHeight:1.8, maxWidth:280, margin:0 }}>{current.desc}</p>
          )}
        </div>

        {/* Navigation */}
        <div style={{ display:"flex", gap:10 }}>
          {step > 0 && <Btn variant="secondary" onClick={()=>setStep(s=>s-1)} style={{ flex:1, padding:"14px", fontSize:14 }}>← Précédent</Btn>}
          {step < steps.length-1
            ? <Btn onClick={()=>setStep(s=>s+1)} style={{ flex:2, padding:"14px", fontSize:14 }}>Suivant →</Btn>
            : <Btn variant="success" onClick={onNext} style={{ flex:2, padding:"14px", fontSize:15 }}>C'est parti ! →</Btn>
          }
        </div>
      </div>
    </div>
  );
}

export function ContractScreen({ provider, amount, hours, date, missionId, onSign, onBack }) {
  const p = provider;
  if (!p) return null;
  const [clientSigned, setClientSigned] = useState(false);
  const [prestaSigned, setPrestaSigned] = useState(false);
  const [prestaSignedAt, setPrestaSignedAt] = useState(null);
  const [finalised, setFinalised] = useState(false);
  const [activeTab, setActiveTab] = useState("contrat");
  const [clientName, setClientName] = useState("");
  const [clientEmail, setClientEmail] = useState("");
  const bothSigned = clientSigned && prestaSigned;
  const [contractNum] = useState(`CTR-ALANE-${new Date().getFullYear()}-${Math.floor(Math.random()*90000+10000)}`);
  useEffect(()=>{
    supabase.auth.getUser().then(({ data })=>{
      const u = data?.user;
      if (!u) return;
      const meta = u.user_metadata || {};
      setClientName([meta.prenom, meta.nom].filter(Boolean).join(" ") || u.email);
      setClientEmail(u.email || "");
    });
  },[]);
  useEffect(()=>{
    if (!missionId) return;
    supabase.from("missions").select("status,contrat_presta_signe_at,contrat_client_signe_at").eq("id", missionId).single()
      .then(({ data }) => {
        if (!data) return;
        if (data.contrat_presta_signe_at || data.status === "assigned") {
          setPrestaSigned(true);
          setPrestaSignedAt(data.contrat_presta_signe_at || null);
        }
        // Si le client a déjà signé (mission en cours ou contrat_client_signe_at), ne pas re-demander
        if (data.contrat_client_signe_at || data.status === "assigned") {
          setClientSigned(true);
        }
      });
  },[missionId]);
  const today = new Date().toLocaleDateString("fr-FR");
  const missionDate = date || today;
  const missionHours = hours || 8;
  const totalAmount = (typeof amount === 'object' ? amount?.amount : amount) || 124;
  const prestaNet = formatMontant(p.tarifNet * missionHours);

  useEffect(()=>{
    if(!bothSigned) return;
    let mounted = true;
    (async ()=>{
      if (!mounted) return;
      // L'écran écrivait ici une ligne dans `contracts`, en déclarant lui-même
      // le PRESTATAIRE signataire. L'écriture échouait toujours — colonne
      // `hours` inexistante, erreur jamais lue : la table était vide — et le
      // droit qu'elle utilisait permettait à un client de fabriquer un contrat
      // « signé » par n'importe qui (audit « sécurité », 01/10/2026). La
      // signature du client est posée par le serveur au paiement
      // (`contrat_client_signe_at`, api/missions.js).
      if (mounted) { setFinalised(true); onSign && onSign(); }
    })();
    return ()=>{ mounted=false; };
  },[bothSigned]);

  if(finalised) return (
    <div style={{ minHeight:"100%", background:`linear-gradient(160deg,${C.success},#1a7a40)`, display:"flex", flexDirection:"column", alignItems:"center", justifyContent:"center", padding:32, textAlign:"center" }}>
      <div style={{ width:80, height:80, borderRadius:"50%", background:"rgba(255,255,255,0.2)", display:"flex", alignItems:"center", justifyContent:"center", fontSize:36, marginBottom:20 }}>✍️</div>
      <h2 style={{ color:C.white, fontSize:24, fontWeight:800, margin:"0 0 10px", fontFamily:font.display }}>Contrat signé !</h2>
      <p style={{ color:"rgba(255,255,255,0.8)", fontSize:14, lineHeight:1.8, maxWidth:280, margin:"0 auto 24px" }}>
        Le contrat <strong>{contractNum}</strong> est signé électroniquement et archivé. La prestation peut démarrer.
      </p>
      <div style={{ background:"rgba(255,255,255,0.15)", borderRadius:16, padding:"16px 20px", marginBottom:28, width:"100%", maxWidth:300, textAlign:"left" }}>
        {[
          "📧 Copies envoyées aux deux parties",
          "📁 Archivé dans vos espaces respectifs",
          "⏱️ Horodaté et certifié",
          "🔒 Fonds sécurisés via Stripe",
          "✅ Prestation autorisée à démarrer",
        ].map((s,i)=>(
          <div key={i} style={{ color:"rgba(255,255,255,0.85)", fontSize:12, padding:"5px 0", borderBottom:i<4?"1px solid rgba(255,255,255,0.15)":"none" }}>{s}</div>
        ))}
      </div>
      <Btn full variant="secondary" onClick={onBack} style={{ color:C.success }}>Continuer →</Btn>
    </div>
  );

  const articles = [
    {
      title:"Article 1 — Objet du contrat",
      content:`Le présent contrat a pour objet de définir les conditions dans lesquelles ${p.name}, auto-entrepreneur (ci-après "le Prestataire"), fournit ses services à la société cliente (ci-après "le Client"), dans le cadre d'une prestation de services réalisée via la plateforme ALANE.\n\nNature de la prestation : ${p.role}\nDate de la prestation : ${missionDate}\nDurée estimée : ${missionHours} heures\nLieu : Paris, France (selon adresse renseignée lors de la réservation)`
    },
    {
      title:"Article 2 — Conditions applicables",
      // Renvoi aux CGPS, qui font foi (décision d'Alexandre du 01/10/2026). Ce
      // contrat en recopiait des extraits qui avaient divergé : confidentialité
      // « pendant 2 ans », prévenance « de 4 h », règlement amiable « sous
      // 15 jours »… rien de cela n'est dans les CGPS. Une seule source :
      // src/constants/cgps.js.
      content:`Le présent contrat est régi par les Conditions Générales de Prestation de Services (CGPS) d'ALANE, dans leur version du ${CGPS.maj}, qui en font partie intégrante et prévalent sur toute autre stipulation. Elles fixent notamment :\n• le statut indépendant du Prestataire (article 4) ;\n• le paiement et la sécurisation des fonds (article 7) ;\n• les annulations et remboursements (article 8) ;\n• les obligations du Prestataire (article 9) et du Client (article 10) ;\n• la responsabilité d'ALANE (article 12) et les assurances (article 19) ;\n• la propriété intellectuelle (article 13), les données personnelles (article 14) et la confidentialité (article 15) ;\n• les litiges et la médiation (article 17).\n\nLes CGPS sont consultables à tout moment depuis l'application, rubrique « Documents légaux ».`
    },
    {
      title:"Article 3 — Rémunération et paiement",
      content:`Taux horaire net prestataire : ${formatMontant(p.tarifNet || 14)}/h\nDurée : ${missionHours}h\nMontant net dû au Prestataire : ${prestaNet}\nMontant total facturé au Client : ${formatMontant(totalAmount)} (incluant les frais de service)\n\nLe paiement, sa conservation jusqu'à la fermeture du délai de réclamation et le versement au Prestataire suivent l'article 7 des CGPS.`
    },
  ];

  return (
    <div style={{ minHeight:"100%", background:`linear-gradient(180deg, #0A1628 0%, #0D1B3E 100%)`, paddingBottom:40 }}>
      {/* Header */}
      <div className="no-print" style={{ background:"linear-gradient(135deg, #0A1628, #162547)", padding:"48px 22px 24px", borderRadius:"0 0 26px 26px" }}>
        <button onClick={onBack} style={{ background:"rgba(255,255,255,0.15)", border:"none", borderRadius:10, padding:"7px 14px", color:C.white, cursor:"pointer", fontSize:13, marginBottom:14 }}>← Retour</button>
        <div style={{ display:"flex", justifyContent:"space-between", alignItems:"flex-start" }}>
          <div>
            <h2 style={{ color:C.white, fontSize:20, fontWeight:800, margin:"0 0 4px" }}>✍️ Contrat de prestation</h2>
            <p style={{ color:"rgba(255,255,255,0.6)", fontSize:11, margin:0 }}>{contractNum} · Généré le {today}</p>
          </div>
          <div style={{ textAlign:"right" }}>
            {bothSigned
              ? <div style={{ background:`${C.success}33`, borderRadius:8, padding:"4px 10px", color:C.success, fontSize:11, fontWeight:700 }}>✓ Signé</div>
              : <div style={{ background:"rgba(255,255,255,0.1)", borderRadius:8, padding:"4px 10px", color:"rgba(255,255,255,0.6)", fontSize:11 }}>En attente</div>
            }
          </div>
        </div>
      </div>

      {/* Tabs */}
      <div className="no-print" style={{ display:"flex", gap:0, padding:"16px 18px 0", borderBottom:`1px solid ${C.border}` }}>
        {[{id:"contrat",label:"📋 Contrat"},{id:"parties",label:"👥 Parties"}].map(t=>(
          <button key={t.id} onClick={()=>setActiveTab(t.id)} style={{ padding:"8px 14px", border:"none", borderBottom:`2px solid ${activeTab===t.id?C.violet:"transparent"}`, background:"transparent", color:activeTab===t.id?C.violet:C.gray, fontWeight:activeTab===t.id?700:500, fontSize:12, cursor:"pointer", fontFamily:"inherit", transition:"all 0.2s" }}>{t.label}</button>
        ))}
      </div>

      <div style={{ padding:"18px 18px" }}>

        {/* Tab: Contrat */}
        {activeTab==="contrat" && (
          <div>
            {/* En-tête officiel */}
            <div style={{ background:"#0D1B3E", borderRadius:16, padding:"20px", marginBottom:14, boxShadow:"0 2px 12px rgba(0,0,0,0.4)" }}>
              <div style={{ textAlign:"center", paddingBottom:16, borderBottom:`1px solid ${C.border}`, marginBottom:16 }}>
                <div style={{ fontSize:24, fontWeight:800, color:C.violet, fontFamily:font.display, marginBottom:4 }}>ALANE</div>
                <div style={{ fontSize:13, fontWeight:700, color:C.text }}>CONTRAT DE PRESTATION DE SERVICES</div>
                <div style={{ fontSize:11, color:C.textSub, marginTop:4 }}>Régi par les articles 1710 et suivants du Code Civil français</div>
                <div style={{ fontSize:11, color:C.textSub }}>N° {contractNum} · Établi le {today}</div>
              </div>

              {/* Résumé prestation */}
              <div style={{ background:C.bg, borderRadius:12, padding:"14px", marginBottom:16 }}>
                <div style={{ fontSize:11, color:C.textSub, fontWeight:700, textTransform:"uppercase", letterSpacing:0.5, marginBottom:10 }}>Résumé de la prestation</div>
                {[
                  ["Type de prestation", p.role],
                  ["Date", missionDate],
                  ["Durée", `${missionHours} heures`],
                  ["Montant client total", formatMontant(totalAmount)],
                  ["Montant net prestataire", prestaNet],
                ].map(([l,v])=>(
                  <div key={l} style={{ display:"flex", justifyContent:"space-between", padding:"5px 0", borderBottom:`1px solid ${C.border}` }}>
                    <span style={{ fontSize:12, color:C.textSub }}>{l}</span>
                    <span style={{ fontSize:12, fontWeight:700, color:C.text }}>{v}</span>
                  </div>
                ))}
              </div>

              {/* Articles */}
              {articles.map((a,i)=>(
                <div key={i} style={{ marginBottom:16, paddingBottom:16, borderBottom:i<articles.length-1?`1px solid ${C.grayLight}`:"none" }}>
                  <div style={{ fontSize:13, fontWeight:800, color:C.text, marginBottom:6 }}>{a.title}</div>
                  <div style={{ fontSize:12, color:C.textSub, lineHeight:1.75, whiteSpace:"pre-line" }}>{a.content}</div>
                </div>
              ))}
            </div>
            <div className="no-print" style={{ marginTop:4 }}>
              <Btn full onClick={()=>window.print()} style={{ padding:"14px", fontSize:14, fontWeight:700 }}>
                🖨️ Télécharger / Imprimer PDF
              </Btn>
              <div style={{ textAlign:"center", marginTop:12 }}>
                <a href="/cgps.html" target="_blank" rel="noopener noreferrer" style={{ color:C.textSub, fontSize:11, textDecoration:"underline" }}>Lire les CGPS complètes →</a>
              </div>
            </div>
          </div>
        )}

        {/* Tab: Parties */}
        {activeTab==="parties" && (
          <div>
            {/* Client */}
            <div style={{ background:"#0D1B3E", borderRadius:16, padding:"18px", marginBottom:14, boxShadow:"0 2px 12px rgba(0,0,0,0.4)", border:`2px solid ${C.violet}22` }}>
              <div style={{ fontSize:11, color:C.violet, fontWeight:700, textTransform:"uppercase", letterSpacing:0.5, marginBottom:12 }}>Le Client</div>
              <div style={{ display:"flex", gap:12, alignItems:"center", marginBottom:14 }}>
                <div style={{ width:46, height:46, borderRadius:13, background:`${C.violet}15`, display:"flex", alignItems:"center", justifyContent:"center", fontSize:22 }}>🏢</div>
                <div>
                  <div style={{ fontWeight:800, color:C.text, fontSize:15 }}>{clientName || "—"}</div>
                  <div style={{ color:C.textSub, fontSize:12 }}>Client · {clientEmail || "—"}</div>
                </div>
              </div>
              {[["Email", clientEmail || "—"]].map(([l,v])=>(
                <div key={l} style={{ display:"flex", justifyContent:"space-between", padding:"7px 0", borderBottom:`1px solid ${C.border}` }}>
                  <span style={{ fontSize:12, color:C.textSub }}>{l}</span>
                  <span style={{ fontSize:12, fontWeight:600, color:C.text }}>{v}</span>
                </div>
              ))}
            </div>

            {/* Prestataire */}
            <div style={{ background:"#0D1B3E", borderRadius:16, padding:"18px", marginBottom:14, boxShadow:"0 2px 12px rgba(0,0,0,0.4)", border:`2px solid ${C.accent}22` }}>
              <div style={{ fontSize:11, color:C.accent, fontWeight:700, textTransform:"uppercase", letterSpacing:0.5, marginBottom:12 }}>Le Prestataire</div>
              <div style={{ display:"flex", gap:12, alignItems:"center", marginBottom:14 }}>
                <div style={{ width:46, height:46, borderRadius:13, background:`${p.color}15`, display:"flex", alignItems:"center", justifyContent:"center", fontSize:22 }}>{p.avatar}</div>
                <div>
                  <div style={{ fontWeight:800, color:C.text, fontSize:15 }}>{p.name}</div>
                  <div style={{ color:C.textSub, fontSize:12 }}>Auto-entrepreneur · {p.role}</div>
                </div>
              </div>
              {/* Ces lignes étaient écrites en dur : un faux SIRET « XXX XXX XXX XXXXX »
                  dans un contrat que les deux parties signent, et deux affirmations au
                  présent — « URSSAF à jour ✓ », « RC Pro validée ✓ » — qu'aucun contrôle
                  ne soutenait au moment où le client les lisait. ALANE garantissait donc
                  au client la situation sociale d'un tiers, ce que l'article 12.1 des
                  CGPS lui interdit expressément de faire.

                  On n'affirme plus que ce qui est vrai : les pièces sont vérifiées à
                  l'inscription, et l'attestation RC Pro est désormais suivie jusqu'à son
                  échéance (l'accès est suspendu 30 jours après expiration, CGPS art. 19.1). */}
              {[["Statut","Auto-entrepreneur immatriculé"],["Justificatifs","SIRET, URSSAF et RC Pro vérifiés par ALANE"],["Assurance RC Pro","Attestation suivie jusqu'à son échéance"],["SIRET","Porté sur la facture du prestataire"],["Taux horaire net",`${formatMontant(p.tarifNet||14)}/h`]].map(([l,v])=>(
                <div key={l} style={{ display:"flex", justifyContent:"space-between", padding:"7px 0", borderBottom:`1px solid ${C.border}` }}>
                  <span style={{ fontSize:12, color:C.textSub }}>{l}</span>
                  <span style={{ fontSize:12, fontWeight:600, color:C.text }}>{v}</span>
                </div>
              ))}
            </div>

            {/* ALANE */}
            <div style={{ background:"#0D1B3E", borderRadius:16, padding:"18px", boxShadow:"0 2px 12px rgba(0,0,0,0.4)" }}>
              <div style={{ fontSize:11, color:C.textSub, fontWeight:700, textTransform:"uppercase", letterSpacing:0.5, marginBottom:12 }}>Plateforme intermédiaire</div>
              <div style={{ display:"flex", gap:12, alignItems:"center", marginBottom:14 }}>
                <div style={{ width:46, height:46, borderRadius:13, background:`${C.violet}15`, display:"flex", alignItems:"center", justifyContent:"center", fontSize:22 }}>💎</div>
                <div>
                  <div style={{ fontWeight:800, color:C.text, fontSize:15 }}>ALANE SAS</div>
                  <div style={{ color:C.textSub, fontSize:12 }}>Plateforme de mise en relation</div>
                </div>
              </div>
              <div style={{ background:`${C.accentGold}15`, borderRadius:10, padding:"10px 12px", fontSize:12, color:C.text, lineHeight:1.6 }}>
                💡 ALANE agit en qualité d'intermédiaire. Les fonds de <strong>{formatMontant(totalAmount)}</strong> sont sécurisés via Stripe et versés au prestataire 48 h après la fin de la prestation.
              </div>
            </div>
          </div>
        )}

        {/* Tab: Signature */}
        {activeTab==="signature" && (
          <div>
            {/* Avertissement légal */}
            <div style={{ background:`${C.violet}10`, border:`1px solid ${C.violet}25`, borderRadius:r, padding:"14px 16px", marginBottom:18, fontSize:12, color:C.text, lineHeight:1.6 }}>
              ⚖️ <strong>Valeur juridique</strong><br/>
              <span style={{ color:C.textSub }}>En signant électroniquement, vous reconnaissez avoir lu et accepté l'intégralité du contrat. Cette signature a la même valeur juridique qu'une signature manuscrite conformément au règlement <strong>eIDAS n°910/2014</strong> et à la <strong>loi n°2000-230</strong> du 13 mars 2000.</span>
            </div>

            {/* Bloc signature CLIENT */}
            <div style={{ background:"#0D1B3E", borderRadius:16, padding:"18px", marginBottom:14, border:`2px solid ${clientSigned?C.success:C.grayLight}`, boxShadow:"0 2px 12px rgba(0,0,0,0.4)", transition:"border 0.3s" }}>
              <div style={{ display:"flex", gap:12, alignItems:"center", marginBottom:14 }}>
                <div style={{ width:48, height:48, borderRadius:r, background:clientSigned?`${C.success}18`:`${C.violet}12`, display:"flex", alignItems:"center", justifyContent:"center", fontSize:24 }}>🏢</div>
                <div style={{ flex:1 }}>
                  <div style={{ fontWeight:800, color:C.text, fontSize:14 }}>Client</div>
                  <div style={{ color:C.textSub, fontSize:12 }}>{clientName||"Client"}</div>
                </div>
                {clientSigned && <div style={{ background:`${C.success}15`, borderRadius:20, padding:"4px 12px", color:C.success, fontSize:12, fontWeight:700 }}>✓ Signé</div>}
              </div>
              {clientSigned ? (
                <div style={{ background:`${C.success}10`, borderRadius:10, padding:"10px 14px" }}>
                  <div style={{ fontSize:12, color:C.success, fontWeight:700 }}>✓ Signature électronique apposée</div>
                  <div style={{ fontSize:11, color:C.textSub, marginTop:3 }}>Le {today} à {new Date().toLocaleTimeString("fr-FR",{hour:"2-digit",minute:"2-digit"})} · IP masquée · Horodatée</div>
                </div>
              ) : (
                <div>
                  <div style={{ background:C.bg, borderRadius:10, padding:"12px 14px", marginBottom:12, fontSize:12, color:C.textSub, lineHeight:1.6 }}>
                    En signant, je confirme avoir pris connaissance de l'intégralité du contrat de prestation n° <strong>{contractNum}</strong> et en accepte toutes les clauses sans réserve.
                  </div>
                  <Btn full onClick={()=>setClientSigned(true)} style={{ fontSize:14, padding:"14px" }}>
                    ✍️ Signer électroniquement
                  </Btn>
                </div>
              )}
            </div>

            {/* Bloc signature PRESTATAIRE — lecture seule côté client */}
            <div style={{ background:"#0D1B3E", borderRadius:16, padding:"18px", marginBottom:14, border:`2px solid ${prestaSigned?C.success:C.grayLight}`, boxShadow:"0 2px 12px rgba(0,0,0,0.4)", opacity: prestaSigned ? 1 : 0.75 }}>
              <div style={{ display:"flex", gap:12, alignItems:"center", marginBottom:14 }}>
                <div style={{ width:48, height:48, borderRadius:r, background:prestaSigned?`${C.success}18`:`${C.accent}12`, display:"flex", alignItems:"center", justifyContent:"center", fontSize:24 }}>{p.avatar}</div>
                <div style={{ flex:1 }}>
                  <div style={{ fontWeight:800, color:C.text, fontSize:14 }}>Prestataire</div>
                  <div style={{ color:C.textSub, fontSize:12 }}>{p.name}</div>
                </div>
                {prestaSigned && <div style={{ background:`${C.success}15`, borderRadius:20, padding:"4px 12px", color:C.success, fontSize:12, fontWeight:700 }}>✓ Signé</div>}
              </div>
              {prestaSigned ? (
                <div style={{ background:`${C.success}10`, borderRadius:10, padding:"10px 14px" }}>
                  <div style={{ fontSize:12, color:C.success, fontWeight:700 }}>✓ Signature électronique apposée</div>
                  <div style={{ fontSize:11, color:C.textSub, marginTop:3 }}>
                    {prestaSignedAt
                      ? `Le ${new Date(prestaSignedAt).toLocaleDateString("fr-FR")} à ${new Date(prestaSignedAt).toLocaleTimeString("fr-FR",{hour:"2-digit",minute:"2-digit"})} · IP masquée · Horodatée`
                      : "Signé lors de l'acceptation de la prestation · IP masquée · Horodatée"}
                  </div>
                </div>
              ) : (
                <div style={{ background:`${C.accentGold}12`, border:`1px solid ${C.accentGold}33`, borderRadius:10, padding:"12px 14px", display:"flex", gap:10, alignItems:"center" }}>
                  <span style={{ fontSize:18 }}>⏳</span>
                  <div>
                    <div style={{ fontSize:12, color:C.accentGold, fontWeight:700 }}>En attente de la signature prestataire</div>
                    <div style={{ fontSize:11, color:C.textSub, marginTop:2 }}>Le prestataire signera lors de l'acceptation de la prestation</div>
                  </div>
                </div>
              )}
            </div>

            {/* Statut global */}
            <div style={{ background:"#0D1B3E", borderRadius:r, padding:"16px", boxShadow:"0 2px 12px rgba(0,0,0,0.4)", textAlign:"center" }}>
              {bothSigned ? (
                <div>
                  <div style={{ fontSize:28, marginBottom:8 }}>🚀</div>
                  <div style={{ fontWeight:800, color:C.violet, fontSize:14 }}>Finalisation en cours…</div>
                  <div style={{ color:C.textSub, fontSize:12, marginTop:4 }}>Archivage et envoi des copies par email</div>
                </div>
              ) : (
                <div>
                  <div style={{ fontSize:24, marginBottom:8 }}>⏳</div>
                  <div style={{ fontWeight:700, color:C.text, fontSize:13 }}>
                    {!clientSigned && !prestaSigned ? "Les deux parties doivent signer" :
                     !clientSigned ? "En attente de la signature client" :
                     "En attente de la signature prestataire"}
                  </div>
                  <div style={{ color:C.textSub, fontSize:11, marginTop:4 }}>La prestation ne peut démarrer qu'après signature des deux parties</div>
                </div>
              )}
            </div>

            {/* Info paiement sécurisé */}
            <div style={{ background:`${C.accentGold}15`, border:`1px solid ${C.accentGold}44`, borderRadius:r, padding:"14px 16px", marginTop:14, fontSize:12, color:C.text, lineHeight:1.6 }}>
              🔒 <strong>Paiement sécurisé :</strong> Les <strong>{formatMontant(totalAmount)}</strong> sont actuellement sécurisés via Stripe. La part revenant à {p.name} (<strong>{prestaNet}</strong>) lui sera versée 48 heures après la fin de la prestation, délai pendant lequel vous pouvez signaler un problème.
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export function LegalScreen({ type, onBack }) {
  const content = {
    cgu: CGU,
    privacy: {
      title:"Politique de confidentialité",
      icon:"🔒",
      maj:"9 novembre 2026",
      sections:[
        { title:"1. Responsable du traitement", text:"ALANE, éditeur de la plateforme — voir les mentions légales pour la dénomination sociale et le siège. Contact : rgpd@alane.fr — Pour toute question relative à vos données personnelles, écrivez à cette adresse." },
        { title:"2. Données collectées", text:"Nous collectons : données d’identité (prénom, nom), coordonnées (email, téléphone), données professionnelles (secteur, métier, tarifs, IBAN pour les prestataires), données de connexion (logs, dates), données de paiement (traitées exclusivement par Stripe — nous ne stockons jamais vos coordonnées bancaires complètes), avis et évaluations, historique des prestations. Pour les prestataires qui citent des références d’expérience : les nom et adresse e-mail des personnes citées, l’entreprise (SIRET) et la réponse qu’elles donnent (voir l’article 9 bis)." },
        { title:"3. Finalités et bases légales", text:"Vos données sont traitées pour : (a) l’exécution du contrat de mise en relation — base légale : exécution du contrat (art. 6.1.b RGPD) ; (b) la gestion des paiements et de la facturation — base légale : exécution du contrat ; (c) la lutte contre la fraude et la sécurité — base légale : intérêt légitime (art. 6.1.f RGPD) ; (d) les communications transactionnelles (confirmation de prestation, paiement) — base légale : exécution du contrat ; (e) l’amélioration du service et les statistiques anonymisées — base légale : intérêt légitime." },
        { title:"4. Durée de conservation", text:"Ces durées sont celles de l’article 14.4 des CGPS.\n\nDonnées d’identité et de compte : 3 ans après la dernière connexion active. Documents d’identité (pièce d’identité, justificatif d’immatriculation, justificatif de domicile) : le fichier est supprimé dans les 30 jours suivant la vérification du compte, et au plus tard 12 mois après son dépôt, qu’il ait été vérifié ou non — seule la trace de la vérification (sa date et sa nature) est conservée, sans la pièce. Logs de connexion : 12 mois. Données de facturation et comptables : 10 ans (art. L123-22 Code de commerce). Données de paiement : conservées par Stripe selon ses propres politiques.\n\nSuppression du compte : la suppression est immédiate — le compte d’authentification et les fichiers déposés sont effacés, et les prestations passées anonymisées. Seules les pièces comptables obligatoires sont conservées, pour la durée légale ci-dessus. Une empreinte technique non réversible est conservée aux seules fins d’empêcher la recréation d’un compte fermé pour fraude." },
        { title:"5. Destinataires des données", text:"Vos données peuvent être partagées avec : Supabase Inc. (USA) — hébergement base de données, couvert par les Clauses Contractuelles Types CE ; Stripe Inc. (USA) — traitement des paiements, certifié PCI-DSS, couvert par les CCT ; Resend Inc. (USA) — envoi d’emails transactionnels, couvert par les CCT. Aucune vente de données à des tiers à des fins commerciales." },
        { title:"6. Transferts hors Union Européenne", text:"Certains sous-traitants sont établis aux États-Unis (Supabase, Stripe, Resend). Ces transferts sont encadrés par les Clauses Contractuelles Types approuvées par la Commission Européenne, offrant un niveau de protection adéquat à vos données." },
        { title:"7. Vos droits", text:"Conformément au RGPD, vous disposez des droits suivants : droit d’accès à vos données (art. 15), droit de rectification (art. 16), droit à l’effacement (art. 17) — exercez-le via Paramètres → Supprimer mon compte, droit à la limitation du traitement (art. 18), droit à la portabilité (art. 20), droit d’opposition (art. 21). Pour exercer ces droits : rgpd@alane.fr. Réponse sous 30 jours. Vous pouvez également introduire une réclamation auprès de la CNIL (www.cnil.fr)." },
        { title:"8. Cookies et traceurs", text:"ALANE utilise uniquement des cookies strictement nécessaires au fonctionnement du service : cookie de session Supabase (authentification, durée de session) et préférences locales (thème, notifications). Ces cookies ne nécessitent pas votre consentement car ils sont indispensables à la fourniture du service demandé (art. 82 loi Informatique et Libertés). Aucun cookie publicitaire ou de tracking tiers n’est utilisé." },
        { title:"9. Sécurité", text:"Vos données sont protégées par : chiffrement TLS en transit, chiffrement au repos (Supabase), authentification par token signé HMAC pour l’administration, séparation stricte des clés API (clé service uniquement côté serveur). Les mots de passe ne sont jamais stockés en clair (gestion déléguée à Supabase Auth)." },
        // 09/11/2026 : les personnes citées en référence ne sont pas des
        // utilisateurs. Leurs données viennent du prestataire : l'article 14 du
        // RGPD impose de les informer au premier contact — c'est le rôle de
        // l'e-mail que leur envoie /api/references, qui renvoie ici.
        { title:"9 bis. Personnes citées comme références", text:"Un prestataire peut citer, comme référence d’expérience, un responsable d’une entreprise où il a travaillé, après avoir obtenu son accord. ALANE reçoit alors de lui le nom et l’adresse e-mail de cette personne, l’entreprise (SIRET) et le poste déclaré.\n\nFinalité : vérifier l’expérience déclarée et prévenir la fraude — base légale : intérêt légitime d’ALANE et de ses clients (art. 6.1.f RGPD). La personne citée est informée dès le premier e-mail, qui lui demande de confirmer ; elle peut ne pas répondre. Un seul rappel lui est envoyé.\n\nSa réponse et son commentaire ne sont lus que par l’équipe ALANE. Le prestataire voit seulement si la référence est confirmée ; les clients, seulement le nombre de références confirmées.\n\nConservation : tant que le compte du prestataire existe, et supprimées avec lui.\n\nLa personne citée peut à tout moment s’opposer à ce traitement et demander l’accès à ses données ou leur suppression, à rgpd@alane.fr." },
        { title:"10. Modifications", text:"Cette politique peut être mise à jour. En cas de modification substantielle, vous serez notifié par email. La date de dernière mise à jour est indiquée en tête de cette page." },
      ]
    },
    cgps: CGPS,
    contrat_prestation: {
      title:"Contrat de Prestation de Services",
      icon:"📄",
      maj:"1er octobre 2026",
      sections:[
        { title:"Préambule", text:"Le présent contrat est conclu entre ALANE (la plateforme), le prestataire auto-entrepreneur et le client. Il régit les conditions d'exécution de la prestation définie lors de la réservation." },
        { title:"Article 1 — Objet du contrat", text:"Le présent contrat a pour objet la réalisation par le prestataire d'une prestation de services à la personne ou aux entreprises, dans le secteur et pour le métier définis au moment de la réservation sur la plateforme ALANE." },
        { title:"Article 2 — Description de la prestation", text:"La prestation comprend : le métier et secteur sélectionnés lors de la réservation, la date et l'heure de début confirmées, la durée exprimée en heures, l'adresse d'intervention, le tarif horaire tel qu'affiché. Ces éléments sont consignés dans le récapitulatif de réservation accessible dans l'historique." },
        // Articles 2 et 4 à 10 remplacés par un renvoi aux CGPS, qui font foi
        // (décision d'Alexandre du 01/10/2026) : ils en recopiaient des extraits,
        // et deux de ces copies promettaient une recherche de remplaçant que ni
        // les CGPS ni l'application ne font.
        { title:"Article 3 — Conditions applicables", text:`Le présent contrat est régi par les Conditions Générales de Prestation de Services (CGPS) d'ALANE, dans leur version du ${CGPS.maj}, qui en font partie intégrante et prévalent sur toute autre stipulation. Elles fixent notamment le statut indépendant du prestataire (article 4), les tarifs et frais de service (article 6), le paiement et la sécurisation des fonds (article 7), les annulations et remboursements (article 8), les obligations du prestataire (article 9) et du client (article 10), la responsabilité d'ALANE (article 12), les données personnelles (article 14) et les litiges et la médiation (article 17).` },
        { title:"Article 4 — Signature électronique", text:"La confirmation de la réservation par le client, et l'acceptation de la prestation par le prestataire — dans l'application, depuis l'e-mail de demande, ou en reprenant ou remplaçant une prestation —, valent signature électronique du présent contrat. Chaque signature est horodatée par la plateforme. Elle a la même valeur juridique qu'une signature manuscrite, conformément au règlement eIDAS et à l'article 1366 du Code civil." },
      ]
    },
    mentions_legales: {
      title:"Mentions légales",
      icon:"⚖️",
      maj: MAJ_MENTIONS,
      sections:[
        // L'identité de l'éditeur vient de `src/constants/editeur.js`, source
        // unique partagée avec les factures et les conditions. Elle portait ici
        // des marqueurs « [À REMPLIR] », affichés tels quels à l'utilisateur.
        { title:"Éditeur du site", text: blocEditeur() },
        { title:"Hébergement", text: blocHebergeurs() },
        { title:"Propriété intellectuelle", text:"L'ensemble du contenu de la plateforme ALANE (textes, graphismes, logotype, code source) est protégé par le droit d'auteur. Toute reproduction, même partielle, est interdite sans autorisation préalable écrite de l'éditeur." },
        { title:"Résolution des litiges et médiation", text:"En cas de difficulté sur une prestation, ALANE met à votre disposition une procédure de résolution amiable, gratuite et interne : signalez le problème depuis l'historique de vos prestations dans les 48 heures suivant la fin de celle-ci. Les deux parties sont invitées à fournir leurs observations, et ALANE formule sous 72 heures ouvrées une proposition de résolution.\n\nCette procédure est interne à la Plateforme. Elle ne constitue ni un arbitrage, ni une médiation au sens juridique : ALANE est partie à la relation et n'est pas un tiers indépendant. La proposition n'a aucun caractère contraignant, et vous restez libre de la refuser.\n\nMédiateur de la consommation : conformément aux articles L.612-1 et suivants du Code de la consommation, vous avez le droit de recourir gratuitement à un médiateur de la consommation indépendant. ALANE est en cours de désignation d'un médiateur référencé par la Commission d'évaluation et de contrôle de la médiation de la consommation ; ses coordonnées seront publiées ici dès son adhésion effective.\n\nDans l'intervalle, et à tout moment, vous conservez l'intégralité de vos droits : vous pouvez recourir à la plateforme européenne de règlement en ligne des litiges (https://ec.europa.eu/consumers/odr) ou saisir la juridiction compétente, qui est celle de votre domicile si vous avez la qualité de consommateur." },
        { title:"Données personnelles", text:"Conformément au Règlement Général sur la Protection des Données (RGPD) et à la loi Informatique et Libertés, vous disposez d'un droit d'accès, de rectification et de suppression de vos données personnelles. Pour exercer ces droits : rgpd@alane.fr\n\n" + blocResponsableTraitement() },
      ]
    }
  };

  const doc = content[type] || content.cgu;

  return (
    <div style={{ minHeight:"100%", background:`linear-gradient(180deg, #0A1628 0%, #0D1B3E 100%)`, paddingBottom:40 }}>
      <div style={{ background:"linear-gradient(135deg, #0A1628, #162547)", padding:"48px 22px 24px", borderRadius:"0 0 26px 26px" }}>
        <button onClick={onBack} style={{ background:"rgba(255,255,255,0.15)", border:"none", borderRadius:10, padding:"7px 14px", color:C.white, cursor:"pointer", fontSize:13, marginBottom:14 }}>← Retour</button>
        <div style={{ fontSize:28, marginBottom:8 }}>{doc.icon}</div>
        <h2 style={{ color:C.white, fontSize:19, fontWeight:800, margin:0, lineHeight:1.3 }}>{doc.title}</h2>
        {doc.maj && <p style={{ color:"rgba(255,255,255,0.6)", fontSize:12, margin:"6px 0 0" }}>Mise à jour : {doc.maj}</p>}
      </div>
      <div style={{ padding:"20px 18px" }}>
        {doc.sections.map((s,i)=>(
          <div key={i} style={{ background:"#0D1B3E", borderRadius:r, padding:"16px", marginBottom:10, boxShadow:"0 2px 12px rgba(0,0,0,0.4)" }}>
            <div style={{ fontWeight:800, color:C.text, fontSize:14, marginBottom:8 }}>{s.title}</div>
            <div style={{ color:C.textSub, fontSize:13, lineHeight:1.7 }}>{s.text}</div>
          </div>
        ))}
        <div style={{ background:`${C.violet}10`, border:`1px solid ${C.violet}22`, borderRadius:r, padding:"14px 16px", marginTop:8, fontSize:12, color:C.textSub, textAlign:"center", lineHeight:1.6 }}>
          Pour toute question : <strong style={{ color:C.violet }}>direction@alane.fr</strong>
        </div>
      </div>
    </div>
  );
}

export function PayslipScreen({ provider, prestation, onBack }) {
  const p = provider;
  if (!p) return null;
  // Sans prestation, cet écran se repliait sur une prestation INVENTÉE —
  // « Cariste CACES 1 · Entrepôt XYZ · 12/05/2025 · 8 h · 14 €/h » — et
  // affichait donc un document comptable entièrement faux, indiscernable d'un
  // vrai. Mieux vaut ne rien montrer que montrer une facture qui n'existe pas.
  const m = prestation;
  if (!m) return (
    <div style={{ minHeight:"100%", background:C.bg, padding:"64px 24px", textAlign:"center" }}>
      <div style={{ fontSize:40, marginBottom:14 }}>🧾</div>
      <div style={{ color:C.text, fontWeight:700, fontSize:15, marginBottom:8 }}>Aucune prestation sélectionnée</div>
      <div style={{ color:C.textSub, fontSize:13, lineHeight:1.7, marginBottom:24 }}>
        Ouvrez une prestation terminée depuis votre historique pour consulter sa facture.
      </div>
      <button onClick={onBack} style={{ padding:"11px 22px", borderRadius:12, border:`1px solid ${C.border}`, background:"transparent", color:C.textSub, fontWeight:700, fontSize:13, cursor:"pointer", fontFamily:"inherit" }}>← Retour</button>
    </div>
  );
  const billedHours = m.actual_hours ?? m.hours ?? 0;
  const brut = m.tarifNet * billedHours;
  const num = `FP-2025-${Math.floor(Math.random()*90000+10000)}`;
  const [downloaded, setDownloaded] = useState(false);
  const [sendEmail, setSendEmail]   = useState("");
  const [sent, setSent]             = useState(false);
  const [showSendForm, setShowSendForm] = useState(false);
  const [caReel, setCaReel] = useState(null);
  const [caPlafond] = useState(77700);
  useEffect(()=>{
    supabase.auth.getUser().then(({data})=>{
      if(!data?.user) return;
      supabase.from("missions").select("montant_total,tarif_horaire,hours").eq("prestataire_id",data.user.id).eq("status","completed")
        .then(({data:ms, error})=>{
          if(error) { console.error("[chiffre d'affaires] prestations illisibles :", error.message); return; }
          if(!Array.isArray(ms)) return;
          const total=ms.reduce((s,m)=>s+Number(m.montant_total||(m.tarif_horaire&&m.hours?Number(m.tarif_horaire)*Number(m.hours):0)),0);
          setCaReel(Math.round(total*100)/100);
        });
    });
  },[]);

  return (
    <div style={{ minHeight:"100%", background:`linear-gradient(180deg, #0A1628 0%, #0D1B3E 100%)`, paddingBottom:40 }}>
      <div style={{ background:"linear-gradient(135deg, #0A1628, #162547)", padding:"48px 22px 24px", borderRadius:"0 0 26px 26px" }}>
        <button onClick={onBack} style={{ background:"rgba(255,255,255,0.15)", border:"none", borderRadius:10, padding:"7px 14px", color:C.white, cursor:"pointer", fontSize:13, marginBottom:14 }}>← Retour</button>
        <h2 style={{ color:C.white, fontSize:20, fontWeight:800, margin:"0 0 4px" }}>📄 Attestation de prestation</h2>
        <p style={{ color:"rgba(255,255,255,0.6)", fontSize:12, margin:0 }}>{num}</p>
      </div>

      <div style={{ padding:"20px 18px" }}>
        <div style={{ background:"#0D1B3E", borderRadius:16, padding:"20px", marginBottom:14, boxShadow:"0 2px 12px rgba(0,0,0,0.4)" }}>
          {/* En-tête */}
          <div style={{ display:"flex", justifyContent:"space-between", alignItems:"flex-start", marginBottom:16, paddingBottom:16, borderBottom:`1px solid ${C.border}` }}>
            <div>
              <div style={{ fontSize:20, fontWeight:800, color:C.violet, fontFamily:font.display }}>ALANE</div>
              <div style={{ fontSize:10, color:C.textSub }}>Attestation de prestation</div>
            </div>
            <div style={{ textAlign:"right" }}>
              <div style={{ fontSize:11, fontWeight:700, color:C.text }}>{num}</div>
              <div style={{ fontSize:10, color:C.textSub }}>{new Date().toLocaleDateString("fr-FR")}</div>
            </div>
          </div>

          {/* Prestataire */}
          <div style={{ background:C.bg, borderRadius:12, padding:"14px", marginBottom:14 }}>
            <div style={{ fontSize:11, color:C.textSub, fontWeight:600, marginBottom:8 }}>PRESTATAIRE</div>
            <div style={{ display:"flex", gap:10, alignItems:"center" }}>
              <div style={{ fontSize:28 }}>{p.avatar}</div>
              <div>
                <div style={{ fontWeight:800, color:C.text, fontSize:15 }}>{p.name}</div>
                <div style={{ color:C.textSub, fontSize:12 }}>Auto-entrepreneur · {p.role}</div>
                <div style={{ color:C.textSub, fontSize:11 }}>SIRET porté sur la facture</div>
              </div>
            </div>
          </div>

          {/* Détails prestation */}
          <div style={{ marginBottom:14 }}>
            <div style={{ fontSize:11, color:C.textSub, fontWeight:600, marginBottom:10 }}>DÉTAILS DE LA PRESTATION</div>
            {[
              ["Client",m.client],["Prestation",m.role],["Date",m.date],["Durée",`${billedHours} heures`],["Lieu","Paris, France"],
            ].map(([l,v])=>(
              <div key={l} style={{ display:"flex", justifyContent:"space-between", padding:"7px 0", borderBottom:`1px solid ${C.border}` }}>
                <span style={{ color:C.textSub, fontSize:13 }}>{l}</span>
                <span style={{ fontWeight:700, color:C.text, fontSize:13 }}>{v}</span>
              </div>
            ))}
          </div>

          {/* Rémunération */}
          <div style={{ background:`${C.success}10`, border:`1px solid ${C.success}22`, borderRadius:12, padding:"14px" }}>
            <div style={{ fontSize:11, color:C.textSub, fontWeight:600, marginBottom:10 }}>RÉMUNÉRATION NETTE</div>
            {[
              ["Taux horaire net",`${formatMontant(m.tarifNet)}/h`],
              ["Nombre d’heures",`${billedHours}h`],
              ["Montant net total",formatMontant(brut)],
              ["Statut","✅ Virement effectué"],
            ].map(([l,v],i)=>(
              <div key={l} style={{ display:"flex", justifyContent:"space-between", padding:"7px 0", borderBottom:i<3?`1px solid ${C.success}22`:"none" }}>
                <span style={{ color:C.textSub, fontSize:13 }}>{l}</span>
                <span style={{ fontWeight:i===2||i===3?800:600, color:i===2?C.success:i===3?C.success:C.text, fontSize:i===2?16:13 }}>{v}</span>
              </div>
            ))}
          </div>

          <div style={{ marginTop:12, fontSize:11, color:C.textSub, textAlign:"center", lineHeight:1.6 }}>
            En tant qu'auto-entrepreneur, vous êtes responsable de la déclaration de ce revenu auprès de l'URSSAF.
          </div>
        </div>

        {/* Alerte plafond CA */}
        <div style={{ background:`${C.accentGold}15`, border:`2px solid ${C.accentGold}44`, borderRadius:r, padding:"14px 16px", marginBottom:14 }}>
          <div style={{ fontWeight:800, color:C.text, fontSize:13, marginBottom:6 }}>📊 Suivi plafond auto-entrepreneur</div>
          <div style={{ color:C.textSub, fontSize:12, marginBottom:10 }}>Plafond annuel : <strong style={{ color:C.text }}>77 700 €</strong></div>
          <div style={{ height:8, background:"#162547", borderRadius:4, overflow:"hidden", marginBottom:6 }}>
            <div style={{ height:"100%", width:`${caReel!==null?Math.min(Math.round((caReel/caPlafond)*100),100):0}%`, background:`linear-gradient(90deg,${C.success},${C.accentGold})`, borderRadius:4, transition:"width 1s" }} />
          </div>
          <div style={{ display:"flex", justifyContent:"space-between", fontSize:11, color:C.textSub }}>
            <span>CA réalisé : <strong style={{ color:C.success }}>{caReel!==null?formatMontant(caReel):"—"}</strong></span>
            <span>Restant : <strong style={{ color:C.text }}>{caReel!==null?formatMontant(caPlafond-caReel):"—"}</strong></span>
          </div>
        </div>

        <div style={{ display:"flex", gap:10 }}>
          <Btn variant="ghost" onClick={()=>setDownloaded(true)} style={{ flex:1, padding:"13px", fontSize:13, color:downloaded?C.success:undefined }}>{downloaded?"✓ Téléchargé":"⬇️ Télécharger"}</Btn>
          <Btn onClick={()=>setShowSendForm(v=>!v)} style={{ flex:1, padding:"13px", fontSize:13 }}>📧 Envoyer</Btn>
        </div>
        {showSendForm && (
          <div style={{ background:"#0D1B3E", borderRadius:12, padding:"14px", marginTop:10, border:`1px solid ${C.border}` }}>
            {sent ? (
              <div style={{ textAlign:"center", color:C.success, fontWeight:700, fontSize:13, padding:"6px 0" }}>✅ Attestation envoyée</div>
            ) : (
              <div style={{ display:"flex", gap:8 }}>
                <input value={sendEmail} onChange={e=>setSendEmail(e.target.value)} placeholder="Adresse email" type="email" style={{ flex:1, background:"#162547", border:`1px solid ${C.border}`, borderRadius:8, padding:"9px 12px", color:C.text, fontSize:13, fontFamily:"inherit", outline:"none" }} />
                <button onClick={()=>{ if(sendEmail.includes("@")){ setSent(true); setShowSendForm(false); } }} style={{ padding:"9px 14px", borderRadius:8, border:"none", background:C.violet, color:"#fff", fontWeight:700, fontSize:13, cursor:"pointer", fontFamily:"inherit" }}>Envoyer</button>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

// ── Remplacements soumis à l'accord du client (CGPS art. 9) ─────────────────
//
// Le prestataire peut se faire remplacer par un confrère indépendant qualifié,
// mais rien ne bouge sans l'accord préalable du client : c'est lui qui reçoit
// quelqu'un dans ses locaux, ou chez son propre client.
//
// Tant qu'il n'a pas répondu, le prestataire initial reste titulaire et engagé.
// S'il refuse, la prestation lui reste également : refuser n'annule rien.
export function RemplacementsAValider({ onValide }) {
  const [demandes, setDemandes] = useState([]);
  const [enCours, setEnCours]   = useState(null);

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
      setDemandes((j.remplacements || []).filter(d => d.role === "client" && !d.deja_repondu));
    } catch (e) {
      console.error("[remplacements client] chargement échoué :", e.message);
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
        body: JSON.stringify({ action: "repondre_remplacement", remplacement_id: id, reponse }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) { showToast(j.error || "Réponse non enregistrée."); setEnCours(null); return; }
      showToast(reponse === "accepter"
        ? (j.statut === "accepte" ? "Remplacement validé." : "Accord enregistré — en attente du remplaçant.")
        : "Refus enregistré. Votre prestataire initial reste engagé.");
      await charger();
      onValide?.();
    } catch {
      showToast("Connexion impossible.");
    }
    setEnCours(null);
  };

  if (!demandes.length) return null;

  return (
    <div style={{ padding:"14px 18px 0" }}>
      {demandes.map(d => {
        const m = d.mission || {};
        const quand = [m.date, m.heure_debut ? String(m.heure_debut).slice(0,5).replace(":","h") : null].filter(Boolean).join(" à ");
        return (
          <div key={d.id} style={{ background:"rgba(124,111,224,0.1)", border:"1px solid rgba(124,111,224,0.35)", borderRadius:14, padding:14, marginBottom:10 }}>
            <div style={{ color:C.violet, fontWeight:800, fontSize:13, marginBottom:4 }}>🔄 Votre accord est demandé</div>
            <div style={{ color:C.text, fontSize:13, lineHeight:1.6, marginBottom:d.motif?6:10 }}>
              <strong>{d.sortant?.prenom}{d.sortant?.initiale ? ` ${d.sortant.initiale}.` : ""}</strong> ne peut pas assurer
              {" "}<strong>{m.titre || m.metier || "votre prestation"}</strong>{quand ? ` du ${quand}` : ""} et propose
              que <strong>{d.entrant?.prenom}{d.entrant?.initiale ? ` ${d.entrant.initiale}.` : ""}</strong>, professionnel
              indépendant qualifié pour ce métier, le remplace.
            </div>
            {d.motif && <div style={{ color:C.textMuted, fontSize:11, fontStyle:"italic", marginBottom:10 }}>« {d.motif} »</div>}
            <div style={{ color:C.textMuted, fontSize:11, lineHeight:1.5, marginBottom:10 }}>
              Le tarif, l&apos;horaire et le montant ne changent pas. Si vous refusez,
              {" "}{d.sortant?.prenom} reste engagé sur cette prestation.
            </div>
            <div style={{ display:"flex", gap:8 }}>
              <button disabled={enCours===d.id} onClick={()=>repondre(d.id,"refuser")}
                style={{ flex:1, padding:"10px", borderRadius:10, border:"1px solid rgba(255,255,255,0.2)", background:"transparent", color:C.textSub, fontWeight:700, fontSize:12, cursor:"pointer", fontFamily:"inherit" }}>
                Refuser
              </button>
              <button disabled={enCours===d.id} onClick={()=>repondre(d.id,"accepter")}
                style={{ flex:2, padding:"10px", borderRadius:10, border:"none", background:C.violet, color:"#fff", fontWeight:800, fontSize:12, cursor:"pointer", fontFamily:"inherit", opacity:enCours===d.id?0.5:1 }}>
                {enCours===d.id ? "…" : "J'accepte ce remplaçant"}
              </button>
            </div>
          </div>
        );
      })}
    </div>
  );
}

// L'attestation de conformité, telle que le client la montrera.
//
// Elle ne transmet aucune pièce : la date de vérification, la date de fin de
// validité, et le constat de validité AU JOUR DE LA PRESTATION. La pièce
// d'identité d'un prestataire n'a pas à circuler chez ses clients ; ce que le
// client doit pouvoir prouver, c'est que la vérification a eu lieu.
const LIBELLE_PIECE = {
  urssaf: "Attestation de vigilance URSSAF",
  kbis:   "Immatriculation (KBIS / INSEE)",
  rc_pro: "Responsabilité civile professionnelle",
  cni:    "Pièce d'identité",
};
const jourFr = (d) => d ? new Date(d).toLocaleDateString("fr-FR") : null;

export function AttestationConformite({ data, onFermer }) {
  if (!data) return null;
  return (
    <div onClick={onFermer} style={{ position:"fixed", overflowY:"auto", inset:0, background:"rgba(0,0,0,0.6)", zIndex:900, display:"flex", alignItems:"safe center", justifyContent:"safe center", padding:16 }}>
      <div onClick={e=>e.stopPropagation()} style={{ background:C.white, color:"#0A1628", borderRadius:16, maxWidth:560, width:"100%", maxHeight:"88vh", overflowY:"auto", padding:"26px 26px 20px" }}>
        <div style={{ fontSize:11, fontWeight:800, color:C.violet, letterSpacing:0.4 }}>ALANE — ATTESTATION DE CONFORMITÉ</div>
        <h3 style={{ margin:"6px 0 14px", fontSize:18, fontWeight:800 }}>
          Vérifications effectuées au {jourFr(data.prestation?.date)}
        </h3>
        <p style={{ fontSize:13, lineHeight:1.6, margin:"0 0 16px" }}>
          ALANE atteste qu'au jour de la prestation <b>« {data.prestation?.intitule} »</b>
          {data.prestation?.ville ? <> à {data.prestation.ville}</> : null}, le prestataire
          {" "}<b>{data.prestataire}</b> avait déposé les pièces ci-dessous, vérifiées une par une
          par nos services.
        </p>
        <table style={{ width:"100%", borderCollapse:"collapse", fontSize:12.5, marginBottom:16 }}>
          <tbody>
            {(data.pieces || []).map(pc => (
              <tr key={pc.type} style={{ borderBottom:"1px solid #E6E8EE" }}>
                <td style={{ padding:"9px 0", fontWeight:600 }}>{LIBELLE_PIECE[pc.type] || pc.type}</td>
                <td style={{ padding:"9px 0", textAlign:"right", color:"#5A6473", whiteSpace:"nowrap" }}>
                  {pc.verifie_le
                    ? <>vérifiée le {jourFr(pc.verifie_le)}{pc.expire_le ? <> · valide jusqu'au {jourFr(pc.expire_le)}</> : null}</>
                    : pc.en_cours_obtention
                      ? <>en cours d'obtention · à fournir avant le {jourFr(pc.echeance_depot)}</>
                      : "non vérifiée"}
                </td>
                <td style={{ padding:"9px 0 9px 10px", textAlign:"right", fontWeight:700, color: pc.valide ? "#1F7A5A" : pc.en_cours_obtention ? "#B8860B" : "#B4472F" }}>
                  {pc.valide ? "✓" : pc.en_cours_obtention ? "⏳" : "✕"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <div style={{ background: data.conforme ? "#EAF7F1" : data.en_regularisation ? "#FDF6E3" : "#FBF3F1", borderLeft:`3px solid ${data.conforme ? "#1F7A5A" : data.en_regularisation ? "#B8860B" : "#B4472F"}`, padding:"11px 13px", borderRadius:8, fontSize:12.5, lineHeight:1.55, marginBottom:14 }}>
          {data.conforme
            ? <>Toutes les pièces exigées étaient <b>valides à la date de la prestation</b>. L'attestation de vigilance URSSAF est revérifiée tous les six mois ; un prestataire dont une pièce expire est automatiquement suspendu.</>
            : data.en_regularisation
              ? <>Une pièce était <b>en cours d'obtention</b> à cette date. L'attestation de vigilance ne s'obtient qu'une fois le compte URSSAF ouvert, quatre à six semaines après l'immatriculation : ALANE laisse un délai pour la fournir, et <b>ferme l'accès aux prestations à son terme</b> si elle ne l'est pas.</>
              : <>Une ou plusieurs pièces n'étaient pas valides à cette date. Écrivez à direction@alane.fr : cette situation ne doit pas se produire.</>}
        </div>
        <p style={{ fontSize:10.5, color:"#5A6473", lineHeight:1.5, margin:"0 0 16px" }}>
          Établie le {jourFr(data.etabli_le)}. Ce document atteste des vérifications opérées par
          ALANE. Il ne préjuge pas de la qualification juridique de la relation entre le client et
          le prestataire, qui dépend des conditions réelles d'exécution.
        </p>
        <div style={{ display:"flex", gap:8 }}>
          <button onClick={()=>window.print()} style={{ flex:1, padding:"11px", borderRadius:10, border:"none", background:C.violet, color:C.white, fontWeight:700, fontSize:13, cursor:"pointer", fontFamily:"inherit" }}>Imprimer</button>
          <button onClick={onFermer} style={{ flex:1, padding:"11px", borderRadius:10, border:"1px solid #D5D8E0", background:"transparent", color:"#5A6473", fontWeight:600, fontSize:13, cursor:"pointer", fontFamily:"inherit" }}>Fermer</button>
        </div>
      </div>
    </div>
  );
}

export function MissionHistoryScreen({ onNavigate, openMissionId }) {
  // Prolongation en attente de règlement. Le montant affiché vient de
  // `prixHeuresSupp`, la même fonction que le serveur : l'écran ne recalcule
  // rien de son côté.
  const [paiementSupp, setPaiementSupp] = useState(null);
  // Prolongations payées dont la confirmation n'a pas abouti (panne passagère) :
  // le serveur les appliquera seul (rattrapage). Le bouton « Régler » ne doit
  // plus s'afficher pour elles — il invitait à payer une seconde fois, avec une
  // autre carte (relecture du 30/10/2026).
  // Clé : la prestation ET la prolongation en cours (compteur d'heures déjà
  // appliquées) — une prolongation suivante sur la même prestation doit pouvoir
  // être réglée. Valeur : « auto » (panne passagère, le rattrapage l'appliquera)
  // ou « equipe » (refus : un ticket, l'équipe la reprend) — l'écran ne promet
  // pas une application automatique qui n'aura pas lieu (relecture du 31/10/2026).
  // Le serveur refuse de toute façon un second paiement (stripe-intent, 409).
  const [suppPayees, setSuppPayees] = useState(() => new Map());
  const cleSupp = (m) => `${m.id}:${Math.round((Number(m.extra_hours_appliquees || 0) + Number(m.heures_ajoutees_total || 0)) * 100) / 100}`;
  const noterSuppPayee = (m, suite) => setSuppPayees(prev => new Map(prev).set(cleSupp(m), suite));
  const [attestation, setAttestation] = useState(null);
  const [attestationEnCours, setAttestationEnCours] = useState(false);

  // L'attestation est tirée à la demande : elle dit ce qui était vrai au jour
  // de la prestation, et il n'y a aucune raison de l'établir pour toutes les
  // prestations que le client ouvre.
  const ouvrirAttestation = async (missionId) => {
    setAttestationEnCours(true);
    try {
      const jwt = (await supabase.auth.getSession()).data?.session?.access_token;
      const r = await fetch("/api/missions", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Authorization": `Bearer ${jwt}` },
        body: JSON.stringify({ action: "attestation_conformite", mission_id: missionId }),
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d?.error || "Attestation indisponible");
      setAttestation(d);
    } catch (e) {
      console.error("[attestation] établissement impossible :", e.message);
      showToast("Attestation indisponible pour le moment", "error");
    } finally {
      setAttestationEnCours(false);
    }
  };
  // Opposition à une proposition de résolution (CGPS art. 17.1). Passe par
  // `/api` : écrite depuis le navigateur, elle permettrait à une partie de
  // s'opposer au nom de l'autre.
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
        setMissions(ms => ms.map(m => m.id === missionId ? { ...m, resolution_opposition_at: at } : m));
        setSelected(sel => sel && sel.id === missionId ? { ...sel, resolution_opposition_at: at } : sel);
        showToast("Opposition enregistrée — les fonds restent bloqués.", "success");
      } else {
        showToast(j.error || "Votre opposition n'a pas pu être enregistrée.");
      }
    } catch (e) {
      // Sans ce message, le bouton retombe sans rien dire et l'utilisateur
      // croit s'être opposé alors que le délai continue de courir.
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
        setMissions(ms => ms.map(m => m.id === missionId ? { ...m, resolution_acceptation_client_at: at } : m));
        setSelected(sel => sel && sel.id === missionId ? { ...sel, resolution_acceptation_client_at: at } : sel);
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

  const { providers } = useProviders();
  const [tab, setTab]             = useState("all");
  const [prestations, setMissions]   = useState([]);
  const [loading, setLoading]     = useState(true);
  const [selected, setSelected]   = useState(null);
  const [candidatures, setCandidatures] = useState([]);
  const [actioning, setActioning] = useState(null);
  const [completing, setCompleting] = useState(false);
  const [completedResult, setCompletedResult] = useState(null);
  const [userId, setUserId]       = useState(null);
  const [ratedMissions, setRatedMissions] = useState(new Set());
  const [prestaName, setPrestaName] = useState("");
  const [prestaDetails, setPrestaDetails] = useState(null); // { initials, avgRating }
  const [prestaHistoire, setPrestaHistoire] = useState([]);
  const [showCancelConfirm, setShowCancelConfirm] = useState(false);
  // Report de date (23/12/2026)
  const [showReport, setShowReport] = useState(false);
  const [reportDate, setReportDate] = useState("");
  const [reportHeure, setReportHeure] = useState("");
  const [reportEnvoi, setReportEnvoi] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [showStopConfirm, setShowStopConfirm] = useState(false);
  const [stopping, setStopping] = useState(false);
  // Vérification de l'identité du prestataire au moment de son arrivée.
  const [identiteEnCours, setIdentiteEnCours] = useState(false);
  const [confirmRefusIdentite, setConfirmRefusIdentite] = useState(false);
  // Le sort des journées suivantes, sur une prestation récurrente. Par défaut
  // on ne touche qu'à la journée en cours.
  const [annulerReste, setAnnulerReste] = useState(false);
  // Réservation hebdomadaire : continuer les semaines suivantes (par défaut) ou
  // arrêter aussi la série. Choix du client (décision d'Alexandre du 04/10/2026).
  const [arreterSerie, setArreterSerie] = useState(false);
  const [showDisputeModal, setShowDisputeModal] = useState(null);
  const [disputeMsg, setDisputeMsg] = useState("");
  const [disputing, setDisputing] = useState(false);
  const [disputingId, setDisputingId] = useState(null);
  const [disputeSuccess, setDisputeSuccess] = useState({});
  const [prestaPosition, setPrestaPosition] = useState(null);
  // Coordonnées géocodées du LIEU de la prestation. La distance affichée était
  // calculée depuis la position du client alors que le libellé annonce « du lieu
  // de mission » : un client chez lui voyait « à 30 km du lieu de mission » d'un
  // prestataire pourtant déjà sur place.
  const [missionCoords, setMissionCoords] = useState(null);
  const trackingPollRef = useRef(null);
  const approachNotifSentRef = useRef(new Set());
  const endNotifSentRef = useRef(new Set());
  const [extraHoursModal, setExtraHoursModal] = useState(false);
  const [extraHoursValue, setExtraHoursValue] = useState(1);
  const [extraHoursSending, setExtraHoursSending] = useState(false);
  const [extraHoursPortee, setExtraHoursPortee] = useState("jour"); // "jour" | "commande"

  // Notification de fin de mission dès que le timer s'arrête (côté client)
  useEffect(() => {
    if (!selected?.started_at || selected.status !== "assigned") return;
    const maxMs = (selected.actual_hours ?? selected.hours ?? 1) * 3600 * 1000;
    const endAt = new Date(selected.started_at).getTime() + maxMs;
    const delay = endAt - Date.now();
    if (endNotifSentRef.current.has(selected.id)) return;
    const fire = () => {
      if (endNotifSentRef.current.has(selected.id)) return;
      endNotifSentRef.current.add(selected.id);
      supabase.auth.getSession().then(({ data: sd }) => {
        const tok = sd?.session?.access_token;
        if (!tok) return;
        fetch("/api/missions", {
          method: "POST",
          headers: { "Content-Type": "application/json", "Authorization": `Bearer ${tok}` },
          body: JSON.stringify({ action: "notify_end", mission_id: selected.id }),
        }).catch(() => {});
      });
    };
    if (delay <= 0) { fire(); return; }
    const t = setTimeout(fire, delay);
    return () => clearTimeout(t);
  }, [selected?.id, selected?.started_at, selected?.actual_hours, selected?.hours, selected?.status]);

  useEffect(()=>{ supabase.auth.getUser().then(({data})=>{ if(data?.user) setUserId(data.user.id); }); }, []);

  // Auto-ouvrir une mission depuis une notification
  useEffect(()=>{
    if (!openMissionId || loading || prestations.length === 0) return;
    const mission = prestations.find(m => m.id === openMissionId);
    if (mission) setSelected(mission);
  }, [openMissionId, loading, prestations]);

  // Extrait du useEffect pour pouvoir être rappelé : après validation d'un
  // remplacement, la liste doit refléter le nouveau titulaire immédiatement.
  const chargerPrestations = async () => {
    const [{ data }, { data: sd }] = await Promise.all([supabase.auth.getUser(), supabase.auth.getSession()]);
    const user = data?.user; if (!user) return;
    const token = sd?.session?.access_token;
    const res = await fetch("/api/missions", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(token ? { "Authorization": `Bearer ${token}` } : {}) },
      body: JSON.stringify({ action: "list_client" }),
    });
    const data2 = await res.json();
    setMissions(Array.isArray(data2) ? data2 : []);
    setLoading(false);
    // Passe par le serveur : filtrer sur `reviewer_id` obligeait à laisser
    // cette colonne lisible par tous, sur une table en lecture publique.
    try {
      const rAvis = await fetch("/api/missions", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(token ? { "Authorization": `Bearer ${token}` } : {}) },
        body: JSON.stringify({ action: "mes_avis" }),
      });
      const jAvis = await rAvis.json();
      if (Array.isArray(jAvis.mission_ids)) setRatedMissions(new Set(jAvis.mission_ids));
      else console.error("[avis] liste illisible :", jAvis?.error);
    } catch (e) {
      console.error("[avis] relecture impossible :", e.message);
    }
  };

  useEffect(() => { chargerPrestations(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, []);

  useEffect(() => {
    if (selected?.prestataire_id) {
      // Priority 1: accepted candidature (candidature-based assignments)
      const acceptedCand = (selected.candidatures || []).find(c => c.status === "accepted");
      const prenom = acceptedCand?.prenom || selected.prestataire_prenom || "";
      const nom    = acceptedCand?.nom    || selected.prestataire_nom    || "";
      const fullProv = providers.find(p => p.id === selected.prestataire_id);
      // La photo vient d'abord de LA PRESTATION (`prestataire_photo`, servi par
      // /api/missions), et seulement ensuite du catalogue public. Le catalogue
      // est filtré — compte approuvé, accès aux prestations ouvert, secteur
      // actif, consentement d'affichage coché : un prestataire qui en sortait
      // entre la réservation et le jour J laissait le client devant de simples
      // initiales, au moment précis où il devait reconnaître quelqu'un.
      const photoPresta = selected.prestataire_photo || fullProv?.photo_url || null;
      if (prenom || nom) {
        const name = [prenom, nom].filter(Boolean).join(" ");
        const initials = [prenom[0], nom[0]].filter(Boolean).join("").toUpperCase() || "P";
        setPrestaName(name);
        setPrestaDetails({ initials, avgRating: 0, photo_url: photoPresta });
      } else {
        setPrestaDetails(prev => prev || { initials: "P", avgRating: 0, photo_url: photoPresta });
      }
      // Enrich with ratings (no RLS issue — public read)
      supabase.from("ratings").select("rating").eq("reviewee_provider_id", selected.prestataire_id)
        .then(({ data: ratingRows }) => {
          const ratings = Array.isArray(ratingRows) ? ratingRows.map(r => r.rating).filter(Boolean) : [];
          const avgRating = ratings.length ? Math.round((ratings.reduce((a, b) => a + b, 0) / ratings.length) * 10) / 10 : 0;
          setPrestaDetails(prev => prev ? { ...prev, avgRating } : { initials: "P", avgRating });
        });
    } else {
      setPrestaName("");
      setPrestaDetails(null);
    }
  }, [selected?.id]);

  useEffect(() => {
    const poll = async () => {
      const { data: sd } = await supabase.auth.getSession();
      const user = sd?.session?.user; if (!user) return;
      const token = sd?.session?.access_token;
      const res = await fetch("/api/missions", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(token ? { "Authorization": `Bearer ${token}` } : {}) },
        body: JSON.stringify({ action: "list_client" }),
      });
      const data2 = await res.json();
      if (Array.isArray(data2)) {
        setMissions(data2);
        setSelected(prev => {
          if (!prev) return prev;
          const fresh = data2.find(m => m.id === prev.id);
          return fresh ? { ...prev, ...fresh } : prev;
        });
      }
    };
    poll(); // appel immédiat pour avoir des données fraîches dès l'ouverture
    const t = setInterval(poll, 10000);
    const onVisible = () => { if (document.visibilityState === "visible") poll(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => { clearInterval(t); document.removeEventListener("visibilitychange", onVisible); };
  }, []);

  // Synchroniser selected quand le poll ramène des données fraîches
  // (evite que validation_prestataire reste stale après que le prestataire valide)
  useEffect(() => {
    if (!selected) return;
    const updated = prestations.find(m => m.id === selected.id);
    if (!updated) return;
    if (
      updated.validation_prestataire !== selected.validation_prestataire ||
      updated.status !== selected.status ||
      updated.started_at !== selected.started_at ||
      updated.arrived_at !== selected.arrived_at
    ) {
      setSelected(prev => prev ? { ...prev, ...updated } : prev);
    }
  }, [prestations]);

  // Géocodage de l'adresse de la prestation, via l'API adresse de l'État déjà
  // utilisée côté prestataire. Sans coordonnées, aucune distance n'est affichée
  // plutôt qu'une distance fausse.
  useEffect(() => {
    setMissionCoords(null);
    if (!selected) return;
    const addr = [selected.adresse, selected.ville].filter(Boolean).join(" ");
    if (!addr) return;
    let vivant = true;
    fetch(`https://api-adresse.data.gouv.fr/search/?${new URLSearchParams({ q: addr, limit: "1" })}`)
      .then(r => r.json())
      .then(d => {
        const feat = d.features?.[0];
        if (vivant && feat) {
          const [lng, lat] = feat.geometry.coordinates;
          setMissionCoords({ lat, lng });
        }
      })
      .catch(() => { /* adresse non géocodable : pas de distance affichée */ });
    return () => { vivant = false; };
  }, [selected]);

  useEffect(() => {
    if (trackingPollRef.current) { clearInterval(trackingPollRef.current); trackingPollRef.current = null; }
    setPrestaPosition(null);
    if (!selected || selected.status !== "assigned" || !selected.prestataire_id) return;
    // Le suivi n'a de sens qu'à l'approche de la prestation, et l'écran du
    // prestataire annonce explicitement « s'activera 1h avant le début ». Le
    // client interrogeait pourtant la position dès l'assignation, parfois
    // plusieurs jours à l'avance : les deux écrans se contredisaient.
    if (selected.date && selected.heure_debut) {
      try {
        const [yy, mm2, dd] = String(selected.date).split("-").map(Number);
        const [hh, mi] = String(selected.heure_debut).split(":").map(Number);
        const debut = new Date(yy, mm2 - 1, dd, hh, mi).getTime();
        if (Date.now() < debut - 60 * 60 * 1000) return;
      } catch { /* date illisible → on laisse le suivi actif */ }
    }
    // La position GPS du client n'est plus demandée ici : elle ne servait qu'à
    // mesurer l'approche du prestataire, qui se mesure désormais depuis le lieu
    // de la prestation. Demander une géolocalisation dont on ne fait rien est
    // une permission arrachée pour rien.
    const pollPosition = async () => {
      const { data: sd } = await supabase.auth.getSession();
      const token = sd?.session?.access_token;
      if (!token) return;
      const r = await fetch("/api/missions", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(token ? { "Authorization": `Bearer ${token}` } : {}) },
        body: JSON.stringify({ action: "get_position", mission_id: selected.id }),
      }).catch(() => null);
      if (!r?.ok) return;
      const d = await r.json().catch(() => null);
      if (d?.lat && d?.lng) {
        setPrestaPosition({ lat: d.lat, lng: d.lng, updated_at: d.updated_at });
        // « Arrive bientôt » sous 500 m, par l'API Notification — elle
        // fonctionne onglet en arrière-plan.
        //
        // LA DISTANCE SE MESURE DEPUIS LE LIEU DE LA PRESTATION (11/09/2026).
        //
        // Elle se mesurait depuis `clientCoords`, c'est-à-dire la position GPS
        // du TÉLÉPHONE du client. Un client au bureau pendant qu'un ménage a
        // lieu chez lui ne recevait donc rien — et s'il se trouvait par hasard
        // à moins de 500 m du prestataire ailleurs, l'alerte partait à tort.
        // Pire : le verrou `approachNotifSentRef` étant alors consommé, la
        // vraie arrivée n'était plus jamais annoncée.
        //
        // La correction avait été faite dix lignes plus bas, sur l'affichage
        // « à environ X km du lieu de prestation », et oubliée ici. Le texte de
        // la notification, lui, décrivait déjà le comportement voulu : « il est
        // à moins de 500 m de chez vous ».
        const alreadyOnSite = selected.arrived_at || selected.started_at;
        if (missionCoords && !alreadyOnSite && !approachNotifSentRef.current.has(selected.id)) {
          const dist = haversineKm(missionCoords.lat, missionCoords.lng, d.lat, d.lng);
          if (dist < 0.5 && "Notification" in window && Notification.permission === "granted") {
            approachNotifSentRef.current.add(selected.id);
            notifierLocalement("🏃 Votre prestataire arrive !", { body: "Il est à moins de 500 m du lieu de la prestation.", icon: "/icon-192.png" });
          }
        }
      }
    };
    pollPosition();
    trackingPollRef.current = setInterval(pollPosition, 10000);
    // Tick séparé toutes les 30s pour rafraîchir le "il y a X min" même sans nouvelle position
    const agoTick = setInterval(() => setPrestaPosition(p => p ? { ...p } : p), 30000);
    return () => {
      if (trackingPollRef.current) { clearInterval(trackingPollRef.current); trackingPollRef.current = null; }
      clearInterval(agoTick);
    };
  }, [selected?.id, selected?.status]);

  // Realtime : mise à jour instantanée de selected quand validation_prestataire change
  useEffect(() => {
    if (!selected?.id) return;
    const channel = supabase
      .channel(`mission-validation-${selected.id}`)
      .on("postgres_changes", {
        event: "UPDATE",
        schema: "public",
        table: "missions",
        filter: `id=eq.${selected.id}`,
      }, (payload) => {
        const updated = payload.new;
        if (!updated) return;
        setSelected(prev => prev ? { ...prev, ...updated } : prev);
        // Refresh aussi la liste pour que le polling reste cohérent
        setMissions(prev => prev.map(m => m.id === updated.id ? { ...m, ...updated } : m));
      })
      .subscribe();
    return () => { supabase.removeChannel(channel); };
  }, [selected?.id]);

  // Poll direct toutes les 10s sur la mission sélectionnée quand on attend la validation prestataire
  // (fallback si Realtime ne fonctionne pas ou si le cache mobile sert un vieux JS)
  useEffect(() => {
    if (!selected?.id || selected.status !== "assigned" || selected.validation_prestataire) return;
    const poll = async () => {
      const { data: sd } = await supabase.auth.getSession();
      if (!sd?.session) return;
      const { data } = await supabase
        .from("missions")
        .select("validation_prestataire,status,started_at,arrived_at,actual_hours,montant_total,hours,delay_status")
        .eq("id", selected.id)
        .single();
      if (!data) return;
      setSelected(prev => {
        if (!prev) return prev;
        if (
          data.validation_prestataire !== prev.validation_prestataire ||
          data.status !== prev.status ||
          data.started_at !== prev.started_at ||
          data.arrived_at !== prev.arrived_at ||
          data.delay_status !== prev.delay_status ||
          String(data.actual_hours) !== String(prev.actual_hours)
        ) {
          setMissions(list => list.map(m => m.id === prev.id ? { ...m, ...data } : m));
          return { ...prev, ...data };
        }
        return prev;
      });
    };
    poll();
    const t = setInterval(poll, 5000);
    return () => clearInterval(t);
  }, [selected?.id, selected?.validation_prestataire, selected?.status]);


  useEffect(() => {
    if (tab !== "prestataires") return;
    try {
      const withPresta = prestations.filter(m => m.prestataire_id && ["pending_acceptance","assigned","completed","closed"].includes(m.status));
      const byPresta = {};
      for (const m of withPresta) {
        if (!byPresta[m.prestataire_id]) byPresta[m.prestataire_id] = { prestataire_id: m.prestataire_id, missions: [] };
        byPresta[m.prestataire_id].missions.push(m);
      }
      const ids = Object.keys(byPresta);
      if (!ids.length) { setPrestaHistoire([]); return; }
      const nameMap = {};
      for (const id of ids) {
        const m = byPresta[id].missions[0];
        const acceptedCand = (m?.candidatures || []).find(c => c.status === "accepted");
        const prenom = String(acceptedCand?.prenom || m?.prestataire_prenom || "");
        const nom    = String(acceptedCand?.nom    || m?.prestataire_nom    || "");
        nameMap[id] = {
          prenom,
          nom,
          name:     [prenom, nom].filter(Boolean).join(" ") || "Prestataire",
          initials: [prenom[0], nom[0]].filter(Boolean).join("").toUpperCase() || "P",
        };
      }
      setPrestaHistoire(ids.map(id => ({ ...byPresta[id], ...(nameMap[id]||{name:"Prestataire",initials:"P"}) })).sort((a,b)=>(b.missions||[]).length-(a.missions||[]).length));
    } catch(e) {
      setPrestaHistoire([]);
    }
  }, [tab, prestations]);

  const openCandidatures = async (prestation) => {
    setSelected(prestation);
    setCompletedResult(null);
    const { data: sd } = await supabase.auth.getSession();
    const token = sd?.session?.access_token;
    const res = await fetch("/api/missions", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(token ? { "Authorization": `Bearer ${token}` } : {}) },
      body: JSON.stringify({ action: "get_candidatures", mission_id: prestation.id }),
    });
    const data = await res.json();
    const cands = Array.isArray(data) ? data : [];
    setCandidatures(cands);
    // Mettre à jour le nom prestataire depuis get_candidatures, avec fallback sur prestataire_prenom/nom
    if (prestation.prestataire_id) {
      const accepted = cands.find(c => c.status === "accepted");
      const prenom = accepted?.prenom || prestation.prestataire_prenom || "";
      const nom    = accepted?.nom    || prestation.prestataire_nom    || "";
      if (prenom || nom) {
        const name = [prenom, nom].filter(Boolean).join(" ");
        const initials = [prenom?.[0], nom?.[0]].filter(Boolean).join("").toUpperCase() || "P";
        setPrestaName(name);
        setPrestaDetails(prev => prev ? { ...prev, initials } : { initials, avgRating: 0 });
      }
    }
  };

  const handleAccept = async (c) => {
    setActioning(c.id);
    try {
      const { data: sd } = await supabase.auth.getSession();
      const token = sd?.session?.access_token;
      const res = await fetch("/api/missions", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(token ? { "Authorization": `Bearer ${token}` } : {}) },
        body: JSON.stringify({ action: "accept", candidature_id: c.id, mission_id: selected.id, prestataire_id: c.prestataire_id }),
      });
      const data = await res.json();
      if (data.payment_required) {
        onNavigate("stripe_pay", { amount: data.amount, clientSecret: data.client_secret, pendingCandidature: c, pendingMissionId: selected.id });
        setActioning(null);
        return;
      }
      if (!res.ok) throw new Error();
      setMissions(ms => ms.map(m => m.id === selected.id ? { ...m, status: "assigned", prestataire_id: c.prestataire_id } : m));
      setCandidatures(cs => cs.map(x => ({ ...x, status: x.id === c.id ? "accepted" : "rejected" })));
      setSelected(s => s ? { ...s, status: "assigned" } : s);
    } catch { showToast("Erreur lors de l'acceptation. Réessayez."); }
    setActioning(null);
  };

  const handleComplete = async () => {
    if (!selected || !userId) return;
    setCompleting(true);
    try {
      const { data: sd } = await supabase.auth.getSession();
      const token = sd?.session?.access_token;
      const res = await fetch("/api/missions", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(token ? { "Authorization": `Bearer ${token}` } : {}) },
        body: JSON.stringify({ action: "complete", mission_id: selected.id }),
      });
      const data = await res.json();
      if (data.success) {
        setMissions(ms => ms.map(m => m.id === selected.id ? { ...m, status: "completed" } : m));
        setSelected(s => s ? { ...s, status: "completed" } : s);
        setCompletedResult(data);
      } else {
        showToast(data.error || "Erreur lors de la validation. Réessayez.");
      }
    } catch { showToast("Erreur lors de la validation. Réessayez."); }
    setCompleting(false);
  };

  const handleReject = async (c) => {
    setActioning(c.id);
    try {
      const { data: sd } = await supabase.auth.getSession();
      const token = sd?.session?.access_token;
      const res = await fetch("/api/missions", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(token ? { "Authorization": `Bearer ${token}` } : {}) },
        body: JSON.stringify({ action: "reject", candidature_id: c.id }),
      });
      if (!res.ok) throw new Error();
      setCandidatures(cs => cs.map(x => x.id === c.id ? { ...x, status: "rejected" } : x));
    } catch { showToast("Erreur lors du refus. Réessayez."); }
    setActioning(null);
  };

  const handleClose = async (missionId) => {
    try {
      const { data: sd } = await supabase.auth.getSession();
      const token = sd?.session?.access_token;
      const res = await fetch("/api/missions", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(token ? { "Authorization": `Bearer ${token}` } : {}) },
        body: JSON.stringify({ action: "close", mission_id: missionId }),
      });
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.error || "Erreur");
      }
      setMissions(ms => ms.map(m => m.id === missionId ? { ...m, status: "closed" } : m));
      setSelected(prev => prev?.id === missionId ? { ...prev, status: "closed" } : prev);
      showToast("Prestation clôturée.");
    } catch(e) { showToast(e.message || "Erreur lors de la fermeture. Réessayez."); }
  };

  const envoyerReport = async () => {
    if (!selected || reportEnvoi) return;
    if (!reportDate) { showToast("Choisissez la nouvelle date.", "error"); return; }
    setReportEnvoi(true);
    try {
      const { data: sd } = await supabase.auth.getSession();
      const token = sd?.session?.access_token;
      const r = await fetch("/api/missions", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(token ? { "Authorization": `Bearer ${token}` } : {}) },
        body: JSON.stringify({ action: "demander_report", mission_id: selected.id, date: reportDate, heure_debut: reportHeure }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) { showToast(j.error || "La demande n'a pas pu être envoyée.", "error"); return; }
      setSelected(prev => prev ? { ...prev, report_demande: j.report_demande } : prev);
      setMissions(ms => ms.map(m => m.id === selected.id ? { ...m, report_demande: j.report_demande } : m));
      setShowReport(false);
      showToast("Demande envoyée : votre prestataire va vous répondre.", "success");
    } catch (e) {
      showToast(e.message || "La demande n'a pas pu être envoyée. Réessayez.", "error");
    } finally {
      setReportEnvoi(false);
    }
  };

  const handleCancel = async () => {
    if (!selected) return;
    setCancelling(true);
    try {
      const { data: sd } = await supabase.auth.getSession();
      const token = sd?.session?.access_token;
      const missionDate = selected.date ? new Date(selected.date + "T" + (selected.heure_debut || "00:00")) : null;
      const hoursUntil = missionDate ? (missionDate - Date.now()) / 3600000 : Infinity;
      const penalty = !selected.stripe_payment_intent ? 0 : hoursUntil >= 24 ? 0 : 100;
      const res = await fetch("/api/missions", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(token ? { "Authorization": `Bearer ${token}` } : {}) },
        body: JSON.stringify({ action: "cancel_client", mission_id: selected.id, penalty }),
      });
      const data = await res.json();
      // Prestataire arrivé à l'heure : plus d'annulation d'ici, un signalement
      // que l'équipe examine (23/12/2026).
      if (res.status === 409 && data.code === "arrivee_signalee") {
        setShowCancelConfirm(false);
        showToast(data.error);
        setDisputeMsg("La prestation n'a pas eu lieu, bien que le prestataire ait signalé son arrivée.");
        setShowDisputeModal(selected.id);
        setCancelling(false);
        return;
      }
      if (!res.ok) throw new Error(data.error || "Erreur");
      setMissions(ms => ms.map(m => m.id === selected.id ? { ...m, status: "cancelled" } : m));
      setSelected(null);
      setShowCancelConfirm(false);
    } catch(e) { showToast(e.message || "Erreur lors de l'annulation. Réessayez."); }
    setCancelling(false);
  };

  // « Non, personne n'est venu » — prestation jamais pointée (décision
  // d'Alexandre du 30/09/2026). Si le prestataire n'a rien confirmé, c'est une
  // annulation pour défaillance : le serveur rembourse tout, frais compris. S'il
  // affirme être venu, le serveur refuse (`presence_declaree`) et c'est un
  // litige, que l'équipe tranche.
  const [absenceEnCours, setAbsenceEnCours] = useState(false);
  const signalerAbsence = async () => {
    if (!selected || absenceEnCours) return;
    if (selected.validation_prestataire) {
      setDisputeMsg("Le prestataire n'est pas venu : il n'a jamais signalé son arrivée, et personne ne s'est présenté.");
      setShowDisputeModal(selected.id);
      return;
    }
    // Arrivée signalée sans démarrage : le serveur ne rembourse plus d'office
    // (arrivee_signalee, 23/12/2026) — c'est un litige, que l'équipe tranche.
    if (arriveeSignaleeATemps(selected)) {
      setDisputeMsg("La prestation n'a pas eu lieu, bien que le prestataire ait signalé son arrivée.");
      setShowDisputeModal(selected.id);
      return;
    }
    setAbsenceEnCours(true);
    try {
      const { data: sd } = await supabase.auth.getSession();
      const token = sd?.session?.access_token;
      const res = await fetch("/api/missions", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(token ? { "Authorization": `Bearer ${token}` } : {}) },
        body: JSON.stringify({ action: "cancel_client", mission_id: selected.id, motif: "absence_prestataire" }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.status === 409 && data.code === "arrivee_signalee") {
        setDisputeMsg("La prestation n'a pas eu lieu, bien que le prestataire ait signalé son arrivée.");
        setShowDisputeModal(selected.id);
        return;
      }
      if (res.status === 409 && data.code === "presence_declaree") {
        setSelected(prev => prev ? { ...prev, validation_prestataire: true } : prev);
        setDisputeMsg("Le prestataire n'est pas venu : il n'a jamais signalé son arrivée, et personne ne s'est présenté.");
        setShowDisputeModal(selected.id);
        return;
      }
      if (!res.ok) throw new Error(data.error || "Erreur");
      setMissions(ms => ms.map(m => m.id === selected.id ? { ...m, status: "cancelled" } : m));
      setSelected(null);
      showToast("Signalement enregistré : vous êtes intégralement remboursé (5 à 10 jours ouvrés selon votre banque).");
    } catch (e) {
      showToast(e.message || "Le signalement n'a pas pu être enregistré. Réessayez.");
    } finally {
      setAbsenceEnCours(false);
    }
  };

  // « C'est bien elle » / « Ce n'est pas elle », au moment de l'arrivée.
  //
  // Tout passe par /api : un refus déclenche un remboursement intégral et la
  // suspension d'un prestataire. Laisser le navigateur écrire ça, ce serait
  // permettre à n'importe qui de se rembourser et de suspendre qui il veut.
  const repondreIdentite = async (cestBienElle) => {
    if (!selected || identiteEnCours) return;
    setIdentiteEnCours(true);
    try {
      const { data: sd } = await supabase.auth.getSession();
      const token = sd?.session?.access_token;
      const res = await fetch("/api/missions", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(token ? { "Authorization": `Bearer ${token}` } : {}) },
        body: JSON.stringify({
          action: cestBienElle ? "confirmer_identite" : "refuser_identite",
          mission_id: selected.id,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Erreur");

      if (cestBienElle) {
        setMissions(ms => ms.map(m => m.id === selected.id ? { ...m, identite_statut: "confirmee" } : m));
        setSelected(prev => prev ? { ...prev, identite_statut: "confirmee" } : prev);
        showToast("Merci, c'est noté.", "success");
      } else {
        setMissions(ms => ms.map(m => m.id === selected.id
          ? { ...m, identite_statut: "refusee", status: "cancelled" } : m));
        setSelected(prev => prev ? { ...prev, identite_statut: "refusee", status: "cancelled" } : prev);
        setConfirmRefusIdentite(false);
        // Le remboursement peut avoir échoué côté Stripe alors que la prestation
        // est bien arrêtée : ne jamais annoncer un virement qui n'est pas parti.
        showToast(data.rembourse
          ? "Prestation annulée. Vous êtes intégralement remboursé, frais compris."
          : "Prestation annulée. Notre équipe traite votre remboursement et vous écrit sous 24 h.");
      }
    } catch (e) {
      console.error("[identite] réponse impossible :", e.message);
      showToast(e.message || "Échec de l'envoi. Réessayez, ou écrivez à direction@alane.fr.");
    }
    setIdentiteEnCours(false);
  };

  // Interrompre : par défaut la JOURNÉE EN COURS seulement. Sur une prestation
  // récurrente, rentrer plus tôt un mercredi ne doit pas annuler le jeudi et le
  // vendredi ; le client choisit, et c'est ce choix qu'on transmet.
  const handleStopInProgress = async (annulerReste = false, arreterLaSerie = false) => {
    if (!selected) return;
    setStopping(true);
    try {
      const { data: sd } = await supabase.auth.getSession();
      const token = sd?.session?.access_token;
      const res = await fetch("/api/missions", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(token ? { "Authorization": `Bearer ${token}` } : {}) },
        body: JSON.stringify({ action: "cancel_in_progress", mission_id: selected.id, annuler_reste: annulerReste === true, arreter_serie: arreterLaSerie === true }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Erreur");
      // Le serveur clôture en `completed`, pas en `cancelled` : une prestation
      // interrompue est terminée pour les heures faites, et c'est ce statut que
      // relève le versement automatique du prestataire.
      if (data.annulee) {
        setMissions(ms => ms.map(m => m.id === selected.id ? { ...m, status: "completed" } : m));
        setSelected(null);
        showToast("Prestation arrêtée. Le prestataire est prévenu.");
      } else {
        setMissions(ms => ms.map(m => m.id === selected.id ? { ...m, heures_perdues: data.heuresPerdues } : m));
        setSelected(prev => prev ? { ...prev, heures_perdues: data.heuresPerdues } : prev);
        showToast("Journée écourtée. La prestation reprend comme prévu.");
      }
      setShowStopConfirm(false);
    } catch(e) { showToast(e.message || "Erreur lors de l'arrêt. Réessayez."); }
    setStopping(false);
  };

  // Les libellés viennent de `src/lib/statuts.js`, partagé avec la fiche d'une
  // prestation : `assigned` s'affichait « Confirmée » d'un côté et « Assignée »
  // de l'autre, pour le même état.
  const statusLabel  = (m) => libelleStatut(m);
  const statusColor  = (m) => couleurStatut(m, C);
  // `closed` manquait à l'onglet « Terminées » : c'est pourtant l'état d'une
  // prestation dont le litige s'est dénoué par un remboursement, et celui d'une
  // prestation clôturée depuis le back-office. Elle n'apparaissait que dans
  // « Toutes », alors qu'elle est bel et bien terminée pour le client.
  const filtered = tab === "all" ? prestations
    : tab === "open" ? prestations.filter(m => m.status === "open" || m.status === "needs_replacement")
    : tab === "completed" ? prestations.filter(m => m.status === "completed" || m.status === "closed")
    : prestations.filter(m => m.status === tab);

  // Les litiges en cours n'ont pas d'onglet, et n'en méritent pas : ce ne sont
  // ni des recherches, ni des prestations à venir, ni des affaires classées.
  // Ils sont épinglés en tête de liste, quel que soit l'onglet — un dossier
  // ouvert dont le délai court ne doit pas dépendre du filtre choisi.
  const litigesEnCours = prestations.filter(m => m.status === "disputed");

  // Règlement d'une prolongation. Le montant passé en `amount` n'est
  // qu'un affichage : le serveur le recalcule depuis la proposition enregistrée,
  // et refuse un paiement qui ne la couvrirait pas.
  if (paiementSupp) {
    const dSupp = prixHeuresSupp(paiementSupp.extra_hours_requested, paiementSupp.extra_hours_tarif, Number(paiementSupp.extra_hours_jours) || 1);
    return (
      <StripePaymentScreen
        amount={dSupp.total}
        missionId={paiementSupp.id}
        mode="supplement"
        description={Number(paiementSupp.extra_hours_jours) > 1
          ? `Modification de commande : +${paiementSupp.extra_hours_requested} h × ${paiementSupp.extra_hours_jours} journées`
          : `Prestation supplémentaire : ${paiementSupp.extra_hours_requested} h`}
        onBack={() => setPaiementSupp(null)}
        onSuccess={async (intentId) => {
          try {
            const { data: sd } = await supabase.auth.getSession();
            const res = await fetch("/api/missions", {
              method: "POST",
              headers: { "Content-Type": "application/json", "Authorization": `Bearer ${sd?.session?.access_token || ""}` },
              body: JSON.stringify({ action: "confirmer_heures_supp", mission_id: paiementSupp.id, payment_intent: intentId }),
            });
            const j = await res.json();
            if (j.ok) {
              showToast("Prolongation confirmée ✅", "success");
              setSelected(sel => sel ? { ...sel, hours: j.hours, montant_total: j.montant_total, extra_hours_status: "accepted", extra_hours_requested: null } : sel);
              chargerPrestations();
            } else {
              // Le paiement est passé : ne jamais laisser croire le contraire.
              // 409 : la prestation n'est plus en cours et le paiement est
              // remboursé — rien à finaliser, la liste est relue. 502 : panne
              // passagère, le rattrapage l'appliquera. Autre refus : un ticket,
              // l'équipe la reprend (relecture du 01/11/2026).
              if (res.status !== 409) noterSuppPayee(paiementSupp, res.status === 502 ? "auto" : "equipe");
              showToast(j.error || "Paiement enregistré, mais la prolongation n'a pas pu être appliquée. Écrivez à direction@alane.fr.");
              chargerPrestations();
            }
          } catch (e) {
            // Réponse perdue ou illisible (page d'erreur de Vercel) : le serveur
            // a pu appliquer, ou le rattrapage le fera — pas un ticket.
            console.error("[heures_supp] confirmation impossible :", e.message);
            noterSuppPayee(paiementSupp, "auto");
            showToast("Paiement enregistré. La confirmation n'a pas pu être lue : la prolongation sera appliquée automatiquement, sans nouveau paiement.");
            chargerPrestations();
          }
          setPaiementSupp(null);
        }}
      />
    );
  }

  if (selected) {
    const sector = SECTORS.find(s => s.id === selected.sector);
    return (
      <div style={{ minHeight:"100%", background:`linear-gradient(180deg,#0A1628,#0D1B3E)`, paddingBottom:80 }}>
        <div style={{ background:"linear-gradient(135deg,#0A1628,#162547)", padding:"48px 22px 20px", borderRadius:"0 0 26px 26px" }}>
          <button onClick={()=>setSelected(null)} style={{ background:"rgba(255,255,255,0.15)", border:"none", borderRadius:10, padding:"7px 14px", color:C.white, cursor:"pointer", fontSize:13, marginBottom:14 }}>← Retour</button>
          <div style={{ display:"flex", alignItems:"flex-start", gap:14, marginBottom:12 }}>
            <div style={{ width:52, height:52, borderRadius:14, background:`${sector?.color||C.violet}30`, display:"flex", alignItems:"center", justifyContent:"center", fontSize:26, flexShrink:0 }}>{sector?.icon||"📋"}</div>
            <div>
              <h2 style={{ color:C.white, fontSize:18, fontWeight:800, margin:"0 0 4px" }}>{selected.metier || sector?.label}</h2>
              <div style={{ display:"flex", flexWrap:"wrap", gap:8 }}>
                {selected.date && <span style={{ color:"rgba(255,255,255,0.6)", fontSize:12 }}>📅 {libellePeriode(selected, formatDateFr)}</span>}
                {selected.started_at
                  ? <span style={{ color:"rgba(255,255,255,0.6)", fontSize:12 }}>🕐 {new Date(selected.started_at).toLocaleTimeString("fr-FR",{hour:"2-digit",minute:"2-digit"})}</span>
                  : selected.heure_debut && <span style={{ color:"rgba(255,255,255,0.6)", fontSize:12 }}>🕐 {selected.heure_debut}</span>}
                {(selected.actual_hours ?? selected.hours) ? <span style={{ color:"rgba(255,255,255,0.6)", fontSize:12 }}>⏱ {selected.actual_hours ?? selected.hours}h</span> : null}
                {selected.ville && <span style={{ color:"rgba(255,255,255,0.6)", fontSize:12 }}>📍 {selected.ville}</span>}
                {selected.tarif_horaire > 0 && <span style={{ color:"rgba(255,255,255,0.6)", fontSize:12 }}>💶 {formatMontant(Number(selected.tarif_horaire))}/h</span>}
              </div>
            </div>
          </div>
          {selected.adresse && <div style={{ background:"rgba(255,255,255,0.07)", borderRadius:10, padding:"8px 12px", fontSize:12, color:"rgba(255,255,255,0.6)", marginBottom:4 }}>🏢 {selected.adresse}</div>}
          {selected.description && <div style={{ background:"rgba(255,255,255,0.07)", borderRadius:10, padding:"8px 12px", fontSize:12, color:"rgba(255,255,255,0.7)", lineHeight:1.5 }}>📝 {selected.description}</div>}
        </div>
        <div style={{ padding:"18px" }}>
          {/* Proposition de résolution — c'est ce bloc qui donne son sens au
              délai de 48 h de l'article 17.1 : sans moyen de s'y opposer,
              l'absence d'opposition ne vaudrait pas accord. */}
          <BlocPropositionResolution mission={selected} role="client" onOppose={() => opposerResolution(selected.id)} onAccepte={() => accepterResolution(selected.id)} />

          {/* Aucun prestataire encore affecté.
              L'écran ne rendait ALORS AUCUN bloc : ni carte prestataire, ni
              localisation, ni état. Le client se retrouvait devant un en-tête
              et un unique bouton rouge « Annuler la prestation », sans savoir
              si sa demande était partie, attendue, ou perdue. Un écran vide
              dont la seule action est destructrice pousse à annuler ce qui
              n'avait aucune raison de l'être. */}
          {!selected.prestataire_id && ["open","pending_acceptance","needs_replacement"].includes(selected.status) && (
            <div style={{ background:"rgba(124,111,224,0.09)", border:`1px solid ${C.violet}44`, borderRadius:16, padding:"16px", marginBottom:16 }}>
              <div style={{ display:"flex", alignItems:"center", gap:9, marginBottom:8 }}>
                <span style={{ width:9, height:9, borderRadius:"50%", background:C.violet, flexShrink:0 }} />
                <div style={{ fontWeight:800, color:C.violetLight, fontSize:14 }}>
                  {selected.status === "needs_replacement" ? "Recherche d'un remplaçant" : "Recherche d'un prestataire"}
                </div>
              </div>
              <div style={{ color:C.textSub, fontSize:13, lineHeight:1.65 }}>
                {selected.status === "needs_replacement"
                  ? "Le prestataire prévu ne peut plus intervenir. Votre créneau est conservé et la prestation est proposée aux autres prestataires disponibles du secteur."
                  : "Votre demande a bien été enregistrée et transmise. Vous serez prévenu dès qu'un prestataire l'accepte, et vous pourrez alors suivre son arrivée en direct."}
                <br />Votre paiement reste bloqué : rien n'est versé tant que personne n'a accepté.
              </div>
              <div style={{ color:C.textMuted, fontSize:11.5, lineHeight:1.6, marginTop:10 }}>
                Sans réponse dans le délai imparti, la prestation est annulée
                automatiquement et vous êtes intégralement remboursé — vous
                n'avez rien à faire.
              </div>
            </div>
          )}

          {/* Carte prestataire assigné */}
          {(["assigned","pending_acceptance","completed","closed"].includes(selected.status)) && selected.prestataire_id && prestaDetails && (() => {
            const fullProvider = providers.find(p => p.id === selected.prestataire_id);
            const navToProfile = () => {
              const p = fullProvider || { id: selected.prestataire_id, name: prestaName || "Prestataire", prenom: selected.prestataire_prenom || "", nom: selected.prestataire_nom || "", avatar: "👷", color: C.violet, photo_url: prestaDetails.photo_url || null };
              onNavigate("profile", p);
            };
            return (
            <div style={{ background:"linear-gradient(135deg,#162547,#1a2d5a)", borderRadius:16, padding:"16px", marginBottom:16, border:`1px solid ${C.violet}55` }}>
              <div style={{ fontSize:11, color:C.textMuted, fontWeight:700, letterSpacing:1, textTransform:"uppercase", marginBottom:12 }}>Prestataire assigné</div>
              <div onClick={navToProfile} style={{ display:"flex", alignItems:"center", gap:14, cursor:"pointer" }}>
                <div onClick={navToProfile} style={{ width:54, height:54, borderRadius:"50%", background:`linear-gradient(135deg,${C.violet},#A29BFE)`, display:"flex", alignItems:"center", justifyContent:"center", fontSize:20, fontWeight:800, color:"#fff", flexShrink:0, overflow:"hidden", cursor:"pointer" }}>
                  {prestaDetails.photo_url
                    ? <img src={prestaDetails.photo_url} alt={`Photo de profil de ${prestaName || prestaDetails.initials || "prestataire"}`} style={{ width:"100%", height:"100%", objectFit:"cover" }} />
                    : prestaDetails.initials}
                </div>
                <div style={{ flex:1 }}>
                  <div style={{ fontWeight:800, color:C.text, fontSize:16 }}>{prestaName}</div>
                  <div style={{ color:C.textSub, fontSize:12, marginTop:2 }}>{selected.metier || sector?.label}{selected.tarif_horaire > 0 ? ` · ${formatMontant(selected.tarif_horaire)}/h` : ""}</div>
                  {prestaDetails.avgRating > 0 && (
                    <div style={{ color:C.accentGold, fontSize:12, fontWeight:700, marginTop:3 }}>
                      {"⭐".repeat(Math.round(prestaDetails.avgRating))} {prestaDetails.avgRating}/5
                    </div>
                  )}
                  <div style={{ color:C.violet, fontSize:11, marginTop:3 }}>Voir le profil →</div>
                </div>
                <button onClick={(e)=>{ e.stopPropagation(); if(selected.prestataire_id) onNavigate("chat", { id:selected.prestataire_id, name:prestaName||"Prestataire", avatar:"👷", color:C.violet, readOnly:["completed","closed"].includes(selected.status) }); }}
                  style={{ padding:"8px 14px", borderRadius:10, border:`1px solid ${C.violet}55`, background:`${C.violet}20`, color:C.violet, fontWeight:700, fontSize:12, cursor:"pointer", fontFamily:"inherit" }}>
                  💬 Chat
                </button>
              </div>
            </div>
            );
          })()}
          {/* Retard en cours : le prestataire n'a pas encore signalé son arrivée
              alors que l'heure de début est passée. Le mécanisme delay_status ne
              se déclenche qu'au pointage : jusque-là, le client attendait sans
              aucune information. Calculé à l'affichage, donc immédiat, sans
              dépendre du cron qui ne passe que toutes les deux heures. */}
          {selected.status === "assigned" && !selected.arrived_at && !selected.started_at && (() => {
            if (!selected.date || !selected.heure_debut) return null;
            let debutPrevu;
            try {
              const [yy, mm2, dd] = String(selected.date).split("-").map(Number);
              const [hh, mi] = String(selected.heure_debut).split(":").map(Number);
              debutPrevu = new Date(yy, mm2 - 1, dd, hh, mi).getTime();
            } catch { return null; }
            const retard = Math.floor((Date.now() - debutPrevu) / 60000);
            if (retard < 15) return null;   // tolérance avant d'inquiéter le client
            // L'heure de fin passée, c'est la question « La prestation a-t-elle eu
            // lieu ? » qui prend le relais, plus bas : les deux encadrés disaient
            // la même chose avec deux boutons différents. Même calcul que celui-ci.
            if (Date.now() >= debutPrevu + Math.max(1, Number(selected.hours) || 1) * 3600000) return null;
            // Le prestataire a confirmé être venu : annuler n'est plus possible
            // (litige), le bouton échouerait.
            if (selected.validation_prestataire) return null;
            // Le droit d'annuler s'ouvrait à 30 min quelle que soit la durée. Sur une
            // prestation d'une heure, 30 min de retard représentent la moitié du
            // service ; sur huit heures, un contretemps. Le seuil suit la durée.
            const seuilAnnul = seuilAnnulationRetardMin(selected.hours);
            const peutAnnulerSansFrais = retard >= seuilAnnul;
            return (
              <div style={{ background:"linear-gradient(135deg,rgba(242,94,94,0.12),rgba(242,94,94,0.05))", border:"1.5px solid rgba(242,94,94,0.45)", borderRadius:14, padding:"16px", marginTop:16 }}>
                <div style={{ fontWeight:800, color:"#F25E5E", fontSize:14, marginBottom:6 }}>⏰ Votre prestataire n'a pas signalé son arrivée</div>
                <div style={{ color:C.textSub, fontSize:13, marginBottom:14, lineHeight:1.5 }}>
                  La prestation devait commencer il y a {retard} min. Il n'a pas encore confirmé être sur place.
                  {peutAnnulerSansFrais
                    ? " Contactez-le, ou annulez sans aucun frais si vous ne souhaitez plus attendre — vous serez intégralement remboursé, frais de service compris."
                    : ` Il a peut-être simplement oublié de signaler son arrivée. Passé ${seuilAnnul} min de retard, vous pourrez annuler sans frais.`}
                </div>
                <div style={{ display:"flex", gap:10 }}>
                  <button onClick={()=>onNavigate?.("chat", { ...selected, _missionId: selected.id })}
                    style={{ flex:1, padding:"11px", borderRadius:10, border:`1px solid ${C.violet}`, background:"transparent", color:C.violet, fontWeight:700, fontSize:13, cursor:"pointer", fontFamily:"inherit" }}>
                    💬 Le contacter
                  </button>
                  {peutAnnulerSansFrais && (
                    <button onClick={()=>setShowCancelConfirm(true)}
                      style={{ flex:1, padding:"11px", borderRadius:10, border:"1px solid rgba(242,94,94,0.5)", background:"rgba(242,94,94,0.1)", color:"#F25E5E", fontWeight:700, fontSize:13, cursor:"pointer", fontFamily:"inherit" }}>
                      Annuler sans frais
                    </button>
                  )}
                </div>
              </div>
            );
          })()}
          {/* Série commencée : l'absence d'une journée (23/12/2026). Le client signale
              le jour même que le prestataire n'est pas venu ; la journée lui est
              rendue — prix et frais —, et n'est ni versée ni facturée. Le
              prestataire, lui, déclare son absence depuis son espace. Règles :
              api/_absences.js. */}
          {selected.status === "assigned" && selected.started_at && joursCouverts(selected).length > 1 && (() => {
            const jours = joursCouverts(selected);
            const absents = joursAbsents(selected);
            const aujourdHui = dateDuJourFr();
            const debutDuJour = debutPrestationMs(aujourdHui, selected.heure_debut);
            const seuil = seuilAbsenceMin(selected.hours);
            const finDuJour = debutDuJour === null ? null : debutDuJour + Math.max(1, Number(selected.hours) || 1) * 3600000;
            const peutSignaler = jours.includes(aujourdHui) && aujourdHui !== jours[0]
              && !absents.some(e => e.jour === aujourdHui) && !selected.validation_prestataire
              && debutDuJour !== null && Date.now() >= debutDuJour + seuil * 60000 && Date.now() < finDuJour;
            if (!absents.length && !peutSignaler) return null;
            const jourCourt = (j) => new Date(`${j}T12:00:00Z`).toLocaleDateString("fr-FR", { weekday:"short", day:"numeric", month:"short", timeZone:"Europe/Paris" });
            const signaler = async () => {
              if (!await showConfirm("Signaler que le prestataire n'est pas venu aujourd'hui ? Cette journée vous sera remboursée, frais de service compris. Le prestataire en est prévenu.")) return;
              try {
                const { data: sd } = await supabase.auth.getSession();
                const r = await fetch("/api/missions", {
                  method: "POST",
                  headers: { "Content-Type": "application/json", "Authorization": `Bearer ${sd?.session?.access_token || ""}` },
                  body: JSON.stringify({ action: "declarer_absence", mission_id: selected.id, jour: aujourdHui }),
                });
                const j = await r.json().catch(() => ({}));
                if (!r.ok) { showToast(j.error || "La journée n'a pas pu être signalée.", "error"); return; }
                showToast(`Journée signalée : ${formatMontant(j.rembourse)} vous seront remboursés.`, "success");
                setSelected(s => s ? { ...s, jours_absents: [...(Array.isArray(s.jours_absents) ? s.jours_absents : []), { jour: aujourdHui, par: "client" }] } : s);
              } catch (e) {
                console.error("[absence] signalement impossible :", e?.message);
                showToast("Envoi impossible — vérifiez votre connexion.", "error");
              }
            };
            return (
              <div style={{ background:"rgba(240,180,41,0.07)", border:"1px solid rgba(240,180,41,0.35)", borderRadius:14, padding:"14px 16px", marginTop:16, marginBottom:16 }}>
                <div style={{ fontWeight:800, color:C.accentGold, fontSize:13.5, marginBottom:6 }}>📅 Journées de la prestation</div>
                {absents.length > 0 && (
                  <div style={{ color:C.textSub, fontSize:12.5, lineHeight:1.55, marginBottom: peutSignaler ? 10 : 0 }}>
                    Journées non assurées, remboursées : {absents.map(e => jourCourt(e.jour)).join(", ")}.
                  </div>
                )}
                {peutSignaler && (
                  <>
                    <div style={{ color:C.textSub, fontSize:12.5, lineHeight:1.55, marginBottom:10 }}>
                      Votre prestataire n&apos;est pas venu aujourd&apos;hui ? Signalez-le : cette journée vous est remboursée, frais de service compris, et les autres journées sont maintenues.
                    </div>
                    <button onClick={signaler}
                      style={{ width:"100%", padding:"11px", borderRadius:10, border:"1px solid rgba(240,180,41,0.5)", background:"rgba(240,180,41,0.1)", color:C.accentGold, fontWeight:700, fontSize:13, cursor:"pointer", fontFamily:"inherit" }}>
                      Le prestataire n&apos;est pas venu aujourd&apos;hui
                    </button>
                  </>
                )}
              </div>
            );
          })()}
          {/* ── « Est-ce bien la personne que j'ai réservée ? » ──────────────
              Posée au moment où quelqu'un se présente, et à ce moment-là
              seulement. Jusqu'ici le client n'avait aucun moyen de le vérifier
              ni de dire non : ses seuls recours étaient l'annulation ordinaire,
              frais de service retenus alors qu'il n'y est pour rien, ou le
              litige — dont le bouton n'apparaît qu'APRÈS la prestation, donc
              une fois la personne entrée chez lui. */}
          {selected.status === "assigned" && selected.arrived_at && !selected.identite_statut && (
            <div style={{ background:"linear-gradient(135deg,rgba(124,111,224,0.12),rgba(124,111,224,0.04))", border:`1.5px solid ${C.violet}66`, borderRadius:16, padding:"16px", marginBottom:16 }}>
              <div style={{ fontWeight:800, color:C.violet, fontSize:14, marginBottom:4 }}>👤 Est-ce bien la bonne personne ?</div>
              <div style={{ color:C.textSub, fontSize:12.5, marginBottom:14, lineHeight:1.55 }}>
                Avant de la laisser commencer, vérifiez que la personne devant vous est bien celle que vous avez réservée.
              </div>
              {/* Constat du serveur au pointage (api/_localisation.js) : une
                  information, pas un verdict — un GPS d'immeuble peut se
                  tromper. Il n'existe pas sur les pointages antérieurs au
                  29/09/2026. */}
              {selected.arrivee_localisation && (
                <div style={{ color: selected.arrivee_localisation === "sur_place" ? "#10D98F" : C.accentGold, fontSize:12, fontWeight:700, marginTop:-8, marginBottom:14 }}>
                  📍 {libelleConstat(selected.arrivee_localisation, selected.arrivee_distance_m)}
                </div>
              )}

              <div style={{ display:"flex", alignItems:"center", gap:14, background:"rgba(255,255,255,0.05)", borderRadius:12, padding:"12px 14px", marginBottom:14 }}>
                <div style={{ width:64, height:64, borderRadius:"50%", background:`linear-gradient(135deg,${C.violet},#A29BFE)`, display:"flex", alignItems:"center", justifyContent:"center", fontSize:22, fontWeight:800, color:"#fff", flexShrink:0, overflow:"hidden" }}>
                  {prestaDetails?.photo_url
                    ? <img src={prestaDetails.photo_url} alt={`Photo de ${prestaName || "votre prestataire"}`} style={{ width:"100%", height:"100%", objectFit:"cover" }} />
                    : (prestaDetails?.initials || "P")}
                </div>
                <div style={{ flex:1, minWidth:0 }}>
                  <div style={{ fontWeight:800, color:C.text, fontSize:16 }}>{prestaName || "Prestataire"}</div>
                  <div style={{ color:C.textSub, fontSize:12, marginTop:2 }}>{selected.metier || sector?.label}</div>
                  {/* Seule la photo validée par ALANE est servie, par la
                      prestation comme par le catalogue (30/09/2026) : il n'y a
                      plus de photo « déclarative » à signaler. Le repli sur
                      les initiales, lui, reste dit. */}
                  {!prestaDetails?.photo_url ? (
                    <div style={{ color:"#F0B429", fontSize:11, marginTop:4, lineHeight:1.4 }}>
                      Aucune photo disponible — vérifiez son identité en lui demandant son nom.
                    </div>
                  ) : (
                    <div style={{ color:"#10D98F", fontSize:11, marginTop:4, fontWeight:700 }}>
                      ✓ Photo vérifiée par ALANE
                    </div>
                  )}
                </div>
              </div>

              <div style={{ display:"flex", gap:10 }}>
                <button
                  disabled={identiteEnCours}
                  onClick={() => repondreIdentite(true)}
                  style={{ flex:1, padding:"12px", borderRadius:10, border:"none", background:"#10D98F", color:"#fff", fontWeight:700, fontSize:13, cursor:"pointer", fontFamily:"inherit", opacity: identiteEnCours ? 0.6 : 1 }}>
                  {identiteEnCours ? "…" : "✅ C'est bien elle"}
                </button>
                <button
                  disabled={identiteEnCours}
                  onClick={() => setConfirmRefusIdentite(true)}
                  style={{ flex:1, padding:"12px", borderRadius:10, border:"1px solid rgba(242,94,94,0.45)", background:"rgba(242,94,94,0.12)", color:"#F25E5E", fontWeight:700, fontSize:13, cursor:"pointer", fontFamily:"inherit", opacity: identiteEnCours ? 0.6 : 1 }}>
                  ⛔ Ce n'est pas elle
                </button>
              </div>
            </div>
          )}

          {selected.identite_statut === "confirmee" && (
            <div style={{ background:"rgba(16,217,143,0.06)", border:"1px solid rgba(16,217,143,0.2)", borderRadius:12, padding:"10px 14px", marginBottom:12, fontSize:12, color:C.textSub }}>
              ✅ Vous avez confirmé qu'il s'agissait bien de {prestaName || "votre prestataire"}
            </div>
          )}

          {/* Confirmation avant de refuser : la prestation s'arrête et le
              prestataire est suspendu. Ce n'est pas un geste à faire par
              inadvertance sur un écran de téléphone. */}
          {confirmRefusIdentite && (
            <div style={{ position:"fixed", overflowY:"auto", inset:0, background:"rgba(0,0,0,0.75)", zIndex:9000, display:"flex", alignItems:"safe flex-end", justifyContent:"safe center" }}>
              <div style={{ background:"#0D1B3E", borderRadius:"20px 20px 0 0", padding:"28px 22px 36px", width:"100%", maxWidth:480 }}>
                <div style={{ fontSize:28, textAlign:"center", marginBottom:10 }}>⛔</div>
                <div style={{ fontWeight:800, color:"#F25E5E", fontSize:17, textAlign:"center", marginBottom:10 }}>
                  Ce n'est pas la personne réservée ?
                </div>
                <div style={{ color:"rgba(255,255,255,0.65)", fontSize:13, textAlign:"center", lineHeight:1.65, marginBottom:18 }}>
                  Vous n'avez pas à la laisser entrer.
                  <br/><br/>
                  La prestation est <strong style={{ color:"#fff" }}>annulée immédiatement</strong> et vous êtes
                  <strong style={{ color:"#10D98F" }}> intégralement remboursé, frais de service compris</strong>.
                  <br/><br/>
                  Le prestataire est prévenu et son accès aux prestations est suspendu le temps que nous
                  vérifiions. Nous entendons les deux parties avant de trancher.
                </div>
                <div style={{ display:"flex", gap:10 }}>
                  <button onClick={()=>setConfirmRefusIdentite(false)} disabled={identiteEnCours}
                    style={{ flex:1, padding:"12px", borderRadius:10, border:"1px solid rgba(255,255,255,0.15)", background:"transparent", color:"rgba(255,255,255,0.6)", fontWeight:700, fontSize:13, cursor:"pointer", fontFamily:"inherit" }}>
                    Annuler
                  </button>
                  <button onClick={()=>repondreIdentite(false)} disabled={identiteEnCours}
                    style={{ flex:1, padding:"12px", borderRadius:10, border:"none", background:"#F25E5E", color:"#fff", fontWeight:700, fontSize:13, cursor:"pointer", fontFamily:"inherit" }}>
                    {identiteEnCours ? "Signalement…" : "Confirmer le refus"}
                  </button>
                </div>
              </div>
            </div>
          )}

          {selected.delay_status === "pending" && (
            <div style={{ background:"linear-gradient(135deg,rgba(240,180,41,0.1),rgba(240,180,41,0.05))", border:"1.5px solid rgba(240,180,41,0.4)", borderRadius:16, padding:"16px", marginBottom:16 }}>
              <div style={{ fontWeight:800, color:"#F0B429", fontSize:14, marginBottom:6 }}>⏱ Durée de la prestation</div>
              <div style={{ color:C.textSub, fontSize:13, marginBottom:14, lineHeight:1.5 }}>
                Le démarrage a été décalé de {selected.arrival_delay_minutes} min.
                Vous pouvez prolonger d'autant pour conserver la durée prévue, ou vous en tenir
                à l'heure de fin convenue — seules les heures réellement effectuées seront alors facturées.
              </div>
              <div style={{ display:"flex", gap:10 }}>
                <button
                  onClick={async () => {
                    const { data: sd } = await supabase.auth.getSession();
                    const tok = sd?.session?.access_token;
                    const r = await fetch("/api/missions", { method:"POST", headers:{"Content-Type":"application/json","Authorization":`Bearer ${tok}`}, body: JSON.stringify({ action:"respond_delay", mission_id: selected.id, response:"approved" }) });
                    const j = await r.json();
                    if (j.ok) setMissions(ms => ms.map(m => m.id === selected.id ? { ...m, delay_status:"approved", actual_hours: j.actual_hours } : m));
                    if (j.ok) setSelected(s => s ? { ...s, delay_status:"approved", actual_hours: j.actual_hours } : s);
                  }}
                  style={{ flex:1, padding:"11px", borderRadius:10, border:"none", background:"#10D98F", color:"#fff", fontWeight:700, fontSize:13, cursor:"pointer", fontFamily:"inherit" }}>
                  ✅ Prolonger d'autant
                </button>
                <button
                  onClick={async () => {
                    const { data: sd } = await supabase.auth.getSession();
                    const tok = sd?.session?.access_token;
                    const r = await fetch("/api/missions", { method:"POST", headers:{"Content-Type":"application/json","Authorization":`Bearer ${tok}`}, body: JSON.stringify({ action:"respond_delay", mission_id: selected.id, response:"rejected" }) });
                    const j = await r.json();
                    if (j.ok) setMissions(ms => ms.map(m => m.id === selected.id ? { ...m, delay_status:"rejected", actual_hours: j.actual_hours } : m));
                    if (j.ok) setSelected(s => s ? { ...s, delay_status:"rejected", actual_hours: j.actual_hours } : s);
                  }}
                  style={{ flex:1, padding:"11px", borderRadius:10, border:`1px solid rgba(242,94,94,0.4)`, background:"rgba(242,94,94,0.1)", color:"#F25E5E", fontWeight:700, fontSize:13, cursor:"pointer", fontFamily:"inherit" }}>
                  ⏱ Fin à l'heure convenue
                </button>
              </div>
            </div>
          )}
          {selected.delay_status === "approved" && selected.arrival_delay_minutes > 0 && (
            <div style={{ background:"rgba(16,217,143,0.06)", border:"1px solid rgba(16,217,143,0.2)", borderRadius:12, padding:"10px 14px", marginBottom:12, fontSize:12, color:C.textSub }}>
              ✅ Prestation prolongée de {selected.arrival_delay_minutes} min — durée prévue conservée
            </div>
          )}
          {selected.delay_status === "rejected" && selected.arrival_delay_minutes > 0 && (
            <div style={{ background:"rgba(242,94,94,0.06)", border:"1px solid rgba(242,94,94,0.2)", borderRadius:12, padding:"10px 14px", marginBottom:12, fontSize:12, color:C.textSub }}>
              {/* `actual_hours` n'est posé que sur une prestation d'un jour : sur
                  plusieurs jours, le retard ne retire du temps qu'à une journée. */}
              ⏱ Fin à l'heure convenue — {(() => {
                const minutes = Math.round((Number(selected.hours) || 0) * 60 - selected.arrival_delay_minutes);
                const h = Math.floor(minutes / 60), mn = minutes % 60;
                return mn ? `${h} h ${String(mn).padStart(2, "0")}` : `${h} h`;
              })()} facturées{selected.date_fin && String(selected.date_fin).slice(0, 10) > String(selected.date_debut || "").slice(0, 10) ? " pour cette journée" : ""}, soit le temps réalisé
            </div>
          )}
          {selected.status === "assigned" && (() => {
            const haversine = (lat1, lon1, lat2, lon2) => {
              const R = 6371, dLat = (lat2-lat1)*Math.PI/180, dLon = (lon2-lon1)*Math.PI/180;
              const a = Math.sin(dLat/2)**2 + Math.cos(lat1*Math.PI/180)*Math.cos(lat2*Math.PI/180)*Math.sin(dLon/2)**2;
              return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1-a));
            };
            // Distance depuis le LIEU de la prestation, pas depuis le client.
            const dist = (prestaPosition && missionCoords) ? haversine(missionCoords.lat, missionCoords.lng, prestaPosition.lat, prestaPosition.lng) : null;
            // Une position de plus de 15 min n'est plus « en direct » : elle
            // s'affichait indéfiniment, même partage arrêté depuis longtemps.
            const ageMin = prestaPosition?.updated_at
              ? Math.floor((Date.now() - new Date(prestaPosition.updated_at).getTime()) / 60000)
              : null;
            const positionFraiche = ageMin != null && ageMin <= 15;
            return (prestaPosition && positionFraiche) ? (
              <div style={{ background:"linear-gradient(135deg,rgba(16,217,143,0.08),rgba(16,217,143,0.04))", border:"1.5px solid rgba(16,217,143,0.35)", borderRadius:16, padding:"14px 16px", marginBottom:16 }}>
                <div style={{ display:"flex", alignItems:"center", gap:8, marginBottom:10 }}>
                  <div style={{ width:8, height:8, borderRadius:"50%", background:"#10D98F", boxShadow:"0 0 8px #10D98F", animation:"pulse 1.5s ease-in-out infinite", flexShrink:0 }} />
                  <span style={{ color:"#10D98F", fontWeight:700, fontSize:13 }}>Localisation en direct</span>
                  {prestaPosition.updated_at && (() => {
                    const ago = Math.floor((Date.now() - new Date(prestaPosition.updated_at).getTime()) / 60000);
                    return <span style={{ color:"rgba(255,255,255,0.6)", fontSize:11 }}>· il y a {ago < 1 ? "< 1 min" : `${ago} min`}</span>;
                  })()}
                </div>
                {dist != null && (
                  <div style={{ color:"rgba(255,255,255,0.7)", fontSize:12, marginBottom:10 }}>
                    🏃 À environ <strong style={{ color:"#fff" }}>{dist < 1 ? `${Math.round(dist*1000)} m` : `${dist.toFixed(1).replace(".", ",")} km`}</strong> du lieu de prestation
                  </div>
                )}
                <a href={`https://www.google.com/maps?q=${prestaPosition.lat},${prestaPosition.lng}`} target="_blank" rel="noopener noreferrer"
                  style={{ display:"block", padding:"9px", borderRadius:10, background:"rgba(16,217,143,0.15)", border:"1px solid rgba(16,217,143,0.3)", color:"#10D98F", fontWeight:700, fontSize:12, textDecoration:"none", textAlign:"center" }}>
                  🗺 Voir sur Google Maps
                </a>
              </div>
            ) : (
              <div style={{ background:"rgba(255,255,255,0.03)", border:"1px solid rgba(255,255,255,0.08)", borderRadius:16, padding:"12px 16px", marginBottom:16, display:"flex", alignItems:"center", gap:10 }}>
                <span style={{ fontSize:16 }}>📍</span>
                <span style={{ color:"rgba(255,255,255,0.6)", fontSize:12 }}>Le prestataire n'a pas encore activé le partage de position</span>
              </div>
            );
          })()}
          {(selected.status === "open" || selected.status === "needs_replacement") && (<>
          <p style={{ color:C.text, fontWeight:700, fontSize:14, marginBottom:12 }}>
            {candidatures.length === 0 ? "Aucune proposition reçue" : `${candidatures.length} proposition${candidatures.length > 1 ? "s" : ""} reçue${candidatures.length > 1 ? "s" : ""}`}
          </p>
          {candidatures.map(c => (
            <div key={c.id} style={{ background:"#0D1B3E", borderRadius:14, padding:"14px", marginBottom:10, border:`1px solid ${c.status==="accepted"?C.success:c.status==="rejected"?"rgba(242,94,94,0.3)":C.border}` }}>
              <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center", marginBottom:c.message?8:0 }}>
                <div>
                  <div style={{ fontWeight:700, color:C.text, fontSize:14 }}>{c.prenom} {c.nom}</div>
                  {c.rating > 0 && (
                    <div style={{ display:"flex", alignItems:"center", gap:4, marginTop:2 }}>
                      <Stars rating={c.rating} size={10}/>
                      <span style={{ color:C.textMuted, fontSize:11 }}>{c.rating.toFixed(1)} ({c.reviews} avis)</span>
                    </div>
                  )}
                  <div style={{ color:C.textMuted, fontSize:11, marginTop:c.rating>0?2:0 }}>{new Date(c.created_at).toLocaleDateString("fr-FR")}</div>
                </div>
                {c.status === "accepted" && <span style={{ color:C.success, fontWeight:700, fontSize:12 }}>✅ Accepté</span>}
                {c.status === "rejected" && <span style={{ color:"#F25E5E", fontWeight:700, fontSize:12 }}>❌ Refusé</span>}
              </div>
              {c.message && <p style={{ color:C.textSub, fontSize:13, margin:"0 0 10px", fontStyle:"italic" }}>"{c.message}"</p>}
              {c.status === "pending" && selected.status === "open" && (
                <div style={{ display:"flex", gap:8, marginTop:8 }}>
                  <button onClick={()=>handleReject(c)} disabled={!!actioning} style={{ flex:1, padding:"9px", borderRadius:10, border:"1px solid rgba(242,94,94,0.3)", background:"transparent", color:"#F25E5E", fontWeight:700, fontSize:12, cursor:"pointer", fontFamily:"inherit" }}>
                    {actioning===c.id?"…":"❌ Refuser"}
                  </button>
                  <button onClick={()=>handleAccept(c)} disabled={!!actioning} style={{ flex:2, padding:"9px", borderRadius:10, border:"none", background:C.success, color:"#fff", fontWeight:700, fontSize:12, cursor:"pointer", fontFamily:"inherit" }}>
                    {actioning===c.id?"…":"✅ Accepter"}
                  </button>
                </div>
              )}
            </div>
          ))}
          {candidatures.length === 0 && (
            <div style={{ background:"rgba(255,255,255,0.04)", border:`1px solid ${C.border}`, borderRadius:16, padding:"28px", textAlign:"center" }}>
              <div style={{ fontSize:32, marginBottom:8 }}>📭</div>
              <div style={{ color:C.textSub, fontSize:13 }}>En attente de propositions…</div>
            </div>
          )}
          {selected.status === "open" && candidatures.length > 0 && candidatures.every(c => c.status === "rejected") && (
            <div style={{ marginTop:16, background:"rgba(124,111,224,0.07)", border:"1px solid rgba(124,111,224,0.25)", borderRadius:14, padding:"16px", textAlign:"center" }}>
              <div style={{ fontSize:24, marginBottom:6 }}>🔍</div>
              <div style={{ fontWeight:700, color:C.text, fontSize:13, marginBottom:4 }}>Aucun prestataire disponible pour l'instant</div>
              <div style={{ color:C.textSub, fontSize:12, marginBottom:12, lineHeight:1.5 }}>
                Toutes les propositions ont été refusées. Votre prestation reste active — vous pouvez aussi chercher un prestataire directement.
              </div>
              <button onClick={() => onNavigate("search_filters")} style={{ padding:"10px 20px", borderRadius:10, border:"none", background:`linear-gradient(135deg,${C.violet},${C.indigo})`, color:"#fff", fontWeight:700, fontSize:13, cursor:"pointer", fontFamily:"inherit" }}>
                Trouver un prestataire →
              </button>
            </div>
          )}
          {selected.status === "needs_replacement" && (
            <div style={{ marginTop:20, background:"rgba(245,158,11,0.08)", border:"1px solid rgba(245,158,11,0.35)", borderRadius:14, padding:"16px" }}>
              <div style={{ fontWeight:700, color:"#F59E0B", fontSize:14, marginBottom:6 }}>🔄 Prestation en cours de réassignation</div>
              <div style={{ color:C.textSub, fontSize:13, lineHeight:1.6 }}>
                Le prestataire initialement prévu n'est plus disponible. <strong style={{ color:C.text }}>Votre paiement est conservé : vous n'avez rien à repayer.</strong> Si aucun prestataire ne reprend la prestation avant son début, elle est annulée et vous êtes intégralement remboursé, frais de service compris.
              </div>
            </div>
          )}
          </>)}
          {selected.status === "assigned" && !completedResult && selected.arrived_at && !selected.started_at && (() => {
            // Prestataire arrivé mais pas encore démarré — afficher le statut + countdown auto-démarrage
            const arrivedMs = new Date(selected.arrived_at).getTime();
            const autoStartMs = arrivedMs + 10 * 60 * 1000; // +10 min
            const secsUntilAuto = Math.max(0, Math.floor((autoStartMs - Date.now()) / 1000));
            const autoMin = Math.floor(secsUntilAuto / 60);
            const autoSec = secsUntilAuto % 60;
            return (
              <div style={{ marginTop:16, background:"rgba(16,217,143,0.08)", border:"1px solid rgba(16,217,143,0.3)", borderRadius:14, padding:"14px 16px" }}>
                <div style={{ display:"flex", alignItems:"center", justifyContent:"space-between", marginBottom:secsUntilAuto > 0 ? 8 : 0 }}>
                  <div>
                    <div style={{ color:C.success, fontWeight:700, fontSize:13 }}>📍 Prestataire sur place</div>
                    <div style={{ color:C.textSub, fontSize:12, marginTop:2 }}>Arrivé(e) à {new Date(selected.arrived_at).toLocaleTimeString("fr-FR",{hour:"2-digit",minute:"2-digit"})}</div>
                  </div>
                  <div style={{ background:"rgba(16,217,143,0.15)", border:"1px solid rgba(16,217,143,0.25)", borderRadius:20, padding:"4px 10px" }}>
                    <span style={{ color:C.success, fontWeight:700, fontSize:11 }}>En attente</span>
                  </div>
                </div>
                {secsUntilAuto > 0 && (
                  <div style={{ color:C.textMuted, fontSize:11, lineHeight:1.4 }}>
                    ⏱ Démarrage automatique dans {autoMin > 0 ? `${autoMin}min ${String(autoSec).padStart(2,"0")}s` : `${autoSec}s`} si le prestataire ne démarre pas manuellement.
                  </div>
                )}
              </div>
            );
          })()}
          {selected.status === "assigned" && !completedResult && selected.started_at && (() => {
            // La fin s'ancrait sur l'heure de démarrage réelle : un prestataire
            // démarrant à 20h37 pour une prestation de 20h à 21h décalait la fin à
            // 21h37, sans que le client ait accepté quoi que ce soit. La fin reste
            // celle qui était prévue, sauf si le client a accepté le décalage.
            const dureeMs = (selected.actual_hours ?? selected.hours ?? 1) * 3600 * 1000;
            const debutMs = new Date(selected.started_at).getTime();
            const finPrevueMs = finPrestationMs(selected);
            const decalageAccepte = selected.delay_status === "approved";
            const finMs = (!decalageAccepte && finPrevueMs && finPrevueMs > debutMs)
              ? Math.min(finPrevueMs, debutMs + dureeMs)
              : debutMs + dureeMs;
            const maxMs = Math.max(0, finMs - debutMs);
            const elapsed = Math.min(Date.now() - debutMs, maxMs);
            const done = elapsed >= maxMs;
            const s = Math.floor(elapsed / 1000);
            const h = Math.floor(s / 3600); const min = Math.floor((s % 3600) / 60); const sec = s % 60;
            const timerStr = h > 0 ? `${h}h ${String(min).padStart(2,"0")}min` : `${String(min).padStart(2,"0")}:${String(sec).padStart(2,"0")}`;
            const color = done ? C.accentGold : C.success;
            return (
              <div style={{ marginTop:16, background:`${color}12`, border:`1px solid ${color}40`, borderRadius:14, padding:"14px 16px", display:"flex", alignItems:"center", justifyContent:"space-between" }}>
                <div>
                  <div style={{ color, fontWeight:700, fontSize:13 }}>{done ? "✓ Prestation terminée" : "🚀 Prestation en cours"}</div>
                  <div style={{ color:C.textSub, fontSize:12, marginTop:2 }}>
                    Démarré(e) à {new Date(selected.started_at).toLocaleTimeString("fr-FR",{hour:"2-digit",minute:"2-digit"})}
                    {finMs ? ` · fin ${new Date(finMs).toLocaleTimeString("fr-FR",{hour:"2-digit",minute:"2-digit"})}` : ""}
                  </div>
                </div>
                <div style={{ textAlign:"right" }}>
                  <div style={{ color, fontWeight:800, fontSize:20, fontVariantNumeric:"tabular-nums" }}>{timerStr}</div>
                  <div style={{ color:C.textMuted, fontSize:10 }}>{done ? "durée totale" : "en cours"}</div>
                </div>
              </div>
            );
          })()}
          {/* Sur plusieurs jours (06/10/2026) : heures supplémentaires pour la
              journée en cours, ou modification de la commande pour les
              journées pas encore commencées — le calcul du serveur
              (`porteeDemande`). Une prolongation acceptée reste à régler
              même hors de la fenêtre : rien ne l'applique avant le paiement. */}
          {(() => {
            if (selected.status !== "assigned" || completedResult) return null;
            const multiJours = surPlusieursJours(selected);
            const suppOuverte = !!(selected.started_at || selected.arrived_at) && (multiJours
              ? porteeDemande(selected, "jour").ok
              : fenetreHeuresSupp(finPremierJourMs(selected)).ouverte);
            const commandeOuverte = multiJours && porteeDemande(selected, "commande").ok;
            const enAttente = ["pending", "accepte_presta"].includes(selected.extra_hours_status);
            return (suppOuverte || commandeOuverte || enAttente);
          })() && (
            <div style={{ marginTop:12 }}>
              {selected.extra_hours_status === "pending" ? (
                <div style={{ background:"rgba(240,180,41,0.08)", border:"1px solid rgba(240,180,41,0.35)", borderRadius:12, padding:"12px 14px", fontSize:13, color:C.accentGold }}>
                  ⏳ {selected.extra_hours_portee === "commande" ? "Modification de la commande" : "Demande de prestation supplémentaire"} en attente de confirmation du prestataire
                </div>
              ) : selected.extra_hours_status === "accepte_presta" ? (() => {
                // Le prestataire a accepté et chiffré. RIEN n'est appliqué tant
                // que ce montant n'est pas réglé : ni la durée, ni le montant de
                // la prestation. C'est ce paiement qui déclenche la prolongation.
                if (suppPayees.has(cleSupp(selected))) return (
                  <div style={{ background:"rgba(16,185,129,0.08)", border:"1px solid rgba(16,185,129,0.35)", borderRadius:12, padding:"14px", fontSize:13, color:C.text, lineHeight:1.6 }}>
                    {suppPayees.get(cleSupp(selected)) === "auto"
                      ? "✅ Paiement de la prolongation reçu. Elle sera appliquée automatiquement dès que possible, sans nouveau paiement de votre part."
                      : "✅ Paiement de la prolongation reçu. Notre équipe finalise la prolongation : inutile de payer à nouveau. Une question ? direction@alane.fr"}
                  </div>
                );
                const nbJ = Number(selected.extra_hours_jours) || 1;
                const d = prixHeuresSupp(selected.extra_hours_requested, selected.extra_hours_tarif, nbJ);
                return (
                  <div style={{ background:"rgba(240,180,41,0.08)", border:"1px solid rgba(240,180,41,0.35)", borderRadius:12, padding:"14px" }}>
                    <div style={{ color:C.accentGold, fontWeight:800, fontSize:13, marginBottom:6 }}>
                      💶 Prolongation à régler
                    </div>
                    <div style={{ color:C.textSub, fontSize:12, lineHeight:1.7 }}>
                      Le prestataire accepte la prestation supplémentaire de <strong style={{ color:C.text }}>{selected.extra_hours_requested} h</strong>
                      à <strong style={{ color:C.text }}>{Number(selected.extra_hours_tarif || 0).toFixed(2).replace(".", ",")} €/h</strong>
                      {nbJ > 1 ? <> sur chacune des <strong style={{ color:C.text }}>{nbJ} journées</strong> à venir</> : null}.
                      <br />Prestation {d.partPrestataire.toFixed(2).replace(".", ",")} € · frais de service {d.fraisService.toFixed(2).replace(".", ",")} €
                      <br /><strong style={{ color:C.text, fontSize:14 }}>Total {d.total.toFixed(2).replace(".", ",")} €</strong>
                    </div>
                    <button onClick={() => setPaiementSupp(selected)}
                      style={{ width:"100%", marginTop:12, padding:"12px", borderRadius:12, border:"none", background:"linear-gradient(135deg,#F0B429,#E09B10)", color:"#fff", fontWeight:800, fontSize:14, cursor:"pointer", fontFamily:"inherit" }}>
                      Régler {d.total.toFixed(2).replace(".", ",")} €
                    </button>
                    <div style={{ color:C.textMuted, fontSize:11, marginTop:8, textAlign:"center", lineHeight:1.5 }}>
                      La durée n'est prolongée qu'après le règlement. Vous restez libre de refuser.
                    </div>
                  </div>
                );
              })() : (() => {
                const multiJours = surPlusieursJours(selected);
                const suppOuverte = !!(selected.started_at || selected.arrived_at) && (multiJours
                  ? porteeDemande(selected, "jour").ok
                  : fenetreHeuresSupp(finPremierJourMs(selected)).ouverte);
                const commandeOuverte = multiJours && porteeDemande(selected, "commande").ok;
                const ouvrir = (portee) => { setExtraHoursPortee(portee); setExtraHoursValue(1); setExtraHoursModal(true); };
                return (
                  <>
                    {selected.extra_hours_status === "accepted" && (
                      <div style={{ background:"rgba(16,217,143,0.08)", border:"1px solid rgba(16,217,143,0.25)", borderRadius:12, padding:"12px 14px", fontSize:13, color:C.success, marginBottom:8 }}>
                        ✅ {selected.extra_hours_portee === "commande" ? "Commande modifiée" : "Prestation supplémentaire acceptée"}
                      </div>
                    )}
                    {(selected.extra_hours_status !== "accepted" || multiJours) && (
                      <div style={{ display:"flex", flexDirection:"column", gap:8 }}>
                        {suppOuverte && (
                          <button onClick={() => ouvrir("jour")} style={{ width:"100%", padding:"12px", borderRadius:12, border:`1px solid rgba(240,180,41,0.4)`, background:"rgba(240,180,41,0.08)", color:C.accentGold, fontWeight:700, fontSize:14, cursor:"pointer", fontFamily:"inherit", display:"flex", alignItems:"center", justifyContent:"center", gap:8 }}>
                            ⏱ {multiJours ? "Prestation supplémentaire aujourd'hui" : "Demander une prestation supplémentaire"}
                          </button>
                        )}
                        {commandeOuverte && (
                          <button onClick={() => ouvrir("commande")} style={{ width:"100%", padding:"12px", borderRadius:12, border:"1px solid rgba(124,111,224,0.35)", background:"rgba(124,111,224,0.08)", color:C.violet, fontWeight:700, fontSize:14, cursor:"pointer", fontFamily:"inherit", display:"flex", alignItems:"center", justifyContent:"center", gap:8 }}>
                            ✏️ Modifier la commande (journées à venir)
                          </button>
                        )}
                      </div>
                    )}
                  </>
                );
              })()}
            </div>
          )}
          {selected.status === "assigned" && !completedResult && (
            selected.validation_prestataire ? (
              <div style={{ marginTop:20, background:`${C.accentGold}12`, border:`1px solid ${C.accentGold}40`, borderRadius:14, padding:"16px" }}>
                <div style={{ fontWeight:700, color:C.text, fontSize:14, marginBottom:4 }}>Prestation terminée ?</div>
                <div style={{ color:C.textSub, fontSize:12, marginBottom:12, lineHeight:1.5 }}>
                  Le prestataire a confirmé la fin de prestation. En validant, vous confirmez que la prestation s'est bien déroulée. Votre cashback sera crédité : vous pourrez l'utiliser au paiement d'une prochaine réservation, ou le laisser s'accumuler.
                </div>
                {!selected.started_at && (
                  <div style={{ color:C.textSub, fontSize:12, marginBottom:12, lineHeight:1.5 }}>
                    {selected.arrived_at
                      ? "⚠️ Il a signalé son arrivée, mais n'a jamais démarré la prestation. Si elle n'a pas eu lieu, dites-le : notre équipe examine la situation, et le paiement reste bloqué d'ici là."
                      : "⚠️ Il n'a pourtant jamais signalé son arrivée. Si personne n'est venu, dites-le : notre équipe examine la situation, et le paiement reste bloqué d'ici là."}
                  </div>
                )}
                <button onClick={handleComplete} disabled={completing} style={{ width:"100%", padding:"13px", borderRadius:10, border:"none", background:C.accentGold, color:"#fff", fontWeight:700, fontSize:14, cursor:"pointer", fontFamily:"inherit" }}>
                  {completing ? "Validation…" : "✅ Valider la prestation"}
                </button>
                {!selected.started_at && (
                  <button onClick={signalerAbsence} style={{ width:"100%", marginTop:8, padding:"11px", borderRadius:10, border:"1px solid rgba(242,94,94,0.3)", background:"rgba(242,94,94,0.08)", color:"#F25E5E", fontWeight:600, fontSize:13, cursor:"pointer", fontFamily:"inherit" }}>
                    Personne n'est venu
                  </button>
                )}
              </div>
            ) : (
              <div style={{ marginTop:20, background:"rgba(124,111,224,0.08)", border:"1px solid rgba(124,111,224,0.3)", borderRadius:14, padding:"16px" }}>
                {/* Le message parlait de « fin de prestation » même pour une
                    prestation prévue le lendemain, ce qui n'a aucun sens tant
                    qu'elle n'a pas commencé. */}
                {(() => {
                  let commencee = !!selected.started_at;
                  if (!commencee && selected.date && selected.heure_debut) {
                    try {
                      const [yy, mm2, dd] = String(selected.date).split("-").map(Number);
                      const [hh, mi] = String(selected.heure_debut).split(":").map(Number);
                      commencee = Date.now() >= new Date(yy, mm2 - 1, dd, hh, mi).getTime();
                    } catch { /* date illisible */ }
                  }
                  // TROIS états, pas deux. « Le prestataire n'a pas encore
                  // confirmé la fin de prestation » s'affichait dès la première
                  // minute, alors que le compteur juste au-dessus indiquait
                  // « 00:03 en cours » : on reprochait à quelqu'un de ne pas
                  // avoir fini un travail qu'il venait de commencer. Tant que
                  // l'heure de fin n'est pas atteinte, il n'y a rien à attendre.
                  const fin = finPrestationMs(selected);
                  const terminee = fin != null && Date.now() >= fin;
                  if (!commencee) return (
                    <>
                      <div style={{ fontWeight:700, color:"#A29BFE", fontSize:14, marginBottom:4 }}>📅 Prestation à venir</div>
                      <div style={{ color:C.textSub, fontSize:13, lineHeight:1.5 }}>
                        Votre prestataire est confirmé. Vous pourrez valider la prestation une fois qu'elle aura eu lieu et qu'il l'aura confirmée de son côté.
                      </div>
                    </>
                  );
                  if (!terminee) return (
                    <>
                      <div style={{ fontWeight:700, color:"#A29BFE", fontSize:14, marginBottom:4 }}>🚀 Prestation en cours</div>
                      <div style={{ color:C.textSub, fontSize:13, lineHeight:1.5 }}>
                        Rien à faire pour l'instant. La validation vous sera proposée une fois l'heure de fin passée et la prestation confirmée par le prestataire.
                      </div>
                    </>
                  );
                  // Jamais pointée : on demande au client (décision d'Alexandre du
                  // 30/09/2026). Sans réponse, elle est validée 24 h après la fin.
                  if (!selected.started_at) return (
                    <>
                      <div style={{ fontWeight:700, color:C.text, fontSize:14, marginBottom:4 }}>La prestation a-t-elle eu lieu ?</div>
                      <div style={{ color:C.textSub, fontSize:13, lineHeight:1.5, marginBottom:12 }}>
                        {arriveeSignaleeATemps(selected)
                          ? "Votre prestataire a signalé son arrivée sur place, mais la prestation n'a pas démarré. Si elle n'a pas eu lieu, signalez-le : notre équipe examine la situation, et le paiement reste bloqué d'ici là."
                          : "Votre prestataire n'a pas signalé son arrivée. Si personne n'est venu, vous êtes intégralement remboursé, frais de service compris."} Sans réponse de votre part, la prestation sera considérée comme réalisée 24 h après l'heure de fin prévue.
                      </div>
                      <button onClick={handleComplete} disabled={completing || absenceEnCours} style={{ width:"100%", padding:"12px", borderRadius:10, border:"none", background:C.accentGold, color:"#fff", fontWeight:700, fontSize:14, cursor:"pointer", fontFamily:"inherit" }}>
                        {completing ? "Validation…" : "Oui, elle a eu lieu"}
                      </button>
                      <button onClick={signalerAbsence} disabled={completing || absenceEnCours} style={{ width:"100%", marginTop:8, padding:"11px", borderRadius:10, border:"1px solid rgba(242,94,94,0.3)", background:"rgba(242,94,94,0.08)", color:"#F25E5E", fontWeight:600, fontSize:13, cursor:"pointer", fontFamily:"inherit" }}>
                        {absenceEnCours ? "Envoi…" : arriveeSignaleeATemps(selected) ? "Non, elle n'a pas eu lieu" : "Non, personne n'est venu"}
                      </button>
                    </>
                  );
                  return (
                    <>
                      <div style={{ fontWeight:700, color:"#A29BFE", fontSize:14, marginBottom:4 }}>⏳ En attente de confirmation</div>
                      <div style={{ color:C.textSub, fontSize:13, lineHeight:1.5 }}>
                        Le prestataire n'a pas encore confirmé la fin de prestation. Vous pourrez valider dès qu'il aura confirmé de son côté. Sans action de votre part, la prestation est validée automatiquement 24 h après l'heure de fin prévue.
                      </div>
                    </>
                  );
                })()}
              </div>
            )
          )}

          {completedResult && (
            <div style={{ marginTop:20 }}>
              <div style={{ background:`${C.success}12`, border:`1px solid ${C.success}40`, borderRadius:14, padding:"20px", textAlign:"center", marginBottom:12 }}>
                <div style={{ fontSize:32, marginBottom:8 }}>🎉</div>
                <div style={{ fontWeight:700, color:C.text, fontSize:15, marginBottom:4 }}>Prestation validée !</div>
                <div style={{ color:C.textSub, fontSize:13, marginBottom:12 }}>
                  Montant : <strong style={{ color:C.text }}>{formatMontant(completedResult.montantTotal)} {mentionTaxe()}</strong>
                </div>
                <div style={{ background:`${C.accentGold}20`, border:`1px solid ${C.accentGold}40`, borderRadius:10, padding:"12px" }}>
                  <div style={{ color:C.accentGold, fontWeight:700, fontSize:16 }}>+{completedResult.cashbackEarned?.toFixed(2).replace(".",",")} € cashback</div>
                  <div style={{ color:C.textMuted, fontSize:11, marginTop:2 }}>à utiliser quand vous le souhaitez</div>
                </div>
              </div>
              {selected.prestataire_id && !ratedMissions.has(selected.id) && (
                <button onClick={()=>onNavigate("rating", { id:selected.prestataire_id, name:prestaName||"Prestataire", avatar:"👷", color:C.violet, jobTitle:selected.metier||"Prestataire", _missionId:selected.id, _fromHistory:true })}
                  style={{ width:"100%", padding:"14px", borderRadius:r, border:"none", background:`linear-gradient(135deg,${C.accentGold},#e67e22)`, color:"#fff", fontWeight:700, fontSize:14, cursor:"pointer", fontFamily:"inherit" }}>
                  ⭐ Noter le prestataire
                </button>
              )}
            </div>
          )}

          {selected.status === "completed" && !completedResult && (
            <div style={{ marginTop:20 }}>
              <div style={{ background:`${C.success}12`, border:`1px solid ${C.success}30`, borderRadius:14, padding:"14px", textAlign:"center", marginBottom:10 }}>
                <div style={{ color:C.success, fontWeight:700, fontSize:14 }}>✅ Prestation terminée et validée</div>
                {selected.montant_total > 0 && <div style={{ color:C.textSub, fontSize:12, marginTop:4 }}>Montant : {Number(selected.montant_total).toFixed(2).replace(".",",")} € {mentionTaxe()}</div>}
              </div>
              {selected.prestataire_id && !ratedMissions.has(selected.id) && (
                <button onClick={()=>onNavigate("rating", { id:selected.prestataire_id, name:prestaName||"Prestataire", avatar:"👷", color:C.violet, jobTitle:selected.metier||"Prestataire", _missionId:selected.id, _fromHistory:true })}
                  style={{ width:"100%", padding:"13px", borderRadius:r, border:"none", background:`linear-gradient(135deg,${C.accentGold},#e67e22)`, color:"#fff", fontWeight:700, fontSize:14, cursor:"pointer", fontFamily:"inherit" }}>
                  ⭐ Noter le prestataire
                </button>
              )}
              {ratedMissions.has(selected.id) && (
                <div style={{ textAlign:"center", color:C.accentGold, fontSize:12, fontWeight:600, padding:"8px 0" }}>✓ Vous avez déjà noté cette prestation</div>
              )}
            </div>
          )}

          {selected.status === "completed" && (
            <div style={{ marginTop:8 }}>
              {contestationOuverte(selected) ? (
                <button onClick={()=>setShowDisputeModal(selected.id)} style={{ width:"100%", padding:"11px", borderRadius:r, border:"1px solid rgba(242,94,94,0.3)", background:"rgba(242,94,94,0.08)", color:"#F25E5E", fontWeight:600, fontSize:12, cursor:"pointer", fontFamily:"inherit" }}>
                  ⚠️ Signaler un problème
                </button>
              ) : (
                <div style={{ color:C.textMuted, fontSize:11, textAlign:"center", lineHeight:1.5, padding:"8px 4px" }}>
                  Le délai de contestation de {HEURES_CONTESTATION} h après la fin de la prestation est écoulé.<br/>
                  Écrivez à direction@alane.fr si la situation le justifie.
                </div>
              )}
            </div>
          )}

          {(selected.status === "completed" || selected.invoice_number) && (
            <div style={{ display:"flex", flexDirection:"column", gap:8, marginTop:12 }}>
              <button
                onClick={() => {
                  // Même correction que côté prestataire : l'onglet doit
                  // s'ouvrir dans le clic, pas après les deux `await`.
                  ouvrirFacture(selected.id, {
                    getSession: async () => (await supabase.auth.getSession()).data?.session?.access_token,
                    apiFetch: (jwt) => fetch("/api/missions", {
                      method: "POST",
                      headers: { "Content-Type": "application/json", "Authorization": `Bearer ${jwt}` },
                      body: JSON.stringify({ action: "generate_invoice_token", mission_id: selected.id }),
                    }).catch(() => null),
                  });
                }}
                style={{ width:"100%", padding:"13px", borderRadius:r, border:`1px solid ${C.violet}55`, background:`${C.violet}15`, color:C.violet, fontWeight:700, fontSize:13, cursor:"pointer", fontFamily:"inherit" }}
              >
                📄 Télécharger la facture
              </button>
              {/* Ce que le client produit en cas de contrôle. L'article
                  L8222-1 du Code du travail n'impose la vigilance qu'à partir
                  de 5 000 € HT ; en dessous, le client n'a rien à vérifier —
                  mais il reste exposé à la solidarité financière de l'article
                  L8222-2. ALANE vérifie de toute façon : encore faut-il que le
                  client puisse le PROUVER, et non l'affirmer. */}
              <button
                onClick={() => ouvrirAttestation(selected.id)}
                disabled={attestationEnCours}
                style={{ width:"100%", padding:"13px", borderRadius:r, border:`1px solid ${C.success}55`, background:`${C.success}15`, color:C.success, fontWeight:700, fontSize:13, cursor: attestationEnCours ? "default" : "pointer", fontFamily:"inherit", opacity: attestationEnCours ? 0.6 : 1 }}
              >
                {attestationEnCours ? "Établissement…" : "🛡️ Attestation de conformité du prestataire"}
              </button>
              {/* « Voir la facture dans l'app » retiré le 18/08/2026.
                  Il ouvrait un SECOND document pour la même prestation : un
                  numéro fabriqué par le navigateur (ALA-…), un montant recalculé
                  sur le seul tarif de base, et aucune possibilité de le
                  télécharger. Deux documents portant deux numéros pour une seule
                  opération, ce qu'interdit l'article 242 nonies A de l'annexe II
                  au CGI. La facture au-dessus est la seule : elle vient du
                  serveur, elle est numérotée dans la séquence, et elle est
                  archivée telle qu'émise. */}
            </div>
          )}

          {/* Une demande payée ne se « clôture » pas : seule l'annulation la
              rembourse (le serveur refuse la clôture, 01/10/2026). */}
          {selected.status === "open" && !selected.stripe_payment_intent && (
            <button onClick={()=>handleClose(selected.id)} style={{ width:"100%", marginTop:16, padding:"11px", borderRadius:10, border:"1px solid rgba(255,255,255,0.15)", background:"transparent", color:C.textSub, fontWeight:600, fontSize:13, cursor:"pointer", fontFamily:"inherit" }}>
              Clôturer la prestation
            </button>
          )}

          {(() => {
            // Sur une prestation récurrente, `date` est la PREMIÈRE date, et
            // `hours` le nombre d'heures PAR JOUR. La fenêtre calculée sur ces
            // deux valeurs se refermait au soir du premier jour : le bouton
            // « Interrompre » disparaissait dès le deuxième, et le client
            // n'avait plus aucun moyen d'arrêter quoi que ce soit.
            const heuresJournee = Number(selected.hours || 1);
            // La date SEULE : `date_debut` et `date_fin` sont des horodatages
            // (« 2026-09-30T00:00:00+00:00 »), et y recoller « T00:00:00Z » rendait
            // la date illisible — montants affichés « NaN ».
            const jourDeb = String(selected.date_debut || selected.date || "").slice(0, 10) || null;
            const jourFin = String(selected.date_fin   || selected.date || "").slice(0, 10) || null;
            const aujourdHuiFr = new Intl.DateTimeFormat("fr-CA", {
              timeZone: "Europe/Paris", year: "numeric", month: "2-digit", day: "2-digit",
            }).format(new Date());
            const recurrente = !!(jourDeb && jourFin && jourFin > jourDeb);

            const now2 = Date.now();
            const mStart = jourDeb ? new Date(`${jourDeb}T${selected.heure_debut || "00:00"}`) : null;
            const mEnd   = jourFin
              ? new Date(new Date(`${jourFin}T${selected.heure_debut || "00:00"}`).getTime() + heuresJournee * 3600000)
              : null;
            const isStarted = mStart && mStart.getTime() < now2;
            const isEnded   = mEnd   && mEnd.getTime()   < now2;

            // La journée en cours : celle d'aujourd'hui si on est dans la
            // période, et elle seule.
            const dansLaPeriode = jourDeb && jourFin && aujourdHuiFr >= jourDeb && aujourdHuiFr <= jourFin;
            const debutAuj = dansLaPeriode ? new Date(`${aujourdHuiFr}T${selected.heure_debut || "00:00"}`) : null;
            const elapsedH = debutAuj && debutAuj.getTime() < now2 ? (now2 - debutAuj.getTime()) / 3600000 : 0;
            const heuresDuJour = Math.min(Math.ceil(elapsedH), heuresJournee);
            const joursEcoules = recurrente && dansLaPeriode
              ? Math.max(0, Math.round((new Date(`${aujourdHuiFr}T00:00:00Z`) - new Date(`${jourDeb}T00:00:00Z`)) / 86400000))
              : 0;
            const billedH  = joursEcoules * heuresJournee + heuresDuJour;
            const heuresNonFaites = Math.max(0, heuresJournee - heuresDuJour);
            const prorata  = billedH * Number(selected.tarif_horaire || 0);

            return (<>
              {/* Report de date (décision du 23/12/2026, api/_report.js) : une
                  fois, plus de 24 h avant, vers une date dans les 30 jours ;
                  effectif si le prestataire accepte. */}
              {selected.status === "assigned" && !selected.started_at && !selected.arrived_at && (() => {
                const enAttente = selected.report_demande && selected.report_demande.date;
                if (enAttente) return (
                  <div style={{ marginTop:10, padding:"11px 14px", borderRadius:10, background:"rgba(124,111,224,0.08)", border:"1px solid rgba(124,111,224,0.3)", color:C.textSub, fontSize:12, lineHeight:1.5 }}>
                    📅 Report demandé au <strong style={{ color:C.text }}>{libelleReport(selected.report_demande)}</strong> — en attente de la réponse du prestataire. Sans réponse, la prestation reste prévue à sa date.
                  </div>
                );
                const debutMs = mStart ? mStart.getTime() : null;
                if ((Number(selected.reports_faits) || 0) >= 1 || !debutMs || debutMs - now2 < 24 * 3600000) return null;
                return (
                  <button onClick={()=>{ setReportDate(""); setReportHeure(String(selected.heure_debut || "").slice(0, 5)); setShowReport(true); }}
                    style={{ width:"100%", marginTop:10, padding:"11px", borderRadius:10, border:`1px solid ${C.violet}55`, background:"transparent", color:C.violet, fontWeight:700, fontSize:13, cursor:"pointer", fontFamily:"inherit" }}>
                    📅 Reporter la date
                  </button>
                );
              })()}

              {/* Prestation pas encore démarrée : annulation classique */}
              {/* « Remplaçant recherché » aussi : le client n'y pouvait qu'attendre
                  l'heure de début, alors que le serveur accepte l'annulation — et
                  la rembourse en entier depuis la décision D2 (14/10/2026). */}
              {(selected.status === "open" || selected.status === "pending_acceptance" || selected.status === "needs_replacement" ||
                (selected.status === "assigned" && !isStarted && !isEnded)) && (
                <button onClick={()=>setShowCancelConfirm(true)} style={{ width:"100%", marginTop:10, padding:"11px", borderRadius:10, border:"1px solid rgba(242,94,94,0.35)", background:"transparent", color:"#F25E5E", fontWeight:600, fontSize:13, cursor:"pointer", fontFamily:"inherit" }}>
                  ✕ Annuler la prestation
                </button>
              )}

              {/* Prestation en cours : interrompre la journée, au prorata */}
              {selected.status === "assigned" && isStarted && !isEnded && dansLaPeriode && (
                <button onClick={()=>{ setAnnulerReste(false); setArreterSerie(false); setShowStopConfirm(true); }} style={{ width:"100%", marginTop:10, padding:"12px", borderRadius:10, border:"1px solid rgba(242,94,94,0.5)", background:"rgba(242,94,94,0.1)", color:"#F25E5E", fontWeight:700, fontSize:13, cursor:"pointer", fontFamily:"inherit" }}>
                  ⏹ {recurrente ? "Interrompre la journée en cours" : "Interrompre la prestation en cours"}
                </button>
              )}

              {/* Modal annulation classique */}
              {showReport && (() => {
                const j0 = String(selected.date || selected.date_debut || "").slice(0, 10);
                const plus = (j, n) => { const d = new Date(`${j}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
                const demain = plus(new Intl.DateTimeFormat("fr-CA", { timeZone: "Europe/Paris" }).format(new Date()), 1);
                return (
                <div style={{ position:"fixed", overflowY:"auto", inset:0, background:"rgba(0,0,0,0.75)", zIndex:9000, display:"flex", alignItems:"safe flex-end", justifyContent:"safe center" }}>
                  <div style={{ background:"#0D1B3E", borderRadius:"20px 20px 0 0", padding:"28px 22px 36px", width:"100%", maxWidth:480 }}>
                    <div style={{ fontWeight:800, color:C.text, fontSize:17, marginBottom:8 }}>📅 Reporter la date</div>
                    <div style={{ color:C.textSub, fontSize:13, lineHeight:1.6, marginBottom:16 }}>
                      Un seul report est possible, gratuit, jusqu'à {REPORT_MAX_JOURS} jours après la date prévue. Votre prestataire est libre d'accepter ou non ; s'il refuse ou ne répond pas, la prestation reste prévue à sa date.
                    </div>
                    <label style={{ display:"block", color:C.textSub, fontSize:12, marginBottom:6 }}>Nouvelle date</label>
                    <input type="date" value={reportDate} min={demain} max={plus(j0, REPORT_MAX_JOURS)} onChange={e=>setReportDate(e.target.value)}
                      style={{ width:"100%", boxSizing:"border-box", padding:"12px", borderRadius:10, border:`1px solid ${C.border}`, background:"rgba(255,255,255,0.05)", color:C.text, fontSize:16, fontFamily:"inherit", marginBottom:12 }} />
                    <label style={{ display:"block", color:C.textSub, fontSize:12, marginBottom:6 }}>Heure de début</label>
                    <input type="time" value={reportHeure} onChange={e=>setReportHeure(e.target.value)}
                      style={{ width:"100%", boxSizing:"border-box", padding:"12px", borderRadius:10, border:`1px solid ${C.border}`, background:"rgba(255,255,255,0.05)", color:C.text, fontSize:16, fontFamily:"inherit", marginBottom:18 }} />
                    <div style={{ display:"flex", gap:10 }}>
                      <button onClick={()=>setShowReport(false)} style={{ flex:1, padding:"12px", borderRadius:10, border:`1px solid ${C.border}`, background:"transparent", color:C.textSub, fontWeight:700, fontSize:14, cursor:"pointer", fontFamily:"inherit" }}>Retour</button>
                      <button onClick={envoyerReport} disabled={reportEnvoi} style={{ flex:2, padding:"12px", borderRadius:10, border:"none", background:C.violet, color:"#fff", fontWeight:800, fontSize:14, cursor:reportEnvoi?"default":"pointer", fontFamily:"inherit" }}>
                        {reportEnvoi ? "Envoi…" : "Demander le report"}
                      </button>
                    </div>
                  </div>
                </div>
                );
              })()}
              {showCancelConfirm && (
                <div style={{ position:"fixed", overflowY:"auto", inset:0, background:"rgba(0,0,0,0.75)", zIndex:9000, display:"flex", alignItems:"safe flex-end", justifyContent:"safe center" }}>
                  <div style={{ background:"#0D1B3E", borderRadius:"20px 20px 0 0", padding:"28px 22px 36px", width:"100%", maxWidth:480 }}>
                    <div style={{ fontSize:28, textAlign:"center", marginBottom:10 }}>⚠️</div>
                    <div style={{ fontWeight:800, color:"#F25E5E", fontSize:17, textAlign:"center", marginBottom:8 }}>Annuler la prestation ?</div>
                    {selected.stripe_payment_intent ? (
                      (() => {
                        const hoursUntil = mStart ? (mStart.getTime() - Date.now()) / 3600000 : Infinity;
                        // Défaillance du prestataire : le message annonçait une retenue de
                        // frais alors que le bouton qui mène ici promet « sans frais ». Le
                        // serveur rembourse bien l'intégralité dans ce cas.
                        const retardMin2 = mStart ? Math.floor((Date.now() - mStart.getTime()) / 60000) : 0;
                        const sansFrais = !selected.started_at && selected.prestataire_id
                          && retardMin2 >= seuilAnnulationRetardMin(selected.hours);
                        // Personne n'a repris la réservation payée — repartie en
                        // recherche, ou en attente d'un remplaçant : tout est rendu
                        // (décision D2, api/_annulation.js).
                        if (["open", "needs_replacement"].includes(selected.status)) return (
                          <div style={{ color:"rgba(255,255,255,0.65)", fontSize:13, textAlign:"center", lineHeight:1.6, marginBottom:20 }}>
                            Personne n'a encore été trouvé pour votre prestation.
                            <br/><strong style={{ color:"#10D98F" }}>Remboursement intégral</strong>, frais de service compris.
                          </div>
                        );
                        if (sansFrais) return (
                          <div style={{ color:"rgba(255,255,255,0.65)", fontSize:13, textAlign:"center", lineHeight:1.6, marginBottom:20 }}>
                            Votre prestataire a {retardMin2} min de retard et n'a pas démarré la prestation.
                            <br/><strong style={{ color:"#10D98F" }}>Remboursement intégral</strong>, frais de service compris.
                          </div>
                        );
                        // Les frais de service sont dus quel que soit le délai : ils
                        // rémunèrent la mise en relation, déjà effectuée. Le message
                        // ne distingue plus que ce qui change vraiment — la présence
                        // ou non d'un prestataire déjà engagé.
                        void hoursUntil;
                        return <div style={{ color:"rgba(255,255,255,0.65)", fontSize:13, textAlign:"center", lineHeight:1.6, marginBottom:20 }}>
                          Le montant de la prestation vous est <strong style={{ color:"#10D98F" }}>remboursé intégralement</strong>.
                          <br/>Les <strong style={{ color:"#F0B429" }}>frais de service restent acquis</strong> : ils couvrent la mise en relation, déjà effectuée.
                        </div>;
                      })()
                    ) : (
                      <div style={{ color:"rgba(255,255,255,0.65)", fontSize:13, textAlign:"center", lineHeight:1.6, marginBottom:20 }}>Cette prestation sera supprimée. Aucun paiement n'a été effectué.</div>
                    )}
                    <div style={{ display:"flex", gap:10 }}>
                      <button onClick={()=>setShowCancelConfirm(false)} disabled={cancelling} style={{ flex:1, padding:"12px", borderRadius:10, border:"1px solid rgba(255,255,255,0.15)", background:"transparent", color:"rgba(255,255,255,0.6)", fontWeight:700, fontSize:13, cursor:"pointer", fontFamily:"inherit" }}>Garder</button>
                      <button onClick={handleCancel} disabled={cancelling} style={{ flex:1, padding:"12px", borderRadius:10, border:"none", background:"#F25E5E", color:"#fff", fontWeight:700, fontSize:13, cursor:"pointer", fontFamily:"inherit" }}>
                        {cancelling ? "Annulation…" : "Confirmer"}
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {/* Modal arrêt en cours — prorata */}
              {showStopConfirm && (
                <div style={{ position:"fixed", overflowY:"auto", inset:0, background:"rgba(0,0,0,0.75)", zIndex:9000, display:"flex", alignItems:"safe flex-end", justifyContent:"safe center" }}>
                  <div style={{ background:"#0D1B3E", borderRadius:"20px 20px 0 0", padding:"28px 22px 36px", width:"100%", maxWidth:480 }}>
                    <div style={{ fontSize:28, textAlign:"center", marginBottom:10 }}>⏹</div>
                    <div style={{ fontWeight:800, color:"#F25E5E", fontSize:17, textAlign:"center", marginBottom:6 }}>
                      {recurrente ? "Interrompre la journée en cours ?" : "Interrompre la prestation ?"}
                    </div>
                    <div style={{ color:"rgba(255,255,255,0.6)", fontSize:12, textAlign:"center", marginBottom:16 }}>
                      La journée d'aujourd'hui a commencé il y a {elapsedH.toFixed(1).replace(".",",")}h
                    </div>
                    <div style={{ background:"rgba(255,255,255,0.05)", border:"1px solid rgba(255,255,255,0.12)", borderRadius:12, padding:"16px", marginBottom:18 }}>
                      <div style={{ display:"flex", justifyContent:"space-between", marginBottom:8 }}>
                        <span style={{ color:"rgba(255,255,255,0.6)", fontSize:13 }}>Prévu aujourd'hui</span>
                        <span style={{ color:"#fff", fontWeight:700, fontSize:13 }}>{String(heuresJournee).replace(".",",")}h</span>
                      </div>
                      <div style={{ display:"flex", justifyContent:"space-between", marginBottom:8 }}>
                        <span style={{ color:"rgba(255,255,255,0.6)", fontSize:13 }}>Effectué aujourd'hui</span>
                        <span style={{ color:"#7C6FE0", fontWeight:800, fontSize:15 }}>{String(heuresDuJour).replace(".",",")}h <span style={{ fontSize:11, fontWeight:400 }}>(arrondi supérieur)</span></span>
                      </div>
                      <div style={{ display:"flex", justifyContent:"space-between", paddingTop:8, borderTop:"1px solid rgba(255,255,255,0.1)" }}>
                        <span style={{ color:"rgba(255,255,255,0.6)", fontSize:13 }}>Remboursé aujourd'hui</span>
                        <span style={{ color:"#10D98F", fontWeight:800, fontSize:16 }}>{(heuresNonFaites * Number(selected.tarif_horaire || 0)).toFixed(2).replace(".",",")} €</span>
                      </div>
                    </div>

                    {/* Le sort des journées suivantes n'appartient qu'au client :
                        écourter un mercredi n'annule pas le jeudi sans qu'il l'ait
                        demandé. Le choix par défaut est donc le moins destructeur. */}
                    {recurrente && (
                      <div style={{ marginBottom:18 }}>
                        {[
                          { valeur:false, titre:"Garder les journées suivantes", detail:`La prestation reprend comme prévu jusqu'au ${new Date(`${jourFin}T12:00:00`).toLocaleDateString("fr-FR", { day:"numeric", month:"long" })}.` },
                          { valeur:true,  titre:"Arrêter toute la prestation",   detail:`Les journées restantes sont annulées et remboursées (${((heuresNonFaites + Math.max(0, (Math.round((new Date(`${jourFin}T00:00:00Z`) - new Date(`${aujourdHuiFr}T00:00:00Z`)) / 86400000)) * heuresJournee)) * Number(selected.tarif_horaire || 0)).toFixed(2).replace(".",",")} € au total).` },
                        ].map(opt => (
                          <button key={String(opt.valeur)} onClick={()=>setAnnulerReste(opt.valeur)} style={{
                            width:"100%", textAlign:"left", marginBottom:8, padding:"12px 14px", borderRadius:12, cursor:"pointer", fontFamily:"inherit",
                            border: annulerReste === opt.valeur ? "1px solid #7C6FE0" : "1px solid rgba(255,255,255,0.12)",
                            background: annulerReste === opt.valeur ? "rgba(124,111,224,0.15)" : "transparent",
                          }}>
                            <div style={{ color:"#fff", fontWeight:700, fontSize:13, marginBottom:3 }}>
                              {annulerReste === opt.valeur ? "◉" : "○"} {opt.titre}
                            </div>
                            <div style={{ color:"rgba(255,255,255,0.55)", fontSize:11.5, lineHeight:1.45, paddingLeft:18 }}>{opt.detail}</div>
                          </button>
                        ))}
                      </div>
                    )}

                    {/* Réservation HEBDOMADAIRE : interrompre la séance du jour ne dit
                        rien des semaines suivantes. Le client choisit ; par défaut,
                        la série continue, comme après une séance normale. */}
                    {!recurrente && selected.recurrence && (
                      <div style={{ marginBottom:18 }}>
                        {[
                          { valeur:false, titre:"Garder les semaines suivantes", detail:"La réservation hebdomadaire continue : la semaine prochaine est programmée et réglée comme d'habitude." },
                          { valeur:true,  titre:"Arrêter aussi les semaines suivantes", detail:"Plus aucune semaine n'est programmée ni prélevée après celle-ci." },
                        ].map(opt => (
                          <button key={String(opt.valeur)} onClick={()=>setArreterSerie(opt.valeur)} style={{
                            width:"100%", textAlign:"left", marginBottom:8, padding:"12px 14px", borderRadius:12, cursor:"pointer", fontFamily:"inherit",
                            border: arreterSerie === opt.valeur ? "1px solid #7C6FE0" : "1px solid rgba(255,255,255,0.12)",
                            background: arreterSerie === opt.valeur ? "rgba(124,111,224,0.15)" : "transparent",
                          }}>
                            <div style={{ color:"#fff", fontWeight:700, fontSize:13, marginBottom:3 }}>
                              {arreterSerie === opt.valeur ? "◉" : "○"} {opt.titre}
                            </div>
                            <div style={{ color:"rgba(255,255,255,0.55)", fontSize:11.5, lineHeight:1.45, paddingLeft:18 }}>{opt.detail}</div>
                          </button>
                        ))}
                      </div>
                    )}

                    <div style={{ color:"rgba(255,255,255,0.6)", fontSize:11, textAlign:"center", marginBottom:18, lineHeight:1.5 }}>
                      Le prestataire est averti par email et SMS. Les heures non faites vous sont remboursées ;
                      les <strong style={{ color:"#F0B429" }}>frais de service restent acquis</strong>, ils couvrent la mise en relation déjà effectuée.
                    </div>
                    <div style={{ display:"flex", gap:10 }}>
                      <button onClick={()=>setShowStopConfirm(false)} disabled={stopping} style={{ flex:1, padding:"12px", borderRadius:10, border:"1px solid rgba(255,255,255,0.15)", background:"transparent", color:"rgba(255,255,255,0.6)", fontWeight:700, fontSize:13, cursor:"pointer", fontFamily:"inherit" }}>Continuer</button>
                      <button onClick={()=>handleStopInProgress(annulerReste, arreterSerie)} disabled={stopping} style={{ flex:1, padding:"12px", borderRadius:10, border:"none", background:"#F25E5E", color:"#fff", fontWeight:700, fontSize:13, cursor:"pointer", fontFamily:"inherit" }}>
                        {stopping ? "Arrêt…" : (recurrente && !annulerReste ? "Écourter la journée" : "Interrompre")}
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </>);
          })()}

          {/* Modal "Signaler un problème" — dans la vue détail */}
          {showDisputeModal === selected.id && (() => {
            const CATEGORIES = [
              { id:"incomplete", icon:"🔧", label:"Travail incomplet" },
              { id:"attitude",   icon:"😤", label:"Attitude non professionnelle" },
              { id:"timing",     icon:"⏰", label:"Horaires non respectés" },
              { id:"quality",    icon:"💎", label:"Qualité insuffisante" },
              { id:"other",      icon:"📝", label:"Autre problème" },
            ];
            const selCats = (disputeMsg.split("||")[0] || "").split(",").filter(Boolean);
            const detail = disputeMsg.split("||")[1] || "";
            const setDetail = (v) => setDisputeMsg((disputeMsg.split("||")[0] || "") + "||" + v);
            const isReady = selCats.length > 0;
            return (
              <div style={{ position:"fixed", overflowY:"auto", inset:0, background:"rgba(5,14,32,0.85)", zIndex:9000, display:"flex", alignItems:"safe flex-end", justifyContent:"safe center" }}>
                <div style={{ background:"linear-gradient(180deg,#0D1B3E,#0A1628)", borderRadius:"24px 24px 0 0", padding:"28px 20px 44px", width:"100%", maxWidth:480 }}>
                  <div style={{ display:"flex", alignItems:"center", gap:10, marginBottom:6 }}>
                    <div style={{ fontSize:28 }}>🚨</div>
                    <div>
                      <div style={{ fontWeight:800, color:"#F25E5E", fontSize:17 }}>Signaler un problème</div>
                      <div style={{ color:C.textMuted, fontSize:11 }}>ALANE examine votre dossier sous 72h ouvrées</div>
                    </div>
                  </div>
                  <div style={{ height:1, background:"rgba(255,255,255,0.08)", margin:"16px 0" }} />
                  <div style={{ fontSize:12, color:C.textSub, fontWeight:600, marginBottom:10 }}>Quel est le problème ? (sélectionnez)</div>
                  <div style={{ display:"flex", flexWrap:"wrap", gap:8, marginBottom:16 }}>
                    {CATEGORIES.map(cat => {
                      const active = selCats.includes(cat.id);
                      return (
                        <button key={cat.id} onClick={() => {
                          const next = active ? selCats.filter(c=>c!==cat.id) : [...selCats, cat.id];
                          setDisputeMsg(next.join(",") + "||" + detail);
                        }} style={{ padding:"8px 12px", borderRadius:20, border:`1.5px solid ${active?"#F25E5E":"rgba(255,255,255,0.12)"}`, background:active?"rgba(242,94,94,0.15)":"rgba(255,255,255,0.04)", color:active?"#F25E5E":C.textSub, fontWeight:active?700:400, fontSize:12, cursor:"pointer", fontFamily:"inherit", display:"flex", alignItems:"center", gap:5 }}>
                          {cat.icon} {cat.label}
                        </button>
                      );
                    })}
                  </div>
                  <textarea value={detail} onChange={e=>setDisputeMsg((disputeMsg.split("||")[0]||"")+"||"+e.target.value)} placeholder="Détails supplémentaires (facultatif)…" rows={3} style={{ width:"100%", background:"rgba(255,255,255,0.05)", border:"1px solid rgba(255,255,255,0.1)", borderRadius:12, color:C.text, fontSize:13, padding:"10px 12px", fontFamily:"inherit", resize:"none", boxSizing:"border-box", outline:"none" }} />
                  <div style={{ display:"flex", gap:10, marginTop:14 }}>
                    <button onClick={()=>{setShowDisputeModal(null);setDisputeMsg("");}} style={{ flex:1, padding:"13px", borderRadius:12, border:`1px solid ${C.border}`, background:"transparent", color:C.textSub, fontWeight:600, fontSize:13, cursor:"pointer", fontFamily:"inherit" }}>Annuler</button>
                    <button disabled={disputing || !isReady} onClick={async()=>{
                      setDisputing(true);
                      try {
                        const { data:sd } = await supabase.auth.getSession();
                        const tok = sd?.session?.access_token;
                        const cats = selCats.map(id => CATEGORIES.find(c=>c.id===id)?.label).filter(Boolean).join(", ");
                        const fullMsg = cats + (detail.trim() ? "\n\n" + detail.trim() : "");
                        const res = await fetch("/api/missions", { method:"POST", headers:{"Content-Type":"application/json","Authorization":`Bearer ${tok}`}, body: JSON.stringify({ action:"dispute", mission_id: showDisputeModal, message: fullMsg }) });
                        const j = await res.json();
                        if (j.ok) {
                          setShowDisputeModal(null); setDisputeMsg("");
                          setMissions(ms => ms.map(m => m.id === showDisputeModal ? { ...m, status:"disputed" } : m));
                          setSelected(s => s ? { ...s, status:"disputed" } : s);
                          showToast("✅ Signalement envoyé ! ALANE vous répond sous 72h ouvrées.", "success");
                        } else { showToast(j.error || "Erreur lors de l'envoi."); }
                      } catch { showToast("Erreur réseau, réessayez."); }
                      setDisputing(false);
                    }} style={{ flex:2, padding:"13px", borderRadius:12, border:"none", background:isReady&&!disputing?"linear-gradient(135deg,#F25E5E,#c0392b)":"rgba(242,94,94,0.3)", color:"#fff", fontWeight:700, fontSize:13, cursor:isReady&&!disputing?"pointer":"default", fontFamily:"inherit" }}>
                      {disputing ? "Envoi en cours…" : "🚨 Envoyer le signalement"}
                    </button>
                  </div>
                </div>
              </div>
            );
          })()}

          {extraHoursModal && (
            <div style={{ position:"fixed", overflowY:"auto", inset:0, background:"rgba(0,0,0,0.8)", zIndex:9999, display:"flex", alignItems:"safe center", justifyContent:"safe center" }}>
              <div style={{ background:"#0D1B3E", borderRadius:20, padding:24, margin:20, maxWidth:360, width:"100%" }}>
                {(() => {
                  const pd = surPlusieursJours(selected) ? porteeDemande(selected, extraHoursPortee) : null;
                  return extraHoursPortee === "commande" ? (
                    <>
                      <h3 style={{ color:C.text, fontSize:17, fontWeight:800, margin:"0 0 6px" }}>✏️ Modifier la commande</h3>
                      <p style={{ color:C.textSub, fontSize:13, margin:"0 0 16px", lineHeight:1.5 }}>
                        Les heures ajoutées valent pour chacune des {pd?.ok ? pd.jours : "—"} journée(s) qui n'ont pas encore commencé. Le prestataire devra confirmer. Pour réduire la commande, passez par l'annulation.
                      </p>
                    </>
                  ) : (
                    <>
                      <h3 style={{ color:C.text, fontSize:17, fontWeight:800, margin:"0 0 6px" }}>⏱ Prestation supplémentaire{pd ? " aujourd'hui" : ""}</h3>
                      <p style={{ color:C.textSub, fontSize:13, margin:"0 0 16px", lineHeight:1.5 }}>
                        Le prestataire devra confirmer la demande.
                        {pd && " Elle ne vaut que pour la journée en cours ; pour les journées à venir, modifiez la commande."}
                      </p>
                    </>
                  );
                })()}
                {/* Ce dialogue ne montrait AUCUN montant : on demandait au
                    client d'engager jusqu'à huit heures de prestation sans lui
                    donner le moindre ordre de grandeur. */}
                {(() => {
                  const pd = surPlusieursJours(selected) ? porteeDemande(selected, extraHoursPortee) : null;
                  const nbJours = pd?.ok ? pd.jours : 1;
                  const d = prixHeuresSupp(extraHoursValue, Number(selected.tarif_horaire || 0), nbJours);
                  const fr = (v) => Number(v || 0).toFixed(2).replace(".", ",");
                  return (
                    <div style={{ background:`${C.accentGold}12`, borderRadius:10, padding:"10px 14px", marginBottom:16, fontSize:13, color:C.text }}>
                      {d.total > 0 ? (
                        <>
                          💳 Estimation : <strong>{fr(d.total)} €</strong>
                          <div style={{ color:C.textSub, fontSize:11.5, marginTop:4, lineHeight:1.6 }}>
                            {extraHoursValue} h × {fr(selected.tarif_horaire)} €{nbJours > 1 ? ` × ${nbJours} journées` : ""} = {fr(d.partPrestataire)} € · frais de service {fr(d.fraisService)} €
                          </div>
                        </>
                      ) : (
                        <>💳 Le montant vous sera indiqué dès que le prestataire aura chiffré la prolongation.</>
                      )}
                      <div style={{ color:C.textMuted, fontSize:11, marginTop:6, lineHeight:1.6 }}>
                        Rien n'est débité maintenant. Le prestataire peut proposer un autre tarif ; vous verrez le montant exact et vous resterez libre de refuser.
                      </div>
                    </div>
                  );
                })()}
                <div style={{ display:"flex", alignItems:"center", gap:12, marginBottom:20 }}>
                  <button onClick={()=>setExtraHoursValue(v=>Math.max(1,v-1))} style={{ width:40, height:40, borderRadius:10, border:`1px solid ${C.border}`, background:"rgba(255,255,255,0.07)", color:C.text, fontSize:20, cursor:"pointer", fontFamily:"inherit" }}>−</button>
                  <div style={{ flex:1, textAlign:"center", fontWeight:800, color:C.text, fontSize:22 }}>{extraHoursValue}h</div>
                  <button onClick={()=>setExtraHoursValue(v=>Math.min(8,v+1))} style={{ width:40, height:40, borderRadius:10, border:`1px solid ${C.border}`, background:"rgba(255,255,255,0.07)", color:C.text, fontSize:20, cursor:"pointer", fontFamily:"inherit" }}>+</button>
                </div>
                <div style={{ display:"flex", gap:10 }}>
                  <button onClick={()=>setExtraHoursModal(false)} style={{ flex:1, padding:"12px", borderRadius:12, border:`1px solid ${C.border}`, background:"transparent", color:C.textSub, fontWeight:600, fontSize:13, cursor:"pointer", fontFamily:"inherit" }}>Annuler</button>
                  <button disabled={extraHoursSending} onClick={async()=>{
                    setExtraHoursSending(true);
                    const { data:sd } = await supabase.auth.getSession();
                    const tok = sd?.session?.access_token;
                    const res = await fetch("/api/missions", { method:"POST", headers:{"Content-Type":"application/json","Authorization":`Bearer ${tok}`}, body: JSON.stringify({ action:"request_extra_hours", mission_id:selected.id, extra_hours:extraHoursValue, portee:extraHoursPortee }) });
                    if (res.ok) {
                      setMissions(ms => ms.map(m => m.id === selected.id ? { ...m, extra_hours_status:"pending", extra_hours_portee:extraHoursPortee } : m));
                      setSelected(s => s ? { ...s, extra_hours_status:"pending", extra_hours_portee:extraHoursPortee } : s);
                      setExtraHoursModal(false);
                    } else {
                      // Sans ce bloc, le dialogue se contentait de rester ouvert
                      // sans un mot : le client ne savait pas si sa demande était
                      // partie.
                      const j = await res.json().catch(() => ({}));
                      console.error("[heures supp] demande refusée :", j?.error || res.status);
                      showToast(j?.error || "Demande non envoyée — réessayez.", "error");
                    }
                    setExtraHoursSending(false);
                  }} style={{ flex:2, padding:"12px", borderRadius:12, border:"none", background:C.accentGold, color:"#fff", fontWeight:800, fontSize:14, cursor:extraHoursSending?"default":"pointer", opacity:extraHoursSending?0.6:1, fontFamily:"inherit" }}>
                    {extraHoursSending ? "Envoi…" : "✓ Demander"}
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    );
  }

  // Formater la date lisiblement : "2026-07-03" → "3 juil."
  const fmtDate = (d) => {
    if (!d) return "";
    const dt = new Date(d + "T12:00:00");
    return dt.toLocaleDateString("fr-FR", { day:"numeric", month:"short" });
  };

  return (
    <div style={{ minHeight:"100%", background:"#0A1628", paddingBottom:80 }}>

      {/* ── Header compact ── */}
      <div style={{ padding:"52px 18px 0", display:"flex", alignItems:"center", gap:12, marginBottom:6 }}>
        {/* Plus de flèche de retour : « Prestations » est un onglet de la
            barre du bas depuis le 12/10/2026, la barre ramène à l'accueil. */}
        <div style={{ flex:1 }}>
          <div style={{ color:C.white, fontSize:18, fontWeight:800, lineHeight:1.2 }}>Mes prestations</div>
          <div style={{ color:"rgba(255,255,255,0.6)", fontSize:12, marginTop:1 }}>{prestations.length} au total</div>
        </div>
        {/* « Prestataires » n'est pas un statut de prestation : c'est un carnet
            d'adresses. Il était rangé dans la barre des statuts, où il ne
            filtrait rien et poussait les vrais onglets hors de l'écran. */}
        <button onClick={() => setTab(t => t === "prestataires" ? "all" : "prestataires")}
          title="Mes prestataires"
          style={{ background: tab === "prestataires" ? "#fff" : "rgba(255,255,255,0.08)", border:"none", borderRadius:10, height:36, padding:"0 12px", display:"flex", alignItems:"center", gap:6, color: tab === "prestataires" ? "#0A1628" : C.white, cursor:"pointer", fontSize:12, fontWeight:700, fontFamily:"inherit", flexShrink:0 }}>
          👤 Prestataires
        </button>
      </div>

      {/* Remplacements en attente de l'accord du client (CGPS art. 9) — placés
          avant les onglets : c'est une décision à prendre, pas une consultation. */}
      <RemplacementsAValider onValide={chargerPrestations} />

      {/* ── Onglets scrollables ── */}
      <div style={{ overflowX:"auto", display:"flex", gap:8, padding:"14px 18px 0", scrollbarWidth:"none" }}>
        {ONGLETS_PRESTATIONS.map(t => {
          const active = tab === t.id;
          return (
            <button key={t.id} onClick={()=>setTab(t.id)} style={{ flexShrink:0, padding:"7px 16px", border:"none", borderRadius:20, cursor:"pointer", background:active?"#fff":"rgba(255,255,255,0.07)", color:active?"#0A1628":"rgba(255,255,255,0.5)", fontWeight:active?700:500, fontSize:13, fontFamily:"inherit", transition:"all 0.15s" }}>{t.l}</button>
          );
        })}
      </div>

      <div style={{ padding:"14px 18px 0" }}>
        {loading && <div style={{ textAlign:"center", color:C.textSub, padding:40 }}>Chargement…</div>}

        {/* Toutes les factures du mois en un seul document — avant, il fallait
            ouvrir chaque prestation pour en sortir les factures une à une. */}
        {!loading && (tab === "all" || tab === "completed") && prestations.some(m => m.status === "completed" || m.invoice_number) && (
          <BoutonFacturesDuMois
            getSession={async () => (await supabase.auth.getSession()).data?.session?.access_token}
            style={{ marginBottom:12 }}
          />
        )}

        {!loading && tab !== "prestataires" && filtered.filter(m => m.status !== "disputed").length === 0 && litigesEnCours.length === 0 && (
          <div style={{ background:"rgba(255,255,255,0.04)", border:`1px solid ${C.border}`, borderRadius:16, padding:"40px 24px", textAlign:"center", marginTop:8 }}>
            <div style={{ fontSize:32, marginBottom:10 }}>📭</div>
            <div style={{ color:C.text, fontWeight:600, fontSize:13, marginBottom:4 }}>Aucune prestation</div>
            <div style={{ color:C.textMuted, fontSize:12 }}>Publiez votre première prestation depuis un secteur.</div>
          </div>
        )}

        {/* ── Onglet prestataires ── */}
        {tab === "prestataires" && (
          <div>
            {prestaHistoire.length === 0 && !loading && (
              <div style={{ background:"rgba(255,255,255,0.04)", border:`1px solid ${C.border}`, borderRadius:16, padding:"40px 24px", textAlign:"center", marginTop:8 }}>
                <div style={{ fontSize:32, marginBottom:10 }}>👤</div>
                <div style={{ color:C.text, fontWeight:600, fontSize:13, marginBottom:4 }}>Aucun prestataire</div>
                <div style={{ color:C.textMuted, fontSize:12 }}>Vos prestataires apparaîtront ici après vos premières prestations terminées.</div>
              </div>
            )}
            {prestaHistoire.map((ph) => {
              if (!ph?.prestataire_id) return null;
              const fullProv = providers.find(fp => fp.id === ph.prestataire_id);
              const navProv  = fullProv || { id: ph.prestataire_id, name: ph.name || "Prestataire", prenom: ph.prenom || "", nom: ph.nom || "", avatar:"👷", color:C.violet };
              const photoUrl = fullProv?.photo_url || null;
              const missions = Array.isArray(ph.missions) ? ph.missions : [];
              const metier   = fullProv?.jobTitle || missions[0]?.metier || "";
              const sortedM  = [...missions].sort((a,b) => (b.date||"") > (a.date||"") ? 1 : -1);
              const lastDate = sortedM[0]?.date ? fmtDate(sortedM[0].date) : "—";
              const nbMissions = missions.length;
              return (
              <div key={ph.prestataire_id} style={{ background:"#111D35", borderRadius:14, padding:"14px 16px", marginBottom:10, border:`1px solid rgba(255,255,255,0.07)` }}>
                <div style={{ display:"flex", alignItems:"center", gap:12 }}>
                  <div onClick={() => onNavigate("profile", navProv)}
                    style={{ width:48, height:48, borderRadius:"50%", background:`linear-gradient(135deg,${C.violet},#A29BFE)`, display:"flex", alignItems:"center", justifyContent:"center", fontSize:17, fontWeight:800, color:"#fff", flexShrink:0, overflow:"hidden", cursor:"pointer" }}>
                    {photoUrl ? <img src={photoUrl} alt={`Photo de ${ph.name || "prestataire"}`} style={{ width:"100%", height:"100%", objectFit:"cover" }} /> : ph.initials}
                  </div>
                  <div style={{ flex:1, minWidth:0 }} onClick={() => onNavigate("profile", navProv)}>
                    <div style={{ fontWeight:700, color:C.text, fontSize:14 }}>{ph.name}</div>
                    {metier && <div style={{ color:C.textSub, fontSize:12, marginTop:1 }}>{metier}</div>}
                    <div style={{ color:C.textMuted, fontSize:11, marginTop:2 }}>{nbMissions} prestation{nbMissions > 1 ? "s" : ""} · Dernière : {lastDate}</div>
                  </div>
                  <button onClick={(e) => { e.stopPropagation(); onNavigate("chat", { id: ph.prestataire_id, name: ph.name, avatar:"👷", color:C.violet }); }}
                    style={{ padding:"8px 12px", borderRadius:10, border:`1px solid ${C.violet}44`, background:`${C.violet}18`, color:C.violet, fontWeight:700, fontSize:12, cursor:"pointer", fontFamily:"inherit" }}>
                    💬
                  </button>
                </div>
              </div>
              );
            })}
          </div>
        )}

        {/* ── Liste des prestations ── */}
        {tab !== "prestataires" && litigesEnCours.map(m => (
          <div key={`litige-${m.id}`} onClick={() => setSelected(m)}
            style={{ background:"rgba(242,166,94,0.07)", border:"1px solid rgba(242,166,94,0.35)", borderRadius:16, padding:"13px 14px", marginBottom:10, cursor:"pointer" }}>
            <div style={{ display:"flex", alignItems:"center", gap:10 }}>
              <div style={{ flex:1, minWidth:0 }}>
                <div style={{ fontWeight:700, color:C.text, fontSize:14 }}>{m.titre || m.metier || "Prestation"}</div>
                <div style={{ color:C.textSub, fontSize:12, marginTop:2 }}>{libellePeriode(m, fmtDate)}{m.heure_debut ? ` · ${m.heure_debut}` : ""}{m.ville ? ` · ${m.ville}` : ""}</div>
              </div>
              <span style={{ background:"rgba(242,166,94,0.2)", border:"1px solid rgba(242,166,94,0.45)", borderRadius:20, padding:"3px 9px", color:"#F2A65E", fontSize:10, fontWeight:800, flexShrink:0 }}>Litige en cours</span>
            </div>
            <div style={{ marginTop:8, fontSize:12, color: m.resolution_proposee ? "#F2A65E" : C.textSub, fontWeight: m.resolution_proposee ? 700 : 400, lineHeight:1.5 }}>
              {m.resolution_proposee
                ? "📩 Une proposition de résolution vous attend — touchez pour la lire."
                : "Votre signalement est en cours d'examen. Les fonds restent bloqués jusqu'au dénouement."}
            </div>
          </div>
        ))}

        {tab !== "prestataires" && filtered.filter(m => m.status !== "disputed").map(m => {
          const sector = SECTORS.find(s => s.id === m.sector);
          const pending = (m.candidatures||[]).filter(c=>c.status==="pending").length;
          const acceptedCandidature = m.candidatures?.find(c=>c.status==="accepted");
          const heureDebut = m.heure_debut || "";
          const heureFin = (() => {
            if (!heureDebut || !m.hours) return "";
            const [h,min] = heureDebut.split(":").map(Number);
            const e = h*60+min+Math.round(Number(m.hours)*60);
            return `${String(Math.floor(e/60)%24).padStart(2,"0")}:${String(e%60).padStart(2,"0")}`;
          })();

          // Couleur et libellé du badge statut
          const badgeColor = pending>0 ? C.violet : statusColor(m);
          const badgeLabel = pending>0 ? `${pending} proposition${pending>1?"s":""}` : statusLabel(m);

          // Ligne info condensée : "3 juil. · 08:00–09:00 · Paris"
          const infoParts = [
            (m.date || m.date_debut) ? libellePeriode(m, fmtDate) : null,
            heureDebut && heureFin ? `${heureDebut}–${heureFin}` : heureDebut || (m.hours ? `${m.hours}h` : null),
            m.ville || null,
          ].filter(Boolean);

          // Signaler un problème : dans les 48 h suivant la fin, comme les CGPS
          // l'imposent. La règle était ici de 7 jours à compter de la date, ce qui
          // laissait contester une prestation cinq jours après le délai contractuel —
          // et l'API la refuse désormais.
          const canDispute = m.status === "completed" && !disputeSuccess[m.id] && contestationOuverte(m);

          return (
            <div key={m.id} onClick={()=>openCandidatures(m)}
              style={{ background:"#111D35", borderRadius:14, marginBottom:10, cursor:"pointer", overflow:"hidden", border:`1px solid rgba(255,255,255,0.07)` }}>

              <div style={{ padding:"13px 14px 13px", display:"flex", gap:12, alignItems:"center" }}>
                {/* Icône secteur */}
                <div style={{ width:42, height:42, borderRadius:12, background:`${sector?.color||C.violet}1A`, display:"flex", alignItems:"center", justifyContent:"center", fontSize:20, flexShrink:0 }}>
                  {sector?.icon||"📋"}
                </div>

                {/* Contenu */}
                <div style={{ flex:1, minWidth:0 }}>
                  <div style={{ display:"flex", alignItems:"flex-start", justifyContent:"space-between", gap:8, marginBottom:4 }}>
                    <div style={{ fontWeight:700, color:C.text, fontSize:14, lineHeight:1.3 }}>{m.metier || sector?.label || "Prestation"}</div>
                    {/* Badge statut */}
                    <div style={{ flexShrink:0, background:`${badgeColor}18`, border:`1px solid ${badgeColor}44`, borderRadius:20, padding:"2px 9px", fontSize:11, fontWeight:700, color:badgeColor, whiteSpace:"nowrap" }}>
                      {badgeLabel}
                    </div>
                  </div>

                  {/* Info condensée sur une ligne */}
                  <div style={{ color:"rgba(255,255,255,0.6)", fontSize:12, lineHeight:1.4 }}>
                    {infoParts.join(" · ")}
                  </div>

                  {/* Prestataire assigné */}
                  {m.status==="assigned" && acceptedCandidature && (
                    <div style={{ color:C.success, fontSize:12, fontWeight:600, marginTop:4 }}>
                      ✓ {[acceptedCandidature.prenom, acceptedCandidature.nom].filter(Boolean).join(" ") || "Prestataire assigné"}
                    </div>
                  )}

                  {/* Récurrence */}
                  {m.recurrence && (
                    <div style={{ display:"flex", alignItems:"center", gap:10, marginTop:3, flexWrap:"wrap" }}>
                      <span style={{ color:C.violet, fontSize:11, fontWeight:600 }}>
                        🔄 {m.recurrence==="weekly"?"Chaque semaine":m.recurrence==="biweekly"?"Toutes les deux semaines":"Chaque mois"}
                      </span>
                      {/* Arrêter la série : plus aucune semaine suivante n'est créée
                          ni débitée. Celles déjà payées s'annulent à part. */}
                      <button onClick={async (e) => {
                        e.stopPropagation();
                        if (!await showConfirm("Arrêter la série ?", "Plus aucune prestation ne sera réservée ni débitée après celle-ci. Les prestations déjà payées restent prévues : vous pouvez les annuler séparément.")) return;
                        try {
                          const { data: sd } = await supabase.auth.getSession();
                          const r = await fetch("/api/missions", {
                            method: "POST",
                            headers: { "Content-Type": "application/json", "Authorization": `Bearer ${sd?.session?.access_token || ""}` },
                            body: JSON.stringify({ action: "arreter_serie", mission_id: m.id }),
                          });
                          const j = await r.json().catch(() => ({}));
                          if (!r.ok) { showToast(j.error || `Erreur ${r.status}`, "error"); return; }
                          setMissions(ms => ms.map(x => x.id === m.id || x.parent_mission_id === m.id ? { ...x, recurrence: null } : x));
                          showToast("Série arrêtée : plus aucune prestation ne sera débitée.", "success");
                        } catch (err) {
                          showToast(err?.message || "Erreur réseau", "error");
                        }
                      }} style={{ background:"none", border:`1px solid ${C.border}`, borderRadius:8, color:C.textSub, fontSize:11, fontWeight:600, padding:"3px 8px", cursor:"pointer", fontFamily:"inherit" }}>
                        Arrêter la série
                      </button>
                    </div>
                  )}
                </div>

                <div style={{ color:"rgba(255,255,255,0.6)", fontSize:16, flexShrink:0 }}>›</div>
              </div>

              {/* Signaler un problème — discret, en bas de carte */}
              {canDispute && (
                <div style={{ borderTop:"1px solid rgba(255,255,255,0.06)", padding:"8px 14px" }} onClick={e => e.stopPropagation()}>
                  <button
                    disabled={disputingId === m.id}
                    onClick={async (e) => {
                      e.stopPropagation();
                      const motif = await showPrompt("Décrivez le problème rencontré :", "Décrivez le problème...");
                      if (!motif || !motif.trim()) return;
                      setDisputingId(m.id);
                      try {
                        const { data: sd } = await supabase.auth.getSession();
                        const tok = sd?.session?.access_token;
                        const res = await fetch("/api/missions", {
                          method: "POST",
                          headers: { "Content-Type": "application/json", ...(tok ? { "Authorization": `Bearer ${tok}` } : {}) },
                          // `raise_dispute` a été supprimée : elle appliquait un délai de
                          // contestation de 7 jours là où le contrat en prévoit 48 h, et
                          // renvoyait { success } quand ce code attend { ok } — d'où le
                          // « Erreur lors de l'envoi » affiché sur des signalements qui
                          // avaient parfaitement abouti.
                          body: JSON.stringify({ action: "dispute", mission_id: m.id, message: motif.trim() }),
                        });
                        const j = await res.json();
                        if (j.ok) {
                          setDisputeSuccess(prev => ({ ...prev, [m.id]: true }));
                          setMissions(ms => ms.map(x => x.id === m.id ? { ...x, status:"disputed" } : x));
                          showToast("Votre signalement a été transmis. Nous vous répondons sous 72h ouvrées.", "success");
                        }
                        else showToast(j.error || "Erreur lors de l'envoi du signalement.");
                      } catch { showToast("Erreur réseau, réessayez."); }
                      setDisputingId(null);
                    }}
                    style={{ background:"none", border:"none", color:"rgba(242,94,94,0.6)", fontSize:12, padding:"2px 0", cursor:"pointer", fontFamily:"inherit", opacity: disputingId === m.id ? 0.5 : 1 }}
                  >
                    {disputingId === m.id ? "Envoi…" : "⚠ Signaler un problème"}
                  </button>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {showDisputeModal && (
        <div style={{ position:"fixed", overflowY:"auto", inset:0, background:"rgba(0,0,0,0.7)", zIndex:200, display:"flex", alignItems:"safe flex-end", justifyContent:"safe center" }}>
          <div style={{ background:"#0D1B3E", borderRadius:"20px 20px 0 0", padding:"24px 20px 40px", width:"100%", maxWidth:480 }}>
            <div style={{ fontWeight:800, color:"#F25E5E", fontSize:16, marginBottom:6 }}>⚠️ Signaler un problème</div>
            <div style={{ color:C.textSub, fontSize:12, marginBottom:16, lineHeight:1.5 }}>Décrivez le problème rencontré. ALANE examinera votre dossier sous 72h ouvrées et vous contactera.</div>
            <textarea value={disputeMsg} onChange={e=>setDisputeMsg(e.target.value)} placeholder="Ex : Le prestataire n'a pas respecté les termes convenus, travail incomplet..." style={{ width:"100%", minHeight:100, background:"rgba(255,255,255,0.05)", border:"1px solid rgba(242,94,94,0.3)", borderRadius:10, color:C.text, fontSize:13, padding:"10px 12px", fontFamily:"inherit", resize:"vertical", boxSizing:"border-box" }} />
            <div style={{ display:"flex", gap:10, marginTop:16 }}>
              <button onClick={()=>{setShowDisputeModal(null);setDisputeMsg("");}} style={{ flex:1, padding:"12px", borderRadius:10, border:`1px solid ${C.border}`, background:"transparent", color:C.textSub, fontWeight:600, fontSize:13, cursor:"pointer", fontFamily:"inherit" }}>Annuler</button>
              <button disabled={disputing || !disputeMsg.trim()} onClick={async()=>{
                setDisputing(true);
                try {
                  const { data:sd } = await supabase.auth.getSession();
                  const tok = sd?.session?.access_token;
                  const res = await fetch("/api/missions", { method:"POST", headers:{"Content-Type":"application/json","Authorization":`Bearer ${tok}`}, body: JSON.stringify({ action:"dispute", mission_id: showDisputeModal, message: disputeMsg.trim() }) });
                  const j = await res.json();
                  if (j.ok) {
                    setShowDisputeModal(null); setDisputeMsg("");
                    setMissions(ms => ms.map(m => m.id === showDisputeModal ? { ...m, status:"disputed" } : m));
                    if (selected?.id === showDisputeModal) setSelected(s => s ? { ...s, status:"disputed" } : s);
                    showToast("Votre signalement a été transmis. Nous vous répondons sous 72h ouvrées.", "success");
                  } else {
                    showToast(j.error || "Erreur lors de l'envoi du signalement.");
                  }
                } catch { showToast("Erreur réseau, réessayez."); }
                setDisputing(false);
              }} style={{ flex:2, padding:"12px", borderRadius:10, border:"none", background:"#F25E5E", color:"#fff", fontWeight:700, fontSize:13, cursor:"pointer", fontFamily:"inherit", opacity:disputing||!disputeMsg.trim()?0.5:1 }}>
                {disputing ? "Envoi…" : "Envoyer le signalement"}
              </button>
            </div>
          </div>
        </div>
      )}
      {attestation && <AttestationConformite data={attestation} onFermer={()=>setAttestation(null)} />}
    </div>
  );
}

export function CashbackWalletScreen({ onBack, onNavigate }) {
  const [walletData, setWalletData] = useState({ balance: 0, missionsThisMonth: 0 });
  const [history, setHistory]       = useState([]);
  const [wLoading, setWLoading]     = useState(true);

  useEffect(() => {
    supabase.auth.getUser().then(async ({ data }) => {
      const user = data?.user;
      if (!user) { setWLoading(false); return; }

      const [{ data: profile, error: errProfil }, { data: completedMissions, error: errHisto }] = await Promise.all([
        supabase.from("profiles").select("cashback_balance,commandes_mois").eq("id", user.id).single(),
        supabase.from("missions").select("id,metier,sector,date,hours,tarif_horaire,montant_total,status")
          .eq("client_id", user.id).eq("status", "completed").order("created_at", { ascending: false }),
      ]);

      // Un échec affichait un solde à 0 € et un historique vide, sans un mot
      // (relecture du 13/10/2026).
      if (errProfil || errHisto) {
        console.error("[cashback] lecture impossible :", (errProfil || errHisto).message);
        showToast("Votre cashback n'a pas pu être chargé : le solde et l'historique affichés peuvent être faux. Rechargez la page.");
      }
      setWalletData({
        balance: profile?.cashback_balance || 0,
        missionsThisMonth: profile?.commandes_mois || 0,
      });

      if (Array.isArray(completedMissions)) {
        setHistory(completedMissions.map(m => {
          const sector = SECTORS.find(s => s.id === m.sector);
          const montant = m.montant_total || ((m.hours||0) * (m.tarif_horaire||0));
          return {
            prestation: m.metier || sector?.label || "Prestation",
            date: m.date ? new Date(m.date).toLocaleDateString("fr-FR") : "—",
            amount: montant,
          };
        }));
      }
      setWLoading(false);
    });
  }, []);

  const w = walletData;
  const tier = getCashbackTier(w.missionsThisMonth);
  const nextTier = CASHBACK_TIERS[CASHBACK_TIERS.indexOf(tier) + 1];
  const missionsToNext = nextTier ? nextTier.min - w.missionsThisMonth : 0;
  const progressPct = nextTier
    ? Math.min(100, ((w.missionsThisMonth - tier.min) / (nextTier.min - tier.min)) * 100)
    : 100;

  return (
    <div style={{ minHeight:"100%", background:`linear-gradient(180deg, #0A1628 0%, #0D1B3E 100%)`, paddingBottom:40 }}>
      {/* Header */}
      <div style={{ background:"#0D1B3E", borderBottom:`1px solid ${C.border}`, padding:"52px 22px 28px" }}>
        <button onClick={onBack} style={{ background:"transparent", border:"none", color:C.textSub, cursor:"pointer", fontSize:13, marginBottom:16, display:"flex", alignItems:"center", gap:6 }}>← Retour</button>
        <div style={{ display:"flex", justifyContent:"space-between", alignItems:"flex-start" }}>
          <div>
            <p style={{ color:C.textMuted, fontSize:11, letterSpacing:1, textTransform:"uppercase", margin:"0 0 4px" }}>Fidélité</p>
            <h2 style={{ color:C.text, fontSize:26, fontWeight:700, margin:0, fontFamily:font.display }}>Cashback</h2>
          </div>
          <Badge color={tier.color} small>{tier.icon} {tier.label}</Badge>
        </div>
      </div>

      <div style={{ padding:"20px 18px" }}>
        {/* Solde principal */}
        <div style={{
          background:`linear-gradient(135deg, rgba(124,111,224,0.20), rgba(91,79,207,0.12))`,
          border:`1px solid ${C.violet}40`,
          borderRadius:r+4, padding:"24px 20px", marginBottom:16,
          position:"relative", overflow:"hidden",
        }}>
          <div style={{ position:"absolute", top:-30, right:-30, width:140, height:140, borderRadius:"50%", background:`${C.violet}12`, pointerEvents:"none" }} />
          <p style={{ color:C.textSub, fontSize:11, letterSpacing:1, textTransform:"uppercase", marginBottom:8 }}>Solde disponible</p>
          <div style={{ fontSize:44, fontWeight:800, color:C.text, fontFamily:font.display, letterSpacing:-1, marginBottom:4 }}>
            {wLoading ? "—" : Number(w.balance).toLocaleString("fr-FR", { minimumFractionDigits:2, maximumFractionDigits:2 })} <span style={{ fontSize:22, color:C.textSub }}>€</span>
          </div>
          <p style={{ color:C.textMuted, fontSize:12, margin:"0 0 16px" }}>
            {/* Aucun minimum : le serveur déduit tout le solde disponible, en laissant
                au moins RESTE_A_PAYER_MIN (1 €) à régler par carte (api/_cashback.js).
                L'écran annonçait « Minimum 10 € », une règle qui n'existe nulle part.
                Le client choisit au paiement de l'utiliser ou non (case à cocher). */}
            {w.balance > 0
              ? <span style={{ color:C.accentGold }}>Utilisable au paiement de votre prochaine réservation, si vous le souhaitez</span>
              : "Cumulez du cashback à chaque prestation validée"}
          </p>
          <Btn onClick={()=>onNavigate("search_filters")} style={{ fontSize:13, padding:"10px 20px" }}>
            Réserver une prestation →
          </Btn>
        </div>

        {/* Stats rapides */}
        <div style={{ display:"grid", gridTemplateColumns:"1fr 1fr", gap:10, marginBottom:20 }}>
          {[
            { label:"Solde",         value:formatMontant(w.balance),        color:C.success, icon:"💰" },
            { label:"Ce mois",       value:`${w.missionsThisMonth} prestation${w.missionsThisMonth>1?"s":""}`, color:C.violet, icon:"📋" },
          ].map(s=>(
            <div key={s.label} style={{ background:"#0D1B3E", border:`1px solid ${C.border}`, borderRadius:r, padding:"14px", display:"flex", gap:10, alignItems:"center" }}>
              <div style={{ width:36, height:36, borderRadius:10, background:`${s.color}15`, display:"flex", alignItems:"center", justifyContent:"center", fontSize:17 }}>{s.icon}</div>
              <div>
                <div style={{ fontWeight:700, color:C.text, fontSize:15 }}>{s.value}</div>
                <div style={{ color:C.textMuted, fontSize:11, marginTop:1 }}>{s.label}</div>
              </div>
            </div>
          ))}
        </div>

        {/* Palier fidélité */}
        <div style={{ background:"#0D1B3E", border:`1px solid ${C.border}`, borderRadius:r, padding:"16px", marginBottom:16 }}>
          <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center", marginBottom:14 }}>
            <div style={{ fontWeight:700, color:C.text, fontSize:14 }}>Votre statut fidélité</div>
            <Badge color={tier.color} small>{tier.icon} {tier.label} — {tauxCashback(tier)}</Badge>
          </div>

          {/* Barre de progression */}
          <div style={{ height:6, background:"#162547", borderRadius:3, overflow:"hidden", marginBottom:8 }}>
            <div style={{ height:"100%", width:`${Math.min(progressPct,100)}%`, background:`linear-gradient(90deg,${tier.color},${nextTier?.color||tier.color})`, borderRadius:3, transition:"width 1s cubic-bezier(0.22,1,0.36,1)" }} />
          </div>

          {nextTier ? (
            <p style={{ color:C.textSub, fontSize:12 }}>
              Encore <strong style={{ color:C.text }}>{missionsToNext} prestation{missionsToNext>1?"s":""}</strong> ce mois pour atteindre le palier{" "}
              <strong style={{ color:nextTier.color }}>{nextTier.icon} {nextTier.label} ({tauxCashback(nextTier)})</strong>
            </p>
          ) : (
            <p style={{ color:C.accentGold, fontSize:12, fontWeight:700 }}>💎 Vous êtes au palier maximum — félicitations !</p>
          )}

          {/* Tous les paliers */}
          <div style={{ display:"flex", gap:6, marginTop:14 }}>
            {CASHBACK_TIERS.map((t,i)=>(
              <div key={t.id} style={{
                flex:1, padding:"8px 4px", borderRadius:10, textAlign:"center",
                background: t.id===tier.id ? `${t.color}20` : C.bgSurface,
                border:`1px solid ${t.id===tier.id ? t.color+"55" : C.border}`,
              }}>
                <div style={{ fontSize:16, marginBottom:2 }}>{t.icon}</div>
                <div style={{ fontSize:9, fontWeight:700, color:t.id===tier.id?t.color:C.textMuted, textTransform:"uppercase", letterSpacing:0.3 }}>{t.label}</div>
                <div style={{ fontSize:11, fontWeight:800, color:t.id===tier.id?t.color:C.textMuted, marginTop:1 }}>{tauxCashback(t)}</div>
              </div>
            ))}
          </div>
        </div>

        {/* Historique */}
        <div style={{ fontWeight:700, color:C.text, fontSize:14, marginBottom:12 }}>Historique des gains</div>
        {!wLoading && history.length === 0 && (
          <div style={{ background:"rgba(255,255,255,0.04)", border:`1px solid ${C.border}`, borderRadius:r, padding:"24px", textAlign:"center", marginBottom:12 }}>
            <div style={{ fontSize:28, marginBottom:8 }}>💸</div>
            <div style={{ color:C.textSub, fontSize:13 }}>Validez votre première prestation pour gagner du cashback.</div>
          </div>
        )}
        {history.map((h,i)=>(
          <div key={i} style={{ background:"#0D1B3E", border:`1px solid ${C.border}`, borderRadius:r, padding:"13px 15px", marginBottom:8, display:"flex", alignItems:"center", gap:12 }}>
            <div style={{ width:38, height:38, borderRadius:10, background:`${C.success}15`, display:"flex", alignItems:"center", justifyContent:"center", fontSize:17, flexShrink:0 }}>
              💰
            </div>
            <div style={{ flex:1 }}>
              <div style={{ fontWeight:600, color:C.text, fontSize:13, marginBottom:2 }}>{h.prestation}</div>
              <div style={{ color:C.textMuted, fontSize:11 }}>{h.date} · Prestation {formatMontant(h.amount)}</div>
            </div>
            {/* Le montant affiché ici était RECALCULÉ — prix payé, frais compris, au
                taux du palier d'aujourd'hui — et marqué « disponible » même une fois
                dépensé. Le serveur crédite la part du prestataire au taux du palier
                du jour de la validation, et ne garde pas ce montant par prestation :
                plutôt qu'un chiffre faux, on dit ce qui est sûr (13/10/2026). */}
            <div style={{ textAlign:"right", flexShrink:0 }}>
              <Badge color={C.success} small>cashback crédité</Badge>
            </div>
          </div>
        ))}

        {/* Info expiration */}
        <div style={{ background:"#162547", border:`1px solid ${C.border}`, borderRadius:r, padding:"12px 14px", marginTop:8, fontSize:12, color:C.textSub, lineHeight:1.6 }}>
          {/* Trois affirmations fausses jusqu'au 13/10/2026 : « crédité 24 h après
              validation », « expire 6 mois après », « minimum 10 € ». Le cashback est
              crédité à la validation, n'expire pas et n'a pas de minimum (CGPS 5B.1). */}
          ℹ️ Le cashback est crédité <strong style={{ color:C.text }}>à la validation</strong> de chaque prestation, au taux de votre palier du mois. Au paiement d'une réservation, vous choisissez de l'utiliser ou non : il est alors déduit du montant, en laissant au moins 1 € à régler par carte. Il vous est rendu si la prestation qu'il a servi à payer est annulée avant d'avoir commencé.
        </div>
      </div>
    </div>
  );
}

export const NOTIF_ICONS = { payment:"💶", prestation:"📋", urgent:"🚨", cashback:"💰", rating:"⭐", reminder:"⏰", contract:"✍️", system:"🔔" };
export const NOTIF_COLORS = { payment:C.success, prestation:C.violet, urgent:C.accent, cashback:C.accentGold, rating:C.accentGold, reminder:C.textSub, contract:C.violet, system:C.textMuted };

export function timeAgo(ts) {
  const diff = Math.floor((Date.now() - new Date(ts).getTime()) / 1000);
  if(diff < 60) return "À l’instant";
  if(diff < 3600) return `Il y a ${Math.floor(diff/60)} min`;
  if(diff < 86400) return `Il y a ${Math.floor(diff/3600)}h`;
  return `Il y a ${Math.floor(diff/86400)}j`;
}

export function NotificationsScreen({ onBack, onNavigate, role }) {
  const [notifs, setNotifs] = useState([]);
  const [loading, setLoading] = useState(true);

  useEffect(()=>{
    let mounted = true;
    let channel;
    (async()=>{
      const { data:authData, error:authErr } = await supabase.auth.getUser();
      const user = authData?.user;
      if(!mounted){ return; }
      if(authErr || !user){ setLoading(false); return; }

      const { data:notifData } = await supabase.from("notifications").select("*").eq("user_id", user.id).order("created_at",{ascending:false}).limit(50);
      if(!mounted) return;
      setNotifs(notifData||[]);
      setLoading(false);

      channel = supabase.channel("notifs_"+user.id)
        .on("postgres_changes",{ event:"INSERT", schema:"public", table:"notifications", filter:`user_id=eq.${user.id}` },
          payload => { if(mounted) setNotifs(prev=>[payload.new, ...prev]); }
        ).subscribe();
    })();
    return ()=>{ mounted=false; if(channel) supabase.removeChannel(channel); };
  },[]);

  const unread = notifs.filter(n=>!n.read).length;

  const markAllRead = async () => {
    const { data } = await supabase.auth.getUser();
    const user = data?.user;
    if(user) await supabase.from("notifications").update({read:true}).eq("user_id",user.id).eq("read",false);
    setNotifs(ns=>ns.map(n=>({...n,read:true})));
  };

  const markOneRead = async (id) => {
    await supabase.from("notifications").update({read:true}).eq("id",id);
    setNotifs(ns=>ns.map(n=>n.id===id?{...n,read:true}:n));
  };

  const handleNotifClick = async (n) => {
    await markOneRead(n.id);
    if (!onNavigate) return;
    const isPresta = role === "prestataire";
    if (n.type === "system" && n.ref_id) {
      // Notification chat → ouvrir directement la conversation
      if (isPresta) {
        onNavigate("chat", { id: n.ref_id, name: n.title?.replace("💬 Nouveau message de ", "") || "Client", avatar: "👤", color: "#4F46E5", clientId: n.ref_id });
      } else {
        onNavigate("chat", { id: n.ref_id, name: n.title?.replace("💬 Nouveau message de ", "") || "Prestataire", avatar: "👤", color: "#4F46E5" });
      }
    } else if (n.type === "mission") {
      // Mission acceptée, assignée, en cours, terminée → aller directement à l'écran missions
      onNavigate(isPresta ? "p_missions" : "mission_history", n.ref_id ? { openMissionId: n.ref_id } : undefined);
    } else if (n.type === "prestation") {
      onNavigate(isPresta ? "p_missions" : "mission_history");
    } else if (n.type === "system") {
      // Une notification « système » sans référence n'a pas de destination.
      // Elle envoyait le client vers l'écran de RECHERCHE : on touchait
      // « Proposition de résolution » et on atterrissait sur la liste des
      // prestataires, sans rapport avec le litige. Les notifications de litige
      // portent désormais `type: "mission"` et la référence de la prestation ;
      // celles qui n'ont vraiment rien à ouvrir ne déplacent plus personne.
      if (isPresta) onNavigate("p_missions");
    } else if (n.type === "cashback") {
      onNavigate(isPresta ? "p_home" : "cashback");
    }
  };

  return (
    <div style={{ minHeight:"100%", background:`linear-gradient(180deg,#0A1628,#0D1B3E)`, paddingBottom:40 }}>
      <div style={{ background:"linear-gradient(135deg,#0A1628,#162547)", borderBottom:`1px solid ${C.border}`, padding:"52px 22px 20px" }}>
        <button onClick={onBack} style={{ background:"transparent", border:"none", color:C.textSub, cursor:"pointer", fontSize:13, marginBottom:14 }}>← Retour</button>
        <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center" }}>
          <div>
            <h2 style={{ color:C.text, fontSize:22, fontWeight:700, margin:0, fontFamily:font.display }}>Notifications</h2>
            {unread > 0 && <p style={{ color:C.textSub, fontSize:12, margin:"4px 0 0" }}>{unread} non lue{unread>1?"s":""}</p>}
          </div>
          {unread > 0 && (
            <button onClick={markAllRead} style={{ background:"transparent", border:`1px solid ${C.border}`, borderRadius:10, padding:"6px 12px", color:C.textSub, cursor:"pointer", fontSize:12, fontFamily:"inherit" }}>
              Tout marquer lu
            </button>
          )}
        </div>
      </div>

      <div style={{ padding:"16px 18px" }}>
        {loading && <div style={{ textAlign:"center", color:C.textSub, padding:40 }}>Chargement…</div>}
        {!loading && notifs.length===0 && (
          <div style={{ textAlign:"center", color:C.textSub, padding:40 }}>
            <div style={{ fontSize:40, marginBottom:12 }}>🔔</div>
            <div>Aucune notification pour l'instant</div>
          </div>
        )}
        {notifs.map(n => {
          const color = NOTIF_COLORS[n.type] || C.textMuted;
          const icon  = NOTIF_ICONS[n.type]  || "🔔";
          return (
            <div key={n.id} onClick={()=>handleNotifClick(n)} style={{
              background: n.read ? "#0D1B3E" : `${color}12`,
              border: `1px solid ${n.read ? C.border : color+"35"}`,
              borderRadius:r, padding:"14px 15px", marginBottom:8,
              cursor:"pointer", display:"flex", gap:12, alignItems:"flex-start",
              transition:"all 0.2s", position:"relative",
            }}>
              {!n.read && <div style={{ position:"absolute", top:14, right:14, width:8, height:8, borderRadius:"50%", background:color, boxShadow:`0 0 6px ${color}` }} />}
              <div style={{ width:40, height:40, borderRadius:12, background:`${color}20`, display:"flex", alignItems:"center", justifyContent:"center", fontSize:20, flexShrink:0 }}>{icon}</div>
              <div style={{ flex:1, paddingRight:16 }}>
                <div style={{ fontWeight:n.read?600:700, color:C.text, fontSize:13, marginBottom:3 }}>{n.title}</div>
                <div style={{ color:C.textSub, fontSize:12, lineHeight:1.5 }}>{n.body}</div>
                <div style={{ color:C.textMuted, fontSize:10, marginTop:5 }}>{timeAgo(n.created_at)}</div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function MissionTimeline({ status="in_progress" }) {
  const steps = [
    { id:"booked",    label:"Réservé",       icon:"📋", desc:"Prestation confirmée"          },
    { id:"signed",    label:"Contrat signé", icon:"✍️", desc:"Les deux parties ont signé" },
    { id:"enroute",   label:"En route",      icon:"🚗", desc:"Le prestataire arrive"       },
    { id:"in_progress",label:"En cours",    icon:"🔄", desc:"Prestation en cours"            },
    { id:"done",      label:"Terminé",       icon:"✅", desc:"Prestation effectuée"           },
    { id:"paid",      label:"Payé",          icon:"💶", desc:"Paiement libéré"             },
  ];
  const activeIdx = steps.findIndex(s=>s.id===status);

  return (
    <div style={{ padding:"16px 0" }}>
      {steps.map((s,i) => {
        const done    = i < activeIdx;
        const active  = i === activeIdx;
        const pending = i > activeIdx;
        return (
          <div key={s.id} style={{ display:"flex", gap:12, marginBottom: i<steps.length-1?0:0, position:"relative" }}>
            {/* Vertical line */}
            {i < steps.length-1 && (
              <div style={{ position:"absolute", left:19, top:40, width:2, height:28, background: done?C.violet:C.border, borderRadius:1, transition:"background 0.3s" }} />
            )}
            <div style={{ width:40, height:40, borderRadius:"50%", flexShrink:0, display:"flex", alignItems:"center", justifyContent:"center", fontSize:18,
              background: active ? C.violet : done ? `${C.violet}30` : C.bgSurface,
              border: `2px solid ${active ? C.violet : done ? C.violet+"60" : C.border}`,
              boxShadow: active ? `0 0 16px ${C.violet}55` : "none",
              transition:"all 0.3s",
            }}>
              {done ? "✓" : s.icon}
            </div>
            <div style={{ paddingBottom:28, flex:1 }}>
              <div style={{ fontWeight: active?700:600, color: active?C.text:done?C.textSub:C.textMuted, fontSize:13 }}>{s.label}</div>
              <div style={{ color:C.textMuted, fontSize:11, marginTop:2 }}>{s.desc}</div>
            </div>
          </div>
        );
      })}
    </div>
  );
}

export function RatingScreen({ provider, missionId, onSubmit, onBack }) {
  if (!provider) return <div style={{ padding:40, textAlign:"center", color:C.textSub }}><button onClick={onBack} style={{ background:"transparent", border:"none", color:C.textSub, cursor:"pointer", fontSize:13, display:"block", marginBottom:16 }}>← Retour</button>Prestataire introuvable.</div>;
  const p = provider;
  const [rating, setRating] = useState(0);
  const [hover, setHover] = useState(0);
  const [comment, setComment] = useState("");
  const [tags, setTags] = useState([]);
  const [submitted, setSubmitted] = useState(false);
  const [saving, setSaving] = useState(false);
  const [ratingError, setRatingError] = useState(null);
  const [userId, setUserId] = useState(null);

  useEffect(() => {
    supabase.auth.getUser().then(({ data }) => setUserId(data?.user?.id || null));
  }, []);

  const TAGS_POS = ["Ponctuel","Efficace","Professionnel","Communicatif","Excellent travail","Je recommande"];
  const TAGS_NEG = ["En retard","Qualité insuffisante","Communication difficile"];

  if(submitted) return (
    <div style={{ minHeight:"100%", background:`linear-gradient(160deg,${C.violet}33,#0A1628)`, display:"flex", flexDirection:"column", alignItems:"center", justifyContent:"center", padding:32, textAlign:"center" }}>
      <div style={{ fontSize:72, marginBottom:16 }}>⭐</div>
      <h2 style={{ color:C.text, fontSize:24, fontWeight:700, margin:"0 0 10px", fontFamily:font.display }}>Merci pour votre avis !</h2>
      <p style={{ color:C.textSub, fontSize:14, lineHeight:1.8, maxWidth:280, margin:"0 auto 28px" }}>Votre note de <strong style={{ color:C.accentGold }}>{"★".repeat(rating)}</strong> a été publiée sur le profil de <strong style={{ color:C.text }}>{p.name}</strong>.</p>
      <Btn full onClick={onSubmit}>Retour à l'accueil</Btn>
    </div>
  );

  return (
    <div style={{ minHeight:"100%", background:`linear-gradient(180deg,#0A1628,#0D1B3E)`, paddingBottom:40 }}>
      <div style={{ background:"linear-gradient(135deg,#0A1628,#162547)", borderBottom:`1px solid ${C.border}`, padding:"52px 22px 24px" }}>
        <button onClick={onBack} style={{ background:"transparent", border:"none", color:C.textSub, cursor:"pointer", fontSize:13, marginBottom:14 }}>← Retour</button>
        <h2 style={{ color:C.text, fontSize:22, fontWeight:700, margin:0, fontFamily:font.display }}>Noter la prestation</h2>
        <p style={{ color:C.textSub, fontSize:13, margin:"6px 0 0" }}>Votre avis aide la communauté ALANE</p>
      </div>

      <div style={{ padding:"22px 18px" }}>
        {/* Carte prestataire */}
        <div style={{ background:"#0D1B3E", border:`1px solid ${C.border}`, borderRadius:r, padding:"16px", marginBottom:20, display:"flex", gap:12, alignItems:"center" }}>
          <div style={{ width:52, height:52, borderRadius:r, background:`${p.color}22`, display:"flex", alignItems:"center", justifyContent:"center", fontSize:26 }}>{p.avatar}</div>
          <div>
            <div style={{ fontWeight:700, color:C.text, fontSize:15 }}>{p.name}</div>
            <div style={{ color:C.textSub, fontSize:12, marginTop:2 }}>{p.jobTitle || p.role}</div>
          </div>
        </div>

        {/* Étoiles géantes */}
        <div style={{ textAlign:"center", marginBottom:24 }}>
          <p style={{ color:C.textSub, fontSize:13, marginBottom:14, letterSpacing:0.3 }}>Comment s'est passée la prestation ?</p>
          <div style={{ display:"flex", gap:10, justifyContent:"center", marginBottom:10 }}>
            {[1,2,3,4,5].map(i => (
              <span key={i}
                onClick={()=>setRating(i)}
                onMouseEnter={()=>setHover(i)}
                onMouseLeave={()=>setHover(0)}
                style={{
                  fontSize:44, cursor:"pointer",
                  color: i<=(hover||rating) ? C.accentGold : "rgba(255,255,255,0.12)",
                  transition:"all 0.15s",
                  transform: i<=(hover||rating) ? "scale(1.15)" : "scale(1)",
                  display:"inline-block",
                }}>★</span>
            ))}
          </div>
          {rating > 0 && (
            <p style={{ color:C.accentGold, fontSize:13, fontWeight:700 }}>
              {["","😞 Très décevant","😕 Décevant","😐 Correct","😊 Bien","🤩 Excellent !"][rating]}
            </p>
          )}
        </div>

        {/* Tags */}
        {rating > 0 && (
          <div style={{ marginBottom:20 }}>
            <p style={{ color:C.textSub, fontSize:12, marginBottom:10, letterSpacing:0.5, textTransform:"uppercase" }}>Points forts</p>
            <div style={{ display:"flex", flexWrap:"wrap", gap:8 }}>
              {(rating >= 3 ? TAGS_POS : TAGS_NEG).map(t => (
                <button key={t} onClick={()=>setTags(ts=>ts.includes(t)?ts.filter(x=>x!==t):[...ts,t])} style={{
                  padding:"7px 14px", borderRadius:100, fontSize:12, fontWeight:600, cursor:"pointer", fontFamily:"inherit",
                  background: tags.includes(t) ? C.violet : "rgba(255,255,255,0.06)",
                  color: tags.includes(t) ? C.white : C.textSub,
                  border: `1px solid ${tags.includes(t) ? C.violet : C.border}`,
                  transition:"all 0.2s",
                }}>{t}</button>
              ))}
            </div>
          </div>
        )}

        {/* Commentaire */}
        <div style={{ marginBottom:20 }}>
          <label style={{ display:"block", color:C.textSub, fontSize:11, letterSpacing:0.8, textTransform:"uppercase", marginBottom:8, fontWeight:600 }}>Commentaire (optionnel)</label>
          <textarea
            value={comment}
            onChange={e=>setComment(e.target.value)}
            placeholder="Décrivez votre expérience avec ce prestataire…"
            style={{ width:"100%", padding:"13px 15px", borderRadius:r, border:`1px solid ${C.border}`, fontSize:13, fontFamily:"inherit", resize:"none", height:90, boxSizing:"border-box", outline:"none", background:"#112240", color:C.text, lineHeight:1.6 }}
          />
        </div>

        <Btn full disabled={rating===0||saving} onClick={async()=>{
          setSaving(true);
          setRatingError(null);
          try {
            // L'avis part par le serveur : le contrôle d'éligibilité se faisait ici,
            // dans le navigateur, donc contournable — et la note pilote le classement
            // du catalogue. Le destinataire est déduit de la prestation côté serveur.
            if (!missionId) {
              setRatingError("Prestation introuvable — revenez à votre historique pour déposer votre avis.");
              setSaving(false); return;
            }
            const { data: sdR } = await supabase.auth.getSession();
            const rR = await fetch("/api/missions", {
              method: "POST",
              headers: { "Content-Type": "application/json", "Authorization": `Bearer ${sdR?.session?.access_token || ""}` },
              body: JSON.stringify({ action: "submit_rating", mission_id: missionId, rating, comment: comment.trim() || null, tags }),
            });
            if (!rR.ok) {
              const jR = await rR.json().catch(() => ({}));
              // Le motif du serveur était remplacé par un message générique : le client
              // ne savait pas s'il avait déjà noté, ou si la prestation n'était pas finie.
              setRatingError(jR.error || `Erreur ${rR.status} — réessayez.`);
              setSaving(false); return;
            }
          } catch(e) {
            console.error("[avis] dépôt impossible :", e?.message);
            setRatingError(e?.message || "Erreur réseau — réessayez.");
            setSaving(false);
            return;
          }
          setSaving(false);
          setSubmitted(true);
        }} style={{ fontSize:15, padding:"16px" }}>
          {saving ? "Envoi…" : "⭐ Publier mon avis"}
        </Btn>
        {ratingError && <p style={{ textAlign:"center", color:"#FF6B6B", fontSize:13, marginTop:10, fontWeight:600 }}>{ratingError}</p>}
        {rating===0 && !ratingError && <p style={{ textAlign:"center", color:C.textMuted, fontSize:12, marginTop:8 }}>Sélectionnez une note pour continuer</p>}
      </div>
    </div>
  );
}

export function DocUploadScreen({ onBack }) {
  const DOC_DEFS = [
    { id:"photo",    label:"Photo de profil",              icon:"📸", required:true,  accept:"image/*" },
    { id:"kbis",     label:"Extrait KBIS / Avis INSEE",    icon:"📋", required:true  },
    { id:"urssaf",   label:"Attestation URSSAF",           icon:"🏛️", required:true  },
    { id:"cni",      label:"Pièce d’identité",             icon:"🪪", required:true  },
    { id:"domicile", label:"Justificatif de domicile",     icon:"🏠", required:true  },
    { id:"rib",      label:"RIB / IBAN",                   icon:"💳", required:true  },
    { id:"rc_pro",   label:"Attestation RC Pro",           icon:"🛡️", required:true  },
    { id:"diplomes", label:"Diplômes & Certifications",    icon:"🎓", required:false },
  ];

  const [userId, setUserId]   = useState(null);
  const [dbDocs, setDbDocs]   = useState([]);  // [{type, storage_path, created_at}]
  const [uploading, setUploading] = useState(null);
  const [uploadOk, setUploadOk]   = useState(null);
  const [uploadErr, setUploadErr] = useState(null);
  const fileRefs = useRef({});
  const cachedTokenRef = useRef(null);

  useEffect(() => {
    const rawSess = getRawSession();
    const u = rawSess?.user; if(!u) return;
    setUserId(u.id);
    getValidAccessToken().then(t => { cachedTokenRef.current = t; });
    (async () => {
      const { data: rows } = await supabase.from("documents").select("type,storage_path,created_at").eq("prestataire_id", u.id);
      const current = rows || [];
      const existingTypes = new Set(current.map(r=>r.type));
      // Réessayer les inserts en attente (annulés par iOS)
      try {
        const pending = JSON.parse(localStorage.getItem(PENDING_DOCS_KEY)||'[]');
        const mine = pending.filter(e=>e.uid===u.id && !existingTypes.has(e.type));
        if (mine.length) {
          // La ligne est écrite par le serveur (src/lib/documents.js) : l'upsert
          // du navigateur était refusé par la base.
          const now = new Date().toISOString();
          const done = [];
          for (const e of mine) {
            try { await enregistrerDocument(e.type); done.push(e.sp); current.push({ type:e.type, storage_path:e.sp, created_at:now }); }
            catch (err) { console.error(`[documents] réessai de ${e.type} sans succès :`, err.message); }
          }
          if (done.length) localStorage.setItem(PENDING_DOCS_KEY, JSON.stringify(pending.filter(e=>!done.includes(e.sp))));
        }
      } catch {}
      setDbDocs(current);
    })();
  }, []);

  const handleUpload = (docId) => {
    getValidAccessToken().then(t => { cachedTokenRef.current = t; });
    const input = fileRefs.current[docId];
    if(input) input.click();
  };

  const handleFileChange = async (docId, e) => {
    const file = e.target.files?.[0]; if(!file||!userId) return;
    // Formats du bucket `Documents` : le WebP y est refusé.
    const allowedImages = ["image/jpeg","image/png"];
    const allowedAll = ["application/pdf",...allowedImages];
    const allowed = docId === "photo" ? allowedImages : allowedAll;
    if(!allowed.includes(file.type)){ showToast(docId==="photo" ? "Format invalide. Utilisez JPG ou PNG." : "Format invalide. Utilisez PDF, JPG ou PNG."); e.target.value=""; return; }
    if(file.size > 10*1024*1024){ showToast("Fichier trop lourd (max 10 Mo)."); e.target.value=""; return; }

    const at = cachedTokenRef.current || getRawSession()?.access_token || "";
    if(!at){ showToast("Session expirée — reconnectez-vous."); e.target.value=""; return; }

    const SB_URL = import.meta.env.VITE_SUPABASE_URL;
    const SB_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY;
    // Nom stable par (prestataire, type) — le remplacement écrase, pas d'accumulation
    const storagePath = `${userId}/${docId}`;
    const now = new Date().toISOString();

    try {
      const p = JSON.parse(localStorage.getItem(PENDING_DOCS_KEY)||'[]');
      p.push({ uid: userId, type: docId, sp: storagePath });
      localStorage.setItem(PENDING_DOCS_KEY, JSON.stringify(p));
    } catch {}

    setUploading(docId); setUploadOk(null); setUploadErr(null);
    try {
      const upRes = await fetch(`${SB_URL}/storage/v1/object/Documents/${storagePath}`, {
          method: "POST",
          headers: { "Authorization": `Bearer ${at}`, "apikey": SB_KEY, "x-upsert": "true", "Content-Type": file.type || "application/octet-stream" },
          body: file,
        });
      if (!upRes.ok) {
        const err = await upRes.json().catch(() => ({}));
        throw new Error("Erreur upload: " + (err.message || err.error || upRes.status));
      }
      // Le fichier est arrivé : la ligne en base est écrite par le serveur. Elle
      // l'était ici, en parallèle, par un upsert que la base refusait — et
      // l'écran affichait « Envoyé » quand même, sans regarder la réponse.
      await enregistrerDocument(docId);
      try {
        const p = JSON.parse(localStorage.getItem(PENDING_DOCS_KEY)||'[]');
        localStorage.setItem(PENDING_DOCS_KEY, JSON.stringify(p.filter(e=>e.sp!==storagePath)));
      } catch { /* localStorage indisponible (Safari privé) : rien à nettoyer */ }
      setDbDocs(prev => [...prev.filter(d=>d.type!==docId), { type:docId, storage_path:storagePath, created_at:now }]);
      setUploadOk(docId);
      setTimeout(()=>setUploadOk(null), 3000);
    } catch(err) {
      if (!err?.message?.includes("Load failed") && !err?.message?.includes("Failed to fetch")) {
        setUploadErr(err?.message || "Erreur réseau. Vérifiez votre connexion.");
        setTimeout(() => setUploadErr(null), 5000);
      } else {
        setDbDocs(prev => [...prev.filter(d=>d.type!==docId), { type:docId, storage_path:storagePath, created_at:now }]);
      }
    }
    setUploading(null);
    e.target.value = "";
  };

  const docs = DOC_DEFS.map(def => {
    const saved = dbDocs.find(d=>d.type===def.id);
    return {
      ...def,
      status: saved ? "valid" : "missing",
      info:   saved ? `Envoyé le ${new Date(saved.created_at).toLocaleDateString("fr-FR")}` : (def.required ? "Document requis" : "Recommandé"),
    };
  });

  const statusColors = { valid:C.success, missing:C.accent };
  const statusLabels = { valid:"✓ Envoyé", missing:"Manquant" };

  const handleUploadLegacy = (id) => handleUpload(id);

  const valid   = docs.filter(d=>d.status==="valid").length;
  const total   = docs.length;
  const pct     = Math.round((valid/total)*100);

  return (
    <div style={{ minHeight:"100%", background:`linear-gradient(180deg,#0A1628,#0D1B3E)`, paddingBottom:40 }}>
      <div style={{ background:"linear-gradient(135deg,#0A1628,#162547)", borderBottom:`1px solid ${C.border}`, padding:"52px 22px 24px" }}>
        <button onClick={onBack} style={{ background:"transparent", border:"none", color:C.textSub, cursor:"pointer", fontSize:13, marginBottom:14 }}>← Retour</button>
        <h2 style={{ color:C.text, fontSize:22, fontWeight:700, margin:0, fontFamily:font.display }}>Mes documents</h2>
        <p style={{ color:C.textSub, fontSize:13, margin:"6px 0 0" }}>Maintenez vos documents à jour pour rester actif</p>
      </div>

      <div style={{ padding:"20px 18px" }}>
        {/* Progression */}
        <div style={{ background:"#0D1B3E", border:`1px solid ${C.border}`, borderRadius:r, padding:"16px", marginBottom:16 }}>
          <div style={{ display:"flex", justifyContent:"space-between", marginBottom:10 }}>
            <span style={{ fontWeight:700, color:C.text, fontSize:14 }}>Dossier complet</span>
            <span style={{ fontWeight:800, color: pct===100?C.success:C.accentGold, fontSize:14 }}>{pct}%</span>
          </div>
          <div style={{ height:6, background:C.bgSurface, borderRadius:3, overflow:"hidden" }}>
            <div style={{ height:"100%", width:`${pct}%`, background:`linear-gradient(90deg,${C.violet},${C.success})`, borderRadius:3, transition:"width 0.5s" }} />
          </div>
          <p style={{ color:C.textMuted, fontSize:11, marginTop:8 }}>{valid}/{total} documents validés</p>
        </div>

        {/* Inputs fichiers cachés */}
        {DOC_DEFS.map(def => (
          <input key={def.id} type="file" accept={def.accept || ".pdf,.jpg,.jpeg,.png"} ref={el=>fileRefs.current[def.id]=el}
            onChange={e=>handleFileChange(def.id,e)} style={{ display:"none" }} />
        ))}

        {/* Liste documents */}
        {docs.map((d,i) => (
          <div key={d.id} style={{ background:"#0D1B3E", border:`1px solid ${d.status==="valid" ? C.border : statusColors[d.status]+"40"}`, borderRadius:r, padding:"14px 15px", marginBottom:10, display:"flex", gap:12, alignItems:"center" }}>
            <div style={{ width:42, height:42, borderRadius:12, background:`${statusColors[d.status]}18`, display:"flex", alignItems:"center", justifyContent:"center", fontSize:20, flexShrink:0 }}>{d.icon}</div>
            <div style={{ flex:1 }}>
              <div style={{ fontWeight:600, color:C.text, fontSize:13, marginBottom:2 }}>{d.label}</div>
              <div style={{ color:C.textMuted, fontSize:11 }}>{d.info}</div>
            </div>
            <div style={{ display:"flex", flexDirection:"column", alignItems:"flex-end", gap:6 }}>
              <Badge color={statusColors[d.status]} small>{uploadOk===d.id?"✅ Envoyé !":statusLabels[d.status]}</Badge>
              <button onClick={()=>handleUploadLegacy(d.id)} disabled={uploading===d.id}
                style={{ background:d.status==="valid"?"rgba(255,255,255,0.08)":C.violet, border:"none", borderRadius:8, padding:"5px 12px", color:C.white, fontSize:11, fontWeight:700, cursor:"pointer", fontFamily:"inherit", opacity:uploading===d.id?0.6:1 }}>
                {uploading===d.id?"⏳…":d.status==="valid"?"🔄 Remplacer":"📤 Charger"}
              </button>
            </div>
          </div>
        ))}

        {uploadErr && (
          <div style={{ background:"rgba(231,76,60,0.15)", border:"1px solid rgba(231,76,60,0.4)", borderRadius:r, padding:"10px 14px", marginBottom:10, fontSize:13, color:"#FF6B6B", fontWeight:600 }}>
            ❌ {uploadErr}
          </div>
        )}
        <div style={{ background:`${C.violet}12`, border:`1px solid ${C.violet}30`, borderRadius:r, padding:"12px 14px", marginTop:8, fontSize:12, color:C.textSub, lineHeight:1.6 }}>
          💡 Les documents sont vérifiés par notre équipe sous <strong style={{ color:C.text }}>48 h ouvrées</strong>. Formats acceptés : PDF, JPG, PNG.
        </div>
      </div>
    </div>
  );
}

export function ClientProDocScreen({ onBack }) {
  const DOC_DEFS = DOCS_REQUIS_CLIENT_PRO;

  const [userId, setUserId]   = useState(null);
  const [dbDocs, setDbDocs]   = useState([]);
  const [uploading, setUploading] = useState(null);
  const [uploadOk, setUploadOk]   = useState(null);
  const [uploadErr, setUploadErr] = useState(null);
  const fileRefs = useRef({});
  const cachedTokenRef = useRef(null);

  useEffect(() => {
    const rawSess = getRawSession();
    const u = rawSess?.user; if(!u) return;
    setUserId(u.id);
    getValidAccessToken().then(t => { cachedTokenRef.current = t; });
    (async () => {
      const { data: rows } = await supabase.from("documents").select("type,storage_path,created_at").eq("prestataire_id", u.id);
      const current = rows || [];
      const existingTypes = new Set(current.map(r=>r.type));
      try {
        const pending = JSON.parse(localStorage.getItem(PENDING_DOCS_KEY)||'[]');
        const mine = pending.filter(e=>e.uid===u.id && !existingTypes.has(e.type));
        if (mine.length) {
          // La ligne est écrite par le serveur (src/lib/documents.js) : l'upsert
          // du navigateur était refusé par la base.
          const now = new Date().toISOString();
          const done = [];
          for (const e of mine) {
            try { await enregistrerDocument(e.type); done.push(e.sp); current.push({ type:e.type, storage_path:e.sp, created_at:now }); }
            catch (err) { console.error(`[documents] réessai de ${e.type} sans succès :`, err.message); }
          }
          if (done.length) localStorage.setItem(PENDING_DOCS_KEY, JSON.stringify(pending.filter(e=>!done.includes(e.sp))));
        }
      } catch {}
      setDbDocs(current);
    })();
  }, []);

  const handleUpload = (docId) => {
    getValidAccessToken().then(t => { cachedTokenRef.current = t; });
    const input = fileRefs.current[docId]; if(input) input.click();
  };

  const handleFileChange = async (docId, e) => {
    const file = e.target.files?.[0]; if(!file||!userId) return;
    const allowedAll = ["application/pdf","image/jpeg","image/png"];
    if(!allowedAll.includes(file.type)){ showToast("Format invalide. Utilisez PDF, JPG ou PNG."); e.target.value=""; return; }
    if(file.size > 10*1024*1024){ showToast("Fichier trop lourd (max 10 Mo)."); e.target.value=""; return; }

    const at = cachedTokenRef.current || getRawSession()?.access_token || "";
    if(!at){ showToast("Session expirée — reconnectez-vous."); e.target.value=""; return; }

    const SB_URL = import.meta.env.VITE_SUPABASE_URL;
    const SB_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY;
    // Nom stable par (prestataire, type) — le remplacement écrase, pas d'accumulation
    const storagePath = `${userId}/${docId}`;
    const now = new Date().toISOString();

    try {
      const p = JSON.parse(localStorage.getItem(PENDING_DOCS_KEY)||'[]');
      p.push({ uid: userId, type: docId, sp: storagePath });
      localStorage.setItem(PENDING_DOCS_KEY, JSON.stringify(p));
    } catch {}

    setUploading(docId); setUploadOk(null); setUploadErr(null);
    try {
      const upRes = await fetch(`${SB_URL}/storage/v1/object/Documents/${storagePath}`, {
          method: "POST",
          headers: { "Authorization": `Bearer ${at}`, "apikey": SB_KEY, "x-upsert": "true", "Content-Type": file.type || "application/octet-stream" },
          body: file,
        });
      if (!upRes.ok) {
        const err = await upRes.json().catch(() => ({}));
        throw new Error("Erreur upload: " + (err.message || err.error || upRes.status));
      }
      // Le fichier est arrivé : la ligne en base est écrite par le serveur. Elle
      // l'était ici, en parallèle, par un upsert que la base refusait — et
      // l'écran affichait « Envoyé » quand même, sans regarder la réponse.
      await enregistrerDocument(docId);
      try {
        const p = JSON.parse(localStorage.getItem(PENDING_DOCS_KEY)||'[]');
        localStorage.setItem(PENDING_DOCS_KEY, JSON.stringify(p.filter(e=>e.sp!==storagePath)));
      } catch { /* localStorage indisponible (Safari privé) : rien à nettoyer */ }
      setDbDocs(prev => [...prev.filter(d=>d.type!==docId), { type:docId, storage_path:storagePath, created_at:now }]);
      setUploadOk(docId);
      setTimeout(()=>setUploadOk(null), 3000);
    } catch(err) {
      if (!err?.message?.includes("Load failed") && !err?.message?.includes("Failed to fetch")) {
        setUploadErr(err?.message || "Erreur réseau. Vérifiez votre connexion.");
        setTimeout(() => setUploadErr(null), 5000);
      } else {
        setDbDocs(prev => [...prev.filter(d=>d.type!==docId), { type:docId, storage_path:storagePath, created_at:now }]);
      }
    }
    setUploading(null);
    e.target.value = "";
  };

  const docs = DOC_DEFS.map(def => {
    const saved = dbDocs.find(d=>d.type===def.id);
    return { ...def, status:saved?"valid":"missing", info:saved?`Envoyé le ${new Date(saved.created_at).toLocaleDateString("fr-FR")}`:def.info };
  });

  const valid = docs.filter(d=>d.status==="valid").length;
  const pct   = Math.round((valid/docs.length)*100);

  return (
    <div style={{ minHeight:"100%", background:`linear-gradient(180deg,#0A1628,#0D1B3E)`, paddingBottom:40 }}>
      <div style={{ background:"linear-gradient(135deg,#0A1628,#162547)", borderBottom:`1px solid ${C.border}`, padding:"52px 22px 24px" }}>
        <button onClick={onBack} style={{ background:"transparent", border:"none", color:C.textSub, cursor:"pointer", fontSize:13, marginBottom:14 }}>← Retour</button>
        <h2 style={{ color:C.text, fontSize:22, fontWeight:700, margin:0, fontFamily:font.display }}>Documents entreprise</h2>
        <p style={{ color:C.textSub, fontSize:13, margin:"6px 0 0" }}>Documents requis pour les clients professionnels</p>
      </div>

      <div style={{ padding:"20px 18px" }}>
        <div style={{ background:"#0D1B3E", border:`1px solid ${C.border}`, borderRadius:r, padding:"16px", marginBottom:16 }}>
          <div style={{ display:"flex", justifyContent:"space-between", marginBottom:10 }}>
            <span style={{ fontWeight:700, color:C.text, fontSize:14 }}>Dossier complet</span>
            <span style={{ fontWeight:800, color:pct===100?C.success:C.accentGold, fontSize:14 }}>{pct}%</span>
          </div>
          <div style={{ height:6, background:C.bgSurface||"#162547", borderRadius:3, overflow:"hidden" }}>
            <div style={{ height:"100%", width:`${pct}%`, background:`linear-gradient(90deg,${C.violet},${C.success})`, borderRadius:3, transition:"width 0.5s" }} />
          </div>
          <p style={{ color:C.textMuted, fontSize:11, marginTop:8 }}>{valid}/{docs.length} documents fournis</p>
        </div>

        {DOC_DEFS.map(def => (
          <input key={def.id} type="file" accept=".pdf,.jpg,.jpeg,.png" ref={el=>fileRefs.current[def.id]=el}
            onChange={e=>handleFileChange(def.id,e)} style={{ display:"none" }} />
        ))}

        {uploadErr && (
          <div style={{ background:"rgba(231,76,60,0.15)", border:"1px solid rgba(231,76,60,0.4)", borderRadius:r, padding:"10px 14px", marginBottom:10, fontSize:13, color:"#FF6B6B", fontWeight:600 }}>
            ❌ {uploadErr}
          </div>
        )}

        {docs.map(d => (
          <div key={d.id} style={{ background:"#0D1B3E", border:`1px solid ${d.status==="valid"?C.border:"#F0B42940"}`, borderRadius:r, padding:"14px 15px", marginBottom:10, display:"flex", gap:12, alignItems:"center" }}>
            <div style={{ width:42, height:42, borderRadius:12, background:d.status==="valid"?"rgba(34,197,94,0.15)":"rgba(240,180,41,0.12)", display:"flex", alignItems:"center", justifyContent:"center", fontSize:20, flexShrink:0 }}>{d.icon}</div>
            <div style={{ flex:1 }}>
              <div style={{ fontWeight:600, color:C.text, fontSize:13, marginBottom:2 }}>{d.label}</div>
              <div style={{ color:C.textMuted, fontSize:11 }}>{d.info}</div>
            </div>
            <div style={{ display:"flex", flexDirection:"column", alignItems:"flex-end", gap:6 }}>
              <Badge color={d.status==="valid"?C.success:C.accentGold} small>{uploadOk===d.id?"✅ Envoyé !":d.status==="valid"?"✓ Envoyé":"Manquant"}</Badge>
              <button onClick={()=>handleUpload(d.id)} disabled={uploading===d.id}
                style={{ background:d.status==="valid"?"rgba(255,255,255,0.08)":C.violet, border:"none", borderRadius:8, padding:"5px 12px", color:C.white, fontSize:11, fontWeight:700, cursor:"pointer", fontFamily:"inherit", opacity:uploading===d.id?0.6:1 }}>
                {uploading===d.id?"⏳…":d.status==="valid"?"🔄 Remplacer":"📤 Charger"}
              </button>
            </div>
          </div>
        ))}

        <div style={{ background:`${C.violet}12`, border:`1px solid ${C.violet}30`, borderRadius:r, padding:"12px 14px", marginTop:8, fontSize:12, color:C.textSub, lineHeight:1.6 }}>
          💡 Les documents sont vérifiés par notre équipe sous <strong style={{ color:C.text }}>48 h ouvrées</strong>. Formats acceptés : PDF, JPG, PNG.
        </div>
      </div>
    </div>
  );
}

export function AbonnementPrestaScreen({ onBack }) {
  const [current,setCurrent]=useState("free");
  const [billing,setBilling]=useState("monthly");
  const [saving,setSaving]=useState(false);
  const [missionsUsed,setMissionsUsed]=useState(0);
  const [pendingPlan,setPendingPlan]=useState(null);
  const [endDate,setEndDate]=useState(null);
  const [planLimits,setPlanLimits]=useState(null);
  const [subPrices,setSubPrices]=useState(null);
  const [launchActive,setLaunchActive]=useState(false);
  const [hasStripeCustomer,setHasStripeCustomer]=useState(false);
  const [portalLoading,setPortalLoading]=useState(false);
  const [cancelLoading,setCancelLoading]=useState(false);
  const [cancelDone,setCancelDone]=useState(null); // ISO date fin de période

  useEffect(()=>{
    supabase.auth.getUser().then(async ({data})=>{
      const u=data?.user; if(!u) return;
      setCurrent(u.user_metadata?.plan_abonnement||"free");
      setEndDate(u.user_metadata?.subscription_end_date||null);
      const now = new Date();
      const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1).toISOString();
      supabase.from("missions").select("id",{count:"exact",head:true})
        .eq("prestataire_id",u.id).gte("created_at",startOfMonth)
        .then(({count})=>{ if(count!=null) setMissionsUsed(count); });
      // Check if user has a Stripe customer (to show billing portal button)
      supabase.from("profiles").select("stripe_customer_id").eq("id",u.id).single()
        .then(({data:pd})=>{ if(pd?.stripe_customer_id) setHasStripeCustomer(true); });
    });
    supabase.from("platform_settings").select("value").eq("key","plan_limits").single()
      .then(({data})=>{ if(data?.value) setPlanLimits(data.value); });
    supabase.from("platform_settings").select("value").eq("key","subscription_prices").single()
      .then(({data})=>{ if(data?.value) setSubPrices(data.value); });
    // Le serveur décide : réglage ouvert ET places restantes (fetchOffreLancement).
    // Le réglage seul annonçait l'offre une fois les 100 places prises (étude
    // d'octobre 2026, constaté en recette).
    fetchOffreLancement().then(o => setLaunchActive(o.ouverte));
  },[]);

  const handleBillingPortal = async () => {
    setPortalLoading(true);
    try {
      const { data:sd } = await supabase.auth.getSession();
      const token = sd?.session?.access_token;
      const r = await fetch("/api/stripe-intent", {
        method:"POST",
        headers:{ "Content-Type":"application/json", ...(token?{"Authorization":`Bearer ${token}`}:{}) },
        body: JSON.stringify({ action: "billing_portal" }),
      });
      const d = await r.json();
      if(d.url) { window.location.href = d.url; return; }
      showToast(d.error || "Erreur lors de l'ouverture du portail");
    } catch { showToast("Erreur réseau"); }
    setPortalLoading(false);
  };

  const handleCancelSubscription = async () => {
    const confirmed = await showConfirm("Annuler l'abonnement ?", "Vous garderez l'accès jusqu'à la fin de la période payée. Aucun remboursement ne sera effectué. Confirmer l'annulation ?");
    if (!confirmed) return;
    setCancelLoading(true);
    try {
      const { data:sd } = await supabase.auth.getSession();
      const token = sd?.session?.access_token;
      const r = await fetch("/api/missions", {
        method:"POST",
        headers:{ "Content-Type":"application/json", ...(token?{"Authorization":`Bearer ${token}`}:{}) },
        body: JSON.stringify({ action:"cancel_subscription" }),
      });
      const d = await r.json();
      if (d.success) {
        setCancelDone(d.current_period_end);
        showToast("Abonnement annulé — accès conservé jusqu'à la fin de la période");
      } else {
        showToast(d.error || "Erreur lors de l'annulation");
      }
    } catch { showToast("Erreur réseau"); }
    setCancelLoading(false);
  };

  const effectivePlans = ABONNEMENTS_PRESTA.map(p => {
    const limit = planLimits?.[p.id];
    const monthlyPrice = subPrices?.[p.id]?.monthly;
    // Le prix annuel est celui réglé dans le back-office — c'est lui que le
    // contrôle compare au tarif Stripe réellement prélevé. À défaut, la règle
    // du prix mensuel moins 20 %.
    const prixMensuel = monthlyPrice != null ? Number(monthlyPrice) : p.price;
    const reglageAnnuel = Number(subPrices?.[p.id]?.yearly);
    const yearlyPrice = p.price === 0 ? 0 : (reglageAnnuel > 0 ? reglageAnnuel : prixAnnuel(prixMensuel));
    const features = [...p.features];
    if (limit != null) {
      if (p.id === "elite") {
        features[0] = limit >= 999 ? "Prestations illimitées" : `${limit} jours de prestation/mois`;
      } else {
        // Plus de mention « (10 pendant le lancement) » (14/10/2026) : l'offre
        // de lancement donne 8 prestations, aux 100 premiers validés seulement
        // (api/_offre.js), et la note de la carte le dit déjà.
        features[0] = `${limit} jour${limit > 1 ? "s" : ""} de prestation/mois`;
      }
    }
    return {
      ...p,
      ...(limit != null ? { prestations: limit } : {}),
      ...(monthlyPrice != null ? { price: monthlyPrice } : {}),
      yearlyPrice,
      features,
    };
  });

  // Le rang des formules, pour distinguer une montée d'une descente. Miroir de
  // `RANG` dans api/stripe-subscription.js.
  const RANG_PLANS = { free: 0, premium: 1, elite: 2 };

  const handleChangePlan = async (planId) => {
    if(planId === current) return;
    // Le retour au gratuit passait par une simple écriture dans le profil, sans
    // rien dire à Stripe : le prestataire s'affichait « Gratuit » et restait
    // prélevé tous les mois, indéfiniment. Il suit désormais le même chemin que
    // les autres changements, qui résilie réellement l'abonnement.
    setPendingPlan(planId);
  };
  const confirmChangePlan = async () => {
    if(!pendingPlan) return;
    setSaving(true);
    try {
      const { data:sd } = await supabase.auth.getSession();
      const token = sd?.session?.access_token;
      const r = await fetch("/api/stripe-subscription", {
        method:"POST",
        headers:{ "Content-Type":"application/json", ...(token?{"Authorization":`Bearer ${token}`}:{}) },
        body: JSON.stringify({ plan: pendingPlan, billing }),
      });
      const d = await r.json();
      if(d.url) {
        window.location.href = d.url;
        return;
      }
      // Changement sur un abonnement existant : pas de tunnel de paiement, tout
      // s'est joué côté Stripe. On dit ce qui a été fait — un prestataire qui
      // ne voit rien se passer recommence, et on ne sait plus où on en est.
      if(d.change) {
        // `differe` : le changement est PROGRAMMÉ, pas appliqué. Afficher la
        // nouvelle formule comme active ferait croire au prestataire qu'il a
        // déjà perdu la sienne — alors qu'il la garde jusqu'au terme payé.
        if(!d.differe) setCurrent(pendingPlan);
        setPendingPlan(null);
        setSaving(false);
        showToast(d.message || "Votre formule a été modifiée.", "success");
        return;
      }
      showToast(d.error || "Erreur Stripe");
    } catch(e) {
      showToast("Erreur lors de la redirection vers Stripe");
    }
    setSaving(false);
    setPendingPlan(null);
  };

  return (
    <div style={{ minHeight:"100%", background:C.bg, paddingBottom:40 }}>
      {pendingPlan && (
        <div style={{ position:"fixed", overflowY:"auto", inset:0, background:"rgba(0,0,0,0.7)", zIndex:200, display:"flex", alignItems:"safe center", justifyContent:"safe center", padding:24 }}>
          <div style={{ background:"#0D1B3E", borderRadius:20, padding:28, maxWidth:320, width:"100%", textAlign:"center" }}>
            <div style={{ fontSize:36, marginBottom:12 }}>🔄</div>
            <div style={{ fontWeight:800, color:C.text, fontSize:16, marginBottom:8 }}>Changer de plan ?</div>
            <div style={{ color:C.textSub, fontSize:13, marginBottom:20, lineHeight:1.6 }}>
              Passer au plan <strong style={{ color:C.violet }}>{effectivePlans.find(p=>p.id===pendingPlan)?.label}</strong> ?
              {/* Dire le sort de l'argent AVANT de confirmer : c'est la
                  question que se pose tout le monde à cet instant. */}
              {(effectivePlans.find(p=>p.id===pendingPlan)?.price === 0) ? (
                <span style={{ display:"block", marginTop:8, fontSize:12, color:C.textMuted }}>
                  Votre abonnement prendra fin à l'échéance de la période déjà réglée. Vous en gardez tous les avantages jusque-là, et rien ne vous sera prélevé ensuite.
                </span>
              ) : current !== "free" ? (
                // Monter et descendre ne se règlent pas pareil : le dire avant,
                // pas après. C'est la question que tout le monde se pose ici.
                (RANG_PLANS[pendingPlan] ?? 0) > (RANG_PLANS[current] ?? 0) ? (
                  <span style={{ display:"block", marginTop:8, fontSize:12, color:C.textMuted }}>
                    Votre abonnement actuel est modifié, pas doublé. Seule la différence vous est facturée, au prorata des jours restants de la période en cours (le mois, ou l'année pour un abonnement annuel).
                  </span>
                ) : (
                  <span style={{ display:"block", marginTop:8, fontSize:12, color:C.textMuted }}>
                    Vous gardez votre formule actuelle jusqu'au terme de la période déjà réglée : la nouvelle prendra effet à ce moment-là, et rien ne vous sera prélevé d'ici là.
                  </span>
                )
              ) : null}
            </div>
            <div style={{ display:"flex", gap:10 }}>
              <button onClick={()=>setPendingPlan(null)} style={{ flex:1, padding:"12px", borderRadius:12, border:`1px solid ${C.border}`, background:"transparent", color:C.textSub, cursor:"pointer", fontFamily:"inherit", fontWeight:600 }}>Annuler</button>
              <Btn onClick={confirmChangePlan} disabled={saving} style={{ flex:2 }}>{saving?"…":"Confirmer"}</Btn>
            </div>
          </div>
        </div>
      )}
      <div style={{ background:`linear-gradient(135deg,#0A1628,#162547)`, borderBottom:`1px solid ${C.border}`, padding:"52px 22px 24px" }}>
        <button onClick={onBack} style={{ background:"transparent", border:"none", color:C.textSub, cursor:"pointer", fontSize:13, marginBottom:14 }}>← Retour</button>
        <h2 style={{ color:C.text, fontSize:22, fontWeight:700, margin:"0 0 4px", fontFamily:font.display }}>Mon abonnement</h2>
        <p style={{ color:C.textSub, fontSize:13, margin:0 }}>Tarif transparent · prix affiché = prix réel</p>
        {endDate && current !== "free" && (
          <div style={{ marginTop:10, display:"flex", flexWrap:"wrap", gap:8, alignItems:"center" }}>
            <div style={{ display:"inline-flex", alignItems:"center", gap:6, background: new Date(endDate)<new Date() ? "rgba(242,94,94,0.15)" : "rgba(76,201,155,0.12)", border:`1px solid ${new Date(endDate)<new Date()?"#F25E5E44":"#4CC99B44"}`, borderRadius:8, padding:"5px 12px" }}>
              <span style={{ fontSize:11, color: new Date(endDate)<new Date() ? "#F25E5E" : C.success, fontWeight:600 }}>
                {new Date(endDate)<new Date() ? "⚠️ Expiré le " : "✓ Valide jusqu'au "}
                {new Date(endDate).toLocaleDateString("fr-FR",{day:"2-digit",month:"long",year:"numeric"})}
              </span>
            </div>
            {hasStripeCustomer && new Date(endDate)>=new Date() && (
              <div style={{ display:"inline-flex", alignItems:"center", gap:5, background:"rgba(124,111,224,0.15)", border:"1px solid rgba(124,111,224,0.4)", borderRadius:8, padding:"5px 10px" }}>
                <span style={{ fontSize:11, color:C.violetLight, fontWeight:600 }}>🔄 Renouvellement automatique</span>
              </div>
            )}
          </div>
        )}
        {hasStripeCustomer && (
          <button onClick={handleBillingPortal} disabled={portalLoading} style={{ marginTop:12, display:"inline-flex", alignItems:"center", gap:6, background:"transparent", border:`1px solid ${C.border}`, borderRadius:10, padding:"8px 14px", color:C.textSub, fontSize:12, fontWeight:600, cursor:portalLoading?"not-allowed":"pointer", fontFamily:"inherit" }}>
            {portalLoading ? "…" : "⚙️ Gérer la facturation"}
          </button>
        )}
        {hasStripeCustomer && current !== "free" && !cancelDone && (
          <button onClick={handleCancelSubscription} disabled={cancelLoading} style={{ marginTop:8, display:"inline-flex", alignItems:"center", gap:6, background:"rgba(242,94,94,0.08)", border:"1px solid rgba(242,94,94,0.35)", borderRadius:10, padding:"8px 14px", color:"#F25E5E", fontSize:12, fontWeight:600, cursor:cancelLoading?"not-allowed":"pointer", fontFamily:"inherit" }}>
            {cancelLoading ? "…" : "✕ Annuler mon abonnement"}
          </button>
        )}
        {cancelDone && (
          <div style={{ marginTop:8, display:"inline-flex", alignItems:"center", gap:6, background:"rgba(242,94,94,0.08)", border:"1px solid rgba(242,94,94,0.35)", borderRadius:10, padding:"8px 14px" }}>
            <span style={{ fontSize:12, color:"#F25E5E", fontWeight:600 }}>✓ Annulation programmée — accès jusqu'au {new Date(cancelDone).toLocaleDateString("fr-FR",{day:"2-digit",month:"long",year:"numeric"})}</span>
          </div>
        )}
      </div>
      <div style={{ padding:"20px 18px" }}>
        {launchActive && (
          <div style={{ background:`${C.violet}18`, border:`1px solid ${C.violet}50`, borderRadius:r, padding:"13px 15px", marginBottom:20 }}>
            <div style={{ display:"flex", gap:10, alignItems:"flex-start" }}>
              <span style={{ fontSize:20 }}>🚀</span>
              <div>
                <div style={{ fontWeight:700, color:C.violetLight, fontSize:13 }}>Offre de lancement exclusive</div>
                <div style={{ color:C.textSub, fontSize:12, marginTop:3, lineHeight:1.5 }}>Réservée aux <strong style={{ color:C.white }}>100 premiers prestataires validés</strong> : <strong style={{ color:C.accentGold }}>8 jours de prestation</strong> au lieu de 2 le mois de votre première prestation acceptée, jusqu'à la fin de ce mois-là, sans abonnement.<br/>Ensuite, plan Gratuit : 2 jours de prestation/mois.</div>
              </div>
            </div>
          </div>
        )}
        <div style={{ display:"flex", justifyContent:"center", marginBottom:18 }}>
          <div style={{ display:"flex", background:"rgba(255,255,255,0.05)", borderRadius:12, padding:4 }}>
            {[{id:"monthly",label:"Mensuel"},{id:"yearly",label:`Annuel −${Math.round(REMISE_ANNUELLE*100)} %`}].map(b=>(
              <button key={b.id} onClick={()=>setBilling(b.id)} style={{ padding:"9px 18px", border:"none", borderRadius:10, cursor:"pointer", fontFamily:"inherit", fontSize:13, fontWeight:billing===b.id?700:500, background:billing===b.id?C.violet:"transparent", color:billing===b.id?C.white:C.textSub }}>
                {b.label}
              </button>
            ))}
          </div>
        </div>
        {effectivePlans.map(plan=>{
          // En annuel : l'équivalent mensuel, au centime, et le montant réellement
          // prélevé chaque année, affiché juste en dessous.
          const price=billing==="yearly"?Math.round(plan.yearlyPrice/12*100)/100:plan.price;
          const active=current===plan.id;
          return (
            <div key={plan.id} style={{ background:active?plan.color+"15":"#0D1B3E", border:`2px solid ${active?plan.color:C.border}`, borderRadius:r+4, padding:"16px", marginBottom:12, position:"relative" }}>
              {plan.popular&&<div style={{ position:"absolute", top:12, right:12, background:plan.color, borderRadius:8, padding:"3px 10px", color:"#fff", fontSize:11, fontWeight:700 }}>Populaire</div>}
              <div style={{ display:"flex", gap:12, alignItems:"center", marginBottom:10 }}>
                <div style={{ width:42, height:42, borderRadius:12, background:plan.color+"20", display:"flex", alignItems:"center", justifyContent:"center", fontSize:20 }}>{plan.icon}</div>
                <div>
                  <div style={{ fontWeight:700, color:C.text, fontSize:15 }}>{plan.label}</div>
                  <div style={{ fontWeight:800, color:plan.color, fontSize:20 }}>{price===0?"Gratuit":formatMontant(price)}{price>0&&<span style={{ fontSize:12, color:C.textSub, fontWeight:400 }}>/mois</span>}</div>
                  {price>0&&billing==="yearly"&&<div style={{ fontSize:11, color:C.textSub }}>soit {formatMontant(plan.yearlyPrice)} facturés une fois par an</div>}
                </div>
              </div>
              {plan.features.map((f,i)=>(
                <div key={i} style={{ display:"flex", gap:8, padding:"3px 0" }}>
                  <span style={{ color:plan.color, fontSize:13 }}>✓</span>
                  <span style={{ color:C.text, fontSize:12 }}>{f}</span>
                </div>
              ))}
              {plan.note && <p style={{ color:C.textMuted, fontSize:10, margin:"8px 0 0", lineHeight:1.5, fontStyle:"italic" }}>{plan.note}</p>}
              {price > 0 && (
                <div style={{ marginTop:10, background:plan.color+"10", border:`1px solid ${plan.color}30`, borderRadius:10, padding:"9px 12px" }}>
                  <div style={{ fontSize:11, color:C.textSub, marginBottom:4 }}>💡 Rentabilité estimée</div>
                  <div style={{ fontSize:12, color:C.text, lineHeight:1.6 }}>
                    Abonnement couvert dès <strong style={{ color:plan.color }}>la 1ère prestation</strong><br/>
                    <span style={{ color:C.textSub, fontSize:11 }}>
                      {/* `96 - 79.99` vaut 16.010000000000005 en virgule
                          flottante : l'écran affichait « +16.010000000000005€ »
                          à un prestataire qu'on essaie de convaincre. Deux
                          décimales, et la virgule française. */}
                      {(() => {
                        const benefice = (Math.round((96 - price) * 100) / 100).toFixed(2).replace(".", ",");
                        const socle = `1 prestation ≈ 96 € net · Abonnement = ${formatMontant(price)} · Bénéfice net dès prestation 1 : +${benefice} €`;
                        return plan.id === "premium" ? socle : `${socle} · En tête des résultats + Accompagnement dédié`;
                      })()}
                    </span>
                  </div>
                </div>
              )}
              {plan.missions < 999 && active && (
                <div style={{ marginTop:8 }}>
                  <div style={{ display:"flex", justifyContent:"space-between", fontSize:11, color:C.textSub, marginBottom:4 }}>
                    <span>Jours de prestation ce mois</span>
                    <span style={{ color: missionsUsed >= plan.missions ? C.danger : C.success }}>{missionsUsed} / {plan.missions}</span>
                  </div>
                  <div style={{ background:"rgba(255,255,255,0.08)", borderRadius:99, height:4 }}>
                    <div style={{ width:`${Math.min(100,(missionsUsed/plan.missions)*100)}%`, height:"100%", background: missionsUsed >= plan.missions ? C.danger : C.success, borderRadius:99, transition:"width 0.5s" }} />
                  </div>
                </div>
              )}
              <button onClick={()=>handleChangePlan(plan.id)} disabled={saving} style={{ width:"100%", padding:"11px", border:"none", borderRadius:r, cursor:saving?"not-allowed":"pointer", fontFamily:"inherit", fontWeight:700, fontSize:13, marginTop:12, background:active?plan.color+"30":plan.price===0?C.bgSurface:`linear-gradient(135deg,${plan.color},${plan.color}cc)`, color:active?plan.color:plan.price===0?C.textSub:"#fff", opacity:saving?0.7:1 }}>
                {active?"✓ Plan actuel":plan.price===0?"Utiliser gratuitement":"Choisir "+plan.label}
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function MissionRequestScreen({ sector, onSubmit, onBack }) {
  const s = sector || {};
  const preselectedJob = s._preselectedJob || null;
  const jobs = METIERS[s.id] || [];
  const [metier, setMetier]       = useState(preselectedJob || "");
  const [metierSearch, setMetierSearch] = useState(preselectedJob || "");
  const [date, setDate]           = useState("");
  const [startTime, setStartTime] = useState("08:00");
  const [hours, setHours]         = useState(8);
  const [description, setDesc]    = useState("");
  const [adresse, setAdresse]     = useState("");
  const [ville, setVille]         = useState("");
  const [sending, setSending]     = useState(false);
  const isValid = date && adresse && ville;
  const { providers:allProviders } = useProviders();
  const matchCount = allProviders.filter(p => p.sector===s.id && (!metier || p.jobTitle===metier) && p.available).length;

  const handleSend = async () => {
    setSending(true);
    const prestation = { sector:s, metier, date, hours, description, adresse, ville, heure_debut: startTime || null };
    try {
      const { data:_ud2 } = await supabase.auth.getUser();
      const user = _ud2?.user;
      if(user){
        const { data, error } = await supabase.from("missions").insert({
          client_id: user.id, sector: s.id, metier, date, hours,
          ville, adresse, description, status: "open",
          heure_debut: startTime || null,
        }).select().single();
        // L'échec était avalé : la demande continuait avec une prestation qui
        // n'existait qu'en mémoire, aucun prestataire ne pouvait donc la voir et
        // le client attendait des réponses qui ne viendraient jamais (règle 1.2).
        if(error) throw new Error(error.message || "erreur inconnue");
        if(data) prestation.id = data.id;
      }
    } catch(e){
      console.error("[diffusion] création de la prestation impossible :", e?.message);
      setSending(false);
      showToast("Impossible d'enregistrer votre demande : " + (e?.message || "erreur inconnue"), "error");
      return;
    }
    setSending(false);
    onSubmit(prestation);
  };

  return (
    <div style={{ minHeight:"100%", background:C.bg, paddingBottom:100 }}>
      <div style={{ background:`linear-gradient(135deg,#0A1628,#162547)`, padding:"52px 22px 24px", borderBottom:`1px solid ${C.border}` }}>
        <button onClick={onBack} style={{ background:"transparent", border:"none", color:C.textSub, cursor:"pointer", fontSize:13, marginBottom:14 }}>← Retour</button>
        <div style={{ fontSize:32, marginBottom:6 }}>{s.icon||"📢"}</div>
        <h2 style={{ color:C.text, fontSize:20, fontWeight:800, margin:"0 0 4px", fontFamily:font.display }}>Commander une prestation</h2>
        <p style={{ color:C.textSub, fontSize:13, margin:0 }}>{s.label}{preselectedJob ? ` · ${preselectedJob}` : ""} · {matchCount} prestataire{matchCount>1?"s":""} disponible{matchCount>1?"s":""}</p>
      </div>

      <div style={{ padding:"20px 18px" }}>
        <div style={{ background:`${C.violet}12`, border:`1px solid ${C.violet}30`, borderRadius:r, padding:"13px 15px", marginBottom:20, display:"flex", gap:10, alignItems:"flex-start" }}>
          <span style={{ fontSize:18, flexShrink:0 }}>📢</span>
          <div>
            <div style={{ fontWeight:700, color:C.text, fontSize:13 }}>Diffusion à tous les prestataires disponibles</div>
            <div style={{ color:C.textSub, fontSize:11, marginTop:2, lineHeight:1.5 }}>Votre demande est envoyée à tous les prestataires du secteur. Vous choisissez parmi ceux qui acceptent.</div>
          </div>
        </div>

        {jobs.length > 0 && (
          <div style={{ marginBottom:16 }}>
            <label style={{ display:"block", fontSize:11, color:C.textSub, marginBottom:7, fontWeight:600, letterSpacing:0.8, textTransform:"uppercase" }}>Métier recherché</label>
            {preselectedJob ? (
              <div style={{ background:`${C.violet}15`, border:`1.5px solid ${C.violet}55`, borderRadius:r, padding:"12px 14px", display:"flex", alignItems:"center", gap:10 }}>
                <span style={{ fontSize:16 }}>✓</span>
                <span style={{ fontWeight:700, color:C.text, fontSize:14 }}>{preselectedJob}</span>
                <span style={{ color:C.textSub, fontSize:12, marginLeft:"auto" }}>Pré-sélectionné</span>
              </div>
            ) : (
              <>
                <div style={{ position:"relative" }}>
                  <span style={{ position:"absolute", left:13, top:"50%", transform:"translateY(-50%)", fontSize:15, opacity:0.5 }}>🔍</span>
                  <input type="text" placeholder="Tapez pour filtrer…" value={metierSearch||""} onChange={e=>{ setMetierSearch(e.target.value); if(!e.target.value) setMetier(""); }}
                    style={{ width:"100%", padding:"11px 14px 11px 40px", borderRadius:r, border:`1px solid ${C.border}`, fontSize:14, fontFamily:"inherit", color:C.text, background:"#112240", outline:"none", boxSizing:"border-box", marginBottom:metierSearch&&jobs.filter(j=>correspondRecherche(j, metierSearch)).length>0?0:undefined }} />
                </div>
                {metierSearch && jobs.filter(j=>correspondRecherche(j, metierSearch)).length > 0 && (
                  <div style={{ background:"#0D1B3E", border:`1px solid ${C.border}`, borderRadius:r, overflow:"hidden", boxShadow:"0 4px 16px rgba(0,0,0,0.3)", marginTop:2, maxHeight:200, overflowY:"auto", WebkitOverflowScrolling:"touch" }}>
                    {jobs.filter(j=>correspondRecherche(j, metierSearch)).map((j,i,arr)=>(
                      <button key={i} onMouseDown={()=>{ setMetier(j); setMetierSearch(j); }}
                        style={{ width:"100%", padding:"10px 14px", background:"transparent", border:"none", borderBottom:i<arr.length-1?`1px solid ${C.border}`:"none", color:C.text, fontSize:13, textAlign:"left", cursor:"pointer", fontFamily:"inherit" }}>
                        {j}
                      </button>
                    ))}
                  </div>
                )}
                {metier && <p style={{ fontSize:11, color:C.violet, margin:"5px 0 0 2px", fontWeight:600 }}>✓ {metier}</p>}
              </>
            )}
          </div>
        )}

        <Input label="Date de la prestation *" type="date" placeholder="AAAA-MM-JJ" value={date} onChange={e=>setDate(e.target.value)} />
        <Input label="Heure de début *" type="time" placeholder="HH:MM" value={startTime} onChange={e=>setStartTime(e.target.value)} />

        <div style={{ marginBottom:16 }}>
          <label style={{ display:"block", fontSize:12, color:C.textSub, fontWeight:600, marginBottom:8 }}>Durée estimée : <strong style={{ color:C.text }}>{hours}h</strong></label>
          <div style={{ display:"flex", gap:8, flexWrap:"wrap" }}>
            {[4,6,8,10,12].map(h=>(
              <button key={h} onClick={()=>setHours(h)} style={{ padding:"9px 18px", borderRadius:20, border:"none", cursor:"pointer", background:hours===h?C.violet:C.grayLight, color:hours===h?C.white:C.text, fontWeight:700, fontSize:13, fontFamily:"inherit" }}>{h}h</button>
            ))}
          </div>
        </div>

        {/* La récurrence se choisit à la réservation d'un prestataire, pas ici :
            une demande diffusée n'a ni prestataire ni paiement, et sa « semaine
            suivante » naissait sans personne pour la prendre (recette du 25/09/2026). */}
        <AddressAutocomplete label="Adresse de la prestation *" value={adresse} onChange={v=>setAdresse(v)} onSelect={s=>{setAdresse(s.rue);setVille(s.ville);}} />
        <Input label="Ville *" placeholder="Paris" value={ville} onChange={e=>setVille(e.target.value)} />

        <div style={{ marginBottom:20 }}>
          <label style={{ display:"block", fontSize:12, color:C.textSub, fontWeight:600, marginBottom:6 }}>Description de la prestation <span style={{ fontWeight:400 }}>(optionnel)</span></label>
          <textarea placeholder="Tâches attendues, matériel fourni, accès, consignes…" value={description} onChange={e=>setDesc(e.target.value)}
            style={{ width:"100%", padding:"13px", borderRadius:12, border:`1px solid ${C.border}`, fontSize:14, fontFamily:"inherit", resize:"none", height:90, boxSizing:"border-box", outline:"none", color:C.text, background:"#0D1B3E" }} />
        </div>

        <Btn full disabled={!isValid||sending} onClick={handleSend} style={{ fontSize:16, padding:"17px" }}>
          {sending ? "Envoi…" : "📢 Envoyer aux prestataires →"}
        </Btn>
      </div>
    </div>
  );
}

export function MissionBroadcastScreen({ prestation, onChoose, onCancel: quitter }) {
  const m = prestation || {};
  // Quitter l'écran retire la demande : elle resterait sinon ouverte, et des
  // prestataires continueraient à s'y proposer pour rien.
  const onCancel = async () => {
    if (m.id) {
      try {
        const { data: sd } = await supabase.auth.getSession();
        const r = await fetch("/api/missions", {
          method:"POST",
          headers:{ "Content-Type":"application/json", "Authorization":`Bearer ${sd?.session?.access_token || ""}` },
          body: JSON.stringify({ action:"annuler_diffusion", mission_id:m.id }),
        });
        if (!r.ok && r.status !== 404) {
          const j = await r.json().catch(() => ({}));
          showToast(j.error || "La demande n'a pas pu être retirée.", "error");
          return;
        }
      } catch (e) {
        showToast(e?.message || "Erreur réseau", "error");
        return;
      }
    }
    quitter();
  };
  const { providers } = useProviders();
  const [notifiedCount, setNotifiedCount] = useState(0);
  const [candidatures, setCandidatures]   = useState([]);
  const [broadcasted, setBroadcasted]     = useState(false);
  const [loading, setLoading]             = useState(true);
  const catalogueFrais    = useRef(null);
  const derniereRelecture = useRef(0);

  // Spinner CSS
  useEffect(()=>{
    const style = document.getElementById("alane-spin-style");
    if(!style){
      const s=document.createElement("style");
      s.id="alane-spin-style";
      s.textContent="@keyframes alaneSpin{to{transform:rotate(360deg)}}";
      document.head.appendChild(s);
    }
  },[]);

  // Broadcast real notifications on mount
  useEffect(()=>{
    if(!m.id || broadcasted) return;
    setBroadcasted(true);
    supabase.auth.getSession().then(({ data:sd }) => {
      const token = sd?.session?.access_token;
      fetch("/api/missions", {
        method:"POST",
        headers:{ "Content-Type":"application/json", ...(token?{"Authorization":`Bearer ${token}`}:{}) },
        body: JSON.stringify({ action:"broadcast", mission_id:m.id, sector:m.sector?.id||m.sector }),
      })
      .then(r=>r.json())
      .then(d=>{ if(d.notified) setNotifiedCount(d.notified); })
      .catch(()=>{});
    });
  },[m.id]);

  // Poll real candidatures every 5s
  useEffect(()=>{
    if(!m.id) return;
    const poll = async () => {
      // Lues par le serveur : la base ne montre une candidature qu'à son auteur.
      // La lecture directe revenait donc toujours vide, et le client attendait
      // des propositions déjà arrivées.
      const { data: sd } = await supabase.auth.getSession();
      if (!sd?.session) return;
      let data = null;
      try {
        const rc = await fetch("/api/missions", {
          method:"POST",
          headers:{ "Content-Type":"application/json", "Authorization":`Bearer ${sd.session.access_token}` },
          body: JSON.stringify({ action:"get_candidatures", mission_id:m.id }),
        });
        const jc = await rc.json().catch(() => null);
        if (rc.ok && Array.isArray(jc)) data = jc.filter(c => c.status === "pending");
        else console.error("[diffusion] candidatures illisibles :", rc.status, jc?.error);
      } catch (e) {
        console.error("[diffusion] candidatures illisibles :", e.message);
      }
      if(Array.isArray(data)){
        // La fiche vient du catalogue chargé à l'ouverture de la page. Un
        // prestataire qui n'y figure pas — activé depuis, ou absent de la copie
        // gardée par le réseau — voyait sa proposition écartée EN SILENCE : le
        // client lisait « 0 candidat » avec deux propositions en base (recette,
        // e2e/18, étude du 13/10/2026). On relit alors le catalogue, au plus une
        // fois toutes les 30 s.
        let liste = catalogueFrais.current || providers;
        const manquants = data.filter(c => !liste.some(p => p.id === c.prestataire_id));
        if (manquants.length && Date.now() - derniereRelecture.current > 30000) {
          derniereRelecture.current = Date.now();
          try { liste = catalogueFrais.current = await rechargerPrestataires(); }
          catch (e) { console.error("[diffusion] catalogue non relu :", e.message); }
        }
        const enriched = data.map(c => {
          const prov = liste.find(p=>p.id===c.prestataire_id);
          return prov ? { provider:prov, candidature_id:c.id } : null;
        }).filter(Boolean);
        if (enriched.length < data.length) {
          console.error(`[diffusion] ${data.length - enriched.length} proposition(s) d'un prestataire absent du catalogue — non affichée(s).`);
        }
        setCandidatures(enriched);
      }
      setLoading(false);
    };
    poll();
    const iv = setInterval(poll, 5000);
    return ()=>clearInterval(iv);
  },[m.id, providers]);

  const accepted = candidatures;
  const waiting  = Math.max(0, notifiedCount - accepted.length);
  const tarifLabel = p => formatE(p.rateNum || 0);

  return (
    <div style={{ minHeight:"100%", background:C.bg, paddingBottom:100 }}>
      <style>{`@keyframes alaneSpin{to{transform:rotate(360deg)}}`}</style>

      {/* Header */}
      <div style={{ background:`linear-gradient(135deg,#0A1628,#162547)`, padding:"52px 22px 20px", borderBottom:`1px solid ${C.border}` }}>
        <button onClick={onCancel} style={{ background:"transparent", border:"none", color:C.textSub, cursor:"pointer", fontSize:13, marginBottom:14 }}>← Annuler la demande</button>
        <h2 style={{ color:C.text, fontSize:20, fontWeight:800, margin:"0 0 4px", fontFamily:font.display }}>📢 Demande diffusée</h2>
        <p style={{ color:C.textSub, fontSize:12, margin:0 }}>
          {m.sector?.label}{m.metier?" · "+m.metier:""} · {m.date}{m.heure_debut ? ` · ${m.heure_debut}${(() => { const [h,min] = m.heure_debut.split(":").map(Number); const e = h*60+min+Math.round(Number(m.hours)*60); return ` – ${String(Math.floor(e/60)%24).padStart(2,"0")}:${String(e%60).padStart(2,"0")}`; })()}` : ` · ${m.hours}h`} · {m.ville}
        </p>
      </div>

      <div style={{ padding:"20px 18px" }}>
        {/* Compteurs */}
        <div style={{ display:"grid", gridTemplateColumns:"1fr 1fr 1fr", gap:8, marginBottom:18 }}>
          {[
            { label:"Notifiés",   value:notifiedCount,   color:C.violet   },
            { label:"Propositions",  value:accepted.length, color:C.success  },
            { label:"En attente", value:waiting,         color:C.textSub  },
          ].map(s=>(
            <div key={s.label} style={{ background:"#0D1B3E", borderRadius:12, padding:"12px 8px", textAlign:"center", border:`1px solid ${s.color}33` }}>
              <div style={{ fontWeight:800, color:s.color, fontSize:20 }}>{s.value}</div>
              <div style={{ color:C.textSub, fontSize:9, marginTop:2 }}>{s.label}</div>
            </div>
          ))}
        </div>

        {/* Indicateur attente */}
        {waiting > 0 && (
          <div style={{ background:"#0D1B3E", borderRadius:r, padding:"14px 16px", marginBottom:16, display:"flex", gap:12, alignItems:"center", border:`1px solid ${C.border}` }}>
            <div style={{ width:32, height:32, borderRadius:"50%", border:`3px solid ${C.violet}`, borderTopColor:"transparent", animation:"alaneSpin 0.9s linear infinite", flexShrink:0 }} />
            <div>
              <div style={{ fontWeight:700, color:C.text, fontSize:13 }}>{loading ? "Diffusion en cours…" : `En attente de réponses (${notifiedCount} notifié${notifiedCount>1?"s":""})`}</div>
              <div style={{ color:C.textSub, fontSize:11, marginTop:2 }}>Les propositions apparaissent dès que des prestataires se positionnent.</div>
            </div>
          </div>
        )}

        {/* Liste des acceptants */}
        {accepted.length > 0 && (
          <>
            <div style={{ fontWeight:800, color:C.text, fontSize:14, marginBottom:12 }}>
              ✅ {accepted.length} proposition{accepted.length>1?"s":""} reçue{accepted.length>1?"s":""}
              {waiting===0 && <span style={{ fontWeight:500, color:C.textSub, fontSize:12 }}> — choisissez maintenant</span>}
            </div>
            {accepted.map(({provider:p})=>(
              <div key={p.id} style={{ background:"#0D1B3E", borderRadius:16, padding:"16px", marginBottom:10, border:`2px solid ${C.success}55`, boxShadow:"0 4px 16px rgba(0,0,0,0.4)" }}>
                <div style={{ display:"flex", gap:12, alignItems:"center", marginBottom:12 }}>
                  <div style={{ width:48, height:48, borderRadius:14, background:`${p.color}22`, display:"flex", alignItems:"center", justifyContent:"center", fontSize:26, flexShrink:0 }}>{p.avatar}</div>
                  <div style={{ flex:1 }}>
                    <div style={{ fontWeight:800, color:C.text, fontSize:15 }}>{p.name}</div>
                    <div style={{ color:C.textSub, fontSize:12 }}>{p.jobTitle}</div>
                    <div style={{ display:"flex", gap:8, marginTop:4, flexWrap:"wrap" }}>
                      <span style={{ fontSize:12, color:C.accentGold, fontWeight:700 }}>★ {p.rating}</span>
                      <span style={{ color:C.textMuted, fontSize:11 }}>·</span>
                      <span style={{ fontSize:12, color:C.textSub }}>{p.experience}</span>
                      <span style={{ color:C.textMuted, fontSize:11 }}>·</span>
                      <span style={{ fontSize:12, color:C.textSub }}>{p.distance}</span>
                    </div>
                  </div>
                  <div>
                    <div style={{ fontWeight:800, color:C.success, fontSize:16 }}>{tarifLabel(p)}</div>
                    <div style={{ color:C.textSub, fontSize:10, textAlign:"right" }}>{m.hours}h = {formatMontant((p.rateNum||0)*m.hours)} {mentionTaxe()}</div>
                  </div>
                </div>
                <div style={{ display:"flex", gap:8 }}>
                  <Btn full variant="success" onClick={()=>onChoose(p)} style={{ padding:"12px", fontSize:14 }}>
                    Choisir {p.name.split(" ")[0]} →
                  </Btn>
                </div>
              </div>
            ))}
          </>
        )}


        {/* État vide initial */}
        {accepted.length===0 && (
          <div style={{ textAlign:"center", padding:"48px 20px" }}>
            <div style={{ fontSize:52, marginBottom:16 }}>📱</div>
            <div style={{ fontWeight:700, color:C.text, fontSize:16, marginBottom:8 }}>
              {loading ? "Diffusion en cours…" : "En attente de propositions"}
            </div>
            <div style={{ color:C.textSub, fontSize:13, lineHeight:1.7 }}>
              {notifiedCount > 0
                ? `${notifiedCount} prestataire${notifiedCount>1?"s":""} notifié${notifiedCount>1?"s":""}. Les propositions apparaissent ici dès réception.`
                : "Envoi des notifications aux prestataires disponibles…"
              }
            </div>
          </div>
        )}

        {/* Plus personne en attente, aucun acceptant */}
        {!loading && waiting===0 && accepted.length===0 && notifiedCount > 0 && (
          <div style={{ background:`${C.accent}12`, border:`1px solid ${C.accent}30`, borderRadius:r, padding:"14px 16px", marginTop:8, textAlign:"center" }}>
            <div style={{ fontSize:32, marginBottom:8 }}>😔</div>
            <div style={{ fontWeight:700, color:C.text, fontSize:14, marginBottom:4 }}>Aucun prestataire disponible</div>
            <div style={{ color:C.textSub, fontSize:12 }}>Essayez en mode urgence ou changez de date.</div>
            <Btn onClick={onCancel} style={{ marginTop:14 }}>Modifier la demande</Btn>
          </div>
        )}
      </div>
    </div>
  );
}

export function OnboardingScreen({ role, onDone, onNavigate }) {
  const [step, setStep] = useState(0);

  const clientSteps = [
        // Le filtre par ville a été ajouté le 27/08/2026 : cette phrase le
    // promettait depuis longtemps sans qu'il existe. La liste des villes est
    // construite à partir des prestataires affichables — ne jamais reproposer
    // ici un critère que l'écran de recherche n'offre pas.
    { icon:"🔍", title:"Trouvez le bon prestataire", desc:"Parcourez notre catalogue par secteur d'activité. Filtrez par note, tarif, ville et disponibilité, ou cherchez directement un métier ou une compétence.", color:C.violet },
        // « Répondent rapidement » ne repose sur rien : aucun traitement ne mesure
    // ce délai. C'est le même travers que le « < 10 min de réponse » retiré de
    // la page d'accueil. Ce qui est vrai et vérifiable, c'est le délai imposé au
    // prestataire pour répondre — et ce qui se passe s'il ne répond pas.
    { icon:"📋", title:"Publiez votre prestation", desc:"Décrivez votre besoin en quelques clics, ou sélectionnez directement un prestataire. Celui que vous sollicitez dispose d'un délai limité pour répondre : passé ce délai, la prestation est proposée à quelqu'un d'autre.", color:C.accentGold },
    { icon:"🔒", title:"Payez en toute sécurité", desc:"Votre paiement est sécurisé via Stripe. L'argent n'est versé au prestataire que 48 h après la fin de la prestation : vous avez ce délai pour signaler un problème.", color:C.success },
    { icon:"⭐", title:"Validez et notez", desc:"Une fois la prestation terminée, validez-la pour libérer le paiement et laissez un avis pour aider la communauté.", color:"#F06292" },
    { icon:"⚖️", title:"Bien travailler avec un auto-entrepreneur", lines:["✅ Le bon réflexe : variez les prestataires selon vos besoins — c'est ce qui rend la plateforme utile.","⚠️ À éviter : utiliser le même prestataire comme seule ressource de façon répétée sur le long terme."], color:"#4FC3F7" },
  ];
  // Le tutoriel prestataire, réécrit le 27/08/2026.
  //
  // Il datait de la première version et n'avait jamais été relu, contrairement
  // à celui du client. Il annonçait « un profil complet reçoit 3× plus de
  // prestations » — un chiffre que rien ne mesure, inventé, du même tonneau que
  // les « 88+ prestataires » retirés de la page d'accueil. Il promettait une
  // validation « sous 24-48h » quand le mail de bienvenue dit 24 h.
  //
  // Surtout, il ne disait rien de ce qu'un prestataire a réellement besoin de
  // savoir : les pièces exigées, les DEUX validations successives, le délai
  // pour répondre à une proposition, et surtout QUAND il est payé. Chaque
  // chiffre ci-dessous est vérifié dans le code et dérivé de sa source quand
  // elle existe — un nombre recopié devient faux sans prévenir.
  const quotaPlan = (id) => ABONNEMENTS_PRESTA.find(p => p.id === id)?.missions ?? 0;
  const prestaSteps = [
    { icon:"📄", title:"Constituez votre dossier", lines:[
      "Sept pièces sont exigées : photo de profil, extrait KBIS ou INSEE, attestation URSSAF, pièce d'identité, justificatif de domicile, RIB et attestation RC Pro.",
      "Tant qu'il en manque une, le dossier ne peut pas être examiné. Vos diplômes et certifications sont facultatifs, mais ils comptent aux yeux des clients.",
      "Où les déposer : onglet « Profil » en bas de l'écran, partie « Documents ». C'est au même endroit que vous les renouvellerez — l'attestation URSSAF et la RC Pro sont à refaire chaque année.",
    ], action:{ to:"p_dashboard", data:{ onglet:"docs" }, label:"📂 Ouvrir mes documents →" }, color:C.violet },
    { icon:"✅", title:"Deux validations, pas une", lines:[
      "1️⃣ Notre équipe vérifie votre dossier, généralement sous 24 h, et active votre compte.",
      "2️⃣ L'accès aux prestations est ouvert dans un second temps. C'est à ce moment que vous recevez le lien pour configurer votre compte de virement — sans lui, aucun paiement ne peut vous être envoyé.",
    ], color:C.accentGold },
    { icon:"📦", title:"Répondez aux propositions", lines:[
      `Les clients vous sélectionnent selon votre profil. Vous acceptez ou vous refusez : un refus n'a aucune conséquence sur votre compte.`,
      "Attention au délai : passé le temps imparti, la prestation est proposée à quelqu'un d'autre.",
      `Votre formule fixe le nombre de prestations par mois — ${quotaPlan("free")} en Gratuit, ${quotaPlan("premium")} en Premium, illimité en Elite.`,
    ], color:C.success },
    { icon:"💶", title:"Comment vous êtes payé", lines:[
      "Sur place, signalez votre arrivée, puis confirmez la fin de la prestation. Le client valide de son côté — sans réponse de sa part, la validation est automatique au bout de 24 h.",
      `Le virement part ${HEURES_CONTESTATION} h après la fin de la prestation — ce délai est celui dont le client dispose pour signaler un problème — et arrive sur votre compte sous 2 à 7 jours ouvrés selon votre banque.`,
      "ALANE retient ses frais de service sur ce que paie le client, jamais sur votre tarif : vous touchez ce que vous avez annoncé.",
    ], color:"#4FC3F7" },
    // Écrit court, volontairement.
    //
    // La version longue tenait sur quatre paragraphes : sur un téléphone, le
    // titre passait sous la barre du navigateur et le bouton « C'est parti »
    // sortait de l'écran. Un tutoriel qu'on doit faire défiler est un tutoriel
    // qu'on passe. Le détail juridique vit dans les CGPS, que le prestataire
    // accepte formellement à l'inscription, et dans la FAQ vers laquelle mène
    // le bouton ci-dessous. Cet écran doit rendre la chose compréhensible, pas
    // exhaustive.
    { icon:"🧾", title:"Vous restez indépendant", lines:[
      "Vous fixez librement votre tarif, y compris celui d'une prolongation. Métiers, tarifs, rayon, disponibilités : tout se modifie quand vous voulez depuis votre espace, sans nous le demander.",
      "Deux mandats vous lient à ALANE : elle facture en votre nom, et elle encaisse à votre place. Cet argent n'est à aucun moment le sien — il est conservé chez Stripe, puis vous est reversé. Seuls les frais de service la rémunèrent.",
      "Votre attestation RC Pro doit rester valide, sans quoi votre compte peut être suspendu.",
    ], color:"#F06292" },
  ];

  const steps = role === "prestataire" ? prestaSteps : clientSteps;
  const s = steps[step];
  const isLast = step === steps.length - 1;

  return (
    <div style={{ position:"fixed", overflowY:"auto", inset:0, background:"rgba(5,14,32,0.97)", zIndex:9999, display:"flex", flexDirection:"column", alignItems:"safe center", justifyContent:"safe center", padding:28 }}>
      <div style={{ width:"100%", maxWidth:400 }}>
        <div style={{ display:"flex", justifyContent:"center", gap:8, marginBottom:40 }}>
          {steps.map((_,i)=>(
            <div key={i} style={{ width: i===step?24:8, height:8, borderRadius:4, background:i===step?s.color:"rgba(255,255,255,0.6)", transition:"all 0.3s" }} />
          ))}
        </div>
        <div style={{ textAlign:"center", marginBottom:40 }}>
          <div style={{ fontSize:72, marginBottom:20, lineHeight:1 }}>{s.icon}</div>
          <div style={{ width:56, height:4, borderRadius:2, background:s.color, margin:"0 auto 24px" }} />
          <h2 style={{ color:C.text, fontSize:24, fontWeight:800, margin:"0 0 14px", fontFamily:font.display, lineHeight:1.3 }}>{s.title}</h2>
          {s.lines ? (
            <div style={{ color:C.textSub, fontSize:14, lineHeight:1.7, maxWidth:320, marginLeft:"auto", marginRight:"auto", textAlign:"left" }}>
              {s.lines.map((l,i) => <p key={i} style={{ margin:"0 0 10px" }}>{l}</p>)}
              {/* Montrer l'endroit plutôt que le décrire. Le tutoriel disait
                  quelles pièces déposer sans jamais dire OÙ : le prestataire
                  refermait l'écran et cherchait. Le bouton mène directement à
                  la page concernée. Il n'apparaît que si la personne peut
                  réellement y aller — un compte client n'a pas d'écran de
                  documents prestataire, et le contrôle de rôle le refuserait. */}
              {s.action && onNavigate && role === "prestataire" && (
                <button onClick={()=>{ onDone(); onNavigate(s.action.to, s.action.data); }} style={{ marginTop:8, background:`${s.color}22`, border:`1px solid ${s.color}66`, borderRadius:8, padding:"10px 14px", color:s.color, fontSize:13, fontWeight:700, cursor:"pointer", fontFamily:"inherit", width:"100%", display:"block" }}>
                  {s.action.label}
                </button>
              )}
              {isLast && (
                <button onClick={()=>{ onDone(); onNavigate?.("faq"); }} style={{ marginTop:8, background:"transparent", border:`1px solid ${s.color}66`, borderRadius:8, padding:"10px 14px", color:s.color, fontSize:13, fontWeight:700, cursor:"pointer", fontFamily:"inherit", width:"100%", display:"block" }}>
                  📖 En savoir plus dans la FAQ →
                </button>
              )}
            </div>
          ) : (
            <p style={{ color:C.textSub, fontSize:15, lineHeight:1.75, margin:0, maxWidth:320, marginLeft:"auto", marginRight:"auto" }}>{s.desc}</p>
          )}
        </div>
        <div style={{ display:"flex", gap:12 }}>
          {step > 0 && (
            <button onClick={()=>setStep(s=>s-1)} style={{ flex:1, padding:"14px", borderRadius:r, border:`1px solid ${C.border}`, background:"transparent", color:C.textSub, fontSize:15, fontWeight:600, cursor:"pointer", fontFamily:"inherit" }}>
              ← Précédent
            </button>
          )}
          <button onClick={()=>{ if(isLast) onDone(); else setStep(s=>s+1); }} style={{ flex:2, padding:"14px", borderRadius:r, border:"none", background:s.color, color:C.white, fontSize:15, fontWeight:800, cursor:"pointer", fontFamily:"inherit" }}>
            {isLast ? "C'est parti ! 🚀" : "Suivant →"}
          </button>
        </div>
        <button onClick={onDone} style={{ display:"block", margin:"16px auto 0", background:"none", border:"none", color:C.textMuted, fontSize:13, cursor:"pointer", fontFamily:"inherit" }}>
          Passer le tutoriel
        </button>
      </div>
    </div>
  );
}


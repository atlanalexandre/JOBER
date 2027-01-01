import { utilisateurParEmail, lireComptesAuth } from "./_auth.js";
import { notifier, sendPushToUser } from "./_push.js";
import { joursCouverts, conflitDeCreneau, filtrePeriode } from "./_creneaux.js";
import crypto from "crypto";
import { esc, emailHtml, sendEmail, euros } from "./_email.js";
import { couplesADependance, SEUILS_PAR_DEFAUT, analyserContinuite } from "./_dependance.js";
import { sendWebPush } from "./_push.js";
import { mandatsManquants, messageMandatsManquants } from "./_mandats.js";
import { qualificationsPour, metiersDeclares } from "./_qualifications.js";
import { manquesCv, metiersSansExperience } from "./_cv.js";
import { verificationPour, etatExpiration, VALIDITE_DOCUMENTS, docsRequisPour, DELAI_REGULARISATION, etatRegularisation, libelleDoc, piecesAvantOuverture } from "./_documents.js";
import { lireTout } from "./_lignes.js";
import { finAbonnementOffert } from "./_abonnement.js";
import { bornesMois, ligneJournal } from "./_journal_comptable.js";
import { chiffresPilotage } from "./_pilotage.js";
import { empreintes, filtreListeNoire, ligneListeNoire, ensemblesListeNoire, correspond, inscrireListeNoire, lireUtilisateurs, dansLaConservation } from "./_liste_noire.js";
import { destinatairesInformation, envoyerInformation, htmlInformation, MAX_DESTINATAIRES } from "./_diffusion.js";
import { champsModifies, champsPerimes, gardeEcriture, porteHeuresAjoutees, touchePrixOuJours, valeursNumeriquesInvalides } from "./_modification.js";
import { dateImmatriculation } from "./_sirene.js";
import { comparerPrix, resumeEcart } from "./_prix.js";

/** Hôte lisible d'une adresse d'abonnement, sans exposer le jeton complet. */
const hoteDe = (url) => { try { return new URL(url).host; } catch { return "adresse illisible"; } };
import { montantsDeCloture } from "./_cloture.js";
import { joursAuQuota, lireJoursAbsents } from "./_absences.js";
import { compterAuQuota } from "./missions.js";
import { dateExigibilite } from "./_creances.js";
import { echeanceVersementMs } from "./_temps.js";
import { RESOLUTIONS, libelleResolution, echeanceOppositionMs, executerResolution } from "./_resolution.js";
import { assurerCompteConnect, lienConfiguration } from "./_connect.js";
import { appUrl } from "./_url.js";
import { ecrireVerifie } from "./_ecriture.js";
import { programmerOccurrenceSuivante } from "./_recurrence.js";
import { restituerCashback, tauxDuPalier } from "./_cashback.js";
import { rembourserDepuisLeBO, versementAAnnuler } from "./_remboursement_bo.js";
import { STATUTS_EN_COURS, VERSEMENTS_DUS, creancesOuvertes, resilierAbonnement, effacerPieces, anonymiserPrestations, supprimerCompteAuth } from "./_suppression.js";
import { valeurHeuresRetirees, rembourserHeuresRetirees } from "./_decalage.js";
import { etatDossier, aUnSiret, destinatairesRelanceSiret, emailRelanceSiret } from "./_vagues.js";
import { avoirApresRemboursement } from "./_avoirs.js";
import { noterCashbackGagne, reprendreCashbackGagne } from "./_reprise_cashback.js";
import { paiementsAboutisDe, paiementDejaAbouti } from "./_paiement.js";

// BO_SESSION_SECRET optionnel : dérivé de SUPABASE_SERVICE_ROLE_KEY si absent
function getBoSecret() {
  const bss = (process.env.BO_SESSION_SECRET || "").replace(/\s/g, "");
  if (bss) return bss;
  const srk = (process.env.SUPABASE_SERVICE_ROLE_KEY || "").replace(/\s/g, "");
  if (srk) return crypto.createHmac("sha256", srk).update("bo-session-fallback").digest("hex");
  return null;
}

function verifyBoToken(authHeader) {
  if (!authHeader || !authHeader.startsWith("Bearer ")) return false;
  const token = authHeader.slice(7);
  const secret = getBoSecret();
  if (!secret) return false;
  const parts = token.split(".");
  // Support new format (ts.nonce.sig) and legacy format (ts.sig)
  const ts      = parts[0];
  const sig     = parts.length >= 3 ? parts[2] : parts[1];
  const payload = parts.length >= 3 ? `${parts[0]}.${parts[1]}` : parts[0];
  if (!ts || !sig) return false;
  const age = Math.floor(Date.now() / 1000) - parseInt(ts, 10);
  if (isNaN(age) || age < 0 || age > 86400) return false;
  const expected = crypto.createHmac("sha256", secret).update(payload).digest("hex");
  if (sig.length !== expected.length) return false;
  try {
    return crypto.timingSafeEqual(Buffer.from(sig, "hex"), Buffer.from(expected, "hex"));
  } catch { return false; }
}

// Validation SIRET : 14 chiffres + algorithme de Luhn
function validateSiret(raw) {
  const s = String(raw || "").replace(/\s/g, "");
  if (!/^\d{14}$/.test(s)) return false;
  let sum = 0;
  for (let i = 0; i < 14; i++) {
    let n = parseInt(s[i], 10);
    if (i % 2 === 0) { n *= 2; if (n > 9) n -= 9; }
    sum += n;
  }
  return sum % 10 === 0;
}

// IBAN : 15 à 34 caractères, deux lettres de pays, clé ISO 7064 (modulo 97).
export function validateIban(raw) {
  const s = String(raw || "").replace(/\s/g, "").toUpperCase();
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(s)) return false;
  const chiffres = (s.slice(4) + s.slice(0, 4)).replace(/[A-Z]/g, c => String(c.charCodeAt(0) - 55));
  let reste = 0;
  for (const c of chiffres) reste = (reste * 10 + Number(c)) % 97;
  return reste === 1;
}

/**
 * Les champs de « Modifier profil » (back-office), et où chacun s'enregistre.
 *
 * Jusqu'au 20/10/2026, l'écran envoyait l'IBAN, l'adresse, le code postal, la
 * société, le Kbis, la présentation et les besoins d'un client, et le serveur
 * les ignorait sans rien dire : « Profil mis à jour », rien n'avait changé.
 * Chaque champ va désormais là où l'application le lit — la colonne de
 * `profiles` ET les métadonnées quand les deux existent (la liste du
 * back-office lit les métadonnées en premier), l'IBAN dans `profiles` seul :
 * il ne doit plus entrer dans le jeton (RGPD, migration
 * 2026-07-30_rgpd_iban_hors_du_jeton). Rend { profil, meta, consommes } (les
 * clés reçues qu'elle a traitées) ou { erreur }.
 */
export function champsModifierProfil(payload) {
  const profil = {}, meta = {}, consommes = new Set();
  const texte = (v) => (v === null || v === undefined ? null : String(v).trim() || null);
  const aux2 = (cleProfil, cleMeta, v) => { const t = texte(v); profil[cleProfil] = t; meta[cleMeta] = t; };
  for (const [k, v] of Object.entries(payload || {})) {
    consommes.add(k);
    if (k === "rib") {
      const iban = texte(v) ? String(v).replace(/\s/g, "").toUpperCase() : null;
      if (iban && !validateIban(iban)) return { erreur: "IBAN invalide : vérifiez le numéro (clé de contrôle fausse)." };
      profil.rib = iban;
      meta.rib = null; // retire du jeton un IBAN qu'y aurait laissé une ancienne version
    }
    else if (k === "telephone") aux2("tel", "telephone", v);
    else if (k === "rue" || k === "adresse") aux2("adresse", "adresse", v);
    else if (k === "cp" || k === "code_postal") aux2("code_postal", "code_postal", v);
    else if (k === "ville") aux2("ville", "ville", v);
    else if (k === "societe_nom") aux2("societe_nom", "societe_nom", v);
    else if (k === "kbis" || k === "ae_siret") {
      const s = texte(v) ? String(v).replace(/\s/g, "") : null;
      if (s && !validateSiret(s)) return { erreur: `${k === "kbis" ? "SIRET de la société" : "SIRET auto-entrepreneur"} invalide : 14 chiffres attendus, clé de contrôle fausse.` };
      meta[k] = s;
    }
    else if (k === "type_compte") {
      const t = texte(v);
      if (t && !["particulier", "professionnel"].includes(t)) return { erreur: "Type de compte inconnu." };
      meta.type_compte = t;
    }
    // La date de fin d'abonnement s'écrivait dans les seules métadonnées, alors
    // que l'échéance se lit dans `profiles` (api/_abonnement.js) : saisie ici,
    // elle ne mettait fin à rien (relevé le 14/12/2026).
    else if (k === "subscription_end_date") {
      const t = texte(v);
      if (t && !(/^\d{4}-\d{2}-\d{2}$/.test(t) && !Number.isNaN(Date.parse(`${t}T00:00:00Z`)))) {
        return { erreur: "Date de fin d'abonnement invalide (attendu : AAAA-MM-JJ)." };
      }
      profil.subscription_end_date = t;
      meta.subscription_end_date = t;
    }
    else if (k === "bio" || k === "frequence_besoins") meta[k] = texte(v);
    else if (k === "volume_horaire") {
      const t = texte(v) === null ? null : texte(v).replace(",", ".");
      if (t !== null && !(Number(t) >= 0)) return { erreur: "Volume horaire : un nombre d'heures attendu." };
      meta.volume_horaire = t === null ? null : Number(t);
    }
    else consommes.delete(k);
  }
  return { profil, meta, consommes };
}

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });

  // Vérification du token BO signé
  if (!verifyBoToken(req.headers["authorization"] || "")) {
    return res.status(401).json({ error: "Non autorisé — token BO invalide ou expiré" });
  }

  const { action, profileId, ...payload } = req.body;
  const body = req.body; // alias so named-action blocks can destructure fields directly

  // Validation UUID pour profileId — évite les injections PostgREST via le paramètre de chemin
  const isUuidId = (v) => typeof v === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
  // Identifiant de document : la clé primaire de `documents` n'est pas un uuid mais un
  // entier (BIGSERIAL). Exiger un uuid faisait échouer toute validation et tout refus de
  // document avec « docId invalide », y compris « Tout valider » sur les 7 pièces d'un
  // prestataire — le bouton n'a donc jamais fonctionné. Les deux formes sont acceptées et
  // strictement validées : les anciens fichiers de schéma du dépôt (retirés le 28/09/2026)
  // se contredisaient sur le type de cette colonne (uuid contre BIGSERIAL), et la
  // référence est la base, pas le dépôt.
  const isDocId = (v) => {
    if (isUuidId(v)) return true;
    const s = typeof v === "number" ? String(v) : v;
    return typeof s === "string" && /^[0-9]{1,19}$/.test(s);
  };
  if (profileId !== undefined && profileId !== null && !isUuidId(profileId)) {
    return res.status(400).json({ error: "profileId invalide" });
  }
  // Sanitize : supprime espaces/sauts de ligne (copier-coller iPad/mobile)
  const SUPABASE_URL      = (process.env.VITE_SUPABASE_URL || "").replace(/\s/g, "");
  const SERVICE_ROLE_KEY  = (process.env.SUPABASE_SERVICE_ROLE_KEY || "").replace(/\s/g, "");

  if (!SUPABASE_URL || !SERVICE_ROLE_KEY) {
    return res.status(500).json({ error: "Configuration serveur manquante" });
  }

  const headers = {
    "apikey": SERVICE_ROLE_KEY,
    "Authorization": `Bearer ${SERVICE_ROLE_KEY}`,
    "Content-Type": "application/json",
  };
  // Curseur de pagination des listes du BO : { created_at, id } de la dernière
  // ligne affichée. Tout autre format est ignoré (première page). L'identifiant
  // est un uuid (missions) ou un entier (documents : `bigint`) — n'accepter que
  // l'uuid renvoyait la première page à chaque « Afficher plus » des documents.
  const curseurValide = (c) => (c && typeof c === "object"
    // Identifiant de document : entier sûr (≤ 15 chiffres), pour que la
    // comparaison numérique reste exacte — plus strict qu'isDocId à dessein.
    && (isUuidId(c.id) || (typeof c.id === "number" && Number.isSafeInteger(c.id) && c.id > 0)
        || (typeof c.id === "string" && /^[1-9]\d{0,14}$/.test(c.id)))
    && typeof c.created_at === "string" && /^\d{4}-\d{2}-\d{2}[T ][\d:.]+(Z|[+-]\d{2}(:?\d{2})?)?$/.test(c.created_at)
    && Number.isFinite(Date.parse(c.created_at))) ? { id: c.id, created_at: c.created_at } : null;
  // Noms de quelques comptes : profils par lots de 100, puis, pour un profil
  // sans nom, le nom déclaré à l'inscription (user_metadata) — un compte ancien
  // peut n'avoir que celui-là. Rend null si les profils sont illisibles.
  const nomsDesComptes = async (ids) => {
    const noms = {};
    for (let i = 0; i < ids.length; i += 100) {
      const pr = await fetch(`${SUPABASE_URL}/rest/v1/profiles?select=id,prenom,nom&id=in.(${ids.slice(i, i + 100).join(",")})`, { headers });
      if (!pr.ok) {
        console.error("[bo noms] lecture des profils refusée :", pr.status, await pr.text().catch(e => e.message));
        return null;
      }
      for (const p of await pr.json()) noms[p.id] = `${p.prenom||""} ${p.nom||""}`.trim();
    }
    // En parallèle : l'un après l'autre, 50 comptes ajoutaient plusieurs
    // secondes à chaque page (relecture du 10/10/2026). Un compte supprimé
    // (404) n'a plus de nom à rendre : ce n'est pas une erreur.
    // Par paquets de 10 : 50 appels d'un coup déclenchaient la limite de débit
    // de l'authentification (429), et des noms manquaient (relecture du 11/10).
    const manquants = ids.filter(x => !noms[x]).slice(0, 50);
    for (let i = 0; i < manquants.length; i += 10) await Promise.all(manquants.slice(i, i + 10).map(async (id) => {
      try {
        const ur = await fetch(`${SUPABASE_URL}/auth/v1/admin/users/${id}`, { headers });
        if (ur.status === 404) return;
        if (!ur.ok) { console.error(`[bo noms] compte ${id} illisible (${ur.status})`); return; }
        const meta = (await ur.json())?.user_metadata || {};
        const n = `${meta.prenom||""} ${meta.nom||""}`.trim();
        if (n) noms[id] = n;
      } catch (e) {
        console.error(`[bo noms] compte ${id} illisible :`, e.message);
      }
    }));
    return noms;
  };

  // ── Journal du backoffice ─────────────────────────────────────────
  //
  // La plupart des actions destructrices étaient déjà tracées, mais sept ne
  // l'étaient pas — dont la validation des pièces d'identité et la modification
  // des réglages de la plateforme.
  //
  // Deux conséquences. D'abord la conformité : après tout le travail sur la
  // vigilance (art. 10B et 10D), ne pas pouvoir répondre à « qui a validé ce
  // SIRET, et quand ? » vide le dispositif de sa substance. Ensuite l'argent :
  // les frais de service, les taux de cashback et les seuils vivent dans
  // `platform_settings`, et rien ne disait qui les avait changés.
  //
  // L'échec d'écriture n'interrompt jamais l'action — un journal indisponible
  // ne doit pas empêcher de valider un document — mais il est signalé.
  // Le `.catch()` seul n'attrapait QUE les erreurs réseau. Un refus de
  // PostgREST — colonne inconnue, contrainte violée — résout normalement, et
  // l'échec passait donc inaperçu : `bo_logs.details` n'existait pas, et
  // aucune action du backoffice qui en transportait un n'a jamais été
  // journalisée. Les plus sensibles sont précisément celles-là.
  // TOUJOURS l'attendre (`await journaliser(…)`). Quatorze appels sur quinze ne
  // l'attendaient pas : la fonction serverless répond, puis s'arrête, et
  // l'écriture en cours peut être coupée. Une validation de document sur deux
  // manquait ainsi au journal (e2e/14, 25/09/2026). La fonction ne lève jamais :
  // l'attendre ne peut pas faire échouer l'action journalisée.
  const journaliser = async (act, champs = {}) => {
    try {
      const r = await fetch(`${SUPABASE_URL}/rest/v1/bo_logs`, {
        method: "POST",
        headers: { ...headers, "Prefer": "return=minimal" },
        body: JSON.stringify({ action: act, ...champs }),
      });
      if (!r.ok) {
        const detail = await r.text().catch(() => "");
        console.error(`[bo_logs] ${act} NON journalisé (${r.status}) : ${detail.slice(0, 200)}`);
      }
    } catch (e) {
      console.error(`[bo_logs] ${act} non journalisé :`, e.message);
    }
  };

  try {
    if (action === "list") {
      // PostgREST ne renvoie jamais plus de 1 000 lignes d'un coup. La liste
      // s'arrêtait donc aux 1 000 comptes les plus récents, sans rien dire :
      // les plus anciens n'apparaissaient nulle part dans le back-office — ni
      // dans la recherche, ni pour la validation groupée (constaté en recette
      // le 29/09/2026 : 1 880 comptes, 36 prestataires en attente invisibles).
      // On lit par pages, dans un ordre stable.
      const lireProfils = async () => {
        const tous = [];
        for (let debut = 0; ; debut += 1000) {
          const r = await fetch(`${SUPABASE_URL}/rest/v1/profiles?select=id,role,prenom,nom,status,trial_exhausted,missions_completed_month,plan_abonnement,missions_enabled,mandat_facturation_at,mandat_encaissement_at,created_at,rib,cv,accuse_inscription_at,siret&order=created_at.desc,id.asc&limit=1000&offset=${debut}`, { headers });
          const page = await r.json().catch(() => null);
          if (!r.ok || !Array.isArray(page)) throw new Error(`profils illisibles (${r.status}) à partir du ${debut + 1}e`);
          tous.push(...page);
          if (page.length < 1000) return tous;
        }
      };
      const [profiles, comptesAuth, blacklistRes, tousDocs] = await Promise.all([
        lireProfils(),
        lireComptesAuth(SUPABASE_URL, headers).catch(e => { console.error("[list] comptes illisibles :", e.message); return []; }),
        // Lecture complète : au-delà de 1 000 entrées, un compte banni n'était plus reconnu.
        lireTout(`${SUPABASE_URL}/rest/v1/account_blacklist?select=id,email_hash,telephone_hash,iban_hash,siret_hash,created_at`, headers)
          .catch(e => { console.error("[list] liste noire illisible :", e.message); return null; }),
        // Les pièces de chacun, pour dire AVANT le clic ce qui empêche d'ouvrir
        // l'accès. Illisibles : `null`, et l'écran n'affirme rien.
        lireTout(`${SUPABASE_URL}/rest/v1/documents?select=id,prestataire_id,type,verified,expires_at`, headers)
          .catch(e => { console.error("[list] pièces illisibles :", e.message); return null; }),
      ]);
      const docsParPresta = new Map();
      for (const d of (tousDocs || [])) {
        if (!docsParPresta.has(d.prestataire_id)) docsParPresta.set(d.prestataire_id, []);
        docsParPresta.get(d.prestataire_id).push(d);
      }
      const authData = { users: comptesAuth };

      // Construire les sets de hash pour lookup O(1)
      const blSets = ensemblesListeNoire(Array.isArray(blacklistRes) ? blacklistRes : []);

      const authUsers = authData.users || [];
      const authMap = Object.fromEntries(authUsers.map(u => [u.id, u]));
      // Whitelist explicite des champs user_metadata exposés — évite la fuite de champs futurs sensibles
      // Liste blanche des champs user_metadata renvoyés au backoffice — elle évite
      // qu'un champ sensible ajouté plus tard ne fuite par accident.
      //
      // Elle datait d'avant l'inscription prestataire actuelle : le backoffice
      // affichait bien « Secteur », « Métier », « Tarif net », « Adresse » et
      // « Langues », mais ces champs n'étaient jamais transmis. La fiche d'un
      // prestataire se résumait donc à son email, son téléphone et son IBAN, alors
      // que l'inscription collecte une vingtaine d'informations professionnelles —
      // précisément celles sur lesquelles repose la décision de validation.
      const META_EXPOSE = [
        "telephone", "type_compte", "societe_nom", "kbis", "rib", "role", "prenom", "nom",
        // Profil professionnel du prestataire
        "secteur", "metier", "metiers_list", "tarif_net", "niveau", "experience_ans",
        "competences", "langues", "statut_pro", "siret",
        // Localisation et rayon d'intervention
        "adresse", "code_postal", "ville", "zone_km",
        // Disponibilités
        "dispon_jours", "dispo_immediat",
        // Client
        "frequence_besoins", "volume_horaire",
        // Divers
        "date_naissance", "bio",
        // « Comment avez-vous connu ALANE ? » — un identifiant court, facultatif
        "connu_par",
      ];
      const merged = (Array.isArray(profiles) ? profiles : []).map(p => {
        const u = authMap[p.id] || {};
        const meta = u.user_metadata || {};
        const exposedMeta = {};
        for (const k of META_EXPOSE) if (meta[k] !== undefined) exposedMeta[k] = meta[k];
        const email = u.email || "";
        const tel   = meta.telephone || null;
        // `profiles.rib` d'abord : l'IBAN sort de user_metadata, où il était encodé
        // dans le jeton et transmis à chaque requête. Repli sur l'ancien emplacement
        // tant que la migration 2026-07-30_rgpd_iban_hors_du_jeton n'est pas passée.
        const ribBrut = p.rib || meta.rib;
        const iban  = ribBrut ? String(ribBrut).replace(/\s/g, "").toUpperCase() : null;
        // `siret` pour un prestataire, `kbis` pour un client professionnel.
        // La fiche d'abord : le navigateur ne peut pas l'écrire, user_metadata si (13/11/2026).
        const siretMeta = p.siret || meta.siret || meta.kbis;
        const siret = siretMeta ? String(siretMeta).replace(/\s/g, "") : null;
        // Empreintes normalisées : « 06 12… » et « +33 6 12… » sont un même numéro (D4).
        // Seule compte une ligne inscrite avant la création du compte : une ligne
        // postérieure est celle de sa propre suppression, manquée (15/10/2026).
        const blacklisted = correspond(empreintes({ email, telephone: tel, iban, siret }), blSets, Date.parse(p.created_at));
        // L'IBAN ne quitte plus le serveur dans la liste.
        //
        // `list` renvoyait l'IBAN complet, en clair, de TOUS les comptes, à chaque
        // ouverture du backoffice. Une seule fiche est consultée à la fois : il
        // n'y a aucune raison d'envoyer au navigateur les coordonnées bancaires
        // de tout le monde. La minimisation des données (RGPD art. 5.1.c) impose
        // le contraire, et une session compromise emportait jusqu'ici l'ensemble
        // du fichier bancaire.
        //
        // Seuls partent : la présence d'un IBAN, et ses quatre derniers
        // caractères, qui suffisent à distinguer deux comptes à l'écran. La
        // valeur complète s'obtient une fiche à la fois par l'action
        // `reveal_iban`, qui laisse une trace.
        const ribComplet = p.rib || meta.rib || null;
        const piecesAOuvrir = p.role === "prestataire" && tousDocs
          ? piecesAvantOuverture(docsRequisPour(meta.nationalite, metiersDeclares(meta)), docsParPresta.get(p.id) || [])
          : null;
        const ribNettoye = ribComplet ? String(ribComplet).replace(/\s/g, "").toUpperCase() : null;
        return {
          ...p,
          email,
          ...exposedMeta,
          rib: null,
          rib_present: !!ribNettoye,
          rib_fin: ribNettoye ? ribNettoye.slice(-4) : null,
          blacklisted: !!blacklisted,
          // CV obligatoire, et confronté aux métiers déclarés (api/_cv.js) :
          // ce que regarde celui qui ouvre l'accès aux prestations.
          cv: p.cv || meta.cv || null,
          cv_manques: p.role === "prestataire" ? manquesCv(p.cv || meta.cv) : [],
          pieces_a_valider: piecesAOuvrir ? piecesAOuvrir.map(d => `${d.label} (${d.raison})`) : [],
          // Validation par vagues (20/10/2026) : la liste de travail de la
          // vérification, et les inscrits qui ne peuvent pas exercer faute de SIRET.
          etat_dossier: piecesAOuvrir ? etatDossier(piecesAOuvrir) : null,
          sans_siret: p.role === "prestataire" && !aUnSiret(p, meta),
          metiers_sans_experience: p.role === "prestataire" ? metiersSansExperience(p.cv || meta.cv, metiersDeclares(meta)) : [],
        };
      });
      return res.status(200).json(merged);
    }

    if (action === "approve" || action === "reject") {
      if (!profileId) return res.status(400).json({ error: "profileId requis" });
      const status = action === "approve" ? "approved" : "rejected";
      const profilePatch = action === "approve"
        ? { status, trial_exhausted: false, missions_completed_month: 0 }
        : { status };
      const userRes = await fetch(`${SUPABASE_URL}/auth/v1/admin/users/${profileId}`, { headers });
      const userData = await userRes.json();
      const userEmail = userData.email;

      // Validation SIRET — log uniquement, ne bloque pas l'approbation
      if (action === "approve") {
        const metaForSiret = userData.user_metadata || {};
        // L'inscription prestataire enregistre le SIRET dans `siret` ; `kbis` n'est
        // renseigné que pour les clients professionnels. Le contrôle ne lisait que
        // `kbis` : tout prestataire déclenchait donc « Prestataire sans SIRET », et
        // aucun SIRET de prestataire n'a jamais été contrôlé.
        const siretBrut = metaForSiret.siret || metaForSiret.kbis;
        const rawSiret = siretBrut ? String(siretBrut).replace(/\s/g, "") : null;
        const isPrestataire = metaForSiret.role === "prestataire";
        if (isPrestataire && !rawSiret) {
          console.warn(`[approve] Prestataire sans SIRET — profileId=${profileId}`);
        } else if (rawSiret && rawSiret.length > 0 && !validateSiret(rawSiret)) {
          console.warn(`[approve] SIRET invalide (Luhn) — profileId=${profileId} siret=${rawSiret}`);
        }
      }

      const patchRes = await fetch(`${SUPABASE_URL}/rest/v1/profiles?id=eq.${profileId}`, {
        method: "PATCH",
        headers: { ...headers, "Prefer": "return=minimal" },
        body: JSON.stringify(profilePatch),
      });
      if (!patchRes.ok) return res.status(500).json({ error: "Erreur mise à jour" });

      // Approuver un prestataire lui ouvre l'accès au travail ; le refuser le lui
      // ferme. Ni l'un ni l'autre ne laissait de trace. Le contrôle du SIRET
      // effectué juste au-dessus n'était journalisé que dans la console Vercel,
      // effacée au bout de quelques jours : sa conclusion est consignée ici.
      await journaliser(action, {
        target_id: profileId,
        target_email: userEmail || null,
        details: action === "approve"
          ? { siret: (userData.user_metadata?.siret || userData.user_metadata?.kbis || null) }
          : null,
      });

      // Anti-abus à l'approbation : vérifier si les identifiants du nouveau compte
      // correspondent à un compte précédemment supprimé
      if (action === "approve") {
        const meta2 = userData.user_metadata || {};
        const tel2   = meta2.telephone || null;
        // `profiles.rib` d'abord — voir migration 2026-07-30_rgpd_iban_hors_du_jeton.
        // Sans ce repli, le contrôle anti-recréation cesserait de reconnaître un IBAN
        // déjà blacklisté dès que l'IBAN quitte le jeton.
        let ribAppr = meta2.rib;
        let siretFiche = null;
        try {
          const rProf = await fetch(`${SUPABASE_URL}/rest/v1/profiles?id=eq.${profileId}&select=rib,siret&limit=1`, { headers });
          const dProf = await rProf.json().catch(() => []);
          if (Array.isArray(dProf) && dProf[0]?.rib) ribAppr = dProf[0].rib;
          if (Array.isArray(dProf) && dProf[0]?.siret) siretFiche = dProf[0].siret;
        } catch (e) {
          console.error("[approve] lecture de profiles.rib impossible :", e.message);
        }
        const iban2  = ribAppr ? String(ribAppr).replace(/\s/g, "").toUpperCase() : null;
        // `siret` pour un prestataire, `kbis` pour un client professionnel (voir
        // le contrôle du SIRET plus haut, et la suppression).
        // La fiche d'abord : le navigateur ne peut pas l'écrire, user_metadata si
        // — un SIRET en liste noire s'effaçait du compte avant la validation (13/11/2026).
        const siretBrut2 = siretFiche || meta2.siret || meta2.kbis;
        const siret2 = siretBrut2 ? String(siretBrut2).replace(/\s/g, "") : null;

        // Vérification dans les deux sens :
        // 1. Les identifiants du nouveau compte matchent-ils une entrée blacklist ?
        // Empreintes normalisées (api/_liste_noire.js, décision D4).
        const filtreBl = filtreListeNoire(empreintes({ email: userEmail, telephone: tel2, iban: iban2, siret: siret2 }));

        if (filtreBl) {
          try {
            const blParams = new URLSearchParams({ and: dansLaConservation(filtreBl), select: "id,reason,missions_completed_month,plan_abonnement", limit: "1" });
            const blRes = await fetch(`${SUPABASE_URL}/rest/v1/account_blacklist?${blParams}`, { headers });
            const blData = await blRes.json();
            if (Array.isArray(blData) && blData.length > 0) {
              const bl = blData[0];
              // Restaurer la consommation de missions du compte supprimé
              // pour empêcher de récupérer gratuitement des missions déjà utilisées
              const restoredPatch = { trial_exhausted: true };
              if (typeof bl.missions_completed_month === "number" && bl.missions_completed_month > 0) {
                restoredPatch.missions_completed_month = bl.missions_completed_month;
              }
              await fetch(`${SUPABASE_URL}/rest/v1/profiles?id=eq.${profileId}`, {
                method: "PATCH",
                headers: { ...headers, "Prefer": "return=minimal" },
                body: JSON.stringify(restoredPatch),
              }).catch(e => console.error("[bo-action/approve] échec ignoré :", e?.message));
              console.warn(`[approve] Blacklist match — profileId=${profileId} email=${userEmail} missions_restored=${bl.missions_completed_month || 0} plan_deleted=${bl.plan_abonnement || "free"}`);
            }
          } catch(blErr) {
            console.error("[approve] blacklist check error:", blErr.message);
          }
        }
      }

      // ── Le compte de virement n'est PLUS créé ici ────────────────────
      //
      // Il l'était, et le lien de configuration partait dans l'e-mail de
      // bienvenue. Trop tôt : ce lien expire en vingt-quatre heures, et valider
      // un compte ne dit rien de l'état du dossier. Entre la validation et le
      // moment où le prestataire est réellement prêt, il peut s'écouler des
      // jours — le lien mourait avant d'avoir servi, et rien ne le remplaçait.
      //
      // Il part désormais à l'ouverture de l'accès aux prestations
      // (`enable_missions`), qui signifie que le dossier est complet.
      const role = userData.user_metadata?.role;

      if (userEmail) {
        if (status === "approved") {
          const prenom = userData.user_metadata?.prenom || "";

          // ── Le courriel NOMME les pièces attendues (14/09/2026) ──────────
          //
          // Il disait « déposez vos documents justificatifs », sans dire
          // lesquels, ni que rien ne se passerait tant qu'ils manqueraient. Le
          // prestataire lisait « compte activé », se connectait, ne trouvait
          // aucune prestation et écrivait au support.
          //
          // La liste est celle de CE prestataire : le titre de séjour n'est
          // réclamé qu'aux ressortissants hors UE, et le justificatif de
          // qualification qu'aux métiers réglementés — où il est nommé
          // précisément (« Carte professionnelle CNAPS » plutôt que
          // « Diplômes »). Une liste générique se lit en diagonale ; une liste
          // qui nomme ce qu'on attend de vous se lit.
          const tousDocsPresta = role === "prestataire"
            ? docsRequisPour(userData.user_metadata?.nationalite, metiersDeclares(userData.user_metadata))
            : [];
          const docsAttendusPresta   = tousDocsPresta.filter(d => d.required);
          const docsFacultatifsPresta = tousDocsPresta.filter(d => !d.required);
          // Le SIRET et le CV, que l'accès aux prestations exige aussi, n'y
          // étaient pas : 91 inscrits en attente n'avaient pas de SIRET le
          // 13/11/2026. Lus sur la fiche (`profiles`), à défaut sur l'inscription.
          // Illisibles, les deux rappels sont donnés : un rappel de trop vaut
          // mieux qu'un manque.
          let sansSiret = true, cvIncomplet = true;
          if (role === "prestataire") {
            try {
              const fr = await fetch(`${SUPABASE_URL}/rest/v1/profiles?id=eq.${profileId}&select=siret,cv`, { headers });
              const fp = await fr.json().catch(() => null);
              if (!fr.ok || !Array.isArray(fp)) throw new Error(`fiche illisible (${fr.status})`);
              sansSiret = !aUnSiret(fp[0] || {}, userData.user_metadata || {});
              cvIncomplet = manquesCv((fp[0] || {}).cv || userData.user_metadata?.cv).length > 0;
            } catch (e) {
              console.error(`[approve] SIRET et CV de ${profileId} non lus — les deux rappels sont donnés :`, e.message);
            }
          }
          await sendEmail({
            to: userEmail,
            subject: "Bienvenue sur ALANE — Votre compte est activé ! 🎉",
            html: emailHtml(`
              <p>Bonjour${prenom ? ` <strong>${esc(prenom)}</strong>` : ""},</p>
              <p>Bonne nouvelle ! 🎉 Votre compte <strong>ALANE</strong> a été validé par notre équipe.</p>
              ${role === "prestataire" ? `
              ${sansSiret ? `
              <div style="background:#FFF4E5;border-left:3px solid #F5A623;border-radius:8px;padding:14px 16px;margin:18px 0">
                <div style="font-weight:700;color:#050E20;font-size:14px;margin-bottom:6px">Votre numéro SIRET est obligatoire</div>
                <div style="color:#444;font-size:13px;line-height:1.6">Sur ALANE, vous intervenez en tant qu'indépendant (auto-entrepreneur ou micro-entrepreneur) : sans SIRET, aucune prestation ne peut vous être proposée. Pas encore immatriculé ? Créez votre micro-entreprise, gratuitement, sur le guichet officiel (procedures.inpi.fr). Dès que vous avez votre numéro (14 chiffres), saisissez-le dans votre espace : page d'accueil, rubrique « Pour recevoir des prestations ». Une difficulté ? <a href="mailto:support@alane.fr">support@alane.fr</a>.</div>
              </div>` : ""}
              <p style="margin-top:20px;"><strong>Ce compte ne vous donne pas encore accès aux prestations.</strong>
              Il vous reste une étape : déposer les pièces ci-dessous depuis l'onglet <strong>Docs</strong> de votre espace.
              Tant qu'elles ne sont pas toutes déposées et vérifiées par notre équipe, vous ne recevrez aucune proposition.</p>
              <div style="background:#f4f4f7;border-left:3px solid #7C6FE0;border-radius:8px;padding:14px 16px;margin:18px 0">
                <div style="font-weight:700;color:#050E20;font-size:14px;margin-bottom:8px">Les pièces à déposer</div>
                <ul style="margin:0;padding-left:18px;color:#444;font-size:13px;line-height:1.7">
                  ${docsAttendusPresta.map(d => `<li><strong>${esc(d.label)}</strong>${d.info ? ` — ${esc(String(d.info).split("\n")[0])}` : ""}</li>`).join("")}
                </ul>
                ${docsFacultatifsPresta.length > 0 ? `<div style="color:#888;font-size:12px;margin-top:10px">Facultatif : ${docsFacultatifsPresta.map(d => esc(d.label)).join(", ")}.</div>` : ""}
              </div>
${cvIncomplet ? `
              <p style="color:#444;font-size:13px;">Complétez aussi votre <strong>CV</strong> (Modifier mon profil) : les clients le consultent avant de réserver, et l'accès aux prestations l'exige.</p>` : ""}
              <p style="color:#444;font-size:13px;">Pensez aussi à accepter les <strong>mandats de facturation et d'encaissement</strong> depuis l'onglet Revenus : sans eux, aucune facture ne peut être émise à votre nom.</p>
              <p style="color:#444;font-size:13px;">Une fois votre dossier complet et vérifié, nous vous ouvrirons l'accès aux prestations et vous enverrons le lien pour configurer vos virements.</p>
              ` : ""}
              <p>Vous pouvez dès maintenant vous connecter et commencer à utiliser ALANE.</p>
              <p style="text-align:center;margin:28px 0;"><a href='${appUrl()}' style="background:#7C6FE0;color:#fff;padding:12px 28px;border-radius:8px;text-decoration:none;font-weight:700;font-size:15px;">Accéder à ALANE →</a></p>
              ${role === "prestataire" ? `<p style="color:#888;font-size:12px;">Pour suivre l'actualité d'ALANE : <a href="https://www.linkedin.com/company/alane-fr/" style="color:#7C6FE0;">notre page LinkedIn</a>.</p>` : ""}
              <p style="color:#888;font-size:13px;">À très vite sur la plateforme,<br/>L'équipe ALANE</p>
            `),
          });
        } else {
          await sendEmail({
            to: userEmail,
            subject: "Votre demande de compte ALANE",
            html: emailHtml(`<p>Bonjour,</p><p>Nous avons examiné votre demande d'inscription mais ne sommes pas en mesure de l'activer pour le moment.</p><p>Pour plus d'informations, n'hésitez pas à contacter notre support depuis l'application.</p>`),
          });
        }
      }

      // Log action BO
      await fetch(`${SUPABASE_URL}/rest/v1/bo_logs`, {
        method: "POST",
        headers: { ...headers, "Prefer": "return=minimal" },
        body: JSON.stringify({ action, target_id: profileId, target_email: userEmail || null }),
      }).catch(e => console.error("[bo-action/approve] échec ignoré :", e?.message));

      return res.status(200).json({ success: true });
    }

    if (action === "enable_missions" || action === "disable_missions") {
      if (!profileId) return res.status(400).json({ error: "profileId requis" });
      const enabled = action === "enable_missions";
      // `missions_enabled_at` marque l'entrée dans les 100 places de l'offre de
      // lancement. On ne l'écrit QUE si elle est vide : une suspension suivie
      // d'une réouverture ne doit pas coûter sa place à quelqu'un qui l'avait,
      // ni le replacer derrière ceux arrivés entre-temps.
      const majProfil = { missions_enabled: enabled };
      if (enabled) {
        const dRes = await fetch(
          `${SUPABASE_URL}/rest/v1/profiles?id=eq.${profileId}`
            + `&select=missions_enabled_at,mandat_facturation_at,mandat_encaissement_at,created_at,siret,cv`,
          { headers }
        );
        const dRows = dRes.ok ? await dRes.json().catch(() => []) : [];
        const p0 = Array.isArray(dRows) ? dRows[0] : null;

        // Les deux mandats AVANT l'accès aux prestations — voir _mandats.js.
        if (!p0) {
          console.error(`[enable_missions] profil ${profileId} illisible — accès non ouvert.`);
          return res.status(404).json({ error: "Profil introuvable." });
        }
        const manquants = mandatsManquants(p0);
        if (manquants.length > 0) {
          console.log(`[enable_missions] ${profileId} : ${manquants.join(", ")} — accès non ouvert.`);
          return res.status(409).json({ error: messageMandatsManquants(manquants) });
        }

        // ── Les métiers réglementés supposent un titre PRODUIT ET VÉRIFIÉ ───
        //
        // Le document « Diplômes & certifications » était facultatif pour tout
        // le monde : un agent de sécurité pouvait donc être mis en relation
        // avec un client sans avoir jamais produit sa carte professionnelle,
        // alors qu'exercer sans carte est un délit (trois ans et 45 000 €,
        // art. L617-1 du code de la sécurité intérieure).
        //
        // La règle vit ICI, côté serveur, et pas seulement dans l'écran du
        // prestataire : c'est l'ouverture de l'accès aux prestations qui la
        // rend opposable. Un contrôle qui ne vit que dans le navigateur ne
        // protège personne.
        //
        // On exige `verified` et pas seulement la présence du fichier : un
        // document déposé mais jamais regardé ne vaut pas une vérification.
        try {
          const uq = await fetch(`${SUPABASE_URL}/auth/v1/admin/users/${profileId}`, { headers });
          const uqData = uq.ok ? await uq.json().catch(() => null) : null;
          const attendues = qualificationsPour(metiersDeclares(uqData?.user_metadata));

          // ── Le CV est obligatoire (décision d'Alexandre, 29/09/2026) ──────
          // Le client le consulte avant de réserver : un profil sans parcours
          // ne lui dit rien. L'absence d'expérience dans le métier n'est PAS
          // bloquante — elle est signalée à l'écran, à côté de ce bouton.
          if (!uqData) throw new Error("compte illisible");
          const manques = manquesCv(p0.cv || uqData.user_metadata?.cv);
          if (manques.length > 0) {
            console.log(`[enable_missions] ${profileId} : CV incomplet (${manques.join(", ")}) — accès non ouvert.`);
            return res.status(409).json({ error: `Le CV du prestataire est incomplet : il manque ${manques.join(", ")}. Il le complète depuis son profil, rubrique « Mon parcours ».` });
          }

          // ── Hors Union européenne : un titre de séjour PRODUIT ET VÉRIFIÉ ──
          //
          // Même règle que la carte professionnelle ci-dessous, pour la même
          // raison : l'exigence ne vivait que dans l'écran du prestataire
          // (`docsRequisPour()`), et le titre ne pouvait de toute façon pas
          // être enregistré (contrainte `documents_type_check`, corrigée le
          // 25/09/2026). Un ressortissant hors UE sans titre l'autorisant à
          // exercer une activité non salariée ne peut pas être mis en relation.
          if (String(uqData?.user_metadata?.nationalite || "").toLowerCase().includes("hors")) {
            const dt = await fetch(
              `${SUPABASE_URL}/rest/v1/documents?prestataire_id=eq.${profileId}`
              + `&type=eq.titre_sejour&select=verified&limit=1`,
              { headers }
            );
            if (!dt.ok) throw new Error(`titre de séjour illisible (${dt.status})`);
            const titre = (await dt.json().catch(() => []))[0] || null;
            if (!titre || titre.verified !== true) {
              console.log(`[enable_missions] ${profileId} : titre de séjour ${titre ? "déposé mais non vérifié" : "absent"} — accès non ouvert.`);
              return res.status(409).json({
                error: titre
                  ? "Le titre de séjour est déposé mais pas encore vérifié. Ouvrez-le et validez-le avant d'ouvrir l'accès."
                  : "Ce prestataire est ressortissant hors Union européenne et n'a pas produit son titre de séjour.",
              });
            }
          }

          if (attendues.length > 0) {
            const dq = await fetch(
              `${SUPABASE_URL}/rest/v1/documents?prestataire_id=eq.${profileId}`
              + `&type=eq.diplomes&select=verified&limit=1`,
              { headers }
            );
            const dqRows = dq.ok ? await dq.json().catch(() => []) : [];
            const justificatif = Array.isArray(dqRows) ? dqRows[0] : null;

            if (!justificatif || justificatif.verified !== true) {
              const quoi = attendues.map(q => `${q.titre} (${q.metiers.join(", ")})`).join(" ; ");
              console.log(`[enable_missions] ${profileId} : justificatif de qualification `
                + `${justificatif ? "déposé mais non vérifié" : "absent"} — accès non ouvert. Attendu : ${quoi}`);
              return res.status(409).json({
                error: justificatif
                  ? `Le justificatif de qualification est déposé mais pas encore vérifié. Ouvrez-le et validez-le avant d'ouvrir l'accès. Attendu : ${quoi}.`
                  : `Ce prestataire déclare un métier réglementé et n'a pas produit son justificatif. Attendu : ${quoi}.`,
              });
            }
          }

          // ── Toutes les pièces obligatoires, validées (30/09/2026) ─────────
          // Voir `piecesAvantOuverture()` : identité, assurance, RIB, KBIS,
          // domicile et photo n'étaient pas contrôlés ici.
          const dp = await fetch(
            `${SUPABASE_URL}/rest/v1/documents?prestataire_id=eq.${profileId}&select=type,verified,expires_at`,
            { headers }
          );
          const docsPresta = dp.ok ? await dp.json().catch(() => null) : null;
          if (!Array.isArray(docsPresta)) throw new Error(`pièces illisibles (${dp.status})`);
          const aValider = piecesAvantOuverture(
            docsRequisPour(uqData.user_metadata?.nationalite, metiersDeclares(uqData.user_metadata)), docsPresta);
          if (aValider.length > 0) {
            console.log(`[enable_missions] ${profileId} : pièces à valider — ${aValider.map(d => `${d.type} (${d.raison})`).join(", ")}`);
            return res.status(409).json({
              error: `Pièces à valider avant d'ouvrir l'accès : ${aValider.map(d => `${d.label} (${d.raison})`).join(", ")}.`,
            });
          }
        } catch (e) {
          // Ne jamais ouvrir l'accès « au bénéfice du doute » : si l'on ne peut
          // pas vérifier, on ne sait pas, et on ne sait pas au sujet d'un
          // métier réglementé.
          console.error(`[enable_missions] ${profileId} : qualifications illisibles —`, e.message);
          return res.status(503).json({
            error: "Impossible de vérifier les qualifications de ce prestataire. Réessayez dans un instant.",
          });
        }

        // ── Les pièces à régulariser, quand le délai est écoulé ─────────
        //
        // Sans ce contrôle, rouvrir l'accès à la main marcherait une journée :
        // le balayage quotidien refermerait le lendemain, et personne ne
        // comprendrait pourquoi. Autant le dire tout de suite, et dire quelle
        // pièce manque.
        try {
          const types = Object.keys(DELAI_REGULARISATION);
          const dr = await fetch(
            `${SUPABASE_URL}/rest/v1/documents?prestataire_id=eq.${profileId}`
            + `&type=in.(${types.join(",")})&select=type,verified`,
            { headers }
          );
          if (!dr.ok) throw new Error(`pièces illisibles (${dr.status})`);
          const rows = await dr.json().catch(() => []);
          const parType = Object.fromEntries((Array.isArray(rows) ? rows : []).map(d => [d.type, d]));

          // Le délai court depuis l'immatriculation — voir _documents.js. Si
          // SIRENE ne répond pas, la date reste nulle et le calcul retombe sur
          // l'inscription : on ne refuse jamais l'ouverture faute de savoir.
          const immatLe = await dateImmatriculation(p0.siret);

          const echues = types
            .map(t => ({ t, e: etatRegularisation(t, p0.created_at, parType[t], new Date(), immatLe) }))
            .filter(x => x.e.concerne && x.e.depasse)
            .map(x => libelleDoc(x.t));

          if (echues.length > 0) {
            console.log(`[enable_missions] ${profileId} : délai de régularisation dépassé — ${echues.join(", ")}`);
            return res.status(409).json({
              error: `${echues.join(", ")} : le délai pour la fournir est dépassé. `
                   + `L'accès ne peut être ouvert tant que la pièce n'est pas déposée et vérifiée.`,
            });
          }
        } catch (e) {
          // Même principe que pour les qualifications : à défaut de savoir,
          // on n'ouvre pas.
          console.error(`[enable_missions] ${profileId} : pièces à régulariser illisibles —`, e.message);
          return res.status(503).json({
            error: "Impossible de vérifier les pièces de ce prestataire. Réessayez dans un instant.",
          });
        }

        if (!p0.missions_enabled_at) {
          majProfil.missions_enabled_at = new Date().toISOString();
        }
      }
      const r = await fetch(`${SUPABASE_URL}/rest/v1/profiles?id=eq.${profileId}`, {
        method: "PATCH",
        headers: { ...headers, "Prefer": "return=minimal" },
        body: JSON.stringify(majProfil),
      });
      if (!r.ok) {
        const detail = await r.text().catch(() => "");
        console.error(`[enable_missions] écriture refusée (${r.status}) : ${detail.slice(0, 200)}`);
        return res.status(500).json({ error: "Erreur mise à jour missions_enabled" });
      }
      await fetch(`${SUPABASE_URL}/rest/v1/bo_logs`, {
        method: "POST",
        headers: { ...headers, "Prefer": "return=minimal" },
        body: JSON.stringify({ action, target_id: profileId, details: { enabled } }),
      }).catch(e => console.error("[bo-action/enable_missions] échec ignoré :", e?.message));

      // ── Le compte de virement se prépare ICI ────────────────────────
      //
      // Le lien de configuration partait à la VALIDATION DU COMPTE. C'était
      // trop tôt : celui de Stripe expire en vingt-quatre heures, et valider un
      // compte ne dit rien de l'état du dossier. Entre la validation et le
      // moment où le prestataire est réellement prêt, il peut s'écouler des
      // jours — le lien était mort avant d'avoir servi.
      //
      // Ouvrir l'accès aux prestations, au contraire, signifie que le dossier
      // est complet et vérifié : le prestataire va travailler, donc il doit
      // pouvoir être payé. C'est là que le lien a le plus de chances d'être
      // utilisé dans sa fenêtre de validité.
      //
      // Rien de tout cela ne bloque l'ouverture de l'accès : un e-mail qui
      // n'part pas ne doit pas empêcher quelqu'un de travailler. Les échecs
      // sont journalisés, et le prestataire garde le bouton de son espace.
      let virementsPretsAConfigurer = false;
      if (enabled) {
        const STRIPE_SK_M = (process.env.STRIPE_SECRET_KEY || "").replace(/\s/g, "");
        try {
          const pRes = await fetch(
            `${SUPABASE_URL}/rest/v1/profiles?id=eq.${profileId}&select=id,prenom,nom,stripe_account_id,stripe_account_status`,
            { headers }
          );
          const pRows = await pRes.json().catch(() => []);
          const profilPresta = Array.isArray(pRows) && pRows[0];
          if (!profilPresta) {
            console.error(`[connect] profil ${profileId} illisible — lien de virement non envoyé.`);
          } else if (profilPresta.stripe_account_status === "enabled") {
            // Déjà opérationnel : ne pas le renvoyer sur un formulaire qu'il a
            // rempli, ce serait lui faire croire qu'il a raté quelque chose.
            console.log(`[connect] ${profileId} a déjà un compte de virement actif — aucun lien envoyé.`);
          } else {
            const uRes = await fetch(`${SUPABASE_URL}/auth/v1/admin/users/${profileId}`, { headers });
            const uData = await uRes.json().catch(() => ({}));
            const compte = await assurerCompteConnect({
              profil: profilPresta, email: uData?.email,
              supabaseUrl: SUPABASE_URL, headers, stripeKey: STRIPE_SK_M,
            });
            if (!compte.ok) {
              console.error(`[connect] compte non préparé pour ${profileId} : ${compte.detail}`);
            } else {
              const lien = await lienConfiguration({
                compteId: compte.compteId, stripeKey: STRIPE_SK_M,
                appUrl: appUrl(),
              });
              if (!lien.ok) {
                console.error(`[connect] lien non généré pour ${profileId} : ${lien.detail}`);
              } else if (uData?.email) {
                virementsPretsAConfigurer = true;
                await sendEmail({
                  to: uData.email,
                  subject: "Votre accès aux prestations est ouvert — configurez vos virements 🏦",
                  html: emailHtml(`
                    <p>Bonjour${uData.user_metadata?.prenom ? ` <strong>${esc(uData.user_metadata.prenom)}</strong>` : ""},</p>
                    <p>Votre dossier est complet : <strong>vous avez désormais accès aux prestations</strong> et pouvez recevoir vos premières propositions.</p>
                    <p style="margin-top:20px;">Dernière étape, et elle conditionne vos paiements : configurer votre compte de virement. Comptez deux minutes — votre IBAN, et les conditions de Stripe à signer.</p>
                    <p style="text-align:center;margin:24px 0;"><a href='${lien.url}' style="background:#10D98F;color:#fff;padding:14px 32px;border-radius:8px;text-decoration:none;font-weight:700;font-size:15px;">Configurer mes virements →</a></p>
                    <p style="color:#888;font-size:13px;">Ce lien est valable 24 h. Passé ce délai, vous le retrouverez dans votre espace, onglet « Prestations » — vous pouvez le redemander autant de fois que nécessaire.</p>
                    <p style="color:#888;font-size:13px;">Sans cette configuration, vous pouvez accepter des prestations et les réaliser, mais aucun virement ne pourra vous être envoyé.</p>
                  `),
                });
              } else {
                console.error(`[connect] adresse e-mail introuvable pour ${profileId} — lien non envoyé.`);
              }
            }
          }
        } catch (e) {
          console.error(`[connect] préparation des virements interrompue pour ${profileId} :`, e.message);
        }
      }

      return res.status(200).json({ success: true, virementsPretsAConfigurer });
    }

    if (action === "delete") {
      if (!profileId) return res.status(400).json({ error: "profileId requis" });
      const reason = req.body.reason || "";
      const ctx = "bo-action/delete";

      const userRes = await fetch(`${SUPABASE_URL}/auth/v1/admin/users/${profileId}`, { headers });
      const userData = await userRes.json().catch(() => ({}));
      if (!userRes.ok) return res.status(userRes.status === 404 ? 404 : 502).json({ error: "Compte introuvable ou illisible : rien n'a été supprimé." });
      const userEmail = userData.email;

      // ── 1. Les prestations pas encore terminées ─────────────────────────
      //
      // Elles étaient remboursées « au mieux » puis EFFACÉES, remboursement
      // réussi ou non : un échec laissait l'argent chez ALANE, sans prestation
      // ni trace. Les prestations « ouvertes » et « à remplacer », déjà payées,
      // n'étaient même pas remboursées. Désormais chacune est remboursée puis
      // annulée — et le premier échec arrête tout, AVANT que rien soit effacé.
      const enCoursRes = await fetch(
        `${SUPABASE_URL}/rest/v1/missions?or=(prestataire_id.eq.${profileId},client_id.eq.${profileId})`
        + `&status=in.(${STATUTS_EN_COURS.filter(st => st !== "disputed").join(",")})`
        + `&select=id,client_id,prestataire_id,status,started_at,stripe_payment_intent,payout_status,stripe_transfer_id,metier,sector`,
        { headers }
      );
      const enCours = await enCoursRes.json().catch(() => null);
      if (!enCoursRes.ok || !Array.isArray(enCours)) {
        return res.status(502).json({ error: "Prestations du compte illisibles : rien n'a été supprimé. Réessayez." });
      }
      // Une prestation en litige se tranche d'abord : la supprimer effacerait
      // une des deux parties du dossier.
      const litigesRes = await fetch(
        `${SUPABASE_URL}/rest/v1/missions?or=(prestataire_id.eq.${profileId},client_id.eq.${profileId})&status=eq.disputed&select=id&limit=1`,
        { headers }
      );
      const litiges = await litigesRes.json().catch(() => null);
      if (!litigesRes.ok || !Array.isArray(litiges)) return res.status(502).json({ error: "Litiges du compte illisibles : rien n'a été supprimé." });
      if (litiges.length) return res.status(409).json({ error: "Ce compte a une prestation en litige : tranchez-la avant de supprimer le compte." });
      // Une prestation COMMENCÉE se termine d'abord, elle aussi (décision D3
      // d'Alexandre, 14/10/2026). La suppression la remboursait en entier et
      // l'annulait : le prestataire n'était pas payé du travail déjà fait. La
      // suspension, elle, laisse déjà les prestations démarrées aller à leur terme.
      const commencee = enCours.find(m => m.status === "assigned" && m.started_at);
      if (commencee) {
        return res.status(409).json({ error: `Ce compte a une prestation commencée (${commencee.id.slice(0, 8)}) : attendez qu'elle se termine, `
          + "ou interrompez-la, avant de supprimer le compte. Rien n'a été supprimé." });
      }
      // Une somme due à ALANE, active ou contestée, partait avec le compte
      // (étude du 13/10/2026) : on tranche d'abord, comme pour un litige.
      const dues = await creancesOuvertes(profileId, SUPABASE_URL, headers, ctx);
      if (!dues.lisible) return res.status(502).json({ error: "Sommes dues du compte illisibles : rien n'a été supprimé." });
      if (dues.nombre > 0) return res.status(409).json({ error: `Ce compte doit encore ${euros(dues.total)} à ALANE (somme due active ou contestée) : réglez-la, éteignez-la ou abandonnez-la avant de supprimer le compte. Rien n'a été supprimé.` });

      const paiementCarte = (m) => /^pi_/.test(String(m.stripe_payment_intent || ""));
      // Un paiement qui n'est ni une carte ni rien — l'ancien portefeuille
      // (`wallet_…`, retiré le 23/09/2026) — ne se rembourse pas par Stripe.
      // L'annuler sans recréditer le portefeuille faisait perdre la somme au
      // client, à qui l'on annonçait pourtant un remboursement (relecture du
      // 01/10/2026). On s'arrête : c'est à rembourser à la main.
      const autrePaiement = enCours.find(m => m.stripe_payment_intent && !paiementCarte(m));
      if (autrePaiement) {
        return res.status(409).json({ error: `Prestation ${autrePaiement.id.slice(0, 8)} réglée par l'ancien portefeuille : `
          + "à rembourser à la main (recréditer le solde du client) et annuler, avant de supprimer le compte. Rien n'a été supprimé." });
      }
      for (const pm of enCours) {
        if (paiementCarte(pm)) {
          const rb = await rembourserDepuisLeBO(pm, ctx);
          if (!rb.ok) {
            return res.status(rb.code).json({ error: `Prestation ${pm.id.slice(0, 8)} : ${rb.message} Le compte n'a pas été supprimé.` });
          }
          // Le client d'un prestataire supprimé perd sa prestation avant
          // qu'elle ait lieu : son cashback lui revient (règle d'Alexandre du
          // 29/09/2026). Rien à rendre au compte supprimé lui-même.
          if (pm.client_id && pm.client_id !== profileId) {
            await restituerCashback({ id: pm.id, client_id: pm.client_id }, SUPABASE_URL, headers, "suppression_compte");
          }
        }
        if (!await ecrireVerifie(`${SUPABASE_URL}/rest/v1/missions?id=eq.${pm.id}`,
          { status: "cancelled", ...(versementAAnnuler(pm) || pm.payout_status === "held" ? { payout_status: "annule" } : {}) }, headers, ctx)) {
          return res.status(500).json({ error: `Prestation ${pm.id.slice(0, 8)} ${paiementCarte(pm) ? "remboursée mais " : ""}non annulée : `
            + "le compte n'a pas été supprimé. Réessayez." });
        }
        const autre = pm.client_id === profileId ? pm.prestataire_id : pm.client_id;
        if (autre) {
          await notifier({
            user_id: autre, type: "system",
            title: paiementCarte(pm) && autre === pm.client_id ? "Prestation annulée — remboursement en cours" : "Prestation annulée",
            body: autre === pm.client_id
              ? `La prestation "${pm.metier || pm.sector || ""}" a été annulée suite à la fermeture du compte prestataire.`
                + (paiementCarte(pm) ? " Vous êtes intégralement remboursé (5 à 10 jours ouvrés selon votre banque)." : "")
              : `La prestation "${pm.metier || pm.sector || ""}" a été annulée : le compte du client a été fermé.`,
          }, SUPABASE_URL, headers).catch(e => console.error(`[${ctx}] notification non envoyée :`, e?.message));
        }
      }

      // ── 2. Les versements encore dus au prestataire supprimé ─────────────
      //
      // Supprimer un fraudeur sans le payer est l'usage attendu de cette
      // action : les versements sont annulés, et leur montant est annoncé à
      // l'administrateur au lieu d'être passé sous silence. Un virement en
      // cours d'émission se laisse d'abord aboutir.
      const vRes = await fetch(
        `${SUPABASE_URL}/rest/v1/missions?prestataire_id=eq.${profileId}&payout_status=in.(${VERSEMENTS_DUS.join(",")})&select=id,payout_amount,payout_status`,
        { headers }
      );
      const vRows = await vRes.json().catch(() => null);
      if (!vRes.ok || !Array.isArray(vRows)) return res.status(502).json({ error: "Versements du compte illisibles : rien n'a été supprimé." });
      if (vRows.some(m => m.payout_status === "processing")) {
        return res.status(409).json({ error: "Un virement à ce prestataire est en cours d'émission. Réessayez dans quelques minutes." });
      }
      const versementsDus = vRows.reduce((t, m) => t + Number(m.payout_amount || 0), 0);
      if (vRows.length) {
        if (!await ecrireVerifie(`${SUPABASE_URL}/rest/v1/missions?prestataire_id=eq.${profileId}&payout_status=in.(pending,held,failed)`,
          { payout_status: "annule" }, headers, ctx)) {
          return res.status(500).json({ error: "Les versements dus n'ont pas pu être annulés : le compte n'a pas été supprimé." });
        }
        console.warn(`[${ctx}] ${vRows.length} versement(s) annulé(s) pour ${profileId}, ${versementsDus.toFixed(2)} € — `
          + `prestations : ${vRows.map(m => m.id).join(", ")}`);
      }

      // ── 3. L'abonnement : sans résiliation, Stripe continuerait de prélever ─
      if (!await resilierAbonnement(profileId, SUPABASE_URL, headers, ctx)) {
        return res.status(502).json({ error: "L'abonnement Stripe n'a pas pu être résilié : le compte n'a pas été supprimé. Réessayez." });
      }

      // ── 4. Empreinte anti-recréation ─────────────────────────────────────
      // Le SIRET d'un prestataire est dans `siret` ; `kbis` n'est renseigné que
      // pour les clients professionnels. Seul `kbis` était lu : un prestataire
      // supprimé se réinscrivait avec le même SIRET sans être reconnu.
      const meta = userData.user_metadata || {};
      const telephone = meta.telephone || null;
      const savedProfileRes = await fetch(
        `${SUPABASE_URL}/rest/v1/profiles?id=eq.${profileId}&select=missions_completed_month,plan_abonnement,rib,siret&limit=1`,
        { headers }
      );
      const savedProfileRows = savedProfileRes.ok ? await savedProfileRes.json().catch(() => []) : [];
      // La fiche d'abord : le navigateur ne peut pas l'écrire, user_metadata si (13/11/2026).
      const siret     = (Array.isArray(savedProfileRows) && savedProfileRows[0]?.siret) || meta.siret || meta.kbis || null;
      const savedProfile = Array.isArray(savedProfileRows) && savedProfileRows.length > 0 ? savedProfileRows[0] : {};
      // L'empreinte anti-recréation doit rester calculable après la sortie de l'IBAN
      // du jeton : `profiles.rib` d'abord, ancien emplacement en repli.
      const ribSuppr  = savedProfile.rib || meta.rib;
      const iban      = ribSuppr ? String(ribSuppr).replace(/\s/g, "").toUpperCase() : null;
      // Calculée ici, inscrite une fois le compte supprimé (`inscrireListeNoire`).
      const empreinteBL = (userEmail || telephone || iban || siret)
        ? ligneListeNoire({ email: userEmail, telephone, iban, siret }, {
          reason:                   reason ? `account_deleted: ${reason}` : "account_deleted",
          missions_completed_month: savedProfile.missions_completed_month || 0,
          plan_abonnement:          savedProfile.plan_abonnement || "free",
        })
        : null;

      // ── 5. Effacement ────────────────────────────────────────────────────
      //
      // Les prestations ne sont plus effacées : factures (dix ans, art.
      // L.123-22 C. com.), virements, déclaration DAC7 et historique de l'autre
      // partie en dépendent. Elles sont anonymisées, et la suppression du
      // compte vide le lien vers la personne (migration
      // 2026-09-30_comptes_supprimes_prestations_conservees).
      await fetch(`${SUPABASE_URL}/rest/v1/notifications?user_id=eq.${profileId}`, {
        method: "DELETE",
        headers: { ...headers, "Prefer": "return=minimal" },
      });
      await fetch(`${SUPABASE_URL}/rest/v1/candidatures?prestataire_id=eq.${profileId}`, {
        method: "DELETE",
        headers: { ...headers, "Prefer": "return=minimal" },
      });
      await anonymiserPrestations(profileId, SUPABASE_URL, headers, ctx);
      await fetch(`${SUPABASE_URL}/rest/v1/support_tickets?user_id=eq.${profileId}`, {
        method: "DELETE",
        headers: { ...headers, "Prefer": "return=minimal" },
      });
      // Les fichiers aussi : seules les fiches étaient effacées, et les pièces
      // d'identité restaient dans le stockage.
      if (!await effacerPieces(profileId, SUPABASE_URL, headers, ctx)) {
        // Supprimer le compte maintenant laisserait les pièces d'identité dans
        // le stockage, sans fiche ni compte pour les retrouver — et l'écran
        // dirait « supprimé ». Le compte reste : un nouvel essai les retrouve
        // par le dossier `{id}/`.
        return res.status(502).json({ error: "Les pièces du compte n'ont pas pu être effacées du stockage : "
          + "le compte n'a pas été supprimé. Réessayez dans quelques minutes." });
      }

      // Les données sont effacées : l'empreinte s'inscrit même si la suppression
      // du compte échoue ici — vidé, il ne sert plus, et l'empreinte ne doit pas
      // se perdre si la suppression est terminée à la main (relecture du 20/10/2026).
      const compteSupprime = await supprimerCompteAuth(profileId, SUPABASE_URL, headers, ctx);
      await inscrireListeNoire(SUPABASE_URL, headers, empreinteBL, `${ctx} ${profileId}`);
      if (!compteSupprime) {
        return res.status(500).json({ error: "Les données du compte ont été effacées, mais le compte lui-même n'a pas pu être supprimé. "
          + "Si ce prestataire a déjà travaillé, vérifiez que la migration 2026-09-30_comptes_supprimes_prestations_conservees est appliquée." });
      }

      await journaliser("delete", { target_id: profileId, target_email: userEmail || null,
        details: { reason: reason || null, prestations_annulees: enCours.length, versements_annules: Math.round(versementsDus * 100) / 100 } });

      // Le courriel part APRÈS la suppression : il l'annonçait avant, y compris
      // quand elle échouait ensuite.
      if (userEmail) {
        const reasonBlock = reason ? `<p><strong>Raison communiquée :</strong> ${esc(reason)}</p>` : "";
        await sendEmail({
          to: userEmail,
          subject: "Votre compte ALANE a été supprimé",
          html: emailHtml(`<p>Bonjour,</p><p>Nous vous informons que votre compte <strong>ALANE</strong> a été supprimé par notre équipe d'administration.</p>${reasonBlock}<p>Si vous pensez qu'il s'agit d'une erreur, contactez notre support depuis l'application.</p>`),
        });
      }
      return res.status(200).json({ success: true, versementsDus: Math.round(versementsDus * 100) / 100 });
    }

    if (action === "suspend") {
      if (!profileId) return res.status(400).json({ error: "profileId requis" });
      // Le motif est OBLIGATOIRE depuis la réécriture de l'article 16.2 : la
      // suspension conservatoire doit être « notifiée par écrit et motivée au
      // plus tard au moment où elle prend effet » (règlement P2B, art. 4). Il
      // était facultatif, et le courriel partait alors sans aucune explication —
      // le destinataire ne pouvait donc ni comprendre, ni contester utilement.
      const reason = (req.body.reason || "").trim();
      if (reason.length < 10) {
        return res.status(400).json({
          error: "Un motif d'au moins 10 caractères est requis : il est communiqué à l'intéressé, "
               + "qui doit pouvoir le contester (CGPS art. 16.2).",
        });
      }
      const userRes = await fetch(`${SUPABASE_URL}/auth/v1/admin/users/${profileId}`, { headers });
      const userData = await userRes.json();
      const userEmail = userData.email;
      // Le résultat est vérifié AVANT l'e-mail. Jusqu'au 23/09/2026, la contrainte
      // `profiles_status_check` ignorait « suspended » : la base refusait, l'écriture
      // n'était pas relue, et l'intéressé recevait « votre compte est suspendu » en
      // gardant tous ses accès.
      const suspension = await fetch(`${SUPABASE_URL}/rest/v1/profiles?id=eq.${profileId}`, { method:"PATCH", headers:{...headers,"Prefer":"return=minimal"}, body: JSON.stringify({ status:"suspended" }) });
      if (!suspension.ok) {
        const detail = await suspension.text().catch(() => "");
        console.error(`[suspend] ${profileId} NON suspendu (${suspension.status}) : ${detail.slice(0, 200)}`);
        return res.status(500).json({ error: "La suspension n'a pas été enregistrée : aucun e-mail n'a été envoyé." });
      }
      if (userEmail) {
        await sendEmail({
          to: userEmail,
          subject: "Votre compte ALANE a été suspendu",
          html: emailHtml(
            `<p>Bonjour,</p>`
            + `<p>Votre compte <strong>ALANE</strong> est suspendu à titre conservatoire, le temps de la vérification des faits.</p>`
            + `<p><strong>Motif :</strong> ${esc(reason)}</p>`
            + `<p>Conformément à l'article 16.2 des conditions, vous disposez de <strong>quinze jours</strong> pour `
            + `présenter vos observations à <strong>support@alane.fr</strong>. La suspension est levée sans délai `
            + `si le motif n'est pas établi.</p>`
          ),
        });
      }
      // ── Les prestations à venir du prestataire suspendu (30/09/2026) ─────
      //
      // Suspendu, il ne peut plus se connecter : ses prestations acceptées
      // restaient pourtant à son nom, et le client attendait quelqu'un qui ne
      // viendrait pas, sans en être prévenu. Décision d'Alexandre : chacune est
      // annulée, le client intégralement remboursé et prévenu. Une prestation
      // déjà démarrée reste en place — il est à l'œuvre — mais elle est
      // signalée à l'administrateur.
      const annulees = [], echecs = [], enCoursDemarrees = [];
      const pr = await fetch(
        `${SUPABASE_URL}/rest/v1/missions?prestataire_id=eq.${profileId}`
        + `&status=in.(pending_acceptance,assigned,needs_replacement)`
        + `&select=id,client_id,prestataire_id,status,started_at,stripe_payment_intent,payout_status,stripe_transfer_id,metier,sector,date`,
        { headers }
      );
      const aVenir = await pr.json().catch(() => null);
      if (!pr.ok || !Array.isArray(aVenir)) {
        console.error(`[suspend] prestations de ${profileId} illisibles (${pr.status}) — rien n'a été annulé`);
        echecs.push({ id: null, message: "Prestations illisibles : vérifiez-les à la main." });
      } else {
        for (const m of aVenir) {
          if (m.started_at) { enCoursDemarrees.push(m.id); continue; }
          if (m.stripe_payment_intent && !/^pi_/.test(String(m.stripe_payment_intent))) {
            // Ancien portefeuille (`wallet_…`) : Stripe ne le rembourse pas, et
            // l'annuler sans recréditer le solde ferait perdre la somme au
            // client, prévenu d'un « remboursement » (relecture du 01/10/2026).
            echecs.push({ id: m.id, message: `Prestation ${m.id.slice(0, 8)} réglée par l'ancien portefeuille : à rembourser et annuler à la main.` });
            continue;
          }
          if (/^pi_/.test(String(m.stripe_payment_intent || ""))) {
            const rb = await rembourserDepuisLeBO(m, "bo-action/suspend");
            if (!rb.ok) { echecs.push({ id: m.id, message: rb.message }); continue; }
            if (m.client_id) await restituerCashback({ id: m.id, client_id: m.client_id }, SUPABASE_URL, headers, "suspension_prestataire");
          }
          if (!await ecrireVerifie(`${SUPABASE_URL}/rest/v1/missions?id=eq.${m.id}&status=in.(pending_acceptance,assigned,needs_replacement)`,
            { status: "cancelled", ...(versementAAnnuler(m) ? { payout_status: "annule" } : {}) }, headers, "bo-action/suspend")) {
            echecs.push({ id: m.id, message: "Remboursée, mais non annulée : annulez-la à la main avant tout versement." });
            continue;
          }
          annulees.push(m.id);
          if (m.client_id) {
            await notifier({
              user_id: m.client_id, type: "mission", ref_id: m.id,
              title: "Prestation annulée — remboursement intégral",
              body: `Votre prestataire ne peut plus assurer la prestation « ${m.metier || m.sector || ""} »${m.date ? ` du ${m.date}` : ""}. `
                  + "Elle est annulée et vous êtes intégralement remboursé, frais de service compris (5 à 10 jours ouvrés selon votre banque).",
            }, SUPABASE_URL, headers).catch(e => console.error("[bo-action/suspend] client non prévenu :", e?.message));
          }
        }
      }

      // ── Les réservations à venir du CLIENT suspendu (décision du 24/12/2026) ──
      // Elles restaient prévues, sans que le prestataire le sache : il pouvait
      // travailler pour un compte suspendu pour fraude. Même traitement que
      // pour un prestataire suspendu : celles qui n'ont pas commencé sont
      // annulées et remboursées en entier, le prestataire est prévenu — sans le
      // motif, qui ne le regarde pas. Celles déjà commencées sont signalées.
      const rc = await fetch(
        `${SUPABASE_URL}/rest/v1/missions?client_id=eq.${profileId}`
        + `&status=in.(open,pending_acceptance,assigned,needs_replacement)`
        + `&select=id,client_id,prestataire_id,status,started_at,stripe_payment_intent,payout_status,stripe_transfer_id,metier,sector,date`,
        { headers }
      );
      const reservations = await rc.json().catch(() => null);
      if (!rc.ok || !Array.isArray(reservations)) {
        console.error(`[suspend] réservations du client ${profileId} illisibles (${rc.status}) — rien n'a été annulé`);
        echecs.push({ id: null, message: "Réservations du client illisibles : vérifiez-les à la main." });
      } else {
        let clientStripeSuspendu; // lu une fois, à la première réservation sans paiement
        for (const m of reservations) {
          if (m.started_at) { enCoursDemarrees.push(m.id); continue; }
          if (m.stripe_payment_intent && !/^pi_/.test(String(m.stripe_payment_intent))) {
            echecs.push({ id: m.id, message: `Réservation ${m.id.slice(0, 8)} réglée par l'ancien portefeuille : à rembourser et annuler à la main.` });
            continue;
          }
          if (!m.stripe_payment_intent) {
            // Un paiement peut avoir abouti sans encore être rattaché (application
            // fermée avant l'affectation). Annulée ainsi, la réservation sortait de
            // tout ce qui relit les paiements orphelins, et l'argent restait
            // encaissé (relecture du 30/12/2026). Dans le doute, on n'annule pas.
            const cleSuspension = (process.env.STRIPE_SECRET_KEY || "").replace(/\s/g, "");
            let orphelins = null;
            try {
              orphelins = cleSuspension ? await paiementsAboutisDe(m.id, cleSuspension) : null;
              // La recherche de Stripe peut avoir une minute de retard : un
              // paiement abouti juste avant la suspension n'y figurait pas. La
              // liste des paiements du client, elle, est à jour (31/12/2026).
              if (orphelins && !orphelins.aRendre.length && !orphelins.enCours.length) {
                if (clientStripeSuspendu === undefined) {
                  const cs = await fetch(`${SUPABASE_URL}/rest/v1/profiles?id=eq.${profileId}&select=stripe_customer_id`, { headers });
                  const csd = await cs.json().catch(() => null);
                  if (!cs.ok || !Array.isArray(csd)) throw new Error(`fiche Stripe du client illisible (${cs.status})`);
                  clientStripeSuspendu = csd[0]?.stripe_customer_id || null;
                }
                if (clientStripeSuspendu) {
                  const abouti = await paiementDejaAbouti({ missionId: m.id, clientId: profileId, customerId: clientStripeSuspendu, cle: cleSuspension });
                  if (abouti) orphelins = { ...orphelins, aRendre: [abouti] };
                }
              }
            } catch (e) {
              orphelins = null;
              console.error(`[suspend] paiements de la réservation ${m.id} illisibles :`, e.message);
            }
            if (!orphelins || orphelins.aRendre.length || orphelins.enCours.length) {
              echecs.push({ id: m.id, message: orphelins
                ? `Réservation ${m.id.slice(0, 8)} : un paiement non rattaché existe — à rembourser chez Stripe puis annuler à la main.`
                : `Réservation ${m.id.slice(0, 8)} : paiements illisibles — vérifier chez Stripe avant de l'annuler à la main.` });
              continue;
            }
          }
          if (/^pi_/.test(String(m.stripe_payment_intent || ""))) {
            const rb = await rembourserDepuisLeBO(m, "bo-action/suspend-client");
            if (!rb.ok) { echecs.push({ id: m.id, message: rb.message }); continue; }
            await restituerCashback({ id: m.id, client_id: m.client_id }, SUPABASE_URL, headers, "suspension_client");
          }
          if (!await ecrireVerifie(`${SUPABASE_URL}/rest/v1/missions?id=eq.${m.id}&status=in.(open,pending_acceptance,assigned,needs_replacement)`,
            { status: "cancelled", ...(versementAAnnuler(m) ? { payout_status: "annule" } : {}) }, headers, "bo-action/suspend-client")) {
            echecs.push({ id: m.id, message: "Remboursée, mais non annulée : annulez-la à la main avant tout versement." });
            continue;
          }
          annulees.push(m.id);
          if (m.prestataire_id) {
            await notifier({
              user_id: m.prestataire_id, type: "mission", ref_id: m.id,
              title: "Prestation annulée par ALANE",
              body: `La prestation « ${m.metier || m.sector || ""} »${m.date ? ` du ${m.date}` : ""} est annulée par ALANE. `
                  + "Vous n'avez rien à faire et ne vous déplacez pas ; ce créneau est de nouveau libre.",
            }, SUPABASE_URL, headers).catch(e => console.error("[bo-action/suspend] prestataire non prévenu :", e?.message));
          }
        }
      }

      await fetch(`${SUPABASE_URL}/rest/v1/bo_logs`, { method:"POST", headers:{...headers,"Prefer":"return=minimal"}, body: JSON.stringify({ action:"suspend", target_id:profileId, target_email:userEmail||null, reason:reason||null, details:{ annulees, echecs, en_cours_demarrees: enCoursDemarrees } }) }).catch(e => console.error("[bo-action/suspend] échec ignoré :", e?.message));
      return res.status(200).json({ success: true, annulees: annulees.length, echecs, enCoursDemarrees });
    }

    // ── Résiliation avec préavis (CGPS art. 16.2, règlement P2B art. 4) ──
    //
    // Le règlement impose TRENTE JOURS de préavis avant de résilier le compte
    // d'un utilisateur professionnel. Le backoffice ne savait que supprimer
    // immédiatement : la clause promettait un délai que l'outil ne tenait pas.
    //
    // Le compte continue de fonctionner pendant le préavis — un préavis n'est
    // pas une suspension. Pour écarter quelqu'un tout de suite, c'est la
    // suspension conservatoire qui s'applique, et elle existe déjà.
    if (action === "programmer_resiliation") {
      if (!profileId) return res.status(400).json({ error: "profileId requis" });
      const motif = (req.body.reason || "").trim();
      if (motif.length < 10) {
        return res.status(400).json({
          error: "Un motif d'au moins 10 caractères est requis : il est notifié à l'intéressé, "
               + "qui doit pouvoir le contester (CGPS art. 16.2).",
        });
      }
      // Trente jours au minimum. L'administrateur peut allonger, jamais réduire :
      // c'est un plancher réglementaire, pas un réglage de confort.
      const jours = Math.max(30, Number(req.body.jours) || 30);
      const effet = new Date(Date.now() + jours * 86400000);

      const maj = await fetch(`${SUPABASE_URL}/rest/v1/profiles?id=eq.${profileId}`, {
        method: "PATCH", headers: { ...headers, "Prefer": "return=representation" },
        body: JSON.stringify({
          resiliation_prevue_at: effet.toISOString(),
          resiliation_motif: motif,
          resiliation_notifiee_at: new Date().toISOString(),
        }),
      });
      const rows = await maj.json().catch(() => []);
      if (!maj.ok || !Array.isArray(rows) || rows.length === 0) {
        console.error(`[programmer_resiliation] échec pour ${profileId} (${maj.status}) — vérifier `
          + "que la migration 2026-08-16_preavis_resiliation.sql est appliquée.");
        return res.status(503).json({ error: "Résiliation non programmée — migration non appliquée ?" });
      }

      const effetLe = effet.toLocaleDateString("fr-FR", { timeZone: "Europe/Paris", day: "numeric", month: "long", year: "numeric" });
      const uRes = await fetch(`${SUPABASE_URL}/auth/v1/admin/users/${profileId}`, { headers });
      const uData = await uRes.json().catch(() => ({}));
      if (uData?.email) {
        await sendEmail({
          to: uData.email,
          subject: `Résiliation de votre compte ALANE au ${effetLe}`,
          html: emailHtml(
            `<p>Bonjour,</p>`
            + `<p>Nous vous informons que votre compte <strong>ALANE</strong> sera résilié le `
            + `<strong>${esc(effetLe)}</strong>, soit dans ${jours} jours.</p>`
            + `<p><strong>Motif :</strong> ${esc(motif)}</p>`
            + `<p>Votre compte fonctionne normalement jusqu'à cette date : vous pouvez honorer vos `
            + `prestations en cours et percevoir les versements correspondants.</p>`
            + `<p>Vous pouvez contester cette décision en écrivant à <strong>support@alane.fr</strong>. `
            + `Votre demande sera examinée de façon contradictoire, et la résiliation annulée si le `
            + `motif n'est pas établi.</p>`
          ),
        }).catch(e => console.error(`[programmer_resiliation] e-mail NON envoyé à ${profileId} :`, e.message));
      }
      await notifier({ user_id: profileId, type: "system",
          title: "Résiliation de votre compte",
          body: `Votre compte sera résilié le ${effetLe}. Motif : ${motif}. `
              + `Vous pouvez contester à support@alane.fr — la décision est réexaminée de façon contradictoire.`}, SUPABASE_URL, headers).catch(e => console.error("[bo-action/programmer_resiliation] échec ignoré :", e?.message));

      await fetch(`${SUPABASE_URL}/rest/v1/bo_logs`, { method: "POST", headers: { ...headers, "Prefer": "return=minimal" },
        body: JSON.stringify({ action: "programmer_resiliation", target_id: profileId, target_email: uData?.email || null, reason: motif }) }).catch(e => console.error("[bo-action/programmer_resiliation] échec ignoré :", e?.message));
      return res.status(200).json({ success: true, effet: effet.toISOString() });
    }

    if (action === "annuler_resiliation") {
      if (!profileId) return res.status(400).json({ error: "profileId requis" });
      const maj = await fetch(`${SUPABASE_URL}/rest/v1/profiles?id=eq.${profileId}&resiliation_prevue_at=not.is.null`, {
        method: "PATCH", headers: { ...headers, "Prefer": "return=representation" },
        body: JSON.stringify({ resiliation_prevue_at: null, resiliation_motif: null, resiliation_notifiee_at: null }),
      });
      const rows = await maj.json().catch(() => []);
      if (!maj.ok || !Array.isArray(rows) || rows.length === 0) {
        return res.status(409).json({ error: "Aucune résiliation programmée sur ce compte." });
      }
      await notifier({ user_id: profileId, type: "system",
          title: "Résiliation annulée ✅",
          body: "Après examen, la résiliation de votre compte est annulée. Votre accès reste inchangé."}, SUPABASE_URL, headers).catch(e => console.error("[bo-action/annuler_resiliation] échec ignoré :", e?.message));
      await fetch(`${SUPABASE_URL}/rest/v1/bo_logs`, { method: "POST", headers: { ...headers, "Prefer": "return=minimal" },
        body: JSON.stringify({ action: "annuler_resiliation", target_id: profileId }) }).catch(e => console.error("[bo-action/annuler_resiliation] échec ignoré :", e?.message));
      return res.status(200).json({ success: true });
    }

    if (action === "unsuspend") {
      if (!profileId) return res.status(400).json({ error: "profileId requis" });
      const userRes = await fetch(`${SUPABASE_URL}/auth/v1/admin/users/${profileId}`, { headers });
      const userData = await userRes.json();
      const userEmail = userData.email;
      const reactivation = await fetch(`${SUPABASE_URL}/rest/v1/profiles?id=eq.${profileId}`, { method:"PATCH", headers:{...headers,"Prefer":"return=minimal"}, body: JSON.stringify({ status:"approved" }) });
      if (!reactivation.ok) {
        const detail = await reactivation.text().catch(() => "");
        console.error(`[unsuspend] ${profileId} NON réactivé (${reactivation.status}) : ${detail.slice(0, 200)}`);
        return res.status(500).json({ error: "La réactivation n'a pas été enregistrée : aucun e-mail n'a été envoyé." });
      }
      if (userEmail) {
        await sendEmail({ to: userEmail, subject: "Votre compte ALANE a été réactivé", html: emailHtml(`<p>Bonjour,</p><p>Votre compte <strong>ALANE</strong> a été réactivé. Vous pouvez à nouveau vous connecter normalement.</p>`) });
      }
      await fetch(`${SUPABASE_URL}/rest/v1/bo_logs`, { method:"POST", headers:{...headers,"Prefer":"return=minimal"}, body: JSON.stringify({ action:"unsuspend", target_id:profileId, target_email:userEmail||null }) }).catch(e => console.error("[bo-action/unsuspend] échec ignoré :", e?.message));
      return res.status(200).json({ success: true });
    }

    if (action === "reset_trial") {
      if (!profileId) return res.status(400).json({ error: "profileId requis" });
      await fetch(`${SUPABASE_URL}/rest/v1/profiles?id=eq.${profileId}`, {
        method: "PATCH",
        headers: { ...headers, "Prefer": "return=minimal" },
        body: JSON.stringify({ trial_exhausted: false, missions_completed_month: 0 }),
      });
      await fetch(`${SUPABASE_URL}/rest/v1/bo_logs`, {
        method: "POST",
        headers: { ...headers, "Prefer": "return=minimal" },
        body: JSON.stringify({ action: "reset_trial", target_id: profileId }),
      }).catch(e => console.error("[bo-action/reset_trial] échec ignoré :", e?.message));
      return res.status(200).json({ success: true });
    }

    if (action === "set_subscription") {
      const { plan, end_date } = body;
      if (!profileId || !plan) return res.status(400).json({ error: "profileId + plan requis" });
      // C'est `profiles` que lit l'application : sans cette écriture, rien ne change.
      if (!await ecrireVerifie(`${SUPABASE_URL}/rest/v1/profiles?id=eq.${profileId}`, { plan_abonnement:plan, subscription_end_date:end_date||null }, headers, "bo-action/set_subscription")) {
        return res.status(500).json({ error: "L'abonnement n'a pas pu être modifié." });
      }
      const getR = await fetch(`${SUPABASE_URL}/auth/v1/admin/users/${profileId}`, { headers });
      const existingUser = getR.ok ? await getR.json() : {};
      const existingMeta = existingUser.user_metadata || {};
      await fetch(`${SUPABASE_URL}/auth/v1/admin/users/${profileId}`, { method:"PUT", headers, body: JSON.stringify({ user_metadata:{ ...existingMeta, plan_abonnement:plan, subscription_end_date:end_date||null } }) }).catch(e => console.error("[bo-action/set_subscription] échec ignoré :", e?.message));
      const planLabels = { free:"Gratuit", premium:"Premium", elite:"Elite" };
      const planLabel = planLabels[plan] || plan;
      await notifier({ user_id:profileId, type:"system", title:`Abonnement mis à jour → ${planLabel}`, body:end_date?`Votre abonnement ${planLabel} est actif jusqu'au ${new Date(end_date).toLocaleDateString("fr-FR")}.`:`Votre abonnement a été mis à jour vers ${planLabel}.`}, SUPABASE_URL, headers).catch(e => console.error("[bo-action/set_subscription] échec ignoré :", e?.message));
      await fetch(`${SUPABASE_URL}/rest/v1/bo_logs`, { method:"POST", headers:{...headers,"Prefer":"return=minimal"}, body: JSON.stringify({ action:"set_subscription", target_id:profileId, details:{ plan, end_date } }) }).catch(e => console.error("[bo-action/set_subscription] échec ignoré :", e?.message));
      return res.status(200).json({ success: true });
    }

    // Offrir un abonnement à un prestataire (14/12/2026) : un plan payant ET une
    // date de fin, sans prélèvement. La règle est dans api/_abonnement.js.
    if (action === "offrir_abonnement") {
      if (!isUuidId(profileId)) return res.status(400).json({ error: "profileId invalide" });
      const { plan, mois } = body;
      const lu = await fetch(`${SUPABASE_URL}/rest/v1/profiles?id=eq.${profileId}`
        + "&select=role,plan_abonnement,subscription_end_date,stripe_subscription_id&limit=1", { headers });
      if (!lu.ok) {
        console.error("[bo-action/offrir_abonnement] lecture du profil refusée :", lu.status);
        return res.status(500).json({ error: "Le profil n'a pas pu être lu. Rien n'a été offert." });
      }
      const [profil] = await lu.json();
      const calcul = finAbonnementOffert(profil, plan, Number(mois));
      if (calcul.erreur) return res.status(400).json({ error: calcul.erreur });
      const fin = calcul.fin;
      // L'écriture ne s'applique qu'au profil tel qu'il vient d'être lu : un
      // paiement Stripe ou une autre offre arrivés entre-temps ne sont pas
      // écrasés (deux offres simultanées partaient de la même fin, et l'une
      // était perdue alors que les deux étaient annoncées — relecture du 16/12/2026).
      const egal = (col, v) => `&${col}=${v === null || v === undefined ? "is.null" : `eq.${encodeURIComponent(v)}`}`;
      const ecrit = await fetch(`${SUPABASE_URL}/rest/v1/profiles?id=eq.${profileId}&stripe_subscription_id=is.null`
        + egal("plan_abonnement", profil.plan_abonnement) + egal("subscription_end_date", profil.subscription_end_date), {
        method: "PATCH", headers: { ...headers, "Prefer": "return=representation" },
        body: JSON.stringify({ plan_abonnement: plan, subscription_end_date: fin, trial_exhausted: false }),
      }).catch(e => { console.error("[bo-action/offrir_abonnement] écriture impossible :", e?.message); return null; });
      const lignes = ecrit?.ok ? await ecrit.json().catch(() => null) : null;
      if (!ecrit?.ok || !Array.isArray(lignes)) {
        console.error(`[bo-action/offrir_abonnement] écriture NON enregistrée pour ${profileId} (${ecrit?.status}).`);
        return res.status(500).json({ error: "L'abonnement n'a pas pu être enregistré. Rien n'a été offert." });
      }
      if (lignes.length === 0) {
        return res.status(409).json({ error: "L'abonnement de ce prestataire vient de changer (paiement ou autre offre) : rechargez la fiche et réessayez. Rien n'a été offert." });
      }
      // La copie des métadonnées : c'est elle que lit l'écran « Mon abonnement ».
      let email = null;
      const u = await fetch(`${SUPABASE_URL}/auth/v1/admin/users/${profileId}`, { headers })
        .catch(e => { console.error("[bo-action/offrir_abonnement] lecture du compte impossible :", e?.message); return null; });
      if (u?.ok) {
        const compte = await u.json();
        email = compte.email || null;
        const copie = await fetch(`${SUPABASE_URL}/auth/v1/admin/users/${profileId}`, { method: "PUT", headers,
          body: JSON.stringify({ user_metadata: { ...(compte.user_metadata || {}), plan_abonnement: plan, subscription_end_date: fin } }) })
          .catch(e => { console.error("[bo-action/offrir_abonnement] copie user_metadata impossible :", e?.message); return null; });
        if (!copie?.ok) console.error(`[bo-action/offrir_abonnement] copie user_metadata de ${profileId} non mise à jour (${copie?.status}) — l'écran « Mon abonnement » peut afficher l'ancien plan.`);
      } else {
        console.error(`[bo-action/offrir_abonnement] compte ${profileId} illisible (${u?.status}) : ni copie des métadonnées ni e-mail.`);
      }
      const formule = plan === "elite" ? "Elite" : "Premium";
      const jusquau = new Date(`${fin}T12:00:00Z`).toLocaleDateString("fr-FR", { timeZone: "Europe/Paris", day: "numeric", month: "long", year: "numeric" });
      const texte = `L'équipe ALANE vous offre la formule ${formule}, jusqu'au ${jusquau} inclus. Aucun paiement ne vous sera demandé : à cette date, votre compte repassera simplement à l'offre gratuite.`;
      await notifier({ user_id: profileId, type: "system", title: `🎁 La formule ${formule} vous est offerte`, body: texte }, SUPABASE_URL, headers)
        .catch(e => console.error("[bo-action/offrir_abonnement] notification non envoyée :", e?.message));
      if (email) {
        await sendEmail({ to: email, subject: `La formule ${formule} vous est offerte`,
          html: emailHtml(`<p>Bonjour,</p><p>${esc(texte)}</p><p>Vous pouvez le vérifier dans votre espace, rubrique « Mon abonnement ».</p><p>L'équipe ALANE</p>`) })
          .catch(e => console.error("[bo-action/offrir_abonnement] e-mail non envoyé :", e?.message));
      }
      await fetch(`${SUPABASE_URL}/rest/v1/bo_logs`, { method:"POST", headers:{...headers,"Prefer":"return=minimal"},
        body: JSON.stringify({ action:"offrir_abonnement", target_id:profileId, target_email:email, details:{ plan, mois:Number(mois), fin, prolonge:calcul.prolonge } }) })
        .catch(e => console.error("[bo-action/offrir_abonnement] journal non écrit :", e?.message));
      return res.status(200).json({ success: true, plan, fin, prolonge: calcul.prolonge });
    }

    if (action === "stats") {
      // Lecture complète (api/_lignes.js) : PostgREST s'arrête à 1 000 lignes, et
      // les compteurs du tableau de bord plafonnaient à 1 000 comptes et 1 000
      // prestations, chiffre d'affaires compris (relevé le 08/10/2026).
      let profiles, missions, tickets;
      try {
        [profiles, missions, tickets] = await Promise.all([
          lireTout(`${SUPABASE_URL}/rest/v1/profiles?select=role,status,created_at`, headers),
          lireTout(`${SUPABASE_URL}/rest/v1/missions?select=status,sector,montant_total,created_at`, headers),
          lireTout(`${SUPABASE_URL}/rest/v1/support_tickets?select=status`, headers),
        ]);
      } catch (e) {
        console.error("[bo stats] lecture impossible :", e.message);
        return res.status(502).json({ error: "Statistiques illisibles" });
      }
      const recentRes = await fetch(`${SUPABASE_URL}/rest/v1/profiles?select=prenom,nom,role,status,created_at&order=created_at.desc&limit=6`, { headers });
      const recent    = await recentRes.json();

      const p = Array.isArray(profiles) ? profiles : [];
      const m = Array.isArray(missions) ? missions : [];
      const t = Array.isArray(tickets)  ? tickets  : [];
      const r = Array.isArray(recent)   ? recent   : [];

      const clients      = p.filter(x => x.role === "client").length;
      const prestataires = p.filter(x => x.role === "prestataire").length;
      const pending      = p.filter(x => x.status === "pending").length;

      const mOpen      = m.filter(x => x.status === "open").length;
      const mAssigned  = m.filter(x => x.status === "assigned").length;
      const mCompleted = m.filter(x => x.status === "completed").length;
      const mClosed    = m.filter(x => x.status === "closed").length;
      const mTotal     = m.length;
      const tauxCompletion = mTotal > 0 ? Math.round((mCompleted / mTotal) * 100) : 0;
      const caTotal    = m.filter(x => x.status === "completed")
        .reduce((acc, x) => acc + (Number(x.montant_total) || 0), 0);
      const caMoyen    = mCompleted > 0 ? Math.round((caTotal / mCompleted) * 100) / 100 : 0;

      const ticketsOpen = t.filter(x => x.status === "open").length;

      // Missions par secteur
      const sectorMap = {};
      m.forEach(x => {
        if (!x.sector) return;
        sectorMap[x.sector] = (sectorMap[x.sector] || 0) + 1;
      });
      const sectorTotal = Object.values(sectorMap).reduce((a,b)=>a+b, 0) || 1;
      const SECTOR_META = {
        logistique:   { label:"Logistique",   icon:"📦", color:"#81C784" },
        btp:          { label:"BTP",           icon:"🏗️", color:"#FF8A65" },
        restauration: { label:"Restauration",  icon:"🍽️", color:"#F06292" },
        proprete:     { label:"Propreté",      icon:"🧹", color:"#4FC3F7" },
        commercial:   { label:"Commercial",    icon:"💼", color:"#BA68C8" },
        hotellerie:   { label:"Hôtellerie",    icon:"🏨", color:"#FFB74D" },
        distribution: { label:"Distribution",  icon:"🛒", color:"#4DB6AC" },
        divers:       { label:"Divers",        icon:"✨", color:"#7986CB" },
      };
      const sectors = Object.entries(sectorMap)
        .sort((a,b) => b[1]-a[1])
        .map(([id, count]) => ({
          id, ...SECTOR_META[id],
          missions: count,
          pct: Math.round((count / sectorTotal) * 100),
        }));

      // Monthly time-series (last 6 months)
      const now = new Date();
      const last6months = Array.from({ length: 6 }, (_, i) => {
        const d = new Date(now.getFullYear(), now.getMonth() - (5 - i), 1);
        return d.toISOString().slice(0, 7);
      });
      const signupsByMonth = Object.fromEntries(last6months.map(mo => [mo, 0]));
      const missionsByMonth = Object.fromEntries(last6months.map(mo => [mo, 0]));
      const caByMonth = Object.fromEntries(last6months.map(mo => [mo, 0]));
      p.forEach(x => {
        const mo = x.created_at?.slice(0, 7);
        if (mo && signupsByMonth[mo] !== undefined) signupsByMonth[mo]++;
      });
      m.forEach(x => {
        const mo = x.created_at?.slice(0, 7);
        if (mo && missionsByMonth[mo] !== undefined) {
          missionsByMonth[mo]++;
          if (x.status === "completed") caByMonth[mo] = (caByMonth[mo] || 0) + (Number(x.montant_total) || 0);
        }
      });
      const monthLabels = last6months.map(mo => {
        const [y, mIdx] = mo.split("-");
        return new Date(Number(y), Number(mIdx) - 1, 1).toLocaleDateString("fr-FR", { month:"short" });
      });

      return res.status(200).json({
        users:        { clients, prestataires, total: clients + prestataires, pending },
        missions:     { total: mTotal, open: mOpen, assigned: mAssigned, terminees: mCompleted, closed: mClosed, tauxCompletion },
        finance:      { caTotal: Math.round(caTotal * 100) / 100, caMoyen },
        tickets:      { open: ticketsOpen, total: t.length },
        sectors,
        recentUsers:  r,
        signupsByMonth,
        missionsByMonth,
        caByMonth,
        monthLabels,
      });
    }

    if (action === "list_tickets") {
      // Lecture complète : au-delà de 1 000 tickets, les plus anciens disparaissaient.
      let data;
      try {
        data = await lireTout(`${SUPABASE_URL}/rest/v1/support_tickets?select=*&order=created_at.desc,id.desc`, headers);
      } catch (e) {
        console.error("[bo-action/list_tickets] tickets illisibles :", e.message);
        return res.status(502).json({ error: "Tickets illisibles." });
      }
      // Les réponses d'ALANE sont tenues au journal (`bo_logs`, action
      // « repondre_ticket ») : c'est la trace de ce qui a été répondu, par qui
      // et quand, sans nouvelle table.
      //
      // Toutes les réponses sont lues, page par page, puis rapprochées ici.
      // La liste des tickets était recopiée dans l'adresse (`target_id=in.(…)`) :
      // au-delà de quelques centaines de tickets, l'adresse devenait trop longue,
      // la lecture était refusée, et le back-office montrait chaque ticket SANS
      // ses réponses — 0 sur 111 en recette, avec 706 tickets (03/12/2026).
      let reponses = {};
      if (data.length) {
        try {
          const logs = await lireTout(`${SUPABASE_URL}/rest/v1/bo_logs?action=eq.repondre_ticket&select=target_id,details,created_at&order=created_at.asc,id.asc`, headers);
          const ids = new Set(data.map(t => t.id));
          for (const l of logs) if (ids.has(l.target_id)) (reponses[l.target_id] ||= []).push({ texte: l.details?.reponse || "", at: l.created_at });
        } catch (e) {
          console.error("[bo-action/list_tickets] réponses illisibles :", e.message);
        }
      }
      return res.status(200).json(data.map(t => ({ ...t, reponses: reponses[t.id] || [] })));
    }

    // Répondre à un ticket depuis le back-office (demande d'Alexandre du
    // 28/09/2026). Il fallait sortir du back-office pour écrire à la personne,
    // et rien ne gardait trace de la réponse. Elle part par e-mail et, si le
    // ticket vient d'un compte, dans l'application (notification + push). Elle
    // est journalisée, et peut clore le ticket dans le même geste.
    if (action === "repondre_ticket") {
      const { ticketId, reponse, fermer } = req.body || {};
      if (!isUuidId(ticketId)) return res.status(400).json({ error: "ticketId invalide" });
      const texte = String(reponse || "").trim();
      if (!texte) return res.status(400).json({ error: "Réponse vide" });
      if (texte.length > 5000) return res.status(400).json({ error: "Réponse trop longue (5000 caractères maximum)." });

      const tr = await fetch(`${SUPABASE_URL}/rest/v1/support_tickets?id=eq.${ticketId}&select=id,subject,message,user_email,user_name,user_id&limit=1`, { headers });
      const t = (await tr.json().catch(() => []))[0];
      if (!tr.ok || !t) return res.status(404).json({ error: "Ticket introuvable" });

      // L'adresse du compte l'emporte sur celle saisie dans le formulaire.
      let email = t.user_email || null;
      if (t.user_id) {
        const ur = await fetch(`${SUPABASE_URL}/auth/v1/admin/users/${t.user_id}`, { headers });
        const u = ur.ok ? await ur.json().catch(() => null) : null;
        if (u?.email) email = u.email;
      }
      const prenom = (t.user_name || "").split(" ")[0];
      const emailParti = email ? await sendEmail({
        to: email,
        subject: `Re : ${t.subject || "votre demande"} — ALANE`,
        html: emailHtml(`
          <p>Bonjour${prenom ? ` <strong>${esc(prenom)}</strong>` : ""},</p>
          <p>${esc(texte).replace(/\n/g, "<br/>")}</p>
          <p style="color:#888;font-size:13px;">L'équipe ALANE</p>
          <div style="margin-top:20px;padding:12px 14px;border-left:3px solid #ccc;color:#888;font-size:12px;white-space:pre-wrap;">Votre message :\n${esc(t.message || "")}</div>
        `),
      }) : false;
      let dansApplication = false;
      if (t.user_id) {
        // notifier() ne lève jamais : c'est son retour qui dit si la réponse est déposée.
        dansApplication = await notifier({ user_id: t.user_id, type: "system", title: `💬 Réponse du support : ${t.subject || "votre demande"}`.slice(0, 120), body: texte.slice(0, 1000) }, SUPABASE_URL, headers) === true;
        if (!dansApplication) console.error("[bo-action/repondre_ticket] réponse NON déposée dans l'application.");
      }
      if (!emailParti && !dansApplication) {
        return res.status(502).json({ error: email ? "La réponse n'a pu partir ni par e-mail ni dans l'application." : "Ce ticket n'a ni adresse e-mail ni compte : impossible de répondre." });
      }
      await journaliser("repondre_ticket", { target_id: ticketId, target_email: email, details: { reponse: texte, email: !!emailParti, application: dansApplication } });

      let ferme = false;
      if (fermer) {
        const fr = await fetch(`${SUPABASE_URL}/rest/v1/support_tickets?id=eq.${ticketId}`, {
          method: "PATCH", headers: { ...headers, "Prefer": "return=representation" },
          body: JSON.stringify({ status: "closed" }),
        });
        const fl = await fr.json().catch(() => null);
        ferme = fr.ok && Array.isArray(fl) && fl.length > 0;
        if (!ferme) console.error(`[bo-action/repondre_ticket] ticket ${ticketId} répondu mais NON clos (${fr.status}).`);
      }
      return res.status(200).json({ success: true, email: !!emailParti, application: dansApplication, ferme });
    }

    if (action === "list_disputes") {
      const missionsRes = await fetch(`${SUPABASE_URL}/rest/v1/missions?status=eq.disputed&select=id,metier,titre,date,montant_total,client_id,prestataire_id,stripe_payment_intent,resolution_proposee,resolution_motif,resolution_echeance_at,resolution_opposition_at,resolution_opposition_par,resolution_montant&order=created_at.desc`, { headers });
      const missions = await missionsRes.json();
      if (!Array.isArray(missions) || missions.length === 0) return res.status(200).json([]);

      // Récupérer les emails des clients et prestataires depuis auth.users
      const userIds = [...new Set([
        ...missions.map(m => m.client_id).filter(Boolean),
        ...missions.map(m => m.prestataire_id).filter(Boolean),
      ])];
      let emailMap = {};
      if (userIds.length > 0) {
        try {
          (await lireComptesAuth(SUPABASE_URL, headers)).forEach(u => { emailMap[u.id] = u.email; });
        } catch (e) { console.error("[bo-action] emails des participants illisibles :", e.message); }
      }

      const enriched = missions.map(m => ({
        ...m,
        client_email: emailMap[m.client_id] || null,
        presta_email: m.prestataire_id ? (emailMap[m.prestataire_id] || null) : null,
      }));
      return res.status(200).json(enriched);
    }

    // ── proposer_resolution : ALANE propose, elle ne décide pas ────────
    //
    // L'ancien `resolve_dispute` remboursait ou validait dans la seconde,
    // depuis le backoffice, sans que le client ni le prestataire aient été
    // consultés. L'article 17.1 ne le permet plus : ALANE formule une
    // proposition, la notifie aux deux parties, et attend. L'accord se forme
    // par l'absence d'opposition dans les 48 heures ; l'exécution revient
    // alors au traitement automatique.
    //
    // Rien ne bouge ici du côté de l'argent. C'est le point de tout ce bloc.
    if (action === "proposer_resolution") {
      const { mission_id, resolution, motif, montant } = body;
      if (!mission_id) return res.status(400).json({ error: "mission_id requis" });
      if (!isUuidId(mission_id)) return res.status(400).json({ error: "mission_id invalide" });
      if (!RESOLUTIONS.includes(resolution)) {
        return res.status(400).json({ error: `resolution invalide (${RESOLUTIONS.join("|")})` });
      }
      // Le motif est notifié aux parties : sans lui, l'opposition se décide à
      // l'aveugle et la proposition n'est pas contradictoire.
      const motifPropre = String(motif || "").trim();
      if (motifPropre.length < 10) {
        return res.status(400).json({ error: "Motif requis (10 caractères minimum) — il est communiqué aux deux parties." });
      }

      const mr = await fetch(`${SUPABASE_URL}/rest/v1/missions?id=eq.${mission_id}&select=id,status,client_id,prestataire_id,metier,titre,montant_total,resolution_proposee`, { headers });
      const rows = await mr.json();
      const m = Array.isArray(rows) && rows[0];
      if (!m) return res.status(404).json({ error: "Prestation introuvable" });
      if (m.status !== "disputed") return res.status(400).json({ error: "La prestation n'est pas en litige" });
      if (m.resolution_proposee) {
        return res.status(409).json({ error: "Une proposition court déjà sur cette prestation." });
      }

      // Montant du remboursement. Facultatif : sans lui, la proposition porte
      // sur le prix de la prestation, frais de service retenus — le
      // comportement d'avant.
      //
      // La plupart des litiges réels sont partiels (deux heures sur trois
      // faites, une partie du travail à refaire). Sans montant intermédiaire,
      // l'arbitre n'avait que « tout » ou « rien » et devait choisir celui qui
      // lésait le moins mal, ce qui n'est pas une décision.
      //
      // Sur un versement au prestataire, le montant n'a pas de sens : le
      // prestataire touche sa rémunération, calculée à la clôture.
      let montantPropose = null;
      if (resolution === "rembourser_client" && montant !== undefined && montant !== null && montant !== "") {
        const brut = Number(String(montant).replace(",", "."));
        if (!Number.isFinite(brut) || brut <= 0) {
          return res.status(400).json({ error: "Montant invalide — indiquez une somme supérieure à 0, ou laissez vide pour le remboursement par défaut." });
        }
        const plafond = Number(m.montant_total || 0);
        montantPropose = Math.round(brut * 100) / 100;
        // On ne peut pas rendre plus que ce que le client a payé : Stripe le
        // refuserait, et le refus arriverait APRÈS la clôture du litige.
        if (plafond > 0 && montantPropose > plafond + 0.001) {
          return res.status(400).json({ error: `Montant supérieur à ce que le client a réglé (${euros(plafond)}).` });
        }
      }

      const maintenant = Date.now();
      const echeance   = echeanceOppositionMs(maintenant);
      const up = await fetch(`${SUPABASE_URL}/rest/v1/missions?id=eq.${mission_id}`, {
        method: "PATCH",
        headers: { ...headers, "Prefer": "return=minimal" },
        body: JSON.stringify({
          resolution_proposee:    resolution,
          resolution_motif:       motifPropre,
          resolution_montant:     montantPropose,
          resolution_notifiee_at: new Date(maintenant).toISOString(),
          resolution_echeance_at: new Date(echeance).toISOString(),
        }),
      });
      if (!up.ok) {
        const detail = await up.text().catch(() => "");
        console.error(`[proposer_resolution] enregistrement refusé (${up.status}) : ${detail.slice(0, 200)}`);
        return res.status(500).json({ error: "La proposition n'a pas pu être enregistrée." });
      }

      // Les deux parties reçoivent le MÊME texte : la proposition, son motif,
      // la date limite et le moyen de s'y opposer. C'est cette notification
      // qui fait courir le délai — sans elle, le silence ne vaudrait rien.
      const quoi  = montantPropose !== null
        ? `rembourser ${montantPropose.toFixed(2).replace(".", ",")} € au client`
        : libelleResolution(resolution);
      const limite = new Date(echeance).toLocaleString("fr-FR", { dateStyle: "long", timeStyle: "short", timeZone: "Europe/Paris" });
      const detailFrais = resolution !== "rembourser_client"
        ? ""
        : montantPropose !== null
          ? " Ce montant est un remboursement partiel : il tient compte de ce qui a été effectivement réalisé."
          : " Le remboursement porterait sur le prix de la prestation, les frais de service restant acquis à ALANE (article 17.1 des CGPS).";
      const corps = `Après examen du litige sur « ${m.titre || m.metier || "votre prestation"} », ALANE propose de ${quoi}.${detailFrais}\n\nMotif : ${motifPropre}\n\nCette proposition ne tranche pas le litige et ne vous est pas imposée. Si vous ne vous y opposez pas avant le ${limite}, elle sera considérée comme acceptée par les deux parties et exécutée. Vous pouvez vous y opposer en un clic depuis la prestation, sans avoir à vous justifier.`;
      for (const uid of [m.client_id, m.prestataire_id]) {
        if (!uid) continue;
        // `type: "mission"` avec `ref_id`, et non `type: "system"` : c'est le
        // routage des notifications. Une notification « système » sans
        // référence renvoyait le client vers l'écran de RECHERCHE — il
        // touchait « Proposition de résolution » et atterrissait sur la liste
        // des prestataires. Avec le type et la référence justes, elle ouvre la
        // prestation concernée, où vit le bloc de proposition.
        await notifier({ user_id: uid, type: "mission", ref_id: mission_id, title: "Proposition de résolution 📩", body: corps}, SUPABASE_URL, headers).catch(e => console.error("[proposer_resolution] notification non envoyée :", e.message));
      }

      await journaliser("proposer_resolution", { target_id: mission_id, details: { resolution, motif: motifPropre, montant: montantPropose } });
      return res.status(200).json({ success: true, echeance: new Date(echeance).toISOString() });
    }

    // ── executer_decision : les deux autres causes de l'article 17.1 ───
    //
    // Une décision de justice, ou une procédure du prestataire de services de
    // paiement (rétrofacturation, fraude), dénouent le litige sans passer par
    // l'accord des parties. ALANE ne fait alors que constater et transmettre.
    //
    // La justification est obligatoire et journalisée : c'est la seule chose
    // qu'on pourra produire si l'on demande un jour au titre de quoi les fonds
    // ont bougé sans accord.
    if (action === "executer_decision") {
      const { mission_id, resolution, cause, justification } = body;
      if (!mission_id) return res.status(400).json({ error: "mission_id requis" });
      if (!isUuidId(mission_id)) return res.status(400).json({ error: "mission_id invalide" });
      if (!RESOLUTIONS.includes(resolution)) {
        return res.status(400).json({ error: `resolution invalide (${RESOLUTIONS.join("|")})` });
      }
      if (!["justice", "psp"].includes(cause)) {
        return res.status(400).json({ error: "cause invalide (justice|psp)" });
      }
      const just = String(justification || "").trim();
      if (just.length < 10) {
        return res.status(400).json({ error: "Justification requise (10 caractères minimum) — référence de la décision ou du dossier." });
      }

      const mr = await fetch(`${SUPABASE_URL}/rest/v1/missions?id=eq.${mission_id}&select=id,status,client_id,prestataire_id,metier,titre,stripe_payment_intent,montant_total,tarif_horaire,hours,actual_hours,date_debut,date_fin,delay_status,arrival_delay_minutes,resolution_montant,heures_perdues`, { headers });
      const rows = await mr.json();
      const m = Array.isArray(rows) && rows[0];
      if (!m) return res.status(404).json({ error: "Prestation introuvable" });
      if (m.status !== "disputed") return res.status(400).json({ error: "La prestation n'est pas en litige" });

      // Le MÊME verrou que l'accord tacite de la tâche planifiée, pris avant
      // tout mouvement d'argent. Sans lui, une décision exécutée pendant que
      // la tâche exécutait l'accord tacite — ou un double clic — dénouait le
      // litige deux fois : client remboursé ET prestataire payé (relecture du
      // 11/11/2026). Relâché si l'exécution échoue, pour pouvoir réessayer.
      //
      // Un dénouement resté « à reprendre » (remboursement fait, clôture non
      // écrite) se reprend par un REMBOURSEMENT — le seul que
      // executerResolution sait reprendre sans payer deux fois : il retrouve
      // le remboursement déjà fait à son étiquette et termine la clôture.
      // Verrouillé pour toujours, ce litige ne se dénouait plus (relecture du
      // 13/11/2026).
      // Seulement le sien (même cause) : repris ici, un accord tacite bloqué
      // aurait été annoncé aux parties comme une décision de justice — la
      // tâche planifiée le reprend elle-même (relecture du 13/11/2026).
      //
      // Ce que le verrou valait AVANT, un échec le lui rend : repris depuis
      // « à reprendre », le relâcher à vide effaçait la seule trace que le
      // client avait déjà été remboursé — une décision de verser passait
      // ensuite, payée deux fois. Cette valeur se lit sur l'ÉCRITURE qui prend
      // le verrou, pas sur une lecture antérieure : un double clic pouvait
      // marquer « à reprendre » entre les deux (relecture du 13/11/2026).
      const prendre = async (filtre) => {
        const v = await fetch(`${SUPABASE_URL}/rest/v1/missions?id=eq.${mission_id}&status=eq.disputed&${filtre}`, {
          method: "PATCH", headers: { ...headers, "Prefer": "return=representation" },
          body: JSON.stringify({ resolution_executee_cause: cause }),
        });
        const l = await v.json().catch(() => null);
        if (!v.ok) {
          console.error(`[executer_decision] verrou de ${mission_id} refusé (${v.status}) : ${JSON.stringify(l).slice(0, 200)}`);
          return null;
        }
        return Array.isArray(l) && l.length > 0;
      };
      let verrouAvant = null;
      let pris = false;
      if (resolution === "rembourser_client") {
        pris = await prendre(`resolution_executee_cause=eq.${cause}_a_reprendre`);
        if (pris) verrouAvant = `${cause}_a_reprendre`;
      }
      if (pris === false) pris = await prendre("resolution_executee_cause=is.null");
      if (pris === null) return res.status(500).json({ error: "La décision n'a pas pu être enregistrée — rien n'a bougé. Réessayez." });
      if (!pris) {
        // Dire QUOI faire : sans la cause en cours, l'équipe tournait en rond
        // sur « rechargez la liste » (relecture du 13/11/2026).
        let enCours = null;
        try {
          const lr = await fetch(`${SUPABASE_URL}/rest/v1/missions?id=eq.${mission_id}&select=resolution_executee_cause`, { headers });
          const l = await lr.json().catch(() => null);
          if (lr.ok && Array.isArray(l)) enCours = (l[0] || {}).resolution_executee_cause ?? null;
          else console.error(`[executer_decision] cause en cours de ${mission_id} illisible (${lr.status}) — message générique.`);
        } catch (e) {
          console.error(`[executer_decision] cause en cours de ${mission_id} illisible — message générique :`, e.message);
        }
        const message = !enCours ? "Ce litige est déjà en cours de dénouement — rien n'a été fait. Rechargez la liste."
          : enCours === "accord_tacite_a_reprendre"
            // Pas repris ici : il serait annoncé aux parties, et journalisé, comme
            // une décision de justice. Si la tâche planifiée échoue à chaque
            // passage, c'est un cas pour la maintenance (13/11/2026).
            ? "Le remboursement de l'accord tacite a déjà été fait, sa clôture a échoué : la tâche planifiée la termine à son prochain passage. Si ce litige reste bloqué, signalez-le à la maintenance (cause en base : accord_tacite_a_reprendre). Rien n'a été fait."
          : String(enCours).endsWith("_a_reprendre")
            ? `Le client a déjà été remboursé, la clôture a échoué : relancez « rembourser le client » avec la cause « ${String(enCours).replace(/_a_reprendre$/, "")} » pour la terminer. Rien n'a été fait.`
            : `Ce litige est déjà en cours de dénouement (${enCours}) — rien n'a été fait. Rechargez la liste.`;
        return res.status(409).json({ error: message });
      }

      const out = await executerResolution({
        mission: m, resolution, supabaseUrl: SUPABASE_URL, headers,
        stripeKey: (process.env.STRIPE_SECRET_KEY || "").replace(/\s/g, ""),
        cause,
      });
      if (!out.ok && out.argentParti) {
        // L'argent a bougé (ou peut-être) : le verrou reste. Relâché, il
        // laissait la tâche planifiée exécuter ENSUITE la proposition en
        // attente — client remboursé puis prestataire payé (relecture du
        // 12/11/2026).
        // Marqué « à reprendre » : seule une nouvelle décision de rembourser
        // pourra le reprendre (filtre ci-dessus). Et l'argent a bougé : la
        // décision et sa justification sont journalisées quand même — c'est la
        // seule trace de ce au titre de quoi les fonds ont bougé.
        const ar = await fetch(`${SUPABASE_URL}/rest/v1/missions?id=eq.${mission_id}&resolution_executee_cause=eq.${cause}`, {
          method: "PATCH", headers: { ...headers, "Prefer": "return=minimal" },
          body: JSON.stringify({ resolution_executee_cause: `${cause}_a_reprendre` }),
        }).catch(e => { console.error(`[executer_decision] ${mission_id} non marqué « à reprendre » :`, e.message); return null; });
        if (ar && !ar.ok) console.error(`[executer_decision] ${mission_id} non marqué « à reprendre » (${ar.status})`);
        await journaliser("executer_decision", { target_id: mission_id, details: { resolution, cause, justification: just, inacheve: out.detail } });
        console.error(`[executer_decision] ${mission_id} : échec APRÈS un mouvement d'argent — verrou gardé : ${out.detail}`);
        return res.status(500).json({ error: `${out.detail} Pour terminer, relancez la décision « rembourser le client » avec la même cause (« ${cause} ») : le remboursement déjà fait est retrouvé, il ne part pas deux fois.` });
      }
      if (!out.ok) {
        const rl = await fetch(`${SUPABASE_URL}/rest/v1/missions?id=eq.${mission_id}&resolution_executee_cause=eq.${cause}`, {
          method: "PATCH", headers: { ...headers, "Prefer": "return=minimal" },
          body: JSON.stringify({ resolution_executee_cause: verrouAvant }),
        }).catch(e => { console.error(`[executer_decision] verrou de ${mission_id} non relâché :`, e.message); return null; });
        if (rl && !rl.ok) console.error(`[executer_decision] verrou de ${mission_id} non relâché (${rl.status})`);
        return res.status(500).json({ error: out.detail });
      }

      const quoi = libelleResolution(resolution);
      const origine = cause === "justice" ? "d'une décision de justice" : "d'une procédure de l'établissement de paiement";
      // Cf. cron : l'écart entre le montant payé et le montant remboursé doit
      // être annoncé, pas découvert sur le relevé bancaire.
      const reliquat = Number(out.versementPrestataire || 0);
      const precision = resolution !== "rembourser_client" ? "" :
        "\n\nLe remboursement porte sur le prix de la prestation ; les frais de service restent acquis à ALANE (article 17.1 des CGPS)."
        + (reliquat > 0
            ? `\n\nLa part de la prestation qui n'a pas été remboursée, soit ${reliquat.toFixed(2).replace(".", ",")} €, est versée au prestataire.`
            : "");
      for (const uid of [m.client_id, m.prestataire_id]) {
        if (!uid) continue;
        await notifier({ user_id: uid, type: "mission", ref_id: mission_id, title: "Litige dénoué ⚖️", body: `Le litige sur « ${m.titre || m.metier || "votre prestation"} » a été dénoué en application ${origine} : ALANE a transmis l'instruction de ${quoi}.${precision}\n\nRéférence : ${just}`}, SUPABASE_URL, headers).catch(e => console.error("[executer_decision] notification non envoyée :", e.message));
      }

      await journaliser("executer_decision", { target_id: mission_id, details: { resolution, cause, justification: just } });
      return res.status(200).json({ success: true, statut: out.statut });
    }

    if (action === "close_ticket") {
      if (!profileId) return res.status(400).json({ error: "ticketId requis" });
      const r = await fetch(`${SUPABASE_URL}/rest/v1/support_tickets?id=eq.${profileId}`, {
        method: "PATCH",
        headers: { ...headers, "Prefer": "return=minimal" },
        body: JSON.stringify({ status: "closed" }),
      });
      if (!r.ok) return res.status(500).json({ error: "Erreur fermeture ticket" });
      return res.status(200).json({ success: true });
    }

    if (action === "delete_ticket") {
      if (!profileId) return res.status(400).json({ error: "ticketId requis" });
      const r = await fetch(`${SUPABASE_URL}/rest/v1/support_tickets?id=eq.${profileId}`, {
        method: "DELETE",
        headers: { ...headers, "Prefer": "return=minimal" },
      });
      if (!r.ok) return res.status(500).json({ error: "Erreur suppression ticket" });
      await journaliser("delete_ticket", { target_id: String(req.body.ticketId ?? req.body.id ?? "") || null });
      return res.status(200).json({ success: true });
    }

    if (action === "send_global_comm") {
      const message = req.body.message || "";
      if (!message.trim()) return res.status(400).json({ error: "Message requis" });

      // Seuls les prestataires ayant CONSENTI aux communications commerciales.
      //
      // Cet envoi relève de la prospection, et l'article L.34-5 du Code des
      // postes et des communications électroniques la subordonne au
      // consentement préalable de la personne physique. Il partait auparavant à
      // tous les prestataires approuvés, sans que personne n'ait rien accepté.
      //
      // Les messages transactionnels — confirmation, rappel, validation,
      // versement — ne passent pas par ici : ils relèvent de l'exécution du
      // contrat et ne sont pas concernés.
      // Destinataires lus en entier (api/_lignes.js) : au-delà de 1 000, les
      // suivants ne recevaient rien, sans que personne le sache (08/10/2026).
      const [profiles, authRes] = await Promise.all([
        lireTout(`${SUPABASE_URL}/rest/v1/profiles?select=id&role=eq.prestataire&status=eq.approved&accepte_communications=is.true`, headers)
          .catch(e => { console.error(`[send_global_comm] destinataires illisibles : ${e.message}`
            + " — vérifier que la migration 2026-08-15_communications_commerciales.sql est appliquée."); return null; }),
        lireComptesAuth(SUPABASE_URL, headers).catch(e => { console.error("[send_global_comm] comptes illisibles :", e.message); return null; }),
      ]);
      if (!profiles) return res.status(503).json({ error: "Destinataires illisibles — migration non appliquée ?" });
      // Une liste d'adresses tronquée ferait croire l'envoi complet.
      if (!authRes) return res.status(503).json({ error: "Adresses des destinataires illisibles — envoi non fait." });
      const authUsers = authRes;
      const ids = new Set((Array.isArray(profiles) ? profiles : []).map(p => p.id));
      // Les adresses passent par la MÊME règle que l'e-mail d'information
      // (`destinatairesInformation`) : normalisées, dédoublonnées, de forme
      // valide — Resend refuse un lot entier pour une seule adresse mal formée —,
      // et sans les comptes bannis ni les adresses jamais confirmées, dont les
      // rejets abaissent la réputation du domaine et envoient en indésirables
      // les e-mails transactionnels d'ALANE. Le commentaire précédent annonçait
      // cette règle sans l'appliquer (relecture du 01/11/2026).
      const { adresses: emails, ecartees } = destinatairesInformation(authUsers.filter(u => ids.has(u.id)), profiles);
      const nbEcartees = ecartees.non_confirmees + ecartees.refusees_ou_suspendues + ecartees.bannies + ecartees.invalides;
      if (nbEcartees) console.error(`[send_global_comm] ${nbEcartees} compte(s) écarté(s) :`, JSON.stringify(ecartees));

      // Par lots de 100, comme l'e-mail d'information (api/_diffusion.js). Cinq
      // envois en parallèle dépassaient la cadence de Resend (2 appels par
      // seconde) : chaque refus attendait puis réessayait, et au-delà d'une
      // centaine de destinataires la fonction dépassait sa minute — arrêtée en
      // plein envoi, sans journal, et un second appui renvoyait le message à
      // ceux qui l'avaient déjà reçu. Et `sent` comptait aussi les envois
      // refusés (relecture du 30/10/2026).
      if (emails.length > MAX_DESTINATAIRES) {
        return res.status(413).json({ error: `${emails.length} destinataires : au-delà de ${MAX_DESTINATAIRES}, l'envoi ne tient pas dans le délai. Rien n'est parti.` });
      }
      const html = emailHtml(`<p>Bonjour,</p><p>${esc(message).replace(/\n/g,"<br/>")}</p><p style="color:#888;font-size:13px;">L'équipe ALANE</p>`);
      const { envoyes, echecs, erreur } = await envoyerInformation(emails, { sujet: "📢 Communication de l'équipe ALANE", html });
      await journaliser("send_global_comm", { details: { envoyes, echecs, extrait: String(message).slice(0, 200) } });
      if (!envoyes && echecs) return res.status(502).json({ error: erreur || "Communication non envoyée", sent: 0, echecs });
      return res.status(200).json({ success: true, sent: envoyes, echecs });
    }

    // E-mail d'information à TOUS les inscrits — clients et prestataires,
    // validés ou non (api/_diffusion.js). Trois temps : `mode: "apercu"` compte
    // les destinataires, `mode: "test"` envoie à ADMIN_EMAIL seul, `mode:
    // "envoi"` part pour de bon, et seulement si `attendus` vaut le nombre que
    // l'aperçu a montré : un double clic ou une liste changée entre-temps ne
    // part pas à l'aveugle.
    if (action === "send_info_mail") {
      const { mode, sujet, message, inclureNonConfirmees } = req.body;
      if (!["apercu", "test", "envoi"].includes(mode)) return res.status(400).json({ error: "Mode inconnu" });
      if (mode !== "apercu" && (!String(sujet || "").trim() || !String(message || "").trim())) {
        return res.status(400).json({ error: "Objet et message requis" });
      }
      const contenu = { sujet: String(sujet || "").trim().slice(0, 150), html: htmlInformation(message) };
      if (mode === "test") {
        const adminEmail = process.env.ADMIN_EMAIL || "direction@alane.fr";
        const r = await envoyerInformation([adminEmail], { ...contenu, sujet: `[TEST] ${contenu.sujet}` });
        if (r.envoyes !== 1) return res.status(502).json({ error: r.erreur || "Envoi du test refusé" });
        return res.status(200).json({ ok: true, test: adminEmail });
      }
      let utilisateurs = [], profils;
      try {
        for (let page = 1; ; page++) {
          const ur = await fetch(`${SUPABASE_URL}/auth/v1/admin/users?per_page=1000&page=${page}`, { headers });
          const ud = await ur.json().catch(() => null);
          if (!ur.ok || !Array.isArray(ud?.users)) throw new Error(`comptes illisibles (${ur.status}), page ${page}`);
          utilisateurs = utilisateurs.concat(ud.users);
          if (ud.users.length < 1000) break;
        }
        profils = await lireTout(`${SUPABASE_URL}/rest/v1/profiles?select=id,status`, headers);
      } catch (e) {
        console.error("[send_info_mail] destinataires illisibles :", e.message);
        return res.status(502).json({ error: "Destinataires illisibles" });
      }
      const { adresses, ecartees } = destinatairesInformation(utilisateurs, profils, { inclureNonConfirmees: inclureNonConfirmees === true });
      if (mode === "apercu") return res.status(200).json({ ok: true, destinataires: adresses.length, ecartees });
      if (Number(req.body.attendus) !== adresses.length) {
        return res.status(409).json({ error: `La liste a changé (${adresses.length} destinataires au lieu de ${req.body.attendus}) : relancez l'aperçu.` });
      }
      // Au-delà, l'envoi dépasserait la durée d'une fonction et s'arrêterait
      // au milieu, sans qu'on sache qui l'a reçu.
      if (adresses.length > MAX_DESTINATAIRES) return res.status(413).json({ error: `Plus de ${MAX_DESTINATAIRES.toLocaleString("fr-FR")} destinataires : envoi groupé à découper, demander une évolution.` });
      const r = await envoyerInformation(adresses, contenu);
      await journaliser("send_info_mail", { details: { destinataires: adresses.length, envoyes: r.envoyes, echecs: r.echecs, ecartees, sujet: contenu.sujet, extrait: String(message).slice(0, 200) } });
      if (r.envoyes === 0) return res.status(502).json({ error: r.erreur || "Aucun e-mail accepté" });
      return res.status(200).json({ ok: true, envoyes: r.envoyes, echecs: r.echecs, erreur: r.erreur });
    }

    // Rattrapage des clients restés « en attente ».
    //
    // Du 30/07 au 23/09/2026, tout compte naissait `pending` — y compris les
    // clients, que la documentation déclare validés d'office. Ils restaient
    // bloqués sur « Compte en attente » sans que personne ne soit prévenu. La
    // migration `inscription_client_validee_d_office` corrige les inscriptions
    // à venir ; cette action rattrape celles qui ont eu lieu entre-temps, et
    // prévient chaque client (décision d'Alexandre du 23/09/2026 : la
    // plateforme ouvre bientôt, aucun prestataire n'est encore disponible).
    if (action === "valider_clients_en_attente") {
      const liste = await fetch(
        `${SUPABASE_URL}/rest/v1/profiles?role=eq.client&status=eq.pending&select=id,prenom`,
        { headers },
      );
      if (!liste.ok) return res.status(502).json({ error: `Lecture des comptes impossible (${liste.status})` });
      const clients = await liste.json();
      const resultat = { valides: 0, emails: 0, echecs: [] };
      for (const c of clients) {
        const patch = await fetch(`${SUPABASE_URL}/rest/v1/profiles?id=eq.${c.id}&status=eq.pending`, {
          method: "PATCH",
          headers: { ...headers, "Prefer": "return=representation" },
          body: JSON.stringify({ status: "approved" }),
        });
        const lignes = patch.ok ? await patch.json().catch(() => []) : [];
        if (!patch.ok || !lignes.length) {
          const detail = patch.ok ? "aucune ligne modifiée" : `${patch.status} ${(await patch.text().catch(() => "")).slice(0, 150)}`;
          console.error(`[valider_clients_en_attente] ${c.id} non validé : ${detail}`);
          resultat.echecs.push({ id: c.id, motif: detail });
          continue;
        }
        resultat.valides++;
        const u = await fetch(`${SUPABASE_URL}/auth/v1/admin/users/${c.id}`, { headers });
        const email = u.ok ? (await u.json().catch(() => ({}))).email : null;
        let envoye = false;
        if (email) {
          envoye = await sendEmail({
            to: email,
            subject: "Votre compte ALANE est activé",
            html: emailHtml(
              `<p>Bonjour${c.prenom ? ` <strong>${esc(c.prenom)}</strong>` : ""},</p>`
              + `<p>Votre compte client <strong>ALANE</strong> est désormais activé : vous pouvez vous connecter dès maintenant.</p>`
              + `<p>La plateforme ouvre ses portes très bientôt. Pour l'instant, aucun prestataire n'est encore disponible : `
              + `nous finalisons la vérification des premiers profils. Nous vous préviendrons dès qu'ils pourront intervenir.</p>`
              + `<p>Merci de votre patience et de votre confiance.</p>`
              + `<p style="color:#888;font-size:13px;">L'équipe ALANE</p>`,
            ),
          });
        }
        if (envoye) resultat.emails++;
        else resultat.echecs.push({ id: c.id, motif: email ? "e-mail non envoyé" : "adresse introuvable" });
        await journaliser("valider_client_en_attente", { target_id: c.id, target_email: email || null, details: { email_envoye: !!envoye } });
      }
      return res.status(200).json({ ...resultat, total: clients.length });
    }

    if (action === "send_user_email") {
      if (!profileId) return res.status(400).json({ error: "profileId requis" });
      const { subject, message } = req.body;
      if (!subject?.trim() || !message?.trim()) return res.status(400).json({ error: "Sujet et message requis" });
      const userRes = await fetch(`${SUPABASE_URL}/auth/v1/admin/users/${profileId}`, { headers });
      const userData = await userRes.json();
      const userEmail = userData.email;
      if (!userEmail) return res.status(404).json({ error: "Email introuvable" });
      const prenom = userData.user_metadata?.prenom || "";
      // Le message d'ALANE arrive AUSSI dans l'application et sur le téléphone
      // (décision d'Alexandre du 28/09/2026 : pouvoir écrire à un prestataire à
      // tout moment, y compris après la prestation). La messagerie client ↔
      // prestataire, elle, reste fermée une fois la prestation finie : seule
      // l'équipe ALANE garde la parole.
      const emailParti = await sendEmail({
        to: userEmail,
        subject: subject.trim(),
        html: emailHtml(`
          <p>Bonjour${prenom ? ` <strong>${esc(prenom)}</strong>` : ""},</p>
          <p>${esc(message.trim()).replace(/\n/g,"<br/>")}</p>
          <p style="color:#888;font-size:13px;">L'équipe ALANE</p>
        `),
      });
      // notifier() ne lève jamais : c'est son retour qui dit si le message est déposé.
      const dansApplication = await notifier({ user_id: profileId, type: "system", title: `✉️ ${subject.trim()}`.slice(0, 120), body: message.trim().slice(0, 1000) }, SUPABASE_URL, headers) === true;
      if (!dansApplication) console.error("[bo-action/send_user_email] message NON déposé dans l'application.");
      if (!emailParti && !dansApplication) {
        return res.status(502).json({ error: "Le message n'a pu partir ni par e-mail ni dans l'application." });
      }
      await journaliser("send_user_email", { target_id: profileId, target_email: userEmail, details: { email: !!emailParti, application: dansApplication } });
      return res.status(200).json({ success: true, email: !!emailParti, application: dansApplication });
    }

    if (action === "send_test_email") {
      const adminEmail = process.env.ADMIN_EMAIL || "direction@alane.fr";
      await sendEmail({
        to: adminEmail,
        subject: "✅ Test email ALANE — configuration Resend OK",
        html: emailHtml(`
          <p>Bonjour,</p>
          <p>Ceci est un email de test envoyé depuis le backoffice <strong>ALANE</strong>.</p>
          <p>Si vous recevez cet email, la configuration Resend est correctement opérationnelle.</p>
          <p style="color:#888;font-size:13px;">Envoyé le ${new Date().toLocaleString("fr-FR")} depuis le BO ALANE.</p>
        `),
      });
      return res.status(200).json({ success: true });
    }

    // ── Le prix affiché correspond-il au prix prélevé ? ──────────────────
    //
    // Deux sources qui ne se parlent pas : le réglage du back-office commande
    // l'affichage, le tarif Stripe commande le prélèvement. Modifier l'un sans
    // l'autre fait afficher un prix et en prélever un second.
    if (action === "verifier_prix") {
      const affiches = await fetch(
        `${SUPABASE_URL}/rest/v1/platform_settings?key=eq.subscription_prices&select=value&limit=1`,
        { headers }
      ).then(r => r.ok ? r.json() : []).catch(e => {
        console.error("[prix] réglage d'affichage illisible :", e.message); return [];
      });
      const grille = Array.isArray(affiches) && affiches[0]?.value ? affiches[0].value : null;
      const resultat = await comparerPrix(grille, (process.env.STRIPE_SECRET_KEY || "").replace(/\s/g, ""));
      return res.status(200).json({
        ...resultat,
        resumes: resultat.lignes.map(l => ({ etat: l.etat, texte: resumeEcart(l) })),
      });
    }

    // Les références d'expérience d'un prestataire, réponse et alertes comprises
    // (09/11/2026, migration 2026-11-09_references_experience.sql).
    if (action === "list_references") {
      if (!/^[0-9a-f-]{36}$/i.test(String(profileId || ""))) return res.status(400).json({ error: "profileId requis" });
      const r = await fetch(`${SUPABASE_URL}/rest/v1/references_experience?prestataire_id=eq.${profileId}`
        + "&select=id,siret,entreprise,metier,annee_debut,annee_fin,contact_nom,contact_email,statut,alerte,reponse,envoyee_at,repondu_at,created_at&order=created_at", { headers });
      const lignes = await r.json().catch(() => null);
      if (!r.ok || !Array.isArray(lignes)) {
        console.error(`[list_references] références de ${profileId} illisibles (${r.status})`);
        return res.status(502).json({ error: "Références illisibles" });
      }
      return res.status(200).json(lignes);
    }

    if (action === "list_docs") {
      if (!profileId) return res.status(400).json({ error: "profileId requis" });
      const r = await fetch(`${SUPABASE_URL}/rest/v1/documents?prestataire_id=eq.${profileId}&select=*&order=created_at.desc`, { headers });
      const docs = await r.json();
      const docsArray = Array.isArray(docs) ? docs : [];

      // Vérifie si l'utilisateur a une photo dans user_metadata
      const authKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || "").replace(/\s/g, "");
      let photoEntry = null;
      try {
        const userRes = await fetch(`${SUPABASE_URL}/auth/v1/admin/users/${profileId}`, {
          headers: { "apikey": authKey, "Authorization": `Bearer ${authKey}` },
        });
        const userData = userRes.ok ? await userRes.json() : null;
        const photoUrl = userData?.user_metadata?.photo_url || null;
        if (photoUrl) {
          photoEntry = { id: "photo_virtual", prestataire_id: profileId, type: "photo", storage_path: null, verified: false, created_at: null, signedUrl: photoUrl, isVirtual: true };
        }
      } catch (e) {
        console.error(`[list_docs] photo de ${profileId} illisible :`, e.message);
      }

      // Générer des URLs signées (1h) pour chaque doc — bucket "Documents" (majuscule)
      const withUrls = await Promise.all(docsArray.map(async (doc) => {
        try {
          const sr = await fetch(`${SUPABASE_URL}/storage/v1/object/sign/Documents/${doc.storage_path}`, {
            method: "POST",
            headers: { ...headers, "Content-Type": "application/json" },
            body: JSON.stringify({ expiresIn: 3600 }),
          });
          const sj = await sr.json();
          return { ...doc, signedUrl: sj.signedURL ? `${SUPABASE_URL}/storage/v1${sj.signedURL}` : null };
        } catch (e) {
          // Sans lien, le document s'affiche sans aperçu : on le dit, on ne le cache pas.
          console.error(`[list_docs] lien signé de ${doc.storage_path} impossible :`, e.message);
          return { ...doc, signedUrl: null };
        }
      }));

      // ── Ce qu'il faut pour vérifier VRAIMENT, et non regarder le PDF ──
      //
      // Trois services officiels et gratuits permettent de contrôler ce qu'on
      // ne peut pas contrôler à l'œil : le code de sécurité d'une attestation
      // URSSAF, la validité d'une carte professionnelle CNAPS, le QR code des
      // diplômes de l'Éducation nationale. Ils n'étaient utilisés nulle part,
      // faute d'être connus. Le back-office les porte désormais à côté de
      // chaque pièce.
      //
      // La cible du lien dépend parfois du prestataire : pour un agent de
      // sécurité, « diplômes » veut dire carte CNAPS ; pour un pâtissier, CAP.
      let qualifs = [];
      try {
        const uRes = await fetch(`${SUPABASE_URL}/auth/v1/admin/users/${profileId}`, { headers });
        const uData = uRes.ok ? await uRes.json().catch(() => null) : null;
        qualifs = qualificationsPour(metiersDeclares(uData?.user_metadata));
      } catch (e) {
        console.error(`[list_docs] métiers de ${profileId} illisibles :`, e.message);
      }
      const qualifPrincipale = qualifs[0] || null;

      const enrichis = (photoEntry ? [photoEntry, ...withUrls] : withUrls).map(doc => ({
        ...doc,
        verification: verificationPour(doc.type, qualifPrincipale),
        expiration: etatExpiration(doc.expires_at),
        regleValidite: VALIDITE_DOCUMENTS[doc.type] || null,
        // Titres exigés par ses métiers que la dernière vérification n'a pas
        // constatés : le métier correspondant reste fermé tant qu'on ne revalide pas.
        ...(doc.type === "diplomes" ? { titres_a_verifier: qualifs
          .filter(q => !(Array.isArray(doc.titres_couverts) && doc.titres_couverts.includes(q.titre)))
          .map(q => ({ titre: q.titre, metiers: q.metiers })) } : {}),
      }));
      return res.status(200).json(enrichis);
    }

    // ── Renseigner la date de fin de validité d'une pièce ────────────────
    //
    // Réservée au back-office, comme la validation elle-même : une date
    // repoussée à la main par l'intéressé, c'est une assurance périmée qui
    // reste réputée valide.
    if (action === "set_expiration") {
      const { docId, date } = req.body;
      if (!docId) return res.status(400).json({ error: "docId requis" });
      // `null` est une valeur légitime : le document ne périme pas, ou la date
      // est retirée parce qu'elle avait été saisie par erreur.
      if (date !== null && !/^\d{4}-\d{2}-\d{2}$/.test(String(date || ""))) {
        return res.status(400).json({ error: "Date attendue au format AAAA-MM-JJ, ou vide." });
      }
      // `expires_at`, et pas `date_expiration` : c'est la colonne créée par la
      // migration du 14/08/2026, celle que lisent le balayage quotidien et
      // l'attestation remise au client. `date_expiration` n'a jamais existé.
      // PostgREST refusait donc la requête entière — chaque date saisie ici
      // échouait, et le badge d'expiration de cette fenêtre, calculé sur le
      // même mauvais nom, ne s'affichait jamais.
      const maj = await fetch(`${SUPABASE_URL}/rest/v1/documents?id=eq.${encodeURIComponent(docId)}`, {
        method: "PATCH", headers: { ...headers, "Prefer": "return=representation" },
        body: JSON.stringify({ expires_at: date || null, relance_expiration_at: null }),
      });
      const lignes = await maj.json().catch(() => []);
      if (!maj.ok || !Array.isArray(lignes) || lignes.length === 0) {
        console.error(`[set_expiration] ${docId} non enregistrée (${maj.status}) : ${JSON.stringify(lignes).slice(0, 200)}`);
        return res.status(500).json({ error: "La date n'a pas pu être enregistrée." });
      }
      return res.status(200).json({ success: true, document: lignes[0] });
    }

    if (action === "list_all_docs") {
      // Toutes les pièces, lues page par page (api/_lignes.js). La lecture
      // unique s'arrêtait à 1 000 : sur la recette (9 318 pièces), les plus
      // anciennes — souvent celles qui expirent — n'apparaissaient jamais, ni
      // dans la liste ni dans « à surveiller » (relevé le 08/10/2026).
      //
      // L'écran ne reçoit plus tout : une page de 200 pièces filtrées, plus les
      // compteurs et la liste « à surveiller », calculés ici sur l'ensemble.
      // Tout renvoyer, avec une URL signée par pièce, dépassait la taille de
      // réponse admise par Vercel (4,5 Mo) et coûtait un appel au stockage par pièce.
      const PAGE_DOCS = 200;
      const statut = ["pending", "verified"].includes(req.body.statut) ? req.body.statut : "all";
      const typeDemande = typeof req.body.type === "string" && /^[a-z_]{1,40}$/.test(req.body.type) ? req.body.type : "all";
      // Page suivante par curseur ({ created_at, id } de la dernière pièce
      // affichée) : une position sautait des pièces dès qu'on en validait sous
      // le filtre « En attente » (relecture du 09/10/2026).
      const curseur = curseurValide(req.body.avant);
      // Ordre décroissant (date, puis identifiant), le même pour le tri et pour
      // le curseur : sans quoi une page peut chevaucher la précédente.
      const avantDans = (x, y) => {
        const dx = Date.parse(x.created_at) || 0, dy = Date.parse(y.created_at) || 0;
        // Identifiants entiers (bigint) : comparés comme des nombres — en texte,
        // « 10 » passerait avant « 9 ».
        return dx !== dy ? dy - dx : Number(y.id) - Number(x.id);
      };
      let tous;
      try {
        tous = await lireTout(`${SUPABASE_URL}/rest/v1/documents?select=*&order=created_at.desc,id.desc`, headers);
      } catch (e) {
        console.error("[bo list_all_docs] pièces illisibles :", e.message);
        return res.status(502).json({ error: "Documents illisibles" });
      }

      tous.sort(avantDans);
      const filtres = tous.filter(d =>
        (statut === "all" || (statut === "pending" ? !d.verified : !!d.verified))
        && (typeDemande === "all" || d.type === typeDemande));
      const restants = curseur ? filtres.filter(d => avantDans(curseur, d) < 0) : filtres;
      const page = restants.slice(0, PAGE_DOCS);
      // Les plus pressantes seulement : sans borne, des milliers de pièces
      // expirées, chacune avec son URL signée, auraient refait dépasser la
      // taille de réponse admise. Le total est rendu à part.
      const ECHEANCES_MAX = 100;
      const toutesEcheances = tous
        .map(d => ({ d, exp: etatExpiration(d.expires_at) }))
        .filter(x => x.exp && x.exp.etat !== "valide")
        .sort((x, y) => x.exp.jours - y.exp.jours)
        .map(x => x.d);
      const echeances = toutesEcheances.slice(0, ECHEANCES_MAX);
      const aMontrer = [...new Map([...page, ...echeances].map(d => [d.id, d])).values()];

      // Noms (profils) et adresses (comptes) des seuls prestataires montrés,
      // par lots de 100 : un `in.(…)` de mille identifiants dépassait la
      // longueur d'adresse admise, et la lecture échouait sans le dire.
      const ids = [...new Set(aMontrer.map(d => d.prestataire_id).filter(isUuidId))];
      const profileMap = {};
      for (let i = 0; i < ids.length; i += 100) {
        const pr = await fetch(`${SUPABASE_URL}/rest/v1/profiles?id=in.(${ids.slice(i, i + 100).join(",")})&select=id,prenom,nom`, { headers });
        if (!pr.ok) {
          console.error("[bo list_all_docs] noms illisibles :", pr.status, await pr.text().catch(e => e.message));
          return res.status(502).json({ error: "Noms des prestataires illisibles" });
        }
        for (const p of await pr.json()) profileMap[p.id] = p;
      }
      const emailMap = {}, metaMap = {};
      if (ids.length) {
        const comptes = await lireComptesAuth(SUPABASE_URL, headers).catch(e => { console.error("[bo list_all_docs] adresses illisibles :", e.message); return null; });
        if (comptes) {
          const voulus = new Set(ids);
          for (const u of comptes) if (voulus.has(u.id)) { emailMap[u.id] = u.email; metaMap[u.id] = u.user_metadata || {}; }
        }
      }

      // URLs signées par lots de 100 (signature groupée du stockage) — une
      // requête par pièce auparavant.
      const urlMap = {};
      const chemins = [...new Set(aMontrer.map(d => d.storage_path).filter(Boolean))];
      for (let i = 0; i < chemins.length; i += 100) {
        try {
          const sr = await fetch(`${SUPABASE_URL}/storage/v1/object/sign/Documents`, {
            method: "POST",
            headers: { ...headers, "Content-Type": "application/json" },
            body: JSON.stringify({ expiresIn: 3600, paths: chemins.slice(i, i + 100) }),
          });
          const sj = await sr.json().catch(() => null);
          if (!sr.ok || !Array.isArray(sj)) {
            console.error("[bo list_all_docs] URLs signées non générées :", sr.status, JSON.stringify(sj).slice(0, 200));
            continue;
          }
          for (const x of sj) if (x?.signedURL && x.path) urlMap[x.path] = `${SUPABASE_URL}/storage/v1${x.signedURL}`;
        } catch (e) { console.error("[bo-action] URLs signées des documents non générées :", e.message); }
      }
      const enrichir = (doc) => {
        // Nom du profil, sinon celui déclaré à l'inscription (comptes anciens).
        const prof = profileMap[doc.prestataire_id] || {};
        const meta = metaMap[doc.prestataire_id] || {};
        return { ...doc, signedUrl: urlMap[doc.storage_path] || null, prenom: prof.prenom || meta.prenom || "", nom: prof.nom || meta.nom || "", email: emailMap[doc.prestataire_id] || "" };
      };
      return res.status(200).json({
        documents: page.map(enrichir),
        suivante: restants.length > PAGE_DOCS ? { created_at: page[page.length - 1].created_at, id: page[page.length - 1].id } : null,
        total: tous.length,
        filtres: filtres.length,
        enAttente: tous.filter(d => !d.verified).length,
        types: [...new Set(tous.map(d => d.type))],
        echeances: echeances.map(enrichir),
        echeancesTotal: toutesEcheances.length,
      });
    }

    if (action === "verify_doc") {
      if (!profileId || !req.body.docId) return res.status(400).json({ error: "profileId + docId requis" });
      if (!isDocId(req.body.docId)) return res.status(400).json({ error: "Identifiant de document invalide" });
      // Vérifier que le document appartient bien au profil demandé.
      // Le message d'erreur distingue les deux causes possibles : sans cette
      // distinction, « document non trouvé pour ce profil » ne permettait pas de
      // savoir si la ligne avait disparu ou si elle appartenait à un autre compte —
      // cas réel après recréation d'un compte, les documents gardant l'ancien
      // identifiant de prestataire.
      const docCheckRes = await fetch(`${SUPABASE_URL}/rest/v1/documents?id=eq.${req.body.docId}&select=id,prestataire_id,type`, { headers });
      const docCheckData = await docCheckRes.json().catch(() => []);
      const docTrouve = Array.isArray(docCheckData) && docCheckData[0];
      if (!docTrouve) {
        return res.status(404).json({ error: "Ce document n'existe plus en base — rafraîchissez la liste (🔄)." });
      }
      if (docTrouve.prestataire_id !== profileId) {
        console.error(`[verify_doc] document ${req.body.docId} rattaché à ${docTrouve.prestataire_id}, demandé pour ${profileId}`);
        return res.status(403).json({ error: "Ce document appartient à un autre compte prestataire." });
      }
      // `expires_at` : fin de validité, saisie pour les documents qui en ont
      // une (attestation RC Pro, URSSAF). Sans elle, rien ne suit l'expiration
      // et l'article 19.1 des CGPS — renouvellement annuel, suspension après
      // trente jours — reste une promesse sans effet.
      let expiresAt = req.body.expiresAt ? String(req.body.expiresAt).slice(0, 10) : null;
      if (expiresAt && !/^\d{4}-\d{2}-\d{2}$/.test(expiresAt)) {
        return res.status(400).json({ error: "Date de validité invalide (attendu AAAA-MM-JJ)" });
      }
      // L'extrait de casier se renouvelle chaque année (CGPS art. 3) : validé
      // sans date — « Tout valider », ou une saisie laissée vide —, il valait
      // pour toujours, puisque casierValide() lit une échéance absente comme
      // illimitée. Un an à compter de la vérification (relecture du 09/11/2026).
      if (!expiresAt && docTrouve.type === "casier") {
        const d = new Date(); d.setUTCFullYear(d.getUTCFullYear() + 1);
        expiresAt = d.toISOString().slice(0, 10);
      }

      // Justificatif de qualification : la vérification constate les titres
      // des métiers déclarés À CET INSTANT. Un métier réglementé ajouté ensuite
      // n'y figurera pas, et restera fermé jusqu'à une nouvelle vérification
      // (décision d'Alexandre, 29/09/2026 — voir peutExercer()).
      let titresCouverts;
      if (docTrouve.type === "diplomes") {
        const uT = await fetch(`${SUPABASE_URL}/auth/v1/admin/users/${profileId}`, { headers });
        const uTData = uT.ok ? await uT.json().catch(() => null) : null;
        if (!uTData) {
          console.error(`[verify_doc] métiers de ${profileId} illisibles (${uT.status}) — validation non enregistrée.`);
          return res.status(503).json({ error: "Les métiers du prestataire n'ont pas pu être lus. Réessayez dans un instant." });
        }
        // Métier principal ET liste : c'est l'union que regardent le catalogue et
        // la reprise. `metiers_list || [metier]` oubliait le principal dès que la
        // liste existait — une revalidation lui retirait alors son titre.
        const metiersT = metiersDeclares(uTData.user_metadata);
        titresCouverts = qualificationsPour(metiersT).map(q => q.titre);
      }

      const patchDocRes = await fetch(`${SUPABASE_URL}/rest/v1/documents?id=eq.${req.body.docId}`, {
        method: "PATCH",
        headers: { ...headers, "Prefer": "return=representation" },
        // `verified_at` date la vérification : c'est de lui que court le délai
        // de trente jours au terme duquel la pièce d'identité est supprimée
        // (CGPS art. 14.4).
        body: JSON.stringify({ verified: true, verified_at: new Date().toISOString(),
                               ...(expiresAt ? { expires_at: expiresAt } : {}),
                               ...(titresCouverts ? { titres_couverts: titresCouverts } : {}) }),
      });
      // L'écriture n'était pas vérifiée : un refus de PostgREST renvoyait quand même
      // « success: true » et l'écran affichait le document comme validé alors qu'il
      // ne l'était pas en base.
      const patchDocData = await patchDocRes.json().catch(() => null);
      if (!patchDocRes.ok || !Array.isArray(patchDocData) || patchDocData.length === 0) {
        const detail = patchDocRes.ok ? "aucune ligne modifiée" : JSON.stringify(patchDocData || {});
        console.error(`[verify_doc] échec de l'écriture pour ${req.body.docId} : ${patchDocRes.status} ${detail}`);
        return res.status(500).json({ error: `La validation n'a pas pu être enregistrée (${patchDocRes.status}).` });
      }
      // `profiles.docs_verified` était écrit ici, et lu NULLE PART — ni dans
      // /api, ni dans src/, ni dans la documentation. Le commentaire d'origine
      // assumait que la colonne pouvait ne pas exister et ignorait l'échec.
      //
      // Une écriture que personne ne lit ne prouve rien et ne protège rien :
      // elle donne seulement l'impression qu'un état est suivi. L'information
      // existe déjà, exacte, dans `documents.verified` et `documents.verified_at`.
      // Qui a validé cette pièce, et quand : la question sera posée en contrôle.
      await journaliser("verify_doc", { target_id: profileId, details: { doc_id: String(req.body.docId) } });
      return res.status(200).json({ success: true });
    }

    // Refuser un document : il est retiré (ligne + fichier) pour que le prestataire
    // puisse en redéposer un, et une notification lui explique quoi corriger.
    // Sans colonne dédiée en base, un document « refusé » serait indiscernable
    // d'un document jamais examiné : le retirer est plus clair pour les deux côtés.
    if (action === "reject_doc") {
      if (!profileId || !req.body.docId) return res.status(400).json({ error: "profileId + docId requis" });
      if (!isDocId(req.body.docId)) return res.status(400).json({ error: "Identifiant de document invalide" });
      const motif = String(req.body.motif || "").trim().slice(0, 300);
      if (!motif) return res.status(400).json({ error: "Motif de refus requis" });

      const docRes = await fetch(`${SUPABASE_URL}/rest/v1/documents?id=eq.${req.body.docId}&prestataire_id=eq.${profileId}&select=id,type,storage_path`, { headers });
      const docData = await docRes.json().catch(() => []);
      const doc = Array.isArray(docData) && docData[0];
      if (!doc) return res.status(403).json({ error: "Document non trouvé pour ce profil" });

      // Le fichier refusé est supprimé du bucket. L'appel partait sur l'URL d'un
      // objet unique, sans corps mais avec « Content-Type: application/json » :
      // le stockage le refuse, et la réponse n'était pas lue. La ligne disparaissait,
      // le fichier restait — une pièce d'identité refusée, conservée sans que
      // personne le sache (constaté en recette le 25/09/2026, e2e/14). Même forme
      // que la purge de conservation : suppression par liste, résultat vérifié.
      if (doc.storage_path) {
        const delFichier = await fetch(`${SUPABASE_URL}/storage/v1/object/Documents`, {
          method: "DELETE", headers,
          body: JSON.stringify({ prefixes: [doc.storage_path] }),
        }).catch(e => { console.error("[reject_doc] suppression du fichier interrompue :", e.message); return null; });
        if (!delFichier || !delFichier.ok) {
          console.error(`[reject_doc] fichier ${doc.storage_path} NON supprimé (${delFichier?.status}) — refus annulé.`);
          return res.status(502).json({ error: "Le fichier n'a pas pu être supprimé : refus non enregistré. Réessayez." });
        }
      }

      const delRes = await fetch(`${SUPABASE_URL}/rest/v1/documents?id=eq.${req.body.docId}`, {
        method: "DELETE", headers: { ...headers, "Prefer": "return=minimal" },
      });
      if (!delRes.ok) {
        const txt = await delRes.text().catch(() => "");
        console.error("[reject_doc] suppression de la ligne échouée :", delRes.status, txt);
        return res.status(500).json({ error: "Suppression du document échouée" });
      }

      const LABELS = {
        kbis:"KBIS / SIRET", rib:"RIB / IBAN", cni:"Pièce d'identité", photo:"Photo de profil",
        urssaf:"Attestation URSSAF", domicile:"Justificatif de domicile", rc_pro:"RC Professionnelle",
        rcpro:"RC Professionnelle", tva:"Attestation TVA", diplomes:"Diplômes", autre:"Autre document", titre_sejour:"Titre de séjour", casier:"Extrait de casier judiciaire",
      };
      const label = LABELS[doc.type] || doc.type;
      await notifier({
          user_id: profileId,
          type:    "system",
          title:   `Document à renvoyer : ${label}`,
          body:    `Votre document « ${label} » n'a pas pu être validé. Motif : ${motif}. Merci de déposer un nouveau document depuis votre espace.`,
        }, SUPABASE_URL, headers).catch(e => console.error("[reject_doc] notification échouée :", e.message));

      await journaliser("reject_doc", { target_id: profileId, reason: motif, details: { doc_id: String(req.body.docId), type: doc.type } });
      return res.status(200).json({ success: true, type: doc.type });
    }

    if (action === "visits_stats") {
      const now = new Date();
      const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).toISOString();
      const startWeek  = new Date(now.getTime() - 7 * 86400000).toISOString();
      const startMonth = new Date(now.getFullYear(), now.getMonth(), 1).toISOString();

      // Compter, et non plus lire les lignes : la lecture s'arrêtait à 1 000, et
      // le compteur de visites plafonnait à 1 000 sans le dire (08/10/2026).
      // `count=exact` rend le vrai total dans l'en-tête Content-Range (« 0-0/1429 »).
      const compter = async (filtre) => {
        const r = await fetch(`${SUPABASE_URL}/rest/v1/visits?select=id${filtre}&limit=1`, { headers: { ...headers, Prefer: "count=exact" } });
        const total = Number(String(r.headers.get("content-range") || "").split("/")[1]);
        if (!r.ok || !Number.isFinite(total)) throw new Error(`comptage des visites refusé (${r.status})`);
        return total;
      };
      let today, week, month, total;
      try {
        [today, week, month, total] = await Promise.all([
          compter(`&created_at=gte.${startToday}`), compter(`&created_at=gte.${startWeek}`),
          compter(`&created_at=gte.${startMonth}`), compter(""),
        ]);
      } catch (e) {
        console.error("[bo visits_stats]", e.message);
        return res.status(502).json({ error: "Visites illisibles" });
      }

      // Visites par jour sur les 14 derniers jours
      const start14 = new Date(now.getTime() - 13 * 86400000).toISOString();
      let all;
      try {
        all = await lireTout(`${SUPABASE_URL}/rest/v1/visits?created_at=gte.${start14}&select=created_at&order=created_at.asc,id.asc`, headers);
      } catch (e) {
        console.error("[bo visits_stats] visites des 14 jours illisibles :", e.message);
        return res.status(502).json({ error: "Visites illisibles" });
      }
      const byDay = {};
      (Array.isArray(all) ? all : []).forEach(v => {
        const d = v.created_at?.slice(0, 10);
        if (d) byDay[d] = (byDay[d] || 0) + 1;
      });

      return res.status(200).json({
        today, week, month, total,
        byDay,
      });
    }

    // ═══════════════════════════════════════════════════════════════════════
    // Versements : retenue (CGPS art. 7.4) et créances (CGPS art. 8B.3)
    // ═══════════════════════════════════════════════════════════════════════
    //
    // Ces deux articles décrivaient depuis leur rédaction des mécanismes que
    // rien n'exécutait. Une clause qu'on n'exerce jamais se lit mal en
    // contentieux — et surtout, sans écran, personne ne voit qu'un versement
    // est bloqué.

    // ── Export DAC7 (art. 1649 ter A et suivants du CGI) ──
    //
    // L'opérateur de plateforme déclare chaque année l'identité de ses
    // prestataires et les contreparties qui leur ont été versées. Rien ne le
    // permettait : ni collecte du NIF, ni décompte des opérations, ni export.
    //
    // Cet export ne DÉCLARE rien — il produit le fichier de travail à partir
    // duquel la déclaration se prépare, et surtout il rend visible ce qui
    // manque. Une déclaration incomplète se répare ; une déclaration qu'on
    // découvre incomplète le 31 janvier, non.
    if (action === "export_dac7") {
      const annee = Number(body.annee) || new Date().getFullYear();
      if (annee < 2020 || annee > 2100) return res.status(400).json({ error: "Année invalide" });
      const debut = `${annee}-01-01`;
      const fin   = `${annee + 1}-01-01`;

      // Lecture complète (api/_lignes.js) : une déclaration fiscale ne peut pas
      // s'arrêter à 1 000 prestataires ni à 1 000 versements (08/10/2026).
      let profils, missions;
      try {
        [profils, missions] = await Promise.all([
          lireTout(`${SUPABASE_URL}/rest/v1/profiles?role=eq.prestataire`
            + `&select=id,prenom,nom,societe_nom,siret,nif,residence_fiscale,adresse,code_postal,ville,rib`, headers),
          // Seules les prestations RÉELLEMENT VERSÉES entrent dans la déclaration :
          // ce qui est en attente ou retenu n'a pas été perçu par le prestataire.
          lireTout(`${SUPABASE_URL}/rest/v1/missions?payout_status=eq.transferred`
            + `&date=gte.${debut}&date=lt.${fin}`
            + `&select=id,prestataire_id,date,payout_amount,payout_compensation`, headers),
        ]);
      } catch (e) {
        console.error(`[export_dac7] lecture impossible (${e.message}) `
          + "— vérifier que la migration 2026-08-16_conformite_dac7.sql est appliquée.");
        return res.status(503).json({ error: "Export indisponible — migration non appliquée ?" });
      }

      const parPresta = new Map();
      for (const m of (Array.isArray(missions) ? missions : [])) {
        if (!m.prestataire_id) continue;
        const cur = parPresta.get(m.prestataire_id) || { operations: 0, brut: 0, retenu: 0 };
        cur.operations += 1;
        cur.brut   += Number(m.payout_amount || 0);
        cur.retenu += Number(m.payout_compensation || 0);
        parPresta.set(m.prestataire_id, cur);
      }

      // Les adresses e-mail vivent dans auth, pas dans profiles.
      const emails = {};
      try {
        for (const u of await lireComptesAuth(SUPABASE_URL, headers)) emails[u.id] = u.email || "";
      } catch (e) {
        console.error("[export_dac7] adresses e-mail illisibles :", e.message);
      }

      const lignes = (Array.isArray(profils) ? profils : [])
        .filter(p => parPresta.has(p.id))
        .map(p => {
          const t = parPresta.get(p.id);
          // Ce qui manque est nommé, pas laissé vide : c'est la colonne qu'on
          // trie pour savoir qui relancer.
          const manquant = [
            !p.nif && "NIF",
            !p.residence_fiscale && "résidence fiscale",
            !p.siret && "SIRET",
            !(p.adresse && p.code_postal && p.ville) && "adresse",
          ].filter(Boolean).join(" + ");
          return {
            prestataire_id: p.id,
            nom: [p.prenom, p.nom].filter(Boolean).join(" "),
            raison_sociale: p.societe_nom || "",
            email: emails[p.id] || "",
            adresse: [p.adresse, p.code_postal, p.ville].filter(Boolean).join(", "),
            siret: p.siret || "",
            nif: p.nif || "",
            residence_fiscale: p.residence_fiscale || "",
            iban: p.rib || "",
            nombre_operations: t.operations,
            montant_brut: Math.round(t.brut * 100) / 100,
            retenues: Math.round(t.retenu * 100) / 100,
            donnees_manquantes: manquant,
          };
        })
        .sort((a, b) => b.montant_brut - a.montant_brut);

      const incomplets = lignes.filter(l => l.donnees_manquantes).length;
      console.log(`[export_dac7] ${annee} : ${lignes.length} prestataire(s), ${incomplets} dossier(s) incomplet(s)`);
      return res.status(200).json({ annee, lignes, incomplets });
    }

    // ── Sortie du portefeuille : rembourser tous les soldes détenus ──
    //
    // Le portefeuille rechargeable est supprimé. « Supprimer » ne peut pas
    // vouloir dire effacer les soldes : ce serait garder l'argent des clients.
    // Il faut le leur rendre.
    //
    // Cette action liste les soldes restants. `api/wallet.js`, qui permettait au
    // client de se faire rembourser lui-même, est supprimé depuis le 23/09/2026 :
    // la base ne portait plus aucun solde. Un solde qui réapparaîtrait — une
    // prestation payée par portefeuille avant le 16/08 puis annulée — se
    // rembourse désormais à la main, depuis Stripe. Cette liste est le moyen
    // de le voir.
    if (action === "soldes_a_rembourser") {
      const r = await fetch(
        `${SUPABASE_URL}/rest/v1/profiles?prepaid_balance=gt.0&select=id,prenom,nom,prepaid_balance&order=prepaid_balance.desc`,
        { headers }
      );
      if (!r.ok) {
        console.error(`[soldes_a_rembourser] lecture impossible (${r.status})`);
        return res.status(503).json({ error: "Soldes illisibles" });
      }
      const rows = await r.json().catch(() => []);
      const total = (Array.isArray(rows) ? rows : []).reduce((t, p) => t + Number(p.prepaid_balance || 0), 0);

      // Prévenir chacun : un droit de remboursement dont personne n'a
      // connaissance n'est pas un droit exercé. On notifie une seule fois par
      // appel, à l'administrateur d'en décider le moment.
      if (body.notifier === true) {
        for (const p of (Array.isArray(rows) ? rows : [])) {
          await notifier({ user_id: p.id, type: "system",
              title: "Votre portefeuille va être remboursé",
              body: `Le portefeuille ALANE est fermé. Votre solde de ${euros(Number(p.prepaid_balance))} `
                  + `vous est intégralement remboursé sur votre moyen de paiement d'origine : `
                  + `utilisez le bouton « Me rembourser » depuis votre portefeuille. `
                  + `Vous pouvez aussi l'utiliser pour régler une prestation d'ici là.`}, SUPABASE_URL, headers).catch(e => console.error(`[soldes_a_rembourser] notification échouée pour ${p.id} :`, e.message));
        }
        console.log(`[soldes_a_rembourser] ${rows.length} client(s) notifié(s), ${total.toFixed(2)} € au total`);
      }

      return res.status(200).json({ soldes: rows, total: Math.round(total * 100) / 100 });
    }

    if (action === "list_versements") {
      // Lecture complète (api/_lignes.js) : la liste s'arrêtait aux 300 premiers
      // versements, et aux 200 premières créances, sans le dire (08/10/2026).
      let versements;
      try {
        versements = await lireTout(
          `${SUPABASE_URL}/rest/v1/missions`
          + `?payout_status=in.(pending,processing,held,failed,annule)`
          + `&select=id,prestataire_id,client_id,metier,sector,date,payout_status,payout_amount,`
          + `payout_due_at,payout_hold_reason,payout_hold_at,payout_hold_until,payout_compensation,status`
          + `&order=payout_due_at,id`,
          headers
        );
      } catch (e) {
        console.error(`[list_versements] lecture impossible : ${e.message}`);
        return res.status(503).json({ error: "Versements illisibles — vérifier que les migrations sont appliquées." });
      }

      // Créances en cours, tous prestataires confondus.
      const creances = await lireTout(
        `${SUPABASE_URL}/rest/v1/creances_prestataires`
        + `?statut=in.(active,contestee)&select=*&order=created_at.desc,id.desc`,
        headers
      ).catch(e => { console.error("[list_versements] créances illisibles :", e.message); return []; });

      // Noms, en une seule passe : un aller-retour par ligne rendait l'écran
      // inutilisable dès la centaine de versements.
      const ids = [...new Set([
        ...(Array.isArray(versements) ? versements : []).map(v => v.prestataire_id),
        ...(Array.isArray(creances) ? creances : []).map(c => c.prestataire_id),
      ].filter(Boolean))];
      const noms = {};
      // Qui peut effectivement recevoir un virement, et qui ne le peut pas.
      const versable = {};
      const idsOrphelins = new Set();
      if (ids.length) {
        // Par lots de 100 : un `in.(…)` de quelques centaines d'identifiants
        // dépasse la longueur d'adresse admise.
        const nRows = [];
        for (let i = 0; i < ids.length; i += 100) {
          const nRes = await fetch(
            `${SUPABASE_URL}/rest/v1/profiles?id=in.(${ids.slice(i, i + 100).join(",")})&select=id,prenom,nom,stripe_account_id,stripe_account_status`,
            { headers }
          ).catch(e => { console.error("[list_versements] noms illisibles :", e.message); return null; });
          const lot = nRes?.ok ? await nRes.json().catch(() => null) : null;
          if (!Array.isArray(lot)) {
            console.error("[list_versements] noms illisibles :", nRes?.status);
            return res.status(502).json({ error: "Prestataires des versements illisibles" });
          }
          nRows.push(...lot);
        }
        for (const p of nRows) {
          noms[p.id] = [p.prenom, p.nom].filter(Boolean).join(" ") || null;
          // Sans compte Stripe Connect actif, AUCUN virement ne peut partir vers
          // ce prestataire. Le back-office affichait « en retard » et accusait le
          // traitement automatique, qui n'y était pour rien : il manquait un
          // destinataire, pas une horloge.
          versable[p.id] = Boolean(p.stripe_account_id) && p.stripe_account_status === "enabled";
        }
      }

      // Alerte : un versement échu depuis plus de six heures signale un
      // traitement qui ne tourne plus. Sans ce compteur, personne ne le voit.
      const seuil = Date.now() - 6 * 3600000;
      const tardifs = (Array.isArray(versements) ? versements : []).filter(v =>
        v.payout_status === "pending" && v.payout_due_at && new Date(v.payout_due_at).getTime() < seuil
      );
      // Un retard dû à un prestataire sans compte de paiement n'est PAS un
      // traitement en panne, et le dire ainsi envoyait chercher la panne au
      // mauvais endroit — pendant des heures, dans les journaux Vercel.
      const bloques  = tardifs.filter(v => versable[v.prestataire_id] === false).length;
      const enRetard = tardifs.length - bloques;

      // Prestations clôturées dont AUCUN versement n'a été programmé.
      //
      // Elles n'apparaissaient nulle part : le filtre ci-dessus porte sur
      // `payout_status`, et ces prestations-là l'ont à NULL. Le prestataire
      // attend donc un virement que rien n'émettra, et personne ne le voit.
      //
      // C'est ce qu'a produit l'absence de `payout_amount` et `payout_due_at`
      // en base, du 12 au 16/08/2026 : la mise en attente du versement échouait
      // et la prestation restait clôturée sans échéance.
      const orphRes = await fetch(
        `${SUPABASE_URL}/rest/v1/missions`
        + `?status=eq.completed&payout_status=is.null`
        + `&select=id,prestataire_id,metier,sector,date,montant_total,tarif_horaire,hours,actual_hours`
        + `,date_debut,date_fin,delay_status,arrival_delay_minutes,started_at,heure_debut,heures_perdues`
        + `,extra_hours_tarif,extra_hours_appliquees,montant_heures_ajoutees,heures_ajoutees_dernier_jour`
        + `&order=date&limit=100`,
        { headers }
      ).catch(() => null);
      const sansVersement = orphRes?.ok ? await orphRes.json().catch(() => []) : [];
      for (const m of (Array.isArray(sansVersement) ? sansVersement : [])) {
        // Le montant est calculé par la source unique, jamais réinventé ici.
        m.montant_du = montantsDeCloture(m).partPrestataire;
        m.echeance   = new Date(echeanceVersementMs(m)).toISOString();
        if (m.prestataire_id && !noms[m.prestataire_id]) idsOrphelins.add(m.prestataire_id);
      }
      if (idsOrphelins.size) {
        const nRes2 = await fetch(
          `${SUPABASE_URL}/rest/v1/profiles?id=in.(${[...idsOrphelins].join(",")})&select=id,prenom,nom`,
          { headers }
        ).catch(() => null);
        for (const p of (nRes2?.ok ? await nRes2.json().catch(() => []) : [])) {
          noms[p.id] = [p.prenom, p.nom].filter(Boolean).join(" ") || null;
        }
      }

      return res.status(200).json({
        versements: Array.isArray(versements) ? versements : [],
        creances: Array.isArray(creances) ? creances : [],
        sansVersement: Array.isArray(sansVersement) ? sansVersement : [],
        noms, versable, enRetard, bloques,
      });
    }

    // Programmer le versement d'une prestation clôturée qui n'en a pas.
    //
    // Le montant vient de `montantsDeCloture`, l'échéance de
    // `echeanceVersementMs` : les deux mêmes fonctions que la clôture normale.
    // Le refaire ici en produirait une seconde version, qui divergerait — c'est
    // exactement le défaut que ce projet passe son temps à éliminer, et c'est
    // aussi pourquoi ces reprises ne se font pas par un UPDATE en base.
    if (action === "programmer_versement") {
      const { mission_id } = body;
      if (!mission_id || !isUuidId(mission_id)) return res.status(400).json({ error: "mission_id invalide" });

      const mRes = await fetch(
        `${SUPABASE_URL}/rest/v1/missions?id=eq.${mission_id}`
        + `&select=id,status,payout_status,prestataire_id,montant_total,tarif_horaire,hours,actual_hours`
        + `,date,date_debut,date_fin,heure_debut,started_at,delay_status,arrival_delay_minutes,heures_perdues`
        + `,extra_hours_tarif,extra_hours_appliquees,montant_heures_ajoutees,heures_ajoutees_dernier_jour&limit=1`,
        { headers }
      );
      const m = (await mRes.json().catch(() => []))[0];
      if (!m) return res.status(404).json({ error: "Prestation introuvable" });
      if (m.status !== "completed") {
        return res.status(400).json({ error: `Statut ${m.status} — seule une prestation clôturée peut être mise en versement.` });
      }
      if (m.payout_status) {
        return res.status(409).json({ error: `Un versement est déjà enregistré (${m.payout_status}).` });
      }
      if (!m.prestataire_id) return res.status(400).json({ error: "Aucun prestataire sur cette prestation." });

      const { partPrestataire } = montantsDeCloture(m);
      if (!(partPrestataire > 0)) {
        return res.status(400).json({ error: "Montant dû nul ou incalculable — à examiner à la main." });
      }
      const echeance = new Date(echeanceVersementMs(m)).toISOString();

      // Filtre sur `payout_status=is.null` : deux clics ne programment pas deux
      // versements.
      const up = await fetch(
        `${SUPABASE_URL}/rest/v1/missions?id=eq.${mission_id}&payout_status=is.null`,
        { method: "PATCH", headers: { ...headers, "Prefer": "return=representation" },
          body: JSON.stringify({ payout_status: "pending", payout_amount: partPrestataire, payout_due_at: echeance }) }
      );
      const lignes = await up.json().catch(() => []);
      if (!up.ok || !Array.isArray(lignes) || lignes.length === 0) {
        console.error(`[programmer_versement] échec pour ${mission_id} (${up.status}) : ${JSON.stringify(lignes).slice(0, 200)}`);
        return res.status(500).json({ error: "Le versement n'a pas pu être programmé." });
      }

      if (m.prestataire_id) {
        await notifier({ user_id: m.prestataire_id, type: "system", title: "Versement programmé 💶",
            body: `Le versement de votre prestation du ${m.date || ""} a été programmé : ${partPrestataire.toFixed(2).replace(".", ",")} €. Il part à l'expiration du délai de réclamation.`}, SUPABASE_URL, headers).catch(e => console.error("[programmer_versement] notification non envoyée :", e.message));
      }

      await journaliser("programmer_versement", { target_id: mission_id, details: { montant: partPrestataire, echeance } });
      return res.status(200).json({ success: true, montant: partPrestataire, echeance });
    }

    if (action === "retenir_versement") {
      const { mission_id, motif, duree_jours } = body;
      if (!mission_id || !isUuidId(mission_id)) return res.status(400).json({ error: "mission_id invalide" });

      // Motifs limitativement énumérés par l'article 7.4. Une retenue pour un
      // motif non prévu au contrat serait une retenue sans fondement.
      const MOTIFS = {
        reclamation_client:  "une réclamation du client portant sur la prestation",
        opposition_bancaire: "une opposition bancaire ou une procédure de rétrofacturation",
        suspicion_fraude:    "des indices sérieux de fraude, de fausse déclaration ou de prestation non exécutée",
        creance_alane:       "une créance d'ALANE au titre de l'article 8B.3",
        demande_autorite:    "une demande d'une autorité judiciaire, administrative ou de l'établissement de paiement",
      };
      if (!MOTIFS[motif]) {
        return res.status(400).json({ error: `Motif invalide. Attendu : ${Object.keys(MOTIFS).join(", ")}` });
      }
      // Quatre-vingt-dix jours au maximum, comme l'écrit l'article.
      const jours = Math.min(90, Math.max(1, Number(duree_jours) || 90));
      const maintenant = new Date();
      const jusqua = new Date(maintenant.getTime() + jours * 86400000);

      const mRes = await fetch(
        `${SUPABASE_URL}/rest/v1/missions?id=eq.${mission_id}&select=id,prestataire_id,payout_status,payout_amount,metier,sector,date`,
        { headers }
      );
      const mRows = await mRes.json().catch(() => []);
      const mission = Array.isArray(mRows) && mRows[0];
      if (!mission) return res.status(404).json({ error: "Prestation introuvable" });
      if (!["pending", "failed"].includes(mission.payout_status)) {
        return res.status(400).json({
          error: mission.payout_status === "transferred"
            ? "Le versement est déjà parti — une retenue n'a plus d'objet."
            : `Versement en statut ${mission.payout_status || "inconnu"} — retenue impossible.`,
        });
      }

      // Verrou : on ne retient que ce qui est encore en attente à cet instant.
      const patch = await fetch(
        `${SUPABASE_URL}/rest/v1/missions?id=eq.${mission_id}&payout_status=in.(pending,failed)`,
        { method: "PATCH", headers: { ...headers, "Prefer": "return=representation" },
          body: JSON.stringify({
            payout_status: "held", payout_hold_reason: motif,
            payout_hold_at: maintenant.toISOString(), payout_hold_until: jusqua.toISOString(),
          }) }
      );
      const patched = await patch.json().catch(() => []);
      if (!patch.ok || !Array.isArray(patched) || patched.length === 0) {
        console.error(`[retenir_versement] échec sur ${mission_id} (${patch.status})`);
        return res.status(409).json({ error: "Le versement a changé d'état — rechargez la page." });
      }

      // « Elle est notifiée au Prestataire par écrit, avec son motif et son
      // montant, au plus tard le jour où elle prend effet. » C'est une
      // condition de l'article, pas une politesse : la retenue et sa
      // notification partent ensemble.
      const libelle = esc(mission.metier || mission.sector || "Prestation");
      const montant = euros(mission.payout_amount);
      const finLe = jusqua.toLocaleDateString("fr-FR", { timeZone: "Europe/Paris", day: "numeric", month: "long", year: "numeric" });
      if (mission.prestataire_id) {
        await notifier({ user_id: mission.prestataire_id, type: "system",
            title: "Versement suspendu",
            body: `Le versement de ${montant} pour « ${libelle} » du ${mission.date || "?"} est suspendu au motif suivant : `
                + `${MOTIFS[motif]}. La retenue prend fin au plus tard le ${finLe}. `
                + `Vous pouvez la contester à direction@alane.fr : elle est examinée de façon contradictoire et levée si le motif n'est pas établi.`}, SUPABASE_URL, headers).catch(e => console.error("[retenir_versement] notification non créée :", e.message));

        try {
          const uRes = await fetch(`${SUPABASE_URL}/auth/v1/admin/users/${mission.prestataire_id}`, { headers });
          const uData = await uRes.json();
          if (uData?.email) {
            await sendEmail({
              to: uData.email,
              subject: `Versement suspendu — prestation du ${mission.date || ""}`,
              html: emailHtml(
                `<p>Bonjour,</p>`
                + `<p>Le versement de <strong>${montant}</strong> correspondant à votre prestation `
                + `« ${libelle} » du ${esc(String(mission.date || "?"))} est <strong>suspendu</strong>.</p>`
                + `<p><strong>Motif :</strong> ${MOTIFS[motif]}.</p>`
                + `<p>Conformément à l'article 7.4 des CGPS, cette retenue est limitée aux sommes en rapport avec `
                + `l'événement qui la motive et ne peut excéder quatre-vingt-dix jours. Elle prend fin au plus tard `
                + `le <strong>${finLe}</strong>, sauf procédure judiciaire ou opposition bancaire en cours.</p>`
                + `<p>Vous pouvez la contester en écrivant à <strong>direction@alane.fr</strong>. Votre demande sera `
                + `examinée de façon contradictoire, et la retenue levée si le motif n'est pas établi.</p>`
              ),
            });
          }
        } catch (e) {
          // La retenue est prise, mais l'intéressé ne l'a pas apprise par écrit.
          // C'est la condition posée par l'article : il faut que cela se voie.
          console.error(`[retenir_versement] e-mail de notification NON envoyé pour ${mission_id} :`, e.message);
        }
      }

      await fetch(`${SUPABASE_URL}/rest/v1/bo_logs`, { method: "POST", headers: { ...headers, "Prefer": "return=minimal" },
        body: JSON.stringify({ action: "retenir_versement", target_id: mission_id, reason: motif }) }).catch(e => console.error("[bo-action/retenir_versement] échec ignoré :", e?.message));
      return res.status(200).json({ success: true, payout_hold_until: jusqua.toISOString() });
    }

    // Un versement « échoué » (refus de Stripe) n'avait AUCUN moyen d'être
    // relancé : « Programmer » exige un versement jamais programmé, et le seul
    // détour — retenir puis lever — écrivait au prestataire que son versement
    // était « suspendu » (relecture du 30/09/2026). La cause réglée (compte de
    // paiement corrigé, par exemple), on le remet simplement en attente : le
    // traitement des versements le reprend au passage suivant.
    if (action === "relancer_versement") {
      const { mission_id } = body;
      if (!mission_id || !isUuidId(mission_id)) return res.status(400).json({ error: "mission_id invalide" });
      const patch = await fetch(
        `${SUPABASE_URL}/rest/v1/missions?id=eq.${mission_id}&payout_status=eq.failed&status=eq.completed`,
        { method: "PATCH", headers: { ...headers, "Prefer": "return=representation" },
          body: JSON.stringify({ payout_status: "pending" }) }
      );
      const rows = await patch.json().catch(() => []);
      if (!patch.ok || !Array.isArray(rows) || rows.length === 0) {
        return res.status(409).json({ error: "Ce versement n'est pas « échoué » (ou la prestation n'est plus clôturée) : rien à relancer." });
      }
      await journaliser("relancer_versement", { target_id: mission_id });
      return res.status(200).json({ success: true });
    }

    if (action === "lever_retenue") {
      const { mission_id } = body;
      if (!mission_id || !isUuidId(mission_id)) return res.status(400).json({ error: "mission_id invalide" });
      // La levée est journalisée AVANT d'être appliquée, et son écriture vérifiée :
      // c'est ce journal qui empêche le traitement des versements de retenir de
      // nouveau un paiement remboursé (`retenueLeveeApresControle`). Perdue, la
      // levée était défaite au passage suivant alors que le prestataire était
      // prévenu d'un virement (relecture du 31/12/2026).
      const journal = await fetch(`${SUPABASE_URL}/rest/v1/bo_logs`, { method: "POST", headers: { ...headers, "Prefer": "return=minimal" },
        body: JSON.stringify({ action: "lever_retenue", target_id: mission_id }) }).catch(e => { console.error("[bo-action/lever_retenue] journal non écrit :", e?.message); return null; });
      if (!journal || !journal.ok) {
        console.error(`[bo-action/lever_retenue] journal refusé (${journal?.status}) pour ${mission_id} — retenue NON levée.`);
        return res.status(503).json({ error: "La levée n'a pas pu être enregistrée : la retenue est maintenue. Réessayez." });
      }
      const patch = await fetch(
        `${SUPABASE_URL}/rest/v1/missions?id=eq.${mission_id}&payout_status=eq.held`,
        { method: "PATCH", headers: { ...headers, "Prefer": "return=representation" },
          body: JSON.stringify({ payout_status: "pending", payout_hold_reason: null,
                                 payout_hold_at: null, payout_hold_until: null }) }
      ).catch(e => { console.error("[bo-action/lever_retenue] levée non écrite :", e?.message); return null; });
      const rows = patch?.ok ? await patch.json().catch(() => []) : [];
      if (!patch || !patch.ok || !Array.isArray(rows) || rows.length === 0) {
        // Le journal dit déjà « levée » : on le contredit, sans quoi le
        // traitement des versements la prendrait pour la décision de
        // l'administrateur et verserait sur un paiement remboursé
        // (relecture du 01/01/2027).
        const annule = await fetch(`${SUPABASE_URL}/rest/v1/bo_logs`, { method: "POST", headers: { ...headers, "Prefer": "return=minimal" },
          body: JSON.stringify({ action: "lever_retenue_sans_effet", target_id: mission_id }) })
          .catch(e => { console.error("[bo-action/lever_retenue] contre-écriture non écrite :", e?.message); return null; });
        if (!annule || !annule.ok) console.error(`[bo-action/lever_retenue] ⚠️ levée sans effet NON journalisée pour ${mission_id} (${annule?.status}) — `
          + "un versement sur paiement remboursé pourrait partir : vérifier la prestation.");
        return res.status(patch?.ok ? 409 : 500).json({ error: patch?.ok ? "Aucune retenue en cours sur cette prestation." : "La retenue n'a pas pu être levée. Réessayez." });
      }
      if (rows[0].prestataire_id) {
        await notifier({ user_id: rows[0].prestataire_id, type: "system",
            title: "Retenue levée ✅",
            body: "La retenue sur votre versement a été levée. Le virement est de nouveau programmé et partira au prochain traitement."}, SUPABASE_URL, headers).catch(e => console.error("[bo-action/lever_retenue] échec ignoré :", e?.message));
      }
      return res.status(200).json({ success: true });
    }

    if (action === "creer_creance") {
      const { prestataire_id, montant, motif, mission_id } = body;
      if (!prestataire_id || !isUuidId(prestataire_id)) return res.status(400).json({ error: "prestataire_id invalide" });
      if (mission_id && !isUuidId(mission_id)) return res.status(400).json({ error: "mission_id invalide" });
      const m = Math.round(Number(montant) * 100) / 100;
      if (!Number.isFinite(m) || m <= 0) return res.status(400).json({ error: "Montant invalide" });
      if (!motif || String(motif).trim().length < 10) {
        // Le motif est repris tel quel dans la notification écrite au
        // prestataire : « remboursement » tout seul ne lui apprend rien.
        return res.status(400).json({ error: "Motif requis (10 caractères minimum) — il est communiqué au prestataire." });
      }

      const maintenant = new Date();
      const ins = await fetch(`${SUPABASE_URL}/rest/v1/creances_prestataires`, {
        method: "POST", headers: { ...headers, "Prefer": "return=representation" },
        body: JSON.stringify({
          prestataire_id, montant_initial: m, montant_restant: m,
          motif: String(motif).trim(), mission_id: mission_id || null, statut: "active",
          // Notifiée dans la foulée : l'article 8B.3 impose d'informer le
          // prestataire par écrit, avec le détail du calcul.
          notifiee_at: maintenant.toISOString(),
          exigible_at: dateExigibilite(maintenant.getTime()),
        }),
      });
      const rows = await ins.json().catch(() => []);
      if (!ins.ok || !Array.isArray(rows) || rows.length === 0) {
        const detail = await ins.text?.().catch(() => "") || JSON.stringify(rows);
        console.error(`[creer_creance] insertion refusée (${ins.status}) : ${String(detail).slice(0, 200)}`);
        return res.status(503).json({ error: "Créance non enregistrée — vérifier que la migration 2026-08-14_retenue_et_creances.sql est appliquée." });
      }
      const creance = rows[0];

      const exigibleLe = new Date(creance.exigible_at).toLocaleDateString("fr-FR", { timeZone: "Europe/Paris", day: "numeric", month: "long", year: "numeric" });
      await notifier({ user_id: prestataire_id, type: "system",
          title: "Somme due à ALANE",
          // CGPS art. 8B.3 (version du 06/10/2026) : AUCUNE compensation
          // unilatérale. Ce message annonçait encore une retenue sur chaque
          // versement — ce que ni le contrat ni le code ne font
          // (étude du 13/10/2026).
          body: `Une somme de ${euros(m)} est due au titre de l'article 8B.3 des CGPS. Motif : ${String(motif).trim()}. `
              + `Aucune retenue n'est faite sur vos versements sans votre accord écrit : elle se règle d'accord avec ALANE. `
              + `Vous pouvez la contester à direction@alane.fr sous quinze jours.`}, SUPABASE_URL, headers).catch(e => console.error("[bo-action/creer_creance] échec ignoré :", e?.message));

      try {
        const uRes = await fetch(`${SUPABASE_URL}/auth/v1/admin/users/${prestataire_id}`, { headers });
        const uData = await uRes.json();
        if (uData?.email) {
          await sendEmail({
            to: uData.email,
            subject: `Somme due — ${euros(m)}`,
            html: emailHtml(
              `<p>Bonjour,</p>`
              + `<p>Une somme de <strong>${euros(m)}</strong> est due à ALANE au titre de l'article 8B.3 des CGPS.</p>`
              + `<p><strong>Motif :</strong> ${esc(String(motif).trim())}</p>`
              + `<p><strong>Comment la régler :</strong> nous vous invitons à la régler d'accord avec nous, `
              + `en répondant à cet e-mail. <strong>Aucune retenue n'est faite sur vos versements sans votre accord `
              + `exprès et écrit</strong>, qui précise un montant et un échéancier et que vous pouvez révoquer à tout moment `
              + `(CGPS art. 8B.3).</p>`
              + `<p>Échéance proposée : <strong>${exigibleLe}</strong>.</p>`
              + `<p>Vous pouvez contester cette créance en écrivant à <strong>direction@alane.fr</strong> dans un délai `
              + `de quinze jours : la demande est examinée de façon contradictoire.</p>`
            ),
          });
        }
      } catch (e) {
        console.error(`[creer_creance] e-mail de notification NON envoyé pour ${creance.id} :`, e.message);
      }

      await fetch(`${SUPABASE_URL}/rest/v1/bo_logs`, { method: "POST", headers: { ...headers, "Prefer": "return=minimal" },
        body: JSON.stringify({ action: "creer_creance", target_id: prestataire_id, reason: `${euros(m)} — ${String(motif).trim()}` }) }).catch(e => console.error("[bo-action/creer_creance] échec ignoré :", e?.message));
      return res.status(200).json({ success: true, creance });
    }

    if (action === "statuer_creance") {
      // Contester suspend la compensation ; abandonner l'éteint sans la
      // recouvrer. Les deux se journalisent : ce sont des décisions d'argent.
      const { creance_id, decision } = body;
      if (!creance_id || !isUuidId(creance_id)) return res.status(400).json({ error: "creance_id invalide" });
      const STATUTS = { contestee: "contestee", active: "active", abandonnee: "abandonnee" };
      if (!STATUTS[decision]) return res.status(400).json({ error: "Décision invalide (contestee, active, abandonnee)" });

      const patch = await fetch(`${SUPABASE_URL}/rest/v1/creances_prestataires?id=eq.${creance_id}&statut=in.(active,contestee)`, {
        method: "PATCH", headers: { ...headers, "Prefer": "return=representation" },
        body: JSON.stringify({ statut: STATUTS[decision], contestee_at: decision === "contestee" ? new Date().toISOString() : null,
                               updated_at: new Date().toISOString() }),
      });
      const rows = await patch.json().catch(() => []);
      if (!patch.ok || !Array.isArray(rows) || rows.length === 0) {
        return res.status(409).json({ error: "Créance introuvable ou déjà éteinte." });
      }
      const c = rows[0];
      const messages = {
        contestee:  "Votre contestation est enregistrée : la retenue sur vos versements est suspendue le temps de l'examen.",
        active:     "Après examen, la somme due est maintenue. La retenue sur vos versements à venir reprend.",
        abandonnee: "La somme qui vous était réclamée est abandonnée. Plus aucune retenue ne sera appliquée.",
      };
      await notifier({ user_id: c.prestataire_id, type: "system",
          title: decision === "abandonnee" ? "Somme due abandonnée ✅" : "Somme due — mise à jour",
          body: messages[decision]}, SUPABASE_URL, headers).catch(e => console.error("[bo-action/statuer_creance] échec ignoré :", e?.message));
      await fetch(`${SUPABASE_URL}/rest/v1/bo_logs`, { method: "POST", headers: { ...headers, "Prefer": "return=minimal" },
        body: JSON.stringify({ action: "statuer_creance", target_id: creance_id, reason: decision }) }).catch(e => console.error("[bo-action/statuer_creance] échec ignoré :", e?.message));
      return res.status(200).json({ success: true });
    }

    if (action === "list_missions") {
      // S-11: whitelist status values to prevent injection via the status param.
      // `disputed` et `needs_replacement` manquaient : le filtre « En litige »
      // retombait sur « Toutes » sans le dire (relevé le 08/10/2026).
      const VALID_STATUSES = ["open","pending_acceptance","assigned","needs_replacement","completed","disputed","closed","rejected","refused","cancelled"];
      const rawStatus = req.body.status;
      const statusFilter = rawStatus && rawStatus !== "all" && VALID_STATUSES.includes(rawStatus) ? `&status=eq.${rawStatus}` : "";
      // Une page de PAGE_BO commandes. La suivante se demande par un CURSEUR —
      // la date et l'identifiant de la dernière commande affichée — et non par
      // une position : une commande créée pendant la lecture décalait les pages
      // (doublons), une commande annulée sous un filtre en faisait sauter une
      // (relecture du 09/10/2026).
      const PAGE_BO = 200;
      const curseur = curseurValide(req.body.avant);
      const apres = curseur
        ? `&or=(created_at.lt.${encodeURIComponent(curseur.created_at)},and(created_at.eq.${encodeURIComponent(curseur.created_at)},id.lt.${curseur.id}))`
        : "";
      const missionsRes = await fetch(`${SUPABASE_URL}/rest/v1/missions?select=id,status,sector,metier,date,date_debut,date_fin,hours,tarif_horaire,montant_total,created_at,client_id,prestataire_id,validation_prestataire,validation_client,ville,recurrence,started_at,arrived_at,arrivee_localisation,arrivee_distance_m${statusFilter}${apres}&order=created_at.desc,id.desc&limit=${PAGE_BO}`, { headers });
      if (!missionsRes.ok) {
        console.error("[bo list_missions] lecture des prestations refusée :", missionsRes.status, await missionsRes.text().catch(e => e.message));
        return res.status(502).json({ error: "Lecture des prestations impossible" });
      }
      const missions = await missionsRes.json();
      // Les noms ne sont lus que pour les comptes de cette page. La lecture de
      // TOUS les profils s'arrêtait à 1 000 lignes (PostgREST) : au-delà, le
      // client s'affichait « Client » et le prestataire « Prestataire ».
      const ids = [...new Set(missions.flatMap(m => [m.client_id, m.prestataire_id]).filter(isUuidId))];
      const nameMap = await nomsDesComptes(ids);
      if (!nameMap) return res.status(502).json({ error: "Lecture des noms impossible" });
      const enriched = missions.map(m => ({
        ...m,
        client_name: nameMap[m.client_id] || "Client",
        presta_name: m.prestataire_id ? (nameMap[m.prestataire_id] || "Prestataire") : null,
      }));
      const derniere = missions[missions.length - 1];
      return res.status(200).json({
        prestations: enriched,
        suivante: missions.length === PAGE_BO ? { created_at: derniere.created_at, id: derniere.id } : null,
      });
    }

    if (action === "force_complete_mission") {
      const { mission_id } = req.body;
      if (!mission_id) return res.status(400).json({ error: "mission_id requis" });
      if (!isUuidId(mission_id)) return res.status(400).json({ error: "mission_id invalide" });
      const mr = await fetch(`${SUPABASE_URL}/rest/v1/missions?id=eq.${mission_id}&select=id,status,client_id,prestataire_id,hours,actual_hours,tarif_horaire,montant_total,date_debut,date_fin,delay_status,arrival_delay_minutes,started_at,metier,sector,recurrence,date,heure_debut,ville,extra_hours_tarif,extra_hours_appliquees,montant_heures_ajoutees,heures_ajoutees_dernier_jour,heures_perdues,stripe_payment_intent`, { headers });
      const rows = await mr.json();
      const m = Array.isArray(rows) && rows[0];
      if (!m) return res.status(404).json({ error: "Prestation introuvable" });
      if (!["assigned","pending_acceptance"].includes(m.status)) return res.status(400).json({ error: `Statut ${m.status} — seules les prestations assigned/pending_acceptance peuvent être validées` });
      // Sans paiement, valider programmait quand même le versement au
      // prestataire : ALANE l'aurait payé de sa poche, pour une prestation
      // qu'aucun client n'a réglée (relecture du 30/09/2026).
      if (!String(m.stripe_payment_intent || "").startsWith("pi_")) {
        return res.status(400).json({ error: "Aucun paiement par carte n'est enregistré sur cette prestation : la valider ferait verser au prestataire une somme qu'aucun client n'a réglée." });
      }

      // Montants calculés par api/_cloture.js, comme les deux autres chemins de
      // clôture. Celui-ci en tenait une quatrième version : elle omettait le nombre
      // de jours et écrasait `montant_total` par la seule part horaire, effaçant les
      // frais de service encaissés — donc la trace de ce que le client avait payé.
      const { partPrestataire, totalClient, jours, ajustementRetard } = montantsDeCloture(m);
      // PATCH atomique — garde le guard status=eq.assigned pour éviter double-crédit
      const patchStatus = m.status === "pending_acceptance" ? "pending_acceptance" : "assigned";
      // Conditionnée au prestataire LU aussi : une cascade a pu confier la
      // prestation à un autre entre la lecture et ici — elle était close à son
      // nom, quand le versement, la notification et le quota allaient au
      // premier (relecture du 18/11/2026).
      const filtrePresta = m.prestataire_id ? `eq.${m.prestataire_id}` : "is.null";
      const patchRes = await fetch(`${SUPABASE_URL}/rest/v1/missions?id=eq.${mission_id}&status=eq.${patchStatus}&prestataire_id=${filtrePresta}`, {
        method: "PATCH",
        headers: { ...headers, "Prefer": "return=representation", "Content-Type": "application/json" },
        body: JSON.stringify({
          status: "completed", montant_total: totalClient,
          validation_prestataire: true, validation_client: true,
          // Heures plafonnées pour décalage : la facture lit `actual_hours`
          // (comme la validation par le client et le cron).
          ...(ajustementRetard && !ajustementRetard.unJour ? { actual_hours: ajustementRetard.apres } : {}),
          // Ce chemin ne programmait aucun virement : la prestation était clôturée,
          // le prestataire recevait « votre paiement est en cours », et rien n'était
          // jamais émis. Il suit désormais la même règle que les autres — versement
          // à la fermeture du délai de réclamation de 48 h (CGPS art. 17.1).
          ...(partPrestataire > 0 && m.prestataire_id ? {
            payout_status: "pending",
            payout_amount: partPrestataire,
            payout_due_at: new Date(echeanceVersementMs(m)).toISOString(),
          } : {}),
        }),
      });
      const patched = await patchRes.json().catch(() => []);
      if (!Array.isArray(patched) || patched.length === 0) return res.status(409).json({ error: "Prestation déjà validée ou statut changé" });
      // Décalage jamais arbitré : le client est remboursé des heures non faites,
      // comme sur les trois autres chemins de clôture (api/_decalage.js).
      if (ajustementRetard) {
        await rembourserHeuresRetirees({
          mission: m, euros: valeurHeuresRetirees(m, ajustementRetard.avant, ajustementRetard.apres),
          supabaseUrl: SUPABASE_URL, headers, contexte: "bo/force_complete/decalage",
        });
      }
      // Série hebdomadaire : comme la validation par le client et la validation
      // automatique. « Valider de force » arrêtait la série sans que personne
      // le sache (relecture du 29/09/2026).
      if (m.recurrence) {
        const serie = await programmerOccurrenceSuivante(mission_id, SUPABASE_URL, headers)
          .catch(e => { console.error(`[force_complete] série de ${mission_id} :`, e.message); return { mode: "echec" }; });
        console.log(`[force_complete] série de ${mission_id} → ${serie.mode}${serie.mission_id ? ` (${serie.mission_id})` : ""}`);
      }
      // Cashback client
      let CASHBACK_TIERS = [{ min:0,max:2,rate:0.005 },{ min:3,max:5,rate:0.0075 },{ min:6,max:9,rate:0.01 },{ min:10,max:999,rate:0.015 }];
      try { const cbR = await fetch(`${SUPABASE_URL}/rest/v1/platform_settings?key=eq.cashback_rates&select=value`,{headers}); const cbD = await cbR.json(); if(Array.isArray(cbD)&&Array.isArray(cbD[0]?.value)) CASHBACK_TIERS=cbD[0].value; }
      catch (e) {
        // Repli sur les paliers par défaut : le cashback crédité ne serait pas
        // celui que le backoffice affiche, et personne ne le saurait.
        console.error("[cashback] paliers illisibles, valeurs par défaut appliquées :", e.message);
      }
      const profileR = await fetch(`${SUPABASE_URL}/rest/v1/profiles?id=eq.${m.client_id}&select=cashback_balance,commandes_mois`, { headers }).catch(() => null);
      const profileD = profileR?.ok ? await profileR.json().catch(() => null) : null;
      const prof = Array.isArray(profileD) && profileD[0];
      // Fiche du client illisible : le palier serait calculé comme pour un
      // premier achat du mois — un cashback trop bas, crédité sans trace
      // (relecture du 20/11/2026). Rien n'est crédité, c'est dit.
      const ficheLue = Boolean(prof);
      // Commandes du CLIENT, pas le quota prestataire ; une prestation de cinq
      // jours en compte cinq, comme à la validation par le client.
      // Journées non assurées hors palier, comme `complete` (relecture du 24/12/2026).
      // Le même nombre s'ajoute aux commandes du mois (relecture du 30/12/2026).
      const joursAssures = joursAuQuota({ jours_absents: await lireJoursAbsents(m.id, SUPABASE_URL, headers, "bo/palier") }, jours);
      const mCount = (prof?.commandes_mois||0)+joursAssures;
      const rate = tauxDuPalier(CASHBACK_TIERS, mCount);
      const cashback = Math.round(partPrestataire*rate*100)/100;
      let erreurCashback = null;
      const cashbackRes = !ficheLue ? null : await fetch(`${SUPABASE_URL}/rest/v1/rpc/increment_cashback`, { method:"POST", headers:{...headers,"Prefer":"return=representation"}, body: JSON.stringify({ p_user_id:m.client_id, p_delta:cashback, p_missions:joursAssures }) }).catch(e => { erreurCashback = e.message; return null; });
      // Non crédité : le client ne doit pas lire « Cashback +X € » (relecture du
      // 18/11/2026) — la notification et la réponse le taisent, le journal le dit.
      const cashbackCredite = Boolean(cashbackRes?.ok);
      // Retenu : repris si la prestation est ensuite remboursée.
      if (cashbackCredite && cashback > 0) await noterCashbackGagne(mission_id, cashback, SUPABASE_URL, headers, "bo/force_complete");
      // Tout échec est journalisé, même à 0 € : le même appel compte les
      // commandes du client (palier de son cashback) — perdu sans trace sinon
      // (CLAUDE.md 1.2, relecture du 19/11/2026).
      // Fiche illisible : le montant calculé l'a été au palier d'un premier achat
      // — le citer ferait créditer à la main ce montant trop bas (relecture du
      // 21/11/2026). Le journal dit de le recalculer.
      if (!cashbackCredite) console.error(!ficheLue
        ? `[force_complete] fiche du client ${m.client_id} illisible : cashback et ${jours} commande(s) NON enregistrés (prestation ${mission_id}) — palier inconnu : recalculer le cashback depuis la fiche du client avant de le créditer à la main.`
        : `[force_complete] cashback de ${cashback} € et ${jours} commande(s) NON enregistrés pour le client ${m.client_id} (prestation ${mission_id}, ${cashbackRes?.status ?? `réseau : ${erreurCashback}`})`
          + (cashback > 0 ? " — à créditer à la main." : " — palier de cashback à corriger à la main."));
      // Notification prestataire
      if (m.prestataire_id) {
        await notifier({ user_id:m.prestataire_id, type:"mission", title:"Prestation validée ✅", body:`Votre prestation "${m.metier||m.sector}" du ${m.date} a été validée. Votre paiement de ${euros(partPrestataire)} est programmé à la fermeture du délai de 48 h dont le client dispose pour signaler un problème.`}, SUPABASE_URL, headers).catch(e => console.error("[bo-action/force_complete_mission] échec ignoré :", e?.message));
      }
      // Notification client
      await notifier({ user_id:m.client_id, type:"mission", title:"Prestation validée ✅", body:`Votre prestation "${m.metier||m.sector}" du ${m.date} a été validée.${cashback>0 && cashbackCredite?` Cashback +${euros(cashback)}`:""}`}, SUPABASE_URL, headers).catch(e => console.error("[bo-action/force_complete_mission] échec ignoré :", e?.message));
      // Le quota mensuel du prestataire, par la même fonction que la validation
      // par le client et la validation automatique. Ce chemin en tenait sa propre
      // version : une seule journée quelle que soit la durée, et le quota gratuit
      // jamais marqué épuisé à la limite (relecture du 15/10/2026, `e2e/96`).
      if (m.prestataire_id) await compterAuQuota(m.prestataire_id, joursAuQuota({ jours_absents: await lireJoursAbsents(m.id, SUPABASE_URL, headers, "bo/force_complete") }, jours), SUPABASE_URL, headers, "bo/force_complete", m);
      await fetch(`${SUPABASE_URL}/rest/v1/bo_logs`, { method:"POST", headers:{...headers,"Prefer":"return=minimal"}, body: JSON.stringify({ action:"force_complete_mission", target_id:mission_id }) }).catch(e => console.error("[bo-action/force_complete_mission] échec ignoré :", e?.message));
      return res.status(200).json({ success:true, montantTotal: totalClient, partPrestataire, cashback: cashbackCredite ? cashback : 0, cashbackNonCredite: !cashbackCredite });
    }

    if (action === "manual_refund") {
      let rb = null;
      const { mission_id, reason } = body;
      if (!mission_id) return res.status(400).json({ error: "mission_id requis" });
      if (!isUuidId(mission_id)) return res.status(400).json({ error: "mission_id invalide" });
      const mr = await fetch(`${SUPABASE_URL}/rest/v1/missions?id=eq.${mission_id}&select=id,status,client_id,stripe_payment_intent,payout_status,stripe_transfer_id`, { headers });
      const rows = await mr.json();
      const m = Array.isArray(rows) && rows[0];
      if (!m) return res.status(404).json({ error: "Prestation introuvable" });
      if (m.stripe_payment_intent) {
        // Virement déjà versé repris d'abord, anti-double clic, message en
        // français (api/_remboursement_bo.js).
        rb = await rembourserDepuisLeBO(m, "bo/manual_refund");
        if (!rb.ok) return res.status(rb.code).json({ error: rb.message });
        if (rb.virementRepris) m.payout_status = "held"; // repris : à annuler ci-dessous
        // Stripe ne rend que ce que la carte a payé : la part réglée en
        // cashback est rendue ici, si la prestation n'avait pas démarré
        // (règle tenue par restituerCashback).
        await restituerCashback(m, SUPABASE_URL, headers, "bo/manual_refund");
      }
      // Le remboursement est parti : une clôture refusée en silence laisserait la
      // prestation ouverte — et versable au prestataire — alors que le client est remboursé.
      // `payout_status: annule` : plus aucun versement ne doit partir sur une
      // prestation remboursée, quel que soit son statut plus tard.
      if (!await ecrireVerifie(`${SUPABASE_URL}/rest/v1/missions?id=eq.${mission_id}`, { status:"closed", ...(versementAAnnuler(m) ? { payout_status:"annule" } : {}) }, headers, "bo-action/manual_refund")) {
        return res.status(500).json({ error: "Remboursement effectué, mais la prestation n'a pas pu être clôturée. Clôturez-la avant tout versement." });
      }
      // Facture déjà émise : l'avoir l'annule (revue du 23/12/2026).
      await avoirApresRemboursement(mission_id, { supabaseUrl: SUPABASE_URL, headers, contexte: "bo/manual_refund/avoir",
        motif: "Remboursement de la prestation par la plateforme" });
      // Le cashback que la prestation avait rapporté est repris (CGPS 5B.1).
      if (m.stripe_payment_intent) await reprendreCashbackGagne(mission_id, { supabaseUrl: SUPABASE_URL, headers, contexte: "bo/manual_refund/cashback" });
      if (m.client_id) {
        await notifier({ user_id:m.client_id, type:"system", title:"Remboursement initié 💰", body: reason || "Un remboursement a été initié par ALANE. Vous serez crédité sous 5 à 10 jours ouvrés."}, SUPABASE_URL, headers).catch(e => console.error("[bo-action/manual_refund] échec ignoré :", e?.message));
      }
      await fetch(`${SUPABASE_URL}/rest/v1/bo_logs`, { method:"POST", headers:{...headers,"Prefer":"return=minimal"}, body: JSON.stringify({ action:"manual_refund", target_id:mission_id, details:{ reason } }) }).catch(e => console.error("[bo-action/manual_refund] échec ignoré :", e?.message));
      // Heures supplémentaires non remboursées : l'administrateur doit le savoir.
      const avertissement = rb?.heuresSupp?.echecs
        ? "Attention : un paiement de prestation supplémentaire n'a pas pu être remboursé. Voir le tableau de bord Stripe."
        : undefined;
      return res.status(200).json({ success: true, ...(avertissement ? { avertissement } : {}) });
    }

    if (action === "cancel_mission") {
      const { mission_id, refund, reason } = body;
      if (!mission_id) return res.status(400).json({ error: "mission_id requis" });
      if (!isUuidId(mission_id)) return res.status(400).json({ error: "mission_id invalide" });
      const mr = await fetch(`${SUPABASE_URL}/rest/v1/missions?id=eq.${mission_id}&select=id,status,client_id,prestataire_id,stripe_payment_intent,payout_status,stripe_transfer_id`, { headers });
      const rows = await mr.json();
      const m = Array.isArray(rows) && rows[0];
      if (!m) return res.status(404).json({ error: "Prestation introuvable" });
      if (refund && m.stripe_payment_intent) {
        const rb = await rembourserDepuisLeBO(m, "bo/cancel_mission");
        if (!rb.ok) return res.status(rb.code).json({ error: rb.message });
        if (rb.virementRepris) m.payout_status = "held"; // repris : à annuler ci-dessous
        // La part réglée en cashback, que Stripe ne rend pas (voir manual_refund).
        await restituerCashback(m, SUPABASE_URL, headers, "bo/cancel_mission");
      }
      if (!await ecrireVerifie(`${SUPABASE_URL}/rest/v1/missions?id=eq.${mission_id}`, { status:"cancelled", ...(versementAAnnuler(m) ? { payout_status:"annule" } : {}) }, headers, "bo-action/cancel_mission")) {
        return res.status(500).json({ error: refund && m.stripe_payment_intent
          ? "Remboursement effectué, mais la prestation n'a pas pu être annulée. Annulez-la avant tout versement."
          : "La prestation n'a pas pu être annulée. Réessayez." });
      }
      await avoirApresRemboursement(mission_id, { supabaseUrl: SUPABASE_URL, headers, contexte: "bo/cancel_mission/avoir",
        motif: "Annulation de la prestation par la plateforme" });
      if (refund && m.stripe_payment_intent) await reprendreCashbackGagne(mission_id, { supabaseUrl: SUPABASE_URL, headers, contexte: "bo/cancel_mission/cashback" });
      const notifs = [];
      // Le motif s'AJOUTE au message (décision D6, 14/10/2026) : il le
      // remplaçait, et le client perdait « remboursement sous 5 à 10 jours ».
      const motif = String(reason || "").trim().slice(0, 300);
      const suffixe = motif ? ` Motif : ${motif}` : "";
      if (m.client_id) notifs.push({ user_id:m.client_id, type:"system", title:"Prestation annulée", body:(refund&&m.stripe_payment_intent?"Votre prestation a été annulée par ALANE. Vous êtes intégralement remboursé, sous 5 à 10 jours ouvrés selon votre banque.":"Votre prestation a été annulée par ALANE.") + suffixe, read:false });
      if (m.prestataire_id) notifs.push({ user_id:m.prestataire_id, type:"system", title:"Prestation annulée", body:"Une prestation vous a été retirée par ALANE." + suffixe, read:false });
      // Insertion groupée conservée — deux lignes, un seul aller-retour — mais
      // les téléphones sont prévenus : une prestation annulée par ALANE est
      // exactement ce qu'on ne découvre pas en ouvrant l'application par hasard.
      if (notifs.length) {
        await fetch(`${SUPABASE_URL}/rest/v1/notifications`, { method:"POST", headers:{...headers,"Prefer":"return=minimal"}, body: JSON.stringify(notifs) }).catch(e => console.error("[bo-action/cancel_mission] échec ignoré :", e?.message));
        await Promise.all(notifs.map(n =>
          sendPushToUser(n.user_id, { title: n.title, body: n.body, url: "/" }, SUPABASE_URL, headers).catch(e => console.error("[bo-action/cancel_mission] échec ignoré :", e?.message))
        ));
      }
      await fetch(`${SUPABASE_URL}/rest/v1/bo_logs`, { method:"POST", headers:{...headers,"Prefer":"return=minimal"}, body: JSON.stringify({ action:"cancel_mission", target_id:mission_id, details:{ reason, refund } }) }).catch(e => console.error("[bo-action/cancel_mission] échec ignoré :", e?.message));
      return res.status(200).json({ success: true });
    }

    if (action === "reassign_mission") {
      const { mission_id, new_presta_email, reason } = body;
      if (!mission_id || !new_presta_email) return res.status(400).json({ error: "mission_id + new_presta_email requis" });
      if (!isUuidId(mission_id)) return res.status(400).json({ error: "mission_id invalide" });
      const mr = await fetch(`${SUPABASE_URL}/rest/v1/missions?id=eq.${mission_id}&select=id,prestataire_id,client_id,status`, { headers });
      const rows = await mr.json();
      const m = Array.isArray(rows) && rows[0];
      if (!m) return res.status(404).json({ error: "Prestation introuvable" });
      // Une prestation annulée, close ou terminée ne se réaffecte pas : elle
      // passait « assigned » quel que soit son statut, et le prestataire affecté
      // était payé à la clôture — sur un paiement parfois déjà remboursé au
      // client (relecture du 30/09/2026).
      if (!["open", "pending_acceptance", "assigned", "needs_replacement"].includes(m.status)) {
        return res.status(409).json({ error: `Prestation « ${m.status} » : elle ne peut plus être réaffectée. Le client peut en réserver une nouvelle.` });
      }
      // Trouver le nouveau prestataire par son e-mail — par `utilisateurParEmail`
      // (CLAUDE.md §4) : la lecture d'une seule page de 10 000 comptes, comparée à
      // la casse près, manquait « Jean@… » saisi « jean@… » et tout compte au-delà
      // de la première page (relecture du 04/10/2026).
      let newUser;
      try {
        newUser = await utilisateurParEmail(new_presta_email, SUPABASE_URL, SERVICE_ROLE_KEY);
      } catch (e) {
        console.error("[bo-action/reassign_mission] comptes illisibles :", e.message);
        return res.status(502).json({ error: "Les comptes n'ont pas pu être lus. Rien n'a été réaffecté, réessayez." });
      }
      if (!newUser) return res.status(404).json({ error: "Prestataire introuvable avec cet email" });
      // Et ce compte doit être un prestataire en état d'intervenir : n'importe quel
      // compte — client, prestataire refusé ou non activé — pouvait recevoir la
      // prestation, puis être payé à la clôture.
      const pfRes = await fetch(`${SUPABASE_URL}/rest/v1/profiles?id=eq.${newUser.id}&select=role,status,missions_enabled`, { headers });
      const pf = (await pfRes.json().catch(() => null))?.[0];
      if (!pfRes.ok || !pf) return res.status(502).json({ error: "Le profil de ce compte n'a pas pu être lu. Rien n'a été réaffecté." });
      if (pf.role !== "prestataire") return res.status(409).json({ error: "Ce compte n'est pas un compte prestataire." });
      if (pf.status !== "approved" || pf.missions_enabled !== true) {
        return res.status(409).json({ error: "Ce prestataire n'a pas (ou plus) accès aux prestations : validez son dossier et ouvrez son accès avant de lui confier une prestation." });
      }
      const old_presta = m.prestataire_id;
      if (!await ecrireVerifie(`${SUPABASE_URL}/rest/v1/missions?id=eq.${mission_id}`, { prestataire_id:newUser.id, status:"assigned", validation_prestataire:false, validation_client:false }, headers, "bo-action/reassign_mission")) {
        return res.status(500).json({ error: "La réaffectation n'a pas pu être enregistrée. Personne n'a été prévenu." });
      }
      if (old_presta && old_presta !== newUser.id) await notifier({ user_id:old_presta, type:"system", title:"Prestation réassignée", body:reason||"Une prestation vous a été retirée et réassignée à un autre prestataire."}, SUPABASE_URL, headers).catch(e => console.error("[bo-action/reassign_mission] échec ignoré :", e?.message));
      await notifier({ user_id:newUser.id, type:"mission", title:"Nouvelle prestation assignée ✅", body:reason||"Une prestation vous a été assignée directement par ALANE."}, SUPABASE_URL, headers).catch(e => console.error("[bo-action/reassign_mission] échec ignoré :", e?.message));
      await fetch(`${SUPABASE_URL}/rest/v1/bo_logs`, { method:"POST", headers:{...headers,"Prefer":"return=minimal"}, body: JSON.stringify({ action:"reassign_mission", target_id:mission_id, details:{ old_presta, new_presta:newUser.id, reason } }) }).catch(e => console.error("[bo-action/reassign_mission] échec ignoré :", e?.message));
      return res.status(200).json({ success: true, new_presta_name:`${newUser.user_metadata?.prenom||""} ${newUser.user_metadata?.nom||""}`.trim()||new_presta_email });
    }

    if (action === "update_mission") {
      const { mission_id, date, hours, tarif_horaire, ville, metier, avant } = body;
      if (!mission_id) return res.status(400).json({ error: "mission_id requis" });
      if (!isUuidId(mission_id)) return res.status(400).json({ error: "mission_id invalide" });
      const saisie = { date, hours, tarif_horaire, ville, metier };
      if (!Object.values(saisie).some(v => v !== undefined && v !== "")) return res.status(400).json({ error: "Aucun champ à modifier" });
      if (date !== undefined && date !== "") {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date)) || !Number.isFinite(Date.parse(`${date}T00:00:00Z`))) {
          return res.status(400).json({ error: "Date invalide (attendu : AAAA-MM-JJ)" });
        }
      }
      // « 18,50 » ou « abc » donnaient NaN, que JSON écrit `null` : le tarif
      // était effacé avec une réponse 200 (relecture du 13/10/2026).
      const erreurNombre = valeursNumeriquesInvalides({ hours, tarif_horaire });
      if (erreurNombre) return res.status(400).json({ error: erreurNombre });
      // Le formulaire renvoie tous ses champs, lus à l'ouverture de la liste :
      // on compare à la base pour n'écrire que ce qui change vraiment. Une
      // heure supplémentaire payée entre-temps était sinon effacée par un
      // simple changement de ville (relecture du 12/10/2026, api/_modification.js).
      const lr = await fetch(`${SUPABASE_URL}/rest/v1/missions?id=eq.${mission_id}&select=date,date_debut,date_fin,hours,tarif_horaire,ville,metier,heures_ajoutees_detail,extra_hours_status,extra_hours_appliquees,status,stripe_payment_intent,prestataire_id,client_id,heure_debut,titre,started_at`, { headers });
      if (!lr.ok) {
        console.error("[bo update_mission] prestation illisible :", lr.status, await lr.text().catch(e => e.message));
        return res.status(502).json({ error: "Prestation illisible" });
      }
      let lignes;
      try { lignes = await lr.json(); } catch (e) {
        console.error("[bo update_mission] réponse illisible :", e.message);
        return res.status(502).json({ error: "Prestation illisible" });
      }
      if (!Array.isArray(lignes) || !lignes[0]) return res.status(404).json({ error: "Prestation introuvable" });
      const actuelle = lignes[0];
      // Une prestation sur plusieurs jours porte aussi sa période : une date
      // changée la décale d'autant, sa durée conservée (relectures des 09 et 11/10).
      const updates = champsModifies(actuelle, saisie);
      if (!Object.keys(updates).length) return res.status(200).json({ success: true, misAJour: {} });
      // L'écran envoie les valeurs qu'il affichait : si la base a changé
      // depuis (autre administrateur, heures payées), on refuse plutôt que
      // d'écraser une modification que l'administrateur n'a pas vue.
      if (champsPerimes(actuelle, avant, updates).length) {
        return res.status(409).json({ error: "La prestation a changé depuis l'ouverture de la liste (heures ajoutées ou autre modification) : rechargez la liste et recommencez." });
      }
      // Des heures ajoutées sont rattachées à LEURS journées et à leur prix
      // (détail, paiement, remboursement étiqueté par jour) : déplacer la
      // prestation ou changer ses heures ou son tarif désaccorderait la clôture
      // et la facture de ce que le client a payé. Décision prudente de la
      // relecture du 10/10/2026, étendue aux heures et au tarif le 12/10.
      if (touchePrixOuJours(updates) && porteHeuresAjoutees(actuelle)) {
        return res.status(409).json({ error: "Cette prestation a des heures ajoutées (ou une demande en cours) : sa date, ses heures et son tarif ne peuvent pas être modifiés ici. Annulez-la et créez-en une nouvelle." });
      }
      // Prestation déjà PAYÉE : ses heures et son tarif fixent ce que le client a
      // réglé et ce que le prestataire touchera. Les changer ici désaccordait les
      // deux — 4 h payées, 6 h versées, ou l'inverse sans remboursement (revue du
      // 24/12/2026). Une différence se règle par un remboursement ou une
      // prestation supplémentaire, pas par une réécriture.
      const payee = Boolean(actuelle.stripe_payment_intent) && !["cancelled", "refused", "closed"].includes(actuelle.status);
      if (payee && ("hours" in updates || "tarif_horaire" in updates)) {
        return res.status(409).json({ error: "Cette prestation est déjà payée : ses heures et son tarif ne se modifient pas ici, le prix réglé par le client ne suivrait pas. Remboursez la différence, ou annulez et recréez la prestation." });
      }
      if ("date" in updates && actuelle.started_at) {
        return res.status(409).json({ error: "La prestation a commencé : sa date ne se modifie plus." });
      }
      // Nouvelle date : le prestataire est-il libre ? Même règle que les
      // réservations (api/_creneaux.js).
      if ("date" in updates && actuelle.prestataire_id && ["assigned", "pending_acceptance"].includes(actuelle.status)) {
        const nouvelle = { ...actuelle, ...updates };
        const jours = joursCouverts(nouvelle);
        if (jours.length) {
          const avantJ = new Date(`${jours[0]}T12:00:00Z`); avantJ.setUTCDate(avantJ.getUTCDate() - 1);
          const apresJ = new Date(`${jours[jours.length - 1]}T12:00:00Z`); apresJ.setUTCDate(apresJ.getUTCDate() + 1);
          const cr = await fetch(`${SUPABASE_URL}/rest/v1/missions?prestataire_id=eq.${actuelle.prestataire_id}&status=in.(assigned,pending_acceptance)&id=neq.${mission_id}`
            + `&${filtrePeriode(avantJ.toISOString().slice(0, 10), apresJ.toISOString().slice(0, 10))}`
            + "&select=id,date,date_debut,date_fin,heure_debut,hours,metier,heures_ajoutees_detail,heures_ajoutees_dernier_jour", { headers });
          const autres = await cr.json().catch(() => null);
          if (!cr.ok || !Array.isArray(autres)) {
            console.error(`[bo update_mission] créneau du prestataire illisible (${cr.status}) — modification refusée.`);
            return res.status(502).json({ error: "Le planning du prestataire n'a pas pu être vérifié : réessayez." });
          }
          if (conflitDeCreneau(nouvelle, autres)) {
            return res.status(409).json({ error: "Le prestataire a déjà une prestation sur ce créneau : choisissez une autre date." });
          }
        }
      }
      // L'écriture n'a lieu que si la base vaut encore ce qui a été lu.
      const r = await fetch(`${SUPABASE_URL}/rest/v1/missions?id=eq.${mission_id}${gardeEcriture(actuelle, updates)}&select=id`, { method:"PATCH", headers:{...headers,"Prefer":"return=representation"}, body: JSON.stringify(updates) });
      if (!r.ok) {
        console.error("[bo update_mission] écriture refusée :", r.status, await r.text().catch(e => e.message));
        return res.status(500).json({ error: "Erreur mise à jour" });
      }
      let ecrites;
      try { ecrites = await r.json(); } catch (e) {
        console.error("[bo update_mission] résultat de l'écriture illisible :", e.message);
        return res.status(502).json({ error: "Le résultat de l'enregistrement est illisible : rechargez la liste pour vérifier la prestation." });
      }
      if (!Array.isArray(ecrites) || ecrites.length === 0) {
        return res.status(409).json({ error: "La prestation a changé pendant la modification (heures ajoutées, autre modification ou suppression) : rechargez la liste et recommencez." });
      }
      await fetch(`${SUPABASE_URL}/rest/v1/bo_logs`, { method:"POST", headers:{...headers,"Prefer":"return=minimal"}, body: JSON.stringify({ action:"update_mission", target_id:mission_id, details:updates }) }).catch(e => console.error("[bo-action/update_mission] échec ignoré :", e?.message));
      // Date ou ville changées : le client et le prestataire le savent. Rien ne
      // les prévenait — le prestataire pouvait se présenter à l'ancienne date
      // (revue du 24/12/2026).
      if (("date" in updates || "ville" in updates) && !["cancelled", "refused", "closed", "completed"].includes(actuelle.status)) {
        const jour = String(updates.date || actuelle.date || "").slice(0, 10);
        const jourFr = jour ? new Date(`${jour}T12:00:00Z`).toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long", timeZone: "Europe/Paris" }) : "";
        const quoi = `« ${actuelle.titre || actuelle.metier || "votre prestation"} » a été modifiée par l'équipe ALANE : elle aura lieu le ${jourFr}`
          + `${actuelle.heure_debut ? ` à ${String(actuelle.heure_debut).slice(0, 5)}` : ""}${(updates.ville || actuelle.ville) ? `, à ${updates.ville || actuelle.ville}` : ""}.`;
        for (const uid of [actuelle.client_id, actuelle.prestataire_id].filter(Boolean)) {
          await notifier({ user_id: uid, type: "mission", ref_id: mission_id, title: "📅 Prestation modifiée", body: `${quoi} En cas de difficulté, écrivez à direction@alane.fr.` },
            SUPABASE_URL, headers).catch(e => console.error(`[bo update_mission] ${uid} non prévenu :`, e?.message));
        }
      }
      // Les champs réellement écrits, période décalée comprise : l'écran les
      // reprend tels quels (il affichait l'ancienne période jusqu'au rechargement).
      return res.status(200).json({ success: true, misAJour: updates });
    }

    if (action === "adjust_cashback") {
      const { profileId, delta, reason } = body;
      if (!profileId || delta == null) return res.status(400).json({ error: "profileId + delta requis" });
      // Le résultat n'était pas lu : du 27/08 au 28/09/2026 la fonction échouait
      // à chaque appel, et le back-office annonçait un ajustement jamais fait.
      const ajust = await fetch(`${SUPABASE_URL}/rest/v1/rpc/increment_cashback`, { method:"POST", headers:{...headers,"Prefer":"return=representation"}, body: JSON.stringify({ p_user_id:profileId, p_delta:Number(delta), p_missions:0 }) }).catch(e => { console.error("[bo-action/adjust_cashback] appel impossible :", e?.message); return null; });
      if (!ajust?.ok) {
        const txt = ajust ? await ajust.text().catch(() => "") : "";
        console.error(`[bo-action/adjust_cashback] ajustement refusé (${ajust?.status}) :`, txt.slice(0, 200));
        return res.status(502).json({ error: "Le cashback n'a pas pu être ajusté. Rien n'a été modifié." });
      }
      // Le solde après ajustement, que l'écran affiche (increment_cashback le rend).
      const lignesSolde = await ajust.json().catch(() => null);
      const solde = Array.isArray(lignesSolde) && lignesSolde[0] ? Number(lignesSolde[0].cashback_balance) : null;
      await notifier({ user_id:profileId, type:"cashback", title: Number(delta) >= 0 ? `Cashback crédité +${euros(Math.abs(Number(delta)))}` : `Cashback ajusté ${euros(Number(delta))}`, body: reason || "Ajustement par l'administration ALANE."}, SUPABASE_URL, headers).catch(e => console.error("[bo-action/adjust_cashback] échec ignoré :", e?.message));
      await fetch(`${SUPABASE_URL}/rest/v1/bo_logs`, { method:"POST", headers:{...headers,"Prefer":"return=minimal"}, body: JSON.stringify({ action:"adjust_cashback", target_id:profileId, details:{ delta, reason } }) }).catch(e => console.error("[bo-action/adjust_cashback] échec ignoré :", e?.message));
      return res.status(200).json({ ok: true, solde: Number.isFinite(solde) ? solde : null });
    }

    if (action === "broadcast_notification") {
      const { title, body: notifBody, target } = body;
      if (!title || !notifBody) return res.status(400).json({ error: "title + body requis" });
      const roleFilter = target === "clients" ? "&role=eq.client" : target === "prestataires" ? "&role=eq.prestataire" : "";
      // Lecture complète : au-delà de 1 000 comptes, les suivants ne recevaient rien.
      let profs;
      try {
        profs = await lireTout(`${SUPABASE_URL}/rest/v1/profiles?select=id${roleFilter}&status=eq.approved`, headers);
      } catch (e) {
        console.error("[broadcast_notification] destinataires illisibles :", e.message);
        return res.status(502).json({ error: "Destinataires illisibles" });
      }
      if (profs.length === 0) return res.status(200).json({ ok:true, sent:0 });
      const notifs = profs.map(p => ({ user_id:p.id, type:"system", title, body:notifBody, read:false }));
      for (let i = 0; i < notifs.length; i += 100) {
        await fetch(`${SUPABASE_URL}/rest/v1/notifications`, { method:"POST", headers:{...headers,"Prefer":"return=minimal"}, body: JSON.stringify(notifs.slice(i, i+100)) }).catch(e => console.error("[bo-action/broadcast_notification] échec ignoré :", e?.message));
      }
      // Communication globale : la notification part aussi sur les téléphones.
      //
      // C'est un envoi de MASSE — une push à tous les comptes approuvés. Il est
      // fait par paquets, après l'écriture en base, et son volume est journalisé
      // : une annonce mal calibrée doit se retrouver dans les traces, pas se
      // découvrir dans les désabonnements.
      for (let i = 0; i < notifs.length; i += 100) {
        await Promise.all(notifs.slice(i, i + 100).map(n =>
          sendPushToUser(n.user_id, { title: n.title, body: n.body, url: "/" }, SUPABASE_URL, headers).catch(e => console.error("[bo-action/broadcast_notification] échec ignoré :", e?.message))
        ));
      }
      console.log(`[broadcast] ${notifs.length} notifications et autant de push envoyées (cible : ${target || "tous"}).`);
      await fetch(`${SUPABASE_URL}/rest/v1/bo_logs`, { method:"POST", headers:{...headers,"Prefer":"return=minimal"}, body: JSON.stringify({ action:"broadcast_notification", details:{ title, target, count:notifs.length } }) }).catch(e => console.error("[bo-action/broadcast_notification] échec ignoré :", e?.message));
      return res.status(200).json({ ok:true, sent:notifs.length });
    }

    // Détection des schémas de mise à disposition (CGPS art. 10B).
    //
    // Ce qui est interdit n'est pas d'intervenir chez un tiers — c'est licite — mais
    // de fournir une personne nommément désignée, à l'heure, à un tiers qui la dirige.
    // Aucun de ces indices ne prouve quoi que ce soit isolément : ils servent à savoir
    // à qui demander des explications, conformément à l'escalade prévue au 10B.4.
    //
    // Trois signaux, tirés des données déjà présentes :
    //   • le lieu d'intervention diffère de la ville déclarée par le client ;
    //   • les prestations se répètent au même endroit, hors de chez lui ;
    //   • elles sont ponctuelles et visent des prestataires nommément choisis.
    // Traitement d'un signal de conformité, consigné dans bo_logs.
    //
    // Une détection qui tourne sans que personne n'agisse est pire que pas de
    // détection du tout : elle établit que la plateforme savait. La trace de ce qui a
    // été fait — et quand — est ce qui distingue une plateforme diligente d'une
    // plateforme complice.
    if (action === "traiter_signal") {
      const { clientId, decision, note } = req.body || {};
      if (!isUuidId(clientId)) return res.status(400).json({ error: "clientId invalide" });
      const DECISIONS = ["explications_demandees", "justificatifs_recus", "conforme", "suspendu", "sans_suite"];
      if (!DECISIONS.includes(decision)) return res.status(400).json({ error: "Décision inconnue" });
      const commentaire = String(note || "").trim().replace(/\s+/g, " ").slice(0, 500) || null;
      if (decision === "sans_suite" && !commentaire) {
        return res.status(400).json({ error: "Classer sans suite demande un motif écrit." });
      }

      const insRes = await fetch(`${SUPABASE_URL}/rest/v1/bo_logs`, {
        method: "POST",
        headers: { ...headers, "Prefer": "return=representation" },
        body: JSON.stringify({
          action: `conformite_${decision}`,
          target_id: clientId,
          reason: commentaire,
        }),
      });
      const rows = await insRes.json().catch(() => null);
      if (!insRes.ok || !Array.isArray(rows) || rows.length === 0) {
        console.error(`[traiter_signal] enregistrement refusé pour ${clientId} : ${insRes.status} ${JSON.stringify(rows || {})}`);
        return res.status(500).json({ error: "La décision n'a pas pu être consignée. Réessayez." });
      }
      return res.status(200).json({ ok: true });
    }

    // Historique des décisions de conformité prises sur un client.
    if (action === "historique_conformite") {
      const { clientId } = req.body || {};
      if (!isUuidId(clientId)) return res.status(400).json({ error: "clientId invalide" });
      const r = await fetch(
        `${SUPABASE_URL}/rest/v1/bo_logs?target_id=eq.${clientId}&action=like.conformite_*&select=action,reason,created_at&order=created_at.desc&limit=20`,
        { headers }
      );
      const l = await r.json().catch(() => []);
      return res.status(200).json(Array.isArray(l) ? l : []);
    }

    // ── Vigilance sur la dépendance économique (CGPS art. 10D) ────────
    //
    // Un conseil juridique a relevé que le risque résiduel ne tient plus à la
    // rédaction des CGPS mais aux comportements réels, et que le cas le plus
    // exposé est celui d'un auto-entrepreneur travaillant cinq jours par semaine
    // pendant des mois pour un seul client.
    //
    // L'article 10D réserve à ALANE le droit de demander des justificatifs dans
    // cette situation. Cette action la détecte : une clause de vigilance qu'on
    // n'exerce jamais ne vaut rien devant un contrôle.
    if (action === "signaux_dependance") {
      const seuilsDemandes = payload?.seuils && typeof payload.seuils === "object" ? payload.seuils : null;

      // Seuils réglables sans redéploiement. Un réglage absent n'est pas une
      // erreur : les valeurs par défaut du module s'appliquent.
      let seuils = { ...SEUILS_PAR_DEFAUT };
      try {
        const sr = await fetch(`${SUPABASE_URL}/rest/v1/platform_settings?key=eq.seuils_dependance&select=value`, { headers });
        const sd = await sr.json().catch(() => []);
        if (Array.isArray(sd) && sd[0]?.value) seuils = { ...seuils, ...sd[0].value };
      } catch (e) {
        console.error("[conformite] seuils_dependance illisible, valeurs par défaut :", e.message);
      }
      if (seuilsDemandes) seuils = { ...seuils, ...seuilsDemandes };

      // Seules les prestations réellement exécutées comptent : une réservation
      // annulée ne crée ni dépendance ni intégration.
      const depuis = new Date(Date.now() - (Number(seuils.fenetre_jours) || 180) * 86400000)
        .toISOString().slice(0, 10);
      // Lecture complète : `limit=20000` ne rendait que 1 000 prestations
      // (PostgREST), et l'analyse en ignorait le reste sans le dire (08/10/2026).
      // Illisible : une erreur, jamais « aucun signal ».
      let brutes;
      try {
        brutes = await lireTout(
          `${SUPABASE_URL}/rest/v1/missions`
          + `?status=in.(completed,closed)`
          + `&date=gte.${depuis}`
          + `&select=id,client_id,prestataire_id,date,hours,actual_hours,tarif_horaire`,
          headers
        );
      } catch (e) {
        console.error("[conformite] prestations illisibles :", e.message);
        return res.status(502).json({ error: "Prestations illisibles" });
      }

      // Le montant retenu est la rémunération du prestataire, pas ce que le
      // client a payé : c'est son chiffre d'affaires qui mesure sa dépendance.
      const prestations = brutes.map(m => ({
        client_id: m.client_id,
        prestataire_id: m.prestataire_id,
        date: m.date,
        montant: Number(m.actual_hours ?? m.hours ?? 0) * Number(m.tarif_horaire || 0),
      }));

      const signaux = couplesADependance(prestations, seuils);
      if (!signaux.length) return res.status(200).json({ signaux: [], seuils, examines: prestations.length });

      // Noms des personnes concernées, pour que l'écran soit lisible.
      const ids = [...new Set(signaux.flatMap(s => [s.prestataire_id, s.client_id]))];
      const noms = {};
      try {
        const pr = await fetch(`${SUPABASE_URL}/rest/v1/profiles?id=in.(${ids.join(",")})&select=id,prenom,nom,societe_nom`, { headers });
        for (const p of (await pr.json().catch(() => []))) {
          noms[p.id] = p.societe_nom || [p.prenom, p.nom].filter(Boolean).join(" ") || p.id;
        }
      } catch (e) {
        console.error("[conformite] noms illisibles :", e.message);
      }

      return res.status(200).json({
        seuils,
        examines: prestations.length,
        signaux: signaux.map(s => ({
          ...s,
          prestataire: noms[s.prestataire_id] || s.prestataire_id,
          client: noms[s.client_id] || s.client_id,
        })),
      });
    }

    if (action === "signaux_mise_a_disposition") {
      // Toutes les prestations (api/_lignes.js), et plus les 1 000 dernières :
      // un schéma de mise à disposition s'étale justement dans le temps.
      // Illisible : une erreur, jamais « aucun signal » (08/10/2026).
      let toutes;
      try {
        toutes = await lireTout(`${SUPABASE_URL}/rest/v1/missions?select=id,client_id,prestataire_id,ville,adresse,date,hours,status,tiers_declaration&order=created_at.desc,id.desc`, headers);
      } catch (e) {
        console.error("[signaux_mise_a_disposition] prestations illisibles :", e.message);
        return res.status(502).json({ error: "Prestations illisibles" });
      }
      if (toutes.length === 0) return res.status(200).json([]);

      const clientIds = [...new Set(toutes.map(m => m.client_id).filter(Boolean))];
      if (!clientIds.length) return res.status(200).json([]);

      // Par lots de 100 : un `in.(…)` de mille identifiants dépassait la
      // longueur d'adresse admise, et la lecture échouait sans le dire.
      const profils = [];
      for (let i = 0; i < clientIds.length; i += 100) {
        const prs = await fetch(
          `${SUPABASE_URL}/rest/v1/profiles?id=in.(${clientIds.slice(i, i + 100).join(",")})&role=eq.client&select=id,prenom,nom,ville`,
          { headers }
        );
        const lot = await prs.json().catch(() => null);
        if (!prs.ok || !Array.isArray(lot)) {
          console.error("[signaux_mise_a_disposition] clients illisibles :", prs.status);
          return res.status(502).json({ error: "Clients illisibles" });
        }
        profils.push(...lot);
      }
      const parClient = Object.fromEntries(profils.map(p => [p.id, p]));

      // La ville du compte peut n'exister que dans user_metadata pour les comptes anciens.
      let metaVille = {};
      try {
        for (const u of await lireComptesAuth(SUPABASE_URL, headers)) {
          const v = u.user_metadata?.ville;
          if (v) metaVille[u.id] = v;
        }
      } catch (e) {
        console.error("[signaux] villes user_metadata illisibles :", e.message);
      }

      const norm = v => String(v || "").trim().toLowerCase().replace(/[\s-]+/g, " ");
      const resultat = [];

      for (const cid of clientIds) {
        const prof = parClient[cid];
        if (!prof) continue;                       // comptes prestataires ignorés
        const villeCompte = norm(prof.ville || metaVille[cid]);
        const siennes = toutes.filter(m => m.client_id === cid);
        if (siennes.length < 3) continue;          // trop peu pour dégager un schéma

        // Une adresse différente de celle du compte ne signifie pas qu'on intervient
        // chez un tiers : une entreprise multi-sites commande légitimement ailleurs.
        // Seules comptent les prestations pour lesquelles le client n'a RIEN déclaré.
        // Celles déclarées — « chez un tiers » comme « dans mon entreprise » — sont
        // écartées : la question a été posée et une réponse a été donnée.
        const horsVille = villeCompte
          ? siennes.filter(m => m.ville && norm(m.ville) !== villeCompte && !m.tiers_declaration)
          : [];
        if (!horsVille.length) continue;

        // Concentration : un même lieu revient-il ?
        const parLieu = {};
        for (const m of horsVille) {
          const cle = norm([m.adresse, m.ville].filter(Boolean).join(" "));
          if (!cle) continue;
          parLieu[cle] = (parLieu[cle] || 0) + 1;
        }
        const [lieuTop, occurrences] = Object.entries(parLieu).sort((a, b) => b[1] - a[1])[0] || [null, 0];

        // L'axe de la DURÉE, sur le lieu qui revient le plus.
        //
        // La récurrence dit qu'un endroit revient ; elle ne dit pas si c'est un
        // pic de trois semaines ou une présence de six mois. Or c'est la
        // continuité qui caractérise la mise à disposition durable : revenir
        // chaque mois, plusieurs jours par mois, finit par ressembler à une
        // place dans l'équipe du client.
        const auLieuTop = lieuTop
          ? horsVille.filter(m => norm([m.adresse, m.ville].filter(Boolean).join(" ")) === lieuTop)
          : [];
        const continuite = analyserContinuite(auLieuTop);

        const prestatairesDistincts = new Set(horsVille.map(m => m.prestataire_id).filter(Boolean)).size;
        const dureeMoyenne = horsVille.reduce((s2, m) => s2 + (Number(m.hours) || 0), 0) / horsVille.length;

        // Seuils délibérément bas : l'objet est de déclencher une question, pas une sanction.
        if (occurrences < 3) continue;

        // Une déclaration au titre du 10B change la lecture du signal : le client a
        // qualifié sa mission au lieu de commander une présence. Ce n'est pas un
        // blanc-seing, mais c'est exactement ce que la clause cherche à obtenir.
        // Compté sur l'ensemble des prestations du client, pas sur les seules
        // non déclarées — qui par construction n'en portent aucune.
        const declarees = siennes.filter(m => m.tiers_declaration).length;
        const exemple = (siennes.find(m => m.tiers_declaration?.beneficiaire) || {}).tiers_declaration || null;

        resultat.push({
          declarations: declarees,
          exemple_declaration: exemple,
          client_id: cid,
          client: [prof.prenom, prof.nom].filter(Boolean).join(" ") || cid,
          ville_compte: prof.ville || metaVille[cid] || null,
          lieu_recurrent: lieuTop,
          interventions_hors_ville: horsVille.length,
          occurrences_meme_lieu: occurrences,
          // Durée : ces valeurs ne sont PAS des seuils légaux, elles déclenchent
          // un examen. Voir l'en-tête de `api/_dependance.js`.
          mois_consecutifs: continuite.moisConsecutifs,
          mois_distincts: continuite.moisDistincts,
          jours_max_par_mois: continuite.joursMaxParMois,
          premiere_intervention: continuite.premiere,
          derniere_intervention: continuite.derniere,
          presence_continue: continuite.continu,
          prestataires_distincts: prestatairesDistincts,
          duree_moyenne_h: Math.round(dureeMoyenne * 10) / 10,
          total_prestations: siennes.length,
        });
      }

      // Une présence continue passe devant : c'est le signal le plus lourd, et
      // celui qu'on veut voir en premier en ouvrant l'onglet.
      resultat.sort((a, b) =>
        (b.presence_continue ? 1 : 0) - (a.presence_continue ? 1 : 0)
        || b.mois_consecutifs - a.mois_consecutifs
        || b.occurrences_meme_lieu - a.occurrences_meme_lieu
      );
      return res.status(200).json(resultat);
    }

    // Révéler l'IBAN d'un compte, une fiche à la fois.
    //
    // Contrepartie du masquage dans `list` : la consultation reste possible, mais
    // devient un acte identifié et tracé, au lieu d'un envoi massif silencieux.
    // ── Éprouver la chaîne des notifications push ─────────────────────
    //
    // POURQUOI
    //
    // « Je ne reçois pas les notifications » n'avait aucune réponse : rien ne
    // permettait de distinguer un abonnement absent, une clé VAPID manquante,
    // un refus d'Apple ou un téléphone mal réglé. On corrigeait au hasard.
    //
    // Cette action envoie une notification à un compte donné et rend le
    // résultat de CHAQUE appareil : l'adresse du service, et ce qu'il a
    // répondu. Le diagnostic tient alors en un clic.
    if (action === "test_push") {
      if (!isUuidId(profileId)) return res.status(400).json({ error: "profileId invalide" });

      // `.replace(/\s/g, "")` et non `.trim()` : les variables Vercel de ce
      // projet contiennent des espaces INTERNES, invisibles, collés depuis un
      // iPad (CLAUDE.md §1.4). `trim` ne retire que les bords, et la clé
      // resterait inutilisable tout en paraissant présente.
      const cles = {
        publique: Boolean((process.env.VAPID_PUBLIC_KEY || "").replace(/\s/g, "")),
        privee:   Boolean((process.env.VAPID_PRIVATE_KEY || "").replace(/\s/g, "")),
      };

      const sr = await fetch(
        `${SUPABASE_URL}/rest/v1/push_subscriptions?user_id=eq.${profileId}&select=endpoint,p256dh,auth,created_at`,
        { headers }
      );
      const subs = sr.ok ? await sr.json().catch(() => []) : [];
      if (!Array.isArray(subs) || subs.length === 0) {
        return res.status(200).json({
          cles, appareils: [],
          diagnostic: "Aucun appareil abonné. L'utilisateur doit ouvrir l'application et accepter "
            + "les notifications. Sur iPhone, le site doit d'abord être ajouté à l'écran d'accueil : "
            + "Safari ne délivre aucune notification à un simple onglet.",
        });
      }
      if (!cles.publique || !cles.privee) {
        return res.status(200).json({
          cles, appareils: subs.map(s => ({ service: hoteDe(s.endpoint), depuis: s.created_at, statut: "non tenté" })),
          diagnostic: "Clés VAPID absentes de l'environnement Vercel : aucune notification ne peut partir, "
            + "quel que soit le nombre d'appareils abonnés.",
        });
      }

      const resultats = await Promise.all(subs.map(async (sub) => {
        const statut = await sendWebPush(sub, {
          title: "🔔 Test ALANE",
          body: "Si vous lisez ceci, les notifications fonctionnent.",
          url: "/",
        });
        return {
          service: hoteDe(sub.endpoint),
          depuis: sub.created_at,
          statut,
          lecture: statut === 201 || statut === 200 ? "accepté par le service de notification"
                 : statut === 410 ? "abonnement expiré — l'appareil a désinstallé ou révoqué"
                 : statut === false ? "envoi impossible (abonnement incomplet)"
                 : `refusé (${statut})`,
        };
      }));

      const accepte = resultats.some(r => r.statut === 201 || r.statut === 200);
      await journaliser("test_push", { target_id: profileId, details: { appareils: resultats.length, accepte } });

      return res.status(200).json({
        cles, appareils: resultats,
        diagnostic: accepte
          ? "Envoyé et accepté. Si rien n'apparaît sur le téléphone, le réglage est côté appareil : "
            + "notifications autorisées pour ALANE, mode concentration, et — sur iPhone — site ajouté "
            + "à l'écran d'accueil et ouvert depuis cette icône."
          : "Aucun appareil n'a accepté. Voir le détail par appareil ci-dessous.",
      });
    }

    if (action === "reveal_iban") {
      if (!isUuidId(profileId)) return res.status(400).json({ error: "profileId invalide" });

      const pr = await fetch(`${SUPABASE_URL}/rest/v1/profiles?id=eq.${profileId}&select=rib&limit=1`, { headers });
      const pd = pr.ok ? await pr.json().catch(() => []) : [];
      let rib = Array.isArray(pd) && pd[0]?.rib;

      // Repli sur l'ancien emplacement tant que la migration
      // 2026-07-30_rgpd_iban_hors_du_jeton n'est pas passée partout.
      if (!rib) {
        try {
          const ur = await fetch(`${SUPABASE_URL}/auth/v1/admin/users/${profileId}`, { headers });
          if (ur.ok) rib = (await ur.json())?.user_metadata?.rib || null;
        } catch (e) {
          console.error("[reveal_iban] user_metadata illisible :", e.message);
        }
      }

      await journaliser("reveal_iban", { target_id: profileId, details: { trouve: !!rib } });
      if (!rib) return res.status(404).json({ error: "Aucun IBAN enregistré pour ce compte" });
      return res.status(200).json({ rib: String(rib).replace(/\s/g, "").toUpperCase() });
    }

    if (action === "list_ratings") {
      // La colonne est `reviewee_provider_id`, jamais `reviewee_id`.
      //
      // Le select demandait `reviewee_id`, qui n'existe nulle part ailleurs dans
      // le projet. PostgREST refuse alors TOUTE la requête, pas seulement la
      // colonne fautive : l'onglet affichait « Aucun avis pour l'instant » quel
      // que soit le nombre d'avis déposés, et sans le moindre message.
      //
      // Le nom est trompeur — `reviewee_provider_id` porte le prestataire OU le
      // client selon le sens de l'avis — mais c'est celui de la base.
      const rr = await fetch(`${SUPABASE_URL}/rest/v1/ratings?select=id,rating,comment,created_at,reviewer_id,reviewee_provider_id,mission_id&order=created_at.desc&limit=200`, { headers });
      const ratings = await rr.json();
      if (!rr.ok) {
        console.error("[list_ratings] lecture refusée :", JSON.stringify(ratings).slice(0, 200));
        return res.status(500).json({ error: "Avis illisibles" });
      }
      // Noms des seuls auteurs et destinataires des avis, par lots de 100. La
      // lecture de TOUS les profils s'arrêtait à 1 000 (PostgREST) : au-delà, la
      // personne s'affichait sans nom (08/10/2026).
      const idsAvis = [...new Set((Array.isArray(ratings) ? ratings : []).flatMap(x => [x.reviewer_id, x.reviewee_provider_id]).filter(isUuidId))];
      const profs = [];
      for (let i = 0; i < idsAvis.length; i += 100) {
        const pr = await fetch(`${SUPABASE_URL}/rest/v1/profiles?id=in.(${idsAvis.slice(i, i + 100).join(",")})&select=id,prenom,nom,role`, { headers });
        const lot = await pr.json().catch(() => null);
        if (!pr.ok || !Array.isArray(lot)) {
          console.error("[list_ratings] noms illisibles :", pr.status);
          return res.status(502).json({ error: "Noms illisibles" });
        }
        profs.push(...lot);
      }
      const nameMap = {}, roleMap = {};
      profs.forEach(p => {
        nameMap[p.id] = `${p.prenom||""} ${p.nom||""}`.trim();
        roleMap[p.id] = p.role;
      });

      // Le SENS de l'avis se déduit du rôle du destinataire : un avis reçu par
      // un client vient forcément d'un prestataire, et réciproquement. C'est ce
      // qui permet de séparer les deux listes sans colonne supplémentaire.
      return res.status(200).json((Array.isArray(ratings) ? ratings : []).map(r => ({
        ...r,
        reviewee_id: r.reviewee_provider_id,
        reviewer_name: nameMap[r.reviewer_id] || "Inconnu",
        reviewee_name: nameMap[r.reviewee_provider_id] || "Inconnu",
        reviewee_role: roleMap[r.reviewee_provider_id] || null,
      })));
    }

    if (action === "delete_rating") {
      const { ratingId } = body;
      if (!ratingId) return res.status(400).json({ error: "ratingId requis" });
      if (!isUuidId(ratingId)) return res.status(400).json({ error: "ratingId invalide" });
      await fetch(`${SUPABASE_URL}/rest/v1/ratings?id=eq.${ratingId}`, { method:"DELETE", headers:{...headers,"Prefer":"return=minimal"} });
      await fetch(`${SUPABASE_URL}/rest/v1/bo_logs`, { method:"POST", headers:{...headers,"Prefer":"return=minimal"}, body: JSON.stringify({ action:"delete_rating", target_id:ratingId }) }).catch(e => console.error("[bo-action/delete_rating] échec ignoré :", e?.message));
      return res.status(200).json({ ok:true });
    }

    if (action === "list_missions_export") {
      // Toutes les lignes, pas les 1 000 premières (CLAUDE.md §4, « 1 000 lignes
      // au plus ») ; et le versement réellement programmé au prestataire.
      let missions;
      try {
        missions = await lireTout(
          `${SUPABASE_URL}/rest/v1/missions?select=id,status,sector,metier,date,hours,tarif_horaire,montant_total,payout_amount,payout_status,created_at,stripe_payment_intent&order=created_at.desc,id.desc`,
          headers
        );
      } catch (e) {
        console.error("[list_missions_export] lecture impossible :", e.message);
        return res.status(502).json({ error: "Prestations illisibles — export non produit." });
      }
      await journaliser("list_missions_export", { details: { lignes: Array.isArray(missions) ? missions.length : 0 } });
      return res.status(200).json(Array.isArray(missions) ? missions : []);
    }

    // ── Pilotage de l'activité (api/_pilotage.js, 01/11/2026) ──
    //
    // Les trois chiffres à suivre chaque semaine : demandes servies, délai
    // d'acceptation, retour des clients. Le délai a besoin de
    // `missions.acceptee_at` (migration 2026-11-01_pilotage_acceptee_at.sql) :
    // lu À PART, pour qu'une migration pas encore passée ne fasse pas échouer
    // tout le tableau — PostgREST refuse une requête entière pour une colonne
    // inconnue (CLAUDE.md §4).
    if (action === "pilotage_activite") {
      const jours = Math.min(365, Math.max(7, Number(body.jours) || 30));
      const depuisMs = Date.now() - jours * 86400000;
      // Douze mois lus au plus, jamais toute l'histoire : la lecture se fait par
      // pages de 1 000, à chaque ouverture du tableau de bord, et le compte de
      // test en accumule des milliers par mois — le délai de la fonction aurait
      // fini par être dépassé (relecture du 02/11/2026).
      const depuisLecture = new Date(Date.now() - 365 * 86400000).toISOString();
      let missions;
      try {
        missions = await lireTout(`${SUPABASE_URL}/rest/v1/missions?stripe_payment_intent=not.is.null`
          + `&created_at=gte.${encodeURIComponent(depuisLecture)}`
          + "&select=id,client_id,prestataire_id,status,created_at,stripe_payment_intent,sector,parent_mission_id&order=created_at.asc,id.asc", headers);
      } catch (e) {
        console.error("[pilotage_activite] prestations illisibles :", e.message);
        return res.status(502).json({ error: "Prestations illisibles — tableau non calculé." });
      }
      let delaiDisponible = false;
      try {
        const acceptees = await lireTout(`${SUPABASE_URL}/rest/v1/missions?acceptee_at=not.is.null`
          + `&created_at=gte.${encodeURIComponent(new Date(depuisMs).toISOString())}&select=id,acceptee_at&order=id.asc`, headers);
        const parId = new Map(acceptees.map(a => [a.id, a.acceptee_at]));
        for (const m of missions) if (parId.has(m.id)) m.acceptee_at = parId.get(m.id);
        delaiDisponible = true;
      } catch (e) {
        // Colonne absente tant que la migration n'est pas passée : le délai
        // s'affiche « disponible après la mise à jour de la base ».
        console.error("[pilotage_activite] délai d'acceptation indisponible (migration 2026-11-01 non passée ?) :", e.message);
      }
      return res.status(200).json({ jours, ...chiffresPilotage(missions, { depuisMs, delaiDisponible }) });
    }

    // ── Journal comptable du mois (api/_journal_comptable.js) ──
    //
    // Lu par tranches : un mois du compte de test compte plus de 4 000
    // mouvements (la recette en produit chaque jour), et une page Stripe avec
    // ses paiements dépliés prend deux à trois secondes. Chaque appel lit au
    // plus PAGES pages et rend `suite` ; l'écran rappelle jusqu'à la fin. Un
    // seul appel pour tout le mois dépassait le délai de la fonction.
    if (action === "export_comptable") {
      const bornes = bornesMois(body.mois);
      if (!bornes) return res.status(400).json({ error: "Mois invalide (AAAA-MM attendu)" });
      const apres = body.apres == null ? null : String(body.apres);
      if (apres && !/^txn_[A-Za-z0-9]+$/.test(apres)) return res.status(400).json({ error: "Reprise invalide" });
      const STRIPE_KEY = (process.env.STRIPE_SECRET_KEY || "").replace(/\s/g, "");
      if (!STRIPE_KEY) return res.status(503).json({ error: "Stripe non configuré" });
      const mode = /^(sk|rk)_live_/.test(STRIPE_KEY) ? "live" : "test";
      const stripeAuth = "Basic " + Buffer.from(STRIPE_KEY + ":").toString("base64");

      const PAGES = 6;
      const mouvements = [];
      let curseur = apres;
      let suite = null;
      try {
        for (let page = 0; page < PAGES; page++) {
          const url = "https://api.stripe.com/v1/balance_transactions?limit=100"
            + `&created[gte]=${bornes.gte}&created[lt]=${bornes.lt}&expand[]=data.source.charge`
            + (curseur ? `&starting_after=${encodeURIComponent(curseur)}` : "");
          const r = await fetch(url, { headers: { Authorization: stripeAuth } });
          if (!r.ok) throw new Error(`Stripe ${r.status}`);
          const j = await r.json();
          const lot = Array.isArray(j.data) ? j.data : [];
          mouvements.push(...lot);
          if (!j.has_more || !lot.length) { suite = null; break; }
          curseur = lot[lot.length - 1].id;
          suite = curseur;
        }
      } catch (e) {
        console.error(`[export_comptable] ${body.mois} : relevé Stripe illisible :`, e.message);
        return res.status(502).json({ error: "Relevé Stripe illisible — export non produit." });
      }

      // Les prestations citées, lues par lots (une adresse trop longue est refusée).
      const ids = [...new Set(mouvements.flatMap(t => {
        const s = t.source && typeof t.source === "object" ? t.source : {};
        const c = s.charge && typeof s.charge === "object" ? s.charge : {};
        return [s.metadata?.mission, s.metadata?.mission_id, c.metadata?.mission];
      }).filter(isUuidId))];
      const missions = new Map();
      try {
        for (let i = 0; i < ids.length; i += 100) {
          const lot = await lireTout(`${SUPABASE_URL}/rest/v1/missions?id=in.(${ids.slice(i, i + 100).join(",")})`
            + "&select=id,metier,montant_total,tarif_horaire,hours,date_debut,date_fin,cashback_applique&order=id.asc", headers);
          for (const m of lot) missions.set(m.id, m);
        }
      } catch (e) {
        console.error(`[export_comptable] ${body.mois} : prestations illisibles :`, e.message);
        return res.status(502).json({ error: "Prestations illisibles — export non produit." });
      }

      const lignes = mouvements.map(t => ligneJournal(t, missions));
      if (!apres) await journaliser("export_comptable", { details: { mois: body.mois, mode } });
      return res.status(200).json({ mois: body.mois, mode, lignes, suite });
    }

    if (action === "bo_log_export") {
      const { details } = body;
      await fetch(`${SUPABASE_URL}/rest/v1/bo_logs`, {
        method: "POST",
        headers: { ...headers, "Prefer": "return=minimal" },
        body: JSON.stringify({ action: "export_csv", details: details || null }),
      }).catch(e => console.error("[bo-action/bo_log_export] échec ignoré :", e?.message));
      return res.status(200).json({ ok: true });
    }

    if (action === "reset_visits") {
      await fetch(`${SUPABASE_URL}/rest/v1/visits?id=neq.00000000-0000-0000-0000-000000000000`, {
        method: "DELETE",
        headers: { ...headers, "Prefer": "return=minimal" },
      });
      await journaliser("reset_visits", {});
      return res.status(200).json({ success: true });
    }

    // Relance des prestataires inscrits sans SIRET (validation par vagues,
    // 20/10/2026). Destinataires et texte établis ici, jamais par le navigateur ;
    // aperçu d'abord, puis envoi au nombre annoncé (comme `send_info_mail`).
    // Un compte relancé ne l'est plus pendant 30 jours.
    if (action === "relance_sans_siret") {
      const { mode } = req.body;
      if (!["apercu", "envoi"].includes(mode)) return res.status(400).json({ error: "Mode inconnu" });
      let profils, relances, utilisateurs;
      try {
        [profils, relances, utilisateurs] = await Promise.all([
          lireTout(`${SUPABASE_URL}/rest/v1/profiles?role=eq.prestataire&status=eq.pending&select=id,role,status,prenom,siret`, headers),
          lireTout(`${SUPABASE_URL}/rest/v1/bo_logs?action=eq.relance_sans_siret&select=target_id,created_at`, headers),
          lireUtilisateurs(SUPABASE_URL, headers),
        ]);
      } catch (e) {
        console.error("[relance_sans_siret] destinataires illisibles :", e.message);
        return res.status(502).json({ error: "Destinataires illisibles" });
      }
      const { liste, dejaRelances } = destinatairesRelanceSiret(profils, utilisateurs, relances);
      if (mode === "apercu") return res.status(200).json({ ok: true, destinataires: liste.length, dejaRelances });
      if (Number(req.body.attendus) !== liste.length) {
        return res.status(409).json({ error: `La liste a changé (${liste.length} destinataires au lieu de ${req.body.attendus}) : relancez l'aperçu.` });
      }
      if (liste.length > MAX_DESTINATAIRES) return res.status(413).json({ error: `Plus de ${MAX_DESTINATAIRES} destinataires : envoi à découper.` });
      if (!liste.length) return res.status(200).json({ ok: true, envoyes: 0, echecs: 0 });
      // Par lots de 100, tout ou rien par lot : un compte n'est noté « relancé »
      // que si son lot est parti en entier.
      const lots = [];
      for (let i = 0; i < liste.length; i += 100) lots.push(liste.slice(i, i + 100));
      let envoyes = 0, echecs = 0;
      for (const lot of lots) {
        const r = await envoyerInformation(lot.map(d => d.email), emailRelanceSiret());
        if (r.envoyes !== lot.length) {
          echecs += lot.length - r.envoyes;
          console.error(`[relance_sans_siret] lot de ${lot.length} : ${r.envoyes} accepté(s) — ${r.erreur || "refus"}. Non noté relancé.`);
          continue;
        }
        envoyes += r.envoyes;
        // Une seule écriture par lot : cent écritures à la suite allongeaient
        // l'envoi au point de risquer l'arrêt de la fonction, et un lot parti mais
        // pas noté aurait été renvoyé au clic suivant (relecture du 21/10/2026).
        const note = await ecrireVerifie(`${SUPABASE_URL}/rest/v1/bo_logs`,
          // L'adresse reste au journal du back-office, où on la recherche ; en cas de
          // refus, ecrireVerifie n'en journalise que le nombre (relecture du 23/10/2026).
          lot.map(d => ({ action: "relance_sans_siret", target_id: d.id, target_email: d.email })),
          headers, "relance_sans_siret/journal", { method: "POST" });
        if (!note) console.error(`[relance_sans_siret] ${lot.length} relance(s) envoyée(s) mais non notée(s) — à ne pas renvoyer avant 30 jours.`);
      }
      if (envoyes === 0) return res.status(502).json({ error: "Aucun e-mail accepté", echecs });
      return res.status(200).json({ ok: true, envoyes, echecs });
    }

    if (action === "update_profile") {
      if (!profileId) return res.status(400).json({ error: "profileId requis" });

      const PROFILE_COLS = ["prenom", "nom", "status"];
      const VALID_STATUSES = ["pending", "approved", "rejected"];
      const VALID_PLANS = ["free", "premium", "elite"];
      const META_WHITELIST = ["secteur","metier","niveau","tarif_net","langues","dispon_jours","dispon_jours_creneaux","dispo_immediat","code_postal","ville","telephone","cv","zone_km","statut_pro","experience_ans","competences","plan_abonnement"];
      // plan_abonnement doit être mis à jour dans les deux tables
      const BOTH_COLS = ["plan_abonnement"];
      const profileFields = {};
      const metaFields = {};
      const champsDeplaces = champsModifierProfil(payload);
      if (champsDeplaces.erreur) return res.status(400).json({ error: champsDeplaces.erreur });
      Object.assign(profileFields, champsDeplaces.profil);
      Object.assign(metaFields, champsDeplaces.meta);
      for (const [k, v] of Object.entries(payload)) {
        if (champsDeplaces.consommes.has(k)) continue;
        if (BOTH_COLS.includes(k)) { profileFields[k] = v; metaFields[k] = v; }
        else if (PROFILE_COLS.includes(k)) profileFields[k] = v;
        else if (META_WHITELIST.includes(k)) metaFields[k] = v;
      }
      // Le SIRET d'un prestataire, reçu par e-mail après la relance des inscrits
      // sans SIRET (20/10/2026) : il ne peut plus le saisir lui-même une fois
      // inscrit. Contrôlé (14 chiffres, clé de Luhn), écrit aux deux endroits
      // que lisent l'inscription et la liste du back-office.
      if (payload.siret !== undefined && payload.siret !== null && String(payload.siret).trim() !== "") {
        const siret = String(payload.siret).replace(/\s/g, "");
        if (!validateSiret(siret)) return res.status(400).json({ error: "SIRET invalide : 14 chiffres attendus, et la clé de contrôle ne correspond pas." });
        profileFields.siret = siret;
        metaFields.siret = siret;
      }
      if (profileFields.plan_abonnement !== undefined && !VALID_PLANS.includes(profileFields.plan_abonnement)) {
        return res.status(400).json({ error: "Plan invalide" });
      }
      // Réinitialiser trial_exhausted quand on passe sur un plan payant
      if (profileFields.plan_abonnement && profileFields.plan_abonnement !== "free") {
        profileFields.trial_exhausted = false;
      }
      if (profileFields.status !== undefined && !VALID_STATUSES.includes(profileFields.status)) {
        return res.status(400).json({ error: "Statut invalide" });
      }

      if (Object.keys(profileFields).length > 0) {
        const r = await fetch(`${SUPABASE_URL}/rest/v1/profiles?id=eq.${profileId}`, {
          method: "PATCH",
          headers: { ...headers, "Prefer": "return=minimal" },
          body: JSON.stringify(profileFields),
        });
        if (!r.ok) return res.status(500).json({ error: "Erreur mise à jour profil" });
      }

      if (Object.keys(metaFields).length > 0) {
        const getR = await fetch(`${SUPABASE_URL}/auth/v1/admin/users/${profileId}`, { headers });
        const existingUser = getR.ok ? await getR.json() : {};
        const existingMeta = existingUser.user_metadata || {};
        const r = await fetch(`${SUPABASE_URL}/auth/v1/admin/users/${profileId}`, {
          method: "PUT",
          headers,
          body: JSON.stringify({ user_metadata: { ...existingMeta, ...metaFields } }),
        });
        if (!r.ok) return res.status(500).json({ error: "Erreur mise à jour métadonnées" });
      }

      await fetch(`${SUPABASE_URL}/rest/v1/bo_logs`, {
        method: "POST",
        headers: { ...headers, "Prefer": "return=minimal" },
        body: JSON.stringify({ action: "update_profile", target_id: profileId }),
      }).catch(e => console.error("[bo-action/update_profile] échec ignoré :", e?.message));

      return res.status(200).json({ success: true });
    }

    // Force-écrase plan dans profiles + user_metadata, ignore Stripe
    if (action === "repair_plan") {
      if (!profileId || !body.plan) return res.status(400).json({ error: "profileId + plan requis" });
      const plan = body.plan;
      if (!["free","premium","elite"].includes(plan)) return res.status(400).json({ error: "Plan invalide" });
      const patchRes = await fetch(`${SUPABASE_URL}/rest/v1/profiles?id=eq.${profileId}`, {
        method: "PATCH", headers: { ...headers, "Prefer": "return=minimal" },
        body: JSON.stringify({ plan_abonnement: plan, trial_exhausted: false }),
      });
      if (!patchRes.ok) {
        const patchErr = await patchRes.text().catch(()=>"");
        console.error("[repair_plan] PATCH profiles failed:", patchRes.status, patchErr);
        return res.status(500).json({ error: "Échec mise à jour profiles", detail: patchErr });
      }
      const uRes = await fetch(`${SUPABASE_URL}/auth/v1/admin/users/${profileId}`, { headers });
      if (uRes.ok) {
        const uData = await uRes.json();
        const uPutRes = await fetch(`${SUPABASE_URL}/auth/v1/admin/users/${profileId}`, {
          method: "PUT", headers,
          body: JSON.stringify({ user_metadata: { ...(uData.user_metadata || {}), plan_abonnement: plan } }),
        });
        if (!uPutRes.ok) {
          const uPutErr = await uPutRes.text().catch(()=>"");
          console.error("[repair_plan] PUT user_metadata failed:", uPutRes.status, uPutErr);
        }
      }
      await fetch(`${SUPABASE_URL}/rest/v1/bo_logs`, { method:"POST", headers:{...headers,"Prefer":"return=minimal"}, body: JSON.stringify({ action:"repair_plan", target_id:profileId, details:{ plan } }) }).catch(e => console.error("[bo-action/repair_plan] échec ignoré :", e?.message));
      return res.status(200).json({ success: true, plan });
    }

    if (action === "list_logs") {
      const logsRes = await fetch(
        `${SUPABASE_URL}/rest/v1/bo_logs?order=created_at.desc&limit=200`,
        { headers }
      );
      const logs = await logsRes.json();
      return res.status(200).json(Array.isArray(logs) ? logs : []);
    }

    if (action === "stripe_stats") {
      const STRIPE_KEY = (process.env.STRIPE_SECRET_KEY || "").replace(/\s/g, "");
      if (!STRIPE_KEY) {
        return res.status(200).json({ error: "Stripe non configuré" });
      }
      const stripeAuth = "Basic " + Buffer.from(STRIPE_KEY + ":").toString("base64");
      const thirtyDaysAgo = Math.floor((Date.now() - 30 * 24 * 60 * 60 * 1000) / 1000);

      // Mode du compte, lu sur la clé : en test, le solde et les paiements sont
      // fictifs (carte 4242…) et mêlent recette et production, qui partagent ce
      // compte jusqu'à la bascule (IMMATRICULATION.md §7). L'écran le dit.
      const mode = /^(sk|rk)_live_/.test(STRIPE_KEY) ? "live" : "test";

      // Liste Stripe complète, page par page (100 au plus par page) : la lecture
      // unique s'arrêtait à 100 paiements, sans le dire (relecture du 09/10/2026).
      // 3 pages : la lecture se fait page après page, chacune prend une à trois
      // secondes. 30 pages dépassaient le délai de la fonction (32 s), 10 en
      // prenaient 29 sur le compte de test. 300 opérations couvrent largement
      // les premiers mois d'activité réelle ; au-delà, l'écran le signale, et
      // ces chiffres devront venir de la base (DOCUMENTATION.md).
      const PAGES_MAX = 3;
      const lireListe = async (base) => {
        const lignes = [];
        let apres = null;
        for (let page = 0; page < PAGES_MAX; page++) {
          const r = await fetch(`${base}&limit=100${apres ? `&starting_after=${encodeURIComponent(apres)}` : ""}`, { headers: { "Authorization": stripeAuth } });
          if (!r.ok) throw new Error(`Stripe ${r.status}`);
          const j = await r.json();
          const lot = Array.isArray(j.data) ? j.data : [];
          lignes.push(...lot);
          if (!j.has_more || !lot.length) return { lignes, complet: true };
          apres = lot[lot.length - 1].id;
        }
        return { lignes, complet: false };
      };

      let balanceData, paiements, virements;
      try {
        const lireSolde = async () => {
          const balanceRes = await fetch("https://api.stripe.com/v1/balance", { headers: { "Authorization": stripeAuth } });
          if (!balanceRes.ok) throw new Error(`Stripe ${balanceRes.status}`);
          return balanceRes.json();
        };
        [balanceData, paiements, virements] = await Promise.all([
          lireSolde(),
          lireListe(`https://api.stripe.com/v1/charges?created[gte]=${thirtyDaysAgo}`),
          lireListe(`https://api.stripe.com/v1/transfers?created[gte]=${thirtyDaysAgo}`),
        ]);
      } catch (e) {
        console.error("[bo stripe_stats] lecture Stripe impossible :", e.message);
        return res.status(200).json({ error: "Erreur Stripe API" });
      }

      const available = (balanceData.available || []).reduce((acc, b) => acc + (b.amount || 0), 0) / 100;
      const pending   = (balanceData.pending   || []).reduce((acc, b) => acc + (b.amount || 0), 0) / 100;

      // Encaissé : paiements réussis, remboursements déduits. Versé : virements
      // aux prestataires, annulations déduites. La « commission ALANE (20 %) »
      // affichée auparavant était 20 % du volume, un chiffre inventé : ALANE se
      // rémunère sur ses frais de service, sans pourcentage fixe.
      // Un paiement remboursé en entier reste « succeeded » chez Stripe : il
      // n'est pas compté, pour que le nombre corresponde au montant encaissé.
      const reussis = paiements.lignes.filter(c => c.status === "succeeded" && (c.amount_refunded || 0) < (c.amount || 0));
      const encaisse = reussis.reduce((acc, c) => acc + (c.amount || 0) - (c.amount_refunded || 0), 0) / 100;
      const verse = virements.lignes.reduce((acc, t) => acc + (t.amount || 0) - (t.amount_reversed || 0), 0) / 100;

      return res.status(200).json({
        mode,
        available: Math.round(available * 100) / 100,
        pending:   Math.round(pending   * 100) / 100,
        last30days: {
          count:  reussis.length,
          volume: Math.round(encaisse * 100) / 100,
          verse:  Math.round(verse * 100) / 100,
          complet: paiements.complet && virements.complet,
        },
      });
    }

    if (action === "list_paid_missions") {
      const r = await fetch(
        `${SUPABASE_URL}/rest/v1/missions?stripe_payment_intent=not.is.null&status=eq.completed&select=id,montant_total,stripe_payment_intent,created_at,sector,metier&order=created_at.desc&limit=50`,
        { headers }
      );
      const data = await r.json();
      return res.status(200).json(Array.isArray(data) ? data : []);
    }

    if (action === "get_settings") {
      const r = await fetch(`${SUPABASE_URL}/rest/v1/platform_settings?select=key,value`, { headers });
      const rows = await r.json();
      if (!Array.isArray(rows)) return res.status(200).json({});
      const obj = {};
      for (const row of rows) obj[row.key] = row.value;
      return res.status(200).json(obj);
    }

    if (action === "save_settings") {
      if (!verifyBoToken(req.headers["authorization"])) return res.status(401).json({ error: "Non autorisé" });
      const { key, value } = payload;
      if (!key || value === undefined) return res.status(400).json({ error: "key et value requis" });
      const r = await fetch(`${SUPABASE_URL}/rest/v1/platform_settings`, {
        method: "POST",
        headers: { ...headers, "Prefer": "resolution=merge-duplicates,return=minimal" },
        body: JSON.stringify({ key, value, updated_at: new Date().toISOString() }),
      });
      if (!r.ok) return res.status(500).json({ error: "Erreur sauvegarde" });
      // Les frais de service, les taux de cashback et les seuils de vigilance
      // vivent dans platform_settings. Un changement non tracé est un changement
      // qu'on ne saura pas expliquer.
      await journaliser("save_settings", { details: { key, value } });
      return res.status(200).json({ ok: true });
    }

    // Documents de démonstration — RECETTE UNIQUEMENT.
    //
    // Sept pièces fictives, marquées vérifiées : c'est ce qui ouvre l'accès aux
    // prestations. Utile à la recette, où les scénarios s'en servent pour
    // préparer un prestataire. En production, un clic suffisait à rendre
    // opérationnel un VRAI prestataire sans aucun vrai document — la seule
    // barrière était de ne pas cliquer. Vercel pose VERCEL_ENV=production sur
    // le déploiement de production seul.
    if (action === "seed_docs") {
      if ((process.env.VERCEL_ENV || "").trim() === "production") {
        console.error(`[seed_docs] refusé en production (profil ${profileId || "?"})`);
        return res.status(403).json({ error: "Documents de démonstration indisponibles en production." });
      }
      if (!profileId) return res.status(400).json({ error: "profileId requis" });
      const DEMO_DOCS = [
        { type:"photo",    storage_path:`demo/${profileId}/photo_profil.jpg` },
        { type:"cni",      storage_path:`demo/${profileId}/piece_identite.pdf` },
        { type:"kbis",     storage_path:`demo/${profileId}/kbis_siret.pdf` },
        { type:"urssaf",   storage_path:`demo/${profileId}/attestation_urssaf.pdf` },
        { type:"rib",      storage_path:`demo/${profileId}/rib_iban.pdf` },
        { type:"domicile", storage_path:`demo/${profileId}/justif_domicile.pdf` },
        { type:"rc_pro",   storage_path:`demo/${profileId}/rc_professionnelle.pdf` },
      ];
      const inserts = DEMO_DOCS.map(d => ({
        prestataire_id: profileId,
        type: d.type,
        storage_path: d.storage_path,
        verified: true,
      }));
      const r = await fetch(`${SUPABASE_URL}/rest/v1/documents?on_conflict=prestataire_id,type`, {
        method: "POST",
        headers: { ...headers, "Prefer": "resolution=ignore-duplicates,return=minimal" },
        body: JSON.stringify(inserts),
      });
      if (!r.ok) {
        const err = await r.text();
        return res.status(500).json({ error: `Erreur insertion: ${err}` });
      }
      await journaliser("seed_docs", { target_id: profileId, details: { inseres: inserts.length } });
      return res.status(200).json({ ok: true, inserted: inserts.length });
    }

    return res.status(400).json({ error: "Action invalide" });
  } catch (e) {
    console.error("bo-action error:", e);
    return res.status(500).json({ error: `Erreur serveur: ${e?.message || String(e)}` });
  }
}

import { resendBody, sendEmail, emailHtml, esc as escEmail, euros } from "./_email.js";
import { sendPushToUser, notifier } from "./_push.js";
import { paiementsAboutisDe, rembourserDoublonPaiement } from "./_paiement.js";
import { finPrestationMs, debutPrestationMs, echeanceVersementMs } from "./_temps.js";
import { creerProfilSiAbsent, roleDeclare } from "./_profil.js";
import { envoyerAccuseInscription } from "./_accuse_inscription.js";
import { tirerAuHasard } from "./_lots.js";
import { contenusSuspects, signalerAuBackOffice } from "./_moderation.js";
import { lireComptesAuth } from "./_auth.js";

import { montantsDeCloture, nombreDeJours } from "./_cloture.js";
import { joursAuQuota, lireJoursAbsents } from "./_absences.js";
import { accordRepute, executerResolution, libelleResolution } from "./_resolution.js";
import { aPurger, TYPES_A_PURGER } from "./_conservation.js";
import { STATUTS_EN_COURS, VERSEMENTS_DUS, creancesOuvertes, resilierAbonnement, effacerPieces, anonymiserPrestations, supprimerCompteAuth } from "./_suppression.js";
import { recapitulatifAnnuel, anneeARecapituler, recapitulatifDejaEnvoye, INFORMATION_FISCALE } from "./_fiscal.js";
import crypto from "crypto";
import { appUrl } from "./_url.js";
import { abonnementEchu, retrograderEnGratuit } from "./_abonnement.js";
import { EXPIRATION_BLOQUANTE, etatExpiration, libelleDoc, DELAI_REGULARISATION, etatRegularisation } from "./_documents.js";
import { datesImmatriculation } from "./_sirene.js";
import { programmerOccurrenceSuivante } from "./_recurrence.js";
import { affecteeParLaPlateforme, affecterCandidatSuivant, compterAuQuota } from "./missions.js";
import { comparerPrix, resumeEcart } from "./_prix.js";
import { ecrireVerifie } from "./_ecriture.js";
import { comptesRecrees, ligneListeNoire, inscrireListeNoire, remiseAZeroMensuelle, COLONNES_PROFIL_LISTE_NOIRE } from "./_liste_noire.js";
import { restituerCashback, tauxDuPalier } from "./_cashback.js";
import { noterCashbackGagne } from "./_reprise_cashback.js";
import { valeurHeuresRetirees, rembourserHeuresRetirees } from "./_decalage.js";
import { lireTout } from "./_lignes.js";
import { cleVersement, virementDejaEmis, avisDeVersement, paiementRembourseEnEntier } from "./_virement.js";
import { rafraichirStatutCompte } from "./_connect.js";
import { appliquerGarantie, estDebutDeMois, noterReleves } from "./_garantie.js";
import { recompenserInvitations } from "./_invitation.js";
import { relancerReferences } from "./_references.js";
import { relancerLitiges } from "./_litiges.js";
import { expirerReports } from "./_report.js";
import { arriveeSignaleeATemps } from "./_annulation.js";

/**
 * Un refus de virement qui passera de lui-même : solde disponible
 * insuffisant, limite de débit, panne du service. Tout autre refus
 * (compte du prestataire invalide, par exemple) demande une intervention.
 */
export function refusPassager(erreur, statut) {
  const code = erreur?.code || "";
  if (["balance_insufficient", "rate_limit", "lock_timeout"].includes(code)) return true;
  if (erreur?.type === "api_error" || erreur?.type === "rate_limit_error") return true;
  return Number(statut) === 429 || Number(statut) >= 500;
}

function verifyBoToken(token, secret) {
  if (!token) return false;
  const parts = token.split(".");
  // Support new format (ts.nonce.sig) and legacy format (ts.sig)
  const tsStr  = parts[0];
  const sig    = parts.length >= 3 ? parts[2] : parts[1];
  const payload = parts.length >= 3 ? `${parts[0]}.${parts[1]}` : parts[0];
  if (!tsStr || !sig) return false;
  const ts = parseInt(tsStr, 10);
  if (Date.now() / 1000 - ts > 86400) return false;
  const expected = crypto.createHmac("sha256", secret).update(payload).digest("hex");
  const expBuf = Buffer.from(expected, "hex");
  try {
    const sigBuf = Buffer.from(sig, "hex");
    if (expBuf.length !== sigBuf.length) return false;
    return crypto.timingSafeEqual(expBuf, sigBuf);
  } catch { return false; }
}

function esc(s) { return String(s||"").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;"); }

function formatPhone(raw) {
  if (!raw) return null;
  const cleaned = String(raw).replace(/[\s.\-()]/g, "");
  if (cleaned.startsWith("+33")) return cleaned;
  if (cleaned.startsWith("0")) return "+33" + cleaned.slice(1);
  return null;
}

// Prépare un texte pour SMS : retire emojis, tirets cadratins et tout caractère
// hors alphabet GSM-7. Deux raisons : les opérateurs les transcodent en « . » ou
// « ? » — le rappel partait avec un point parasite en tête et en fin — et un seul
// caractère hors GSM force l'encodage UCS-2, qui réduit le SMS de 160 à 70
// caractères et double donc le coût d'envoi.
function smsTexte(s, max = 160) {
  return String(s || "")
    // Sélecteurs de variante traités à part : eslint refuse un caractère combinant
    // dans une classe de caractères (no-misleading-character-class), et la règle est
    // en erreur — la CI restait rouge.
    .replace(/[\u{FE00}-\u{FE0F}]/gu, "")
    .replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2190}-\u{21FF}\u{2B00}-\u{2BFF}]/gu, "")
    .replace(/[—–]/g, "-").replace(/[«»""]/g, '"').replace(/['']/g, "'")
    .replace(/[\r\n\t]/g, " ")
    .replace(/\s{2,}/g, " ")
    .trim()
    .slice(0, max);
}

// Remboursement d'une prestation payée que personne n'a acceptée. Ce cron
// renvoyait la prestation en « open » sans jamais rembourser : le client avait
// payé pour un prestataire précis, personne n'avait répondu, et son argent
// restait bloqué indéfiniment. C'est le chemin réellement emprunté, le
// navigateur du client étant rarement resté ouvert pour déclencher l'expiration
// côté application.
async function rembourserPrestation(mission, supabaseUrl, hdrs) {
  const intent = mission?.stripe_payment_intent;
  if (!intent) return true;
  if (String(intent).startsWith("wallet_")) {
    const montant = Number(mission.montant_total) || 0;
    if (montant <= 0 || !mission.client_id) return true;
    try {
      const pr = await fetch(`${supabaseUrl}/rest/v1/profiles?id=eq.${mission.client_id}&select=prepaid_balance`, { headers: hdrs });
      const pd = await pr.json().catch(() => null);
      // Solde illisible : on n'écrit RIEN. Lu comme 0, le recrédit écrasait le
      // reste du portefeuille (même correctif que les quatre copies de missions.js).
      if (!pr.ok || !Array.isArray(pd) || !pd[0]) throw new Error(`solde illisible (${pr.status})`);
      const solde = Number(pd[0].prepaid_balance || 0);
      const ok = await ecrireVerifie(`${supabaseUrl}/rest/v1/profiles?id=eq.${mission.client_id}`,
        { prepaid_balance: Math.round((solde + montant) * 100) / 100 }, hdrs, `cron/expiration ${mission.id}`);
      if (!ok) return false;
      console.log(`[cron/expiration] portefeuille recrédité de ${montant} € — prestation ${mission.id}`);
      return true;
    } catch (e) {
      console.error(`[cron/expiration] recrédit portefeuille échoué — ${mission.id} :`, e.message);
      return false;
    }
  }
  const cle = (process.env.STRIPE_SECRET_KEY || "").replace(/\s/g, "");
  if (!cle) {
    console.error(`[cron/expiration] STRIPE_SECRET_KEY absente — remboursement NON effectué pour ${mission.id}`);
    return false;
  }
  try {
    const r = await fetch("https://api.stripe.com/v1/refunds", {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${cle}`,
        "Content-Type": "application/x-www-form-urlencoded",
        // Même clé que dans missions.js : une prestation non honorée ne peut être
        // remboursée qu'une fois, quel que soit le chemin qui le déclenche.
        "Idempotency-Key": `refund-nonhonoree-${mission.id}`,
      },
      body: new URLSearchParams({ payment_intent: intent, "metadata[alane_operation]": "remboursement-non-honoree", reason: "requested_by_customer" }).toString(),
    });
    const d = await r.json();
    if (d.id) {
      console.log(`[cron/expiration] Stripe OK ${d.id} — prestation ${mission.id}`);
      // Le cashback imputé sur cette prestation est rendu, comme le fait
      // rembourserPrestation() de missions.js : Stripe ne rend que ce que la
      // carte a payé. Il manquait ici — le client perdait la part réglée en
      // cashback, alors que la notification promet un remboursement intégral.
      await restituerCashback(mission, supabaseUrl, hdrs, "cron/expiration");
      return true;
    }
    // Déjà remboursée : ce n'est pas un échec, c'est fait. Cela arrive quand la
    // clé d'idempotence a expiré (24 h) après un premier remboursement réussi
    // dont l'écriture en base avait échoué. Le traiter en échec remettait la
    // prestation dans la file à chaque passage, pour toujours (relecture du
    // 30/09/2026) — le cashback, lui, se rend une seule fois quoi qu'il arrive.
    if (d?.error?.code === "charge_already_refunded") {
      console.log(`[cron/expiration] déjà remboursée chez Stripe — prestation ${mission.id}`);
      await restituerCashback(mission, supabaseUrl, hdrs, "cron/expiration");
      return true;
    }
    console.error(`[cron/expiration] Stripe a refusé — ${mission.id} :`, JSON.stringify(d));
    return false;
  } catch (e) {
    console.error(`[cron/expiration] appel Stripe impossible — ${mission.id} :`, e.message);
    return false;
  }
}

function sendSms(apiKey, to, content) {
  const phone = formatPhone(to);
  if (!phone) return Promise.resolve();
  return fetch("https://api.brevo.com/v3/transactionalSMS/sms", {
    method: "POST",
    headers: { "api-key": apiKey, "Content-Type": "application/json" },
    body: JSON.stringify({ sender: "ALANE", recipient: phone, content }),
  }).catch(e => console.error("[cron-reset-monthly] échec ignoré :", e?.message));
}

// L'état du compte de virement de chaque prestataire concerné, par lots de 100.
// Illisible : carte vide — `ordonnerVersements` retombe alors sur un tirage au
// hasard, comme avant, et chaque versement relit son compte.
async function lireEtatsComptes(dus, supabaseUrl, headers) {
  const etats = new Map();
  const ids = [...new Set(dus.map(m => m.prestataire_id).filter(Boolean))];
  for (let i = 0; i < ids.length; i += 100) {
    try {
      const r = await fetch(`${supabaseUrl}/rest/v1/profiles?id=in.(${ids.slice(i, i + 100).join(",")})&select=id,stripe_account_id,stripe_account_status`, { headers });
      const lignes = r.ok ? await r.json().catch(() => null) : null;
      if (!Array.isArray(lignes)) { console.error(`[versements] comptes illisibles (${r.status}) — ordre au hasard.`); return new Map(); }
      for (const l of lignes) etats.set(l.id, l);
    } catch (e) {
      console.error("[versements] comptes illisibles — ordre au hasard :", e.message);
      return new Map();
    }
  }
  return etats;
}

/**
 * Les `n` versements à traiter ce passage. D'abord ceux qui peuvent partir
 * (compte de virement actif) ou qui portent une retenue à poser ; puis, sur
 * les places restantes et AU MOINS `relire` d'entre elles, les autres — leur
 * compte a pu s'activer depuis, il faut le relire. Chaque groupe au hasard.
 * Sans état de compte connu, tout est tiré au hasard, comme avant.
 */
export function ordonnerVersements(dus, etatsComptes, n, relire = 20, maintenantMs = Date.now()) {
  if (!etatsComptes || etatsComptes.size === 0) return tirerAuHasard(dus, n);
  const prioritaires = [], autres = [];
  for (const m of dus) {
    const c = etatsComptes.get(m.prestataire_id);
    // Retenue À POSER : même condition que la boucle d'émission. Échue, elle ne
    // retient plus rien, et ne doit pas occuper la tête de file d'un versement
    // qui, faute de compte, ne partira pas (relecture du 27/10/2026).
    const retenueActive = m.payout_hold_reason && (!m.payout_hold_until || new Date(m.payout_hold_until).getTime() > maintenantMs);
    if (retenueActive || (c?.stripe_account_id && c.stripe_account_status === "enabled")) prioritaires.push(m);
    else autres.push(m);
  }
  const reserve = Math.min(autres.length, relire);
  const enTete = tirerAuHasard(prioritaires, n - reserve);
  return [...enTete, ...tirerAuHasard(autres, n - enTete.length)];
}

export default async function handler(req, res) {
  if (req.method !== "GET") return res.status(405).end();

  const authHeader = req.headers["authorization"] || "";
  const token = authHeader.replace("Bearer ", "");
  const cronSecret  = (process.env.CRON_SECRET || "").replace(/\s/g, "");
  const boSecret    = (process.env.BO_SESSION_SECRET || "").replace(/\s/g, "");

  if (!cronSecret) {
    console.error("[cron] CRITIQUE: CRON_SECRET non configuré — accès non authentifié bloqué. Configurez CRON_SECRET dans Vercel.");
  }
  // Le jeton reçu est comparé DÉPOUILLÉ de ses espaces, comme l'est celui lu
  // dans l'environnement.
  //
  // Sans cela, une seule espace invisible dans CRON_SECRET — le piège documenté
  // de ce projet, les variables Vercel ayant été collées depuis un iPad — suffit
  // à faire échouer la comparaison : Vercel envoie la valeur BRUTE dans l'en-tête,
  // le code la compare à la valeur NETTOYÉE. Le traitement automatique répond
  // alors 401 à chaque passage, et plus rien ne tourne : ni les virements, ni
  // l'auto-validation, ni la clôture des prestations, ni les litiges.
  //
  // Le refus était en outre muet. Il ne l'est plus : c'est la seule trace qui
  // permette de distinguer « le cron ne s'exécute pas » de « le cron est refusé ».
  const jetonRecu = token.replace(/\s/g, "");
  const isCron = cronSecret ? jetonRecu === cronSecret : false;
  const isBo   = boSecret ? verifyBoToken(token, boSecret) : false;
  if (!isCron && !isBo) {
    console.error(`[cron] appel REFUSÉ (401) — en-tête ${authHeader ? "présent" : "absent"}, `
      + `CRON_SECRET ${cronSecret ? "configuré" : "ABSENT"}. `
      + "Si l'appel vient de Vercel, comparer la variable CRON_SECRET du projet "
      + "au jeton envoyé : une espace ou un retour à la ligne invisible suffit.");
    return res.status(401).json({ error: "Unauthorized" });
  }

  // Valider le paramètre ?action
  const queryAction = req.query?.action;
  if (queryAction !== undefined && !["reminders", "documents"].includes(queryAction)) {
    return res.status(400).json({ error: "Action inconnue — valeurs acceptées : reminders, documents" });
  }

  const SUPABASE_URL     = (process.env.VITE_SUPABASE_URL || "").replace(/\s/g, "");
  const SERVICE_ROLE_KEY = (process.env.SUPABASE_SERVICE_ROLE_KEY || "").replace(/\s/g, "");
  if (!SUPABASE_URL || !SERVICE_ROLE_KEY) return res.status(500).json({ error: "Configuration serveur manquante" });

  const headers = {
    "apikey":        SERVICE_ROLE_KEY,
    "Authorization": `Bearer ${SERVICE_ROLE_KEY}`,
    "Content-Type":  "application/json",
  };

  // Ce que ce passage a réellement fait, remonté dans la réponse HTTP.
  // Le déclenchement manuel du backoffice n'annonçait que les rappels J-1 :
  // on lançait le traitement pour débloquer des virements, et il répondait
  // « Aucun email à envoyer ». On ne savait pas s'il avait travaillé.
  const bilan = { versements: 0, inscriptions: 0, orphelins: 0 };

  // ── Témoin de vie ─────────────────────────────────────────────────
  //
  // Rien ne disait si le traitement automatique tournait encore. Le backoffice
  // en était réduit à conseiller « vérifiez les journaux Vercel » quand un
  // virement traînait — c'est-à-dire à demander à un non-développeur d'aller
  // lire des journaux serveur pour savoir si une horloge bat.
  //
  // Chaque passage inscrit donc son horodatage et son mode. Le backoffice
  // l'affiche : un traitement mort se voit à l'écran, en une phrase.
  //
  // Écrit AVANT le reste : c'est un témoin de passage, pas de succès. Un
  // traitement qui démarre et échoue en cours de route doit quand même prouver
  // qu'il a démarré, sinon on cherche une panne d'horloge là où il y a une
  // panne de traitement.
  try {
    await fetch(`${SUPABASE_URL}/rest/v1/platform_settings`, {
      method: "POST",
      headers: { ...headers, "Prefer": "resolution=merge-duplicates,return=minimal" },
      body: JSON.stringify({
        key: "cron_dernier_passage",
        value: { at: new Date().toISOString(), mode: queryAction === "reminders" ? "reminders" : "mensuel" },
      }),
    });
  } catch (e) {
    // Sans conséquence sur le traitement lui-même : on perd le témoin, pas le travail.
    console.error("[cron] témoin de passage non enregistré :", e.message);
  }

  // ── Expiry des pending_acceptance zombies (toutes routes) ───────
  {
    const nowIso = new Date().toISOString();
    try {
      const zRes = await fetch(
        // 20 par passage : traitées une à une, elles doivent tenir dans la durée
        // d'exécution. Tirées AU HASARD parmi les 200 plus anciennes, et non les
        // 20 premières : un remboursement qui échoue à chaque fois revient en
        // attente, et restait en tête de file — il bloquait tous les suivants,
        // indéfiniment (relecture du 30/09/2026).
        `${SUPABASE_URL}/rest/v1/missions?status=eq.pending_acceptance&acceptance_deadline=lt.${nowIso}&select=id,client_id,prestataire_id,metier,titre,stripe_payment_intent,montant_total,tiers_declaration,sector,date,date_debut,adresse,ville,tarif_horaire,heure_debut,hours&order=acceptance_deadline.asc&limit=200`,
        { headers }
      );
      const zombies = tirerAuHasard(await zRes.json().catch(() => []), 20);
      if (Array.isArray(zombies) && zombies.length) {
        // Un par un. Tous étaient remboursés en parallèle : quand beaucoup
        // expiraient ensemble, Stripe en refusait une partie (limite de débit) —
        // 19 prestations sur 40 en recette le 29/09/2026, jamais remboursées.
        let remboursesZ = 0, differesZ = 0;
        for (const z of zombies) {
          // 0. Prestation affectée par la PLATEFORME (chez un tiers, CGPS art.
          //    5.2) : le client n'a choisi personne, sa commande tient. Le silence
          //    du prestataire fait passer au candidat suivant, comme dans
          //    l'application (`acceptance_timeout`) — et non au remboursement,
          //    qui annulait la commande alors que d'autres candidats existaient
          //    (relecture du 04/10/2026). La prestation est d'abord PRISE
          //    (toujours en attente, toujours expirée) : un prestataire qui
          //    accepte à la dernière seconde n'est pas écrasé.
          // Une fois l'heure de début passée, solliciter un autre prestataire
          // n'a plus de sens : chaque passage relançait la cascade avec une
          // échéance neuve, et le remboursement attendait l'épuisement des
          // candidats (relecture du 05/10/2026). On rembourse.
          const debutZ = debutPrestationMs(String(z.date || z.date_debut || "").slice(0, 10), z.heure_debut);
          const encoreTemps = !Number.isFinite(debutZ) || debutZ > Date.now();
          let cascadeTentee = false;
          if (affecteeParLaPlateforme(z) && encoreTemps) {
            const prise = await ecrireVerifie(
              `${SUPABASE_URL}/rest/v1/missions?id=eq.${z.id}&status=eq.pending_acceptance&acceptance_deadline=lt.${nowIso}`,
              { acceptance_deadline: null }, headers, `cron/expiration ${z.id} (candidat suivant)`);
            if (!prise) continue;
            cascadeTentee = true;
            const cascade = await affecterCandidatSuivant(z, SUPABASE_URL, headers, "prise")
              .catch(e => { console.error(`[cron/expiration] candidat suivant de ${z.id} :`, e.message); return { mode: "echec" }; });
            console.log(`[cron/expiration] prestation affectée ${z.id} → ${cascade.mode}`);
            if (cascade.mode !== "echec") {
              if (z.client_id) {
                await notifier({
                  user_id: z.client_id, type: "mission", ref_id: z.id,
                  title: "Recherche d'un autre prestataire 🔄",
                  body: "Le prestataire pressenti n'a pas répondu à temps. Nous sollicitons un autre professionnel — votre réservation et votre paiement sont conservés.",
                }, SUPABASE_URL, headers).catch(e => console.error(`[cron/expiration] client ${z.client_id} non prévenu :`, e?.message));
              }
              continue;
            }
            // Échec de la cascade : on retombe sur le remboursement ci-dessous.
          }
          // 1. On PREND la prestation (écriture conditionnelle) avant de
          //    rembourser, comme la clôture ci-dessous.
          // Après une cascade en échec, la prestation doit être TOUJOURS dans
          // l'état où la prise l'a laissée (échéance vide) : une cascade
          // concurrente (refus dans l'application) a pu la confier à un autre
          // prestataire — on la lui retirait et on remboursait (relecture du
          // 18/11/2026). Sinon, toujours en attente et toujours échue.
          const etatAttendu = cascadeTentee ? "&acceptance_deadline=is.null" : `&acceptance_deadline=lt.${nowIso}`;
          const prise = await ecrireVerifie(`${SUPABASE_URL}/rest/v1/missions?id=eq.${z.id}&status=eq.pending_acceptance${etatAttendu}`,
            { status: "refused", prestataire_id: null, broadcast_sent_at: null }, headers, `cron/expiration ${z.id}`);
          if (!prise) continue;
          // 2. Le remboursement. Il échouait sans conséquence : la prestation
          //    passait « refusée » quand même, n'était plus jamais reprise, et le
          //    client lisait « Notre équipe procède au remboursement » sans que
          //    personne ne le fasse. Elle est désormais remise en attente, pour
          //    le passage suivant ; le client n'est prévenu qu'une fois remboursé.
          const rembZ = await rembourserPrestation(z, SUPABASE_URL, headers);
          if (!rembZ) {
            differesZ++;
            const remise = await ecrireVerifie(`${SUPABASE_URL}/rest/v1/missions?id=eq.${z.id}&status=eq.refused`,
              // Avec une échéance PASSÉE : la prise « candidat suivant » plus haut
              // l'a effacée, et sans échéance la prestation n'était plus jamais
              // relue — payée, sans personne, jamais remboursée (relecture du
              // 15/11/2026). Même règle que `remettreARembourser()` de missions.js.
              { status: "pending_acceptance", acceptance_deadline: nowIso }, headers, `cron/expiration ${z.id} (remise en attente)`);
            console.error(`[cron/expiration] remboursement impossible — prestation ${z.id} : `
              + (remise ? "reprise au prochain passage." : "⚠️ REFUSÉE SANS REMBOURSEMENT et non remise en attente : à rembourser à la main."));
            continue;
          }
          remboursesZ++;
          if (z.client_id) {
            await notifier({
                user_id: z.client_id,
                type: "mission",
                title: "Prestataire non disponible",
                // Affectée par la plateforme : le client n'a choisi personne, on
                // ne l'invite pas à « choisir un autre prestataire » (relecture du
                // 15/11/2026, même texte que missions.js).
                body: affecteeParLaPlateforme(z)
                  ? `Le prestataire pressenti n'a pas répondu pour "${z.titre || z.metier || "votre prestation"}", et aucun autre professionnel n'a pu être sollicité à temps. Votre paiement a été intégralement remboursé.`
                  : `Le prestataire n'a pas répondu pour "${z.titre || z.metier || "votre prestation"}". Votre paiement a été intégralement remboursé. Vous pouvez choisir un autre prestataire.`,
              }, SUPABASE_URL, headers).catch(e => console.error("[cron-reset-monthly] échec ignoré :", e?.message));
          }
        }
        console.log(`[cron] expiration : ${remboursesZ} remboursée(s), ${differesZ} différée(s) sur ${zombies.length}`);
      }
    } catch (e) { console.error("[cron] zombie expiry error:", e); }
  }

  // ── Clôture et remboursement des prestations dépassées (toutes routes) ──
  //
  // Ce bloc se trouvait après le retour du mode « rappels » : il ne s'exécutait donc
  // qu'au passage mensuel, le 1er du mois. Or c'est lui qui rembourse une prestation
  // payée que personne n'a honorée. Un client dont le prestataire s'était désisté le 2
  // attendait son remboursement jusqu'au 1er du mois suivant — près de trente jours
  // d'argent immobilisé, pour une prestation qui n'a jamais eu lieu.
  //
  // Il tourne désormais à chaque passage, comme l'expiration des zombies au-dessus,
  // soit toutes les deux heures.
  {
    // Le filtre portait sur `date=lt.aujourd'hui` : une prestation qui commençait
    // à 08 h 30 et n'avait toujours personne restait « en recherche » toute la
    // journée, et n'était clôturée qu'au premier passage après minuit. Le client
    // attendait quelqu'un qui ne viendrait pas, et son argent restait bloqué.
    //
    // L'échéance raisonnable, c'est l'HEURE DE DÉBUT : passée cette heure, la
    // prestation ne peut plus être rendue telle qu'elle a été commandée. On
    // examine donc aussi le jour même, et on tranche prestation par prestation
    // sur l'instant de début réel (heure locale française — `_temps.js`).
    //
    // Deuxième trou bouché : `date` est NULLE sur les prestations sur plusieurs
    // jours, qui portent `date_debut`. PostgREST écarte les NULL d'une
    // comparaison, ces prestations n'étaient donc JAMAIS examinées — une
    // prestation du 30/07 était encore « Remplaçant recherché » le 21/08.
    const todayStr = new Date().toISOString().slice(0, 10);
    // On ratisse jusqu'à DEMAIN inclus : les prestations à venir servent au
    // préavis ci-dessous. Le tri en JavaScript sépare ensuite ce qui est
    // dépassé (à clôturer) de ce qui approche (à annoncer).
    const demainStr = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
    try {
      const pastRes = await fetch(
        `${SUPABASE_URL}/rest/v1/missions?status=in.(open,needs_replacement)`
        + `&or=(date.lte.${demainStr},and(date.is.null,date_debut.lte.${demainStr}))`
        + `&select=id,client_id,metier,titre,status,stripe_payment_intent,montant_total,date,date_debut,heure_debut,alerte_sans_prestataire_at`
        + `&order=created_at.asc&limit=200`,
        { headers }
      );
      const candidates = await pastRes.json().catch(() => []);
      if (!pastRes.ok) {
        console.error(`[cron] prestations sans prestataire illisibles (${pastRes.status}) — `
          + "aucune clôture automatique ce passage. Vérifier que la migration "
          + "2026-08-21_alerte_avant_annulation.sql est appliquée.");
      }
      // Une troncature silencieuse laisserait croire que tout a été examiné.
      if (Array.isArray(candidates) && candidates.length === 200) {
        console.error("[cron] 200 prestations sans prestataire examinées — limite atteinte, "
          + "le reste attend le prochain passage.");
      }
      // Ne clôturer que celles dont l'heure de début est PASSÉE. Sans ce tri,
      // une prestation commandée pour 18 h serait annulée à 8 h du matin.
      const pastMissions = (Array.isArray(candidates) ? candidates : []).filter(m => {
        const debut = debutPrestationMs(m.date || m.date_debut, m.heure_debut);
        // Horaire illisible : on retombe sur l'ancienne règle — la veille au plus tard.
        if (debut === null) return String(m.date || m.date_debut || "") < todayStr;
        return Date.now() > debut;
      });
      // ── Prévenir le client AVANT l'échéance ───────────────────────
      //
      // Une prestation que personne n'accepte est annulée et remboursée à
      // l'heure prévue. Le client l'apprenait au moment de l'annulation : il
      // avait réservé, payé, organisé sa journée, et découvrait à 08 h 30 que
      // personne ne viendrait. Un avertissement quelques heures avant ne change
      // pas la règle, mais lui laisse le temps de s'organiser autrement.
      //
      // `alerte_sans_prestataire_at` garantit un seul envoi : ce traitement
      // repasse toutes les deux heures.
      const PREAVIS_MS = 6 * 3600000;
      const aPrevenir = (Array.isArray(candidates) ? candidates : []).filter(m => {
        if (m.alerte_sans_prestataire_at) return false;
        const debut = debutPrestationMs(m.date || m.date_debut, m.heure_debut);
        if (debut === null) return false;
        const reste = debut - Date.now();
        return reste > 0 && reste <= PREAVIS_MS;
      });
      for (const m of aPrevenir) {
        if (!m.client_id) continue;
        const debut = debutPrestationMs(m.date || m.date_debut, m.heure_debut);
        const heure = new Date(debut).toLocaleTimeString("fr-FR",
          { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Paris" });
        const nom = m.titre || m.metier || "prestation";
        const cause = m.status === "needs_replacement"
          ? `Le prestataire de votre prestation "${nom}" s'est désisté et aucun remplaçant ne l'a encore reprise.`
          : `Votre prestation "${nom}" n'a encore été acceptée par aucun prestataire.`;
        // L'écriture d'abord : si elle échoue, on n'envoie pas — mieux vaut
        // pas d'alerte qu'une alerte toutes les deux heures jusqu'à l'échéance.
        const marque = await fetch(`${SUPABASE_URL}/rest/v1/missions?id=eq.${m.id}&alerte_sans_prestataire_at=is.null`, {
          method: "PATCH",
          headers: { ...headers, "Prefer": "return=representation" },
          body: JSON.stringify({ alerte_sans_prestataire_at: new Date().toISOString() }),
        });
        const lignes = await marque.json().catch(() => []);
        if (!marque.ok || !Array.isArray(lignes) || lignes.length === 0) {
          console.error(`[cron] alerte de préavis non marquée sur ${m.id} (${marque.status}) — non envoyée.`);
          continue;
        }
        await notifier({
          user_id: m.client_id,
          type: "mission",
          title: "Personne n'a encore accepté votre prestation ⏳",
          body: `${cause} Elle commence à ${heure}. Si personne ne l'accepte d'ici là, `
              + "elle sera annulée automatiquement et intégralement remboursée, frais de service compris.",
        }, SUPABASE_URL, headers).catch(e => console.error("[cron-reset-monthly] échec ignoré :", e?.message));
      }
      if (aPrevenir.length) console.log(`[cron] ${aPrevenir.length} client(s) prévenu(s) avant échéance`);

      const differeesPersistantes = [];
      if (pastMissions.length) {
        let cloturees = 0, remboursees = 0, differees = 0;
        // Une par une : en parallèle, Stripe refuse une partie des remboursements
        // quand beaucoup de prestations tombent ensemble (voir l'expiration ci-dessus).
        // 20 par passage, pour la même raison que l'expiration ci-dessus.
        // Au hasard, pour la même raison : une clôture qui échoue à chaque fois
        // ne doit pas bloquer les autres.
        for (const m of tirerAuHasard(pastMissions, 20)) await (async () => {
          // Une prestation en « needs_replacement » a DÉJÀ été payée : c'est
          // précisément ce qui la distingue d'une prestation « open » réouverte
          // (voir missions.js, presta_cancel). Elle était pourtant clôturée sans le
          // moindre remboursement, avec une notification annonçant simplement
          // qu'aucun prestataire n'avait été trouvé. Le client avait payé, personne
          // n'était venu, et l'argent restait acquis à la plateforme — en
          // contradiction directe avec le contrat, qui promet un remboursement
          // intégral en l'absence de remplaçant.
          // 1. On PREND la prestation avant de rembourser : écriture
          //    conditionnelle, seule une prestation toujours sans prestataire
          //    passe. Le remboursement venait d'abord : si un prestataire la
          //    reprenait entre la lecture et le remboursement, il travaillait et
          //    était payé alors qu'ALANE avait déjà rendu l'argent (relecture du
          //    29/09/2026).
          const aPaye = !!m.stripe_payment_intent;
          const urlCloture = `${SUPABASE_URL}/rest/v1/missions?id=eq.${m.id}`;
          // « Sans paiement » pour la base ne veut pas dire sans paiement : un
          // client qui a payé puis fermé son navigateur avant l'affectation
          // laisse un paiement abouti que rien n'a rattaché. Clôturée sans
          // regarder, la demande gardait son argent (13/11/2026). Stripe est
          // donc interrogé AVANT de clore ; muet, on attend le passage suivant.
          let nonRattaches = [];
          if (!aPaye) {
            const cleStripe = (process.env.STRIPE_SECRET_KEY || "").replace(/\s/g, "");
            if (!cleStripe) {
              // Comme cron-abandon : sans clé, rien ne serait jamais vérifiable —
              // la demande est close, et c'est dit.
              console.error(`[cron/cloture] ${m.id} : clé Stripe absente — close SANS vérifier de paiement non rattaché.`);
            } else {
              try {
                const lus = await paiementsAboutisDe(m.id, cleStripe);
                if (lus.enCours.length) {
                  console.error(`[cron/cloture] ${m.id} : paiement en cours de traitement (${lus.enCours.join(", ")}) — clôture reportée.`);
                  differees++;
                  return;
                }
                nonRattaches = lus.aRendre;
              } catch (e) {
                // Reportée, et listée dans l'alerte de fin de passage : elle ne
                // doit pas pouvoir rester ouverte sans que personne le sache.
                console.error(`[cron/cloture] ${m.id} : paiement non vérifiable — clôture reportée :`, e.message);
                differees++;
                differeesPersistantes.push(m.id);
                return;
              }
            }
          }
          const close = await ecrireVerifie(`${urlCloture}&status=in.(open,needs_replacement)${aPaye ? "" : "&stripe_payment_intent=is.null"}`,
            { status: aPaye || nonRattaches.length ? "cancelled" : "closed" }, headers, `cron/cloture ${m.id}`);
          if (!close) {
            // Reprise entre-temps (ou écriture refusée, journalisée par
            // ecrireVerifie) : ni remboursement, ni annonce au client.
            return;
          }
          // 2. Puis le remboursement.
          let rembourse = false;
          if (aPaye) {
            rembourse = await rembourserPrestation(m, SUPABASE_URL, headers);
            if (!rembourse) {
              differees++;
              differeesPersistantes.push(m.id);
              // La prestation doit rester visible tant que l'argent n'est pas
              // rendu : elle retrouve son statut, et sera reprise au prochain
              // passage. Son heure de début étant passée, personne ne peut plus
              // la prendre (voir `candidater`).
              const rouverte = await ecrireVerifie(`${urlCloture}&status=eq.cancelled`,
                { status: m.status }, headers, `cron/cloture ${m.id} (réouverture)`);
              console.error(`[cron] remboursement impossible pour la prestation ${m.id} — `
                + (rouverte ? "clôture différée, elle sera reprise au prochain passage."
                            : "⚠️ ANNULÉE SANS REMBOURSEMENT et non rouverte : à rembourser à la main."));
              return;
            }
            remboursees++;
          } else if (nonRattaches.length) {
            // Les paiements que rien n'avait rattachés : même clé que
            // l'application et le webhook — jamais deux fois.
            let tous = true;
            for (const pi of nonRattaches) if (!(await rembourserDoublonPaiement(pi, `cron/cloture ${m.id}`))) tous = false;
            if (!tous) {
              differees++;
              differeesPersistantes.push(m.id);
              const rouverte = await ecrireVerifie(`${urlCloture}&status=eq.cancelled`,
                { status: m.status }, headers, `cron/cloture ${m.id} (réouverture)`);
              console.error(`[cron] paiement non rattaché NON remboursé pour ${m.id} — `
                + (rouverte ? "clôture différée, reprise au prochain passage." : "⚠️ ANNULÉE SANS REMBOURSEMENT et non rouverte : à rembourser à la main."));
              return;
            }
            rembourse = true;
            remboursees++;
            console.error(`[cron/cloture] ${m.id} : paiement(s) non rattaché(s) ${nonRattaches.join(", ")} remboursé(s) à la clôture.`);
          }
          cloturees++;
          // Rejeter toutes candidatures en attente
          await fetch(`${SUPABASE_URL}/rest/v1/candidatures?mission_id=eq.${m.id}&status=eq.pending`, {
            method: "PATCH",
            headers: { ...headers, "Prefer": "return=minimal" },
            body: JSON.stringify({ status: "rejected" }),
          }).catch(e => console.error("[cron-reset-monthly] échec ignoré :", e?.message));
          if (m.client_id) {
            await notifier({
                user_id: m.client_id,
                type: "mission",
                title: rembourse ? "Prestation annulée — vous êtes remboursé 💶" : "Prestation clôturée automatiquement",
                body: (() => {
                  const nom = m.titre || m.metier || "prestation";
                  // Payée puis jamais finalisée (navigateur fermé) : la vraie raison.
                  if (nonRattaches.length) return `Votre paiement pour "${nom}" vous est intégralement remboursé : la réservation n'a pas pu être finalisée avant l'heure prévue. Comptez 5 à 10 jours ouvrés selon votre banque.`;
                  const cause = m.status === "needs_replacement"
                    ? `Le prestataire de votre prestation "${nom}" s'est désisté et aucun remplaçant n'a été trouvé avant l'heure prévue.`
                    : `Votre prestation "${nom}" n'a trouvé aucun prestataire avant l'heure prévue.`;
                  return rembourse
                    ? `${cause} L'intégralité de votre paiement vous est remboursée, frais de service compris — comptez 5 à 10 jours ouvrés selon votre banque.`
                    : `${cause} Elle a été clôturée automatiquement.`;
                })(),
              }, SUPABASE_URL, headers).catch(e => console.error("[cron-reset-monthly] échec ignoré :", e?.message));
          }
        })();
        // Le journal annonçait la clôture de toutes les prestations examinées, y
        // compris celles qui avaient échoué. Il dit maintenant ce qui s'est
        // réellement passé, remboursements et reports compris.
        console.log(`[cron] prestations dépassées : ${cloturees} clôturée(s) dont `
          + `${remboursees} remboursée(s), ${differees} différée(s) sur ${pastMissions.length} examinée(s)`);
      }
      if (differeesPersistantes.length) {
        // Une prestation qu'on n'arrive pas à rembourser reste visible exprès —
        // mais si elle le reste des semaines, personne ne le sait. On le dit.
        console.error(`[cron] remboursement — ou vérification du paiement — toujours impossible sur : ${differeesPersistantes.join(", ")}`);
      }
    } catch (e) { console.error("[cron] auto-close past missions error:", e); }
  }

  // ── Versements arrivés à échéance (toutes routes) ──────────────────
  //
  // Le virement au prestataire ne part plus à la validation du client mais à la
  // fermeture de la fenêtre de contestation de quarante-huit heures prévue par
  // l'article 17.1 des CGPS.
  //
  // Ce bloc est placé AVANT le retour anticipé du mode « rappels » : il doit
  // tourner à chaque passage, soit toutes les deux heures, et non une fois par
  // mois. C'est l'erreur qu'avait faite le remboursement des prestations non
  // honorées, découverte le 06/08 — un client attendait son argent jusqu'au
  // 1er du mois suivant.
  {
    const STRIPE_SK_V = (process.env.STRIPE_SECRET_KEY || "").replace(/\s/g, "");
    if (STRIPE_SK_V) {
      try {
        const maintenant = new Date().toISOString();

        // ── Retenues arrivées à leur terme (CGPS art. 7.4) ──
        //
        // « Elle ne peut excéder quatre-vingt-dix jours [...] Passé ce délai sans
        // réclamation confirmée, les sommes sont versées. » Une retenue qu'on ne
        // lève jamais n'est plus une retenue, c'est une confiscation : elle doit
        // tomber d'elle-même, sans qu'un humain ait à y penser.
        try {
          const levees = await fetch(
            `${SUPABASE_URL}/rest/v1/missions`
            + `?payout_status=eq.held&payout_hold_until=lte.${encodeURIComponent(maintenant)}`
            + `&select=id,prestataire_id`,
            { method: "PATCH", headers: { ...headers, "Prefer": "return=representation" },
              body: JSON.stringify({ payout_status: "pending", payout_hold_reason: null,
                                     payout_hold_at: null, payout_hold_until: null }) }
          );
          if (levees.ok) {
            const rows = await levees.json().catch(() => []);
            for (const r of (Array.isArray(rows) ? rows : [])) {
              console.log(`[versements] retenue levée d'office (90 j) — prestation ${r.id}`);
              if (r.prestataire_id) {
                await notifier({ user_id: r.prestataire_id, type: "system",
                    title: "Retenue levée ✅",
                    body: "Le délai de retenue est écoulé sans réclamation confirmée : votre versement est de nouveau programmé."}, SUPABASE_URL, headers).catch(e => console.error("[cron-reset-monthly] échec ignoré :", e?.message));
              }
            }
          } else if (levees.status !== 400) {
            console.error(`[versements] levée des retenues impossible (${levees.status})`);
          }
        } catch (e) {
          console.error("[versements] levée des retenues interrompue :", e.message);
        }
        // ── Propositions de résolution acceptées tacitement (CGPS art. 17.1) ──
        //
        // ALANE propose, elle ne décide pas. Passé 48 heures sans opposition
        // de l'une ou l'autre partie, l'accord est réputé formé et
        // l'instruction correspondante est transmise à Stripe.
        //
        // Une opposition — d'une seule des deux parties suffit — laisse les
        // fonds où ils sont. Rien ne se débloque alors sans un accord, une
        // décision de justice, ou une procédure de l'établissement de paiement.
        try {
          const echues = await fetch(
            `${SUPABASE_URL}/rest/v1/missions`
            + `?status=eq.disputed&resolution_opposition_at=is.null`
            + `&resolution_proposee=not.is.null`
            + `&resolution_echeance_at=lte.${encodeURIComponent(maintenant)}`
            + `&select=id,client_id,prestataire_id,metier,titre,stripe_payment_intent,`
            + `montant_total,tarif_horaire,hours,actual_hours,date_debut,date_fin,`
            + `delay_status,arrival_delay_minutes,`
            + `resolution_proposee,resolution_echeance_at,resolution_opposition_at,resolution_montant,heures_perdues`
            + `&limit=100`,
            { headers }
          );
          if (!echues.ok) {
            // Colonne inconnue → migration non appliquée. Il faut que ça se voie :
            // sans elle, les litiges restent bloqués indéfiniment.
            const detail = await echues.text().catch(() => "");
            console.error(`[resolution] lecture impossible (${echues.status}) : ${detail.slice(0, 200)}`
              + " — vérifier que la migration 2026-08-16_proposition_de_resolution.sql est appliquée.");
          } else {
            const lots = await echues.json().catch(() => []);
            for (const m of (Array.isArray(lots) ? lots : [])) {
              // Relecture par la fonction partagée : le filtre PostgREST et la
              // règle métier doivent dire la même chose, et c'est la règle qui
              // fait foi.
              if (!accordRepute(m)) continue;

              // Verrou atomique — on marque la cause AVANT d'appeler Stripe.
              // Deux exécutions concurrentes du traitement ne peuvent pas
              // rembourser deux fois.
              //
              // Le verrou porte sur `resolution_executee_cause` et non sur
              // `status` : inventer un statut intermédiaire supposerait de
              // toucher à la contrainte de `missions.status`, et un statut
              // inconnu du reste du code ferait disparaître la prestation de
              // tous les écrans.
              // Un accord tacite de REMBOURSEMENT resté « à reprendre »
              // (remboursement fait, clôture non écrite) est repris : le
              // remboursement déjà fait est retrouvé à son étiquette, rien ne
              // part deux fois. Une autre résolution ne se reprend jamais
              // d'office (relecture du 13/11/2026).
              // L'état repris se lit sur l'écriture qui prend le verrou, jamais
              // sur la lecture de la liste : deux passages simultanés pouvaient
              // marquer « à reprendre » entre les deux (13/11/2026).
              const prendre = async (filtre) => {
                const v = await fetch(`${SUPABASE_URL}/rest/v1/missions?id=eq.${m.id}&${filtre}`,
                  { method: "PATCH", headers: { ...headers, "Prefer": "return=representation" },
                    body: JSON.stringify({ resolution_executee_cause: "accord_tacite" }) });
                const l = await v.json().catch(() => []);
                if (!v.ok) console.error(`[resolution] verrou de ${m.id} refusé (${v.status})`);
                return v.ok && Array.isArray(l) && l.length > 0;
              };
              let verrouAvant = null;
              let pris = false;
              if (m.resolution_proposee === "rembourser_client") {
                pris = await prendre("resolution_executee_cause=eq.accord_tacite_a_reprendre");
                if (pris) verrouAvant = "accord_tacite_a_reprendre";
              }
              if (!pris) pris = await prendre("resolution_executee_cause=is.null");
              if (!pris) continue;

              const out = await executerResolution({
                mission: m, resolution: m.resolution_proposee,
                supabaseUrl: SUPABASE_URL, headers,
                stripeKey: (process.env.STRIPE_SECRET_KEY || "").replace(/\s/g, ""),
                cause: "accord_tacite",
              });
              if (!out.ok && out.argentParti) {
                // L'argent a bougé (ou peut-être) : le verrou reste, rien ne
                // repart d'office (relecture du 12/11/2026).
                const ar = await fetch(`${SUPABASE_URL}/rest/v1/missions?id=eq.${m.id}&resolution_executee_cause=eq.accord_tacite`, {
                  method: "PATCH", headers: { ...headers, "Prefer": "return=minimal" },
                  body: JSON.stringify({ resolution_executee_cause: "accord_tacite_a_reprendre" }),
                }).catch(e => { console.error(`[resolution] ${m.id} non marqué « à reprendre » :`, e.message); return null; });
                if (ar && !ar.ok) console.error(`[resolution] ${m.id} non marqué « à reprendre » (${ar.status})`);
                console.error(`[resolution] ${m.id} : échec APRÈS un mouvement d'argent — verrou gardé, `
                  + `${m.resolution_proposee === "rembourser_client" ? "repris au prochain passage" : "À FAIRE À LA MAIN"} : ${out.detail}`);
                continue;
              }
              if (!out.ok) {
                // Relâcher le verrou : la prestation sera reprise au prochain
                // passage plutôt que de rester coincée.
                console.error(`[resolution] exécution impossible — prestation ${m.id} : ${out.detail}`);
                // Rendu à ce qu'il valait : repris depuis « à reprendre », il y
                // retourne — à vide, la trace du remboursement déjà fait se
                // perdait (relecture du 13/11/2026).
                const rl = await fetch(`${SUPABASE_URL}/rest/v1/missions?id=eq.${m.id}&resolution_executee_cause=eq.accord_tacite`, {
                  method: "PATCH", headers: { ...headers, "Prefer": "return=minimal" },
                  body: JSON.stringify({ resolution_executee_cause: verrouAvant }),
                }).catch(e => { console.error(`[resolution] verrou non relâché ${m.id} :`, e.message); return null; });
                if (rl && !rl.ok) console.error(`[resolution] verrou non relâché ${m.id} (${rl.status})`);
                continue;
              }

              console.log(`[resolution] accord tacite exécuté (${m.resolution_proposee}) — prestation ${m.id}`);
              const quoi = libelleResolution(m.resolution_proposee);
              // Le remboursement porte sur le prix de la prestation, pas sur
              // les frais de service (CGPS art. 17.1). Le taire ferait découvrir
              // l'écart sur le relevé bancaire, ce qui rouvre le litige.
              // Le reliquat versé au prestataire doit être ANNONCÉ. Il est
              // calculé après coup à partir du remboursement réel : sans cette
              // ligne, il découvre un virement d'un montant qu'il n'attendait
              // pas, et le client croit que le prestataire n'a rien touché.
              const reliquat = Number(out.versementPrestataire || 0);
              const precision = m.resolution_proposee !== "rembourser_client" ? "" :
                "\n\nLe remboursement porte sur le prix de la prestation ; les frais de service restent acquis à ALANE (article 17.1 des CGPS)."
                + (reliquat > 0
                    ? `\n\nLa part de la prestation qui n'a pas été remboursée, soit ${reliquat.toFixed(2).replace(".", ",")} €, est versée au prestataire.`
                    : "");
              for (const uid of [m.client_id, m.prestataire_id]) {
                if (!uid) continue;
                await notifier({ user_id: uid, type: "mission", ref_id: m.id, title: "Litige clôturé ✅",
                    body: `Le délai d'opposition est écoulé sans opposition : la proposition de ${quoi} est réputée acceptée par les deux parties et a été exécutée.${precision}\n\nCette exécution ne préjuge d'aucun droit : chacune des parties conserve l'intégralité de ses recours contre l'autre.`}, SUPABASE_URL, headers).catch(e => console.error(`[resolution] notification non envoyée ${m.id} :`, e.message));
              }
            }
          }
        } catch (e) {
          console.error("[resolution] traitement interrompu :", e.message);
        }

        // `status=eq.completed` est le verrou : un litige fait passer la
        // prestation en `disputed` et l'exclut d'office. Une retenue au titre de
        // l'article 7.4 des CGPS suivra le même chemin quand elle sera outillée.
        // TOUS les versements dus (`lireTout`), et d'abord ceux qui peuvent partir.
        // Lus par 1 000 sans ordre puis tirés au hasard, les versements qui ne
        // partiront jamais (prestataire sans compte de virement) occupaient la
        // file à chaque passage, et au-delà de 1 000 dus, certains n'étaient
        // jamais lus (relecture du 26/10/2026). `ordonnerVersements()` place en
        // tête les comptes actifs et les retenues à poser, puis réserve quelques
        // places aux autres — dont l'état de compte doit être relu.
        let dus = null;
        try {
          dus = await lireTout(
            `${SUPABASE_URL}/rest/v1/missions`
            + `?payout_status=eq.pending&status=eq.completed`
            + `&payout_due_at=lte.${encodeURIComponent(maintenant)}`
            + `&select=id,prestataire_id,payout_amount,payout_hold_reason,payout_hold_until,metier,sector,date,stripe_payment_intent,cashback_applique`
            + `&order=payout_due_at.asc,id.asc`,
            headers
          );
        } catch (e) {
          // PostgREST répond 400 (code 42703) sur une colonne inconnue, pas 404.
          // C'est le symptôme d'une migration non appliquée, et il faut qu'il se
          // voie : sans elle, plus aucun prestataire n'est payé.
          console.error(`[versements] lecture impossible : ${e.message}`
            + " — vérifier que la migration 2026-08-12_versement_differe_48h.sql est appliquée.");
        }
        if (dus) {
          const etatsComptes = await lireEtatsComptes(dus, SUPABASE_URL, headers);
          const lots = ordonnerVersements(dus, etatsComptes, 200);
          const COMMISSION_V = parseFloat(process.env.PLATFORM_COMMISSION_RATE || "0");
          let emis = 0;
          // Combien de versements ne peuvent pas partir faute de compte de
          // paiement en face. Compté pour être dit : voir plus bas.
          let bloquesSansConnect = 0;
          // Refus passagers de Stripe (solde disponible insuffisant, service
          // indisponible) : reportés au passage suivant, comptés pour être dits.
          let bloquesPassagers = 0;
          // Relectures de comptes chez Stripe : une par compte et par passage, et
          // dix au plus. Sans borne, 200 versements vers des comptes jamais
          // configurés faisaient autant d'appels à Stripe, et la tâche dépassait
          // son délai (constaté en recette le 06/10/2026). Les autres gardent
          // leur état connu et sont relus aux passages suivants.
          const comptesRelus = new Map();
          let relecturesRestantes = 10;

          for (const m of (Array.isArray(lots) ? lots : [])) {
            // Retenue inscrite AVANT la clôture — opposition bancaire reçue
            // quand il n'y avait pas encore de versement (api/stripe-webhook.js).
            // Elle joue ici, au moment d'émettre : le versement passe en
            // « retenu », le prestataire est prévenu, et le back-office la lève
            // si la contestation est rejetée. Passé son terme, elle ne retient
            // plus rien.
            // Sans terme : opposition PERDUE (`charge.dispute.closed`), la banque a
            // repris l'argent — retenue jusqu'à décision du back-office (relecture du 23/10/2026).
            if (m.payout_hold_reason && (!m.payout_hold_until || new Date(m.payout_hold_until).getTime() > Date.now())) {
              // Et seulement si la retenue est toujours là : levée entre-temps par
              // `charge.dispute.closed`, ce passage laissait un versement retenu sans
              // motif ni terme, que rien ne libérait (relecture du 26/10/2026).
              const ret = await fetch(`${SUPABASE_URL}/rest/v1/missions?id=eq.${m.id}&payout_status=eq.pending&payout_hold_reason=eq.${encodeURIComponent(m.payout_hold_reason)}`, {
                method: "PATCH", headers: { ...headers, "Prefer": "return=representation" },
                body: JSON.stringify({ payout_status: "held" }),
              });
              const retenu = ret.ok ? await ret.json().catch(() => []) : [];
              if (Array.isArray(retenu) && retenu.length) {
                // Sans terme (opposition perdue) : pas de date à annoncer — elle
                // affichait « 1 janvier 1970 » (relecture du 24/10/2026).
                const finLe = m.payout_hold_until
                  ? new Date(m.payout_hold_until).toLocaleDateString("fr-FR", { timeZone: "Europe/Paris", day: "numeric", month: "long", year: "numeric" })
                  : null;
                console.error(`[versements] ${m.id} RETENU à l'émission : ${m.payout_hold_reason} (${finLe ? `jusqu'au ${finLe}` : "sans terme"}).`);
                await notifier({ user_id: m.prestataire_id, type: "system",
                  title: "Versement suspendu",
                  body: `Le versement de ${euros(m.payout_amount)} pour « ${m.metier || m.sector || "votre prestation"} » du ${m.date || "?"} est suspendu : `
                    + "le client a formé une opposition bancaire sur son paiement (CGPS art. 7.4). "
                    + (finLe ? `La retenue prend fin au plus tard le ${finLe}, et plus tôt si l'opposition est rejetée. `
                      : "La retenue est maintenue jusqu'à décision d'ALANE. ")
                    + "Vous pouvez la contester à direction@alane.fr.",
                }, SUPABASE_URL, headers).catch(e => console.error(`[versements] retenue non notifiée ${m.id} :`, e.message));
              } else {
                console.error(`[versements] ${m.id} devait être retenu mais n'a pas pu l'être (${ret.status}) — non versé ce passage.`);
              }
              continue;
            }

            // Verrou atomique : on passe en `processing` AVANT d'appeler Stripe.
            // Deux exécutions concurrentes du cron ne peuvent pas verser deux fois.
            const verrou = await fetch(
              // `status=eq.completed` : un litige ouvert pendant le traitement
              // (status → disputed) doit arrêter le virement (relecture du 29/09/2026).
              `${SUPABASE_URL}/rest/v1/missions?id=eq.${m.id}&payout_status=eq.pending&status=eq.completed`,
              { method: "PATCH", headers: { ...headers, "Prefer": "return=representation" },
                body: JSON.stringify({ payout_status: "processing" }) }
            );
            const pris = await verrou.json().catch(() => []);
            if (!Array.isArray(pris) || pris.length === 0) continue;

            try {
              const pr = await fetch(
                `${SUPABASE_URL}/rest/v1/profiles?id=eq.${m.prestataire_id}&select=stripe_account_id,stripe_account_status`,
                { headers }
              );
              const pd = await pr.json().catch(() => []);
              const pp = Array.isArray(pd) && pd[0];

              // Compte pas encore marqué actif : on relit chez Stripe avant de
              // bloquer. Le statut n'arrivait que par le webhook `account.updated`
              // (v1) ; les comptes créés en Accounts v2 depuis le 05/10/2026
              // émettent des événements v2, qu'il faut abonner à part.
              if (pp?.stripe_account_id && pp.stripe_account_status !== "enabled") {
                if (comptesRelus.has(pp.stripe_account_id)) {
                  pp.stripe_account_status = comptesRelus.get(pp.stripe_account_id);
                } else if (relecturesRestantes > 0) {
                  relecturesRestantes--;
                  pp.stripe_account_status = await rafraichirStatutCompte({
                    compteId: pp.stripe_account_id, statutConnu: pp.stripe_account_status,
                    stripeKey: (process.env.STRIPE_SECRET_KEY || "").replace(/\s/g, ""),
                    supabaseUrl: SUPABASE_URL, headers,
                  });
                  comptesRelus.set(pp.stripe_account_id, pp.stripe_account_status);
                }
              }

              if (!pp?.stripe_account_id || pp.stripe_account_status !== "enabled") {
                // Compte Connect pas encore actif : on repasse en attente. Le
                // webhook `account.updated` rattrapera le versement à l'activation.
                //
                // CE `continue` ÉTAIT MUET, et c'est le pire défaut de ce fichier :
                // le versement retombait en attente à chaque passage, indéfiniment,
                // sans une ligne de journal. Le back-office affichait « en retard »
                // et accusait le traitement automatique, qui tournait très bien —
                // il ne pouvait simplement pas verser, faute de compte de paiement
                // en face. On cherchait une panne d'horloge là où il manquait un
                // destinataire.
                bloquesSansConnect++;
                console.error(`[versements] prestation ${m.id} NON VERSÉE : le prestataire `
                  + `${m.prestataire_id} n'a pas de compte Stripe Connect actif `
                  + `(compte ${pp?.stripe_account_id ? `« ${pp.stripe_account_status || "sans statut"} »` : "absent"}). `
                  + "Le versement restera en attente tant que ce compte n'est pas activé.");
                await ecrireVerifie(`${SUPABASE_URL}/rest/v1/missions?id=eq.${m.id}`,
                  { payout_status: "pending" }, headers, `versements/retour en attente ${m.id}`);
                continue;
              }

              // Le montant a été figé à la clôture par api/missions.js. On ne le
              // recalcule PAS ici : la clôture plafonne les heures quand le
              // client n'a jamais arbitré un décalage d'horaire, sans réécrire
              // `actual_hours`. Refaire le calcul verserait plus que le facturé.
              const part = Number(m.payout_amount ?? 0);
              let net = Math.round(part * (1 - COMMISSION_V) * 100) / 100;

              // La COMPENSATION AUTOMATIQUE a été retirée le 16/08/2026.
              //
              // ALANE prélevait jusqu'à la moitié de chaque versement pour
              // récupérer une somme due. Les trois conseils consultés
              // convergent : c'est ce pouvoir autonome sur les fonds d'autrui —
              // avec le blocage et l'affectation — qui rend la qualification de
              // simple mandataire difficile à soutenir. Le troisième le range
              // explicitement parmi les fonctions « à éviter », qui « évoquent
              // davantage un opérateur financier qu'un simple intermédiaire ».
              //
              // Les créances ne disparaissent pas : elles restent enregistrées,
              // notifiées, et se règlent d'accord entre les parties ou par les
              // voies de droit commun (CGPS art. 8B.3 réécrit). Ce qui disparaît,
              // c'est le prélèvement d'office.
              const cents = Math.round(net * 100);

              if (cents < 100) {
                await ecrireVerifie(`${SUPABASE_URL}/rest/v1/missions?id=eq.${m.id}`,
                  { payout_status: "failed" }, headers, `versements/montant ${m.id}`);
                console.error(m.payout_amount == null
                  ? `[versements] montant absent — prestation ${m.id} : payout_amount non renseigné à la clôture, virement à faire à la main`
                  : `[versements] montant trop faible (${cents} c) — prestation ${m.id}`);
                continue;
              }

              // Un virement existe-t-il déjà ? Réponse perdue lors d'un essai
              // précédent, inscription échouée : il est retrouvé et inscrit, au
              // lieu d'être émis une seconde fois. Sans réponse : ancienne clé fixe, ci-dessous.
              const deja = await virementDejaEmis({ destination: pp.stripe_account_id, missionId: m.id, stripeKey: STRIPE_SK_V });
              // Lecture impossible (clé Stripe sans le droit de lire les
              // virements, panne) : on retombe sur l'ANCIENNE clé, fixe par
              // prestation. Jamais pire qu'avant : pas de double virement (la clé
              // fixe l'empêche), pas de blocage — seulement le réessai retardé de
              // 24 h que cette clé impose. Et on le dit.
              if (!deja.ok) {
                console.error(`[versements] virements existants illisibles pour ${m.id} (${deja.detail}) — `
                  + "clé fixe utilisée : un refus éventuel ne sera réessayé qu'après 24 h. "
                  + "Vérifier que la clé Stripe peut lire les virements (Transfers : Read).");
              }
              if (deja.ok && deja.id) {
                const inscritDeja = await ecrireVerifie(`${SUPABASE_URL}/rest/v1/missions?id=eq.${m.id}`,
                  { payout_status: "transferred", stripe_transfer_id: deja.id }, headers, `versements/virement ${deja.id} retrouvé`);
                console.error(`[versements] ${deja.id} déjà émis pour ${m.id} — ${inscritDeja ? "inscrit" : "NON inscrit"}, aucun second virement.`);
                continue;
              }

              // Paiement intégralement remboursé à la main chez Stripe : on ne verse
              // pas sur de l'argent rendu au client (api/_virement.js, 24/12/2026).
              // Réglée en partie en cashback, la carte n'a porté qu'une part du prix :
              // un remboursement légitime (litige, décalage…) plafonné à ce que la
              // carte a payé peut la vider alors qu'une part reste due au
              // prestataire (relecture du 25/12/2026) : seul un remboursement non
              // étiqueté par ALANE retient alors le versement (26/12/2026).
              const repris = await paiementRembourseEnEntier(m.stripe_payment_intent, STRIPE_SK_V,
                { horsAlaneSeulement: Number(m.cashback_applique) > 0 });
              // Retenue levée au back-office APRÈS ce contrôle : l'administrateur a
              // tranché, le versement part. Sans cela, le passage suivant
              // retrouvait le même remboursement et retenait de nouveau, sans fin —
              // le prestataire, prévenu d'un virement, n'était jamais payé
              // (relecture du 30/12/2026).
              if (repris.rembourse && await retenueLeveeApresControle(m.id, SUPABASE_URL, headers)) {
                console.error(`[versements] ${m.id} : paiement remboursé en entier, mais retenue levée au back-office — versement maintenu.`);
              } else if (repris.rembourse) {
                const retenu = await ecrireVerifie(`${SUPABASE_URL}/rest/v1/missions?id=eq.${m.id}&payout_status=eq.processing`,
                  // Sans motif : la liste des motifs de l'art. 7.4 (contrainte de la base)
                  // ne prévoit pas ce cas — ce n'est pas une retenue sur l'argent du
                  // prestataire, l'argent est déjà rendu. Levée au back-office, la
                  // vérification rejoue au passage suivant.
                  { payout_status: "held" },
                  headers, `versements/paiement remboursé ${m.id}`);
                // Non retenu : il retombe en attente plutôt que de rester « en
                // cours » à jamais (le traitement ne relit que l'attente) ; le
                // contrôle rejouera au passage suivant.
                if (!retenu) await ecrireVerifie(`${SUPABASE_URL}/rest/v1/missions?id=eq.${m.id}&payout_status=eq.processing`,
                  { payout_status: "pending" }, headers, `versements/retour en attente ${m.id}`);
                if (retenu) {
                  await fetch(`${SUPABASE_URL}/rest/v1/bo_logs`, { method: "POST", headers: { ...headers, "Prefer": "return=minimal" },
                    body: JSON.stringify({ action: "retenue_paiement_rembourse", target_id: m.id }) })
                    .then(r => { if (!r.ok) console.error(`[versements] retenue de ${m.id} non journalisée (${r.status}) — une levée au back-office sera de nouveau retenue.`); })
                    .catch(e => console.error(`[versements] retenue de ${m.id} non journalisée :`, e.message));
                }
                console.error(`[versements] ⚠️ ${m.id} NON VERSÉ : le paiement ${m.stripe_payment_intent} a été intégralement remboursé `
                  + `hors d'ALANE. Versement ${retenu ? "retenu" : "remis en attente"} — à trancher dans le back-office.`);
                continue;
              }

              const tr = await fetch("https://api.stripe.com/v1/transfers", {
                method: "POST",
                headers: {
                  "Authorization": `Bearer ${STRIPE_SK_V}`,
                  "Content-Type": "application/x-www-form-urlencoded",
                  // Clé d'un ESSAI, pas de la prestation : une clé fixe faisait
                  // rejouer par Stripe, 24 h durant, le refus du premier essai
                  // (api/_virement.js). Le doublon est écarté juste au-dessus.
                  "Idempotency-Key": deja.ok ? cleVersement(m.id) : `payout-${m.id}`,
                },
                body: new URLSearchParams({
                  amount: String(cents), currency: "eur", destination: pp.stripe_account_id,
                  "metadata[mission_id]": m.id, "metadata[prestataire_id]": m.prestataire_id,
                }).toString(),
              });
              const td = await tr.json().catch(() => ({}));

              if (tr.ok && td.id) {
                // Le virement EST parti. S'il n'est pas inscrit, la prestation reste
                // « processing » — jamais reprise, donc jamais versée deux fois —
                // mais le back-office l'ignore : l'échec doit se voir.
                const inscrit = await ecrireVerifie(`${SUPABASE_URL}/rest/v1/missions?id=eq.${m.id}`,
                  { payout_status: "transferred", stripe_transfer_id: td.id }, headers, `versements/virement ${td.id} ÉMIS`);
                if (!inscrit) console.error(`[versements] ${td.id} VERSÉ au prestataire ${m.prestataire_id} mais NON inscrit sur ${m.id} : `
                  + "passer payout_status à transferred et stripe_transfer_id à la main.");

                await notifier({ user_id: m.prestataire_id, type: "system", ref_id: m.id, ...avisDeVersement(m, cents / 100, "emis") },
                  SUPABASE_URL, headers).catch(e => console.error(`[versements] ${td.id} : prestataire non prévenu :`, e?.message));
                emis++;
                bilan.versements++;
                console.log(`[versements] ${td.id} → ${pp.stripe_account_id} (${(cents/100).toFixed(2)} €`
                  + `) — prestation ${m.id}`);
              } else if (refusPassager(td?.error, tr.status)) {
                // Refus PASSAGER : le versement repart au prochain passage.
                //
                // Le cas attendu est `balance_insufficient` : le virement puise
                // dans le solde DISPONIBLE d'ALANE, et un paiement par carte n'y
                // entre qu'après quelques jours. À 48 h, le refus est probable ;
                // il passait le versement en « échoué » pour toujours — aucun
                // réessai, aucun bouton — et le prestataire n'était jamais payé
                // (relecture du 30/09/2026).
                bloquesPassagers++;
                await ecrireVerifie(`${SUPABASE_URL}/rest/v1/missions?id=eq.${m.id}`,
                  { payout_status: "pending" }, headers, `versements/report ${m.id}`);
                console.error(`[versements] virement reporté — prestation ${m.id} : `
                  + `${td?.error?.code || tr.status} (${td?.error?.message || "refus passager"}). Nouvel essai au prochain passage.`);
              } else {
                await ecrireVerifie(`${SUPABASE_URL}/rest/v1/missions?id=eq.${m.id}`,
                  { payout_status: "failed" }, headers, `versements/refus ${m.id}`);
                console.error(`[versements] Stripe a refusé — prestation ${m.id} :`, td?.error?.message || tr.status,
                  "— versement « échoué » : à relancer depuis le back-office (Versements) une fois la cause réglée.");
                await notifier({ user_id: m.prestataire_id, type: "system", ref_id: m.id, ...avisDeVersement(m, cents / 100, "refuse") },
                  SUPABASE_URL, headers).catch(e => console.error(`[versements] refus ${m.id} : prestataire non prévenu :`, e?.message));
              }
            } catch (e) {
              // On ne laisse jamais une prestation coincée en `processing` :
              // elle ne serait plus jamais reprise par aucun passage.
              await ecrireVerifie(`${SUPABASE_URL}/rest/v1/missions?id=eq.${m.id}`,
                { payout_status: "pending" }, headers, `versements/reprise ${m.id}`);
              console.error(`[versements] échec sur ${m.id} :`, e.message);
            }
          }
          if (emis) console.log(`[versements] ${emis} virement(s) émis`);
          if (bloquesPassagers) {
            console.error(`[versements] ${bloquesPassagers} virement(s) REPORTÉS sur un refus passager de Stripe `
              + "(le plus souvent : solde disponible insuffisant, les paiements par carte n'y entrant qu'après "
              + "quelques jours). Ils repartent seuls aux passages suivants.");
          }
          // Un bilan qui ne compte que les succès laisse croire qu'il n'y avait
          // rien à faire.
          if (bloquesSansConnect) {
            console.error(`[versements] ${bloquesSansConnect} virement(s) IMPOSSIBLES : `
              + "prestataire sans compte Stripe Connect actif. Ils resteront en retard "
              + "à chaque passage tant que Connect n'est pas en place — ce n'est pas une "
              + "panne du traitement automatique.");
          }
        }
      } catch (e) {
        console.error("[versements] traitement interrompu :", e.message);
      }
    }
  }

  // ── « Invitez vos clients » : les récompenses dues (02/11/2026) ─────────
  //
  // Toutes les deux heures, comme les versements : un client invité dont la
  // première prestation d'au moins 50 € vient de passer sa fenêtre de
  // contestation reçoit ses frais de service en cashback, et le prestataire
  // qui l'a invité un mois offert (api/_invitation.js). Le traitement ne
  // dépend d'aucun chemin de validation : il rattrape tout ce qui est dû.
  //
  // En mode « rappels » SEULEMENT (relecture du 04/11/2026) : appelé à chaque
  // action, il passait avant la surveillance des documents à 7 h, et, le 1er du
  // mois à minuit, deux passages simultanés (mensuel et rappels) lisaient le
  // même plafond et pouvaient offrir chacun un mois — 7 sur 12 mois.
  if (queryAction === "reminders") try {
    const STRIPE_SK_I = (process.env.STRIPE_SECRET_KEY || "").replace(/\s/g, "");
    await recompenserInvitations({ supabaseUrl: SUPABASE_URL, headers, stripeKey: STRIPE_SK_I });
  } catch (e) {
    console.error("[invitation] traitement interrompu :", e.message);
  }

  // ── Garantie « mois sans proposition » (04/11/2026) ─────────────────────
  //
  // Les trois premiers jours du mois, à chaque passage des rappels : un abonné
  // à qui rien n'a été proposé le mois écoulé reçoit son mois suivant offert,
  // une seule fois (api/_garantie.js). Plusieurs passages plutôt qu'un seul :
  // une panne passagère reporte l'examen au passage suivant au lieu de faire
  // perdre le mois ; la réservation conditionnelle n'offre jamais deux fois.
  if (queryAction === "reminders") try {
    if (estDebutDeMois()) {
      const STRIPE_SK_G = (process.env.STRIPE_SECRET_KEY || "").replace(/\s/g, "");
      await appliquerGarantie({ supabaseUrl: SUPABASE_URL, headers, stripeKey: STRIPE_SK_G });
    }
  } catch (e) {
    console.error("[garantie] traitement interrompu :", e.message);
  }

  // ═══════════════════════════════════════════════════════════════════════
  // Conservation des documents — CGPS art. 14.4 (purge RGPD) et 19.1 (RC Pro)
  // ═══════════════════════════════════════════════════════════════════════
  //
  // Deux promesses écrites que rien n'exécutait : les pièces d'identité
  // dormaient indéfiniment dans le stockage, et une RC Pro périmée depuis deux
  // ans passait inaperçue.
  //
  // Une fois par jour suffit — la fenêtre est en mois, pas en heures. Le
  // traitement passe toutes les deux heures : on ne l'exécute qu'au premier
  // passage suivant minuit, pour ne pas relancer douze fois le même prestataire.
  {
    const heureUTC = new Date().getUTCHours();
    let purges = 0, resiliations = 0;
    if (heureUTC < 2) {
      // ── Purge des positions GPS ──
      //
      // `tracking_positions` n'était purgée par rien. Chaque prestation y
      // laissait un point, conservé indéfiniment : à l'échelle de quelques
      // milliers de prestations, cela dessine les déplacements des prestataires
      // sur des mois, alors que la finalité — permettre au client de suivre
      // l'arrivée — s'éteint avec la prestation.
      //
      // Le partage lui-même est borné à la fenêtre de la prestation
      // (`fenetrePartagePosition`), qui se ferme une heure après la fin. Vingt-
      // quatre heures laissent donc une marge confortable, y compris pour une
      // prestation qui aurait débordé.
      try {
        const limite = new Date(Date.now() - 24 * 3600000).toISOString();
        const pRes = await fetch(
          `${SUPABASE_URL}/rest/v1/tracking_positions?updated_at=lt.${encodeURIComponent(limite)}`,
          { method: "DELETE", headers: { ...headers, "Prefer": "return=representation" } }
        );
        if (!pRes.ok) {
          const detail = await pRes.text().catch(() => "");
          console.error(`[positions] purge impossible (${pRes.status}) : ${detail.slice(0, 200)}`);
        } else {
          const supprimees = await pRes.json().catch(() => []);
          if (Array.isArray(supprimees) && supprimees.length > 0) {
            console.log(`[positions] ${supprimees.length} position(s) GPS purgée(s)`);
          }
        }
      } catch (e) {
        console.error("[positions] purge interrompue :", e.message);
      }

      // ── Purge des pièces d'identité (art. 14.4) ──
      try {
        const dRes = await fetch(
          `${SUPABASE_URL}/rest/v1/documents`
          + `?purged_at=is.null&type=in.(${TYPES_A_PURGER.join(",")})`
          + `&select=id,prestataire_id,type,storage_path,verified,verified_at,created_at,purged_at`
          + `&limit=500`,
          { headers }
        );
        if (!dRes.ok) {
          const detail = await dRes.text().catch(() => "");
          console.error(`[conservation] lecture des documents impossible (${dRes.status}) : ${detail.slice(0, 200)}`
            + " — vérifier que la migration 2026-08-14_conservation_documents.sql est appliquée.");
        } else {
          const docs = await dRes.json().catch(() => []);
          const aSupprimer = (Array.isArray(docs) ? docs : [])
            .map(d => ({ d, verdict: aPurger(d) }))
            .filter(x => x.verdict.purger && x.d.storage_path);

          for (const { d, verdict } of aSupprimer) {
            // Le FICHIER part, la LIGNE reste. Elle est la preuve que la
            // vérification a eu lieu — obligation de vigilance (art. L8222-1
            // du Code du travail, CGPS art. 10B.8 et 10D.4). Supprimer la ligne
            // effacerait la démarche en même temps que la pièce.
            //
            // Casse du bucket : « Documents » avec une majuscule. Une erreur de
            // casse a empêché toute suppression de fichier pendant des mois.
            const del = await fetch(`${SUPABASE_URL}/storage/v1/object/Documents`, {
              method: "DELETE", headers,
              body: JSON.stringify({ prefixes: [d.storage_path] }),
            }).catch(e => { console.error(`[conservation] suppression ${d.storage_path} :`, e.message); return null; });

            if (!del || !del.ok) {
              // On n'écrit surtout pas `purged_at` : la ligne serait marquée
              // purgée alors que le fichier est toujours là, et plus rien ne
              // repasserait dessus. Le silence ici, c'est la pièce d'identité
              // qu'on croit supprimée et qui ne l'est pas.
              console.error(`[conservation] fichier NON supprimé (${del?.status}) — document ${d.id}, `
                + `chemin ${d.storage_path}. Il sera repris au prochain passage.`);
              continue;
            }

            const maj = await fetch(`${SUPABASE_URL}/rest/v1/documents?id=eq.${d.id}`, {
              method: "PATCH", headers: { ...headers, "Prefer": "return=minimal" },
              body: JSON.stringify({ purged_at: new Date().toISOString(), storage_path: null }),
            }).catch(() => null);
            if (!maj || !maj.ok) {
              console.error(`[conservation] document ${d.id} : fichier supprimé mais ligne non marquée (${maj?.status})`);
              continue;
            }
            purges++;
            console.log(`[conservation] ${d.type} purgé (${verdict.cause}) — document ${d.id}`);
          }
          if (purges) console.log(`[conservation] ${purges} pièce(s) d'identité supprimée(s)`);
        }
      } catch (e) {
        console.error("[conservation] purge interrompue :", e.message);
      }

      // ── Résiliations arrivées à échéance (CGPS art. 16.2, P2B) ──
      //
      // Un préavis qu'on ne suit pas d'effet n'est pas un préavis : le compte
      // resterait ouvert indéfiniment, et la décision notifiée à l'intéressé ne
      // serait jamais appliquée. Le contraire est aussi vrai — c'est pourquoi
      // la date est vérifiée ici, et non au moment de la programmation.
      try {
        const maintenantIso = new Date().toISOString();
        const rRes = await fetch(
          `${SUPABASE_URL}/rest/v1/profiles?resiliation_prevue_at=lte.${encodeURIComponent(maintenantIso)}`
          + `&select=id,resiliation_prevue_at,resiliation_motif&limit=100`,
          { headers }
        );
        if (!rRes.ok) {
          if (rRes.status !== 400) console.error(`[resiliation] lecture impossible (${rRes.status})`);
        } else {
          const aResilier = await rRes.json().catch(() => []);
          for (const p of (Array.isArray(aResilier) ? aResilier : [])) {
            // Une prestation en cours bloque la résiliation : le client attend
            // quelqu'un, et le prestataire attend son versement. On repousse
            // plutôt que de laisser les deux sans interlocuteur.
            const enCours = await fetch(
              `${SUPABASE_URL}/rest/v1/missions?or=(client_id.eq.${p.id},prestataire_id.eq.${p.id})`
              + `&status=in.(${STATUTS_EN_COURS.join(",")})&select=id&limit=1`,
              { headers }
            ).catch(() => null);
            const rows = enCours?.ok ? await enCours.json().catch(() => null) : null;
            if (!Array.isArray(rows)) {
              console.error(`[resiliation] ${p.id} reportée : prestations illisibles (${enCours?.status})`);
              continue;
            }
            if (rows.length > 0) {
              console.log(`[resiliation] ${p.id} reportée : prestation en cours`);
              continue;
            }

            // Idem pour un versement encore dû : supprimer le compte le ferait
            // disparaître avec l'argent.
            const du = await fetch(
              `${SUPABASE_URL}/rest/v1/missions?prestataire_id=eq.${p.id}`
              + `&payout_status=in.(${VERSEMENTS_DUS.join(",")})&select=id&limit=1`,
              { headers }
            ).catch(() => null);
            const duRows = du?.ok ? await du.json().catch(() => null) : null;
            if (!Array.isArray(duRows)) {
              console.error(`[resiliation] ${p.id} reportée : versements illisibles (${du?.status})`);
              continue;
            }
            if (duRows.length > 0) {
              console.log(`[resiliation] ${p.id} reportée : versement encore dû`);
              continue;
            }

            // Une somme due à ALANE partait avec le compte (étude du 13/10/2026).
            // Reportée chaque jour tant qu'elle est ouverte : en erreur dans le
            // journal, pour qu'elle soit tranchée au back-office.
            const dues = await creancesOuvertes(p.id, SUPABASE_URL, headers, "resiliation");
            if (!dues.lisible) {
              console.error(`[resiliation] ${p.id} reportée : sommes dues illisibles`);
              continue;
            }
            if (dues.nombre > 0) {
              console.error(`[resiliation] ${p.id} reportée : ${dues.total} € dus à ALANE (active ou contestée) — à régler ou trancher au back-office`);
              continue;
            }

            // Mêmes étapes que les deux autres suppressions (api/_suppression.js).
            // Seul le compte d'authentification était supprimé : l'abonnement
            // Stripe continuait de prélever, et les pièces d'identité restaient
            // dans le stockage.
            if (!await resilierAbonnement(p.id, SUPABASE_URL, headers, "resiliation")) {
              console.error(`[resiliation] ${p.id} reportée : abonnement non résilié — sera repris demain`);
              continue;
            }
            await anonymiserPrestations(p.id, SUPABASE_URL, headers, "resiliation");
            await fetch(`${SUPABASE_URL}/rest/v1/candidatures?prestataire_id=eq.${p.id}`, { method: "DELETE", headers })
              .catch(e => console.error(`[resiliation] candidatures de ${p.id} non effacées :`, e.message));
            if (!await effacerPieces(p.id, SUPABASE_URL, headers, "resiliation")) {
              console.error(`[resiliation] ${p.id} reportée : pièces non effacées du stockage — sera repris demain`);
              continue;
            }
            // La résiliation à l'échéance est le chemin des exclusions décidées
            // par ALANE : le compte n'était inscrit nulle part sur la liste
            // anti-recréation, et revenait avec un quota gratuit neuf (décision
            // D4, 14/10/2026). Empreintes prises juste avant la suppression du
            // compte, qui emporte le profil ; un échec est journalisé, il ne
            // retient pas la résiliation.
            let empreinteBL = null;
            try {
              const [rU, rP] = await Promise.all([
                fetch(`${SUPABASE_URL}/auth/v1/admin/users/${p.id}`, { headers }),
                fetch(`${SUPABASE_URL}/rest/v1/profiles?id=eq.${p.id}&select=rib,siret,tel,missions_completed_month,plan_abonnement`, { headers }),
              ]);
              const u = rU.ok ? await rU.json().catch(() => ({})) : {};
              const lignesP = rP.ok ? await rP.json().catch(() => []) : [];
              const pr = (Array.isArray(lignesP) && lignesP[0]) || {};
              const meta = u.user_metadata || {};
              if (!rU.ok || !rP.ok) console.error(`[resiliation] identifiants de ${p.id} incomplets (${rU.status}/${rP.status}) — empreinte partielle`);
              empreinteBL = ligneListeNoire(
                { email: u.email, telephone: meta.telephone || pr.tel, iban: pr.rib, siret: pr.siret || meta.siret || meta.kbis },
                {
                  reason: `resiliation_echeance${p.resiliation_motif ? `: ${String(p.resiliation_motif).slice(0, 200)}` : ""}`,
                  missions_completed_month: pr.missions_completed_month || 0,
                  plan_abonnement: pr.plan_abonnement || "free",
                });
            } catch (e) {
              console.error(`[resiliation] empreinte anti-recréation non calculée pour ${p.id} :`, e.message);
            }
            if (!await supprimerCompteAuth(p.id, SUPABASE_URL, headers, "resiliation")) {
              console.error(`[resiliation] compte ${p.id} NON supprimé — sera repris demain`);
              continue;
            }
            await inscrireListeNoire(SUPABASE_URL, headers, empreinteBL, `resiliation ${p.id}`);
            resiliations++;
            console.log(`[resiliation] compte ${p.id} résilié à l'échéance du préavis`);
          }
          if (resiliations) console.log(`[resiliation] ${resiliations} compte(s) résilié(s)`);
        }
      } catch (e) {
        console.error("[resiliation] traitement interrompu :", e.message);
      }

      // Les attestations RC Pro étaient surveillées ICI, seules de tous les
      // documents. Le traitement est passé le 11/09/2026 dans le balayage
      // quotidien `?action=documents`, qui applique la même règle — même
      // préavis de trente jours, même tolérance de trente jours, article 19.1
      // des CGPS — à TOUTES les pièces datées : URSSAF, titre de séjour, carte
      // professionnelle, pièce d'identité.
      //
      // Le laisser ici en plus aurait fait partir deux relances pour la même
      // attestation, et c'est précisément le défaut que ce projet paie le plus
      // cher : une règle appliquée sur deux chemins qui finissent par diverger.
    }
  }

  // ═══════════════════════════════════════════════════════════════════════
  // Récapitulatif annuel des revenus — article 242 bis, II du CGI
  // ═══════════════════════════════════════════════════════════════════════
  //
  // L'opérateur de plateforme adresse EN JANVIER, à chaque utilisateur, le
  // montant brut qu'il a perçu l'année précédente. Rien ne le faisait.
  //
  // Le traitement passe toutes les deux heures : sans garde, le même courriel
  // partirait des centaines de fois en janvier. `recapitulatif_annuel_at` porte
  // la date du dernier envoi, et `recapitulatifDejaEnvoye` la compare à l'année
  // récapitulée.
  {
    const anneeRecap = anneeARecapituler();
    const RESEND_API_KEY_GLOBAL = (process.env.RESEND_API_KEY || "").replace(/\s/g, "");
    // RESEND_FROM porte des espaces SIGNIFICATIFS — « ALANE <no-reply@… > » — et
    // ne doit donc pas être nettoyé (règle CLAUDE.md 1.4, exception explicite).
    const RESEND_FROM_GLOBAL = process.env.RESEND_FROM || "onboarding@resend.dev";
    let recapEnvoyes = 0;
    if (anneeRecap && RESEND_API_KEY_GLOBAL) {
      try {
        const debut = `${anneeRecap}-01-01`;
        const fin   = `${anneeRecap + 1}-01-01`;

        // Page par page (api/_lignes.js) : au-delà de mille prestataires, les
        // suivants ne recevaient jamais leur récapitulatif annuel.
        let tousProfils = null;
        try {
          tousProfils = await lireTout(
            `${SUPABASE_URL}/rest/v1/profiles?role=eq.prestataire&select=id,prenom,recapitulatif_annuel_at`,
            headers);
        } catch (e) {
          console.error(`[recapitulatif] profils illisibles : ${e.message}`
            + " — vérifier que la migration 2026-08-16_conformite_dac7.sql est appliquée.");
        }
        if (tousProfils) {
          const profils = tousProfils
            .filter(p => !recapitulatifDejaEnvoye(p.recapitulatif_annuel_at, anneeRecap));

          for (const p of profils) {
            try {
              const mRes = await fetch(
                `${SUPABASE_URL}/rest/v1/missions?prestataire_id=eq.${p.id}`
                + `&date=gte.${debut}&date=lt.${fin}`
                + `&select=payout_status,payout_amount,payout_compensation`,
                { headers }
              );
              if (!mRes.ok) continue;
              const recap = recapitulatifAnnuel(await mRes.json().catch(() => []));

              // Aucune prestation versée : pas de récapitulatif. Envoyer « vous
              // avez perçu 0 € » à quelqu'un qui n'a jamais travaillé avec ALANE
              // n'informe personne et ressemble à une erreur.
              if (recap.operations === 0) continue;

              const uRes = await fetch(`${SUPABASE_URL}/auth/v1/admin/users/${p.id}`, { headers });
              const uData = await uRes.json().catch(() => ({}));
              if (!uData?.email) continue;

              const eur = (v) => v.toFixed(2).replace(".", ",");
              const envoi = await fetch("https://api.resend.com/emails", {
                method: "POST",
                headers: { "Authorization": `Bearer ${RESEND_API_KEY_GLOBAL}`, "Content-Type": "application/json" },
                body: resendBody({
                  from: RESEND_FROM_GLOBAL,
                  to: uData.email,
                  subject: `Récapitulatif ${anneeRecap} de vos revenus ALANE`,
                  html: `<div style="font-family:sans-serif;max-width:560px;margin:auto;background:#0A1628;color:#fff;padding:32px;border-radius:16px">
                    <h2 style="color:#A29BFE;margin:0 0 12px">Récapitulatif ${anneeRecap}</h2>
                    <p>Bonjour ${esc(p.prenom || "")},</p>
                    <p>Conformément à l'article 242 bis du Code général des impôts, voici le récapitulatif
                    des sommes perçues via ALANE en ${anneeRecap}. Il vous est adressé pour vos déclarations,
                    et une copie en est transmise à l'administration fiscale.</p>
                    <table style="width:100%;border-collapse:collapse;margin:20px 0">
                      <tr><td style="padding:8px 0;color:rgba(255,255,255,0.6)">Prestations réglées</td>
                          <td style="text-align:right;font-weight:700">${recap.operations}</td></tr>
                      <tr><td style="padding:8px 0;color:rgba(255,255,255,0.6)">Montant brut perçu</td>
                          <td style="text-align:right;font-weight:800;color:#A29BFE;font-size:18px">${eur(recap.brut)} €</td></tr>
                      ${recap.retenues > 0 ? `<tr><td style="padding:8px 0;color:rgba(255,255,255,0.6)">dont retenues (CGPS art. 8B.3)</td>
                          <td style="text-align:right;font-weight:700">${eur(recap.retenues)} €</td></tr>
                      <tr><td style="padding:8px 0;color:rgba(255,255,255,0.6)">Versé sur votre compte</td>
                          <td style="text-align:right;font-weight:700">${eur(recap.verse)} €</td></tr>` : ""}
                    </table>
                    <p style="font-size:13px;color:rgba(255,255,255,0.7);line-height:1.7">
                      <strong style="color:#fff">${esc(INFORMATION_FISCALE.titre)}</strong><br/>
                      ${esc(INFORMATION_FISCALE.texte).replace(/\n/g, "<br/>")}
                    </p>
                    <p style="font-size:12px;color:rgba(255,255,255,0.5);margin-top:20px">
                      C'est le montant BRUT qui est déclaré : il n'est pas net de vos cotisations,
                      que vous restez seul à devoir régler.
                    </p>
                    <p style="margin-top:24px;color:rgba(255,255,255,0.5);font-size:12px">L'équipe ALANE · <a href="https://www.alane.fr" style="color:#7C6FE0;text-decoration:none;">www.alane.fr</a></p>
                  </div>`,
                }),
              }).catch(e => { console.error(`[recapitulatif] envoi échoué pour ${p.id} :`, e.message); return null; });

              // La date n'est écrite QUE si l'envoi a réussi : la marquer d'office
              // ferait croire à une obligation remplie qui ne l'est pas, et le
              // prestataire n'aurait jamais son récapitulatif.
              if (!envoi || !envoi.ok) {
                console.error(`[recapitulatif] non envoyé à ${p.id} (${envoi?.status}) — sera repris au prochain passage`);
                continue;
              }
              await fetch(`${SUPABASE_URL}/rest/v1/profiles?id=eq.${p.id}`, {
                method: "PATCH", headers: { ...headers, "Prefer": "return=minimal" },
                body: JSON.stringify({ recapitulatif_annuel_at: new Date().toISOString() }),
              }).catch(e => console.error(`[recapitulatif] date non enregistrée pour ${p.id} :`, e.message));
              recapEnvoyes++;
            } catch (e) {
              console.error(`[recapitulatif] échec sur ${p.id} :`, e.message);
            }
          }
          if (recapEnvoyes) console.log(`[recapitulatif] ${recapEnvoyes} récapitulatif(s) ${anneeRecap} envoyé(s)`);
        }
      } catch (e) {
        console.error("[recapitulatif] traitement interrompu :", e.message);
      }
    }
  }

  // ── Dossiers prestataires en attente : prévenir ALANE ─────────────
  //
  // POURQUOI CE BALAYAGE EXISTE
  //
  // L'alerte partait d'un appel lancé par le NAVIGATEUR juste après la création
  // du compte (`notify_signup` dans api/support.js). Deux défauts la rendaient
  // muette :
  //
  //   • l'appel est en `.catch(() => {})` côté front, et un `.catch()` n'attrape
  //     que les erreurs réseau. Un 401 se résout normalement et disparaît sans
  //     laisser de trace. Or l'appel exige un jeton, et `signUp()` ne renvoie
  //     pas toujours de session — quand la confirmation par e-mail est active,
  //     il n'y en a aucune ;
  //   • le navigateur peut être fermé ou perdre le réseau avant la fin.
  //
  // Une alerte dont l'envoi dépend d'un navigateur n'est pas une alerte. Huit
  // comptes attendaient une validation que personne ne savait en attente, dont
  // un depuis le 5 août.
  //
  // Ce balayage ne dépend de rien : il relève les comptes prestataires en
  // attente jamais signalés, envoie UN courriel qui les liste, et les marque.
  // `notify_signup` marque lui aussi quand il réussit — l'alerte immédiate est
  // conservée quand elle fonctionne, et n'est pas redoublée.
  // ── Les comptes SANS profil : ce que le balayage suivant ne peut pas voir ──
  //
  // Le relevé ci-dessous part de `profiles`. Or une inscription peut échouer
  // APRÈS la création du compte d'authentification et AVANT celle du profil :
  // il n'y a alors aucune ligne à relever, et le dossier est invisible partout
  // — pas d'alerte immédiate, pas de rattrapage, pas de trace dans le
  // back-office. Le candidat, lui, ne peut ni se réinscrire ni se connecter.
  //
  // C'est arrivé le 31/08/2026 : un prestataire a rempli les sept étapes, et
  // personne n'a jamais su qu'il s'était inscrit.
  //
  // Ce balayage part donc de `auth.users`, la seule source qui fasse foi pour
  // « quelqu'un s'est inscrit ». Il reconstruit le profil manquant — le dossier
  // rejoint alors le flux normal et sera signalé par le relevé suivant, dans le
  // même passage.
  {
    try {
      const utilisateurs = [];
      let page = 1;
      while (page <= 10) {
        const r = await fetch(`${SUPABASE_URL}/auth/v1/admin/users?per_page=1000&page=${page}`, { headers });
        if (!r.ok) {
          console.error(`[orphelins] liste des comptes illisible (${r.status}) — balayage abandonné.`);
          break;
        }
        const d = await r.json().catch(() => ({}));
        const lot = Array.isArray(d.users) ? d.users : [];
        utilisateurs.push(...lot);
        if (lot.length < 1000) break;
        page++;
      }

      if (utilisateurs.length > 0) {
        // Lecture complète (api/_lignes.js). Elle s'arrêtait à 1 000 profils :
        // tous les comptes suivants passaient pour orphelins, et chaque passage
        // les relisait un par un — 1 771 appels inutiles sur la recette, cause
        // probable de la lenteur de la tâche planifiée (08/10/2026).
        const profils = await lireTout(`${SUPABASE_URL}/rest/v1/profiles?select=id`, headers)
          .catch(e => { console.error("[orphelins] profils illisibles :", e.message); return null; });
        if (!Array.isArray(profils)) {
          console.error("[orphelins] profils illisibles — aucune réparation tentée.");
        } else {
          const connus = new Set(profils.map(p => p.id));
          // Quinze minutes de battement : une inscription en cours a le droit
          // de finir toute seule. Réparer trop tôt, ce serait courir contre le
          // navigateur de quelqu'un qui est encore devant son écran.
          const limite = Date.now() - 15 * 60 * 1000;
          const orphelins = utilisateurs.filter(u =>
            u?.id && !connus.has(u.id) && new Date(u.created_at).getTime() < limite
          );

          let repares = 0;
          for (const u of orphelins) {
            // Le rôle n'est pas devinable : ici, on décide pour quelqu'un
            // d'absent. Un compte sans rôle déclaré est signalé, pas rangé
            // d'office du côté client.
            if (!roleDeclare(u)) {
              console.error(`[orphelins] ${u.id} (${u.email || "sans email"}) : aucun rôle déclaré — à traiter à la main.`);
              continue;
            }
            const { cree, motif } = await creerProfilSiAbsent(u, SUPABASE_URL, headers);
            if (cree) {
              repares++;
              console.log(`[orphelins] profil ${roleDeclare(u)} reconstruit pour ${u.email || u.id} `
                + `(inscrit le ${new Date(u.created_at).toLocaleDateString("fr-FR")}).`);
            } else if (motif && !/déjà/.test(motif)) {
              console.error(`[orphelins] ${u.id} non réparé : ${motif}`);
            }
          }
          if (orphelins.length > 0) {
            console.log(`[orphelins] ${orphelins.length} compte(s) sans profil, ${repares} réparé(s).`);
          }
          bilan.orphelins = repares;
        }
      }
    } catch (e) {
      console.error("[orphelins] balayage interrompu :", e.message);
    }
  }

  // ── Accusé de réception de l'inscription (29/09/2026) ─────────────────
  //
  // Alexandre l'envoyait à la main : celui que l'écran d'inscription devait
  // déclencher ne partait presque jamais (aucune session tant que l'adresse
  // n'est pas confirmée). Ici, rien ne dépend du navigateur. Voir
  // api/_accuse_inscription.js — texte, règle d'envoi unique.
  {
    try {
      const aPrevenir = await fetch(
        `${SUPABASE_URL}/rest/v1/profiles?role=eq.prestataire&status=eq.pending`
        // Les plus récents d'abord : un compte dont l'envoi échoue à chaque fois
        // (adresse refusée) ne doit pas priver les nouveaux inscrits de l'accusé.
        + `&accuse_inscription_at=is.null&select=id&order=created_at.desc&limit=50`,
        { headers }
      );
      const lignes = await aPrevenir.json().catch(() => null);
      if (!aPrevenir.ok || !Array.isArray(lignes)) {
        console.error(`[accusé d'inscription] relevé illisible (${aPrevenir.status}) — aucun envoi ce passage.`);
      } else {
        let envoyes = 0;
        for (const { id } of lignes) {
          const u = await fetch(`${SUPABASE_URL}/auth/v1/admin/users/${id}`, { headers });
          const ud = u.ok ? await u.json().catch(() => null) : null;
          if (!ud?.email) { console.error(`[accusé d'inscription] adresse de ${id} illisible (${u.status}) — reporté.`); continue; }
          if (await envoyerAccuseInscription(id, ud.email, SUPABASE_URL, headers) === "envoye") envoyes++;
        }
        if (lignes.length) console.log(`[accusé d'inscription] ${envoyes}/${lignes.length} envoyé(s).`);
      }
    } catch (e) {
      console.error("[accusé d'inscription] passage interrompu :", e.message);
    }
  }

  {
    try {
      const enAttenteRes = await fetch(
        `${SUPABASE_URL}/rest/v1/profiles?role=eq.prestataire&status=eq.pending`
        + `&alerte_inscription_at=is.null&select=id,prenom,nom,created_at`
        + `&order=created_at.asc&limit=100`,
        { headers }
      );
      if (!enAttenteRes.ok) {
        const detail = await enAttenteRes.text().catch(() => "");
        console.error(`[inscriptions] relevé impossible (${enAttenteRes.status}) : ${detail.slice(0, 200)}`
          + " — vérifier que la migration 2026-08-24_alerte_inscription_prestataire.sql est appliquée.");
      } else {
        const aSignaler = await enAttenteRes.json().catch(() => []);
        if (Array.isArray(aSignaler) && aSignaler.length) {
          // Le total en attente, y compris les comptes déjà signalés : un dossier
          // signalé une fois puis oublié reste un dossier oublié.
          let totalEnAttente = aSignaler.length;
          try {
            const cnt = await fetch(
              `${SUPABASE_URL}/rest/v1/profiles?role=eq.prestataire&status=eq.pending&select=id`,
              { headers: { ...headers, "Prefer": "count=exact", "Range": "0-0" } }
            );
            const plage = cnt.headers.get("content-range") || "";
            const n = Number(String(plage).split("/")[1]);
            if (Number.isFinite(n)) totalEnAttente = n;
          } catch { /* le total exact n'est qu'un confort : la liste, elle, est juste */ }

          // Les adresses e-mail vivent dans `auth.users`, pas dans `profiles`.
          const emails = {};
          try {
            for (const u of await lireComptesAuth(SUPABASE_URL, headers)) emails[u.id] = u.email || "";
          } catch (e) {
            console.error("[inscriptions] adresses illisibles :", e.message);
          }

          const lignes = aSignaler.map(p => {
            const nom = [p.prenom, p.nom].filter(Boolean).join(" ") || "(sans nom)";
            const depuis = p.created_at ? new Date(p.created_at).toLocaleDateString("fr-FR") : "—";
            return `<tr>`
              + `<td style="padding:8px 0;border-bottom:1px solid #eee;font-weight:600">${escEmail(nom)}</td>`
              + `<td style="padding:8px 0;border-bottom:1px solid #eee">${escEmail(emails[p.id] || "")}</td>`
              + `<td style="padding:8px 0;border-bottom:1px solid #eee;color:#888;white-space:nowrap">${escEmail(depuis)}</td>`
              + `</tr>`;
          }).join("");

          const lien = appUrl();
          const html = emailHtml(`
            <p><strong>${aSignaler.length} dossier${aSignaler.length > 1 ? "s" : ""} prestataire${aSignaler.length > 1 ? "s" : ""}</strong>
               attend${aSignaler.length > 1 ? "ent" : ""} votre validation.</p>
            <table style="width:100%;border-collapse:collapse;margin:16px 0">
              <tr><th style="text-align:left;padding:6px 0;color:#888;font-weight:600;font-size:13px">Nom</th>
                  <th style="text-align:left;padding:6px 0;color:#888;font-weight:600;font-size:13px">Email</th>
                  <th style="text-align:left;padding:6px 0;color:#888;font-weight:600;font-size:13px">Inscrit le</th></tr>
              ${lignes}
            </table>
            <p>Tant que leur dossier n'est pas examiné, ces comptes n'apparaissent dans aucun
               catalogue et ne reçoivent aucune proposition.</p>
            <p style="color:#888;font-size:13px">${totalEnAttente} compte${totalEnAttente > 1 ? "s" : ""} prestataire${totalEnAttente > 1 ? "s" : ""} en attente au total.</p>
            <p style="text-align:center;margin:24px 0"><a href="${lien}?bo=1"
               style="background:#7C6FE0;color:#fff;padding:12px 28px;border-radius:8px;text-decoration:none;font-weight:700">Ouvrir le backoffice</a></p>
          `);

          // ADMIN_EMAIL n'est PAS dépouillé de ses espaces : c'est l'exception
          // documentée de la règle 1.4, elle vaut couramment « ALANE <adresse> ».
          const destinataire = (process.env.ADMIN_EMAIL || "").trim() || "direction@alane.fr";
          const envoye = await sendEmail({
            to: destinataire,
            subject: `👤 ${aSignaler.length} dossier${aSignaler.length > 1 ? "s" : ""} prestataire${aSignaler.length > 1 ? "s" : ""} à valider`,
            html,
          });

          // On ne marque QUE si l'envoi a été accepté : marquer un envoi qui a
          // échoué revient à perdre définitivement ces comptes, sans que rien
          // ne le signale. `sendEmail` renvoie `true` sur acceptation, et a déjà
          // journalisé le refus le cas échéant.
          if (envoye === true) {
            const maintenant = new Date().toISOString();
            const ids = aSignaler.map(p => p.id);
            const maj = await fetch(
              `${SUPABASE_URL}/rest/v1/profiles?id=in.(${ids.join(",")})`,
              {
                method: "PATCH",
                headers: { ...headers, "Prefer": "return=minimal" },
                body: JSON.stringify({ alerte_inscription_at: maintenant }),
              }
            );
            if (!maj.ok) {
              const detail = await maj.text().catch(() => "");
              console.error(`[inscriptions] marquage refusé (${maj.status}) : ${detail.slice(0, 200)}`
                + " — l'alerte repartira au prochain passage.");
            } else {
              bilan.inscriptions = ids.length;
              console.log(`[inscriptions] ${ids.length} dossier(s) signalé(s) à ${destinataire}.`);
            }
          } else {
            console.error("[inscriptions] alerte NON envoyée — les dossiers restent à signaler.");
          }
        }
      }
    } catch (e) {
      console.error("[inscriptions] balayage interrompu :", e.message);
    }
  }

  // ══════════════════════════════════════════════════════════════════════
  // Mode « documents » — la péremption des pièces du dossier
  // ══════════════════════════════════════════════════════════════════════
  //
  // Une attestation URSSAF vaut six mois, une RC Pro s'arrête à une date, une
  // carte CNAPS dure cinq ans. Rien ne surveillait ces dates : un prestataire
  // validé en janvier avec une assurance expirant en mars restait actif
  // indéfiniment, et la plateforme continuait de l'envoyer chez des clients.
  //
  // Ce balayage fait deux choses, et deux seulement :
  //   • il PRÉVIENT quand l'échéance approche — au plus une fois par semaine,
  //     parce qu'une relance quotidienne finit par être filtrée ;
  //   • il RETIRE l'accès aux prestations quand un document bloquant est
  //     périmé. « Bloquant » ne veut pas dire « tous » : un justificatif de
  //     domicile de quatre mois ne met personne en danger, une RC Pro périmée
  //     si. Suspendre pour un motif disproportionné pousse à désactiver la
  //     règle entière — et c'est alors l'assurance qui n'est plus surveillée.
  //
  // Ce qu'il ne fait PAS : toucher aux prestations déjà attribuées.
  // `missions_enabled` ferme l'accès aux NOUVELLES prestations ; celles qui
  // sont en cours vont à leur terme. Annuler la prestation de demain parce
  // qu'une attestation expire aujourd'hui punirait le client.
  if (queryAction === "documents") {
    // Défini ici, appelé APRÈS la surveillance des documents — et aussi quand
    // celle-ci échoue : il en dépendait, et sautait avec elle (relecture du 04/11/2026).
    const balayerModeration = async () => {
      // ── Modération : services à caractère sexuel (02/11/2026) ──────────
      //
      // Une fois par jour, la présentation et le CV des prestataires et les
      // demandes des dernières 24 h sont relus : un mot sans ambiguïté ouvre un
      // ticket au back-office, une seule fois par contenu (api/_moderation.js).
      // Rien n'est bloqué ni suspendu automatiquement.
      //
      // Il passe APRÈS la surveillance des documents : placé en tête, la lecture de
      // tous les comptes et les tickets créés un à un pouvaient épuiser le temps
      // de la fonction avant les échéances et les suspensions (relecture du 03/11/2026).
      try {
        const depuis = new Date(Date.now() - 864e5).toISOString();
        const [comptes, profils, demandes] = await Promise.all([
          lireComptesAuth(SUPABASE_URL, headers),
          lireTout(`${SUPABASE_URL}/rest/v1/profiles?role=eq.prestataire&cv=not.is.null&select=id,cv`, headers),
          lireTout(`${SUPABASE_URL}/rest/v1/missions?created_at=gte.${encodeURIComponent(depuis)}&select=id,client_id,titre,description`, headers),
        ]);
        let signales = 0;
        for (const c of contenusSuspects({ comptes, profils, missions: demandes })) {
          if (await signalerAuBackOffice({ supabaseUrl: SUPABASE_URL, headers, ...c }) === "cree") signales++;
        }
        if (signales) console.log(`[moderation] ${signales} contenu(s) signalé(s) au back-office`);
      } catch (e) {
        console.error("[moderation] balayage quotidien interrompu :", e.message);
      }
    };

    // Relevé quotidien de la garantie « mois sans proposition » (05/11/2026) :
    // chaque matin, l'état de chaque abonné (api/_garantie.js). Même place que
    // la modération : après les documents, et même si ceux-ci échouent.
    const releverGarantie = async () => {
      try {
        const STRIPE_SK_R = (process.env.STRIPE_SECRET_KEY || "").replace(/\s/g, "");
        await noterReleves({ supabaseUrl: SUPABASE_URL, headers, stripeKey: STRIPE_SK_R });
      } catch (e) {
        console.error("[garantie] relevé du jour interrompu :", e.message);
      }
    };

    // Relance des références d'expérience restées sans réponse (09/11/2026),
    // avec le balayage du matin. Comme le relevé : jamais au détriment du
    // reste, et une panne n'est que journalisée.
    const relancerLesReferences = async () => {
      try { await relancerReferences({ supabaseUrl: SUPABASE_URL, headers }); }
      catch (e) { console.error("[references] relance interrompue :", e.message); }
    };

    // Déclarés ici, dans le bloc qui s'en sert.
    const RESEND_API_KEY_DOCS = (process.env.RESEND_API_KEY || "").replace(/\s/g, "");
    const RESEND_FROM_DOCS    = process.env.RESEND_FROM || "ALANE <onboarding@resend.dev>";

    /** L'adresse d'un compte, ou null — un échec de lecture ne doit pas
     *  interrompre le balayage des autres prestataires. */
    const emailDe = async (userId) => {
      try {
        const r = await fetch(`${SUPABASE_URL}/auth/v1/admin/users/${userId}`, { headers });
        const u = r.ok ? await r.json().catch(() => null) : null;
        return u?.email || null;
      } catch (e) {
        console.error(`[documents] adresse de ${userId} illisible :`, e.message);
        return null;
      }
    };

    /** Le nom lisible d'un prestataire — « Prestataire » si illisible. Un échec
     *  de lecture ne doit pas interrompre le balayage des autres. */
    const nomDe = async (userId) => {
      try {
        const r = await fetch(`${SUPABASE_URL}/rest/v1/profiles?id=eq.${userId}&select=prenom,nom&limit=1`, { headers });
        const l = r.ok ? await r.json().catch(() => []) : [];
        const p0 = Array.isArray(l) && l[0];
        return (p0 ? [p0.prenom, p0.nom].filter(Boolean).join(" ") : "").trim() || "Prestataire";
      } catch (e) {
        console.error(`[documents] nom de ${userId} illisible :`, e.message);
        return "Prestataire";
      }
    };

    let prevenus = 0, suspendus = 0;
    // De quoi rendre compte à l'administration : le balayage prévenait le
    // prestataire, et personne d'autre.
    const resumeSuspensions = [];
    const resumeEcheances = [];

    try {
      // Page par page (api/_lignes.js) : PostgREST plafonne à 1 000 lignes.
      const docs = await lireTout(
        `${SUPABASE_URL}/rest/v1/documents?expires_at=not.is.null`
        + `&select=id,prestataire_id,type,expires_at,relance_expiration_at`
        + `&order=expires_at.asc,id.asc`,
        headers
      );

      // Regroupés par prestataire : on ne suspend pas cinq fois quelqu'un dont
      // cinq pièces expirent, et on ne lui écrit pas cinq courriels.
      const parPresta = new Map();
      for (const d of docs) {
        if (!d.prestataire_id) continue;
        const etat = etatExpiration(d.expires_at);
        if (!etat || etat.etat === "valide") continue;
        if (!parPresta.has(d.prestataire_id)) parPresta.set(d.prestataire_id, []);
        parPresta.get(d.prestataire_id).push({ ...d, etat });
      }

      const nomDoc = libelleDoc;
      const leJour = (d) => new Date(`${String(d).slice(0, 10)}T12:00:00Z`)
        .toLocaleDateString("fr-FR", { timeZone: "Europe/Paris", day: "numeric", month: "long", year: "numeric" });

      for (const [prestaId, pieces] of parPresta) {
        // Seules les pièces BLOQUANTES suspendent, et seulement passé la
        // tolérance. Un justificatif de domicile de quatre mois ne met personne
        // en danger ; une RC Pro périmée, si. Suspendre pour un motif
        // disproportionné pousse à désactiver la règle entière — et c'est alors
        // l'assurance qui n'est plus surveillée.
        const aSuspendre = pieces.filter(d => d.etat.etat === "suspendable" && EXPIRATION_BLOQUANTE.has(d.type));

        const pRes = await fetch(
          `${SUPABASE_URL}/rest/v1/profiles?id=eq.${prestaId}&select=missions_enabled&limit=1`, { headers }
        ).catch(() => null);
        const pRows = pRes?.ok ? await pRes.json().catch(() => []) : [];
        const prof = Array.isArray(pRows) && pRows[0];
        if (!prof) continue;

        if (aSuspendre.length > 0 && prof.missions_enabled === true) {
          const liste = aSuspendre.map(d => `${nomDoc(d.type)} (expiré le ${leJour(d.expires_at)})`).join(", ");
          const maj = await fetch(`${SUPABASE_URL}/rest/v1/profiles?id=eq.${prestaId}`, {
            method: "PATCH", headers: { ...headers, "Prefer": "return=minimal" },
            body: JSON.stringify({ missions_enabled: false }),
          }).catch(e => { console.error(`[documents] suspension impossible ${prestaId} :`, e.message); return null; });

          if (!maj || !maj.ok) {
            // Ne pas le taire : quelqu'un continue alors d'intervenir avec un
            // document périmé, et personne ne le sait.
            console.error(`[documents] ${prestaId} NON suspendu (${maj?.status}) — ${liste}. À faire à la main.`);
          } else {
            suspendus++;
            resumeSuspensions.push({ nom: await nomDe(prestaId), liste });
            console.log(`[documents] ${prestaId} suspendu — ${liste}`);
            await notifier({
              user_id: prestaId, type: "system",
              title: "Accès aux prestations suspendu — document expiré ⛔",
              body: `${liste}. Déposez la pièce à jour depuis l'onglet Docs : votre accès est rétabli dès qu'elle est validée. `
                  + "Les prestations que vous avez déjà acceptées ne sont pas annulées.",
            }, SUPABASE_URL, headers).catch(e => console.error("[documents] notification :", e.message));

            if (RESEND_API_KEY_DOCS) {
              const emailPresta = await emailDe(prestaId);
              if (emailPresta) {
                await fetch("https://api.resend.com/emails", {
                  method: "POST",
                  headers: { "Authorization": `Bearer ${RESEND_API_KEY_DOCS}`, "Content-Type": "application/json" },
                  body: resendBody({
                    from: RESEND_FROM_DOCS, to: emailPresta,
                    subject: "⛔ Votre accès aux prestations est suspendu — document expiré",
                    html: emailHtml(`
                      <p>Bonjour,</p>
                      <p>Un document de votre dossier a expiré : <strong>${escEmail(liste)}</strong>.</p>
                      <p>Votre accès aux <strong>nouvelles</strong> prestations est suspendu le temps de le mettre à jour.
                      Les prestations que vous avez déjà acceptées <strong>ne sont pas annulées</strong> : vous les assurez normalement.</p>
                      <p>Déposez la pièce à jour depuis l'onglet <strong>Docs</strong> de votre espace. Votre accès est rétabli dès qu'elle est validée.</p>
                      <p style="text-align:center;margin:26px 0"><a href="${appUrl()}" style="background:#7C6FE0;color:#fff;padding:12px 28px;border-radius:8px;text-decoration:none;font-weight:700">Mettre à jour mon dossier →</a></p>
                    `),
                  }),
                }).catch(e => console.error("[documents] email suspension :", e.message));
              }
            }
          }
          continue;   // suspendu : la relance « ça approche » n'a plus d'objet
        }

        // ── Relance, au plus une fois par semaine ────────────────────────
        //
        // On prévient, on ne harcèle pas : une relance quotidienne finit par
        // être filtrée, et c'est alors la vraie alerte qui se perd.
        const aRelancer = pieces.filter(d => {
          if (!d.relance_expiration_at) return true;
          return Date.now() - new Date(d.relance_expiration_at).getTime() >= 7 * 86400000;
        });
        if (aRelancer.length === 0) continue;

        const deja = aRelancer.some(d => d.etat.etat !== "bientot");
        const liste = aRelancer
          .map(d => `${nomDoc(d.type)} — ${d.etat.etat === "bientot" ? "expire" : "a expiré"} le ${leJour(d.expires_at)}`)
          .join("\n");
        const bloquant = aRelancer.some(d => EXPIRATION_BLOQUANTE.has(d.type));

        await notifier({
          user_id: prestaId, type: "system",
          title: deja ? "Document expiré — à renouveler 📄" : "Un document de votre dossier arrive à échéance 📄",
          body: `${liste}\n\nMettez-le à jour depuis l'onglet Docs.`
              + (bloquant ? " Passé trente jours après l'échéance, votre accès aux prestations est suspendu." : ""),
        }, SUPABASE_URL, headers).catch(e => console.error("[documents] relance :", e.message));
        prevenus++;
        resumeEcheances.push({ nom: await nomDe(prestaId), liste: liste.replace(/\n/g, " · ") });

        await fetch(
          `${SUPABASE_URL}/rest/v1/documents?id=in.(${aRelancer.map(d => d.id).join(",")})`,
          { method: "PATCH", headers: { ...headers, "Prefer": "return=minimal" },
            body: JSON.stringify({ relance_expiration_at: new Date().toISOString() }) }
        ).catch(e => console.error("[documents] horodatage de relance :", e.message));
      }

      console.log(`[documents] ${docs.length} pièce(s) datée(s) — ${prevenus} prestataire(s) prévenu(s), ${suspendus} suspendu(s)`);

      // ── Rendre compte à l'administration ──────────────────────────────
      //
      // Le balayage prévenait le prestataire, et personne d'autre : le seul
      // endroit où une suspension apparaissait, c'étaient les journaux Vercel —
      // que personne ne lit tous les matins.
      //
      // DEUX ENVOIS, ET PAS UN DE PLUS.
      //
      // Une ALERTE le jour où quelqu'un est suspendu : c'est le seul événement
      // qui demande une décision — entendre l'intéressé, vérifier la pièce,
      // rétablir l'accès.
      //
      // Un RÉCAPITULATIF le lundi, s'il y a quelque chose à dire.
      //
      // Pas d'envoi quotidien « tout va bien » : un courriel qu'on classe sans
      // lire ne prévient plus de rien le jour où il compte. C'est le même
      // raisonnement qui limite les relances du prestataire à une par semaine.
      // Pour savoir que la surveillance tourne, le back-office affiche la date
      // du dernier passage — c'est plus fiable qu'un courriel vide.
      const ADMIN_DOCS = process.env.ADMIN_EMAIL;
      const lundi = new Date().getUTCDay() === 1;

      if (RESEND_API_KEY_DOCS && ADMIN_DOCS && (resumeSuspensions.length > 0 || (lundi && resumeEcheances.length > 0))) {
        const ligne = (x) => `<li style="margin-bottom:6px"><strong>${escEmail(x.nom)}</strong> — ${escEmail(x.liste)}</li>`;
        const urgent = resumeSuspensions.length > 0;
        await fetch("https://api.resend.com/emails", {
          method: "POST",
          headers: { "Authorization": `Bearer ${RESEND_API_KEY_DOCS}`, "Content-Type": "application/json" },
          body: resendBody({
            from: RESEND_FROM_DOCS,
            to: ADMIN_DOCS,
            subject: urgent
              ? `⛔ ${resumeSuspensions.length} prestataire${resumeSuspensions.length > 1 ? "s" : ""} suspendu${resumeSuspensions.length > 1 ? "s" : ""} — document expiré`
              : `📄 Documents à surveiller — ${resumeEcheances.length} prestataire${resumeEcheances.length > 1 ? "s" : ""}`,
            html: emailHtml(`
              ${resumeSuspensions.length > 0 ? `
                <p><strong style="color:#B4472F">Accès aux prestations suspendu</strong> — un document obligatoire a dépassé de trente jours son échéance.</p>
                <ul style="font-size:14px;line-height:1.6;padding-left:18px">${resumeSuspensions.map(ligne).join("")}</ul>
                <p style="font-size:13px;color:#555">Ils ont été prévenus par courriel et par notification. L'accès se rétablit dès que la pièce à jour est déposée et validée — depuis l'onglet <strong>Documents</strong> du back-office.</p>
              ` : ""}
              ${lundi && resumeEcheances.length > 0 ? `
                <p style="margin-top:${resumeSuspensions.length > 0 ? "22px" : "0"}"><strong>Échéances de la semaine</strong> — relancés automatiquement, pas encore suspendus.</p>
                <ul style="font-size:14px;line-height:1.6;padding-left:18px">${resumeEcheances.map(ligne).join("")}</ul>
              ` : ""}
              <p style="text-align:center;margin:26px 0"><a href="${appUrl()}" style="background:#7C6FE0;color:#fff;padding:12px 28px;border-radius:8px;text-decoration:none;font-weight:700">Ouvrir le back-office →</a></p>
              <p style="color:#888;font-size:12px">Ce message ne part que lorsqu'il y a quelque chose à signaler — une suspension, ou le récapitulatif du lundi.</p>
            `),
          }),
        }).catch(e => console.error("[documents] courriel d'administration :", e.message));
      }

      // ── Le prix affiché correspond-il au prix prélevé ? ───────────────
      //
      // Deux sources qui ne se parlent pas : le réglage du back-office commande
      // l'affichage, le tarif Stripe commande le prélèvement. Un écart n'est
      // visible nulle part tant que personne ne le cherche — et sur un
      // abonnement récurrent, la réclamation n'arrive qu'au premier relevé.
      //
      // Contrôlé ici parce que ce balayage passe tous les jours. On n'alerte
      // que sur un ÉCART CONSTATÉ : une clé Stripe absente ou un tarif
      // illisible relèvent de l'exploitation, pas d'une promesse trompeuse, et
      // s'écrivent dans les journaux sans réveiller personne.
      try {
        const gr = await fetch(
          `${SUPABASE_URL}/rest/v1/platform_settings?key=eq.subscription_prices&select=value&limit=1`,
          { headers }
        );
        const grRows = gr.ok ? await gr.json().catch(() => []) : [];
        const grille = Array.isArray(grRows) && grRows[0]?.value ? grRows[0].value : null;
        const prix = await comparerPrix(grille, (process.env.STRIPE_SECRET_KEY || "").replace(/\s/g, ""));

        if (prix.ecarts.length > 0) {
          const details = prix.ecarts.map(resumeEcart);
          console.error(`[prix] ${prix.ecarts.length} écart(s) entre l'affichage et le prélèvement : `
            + details.join(" | "));
          if (RESEND_API_KEY_DOCS && process.env.ADMIN_EMAIL) {
            await fetch("https://api.resend.com/emails", {
              method: "POST",
              headers: { "Authorization": `Bearer ${RESEND_API_KEY_DOCS}`, "Content-Type": "application/json" },
              body: resendBody({
                from: RESEND_FROM_DOCS, to: process.env.ADMIN_EMAIL,
                subject: `⚠️ Prix affiché ≠ prix prélevé — ${prix.ecarts.length} écart${prix.ecarts.length > 1 ? "s" : ""}`,
                html: emailHtml(`
                  <p>Le prix annoncé aux prestataires ne correspond pas au montant réellement prélevé par Stripe.</p>
                  <ul style="font-size:14px;line-height:1.7;padding-left:18px">
                    ${details.map(d => `<li>${escEmail(d)}</li>`).join("")}</ul>
                  <p style="font-size:13px;color:#555">Annoncer un prix et en prélever un autre est une pratique
                  commerciale trompeuse. Rien n'a été corrigé automatiquement : baisser le prélèvement léserait
                  l'entreprise, relever l'affichage léserait le prestataire — l'arbitrage vous revient.</p>
                  <p style="font-size:13px;color:#555">Les deux réglages : <strong>Réglages → Prix des abonnements</strong>
                  dans le back-office, et les tarifs correspondants dans Stripe.</p>
                `),
              }),
            }).catch(e => console.error("[prix] alerte non envoyée :", e.message));
          }
        } else if (prix.indisponible) {
          console.warn("[prix] comparaison incomplète : "
            + prix.lignes.filter(l => l.etat !== "conforme").map(resumeEcart).join(" | "));
        }
      } catch (e) {
        console.error("[prix] contrôle impossible :", e.message);
      }

      // ── Les pièces jamais fournies ────────────────────────────────
      //
      // La première passe part des DOCUMENTS : elle ne peut donc rien voir
      // d'une pièce qui n'a jamais été déposée. Or c'est le cas le plus
      // dangereux — un dossier sans attestation de vigilance n'est pas un
      // dossier en retard, c'est un dossier sans la pièce qui justifie tout
      // l'argumentaire vendu au client.
      //
      // L'attestation ne s'obtient pas le jour de l'immatriculation :
      // l'URSSAF envoie les identifiants quatre à six semaines plus tard. Le
      // délai de `DELAI_REGULARISATION` part donc de l'IMMATRICULATION, lue
      // dans SIRENE — pas de l'arrivée sur ALANE, qui donnerait deux mois de
      // sursis à des prestataires immatriculés depuis des années et qui ont
      // déjà leur attestation en main.
      //
      // Si SIRENE ne répond pas, la date reste inconnue et `etatRegularisation`
      // retombe sur le calcul d'avant : on ne suspend jamais faute de savoir.
      let regularises = 0;
      try {
        const types = Object.keys(DELAI_REGULARISATION);
        // Page par page (api/_lignes.js). `limit=5000` ne rendait que 1 000
        // pièces : au-delà, un prestataire dont l'attestation était VÉRIFIÉE
        // passait pour ne pas l'avoir, et était suspendu (recette, 30/09/2026,
        // 1 076 attestations URSSAF). Une lecture refusée lève : on ne suspend
        // jamais sur une lecture incomplète.
        const comptes = await lireTout(
          `${SUPABASE_URL}/rest/v1/profiles?role=eq.prestataire&status=eq.approved`
          + `&missions_enabled=is.true&select=id,created_at,siret`,
          headers
        );

        // Une seule lecture des pièces concernées, pour tout le monde.
        const piecesRows = await lireTout(
          `${SUPABASE_URL}/rest/v1/documents?type=in.(${types.join(",")})`
          + `&select=prestataire_id,type,verified`,
          headers
        );
        const parCompte = new Map();
        for (const d of (Array.isArray(piecesRows) ? piecesRows : [])) {
          parCompte.set(`${d.prestataire_id}|${d.type}`, d);
        }

        // On n'interroge SIRENE que pour les comptes à qui il manque
        // réellement une pièce : sur quatre-vingt-dix prestataires, cela fait
        // une poignée d'appels au lieu de quatre-vingt-dix.
        const liste = Array.isArray(comptes) ? comptes : [];
        const aRegulariser = liste.filter(c => types.some(t => {
          const d = parCompte.get(`${c.id}|${t}`);
          return !(d && d.verified === true);
        }));
        const dates = await datesImmatriculation(aRegulariser.map(c => c.siret));
        const dateDe = c => dates.get(String(c.siret || "").replace(/[\s.-]/g, "")) || null;

        for (const compte of aRegulariser) {
          const manquantes = [];
          for (const type of types) {
            const etat = etatRegularisation(type, compte.created_at,
                                            parCompte.get(`${compte.id}|${type}`), new Date(),
                                            dateDe(compte));
            if (etat.concerne && etat.depasse) manquantes.push(libelleDoc(type));
          }
          if (manquantes.length === 0) continue;

          const maj = await fetch(`${SUPABASE_URL}/rest/v1/profiles?id=eq.${compte.id}`, {
            method: "PATCH", headers: { ...headers, "Prefer": "return=minimal" },
            body: JSON.stringify({ missions_enabled: false }),
          });
          if (!maj.ok) {
            console.error(`[documents] suspension de ${compte.id} refusée (${maj.status}) — `
              + `pièce(s) jamais fournie(s) : ${manquantes.join(", ")}`);
            continue;
          }
          regularises++;
          const nom = await nomDe(compte.id);
          resumeSuspensions.push({ nom, liste: `${manquantes.join(", ")} — jamais fournie(s)` });
          console.log(`[documents] ${compte.id} suspendu — délai de régularisation dépassé : ${manquantes.join(", ")}`);

          await notifier({
            user_id: compte.id,
            type: "compte",
            title: "Accès aux prestations suspendu",
            body: `${manquantes.join(", ")} : le délai pour la fournir est dépassé. `
                + `Déposez-la depuis vos documents, votre accès rouvre dès qu'elle est vérifiée.`,
          }, SUPABASE_URL, headers).catch(e =>
            console.error(`[documents] notification de ${compte.id} non envoyée :`, e.message));
        }
      } catch (e) {
        // Un échec ici ne doit pas empêcher l'horodatage du passage ni le
        // contrôle des prix : c'est un balayage, pas une transaction.
        console.error("[documents] contrôle des pièces jamais fournies impossible :", e.message);
      }
      if (regularises > 0) suspendus += regularises;

      // La date du dernier passage, pour que le back-office puisse dire que la
      // surveillance tourne — et distinguer « rien à signaler » de « le
      // traitement ne s'exécute plus ».
      await fetch(`${SUPABASE_URL}/rest/v1/platform_settings?key=eq.derniere_surveillance_documents`, {
        method: "PATCH", headers: { ...headers, "Prefer": "return=minimal" },
        body: JSON.stringify({ value: { at: new Date().toISOString(), datees: docs.length, prevenus, suspendus } }),
      }).then(r => {
        // La ligne n'existe pas encore au premier passage : on la crée.
        if (r.status === 404 || r.headers.get("content-range") === "*/0") {
          return fetch(`${SUPABASE_URL}/rest/v1/platform_settings`, {
            method: "POST", headers: { ...headers, "Prefer": "return=minimal,resolution=merge-duplicates" },
            body: JSON.stringify({ key: "derniere_surveillance_documents",
              value: { at: new Date().toISOString(), datees: docs.length, prevenus, suspendus } }),
          });
        }
      }).catch(e => console.error("[documents] horodatage du passage :", e.message));

      await balayerModeration();
      await releverGarantie();
      await relancerLesReferences();
      // Litiges sans décision depuis plus de 48 h : relance quotidienne à
      // l'administration (api/_litiges.js, 23/12/2026). Indépendante des documents.
      await relancerLitiges({ supabaseUrl: SUPABASE_URL, headers });

      return res.status(200).json({ success: true, datees: docs.length, prevenus, suspendus });
    } catch (e) {
      console.error("[documents] balayage interrompu :", e.message);
      await balayerModeration();
      await releverGarantie();
      await relancerLesReferences();
      // Litiges sans décision depuis plus de 48 h : relance quotidienne à
      // l'administration (api/_litiges.js, 23/12/2026). Indépendante des documents.
      await relancerLitiges({ supabaseUrl: SUPABASE_URL, headers });
      return res.status(500).json({ error: "Balayage des documents interrompu" });
    }
  }

  // ── Mode rappels quotidiens ─────────────────────────────────────
  if (req.query?.action === "reminders") {
    const RESEND_API_KEY    = (process.env.RESEND_API_KEY || "").replace(/\s/g, "");
    const RESEND_FROM       = process.env.RESEND_FROM || "onboarding@resend.dev";
    const BREVO_API_KEY = (process.env.BREVO_API_KEY || "").replace(/\s/g, "");
    const smsEnabled = !!BREVO_API_KEY;

    try {
      // Charger tous les utilisateurs (paginé) et profils une seule fois
      const userMap = {};
      let usersPage = 1;
      while (true) {
        const uRes = await fetch(`${SUPABASE_URL}/auth/v1/admin/users?per_page=1000&page=${usersPage}`, { headers });
        const uData = await uRes.json();
        const batch = uData.users || [];
        batch.forEach(u => { userMap[u.id] = { email: u.email, meta: u.user_metadata || {} }; });
        if (batch.length < 1000) break;
        usersPage++;
      }
      // Lecture complète : au-delà de 1 000 profils, les rappels perdaient le nom.
      // Elle sert aussi à la liste anti-recréation (étape 0), qui relisait la
      // table entière une seconde fois : `profilsLus` reste null si elle échoue,
      // et l'étape 0 relit alors elle-même.
      let profilsLus = null;
      const profiles  = await lireTout(`${SUPABASE_URL}/rest/v1/profiles?select=prenom,nom,${COLONNES_PROFIL_LISTE_NOIRE}`, headers)
        .then(l => { profilsLus = l; return l; })
        .catch(e => { console.error("[rappels] noms illisibles :", e.message); return []; });
      const nameMap   = {};
      profiles.forEach(p => { nameMap[p.id] = `${p.prenom||""} ${p.nom||""}`.trim(); });

      // ── 0. Comptes recréés : privés du quota gratuit ──────────────
      //
      // Décision D4, 14/10/2026 (api/_liste_noire.js). L'IBAN n'était comparé à
      // la liste anti-recréation qu'à l'inscription et à la validation — avant
      // que le prestataire le saisisse —, et la remise à zéro du 1er du mois
      // rendait le quota gratuit à tous. Chaque passage compare donc tous les
      // comptes, IBAN compris, et repose la pénalité où elle manque.
      try {
        const recrees = await comptesRecrees(SUPABASE_URL, headers, { utilisateurs: userMap, profils: profilsLus });
        const ids = [...recrees];
        for (let i = 0; i < ids.length; i += 100) {
          const lot = ids.slice(i, i + 100);
          const rPen = await fetch(`${SUPABASE_URL}/rest/v1/profiles?id=in.(${lot.join(",")})&or=(trial_exhausted.is.false,trial_exhausted.is.null)&select=id`, {
            method: "PATCH",
            headers: { ...headers, "Prefer": "return=representation" },
            body: JSON.stringify({ trial_exhausted: true }),
          });
          const penalises = rPen.ok ? await rPen.json().catch(() => null) : null;
          if (!Array.isArray(penalises)) console.error(`[liste noire] pénalité non posée (${rPen.status}) sur ${lot.length} compte(s)`);
          else if (penalises.length) console.warn(`[liste noire] ${penalises.length} compte(s) recréé(s) privé(s) du quota gratuit : ${penalises.map(x => x.id).join(", ")}`);
        }
      } catch (e) {
        console.error("[liste noire] comparaison des comptes impossible :", e.message);
      }

      // ── 1. Rappels de mission pour demain ────────────────────────
      const tomorrow = new Date();
      tomorrow.setDate(tomorrow.getDate() + 1);
      const tomorrowStr = tomorrow.toISOString().slice(0, 10);

      const missionsRes  = await fetch(
        `${SUPABASE_URL}/rest/v1/missions?status=eq.assigned&date=eq.${tomorrowStr}&select=id,client_id,prestataire_id,metier,sector,date,heure_debut,hours,ville,adresse`,
        { headers }
      );
      const missionsData = await missionsRes.json();
      const missions     = Array.isArray(missionsData) ? missionsData : [];

      let sent = 0;
      if (missions.length && RESEND_API_KEY) {
        await Promise.all(missions.map(async (m) => {
          const clientEmail  = userMap[m.client_id]?.email;
          const prestaEmail  = userMap[m.prestataire_id]?.email;
          const clientName   = nameMap[m.client_id] || "Client";
          const prestaName   = nameMap[m.prestataire_id] || "Prestataire";
          const missionInfo  = `${esc(m.metier||"Prestation")} · ${esc(m.ville||"")} · ${m.hours}h`;

          const emailBody = (toName, toRole) => `<!DOCTYPE html><html><head><meta charset="utf-8"/></head>
<body style="margin:0;padding:0;background:#0A1628;font-family:system-ui,sans-serif;">
<table width="100%" cellpadding="0" cellspacing="0" style="background:#0A1628;padding:32px 0;"><tr><td align="center">
<table width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#0D1B3E;border-radius:20px;overflow:hidden;border:1px solid rgba(255,255,255,0.1);">
<tr><td style="background:linear-gradient(135deg,#7C6FE0,#162547);padding:28px;text-align:center;">
<div style="font-size:40px;margin-bottom:10px;">⏰</div>
<h1 style="color:#fff;font-size:20px;font-weight:800;margin:0 0 6px;">Rappel : prestation demain !</h1>
<p style="color:rgba(255,255,255,0.7);font-size:13px;margin:0;">${missionInfo}</p>
</td></tr>
<tr><td style="padding:28px;">
<p style="color:#F0F0F5;font-size:15px;margin:0 0 16px;">Bonjour <strong>${esc(toName)}</strong>,</p>
<p style="color:#8B8FA8;font-size:14px;line-height:1.7;margin:0 0 20px;">Votre prestation est prévue <strong style="color:#F0B429;">demain</strong>. Voici un rappel des détails :</p>
<table width="100%" cellpadding="0" cellspacing="0" style="background:#162547;border-radius:12px;padding:16px 20px;border:1px solid rgba(124,111,224,0.2);">
${[
  ["💼 Prestation", m.metier||"—"],
  ["📅 Date", tomorrowStr],
  ...(m.heure_debut ? [["🕐 Heure de début", m.heure_debut], ["🕔 Heure de fin", (() => { const [h,min] = m.heure_debut.split(":").map(Number); const e = h*60+min+Math.round(Number(m.hours)*60); return `${String(Math.floor(e/60)%24).padStart(2,"0")}:${String(e%60).padStart(2,"0")}`; })()] ] : [["⏱️ Durée", `${m.hours}h`]]),
  ["📍 Lieu", [m.adresse, m.ville].filter(Boolean).join(", ")||"—"],
  toRole === "client" ? ["👷 Prestataire", prestaName] : ["🏢 Client", clientName],
].map(([l,v])=>`<tr><td style="color:#8B8FA8;font-size:13px;padding:6px 0;">${l}</td><td style="color:#F0F0F5;font-size:13px;font-weight:700;text-align:right;">${esc(String(v))}</td></tr>`).join("")}
</table>
${toRole === "prestataire" ? `
<div style="margin-top:16px;background:#1A2B4A;border-left:4px solid #F0B429;border-radius:0 10px 10px 0;padding:14px 16px;">
  <p style="color:#F0B429;font-size:13px;font-weight:800;margin:0 0 8px;">🚗 Anticipez votre temps de trajet !</p>
  <p style="color:#B0B8CC;font-size:13px;line-height:1.6;margin:0 0 12px;">Calculez votre itinéraire dès maintenant, pour être sur place à l'heure convenue avec le client.</p>
  ${(() => { const addr = [m.adresse, m.ville].filter(Boolean).join(", "); return addr ? `<a href="https://www.google.com/maps/dir/?api=1&amp;destination=${encodeURIComponent(addr)}" style="display:inline-block;padding:9px 18px;background:#F0B429;color:#050E20;border-radius:8px;text-decoration:none;font-weight:800;font-size:13px;">📍 Calculer mon itinéraire →</a>` : ""; })()}
</div>` : ""}
${(() => {
  // `lienApp`, pas `appUrl` : la variable locale portait le nom de la fonction
  // importée et s'initialisait avec elle — `const appUrl = appUrl()`. JavaScript
  // lit alors la variable en cours de déclaration, jamais l'import, et lève
  // « Cannot access 'appUrl' before initialization » à CHAQUE rappel construit.
  // Le traitement automatique répondait donc « Erreur rappels » depuis le
  // regroupement de l'URL dans _url.js. Trois autres endroits avaient la même
  // faute : relances de validation, auto-validation, et api/missions.js.
  const lienApp = appUrl();
  const loc = encodeURIComponent([m.adresse, m.ville].filter(Boolean).join(", ") || "");
  const titleEnc = encodeURIComponent(`Prestation ALANE — ${m.metier||"Prestation"}`);
  const descEnc  = encodeURIComponent(`Prestation via ALANE. Voir détails : ${lienApp}`);
  const heureDebut = m.heure_debut || "08:00";
  const [hd, md2] = heureDebut.split(":").map(Number);
  const endMin = hd * 60 + md2 + Math.round(Number(m.hours) * 60);
  const heureFin = `${String(Math.floor(endMin/60)%24).padStart(2,"0")}:${String(endMin%60).padStart(2,"0")}`;
  const [y,mo,d] = tomorrowStr.split("-");
  const gcStart = `${y}${mo}${d}T${heureDebut.replace(":","").padEnd(6,"0")}`;
  const gcEnd   = `${y}${mo}${d}T${heureFin.replace(":","").padEnd(6,"0")}`;
  const gcUrl   = `https://calendar.google.com/calendar/render?action=TEMPLATE&text=${titleEnc}&dates=${gcStart}/${gcEnd}&details=${descEnc}&location=${loc}`;
  const icsUrl  = `${lienApp}/api/support?ics=1&title=${titleEnc}&date=${tomorrowStr}&start=${encodeURIComponent(heureDebut)}&end=${encodeURIComponent(heureFin)}&location=${loc}&description=${descEnc}`;
  return `<div style="text-align:center;margin-top:20px;display:flex;gap:10px;justify-content:center;flex-wrap:wrap;">
<a href="${gcUrl}" style="display:inline-block;background:#4285F4;color:#fff;text-decoration:none;padding:10px 18px;border-radius:10px;font-weight:700;font-size:13px;margin:4px;">📅 Google Agenda</a>
<a href="${icsUrl}" style="display:inline-block;background:#555;color:#fff;text-decoration:none;padding:10px 18px;border-radius:10px;font-weight:700;font-size:13px;margin:4px;">🗓 Apple / Outlook</a>
</div>`;
})()}
<div style="text-align:center;margin-top:16px;"><a href='${appUrl()}' style="display:inline-block;background:linear-gradient(135deg,#7C6FE0,#5B4FCF);color:#fff;text-decoration:none;padding:13px 28px;border-radius:12px;font-weight:700;font-size:14px;">Voir ma prestation →</a></div>
</td></tr>
<tr><td style="padding:16px 28px;border-top:1px solid rgba(255,255,255,0.08);text-align:center;"><p style="color:#4A4E6A;font-size:11px;margin:0;">L'équipe ALANE · <a href='${appUrl()}' style="color:#7C6FE0;text-decoration:none;">www.alane.fr</a></p></td></tr>
</table></td></tr></table></body></html>`;

          const sends = [];
          if (clientEmail) sends.push(
            fetch("https://api.resend.com/emails", {
              method: "POST",
              headers: { "Authorization": `Bearer ${RESEND_API_KEY}`, "Content-Type": "application/json" },
              body: resendBody({ from: RESEND_FROM, to: [clientEmail], subject: `⏰ Rappel prestation demain — ${m.metier||"Prestation"} · ALANE`, html: emailBody(clientName, "client") }),
            }).catch(e => console.error("[cron-reset-monthly/reminders] échec ignoré :", e?.message))
          );
          if (prestaEmail) sends.push(
            fetch("https://api.resend.com/emails", {
              method: "POST",
              headers: { "Authorization": `Bearer ${RESEND_API_KEY}`, "Content-Type": "application/json" },
              body: resendBody({ from: RESEND_FROM, to: [prestaEmail], subject: `⏰ Rappel prestation demain — ${m.metier||"Prestation"} · ALANE`, html: emailBody(prestaName, "prestataire") }),
            }).catch(e => console.error("[cron-reset-monthly/reminders] échec ignoré :", e?.message))
          );
          if (smsEnabled) {
            // Deux messages distincts : « Bonne prestation ! » n'a pas de sens pour
            // le client, qui ne réalise pas la prestation mais la reçoit.
            const quoi   = `${m.metier||"Prestation"}${m.ville ? " a " + m.ville : ""}`;
            const quand  = m.heure_debut ? String(m.heure_debut).replace(":", "h") : "";
            const smsPrestataire = smsTexte(`ALANE - Rappel : votre prestation ${quoi} est demain${quand ? " a " + quand : ""}. Bonne prestation ! alane.fr`);
            const smsClientRappel = smsTexte(`ALANE - Rappel : votre prestataire intervient demain${quand ? " a " + quand : ""} pour ${quoi}. alane.fr`);
            const clientPhone = userMap[m.client_id]?.meta?.telephone;
            const prestaPhone = userMap[m.prestataire_id]?.meta?.telephone;
            if (clientPhone) sends.push(sendSms(BREVO_API_KEY, clientPhone, smsClientRappel));
            if (prestaPhone) sends.push(sendSms(BREVO_API_KEY, prestaPhone, smsPrestataire));
          }
          await Promise.all(sends);
          sent += sends.length;
        }));
      }

      // ── 2. Rappels de validation ciblés selon qui n'a pas encore validé ──
      const todayStr = new Date().toISOString().slice(0, 10);
      let validationSent = 0;
      try {
        const pastRes = await fetch(
          // `date=lte` et non `lt` : une prestation terminée AUJOURD'HUI était
          // exclue jusqu'au lendemain. Le prestataire qui finit à 14 h n'était
          // donc relancé que le jour suivant, alors que son paiement dépend de
          // sa confirmation et que l'auto-validation tombe à 24 h. Le filtre en
          // JavaScript ci-dessous vérifie de toute façon que la prestation est
          // réellement terminée.
          `${SUPABASE_URL}/rest/v1/missions?status=eq.assigned&date=lte.${todayStr}&select=id,client_id,prestataire_id,metier,sector,date,date_debut,date_fin,hours,actual_hours,ville,heure_debut,validation_prestataire,validation_client,last_validation_reminder_at`,
          { headers }
        );
        const pastMissionsRaw = await pastRes.json();
        const now = Date.now();
        // Deux heures entre deux relances. Le nom disait douze : la valeur était
        // juste, le nom mentait, et c'est le nom qu'on relit.
        const DELAI_ENTRE_RELANCES_MS = 2 * 60 * 60 * 1000;
        const pastMissions = Array.isArray(pastMissionsRaw) ? pastMissionsRaw.filter(m => {
          if (!m.heure_debut) return true;
          // Conversion heure française → UTC : elle manquait, la relance de
          // validation partait avec une à deux heures de retard.
          const endMs = finPrestationMs({ ...m, started_at: null });
          if (endMs === null || endMs >= now) return false;
          // Ne pas renvoyer une relance déjà partie il y a moins de deux heures
          if (m.last_validation_reminder_at) {
            const lastReminderMs = new Date(m.last_validation_reminder_at).getTime();
            if (!isNaN(lastReminderMs) && now - lastReminderMs < DELAI_ENTRE_RELANCES_MS) return false;
          }
          return true;
        }) : [];
        // La relance ne partait QUE par e-mail et par SMS, et tout le bloc était
        // conditionné à la présence de la clé Resend : sans elle, plus rien.
        //
        // La cloche de l'application restait donc vide, alors que c'est le
        // premier endroit où l'on regarde. Les notifications in-app et les
        // notifications poussées partent maintenant d'abord, indépendamment de
        // toute clé tierce ; l'e-mail et le SMS restent, en plus.
        if (pastMissions.length) {
          await Promise.all(pastMissions.map(async (m) => {
            const label = m.metier || m.sector || "votre prestation";
            // Cette fonction locale s'appelait `notifier`, comme celle de
            // _push.js qu'elle voulait appeler : elle s'appelait donc ELLE-MÊME,
            // en boucle, jusqu'au débordement de pile. Aucune relance de
            // validation n'arrivait dans l'application (relecture du 28/09/2026).
            // notifier() de _push.js écrit la notification ET la push.
            const prevenir = async (userId, title, corps) => {
              if (!userId) return 0;
              const depose = await notifier({ user_id: userId, type: "mission", title, body: corps }, SUPABASE_URL, headers);
              if (!depose) console.error(`[relance] notification NON déposée pour ${userId}.`);
              return 1;
            };

            let envoyees = 0;
            if (!m.validation_prestataire) {
              envoyees += await prevenir(m.prestataire_id, "⏱ Confirmez la fin de votre prestation",
                `« ${label} » du ${m.date} est terminée. Confirmez-la pour déclencher votre paiement.`);
            }
            if (m.validation_prestataire && !m.validation_client) {
              envoyees += await prevenir(m.client_id, "✅ Prestation à valider",
                `Le prestataire a confirmé la fin de « ${label} » du ${m.date}. Validez-la depuis votre espace.`);
            }
            validationSent += envoyees;
            if (envoyees > 0) {
              const up = await fetch(`${SUPABASE_URL}/rest/v1/missions?id=eq.${m.id}`, {
                method: "PATCH", headers: { ...headers, "Prefer": "return=minimal" },
                body: JSON.stringify({ last_validation_reminder_at: new Date().toISOString() }),
              }).catch(e => { console.error("[relance] horodatage non écrit :", e.message); return null; });
              if (up && !up.ok) {
                // Sans cet horodatage, la relance repart à CHAQUE passage du
                // traitement, toutes les deux heures. C'est la colonne qui
                // manquait en base jusqu'au 16/08/2026.
                const detail = await up.text().catch(() => "");
                console.error(`[relance] horodatage refusé (${up.status}) : ${detail.slice(0, 200)}`
                  + " — les relances vont se répéter.");
              }
            }

            if (!RESEND_API_KEY) return;
            const clientEmail  = userMap[m.client_id]?.email;
            const prestaEmail  = userMap[m.prestataire_id]?.email;
            const clientName   = nameMap[m.client_id]  || "Client";
            const prestaName   = nameMap[m.prestataire_id] || "Prestataire";
            const lienApp      = appUrl();
            const missionLabel = `${esc(m.metier||"Prestation")} · ${esc(m.ville||"")} · ${m.date}`;

            // Email prestataire : uniquement s'il n'a pas encore confirmé la fin de mission
            const prestaHtml = `<!DOCTYPE html><html><head><meta charset="utf-8"/></head>
<body style="margin:0;padding:0;background:#0A1628;font-family:system-ui,sans-serif;">
<table width="100%" cellpadding="0" cellspacing="0" style="background:#0A1628;padding:32px 0;"><tr><td align="center">
<table width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#0D1B3E;border-radius:20px;overflow:hidden;border:1px solid rgba(255,255,255,0.1);">
<tr><td style="background:linear-gradient(135deg,#7C6FE0,#162547);padding:28px;text-align:center;">
<div style="font-size:40px;margin-bottom:10px;">📋</div>
<h1 style="color:#fff;font-size:20px;font-weight:800;margin:0 0 6px;">Confirmez la fin de votre prestation</h1>
<p style="color:rgba(255,255,255,0.7);font-size:13px;margin:0;">${missionLabel}</p>
</td></tr>
<tr><td style="padding:28px;">
<p style="color:#F0F0F5;font-size:15px;margin:0 0 16px;">Bonjour <strong>${esc(prestaName)}</strong>,</p>
<p style="color:#8B8FA8;font-size:14px;line-height:1.7;margin:0 0 20px;">Votre prestation du <strong style="color:#A29BFE;">${m.date}</strong> est terminée mais vous n'avez pas encore confirmé la fin de prestation depuis votre espace.<br/><br/>Cette confirmation est <strong style="color:#fff;">indispensable pour déclencher votre paiement</strong>.</p>
<div style="text-align:center;margin-top:20px;">
<a href="${lienApp}" style="display:inline-block;background:#7C6FE0;color:#fff;text-decoration:none;padding:13px 28px;border-radius:12px;font-weight:700;font-size:14px;">Confirmer ma prestation →</a>
</div>
</td></tr>
<tr><td style="padding:16px 28px;border-top:1px solid rgba(255,255,255,0.08);text-align:center;"><p style="color:#4A4E6A;font-size:11px;margin:0;">L'équipe ALANE · <a href="${lienApp}" style="color:#7C6FE0;text-decoration:none;">www.alane.fr</a></p></td></tr>
</table></td></tr></table></body></html>`;

            // Email client : uniquement si le prestataire a déjà confirmé mais le client n'a pas validé
            const clientHtml = `<!DOCTYPE html><html><head><meta charset="utf-8"/></head>
<body style="margin:0;padding:0;background:#0A1628;font-family:system-ui,sans-serif;">
<table width="100%" cellpadding="0" cellspacing="0" style="background:#0A1628;padding:32px 0;"><tr><td align="center">
<table width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#0D1B3E;border-radius:20px;overflow:hidden;border:1px solid rgba(255,255,255,0.1);">
<tr><td style="background:linear-gradient(135deg,#F0B429,#E09B10);padding:28px;text-align:center;">
<div style="font-size:40px;margin-bottom:10px;">✅</div>
<h1 style="color:#fff;font-size:20px;font-weight:800;margin:0 0 6px;">Validez votre prestation</h1>
<p style="color:rgba(255,255,255,0.8);font-size:13px;margin:0;">${missionLabel}</p>
</td></tr>
<tr><td style="padding:28px;">
<p style="color:#F0F0F5;font-size:15px;margin:0 0 16px;">Bonjour <strong>${esc(clientName)}</strong>,</p>
<p style="color:#8B8FA8;font-size:14px;line-height:1.7;margin:0 0 20px;">Votre prestataire a confirmé la fin de la prestation du <strong style="color:#F0B429;">${m.date}</strong>. Il ne vous reste plus qu'à valider depuis votre espace pour finaliser le paiement et obtenir votre cashback.</p>
<div style="text-align:center;margin-top:20px;">
<a href="${lienApp}" style="display:inline-block;background:#F0B429;color:#fff;text-decoration:none;padding:13px 28px;border-radius:12px;font-weight:700;font-size:14px;">Valider la prestation →</a>
</div>
</td></tr>
<tr><td style="padding:16px 28px;border-top:1px solid rgba(255,255,255,0.08);text-align:center;"><p style="color:#4A4E6A;font-size:11px;margin:0;">L'équipe ALANE · <a href="${lienApp}" style="color:#7C6FE0;text-decoration:none;">www.alane.fr</a></p></td></tr>
</table></td></tr></table></body></html>`;

            const vSends = [];
            // Relance prestataire seulement s'il n'a pas encore confirmé
            if (!m.validation_prestataire && prestaEmail)
              vSends.push(fetch("https://api.resend.com/emails", { method:"POST", headers:{"Authorization":`Bearer ${RESEND_API_KEY}`,"Content-Type":"application/json"}, body: resendBody({ from: RESEND_FROM, to:[prestaEmail], subject:`📋 Confirmez la fin de votre prestation du ${m.date} — ALANE`, html: prestaHtml }) }).catch(e => console.error("[cron-reset-monthly/reminders] échec ignoré :", e?.message)));
            // Relance client seulement si prestataire a confirmé mais client n'a pas encore validé
            if (m.validation_prestataire && !m.validation_client && clientEmail)
              vSends.push(fetch("https://api.resend.com/emails", { method:"POST", headers:{"Authorization":`Bearer ${RESEND_API_KEY}`,"Content-Type":"application/json"}, body: resendBody({ from: RESEND_FROM, to:[clientEmail], subject:`✅ Validez votre prestation du ${m.date} — ALANE`, html: clientHtml }) }).catch(e => console.error("[cron-reset-monthly/reminders] échec ignoré :", e?.message)));
            if (smsEnabled) {
              const smsPresta  = smsTexte(`ALANE - Confirmez la fin de votre prestation ${m.metier||"Prestation"} du ${m.date} pour recevoir votre paiement. alane.fr`);
              const smsCashback = smsTexte(`ALANE - Votre prestataire a confirme la prestation du ${m.date}. Validez-la pour obtenir votre cashback. alane.fr`);
              const clientPhone = userMap[m.client_id]?.meta?.telephone;
              const prestaPhone = userMap[m.prestataire_id]?.meta?.telephone;
              if (!m.validation_prestataire && prestaPhone) vSends.push(sendSms(BREVO_API_KEY, prestaPhone, smsPresta));
              if (m.validation_prestataire && !m.validation_client && clientPhone) vSends.push(sendSms(BREVO_API_KEY, clientPhone, smsCashback));
            }
            await Promise.all(vSends);
            // L'horodatage anti-répétition est posé plus haut, avec les
            // notifications : il ne dépend plus de l'envoi des e-mails.
          }));
        }
      } catch (e) { console.error("cron validation reminders error:", e); }

      // ── 3. Auto-validation après 24h — que le prestataire ait confirmé ou non ─────
      let autoValidated = 0;
      try {
        // DST-safe : soustraire 1 jour calendaire plutôt que 86400000ms
        const yesterday = new Date();
        yesterday.setDate(yesterday.getDate() - 1);
        const yesterdayStr = yesterday.toISOString().slice(0, 10);

        // On récupère toutes les missions assignées (peu importe validation_prestataire)
        // dont la date est <= hier (filtre large — on affine en JS avec heure_debut + hours)
        const avRes = await fetch(
          `${SUPABASE_URL}/rest/v1/missions?status=eq.assigned&date=lte.${yesterdayStr}&select=id,client_id,prestataire_id,hours,actual_hours,tarif_horaire,metier,sector,date,date_debut,date_fin,heure_debut,started_at,montant_total,delay_status,arrival_delay_minutes,validation_prestataire,cashback_credited,extra_hours_tarif,extra_hours_appliquees,montant_heures_ajoutees,heures_ajoutees_dernier_jour,recurrence,heures_perdues,stripe_payment_intent`,
          { headers }
        );
        const autoMissionsRaw = await avRes.json();

        // Vérifier que 24h se sont effectivement écoulées depuis la FIN de la mission (heure_debut + hours)
        const nowTs = Date.now();
        const autoMissions = Array.isArray(autoMissionsRaw) ? autoMissionsRaw.filter(m => {
          if (!m.date) return true;
          // Formule de fuseau déportée dans _temps.js (règle CLAUDE.md : on ne la
          // recopie plus). Horaire prévu, pas le pointage réel : le délai de 24 h
          // court depuis la fin annoncée au client.
          const missionEndMs = finPrestationMs({ ...m, started_at: null, actual_hours: null });
          return missionEndMs === null || nowTs - missionEndMs >= 24 * 3600000;
        }) : [];

        if (autoMissions.length) {
          // Charger les taux cashback depuis platform_settings
          let CASHBACK_TIERS = [
            { min:0, max:2, rate:0.005 }, { min:3, max:5, rate:0.0075 },
            { min:6, max:9, rate:0.01 }, { min:10, max:999, rate:0.015 },
          ];
          try {
            const cbRes  = await fetch(`${SUPABASE_URL}/rest/v1/platform_settings?key=eq.cashback_rates&select=value`, { headers });
            const cbData = await cbRes.json();
            if (Array.isArray(cbData) && Array.isArray(cbData[0]?.value)) CASHBACK_TIERS = cbData[0].value;
          } catch (e) { console.error("cron cashback_rates fetch error:", e); }

          // Traitement séquentiel pour éviter les écritures concurrentes sur le même client
          for (const m of autoMissions) {
            try {
              // B-05: skip if cashback was already credited (idempotence)
              if (m.cashback_credited) {
                console.log(`cron auto-validate: cashback already credited for mission ${m.id}, skipping`);
                continue;
              }
              // Sans paiement enregistré, pas de validation automatique : elle
              // programmait le virement au prestataire et créditait le cashback du
              // client sur une prestation qu'aucun client n'avait réglée — ALANE
              // payait de sa poche. La validation par le client (`complete`) et le
              // back-office (`force_complete_mission`) refusent déjà ce cas
              // (relecture du 04/10/2026). Journalisé chaque passage : à régler à la main.
              if (!m.stripe_payment_intent) {
                console.error(`[cron auto-validate] prestation ${m.id} sans paiement enregistré : NON validée, `
                  + "aucun versement programmé. À examiner au back-office.");
                continue;
              }
              // Montants calculés par api/_cloture.js, comme la validation par le
              // client. Ce chemin en tenait sa propre version : elle omettait le
              // nombre de jours (une prestation de cinq jours n'en payait qu'un),
              // écrasait `montant_total` par la seule part horaire — effaçant les
              // frais de service encaissés, donc la trace de ce que le client avait
              // payé — et ignorait le plafonnement des heures en cas de décalage
              // d'horaire jamais arbitré.
              const { jours, partPrestataire, totalClient, ajustementRetard } = montantsDeCloture(m);
              if (partPrestataire <= 0) {
                console.error(`cron auto-validate: montant nul pour ${m.id} `
                  + `(heures=${m.actual_hours ?? m.hours}, tarif=${m.tarif_horaire}) — non clôturée`);
                continue;
              }
              const mLabel = esc(m.metier || m.sector || "Prestation");
              const lienApp = appUrl();

              // Lire le profil client au moment du traitement pour éviter les données périmées
              const cpRes  = await fetch(`${SUPABASE_URL}/rest/v1/profiles?id=eq.${m.client_id}&select=cashback_balance,commandes_mois`, { headers }).catch(() => null);
              const cpData = cpRes?.ok ? await cpRes.json().catch(() => null) : null;
              // Fiche illisible : le palier serait celui d'un premier achat du mois
              // — un cashback trop bas, crédité et annoncé sans trace (relecture du
              // 21/11/2026). Rien n'est crédité, c'est journalisé.
              const ficheCashbackLue = Array.isArray(cpData) && Boolean(cpData[0]);
              const profile = ficheCashbackLue ? cpData[0] : {};
              // Les journées non assurées ne comptent pas au palier, comme à la
              // validation par le client (`complete`) — relecture du 24/12/2026.
              // Ce même nombre est ajouté aux commandes du mois : la journée non
              // assurée ne relevait pas non plus les paliers suivants (30/12/2026).
              const joursAssures = joursAuQuota({ jours_absents: await lireJoursAbsents(m.id, SUPABASE_URL, headers, "cron/palier") }, jours);
              const missionsThisMonth = (profile.commandes_mois || 0) + joursAssures;
              const rate = tauxDuPalier(CASHBACK_TIERS, missionsThisMonth);
              const cashbackEarned = ficheCashbackLue ? Math.round(partPrestataire * rate * 100) / 100 : 0;
              if (!ficheCashbackLue) console.error(`[cron/auto-validation] fiche du client de ${m.id} illisible : cashback et ${jours} commande(s) NON enregistrés — palier inconnu, à recalculer et créditer à la main.`);
              const newBalance = Math.round(((profile.cashback_balance || 0) + cashbackEarned) * 100) / 100;

              // Marquer la mission complétée et cashback crédité (B-05: cashback_credited = idempotence guard).
              //
              // Écriture CONDITIONNELLE : seule une prestation toujours « assigned »
              // est validée. Elle ne l'était pas : si le client validait au même
              // instant, le cashback était crédité deux fois et la semaine suivante
              // d'une série créée deux fois ; et un litige ouvert entre la lecture
              // et ici était écrasé, le prestataire payé quand même (relecture du
              // 29/09/2026).
              const patchRes = await fetch(`${SUPABASE_URL}/rest/v1/missions?id=eq.${m.id}&status=eq.assigned`, {
                method: "PATCH", headers: { ...headers, "Prefer": "return=representation" },
                body: JSON.stringify({
                  status: "completed", validation_client: true, validation_prestataire: true,
                  montant_total: totalClient, cashback_credited: true,
                  // Heures plafonnées pour décalage : la facture lit `actual_hours`.
                  ...(ajustementRetard && !ajustementRetard.unJour ? { actual_hours: ajustementRetard.apres } : {}),
                  // Ce chemin ne programmait AUCUN virement : la prestation était
                  // clôturée, le prestataire recevait un e-mail lui annonçant un
                  // paiement « sous 3 à 5 jours ouvrés », et rien n'était jamais
                  // émis. Seule la validation explicite par le client payait.
                  payout_status: "pending",
                  payout_amount: partPrestataire,
                  payout_due_at: new Date(echeanceVersementMs(m)).toISOString(),
                }),
              });
              if (!patchRes.ok) {
                console.error(`cron auto-validate: PATCH mission ${m.id} failed`, await patchRes.text());
                continue;
              }
              const validees = await patchRes.json().catch(() => []);
              if (!Array.isArray(validees) || validees.length === 0) {
                // Validée par le client, mise en litige ou annulée entre-temps : rien à faire.
                console.log(`cron auto-validate: ${m.id} n'est plus « assigned » — ignorée.`);
                continue;
              }

              // Décalage jamais arbitré : heures plafonnées, et le client, qui les
              // avait toutes payées, remboursé de celles non faites — comme à la
              // validation par le client (api/_decalage.js).
              if (ajustementRetard) {
                await rembourserHeuresRetirees({
                  mission: m, euros: valeurHeuresRetirees(m, ajustementRetard.avant, ajustementRetard.apres),
                  supabaseUrl: SUPABASE_URL, headers, contexte: "cron/auto-validation/decalage",
                });
              }

              // Le crédit d'abord, ATTENDU : la notification et l'e-mail annonçaient
              // « Cashback crédité » avant de connaître son issue (relecture du
              // 22/11/2026). Son résultat n'était pas lu du 27/08 au 28/09/2026 : la
              // fonction échouait, et aucun cashback d'auto-validation n'était crédité.
              const cashbackCredite = !(ficheCashbackLue && cashbackEarned > 0) ? false
                : await fetch(`${SUPABASE_URL}/rest/v1/rpc/increment_cashback`, {
                  method: "POST", headers: { ...headers, "Prefer": "return=representation" },
                  body: JSON.stringify({ p_user_id: m.client_id, p_delta: cashbackEarned, p_missions: joursAssures }),
                }).then(async r => {
                  if (!r.ok) console.error(`[cron/auto-validation] cashback de ${cashbackEarned} € NON crédité au client de ${m.id} (${r.status}) :`,
                    (await r.text().catch(() => "")).slice(0, 200), "— à créditer à la main.");
                  return r.ok;
                }).catch(e => { console.error(`[cron/auto-validation] cashback de ${cashbackEarned} € sans réponse pour ${m.id} :`, e.message, "— vérifier le solde du client avant tout crédit à la main."); return false; });
              // Un cashback nul compte quand même les commandes du mois (palier).
              if (ficheCashbackLue && !(cashbackEarned > 0)) {
                await fetch(`${SUPABASE_URL}/rest/v1/rpc/increment_cashback`, {
                  method: "POST", headers: { ...headers, "Prefer": "return=representation" },
                  body: JSON.stringify({ p_user_id: m.client_id, p_delta: 0, p_missions: joursAssures }),
                }).then(r => { if (!r.ok) console.error(`[cron/auto-validation] ${jours} commande(s) NON comptées pour le client de ${m.id} (${r.status}).`); })
                  .catch(e => console.error(`[cron/auto-validation] commandes non comptées pour ${m.id} :`, e.message));
              }
              const cashbackAnnonce = cashbackCredite ? cashbackEarned : 0;
              // Retenu : repris si la prestation est ensuite remboursée.
              if (cashbackCredite) await noterCashbackGagne(m.id, cashbackEarned, SUPABASE_URL, headers, "cron/auto-validation");

              await Promise.all([
                // Notification client
                notifier({ user_id: m.client_id, type: "mission", title: "Prestation validée automatiquement ✅", body: `Votre prestation "${mLabel}" a été validée automatiquement (délai 24h dépassé).${cashbackAnnonce > 0 ? ` Cashback crédité : +${euros(cashbackAnnonce)}` : ""}`}, SUPABASE_URL, headers).catch(e => console.error("[cron-reset-monthly/reminders] échec ignoré :", e?.message)),
                // Notification prestataire
                m.prestataire_id && notifier({ user_id: m.prestataire_id, type: "mission", title: "Prestation validée ✅", body: `Votre prestation "${mLabel}" a été validée. Votre paiement de ${euros(partPrestataire)} est programmé à la fermeture du délai de 48 h dont le client dispose pour signaler un problème.`}, SUPABASE_URL, headers).catch(e => console.error("[cron-reset-monthly/reminders] échec ignoré :", e?.message)),
                // Email prestataire — réutilise userMap déjà chargé
                (async () => {
                  if (!m.prestataire_id || !RESEND_API_KEY) return;
                  const prestaEmail = userMap[m.prestataire_id]?.email;
                  const prestaPrenom = userMap[m.prestataire_id]?.meta?.prenom || nameMap[m.prestataire_id] || "Prestataire";
                  if (!prestaEmail) return;
                  await fetch("https://api.resend.com/emails", {
                    method: "POST",
                    headers: { "Authorization": `Bearer ${RESEND_API_KEY}`, "Content-Type": "application/json" },
                    body: resendBody({ from: RESEND_FROM, to: [prestaEmail], subject: `Prestation validée — votre paiement est en cours 💰`, html: `<div style="font-family:sans-serif;max-width:480px;margin:auto;background:#0A1628;color:#fff;padding:32px;border-radius:16px"><h2 style="color:#A29BFE;margin:0 0 12px">Prestation validée automatiquement ✅</h2><p>Bonjour ${esc(prestaPrenom)},</p><p>Le délai de validation de 24h étant écoulé, votre prestation <strong>${mLabel}</strong> a été automatiquement validée.</p><p>Votre paiement de <strong style="color:#A29BFE">${euros(partPrestataire)}</strong> est programmé le <strong>${new Date(echeanceVersementMs(m)).toLocaleDateString("fr-FR", { timeZone: "Europe/Paris", day: "numeric", month: "long" })}</strong>, à la fermeture du délai de 48 h dont le client dispose pour signaler un problème. Il sera ensuite versé sur votre IBAN sous 2 à 7 jours ouvrés selon votre banque.</p><div style="margin-top:18px;padding:12px;border-radius:10px;background:rgba(255,255,255,0.06)"><div style="font-weight:700;font-size:12px;margin-bottom:5px">${esc(INFORMATION_FISCALE.titre)}</div><div style="font-size:11px;line-height:1.7;color:rgba(255,255,255,0.75)">${esc(INFORMATION_FISCALE.texte).replace(/\n/g, "<br/>")}</div></div><p style="margin-top:24px;color:rgba(255,255,255,0.5);font-size:12px">L'équipe ALANE · <a href="${lienApp}" style="color:#7C6FE0;">www.alane.fr</a></p></div>` }),
                  }).catch(e => console.error("[cron-reset-monthly/reminders] échec ignoré :", e?.message));
                })(),
                // Email client — confirmation auto-validation
                (async () => {
                  if (!RESEND_API_KEY) return;
                  const clientEmail = userMap[m.client_id]?.email;
                  const clientPrenom = userMap[m.client_id]?.meta?.prenom || nameMap[m.client_id] || "Client";
                  if (!clientEmail) return;
                  await fetch("https://api.resend.com/emails", {
                    method: "POST",
                    headers: { "Authorization": `Bearer ${RESEND_API_KEY}`, "Content-Type": "application/json" },
                    body: resendBody({ from: RESEND_FROM, to: [clientEmail], subject: `Prestation validée automatiquement — ALANE`, html: `<div style="font-family:sans-serif;max-width:480px;margin:auto;background:#0A1628;color:#fff;padding:32px;border-radius:16px"><h2 style="color:#F0B429;margin:0 0 12px">Prestation validée ✅</h2><p>Bonjour ${esc(clientPrenom)},</p><p>Votre prestation <strong>${mLabel}</strong> a été automatiquement validée, le délai de confirmation de 24h étant écoulé.</p>${cashbackAnnonce > 0 ? `<p>Votre cashback de <strong style="color:#F0B429">+${euros(cashbackAnnonce)}</strong> a été crédité. Vous pourrez l'utiliser au paiement d'une prochaine réservation.</p>` : ""}<p style="margin-top:24px;color:rgba(255,255,255,0.5);font-size:12px">L'équipe ALANE · <a href="${lienApp}" style="color:#7C6FE0;">www.alane.fr</a></p></div>` }),
                  }).catch(e => console.error("[cron-reset-monthly/reminders] échec ignoré :", e?.message));
                })(),
              ]);
              autoValidated++;
              // Le quota du mois, comme à la validation par le client : sans lui,
              // une prestation validée automatiquement ne comptait nulle part.
              if (m.prestataire_id) await compterAuQuota(m.prestataire_id, joursAuQuota({ jours_absents: await lireJoursAbsents(m.id, SUPABASE_URL, headers, "cron/validation automatique") }, nombreDeJours(m)), SUPABASE_URL, headers, "cron/validation automatique", m);
              // Série hebdomadaire : même suite que la validation par le client
              // (`complete`). Sans elle, une semaine validée automatiquement
              // arrêtait la série sans que personne le sache.
              if (m.recurrence) {
                const serie = await programmerOccurrenceSuivante(m.id, SUPABASE_URL, headers)
                  .catch(e => { console.error(`[cron] série de ${m.id} :`, e.message); return { mode: "echec" }; });
                console.log(`[cron] série de ${m.id} → ${serie.mode}`);
              }
            } catch (e) { console.error(`cron auto-validate mission ${m.id} error:`, e); }
          }
        }
      } catch (e) { console.error("cron auto-validation error:", e); }

      // ── 4. Notifications de fin de mission (missions terminées depuis la dernière exécution) ──
      let endNotifSent = 0;
      try {
        const enRes = await fetch(
          `${SUPABASE_URL}/rest/v1/missions?status=eq.assigned&end_notif_sent=not.is.true&select=id,client_id,prestataire_id,metier,sector,date,date_debut,date_fin,heure_debut,hours,ville,started_at,arrived_at,arrival_delay_minutes,arrivee_localisation,identite_statut`,
          { headers }
        );
        const enMissions = await enRes.json().catch(() => []);
        if (Array.isArray(enMissions)) {
          const nowMs = Date.now();
          const ended = enMissions.filter(m => {
            // Une prestation n'est terminée que si le prestataire l'a réellement
            // démarrée. Sans started_at, le calcul se faisait sur l'horaire prévu :
            // le client recevait « prestation terminée, validez » alors que
            // personne n'avait déclaré s'être présenté.
            //
            // Fin calculée par _temps.js : sur une série, celle du DERNIER jour.
            // Recopiée ici sur le seul pointage, elle annonçait « terminée,
            // validez » dès le soir du premier jour (audit « prestations »).
            if (m.started_at) {
              const finMs = finPrestationMs(m);
              return finMs !== null && nowMs >= finMs;
            }
            return false;
          });

          // Prestations dont l'horaire est dépassé sans aucun pointage : on alerte
          // le prestataire, et surtout on ne dit pas au client qu'elle est terminée.
          // Le calcul était recopié ici avec le signe du décalage inversé
          // (`naive - offset` au lieu de `naive + offset`) : l'alerte partait
          // quatre heures trop tard en été. Il passe désormais par _temps.js.
          const sansPointage = enMissions.filter(m => {
            if (m.started_at || !m.date) return false;
            // L'absence de pointage se constate dès la fin du PREMIER jour :
            // `date_fin`, désormais lue pour l'avis de fin, est neutralisée ici.
            const finMs = finPrestationMs({ ...m, date_fin: null });
            return finMs !== null && nowMs >= finMs;
          });
          for (const m of ended) {
            try {
              const mLabel = esc(m.metier || m.sector || "Prestation");
              const appUrl2 = appUrl();
              const prestaEmail2 = userMap[m.prestataire_id]?.email;
              const clientEmail2 = userMap[m.client_id]?.email;
              const prestaName2  = nameMap[m.prestataire_id] || "Prestataire";
              const clientName2  = nameMap[m.client_id] || "Client";
              const sends2 = [];
              // In-app notification prestataire
              if (m.prestataire_id)
                sends2.push(notifier({ user_id: m.prestataire_id, type: "mission", title: "Confirmez la fin de votre prestation ✅", body: `Votre prestation "${mLabel}" est terminée. Confirmez depuis votre espace pour déclencher votre paiement.`}, SUPABASE_URL, headers).catch(e => console.error("[cron-reset-monthly/reminders] échec ignoré :", e?.message)));
              if (RESEND_API_KEY && prestaEmail2)
                sends2.push(fetch("https://api.resend.com/emails", { method:"POST", headers:{"Authorization":`Bearer ${RESEND_API_KEY}`,"Content-Type":"application/json"}, body: resendBody({ from: RESEND_FROM, to:[prestaEmail2], subject:`🎉 Prestation terminée — confirmez pour être payé(e) · ALANE`, html:`<div style="font-family:sans-serif;max-width:480px;margin:auto;background:#0A1628;color:#fff;padding:32px;border-radius:16px"><h2 style="color:#10D98F">Prestation terminée !</h2><p>Bonjour ${esc(prestaName2)},</p><p>Votre prestation <strong>${mLabel}</strong> vient de se terminer. <strong>Confirmez la fin</strong> depuis votre espace ALANE pour déclencher votre paiement.</p><a href="${appUrl2}" style="display:inline-block;background:#10D98F;color:#fff;text-decoration:none;padding:12px 24px;border-radius:10px;font-weight:700;margin-top:16px">Confirmer ma prestation →</a><p style="margin-top:24px;color:rgba(255,255,255,0.4);font-size:11px">L'équipe ALANE · <a href="${appUrl2}" style="color:#7C6FE0;">www.alane.fr</a></p></div>` }) }).catch(e => console.error("[cron-reset-monthly/reminders] échec ignoré :", e?.message)));
              if (smsEnabled && m.prestataire_id) {
                const prestaPhone2 = userMap[m.prestataire_id]?.meta?.telephone;
                if (prestaPhone2) sends2.push(sendSms(BREVO_API_KEY, prestaPhone2, `✅ ALANE - Votre prestation ${mLabel} est terminée. Confirmez depuis l'app pour recevoir votre paiement. — alane.fr`));
              }
              if (RESEND_API_KEY && clientEmail2)
                sends2.push(fetch("https://api.resend.com/emails", { method:"POST", headers:{"Authorization":`Bearer ${RESEND_API_KEY}`,"Content-Type":"application/json"}, body: resendBody({ from: RESEND_FROM, to:[clientEmail2], subject:`✅ Prestation terminée — validation en attente · ALANE`, html:`<div style="font-family:sans-serif;max-width:480px;margin:auto;background:#0A1628;color:#fff;padding:32px;border-radius:16px"><h2 style="color:#F0B429">Prestation terminée</h2><p>Bonjour ${esc(clientName2)},</p><p>La prestation <strong>${mLabel}</strong> vient de se terminer. Votre prestataire va confirmer la fin depuis son espace. Vous serez notifié(e) pour valider.</p><a href="${appUrl2}" style="display:inline-block;background:#F0B429;color:#fff;text-decoration:none;padding:12px 24px;border-radius:10px;font-weight:700;margin-top:16px">Suivre ma prestation →</a><p style="margin-top:24px;color:rgba(255,255,255,0.4);font-size:11px">L'équipe ALANE · <a href="${appUrl2}" style="color:#7C6FE0;">www.alane.fr</a></p></div>` }) }).catch(e => console.error("[cron-reset-monthly/reminders] échec ignoré :", e?.message)));
              await Promise.all(sends2);
              endNotifSent += sends2.length;
              await fetch(`${SUPABASE_URL}/rest/v1/missions?id=eq.${m.id}`, {
                method:"PATCH", headers:{ ...headers, "Prefer":"return=minimal" },
                body: JSON.stringify({ end_notif_sent: true }),
              }).catch(e => console.error("[cron-reset-monthly/reminders] échec ignoré :", e?.message));
            } catch(e) { console.error(`end-notif mission ${m.id}:`, e); }
          }

          // Horaire dépassé sans démarrage : on relance le prestataire, sans
          // jamais annoncer au client une prestation qui n'a pas été pointée.
          // Le drapeau end_notif_sent n'est pas posé : la relance se répétera
          // à chaque passage tant que rien n'est pointé.
          for (const m of sansPointage) {
            try {
              const mLabel2 = esc(m.metier || m.sector || "Prestation");
              // Arrivée signalée, démarrage jamais fait : le plus souvent un
              // client absent. Le prestataire lisait « vous n'avez pas signalé
              // votre arrivée », et le client « votre prestataire n'a pas
              // signalé son arrivée » — deux affirmations fausses (23/12/2026).
              // Arrivée PROUVÉE, comme `cancel_client` (api/_annulation.js) : une
              // arrivée sans position sur place ni identité confirmée, ou trop
              // tardive, ne protège pas le prestataire — il lisait « le paiement
              // ne peut pas lui être rendu sans examen » et ne faisait rien,
              // pendant que le client était remboursé (relecture du 24/12/2026).
              const arrive = arriveeSignaleeATemps({ ...m, status: "assigned" });
              if (m.prestataire_id && arrive) {
                await notifier({
                    user_id: m.prestataire_id,
                    type: "mission",
                    title: "Prestation non démarrée ⚠️",
                    body: `Vous avez signalé votre arrivée pour « ${mLabel2} », mais pas le démarrage. Si vous êtes intervenu, confirmez la fin depuis l'application. Si le client était absent, écrivez à direction@alane.fr : votre arrivée est enregistrée, et le paiement ne peut pas lui être rendu sans examen.`,
                  }, SUPABASE_URL, headers).catch(e => console.error("[cron-reset-monthly/reminders] échec ignoré :", e?.message));
              }
              if (m.prestataire_id && !arrive) {
                await notifier({
                    user_id: m.prestataire_id,
                    type: "mission",
                    title: m.arrived_at ? "Prestation non démarrée ⚠️" : "Arrivée non signalée ⚠️",
                    body: `L'horaire de votre prestation « ${mLabel2} » est dépassé et ${m.arrived_at ? "votre arrivée n'a pas pu être confirmée sur place (position du téléphone ou identité)" : "vous n'avez pas signalé votre arrivée"}. Si vous êtes intervenu, confirmez la fin depuis l'application : votre client est interrogé, et s'il indique que personne n'est venu sans que vous l'ayez confirmée, il est remboursé.`,
                  }, SUPABASE_URL, headers).catch(e => console.error("[cron-reset-monthly/reminders] échec ignoré :", e?.message));
              }
              if (smsEnabled && m.prestataire_id && arrive) {
                const tel = userMap[m.prestataire_id]?.meta?.telephone;
                if (tel) await sendSms(BREVO_API_KEY, tel, smsTexte(`ALANE - Prestation ${mLabel2} non demarree. Si vous etes intervenu, confirmez la fin dans l'application. Client absent : ecrivez a direction@alane.fr. alane.fr`));
              }
              if (smsEnabled && m.prestataire_id && !arrive) {
                const tel = userMap[m.prestataire_id]?.meta?.telephone;
                if (tel) await sendSms(BREVO_API_KEY, tel, smsTexte(`ALANE - ${m.arrived_at ? "Arrivee non confirmee sur place" : "Arrivee non signalee"} : votre prestation ${mLabel2} devait avoir commence. Si vous etes intervenu, confirmez la fin dans l'application, sinon votre client pourra etre rembourse. alane.fr`));
              }
              // ── Le client est interrogé, UNE fois (décision d'Alexandre, 30/09/2026)
              //
              // Une prestation jamais pointée était validée d'office 24 h après
              // sa fin, et le prestataire payé — y compris quand personne n'était
              // venu, sans que le client le sache. Il répond désormais depuis
              // l'application : « oui » valide ; « non » rembourse intégralement,
              // ou ouvre un litige si le prestataire affirme être venu (c'est
              // alors l'équipe qui tranche). Sans réponse sous 24 h, la
              // prestation est validée, comme avant.
              if (m.client_id) {
                const titreQuestion = "La prestation a-t-elle eu lieu ?";
                const dq = await fetch(`${SUPABASE_URL}/rest/v1/notifications?user_id=eq.${m.client_id}`
                  + `&ref_id=eq.${m.id}&title=eq.${encodeURIComponent(titreQuestion)}&select=id&limit=1`, { headers });
                const deja = dq.ok ? await dq.json().catch(() => null) : null;
                if (!Array.isArray(deja)) {
                  console.error(`[sans-pointage] question au client illisible pour ${m.id} (${dq.status}) — non envoyée ce passage`);
                } else if (deja.length === 0) {
                  await notifier({
                    user_id: m.client_id, type: "mission", ref_id: m.id,
                    title: titreQuestion,
                    // Arrivée PROUVÉE seulement (position sur place ou identité
                    // confirmée) : sinon, « personne n'est venu » rembourse
                    // toujours, et le message le dit.
                    body: arriveeSignaleeATemps({ ...m, status: "assigned" })
                      ? `Votre prestataire a signalé son arrivée sur place pour « ${mLabel2} », mais la prestation n'a pas démarré. `
                        + "Si elle n'a pas eu lieu, signalez-le depuis l'application : notre équipe examine la situation. Sans réponse de votre part sous 24 h, elle sera considérée comme réalisée."
                      : `Votre prestataire n'a pas signalé son arrivée pour « ${mLabel2} ». Dites-nous si la prestation a bien eu lieu : `
                        + "si personne n'est venu, vous êtes intégralement remboursé. Sans réponse de votre part sous 24 h, elle sera considérée comme réalisée.",
                  }, SUPABASE_URL, headers).catch(e => console.error(`[sans-pointage] question au client non envoyée pour ${m.id} :`, e?.message));
                }
              }
            } catch(e) { console.error(`sans-pointage mission ${m.id}:`, e); }
          }
        }
      } catch(e) { console.error("end-notif in reminders error:", e); }

      // Demandes de report sans réponse à l'échéance : elles tombent, la
      // prestation reste à sa date, le client est prévenu (api/_report.js).
      await expirerReports({ supabaseUrl: SUPABASE_URL, headers, notifier });

      return res.status(200).json({ success: true, reminders: sent, validationReminders: validationSent, autoValidated, endNotifSent, missions: missions.length, versements: bilan.versements, inscriptions: bilan.inscriptions, orphelins: bilan.orphelins });
    } catch (e) {
      console.error("cron reminders error:", e);
      return res.status(500).json({ error: "Erreur rappels" });
    }
  }

  // L'expiration des demandes sans réponse est traitée UNE fois, en tête de ce
  // fichier (« toutes routes »), avec remboursement vérifié et remise en attente
  // si Stripe refuse. Un second bloc, ici, la reprenait le 1er du mois : il ne
  // lisait pas le paiement, ne remboursait donc rien, passait la prestation en
  // « refusée » et écrivait au client « Votre paiement a été intégralement
  // remboursé » — y compris pour celles que le premier bloc venait de remettre
  // en attente faute de remboursement (relecture du 04/10/2026). Retiré.

  // ── Mode reset mensuel (défaut) ─────────────────────────────────
  try {
    // Reset mensuel : remet les DEUX compteurs à 0 — le quota du prestataire
    // (missions_completed_month) et les commandes du client (commandes_mois) —
    // ET débloque trial_exhausted pour TOUS les profils.
    // Le quota free (2 missions/mois) est mensuel — trial_exhausted doit se réinitialiser chaque 1er du mois.
    //
    // Sauf les comptes recréés (liste anti-recréation) : la remise à zéro leur
    // rendait le quota gratuit, chaque mois (décision D4, 14/10/2026). Leurs
    // compteurs repartent de zéro, leur pénalité reste. Liste illisible : la
    // remise à zéro vaut pour tous, et la tâche des deux heures repose la
    // pénalité au passage suivant. Tous sont remis à zéro, puis les comptes
    // recréés repénalisés par lots : les écarter dans l'adresse faisait échouer
    // la remise à zéro de tous au-delà de 400 environ (relecture du 15/10/2026).
    let recrees = new Set();
    try {
      recrees = await comptesRecrees(SUPABASE_URL, headers);
    } catch (e) {
      console.error("[reset] comptes recréés non déterminés — pénalité reposée au prochain passage :", e.message);
    }
    const remise = await remiseAZeroMensuelle(SUPABASE_URL, headers, recrees);
    if (!remise.ok) {
      console.error("cron-reset-monthly error:", remise.detail);
      return res.status(500).json({ error: "Erreur reset" });
    }

    // Rétrogradation des abonnements échus.
    //
    // Elle partait de `user_metadata` et n'écrivait que là : `profiles`, qui
    // décide du quota, restait en Premium, et la date de fin était effacée —
    // l'abonné gardait son quota payant sans payer (scénario de recette e2e/11,
    // 24/09/2026). Elle part désormais de `profiles`, source du plan et de sa
    // date de fin, et écrit les deux. Voir api/_abonnement.js.
    let downgrades = 0;
    try {
      // Page par page (api/_lignes.js) : `limit=5000` ne rendait que 1 000 lignes.
      const candidats = await lireTout(
        `${SUPABASE_URL}/rest/v1/profiles?plan_abonnement=neq.free&subscription_end_date=not.is.null`
        + `&select=id,plan_abonnement,subscription_end_date`,
        headers
      );
      const echus = (Array.isArray(candidats) ? candidats : []).filter(p => abonnementEchu(p));
      for (const p of echus) {
        if (await retrograderEnGratuit(p.id, SUPABASE_URL, headers, "cron/abonnements")) downgrades++;
      }
    } catch (e) { console.error("[cron/abonnements] rétrogradation interrompue :", e.message); }

    console.log(`cron-reset-monthly: prestations reset, ${downgrades} abonnements expirés downgradés`);
    return res.status(200).json({ success: true, downgrades });
  } catch (e) {
    console.error("cron-reset-monthly:", e);
    return res.status(500).json({ error: "Erreur serveur" });
  }
}

/**
 * La dernière retenue « paiement remboursé » de cette prestation a-t-elle été
 * levée au back-office ? Lecture impossible : false (on retient, par prudence).
 */
export async function retenueLeveeApresControle(missionId, supabaseUrl, headers) {
  try {
    const r = await fetch(`${supabaseUrl}/rest/v1/bo_logs?target_id=eq.${missionId}`
      + "&action=in.(retenue_paiement_rembourse,lever_retenue,lever_retenue_sans_effet)&select=action,created_at&order=created_at.desc&limit=50", { headers });
    const l = await r.json().catch(() => null);
    if (!r.ok || !Array.isArray(l)) {
      console.error(`[versements] journal des retenues de ${missionId} illisible (${r.status}) — retenue maintenue.`);
      return false;
    }
    // Une levée restée sans effet (retenue introuvable, écriture refusée) est
    // suivie de `lever_retenue_sans_effet` : elle ne compte pas (01/01/2027).
    // La levée doit SUIVRE une retenue pour ce motif : une levée plus ancienne,
    // d'une retenue d'une autre nature, ne vaut pas accord sur un paiement
    // remboursé depuis.
    // Chaque `lever_retenue_sans_effet` annule la levée qui la précède, et elle
    // seule : un second clic sur une retenue déjà levée écrit une levée puis sa
    // contre-écriture, et la levée réussie d'avant doit continuer de compter
    // (relecture du 02/01/2027). Une retenue posée après la dernière levée
    // valable la rend caduque.
    let annulees = 0;
    for (const x of l) {
      if (x.action === "lever_retenue_sans_effet") annulees++;
      else if (x.action === "lever_retenue") {
        if (annulees > 0) { annulees--; continue; }
        return l.some(y => y.action === "retenue_paiement_rembourse");
      } else return false;
    }
    return false;
  } catch (e) {
    console.error(`[versements] journal des retenues de ${missionId} illisible :`, e.message, "— retenue maintenue.");
    return false;
  }
}

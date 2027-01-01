import { resendBody, sendEmail, euros } from "./_email.js";
import { sendPushToUser, sendWebPush, notifier, serviceDeNotificationReconnu, serviceDe } from "./_push.js";

import { debiterCashback, restituerCashback, plafonnerRemboursement, tauxDuPalier } from "./_cashback.js";
import { noterCashbackGagne } from "./_reprise_cashback.js";
import { valeurHeuresRetirees, rembourserHeuresRetirees, retardADeduireDuJour, retardAggraveApresRefus } from "./_decalage.js";
import { finPrestationMs, debutPrestationMs, echeanceVersementMs, retardMinutes, fenetrePartagePosition, fenetrePointage, fenetreHeuresSupp, finPremierJourMs, dateDuJourFr, texteDelaiReponse, dureeTexte } from "./_temps.js";
import { montantsDeCloture, nombreDeJours } from "./_cloture.js";
import { declencherOffreLancement, offreActive } from "./_offre.js";
import { INFORMATION_FISCALE } from "./_fiscal.js";
import { calculerFrais, lireFraisService, lireFraisServiceEtat } from "./_montant.js";
import { lireComptesAuth } from "./_auth.js";
import { motsSuspects, signalerAuBackOffice } from "./_moderation.js";
import { alerteExterieureDue, nomExpediteur, texteSmsMessage, DELAI_NON_LU_MS, HISTORIQUE_MAX } from "./_messagerie.js";
import { sansPrestataireTrouve, fraisRetenusAnnulationClient, arriveeSignaleeATemps } from "./_annulation.js";
import { verifierPaiementReservation, delaiReponseMinutes, rembourserDoublonPaiement, messageDoublon } from "./_paiement.js";
import { abonnementEchu, retrograderEnGratuit } from "./_abonnement.js";
import { prixHeuresSupp, tarifSuppValide, TARIF_SUPP_MIN, TARIF_SUPP_MAX, surPlusieursJours, porteeDemande, joursFactures,
  detailAjouts, journeesCouvertes, cumulsAjouts, ajoutsNonFaits, dureeMaxDesJournees, tarifSuppFixe } from "./_heures_supp.js";

// Version du texte de rétractation présenté au client avant paiement. Elle est
// enregistrée avec la renonciation : sans elle, on saura dans deux ans QUAND le
// client a renoncé, mais pas À QUOI. Toute modification du texte affiché doit
// s'accompagner d'un incrément ici.
const VERSION_RETRACTATION = "2026-08-15";

// Même règle pour le mandat de facturation accepté par le prestataire.
const VERSION_MANDAT_FACTURATION = "2026-08-15";

// Version du mandat d'encaissement, accepté séparément des CGPS.
const VERSION_MANDAT_ENCAISSEMENT = "2026-08-16";

// Majorité de l'appelant, vérifiée par le SERVEUR.
//
// L'article 3 des CGPS réserve l'accès aux personnes majeures. Le contrôle
// existait, mais dans le navigateur seulement : il suffisait d'ouvrir les outils
// de développement, ou d'appeler l'API directement, pour le contourner. Un
// mineur ne peut pas s'obliger seul ; un contrat de prestation qu'il signe est
// annulable, et le paiement avec.
//
// La vérification est faite au moment qui compte — l'engagement financier — et
// non à l'inscription : c'est là qu'elle a un effet utile.
//
// En l'absence de date de naissance, on laisse passer : le champ n'est
// obligatoire que depuis l'ajout du contrôle, et bloquer les comptes anciens
// ferait plus de dégâts que le risque qu'on écarte. Le cas est journalisé.
async function appelantMajeur(userId, supabaseUrl, headers) {
  try {
    const r = await fetch(`${supabaseUrl}/auth/v1/admin/users/${userId}`, { headers });
    if (!r.ok) return { ok: true, raison: "profil illisible" };
    const u = await r.json();
    const dn = u?.user_metadata?.date_naissance;
    if (!dn) {
      console.log(`[majorite] date de naissance absente pour ${userId} — contrôle non applicable`);
      return { ok: true, raison: "date absente" };
    }
    const naissance = new Date(dn);
    if (isNaN(naissance.getTime())) return { ok: true, raison: "date illisible" };
    const majoriteLe = new Date(naissance);
    majoriteLe.setFullYear(majoriteLe.getFullYear() + 18);
    return { ok: Date.now() >= majoriteLe.getTime() };
  } catch (e) {
    console.error("[majorite] contrôle impossible :", e.message);
    return { ok: true, raison: "erreur" };
  }
}
import { messageSecteurFerme, secteurOuvert, etatSecteursAvecCache, secteursDuProfil } from "./_secteurs.js";
import { etatRegularisation } from "./_documents.js";
import { dateImmatriculation } from "./_sirene.js";
import crypto from "crypto";
import { appUrl } from "./_url.js";
import { prevenirNouvelleDemande } from "./_nouvelle_demande.js";
import { noterPropositions } from "./_propositions.js";
import { programmerOccurrenceSuivante } from "./_recurrence.js";
import { ecrireVerifie, resumeErreur } from "./_ecriture.js";
import { joursAbsents, estAbsent, joursAuQuota, montantsAbsence, refusAbsence, lireJoursAbsents } from "./_absences.js";
import { remboursementDejaFait } from "./_virement.js";
import { refusReport, demandeDeReport, champsDuReport, prestationReportee, reportEnAttente, reportEchu, libelleReport, lireReports, premierJour } from "./_report.js";
import { porteHeuresAjoutees } from "./_modification.js";
import { joursCouverts, conflitDeCreneau, premierJourEnConflit, filtrePeriode } from "./_creneaux.js";
import { rembourserAjoutsNonFaits, paiementsHeuresSupp } from "./_remboursement_bo.js";
import { lirePosition, constatArrivee, libelleConstat } from "./_localisation.js";
import { justificatifsDe, habilitePour, habiliteDans } from "./_habilitations.js";
import { photosVerifiees } from "./_photos.js";
import { lireTout } from "./_lignes.js";

// Délai avant l'envoi de la notification de test (`push_test`).
const DELAI_NOTIFICATION_TEST_MS = 5000;

function haversineKm(lat1, lon1, lat2, lon2) {
  const R = 6371;
  const dLat = (lat2 - lat1) * Math.PI / 180;
  const dLon = (lon2 - lon1) * Math.PI / 180;
  const a = Math.sin(dLat/2)**2 + Math.cos(lat1*Math.PI/180) * Math.cos(lat2*Math.PI/180) * Math.sin(dLon/2)**2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1-a));
}

// Geocode a French city/postal-code string via the free government API (no key needed)
const _geocodeCache = {};
async function geocodeFR(query) {
  if (!query) return null;
  const q = String(query).trim().toLowerCase();
  if (_geocodeCache[q]) return _geocodeCache[q];
  try {
    const r = await fetch(`https://api-adresse.data.gouv.fr/search/?q=${encodeURIComponent(q)}&limit=1`, { signal: AbortSignal.timeout(3000) });
    if (!r.ok) return null;
    const d = await r.json();
    const feat = d?.features?.[0];
    if (!feat) return null;
    const [lon, lat] = feat.geometry.coordinates;
    const result = { lat, lon };
    _geocodeCache[q] = result;
    return result;
  } catch (e) {
    // Repli volontaire sur null : sans coordonnées, le filtre de distance ne
    // s'applique pas et le prestataire reste candidat. Mieux vaut proposer trop
    // large que ne proposer personne pendant une panne de l'API Adresse.
    // Mais on le dit — sinon le rayon d'intervention cesse silencieusement de
    // fonctionner et personne ne s'en aperçoit (règle 1.2).
    console.error(`[geocode] « ${q} » non résolue :`, e.message);
    return null;
  }
}

// HTML escaping — prevents XSS in email templates
const esc = (s) => String(s||"").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;");

// SMS sanitization — strip CRLF to prevent header injection + cap length
const smsClean = (s, max = 160) => String(s||"").replace(/[\r\n\t]/g," ").trim().slice(0, max);

// Détection de conflit de créneau pour un prestataire
// Retourne la mission conflictuelle ou null si pas de conflit.
//
// Journée par journée (06/10/2026, `api/_creneaux.js`) : une prestation de
// plusieurs jours était comparée sur son seul premier jour. `mission` est la
// prestation à placer ; si sa période n'a pas été lue par l'appelant, elle est
// relue ici.
async function checkPrestaireConflict(prestataire_id, mission, supabaseUrl, headers, excludeMissionId = null) {
  if (!mission?.heure_debut || !(mission?.date || mission?.date_debut)) return null;
  try {
    let m = mission;
    if (m.date_fin === undefined && excludeMissionId) {
      const r = await fetch(`${supabaseUrl}/rest/v1/missions?id=eq.${excludeMissionId}&select=date,date_debut,date_fin,heure_debut,hours,heures_ajoutees_detail`, { headers });
      const l = await r.json().catch(() => null);
      if (r.ok && Array.isArray(l) && l[0]) m = { ...mission, date_debut: l[0].date_debut, date_fin: l[0].date_fin, heures_ajoutees_detail: l[0].heures_ajoutees_detail };
      else console.error(`[missions] période de ${excludeMissionId} illisible (${r.status}) — conflit vérifié sur le premier jour seul.`);
    }
    const jours = joursCouverts(m);
    if (!jours.length) return null;
    // La veille aussi : un créneau de nuit qui passe minuit occupe le premier jour.
    const veille = new Date(`${jours[0]}T12:00:00Z`);
    veille.setUTCDate(veille.getUTCDate() - 1);
    // Le lendemain du dernier jour : un créneau de nuit de la nouvelle prestation y déborde.
    const lendemain = new Date(`${jours[jours.length - 1]}T12:00:00Z`);
    lendemain.setUTCDate(lendemain.getUTCDate() + 1);
    let url = `${supabaseUrl}/rest/v1/missions?prestataire_id=eq.${prestataire_id}&status=in.(assigned,pending_acceptance)`
      + `&${filtrePeriode(veille.toISOString().slice(0, 10), lendemain.toISOString().slice(0, 10))}`
      + `&select=id,date,date_debut,date_fin,heure_debut,hours,metier,heures_ajoutees_detail,heures_ajoutees_dernier_jour`;
    if (excludeMissionId) url += `&id=neq.${excludeMissionId}`;
    const res = await fetch(url, { headers });
    if (!res.ok) {
      console.error(`[missions] conflit de créneau non vérifié pour ${prestataire_id} (${res.status}).`);
      return null;
    }
    const existing = await res.json().catch(() => []);
    if (!Array.isArray(existing)) return null;
    return conflitDeCreneau(m, existing);
  } catch (e) { console.error("[missions] conflit de créneau non vérifié :", e.message); }
  return null;
}

// Rate limiting — Upstash Redis (persistant cross-instances) avec fallback in-memory
const _rl = new Map();
function _rlMemory(ip, max, windowMs) {
  const now = Date.now();
  const rec = _rl.get(ip) || { count: 0, reset: now + windowMs };
  if (now > rec.reset) { rec.count = 0; rec.reset = now + windowMs; }
  rec.count++;
  _rl.set(ip, rec);
  return rec.count > max;
}
async function checkRateLimit(ip, max = 120, windowMs = 60_000) {
  const REDIS_URL   = (process.env.UPSTASH_REDIS_REST_URL || "").replace(/\s/g, "");
  const REDIS_TOKEN = (process.env.UPSTASH_REDIS_REST_TOKEN || "").replace(/\s/g, "");
  if (!REDIS_URL || !REDIS_TOKEN) return _rlMemory(ip, max, windowMs);
  try {
    const key = `rl:missions:${ip}`;
    const ttl = Math.ceil(windowMs / 1000);
    const r = await fetch(`${REDIS_URL}/pipeline`, {
      method: "POST",
      headers: { Authorization: `Bearer ${REDIS_TOKEN}`, "Content-Type": "application/json" },
      body: JSON.stringify([["INCR", key], ["EXPIRE", key, ttl, "NX"]]),
    });
    if (!r.ok) return _rlMemory(ip, max, windowMs);
    const data = await r.json();
    const count = data?.[0]?.result ?? 1;
    return count > max;
  } catch { return _rlMemory(ip, max, windowMs); }
}

// Remboursement intégral d'une prestation payée mais non honorée : refus du
// prestataire, ou délai d'acceptation expiré. Ces trois chemins laissaient
// l'argent du client bloqué alors que l'écran d'attente lui annonce « votre
// paiement est intégralement remboursé ». Les seuls remboursements existants
// couvraient les annulations.
// Retourne { ok, mode, detail } — n'interrompt jamais l'appelant : mieux vaut une
// prestation correctement refusée avec un remboursement à reprendre à la main
// qu'une prestation bloquée en attente.
async function rembourserPrestation(mission, supabaseUrl, serviceHeaders, motif) {
  const intent = mission?.stripe_payment_intent;
  if (!intent) return { ok: true, mode: "aucun_paiement" };

  // Paiement par portefeuille prépayé : on recrédite le solde
  if (String(intent).startsWith("wallet_")) {
    const montant = Number(mission.montant_total) || 0;
    if (montant <= 0 || !mission.client_id) return { ok: true, mode: "wallet_vide" };
    try {
      const pr = await fetch(`${supabaseUrl}/rest/v1/profiles?id=eq.${mission.client_id}&select=prepaid_balance`, { headers: serviceHeaders });
      const pd = await pr.json().catch(() => null);
      // Solde illisible : on n'écrit RIEN. Le lire comme 0 puis écrire « 0 + montant »
      // effacerait tout le reste du portefeuille.
      if (!pr.ok || !Array.isArray(pd) || !pd[0]) throw new Error(`solde illisible (${pr.status})`);
      const solde = Number(pd[0].prepaid_balance || 0);
      const ecrit = await ecrireVerifie(`${supabaseUrl}/rest/v1/profiles?id=eq.${mission.client_id}`,
        { prepaid_balance: Math.round((solde + montant) * 100) / 100 }, serviceHeaders, `remboursement/${motif}`);
      if (!ecrit) return { ok: false, mode: "wallet", detail: "recredit_non_enregistre" };
      console.log(`[remboursement/${motif}] portefeuille recrédité de ${montant} € — prestation ${mission.id}`);
      return { ok: true, mode: "wallet", detail: montant };
    } catch (e) {
      console.error(`[remboursement/${motif}] recrédit portefeuille échoué — prestation ${mission.id} :`, e.message);
      return { ok: false, mode: "wallet", detail: e.message };
    }
  }

  const cle = (process.env.STRIPE_SECRET_KEY || "").replace(/\s/g, "");
  if (!cle) {
    console.error(`[remboursement/${motif}] STRIPE_SECRET_KEY absente — remboursement NON effectué pour ${mission.id}`);
    return { ok: false, mode: "stripe", detail: "cle_absente" };
  }
  // Aucun `amount` n'est transmis : Stripe rend exactement ce qu'il a prélevé,
  // donc le prix moins la part réglée en cashback. Ce montant est déjà juste,
  // il n'y a rien à plafonner. Le cashback consommé, lui, doit revenir au
  // client : la prestation n'a pas eu lieu, l'avantage n'a pas été consommé.
  try {
    const r = await fetch("https://api.stripe.com/v1/refunds", {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${cle}`,
        "Content-Type": "application/x-www-form-urlencoded",
        // Clé unique par prestation, indépendante du motif : plusieurs chemins
        // peuvent viser la même prestation — expiration côté application et
        // expiration par le cron notamment. Une clé par motif aurait fait tenter
        // deux remboursements à Stripe, dont le second en erreur.
        "Idempotency-Key": `refund-nonhonoree-${mission.id}`,
      },
      body: new URLSearchParams({ payment_intent: intent, "metadata[alane_operation]": "remboursement-non-honoree", reason: "requested_by_customer" }).toString(),
    });
    const d = await r.json();
    if (d.id) {
      console.log(`[remboursement/${motif}] Stripe OK ${d.id} — prestation ${mission.id}`);
      await restituerCashback(mission, supabaseUrl, serviceHeaders, motif);
      return { ok: true, mode: "stripe", detail: d.id };
    }
    // Déjà remboursée (clé d'idempotence expirée après un premier remboursement
    // réussi) : c'est fait, pas un échec — voir cron-reset-monthly.
    if (d?.error?.code === "charge_already_refunded") {
      console.log(`[remboursement/${motif}] déjà remboursée chez Stripe — prestation ${mission.id}`);
      await restituerCashback(mission, supabaseUrl, serviceHeaders, motif);
      return { ok: true, mode: "stripe", detail: "deja_rembourse" };
    }
    console.error(`[remboursement/${motif}] Stripe a refusé — prestation ${mission.id} :`, JSON.stringify(d));
    return { ok: false, mode: "stripe", detail: d?.error?.message || "refus_stripe" };
  } catch (e) {
    console.error(`[remboursement/${motif}] appel Stripe impossible — prestation ${mission.id} :`, e.message);
    return { ok: false, mode: "stripe", detail: e.message };
  }
}

async function verifyUser(req, supabaseUrl, serviceRoleKey) {
  const auth = req.headers.authorization;
  if (!auth?.startsWith("Bearer ")) return null;
  const token = auth.slice(7);
  try {
    const r = await fetch(`${supabaseUrl}/auth/v1/user`, {
      headers: { "apikey": serviceRoleKey, "Authorization": `Bearer ${token}` },
    });
    if (!r.ok) return null;
    const user = await r.json();
    if (!user?.id) return null;
    // Vérifier que le profil est approuvé — bloque les comptes pending/rejected/suspended
    const profileRes = await fetch(
      `${supabaseUrl}/rest/v1/profiles?id=eq.${user.id}&select=status`,
      { headers: { "apikey": serviceRoleKey, "Authorization": `Bearer ${serviceRoleKey}` } }
    );
    if (!profileRes.ok) return null;
    const profiles = await profileRes.json().catch(() => []);
    const status = Array.isArray(profiles) && profiles[0]?.status;
    if (status !== "approved") return null;
    return user;
  } catch { return null; }
}

// Secteurs fermés aux clients, réglés depuis le backoffice (`disabled_sectors`).
// Renvoie toujours un tableau : en cas d'échec de lecture on ne ferme rien, mais
// on journalise — fermer par défaut bloquerait toute la plateforme sur une panne.
// Refus d'une réservation APRÈS encaissement.
//
// Cinq contrôles de `assign_after_payment` s'exécutent une fois le paiement
// passé : secteur fermé, prestataire indisponible ou non activé, tarif
// incohérent, adresse hors zone. Chacun renvoyait une erreur et s'arrêtait là.
// Le client était débité, la prestation restait sans prestataire, personne
// n'était prévenu, et rien ne rattrapait la situation — la prestation n'ayant
// pas d'échéance d'acceptation, aucun traitement automatique ne la reprenait.
//
// Constaté en production le 16/08/2026 sur le cas « secteur fermé ». La cause
// première est corrigée en amont (le secteur est désormais vérifié avant
// l'encaissement, dans /api/stripe-intent), mais les quatre autres refus
// existent toujours : il faut qu'aucun d'eux ne puisse garder l'argent.
//
// Le remboursement est INTÉGRAL, frais de service compris : le client n'a
// commis aucune faute, c'est la Plateforme qui refuse. C'est la règle déjà
// posée pour l'annulation par le prestataire (CGPS art. 8).
async function rembourserRefusApresPaiement(missionId, intentId, motif, supabaseUrl, headers) {
  if (!intentId) return { rembourse: false };

  const stripeKey = (process.env.STRIPE_SECRET_KEY || "").replace(/\s/g, "");
  if (!stripeKey) {
    console.error(`[refus] STRIPE_SECRET_KEY absente — prestation ${missionId} : `
      + `client débité sans remboursement possible (${motif}). À reprendre à la main.`);
    return { rembourse: false };
  }

  try {
    const rf = await fetch("https://api.stripe.com/v1/refunds", {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${stripeKey}`,
        "Content-Type": "application/x-www-form-urlencoded",
        // Un client qui réessaie relance le même refus : sans clé d'idempotence,
        // le second appel rembourserait un paiement déjà remboursé.
        "Idempotency-Key": `refus-${missionId}`,
      },
      body: new URLSearchParams({ payment_intent: intentId, "metadata[alane_operation]": "remboursement" }).toString(),
    });
    const data = await rf.json().catch(() => ({}));
    if (!data?.id) {
      console.error(`[refus] remboursement Stripe refusé pour ${missionId} (${motif}) :`
        + ` ${JSON.stringify(data).slice(0, 300)} — client débité, à reprendre à la main.`);
      return { rembourse: false };
    }
    console.log(`[refus] prestation ${missionId} remboursée (${motif}) — ${data.id}`);
  } catch (e) {
    console.error(`[refus] remboursement impossible pour ${missionId} (${motif}) :`, e.message,
      "— client débité, à reprendre à la main.");
    return { rembourse: false };
  }

  // La prestation est close : la laisser en `pending_acceptance` sans
  // prestataire ni échéance la rendrait invisible de tous les traitements, et
  // elle resterait éternellement « en attente » sur l'écran du client.
  try {
    // Seulement si aucun AUTRE paiement n'y est rattaché : un second paiement,
    // refusé pendant qu'un premier venait d'être rattaché (deux onglets),
    // annulait la réservation que le premier avait réglée — sans le rendre
    // (relecture du 14/10/2026).
    const up = await fetch(`${supabaseUrl}/rest/v1/missions?id=eq.${missionId}&status=in.(open,pending_acceptance)${filtrePaiementLibre(intentId)}`, {
      method: "PATCH", headers: { ...headers, "Prefer": "return=minimal" },
      body: JSON.stringify({ status: "cancelled", cancellation_reason: `Réservation refusée : ${motif}` }),
    });
    if (!up.ok) {
      const detail = await up.text().catch(() => "");
      console.error(`[refus] clôture non enregistrée pour ${missionId} (${up.status}) : ${detail.slice(0, 200)}`);
    }
  } catch (e) {
    console.error(`[refus] clôture impossible pour ${missionId} :`, e.message);
  }

  return { rembourse: true };
}

// Phrase ajoutée au message rendu au client, selon que le remboursement a pu
// être fait ou non. Ne jamais annoncer un remboursement qui n'a pas eu lieu.
function suffixeRemboursement({ rembourse }) {
  return rembourse
    ? " Vous n'avez pas été débité : le paiement a été intégralement remboursé (sous 5 à 10 jours ouvrés selon votre banque)."
    : " Votre paiement n'a pas pu être remboursé automatiquement — écrivez à direction@alane.fr, le montant vous sera restitué.";
}

// Condition d'écriture : la prestation n'a encore aucun paiement, ou c'est
// celui-ci (une seconde affectation du même paiement reste sans effet nouveau).
export function filtrePaiementLibre(intentId) {
  return `&or=(stripe_payment_intent.is.null,stripe_payment_intent.eq.${encodeURIComponent(intentId)})`;
}

// Après une écriture conditionnelle qui n'a touché aucune ligne : est-ce parce
// qu'un AUTRE paiement vient d'être rattaché ? Lecture impossible → non : on ne
// rembourse jamais sur une supposition.
async function autrePaiementRattache(missionId, intentId, supabaseUrl, headers) {
  try {
    const r = await fetch(`${supabaseUrl}/rest/v1/missions?id=eq.${missionId}&select=stripe_payment_intent`, { headers });
    const d = await r.json().catch(() => null);
    const pi = r.ok && Array.isArray(d) && d[0]?.stripe_payment_intent;
    return !!pi && pi !== intentId;
  } catch (e) {
    console.error(`[doublon] prestation ${missionId} illisible :`, e.message);
    return false;
  }
}

// Limite mensuelle de prestations d'un prestataire, offre de lancement comprise.
//
// L'inscription annonce aux 100 premiers prestataires « 8 prestations/mois
// gratuites ». Cette promesse n'était appliquée nulle part : le quota retombait
// systématiquement sur `plan_limits.free` (2), et un prestataire du lancement se
// voyait refuser sa 3ᵉ prestation avec un message parlant de « limite de son plan ».
// L'offre s'applique tant que le réglage `launch_phase` n'a pas été fermé, et
// aux 100 premiers prestataires dont l'accès aux prestations a été ouvert.
async function limitePlanMensuelle(plan, prestataireId, supabaseUrl, headers) {
  let limites = { free: 2, premium: 8, elite: 999 };
  try {
    const r = await fetch(`${supabaseUrl}/rest/v1/platform_settings?key=eq.plan_limits&select=value`, { headers });
    const d = await r.json();
    if (Array.isArray(d) && d[0]?.value) limites = { ...limites, ...d[0].value };
  } catch (e) {
    console.error("[quota] lecture de plan_limits impossible, valeurs par défaut :", e.message);
  }
  const limite = Number(limites[plan] ?? limites.free) || 0;
  if (plan !== "free" || !prestataireId) return limite;

  try {
    const sr = await fetch(`${supabaseUrl}/rest/v1/platform_settings?key=eq.launch_phase&select=value`, { headers });
    const sd = await sr.json();
    // Une ligne ABSENTE n'est pas une ligne à `false` : c'est une décision que
    // personne n'a jamais prise. Or l'inscription annonce l'offre de lancement à
    // tout le monde sans condition (`IS_LAUNCH` dans src/constants/plans.js).
    // Traiter l'absence comme un refus, c'est promettre 8 prestations à l'écran
    // et en refuser la 3ᵉ — constaté sur un inscrit du 21/08/2026.
    // L'absence suit donc l'annonce ; seul un `false` explicite, posé depuis le
    // back-office, ferme l'offre.
    const absente = !Array.isArray(sd) || !sd.length;
    const brut = absente ? null : sd[0].value;
    if (absente) {
      console.warn("[quota] platform_settings.launch_phase absente — offre de lancement appliquée par défaut, conformément à ce qu'annonce l'inscription.");
    } else if (brut !== true && brut !== "true") {
      return limite;
    }

    // L'offre est-elle DÉCLENCHÉE, et encore dans son mois ?
    //
    // Le classement des 100 premiers ne se refait PAS ici. Il a été fait une
    // fois, au déclenchement (`api/_offre.js`), et le résultat tient dans la
    // présence de `offre_lancement_at`. Le refaire à chaque lecture rendrait
    // l'offre instable : ouvrir l'accès à quelqu'un inscrit de longue date le
    // ferait entrer dans les 100 et en pousserait un autre dehors, qui perdrait
    // en cours de mois une offre déjà accordée et déjà utilisée.
    const pr = await fetch(
      `${supabaseUrl}/rest/v1/profiles?id=eq.${prestataireId}&select=offre_lancement_at&limit=1`,
      { headers }
    );
    if (!pr.ok) {
      // Colonne inconnue → migration non appliquée. Sans elle, personne ne
      // bénéficie de l'offre et personne ne sait pourquoi.
      const detail = await pr.text().catch(() => "");
      console.error(`[quota] offre de lancement illisible (${pr.status}) : ${detail.slice(0, 200)}`
        + " — vérifier que la migration 2026-09-15_offre_lancement_a_la_premiere_prestation.sql est appliquée.");
      return limite;
    }
    const lignes = await pr.json().catch(() => []);
    const profil = Array.isArray(lignes) ? lignes[0] : null;
    if (profil && offreActive(profil.offre_lancement_at)) {
      return Math.max(limite, Number(limites.premium) || 8);
    }
  } catch (e) {
    console.error("[quota] offre de lancement non évaluée :", e.message);
  }
  return limite;
}

// Candidats à l'affectation automatique d'une prestation exécutée chez un tiers.
//
// L'article 5.2 des CGPS interdit au client d'exiger une personne déterminée dès
// qu'un tiers est en jeu : c'est le critère même que la loi retient pour distinguer
// une prestation de services d'une fourniture de main-d'œuvre. La sélection revient
// donc à la plateforme, et elle ne s'opère que sur des critères objectifs — métier,
// secteur, rayon d'intervention, disponibilité, tarif, quota.
//
// L'ordre retenu est lui aussi objectif : le plus proche d'abord, puis celui qui a
// réalisé le moins de prestations ce mois-ci. Ni note, ni abonnement, ni ancienneté :
// un classement fondé sur le comportement donnerait prise au reproche d'un pouvoir de
// direction déguisé.
async function candidatsPourMission(mission, supabaseUrl, headers, exclure = []) {
  const JOURS_SEMAINE = ["Dimanche","Lundi","Mardi","Mercredi","Jeudi","Vendredi","Samedi"];
  const jourDemande = mission.date ? JOURS_SEMAINE[new Date(`${mission.date}T12:00:00`).getDay()] : null;
  const tarifMax = Number(mission.tarif_horaire) || 0;

  // Page par page : au-delà de mille prestataires, les suivants n'étaient
  // jamais candidats (PostgREST plafonne à 1 000 lignes, api/_lignes.js).
  let profils;
  try {
    profils = await lireTout(
      `${supabaseUrl}/rest/v1/profiles?role=eq.prestataire&status=eq.approved&missions_enabled=is.true&select=id,missions_completed_month,trial_exhausted,plan_abonnement`,
      headers);
  } catch (e) {
    console.error("[candidats] prestataires illisibles :", e.message);
    return [];
  }
  if (!profils.length) return [];

  const exclus = new Set(exclure.filter(Boolean));
  const eligibles = profils.filter(p => !exclus.has(p.id) && !p.trial_exhausted);
  if (!eligibles.length) return [];

  // user_metadata porte métier, secteur, tarif, disponibilités et rayon.
  let metas = {};
  try {
    for (const u of await lireComptesAuth(supabaseUrl, headers)) metas[u.id] = u.user_metadata || {};
  } catch (e) {
    console.error("[affectation] métadonnées prestataires illisibles :", e.message);
    return [];
  }

  const lieuMission = [mission.adresse, mission.ville].filter(Boolean).join(" ") || mission.ville;
  const coordMission = lieuMission ? await geocodeFR(lieuMission) : null;

  // Géocodage de toutes les villes candidates EN PARALLÈLE, et une seule fois par
  // ville distincte.
  //
  // Il se faisait auparavant dans la boucle, prestataire par prestataire : autant
  // d'allers-retours réseau que de candidats, exécutés l'un après l'autre. Avec
  // soixante prestataires dans soixante communes, et trois secondes de délai
  // maximum par appel, la recherche pouvait dépasser à elle seule le temps
  // d'exécution d'une fonction serverless — c'est-à-dire ne jamais répondre.
  //
  // Le cache de geocodeFR dédoublonne déjà les appels répétés ; ce qui manquait,
  // c'était de ne pas les attendre en file.
  const villesCandidates = [...new Set(
    eligibles.map(p => { const m = metas[p.id] || {}; return m.ville || m.code_postal; }).filter(Boolean)
  )];
  if (coordMission && villesCandidates.length) {
    await Promise.all(villesCandidates.map(v => geocodeFR(v)));
  }

  // Métier réglementé : le justificatif vérifié doit couvrir SON titre
  // (api/_habilitations.js). Une seule lecture pour toute la liste.
  const justifs = await justificatifsDe(eligibles.map(p => p.id), supabaseUrl, headers);

  const retenus = [];
  for (const p of eligibles) {
    const m = metas[p.id] || {};

    // Métier : principal ou secondaire.
    const metiers = [m.metier, ...(Array.isArray(m.metiers_list) ? m.metiers_list.map(x => x?.metier || x) : [])]
      .filter(Boolean).map(x => String(x).toLowerCase());
    if (mission.metier && metiers.length && !metiers.includes(String(mission.metier).toLowerCase())) continue;
    if (!habiliteDans(justifs, p.id, mission.metier)) continue;
    // Secteur : principal OU secondaire, comme le métier deux lignes plus
    // haut. Le contrôle ne lisait que `m.secteur`, donc le premier métier
    // déclaré : un prestataire qui passait le test du métier échouait sur
    // celui du secteur, pour le même métier.
    const secteursSiens = secteursDuProfil(m);
    if (mission.sector && secteursSiens.length && !secteursSiens.includes(String(mission.sector))) continue;

    // Tarif : le prestataire ne peut être affecté en dessous de ce qu'il demande.
    const tarifSien = Number(m.tarif_net) || 0;
    if (tarifMax > 0 && tarifSien > tarifMax + 0.01) continue;

    // Disponibilité déclarée ce jour-là.
    if (jourDemande && Array.isArray(m.dispon_jours) && m.dispon_jours.length && !m.dispon_jours.includes(jourDemande)) continue;

    // Rayon d'intervention.
    let distance = 0;
    if (coordMission && (m.ville || m.code_postal)) {
      const cp = await geocodeFR(m.ville || m.code_postal);
      if (cp) {
        distance = haversineKm(cp.lat, cp.lon, coordMission.lat, coordMission.lon);
        if (distance > (Number(m.zone_km) || 50)) continue;
      }
    }

    retenus.push({ id: p.id, distance, charge: Number(p.missions_completed_month) || 0 });
  }

  retenus.sort((a, b) => (a.distance - b.distance) || (a.charge - b.charge));
  return retenus.map(r => r.id);
}

// La prestation a-t-elle été affectée par la PLATEFORME (intervention chez un
// tiers, CGPS art. 5.2) — et non choisie par le client ?
//
// `tiers_declaration` ne suffit pas à le dire : un client professionnel qui
// réserve dans SES locaux y enregistre aussi une réponse,
// `{ lieu: "etablissement_propre" }`, conservée pour la détection des clients
// multi-sites. Le seul test de la colonne faisait donc passer sa réservation
// pour une affectation de la plateforme : le prestataire qu'il avait CHOISI
// refusait, et un autre lui était imposé au lieu du remboursement (constaté en
// recette le 25/09/2026, e2e/15).
export function affecteeParLaPlateforme(mission) {
  const d = mission?.tiers_declaration;
  return !!d && d.lieu !== "etablissement_propre";
}

// Ferme une demande diffusée : elle quitte la liste des demandes ouvertes, la
// candidature retenue (s'il y en a une) est acceptée, les autres refusées, et
// leurs auteurs prévenus. Appelée quand le client retire sa demande, et quand il
// a réservé et PAYÉ l'un des prestataires qui s'étaient proposés.
async function fermerDiffusion(diffusionId, clientId, prestataireRetenu, motif, supabaseUrl, headers) {
  const fr = await fetch(`${supabaseUrl}/rest/v1/missions?id=eq.${diffusionId}&client_id=eq.${clientId}&status=eq.open&prestataire_id=is.null`, {
    method: "PATCH", headers: { ...headers, "Prefer": "return=representation" },
    body: JSON.stringify({ status: "cancelled", cancellation_reason: `Demande diffusée ${motif}` }),
  });
  const rows = await fr.json().catch(() => null);
  if (!fr.ok || !Array.isArray(rows)) {
    console.error(`[diffusion] ${diffusionId} NON fermée (${fr.status}) ${JSON.stringify(rows || {}).slice(0, 200)}`);
    return { ok: false, code: 500, error: "La demande n'a pas pu être fermée. Réessayez." };
  }
  if (!rows.length) return { ok: false, code: 404, error: "Demande introuvable ou déjà fermée." };
  const m = rows[0];

  const cr = await fetch(`${supabaseUrl}/rest/v1/candidatures?mission_id=eq.${diffusionId}&status=eq.pending&select=id,prestataire_id`, { headers });
  const cands = await cr.json().catch(() => null);
  if (!cr.ok || !Array.isArray(cands)) {
    console.error(`[diffusion] candidatures de ${diffusionId} illisibles (${cr.status}) — prestataires NON prévenus.`);
    return { ok: true };
  }
  for (const c of cands) {
    const retenu = prestataireRetenu && c.prestataire_id === prestataireRetenu;
    const ur = await fetch(`${supabaseUrl}/rest/v1/candidatures?id=eq.${c.id}`, {
      method: "PATCH", headers: { ...headers, "Prefer": "return=minimal" },
      body: JSON.stringify({ status: retenu ? "accepted" : "rejected" }),
    });
    if (!ur.ok) console.error(`[diffusion] candidature ${c.id} NON mise à jour (${ur.status}).`);
    if (!retenu) {
      await notifier({
        user_id: c.prestataire_id, type: "mission",
        title: "Demande pourvue",
        body: prestataireRetenu
          ? `Le client a retenu un autre prestataire pour sa demande ${m.metier || ""} du ${m.date}. Merci de vous être proposé.`
          : `Le client a retiré sa demande ${m.metier || ""} du ${m.date}.`,
      }, supabaseUrl, headers).catch(e => console.error("[diffusion] notification prestataire échouée :", e.message));
    }
  }
  return { ok: true };
}

// Quota mensuel du prestataire — partagé par `respond_mission` et par la reprise
// directe d'une prestation payée (`candidater`). Deux copies de cette règle
// auraient fini par diverger, comme celles de l'action `accept`.
// Renvoie null si le prestataire peut prendre une prestation, sinon { error, limit_reached }.
// Les jours des prestations déjà ACCEPTÉES (hors `exclure`).
// Le quota s'apprécie PAR MOIS CIVIL (CGPS 6B.2) — relecture du 24/12/2026.
// Compter toutes les prestations acceptées dans le mois en cours faisait
// qu'une série de janvier, acceptée en décembre, bloquait décembre. Chaque
// jour compte dans SON mois ; les jours déjà faits (`missions_completed_month`)
// dans le mois en cours.
//
// Rend null si chaque mois touché par la prestation reste dans la limite,
// sinon { mois, reste, besoin } pour le premier mois qui déborde.
export function verdictQuotaParMois({ limite, faits, moisCourant, joursAAccepter, joursEngages }) {
  const parMois = (jours) => jours.reduce((acc, j) => {
    const m = String(j).slice(0, 7); acc[m] = (acc[m] || 0) + 1; return acc;
  }, {});
  const engages = parMois(joursEngages || []);
  const besoins = parMois(joursAAccepter || []);
  for (const mois of Object.keys(besoins).sort()) {
    const deja = (engages[mois] || 0) + (mois === moisCourant ? (Number(faits) || 0) : 0);
    const reste = limite - deja;
    if (besoins[mois] > reste) return { mois, reste: Math.max(0, reste), besoin: besoins[mois] };
  }
  return null;
}

/**
 * Un report fait-il gagner des jours à au moins un mois civil ? Fonction pure.
 * Le quota se compte par mois : déplacer une prestation à l'intérieur d'un
 * mois, ou en retirer des jours, ne consomme aucune place.
 */
export function reportAjouteDesJours(joursAvant, joursApres) {
  const parMois = (jours) => (jours || []).reduce((acc, j) => {
    const m = String(j).slice(0, 7); acc[m] = (acc[m] || 0) + 1; return acc;
  }, {});
  const avant = parMois(joursAvant), apres = parMois(joursApres);
  return Object.keys(apres).some(mois => apres[mois] > (avant[mois] || 0));
}

// Les jours des prestations déjà ACCEPTÉES (hors `exclure`), jour par jour.
async function joursEngages(prestataireId, SUPABASE_URL, headers, exclure = null) {
  const er = await fetch(`${SUPABASE_URL}/rest/v1/missions?prestataire_id=eq.${prestataireId}&status=eq.assigned`
    + (exclure ? `&id=neq.${exclure}` : "") + "&select=date,date_debut,date_fin&limit=1000", { headers });
  const engagees = await er.json().catch(() => null);
  if (!er.ok || !Array.isArray(engagees)) throw new Error(`prestations acceptées illisibles (${er.status})`);
  return engagees.flatMap(x => joursCouverts(x));
}

// Faits ce mois-ci + jours acceptés tombant ce mois-ci : ce que l'écran du
// prestataire affiche sous « Jours de prestation ce mois ».
async function joursDuQuotaUtilises(prestataireId, SUPABASE_URL, headers) {
  const r = await fetch(`${SUPABASE_URL}/rest/v1/profiles?id=eq.${prestataireId}&select=missions_completed_month`, { headers });
  const l = await r.json().catch(() => null);
  if (!r.ok || !Array.isArray(l)) throw new Error(`profil illisible (${r.status})`);
  const mois = dateDuJourFr().slice(0, 7);
  const engages = (await joursEngages(prestataireId, SUPABASE_URL, headers)).filter(j => String(j).slice(0, 7) === mois).length;
  return (Number(l[0]?.missions_completed_month) || 0) + engages;
}

// Les jours de la prestation à accepter. Sans identifiant, une journée
// aujourd'hui : la règle d'avant.
async function joursAAccepter(missionId, SUPABASE_URL, headers) {
  if (!missionId) return [dateDuJourFr()];
  const r = await fetch(`${SUPABASE_URL}/rest/v1/missions?id=eq.${missionId}&select=date,date_debut,date_fin`, { headers });
  const l = await r.json().catch(() => null);
  if (!r.ok || !Array.isArray(l) || !l[0]) throw new Error(`prestation à accepter illisible (${r.status})`);
  const jours = joursCouverts(l[0]);
  return jours.length ? jours : [dateDuJourFr()];
}

export async function quotaMensuelAtteint(prestataireId, SUPABASE_URL, headers, missionId = null, joursImposes = null) {
  try {
    const prRes = await fetch(`${SUPABASE_URL}/rest/v1/profiles?id=eq.${prestataireId}&select=missions_completed_month,trial_exhausted,plan_abonnement,subscription_end_date`, { headers });
    const prData = await prRes.json();
    const prProfile = Array.isArray(prData) && prData[0];
    // Le plan vient de `profiles`, jamais de user_metadata. À l'inscription,
    // le prestataire choisit son abonnement d'un simple appui — Premium ou Elite —
    // et cette valeur était écrite telle quelle dans user_metadata. Comme
    // `profiles.plan_abonnement` restait vide tant qu'aucun paiement n'avait eu
    // lieu, le repli sur user_metadata accordait le quota Elite (999 prestations)
    // à qui ne l'avait jamais payé. Seul le webhook Stripe renseigne `profiles`.
    let plan = prProfile?.plan_abonnement || "free";
    // Date de fin lue dans `profiles`, comme le plan — voir api/_abonnement.js.
    if (abonnementEchu(prProfile)) {
      plan = "free";
      await retrograderEnGratuit(prestataireId, SUPABASE_URL, headers, "quota");
    }
    const trialExhausted = prProfile?.trial_exhausted === true;
    const basePlanLimit = await limitePlanMensuelle(plan, prestataireId, SUPABASE_URL, headers);
    const limit = (trialExhausted && plan === "free") ? 0 : basePlanLimit;
    if (limit < 999) {
      // EN JOURS, comme le dit le contrat (CGPS 6B.2) et comme la clôture compte
      // (revue du 23/12/2026). La fonction de base `check_prestataire_slot`
      // comptait des PRESTATIONS, et y incluait celle qu'on accepte :
      //   • à un jour restant sur deux, une prestation d'un jour était refusée ;
      //   • à deux jours restants, une série de dix jours passait.
      // Les deux ont été constatés en recette. Engagé = jours des prestations
      // déjà ACCEPTÉES (une proposition en attente n'engage pas encore) ; à
      // accepter = jours de celle-ci. Lecture illisible : on refuse, comme
      // avant (« Erreur vérification »).
      const verdict = verdictQuotaParMois({
        limite: limit,
        faits: Number(prProfile?.missions_completed_month) || 0,
        moisCourant: dateDuJourFr().slice(0, 7),
        // `joursImposes` : les jours qu'occupera la prestation une fois reportée.
        joursAAccepter: Array.isArray(joursImposes) && joursImposes.length ? joursImposes : await joursAAccepter(missionId, SUPABASE_URL, headers),
        joursEngages: await joursEngages(prestataireId, SUPABASE_URL, headers, missionId),
      });
      if (verdict) {
        const pluriel = (n) => (n > 1 ? "s" : "");
        const [an, mo] = verdict.mois.split("-").map(Number);
        const nomMois = new Date(Date.UTC(an, mo - 1, 15)).toLocaleDateString("fr-FR", { month: "long", year: "numeric", timeZone: "UTC" });
        return {
          error: verdict.reste <= 0
            ? `Limite atteinte — vous avez atteint votre limite de ${limit} jour${pluriel(limit)} de prestation en ${nomMois} pour votre plan ${plan}.`
            : `Cette prestation compte ${verdict.besoin} jour${pluriel(verdict.besoin)} en ${nomMois} : il ne vous en reste que ${verdict.reste} sur votre limite de ${limit} par mois (plan ${plan}).`,
          limit_reached: true,
        };
      }
    }
    return null;
  } catch (e) {
    console.error(`[quota] vérification impossible pour ${prestataireId} :`, e.message);
    return { error: "Erreur vérification limite plan", limit_reached: false };
  }
}

/**
 * Un remboursement d'heures ajoutées a échoué : un ticket interne, que l'équipe
 * voit au back-office (relecture du 13/11/2026). Partagé par l'interruption et
 * le désistement — deux copies divergeaient déjà.
 *   - `evenement` distingue chaque échec (interruption d'un jour, désistement) :
 *     un second échec sur la même prestation n'est plus absorbé par le ticket
 *     du premier ; un nouvel essai du MÊME événement n'en crée pas un second ;
 *   - `centimesRendus` : ce qui est parti avant l'échec. Le ticket annonce ce
 *     qui reste dû, jamais le total — l'équipe aurait remboursé deux fois ;
 *   - le texte demande toujours de vérifier dans Stripe avant d'agir : un
 *     essai suivant a pu rendre ces heures entre-temps.
 * Rend true si un ticket existe pour cet échec (créé ou déjà ouvert).
 */
async function ticketHeuresAjoutees({ missionId, evenement, contexte, parPaiement = {}, centimesRendus = 0, userId, explication }, supabaseUrl, headers) {
  // Le détail PAR paiement : un total sur plusieurs paiements faisait
  // rembourser le mauvais (relecture du 13/11/2026, troisième passe).
  const duesEuros = Object.values(parPaiement).reduce((t, v) => t + (Number(v) || 0), 0);
  const detail = Object.entries(parPaiement).map(([pi, v]) => `${pi} : ${euros(Number(v) || 0)}`).join(" ; ");
  const sujet = `[Interne] Heures ajoutées à rembourser — prestation ${String(missionId).slice(0, 8)} — ${evenement}`;
  const resteEuros = Math.max(0, Math.round((Number(duesEuros) - Number(centimesRendus || 0) / 100) * 100) / 100);
  try {
    const dj = await fetch(`${supabaseUrl}/rest/v1/support_tickets?subject=eq.${encodeURIComponent(sujet)}&status=eq.open&select=id&limit=1`, { headers });
    const deja = dj.ok ? await dj.json().catch(() => null) : null;
    if (!Array.isArray(deja)) {
      console.error(`[${contexte}] tickets illisibles (${dj.status}) — ticket « heures ajoutées » NON créé pour ${missionId}.`);
      return false;
    }
    if (deja.length) return true;
    const t = await fetch(`${supabaseUrl}/rest/v1/support_tickets`, {
      method: "POST", headers: { ...headers, "Prefer": "return=minimal" },
      body: JSON.stringify({ subject: sujet, user_id: userId, status: "open",
        message: `${explication} Reste dû au client : ${euros(resteEuros)}`
          + (centimesRendus > 0 ? ` (${euros(centimesRendus / 100)} déjà rendus avant l'échec)` : "")
          + `. Dû à l'origine, par paiement : ${detail}. `
          + "Vérifier d'abord dans Stripe ce qui a déjà été rendu sur ces paiements — un nouvel essai a pu le faire entre-temps —, puis rembourser le reste ; vérifier aussi l'état de la prestation au back-office." }),
    });
    if (!t.ok) { console.error(`[${contexte}] ticket interne NON créé (${t.status}) pour ${missionId}.`); return false; }
    return true;
  } catch (e) {
    console.error(`[${contexte}] ticket interne non créé pour ${missionId} :`, e.message);
    return false;
  }
}

/**
 * Refusée (refus du prestataire, délai écoulé), mais le remboursement a échoué.
 * La prestation restait « refusée », l'argent du client gardé, et rien ne la
 * reprenait : la tâche planifiée ne relit que les prestations en attente
 * (relecture du 11/11/2026). Elle est remise en attente, SANS prestataire et
 * le délai déjà échu — personne ne peut plus l'accepter —, exactement comme la
 * tâche planifiée le fait pour ses propres échecs : son passage suivant la
 * rembourse (ou, pour une prestation affectée par la plateforme, cherche le
 * candidat suivant).
 */
async function remettreARembourser(missionId, supabaseUrl, headers, contexte) {
  try {
    const r = await fetch(`${supabaseUrl}/rest/v1/missions?id=eq.${missionId}&status=eq.refused`, {
      method: "PATCH", headers: { ...headers, "Prefer": "return=representation" },
      // SANS prestataire. Le garder (essai du 13/11/2026) ne servait à rien
      // après un refus — le refus l'a déjà effacé — et nuisait après un délai
      // écoulé : son application, qui relit ses demandes toutes les 30 s,
      // l'effaçait elle-même et annonçait au client « de nouveau disponible »,
      // à tort (relecture du 13/11/2026, après-midi).
      body: JSON.stringify({ status: "pending_acceptance", prestataire_id: null, acceptance_deadline: new Date(Date.now() - 60e3).toISOString() }),
    });
    const l = await r.json().catch(() => null);
    if (r.ok && Array.isArray(l) && l.length) {
      console.error(`[${contexte}] remboursement de ${missionId} impossible — remise en attente, la tâche planifiée la reprend à son prochain passage.`);
      return true;
    }
    console.error(`[${contexte}] ⚠️ ${missionId} REFUSÉE SANS REMBOURSEMENT et non remise en attente (${r.status}) : à rembourser à la main.`);
  } catch (e) {
    console.error(`[${contexte}] ⚠️ ${missionId} REFUSÉE SANS REMBOURSEMENT et non remise en attente : à rembourser à la main —`, e.message);
  }
  return false;
}

// Passe au candidat suivant après un refus ou une absence de réponse, pour les
// prestations affectées par la plateforme (CGPS art. 5.2).
//
// Sans cela, un refus renverrait la prestation en « refused » et déclencherait un
// remboursement : le client serait renvoyé à la case départ pour un choix qu'il n'a
// jamais fait. La cascade préserve sa commande et, à défaut de candidat, bascule en
// diffusion — c'est alors le prestataire qui se propose, ce qui rend son autonomie
// visible et horodatée.
//
// Renvoie ce qui a été fait, pour que l'appelant journalise et notifie en conséquence.
// Après une cascade en échec, la prestation doit être toujours « refusée »
// pour être remboursée. `echec` revient aussi quand l'écriture de la bascule a
// abouti mais que sa réponse s'est perdue : la prestation est alors déjà
// rediffusée, et la rembourser ferait travailler un prestataire pour rien
// (relecture du 06/10/2026). Lecture impossible : on ne rembourse pas, et on
// le dit.
async function toujoursRefusee(missionId, supabaseUrl, headers) {
  try {
    const r = await fetch(`${supabaseUrl}/rest/v1/missions?id=eq.${missionId}&select=status&limit=1`, { headers });
    const l = await r.json().catch(() => null);
    if (r.ok && Array.isArray(l) && l[0]) return l[0].status === "refused";
    console.error(`[cascade] statut de ${missionId} illisible (${r.status}) — remboursement NON fait, à vérifier.`);
  } catch (e) {
    console.error(`[cascade] statut de ${missionId} illisible — remboursement NON fait, à vérifier :`, e.message);
  }
  return false;
}

/**
 * Compte une prestation réalisée dans le quota mensuel du prestataire, et
 * marque l'essai épuisé quand un compte gratuit atteint sa limite.
 *
 * N'était appelé qu'à la validation par le client (`complete`). La validation
 * AUTOMATIQUE (cron, 24 h sans réponse du client) ne comptait rien : la
 * prestation quittait les « en cours » que le contrôle du quota additionne
 * au compteur, et la place se libérait — un compte gratuit dont les clients
 * ne valident pas eux-mêmes n'avait plus de limite (étude du 14/10/2026).
 */
export async function compterAuQuota(prestataireId, jours, supabaseUrl, headers, contexte, mission = null) {
  try {
    // Le quota se compte par mois civil (verdictQuotaParMois) : les jours d'un
    // mois déjà écoulé ne pèsent pas sur le mois en cours. Une série du 28/12
    // au 03/01 validée le 03/01 ajoutait ses sept jours à janvier (relecture du
    // 25/12/2026). Les jours comptés étant les premiers de la prestation, on
    // retire ceux des mois précédents.
    if (mission) {
      const moisCourant = dateDuJourFr().slice(0, 7);
      // Les journées non assurées sont déjà retirées de `jours` par l'appelant :
      // celles d'un mois écoulé ne sont pas retirées une seconde fois
      // (relecture du 26/12/2026).
      const absents = new Set(mission.id
        ? joursAbsents({ jours_absents: await lireJoursAbsents(mission.id, supabaseUrl, headers, contexte) }).map(e => e.jour)
        : []);
      const avant = joursCouverts(mission).filter(j => j.slice(0, 7) < moisCourant && !absents.has(j)).length;
      jours = Math.max(0, (Number(jours) || 0) - avant);
      if (!(jours > 0)) return;
    }
    // Récupérer le compteur actuel du prestataire et son plan. La lecture de
    // user_metadata a été retirée : elle ne servait qu'au repli sur le plan
    // qu'elle annonce, désormais sans valeur — un appel de moins à l'API Auth.
    // Jusqu'à trois essais : l'écriture est conditionnée au compteur lu. Deux
    // validations simultanées (le client et la validation automatique) lisaient
    // la même valeur, et la dernière écriture effaçait les jours de l'autre — le
    // compte gratuit dépassait sa limite (relecture du 30/12/2026).
    for (let essai = 1; essai <= 3; essai++) {
    const prMonthRes = await fetch(`${supabaseUrl}/rest/v1/profiles?id=eq.${prestataireId}&select=missions_completed_month,trial_exhausted,plan_abonnement`, { headers });
    const prMonthData = await prMonthRes.json().catch(() => null);
    if (!prMonthRes.ok || !Array.isArray(prMonthData)) {
      console.error(`[${contexte}] compteur de ${prestataireId} illisible (${prMonthRes.status}) — ${jours} jour(s) NON comptés au quota.`);
      return;
    }
    const prProfile = prMonthData[0];
    if (!prProfile || prProfile.trial_exhausted) return;
    {
      const newCount = (prProfile.missions_completed_month || 0) + jours;
      // Le plan vient de `profiles`, jamais de user_metadata. À l'inscription,
      // le prestataire choisit son abonnement d'un simple appui — Premium ou Elite —
      // et cette valeur était écrite telle quelle dans user_metadata. Comme
      // `profiles.plan_abonnement` restait vide tant qu'aucun paiement n'avait eu
      // lieu, le repli sur user_metadata accordait le quota Elite (999 prestations)
      // à qui ne l'avait jamais payé. Seul le webhook Stripe renseigne `profiles`.
      const plan = prProfile?.plan_abonnement || "free";

      // Limite du plan, offre de lancement comprise — la même que celle
      // appliquée à l'acceptation, sinon le compteur marque « épuisé » avant
      // la limite réellement opposée au prestataire.
      const planLimit = await limitePlanMensuelle(plan, prestataireId, supabaseUrl, headers);

      const patchBody = { missions_completed_month: newCount };
      let justExhausted = false;
      // Si le prestataire est en plan free et vient d'atteindre sa limite → marquer trial_exhausted
      if (plan === "free" && newCount >= planLimit) {
        patchBody.trial_exhausted = true;
        justExhausted = true;
        console.log(`[${contexte}] Prestataire ${prestataireId} a atteint sa limite free (${newCount}/${planLimit}) — trial_exhausted=true`);
      }
      const lu = prProfile.missions_completed_month;
      const filtre = lu === null || lu === undefined ? "missions_completed_month=is.null" : `missions_completed_month=eq.${lu}`;
      const up = await fetch(`${supabaseUrl}/rest/v1/profiles?id=eq.${prestataireId}&${filtre}&or=(trial_exhausted.is.null,trial_exhausted.eq.false)`, {
        method: "PATCH",
        headers: { ...headers, "Prefer": "return=representation" },
        body: JSON.stringify(patchBody),
      }).catch(e => { console.error(`[${contexte}] compteur de ${prestataireId} non écrit :`, e.message); return null; });
      const ecrites = up?.ok ? await up.json().catch(() => null) : null;
      if (!up || !up.ok || !Array.isArray(ecrites)) {
        console.error(`[${contexte}] compteur de ${prestataireId} refusé (${up?.status}) — ${jours} jour(s) NON comptés au quota.`);
        return;
      }
      if (ecrites.length === 0) {
        // Le compteur a changé entre la lecture et l'écriture : on relit.
        if (essai < 3) continue;
        console.error(`[${contexte}] compteur de ${prestataireId} modifié trois fois de suite — ${jours} jour(s) NON comptés au quota.`);
        return;
      }
      // Notifier le prestataire qu'il a épuisé son quota gratuit
      if (justExhausted) {
        await notifier({
            user_id: prestataireId,
            type: "system",
            title: "⛔ Quota mensuel épuisé",
            body: `Vous avez atteint votre limite de ${planLimit} jour${planLimit > 1 ? "s" : ""} de prestation gratuit${planLimit > 1 ? "s" : ""} ce mois-ci. Passez Premium pour continuer à accepter des prestations.`,
          }, supabaseUrl, headers).catch(e => console.error(`[${contexte}] avis de quota épuisé non envoyé :`, e?.message));
      }
      return;
    }
    }
  } catch (e) {
    console.error(`[${contexte}] prestataire quota non compté :`, e.message);
  }
}

/**
 * L'état EXACT dans lequel l'appelant a laissé la prestation avant la cascade.
 * Les écritures de la cascade y sont conditionnées : une liste de statuts ne
 * suffisait pas — « refusée » est aussi l'état final d'une prestation déjà
 * remboursée, qu'une cascade partie en parallèle réaffectait (relecture du
 * 17/11/2026).
 *   - "prise"   : tâche planifiée — en attente, échéance vidée par sa prise ;
 *   - "refusee" : refus (application ou e-mail) — refusée, sans prestataire ;
 *   - "expiree" : délai constaté par l'écran du client — en attente, échue.
 * Sans le prestataire lu : une réponse tardive l'efface (`prestataire_id`
 * vidé, prestation toujours en attente), et la garde échouait alors — la tâche
 * planifiée retombait sur le remboursement d'une commande qui avait encore des
 * candidats (relecture du 18/11/2026). L'échéance vide suffit à dire « prise par
 * la tâche » ; l'échéance passée, « encore à personne d'autre ».
 */
export function gardeCascade(mission, origine) {
  if (origine === "prise") return "status=eq.pending_acceptance&acceptance_deadline=is.null";
  if (origine === "refusee") return "status=eq.refused&prestataire_id=is.null";
  if (origine === "expiree") return `status=eq.pending_acceptance&acceptance_deadline=lt.${new Date().toISOString()}`;
  throw new Error(`cascade : origine inconnue (${origine})`);
}

export async function affecterCandidatSuivant(mission, supabaseUrl, headers, origine) {
  const garde = gardeCascade(mission, origine);
  // L'heure de début est passée : solliciter quelqu'un d'autre n'a plus de
  // sens. La borne n'existait que dans la tâche planifiée ; un refus dans
  // l'application ou par e-mail relançait la cascade avec une échéance neuve,
  // pour une prestation déjà commencée (relecture du 06/10/2026). On rend
  // « echec » sans rien écrire : chaque appelant sait alors rembourser.
  let horaire = mission;
  if (!(mission.date || mission.date_debut)) {
    try {
      const rh = await fetch(`${supabaseUrl}/rest/v1/missions?id=eq.${mission.id}&select=date,date_debut,heure_debut&limit=1`, { headers });
      const lh = await rh.json().catch(() => null);
      if (rh.ok && Array.isArray(lh) && lh[0]) horaire = { ...mission, ...lh[0] };
    } catch (e) {
      console.error(`[cascade] horaire de ${mission.id} illisible :`, e.message);
    }
  }
  const debut = debutPrestationMs(horaire.date || horaire.date_debut, horaire.heure_debut);
  if (Number.isFinite(debut) && debut <= Date.now()) {
    console.log(`[cascade] ${mission.id} : heure de début passée — pas de candidat suivant.`);
    return { mode: "echec", prestataire_id: null, raison: "heure_passee" };
  }

  const dejaVus = [];
  if (mission.prestataire_id) dejaVus.push(mission.prestataire_id);
  try {
    const rf = await fetch(
      `${supabaseUrl}/rest/v1/candidatures?mission_id=eq.${mission.id}&select=prestataire_id`,
      { headers }
    );
    const cs = await rf.json().catch(() => []);
    if (Array.isArray(cs)) for (const c of cs) if (c.prestataire_id) dejaVus.push(c.prestataire_id);
  } catch (e) {
    console.error("[cascade] candidatures illisibles :", e.message);
  }

  const suivants = await candidatsPourMission(mission, supabaseUrl, headers, dejaVus);
  if (!suivants.length) {
    // Résultat VÉRIFIÉ : il était ignoré, et la tâche planifiée — qui vide
    // l'échéance avant d'appeler cette fonction — laissait alors la prestation
    // en attente, sans échéance, au prestataire muet : plus aucune requête ne la
    // revoyait (relecture du 05/10/2026). Un échec rend la main à l'appelant.
    // Conditionnée à l'état d'une prestation EN COURS DE CASCADE (voir l'affectation
    // plus bas) : une annulation ou une acceptation survenue pendant les lectures
    // ci-dessus ne doit pas être écrasée (relecture du 16/11/2026).
    const bascule = await ecrireVerifie(`${supabaseUrl}/rest/v1/missions?id=eq.${mission.id}&${garde}`,
      { status: "open", prestataire_id: null, acceptance_deadline: null }, headers, "cascade/bascule en diffusion");
    if (!bascule) return { mode: "echec", prestataire_id: null };
    return { mode: "diffusion", prestataire_id: null };
  }

  // Même délai que l'affectation initiale — 20 min en urgence, 1 h le jour même,
  // 4 h sinon (delaiReponseMinutes). Il valait 4 h en dur : une prestation
  // urgente refusée laissait au suivant quatre heures pour répondre à un besoin
  // de l'heure. La prestation est relue pour disposer des champs du calcul,
  // que les appelants ne sélectionnent pas tous.
  let pourDelai = mission;
  try {
    const rd = await fetch(
      `${supabaseUrl}/rest/v1/missions?id=eq.${mission.id}&select=date,date_debut,date_fin,hours,tarif_horaire,montant_total&limit=1`,
      { headers }
    );
    const ld = await rd.json();
    if (rd.ok && Array.isArray(ld) && ld[0]) pourDelai = ld[0];
    else console.error(`[cascade] prestation ${mission.id} non relue (${rd.status}) — délai calculé sur les champs reçus.`);
  } catch (e) {
    console.error(`[cascade] prestation ${mission.id} non relue — délai calculé sur les champs reçus :`, e.message);
  }
  const frais = await lireFraisService(supabaseUrl, headers);
  const echeance = new Date(Date.now() + delaiReponseMinutes(pourDelai, frais) * 60000).toISOString();
  // Conditionnée : entre la prise par l'appelant et ici, plusieurs lectures. Le
  // client a pu annuler (prestation remboursée, « cancelled ») ou le prestataire
  // muet accepter au dernier moment (« assigned ») : l'écriture sans condition
  // réaffectait alors une prestation dont l'argent était déjà rendu, ou retirait
  // la sienne à celui qui venait d'accepter (relecture du 16/11/2026). Échec :
  // l'appelant ne rembourse pas — sa propre écriture conditionnelle échoue aussi.
  const pr = await fetch(`${supabaseUrl}/rest/v1/missions?id=eq.${mission.id}&${garde}`, {
    method: "PATCH", headers: { ...headers, "Prefer": "return=representation" },
    body: JSON.stringify({ status: "pending_acceptance", prestataire_id: suivants[0], acceptance_deadline: echeance }),
  });
  const rows = await pr.json().catch(() => []);
  if (!pr.ok || !Array.isArray(rows) || rows.length === 0) {
    console.error(`[cascade] affectation du suivant refusée pour ${mission.id} : ${pr.status}`);
    return { mode: "echec", prestataire_id: null };
  }
  await prevenirNouvelleDemande(mission.id, supabaseUrl, headers);
  return { mode: "affectation", prestataire_id: suivants[0] };
}

// ── Email one-click action (GET) ────────────────────────────────────────────
const APP_URL_DEFAULT = appUrl();

function emailActionHtml(title, message, color, icon) {
  return `<!DOCTYPE html><html lang="fr"><head><meta charset="UTF-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/><title>${title} — ALANE</title><style>*{box-sizing:border-box;margin:0;padding:0}body{background:#0A1628;color:#fff;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;min-height:100vh;display:flex;align-items:center;justify-content:center;padding:24px}.card{background:#162547;border-radius:20px;padding:40px 32px;max-width:420px;width:100%;text-align:center;border:1px solid rgba(255,255,255,0.08)}.icon{font-size:52px;margin-bottom:20px}h1{font-size:22px;font-weight:700;color:${color};margin-bottom:12px}p{color:rgba(255,255,255,0.7);font-size:15px;line-height:1.5;margin-bottom:24px}a{display:inline-block;background:${color};color:#fff;text-decoration:none;padding:13px 28px;border-radius:12px;font-weight:700;font-size:15px}</style></head><body><div class="card"><div class="icon">${icon}</div><h1>${title}</h1><p>${message}</p><a href="${APP_URL_DEFAULT}">Ouvrir l'application</a></div></body></html>`;
}

async function handleEmailAction(req, res) {
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  const { action, m: missionId, p: prestaId, exp, sig } = req.query || {};
  const SECRET = (process.env.BO_SESSION_SECRET || "").replace(/\s/g, "");

  const isUuidQ = (v) => typeof v === "string" && /^[0-9a-f-]{36}$/i.test(v);
  if (!action || !missionId || !prestaId) return res.status(400).send(emailActionHtml("Lien invalide", "Ce lien est incomplet ou corrompu.", "#F25E5E", "❌"));
  if (!["accept","refuse"].includes(action) || !isUuidQ(missionId) || !isUuidQ(prestaId)) return res.status(400).send(emailActionHtml("Lien invalide", "Paramètres incorrects.", "#F25E5E", "❌"));

  // Vérification HMAC — obligatoire. Sans BO_SESSION_SECRET configuré, les liens email sont désactivés.
  if (!SECRET) return res.status(503).send(emailActionHtml("Service non configuré", "BO_SESSION_SECRET n'est pas défini sur ce serveur. Configurez cette variable Vercel pour activer les liens email.", "#F5A623", "⚙️"));
  if (!exp || !sig) return res.status(401).send(emailActionHtml("Lien invalide", "Ce lien ne contient pas de signature de sécurité.", "#F25E5E", "🔒"));
  let sigOk = false;
  try {
    const { createHmac, timingSafeEqual } = await import("crypto");
    const payload2 = `${action}.${missionId}.${prestaId}.${exp}`;
    const expected = createHmac("sha256", SECRET).update(payload2).digest("base64url");
    const bufSig = Buffer.from(sig);
    const bufExp = Buffer.from(expected);
    sigOk = bufSig.length === bufExp.length && timingSafeEqual(bufSig, bufExp);
  } catch (e) { console.error("[email-action] sig verify error:", e.message); }
  if (!sigOk) return res.status(401).send(emailActionHtml("Lien invalide", "Ce lien est invalide ou a été modifié.", "#F25E5E", "🔒"));
  if (Math.floor(Date.now() / 1000) > parseInt(exp, 10)) return res.status(410).send(emailActionHtml("Lien expiré", "Ce lien n'est plus valide (validité 24h). Connectez-vous à l'application pour répondre.", "#F5A623", "⏱"));

  const SUPABASE_URL     = (process.env.VITE_SUPABASE_URL || "").replace(/\s/g, "");
  const SERVICE_ROLE_KEY = (process.env.SUPABASE_SERVICE_ROLE_KEY || "").replace(/\s/g, "");
  if (!SUPABASE_URL || !SERVICE_ROLE_KEY) { res.setHeader("Content-Type","text/html; charset=utf-8"); return res.status(500).send(emailActionHtml("Erreur serveur", "Configuration base de données manquante.", "#F25E5E", "⚠️")); }
  const hdrs = { "apikey": SERVICE_ROLE_KEY, "Authorization": `Bearer ${SERVICE_ROLE_KEY}`, "Content-Type": "application/json" };

  const mr = await fetch(`${SUPABASE_URL}/rest/v1/missions?id=eq.${missionId}&prestataire_id=eq.${prestaId}&status=eq.pending_acceptance&select=id,client_id,sector,metier,titre,acceptance_deadline,date,heure_debut,hours,stripe_payment_intent,montant_total,tarif_horaire,ville,adresse,tiers_declaration,prestataire_id`, { headers: hdrs });
  const mission = (await mr.json().catch(() => []))[0];
  if (!mission) return res.status(409).send(emailActionHtml("Déjà traité", "Cette prestation a déjà été acceptée, refusée ou annulée.", "#A29BFE", "ℹ️"));

  // Vérification serveur du délai d'acceptation
  if (mission.acceptance_deadline && mission.acceptance_deadline < new Date().toISOString()) {
    // Seulement si elle lui est TOUJOURS adressée : un lien valable 24 h peut
    // être cliqué après que la prestation est passée au candidat suivant — c'est
    // lui qui était effacé (relecture du 16/11/2026, comme respond_mission).
    // Résultat vérifié : un refus de PostgREST résout normalement (CLAUDE.md 1.2).
    try {
      const ef = await fetch(`${SUPABASE_URL}/rest/v1/missions?id=eq.${missionId}&prestataire_id=eq.${prestaId}&status=eq.pending_acceptance`, {
        method: "PATCH",
        headers: { ...hdrs, "Prefer": "return=minimal" },
        // Idem : l'expiration et son remboursement relèvent du cron.
        body: JSON.stringify({ prestataire_id: null }),
      });
      if (!ef.ok) console.error(`[email-action] délai dépassé : prestataire NON retiré de ${missionId} (${ef.status}) ${resumeErreur(await ef.json().catch(() => null))}`);
    } catch (e) {
      console.error(`[email-action] délai dépassé : prestataire NON retiré de ${missionId} :`, e.message);
    }
    return res.status(410).send(emailActionHtml("Délai dépassé", "Le délai de réponse est dépassé : la demande ne vous est plus adressée.", "#F5A623", "⏱"));
  }

  const missionLabel = mission.titre || mission.metier || "la prestation";

  // Même quota que dans l'application : sans lui, le lien de l'e-mail permettait
  // d'accepter au-delà de la limite du plan.
  if (action === "accept") {
    const quota = await quotaMensuelAtteint(prestaId, SUPABASE_URL, hdrs, missionId);
    if (quota) return res.status(403).send(emailActionHtml("Limite atteinte", esc(quota.error), "#F5A623", "⚠️"));
  }

  // Vérification conflit de créneau avant assignation
  if (action === "accept") {
    const conflict = await checkPrestaireConflict(prestaId, mission, SUPABASE_URL, hdrs, missionId);
    if (conflict) {
      return res.status(409).send(emailActionHtml(
        "Créneau indisponible",
        `Vous avez déjà une prestation (<strong>${esc(conflict.metier || "autre prestation")}</strong>) sur ce créneau. Contactez ALANE pour régulariser.`,
        "#F5A623", "⚠️"
      ));
    }
  }

  // Mêmes règles que dans l'application (respond_mission) :
  //  • l'écriture est conditionnée à « toujours en attente, toujours adressée à
  //    ce prestataire ». Elle était inconditionnelle, et le remboursement partait
  //    AVANT : un refus cliqué pendant que la même demande était acceptée dans
  //    l'application remboursait le client et annulait une prestation acceptée ;
  //  • le remboursement ne part qu'APRÈS cette écriture réussie ;
  //  • une prestation affectée par la plateforme (CGPS art. 5.2) passe au
  //    candidat suivant au lieu d'être annulée et remboursée — le client n'a
  //    choisi personne, sa commande tient toujours.
  // Accepter depuis l'e-mail vaut signature du contrat : la mention figure dans
  // l'e-mail, juste avant le bouton (_nouvelle_demande.js). L'horodatage est
  // celui du serveur, comme dans l'application (décision d'Alexandre du 01/10/2026).
  const patchBody = action === "accept"
    ? { status: "assigned", contrat_presta_signe_at: new Date().toISOString() }
    : { status: "refused", prestataire_id: null };
  const ecr = await fetch(`${SUPABASE_URL}/rest/v1/missions?id=eq.${missionId}&prestataire_id=eq.${prestaId}&status=eq.pending_acceptance`, {
    method: "PATCH", headers: { ...hdrs, "Prefer": "return=representation" }, body: JSON.stringify(patchBody),
  });
  const ecrites = await ecr.json().catch(() => null);
  if (!ecr.ok) {
    console.error(`[email-action] ${action} non enregistré pour ${missionId} (${ecr.status}) ${resumeErreur(ecrites)}`);
    return res.status(500).send(emailActionHtml("Erreur", "Votre réponse n'a pas pu être enregistrée. Répondez depuis l'application.", "#F25E5E", "⚠️"));
  }
  if (!Array.isArray(ecrites) || ecrites.length === 0) {
    return res.status(409).send(emailActionHtml("Déjà traité", "Cette prestation a déjà été acceptée, refusée ou annulée.", "#A29BFE", "ℹ️"));
  }
  let cascade = null;
  if (action !== "accept" && affecteeParLaPlateforme(mission)) {
    cascade = await affecterCandidatSuivant(mission, SUPABASE_URL, hdrs, "refusee");
    console.log(`[email-action] refus sur prestation affectée ${missionId} → ${cascade.mode}`);
    // Ni candidat suivant ni diffusion n'ont pu être écrits : la prestation est
    // déjà « refusée » (écriture ci-dessus). Elle restait ainsi, payée, sans
    // personne et sans remboursement (relecture du 05/10/2026). On rembourse,
    // comme un refus ordinaire.
    if (cascade.mode === "echec" && !(await toujoursRefusee(missionId, SUPABASE_URL, hdrs))) {
      console.error(`[refus-email] cascade en échec mais prestation ${missionId} plus « refusée » — pas de remboursement, à vérifier.`);
    } else if (cascade.mode === "echec") {
      const rechercheEncore = cascade.raison !== "heure_passee";
      cascade = null;
      const rembEchec = await rembourserPrestation(mission, SUPABASE_URL, hdrs, "refus-email");
      // Même règle que respond_mission : remise en attente, la prestation peut
      // repartir au candidat suivant — le client l'apprend ainsi (12/11/2026).
      // Remboursé : le client l'apprend — pas « choisissez un autre prestataire »,
      // il n'en avait choisi aucun (relecture du 14/11/2026).
      if (rembEchec.ok) cascade = { mode: "remboursement" };
      else if (await remettreARembourser(missionId, SUPABASE_URL, hdrs, "refus-email")) cascade = { mode: rechercheEncore ? "reprise" : "remboursement" };
    }
  } else if (action !== "accept") {
    const rembMail = await rembourserPrestation(mission, SUPABASE_URL, hdrs, "refus-email");
    if (!rembMail.ok) await remettreARembourser(missionId, SUPABASE_URL, hdrs, "refus-email");
  }

  // L'offre de lancement se déclenche à la première prestation acceptée, quel
  // que soit le chemin — courriel, application, demande directe. Appelée à
  // chaque acceptation : la fonction n'écrit que si la date est vide, et cela
  // évite d'avoir à y penser à chaque nouveau chemin d'affectation. Un oubli
  // priverait quelqu'un de son offre sans que personne ne s'en aperçoive.
  if (action === "accept" && prestaId) {
    await declencherOffreLancement(prestaId, SUPABASE_URL, hdrs);
  }

  if (mission.client_id) {
    const isAccepted = action === "accept";
    // Sur une prestation affectée par la plateforme, le client n'a désigné
    // personne : on lui dit ce qui se passe réellement, comme dans l'application.
    const titreRefus = cascade?.mode === "remboursement" ? "Prestataire non disponible"
      : cascade ? "Recherche d'un autre prestataire 🔄" : "Prestation refusée";
    const corpsRefus = cascade?.mode === "remboursement"
      ? "Le prestataire pressenti n'est pas disponible, et aucun autre professionnel n'a pu être sollicité à temps : votre paiement vous sera intégralement remboursé."
      : cascade?.mode === "reprise"
      ? "Le prestataire pressenti n'est pas disponible. Nous recherchons un autre professionnel pour votre prestation ; à défaut, votre paiement vous sera intégralement remboursé. Inutile de réserver à nouveau."
      : cascade
      ? "Le prestataire pressenti n'est pas disponible. Nous sollicitons un autre professionnel — votre réservation et votre paiement sont conservés."
      : `Le prestataire a décliné "${missionLabel}". Vous pouvez choisir un autre prestataire.`;
    await notifier({ user_id: mission.client_id, type: "mission", title: isAccepted ? "Prestation acceptée ! 🎉" : titreRefus, body: isAccepted ? `Votre prestataire a accepté la prestation "${missionLabel}" depuis son email.` : corpsRefus, ref_id: missionId }, SUPABASE_URL, hdrs).catch(e => console.error("[missions/accept] échec ignoré :", e?.message));
    sendPushToUser(mission.client_id, { title: isAccepted ? "Prestation acceptée ✅" : titreRefus, body: isAccepted ? `Votre prestataire a accepté "${missionLabel}".` : (cascade?.mode === "remboursement" ? "Votre paiement vous sera intégralement remboursé." : cascade ? "Votre réservation est conservée." : `Le prestataire a décliné "${missionLabel}".`), url: "/" }, SUPABASE_URL, hdrs).catch(e => console.error("[missions/accept] échec ignoré :", e?.message));
  }

  return res.status(200).send(emailActionHtml(
    action === "accept" ? "Prestation acceptée !" : "Prestation refusée",
    action === "accept" ? `Vous avez accepté la prestation <strong style="color:#fff">${esc(missionLabel)}</strong>. Le client a été notifié.` : `Vous avez décliné la prestation <strong style="color:#fff">${esc(missionLabel)}</strong>.`,
    action === "accept" ? "#10D98F" : "#A29BFE",
    action === "accept" ? "✅" : "👋"
  ));
}

// Applique une prolongation PAYÉE à sa prestation. Partagée par l'action
// `confirmer_heures_supp` (l'application, juste après le paiement) et par le
// rattrapage de cron-abandon : un client qui fermait l'application entre le
// paiement et la confirmation était débité sans que les heures soient ajoutées
// ni payées au prestataire (relecture du 23/10/2026). Mêmes contrôles des deux
// côtés : la prestation, le client, CETTE prolongation, le montant.
// Rend { code, corps } — le code HTTP et la réponse de l'action.
const reponseHS = (code, corps) => ({ code, corps });
// Rendu sur une panne passagère (502), APRÈS le paiement du client : l'écran
// l'affiche tel quel, puis ferme le paiement. « Réessayez » laissait croire que
// rien n'était payé, et renvoyait vers un second règlement (relecture du
// 29/10/2026). Le rattrapage de cron-abandon applique ce paiement dès que la
// panne est passée (api/_rattrapage_heures_supp.js).
export const MESSAGE_VERIFICATION_DIFFEREE = "Votre paiement est bien enregistré. La vérification est momentanément impossible : "
  + "la prolongation sera appliquée automatiquement dès que possible, sans nouveau paiement de votre part.";

export async function appliquerHeuresSupp({ missionId, paymentIntent, clientId, SUPABASE_URL, headers }) {

  const mr = await fetch(
    `${SUPABASE_URL}/rest/v1/missions?id=eq.${missionId}&client_id=eq.${clientId}`
    + `&select=id,status,hours,tarif_horaire,montant_total,date_debut,date_fin,`
    + `extra_hours_requested,extra_hours_status,extra_hours_tarif,extra_hours_payment_intent,`
    + `extra_hours_appliquees,stripe_payment_intent,date,heure_debut,actual_hours,`
    + `extra_hours_portee,extra_hours_jours,extra_hours_journee,montant_heures_ajoutees,heures_ajoutees_total,heures_ajoutees_dernier_jour,heures_ajoutees_detail`,
    { headers }
  );
  // Une base en panne n'est pas une prestation introuvable : le client qui vient
  // de payer lisait « Prestation introuvable », et le rattrapage ouvrait un
  // ticket pour un paiement valable au lieu d'attendre (relecture du 28/10/2026).
  if (!mr.ok) {
    console.error(`[heures_supp] prestation ${missionId} illisible (${mr.status}) — à réessayer.`);
    return reponseHS(502, { error: MESSAGE_VERIFICATION_DIFFEREE });
  }
  const mission = (await mr.json().catch(() => []))[0];
  if (!mission) return reponseHS(404, { error: "Prestation introuvable" });

  // Rejoué après coup : on répond que c'est fait, sans rien réappliquer.
  if (mission.extra_hours_payment_intent === paymentIntent && mission.extra_hours_status === "accepted") {
    return reponseHS(200, { ok: true, deja: true, hours: mission.hours });
  }
  if (mission.extra_hours_status !== "accepte_presta") {
    // Arrive APRÈS un paiement : typiquement un second paiement fait dans un
    // autre onglet, la prolongation ayant déjà été appliquée par le premier. Le
    // rattrapage le rembourse ou ouvre un ticket ; le client, débité, doit le
    // savoir — le message seul le laissait sans suite (relecture du 02/11/2026).
    return reponseHS(409, { error: "Aucune prolongation en attente de paiement sur cette prestation. "
      // La vérification est AUTOMATIQUE (api/_rattrapage_heures_supp.js, toutes
      // les 30 minutes) : elle rembourse un paiement abouti qui n'a servi à rien.
      // « Notre équipe en est avertie » promettait une alerte qui n'existe pas à
      // ce stade — et l'appel arrive aussi sans aucun paiement (relecture du 03/11/2026).
      + "Si un paiement vous a été débité pour rien, il est vérifié automatiquement dans l'heure et remboursé." });
  }

  const extraH = Number(mission.extra_hours_requested || 0);
  // Frais illisibles : on ne contrôle pas un paiement contre des valeurs par
  // défaut — panne passagère, le rattrapage réessaie (relecture du 29/10/2026).
  const { frais, etat: etatFrais } = await lireFraisServiceEtat(SUPABASE_URL, headers);
  if (etatFrais === "panne") return reponseHS(502, { error: MESSAGE_VERIFICATION_DIFFEREE });
  // Refus durable : 500, que le rattrapage transforme en ticket — jamais une
  // application sur des frais par défaut (relecture du 31/10/2026).
  if (!frais) return reponseHS(500, { error: "Votre paiement est bien enregistré mais la prolongation n'a pas pu être appliquée. "
    + "Écrivez à direction@alane.fr en indiquant la date : nous la reprenons à la main." });
  const devisC = prixHeuresSupp(extraH, mission.extra_hours_tarif, joursFactures(mission, nombreDeJours(mission)), frais);
  if (!(devisC.total > 0)) return reponseHS(400, { error: "Montant de la prolongation incalculable." });

  const stripeKey = (process.env.STRIPE_SECRET_KEY || "").replace(/\s/g, "");
  if (!stripeKey) {
    console.error(`[heures_supp] STRIPE_SECRET_KEY absente — confirmation impossible pour ${missionId}`);
    return reponseHS(500, { error: "Votre paiement est bien enregistré mais la prolongation n'a pas pu être appliquée. "
      + "Écrivez à direction@alane.fr en indiquant la date : nous la reprenons à la main." });
  }
  let pi = null;
  try {
    const pr = await fetch(`https://api.stripe.com/v1/payment_intents/${encodeURIComponent(paymentIntent)}`, {
      headers: { "Authorization": `Bearer ${stripeKey}` },
    });
    // Une panne de Stripe (429, 5xx) n'est pas un refus du paiement : traitée
    // comme « non confirmé » (400), elle faisait rembourser par le rattrapage
    // une prolongation valable (relecture du 27/10/2026).
    if (pr.status === 429 || pr.status >= 500) {
      console.error(`[heures_supp] Stripe indisponible (${pr.status}) pour ${missionId} — à réessayer.`);
      return reponseHS(502, { error: MESSAGE_VERIFICATION_DIFFEREE });
    }
    pi = await pr.json();
  } catch (e) {
    console.error(`[heures_supp] lecture Stripe impossible pour ${missionId} :`, e.message);
    return reponseHS(502, { error: MESSAGE_VERIFICATION_DIFFEREE });
  }
  if (!pi?.id || pi.status !== "succeeded") {
    return reponseHS(400, { error: "Le paiement n'est pas confirmé." });
  }
  // Le paiement doit porter SUR CETTE prestation et couvrir le montant dû.
  if (String(pi.metadata?.mission || "") !== String(missionId)) {
    console.error(`[heures_supp] paiement ${pi.id} rattaché à une autre prestation que ${missionId}`);
    return reponseHS(400, { error: "Ce paiement ne correspond pas à cette prestation." });
  }
  // …et être un paiement DE PROLONGATION, de CE client, pour CETTE
  // prolongation. Seule la prestation était contrôlée : le paiement de la
  // réservation elle-même — même `metadata[mission]` — réglait n'importe
  // quelle prolongation, et celui d'une prolongation précédente redevenait
  // utilisable dès qu'une seconde l'avait remplacé (relecture du 01/10/2026).
  // Le repère compte AUSSI les heures ajoutées par journée (06/10/2026) :
  // ce chemin-là ne touche pas `extra_hours_appliquees`, et un paiement
  // déjà appliqué aurait sinon réglé la demande suivante. Inchangé pour une
  // prestation d'un seul jour (heures_ajoutees_total y vaut 0).
  const dejaAppliquees = String(Math.round((Number(mission.extra_hours_appliquees || 0)
    + Number(mission.heures_ajoutees_total || 0)) * 100) / 100);
  const pourCetteProlongation = pi.metadata?.deja_appliquees !== undefined
    ? pi.metadata.deja_appliquees === dejaAppliquees
    // Paiement créé avant cette règle : admis seulement pour une première prolongation.
    : dejaAppliquees === "0";
  if (pi.metadata?.type !== "heures_supp" || String(pi.metadata?.client || "") !== String(clientId)
      || pi.id === mission.stripe_payment_intent || !pourCetteProlongation) {
    console.error(`[heures_supp] paiement ${pi.id} refusé pour ${missionId} : type ${pi.metadata?.type || "?"}, `
      + `client ${pi.metadata?.client || "?"}, déjà appliquées ${pi.metadata?.deja_appliquees ?? "?"} / ${dejaAppliquees}`);
    return reponseHS(400, { error: "Ce paiement ne correspond pas à cette prolongation." });
  }
  if (Number(pi.amount_received || 0) < devisC.centimes) {
    console.error(`[heures_supp] paiement ${pi.id} insuffisant : ${pi.amount_received} c reçus pour ${devisC.centimes} c dus`);
    return reponseHS(400, { error: "Le montant réglé ne couvre pas la prolongation." });
  }

  // Le paiement est vérifié, mais la prestation n'est plus en cours (close,
  // annulée, en litige) entre la création du paiement et sa confirmation.
  // Prolonger ce qui est terminé n'a pas de sens, et garder l'argent non
  // plus : le complément est rendu.
  if (mission.status !== "assigned") {
    const rb = await fetch("https://api.stripe.com/v1/refunds", {
      method: "POST",
      headers: { "Authorization": `Bearer ${stripeKey}`, "Content-Type": "application/x-www-form-urlencoded",
                 "Idempotency-Key": `refund-heures-supp-${pi.id}` },
      body: new URLSearchParams({ payment_intent: pi.id, "metadata[alane_operation]": "heures-supp", reason: "requested_by_customer" }).toString(),
    }).catch(e => { console.error(`[heures_supp] remboursement ${pi.id} impossible :`, e.message); return null; });
    const rbData = rb ? await rb.json().catch(() => ({})) : {};
    if (!rbData.id) {
      console.error(`[heures_supp] remboursement ${pi.id} à reprendre manuellement — prestation ${missionId} (${mission.status}) : ${JSON.stringify(rbData).slice(0, 200)}`);
      return reponseHS(500, { error: "Cette prestation n'est plus en cours. Votre paiement de prolongation n'a pas pu être remboursé automatiquement : écrivez à direction@alane.fr, nous le reprenons à la main." });
    }
    return reponseHS(409, { error: "Cette prestation n'est plus en cours : la prolongation n'est pas appliquée et votre paiement vous est remboursé." });
  }

  const nouvellesHeures = Math.min(24, Number(mission.hours || 0) + extraH);
  const nouveauTotal    = Math.round((Number(mission.montant_total || 0) + devisC.total) * 100) / 100;

  // Prestation de plusieurs jours, demande à portée figée (06/10/2026) : la
  // durée par jour (`hours`) ne bouge pas — elle vaut pour TOUTES les
  // journées. L'ajout est cumulé à part, en montant pour le prestataire et
  // en heures ; la clôture et la facture l'ajoutent. Les heures du dernier
  // jour reculent la fin de la prestation, donc l'échéance du versement.
  //
  // Chaque journée couverte est inscrite au détail, avec son tarif et le
  // paiement qui l'a réglée : une série arrêtée en cours de route rend au
  // client ce qui ne sera pas fait (`ajoutsNonFaits`, action
  // `cancel_in_progress`).
  const parJournee = Number(mission.extra_hours_jours) > 0;
  let detailAjoute = null;
  if (parJournee) {
    const enCours = porteeDemande(mission, "jour");
    const couvertes = journeesCouvertes(mission, mission.extra_hours_portee,
      Number(mission.extra_hours_jours),
      // Le jour retenu à la demande fait foi ; à défaut (demande antérieure
      // au 07/10/2026), la journée en cours.
      String(mission.extra_hours_journee || "").slice(0, 10) || (enCours.ok ? enCours.journee : dateDuJourFr()));
    detailAjoute = [
      ...detailAjouts(mission),
      ...couvertes.map(jour => ({ jour, heures: extraH, tarif: Number(mission.extra_hours_tarif), paiement: paymentIntent })),
    ];
  }
  const application = parJournee
    ? {
        ...cumulsAjouts(mission, detailAjoute),
        montant_heures_ajoutees: Math.round((Number(mission.montant_heures_ajoutees || 0) + devisC.partPrestataire) * 100) / 100,
        extra_hours_portee: null,
        extra_hours_jours: null,
        extra_hours_journee: null,
      }
    : {
        hours: nouvellesHeures,
        // Combien d'heures relèvent du tarif négocié. Sans cette valeur,
        // la clôture recalcule tout au tarif de base et le prestataire perd
        // l'écart qu'il avait annoncé.
        extra_hours_appliquees: Math.round((Number(mission.extra_hours_appliquees || 0) + extraH) * 100) / 100,
        // La durée retenue suit la durée réservée : un décalage refusé y
        // avait déjà retiré des heures, rendues au client. La remettre à
        // vide faisait payer au prestataire, à la clôture, ces heures
        // remboursées (relecture du 14/10/2026). Sans décalage, elle reste
        // vide et la clôture lit `hours`.
        actual_hours: mission.actual_hours !== null && mission.actual_hours !== undefined
          ? Math.max(0, Math.round((Number(mission.actual_hours) + (nouvellesHeures - Number(mission.hours || 0))) * 10000) / 10000)
          : null,
      };

  // Filtre sur l'état : deux confirmations simultanées n'appliquent pas la
  // prolongation deux fois. L'index unique sur `extra_hours_payment_intent`
  // ferme la même porte côté base.
  const up = await fetch(
    `${SUPABASE_URL}/rest/v1/missions?id=eq.${missionId}&extra_hours_status=eq.accepte_presta&status=eq.assigned`,
    { method: "PATCH", headers: { ...headers, "Prefer": "return=representation" },
      body: JSON.stringify({
        ...application,
        montant_total: nouveauTotal,
        extra_hours_status: "accepted",
        extra_hours_requested: null,
        extra_hours_payment_intent: paymentIntent,
      }) }
  );
  const lignesC = await up.json().catch(() => []);
  if (!up.ok || !Array.isArray(lignesC) || lignesC.length === 0) {
    // Le client a payé : le dire franchement plutôt que de le laisser
    // croire que son règlement s'est perdu.
    console.error(`[heures_supp] application impossible après paiement ${paymentIntent} `
      + `sur ${missionId} (${up.status}) : ${JSON.stringify(lignesC).slice(0, 200)}`);
    return reponseHS(500, {
      error: "Votre paiement est bien enregistré mais la prolongation n'a pas pu être appliquée. "
           + "Écrivez à direction@alane.fr en indiquant la date : nous la reprenons à la main.",
    });
  }

  const mPresta = lignesC[0]?.prestataire_id || null;
  if (mPresta) {
    await notifier({
        user_id: mPresta, type: "mission", title: "💶 Prolongation réglée",
        body: `Le client a réglé la prestation supplémentaire (${extraH} h). La prestation est prolongée, et le montant s'ajoute à votre versement.`, ref_id: missionId,
      }, SUPABASE_URL, headers).catch(e => console.error("[heures_supp] notification non envoyée :", e.message));
    sendPushToUser(mPresta, { title: "💶 Prolongation réglée", body: `${extraH} h supplémentaires confirmées.`, url: "/" }, SUPABASE_URL, headers).catch(e => console.error("[missions/confirmer_heures_supp] échec ignoré :", e?.message));
  }

  return reponseHS(200, { ok: true, hours: parJournee ? mission.hours : nouvellesHeures, montant_total: nouveauTotal });
}

// Trace l'ouverture d'un litige dans `bo_logs` (action `litige_ouvert`). Un
// échec est journalisé, jamais bloquant : le litige existe, seule la relance
// retombera sur la fin de la prestation.
async function ecrireJournalLitige(missionId) {
  const url = (process.env.VITE_SUPABASE_URL || "").replace(/\s/g, "");
  const cle = (process.env.SUPABASE_SERVICE_ROLE_KEY || "").replace(/\s/g, "");
  try {
    const r = await fetch(`${url}/rest/v1/bo_logs`, {
      method: "POST",
      headers: { "apikey": cle, "Authorization": `Bearer ${cle}`, "Content-Type": "application/json", "Prefer": "return=minimal" },
      body: JSON.stringify({ action: "litige_ouvert", target_id: missionId }),
    });
    if (!r.ok) console.error(`[dispute] ouverture de ${missionId} non journalisée (${r.status}).`);
  } catch (e) {
    console.error(`[dispute] ouverture de ${missionId} non journalisée :`, e.message);
  }
}

export default async function handler(req, res) {
  // GET → one-click email action (accept/refuse mission from email link)
  if (req.method === "GET") return handleEmailAction(req, res);
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });

  // Rate limiting — 120 req/min par IP
  const ip = (req.headers["x-forwarded-for"] || req.socket?.remoteAddress || "unknown").split(",").at(-1).trim();
  if (await checkRateLimit(ip)) return res.status(429).json({ error: "Trop de requêtes — réessayez dans une minute" });

  const { action, ...payload } = req.body || {};

  // Validation globale
  if (!action || typeof action !== "string" || action.length > 50) {
    return res.status(400).json({ error: "Action invalide" });
  }
  const isUuid = (v) => typeof v === "string" && /^[0-9a-f-]{36}$/i.test(v);

  // Validation des longueurs des champs texte libres (prévient abus + DoS email)
  const TEXT_MAX = { message: 2000, mission_label: 200, ville: 100, adresse: 300, description: 3000, sender_name: 100, message_preview: 500 };
  for (const [key, max] of Object.entries(TEXT_MAX)) {
    if (payload[key] != null && typeof payload[key] === "string" && payload[key].length > max) {
      return res.status(400).json({ error: `Champ '${key}' trop long (max ${max} caractères)` });
    }
  }

  const SUPABASE_URL     = (process.env.VITE_SUPABASE_URL || "").replace(/\s/g, "");
  const SERVICE_ROLE_KEY = (process.env.SUPABASE_SERVICE_ROLE_KEY || "").replace(/\s/g, "");

  if (!SUPABASE_URL || !SERVICE_ROLE_KEY) {
    return res.status(500).json({ error: "Configuration serveur manquante" });
  }

  const headers = {
    "apikey":        SERVICE_ROLE_KEY,
    "Authorization": `Bearer ${SERVICE_ROLE_KEY}`,
    "Content-Type":  "application/json",
  };

  try {
    if (action === "create_mission") {
      const caller = await verifyUser(req, SUPABASE_URL, SERVICE_ROLE_KEY);
      if (!caller) return res.status(401).json({ error: "Non authentifié" });
      const { sector, metier, date, heure_debut, hours, tarif_horaire, ville, adresse, description, titre } = payload;

      // Validation serveur
      if (!sector || !metier) return res.status(400).json({ error: "Secteur et métier requis" });
      if (!date) return res.status(400).json({ error: "Date requise" });
      const todayStr = new Date().toISOString().slice(0, 10);
      if (date < todayStr) return res.status(400).json({ error: "La date de la prestation ne peut pas être dans le passé" });
      const parsedHours = Number(hours);
      if (!parsedHours || parsedHours <= 0 || parsedHours > 24) return res.status(400).json({ error: "Durée invalide (entre 0.5 et 24h)" });
      const parsedTarif = Number(tarif_horaire);
      if (!parsedTarif || parsedTarif < 1) return res.status(400).json({ error: "Tarif invalide (minimum 1 €/h)" });
      if (!ville) return res.status(400).json({ error: "Ville requise" });

      // Vérifier que le caller est bien un client
      const profileRes = await fetch(`${SUPABASE_URL}/rest/v1/profiles?id=eq.${caller.id}&select=role,status`, { headers });
      const profile = (await profileRes.json().catch(() => []))[0];
      if (!profile || profile.role !== "client") return res.status(403).json({ error: "Réservé aux clients" });
      if (profile.status !== "approved") return res.status(403).json({ error: "Compte non approuvé" });

      const missionData = {
        client_id: caller.id,
        sector, metier, date, heure_debut: heure_debut || null,
        hours: parsedHours, tarif_horaire: parsedTarif,
        ville, adresse: adresse || null,
        description: description || null,
        titre: titre || null,
        status: "open",
      };
      const insertRes = await fetch(`${SUPABASE_URL}/rest/v1/missions`, {
        method: "POST",
        headers: { ...headers, "Prefer": "return=representation", "Accept": "application/json" },
        body: JSON.stringify(missionData),
      });
      if (!insertRes.ok) {
        const err = await insertRes.text().catch(() => "");
        console.error("[create_mission] insert error:", err);
        return res.status(500).json({ error: "Erreur création prestation" });
      }
      const created = await insertRes.json().catch(() => []);
      const mission = Array.isArray(created) ? created[0] : created;
      return res.status(201).json({ success: true, mission });
    }

    // ── Demandes diffusées : « Ne pas choisir le prestataire » ───────────────
    //
    // Le client décrit un besoin sans désigner personne ; les prestataires du
    // métier qui sont disponibles se proposent ; le client choisit parmi eux,
    // puis réserve et paie comme d'ordinaire. Le parcours ne pouvait pas aboutir
    // (recette du 25/09/2026) : aucun écran ne permettait à un prestataire de se
    // proposer, l'écriture de `candidatures` étant fermée au navigateur depuis le
    // 17/08 — à juste titre, une candidature menant à un paiement — et le client
    // ne pouvait même pas lire celles de sa demande. Tout passe désormais ici.
    //
    // list_open : les demandes ouvertes qui correspondent au prestataire. Elle
    // renvoyait TOUTES les demandes, adresse exacte et identifiant du client
    // compris, à n'importe quel compte connecté. On ne montre que la ville.
    if (action === "list_open") {
      const caller = await verifyUser(req, SUPABASE_URL, SERVICE_ROLE_KEY);
      if (!caller) return res.status(401).json({ error: "Non authentifié" });
      const pr = await fetch(`${SUPABASE_URL}/rest/v1/profiles?id=eq.${caller.id}&select=role,status,missions_enabled`, { headers });
      const prof = (await pr.json().catch(() => []))[0];
      if (!pr.ok || prof?.role !== "prestataire") return res.status(403).json({ error: "Réservé aux prestataires." });
      if (prof.status !== "approved" || !prof.missions_enabled) return res.status(200).json({ demandes: [], acces: false });

      const meta = caller.user_metadata || {};
      const secteurs = secteursDuProfil(meta);
      const metiers = [meta.metier, ...(Array.isArray(meta.metiers_list) ? meta.metiers_list.map(x => x?.metier || x) : [])]
        .filter(Boolean).map(x => String(x).toLowerCase());
      const r = await fetch(
        `${SUPABASE_URL}/rest/v1/missions?status=eq.open&prestataire_id=is.null&date=gte.${dateDuJourFr()}`
        + `&client_id=neq.${caller.id}&select=id,sector,metier,date,heure_debut,hours,ville,description,created_at,stripe_payment_intent,tarif_horaire`
        + "&order=date.asc&limit=100",
        { headers }
      );
      const lignes = await r.json().catch(() => null);
      if (!r.ok || !Array.isArray(lignes)) {
        console.error(`[list_open] demandes illisibles (${r.status})`);
        return res.status(502).json({ error: "Les demandes ouvertes n'ont pas pu être chargées." });
      }
      // Métier réglementé : seulement si son justificatif est vérifié pour ce titre.
      const justifsListe = await justificatifsDe([caller.id], SUPABASE_URL, headers);
      const pour = lignes.filter(m =>
        // Une prestation déjà payée qui commence dans moins de 30 minutes ne
        // peut plus être reprise (voir `candidater`) : la montrer inviterait à
        // un clic qui sera refusé.
        (!m.stripe_payment_intent || ((debutPrestationMs(m.date, m.heure_debut) ?? 0) - Date.now() >= 30 * 60000))
        && (!secteurs.length || !m.sector || secteurs.includes(String(m.sector)))
        && (!metiers.length || !m.metier || metiers.includes(String(m.metier).toLowerCase()))
        && habiliteDans(justifsListe, caller.id, m.metier));
      let miennes = {};
      if (pour.length) {
        const cr = await fetch(`${SUPABASE_URL}/rest/v1/candidatures?prestataire_id=eq.${caller.id}&mission_id=in.(${pour.map(m => m.id).join(",")})&select=mission_id,status`, { headers });
        const cand = await cr.json().catch(() => null);
        if (!cr.ok || !Array.isArray(cand)) {
          console.error(`[list_open] candidatures de ${caller.id} illisibles (${cr.status})`);
          return res.status(502).json({ error: "Les demandes ouvertes n'ont pas pu être chargées." });
        }
        miennes = Object.fromEntries(cand.map(c => [c.mission_id, c.status]));
      }
      // Une prestation PAYÉE peut se trouver ici : affectée par la plateforme, elle
      // bascule en diffusion quand plus aucun candidat ne répond (cascade,
      // affecter_tiers). Le client a déjà réservé et payé : celui qui se propose
      // la prend directement (voir `candidater`). L'identifiant Stripe ne sort pas.
      return res.status(200).json({ acces: true, demandes: pour.map(({ stripe_payment_intent, tarif_horaire, ...m }) => ({
        ...m,
        deja_payee: !!stripe_payment_intent,
        tarif_horaire: stripe_payment_intent ? tarif_horaire : undefined,
        ma_candidature: miennes[m.id] || null,
      })) });
    }

    // candidater : « Je suis disponible », par un prestataire, sur une demande ouverte.
    if (action === "candidater") {
      const caller = await verifyUser(req, SUPABASE_URL, SERVICE_ROLE_KEY);
      if (!caller) return res.status(401).json({ error: "Non authentifié" });
      const { mission_id } = payload;
      if (!mission_id || !isUuid(mission_id)) return res.status(400).json({ error: "mission_id invalide" });
      const message = payload.message ? String(payload.message).trim().slice(0, 300) || null : null;

      const pr = await fetch(`${SUPABASE_URL}/rest/v1/profiles?id=eq.${caller.id}&select=role,status,missions_enabled,prenom`, { headers });
      const prof = (await pr.json().catch(() => []))[0];
      if (!pr.ok || prof?.role !== "prestataire") return res.status(403).json({ error: "Réservé aux prestataires." });
      if (prof.status !== "approved" || !prof.missions_enabled) {
        return res.status(403).json({ error: "Votre accès aux prestations n'est pas encore ouvert." });
      }

      const mr = await fetch(`${SUPABASE_URL}/rest/v1/missions?id=eq.${mission_id}&select=id,client_id,status,prestataire_id,sector,metier,titre,date,heure_debut,hours,tarif_horaire,stripe_payment_intent&limit=1`, { headers });
      const m = (await mr.json().catch(() => []))[0];
      if (!mr.ok || !m) return res.status(404).json({ error: "Demande introuvable." });
      if (m.status !== "open" || m.prestataire_id || !m.date || String(m.date) < dateDuJourFr()) {
        return res.status(409).json({ error: "Cette demande n'est plus ouverte." });
      }
      if (m.client_id === caller.id) return res.status(403).json({ error: "Vous ne pouvez pas répondre à votre propre demande." });
      const meta = caller.user_metadata || {};
      const secteurs = secteursDuProfil(meta);
      const metiers = [meta.metier, ...(Array.isArray(meta.metiers_list) ? meta.metiers_list.map(x => x?.metier || x) : [])]
        .filter(Boolean).map(x => String(x).toLowerCase());
      if ((m.sector && secteurs.length && !secteurs.includes(String(m.sector)))
        || (m.metier && metiers.length && !metiers.includes(String(m.metier).toLowerCase()))) {
        return res.status(403).json({ error: "Cette demande ne correspond pas à votre métier." });
      }
      // Métier réglementé ajouté après l'activation : pas sans son titre vérifié.
      if (!(await habilitePour(caller.id, m.metier, SUPABASE_URL, headers))) {
        return res.status(403).json({ error: `« ${m.metier} » est un métier réglementé : déposez le justificatif demandé dans vos documents. Ce métier s'ouvrira dès sa vérification.` });
      }

      // ── Prestation déjà payée : reprise directe ──
      //
      // Une prestation affectée par la plateforme revient ici quand aucun
      // candidat n'a répondu. Le client a réservé et payé ; il n'a désigné
      // personne et n'a aucun écran pour choisir parmi des candidatures. Se
      // proposer ne faisait donc rien : la prestation restait sans prestataire
      // jusqu'à son annulation à l'heure prévue. Le premier prestataire éligible
      // qui se propose la prend — c'est lui qui choisit, ce que la diffusion
      // prévoit (CGPS art. 5.2), et le tarif est celui qui a été payé.
      if (m.stripe_payment_intent) {
        // Pas de reprise à moins de 30 minutes du début. La date seule ne
        // suffisait pas : une prestation de 08 h restait « à prendre » à 09 h.
        // Et la tâche planifiée, qui annule et rembourse une prestation sans
        // prestataire une fois son heure de début passée, pouvait la rembourser
        // au moment même où un prestataire la prenait. Avec cette marge, les
        // deux ne peuvent plus se croiser (relecture du 28/09/2026).
        const debut = debutPrestationMs(m.date, m.heure_debut);
        if (debut === null || debut - Date.now() < 30 * 60000) {
          return res.status(409).json({ error: "Cette prestation commence trop tôt pour être reprise." });
        }
        const tarifSien = Number(meta.tarif_net) || 0;
        const tarifPaye = Number(m.tarif_horaire) || 0;
        if (tarifPaye > 0 && tarifSien > tarifPaye + 0.01) {
          return res.status(409).json({ error: `Cette prestation a été réglée à ${euros(tarifPaye)}/h, en dessous de votre tarif.` });
        }
        const quota = await quotaMensuelAtteint(caller.id, SUPABASE_URL, headers, mission_id);
        if (quota) return res.status(403).json(quota);
        const conflit = await checkPrestaireConflict(caller.id, m, SUPABASE_URL, headers, mission_id);
        if (conflit) return res.status(409).json({ error: "Vous avez déjà une prestation sur ce créneau." });

        // La reprise attribue la prestation sur-le-champ : c'est l'acceptation,
        // donc la signature du contrat (décision d'Alexandre du 01/10/2026).
        // L'écran la fait signer avant d'envoyer `contrat_signe`.
        if (payload.contrat_signe !== true) {
          return res.status(400).json({ code: "contrat_a_signer", error: "Signez le contrat de prestation pour reprendre cette prestation." });
        }

        // Écriture conditionnelle : si deux prestataires se proposent en même
        // temps, un seul l'emporte.
        const ar = await fetch(`${SUPABASE_URL}/rest/v1/missions?id=eq.${mission_id}&status=eq.open&prestataire_id=is.null`, {
          method: "PATCH", headers: { ...headers, "Prefer": "return=representation" },
          body: JSON.stringify({ status: "assigned", prestataire_id: caller.id, acceptance_deadline: null,
            contrat_presta_signe_at: new Date().toISOString() }),
        });
        const pris = await ar.json().catch(() => null);
        if (!ar.ok || !Array.isArray(pris)) {
          console.error(`[candidater] reprise de ${mission_id} par ${caller.id} NON enregistrée : ${ar.status} ${JSON.stringify(pris || {}).slice(0, 200)}`);
          return res.status(500).json({ error: "La prestation n'a pas pu vous être attribuée. Réessayez." });
        }
        if (!pris.length) return res.status(409).json({ error: "Un autre prestataire vient de prendre cette prestation." });

        await declencherOffreLancement(caller.id, SUPABASE_URL, headers);
        // Trace de qui s'est proposé : c'est la preuve horodatée du choix du prestataire.
        // Upsert : une proposition antérieure (« Je suis disponible » avant la reprise
        // directe) occupe déjà la ligne (mission, prestataire). L'insertion était alors
        // refusée — 409, ignoré — et la proposition restait « en attente » sur une
        // prestation pourtant attribuée (relecture du 29/09/2026).
        const tr = await fetch(`${SUPABASE_URL}/rest/v1/candidatures?on_conflict=mission_id,prestataire_id`, {
          method: "POST", headers: { ...headers, "Prefer": "resolution=merge-duplicates,return=minimal" },
          // Le message n'est envoyé que s'il existe : sinon il effacerait celui de la
          // proposition antérieure.
          body: JSON.stringify({ mission_id, prestataire_id: caller.id, status: "accepted", ...(message ? { message } : {}) }),
        });
        if (!tr.ok) console.error(`[candidater] trace de la reprise de ${mission_id} non enregistrée (${tr.status}) :`,
          (await tr.text().catch(() => "")).slice(0, 200));
        await notifier({
          user_id: m.client_id, type: "mission", ref_id: mission_id,
          title: "Prestataire trouvé ✅",
          body: `${prof.prenom || "Un prestataire"} a pris en charge votre prestation ${m.titre || m.metier || ""} du ${m.date}.`,
        }, SUPABASE_URL, headers).catch(e => console.error("[candidater] notification client échouée :", e.message));
        return res.status(200).json({ success: true, attribuee: true });
      }

      const ir = await fetch(`${SUPABASE_URL}/rest/v1/candidatures`, {
        method: "POST",
        headers: { ...headers, "Prefer": "return=representation" },
        body: JSON.stringify({ mission_id, prestataire_id: caller.id, status: "pending", message }),
      });
      const ins = await ir.json().catch(() => null);
      if (ir.status === 409 || ins?.code === "23505") return res.status(409).json({ error: "Vous vous êtes déjà proposé sur cette demande." });
      if (!ir.ok || !Array.isArray(ins) || !ins.length) {
        console.error(`[candidater] ${caller.id} sur ${mission_id} NON enregistré : ${ir.status} ${JSON.stringify(ins || {}).slice(0, 200)}`);
        return res.status(500).json({ error: "Votre proposition n'a pas pu être enregistrée. Réessayez." });
      }
      await notifier({
        user_id: m.client_id, type: "mission", ref_id: mission_id,
        title: "🙋 Un prestataire est disponible",
        body: `${prof.prenom || "Un prestataire"} est disponible pour votre demande ${m.metier || ""} du ${m.date}. Ouvrez votre demande pour le choisir.`,
      }, SUPABASE_URL, headers).catch(e => console.error("[candidater] notification client échouée :", e.message));
      return res.status(200).json({ success: true, candidature_id: ins[0].id });
    }

    // annuler_diffusion : le client retire sa demande ; les prestataires qui
    // s'étaient proposés sont prévenus.
    if (action === "annuler_diffusion") {
      const caller = await verifyUser(req, SUPABASE_URL, SERVICE_ROLE_KEY);
      if (!caller) return res.status(401).json({ error: "Non authentifié" });
      const { mission_id } = payload;
      if (!mission_id || !isUuid(mission_id)) return res.status(400).json({ error: "mission_id invalide" });
      const fermee = await fermerDiffusion(mission_id, caller.id, null, "retirée par le client", SUPABASE_URL, headers);
      if (!fermee.ok) return res.status(fermee.code).json({ error: fermee.error });
      return res.status(200).json({ success: true });
    }

    // ── attestation_conformite ────────────────────────────────────────
    //
    // Ce que le client produit en cas de contrôle.
    //
    // L'article L8222-1 du Code du travail impose au donneur d'ordre, pour
    // tout contrat d'au moins 5 000 € HT, d'obtenir l'attestation de vigilance
    // de son cocontractant et de la renouveler tous les six mois. En dessous
    // du seuil il n'y est pas tenu — mais il reste exposé à la solidarité
    // financière de l'article L8222-2 s'il a fermé les yeux sur un travail
    // dissimulé.
    //
    // ALANE collecte et revérifie ces pièces de toute façon. Rien, jusqu'ici,
    // ne permettait au client de le PROUVER : il devait croire la plateforme
    // sur parole, ce qui ne vaut rien devant un inspecteur.
    //
    // L'attestation ne transmet AUCUNE pièce : seulement la date de
    // vérification, la date de fin de validité, et le constat de validité à la
    // date de la prestation. Le fichier reste dans le bucket privé — la pièce
    // d'identité d'un prestataire n'a pas à circuler chez ses clients.
    if (action === "attestation_conformite") {
      const caller = await verifyUser(req, SUPABASE_URL, SERVICE_ROLE_KEY);
      if (!caller) return res.status(401).json({ error: "Non authentifié" });
      const { mission_id } = req.body || {};
      if (!mission_id) return res.status(400).json({ error: "mission_id manquant" });

      const mr = await fetch(
        `${SUPABASE_URL}/rest/v1/missions?id=eq.${encodeURIComponent(mission_id)}`
        + `&select=id,client_id,prestataire_id,date,date_debut,metier,titre,ville,status`,
        { headers }
      );
      if (!mr.ok) {
        console.error(`[attestation] lecture de la prestation refusée (${mr.status})`);
        return res.status(502).json({ error: "Prestation illisible" });
      }
      const mission = (await mr.json().catch(() => []))[0];
      if (!mission) return res.status(404).json({ error: "Prestation introuvable" });
      // Seul le client de CETTE prestation. Le prestataire n'a pas à tirer une
      // attestation sur lui-même, et personne d'autre n'a à la voir.
      if (mission.client_id !== caller.id) return res.status(403).json({ error: "Accès refusé" });
      if (!mission.prestataire_id) return res.status(409).json({ error: "Aucun prestataire affecté" });

      const dr = await fetch(
        `${SUPABASE_URL}/rest/v1/documents?prestataire_id=eq.${encodeURIComponent(mission.prestataire_id)}`
        + `&select=type,verified,verified_at,expires_at`,
        { headers }
      );
      if (!dr.ok) {
        console.error(`[attestation] lecture des pièces refusée (${dr.status})`);
        return res.status(502).json({ error: "Pièces illisibles" });
      }
      const docs = await dr.json().catch(() => []);

      // Le nom du prestataire, sans rien d'autre : ni adresse, ni téléphone.
      // `created_at` sert au seul calcul du délai de régularisation.
      const pr = await fetch(
        `${SUPABASE_URL}/rest/v1/profiles?id=eq.${encodeURIComponent(mission.prestataire_id)}`
        + `&select=prenom,nom,created_at,siret`,
        { headers }
      );
      const profil = (await pr.json().catch(() => []))[0] || {};

      // La date qui fait foi est celle de la PRESTATION, pas celle du jour :
      // l'attestation dit ce qui était vrai quand le prestataire est venu.
      const dateRef = mission.date_debut || mission.date || null;
      const jour = dateRef ? String(dateRef).slice(0, 10) : dateDuJourFr();

      // La date d'immatriculation, qui fait courir le délai de dépôt de
      // l'attestation URSSAF. Inconnue (SIRENE muet), le calcul retombe sur la
      // date d'inscription — voir _documents.js.
      const immatLe = await dateImmatriculation(profil.siret);

      const PIECES = ["urssaf", "kbis", "rc_pro", "cni"];
      const lignes = PIECES.map(type => {
        const d = (Array.isArray(docs) ? docs : []).find(x => x.type === type);
        const verifieLe = d?.verified && d.verified_at ? String(d.verified_at).slice(0, 10) : null;
        const expireLe  = d?.expires_at ? String(d.expires_at).slice(0, 10) : null;
        // Valide au jour de la prestation : vérifiée avant, et pas encore
        // expirée à cette date-là.
        const valide = !!verifieLe && verifieLe <= jour && (!expireLe || expireLe >= jour);
        // Une pièce absente n'a pas toujours le même sens. L'attestation de
        // vigilance ne s'obtient qu'une fois le compte URSSAF ouvert, quatre à
        // six semaines après l'immatriculation : un prestataire encore dans ce
        // délai n'est pas en défaut, il est en cours d'obtention. Écrire
        // « manquante » dans les deux cas tromperait le client une fois sur
        // deux — dans un sens, puis dans l'autre.
        const reg = valide ? { concerne: false }
                           : etatRegularisation(type, profil.created_at, d, new Date(jour + "T12:00:00Z"), immatLe);
        return {
          type, verifie_le: verifieLe, expire_le: expireLe, valide,
          en_cours_obtention: !!(reg.concerne && !reg.depasse && !valide),
          echeance_depot: reg.concerne && !valide ? reg.echeance : null,
        };
      });

      return res.status(200).json({
        prestation: {
          id: mission.id,
          intitule: mission.titre || mission.metier || "Prestation",
          date: jour,
          ville: mission.ville || null,
        },
        prestataire: `${profil.prenom || ""} ${profil.nom || ""}`.trim() || "Prestataire",
        pieces: lignes,
        // « Conforme » veut dire : toutes les pièces valides. Un délai en
        // cours ne vaut pas conformité — il vaut explication.
        conforme: lignes.every(l => l.valide),
        en_regularisation: lignes.some(l => l.en_cours_obtention),
        etabli_le: dateDuJourFr(),
      });
    }

    if (action === "list_client") {
      const caller = await verifyUser(req, SUPABASE_URL, SERVICE_ROLE_KEY);
      if (!caller) return res.status(401).json({ error: "Non authentifié" });
      const client_id = caller.id;
      const r = await fetch(
        `${SUPABASE_URL}/rest/v1/missions?client_id=eq.${client_id}&order=created_at.desc`,
        { headers }
      );
      const missions = await r.json();
      if (!Array.isArray(missions) || missions.length === 0) return res.status(200).json([]);

      // Remettre en open les missions pending_acceptance dont la deadline est dépassée
      // (fallback si le prestataire ne se reconnecte jamais pour déclencher my_missions)
      const nowIsoLC = new Date().toISOString();
      const expiredPending = missions.filter(m =>
        m.status === "pending_acceptance" && m.acceptance_deadline && m.acceptance_deadline < nowIsoLC
      );
      if (expiredPending.length > 0) {
        await Promise.all(expiredPending.map(async m => {
          await fetch(`${SUPABASE_URL}/rest/v1/missions?id=eq.${m.id}`, {
            method: "PATCH",
            headers: { ...headers, "Prefer": "return=minimal" },
            // Statut volontairement inchangé : l'expiration d'une prestation payée
            // implique un remboursement, et cette écriture-là appartient au cron
            // (cron-reset-monthly), seul endroit où la logique d'argent est tenue.
            // La laisser ici renvoyait la prestation en « open » sans rembourser.
            body: JSON.stringify({ prestataire_id: null }),
          }).catch(e => console.error("[missions/list_client] échec ignoré :", e?.message));
          m.status = "open";
          m.prestataire_id = null;
        }));
      }

      // Fetch all candidatures for all missions in parallel
      const missionIds = missions.map(m => m.id);
      const allCandidaturesRes = await fetch(
        `${SUPABASE_URL}/rest/v1/candidatures?mission_id=in.(${missionIds.join(",")})&select=id,mission_id,prestataire_id,status,created_at,message`,
        { headers }
      );
      const allCandidatures = await allCandidaturesRes.json().catch(() => []);
      const rawAll = Array.isArray(allCandidatures) ? allCandidatures : [];

      // Collect ALL prestataire IDs: from candidatures + directly assigned on missions
      const directPrestaIds = missions.map(m => m.prestataire_id).filter(Boolean);
      const allPrestaIds = [...new Set([...rawAll.map(c => c.prestataire_id).filter(Boolean), ...directPrestaIds])];
      const profileMap = {};
      if (allPrestaIds.length > 0) {
        // La photo n'est plus lue ici : c'est celle qu'ALANE a validée, servie
        // plus bas (api/_photos.js) — jamais `avatar_url` (30/09/2026).
        const pr = await fetch(`${SUPABASE_URL}/rest/v1/profiles?id=in.(${allPrestaIds.join(",")})&select=id,prenom,nom`, { headers });
        const profiles = await pr.json().catch(() => []);
        if (Array.isArray(profiles)) profiles.forEach(p => { profileMap[p.id] = p; });

        // Fallback: fetch user_metadata for profiles with empty names
        const emptyIds = allPrestaIds.filter(id => !profileMap[id]?.prenom && !profileMap[id]?.nom);
        if (emptyIds.length > 0) {
          const metaMap = {};
          await Promise.all(emptyIds.map(async id => {
            try {
              const ur = await fetch(`${SUPABASE_URL}/auth/v1/admin/users/${id}`, { headers });
              const u = await ur.json();
              if (u?.user_metadata?.prenom || u?.user_metadata?.nom) {
                metaMap[id] = { prenom: u.user_metadata.prenom || "", nom: u.user_metadata.nom || "" };
              }
            } catch (e) { console.error("[missions] nom du prestataire illisible :", e.message); }
          }));
          Object.assign(profileMap, metaMap);
        }
      }

      // Group candidatures by mission and enrich with names
      const candByMission = {};
      for (const c of rawAll) {
        if (!candByMission[c.mission_id]) candByMission[c.mission_id] = [];
        candByMission[c.mission_id].push({
          ...c,
          prenom: profileMap[c.prestataire_id]?.prenom || "",
          nom:    profileMap[c.prestataire_id]?.nom    || "",
        });
      }

      // ── Plus d'auto-validation ici (retirée le 28/09/2026) ──
      //
      // Cette liste validait d'office, à son affichage, les prestations finies
      // depuis plus de 24 h — « au cas où le cron ne tournerait pas ». Elle le
      // faisait en retard sur tout ce qui a été corrigé ailleurs :
      //   • AUCUN versement programmé (payout_status restait vide). La prestation
      //     passant « completed », la tâche planifiée — qui ne valide que les
      //     « assigned » — ne la reprenait jamais : le prestataire n'était jamais
      //     payé, sans qu'aucun écran ne le montre ;
      //   • `montant_total` réécrit avec la seule part horaire : les frais de
      //     service encaissés disparaissaient de la prestation ;
      //   • cashback au barème recopié en dur, série hebdomadaire interrompue.
      // La validation automatique appartient à la tâche planifiée
      // (cron-reset-monthly, « reminders »), qui fait tout cela correctement.

      // Enrich missions: candidatures + prestataire name directly on mission (for direct assignments without candidatures)
      // ── LA PHOTO D'IDENTIFICATION EST CELLE QU'ALANE A VALIDÉE (11/09/2026)
      //
      // Deux photos coexistent, et rien ne les rapprochait :
      //
      //   • `profiles.avatar_url` — que le prestataire choisit et modifie quand
      //     il veut depuis l'édition de son profil, APRÈS validation de son
      //     dossier. Personne ne la contrôle. C'était pourtant la seule que le
      //     client voyait ;
      //   • le document `photo` de `DOCS_REQUIS` — « photo professionnelle de
      //     face, fond neutre », déposée dans le bucket privé `Documents` et
      //     validée une par une depuis le back-office.
      //
      // Montrer la première à quelqu'un qui va ouvrir sa porte, c'est lui
      // donner une assurance que rien ne fonde. On sert donc la seconde, par
      // URL signée d'une heure. Jusqu'au 30/09/2026, on se repliait sur la
      // première en la disant « non vérifiée » ; Alexandre a tranché : seule la
      // photo validée est montrée, sinon les initiales.
      //
      // Ce n'est PAS la pièce d'identité. Elle reste dans le bucket privé,
      // lisible du seul back-office : elle porte la date et le lieu de
      // naissance, la nationalité et un numéro de document, dont le client n'a
      // aucun besoin pour reconnaître un visage. On ne transmet que ce qui sert
      // (RGPD, art. 5.1.c).
      //
      // Seules les prestations EN COURS sont concernées : c'est là que la
      // question se pose, et cela borne le nombre d'URL signées à générer.
      const prestasActifs = [...new Set(
        missions
          .filter(m => m.prestataire_id && ["assigned", "pending_acceptance"].includes(m.status))
          .map(m => m.prestataire_id)
      )];
      // Lecture et signature en lots (api/_photos.js) ; un échec laisse les
      // prestataires concernés sans photo, jamais la liste en erreur.
      const photosValidees = await photosVerifiees(prestasActifs, SUPABASE_URL, headers);

      //
      // LA PHOTO SUIT LA PRESTATION, PAS LE CATALOGUE (11/09/2026)
      //
      // Elle ne venait jusqu'ici que de `/api/prestataires`, le catalogue
      // public — filtré sur `status=approved`, `missions_enabled=true`, les
      // secteurs ouverts, et masqué si le prestataire n'avait pas coché
      // « j'autorise l'affichage de ma photo ». Un client dont le prestataire
      // sortait de ce filtre entre la réservation et la prestation ne voyait
      // plus, le jour venu, que des initiales — sans que rien ne le lui dise.
      //
      // Le consentement d'affichage garde tout son sens pour le CATALOGUE, où
      // n'importe qui regarde. Il n'en a plus une fois la prestation attribuée :
      // la photo devient nécessaire à l'exécution du contrat et à la sécurité
      // de quelqu'un qui va ouvrir sa porte. Elle n'est transmise qu'au client
      // de CETTE prestation, et seulement tant qu'elle est en cours.
      const enriched = missions.map(m => ({
        ...m,
        candidatures: candByMission[m.id] || [],
        prestataire_prenom: m.prestataire_id ? (profileMap[m.prestataire_id]?.prenom || "") : "",
        prestataire_nom:    m.prestataire_id ? (profileMap[m.prestataire_id]?.nom    || "") : "",
        prestataire_photo:  m.prestataire_id
          ? (photosValidees.get(m.prestataire_id) || null)
          : null,
        // Toujours vraie quand une photo est servie (30/09/2026 : plus de repli
        // sur la photo de profil, que personne ne vérifie). Gardée pour l'écran.
        prestataire_photo_verifiee: m.prestataire_id ? photosValidees.has(m.prestataire_id) : false,
      }));
      return res.status(200).json(enriched);
    }

    if (action === "get_candidatures") {
      const caller = await verifyUser(req, SUPABASE_URL, SERVICE_ROLE_KEY);
      if (!caller) return res.status(401).json({ error: "Non authentifié" });
      const { mission_id } = payload;
      if (!mission_id || !isUuid(mission_id)) return res.status(400).json({ error: "mission_id requis" });
      // Vérifier que le caller est bien le client de cette mission
      const mRes = await fetch(`${SUPABASE_URL}/rest/v1/missions?id=eq.${mission_id}&select=client_id`, { headers });
      const mData = await mRes.json();
      const missionCheck = Array.isArray(mData) && mData[0];
      if (!missionCheck || missionCheck.client_id !== caller.id) return res.status(403).json({ error: "Non autorisé" });
      const r = await fetch(
        `${SUPABASE_URL}/rest/v1/candidatures?mission_id=eq.${mission_id}&order=created_at.asc`,
        { headers }
      );
      const candidatures = await r.json();
      if (!Array.isArray(candidatures)) return res.status(200).json([]);

      const prestaIds = [...new Set(candidatures.map(c => c.prestataire_id).filter(Boolean))];
      const nameMap = {};
      if (prestaIds.length > 0) {
        const pr = await fetch(`${SUPABASE_URL}/rest/v1/profiles?id=in.(${prestaIds.join(",")})&select=id,prenom,nom`, { headers });
        const profiles = await pr.json().catch(() => []);
        if (Array.isArray(profiles)) profiles.forEach(p => { nameMap[p.id] = { prenom: p.prenom || "", nom: p.nom || "" }; });
        // Fallback user_metadata for empty names
        const emptyIds = prestaIds.filter(id => !nameMap[id]?.prenom && !nameMap[id]?.nom);
        await Promise.all(emptyIds.map(async id => {
          try {
            const ur = await fetch(`${SUPABASE_URL}/auth/v1/admin/users/${id}`, { headers });
            const u = await ur.json();
            if (u?.user_metadata?.prenom || u?.user_metadata?.nom) {
              nameMap[id] = { prenom: u.user_metadata.prenom || "", nom: u.user_metadata.nom || "" };
            }
          } catch (e) { console.error("[missions] noms des participants illisibles :", e.message); }
        }));
      }
      // Notes moyennes par prestataire
      const ratingMap = {};
      if (prestaIds.length > 0) {
        try {
          const rRes = await fetch(`${SUPABASE_URL}/rest/v1/ratings?reviewee_provider_id=in.(${prestaIds.join(",")})&select=reviewee_provider_id,rating`, { headers });
          const rData = await rRes.json().catch(() => []);
          if (Array.isArray(rData)) {
            const grouped = {};
            rData.forEach(r => { if (!grouped[r.reviewee_provider_id]) grouped[r.reviewee_provider_id] = []; grouped[r.reviewee_provider_id].push(r.rating); });
            Object.keys(grouped).forEach(id => {
              const rats = grouped[id];
              ratingMap[id] = { avg: Math.round(rats.reduce((s, v) => s + v, 0) / rats.length * 10) / 10, count: rats.length };
            });
          }
        } catch (e) { console.error("[missions] notes moyennes illisibles :", e.message); }
      }

      // Le nom complet ne sort qu'au client du prestataire RETENU (candidature
      // acceptée) ; les autres sont en « Prénom I. », comme dans le catalogue
      // depuis le 28/09/2026 — le nom complet partait ici à tout client, pour
      // chaque prestataire qui s'était proposé (étude du 13/10/2026).
      const enriched = candidatures.map(c => ({
        ...c,
        prenom:  nameMap[c.prestataire_id]?.prenom || "",
        nom:     c.status === "accepted"
          ? (nameMap[c.prestataire_id]?.nom || "")
          : (nameMap[c.prestataire_id]?.nom ? `${nameMap[c.prestataire_id].nom.trim().charAt(0).toUpperCase()}.` : ""),
        rating:  ratingMap[c.prestataire_id]?.avg  || 0,
        reviews: ratingMap[c.prestataire_id]?.count || 0,
      }));
      return res.status(200).json(enriched);
    }

    if (action === "mes_candidatures") {
      const caller = await verifyUser(req, SUPABASE_URL, SERVICE_ROLE_KEY);
      if (!caller) return res.status(401).json({ error: "Non authentifié" });
      const prestataire_id = caller.id;
      const r = await fetch(
        `${SUPABASE_URL}/rest/v1/candidatures?prestataire_id=eq.${prestataire_id}&order=created_at.desc`,
        { headers }
      );
      const candidatures = await r.json();
      if (!Array.isArray(candidatures)) return res.status(200).json([]);

      // T-01: batch mission lookup — one query instead of N
      const missionIds = [...new Set(candidatures.map(c => c.mission_id).filter(Boolean).filter(isUuid))];
      const missionsMap = {};
      if (missionIds.length > 0) {
        const mr = await fetch(
          `${SUPABASE_URL}/rest/v1/missions?id=in.(${missionIds.join(",")})&select=id,sector,metier,date,hours,ville,status,tarif_horaire`,
          { headers }
        );
        const missions = await mr.json();
        if (Array.isArray(missions)) {
          for (const m of missions) missionsMap[m.id] = m;
        }
      }
      const enriched = candidatures.map(c => ({ ...c, mission: missionsMap[c.mission_id] || null }));
      return res.status(200).json(enriched);
    }

    if (action === "accept") {
      const caller = await verifyUser(req, SUPABASE_URL, SERVICE_ROLE_KEY);
      if (!caller) return res.status(401).json({ error: "Non authentifié" });
      const { candidature_id, mission_id, prestataire_id } = payload;
      if (!candidature_id || !mission_id) return res.status(400).json({ error: "candidature_id et mission_id requis" });
      if (!isUuid(candidature_id) || !isUuid(mission_id)) return res.status(400).json({ error: "IDs invalides" });

      // Vérifier que la candidature appartient bien à cette mission et récupérer le vrai prestataire_id
      const candCheckRes = await fetch(`${SUPABASE_URL}/rest/v1/candidatures?id=eq.${candidature_id}&mission_id=eq.${mission_id}&select=id,prestataire_id`, { headers });
      const candCheckData = await candCheckRes.json();
      if (!Array.isArray(candCheckData) || !candCheckData[0]) return res.status(403).json({ error: "Candidature invalide pour cette prestation" });
      // Utiliser le prestataire_id de la candidature, jamais celui du payload (évite l'assignation à un tiers)
      const verified_prestataire_id = candCheckData[0].prestataire_id;

      // Vérifier la limite mensuelle du prestataire avant l'assignation. Même
      // règle que l'acceptation par le prestataire — une copie d'ici comptait
      // des prestations et non des jours (23/12/2026).
      if (verified_prestataire_id && isUuid(verified_prestataire_id)) {
        const quota = await quotaMensuelAtteint(verified_prestataire_id, SUPABASE_URL, headers, mission_id);
        if (quota) {
          return res.status(403).json(quota.limit_reached
            ? { error: "Ce prestataire n'a plus assez de jours de prestation disponibles ce mois-ci pour cette demande : choisissez une autre proposition.", limit_reached: true }
            : quota);
        }
      }

      // Vérifier si la mission a déjà un paiement Stripe — inclure status pour éviter double PaymentIntent
      // B-07: on utilise mission.tarif_horaire (fixé à la création) et non tarif_net du prestataire
      const STRIPE_SECRET_KEY = (process.env.STRIPE_SECRET_KEY || "").replace(/\s/g, "");
      const mCheckRes = await fetch(`${SUPABASE_URL}/rest/v1/missions?id=eq.${mission_id}&select=stripe_payment_intent,hours,tarif_horaire,client_id,status,metier,titre,date,heure_debut,date_debut,date_fin`, { headers });
      const mCheckData = await mCheckRes.json().catch(() => null);
      // Prestation illisible ou introuvable : on S'ARRÊTE. Tout ce qui suit était
      // conditionné à `missionCheck &&` — le contrôle du propriétaire, le
      // paiement existant, la création du paiement — et une lecture en échec
      // menait droit à l'affectation : prestation attribuée sans paiement, et
      // sans vérifier que l'appelant en est le client (relecture du 06/10/2026).
      if (!mCheckRes.ok || !Array.isArray(mCheckData)) {
        console.error(`[accept] prestation ${mission_id} illisible (${mCheckRes.status}) — acceptation refusée.`);
        return res.status(503).json({ error: "La prestation n'a pas pu être lue — réessayez dans un instant." });
      }
      const missionCheck = mCheckData[0];
      if (!missionCheck) return res.status(404).json({ error: "Prestation introuvable" });
      if (missionCheck.client_id !== caller.id) return res.status(403).json({ error: "Non autorisé" });
      // Refus si déjà assignée : évite la création de double PaymentIntent en cas de requêtes concurrentes
      if (missionCheck && ["assigned","completed","closed","cancelled"].includes(missionCheck.status)) {
        return res.status(409).json({ error: "La prestation a déjà été assignée ou fermée" });
      }

      // Vérification conflit de créneau pour le prestataire avant de lancer le paiement
      if (verified_prestataire_id && missionCheck) {
        const conflict = await checkPrestaireConflict(verified_prestataire_id, missionCheck, SUPABASE_URL, headers, mission_id);
        if (conflict) {
          return res.status(409).json({ error: `Ce prestataire a déjà une prestation assignée sur ce créneau (${missionCheck.date} ${missionCheck.heure_debut || ""}). Choisissez un autre prestataire.` });
        }
      }

      // Si un PaymentIntent existe déjà, vérifier son statut avant d'en créer un nouveau
      if (missionCheck && missionCheck.stripe_payment_intent && STRIPE_SECRET_KEY) {
        try {
          const piCheckRes = await fetch(`https://api.stripe.com/v1/payment_intents/${missionCheck.stripe_payment_intent}`, {
            headers: { "Authorization": `Bearer ${STRIPE_SECRET_KEY}` },
          });
          // Si Stripe retourne une erreur HTTP, bloquer — ne jamais assigner sans paiement
          if (!piCheckRes.ok) {
            console.error("[accept] Stripe PI check HTTP error:", piCheckRes.status);
            return res.status(503).json({ error: "Impossible de vérifier le paiement — réessayez dans quelques secondes" });
          }
          const piData = await piCheckRes.json();
          if (piData.status === "succeeded") {
            return res.status(409).json({ error: "Paiement déjà confirmé — la prestation sera bientôt assignée automatiquement" });
          }
          if (piData.client_secret && ["requires_payment_method", "requires_confirmation", "requires_action"].includes(piData.status)) {
            // Réutiliser le PI existant — le client peut réessayer le paiement
            return res.status(200).json({ payment_required: true, client_secret: piData.client_secret, amount: piData.amount / 100 });
          }
          // PI annulé ou invalide — réinitialiser pour créer un nouveau
          await fetch(`${SUPABASE_URL}/rest/v1/missions?id=eq.${mission_id}`, {
            method: "PATCH", headers: { ...headers, "Prefer": "return=minimal" },
            body: JSON.stringify({ stripe_payment_intent: null }),
          }).catch(e => console.error("[missions/accept] échec ignoré :", e?.message));
          missionCheck.stripe_payment_intent = null;
        } catch (piErr) {
          // Erreur réseau → bloquer — ne pas assigner la mission sans vérifier le paiement
          console.error("[accept] PI status check failed:", piErr.message);
          return res.status(503).json({ error: "Impossible de vérifier le paiement — réessayez dans quelques secondes" });
        }
      }

      if (missionCheck && !missionCheck.stripe_payment_intent && STRIPE_SECRET_KEY) {
        // P-01: tarif_horaire = 0 → refuser la création du PaymentIntent
        const missionTarif = Number(missionCheck.tarif_horaire) || 0;
        if (missionTarif <= 0) return res.status(400).json({ error: "Tarif horaire non défini sur cette prestation — impossible de créer le paiement" });
        try {
          // Le montant ignorait le NOMBRE DE JOURS et les FRAIS DE SERVICE.
          //
          // Sur une prestation récurrente de cinq jours à 8 h et 15 €/h, il
          // encaissait 120 € au lieu de 600 € — puis, à la clôture, la part du
          // prestataire se calcule bien sur les cinq jours. ALANE versait donc
          // 600 € pour 120 € encaissés, et ne percevait aucun frais : la
          // différence entre le montant payé et la part horaire tombant à zéro,
          // `montantsDeCloture` conclut à des frais nuls. Perte : 480 €.
          //
          // Les deux calculs viennent désormais des mêmes fonctions que le
          // tunnel de réservation. Ce chemin en tenait une version à lui.
          const hours = missionCheck.hours || 1;
          const jours = nombreDeJours(missionCheck);
          const partHoraire = Math.round(missionTarif * hours * jours * 100) / 100;
          const fraisAccept = await lireFraisService(SUPABASE_URL, headers);
          const fraisMontant = calculerFrais(jours > 1 ? "range" : "single", partHoraire, jours, fraisAccept);
          const totalAccept = Math.round((partHoraire + fraisMontant) * 100) / 100;
          const amountCents = Math.max(50, Math.round(totalAccept * 100));
          const params = new URLSearchParams({
            amount: String(amountCents),
            currency: "eur",
            "metadata[mission]": mission_id,
            "metadata[candidature_id]": candidature_id,
            "metadata[prestataire_id]": verified_prestataire_id || "",
          });
          const ir = await fetch("https://api.stripe.com/v1/payment_intents", {
            method: "POST",
            headers: { "Authorization": `Bearer ${STRIPE_SECRET_KEY}`, "Content-Type": "application/x-www-form-urlencoded",
              // Un double clic sur la même candidature ne crée qu'UN paiement
              // (relecture du 04/10/2026) : chaque appel en créait un nouveau, tous
              // réglables. Le montant entre dans la clé : une prestation modifiée
              // entre-temps obtient un nouveau paiement au bon prix.
              "Idempotency-Key": `accept-${mission_id}-${candidature_id}-${amountCents}` },
            body: params.toString(),
          });
          const intent = await ir.json();
          if (intent.client_secret) {
            // `montant_total` porte ce que le client va régler. Sans cette
            // écriture, la clôture déduirait les frais de service d'un montant
            // périmé — c'est cette soustraction qui les fait tomber à zéro.
            const majTotal = await fetch(`${SUPABASE_URL}/rest/v1/missions?id=eq.${mission_id}`, {
              method: "PATCH", headers: { ...headers, "Prefer": "return=minimal" },
              body: JSON.stringify({ montant_total: totalAccept }),
            }).catch(e => { console.error("[accept] montant non enregistré :", e.message); return null; });
            if (!majTotal || !majTotal.ok) {
              console.error(`[accept] montant_total NON écrit sur ${mission_id} (${majTotal?.status}) — `
                + "les frais de service seront faux à la clôture.");
            }
            return res.status(200).json({ payment_required: true, client_secret: intent.client_secret, amount: amountCents / 100 });
          }
          // Pas de paiement créé : on S'ARRÊTE. Le code retombait sinon sur
          // l'affectation ci-dessous — prestation attribuée, rien encaissé. La
          // clé d'idempotence rend ce cas courant : un double clic envoie deux
          // fois la même clé, et Stripe répond au second « requête en cours »
          // (409) sans paiement (relecture du 05/10/2026).
          console.error(`[accept] paiement non créé pour ${mission_id} (${ir.status}) :`,
            JSON.stringify(intent?.error || intent).slice(0, 200));
          return res.status(ir.status === 409 ? 409 : 502).json({
            error: ir.status === 409
              ? "Votre acceptation est déjà en cours de traitement — patientez un instant."
              : "Impossible de créer le paiement Stripe — réessayez",
          });
        } catch (stripeErr) {
          console.error("[accept] Stripe PaymentIntent creation failed:", stripeErr.message);
          return res.status(500).json({ error: "Impossible de créer le paiement Stripe — réessayez" });
        }
      }

      // Assigner la mission — condition sur status pour éviter la double-assignation en mode urgence
      // (si deux requêtes accept arrivent simultanément, une seule réussira)
      const missionPatch = { status: "assigned" };
      if (verified_prestataire_id) missionPatch.prestataire_id = verified_prestataire_id;
      const assignRes = await fetch(`${SUPABASE_URL}/rest/v1/missions?id=eq.${mission_id}&status=not.in.(assigned,completed,closed,cancelled)`, {
        method: "PATCH",
        headers: { ...headers, "Prefer": "return=representation", "Content-Type": "application/json" },
        body: JSON.stringify(missionPatch),
      });
      const assignedRows = await assignRes.json().catch(() => []);
      if (Array.isArray(assignedRows) && assignedRows.length > 0) {
        const beneficiaire = verified_prestataire_id || assignedRows[0]?.prestataire_id;
        if (beneficiaire) await declencherOffreLancement(beneficiaire, SUPABASE_URL, headers);
      }
      if (!Array.isArray(assignedRows) || assignedRows.length === 0) {
        return res.status(409).json({ error: "Prestation déjà assignée à un autre prestataire" });
      }

      await fetch(`${SUPABASE_URL}/rest/v1/candidatures?id=eq.${candidature_id}`, {
        method: "PATCH",
        headers: { ...headers, "Prefer": "return=minimal" },
        body: JSON.stringify({ status: "accepted" }),
      });
      await fetch(`${SUPABASE_URL}/rest/v1/candidatures?mission_id=eq.${mission_id}&id=neq.${candidature_id}`, {
        method: "PATCH",
        headers: { ...headers, "Prefer": "return=minimal" },
        body: JSON.stringify({ status: "rejected" }),
      });

      // Notification au prestataire
      if (verified_prestataire_id) {
        await notifier({
            user_id: verified_prestataire_id,
            type: "mission",
            title: "Proposition acceptée ✅",
            body: "Votre proposition a été acceptée ! Préparez-vous pour la prestation.",
          }, SUPABASE_URL, headers);
        sendPushToUser(verified_prestataire_id, { title: "Proposition acceptée ✅", body: "Votre proposition a été acceptée ! Préparez-vous pour la prestation.", url: "/" }, SUPABASE_URL, headers).catch(e => console.error("[missions/accept] échec ignoré :", e?.message));
      }

      // Email de confirmation au client (awaité pour éviter la coupure Vercel avant envoi)
      const RESEND_API_KEY_AC = (process.env.RESEND_API_KEY || "").replace(/\s/g, "");
      const RESEND_FROM_AC    = process.env.RESEND_FROM || "ALANE <onboarding@resend.dev>";
      if (RESEND_API_KEY_AC && missionCheck?.client_id) {
        try {
          const clientAuthRes = await fetch(`${SUPABASE_URL}/auth/v1/admin/users/${missionCheck.client_id}`, { headers });
          const clientAuth = clientAuthRes.ok ? await clientAuthRes.json().catch(() => null) : null;
          const clientEmail = clientAuth?.email;
          if (clientEmail) {
            const clientPrenom = clientAuth?.user_metadata?.prenom || "";
            const mLabel = esc(missionCheck.titre || missionCheck.metier || "votre prestation");
            await fetch("https://api.resend.com/emails", {
              method: "POST",
              headers: { "Authorization": `Bearer ${RESEND_API_KEY_AC}`, "Content-Type": "application/json" },
              body: resendBody({
                from: RESEND_FROM_AC,
                to: clientEmail,
                subject: `✅ Un prestataire a été assigné à votre prestation — ALANE`,
                html: `<div style="font-family:sans-serif;max-width:520px;margin:0 auto;background:#050E20;color:#fff;padding:32px;border-radius:16px">
  <h2 style="color:#10D98F;margin:0 0 16px">Prestataire assigné ✅</h2>
  <p style="color:rgba(255,255,255,0.85);line-height:1.6;margin-bottom:12px">Bonjour${clientPrenom ? " " + esc(clientPrenom) : ""},</p>
  <p style="color:rgba(255,255,255,0.85);line-height:1.6">Un prestataire a été assigné à <strong style="color:#F0B429">${mLabel}</strong>. Vous serez notifié(e) lorsque la prestation sera terminée et validée.</p>
  <p style="color:rgba(255,255,255,0.5);font-size:13px;margin-top:20px">Suivez l'avancement depuis votre espace ALANE.</p>
  <p style="color:rgba(255,255,255,0.3);font-size:12px;margin-top:24px">© ALANE — Cet email est envoyé automatiquement, merci de ne pas y répondre.</p>
</div>`,
              }),
            }).catch(e => console.error("[accept] Resend failed:", e.message));
          }
        } catch (e) { console.error("[accept] email client failed:", e.message); }
      }

      return res.status(200).json({ success: true });
    }

    if (action === "complete") {
      const caller = await verifyUser(req, SUPABASE_URL, SERVICE_ROLE_KEY);
      if (!caller) return res.status(401).json({ error: "Non authentifié" });
      const { mission_id } = payload;
      const client_id = caller.id;
      if (!mission_id) return res.status(400).json({ error: "mission_id requis" });
      if (!isUuid(mission_id)) return res.status(400).json({ error: "mission_id invalide" });

      // Récupérer la mission pour avoir hours, tarif_horaire et prestataire_id
      const mr = await fetch(`${SUPABASE_URL}/rest/v1/missions?id=eq.${mission_id}&select=hours,tarif_horaire,status,prestataire_id,metier,sector,client_id,validation_prestataire,recurrence,date,date_debut,date_fin,ville,adresse,description,heure_debut,actual_hours,arrival_delay_minutes,delay_status,stripe_payment_intent,montant_total,started_at,extra_hours_tarif,extra_hours_appliquees,montant_heures_ajoutees,heures_ajoutees_dernier_jour,heures_perdues`, { headers });
      const missions = await mr.json();
      const mission = Array.isArray(missions) && missions[0];
      if (!mission) return res.status(404).json({ error: "Prestation introuvable" });
      if (mission.client_id !== client_id) return res.status(403).json({ error: "Non autorisé" });
      if (mission.status !== "assigned") return res.status(400).json({ error: "Prestation non assignée" });
      if (!mission.stripe_payment_intent) return res.status(400).json({ error: "Aucun paiement Stripe enregistré pour cette prestation — impossible de valider" });
      // Une prestation JAMAIS pointée, dont l'horaire est passé, peut être
      // validée par le client seul : c'est sa réponse « oui, elle a eu lieu »
      // à la question posée par la tâche planifiée (décision d'Alexandre du
      // 30/09/2026). Sans cela, il ne pouvait qu'attendre la validation
      // automatique. Une prestation démarrée, elle, attend toujours la
      // confirmation du prestataire : c'est lui qui clôt les heures.
      const finPrevueMs = finPrestationMs({ ...mission, started_at: null, actual_hours: null });
      const jamaisPointeeEtPassee = !mission.started_at && finPrevueMs !== null && Date.now() >= finPrevueMs;
      if (!mission.validation_prestataire && !jamaisPointeeEtPassee) return res.status(400).json({ error: "Le prestataire n'a pas encore confirmé la fin de prestation" });

      // Le calcul vit dans api/_cloture.js : il est partagé avec l'auto-validation
      // du cron, qui en tenait auparavant une version divergente.
      const { heuresEffectives, jours: missionDayCount, partPrestataire, totalClient, ajustementRetard } =
        montantsDeCloture(mission);

      if (ajustementRetard) {
        console.log(`[complete] décalage non accepté sur ${mission_id} : `
          + `${ajustementRetard.avant}h ramenées à ${ajustementRetard.apres}h`);
      }

      // Échéance du virement au prestataire : fermeture de la fenêtre de
      // contestation de 48 h ouverte au client par l'article 17.1 des CGPS.
      // Calculée ici parce que l'e-mail de validation l'annonce au prestataire
      // avant que le versement lui-même ne soit programmé, plus bas.
      const echeanceVersement = echeanceVersementMs(mission);

      if (partPrestataire <= 0) {
        console.error(`[complete] montant nul — prestation ${mission_id} heures=${heuresEffectives} tarif=${mission.tarif_horaire} jours=${missionDayCount}`);
        return res.status(400).json({ error: "Le montant de la prestation est nul ou invalide — contactez le support pour finaliser manuellement." });
      }

      // Le palier de cashback du CLIENT se lit dans `commandes_mois`, jamais dans
      // `missions_completed_month` : cette dernière est le quota du prestataire.
      // Un compte qui exerce les deux rôles voyait sinon son palier client
      // gonflé par ses propres prestations (migration du 27/08/2026).
      const pr = await fetch(`${SUPABASE_URL}/rest/v1/profiles?id=eq.${client_id}&select=cashback_balance,commandes_mois`, { headers }).catch(() => null);
      const profiles = pr?.ok ? await pr.json().catch(() => null) : null;
      const profile = Array.isArray(profiles) && profiles[0];
      // Fiche illisible : le palier serait celui d'un premier achat du mois, et le
      // solde de secours plus bas repartirait de zéro (relecture du 21/11/2026).
      // Rien n'est crédité, c'est journalisé.
      const ficheCashbackLue = Boolean(profile);
      // Journées réellement faites : les journées déclarées absentes ne comptent ni
      // au palier de cashback du client, ni au quota du prestataire (23/12/2026).
      const joursFaitsValides = joursAuQuota({ jours_absents: await lireJoursAbsents(mission_id, SUPABASE_URL, headers, "complete") }, missionDayCount);
      const missionsThisMonth = (profile?.commandes_mois || 0) + joursFaitsValides;

      // Calcul du taux selon palier — lu depuis platform_settings pour rester synchronisé avec le BO
      let CASHBACK_TIERS = [
        { min:0,  max:2,  rate:0.005  },
        { min:3,  max:5,  rate:0.0075 },
        { min:6,  max:9,  rate:0.01   },
        { min:10, max:999, rate:0.015 },
      ];
      try {
        const cbRes = await fetch(`${SUPABASE_URL}/rest/v1/platform_settings?key=eq.cashback_rates&select=value`, { headers });
        const cbData = await cbRes.json();
        if (Array.isArray(cbData) && Array.isArray(cbData[0]?.value)) CASHBACK_TIERS = cbData[0].value;
      } catch {
        // Catch volontairement vide (règle CLAUDE.md 1.2) : la grille par défaut
        // ci-dessus est identique à celle de src/constants/plans.js. Si la lecture
        // de platform_settings échoue, on crédite donc le taux nominal plutôt que
        // de faire échouer la clôture de mission — le prestataire serait bloqué.
      }
      const rate = tauxDuPalier(CASHBACK_TIERS, missionsThisMonth);
      const cashbackEarned = Math.round(partPrestataire * rate * 100) / 100;
      const newBalance = Math.round(((profile?.cashback_balance || 0) + cashbackEarned) * 100) / 100;

      // Marquer mission completed — condition sur status=assigned pour éviter le double-crédit en cas de requête concurrente
      const completePatchRes = await fetch(`${SUPABASE_URL}/rest/v1/missions?id=eq.${mission_id}&status=eq.assigned`, {
        method: "PATCH",
        headers: { ...headers, "Prefer": "return=representation", "Content-Type": "application/json" },
        // Heures plafonnées pour décalage : inscrites dans `actual_hours`, sans quoi
        // la facture du prestataire — qui lit cette colonne — portait les heures
        // prévues quand il était payé des heures faites. Le recalcul reste stable :
        // montantsDeCloture() retrouve le même plafond.
        // Le versement est programmé DANS la même écriture, comme le font la
        // validation automatique et la validation forcée. Écrit à part, juste
        // après, un échec le laissait de côté : prestation `completed` sans
        // `payout_status`, que le traitement des versements ne voit jamais —
        // le prestataire, déjà prévenu « paiement programmé », n'était pas payé
        // (relecture du 11/11/2026).
        body: JSON.stringify({
          status: "completed", montant_total: totalClient, validation_client: true,
          ...(ajustementRetard && !ajustementRetard.unJour ? { actual_hours: ajustementRetard.apres } : {}),
          ...(mission.prestataire_id ? {
            payout_status: "pending",
            payout_due_at: new Date(echeanceVersement).toISOString(),
            payout_amount: partPrestataire,
          } : {}),
        }),
      });
      const completedRows = await completePatchRes.json().catch(() => []);
      if (!Array.isArray(completedRows) || completedRows.length === 0) {
        return res.status(409).json({ error: "Prestation déjà validée" });
      }

      // Décalage jamais arbitré : la clôture vient de plafonner les heures. Le
      // client, qui les avait toutes payées, est remboursé de celles qui n'ont
      // pas été faites (api/_decalage.js). La validation est acquise (écriture
      // conditionnelle ci-dessus) : ce remboursement ne part qu'une fois.
      if (ajustementRetard) {
        await rembourserHeuresRetirees({
          mission: { ...mission, id: mission_id },
          euros: valeurHeuresRetirees(mission, ajustementRetard.avant, ajustementRetard.apres),
          supabaseUrl: SUPABASE_URL, headers, contexte: "complete/decalage",
        });
      }

      // Mise à jour atomique du cashback via RPC — p_missions = nombre de jours (multi-dates)
      if (!ficheCashbackLue) {
        console.error(`[complete] fiche du client ${client_id} illisible : cashback et ${missionDayCount} commande(s) NON enregistrés pour ${mission_id} — `
          + "palier inconnu : à recalculer et créditer à la main depuis la fiche du client.");
      }
      let rpcRes = !ficheCashbackLue ? { ok: false, status: "fiche illisible" } : await fetch(`${SUPABASE_URL}/rest/v1/rpc/increment_cashback`, {
        method: "POST",
        headers: { ...headers, "Prefer": "return=representation" },
        body: JSON.stringify({ p_user_id: client_id, p_delta: cashbackEarned, p_missions: joursFaitsValides }),
      }).catch(e => ({ ok: false, status: `réseau : ${e.message}` }));
      // Nouvel essai sur un 503 seulement (service indisponible : rien n'a été
      // exécuté). Un 504 ou une coupure arrive souvent APRÈS l'exécution : la
      // procédure n'étant pas idempotente, le second appel doublait le cashback
      // et le compte des commandes (relecture du 22/11/2026).
      if (ficheCashbackLue && !rpcRes.ok && rpcRes.status === 503) {
        await new Promise(r => setTimeout(r, 800));
        rpcRes = await fetch(`${SUPABASE_URL}/rest/v1/rpc/increment_cashback`, {
          method: "POST",
          headers: { ...headers, "Prefer": "return=representation" },
          body: JSON.stringify({ p_user_id: client_id, p_delta: cashbackEarned, p_missions: joursFaitsValides }),
        }).catch(e => ({ ok: false, status: `réseau : ${e.message}` }));
      }
      // Issue inconnue : le crédit a pu passer (504, coupure).
      const creditIncertain = !rpcRes.ok && (rpcRes.status === 504 || String(rpcRes.status).startsWith("réseau"));
      const rpcData = rpcRes.ok ? await rpcRes.json().catch(() => null) : null;
      let atomicBalance = newBalance;
      if (!rpcRes.ok && ficheCashbackLue) {
        console.error("[complete] increment_cashback RPC failed, fallback direct PATCH:", rpcRes.status, "mission_id:", mission_id);
        // Secours : valeur absolue, donc CONDITIONNÉE au solde et au compteur lus.
        // Sans condition, un crédit ou un débit survenu entre-temps était effacé
        // (relecture du 21/11/2026).
        const secours = await ecrireVerifie(`${SUPABASE_URL}/rest/v1/profiles?id=eq.${client_id}`
            + `&cashback_balance=eq.${Number(profile.cashback_balance || 0)}`
            + (profile.commandes_mois == null ? "&commandes_mois=is.null" : `&commandes_mois=eq.${Number(profile.commandes_mois)}`),
          { cashback_balance: newBalance, commandes_mois: missionsThisMonth }, headers, "complete/cashback de secours");
        // Sur une issue inconnue, un solde « changé entre-temps » est très
        // probablement le crédit lui-même : créditer à la main le doublerait.
        if (!secours) console.error(creditIncertain
          ? `[complete] cashback de ${cashbackEarned} € pour le client ${client_id} (${mission_id}) : crédit sans réponse sûre (${rpcRes.status}), secours non écrit — il a probablement abouti. Vérifier le solde du client avant tout crédit à la main.`
          : `[complete] cashback de ${cashbackEarned} € NON crédité au client ${client_id} (${mission_id}) — solde changé entre-temps ou écriture refusée : à créditer à la main.`);
        else rpcRes = { ok: true };
      } else if (rpcRes.ok) {
        atomicBalance = Array.isArray(rpcData) && rpcData[0]?.cashback_balance != null
          ? rpcData[0].cashback_balance
          : newBalance;
      }
      // Retenu sur la prestation : repris si elle est ensuite remboursée
      // (api/_reprise_cashback.js, revue du 24/12/2026).
      if (cashbackEarned > 0 && rpcRes.ok) await noterCashbackGagne(mission_id, cashbackEarned, SUPABASE_URL, headers, "complete");

      // Notification mission validée — toujours envoyée, même si RPC cashback a échoué
      await notifier({
          user_id: client_id,
          type: "mission",
          title: "Prestation validée ✅",
          body: cashbackEarned > 0 && rpcRes.ok
            ? `Votre prestation a été validée. Cashback : +${euros(cashbackEarned)} (solde : ${euros(atomicBalance)})`
            : "Votre prestation a été validée avec succès.",
        }, SUPABASE_URL, headers).catch(e => console.error("[missions/complete] échec ignoré :", e?.message));

      // Le prestataire est informé de l'ajustement de durée, avec les chiffres et
      // une voie de contestation. Sans cela, il découvrirait un montant réduit sans
      // explication : c'est le silence, plus que l'ajustement lui-même, qui donne au
      // mécanisme l'allure d'une sanction.
      if (ajustementRetard && mission.prestataire_id) {
        await notifier({
            user_id: mission.prestataire_id,
            type: "mission",
            title: "Durée facturée ajustée ⏱",
            body: `La prestation « ${mission.metier || mission.sector || ""} » a démarré avec `
              + `${ajustementRetard.retard} min de décalage, non arbitré par le client. `
              + `${dureeTexte(ajustementRetard.apres)} ont été facturées au lieu de ${dureeTexte(ajustementRetard.avant)}`
              + `${ajustementRetard.unJour ? " pour la journée concernée" : ""}, `
              + `soit le temps effectivement réalisé. Si ce décalage ne vous est pas imputable, `
              + `écrivez à direction@alane.fr : la prestation sera réexaminée.`,
          }, SUPABASE_URL, headers).catch(e => console.error("[missions/complete] échec ignoré :", e?.message));
      }

      // Notification cashback dédiée uniquement si RPC a réussi
      if (cashbackEarned > 0 && rpcRes.ok) {
        await notifier({
            user_id: client_id,
            type: "cashback",
            title: "Cashback crédité 💰",
            body: `+${euros(cashbackEarned)} crédités. Solde : ${euros(atomicBalance)}, utilisable au paiement d'une prochaine réservation.`,
          }, SUPABASE_URL, headers).catch(e => console.error("[missions/complete] échec ignoré :", e?.message));
      }

      // Série hebdomadaire : la semaine suivante est créée, PAYÉE seule, et
      // proposée au même prestataire (api/_recurrence.js). Elle naissait
      // « open », sans prestataire ni paiement, et personne ne pouvait la prendre.
      if (mission.recurrence) {
        const serie = await programmerOccurrenceSuivante(mission_id, SUPABASE_URL, headers)
          .catch(e => { console.error(`[complete] série de ${mission_id} :`, e.message); return { mode: "echec" }; });
        console.log(`[complete] série de ${mission_id} → ${serie.mode}${serie.mission_id ? ` (${serie.mission_id})` : ""}`);
      }

      // Notification + email au prestataire
      if (mission.prestataire_id) {
        await notifier({
            user_id: mission.prestataire_id,
            type: "mission",
            title: "Prestation validée ✅",
            body: `Votre prestation "${mission.metier || mission.sector || ""}" a été validée. Votre paiement de ${euros(partPrestataire)} est en cours de traitement.`,
          }, SUPABASE_URL, headers).catch(e => console.error("[missions/complete] échec ignoré :", e?.message));

        // La clôture était le SEUL moment important dépourvu de notification
        // push : l'e-mail partait, la cloche de l'application se remplissait,
        // et le téléphone restait muet. C'est pourtant l'annonce que le
        // prestataire attend le plus — celle qui lui dit qu'il va être payé.
        sendPushToUser(mission.prestataire_id, {
          title: "Prestation validée ✅",
          body: `Paiement de ${euros(partPrestataire)} programmé.`,
          url: "/",
        }, SUPABASE_URL, headers).catch(e => console.error("[missions/complete] échec ignoré :", e?.message));

        const RESEND_API_KEY = (process.env.RESEND_API_KEY || "").replace(/\s/g, "");
        const RESEND_FROM    = process.env.RESEND_FROM || "ALANE <onboarding@resend.dev>";
        if (RESEND_API_KEY) {
          try {
            const uRes = await fetch(`${SUPABASE_URL}/auth/v1/admin/users/${mission.prestataire_id}`, { headers });
            const uData = await uRes.json();
            const prestaEmail = uData.email;
            const prestaName  = uData.user_metadata?.prenom || "Prestataire";
            if (prestaEmail) {
              await fetch("https://api.resend.com/emails", {
                method: "POST",
                headers: { "Authorization": `Bearer ${RESEND_API_KEY}`, "Content-Type": "application/json" },
                body: resendBody({
                  from: RESEND_FROM,
                  to: prestaEmail,
                  subject: "Prestation validée — votre paiement est programmé 💰",
                  html: `<div style="font-family:sans-serif;max-width:480px;margin:auto;background:#0A1628;color:#fff;padding:32px;border-radius:16px">
                    <h2 style="color:#A29BFE;margin:0 0 12px">Prestation validée ✅</h2>
                    <p>Bonjour ${esc(prestaName)},</p>
                    <p>Le client a validé votre prestation <strong>${esc(mission.metier || mission.sector || "")}</strong>.</p>
                    <p>Votre paiement de <strong style="color:#A29BFE">${euros(partPrestataire)}</strong> est programmé le <strong>${new Date(echeanceVersement).toLocaleDateString("fr-FR", { timeZone: "Europe/Paris", day: "numeric", month: "long" })}</strong>, à la fermeture du délai de 48 h dont le client dispose pour signaler un problème. Il sera ensuite versé sur votre IBAN sous 2 à 7 jours ouvrés selon votre banque.</p>
                    <!-- Information fiscale et sociale délivrée À CHAQUE TRANSACTION,
                         comme l'impose l'article 242 bis, I du CGI. Une clause acceptée
                         une fois à l'inscription ne remplit pas cette obligation : le
                         texte veut une information au moment où la somme est perçue. -->
                    <div style="margin-top:20px;padding:14px;border-radius:10px;background:rgba(255,255,255,0.06)">
                      <div style="font-weight:700;font-size:13px;margin-bottom:6px">${esc(INFORMATION_FISCALE.titre)}</div>
                      <div style="font-size:12px;line-height:1.7;color:rgba(255,255,255,0.75)">${esc(INFORMATION_FISCALE.texte).replace(/\n/g, "<br/>")}</div>
                      <div style="font-size:12px;margin-top:8px">${INFORMATION_FISCALE.liens.map(l => `<a href="${l.url}" style="color:#7C6FE0;text-decoration:none;">${esc(l.libelle)}</a>`).join(" · ")}</div>
                    </div>
                    <p style="margin-top:24px;color:rgba(255,255,255,0.5);font-size:12px">L'équipe ALANE · <a href="https://www.alane.fr" style="color:#7C6FE0;text-decoration:none;">www.alane.fr</a></p>
                  </div>`,
                }),
              }).catch(e => console.error("[missions/complete] échec ignoré :", e?.message));
            }
          } catch (e) { console.error("[missions] email de fin de prestation non envoyé :", e.message); }
        }
      }

      // ── Versement différé à la fermeture de la fenêtre de contestation ──
      //
      // Le virement partait ici même, à l'instant de la validation. Or l'article
      // 17.1 des CGPS accorde au client quarante-huit heures après la fin de la
      // prestation pour signaler un problème : ces heures n'existaient donc pas.
      // Un client qui validait de bonne foi puis constatait un défaut le
      // lendemain n'avait plus rien à bloquer.
      //
      // La prestation est désormais mise en attente de versement, avec son
      // échéance. Le cron des rappels, toutes les deux heures, émet le virement
      // une fois l'échéance passée — et seulement si la prestation est toujours
      // `completed`, un litige la faisant basculer en `disputed`.
      //
      // Le MONTANT est figé ici, il n'est pas recalculé au moment du virement :
      // `partPrestataire` tient compte du plafonnement des heures appliqué plus
      // haut quand le client n'a jamais arbitré un décalage d'horaire, et ce
      // plafonnement est inscrit dans `actual_hours` (depuis le 30/09/2026). Un traitement
      // différé qui referait le calcul verserait plus que ce qui a été facturé.
      // Le versement a été programmé avec la validation, plus haut.
      if (mission.prestataire_id) console.log(`[complete] versement programmé au ${new Date(echeanceVersement).toISOString()} — prestation ${mission_id}`);

      // Le quota du mois — partagé avec la validation automatique (cron).
      if (mission.prestataire_id) await compterAuQuota(mission.prestataire_id, joursFaitsValides, SUPABASE_URL, headers, "complete", { ...mission, id: mission_id });

      return res.status(200).json({ success: true, montantTotal: partPrestataire, totalClient, cashbackEarned, newBalance });
    }

    // ── opposer_resolution : le droit d'opposition de l'article 17.1 ──
    //
    // ALANE propose, elle ne décide pas. La proposition n'engage les parties
    // que si aucune des deux ne s'y oppose dans les 48 heures. Sans ce
    // bouton, l'absence d'opposition ne voudrait rien dire et la « proposition »
    // serait une décision déguisée.
    //
    // L'opposition d'une SEULE partie suffit : elle n'a pas à être motivée,
    // et elle laisse les fonds bloqués là où ils sont, chez Stripe.
    if (action === "opposer_resolution") {
      const caller = await verifyUser(req, SUPABASE_URL, SERVICE_ROLE_KEY);
      if (!caller) return res.status(401).json({ error: "Non authentifié" });
      const { mission_id } = payload;
      if (!mission_id) return res.status(400).json({ error: "mission_id requis" });
      if (!isUuid(mission_id)) return res.status(400).json({ error: "mission_id invalide" });

      const mr = await fetch(`${SUPABASE_URL}/rest/v1/missions?id=eq.${mission_id}&select=id,status,client_id,prestataire_id,metier,titre,resolution_proposee,resolution_echeance_at,resolution_opposition_at,resolution_acceptation_client_at,resolution_acceptation_prestataire_at`, { headers });
      const rows = await mr.json();
      const mission = Array.isArray(rows) && rows[0];
      if (!mission) return res.status(404).json({ error: "Prestation introuvable" });

      // Seules les deux parties au litige peuvent s'opposer.
      if (mission.client_id !== caller.id && mission.prestataire_id !== caller.id) {
        return res.status(403).json({ error: "Non autorisé" });
      }
      if (!mission.resolution_proposee) {
        return res.status(400).json({ error: "Aucune proposition en cours sur cette prestation." });
      }
      if (mission.resolution_opposition_at) {
        return res.status(409).json({ error: "Une opposition a déjà été enregistrée." });
      }
      // On ne s'oppose pas à ce qu'on a accepté : sans cela, l'acceptation ne
      // vaudrait rien — elle serait révocable tant que le délai court.
      const dejaAccepte = mission.client_id === caller.id
        ? mission.resolution_acceptation_client_at
        : mission.resolution_acceptation_prestataire_at;
      if (dejaAccepte) {
        return res.status(409).json({ error: "Vous avez accepté cette proposition : elle ne peut plus être contestée." });
      }
      const echeance = Date.parse(mission.resolution_echeance_at || "");
      if (Number.isNaN(echeance) || Date.now() >= echeance) {
        return res.status(409).json({ error: "Le délai d'opposition est expiré." });
      }

      // Le filtre `resolution_opposition_at=is.null` rend l'écriture atomique :
      // deux oppositions simultanées ne se marchent pas dessus, et la première
      // enregistrée est celle qui compte.
      const up = await fetch(
        `${SUPABASE_URL}/rest/v1/missions?id=eq.${mission_id}&resolution_opposition_at=is.null`,
        {
          method: "PATCH",
          headers: { ...headers, "Prefer": "return=representation" },
          body: JSON.stringify({
            resolution_opposition_par: caller.id,
            resolution_opposition_at:  new Date().toISOString(),
          }),
        }
      );
      const majRows = await up.json().catch(() => []);
      if (!up.ok) {
        const detail = JSON.stringify(majRows).slice(0, 200);
        console.error(`[opposer_resolution] enregistrement refusé (${up.status}) : ${detail}`);
        return res.status(500).json({ error: "Votre opposition n'a pas pu être enregistrée. Réessayez, ou écrivez à direction@alane.fr." });
      }
      if (!Array.isArray(majRows) || majRows.length === 0) {
        return res.status(409).json({ error: "Une opposition a déjà été enregistrée." });
      }

      // L'autre partie et le support sont informés : les fonds restent
      // bloqués, et le différend se poursuit entre les parties.
      const autre = mission.client_id === caller.id ? mission.prestataire_id : mission.client_id;
      const quoi  = mission.resolution_proposee === "rembourser_client"
        ? "le remboursement du client" : "le versement de la rémunération au prestataire";
      if (autre) {
        await notifier({
            user_id: autre, type: "mission", ref_id: mission_id, title: "Opposition à la proposition ⛔",
            body: `L'autre partie s'est opposée à la proposition de résolution portant sur « ${mission.titre || mission.metier || "la prestation"} » (${quoi}).\n\nLes fonds restent bloqués : ALANE ne peut plus les débloquer sans un accord entre vous, une décision de justice, ou une procédure de l'établissement de paiement. Vous pouvez poursuivre par la médiation ou par les voies judiciaires (article 17 des CGPS).`,
          }, SUPABASE_URL, headers).catch(e => console.error("[opposer_resolution] notification non envoyée :", e.message));
      }

      return res.status(200).json({ success: true });
    }

    // ── accepter_resolution : dire oui, plutôt que se taire ───────────
    //
    // L'écran ne proposait qu'un bouton : « Je m'oppose ». Accepter consistait
    // à ne rien faire pendant 48 heures. Trois défauts : celui qui est d'accord
    // attend deux jours un dénouement que les deux parties souhaitent ; l'écran
    // est déséquilibré, un seul bouton et il pousse au conflit ; et l'accord de
    // l'article 17.1 se déduit d'un silence, alors qu'un accord exprès est
    // infiniment plus solide à produire.
    //
    // Une acceptation seule ne dénoue rien : l'article exige l'accord DES
    // PARTIES. Quand les deux ont accepté, l'échéance est ramenée à maintenant
    // et le traitement automatique exécute la proposition à son passage suivant
    // — le MÊME chemin que l'accord tacite. Aucune logique d'exécution n'est
    // dupliquée : deux façons de faire bouger l'argent, c'est deux façons de
    // diverger.
    if (action === "accepter_resolution") {
      const caller = await verifyUser(req, SUPABASE_URL, SERVICE_ROLE_KEY);
      if (!caller) return res.status(401).json({ error: "Non authentifié" });
      const { mission_id } = payload;
      if (!mission_id || !isUuid(mission_id)) return res.status(400).json({ error: "mission_id requis" });

      const mr = await fetch(`${SUPABASE_URL}/rest/v1/missions?id=eq.${mission_id}&select=id,client_id,prestataire_id,metier,titre,resolution_proposee,resolution_echeance_at,resolution_opposition_at,resolution_acceptation_client_at,resolution_acceptation_prestataire_at`, { headers });
      const rows = await mr.json();
      const mission = Array.isArray(rows) && rows[0];
      if (!mission) return res.status(404).json({ error: "Prestation introuvable" });

      const estClient = mission.client_id === caller.id;
      const estPresta = mission.prestataire_id === caller.id;
      if (!estClient && !estPresta) return res.status(403).json({ error: "Non autorisé" });
      if (!mission.resolution_proposee) {
        return res.status(400).json({ error: "Aucune proposition en cours sur cette prestation." });
      }
      if (mission.resolution_opposition_at) {
        return res.status(409).json({ error: "Une opposition a été enregistrée : la proposition ne peut plus être acceptée." });
      }
      const echeanceMs = Date.parse(mission.resolution_echeance_at || "");
      if (Number.isNaN(echeanceMs) || Date.now() >= echeanceMs) {
        return res.status(409).json({ error: "Le délai est expiré : la proposition est déjà réputée acceptée." });
      }

      const colonne = estClient ? "resolution_acceptation_client_at" : "resolution_acceptation_prestataire_at";
      const autreColonne = estClient ? "resolution_acceptation_prestataire_at" : "resolution_acceptation_client_at";
      if (mission[colonne]) {
        return res.status(409).json({ error: "Vous avez déjà accepté cette proposition." });
      }

      // L'autre partie avait-elle déjà accepté ? Si oui, l'accord est formé :
      // on ramène l'échéance à maintenant pour que le traitement automatique
      // l'exécute. Le filtre sur l'absence d'opposition rend l'écriture
      // atomique face à une opposition simultanée.
      const accordComplet = !!mission[autreColonne];
      const maintenant = new Date().toISOString();
      const corps = { [colonne]: maintenant };
      if (accordComplet) corps.resolution_echeance_at = maintenant;

      const up = await fetch(
        `${SUPABASE_URL}/rest/v1/missions?id=eq.${mission_id}&resolution_opposition_at=is.null&${colonne}=is.null`,
        {
          method: "PATCH",
          headers: { ...headers, "Prefer": "return=representation" },
          body: JSON.stringify(corps),
        }
      );
      const majRows = await up.json().catch(() => []);
      if (!up.ok) {
        console.error(`[accepter_resolution] enregistrement refusé (${up.status}) : ${JSON.stringify(majRows).slice(0, 200)}`);
        return res.status(500).json({ error: "Votre acceptation n'a pas pu être enregistrée. Réessayez, ou écrivez à direction@alane.fr." });
      }
      if (!Array.isArray(majRows) || majRows.length === 0) {
        return res.status(409).json({ error: "L'état de la proposition a changé — rechargez la page." });
      }

      const libelle = mission.titre || mission.metier || "la prestation";
      const autre = estClient ? mission.prestataire_id : mission.client_id;
      if (autre) {
        await notifier({
            user_id: autre,
            type: "mission",
            ref_id: mission_id,
            title: accordComplet ? "Accord trouvé ✅" : "L'autre partie a accepté 📩",
            body: accordComplet
              ? `Vous avez tous les deux accepté la proposition de résolution portant sur « ${libelle} ». L'accord est formé : elle sera exécutée dans les prochaines heures, sans attendre la fin du délai.`
              : `L'autre partie a accepté la proposition de résolution portant sur « ${libelle} ». Vous pouvez l'accepter à votre tour pour dénouer le litige immédiatement, ou vous y opposer avant l'échéance — votre silence vaudra acceptation.`,
          }, SUPABASE_URL, headers).catch(e => console.error("[accepter_resolution] notification non envoyée :", e.message));
      }
      if (accordComplet) {
        await notifier({
            user_id: caller.id,
            type: "mission",
            ref_id: mission_id,
            title: "Accord trouvé ✅",
            body: `Vous avez tous les deux accepté la proposition portant sur « ${libelle} ». Elle sera exécutée dans les prochaines heures.`,
          }, SUPABASE_URL, headers).catch(e => console.error("[missions/accepter_resolution] échec ignoré :", e?.message));
      }

      return res.status(200).json({ success: true, accord: accordComplet });
    }

    if (action === "dispute") {
      const caller = await verifyUser(req, SUPABASE_URL, SERVICE_ROLE_KEY);
      if (!caller) return res.status(401).json({ error: "Non authentifié" });
      const { mission_id, message } = payload;
      if (!mission_id) return res.status(400).json({ error: "mission_id requis" });
      // Cette validation manquait ici, seule action à en être dépourvue, alors que
      // l'identifiant part directement dans une URL PostgREST.
      if (!isUuid(mission_id)) return res.status(400).json({ error: "mission_id invalide" });

      const mr = await fetch(`${SUPABASE_URL}/rest/v1/missions?id=eq.${mission_id}&select=id,status,client_id,prestataire_id,metier,sector,date,date_debut,date_fin,heure_debut,hours,started_at,arrived_at,arrival_delay_minutes,arrivee_localisation,identite_statut,validation_prestataire,titre,montant_total,payout_due_at`, { headers });
      const missions = await mr.json();
      const mission = Array.isArray(missions) && missions[0];
      if (!mission) return res.status(404).json({ error: "Prestation introuvable" });
      if (mission.client_id !== caller.id) return res.status(403).json({ error: "Non autorisé" });
      // Le litige était réservé aux prestations déjà clôturées. Or le moment
      // décisif est celui d'AVANT : le prestataire a confirmé la fin, le client
      // est invité à valider, et c'est cette validation qui déclenche le virement.
      // Un client qui constate un problème à cet instant devait valider d'abord
      // — donc libérer l'argent — pour pouvoir contester ensuite.
      //
      // On accepte donc aussi une prestation encore `assigned` dont le prestataire
      // a confirmé la fin. Le passage en `disputed` la fait sortir du filtre
      // `status=eq.assigned` de l'auto-validation : les fonds cessent d'être
      // libérables tant que le litige n'est pas tranché.
      // Même chose quand le prestataire a signalé son arrivée à l'heure sans
      // démarrer : le client ne peut plus annuler de lui-même (arrivee_signalee),
      // le litige est son seul recours (23/12/2026).
      const contestableAvantValidation =
        mission.status === "assigned" && (mission.validation_prestataire || arriveeSignaleeATemps(mission));
      if (mission.status !== "completed" && !contestableAvantValidation) {
        return res.status(400).json({
          error: "Un litige ne peut être signalé qu'une fois la prestation terminée.",
        });
      }

      // Délai de contestation de 48 h, imposé par les CGPS : « Au-delà de 48 heures
      // sans signalement par le Client, la Prestation est réputée définitivement
      // validée […] et aucune contestation ne pourra être acceptée. » Rien ne
      // l'appliquait : une prestation terminée depuis des mois restait contestable,
      // et la garantie donnée au prestataire n'en était pas une.
      //
      // Le point de départ est « la fin effective de la prestation », comme l'écrit
      // le contrat : le pointage réel s'il existe, sinon l'horaire prévu.
      // La durée retenue est celle commandée, pas actual_hours : le délai de
      // contestation ne doit pas se raccourcir parce que le prestataire a
      // déclaré moins d'heures que prévu.
      const finMs = finPrestationMs({ ...mission, actual_hours: null });
      // Une échéance de virement déjà fixée ferme la fenêtre au plus tard ce
      // jour-là. Après l'arrêt complet d'une série, la date de fin prévue reste
      // en base : sans cette borne, le client pouvait contester jusqu'à la
      // dernière journée prévue + 48 h, sur un argent déjà versé 48 h après
      // l'arrêt (relecture du 03/10/2026).
      const echeanceMs = mission.payout_due_at ? Date.parse(mission.payout_due_at) : NaN;
      if (finMs && Number.isFinite(echeanceMs) && echeanceMs < finMs + 48 * 3600000 && Date.now() > echeanceMs) {
        console.error(`[dispute] hors délai sur ${mission_id} : échéance du virement (${mission.payout_due_at}) passée`);
        return res.status(400).json({
          error: "Le délai de contestation de 48 h après la fin de la prestation est écoulé. "
               + "Écrivez à direction@alane.fr si la situation le justifie.",
        });
      }
      if (finMs) {
        const depasseMs = Date.now() - (finMs + 48 * 3600000);
        if (depasseMs > 0) {
          const joursEcoules = Math.floor((Date.now() - finMs) / 86400000);
          console.error(`[dispute] hors délai sur ${mission_id} : ${joursEcoules} jour(s) depuis la fin`);
          return res.status(400).json({
            error: "Le délai de contestation de 48 h après la fin de la prestation est écoulé. "
                 + "Écrivez à direction@alane.fr si la situation le justifie.",
          });
        }
      } else {
        // Sans date exploitable, on ne bloque pas : refuser un litige légitime serait
        // pire que d'en accepter un tardif. Journalisé pour que ce cas soit visible.
        console.error(`[dispute] délai de 48 h non vérifiable sur ${mission_id} (date absente)`);
      }

      // Passer la prestation en litige. Le résultat était ignoré : un refus laissait
      // la prestation en « completed » alors que le client lisait « Signalement
      // envoyé » — le litige n'existait alors nulle part (règle 1.2). Le filtre sur
      // le statut évite aussi deux signalements concurrents.
      // Le filtre portait sur `status=eq.completed` seul. Or l'action accepte aussi
      // une prestation encore `assigned` dont le prestataire a confirmé la fin —
      // exactement l'instant où le client est invité à valider. Dans ce cas la
      // requête ne trouvait aucune ligne et le signalement était refusé en 409 :
      // le chemin ouvert au-dessus n'aboutissait jamais.
      const patchLitige = await fetch(`${SUPABASE_URL}/rest/v1/missions?id=eq.${mission_id}&status=in.(completed,assigned)`, {
        method: "PATCH",
        headers: { ...headers, "Prefer": "return=representation" },
        body: JSON.stringify({ status: "disputed" }),
      });
      const litigeRows = await patchLitige.json().catch(() => []);
      if (!patchLitige.ok || !Array.isArray(litigeRows) || litigeRows.length === 0) {
        console.error(`[dispute] passage en litige refusé pour ${mission_id} : ${patchLitige.status}`);
        return res.status(409).json({ error: "Ce signalement n'a pas pu être enregistré — la prestation a peut-être changé d'état. Rechargez la page." });
      }

      // La date d'ouverture, que la base ne portait pas : la relance quotidienne
      // des litiges sans décision en a besoin (api/_litiges.js, 23/12/2026).
      await ecrireJournalLitige(mission_id);

      // Ticket de support. Son échec était également ignoré : le backoffice liste les
      // prestations en litige, le litige ne disparaissait donc pas complètement, mais
      // le message du client — le seul élément qui explique le problème — était perdu.
      const ticketRes = await fetch(`${SUPABASE_URL}/rest/v1/support_tickets`, {
        method: "POST",
        headers: { ...headers, "Prefer": "return=minimal" },
        body: JSON.stringify({
          subject: "Litige — " + (mission.metier || mission.sector || "Prestation"),
          message: message || "Contestation de la qualité de la prestation",
          user_id: caller.id,
          status: "open",
        }),
      });
      if (!ticketRes.ok) {
        const txt = await ticketRes.text().catch(() => "");
        console.error(`[dispute] ticket de support non créé pour ${mission_id} : ${ticketRes.status} ${txt}`);
      }

      // Notification au prestataire
      if (mission.prestataire_id) {
        await notifier({
            user_id: mission.prestataire_id,
            // `type: "mission"` avec `ref_id` : une notification « système » sans
            // référence renvoyait vers un écran sans rapport. Ici, elle ouvre la
            // prestation contestée.
            type: "mission",
            ref_id: mission_id,
            title: "Prestation contestée ⚠️",
            body: "Le client a signalé un problème sur votre prestation. ALANE examine le dossier sous 72h.",
          }, SUPABASE_URL, headers).catch(e => console.error("[missions/dispute] échec ignoré :", e?.message));
      }

      // Le client recevait cette confirmation par l'action jumelle supprimée le
      // 21/08/2026. Sans elle, son signalement ne laissait aucune trace dans ses
      // notifications : il ne lui restait qu'un message éphémère à l'écran.
      await notifier({
          user_id: caller.id,
          type: "mission",
          ref_id: mission_id,
          title: "Litige enregistré ✅",
          body: "Votre signalement a été transmis à notre équipe. Nous vous répondons sous 72h ouvrées. "
              + "Les fonds restent bloqués tant que le litige n'est pas dénoué.",
        }, SUPABASE_URL, headers).catch(e => console.error("[missions/dispute] échec ignoré :", e?.message));

      // Alerte à l'administrateur. Elle n'existait que dans l'action jumelle
      // `raise_dispute`, supprimée : sans elle, un litige n'était signalé que
      // dans le back-office, qu'il faut penser à ouvrir. Un litige gèle l'argent
      // des deux parties — personne ne doit avoir à le découvrir par hasard.
      // PAS de `.replace(/\s/g,"")` ici : ADMIN_EMAIL est l'exception documentée
      // de la règle 1.4, au même titre que RESEND_FROM. Elle vaut couramment
      // « ALANE <direction@alane.fr> », et lui retirer ses espaces produit
      // « ALANE<direction@alane.fr> », que Resend refuse. Le contrôle de
      // cohérence l'exclut d'ailleurs explicitement.
      const adminLitige = (process.env.ADMIN_EMAIL || "").trim();
      if (!adminLitige) {
        console.error("[dispute] ADMIN_EMAIL absente — le litige n'est signalé nulle part hors du back-office.");
      } else {
        let emailClient = "";
        let nomClient = "Client";
        try {
          const ur = await fetch(`${SUPABASE_URL}/auth/v1/admin/users/${caller.id}`, { headers });
          const ud = await ur.json();
          emailClient = ud.email || "";
          nomClient = [ud.user_metadata?.prenom, ud.user_metadata?.nom].filter(Boolean).join(" ") || "Client";
        } catch (e) { console.error("[dispute] coordonnées du client illisibles :", e.message); }

        const libelle = mission.titre || mission.metier || "Prestation";
        const corpsAlerte = [
          `Client : ${nomClient} (${emailClient || caller.id})`,
          `Prestation : ${mission_id}`,
          `Prestataire : ${mission.prestataire_id || "inconnu"}`,
          `Montant : ${euros(mission.montant_total)}`,
          "",
          `Motif : ${message || "(non précisé)"}`,
          "",
          "Les fonds sont gelés. Onglet « Litiges » du back-office pour proposer une résolution.",
        ].join("\n");
        try {
          await sendEmail({
            to: adminLitige,
            subject: `⚠️ Litige — ${libelle} (${mission.date || ""})`,
            html: `<div style="font-family:sans-serif;max-width:520px;margin:auto;padding:24px;background:#f4f4f7;border-radius:12px">`
                + `<h2 style="color:#c0392b">⚠️ Litige client</h2>`
                + `<pre style="font-size:14px;line-height:1.6;white-space:pre-wrap">${esc(corpsAlerte)}</pre></div>`,
          });
        } catch (e) {
          console.error("[dispute] alerte administrateur non envoyée :", e.message);
        }
      }

      return res.status(200).json({ ok: true });
    }

    if (action === "validate_presta") {
      const caller = await verifyUser(req, SUPABASE_URL, SERVICE_ROLE_KEY);
      if (!caller) return res.status(401).json({ error: "Non authentifié" });
      const { mission_id } = payload;
      if (!mission_id) return res.status(400).json({ error: "mission_id requis" });
      if (!isUuid(mission_id)) return res.status(400).json({ error: "mission_id invalide" });

      const mr = await fetch(`${SUPABASE_URL}/rest/v1/missions?id=eq.${mission_id}&select=id,status,prestataire_id,client_id,metier,sector,validation_prestataire,date,date_debut,date_fin,heure_debut,hours,ville`, { headers });
      const missions = await mr.json();
      const mission = Array.isArray(missions) && missions[0];
      if (!mission) return res.status(404).json({ error: "Prestation introuvable" });
      if (mission.prestataire_id !== caller.id) return res.status(403).json({ error: "Non autorisé" });
      if (mission.status !== "assigned") return res.status(400).json({ error: "Prestation non assignée" });
      if (mission.validation_prestataire) return res.status(400).json({ error: "Vous avez déjà confirmé la fin de cette prestation" });
      if (mission.date) {
        // Fin PRÉVUE de toute la prestation, dernier jour compris : sur une série,
        // seul le premier jour comptait, et la fin se confirmait dès son soir —
        // la validation automatique payait ensuite la série entière (audit
        // « prestations », 01/10/2026). Un quart d'heure de tolérance, comme avant.
        const finPrevueMs = finPrestationMs({ ...mission, started_at: null, actual_hours: null });
        if (finPrevueMs !== null && finPrevueMs - 15 * 60000 > Date.now()) {
          return res.status(400).json({ error: "Vous ne pouvez pas confirmer une prestation qui n'est pas encore terminée" });
        }
      }

      // L'horodatage de la confirmation est celui du SERVEUR. Il était repris du
      // navigateur, qui pouvait y inscrire n'importe quelle date.
      const patchRes = await fetch(`${SUPABASE_URL}/rest/v1/missions?id=eq.${mission_id}&validation_prestataire=is.false`, {
        method: "PATCH",
        headers: { ...headers, "Prefer": "return=representation", "Accept": "application/json" },
        // L'attestation de fin a sa propre colonne : `contrat_presta_signe_at` est la
        // signature du CONTRAT, posée à l'acceptation (respond_mission).
        body: JSON.stringify({ validation_prestataire: true, fin_attestee_presta_at: new Date().toISOString() }),
      });
      const validatedRows = await patchRes.json().catch(() => []);
      if (!Array.isArray(validatedRows) || validatedRows.length === 0) {
        return res.status(400).json({ error: "La fin de prestation a déjà été confirmée — vérifiez votre espace." });
      }

      await notifier({
          user_id: mission.client_id,
          type: "mission",
          title: "Prestation à valider ✅",
          body: `Le prestataire a confirmé la fin de prestation "${mission.metier || mission.sector || ""}". Validez-la depuis votre espace pour débloquer son paiement.`,
        }, SUPABASE_URL, headers).catch(e => console.error("[missions/validate_presta] échec ignoré :", e?.message));

      // Notification de confirmation au prestataire
      await notifier({
          user_id: mission.prestataire_id,
          type: "mission",
          title: "Prestation confirmée 👍",
          body: `Votre fin de prestation "${mission.metier || mission.sector || ""}" a bien été enregistrée. En attente de validation client pour déclencher votre paiement.`,
        }, SUPABASE_URL, headers).catch(e => console.error("[missions/validate_presta] échec ignoré :", e?.message));

      // Send email to client (awaited — Vercel kills fire-and-forget before it completes)
      try {
        const clientUserRes = await fetch(`${SUPABASE_URL}/auth/v1/admin/users/${mission.client_id}`, { headers });
        const clientUser = await clientUserRes.json();
        const clientEmail = clientUser?.email;
        const clientName = clientUser?.user_metadata?.prenom || clientUser?.user_metadata?.nom || "";
        const metier = esc(mission.metier || mission.sector || "Prestation");
        const missionDate = esc(mission.date || "");
        const ville = esc(mission.ville || "");
        const lienApp = appUrl();
        const RESEND_API_KEY = (process.env.RESEND_API_KEY || "").replace(/\s/g, "");
        if (clientEmail && RESEND_API_KEY) {
          await fetch("https://api.resend.com/emails", {
            method: "POST",
            headers: { "Content-Type": "application/json", "Authorization": `Bearer ${RESEND_API_KEY}` },
            body: resendBody({
              from: process.env.RESEND_FROM || "onboarding@resend.dev",
              to: clientEmail,
              subject: `✅ Validez la fin de prestation — ${metier} · ALANE`,
              html: `<div style="font-family:sans-serif;max-width:520px;margin:auto;background:#0A1628;color:#fff;padding:0;border-radius:20px;overflow:hidden">
                <div style="background:linear-gradient(135deg,#1a2d5a,#0D1B3E);padding:32px 32px 24px">
                  <div style="font-size:28px;margin-bottom:8px">✅</div>
                  <h2 style="color:#A29BFE;margin:0 0 4px;font-size:20px;font-weight:800">Prestation à valider</h2>
                  <p style="margin:0;color:rgba(255,255,255,0.5);font-size:13px">ALANE · Plateforme de prestations</p>
                </div>
                <div style="padding:28px 32px">
                  ${clientName ? `<p style="margin:0 0 16px;color:rgba(255,255,255,0.85);font-size:15px">Bonjour ${clientName},</p>` : ""}
                  <p style="margin:0 0 20px;color:rgba(255,255,255,0.85);font-size:15px;line-height:1.6">
                    Le prestataire a confirmé la fin de la prestation. Vous avez <strong style="color:#F0B429">24h pour valider</strong> depuis votre espace. Passé ce délai, la prestation sera validée automatiquement.
                  </p>
                  <div style="background:#0D1B3E;border:1px solid rgba(162,155,254,0.15);border-radius:14px;padding:18px;margin-bottom:24px">
                    <div style="font-size:12px;color:rgba(255,255,255,0.4);text-transform:uppercase;letter-spacing:0.8px;margin-bottom:12px">Détails de la prestation</div>
                    <div style="display:flex;flex-direction:column;gap:8px">
                      <div style="display:flex;align-items:center;gap:10px">
                        <span style="font-size:16px">💼</span>
                        <span style="color:#fff;font-weight:700;font-size:15px">${metier}</span>
                      </div>
                      ${missionDate ? `<div style="display:flex;align-items:center;gap:10px"><span style="font-size:14px">📅</span><span style="color:rgba(255,255,255,0.7);font-size:13px">${missionDate}</span></div>` : ""}
                      ${ville ? `<div style="display:flex;align-items:center;gap:10px"><span style="font-size:14px">📍</span><span style="color:rgba(255,255,255,0.7);font-size:13px">${ville}</span></div>` : ""}
                    </div>
                  </div>
                  <a href="${lienApp}" style="display:block;text-align:center;background:linear-gradient(135deg,#A29BFE,#6C63FF);color:#fff;text-decoration:none;padding:14px 24px;border-radius:12px;font-weight:800;font-size:15px;letter-spacing:0.3px">
                    Valider la prestation →
                  </a>
                </div>
                <div style="padding:16px 32px 24px;text-align:center">
                  <p style="margin:0;color:rgba(255,255,255,0.25);font-size:11px">L'équipe ALANE · <a href="https://www.alane.fr" style="color:#7C6FE0;text-decoration:none;">www.alane.fr</a></p>
                </div>
              </div>`,
            }),
          }).catch(e => console.error("[missions/validate_presta] échec ignoré :", e?.message));
        }
      } catch (e) { console.error("[missions] email de confirmation non envoyé :", e.message); }

      return res.status(200).json({ success: true });
    }

    // Affectation d'un prestataire à une prestation dont le paiement vient d'aboutir.
    // Le front faisait ce PATCH lui-même : c'est précisément ce qu'interdit le
    // trigger prevent_missions_field_tampering (audit B-01), d'où l'échec
    // « Erreur lors de l'affectation de la prestation » alors que le paiement
    // était encaissé. L'écriture se fait donc ici, en service role, après
    // vérification que l'appelant est bien le client de cette prestation.
    if (action === "assign_after_payment") {
      const caller = await verifyUser(req, SUPABASE_URL, SERVICE_ROLE_KEY);
      if (!caller) return res.status(401).json({ error: "Non authentifié" });

      // `acceptance_deadline` envoyé par le navigateur n'est plus lu : le délai
      // de réponse est calculé plus bas, sur la prestation (voir _paiement.js).
      const { mission_id, prestataire_id } = payload;
      if (!mission_id || !isUuid(mission_id)) return res.status(400).json({ error: "mission_id invalide" });
      if (!prestataire_id || !isUuid(prestataire_id)) return res.status(400).json({ error: "prestataire_id invalide" });

      // Le paiement est relu chez Stripe AVANT toute autre opération : aucune
      // affectation, et aucun remboursement, sur un identifiant qui n'est pas
      // celui d'un paiement abouti de ce client pour cette prestation.
      const paiement = await verifierPaiementReservation({
        intentId: payload.stripe_payment_intent, missionId: mission_id, clientId: caller.id,
        supabaseUrl: SUPABASE_URL, headers, contexte: "assign_after_payment",
      });
      if (!paiement.ok) {
        // Second paiement réel d'une réservation déjà réglée : rendu en entier.
        if (paiement.doublon) {
          const rendu = await rembourserDoublonPaiement(paiement.intentId, "assign_after_payment");
          return res.status(409).json({ code: "doublon", error: messageDoublon(rendu) });
        }
        // Paiement réel de cette prestation, mais d'un montant qui ne lui
        // correspond pas : on ne l'affecte pas, et on ne garde pas l'argent.
        if (paiement.raison.startsWith("montant_")) {
          const r = await rembourserRefusApresPaiement(mission_id, String(payload.stripe_payment_intent), "montant incohérent", SUPABASE_URL, headers);
          return res.status(paiement.code).json({ error: paiement.message + suffixeRemboursement(r) });
        }
        return res.status(paiement.code).json({ error: paiement.message });
      }
      const stripe_payment_intent = paiement.intentId;

      const majeur = await appelantMajeur(caller.id, SUPABASE_URL, headers);
      if (!majeur.ok) {
        console.error(`[assign_after_payment] commande refusée : ${caller.id} est mineur`);
        return res.status(403).json({ error: "L'accès à la Plateforme est réservé aux personnes majeures (CGPS art. 3)." });
      }

      const mRes = await fetch(`${SUPABASE_URL}/rest/v1/missions?id=eq.${mission_id}&select=client_id,status,prestataire_id`, { headers });
      const mData = await mRes.json().catch(() => []);
      const mission = Array.isArray(mData) && mData[0];
      if (!mission) return res.status(404).json({ error: "Prestation introuvable" });
      if (mission.client_id !== caller.id) return res.status(403).json({ error: "Non autorisé" });
      if (!["open", "pending_acceptance"].includes(mission.status)) {
        // Fermée (annulée, refusée, clôturée faute de paiement) AVANT que ce
        // paiement — vérifié réel, de ce client, pour cette prestation —
        // n'arrive, et sans paiement rattaché : rien ne le rendait. Le webhook
        // laisse l'affectation à l'application, et celle-ci répondait « déjà
        // traitée » : le client était débité pour rien (relecture du
        // 11/11/2026). Il est remboursé, avec la clé du webhook — jamais deux
        // fois. Une prestation qui porte CE paiement est un nouvel essai : on
        // n'y touche pas.
        const fermee = ["cancelled", "refused", "rejected", "closed"].includes(mission.status);
        const rattache = paiement.mission?.stripe_payment_intent;
        if (fermee && rattache !== stripe_payment_intent) {
          const rendu = await rembourserDoublonPaiement(stripe_payment_intent, "assign_after_payment/prestation fermée");
          return res.status(409).json({
            code: "prestation_fermee",
            error: "Cette prestation n'est plus disponible. " + (rendu
              ? "Votre paiement vous est intégralement remboursé (3 à 5 jours ouvrés selon votre banque)."
              : "Votre paiement n'a pas pu être remboursé automatiquement : écrivez à direction@alane.fr, nous le reprenons à la main."),
          });
        }
        return res.status(409).json({ error: "Cette prestation a déjà été traitée" });
      }

      // Le secteur doit être ouvert aux clients. Le backoffice annonce « les secteurs
      // désactivés sont masqués pour les clients » alors que la clé `disabled_sectors`
      // n'était lue nulle part : un secteur fermé restait réservable.
      const mSecRes = await fetch(`${SUPABASE_URL}/rest/v1/missions?id=eq.${mission_id}&select=sector`, { headers });
      const secteurMission = ((await mSecRes.json().catch(() => []))[0] || {}).sector;
      if (secteurMission) {
        if (!await secteurOuvert(secteurMission, SUPABASE_URL, headers)) {
          const r = await rembourserRefusApresPaiement(mission_id, stripe_payment_intent, "secteur fermé", SUPABASE_URL, headers);
          return res.status(400).json({ error: messageSecteurFerme(secteurMission) + suffixeRemboursement(r) });
        }
      }

      // Le prestataire doit exister, être approuvé, et avoir accès aux prestations.
      // `missions_enabled` est le second verrou du backoffice, posé après vérification
      // des documents : il n'était lu que par l'interface du prestataire, si bien qu'un
      // compte non activé restait réservable par un client.
      const pRes = await fetch(`${SUPABASE_URL}/rest/v1/profiles?id=eq.${prestataire_id}&role=eq.prestataire&status=eq.approved&select=id,missions_enabled`, { headers });
      const pData = await pRes.json().catch(() => []);
      if (!Array.isArray(pData) || !pData[0]) {
        const r = await rembourserRefusApresPaiement(mission_id, stripe_payment_intent, "prestataire indisponible", SUPABASE_URL, headers);
        return res.status(400).json({ error: "Prestataire indisponible." + suffixeRemboursement(r) });
      }
      if (pData[0].missions_enabled !== true) {
        console.error(`[assign_after_payment] prestataire ${prestataire_id} non activé (missions_enabled != true)`);
        const r = await rembourserRefusApresPaiement(mission_id, stripe_payment_intent, "prestataire non activé", SUPABASE_URL, headers);
        return res.status(400).json({ error: "Ce prestataire n'a pas encore accès aux prestations (documents en cours de vérification). Choisissez un autre prestataire." + suffixeRemboursement(r) });
      }

      // Métier réglementé ajouté après l'activation, titre pas encore vérifié :
      // le catalogue ne le propose déjà plus pour ce métier ; ceci ferme la porte
      // d'un appel direct. Le client est remboursé, comme pour les refus ci-dessus.
      {
        const mMetRes = await fetch(`${SUPABASE_URL}/rest/v1/missions?id=eq.${mission_id}&select=metier`, { headers });
        const metierM = ((await mMetRes.json().catch(() => []))[0] || {}).metier;
        // Métier illisible : on ne rembourse pas une réservation légitime sur une
        // panne passagère — mais on le dit (le prestataire a déjà vu la demande).
        if (!mMetRes.ok) console.error(`[assign_after_payment] métier de ${mission_id} illisible (${mMetRes.status}) — habilitation non contrôlée.`);
        else if (!(await habilitePour(prestataire_id, metierM, SUPABASE_URL, headers))) {
          console.error(`[assign_after_payment] ${prestataire_id} non habilité pour « ${metierM} »`);
          const r = await rembourserRefusApresPaiement(mission_id, stripe_payment_intent, "titre professionnel non vérifié", SUPABASE_URL, headers);
          return res.status(400).json({ error: `Ce prestataire n'a pas encore fait vérifier son titre professionnel pour « ${metierM || "ce métier"} ». Choisissez un autre prestataire.` + suffixeRemboursement(r) });
        }
      }

      // Tarif réellement annoncé par le prestataire. Second volet du contrôle du
      // montant : stripe-intent vérifie la cohérence du total, mais il ne connaît pas
      // encore le prestataire — la prestation est créée sans lui pour ne pas le
      // solliciter avant paiement. C'est donc ici qu'on s'assure que le tarif horaire
      // payé n'est pas inférieur à celui du prestataire qu'on lui affecte : sinon un
      // client pouvait payer au tarif d'un prestataire à 12 €/h et engager celui à
      // 25 €/h. Le prestataire est rémunéré sur ce montant, c'est lui qui perdrait.
      try {
        const mTarifRes = await fetch(`${SUPABASE_URL}/rest/v1/missions?id=eq.${mission_id}&select=tarif_horaire`, { headers });
        const tarifPaye = Number(((await mTarifRes.json().catch(() => []))[0] || {}).tarif_horaire || 0);
        // Tarif nul ou absent : le contrôle du montant n'a rien à décomposer et
        // laisse passer, et la comparaison ci-dessous était sautée. Un client
        // payait 2 € de frais et engageait un prestataire, qui travaillait pour
        // rien (étude du 14/10/2026, e2e/88). Une réservation directe porte
        // toujours le tarif du prestataire : sans lui, on n'affecte pas.
        if (mTarifRes.ok && !(tarifPaye > 0)) {
          console.error(`[assign_after_payment] ${mission_id} : tarif horaire nul ou absent — affectation refusée`);
          const r = await rembourserRefusApresPaiement(mission_id, stripe_payment_intent, "tarif absent", SUPABASE_URL, headers);
          return res.status(400).json({ error: "Cette réservation ne porte pas de tarif horaire. Recommencez-la depuis la fiche du prestataire." + suffixeRemboursement(r) });
        }
        if (tarifPaye > 0) {
          const urT = await fetch(`${SUPABASE_URL}/auth/v1/admin/users/${prestataire_id}`, { headers });
          const tarifReel = Number(((await urT.json().catch(() => ({}))).user_metadata || {}).tarif_net || 0);
          if (tarifReel > 0 && tarifPaye < tarifReel - 0.01) {
            console.error(`[assign_after_payment] tarif payé ${tarifPaye} €/h inférieur au tarif du prestataire ${prestataire_id} (${tarifReel} €/h)`);
            const r = await rembourserRefusApresPaiement(mission_id, stripe_payment_intent, "tarif incohérent", SUPABASE_URL, headers);
            return res.status(400).json({
              error: `Le tarif de ce prestataire est de ${tarifReel.toFixed(2).replace(".", ",")} €/h, `
                   + `supérieur au montant réglé. Recommencez la réservation depuis sa fiche.`
                   + suffixeRemboursement(r),
            });
          }
        }
      } catch (e) {
        console.error("[assign_after_payment] contrôle du tarif impossible :", e.message);
      }

      // Rayon d'intervention. Le profil annonce « intervient jusqu'à X km » et ce
      // rayon n'était vérifié que lors d'une diffusion générale : une réservation
      // directe permettait d'engager un prestataire de Nice pour une adresse
      // parisienne. Contrôle ici, au moment décisif où la prestation lui est
      // réellement affectée.
      try {
        const mLieuRes = await fetch(`${SUPABASE_URL}/rest/v1/missions?id=eq.${mission_id}&select=adresse,ville`, { headers });
        const mLieu = (await mLieuRes.json().catch(() => []))[0] || {};
        const ur = await fetch(`${SUPABASE_URL}/auth/v1/admin/users/${prestataire_id}`, { headers });
        const ud = await ur.json().catch(() => ({}));
        const metaP = ud?.user_metadata || {};
        const rayonKm = Number(metaP.zone_km) || 50;
        const lieuPresta = metaP.ville || metaP.code_postal;
        const lieuPrestation = [mLieu.adresse, mLieu.ville].filter(Boolean).join(" ") || mLieu.ville;

        if (lieuPresta && lieuPrestation) {
          const [cP, cM] = await Promise.all([geocodeFR(lieuPresta), geocodeFR(lieuPrestation)]);
          if (cP && cM) {
            const dist = haversineKm(cP.lat, cP.lon, cM.lat, cM.lon);
            if (dist > rayonKm) {
              console.error(`[assign_after_payment] hors zone : ${Math.round(dist)} km > ${rayonKm} km (presta ${prestataire_id})`);
              const r = await rembourserRefusApresPaiement(mission_id, stripe_payment_intent, "hors zone d'intervention", SUPABASE_URL, headers);
              return res.status(400).json({
                error: `Ce prestataire n'intervient que dans un rayon de ${rayonKm} km autour de ${metaP.ville || "sa zone"}. L'adresse de la prestation est à environ ${Math.round(dist)} km. Choisissez un prestataire plus proche.`
                     + suffixeRemboursement(r),
              });
            }
          }
          // Géocodage indisponible : on laisse passer plutôt que de bloquer une
          // réservation légitime sur une défaillance de l'API adresse.
        }
      } catch (e) {
        console.error("[assign_after_payment] contrôle du rayon impossible :", e.message);
      }

      const frais = await lireFraisService(SUPABASE_URL, headers);
      const patch = {
        prestataire_id,
        status: "pending_acceptance",
        acceptance_deadline: new Date(Date.now() + delaiReponseMinutes(paiement.mission, frais) * 60000).toISOString(),
        stripe_payment_intent,
      };

      // Renonciation au droit de rétractation (L.221-25 du Code de la
      // consommation). Elle n'est enregistrée que si le paiement a lieu : c'est
      // à cet instant que le client l'a donnée, et une prestation non payée n'a
      // rien purgé. L'horodatage est celui du serveur — une date fournie par le
      // navigateur ne prouverait rien.
      if (stripe_payment_intent && payload.retractation_renoncee === true) {
        patch.retractation_renonciation_at = new Date().toISOString();
        patch.retractation_version = VERSION_RETRACTATION;
      } else if (stripe_payment_intent) {
        // Le client a payé sans que la mention ait été recueillie. Le droit de
        // rétractation n'est donc pas purgé sur cette prestation, et le délai
        // court toujours. Il faut que cela se voie : c'est un chemin de paiement
        // qui n'affiche pas la mention, pas une fatalité.
        console.error(`[assign_after_payment] renonciation à la rétractation NON recueillie sur ${mission_id} `
          + "— le délai de quatorze jours court toujours sur cette prestation.");
      }

      // Signature du contrat de prestation par le client (art. 11 : elle vaut
      // signature manuscrite). L'écran de réservation la recueille avant de
      // laisser payer, mais son horodatage restait dans le navigateur :
      // `contrat_client_signe_at` n'était écrit par personne — 0 sur 884
      // prestations payées en recette (audit « sécurité », 01/10/2026). Posée
      // ici par le serveur, à son heure, comme la renonciation ci-dessus.
      if (stripe_payment_intent && payload.contrat_signe === true) {
        patch.contrat_client_signe_at = new Date().toISOString();
      } else if (stripe_payment_intent) {
        console.error(`[assign_after_payment] signature du contrat NON transmise pour ${mission_id}`);
      }

      // Filtre sur le statut : ne pas écraser une prestation traitée entre-temps.
      // Et sur le paiement : deux affectations simultanées avec deux paiements
      // différents écrivaient l'une après l'autre, et la seconde effaçait la
      // trace du premier paiement, jamais rendu (étude du 13/10/2026).
      const patchRes = await fetch(`${SUPABASE_URL}/rest/v1/missions?id=eq.${mission_id}&status=in.(open,pending_acceptance)${filtrePaiementLibre(stripe_payment_intent)}`, {
        method: "PATCH",
        headers: { ...headers, "Prefer": "return=representation" },
        body: JSON.stringify(patch),
      });
      const patched = await patchRes.json().catch(() => []);
      if (!Array.isArray(patched) || patched.length === 0) {
        const txt = patchRes.ok ? "" : await patchRes.text().catch(() => "");
        console.error("[assign_after_payment] échec du PATCH:", patchRes.status, txt);
        if (patchRes.ok && await autrePaiementRattache(mission_id, stripe_payment_intent, SUPABASE_URL, headers)) {
          const rendu = await rembourserDoublonPaiement(stripe_payment_intent, "assign_after_payment");
          return res.status(409).json({ code: "doublon", error: messageDoublon(rendu) });
        }
        return res.status(500).json({ error: "Affectation impossible" });
      }
      await prevenirNouvelleDemande(mission_id, SUPABASE_URL, headers);

      // Réservation issue d'une demande diffusée : le prestataire choisi s'y était
      // proposé. La demande est fermée et les autres candidats prévenus — elle
      // restait sinon ouverte, et d'autres continuaient à s'y proposer. Seulement
      // si le prestataire payé avait bien candidaté : l'identifiant vient du
      // navigateur, il ne doit fermer que ce qui le concerne.
      if (payload.diffusion_id && isUuid(payload.diffusion_id)) {
        const cr = await fetch(`${SUPABASE_URL}/rest/v1/candidatures?mission_id=eq.${payload.diffusion_id}&prestataire_id=eq.${prestataire_id}&select=id&limit=1`, { headers });
        const cand = await cr.json().catch(() => null);
        if (cr.ok && Array.isArray(cand) && cand.length) {
          const f = await fermerDiffusion(payload.diffusion_id, caller.id, prestataire_id, `pourvue (réservation ${mission_id})`, SUPABASE_URL, headers);
          if (!f.ok) console.error(`[assign_after_payment] demande diffusée ${payload.diffusion_id} NON fermée : ${f.error}`);
        } else {
          console.error(`[assign_after_payment] ${prestataire_id} n'a pas candidaté sur ${payload.diffusion_id} — demande laissée ouverte.`);
        }
      }

      // Le paiement a abouti : c'est ici, et pas avant, que le cashback promis
      // au tunnel est réellement prélevé. Un panier abandonné ne consomme rien.
      // Le webhook Stripe passe par le même helper — `cashback_debite` rend le
      // second appel sans effet.
      if (stripe_payment_intent) {
        await debiterCashback(patched[0], SUPABASE_URL, headers);
      }

      return res.status(200).json({ success: true, mission_id });
    }

    // Refus automatique quand le prestataire n'a pas répondu dans le délai (S-06).
    // Déclenché par le compte à rebours du client, mais le délai est revérifié ici :
    // le front ne peut pas décider seul qu'il est écoulé. Il écrivait auparavant
    // directement missions.status et la notification, ce qui imposait de laisser
    // ouvertes la policy notifs_insert et l'écriture du statut depuis le front.
    if (action === "acceptance_timeout") {
      const caller = await verifyUser(req, SUPABASE_URL, SERVICE_ROLE_KEY);
      if (!caller) return res.status(401).json({ error: "Non authentifié" });
      const { mission_id } = payload;
      if (!mission_id || !isUuid(mission_id)) return res.status(400).json({ error: "mission_id invalide" });

      const mRes = await fetch(`${SUPABASE_URL}/rest/v1/missions?id=eq.${mission_id}&select=id,client_id,prestataire_id,status,acceptance_deadline,stripe_payment_intent,montant_total,tiers_declaration,metier,sector,date,heure_debut,tarif_horaire,ville,adresse`, { headers });
      const mData = await mRes.json().catch(() => []);
      const mission = Array.isArray(mData) && mData[0];
      if (!mission) return res.status(404).json({ error: "Prestation introuvable" });
      if (mission.client_id !== caller.id) return res.status(403).json({ error: "Non autorisé" });
      if (mission.status !== "pending_acceptance") {
        return res.status(400).json({ error: "La prestation n'est plus en attente d'acceptation" });
      }
      if (!mission.acceptance_deadline || new Date(mission.acceptance_deadline).getTime() > Date.now()) {
        return res.status(400).json({ error: "Le délai d'acceptation n'est pas écoulé" });
      }

      // Prestation affectée par la plateforme : l'absence de réponse fait passer au
      // candidat suivant, comme un refus. Le client n'a désigné personne et sa
      // commande tient toujours — la rembourser reviendrait à l'annuler pour une
      // indisponibilité qui ne le concerne pas.
      let cascadeTimeout = null;
      if (affecteeParLaPlateforme(mission)) {
        cascadeTimeout = await affecterCandidatSuivant(mission, SUPABASE_URL, headers, "expiree");
        console.log(`[acceptance_timeout] délai dépassé sur prestation affectée ${mission_id} → ${cascadeTimeout.mode}`);
        return res.status(200).json({ success: true, cascade: cascadeTimeout.mode });
      }

      // Filtre sur le statut : évite d'écraser une acceptation concurrente
      const patchRes = await fetch(`${SUPABASE_URL}/rest/v1/missions?id=eq.${mission_id}&status=eq.pending_acceptance`, {
        method: "PATCH",
        headers: { ...headers, "Prefer": "return=representation" },
        body: JSON.stringify({ status: "refused" }),
      });
      const patched = await patchRes.json().catch(() => []);
      if (!Array.isArray(patched) || patched.length === 0) {
        return res.status(409).json({ error: "Prestation déjà traitée" });
      }

      // Le client a payé et personne n'a accepté : remboursement intégral.
      const rembTimeout = await rembourserPrestation(mission, SUPABASE_URL, headers, "delai-expire");
      if (!rembTimeout.ok) await remettreARembourser(mission_id, SUPABASE_URL, headers, "acceptance_timeout");

      let prestaName = "Le prestataire";
      if (mission.prestataire_id) {
        try {
          const ur = await fetch(`${SUPABASE_URL}/auth/v1/admin/users/${mission.prestataire_id}`, { headers });
          const ud = await ur.json();
          if (ud?.user_metadata?.prenom) prestaName = ud.user_metadata.prenom;
        } catch (e) {
          console.error("[acceptance_timeout] lecture du prénom prestataire échouée :", e.message);
        }
      }

      await notifier({
          user_id: mission.client_id,
          type:    "prestation",
          title:   "Prestation non confirmée",
          body:    `${prestaName} n'a pas répondu dans le délai imparti.${rembTimeout.ok ? " Votre paiement a été intégralement remboursé." : " Notre équipe procède au remboursement."} Vous pouvez choisir un autre prestataire.`,
        }, SUPABASE_URL, headers).catch(e => console.error("[acceptance_timeout] insertion notification échouée :", e.message));

      return res.status(200).json({ success: true });
    }

    if (action === "reject") {
      const caller = await verifyUser(req, SUPABASE_URL, SERVICE_ROLE_KEY);
      if (!caller) return res.status(401).json({ error: "Non authentifié" });
      const { candidature_id } = payload;
      if (!candidature_id) return res.status(400).json({ error: "candidature_id requis" });
      if (!isUuid(candidature_id)) return res.status(400).json({ error: "candidature_id invalide" });

      // Verify the caller owns the mission associated with this candidature
      const cRes = await fetch(`${SUPABASE_URL}/rest/v1/candidatures?id=eq.${candidature_id}&select=mission_id`, { headers });
      const cData = await cRes.json();
      const cand = Array.isArray(cData) && cData[0];
      if (!cand) return res.status(404).json({ error: "Candidature introuvable" });
      const mRes = await fetch(`${SUPABASE_URL}/rest/v1/missions?id=eq.${cand.mission_id}&select=client_id`, { headers });
      const mData = await mRes.json();
      const mission = Array.isArray(mData) && mData[0];
      if (!mission || mission.client_id !== caller.id) return res.status(403).json({ error: "Non autorisé" });

      await fetch(`${SUPABASE_URL}/rest/v1/candidatures?id=eq.${candidature_id}`, {
        method: "PATCH",
        headers: { ...headers, "Prefer": "return=minimal" },
        body: JSON.stringify({ status: "rejected" }),
      });
      return res.status(200).json({ success: true });
    }

    // Ancien désistement du prestataire, retiré le 01/10/2026 (audit
    // « prestations »). Aucun écran ne l'appelait, mais il restait ouvert à un
    // appel direct, avec ses propres règles : une prestation payée passait
    // « à remplacer » en gardant l'argent du client — contre la décision
    // d'Alexandre du 30/09/2026 (annuler et rembourser) —, sans vérifier que la
    // fin avait déjà été confirmée ni que la prestation était terminée. Le seul
    // chemin est `presta_cancel`.
    if (action === "cancel_prestataire") {
      return res.status(410).json({ code: "utiliser_presta_cancel", error: "Cette action n'existe plus. Utilisez « Annuler » depuis votre espace." });
    }

    if (action === "close") {
      const caller = await verifyUser(req, SUPABASE_URL, SERVICE_ROLE_KEY);
      if (!caller) return res.status(401).json({ error: "Non authentifié" });
      const { mission_id } = payload;
      if (!mission_id) return res.status(400).json({ error: "mission_id requis" });
      if (!isUuid(mission_id)) return res.status(400).json({ error: "mission_id invalide" });

      const mRes = await fetch(`${SUPABASE_URL}/rest/v1/missions?id=eq.${mission_id}&select=client_id,status,stripe_payment_intent`, { headers });
      const mData = await mRes.json();
      const mission = Array.isArray(mData) && mData[0];
      if (!mission || mission.client_id !== caller.id) return res.status(403).json({ error: "Non autorisé" });
      if (!["open", "rejected", "refused", "closed"].includes(mission.status)) {
        return res.status(400).json({ error: "Utilisez l'annulation pour clore une prestation en cours" });
      }
      // Une demande ouverte peut être PAYÉE : une prestation affectée par la
      // plateforme que personne n'a acceptée repart en diffusion avec le paiement
      // conservé. La « clôturer » la fermait sans rien rembourser — le client
      // perdait son argent (audit « prestations », 01/10/2026). Seule
      // l'annulation rembourse : on y renvoie. Les refusées, elles, ont déjà été
      // remboursées au refus.
      if (mission.status === "open" && mission.stripe_payment_intent) {
        return res.status(409).json({ code: "demande_payee", error: "Cette demande est payée : utilisez « Annuler la prestation », qui vous rembourse." });
      }

      // Le filtre reprend la condition ci-dessus : une demande ouverte payée
      // entre la lecture et l'écriture n'est pas fermée.
      const patchRes = await fetch(`${SUPABASE_URL}/rest/v1/missions?id=eq.${mission_id}&or=(status.in.(rejected,refused),and(status.eq.open,stripe_payment_intent.is.null))`, {
        method: "PATCH",
        headers: { ...headers, "Prefer": "return=representation", "Accept": "application/json" },
        body: JSON.stringify({ status: "closed" }),
      });
      if (!patchRes.ok) {
        const errText = await patchRes.text().catch(() => "");
        console.error("[close] Supabase PATCH failed:", patchRes.status, errText);
        return res.status(500).json({ error: "Erreur lors de la fermeture — réessayez" });
      }
      const updated = await patchRes.json().catch(() => []);
      if (!Array.isArray(updated) || updated.length === 0) {
        return res.status(409).json({ error: "La prestation n'a pas pu être fermée — statut inattendu, rechargez et réessayez." });
      }
      // Rejeter toutes les candidatures liées (évite les faux espoirs chez les prestataires)
      await fetch(`${SUPABASE_URL}/rest/v1/candidatures?mission_id=eq.${mission_id}&status=in.(pending,accepted)`, {
        method: "PATCH",
        headers: { ...headers, "Prefer": "return=minimal" },
        body: JSON.stringify({ status: "rejected" }),
      }).catch(e => console.error("[missions/close] échec ignoré :", e?.message));
      return res.status(200).json({ success: true });
    }

    if (action === "broadcast") {
      const caller = await verifyUser(req, SUPABASE_URL, SERVICE_ROLE_KEY);
      if (!caller) return res.status(401).json({ error: "Non authentifié" });
      const { mission_id, sector } = payload;
      if (!mission_id) return res.status(400).json({ error: "mission_id requis" });
      console.log("[broadcast] mission_id:", mission_id, "sector:", sector);

      // Verify caller owns this mission
      const ownerCheck = await fetch(`${SUPABASE_URL}/rest/v1/missions?id=eq.${mission_id}&client_id=eq.${caller.id}&select=id&limit=1`, { headers });
      const ownerData = await ownerCheck.json();
      if (!Array.isArray(ownerData) || ownerData.length === 0) return res.status(403).json({ error: "Non autorisé" });

      // Fetch mission details (S-06: inclure broadcast_sent_at pour limiter la fréquence)
      const mr = await fetch(
        `${SUPABASE_URL}/rest/v1/missions?id=eq.${mission_id}&select=sector,metier,date,hours,ville,broadcast_sent_at`,
        { headers }
      );
      const missions = await mr.json();
      const mission = Array.isArray(missions) && missions[0];

      // S-06: prevent duplicate broadcasts within 1 hour
      if (mission?.broadcast_sent_at) {
        const lastBroadcastMs = new Date(mission.broadcast_sent_at).getTime();
        if (!isNaN(lastBroadcastMs) && Date.now() - lastBroadcastMs < 60 * 60 * 1000) {
          return res.status(429).json({ error: "Broadcast déjà envoyé il y a moins d'une heure" });
        }
      }
      console.log("[broadcast] mission found:", !!mission);

      // Fetch all approved prestataires
      const pr = await fetch(
        // Seuls ceux qui peuvent se proposer : validés ET accès ouvert (list_open,
        // candidater). Prévenir les autres, c'était leur montrer une demande
        // qu'ils ne voient ni ne peuvent prendre.
        `${SUPABASE_URL}/rest/v1/profiles?role=eq.prestataire&status=eq.approved&missions_enabled=is.true&select=id`,
        { headers }
      );
      const profiles = await pr.json();
      console.log("[broadcast] approved prestataires count:", Array.isArray(profiles) ? profiles.length : profiles);

      // Fetch all auth users avec pagination (évite OOM sur 10k+ users)
      const userMetaMap = {};
      let broadcastPage = 1;
      while (true) {
        const batchRes = await fetch(`${SUPABASE_URL}/auth/v1/admin/users?per_page=1000&page=${broadcastPage}`, { headers });
        const batchData = await batchRes.json().catch(() => ({}));
        const batch = batchData.users || [];
        for (const u of batch) userMetaMap[u.id] = u;
        if (batch.length < 1000) break;
        broadcastPage++;
      }

      // Fetch all push subscriptions for quick lookup
      // Lecture complète (api/_lignes.js) : au-delà de 1 000 abonnements, les
      // téléphones suivants ne recevaient pas la notification (08/10/2026).
      const allSubs = await lireTout(`${SUPABASE_URL}/rest/v1/push_subscriptions?select=id,user_id,endpoint,p256dh,auth`, headers)
        .catch(e => { console.error("[diffusion] abonnements push illisibles :", e.message); return []; });
      const subsByUser = {};
      if (Array.isArray(allSubs)) {
        for (const s of allSubs) {
          if (!subsByUser[s.user_id]) subsByUser[s.user_id] = [];
          subsByUser[s.user_id].push(s);
        }
      }

      const pushTitle = "🔔 Nouvelle prestation disponible";
      const pushBody  = `${mission?.metier || sector || "Prestation"} · ${mission?.date || ""} · ${mission?.ville || ""} (${mission?.hours || ""}h)`;

      // Geocode mission ville once for distance filtering (best-effort, non-blocking)
      const missionCoords = await geocodeFR(mission?.ville).catch(() => null);

      let notified = 0;
      const proposes = [];
      // Métier réglementé : on ne prévient que ceux dont le titre est vérifié.
      const justifsNotif = mission?.metier && Array.isArray(profiles)
        ? await justificatifsDe(profiles.map(p => p.id), SUPABASE_URL, headers) : new Map();
      if (Array.isArray(profiles)) {
        const chunks = [];
        for (let i = 0; i < profiles.length; i += 20) chunks.push(profiles.slice(i, i + 20));
        for (const chunk of chunks) {
          await Promise.all(chunk.map(async (p) => {
            try {
              const ud = userMetaMap[p.id] || {};
              const meta = ud.user_metadata || {};
              // Secteur principal OU secondaire, et métier : les mêmes critères que
              // list_open. Seul le premier secteur déclaré était regardé.
              const secteursP = secteursDuProfil(meta);
              if (sector && secteursP.length && !secteursP.includes(String(sector))) return;
              const metiersP = [meta.metier, ...(Array.isArray(meta.metiers_list) ? meta.metiers_list.map(x => x?.metier || x) : [])]
                .filter(Boolean).map(x => String(x).toLowerCase());
              if (mission?.metier && metiersP.length && !metiersP.includes(String(mission.metier).toLowerCase())) return;
              if (!habiliteDans(justifsNotif, p.id, mission?.metier)) return;

              // Geo filter: respect prestataire's zone_km (rayon d'intervention)
              const zoneKm = Number(meta.zone_km) || 50; // default 50 km
              if (missionCoords) {
                const prestaLocation = meta.ville || meta.code_postal;
                if (prestaLocation) {
                  const prestaCoords = await geocodeFR(prestaLocation).catch(() => null);
                  if (prestaCoords) {
                    const dist = haversineKm(missionCoords.lat, missionCoords.lon, prestaCoords.lat, prestaCoords.lon);
                    if (dist > zoneKm) {
                      console.log(`[broadcast] prestataire ${p.id} hors zone (${Math.round(dist)}km > ${zoneKm}km) — skipped`);
                      return;
                    }
                  }
                }
              }

              // Notée au registre : la diffusion est une proposition, qu'il s'y
              // propose ou non (garantie « mois sans proposition », 04/11/2026).
              // Écrite en une fois par lot de 20 : une écriture par prestataire
              // allongeait la diffusion d'autant (relecture du 05/11/2026), et une
              // seule à la fin perdait tout le registre si la fonction était
              // coupée en route — or le prestataire, lui, a bien été prévenu
              // (relecture du 06/11/2026).
              proposes.push(p.id);

              // In-app notification
              await notifier({
                  user_id: p.id,
                  type: "mission",
                  title: pushTitle,
                  body: `${pushBody}. Si vous êtes disponible, proposez-vous depuis l'onglet Prestations.`,
                }, SUPABASE_URL, headers);

              console.log("[broadcast] in-app notification sent");

              // Email Resend (quand app fermée)
              const RESEND_KEY_B = (process.env.RESEND_API_KEY || "").replace(/\s/g, "");
              const RESEND_FROM_B = process.env.RESEND_FROM || "ALANE <no-reply@alane.fr>";
              if (RESEND_KEY_B && ud.email) {
                const missionLabel = mission?.metier || sector || "Prestation";
                await fetch("https://api.resend.com/emails", {
                  method: "POST",
                  headers: { "Authorization": `Bearer ${RESEND_KEY_B}`, "Content-Type": "application/json" },
                  body: resendBody({
                    from: RESEND_FROM_B,
                    to: [ud.email],
                    subject: `🔔 Nouvelle prestation disponible : ${missionLabel}`,
                    html: `<div style="font-family:sans-serif;max-width:480px;margin:0 auto;padding:24px">
                      <h2 style="color:#4F46E5">Nouvelle prestation ALANE</h2>
                      <p>Une nouvelle prestation correspond à votre profil :</p>
                      <div style="background:#f5f5f5;border-left:4px solid #4F46E5;padding:12px 16px;margin:16px 0;border-radius:4px">
                        <strong>${esc(missionLabel)}</strong><br/>
                        📅 ${esc(mission?.date || "Date à confirmer")}<br/>
                        📍 ${esc(mission?.ville || "Ville à confirmer")}<br/>
                        ⏱ ${esc(String(mission?.hours || "?"))}h
                      </div>
                      <p>Connectez-vous à ALANE pour vous positionner.</p>
                      <p style="margin-top:24px;color:#888;font-size:12px">L'équipe ALANE · <a href="https://www.alane.fr" style="color:#7C6FE0;text-decoration:none;">www.alane.fr</a></p>
                    </div>`,
                  }),
                }).catch(e => console.error("[missions/broadcast] échec ignoré :", e?.message));
              }

              // SMS Brevo (si numéro dispo et clé configurée)
              const BREVO_KEY = (process.env.BREVO_API_KEY || "").replace(/\s/g, "");
              const phone = meta.telephone;
              console.log("[broadcast] SMS check - BREVO_KEY:", !!BREVO_KEY, "hasPhone:", !!phone);
              if (BREVO_KEY && phone) {
                const digits = phone.replace(/\D/g, "");
                const e164 = digits.startsWith("0") ? "33" + digits.slice(1) : digits.startsWith("33") ? digits : null;
                if (e164) {
                  const smsText = smsClean(`ALANE - Nouvelle prestation : ${mission?.metier || sector || "Prestation"} le ${mission?.date || "?"} a ${mission?.ville || "?"} (${mission?.hours || "?"}h). Connectez-vous pour vous positionner. — alane.fr`);
                  console.log("[broadcast] sending SMS");
                  await fetch("https://api.brevo.com/v3/transactionalSMS/sms", {
                    method: "POST",
                    headers: { "api-key": BREVO_KEY, "Content-Type": "application/json" },
                    body: JSON.stringify({ sender: "ALANE", recipient: e164, content: smsText }),
                  }).then(r => r.json()).then(d => console.log("[broadcast] SMS response:", JSON.stringify(d))).catch(e => console.log("[broadcast] SMS error:", e.message));
                }
              }

              // Web push
              const subs = subsByUser[p.id];
              if (subs?.length) {
                await Promise.all(subs.map(async s => {
                  const status = await sendWebPush(s, { title: pushTitle, body: pushBody, url: "/" });
                  if (status === 410) {
                    await fetch(`${SUPABASE_URL}/rest/v1/push_subscriptions?user_id=eq.${p.id}&endpoint=eq.${encodeURIComponent(s.endpoint)}`, { method: "DELETE", headers }).catch(e => console.error("[missions/broadcast] échec ignoré :", e?.message));
                  }
                }));
              }

              notified++;
            } catch (e) { console.error("[missions] diffusion à un prestataire échouée :", e.message); }
          }));
          await noterPropositions({ supabaseUrl: SUPABASE_URL, headers, prestataireIds: proposes.splice(0), missionId: mission_id, canal: "diffusion" });
        }
      }

      // S-06: stamp broadcast_sent_at to prevent duplicate sends within 1h
      await fetch(`${SUPABASE_URL}/rest/v1/missions?id=eq.${mission_id}`, {
        method: "PATCH",
        headers: { ...headers, "Prefer": "return=minimal" },
        body: JSON.stringify({ broadcast_sent_at: new Date().toISOString() }),
      }).catch(e => console.error("[missions/broadcast] échec ignoré :", e?.message));

      return res.status(200).json({ success: true, notified });
    }

    if (action === "push_subscribe" || action === "push_unsubscribe") {
      const caller = await verifyUser(req, SUPABASE_URL, SERVICE_ROLE_KEY);
      if (!caller) return res.status(401).json({ error: "Non authentifié" });
      const { subscription } = payload;
      if (action === "push_subscribe") {
        if (!subscription?.endpoint || !subscription?.keys?.p256dh || !subscription?.keys?.auth) {
          return res.status(400).json({ error: "Subscription invalide" });
        }
        // Seuls les services de notification des navigateurs (api/_push.js).
        // Toute adresse en https était acceptée, et le serveur y envoyait
        // ensuite chaque notification du compte (14/10/2026).
        if (!serviceDeNotificationReconnu(subscription.endpoint)) {
          console.error("[push_subscribe] service de notification non reconnu :", serviceDe(subscription.endpoint));
          return res.status(400).json({ error: "Service de notification non reconnu" });
        }
        // UN APPAREIL N'APPARTIENT QU'À UN COMPTE À LA FOIS.
        //
        // L'abonnement (`endpoint`) identifie une installation du site dans un
        // navigateur, pas une personne. Quand quelqu'un se déconnecte et
        // rouvre l'application avec un autre compte, le même endpoint est
        // réenregistré sous le nouveau compte — et l'ancienne ligne restait.
        //
        // L'appareil recevait alors les notifications des DEUX comptes : le nom
        // d'un client, le montant d'une prestation, une adresse d'intervention
        // partaient sur un téléphone qui ne devait plus rien recevoir. C'est une
        // fuite de données personnelles, pas un simple doublon.
        //
        // Le nettoyage précède l'insertion : si l'insertion échouait après, on
        // aurait retiré un abonnement sans en poser de nouveau — le téléphone
        // serait muet, ce qui est gênant mais jamais indiscret.
        await fetch(
          `${SUPABASE_URL}/rest/v1/push_subscriptions?endpoint=eq.${encodeURIComponent(subscription.endpoint)}&user_id=neq.${caller.id}`,
          { method: "DELETE", headers }
        ).catch(e => console.error("[push] anciens abonnements non retirés :", e.message));

        // Le résultat est lu (14/10/2026) : un refus de la base répondait
        // « success » quand même, et l'écran annonçait des notifications
        // activées qu'aucun envoi n'atteindrait.
        // `on_conflict` : sans lui, la fusion portait sur l'identifiant, et le
        // même appareil réenregistré heurtait l'unicité (user_id, endpoint).
        const ins = await fetch(`${SUPABASE_URL}/rest/v1/push_subscriptions?on_conflict=user_id,endpoint`, {
          method: "POST",
          headers: { ...headers, "Prefer": "resolution=merge-duplicates,return=minimal" },
          body: JSON.stringify({ user_id: caller.id, endpoint: subscription.endpoint, p256dh: subscription.keys.p256dh, auth: subscription.keys.auth }),
        });
        if (!ins.ok) {
          console.error(`[push] abonnement non enregistré (${ins.status}) :`, (await ins.text().catch(() => "")).slice(0, 200));
          return res.status(502).json({ error: "Abonnement aux notifications non enregistré" });
        }
      } else {
        if (!subscription?.endpoint) return res.status(400).json({ error: "Endpoint manquant" });
        await fetch(`${SUPABASE_URL}/rest/v1/push_subscriptions?user_id=eq.${caller.id}&endpoint=eq.${encodeURIComponent(subscription.endpoint)}`, { method: "DELETE", headers });
      }
      return res.status(200).json({ success: true });
    }

    // ── Notification de test (Réglages, 14/10/2026) ──────────────────────
    //
    // Écrit à tous les appareils du compte appelant — à eux seuls — et rend ce
    // que chaque service de notification a répondu. Sans ce bouton, personne ne
    // pouvait savoir si son téléphone recevait : une notification qui n'arrive
    // pas ne prévient de rien. Le départ attend cinq secondes, le temps de
    // quitter l'application : un téléphone n'affiche pas toujours une
    // notification de l'application ouverte devant soi.
    if (action === "push_test") {
      const caller = await verifyUser(req, SUPABASE_URL, SERVICE_ROLE_KEY);
      if (!caller) return res.status(401).json({ error: "Non authentifié" });
      await new Promise(r => setTimeout(r, DELAI_NOTIFICATION_TEST_MS));
      const bilan = await sendPushToUser(caller.id, {
        title: "🔔 Notification de test",
        body: "Les notifications ALANE arrivent bien sur cet appareil.",
        url: "/",
        tag: "alane-test",
      }, SUPABASE_URL, headers);
      if (bilan.illisible) return res.status(502).json({ error: "Vos appareils n'ont pas pu être lus, réessayez" });
      const { appareils, acceptes, expires, echecs } = bilan;
      return res.status(200).json({ success: true, appareils, acceptes, expires, echecs });
    }

    // ── Envoi d'un message ────────────────────────────────────────────
    //
    // L'insertion se faisait DEPUIS LE NAVIGATEUR, et c'est lui qui choisissait
    // `conversation_key` et `sender_tag`. Or ces deux valeurs sont la seule
    // chose qui rattache un message à une conversation et à son auteur : la
    // messagerie n'a pas de modèle de participants, les règles de sécurité
    // elles-mêmes lisent la chaîne de caractères.
    //
    // Le serveur les dérive désormais de la prestation partagée, comme
    // `chat_notify` vérifiait déjà le droit d'écrire. Le navigateur n'envoie
    // plus que le destinataire et le texte.
    //
    // Depuis le 28/09/2026, le message porte ses deux participants en colonnes
    // (`client_id`, `prestataire_id`) : la lecture ne cherche plus un
    // identifiant dans une chaîne (migration
    // 2026-09-28_messagerie_participants_explicites.sql). La clé reste écrite,
    // pour les messages et abonnements antérieurs.
    if (action === "envoyer_message") {
      const caller = await verifyUser(req, SUPABASE_URL, SERVICE_ROLE_KEY);
      if (!caller) return res.status(401).json({ error: "Non authentifié" });
      const { recipient_id, content } = payload;
      if (!recipient_id || !isUuid(recipient_id)) return res.status(400).json({ error: "Destinataire invalide" });
      if (recipient_id === caller.id) return res.status(400).json({ error: "Destinataire invalide" });
      const texte = String(content || "").trim();
      if (!texte) return res.status(400).json({ error: "Message vide" });
      if (texte.length > 4000) return res.status(400).json({ error: "Message trop long (4000 caractères maximum)." });

      // Même contrôle que `chat_notify` : il faut une prestation en commun.
      const partagee = await fetch(
        `${SUPABASE_URL}/rest/v1/missions?or=(and(client_id.eq.${caller.id},prestataire_id.eq.${recipient_id}),and(client_id.eq.${recipient_id},prestataire_id.eq.${caller.id}))&status=in.(open,pending_acceptance,assigned)&select=client_id,prestataire_id&limit=1`,
        { headers }
      );
      const lignesPartage = await partagee.json().catch(() => []);
      const lien = Array.isArray(lignesPartage) && lignesPartage[0];
      if (!lien) return res.status(403).json({ error: "Aucune prestation en cours avec ce contact." });

      // La clé et le tag viennent de la prestation, jamais de l'appelant.
      const cle = `prov${lien.prestataire_id}-user${lien.client_id}`;
      const tag = caller.id === lien.client_id ? "client" : "prestataire";

      const ins = await fetch(`${SUPABASE_URL}/rest/v1/messages`, {
        method: "POST",
        headers: { ...headers, "Prefer": "return=representation" },
        body: JSON.stringify({
          conversation_key: cle, sender_id: caller.id, sender_tag: tag, content: texte,
          client_id: lien.client_id, prestataire_id: lien.prestataire_id,
        }),
      }).catch(e => { console.error("[message] insertion impossible :", e.message); return null; });
      const lignesMsg = ins ? await ins.json().catch(() => []) : null;
      if (!ins || !ins.ok || !Array.isArray(lignesMsg) || lignesMsg.length === 0) {
        console.error(`[message] refus d'insertion (${ins?.status}) : ${JSON.stringify(lignesMsg).slice(0, 200)}`);
        return res.status(500).json({ error: "Votre message n'a pas pu être envoyé. Réessayez." });
      }

      // Modération (02/11/2026) : un message qui parle de services à caractère
      // sexuel ouvre un ticket au back-office. Rien n'est bloqué : la décision
      // reste humaine (api/_moderation.js).
      const motsMsg = motsSuspects(texte);
      if (motsMsg.length) {
        await signalerAuBackOffice({ supabaseUrl: SUPABASE_URL, headers, userId: caller.id, origine: "Message", texte, mots: motsMsg });
      }

      // ── Le destinataire est prévenu ICI, depuis le message enregistré ──
      //
      // Décision D5 d'Alexandre (14/10/2026), api/_messagerie.js. La notification
      // partait d'un second appel (`chat_notify`), auquel le navigateur donnait
      // le nom et le texte : ALANE envoyait par e-mail et SMS, à son nom, un texte
      // libre, sans limite. Désormais l'expéditeur vient de son profil, l'e-mail
      // cite le message enregistré, le SMS ne contient aucun texte libre, et
      // e-mail comme SMS sont plafonnés. Le message est enregistré quoi qu'il
      // arrive : un échec de notification est journalisé, il n'annule rien.
      const nouveau = lignesMsg[0];
      try {
        // Les messages de l'expéditeur des dernières 24 h : la règle d'alerte s'y
        // rejoue (api/_messagerie.js). Le seul message précédent ne disait pas si
        // une alerte était partie.
        const envoyeMs = Date.parse(nouveau.created_at);
        const depuis = new Date((Number.isFinite(envoyeMs) ? envoyeMs : Date.now()) - DELAI_NON_LU_MS).toISOString();
        const [rProfil, rPrecedent, rDest] = await Promise.all([
          fetch(`${SUPABASE_URL}/rest/v1/profiles?id=eq.${caller.id}&select=prenom,nom`, { headers }),
          fetch(`${SUPABASE_URL}/rest/v1/messages?conversation_key=eq.${encodeURIComponent(cle)}&sender_id=eq.${caller.id}`
            + `&created_at=gte.${encodeURIComponent(depuis)}&created_at=lt.${encodeURIComponent(nouveau.created_at)}`
            + `&limit=${HISTORIQUE_MAX}&order=created_at.asc&select=created_at,lu_at`, { headers }),
          fetch(`${SUPABASE_URL}/auth/v1/admin/users/${recipient_id}`, { headers }),
        ]);
        const profils = rProfil.ok ? await rProfil.json().catch(() => null) : null;
        if (!Array.isArray(profils)) console.error(`[message] profil de l'expéditeur illisible (${rProfil.status}) — nom générique`);
        const nom = nomExpediteur(Array.isArray(profils) ? profils[0] : null, tag);

        await notifier({
          user_id: recipient_id,
          type: "system",
          title: `💬 Nouveau message de ${nom}`,
          body: texte.slice(0, 100),
          ref_id: caller.id,
        }, SUPABASE_URL, headers);

        const precedents = rPrecedent.ok ? await rPrecedent.json().catch(() => null) : null;
        if (!Array.isArray(precedents)) {
          // Sans l'historique, on ne sait pas si le destinataire vient d'être
          // prévenu : le plafond l'emporte, ni e-mail ni SMS.
          console.error(`[message] historique illisible (${rPrecedent.status}) — ni e-mail ni SMS pour ${nouveau.id}`);
        } else if (precedents.length >= HISTORIQUE_MAX) {
          console.warn(`[message] ${precedents.length} messages en 24 h de ${caller.id} — ni e-mail ni SMS pour ${nouveau.id}`);
        } else if (alerteExterieureDue(precedents, Number.isFinite(envoyeMs) ? envoyeMs : Date.now())) {
          const dest = rDest.ok ? await rDest.json().catch(() => ({})) : {};
          if (!rDest.ok) console.error(`[message] destinataire illisible (${rDest.status}) — ni e-mail ni SMS pour ${nouveau.id}`);
          const RESEND_KEY = (process.env.RESEND_API_KEY || "").replace(/\s/g, "");
          const RESEND_FROM = process.env.RESEND_FROM || "ALANE <no-reply@alane.fr>";
          // L'e-mail et le SMS partent ensemble : l'un après l'autre, l'expéditeur
          // attendait les deux services avant de voir son message envoyé.
          const envois = [];
          if (RESEND_KEY && dest.email) envois.push((async () => {
            const extrait = texte.length > 500 ? `${texte.slice(0, 500)}…` : texte;
            const er = await fetch("https://api.resend.com/emails", {
              method: "POST",
              headers: { "Authorization": `Bearer ${RESEND_KEY}`, "Content-Type": "application/json" },
              body: resendBody({
                from: RESEND_FROM,
                to: [dest.email],
                subject: `💬 Nouveau message de ${nom}`,
                html: `<div style="font-family:sans-serif;max-width:480px;margin:0 auto;padding:24px">
                  <h2 style="color:#4F46E5">Nouveau message ALANE</h2>
                  <p><strong>${esc(nom)}</strong> vous a envoyé un message :</p>
                  <div style="background:#f5f5f5;border-left:4px solid #4F46E5;padding:12px 16px;margin:16px 0;border-radius:4px;white-space:pre-wrap">${esc(extrait)}</div>
                  <p>Connectez-vous à ALANE pour répondre.</p>
                  <p style="margin-top:24px;color:#888;font-size:12px">L'équipe ALANE · <a href="https://www.alane.fr" style="color:#7C6FE0;text-decoration:none;">www.alane.fr</a></p>
                </div>`,
              }),
            }).catch(e => { console.error("[message] e-mail non envoyé :", e.message); return null; });
            if (er && !er.ok) console.error(`[message] e-mail refusé par Resend (${er.status}) pour ${nouveau.id}`);
          })());
          const BREVO_KEY = (process.env.BREVO_API_KEY || "").replace(/\s/g, "");
          const telephone = dest.user_metadata?.telephone;
          if (BREVO_KEY && telephone) {
            const chiffres = String(telephone).replace(/\D/g, "");
            const e164 = chiffres.startsWith("0") ? "33" + chiffres.slice(1) : chiffres.startsWith("33") ? chiffres : null;
            if (e164) envois.push((async () => {
              const sr = await fetch("https://api.brevo.com/v3/transactionalSMS/sms", {
                method: "POST",
                headers: { "api-key": BREVO_KEY, "Content-Type": "application/json" },
                body: JSON.stringify({ sender: "ALANE", recipient: e164, content: smsClean(texteSmsMessage(nom)) }),
              }).catch(e => { console.error("[message] SMS non envoyé :", e.message); return null; });
              if (sr && !sr.ok) console.error(`[message] SMS refusé par Brevo (${sr.status}) pour ${nouveau.id}`);
            })());
          }
          await Promise.all(envois);
        }
      } catch (e) {
        console.error(`[message] destinataire non prévenu pour ${nouveau.id} :`, e.message);
      }

      return res.status(200).json({ success: true, message: nouveau });
    }

    // ── « Lu » : le destinataire a ouvert la conversation ─────────────
    //
    // Le non-lu vivait dans le navigateur (un horodatage en localStorage) :
    // propre à l'appareil, et ouvrir UNE conversation effaçait le badge de
    // toutes. Il est désormais porté par le message (`lu_at`), et seul le
    // destinataire peut le poser — jamais sur ses propres messages.
    if (action === "marquer_messages_lus") {
      const caller = await verifyUser(req, SUPABASE_URL, SERVICE_ROLE_KEY);
      if (!caller) return res.status(401).json({ error: "Non authentifié" });
      const { interlocuteur_id } = payload;
      if (!interlocuteur_id || !isUuid(interlocuteur_id) || interlocuteur_id === caller.id) {
        return res.status(400).json({ error: "Interlocuteur invalide" });
      }
      const r = await fetch(
        `${SUPABASE_URL}/rest/v1/messages?sender_id=eq.${interlocuteur_id}&lu_at=is.null`
        + `&or=(and(client_id.eq.${caller.id},prestataire_id.eq.${interlocuteur_id}),and(client_id.eq.${interlocuteur_id},prestataire_id.eq.${caller.id}))`,
        {
          method: "PATCH", headers: { ...headers, "Prefer": "return=representation" },
          body: JSON.stringify({ lu_at: new Date().toISOString() }),
        }
      );
      const lus = await r.json().catch(() => null);
      if (!r.ok || !Array.isArray(lus)) {
        console.error(`[message] « lu » non enregistré pour ${caller.id} (${r.status}) : ${JSON.stringify(lus || {}).slice(0, 200)}`);
        return res.status(500).json({ error: "Lecture non enregistrée." });
      }
      return res.status(200).json({ success: true, lus: lus.length });
    }

    // ── `chat_notify` : remplacée par `envoyer_message` (décision D5) ─────
    //
    // Le navigateur y donnait le nom de l'expéditeur et le texte, qu'ALANE
    // envoyait par e-mail et SMS à son nom, sans lien avec un message enregistré
    // ni limite : un SMS « ALANE » au texte de son choix, autant de fois que
    // voulu (étude d'octobre 2026). Le destinataire est désormais prévenu à
    // l'enregistrement du message. L'action reste acceptée, sans rien envoyer,
    // pour les onglets encore ouverts sur une version antérieure de
    // l'application : ils l'appellent juste après `envoyer_message`, qui a déjà
    // prévenu.
    if (action === "chat_notify") {
      const caller = await verifyUser(req, SUPABASE_URL, SERVICE_ROLE_KEY);
      if (!caller) return res.status(401).json({ error: "Non authentifié" });
      return res.status(200).json({ success: true });
    }

    if (action === "update_position") {
      const caller = await verifyUser(req, SUPABASE_URL, SERVICE_ROLE_KEY);
      if (!caller) return res.status(401).json({ error: "Non authentifié" });
      const { mission_id, lat, lng } = payload;
      if (!mission_id || lat == null || lng == null) return res.status(400).json({ error: "mission_id, lat, lng requis" });
      const latN = Number(lat); const lngN = Number(lng);
      if (isNaN(latN) || isNaN(lngN) || latN < -90 || latN > 90 || lngN < -180 || lngN > 180) {
        return res.status(400).json({ error: "Coordonnées GPS invalides" });
      }
      const prestataire_id = caller.id;

      // La position n'est enregistrée que dans la fenêtre de la prestation.
      //
      // Rien ne la bornait : un prestataire qui activait le partage la veille
      // diffusait sa position en direct pendant des heures — donc, la plupart
      // du temps, son domicile. La fenêtre d'une heure qui existait plus bas ne
      // gouvernait que la notification « en route », pas le partage lui-même.
      //
      // Le contrôle est ici, au moment de l'écriture : ne rien stocker vaut
      // mieux que stocker puis filtrer à la lecture, car ce qui n'est pas
      // enregistré ne peut pas fuir.
      const posMissionRes = await fetch(
        `${SUPABASE_URL}/rest/v1/missions?id=eq.${mission_id}`
        + `&select=id,client_id,prestataire_id,status,date,heure_debut,hours,actual_hours,started_at,metier,ville&limit=1`,
        { headers }
      );
      const posMission = (await posMissionRes.json().catch(() => []))[0];
      if (!posMission) return res.status(404).json({ error: "Prestation introuvable" });
      if (posMission.prestataire_id !== prestataire_id) {
        return res.status(403).json({ error: "Non autorisé" });
      }
      if (!["assigned", "pending_acceptance"].includes(posMission.status)) {
        return res.status(409).json({ error: "Cette prestation n'est plus en cours." });
      }
      const fenetrePos = fenetrePartagePosition(posMission);
      if (!fenetrePos.ouverte) {
        const quand = fenetrePos.debut
          ? new Date(fenetrePos.debut).toLocaleString("fr-FR", { dateStyle: "long", timeStyle: "short", timeZone: "Europe/Paris" })
          : null;
        return res.status(403).json({
          error: fenetrePos.raison === "trop_tot"
            ? `Le partage de position s'ouvre une heure avant le début de la prestation${quand ? `, soit le ${quand}` : ""}. Votre position n'est pas enregistrée avant.`
            : fenetrePos.raison === "trop_tard"
              ? "La prestation est terminée : le partage de position est clos."
              : "L'horaire de cette prestation est incomplet, le partage de position est indisponible.",
        });
      }

      // Check if this is the first position update (to send "en route" push)
      const existingRes = await fetch(
        `${SUPABASE_URL}/rest/v1/tracking_positions?mission_id=eq.${mission_id}&prestataire_id=eq.${prestataire_id}&select=id&limit=1`,
        { headers }
      );
      const existing = await existingRes.json().catch(() => []);
      const isFirstUpdate = !Array.isArray(existing) || existing.length === 0;

      // Upsert position (use mission_id as unique key per prestataire)
      await fetch(`${SUPABASE_URL}/rest/v1/tracking_positions?on_conflict=mission_id,prestataire_id`, {
        method: "POST",
        headers: { ...headers, "Prefer": "resolution=merge-duplicates,return=minimal" },
        body: JSON.stringify({ mission_id, prestataire_id, lat, lng, updated_at: new Date().toISOString() }),
      });

      // On first activation, push "en route" to client — only within 5 min of mission start
      if (isFirstUpdate) {
        try {
          const mRes = await fetch(`${SUPABASE_URL}/rest/v1/missions?id=eq.${mission_id}&select=client_id,metier,ville,date,heure_debut&limit=1`, { headers });
          const mRows = await mRes.json().catch(() => []);
          const mission = Array.isArray(mRows) && mRows[0];
          if (mission?.client_id) {
            let withinWindow = true;
            if (mission.date && mission.heure_debut) {
              // Sans la conversion heure française → UTC, le début calculé était
              // deux heures trop tard en été : la fenêtre « moins d'une heure
              // avant » s'ouvrait en réalité une heure APRÈS le début prévu.
              const debutMs = debutPrestationMs(mission.date, mission.heure_debut);
              if (debutMs !== null) withinWindow = (debutMs - Date.now()) <= 60 * 60 * 1000;
            }
            if (withinWindow) {
              const notif = { title: "📍 Prestataire en route", body: `Votre prestataire est en route${mission.ville ? ` vers ${mission.ville}` : ""} et partage sa position en direct.`, url: "/mission_history" };
              sendPushToUser(mission.client_id, notif, SUPABASE_URL, headers).catch(e => console.error("[missions/update_position] échec ignoré :", e?.message));
            }
          }
        } catch (e) { console.error("[update_position] push error:", e.message); }
      }

      return res.status(200).json({ success: true });
    }


    // Nom complet et photo du prestataire, pour le client de CETTE prestation.
    //
    // Le catalogue public ne donne plus que l'initiale du nom (28/09/2026).
    // L'écran de suivi lisait `profiles` directement depuis le navigateur — ce
    // que la RLS refuse pour le profil d'autrui, sans erreur visible : il s'en
    // remettait donc, en réalité, au catalogue.
    if (action === "identite_prestataire") {
      const caller = await verifyUser(req, SUPABASE_URL, SERVICE_ROLE_KEY);
      if (!caller) return res.status(401).json({ error: "Non authentifié" });
      const { mission_id } = payload;
      if (!mission_id || !isUuid(mission_id)) return res.status(400).json({ error: "mission_id invalide" });
      const mr = await fetch(
        `${SUPABASE_URL}/rest/v1/missions?id=eq.${mission_id}&client_id=eq.${caller.id}`
        + `&status=in.(pending_acceptance,assigned,completed,closed,disputed)&select=prestataire_id&limit=1`,
        { headers }
      );
      const m = (await mr.json().catch(() => []))[0];
      if (!mr.ok || !m?.prestataire_id) return res.status(404).json({ error: "Prestation introuvable" });
      // Le nom seulement : la photo montrée au client est celle qu'ALANE a
      // validée (document `photo`, servi par `list_client`), jamais `avatar_url`,
      // que le prestataire change à sa guise.
      const pr = await fetch(`${SUPABASE_URL}/rest/v1/profiles?id=eq.${m.prestataire_id}&select=prenom,nom&limit=1`, { headers });
      const prof = (await pr.json().catch(() => []))[0];
      if (!pr.ok || !prof) {
        console.error(`[identite_prestataire] profil ${m.prestataire_id} illisible (${pr.status})`);
        return res.status(502).json({ error: "Identité du prestataire illisible." });
      }
      return res.status(200).json({ prenom: prof.prenom || "", nom: prof.nom || "" });
    }

    // ── Le prestataire est-il libre sur ce créneau ? ───────────────────
    //
    // Appelé par l'écran de réservation AVANT le contrat et le paiement
    // (06/10/2026). L'écran interrogeait lui-même la base, mais la sécurité
    // de lecture ne lui montre que les prestations du client connecté : un
    // prestataire déjà réservé par quelqu'un d'autre paraissait libre. Le
    // conflit n'apparaissait qu'à l'acceptation, une fois le client débité.
    // Ne répond que « libre » ou le jour pris, rien de la prestation en cause.
    if (action === "verifier_creneau") {
      const caller = await verifyUser(req, SUPABASE_URL, SERVICE_ROLE_KEY);
      if (!caller) return res.status(401).json({ error: "Non authentifié" });
      // Les CLIENTS seulement : la réponse dit, jour par jour, quand un
      // prestataire est pris. Ouverte à tout compte, elle laissait un
      // concurrent reconstituer son agenda (relecture du 07/10/2026).
      const rRole = await fetch(`${SUPABASE_URL}/rest/v1/profiles?id=eq.${caller.id}&select=role`, { headers });
      const lRole = await rRole.json().catch(() => null);
      if (!rRole.ok || !Array.isArray(lRole)) return res.status(503).json({ error: "Compte illisible — réessayez." });
      if (lRole[0]?.role !== "client") return res.status(403).json({ error: "Réservé aux clients." });
      const { prestataire_id, date, date_fin, heure_debut, hours } = payload;
      const jourValide = (v) => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v);
      if (!isUuid(prestataire_id) || !jourValide(date) || (date_fin != null && !jourValide(date_fin))
          || typeof heure_debut !== "string" || !/^\d{1,2}:\d{2}$/.test(heure_debut)) {
        return res.status(400).json({ error: "Créneau invalide." });
      }
      const demande = { date, date_debut: date, date_fin: date_fin || null, heure_debut, hours: Number(hours) || 1 };
      const conflit = await checkPrestaireConflict(prestataire_id, demande, SUPABASE_URL, headers);
      if (!conflit) return res.status(200).json({ libre: true });
      return res.status(200).json({ libre: false, jour: premierJourEnConflit(demande, conflit) || date });
    }

    if (action === "get_position") {
      const caller = await verifyUser(req, SUPABASE_URL, SERVICE_ROLE_KEY);
      if (!caller) return res.status(401).json({ error: "Non authentifié" });
      const { mission_id } = payload;
      if (!mission_id) return res.status(400).json({ error: "mission_id requis" });
      if (!isUuid(mission_id)) return res.status(400).json({ error: "mission_id invalide" });

      // S-05: verify caller is the client or prestataire of this mission
      const authMissionRes = await fetch(
        `${SUPABASE_URL}/rest/v1/missions?id=eq.${mission_id}&or=(client_id.eq.${caller.id},prestataire_id.eq.${caller.id})&select=id&limit=1`,
        { headers }
      );
      const authMissionData = await authMissionRes.json().catch(() => []);
      if (!Array.isArray(authMissionData) || authMissionData.length === 0) {
        return res.status(403).json({ error: "Non autorisé" });
      }

      // Même fenêtre qu'à l'écriture. Le contrôle est répété ici parce qu'une
      // position enregistrée légitimement pendant la prestation ne doit pas
      // rester consultable indéfiniment ensuite : la finalité s'éteint avec la
      // prestation, et le dernier point est souvent le lieu d'intervention.
      const posLect = await fetch(
        `${SUPABASE_URL}/rest/v1/missions?id=eq.${mission_id}`
        + `&select=date,heure_debut,hours,actual_hours,started_at&limit=1`,
        { headers }
      );
      const mLect = (await posLect.json().catch(() => []))[0];
      if (!mLect || !fenetrePartagePosition(mLect).ouverte) {
        return res.status(200).json(null);
      }

      const r = await fetch(
        `${SUPABASE_URL}/rest/v1/tracking_positions?mission_id=eq.${mission_id}&select=lat,lng,updated_at&order=updated_at.desc&limit=1`,
        { headers }
      );
      const rows = await r.json();
      return res.status(200).json(Array.isArray(rows) && rows[0] ? rows[0] : null);
    }

    // État d'ouverture des secteurs. Volontairement accessible sans jeton : la
    // réponse ne contient que des nombres agrégés, et les deux appelants — l'accueil
    // client et le backoffice — n'envoyaient pas de Bearer, si bien que l'action
    // répondait toujours 401. Le verrou des secteurs et le compteur du backoffice
    // étaient donc inertes depuis leur création.
    if (action === "get_sector_status") {
      // Le calcul, le cache et la règle vivent dans etatSecteursAvecCache /
      // _secteurs.js : cette action n'en est qu'une des trois consommatrices.
      return res.status(200).json(await etatSecteursAvecCache(SUPABASE_URL, headers));
    }

    if (action === "cancel_client") {
      const caller = await verifyUser(req, SUPABASE_URL, SERVICE_ROLE_KEY);
      if (!caller) return res.status(401).json({ error: "Non authentifié" });
      const { mission_id, reason } = payload;
      if (!mission_id) return res.status(400).json({ error: "mission_id requis" });
      if (!isUuid(mission_id)) return res.status(400).json({ error: "mission_id invalide" });

      const mRes = await fetch(
        `${SUPABASE_URL}/rest/v1/missions?id=eq.${mission_id}&select=id,client_id,prestataire_id,status,stripe_payment_intent,montant_total,metier,sector,date,heure_debut,hours,tarif_horaire,date_debut,date_fin,arrived_at,arrival_delay_minutes,arrivee_localisation,identite_statut,started_at,validation_prestataire,heures_ajoutees_detail,extra_hours_appliquees,extra_hours_tarif,extra_hours_payment_intent,heures_ajoutees_total`,
        { headers }
      );
      const mData = await mRes.json();
      const mission = Array.isArray(mData) && mData[0];
      if (!mission) return res.status(404).json({ error: "Prestation introuvable" });
      if (mission.client_id !== caller.id) return res.status(403).json({ error: "Non autorisé" });
      if (!["open", "assigned", "pending_acceptance", "needs_replacement"].includes(mission.status)) {
        return res.status(400).json({ error: "Cette prestation ne peut plus être annulée" });
      }
      // Le prestataire affirme être intervenu (fin confirmée) : le client ne
      // peut plus annuler — donc se faire rembourser — de lui-même. Il le
      // pouvait, frais compris, dès que le retard dépassait le seuil ci-dessous,
      // alors même que le prestataire déclarait avoir travaillé. Parole contre
      // parole : c'est l'équipe qui tranche (décision d'Alexandre, 30/09/2026),
      // par un litige, qui gèle aussi le virement.
      if (mission.status === "assigned" && mission.validation_prestataire === true) {
        return res.status(409).json({
          code: "presence_declaree",
          error: "Le prestataire a confirmé être intervenu. Si ce n'est pas le cas, signalez-le : notre équipe examine la situation et vous répond sous 72 h.",
        });
      }
      // Le prestataire a signalé son arrivée à l'heure, la prestation n'a pas
      // démarré : client absent, ou désaccord sur place. Ni l'annulation ni le
      // « personne n'est venu » ne remboursent d'office — l'équipe tranche par
      // un litige, qui gèle le versement (api/_annulation.js, 23/12/2026).
      if (arriveeSignaleeATemps(mission)) {
        return res.status(409).json({
          code: "arrivee_signalee",
          error: "Le prestataire est arrivé sur place à l'heure prévue (position vérifiée ou identité confirmée) : la prestation ne peut plus être annulée d'ici. "
               + "Si elle n'a pas pu avoir lieu, signalez-le : notre équipe examine la situation et vous répond sous 72 h. Le paiement reste bloqué d'ici là.",
        });
      }
      // Une prestation COMMENCÉE ne s'annule plus : l'annulation rendait tout
      // sauf les frais de service, et le prestataire n'était payé de rien pour
      // les heures — ou les journées d'une série — déjà faites. L'écran ne
      // propose d'ailleurs « Annuler » qu'avant le démarrage ; l'arrêt en cours
      // passe par `cancel_in_progress`, qui paie ce qui a été fait (relecture du
      // 03/10/2026).
      if (mission.status === "assigned" && mission.started_at) {
        return res.status(409).json({
          code: "prestation_commencee",
          error: "La prestation a commencé : pour l'arrêter, utilisez « Interrompre la prestation ». "
               + "Les heures faites sont payées au prestataire, le reste vous est remboursé.",
        });
      }

      // Politique d'annulation : seuls les frais de service sont retenus si < 24h.
      // Ces frais varient — 4,90 € pour une prestation simple, 2,90 € par jour en
      // récurrent, 9,90 € en urgence — alors qu'un montant fixe de 4,90 € était
      // retenu. Un client en récurrent sur un jour se voyait donc prélever 4,90 €
      // pour 2,90 € payés, et une urgence ne laissait que 4,90 € sur 9,90 € encaissés.
      // Les frais réels se déduisent du total : montant payé moins la part horaire.
      // Le délai avant la prestation ne détermine plus la retenue des frais : ils sont
      // dus dans tous les cas d'annulation par le client. Le calcul est retiré plutôt
      // que laissé inutilisé, pour ne pas laisser croire qu'il compte encore.
      const FRAIS_DEFAUT = 4.90;
      // montant_total n'est défini qu'à la validation — pour les missions assigned non validées,
      // le montant réel est dans le PaymentIntent Stripe. On le récupère si nécessaire.
      // Déclarée ICI, et non cent lignes plus bas comme avant : la lecture du
      // montant réel dans Stripe, juste en dessous, s'y référait déjà. Lire une
      // constante avant sa déclaration ne vaut pas `undefined` en JavaScript,
      // cela lève une erreur — l'annulation d'une prestation pas encore validée
      // (donc sans montant_total, le cas courant) répondait 500.
      const STRIPE_SECRET_KEY = (process.env.STRIPE_SECRET_KEY || "").replace(/\s/g, "");
      let missionAmount = Number(mission.montant_total) || 0;
      if (!missionAmount && mission.stripe_payment_intent && STRIPE_SECRET_KEY) {
        try {
          const piRes = await fetch(`https://api.stripe.com/v1/payment_intents/${mission.stripe_payment_intent}`, {
            headers: { "Authorization": `Bearer ${STRIPE_SECRET_KEY}` },
          });
          if (piRes.ok) {
            const piData = await piRes.json();
            if (piData.amount_received > 0) missionAmount = piData.amount_received / 100;
            else if (piData.amount > 0) missionAmount = piData.amount / 100;
          }
        } catch (e) { console.error("[missions] montant Stripe illisible — repli sur le montant en base :", e.message); }
      }

      // Commande modifiée AVANT le début (06/10/2026) : chaque modification a
      // été réglée par un paiement à part, ajouté à `montant_total`. Sans les
      // en retirer, le remboursement de la réservation était calculé sur le
      // tout — plus que ce paiement n'avait encaissé, et Stripe le refusait —,
      // tandis que les paiements de modification n'étaient jamais rendus
      // (relecture du 07/10/2026). Rien n'a été fait : ils sont remboursés,
      // part du prestataire, et frais compris si le prestataire est défaillant.
      const ajoutsAnnules = detailAjouts(mission);
      const paiementsAjouts = {};
      if (ajoutsAnnules.length) {
        if (!STRIPE_SECRET_KEY) return res.status(503).json({ error: "Paiement indisponible — réessayez plus tard." });
        for (const pi of [...new Set(ajoutsAnnules.map(l => l.paiement).filter(Boolean))]) {
          const r = await fetch(`https://api.stripe.com/v1/payment_intents/${encodeURIComponent(pi)}`,
            { headers: { "Authorization": `Bearer ${STRIPE_SECRET_KEY}` } }).catch(() => null);
          const d = r ? await r.json().catch(() => null) : null;
          if (!r?.ok || !d?.id) {
            console.error(`[cancel_client] paiement de modification ${pi} illisible (${r?.status}) — annulation refusée.`);
            return res.status(503).json({ error: "Le détail de vos paiements n'a pas pu être lu — réessayez dans un instant." });
          }
          paiementsAjouts[pi] = (Number(d.amount_received) || 0) / 100;
        }
        const totalAjouts = Object.values(paiementsAjouts).reduce((t, v) => t + v, 0);
        if (Number(mission.montant_total)) missionAmount = Math.max(0, Math.round((missionAmount - totalAjouts) * 100) / 100);
      }
      // Heures supplémentaires d'une prestation d'UNE journée (11/11/2026) :
      // réglées elles aussi à part, ajoutées à `montant_total` et à `hours`,
      // mais absentes du détail ci-dessus. Le remboursement de la réservation
      // demandait donc plus que ce qu'elle avait encaissé — Stripe refusait —,
      // et ces paiements n'étaient jamais rendus. Ils sont lus chez Stripe, et
      // traités comme les paiements de modification.
      const heuresSupJour = [];
      let heuresSupAppliquees = 0;
      if (!ajoutsAnnules.length && (Number(mission.extra_hours_appliquees) > 0 || mission.extra_hours_payment_intent)) {
        if (!STRIPE_SECRET_KEY) return res.status(503).json({ error: "Paiement indisponible — réessayez plus tard." });
        let lus;
        try {
          lus = await paiementsHeuresSupp(mission_id, STRIPE_SECRET_KEY, { dernier: mission.extra_hours_payment_intent,
            compteur: Number(mission.extra_hours_appliquees || 0) + Number(mission.heures_ajoutees_total || 0) });
        } catch (e) {
          console.error(`[cancel_client] heures supplémentaires de ${mission_id} illisibles — annulation refusée :`, e.message);
          return res.status(503).json({ error: "Le détail de vos paiements n'a pas pu être lu — réessayez dans un instant." });
        }
        for (const p of lus) {
          heuresSupJour.push(p);
          paiementsAjouts[p.id] = p.recu / 100;
        }
        // Seuls les paiements APPLIQUÉS sont dans `montant_total` et dans `hours`.
        const appliques = lus.filter(p => p.applique);
        heuresSupAppliquees = Math.min(Number(mission.extra_hours_appliquees) || 0, appliques.reduce((t, p) => t + p.heures, 0));
        const totalSup = appliques.reduce((t, p) => t + p.recu, 0) / 100;
        if (Number(mission.montant_total)) missionAmount = Math.max(0, Math.round((missionAmount - totalSup) * 100) / 100);
      }
      // Ce que la CARTE a réellement payé : le prix, moins la part réglée en
      // cashback (api/_cashback.js). Le remboursement se calculait sur le prix
      // entier : avec 5 € de cashback, la carte récupérait 5 € de trop — le
      // cashback étant rendu À PART par restituerCashback() —, et sans frais
      // retenus le remboursement dépassait le prélevé, que Stripe refuse
      // (constaté en recette le 30/09/2026 : 105,98 € prélevés, 104,00 € rendus
      // + 5 € de cashback, soit 1,98 € de frais retenus au lieu de 6,98 €).
      // Lu à part : une colonne absente ferait échouer toute la lecture.
      let cashbackApplique = 0;
      try {
        const rcb = await fetch(`${SUPABASE_URL}/rest/v1/missions?id=eq.${mission_id}&select=cashback_applique`, { headers });
        const dcb = await rcb.json().catch(() => null);
        if (rcb.ok && Array.isArray(dcb) && dcb[0]) cashbackApplique = Math.max(0, Number(dcb[0].cashback_applique) || 0);
        else console.error(`[cancel_client] cashback illisible sur ${mission_id} (${rcb.status}) — remboursement calculé sans réduction`);
      } catch (e) {
        console.error(`[cancel_client] cashback illisible sur ${mission_id} :`, e.message);
      }
      // Lu chez Stripe (repli ci-dessus), le montant est déjà celui de la carte.
      const payeCarte = Number(mission.montant_total)
        ? Math.max(0, Math.round((missionAmount - cashbackApplique) * 100) / 100)
        : missionAmount;

      // Frais réellement payés = total encaissé − part horaire (tarif × heures × jours)
      const nbJours = (mission.date_debut && mission.date_fin)
        ? Math.max(1, Math.round((new Date(mission.date_fin) - new Date(mission.date_debut)) / 86400000) + 1)
        : 1;
      // `hours` compte les heures supplémentaires appliquées : retirées ici, elles
      // sont remboursées à part (ci-dessus), avec leur propre paiement.
      const partHoraire = Number(mission.tarif_horaire || 0) * Math.max(0, Number(mission.hours || 0) - heuresSupAppliquees) * nbJours;
      // Les frais se déduisent du PRIX, pas de ce que la carte a payé. Lu chez
      // Stripe (montant_total vide), `missionAmount` est le montant de la carte,
      // c'est-à-dire le prix MOINS le cashback : les frais retenus étaient
      // minorés d'autant (relecture du 01/10/2026 — 1,98 € au lieu de 6,98 €
      // avec 5 € de cashback, le défaut que `payeCarte` corrige juste au-dessus).
      const prixTotal = Number(mission.montant_total) ? missionAmount : missionAmount + cashbackApplique;
      const fraisDeduits = Math.round((prixTotal - partHoraire) * 100) / 100;
      // Garde-fou calibré sur la grille réelle, calculée par api/_montant.js —
      // et non sur un pourcentage du total : en urgence, les frais peuvent
      // représenter 40 % d'une petite prestation, et un plafond proportionnel
      // les rejetterait à tort.
      //
      // Le plafond suit désormais la part variable. Codé en dur, il valait
      // max(9,90 ; 2,90 × jours) : sur une prestation à 1 000 €, dont les frais
      // légitimes atteignent 24,90 €, il les aurait rejetés et ALANE n'aurait
      // retenu que le forfait — soit vingt euros perdus à chaque annulation.
      const bareme = await lireFraisService(SUPABASE_URL, headers);
      const fraisPlausiblesMax = Math.max(
        calculerFrais("urgent", partHoraire, nbJours, bareme),
        calculerFrais("range",  partHoraire, nbJours, bareme),
        calculerFrais("single", partHoraire, nbJours, bareme),
      ) + 0.01;
      const fraisRetenus = (fraisDeduits > 0 && fraisDeduits <= fraisPlausiblesMax && fraisDeduits < prixTotal)
        ? fraisDeduits
        : Math.min(FRAIS_DEFAUT, payeCarte);

      // Défaillance du prestataire : annulation sans aucun frais.
      //
      // Un retard se juge en proportion, pas en minutes : 30 minutes sur une
      // prestation d'une heure, c'est la moitié du service perdu ; sur huit heures,
      // c'est un contretemps. Le droit d'annuler s'ouvre donc à
      //   seuil = min(60 min, max(20 min, 25 % de la durée prévue))
      // soit 20 min pour 1h, 30 min pour 2h, 60 min pour 4h et au-delà.
      //
      // Il se referme dès que la prestation a démarré : le prestataire est alors à
      // l'œuvre, et c'est l'arbitrage du décalage — fin à l'heure prévue, heures
      // réduites — qui rééquilibre. Annuler à ce stade le ferait travailler pour rien.
      //
      // Le retard est recalculé ici et jamais lu depuis la requête : c'est une
      // décision d'argent.
      let annulationPourRetard = false;
      if (!mission.started_at && mission.date && mission.heure_debut && mission.prestataire_id) {
        try {
          // Conversion déportée dans _temps.js : la formule ne se recopie plus.
          const retardMin = retardMinutes(mission.date, mission.heure_debut);
          if (retardMin === null) throw new Error("horaire illisible");
          const dureeMin = Math.max(1, Number(mission.hours) || 1) * 60;
          const seuilMin = Math.min(60, Math.max(20, Math.round(dureeMin * 0.25)));
          if (retardMin >= seuilMin) {
            annulationPourRetard = true;
            console.log(`[cancel_client] retard de ${retardMin} min ≥ seuil ${seuilMin} min (durée ${dureeMin} min) — annulation sans frais`);
          }
        } catch (e) {
          console.error("[cancel_client] calcul du seuil de retard impossible :", e.message);
        }
      }

      // Les frais de service sont retenus sur TOUTE annulation à l'initiative du
      // client, quel que soit le délai : ils rémunèrent la mise en relation, déjà
      // effectuée. C'est ce qu'annoncent les CGPS art. 8.1 (« en principe retenus et
      // non remboursables car ils couvrent des coûts déjà engagés ») et l'écran de
      // confirmation lui-même (« remboursement intégral hors frais de service »).
      // Seul le serveur disait le contraire au-delà de 24 h : il les remboursait.
      //
      // Deux exceptions, où le client est intégralement remboursé, frais compris
      // (api/_annulation.js) : la défaillance du prestataire, celle des CGPS
      // art. 8.2, et une réservation payée que personne n'a reprise — repartie en
      // recherche ou en attente d'un remplaçant (décision D2 d'Alexandre,
      // 14/10/2026). Le client n'y est pour rien, et facturer une mise en relation
      // qui n'a produit personne serait difficilement défendable. La tâche
      // planifiée rendait déjà tout à l'heure de début ; le client qui annulait
      // avant, lui, perdait ses frais.
      const sansPrestataire = sansPrestataireTrouve(mission);
      const retenirFrais = fraisRetenusAnnulationClient(mission, { retardPrestataire: annulationPourRetard });
      if (sansPrestataire) console.log(`[cancel_client] personne n'a repris ${mission_id} (${mission.status}) — remboursement intégral, frais compris`);
      const refundAmount = retenirFrais
        ? Math.max(0, Math.round((payeCarte - fraisRetenus) * 100)) // en centimes
        : Math.round(payeCarte * 100);
      const keptAmount = retenirFrais ? fraisRetenus : 0;
      // Les paiements de modification : la part du prestataire, ou tout s'il
      // est défaillant — comme la réservation elle-même.
      const parPaiementAjouts = {};
      for (const l of ajoutsAnnules) {
        if (!l.paiement) continue;
        parPaiementAjouts[l.paiement] = Math.round(((parPaiementAjouts[l.paiement] || 0) + l.heures * l.tarif) * 100) / 100;
      }
      // Heures supplémentaires d'une journée : la part du prestataire, au tarif
      // convenu ; un paiement jamais appliqué est rendu en entier.
      const tarifSup = Number(mission.extra_hours_tarif) || Number(mission.tarif_horaire) || 0;
      for (const p of heuresSupJour) {
        const recu = p.recu / 100;
        parPaiementAjouts[p.id] = p.applique && p.heures > 0 && tarifSup > 0
          ? Math.min(recu, Math.round(p.heures * tarifSup * 100) / 100) : recu;
      }
      if (!retenirFrais) for (const pi of Object.keys(paiementsAjouts)) parPaiementAjouts[pi] = paiementsAjouts[pi];
      if (retenirFrais) {
        console.log(`[cancel_client] frais retenus ${fraisRetenus} € (déduits: ${fraisDeduits}, total: ${missionAmount}, horaire: ${partHoraire})`);
      }

      // Récupérer l'email du client pour les notifications
      let clientEmail = null;
      try {
        const uRes = await fetch(`${SUPABASE_URL}/auth/v1/admin/users/${caller.id}`, { headers });
        const uData = await uRes.json();
        clientEmail = uData.email || null;
      } catch (e) { console.error("[missions] email du client illisible :", e.message); }

      // ── Remboursement Stripe en PREMIER (avant de marquer cancelled en DB)
      // Si Vercel crashe entre les deux, la mission reste "assigned" (récupérable)
      // plutôt que "cancelled" sans remboursement (irrécupérable côté client)
      let stripeRefundId = null;
      let stripeRefundError = null;
      let walletRefunded = false;

      // Payée par carte, sans clé Stripe : rien ne peut être rendu, et aucun
      // e-mail ne prévenait l'équipe (il ne part que sur un refus de Stripe).
      // La prestation passait « annulée » sans remboursement ni trace. On
      // n'annule pas, comme presta_cancel (relecture du 11/11/2026).
      if (!STRIPE_SECRET_KEY && mission.stripe_payment_intent && !mission.stripe_payment_intent.startsWith("wallet_") && refundAmount > 0) {
        console.error(`[cancel_client] STRIPE_SECRET_KEY absente — annulation de ${mission_id} refusée, rien n'est remboursable.`);
        return res.status(503).json({ error: "Le remboursement est momentanément indisponible — la prestation n'a pas été annulée. Réessayez plus tard." });
      }
      // Les paiements de modification d'abord : un échec arrête tout, avant
      // le moindre autre mouvement (un nouvel essai ne rembourse pas deux fois).
      let ajoutsRembourses = 0;
      if (Object.keys(parPaiementAjouts).length) {
        const rAj = await rembourserAjoutsNonFaits(parPaiementAjouts, STRIPE_SECRET_KEY, "annulation", "cancel_client");
        ajoutsRembourses = (Number(rAj.centimes) || 0) / 100;
        if (!rAj.ok) {
          return res.status(500).json({ error: "Le remboursement de vos heures ajoutées a échoué — la prestation n'a pas été annulée. Réessayez, ou contactez le support." });
        }
      }
      const RESEND_API_KEY = (process.env.RESEND_API_KEY || "").replace(/\s/g, "");
      const RESEND_FROM    = process.env.RESEND_FROM || "ALANE <onboarding@resend.dev>";
      const ADMIN_EMAIL    = process.env.ADMIN_EMAIL;
      const isWalletPaid = mission.stripe_payment_intent?.startsWith("wallet_");

      if (isWalletPaid && refundAmount > 0) {
        // Remboursement sur le wallet prépayé
        try {
          const profR = await fetch(`${SUPABASE_URL}/rest/v1/profiles?id=eq.${caller.id}&select=prepaid_balance`, { headers });
          const profData = await profR.json().catch(() => null);
          // Solde illisible : lu comme 0, le recrédit effacerait le reste du portefeuille.
          if (!profR.ok || !Array.isArray(profData) || !profData[0]) throw new Error(`solde illisible (${profR.status})`);
          const currentBal = Number(profData[0].prepaid_balance || 0);
          const refundEuros = refundAmount / 100;
          const newBal = Math.round((currentBal + refundEuros) * 100) / 100;
          walletRefunded = await ecrireVerifie(`${SUPABASE_URL}/rest/v1/profiles?id=eq.${caller.id}`,
            { prepaid_balance: newBal }, headers, "cancel_client/recrédit portefeuille");
        } catch (e) {
          console.error("[cancel_client] wallet refund failed:", e.message);
        }
      } else if (!isWalletPaid && mission.stripe_payment_intent && refundAmount > 0 && STRIPE_SECRET_KEY) {
        try {
          const stripeBody = new URLSearchParams({
            payment_intent: mission.stripe_payment_intent,
            "metadata[alane_operation]": "annulation-client",
            amount: String(refundAmount),
            reason: "requested_by_customer",
          });
          const stripeRes = await fetch("https://api.stripe.com/v1/refunds", {
            method: "POST",
            headers: {
              "Authorization": `Bearer ${STRIPE_SECRET_KEY}`,
              "Content-Type": "application/x-www-form-urlencoded",
              // Idempotency key: même mission = même remboursement, jamais de doublon
              "Idempotency-Key": `refund-cancel-${mission_id}`,
            },
            body: stripeBody.toString(),
          });
          const stripeData = await stripeRes.json();
          if (stripeRes.ok && stripeData.id) {
            stripeRefundId = stripeData.id;
          } else {
            stripeRefundError = stripeData.error?.message || "Erreur Stripe inconnue";
            console.error("[cancel_client] Stripe refund failed:", stripeRefundError);
          }
        } catch (e) {
          stripeRefundError = e.message;
          console.error("[cancel_client] Stripe refund exception:", e.message);
        }
      }

      // ── Marquer la mission comme annulée (après tentative de remboursement)
      // Si ce PATCH échoue, on retourne une erreur pour que le client puisse réessayer.
      // La prochaine tentative retrouvera le même remboursement Stripe grâce à l'Idempotency-Key
      // (pas de double débit), puis re-tentera le PATCH.
      const cancelPatchRes = await fetch(`${SUPABASE_URL}/rest/v1/missions?id=eq.${mission_id}`, {
        method: "PATCH",
        headers: { ...headers, "Prefer": "return=minimal" },
        body: JSON.stringify({ status: "cancelled" }),
      });
      if (!cancelPatchRes.ok) {
        const patchErr = await cancelPatchRes.text().catch(() => "");
        console.error("[cancel_client] Supabase PATCH failed:", cancelPatchRes.status, patchErr);
        // Le remboursement Stripe a (peut-être) déjà été déclenché — on informe l'admin
        if (stripeRefundId && RESEND_API_KEY && ADMIN_EMAIL) {
          await fetch("https://api.resend.com/emails", {
            method: "POST",
            headers: { "Authorization": `Bearer ${RESEND_API_KEY}`, "Content-Type": "application/json" },
            body: resendBody({
              from: RESEND_FROM || "ALANE <onboarding@resend.dev>",
              to: ADMIN_EMAIL,
              subject: `[ACTION REQUISE] Annulation incomplète — prestation ${mission_id.slice(0,8)}`,
              html: `<p>Le remboursement Stripe <strong>${stripeRefundId}</strong> a réussi mais la prestation n'a pas pu être marquée "cancelled" en DB (erreur ${cancelPatchRes.status}).<br>Vérifier et corriger manuellement dans Supabase.</p>`,
            }),
          }).catch(e => console.error("[missions/cancel_client] échec ignoré :", e?.message));
          return res.status(500).json({ error: "Erreur lors de la mise à jour de la prestation — votre remboursement a bien été déclenché. Contactez le support si ce message persiste." });
        }
        return res.status(500).json({ error: "Erreur lors de l'annulation — réessayez ou contactez le support." });
      }

      // Annulation de toute la prestation par le client : son cashback lui
      // revient, sauf si elle avait démarré (règle d'Alexandre du 29/09/2026,
      // appliquée par restituerCashback). Il ne revenait jamais sur ce chemin.
      // Après l'annulation, et non avant : un nouvel essai après un échec la
      // retrouve, et la restitution ne se prend qu'une fois.
      await restituerCashback({ id: mission_id, client_id: mission.client_id }, SUPABASE_URL, headers, "cancel_client");

      // Rejeter toutes les candidatures liées à cette mission
      await fetch(`${SUPABASE_URL}/rest/v1/candidatures?mission_id=eq.${mission_id}&status=in.(pending,accepted)`, {
        method: "PATCH",
        headers: { ...headers, "Prefer": "return=minimal" },
        body: JSON.stringify({ status: "rejected" }),
      }).catch(e => console.error("[missions/cancel_client] échec ignoré :", e?.message));

      // Email au client — confirmation de remboursement
      if (RESEND_API_KEY && clientEmail) {
        // Les montants passent par euros() (CLAUDE.md §4). La modification de
        // commande, remboursée sur son propre paiement, est annoncée à part :
        // le client voit deux remboursements sur son relevé (07/10/2026).
        const refundEur = euros(refundAmount / 100);
        const keptEur   = euros(keptAmount);
        await fetch("https://api.resend.com/emails", {
          method: "POST",
          headers: { "Authorization": `Bearer ${RESEND_API_KEY}`, "Content-Type": "application/json" },
          body: resendBody({
            from: RESEND_FROM,
            to: clientEmail,
            subject: (refundAmount > 0 || ajoutsRembourses > 0)
              ? `Annulation confirmée — remboursement de ${euros(refundAmount / 100 + ajoutsRembourses)} en cours`
              : "Annulation confirmée",
            html: `<div style="font-family:sans-serif;max-width:520px;margin:auto;padding:24px;background:#f4f4f7;border-radius:12px">
              <h2 style="color:#050E20">✅ Annulation confirmée</h2>
              <p style="color:#444">Votre prestation <strong>${esc(mission.metier || mission.sector || "")}</strong> a bien été annulée.</p>
              <table style="width:100%;border-collapse:collapse;font-size:14px;margin:16px 0">
                <tr><td style="padding:6px 0;color:#666">Montant payé par carte</td><td style="font-weight:700">${euros(payeCarte)}</td></tr>
                ${cashbackApplique > 0 ? `<tr><td style="padding:6px 0;color:#666">Réglé en cashback</td><td style="font-weight:700">${euros(cashbackApplique)}</td></tr>` : ""}
                ${(refundAmount > 0 || ajoutsRembourses <= 0) ? `<tr><td style="padding:6px 0;color:#666">Remboursement</td><td style="font-weight:700;color:#10D98F">${refundEur}</td></tr>` : ""}
                ${ajoutsRembourses > 0 ? `<tr><td style="padding:6px 0;color:#666">Modification de commande remboursée (paiement séparé)</td><td style="font-weight:700;color:#10D98F">${euros(ajoutsRembourses)}</td></tr>` : ""}
                ${keptAmount > 0 ? `<tr><td style="padding:6px 0;color:#666">Frais de service retenus</td><td style="font-weight:700;color:#F0B429">${keptEur}</td></tr>` : ""}
              </table>
              <p style="font-size:13px;color:#666">${refundAmount > 0 ? (walletRefunded ? "Le remboursement a été crédité instantanément sur votre wallet ALANE." : (stripeRefundId ? "Le remboursement a été déclenché automatiquement. Il apparaîtra sur votre relevé bancaire sous 5 à 10 jours ouvrés." : "Le remboursement sera traité manuellement par notre équipe dans les 48h.")) : ajoutsRembourses > 0
                // Seule la modification de commande est rendue (relecture du
                // 09/10/2026) : l'e-mail annonçait « 0,00 € » et « aucun montant
                // n'est dû », en contradiction avec son objet.
                ? "La modification de commande a été remboursée automatiquement. Elle apparaîtra sur votre relevé bancaire sous 5 à 10 jours ouvrés."
                : (mission.stripe_payment_intent
                  ? (keptAmount > 0 ? "Les frais de service ont été retenus — aucun montant supplémentaire n'est dû." : "Aucun montant n'a été retenu.")
                  : "Aucun paiement n'avait été effectué pour cette mission.")}</p>
              ${keptAmount > 0
                ? `<p style="font-size:12px;color:#999">Les frais de service (${keptEur}) sont retenus : ils couvrent la mise en relation, déjà effectuée.</p>`
                // Le motif du remboursement intégral, et lui seul : l'e-mail
                // annonçait « votre prestataire ne s'est pas présenté » à toute
                // annulation sans frais retenus — y compris d'une demande jamais payée.
                : sansPrestataire
                  ? `<p style="font-size:12px;color:#999">Personne n'avait encore été trouvé pour votre prestation : vous êtes intégralement remboursé, frais de service compris.</p>`
                  : annulationPourRetard
                    ? `<p style="font-size:12px;color:#999">Votre prestataire ne s'est pas présenté : vous êtes intégralement remboursé, frais de service compris.</p>`
                    : ""}
              <p style="margin-top:16px;font-size:12px;color:#888">L'équipe ALANE · <a href="https://www.alane.fr" style="color:#7C6FE0;text-decoration:none;">www.alane.fr</a></p>
            </div>`,
          }),
        }).catch(e => console.error("[missions/cancel_client] échec ignoré :", e?.message));
      }

      // Email admin uniquement si le remboursement Stripe a échoué
      if (stripeRefundError && RESEND_API_KEY && ADMIN_EMAIL) {
        await fetch("https://api.resend.com/emails", {
          method: "POST",
          headers: { "Authorization": `Bearer ${RESEND_API_KEY}`, "Content-Type": "application/json" },
          body: resendBody({
            from: RESEND_FROM,
            to: ADMIN_EMAIL,
            subject: `[ACTION REQUISE] Remboursement Stripe échoué — prestation ${mission_id.slice(0,8)}`,
            html: `<div style="font-family:sans-serif;max-width:520px;margin:auto;padding:24px;background:#f4f4f7;border-radius:12px">
              <h2 style="color:#c0392b">⚠️ Remboursement automatique échoué</h2>
              <p>Le remboursement automatique a échoué pour la prestation <strong>${esc(mission.metier || mission.sector || "—")}</strong>.</p>
              <table style="width:100%;border-collapse:collapse;font-size:14px">
                <tr><td style="padding:6px 0;color:#666">PaymentIntent</td><td style="font-weight:700;font-size:12px">${esc(mission.stripe_payment_intent || "")}</td></tr>
                <tr><td style="padding:6px 0;color:#666">Montant à rembourser</td><td style="font-weight:700">${euros(((refundAmount)/100))}</td></tr>
                <tr><td style="padding:6px 0;color:#666">Erreur</td><td style="color:#c0392b">${esc(stripeRefundError)}</td></tr>
                <tr><td style="padding:6px 0;color:#666">Client</td><td>${esc(clientEmail || caller.id)}</td></tr>
              </table>
              <p style="margin-top:16px"><a href="https://dashboard.stripe.com/payments/${esc(mission.stripe_payment_intent || "")}" style="color:#7C6FE0">Traiter manuellement dans Stripe →</a></p>
            </div>`,
          }),
        }).catch(e => console.error("[missions/cancel_client] échec ignoré :", e?.message));
      }

      // Notifier le prestataire (in-app + SMS si assignée et potentiellement en route)
      if (mission.prestataire_id) {
        const missionLabel = mission.metier || mission.sector || "la prestation";
        await notifier({
            user_id: mission.prestataire_id,
            type: "mission",
            title: "Prestation annulée ❌",
            body: `La prestation "${missionLabel}" a été annulée par le client.`,
          }, SUPABASE_URL, headers).catch(e => console.error("[missions/cancel_client] échec ignoré :", e?.message));

        // SMS d'alerte immédiat si le prestataire était assigné (peut être en déplacement)
        if (mission.status === "assigned") {
          try {
            const prestaRes = await fetch(`${SUPABASE_URL}/auth/v1/admin/users/${mission.prestataire_id}`, { headers });
            const prestaData = await prestaRes.json();
            const prestaPhone = prestaData.user_metadata?.telephone || null;
            const BREVO_KEY = (process.env.BREVO_API_KEY || "").replace(/\s/g, "");
            if (BREVO_KEY && prestaPhone) {
              await fetch("https://api.brevo.com/v3/transactionalSMS/sms", {
                method: "POST",
                headers: { "api-key": BREVO_KEY, "Content-Type": "application/json" },
                body: JSON.stringify({
                  sender: "ALANE",
                  recipient: prestaPhone.startsWith("+") ? prestaPhone : `+33${prestaPhone.replace(/^0/, "")}`,
                  content: `ANNULATION : La prestation "${missionLabel}" a été annulée par le client. Ne vous déplacez pas. Connectez-vous à l'app pour plus d'infos.`,
                }),
              }).catch(e => console.error("[missions/cancel_client] échec ignoré :", e?.message));
            }
          } catch (e) { console.error("[missions] SMS d'annulation non envoyé au prestataire :", e.message); }
        }
      }

      return res.status(200).json({ success: true });
    }

    // declarer_absence : une journée d'une série de plusieurs jours n'aura pas lieu
    // (23/12/2026). Le prestataire la déclare à l'avance ou le jour même ; le
    // client la signale le jour même, passé un délai. La journée est rendue au
    // client — son prix et sa part des frais —, ni versée, ni facturée, ni
    // comptée au quota. Règles et calculs : api/_absences.js.
    // ── Report de date par le client (décision du 23/12/2026, api/_report.js) ──
    //
    // Le client demande UN report, plus de 24 h avant le début, vers une date
    // dans les 30 jours ; le prestataire accepte ou refuse. Sans réponse avant
    // l'échéance, la demande tombe (tâche planifiée) et la date ne change pas.
    // Rien n'est débité ni remboursé : seules la date et l'heure changent.
    if (action === "demander_report" || action === "repondre_report") {
      const caller = await verifyUser(req, SUPABASE_URL, SERVICE_ROLE_KEY);
      if (!caller) return res.status(401).json({ error: "Non authentifié" });
      const { mission_id } = payload;
      if (!mission_id || !isUuid(mission_id)) return res.status(400).json({ error: "mission_id invalide" });
      const mr = await fetch(`${SUPABASE_URL}/rest/v1/missions?id=eq.${mission_id}`
        + "&select=id,client_id,prestataire_id,status,date,date_debut,date_fin,heure_debut,hours,started_at,arrived_at,metier,sector,titre,heures_ajoutees_detail,extra_hours_appliquees,extra_hours_status", { headers });
      const ml = await mr.json().catch(() => null);
      const lue = Array.isArray(ml) && ml[0];
      if (!mr.ok || !lue) return res.status(404).json({ error: "Prestation introuvable" });
      const reports = await lireReports([mission_id], SUPABASE_URL, headers, action);
      if (!reports.has(mission_id)) {
        return res.status(503).json({ error: "Le report de date n'est pas encore disponible. Écrivez à direction@alane.fr." });
      }
      const m = { ...lue, ...reports.get(mission_id) };
      const label = m.titre || m.metier || m.sector || "Prestation";
      const avant = libelleReport({ date: premierJour(m), heure_debut: m.heure_debut });

      if (action === "demander_report") {
        if (m.client_id !== caller.id) return res.status(403).json({ error: "Non autorisé" });
        if (porteHeuresAjoutees(m)) {
          return res.status(409).json({ error: "Des heures ont été ajoutées à cette prestation : écrivez à direction@alane.fr pour la reporter." });
        }
        const refus = refusReport(m, payload);
        if (refus) return res.status(409).json({ error: refus });
        const demande = demandeDeReport(m, payload);
        // Le prestataire est-il libre ? Vérifié ici pour prévenir le client
        // tout de suite, et de nouveau quand le prestataire accepte.
        if (m.prestataire_id) {
          const conflit = await checkPrestaireConflict(m.prestataire_id, prestationReportee(m, demande), SUPABASE_URL, headers, mission_id);
          if (conflit) return res.status(409).json({ error: "Votre prestataire a déjà une prestation à cette date : choisissez-en une autre." });
        }
        const w = await fetch(`${SUPABASE_URL}/rest/v1/missions?id=eq.${mission_id}&status=eq.assigned&started_at=is.null&report_demande=is.null&reports_faits=eq.0`, {
          method: "PATCH", headers: { ...headers, "Prefer": "return=representation" },
          body: JSON.stringify({ report_demande: demande }),
        });
        const wl = await w.json().catch(() => null);
        if (!w.ok) {
          console.error(`[demander_report] ${mission_id} : demande NON enregistrée (${w.status}) ${JSON.stringify(wl).slice(0, 200)}`);
          return res.status(500).json({ error: "La demande n'a pas pu être enregistrée. Réessayez." });
        }
        if (!Array.isArray(wl) || wl.length === 0) {
          return res.status(409).json({ error: "La prestation a changé entre-temps : rechargez la page." });
        }
        const apres = libelleReport(demande);
        const limite = new Date(demande.echeance).toLocaleString("fr-FR", { weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Paris" });
        if (m.prestataire_id) {
          await notifier({ user_id: m.prestataire_id, type: "mission", ref_id: mission_id,
            title: "📅 Demande de report",
            body: `Le client demande à reporter « ${label} » du ${avant} au ${apres}. Vous êtes libre d'accepter ou de refuser, depuis vos prestations, avant le ${limite}. Sans réponse, la prestation reste prévue à sa date.` },
            SUPABASE_URL, headers).catch(e => console.error("[demander_report] prestataire non prévenu :", e?.message));
        }
        return res.status(200).json({ success: true, report_demande: demande });
      }

      // repondre_report — le prestataire
      if (m.prestataire_id !== caller.id) return res.status(403).json({ error: "Non autorisé" });
      const r = reportEnAttente(m);
      if (!r) return res.status(409).json({ error: "Aucune demande de report en attente." });
      const accepte = payload.reponse === "accept";
      if (!accepte && payload.reponse !== "refuse") return res.status(400).json({ error: "Réponse invalide" });
      if (reportEchu(r)) {
        return res.status(409).json({ error: "Le délai de réponse est dépassé : la prestation reste prévue à sa date." });
      }
      if (accepte) {
        if (m.status !== "assigned" || m.started_at || m.arrived_at) {
          return res.status(409).json({ error: "La prestation n'est plus reportable." });
        }
        const conflit = await checkPrestaireConflict(caller.id, prestationReportee(m, r), SUPABASE_URL, headers, mission_id);
        if (conflit) return res.status(409).json({ error: "Vous avez déjà une prestation sur ce créneau : refusez le report, ou libérez-vous d'abord." });
        // Le quota se compte par mois civil : reporter dans un autre mois peut
        // le dépasser — le même refus qu'à l'acceptation (relecture du 25/12/2026).
        // Seulement si un mois y GAGNE des jours : un report dans le même mois,
        // ou qui en retire, ne demande aucune place de plus — il était refusé à
        // un compte gratuit dont le quota s'était rempli depuis (relecture du
        // 30/12/2026).
        const joursReportes = joursCouverts(prestationReportee(m, r));
        if (reportAjouteDesJours(joursCouverts(m), joursReportes)) {
          const quota = await quotaMensuelAtteint(caller.id, SUPABASE_URL, headers, mission_id, joursReportes);
          if (quota) return res.status(403).json(quota);
        }
      }
      const w = await fetch(`${SUPABASE_URL}/rest/v1/missions?id=eq.${mission_id}&status=eq.assigned&started_at=is.null&report_demande=not.is.null`, {
        method: "PATCH", headers: { ...headers, "Prefer": "return=representation" },
        body: JSON.stringify(accepte ? champsDuReport(m, r) : { report_demande: null }),
      });
      const wl = await w.json().catch(() => null);
      if (!w.ok || !Array.isArray(wl) || wl.length === 0) {
        console.error(`[repondre_report] ${mission_id} : réponse NON enregistrée (${w.status}) ${JSON.stringify(wl).slice(0, 200)}`);
        return res.status(409).json({ error: "La réponse n'a pas pu être enregistrée — la prestation a peut-être changé. Rechargez la page." });
      }
      const apres = libelleReport(r);
      await notifier({ user_id: m.client_id, type: "mission", ref_id: mission_id,
        title: accepte ? "📅 Report accepté" : "📅 Report refusé",
        body: accepte
          ? `Votre prestataire a accepté le report de « ${label} » : elle aura lieu le ${apres}.`
          : `Votre prestataire ne peut pas assurer « ${label} » le ${apres}. La prestation reste prévue le ${avant}. Vous pouvez l'annuler aux conditions habituelles si cette date ne vous convient plus.` },
        SUPABASE_URL, headers).catch(e => console.error("[repondre_report] client non prévenu :", e?.message));
      return res.status(200).json({ success: true, accepte });
    }

    if (action === "declarer_absence") {
      const caller = await verifyUser(req, SUPABASE_URL, SERVICE_ROLE_KEY);
      if (!caller) return res.status(401).json({ error: "Non authentifié" });
      const { mission_id } = payload;
      const jour = String(payload.jour || "").slice(0, 10);
      if (!mission_id || !isUuid(mission_id)) return res.status(400).json({ error: "mission_id invalide" });
      if (!/^\d{4}-\d{2}-\d{2}$/.test(jour)) return res.status(400).json({ error: "Journée invalide" });
      const mRes = await fetch(`${SUPABASE_URL}/rest/v1/missions?id=eq.${mission_id}&select=*`, { headers });
      const mData = await mRes.json().catch(() => null);
      if (!mRes.ok || !Array.isArray(mData)) {
        console.error(`[declarer_absence] prestation ${mission_id} illisible (${mRes.status})`);
        return res.status(502).json({ error: "La prestation n'a pas pu être lue. Réessayez." });
      }
      const mission = mData[0];
      if (!mission) return res.status(404).json({ error: "Prestation introuvable" });
      const role = caller.id === mission.client_id ? "client" : caller.id === mission.prestataire_id ? "prestataire" : null;
      if (!role) return res.status(403).json({ error: "Non autorisé" });

      const aujourdHui = dateDuJourFr();
      const refus = refusAbsence(mission, {
        role, jour, aujourdHui, joursDeLaSerie: joursCouverts(mission), maintenant: Date.now(),
        debutDuJourMs: debutPrestationMs(jour, mission.heure_debut),
        dejaEcourtee: String(mission.cancellation_reason || "").includes(`Journée du ${jour} écourtée`),
      });
      if (refus) return res.status(409).json({ error: refus });

      const jours = nombreDeJours(mission);
      const { heures, prix, frais } = montantsAbsence(mission, { jours, fraisRetenus: montantsDeCloture(mission).fraisService });
      const ajouts = ajoutsNonFaits(mission, { aujourdHui: jour, heuresFaites: 0, heuresBase: heures, annulerReste: false, dejaEcourtee: false });
      const cle = (process.env.STRIPE_SECRET_KEY || "").replace(/\s/g, "");
      const parWallet = String(mission.stripe_payment_intent || "").startsWith("wallet_");
      if ((prix + frais > 0 && !parWallet && mission.stripe_payment_intent && !cle) || (ajouts.valeur > 0 && !cle)) {
        return res.status(500).json({ error: "Le remboursement est indisponible — la journée n'a pas été enregistrée. Réessayez, ou contactez le support." });
      }

      // 1. L'écriture d'abord, gardée : la base refuse une journée déjà inscrite.
      // Deux déclarations simultanées ne rendent donc jamais deux fois la même journée.
      const brut = Array.isArray(mission.jours_absents) ? mission.jours_absents : [];
      const entree = { jour, par: role, prix, frais, ajouts: ajouts.valeur, le: new Date().toISOString() };
      const avant = {
        jours_absents: brut,
        heures_perdues: Number(mission.heures_perdues) || 0,
        montant_total: Number(mission.montant_total) || 0,
        ...(ajouts.valeur > 0 ? { ...cumulsAjouts(mission, detailAjouts(mission)), montant_heures_ajoutees: Number(mission.montant_heures_ajoutees) || 0 } : {}),
      };
      const apres = {
        jours_absents: [...brut, entree],
        heures_perdues: Math.round(((Number(mission.heures_perdues) || 0) + heures) * 100) / 100,
        montant_total: Math.max(0, Math.round(((Number(mission.montant_total) || 0) - frais - ajouts.valeur) * 100) / 100),
        ...(ajouts.valeur > 0 ? {
          ...cumulsAjouts(mission, ajouts.detail),
          montant_heures_ajoutees: Math.max(0, Math.round(((Number(mission.montant_heures_ajoutees) || 0) - ajouts.valeur) * 100) / 100),
        } : {}),
      };
      // Garde optimiste : la ligne vaut encore ce qu'on a lu. Deux journées
      // signalées au même instant (le prestataire pour demain, le client pour
      // aujourd'hui) lisaient la même liste : la seconde écriture effaçait la
      // première, déjà remboursée (relecture du 24/12/2026).
      const garde = `id=eq.${mission_id}&status=eq.assigned&jours_absents=not.cs.${encodeURIComponent(JSON.stringify([{ jour }]))}`
        + `&heures_perdues=eq.${avant.heures_perdues}&montant_total=eq.${avant.montant_total}`;
      const w = await fetch(`${SUPABASE_URL}/rest/v1/missions?${garde}`, {
        method: "PATCH", headers: { ...headers, "Prefer": "return=representation" }, body: JSON.stringify(apres),
      });
      const wTexte = await w.text().catch(() => "");
      if (!w.ok) {
        console.error(`[declarer_absence] écriture refusée pour ${mission_id} ${jour} (${w.status}) : ${wTexte.slice(0, 300)}`);
        if (/jours_absents/.test(wTexte)) {
          return res.status(503).json({ error: "Le signalement d'une journée non assurée n'est pas encore disponible. Écrivez à direction@alane.fr." });
        }
        return res.status(500).json({ error: "La journée n'a pas pu être enregistrée. Réessayez." });
      }
      let ecrites = [];
      try { ecrites = JSON.parse(wTexte); } catch { ecrites = []; /* corps vide : traité comme aucune ligne écrite */ }
      if (!Array.isArray(ecrites) || !ecrites.length) {
        return res.status(409).json({ error: "Cette journée est déjà signalée comme non assurée, ou la prestation a changé entre-temps." });
      }
      const annulerEcriture = async (motif) => {
        // Seulement si la ligne vaut encore ce qu'on vient d'écrire : sinon on
        // effacerait une autre écriture faite entre-temps.
        const r = await fetch(`${SUPABASE_URL}/rest/v1/missions?id=eq.${mission_id}&heures_perdues=eq.${apres.heures_perdues}&montant_total=eq.${apres.montant_total}`, {
          method: "PATCH", headers: { ...headers, "Prefer": "return=minimal" }, body: JSON.stringify(avant),
        }).catch(e => ({ ok: false, status: e.message }));
        if (!r.ok) console.error(`[declarer_absence] ⚠️ ${mission_id} ${jour} : absence inscrite mais ${motif}, et l'inscription n'a pas pu être retirée (${r.status}) — À CORRIGER À LA MAIN.`);
      };

      // 2. Le remboursement de la journée : son prix et sa part des frais.
      const aRendre = Math.round((prix + frais) * 100) / 100;
      let rendu = 0;
      if (aRendre > 0 && parWallet) {
        try {
          const profR = await fetch(`${SUPABASE_URL}/rest/v1/profiles?id=eq.${mission.client_id}&select=prepaid_balance`, { headers });
          const profData = await profR.json().catch(() => null);
          if (!profR.ok || !Array.isArray(profData) || !profData[0]) throw new Error(`solde illisible (${profR.status})`);
          const nouveau = Math.round(((Number(profData[0].prepaid_balance) || 0) + aRendre) * 100) / 100;
          // `ecrireVerifie` rend false sans lever : un refus passait pour un
          // recrédit (relecture du 24/12/2026).
          if (!await ecrireVerifie(`${SUPABASE_URL}/rest/v1/profiles?id=eq.${mission.client_id}`, { prepaid_balance: nouveau }, headers, "declarer_absence/recrédit portefeuille")) {
            throw new Error("recrédit refusé par la base");
          }
          rendu = aRendre;
        } catch (e) {
          console.error(`[declarer_absence] recrédit du portefeuille impossible pour ${mission_id} ${jour} :`, e.message);
          await annulerEcriture("le portefeuille n'a pas été recrédité");
          return res.status(500).json({ error: "Le remboursement a échoué — la journée n'a pas été enregistrée. Réessayez." });
        }
      } else if (aRendre > 0 && mission.stripe_payment_intent) {
        try {
          const centimes = await plafonnerRemboursement(Math.round(aRendre * 100), mission, SUPABASE_URL, headers);
          if (centimes > 0) {
            const rf = await fetch("https://api.stripe.com/v1/refunds", {
              method: "POST",
              headers: { "Authorization": `Bearer ${cle}`, "Content-Type": "application/x-www-form-urlencoded", "Idempotency-Key": `absence-${mission_id}-${jour}` },
              // `alane_frais_rendus` : la part de frais de ce remboursement, déjà
              // retirée de `montant_total`. Le dénouement d'un litige ne doit
              // pas la retrancher une seconde fois (api/_resolution.js).
              body: new URLSearchParams({ payment_intent: mission.stripe_payment_intent, amount: String(centimes), reason: "requested_by_customer",
                "metadata[alane_operation]": `absence-${mission_id}-${jour}`,
                "metadata[alane_frais_rendus]": String(Math.min(centimes, Math.round(frais * 100))) }).toString(),
            });
            const rfData = await rf.json().catch(() => null);
            if (!rfData?.id) throw new Error(JSON.stringify(rfData?.error || rfData || rf.status).slice(0, 200));
            rendu = centimes / 100;
          }
        } catch (e) {
          console.error(`[declarer_absence] remboursement Stripe refusé pour ${mission_id} ${jour} :`, e.message);
          await annulerEcriture("le remboursement a échoué");
          return res.status(500).json({ error: "Le remboursement a échoué — la journée n'a pas été enregistrée. Réessayez, ou contactez le support." });
        }
      }

      // 3. Les prestations supplémentaires prévues ce jour-là, réglées à part.
      // Ce qui est parti pour la journée elle-même (prix et frais), avant les
      // prestations supplémentaires, remboursées à part.
      const renduBase = rendu;
      let ajoutsRendus = true;
      if (ajouts.valeur > 0) {
        const rA = await rembourserAjoutsNonFaits(ajouts.parPaiement, cle, `absence-${jour}`, "declarer_absence");
        rendu = Math.round((rendu + (Number(rA.centimes) || 0) / 100) * 100) / 100;
        if (!rA.ok) {
          ajoutsRendus = false;
          console.error(`[declarer_absence] ⚠️ prestations supplémentaires du ${jour} NON remboursées sur ${mission_id} (${ajouts.valeur.toFixed(2)} € dus) — absence enregistrée quand même. À FAIRE À LA MAIN.`);
          await ticketHeuresAjoutees({ missionId: mission_id, evenement: `absence du ${jour}`, contexte: "declarer_absence",
            parPaiement: ajouts.parPaiement || {}, centimesRendus: Number(rA.centimes) || 0, userId: mission.client_id,
            explication: "Journée non assurée : la prestation supplémentaire prévue ce jour-là n'a pas pu être entièrement remboursée." },
          SUPABASE_URL, headers);
        }
      }

      // 4. Chacun est prévenu.
      const jourFr = new Date(`${jour}T12:00:00Z`).toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long", timeZone: "Europe/Paris" });
      const label = mission.titre || mission.metier || "votre prestation";
      // Ce qui est RÉELLEMENT parti. Le remboursement est plafonné à ce que la
      // carte a payé (cashback, remboursements antérieurs) : on annonçait le
      // montant dû même quand rien n'était rendu (relecture du 24/12/2026). Le
      // manque part à l'équipe, qui le règle à la main.
      const renduJournee = Math.min(aRendre, renduBase);
      const manque = Math.round((aRendre - Math.min(aRendre, renduJournee)) * 100) / 100;
      if (manque >= 0.01) {
        console.error(`[declarer_absence] ⚠️ ${mission_id} ${jour} : ${euros(manque)} dus au client NON remboursés automatiquement (cashback ou remboursements antérieurs).`);
        await fetch(`${SUPABASE_URL}/rest/v1/support_tickets`, {
          method: "POST", headers: { ...headers, "Prefer": "return=minimal" },
          body: JSON.stringify({ subject: `[Interne] Journée non assurée — ${euros(manque)} à rembourser — prestation ${String(mission_id).slice(0, 8)}`,
            message: `Journée du ${jour} signalée par ${role}. Dû au client : ${euros(aRendre)} ; remboursé automatiquement : ${euros(Math.min(aRendre, renduJournee))}. `
              + "Le reste n'a pas pu partir (part réglée en cashback, ou paiement déjà en partie rendu). Vérifier dans Stripe et rembourser ou recréditer le cashback.",
            user_id: mission.client_id, status: "open" }),
        }).then(t => { if (!t.ok) console.error(`[declarer_absence] ticket du manque NON créé (${t.status}).`); })
          .catch(e => console.error("[declarer_absence] ticket du manque NON créé :", e.message));
      }
      const montantTexte = euros(Math.min(aRendre, renduJournee)) + (manque >= 0.01 ? ` (le reste, ${euros(manque)}, vous sera rendu par notre équipe)` : "");
      if (role === "prestataire") {
        await notifier({ user_id: mission.client_id, type: "mission", title: "📅 Journée annulée par le prestataire",
          body: `Votre prestataire ne pourra pas assurer la journée du ${jourFr} (« ${label} »). Elle vous est remboursée : ${montantTexte}. Les autres journées sont maintenues.` },
          SUPABASE_URL, headers).catch(e => console.error("[declarer_absence] avis au client non envoyé :", e?.message));
      } else {
        await notifier({ user_id: mission.prestataire_id, type: "mission", title: "📅 Journée signalée par le client",
          body: `Le client a signalé que la journée du ${jourFr} (« ${label} ») n'a pas été assurée : elle ne vous sera pas versée. Si vous êtes intervenu, écrivez à direction@alane.fr.` },
          SUPABASE_URL, headers).catch(e => console.error("[declarer_absence] avis au prestataire non envoyé :", e?.message));
      }
      return res.status(200).json({ ok: true, jour, rembourse: rendu, reste_a_rembourser: manque >= 0.01 ? manque : 0, prix, frais, ajouts: ajouts.valeur, ajouts_rendus: ajoutsRendus });
    }

    if (action === "cancel_in_progress") {
      const caller = await verifyUser(req, SUPABASE_URL, SERVICE_ROLE_KEY);
      if (!caller) return res.status(401).json({ error: "Non authentifié" });
      const { mission_id } = payload;
      if (!mission_id) return res.status(400).json({ error: "mission_id requis" });
      if (!isUuid(mission_id)) return res.status(400).json({ error: "mission_id invalide" });

      const mRes = await fetch(
        `${SUPABASE_URL}/rest/v1/missions?id=eq.${mission_id}&select=id,client_id,prestataire_id,status,stripe_payment_intent,montant_total,metier,sector,date,date_debut,date_fin,heure_debut,hours,actual_hours,tarif_horaire,extra_hours_appliquees,montant_heures_ajoutees,heures_ajoutees_dernier_jour,heures_ajoutees_detail,extra_hours_tarif,heures_perdues,started_at,cancellation_reason,recurrence,arrival_delay_minutes,delay_status,validation_prestataire`,
        { headers }
      );
      const mData = await mRes.json();
      const mission = Array.isArray(mData) && mData[0];
      if (!mission) return res.status(404).json({ error: "Prestation introuvable" });
      // Arrêt par le PRESTATAIRE (malade, blessé, empêché) — décision du
      // propriétaire du projet du 23/12/2026. Même calcul que l'interruption
      // par le client, trois différences :
      //   • les heures du jour sont celles réellement faites, au quart d'heure
      //     inférieur — l'arrondi à l'heure entamée est une règle d'annulation
      //     par le CLIENT (CGPS 8.1) ;
      //   • le client récupère aussi les frais de service de la part non
      //     faite (le prestataire est à l'origine de l'arrêt, CGPS 8.2) ;
      //   • sur une série, seule la journée en cours s'arrête : les suivantes
      //     se signalent une par une (« journée non assurée »).
      const parPrestataire = payload.par === "prestataire";
      if (parPrestataire ? mission.prestataire_id !== caller.id : mission.client_id !== caller.id) {
        return res.status(403).json({ error: "Non autorisé" });
      }
      if (mission.status !== "assigned") return res.status(400).json({ error: "La prestation n'est pas en cours" });
      if (parPrestataire && mission.validation_prestataire) {
        return res.status(409).json({ error: "Vous avez déjà confirmé la fin de cette prestation." });
      }
      if (!mission.heure_debut) return res.status(400).json({ error: "Heure de début non définie sur cette prestation" });
      // « En cours » veut dire DÉMARRÉE, et aujourd'hui dans ses dates. Rien ne
      // le vérifiait : une prestation prévue demain, « interrompue » aujourd'hui
      // après son heure de début, comptait des heures écoulées depuis cette
      // heure-là — elle était close comme faite, et le prestataire payé pour un
      // travail qui n'avait pas eu lieu (relecture du 01/10/2026). Une
      // prestation qui n'a pas démarré s'annule (`cancel_client`), elle ne
      // s'interrompt pas.
      if (!mission.started_at) {
        return res.status(409).json({ error: "La prestation n'a pas démarré : annulez-la plutôt que de l'interrompre." });
      }

      // ── Ce qui a réellement été fait ────────────────────────────────────
      //
      // Sur une prestation récurrente, `hours` est un nombre d'heures PAR JOUR
      // et `date_debut`/`date_fin` bornent la période. Le temps écoulé était
      // compté depuis la PREMIÈRE date, puis plafonné aux heures d'une seule
      // journée : un prestataire ayant travaillé lundi et mardi, interrompu
      // mercredi, perdait ses deux premières journées.
      //
      // On compte donc séparément les journées déjà accomplies et les heures
      // faites aujourd'hui.
      // Heures PAR JOUR. Un décalage refusé sur une prestation d'une journée
      // inscrit la durée retenue dans `actual_hours` (`respond_delay`), et la
      // différence avec `hours` a déjà été rendue au client. Partir de `hours`
      // la lui rendait une seconde fois, et la clôture payait pourtant au
      // prestataire les heures faites : 8 h réservées, une heure de retard
      // refusée, arrêt au bout de 5 h — 4 h rendues en tout au lieu de 3,
      // 5 h versées (relecture du 14/10/2026). Sur plusieurs jours, le retard
      // passe par `heures_perdues` et `actual_hours` reste vide.
      const totalHours = mission.actual_hours !== null && mission.actual_hours !== undefined
        ? Math.max(0, Number(mission.actual_hours) || 0)
        : (Number(mission.hours) || 1);

      const tarifHoraire = Number(mission.tarif_horaire) || 0;
      const joursPrestation = nombreDeJours(mission);
      const estRecurrente = joursPrestation > 1;

      // La journée en cours part de l'heure de début D'AUJOURD'HUI, jamais de
      // la première date : sur une récurrente, elles diffèrent.
      const aujourdHui = dateDuJourFr();
      const premierJourP = String(mission.date_debut || mission.date || "").slice(0, 10);
      const dernierJourP = String(mission.date_fin || mission.date_debut || mission.date || "").slice(0, 10);
      if (premierJourP && (aujourdHui < premierJourP || aujourdHui > dernierJourP)) {
        return res.status(409).json({ error: "La prestation n'a pas lieu aujourd'hui : elle ne peut pas être interrompue maintenant." });
      }
      // La journée déjà écourtée ne l'est pas une seconde fois : chaque appel
      // ajoutait de nouveau ses heures à `heures_perdues`, que le prestataire
      // perdait à la clôture. Le motif écrit lors du premier appel en fait foi.
      const dejaEcourtee = String(mission.cancellation_reason || "").includes(`Journée du ${aujourdHui} écourtée`);
      // Journées déclarées absentes (23/12/2026) : déjà rendues au client. Celle
      // d'aujourd'hui ne s'interrompt pas, et celles à venir ne se rendent pas deux
      // fois quand le client arrête la série.
      const absents = joursAbsents({ jours_absents: await lireJoursAbsents(mission_id, SUPABASE_URL, headers, "cancel_in_progress") }).map(e => e.jour);
      const absentAujourdHui = absents.includes(aujourdHui);
      const absentsAVenir = absents.filter(j => j > aujourdHui).length;
      const absentsJusquAujourdHui = absents.filter(j => j <= aujourdHui).length;
      const debutDuJour = debutPrestationMs(aujourdHui, mission.heure_debut);
      // Un démarrage en retard ne compte pas le retard comme du travail fait,
      // quand il est déjà réglé ailleurs : décalage accepté (fin repoussée) ou
      // refusé sur une journée (durée retenue). Il était facturé au client
      // comme une heure faite (étude d'octobre 2026, `e2e/81`).
      const retardDuJourH = retardADeduireDuJour(mission, aujourdHui, estRecurrente, (ms) => dateDuJourFr(ms));
      const elapsedMs = Math.max(0, debutDuJour === null ? 0 : Date.now() - debutDuJour - retardDuJourH * 3600000);
      const elapsedHours = elapsedMs / 3600000;

      // Arrondi à l'heure entière supérieure (ex: 4h30 → 5h), au bénéfice du
      // prestataire, et plafonné aux heures prévues pour la journée — heures
      // ajoutées à cette journée comprises (06/10/2026).
      const ajoutDuJour = detailAjouts(mission).filter(l => l.jour === aujourdHui).reduce((t, l) => t + l.heures, 0);
      const heuresDuJour = Math.min(parPrestataire ? Math.floor(elapsedHours * 4) / 4 : Math.ceil(elapsedHours), totalHours + ajoutDuJour);
      // Déjà écourtée : ses heures non faites sont déjà comptées.
      const heuresPerduesDuJour = (dejaEcourtee || absentAujourdHui) ? 0 : Math.max(0, totalHours - heuresDuJour);

      // Journées ANTÉRIEURES à aujourd'hui, donc entièrement accomplies. Une
      // prestation d'une seule date n'en compte aucune.
      const premierJour = mission.date_debut || mission.date;
      const joursEcoules = (estRecurrente && premierJour)
        ? Math.max(0, Math.min(
            joursPrestation - 1,
            // `premierJourP` : la date SEULE. `date_debut` est un horodatage
            // (« 2026-09-30 00:00:00+00 ») : y recoller « T00:00:00Z » donnait une
            // date illisible, NaN jours écoulés, des heures perdues vides que la
            // base refusait — écourter une journée d'une série échouait toujours
            // (constaté en recette le 01/10/2026).
            Math.round((new Date(`${aujourdHui}T00:00:00Z`) - new Date(`${premierJourP}T00:00:00Z`)) / 86400000)
          ))
        : 0;

      // Heures dues pour tout ce qui a été fait : les journées complètes
      // derrière nous, plus celles d'aujourd'hui.
      const billedHours = Math.max(0, joursEcoules - absents.filter(j => j < aujourdHui).length) * totalHours + (absentAujourdHui ? 0 : heuresDuJour);

      // Le client choisit ce qu'il advient des journées suivantes. Par défaut
      // on n'arrête QUE la journée en cours : arrêter l'après-midi du mercredi
      // ne doit pas annuler le jeudi et le vendredi sans qu'il l'ait demandé.
      // Sur une prestation d'une seule date, les deux reviennent au même.
      const annulerReste = !estRecurrente || (!parPrestataire && req.body?.annuler_reste === true);
      if (dejaEcourtee && !annulerReste) {
        return res.status(409).json({ error: "Cette journée a déjà été écourtée." });
      }
      // Journées FUTURES abandonnées : seulement quand le client arrête tout.
      // La condition était inversée depuis le 07/09/2026 : « arrêter seulement
      // aujourd'hui » remboursait toutes les journées suivantes — que le
      // prestataire allait pourtant faire, et perdait à la clôture —, et
      // « arrêter tout » n'en remboursait aucune, payant le prestataire pour des
      // jours qu'il ne ferait pas. Masqué tant que l'interruption d'une série
      // échouait toujours (date illisible, corrigée le 01/10/2026) ; relecture
      // du 02/10/2026.
      if (absentAujourdHui && !annulerReste) {
        return res.status(409).json({ error: "Cette journée est signalée comme non assurée : elle vous a déjà été remboursée." });
      }
      const joursRestantsBruts = annulerReste ? Math.max(0, joursPrestation - joursEcoules - 1) : 0;
      // Les journées à venir déjà déclarées absentes sont déjà rendues (23/12/2026).
      const joursRestants = Math.max(0, joursRestantsBruts - (annulerReste ? absentsAVenir : 0));

      const originalMontant = Number(mission.montant_total) || 0;

      // Heures qu'il est convenu de ne pas faire, ajoutées à celles d'une
      // éventuelle interruption antérieure.
      const heuresPerduesAjoutees = heuresPerduesDuJour + joursRestants * totalHours;
      const heuresPerduesTotal = Math.round(
        ((Number(mission.heures_perdues) || 0) + heuresPerduesAjoutees) * 100
      ) / 100;

      // Heures AJOUTÉES (heures supplémentaires du jour, commande modifiée)
      // qui ne seront pas faites : celles des journées annulées, et celles
      // d'aujourd'hui au-delà de ce qui a été travaillé. Elles sont rendues au
      // client sur le paiement qui les avait réglées, et retirées de la part du
      // prestataire. Sans cela, arrêter une série dont la commande avait été
      // modifiée payait au prestataire les heures ajoutées aux journées qui
      // n'auraient pas lieu (06/10/2026). Les frais de service de ces
      // paiements restent acquis, comme pour le reste de la prestation.
      const ajoutsPerdus = ajoutsNonFaits(mission, {
        aujourdHui, heuresFaites: heuresDuJour, heuresBase: totalHours, annulerReste, dejaEcourtee,
      });
      const montantAjoutsRestant = Math.max(0, Math.round(((Number(mission.montant_heures_ajoutees) || 0) - ajoutsPerdus.valeur) * 100) / 100);
      // `montant_total` et `montant_heures_ajoutees` baissent ENSEMBLE : les
      // frais se déduisent de leur différence (`montantsDeCloture`), et ne
      // doivent ni gonfler ni fondre.
      const montantTotalApresAjouts = Math.max(0, Math.round(((Number(mission.montant_total) || 0) - ajoutsPerdus.valeur) * 100) / 100);
      const majAjouts = ajoutsPerdus.valeur > 0
        ? { ...cumulsAjouts(mission, ajoutsPerdus.detail), montant_heures_ajoutees: montantAjoutsRestant }
        : {};

      // LES FRAIS DE SERVICE RESTENT ACQUIS (03/09/2026).
      //
      // Le remboursement se calculait « payé − heures faites × tarif », et cette
      // soustraction rendait au client L'INTÉGRALITÉ DES FRAIS DE SERVICE. Sur
      // une prestation de 4 h à 15 €/h payée 66,10 €, interrompue au bout de
      // 2 h 10 : 45 € au prestataire, 21,10 € au client, et ZÉRO pour ALANE —
      // qui perdait en plus la commission Stripe, jamais restituée sur un
      // remboursement.
      //
      // C'était contraire à la règle appliquée partout ailleurs, écrite dans
      // `_cloture.js` : les frais « rémunèrent la mise en relation, pas les
      // heures ». Une prestation écourtée de trois heures les conservait ; la
      // même interrompue au bout de trois heures les rendait. Et le client qui
      // annulait la veille payait 4,90 € quand celui qui laissait le prestataire
      // se déplacer et travailler ne payait rien.
      //
      // Ils se déduisent de l'encaissement, comme à la clôture, plutôt que de
      // recopier ici la grille tarifaire — une grille recopiée finit par
      // diverger.
      // Le partage passe par `montantsDeCloture`, la seule source du calcul :
      // il retranche les heures non faites de la part du prestataire et déduit
      // les frais de l'encaissement, sans recopier ici la grille tarifaire.
      const partage = montantsDeCloture({ ...mission, heures_perdues: heuresPerduesTotal,
        ...(ajoutsPerdus.valeur > 0 ? { montant_heures_ajoutees: montantAjoutsRestant, montant_total: montantTotalApresAjouts } : {}),
      });
      const proratedAmount = partage.partPrestataire;
      const fraisService   = partage.fraisService;
      const totalClient    = partage.totalClient;

      // Le remboursement porte sur les heures perdues AJOUTÉES aujourd'hui :
      // celles d'une interruption antérieure ont déjà été rendues.
      // B-06: Stripe partial refund — executed BEFORE overwriting montant_total
      // Au tarif de base : la clôture déduit les heures perdues au même tarif
      // (`montantsDeCloture`, api/_cloture.js). Les deux vont ensemble.
      // Arrêt par le prestataire : les frais de service de la part non faite
      // reviennent au client, au prorata des heures prévues.
      // Les frais ne dépendent pas des heures perdues (payé − part prévue) :
      // ceux du partage sont ceux de la réservation.
      const fraisInitiaux = fraisService;
      const heuresPrevues = Math.max(1, totalHours * joursPrestation);
      const fraisRendus = parPrestataire
        ? Math.min(fraisInitiaux, Math.round(fraisInitiaux * Math.min(1, heuresPerduesAjoutees / heuresPrevues) * 100) / 100)
        : 0;
      const refundAmount = Math.max(0, Math.round((heuresPerduesAjoutees * tarifHoraire + fraisRendus) * 100) / 100);
      let stripeRefundId = null;
      // Ce que le client récupère RÉELLEMENT sur sa carte : le remboursement est
      // plafonné à ce qu'elle peut encore rendre, et peut être nul. Le message
      // annonçait le montant dû, même quand rien n'était parti (31/12/2026).
      let rembourseClient = refundAmount;
      const isWalletPaidInProgress = mission.stripe_payment_intent?.startsWith("wallet_");

      // Les heures ajoutées non faites : sans clé Stripe, rien ne pourrait être
      // rendu — on n'interrompt pas.
      const cleAjouts = (process.env.STRIPE_SECRET_KEY || "").replace(/\s/g, "");
      if (ajoutsPerdus.valeur > 0 && !cleAjouts) {
        return res.status(500).json({ error: "Le remboursement des heures ajoutées est indisponible — la prestation n'a pas été interrompue. Réessayez, ou contactez le support." });
      }

      if (refundAmount > 0 && isWalletPaidInProgress) {
        // Remboursement proraté sur le wallet prépayé
        try {
          const profR = await fetch(`${SUPABASE_URL}/rest/v1/profiles?id=eq.${mission.client_id}&select=prepaid_balance`, { headers });
          const profData = await profR.json().catch(() => null);
          // Solde illisible : lu comme 0, le recrédit effacerait le reste du portefeuille.
          if (!profR.ok || !Array.isArray(profData) || !profData[0]) throw new Error(`solde illisible (${profR.status})`);
          const currentBal = Number(profData[0].prepaid_balance || 0);
          const newBal = Math.round((currentBal + refundAmount) * 100) / 100;
          await ecrireVerifie(`${SUPABASE_URL}/rest/v1/profiles?id=eq.${mission.client_id}`,
            { prepaid_balance: newBal }, headers, "cancel_in_progress/recrédit portefeuille");
        } catch (e) {
          console.error("[cancel_in_progress] wallet refund failed:", e.message);
        }
      } else if (refundAmount > 0 && mission.stripe_payment_intent && !isWalletPaidInProgress) {
        // Stripe refund is mandatory when a payment was captured — abort cancellation on failure
        const STRIPE_SECRET_KEY_CANCEL = (process.env.STRIPE_SECRET_KEY || "").replace(/\s/g, "");
        if (!STRIPE_SECRET_KEY_CANCEL) {
          return res.status(500).json({ error: "Stripe non configuré — la prestation n'a pas été annulée. Contactez le support." });
        }
        try {
          // Plafonné à ce que la carte a réellement supporté : une part du
          // prix a pu être réglée en cashback, et Stripe refuse de rendre plus
          // qu'il n'a prélevé — ce qui laisserait la prestation annulée et le
          // client sans son remboursement.
          const refundCents = await plafonnerRemboursement(Math.round(refundAmount * 100), mission, SUPABASE_URL, headers);
          // L'issue fait partie de l'étiquette, comme de la clé d'idempotence : une
          // journée écourtée le matin puis la prestation arrêtée l'après-midi font
          // deux remboursements, que la reprise d'un essai perdu ne doit pas
          // confondre (relecture du 31/12/2026).
          const operationArret = `arret-${mission_id}-${aujourdHui}-${annulerReste ? "fin" : "jour"}`;
          // Plus rien de remboursable sur la carte (remboursements antérieurs,
          // part réglée en cashback) : Stripe refuse un montant nul, et l'arrêt
          // était refusé à chaque essai (relecture du 30/12/2026).
          // Plafond nul au second essai d'un arrêt dont la réponse s'est perdue :
          // le premier essai a peut-être vidé la carte. On le cherche avant de
          // conclure que rien n'a été rendu (relecture du 01/01/2027).
          const dejaFait = !(refundCents > 0)
            ? await remboursementDejaFait(mission.stripe_payment_intent, operationArret, STRIPE_SECRET_KEY_CANCEL)
            : null;
          const rfRes = !(refundCents > 0) ? null : await fetch("https://api.stripe.com/v1/refunds", {
            method: "POST",
            headers: {
              "Authorization": `Bearer ${STRIPE_SECRET_KEY_CANCEL}`,
              "Content-Type": "application/x-www-form-urlencoded",
              // Une clé PAR JOUR et par issue : une série écourtée un lundi puis
              // un mardi faisait réutiliser au mardi la clé du lundi, avec un
              // autre montant — Stripe refusait, et le mardi ne pouvait plus
              // être écourté.
              "Idempotency-Key": `refund-cancel-inprogress-${mission_id}-${aujourdHui}-${annulerReste ? "fin" : "jour"}`,
            },
            body: new URLSearchParams({
              payment_intent: mission.stripe_payment_intent,
              amount: String(refundCents),
              reason: "requested_by_customer",
              "metadata[alane_operation]": operationArret,
              "metadata[mission]": mission_id,
              // Les frais rendus (arrêt par le prestataire) sont déjà retirés de
              // `montant_total` : le litige ne doit pas les déduire une seconde
              // fois (remboursementsDuPaiement, relecture du 25/12/2026).
              ...(fraisRendus > 0 ? { "metadata[alane_frais_rendus]": String(Math.min(refundCents ?? Math.round(refundAmount * 100), Math.round(fraisRendus * 100))) } : {}),
            }).toString(),
          });
          let rfData = rfRes ? await rfRes.json() : (dejaFait ? { id: dejaFait.id, amount: dejaFait.centimes } : null);
          // Second essai après une réponse perdue : le plafond a baissé du
          // remboursement déjà fait, le montant diffère et Stripe refuse la même
          // clé. Le remboursement du jour existe déjà : on le reprend.
          if (rfRes && !rfData?.id && rfData?.error?.type === "idempotency_error") {
            const existant = await remboursementDejaFait(mission.stripe_payment_intent, operationArret, STRIPE_SECRET_KEY_CANCEL);
            if (existant) rfData = { id: existant.id, amount: existant.centimes };
          }
          if (!rfData?.id && !rfRes) {
            rembourseClient = 0;
            console.warn(`[cancel_in_progress] ${mission_id} : rien de remboursable sur la carte (${refundAmount} € dus) — arrêt sans remboursement Stripe.`);
          } else if (rfData?.id) {
            stripeRefundId = rfData.id;
            // Le montant du remboursement lui-même : au second essai, le
            // plafond recalculé a déjà baissé de ce qui a été rendu.
            rembourseClient = Math.min(refundAmount, (Number(rfData.amount ?? refundCents) || 0) / 100);
            console.log("[cancel_in_progress] Stripe partial refund ok:", rfData.id, "amount:", refundCents);
          } else {
            console.error("[cancel_in_progress] Stripe refund failed:", JSON.stringify(rfData));
            return res.status(500).json({ error: "Le remboursement Stripe a échoué — la prestation n'a pas été annulée. Contactez le support." });
          }
        } catch (e) {
          console.error("[cancel_in_progress] Stripe refund exception:", e.message);
          return res.status(500).json({ error: "Le remboursement Stripe a échoué — la prestation n'a pas été annulée. Contactez le support." });
        }
      }

      // Les heures ajoutées non faites APRÈS le remboursement de la prestation
      // (relecture du 13/11/2026, comme le désistement le 12/11). Rendues
      // avant, un échec du remboursement arrêtait l'interruption : la
      // prestation restait entière, avec des heures ajoutées déjà rendues au
      // client — que la clôture aurait payées au prestataire. Un échec ICI
      // n'arrête plus rien : la prestation est écourtée comme prévu (le
      // prestataire n'est pas payé de ces heures), et l'argent dû au client est
      // signalé pour être rendu à la main. Un nouvel essai ne rembourse pas
      // deux fois (étiquette par paiement, jour et issue).
      // Rendues ou non : ce que le client lit, et ce que l'équipe doit faire,
      // en dépendent (relecture du 13/11/2026, après-midi).
      let ajoutsRendus = true, ajoutsRendusEuros = ajoutsPerdus.valeur, ticketAjouts = false;
      if (ajoutsPerdus.valeur > 0) {
        const rAjouts = await rembourserAjoutsNonFaits(ajoutsPerdus.parPaiement, cleAjouts, `${aujourdHui}-${annulerReste ? "fin" : "jour"}`, "cancel_in_progress");
        // Ce que Stripe a RÉELLEMENT rendu : plafonné au reste remboursable,
        // il peut être inférieur au voulu même quand tout réussit.
        ajoutsRendusEuros = (Number(rAjouts.centimes) || 0) / 100;
        if (!rAjouts.ok) {
          ajoutsRendus = false;
          console.error(`[cancel_in_progress] ⚠️ heures ajoutées NON remboursées sur ${mission_id} (${ajoutsPerdus.valeur.toFixed(2)} € dus, `
            + `${((Number(rAjouts.centimes) || 0) / 100).toFixed(2)} € rendus avant l'échec, paiements ${Object.keys(ajoutsPerdus.parPaiement || {}).join(", ")}) — prestation écourtée quand même. À FAIRE À LA MAIN.`);
          // L'événement distingue la journée écourtée de l'arrêt de toute la
          // prestation, comme l'étiquette des remboursements : les deux, le même
          // jour, ont chacun leur ticket.
          ticketAjouts = await ticketHeuresAjoutees({ missionId: mission_id, evenement: `interruption ${aujourdHui} (${annulerReste ? "arrêt" : "journée"})`, contexte: "cancel_in_progress",
            parPaiement: ajoutsPerdus.parPaiement || {}, centimesRendus: Number(rAjouts.centimes) || 0,
            userId: mission.client_id || caller.id,
            explication: "Interruption par le client : les heures ajoutées non faites n'ont pas toutes pu être remboursées. Le prestataire n'en sera pas payé." },
          SUPABASE_URL, headers);
        }
      }

      // Mettre à jour la mission.
      //
      // Le résultat n'était pas vérifié, et le PATCH échouait : il écrivait
      // `cancellation_reason`, colonne qui n'existait pas. PostgREST répond 400
      // et n'applique RIEN — pas seulement la colonne fautive. Le client était
      // donc remboursé au prorata chez Stripe pendant que la prestation restait
      // `assigned` avec son montant d'origine : elle se clôturait normalement à
      // son terme, et le prestataire était payé sur le montant complet.
      //
      // Le remboursement est déjà parti à ce stade. On ne peut pas revenir en
      // arrière, mais on doit le dire — franchement, et dans les journaux.
      // Le versement d'une prestation ARRÊTÉE est programmé dans cette même
      // écriture, conditionnée à `status=eq.assigned` : écrit à part et sans
      // condition, il pouvait croiser une validation (`complete`) du même
      // instant — la dernière écriture fixait le montant, et le prestataire
      // pouvait être payé en entier d'heures déjà rendues au client — ou
      // échouer seul, et le prestataire n'était jamais payé (relecture du
      // 11/11/2026). La prestation reprise demain n'a rien à programmer.
      //
      // La prestation s'arrête AUJOURD'HUI : le délai de 48 h part de la fin de
      // la journée en cours, pas de celle de la dernière journée prévue — qui
      // n'aura pas lieu. Sans cette coupe, une série de dix jours arrêtée le
      // deuxième faisait attendre au prestataire huit jours de plus un argent
      // dû pour un travail fait (relecture du 02/10/2026).
      const echeanceInterruption = new Date(echeanceVersementMs({ ...mission, date_fin: aujourdHui })).toISOString();
      // Rien à verser (aucune heure due) : le versement est ANNULÉ explicitement.
      // Laissé vide, une validation du même instant gardait son versement
      // complet en attente (relecture du 13/11/2026).
      const versementInterruption = !(annulerReste && mission.prestataire_id) ? {}
        : proratedAmount > 0
          ? { payout_status: "pending", payout_due_at: echeanceInterruption, payout_amount: proratedAmount }
          : { payout_status: "annule", payout_amount: 0 };
      // La condition laisse passer une prestation que la validation (`complete`,
      // ou la validation automatique) vient de clore À L'INSTANT, versement
      // encore en attente : le remboursement ci-dessus est déjà parti, et c'est
      // cette écriture qui doit fixer le versement au prorata. Limitée à
      // `assigned`, comme le 11/11/2026, elle ne s'appliquait pas — client
      // remboursé ET prestataire payé en entier (relecture du 12/11/2026).
      // Jamais un litige, une annulation, ni un versement déjà parti.
      const filtreAnnul = annulerReste
        ? "&status=in.(assigned,completed)&or=(payout_status.is.null,payout_status.eq.pending)"
        : "&status=eq.assigned";
      const majAnnul = await fetch(`${SUPABASE_URL}/rest/v1/missions?id=eq.${mission_id}${filtreAnnul}`, {
        method: "PATCH",
        headers: { ...headers, "Prefer": "return=representation" },
        // DEUX ISSUES, selon ce que le client a choisi.
        //
        // « Arrêter toute la prestation » : elle se clôture. `completed` et non
        // `cancelled`, parce que le versement automatique ne relève que les
        // prestations terminées — en `cancelled`, le prestataire dépendait d'un
        // virement fait à la main, et un courriel manqué suffisait à ce que
        // quelqu'un qui avait travaillé ne soit jamais payé.
        //
        // « Arrêter seulement aujourd'hui » : la prestation RESTE `assigned` et
        // reprend demain. On n'enregistre que les heures non faites ; le solde
        // se fera à la clôture normale. `montant_total` n'est PAS réécrit : il
        // documente l'encaissement d'origine, dont `montantsDeCloture` déduit
        // les frais de service. Le ramener au net effacerait cette trace, et la
        // clôture finale ne retrouverait plus les frais.
        body: JSON.stringify(annulerReste
          ? {
              status: "completed",
              validation_client: true,
              // Décalage non arbitré sur une journée : la durée plafonnée, comme à
              // la validation (`complete`) — la facture lit `actual_hours`, et
              // annonçait sinon une heure de plus que le versement.
              actual_hours: partage.ajustementRetard && !partage.ajustementRetard.unJour
                ? partage.ajustementRetard.apres : totalHours,
              heures_perdues: heuresPerduesTotal,
              ...majAjouts,
              montant_total: Math.max(0, Math.round((totalClient - fraisRendus) * 100) / 100),
              cancellation_reason: `${parPrestataire ? "Arrêtée par le prestataire" : "Interrompue en cours"} — ${billedHours}h dues sur ${totalHours * joursPrestation}h prévues`,
              ...versementInterruption,
            }
          : {
              heures_perdues: heuresPerduesTotal,
              ...majAjouts,
              ...((ajoutsPerdus.valeur > 0 || fraisRendus > 0)
                ? { montant_total: Math.max(0, Math.round(((ajoutsPerdus.valeur > 0 ? montantTotalApresAjouts : originalMontant) - fraisRendus) * 100) / 100) }
                : {}),
              cancellation_reason: `Journée du ${aujourdHui} écourtée${parPrestataire ? " par le prestataire" : ""} — ${heuresDuJour}h faites sur ${totalHours}h prévues`,
            }),
      });
      const lignesAnnul = await majAnnul.json().catch(() => []);
      if (!majAnnul.ok || !Array.isArray(lignesAnnul) || lignesAnnul.length === 0) {
        console.error(`[cancel_in_progress] clôture NON enregistrée pour ${mission_id} (${majAnnul.status}) : `
          + `${JSON.stringify(lignesAnnul).slice(0, 300)} — le client a été remboursé de `
          + `${Number(refundAmount || 0).toFixed(2)} € mais la prestation reste ouverte. À reprendre à la main.`);
        return res.status(500).json({
          error: "Vous avez été remboursé, mais la prestation n'a pas pu être clôturée. "
               + "Écrivez à direction@alane.fr en indiquant la date : nous la fermons manuellement.",
        });
      }

      // Prestation arrêtée : elle se clôt, et compte au quota du mois pour les
      // journées faites — hier et aujourd'hui sur une série arrêtée le deuxième
      // jour, pas les journées annulées. Elle quittait les « en cours » sans y
      // être ajoutée : la place se libérait (relecture du 15/10/2026, `e2e/96`).
      if (annulerReste && proratedAmount > 0 && mission.prestataire_id) {
        await compterAuQuota(mission.prestataire_id, Math.max(1, joursPrestation - joursRestantsBruts - absentsJusquAujourdHui), SUPABASE_URL, headers, "cancel_in_progress", mission);
      }

      // Décalage jamais arbitré, prestation arrêtée : elle se clôt ICI, et la
      // clôture plafonne les heures (`montantsDeCloture`). Comme les cinq autres
      // clôtures, elle rend au client les heures retirées — celle-ci les gardait
      // (étude d'octobre 2026, `e2e/81`). Clé d'idempotence de _decalage.js :
      // une seule fois par prestation.
      let renduRetard = 0;
      if (annulerReste && partage.ajustementRetard) {
        const rr = await rembourserHeuresRetirees({
          mission: { ...mission, id: mission_id },
          euros: valeurHeuresRetirees(mission, partage.ajustementRetard.avant, partage.ajustementRetard.apres),
          supabaseUrl: SUPABASE_URL, headers, contexte: "cancel_in_progress/decalage",
        });
        if (rr.ok) renduRetard = (Number(rr.centimes) || 0) / 100;
      }

      // Le versement entre dans le circuit normal, avec son échéance.
      //
      // UNIQUEMENT si la prestation est arrêtée. Une prestation qui reprend
      // demain n'est pas terminée : programmer son versement aujourd'hui
      // paierait le prestataire avant qu'il ait fait les journées restantes, et
      // le montant figé serait faux. Elle se règle à sa clôture normale, qui
      // déduira `heures_perdues`.
      //
      // Le montant est FIGÉ ici et non recalculé au moment du virement : il
      // porte sur les heures réellement effectuées, que `actual_hours` vient
      // d'enregistrer. Le délai reste celui de l'article 17.1 des CGPS — le
      // client garde ses quarante-huit heures pour signaler un problème, même
      // sur une prestation qu'il a lui-même interrompue.
      if (versementInterruption.payout_amount) {
        console.log(`[cancel_in_progress] versement de ${proratedAmount.toFixed(2)} € programmé `
          + `au ${echeanceInterruption} — prestation ${mission_id}`);
      }

      // Réservation HEBDOMADAIRE : interrompre la séance du jour ne met pas fin
      // à la série. La clôture par le client (`complete`), la validation
      // automatique et le back-office programment tous la semaine suivante ;
      // l'interruption ne le faisait pas, et la série s'arrêtait sans que
      // personne en soit prévenu (relecture du 03/10/2026). Pour arrêter la
      // série, le client annule la semaine suivante, comme toute réservation.
      //
      // Le client peut aussi demander l'arrêt de la série en même temps
      // (`arreter_serie`, décision d'Alexandre du 04/10/2026) : la récurrence est
      // alors retirée de cette séance, et aucune semaine suivante n'est créée —
      // même effet que l'action `arreter_serie`, la séance interrompue étant la
      // dernière de la série.
      if (annulerReste && mission.recurrence && !parPrestataire && req.body?.arreter_serie === true) {
        const arret = await ecrireVerifie(`${SUPABASE_URL}/rest/v1/missions?id=eq.${mission_id}`,
          { recurrence: null }, headers, `cancel_in_progress/arrêt de la série ${mission_id}`);
        console.log(`[cancel_in_progress] série de ${mission_id} arrêtée à la demande du client${arret ? "" : " — ÉCRITURE REFUSÉE"}`);
      } else if (annulerReste && mission.recurrence) {
        const serie = await programmerOccurrenceSuivante(mission_id, SUPABASE_URL, headers)
          .catch(e => { console.error(`[cancel_in_progress] série de ${mission_id} :`, e.message); return { mode: "echec" }; });
        console.log(`[cancel_in_progress] série de ${mission_id} → ${serie.mode}${serie.mission_id ? ` (${serie.mission_id})` : ""}`);
      }

      // ── Ce qu'on annonce, dit une seule fois ──────────────────────────────
      //
      // Les deux issues ne se racontent pas de la même façon. « Vous serez
      // payé(e) pour 6 h » est faux quand la prestation reprend demain : rien
      // n'est versé ce jour-là, et le montant dû n'est pas encore connu. Une
      // annonce fausse sur de l'argent vaut une panne.
      const eur  = (n) => Number(n || 0).toFixed(2).replace(".", ",");
      const nbh  = (n) => String(Math.round(Number(n || 0) * 100) / 100).replace(".", ",");
      const jourFr = new Date(`${aujourdHui}T12:00:00Z`).toLocaleDateString("fr-FR", { dateStyle: "long", timeZone: "Europe/Paris" });

      const resumeIssue = annulerReste
        ? `La prestation est arrêtée définitivement : ${nbh(billedHours)}h dues sur les ${nbh(totalHours * joursPrestation)}h prévues.`
        : `Seule la journée du ${jourFr} est écourtée : ${nbh(heuresDuJour)}h faites sur ${nbh(totalHours)}h prévues. La prestation reprend comme prévu.`;

      const reglementIssue = annulerReste
        ? `Vous serez réglé(e) ${eur(proratedAmount)} € HT, versés automatiquement à la fermeture du délai de 48 h.`
        : `Les ${nbh(heuresPerduesAjoutees)}h non faites aujourd'hui seront déduites de votre règlement final. Le reste de la prestation est inchangé.`;

      // Récupérer infos prestataire (email + téléphone)
      let prestaEmail = null;
      let prestaPhone = null;
      let prestaName = "";
      if (mission.prestataire_id) {
        try {
          const uRes = await fetch(`${SUPABASE_URL}/auth/v1/admin/users/${mission.prestataire_id}`, { headers });
          const uData = await uRes.json();
          prestaEmail = uData.email || null;
          prestaPhone = uData.user_metadata?.telephone || null;
          prestaName = [uData.user_metadata?.prenom, uData.user_metadata?.nom].filter(Boolean).join(" ") || "Prestataire";
        } catch (e) { console.error("[missions] coordonnées du prestataire illisibles :", e.message); }
      }

      // Récupérer email client pour le ticket
      let clientEmail = null;
      try {
        const uRes = await fetch(`${SUPABASE_URL}/auth/v1/admin/users/${mission.client_id}`, { headers });
        const uData = await uRes.json();
        clientEmail = uData.email || null;
      } catch (e) { console.error("[missions] email du client illisible :", e.message); }

      const missionLabel = mission.metier || mission.sector || "Prestation";

      // Email au prestataire
      const RESEND_API_KEY = (process.env.RESEND_API_KEY || "").replace(/\s/g, "");
      const RESEND_FROM    = process.env.RESEND_FROM || "ALANE <onboarding@resend.dev>";
      // Arrêt par le prestataire : c'est le CLIENT qu'il faut prévenir ; le
      // prestataire, à l'origine de l'arrêt, reçoit la confirmation à l'écran.
      if (RESEND_API_KEY && prestaEmail && !parPrestataire) {
        await fetch("https://api.resend.com/emails", {
          method: "POST",
          headers: { "Authorization": `Bearer ${RESEND_API_KEY}`, "Content-Type": "application/json" },
          body: resendBody({
            from: RESEND_FROM,
            to: prestaEmail,
            subject: annulerReste
              ? `💶 Prestation interrompue — vous serez payé(e) ${eur(proratedAmount)} € HT`
              : `⏱️ Journée écourtée — ${nbh(heuresDuJour)}h au lieu de ${nbh(totalHours)}h`,
            html: `<div style="font-family:sans-serif;max-width:520px;margin:auto;padding:24px;background:#f4f4f7;border-radius:12px">
              <h2 style="color:#050E20">${annulerReste ? "Prestation interrompue par le client" : "Journée écourtée par le client"}</h2>
              <p style="color:#444">Bonjour ${esc(prestaName)},</p>
              <p style="color:#444">${annulerReste
                ? `Le client a mis fin à la prestation <strong>${esc(missionLabel)}</strong> avant son terme prévu.`
                : `Le client a écourté la journée d'aujourd'hui sur la prestation <strong>${esc(missionLabel)}</strong>. <strong>Elle n'est pas annulée</strong> : les journées suivantes sont maintenues.`}</p>
              <div style="background:#fff;border-radius:10px;padding:16px;margin:20px 0;border-left:4px solid #7C6FE0">
                <table style="width:100%;font-size:14px;color:#333">
                  <tr><td style="padding:5px 0;color:#666">${annulerReste ? "Durée prévue" : "Durée prévue aujourd'hui"}</td><td style="font-weight:700">${nbh(annulerReste ? totalHours * joursPrestation : totalHours)}h</td></tr>
                  <tr><td style="padding:5px 0;color:#666">Effectué aujourd'hui</td><td style="font-weight:700">${nbh(heuresDuJour)}h (arrondi heure supérieure)</td></tr>
                  <tr><td style="padding:5px 0;color:#666">Tarif horaire</td><td style="font-weight:700">${eur(tarifHoraire)} € HT/h</td></tr>
                  ${annulerReste
                    ? `<tr><td style="padding:5px 0;color:#666;border-top:1px solid #eee;padding-top:10px">Montant dû</td><td style="font-weight:800;color:#10D98F;font-size:17px;border-top:1px solid #eee;padding-top:10px">${eur(proratedAmount)} € HT</td></tr>`
                    : `<tr><td style="padding:5px 0;color:#666;border-top:1px solid #eee;padding-top:10px">Heures déduites</td><td style="font-weight:700;color:#7C6FE0;border-top:1px solid #eee;padding-top:10px">${nbh(heuresPerduesAjoutees)}h</td></tr>`}
                </table>
              </div>
              <p style="color:#444;font-size:13px">${reglementIssue}</p>
              <p style="color:#888;font-size:12px;margin-top:24px">L'équipe ALANE · <a href="https://www.alane.fr" style="color:#7C6FE0;text-decoration:none;">www.alane.fr</a></p>
            </div>`,
          }),
        }).catch(e => console.error("[missions/cancel_in_progress] échec ignoré :", e?.message));
      }

      // SMS au prestataire via Brevo
      const BREVO_KEY_CANCEL = (process.env.BREVO_API_KEY || "").replace(/\s/g, "");
      if (BREVO_KEY_CANCEL && prestaPhone && !parPrestataire) {
        await fetch("https://api.brevo.com/v3/transactionalSMS/sms", {
          method: "POST",
          headers: { "api-key": BREVO_KEY_CANCEL, "Content-Type": "application/json" },
          body: JSON.stringify({
            sender: "ALANE",
            recipient: prestaPhone.startsWith("+") ? prestaPhone : `+33${prestaPhone.replace(/^0/, "")}`,
            content: `Prestation "${missionLabel}" : ${resumeIssue} ${reglementIssue}`,
          }),
        }).catch(e => console.error("[missions/cancel_in_progress] échec ignoré :", e?.message));
      }

      if (parPrestataire && mission.client_id) {
        const rendu = refundAmount > 0 && rembourseClient + 0.005 < refundAmount
          ? `${eur(rembourseClient)} € vous sont remboursés sur votre carte, sur ${eur(refundAmount)} € dus : le reste avait déjà été remboursé ou réglé en cashback`
          : `${eur(refundAmount)} € vous ${refundAmount > 0 ? "sont remboursés, frais de service de la part non faite compris" : "sont dus : rien n'est à rembourser"}`;
        await notifier({
            user_id: mission.client_id,
            type: "mission",
            title: annulerReste ? "Prestation arrêtée par le prestataire" : "Journée écourtée par le prestataire",
            body: annulerReste
              ? `Votre prestataire a dû arrêter « ${missionLabel} » : ${nbh(heuresDuJour)}h faites sur ${nbh(totalHours)}h prévues. ${rendu}.`
              : `Votre prestataire a dû arrêter la journée du ${jourFr} (« ${missionLabel} ») : ${nbh(heuresDuJour)}h faites sur ${nbh(totalHours)}h prévues. ${rendu}. Les autres journées sont maintenues.`,
          }, SUPABASE_URL, headers).catch(e => console.error("[missions/cancel_in_progress] client non prévenu :", e?.message));
      }

      // Notification in-app au prestataire
      if (mission.prestataire_id && !parPrestataire) {
        await notifier({
            user_id: mission.prestataire_id,
            type: "mission",
            title: annulerReste ? "Prestation interrompue — paiement prorata 💶" : "Journée écourtée par le client ⏱️",
            body: `Prestation "${missionLabel}" : ${resumeIssue} ${reglementIssue}`,
          }, SUPABASE_URL, headers).catch(e => console.error("[missions/cancel_in_progress] échec ignoré :", e?.message));
      }

      // Ticket admin pour traiter le remboursement partiel
      if (mission.stripe_payment_intent) {
        await fetch(`${SUPABASE_URL}/rest/v1/support_tickets`, {
          method: "POST",
          headers: { ...headers, "Prefer": "return=minimal" },
          body: JSON.stringify({
            subject: annulerReste
              ? `[ARRÊT EN COURS] Prestation ${mission_id.slice(0,8)} — paiement partiel ${nbh(billedHours)}h / ${eur(proratedAmount)} € HT`
              : `[JOURNÉE ÉCOURTÉE] Prestation ${mission_id.slice(0,8)} — ${nbh(heuresPerduesAjoutees)}h non faites le ${aujourdHui}`,
            message: `${annulerReste ? `Prestation interrompue par ${parPrestataire ? "le PRESTATAIRE" : "le client"} en cours d'exécution — ARRÊTÉE.` : `Journée écourtée par ${parPrestataire ? "le PRESTATAIRE" : "le client"} — la prestation CONTINUE.`}${parPrestataire ? ` Frais de service rendus : ${eur(fraisRendus)} €.` : ""}\n\nMission : ${missionLabel}\nPrestataire : ${prestaName} (${prestaEmail || mission.prestataire_id})\nClient : ${clientEmail || caller.id}\n\nJours de la prestation : ${joursPrestation}\nHeures par jour : ${nbh(totalHours)}h\nJournée du ${aujourdHui} : ${nbh(heuresDuJour)}h faites (arrondi supérieur)\nHeures non faites ajoutées : ${nbh(heuresPerduesAjoutees)}h\nHeures non faites cumulées : ${nbh(heuresPerduesTotal)}h\nMontant initial client : ${eur(originalMontant)} €\nRemboursement client : ${eur(refundAmount)} € ${stripeRefundId ? `(✅ effectué — ${stripeRefundId})` : (refundAmount > 0 ? "(⚠️ ÉCHEC — à traiter manuellement)" : "(aucun)")}\nPaymentIntent Stripe : ${mission.stripe_payment_intent}\n\n${annulerReste
              ? `Part prestataire : ${eur(proratedAmount)} € HT, versée automatiquement à la fermeture du délai de 48 h — rien à faire.`
              : `Aucun versement programmé : la prestation se clôturera normalement à son terme, et les ${nbh(heuresPerduesTotal)}h non faites seront déduites de la part du prestataire à ce moment-là.`}\nFrais de service conservés par ALANE : ${eur(fraisService - fraisRendus)} €`,
            user_email: clientEmail,
            user_id: mission.client_id,
            status: "open",
          }),
        }).catch(e => console.error("[missions/cancel_in_progress] échec ignoré :", e?.message));

        // Email admin
        const ADMIN_EMAIL = process.env.ADMIN_EMAIL;
        if (RESEND_API_KEY && ADMIN_EMAIL) {
          await fetch("https://api.resend.com/emails", {
            method: "POST",
            headers: { "Authorization": `Bearer ${RESEND_API_KEY}`, "Content-Type": "application/json" },
            body: resendBody({
              from: RESEND_FROM,
              to: ADMIN_EMAIL,
              subject: annulerReste
                ? `[INFO] Arrêt en cours — ${missionLabel} — ${nbh(billedHours)}h / ${eur(proratedAmount)} € HT`
                : `[INFO] Journée écourtée — ${missionLabel} — ${nbh(heuresPerduesAjoutees)}h non faites`,
              html: `<div style="font-family:sans-serif;max-width:520px;margin:auto;padding:24px;background:#f4f4f7;border-radius:12px">
                <h2 style="color:#050E20">${annulerReste ? "⚠️ Prestation interrompue en cours d'exécution" : "⏱️ Journée écourtée — la prestation continue"}</h2>
                <table style="width:100%;border-collapse:collapse;font-size:14px">
                  <tr><td style="padding:6px 0;color:#666">Prestation</td><td style="font-weight:700">${esc(missionLabel)}</td></tr>
                  <tr><td style="padding:6px 0;color:#666">Prestataire</td><td style="font-weight:700">${esc(prestaName)} — ${esc(prestaEmail||"—")}</td></tr>
                  <tr><td style="padding:6px 0;color:#666">Client</td><td>${esc(clientEmail||caller.id)}</td></tr>
                  <tr><td style="padding:6px 0;color:#666">Jours / heures par jour</td><td>${joursPrestation} × ${nbh(totalHours)}h</td></tr>
                  <tr><td style="padding:6px 0;color:#666">Journée du ${aujourdHui}</td><td>${nbh(heuresDuJour)}h faites</td></tr>
                  <tr><td style="padding:6px 0;color:#666">Heures non faites cumulées</td><td style="font-weight:700;color:#7C6FE0">${nbh(heuresPerduesTotal)}h</td></tr>
                  <tr><td style="padding:6px 0;color:#666">Remboursement client</td><td style="font-weight:700">${eur(refundAmount)} €</td></tr>
                  ${ajoutsPerdus.valeur > 0 ? `<tr><td style="padding:6px 0;color:#666">Heures ajoutées non faites</td><td style="font-weight:700">${nbh(ajoutsPerdus.heures)}h — ${ajoutsRendus ? `${euros(ajoutsRendusEuros)} remboursés sur les paiements de prolongation${ajoutsRendusEuros + 0.005 < ajoutsPerdus.valeur ? ` (sur ${euros(ajoutsPerdus.valeur)} dus : le reste avait déjà été rendu)` : ""}` : `${euros(ajoutsPerdus.valeur)} dus — NON remboursés en entier (${euros(ajoutsRendusEuros)} rendus avant l'échec Stripe) — ${ticketAjouts ? "ticket interne ouvert" : "ticket interne NON créé, voir les journaux"}, à rembourser à la main`}</td></tr>` : ""}
                  ${annulerReste ? `<tr><td style="padding:6px 0;color:#666">Montant prestataire</td><td style="font-weight:700;color:#10D98F">${eur(proratedAmount)} € HT</td></tr>` : ""}
                  <tr><td style="padding:6px 0;color:#666">Frais de service conservés</td><td style="font-weight:700;color:#7C6FE0">${eur(fraisService - fraisRendus)} €</td></tr>
                  <tr><td style="padding:6px 0;color:#666">PaymentIntent</td><td style="font-size:12px">${mission.stripe_payment_intent}</td></tr>
                </table>
                <p style="margin-top:16px;font-size:13px;color:#666">
                  ${stripeRefundId
                    ? `Remboursement de ${eur(refundAmount)} € déjà effectué automatiquement (${stripeRefundId}).`
                    : (refundAmount > 0 && rembourseClient === 0 && !isWalletPaidInProgress && mission.stripe_payment_intent
                        ? `Rien de remboursable sur la carte (${eur(refundAmount)} € dus : déjà remboursés ou réglés en cashback) — vérifier sur <a href="https://dashboard.stripe.com/payments/${mission.stripe_payment_intent}" style="color:#7C6FE0">Stripe</a>.`
                        : refundAmount > 0
                        ? `⚠️ Remboursement de ${eur(refundAmount)} € NON effectué — à traiter sur <a href="https://dashboard.stripe.com/payments/${mission.stripe_payment_intent}" style="color:#7C6FE0">Stripe</a>.`
                        : "Aucun remboursement dû.")}<br>
                  ${annulerReste
                    ? `Rien à faire pour le prestataire — ${eur(proratedAmount)} € HT versés automatiquement sous 48 h.`
                    : "Rien à faire : la prestation se clôturera normalement à son terme, heures non faites déduites."}
                </p>
                <p style="margin-top:16px;font-size:12px;color:#888">L'équipe ALANE · <a href="https://www.alane.fr" style="color:#7C6FE0;text-decoration:none;">www.alane.fr</a></p>
              </div>`,
            }),
          }).catch(e => console.error("[missions/cancel_in_progress] échec ignoré :", e?.message));
        }
      }

      return res.status(200).json({
        success: true,
        annulee: annulerReste,
        billedHours,
        heuresDuJour,
        heuresPerdues: heuresPerduesTotal,
        // Ce qui est réellement parti : des heures ajoutées non rendues ne
        // sont pas annoncées au client comme remboursées.
        remboursement: Math.round((rembourseClient + ajoutsRendusEuros + renduRetard) * 100) / 100,
        remboursementHeuresAjoutees: ajoutsRendusEuros,
        ...(ajoutsRendus ? {} : { heuresAjouteesARembourser: Math.round((ajoutsPerdus.valeur - ajoutsRendusEuros) * 100) / 100 }),
        proratedAmount,
      });
    }

    if (action === "checkin_mission") {
      const caller = await verifyUser(req, SUPABASE_URL, SERVICE_ROLE_KEY);
      if (!caller) return res.status(401).json({ error: "Non authentifié" });
      const { mission_id } = payload;
      if (!mission_id || !isUuid(mission_id)) return res.status(400).json({ error: "mission_id requis" });
      const mr = await fetch(`${SUPABASE_URL}/rest/v1/missions?id=eq.${mission_id}&prestataire_id=eq.${caller.id}&status=eq.assigned&select=id,client_id,prestataire_id,metier,titre,arrived_at,heure_debut,hours,date,adresse,ville`, { headers });
      const mData = await mr.json();
      const m = Array.isArray(mData) && mData[0];
      if (!m) return res.status(404).json({ error: "Prestation introuvable" });
      if (m.arrived_at) return res.status(200).json({ arrived_at: m.arrived_at });

      // Le serveur n'imposait AUCUNE borne : on pouvait déclarer son arrivée
      // trois jours avant la prestation. Seul l'écran limitait, et il limitait
      // autrement — à partir de l'heure de début, ce qui empêchait un
      // prestataire ponctuel de pointer en arrivant.
      const fenetreArrivee = fenetrePointage(debutPrestationMs(m.date, m.heure_debut));
      if (!fenetreArrivee.arrivee) {
        const ouverture = fenetreArrivee.ouvreArrivee
          ? new Date(fenetreArrivee.ouvreArrivee).toLocaleString("fr-FR", { dateStyle: "long", timeStyle: "short", timeZone: "Europe/Paris" })
          : null;
        return res.status(400).json({
          error: Date.now() < (fenetreArrivee.ouvreArrivee || 0)
            ? `Trop tôt : la confirmation de présence s'ouvre 15 minutes avant le début${ouverture ? `, soit le ${ouverture}` : ""}.`
            : "Le délai pour signaler votre intervention est dépassé. Écrivez à direction@alane.fr pour faire constater votre intervention.",
        });
      }

      const arrivedAt = new Date().toISOString();

      // Calcul du retard
      let delayMinutes = 0;
      if (m.heure_debut && m.date) {
        const scheduledMs = debutPrestationMs(m.date, m.heure_debut);
        if (scheduledMs !== null) delayMinutes = Math.round((new Date(arrivedAt).getTime() - scheduledMs) / 60000);
      }
      // Seuil aligné sur le reste de la plateforme, qui tolère 15 minutes avant de
      // s'inquiéter. À 5 minutes, un simple aléa de circulation imposait au client
      // une décision formelle.
      const hasDelay = delayMinutes > 15;

      const patch = { arrived_at: arrivedAt };
      if (hasDelay) {
        patch.arrival_delay_minutes = delayMinutes;
        patch.delay_status = "pending";
      }
      await fetch(`${SUPABASE_URL}/rest/v1/missions?id=eq.${mission_id}`, {
        method: "PATCH", headers: { ...headers, "Prefer": "return=minimal" },
        body: JSON.stringify(patch),
      });

      // Le prestataire est-il sur place ? Position comparée UNE FOIS à l'adresse,
      // seuls le constat et la distance sont gardés (api/_localisation.js).
      // Écrit à part : si la migration 2026-09-29_pointage_localise manque, le
      // pointage lui-même passe quand même — PostgREST refuserait sinon toute
      // l'écriture, arrivée comprise.
      const lieu = [m.adresse, m.ville].filter(Boolean).join(" ");
      const { constat, distance_m } = constatArrivee(lirePosition(payload), lieu ? await geocodeFR(lieu) : null);
      await ecrireVerifie(`${SUPABASE_URL}/rest/v1/missions?id=eq.${mission_id}`,
        { arrivee_localisation: constat, arrivee_distance_m: distance_m }, headers, "checkin/localisation");
      const phraseLieu = libelleConstat(constat, distance_m);

      if (m.client_id) {
        const label = m.titre || m.metier || "la prestation";

        // LE NOM DU PRESTATAIRE FIGURE DANS LE MESSAGE (11/09/2026).
        //
        // L'annonce disait « Votre prestataire est arrivé(e) », sans nommer
        // personne. C'est pourtant l'instant précis où le client doit vérifier
        // QUI se présente : lui donner le nom au moment où il va ouvrir sa
        // porte est le minimum, et cela ne coûte qu'une lecture de profil.
        let nomPresta = "";
        if (m.prestataire_id) {
          try {
            const pRes = await fetch(
              `${SUPABASE_URL}/rest/v1/profiles?id=eq.${m.prestataire_id}&select=prenom,nom&limit=1`, { headers });
            const pRows = pRes.ok ? await pRes.json().catch(() => []) : [];
            const p = Array.isArray(pRows) && pRows[0];
            if (p) nomPresta = [p.prenom, p.nom].filter(Boolean).join(" ").trim();
          } catch (e) {
            console.error("[checkin] nom du prestataire illisible :", e.message);
          }
        }
        const qui = nomPresta ? `${nomPresta}` : "Votre prestataire";

        let notifTitle, notifBody;
        if (hasDelay) {
          const [sh, smn] = m.heure_debut.split(":").map(Number);
          const endMins = sh * 60 + smn + Math.round((m.hours || 0) * 60) + delayMinutes;
          const newEndStr = `${String(Math.floor(endMins / 60) % 24).padStart(2,"0")}h${String(endMins % 60).padStart(2,"0")}`;
          const arrivedStr = new Date(arrivedAt).toLocaleString("fr-FR", { hour:"2-digit", minute:"2-digit", timeZone:"Europe/Paris" });
          notifTitle = `${nomPresta || "Prestataire"} est arrivé(e) — ${delayMinutes} min de retard ⏰`;
          notifBody = `${qui} est arrivé(e) à ${arrivedStr} pour « ${label} » (${delayMinutes} min de retard). Fin proposée à ${newEndStr}. ${phraseLieu} Vérifiez qu'il s'agit bien de cette personne, puis répondez au décalage.`;
        } else {
          notifTitle = `${nomPresta || "Prestataire"} est arrivé(e) 📍`;
          notifBody = `${qui} est arrivé(e) pour « ${label} ». ${phraseLieu} Ouvrez la prestation pour vérifier qu'il s'agit bien de la personne que vous avez réservée.`;
        }
        await notifier({ user_id: m.client_id, type: "mission", title: notifTitle, body: notifBody}, SUPABASE_URL, headers).catch(e => console.error("[missions/checkin_mission] échec ignoré :", e?.message));
        sendPushToUser(m.client_id, { title: notifTitle, body: notifBody, url: "/" }, SUPABASE_URL, headers).catch(e => console.error("[missions/checkin_mission] échec ignoré :", e?.message));
      }

      return res.status(200).json({ arrived_at: arrivedAt, delay_minutes: delayMinutes, localisation: constat });
    }

    // ═══════════════════════════════════════════════════════════════════════
    // « Est-ce bien la personne que j'ai réservée ? »
    // ═══════════════════════════════════════════════════════════════════════
    //
    // Rien ne permettait au client de le vérifier, ni de dire non. Le pointage
    // d'arrivée est déclaratif : le prestataire appuie sur un bouton, et c'est
    // tout. Un prestataire qui envoyait quelqu'un d'autre à sa place n'était
    // arrêté par rien, et le client n'avait pour recours que l'annulation
    // ordinaire — frais de service retenus, alors qu'il n'y est pour rien — ou
    // le litige, dont le bouton n'apparaît qu'APRÈS la prestation.
    //
    // Ce n'est pas une question de confort : quelqu'un entre au domicile d'un
    // particulier, parfois en présence d'enfants.

    if (action === "confirmer_identite" || action === "refuser_identite") {
      const caller = await verifyUser(req, SUPABASE_URL, SERVICE_ROLE_KEY);
      if (!caller) return res.status(401).json({ error: "Non authentifié" });
      const { mission_id } = payload;
      if (!mission_id || !isUuid(mission_id)) return res.status(400).json({ error: "mission_id requis" });

      const refuse = action === "refuser_identite";

      // Le client de CETTE prestation, et lui seul. L'identité vient du jeton,
      // jamais du corps de la requête.
      const mIdRes = await fetch(
        `${SUPABASE_URL}/rest/v1/missions?id=eq.${mission_id}&client_id=eq.${caller.id}`
        + `&select=id,client_id,prestataire_id,status,arrived_at,identite_statut,metier,titre,date,`
        + `montant_total,stripe_payment_intent,cashback_applique&limit=1`,
        { headers }
      );
      const mIdRows = await mIdRes.json().catch(() => []);
      const mid = Array.isArray(mIdRows) && mIdRows[0];
      if (!mid) return res.status(404).json({ error: "Prestation introuvable" });

      // La question ne se pose qu'une fois quelqu'un présenté, et tant que la
      // prestation court. Après, c'est un litige, pas une vérification.
      if (mid.status !== "assigned") {
        return res.status(400).json({ error: "Cette prestation n'est plus en cours." });
      }
      if (!mid.arrived_at) {
        return res.status(400).json({ error: "Votre prestataire n'a pas encore signalé son arrivée." });
      }
      if (mid.identite_statut) {
        // Idempotent : un double clic ne doit pas rembourser deux fois.
        return res.status(200).json({ identite_statut: mid.identite_statut, deja_repondu: true });
      }

      const libelleId = mid.titre || mid.metier || "la prestation";
      const maintenant = new Date().toISOString();

      // ── Cas simple : c'est bien la bonne personne ────────────────────────
      if (!refuse) {
        const okRes = await fetch(`${SUPABASE_URL}/rest/v1/missions?id=eq.${mission_id}`, {
          method: "PATCH",
          headers: { ...headers, "Prefer": "return=representation" },
          body: JSON.stringify({ identite_statut: "confirmee", identite_repondu_at: maintenant }),
        });
        const okRows = await okRes.json().catch(() => []);
        if (!okRes.ok || !Array.isArray(okRows) || okRows.length === 0) {
          console.error(`[identite] confirmation NON enregistrée pour ${mission_id} (${okRes.status}) : `
            + `${JSON.stringify(okRows).slice(0, 300)}`);
          return res.status(500).json({ error: "La confirmation n'a pas pu être enregistrée. Réessayez." });
        }
        return res.status(200).json({ identite_statut: "confirmee" });
      }

      // ── Refus : ce n'est pas la personne réservée ────────────────────────
      //
      // REMBOURSEMENT INTÉGRAL, FRAIS DE SERVICE COMPRIS.
      //
      // Partout ailleurs, les frais restent acquis parce qu'ils rémunèrent une
      // mise en relation déjà effectuée. Ici, précisément, elle ne l'a pas
      // été : la personne annoncée ne s'est pas présentée. Facturer une mise en
      // relation qui n'a produit personne serait indéfendable — c'est le même
      // raisonnement que la défaillance du prestataire aux CGPS art. 8.2.
      // Plafonné à ce que la carte a payé : avec du cashback, le prix entier
      // dépasse le prélevé, et Stripe refusait tout le remboursement — le client
      // restait sans prestation et sans argent (relecture du 30/09/2026). Le
      // cashback, lui, est rendu plus bas par restituerCashback().
      const montantDu = await plafonnerRemboursement(
        Math.max(0, Math.round((Number(mid.montant_total) || 0) * 100)), // centimes
        { id: mission_id, montant_total: mid.montant_total }, SUPABASE_URL, headers);
      const walletPaye = typeof mid.stripe_payment_intent === "string"
        && mid.stripe_payment_intent.startsWith("wallet_");

      // Déclarée ICI, dans le bloc qui s'en sert. La lire depuis une portée
      // voisine est le défaut qui avait rendu l'annulation impossible pendant
      // des semaines — eslint (`no-use-before-define`) le refuse désormais.
      const STRIPE_KEY_IDENTITE = (process.env.STRIPE_SECRET_KEY || "").replace(/\s/g, "");

      let rembourseWallet = false;
      let refundIdentiteId = null;
      let refundIdentiteErreur = null;

      if (montantDu > 0 && walletPaye) {
        try {
          const pRes = await fetch(
            `${SUPABASE_URL}/rest/v1/profiles?id=eq.${caller.id}&select=prepaid_balance`, { headers });
          const pRows = await pRes.json().catch(() => null);
          // Solde illisible : lu comme 0, le recrédit effacerait le reste du portefeuille.
          if (!pRes.ok || !Array.isArray(pRows) || !pRows[0]) throw new Error(`solde illisible (${pRes.status})`);
          const soldeActuel = Number(pRows[0].prepaid_balance || 0);
          const nouveauSolde = Math.round((soldeActuel + montantDu / 100) * 100) / 100;
          const majSolde = await fetch(`${SUPABASE_URL}/rest/v1/profiles?id=eq.${caller.id}`, {
            method: "PATCH", headers: { ...headers, "Prefer": "return=minimal" },
            body: JSON.stringify({ prepaid_balance: nouveauSolde }),
          });
          if (!majSolde.ok) throw new Error(`PATCH refusé (${majSolde.status})`);
          rembourseWallet = true;
        } catch (e) {
          refundIdentiteErreur = e.message;
          console.error("[identite] remboursement wallet impossible :", e.message);
        }
      } else if (montantDu > 0 && mid.stripe_payment_intent && STRIPE_KEY_IDENTITE) {
        try {
          const rRes = await fetch("https://api.stripe.com/v1/refunds", {
            method: "POST",
            headers: {
              "Authorization": `Bearer ${STRIPE_KEY_IDENTITE}`,
              "Content-Type": "application/x-www-form-urlencoded",
              // Une prestation = un remboursement, jamais de doublon.
              "Idempotency-Key": `refund-identite-${mission_id}`,
            },
            body: new URLSearchParams({
              payment_intent: mid.stripe_payment_intent,
              "metadata[alane_operation]": "mauvaise-personne",
              amount: String(montantDu),
              // PAS « fraudulent » : ce motif inscrit la carte ET l'e-mail du
              // client sur la liste de blocage Radar du compte — le client qui
              // signale la mauvaise personne ne pouvait plus jamais payer sur
              // ALANE (constaté en recette le 30/09/2026 : pm_card_visa et
              // l'e-mail du client de e2e/28 bloqués à la seconde du refus).
              // Le fraudeur, ici, c'est la personne présentée, pas le payeur.
              reason: "requested_by_customer",
            }).toString(),
          });
          const rData = await rRes.json().catch(() => ({}));
          if (rRes.ok && rData?.id) refundIdentiteId = rData.id;
          else {
            refundIdentiteErreur = rData?.error?.message || `Stripe (${rRes.status})`;
            console.error("[identite] remboursement Stripe refusé :", refundIdentiteErreur);
          }
        } catch (e) {
          refundIdentiteErreur = e.message;
          console.error("[identite] remboursement Stripe impossible :", e.message);
        }
      }

      // La prestation est annulée, que le remboursement ait abouti ou non : on
      // ne laisse personne travailler chez un client qui vient de dire que ce
      // n'est pas la bonne personne. Un remboursement en échec est rattrapé à
      // la main — le ticket ci-dessous le dit — mais il ne bloque pas l'arrêt.
      const majRefus = await fetch(`${SUPABASE_URL}/rest/v1/missions?id=eq.${mission_id}`, {
        method: "PATCH",
        headers: { ...headers, "Prefer": "return=representation" },
        body: JSON.stringify({
          identite_statut: "refusee",
          identite_repondu_at: maintenant,
          status: "cancelled",
          cancellation_reason: "Identité refusée par le client : la personne présentée n'est pas le prestataire réservé",
        }),
      });
      const rowsRefus = await majRefus.json().catch(() => []);
      if (!majRefus.ok || !Array.isArray(rowsRefus) || rowsRefus.length === 0) {
        console.error(`[identite] REFUS non enregistré pour ${mission_id} (${majRefus.status}) : `
          + `${JSON.stringify(rowsRefus).slice(0, 300)} — remboursement de `
          + `${(montantDu / 100).toFixed(2)} € ${refundIdentiteId || rembourseWallet ? "DÉJÀ PARTI" : "non effectué"}. `
          + "À reprendre à la main.");
        return res.status(500).json({
          error: "Le refus n'a pas pu être enregistré. Écrivez immédiatement à "
               + "direction@alane.fr, et ne laissez pas cette personne intervenir.",
        });
      }

      // Toute la prestation est annulée avant d'avoir eu lieu : le cashback
      // revient au client (règle d'Alexandre du 29/09/2026 ; restituerCashback
      // ne rend rien si elle avait démarré). Il ne revenait jamais ici.
      await restituerCashback({ id: mission_id, client_id: mid.client_id || caller.id }, SUPABASE_URL, headers, "identite_refusee");

      // ── Le prestataire est suspendu le temps de la vérification ──────────
      //
      // `missions_enabled = false` le retire du catalogue et lui ferme l'accès
      // aux prestations. C'est le levier existant, et il est RÉVERSIBLE d'un
      // clic depuis le back-office : il ne s'agit pas d'une sanction, mais
      // d'une mise en attente le temps qu'Alexandre entende les deux parties.
      //
      // Suspendre sur la seule parole du client se discute. L'alternative —
      // laisser quelqu'un continuer à intervenir chez des particuliers après un
      // tel signalement — se discute beaucoup moins.
      if (mid.prestataire_id) {
        const susp = await fetch(`${SUPABASE_URL}/rest/v1/profiles?id=eq.${mid.prestataire_id}`, {
          method: "PATCH", headers: { ...headers, "Prefer": "return=minimal" },
          body: JSON.stringify({ missions_enabled: false }),
        }).catch(e => { console.error("[identite] suspension impossible :", e.message); return null; });
        if (!susp || !susp.ok) {
          console.error(`[identite] prestataire ${mid.prestataire_id} NON suspendu `
            + `(${susp?.status}) — à faire à la main depuis le back-office.`);
        }
      }

      // ── Tout le monde est prévenu, tout de suite ─────────────────────────
      const RESEND_KEY_ID  = (process.env.RESEND_API_KEY || "").replace(/\s/g, "");
      const RESEND_FROM_ID = process.env.RESEND_FROM || "ALANE <onboarding@resend.dev>";
      const ADMIN_MAIL_ID  = process.env.ADMIN_EMAIL;

      let emailPresta = null, nomPrestaRefus = "";
      if (mid.prestataire_id) {
        try {
          const uRes = await fetch(`${SUPABASE_URL}/auth/v1/admin/users/${mid.prestataire_id}`, { headers });
          const u = await uRes.json();
          emailPresta = u?.email || null;
          nomPrestaRefus = [u?.user_metadata?.prenom, u?.user_metadata?.nom].filter(Boolean).join(" ");
        } catch (e) { console.error("[identite] coordonnées du prestataire illisibles :", e.message); }
      }
      let emailClientRefus = null;
      try {
        const uRes = await fetch(`${SUPABASE_URL}/auth/v1/admin/users/${caller.id}`, { headers });
        const u = await uRes.json();
        emailClientRefus = u?.email || null;
      } catch (e) { console.error("[identite] email du client illisible :", e.message); }

      const montantFr = (montantDu / 100).toFixed(2).replace(".", ",");

      // Le prestataire doit l'apprendre de la plateforme, et savoir qu'il peut
      // s'expliquer : il est peut-être de bonne foi, et le signalement peut
      // être une méprise.
      if (mid.prestataire_id) {
        await notifier({
          user_id: mid.prestataire_id,
          type: "mission",
          title: "Prestation arrêtée — identité non reconnue ⛔",
          body: `Le client de « ${libelleId} » a signalé que la personne présentée n'était pas vous. `
              + "La prestation est annulée et votre accès aux prestations est suspendu le temps de la "
              + "vérification. Écrivez à direction@alane.fr pour faire valoir votre version.",
        }, SUPABASE_URL, headers).catch(e => console.error("[identite] notification prestataire :", e.message));
      }

      if (RESEND_KEY_ID && emailPresta) {
        await fetch("https://api.resend.com/emails", {
          method: "POST",
          headers: { "Authorization": `Bearer ${RESEND_KEY_ID}`, "Content-Type": "application/json" },
          body: resendBody({
            from: RESEND_FROM_ID,
            to: emailPresta,
            subject: "⛔ Prestation arrêtée — identité non reconnue",
            html: `<div style="font-family:sans-serif;max-width:520px;margin:auto;padding:24px;background:#f4f4f7;border-radius:12px">
              <h2 style="color:#050E20">Prestation arrêtée</h2>
              <p style="color:#444">Bonjour ${esc(nomPrestaRefus || "")},</p>
              <p style="color:#444">Le client de la prestation <strong>${esc(libelleId)}</strong> a signalé que
              la personne qui s'est présentée chez lui n'était pas vous. La prestation est annulée et le client remboursé.</p>
              <p style="color:#444">Votre accès aux prestations est <strong>suspendu le temps de la vérification</strong>.
              Il ne s'agit pas d'une décision définitive : s'il y a méprise, écrivez-nous et nous rétablirons votre accès.</p>
              <p style="color:#444;font-size:13px">Pour répondre : <a href="mailto:direction@alane.fr" style="color:#7C6FE0">direction@alane.fr</a></p>
              <p style="color:#888;font-size:12px;margin-top:24px">L'équipe ALANE · <a href="https://www.alane.fr" style="color:#7C6FE0;text-decoration:none;">www.alane.fr</a></p>
            </div>`,
          }),
        }).catch(e => console.error("[identite] email prestataire :", e.message));
      }

      // Le ticket, pour qu'aucun de ces incidents ne se perde.
      await fetch(`${SUPABASE_URL}/rest/v1/support_tickets`, {
        method: "POST",
        headers: { ...headers, "Prefer": "return=minimal" },
        body: JSON.stringify({
          subject: `[IDENTITÉ REFUSÉE] ${libelleId} — ${mission_id.slice(0, 8)}`,
          message: `Le client a signalé que la personne présentée n'était pas le prestataire réservé.\n\n`
            + `Prestation : ${libelleId}\nDate : ${mid.date || "—"}\n`
            + `Prestataire : ${nomPrestaRefus || "—"} (${emailPresta || mid.prestataire_id})\n`
            + `Client : ${emailClientRefus || caller.id}\n\n`
            + `Montant remboursé : ${montantFr} € (frais de service COMPRIS)\n`
            + `Remboursement : ${refundIdentiteId ? `✅ Stripe ${refundIdentiteId}`
                : rembourseWallet ? "✅ recrédité sur le wallet"
                : montantDu === 0 ? "aucun (rien n'avait été encaissé)"
                : `⚠️ ÉCHEC — ${refundIdentiteErreur || "cause inconnue"} — À TRAITER À LA MAIN`}\n`
            + `PaymentIntent : ${mid.stripe_payment_intent || "—"}\n\n`
            + `Le prestataire est SUSPENDU (missions_enabled = false).\n\n`
            + `À faire :\n`
            + `1. Entendre les deux parties — un signalement peut être une méprise.\n`
            + `2. Si la méprise est établie : rétablir l'accès du prestataire depuis le back-office.\n`
            + `3. Si les faits sont confirmés : décider de la suite prévue par les CGPS.\n`
            + `4. Vérifier au passage que la photo du profil correspond bien à la pièce d'identité déposée.`,
          user_email: emailClientRefus,
          user_id: caller.id,
          status: "open",
        }),
      }).catch(e => console.error("[identite] ticket non créé :", e.message));

      if (RESEND_KEY_ID && ADMIN_MAIL_ID) {
        await fetch("https://api.resend.com/emails", {
          method: "POST",
          headers: { "Authorization": `Bearer ${RESEND_KEY_ID}`, "Content-Type": "application/json" },
          body: resendBody({
            from: RESEND_FROM_ID,
            to: ADMIN_MAIL_ID,
            subject: `[URGENT] Identité refusée — ${libelleId} — ${nomPrestaRefus || mid.prestataire_id}`,
            html: `<div style="font-family:sans-serif;max-width:520px;margin:auto;padding:24px;background:#f4f4f7;border-radius:12px">
              <h2 style="color:#B4472F">⛔ Un client a refusé la personne présentée</h2>
              <table style="width:100%;border-collapse:collapse;font-size:14px">
                <tr><td style="padding:6px 0;color:#666">Prestation</td><td style="font-weight:700">${esc(libelleId)}</td></tr>
                <tr><td style="padding:6px 0;color:#666">Date</td><td>${esc(String(mid.date || "—"))}</td></tr>
                <tr><td style="padding:6px 0;color:#666">Prestataire</td><td style="font-weight:700">${esc(nomPrestaRefus || "—")} — ${esc(emailPresta || "—")}</td></tr>
                <tr><td style="padding:6px 0;color:#666">Client</td><td>${esc(emailClientRefus || caller.id)}</td></tr>
                <tr><td style="padding:6px 0;color:#666">Remboursé</td><td style="font-weight:700;color:#10D98F">${montantFr} € (frais compris)</td></tr>
                <tr><td style="padding:6px 0;color:#666">Prestataire suspendu</td><td style="font-weight:700">oui — réversible depuis le back-office</td></tr>
              </table>
              <p style="margin-top:16px;font-size:13px;color:#666">
                ${refundIdentiteId || rembourseWallet || montantDu === 0
                  ? "Le remboursement est parti."
                  : `⚠️ <strong>Le remboursement a ÉCHOUÉ</strong> (${esc(refundIdentiteErreur || "cause inconnue")}) — à traiter à la main.`}
                <br>Entendez les deux parties avant de trancher : un signalement peut être une méprise.
              </p>
            </div>`,
          }),
        }).catch(e => console.error("[identite] email admin :", e.message));
      }

      return res.status(200).json({
        identite_statut: "refusee",
        rembourse: refundIdentiteId !== null || rembourseWallet || montantDu === 0,
        montant_rembourse: montantDu / 100,
      });
    }

    if (action === "respond_delay") {
      const caller = await verifyUser(req, SUPABASE_URL, SERVICE_ROLE_KEY);
      if (!caller) return res.status(401).json({ error: "Non authentifié" });
      const { mission_id, response } = payload;
      if (!mission_id || !isUuid(mission_id)) return res.status(400).json({ error: "mission_id requis" });
      if (!["approved", "rejected"].includes(response)) return res.status(400).json({ error: "response invalide" });
      const mr2 = await fetch(`${SUPABASE_URL}/rest/v1/missions?id=eq.${mission_id}&client_id=eq.${caller.id}&status=eq.assigned&select=id,client_id,prestataire_id,hours,arrival_delay_minutes,delay_status,metier,titre,tarif_horaire,extra_hours_tarif,extra_hours_appliquees,montant_heures_ajoutees,heures_ajoutees_dernier_jour,heures_perdues,date_debut,date_fin,montant_total,stripe_payment_intent`, { headers });
      const mData2 = await mr2.json();
      const m2 = Array.isArray(mData2) && mData2[0];
      if (!m2) return res.status(404).json({ error: "Prestation introuvable" });
      if (m2.delay_status !== "pending") return res.status(400).json({ error: "Aucun décalage en attente" });
      const delayMins = m2.arrival_delay_minutes || 0;
      const plannedHours = m2.hours || 0;
      const actualHours = response === "rejected"
        ? Math.max(0, Math.round((plannedHours - delayMins / 60) * 10000) / 10000)
        : plannedHours;
      // actual_hours = durée retenue (quatre décimales : vingt minutes ne s'arrondissent pas au centième d'heure,
      // sans quoi le versement et le remboursement ne retombaient pas sur le prix payé, à 4 centimes près).
      // Ces heures fondent la facturation : une réponse non enregistrée ne doit
      // pas être annoncée au prestataire comme acquise.
      //
      // Refusé, le décalage retire des heures : leur valeur revient au client
      // (api/_decalage.js). `montant_total` baisse d'autant, sans quoi la clôture
      // — qui déduit les frais de service de ce total — présenterait l'heure non
      // faite comme des frais. Écriture CONDITIONNELLE sur `delay_status` : une
      // seule réponse est enregistrée, donc un seul remboursement.
      //
      // `hours` — la durée RÉSERVÉE, colonne entière — ne bouge plus (étude du
      // 13/10/2026). Y écrire 7,67 h après un retard de 20 minutes faisait
      // refuser toute la réponse par la base : un refus de décalage n'aboutissait
      // que pour un retard d'une heure pile. La durée retenue va dans
      // `actual_hours` (une journée) ; sur plusieurs jours, le retard ne concerne
      // que la journée où il a été mesuré et s'inscrit dans `heures_perdues`, que
      // la clôture déduit une fois — `actual_hours` vaut pour chaque journée.
      // `montant_total` reste le prix payé : la clôture en déduit les frais sur la
      // durée réservée, et le ramène elle-même à ce que le client doit.
      const aRendre = response === "rejected" ? valeurHeuresRetirees(m2, plannedHours, actualHours) : 0;
      const plusieursJours = nombreDeJours(m2) > 1;
      const majDecalage = { delay_status: response };
      if (!plusieursJours) majDecalage.actual_hours = actualHours;
      else if (response === "rejected") {
        majDecalage.heures_perdues = Math.round((Number(m2.heures_perdues || 0) + (plannedHours - actualHours)) * 10000) / 10000;
      }
      const decalageEcrit = await ecrireVerifie(`${SUPABASE_URL}/rest/v1/missions?id=eq.${mission_id}&delay_status=eq.pending`,
        majDecalage, headers, "reponse_decalage");
      if (!decalageEcrit) return res.status(500).json({ error: "Votre réponse n'a pas pu être enregistrée. Réessayez." });
      const remboursementDecalage = aRendre > 0
        ? await rembourserHeuresRetirees({ mission: m2, euros: aRendre, supabaseUrl: SUPABASE_URL, headers, contexte: "reponse_decalage" })
        : null;
      if (m2.prestataire_id) {
        const label = m2.titre || m2.metier || "la prestation";
        await notifier({
            user_id: m2.prestataire_id, type: "mission",
            // Formulation volontairement contractuelle et non disciplinaire : ce
            // n'est pas une pénalité, c'est le prix du temps réellement effectué.
            // Le prestataire dispose d'un droit de réponse — sans lui, un ajustement
            // automatique décidé par le seul client s'apparente à un pouvoir de
            // sanction, ce qu'une plateforme n'exerce pas sur un indépendant.
            title: response === "approved" ? "Fin de prestation décalée ✅" : "Durée facturée ajustée ⏱",
            body: response === "approved"
              ? `Le client a accepté de décaler la fin de « ${label} » de ${delayMins} min. La durée initialement prévue reste due.`
              : `La prestation « ${label} » prend fin à l'heure convenue : ${dureeTexte(actualHours)} seront facturées au lieu de ${dureeTexte(plannedHours)}`
                + `${plusieursJours ? " pour cette journée" : ""}, `
                + `soit le temps effectivement réalisé après un démarrage décalé de ${delayMins} min. `
                + `Si ce décalage ne vous est pas imputable, écrivez à direction@alane.fr : la prestation sera réexaminée.`,
          }, SUPABASE_URL, headers).catch(e => console.error("[missions/respond_delay] échec ignoré :", e?.message));
      }
      return res.status(200).json({
        ok: true, actual_hours: actualHours,
        rembourse: remboursementDecalage ? remboursementDecalage.centimes / 100 : 0,
        remboursement_ok: remboursementDecalage ? remboursementDecalage.ok : true,
      });
    }

    // Dépôt d'un avis. L'insertion se faisait depuis le navigateur : le contrôle
    // d'éligibilité — « avez-vous déjà travaillé ensemble ? » — était une requête du
    // front, contournable, et côté prestataire il n'existait pas du tout. Rien
    // n'empêchait donc de noter n'importe qui, autant de fois que voulu. Or la note
    // pilote le classement du catalogue et s'affiche à chaque client : un concurrent
    // ou un client mécontent pouvait effondrer un prestataire en quelques minutes.
    //
    // Tout est revérifié ici : la prestation existe, l'auteur y a pris part, elle est
    // terminée, et il n'a pas déjà donné son avis. Le destinataire est déduit de la
    // prestation, jamais transmis par l'appelant.
    // Déclaration d'intervention au bénéfice d'un tiers (CGPS art. 10B).
    //
    // Volontairement séparée de la création de la prestation : si la colonne
    // `tiers_declaration` n'existe pas encore, la réservation doit aboutir malgré
    // tout. Bloquer un tunnel de paiement sur une colonne manquante serait un
    // remède pire que le mal.
    // Affectation par la plateforme d'une prestation exécutée chez un tiers.
    // Remplace `assign_after_payment` dans ce cas : le client ne désigne personne, il
    // décrit un besoin (CGPS art. 5.2). Appelée après paiement, comme l'autre chemin.
    if (action === "affecter_tiers") {
      const caller = await verifyUser(req, SUPABASE_URL, SERVICE_ROLE_KEY);
      if (!caller) return res.status(401).json({ error: "Non authentifié" });

      // Même règle que `assign_after_payment` : le paiement est relu chez Stripe
      // avant toute autre opération, et le délai de réponse n'est pas lu dans
      // la requête.
      const { mission_id } = payload;
      if (!mission_id || !isUuid(mission_id)) return res.status(400).json({ error: "mission_id invalide" });

      const paiement = await verifierPaiementReservation({
        intentId: payload.stripe_payment_intent, missionId: mission_id, clientId: caller.id,
        supabaseUrl: SUPABASE_URL, headers, contexte: "affecter_tiers",
      });
      if (!paiement.ok) {
        // Second paiement réel d'une réservation déjà réglée : rendu en entier.
        if (paiement.doublon) {
          const rendu = await rembourserDoublonPaiement(paiement.intentId, "affecter_tiers");
          return res.status(409).json({ code: "doublon", error: messageDoublon(rendu) });
        }
        if (paiement.raison.startsWith("montant_")) {
          const r = await rembourserRefusApresPaiement(mission_id, String(payload.stripe_payment_intent), "montant incohérent", SUPABASE_URL, headers);
          return res.status(paiement.code).json({ error: paiement.message + suffixeRemboursement(r) });
        }
        return res.status(paiement.code).json({ error: paiement.message });
      }
      const stripe_payment_intent = paiement.intentId;

      const majeur = await appelantMajeur(caller.id, SUPABASE_URL, headers);
      if (!majeur.ok) {
        console.error(`[affecter_tiers] commande refusée : ${caller.id} est mineur`);
        return res.status(403).json({ error: "L'accès à la Plateforme est réservé aux personnes majeures (CGPS art. 3)." });
      }

      const amRes = await fetch(
        `${SUPABASE_URL}/rest/v1/missions?id=eq.${mission_id}&select=client_id,status,metier,sector,date,heure_debut,ville,adresse,tarif_horaire,titre`,
        { headers }
      );
      const am = (await amRes.json().catch(() => []))[0];
      if (!am) return res.status(404).json({ error: "Prestation introuvable" });
      if (am.client_id !== caller.id) return res.status(403).json({ error: "Non autorisé" });
      if (!["open", "pending_acceptance"].includes(am.status)) {
        return res.status(409).json({ error: "Cette prestation a déjà été traitée" });
      }

      if (!await secteurOuvert(am.sector, SUPABASE_URL, headers)) {
        const r = await rembourserRefusApresPaiement(mission_id, stripe_payment_intent, "secteur fermé", SUPABASE_URL, headers);
        return res.status(400).json({ error: messageSecteurFerme(am.sector) + suffixeRemboursement(r) });
      }

      // Le contrat-cadre est un préalable, pas une formalité : il porte les garanties
      // sur la nature de ce qui est vendu et sur le maintien du pouvoir
      // d'organisation. Sans lui, l'intervention chez un tiers n'est pas encadrée.
      try {
        const ccRes = await fetch(`${SUPABASE_URL}/rest/v1/profiles?id=eq.${caller.id}&select=contrat_cadre_pro`, { headers });
        const cc = (await ccRes.json().catch(() => []))[0];
        if (!cc || !cc.contrat_cadre_pro || !cc.contrat_cadre_pro.accepte_le) {
          const r = await rembourserRefusApresPaiement(mission_id, stripe_payment_intent, "contrat-cadre non accepté", SUPABASE_URL, headers);
          return res.status(403).json({ error: "Le contrat-cadre Client Professionnel doit être accepté avant toute intervention au bénéfice d'un tiers." + suffixeRemboursement(r) });
        }
      } catch (e) {
        console.error("[affecter_tiers] contrat-cadre illisible :", e.message);
        return res.status(500).json({ error: "Vérification du contrat-cadre impossible. Réessayez." });
      }

      const candidats = await candidatsPourMission({ ...am, id: mission_id }, SUPABASE_URL, headers);
      const patch = { status: "pending_acceptance", stripe_payment_intent };

      // Renonciation à la rétractation — même règle que dans
      // `assign_after_payment`. Ce second chemin de paiement l'oubliait, et
      // c'est exactement la faute que ce projet documente : une règle appliquée
      // sur un chemin et pas sur l'autre.
      if (stripe_payment_intent && payload.retractation_renoncee === true) {
        patch.retractation_renonciation_at = new Date().toISOString();
        patch.retractation_version = VERSION_RETRACTATION;
      } else if (stripe_payment_intent) {
        console.error(`[affecter_tiers] renonciation à la rétractation NON recueillie sur ${mission_id} `
          + "— le délai de quatorze jours court toujours sur cette prestation.");
      }

      // Signature du contrat de prestation par le client (art. 11 : elle vaut
      // signature manuscrite). L'écran de réservation la recueille avant de
      // laisser payer, mais son horodatage restait dans le navigateur :
      // `contrat_client_signe_at` n'était écrit par personne — 0 sur 884
      // prestations payées en recette (audit « sécurité », 01/10/2026). Posée
      // ici par le serveur, à son heure, comme la renonciation ci-dessus.
      if (stripe_payment_intent && payload.contrat_signe === true) {
        patch.contrat_client_signe_at = new Date().toISOString();
      } else if (stripe_payment_intent) {
        console.error(`[affecter_tiers] signature du contrat NON transmise pour ${mission_id}`);
      }

      if (!candidats.length) {
        // Personne ne correspond : la prestation part en diffusion plutôt que de
        // rester bloquée. Un prestataire pourra l'accepter de lui-même — ce qui rend
        // son autonomie visible, et n'enferme pas le client dans une impasse.
        // Le paiement est encaissé : cette écriture doit être vérifiée (CLAUDE.md,
        // « Écriture après un paiement »). Elle ne l'était pas — un refus de la
        // base laissait une prestation payée, sans statut de diffusion ni trace
        // du paiement, et le client lisait « diffusion » quand même.
        const diffRes = await fetch(`${SUPABASE_URL}/rest/v1/missions?id=eq.${mission_id}&status=in.(open,pending_acceptance)${filtrePaiementLibre(stripe_payment_intent)}`, {
          method: "PATCH", headers: { ...headers, "Prefer": "return=representation" },
          body: JSON.stringify({ ...patch, status: "open", prestataire_id: null }),
        });
        const diffRows = await diffRes.json().catch(() => null);
        if (diffRes.ok && Array.isArray(diffRows) && diffRows.length === 0
            && await autrePaiementRattache(mission_id, stripe_payment_intent, SUPABASE_URL, headers)) {
          const rendu = await rembourserDoublonPaiement(stripe_payment_intent, "affecter_tiers");
          return res.status(409).json({ code: "doublon", error: messageDoublon(rendu) });
        }
        if (!diffRes.ok || !Array.isArray(diffRows) || diffRows.length === 0) {
          console.error(`[affecter_tiers] diffusion NON enregistrée pour ${mission_id} (paiement ${stripe_payment_intent}) : `
            + `${diffRes.status} ${JSON.stringify(diffRows || {}).slice(0, 200)}`);
          return res.status(500).json({ error: "Votre paiement est bien reçu, mais la prestation n'a pas pu être diffusée. Contactez-nous : nous la traitons à la main." });
        }
        // Le paiement est confirmé : le cashback accordé en réduction est prélevé
        // ici, comme le fait `assign_after_payment`. Le webhook ne le fait pas
        // pour ces réservations, faute de prestataire dans le paiement : le solde
        // restait intact et se réutilisait à chaque réservation (relecture du
        // 04/10/2026). Le drapeau `cashback_debite` rend tout second appel inerte.
        await debiterCashback(diffRows[0], SUPABASE_URL, headers);
        console.log(`[affecter_tiers] aucun candidat pour ${mission_id} — diffusion`);
        return res.status(200).json({ success: true, mode: "diffusion", mission_id });
      }

      patch.prestataire_id = candidats[0];
      const fraisT = await lireFraisService(SUPABASE_URL, headers);
      patch.acceptance_deadline = new Date(Date.now() + delaiReponseMinutes(paiement.mission, fraisT) * 60000).toISOString();
      const patchRes = await fetch(`${SUPABASE_URL}/rest/v1/missions?id=eq.${mission_id}&status=in.(open,pending_acceptance)${filtrePaiementLibre(stripe_payment_intent)}`, {
        method: "PATCH", headers: { ...headers, "Prefer": "return=representation" },
        body: JSON.stringify(patch),
      });
      const rows = await patchRes.json().catch(() => []);
      if (patchRes.ok && Array.isArray(rows) && rows.length === 0
          && await autrePaiementRattache(mission_id, stripe_payment_intent, SUPABASE_URL, headers)) {
        const rendu = await rembourserDoublonPaiement(stripe_payment_intent, "affecter_tiers");
        return res.status(409).json({ code: "doublon", error: messageDoublon(rendu) });
      }
      if (!patchRes.ok || !Array.isArray(rows) || rows.length === 0) {
        console.error(`[affecter_tiers] affectation refusée pour ${mission_id} : ${patchRes.status}`);
        return res.status(500).json({ error: "Affectation impossible" });
      }
      await debiterCashback(rows[0], SUPABASE_URL, headers);
      console.log(`[affecter_tiers] ${mission_id} → ${candidats[0]} (${candidats.length} candidat(s))`);
      await prevenirNouvelleDemande(mission_id, SUPABASE_URL, headers);
      return res.status(200).json({ success: true, mode: "affectation", mission_id });
    }

    // Acceptation du contrat-cadre Client Professionnel.
    //
    // Écrite par le service role : le navigateur ne peut pas s'auto-attribuer une
    // acceptation. La version est conservée — un contrat modifié devra être
    // réaccepté, et l'on saura toujours quelle rédaction liait le client à la date
    // d'une prestation donnée.
    // ── arreter_serie : le client arrête sa série hebdomadaire ─────────────
    //
    // Arrêter, c'est ne plus créer ni prélever de semaine suivante. Les semaines
    // déjà payées restent dues et s'annulent, si le client le souhaite, par
    // l'annulation ordinaire — avec ses règles de remboursement. On remonte la
    // série à partir de la prestation désignée, jusqu'à la plus récente.
    if (action === "arreter_serie") {
      const caller = await verifyUser(req, SUPABASE_URL, SERVICE_ROLE_KEY);
      if (!caller) return res.status(401).json({ error: "Non authentifié" });
      const { mission_id } = payload;
      if (!mission_id || !isUuid(mission_id)) return res.status(400).json({ error: "mission_id invalide" });
      let courant = mission_id;
      let arretees = 0;
      let derniere = null;
      for (let i = 0; courant && i < 120; i++) {
        const r = await fetch(`${SUPABASE_URL}/rest/v1/missions?id=eq.${courant}&client_id=eq.${caller.id}`, {
          method: "PATCH", headers: { ...headers, "Prefer": "return=representation" },
          body: JSON.stringify({ recurrence: null }),
        });
        const rows = await r.json().catch(() => null);
        if (!r.ok || !Array.isArray(rows)) {
          console.error(`[arreter_serie] ${courant} : arrêt NON enregistré (${r.status}).`);
          return res.status(500).json({ error: "L'arrêt de la série n'a pas pu être enregistré. Réessayez." });
        }
        if (!rows.length) {
          if (i === 0) return res.status(404).json({ error: "Prestation introuvable" });
          break;
        }
        arretees++;
        derniere = rows[0];
        const fr = await fetch(`${SUPABASE_URL}/rest/v1/missions?parent_mission_id=eq.${courant}&select=id&limit=1`, { headers });
        const fils = await fr.json().catch(() => null);
        if (!fr.ok || !Array.isArray(fils)) {
          console.error(`[arreter_serie] suite de ${courant} illisible (${fr.status}).`);
          return res.status(500).json({ error: "L'arrêt de la série n'a pas pu être vérifié. Réessayez." });
        }
        courant = fils[0]?.id || null;
      }
      console.log(`[arreter_serie] ${caller.id} arrête la série de ${mission_id} (${arretees} prestation(s))`);
      // Le prestataire venait chaque semaine : rien ne lui disait que la série
      // s'arrêtait (revue du 23/12/2026). Les semaines déjà réservées restent
      // prévues — seule leur annulation, avec ses règles, les retire.
      if (derniere?.prestataire_id) {
        await notifier({
          user_id: derniere.prestataire_id, type: "mission", ref_id: derniere.id,
          title: "Série hebdomadaire arrêtée",
          body: `Le client a arrêté la série « ${derniere.metier || derniere.sector || "Prestation"} » : aucune nouvelle semaine ne vous sera proposée. `
            + "Les prestations déjà réservées restent prévues.",
        }, SUPABASE_URL, headers).catch(e => console.error("[arreter_serie] prestataire non prévenu :", e?.message));
      }
      return res.status(200).json({ success: true, arretees });
    }

    if (action === "accepter_contrat_cadre") {
      const caller = await verifyUser(req, SUPABASE_URL, SERVICE_ROLE_KEY);
      if (!caller) return res.status(401).json({ error: "Non authentifié" });
      const { version, signataire, qualite } = payload;
      const v = String(version || "").trim().slice(0, 12);
      const nom = String(signataire || "").trim().replace(/\s+/g, " ").slice(0, 120);
      if (!v) return res.status(400).json({ error: "Version du contrat requise" });
      if (nom.length < 3) return res.status(400).json({ error: "Nom et prénom du signataire requis" });

      const corps = {
        version: v,
        accepte_le: new Date().toISOString(),
        signataire: nom,
        qualite: String(qualite || "").trim().slice(0, 80) || null,
      };
      const pr = await fetch(`${SUPABASE_URL}/rest/v1/profiles?id=eq.${caller.id}`, {
        method: "PATCH",
        headers: { ...headers, "Prefer": "return=representation" },
        body: JSON.stringify({ contrat_cadre_pro: corps }),
      });
      const rows = await pr.json().catch(() => null);
      if (!pr.ok || !Array.isArray(rows) || rows.length === 0) {
        console.error(`[contrat_cadre] acceptation NON enregistrée pour ${caller.id} : ${pr.status} `
          + `${JSON.stringify(rows || {})}. Appliquer la migration 2026-08-05_contrat_cadre_professionnel.sql.`);
        return res.status(500).json({ error: "Votre acceptation n'a pas pu être enregistrée. Réessayez ou contactez-nous." });
      }
      console.log(`[contrat_cadre] accepté par ${caller.id} — version ${v}`);
      return res.status(200).json({ ok: true, contrat: corps });
    }

    if (action === "declarer_tiers") {
      const caller = await verifyUser(req, SUPABASE_URL, SERVICE_ROLE_KEY);
      if (!caller) return res.status(401).json({ error: "Non authentifié" });
      const { mission_id, declaration } = payload;
      if (!mission_id || !isUuid(mission_id)) return res.status(400).json({ error: "mission_id invalide" });
      if (!declaration || typeof declaration !== "object") return res.status(400).json({ error: "declaration requise" });

      const mdRes = await fetch(`${SUPABASE_URL}/rest/v1/missions?id=eq.${mission_id}&select=client_id,status,stripe_payment_intent,tiers_declaration`, { headers });
      const md = (await mdRes.json().catch(() => []))[0];
      if (!md) return res.status(404).json({ error: "Prestation introuvable" });
      if (md.client_id !== caller.id) return res.status(403).json({ error: "Non autorisé" });
      // La déclaration se fait UNE fois, à la création de la demande, avant le
      // paiement — c'est le seul moment où l'écran l'envoie. Elle était
      // réécrivable à tout moment : or elle décide de ce qu'un refus déclenche
      // (passage au candidat suivant ou remboursement, affecteeParLaPlateforme)
      // et a valeur de preuve (CGPS art. 10B). La réécrire après coup, c'était
      // changer la règle en cours de partie (audit « prestations », 01/10/2026).
      // Une réservation directe est créée « pending_acceptance », une demande
      // diffusée « open » : les deux, tant qu'aucun paiement n'est enregistré.
      if (!["open", "pending_acceptance"].includes(md.status) || md.stripe_payment_intent || md.tiers_declaration) {
        return res.status(409).json({ error: "La déclaration se fait à la réservation, avant le paiement : elle ne peut plus être modifiée." });
      }
      // Même condition dans l'écriture : deux appels simultanés n'écrivent pas tous les deux.
      const filtreDeclaration = `id=eq.${mission_id}&status=in.(open,pending_acceptance)&stripe_payment_intent=is.null&tiers_declaration=is.null`;

      // Champs bornés et normalisés : ce texte est destiné à être relu par un tiers,
      // il ne doit ni déborder ni contenir de contenu arbitraire.
      const champ = (v, max) => {
        const t = String(v == null ? "" : v).trim().replace(/\s+/g, " ");
        return t ? t.slice(0, max) : null;
      };
      const propre = {
        beneficiaire:  champ(declaration.beneficiaire, 200),
        service_vendu: champ(declaration.service_vendu, 300),
        perimetre:     champ(declaration.perimetre, 500),
        livrable:      champ(declaration.livrable, 300),
        organisateur:  champ(declaration.organisateur, 200),
        declare_le:    new Date().toISOString(),
      };
      // Réponse « dans mon entreprise » : rien d'autre à déclarer. Elle est conservée
      // pour que la détection distingue un client multi-sites, qui commande
      // légitimement ailleurs, d'un client qui n'a jamais répondu.
      if (declaration.lieu === "etablissement_propre") {
        const patchLieu = await fetch(`${SUPABASE_URL}/rest/v1/missions?${filtreDeclaration}`, {
          method: "PATCH",
          headers: { ...headers, "Prefer": "return=representation" },
          body: JSON.stringify({ tiers_declaration: { lieu: "etablissement_propre", declare_le: new Date().toISOString() } }),
        });
        const okLieu = await patchLieu.json().catch(() => null);
        if (!patchLieu.ok || !Array.isArray(okLieu) || okLieu.length === 0) {
          console.error(`[declarer_tiers] déclaration de lieu NON enregistrée pour ${mission_id} : ${patchLieu.status}`);
          return res.status(200).json({ ok: false, enregistre: false });
        }
        return res.status(200).json({ ok: true, enregistre: true });
      }

      const manquants = ["beneficiaire", "service_vendu", "perimetre", "livrable", "organisateur"]
        .filter(k => !propre[k]);
      if (manquants.length) {
        return res.status(400).json({ error: `Déclaration incomplète : ${manquants.join(", ")}.` });
      }

      const patchRes = await fetch(`${SUPABASE_URL}/rest/v1/missions?${filtreDeclaration}`, {
        method: "PATCH",
        headers: { ...headers, "Prefer": "return=representation" },
        body: JSON.stringify({ tiers_declaration: propre }),
      });
      const rows = await patchRes.json().catch(() => null);
      if (!patchRes.ok || !Array.isArray(rows) || rows.length === 0) {
        // Colonne absente : migration 2026-08-05_declaration_intervention_tiers non
        // appliquée. La réservation reste valide, la déclaration est perdue — d'où
        // le niveau « erreur », pour que ça se voie dans les journaux.
        console.error(`[declarer_tiers] déclaration NON enregistrée pour ${mission_id} : ${patchRes.status} `
          + `${JSON.stringify(rows || {})}. Appliquer la migration 2026-08-05_declaration_intervention_tiers.sql. `
          + `Contenu déclaré : ${JSON.stringify(propre)}`);
        return res.status(200).json({ ok: false, enregistre: false });
      }
      return res.status(200).json({ ok: true, enregistre: true });
    }

    if (action === "submit_rating") {
      const caller = await verifyUser(req, SUPABASE_URL, SERVICE_ROLE_KEY);
      if (!caller) return res.status(401).json({ error: "Non authentifié" });
      const { mission_id, rating, comment, tags } = payload;
      if (!mission_id || !isUuid(mission_id)) return res.status(400).json({ error: "mission_id invalide" });
      const note = Number(rating);
      if (!Number.isInteger(note) || note < 1 || note > 5) {
        return res.status(400).json({ error: "La note doit être comprise entre 1 et 5." });
      }
      const texte = comment == null ? null : String(comment).trim().slice(0, 1000) || null;

      const rmRes = await fetch(`${SUPABASE_URL}/rest/v1/missions?id=eq.${mission_id}&select=client_id,prestataire_id,status,started_at`, { headers });
      const rmData = await rmRes.json().catch(() => []);
      const rm = Array.isArray(rmData) && rmData[0];
      if (!rm) return res.status(404).json({ error: "Prestation introuvable" });

      const estClient = rm.client_id === caller.id;
      const estPresta = rm.prestataire_id === caller.id;
      if (!estClient && !estPresta) return res.status(403).json({ error: "Vous n'avez pas pris part à cette prestation." });
      if (!["completed", "closed"].includes(rm.status)) {
        return res.status(400).json({ error: "Vous pourrez déposer votre avis une fois la prestation terminée." });
      }
      // « closed » couvre aussi une prestation remboursée AVANT d'avoir commencé
      // (back-office, remboursement Stripe) : le prestataire n'est jamais venu,
      // ou n'y est pour rien — un avis n'a rien à juger (revue du 24/12/2026).
      if (rm.status === "closed" && !rm.started_at) {
        return res.status(400).json({ error: "Cette prestation n'a pas eu lieu : elle ne peut pas recevoir d'avis." });
      }
      const destinataire = estClient ? rm.prestataire_id : rm.client_id;
      if (!destinataire) return res.status(400).json({ error: "Aucun destinataire pour cet avis." });

      const dejaRes = await fetch(`${SUPABASE_URL}/rest/v1/ratings?mission_id=eq.${mission_id}&reviewer_id=eq.${caller.id}&select=id&limit=1`, { headers });
      const deja = await dejaRes.json().catch(() => []);
      if (Array.isArray(deja) && deja.length > 0) {
        return res.status(409).json({ error: "Vous avez déjà déposé un avis sur cette prestation." });
      }

      // Le nom affiché est lu en base, pas transmis par l'appelant.
      let nomDestinataire = null;
      try {
        const pnRes = await fetch(`${SUPABASE_URL}/rest/v1/profiles?id=eq.${destinataire}&select=prenom,nom`, { headers });
        const pn = (await pnRes.json().catch(() => []))[0];
        if (pn) nomDestinataire = [pn.prenom, pn.nom].filter(Boolean).join(" ") || null;
      } catch (e) {
        console.error("[submit_rating] nom du destinataire illisible :", e.message);
      }

      const corps = {
        reviewer_id: caller.id,
        reviewee_provider_id: destinataire,
        rating: note,
        comment: texte,
        mission_id,
      };
      if (nomDestinataire) corps.reviewee_name = nomDestinataire;
      if (Array.isArray(tags) && tags.length) corps.tags = tags.slice(0, 10).map(t => String(t).slice(0, 40));

      const insRes = await fetch(`${SUPABASE_URL}/rest/v1/ratings`, {
        method: "POST",
        headers: { ...headers, "Prefer": "return=representation" },
        body: JSON.stringify(corps),
      });
      const insRows = await insRes.json().catch(() => []);
      if (!insRes.ok || !Array.isArray(insRows) || insRows.length === 0) {
        console.error(`[submit_rating] insertion refusée pour ${mission_id} : ${insRes.status} ${JSON.stringify(insRows)}`);
        return res.status(500).json({ error: "Votre avis n'a pas pu être enregistré. Réessayez." });
      }
      return res.status(200).json({ ok: true });
    }

    // ── Les prestations que j'ai déjà notées ──────────────────────────
    //
    // Cette lecture se faisait depuis le navigateur, en filtrant sur
    // `reviewer_id`. Or filtrer sur une colonne exige de pouvoir la lire : tant
    // que le front en avait besoin, `ratings.reviewer_id` devait rester
    // accessible à tous les comptes — et la table étant en lecture publique,
    // n'importe qui pouvait dresser la carte de QUI a noté QUI.
    //
    // En la déplaçant ici, la colonne peut être retirée de la lecture publique
    // sans rien casser. Le serveur ne renvoie que les identifiants de
    // prestations de l'appelant, rien d'autre.
    if (action === "mes_avis") {
      const caller = await verifyUser(req, SUPABASE_URL, SERVICE_ROLE_KEY);
      if (!caller) return res.status(401).json({ error: "Non authentifié" });
      const r = await fetch(
        `${SUPABASE_URL}/rest/v1/ratings?reviewer_id=eq.${caller.id}&select=mission_id`,
        { headers }
      );
      if (!r.ok) {
        const detail = await r.text().catch(() => "");
        console.error(`[mes_avis] lecture impossible (${r.status}) : ${detail.slice(0, 200)}`);
        // Une liste vide et une lecture impossible se ressemblent à l'écran :
        // sans ce signal, le bouton « Noter » réapparaîtrait sur une prestation
        // déjà notée, et l'insertion serait refusée sans explication.
        return res.status(500).json({ error: "Vos avis n'ont pas pu être relus." });
      }
      const lignes = await r.json().catch(() => []);
      return res.status(200).json({
        mission_ids: (Array.isArray(lignes) ? lignes : []).map(x => x.mission_id).filter(Boolean),
      });
    }

    if (action === "my_missions") {
      const caller = await verifyUser(req, SUPABASE_URL, SERVICE_ROLE_KEY);
      if (!caller) return res.status(401).json({ error: "Non authentifié" });
      const [r1, r2] = await Promise.all([
        fetch(`${SUPABASE_URL}/rest/v1/missions?prestataire_id=eq.${caller.id}&status=eq.pending_acceptance&select=id,sector,metier,date,heure_debut,hours,tarif_horaire,acceptance_deadline,client_id,titre,ville,adresse,description&order=created_at.desc`, { headers }),
        fetch(`${SUPABASE_URL}/rest/v1/missions?prestataire_id=eq.${caller.id}&status=eq.assigned&select=id,sector,metier,date,date_debut,date_fin,heure_debut,hours,actual_hours,tarif_horaire,client_id,titre,ville,adresse,description,validation_prestataire,status,arrived_at,started_at,extra_hours_requested,extra_hours_status,extra_hours_tarif,extra_hours_appliquees,extra_hours_portee,extra_hours_jours,montant_heures_ajoutees,heures_ajoutees_dernier_jour,delay_status,arrival_delay_minutes&order=created_at.desc`, { headers }),
      ]);
      const [pending, assigned] = await Promise.all([r1.json(), r2.json()]);
      // Journées absentes des séries en cours (23/12/2026), lues à part : la liste
      // ci-dessus nomme ses colonnes, et une colonne absente (migration non passée)
      // ferait échouer toute la lecture.
      if (Array.isArray(assigned) && assigned.length) {
        try {
          const ra = await fetch(`${SUPABASE_URL}/rest/v1/missions?id=in.(${assigned.map(m => m.id).join(",")})&select=id,jours_absents`, { headers });
          const da = ra.ok ? await ra.json().catch(() => null) : null;
          if (Array.isArray(da)) {
            const parId = Object.fromEntries(da.map(l => [l.id, Array.isArray(l.jours_absents) ? l.jours_absents : []]));
            for (const m of assigned) m.jours_absents = parId[m.id] || [];
          } else if (!ra.ok) {
            const t = await ra.text().catch(() => "");
            if (!/jours_absents/.test(t)) console.error(`[my_missions] journées absentes illisibles (${ra.status})`);
          }
        } catch (e) {
          console.error("[my_missions] journées absentes illisibles :", e.message);
        }
        // La demande de report en attente (api/_report.js), lue à part pour la
        // même raison.
        const reports = await lireReports(assigned.map(m => m.id), SUPABASE_URL, headers, "my_missions");
        for (const m of assigned) Object.assign(m, reports.get(m.id) || {});
      }
      const pendingList = Array.isArray(pending) ? pending : [];
      const nowIso = new Date().toISOString();
      const expired = pendingList.filter(m => m.acceptance_deadline && m.acceptance_deadline < nowIso);
      const stillPending = pendingList.filter(m => !m.acceptance_deadline || m.acceptance_deadline >= nowIso);
      if (expired.length > 0) {
        await Promise.all(expired.map(async m => {
          // Écriture conditionnée : seule la requête qui détache RÉELLEMENT le
          // prestataire prévient le client. Deux lectures simultanées (deux
          // onglets, deux appareils) le prévenaient deux fois — notification
          // et push en double (relecture du 13/10/2026).
          const det = await fetch(`${SUPABASE_URL}/rest/v1/missions?id=eq.${m.id}&prestataire_id=eq.${caller.id}&status=eq.pending_acceptance&select=id`, {
            method: "PATCH", headers: { ...headers, "Prefer": "return=representation" },
            // Statut volontairement inchangé : l'expiration d'une prestation payée
            // implique un remboursement, et cette écriture-là appartient au cron
            // (cron-reset-monthly), seul endroit où la logique d'argent est tenue.
            // La laisser ici renvoyait la prestation en « open » sans rembourser.
            body: JSON.stringify({ prestataire_id: null }),
          }).catch(e => { console.error("[missions/my_missions] expiration impossible :", e?.message); return null; });
          const detaches = det?.ok ? await det.json().catch(() => []) : [];
          if (det && !det.ok) console.error("[missions/my_missions] expiration refusée :", det.status, await det.text().catch(() => ""));
          // Notifier le client que le prestataire n'a pas répondu dans les temps
          if (m.client_id && Array.isArray(detaches) && detaches.length > 0) {
            await notifier({
                user_id: m.client_id, type: "mission",
                title: "Prestataire non disponible ⏱️",
                body: `Le prestataire n'a pas répondu à temps pour la prestation "${m.metier || m.titre || ""}". Elle est de nouveau disponible.`,
              }, SUPABASE_URL, headers).catch(e => console.error("[missions/my_missions] échec ignoré :", e?.message));
          }
        }));
      }
      // ── Ce que voit un prestataire AVANT d'accepter ────────────────────
      //
      // LA DISTANCE, PAS L'ADRESSE.
      //
      // L'adresse exacte était transmise à tout prestataire sollicité, y
      // compris à ceux qui refuseraient. Pour un hôtel, sans conséquence ; pour
      // une prestation au domicile d'un particulier, c'est l'adresse complète
      // d'une personne communiquée à quelqu'un qui n'y mettra jamais les pieds.
      // La minimisation (RGPD art. 5.1.c) demande l'inverse : le strict
      // nécessaire à la décision.
      //
      // Ce qui est nécessaire à la décision, c'est « est-ce loin ? ». La
      // distance y répond sans rien exposer, et le serveur la calcule déjà pour
      // filtrer les candidats — elle était simplement jetée après usage.
      //
      // Elle est donnée À VOL D'OISEAU et arrondie, avec un tilde à
      // l'affichage : annoncer 12 km quand la route en fait 20 serait pire que
      // ne rien dire.
      //
      // L'adresse complète réapparaît dès l'acceptation, dans `assigned`.
      let villePresta = null;
      try {
        const ur = await fetch(`${SUPABASE_URL}/auth/v1/admin/users/${caller.id}`, { headers });
        const ud = await ur.json();
        villePresta = ud?.user_metadata?.ville || ud?.user_metadata?.code_postal || null;
      } catch (e) {
        console.error("[my_missions] ville du prestataire illisible :", e.message);
      }
      const coordPresta = villePresta ? await geocodeFR(villePresta) : null;

      const pendingSansAdresse = await Promise.all(stillPending.map(async (m) => {
        let distance_km = null;
        if (coordPresta) {
          const lieu = [m.adresse, m.ville].filter(Boolean).join(" ");
          const c = lieu ? await geocodeFR(lieu) : null;
          if (c) distance_km = Math.round(haversineKm(coordPresta.lat, coordPresta.lon, c.lat, c.lon));
        }
        // `adresse` retirée de la réponse, pas seulement masquée à l'affichage :
        // une donnée envoyée au navigateur est une donnée communiquée.
        const { adresse, ...sansAdresse } = m;
        return { ...sansAdresse, distance_km };
      }));

      // Le nom du client, sur les prestations ACCEPTÉES seulement.
      //
      // L'écran du prestataire ouvrait la messagerie sur « Client », en dur :
      // il écrivait à quelqu'un sans savoir à qui. Le nom n'est pas ajouté aux
      // prestations `pending` — tant qu'il n'a pas accepté, il n'a pas à savoir
      // qui est derrière la demande, au même titre que l'adresse (minimisation,
      // RGPD art. 5.1.c). Une fois la prestation acceptée, il a de toute façon
      // l'adresse et il doit pouvoir nommer son interlocuteur.
      const assignedList = Array.isArray(assigned) ? assigned : [];
      const idsClients = [...new Set(assignedList.map(m => m.client_id).filter(Boolean))];
      if (idsClients.length > 0) {
        try {
          const cr = await fetch(`${SUPABASE_URL}/rest/v1/profiles?id=in.(${idsClients.join(",")})&select=id,prenom,nom`, { headers });
          const cd = await cr.json();
          if (!cr.ok) throw new Error(JSON.stringify(cd).slice(0, 200));
          const noms = {};
          (Array.isArray(cd) ? cd : []).forEach(pr => {
            const n = `${pr.prenom || ""} ${pr.nom || ""}`.trim();
            if (n) noms[pr.id] = n;
          });
          assignedList.forEach(m => { m.client_name = noms[m.client_id] || null; });
        } catch (e) {
          console.error("[my_missions] noms des clients illisibles :", e.message);
        }
      }

      return res.status(200).json({
        pending:  pendingSansAdresse,
        assigned: assignedList,
      });
    }

    if (action === "respond_mission") {
      const caller = await verifyUser(req, SUPABASE_URL, SERVICE_ROLE_KEY);
      if (!caller) return res.status(401).json({ error: "Non authentifié" });
      const { mission_id, response, presta_name } = payload;
      if (!mission_id || !isUuid(mission_id)) return res.status(400).json({ error: "mission_id requis" });
      if (!["accept","refuse"].includes(response)) return res.status(400).json({ error: "response invalide" });

      // Vérification quota (même logique que `accept`) — vérification atomique via RPC
      if (response === "accept") {
        const quotaResult = await quotaMensuelAtteint(caller.id, SUPABASE_URL, headers, mission_id);
        if (quotaResult) return res.status(403).json(quotaResult);
      }

      const mr = await fetch(`${SUPABASE_URL}/rest/v1/missions?id=eq.${mission_id}&prestataire_id=eq.${caller.id}&status=eq.pending_acceptance&select=id,client_id,sector,metier,titre,acceptance_deadline,date,heure_debut,hours,stripe_payment_intent,montant_total,tarif_horaire,ville,adresse,tiers_declaration,prestataire_id`, { headers });
      const mData = await mr.json();
      const mission = Array.isArray(mData) && mData[0];
      if (!mission) return res.status(404).json({ error: "Prestation introuvable ou délai dépassé" });

      // Vérification serveur du délai d'acceptation (le contrôle frontend seul est insuffisant)
      if (mission.acceptance_deadline && mission.acceptance_deadline < new Date().toISOString()) {
        // Délai dépassé : le client sera remboursé par le cron d'expiration, qui
        // clôt la prestation. On ne la renvoie donc pas en « open » ici, ce qui
        // l'aurait rendue acceptable alors que le paiement va être rendu.
        // Seulement si elle lui est TOUJOURS proposée : entre la lecture et
        // ici, la tâche planifiée a pu la confier au candidat suivant — c'est
        // lui qui était effacé (relecture du 15/11/2026).
        // Résultat vérifié : un refus de PostgREST résout normalement (CLAUDE.md 1.2).
        try {
          const ef = await fetch(`${SUPABASE_URL}/rest/v1/missions?id=eq.${mission_id}&prestataire_id=eq.${caller.id}&status=eq.pending_acceptance`, {
            method: "PATCH",
            headers: { ...headers, "Prefer": "return=minimal" },
            body: JSON.stringify({ prestataire_id: null }),
          });
          if (!ef.ok) console.error(`[respond_mission] délai dépassé : prestataire NON retiré de ${mission_id} (${ef.status}) ${resumeErreur(await ef.json().catch(() => null))}`);
        } catch (e) {
          console.error(`[respond_mission] délai dépassé : prestataire NON retiré de ${mission_id} :`, e.message);
        }
        return res.status(410).json({ error: "Le délai d'acceptation est dépassé. Le client va être remboursé et pourra vous solliciter à nouveau." });
      }

      // Vérification conflit de créneau — bloquer l'acceptation si le prestataire a déjà une mission ce jour/heure
      if (response === "accept") {
        const conflict = await checkPrestaireConflict(caller.id, mission, SUPABASE_URL, headers, mission_id);
        if (conflict) {
          return res.status(409).json({ error: `Vous avez déjà une prestation assignée sur ce créneau (${mission.date} ${mission.heure_debut || ""}). Vous ne pouvez pas accepter deux prestations simultanées.` });
        }
      }

      // Récupérer le vrai nom du prestataire depuis la DB (pas depuis le payload client)
      let resolvedPrestaName = "Votre prestataire";
      try {
        const prRes = await fetch(`${SUPABASE_URL}/rest/v1/profiles?id=eq.${caller.id}&select=prenom,nom`, { headers });
        const prData = await prRes.json();
        if (Array.isArray(prData) && prData[0]) {
          resolvedPrestaName = [prData[0].prenom, prData[0].nom].filter(Boolean).join(" ") || resolvedPrestaName;
        }
      } catch (e) { console.error("[missions] nom du prestataire illisible :", e.message); }

      // Refus d'une demande directe : la prestation ne repart pas en « open » avec
      // l'argent du client toujours bloqué. Elle passe en « refused » et le client
      // est remboursé, conformément à ce que lui annonce l'écran d'attente
      // (« votre paiement est intégralement remboursé ») et au parcours qui lui
      // propose ensuite un autre prestataire.
      const patchBody = response === "accept"
        ? { status: "assigned" }
        : { status: "refused", prestataire_id: null };
      // Signature du contrat de prestation par le prestataire : l'écran la
      // recueille avant d'accepter, mais sa date restait dans le navigateur
      // (01/10/2026). Posée ici par le serveur, à son heure.
      if (response === "accept" && payload.contrat_signe === true) {
        patchBody.contrat_presta_signe_at = new Date().toISOString();
      } else if (response === "accept") {
        console.error(`[respond_mission] signature du contrat NON transmise pour ${mission_id}`);
      }
      // Conditionnée au prestataire aussi : la prestation a pu passer au
      // candidat suivant pendant les vérifications ci-dessus. Sa réponse
      // s'appliquait alors à la place du nouveau — « acceptée » pour quelqu'un
      // qui n'avait rien accepté ni signé (relecture du 15/11/2026).
      const respondPatch = await fetch(`${SUPABASE_URL}/rest/v1/missions?id=eq.${mission_id}&prestataire_id=eq.${caller.id}&status=eq.pending_acceptance`, {
        method: "PATCH",
        headers: { ...headers, "Prefer": "return=representation", "Accept": "application/json" },
        body: JSON.stringify(patchBody),
      });
      const respondedRows = await respondPatch.json().catch(() => []);
      // Un refus de la base n'est pas « plus en attente » : il était annoncé
      // comme tel, sans trace (CLAUDE.md 1.2, relecture du 16/11/2026).
      if (!respondPatch.ok) {
        console.error(`[respond_mission] réponse de ${caller.id} NON enregistrée pour ${mission_id} (${respondPatch.status}) : ${resumeErreur(respondedRows)}`);
        return res.status(500).json({ error: "Votre réponse n'a pas pu être enregistrée. Réessayez dans un instant." });
      }
      if (!Array.isArray(respondedRows) || respondedRows.length === 0) {
        return res.status(409).json({ error: "La prestation n'est plus en attente — délai dépassé ou déjà assignée." });
      }
      if (response === "accept") {
        await declencherOffreLancement(caller.id, SUPABASE_URL, headers);
      }

      // Prestation affectée par la plateforme (CGPS art. 5.2) : un refus n'annule
      // rien, il fait passer au candidat suivant. Le client n'a désigné personne, il
      // n'a donc pas à être renvoyé à la case départ ni remboursé d'une commande qui
      // tient toujours. À défaut de candidat, la prestation part en diffusion.
      let rembRefus = { ok: true, mode: "sans_objet" };
      let cascade = null;
      if (response !== "accept" && affecteeParLaPlateforme(mission)) {
        cascade = await affecterCandidatSuivant(mission, SUPABASE_URL, headers, "refusee");
        console.log(`[respond_mission] refus sur prestation affectée ${mission_id} → ${cascade.mode}`);
        // Cascade en échec : la prestation, déjà « refusée », restait payée sans
        // personne ni remboursement (relecture du 05/10/2026). On rembourse,
        // comme un refus ordinaire.
        if (cascade.mode === "echec" && !(await toujoursRefusee(mission_id, SUPABASE_URL, headers))) {
          console.error(`[respond_mission] cascade en échec mais prestation ${mission_id} plus « refusée » — pas de remboursement, à vérifier.`);
        } else if (cascade.mode === "echec") {
          // L'heure de début passée, personne d'autre ne sera cherché : la
          // reprise ne doit pas être annoncée (relecture du 13/11/2026).
          const rechercheEncore = cascade.raison !== "heure_passee";
          cascade = null;
          rembRefus = await rembourserPrestation(mission, SUPABASE_URL, headers, "refus-presta");
          // Remise en attente, une prestation affectée par la plateforme repart
          // au candidat suivant au passage de la tâche planifiée : le client ne
          // doit pas lire « choisissez un autre prestataire » — il en
          // réserverait un second (relecture du 12/11/2026).
          // L'heure passée, personne ne sera cherché : le client apprend que son
          // paiement lui sera rendu, pas « choisissez un autre prestataire » —
          // il n'en avait choisi aucun (relecture du 13/11/2026).
          // Remboursé : le client l'apprend — pas « choisissez un autre
          // prestataire », il n'en avait choisi aucun (relecture du 14/11/2026).
          if (rembRefus.ok) cascade = { mode: "remboursement" };
          else if (await remettreARembourser(mission_id, SUPABASE_URL, headers, "respond_mission")) cascade = { mode: rechercheEncore ? "reprise" : "remboursement" };
        }
      } else if (response !== "accept") {
        rembRefus = await rembourserPrestation(mission, SUPABASE_URL, headers, "refus-presta");
        if (!rembRefus.ok) await remettreARembourser(mission_id, SUPABASE_URL, headers, "respond_mission");
      }

      if (mission.client_id) {
        const missionLabel = mission.titre || mission.metier || "";
        const isAccepted = response === "accept";

        // Ce que le client doit lire quand sa commande TIENT (prestation affectée
        // par la plateforme). L'e-mail, le SMS et la notification du téléphone
        // lui disaient pourtant « refusé — choisissez un autre prestataire » : il
        // en réservait un second pour le même créneau (relecture du 12/11/2026).
        const texteCascade = !cascade ? null
          : cascade.mode === "affectation"
            ? "Le prestataire pressenti n'est pas disponible. Un autre professionnel correspondant à votre mission vient d'être sollicité — votre réservation et votre paiement sont conservés."
            : cascade.mode === "reprise"
              ? "Le prestataire pressenti n'est pas disponible. Nous recherchons un autre professionnel pour votre prestation ; à défaut, votre paiement vous sera intégralement remboursé. Inutile de réserver à nouveau."
            : cascade.mode === "remboursement"
              ? "Le prestataire pressenti n'est pas disponible, et aucun autre professionnel n'a pu être sollicité à temps : votre paiement vous sera intégralement remboursé."
              : "Le prestataire pressenti n'est pas disponible. Votre mission a été proposée à l'ensemble des professionnels du secteur — votre réservation et votre paiement sont conservés.";

        const enRemboursement = cascade?.mode === "remboursement";
        const titreCascade = enRemboursement ? "Prestataire non disponible" : "Recherche d'un autre prestataire 🔄";

        // Notification au client — dans l'application ET sur son téléphone.
        await notifier({
            user_id: mission.client_id,
            type: "mission",
            // Sur une prestation affectée par la plateforme, le client n'a désigné
            // personne : lui annoncer un « refus » et l'inviter à choisir quelqu'un
            // d'autre n'aurait aucun sens. On lui dit ce qui se passe réellement.
            title: isAccepted ? "Prestation acceptée ! 🎉"
              : cascade ? titreCascade : "Prestation refusée",
            body: isAccepted
              ? `${resolvedPrestaName} a accepté votre demande de mission.`
              : texteCascade || `${resolvedPrestaName} a décliné votre demande. Vous pouvez choisir un autre prestataire.`,
            ref_id: mission_id,
          }, SUPABASE_URL, headers);

        // Email + SMS client
        const ur = await fetch(`${SUPABASE_URL}/auth/v1/admin/users/${mission.client_id}`, { headers });
        const ud = await ur.json();
        const clientEmail = ud.email;
        const phone = ud.user_metadata?.telephone;
        const clientName = ud.user_metadata?.prenom || "Client";

        const RESEND_KEY  = (process.env.RESEND_API_KEY || "").replace(/\s/g, "");
        const RESEND_FROM = process.env.RESEND_FROM || "ALANE <onboarding@resend.dev>";
        if (RESEND_KEY && clientEmail) {
          await fetch("https://api.resend.com/emails", {
            method: "POST",
            headers: { "Authorization": `Bearer ${RESEND_KEY}`, "Content-Type": "application/json" },
            body: resendBody({
              from: RESEND_FROM,
              to: [clientEmail],
              subject: isAccepted ? `✅ ${resolvedPrestaName} a accepté la prestation !`
                : texteCascade ? (enRemboursement ? "Votre paiement vous sera remboursé" : "🔄 Nous recherchons un autre prestataire") : `❌ ${resolvedPrestaName} a refusé la prestation`,
              html: `<div style="font-family:sans-serif;max-width:480px;margin:auto;background:#0A1628;color:#fff;padding:32px;border-radius:16px">
                <h2 style="color:${isAccepted?"#10D98F":texteCascade?"#A29BFE":"#F25E5E"};margin:0 0 12px">${isAccepted?"Prestation acceptée ✅":texteCascade?titreCascade:"Prestation refusée ❌"}</h2>
                <p>Bonjour ${esc(clientName)},</p>
                ${isAccepted
                  ? `<p><strong>${esc(resolvedPrestaName)}</strong> a accepté votre demande de prestation <strong>${esc(missionLabel)}</strong>.</p><p>Connectez-vous à ALANE pour suivre la prestation.</p>`
                  : texteCascade
                    ? `<p>${esc(texteCascade)}</p>`
                    : `<p><strong>${esc(resolvedPrestaName)}</strong> a décliné votre prestation <strong>${esc(missionLabel)}</strong>.</p><p>Connectez-vous à ALANE pour choisir un autre prestataire.</p>`
                }
                <p style="margin-top:24px;color:rgba(255,255,255,0.5);font-size:12px">L'équipe ALANE · <a href="https://www.alane.fr" style="color:#7C6FE0;text-decoration:none;">www.alane.fr</a></p>
              </div>`,
            }),
          }).catch(e => console.error("[missions/respond_mission] échec ignoré :", e?.message));
        }

        const BREVO_KEY = (process.env.BREVO_API_KEY || "").replace(/\s/g, "");
        if (BREVO_KEY && phone) {
          const digits = phone.replace(/\D/g, "");
          const e164 = digits.startsWith("0") ? "33" + digits.slice(1) : digits.startsWith("33") ? digits : null;
          if (e164) {
            await fetch("https://api.brevo.com/v3/transactionalSMS/sms", {
              method: "POST",
              headers: { "api-key": BREVO_KEY, "Content-Type": "application/json" },
              body: JSON.stringify({
                sender: "ALANE",
                recipient: e164,
                content: smsClean(isAccepted
                  ? `ALANE - ${resolvedPrestaName} a accepté votre prestation ${missionLabel}. Connectez-vous pour suivre. — alane.fr`
                  : texteCascade
                    ? (enRemboursement
                      ? `ALANE - Le prestataire pressenti pour ${missionLabel} n'est pas disponible et l'heure est passée : votre paiement vous sera intégralement remboursé. — alane.fr`
                      : `ALANE - Le prestataire pressenti pour ${missionLabel} n'est pas disponible : nous en recherchons un autre, inutile de réserver à nouveau. — alane.fr`)
                    : `ALANE - ${resolvedPrestaName} a refusé votre prestation ${missionLabel}. Connectez-vous pour choisir un autre prestataire. — alane.fr`),
              }),
            }).catch(e => console.error("[missions/respond_mission] échec ignoré :", e?.message));
          }
        }

        // Web push client
        const pushTitle = isAccepted ? "Prestation acceptée ✅" : texteCascade ? titreCascade : "Prestation refusée";
        const pushBody  = isAccepted
          ? `${resolvedPrestaName} a accepté votre demande de mission.`
          : texteCascade ? (enRemboursement ? "Votre paiement vous sera intégralement remboursé." : "Votre réservation est conservée — inutile de réserver à nouveau.")
            : `${resolvedPrestaName} a refusé. Connectez-vous pour choisir un autre prestataire.`;
        sendPushToUser(mission.client_id, { title: pushTitle, body: pushBody, url: "/" }, SUPABASE_URL, headers).catch(e => console.error("[missions/respond_mission] échec ignoré :", e?.message));
      }

      // Reminder notification to prestataire when they accept
      if (response === "accept") {
        await notifier({ user_id: caller.id, type: "mission", title: "Rappel : signalez votre arrivée 📍", body: `N'oubliez pas de cliquer « Je suis sur place » dans l'app dès que vous arrivez pour la prestation ${mission.titre || mission.metier || ""}.`}, SUPABASE_URL, headers).catch(e => console.error("[missions/respond_mission] échec ignoré :", e?.message));
      }

      return res.status(200).json({ success: true });
    }

    // ── `notify_client` : plus aucun écran ne l'appelle (décision D5) ─────
    //
    // Elle envoyait au client un e-mail et un SMS « ALANE » dont le nom du
    // prestataire et le libellé de la prestation venaient du navigateur, sans
    // limite (étude d'octobre 2026). L'acceptation et le refus sont annoncés au
    // client par `respond_mission`, avec les données du serveur. L'action reste
    // acceptée, sans rien envoyer, pour les onglets d'une version antérieure.
    if (action === "notify_client") {
      const caller = await verifyUser(req, SUPABASE_URL, SERVICE_ROLE_KEY);
      if (!caller) return res.status(401).json({ error: "Non authentifié" });
      return res.status(200).json({ success: true });
    }

    // Le prestataire est désormais prévenu par le serveur, à l'affectation
    // (prevenirNouvelleDemande). L'action reste acceptée, sans rien envoyer, pour
    // les onglets encore ouverts sur une version antérieure de l'application :
    // ils l'appellent juste après l'affectation, qui a déjà prévenu.
    if (action === "notify_prestataire") {
      const caller = await verifyUser(req, SUPABASE_URL, SERVICE_ROLE_KEY);
      if (!caller) return res.status(401).json({ error: "Non authentifié" });
      return res.status(200).json({ success: true, deja_prevenu: true });
    }

    // ── Demande d'heures supplémentaires (client → prestataire) ────────
    if (action === "request_extra_hours") {
      const caller = await verifyUser(req, SUPABASE_URL, SERVICE_ROLE_KEY);
      if (!caller) return res.status(401).json({ error: "Non authentifié" });
      const { mission_id, extra_hours } = payload;
      if (!mission_id || !isUuid(mission_id)) return res.status(400).json({ error: "mission_id requis" });
      const eh = Number(extra_hours);
      // Un nombre ENTIER d'heures : sur une prestation d'un jour, elles s'ajoutent à
      // `hours`, colonne entière. 1,5 h passait ici et faisait échouer
      // l'application APRÈS le paiement du client (étude du 13/10/2026).
      if (!eh || !Number.isInteger(eh) || eh < 1 || eh > 8) return res.status(400).json({ error: "extra_hours invalide (nombre entier d'heures, de 1 à 8)" });

      // Vérifier que le client est bien propriétaire de la mission et qu'elle est en cours
      const mr = await fetch(`${SUPABASE_URL}/rest/v1/missions?id=eq.${mission_id}&client_id=eq.${caller.id}&status=eq.assigned&select=id,prestataire_id,metier,hours,actual_hours,extra_hours_status,extra_hours_requested,date,date_debut,date_fin,heure_debut,started_at,heures_ajoutees_dernier_jour,heures_ajoutees_detail`, { headers });
      const mData = await mr.json();
      const mission = Array.isArray(mData) && mData[0];
      if (!mission) return res.status(404).json({ error: "Prestation introuvable ou non active" });

      // Prestation de plusieurs jours (décision d'Alexandre du 06/10/2026) :
      //  • « jour » — des heures supplémentaires pour la journée EN COURS,
      //    facturées une fois ;
      //  • « commande » — modifier la commande : des heures en plus pour
      //    chacune des journées PAS ENCORE COMMENCÉES (hausse seulement).
      // La portée est figée ici (`extra_hours_jours`) : le prestataire chiffre,
      // le client paie et la clôture applique le même nombre de journées.
      // Une prestation d'un seul jour garde le chemin d'origine.
      const multi = surPlusieursJours(mission);
      let portee = null;
      if (multi) {
        portee = porteeDemande(mission, payload.portee === "commande" ? "commande" : "jour");
        if (!portee.ok) return res.status(400).json({ error: portee.detail });
      } else {
        // La demande n'était bornée par rien : ni ici, ni à l'écran. Un client
        // pouvait prolonger une prestation terminée depuis des heures — et
        // l'acceptation rallonge `hours`, donc le montant dû, donc le
        // versement, sur des heures que personne n'a travaillées.
        const fenetreSupp = fenetreHeuresSupp(finPremierJourMs(mission));
        if (!fenetreSupp.ouverte) {
          return res.status(400).json({
            error: "La prestation est terminée depuis plus de 20 minutes : une prestation supplémentaire "
                 + "ne peut plus être demandée. Réservez une nouvelle prestation.",
          });
        }
      }

      // Cap à 24h total pour éviter des prestations aberrantes. Sur plusieurs
      // jours, sur la journée visée la plus chargée, heures déjà ajoutées
      // comprises.
      const currentHours = portee
        ? dureeMaxDesJournees(mission, journeesCouvertes(mission, portee.portee, portee.jours, portee.journee))
        : Number(mission.hours || 0);
      if (currentHours + eh > 24) {
        return res.status(400).json({ error: `Durée totale dépasserait 24h (actuel ${currentHours}h + ${eh}h demandé)` });
      }
      // Refus si une demande est déjà en cours
      if (mission.extra_hours_status === "pending") {
        return res.status(409).json({ error: "Une demande de prestation supplémentaire est déjà en attente de réponse" });
      }
      // Une proposition chiffrée attend d'être réglée : en superposer une
      // seconde écraserait le tarif annoncé et le montant que le client
      // s'apprête à payer.
      if (mission.extra_hours_status === "accepte_presta") {
        return res.status(409).json({ error: "Une prolongation est déjà proposée et attend votre règlement." });
      }

      // Enregistrer la demande
      const demandeEcrite = await ecrireVerifie(`${SUPABASE_URL}/rest/v1/missions?id=eq.${mission_id}`,
        { extra_hours_requested: eh, extra_hours_status: "pending",
          ...(portee ? { extra_hours_portee: portee.portee, extra_hours_jours: portee.jours,
            // Le jour de la demande, retenu : réglée le lendemain, la
            // prolongation s'inscrivait au lendemain (relecture du 07/10/2026).
            extra_hours_journee: portee.portee === "jour" ? portee.journee : null } : {}) },
        headers, "heures_supp/demande");
      if (!demandeEcrite) return res.status(500).json({ error: "Votre demande n'a pas pu être enregistrée. Réessayez." });

      // Notifier le prestataire
      if (mission.prestataire_id) {
        await notifier({
            user_id: mission.prestataire_id,
            type: "mission",
            title: portee?.portee === "commande" ? "✏️ Demande de modification de commande" : "⏱ Demande de prestation supplémentaire",
            body: portee?.portee === "commande"
              ? `Le client souhaite ajouter ${eh}h par jour sur les ${portee.jours} journée${portee.jours > 1 ? "s" : ""} à venir de la prestation. Acceptez ou refusez depuis l'application.`
              : `Le client souhaite prolonger la prestation de ${eh} h${portee ? " aujourd'hui" : ""}. Acceptez ou refusez depuis l'application.`,
            ref_id: mission_id,
          }, SUPABASE_URL, headers).catch(e => console.error("[missions/request_extra_hours] échec ignoré :", e?.message));

        // Email au prestataire
        try {
          const prestaEmailRes = await fetch(`${SUPABASE_URL}/auth/v1/admin/users/${mission.prestataire_id}`, { headers: { "apikey": SERVICE_ROLE_KEY, "Authorization": `Bearer ${SERVICE_ROLE_KEY}` } });
          const prestaEmailData = await prestaEmailRes.json();
          const prestaEmail = prestaEmailData?.email;
          const RESEND_API_KEY = (process.env.RESEND_API_KEY || "").replace(/\s/g, "");
          const RESEND_FROM = process.env.RESEND_FROM || "ALANE <no-reply@alane.fr>";
          if (prestaEmail && RESEND_API_KEY) {
            await fetch("https://api.resend.com/emails", {
              method: "POST",
              headers: { "Authorization": `Bearer ${RESEND_API_KEY}`, "Content-Type": "application/json" },
              body: resendBody({
                from: RESEND_FROM,
                to: [prestaEmail],
                subject: "⏱ Demande de prestation supplémentaire",
                html: `<div style="font-family:sans-serif;max-width:480px;margin:auto;background:#0A1628;color:#fff;padding:32px;border-radius:16px">
                  <h2 style="color:#A29BFE;margin:0 0 12px">⏱ Prestation supplémentaire demandée</h2>
                  <p>Le client souhaite prolonger la prestation de <strong style="color:#fff">${eh} h</strong>.</p>
                  <p style="margin-top:12px">Ouvrez l'application pour accepter ou refuser cette demande :</p>
                  <p style="margin-top:16px"><a href="${appUrl()}" style="display:inline-block;background:#10D98F;color:#fff;text-decoration:none;padding:13px 24px;border-radius:10px;font-weight:700;font-size:15px">Ouvrir ALANE</a></p>
                  <p style="margin-top:24px;color:rgba(255,255,255,0.5);font-size:12px">L'équipe ALANE · <a href="https://www.alane.fr" style="color:#7C6FE0;text-decoration:none;">www.alane.fr</a></p>
                </div>`,
              }),
            });
          }
        } catch (e) { console.error("[missions] email de demande d'heures supplémentaires non envoyé :", e.message); }

        // Web push au prestataire
        sendPushToUser(mission.prestataire_id, {
          title: "⏱ Demande de prestation supplémentaire",
          body: `Le client souhaite prolonger la prestation de ${eh} h. Acceptez ou refusez dans l'app.`,
          url: "/",
        }, SUPABASE_URL, headers).catch(e => console.error("[missions/request_extra_hours] échec ignoré :", e?.message));
      }

      return res.status(200).json({ ok: true });
    }

    // ── Réponse aux heures supplémentaires (prestataire → client) ───────
    if (action === "respond_extra_hours") {
      const caller = await verifyUser(req, SUPABASE_URL, SERVICE_ROLE_KEY);
      if (!caller) return res.status(401).json({ error: "Non authentifié" });
      const { mission_id, response } = payload;
      if (!mission_id || !isUuid(mission_id)) return res.status(400).json({ error: "mission_id requis" });
      if (!["accept", "refuse"].includes(response)) return res.status(400).json({ error: "response invalide" });

      // Vérifier que le prestataire est bien assigné à cette mission
      const mr = await fetch(`${SUPABASE_URL}/rest/v1/missions?id=eq.${mission_id}&prestataire_id=eq.${caller.id}&status=eq.assigned&select=id,client_id,metier,hours,tarif_horaire,date,date_debut,date_fin,heure_debut,extra_hours_requested,extra_hours_status,extra_hours_jours,extra_hours_portee,extra_hours_journee,heures_ajoutees_detail,extra_hours_appliquees,extra_hours_tarif`, { headers });
      const mData = await mr.json();
      const mission = Array.isArray(mData) && mData[0];
      if (!mission) return res.status(404).json({ error: "Prestation introuvable ou non active" });
      const extraH = Number(mission.extra_hours_requested || 0);

      let devis = null;
      let tarifAnnonce = 0;
      if (response === "accept" && extraH > 0) {
        // L'ACCEPTATION N'APPLIQUE PLUS RIEN.
        //
        // Elle augmentait `hours` sur-le-champ, sans qu'aucun paiement
        // complémentaire ne soit réclamé. À la clôture, la part du prestataire
        // suivait les heures et les frais de service tombaient à zéro : ALANE
        // versait plus qu'elle n'avait encaissé, et perdait sa rémunération au
        // passage. Voir `api/_heures_supp.js` pour le chiffrage de la perte.
        //
        // Le prestataire annonce désormais son tarif — il fixe librement son
        // prix (CGPS art. 6.1), et une prolongation imprévue n'a pas de raison
        // d'être vendue au tarif d'un créneau réservé à l'avance. La durée ne
        // bouge qu'au paiement du client, dans `confirmer_heures_supp`.
        //
        // Sur une prestation d'un jour, les heures supplémentaires DÉJÀ réglées
        // sont versées au tarif `extra_hours_tarif` — un seul pour toutes. Le
        // réécrire ici, avant tout paiement, changeait le prix d'heures déjà
        // payées par le client : une heure réglée 20 € était versée 60 € si le
        // prestataire acceptait une seconde demande à 60 €/h, payée ou non (étude
        // du 13/10/2026, `e2e/75`). Le tarif des heures supplémentaires de la
        // prestation est donc celui de la première prolongation réglée.
        const tarifFixe = tarifSuppFixe(mission);
        const tarif = payload.tarif_horaire == null
          ? (tarifFixe ?? Number(mission.tarif_horaire || 0))
          : Number(payload.tarif_horaire);
        tarifAnnonce = tarif;
        if (!tarifSuppValide(tarif)) {
          return res.status(400).json({ error: `Tarif horaire invalide (entre ${TARIF_SUPP_MIN} et ${TARIF_SUPP_MAX} €).` });
        }
        if (tarifFixe !== null && Math.abs(tarif - tarifFixe) > 0.001) {
          return res.status(409).json({
            code: "tarif_heures_supp_fixe", tarif: tarifFixe,
            error: `Les prestations supplémentaires de cette prestation ont déjà été réglées à ${euros(tarifFixe)}/h : `
              + "une nouvelle prolongation se fait à ce même tarif.",
          });
        }
        // Même plafond qu'à la demande : la journée visée la plus chargée.
        const enCoursR = porteeDemande(mission, "jour");
        const dureeVisee = Number(mission.extra_hours_jours) > 0
          ? dureeMaxDesJournees(mission, journeesCouvertes(mission, mission.extra_hours_portee,
              Number(mission.extra_hours_jours),
              String(mission.extra_hours_journee || "").slice(0, 10) || (enCoursR.ok ? enCoursR.journee : dateDuJourFr())))
          : Number(mission.hours || 0);
        if (dureeVisee + extraH > 24) {
          return res.status(400).json({ error: "La durée totale dépasserait 24 h." });
        }

        const frais = await lireFraisService(SUPABASE_URL, headers);
        // Les journées couvertes, figées à la demande (06/10/2026).
        devis = prixHeuresSupp(extraH, tarif, joursFactures(mission, nombreDeJours(mission)), frais);
        if (!(devis.total > 0)) {
          return res.status(400).json({ error: "Montant de la prolongation incalculable." });
        }

        const up = await fetch(`${SUPABASE_URL}/rest/v1/missions?id=eq.${mission_id}&extra_hours_status=eq.pending`, {
          method: "PATCH",
          headers: { ...headers, "Prefer": "return=representation" },
          body: JSON.stringify({ extra_hours_status: "accepte_presta", extra_hours_tarif: tarif }),
        });
        const lignes = await up.json().catch(() => []);
        if (!up.ok || !Array.isArray(lignes) || lignes.length === 0) {
          console.error(`[heures_supp] acceptation non enregistrée pour ${mission_id} (${up.status}) : ${JSON.stringify(lignes).slice(0, 200)}`);
          return res.status(500).json({ error: "Votre réponse n'a pas pu être enregistrée. Réessayez." });
        }
      } else {
        // Refus : effacer la demande — seulement si elle attend encore une
        // réponse. Une fois le prix annoncé (« accepte_presta »), le client peut
        // être en train de payer : un refus à ce moment effaçait la prolongation
        // et le paiement, arrivé juste après, ne s'appliquait plus — client
        // débité, aucune heure en plus (audit « prestations », 01/10/2026).
        const rRefus = await fetch(`${SUPABASE_URL}/rest/v1/missions?id=eq.${mission_id}&extra_hours_status=eq.pending`, {
          method: "PATCH", headers: { ...headers, "Prefer": "return=representation" },
          body: JSON.stringify({ extra_hours_status: "refused", extra_hours_requested: null, extra_hours_portee: null, extra_hours_jours: null, extra_hours_journee: null }),
        });
        const refusees = await rRefus.json().catch(() => null);
        if (!rRefus.ok || !Array.isArray(refusees)) {
          console.error(`[heures_supp] refus non enregistré pour ${mission_id} (${rRefus.status})`);
          return res.status(500).json({ error: "Votre réponse n'a pas pu être enregistrée. Réessayez." });
        }
        if (refusees.length === 0) {
          return res.status(409).json({ error: "Aucune demande de prestation supplémentaire n'attend votre réponse : vous avez déjà répondu, et le client peut être en train de régler." });
        }
      }

      // Notifier le client
      if (mission.client_id) {
        const isAccepted = response === "accept";
        await notifier({
            user_id: mission.client_id,
            type: "mission",
            title: isAccepted ? "✅ Prestation supplémentaire acceptée" : "❌ Prestation supplémentaire refusée",
            body: isAccepted
              // Le tarif ANNONCÉ, et non part ÷ heures : sur une commande de
              // plusieurs journées, la part inclut leur nombre, et le client
              // lisait un tarif multiplié d'autant (relecture du 07/10/2026).
              ? `Le prestataire accepte la prolongation de ${extraH} h à ${euros(tarifAnnonce)}/h, `
                + `soit ${euros(devis?.total)} à régler. `
                + "La durée sera prolongée dès le règlement — rien n'est modifié avant."
              : "Le prestataire n'a pas pu accepter la prolongation.",
            ref_id: mission_id,
          }, SUPABASE_URL, headers).catch(e => console.error("[missions/respond_extra_hours] échec ignoré :", e?.message));

        // Web push au client
        sendPushToUser(mission.client_id, {
          title: isAccepted ? "✅ Prestation supplémentaire acceptée" : "❌ Prestation supplémentaire refusée",
          body: isAccepted
            ? `Le prestataire a accepté la prolongation de ${extraH}h.`
            : "Le prestataire n'a pas pu accepter la prolongation.",
          url: "/",
        }, SUPABASE_URL, headers).catch(e => console.error("[missions/respond_extra_hours] échec ignoré :", e?.message));
      }

      // `newHours` n'est plus renvoyé : la durée ne change qu'au paiement, et
      // l'annoncer ici ferait afficher au prestataire une prolongation qui n'a
      // pas encore d'effet.
      return res.status(200).json({
        ok: true,
        enAttenteDePaiement: response === "accept",
        devis: devis ? { heures: extraH, tarif: Number(payload.tarif_horaire ?? mission.tarif_horaire), ...devis } : null,
      });
    }

    // ── Paiement de la prolongation (client) ──────────────────────────
    //
    // C'est ce paiement, et lui seul, qui applique les heures supplémentaires.
    // Le PaymentIntent est vérifié AUPRÈS DE STRIPE : son statut, son montant et
    // la prestation qu'il porte. Se fier à ce que le navigateur affirme
    // reviendrait à laisser le client s'accorder des heures gratuitement.
    if (action === "confirmer_heures_supp") {
      const caller = await verifyUser(req, SUPABASE_URL, SERVICE_ROLE_KEY);
      if (!caller) return res.status(401).json({ error: "Non authentifié" });
      const { mission_id, payment_intent } = payload;
      if (!mission_id || !isUuid(mission_id)) return res.status(400).json({ error: "mission_id requis" });
      if (!payment_intent || typeof payment_intent !== "string") {
        return res.status(400).json({ error: "payment_intent requis" });
      }
      const resultat = await appliquerHeuresSupp({ missionId: mission_id, paymentIntent: payment_intent, clientId: caller.id, SUPABASE_URL, headers });
      return res.status(resultat.code).json(resultat.corps);
    }

    // ── Annulation par le prestataire ─────────────────────────────────
    // ── Droit de remplacement (CGPS art. 9) ───────────────────────────
    //
    // Un salarié ne peut jamais envoyer quelqu'un à sa place ; un prestataire de
    // services le peut, parce que le contrat porte sur un service et non sur sa
    // personne. C'est l'un des indices les plus forts d'indépendance, et il
    // n'existait jusqu'ici que dans le texte des CGPS.
    //
    // Le remplacement n'est exécuté qu'une fois les DEUX accords recueillis :
    // celui du remplaçant — indépendant, il ne peut pas être volontaire d'office
    // — et celui du client, qui reçoit quelqu'un chez lui ou chez son propre
    // client. Tant qu'il en manque un, le sortant reste titulaire et engagé.

    // Candidats proposables : le sortant choisit parmi eux, il ne saisit pas un
    // identifiant libre. Cela garantit que le remplaçant est un prestataire
    // vérifié, du bon métier, et libre sur le créneau.
    if (action === "remplacants_possibles") {
      const caller = await verifyUser(req, SUPABASE_URL, SERVICE_ROLE_KEY);
      if (!caller) return res.status(401).json({ error: "Non authentifié" });
      const { mission_id } = payload;
      if (!mission_id || !isUuid(mission_id)) return res.status(400).json({ error: "mission_id requis" });

      const mr = await fetch(`${SUPABASE_URL}/rest/v1/missions?id=eq.${mission_id}&prestataire_id=eq.${caller.id}&status=eq.assigned&select=id,metier,sector,date,date_debut,date_fin,heure_debut,hours,heures_ajoutees_detail,ville,adresse,tarif_horaire,started_at`, { headers });
      const mData = await mr.json().catch(() => []);
      const mission = Array.isArray(mData) && mData[0];
      if (!mission) return res.status(404).json({ error: "Prestation introuvable ou non concernée" });
      if (mission.started_at) return res.status(400).json({ error: "La prestation a déjà commencé : elle ne peut plus changer de titulaire" });

      // candidatsPourMission applique déjà métier, secteur, tarif plancher du
      // candidat, disponibilités déclarées et rayon d'intervention.
      const ids = await candidatsPourMission(mission, SUPABASE_URL, headers, [caller.id]);
      if (!ids.length) return res.status(200).json({ ok: true, candidats: [] });

      // Un candidat déjà pris sur le créneau ne sert à rien : on l'écarte ici
      // plutôt que de laisser le sortant proposer quelqu'un qui sera refusé.
      const libres = [];
      for (const id of ids.slice(0, 30)) {
        const conflit = await checkPrestaireConflict(id, mission, SUPABASE_URL, headers, mission_id);
        if (!conflit) libres.push(id);
        if (libres.length >= 12) break;
      }
      if (!libres.length) return res.status(200).json({ ok: true, candidats: [] });

      // On n'expose que ce qui est nécessaire pour choisir : un prénom, une
      // initiale de nom, le métier et la note. Ni téléphone, ni email, ni adresse.
      const candidats = [];
      for (const id of libres) {
        try {
          const ur = await fetch(`${SUPABASE_URL}/auth/v1/admin/users/${id}`, { headers });
          const u = ur.ok ? await ur.json() : null;
          const meta = u?.user_metadata || {};
          candidats.push({
            id,
            prenom: meta.prenom || meta.first_name || "Prestataire",
            initiale: String(meta.nom || meta.last_name || "").trim().slice(0, 1).toUpperCase() || null,
            metier: meta.metier || mission.metier || null,
            note: meta.note_moyenne ?? null,
          });
        } catch (e) {
          console.error(`[remplacants_possibles] profil ${id} illisible :`, e.message);
        }
      }
      return res.status(200).json({ ok: true, candidats });
    }

    if (action === "proposer_remplacant") {
      const caller = await verifyUser(req, SUPABASE_URL, SERVICE_ROLE_KEY);
      if (!caller) return res.status(401).json({ error: "Non authentifié" });
      const { mission_id, remplacant_id, motif } = payload;
      if (!mission_id || !isUuid(mission_id)) return res.status(400).json({ error: "mission_id requis" });
      if (!remplacant_id || !isUuid(remplacant_id)) return res.status(400).json({ error: "remplacant_id requis" });
      if (remplacant_id === caller.id) return res.status(400).json({ error: "Vous ne pouvez pas vous désigner vous-même" });

      const mr = await fetch(`${SUPABASE_URL}/rest/v1/missions?id=eq.${mission_id}&prestataire_id=eq.${caller.id}&status=eq.assigned&select=id,client_id,metier,sector,titre,date,heure_debut,hours,ville,adresse,tarif_horaire,started_at`, { headers });
      const mData = await mr.json().catch(() => []);
      const mission = Array.isArray(mData) && mData[0];
      if (!mission) return res.status(404).json({ error: "Prestation introuvable ou non concernée" });
      if (mission.started_at) return res.status(400).json({ error: "La prestation a déjà commencé : elle ne peut plus changer de titulaire" });

      // Le remplacement doit rester utile : proposer quelqu'un une heure avant
      // ne laisse au client aucun délai réel pour se prononcer.
      const debutMs = debutPrestationMs(mission.date, mission.heure_debut);
      if (debutMs !== null && debutMs - Date.now() < 2 * 3600000) {
        return res.status(400).json({
          error: "Un remplacement doit être proposé au moins 2 h avant le début, pour laisser au client le temps de se prononcer. Passé ce délai, utilisez l'annulation.",
        });
      }

      // Le remplaçant doit être éligible aujourd'hui, pas seulement inscrit : on
      // recalcule la liste plutôt que de faire confiance à l'identifiant reçu.
      const eligibles = await candidatsPourMission(mission, SUPABASE_URL, headers, [caller.id]);
      if (!eligibles.includes(remplacant_id)) {
        return res.status(400).json({ error: "Ce professionnel ne remplit pas les critères de la prestation (métier, secteur, tarif, disponibilité ou zone)." });
      }
      const conflit = await checkPrestaireConflict(remplacant_id, mission, SUPABASE_URL, headers, mission_id);
      if (conflit) return res.status(409).json({ error: "Ce professionnel a déjà une prestation sur ce créneau." });

      const insRes = await fetch(`${SUPABASE_URL}/rest/v1/mission_remplacements`, {
        method: "POST",
        headers: { ...headers, "Prefer": "return=representation" },
        body: JSON.stringify({
          mission_id,
          sortant_id: caller.id,
          entrant_id: remplacant_id,
          client_id: mission.client_id,
          motif: motif ? String(motif).slice(0, 500) : null,
          statut: "en_attente",
        }),
      });
      if (!insRes.ok) {
        const txt = await insRes.text().catch(() => "");
        // 404 : la migration 2026-08-06_droit_de_remplacement.sql n'est pas passée.
        if (insRes.status === 404) {
          console.error("[proposer_remplacant] table mission_remplacements absente — migration non appliquée");
          return res.status(503).json({ error: "Le remplacement n'est pas encore disponible. Contactez direction@alane.fr." });
        }
        // 409 : l'index unique partiel a rejeté une seconde demande ouverte.
        if (insRes.status === 409) {
          return res.status(409).json({ error: "Une demande de remplacement est déjà en cours sur cette prestation." });
        }
        console.error(`[proposer_remplacant] insertion refusée (${insRes.status}) :`, txt.slice(0, 300));
        return res.status(500).json({ error: "La demande de remplacement n'a pas pu être enregistrée." });
      }
      const ligne = (await insRes.json().catch(() => []))[0];

      const libelle = mission.titre || mission.metier || "Prestation";
      const quand = [mission.date, mission.heure_debut ? String(mission.heure_debut).replace(":", "h") : null].filter(Boolean).join(" à ");

      // Le remplaçant : on lui demande s'il accepte de prendre la prestation.
      await notifier({
          user_id: remplacant_id, type: "mission", ref_id: mission_id,
          title: "🤝 On vous propose de remplacer un confrère",
          body: `Un prestataire vous propose de reprendre « ${libelle} »${mission.ville ? " à " + mission.ville : ""}${quand ? " le " + quand : ""}. Vous êtes libre d'accepter ou non ; le client doit également donner son accord.`,
        }, SUPABASE_URL, headers).catch(e => console.error("[missions/proposer_remplacant] échec ignoré :", e?.message));
      sendPushToUser(remplacant_id, {
        title: "🤝 Remplacement proposé",
        body: `« ${libelle} »${quand ? " le " + quand : ""} — à vous de décider.`,
        url: "/",
      }, SUPABASE_URL, headers).catch(e => console.error("[missions/proposer_remplacant] échec ignoré :", e?.message));

      // Le client : son accord est requis, la prestation ne bouge pas sans lui.
      await notifier({
          user_id: mission.client_id, type: "mission", ref_id: mission_id,
          title: "🔄 Votre prestataire propose un remplaçant",
          body: `Pour « ${libelle} »${quand ? " le " + quand : ""}, votre prestataire propose qu'un confrère qualifié le remplace${motif ? ` (${String(motif).slice(0, 120)})` : ""}. Rien ne change tant que vous n'avez pas donné votre accord.`,
        }, SUPABASE_URL, headers).catch(e => console.error("[missions/proposer_remplacant] échec ignoré :", e?.message));
      sendPushToUser(mission.client_id, {
        title: "🔄 Remplaçant proposé",
        body: `« ${libelle} »${quand ? " le " + quand : ""} — votre accord est nécessaire.`,
        url: "/",
      }, SUPABASE_URL, headers).catch(e => console.error("[missions/proposer_remplacant] échec ignoré :", e?.message));

      return res.status(200).json({ ok: true, remplacement_id: ligne?.id || null });
    }

    if (action === "repondre_remplacement") {
      const caller = await verifyUser(req, SUPABASE_URL, SERVICE_ROLE_KEY);
      if (!caller) return res.status(401).json({ error: "Non authentifié" });
      const { remplacement_id, reponse, motif } = payload;
      if (!remplacement_id || !isUuid(remplacement_id)) return res.status(400).json({ error: "remplacement_id requis" });
      if (!["accepter", "refuser"].includes(reponse)) return res.status(400).json({ error: "reponse invalide" });

      const rr = await fetch(`${SUPABASE_URL}/rest/v1/mission_remplacements?id=eq.${remplacement_id}&select=*`, { headers });
      if (rr.status === 404) return res.status(503).json({ error: "Le remplacement n'est pas encore disponible. Contactez direction@alane.fr." });
      const rData = await rr.json().catch(() => []);
      const dem = Array.isArray(rData) && rData[0];
      if (!dem) return res.status(404).json({ error: "Demande introuvable" });
      if (dem.statut !== "en_attente") return res.status(400).json({ error: "Cette demande a déjà été traitée" });

      // Le rôle découle de l'identité de l'appelant, jamais du corps de la requête.
      const role = caller.id === dem.client_id ? "client"
                 : caller.id === dem.entrant_id ? "entrant"
                 : null;
      if (!role) return res.status(403).json({ error: "Non autorisé" });

      const mr = await fetch(`${SUPABASE_URL}/rest/v1/missions?id=eq.${dem.mission_id}&select=id,status,prestataire_id,client_id,metier,titre,date,heure_debut,hours,ville,started_at`, { headers });
      const mission = (await mr.json().catch(() => []))[0];
      if (!mission) return res.status(404).json({ error: "Prestation introuvable" });

      const libelle = mission.titre || mission.metier || "Prestation";
      const quand = [mission.date, mission.heure_debut ? String(mission.heure_debut).replace(":", "h") : null].filter(Boolean).join(" à ");

      if (reponse === "refuser") {
        // Résultat vérifié : une demande traitée entre-temps (acceptée par
        // l'autre partie, annulée) ne doit pas être annoncée « refusée ».
        const rRefus = await fetch(`${SUPABASE_URL}/rest/v1/mission_remplacements?id=eq.${remplacement_id}&statut=eq.en_attente`, {
          method: "PATCH", headers: { ...headers, "Prefer": "return=representation" },
          body: JSON.stringify({ statut: "refuse", refus_par: role, refus_motif: motif ? String(motif).slice(0, 500) : null }),
        });
        const refusees = await rRefus.json().catch(() => null);
        if (!rRefus.ok || !Array.isArray(refusees)) {
          console.error(`[repondre_remplacement] refus non enregistré pour ${remplacement_id} (${rRefus.status})`);
          return res.status(500).json({ error: "Votre refus n'a pas pu être enregistré. Réessayez." });
        }
        if (refusees.length === 0) return res.status(409).json({ error: "Cette demande vient d'être traitée" });
        // Le sortant reste titulaire : il doit le savoir sans ambiguïté, sinon il
        // croira être déchargé et ne se présentera pas.
        await notifier({
            user_id: dem.sortant_id, type: "mission", ref_id: dem.mission_id,
            title: "❌ Remplacement refusé",
            body: `${role === "client" ? "Le client" : "Le confrère que vous aviez proposé"} a refusé le remplacement pour « ${libelle} »${quand ? " le " + quand : ""}. Vous restez titulaire de cette prestation.`,
          }, SUPABASE_URL, headers).catch(e => console.error("[missions/repondre_remplacement] échec ignoré :", e?.message));
        sendPushToUser(dem.sortant_id, {
          title: "❌ Remplacement refusé",
          body: "Vous restez titulaire de la prestation.",
          url: "/",
        }, SUPABASE_URL, headers).catch(e => console.error("[missions/repondre_remplacement] échec ignoré :", e?.message));
        return res.status(200).json({ ok: true, statut: "refuse" });
      }

      // Le remplaçant qui accepte s'engage à exécuter la prestation : il signe
      // le contrat, comme à toute acceptation (décision d'Alexandre du 01/10/2026).
      if (role === "entrant" && payload.contrat_signe !== true) {
        return res.status(400).json({ code: "contrat_a_signer", error: "Signez le contrat de prestation pour accepter ce remplacement." });
      }
      // Accord : on pose le sien, puis on regarde si les deux sont réunis.
      const champ = role === "client" ? "accord_client_at" : "accord_entrant_at";
      const patch = await fetch(`${SUPABASE_URL}/rest/v1/mission_remplacements?id=eq.${remplacement_id}&statut=eq.en_attente`, {
        method: "PATCH", headers: { ...headers, "Prefer": "return=representation" },
        body: JSON.stringify({ [champ]: new Date().toISOString() }),
      });
      const maj = (await patch.json().catch(() => []))[0];
      if (!maj) return res.status(409).json({ error: "Cette demande vient d'être traitée" });

      const complet = Boolean(maj.accord_client_at && maj.accord_entrant_at);
      if (!complet) {
        const enAttenteDe = maj.accord_client_at ? "du remplaçant" : "du client";
        return res.status(200).json({ ok: true, statut: "en_attente", en_attente_de: enAttenteDe });
      }

      // Les deux accords sont là. Dernière vérification avant de basculer : la
      // prestation n'a pas commencé et le remplaçant n'a pas pris autre chose
      // entre-temps. Le premier accord peut dater de plusieurs heures.
      if (mission.started_at || mission.status !== "assigned") {
        await fetch(`${SUPABASE_URL}/rest/v1/mission_remplacements?id=eq.${remplacement_id}`, {
          method: "PATCH", headers: { ...headers, "Prefer": "return=minimal" },
          body: JSON.stringify({ statut: "expire" }),
        });
        return res.status(409).json({ error: "La prestation a changé d'état entre-temps : le remplacement ne peut plus être exécuté." });
      }
      const conflitFinal = await checkPrestaireConflict(dem.entrant_id, mission, SUPABASE_URL, headers, dem.mission_id);
      if (conflitFinal) {
        await fetch(`${SUPABASE_URL}/rest/v1/mission_remplacements?id=eq.${remplacement_id}`, {
          method: "PATCH", headers: { ...headers, "Prefer": "return=minimal" },
          body: JSON.stringify({ statut: "expire" }),
        });
        return res.status(409).json({ error: "Le remplaçant a pris une autre prestation sur ce créneau entre-temps." });
      }

      // Bascule. Le virement de fin de prestation lit prestataire_id : changer ce
      // champ suffit pour que le remplaçant soit payé de ce qu'il a réellement
      // fait, et facture en son nom.
      //
      // Conditionnée à l'état vérifié juste au-dessus — toujours au sortant,
      // toujours acceptée, pas démarrée — et le nombre de lignes est contrôlé.
      // Un tableau VIDE passait pour un succès : une prestation annulée ou
      // reprise entre-temps était annoncée « remplacement validé » aux trois
      // parties sans que rien n'ait changé (audit « prestations », 01/10/2026).
      // La demande est d'abord RÉSERVÉE — écriture conditionnée à « toujours en
      // attente ». Sans elle, une annulation du prestataire passée entre l'accord
      // et la bascule (demande fermée, client remboursé) n'empêchait rien : la
      // bascule confiait quand même la prestation au remplaçant, payé ensuite
      // sur un argent déjà rendu, et réécrivait « accepte » par-dessus « annule »
      // (relecture du 03/10/2026). De l'annulation et de l'accord, le premier
      // qui écrit l'emporte.
      const reserve = await fetch(`${SUPABASE_URL}/rest/v1/mission_remplacements?id=eq.${remplacement_id}&statut=eq.en_attente`, {
        method: "PATCH", headers: { ...headers, "Prefer": "return=representation" },
        body: JSON.stringify({ statut: "accepte" }),
      });
      const reservees = await reserve.json().catch(() => null);
      if (!reserve.ok || !Array.isArray(reservees)) {
        console.error(`[repondre_remplacement] réservation de la demande ${remplacement_id} refusée (${reserve.status})`);
        return res.status(500).json({ error: "Le changement de titulaire a échoué. La prestation reste au prestataire initial." });
      }
      if (reservees.length === 0) {
        return res.status(409).json({ error: "Cette demande de remplacement vient d'être annulée : la prestation reste au prestataire initial." });
      }
      const swap = await fetch(`${SUPABASE_URL}/rest/v1/missions?id=eq.${dem.mission_id}&prestataire_id=eq.${dem.sortant_id}&status=eq.assigned&started_at=is.null`, {
        method: "PATCH", headers: { ...headers, "Prefer": "return=representation" },
        // La signature du contrat est celle du remplaçant, au moment de son accord.
        body: JSON.stringify({ prestataire_id: dem.entrant_id, contrat_presta_signe_at: maj.accord_entrant_at || new Date().toISOString() }),
      });
      const basculees = await swap.json().catch(() => null);
      if (!swap.ok || !Array.isArray(basculees)) {
        console.error(`[repondre_remplacement] bascule refusée sur ${dem.mission_id} (${swap.status})`);
        // La demande réservée redevient en attente : rien n'a été basculé.
        await fetch(`${SUPABASE_URL}/rest/v1/mission_remplacements?id=eq.${remplacement_id}&statut=eq.accepte&execute_at=is.null`, {
          method: "PATCH", headers: { ...headers, "Prefer": "return=minimal" },
          body: JSON.stringify({ statut: "en_attente" }),
        }).catch(e => console.error("[repondre_remplacement] demande non rouverte :", e?.message));
        return res.status(500).json({ error: "Le changement de titulaire a échoué. La prestation reste au prestataire initial." });
      }
      if (basculees.length === 0) {
        await fetch(`${SUPABASE_URL}/rest/v1/mission_remplacements?id=eq.${remplacement_id}`, {
          method: "PATCH", headers: { ...headers, "Prefer": "return=minimal" },
          body: JSON.stringify({ statut: "expire" }),
        }).catch(e => console.error("[repondre_remplacement] expiration non enregistrée :", e?.message));
        return res.status(409).json({ error: "La prestation a changé d'état entre-temps : le remplacement ne peut plus être exécuté." });
      }
      await fetch(`${SUPABASE_URL}/rest/v1/mission_remplacements?id=eq.${remplacement_id}`, {
        method: "PATCH", headers: { ...headers, "Prefer": "return=minimal" },
        body: JSON.stringify({ execute_at: new Date().toISOString() }),
      }).catch(e => console.error("[repondre_remplacement] date d'exécution non enregistrée :", e?.message));

      // Reprendre la prestation d'un confrère est bien accepter une prestation :
      // le remplaçant l'exécute et la facture en son nom. Ne pas déclencher son
      // offre ici la lui refuserait pour un motif purement technique — le chemin
      // par lequel la prestation lui est arrivée.
      await declencherOffreLancement(dem.entrant_id, SUPABASE_URL, headers);

      const messages = [
        [dem.entrant_id, "✅ Vous reprenez une prestation", `Le remplacement est validé : « ${libelle} »${mission.ville ? " à " + mission.ville : ""}${quand ? " le " + quand : ""} vous revient. Les détails sont dans votre espace.`],
        [dem.client_id,  "✅ Remplacement validé",          `« ${libelle} »${quand ? " le " + quand : ""} sera assurée par le professionnel que vous avez accepté.`],
        [dem.sortant_id, "✅ Vous avez été remplacé",        `« ${libelle} »${quand ? " le " + quand : ""} a été reprise par le confrère que vous aviez proposé. Vous restez responsable de la bonne exécution devant le client (CGPS art. 9).`],
      ];
      for (const [uid, title, body] of messages) {
        await notifier({ user_id: uid, type: "mission", ref_id: dem.mission_id, title, body }, SUPABASE_URL, headers).catch(e => console.error("[missions/repondre_remplacement] échec ignoré :", e?.message));
        sendPushToUser(uid, { title, body, url: "/" }, SUPABASE_URL, headers).catch(e => console.error("[missions/repondre_remplacement] échec ignoré :", e?.message));
      }

      return res.status(200).json({ ok: true, statut: "accepte" });
    }

    // Demandes ouvertes concernant l'appelant, quel que soit son rôle. Sert aux
    // trois écrans : le client voit ce qu'on lui soumet, le remplaçant ce qu'on
    // lui propose, le sortant où en est sa demande.
    if (action === "mes_remplacements") {
      const caller = await verifyUser(req, SUPABASE_URL, SERVICE_ROLE_KEY);
      if (!caller) return res.status(401).json({ error: "Non authentifié" });

      const rr = await fetch(
        `${SUPABASE_URL}/rest/v1/mission_remplacements`
        + `?statut=eq.en_attente`
        + `&or=(client_id.eq.${caller.id},entrant_id.eq.${caller.id},sortant_id.eq.${caller.id})`
        + `&select=id,mission_id,sortant_id,entrant_id,client_id,motif,accord_client_at,accord_entrant_at,created_at`
        + `&order=created_at.desc&limit=20`,
        { headers }
      );
      // Migration non appliquée : on ne casse pas l'écran, on renvoie une liste vide.
      if (rr.status === 404) return res.status(200).json({ ok: true, remplacements: [], indisponible: true });
      const lignes = rr.ok ? await rr.json().catch(() => []) : [];
      if (!Array.isArray(lignes) || !lignes.length) return res.status(200).json({ ok: true, remplacements: [] });

      // On enrichit avec le strict nécessaire à l'affichage : de quelle
      // prestation il s'agit, et qui est proposé. Pas de coordonnées.
      const missionIds = [...new Set(lignes.map(l => l.mission_id))];
      const mRes = await fetch(
        `${SUPABASE_URL}/rest/v1/missions?id=in.(${missionIds.join(",")})&select=id,titre,metier,sector,date,heure_debut,hours,ville`,
        { headers }
      );
      const missions = mRes.ok ? await mRes.json().catch(() => []) : [];
      const parId = Object.fromEntries((Array.isArray(missions) ? missions : []).map(m => [m.id, m]));

      const nomsRequis = [...new Set(lignes.flatMap(l => [l.sortant_id, l.entrant_id]))];
      const noms = {};
      for (const id of nomsRequis) {
        try {
          const ur = await fetch(`${SUPABASE_URL}/auth/v1/admin/users/${id}`, { headers });
          const meta = ur.ok ? (await ur.json())?.user_metadata || {} : {};
          noms[id] = {
            prenom: meta.prenom || meta.first_name || "Prestataire",
            initiale: String(meta.nom || meta.last_name || "").trim().slice(0, 1).toUpperCase() || null,
          };
        } catch (e) {
          console.error(`[mes_remplacements] profil ${id} illisible :`, e.message);
          noms[id] = { prenom: "Prestataire", initiale: null };
        }
      }

      return res.status(200).json({
        ok: true,
        remplacements: lignes.map(l => ({
          id: l.id,
          mission_id: l.mission_id,
          motif: l.motif,
          role: caller.id === l.client_id ? "client" : caller.id === l.entrant_id ? "entrant" : "sortant",
          deja_repondu: caller.id === l.client_id ? Boolean(l.accord_client_at)
                      : caller.id === l.entrant_id ? Boolean(l.accord_entrant_at)
                      : null,
          accord_client: Boolean(l.accord_client_at),
          accord_entrant: Boolean(l.accord_entrant_at),
          sortant: noms[l.sortant_id],
          entrant: noms[l.entrant_id],
          mission: parId[l.mission_id] || null,
        })),
      });
    }

    if (action === "annuler_remplacement") {
      const caller = await verifyUser(req, SUPABASE_URL, SERVICE_ROLE_KEY);
      if (!caller) return res.status(401).json({ error: "Non authentifié" });
      const { remplacement_id } = payload;
      if (!remplacement_id || !isUuid(remplacement_id)) return res.status(400).json({ error: "remplacement_id requis" });

      const rr = await fetch(`${SUPABASE_URL}/rest/v1/mission_remplacements?id=eq.${remplacement_id}&sortant_id=eq.${caller.id}&statut=eq.en_attente&select=id,mission_id,entrant_id,client_id`, { headers });
      if (rr.status === 404) return res.status(503).json({ error: "Le remplacement n'est pas encore disponible. Contactez direction@alane.fr." });
      const dem = (await rr.json().catch(() => []))[0];
      if (!dem) return res.status(404).json({ error: "Demande introuvable ou déjà traitée" });

      await fetch(`${SUPABASE_URL}/rest/v1/mission_remplacements?id=eq.${remplacement_id}&statut=eq.en_attente`, {
        method: "PATCH", headers: { ...headers, "Prefer": "return=minimal" },
        body: JSON.stringify({ statut: "annule" }),
      });
      for (const uid of [dem.entrant_id, dem.client_id]) {
        await notifier({
            user_id: uid, type: "mission", ref_id: dem.mission_id,
            title: "↩️ Demande de remplacement retirée",
            body: "Le prestataire initial a retiré sa demande : il assurera finalement la prestation lui-même.",
          }, SUPABASE_URL, headers).catch(e => console.error("[missions/annuler_remplacement] échec ignoré :", e?.message));
      }
      return res.status(200).json({ ok: true, statut: "annule" });
    }

    if (action === "presta_cancel") {
      const caller = await verifyUser(req, SUPABASE_URL, SERVICE_ROLE_KEY);
      if (!caller) return res.status(401).json({ error: "Non authentifié" });
      const { mission_id } = payload;
      if (!mission_id || !isUuid(mission_id)) return res.status(400).json({ error: "mission_id requis" });

      const mr = await fetch(`${SUPABASE_URL}/rest/v1/missions?id=eq.${mission_id}&prestataire_id=eq.${caller.id}&status=in.(assigned,pending_acceptance)&select=id,status,client_id,metier,titre,stripe_payment_intent,montant_total,heure_debut,sector,date,ville,hours,started_at,validation_prestataire,date_debut,date_fin,actual_hours,heures_ajoutees_detail,extra_hours_appliquees,extra_hours_payment_intent,heures_ajoutees_total`, { headers });
      const mData = await mr.json();
      const mission = Array.isArray(mData) && mData[0];
      if (!mission) return res.status(404).json({ error: "Prestation introuvable ou non annulable" });

      // Une demande pas encore acceptée se REFUSE, elle ne s'annule pas. Par
      // « annuler », une prestation affectée par la plateforme était remboursée
      // et close au lieu de passer au candidat suivant (CGPS art. 5.2) — audit
      // « prestations », 01/10/2026. L'écran ne propose d'ailleurs l'annulation
      // que sur les prestations acceptées.
      if (mission.status === "pending_acceptance") {
        return res.status(409).json({ code: "utiliser_refus", error: "Vous n'avez pas encore accepté cette demande : refusez-la plutôt que de l'annuler." });
      }

      // ── UNE PRESTATION FAITE NE S'ANNULE PLUS ─────────────────────────
      //
      // Le filtre de statut laissait passer toute prestation `assigned` — or
      // elle le reste jusqu'à ce que le CLIENT valide, c'est-à-dire bien après
      // que le travail a été exécuté et confirmé par le prestataire.
      //
      // « Annuler » remboursait alors intégralement un client qui a reçu son
      // service, et privait le prestataire de son dû. Le bouton restait affiché
      // sous « Validé — en attente client », ce qui en faisait moins une
      // possibilité qu'un piège.
      //
      // Deux refus, aux deux moments où la question ne se pose plus :
      const finMs = finPrestationMs(mission);
      if (mission.validation_prestataire) {
        return res.status(409).json({
          error: "Vous avez confirmé la fin de cette prestation : elle ne peut plus être annulée. "
               + "En cas de difficulté, écrivez à direction@alane.fr.",
        });
      }
      if (finMs && Date.now() > finMs) {
        return res.status(409).json({
          error: "Cette prestation est terminée : elle ne peut plus être annulée. "
               + "Confirmez-en la fin, ou écrivez à direction@alane.fr si elle ne s'est pas déroulée.",
        });
      }

      // ── UNE SÉRIE COMMENCÉE NE S'ANNULE PLUS EN BLOC ──────────────────
      //
      // Depuis que la fin d'une série est celle de son DERNIER jour (01/10/2026),
      // le refus ci-dessus ne jouait plus qu'après la dernière journée : un
      // prestataire pouvait annuler au quatrième jour d'une série de cinq, le
      // client était intégralement remboursé — trois journées faites gratuites —
      // et le prestataire n'était payé de rien. Avant, ce refus jouait dès la fin
      // de la première journée. Une série commencée se règle avec la plateforme,
      // pas par un remboursement intégral (relecture du 02/10/2026).
      // Même règle pour une prestation d'UN jour déjà pointée : annulée à 14 h
      // après un démarrage à 8 h, elle rendait tout au client et ne payait rien
      // des six heures faites (relecture du 03/10/2026).
      const premierJourSerie = String(mission.date_debut || mission.date || "").slice(0, 10);
      const serieEntamee = nombreDeJours(mission) > 1 && premierJourSerie && dateDuJourFr() > premierJourSerie;
      if (mission.started_at || serieEntamee) {
        return res.status(409).json({
          code: nombreDeJours(mission) > 1 ? "serie_commencee" : "prestation_commencee",
          error: (nombreDeJours(mission) > 1 ? "Cette série a commencé" : "Cette prestation a commencé")
               + " : elle ne peut plus être annulée d'ici. "
               + "Écrivez à direction@alane.fr — ce que vous avez déjà fait vous reste dû.",
        });
      }

      // Une demande de remplacement encore ouverte n'a plus d'objet : la laisser
      // en attente exposerait le client à accepter un remplaçant pour une
      // prestation qui n'existe plus. Fermée APRÈS avoir vérifié que la
      // prestation est bien celle de l'appelant (sinon n'importe quel compte
      // fermait celles d'autrui), mais AVANT le remboursement : c'est ce qui
      // empêche l'accord final du client de basculer la prestation vers le
      // remplaçant pendant l'appel à Stripe. Fermée après, cette fenêtre restait
      // ouverte : client remboursé, prestation pourtant attribuée au remplaçant,
      // qui l'aurait faite et été payé sur un argent déjà rendu (relecture du
      // 02/10/2026).
      // Les demandes ainsi fermées sont retenues : si l'annulation échoue AVANT
      // le remboursement (Stripe absent ou refusé), elles sont rouvertes. Sinon
      // le remplacement convenu disparaissait en silence alors que la prestation
      // restait au prestataire (relecture du 03/10/2026).
      let remplacementsFermes = [];
      try {
        const rf = await fetch(`${SUPABASE_URL}/rest/v1/mission_remplacements?mission_id=eq.${mission_id}&statut=eq.en_attente`, {
          method: "PATCH", headers: { ...headers, "Prefer": "return=representation" },
          body: JSON.stringify({ statut: "annule" }),
        });
        const fermes = await rf.json().catch(() => []);
        if (!rf.ok && rf.status !== 404) console.error(`[presta_cancel] remplacements en attente non fermés (${rf.status}) — prestation ${mission_id}`);
        else if (Array.isArray(fermes)) remplacementsFermes = fermes.map(d => d.id).filter(Boolean);
      } catch (e) {
        console.error("[presta_cancel] clôture des remplacements en attente :", e.message);
      }
      const rouvrirRemplacements = async () => {
        if (!remplacementsFermes.length) return;
        try {
          const ro = await fetch(`${SUPABASE_URL}/rest/v1/mission_remplacements?id=in.(${remplacementsFermes.join(",")})&statut=eq.annule`, {
            method: "PATCH", headers: { ...headers, "Prefer": "return=minimal" },
            body: JSON.stringify({ statut: "en_attente" }),
          });
          if (!ro.ok) console.error(`[presta_cancel] remplacements NON rouverts (${ro.status}) après échec — prestation ${mission_id} : ${remplacementsFermes.join(", ")}`);
        } catch (e) {
          console.error(`[presta_cancel] remplacements NON rouverts après échec — prestation ${mission_id} :`, e.message);
        }
      };

      // Les heures ajoutées, réglées par des paiements À PART, sont rendues en
      // entier : le prestataire se désiste, le client ne doit rien. Seule la
      // réservation était remboursée — le client gardait à sa charge des heures
      // qui n'auraient jamais lieu, alors qu'on lui annonçait un remboursement
      // intégral (relecture du 11/11/2026).
      //
      // Ils sont LUS ici, avant tout mouvement (illisibles : rien n'est
      // annulé), mais REMBOURSÉS après la réservation : rendus d'abord, un
      // échec de la réservation laissait la prestation au prestataire avec des
      // heures déjà rendues au client, que la clôture lui aurait payées
      // (relecture du 12/11/2026).
      const paiementsAjoutsPresta = {};
      let ajoutsAppliquesEuros = 0;
      const cleAjouts = (process.env.STRIPE_SECRET_KEY || "").replace(/\s/g, "");
      const piDuDetail = new Set(detailAjouts(mission).map(l => l.paiement).filter(Boolean));
      for (const pi of piDuDetail) paiementsAjoutsPresta[pi] = 0;
      if (piDuDetail.size || Number(mission.extra_hours_appliquees) > 0 || mission.extra_hours_payment_intent) {
        if (!cleAjouts) {
          await rouvrirRemplacements();
          return res.status(500).json({ error: "Stripe non configuré — la prestation n'a pas été annulée. Contactez le support." });
        }
        try {
          const lus = await paiementsHeuresSupp(mission_id, cleAjouts, { dernier: mission.extra_hours_payment_intent,
            compteur: Number(mission.extra_hours_appliquees || 0) + Number(mission.heures_ajoutees_total || 0),
            connus: [...piDuDetail] });
          for (const p of lus) {
            paiementsAjoutsPresta[p.id] = p.recu / 100;
            // Ajoutés à `montant_total` : ceux du détail, et les autres une fois appliqués.
            if (piDuDetail.has(p.id) || p.applique) ajoutsAppliquesEuros += p.recu / 100;
          }
        } catch (e) {
          console.error(`[presta_cancel] heures ajoutées de ${mission_id} illisibles :`, e.message);
          await rouvrirRemplacements();
          return res.status(502).json({ error: "Le remboursement des heures ajoutées n'a pas pu être préparé — la prestation n'a pas été annulée. Réessayez." });
        }
      }

      // Remboursement si la mission était payée — abort si le refund échoue
      if (mission.stripe_payment_intent) {
        const isWalletPaidPresta = mission.stripe_payment_intent.startsWith("wallet_");
        if (isWalletPaidPresta) {
          // Remboursement intégral sur le wallet du client — hors heures
          // ajoutées, rendues sur leur propre paiement par carte : comptées
          // dans `montant_total`, elles étaient rendues deux fois (12/11/2026).
          const refundAmountEuros = Math.max(0, Math.round(((Number(mission.montant_total) || 0) - ajoutsAppliquesEuros) * 100) / 100);
          if (refundAmountEuros > 0 && mission.client_id) {
            try {
              const profR = await fetch(`${SUPABASE_URL}/rest/v1/profiles?id=eq.${mission.client_id}&select=prepaid_balance`, { headers });
              const profData = await profR.json().catch(() => null);
              // Solde illisible : lu comme 0, le recrédit effacerait le reste du portefeuille.
              if (!profR.ok || !Array.isArray(profData) || !profData[0]) throw new Error(`solde illisible (${profR.status})`);
              const currentBal = Number(profData[0].prepaid_balance || 0);
              const newBal = Math.round((currentBal + refundAmountEuros) * 100) / 100;
              await ecrireVerifie(`${SUPABASE_URL}/rest/v1/profiles?id=eq.${mission.client_id}`,
                { prepaid_balance: newBal }, headers, "presta_cancel/recrédit portefeuille");
            } catch (e) {
              console.error("[presta_cancel] wallet refund failed:", e.message);
            }
          }
        } else {
          if (!(process.env.STRIPE_SECRET_KEY || "").replace(/\s/g, "")) {
            await rouvrirRemplacements();
            return res.status(500).json({ error: "Stripe non configuré — la prestation n'a pas été annulée. Contactez le support." });
          }
          try {
            const refundRes = await fetch("https://api.stripe.com/v1/refunds", {
              method: "POST",
              headers: {
                "Authorization": `Bearer ${(process.env.STRIPE_SECRET_KEY || "").replace(/\s/g, "")}`,
                "Content-Type": "application/x-www-form-urlencoded",
                "Idempotency-Key": `refund-presta-cancel-${mission_id}`,
              },
              body: new URLSearchParams({
                payment_intent: mission.stripe_payment_intent,
                "metadata[alane_operation]": "annulation-prestataire",
                reason: "requested_by_customer",
              }).toString(),
            });
            const refundData = await refundRes.json();
            if (refundData.id) {
              console.log(`[presta_cancel] Remboursement Stripe OK: ${refundData.id} pour prestation ${mission_id}`);
            } else {
              console.error(`[presta_cancel] Remboursement Stripe échoué:`, JSON.stringify(refundData));
              await rouvrirRemplacements();
              return res.status(500).json({ error: "Le remboursement Stripe a échoué — la prestation n'a pas été annulée. Contactez le support." });
            }
          } catch (stripeErr) {
            console.error(`[presta_cancel] Erreur appel Stripe refund:`, stripeErr.message);
            await rouvrirRemplacements();
            return res.status(500).json({ error: "Le remboursement Stripe a échoué — la prestation n'a pas été annulée. Contactez le support." });
          }
        }
      }

      // La réservation est rendue : les heures ajoutées maintenant. Un échec
      // n'arrête plus rien — la réservation est déjà remboursée, la prestation
      // doit être annulée —, il est signalé pour être repris à la main ; un
      // nouvel essai ne rembourse pas deux fois.
      if (Object.keys(paiementsAjoutsPresta).length) {
        const rAj = await rembourserAjoutsNonFaits(paiementsAjoutsPresta, cleAjouts, "desistement", "presta_cancel");
        if (!rAj.ok) {
          // Le journal seul ne suffisait pas : la prestation est annulée, plus
          // rien ne repasse, et le client lit « intégralement remboursé ». Un
          // ticket interne, que l'équipe voit au back-office (13/11/2026).
          console.error(`[presta_cancel] ⚠️ heures ajoutées de ${mission_id} NON remboursées (réservation remboursée, prestation annulée) — À FAIRE À LA MAIN dans Stripe : ${Object.keys(paiementsAjoutsPresta).join(", ")}`);
          await ticketHeuresAjoutees({ missionId: mission_id, evenement: "désistement", contexte: "presta_cancel",
            parPaiement: paiementsAjoutsPresta, centimesRendus: Number(rAj.centimes) || 0, userId: mission.client_id || caller.id,
            explication: "Désistement du prestataire : la réservation a été remboursée, mais les heures ajoutées n'ont pas toutes pu l'être." },
          SUPABASE_URL, headers);
        }
      }

      // Le remboursement est déjà parti quand on arrive ici. Sans vérification,
      // une écriture refusée laissait la prestation `assigned` au prestataire
      // qui vient d'annuler : elle se serait clôturée normalement, et il aurait
      // été payé pour une prestation qu'il n'a pas faite.
      // Conditionnée à « toujours la sienne, toujours acceptée » : une prestation
      // reprise entre-temps (remplacement exécuté, intervention du back-office)
      // n'est pas écrasée.
      const rRempl = await fetch(`${SUPABASE_URL}/rest/v1/missions?id=eq.${mission_id}&prestataire_id=eq.${caller.id}&status=eq.assigned`, {
        method: "PATCH",
        headers: { ...headers, "Prefer": "return=representation" },
        // Payée : le client vient d'être intégralement remboursé (CGPS art. 8.2),
        // la prestation est ANNULÉE — décision d'Alexandre du 30/09/2026. Elle
        // passait « Recherche d'un remplaçant » en gardant son paiement : l'écran
        // annonçait un paiement bloqué qui ne l'était plus, aucun prestataire ne
        // pouvait la reprendre (la place de marché ne lit que « open »), et un
        // remplaçant affecté depuis le back-office aurait été payé par ALANE sur
        // un paiement déjà rendu. Non payée : elle retourne sur la place de marché.
        body: JSON.stringify(mission.stripe_payment_intent
          ? { status: "cancelled", prestataire_id: null }
          : { status: "open", prestataire_id: null }),
      }).catch(e => { console.error("[presta_cancel] mise à jour impossible :", e.message); return null; });
      const lRempl = rRempl ? await rRempl.json().catch(() => []) : null;
      if (!rRempl || !rRempl.ok || !Array.isArray(lRempl) || lRempl.length === 0) {
        console.error(`[presta_cancel] prestation ${mission_id} NON remise en recherche (${rRempl?.status}) `
          + "— elle reste assignée au prestataire qui vient d'annuler.");
        return res.status(500).json({
          error: "Votre annulation n'a pas pu être enregistrée. Écrivez à direction@alane.fr : "
               + "la prestation vous est encore attribuée.",
        });
      }

      // Le client est intégralement remboursé (CGPS art. 8.2) : son cashback lui
      // revient avec la carte, la prestation n'ayant pas démarré (règle
      // d'Alexandre du 29/09/2026, appliquée par restituerCashback). Il ne
      // revenait jamais sur ce chemin.
      if (mission.stripe_payment_intent) {
        await restituerCashback({ id: mission_id, client_id: mission.client_id }, SUPABASE_URL, headers, "presta_cancel");
      }

      // Recherche d'un remplaçant — seulement pour une prestation NON payée, remise
      // sur la place de marché. Payée, elle vient d'être annulée et remboursée :
      // solliciter des remplaçants pour elle serait leur proposer un travail que
      // personne ne paiera.
      // L'écran client annonce « nous recherchons un
      // remplaçant » : jusqu'ici personne n'était prévenu, la prestation devenait
      // seulement visible sur la place de marché. Trois canaux, dosés selon
      // l'urgence : notification et push pour tous les prestataires du secteur,
      // SMS réservé aux désistements de dernière minute.
      if (!mission.stripe_payment_intent) try {
        const libelle = mission.titre || mission.metier || "Prestation";
        const quand = [mission.date, mission.heure_debut ? String(mission.heure_debut).replace(":", "h") : null].filter(Boolean).join(" à ");
        const corps = `Une prestation « ${libelle} »${mission.ville ? " à " + mission.ville : ""}${quand ? " le " + quand : ""} cherche un prestataire : celui qui était prévu s'est désisté.`;

        // Urgence : la prestation a-t-elle lieu dans moins de 24 h ?
        let urgent = false;
        if (mission.date) {
          // Conversion heure française → UTC : sans elle, un désistement 23 h
          // avant le début réel était compté comme 25 h et ne déclenchait pas
          // le SMS, alors que c'est précisément le cas urgent.
          const debutMs = debutPrestationMs(mission.date, mission.heure_debut) ?? 0;
          urgent = debutMs - Date.now() < 24 * 3600000;
        }

        const candRes = await fetch(
          `${SUPABASE_URL}/rest/v1/profiles?role=eq.prestataire&status=eq.approved&id=neq.${caller.id}&select=id`,
          { headers }
        );
        const candidats = candRes.ok ? await candRes.json().catch(() => []) : [];

        // Métadonnées en lot pour filtrer par secteur — même approche que broadcast
        const metaMap = {};
        let pageMeta = 1;
        while (pageMeta <= 10) {
          const bRes = await fetch(`${SUPABASE_URL}/auth/v1/admin/users?per_page=1000&page=${pageMeta}`, { headers });
          const bData = await bRes.json().catch(() => ({}));
          const lot = bData.users || [];
          for (const u of lot) metaMap[u.id] = u;
          if (lot.length < 1000) break;
          pageMeta++;
        }

        const cibles = (Array.isArray(candidats) ? candidats : []).filter(c => {
          const meta = metaMap[c.id]?.user_metadata || {};
          const siens = secteursDuProfil(meta);
          // Sans secteur renseigné côté prestataire, on ne l'exclut pas : mieux vaut
          // une notification de trop qu'une prestation qui ne trouve personne.
          return !mission.sector || siens.length === 0 || siens.includes(mission.sector);
        });

        if (cibles.length) {
          await fetch(`${SUPABASE_URL}/rest/v1/notifications`, {
            method: "POST",
            headers: { ...headers, "Prefer": "return=minimal" },
            body: JSON.stringify(cibles.map(c => ({
              user_id: c.id, type: "mission",
              title: urgent ? "Prestation urgente à reprendre 🔄" : "Prestation à reprendre 🔄",
              body: `${corps} Consultez les prestations disponibles.`,
              read: false,
            }))),
          }).catch(e => console.error("[presta_cancel] notifications remplaçants :", e.message));

          // Push : gratuit, et atteint le téléphone application fermée.
          await Promise.all(cibles.map(c => sendPushToUser(c.id, {
            title: urgent ? "🔄 Prestation urgente à reprendre" : "🔄 Prestation à reprendre",
            body: corps,
            url: "/",
          }, SUPABASE_URL, headers).catch(e => console.error("[missions/presta_cancel] échec ignoré :", e?.message))));

          // Prestataires réellement en mesure de prendre la prestation : même
          // métier, et disponibles ce jour-là. Ce filtre commande les deux canaux
          // sortants (email et SMS). Notification et push restent larges, au
          // niveau du secteur : ils ne coûtent rien et n'encombrent pas de boîte.
          const JOURS_FR = ["Dimanche","Lundi","Mardi","Mercredi","Jeudi","Vendredi","Samedi"];
          // Métier réglementé : titre vérifié exigé (la reprise le refuserait de toute façon).
          const justifsCibles = await justificatifsDe(cibles.map(c => c.id), SUPABASE_URL, headers);
          const jourPrestation = mission.date
            ? JOURS_FR[new Date(`${mission.date}T12:00:00`).getDay()]
            : null;

          const eligibles = cibles.filter(c => {
            const meta = metaMap[c.id]?.user_metadata || {};
            // Métier : le principal ou l'un de ceux déclarés dans metiers_list
            const metiersPresta = [
              meta.metier,
              ...(Array.isArray(meta.metiers_list) ? meta.metiers_list.map(x => x?.metier) : []),
            ].filter(Boolean);
            if (mission.metier && !metiersPresta.includes(mission.metier)) return false;
            if (!habiliteDans(justifsCibles, c.id, mission.metier)) return false;
            // Disponibilité déclarée pour ce jour de la semaine, exigée
            // explicitement : sans elle, on ne sollicite personne à l'extérieur.
            if (jourPrestation) {
              const jours = Array.isArray(meta.dispon_jours) ? meta.dispon_jours : [];
              if (!jours.includes(jourPrestation)) return false;
            }
            return true;
          });

          // EMAIL — toujours, pour les prestataires éligibles. C'est le canal de
          // référence hors urgence : il ne coûte rien et laisse une trace
          // consultable. Restreint aux éligibles, car un email hors sujet dégrade
          // la réputation du domaine d'envoi et fait basculer les suivants en spam.
          const RESEND_KEY_R = (process.env.RESEND_API_KEY || "").replace(/\s/g, "");
          const RESEND_FROM_R = process.env.RESEND_FROM || "ALANE <onboarding@resend.dev>";
          const APP_URL_R = appUrl();
          if (RESEND_KEY_R) {
            const avecEmail = eligibles.filter(c => metaMap[c.id]?.email);
            const htmlMail = `<div style="font-family:sans-serif;max-width:520px;margin:auto;background:#0A1628;color:#fff;padding:28px;border-radius:16px">
              <h2 style="color:#7C6FE0;margin:0 0 14px;font-size:19px">${urgent ? "Prestation urgente à reprendre" : "Prestation à reprendre"}</h2>
              <p style="color:rgba(255,255,255,0.85);line-height:1.7;margin:0 0 18px">Le prestataire prévu s'est désisté. Cette prestation correspond à votre métier et à vos disponibilités :</p>
              <table style="width:100%;color:rgba(255,255,255,0.85);font-size:14px;border-collapse:collapse">
                <tr><td style="padding:5px 0;color:rgba(255,255,255,0.5)">Prestation</td><td style="font-weight:700">${esc(libelle)}</td></tr>
                ${mission.ville ? `<tr><td style="padding:5px 0;color:rgba(255,255,255,0.5)">Lieu</td><td style="font-weight:700">${esc(mission.ville)}</td></tr>` : ""}
                ${quand ? `<tr><td style="padding:5px 0;color:rgba(255,255,255,0.5)">Date</td><td style="font-weight:700">${esc(quand)}</td></tr>` : ""}
                ${mission.hours ? `<tr><td style="padding:5px 0;color:rgba(255,255,255,0.5)">Durée</td><td style="font-weight:700">${esc(String(mission.hours))} h</td></tr>` : ""}
              </table>
              <div style="text-align:center;margin:26px 0 8px">
                <a href="${APP_URL_R}" style="display:inline-block;background:#7C6FE0;color:#fff;font-weight:700;padding:13px 30px;border-radius:10px;text-decoration:none">Voir la prestation →</a>
              </div>
              <p style="color:rgba(255,255,255,0.4);font-size:12px;text-align:center;margin:16px 0 0">Premier positionné, premier servi.</p>
            </div>`;
            const texteMail = `${urgent ? "Prestation urgente a reprendre" : "Prestation a reprendre"}\n\n`
              + `Le prestataire prevu s'est desiste. Cette prestation correspond a votre metier et a vos disponibilites.\n\n`
              + `Prestation : ${libelle}\n${mission.ville ? "Lieu : " + mission.ville + "\n" : ""}${quand ? "Date : " + quand + "\n" : ""}${mission.hours ? "Duree : " + mission.hours + " h\n" : ""}`
              + `\nVoir la prestation : ${APP_URL_R}\n\nPremier positionne, premier servi.\nL'equipe ALANE`;
            await Promise.all(avecEmail.map(c => fetch("https://api.resend.com/emails", {
              method: "POST",
              headers: { "Authorization": `Bearer ${RESEND_KEY_R}`, "Content-Type": "application/json" },
              body: resendBody({
                from: RESEND_FROM_R,
                to: [metaMap[c.id].email],
                subject: urgent
                  ? `Prestation urgente à reprendre — ${libelle}${mission.ville ? " · " + mission.ville : ""}`
                  : `Prestation à reprendre — ${libelle}${mission.ville ? " · " + mission.ville : ""}`,
                html: htmlMail,
                text: texteMail,
              }),
            }).catch(e => console.error("[presta_cancel] email remplaçant :", e.message))));
            console.log(`[presta_cancel] email remplaçant : ${avecEmail.length} envoyé(s)`);
          }

          // SMS — uniquement à moins de 24 h de la prestation, et aux mêmes
          // éligibles. Le SMS est facturé et intrusif : hors urgence, l'email et
          // le push suffisent.
          if (urgent) {
            const BREVO = (process.env.BREVO_API_KEY || "").replace(/\s/g, "");
            if (BREVO) {
              const avecTel = eligibles.filter(c => metaMap[c.id]?.user_metadata?.telephone);
              if (avecTel.length) {
                const texte = smsClean(`ALANE - Prestation a reprendre : ${libelle}${mission.ville ? " a " + mission.ville : ""}${quand ? " le " + quand : ""}. Le prestataire prevu s'est desiste. Connectez-vous pour la reprendre. alane.fr`);
                await Promise.all(avecTel.map(c => fetch("https://api.brevo.com/v3/transactionalSMS/sms", {
                  method: "POST",
                  headers: { "api-key": BREVO, "Content-Type": "application/json" },
                  body: JSON.stringify({
                    sender: "ALANE",
                    recipient: String(metaMap[c.id].user_metadata.telephone).replace(/[^0-9+]/g, ""),
                    content: texte,
                  }),
                }).catch(e => console.error("[missions/presta_cancel] échec ignoré :", e?.message))));
              }
              console.log(`[presta_cancel] SMS remplaçant : ${avecTel.length} envoyé(s) sur ${eligibles.length} éligible(s), ${cibles.length} notifié(s)`);
            }
          }
        }
      } catch (e) {
        console.error("[presta_cancel] recherche de remplaçant échouée :", e.message);
      }

      // Rejeter la candidature acceptée du prestataire qui annule
      await fetch(`${SUPABASE_URL}/rest/v1/candidatures?mission_id=eq.${mission_id}&prestataire_id=eq.${caller.id}&status=eq.accepted`, {
        method: "PATCH",
        headers: { ...headers, "Prefer": "return=minimal" },
        body: JSON.stringify({ status: "rejected" }),
      }).catch(e => console.error("[missions/presta_cancel] échec ignoré :", e?.message));

      if (mission.client_id) {
        // `notifier()` écrit la notification ET la push (CLAUDE.md) : le second
        // envoi, à part, faisait sonner le téléphone deux fois.
        await notifier({
            user_id: mission.client_id,
            type: "mission",
            title: "❌ Prestation annulée par le prestataire",
            body: mission.stripe_payment_intent
              ? `Le prestataire ne peut plus assurer la prestation "${mission.titre || mission.metier}". Elle est annulée et vous êtes intégralement remboursé, frais de service compris (5 à 10 jours ouvrés selon votre banque). Vous pouvez réserver un autre prestataire.`
              : `Le prestataire ne peut plus assurer la prestation "${mission.titre || mission.metier}". Elle est de nouveau proposée aux autres prestataires.`,
          }, SUPABASE_URL, headers).catch(e => console.error("[missions/presta_cancel] échec ignoré :", e?.message));
      }

      return res.status(200).json({ success: true });
    }

    // ── Démarrage effectif de la prestation ────────────────────────────
    if (action === "start_mission") {
      const caller = await verifyUser(req, SUPABASE_URL, SERVICE_ROLE_KEY);
      if (!caller) return res.status(401).json({ error: "Non authentifié" });
      const { mission_id, auto_start } = payload;
      if (!mission_id || !isUuid(mission_id)) return res.status(400).json({ error: "mission_id requis" });

      const mr = await fetch(`${SUPABASE_URL}/rest/v1/missions?id=eq.${mission_id}&prestataire_id=eq.${caller.id}&status=eq.assigned&select=id,client_id,metier,titre,arrived_at,started_at,date,date_debut,date_fin,heure_debut,delay_status,arrival_delay_minutes,hours,actual_hours,heures_perdues,tarif_horaire,montant_total,stripe_payment_intent,extra_hours_tarif,extra_hours_appliquees,montant_heures_ajoutees,heures_ajoutees_dernier_jour`, { headers });
      const mData = await mr.json();
      const m = Array.isArray(mData) && mData[0];
      if (!m) return res.status(404).json({ error: "Prestation introuvable ou non assignée" });
      if (m.started_at) return res.status(200).json({ started_at: m.started_at }); // already started

      // Même règle que l'arrivée, et que l'écran : le démarrage s'ouvre à
      // l'heure prévue et se ferme deux heures plus tard. Il tolérait cinq
      // minutes d'avance là où le bouton apparaissait une heure avant — le
      // prestataire voyait donc un bouton refusé pendant cinquante-cinq minutes.
      const fenetreDemarrage = fenetrePointage(debutPrestationMs(m.date, m.heure_debut));
      if (!fenetreDemarrage.demarrage) {
        const ouverture = fenetreDemarrage.ouvreDemarrage
          ? new Date(fenetreDemarrage.ouvreDemarrage).toLocaleString("fr-FR", { dateStyle: "long", timeStyle: "short", timeZone: "Europe/Paris" })
          : null;
        return res.status(400).json({
          error: Date.now() < (fenetreDemarrage.ouvreDemarrage || 0)
            ? `Le démarrage s'ouvre à l'heure prévue${ouverture ? `, soit le ${ouverture}` : ""}.`
            : "Fenêtre de démarrage expirée.",
        });
      }
      // Require prestataire to have checked in first
      if (!m.arrived_at) {
        return res.status(400).json({ error: "Vous devez d'abord confirmer votre arrivée sur place" });
      }

      const startedAt = new Date().toISOString();

      // Retard au démarrage. Le décalage n'était mesuré qu'au pointage d'arrivée :
      // un prestataire arrivé à l'heure puis démarrant 36 minutes plus tard décalait
      // la fin d'autant, en silence et sans que le client ait son mot à dire. C'est
      // pourtant le démarrage qui détermine la fin, donc le service réellement rendu.
      const patchStart = { started_at: startedAt };
      let aggrave = null;
      if (m.date && m.heure_debut && m.delay_status !== "approved") {
        try {
          // Conversion déportée dans _temps.js : la formule ne se recopie plus.
          const prevuMs = debutPrestationMs(m.date, m.heure_debut);
          if (prevuMs === null) throw new Error("horaire illisible");
          const retardDemarrage = Math.round((new Date(startedAt).getTime() - prevuMs) / 60000);
          // On retient le décalage le plus défavorable au client : celui de l'arrivée
          // ou celui du démarrage, sans jamais l'effacer.
          const retardRetenu = Math.max(retardDemarrage, Number(m.arrival_delay_minutes) || 0);
          if (m.delay_status === "rejected") {
            // Le client a déjà refusé de décaler la fin : on ne lui repose pas
            // la question, on déduit et on rend l'écart (_decalage.js).
            aggrave = retardAggraveApresRefus(m, retardDemarrage);
          } else if (retardDemarrage > 15 && retardRetenu > (Number(m.arrival_delay_minutes) || 0)) {
            patchStart.arrival_delay_minutes = retardRetenu;
            patchStart.delay_status = "pending";
            console.log(`[start_mission] retard de ${retardDemarrage} min sur ${mission_id} — accord du client requis`);
          }
        } catch (e) {
          console.error("[start_mission] calcul du retard impossible :", e.message);
        }
      }

      if (aggrave) {
        // Écriture CONDITIONNELLE : un double appel ne déduit, ni ne rend, deux fois.
        const ecrit = await ecrireVerifie(`${SUPABASE_URL}/rest/v1/missions?id=eq.${mission_id}&started_at=is.null`
          + `&delay_status=eq.rejected&arrival_delay_minutes=eq.${Number(m.arrival_delay_minutes) || 0}`,
          { ...patchStart, ...aggrave.maj }, headers, "start_mission/retard aggravé");
        if (!ecrit) return res.status(500).json({ error: "Le démarrage n'a pas pu être enregistré. Réessayez." });
        const rendu = await rembourserHeuresRetirees({ mission: m, euros: aggrave.aRendre, supabaseUrl: SUPABASE_URL,
          headers, contexte: "start_mission/retard aggravé", suffixeCle: `demarrage-${aggrave.maj.arrival_delay_minutes}` });
        if (m.client_id) {
          const labelA = m.titre || m.metier || "votre prestation";
          await notifier({ user_id: m.client_id, type: "mission", ref_id: m.id, title: "⏰ Démarrage en retard",
            body: `Le prestataire a démarré « ${labelA} » ${aggrave.ecartMin} min plus tard encore que son arrivée. `
              + "Comme vous l'avez choisi, la prestation prend fin à l'heure prévue"
              + (rendu.centimes > 0 ? ` : ${euros(rendu.centimes / 100)} vous ${rendu.ok ? "sont rendus" : "seront rendus"}.` : "."),
          }, SUPABASE_URL, headers).catch(e => console.error("[missions/start_mission] retard aggravé non notifié :", e?.message));
        }
      } else {
        await fetch(`${SUPABASE_URL}/rest/v1/missions?id=eq.${mission_id}`, {
          method: "PATCH",
          headers: { ...headers, "Prefer": "return=minimal" },
          body: JSON.stringify(patchStart),
        });
      }

      // Le client est prévenu séparément : sans accord de sa part, la prestation
      // s'arrête à l'heure de fin initialement prévue.
      if (patchStart.delay_status === "pending" && m.client_id) {
        const labelR = m.titre || m.metier || "votre prestation";
        const corpsR = `Le prestataire a démarré « ${labelR} » avec ${patchStart.arrival_delay_minutes} min de retard. `
          + `Sans votre accord, la prestation prendra fin à l'heure initialement prévue.`;
        await notifier({ user_id: m.client_id, type: "mission", title: "⏰ Démarrage en retard", body: corpsR}, SUPABASE_URL, headers).catch(e => console.error("[missions/start_mission] échec ignoré :", e?.message));
        sendPushToUser(m.client_id, { title: "⏰ Démarrage en retard", body: corpsR, url: "/" }, SUPABASE_URL, headers).catch(e => console.error("[missions/start_mission] échec ignoré :", e?.message));
      }

      // Notify client
      if (m.client_id) {
        const label = m.titre || m.metier || "la prestation";
        const notifTitle = auto_start ? "⏱ Démarrage automatique" : "🚀 Prestation démarrée !";
        const notifBody = auto_start
          ? `La prestation « ${label} » a démarré automatiquement (10 min après l'arrivée du prestataire). Le timer est lancé.`
          : `La prestation « ${label} » a démarré. Le timer est lancé.`;
        await notifier({ user_id: m.client_id, type: "mission", title: notifTitle, body: notifBody}, SUPABASE_URL, headers).catch(e => console.error("[missions/start_mission] échec ignoré :", e?.message));
        sendPushToUser(m.client_id, { title: notifTitle, body: notifBody, url: "/" }, SUPABASE_URL, headers).catch(e => console.error("[missions/start_mission] échec ignoré :", e?.message));
      }

      return res.status(200).json({ started_at: startedAt });
    }

    // ── `raise_dispute` a été supprimée le 21/08/2026 ──────────────────
    //
    // Deux actions faisaient la même chose, et avaient divergé :
    //
    //   `dispute`       délai de 48 h (CGPS art. 17), résultat des écritures
    //                   vérifié, notification au prestataire, renvoie { ok }.
    //   `raise_dispute` délai de 7 jours, écritures non vérifiées, alerte
    //                   administrateur, renvoyait { success }.
    //
    // Deux conséquences visibles. Le délai de contestation dépendait du bouton
    // sur lequel le client avait cliqué, alors que le contrat n'en prévoit
    // qu'un. Et le front testait `j.ok` : `raise_dispute` réussissait — litige
    // enregistré, e-mail parti — puis affichait « Erreur lors de l'envoi du
    // signalement », parce que la réponse ne portait pas ce nom-là.
    //
    // Il ne reste que `dispute`, à laquelle l'alerte administrateur a été
    // ajoutée. Les deux boutons du front pointent dessus.

    // Notifie les deux parties quand le timer de mission atteint zéro, puis toutes les 2h
    if (action === "notify_end") {
      const caller = await verifyUser(req, SUPABASE_URL, SERVICE_ROLE_KEY);
      if (!caller) return res.status(401).json({ error: "Non authentifié" });
      const { mission_id } = payload;
      if (!mission_id || !isUuid(mission_id)) return res.status(400).json({ error: "mission_id requis" });

      const mr = await fetch(`${SUPABASE_URL}/rest/v1/missions?id=eq.${mission_id}&select=id,client_id,prestataire_id,status,metier,sector,date,date_debut,date_fin,heure_debut,hours,actual_hours,started_at,validation_prestataire,validation_client,last_validation_reminder_at`, { headers });
      const mData = await mr.json();
      const m = Array.isArray(mData) && mData[0];
      if (!m) return res.status(404).json({ error: "Prestation introuvable" });
      if (m.client_id !== caller.id && m.prestataire_id !== caller.id) return res.status(403).json({ error: "Non autorisé" });
      if (m.status !== "assigned") return res.status(400).json({ error: "Prestation non en cours" });
      if (!m.started_at) return res.status(400).json({ error: "Prestation non démarrée" });

      // Même calcul que partout ailleurs (api/_temps.js) : sur une série, la fin
      // est celle du dernier jour. Recopié ici sur le seul pointage, il invitait
      // le client à « valider » dès le soir du premier jour.
      const endMs = finPrestationMs(m);
      if (endMs !== null && endMs > Date.now() + 30000) return res.status(400).json({ error: "Prestation pas encore terminée" });

      // Dedup : pas plus d'une notification toutes les 2h
      if (m.last_validation_reminder_at) {
        const lastMs = new Date(m.last_validation_reminder_at).getTime();
        if (Date.now() - lastMs < 2 * 3600000) return res.status(200).json({ skipped: true });
      }

      const label = m.metier || m.sector || "la prestation";
      const notifs = [];
      if (!m.validation_prestataire && m.prestataire_id) {
        notifs.push(notifier({ user_id: m.prestataire_id, type:"mission", title:"⏱ Prestation terminée — confirmez !", body:`Votre prestation « ${label} » du ${m.date} est terminée. Confirmez pour recevoir votre paiement.`}, SUPABASE_URL, headers));
        sendPushToUser(m.prestataire_id, { title:"⏱ Prestation terminée — confirmez !", body:`« ${label} » du ${m.date} — confirmez pour être payé(e).`, url:"/" }, SUPABASE_URL, headers).catch(e => console.error("[missions/notify_end] échec ignoré :", e?.message));
      }
      if (!m.validation_client && m.client_id) {
        notifs.push(notifier({ user_id: m.client_id, type:"mission", title:"✅ Prestation terminée — validez !", body:`Votre prestation « ${label} » du ${m.date} est terminée. Validez pour créditer votre cashback.`}, SUPABASE_URL, headers));
        sendPushToUser(m.client_id, { title:"✅ Prestation terminée — validez !", body:`« ${label} » du ${m.date} — validez pour votre cashback.`, url:"/" }, SUPABASE_URL, headers).catch(e => console.error("[missions/notify_end] échec ignoré :", e?.message));
      }
      await Promise.all(notifs.map(p => p.catch(e => console.error("[missions/notify_end] échec ignoré :", e?.message))));
      await fetch(`${SUPABASE_URL}/rest/v1/missions?id=eq.${mission_id}`, {
        method:"PATCH", headers:{ ...headers, "Prefer":"return=minimal" },
        body: JSON.stringify({ last_validation_reminder_at: new Date().toISOString() }),
      }).catch(e => console.error("[missions/notify_end] échec ignoré :", e?.message));

      return res.status(200).json({ notified: notifs.length });
    }

    // Vérifie et répare le plan + trial_exhausted en interrogeant Stripe
    if (action === "refresh_plan") {
      const caller = await verifyUser(req, SUPABASE_URL, SERVICE_ROLE_KEY);
      if (!caller) { console.error("[refresh_plan] verifyUser failed — token invalide ou absent"); return res.status(401).json({ error: "Non authentifié" }); }

      const prRes = await fetch(`${SUPABASE_URL}/rest/v1/profiles?id=eq.${caller.id}&select=plan_abonnement,trial_exhausted,stripe_subscription_id,stripe_customer_id`, { headers });
      const prData = await prRes.json();
      const profile = Array.isArray(prData) && prData[0];
      if (!profile) { console.error("[refresh_plan] profil introuvable pour", caller.id, "prData:", JSON.stringify(prData)); return res.status(404).json({ error: "Profil introuvable" }); }

      // Le plan part de `profiles` et ne peut être relevé que par Stripe, plus bas.
      //
      // Cette action retenait le plus élevé entre `profiles` et `user_metadata`, puis
      // l'inscrivait dans `profiles`. Or user_metadata reçoit le plan choisi d'un
      // simple appui à l'inscription, sans paiement : il suffisait de sélectionner
      // Elite au moment de créer son compte pour que cette « réparation » accorde
      // définitivement 999 prestations par mois, le badge Elite et la première place
      // dans les résultats — sans jamais rien régler.
      //
      // Seuls le webhook Stripe, la vérification directe ci-dessous et le forçage
      // depuis le backoffice peuvent accorder un plan payant.
      let plan = profile.plan_abonnement || "free";
      console.log(`[refresh_plan] user=${caller.id} profil=${plan}`);
      let trialExhausted = !!profile.trial_exhausted;

      // Vérification Stripe directe si un abonnement existe
      const STRIPE_KEY = (process.env.STRIPE_SECRET_KEY || "").replace(/\s/g, "");
      if (STRIPE_KEY && profile.stripe_subscription_id) {
        try {
          const subRes = await fetch(`https://api.stripe.com/v1/subscriptions/${profile.stripe_subscription_id}`, {
            headers: { "Authorization": `Bearer ${STRIPE_KEY}` },
          });
          if (subRes.ok) {
            const sub = await subRes.json();
            const isActive = sub.status === "active" || sub.status === "trialing";
            if (isActive) {
              const metaPlan = sub.metadata?.plan || sub.items?.data?.[0]?.price?.metadata?.plan;
              if (metaPlan && metaPlan !== "free") plan = metaPlan;
            }
            // Ne pas dégrader sur annulation Stripe — le webhook gère la rétrogradation.
            // Un plan défini manuellement via BO doit primer sur un abonnement Stripe annulé.
          }
        } catch (stripeErr) {
          console.error("[refresh_plan] Stripe check failed:", stripeErr.message);
        }
      }

      // Invariant : plan payant → jamais trial_exhausted
      const patchBody = { plan_abonnement: plan };
      if (plan !== "free") {
        patchBody.trial_exhausted = false;
        trialExhausted = false;
      }

      // Mise à jour DB (profiles + user_metadata)
      await fetch(`${SUPABASE_URL}/rest/v1/profiles?id=eq.${caller.id}`, {
        method: "PATCH",
        headers: { ...headers, "Prefer": "return=minimal" },
        body: JSON.stringify(patchBody),
      }).catch(e => console.error("[refresh_plan] profile patch failed:", e.message));

      if (plan !== "free") {
        // Sync user_metadata — GET d'abord pour ne pas écraser les autres champs
        const uRes = await fetch(`${SUPABASE_URL}/auth/v1/admin/users/${caller.id}`, { headers }).catch(() => null);
        if (uRes?.ok) {
          const uData = await uRes.json();
          await fetch(`${SUPABASE_URL}/auth/v1/admin/users/${caller.id}`, {
            method: "PUT",
            headers,
            body: JSON.stringify({ user_metadata: { ...(uData.user_metadata || {}), plan_abonnement: plan } }),
          }).catch(e => console.error("[refresh_plan] user_metadata patch failed:", e.message));
        }
      }

      // La limite effective est renvoyée au front, qui la devinait à partir d'une
      // constante : le plan gratuit y annonce 8 prestations alors que `plan_limits`
      // en accorde 2 hors offre de lancement. Un prestataire aurait donc lu « 2/10 »
      // en étant déjà bloqué. Le calcul du quota vit ici, l'affichage le suit.
      const limiteMensuelle = await limitePlanMensuelle(plan, caller.id, SUPABASE_URL, headers);
      // Les jours déjà comptés, par la règle de `quotaMensuelAtteint` : faits ce
      // mois-ci, plus ceux des prestations acceptées. L'écran comptait des
      // prestations (« 1/2 » pour une série de dix jours) — 23/12/2026.
      let joursUtilises = null;
      try {
        joursUtilises = await joursDuQuotaUtilises(caller.id, SUPABASE_URL, headers);
      } catch (e) {
        console.error("[refresh_plan] jours utilisés illisibles :", e.message);
      }
      return res.status(200).json({ plan, trial_exhausted: trialExhausted, limite_mensuelle: limiteMensuelle, jours_utilises: joursUtilises });
    }

    // ── Annuler l'abonnement Stripe (fin de période) ─────────────────────────
    if (action === "cancel_subscription") {
      const caller = await verifyUser(req, SUPABASE_URL, SERVICE_ROLE_KEY);
      if (!caller) return res.status(401).json({ error: "Non authentifié" });

      const prRes = await fetch(`${SUPABASE_URL}/rest/v1/profiles?id=eq.${caller.id}&select=stripe_subscription_id,stripe_customer_id,plan_abonnement`, { headers });
      const prData = await prRes.json();
      const profile = Array.isArray(prData) && prData[0];
      if (!profile) return res.status(404).json({ error: "Profil introuvable" });
      if (!profile.stripe_subscription_id) return res.status(400).json({ error: "Aucun abonnement actif trouvé" });

      const STRIPE_KEY = (process.env.STRIPE_SECRET_KEY || "").replace(/\s/g, "");
      if (!STRIPE_KEY) return res.status(500).json({ error: "Configuration Stripe manquante" });

      const cancelRes = await fetch(`https://api.stripe.com/v1/subscriptions/${profile.stripe_subscription_id}`, {
        method: "POST",
        headers: { "Authorization": `Bearer ${STRIPE_KEY}`, "Content-Type": "application/x-www-form-urlencoded" },
        body: "cancel_at_period_end=true",
      });
      if (!cancelRes.ok) {
        const err = await cancelRes.json().catch(() => ({}));
        return res.status(500).json({ error: err?.error?.message || "Erreur Stripe lors de l'annulation" });
      }
      const sub = await cancelRes.json();
      const endDate = sub.current_period_end ? new Date(sub.current_period_end * 1000).toISOString() : null;
      return res.status(200).json({ success: true, cancel_at_period_end: true, current_period_end: endDate });
    }

    // ── Générer un token éphémère signé pour la facture (30 min) ─────────────
    // Évite d'exposer le JWT Supabase en query string (logs Vercel, historique browser, Referer)
    // ── Mandat de facturation (CGPS art. 6.3, art. 289 I-2 du CGI) ──
    //
    // ALANE ne peut établir une facture au nom du prestataire que s'il l'a
    // expressément mandatée, par écrit et au préalable. Sans mandat, le document
    // reste une attestation de prestation, sans numéro séquentiel.
    // Mandat d'encaissement — accepté séparément des CGPS, où il n'était qu'un
    // article parmi vingt-cinq. C'est la pièce sur laquelle repose la
    // qualification de l'activité d'ALANE : elle doit être signée, pas subie.
    if (action === "accepter_mandat_encaissement") {
      const caller = await verifyUser(req, SUPABASE_URL, SERVICE_ROLE_KEY);
      if (!caller) return res.status(401).json({ error: "Non authentifié" });

      const maj = await fetch(`${SUPABASE_URL}/rest/v1/profiles?id=eq.${caller.id}&role=eq.prestataire`, {
        method: "PATCH", headers: { ...headers, "Prefer": "return=representation" },
        body: JSON.stringify({
          mandat_encaissement_at: new Date().toISOString(),
          mandat_encaissement_version: VERSION_MANDAT_ENCAISSEMENT,
        }),
      });
      const rows = await maj.json().catch(() => []);
      if (!maj.ok || !Array.isArray(rows) || rows.length === 0) {
        console.error(`[mandat_encaissement] acceptation non enregistrée pour ${caller.id} (${maj.status}) `
          + "— vérifier que la migration 2026-08-16_mandat_encaissement.sql est appliquée.");
        return res.status(503).json({ error: "Acceptation non enregistrée — réessayez dans quelques minutes." });
      }
      console.log(`[mandat_encaissement] accepté par ${caller.id} (version ${VERSION_MANDAT_ENCAISSEMENT})`);
      return res.status(200).json({ success: true, version: VERSION_MANDAT_ENCAISSEMENT });
    }

    if (action === "accepter_mandat_facturation") {
      const caller = await verifyUser(req, SUPABASE_URL, SERVICE_ROLE_KEY);
      if (!caller) return res.status(401).json({ error: "Non authentifié" });

      const maj = await fetch(`${SUPABASE_URL}/rest/v1/profiles?id=eq.${caller.id}&role=eq.prestataire`, {
        method: "PATCH", headers: { ...headers, "Prefer": "return=representation" },
        body: JSON.stringify({
          // Horodatage serveur : une date fournie par le navigateur ne prouverait rien.
          mandat_facturation_at: new Date().toISOString(),
          mandat_facturation_version: VERSION_MANDAT_FACTURATION,
        }),
      });
      const rows = await maj.json().catch(() => []);
      if (!maj.ok || !Array.isArray(rows) || rows.length === 0) {
        console.error(`[mandat_facturation] acceptation non enregistrée pour ${caller.id} `
          + `(${maj.status}) — vérifier que la migration 2026-08-15_mandat_de_facturation.sql est appliquée.`);
        return res.status(503).json({ error: "Acceptation non enregistrée — réessayez dans quelques minutes." });
      }
      console.log(`[mandat_facturation] accepté par ${caller.id} (version ${VERSION_MANDAT_FACTURATION})`);
      return res.status(200).json({ success: true, version: VERSION_MANDAT_FACTURATION });
    }

    // Contestation d'une facture par le prestataire. Le mandat de facturation
    // suppose que le mandant puisse refuser ou contester ce qui est émis en son
    // nom ; sans trace, la faculté n'existe pas.
    if (action === "contester_facture") {
      const caller = await verifyUser(req, SUPABASE_URL, SERVICE_ROLE_KEY);
      if (!caller) return res.status(401).json({ error: "Non authentifié" });
      const { mission_id, motif } = payload;
      if (!mission_id || !isUuid(mission_id)) return res.status(400).json({ error: "mission_id invalide" });
      if (!motif || String(motif).trim().length < 10) {
        return res.status(400).json({ error: "Merci d'indiquer ce qui est contesté (10 caractères minimum)." });
      }

      const patch = await fetch(
        `${SUPABASE_URL}/rest/v1/missions?id=eq.${mission_id}&prestataire_id=eq.${caller.id}`,
        { method: "PATCH", headers: { ...headers, "Prefer": "return=representation" },
          body: JSON.stringify({
            facture_contestee_at: new Date().toISOString(),
            facture_contestee_motif: String(motif).trim().slice(0, 1000),
          }) }
      );
      const rows = await patch.json().catch(() => []);
      if (!patch.ok || !Array.isArray(rows) || rows.length === 0) {
        console.error(`[contester_facture] échec sur ${mission_id} pour ${caller.id} (${patch.status})`);
        return res.status(409).json({ error: "Contestation non enregistrée — cette prestation n'est pas la vôtre, ou la migration n'est pas appliquée." });
      }

      await fetch(`${SUPABASE_URL}/rest/v1/support_tickets`, {
        method: "POST", headers: { ...headers, "Prefer": "return=minimal" },
        body: JSON.stringify({
          subject: "Facture contestée par le prestataire",
          message: `Prestation ${mission_id}\n\n${String(motif).trim()}`,
          user_id: caller.id, status: "open",
        }),
      }).catch(e => console.error("[contester_facture] ticket non créé :", e.message));

      return res.status(200).json({ success: true });
    }

    if (action === "generate_invoice_token") {
      const caller = await verifyUser(req, SUPABASE_URL, SERVICE_ROLE_KEY);
      if (!caller) return res.status(401).json({ error: "Non authentifié" });

      const { mission_id, mois } = payload;

      // Lien vers TOUTES les factures d'un mois (04/10/2026). Il ne donne accès
      // qu'aux factures de l'appelant : api/invoice.js filtre sur lui.
      if (mois !== undefined) {
        if (typeof mois !== "string" || !/^\d{4}-(0[1-9]|1[0-2])$/.test(mois)) {
          return res.status(400).json({ error: "Mois invalide" });
        }
        const secretMois = (process.env.BO_SESSION_SECRET || "").replace(/\s/g, "");
        if (!secretMois) return res.status(500).json({ error: "Configuration serveur manquante (BO_SESSION_SECRET)" });
        const expMois = Math.floor(Date.now() / 1000) + 1800; // 30 min
        const aSigner = `${caller.id}.mois-${mois}.${expMois}`;
        const sigMois = crypto.createHmac("sha256", secretMois).update(aSigner).digest("hex");
        return res.status(200).json({ token: `${aSigner}.${sigMois}`, exp: expMois });
      }

      if (!mission_id || !/^[0-9a-f-]{36}$/i.test(mission_id)) {
        return res.status(400).json({ error: "mission_id invalide" });
      }

      const mRes = await fetch(`${SUPABASE_URL}/rest/v1/missions?id=eq.${mission_id}&select=client_id,prestataire_id,status,invoice_number`, { headers });
      const mData = await mRes.json();
      const mission = Array.isArray(mData) && mData[0];
      if (!mission) return res.status(404).json({ error: "Prestation introuvable" });
      if (mission.client_id !== caller.id && mission.prestataire_id !== caller.id) {
        return res.status(403).json({ error: "Accès interdit" });
      }
      // Même règle que api/invoice.js : pas de facture pour une prestation qui
      // n'a pas été réalisée, sauf si elle a déjà été numérotée.
      if (mission.status !== "completed" && !mission.invoice_number) {
        return res.status(409).json({ error: "Une facture n'est établie que pour une prestation réalisée." });
      }

      const secret = (process.env.BO_SESSION_SECRET || "").replace(/\s/g, "");
      if (!secret) return res.status(500).json({ error: "Configuration serveur manquante (BO_SESSION_SECRET)" });

      const exp = Math.floor(Date.now() / 1000) + 1800; // 30 min
      const data2sign = `${caller.id}.${mission_id}.${exp}`;
      const sig = crypto.createHmac("sha256", secret).update(data2sign).digest("hex");
      return res.status(200).json({ token: `${data2sign}.${sig}`, exp });
    }

    return res.status(400).json({ error: "Action invalide" });
  } catch (e) {
    console.error("missions error:", e);
    return res.status(500).json({ error: "Erreur serveur" });
  }
}

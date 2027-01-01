import { euros } from "./_email.js";

// ═══════════════════════════════════════════════════════════════════════════
// Virement au prestataire : réessayer sans jamais payer deux fois
// ═══════════════════════════════════════════════════════════════════════════
//
// Le virement partait avec une clé d'idempotence FIXE, `payout-{mission}`.
// Stripe conserve 24 h la réponse associée à une clé — erreur comprise — et la
// rejoue à toute nouvelle demande portant la même clé. Un virement refusé
// (solde insuffisant, compte du prestataire à corriger) était donc « réessayé »
// pendant une journée sans que Stripe le tente réellement, et le bouton
// « Relancer » du back-office semblait ne rien faire (relecture du 01/10/2026).
//
// Changer de clé à chaque essai ouvrirait l'autre risque : une réponse perdue
// alors que le virement est parti, et un second virement. D'où l'ordre :
//   1. demander à Stripe si un virement existe déjà pour cette prestation
//      (`metadata[mission_id]`, posé sur tous les virements depuis l'origine) ;
//   2. seulement s'il n'en existe aucun, émettre — avec une clé qui change
//      d'une heure à l'autre. Deux essais rapprochés (double passage) gardent
//      la même clé ; l'essai suivant en prend une neuve.
// ═══════════════════════════════════════════════════════════════════════════

/** Clé d'idempotence d'un essai de virement : stable une heure, neuve ensuite. */
export function cleVersement(missionId, nowMs = Date.now()) {
  return `payout-${missionId}-${Math.floor(nowMs / 3600000)}`;
}

/**
 * Un virement non repris existe-t-il déjà pour cette prestation ?
 *
 * @returns {Promise<{ok:true, id:string|null} | {ok:false, detail:string}>}
 *          `ok:false` : on ne SAIT pas — l'appelant revient à la clé fixe.
 */
export async function virementDejaEmis({ destination, missionId, stripeKey, pagesMax = 10 }) {
  let apres = null;
  for (let page = 0; page < pagesMax; page++) {
    const q = new URLSearchParams({ destination, limit: "100", ...(apres ? { starting_after: apres } : {}) });
    let r, d;
    try {
      r = await fetch(`https://api.stripe.com/v1/transfers?${q}`, { headers: { "Authorization": `Bearer ${stripeKey}` } });
      d = await r.json().catch(() => null);
    } catch (e) {
      return { ok: false, detail: e.message };
    }
    if (!r.ok || !Array.isArray(d?.data)) return { ok: false, detail: `lecture des virements refusée (${r.status})` };
    const trouve = d.data.find(t => t?.metadata?.mission_id === missionId && !t.reversed);
    if (trouve) return { ok: true, id: trouve.id };
    if (!d.has_more || d.data.length === 0) return { ok: true, id: null };
    apres = d.data[d.data.length - 1].id;
  }
  // Trop de virements pour tout parcourir : on ne sait pas, on n'émet pas.
  return { ok: false, detail: `plus de ${pagesMax * 100} virements vers ${destination} — vérification incomplète` };
}

/**
 * Ce que le prestataire apprend de son virement. Il recevait « paiement
 * programmé » à la validation, puis plus rien — que l'argent parte ou que
 * Stripe le refuse (étude du 14/10/2026). Seul le versement programmé à la
 * main par le back-office le prévenait.
 *
 * @param {object} m       la prestation (metier, sector, date)
 * @param {number} montant en euros
 * @param {"emis"|"refuse"} issue
 */
export function avisDeVersement(m, montant, issue) {
  const quoi = `« ${m.metier || m.sector || "votre prestation"} »${m.date ? ` du ${String(m.date).slice(0, 10).split("-").reverse().join("/")}` : ""}`;
  const somme = euros(montant);
  if (issue === "emis") {
    return {
      title: "Virement envoyé 💶",
      body: `Le virement de ${somme} pour ${quoi} est parti vers votre compte bancaire. `
        + "Selon votre banque, il apparaît sous quelques jours ouvrés.",
    };
  }
  return {
    title: "Virement bloqué",
    body: `Le virement de ${somme} pour ${quoi} n'a pas pu partir. Votre argent reste dû : `
      + "notre équipe est prévenue et le relance dès que la cause est réglée. "
      + "Si nous avons besoin de vous, nous vous écrirons. Une question : support@alane.fr.",
  };
}

// ═══════════════════════════════════════════════════════════════════════════
// Paiement remboursé hors d'ALANE : ne pas verser (revue du 24/12/2026)
// ═══════════════════════════════════════════════════════════════════════════
//
// Tous les remboursements faits PAR ALANE annulent le versement du prestataire
// (`payout_status: annule`) ou le recalculent. Un remboursement fait à la main
// depuis le tableau de bord Stripe, lui, ne prévient personne : le traitement
// des versements payait le prestataire sur un paiement déjà rendu au client,
// sur les fonds d'ALANE.
//
// On ne retient que le cas sans ambiguïté : le paiement est remboursé EN
// ENTIER. Un remboursement partiel peut être légitime (décalage d'horaire,
// journée non assurée…) et il est déjà compté dans le montant du versement.
// Illisible, on ne bloque pas : la règle d'avant s'applique.
// ═══════════════════════════════════════════════════════════════════════════

/**
 * Remboursement d'ALANE qui LAISSE une part due au prestataire : litige
 * tranché, journée non assurée, arrêt en cours, heures non faites après un
 * décalage. Lui seul est écarté du contrôle « remboursé en entier ».
 * Tout autre remboursement — fait à la main dans Stripe, ou remboursement
 * complet d'ALANE (back-office, annulation) — retient le versement : après lui,
 * rien ne reste dû (relecture du 28/12/2026 ; le 27/12, tout remboursement
 * étiqueté était écarté, y compris le remboursement complet du back-office).
 */
export function laisseUnePartDue(rf) {
  const m = rf?.metadata || {};
  if (m.motif === "heures_non_faites") return true;
  return /^(resolution|absence|arret)-/.test(String(m.alane_operation || ""));
}

/**
 * Le paiement de la réservation a-t-il été intégralement remboursé ?
 * @returns {Promise<{lu:boolean, rembourse:boolean}>}
 */
export async function paiementRembourseEnEntier(intentId, stripeKey, { horsAlaneSeulement = false } = {}) {
  if (!intentId || !String(intentId).startsWith("pi_") || !stripeKey) return { lu: false, rembourse: false };
  try {
    const r = await fetch(`https://api.stripe.com/v1/payment_intents/${encodeURIComponent(intentId)}?expand[]=latest_charge`,
      { headers: { "Authorization": `Bearer ${stripeKey}` } });
    if (!r.ok) {
      console.error(`[versements] paiement ${intentId} illisible (${r.status}) — versement non bloqué.`);
      return { lu: false, rembourse: false };
    }
    const pi = await r.json();
    const charge = pi?.latest_charge && typeof pi.latest_charge === "object" ? pi.latest_charge : null;
    const recu = Number(pi?.amount_received || 0);
    const rendu = Number(charge?.amount_refunded || 0);
    const enEntier = Boolean(charge?.refunded) || (recu > 0 && rendu >= recu);
    if (!enEntier || !horsAlaneSeulement) return { lu: true, rembourse: enEntier };
    // Réservation réglée en partie en cashback : la carte n'a porté qu'une part
    // du prix, et un remboursement légitime d'ALANE plafonné à cette part peut
    // la vider alors qu'une part reste due au prestataire. Seul compte alors un
    // remboursement que rien n'étiquette comme venant d'ALANE — celui fait à la
    // main dans le tableau de bord (relecture du 26/12/2026).
    const lr = await fetch(`https://api.stripe.com/v1/refunds?payment_intent=${encodeURIComponent(intentId)}&limit=100`,
      { headers: { "Authorization": `Bearer ${stripeKey}` } });
    if (!lr.ok) {
      console.error(`[versements] remboursements de ${intentId} illisibles (${lr.status}) — versement non bloqué.`);
      return { lu: false, rembourse: false };
    }
    const liste = (await lr.json())?.data || [];
    // Un remboursement annulé ou échoué n'a rien rendu : seuls comptent ceux
    // réussis ou en cours (relecture du 27/12/2026).
    return { lu: true, rembourse: liste.some(rf => ["succeeded", "pending"].includes(rf?.status) && !laisseUnePartDue(rf)) };
  } catch (e) {
    console.error(`[versements] paiement ${intentId} illisible :`, e.message, "— versement non bloqué.");
    return { lu: false, rembourse: false };
  }
}

/**
 * Le remboursement réussi ou en cours déjà fait sur ce paiement pour cette
 * opération (`metadata[alane_operation]`) — `{ id, centimes }` —, ou null. Sert au second
 * essai d'une opération dont la réponse s'est perdue : le montant recalculé
 * diffère, Stripe refuse la même clé d'idempotence, et le remboursement fait
 * passait pour un échec (relecture du 30/12/2026).
 */
export async function remboursementDejaFait(intentId, operation, stripeKey) {
  if (!intentId || !String(intentId).startsWith("pi_") || !operation || !stripeKey) return null;
  try {
    const r = await fetch(`https://api.stripe.com/v1/refunds?payment_intent=${encodeURIComponent(intentId)}&limit=100`,
      { headers: { "Authorization": `Bearer ${stripeKey}` } });
    if (!r.ok) {
      console.error(`[remboursement] remboursements de ${intentId} illisibles (${r.status}).`);
      return null;
    }
    const liste = (await r.json())?.data || [];
    const trouve = liste.find(rf => ["succeeded", "pending"].includes(rf?.status) && rf?.metadata?.alane_operation === operation);
    // Le montant aussi : c'est lui qu'on annonce au client, pas le plafond
    // recalculé au second essai, qui a déjà baissé de ce remboursement
    // (relecture du 01/01/2027).
    return trouve?.id ? { id: trouve.id, centimes: Number(trouve.amount) || 0 } : null;
  } catch (e) {
    console.error(`[remboursement] remboursements de ${intentId} illisibles :`, e.message);
    return null;
  }
}

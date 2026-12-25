// ═══════════════════════════════════════════════════════════════════════════
// Résolution des litiges — source unique (CGPS art. 17.1)
// ═══════════════════════════════════════════════════════════════════════════
//
// POURQUOI CE FICHIER
//
// L'article 17.1 réécrit le 16/08/2026 ne connaît que trois causes de
// déblocage des fonds bloqués par un litige :
//
//   1. l'accord des parties — la proposition d'ALANE notifiée aux deux, sans
//      opposition de l'une ou de l'autre dans les 48 heures ;
//   2. les procédures propres au prestataire de services de paiement
//      (rétrofacturation, opposition bancaire, fraude) ;
//   3. une décision de justice ou d'une autorité compétente.
//
// ALANE ne décide pas. Elle constate l'une de ces trois causes et transmet
// l'instruction correspondante à Stripe.
//
// Le code faisait exactement l'inverse : `resolve_dispute`, `release_dispute`
// et `refund_dispute` tranchaient unilatéralement depuis le backoffice, sans
// proposition préalable, sans notification, et sans qu'aucune des parties
// puisse s'y opposer. Un remboursement Stripe partait dans la seconde.
//
// D'où ce module : les deux seuls dénouements que la Plateforme sait exécuter,
// écrits une fois, appelés par le backoffice (causes 2 et 3, sur
// justification) et par le traitement automatique (cause 1, à l'échéance).
//
// Ce qu'il ne contient PAS, volontairement : aucune règle décidant QUI a
// raison. Ce module exécute une cause déjà constatée ; il ne l'apprécie pas.
// ═══════════════════════════════════════════════════════════════════════════

import { montantsDeCloture, nombreDeJours } from "./_cloture.js";
import { joursAuQuota, lireJoursAbsents } from "./_absences.js";
import { compterAuQuota } from "./missions.js";
import { plafonnerRemboursement, restituerCashback } from "./_cashback.js";
import { valeurHeuresRetirees, rembourserHeuresRetirees } from "./_decalage.js";
import { avoirApresRemboursement } from "./_avoirs.js";
import { reprendreCashbackGagne } from "./_reprise_cashback.js";

export const DELAI_OPPOSITION_MS = 48 * 3600000;

// Part remboursable au Client lorsqu'un litige se dénoue par un remboursement.
//
// Les frais de service restent acquis à ALANE — décision du 16/08/2026, alignée
// sur la règle déjà posée pour les annulations : ils rémunèrent la mise en
// relation et le traitement du paiement, qui ont bien eu lieu, et couvrent des
// coûts déjà engagés auprès de l'établissement de paiement.
//
// Le remboursement portait auparavant sur l'INTÉGRALITÉ du PaymentIntent, ce
// qui était une troisième règle, différente des deux autres, dans un projet où
// c'est exactement ce qui finit par diverger.
//
// Retourne { centimes, fraisRetenus } — ou { centimes: null } lorsque le
// montant ne peut pas être établi. Dans ce cas l'appelant rembourse la totalité
// : à défaut de savoir ce qui est dû, on ne retient rien au consommateur.
export function montantRemboursable(m, dejaRenduCentimes = 0) {
  const { net, frais } = soldeDuLitige(m, dejaRenduCentimes);
  if (!(net > 0)) return { centimes: null, fraisRetenus: 0 };
  if (!(frais > 0)) return { centimes: null, fraisRetenus: 0 };

  const aRembourser = Math.round((net - frais) * 100) / 100;
  if (!(aRembourser > 0)) return { centimes: null, fraisRetenus: 0 };

  return { centimes: Math.round(aRembourser * 100), fraisRetenus: frais };
}

// Ce que le client a encore réglé, et les frais de service qu'il en reste à
// retenir, au moment où un litige se dénoue (étude d'octobre 2026).
//
// Une partie du prix peut déjà lui avoir été rendue : heure de retard d'un
// décalage refusé (`respond_delay`), heures plafonnées à la validation, journée
// écourtée. Le dénouement l'ignorait, et deux erreurs en sortaient, constatées
// en recette (`e2e/80`) :
//   - AVANT la validation, `montant_total` est encore le prix payé. On
//     demandait à Stripe le prix entier, qu'il plafonnait à ce qui restait —
//     frais de service compris —, et le « reliquat » calculé sur le prix entier
//     était versé au prestataire : 110,98 € rendus et 6,02 € versés pour
//     110,98 € encaissés ;
//   - APRÈS la validation, `montant_total` a été ramené au dû (part du
//     prestataire + frais) : les frais n'y étaient plus reconnus, puisque la
//     part prévue se calcule sur la durée réservée, et ils étaient rendus.
//
// D'où deux lectures, selon que la clôture a eu lieu :
//   - clôturée (`payout_amount` figé) : `montant_total` = part figée + frais,
//     ce qui a été rendu à la clôture y est déjà déduit ;
//   - pas encore : `montant_total` est le prix payé, et ce qui a déjà été rendu
//     sur le paiement (`dejaRenduCentimes`, lu chez Stripe) s'en retranche.
export function soldeDuLitige(m, dejaRenduCentimes = 0) {
  const total = Number(m?.montant_total || 0);
  const figee = m?.payout_amount !== null && m?.payout_amount !== undefined && m?.payout_amount !== "";
  if (figee) {
    const part = Number(m.payout_amount) || 0;
    return {
      net: total,
      frais: Math.max(0, Math.round((total - part) * 100) / 100),
      partMax: part,
    };
  }
  const { fraisService, partPrestataire } = montantsDeCloture(m);
  const deja = Math.max(0, Number(dejaRenduCentimes) || 0) / 100;
  return {
    net: Math.max(0, Math.round((total - deja) * 100) / 100),
    frais: fraisService,
    partMax: partPrestataire,
  };
}

/**
 * Ce qui revient au prestataire une fois le client remboursé.
 * Règle d'Alexandre (24/08/2026) : prestataire = encore réglé − rendu − frais,
 * jamais plus que sa part sans litige, et rien sous un euro (Stripe le refuse).
 */
export function resteAuPrestataire({ net, rendu, frais, partMax }) {
  const brut = Math.round((Number(net) - Number(rendu) - Number(frais)) * 100) / 100;
  const reste = Math.max(0, Math.min(brut, Math.round(Number(partMax) * 100) / 100));
  return { brut, reste, aVerser: reste >= 1 };
}

// L'étiquette du remboursement d'un litige, posée chez Stripe
// (`metadata[alane_operation]`). Même valeur que sa clé d'idempotence.
export const etiquetteResolution = (missionId) => `resolution-${missionId}`;

// Ce qui a déjà été rendu sur le paiement de la réservation, en centimes, en
// mettant à part le remboursement de CE litige s'il a déjà eu lieu.
// null si Stripe ne répond pas : on ne sait pas, on n'exécute rien.
//
// UN PASSAGE REPRIS NE REMBOURSE PAS DEUX FOIS (relecture du 15/10/2026). Le
// remboursement part, puis l'écriture en base échoue : la prestation reste en
// litige et le passage suivant recommence. Il comptait alors dans le « déjà
// rendu » le remboursement qu'il avait lui-même fait. Au montant ordinaire, il
// ne trouvait plus rien à rendre et demandait la totalité sous la même clé
// d'idempotence — refusée par Stripe : le litige ne se fermait plus, puis,
// passé les 24 h où Stripe garde la clé, les frais de service étaient rendus.
// Sur un remboursement partiel, la somme rendue était déduite deux fois de la
// part du prestataire. Même parade que `rembourserAjoutsNonFaits`
// (_remboursement_bo.js) : on cherche le remboursement portant l'étiquette.
//
// Retourne { autres, propre } : `autres` = centimes rendus par d'autres
// opérations (décalage, heures plafonnées…), `propre` = le remboursement de ce
// litige, ou null.
async function remboursementsDuPaiement(intentId, stripeKey, etiquette) {
  const auth = { headers: { "Authorization": `Bearer ${stripeKey}` } };
  try {
    const r = await fetch(`https://api.stripe.com/v1/payment_intents/${encodeURIComponent(intentId)}?expand[]=latest_charge`, auth);
    const pi = await r.json().catch(() => null);
    if (!r.ok || !pi?.id) {
      console.error(`[resolution] paiement ${intentId} illisible chez Stripe (${r.status}).`);
      return null;
    }
    const charge = pi.latest_charge && typeof pi.latest_charge === "object" ? pi.latest_charge : null;
    const total = Math.max(0, Number(charge?.amount_refunded) || 0);
    // Rien de rendu : aucun remboursement à examiner.
    if (!(total > 0)) return { autres: 0, propre: null };

    let propre = null;
    let apres = null;
    // Frais déjà retirés de `montant_total` par le remboursement qui les a
    // rendus (journée non assurée : `alane_frais_rendus`). Les compter dans le
    // « déjà rendu » les retranchait une seconde fois (relecture du 24/12/2026).
    let fraisDejaDeduits = 0;
    for (let page = 0; page < 10; page++) {
      const rl = await fetch(`https://api.stripe.com/v1/refunds?payment_intent=${encodeURIComponent(intentId)}&limit=100`
        + (apres ? `&starting_after=${encodeURIComponent(apres)}` : ""), auth);
      const liste = await rl.json().catch(() => null);
      if (!rl.ok || !Array.isArray(liste?.data)) {
        console.error(`[resolution] remboursements de ${intentId} illisibles chez Stripe (${rl.status}).`);
        return null;
      }
      const valides = liste.data.filter(x => !["failed", "canceled"].includes(x?.status));
      const trouve = valides.find(x => x?.metadata?.alane_operation === etiquette);
      if (trouve && !propre) propre = trouve;
      fraisDejaDeduits += valides.reduce((t, x) => t + Math.max(0, Number(x?.metadata?.alane_frais_rendus) || 0), 0);
      if (!liste.has_more || !liste.data.length) break;
      apres = liste.data[liste.data.length - 1].id;
    }
    const centimesPropres = propre ? Math.max(0, Number(propre.amount) || 0) : 0;
    return { autres: Math.max(0, total - centimesPropres - fraisDejaDeduits), propre };
  } catch (e) {
    console.error(`[resolution] paiement ${intentId} injoignable chez Stripe :`, e.message);
    return null;
  }
}

// Les deux seules propositions formulables. Toute autre valeur est refusée
// côté base par `missions_resolution_proposee_check` : la contrainte et cette
// liste doivent bouger ensemble (CLAUDE.md §1.6).
export const RESOLUTIONS = ["verser_prestataire", "rembourser_client"];

export function libelleResolution(r) {
  if (r === "verser_prestataire") return "verser la rémunération au prestataire";
  if (r === "rembourser_client")  return "rembourser le client";
  return String(r || "");
}

// L'échéance d'opposition, à partir de la notification.
export function echeanceOppositionMs(notifieLeMs) {
  return notifieLeMs + DELAI_OPPOSITION_MS;
}

// Une proposition est réputée acceptée lorsqu'elle a été notifiée, que son
// délai est expiré et qu'aucune des deux parties ne s'y est opposée.
//
// L'opposition d'UNE SEULE partie suffit à faire obstacle au déblocage : c'est
// ce que dit l'article 17.1, et c'est ce qui distingue un accord d'une
// décision prise par la Plateforme.
export function accordRepute(m, nowMs = Date.now()) {
  if (!m || !m.resolution_proposee) return false;
  if (m.resolution_opposition_at) return false;
  const echeance = m.resolution_echeance_at ? Date.parse(m.resolution_echeance_at) : NaN;
  if (Number.isNaN(echeance)) return false;
  return nowMs >= echeance;
}

// Exécute un dénouement déjà constaté.
//
// `fetchJson` et `headers` sont injectés pour que ce module reste testable et
// n'aille pas lire l'environnement lui-même — la clé service role n'a pas à
// exister en deux endroits.
//
// Retourne { ok, statut, detail }. Ne remonte JAMAIS une erreur en silence :
// un remboursement Stripe qui échoue doit faire échouer l'appel, sans quoi la
// prestation serait close alors que le client n'a rien reçu.
export async function executerResolution({
  mission, resolution, supabaseUrl, headers, stripeKey, cause,
}) {
  if (!RESOLUTIONS.includes(resolution)) {
    return { ok: false, detail: `résolution inconnue : ${resolution}` };
  }
  // La prestation est RELUE ici, en entier. Les deux appelants (back-office et
  // traitement planifié) la lisaient chacun avec leur propre liste de colonnes,
  // sans les heures de prolongation ni le versement : la part du prestataire
  // se calculait au seul tarif de base, et un litige ouvert AVANT la validation
  // — sans montant ni échéance de versement — était « versé » sans montant ni
  // date, donc jamais repris par le traitement des versements (relecture du
  // 30/09/2026). Relecture impossible : on s'arrête, rien n'est exécuté.
  try {
    const rr = await fetch(`${supabaseUrl}/rest/v1/missions?id=eq.${mission.id}&select=*`, { headers });
    const ligne = (await rr.json().catch(() => null))?.[0];
    if (!rr.ok || !ligne) throw new Error(`lecture ${rr.status}`);
    mission = { ...mission, ...ligne };
  } catch (e) {
    console.error(`[resolution] prestation ${mission.id} illisible :`, e.message);
    return { ok: false, detail: "La prestation n'a pas pu être relue — rien n'a été exécuté. Réessayez." };
  }
  const patch = (body) => fetch(`${supabaseUrl}/rest/v1/missions?id=eq.${mission.id}`, {
    method: "PATCH",
    headers: { ...headers, "Prefer": "return=minimal" },
    body: JSON.stringify(body),
  });

  if (resolution === "verser_prestataire") {
    // Le versement repasse en attente : le traitement des versements le
    // reprendra. Sans cette remise à zéro, une prestation dont le virement
    // avait échoué avant le litige resterait `failed` et ne serait jamais payée.
    // Litige ouvert avant la validation : le montant et l'échéance du versement
    // n'ont jamais été fixés. On les fixe ici — la part du prestataire, calculée
    // comme à toute clôture, versée maintenant (le délai de réclamation est
    // purgé par le litige lui-même).
    const { partPrestataire, ajustementRetard } = montantsDeCloture(mission);
    const complement = {};
    // Jamais clôturée : c'est ICI qu'elle se clôt. Même règle que les trois
    // autres clôtures (api/_decalage.js) : un décalage d'horaire jamais arbitré
    // ramène les heures à l'heure de fin prévue — et les heures retirées sont
    // RENDUES au client. Sans cela, le prestataire était payé des heures
    // réduites et la différence restait chez ALANE (relecture du 01/10/2026).
    const premiereCloture = mission.payout_amount == null;
    if (premiereCloture) complement.payout_amount = partPrestataire;
    if (premiereCloture && ajustementRetard && !ajustementRetard.unJour) complement.actual_hours = ajustementRetard.apres;
    if (!mission.payout_due_at) complement.payout_due_at = new Date().toISOString();
    if (mission.payout_amount == null && !(partPrestataire > 0)) {
      console.error(`[resolution] part du prestataire nulle ou incalculable sur ${mission.id} — versement à fixer à la main.`);
      return { ok: false, detail: "La part du prestataire n'a pas pu être calculée : versement à fixer à la main." };
    }
    const r = await patch({ status: "completed", payout_status: "pending", ...complement, resolution_executee_cause: cause || null });
    if (!r.ok) {
      const detail = await r.text().catch(() => "");
      console.error(`[resolution] versement non enregistré (${r.status}) pour ${mission.id} : ${detail.slice(0, 200)}`);
      return { ok: false, detail: "La prestation n'a pas pu être rouverte au versement." };
    }
    if (premiereCloture && ajustementRetard) {
      // Clé d'idempotence de _decalage.js : une seconde exécution ne rembourse
      // pas deux fois.
      await rembourserHeuresRetirees({
        mission, euros: valeurHeuresRetirees(mission, ajustementRetard.avant, ajustementRetard.apres),
        supabaseUrl, headers, contexte: "resolution/verser/decalage",
      });
    }
    // Jamais clôturée : elle n'a jamais compté au quota du mois — contestée
    // avant la validation. Déjà clôturée, la validation l'a comptée (relecture
    // du 15/10/2026, `e2e/96`).
    if (premiereCloture && mission.prestataire_id) {
      await compterAuQuota(mission.prestataire_id, joursAuQuota({ jours_absents: await lireJoursAbsents(mission.id, supabaseUrl, headers, "resolution/verser") }, nombreDeJours(mission)), supabaseUrl, headers, "resolution/verser", mission);
    }
    return { ok: true, statut: "completed" };
  }

  // rembourser_client
  //
  // Ce que Stripe a RÉELLEMENT rendu, en euros. Renseigné par la réponse de
  // Stripe et non par le montant demandé : le remboursement est plafonné à ce
  // que la carte a supporté, et c'est le montant rendu — pas le montant voulu —
  // qui décide de ce qu'il reste à répartir.
  let rembourseEuros = null;
  // Ce qui a déjà été rendu sur le paiement, avant ce dénouement : il n'entre
  // dans le calcul que si la prestation n'a pas encore été clôturée (voir
  // soldeDuLitige). Lu chez Stripe ; illisible, on n'exécute rien.
  let dejaRendu = 0;
  // Le remboursement de CE litige, fait par un passage précédent dont la
  // clôture a échoué (voir remboursementsDuPaiement).
  let dejaFait = null;
  const etiquette = etiquetteResolution(mission.id);

  if (mission.stripe_payment_intent) {
    if (!stripeKey) {
      console.error(`[resolution] STRIPE_SECRET_KEY absente — remboursement impossible pour ${mission.id}`);
      return { ok: false, detail: "Stripe non configuré — remboursement impossible." };
    }
    if (String(mission.stripe_payment_intent).startsWith("pi_")) {
      const lu = await remboursementsDuPaiement(mission.stripe_payment_intent, stripeKey, etiquette);
      if (lu === null) return { ok: false, detail: "Le paiement n'a pas pu être relu chez Stripe — rien n'a été exécuté. Réessayez." };
      dejaRendu = lu.autres;
      dejaFait = lu.propre;
    }
  }

  if (dejaFait) {
    // Déjà remboursé : on reprend là où le passage précédent s'est arrêté. Le
    // montant rendu est celui que Stripe a enregistré ; le cashback suit la
    // même règle qu'au premier passage (restituerCashback ne rend qu'une fois).
    rembourseEuros = Math.round(Number(dejaFait.amount || 0)) / 100;
    console.log(`[resolution] remboursement ${dejaFait.id} de ${rembourseEuros.toFixed(2)} € déjà fait pour ${mission.id}`
      + " par un passage précédent — pas de second remboursement, clôture reprise.");
    await restituerCashback(mission, supabaseUrl, headers, "resolution");
  } else if (mission.stripe_payment_intent) {
    try {
      // Les frais de service restent acquis : on ne rembourse que la part
      // prestation. Sans montant établissable, on rembourse tout — mieux vaut
      // rendre trop que retenir une somme qu'on ne sait pas justifier.
      // Un montant PARTIEL a-t-il été proposé ? La plupart des litiges réels
      // le sont : deux heures sur trois faites, une partie du travail à
      // refaire. Sans ce montant, l'arbitre n'avait que « tout » ou « rien »,
      // et devait choisir celui qui lésait le moins mal — ce qui n'est pas
      // une décision.
      //
      // Le montant saisi fait foi ; il reste plafonné plus bas par ce que la
      // carte a réellement supporté.
      const partiel = Number(mission.resolution_montant);
      const surMesure = Number.isFinite(partiel) && partiel > 0;
      const { centimes, fraisRetenus } = surMesure
        ? { centimes: Math.round(partiel * 100), fraisRetenus: 0 }
        : montantRemboursable(mission, dejaRendu);
      if (surMesure) {
        console.log(`[resolution] remboursement partiel de ${partiel.toFixed(2)} €`
          + ` pour ${mission.id} — montant fixé lors de la proposition.`);
      } else if (centimes === null) {
        console.error(`[resolution] frais de service non établissables pour ${mission.id}`
          + " — remboursement intégral par défaut.");
      } else {
        console.log(`[resolution] remboursement de ${(centimes / 100).toFixed(2)} €`
          + ` pour ${mission.id} — ${fraisRetenus.toFixed(2)} € de frais de service retenus.`);
      }
      // Plafonné à ce que la carte a réellement supporté : une part du prix a
      // pu être réglée en cashback, et Stripe refuse de rendre plus qu'il n'a
      // prélevé. Le refus arriverait APRÈS la clôture du litige, laissant le
      // client sans prestation et sans remboursement.
      const centimesDus = await plafonnerRemboursement(centimes, mission, supabaseUrl, headers);
      // L'étiquette permet au passage suivant de retrouver ce remboursement si
      // la clôture échoue après lui.
      const corpsRemboursement = { payment_intent: mission.stripe_payment_intent,
        "metadata[alane_operation]": etiquette, "metadata[mission]": mission.id };
      if (centimesDus !== null) corpsRemboursement.amount = String(centimesDus);

      const rf = await fetch("https://api.stripe.com/v1/refunds", {
        method: "POST",
        headers: {
          "Authorization": `Bearer ${stripeKey}`,
          "Content-Type": "application/x-www-form-urlencoded",
          // Idempotence : le traitement automatique repasse toutes les deux
          // heures. Sans cette clé, deux passages simultanés rembourseraient
          // deux fois. Un passage REPRIS, lui, retrouve le remboursement par
          // son étiquette (plus haut) : Stripe n'oublie pas l'étiquette, alors
          // qu'il oublie la clé au bout de 24 h.
          "Idempotency-Key": etiquette,
        },
        body: new URLSearchParams(corpsRemboursement).toString(),
      });
      const data = await rf.json();
      if (!data?.id) {
        console.error(`[resolution] remboursement Stripe refusé pour ${mission.id} :`, JSON.stringify(data).slice(0, 300));
        return { ok: false, detail: `Remboursement Stripe échoué : ${data?.error?.message || "erreur inconnue"}` };
      }
      console.log(`[resolution] remboursement ${data.id} pour la prestation ${mission.id}`);
      rembourseEuros = Math.round(Number(data.amount || 0)) / 100;
      // Le cashback consommé revient au client si la prestation n'a jamais
      // démarré (prestataire absent) ; démarrée, il est perdu — règle tenue
      // par restituerCashback.
      await restituerCashback(mission, supabaseUrl, headers, "resolution");
    } catch (e) {
      console.error(`[resolution] remboursement Stripe impossible pour ${mission.id} :`, e.message);
      // Une coupure ne dit pas si Stripe a remboursé : prudence, l'argent a
      // peut-être bougé — le verrou est gardé (relecture du 12/11/2026).
      return { ok: false, argentParti: true, detail: "Erreur lors du remboursement Stripe — prestation non close. Vérifier dans Stripe si le client a été remboursé avant toute autre action." };
    }
  }

  // `annule`, et non `held`.
  //
  // « Retenu » est un état TEMPORAIRE : l'article 7.4 borne la retenue à
  // quatre-vingt-dix jours, après quoi elle se lève d'elle-même et le versement
  // part — et le back-office offre un bouton « Lever ». Or le client vient
  // d'être remboursé : verser au prestataire reviendrait à payer deux fois, sur
  // les fonds d'ALANE.
  //
  // Le hold posé ici n'avait par ailleurs ni motif ni échéance, ce qui
  // l'affichait « Retenu pour « null » » et le rendait éternel. Il ne
  // protégeait que par accident : la levée d'office filtre sur
  // `payout_hold_until`, qui était nul.
  // ═══════════════════════════════════════════════════════════════════════
  // CE QUI RESTE APRÈS UN REMBOURSEMENT PARTIEL VA AU PRESTATAIRE
  // ═══════════════════════════════════════════════════════════════════════
  //
  // Règle fixée par Alexandre le 24/08/2026 : sur ce que le client a payé et
  // qui ne lui est pas rendu, ALANE ne garde que ses frais de service ; le
  // reste revient au prestataire.
  //
  //     prestataire = montant payé − remboursé au client − frais de service
  //
  // Auparavant le prestataire ne touchait RIEN dès qu'un remboursement était
  // prononcé, même de 30 %. Sur une prestation à 20,20 € remboursée de 6,06 €,
  // 8,94 € ne revenaient ni au client ni au prestataire : ils restaient chez
  // ALANE sans que personne l'ait décidé.
  //
  // La règle englobe l'ancien comportement : sur un remboursement TOTAL — le
  // prix de la prestation, frais retenus — le reste tombe à zéro tout seul.
  // Rien n'est ajouté pour ce cas, ce qui évite deux règles à maintenir.
  //
  // Deux bornes, parce qu'il s'agit d'argent :
  //   • jamais plus que ce que le prestataire aurait touché sans litige — un
  //     calcul faux ne peut pas le sur-payer ;
  //   • en dessous d'un euro, le virement est refusé par Stripe : on annule
  //     plutôt que de programmer un versement qui échouera.
  // « Payé » s'entend de ce que le client a encore réglé : ce qui lui avait
  // déjà été rendu (décalage, heures plafonnées) n'est plus à partager.
  const { net, frais: fraisService, partMax } = soldeDuLitige(mission, dejaRendu);
  // Jamais clôturée avant le litige : la prestation n'a pas encore compté au quota.
  const premiereClotureRemb = mission.payout_amount === null || mission.payout_amount === undefined || mission.payout_amount === "";
  const rendu = rembourseEuros === null ? net : rembourseEuros;
  const { brut, reste, aVerser } = resteAuPrestataire({ net, rendu, frais: fraisService, partMax });

  if (aVerser) {
    console.log(`[resolution] ${mission.id} : ${rendu.toFixed(2)} € rendus au client, `
      + `${fraisService.toFixed(2)} € de frais retenus, ${reste.toFixed(2)} € dus au prestataire.`);
  } else if (brut > 0) {
    console.log(`[resolution] ${mission.id} : reliquat de ${brut.toFixed(2)} € inférieur au minimum `
      + "d'un virement — versement annulé.");
  }

  // `completed` quand il reste quelque chose à verser : le traitement des
  // versements ne lit que ce statut, et un `closed` portant un versement en
  // attente ne serait jamais payé.
  const r = await patch(aVerser
    ? {
        status: "completed",
        payout_status: "pending",
        payout_amount: reste,
        payout_due_at: new Date().toISOString(),
        resolution_executee_cause: cause || null,
      }
    : {
        status: "closed",
        payout_status: "annule",
        resolution_executee_cause: cause || null,
      });
  if (!r.ok) {
    const detail = await r.text().catch(() => "");
    console.error(`[resolution] clôture non enregistrée (${r.status}) pour ${mission.id} : ${detail.slice(0, 200)}`);
    // Le remboursement est parti : le signaler franchement plutôt que de
    // laisser croire que rien ne s'est passé.
    return { ok: false, argentParti: true, detail: "Le client a été remboursé mais la prestation n'a pas pu être close — à reprendre à la main." };
  }
  // Une part revient au prestataire : la prestation a eu lieu, et compte au
  // quota si aucune validation ne l'a comptée (relecture du 15/10/2026).
  // Intégralement remboursée, elle ne compte pas.
  if (aVerser && premiereClotureRemb && mission.prestataire_id) {
    await compterAuQuota(mission.prestataire_id, joursAuQuota({ jours_absents: await lireJoursAbsents(mission.id, supabaseUrl, headers, "resolution/rembourser") }, nombreDeJours(mission)), supabaseUrl, headers, "resolution/rembourser", mission);
  }
  // Facture déjà émise : l'avoir la corrige de ce que le prestataire ne
  // touchera pas (revue du 23/12/2026). Sans facture, rien à corriger — celle
  // émise plus tard le sera à son premier affichage.
  await avoirApresRemboursement(mission.id, {
    supabaseUrl, headers, contexte: "resolution/avoir",
    partFinale: aVerser ? reste : 0,
    motif: aVerser ? "Litige : remboursement partiel de la prestation" : "Litige : remboursement de la prestation",
  });
  // Le cashback que la prestation avait rapporté est repris dans la proportion
  // de ce qui est rendu (CGPS 5B.1, revue du 24/12/2026).
  if (rendu > 0) await reprendreCashbackGagne(mission.id, { supabaseUrl, headers, contexte: "resolution/cashback",
    garde: aVerser && partMax > 0 ? reste / partMax : 0 });
  return { ok: true, statut: aVerser ? "completed" : "closed", versementPrestataire: aVerser ? reste : 0 };
}

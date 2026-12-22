// ═══════════════════════════════════════════════════════════════════════════
// Heures supplémentaires — prix, et rien d'autre
// ═══════════════════════════════════════════════════════════════════════════
//
// POURQUOI CE FICHIER
//
// Les heures supplémentaires n'étaient facturées à PERSONNE. Le client
// demandait, le prestataire acceptait, et le code se contentait d'augmenter
// `hours`. Aucun paiement complémentaire n'était réclamé.
//
// À la clôture, `montantsDeCloture` calcule la part du prestataire depuis les
// heures, et les frais de service depuis ce qui reste du montant encaissé.
// Avec des heures gonflées et un encaissement inchangé, les deux dérivent
// ensemble :
//
//   1 h à 15 €/h, client débité 19,90 € (15 € + 4,90 € de frais)
//   → le client demande +1 h, le prestataire accepte
//   → dû au prestataire : 30,00 €   frais de service : 0,00 €
//   → ALANE verse 30 € pour 19,90 € encaissés, et perd ses frais au passage.
//
// Soit 10,10 € de perte sur une prolongation d'une heure. Sur une prestation
// de 8 h prolongée de 2 h à 25 €/h, la perte dépasse 50 €.
//
// D'où ce module : le prix d'une prolongation, écrit une fois, appelé par
// l'acceptation du prestataire, par la création du paiement et par sa
// confirmation. Trois endroits qui doivent annoncer le même chiffre.
//
// LES FRAIS DE SERVICE SUR UNE PROLONGATION
//
// La part FIXE n'est pas due une seconde fois : elle rémunère la mise en
// relation, qui a déjà eu lieu et qui est déjà payée. La part proportionnelle,
// elle, reste due — les CGPS disent qu'elle « couvre notamment les frais
// prélevés par le prestataire de services de paiement », et ces frais-là
// s'appliquent bien au nouvel encaissement.
//
// Avec cette seule part proportionnelle, les petites prolongations étaient
// déficitaires : 0,34 € encaissés sur une prolongation d'une heure à 17 €,
// pour environ 0,51 € de commission Stripe (1,5 % + 0,25 € fixes). D'où le
// plancher `minimum_prolongation`, ajouté le 27/08/2026. Ce n'est pas un taux
// plus élevé qu'il fallait : la commission fixe de Stripe est la même sur 17 €
// que sur 1 000 €, seuls les petits montants posaient problème.
//
// LE TARIF EST CELUI QUE LE PRESTATAIRE ANNONCE
//
// Il fixe librement son prix (CGPS art. 6.1), et une prolongation qu'il n'avait
// pas prévue n'a pas de raison d'être vendue au tarif d'un créneau réservé à
// l'avance. Le client voit le montant exact avant de payer, et reste libre de
// refuser : rien ne s'applique tant qu'il n'a pas réglé.
// ═══════════════════════════════════════════════════════════════════════════

import { FRAIS_PAR_DEFAUT } from "./_montant.js";
import { debutPrestationMs, DELAI_HEURES_SUPP_MS } from "./_temps.js";

// Bornes du tarif proposé pour une prolongation.
//
// Le plancher évite le tarif nul ou négatif. Le plafond est un garde-fou contre
// la faute de frappe — 150 € au lieu de 15 € — pas un encadrement des prix :
// il est très au-dessus de tout tarif légitime de la plateforme.
export const TARIF_SUPP_MIN = 1;
export const TARIF_SUPP_MAX = 500;

/** Le tarif proposé est-il utilisable ? */
export function tarifSuppValide(tarif) {
  const t = Number(tarif);
  return Number.isFinite(t) && t >= TARIF_SUPP_MIN && t <= TARIF_SUPP_MAX;
}

/**
 * Prix d'une prolongation.
 *
 * @param {number} heures   nombre d'heures supplémentaires
 * @param {number} tarif    tarif horaire annoncé par le prestataire
 * @param {number} jours    nombre de jours de la prestation (récurrente)
 * @param {object} frais    grille de frais, telle que lue par `lireFraisService`
 * @returns {{partPrestataire:number, fraisService:number, total:number, centimes:number}}
 *
 * Retourne des montants nuls si les entrées ne permettent pas de calculer :
 * l'appelant doit alors refuser plutôt que d'encaisser un montant deviné.
 */
export function prixHeuresSupp(heures, tarif, jours = 1, frais = FRAIS_PAR_DEFAUT) {
  const h = Number(heures);
  const t = Number(tarif);
  const j = Math.max(1, Number(jours) || 1);
  if (!(h > 0) || !tarifSuppValide(t)) {
    return { partPrestataire: 0, fraisService: 0, total: 0, centimes: 0 };
  }

  const partPrestataire = Math.round(h * t * j * 100) / 100;

  // Part proportionnelle seule — voir l'en-tête. La grille vit dans
  // `_montant.js` ; on lit son pourcentage plutôt que d'en écrire un second.
  const bareme = { ...FRAIS_PAR_DEFAUT, ...(frais || {}) };
  const pourcentage = Number(bareme.pourcentage) || 0;
  const proportionnel = Math.round(partPrestataire * pourcentage) / 100;

  // Plancher. Les 2 % seuls ne couvraient pas la commission fixe de Stripe sur
  // les petits montants : 0,34 € encaissés sur une prolongation à 17 € pour
  // environ 0,51 € prélevés. ALANE payait pour prolonger. Le plancher cesse de
  // jouer dès que les 2 % le dépassent — au-delà de 45 € avec les valeurs par
  // défaut. Il ne peut jamais dépasser la part du prestataire : mieux vaut
  // renoncer aux frais que facturer une prolongation plus chère qu'elle ne
  // rapporte à celui qui la réalise.
  const minimum = Math.max(0, Number(bareme.minimum_prolongation) || 0);
  const fraisService = Math.round(Math.min(Math.max(proportionnel, minimum), partPrestataire) * 100) / 100;

  const total = Math.round((partPrestataire + fraisService) * 100) / 100;
  return { partPrestataire, fraisService, total, centimes: Math.round(total * 100) };
}

// ═══════════════════════════════════════════════════════════════════════════
// Portée d'une demande sur une prestation de PLUSIEURS JOURS (06/10/2026)
// ═══════════════════════════════════════════════════════════════════════════
//
// Décision d'Alexandre : une heure supplémentaire porte sur UNE journée, celle
// en cours. Pour changer les heures de plusieurs journées, le client « modifie
// la commande » : le nouvel horaire vaut pour les journées PAS ENCORE
// COMMENCÉES, en hausse seulement.
//
// Jusqu'ici, une prolongation était facturée autant de fois que la prestation
// comptait de jours — journées déjà faites comprises. La portée est figée à la
// demande (`extra_hours_jours`) : le prix annoncé par le prestataire, payé par
// le client et appliqué à la clôture est le même.

/** Une prestation porte-t-elle plusieurs journées ? */
export function surPlusieursJours(m) {
  return joursDeLaPrestation(m).length > 1;
}

/**
 * Les journées de la prestation, avec leur début et leur fin prévus (ms).
 * La fin de CHAQUE journée tient compte des heures déjà ajoutées à ce jour-là :
 * seule la dernière en tenait compte, et la fenêtre d'une journée prolongée se
 * fermait 20 minutes après sa fin d'origine, prestataire encore au travail
 * (relecture du 07/10/2026).
 */
export function joursDeLaPrestation(m) {
  const premier = String(m?.date_debut || m?.date || "").slice(0, 10);
  const dernier = String(m?.date_fin || "").slice(0, 10) || premier;
  if (!premier) return [];
  const heures = Number(m?.hours) || 1;
  const jours = [];
  const d = new Date(`${premier}T12:00:00Z`);
  const fin = new Date(`${(dernier >= premier ? dernier : premier)}T12:00:00Z`);
  for (let i = 0; d <= fin && i < 400; i++) {
    const jour = d.toISOString().slice(0, 10);
    const debutMs = debutPrestationMs(jour, m?.heure_debut);
    jours.push({ jour, debutMs, finMs: debutMs === null ? null : debutMs + heures * 3600000 });
    d.setUTCDate(d.getUTCDate() + 1);
  }
  const ajouts = detailAjouts(m);
  jours.forEach((j, i) => {
    if (j.finMs === null) return;
    let ajout = ajouts.filter(l => l.jour === j.jour).reduce((t, l) => t + l.heures, 0);
    // Le cumul du dernier jour vaut aussi pour une ligne sans détail.
    if (i === jours.length - 1) ajout = Math.max(ajout, Number(m?.heures_ajoutees_dernier_jour) || 0);
    j.finMs += ajout * 3600000;
  });
  return jours;
}

/**
 * La portée d'une demande d'heures sur une prestation de plusieurs jours.
 *
 * @param {object} m        la prestation
 * @param {"jour"|"commande"} portee
 * @returns {{ok:true, portee:string, jours:number, dernierJour:boolean, journee?:string}
 *          | {ok:false, detail:string}}
 */
export function porteeDemande(m, portee, nowMs = Date.now()) {
  const jours = joursDeLaPrestation(m);
  if (jours.some(j => j.debutMs === null)) {
    return { ok: false, detail: "L'horaire de la prestation est illisible : la demande ne peut pas être chiffrée." };
  }
  if (portee === "commande") {
    const aVenir = jours.filter(j => j.debutMs > nowMs);
    if (!aVenir.length) {
      return { ok: false, detail: "Toutes les journées ont commencé : il n'y a plus de journée à modifier. "
        + "Pour la journée en cours, demandez une prestation supplémentaire." };
    }
    return { ok: true, portee: "commande", jours: aVenir.length, dernierJour: true, journee: aVenir[0].jour };
  }
  const enCours = jours.find(j => j.debutMs <= nowMs && nowMs <= j.finMs + DELAI_HEURES_SUPP_MS);
  if (!enCours) {
    return { ok: false, detail: "Une prestation supplémentaire se demande pendant une journée de la prestation, "
      + "jusqu'à 20 minutes après sa fin. Pour les journées à venir, modifiez la commande." };
  }
  return { ok: true, portee: "jour", jours: 1, dernierJour: enCours === jours[jours.length - 1], journee: enCours.jour };
}

/**
 * Nombre de journées qu'une demande en cours fait payer. La portée figée à la
 * demande fait foi ; à défaut (demande antérieure au 06/10/2026, ou prestation
 * d'un seul jour), toutes les journées — l'ancien calcul, inchangé.
 */
export function joursFactures(m, nombreDeJours) {
  const figes = Number(m?.extra_hours_jours);
  return figes > 0 ? figes : nombreDeJours;
}

// ═══════════════════════════════════════════════════════════════════════════
// Le détail des heures ajoutées, journée par journée (06/10/2026)
// ═══════════════════════════════════════════════════════════════════════════
//
// `missions.heures_ajoutees_detail` : [{ jour, heures, tarif, paiement }].
// Il sert quand une série s'arrête en cours de route : les heures ajoutées aux
// journées qui n'auront pas lieu — ou non faites aujourd'hui — sont rendues au
// client, sur le paiement qui les avait réglées, et retirées de la part du
// prestataire. Sans lui, on ne saurait ni à quel tarif, ni sur quel paiement.

/** Le détail lu en base, nettoyé : toujours un tableau de lignes valides. */
export function detailAjouts(m) {
  const d = Array.isArray(m?.heures_ajoutees_detail) ? m.heures_ajoutees_detail : [];
  return d
    .map(l => ({ jour: String(l?.jour || "").slice(0, 10), heures: Number(l?.heures) || 0,
      tarif: Number(l?.tarif) || 0, paiement: l?.paiement || null }))
    .filter(l => l.jour && l.heures > 0);
}

/**
 * Les journées qu'une demande payée couvre. « jour » : la journée de la
 * demande. « commande » : les `n` DERNIÈRES journées de la prestation — les
 * journées pas encore commencées sont toujours les dernières.
 */
export function journeesCouvertes(m, portee, n, jourDemande) {
  const jours = joursDeLaPrestation(m).map(j => j.jour);
  if (portee === "commande") return jours.slice(Math.max(0, jours.length - n));
  return [jourDemande || jours[0]].filter(Boolean);
}

/** Les cumuls que la base garde à côté du détail, recalculés depuis lui. */
export function cumulsAjouts(m, detail) {
  const dernier = joursDeLaPrestation(m).map(j => j.jour).pop();
  const r2 = (v) => Math.round(v * 100) / 100;
  return {
    heures_ajoutees_detail: detail,
    heures_ajoutees_total: r2(detail.reduce((s, l) => s + l.heures, 0)),
    heures_ajoutees_dernier_jour: r2(detail.filter(l => l.jour === dernier).reduce((s, l) => s + l.heures, 0)),
  };
}

/**
 * Ce qui, des heures ajoutées, ne sera pas fait quand le client interrompt.
 *
 * - Journées APRÈS aujourd'hui : tout, si le client arrête la prestation.
 * - Aujourd'hui : les heures ajoutées au-delà de ce qui a été travaillé — la
 *   journée de base est faite d'abord (`heuresFaites` au-delà de `heuresBase`).
 *   Une journée déjà écourtée n'est pas comptée deux fois.
 *
 * @returns {{ valeur:number, heures:number, parPaiement:Object<string,number>, detail:Array }}
 *          `valeur` en euros, `parPaiement` en euros par paiement, `detail` ce qui reste.
 */
export function ajoutsNonFaits(m, { aujourdHui, heuresFaites, heuresBase, annulerReste, dejaEcourtee }) {
  const detail = detailAjouts(m);
  let auDela = Math.max(0, (Number(heuresFaites) || 0) - (Number(heuresBase) || 0));
  let valeur = 0, heures = 0;
  const parPaiement = {};
  const reste = [];
  const perdre = (l, h) => {
    if (h <= 0) return;
    const v = Math.round(h * l.tarif * 100) / 100;
    valeur += v; heures += h;
    if (l.paiement) parPaiement[l.paiement] = Math.round(((parPaiement[l.paiement] || 0) + v) * 100) / 100;
  };
  for (const l of detail) {
    if (l.jour > aujourdHui && annulerReste) { perdre(l, l.heures); continue; }
    if (l.jour === aujourdHui && !dejaEcourtee) {
      const faites = Math.min(l.heures, auDela);
      auDela -= faites;
      perdre(l, l.heures - faites);
      if (faites > 0) reste.push({ ...l, heures: faites });
      continue;
    }
    reste.push(l);
  }
  return { valeur: Math.round(valeur * 100) / 100, heures: Math.round(heures * 100) / 100, parPaiement, detail: reste };
}

/**
 * La journée la plus longue parmi `journees`, heures déjà ajoutées comprises.
 * Le plafond de 24 h se juge sur elle : `hours` seul ignorait les heures déjà
 * ajoutées à une journée, et des demandes successives le même jour pouvaient
 * dépasser 24 h (06/10/2026).
 */
export function dureeMaxDesJournees(m, journees) {
  const base = Number(m?.hours) || 0;
  const ajouts = detailAjouts(m);
  let max = base;
  for (const j of journees || []) {
    const ajout = ajouts.filter(l => l.jour === j).reduce((t, l) => t + l.heures, 0);
    max = Math.max(max, base + ajout);
  }
  return Math.round(max * 100) / 100;
}

/**
 * Tarif des heures supplémentaires déjà RÉGLÉES sur une prestation d'un jour,
 * ou null. Elles sont toutes versées à `extra_hours_tarif` (`partHoraire()`) :
 * accepter une nouvelle prolongation à un autre tarif réécrivait le prix
 * d'heures déjà payées par le client, avant même qu'il paie la suivante (étude
 * du 13/10/2026). Ce tarif ne change donc plus. Partagé par le serveur
 * (`respond_extra_hours`) et l'écran du prestataire.
 */
export function tarifSuppFixe(m) {
  return Number(m?.extra_hours_appliquees) > 0 && Number(m?.extra_hours_tarif) > 0 ? Number(m.extra_hours_tarif) : null;
}

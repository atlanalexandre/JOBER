// ═══════════════════════════════════════════════════════════════════════════
// Annulation par le client : les frais de service sont-ils retenus ?
// ═══════════════════════════════════════════════════════════════════════════
//
// En principe, oui (CGPS art. 8.1) : ils rémunèrent la mise en relation, déjà
// effectuée. Deux cas font exception, où le client est remboursé de tout :
//
//   - la défaillance du prestataire (CGPS art. 8.2) : son retard au démarrage
//     dépasse le seuil, que `cancel_client` calcule (api/missions.js) ;
//   - PERSONNE N'A ÉTÉ TROUVÉ (décision D2 d'Alexandre, 14/10/2026). La
//     réservation payée est repartie en recherche — « open », quand la cascade
//     des candidats ou l'affectation par ALANE n'a trouvé personne — ou attend
//     un remplaçant — « needs_replacement », quand son prestataire s'est
//     désisté. La mise en relation n'a produit personne. À l'heure de début, la
//     tâche planifiée l'annule déjà et rend tout (api/cron-reset-monthly.js) ;
//     le client qui annulait lui-même avant cette heure se voyait, lui, retenir
//     ses frais.
// ═══════════════════════════════════════════════════════════════════════════

/** Statuts d'une réservation qu'aucun prestataire ne tient. */
export const STATUTS_SANS_PRESTATAIRE = ["open", "needs_replacement"];

/** Réservation PAYÉE que personne n'a reprise. */
export function sansPrestataireTrouve(mission) {
  return !!mission?.stripe_payment_intent && STATUTS_SANS_PRESTATAIRE.includes(mission?.status);
}

/**
 * Les frais de service sont-ils retenus sur l'annulation de ce client ?
 * `retardPrestataire` : le seuil de retard du prestataire est atteint.
 */
export function fraisRetenusAnnulationClient(mission, { retardPrestataire = false } = {}) {
  return !retardPrestataire && !sansPrestataireTrouve(mission);
}

/**
 * Le seuil de retard qui ouvre au client le droit d'annuler sans frais :
 * min(60 min, max(20 min, 25 % de la durée prévue)). Même règle que
 * `cancel_client` et que la déclaration d'absence d'une journée.
 */
export function seuilRetardMin(heures) {
  const dureeMin = Math.max(1, Number(heures) || 1) * 60;
  return Math.min(60, Math.max(20, Math.round(dureeMin * 0.25)));
}

/**
 * Le prestataire a-t-il signalé son arrivée À TEMPS, sans avoir démarré ?
 * (revue du 23/12/2026)
 *
 * C'est la situation du client absent — ou injoignable — à l'heure convenue.
 * Les CGPS (art. 8.1) disent : « Si le Client ne se présente pas, le montant
 * intégral de la prestation est dû au Prestataire. » Or le client pouvait
 * encore annuler de lui-même, ou répondre « personne n'est venu » : il était
 * remboursé — en entier, frais compris, dès le seuil de retard passé, puisque
 * le retard se mesurait à l'horloge sans regarder l'arrivée — et le
 * prestataire, venu pour rien, ne touchait rien.
 *
 * L'arrivée doit être prouvée (position sur place, ou identité confirmée par
 * le client) : un simple pointage ne suffit pas.
 *
 * Parole contre parole : c'est l'équipe qui tranche, par un litige, comme
 * quand le prestataire a confirmé la fin (décision du 30/09/2026). Une
 * arrivée signalée APRÈS le seuil reste une défaillance du prestataire : le
 * client garde le droit d'annuler sans frais.
 */
export function arriveeSignaleeATemps(m) {
  if (!m || m.status !== "assigned" || !m.arrived_at || m.started_at) return false;
  // La parole du prestataire ne suffit pas (demande du propriétaire du projet,
  // 23/12/2026) : un clic sur « Je suis arrivé » depuis chez lui ne doit pas
  // priver le client de son remboursement. L'arrivée ne compte que PROUVÉE :
  // téléphone constaté sur place au pointage, ou identité confirmée par le
  // client lui-même (« C'est bien elle »). Sinon, la règle d'avant s'applique.
  const prouvee = m.arrivee_localisation === "sur_place" || m.identite_statut === "confirmee";
  if (!prouvee) return false;
  const retard = Number(m.arrival_delay_minutes);
  return !(Number.isFinite(retard) && retard >= seuilRetardMin(m.hours));
}

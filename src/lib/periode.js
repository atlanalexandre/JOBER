// La période d'une prestation, telle qu'on l'affiche sur une carte
// (revue du 23/12/2026). Une série de six jours n'affichait que son premier
// jour — « 📅 2026-12-22 » — chez le prestataire comme chez le client : rien ne
// disait qu'il fallait revenir le lendemain.
//
// `date_debut` / `date_fin` sont des horodatages : on ne garde que le jour
// (CLAUDE.md, pièges connus).

const jourSeul = (v) => String(v || "").slice(0, 10);

/** Le dernier jour d'une prestation de plusieurs jours, ou null. */
export function dernierJour(m) {
  const debut = jourSeul(m?.date_debut || m?.date);
  const fin = jourSeul(m?.date_fin);
  return debut && fin && fin > debut ? fin : null;
}

/** « 22 déc. » */
export function jourCourt(j) {
  const d = new Date(`${jourSeul(j)}T12:00:00Z`);
  return isNaN(d.getTime()) ? String(j || "") : d.toLocaleDateString("fr-FR", { day: "numeric", month: "short", timeZone: "Europe/Paris" });
}

/**
 * Le libellé de la période : le jour seul, mis en forme par `formatJour`
 * (chaque écran garde le sien), ou « du 22 déc. au 27 déc. » pour une
 * prestation de plusieurs jours.
 */
export function libellePeriode(m, formatJour = (j) => j) {
  const fin = dernierJour(m);
  if (!fin) return formatJour(m?.date || jourSeul(m?.date_debut));
  return `du ${jourCourt(m?.date_debut || m?.date)} au ${jourCourt(fin)}`;
}

// Relance des litiges sans décision (demande du propriétaire du projet, 23/12/2026).
//
// Un litige gèle le versement jusqu'à la décision de l'équipe. Une fois une
// décision PROPOSÉE, tout est automatique : 48 h d'opposition, puis exécution.
// Mais rien n'obligeait à proposer : le client lit « réponse sous 72 h »,
// l'administration reçoit un e-mail à l'ouverture… et plus rien ensuite. Un
// litige oublié gardait l'argent bloqué sans limite.
//
// Une fois par jour (tâche « documents », 7 h UTC), l'administration reçoit la
// liste des litiges qui attendent une décision depuis plus de 48 h — ceux qui
// n'ont aucune proposition, et ceux dont la proposition a reçu une opposition
// (l'automatisme s'arrête alors : c'est à l'équipe de trancher). Au-delà des
// 72 h promises au client, le litige est signalé « en retard ».
//
// La relance ne tranche JAMAIS : c'est une décision d'argent entre deux
// personnes, qui reste humaine.
//
// Date d'ouverture : la base ne la portait pas. Elle est écrite dans `bo_logs`
// (action `litige_ouvert`) à l'ouverture — aucune colonne ajoutée. Pour un
// litige plus ancien, on retombe sur la fin prévue de la prestation, et
// l'e-mail le dit.

import { finPrestationMs } from "./_temps.js";
import { sendEmail, esc } from "./_email.js";

export const RELANCE_LITIGE_H = 48;
export const PROMESSE_LITIGE_H = 72;

/** Le litige attend-il une décision de l'équipe ? */
export function attendDecision(m) {
  if (!m || m.status !== "disputed") return false;
  return !m.resolution_proposee || Boolean(m.resolution_opposition_at);
}

/**
 * Les litiges à relancer, du plus ancien au plus récent.
 * @param missions   prestations `disputed`
 * @param ouvertures Map id → horodatage ISO d'ouverture (bo_logs)
 */
export function litigesARelancer(missions, ouvertures, nowMs = Date.now()) {
  const out = [];
  for (const m of missions || []) {
    if (!attendDecision(m)) continue;
    const ouvert = ouvertures?.get?.(m.id);
    const ouvertMs = ouvert ? Date.parse(ouvert) : NaN;
    const depuisMs = Number.isFinite(ouvertMs) ? ouvertMs : finPrestationMs({ ...m, started_at: null, actual_hours: null });
    if (!Number.isFinite(depuisMs)) {
      out.push({ m, heures: null, dateConnue: false, enRetard: true });
      continue;
    }
    const heures = Math.floor((nowMs - depuisMs) / 3600000);
    if (heures < RELANCE_LITIGE_H) continue;
    out.push({ m, heures, dateConnue: Number.isFinite(ouvertMs), enRetard: heures >= PROMESSE_LITIGE_H });
  }
  return out.sort((a, b) => (b.heures ?? Infinity) - (a.heures ?? Infinity));
}

export function emailRelance(liste) {
  const retard = liste.filter(x => x.enRetard).length;
  const sujet = retard
    ? `🔴 ${retard} litige(s) au-delà des 72 h promises — ${liste.length} en attente de décision`
    : `⚠️ ${liste.length} litige(s) en attente de décision depuis plus de 48 h`;
  const lignes = liste.map(({ m, heures, dateConnue, enRetard }) => {
    const age = heures === null ? "date inconnue"
      : `${Math.floor(heures / 24)} j ${heures % 24} h${dateConnue ? "" : " (depuis la fin de la prestation)"}`;
    const etat = m.resolution_opposition_at ? "opposition reçue — à trancher" : "aucune décision proposée";
    return `<li>${enRetard ? "🔴 " : ""}<strong>${esc(m.titre || m.metier || m.sector || "Prestation")}</strong> — `
      + `${esc(age)} — ${esc(etat)} — <code>${esc(m.id)}</code></li>`;
  }).join("");
  const html = `<p>Ces litiges gardent le paiement bloqué tant qu'aucune décision n'est prise. `
    + `Le client a reçu la promesse d'une réponse sous ${PROMESSE_LITIGE_H} h.</p><ul>${lignes}</ul>`
    + `<p>Back-office → Litiges : proposer une décision (elle s'exécute seule après 48 h sans opposition), `
    + `ou trancher directement.</p>`;
  return { sujet, html };
}

/**
 * La relance quotidienne. Ne lève jamais : un échec est journalisé, et la
 * relance repart le lendemain.
 */
export async function relancerLitiges({ supabaseUrl, headers, nowMs = Date.now() }) {
  try {
    const r = await fetch(`${supabaseUrl}/rest/v1/missions?status=eq.disputed`
      + "&select=id,status,titre,metier,sector,date,date_debut,date_fin,heure_debut,hours,resolution_proposee,resolution_opposition_at&limit=1000",
      { headers });
    const missions = await r.json().catch(() => null);
    if (!r.ok || !Array.isArray(missions)) throw new Error(`litiges illisibles (${r.status})`);
    if (missions.length === 0) return { relances: 0 };

    const ouvertures = new Map();
    const ids = missions.map(m => m.id);
    for (let i = 0; i < ids.length; i += 100) {
      const lr = await fetch(`${supabaseUrl}/rest/v1/bo_logs?action=eq.litige_ouvert`
        + `&target_id=in.(${ids.slice(i, i + 100).join(",")})&select=target_id,created_at&order=created_at.asc`, { headers });
      const logs = await lr.json().catch(() => null);
      if (!lr.ok || !Array.isArray(logs)) {
        console.error(`[litiges] dates d'ouverture illisibles (${lr.status}) — fin de prestation retenue.`);
        break;
      }
      for (const l of logs) if (!ouvertures.has(l.target_id)) ouvertures.set(l.target_id, l.created_at);
    }

    const liste = litigesARelancer(missions, ouvertures, nowMs);
    if (liste.length === 0) return { relances: 0 };
    const { sujet, html } = emailRelance(liste);
    const admin = process.env.ADMIN_EMAIL; // espaces significatifs : pas de nettoyage (CLAUDE.md 1.4)
    console.error(`[litiges] ${liste.length} litige(s) sans décision depuis plus de ${RELANCE_LITIGE_H} h`
      + ` (${liste.filter(x => x.enRetard).length} au-delà de ${PROMESSE_LITIGE_H} h) : ${liste.map(x => x.m.id).join(", ")}`);
    if (!admin) {
      console.error("[litiges] ADMIN_EMAIL absente — relance des litiges NON envoyée.");
      return { relances: liste.length, envoye: false };
    }
    const parti = await sendEmail({ to: admin, subject: sujet, html });
    if (parti !== true) console.error(`[litiges] relance NON envoyée (${parti}).`);
    return { relances: liste.length, envoye: parti === true };
  } catch (e) {
    console.error("[litiges] relance impossible :", e.message);
    return { relances: 0, erreur: true };
  }
}

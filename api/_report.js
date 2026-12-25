// Report de date d'une prestation par le client (décision du propriétaire du
// projet du 23/12/2026).
//
// Avant : pour changer de date, le client annulait — en perdant les frais de
// service — puis réservait à nouveau. Désormais, il peut demander UN report :
//   • d'une prestation acceptée et pas encore commencée ;
//   • plus de 24 h avant son début (en deçà, l'annulation tardive s'applique) ;
//   • vers une date à partir de demain, et au plus 30 jours après la date
//     initiale ;
//   • gratuit, et effectif seulement si le prestataire l'accepte. Sans réponse
//     avant l'échéance, la demande tombe et la prestation reste à sa date.
//
// Le prestataire est libre de refuser (CGPS art. 4 : il décide seul des
// prestations qu'il accepte). Le créneau proposé est vérifié contre ses autres
// prestations au moment où il accepte.

import { debutPrestationMs, dateDuJourFr } from "./_temps.js";
import { periodeDecalee } from "./_creneaux.js";

export const DELAI_MIN_REPORT_H = 24;
export const REPORT_MAX_JOURS = 30;
export const REPONSE_REPORT_H = 24;

const jourSeul = (v) => String(v || "").slice(0, 10);
const HEURE = /^([01]\d|2[0-3]):[0-5]\d$/;
const JOUR = /^\d{4}-\d{2}-\d{2}$/;

/** Premier jour de la prestation, « AAAA-MM-JJ ». */
export function premierJour(m) {
  return jourSeul(m?.date || m?.date_debut);
}

/** La demande en attente, ou null. */
export function reportEnAttente(m) {
  const r = m?.report_demande;
  return r && typeof r === "object" && r.date ? r : null;
}

/**
 * Pourquoi le client ne peut pas demander ce report — ou null s'il le peut.
 * @param m      la prestation (status, date, heure_debut, started_at, arrived_at, reports_faits, report_demande)
 * @param demande { date: "AAAA-MM-JJ", heure_debut?: "HH:MM" }
 */
export function refusReport(m, demande, nowMs = Date.now()) {
  if (!m || m.status !== "assigned") return "Seule une prestation acceptée par le prestataire peut être reportée.";
  if (m.started_at || m.arrived_at) return "La prestation a commencé : elle ne peut plus être reportée.";
  if ((Number(m.reports_faits) || 0) >= 1) return "Cette prestation a déjà été reportée une fois.";
  if (reportEnAttente(m)) return "Une demande de report attend déjà la réponse du prestataire.";
  const date = jourSeul(demande?.date);
  if (!JOUR.test(date)) return "Date invalide.";
  const heure = demande?.heure_debut ? String(demande.heure_debut).slice(0, 5) : String(m.heure_debut || "").slice(0, 5);
  if (!HEURE.test(heure)) return "Heure invalide.";
  const debutMs = debutPrestationMs(premierJour(m), m.heure_debut);
  if (debutMs === null) return "Horaire de la prestation illisible.";
  if (debutMs - nowMs < DELAI_MIN_REPORT_H * 3600000) {
    return "À moins de 24 h du début, la prestation ne peut plus être reportée : vous pouvez l'annuler, aux conditions d'annulation tardive.";
  }
  if (date === premierJour(m) && heure === String(m.heure_debut || "").slice(0, 5)) return "C'est déjà la date et l'heure prévues.";
  const demain = dateDuJourFr(nowMs + 86400000);
  if (date < demain) return "La nouvelle date doit être au plus tôt demain.";
  const limite = new Date(`${premierJour(m)}T12:00:00Z`);
  limite.setUTCDate(limite.getUTCDate() + REPORT_MAX_JOURS);
  if (date > limite.toISOString().slice(0, 10)) return `La nouvelle date doit être au plus tard ${REPORT_MAX_JOURS} jours après la date prévue.`;
  return null;
}

/**
 * La demande à enregistrer. L'échéance de réponse : 24 h, sans dépasser le
 * début de la prestation initiale — passé ce moment, il est trop tard pour
 * l'organiser autrement.
 */
export function demandeDeReport(m, demande, nowMs = Date.now()) {
  const heure = demande?.heure_debut ? String(demande.heure_debut).slice(0, 5) : String(m.heure_debut || "").slice(0, 5);
  const debutMs = debutPrestationMs(premierJour(m), m.heure_debut);
  const echeance = Math.min(nowMs + REPONSE_REPORT_H * 3600000, debutMs ?? Infinity);
  return {
    date: jourSeul(demande.date),
    heure_debut: heure,
    demande_le: new Date(nowMs).toISOString(),
    echeance: new Date(echeance).toISOString(),
  };
}

/** Les champs à écrire quand le prestataire accepte : date, heure, période. */
export function champsDuReport(m, r) {
  return {
    date: r.date,
    heure_debut: r.heure_debut,
    ...periodeDecalee(m, r.date),
    report_demande: null,
    reports_faits: (Number(m.reports_faits) || 0) + 1,
  };
}

/** La prestation, telle qu'elle serait une fois reportée — pour vérifier le créneau. */
export function prestationReportee(m, r) {
  return { ...m, date: r.date, heure_debut: r.heure_debut, ...periodeDecalee(m, r.date) };
}

/** La demande est-elle échue ? */
export function reportEchu(r, nowMs = Date.now()) {
  const e = Date.parse(r?.echeance || "");
  return Number.isFinite(e) && nowMs >= e;
}

/** « samedi 9 janvier à 09:00 » */
export function libelleReport(r) {
  const d = new Date(`${jourSeul(r?.date)}T12:00:00Z`);
  const jour = isNaN(d.getTime()) ? jourSeul(r?.date)
    : d.toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long", timeZone: "Europe/Paris" });
  return `${jour} à ${String(r?.heure_debut || "").slice(0, 5)}`;
}

/**
 * Lecture tolérante de `report_demande` / `reports_faits` : avant la migration,
 * une liste de colonnes qui les nomme fait échouer TOUTE la requête. Rend une
 * Map id → { report_demande, reports_faits }, vide si les colonnes manquent.
 */
export async function lireReports(ids, supabaseUrl, headers, contexte = "report") {
  const out = new Map();
  const liste = (ids || []).filter(Boolean);
  for (let i = 0; i < liste.length; i += 100) {
    try {
      const r = await fetch(`${supabaseUrl}/rest/v1/missions?id=in.(${liste.slice(i, i + 100).join(",")})&select=id,report_demande,reports_faits`, { headers });
      if (!r.ok) {
        const t = await r.text().catch(() => "");
        if (!/report_demande|reports_faits/.test(t)) console.error(`[${contexte}] reports illisibles (${r.status}).`);
        return out;
      }
      for (const l of await r.json()) out.set(l.id, { report_demande: l.report_demande || null, reports_faits: Number(l.reports_faits) || 0 });
    } catch (e) {
      console.error(`[${contexte}] reports illisibles :`, e.message);
      return out;
    }
  }
  return out;
}

/**
 * Demandes échues sans réponse : elles tombent, la prestation reste à sa date,
 * et le client le sait. Appelée par la tâche planifiée (toutes les 2 h). Ne
 * lève jamais ; avant la migration, ne fait rien.
 */
export async function expirerReports({ supabaseUrl, headers, notifier, nowMs = Date.now() }) {
  try {
    const r = await fetch(`${supabaseUrl}/rest/v1/missions?report_demande=not.is.null&status=eq.assigned`
      + "&select=id,client_id,date,date_debut,heure_debut,metier,titre,sector,report_demande&limit=500", { headers });
    if (!r.ok) {
      const t = await r.text().catch(() => "");
      if (!/report_demande/.test(t)) console.error(`[report] demandes illisibles (${r.status}).`);
      return { expirees: 0 };
    }
    let expirees = 0;
    for (const m of await r.json()) {
      if (!reportEchu(m.report_demande, nowMs)) continue;
      const w = await fetch(`${supabaseUrl}/rest/v1/missions?id=eq.${m.id}&report_demande=not.is.null`, {
        method: "PATCH", headers: { ...headers, "Prefer": "return=representation" },
        body: JSON.stringify({ report_demande: null }),
      });
      const wl = await w.json().catch(() => null);
      if (!w.ok || !Array.isArray(wl) || !wl.length) {
        if (!w.ok) console.error(`[report] ${m.id} : demande échue NON retirée (${w.status}).`);
        continue;
      }
      expirees++;
      await notifier({ user_id: m.client_id, type: "mission", ref_id: m.id,
        title: "📅 Report sans réponse",
        body: `Votre prestataire n'a pas répondu à temps à votre demande de report de « ${m.titre || m.metier || m.sector || "Prestation"} ». `
          + `La prestation reste prévue le ${libelleReport({ date: premierJour(m), heure_debut: m.heure_debut })}.` },
        supabaseUrl, headers).catch(e => console.error("[report] client non prévenu :", e?.message));
    }
    if (expirees) console.log(`[report] ${expirees} demande(s) de report échue(s) retirée(s).`);
    return { expirees };
  } catch (e) {
    console.error("[report] expiration impossible :", e.message);
    return { expirees: 0, erreur: true };
  }
}

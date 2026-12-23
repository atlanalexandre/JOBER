// Report de date par le client (décision du 23/12/2026).
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { refusReport, demandeDeReport, champsDuReport, reportEchu, libelleReport } from "../../../api/_report.js";

const NOW = Date.parse("2026-12-23T10:00:00Z"); // 11 h à Paris
const m = (x = {}) => ({ status: "assigned", date: "2026-12-28", heure_debut: "09:00", hours: 4, started_at: null, arrived_at: null, reports_faits: 0, report_demande: null, ...x });

describe("qui peut reporter, et vers quand", () => {
  it("accepté, pas commencé, plus de 24 h avant, dans les 30 jours : oui", () => {
    expect(refusReport(m(), { date: "2027-01-05" }, NOW)).toBe(null);
    expect(refusReport(m(), { date: "2027-01-27", heure_debut: "14:00" }, NOW)).toBe(null);
  });
  it("refusé : pas accepté, commencé, déjà reporté, demande en cours", () => {
    expect(refusReport(m({ status: "pending_acceptance" }), { date: "2027-01-05" }, NOW)).toMatch(/acceptée/);
    expect(refusReport(m({ arrived_at: "x" }), { date: "2027-01-05" }, NOW)).toMatch(/commencé/);
    expect(refusReport(m({ reports_faits: 1 }), { date: "2027-01-05" }, NOW)).toMatch(/déjà été reportée/);
    expect(refusReport(m({ report_demande: { date: "2027-01-02" } }), { date: "2027-01-05" }, NOW)).toMatch(/attend déjà/);
  });
  it("refusé à moins de 24 h du début", () => {
    expect(refusReport(m({ date: "2026-12-24" }), { date: "2027-01-05" }, NOW)).toMatch(/moins de 24 h/);
  });
  it("refusé : au-delà de 30 jours, avant demain, date ou heure invalides, même créneau", () => {
    expect(refusReport(m(), { date: "2027-01-28" }, NOW)).toMatch(/30 jours/);
    expect(refusReport(m(), { date: "2026-12-23" }, NOW)).toMatch(/demain/);
    expect(refusReport(m(), { date: "28/12/2026" }, NOW)).toMatch(/Date invalide/);
    expect(refusReport(m(), { date: "2027-01-05", heure_debut: "25:00" }, NOW)).toMatch(/Heure invalide/);
    expect(refusReport(m(), { date: "2026-12-28" }, NOW)).toMatch(/déjà la date/);
  });
  it("échéance de réponse : 24 h, sans dépasser le début initial", () => {
    expect(demandeDeReport(m(), { date: "2027-01-05" }, NOW).echeance).toBe("2026-12-24T10:00:00.000Z");
    const proche = demandeDeReport(m({ date: "2026-12-24", heure_debut: "12:00" }), { date: "2027-01-05" }, NOW);
    // Début à 25 h : la réponse est attendue au plus tard 24 h après la demande.
    expect(proche.echeance).toBe("2026-12-24T10:00:00.000Z");
    expect(reportEchu({ echeance: "2026-12-24T10:00:00.000Z" }, NOW)).toBe(false);
    expect(reportEchu({ echeance: "2026-12-23T09:00:00.000Z" }, NOW)).toBe(true);
  });
  it("accepté : date, heure et période décalées ; un report compté ; plus de demande", () => {
    const serie = m({ date: "2026-12-28", date_debut: "2026-12-28T00:00:00Z", date_fin: "2026-12-30T00:00:00Z" });
    const c = champsDuReport(serie, { date: "2027-01-04", heure_debut: "10:00" });
    expect(c).toMatchObject({ date: "2027-01-04", heure_debut: "10:00", date_debut: "2027-01-04T00:00:00Z", date_fin: "2027-01-06T00:00:00Z", report_demande: null, reports_faits: 1 });
    expect(libelleReport({ date: "2027-01-04", heure_debut: "10:00" })).toBe("lundi 4 janvier à 10:00");
  });
});

describe("branchements", () => {
  const api = readFileSync(new URL("../../../api/missions.js", import.meta.url), "utf8");
  it("écritures conditionnelles : une seule demande, un seul report", () => {
    expect(api).toContain("status=eq.assigned&started_at=is.null&report_demande=is.null&reports_faits=eq.0");
    expect(api).toContain("status=eq.assigned&started_at=is.null&report_demande=not.is.null");
  });
  it("le créneau du prestataire est vérifié à la demande et à l'acceptation", () => {
    expect(api.match(/checkPrestaireConflict\([^)]*prestationReportee/g)).toHaveLength(2);
  });
  it("aucun mouvement d'argent dans le report", () => {
    const i = api.indexOf('if (action === "demander_report" || action === "repondre_report")');
    const bloc = api.slice(i, api.indexOf('if (action === "declarer_absence")', i));
    expect(bloc).not.toMatch(/api\.stripe\.com|prepaid_balance/);
  });
});

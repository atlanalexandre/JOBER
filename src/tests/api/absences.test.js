// Absence d'une journée sur une prestation de plusieurs jours (23/12/2026).
import { describe, it, expect } from "vitest";
import { joursAbsents, estAbsent, joursAuQuota, seuilAbsenceMin, montantsAbsence, refusAbsence } from "../../../api/_absences.js";
import { montantsDeCloture } from "../../../api/_cloture.js";

// Deux semaines, 8 h par jour, 15 €/h : 14 × 120 € = 1 680 € de prestation,
// frais 14 × 2,90 € + 2 % = 74,20 €.
const serie = (x = {}) => ({
  status: "assigned", started_at: "2026-12-28T08:00:00Z", hours: 8, tarif_horaire: 15,
  date: "2026-12-28", date_debut: "2026-12-28", date_fin: "2027-01-10",
  montant_total: 1754.2, heures_perdues: 0, jours_absents: [], ...x,
});
const jours = Array.from({ length: 14 }, (_, i) => new Date(Date.UTC(2026, 11, 28 + i)).toISOString().slice(0, 10));

describe("journées absentes", () => {
  it("normalise : dates valides, sans doublon, triées", () => {
    const m = { jours_absents: [{ jour: "2026-12-31", par: "client", prix: 120 }, { jour: "2026-12-30" }, { jour: "2026-12-31" }, { jour: "n'importe quoi" }] };
    expect(joursAbsents(m).map(e => e.jour)).toEqual(["2026-12-30", "2026-12-31"]);
    expect(joursAbsents(m)[0].par).toBe("prestataire");
    expect(estAbsent(m, "2026-12-31")).toBe(true);
    expect(joursAbsents({})).toEqual([]);
  });
  it("le quota ne compte pas les journées absentes", () => {
    expect(joursAuQuota(serie({ jours_absents: [{ jour: "2026-12-30" }, { jour: "2027-01-03" }] }), 14)).toBe(12);
  });
  it("seuil du client : le quart de la durée, entre 20 et 60 minutes", () => {
    expect(seuilAbsenceMin(8)).toBe(60);
    expect(seuilAbsenceMin(2)).toBe(30);
    expect(seuilAbsenceMin(1)).toBe(20);
  });
});

describe("ce que rend une journée absente", () => {
  it("le prix de la journée et sa part des frais ; deux absences rendent autant", () => {
    const m = serie();
    const frais = montantsDeCloture(m).fraisService;
    expect(frais).toBe(74.2);
    const a1 = montantsAbsence(m, { jours: 14, fraisRetenus: frais });
    expect(a1).toEqual({ heures: 8, prix: 120, frais: 5.3 });
    // Après la première absence : heures perdues, frais rendus retirés du montant payé.
    const m2 = serie({ heures_perdues: 8, montant_total: 1754.2 - 5.3,
      jours_absents: [{ jour: "2026-12-30", prix: 120, frais: 5.3 }] });
    const a2 = montantsAbsence(m2, { jours: 14, fraisRetenus: montantsDeCloture(m2).fraisService });
    expect(a2.frais).toBe(5.3);
  });
  it("le compte tombe juste : rendu + versé + frais retenus = payé", () => {
    const m = serie({ heures_perdues: 16, montant_total: 1754.2 - 10.6,
      jours_absents: [{ jour: "2026-12-30", prix: 120, frais: 5.3 }, { jour: "2027-01-06", prix: 120, frais: 5.3 }] });
    const c = montantsDeCloture(m);
    expect(c.partPrestataire).toBe(12 * 120);
    expect(c.fraisService).toBe(63.6);
    const rendu = 2 * (120 + 5.3);
    expect(Math.round((rendu + c.partPrestataire + c.fraisService) * 100) / 100).toBe(1754.2);
  });
});

describe("qui peut déclarer quelle journée", () => {
  const base = { aujourdHui: "2026-12-30", joursDeLaSerie: jours, maintenant: Date.parse("2026-12-30T10:00:00Z"), debutDuJourMs: Date.parse("2026-12-30T08:00:00Z"), dejaEcourtee: false };
  it("le prestataire : aujourd'hui ou plus tard, jamais le premier jour ni une journée passée", () => {
    expect(refusAbsence(serie(), { ...base, role: "prestataire", jour: "2026-12-30" })).toBe(null);
    expect(refusAbsence(serie(), { ...base, role: "prestataire", jour: "2027-01-06" })).toBe(null);
    expect(refusAbsence(serie(), { ...base, role: "prestataire", jour: "2026-12-29" })).toMatch(/passée/);
    expect(refusAbsence(serie(), { ...base, role: "prestataire", jour: "2026-12-28", aujourdHui: "2026-12-28" })).toMatch(/premier jour/);
    expect(refusAbsence(serie(), { ...base, role: "prestataire", jour: "2027-02-01" })).toMatch(/ne fait pas partie/);
  });
  it("une série pas encore commencée, une seule journée, une journée déjà rendue ou écourtée : refusé", () => {
    expect(refusAbsence(serie({ started_at: null }), { ...base, role: "prestataire", jour: "2026-12-31" })).toMatch(/pas encore commencé/);
    expect(refusAbsence(serie(), { ...base, role: "prestataire", jour: "2026-12-28", joursDeLaSerie: ["2026-12-28"] })).toMatch(/plusieurs jours/);
    expect(refusAbsence(serie({ jours_absents: [{ jour: "2026-12-31" }] }), { ...base, role: "prestataire", jour: "2026-12-31" })).toMatch(/déjà signalée/);
    expect(refusAbsence(serie(), { ...base, role: "prestataire", jour: "2026-12-30", dejaEcourtee: true })).toMatch(/écourtée/);
    expect(refusAbsence(serie({ status: "completed" }), { ...base, role: "prestataire", jour: "2026-12-31" })).toMatch(/pas en cours/);
  });
  it("le client : le jour même seulement, passé le délai", () => {
    expect(refusAbsence(serie(), { ...base, role: "client", jour: "2026-12-30" })).toBe(null);
    expect(refusAbsence(serie(), { ...base, role: "client", jour: "2026-12-31" })).toMatch(/que la journée en cours/);
    expect(refusAbsence(serie(), { ...base, role: "client", jour: "2026-12-30", maintenant: Date.parse("2026-12-30T08:30:00Z") })).toMatch(/60 minutes/);
  });
});

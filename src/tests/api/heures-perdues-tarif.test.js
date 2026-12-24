import { describe, it, expect } from "vitest";
import { readFileSync as lireSource } from "node:fs";
import { montantsDeCloture as clotureHeuresPerdues } from "../../../api/_cloture.js";
// Relecture du 18/12/2026 : les heures perdues d'une interruption sont déduites
// au tarif de BASE, le même que celui du remboursement au client
// (`interrompre_journee`) — la déduction doit égaler ce qui a été rendu.
describe("heures perdues : déduction = remboursement", () => {
  it("au tarif de base, même sur une prestation prolongée à un autre tarif", () => {
    const m = { hours: 10, tarif_horaire: 15, extra_hours_appliquees: 2, extra_hours_tarif: 17, heures_perdues: 2, montant_total: 154 };
    const r = clotureHeuresPerdues(m);
    expect(r.deductions.valeurPerdue).toBe(30);
    expect(r.partPrestataire).toBe(124); // 8 × 15 + 2 × 17 − 2 × 15
  });
  it("le remboursement de l'interruption utilise le même tarif", () => {
    const src = lireSource(new URL("../../../api/missions.js", import.meta.url), "utf8");
    expect(src).toMatch(/const refundAmount = Math\.max\(0, Math\.round\(\(heuresPerduesAjoutees \* tarifHoraire \+ fraisRendus\) \* 100\) \/ 100\);/);
  });
});

// Relecture du 24/12/2026 : six défauts autour des journées non assurées.
import { describe, it, expect, vi, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { refusAbsence } from "../../../api/_absences.js";

const lire = (f) => readFileSync(new URL(`../../../api/${f}`, import.meta.url), "utf8");
const missions = lire("missions.js");
const debut = missions.indexOf('if (action === "declarer_absence")');
const bloc = missions.slice(debut, missions.indexOf('if (action === "cancel_in_progress")', debut));

describe("le client ne signale que pendant le créneau du jour", () => {
  const serie = { status: "assigned", started_at: "2026-12-28T08:00:00Z", hours: 6, jours_absents: [] };
  const jours = ["2026-12-28", "2026-12-29", "2026-12-30"];
  const base = { role: "client", jour: "2026-12-29", aujourdHui: "2026-12-29", joursDeLaSerie: jours, debutDuJourMs: Date.parse("2026-12-29T08:00:00Z") };
  it("pendant le créneau, après le seuil : oui", () => {
    expect(refusAbsence(serie, { ...base, maintenant: Date.parse("2026-12-29T09:30:00Z") })).toBe(null);
  });
  it("le soir, la journée faite : non — c'est un litige", () => {
    expect(refusAbsence(serie, { ...base, maintenant: Date.parse("2026-12-29T19:00:00Z") })).toMatch(/journée est terminée/);
  });
  it("fin confirmée par le prestataire : non", () => {
    expect(refusAbsence({ ...serie, validation_prestataire: true }, { ...base, maintenant: Date.parse("2026-12-29T09:30:00Z") })).toMatch(/confirmé la fin/);
  });
});

describe("déclaration : écritures et argent", () => {
  it("garde optimiste sur la ligne lue, et retour arrière seulement sur sa propre écriture", () => {
    expect(bloc).toContain("&heures_perdues=eq.${avant.heures_perdues}&montant_total=eq.${avant.montant_total}");
    expect(bloc).toContain("&heures_perdues=eq.${apres.heures_perdues}&montant_total=eq.${apres.montant_total}");
  });
  it("un recrédit du portefeuille refusé n'est pas pris pour un recrédit", () => {
    expect(bloc).toMatch(/if \(!await ecrireVerifie\([^)]*prepaid_balance/);
  });
  it("on annonce ce qui est parti, et le manque part en ticket", () => {
    expect(bloc).not.toContain("rendu || aRendre");
    expect(bloc).toContain("reste_a_rembourser");
    expect(bloc).toContain("[Interne] Journée non assurée");
  });
  it("le remboursement porte la part de frais déjà retirée du montant", () => {
    expect(bloc).toContain('"metadata[alane_frais_rendus]"');
  });
});

describe("litige après une journée non assurée : les frais ne sont pas retirés deux fois", () => {
  afterEach(() => vi.unstubAllGlobals());
  it("le « déjà rendu » exclut la part de frais déjà retirée de montant_total", async () => {
    const src = lire("_resolution.js");
    expect(src).toContain("total - centimesPropres - fraisDejaDeduits");
  });
});

describe("palier de cashback : mêmes jours quel que soit le chemin de clôture", () => {
  it("validation automatique et validation forcée excluent les journées non assurées", () => {
    // Le nombre est calculé à part depuis le 30/12/2026, pour servir aussi aux commandes du mois.
    expect(lire("cron-reset-monthly.js")).toMatch(/const joursAssures = joursAuQuota\([\s\S]{0,200}commandes_mois \|\| 0\) \+ joursAssures/);
    expect(lire("bo-action.js")).toMatch(/const joursAssures = joursAuQuota\([\s\S]{0,200}commandes_mois\|\|0\)\+joursAssures/);
  });
});

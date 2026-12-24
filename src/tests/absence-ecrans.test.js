// Les écrans proposent l'absence d'une journée (23/12/2026) : le prestataire la
// déclare depuis ses prestations, le client la signale depuis le suivi.
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
const lire = (f) => readFileSync(new URL(f, import.meta.url), "utf8");

describe("absence d'une journée : les écrans", () => {
  it("le prestataire : un bouton sur une série commencée, et la liste des journées non assurées", () => {
    const src = lire("../components/presta-screens.jsx");
    expect(src).toMatch(/action: "declarer_absence", mission_id: mission\.id, jour: choisi/);
    expect(src).toMatch(/startedAtMap\[m\.id\] && joursCouverts\(m\)\.length > 1/);
    expect(src).toMatch(/📅 Signaler une journée non assurée/);
  });
  it("le client : le signalement du jour, passé le délai, et les journées remboursées", () => {
    const src = lire("../components/client-screens.jsx");
    expect(src).toMatch(/action: "declarer_absence", mission_id: selected\.id, jour: aujourdHui/);
    expect(src).toMatch(/seuilAbsenceMin\(selected\.hours\)/);
    expect(src).toMatch(/Journées non assurées, remboursées/);
  });
  it("le serveur : l'action, la garde contre une double inscription, le quota", () => {
    const api = lire("../../api/missions.js");
    expect(api).toMatch(/action === "declarer_absence"/);
    expect(api).toMatch(/jours_absents=not\.cs\./);
    expect(api).toMatch(/joursAuQuota\(\{ jours_absents: await lireJoursAbsents\(mission_id, SUPABASE_URL, headers, "complete"\) \}, missionDayCount\)/);
  });
});

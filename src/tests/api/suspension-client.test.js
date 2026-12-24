// Suspension d'un client : ses réservations à venir (24/12/2026).
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
const src = readFileSync(new URL("../../../api/bo-action.js", import.meta.url), "utf8");
const bloc = src.slice(src.indexOf('if (action === "suspend")'), src.indexOf('if (action === "programmer_resiliation")'));
describe("suspendre un client", () => {
  it("lit ses réservations à venir, rembourse, annule, prévient le prestataire", () => {
    expect(bloc).toContain("missions?client_id=eq.${profileId}");
    expect(bloc).toContain('rembourserDepuisLeBO(m, "bo-action/suspend-client")');
    expect(bloc).toContain('title: "Prestation annulée par ALANE"');
  });
  it("ne touche pas à une réservation déjà commencée", () => {
    const i = bloc.indexOf("missions?client_id=eq.${profileId}");
    expect(bloc.slice(i)).toContain("if (m.started_at) { enCoursDemarrees.push(m.id); continue; }");
  });
});

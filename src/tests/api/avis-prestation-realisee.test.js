// Un avis ne porte que sur une prestation qui a eu lieu (revue du 24/12/2026).
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
const src = readFileSync(new URL("../../../api/missions.js", import.meta.url), "utf8");
const bloc = src.slice(src.indexOf('if (action === "submit_rating")'), src.indexOf('if (action === "mes_avis")'));
describe("submit_rating", () => {
  it("lit le démarrage de la prestation", () => {
    expect(bloc).toContain("select=client_id,prestataire_id,status,started_at");
  });
  it("refuse une prestation close sans avoir commencé (remboursée avant le début)", () => {
    expect(bloc).toContain('if (rm.status === "closed" && !rm.started_at)');
    expect(bloc.indexOf('rm.status === "closed" && !rm.started_at')).toBeLessThan(bloc.indexOf("v1/ratings`"));
  });
});

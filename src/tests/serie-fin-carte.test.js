// Série de plusieurs jours : la carte du prestataire n'annonce plus la fin après le
// premier jour (capture du 23/12/2026). Elle suit la règle du serveur, la fin du
// dernier jour, et remplace le minuteur du premier jour par « jour N sur M ».
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { finPrestationMs } from "../../api/_temps.js";

describe("série : fin le dernier jour", () => {
  it("la fin d'une série de quatre jours est celle du quatrième jour, pas du premier", () => {
    const m = { date: "2026-12-22", date_debut: "2026-12-22", date_fin: "2026-12-25", heure_debut: "07:00", hours: 6, started_at: "2026-12-22T06:00:00Z" };
    const fin = finPrestationMs({ ...m, started_at: null, actual_hours: null });
    expect(new Date(fin).toISOString()).toBe("2026-12-25T12:00:00.000Z");
  });
  it("la carte s'en sert, et n'affiche pas le minuteur du premier jour sur une série", () => {
    const src = readFileSync(new URL("../components/presta-screens.jsx", import.meta.url), "utf8");
    expect(src).toMatch(/const isPast {4}= serie \? \(!!finSerie && finSerie < renderNow\)/);
    expect(src).toMatch(/Série en cours — jour \$\{rang\} sur \$\{jours\.length\}/);
  });
});

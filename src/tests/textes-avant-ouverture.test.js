// Audit avant ouverture (18/12/2026) : trois formulations corrigées.
// - « main-d'œuvre » contredisait le positionnement d'ALANE (CGPS art. 4) ;
// - le quota compte des JOURS de prestation (CGPS art. 6, et le code) ;
// - « position #1 garantie » était une promesse que plusieurs Elite ne peuvent
//   pas tous tenir.
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { ABONNEMENTS_PRESTA as PLANS } from "../constants/plans.js";

const lire = (f) => readFileSync(new URL(f, import.meta.url), "utf8");
const ecrans = ["../components/auth.jsx", "../components/client-screens.jsx", "../components/presta-screens.jsx", "../components/ui.jsx", "../App.jsx"].map(lire).join("\n").split("\n").filter(l => !l.trim().startsWith("//")).join("\n");

describe("textes avant ouverture", () => {
  it("l'inscription client ne parle plus de main-d'œuvre", () => {
    expect(lire("../components/auth.jsx")).not.toMatch(/besoin de main-d'œuvre/);
  });
  it("le quota se dit en jours de prestation", () => {
    expect(ecrans).not.toMatch(/\d+ prestations\/mois gratuites|\$\{limit\} prestations\/mois|8 prestations gratuites|8 prestations le mois|\$\{limit\} prestation\$\{/);
    const textes = JSON.stringify(PLANS);
    expect(textes).not.toMatch(/\d prestations\/mois/);
    expect(textes).toMatch(/2 jours de prestation\/mois/);
  });
  it("aucune position « garantie »", () => {
    expect(JSON.stringify(PLANS)).not.toMatch(/garanti/i);
  });
});

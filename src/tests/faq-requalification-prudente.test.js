// FAQ client, réécrite le 21/12/2026 sur l'avis d'une avocate : aucune promesse de
// sécurité juridique contre la requalification. La présomption de non-salariat
// (art. L. 8221-6 du Code du travail) n'est pas une immunité ; ces textes pourraient
// être produits contre ALANE par un prestataire, un client ou l'URSSAF.
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";

const ecrans = ["client-screens.jsx", "presta-screens.jsx", "auth.jsx", "ui.jsx"]
  .map(f => readFileSync(new URL(`../components/${f}`, import.meta.url), "utf8")).join("\n")
  .split("\n").filter(l => !l.trim().startsWith("//")).join("\n");

describe("FAQ : pas de promesse contre la requalification", () => {
  it("plus aucune formule qui promet une protection", () => {
    expect(ecrans).not.toMatch(/sans risque juridique/i);
    expect(ecrans).not.toMatch(/vous protègent/i);
    expect(ecrans).not.toMatch(/protège contre une requalification/i);
    expect(ecrans).not.toMatch(/précisément conçu pour éviter/i);
    expect(ecrans).not.toMatch(/établit explicitement l'absence de lien de subordination/i);
  });
  it("la présomption est présentée comme réfragable, sans garantie d'ALANE", () => {
    expect(ecrans).toMatch(/peut toutefois être renversée/);
    expect(ecrans).toMatch(/ALANE ne garantit pas l'absence de ce risque/);
  });
  it("les réponses gardent leurs paragraphes et leurs puces", () => {
    expect(ecrans).toMatch(/paddingTop:12, whiteSpace:"pre-line" \}\}>\s*\{f\.a\}/);
  });
  it("pas de consigne de santé et de sécurité au client : c'est un indice de salariat (22/12/2026)", () => {
    expect(ecrans).not.toMatch(/conditions de santé et de sécurité de son intervention/);
  });
});


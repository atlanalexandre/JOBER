// Simulateurs de cotisations du prestataire (19/12/2026) : taux 2026 de
// l'URSSAF, selon l'activité déclarée, et ACRE à 25 % depuis le 1er juillet 2026.
// Ils affichaient 22 % partout, ou 12,3 % — le taux de la VENTE de
// marchandises — présenté comme celui des services, et une ACRE à 50 %.
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { TAUX_COTISATIONS, regimeDuMetier, tauxCotisations, pourcentage } from "../constants/plans.js";

describe("taux de cotisations", () => {
  it("taux 2026 publiés par l'URSSAF", () => {
    expect(tauxCotisations("services")).toBe(0.212);
    expect(tauxCotisations("liberal")).toBe(0.256);
    expect(tauxCotisations("services", true)).toBe(0.159);
    expect(tauxCotisations("liberal", true)).toBe(0.192);
    expect(tauxCotisations("inconnu")).toBe(0.212);
    expect(pourcentage(0.212)).toBe("21,2 %");
  });
  it("le régime proposé suit le métier, le prestataire peut le changer", () => {
    expect(regimeDuMetier("Professeur de yoga")).toBe("liberal");
    expect(regimeDuMetier("Formateur professionnel")).toBe("liberal");
    expect(regimeDuMetier("Interprète / Traducteur")).toBe("liberal");
    expect(regimeDuMetier("Femme/Valet de chambre")).toBe("services");
    expect(regimeDuMetier(undefined)).toBe("services");
    expect(Object.keys(TAUX_COTISATIONS)).toEqual(["services", "liberal"]);
  });
  it("plus aucun taux écrit en dur dans les écrans", () => {
    const ecrans = ["../components/auth.jsx", "../components/presta-screens.jsx"]
      .map(f => readFileSync(new URL(f, import.meta.url), "utf8")).join("\n");
    expect(ecrans).not.toMatch(/\* 0\.22\b|0\.11 : 0\.22|TAUX_URSSAF|BIC — Services \(12,3 %\)|\(22%\)/);
    expect(ecrans).not.toMatch(/45 jours<\/strong> suivant la création/);
  });
  it("le simulateur du profil suit le métier chargé après son premier affichage (20/12/2026)", () => {
    const src = readFileSync(new URL("../components/presta-screens.jsx", import.meta.url), "utf8");
    // Aucun simulateur ne fige le régime au premier affichage, quand le métier n'est pas encore lu.
    expect(src).not.toMatch(/useState\(regimeDuMetier\(/);
    expect(src).toMatch(/const regime = regimeChoisi \|\| regimeDuMetier\(metier\);/);
  });
  it("plus de « Taux 2024 » ni de seuil de franchise périmé (20/12/2026)", () => {
    const src = readFileSync(new URL("../components/presta-screens.jsx", import.meta.url), "utf8");
    expect(src).not.toMatch(/Taux 2024|36 800/);
    expect(src).toMatch(/Taux 2026 de l'URSSAF/);
    expect(src).toMatch(/37 500 €/);
  });
});


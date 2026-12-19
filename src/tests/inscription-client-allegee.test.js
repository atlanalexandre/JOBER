// Avis du 19/12/2026, point 3 : l'inscription client se fait en deux étapes,
// identité puis compte. L'étape « Vos besoins » (secteurs, fréquence, deux
// adresses) n'est plus demandée : la réservation demande l'adresse.
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
const src = readFileSync(new URL("../components/auth.jsx", import.meta.url), "utf8");
const flux = src.slice(src.indexOf("export function ClientRegisterFlow("));

describe("inscription client allégée", () => {
  it("deux étapes : identité, puis compte", () => {
    expect(flux).toMatch(/const ETAPES = \[1, 3\];/);
    expect(flux).toMatch(/Étape \{rang\}\/\{TOTAL\}/);
    expect(flux).toMatch(/onClick=\{derniere\?handleSubmit:handleNext\}/);
  });
  it("la réservation demande toujours l'adresse", () => {
    const cs = readFileSync(new URL("../components/client-screens.jsx", import.meta.url), "utf8");
    expect(cs).toMatch(/if\(!adresse\.trim\(\)\|\|!ville\.trim\(\)\)\{ setAdresseError\(true\); return; \}/);
  });
});

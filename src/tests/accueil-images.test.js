// Page d'accueil « plus conviviale » (05/12/2026) : le titre dit « et chez
// vous », et chaque écran montré par la démonstration existe bien dans
// public/ — une image manquante laisserait un cadre de téléphone vide.
import { describe, it, expect } from "vitest";
import { readFileSync, existsSync } from "node:fs";

const lire = (f) => readFileSync(new URL(f, import.meta.url), "utf8");
const app = lire("../App.jsx");
const sections = lire("../components/accueil-sections.jsx");
const indexHtml = lire("../../index.html");

describe("page d'accueil", () => {
  it("titre : pour votre entreprise ET chez vous, dans l'application comme dans la page de secours", () => {
    expect(app).toContain("pour votre entreprise et chez vous");
    expect(indexHtml).toContain("pour votre entreprise et chez vous");
    expect(app + indexHtml).not.toContain("entreprise ou chez vous");
  });

  it("chaque image de la démonstration existe dans public/", () => {
    const images = [...sections.matchAll(/image:"(\/accueil\/[^"]+)"/g)].map(m => m[1]);
    expect(images).toHaveLength(3);
    for (const i of images) expect(existsSync(new URL(`../../public${i}`, import.meta.url)), i).toBe(true);
  });

  it("sur téléphone, la présentation passe sous le bouton « Commencer »", () => {
    expect(app).toMatch(/\{large && presentation\}/);
    expect(app).toMatch(/\{!large && <div[^>]*>\{presentation\}<\/div>\}/);
  });
});

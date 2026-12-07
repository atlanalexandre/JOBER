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

describe("vignettes des secteurs", () => {
  it("chaque exemple de métier existe bien dans le catalogue de son secteur", async () => {
    const { EXEMPLES_SECTEURS } = await import("../constants/accueil.js");
    const { METIERS, SECTORS } = await import("../constants/data.js");
    for (const s of SECTORS) {
      expect(EXEMPLES_SECTEURS[s.id], s.id).toHaveLength(3);
      for (const m of EXEMPLES_SECTEURS[s.id]) expect(METIERS[s.id], `${s.id} : ${m}`).toContain(m);
    }
  });
});

describe("vocabulaire de la page de secours", () => {
  // « Extras » est le mot de l'intérim et de l'emploi d'appoint : un vocabulaire
  // d'employeur, à éviter depuis la directive plateformes (05/12/2026).
  it("ne parle pas d'« extras »", () => {
    expect(indexHtml).not.toMatch(/\bextras?\b/i);
  });
});

describe("photos des secteurs", () => {
  it("chaque photo existe, sans mention « Images d'illustration » (retirée le 05/12/2026)", () => {
    const photos = [...sections.matchAll(/src:"(\/accueil\/secteur-[^"]+)"/g)].map(m => m[1]);
    expect(photos).toHaveLength(7);
    for (const f of photos) expect(existsSync(new URL(`../../public${f}`, import.meta.url)), f).toBe(true);
    expect(sections).not.toContain("Images d'illustration.");
  });
});

describe("haut de page et libellés (05/12/2026)", () => {
  it("le carrousel de photos est en haut de la page, sur ordinateur comme sur téléphone", () => {
    expect(app).toContain("{!large && <div style={{ marginTop:18 }}><CarrouselAccueil large={false} /></div>}");
    expect(app).toContain("{large && <CarrouselAccueil large />}");
  });
  it("« Divers » et « Commercial » sont nommés pour le visiteur", () => {
    expect(sections).toContain('commercial:"Commerce et vente"');
    expect(sections).toContain('divers:"Sécurité, accueil et services"');
  });
});

describe("carrousel du haut de page", () => {
  it("change de photo toutes les 3 secondes, en commençant par les plus naturelles, sans le serveur ni l'agent de sécurité", () => {
    expect(sections).toContain("const DUREE_PHOTO_MS = 3000;");
    const ordre = sections.match(/ORDRE_CARROUSEL = \[([^\]]+)\]/)[1].split(",").map(x => x.trim().replace(/"/g, ""));
    expect(ordre.slice(0, 3)).toEqual(["hotellerie", "proprete", "distribution"]);
    expect(ordre).not.toContain("restauration");
    expect(ordre).not.toContain("divers");
  });
});

describe("étiquette de la grande photo", () => {
  it("le métier écrit sur la photo de grande distribution est celui qu'elle montre, et il existe au catalogue", async () => {
    expect(sections).toContain('const METIER_PHOTO = { distribution:"Employé de rayon" };');
    const { METIERS } = await import("../constants/data.js");
    expect(METIERS.distribution).toContain("Employé de rayon");
  });
});

describe("cadre principal de l'accueil", () => {
  // Recette du 07/12/2026 : le cadre masqué de l'accueil se retrouvait parfois
  // défilé (41 px à gauche, 52 px en haut) et le texte collait au bord.
  it("se remet en place dès qu'un défilement le décale", () => {
    expect(app).toContain("onScroll={(e) => { const c = e.currentTarget; if (c.scrollLeft || c.scrollTop) { c.scrollLeft = 0; c.scrollTop = 0; } }}");
  });
});

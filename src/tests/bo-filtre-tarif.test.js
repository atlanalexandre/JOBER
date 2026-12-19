// Back-office, 14/12/2026 : « toutes les femmes de chambre entre 12 et 14 €/h ».
// Le taux est celui du MÉTIER filtré : chaque entrée de `metiers_list` porte le
// sien, et `tarif_net` est celui du métier principal — qui prime sur son `tarifNet`.
import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";
import { tarifsDuProfil, tarifDansFourchette, lireMontantSaisi } from "../constants/data.js";

const multi = {
  role: "prestataire", secteur: "hotellerie", metier: "Femme de chambre", tarif_net: 13,
  metiers_list: [
    { sector: "hotellerie", metier: "Femme de chambre", tarifNet: 13 },
    { sector: "restauration", metier: "Plongeur", tarifNet: 11 },
  ],
};

describe("tarifsDuProfil", () => {
  it("rend le taux du métier filtré, pas celui d'un autre métier", () => {
    expect(tarifsDuProfil(multi, { metier: "Plongeur" })).toEqual([11]);
    expect(tarifsDuProfil(multi, { metier: "Femme de chambre" })).toEqual([13]);
  });
  it("sans filtre, rend les taux de tous ses métiers, sans doubler le principal", () => {
    expect(tarifsDuProfil(multi)).toEqual([13, 11]);
  });
  it("filtre aussi par secteur", () => {
    expect(tarifsDuProfil(multi, { secteur: "restauration" })).toEqual([11]);
  });
  it("profil ancien, sans metiers_list : retombe sur tarif_net", () => {
    expect(tarifsDuProfil({ metier: "Femme de chambre", secteur: "hotellerie", tarif_net: "12.5" }, { metier: "Femme de chambre" })).toEqual([12.5]);
  });
  it("le métier principal suit tarif_net, modifié au back-office sans toucher metiers_list (relecture du 16/12/2026)", () => {
    const corrige = { ...multi, tarif_net: 15 };
    expect(tarifsDuProfil(corrige, { metier: "Femme de chambre" })).toEqual([15]);
    expect(tarifsDuProfil(corrige, { metier: "Plongeur" }), "les autres métiers gardent leur taux").toEqual([11]);
    expect(tarifDansFourchette(corrige, "14", "16", { metier: "Femme de chambre" })).toBe(true);
    expect(tarifDansFourchette(corrige, "10", "13", { metier: "Femme de chambre" })).toBe(false);
    // Sans métier principal renseigné, le premier de la liste en tient lieu.
    expect(tarifsDuProfil({ tarif_net: 15, metiers_list: [{ metier: "Plongeur", tarifNet: 11 }] })).toEqual([15]);
  });
  it("tarif_net est le taux du PREMIER métier de la liste, pas forcément celui de `metier` (relecture du 17/12/2026)", () => {
    // Inscrite Femme de chambre, puis dossier : Plongeur en premier. Le dossier
    // recopie tarif_net depuis le premier métier et laisse `metier` inchangé.
    const reordonne = {
      role: "prestataire", secteur: "restauration", metier: "Femme de chambre", tarif_net: 11,
      metiers_list: [
        { sector: "restauration", metier: "Plongeur", tarifNet: 11 },
        { sector: "hotellerie", metier: "Femme de chambre", tarifNet: 13 },
      ],
    };
    expect(tarifsDuProfil(reordonne, { metier: "Femme de chambre" })).toEqual([13]);
    expect(tarifsDuProfil(reordonne, { metier: "Plongeur" })).toEqual([11]);
    expect(tarifDansFourchette(reordonne, "12", "14", { metier: "Femme de chambre" })).toBe(true);
  });
  it("un libellé en texte en tête de liste ne fait pas passer tarif_net au métier suivant (relecture du 18/12/2026)", () => {
    const mixte = { metier: "Plongeur", tarif_net: 11, metiers_list: ["Plongeur", { metier: "Femme de chambre", tarifNet: 13 }] };
    expect(tarifsDuProfil(mixte, { metier: "Femme de chambre" })).toEqual([13]);
    // Et le libellé en tête reçoit tarif_net, comme tout premier métier (relecture du 19/12/2026).
    expect(tarifsDuProfil(mixte, { metier: "Plongeur" })).toEqual([11]);
  });
  it("un profil ancien dont la liste n'a que des libellés garde son taux (relecture du 19/12/2026)", () => {
    const ancien = { metier: "Plongeur", tarif_net: 11, metiers_list: ["Plongeur"] };
    expect(tarifsDuProfil(ancien)).toEqual([11]);
    expect(tarifDansFourchette(ancien, "10", "12")).toBe(true);
  });
  it("un client, ou un taux absent, ne rend rien", () => {
    expect(tarifsDuProfil({ role: "client" })).toEqual([]);
    expect(tarifsDuProfil({ metiers_list: [{ metier: "Femme de chambre" }] })).toEqual([]);
  });
});

describe("tarifDansFourchette", () => {
  const f = { metier: "Femme de chambre" };
  it("bornes incluses, saisie à la française", () => {
    expect(tarifDansFourchette(multi, "12", "14", f)).toBe(true);
    expect(tarifDansFourchette(multi, "13", "13", f)).toBe(true);
    expect(tarifDansFourchette(multi, "13,5", "", f)).toBe(false);
  });
  it("le taux d'un autre métier ne fait pas entrer le prestataire", () => {
    // Plongeur à 11 €/h : il ne doit pas sortir parmi les femmes de chambre à 10–12 €/h.
    expect(tarifDansFourchette(multi, "10", "12", f)).toBe(false);
  });
  it("sans borne, tout le monde passe ; avec une borne, un client ne passe pas", () => {
    expect(tarifDansFourchette({ role: "client" }, "", "")).toBe(true);
    expect(tarifDansFourchette({ role: "client" }, "", "20")).toBe(false);
  });
  it("une saisie illisible est ignorée", () => {
    expect(lireMontantSaisi("abc")).toBe(null);
    expect(lireMontantSaisi(" 12,50 ")).toBe(12.5);
    expect(tarifDansFourchette(multi, "abc", "", f)).toBe(true);
  });
});

describe("passer au filtre « Clients »", () => {
  const src = readFileSync(new URL("../components/backoffice.jsx", import.meta.url), "utf8");
  it("efface les filtres réservés aux prestataires, masqués pour les clients (relecture du 16/12/2026)", () => {
    const bloc = src.slice(src.indexOf("setRoleFilter(val);"), src.indexOf("setRoleFilter(val);") + 600);
    for (const remise of ['setSecteurFilter("all")', 'setMetierFilter("all")', 'setDossierFilter("all")', 'setTarifMin("")', 'setTarifMax("")']) {
      expect(bloc).toContain(remise);
    }
  });
});

describe("le dossier du prestataire", () => {
  const src = readFileSync(new URL("../components/presta-screens.jsx", import.meta.url), "utf8");
  it("met le métier principal ET son taux à jour depuis le premier métier, comme l'inscription (relecture du 18/12/2026)", () => {
    expect(src).toMatch(/metier: metiers\[0\]\?\.metier \|\| existingMeta\.metier/);
    expect(src).toMatch(/tarif_net: metiers\[0\]\?\.tarifNet \|\| existingMeta\.tarif_net/);
  });
});

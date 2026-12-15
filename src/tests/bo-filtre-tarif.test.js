// Back-office, 14/12/2026 : « toutes les femmes de chambre entre 12 et 14 €/h ».
// Le taux est celui du MÉTIER filtré : chaque entrée de `metiers_list` porte le
// sien, et `tarif_net` n'est que celui du premier métier.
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

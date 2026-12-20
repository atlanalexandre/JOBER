// Avis du 19/12/2026, point 5 : les particuliers voient des prix TTC. Ce que le
// client paie est exactement le montant affiché, aucune TVA n'est ajoutée.
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { definirTypeCompte, mentionTaxe } from "../constants/plans.js";

describe("mention de taxe", () => {
  it("TTC pour un particulier ou un visiteur, HT pour un professionnel", () => {
    definirTypeCompte(undefined); expect(mentionTaxe()).toBe("TTC");
    definirTypeCompte("particulier"); expect(mentionTaxe()).toBe("TTC");
    definirTypeCompte("professionnel"); expect(mentionTaxe()).toBe("HT");
    definirTypeCompte("entreprise"); expect(mentionTaxe()).toBe("HT");
    definirTypeCompte(null); expect(mentionTaxe()).toBe("TTC");
  });
  it("les écrans du client n'écrivent plus « HT » en dur, ni une TVA qui s'ajouterait", () => {
    const src = readFileSync(new URL("../components/client-screens.jsx", import.meta.url), "utf8")
      .split("\n").filter(l => !l.trim().startsWith("//")).join("\n");
    expect(src).not.toMatch(/ HT\/h|€ HT[`<"]|Prix HT|TVA 20% selon votre statut/);
    expect(src).not.toMatch(/\+2€ HT\/h/);
  });
  it("la note sous les tarifs annonce les frais de service, sans promettre que le tarif est le total (20/12/2026)", () => {
    const src = readFileSync(new URL("../components/client-screens.jsx", import.meta.url), "utf8");
    expect(src).not.toMatch(/le montant affiché est celui que vous payez/);
    expect(src).toMatch(/Les frais de service s'ajoutent au tarif horaire : ils sont affichés avant le paiement\./);
  });
});

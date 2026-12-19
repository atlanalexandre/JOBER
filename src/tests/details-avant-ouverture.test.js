// Avis du 19/12/2026, points 6 et 7 : cartes des formules sans ligne en double,
// formulaire de carte en français et dans la police du site, « Nouveau sur
// ALANE » au lieu de cinq étoiles vides, adresse e-mail longue qui passe à la ligne.
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { ABONNEMENTS_PRESTA } from "../constants/plans.js";
const lire = (f) => readFileSync(new URL(f, import.meta.url), "utf8");

describe("détails avant ouverture", () => {
  it("la carte Gratuite n'annonce plus un quota verrouillé, la carte Elite ne se répète plus", () => {
    const free = ABONNEMENTS_PRESTA.find(p => p.id === "free");
    const elite = ABONNEMENTS_PRESTA.find(p => p.id === "elite");
    expect(free.locked.join(" ")).not.toMatch(/jours de prestation/);
    expect(elite.features.filter(f => /en tête des résultats/.test(f))).toHaveLength(1);
  });
  it("le formulaire de carte Stripe est en français, dans la police du site", () => {
    const p = lire("../components/payment.jsx");
    expect(p).toMatch(/locale: "fr"/);
    expect(p).toMatch(/fonts: \[\{ cssSrc: "https:\/\/fonts\.googleapis\.com/);
    expect(p).not.toMatch(/fontFamily: "inherit"/);
  });
  it("sans note, « Nouveau sur ALANE » ; l'adresse e-mail passe à la ligne", () => {
    expect(lire("../components/ui.jsx")).toMatch(/Nouveau sur ALANE/);
    expect(lire("../App.jsx")).toMatch(/overflowWrap:"anywhere" \}\}>\{userEmail/);
  });
});

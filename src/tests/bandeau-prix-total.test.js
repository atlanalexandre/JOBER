// Le bandeau et les textes côté client ne promettent plus « prix affiché = prix réel »
// (décision du 21/12/2026) : la liste montre un tarif horaire, auquel la réservation
// ajoute les frais de service. Seul le total affiché avant le paiement est le prix payé.
// Les écrans d'abonnement des prestataires gardent la formule : là, elle est vraie.
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";

const lire = (f) => readFileSync(new URL(f, import.meta.url), "utf8");

describe("prix total affiché avant paiement", () => {
  it("le bandeau de chaque page", () => {
    const app = lire("../App.jsx");
    // Version courte (décision du 21/12/2026) : la longue passait sur deux lignes sur téléphone.
    expect(app).toMatch(/>ALANE · Prix total affiché avant paiement</);
    expect(app).not.toMatch(/Prix affiché = Prix réel|prix affiché = prix réel/i);
  });
  it("la connexion client et le conseil de réservation", () => {
    expect(lire("../components/auth.jsx")).not.toMatch(/le prix affiché est le vrai prix/);
    expect(lire("../components/ui.jsx")).not.toMatch(/Le prix affiché est le prix réel/);
  });
  it("la page d'accueil et le message de parrainage (22/12/2026)", () => {
    const accueil = lire("../components/accueil-sections.jsx");
    expect(accueil).not.toMatch(/Prix affiché = prix payé|nous affichons le vrai prix/);
    expect(accueil).toMatch(/titre="Prix total affiché avant paiement"/);
    expect(lire("../components/client-screens.jsx")).not.toMatch(/le prix affiché est le prix payé/);
  });
});


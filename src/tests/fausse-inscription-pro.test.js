// Une fausse inscription client (ClientOnboarding, /onboarding/client) demandait e-mail,
// mot de passe, société et adresse de facturation, affichait « Créer mon compte »… et
// n'enregistrait rien. Supprimée le 22/12/2026 ; « Comment ça marche » mène à la vraie
// inscription.
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { SCREEN_TO_PATH, PUBLIC_SCREENS } from "../lib/routes.js";

describe("fausse inscription client supprimée", () => {
  it("ni écran, ni adresse", () => {
    expect(SCREEN_TO_PATH.client_onboarding).toBeUndefined();
    expect(PUBLIC_SCREENS.has("client_onboarding")).toBe(false);
    const src = ["../App.jsx", "../components/client-screens.jsx"].map(f => readFileSync(new URL(f, import.meta.url), "utf8")).join("\n");
    expect(src).not.toMatch(/function ClientOnboarding|<ClientOnboarding/);
    expect(src).toMatch(/screen==="how_client"\s+&& <HowItWorksScreen role="client" onNext=\{\(\)=>setScreen\("auth_client"\)\}/);
  });
});

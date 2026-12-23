// Adresse de facturation proposée au client après sa première réservation
// (demande d'Alexandre du 21/12/2026).
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { adresseAProposer, adresseComplete } from "../lib/adresse-facturation.js";

const payee = (x = {}) => ({ stripe_payment_intent: "pi_1", adresse: "10 rue de Rivoli", ville: "Paris", tiers_declaration: null, ...x });

describe("adresse à proposer", () => {
  it("rien si le profil a déjà une rue", () => {
    expect(adresseAProposer({ adresse: "5 rue de Lyon" }, [payee()])).toBe(null);
  });
  it("rien avant la première réservation payée", () => {
    expect(adresseAProposer({}, [])).toBe(null);
    expect(adresseAProposer({}, [payee({ stripe_payment_intent: null })])).toBe(null);
  });
  it("pré-remplie avec la réservation la plus récente, le code postal du profil s'il en a un", () => {
    expect(adresseAProposer({ code_postal: "75001" }, [payee(), payee({ adresse: "ancienne" })]))
      .toEqual({ adresse: "10 rue de Rivoli", codePostal: "75001", ville: "Paris" });
  });
  it("jamais l'adresse d'une prestation chez un tiers ; « dans mon entreprise » compte", () => {
    const tiers = payee({ adresse: "1 avenue du Client Final", ville: "Lyon", tiers_declaration: { lieu: "client" } });
    expect(adresseAProposer({}, [tiers])).toEqual({ adresse: "", codePostal: "", ville: "" });
    expect(adresseAProposer({}, [tiers, payee()]).adresse).toBe("10 rue de Rivoli");
    expect(adresseAProposer({}, [payee({ tiers_declaration: { lieu: "etablissement_propre" } })]).adresse).toBe("10 rue de Rivoli");
  });
  it("adresse complète : rue, code postal à cinq chiffres, ville", () => {
    expect(adresseComplete({ adresse: "10 rue de Rivoli", codePostal: "75001", ville: "Paris" })).toBe(true);
    expect(adresseComplete({ adresse: "10 rue de Rivoli", codePostal: "7500", ville: "Paris" })).toBe(false);
    expect(adresseComplete({ adresse: "", codePostal: "75001", ville: "Paris" })).toBe(false);
  });
  it("l'accueil du client affiche la proposition", () => {
    const src = readFileSync(new URL("../components/client-screens.jsx", import.meta.url), "utf8");
    expect(src).toMatch(/<PropositionAdresseFacturation \/>/);
    expect(src).toMatch(/adresseAProposer\(/);
  });
});

describe("réglages du client : l'adresse vient du profil", () => {
  it("lue dans profiles, que lit la facture, et non seulement dans user_metadata (22/12/2026)", () => {
    const src = readFileSync(new URL("../components/client-screens.jsx", import.meta.url), "utf8");
    expect(src).toMatch(/select\("prenom,nom,rib,adresse,code_postal,ville"\)/);
    // Champ par champ : un champ vide du profil ne vide pas celui lu dans le compte (23/12/2026).
    expect(src).toMatch(/if\(p\.adresse\) setCpAdresse\(p\.adresse\);/);
    expect(src).toMatch(/if\(p\.code_postal\) setCpCodePostal\(p\.code_postal\);/);
    expect(src).not.toMatch(/setCpAdresse\(p\.adresse\|\|""\)/);
  });
});

describe("réservation chez un tiers : l'adresse de facturation est exigée si le profil n'en a pas", () => {
  it("le formulaire la demande, la bloque tant qu'elle est incomplète, et l'enregistre avant le paiement (22/12/2026)", () => {
    const src = readFileSync(new URL("../components/client-screens.jsx", import.meta.url), "utf8");
    expect(src).toMatch(/const besoinAdresseFact = estPro && chezTiers === true && !!adresseProfil && !adresseProfil\.adresse\.trim\(\);/);
    expect(src).toMatch(/\(!besoinAdresseFact \|\| adresseComplete\(adresseFact\)\)/);
    expect(src).toMatch(/if \(besoinAdresseFact && !\(await enregistrerAdresseFacturation\(\)\)\) return; onNavigate\("stripe_pay"/);
  });
});

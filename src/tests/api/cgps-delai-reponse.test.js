// Les CGPS promettaient un refus « sans délai imposé », alors que chaque
// proposition expire (api/_paiement.js, DELAI_REPONSE_MIN). Un contrat qui
// contredit le fonctionnement réel est exactement ce que relève un juge saisi
// d'une demande de requalification (directive plateformes, 02/12/2026).
// Ce test garde le texte et le code alignés.
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { CGPS } from "../../constants/cgps.js";
import { DELAI_REPONSE_MIN } from "../../../api/_paiement.js";

const texte = CGPS.sections.map(s => s.text).join("\n");
const faq = readFileSync(new URL("../../components/client-screens.jsx", import.meta.url), "utf8");

describe("CGPS : délai de réponse du prestataire", () => {
  it("ne promet plus l'absence de délai", () => {
    expect(texte).not.toMatch(/sans délai imposé/);
    expect(faq).not.toMatch(/sans délai imposé/);
  });

  it("annonce les délais réellement appliqués par le serveur", () => {
    expect(DELAI_REPONSE_MIN).toEqual({ urgent: 20, memeJour: 60, standard: 240 });
    expect(texte).toMatch(/vingt minutes pour une Prestation urgente, une heure pour une Prestation prévue le jour même, quatre heures dans les autres cas/);
  });

  it("dit qu'une absence de réponse ne pénalise pas le prestataire", () => {
    expect(texte).toMatch(/l'absence de réponse vaut simple refus, sans aucune conséquence pour le Prestataire/);
  });
});

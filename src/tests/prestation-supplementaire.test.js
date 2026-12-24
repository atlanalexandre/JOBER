// « Heures supplémentaires » est le vocabulaire du salariat (Code du travail). Tout texte
// lu par un client ou un prestataire dit « prestation supplémentaire » (22/12/2026).
// Les commentaires, journaux et noms internes (`heures_supp`, `extra_hours_*`) ne sont
// pas visés : ils ne quittent pas le serveur.
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";

const fichiers = ["../components/client-screens.jsx", "../components/presta-screens.jsx",
  "../../api/missions.js", "../../api/_heures_supp.js", "../../api/_rattrapage_heures_supp.js",
  "../../api/bo-action.js", "../../api/invoice.js", "../../api/_journal_comptable.js", "../../api/stripe-intent.js"];

describe("prestation supplémentaire, jamais heures supplémentaires", () => {
  it("dans les textes affichés, notifiés ou envoyés", () => {
    for (const f of fichiers) {
      const lignes = readFileSync(new URL(f, import.meta.url), "utf8").split("\n")
        .filter(l => !/^\s*(\/\/|\*|\/\*|\{\/\*)/.test(l))
        .filter(l => !/console\.(error|log|warn)/.test(l));
      // « 2 h supplémentaires », « ${eh}h supplémentaire » : même vocabulaire, écrit
      // avec un nombre (relevé sur la facture et la demande de prolongation, 23/12/2026).
      const fautives = lignes.filter(l => /["'`>][^"'`<]*[Hh]eures? suppl[ée]mentaires?/.test(l) || /heures supp\./.test(l)
        || /(\bh|\}h?|\})(<\/strong>)?\s+suppl[ée]mentaires?\b/.test(l) || /dureeTexte\([^)]*\)\}\s+suppl/.test(l));
      expect(fautives, f).toEqual([]);
    }
  });
});

describe("prestation commencée : pas de bouton d'annulation voué à l'échec", () => {
  const presta = readFileSync(new URL("../components/presta-screens.jsx", import.meta.url), "utf8");
  it("le bouton « Annuler la prestation » est masqué dès le démarrage ou le 2e jour d'une série", () => {
    const i = presta.indexOf("✕ Annuler la prestation");
    const avant = presta.slice(Math.max(0, i - 1800), i);
    expect(avant).toMatch(/!\(startedAtMap\[m\.id\] \|\| \(nombreDeJours\(m\) > 1 && dateDuJourFr\(\) >/);
    expect(presta).toContain("ce que vous avez déjà fait vous reste dû");
  });
  it("le compteur du mois parle de jours, comme son titre", () => {
    expect(presta).not.toMatch(/Plus que \{remaining\} prestation/);
    expect(presta).toMatch(/Plus que \{remaining\} jour/);
  });
});

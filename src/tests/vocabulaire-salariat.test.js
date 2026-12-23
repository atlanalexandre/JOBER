// Vocabulaire du salariat dans ce que lisent les utilisateurs (relecture du 22/12/2026,
// après les remarques de l'avocate). Une plateforme est jugée sur son fonctionnement
// réel, et ses propres textes peuvent être produits contre elle : une menace de
// sanction, un « pointage », un « poste » ou une « mission » sont autant d'indices
// de subordination. Les noms internes et les commentaires ne sont pas visés.
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";

const lire = (f) => readFileSync(new URL(f, import.meta.url), "utf8")
  .split("\n").filter(l => !/^\s*(\/\/|\*|\/\*|\{\/\*)/.test(l) && !/console\.(error|log|warn)/.test(l)).join("\n");
const textes = ["../components/client-screens.jsx", "../components/presta-screens.jsx", "../../api/cron-reset-monthly.js",
  "../../api/support.js", "../../api/missions.js", "../../api/invoice.js"].map(lire).join("\n");

describe("pas de vocabulaire du salariat", () => {
  it("aucune menace de sanction d'un retard, aucune consigne d'arriver en avance", () => {
    expect(textes).not.toMatch(/impacte votre note|limiter votre accès aux prochaines prestations/);
    expect(textes).not.toMatch(/au moins 10 minutes avant l'heure de début/);
    expect(textes).not.toMatch(/avertissement, exclusion/);
  });
  it("ni pointage, ni poste, ni mission, ni candidats", () => {
    expect(textes).not.toMatch(/Pointage manquant|oublié de pointer|fenêtre de pointage est expirée/);
    expect(textes).not.toMatch(/💼 Poste/);
    expect(textes).not.toMatch(/DÉTAILS DE LA MISSION|Mission ALANE|"Mission"\)|pour votre mission|Mission introuvable/);
    expect(textes).not.toMatch(/label:"Candidats"|candidature\$\{candidatures|candidature\{accepted/);
  });
});

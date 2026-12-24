// Une série affichait son seul premier jour sur les cartes (revue du 23/12/2026).
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { libellePeriode, dernierJour, jourCourt } from "../lib/periode.js";

describe("période d'une prestation", () => {
  it("un jour : le jour seul, dans le format de l'écran", () => {
    expect(libellePeriode({ date: "2026-12-22" })).toBe("2026-12-22");
    expect(libellePeriode({ date: "2026-12-22", date_debut: "2026-12-22 00:00:00+00", date_fin: "2026-12-22 00:00:00+00" }, (d) => `[${d}]`)).toBe("[2026-12-22]");
  });
  it("plusieurs jours : du premier au dernier, horodatages compris", () => {
    const m = { date: "2026-12-22", date_debut: "2026-12-22T00:00:00+00:00", date_fin: "2026-12-27 00:00:00+00" };
    expect(dernierJour(m)).toBe("2026-12-27");
    expect(libellePeriode(m)).toBe("du 22 déc. au 27 déc.");
    expect(libellePeriode({ date: null, date_debut: "2026-12-30T00:00:00Z", date_fin: "2027-01-03T00:00:00Z" })).toBe("du 30 déc. au 3 janv.");
  });
  it("valeur illisible : rendue telle quelle, jamais « Invalid Date »", () => {
    expect(jourCourt("n'importe quoi")).toBe("n'importe quoi");
  });
  it("les cartes du prestataire et du client s'en servent", () => {
    const presta = readFileSync(new URL("../components/presta-screens.jsx", import.meta.url), "utf8");
    const client = readFileSync(new URL("../components/client-screens.jsx", import.meta.url), "utf8");
    expect(presta).not.toMatch(/📅 \{m\.date\}/);
    expect(presta.match(/📅 \{libellePeriode\(m\)\}/g)).toHaveLength(5);
    expect(client).toContain("📅 {libellePeriode(selected, formatDateFr)}");
    expect(client).toContain("{libellePeriode(m, fmtDate)}");
    expect(client).toContain("(m.date || m.date_debut) ? libellePeriode(m, fmtDate) : null");
  });
});

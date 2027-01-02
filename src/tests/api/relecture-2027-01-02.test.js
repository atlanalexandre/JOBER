// Défauts trouvés à la relecture du 02/01/2027, sur les correctifs du 01/01.
import { describe, it, expect, vi, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { reductionReelle, montantCharge } from "../../../api/_cashback.js";
import { retenueLeveeApresControle } from "../../../api/cron-reset-monthly.js";

const rep = (corps, status = 200) => ({ ok: status < 300, status, json: async () => corps, text: async () => "" });
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("cashback : carte et réduction ne dépassent jamais le prix", () => {
  it("prix baissé après la préparation : la réduction couvre le reste, pas le prix entier", () => {
    // Préparé à 50 € avec 30 € de réduction, carte débitée de 20 €, prix ramené à 25 €.
    const r = reductionReelle({ montant_total: 25, cashback_applique: 0 }, "30", 20);
    expect(r).toBe(5);
    // La carte reste remboursable de ce qu'elle a payé.
    expect(montantCharge({ montant_total: 25, cashback_applique: r })).toBe(20);
  });
  it("carte déjà au-dessus du nouveau prix : rien n'est pris sur le solde", () => {
    expect(reductionReelle({ montant_total: 25, cashback_applique: 0 }, "30", 70)).toBeNull();
  });
  it("cas ordinaire : la réduction du paiement", () => {
    expect(reductionReelle({ montant_total: 100, cashback_applique: 0 }, "30", 70)).toBe(30);
  });
  it("le webhook passe ce que la carte a payé", () => {
    const src = readFileSync(new URL("../../../api/stripe-webhook.js", import.meta.url), "utf8");
    expect(src).toMatch(/alignerReductionSurPaiement\(patchedRows\[0\],[\s\S]{0,300}intent\.amount_received \|\| intent\.amount/);
  });
});

describe("levée de retenue : un second clic n'annule pas la levée réussie", () => {
  const avec = (l) => { vi.stubGlobal("fetch", vi.fn(async () => rep(l.map(action => ({ action }))))); };
  it("levée réussie puis second clic sans effet : la levée compte", async () => {
    avec(["lever_retenue_sans_effet", "lever_retenue", "lever_retenue", "retenue_paiement_rembourse"]);
    expect(await retenueLeveeApresControle("m1", "https://x", {})).toBe(true);
  });
  it("seule levée, restée sans effet : ne compte pas", async () => {
    avec(["lever_retenue_sans_effet", "lever_retenue", "retenue_paiement_rembourse"]);
    expect(await retenueLeveeApresControle("m1", "https://x", {})).toBe(false);
  });
  it("retenue posée après la levée : ne compte pas", async () => {
    avec(["retenue_paiement_rembourse", "lever_retenue", "retenue_paiement_rembourse"]);
    expect(await retenueLeveeApresControle("m1", "https://x", {})).toBe(false);
  });
  it("levée valable après une retenue : compte", async () => {
    avec(["lever_retenue", "retenue_paiement_rembourse"]);
    expect(await retenueLeveeApresControle("m1", "https://x", {})).toBe(true);
  });
});

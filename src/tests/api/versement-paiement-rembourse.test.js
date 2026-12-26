// Versement retenu sur un paiement remboursé hors d'ALANE (24/12/2026).
import { describe, it, expect, vi, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { paiementRembourseEnEntier } from "../../../api/_virement.js";

const rep = (status, corps) => ({ ok: status < 300, status, json: async () => corps });
afterEach(() => vi.unstubAllGlobals());

describe("paiementRembourseEnEntier", () => {
  it("remboursé en entier : oui", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => rep(200, { amount_received: 2020, latest_charge: { refunded: true, amount_refunded: 2020 } })));
    expect(await paiementRembourseEnEntier("pi_1", "sk")).toEqual({ lu: true, rembourse: true });
  });
  it("remboursé en partie (décalage, journée non assurée) : non", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => rep(200, { amount_received: 2020, latest_charge: { refunded: false, amount_refunded: 500 } })));
    expect(await paiementRembourseEnEntier("pi_1", "sk")).toEqual({ lu: true, rembourse: false });
  });
  it("illisible : ne bloque pas", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => rep(500, {})));
    expect(await paiementRembourseEnEntier("pi_1", "sk")).toEqual({ lu: false, rembourse: false });
    expect(await paiementRembourseEnEntier(null, "sk")).toEqual({ lu: false, rembourse: false });
  });
});

describe("traitement des versements", () => {
  const src = readFileSync(new URL("../../../api/cron-reset-monthly.js", import.meta.url), "utf8");
  it("vérifie le paiement juste avant le virement, et retient au lieu de verser", () => {
    const i = src.indexOf("paiementRembourseEnEntier(m.stripe_payment_intent, STRIPE_SK_V,");
    expect(i).toBeGreaterThan(0);
    expect(i).toBeLessThan(src.indexOf('fetch("https://api.stripe.com/v1/transfers"'));
    expect(src).toContain("versements/paiement remboursé");
    expect(src).toMatch(/payout_status=eq\.processing`,\n[^]*?\{ payout_status: "held" \}/);
    expect(src).toContain("payout_hold_until,metier,sector,date,stripe_payment_intent");
  });
});

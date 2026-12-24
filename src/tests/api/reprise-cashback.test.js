// Reprise du cashback gagné sur une prestation remboursée (24/12/2026).
import { describe, it, expect, vi, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { cashbackAReprendre, soldeApresReprise, reprendreCashbackGagne, noterCashbackGagne } from "../../../api/_reprise_cashback.js";

const lire = f => readFileSync(new URL(`../../../api/${f}`, import.meta.url), "utf8");
const rep = (status, corps) => ({ ok: status < 300, status, json: async () => corps, text: async () => JSON.stringify(corps) });

afterEach(() => vi.unstubAllGlobals());

describe("montants", () => {
  it("reprend la proportion rendue", () => {
    expect(cashbackAReprendre(1.2, 0)).toBe(1.2);
    expect(cashbackAReprendre(1.2, 0.5)).toBe(0.6);
    expect(cashbackAReprendre(1.2, 1)).toBe(0);
    expect(cashbackAReprendre(0, 0)).toBe(0);
    expect(cashbackAReprendre(1, 7)).toBe(0); // borné
  });
  it("le solde ne devient jamais négatif", () => {
    expect(soldeApresReprise(5, 1.2)).toBe(3.8);
    expect(soldeApresReprise(0.5, 1.2)).toBe(0);
    expect(soldeApresReprise(null, 1)).toBe(0);
  });
});

describe("reprendreCashbackGagne", () => {
  it("prend la reprise sur la prestation, puis débite le solde sous condition", async () => {
    const appels = [];
    vi.stubGlobal("fetch", vi.fn(async (url, opts = {}) => {
      appels.push({ url, method: opts.method || "GET", body: opts.body });
      if (url.includes("select=client_id,cashback_gagne")) return rep(200, [{ client_id: "c1", cashback_gagne: 1.2 }]);
      if (url.includes("missions?") && opts.method === "PATCH") return rep(200, [{ id: "m1" }]);
      if (url.includes("profiles?") && !opts.method) return rep(200, [{ cashback_balance: 0.5 }]);
      if (url.includes("profiles?") && opts.method === "PATCH") return rep(200, [{ id: "c1" }]);
      return rep(201, []); // notification
    }));
    const r = await reprendreCashbackGagne("m1", { supabaseUrl: "https://x", headers: {} });
    expect(r).toEqual({ repris: 0.5, solde: 0 });
    const prise = appels.find(a => a.url.includes("missions?") && a.method === "PATCH");
    expect(prise.url).toContain("cashback_gagne=eq.1.2");
    expect(JSON.parse(prise.body)).toEqual({ cashback_gagne: 0 });
    const debit = appels.find(a => a.url.includes("profiles?") && a.method === "PATCH");
    expect(debit.url).toContain("cashback_balance=eq.0.5");
    expect(JSON.parse(debit.body)).toEqual({ cashback_balance: 0 });
  });
  it("ne reprend pas deux fois : la prise conditionnelle ne touche aucune ligne", async () => {
    const f = vi.fn(async (url, opts = {}) => {
      if (url.includes("select=client_id,cashback_gagne")) return rep(200, [{ client_id: "c1", cashback_gagne: 1 }]);
      if (opts.method === "PATCH") return rep(200, []);
      return rep(200, []);
    });
    vi.stubGlobal("fetch", f);
    expect(await reprendreCashbackGagne("m1", { supabaseUrl: "https://x", headers: {} })).toEqual({ repris: 0 });
    expect(f.mock.calls.some(([u]) => u.includes("profiles?"))).toBe(false);
  });
  it("migration pas passée : ne fait rien, sans erreur", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => rep(400, { message: "column missions.cashback_gagne does not exist" })));
    expect(await reprendreCashbackGagne("m1", { supabaseUrl: "https://x", headers: {} })).toEqual({ repris: 0 });
    expect(await noterCashbackGagne("m1", 1, "https://x", {})).toBe(false);
  });
});

describe("branchements", () => {
  it("le cashback crédité est retenu aux trois validations", () => {
    expect(lire("missions.js")).toContain('noterCashbackGagne(mission_id, cashbackEarned, SUPABASE_URL, headers, "complete")');
    expect(lire("cron-reset-monthly.js")).toContain('noterCashbackGagne(m.id, cashbackEarned, SUPABASE_URL, headers, "cron/auto-validation")');
    expect(lire("bo-action.js")).toContain('noterCashbackGagne(mission_id, cashback, SUPABASE_URL, headers, "bo/force_complete")');
  });
  it("il est repris à chaque remboursement après validation", () => {
    expect(lire("_resolution.js")).toContain("garde: aVerser && partMax > 0 ? reste / partMax : 0");
    expect(lire("bo-action.js")).toContain('contexte: "bo/manual_refund/cashback"');
    expect(lire("bo-action.js")).toContain('contexte: "bo/cancel_mission/cashback"');
    expect(lire("stripe-refund.js")).toContain('contexte: "stripe-refund/cashback"');
  });
});

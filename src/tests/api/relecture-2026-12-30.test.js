// Défauts trouvés à la relecture du 30/12/2026.
import { describe, it, expect, vi, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { reductionReelle, alignerReductionSurPaiement } from "../../../api/_cashback.js";
import { compterAuQuota, reportAjouteDesJours } from "../../../api/missions.js";
import { remboursementDejaFait } from "../../../api/_virement.js";
import { retenueLeveeApresControle } from "../../../api/cron-reset-monthly.js";

const rep = (corps, status = 200) => ({ ok: status < 300, status, json: async () => corps, text: async () => "" });
const lire = (f) => readFileSync(new URL(`../../../api/${f}`, import.meta.url), "utf8");
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("cashback : un paiement réduit confirmé après que la case a été décochée", () => {
  const mission = { id: "m1", montant_total: 100, cashback_applique: 0, cashback_debite: false };
  it("la réduction est celle portée par le paiement (31/12 : plus déduite d'un écart de prix)", () => {
    expect(reductionReelle(mission, "10")).toBe(10);
    expect(reductionReelle(mission, "0")).toBeNull();
    expect(reductionReelle(mission, undefined)).toBeNull();
    expect(reductionReelle({ ...mission, cashback_applique: 10 }, "10")).toBeNull();
    // Jamais le prix entier : le reste à payer minimal reste dû (02/01/2027).
    expect(reductionReelle(mission, "150")).toBe(99);
  });
  it("elle est inscrite AVANT le débit, pour que le solde soit bien débité", async () => {
    const ecrits = [];
    vi.stubGlobal("fetch", vi.fn(async (url, o = {}) => { if (o.method === "PATCH") ecrits.push({ url, corps: JSON.parse(o.body) }); return rep(null); }));
    const m = await alignerReductionSurPaiement(mission, "10", "https://x", {});
    expect(m.cashback_applique).toBe(10);
    expect(ecrits[0].corps).toEqual({ cashback_applique: 10 });
    expect(ecrits[0].url).toContain("cashback_debite.is.null");
  });
  it("le webhook réaligne avant de débiter", () => {
    const src = lire("stripe-webhook.js");
    expect(src.indexOf("alignerReductionSurPaiement(patchedRows[0]")).toBeGreaterThan(0);
    expect(src.indexOf("alignerReductionSurPaiement(patchedRows[0]")).toBeLessThan(src.indexOf("await debiterCashback(aDebiter"));
  });
});

describe("palier de cashback : seules les journées assurées s'ajoutent aux commandes du mois", () => {
  it("validation client, automatique et forcée", () => {
    expect(lire("missions.js")).not.toMatch(/p_missions: missionDayCount/);
    expect(lire("cron-reset-monthly.js")).not.toMatch(/p_missions: jours \}/);
    expect(lire("bo-action.js")).not.toMatch(/p_missions:jours \}/);
  });
});

describe("report : le quota n'est contrôlé que si un mois gagne des jours", () => {
  it("même mois, ou moins de jours : pas de contrôle", () => {
    expect(reportAjouteDesJours(["2027-01-10"], ["2027-01-12"])).toBe(false);
    expect(reportAjouteDesJours(["2027-01-10", "2027-01-11"], ["2027-01-20"])).toBe(false);
  });
  it("un mois qui gagne des jours : contrôle", () => {
    expect(reportAjouteDesJours(["2027-01-31"], ["2027-02-01"])).toBe(true);
    expect(reportAjouteDesJours(["2027-01-10"], ["2027-01-10", "2027-01-11"])).toBe(true);
  });
});

describe("quota du prestataire : deux validations simultanées ne s'effacent pas", () => {
  it("écriture conditionnée au compteur lu, relue si une autre l'a changé", async () => {
    let compteur = 1, lectures = 0;
    const ecrits = [];
    vi.stubGlobal("fetch", vi.fn(async (url, o = {}) => {
      if (url.includes("plan_limits") || url.includes("platform_settings")) return rep([]);
      if (o.method === "PATCH" && url.includes("profiles?")) {
        ecrits.push(url);
        if (!url.includes(`missions_completed_month=eq.${compteur}`)) return rep([]);
        compteur = JSON.parse(o.body).missions_completed_month;
        return rep([{ id: "p1" }]);
      }
      if (url.includes("profiles?")) {
        lectures++;
        // Au premier passage, une autre validation ajoute 2 jours juste après la lecture.
        const lu = compteur;
        if (lectures === 1) compteur = 3;
        return rep([{ missions_completed_month: lu, trial_exhausted: false, plan_abonnement: "premium" }]);
      }
      return rep([]);
    }));
    await compterAuQuota("p1", 2, "https://x", {}, "test");
    expect(compteur).toBe(5);
    expect(ecrits[0]).toContain("missions_completed_month=eq.1");
  });
});

describe("arrêt d'une prestation en cours", () => {
  it("rien de remboursable : pas d'appel à Stripe avec un montant nul", () => {
    expect(lire("missions.js")).toMatch(/!\(refundCents > 0\) \? null : await fetch\("https:\/\/api\.stripe\.com\/v1\/refunds"/);
  });
  it("second essai : le remboursement du jour déjà fait est retrouvé", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => rep({ data: [
      { id: "re_0", status: "failed", metadata: { alane_operation: "arret-m1-2027-01-04-fin" } },
      { id: "re_1", status: "succeeded", metadata: { alane_operation: "arret-m1-2027-01-04-fin" } },
      { id: "re_2", status: "succeeded", metadata: { alane_operation: "arret-m1-2027-01-04-jour" } },
    ] })));
    expect((await remboursementDejaFait("pi_1", "arret-m1-2027-01-04-fin", "sk"))?.id).toBe("re_1");
    expect((await remboursementDejaFait("pi_1", "arret-m1-2027-01-04-jour", "sk"))?.id).toBe("re_2");
    expect(await remboursementDejaFait("pi_1", "arret-m1-2027-01-05-fin", "sk")).toBeNull();
  });
});

describe("versement retenu pour paiement remboursé, puis levé au back-office", () => {
  const journal = (l) => vi.stubGlobal("fetch", vi.fn(async () => rep(l)));
  it("levée après la retenue : le versement part", async () => {
    journal([{ action: "lever_retenue" }, { action: "retenue_paiement_rembourse" }]);
    expect(await retenueLeveeApresControle("m1", "https://x", {})).toBe(true);
  });
  it("retenue sans levée, ou levée d'une autre retenue plus ancienne : retenu", async () => {
    journal([{ action: "retenue_paiement_rembourse" }, { action: "lever_retenue" }]);
    expect(await retenueLeveeApresControle("m1", "https://x", {})).toBe(false);
    journal([{ action: "lever_retenue" }]);
    expect(await retenueLeveeApresControle("m1", "https://x", {})).toBe(false);
  });
  it("journal illisible : retenu", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => rep(null, 500)));
    expect(await retenueLeveeApresControle("m1", "https://x", {})).toBe(false);
  });
});

describe("suspension d'un client : une réservation payée mais non rattachée n'est pas annulée sans remboursement", () => {
  it("les paiements de la réservation sont relus avant l'annulation", () => {
    const src = lire("bo-action.js");
    const i = src.indexOf("if (!m.stripe_payment_intent) {");
    expect(i).toBeGreaterThan(0);
    expect(src.slice(i, i + 1500)).toContain("paiementsAboutisDe(m.id");
  });
});

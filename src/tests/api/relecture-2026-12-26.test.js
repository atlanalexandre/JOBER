// Deux défauts trouvés à la relecture du 26/12/2026.
import { describe, it, expect, vi, afterEach } from "vitest";
import { compterAuQuota } from "../../../api/missions.js";
import { paiementRembourseEnEntier, etiqueteParAlane } from "../../../api/_virement.js";

const rep = (corps, status = 200) => ({ ok: status < 300, status, json: async () => corps, text: async () => "" });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("quota : une journée non assurée d'un mois écoulé n'est pas retirée deux fois", () => {
  it("série du 28/12 au 03/01, 29/12 non assuré, validée le 03/01 : 3 jours en janvier", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2027-01-03T18:00:00Z"));
    const ecrits = [];
    vi.stubGlobal("fetch", vi.fn(async (url, opts = {}) => {
      if (url.includes("select=jours_absents")) return rep([{ jours_absents: [{ jour: "2026-12-29" }] }]);
      if (opts.method === "PATCH" && url.includes("profiles?")) { ecrits.push(JSON.parse(opts.body)); return rep([]); }
      if (url.includes("profiles?")) return rep([{ missions_completed_month: 0, trial_exhausted: false, plan_abonnement: "premium" }]);
      return rep([]);
    }));
    // L'appelant a déjà retiré la journée non assurée : 7 − 1 = 6.
    await compterAuQuota("p1", 6, "https://x", {}, "test", { id: "m1", date_debut: "2026-12-28", date_fin: "2027-01-03" });
    expect(ecrits[0]).toMatchObject({ missions_completed_month: 3 });
  });
});

describe("paiement remboursé en entier, part réglée en cashback", () => {
  const pi = { amount_received: 9000, latest_charge: { refunded: true, amount_refunded: 9000 } };
  const simuler = (remboursements) => vi.stubGlobal("fetch", vi.fn(async (url) =>
    url.includes("/v1/refunds?") ? rep({ data: remboursements }) : rep(pi)));
  it("remboursement fait à la main (sans étiquette) : retenu", async () => {
    simuler([{ status: "succeeded", metadata: {} }]);
    expect((await paiementRembourseEnEntier("pi_1", "sk", { horsAlaneSeulement: true })).rembourse).toBe(true);
  });
  it("remboursements d'ALANE seulement (litige, décalage, arrêt) : versé", async () => {
    simuler([{ status: "succeeded", metadata: { alane_operation: "litige-m1" } }, { status: "succeeded", metadata: { motif: "heures_non_faites", mission: "m1" } }]);
    expect((await paiementRembourseEnEntier("pi_1", "sk", { horsAlaneSeulement: true })).rembourse).toBe(false);
  });
  it("étiquettes reconnues", () => {
    expect(etiqueteParAlane({ metadata: { mission: "m1" } })).toBe(true);
    expect(etiqueteParAlane({ metadata: {} })).toBe(false);
  });
});

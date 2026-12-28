// Deux défauts trouvés à la relecture du 26/12/2026.
import { describe, it, expect, vi, afterEach } from "vitest";
import { compterAuQuota } from "../../../api/missions.js";
import { paiementRembourseEnEntier, laisseUnePartDue } from "../../../api/_virement.js";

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
    simuler([{ status: "succeeded", metadata: { alane_operation: "resolution-m1" } }, { status: "succeeded", metadata: { motif: "heures_non_faites", mission: "m1" } }]);
    expect((await paiementRembourseEnEntier("pi_1", "sk", { horsAlaneSeulement: true })).rembourse).toBe(false);
  });
  it("étiquettes reconnues", () => {
    for (const op of ["resolution-m1", "absence-m1-2026-12-28", "arret-m1-2026-12-28"])
      expect(laisseUnePartDue({ metadata: { alane_operation: op } })).toBe(true);
    expect(laisseUnePartDue({ metadata: { motif: "heures_non_faites", mission: "m1" } })).toBe(true);
    expect(laisseUnePartDue({ metadata: {} })).toBe(false);
  });
});

// Relecture du 27/12/2026.
import { readFileSync, readdirSync } from "node:fs";

describe("relecture du 27/12 : remboursements et quota", () => {
  it("chaque remboursement créé par ALANE porte une étiquette d'ALANE", () => {
    const dossier = new URL("../../../api/", import.meta.url);
    const manquants = [];
    for (const f of readdirSync(dossier).filter(n => n.endsWith(".js"))) {
      const lignes = readFileSync(new URL(f, dossier), "utf8").split("\n");
      lignes.forEach((l, i) => {
        if (!l.includes('fetch("https://api.stripe.com/v1/refunds"')) return;
        const corps = lignes.slice(Math.max(0, i - 25), i + 25).join("\n");
        if (!/metadata\[(alane_operation|mission|mission_id|motif)\]/.test(corps)) manquants.push(`${f}:${i + 1}`);
      });
    }
    expect(manquants).toEqual([]);
  });
  it("remboursement non étiqueté mais annulé : ne retient pas le versement", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url) => url.includes("/v1/refunds?")
      ? rep({ data: [{ status: "canceled", metadata: {} }, { status: "succeeded", metadata: { alane_operation: "resolution-m1" } }] })
      : rep({ amount_received: 9000, latest_charge: { refunded: true, amount_refunded: 9000 } })));
    expect((await paiementRembourseEnEntier("pi_1", "sk", { horsAlaneSeulement: true })).rembourse).toBe(false);
  });
  it("validation par le client : l'identifiant de la prestation est transmis au quota", () => {
    const src = readFileSync(new URL("../../../api/missions.js", import.meta.url), "utf8");
    expect(src).toContain('"complete", { ...mission, id: mission_id });');
  });
});

// Relecture du 28/12/2026.
describe("relecture du 28/12 : clés partagées et remboursements complets", () => {
  const lire = (f) => readFileSync(new URL(`../../../api/${f}`, import.meta.url), "utf8");
  const corpsApres = (src, cle) => {
    const i = src.indexOf(cle);
    return src.slice(i, i + 600).match(/body: new URLSearchParams\(\{[^}]*\}\)/)?.[0];
  };
  it("une même clé d'idempotence porte partout le même corps (sinon Stripe refuse le second appel)", () => {
    const hs = "`refund-heures-supp-${pi.id}`";
    expect(corpsApres(lire("missions.js"), hs)).toBe(corpsApres(lire("_rattrapage_heures_supp.js"), hs));
    const nh = "`refund-nonhonoree-${mission.id}`";
    expect(corpsApres(lire("missions.js"), nh)).toBe(corpsApres(lire("cron-reset-monthly.js"), nh));
    expect(corpsApres(lire("missions.js"), nh)).toBeTruthy();
  });
  it("remboursement complet du back-office : retient le versement", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url) => url.includes("/v1/refunds?")
      ? rep({ data: [{ status: "succeeded", metadata: { alane_operation: "bo-remboursement" } }] })
      : rep({ amount_received: 9000, latest_charge: { refunded: true, amount_refunded: 9000 } })));
    expect((await paiementRembourseEnEntier("pi_1", "sk", { horsAlaneSeulement: true })).rembourse).toBe(true);
  });
});

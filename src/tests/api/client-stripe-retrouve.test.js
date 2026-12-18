// Relecture du 18/12/2026 : deux défauts de /api/stripe-intent.
//
// 1. Le client Stripe d'un compte est enregistré dans `profiles`. Si cette
//    écriture échouait, la clé d'idempotence `cus-<id>` ne protégeait que 24 h :
//    au-delà, un second client Stripe était créé, et la carte mémorisée sur le
//    premier n'était plus utilisable. Il est désormais cherché chez Stripe avant
//    toute création.
// 2. L'adresse de retour du portail d'abonnement venait de l'en-tête Origin,
//    choisi par l'appelant. Elle est désormais celle d'ALANE.
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import stripeIntent from "../../../api/stripe-intent.js";

const CLIENT = "11111111-1111-4111-8111-111111111111";

beforeEach(() => {
  vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_x");
  vi.stubEnv("VITE_SUPABASE_URL", "https://base.test");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "service");
  vi.stubEnv("APP_URL", "https://www.alane.fr");
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.restoreAllMocks(); });

function reponse() {
  const r = { code: 0, corps: null };
  r.status = (c) => { r.code = c; return r; };
  r.json = (b) => { r.corps = b; return r; };
  r.end = () => r;
  return r;
}

function monde({ clientEnBase = null, trouveChezStripe = null, rechercheOk = true }) {
  const appels = [];
  vi.stubGlobal("fetch", vi.fn(async (url, opts = {}) => {
    const u = String(url);
    appels.push({ u, methode: opts.method || "GET", corps: opts.body ? String(opts.body) : "" });
    const json = (b, status = 200) => new Response(JSON.stringify(b), { status });
    if (u.endsWith("/auth/v1/user")) return json({ id: CLIENT, email: "c@test.fr" });
    if (u.includes("/rest/v1/profiles") && u.includes("select=status")) return json([{ status: "approved" }]);
    if (u.includes("/rest/v1/profiles") && (opts.method || "GET") === "GET") return json([{ stripe_customer_id: clientEnBase }]);
    if (u.includes("/rest/v1/profiles")) return new Response(null, { status: 204 });
    if (u.includes("/v1/customers/search")) return rechercheOk ? json({ data: trouveChezStripe ? [{ id: trouveChezStripe }] : [] }) : json({ error: {} }, 500);
    if (u.endsWith("/v1/customers")) return json({ id: "cus_nouveau" });
    if (u.includes("/v1/setup_intents")) return json({ client_secret: "seti_secret" });
    if (u.includes("/v1/billing_portal/sessions")) return json({ url: "https://billing.stripe.test/s" });
    return json({});
  }));
  return appels;
}

const req = (body, headers = {}) => ({ method: "POST", headers: { authorization: "Bearer jeton", ...headers }, body });

describe("client Stripe d'un compte", () => {
  it("retrouvé chez Stripe quand il n'a pas été enregistré : aucun second client créé", async () => {
    const appels = monde({ trouveChezStripe: "cus_ancien" });
    const res = reponse();
    await stripeIntent(req({ action: "setup_card" }), res);
    expect(res.code).toBe(200);
    expect(res.corps.customerId).toBe("cus_ancien");
    expect(appels.some(a => a.u.endsWith("/v1/customers") && a.methode === "POST"), "pas de création").toBe(false);
    expect(appels.some(a => a.u.includes("/rest/v1/profiles") && a.methode === "PATCH" && a.corps.includes("cus_ancien")), "il est enregistré").toBe(true);
  });

  it("inconnu de Stripe : créé, comme avant", async () => {
    const appels = monde({});
    const res = reponse();
    await stripeIntent(req({ action: "setup_card" }), res);
    expect(res.corps.customerId).toBe("cus_nouveau");
    expect(appels.some(a => a.u.endsWith("/v1/customers") && a.methode === "POST")).toBe(true);
  });

  it("recherche illisible : la création n'est pas bloquée", async () => {
    monde({ rechercheOk: false });
    const res = reponse();
    await stripeIntent(req({ action: "setup_card" }), res);
    expect(res.code).toBe(200);
    expect(res.corps.customerId).toBe("cus_nouveau");
  });

  it("déjà enregistré : ni recherche ni création", async () => {
    const appels = monde({ clientEnBase: "cus_1" });
    const res = reponse();
    await stripeIntent(req({ action: "setup_card" }), res);
    expect(res.corps.customerId).toBe("cus_1");
    expect(appels.some(a => a.u.includes("/v1/customers"))).toBe(false);
  });
});

describe("portail d'abonnement", () => {
  it("revient toujours sur ALANE, quel que soit l'en-tête Origin", async () => {
    const appels = monde({ clientEnBase: "cus_1" });
    const res = reponse();
    await stripeIntent(req({ action: "billing_portal" }, { origin: "https://ailleurs.example" }), res);
    expect(res.code).toBe(200);
    const portail = appels.find(a => a.u.includes("/v1/billing_portal/sessions"));
    expect(decodeURIComponent(portail.corps)).toContain("return_url=https://www.alane.fr/");
    expect(portail.corps).not.toContain("ailleurs");
  });
});

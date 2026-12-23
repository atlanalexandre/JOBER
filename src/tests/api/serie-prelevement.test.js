// Semaine suivante d'une série : un seul prélèvement, et jamais « rien n'a été
// débité » quand on ne le sait pas (relecture du 29/09/2026).
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { programmerOccurrenceSuivante } from "../../../api/_recurrence.js";

const PARENT = {
  id: "11111111-1111-4111-8111-111111111111", client_id: "22222222-2222-4222-8222-222222222222",
  prestataire_id: "33333333-3333-4333-8333-333333333333", sector: "hotellerie", metier: "Femme/Valet de chambre",
  date: "2026-10-05", hours: 4, heure_debut: "09:00", tarif_horaire: 15, recurrence: "weekly",
  stripe_payment_intent: "pi_parent", status: "completed",
};
const json = (corps, status = 200) => Promise.resolve(new Response(status === 204 ? null : JSON.stringify(corps), { status }));

/** Routeur de réponses simulées : base (PostgREST) et Stripe. */
function simuler({ stripeCreation, lectureParent = () => json({ payment_method: "pm_1", customer: "cus_1" }) }) {
  const appels = { creations: [], suppressions: 0, notifications: [], annulations: 0, lecturesParent: 0 };
  vi.stubGlobal("fetch", vi.fn((url, opts = {}) => {
    const u = String(url);
    const m = opts.method || "GET";
    if (u.includes("api.stripe.com/v1/payment_intents/pi_parent")) return lectureParent(++appels.lecturesParent);
    if (u.includes("api.stripe.com/v1/payment_intents") && m === "POST") {
      appels.creations.push(opts.headers["Idempotency-Key"]);
      return stripeCreation(appels.creations.length);
    }
    if (u.includes("/rest/v1/missions?id=eq.") && m === "GET") return json([PARENT]);
    if (u.includes("parent_mission_id=eq.")) return json([]);
    if (u.includes("platform_settings")) return json([{ value: { single: 4.9, pourcentage: 2 } }]);
    if (u.includes("/rest/v1/missions") && m === "POST") return json([{ id: JSON.parse(opts.body).id }], 201);
    if (u.includes("/rest/v1/missions") && m === "DELETE") { appels.suppressions++; return json(null, 204); }
    if (u.includes("/rest/v1/missions") && m === "PATCH") { if (/"status":"cancelled"/.test(opts.body || "")) appels.annulations++; return json([{ id: "x" }]); }
    if (u.includes("/rest/v1/notifications")) { appels.notifications.push(JSON.parse(opts.body)); return json(null, 201); }
    return json([]);
  }));
  return appels;
}

describe("semaine suivante d'une série", () => {
  beforeEach(() => { process.env.STRIPE_SECRET_KEY = "sk_test_x"; vi.spyOn(console, "error").mockImplementation(() => {}); vi.spyOn(console, "log").mockImplementation(() => {}); });
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  it("clé d'idempotence fixe par prestation d'origine, pas tirée au hasard", async () => {
    const a = simuler({ stripeCreation: () => json({ id: "pi_2", status: "succeeded" }) });
    await programmerOccurrenceSuivante(PARENT.id, "https://x", {});
    await programmerOccurrenceSuivante(PARENT.id, "https://x", {});
    expect(a.creations).toHaveLength(2);
    expect(a.creations[0]).toBe(`serie-suivante-${PARENT.id}`);
    expect(a.creations[1]).toBe(a.creations[0]);
  });

  it("appel concurrent : erreur d'idempotence = déjà programmée, doublon retiré, client non alerté", async () => {
    const a = simuler({ stripeCreation: () => json({ error: { type: "idempotency_error" } }, 400) });
    const r = await programmerOccurrenceSuivante(PARENT.id, "https://x", {});
    expect(r.mode).toBe("deja_programmee");
    expect(a.suppressions).toBe(1);
    expect(a.notifications.some(n => /interrompue/.test(n.title || ""))).toBe(false);
  });

  it("réponse perdue une fois : la requête est rejouée avec la même clé, et le paiement retrouvé", async () => {
    const a = simuler({ stripeCreation: (n) => n === 1 ? Promise.reject(new Error("ECONNRESET")) : json({ id: "pi_2", status: "succeeded" }) });
    const r = await programmerOccurrenceSuivante(PARENT.id, "https://x", {});
    expect(a.creations).toHaveLength(2);
    expect(a.creations[1]).toBe(a.creations[0]);
    expect(r.mode).not.toBe("paiement_refuse");
  });

  it("issue inconnue : jamais « rien n'a été débité »", async () => {
    const a = simuler({ stripeCreation: () => Promise.reject(new Error("ECONNRESET")) });
    const r = await programmerOccurrenceSuivante(PARENT.id, "https://x", {});
    expect(r.mode).toBe("echec");
    expect(a.notifications.some(n => /débité/.test(n.body || ""))).toBe(false);
  });

  it("erreur 5xx de Stripe au prélèvement : issue inconnue, semaine gardée, rien annoncé au client (relecture du 28/10/2026)", async () => {
    const a = simuler({ stripeCreation: () => json({ error: { type: "api_error" } }, 500) });
    const r = await programmerOccurrenceSuivante(PARENT.id, "https://x", {});
    expect(r.mode).toBe("echec");
    expect(a.annulations).toBe(0);
    expect(a.notifications.some(n => /débité|interrompue/.test(`${n.title} ${n.body}`))).toBe(false);
  });

  it("carte d'origine illisible une fois (Stripe 503) : relue, et la série continue (relecture du 28/10/2026)", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout"] });
    try {
      const a = simuler({
        lectureParent: (n) => n === 1 ? json({ error: { type: "api_error" } }, 503) : json({ payment_method: "pm_1", customer: "cus_1" }),
        stripeCreation: () => json({ id: "pi_2", status: "succeeded" }),
      });
      const p = programmerOccurrenceSuivante(PARENT.id, "https://x", {});
      await vi.runAllTimersAsync();
      const r = await p;
      expect(a.lecturesParent).toBe(2);
      expect(r.mode).toBe("payee");
      expect(a.annulations).toBe(0);
    } finally { vi.useRealTimers(); }
  });

  it("limite de débit de Stripe (429) : rejouée, et la série continue (relecture du 29/10/2026)", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout"] });
    try {
      const a = simuler({ stripeCreation: (n) => n === 1 ? json({ error: { type: "rate_limit_error" } }, 429) : json({ id: "pi_2", status: "succeeded" }) });
      const p = programmerOccurrenceSuivante(PARENT.id, "https://x", {});
      await vi.runAllTimersAsync();
      const r = await p;
      expect(a.creations).toHaveLength(2);
      expect(a.creations[1]).toBe(a.creations[0]);
      expect(r.mode).toBe("payee");
      expect(a.annulations).toBe(0);
    } finally { vi.useRealTimers(); }
  });

  it("limite de débit qui persiste : issue inconnue, la série n'est pas arrêtée (relecture du 30/10/2026)", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout"] });
    try {
      process.env.ADMIN_EMAIL = "admin@exemple.fr";
      process.env.RESEND_API_KEY = "re_x";
      const a = simuler({ stripeCreation: () => json({ error: { type: "rate_limit_error", code: "rate_limit" } }, 429) });
      const p = programmerOccurrenceSuivante(PARENT.id, "https://x", {});
      await vi.runAllTimersAsync();
      const r = await p;
      expect(r.mode).toBe("echec");
      expect(a.annulations).toBe(0);
      expect(a.notifications.some(n => /débité|interrompue/.test(`${n.title} ${n.body}`))).toBe(false);
      // Le courriel à l'équipe dit que RIEN n'a été prélevé (relecture du 31/10/2026).
      const courriel = fetch.mock.calls.find(([u]) => String(u).includes("api.resend.com"));
      expect(String(courriel?.[1]?.body)).toContain("aucun prélèvement");
      delete process.env.ADMIN_EMAIL; delete process.env.RESEND_API_KEY;
    } finally { vi.useRealTimers(); }
  });

  it("réponse perdue puis deux 429 : le premier envoi a pu aboutir — le courriel n'affirme pas « aucun prélèvement » (relecture du 01/11/2026)", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout"] });
    try {
      process.env.ADMIN_EMAIL = "admin@exemple.fr";
      process.env.RESEND_API_KEY = "re_x";
      const a = simuler({ stripeCreation: (n) => n === 1 ? Promise.reject(new Error("ECONNRESET")) : json({ error: { type: "rate_limit_error" } }, 429) });
      const p = programmerOccurrenceSuivante(PARENT.id, "https://x", {});
      await vi.runAllTimersAsync();
      const r = await p;
      expect(r.mode).toBe("echec");
      expect(a.annulations).toBe(0);
      const courriel = fetch.mock.calls.find(([u]) => String(u).includes("api.resend.com"));
      expect(String(courriel?.[1]?.body)).not.toContain("aucun prélèvement");
      expect(String(courriel?.[1]?.body)).toContain("cherchez un paiement");
      delete process.env.ADMIN_EMAIL; delete process.env.RESEND_API_KEY;
    } finally { vi.useRealTimers(); }
  });

  it("rejouée, en cours, puis 429 au troisième envoi : issue inconnue, jamais « rien débité » (relecture du 31/10/2026)", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout"] });
    try {
      const a = simuler({ stripeCreation: (n) => n === 1 ? Promise.reject(new Error("ECONNRESET"))
        : n === 2 ? json({ error: { type: "idempotency_error" } }, 409)
        : json({ error: { type: "rate_limit_error", code: "rate_limit" } }, 429) });
      const p = programmerOccurrenceSuivante(PARENT.id, "https://x", {});
      await vi.runAllTimersAsync();
      const r = await p;
      expect(r.mode).toBe("echec");
      expect(a.annulations).toBe(0);
      expect(a.notifications.some(n => /débité|interrompue/.test(`${n.title} ${n.body}`))).toBe(false);
    } finally { vi.useRealTimers(); }
  });

  it("rejouée, en cours, puis 5xx au troisième envoi : issue inconnue, jamais « rien débité » (relecture du 29/10/2026)", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout"] });
    try {
      const a = simuler({ stripeCreation: (n) => n === 1 ? Promise.reject(new Error("ECONNRESET"))
        : n === 2 ? json({ error: { type: "idempotency_error" } }, 409)
        : json({ error: { type: "api_error" } }, 500) });
      const p = programmerOccurrenceSuivante(PARENT.id, "https://x", {});
      await vi.runAllTimersAsync();
      const r = await p;
      expect(r.mode).toBe("echec");
      expect(a.annulations).toBe(0);
      expect(a.notifications.some(n => /débité|interrompue/.test(`${n.title} ${n.body}`))).toBe(false);
    } finally { vi.useRealTimers(); }
  });

  // Relecture du 19/11/2026 : un paiement encore en traitement était lu comme
  // un refus — semaine annulée, « Rien n'a été débité » sur une carte qui allait l'être.
  it("paiement encore en traitement chez Stripe : issue inconnue, semaine gardée, rien annoncé au client", async () => {
    for (const status of ["processing", "requires_capture"]) {
      const a = simuler({ stripeCreation: () => json({ id: "pi_2", status }) });
      const r = await programmerOccurrenceSuivante(PARENT.id, "https://x", {});
      expect(r.mode).toBe("echec");
      expect(a.annulations).toBe(0);
      expect(a.notifications.some(n => /débité|interrompue/.test(`${n.title} ${n.body}`))).toBe(false);
    }
  });

  it("carte refusée : la série s'arrête et le client est prévenu", async () => {
    const a = simuler({ stripeCreation: () => json({ error: { type: "card_error", decline_code: "insufficient_funds" } }, 402) });
    const r = await programmerOccurrenceSuivante(PARENT.id, "https://x", {});
    expect(r.mode).toBe("paiement_refuse");
    expect(a.notifications.some(n => /interrompue/.test(n.title || ""))).toBe(true);
  });

  // Revue du 23/12/2026 : le prestataire n'en savait rien et se serait déplacé.
  it("carte refusée : le prestataire est prévenu aussi, sans le motif", async () => {
    const a = simuler({ stripeCreation: () => json({ error: { type: "card_error", decline_code: "insufficient_funds" } }, 402) });
    await programmerOccurrenceSuivante(PARENT.id, "https://x", {});
    const avis = a.notifications.find(n => n.user_id === PARENT.prestataire_id);
    expect(avis?.title).toBe("Série hebdomadaire arrêtée");
    expect(avis.body).toContain("Ne vous déplacez pas");
    expect(avis.body).not.toMatch(/carte|paiement|débit/i);
  });

  // Relecture du 30/09/2026 : rejouée, la requête trouvait parfois la première
  // encore en cours chez Stripe — prise pour « déjà programmée », la semaine
  // d'un client peut-être débité était supprimée.
  it("rejouée et trouvant le premier envoi en cours : attend, redemande, retrouve le paiement", async () => {
    const a = simuler({ stripeCreation: (n) =>
      n === 1 ? Promise.reject(new Error("ECONNRESET"))
      : n === 2 ? json({ error: { type: "idempotency_error", message: "another in-progress request" } }, 409)
      : json({ id: "pi_2", status: "succeeded" }) });
    const r = await programmerOccurrenceSuivante(PARENT.id, "https://x", {});
    expect(a.creations).toHaveLength(3);
    expect(a.suppressions, "notre propre semaine n'est pas supprimée").toBe(0);
    expect(r.mode).not.toBe("deja_programmee");
  }, 10_000);

  it("toujours en cours au troisième essai : issue inconnue, rien supprimé, rien annoncé au client", async () => {
    const a = simuler({ stripeCreation: (n) =>
      n === 1 ? Promise.reject(new Error("ECONNRESET")) : json({ error: { type: "idempotency_error" } }, 409) });
    const r = await programmerOccurrenceSuivante(PARENT.id, "https://x", {});
    expect(r.mode).toBe("echec");
    expect(a.suppressions).toBe(0);
    expect(a.notifications.some(n => /débité/.test(n.body || ""))).toBe(false);
  }, 10_000);

  it("le nettoyage des tunnels abandonnés épargne les semaines de série", async () => {
    const { readFileSync } = await import("node:fs");
    const src = readFileSync(new URL("../../../api/cron-abandon.js", import.meta.url), "utf8");
    expect(src).toContain("&parent_mission_id=is.null");
  });
});

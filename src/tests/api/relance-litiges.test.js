// Relance quotidienne des litiges sans décision (23/12/2026) : un litige oublié
// gardait le paiement bloqué sans limite.
import { describe, it, expect, vi, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { attendDecision, litigesARelancer, emailRelance, relancerLitiges } from "../../../api/_litiges.js";

const H = 3600000;
const NOW = Date.parse("2026-12-23T07:00:00Z");
const litige = (x = {}) => ({ id: "11111111-1111-4111-8111-111111111111", status: "disputed", metier: "Femme/Valet de chambre",
  date: "2026-12-10", heure_debut: "09:00", hours: 4, ...x });

describe("quels litiges relancer", () => {
  it("attend une décision : aucune proposition, ou une opposition reçue", () => {
    expect(attendDecision(litige())).toBe(true);
    expect(attendDecision(litige({ resolution_proposee: "rembourser_client" }))).toBe(false);
    expect(attendDecision(litige({ resolution_proposee: "rembourser_client", resolution_opposition_at: "2026-12-20T10:00:00Z" }))).toBe(true);
    expect(attendDecision(litige({ status: "completed" }))).toBe(false);
  });
  it("à partir de 48 h depuis l'ouverture ; « en retard » au-delà des 72 h promises", () => {
    const ouvertures = (h) => new Map([[litige().id, new Date(NOW - h * H).toISOString()]]);
    expect(litigesARelancer([litige()], ouvertures(47), NOW)).toHaveLength(0);
    const a48 = litigesARelancer([litige()], ouvertures(48), NOW);
    expect(a48).toHaveLength(1);
    expect(a48[0]).toMatchObject({ heures: 48, dateConnue: true, enRetard: false });
    expect(litigesARelancer([litige()], ouvertures(73), NOW)[0].enRetard).toBe(true);
  });
  it("sans date d'ouverture (litige ancien) : la fin de la prestation, et l'e-mail le dit", () => {
    const [x] = litigesARelancer([litige()], new Map(), NOW);
    expect(x.dateConnue).toBe(false);
    expect(x.enRetard).toBe(true);
    expect(emailRelance([x]).html).toContain("depuis la fin de la prestation");
  });
  it("l'e-mail ne tranche rien : il liste et renvoie au back-office", () => {
    const { sujet, html } = emailRelance(litigesARelancer([litige()], new Map(), NOW));
    expect(sujet).toMatch(/72 h promises/);
    expect(html).toContain("Back-office → Litiges");
    expect(html).toContain(litige().id);
  });
});

describe("envoi", () => {
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); delete process.env.ADMIN_EMAIL; });
  it("lit les litiges et leurs dates, puis écrit à l'administration ; ne modifie rien", async () => {
    process.env.ADMIN_EMAIL = "admin@exemple.test";
    process.env.RESEND_API_KEY = "re_x"; process.env.RESEND_FROM = "ALANE <no-reply@exemple.test>";
    vi.spyOn(console, "error").mockImplementation(() => {});
    const ecritures = [];
    const envois = [];
    vi.stubGlobal("fetch", vi.fn((url, o = {}) => {
      const u = decodeURIComponent(String(url));
      if (o.method && o.method !== "GET" && !u.includes("resend")) ecritures.push(u);
      if (u.includes("api.resend.com")) { envois.push(JSON.parse(o.body)); return Promise.resolve(new Response(JSON.stringify({ id: "e" }), { status: 200 })); }
      if (u.includes("/missions?status=eq.disputed")) return Promise.resolve(new Response(JSON.stringify([litige()]), { status: 200 }));
      if (u.includes("/bo_logs?action=eq.litige_ouvert")) return Promise.resolve(new Response(JSON.stringify([{ target_id: litige().id, created_at: new Date(NOW - 80 * H).toISOString() }]), { status: 200 }));
      return Promise.resolve(new Response("[]", { status: 200 }));
    }));
    const r = await relancerLitiges({ supabaseUrl: "https://b.test", headers: {}, nowMs: NOW });
    expect(r).toMatchObject({ relances: 1, envoye: true });
    expect(envois).toHaveLength(1);
    expect([envois[0].to].flat()).toEqual(["admin@exemple.test"]);
    expect(ecritures).toEqual([]);
  });
  it("branchements : journal à l'ouverture, relance dans la tâche quotidienne", () => {
    const missions = readFileSync(new URL("../../../api/missions.js", import.meta.url), "utf8");
    const cron = readFileSync(new URL("../../../api/cron-reset-monthly.js", import.meta.url), "utf8");
    const i = missions.indexOf('if (action === "dispute")');
    const bloc = missions.slice(i, missions.indexOf("if (action ===", i + 20));
    expect(bloc.indexOf("await ecrireJournalLitige(mission_id)")).toBeGreaterThan(bloc.indexOf("passage en litige refusé"));
    expect(cron.match(/await relancerLitiges\(\{ supabaseUrl: SUPABASE_URL, headers \}\);/g)).toHaveLength(2);
  });
});

// Le quota se compte en jours (CGPS 6B.2) — revue du 23/12/2026. La base comptait
// des prestations, y compris celle qu'on accepte. Constaté en recette :
//   • 1 jour restant sur 2 : une prestation d'un jour était refusée ;
//   • 2 jours restants : une série de 10 jours passait.
import { describe, it, expect, vi, afterEach } from "vitest";
import { readFileSync } from "node:fs";

process.env.VITE_SUPABASE_URL = "https://b.test";
process.env.SUPABASE_SERVICE_ROLE_KEY = "cle";
const { quotaMensuelAtteint } = await import("../../../api/missions.js");

const P = "44444444-4444-4444-8444-444444444444";
const X = "11111111-1111-4111-8111-111111111111";
const json = (v) => Promise.resolve(new Response(JSON.stringify(v), { status: 200 }));

function base({ faits, jours = 1, engagees = [] }) {
  vi.stubGlobal("fetch", vi.fn((url) => {
    const u = decodeURIComponent(String(url));
    if (u.includes(`/profiles?id=eq.${P}`)) return json([{ missions_completed_month: faits, trial_exhausted: false, plan_abonnement: "free" }]);
    if (u.includes("key=eq.plan_limits")) return json([{ value: { free: 2 } }]);
    if (u.includes("key=eq.launch_phase")) return json([{ value: false }]);
    if (u.includes(`/missions?id=eq.${X}&select=date_debut,date_fin`)) {
      return json([jours > 1 ? { date_debut: "2026-12-28T00:00:00Z", date_fin: `2027-01-${String(jours - 4).padStart(2, "0")}T00:00:00Z` } : { date_debut: null, date_fin: null }]);
    }
    if (u.includes(`/missions?prestataire_id=eq.${P}&status=eq.assigned`)) return json(engagees);
    return json([]);
  }));
}

describe("quota en jours", () => {
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });
  it("1 jour fait sur 2 : une prestation d'un jour passe (la prestation acceptée ne se compte plus elle-même)", async () => {
    base({ faits: 1 });
    expect(await quotaMensuelAtteint(P, "https://b.test", {}, X)).toBe(null);
  });
  it("2 jours restants : une série de 10 jours est refusée, avec le compte des jours", async () => {
    base({ faits: 0, jours: 10 });
    const r = await quotaMensuelAtteint(P, "https://b.test", {}, X);
    expect(r?.limit_reached).toBe(true);
    expect(r.error).toMatch(/compte 10 jours : il ne vous en reste que 2/);
  });
  it("une série déjà acceptée compte pour tous ses jours", async () => {
    base({ faits: 0, engagees: [{ date_debut: "2027-01-04T00:00:00Z", date_fin: "2027-01-05T00:00:00Z" }] });
    const r = await quotaMensuelAtteint(P, "https://b.test", {}, X);
    expect(r?.error).toMatch(/Limite atteinte/);
  });
  it("plus aucun appel à l'ancienne fonction de base qui comptait des prestations", () => {
    const src = readFileSync(new URL("../../../api/missions.js", import.meta.url), "utf8");
    expect(src).not.toMatch(/rpc\/check_prestataire_slot/);
    expect(src.match(/quotaMensuelAtteint\([^)]*mission_id\)|quotaMensuelAtteint\([^)]*missionId\)/g)?.length).toBe(4);
  });
});

// Six défauts trouvés à la relecture du 25/12/2026.
import { describe, it, expect, vi, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { compterAuQuota } from "../../../api/missions.js";

const lire = f => readFileSync(new URL(`../../../api/${f}`, import.meta.url), "utf8");
const missions = lire("missions.js");
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("quota : les jours d'un mois écoulé ne comptent pas au mois en cours", () => {
  it("série du 28/12 au 03/01 validée le 03/01 : 3 jours comptés en janvier, pas 7", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2027-01-03T18:00:00Z"));
    const ecrits = [];
    vi.stubGlobal("fetch", vi.fn(async (url, opts = {}) => {
      if (opts.method === "PATCH" && url.includes("profiles?")) ecrits.push(JSON.parse(opts.body));
      if (url.includes("profiles?") && !opts.method) return { ok: true, json: async () => [{ missions_completed_month: 0, trial_exhausted: false, plan_abonnement: "premium" }] };
      return { ok: true, json: async () => [], text: async () => "" };
    }));
    await compterAuQuota("p1", 7, "https://x", {}, "test", { date_debut: "2026-12-28", date_fin: "2027-01-03" });
    expect(ecrits[0]).toMatchObject({ missions_completed_month: 3 });
  });
  it("chaque clôture passe la prestation", () => {
    const appels = ["missions.js", "_resolution.js", "bo-action.js", "cron-reset-monthly.js"]
      .flatMap(f => lire(f).split("\n").filter(l => l.includes("compterAuQuota(") && !l.includes("export")));
    expect(appels).toHaveLength(6);
    for (const l of appels) expect(l).toMatch(/, (m|mission|\{ \.\.\.mission, id: mission_id \})\);\s*$/);
  });
});

describe("arrêt par le prestataire", () => {
  const bloc = missions.slice(missions.indexOf('if (action === "cancel_in_progress")'));
  it("lit validation_prestataire, sans quoi le refus après la fin déclarée ne jouait jamais", () => {
    expect(bloc.slice(0, 2500)).toContain("delay_status,validation_prestataire`");
  });
  it("son remboursement porte les frais rendus, que le litige ne doit pas déduire deux fois", () => {
    expect(bloc).toContain('"metadata[alane_frais_rendus]"');
    expect(bloc).toContain("const operationArret = `arret-${mission_id}-${aujourdHui}-${annulerReste ? \"fin\" : \"jour\"}`");
    expect(bloc).toContain('"metadata[alane_operation]": operationArret');
  });
});

describe("report de date", () => {
  it("l'acceptation vérifie le quota du mois d'arrivée", () => {
    const bloc = missions.slice(missions.indexOf('action === "repondre_report"'));
    // Depuis le 30/12/2026 : seulement si un mois gagne des jours.
    expect(bloc).toContain("const joursReportes = joursCouverts(prestationReportee(m, r))");
    expect(bloc).toContain("quotaMensuelAtteint(caller.id, SUPABASE_URL, headers, mission_id, joursReportes)");
  });
  it("une demande échue sur une prestation annulée ne prévient pas le client", () => {
    expect(lire("_report.js")).toContain("missions?report_demande=not.is.null&status=eq.assigned`");
  });
});

describe("versement sur un paiement remboursé", () => {
  const cron = lire("cron-reset-monthly.js");
  it("part réglée en cashback : contrôle limité aux remboursements non étiquetés par ALANE", () => {
    expect(cron).toContain("{ horsAlaneSeulement: Number(m.cashback_applique) > 0 }");
  });
  it("retenue non écrite : retour en attente, jamais « en cours » à jamais", () => {
    expect(cron).toContain("if (!retenu) await ecrireVerifie(");
  });
});

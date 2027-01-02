// Défauts trouvés à la relecture du 01/01/2027, sur les correctifs du 31/12.
import { describe, it, expect, vi, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { reductionReelle } from "../../../api/_cashback.js";
import { remboursementDejaFait } from "../../../api/_virement.js";
import { retenueLeveeApresControle } from "../../../api/cron-reset-monthly.js";

const rep = (corps, status = 200) => ({ ok: status < 300, status, json: async () => corps, text: async () => "" });
const lire = (f) => readFileSync(new URL(`../../../api/${f}`, import.meta.url), "utf8");
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("arrêt en cours, second essai après une réponse perdue", () => {
  it("le remboursement retrouvé rend son montant", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => rep({ data: [
      { id: "re_1", status: "succeeded", amount: 5000, metadata: { alane_operation: "arret-m1-2027-01-04-fin" } },
    ] })));
    expect(await remboursementDejaFait("pi_1", "arret-m1-2027-01-04-fin", "sk")).toEqual({ id: "re_1", centimes: 5000 });
  });
  it("plafond nul : le remboursement déjà fait est cherché avant de conclure « rien rendu »", () => {
    const src = lire("missions.js");
    const bloc = src.slice(src.indexOf('if (action === "cancel_in_progress")'), src.indexOf('if (action === "checkin_mission")'));
    expect(bloc).toMatch(/const dejaFait = !\(refundCents > 0\)\s*\? await remboursementDejaFait\(/);
    expect(bloc).toContain("rembourseClient = Math.min(refundAmount, (Number(rfData.amount ?? refundCents) || 0) / 100);");
    expect(bloc).toContain("if (!rfData?.id && !rfRes) {");
  });
});

describe("levée de retenue sans effet", () => {
  it("contredite dans le journal", () => {
    const src = lire("bo-action.js");
    const bloc = src.slice(src.indexOf('if (action === "lever_retenue")'), src.indexOf('if (action === "creer_creance")'));
    expect(bloc).toContain('action: "lever_retenue_sans_effet"');
  });
  it("le traitement des versements ne la prend pas pour une décision", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => rep([{ action: "lever_retenue_sans_effet" }, { action: "lever_retenue" }, { action: "retenue_paiement_rembourse" }])));
    expect(await retenueLeveeApresControle("m1", "https://x", {})).toBe(false);
  });
});

describe("cashback : réduction plafonnée au prix, pas oubliée", () => {
  it("prix baissé sous la réduction du paiement : jamais le prix entier (02/01/2027)", () => {
    // Sans le montant payé : le reste à payer minimal sert de borne.
    expect(reductionReelle({ montant_total: 25, cashback_applique: 0 }, "30")).toBe(24);
  });
});

// Défauts trouvés à la relecture du 31/12/2026, sur les correctifs du 30/12.
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";

const lire = (f) => readFileSync(new URL(`../../../api/${f}`, import.meta.url), "utf8");

describe("cashback : la réduction vient du paiement, jamais d'un écart de prix", () => {
  it("stripe-intent inscrit la réduction dans le paiement", () => {
    expect(lire("stripe-intent.js")).toContain('"metadata[cashback_applique]": String(reduction)');
  });
  it("le webhook aligne sur cette réduction, pas sur le montant reçu", () => {
    const src = lire("stripe-webhook.js");
    expect(src).toContain("alignerReductionSurPaiement(patchedRows[0],\n        intent.metadata?.cashback_applique");
    // Le montant payé ne sert que de plafond (02/01/2027) : la réduction reste
    // celle du paiement, jamais l'écart entre le prix et le montant reçu.
    expect(src).not.toMatch(/alignerReductionSurPaiement\(patchedRows\[0\],\s*[^,]*amount_received/);
  });
});

describe("arrêt en cours", () => {
  const src = lire("missions.js");
  const bloc = src.slice(src.indexOf('if (action === "cancel_in_progress")'), src.indexOf('if (action === "checkin_mission")'));
  it("l'étiquette distingue la journée écourtée de l'arrêt complet", () => {
    expect(bloc).toContain('const operationArret = `arret-${mission_id}-${aujourdHui}-${annulerReste ? "fin" : "jour"}`');
  });
  it("le client lit ce qui a réellement été remboursé", () => {
    expect(bloc).toContain("rembourseClient = 0;");
    expect(bloc).toContain("rembourseClient = Math.min(refundAmount, (Number(rfData.amount ?? refundCents) || 0) / 100);");
    expect(bloc).toContain("remboursement: Math.round((rembourseClient + ajoutsRendusEuros + renduRetard) * 100) / 100");
    expect(bloc).toMatch(/rembourseClient \+ 0\.005 < refundAmount/);
  });
});

describe("levée d'une retenue", () => {
  it("journalisée et vérifiée AVANT d'être appliquée", () => {
    const src = lire("bo-action.js");
    const bloc = src.slice(src.indexOf('if (action === "lever_retenue")'), src.indexOf('if (action === "creer_creance")'));
    expect(bloc.indexOf('action: "lever_retenue"')).toBeLessThan(bloc.indexOf("payout_status=eq.held"));
    expect(bloc).toContain("if (!journal || !journal.ok)");
  });
});

describe("suspension d'un client", () => {
  it("relit aussi la liste des paiements du client, à jour, en plus de la recherche", () => {
    const src = lire("bo-action.js");
    expect(src).toContain("paiementDejaAbouti({ missionId: m.id, clientId: profileId, customerId: clientStripeSuspendu");
  });
});

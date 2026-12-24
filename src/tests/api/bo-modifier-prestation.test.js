// « Modifier » du back-office sur une prestation payée (revue du 24/12/2026).
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
const src = readFileSync(new URL("../../../api/bo-action.js", import.meta.url), "utf8");
const i = src.indexOf('if (action === "update_mission")');
const bloc = src.slice(i, src.indexOf('if (action === "adjust_cashback")', i));

describe("modifier une prestation depuis le back-office", () => {
  it("refuse heures et tarif d'une prestation payée, AVANT l'écriture", () => {
    const refus = bloc.indexOf("Cette prestation est déjà payée");
    expect(refus).toBeGreaterThan(0);
    expect(refus).toBeLessThan(bloc.indexOf("method:\"PATCH\""));
  });
  it("vérifie le créneau du prestataire quand la date change", () => {
    expect(bloc).toContain("conflitDeCreneau(nouvelle, autres)");
  });
  it("prévient le client et le prestataire d'une date ou d'une ville changée", () => {
    expect(bloc).toContain('title: "📅 Prestation modifiée"');
    expect(bloc).toContain("[actuelle.client_id, actuelle.prestataire_id]");
  });
});

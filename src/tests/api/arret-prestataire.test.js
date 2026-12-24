// Arrêt par le prestataire en pleine journée (23/12/2026).
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";

const src = readFileSync(new URL("../../../api/missions.js", import.meta.url), "utf8");
const debut = src.indexOf('if (action === "cancel_in_progress")');
const bloc = src.slice(debut, src.indexOf('if (action === "checkin_mission")', debut));
const ecran = readFileSync(new URL("../../components/presta-screens.jsx", import.meta.url), "utf8");

describe("arrêt par le prestataire", () => {
  it("seul le prestataire de la prestation peut s'arrêter par ce chemin", () => {
    expect(bloc).toMatch(/parPrestataire \? mission\.prestataire_id !== caller\.id : mission\.client_id !== caller\.id/);
  });
  it("heures faites au quart d'heure inférieur, pas à l'heure entamée", () => {
    expect(bloc).toContain("parPrestataire ? Math.floor(elapsedHours * 4) / 4 : Math.ceil(elapsedHours)");
  });
  it("frais de la part non faite rendus, et retirés du montant payé", () => {
    expect(bloc).toMatch(/heuresPerduesAjoutees \* tarifHoraire \+ fraisRendus/);
    expect(bloc).toMatch(/montant_total: Math\.max\(0, Math\.round\(\(totalClient - fraisRendus\) \* 100\) \/ 100\)/);
  });
  it("sur une série, la journée seulement ; jamais l'arrêt de la série", () => {
    expect(bloc).toContain("(!parPrestataire && req.body?.annuler_reste === true)");
    expect(bloc).toContain("!parPrestataire && req.body?.arreter_serie === true");
  });
  it("le portefeuille recrédité est celui du CLIENT, pas celui de l'appelant", () => {
    expect(bloc).not.toMatch(/profiles\?id=eq\.\$\{caller\.id\}/);
  });
  it("le client est prévenu ; le prestataire ne reçoit pas « interrompue par le client »", () => {
    expect(bloc).toContain('"Prestation arrêtée par le prestataire"');
    expect(bloc).toContain("if (RESEND_API_KEY && prestaEmail && !parPrestataire)");
  });
  it("le bouton existe sur la carte du prestataire", () => {
    expect(ecran).toContain("⏹ Je dois arrêter maintenant");
    expect(ecran).toContain('action:"cancel_in_progress", mission_id:m.id, par:"prestataire"');
  });
});

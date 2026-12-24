// Client absent à l'arrivée du prestataire (revue du 23/12/2026).
// CGPS art. 8.1 : « Si le Client ne se présente pas, le montant intégral de la
// prestation est dû au Prestataire. » Le client pouvait pourtant annuler — ou
// répondre « personne n'est venu » — après l'arrivée signalée à l'heure, et
// être remboursé, frais compris ; le prestataire venu ne touchait rien.
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { arriveeSignaleeATemps, seuilRetardMin } from "../../../api/_annulation.js";

const base = { status: "assigned", arrived_at: "2026-12-23T08:00:00Z", started_at: null, hours: 4, arrivee_localisation: "sur_place" };

describe("arrivée signalée à temps", () => {
  it("seuil : 25 % de la durée, entre 20 et 60 minutes", () => {
    expect(seuilRetardMin(1)).toBe(20);
    expect(seuilRetardMin(2)).toBe(30);
    expect(seuilRetardMin(4)).toBe(60);
    expect(seuilRetardMin(8)).toBe(60);
  });
  it("arrivé à l'heure, pas démarré : l'annulation n'est plus libre", () => {
    expect(arriveeSignaleeATemps(base)).toBe(true);
    expect(arriveeSignaleeATemps({ ...base, arrival_delay_minutes: 15 })).toBe(true);
  });
  it("arrivée NON prouvée : la parole du prestataire ne suffit pas", () => {
    for (const loc of ["eloignee", "position_absente", "adresse_introuvable", null]) {
      expect(arriveeSignaleeATemps({ ...base, arrivee_localisation: loc }), String(loc)).toBe(false);
    }
    // … sauf si le client a lui-même confirmé l'identité à l'arrivée.
    expect(arriveeSignaleeATemps({ ...base, arrivee_localisation: "eloignee", identite_statut: "confirmee" })).toBe(true);
  });
  it("arrivé au-delà du seuil : défaillance du prestataire, le client garde son droit", () => {
    expect(arriveeSignaleeATemps({ ...base, arrival_delay_minutes: 60 })).toBe(false);
    expect(arriveeSignaleeATemps({ ...base, hours: 1, arrival_delay_minutes: 25 })).toBe(false);
  });
  it("sans arrivée, démarrée, ou plus en cours : sans objet", () => {
    expect(arriveeSignaleeATemps({ ...base, arrived_at: null })).toBe(false);
    expect(arriveeSignaleeATemps({ ...base, started_at: "2026-12-23T08:05:00Z" })).toBe(false);
    expect(arriveeSignaleeATemps({ ...base, status: "completed" })).toBe(false);
    expect(arriveeSignaleeATemps(null)).toBe(false);
  });
});

describe("branchements", () => {
  const missions = readFileSync(new URL("../../../api/missions.js", import.meta.url), "utf8");
  const client = readFileSync(new URL("../../components/client-screens.jsx", import.meta.url), "utf8");
  const cron = readFileSync(new URL("../../../api/cron-reset-monthly.js", import.meta.url), "utf8");
  it("l'annulation client refuse, AVANT tout remboursement, et lit le retard d'arrivée", () => {
    const debut = missions.indexOf('if (action === "cancel_client")');
    const bloc = missions.slice(debut, missions.indexOf('if (action ===', debut + 30));
    expect(bloc).toContain("arrival_delay_minutes");
    expect(bloc).toContain("arrivee_localisation,identite_statut");
    const refus = bloc.indexOf("arriveeSignaleeATemps(mission)");
    expect(refus).toBeGreaterThan(0);
    expect(refus).toBeLessThan(bloc.indexOf("/v1/refunds") > 0 ? bloc.indexOf("/v1/refunds") : Infinity);
    expect(bloc).toContain('code: "arrivee_signalee"');
  });
  it("le litige est ouvert dans ce cas, et seulement lui", () => {
    expect(missions).toMatch(/mission\.validation_prestataire \|\| arriveeSignaleeATemps\(mission\)/);
  });
  it("l'écran du client bascule vers le signalement", () => {
    expect(client.match(/data\.code === "arrivee_signalee"/g)).toHaveLength(2);
    expect(client).toContain("Non, elle n'a pas eu lieu");
    expect(client.match(/arriveeSignaleeATemps\(selected\)/g)).toHaveLength(3);
  });
  it("les messages automatiques ne disent plus « arrivée non signalée » à qui l'a signalée", () => {
    expect(cron).toContain("started_at,arrived_at,arrival_delay_minutes,arrivee_localisation,identite_statut`");
    expect(cron).toContain('arriveeSignaleeATemps({ ...m, status: "assigned" })');
    expect(cron).toContain("Prestation non démarrée ⚠️");
    // Le prestataire suit la même règle que le client et que le serveur.
    expect(cron).toContain('const arrive = arriveeSignaleeATemps({ ...m, status: "assigned" });');
    expect(cron).toContain("Votre prestataire a signalé son arrivée sur place");
  });
});

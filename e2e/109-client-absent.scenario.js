// Client absent à l'arrivée du prestataire (revue du 23/12/2026).
//
// CGPS art. 8.1 : « Si le Client ne se présente pas, le montant intégral de la
// prestation est dû au Prestataire. » Le client pouvait pourtant annuler après
// l'arrivée signalée à l'heure, ou répondre « personne n'est venu » : il était
// remboursé, frais compris une fois le seuil de retard passé — le retard se
// mesurait à l'horloge, sans regarder l'arrivée — et le prestataire venu ne
// touchait rien. L'équipe tranche désormais, par un litige qui gèle le paiement.
import { test, expect } from "@playwright/test";
import { sql } from "./outils.js";
import { prestataireOperationnel, client, reservationPayee, api, paiementStripe } from "./fabrique.js";

test.describe.configure({ timeout: 180_000 });

// Une prestation de 4 h commencée il y a deux heures, prestataire arrivé.
async function arriveeSansDemarrage({ retardArrivee = null, localisation = "sur_place" } = {}) {
  const p = await prestataireOperationnel();
  const c = await client();
  const m = await reservationPayee({ prestataire: p, client: c, debutMs: Date.now() - 2 * 3600e3, heures: 4 });
  const ok = await api("/api/missions", { action: "respond_mission", mission_id: m.id, response: "accept" }, p.jeton);
  expect(ok.statut, ok.texte.slice(0, 200)).toBe(200);
  await sql(`update missions set arrived_at = now() - interval '2 hours', arrivee_localisation = ${localisation ? `'${localisation}'` : "null"}${retardArrivee !== null ? `, arrival_delay_minutes = ${retardArrivee}` : ""} where id = '${m.id}'`);
  return { p, c, m };
}

test("pointage depuis ailleurs (téléphone loin de l'adresse) : la parole du prestataire ne suffit pas, le client est remboursé", async () => {
  const { c, m } = await arriveeSansDemarrage({ localisation: "eloignee" });
  const annul = await api("/api/missions", { action: "cancel_client", mission_id: m.id, motif: "absence_prestataire" }, c.jeton);
  expect(annul.statut, annul.texte.slice(0, 200)).toBe(200);
  const pi = await paiementStripe(m.paymentIntent);
  expect(pi.rembourse, "retard passé, arrivée non prouvée : tout est rendu").toBe(pi.preleve);
});

test("prestataire arrivé à l'heure, position sur place, client absent : ni annulation ni « personne n'est venu » ne remboursent d'office", async () => {
  const { c, m } = await arriveeSansDemarrage();

  const annul = await api("/api/missions", { action: "cancel_client", mission_id: m.id }, c.jeton);
  expect(annul.statut, annul.texte.slice(0, 200)).toBe(409);
  expect(annul.json?.code).toBe("arrivee_signalee");
  const absent = await api("/api/missions", { action: "cancel_client", mission_id: m.id, motif: "absence_prestataire" }, c.jeton);
  expect(absent.json?.code).toBe("arrivee_signalee");
  expect((await paiementStripe(m.paymentIntent)).rembourse, "rien n'est rendu sans examen").toBe(0);
  const [l] = await sql(`select status from missions where id = '${m.id}'`);
  expect(l.status).toBe("assigned");

  // Le recours : un litige, qui gèle le paiement jusqu'à la décision de l'équipe.
  const litige = await api("/api/missions", { action: "dispute", mission_id: m.id, message: "La prestation n'a pas eu lieu." }, c.jeton);
  expect(litige.statut, litige.texte.slice(0, 200)).toBe(200);
  const [d] = await sql(`select status from missions where id = '${m.id}'`);
  expect(d.status).toBe("disputed");
});

test("prestataire arrivé bien après le seuil : le client garde le droit d'annuler sans frais", async () => {
  const { c, m } = await arriveeSansDemarrage({ retardArrivee: 90 });
  const annul = await api("/api/missions", { action: "cancel_client", mission_id: m.id }, c.jeton);
  expect(annul.statut, annul.texte.slice(0, 200)).toBe(200);
  const pi = await paiementStripe(m.paymentIntent);
  expect(pi.rembourse, "défaillance du prestataire : tout est rendu").toBe(pi.preleve);
});

test("aucune arrivée signalée : la règle d'avant ne change pas, et le litige reste fermé avant la fin", async () => {
  const p = await prestataireOperationnel();
  const c = await client();
  const m = await reservationPayee({ prestataire: p, client: c, debutMs: Date.now() - 2 * 3600e3, heures: 4 });
  await api("/api/missions", { action: "respond_mission", mission_id: m.id, response: "accept" }, p.jeton);
  const litige = await api("/api/missions", { action: "dispute", mission_id: m.id, message: "Test" }, c.jeton);
  expect(litige.statut).toBe(400);
  const annul = await api("/api/missions", { action: "cancel_client", mission_id: m.id, motif: "absence_prestataire" }, c.jeton);
  expect(annul.statut, annul.texte.slice(0, 200)).toBe(200);
});

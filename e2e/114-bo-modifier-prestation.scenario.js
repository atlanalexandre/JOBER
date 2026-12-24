// « Modifier » une prestation depuis le back-office (revue du 24/12/2026).
// Les heures et le tarif d'une prestation déjà payée se changeaient sans aucun
// ajustement d'argent, et la date sans prévenir personne.
import { test, expect } from "@playwright/test";
import { sql } from "./outils.js";
import { prestataireOperationnel, client, reservationPayee, api, bo } from "./fabrique.js";

test.describe.configure({ timeout: 180_000 });

const plus = (jours) => new Date(Date.now() + jours * 864e5).toLocaleDateString("fr-CA", { timeZone: "Europe/Paris" });

async function acceptee() {
  const p = await prestataireOperationnel();
  const c = await client();
  const m = await reservationPayee({ prestataire: p, client: c, dansJours: 5, heures: 4 });
  const ok = await api("/api/missions", { action: "respond_mission", mission_id: m.id, response: "accept" }, p.jeton);
  expect(ok.statut, ok.texte.slice(0, 200)).toBe(200);
  const [l] = await sql(`select date::text, hours, tarif_horaire from missions where id = '${m.id}'`);
  return { p, c, m, l };
}

test("prestation payée : heures et tarif ne se réécrivent pas", async () => {
  const { m, l } = await acceptee();
  const r = await bo("update_mission", { mission_id: m.id, hours: 6, avant: { hours: l.hours } });
  expect(r.statut, r.texte.slice(0, 200)).toBe(409);
  expect(r.json?.error).toMatch(/déjà payée/);
  const [apres] = await sql(`select hours from missions where id = '${m.id}'`);
  expect(Number(apres.hours)).toBe(Number(l.hours));
});

test("date changée : le client et le prestataire sont prévenus", async () => {
  const { p, c, m, l } = await acceptee();
  const nouvelle = plus(9);
  const r = await bo("update_mission", { mission_id: m.id, date: nouvelle, avant: { date: l.date } });
  expect(r.statut, r.texte.slice(0, 200)).toBe(200);
  const n = await sql(`select user_id from notifications where ref_id = '${m.id}' and title = '📅 Prestation modifiée'`);
  expect(n.map(x => x.user_id).sort()).toEqual([c.id, p.id].sort());
});

test("date changée sur un créneau déjà pris par le prestataire : refusée", async () => {
  const { p, c, m, l } = await acceptee();
  const autre = await reservationPayee({ prestataire: p, client: c, dansJours: 9, heures: 4 });
  await api("/api/missions", { action: "respond_mission", mission_id: autre.id, response: "accept" }, p.jeton);
  const [a] = await sql(`select date::text from missions where id = '${autre.id}'`);
  const r = await bo("update_mission", { mission_id: m.id, date: a.date, avant: { date: l.date } });
  expect(r.statut, r.texte.slice(0, 200)).toBe(409);
  expect(r.json?.error).toMatch(/déjà une prestation sur ce créneau/);
});

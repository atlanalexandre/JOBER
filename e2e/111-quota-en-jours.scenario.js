// Le quota se compte en jours (CGPS 6B.2) — revue du 23/12/2026. La base comptait
// des prestations, y compris celle qu'on accepte : à un jour restant sur deux,
// une prestation d'un jour était refusée ; à deux jours restants, une série de
// dix jours passait.
import { test, expect } from "@playwright/test";
import { sql } from "./outils.js";
import { prestataireOperationnel, client, reservationPayee, api } from "./fabrique.js";

test.describe.configure({ timeout: 180_000 });

test("un jour restant : une prestation d'un jour est acceptée", async () => {
  const c = await client();
  const p = await prestataireOperationnel();
  const m = await reservationPayee({ prestataire: p, client: c, heures: 4 });
  await sql(`update profiles set missions_completed_month = 1, trial_exhausted = false where id = '${p.id}'`);
  const r = await api("/api/missions", { action: "respond_mission", mission_id: m.id, response: "accept" }, p.jeton);
  expect(r.statut, r.texte.slice(0, 200)).toBe(200);
});

test("deux jours restants : une série de dix jours est refusée, avec le compte des jours", async () => {
  const c = await client();
  const p = await prestataireOperationnel();
  const s = await reservationPayee({ prestataire: p, client: c, heures: 24, dansJours: 10 });
  await sql(`update missions set hours = 6, date_debut = date, date_fin = date + 9 where id = '${s.id}'`);
  await sql(`update profiles set missions_completed_month = 0, trial_exhausted = false where id = '${p.id}'`);
  const r = await api("/api/missions", { action: "respond_mission", mission_id: s.id, response: "accept" }, p.jeton);
  expect(r.statut, r.texte.slice(0, 200)).toBe(403);
  expect(r.json?.error).toMatch(/compte (10|[0-9]+) jours en /);
  const plan = await api("/api/missions", { action: "refresh_plan" }, p.jeton);
  expect(plan.json?.jours_utilises, "rien d'accepté, rien de fait").toBe(0);
});

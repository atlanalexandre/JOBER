// Report de date par le client (décision du 23/12/2026) : une fois, plus de
// 24 h avant, dans les 30 jours ; effectif si le prestataire accepte. Aucun
// mouvement d'argent. Avant la migration 2026-12-23_missions_report_date.sql,
// la demande répond 503 « pas encore disponible ».
import { test, expect } from "@playwright/test";
import { sql } from "./outils.js";
import { prestataireOperationnel, client, reservationPayee, api, paiementStripe } from "./fabrique.js";

test.describe.configure({ timeout: 180_000 });

const plus = (jours) => new Date(Date.now() + jours * 864e5).toLocaleDateString("fr-CA", { timeZone: "Europe/Paris" });

async function reservationAcceptee() {
  const p = await prestataireOperationnel();
  const c = await client();
  const m = await reservationPayee({ prestataire: p, client: c, dansJours: 5, heures: 4 });
  const ok = await api("/api/missions", { action: "respond_mission", mission_id: m.id, response: "accept" }, p.jeton);
  expect(ok.statut, ok.texte.slice(0, 200)).toBe(200);
  return { p, c, m };
}

test("le client demande, le prestataire accepte : la date change, une seule fois, sans débit ni remboursement", async () => {
  const { p, c, m } = await reservationAcceptee();
  const nouvelle = plus(9);
  const d = await api("/api/missions", { action: "demander_report", mission_id: m.id, date: nouvelle, heure_debut: "14:00" }, c.jeton);
  expect(d.statut, d.texte.slice(0, 200)).toBe(200);
  const deux = await api("/api/missions", { action: "demander_report", mission_id: m.id, date: plus(10) }, c.jeton);
  expect(deux.statut, "une demande à la fois").toBe(409);
  const intrus = await api("/api/missions", { action: "repondre_report", mission_id: m.id, reponse: "accept" }, c.jeton);
  expect(intrus.statut, "seul le prestataire répond").toBe(403);

  const r = await api("/api/missions", { action: "repondre_report", mission_id: m.id, reponse: "accept" }, p.jeton);
  expect(r.statut, r.texte.slice(0, 200)).toBe(200);
  const [l] = await sql(`select date::text, heure_debut, reports_faits, report_demande from missions where id = '${m.id}'`);
  expect(String(l.date).slice(0, 10)).toBe(nouvelle);
  expect(String(l.heure_debut).slice(0, 5)).toBe("14:00");
  expect(l.reports_faits).toBe(1);
  expect(l.report_demande).toBeNull();
  expect((await paiementStripe(m.paymentIntent)).rembourse, "rien n'est remboursé").toBe(0);

  const encore = await api("/api/missions", { action: "demander_report", mission_id: m.id, date: plus(12) }, c.jeton);
  expect(encore.statut, "un seul report par réservation").toBe(409);
});

test("le prestataire refuse : la date ne change pas, le client est prévenu", async () => {
  const { p, c, m } = await reservationAcceptee();
  const [avant] = await sql(`select date::text from missions where id = '${m.id}'`);
  await api("/api/missions", { action: "demander_report", mission_id: m.id, date: plus(8) }, c.jeton);
  const r = await api("/api/missions", { action: "repondre_report", mission_id: m.id, reponse: "refuse" }, p.jeton);
  expect(r.statut, r.texte.slice(0, 200)).toBe(200);
  const [l] = await sql(`select date::text, reports_faits, report_demande from missions where id = '${m.id}'`);
  expect(l.date).toBe(avant.date);
  expect(l.reports_faits).toBe(0);
  expect(l.report_demande).toBeNull();
  const n = await sql(`select count(*)::int n from notifications where user_id = '${c.id}' and title = '📅 Report refusé'`);
  expect(n[0].n).toBe(1);
});

test("refusé à moins de 24 h, ou au-delà de 30 jours", async () => {
  const { c, m } = await reservationAcceptee();
  const loin = await api("/api/missions", { action: "demander_report", mission_id: m.id, date: plus(40) }, c.jeton);
  expect(loin.statut).toBe(409);
  expect(loin.json?.error).toMatch(/30 jours/);
  await sql(`update missions set date = '${plus(0)}' where id = '${m.id}'`);
  const tard = await api("/api/missions", { action: "demander_report", mission_id: m.id, date: plus(3) }, c.jeton);
  expect(tard.statut).toBe(409);
  expect(tard.json?.error).toMatch(/moins de 24 h/);
});

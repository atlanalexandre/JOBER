// Arrêt par le prestataire en pleine journée (malade, blessé) — décision du
// propriétaire du projet du 23/12/2026. Il n'avait aucun moyen d'arrêter : ni
// confirmer une fin anticipée, ni annuler une prestation commencée. Désormais :
// les heures faites lui sont payées (au quart d'heure inférieur), le reste est
// rendu au client, frais de service de cette part compris.
import { test, expect } from "@playwright/test";
import { sql } from "./outils.js";
import { prestataireOperationnel, client, reservationPayee, api, paiementStripe } from "./fabrique.js";

test.describe.configure({ timeout: 200_000 });

function paris(decalageJours, heuresAvant) {
  const d = new Date(Date.now() + decalageJours * 864e5 - heuresAvant * 3600e3);
  return {
    date: d.toLocaleDateString("fr-CA", { timeZone: "Europe/Paris" }),
    heure: new Date(Date.now() - heuresAvant * 3600e3).toLocaleTimeString("en-GB", { timeZone: "Europe/Paris", hour: "2-digit", minute: "2-digit" }),
  };
}

async function prestationAcceptee(heures = 6) {
  const p = await prestataireOperationnel();
  const c = await client();
  const m = await reservationPayee({ prestataire: p, client: c, heures });
  const ok = await api("/api/missions", { action: "respond_mission", mission_id: m.id, response: "accept" }, p.jeton);
  expect(ok.statut, ok.texte.slice(0, 200)).toBe(200);
  return { p, c, m };
}

test("prestation d'un jour : 2 h faites sur 6, payées ; 4 h et leurs frais rendus au client", async () => {
  const { p, c, m } = await prestationAcceptee(6);
  const ilYa2h = paris(0, 2.1);
  await sql(`update missions set date = '${ilYa2h.date}', date_debut = '${ilYa2h.date}', date_fin = '${ilYa2h.date}',
             heure_debut = '${ilYa2h.heure}', arrived_at = now() - interval '130 minutes', started_at = now() - interval '126 minutes' where id = '${m.id}'`);
  const [avant] = await sql(`select montant_total, tarif_horaire from missions where id = '${m.id}'`);

  // Le client ne peut pas se servir de ce chemin pour le prestataire.
  const intrus = await api("/api/missions", { action: "cancel_in_progress", mission_id: m.id, par: "prestataire" }, c.jeton);
  expect(intrus.statut).toBe(403);

  const r = await api("/api/missions", { action: "cancel_in_progress", mission_id: m.id, par: "prestataire" }, p.jeton);
  expect(r.statut, r.texte.slice(0, 300)).toBe(200);
  expect(r.json.heuresDuJour, "au quart d'heure inférieur, pas à l'heure entamée").toBe(2);
  const tarif = Number(avant.tarif_horaire);
  const fraisInitiaux = Number(avant.montant_total) - 6 * tarif;
  const attendu = Math.round((4 * tarif + fraisInitiaux * 4 / 6) * 100) / 100;
  expect(r.json.remboursement).toBeCloseTo(attendu, 2);

  const [l] = await sql(`select status, payout_amount, payout_status, montant_total from missions where id = '${m.id}'`);
  expect(l.status).toBe("completed");
  expect(Number(l.payout_amount)).toBeCloseTo(2 * tarif, 2);
  expect(Number(l.montant_total), "le client n'a plus payé que la part faite et ses frais").toBeCloseTo(Number(avant.montant_total) - attendu, 2);
  const pi = await paiementStripe(m.paymentIntent);
  expect(pi.rembourse / 100).toBeCloseTo(attendu, 2);

  const notif = await sql(`select title from notifications where user_id = '${c.id}' and title = 'Prestation arrêtée par le prestataire'`);
  expect(notif.length, "le client est prévenu").toBe(1);
});

test("série : seule la journée en cours s'arrête, les suivantes sont maintenues", async () => {
  const { p, m } = await prestationAcceptee(6);
  const hier = paris(-1, 0), apresDemain = paris(2, 0), ilYa1h = paris(0, 1.1);
  await sql(`update missions set date = '${hier.date}', date_debut = '${hier.date}', date_fin = '${apresDemain.date}',
             heure_debut = '${ilYa1h.heure}', arrived_at = now() - interval '26 hours', started_at = now() - interval '26 hours' where id = '${m.id}'`);
  const r = await api("/api/missions", { action: "cancel_in_progress", mission_id: m.id, par: "prestataire" }, p.jeton);
  expect(r.statut, r.texte.slice(0, 300)).toBe(200);
  expect(r.json.annulee).toBe(false);
  const [l] = await sql(`select status, heures_perdues from missions where id = '${m.id}'`);
  expect(l.status).toBe("assigned");
  expect(Number(l.heures_perdues)).toBe(5);
  // Une seconde fois : refusée, rien ne double.
  const r2 = await api("/api/missions", { action: "cancel_in_progress", mission_id: m.id, par: "prestataire" }, p.jeton);
  expect(r2.statut).toBe(409);
});

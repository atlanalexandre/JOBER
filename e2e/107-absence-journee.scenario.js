// Absence d'une journée sur une prestation de plusieurs jours (23/12/2026).
//
// Une série ne vérifiait la présence du prestataire que le premier jour : absent un
// autre jour, la journée était facturée, versée et portée sur la facture. Le
// prestataire la déclare désormais, ou le client la signale le jour même : elle est
// rendue au client (prix et part des frais), ni versée, ni comptée au quota.
//
// Demande la migration 2026-12-23_missions_jours_absents.sql sur la recette.
import { test, expect } from "@playwright/test";
import { sql } from "./outils.js";
import { prestataireOperationnel, client, reservationPayee, paiementStripe, api } from "./fabrique.js";
import { montantsDeCloture } from "../api/_cloture.js";

test.describe.configure({ timeout: 240_000 });

const centimes = (e) => Math.round(Number(e) * 100);
/** Date et heure de Paris, décalées de `decalageJours` jours et de `heuresAvant` heures. */
function paris(decalageJours, heuresAvant = 0) {
  const d = new Date(Date.now() + decalageJours * 864e5 - heuresAvant * 3600e3);
  return {
    date: d.toLocaleDateString("fr-CA", { timeZone: "Europe/Paris" }),
    heure: new Date(Date.now() - heuresAvant * 3600e3).toLocaleTimeString("en-GB", { timeZone: "Europe/Paris", hour: "2-digit", minute: "2-digit" }),
  };
}

// Série de quatre jours (hier → après-demain), 6 h par jour, commencée hier, journée
// du jour commencée il y a 2 h. Payée comme 24 h : la part prévue (6 h × 4 jours)
// correspond au paiement, et ses frais se répartissent sur les quatre jours.
async function serie() {
  const p = await prestataireOperationnel();
  const c = await client();
  const m = await reservationPayee({ prestataire: p, client: c, heures: 24 });
  const ok = await api("/api/missions", { action: "respond_mission", mission_id: m.id, response: "accept" }, p.jeton);
  expect(ok.statut, ok.texte.slice(0, 200)).toBe(200);
  const hier = paris(-1), apresDemain = paris(2), ilYa2h = paris(0, 2);
  await sql(`update missions set hours = 6, date = '${hier.date}', date_debut = '${hier.date}', date_fin = '${apresDemain.date}',
             heure_debut = '${ilYa2h.heure}', started_at = now() - interval '26 hours', arrived_at = now() - interval '26 hours'
             where id = '${m.id}'`);
  const [l] = await sql(`select montant_total, tarif_horaire from missions where id = '${m.id}'`);
  const prix = Number(l.montant_total), tarif = Number(l.tarif_horaire);
  const frais = Math.round((prix - 24 * tarif) * 100) / 100;
  return { p, c, m, prix, tarif, frais, jours: { hier: hier.date, aujourdhui: paris(0).date, demain: paris(1).date, apresDemain: apresDemain.date } };
}

test("le prestataire déclare une journée à venir : rendue au client, prix et frais, une seule fois", async () => {
  const { p, c, m, prix, tarif, frais, jours } = await serie();
  const r = await api("/api/missions", { action: "declarer_absence", mission_id: m.id, jour: jours.demain }, p.jeton);
  expect(r.statut, r.texte.slice(0, 300)).toBe(200);
  const fraisJour = Math.round((frais / 4) * 100) / 100;
  expect((await paiementStripe(m.paymentIntent)).rembourse, "rendu : 6 h et un quart des frais").toBe(centimes(6 * tarif + fraisJour));

  const [l] = await sql(`select heures_perdues, montant_total, jours_absents from missions where id = '${m.id}'`);
  expect(Number(l.heures_perdues)).toBe(6);
  expect(Number(l.montant_total)).toBe(Math.round((prix - fraisJour) * 100) / 100);
  expect(l.jours_absents.map(e => e.jour)).toEqual([jours.demain]);
  expect(l.jours_absents[0].par).toBe("prestataire");

  // Une seconde fois : refusée, rien de plus n'est rendu.
  const r2 = await api("/api/missions", { action: "declarer_absence", mission_id: m.id, jour: jours.demain }, p.jeton);
  expect(r2.statut).toBe(409);
  expect((await paiementStripe(m.paymentIntent)).rembourse).toBe(centimes(6 * tarif + fraisJour));

  // Le client est prévenu.
  const [n] = await sql(`select count(*)::int n from notifications where user_id = '${c.id}' and title like '%Journée annulée par le prestataire%'`);
  expect(n.n).toBe(1);

  // La clôture tombe juste : rendu + versé + frais retenus = payé.
  const [f] = await sql(`select * from missions where id = '${m.id}'`);
  const cl = montantsDeCloture(f);
  expect(cl.partPrestataire, "versé : trois journées").toBe(Math.round(18 * tarif * 100) / 100);
  expect(centimes(6 * tarif + fraisJour) + centimes(cl.partPrestataire) + centimes(cl.fraisService)).toBe(centimes(prix));
});

test("refusé : le premier jour, une journée passée, une série pas commencée, un tiers", async () => {
  const { p, c, m, jours } = await serie();
  for (const jour of [jours.hier]) {
    const r = await api("/api/missions", { action: "declarer_absence", mission_id: m.id, jour }, p.jeton);
    expect(r.statut, `${jour} : ${r.texte.slice(0, 200)}`).toBe(409);
  }
  // Le client ne signale que le jour même.
  const rc = await api("/api/missions", { action: "declarer_absence", mission_id: m.id, jour: jours.demain }, c.jeton);
  expect(rc.statut, rc.texte.slice(0, 200)).toBe(409);
  // Un autre client : interdit.
  const autre = await client();
  const ra = await api("/api/missions", { action: "declarer_absence", mission_id: m.id, jour: jours.demain }, autre.jeton);
  expect(ra.statut).toBe(403);
  // Série pas encore commencée : le remplacement ou l'annulation s'en chargent.
  await sql(`update missions set started_at = null where id = '${m.id}'`);
  const rs = await api("/api/missions", { action: "declarer_absence", mission_id: m.id, jour: jours.demain }, p.jeton);
  expect(rs.statut, rs.texte.slice(0, 200)).toBe(409);
  expect((await paiementStripe(m.paymentIntent)).rembourse, "rien n'a été rendu").toBe(0);
});

test("le client signale l'absence du jour ; l'interrompre ensuite ne la rend pas deux fois", async () => {
  const { p, c, m, tarif, frais, jours } = await serie();
  const r = await api("/api/missions", { action: "declarer_absence", mission_id: m.id, jour: jours.aujourdhui }, c.jeton);
  expect(r.statut, r.texte.slice(0, 300)).toBe(200);
  const fraisJour = Math.round((frais / 4) * 100) / 100;
  const [n] = await sql(`select count(*)::int n from notifications where user_id = '${p.id}' and title like '%Journée signalée par le client%'`);
  expect(n.n, "le prestataire est prévenu").toBe(1);

  // « Arrêter seulement aujourd'hui » : la journée est déjà rendue.
  const r1 = await api("/api/missions", { action: "cancel_in_progress", mission_id: m.id, annuler_reste: false }, c.jeton);
  expect(r1.statut, r1.texte.slice(0, 200)).toBe(409);
  // « Tout arrêter » : seules les deux journées suivantes sont rendues en plus.
  const r2 = await api("/api/missions", { action: "cancel_in_progress", mission_id: m.id, annuler_reste: true }, c.jeton);
  expect(r2.statut, r2.texte.slice(0, 300)).toBe(200);
  const [l] = await sql(`select heures_perdues from missions where id = '${m.id}'`);
  expect(Number(l.heures_perdues), "aujourd'hui (absent) + demain + après-demain, pas plus").toBe(18);
  expect((await paiementStripe(m.paymentIntent)).rembourse).toBe(centimes(6 * tarif + fraisJour) + centimes(12 * tarif));
});

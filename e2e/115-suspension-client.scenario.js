// Suspension d'un CLIENT : ses réservations à venir (décision du 24/12/2026).
// Elles restaient prévues sans que le prestataire le sache : il pouvait
// travailler pour un compte suspendu pour fraude. Celles qui n'ont pas commencé
// sont annulées, remboursées en entier, et le prestataire est prévenu.
import { test, expect } from "@playwright/test";
import { sql } from "./outils.js";
import { prestataireOperationnel, client, reservationPayee, paiementStripe, api, bo } from "./fabrique.js";

test.describe.configure({ timeout: 240_000 });

test("client suspendu : ses réservations à venir sont annulées, remboursées, et les prestataires prévenus", async () => {
  const p = await prestataireOperationnel();
  const c = await client();
  const m = await reservationPayee({ prestataire: p, client: c, dansJours: 5 });
  const ok = await api("/api/missions", { action: "respond_mission", mission_id: m.id, response: "accept" }, p.jeton);
  expect(ok.statut, ok.texte.slice(0, 200)).toBe(200);

  const r = await bo("suspend", { profileId: c.id, reason: "Scénario de recette : suspension conservatoire d'un client" });
  expect(r.statut, r.texte.slice(0, 300)).toBe(200);
  expect(r.json.annulees).toBe(1);
  expect(r.json.echecs).toEqual([]);

  const [l] = await sql(`select status from missions where id = '${m.id}'`);
  expect(l.status).toBe("cancelled");
  const pi = await paiementStripe(m.paymentIntent);
  expect(pi.rembourse, "remboursement intégral, frais compris").toBe(pi.preleve);
  const [n] = await sql(`select body from notifications where user_id = '${p.id}' and ref_id = '${m.id}' and title = 'Prestation annulée par ALANE'`);
  expect(n?.body, "le prestataire est prévenu").toMatch(/ne vous déplacez pas/);
  expect(n.body, "sans le motif de la suspension").not.toMatch(/recette|suspen/i);
});

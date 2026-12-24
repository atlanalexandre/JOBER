// Paiement intégralement remboursé hors d'ALANE : le prestataire n'est pas payé
// sur cet argent (revue du 24/12/2026).
//
// Un remboursement fait à la main dans le tableau de bord Stripe ne prévient
// personne. Le versement est donc vérifié au moment de partir. Le remboursement
// est simulé ici par celui du back-office, puis le versement est remis « dû »
// en base, comme si rien ne l'avait annulé.
import { test, expect } from "@playwright/test";
import { sql } from "./outils.js";
import { prestataireOperationnel, client, reservationPayee, bo, tachePlanifiee } from "./fabrique.js";

test.describe.configure({ timeout: 240_000 });

test("versement dû sur un paiement remboursé en entier : retenu, aucun virement", async () => {
  const p = await prestataireOperationnel();
  const c = await client();
  const m = await reservationPayee({ prestataire: p, client: c });
  const r = await bo("manual_refund", { mission_id: m.id, reason: "Recette versement" });
  expect(r.statut, r.texte.slice(0, 200)).toBe(200);
  await sql(`update missions set status = 'completed', payout_status = 'pending', payout_amount = 20,
      payout_due_at = now() - interval '1 hour', payout_hold_reason = null, payout_hold_until = null where id = '${m.id}'`);

  // Le contrôle a lieu juste avant le virement, donc après celui du compte de
  // virement : les prestataires de recette n'en ont pas d'actif. Il est
  // déclaré actif le temps du passage, puis rétabli.
  const [{ stripe_account_status: statutAvant }] = await sql(`select stripe_account_status from profiles where id = '${p.id}'`);
  await sql(`update profiles set stripe_account_status = 'enabled' where id = '${p.id}'`);
  let t;
  try {
    t = await tachePlanifiee();
  } finally {
    await sql(`update profiles set stripe_account_status = ${statutAvant ? `'${statutAvant}'` : "null"} where id = '${p.id}'`);
  }
  expect(t.statut, t.texte.slice(0, 200)).toBe(200);
  const [e] = await sql(`select payout_status, stripe_transfer_id from missions where id = '${m.id}'`);
  expect(e.stripe_transfer_id, "aucun virement").toBeNull();
  expect(e.payout_status).toBe("held");
});

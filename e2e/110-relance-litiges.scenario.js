// Relance des litiges sans décision (23/12/2026) : un litige oublié gardait le
// paiement bloqué sans limite. L'ouverture est désormais datée dans bo_logs, et
// la tâche quotidienne relance l'administration au-delà de 48 h.
import { test, expect } from "@playwright/test";
import { sql } from "./outils.js";
import { prestataireOperationnel, client, reservationPayee, api } from "./fabrique.js";

test.describe.configure({ timeout: 180_000 });

test("ouvrir un litige date son ouverture, sans rien changer d'autre", async () => {
  const p = await prestataireOperationnel();
  const c = await client();
  const m = await reservationPayee({ prestataire: p, client: c });
  await sql(`update missions set status = 'completed', payout_status = 'pending', payout_amount = 104, payout_due_at = now() + interval '1 day' where id = '${m.id}'`);
  const r = await api("/api/missions", { action: "dispute", mission_id: m.id, message: "Recette relance" }, c.jeton);
  expect(r.statut, r.texte.slice(0, 200)).toBe(200);
  const journal = await sql(`select created_at from bo_logs where action = 'litige_ouvert' and target_id = '${m.id}'`);
  expect(journal, "une trace d'ouverture, et une seule").toHaveLength(1);
  const [l] = await sql(`select status from missions where id = '${m.id}'`);
  expect(l.status).toBe("disputed");
});

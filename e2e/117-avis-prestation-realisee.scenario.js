// Un avis ne porte que sur une prestation qui a eu lieu (revue du 24/12/2026).
import { test, expect } from "@playwright/test";
import { sql } from "./outils.js";
import { prestataireOperationnel, client, reservationPayee, bo, api } from "./fabrique.js";

test.describe.configure({ timeout: 180_000 });

test("remboursée avant d'avoir commencé : pas d'avis possible ; réalisée : avis accepté", async () => {
  const p = await prestataireOperationnel();
  const c = await client();
  const m = await reservationPayee({ prestataire: p, client: c });
  const r = await bo("manual_refund", { mission_id: m.id, reason: "Recette avis" });
  expect(r.statut, r.texte.slice(0, 200)).toBe(200);
  const refus = await api("/api/missions", { action: "submit_rating", mission_id: m.id, rating: 1, comment: "jamais venu" }, c.jeton);
  expect(refus.statut, refus.texte.slice(0, 200)).toBe(400);
  const n = await sql(`select count(*)::int as n from ratings where mission_id = '${m.id}'`);
  expect(n[0].n).toBe(0);

  const m2 = await reservationPayee({ prestataire: p, client: c });
  await sql(`update missions set status = 'completed', started_at = now() - interval '3 hours' where id = '${m2.id}'`);
  const ok = await api("/api/missions", { action: "submit_rating", mission_id: m2.id, rating: 5 }, c.jeton);
  expect(ok.statut, ok.texte.slice(0, 200)).toBe(200);
});

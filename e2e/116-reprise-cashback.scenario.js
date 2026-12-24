// Reprise du cashback gagné sur une prestation remboursée (revue du 24/12/2026).
//
// Le cashback est crédité à la validation. Une prestation ensuite remboursée
// laissait au client le cashback calculé sur une somme qui lui était rendue.
// Il est désormais repris, dans la même proportion, sans rendre le solde négatif.
//
// Demande la migration 2026-12-24_missions_cashback_gagne.sql.
import { test, expect } from "@playwright/test";
import { sql } from "./outils.js";
import { prestataireOperationnel, client, reservationPayee, bo } from "./fabrique.js";

test.describe.configure({ timeout: 180_000 });

const solde = async id => Number((await sql(`select cashback_balance from profiles where id = '${id}'`))[0].cashback_balance || 0);

test("validée puis remboursée : le cashback gagné est retiré du solde, une seule fois", async () => {
  const p = await prestataireOperationnel();
  const c = await client();
  const m = await reservationPayee({ prestataire: p, client: c });
  await sql(`update profiles set cashback_balance = 10 where id = '${c.id}'`);

  const v = await bo("force_complete_mission", { mission_id: m.id });
  expect(v.statut, v.texte.slice(0, 200)).toBe(200);
  const gagne = Number(v.json.cashback);
  expect(gagne, "la validation crédite un cashback").toBeGreaterThan(0);
  const [l] = await sql(`select cashback_gagne from missions where id = '${m.id}'`);
  expect(Number(l.cashback_gagne), "retenu sur la prestation").toBeCloseTo(gagne, 2);
  expect(await solde(c.id)).toBeCloseTo(10 + gagne, 2);

  const r = await bo("manual_refund", { mission_id: m.id, reason: "Recette reprise cashback" });
  expect(r.statut, r.texte.slice(0, 200)).toBe(200);
  expect(await solde(c.id), "repris en entier").toBeCloseTo(10, 2);
  const [apres] = await sql(`select cashback_gagne from missions where id = '${m.id}'`);
  expect(Number(apres.cashback_gagne)).toBe(0);
  const avis = await sql(`select count(*)::int as n from notifications where user_id = '${c.id}' and title = 'Cashback ajusté'`);
  expect(avis[0].n).toBe(1);

  // Un second remboursement ne reprend rien de plus.
  const r2 = await bo("manual_refund", { mission_id: m.id, reason: "Recette reprise cashback" });
  expect(r2.statut, r2.texte.slice(0, 200)).toBe(200);
  expect(await solde(c.id)).toBeCloseTo(10, 2);
});

test("cashback déjà dépensé : le solde s'arrête à zéro, jamais en négatif", async () => {
  const p = await prestataireOperationnel();
  const c = await client();
  const m = await reservationPayee({ prestataire: p, client: c });
  await sql(`update profiles set cashback_balance = 0 where id = '${c.id}'`);
  const v = await bo("force_complete_mission", { mission_id: m.id });
  expect(v.statut, v.texte.slice(0, 200)).toBe(200);
  expect(Number(v.json.cashback)).toBeGreaterThan(0);
  // Le client a tout dépensé entre-temps.
  await sql(`update profiles set cashback_balance = 0 where id = '${c.id}'`);

  const r = await bo("manual_refund", { mission_id: m.id, reason: "Recette reprise cashback" });
  expect(r.statut, r.texte.slice(0, 200)).toBe(200);
  expect(await solde(c.id)).toBe(0);
});

// Avoir après le remboursement d'une prestation déjà facturée (revue du 23/12/2026).
//
// Une facture numérotée ne se modifie pas. Le client remboursé après l'avoir
// téléchargée gardait une facture valable pour le montant entier, et le
// prestataire un chiffre d'affaires qu'il n'avait pas touché : rien n'émettait
// l'avoir qui la corrige.
import { test, expect } from "@playwright/test";
import { sql, appelApi } from "./outils.js";
import { prestataireOperationnel, client, reservationPayee, bo, api } from "./fabrique.js";

test.describe.configure({ timeout: 180_000 });

const ouvrirFacture = async (missionId, jeton) => {
  const t = await api("/api/missions", { action: "generate_invoice_token", mission_id: missionId }, jeton);
  expect(t.statut, t.texte.slice(0, 200)).toBe(200);
  const doc = await appelApi(`/api/invoice?mission_id=${missionId}&token=${encodeURIComponent(t.json.token)}`);
  expect(doc.statut, doc.texte.slice(0, 300)).toBe(200);
  return doc.texte;
};

test("facturée puis remboursée par le back-office : un avoir total, visible des deux côtés, émis une seule fois", async () => {
  const p = await prestataireOperationnel();
  const c = await client();
  const m = await reservationPayee({ prestataire: p, client: c });
  await sql(`update missions set status = 'completed' where id = '${m.id}'`);

  // Le client télécharge sa facture : elle reçoit son numéro et son archive.
  const avant = await ouvrirFacture(m.id, c.jeton);
  const [{ invoice_number: numero }] = await sql(`select invoice_number from missions where id = '${m.id}'`);
  expect(numero).toMatch(/^FAC-/);
  expect(avant).not.toContain("Avoir sur la facture");
  const [facture] = await sql(`select montant_ht from factures_archives where numero = '${numero}'`);
  expect(Number(facture.montant_ht)).toBeGreaterThan(0);

  // Puis la prestation est remboursée.
  const r = await bo("manual_refund", { mission_id: m.id, reason: "Recette avoir" });
  expect(r.statut, r.texte.slice(0, 200)).toBe(200);

  const avoirs = await sql(`select numero, montant_ht, contenu from factures_archives where mission_id = '${m.id}' and numero like 'AV-%'`);
  expect(avoirs, "un avoir, et un seul").toHaveLength(1);
  expect(Number(avoirs[0].montant_ht)).toBeCloseTo(-Number(facture.montant_ht), 2);
  expect(avoirs[0].contenu.facture.numero).toBe(numero);
  expect(avoirs[0].contenu.total).toBe(true);

  // La facture, rouverte, est suivie de son avoir — chez le client comme chez le prestataire.
  const apresClient = await ouvrirFacture(m.id, c.jeton);
  expect(apresClient).toContain(numero);
  expect(apresClient).toContain(avoirs[0].numero);
  expect(apresClient).toContain(`Avoir sur la facture ${numero}`);
  expect(apresClient).toContain("annule intégralement");
  const apresPresta = await ouvrirFacture(m.id, p.jeton);
  expect(apresPresta).toContain(avoirs[0].numero);

  // Rouvrir n'en crée pas un second.
  const encore = await sql(`select count(*)::int as n from factures_archives where mission_id = '${m.id}' and numero like 'AV-%'`);
  expect(encore[0].n).toBe(1);
});

test("remboursée AVANT que la facture soit ouverte : ni facture ni avoir", async () => {
  const p = await prestataireOperationnel();
  const c = await client();
  const m = await reservationPayee({ prestataire: p, client: c });
  // Réalisée puis remboursée, sans que personne ait encore ouvert la facture :
  // `closed` sans numéro n'a pas de facture — rien à corriger.
  await sql(`update missions set status = 'completed' where id = '${m.id}'`);
  const r = await bo("manual_refund", { mission_id: m.id, reason: "Recette avoir" });
  expect(r.statut, r.texte.slice(0, 200)).toBe(200);
  const [l] = await sql(`select status, invoice_number from missions where id = '${m.id}'`);
  expect(l.status).toBe("closed");
  expect(l.invoice_number, "pas de facture pour une prestation remboursée avant d'être facturée").toBeNull();
  const t = await api("/api/missions", { action: "generate_invoice_token", mission_id: m.id }, c.jeton);
  if (t.statut === 200) {
    const doc = await appelApi(`/api/invoice?mission_id=${m.id}&token=${encodeURIComponent(t.json.token)}`);
    expect(doc.statut).toBe(409);
  }
  const avoirs = await sql(`select count(*)::int as n from factures_archives where mission_id = '${m.id}'`);
  expect(avoirs[0].n).toBe(0);
});

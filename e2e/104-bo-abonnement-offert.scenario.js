// Offrir un abonnement depuis le back-office (14/12/2026). On vérifie, dans la
// base : la formule ET la date de fin dans `profiles` (où l'échéance est lue),
// la copie des métadonnées (lue par « Mon abonnement »), la notification au
// prestataire, la prolongation, les refus. Et la date de fin saisie dans
// « Modifier profil », qui n'atteignait pas `profiles`.
import { test, expect } from "@playwright/test";
import { sql } from "./outils.js";
import { inscrire, bo } from "./fabrique.js";

test.describe.configure({ timeout: 180_000 });

test("un abonnement offert a une date de fin, le prestataire est prévenu, la même formule se prolonge", async () => {
  const p = await inscrire({ role: "prestataire", prenom: "Offert", metadonnees: { secteur: "hotellerie", metier: "Femme de chambre" } });

  const r1 = await bo("offrir_abonnement", { profileId: p.id, plan: "premium", mois: 1 });
  expect(r1.statut, JSON.stringify(r1.json).slice(0, 200)).toBe(200);
  const [attendu1] = await sql(`select to_char(((now() at time zone 'Europe/Paris')::date + interval '1 month')::date, 'YYYY-MM-DD') as d`);
  expect(r1.json.fin).toBe(attendu1.d);
  expect(r1.json.prolonge).toBe(false);

  const [l1] = await sql(`select p.plan_abonnement, to_char(p.subscription_end_date at time zone 'UTC', 'YYYY-MM-DD') as fin, p.trial_exhausted,
      u.raw_user_meta_data->>'plan_abonnement' as plan_meta, u.raw_user_meta_data->>'subscription_end_date' as fin_meta
    from profiles p join auth.users u on u.id = p.id where p.id = '${p.id}'`);
  expect(l1.plan_abonnement).toBe("premium");
  expect(l1.fin, "la date de fin est dans profiles, là où l'échéance est lue").toBe(attendu1.d);
  expect(l1.plan_meta).toBe("premium");
  expect(l1.fin_meta).toBe(attendu1.d);

  const [n] = await sql(`select count(*)::int as n from notifications where user_id = '${p.id}' and title like '%Premium vous est offerte%'`);
  expect(n.n, "le prestataire est prévenu").toBe(1);

  const r2 = await bo("offrir_abonnement", { profileId: p.id, plan: "premium", mois: 3 });
  expect(r2.statut).toBe(200);
  expect(r2.json.prolonge, "la même formule est prolongée").toBe(true);
  const [attendu2] = await sql(`select to_char(('${attendu1.d}'::date + interval '3 month')::date, 'YYYY-MM-DD') as d`);
  expect(r2.json.fin).toBe(attendu2.d);

  const durée = await bo("offrir_abonnement", { profileId: p.id, plan: "premium", mois: 2 });
  expect(durée.statut, "durée hors liste refusée").toBe(400);

  // « Modifier profil » : la date de fin atteint désormais profiles.
  const m = await bo("update_profile", { profileId: p.id, subscription_end_date: "2027-06-30" });
  expect(m.statut, JSON.stringify(m.json).slice(0, 200)).toBe(200);
  const [l2] = await sql(`select to_char(subscription_end_date at time zone 'UTC', 'YYYY-MM-DD') as fin from profiles where id = '${p.id}'`);
  expect(l2.fin).toBe("2027-06-30");

  // Une autre formule ne raccourcit pas celle en cours (relecture du 16/12/2026) :
  // Elite un mois aurait remplacé Premium jusqu'au 30/06 par Elite jusqu'au mois prochain.
  const court = await bo("offrir_abonnement", { profileId: p.id, plan: "elite", mois: 1 });
  expect(court.statut, JSON.stringify(court.json).slice(0, 200)).toBe(400);
  expect(court.json.error).toMatch(/raccourcirait/);
  const [l3] = await sql(`select plan_abonnement, to_char(subscription_end_date at time zone 'UTC', 'YYYY-MM-DD') as fin from profiles where id = '${p.id}'`);
  expect(l3.plan_abonnement, "rien n'a changé").toBe("premium");
  expect(l3.fin).toBe("2027-06-30");

  // Un Elite en cours n'est pas rétrogradé, même pour plus longtemps (relecture du 17/12/2026).
  const e = await bo("update_profile", { profileId: p.id, plan_abonnement: "elite" });
  expect(e.statut, JSON.stringify(e.json).slice(0, 200)).toBe(200);
  const retro = await bo("offrir_abonnement", { profileId: p.id, plan: "premium", mois: 12 });
  expect(retro.statut, JSON.stringify(retro.json).slice(0, 200)).toBe(400);
  expect(retro.json.error).toMatch(/retirerait/);
  const [l4] = await sql(`select plan_abonnement from profiles where id = '${p.id}'`);
  expect(l4.plan_abonnement, "toujours Elite").toBe("elite");
});

test("refusé à un client, et à un prestataire qui paie déjà chez Stripe", async () => {
  const c = await inscrire({ role: "client", prenom: "PasAbonne" });
  const rc = await bo("offrir_abonnement", { profileId: c.id, plan: "premium", mois: 1 });
  expect(rc.statut).toBe(400);

  const p = await inscrire({ role: "prestataire", prenom: "DejaAbonne", metadonnees: { secteur: "hotellerie", metier: "Femme de chambre" } });
  await sql(`update profiles set plan_abonnement = 'premium', stripe_subscription_id = 'sub_recette_offert' where id = '${p.id}'`);
  const rp = await bo("offrir_abonnement", { profileId: p.id, plan: "elite", mois: 1 });
  expect(rp.statut).toBe(400);
  expect(rp.json.error).toMatch(/Stripe/);
  const [l] = await sql(`select plan_abonnement, subscription_end_date from profiles where id = '${p.id}'`);
  expect(l.plan_abonnement, "rien n'a changé").toBe("premium");
  expect(l.subscription_end_date).toBe(null);
});

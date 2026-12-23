// Adresse de facturation proposée au client après sa première réservation
// (demande du 21/12/2026). Le client ne donne plus d'adresse à l'inscription : sa
// facture reprenait celle de la prestation, sans code postal. L'accueil lui propose
// donc d'enregistrer la sienne, pré-remplie avec l'adresse de sa réservation.
import { test, expect } from "@playwright/test";
import { sql } from "./outils.js";
import { prestataireOperationnel, client, reservationPayee } from "./fabrique.js";
import { connexion, fermerBandeauCookies } from "./parcours.js";

test.describe.configure({ timeout: 240_000 });

async function sansTutoriel(page, c) {
  await page.addInitScript((id) => {
    try { localStorage.setItem(`alane_tour_done_${id}`, "1"); } catch { /* stockage indisponible : le gestionnaire ci-dessous prend le relais */ }
  }, c.id);
  await page.addLocatorHandler(page.getByText("Passer le tutoriel"), (l) => l.click());
  await page.addLocatorHandler(page.getByText("Passer", { exact: true }), (l) => l.click());
}
// Comme un client inscrit depuis le 19/12/2026 : aucune adresse dans le profil.
const sansAdresse = (c) => sql(`update profiles set adresse = null, code_postal = null, ville = null where id = '${c.id}'`);

test("après la première réservation : la carte propose l'adresse de la réservation, l'enregistre, puis disparaît", async ({ page }) => {
  const p = await prestataireOperationnel();
  const c = await client();
  await sansAdresse(c);
  await reservationPayee({ prestataire: p, client: c });

  await sansTutoriel(page, c);
  await connexion(page, { email: c.email });
  await expect(page).toHaveURL(/\/dashboard/, { timeout: 30_000 });
  await fermerBandeauCookies(page);
  const carte = page.getByText("🧾 Votre adresse de facturation");
  await expect(carte).toBeVisible({ timeout: 20_000 });
  await expect(page.getByPlaceholder("12 rue de la Paix").first()).toHaveValue("10 rue de Rivoli");
  await carte.scrollIntoViewIfNeeded();
  await page.screenshot({ path: "e2e-resultats/captures/105-adresse-facturation.png" });

  // Code postal incomplet : refusé, rien n'est écrit.
  await page.getByPlaceholder("75001").first().fill("750");
  await page.getByRole("button", { name: "Enregistrer" }).click();
  await expect(page.getByText(/code postal à 5 chiffres/)).toBeVisible();
  const [avant] = await sql(`select adresse from profiles where id = '${c.id}'`);
  expect(avant.adresse).toBeNull();

  await page.getByPlaceholder("75001").first().fill("75001");
  await page.getByRole("button", { name: "Enregistrer" }).click();
  await expect(page.getByText("Adresse de facturation enregistrée.")).toBeVisible({ timeout: 15_000 });
  const [apres] = await sql(`select adresse, code_postal, ville from profiles where id = '${c.id}'`);
  expect(apres).toEqual({ adresse: "10 rue de Rivoli", code_postal: "75001", ville: "Paris" });

  // Profil complet : plus rien à proposer.
  await page.reload();
  await expect(page.getByText(/Trouvez le/)).toBeVisible({ timeout: 30_000 });
  await expect(carte).toHaveCount(0);
});

test("avant toute réservation : rien n'est proposé", async ({ page }) => {
  const c = await client();
  await sansAdresse(c);
  await sansTutoriel(page, c);
  await connexion(page, { email: c.email });
  await expect(page).toHaveURL(/\/dashboard/, { timeout: 30_000 });
  await expect(page.getByText(/Trouvez le/)).toBeVisible({ timeout: 30_000 });
  await page.waitForTimeout(3000);
  await expect(page.getByText("🧾 Votre adresse de facturation")).toHaveCount(0);
});

test("réglages : l'adresse affichée et réenregistrée est celle du profil, même absente du compte (22/12/2026)", async ({ page }) => {
  const c = await client();
  // Comme après une carte « adresse de facturation » dont la copie dans le compte a échoué.
  await sql(`update profiles set adresse = '8 rue Haute', code_postal = '75003', ville = 'Paris' where id = '${c.id}'`);
  await sql(`update auth.users set raw_user_meta_data = raw_user_meta_data - 'adresse' - 'code_postal' - 'ville' where id = '${c.id}'`);
  await sansTutoriel(page, c);
  await connexion(page, { email: c.email });
  await expect(page).toHaveURL(/\/dashboard/, { timeout: 30_000 });
  await page.goto("/settings");
  // Le bouton « Modifier » du bloc « Mon profil client », qui s'affiche une fois le rôle
  // connu — et non celui de l'identité, au-dessus.
  const bloc = page.getByText("Mon profil client", { exact: true }).locator("xpath=..");
  await expect(bloc).toBeVisible({ timeout: 20_000 });
  await bloc.getByRole("button", { name: "✏️ Modifier" }).click();
  await expect(page.getByPlaceholder("12 rue de la Paix").first()).toHaveValue("8 rue Haute", { timeout: 15_000 });
  await page.getByPlaceholder("12 rue de la Paix").first().locator("xpath=ancestor::div[.//button[contains(., 'Enregistrer')]][1]").getByRole("button", { name: /Enregistrer/ }).last().click();
  await page.waitForTimeout(3000);
  const [p] = await sql(`select adresse, code_postal, ville from profiles where id = '${c.id}'`);
  expect(p, "l'enregistrement des réglages n'efface plus l'adresse").toEqual({ adresse: "8 rue Haute", code_postal: "75003", ville: "Paris" });
});

test("réglages : un profil sans rue ne vide pas la rue gardée dans le compte (23/12/2026)", async ({ page }) => {
  const c = await client();
  // Le compte garde la rue (10 rue de Rivoli, posée par la fabrique) ; le profil n'a que la ville.
  await sql(`update profiles set adresse = null, code_postal = '75004', ville = 'Paris' where id = '${c.id}'`);
  await sansTutoriel(page, c);
  await connexion(page, { email: c.email });
  await expect(page).toHaveURL(/\/dashboard/, { timeout: 30_000 });
  await page.goto("/settings");
  const bloc = page.getByText("Mon profil client", { exact: true }).locator("xpath=..");
  await expect(bloc).toBeVisible({ timeout: 20_000 });
  await bloc.getByRole("button", { name: "✏️ Modifier" }).click();
  await page.waitForTimeout(3000);
  await expect(page.getByPlaceholder("12 rue de la Paix").first()).toHaveValue("10 rue de Rivoli");
  await page.getByPlaceholder("12 rue de la Paix").first().locator("xpath=ancestor::div[.//button[contains(., 'Enregistrer')]][1]").getByRole("button", { name: /Enregistrer/ }).last().click();
  await page.waitForTimeout(3000);
  const [p] = await sql(`select adresse, code_postal, ville from profiles where id = '${c.id}'`);
  expect(p, "la rue est enregistrée, pas effacée").toEqual({ adresse: "10 rue de Rivoli", code_postal: "75004", ville: "Paris" });
});


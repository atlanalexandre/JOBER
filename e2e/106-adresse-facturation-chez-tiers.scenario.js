// Réservation d'un professionnel chez un tiers, profil sans adresse (22/12/2026) :
// l'adresse de l'intervention est celle du client de son client, la facture ne peut
// pas la reprendre. Le formulaire demande donc l'adresse de facturation, et
// l'enregistre dans le profil avant le paiement.
import { test, expect } from "@playwright/test";
import { sql } from "./outils.js";
import { prestataireOperationnel, client } from "./fabrique.js";
import { connexion, fermerBandeauCookies } from "./parcours.js";

test.describe.configure({ timeout: 240_000 });

test("chez un tiers, profil sans rue : l'adresse de facturation est exigée, puis enregistrée", async ({ page }) => {
  await prestataireOperationnel();
  const c = await client({ professionnel: true });
  await sql(`update profiles set adresse = null, code_postal = null, ville = null where id = '${c.id}'`);
  await page.addInitScript((id) => {
    try { localStorage.setItem(`alane_tour_done_${id}`, "1"); } catch { /* stockage indisponible : le gestionnaire ci-dessous prend le relais */ }
  }, c.id);
  await page.addLocatorHandler(page.getByText("Passer", { exact: true }), (l) => l.click());
  await connexion(page, { email: c.email });
  await expect(page).toHaveURL(/\/dashboard/, { timeout: 30_000 });
  await fermerBandeauCookies(page);

  await page.goto("/providers");
  await page.locator("div")
    .filter({ has: page.getByText("Hôtellerie", { exact: true }) })
    .filter({ has: page.getByText("Voir tous les prestataires →") })
    .last().click();
  await page.getByText(/Voir \d+ →/).first().click();
  await page.getByRole("button", { name: "📅 Réserver" }).first().click();
  await page.locator('input[type="time"]').fill("09:00");
  await page.locator("textarea").first().fill("Contrôle qualité de l'étage 3");
  for (let decalage = 0; ; decalage++) {
    await page.locator('input[type="date"]').fill(new Date(Date.now() + (12 + decalage) * 864e5).toISOString().slice(0, 10));
    await page.getByRole("button", { name: /Continuer/ }).click();
    const pris = page.getByText(/a déjà une prestation le/);
    const contrat = page.getByText("J'ai lu et j'accepte les termes de ce contrat");
    await expect(pris.or(contrat).first()).toBeVisible({ timeout: 20_000 });
    if (!(await pris.isVisible())) break;
    if (decalage >= 30) throw new Error("aucun jour libre sur trente");
  }
  await page.getByText("J'ai lu et j'accepte les termes de ce contrat").locator("xpath=preceding-sibling::div[1]").click();
  await page.getByRole("button", { name: /Signer électroniquement/ }).click();
  await page.getByRole("button", { name: /Même adresse qu'à l'inscription/ }).click();
  await page.getByRole("button", { name: /Confirmer l'adresse/ }).click();

  await page.getByRole("button", { name: /Chez un tiers/ }).click();
  for (const [ph, v] of [["Nom et lieu", "Hôtel Riviera, Nice"], ["contrôle qualité de l'étage 3", "Contrôle qualité"], ["24 chambres", "24 chambres"], ["grille remplie", "Grille remise en fin de journée"], ["Nom et fonction", "Mme Y, gouvernante, notre salariée"]]) {
    await page.getByPlaceholder(new RegExp(ph, "i")).fill(v);
  }
  const bloc = page.getByText("🧾 Votre adresse de facturation");
  await expect(bloc).toBeVisible();
  const payer = page.getByRole("button", { name: /Confirmer & payer/ });
  await expect(payer, "sans adresse de facturation, la réservation reste bloquée").toBeDisabled();
  await bloc.evaluate((el) => el.scrollIntoView({ block: "start" }));
  await page.mouse.wheel(0, -40);
  await page.waitForTimeout(500);
  await page.screenshot({ path: "e2e-resultats/captures/106-adresse-facturation-chez-tiers.png" });

  const champs = bloc.locator("xpath=..");
  await champs.getByPlaceholder("12 rue de la Paix").fill("4 place du Commerce");
  await champs.getByPlaceholder("75001").fill("750");
  await expect(payer, "code postal incomplet : toujours bloquée").toBeDisabled();
  await champs.getByPlaceholder("75001").fill("75015");
  await champs.getByPlaceholder("Paris").fill("Paris");
  await expect(payer).toBeEnabled();
  await payer.click();
  await expect(page).toHaveURL(/\/booking\/payment/, { timeout: 30_000 });
  const [p] = await sql(`select adresse, code_postal, ville from profiles where id = '${c.id}'`);
  expect(p, "l'adresse de facturation est enregistrée dans le profil").toEqual({ adresse: "4 place du Commerce", code_postal: "75015", ville: "Paris" });
});

test("chez un tiers, profil complet : rien de plus n'est demandé", async ({ page }) => {
  await prestataireOperationnel();
  const c = await client({ professionnel: true });
  await sql(`update profiles set adresse = '8 rue Haute', code_postal = '75003', ville = 'Paris' where id = '${c.id}'`);
  await page.addInitScript((id) => {
    try { localStorage.setItem(`alane_tour_done_${id}`, "1"); } catch { /* stockage indisponible */ }
  }, c.id);
  await page.addLocatorHandler(page.getByText("Passer", { exact: true }), (l) => l.click());
  await connexion(page, { email: c.email });
  await expect(page).toHaveURL(/\/dashboard/, { timeout: 30_000 });
  await page.goto("/providers");
  await page.locator("div")
    .filter({ has: page.getByText("Hôtellerie", { exact: true }) })
    .filter({ has: page.getByText("Voir tous les prestataires →") })
    .last().click();
  await page.getByText(/Voir \d+ →/).first().click();
  await page.getByRole("button", { name: "📅 Réserver" }).first().click();
  await page.locator('input[type="time"]').fill("09:00");
  await page.locator("textarea").first().fill("Contrôle qualité");
  for (let decalage = 0; ; decalage++) {
    await page.locator('input[type="date"]').fill(new Date(Date.now() + (12 + decalage) * 864e5).toISOString().slice(0, 10));
    await page.getByRole("button", { name: /Continuer/ }).click();
    const pris = page.getByText(/a déjà une prestation le/);
    const contrat = page.getByText("J'ai lu et j'accepte les termes de ce contrat");
    await expect(pris.or(contrat).first()).toBeVisible({ timeout: 20_000 });
    if (!(await pris.isVisible())) break;
    if (decalage >= 30) throw new Error("aucun jour libre sur trente");
  }
  await page.getByText("J'ai lu et j'accepte les termes de ce contrat").locator("xpath=preceding-sibling::div[1]").click();
  await page.getByRole("button", { name: /Signer électroniquement/ }).click();
  await page.getByRole("button", { name: /Même adresse qu'à l'inscription/ }).click();
  await page.getByRole("button", { name: /Confirmer l'adresse/ }).click();
  await page.getByRole("button", { name: /Chez un tiers/ }).click();
  await expect(page.getByPlaceholder(/Nom et lieu/)).toBeVisible();
  await page.waitForTimeout(1500);
  await expect(page.getByText("🧾 Votre adresse de facturation")).toHaveCount(0);
});

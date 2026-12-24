import { expect, test } from "@playwright/test";

// Where Mailpit answers from the machine that plays the tests, and where the API reaches
// it to send: the service of the Compose stack.
const MAILPIT = process.env.MAILPIT_URL ?? "http://localhost:8025";
const SMTP_HOST = process.env.MAILPIT_SMTP_HOST ?? "mailpit";

type Listed = {
  messages: {
    Subject: string;
    From: { Address: string };
    To: { Address: string }[];
  }[];
};

// The application's own sending address: set in the settings, tried with a real message
// that arrives, and never sent back with its password.
test("the application's sending address is set, tried, and its trial e-mail arrives", async ({
  page,
}) => {
  await page.goto("/login");
  await page.getByLabel("Adresse e-mail").fill("admin@demo.mailpilot.fr");
  await page.getByLabel("Mot de passe").fill("ChangeMe123!");
  await page.getByRole("button", { name: "Se connecter" }).click();
  await expect(page).toHaveURL(/\/dashboard/);

  // The trial goes to the account that asks for it, and to nobody else.
  const recipient = "admin@demo.mailpilot.fr";
  const query = encodeURIComponent(
    `to:${recipient} subject:"MailPilot — e-mail d’essai"`,
  );
  const received = async () =>
    (
      (await (
        await page.request.get(`${MAILPIT}/api/v1/search?query=${query}`)
      ).json()) as Listed
    ).messages;
  const before = (await received()).length;

  await page.goto("/settings");
  const card = page
    .locator("[data-slot=card]")
    .filter({ hasText: "Compte d’envoi de l’application" });
  await card
    .getByLabel("Adresse d’expédition")
    .fill("mailpilot@demo.mailpilot.fr");
  await card.getByLabel("Nom affiché").fill("MailPilot essai");
  await card.getByLabel("Serveur d’envoi (SMTP)").fill(SMTP_HOST);
  await card.getByLabel("Port").fill("1025");
  await card.getByLabel("Sécurité SMTP").selectOption("plain");
  await card.getByLabel("Sécurité SMTP").selectOption("auto");
  await card.getByLabel("Identifiant").fill("mailpilot");
  await card.getByLabel("Mot de passe").fill("secret-de-l-essai");

  const saved = page.waitForResponse(
    (response) =>
      response.url().endsWith("/api/v1/settings/sender") &&
      response.request().method() === "PUT",
  );
  await card.getByRole("button", { name: "Enregistrer" }).click();
  expect(await (await saved).text()).not.toContain("secret-de-l-essai");
  await expect(card.getByText("À vérifier", { exact: true })).toBeVisible();
  // Read again, the setting says a password is stored and never which one.
  const read = await page.request.get("/api/v1/settings/sender");
  expect(await read.text()).not.toContain("secret-de-l-essai");
  expect((await read.json()).has_password).toBe(true);
  await expect(card.getByLabel("Mot de passe")).toHaveValue("");

  await card.getByRole("button", { name: "Envoyer un e-mail d’essai" }).click();
  await expect(
    card.getByText(`E-mail d’essai envoyé à ${recipient}.`, { exact: false }),
  ).toBeVisible();
  await expect(card.getByText("Vérifié", { exact: true })).toBeVisible();

  await expect
    .poll(async () => (await received()).length, { timeout: 15_000 })
    .toBe(before + 1);
  const [message] = await received();
  expect(message.From.Address).toBe("mailpilot@demo.mailpilot.fr");

  // Left as it was found: without the setting, what depends on it is not offered.
  await card.getByRole("button", { name: "Retirer" }).click();
  await page.getByRole("button", { name: "Retirer le compte" }).click();
  await expect(card.getByText("À préparer", { exact: true })).toBeVisible();
});

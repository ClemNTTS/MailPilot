import { expect, type Page, test } from "@playwright/test";

// Mailpit, as the tests reach it, and as the API reaches it to send.
const MAILPIT = process.env.MAILPIT_URL ?? "http://localhost:8025";
const SMTP_HOST = process.env.MAILPIT_SMTP_HOST ?? "mailpit";
const ADMIN = { email: "admin@demo.mailpilot.fr", password: "ChangeMe123!" };
const OWN = "une phrase longue et rien qu’à moi";

async function signIn(page: Page, email: string, password: string) {
  await page.goto("/login");
  await page.getByLabel("Adresse e-mail").fill(email);
  await page.getByLabel("Mot de passe").fill(password);
  await page.getByRole("button", { name: "Se connecter" }).click();
}

/** Calls the API as the signed-in page would: with its cookies and its CSRF token. */
async function call(page: Page, method: string, path: string, data?: unknown) {
  const cookies = await page.context().cookies();
  const csrf = cookies.find((cookie) => cookie.name === "csrf_token")?.value;
  return page.request.fetch(path, {
    method,
    data,
    headers: { "x-csrf-token": csrf ?? "" },
  });
}

/** The link of the last message Mailpit holds for the address. */
async function linkSentTo(page: Page, email: string): Promise<string> {
  let link = "";
  await expect
    .poll(
      async () => {
        const found = await page.request.get(
          `${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:${email}`)}`,
        );
        const [latest] = (await found.json()).messages as { ID: string }[];
        if (!latest) return "";
        const message = await page.request.get(
          `${MAILPIT}/api/v1/message/${latest.ID}`,
        );
        const text = (await message.json()).Text as string;
        link =
          /https?:\/\/\S+\/reset-password#token=[\w-]+/.exec(text)?.[0] ?? "";
        return link;
      },
      { timeout: 15_000 },
    )
    .not.toBe("");
  // The message names the public address of the installation; the test may run elsewhere.
  return new URL(link).pathname + new URL(link).hash;
}

test.describe.configure({ mode: "serial" });

test("a provisional password opens nothing but the screen that changes it", async ({
  page,
  browser,
}) => {
  const email = `provisoire-${Date.now()}@demo.mailpilot.fr`;
  const provisional = "provisoire-donné-par-l-admin";
  await signIn(page, ADMIN.email, ADMIN.password);
  await expect(page).toHaveURL(/\/dashboard/);
  // No sending account: the invitation is not offered, only a provisional password.
  await call(page, "DELETE", "/api/v1/settings/sender");
  await page.goto("/users");
  await page.getByRole("button", { name: "Créer un compte" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Nom complet").fill("Paul Provisoire");
  await dialog.getByLabel("Adresse e-mail").fill(email);
  await expect(
    dialog.getByRole("radio", { name: /Envoyer une invitation/ }),
  ).toBeDisabled();
  await dialog
    .getByRole("textbox", { name: "Mot de passe provisoire" })
    .fill(provisional);
  await dialog.getByRole("button", { name: "Créer le compte" }).click();
  await expect(page.getByText("Compte créé. Transmettez")).toBeVisible();
  const row = page.getByRole("row").filter({ hasText: email });
  await expect(row.getByText("Mot de passe provisoire")).toBeVisible();

  const context = await browser.newContext();
  const person = await context.newPage();
  await signIn(person, email, provisional);
  // Wherever they go, the first screen is the change of the password.
  await expect(person).toHaveURL(/\/change-password/);
  await person.goto("/cases");
  await expect(person).toHaveURL(/\/change-password/);
  const refused = await call(person, "GET", "/api/v1/cases");
  expect(refused.status()).toBe(403);
  expect((await refused.json()).code).toBe("password_change_required");

  await person.getByLabel(/Mot de passe provisoire/).fill(provisional);
  await person.getByLabel("Votre mot de passe", { exact: true }).fill(OWN);
  await person.getByLabel("Confirmez votre mot de passe").fill(OWN);
  await person
    .getByRole("button", { name: "Enregistrer et me reconnecter" })
    .click();
  await expect(person).toHaveURL(/\/login/);
  await expect(person.getByText("Mot de passe enregistré")).toBeVisible();
  await person.getByLabel("Adresse e-mail").fill(email);
  await person.getByLabel("Mot de passe").fill(OWN);
  await person.getByRole("button", { name: "Se connecter" }).click();
  await expect(person).not.toHaveURL(/\/(login|change-password)/);
  expect((await call(person, "GET", "/api/v1/cases")).status()).toBe(200);
  await context.close();
});

test("an invitation and a forgotten password are both chosen from a link used once", async ({
  page,
  browser,
}) => {
  const email = `invite-${Date.now()}@demo.mailpilot.fr`;
  await signIn(page, ADMIN.email, ADMIN.password);
  await expect(page).toHaveURL(/\/dashboard/);
  const saved = await call(page, "PUT", "/api/v1/settings/sender", {
    host: SMTP_HOST,
    port: 1025,
    security: "plain",
    username: "",
    from_address: "mailpilot@demo.mailpilot.fr",
    from_name: "MailPilot",
  });
  expect(saved.status()).toBe(200);

  await page.goto("/users");
  await page.getByRole("button", { name: "Créer un compte" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Nom complet").fill("Inès Invitée");
  await dialog.getByLabel("Adresse e-mail").fill(email);
  await expect(
    dialog.getByRole("radio", { name: /Envoyer une invitation/ }),
  ).toBeChecked();
  await dialog.getByRole("button", { name: "Créer et inviter" }).click();
  await expect(page.getByText("Une invitation a été envoyée")).toBeVisible();
  const row = page.getByRole("row").filter({ hasText: email });
  await expect(row.getByText("Invitation en attente")).toBeVisible();

  const context = await browser.newContext();
  const person = await context.newPage();
  const invitation = await linkSentTo(person, email);
  await person.goto(invitation);
  await expect(person.getByText("Bienvenue dans MailPilot")).toBeVisible();
  // The secret left the address bar as soon as the page read it.
  expect(person.url()).not.toContain("token=");
  await person.getByLabel("Votre mot de passe", { exact: true }).fill(OWN);
  await person.getByLabel("Confirmez votre mot de passe").fill(OWN);
  await person
    .getByRole("button", { name: "Enregistrer le mot de passe" })
    .click();
  await expect(
    person.getByText("Votre mot de passe est enregistré"),
  ).toBeVisible();
  // Used once: the same link opens nothing any more.
  await person.goto("/login");
  await person.goto(invitation);
  await expect(person.getByText("Ce lien n’est plus valable")).toBeVisible();
  await expect(
    person.getByRole("link", { name: "Demander un nouveau lien" }),
  ).toBeVisible();

  // Forgotten: the same answer for an unknown address, and a link for the real one.
  await person.goto("/login");
  await person.getByRole("link", { name: "Mot de passe oublié ?" }).click();
  // The sign-in screen has a field of the same name: wait for the next one.
  await expect(person).toHaveURL(/\/forgot-password/);
  await person.getByLabel("Adresse e-mail").fill("personne@demo.mailpilot.fr");
  await person.getByRole("button", { name: "Recevoir le lien" }).click();
  await expect(person.getByText("Si un compte existe pour")).toBeVisible();
  await person.goto("/forgot-password");
  await person.getByLabel("Adresse e-mail").fill(email);
  await person.getByRole("button", { name: "Recevoir le lien" }).click();
  await expect(person.getByText("Si un compte existe pour")).toBeVisible();
  let reset = "";
  await expect
    .poll(async () => (reset = await linkSentTo(person, email)))
    .not.toBe(invitation);
  await person.goto(reset);
  const again = "une autre phrase, choisie après l’oubli";
  await person.getByLabel("Votre mot de passe", { exact: true }).fill(again);
  await person.getByLabel("Confirmez votre mot de passe").fill(again);
  await person
    .getByRole("button", { name: "Enregistrer le mot de passe" })
    .click();
  await expect(
    person.getByText("Votre mot de passe est enregistré"),
  ).toBeVisible();
  await signIn(person, email, again);
  await expect(person).not.toHaveURL(/\/(login|change-password)/);
  await context.close();

  // Left as it was found.
  await call(page, "DELETE", "/api/v1/settings/sender");
});

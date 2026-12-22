import { expect, test } from "@playwright/test";

// What somebody does on a MailPilot that has just been installed and never opened: no
// account, no .env, no AI engine, no key. Run once, against a new installation:
//   npm run test:first-run
const ACCOUNT = {
  name: "CI",
  email: "ci@mailpilot.example",
  password: "ci-only-passphrase-2026",
  organization: "CI",
};

test("a new installation gives an account from its form, then five example cases without AI", async ({
  page,
}) => {
  await page.goto("/login");
  await expect(page).toHaveURL(/\/setup$/);
  await page.locator("#full_name").fill(ACCOUNT.name);
  await page.locator("#email").fill(ACCOUNT.email);
  await page.locator("#password").fill(ACCOUNT.password);
  await page.locator("#organization_name").fill(ACCOUNT.organization);
  await page
    .getByRole("button", { name: "Créer mon compte et commencer" })
    .click();

  // Signed in at once, on the dashboard, with the first steps laid out.
  await expect(page).toHaveURL(/\/dashboard$/);
  await expect(page.getByText("Mise en route")).toBeVisible();
  const checklist = await page.request.get("/api/v1/setup/checklist");
  expect(await checklist.json()).toMatchObject({ ai_engine: false, cases: 0 });

  // The dashboard has its own link to the cases: only the card's one says they are there.
  const firstSteps = page.getByTestId("getting-started");
  await firstSteps
    .getByRole("button", { name: "Voir les exemples sans IA" })
    .click();
  await expect(firstSteps.getByText("Chargement en cours…")).toBeVisible();
  const cases = firstSteps.getByRole("link", { name: "Voir les dossiers" });
  await expect(cases).toBeVisible({ timeout: 240_000 });

  await cases.click();
  await expect(page).toHaveURL(/\/cases/);
  await expect(page.getByText("SUP-2026-000005")).toBeVisible();
  const listed = await page.request.get("/api/v1/cases?page_size=50");
  expect((await listed.json()).items).toHaveLength(5);
  // Still no engine: the five cases were read by the fixed rules of the examples.
  const after = await page.request.get("/api/v1/setup/checklist");
  expect(await after.json()).toMatchObject({
    ai_engine: false,
    cases: 5,
    demo: { state: "done" },
  });
});

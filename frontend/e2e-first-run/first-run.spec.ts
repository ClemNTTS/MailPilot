import { expect, test } from "@playwright/test";

// What somebody does on a MailPilot that has just been installed and never opened: no
// account, no .env, no AI engine, no key. Run once, against a new installation:
//   npm run test:first-run
// The account can be another one to replay a single scenario on an installation that
// already has its own.
const ACCOUNT = {
  name: "CI",
  email: process.env.FIRST_RUN_EMAIL || "ci@mailpilot.example",
  password: process.env.FIRST_RUN_PASSWORD || "ci-only-passphrase-2026",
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

test("a case opened the instant the list appears is the one shown", async ({
  page,
}) => {
  await page.goto("/login");
  await page.locator("#email").fill(ACCOUNT.email);
  await page.locator("#password").fill(ACCOUNT.password);
  await page.locator("#password").press("Enter");
  await expect(page).toHaveURL(/\/dashboard$/);

  // The list used to ask the router for its own address on arrival; a case opened
  // before that ended kept the list on screen under the case's address and breadcrumb.
  for (let round = 0; round < 8; round++) {
    // Asked of the page itself, in the same breath as the reference appears: no person
    // is that fast every time, but the first click after a slow load is.
    await page
      .locator('a[href="/cases"]')
      .first()
      .waitFor({ state: "attached" });
    await page.evaluate(async (nth) => {
      document.querySelector<HTMLAnchorElement>('a[href="/cases"]')!.click();
      const references = () =>
        document.querySelectorAll<HTMLAnchorElement>('main a[href^="/cases/"]');
      while (references().length <= nth)
        await new Promise((soon) => setTimeout(soon, 5));
      await new Promise((soon) => setTimeout(soon, 0));
      references()[nth].click();
    }, round % 3);
    await expect(page).toHaveURL(/\/cases\/[0-9a-f-]{36}$/);
    await expect(page.locator("main h1")).not.toHaveText("Dossiers", {
      timeout: 5_000,
    });
    await expect(page.locator("main table tbody tr")).toHaveCount(0);
  }
});

test("the examples go away at one click, and nothing of them is left", async ({
  page,
}) => {
  await page.goto("/login");
  await page.locator("#email").fill(ACCOUNT.email);
  await page.locator("#password").fill(ACCOUNT.password);
  await page.locator("#password").press("Enter");
  await expect(page).toHaveURL(/\/dashboard$/);

  const firstSteps = page.getByTestId("getting-started");
  await firstSteps
    .getByRole("button", { name: "Retirer les exemples" })
    .click();
  const question = page.getByRole("alertdialog");
  await expect(question).toContainText("Vos propres dossiers");
  await question.getByRole("button", { name: "Retirer les exemples" }).click();

  // The step leaves with them: two steps are left, numbered 1 and 2.
  await expect(question).toBeHidden();
  await expect(firstSteps.getByRole("listitem")).toHaveCount(2);
  await expect(
    firstSteps.getByText("Voir MailPilot sur des exemples"),
  ).toBeHidden();

  const get = async (path: string) => {
    const response = await page.request.get(`/api/v1${path}`);
    expect(response.ok(), path).toBe(true);
    return response.json();
  };
  for (const list of ["cases", "mailboxes", "procedures", "templates"]) {
    const body = await get(`/${list}?page_size=50`);
    expect(body.items ?? body, list).toHaveLength(0);
  }
  expect(await get("/setup/checklist")).toMatchObject({
    cases: 0,
    mailbox: false,
    demo: { state: "removed" },
  });
  // Written down: who looks at the journal reads that there were examples.
  const journal = await get("/audit?page_size=5");
  expect(JSON.stringify(journal)).toContain("Exemples retirés");
});

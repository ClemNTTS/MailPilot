import { expect, test } from "@playwright/test";

type CaseType = {
  id: string;
  name: string;
  version: number;
  status: string;
  active_version: number | null;
  active_version_id: string | null;
};

// A new version, then back to the earlier one: the case that arrives next uses the
// version put back in force. Played on the type and the mailbox of the examples.
test("a new version comes into force, and going back makes new cases use the earlier one", async ({
  page,
}) => {
  await page.goto("/login");
  await page.getByLabel("Adresse e-mail").fill("admin@demo.mailpilot.fr");
  await page.getByLabel("Mot de passe").fill("ChangeMe123!");
  await page.getByRole("button", { name: "Se connecter" }).click();
  await expect(page).toHaveURL(/\/dashboard/);

  const listed = (await (
    await page.request.get("/api/v1/case-types?page_size=100")
  ).json()) as { items: CaseType[] };
  const before = listed.items.find(
    (item) => item.name === "Onboarding fournisseur",
  );
  expect(
    before?.active_version,
    "Chargez les exemples avant ce test",
  ).not.toBeNull();
  const earlier = before!.active_version!;
  const earlierId = before!.active_version_id!;

  // The list names the version in force; its card opens that version.
  await page.goto("/case-types");
  const card = page
    .locator("[data-slot=card]")
    .filter({ hasText: "Onboarding fournisseur" });
  await expect(card.getByText(`Version ${earlier} · En vigueur`)).toBeVisible();
  // Opened by its address: a run cut short may have left a draft, which the card opens.
  await page.goto(`/case-types/${earlierId}`);
  await expect(page.getByText(`Version ${earlier} · En vigueur`)).toBeVisible();

  await page
    .getByRole("button", { name: "Créer une nouvelle version" })
    .click();
  // The header says which version is on screen, and what it is to new cases.
  const header = page.getByText(/^Version \d+ · Brouillon$/);
  await expect(header).toBeVisible();
  const newer = Number((await header.innerText()).match(/\d+/)![0]);
  expect(newer).toBeGreaterThan(earlier);
  await expect(
    page.getByText(
      `les nouveaux dossiers utilisent la version ${earlier} tant que ce brouillon n’est pas publié`,
    ),
  ).toBeVisible();

  // Saving a draft says so, and says a draft is not yet applied.
  const save = page.getByRole("button", { name: "Enregistrer le brouillon" });
  await expect(save).toHaveAttribute("aria-disabled", "true");
  await page
    .getByLabel("Description du type")
    .fill(`Référencement d’un fournisseur — version ${newer} de la recette.`);
  // Publishing now would leave out what is typed: it waits for the draft to be saved.
  const publish = page.getByRole("button", { name: "Publier" });
  await expect(publish).toBeDisabled();
  await expect(
    page.getByText("Enregistrez le brouillon avant de le publier."),
  ).toBeVisible();
  await save.click();
  await expect(
    page.getByText(/Brouillon enregistré à \d\d:\d\d/),
  ).toBeVisible();

  await publish.click();
  await expect(
    page.getByText(`Version ${newer} publiée : elle est maintenant en vigueur`),
  ).toBeVisible();
  const versions = page.getByRole("listitem");
  await expect(versions.filter({ hasText: `Version ${newer}` })).toContainText(
    "En vigueur",
  );
  await expect(
    versions.filter({ hasText: `Version ${earlier}` }).first(),
  ).toContainText("Remplacée");
  await page.goto("/case-types");
  await expect(card.getByText(`Version ${newer} · En vigueur`)).toBeVisible();

  // Back to the earlier version, after a confirmation.
  await card.getByRole("link", { name: "Ouvrir la configuration" }).click();
  await page
    .getByRole("button", {
      name: `Remettre en vigueur la version ${earlier}`,
      exact: true,
    })
    .click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText(
    `avec la version ${earlier} au lieu de la version ${newer}`,
  );
  await dialog.getByRole("button", { name: "Remettre en vigueur" }).click();
  await expect(
    page.getByText(`La version ${earlier} est de nouveau en vigueur`),
  ).toBeVisible();
  await page.goto("/case-types");
  await expect(card.getByText(`Version ${earlier} · En vigueur`)).toBeVisible();

  // A message that arrives now opens a case under the earlier version.
  const mailboxes = (await (
    await page.request.get("/api/v1/mailboxes?page_size=100")
  ).json()) as { items: Array<{ id: string; case_type_id: string | null }> };
  const mailbox = mailboxes.items.find(
    (item) => item.case_type_id === earlierId,
  );
  expect(mailbox, "La boîte n’a pas suivi la version en vigueur").toBeTruthy();
  const stamp = Date.now();
  const csrf = (await page.context().cookies()).find(
    (cookie) => cookie.name === "csrf_token",
  )!.value;
  const imported = await page.request.post("/api/v1/emails/import", {
    headers: { "x-csrf-token": csrf },
    multipart: {
      mailbox_id: mailbox!.id,
      file: {
        name: "retour-version.eml",
        mimeType: "message/rfc822",
        buffer: Buffer.from(
          [
            `From: Recette <recette-${stamp}@versions.example>`,
            "To: fournisseurs@demo.mailpilot.fr",
            `Subject: Referencement ${stamp}`,
            `Message-ID: <versions-${stamp}@versions.example>`,
            "Content-Type: text/plain; charset=utf-8",
            "",
            "Bonjour, nous souhaitons être référencés. Société Recette SAS.",
            "",
          ].join("\r\n"),
        ),
      },
    },
  });
  expect(imported.ok(), await imported.text()).toBeTruthy();
  const { case_id: caseId } = (await imported.json()) as { case_id: string };
  const found = (await (
    await page.request.get(
      `/api/v1/cases?q=recette-${stamp}%40versions.example&page_size=5`,
    )
  ).json()) as { items: Array<{ id: string; case_type_id: string }> };
  expect(found.items.map((item) => [item.id, item.case_type_id])).toEqual([
    [caseId, earlierId],
  ]);

  // The journal keeps who went back, and to which version.
  await page.goto("/audit");
  await expect(
    page.getByText(`Version ${earlier} remise en vigueur`).first(),
  ).toBeVisible();
});

import { type Cookie, expect, type Page, test } from "@playwright/test";

// The API allows 10 sign-ins per minute per address: signing in before each test
// trips that limit on a fast runner. One real sign-in per worker, then its session.
let session: Cookie[] | undefined;

async function login(page: Page) {
  if (session) {
    await page.context().addCookies(session);
    await page.goto("/dashboard");
    await expect(page).toHaveURL(/\/dashboard/);
    return;
  }
  await page.goto("/login");
  await page.getByLabel("Adresse e-mail").fill("admin@demo.mailpilot.fr");
  await page.getByLabel("Mot de passe").fill("ChangeMe123!");
  await page.getByRole("button", { name: "Se connecter" }).click();
  await expect(page).toHaveURL(/\/dashboard/);
  session = await page.context().cookies();
}

function rejectConsoleErrors(page: Page) {
  const errors: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  page.on("pageerror", (error) => errors.push(error.message));
  return () =>
    expect(errors, `Erreurs console :\n${errors.join("\n")}`).toEqual([]);
}

async function expectNoPageOverflow(page: Page) {
  const dimensions = await page.evaluate(() => ({
    viewport: document.documentElement.clientWidth,
    page: document.documentElement.scrollWidth,
  }));
  expect(
    dimensions.page,
    `Débordement horizontal sur ${page.url()} : ${dimensions.page}px pour ${dimensions.viewport}px`,
  ).toBeLessThanOrEqual(dimensions.viewport);
}

test.beforeEach(async ({ page }) => {
  await login(page);
});

test("all application routes render without client errors", async ({
  page,
}) => {
  const assertNoErrors = rejectConsoleErrors(page);
  const routes = [
    ["/dashboard", "Tableau de bord"],
    ["/cases", "Dossiers"],
    ["/work", "À traiter"],
    ["/work?tab=decisions", "À traiter"],
    ["/work?tab=problems", "À traiter"],
    ["/sandbox", "Sandbox de traitement"],
    ["/case-types", "Types de dossier"],
    ["/catalog", "Catalogue de types de dossiers"],
    ["/mailboxes", "Boîtes e-mail"],
    ["/procedures", "Procédures internes"],
    ["/templates", "Templates Office"],
    ["/users", "Utilisateurs et rôles"],
    ["/integrations", "Connecteurs sortants"],
    ["/audit", "Journal d’activité"],
    ["/settings", "Paramètres"],
  ] as const;

  for (const [url, heading] of routes) {
    await page.goto(url);
    await expect(page.getByRole("heading", { name: heading })).toBeVisible();
  }
  assertNoErrors();
});

test("the first-run screen is closed once MailPilot has an account", async ({
  browser,
  baseURL,
}) => {
  // A visitor without a session: the account of this installation already exists. A browser
  // of their own, because signing out the page that just opened the dashboard lets its last
  // requests come back refused and its return to the sign-in cut the navigation below.
  const context = await browser.newContext({ baseURL });
  const page = await context.newPage();
  const assertNoErrors = rejectConsoleErrors(page);
  await page.goto("/setup");
  await expect(page).toHaveURL(/\/login$/);
  await expect(
    page.getByRole("button", { name: "Se connecter" }),
  ).toBeVisible();
  const refused = await page.request.post("/api/v1/setup", {
    data: {
      full_name: "Intrus",
      email: "intrus@example.org",
      password: "une-phrase-assez-longue",
    },
  });
  expect(refused.status()).toBe(409);
  assertNoErrors();
  await context.close();
});

test("all pages remain responsive without horizontal overflow", async ({
  page,
}) => {
  test.setTimeout(90_000);
  const assertNoErrors = rejectConsoleErrors(page);
  const routes = [
    "/dashboard",
    "/cases",
    "/work?tab=decisions",
    "/work?tab=problems",
    "/sandbox",
    "/case-types",
    "/catalog",
    "/mailboxes",
    "/procedures",
    "/templates",
    "/users",
    "/audit",
    "/settings",
  ];

  for (const viewport of [
    { width: 1280, height: 800 },
    { width: 800, height: 900 },
    { width: 390, height: 844 },
    { width: 320, height: 700 },
  ]) {
    await page.setViewportSize(viewport);
    for (const route of routes) {
      await page.goto(route);
      await expectNoPageOverflow(page);
    }
  }

  assertNoErrors();
});

test("mobile navigation keeps every workspace reachable", async ({ page }) => {
  const assertNoErrors = rejectConsoleErrors(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/dashboard");

  const menu = page.getByRole("button", { name: "Ouvrir la navigation" });
  await expect(menu).toBeVisible();
  await menu.click();
  await expect(
    page.getByRole("dialog", { name: "Navigation MailPilot" }),
  ).toBeVisible();
  await page
    .getByRole("navigation", { name: "Navigation principale" })
    .getByRole("link", { name: "Dossiers" })
    .click();

  await expect(page).toHaveURL(/\/cases/);
  await expect(
    page.getByRole("heading", { name: "Dossiers", exact: true }),
  ).toBeVisible();

  // Decisions and problems share one entry; the two former addresses still lead there.
  await menu.click();
  const navigation = page.getByRole("navigation", {
    name: "Navigation principale",
  });
  await expect(navigation.getByRole("link", { name: "À valider" })).toHaveCount(
    0,
  );
  await expect(navigation.getByRole("link", { name: "Incidents" })).toHaveCount(
    0,
  );
  await navigation.getByRole("link", { name: "À traiter" }).click();
  await expect(page).toHaveURL(/\/work/);
  await expect(
    page.getByRole("heading", { name: "À traiter", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("tab", { name: /Décisions à prendre/ }),
  ).toBeVisible();
  await page.getByRole("tab", { name: /Problèmes à régler/ }).click();
  await expect(page).toHaveURL(/tab=problems/);
  await expectNoPageOverflow(page);

  await page.goto("/reviews?q=recette");
  await expect(page).toHaveURL(/\/work\?tab=decisions&q=recette/);
  await page.goto("/exceptions?q=recette");
  await expect(page).toHaveURL(/\/work\?tab=problems&q=recette/);
  assertNoErrors();
});

test("case type can be created, configured and tested", async ({ page }) => {
  test.setTimeout(60_000);
  const assertNoErrors = rejectConsoleErrors(page);
  await page.goto("/case-types");
  await page.getByRole("button", { name: "Créer un type" }).click();
  const name = `Recette Playwright ${Date.now()}`;
  await page.getByLabel("Nom").fill(name);
  await page
    .getByLabel("Description")
    .fill(
      "Configuration créée par la recette automatisée du parcours administrateur.",
    );
  await page.getByRole("button", { name: "Créer et configurer" }).click();
  await expect(page.getByRole("heading", { name })).toBeVisible();

  await page
    .getByLabel("Objet Dossier incomplet")
    .fill("[{{reference}}] Documents requis");
  // Plain controls for the common rules; the full JSON stays behind "Réglages avancés".
  await page
    .getByLabel("Part des informations indispensables requise")
    .fill("90");
  await page
    .getByLabel("Urgence : Quelqu’un doit vérifier le dossier")
    .selectOption("medium");
  await expect(page.getByLabel("Règles de décision JSON")).toBeHidden();
  await Promise.all([
    page.waitForResponse(
      (response) =>
        response.request().method() === "PATCH" &&
        response.url().includes("/api/v1/case-types/") &&
        response.ok(),
    ),
    page
      .getByRole("button", { name: "Enregistrer toute la configuration" })
      .click(),
  ]);
  await page.reload();
  // The stored {{reference}} comes back as a block the user can move.
  await expect(page.getByLabel("Objet Dossier incomplet")).toHaveText(
    "[N° de dossier] Documents requis",
  );
  await expect(
    page.getByLabel("Part des informations indispensables requise"),
  ).toHaveValue("90");
  await expect(
    page.getByLabel("Urgence : Quelqu’un doit vérifier le dossier"),
  ).toHaveValue("medium");

  await page.getByRole("button", { name: "Ajouter un champ" }).click();
  await page.getByLabel("Libellé").fill("Raison sociale");
  await page
    .getByLabel("Description métier")
    .fill(
      "Nom officiel de la société tel qu’il apparaît sur les documents légaux.",
    );
  await page.getByRole("switch", { name: "Ce champ est obligatoire" }).click();
  // The identifier is derived from the name: nobody has to type it.
  await page.getByRole("dialog").getByText("Réglages avancés").click();
  await expect(page.getByLabel("Clé technique")).toHaveValue("raison_sociale");
  await page.getByRole("button", { name: "Enregistrer le champ" }).click();
  await expect(page.getByText("Champ ajouté.")).toBeVisible();

  await page.getByRole("button", { name: "Tester" }).click();
  await page.getByLabel("Valeur de test : Raison sociale").fill("Recette SA");
  await page.getByRole("button", { name: "Exécuter le test" }).click();
  const outcome = page.getByRole("dialog").getByRole("alert");
  await expect(outcome).toContainText("Tout est conforme");
  // The verdict is spelled out per information, under its name, not as raw data.
  await expect(outcome.getByRole("listitem")).toContainText([
    /Conforme\s*Raison sociale/,
  ]);
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Fermer" })
    .click();
  await page.getByRole("button", { name: "Dupliquer" }).click();
  await expect(
    page.getByRole("heading", { name: `Copie de ${name}` }),
  ).toBeVisible();
  assertNoErrors();
});

test("mailbox assistant opens and existing configuration remains editable", async ({
  page,
}) => {
  test.setTimeout(60_000);
  const assertNoErrors = rejectConsoleErrors(page);
  await page.goto("/mailboxes");
  await page.getByRole("button", { name: "Connecter une boîte" }).click();
  const assistant = page.getByRole("dialog", {
    name: "Connecter une boîte e-mail",
  });
  await expect(assistant).toBeVisible();
  // The address is the only thing asked first: the service follows from it.
  await page
    .getByPlaceholder("facturation@entreprise.fr")
    .fill("recette@gmail.com");
  await expect(assistant.getByRole("status")).toContainText("Service : Gmail");
  // No real Google sign-in is configured here, so the guided password is the default.
  await expect(page.getByLabel("Méthode de connexion")).toHaveValue("password");
  await expect(
    assistant.getByText(/Créez un mot de passe d’application/),
  ).toBeVisible();
  await expect(
    assistant.getByRole("link", {
      name: "Créer le mot de passe d’application",
    }),
  ).toHaveAttribute("href", "https://myaccount.google.com/apppasswords");
  await expect(page.getByLabel("Serveur IMAP")).toBeHidden();
  await assistant.getByText("Réglages avancés").click();
  await expect(page.getByLabel("Sécurité SMTP")).toHaveValue("ssl");
  await expect(
    page.getByRole("checkbox", { name: "Connexion IMAP sécurisée" }),
  ).toBeChecked();
  await page
    .getByRole("button", { name: "Ce n’est pas le bon service" })
    .click();
  await page.getByRole("button", { name: "Choisir Mailpit local" }).click();
  await expect(
    page.getByText("Mailpit local ne demande ni identifiant ni mot de passe."),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Enregistrer et tester la connexion" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Fermer" }).click();
  const editButtons = page.getByRole("button", { name: /Modifier / });
  if (await editButtons.count()) {
    await editButtons.first().click();
    await expect(
      page.getByRole("dialog", { name: "Modifier la boîte" }),
    ).toBeVisible();
  }
  assertNoErrors();
});

test("Gmail OAuth demo connects without exposing a password", async ({
  page,
}) => {
  test.setTimeout(60_000);
  const assertNoErrors = rejectConsoleErrors(page);
  await page.goto("/mailboxes");
  await page.getByRole("button", { name: "Connecter une boîte" }).click();
  const suffix = Date.now();
  await page
    .getByPlaceholder("facturation@entreprise.fr")
    .fill(`oauth-${suffix}@gmail.com`);
  await page.getByLabel("Méthode de connexion").selectOption("oauth");
  await expect(page.getByText(/Aucun mot de passe à saisir/)).toBeVisible();
  await page.getByRole("button", { name: "Enregistrer et autoriser" }).click();
  await expect(
    page.getByRole("dialog", { name: "Autoriser la boîte avec OAuth" }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Connexion de démonstration" })
    .click();
  const row = page.getByRole("row").filter({
    hasText: `oauth-${suffix}@gmail.com`,
  });
  await expect(row.getByText("OAuth de démonstration")).toBeVisible();
  await expect(row.getByText("Aucun appel fournisseur")).toBeVisible();
  assertNoErrors();
});

test("Microsoft sign-in is prepared from the settings, then offered to mailboxes", async ({
  page,
}) => {
  test.setTimeout(60_000);
  const assertNoErrors = rejectConsoleErrors(page);
  await page.goto("/settings");
  const microsoft = page
    .getByRole("listitem")
    .filter({ hasText: "Microsoft 365 et Outlook" });
  await expect(microsoft.getByText("À préparer")).toBeVisible();
  await microsoft.getByRole("button", { name: "Préparer" }).click();
  // The address to declare at Microsoft is the one people open MailPilot at.
  await expect(
    microsoft.getByText(
      "http://localhost:3000/api/v1/oauth/microsoft/callback",
    ),
  ).toBeVisible();
  const save = microsoft.getByRole("button", { name: "Enregistrer" });
  await expect(save).toBeDisabled();
  await microsoft.getByLabel("ID d’application (client)").fill("e2e-app-id");
  await microsoft.getByLabel("ID de l’annuaire (locataire)").fill("e2e-tenant");
  await microsoft.getByLabel("Valeur du secret client").fill("e2e-secret");
  await save.click();
  await expect(microsoft.getByText("Prête", { exact: true })).toBeVisible();
  // The secret is write-only: it never comes back to the browser.
  await expect(microsoft.getByLabel("Valeur du secret client")).toHaveValue("");

  await page.goto("/mailboxes");
  await page.getByRole("button", { name: "Connecter une boîte" }).click();
  await page
    .getByPlaceholder("facturation@entreprise.fr")
    .fill("compta@cabinet.onmicrosoft.com");
  await expect(page.getByLabel("Méthode de connexion")).toHaveValue("oauth");

  await page.goto("/settings");
  await microsoft.getByRole("button", { name: "Modifier" }).click();
  page.once("dialog", (dialog) => dialog.accept());
  await microsoft.getByRole("button", { name: "Retirer" }).click();
  await expect(microsoft.getByText("À préparer")).toBeVisible();
  assertNoErrors();
});

test("secure public portal accepts a controlled document once", async ({
  page,
}) => {
  test.setTimeout(90_000);
  const assertNoErrors = rejectConsoleErrors(page);
  await page.goto("/cases");
  const firstCase = page.getByRole("link", { name: "Ouvrir" }).first();
  await expect(firstCase).toBeVisible();
  await firstCase.click();
  await page.getByRole("button", { name: "Créer un lien sécurisé" }).click();
  await expect(
    page.getByRole("dialog", { name: "Créer un accès externe sécurisé" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Générer le lien" }).click();
  const linkText = page.locator("span.break-all");
  await expect(linkText).toBeVisible();
  const publicUrl = (await linkText.textContent()) || "";
  expect(publicUrl).toContain("/portal/");

  await page.goto(publicUrl);
  await page.setViewportSize({ width: 320, height: 700 });
  await expect(page.getByText("Portail documentaire sécurisé")).toBeVisible();
  await expectNoPageOverflow(page);
  const fileInput = page.locator('input[type="file"]');
  if (await fileInput.count()) {
    await fileInput.setInputFiles({
      name: "rib-recette.pdf",
      mimeType: "application/pdf",
      buffer: Buffer.from("%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF"),
    });
    await expect(page.getByText(/rib-recette\.pdf/)).toBeVisible();
  }
  const fields = page.locator('input[id^="field-"]');
  for (let index = 0; index < (await fields.count()); index += 1) {
    const field = fields.nth(index);
    if (!(await field.inputValue())) await field.fill(`Valeur ${index + 1}`);
  }
  await page
    .getByRole("checkbox", {
      name: /Je confirme que ces informations sont exactes/,
    })
    .check();
  await page.getByRole("button", { name: "Confirmer et envoyer" }).click();
  await expect(
    page.getByRole("heading", { name: "Envoi confirmé" }),
  ).toBeVisible();
  await page.goto(publicUrl);
  await expect(
    page.getByRole("heading", { name: "Lien indisponible" }),
  ).toBeVisible();
  assertNoErrors();
});

test("catalog preset installs as a new editable draft", async ({ page }) => {
  test.setTimeout(60_000);
  const assertNoErrors = rejectConsoleErrors(page);
  await page.goto("/catalog");
  const preset = page.locator("div.rounded-xl").filter({
    has: page.getByRole("heading", { name: "Traitement de factures" }),
  });
  const previewButton = preset.getByRole("button", { name: "Aperçu" });
  await previewButton.click();
  await expect(
    page.getByRole("heading", { name: "Champs et validations" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Fermer l’aperçu" }).click();

  const installButton = preset.getByRole("button", { name: "Installer" });
  const updateButton = preset.getByRole("button", {
    name: "Créer une mise à jour de Traitement de factures",
  });
  // An installed, up-to-date preset offers neither: it only links to its case type.
  const editLink = preset.getByRole("link", { name: "Modifier" });
  // isVisible() does not wait: let the list settle after the preview closes.
  await expect(
    installButton.or(updateButton).or(editLink).first(),
  ).toBeVisible();
  const fresh = await installButton.isVisible();
  const outdated = !fresh && (await updateButton.isVisible());
  if (fresh || outdated) {
    // Fresh base (or a newer preset): install, read the confirmation, open the draft.
    await (fresh ? installButton : updateButton).click();
    await expect(
      page.getByRole("heading", { name: "Le brouillon est prêt" }),
    ).toBeVisible();
    await page.getByRole("link", { name: "Ouvrir le brouillon" }).click();
    await expect(page).toHaveURL(/\/case-types\/[^/]+/);
    await expect(
      page.getByRole("heading", { name: "Traitement de factures" }),
    ).toBeVisible();
    await expect(page.getByText("Brouillon", { exact: true })).toBeVisible();
  } else {
    // Already installed and up to date: the only thing offered is its edit link, which
    // must lead to the installed case type.
    await expect(installButton).toHaveCount(0);
    await editLink.click();
    await expect(page).toHaveURL(/\/case-types\/[^/]+/);
    await expect(
      page.getByRole("heading", { name: "Traitement de factures" }),
    ).toBeVisible();
  }
  assertNoErrors();
});

test("an operational exception can be locked, commented and resolved with audit", async ({
  page,
}) => {
  test.setTimeout(60_000);
  const assertNoErrors = rejectConsoleErrors(page);
  await page.goto("/work?tab=problems");
  await Promise.all([
    page.waitForResponse(
      (response) =>
        response.url().includes("/api/v1/exceptions/refresh") && response.ok(),
    ),
    page
      .getByRole("button", { name: "Rechercher de nouveaux problèmes" })
      .click(),
  ]);
  // The demo data always holds manipulation attempts; other kinds may be decisions instead.
  await page.getByLabel("Type de problème").selectOption("prompt_injection");
  const examiners = page.getByRole("button", { name: "Examiner" });
  await expect(
    examiners.first(),
    "Aucun problème « Tentative de manipulation » à régler : ce test en règle un à chaque passage, rechargez le jeu de démonstration avant de relancer la recette.",
  ).toBeVisible();
  await examiners.first().click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("tab", { name: "Preuves" })).toBeVisible();
  // Left in charge by an interrupted run: the button then reads « Rendre ».
  const take = dialog.getByRole("button", { name: "Prendre en charge" });
  if (await take.isVisible()) await take.click();
  await expect(dialog.getByRole("button", { name: "Rendre" })).toBeVisible();
  // The proofs are a list anyone can read, never raw technical data.
  await dialog.getByRole("tab", { name: "Preuves" }).click();
  await expect(dialog.locator("pre")).toHaveCount(0);
  await expect(dialog.getByText(/[{}]|rule_key|format:/)).toHaveCount(0);
  await dialog.getByRole("tab", { name: "Commentaires" }).click();
  await dialog
    .getByLabel("Ajouter un commentaire")
    .fill("Vérification effectuée par la recette Playwright.");
  await dialog.getByRole("button", { name: "Publier le commentaire" }).click();
  await expect(
    dialog.getByText("Vérification effectuée par la recette Playwright."),
  ).toBeVisible();
  await dialog.getByRole("tab", { name: "Historique" }).click();
  await expect(dialog.getByText("Commentaire ajouté").first()).toBeVisible();
  await dialog.getByRole("tab", { name: "Régler" }).click();
  await dialog
    .getByLabel("Ce que vous avez fait")
    .fill("Preuves contrôlées, anomalie traitée.");
  await Promise.all([
    page.waitForResponse(
      (response) =>
        response.url().includes("/resolve") &&
        response.request().method() === "POST" &&
        response.ok(),
    ),
    dialog.getByRole("button", { name: "Marquer comme réglé" }).click(),
  ]);
  await expect(dialog.getByText("Problème réglé")).toBeVisible();
  await page.keyboard.press("Escape");
  await page.goto("/audit");
  // The server words this line; only its meaning is checked.
  await expect(page.getByText(/réglé|résolu/i).first()).toBeVisible();
  assertNoErrors();
});

test("sandbox explains a simulated pipeline without production effects", async ({
  page,
}) => {
  const assertNoErrors = rejectConsoleErrors(page);
  await page.goto("/sandbox");
  await page
    .getByLabel("Type et version du dossier")
    .selectOption({ label: "Onboarding fournisseur · v1 · publié" });
  await page.getByRole("button", { name: "Lancer la simulation" }).click();
  await expect(page.getByText("Aucun", { exact: true })).toBeVisible();
  await expect(
    page.getByRole("heading", {
      name: "Exécution simulée — aucun appel à une IA",
    }),
  ).toBeVisible();
  await expect(page.getByText(/Fournisseur : deterministic/)).toBeVisible();
  await expect(page.getByText(/Complétude calculée à \d+ %/)).toBeVisible();
  await page.getByRole("tab", { name: "Données" }).click();
  await expect(
    page.getByText("FR7630006000011234567890189", { exact: true }),
  ).toBeVisible();
  await page.getByRole("tab", { name: "Réponse" }).click();
  await expect(page.getByText("Aperçu uniquement — non envoyé")).toBeVisible();
  assertNoErrors();
});

test("case search and procedure search remain usable", async ({ page }) => {
  const assertNoErrors = rejectConsoleErrors(page);
  // Finished cases are hidden by default: the search must still find them on request.
  await page.goto("/cases?scope=all");
  await page.getByRole("textbox", { name: "Recherche" }).fill("SUP-2026");
  await expect(page).toHaveURL(/q=SUP-2026/);
  await expect(page.getByText(/\d+ résultats?/)).toBeVisible();

  await page.goto("/procedures");
  await page
    .getByPlaceholder("Quelle règle s’applique ?")
    .fill("titulaire du RIB différent de la raison sociale");
  await page.getByRole("button", { name: "Rechercher" }).click();
  await expect(
    // The answer and its status badge can both carry the wording.
    page.getByText(/Sources pertinentes|Source insuffisante/).first(),
  ).toBeVisible();
  assertNoErrors();
});

test("supplier case supports correction, document generation and human review", async ({
  page,
}) => {
  const assertNoErrors = rejectConsoleErrors(page);
  const casesResponse = await page.request.get(
    "/api/v1/cases?q=camille.bernard%40atlas-energies.example&page_size=20",
  );
  expect(casesResponse.ok()).toBeTruthy();
  const casesPayload = (await casesResponse.json()) as {
    items: Array<{ id: string; external_reference: string }>;
  };
  expect(casesPayload.items.length).toBeGreaterThan(0);

  await page.goto(`/cases/${casesPayload.items[0].id}`);
  await page.getByRole("tab", { name: "Données" }).click();
  const correctionButton = page
    .getByRole("button", { name: /Corriger|Renseigner/ })
    .first();
  await expect(correctionButton).toBeVisible();
  await correctionButton.click();
  const correctionDialog = page.getByRole("dialog");
  const currentValue = await correctionDialog.locator("input").inputValue();
  await correctionDialog
    .locator("input")
    .fill(currentValue || "Atlas Énergies SAS");
  await correctionDialog
    .locator("textarea")
    .fill("Valeur vérifiée pendant la recette Playwright.");
  await correctionDialog
    .getByRole("button", { name: "Enregistrer et recalculer" })
    .click();
  await expect(page.getByText(/Valeur enregistrée/)).toBeVisible();

  await page.getByRole("tab", { name: "Documents" }).click();
  const templateSelect = page.getByLabel("Générer depuis un template");
  await expect
    .poll(() => templateSelect.locator("option").count())
    .toBeGreaterThan(1);
  const templateId = await templateSelect
    .locator("option")
    .nth(1)
    .getAttribute("value");
  expect(templateId).toBeTruthy();
  await templateSelect.selectOption(templateId!);
  await expect(page.getByText(/Génération mise en file/)).toBeVisible();
  await page.waitForTimeout(1_000);
  await page.getByRole("button", { name: "Actualiser" }).click();
  await expect(
    page.getByRole("link", { name: "Télécharger" }).first(),
  ).toBeVisible();

  await page.goto("/work?tab=decisions");
  const claimButton = page
    .getByRole("button", { name: "Prendre en charge" })
    .first();
  const decideButton = page.getByRole("button", { name: "Décider" }).first();
  const releaseButton = page.getByRole("button", { name: "Rendre" }).first();
  await expect(
    claimButton.or(decideButton).first(),
    "Aucune décision à prendre : ce test en prend une à chaque passage (le jeu de démonstration en fournit deux), rechargez-le avant de relancer la recette.",
  ).toBeVisible();
  // Left in charge by an interrupted run: give it back first, so the whole path is played.
  if (await decideButton.isVisible()) {
    await releaseButton.click();
    await expect(page.getByText(/Dossier rendu/)).toBeVisible();
  }
  await claimButton.click();
  await expect(page.getByText(/pris ce dossier en charge/)).toBeVisible();
  // « Rendre » gives the case back without deciding; it can then be taken again.
  await expect(decideButton).toBeVisible();
  await releaseButton.click();
  await expect(page.getByText(/Dossier rendu/)).toBeVisible();
  await expect(decideButton).toHaveCount(0);
  await claimButton.click();
  await expect(page.getByText(/pris ce dossier en charge/)).toBeVisible();
  await expect(decideButton).toBeEnabled();
  await decideButton.click();
  await page
    .getByPlaceholder(/Expliquez les contrôles/)
    .fill("Preuves consultées et incohérence traitée pendant la recette.");
  await page.getByRole("button", { name: "Enregistrer la décision" }).click();
  await expect(page.getByText(/Décision enregistrée/)).toBeVisible();
  assertNoErrors();
});

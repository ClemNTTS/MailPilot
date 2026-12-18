// Regenerates the README screenshots and the walkthrough video from a running MailPilot
// loaded with the demonstration (python -m app.demo).
//
//   MAILPILOT_PASSWORD=... node scripts/capture-readme.mjs
//
// Optional: MAILPILOT_URL (default http://localhost:3000), MAILPILOT_EMAIL.
// Writes PNG files and walkthrough.webm to docs/media; see docs/media/README.md for the
// ffmpeg commands that turn the recording into the GIF and MP4 used by the README.
import { chromium } from "@playwright/test";
import { mkdir, rename, rm } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const base = process.env.MAILPILOT_URL || "http://localhost:3000";
const email = process.env.MAILPILOT_EMAIL || "admin@demo.mailpilot.fr";
const password = process.env.MAILPILOT_PASSWORD;
if (!password) throw new Error("MAILPILOT_PASSWORD est requis.");

const media = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../docs/media",
);
const viewport = { width: 1440, height: 900 };
await mkdir(media, { recursive: true });

const browser = await chromium.launch();

async function signIn(page) {
  await page.goto(`${base}/login`);
  await page.getByLabel("Adresse e-mail").fill(email);
  await page.getByLabel("Mot de passe").fill(password);
  await page.getByRole("button", { name: "Se connecter" }).click();
  await page.waitForURL(/\/dashboard/);
}

async function settle(page, ms = 900) {
  await page.waitForLoadState("networkidle").catch(() => {});
  await page.waitForTimeout(ms);
}

async function reviewCase(page) {
  const response = await page.request.get(`${base}/api/v1/cases?page_size=50`);
  const { items } = await response.json();
  let pick = items[0];
  // Prefer the case that shows the most: a human review backed by a cited procedure.
  for (const item of items.filter((entry) => entry.status === "human_review")) {
    const detail = await (
      await page.request.get(`${base}/api/v1/cases/${item.id}`)
    ).json();
    pick = item;
    if (detail.procedure_citations?.some((entry) => entry.status === "cited"))
      break;
  }
  if (!pick) throw new Error("Aucun dossier : chargez la démonstration.");
  return pick.id;
}

async function listLocalModels(page) {
  const list = page.getByRole("button", { name: "Lister" });
  if (await list.isEnabled().catch(() => false)) {
    await list.click();
    await settle(page, 1200);
  }
}

async function showEngine(page) {
  await page
    .getByText("Moteur d’IA", { exact: true })
    .evaluate((node) =>
      node.closest("[data-slot=card]")?.scrollIntoView({ block: "start" }),
    );
  await settle(page, 400);
}

// --- Screenshots -------------------------------------------------------------------
{
  const context = await browser.newContext({ viewport, locale: "fr-FR" });
  const page = await context.newPage();
  const shot = (name) =>
    page.screenshot({ path: path.join(media, `${name}.png`) });
  await signIn(page);
  await settle(page, 1500);
  await shot("dashboard");

  await page.goto(`${base}/cases`);
  await settle(page);
  await shot("cases");

  const caseId = await reviewCase(page);
  await page.goto(`${base}/cases/${caseId}`);
  await settle(page, 1500);
  await shot("case");
  for (const [tab, name] of [
    ["Procédures", "case-procedures"],
    ["Pipeline", "case-pipeline"],
  ]) {
    await page.getByRole("tab", { name: tab }).click();
    await settle(page);
    await shot(name);
  }

  await page.goto(`${base}/reviews`);
  await settle(page);
  await shot("reviews");

  await page.goto(`${base}/integrations`);
  await settle(page);
  await shot("connectors");

  await page.goto(`${base}/settings`);
  await settle(page);
  await listLocalModels(page);
  await showEngine(page);
  await shot("settings-ai");
  await context.close();
}

// --- Walkthrough video -------------------------------------------------------------
{
  const context = await browser.newContext({
    viewport,
    locale: "fr-FR",
    recordVideo: { dir: media, size: viewport },
  });
  const page = await context.newPage();
  await signIn(page);
  await settle(page, 2500);

  await page
    .getByRole("link", { name: "Dossiers", exact: true })
    .first()
    .click();
  await settle(page, 2000);

  const caseId = await reviewCase(page);
  await page.goto(`${base}/cases/${caseId}`);
  await settle(page, 2800);
  for (const tab of [
    "Validations",
    "Procédures",
    "Pièces jointes",
    "Pipeline",
  ]) {
    await page.getByRole("tab", { name: new RegExp(`^${tab}`) }).click();
    await settle(page, 2200);
  }

  await page.goto(`${base}/reviews`);
  await settle(page, 2200);

  await page.goto(`${base}/settings`);
  await settle(page, 1000);
  await showEngine(page);
  await settle(page, 1200);
  await listLocalModels(page);
  await settle(page, 2500);

  const video = page.video();
  await context.close();
  const target = path.join(media, "walkthrough.webm");
  await rm(target, { force: true });
  await rename(await video.path(), target);
}

await browser.close();
console.log(`Captures écrites dans ${media}`);

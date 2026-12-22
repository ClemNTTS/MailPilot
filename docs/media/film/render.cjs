// Renders the film frame by frame, or the storyboard (one still per plan).
//   node render.cjs storyboard <out dir>
//   node render.cjs frames <out dir>        then ffmpeg (see README.md)
const { chromium } = require("@playwright/test");
const fs = require("node:fs");
const path = require("node:path");
const [mode, out] = process.argv.slice(2);
const FPS = 30;
(async () => {
  fs.mkdirSync(out, { recursive: true });
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  await page.goto("file://" + path.resolve(__dirname, "film.html").replace(/\\/g, "/"));
  await page.evaluate(() => document.fonts.ready);
  await page.waitForLoadState("networkidle");
  const duration = await page.evaluate(() => window.DURATION);
  if (mode === "storyboard") {
    const stills = (process.argv[4] || "5,12.5,19.9,24,33,39,44.5").split(",").map(Number);
    for (const [i, t] of stills.entries()) {
      await page.evaluate((time) => window.seek(time), t);
      await page.screenshot({ path: path.join(out, `plan-${i + 1}.png`) });
    }
  } else {
    const total = Math.round(duration * FPS);
    for (let frame = 0; frame < total; frame++) {
      await page.evaluate((time) => window.seek(time), frame / FPS);
      await page.screenshot({ path: path.join(out, `f${String(frame).padStart(5, "0")}.jpg`), type: "jpeg", quality: 95 });
    }
    console.log(total, "frames");
  }
  await browser.close();
})().catch((error) => { console.error(error); process.exit(1); });

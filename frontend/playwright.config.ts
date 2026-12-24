import { defineConfig } from "@playwright/test";
export default defineConfig({
  testDir: "./e2e",
  timeout: 30_000,
  retries: process.env.CI ? 1 : 0,
  // The scenarios share one installation and its settings: one at a time.
  workers: 1,
  use: {
    baseURL: process.env.PLAYWRIGHT_BASE_URL || "http://localhost:3000",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    // The scenarios read the screens in French; without an account, the language is
    // the browser's.
    locale: "fr-FR",
  },
  reporter: process.env.CI ? [["html", { open: "never" }], ["list"]] : "list",
});

import { defineConfig } from "@playwright/test";

// The first visit to a new installation. Kept apart from ./e2e, whose scenarios need the
// development account: this one needs an installation nobody has opened yet.
export default defineConfig({
  testDir: "./e2e-first-run",
  timeout: 300_000,
  retries: 0,
  use: {
    baseURL: process.env.PLAYWRIGHT_BASE_URL || "http://localhost:3000",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    locale: "fr-FR",
  },
  reporter: process.env.CI ? [["html", { open: "never" }], ["list"]] : "list",
});

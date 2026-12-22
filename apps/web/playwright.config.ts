import { defineConfig, devices } from "@playwright/test";

// One worker and one browser at a time (this computer is short on memory). Three projects:
// chrome (the installed Chrome), firefox and webkit (Playwright's own builds). Run one at a time:
//   npx playwright test --project=chrome   (then firefox, then webkit) Expects a fake-mode server, with the per-address run limit raised for tests:
// UNSAY_FAKE_MEKO=1 UNSAY_DEMO_RUNS_PER_HOUR=100 npx next start --port 3001
export default defineConfig({
  testDir: "./e2e",
  workers: 1,
  fullyParallel: false,
  retries: 0,
  timeout: 120_000,
  reporter: [["list"]],
  use: { baseURL: process.env.UNSAY_E2E_BASE ?? "http://localhost:3001", trace: "off" },
  projects: [
    { name: "chrome", use: { ...devices["Desktop Chrome"], channel: "chrome" } },
    { name: "firefox", use: { ...devices["Desktop Firefox"] } },
    { name: "webkit", use: { ...devices["Desktop Safari"] } },
  ],
});

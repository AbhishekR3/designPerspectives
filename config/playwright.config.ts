import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { defineConfig, devices } from "@playwright/test";

// The servers run in the test processes: dp's key folder is a temporary one, never the real home folder.
process.env.XDG_CONFIG_HOME = fs.mkdtempSync(path.join(os.tmpdir(), "dp-e2e-config-"));
delete process.env.DP_SECRET_KEY;

// Browser: Playwright's Chromium (`npx playwright install chromium`), or set DP_E2E_CHROME to the
// path of a Chrome/Chromium binary (it applies to the chromium project only). Tests skip themselves if the UI is not built (static/).
// Paths are relative to this file. Chromium runs every spec; Firefox and WebKit run only the static export's (export.spec.ts).
// Playwright's Firefox does not start on some macOS versions ("Could not find profile folder"): there the firefox project
// is left out unless DP_E2E_FIREFOX=1 (CI runs it on Linux).
const exe = process.env.DP_E2E_CHROME;
const exportOnly = "**/export.spec.ts";
const firefoxHere = process.platform !== "darwin" || process.env.DP_E2E_FIREFOX === "1";

export default defineConfig({
  testDir: "../tests/browser",
  outputDir: "../test-results",
  testMatch: "**/*.spec.ts",
  timeout: 60_000,
  expect: { timeout: 7_000 },
  fullyParallel: true,
  workers: process.env.CI ? 2 : undefined,
  reporter: process.env.GITHUB_ACTIONS ? [["list"], ["github"]] : "list",
  use: { viewport: { width: 1500, height: 950 } },
  projects: [
    { name: "chromium", use: { ...devices["Desktop Chrome"], viewport: { width: 1500, height: 950 }, launchOptions: exe ? { executablePath: exe } : {} } },
    ...(firefoxHere ? [{ name: "firefox", testMatch: exportOnly, use: { ...devices["Desktop Firefox"], viewport: { width: 1500, height: 950 } } }] : []),
    { name: "webkit", testMatch: exportOnly, use: { ...devices["Desktop Safari"], viewport: { width: 1500, height: 950 } } },
  ],
});

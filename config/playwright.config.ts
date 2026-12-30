import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { defineConfig, devices, firefox, webkit } from "@playwright/test";

// The servers run in the test processes: dp's key folder is a temporary one, never the real home folder.
process.env.XDG_CONFIG_HOME = fs.mkdtempSync(path.join(os.tmpdir(), "dp-e2e-config-"));
delete process.env.DP_SECRET_KEY;
// And no test starts the claude program of whoever runs them (tests/unit/claudeFixture.ts has a stand-in).
process.env.DP_CLAUDE = "/no/claude/in/tests";

// Browser: Playwright's Chromium (`npx playwright install chromium`), or set DP_E2E_CHROME to the
// path of a Chrome/Chromium binary (it applies to the chromium project only). Tests skip themselves if the UI is not built (static/).
// Paths are relative to this file. Chromium runs every spec; Firefox and WebKit run only the static export's (export.spec.ts).
// Playwright's Firefox does not start on some macOS versions ("Could not find profile folder"): there the firefox project
// is left out unless DP_E2E_FIREFOX=1 (CI runs it on Linux). The firefox and webkit projects exist only when their browser is
// installed (`npx playwright install webkit firefox`) or DP_E2E_ALL_BROWSERS=1 is set (CI), so Chromium alone is enough locally.
const exe = process.env.DP_E2E_CHROME;
const exportOnly = "**/export.spec.ts";
const all = process.env.DP_E2E_ALL_BROWSERS === "1"; // CI: a missing browser fails loudly
const installed = (b: { executablePath(): string }): boolean => {
  try {
    return fs.existsSync(b.executablePath());
  } catch {
    return false;
  }
};
const firefoxHere = (process.platform !== "darwin" || process.env.DP_E2E_FIREFOX === "1") && (all || installed(firefox));
const webkitHere = all || installed(webkit);

export default defineConfig({
  testDir: "../tests/browser",
  outputDir: "../test-results",
  testMatch: "**/*.spec.ts",
  timeout: 60_000,
  expect: { timeout: 7_000 },
  fullyParallel: true,
  workers: process.env.CI ? 2 : undefined,
  reporter: process.env.GITHUB_ACTIONS ? [["list"], ["github"]] : "list",
  // The app follows the theme of the computer (MOD-14): the tests are of the dark one, and theme.spec.ts is about both.
  use: { viewport: { width: 1500, height: 950 }, colorScheme: "dark" },
  projects: [
    { name: "chromium", use: { ...devices["Desktop Chrome"], viewport: { width: 1500, height: 950 }, launchOptions: exe ? { executablePath: exe } : {} } },
    ...(firefoxHere ? [{ name: "firefox", testMatch: exportOnly, use: { ...devices["Desktop Firefox"], viewport: { width: 1500, height: 950 } } }] : []),
    ...(webkitHere ? [{ name: "webkit", testMatch: exportOnly, use: { ...devices["Desktop Safari"], viewport: { width: 1500, height: 950 } } }] : []),
  ],
});

/** Helper of the Wave 27 browser specs: a test with an exported demo page (`site`, opened from a file: address) and `watch`, which records requests. */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, type Page } from "@playwright/test";
import { BANK_DIR, exportAssetsDir, initProject } from "../../src/core/project.js";
import { exportHtml, writeExport } from "../../src/export/exportHtml.js";
import { plain as base } from "./fixtures.js";

export interface Site {
  /** The `file:` address of index.html. */
  url: string;
  project: string;
  /** The folder the export was written to. */
  out: string;
}

export const test = base.extend<{ site: Site }, { siteFolder: Site | null }>({
  siteFolder: [
    // eslint-disable-next-line no-empty-pattern
    async ({}, use) => {
      if (!exportAssetsDir()) return use(null);
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dp-e2e-export27-"));
      const root = path.join(dir, "project");
      initProject(root, { demo: true, from: BANK_DIR });
      fs.rmSync(path.join(root, "architecture", "drafts"), { recursive: true, force: true });
      const out = path.join(dir, "site");
      const result = await exportHtml({ root, out, date: "2026-12-01" });
      writeExport(result.outDir, result.files);
      await use({ url: `file://${out}/index.html`, project: result.report.project, out });
      fs.rmSync(dir, { recursive: true, force: true });
    },
    { scope: "worker" },
  ],
  site: async ({ siteFolder }, use, testInfo) => {
    testInfo.skip(!siteFolder, "The export UI is not built (static-export/)");
    await use(siteFolder!);
  },
});

export { expect };

/** Record every request; `bad` holds any that is not a GET of a file: address. */
export function watch(page: Page) {
  const seen: string[] = [];
  const bad: string[] = [];
  const errors: string[] = [];
  page.on("request", (r) => {
    seen.push(`${r.method()} ${r.url()}`);
    if (!r.url().startsWith("file:") || r.method() !== "GET") bad.push(`${r.method()} ${r.url()}`);
  });
  // A browser notice about layout timing, not an error of the page.
  page.on("pageerror", (e) => {
    if (!/^ResizeObserver loop/.test(String(e.message))) errors.push(String(e));
  });
  return { seen, bad, errors };
}

export async function openSite(page: Page, site: Site, hash = ""): Promise<void> {
  await page.goto(site.url + hash);
  await page.getByTestId("breadcrumb").waitFor();
}

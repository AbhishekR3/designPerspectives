/** Catalog links (HUB-06): a linked copy's panel says what it takes from the catalog and offers "Open in catalog", which opens the Catalog page on that entry with the focus on it; the entry's usage chips name the copies; outside a hub and in the exported page the link is not offered. */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { serve } from "@hono/node-server";
import { expect } from "@playwright/test";
import { fixedKey } from "../../src/core/credentials.js";
import { staticDir, exportAssetsDir } from "../../src/core/project.js";
import { exportHtml, writeExport } from "../../src/export/exportHtml.js";
import { copyDemoHub, createHubApp } from "../../src/server/hub.js";
import { openDiagram, plain as base, test as serverTest } from "./fixtures.js";
import { watch } from "./exportSite.js";

const test = base.extend<{ hub: { url: string; root: string } }>({
  // eslint-disable-next-line no-empty-pattern -- Playwright fixtures take their dependencies as an object pattern
  hub: async ({}, use, testInfo) => {
    testInfo.skip(staticDir() === null, "UI not built");
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "dp-e2e-hub-"));
    copyDemoHub(root);
    const { app } = createHubApp(root, { keys: fixedKey("e2e-test-key") });
    const srv = await new Promise<ReturnType<typeof serve>>((resolve) => {
      const s = serve({ fetch: app.fetch, port: 0, hostname: "127.0.0.1" }, () => resolve(s));
    });
    await use({ url: `http://127.0.0.1:${(srv.address() as AddressInfo).port}/`, root });
    (srv as { closeAllConnections?: () => void }).closeAllConnections?.();
    await new Promise((r) => srv.close(r));
    fs.rmSync(root, { recursive: true, force: true });
  },
});

/** The demo hub's Payments project holds a linked copy of the catalog's Identity Provider. */
const COPY = "identity-provider";
const OPEN_COPY = `#/d/landscape?pr=payments&reveal=${COPY}`;

test("a linked copy says what it takes from the catalog and opens the catalog on its entry, which has the focus", async ({ page, hub }) => {
  await page.goto(`${hub.url}${OPEN_COPY}`);
  const note = page.getByTestId("catalog-linked");
  await expect(note).toContainText("Identity Provider");
  await expect(note).toContainText("Its name and description (and technology, for a container or component) come from the catalog");
  await expect(note).toContainText("notes, cost, owner and tags are this project's own");
  await page.getByTestId("catalog-open").click();
  await expect(page).toHaveURL(new RegExp(`#/catalog\\?e=${COPY}$`));
  await expect(page.getByTestId("catalog-page")).toBeVisible();
  const row = page.locator(`[data-entry="${COPY}"]`);
  await expect(row).toBeVisible();
  await expect(row).toBeFocused();
  await expect(page.getByTestId(`shared-${COPY}`)).toBeFocused();
});

test("the link is pressed by keyboard", async ({ page, hub }) => {
  await page.goto(`${hub.url}${OPEN_COPY}`);
  await page.getByTestId("catalog-open").focus();
  await expect(page.getByTestId("catalog-open")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(new RegExp(`#/catalog\\?e=${COPY}$`));
  await expect(page.locator(`[data-entry="${COPY}"]`)).toBeFocused();
});

test("the entry's usage chips name the copy: its name is in the hover text of each project's chip", async ({ page, hub }) => {
  // The hub brings a copy's name back to the catalog's, so the chip adds the name only for a copy that differs; here the hover text carries it.
  await page.goto(`${hub.url}#/catalog?e=${COPY}`);
  await expect(page.getByTestId(`shared-${COPY}`).locator("a.link-chip", { hasText: "Payments" })).toHaveAttribute("title", /^Identity Provider/);
  const chips = page.getByTestId("shared-customer").locator("a.link-chip");
  await expect(chips).toHaveCount(2);
  for (const chip of await chips.all()) await expect(chip).toHaveAttribute("title", /^Customer/);
});

test("another project's linked copy of a catalog entry has the link too", async ({ page, hub }) => {
  // In the hub's other project the same catalog entry has its own copy, with the link too.
  await page.goto(`${hub.url}#/d/landscape?pr=onboarding&reveal=customer`);
  await expect(page.getByTestId("catalog-linked")).toBeVisible();
  await expect(page.getByTestId("catalog-open")).toBeVisible();
});

serverTest("outside a hub there is no linked copy, so no link is offered", async ({ page }) => {
  await openDiagram(page, "landscape");
  await page.getByTestId("node-atm").click();
  await expect(page.getByTestId("object-panel")).toBeVisible();
  await expect(page.getByTestId("catalog-linked")).toHaveCount(0);
  await expect(page.getByTestId("catalog-open")).toHaveCount(0);
});

base("in the exported page of a project with a linked copy the link is not offered", async ({ browser }, testInfo) => {
  testInfo.skip(!exportAssetsDir(), "The export UI is not built (static-export/)");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dp-e2e-hubexport-"));
  try {
    const hubRoot = path.join(dir, "hub");
    fs.mkdirSync(hubRoot);
    copyDemoHub(hubRoot);
    const out = path.join(dir, "site");
    const result = await exportHtml({ root: path.join(hubRoot, "payments"), out, date: "2026-12-01" });
    writeExport(result.outDir, result.files);
    const context = await browser.newContext();
    const page = await context.newPage();
    const w = watch(page);
    await page.goto(`file://${out}/index.html#/d/landscape?reveal=${COPY}`);
    await page.getByTestId("breadcrumb").waitFor();
    await expect(page.getByTestId(`node-${COPY}`)).toBeVisible();
    await page.getByTestId(`node-${COPY}`).click();
    await expect(page.getByTestId("object-panel")).toBeVisible();
    await expect(page.getByTestId("catalog-open")).toHaveCount(0);
    expect(w.bad).toEqual([]);
    expect(w.errors).toEqual([]);
    await context.close();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

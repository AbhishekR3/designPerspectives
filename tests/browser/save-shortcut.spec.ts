/** Ctrl/Cmd+S (CAN-12): the browser's Save dialog never opens (the key is caught in the capture phase, whoever stops the event), the key saves a text field that saves when left (as Tab does), names a form that has its own Save button, and otherwise says there is nothing to do (the export: it is a read-only snapshot); the code editor keeps its own save. */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { serve } from "@hono/node-server";
import type { Page } from "@playwright/test";
import { fixedKey } from "../../src/core/credentials.js";
import { staticDir } from "../../src/core/project.js";
import { copyDemoHub, createHubApp } from "../../src/server/hub.js";
import { sampleTooLong } from "../../src/shared/samples.js";
import { api, expect, node, openDiagram, openPart, plain as base, type Server, test, waitUntil } from "./fixtures.js";
import { openSite, test as siteTest } from "./exportSite.js";

const NOTHING = "Everything is saved; nothing to do";
const KEY = "containers-internet-banking-system";
const REL = "web-application--single-page-application";
const json = { "Content-Type": "application/json" };

/** Record `defaultPrevented` of every keydown at the end of the capture phase of `window`: after dp's own capture listener (registered first), and even when a component stops the event from bubbling. */
async function recordKeys(page: Page, capture = true): Promise<() => Promise<boolean[]>> {
  await page.evaluate((useCapture) => {
    const w = window as unknown as { __saveKeys: boolean[] };
    w.__saveKeys = [];
    window.addEventListener(
      "keydown",
      (e) => {
        if (e.key.toLowerCase() === "s" && (e.ctrlKey || e.metaKey)) w.__saveKeys.push(e.defaultPrevented);
      },
      useCapture,
    );
  }, capture);
  return () => page.evaluate(() => (window as unknown as { __saveKeys: boolean[] }).__saveKeys);
}

/** Every request that is not a GET, from now on. */
function writesOf(page: Page): string[] {
  const writes: string[] = [];
  page.on("request", (r) => {
    if (r.method() !== "GET") writes.push(`${r.method()} ${r.url()}`);
  });
  return writes;
}

const element = async (server: Server, id: string) => (await api(server, "/state")).elements.find((e: { id: string }) => e.id === id);
const relationship = async (server: Server, id: string) => (await api(server, "/state")).relationships.find((r: { id: string }) => r.id === id);

test("on a diagram Ctrl+S and Meta+S say there is nothing to do, keep the browser's Save dialog shut and send nothing", async ({ page }) => {
  await openDiagram(page, KEY);
  const keys = await recordKeys(page);
  const writes = writesOf(page);
  await page.keyboard.press("Control+s");
  await expect(page.getByTestId("toast-success")).toHaveText(NOTHING);
  await page.keyboard.press("Meta+s");
  await page.waitForTimeout(300);
  expect(await keys()).toEqual([true, true]);
  expect(writes).toEqual([]);
});

test("in a field that saves when left, Ctrl+S saves the text as Tab does, with no notice, and the focus stays", async ({ page, server }) => {
  await openDiagram(page, KEY);
  await node(page, "api-application").click();
  const keys = await recordKeys(page);
  const field = page.getByTestId("field-description");
  await field.fill("Typed and saved with the key");
  await expect(field).toHaveAttribute("data-unsaved", "true");
  await page.keyboard.press("Control+s");
  await waitUntil(async () => (await element(server, "api-application")).description === "Typed and saved with the key");
  await expect(field).toBeFocused();
  await expect(field).not.toHaveAttribute("data-unsaved", "true");
  await page.waitForTimeout(400);
  await expect(page.locator("[data-testid^=toast-]")).toHaveCount(0);
  expect(await keys()).toEqual([true]);
});

test("a row of a list editor is saved by Ctrl+S, followed by the notice that everything is saved", async ({ page, server }) => {
  await openDiagram(page, KEY);
  await node(page, "api-application").click();
  const head = page.getByTestId("sec-tradeoffs").locator(".p-section-head");
  if ((await head.getAttribute("aria-expanded")) !== "true") await head.click();
  const before = (await element(server, "api-application")).tradeoffs.length;
  await page.getByTestId("tradeoffs-add").click();
  const row = page.getByTestId("tradeoffs").locator(".rowed").last();
  const text = row.getByPlaceholder("What is the tradeoff?");
  await text.fill("Saved with Ctrl+S");
  await text.focus();
  await page.keyboard.press("Control+s");
  await waitUntil(async () => (await element(server, "api-application")).tradeoffs.some((t: { text: string }) => t.text === "Saved with Ctrl+S"));
  expect((await element(server, "api-application")).tradeoffs.length).toBe(before + 1);
  await expect(page.getByTestId("toast-success")).toHaveText(NOTHING);
});

test("a sample of 1,001 characters is kept in its field and refused under it by Ctrl+S; nothing is saved", async ({ page, server }) => {
  await openDiagram(page, KEY);
  await page.getByTestId(`edge-${REL}`).click();
  const head = page.getByTestId("sec-rel-example").locator(".p-section-head");
  if ((await head.getAttribute("aria-expanded")) !== "true") await head.click();
  const field = page.getByTestId("rel-example");
  const before = (await relationship(server, REL)).example;
  const long = "x".repeat(1001);
  const writes = writesOf(page);
  await field.fill(long);
  await field.press("Control+s");
  await expect(page.getByRole("alert").filter({ hasText: "too long" })).toHaveText(sampleTooLong("this relationship", 1001));
  await expect(field).toHaveValue(long);
  await page.waitForTimeout(300);
  expect(writes).toEqual([]);
  expect((await relationship(server, REL)).example).toBe(before);
});

test.describe("a form with its own Save button", () => {
  test("the tag group dialog is named, and nothing is saved", async ({ page, server }) => {
    await openDiagram(page, KEY);
    const keys = await recordKeys(page);
    await page.getByTestId("new-tag-group").click();
    await page.getByTestId("tg-name").fill("Compliance");
    const writes = writesOf(page);
    await page.keyboard.press("Control+s");
    await expect(page.getByTestId("toast-info")).toHaveText("This form has changes that are not saved. Use its Save button.");
    await expect(page.getByTestId("tg-name")).toHaveValue("Compliance");
    await page.waitForTimeout(300);
    expect(writes).toEqual([]);
    expect((await api(server, "/state")).tagGroups.map((g: { name: string }) => g.name)).not.toContain("Compliance");
    expect(await keys()).toEqual([true]);
  });

  test("the open part of a decision is saved with the key, also when the focus is not in it, and the Save dialog stays shut", async ({ page, server }) => {
    await openDiagram(page, KEY);
    await page.getByTestId("open-decisions").click();
    await page.getByTestId("decision-0003").click();
    const context = page.getByTestId("decision-context");
    const stored = async () => ((await api(server, "/decisions/0003")) as { context: string }).context;
    const before = await stored();
    const keys = await recordKeys(page, false);
    await openPart(page, "context");
    await context.fill(`${before} and a half sentence`);
    await page.keyboard.press("Control+s");
    await expect(page.getByTestId("decision-editor")).toHaveCount(0);
    expect(await stored()).toBe(`${before} and a half sentence`);
    await openPart(page, "context");
    await context.fill(`${before} and a whole one.`);
    await context.blur();
    await page.keyboard.press("Control+s");
    await expect(page.getByTestId("decision-editor")).toHaveCount(0);
    expect(await stored()).toBe(`${before} and a whole one.`);
    expect(await keys()).toEqual([true, true]);
    // With nothing changed the key says so, and sends nothing.
    await openPart(page, "context");
    const writes = writesOf(page);
    await page.keyboard.press("Control+s");
    await expect(page.getByTestId("toast-success")).toHaveText(NOTHING);
    await page.waitForTimeout(300);
    expect(writes).toEqual([]);
  });
});

test("the in-place rename is saved by Ctrl+S although it stops key events, and the Save dialog stays shut", async ({ page, server }) => {
  await openDiagram(page, KEY);
  await node(page, "api-application").click();
  const keys = await recordKeys(page);
  await page.keyboard.press("F2");
  const input = page.getByTestId("inline-name");
  await expect(input).toBeFocused();
  await input.fill("Core API");
  await page.keyboard.press("Control+s");
  await waitUntil(async () => (await element(server, "api-application")).name === "Core API");
  await expect(input).toHaveCount(0);
  expect(await keys()).toEqual([true]);
});

test("with the right-click menu open Ctrl+S gives the notice and the Save dialog stays shut", async ({ page }) => {
  await openDiagram(page, KEY);
  const keys = await recordKeys(page);
  await node(page, "api-application").click({ button: "right" });
  await expect(page.getByTestId("ctx-comment")).toBeVisible();
  await page.keyboard.press("Control+s");
  await expect(page.getByTestId("toast-success")).toHaveText(NOTHING);
  expect(await keys()).toEqual([true]);
});

test.describe("the code editor", () => {
  test("keeps its own Ctrl+S, also with Shift held: the change is saved to the draft and no notice is shown", async ({ page, server }) => {
    const created = await fetch(`${server.url}api/drafts`, { method: "POST", headers: json, body: JSON.stringify({ title: "Accounts v2" }) });
    const id = ((await created.json()) as { id: string }).id;
    const file = path.join(server.root, "sample_code", "api", "accounts.py");
    const before = fs.readFileSync(file, "utf-8");
    await openDiagram(page, "code-accounts-summary-controller");
    await page.getByTestId(`draft-${id}`).click();
    await expect(page.getByTestId("draft-banner")).toBeVisible();
    await node(page, "file:sample_code/api/accounts.py").dblclick();
    const editor = page.getByTestId("code-editor");
    await editor.fill("# planned with the key\n");
    // The editor prevents the default itself, in its own handler: seen at the end of the bubble phase.
    const keys = await recordKeys(page, false);
    await editor.press("Control+s");
    await expect(page.getByTestId("code-draft-note")).toContainText("plans a change to this file");
    await expect(page.locator("[data-testid^=toast-]")).toHaveCount(0);
    // The key is the editor's own: the page's listener leaves it alone and the editor prevents the default itself.
    expect(await keys()).toEqual([true]);

    await editor.fill("# planned again, shifted\n");
    await editor.press("Control+Shift+S");
    await expect
      .poll(async () =>
        (await (await fetch(`${server.url}api/code/file?path=sample_code/api/accounts.py`, { headers: { ...json, "X-DP-Model": `draft:${id}` } })).text()).includes("planned again, shifted"),
      )
      .toBe(true);
    await expect(page.locator("[data-testid^=toast-]")).toHaveCount(0);
    expect(await keys()).toEqual([true, true]);
    expect(fs.readFileSync(file, "utf-8")).toBe(before); // the code folder is untouched
  });
});

// ------------------------------------------------------------------ the hub's home page

const hubTest = base.extend<{ hub: { url: string; root: string } }>({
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

hubTest("on the hub's home page Ctrl+S gives the same notice", async ({ page, hub }) => {
  await page.goto(`${hub.url}#/home`);
  await expect(page.getByTestId("home-page")).toBeVisible();
  const keys = await recordKeys(page);
  await page.keyboard.press("Control+s");
  await expect(page.getByTestId("toast-success")).toHaveText(NOTHING);
  expect(await keys()).toEqual([true]);
});

siteTest.describe("an exported page", () => {
  siteTest("says it is a read-only snapshot", async ({ page, site }) => {
    await openSite(page, site);
    const keys = await recordKeys(page);
    await page.keyboard.press("Control+s");
    await expect(page.getByTestId("toast-info")).toHaveText("Nothing to save: this is a read-only snapshot.");
    expect(await keys()).toEqual([true]);
  });
});

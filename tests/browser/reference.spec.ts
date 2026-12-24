/** Reference notes in the browser (Waves 3 and 8a): starter entries, reading and editing an entry by keyboard, the address of each note in a project and on a hub's own page, and the search finding the Decisions page. */

import fs from "node:fs";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { serve } from "@hono/node-server";
import { test as base, type Page } from "@playwright/test";
import { fixedKey } from "../../src/core/credentials.js";
import { staticDir } from "../../src/core/project.js";
import { copyDemoHub, createHubApp } from "../../src/server/hub.js";
import { confirmDialog, expect, openDiagram, test } from "./fixtures.js";

const KEY = "containers-internet-banking-system";
/** The heading of the note that is shown. */
const heading = (page: Page, name: string) => page.getByTestId("reference-entry").getByRole("heading", { level: 2, name });

test.describe("reference notes", () => {
  test("add the starters, open an entry, edit and save it with the keyboard", async ({ page }) => {
    await openDiagram(page, KEY);
    await page.getByTestId("reference-btn").click();
    await expect(page.getByTestId("reference-page")).toBeVisible();
    await page.getByTestId("reference-starters").click();
    await expect(page.getByTestId("reference-starters")).toHaveCount(0);
    const rows = page.getByTestId("reference-list").locator("button.dec-item");
    expect(await rows.count()).toBeGreaterThan(5);

    // Search narrows the list; the first row opens with its sections.
    await page.getByTestId("reference-search").fill("entity");
    await rows.first().click();
    await expect(page.getByTestId("reference-entry")).toContainText("Summary");
    await page.getByTestId("reference-entry").getByRole("heading", { level: 2 }).textContent();

    await page.getByTestId("reference-edit").click();
    await page.getByTestId("reference-field-notes").fill("Seen in our statements service.");
    await page.keyboard.press("ControlOrMeta+Enter");
    await expect(page.getByTestId("reference-editor")).toHaveCount(0);
    await expect(page.getByTestId("reference-entry")).toContainText("Seen in our statements service.");

    // A heading line in a section is refused with the server's message.
    await page.getByTestId("reference-edit").click();
    await page.getByTestId("reference-field-example").fill("# Not allowed");
    await page.getByTestId("reference-save").click();
    await expect(page.getByTestId("reference-error")).toBeVisible();

    // Escape leaves the editor (asks first because of the unsaved text).
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("dialog")).toContainText("Discard your unsaved changes?");
    await page.getByTestId("dialog-confirm").click();
    await expect(page.getByTestId("reference-editor")).toHaveCount(0);
  });

  test("searching for ADR finds the Decisions page, which keeps its name", async ({ page }) => {
    await openDiagram(page, KEY);
    await page.keyboard.press("ControlOrMeta+k");
    await page.getByTestId("search-input").fill("ADR");
    await expect(page.getByTestId("result-page-decisions")).toBeVisible();
    await page.getByTestId("search-input").press("Enter");
    await expect(page.getByTestId("decisions-page")).toBeVisible();
    await expect(page.getByTestId("open-decisions")).toContainText("Decisions");
  });
});

test.describe("the address of a note", () => {
  test.use({ sampleRecords: true });

  test("opens the note with the focus on its heading; Back and Forward go from note to note", async ({ page, server }) => {
    const errors: string[] = [];
    page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
    await page.goto("about:blank");
    await page.goto(`${server.url}#/d/${KEY}?p=reference/entity-trap`);
    await expect(heading(page, "Entity Trap")).toBeFocused();
    await expect(page.getByTestId("reference-project-entity-trap")).toHaveClass(/\bon\b/);

    // Picked in the list: another address, and the focus stays in the list.
    await page.getByTestId("reference-project-cqrs").click();
    await expect(heading(page, "CQRS")).toBeVisible();
    await expect(page).toHaveURL(/p=reference(\/|%2F)cqrs$/);
    await expect(page.getByTestId("reference-project-cqrs")).toBeFocused();

    await page.goBack();
    await expect(heading(page, "Entity Trap")).toBeFocused();
    await page.goForward();
    await expect(heading(page, "CQRS")).toBeFocused();
    await page.goBack();
    await page.reload();
    await expect(heading(page, "Entity Trap")).toBeVisible();
    expect(errors).toEqual([]);
  });

  test("of a note that is not there says so, with the list beside it; and an edit that is not saved is asked about before Back", async ({ page, server }) => {
    await openDiagram(page, KEY);
    await page.evaluate((k) => (window.location.hash = `#/d/${k}?p=reference/no-such-note`), KEY);
    await expect(page.getByTestId("reference-page").locator(".dec-detail .error-text")).toBeVisible();
    await page.getByTestId("reference-project-entity-trap").click();
    await expect(heading(page, "Entity Trap")).toBeVisible();

    await page.getByTestId("reference-edit").click();
    await page.getByTestId("reference-field-notes").fill("Half a thought");
    await page.goBack();
    await expect(page.getByTestId("dialog")).toContainText("This note has changes that are not saved.");
    await page.getByTestId("dialog-cancel").click();
    await expect(page).toHaveURL(/p=reference(\/|%2F)entity-trap$/);
    await expect(page.getByTestId("reference-field-notes")).toHaveValue("Half a thought");
    await page.goBack();
    await confirmDialog(page);
    await expect(page).toHaveURL(/no-such-note$/);
    expect(fs.readFileSync(path.join(server.root, "architecture", "reference", "entity-trap.md"), "utf-8")).not.toContain("Half a thought");
  });

  test("Undo with the focus on a choice of the form does not take back a change of the model behind it", async ({ page, server }) => {
    const rules = () => JSON.parse(fs.readFileSync(path.join(server.root, "architecture", "designperspectives.json"), "utf-8")).rules;
    const r = await fetch(`${server.url}api/rules-settings`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ presets: { "c4-basics": false } }) });
    expect(r.ok, await r.text()).toBe(true);
    expect(rules()).toEqual({ presets: [] });
    await page.reload();
    await openDiagram(page, KEY);
    await page.getByTestId("reference-btn").click();
    await page.getByTestId("reference-project-entity-trap").click();
    await page.getByTestId("reference-edit").click();
    const kind = page.getByTestId("reference-kind-field");
    await kind.selectOption("pattern");
    await kind.press("ControlOrMeta+z");
    await page.waitForTimeout(400);
    expect(rules()).toEqual({ presets: [] });
    await expect(kind).toHaveValue("pattern");
  });

  test("follows a new note, and goes back to the list when a note is deleted", async ({ page }) => {
    await openDiagram(page, KEY);
    await page.getByTestId("reference-btn").click();
    await page.getByTestId("reference-new").click();
    await page.getByTestId("reference-title").fill("Our own pattern");
    await page.getByTestId("reference-field-summary").fill("What we do.");
    await page.getByTestId("reference-save").click();
    await expect(heading(page, "Our own pattern")).toBeFocused();
    await expect(page).toHaveURL(/p=reference(\/|%2F)our-own-pattern$/);
    await page.getByTestId("reference-delete").click();
    await confirmDialog(page);
    await expect(page).toHaveURL(/p=reference$/);
    await expect(page.getByTestId("reference-project-our-own-pattern")).toHaveCount(0);
  });
});

const hubTest = base.extend<{ hub: { url: string; root: string } }>({
  // eslint-disable-next-line no-empty-pattern -- Playwright fixtures take their dependencies as an object pattern
  hub: async ({}, use, testInfo) => {
    testInfo.skip(staticDir() === null, "UI not built");
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "dp-e2e-ref-hub-"));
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

hubTest.describe("the notes of a hub", () => {
  /** Add a note to the hub (no project) or to one of its projects. */
  const add = async (url: string, project: string | null, title: string, summary: string) => {
    const r = await fetch(`${url}api/${project ? "reference" : "hub/reference"}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(project ? { "X-DP-Project": project } : {}) },
      body: JSON.stringify({ title, summary }),
    });
    expect(r.ok, await r.text()).toBe(true);
  };

  hubTest("have addresses on the hub's own page, with Back and Forward", async ({ page, hub }) => {
    await add(hub.url, null, "First shared", "One.");
    await add(hub.url, null, "Second shared", "Two.");
    await page.goto(`${hub.url}#/reference/first-shared`);
    await expect(heading(page, "First shared")).toBeFocused();
    await page.getByTestId("reference-hub-second-shared").click();
    await expect(page).toHaveURL(/#\/reference\/second-shared$/);
    await expect(heading(page, "Second shared")).toBeVisible();
    await page.goBack();
    await expect(heading(page, "First shared")).toBeFocused();
    await page.goForward();
    await expect(heading(page, "Second shared")).toBeFocused();
    // There is no Rules page in a hub, so no note links to one.
    await expect(page.locator('[data-testid^="reference-rule-"]')).toHaveCount(0);
  });

  hubTest("that a project replaces has an address of its own beside the project's", async ({ page, hub }) => {
    await add(hub.url, null, "Shared pattern", "The hub's words.");
    await add(hub.url, "payments", "Shared pattern", "The project's words.");
    await page.goto(`${hub.url}#/d/landscape?pr=payments&p=reference/shared-pattern`);
    const entry = page.getByTestId("reference-entry");
    await expect(entry).toContainText("The project's words.");
    await page.getByTestId("reference-hub-shared-pattern").click();
    await expect(entry).toContainText("The hub's words.");
    await expect(page).toHaveURL(/p=reference(\/|%2F)hub(\/|%2F)shared-pattern/);
    await page.goBack();
    await expect(entry).toContainText("The project's words.");
  });
});

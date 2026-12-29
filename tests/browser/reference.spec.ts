/** Reference notes in the browser (Waves 3 and 8a): starter entries, reading and editing an entry by keyboard, the address of each note in a project and on a hub's own page, and the search finding the Decisions page. */

import fs from "node:fs";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { serve } from "@hono/node-server";
import type { Page } from "@playwright/test";
import { fixedKey } from "../../src/core/credentials.js";
import { staticDir } from "../../src/core/project.js";
import { copyDemoHub, createHubApp } from "../../src/server/hub.js";
import { confirmDialog, expect, openDiagram, plain as base, sizeTo, test } from "./fixtures.js";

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
    // The form that is open is not dropped for a new one.
    await expect(page.getByTestId("reference-new")).toBeDisabled();
    await expect(page.getByTestId("reference-field-example")).toHaveValue("# Not allowed");

    // Escape leaves the editor (asks first because of the unsaved text).
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("dialog")).toContainText("Discard your unsaved changes?");
    await page.getByTestId("dialog-confirm").click();
    await expect(page.getByTestId("reference-editor")).toHaveCount(0);
  });

  test("the list says which note is shown, and the focus is not lost when a form, a note or a button goes", async ({ page }) => {
    await openDiagram(page, KEY);
    await page.getByTestId("reference-btn").press("Enter");
    const top = page.getByRole("heading", { level: 1, name: /^Reference notes/ });
    await page.getByTestId("reference-starters").press("Enter");
    await expect(page.getByTestId("reference-starters")).toHaveCount(0);
    await expect(top).toBeFocused();

    const cqrs = page.getByTestId("reference-project-cqrs");
    await cqrs.press("Enter");
    await expect(page.getByTestId("reference-said")).toHaveText("CQRS is shown.");
    await expect(cqrs).toBeFocused();
    await expect(cqrs).toHaveAttribute("aria-current", "true");
    await expect(page.getByTestId("reference-list").locator("[aria-current]")).toHaveCount(1);

    const edit = page.getByTestId("reference-edit");
    await edit.press("Enter");
    await expect(page.getByTestId("reference-title")).toBeFocused();
    await page.getByTestId("reference-cancel").press("Enter");
    await expect(edit).toBeFocused();
    await edit.press("Enter");
    await expect(page.getByTestId("reference-title")).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(edit).toBeFocused();
    await page.getByTestId("reference-new").press("Enter");
    await expect(page.getByTestId("reference-title")).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("reference-new")).toBeFocused();

    await page.getByTestId("reference-delete").press("Enter");
    await confirmDialog(page);
    await expect(cqrs).toHaveCount(0);
    await expect(page.getByTestId("reference-said")).toHaveText("The note is deleted.");
    await expect(top).toBeFocused();
  });

  test("Escape does not close the form over a half-typed tag", async ({ page }) => {
    await openDiagram(page, KEY);
    await page.getByTestId("reference-btn").click();
    await page.getByTestId("reference-new").click();
    const tag = page.getByTestId("reference-tags-input");
    await tag.fill("integr");
    await tag.press("Escape");
    await expect(tag).toHaveValue("integr");
  });

  test("an open note keeps a readable width whatever the panels take, and the check box of the form sits by its label", async ({ page }) => {
    await openDiagram(page, KEY);
    await page.getByTestId("reference-btn").click();
    await page.getByTestId("reference-starters").click();
    await page.getByTestId("reference-project-accidental-soa").click();
    const entry = page.getByTestId("reference-entry");
    for (const [w, h] of [
      [1440, 900],
      [1100, 800],
      [1024, 768],
      [800, 700],
    ] as const) {
      await sizeTo(page, w, h);
      // A compact window starts without the details panel only at load: here it is as open as the window allows.
      await expect.poll(async () => (await entry.boundingBox())!.width, { message: `${w} px` }).toBeGreaterThan(300);
    }

    await sizeTo(page, 1440, 900);
    await page.getByTestId("reference-edit").click();
    const label = page.locator("label.field.row");
    const box = (await label.locator("input").boundingBox())!;
    const text = (await label.locator("span").boundingBox())!;
    const form = (await page.getByTestId("reference-editor").boundingBox())!;
    expect(box.x - form.x).toBeLessThan(40);
    expect(text.x).toBeGreaterThan(box.x + box.width);
    expect(Math.abs(text.y + text.height / 2 - (box.y + box.height / 2))).toBeLessThan(5);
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

  test("Back from a form with nothing typed shows what the address says: the list, or the note before it, and no form", async ({ page }) => {
    await openDiagram(page, KEY);
    await page.getByTestId("reference-btn").click();
    const form = page.getByTestId("reference-editor");
    const entityTrap = page.getByTestId("reference-project-entity-trap");
    await entityTrap.click();
    await page.getByTestId("reference-edit").click();
    await expect(form).toBeVisible();
    await page.goBack();
    await expect(page).toHaveURL(/p=reference$/);
    await expect(form).toHaveCount(0);
    await expect(page.getByTestId("reference-page").locator(".dec-intro")).toBeVisible();
    // What had the focus is gone with the form.
    await expect(page.getByRole("heading", { level: 1, name: /^Reference notes/ })).toBeFocused();

    await entityTrap.click();
    await expect(heading(page, "Entity Trap")).toBeVisible();
    await page.getByTestId("reference-project-cqrs").click();
    await expect(heading(page, "CQRS")).toBeVisible();
    await page.getByTestId("reference-edit").click();
    await expect(page.getByTestId("reference-title")).toHaveValue("CQRS");
    await page.goBack();
    await expect(form).toHaveCount(0);
    await expect(heading(page, "Entity Trap")).toBeFocused();

    // A new note is no other address: its form stays until one is gone to.
    await page.getByTestId("reference-new").click();
    await expect(form).toContainText("New note");
    await expect(page).toHaveURL(/p=reference(\/|%2F)entity-trap$/);
    await page.goBack();
    await expect(form).toHaveCount(0);
  });

  test("Undo with the focus on a choice of the form does not take back a change of the model behind it", async ({ page, server }) => {
    const rules = () => JSON.parse(fs.readFileSync(path.join(server.root, "architecture", "designperspectives.json"), "utf-8")).rules;
    const r = await fetch(`${server.url}api/rules-settings`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ presets: { "c4-basics": false } }) });
    expect(r.ok, await r.text()).toBe(true);
    // The demo's own rules, without that preset.
    const changed = rules();
    expect(changed.presets).toEqual(["structure"]);
    await page.reload();
    await openDiagram(page, KEY);
    await page.getByTestId("reference-btn").click();
    await page.getByTestId("reference-project-entity-trap").click();
    await page.getByTestId("reference-edit").click();
    const kind = page.getByTestId("reference-kind-field");
    await kind.selectOption("pattern");
    await kind.press("ControlOrMeta+z");
    await page.waitForTimeout(400);
    expect(rules()).toEqual(changed);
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

  hubTest("that a project replaces offers its own note and no copy", async ({ page, hub }) => {
    await add(hub.url, null, "Shared pattern", "The hub's words.");
    await add(hub.url, "payments", "Shared pattern", "The project's words.");
    await page.goto(`${hub.url}#/d/landscape?pr=payments&p=reference/hub/shared-pattern`);
    await expect(page.getByTestId("reference-hub-note")).toContainText("This project has its own note, which is used instead.");
    await expect(page.getByTestId("reference-copy")).toHaveCount(0);
    await page.getByTestId("reference-open-own").press("Enter");
    await expect(page.getByTestId("reference-entry")).toContainText("The project's words.");
    await expect(heading(page, "Shared pattern")).toBeFocused();
  });

  hubTest("copied to a project keeps the focus on the note, whose button is gone", async ({ page, hub }) => {
    await add(hub.url, null, "Shared pattern", "The hub's words.");
    await page.goto(`${hub.url}#/d/landscape?pr=payments&p=reference/shared-pattern`);
    await expect(heading(page, "Shared pattern")).toBeFocused();
    await page.getByTestId("reference-copy").press("Enter");
    await expect(page.getByTestId("reference-copy")).toHaveCount(0);
    await expect(heading(page, "Shared pattern")).toBeFocused();
    await expect(page.getByTestId("reference-project-shared-pattern")).toHaveAttribute("aria-current", "true");
  });
});

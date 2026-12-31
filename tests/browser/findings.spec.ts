/** Findings and acknowledgements in the browser (Wave 6, MOD-19): the page, acknowledge and clear, the unsaved reason, the overlay, drafts, read-only views, the static export, the home page, the bell and narrow windows. */

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Page } from "@playwright/test";
import { BANK_DIR, exportAssetsDir, initProject } from "../../src/core/project.js";
import { atomicWrite } from "../../src/core/util.js";
import { dumpWorkspace, readWorkspace } from "../../src/core/workspace.js";
import { exportHtml, writeExport } from "../../src/export/exportHtml.js";
import type { Finding, FindingsResponse } from "../../src/shared/types.js";
import { api, confirmDialog, expect, node, openDiagram, outsideWindow, plain, ROLE_USERS, type Server, signIn, sizeTo, test, waitUntil } from "./fixtures.js";
import { openSite, watch } from "./exportSite.js";

// The demo as it ships: without its checklist a decision cites an assumption that is gone, which would be a warning of its own.
test.use({ sampleRecords: true, sampleNotes: true });

const BOTTLENECK = "mainframe-banking-system";
const COMPONENT = "security-component";
const LINE = "security-component--database";
const MISSING = "sample_code/not-here";

const wsPath = (root: string) => path.join(root, "architecture", "workspace.json");
const stored = (root: string) => fs.readFileSync(wsPath(root), "utf-8");

/** Change the model as a person who edits the file does (the server reads it again; this also works on a read-only server). */
function edit(root: string, change: (el: (id: string) => any, ws: any) => void): void {
  const ws = readWorkspace(wsPath(root));
  const all = new Map<string, any>();
  const walk = (e: any) => {
    for (const k of ["people", "softwareSystems", "containers", "components"]) {
      for (const c of e[k] ?? []) {
        all.set(c.id, c);
        for (const r of c.relationships ?? []) all.set(r.id, r);
        walk(c);
      }
    }
  };
  walk(ws.model);
  change((id) => all.get(id), ws);
  atomicWrite(wsPath(root), dumpWorkspace(ws));
}

/** One open warning about a component: a code path that is not there. */
const addMissingPath = (root: string, id = COMPONENT): void =>
  edit(root, (el) => {
    const e = el(id);
    const had: string[] = JSON.parse(e.properties?.["dp.code.paths"] ?? "[]");
    e.properties = { ...e.properties, "dp.code.paths": JSON.stringify([...had, MISSING]) };
  });

const dropMissingPath = (root: string): void =>
  edit(root, (el) => {
    const e = el(COMPONENT);
    e.properties["dp.code.paths"] = JSON.stringify((JSON.parse(e.properties["dp.code.paths"]) as string[]).filter((p) => p !== MISSING));
  });

const findings = (server: Server): Promise<FindingsResponse> => api(server, "/findings");
const findingOf = async (server: Server, rule: string): Promise<Finding> => (await findings(server)).findings.find((f) => f.rule === rule)!;

async function post(server: Server, p: string, body: unknown): Promise<void> {
  const r = await fetch(server.url + "api" + p, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  expect(r.ok, await r.text()).toBe(true);
}

/** Open the findings page from the toolbar of a diagram. */
async function openFindings(page: Page, key = "landscape"): Promise<void> {
  await openDiagram(page, key);
  await page.getByTestId("findings-btn").click();
  await expect(page.getByTestId("findings")).toBeVisible();
}

const acks = (page: Page) => page.locator('[data-testid^="finding-ack-"]');
const clears = (page: Page) => page.locator('[data-testid^="finding-clear-"]');
const focusInPage = (page: Page) => page.evaluate(() => !!document.activeElement && document.activeElement !== document.body && !!document.activeElement.closest('[data-testid="findings-page"]'));

test.describe("the demo", () => {
  test("a target on the diagram under the page closes it, and Back returns to the page once", async ({ page }) => {
    await openFindings(page);
    await page.getByTestId("finding-target-mainframe-banking-system").first().click();
    await expect(page.getByTestId("findings-page")).toHaveCount(0);
    await expect(page.getByTestId("field-name")).toHaveValue("Mainframe Banking System");
    await expect(page).toHaveURL(/#\/d\/landscape$/);
    await page.goBack();
    await expect(page.getByTestId("findings")).toBeVisible();
    // Nothing is selected under the page: the diagram's keys would act on it unseen.
    await page.goBack();
    await expect(page.getByTestId("findings-page")).toHaveCount(0);
    await expect(page.locator(".react-flow__node.selected")).toHaveCount(0);
    await page.goForward();
    await expect(page.getByTestId("findings")).toBeVisible();
  });

  test("opens from the toolbar with its three suggestions, the two acknowledged findings, what was not checked, and no number; Clear asks, and Ctrl/Cmd+Z brings it back", async ({ page, server }) => {
    await openDiagram(page, "landscape");
    await expect(page.getByTestId("findings-btn")).toHaveAttribute("aria-label", "Findings");
    await expect(page.getByTestId("findings-btn").locator(".comments-count")).toHaveCount(0);
    await page.getByTestId("findings-btn").click();
    await expect(page).toHaveURL(/p=findings/);
    await expect(page.getByTestId("findings-btn")).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByTestId("findings-count")).toHaveText("3 suggestions, 2 acknowledged");
    const suggested = page.getByTestId("findings-group-info");
    await expect(suggested.locator("[data-row]")).toHaveCount(3);
    for (const name of ["Event Stream", "Mobile App", "Single-Page Application"]) await expect(suggested).toContainText(`No decision is about "${name}"`);
    await expect(page.getByTestId("findings-group-acknowledged").locator("[data-row]")).toHaveCount(2);
    const done = page.locator('[data-section="acknowledged"] [data-rule="structure/bottleneck"]');
    await expect(done).toContainText("Mainframe Banking System");
    await expect(done).toContainText("Acknowledged by Sam (architect) on 2026-11-12");
    await expect(done).toContainText("Known. Core banking stays on the mainframe for now");
    await expect(done).toContainText("What dP could not see");
    const loop = page.locator('[data-section="acknowledged"] [data-rule="structure/cycle"]');
    await expect(loop).toContainText("Internet Banking System");
    await expect(loop).toContainText("Meant to be so.");
    await expect(page.getByTestId("findings-group-not-checked")).toContainText(/scan/i);
    for (const g of ["error", "warning", "stale"]) await expect(page.getByTestId(`findings-group-${g}`)).toHaveCount(0);

    // Clear asks first; Cancel changes nothing.
    const before = stored(server.root);
    const clear = done.getByRole("button", { name: /^Clear/ });
    await clear.click();
    await expect(page.getByTestId("dialog")).toContainText("Clear this acknowledgement?");
    await page.getByTestId("dialog-cancel").click();
    expect(stored(server.root)).toBe(before);
    await clear.click();
    await confirmDialog(page);
    await expect(suggested).toContainText("Mainframe Banking System");
    await expect(done).toHaveCount(0);
    await expect(loop).toHaveCount(1);
    await expect.poll(() => stored(server.root).includes("Core banking stays on the mainframe")).toBe(false);
    await expect(page.getByTestId("findings-said")).toHaveText("Acknowledgement cleared. No finding is left to look at, 4 others are open.");
    expect(await focusInPage(page)).toBe(true);
    // A suggestion has no number on the button.
    await expect(page.getByTestId("findings-btn").locator(".comments-count")).toHaveCount(0);
    // A warning has one.
    await loop.getByRole("button", { name: /^Clear/ }).click();
    await confirmDialog(page);
    await expect(page.getByTestId("findings-said")).toHaveText("Acknowledgement cleared. 1 finding is left to look at, 4 others are open.");
    await expect(page.getByTestId("findings-btn").locator(".comments-count")).toHaveText("1");
    await expect(page.getByTestId("findings-group-acknowledged")).toHaveCount(0);
    await expect.poll(() => stored(server.root).includes("dp.acks")).toBe(false);

    await page.getByTestId("findings-close").click();
    await expect(page.getByTestId("findings-page")).toHaveCount(0);
    await page.keyboard.press("ControlOrMeta+z");
    await expect.poll(() => stored(server.root)).toContain("Meant to be so.");
    await page.keyboard.press("ControlOrMeta+z");
    await expect.poll(() => stored(server.root)).toBe(before);
    await page.getByTestId("findings-btn").click();
    await expect(done).toContainText("Sam (architect) on 2026-11-12");
    await expect(loop).toContainText("Sam (architect) on 2026-12-10");

    // Escape closes the page.
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("findings-page")).toHaveCount(0);
  });
});

test.describe("the focus", () => {
  test("goes to a page over the diagram when it opens, since the page covers the bar, and back to its button when it closes", async ({ page }) => {
    await openDiagram(page, "landscape");
    for (const [button, title] of [
      ["findings-btn", "Findings"],
      ["reference-btn", /^Reference notes/],
      ["metrics-btn", "Metrics"],
    ] as const) {
      await page.getByTestId(button).press("Enter");
      await expect(page.getByRole("heading", { level: 1, name: title })).toBeFocused();
      await page.keyboard.press("Escape");
      await expect(page.getByTestId(button)).toBeFocused();
    }
    // Rules has no button of its own: it is reached from Findings.
    await page.getByTestId("findings-btn").press("Enter");
    await page.getByTestId("findings-rules").press("Enter");
    await expect(page.getByRole("heading", { level: 1, name: "Rules" })).toBeFocused();
    await page.getByTestId("rules-close").press("Enter");
    await expect(page.getByTestId("rules-page")).toHaveCount(0);
    await expect(page.getByTestId("findings-btn")).toBeFocused();
  });
});

test.describe("acknowledging", () => {
  test("by keyboard only: the finding moves, the number and the bell line go, dp.acks holds the reason, the focus stays on the page, and undo brings the warning back", async ({ page, server }) => {
    addMissingPath(server.root);
    const f = await findingOf(server, "code/path-missing");
    await page.reload();
    await openDiagram(page, "landscape");
    await expect(page.getByTestId("findings-btn")).toHaveAttribute("aria-label", "Findings: 1 to look at");
    await expect(page.getByTestId("findings-btn").locator(".comments-count")).toHaveText("1");

    await page.getByTestId("findings-btn").focus();
    await page.keyboard.press("Enter");
    await expect(page.getByTestId(`finding-ack-${f.id}`)).toBeVisible();
    const button = page.getByTestId(`finding-ack-${f.id}`);
    for (let i = 0; i < 60 && !(await button.evaluate((e) => e === document.activeElement)); i++) await page.keyboard.press("Tab");
    await expect(button).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("finding-reason")).toBeFocused();
    await expect(page.getByTestId("finding-save")).toBeDisabled();
    await page.keyboard.type("Moving next week.");
    await page.keyboard.press("ControlOrMeta+Enter");

    await expect(page.getByTestId("findings-group-acknowledged").getByTestId(`finding-${f.id}`)).toContainText("Moving next week.");
    await expect(page.getByTestId("findings-group-warning")).toHaveCount(0);
    await expect(page.getByTestId("findings-said")).toHaveText("Acknowledged. No finding is left to look at, 3 others are open.");
    await expect.poll(() => focusInPage(page)).toBe(true);
    await expect(page.getByTestId("findings-btn").locator(".comments-count")).toHaveCount(0);
    expect(stored(server.root)).toContain("dp.acks");
    expect(stored(server.root)).toContain("Moving next week.");
    // The page lies over the top bar: the bell is looked at from the diagram.
    await page.getByTestId("findings-close").click();
    await page.getByTestId("notifications").click();
    await expect(page.getByTestId("notifications-panel")).toBeVisible();
    await expect(page.getByTestId("notifications-panel")).not.toContainText("to look at");
    await page.keyboard.press("Escape");
    await page.getByTestId("findings-btn").click();
    await expect(page.getByTestId("findings-group-acknowledged")).toBeVisible();

    await page.keyboard.press("ControlOrMeta+z");
    await expect(page.getByTestId("findings-group-warning").getByTestId(`finding-${f.id}`)).toBeVisible();
    await expect(page.getByTestId("findings-btn").locator(".comments-count")).toHaveText("1");
    expect(stored(server.root)).not.toContain("Moving next week.");
  });

  test("a finding that was mended has its acknowledgement listed with no finding, until Clear", async ({ page, server }) => {
    addMissingPath(server.root);
    const f = await findingOf(server, "code/path-missing");
    await post(server, "/findings/acknowledge", { finding: f.id, reason: "For a while." });
    await page.reload();
    await openFindings(page);
    await expect(page.getByTestId("findings-group-acknowledged").getByTestId(`finding-${f.id}`)).toBeVisible();

    dropMissingPath(server.root);
    const stale = page.getByTestId(`finding-stale-${f.id}`);
    await page.getByTestId("findings-reload").click();
    await expect(page.getByTestId("findings-group-stale")).toContainText("Acknowledgements with no finding");
    await expect(stale).toContainText("For a while.");
    await expect(stale).toContainText("Rule: Code paths that exist");
    expect(stored(server.root)).toContain("For a while.");
    await page.getByTestId(`finding-clear-${f.id}`).click();
    await confirmDialog(page);
    await expect(page.getByTestId("findings-group-stale")).toHaveCount(0);
    await expect.poll(() => stored(server.root).includes("For a while.")).toBe(false);
  });

  test("an unsaved reason: Escape asks and stays on the page, another page and Back ask, Cancel keeps the text", async ({ page, server }) => {
    addMissingPath(server.root);
    const f = await findingOf(server, "code/path-missing");
    await page.reload();
    await openFindings(page);
    const reason = page.getByTestId("finding-reason");
    const dialog = page.getByTestId("dialog");
    const keep = async () => {
      await expect(dialog).toContainText("The reason is not saved.");
      await page.getByTestId("dialog-cancel").click();
      await expect(dialog).toHaveCount(0);
      await expect(page.getByTestId("findings-page")).toBeVisible();
      await expect(reason).toHaveValue("Half a thought");
    };
    await page.getByTestId(`finding-ack-${f.id}`).click();
    await reason.fill("Half a thought");

    await reason.press("Escape");
    await keep();
    // Another page, by its address; and another diagram, from the list.
    await page.evaluate(() => (window.location.hash = window.location.hash.replace("p=findings", "p=notes")));
    await keep();
    await expect(page.getByTestId("notes-page")).toHaveCount(0);
    await expect(page).toHaveURL(/p=findings/);
    await page.locator('[data-testid^="diagram-containers-"]').first().click();
    await keep();
    await page.goBack();
    await keep();
    await expect(page).toHaveURL(/p=findings/);
    await page.getByTestId("findings-close").click();
    await keep();

    // Discard closes the form, not the page, and nothing was stored.
    await reason.press("Escape");
    await confirmDialog(page);
    await expect(reason).toHaveCount(0);
    await expect(page.getByTestId("findings-page")).toBeVisible();
    await expect(page.getByTestId(`finding-ack-${f.id}`)).toBeFocused();
    expect(stored(server.root)).not.toContain("Half a thought");
    // With nothing typed, Escape closes the form without a question, and then the page.
    await page.getByTestId(`finding-ack-${f.id}`).press("Enter");
    await reason.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(reason).toHaveCount(0);
    await page.getByTestId(`finding-ack-${f.id}`).press("Escape");
    await expect(page.getByTestId("findings-page")).toHaveCount(0);
  });

  test("what is pressed in a finding is at least 24 px high", async ({ page, server }) => {
    addMissingPath(server.root);
    await page.reload();
    await openFindings(page);
    const heights = await page
      .getByTestId("findings")
      .getByRole("button")
      .evaluateAll((buttons) => buttons.map((b) => b.getBoundingClientRect().height));
    expect(heights.length).toBeGreaterThan(5);
    expect(Math.min(...heights)).toBeGreaterThanOrEqual(24);
  });
});

test.describe("many findings of one rule", () => {
  /** Containers with a technology and no description. Each has a line to the one before it: a box with no line would be a finding of its own. */
  const addParts = (root: string, names: string[]): void =>
    edit(root, (_el, ws) => {
      const sys = ws.model.softwareSystems.find((s: any) => s.id === "internet-banking-system");
      const ids = names.map((name) => name.toLowerCase().replace(" ", "-"));
      names.forEach((name, i) => {
        const id = ids[i];
        const line = { id: `${id}-calls`, sourceId: id, destinationId: ids[i - 1], description: "Asks for the next page", technology: "HTTPS", tags: "Relationship", properties: {} };
        sys.containers.push({ id, name, technology: "Go", tags: "Element,Container", properties: {}, relationships: i ? [line] : [] });
      });
    });
  const part = (i: number) => `Part ${String(i).padStart(3, "0")}`;

  test("are one closed block that says how many are not listed, and a reason being written stays when new findings push its own out of the list", async ({ page, server }) => {
    addParts(
      server.root,
      Array.from({ length: 100 }, (_, i) => part(i + 1)),
    );
    await page.reload();
    await openFindings(page);
    const block = page.getByTestId("finding-block-descriptions");
    const fold = page.getByTestId("finding-fold-descriptions");
    await expect(fold).toHaveText(/Everything has a description \(100\)/);
    await expect(fold).toHaveAttribute("aria-expanded", "false");
    await expect(page.getByTestId("findings-btn")).toHaveAttribute("aria-label", "Findings");
    await fold.click();
    await expect(block.locator("[data-row]")).toHaveCount(100);
    await expect(page.getByTestId("finding-more-descriptions")).toHaveCount(0);
    const id = (await findings(server)).findings.find((f) => f.target.type === "element" && f.target.id === "part-100")!.id;
    const last = page.getByTestId(`finding-${id}`);
    await last.getByRole("button", { name: /^Acknowledge/ }).click();
    await page.getByTestId("finding-reason").fill("It is going away.");

    // Three more that come before it.
    addParts(server.root, ["Part 000", "Early one", "Early two"]);
    await page.getByTestId("findings-reload").click();
    await expect(fold).toHaveText(/\(103\)/);
    await expect(page.getByTestId("finding-more-descriptions")).toHaveText("and 2 more: dp check --json lists them all.");
    await expect(last.getByTestId("finding-reason")).toHaveValue("It is going away.");
    await page.getByTestId("finding-save").click();
    await expect(page.getByTestId("findings-group-acknowledged").getByTestId(`finding-${id}`)).toContainText("It is going away.");
    await expect(fold).toHaveText(/\(102\)/);
    expect(await focusInPage(page)).toBe(true);
  });
});

test.describe("the overlay", () => {
  test("marks the box and each box it is inside, in words, follows an acknowledgement without a reload, and Focus and Hide work", async ({ page, server }) => {
    addMissingPath(server.root);
    edit(server.root, (el) => (el(LINE).properties["dp.code.paths"] = JSON.stringify([MISSING])));
    await page.reload();
    await openDiagram(page, "landscape");
    await page.getByTestId("dock-findings").click();
    await page.getByTestId("overlay-@findings").click();
    await expect(page.getByTestId("badge-internet-banking-system")).toHaveText(/Warning inside/);
    // An acknowledged finding marks nothing.
    await expect(page.getByTestId(`badge-${BOTTLENECK}`)).toContainText("No finding");
    await expect(page.getByTestId("dock-findings-elsewhere")).toContainText("1 finding is about lines, diagrams or the project.");

    await openDiagram(page, "containers-internet-banking-system");
    await expect(page.getByTestId("badge-api-application")).toContainText("Warning inside");
    await openDiagram(page, "components-api-application");
    await expect(page.getByTestId(`badge-${COMPONENT}`)).toContainText("Warning");
    await expect(page.getByTestId(`badge-${COMPONENT}`)).not.toContainText("inside");

    await page.getByTestId("chip-warning").click();
    await page.getByTestId("filter-focus").click();
    await expect(node(page, COMPONENT)).not.toHaveClass(/dimmed/);
    await expect(node(page, "sign-in-controller")).toHaveClass(/dimmed/);
    await page.getByTestId("chip-warning").click();
    await page.getByTestId("filter-hide").click();
    await expect(node(page, COMPONENT)).toHaveCount(0);
    await page.getByTestId("clear-filters").click();
    await expect(node(page, COMPONENT)).toHaveCount(1);

    await page.evaluate(() => ((window as any).__notReloaded = true));
    await page.getByTestId("findings-btn").click();
    const id = (await findings(server)).findings.find((x) => x.target.type === "element" && x.target.id === COMPONENT)!.id;
    await page.getByTestId(`finding-ack-${id}`).click();
    await page.getByTestId("finding-reason").fill("Known.");
    await page.getByTestId("finding-save").click();
    await expect(page.getByTestId("findings-group-acknowledged").getByTestId(`finding-${id}`)).toBeVisible();
    await page.getByTestId("findings-close").click();
    await expect(page.getByTestId(`badge-${COMPONENT}`)).toContainText("No finding");
    expect(await page.evaluate(() => (window as any).__notReloaded)).toBe(true);
  });
});

test.describe("Look again and the targets", () => {
  test("Look again looks at the disk: the warning about a missing folder goes when the folder is made", async ({ page, server }) => {
    addMissingPath(server.root);
    const f = await findingOf(server, "code/path-missing");
    await page.reload();
    await openFindings(page);
    await expect(page.getByTestId(`finding-${f.id}`)).toContainText(MISSING);
    fs.mkdirSync(path.join(server.root, MISSING));
    await expect(page.getByTestId("findings-reloaded")).toHaveText("");
    await page.getByTestId("findings-reload").click();
    await expect(page.getByTestId("findings-reloaded")).toHaveText("Checked again: 3 suggestions, 2 acknowledged.");
    await expect(page.getByTestId(`finding-${f.id}`)).toHaveCount(0);
    await expect(page.getByTestId("findings-group-warning")).toHaveCount(0);
  });

  test("a problem is listed as one that has to be fixed, with no Acknowledge", async ({ page, server }) => {
    addMissingPath(server.root);
    await page.reload();
    await openFindings(page);
    // Broken only now, with the diagram under the page already drawn: the save of its automatic layout drops a broken step.
    edit(server.root, (_el, ws) => (ws.views.dynamicViews.find((v: any) => v.key === "flow-sign-in").relationships[0].id = "gone--gone"));
    await page.getByTestId("findings-reload").click();
    const problem = page.getByTestId("findings-group-error");
    await expect(problem).toContainText("Has to be fixed.");
    await expect(problem).toContainText("gone--gone");
    await expect(problem.locator('[data-testid^="finding-ack-"]')).toHaveCount(0);
    await expect(page.getByTestId("findings-group-warning").locator('[data-testid^="finding-ack-"]')).toHaveCount(1);
  });

  test("a chip selects the element or the line on its diagram, and a file in the evidence opens", async ({ page, server }) => {
    edit(server.root, (el) => {
      el(COMPONENT).properties["dp.code.key"] = JSON.stringify([{ path: "sample_code/api/security.py", name: "no_such_name" }]);
      el(LINE).properties["dp.code.paths"] = JSON.stringify([MISSING]);
    });
    const all = (await findings(server)).findings;
    const named = all.find((f) => f.rule === "key-code/name-missing")!;
    const onLine = all.find((f) => f.target.type === "relationship" && f.rule === "code/path-missing")!;
    await page.reload();

    await openFindings(page);
    await page.getByTestId(`finding-${named.id}`).getByTestId(`finding-target-${COMPONENT}`).click();
    await expect(page.getByTestId("findings-page")).toHaveCount(0);
    await expect(page).toHaveURL(/#\/d\/components-api-application/);
    await expect(page.getByTestId("object-panel").locator("input[value='Security Component']")).toHaveCount(1);

    await page.getByTestId("findings-btn").click();
    await page.getByTestId(`finding-${onLine.id}`).getByTestId(`finding-target-${LINE}`).click();
    await expect(page.getByTestId("findings-page")).toHaveCount(0);
    await expect(page.getByTestId("edge-panel")).toContainText("Security Component → Database");

    await page.getByTestId("findings-btn").click();
    await page
      .getByTestId(`finding-${named.id}`)
      .getByRole("button", { name: /sample_code\/api\/security\.py/ })
      .click();
    await expect(page.getByTestId("code-version-label")).toBeVisible();
    await expect(page.getByTestId("code-version-label").locator("xpath=..")).toContainText("sample_code/api/security.py");
  });

  test("a finding about a flow names the flow and opens it", async ({ page, server }) => {
    const { key, title } = (await api(server, "/state")).flows[0];
    // A sample over the limit, as a file written by hand can hold.
    edit(server.root, (_el, ws) => {
      const view = ws.views.dynamicViews.find((v: any) => v.key === key);
      view.properties = { ...view.properties, "dp.stepData": JSON.stringify({ [view.relationships[0].order]: { example: "x".repeat(1200) } }) };
    });
    const f = await findingOf(server, "sample/too-long");
    expect(f.target).toEqual({ type: "diagram", id: key });
    await page.reload();
    await openFindings(page);
    const target = page.getByTestId(`finding-${f.id}`).getByTestId(`finding-target-${key}`);
    await expect(target).toHaveText(title);
    await target.click();
    await expect(page.getByTestId("findings-page")).toHaveCount(0);
    await expect(page).toHaveURL(new RegExp(`#/d/${key}`));
  });
});

test.describe("a draft", () => {
  test("keeps the acknowledgement to itself, lists it under Acknowledgements with the reason, and applying brings it to main", async ({ page, server }) => {
    addMissingPath(server.root);
    const f = await findingOf(server, "code/path-missing");
    await page.reload();
    await openDiagram(page, "landscape");
    await page.getByTestId("new-draft").click();
    await page.getByTestId("draft-title").fill("Look at the findings");
    await page.getByTestId("draft-create").click();
    await expect(page.getByTestId("draft-banner")).toContainText("Look at the findings");

    await page.getByTestId("findings-btn").click();
    await page.getByTestId(`finding-ack-${f.id}`).click();
    await page.getByTestId("finding-reason").fill("The folder comes with this draft.");
    await page.getByTestId("finding-save").click();
    await expect(page.getByTestId("findings-group-acknowledged").getByTestId(`finding-${f.id}`)).toBeVisible();
    expect(stored(server.root)).not.toContain("The folder comes with this draft.");
    await page.getByTestId("findings-close").click();

    await page.getByTestId("draft-apply").click();
    const list = page.getByRole("dialog").getByTestId("change-list");
    await expect(list).toContainText("Acknowledgements");
    await expect(list).toContainText("The folder comes with this draft.");
    await page.getByTestId("apply-confirm").click();
    await expect.poll(() => stored(server.root)).toContain("The folder comes with this draft.");
    await expect(page.getByTestId("draft-banner")).toHaveCount(0);
    await page.getByTestId("findings-btn").click();
    await expect(page.getByTestId("findings-group-acknowledged").getByTestId(`finding-${f.id}`)).toBeVisible();
  });
});

/** What a page that cannot change the model shows: the findings and their reasons, no Acknowledge and no Clear. */
async function expectReadOnly(page: Page): Promise<void> {
  await expect(page.getByTestId("findings-group-warning")).toContainText(MISSING);
  await expect(page.getByTestId("findings-group-acknowledged")).toContainText("Core banking stays on the mainframe");
  await expect(acks(page)).toHaveCount(0);
  await expect(clears(page)).toHaveCount(0);
}

test.describe("an older version", () => {
  test("from git is read-only: findings listed, no Acknowledge and no Clear", async ({ page, server }) => {
    addMissingPath(server.root);
    const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...args], { cwd: server.root, stdio: "ignore" });
    git("init", "-q", "-b", "main");
    git("add", "architecture", "sample_code");
    git("commit", "-q", "-m", "first");
    await page.reload();
    await openDiagram(page, "landscape");
    await page.getByTestId("git-ref").selectOption("main");
    await page.getByTestId("git-open").click();
    await expect(page.getByTestId("version-strip")).toContainText("read-only");
    await page.getByTestId("findings-btn").click();
    await expectReadOnly(page);
  });
});

test.describe("a read-only server", () => {
  test.use({ readOnly: true });
  test("lists the findings with no Acknowledge and no Clear", async ({ page, server }) => {
    addMissingPath(server.root);
    await page.reload();
    await openFindings(page);
    await expectReadOnly(page);
  });
});

test.describe("a viewer", () => {
  test.use({ users: { list: ROLE_USERS } });
  test("lists the findings with no Acknowledge and no Clear", async ({ page, server }) => {
    addMissingPath(server.root);
    await signIn(page, "viewer");
    await openFindings(page);
    await expectReadOnly(page);
  });
});

test.describe("the home page and the bell", () => {
  test("both say one finding and open the page; suggestions and acknowledged warnings are not counted", async ({ page, server }) => {
    await page.goto(`${server.url}#/home`);
    await expect(page.getByTestId("home-attention")).toBeVisible();
    await expect(page.getByTestId("home-attention").locator('li[data-kind="finding"]')).toHaveCount(0);

    addMissingPath(server.root);
    await page.reload();
    const item = page.getByTestId("home-attention").locator('li[data-kind="finding"]');
    await expect(item).toContainText("1 finding to look at:");
    await item.getByRole("link").click();
    await expect(page.getByTestId("findings-page")).toBeVisible();

    await page.getByTestId("findings-close").click();
    await page.getByTestId("notifications").click();
    await page.getByTestId("notifications-panel").getByText("1 finding to look at.").click();
    await expect(page.getByTestId("findings-page")).toBeVisible();
  });
});

test.describe("a narrow window", () => {
  test("at 900 px and 700 px the page fits, the button is visible and the toolbar's buttons do not lie over each other", async ({ page, server }) => {
    addMissingPath(server.root);
    await page.reload();
    await openDiagram(page, "landscape");
    await page.getByTestId("dock-findings").click();
    for (const width of [900, 700]) {
      await sizeTo(page, width, 800);
      // The page lies over the top bar, so the button and its neighbours are looked at with the page closed.
      const button = page.getByTestId("findings-btn");
      await expect(button, `${width}`).toBeInViewport({ ratio: 1 });
      const over = await button.evaluate((btn) => {
        const boxes = [...btn.parentElement!.children].map((c) => ({ name: c.getAttribute("data-testid") ?? c.className, r: c.getBoundingClientRect() })).filter((x) => x.r.width > 0);
        return boxes.flatMap((x, i) =>
          boxes
            .slice(i + 1)
            .filter((y) => Math.min(x.r.right, y.r.right) - Math.max(x.r.left, y.r.left) > 1 && Math.min(x.r.bottom, y.r.bottom) - Math.max(x.r.top, y.r.top) > 1)
            .map((y) => `${x.name} over ${y.name}`),
        );
      });
      expect(over, `toolbar at ${width}`).toEqual([]);
      await button.click();
      await expect(page.getByTestId("findings-group-warning")).toBeVisible();
      await expect(page.getByTestId("findings-reload"), `${width}`).toBeInViewport({ ratio: 1 });
      expect((await outsideWindow(page)).x, `page at ${width}`).toBeLessThanOrEqual(0);
      expect(await page.getByTestId("findings-page").evaluate((e) => e.scrollWidth - e.clientWidth), `findings at ${width}`).toBeLessThanOrEqual(1);
      // The page scrolls to its last section.
      const last = page.getByTestId("findings-group-not-checked");
      await last.scrollIntoViewIfNeeded();
      await expect(last.getByRole("heading"), `${width}`).toBeInViewport();
      await page.getByTestId("findings-close").click();
    }
  });
});

// ------------------------------------------------------------------ the static export

interface Sites {
  full: string;
  without: string;
  /** The export without the reference notes. */
  noNotes: string;
  /** Every file of the export without findings, as text. */
  withoutText: string;
}

const exported = plain.extend<object, { sites: Sites | null }>({
  sites: [
    // eslint-disable-next-line no-empty-pattern
    async ({}, use) => {
      if (!exportAssetsDir()) return use(null);
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dp-e2e-findings-"));
      const root = path.join(dir, "project");
      initProject(root, { demo: true, from: BANK_DIR });
      fs.rmSync(path.join(root, "architecture", "drafts"), { recursive: true, force: true });
      // One open warning about an element, beside the demo's acknowledged suggestion: data that is read and never created.
      edit(root, (el) => {
        const data = JSON.parse(el("database").properties["dp.data"]);
        el("database").properties["dp.data"] = JSON.stringify([...data, { name: "vouchers", kind: "table" }]);
        const access = JSON.parse(el(LINE).properties["dp.data.access"]);
        el(LINE).properties["dp.data.access"] = JSON.stringify([...access, { asset: "vouchers", mode: "read", ops: "R" }]);
      });
      const make = async (name: string, without: string[]) => {
        const result = await exportHtml({ root, out: path.join(dir, name), date: "2026-12-01", without });
        writeExport(result.outDir, result.files);
        return { url: `file://${path.join(dir, name)}/index.html`, text: [...result.files.values()].map((v) => v.toString()).join("\n") };
      };
      const full = await make("full", []);
      const without = await make("without", ["findings"]);
      const noNotes = await make("no-notes", ["library"]);
      await use({ full: full.url, without: without.url, noNotes: noNotes.url, withoutText: without.text });
      fs.rmSync(dir, { recursive: true, force: true });
    },
    { scope: "worker" },
  ],
});

exported.describe("the static export", () => {
  exported("has the page and the overlay, with no Acknowledge and no Clear, and sends nothing", async ({ page, sites }) => {
    exported.skip(!sites, "The export UI is not built (static-export/)");
    const w = watch(page);
    await openSite(page, { url: sites!.full, project: "", out: "" }, "#/d/containers-internet-banking-system");
    await page.getByTestId("dock-findings").click();
    await page.getByTestId("overlay-@findings").click();
    await expect(page.getByTestId("badge-database")).toContainText("Warning");
    await page.getByTestId("findings-btn").click();
    await expect(page.getByTestId("findings-group-warning")).toContainText("vouchers");
    await expect(page.getByTestId("findings-group-acknowledged")).toContainText("Core banking stays on the mainframe");
    await expect(acks(page)).toHaveCount(0);
    await expect(clears(page)).toHaveCount(0);
    expect(await page.evaluate(() => (window as any).__DP_EXPORT_MISSES__ ?? [])).toEqual([]);
    expect(w.bad).toEqual([]);
    expect(w.errors).toEqual([]);
  });

  exported("a finding links to the note about its rule only when the notes are in it, and never to the Rules page", async ({ page, sites }) => {
    exported.skip(!sites, "The export UI is not built (static-export/)");
    const w = watch(page);
    const rule = page.getByTestId("finding-rule-structure/cycle");
    await openSite(page, { url: sites!.noNotes, project: "", out: "" }, "#/d/landscape?p=findings");
    await expect(rule).toHaveText("Rule: No loops of dependencies");
    await expect(page.getByTestId("findings").locator(".finding-rule button")).toHaveCount(0);

    await openSite(page, { url: sites!.full, project: "", out: "" }, "#/d/landscape?p=findings");
    await expect(rule.getByRole("button", { name: /^(Rule|Show rule)/ })).toHaveCount(0);
    await rule.getByRole("button", { name: "Big Ball of Mud" }).click();
    await expect(page.getByTestId("reference-entry").getByRole("heading", { level: 2, name: "Big Ball of Mud" })).toBeVisible();
    // The note names its rules, and there is no page to open for one.
    await expect(page.locator('button[data-testid^="reference-rule-"]')).toHaveCount(0);
    expect(w.bad).toEqual([]);
    expect(w.errors).toEqual([]);
  });

  exported("with --without findings has no button, no dock tab, no page and no reason in any file", async ({ page, sites }) => {
    exported.skip(!sites, "The export UI is not built (static-export/)");
    const w = watch(page);
    await openSite(page, { url: sites!.without, project: "", out: "" }, "#/d/containers-internet-banking-system?p=findings");
    await expect(page.getByTestId("dock-tags")).toBeVisible();
    await expect(node(page, "database")).toBeVisible();
    await expect(page.getByTestId("findings-btn")).toHaveCount(0);
    await expect(page.getByTestId("dock-findings")).toHaveCount(0);
    await expect(page.getByTestId("findings-page")).toHaveCount(0);
    await waitUntil(async () => (await page.evaluate(() => (window as any).__DP_EXPORT_MISSES__ ?? [])).length === 0);
    expect(w.bad).toEqual([]);
    expect(w.errors).toEqual([]);
    expect(sites!.withoutText).not.toContain("Core banking stays on the mainframe for now");
    expect(sites!.withoutText).not.toContain("7a57c5bacf");
  });
});

test.describe("evidence and arriving", () => {
  test("every evidence row that is about an element names it, also the one the finding is about", async ({ page, server }) => {
    const all = await findings(server);
    const state = await api(server, "/state");
    const names = new Map<string, string>(state.elements.map((e: { id: string; name: string }) => [e.id, e.name]));
    const loop = all.findings.find((f) => f.rule === "structure/cycle")!;
    await openFindings(page);
    const rows = page.getByTestId(`finding-${loop.id}`).getByRole("list", { name: "Evidence" }).getByRole("listitem");
    const about = loop.evidence.filter((e) => e.element !== undefined);
    expect(about.length).toBeGreaterThan(1);
    for (const e of about) await expect(rows.filter({ hasText: names.get(e.element!)! }).first()).toBeVisible();
    await expect(rows.first()).toContainText(names.get(about[0]!.element!)!);
  });

  test("a page that is open when the screen opens has the focus on its heading", async ({ page, server }) => {
    await page.goto(`${server.url}#/d/landscape?p=findings`);
    await page.reload();
    await expect(page.getByTestId("findings-page").getByRole("heading", { level: 1 })).toBeFocused();
  });
});

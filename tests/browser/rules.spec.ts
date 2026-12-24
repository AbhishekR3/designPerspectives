/** The Rules page in the browser (Wave 8a, MOD-20): switches, how serious a rule is, limits, acknowledging in place, what cannot be changed, addresses and focus, the unsaved limit, the search and the static export. */

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import type { Page } from "@playwright/test";
import { atomicWrite } from "../../src/core/util.js";
import { dumpWorkspace, readWorkspace } from "../../src/core/workspace.js";
import { api, callAs, confirmDialog, expect, openDiagram, ROLE_USERS, signIn, sizeTo, test, type Server } from "./fixtures.js";
import { openSite, test as exported, watch } from "./exportSite.js";

// The demo as it ships: without its checklist a decision cites an assumption that is gone, which would be a finding of its own.
test.use({ sampleRecords: true, sampleNotes: true });

const BOTTLENECK = "structure/bottleneck";
const LIMIT = `rule-limit-${BOTTLENECK}-dependents`;

const wsPath = (root: string) => path.join(root, "architecture", "workspace.json");
const sidecarPath = (folder: string) => path.join(folder, "designperspectives.json");
const architecture = (server: Server) => path.join(server.root, "architecture");
/** The rules as they are stored: undefined until something was changed. */
const stored = (server: Server, folder = architecture(server)) => JSON.parse(fs.readFileSync(sidecarPath(folder), "utf-8")).rules;

/** Empty the description of a component, as a person who edits the file does: one open finding of "C4 basics". */
function dropDescription(root: string): void {
  const ws = readWorkspace(wsPath(root));
  const components = ws.model.softwareSystems!.flatMap((s) => s.containers ?? []).flatMap((c) => c.components ?? []);
  delete components.find((c) => c.id === "security-component")!.description;
  atomicWrite(wsPath(root), dumpWorkspace(ws));
}

/** Write the rules block by hand. */
function writeRules(server: Server, rules: unknown): void {
  const file = sidecarPath(architecture(server));
  atomicWrite(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, "utf-8")), rules }, null, 2));
}

/** Open the page by an address of it. */
async function openRules(page: Page, rule?: string): Promise<void> {
  await openDiagram(page, "landscape");
  await page.evaluate((p) => (window.location.hash = `#/d/landscape?p=${p}`), rule ? `rules/${rule}` : "rules");
  await expect(page.getByTestId("rules-page")).toBeVisible();
}

const said = (page: Page) => page.getByTestId("rules-said");
/** What a rule or a preset found, said once it is known. */
const counted = (page: Page) => page.getByTestId("rules-counted");
const headingOf = (page: Page, rule: string) => page.locator(`[data-rule-heading="${rule}"]`);

test.describe("switches", () => {
  test("a preset and one rule go off and on by keyboard; it is said, stored and undone, and the findings follow", async ({ page, server }) => {
    dropDescription(server.root);
    await page.reload();
    await openDiagram(page, "landscape");
    // An empty field is a warning, and is not in the number.
    await expect(page.getByTestId("findings-btn")).toHaveAttribute("aria-label", "Findings");
    await page.getByTestId("findings-btn").click();
    await expect(page.getByTestId("findings-group-warning")).toContainText("Security Component");
    await expect(page.getByTestId("findings-empty-fields")).toHaveText("1 warning is an empty field. The number on the Findings button leaves it out.");
    await page.getByTestId("findings-rules").click();
    await expect(page).toHaveURL(/p=rules$/);
    await expect(page.getByRole("heading", { level: 1, name: "Rules" })).toBeFocused();

    const preset = page.getByRole("checkbox", { name: "C4 basics" });
    const rule = page.getByRole("checkbox", { name: "Everything has a description" });
    await expect(preset).toBeChecked();
    await expect(rule).toBeChecked();
    await expect(page.getByTestId("preset-count-c4-basics")).toHaveText("1 open finding");
    await expect(page.getByTestId("rule-count-descriptions")).toHaveText("1 open");
    expect(stored(server)).toBeUndefined();

    // The preset off: its rules go with it.
    await preset.press("Space");
    await expect(said(page)).toHaveText("C4 basics is off.");
    await expect(preset).not.toBeChecked();
    await expect(rule).not.toBeChecked();
    await expect(page.getByTestId("rule-count-descriptions")).toHaveCount(0);
    expect(stored(server)).toEqual({ presets: [] });
    expect((await api(server, "/findings")).findings.filter((f: { rule: string }) => f.rule === "descriptions")).toEqual([]);

    // One rule of it on by itself.
    await rule.press("Space");
    await expect(said(page)).toHaveText("Everything has a description: on.");
    await expect(rule).toBeChecked();
    await expect(preset).not.toBeChecked();
    await expect(page.getByTestId("rule-count-descriptions")).toHaveText("1 open");
    expect(stored(server)).toEqual({ presets: [], overrides: { descriptions: { off: false } } });
    await page.getByTestId("rule-fold-descriptions").click();
    await expect(page.getByTestId("rule-why-descriptions")).toHaveText("This rule alone is switched on: “C4 basics” is off.");

    // The preset on again leaves what was changed of the rule, and says so.
    await expect(page.getByTestId("preset-kept-c4-basics")).toContainText("1 of its rules has a change of its own.");
    await preset.press("Space");
    await expect(said(page)).toHaveText("C4 basics is on. 1 of its rules has a change of its own. Switching the preset keeps it.");
    // Undo with the focus still on the check box.
    await expect(preset).toBeFocused();
    await page.keyboard.press("ControlOrMeta+z");
    await expect(preset).not.toBeChecked();
    expect(stored(server)).toEqual({ presets: [], overrides: { descriptions: { off: false } } });
  });

  test("a check of the checklist is off until it is switched on, and one that is always on has no check box", async ({ page, server }) => {
    await openRules(page);
    await expect(page.getByTestId("rule-on-connection/missing-end")).toHaveText("On");
    await expect(page.getByTestId("rule-connection/missing-end").getByRole("checkbox")).toHaveCount(0);
    const rule = page.getByRole("checkbox", { name: "The code was scanned" });
    await expect(rule).not.toBeChecked();
    await expect(page.getByTestId("rule-count-scan")).toHaveCount(0);
    await rule.click();
    await expect(page.getByTestId("rule-count-scan")).toHaveText("1 open");
    expect(stored(server).overrides).toEqual({ scan: { off: false } });
    // It is no empty field, so it is in the number.
    await page.getByTestId("rules-close").click();
    await expect(page.getByTestId("findings-btn")).toHaveAttribute("aria-label", "Findings: 1 to look at");
  });
});

test.describe("what is read out", () => {
  test("what a rule or a preset found once it is on, what a new limit finds, and what undo and redo changed", async ({ page, server }) => {
    dropDescription(server.root);
    await page.reload();
    await openRules(page, BOTTLENECK);
    const rule = page.getByRole("checkbox", { name: "Everything has a description" });
    await rule.press("Space");
    await expect(said(page)).toHaveText("Everything has a description: off.");
    await rule.press("Space");
    await expect(counted(page)).toHaveText("Everything has a description: 1 open.");
    await page.keyboard.press("ControlOrMeta+z");
    await expect(said(page)).toHaveText("Everything has a description: off.");
    // The number of a rule that is off again is not left standing.
    await expect(counted(page)).toHaveText("");
    await page.keyboard.press("ControlOrMeta+Shift+z");
    await expect(said(page)).toHaveText("Everything has a description: on.");

    const preset = page.getByRole("checkbox", { name: "C4 basics" });
    await preset.press("Space");
    await expect(said(page)).toHaveText("C4 basics is off.");
    await preset.press("Space");
    await expect(counted(page)).toHaveText("C4 basics: 1 open finding.");
    // Far from the check box that has the focus.
    const limit = page.getByTestId(LIMIT);
    await limit.fill("1000");
    await limit.press("Enter");
    await expect(said(page)).toHaveText("Saved: Lines from 1000.");
    await expect(counted(page)).toHaveText("Bottleneck candidates: Nothing found.");
    await preset.focus();
    await page.keyboard.press("ControlOrMeta+z");
    await expect(said(page)).toHaveText("Bottleneck candidates: Lines from 4.");
  });

  test("a button that goes leaves the focus on the page: Back to the default after an undo, and Retry once it worked", async ({ page }) => {
    await openRules(page, BOTTLENECK);
    // Scrolled to by its address, with room for its focus ring under the page's bar.
    const top = await page.getByTestId(`rule-fold-${BOTTLENECK}`).evaluate((e) => e.getBoundingClientRect().top - document.querySelector(".page-head")!.getBoundingClientRect().bottom);
    expect(top).toBeGreaterThanOrEqual(3);
    const limit = page.getByTestId(LIMIT);
    await limit.fill("5");
    await limit.press("Enter");
    const back = page.getByTestId(`rule-default-${BOTTLENECK}`);
    await back.focus();
    await page.keyboard.press("ControlOrMeta+z");
    await expect(back).toHaveCount(0);
    await expect(page.getByTestId(`rule-fold-${BOTTLENECK}`)).toBeFocused();

    await page.route("**/api/findings", (r) => r.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ detail: "It broke." }) }));
    await page.reload();
    const retry = page.getByTestId("rules-page").getByRole("button", { name: "Retry" });
    await retry.press("Enter");
    await expect(said(page)).toHaveText("Could not load the findings: It broke.");
    await expect(retry).toBeFocused();
    await page.unroute("**/api/findings");
    await retry.press("Enter");
    await expect(said(page)).toHaveText("The findings are loaded.");
    await expect(page.getByRole("heading", { level: 1, name: "Rules" })).toBeFocused();
  });
});

test.describe("while the findings are on their way", () => {
  /** Hold every answer to `GET /api/findings` back until `release` is called, once for each. */
  async function holdFindings(page: Page): Promise<{ waiting(): number; release(): Promise<void> }> {
    const held: (() => Promise<void>)[] = [];
    await page.route("**/api/findings", async (r) => {
      // Answered now, handed over later: what the server knew when it was asked.
      const answer = await r.fetch();
      held.push(() => r.fulfill({ response: answer }));
    });
    return { waiting: () => held.length, release: async () => held.shift()!() };
  }

  test("a rule switched on after they were asked for reads as being checked, never as clean", async ({ page, server }) => {
    dropDescription(server.root);
    writeRules(server, { presets: [] });
    await page.reload();
    await openRules(page);
    await expect(page.getByTestId("rule-count-structure/bottleneck")).toHaveText("1 acknowledged");
    const findings = await holdFindings(page);
    const first = page.getByTestId("rule-count-scan");
    const second = page.getByTestId("rule-count-descriptions");
    await page.getByRole("checkbox", { name: "The code was scanned" }).click();
    await expect(first).toHaveText("Checking…");
    await expect.poll(findings.waiting).toBe(1);
    await page.getByRole("checkbox", { name: "Everything has a description" }).click();
    await expect(second).toHaveText("Checking…");
    await expect(said(page)).toHaveText("Everything has a description: on.");
    await findings.release();
    await expect(first).toHaveText("1 open");
    await expect(second).toHaveText("Checking…");
    await expect.poll(findings.waiting).toBe(1);
    await findings.release();
    await expect(second).toHaveText("1 open");
    await expect(first).toHaveText("1 open");
  });

  test("when they cannot be loaded that is said, and nothing reads as being checked; Retry asks again", async ({ page }) => {
    await page.route("**/api/findings", (r) => r.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ detail: "It broke." }) }));
    await page.reload();
    await openRules(page);
    const alert = page.getByTestId("rules-page").getByRole("alert");
    await expect(alert).toContainText("Could not load the findings: It broke.");
    await expect(page.getByTestId("rules-page")).not.toContainText("Checking…");
    await expect(page.getByTestId("preset-count-c4-basics")).toHaveText("");
    await page.unroute("**/api/findings");
    await alert.getByRole("button", { name: "Retry" }).click();
    await expect(alert).toHaveCount(0);
    await expect(page.getByTestId("preset-count-c4-basics")).toHaveText("0 open findings");
  });
});

test.describe("how serious, and the limits", () => {
  test("a rule made a problem has to be fixed and is in the number; Back to the default takes it back and keeps the focus", async ({ page, server }) => {
    dropDescription(server.root);
    await page.reload();
    await openRules(page, "descriptions");
    const severity = page.getByTestId("rule-severity-descriptions");
    await expect(severity).toHaveValue("warning");
    await expect(page.getByTestId("rule-default-descriptions")).toHaveCount(0);
    await severity.selectOption("error");
    await expect(said(page)).toHaveText(/^Everything has a description: Problem\. A problem fails dp check and cannot be acknowledged/);
    expect(stored(server).overrides).toEqual({ descriptions: { severity: "error" } });

    await page.getByTestId("rule-list-descriptions").click();
    const list = page.getByTestId("rule-descriptions").getByTestId("findings-group-error");
    await expect(list).toContainText("Has to be fixed.");
    await expect(list.locator('[data-testid^="finding-ack-"]')).toHaveCount(0);

    await page.getByTestId("rule-default-descriptions").click();
    await expect(said(page)).toHaveText("Everything has a description is back to dp's own settings.");
    await expect(severity).toHaveValue("warning");
    await expect(page.getByTestId("rule-default-descriptions")).toHaveCount(0);
    await expect(page.getByTestId("rule-fold-descriptions")).toBeFocused();
    await expect(list).toHaveCount(0);
    expect(stored(server)?.overrides ?? {}).toEqual({});

    // Its number is on the button while it is a problem.
    await severity.selectOption("error");
    await expect(said(page)).toHaveText(/Problem/);
    await page.getByTestId("rules-close").click();
    await expect(page.getByTestId("findings-btn")).toHaveAttribute("aria-label", "Findings: 1 to look at");
  });

  test("a limit is refused at its field and stays there; one that fits is saved on Enter or on leaving it, and the findings follow", async ({ page, server }) => {
    await openRules(page, BOTTLENECK);
    const limit = page.getByLabel("Others with a line to it, from");
    const problem = page.getByTestId(`${LIMIT}-problem`);
    await expect(limit).toHaveValue("4");
    await expect(page.getByTestId(`rule-count-${BOTTLENECK}`)).toHaveText("1 acknowledged");
    // A guess stays a suggestion: there is nothing to choose.
    await expect(page.getByTestId(`rule-severity-${BOTTLENECK}`)).toHaveText("Suggestion. A guess stays a suggestion.");

    await limit.fill("1");
    await limit.press("Enter");
    await expect(problem).toHaveText("A whole number from 2 to 1000.");
    await expect(problem).toHaveCSS("color", "rgb(248, 113, 113)");
    await expect(limit).toHaveAttribute("aria-invalid", "true");
    await expect(limit).toHaveValue("1");
    await expect(limit).toBeFocused();
    expect(stored(server)).toBeUndefined();

    await limit.fill("2");
    await limit.press("Enter");
    await expect(said(page)).toHaveText("Saved: Others with a line to it, from 2.");
    await expect(problem).toHaveCount(0);
    await expect(page.getByTestId(`rule-count-${BOTTLENECK}`)).toHaveText(/^\d+ open, 1 acknowledged$/);
    expect(stored(server).overrides).toEqual({ [BOTTLENECK]: { params: { dependents: 2 } } });

    // Leaving the field saves too; dp's own value leaves nothing stored.
    await limit.fill("4");
    await page.getByTestId(`rule-fold-${BOTTLENECK}`).focus();
    await expect(said(page)).toHaveText("Saved: Others with a line to it, from 4.");
    await expect(page.getByTestId(`rule-count-${BOTTLENECK}`)).toHaveText("1 acknowledged");
    expect(stored(server)?.overrides ?? {}).toEqual({});
  });

  test("what the server refuses of a limit is said at the field too, and not as a message elsewhere", async ({ page }) => {
    await openRules(page, BOTTLENECK);
    await page.route("**/api/rules-settings", (r) =>
      r.fulfill({ status: 422, contentType: "application/json", body: JSON.stringify({ detail: "The server says no.", error: "The server says no." }) }),
    );
    const limit = page.getByTestId(LIMIT);
    await limit.fill("7");
    await limit.press("Enter");
    await expect(page.getByTestId(`${LIMIT}-problem`)).toHaveText("The server says no.");
    await expect(limit).toHaveValue("7");
    await expect(page.locator(".toast")).toHaveCount(0);
  });
});

test.describe("saving a limit", () => {
  test("Ctrl/Cmd+S saves the field as leaving it does; what does not fit is named with what to do about it", async ({ page, server }) => {
    await openRules(page, BOTTLENECK);
    const limit = page.getByTestId(LIMIT);
    await limit.fill("5");
    await expect(limit).toHaveAttribute("data-unsaved", "true");
    await limit.press("ControlOrMeta+s");
    await expect(said(page)).toHaveText("Saved: Others with a line to it, from 5.");
    await expect(limit).toBeFocused();
    await expect(limit).not.toHaveAttribute("data-unsaved", "true");
    expect(stored(server).overrides).toEqual({ [BOTTLENECK]: { params: { dependents: 5 } } });
    await expect(page.locator("[data-testid^=toast-]")).toHaveCount(0);

    await limit.fill("1");
    await limit.press("ControlOrMeta+s");
    await expect(page.getByTestId(`${LIMIT}-problem`)).toHaveText("A whole number from 2 to 1000.");
    await expect(page.locator("[data-testid^=toast-]")).toHaveCount(0);
    // From elsewhere on the page: there is no Save button to point at.
    await page.getByTestId(`rule-fold-${BOTTLENECK}`).focus();
    await page.keyboard.press("ControlOrMeta+s");
    await expect(page.getByTestId("toast-info")).toHaveText("The limit “Others with a line to it, from” is not saved. Correct it, or press Escape in its field.");
  });

  test("what is typed while a limit is being saved is saved after it once the field is left", async ({ page, server }) => {
    await openRules(page, BOTTLENECK);
    const sent: string[] = [];
    let go = (): void => undefined;
    const held = new Promise<void>((r) => (go = r));
    await page.route("**/api/rules-settings", async (r) => {
      sent.push(r.request().postData() ?? "");
      if (sent.length === 1) await held;
      await r.continue();
    });
    const limit = page.getByTestId(LIMIT);
    await limit.fill("3");
    await limit.press("Enter");
    await expect.poll(() => sent.length).toBe(1);
    await limit.press("End");
    await limit.pressSequentially("0");
    await expect(limit).toHaveValue("30");
    await expect(limit).toHaveAttribute("data-unsaved", "true");
    await page.getByTestId(`rule-fold-${BOTTLENECK}`).focus();
    expect(sent).toHaveLength(1);
    go();
    await expect(said(page)).toHaveText("Saved: Others with a line to it, from 30.");
    await expect(limit).toHaveValue("30");
    await expect(limit).not.toHaveAttribute("data-unsaved", "true");
    expect(sent).toHaveLength(2);
    expect(stored(server).overrides).toEqual({ [BOTTLENECK]: { params: { dependents: 30 } } });
  });
});

test.describe("findings on the page", () => {
  test("the list of a rule goes when the rule is switched off, and is back when it is on again", async ({ page, server }) => {
    dropDescription(server.root);
    await page.reload();
    await openRules(page, "descriptions");
    const list = page.getByTestId("rule-descriptions").getByTestId("findings");
    await page.getByTestId("rule-list-descriptions").click();
    await expect(list).toContainText("Security Component");
    await page.getByRole("checkbox", { name: "Everything has a description" }).click();
    await expect(said(page)).toHaveText("Everything has a description: off.");
    await expect(list).toBeHidden();
    await expect(page.getByTestId("rule-list-descriptions")).toHaveCount(0);
    await expect(page.getByTestId("rule-descriptions")).not.toContainText("Checking…");
    await page.getByRole("checkbox", { name: "Everything has a description" }).click();
    await expect(list).toBeVisible();
    await expect(list).toContainText("Security Component");
  });

  test("one is acknowledged in place, and the page keeps the focus and says what is left", async ({ page, server }) => {
    dropDescription(server.root);
    await page.reload();
    await openRules(page, "descriptions");
    const rule = page.getByTestId("rule-descriptions");
    await page.getByTestId("rule-list-descriptions").click();
    await expect(page.getByTestId("rule-list-descriptions")).toHaveAttribute("aria-expanded", "true");
    await rule.locator('[data-testid^="finding-ack-"]').click();
    await page.getByTestId("finding-reason").fill("It is going away.");
    await page.getByTestId("finding-save").click();
    await expect(rule.getByTestId("findings-group-acknowledged")).toContainText("It is going away.");
    await expect(rule.getByTestId("findings-said")).toHaveText("Acknowledged. No finding is left to look at.");
    await expect(page.getByTestId("rule-count-descriptions")).toHaveText("1 acknowledged");
    expect(fs.readFileSync(wsPath(server.root), "utf-8")).toContain("It is going away.");
    expect(await page.evaluate(() => !!document.activeElement?.closest('[data-testid="rules-page"]'))).toBe(true);
  });

  test("a preset this version of dp does not know is named here and on the Findings page, though it is about no rule", async ({ page, server }) => {
    writeRules(server, { presets: ["c4-basic"] });
    await page.reload();
    await openRules(page);
    await expect(page.getByTestId("rules-not-checked")).toContainText('"c4-basic", which this version of dp does not know');
    await expect(page.getByRole("checkbox", { name: "C4 basics" })).not.toBeChecked();
    // Any other check that did not run is said at its rule, not here.
    await expect(page.getByTestId("rules-not-checked").getByRole("listitem")).toHaveCount(1);
    await expect(page.getByTestId("rule-count-code/unmapped")).toHaveText("Not checked");
    await page.getByTestId("rules-findings").click();
    await expect(page.getByTestId("findings-group-not-checked")).toContainText('"c4-basic", which this version of dp does not know');
  });
});

test.describe("addresses, focus and the search", () => {
  test("an address opens its rule with the focus on it; opening another writes the address, and an unknown rule is said", async ({ page }) => {
    await openRules(page, BOTTLENECK);
    await expect(headingOf(page, BOTTLENECK)).toBeFocused();
    await expect(headingOf(page, BOTTLENECK)).toBeInViewport();
    const fold = page.getByTestId(`rule-fold-${BOTTLENECK}`);
    await expect(fold).toHaveAttribute("aria-expanded", "true");
    await page.getByTestId("rule-fold-labels").press("Enter");
    await expect(page).toHaveURL(/p=rules%2Flabels$|p=rules\/labels$/);
    // What was open stays open, and the focus stays on the button.
    await expect(fold).toHaveAttribute("aria-expanded", "true");
    await expect(page.getByTestId("rule-fold-labels")).toBeFocused();
    await page.getByTestId("rule-fold-labels").press("Enter");
    await expect(page).toHaveURL(/p=rules$/);

    await page.evaluate(() => (window.location.hash = "#/d/landscape?p=rules/no/such-rule"));
    await expect(page.getByTestId("rules-unknown")).toHaveText("This version of dp has no rule called “no/such-rule”.");
    // Escape closes the page.
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("rules-page")).toHaveCount(0);
  });

  test("a finding leads to its rule, a rule to its note and back, and Back and Forward go the same way", async ({ page, server }) => {
    const note = await fetch(`${server.url}api/reference`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: "One box for everything", slug: "one-box", summary: "Everything waits for it.", rules: [BOTTLENECK] }),
    });
    expect(note.ok, await note.text()).toBe(true);
    await openDiagram(page, "landscape");
    await page.getByTestId("findings-btn").click();
    await page.getByTestId(`finding-rule-${BOTTLENECK}`).getByRole("button", { name: "Rule: Bottleneck candidates" }).click();
    await expect(headingOf(page, BOTTLENECK)).toBeFocused();
    await page.getByTestId("rule-note-one-box").click();
    const title = page.getByTestId("reference-entry").getByRole("heading", { level: 2, name: "One box for everything" });
    await expect(title).toBeFocused();
    await expect(page).toHaveURL(/p=reference(\/|%2F)one-box$/);
    await page.getByTestId(`reference-rule-${BOTTLENECK}`).click();
    await expect(headingOf(page, BOTTLENECK)).toBeFocused();

    await page.goBack();
    await expect(title).toBeFocused();
    await page.goBack();
    await expect(headingOf(page, BOTTLENECK)).toBeFocused();
    await page.goBack();
    await expect(page.getByTestId("findings-page")).toBeVisible();
    await page.goForward();
    await expect(headingOf(page, BOTTLENECK)).toBeFocused();
  });

  test("a limit that is not saved is asked about before the page is left, and Escape in its field takes it back", async ({ page, server }) => {
    await openRules(page, BOTTLENECK);
    const limit = page.getByTestId(LIMIT);
    const dialog = page.getByTestId("dialog");
    await limit.fill("1");
    await limit.press("Enter");
    const keep = async () => {
      await expect(dialog).toContainText("The limit “Others with a line to it, from” is not saved.");
      await page.getByTestId("dialog-cancel").click();
      await expect(dialog).toHaveCount(0);
      await expect(page.getByTestId("rules-page")).toBeVisible();
      await expect(limit).toHaveValue("1");
    };
    await page.getByTestId("rules-close").click();
    await keep();
    await page.getByTestId("rules-findings").click();
    await keep();
    await page.goBack();
    await keep();
    // Another rule on the same page leaves nothing.
    await page.getByTestId("rule-fold-labels").click();
    await expect(dialog).toHaveCount(0);
    await expect(limit).toHaveValue("1");

    await limit.press("Escape");
    await expect(limit).toHaveValue("4");
    await expect(page.getByTestId(`${LIMIT}-problem`)).toHaveCount(0);
    await expect(page.getByTestId("rules-page")).toBeVisible();

    await limit.fill("1");
    await page.getByTestId("rules-close").click();
    await expect(dialog).toContainText("The limit “Others with a line to it, from” is not saved.");
    await confirmDialog(page);
    await expect(page.getByTestId("rules-page")).toHaveCount(0);
    expect(stored(server)).toBeUndefined();
  });

  test("the search finds the page by what it is about", async ({ page }) => {
    await openDiagram(page, "landscape");
    await page.keyboard.press("ControlOrMeta+k");
    await page.getByTestId("search-input").fill("c4 basics");
    await expect(page.getByTestId("result-page-rules")).toBeVisible();
    await page.getByTestId("search-input").press("Enter");
    await expect(page.getByTestId("rules-page")).toBeVisible();
  });

  test("at 900 px and 700 px the page fits and scrolls to its end, and what is pressed on it is at least 24 px high", async ({ page }) => {
    await openRules(page, BOTTLENECK);
    for (const width of [900, 700]) {
      await sizeTo(page, width, 800);
      expect(await page.getByTestId("rules-page").evaluate((e) => e.scrollWidth - e.clientWidth), `${width}`).toBeLessThanOrEqual(1);
      const last = headingOf(page, "unmapped");
      await last.scrollIntoViewIfNeeded();
      await expect(last, `${width}`).toBeInViewport();
      const low = await page
        .getByTestId("rules-page")
        .locator("button, select, input[type=number], label.rule-switch")
        .evaluateAll((all) => all.filter((e) => e.getClientRects().length && e.getBoundingClientRect().height < 24).map((e) => e.outerHTML.slice(0, 120)));
      expect(low, `${width}`).toEqual([]);
    }
  });
});

/** What the page shows a person who cannot change the rules: everything as text. */
async function expectNoChange(page: Page, why: RegExp): Promise<void> {
  const rules = page.getByTestId("rules-page");
  await expect(page.getByTestId("rules-read-only")).toHaveText(why);
  await expect(page.getByTestId("rule-on-descriptions")).toHaveText("On");
  await expect(page.getByTestId("rule-on-scan")).toHaveText("Off");
  await expect(page.getByTestId("preset-on-c4-basics")).toHaveText("On");
  await expect(page.getByTestId(LIMIT)).toContainText("Others with a line to it, from: 4.");
  await page.getByTestId("rule-fold-descriptions").click();
  await expect(page.getByTestId("rule-severity-descriptions")).toContainText("Warning.");
  await page.getByTestId(`rule-list-${BOTTLENECK}`).click();
  await expect(rules.getByTestId("findings-group-acknowledged")).toContainText("Core banking stays on the mainframe");
  await expect(rules.locator("input, select, textarea")).toHaveCount(0);
  await expect(rules.locator('[data-testid^="finding-ack-"], [data-testid^="finding-clear-"], [data-testid^="rule-default-"]')).toHaveCount(0);
}

test.describe("a read-only server", () => {
  test.use({ readOnly: true });
  test("shows the rules as text", async ({ page }) => {
    await openRules(page, BOTTLENECK);
    await expectNoChange(page, /^This server is read-only/);
  });
});

test.describe("a person without the permission edit", () => {
  test.use({ users: { list: ROLE_USERS } });
  test("reads the rules and cannot change them, here or by a request", async ({ page, server }) => {
    await signIn(page, "viewer");
    await openRules(page, BOTTLENECK);
    await expectNoChange(page, /^You can read the rules here/);
    expect((await callAs(server, "viewer", "PATCH", "/rules-settings", { body: { presets: { "c4-basics": false } } })).status).toBe(403);
    expect(stored(server)).toBeUndefined();
  });
});

test.describe("another version", () => {
  test("from git is read-only and has the rules of that version", async ({ page, server }) => {
    const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...args], { cwd: server.root, stdio: "ignore" });
    git("init", "-q", "-b", "main");
    git("add", "architecture", "sample_code");
    git("commit", "-q", "-m", "first");
    // Changed since then: the older version does not have it.
    writeRules(server, { presets: [] });
    await page.reload();
    await openDiagram(page, "landscape");
    await page.getByTestId("git-ref").selectOption("main");
    await page.getByTestId("git-open").click();
    await expect(page.getByTestId("version-strip")).toContainText("read-only");
    await page.getByTestId("findings-btn").click();
    await page.getByTestId(`finding-rule-${BOTTLENECK}`).getByRole("button").first().click();
    await expectNoChange(page, /^This is an earlier version from git/);
  });

  test("a draft has rules of its own until it is applied, and says what changed", async ({ page, server }) => {
    await openDiagram(page, "landscape");
    await page.getByTestId("new-draft").click();
    await page.getByTestId("draft-title").fill("Fewer rules");
    await page.getByTestId("draft-create").click();
    await expect(page.getByTestId("draft-banner")).toContainText("Fewer rules");
    await page.getByTestId("findings-btn").click();
    await page.getByTestId("findings-rules").click();
    await page.getByRole("checkbox", { name: "C4 basics" }).click();
    await expect(said(page)).toHaveText("C4 basics is off.");
    expect(stored(server)).toBeUndefined();
    const drafts = path.join(architecture(server), "drafts");
    expect(stored(server, path.join(drafts, fs.readdirSync(drafts)[0]!))).toEqual({ presets: [] });

    await page.getByTestId("rules-close").click();
    await page.getByTestId("draft-apply").click();
    await expect(page.getByRole("dialog").getByTestId("change-list")).toContainText("C4 basics");
    await page.getByTestId("apply-confirm").click();
    await expect.poll(() => stored(server)).toEqual({ presets: [] });
  });
});

exported.describe("a static export", () => {
  exported("has no Rules page and no link to one: a finding names its rule as text, and nothing is sent", async ({ page, site }) => {
    const w = watch(page);
    await openSite(page, site, "#/d/landscape?p=rules");
    await expect(page.getByTestId("findings-btn")).toBeVisible();
    await expect(page.getByTestId("rules-page")).toHaveCount(0);
    await page.keyboard.press("ControlOrMeta+k");
    await page.getByTestId("search-input").fill("rules");
    await expect(page.getByTestId("result-page-rules")).toHaveCount(0);
    await page.keyboard.press("Escape");

    await page.getByTestId("findings-btn").click();
    await expect(page.getByTestId("findings")).toBeVisible();
    await expect(page.getByTestId("findings-rules")).toHaveCount(0);
    const rule = page.getByTestId(`finding-rule-${BOTTLENECK}`);
    await expect(rule).toContainText("Rule: Bottleneck candidates");
    await expect(rule.getByRole("button", { name: /^Rule/ })).toHaveCount(0);
    expect(w.bad).toEqual([]);
    expect(w.errors).toEqual([]);
  });
});

/** The Rules page in the browser (Wave 8, MOD-20): presets and their switches, a rule of two presets, how serious a rule is, limits (a number, a tag group, a list), acknowledging in place, a line that breaks a rule, what cannot be changed, addresses and focus, the unsaved limit, the search and the static export. */

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import type { Page } from "@playwright/test";
import { DEMO_DIR } from "../../src/core/project.js";
import { PRESET_IDS } from "../../src/shared/rules.js";
import { atomicWrite } from "../../src/core/util.js";
import { dumpWorkspace, readWorkspace } from "../../src/core/workspace.js";
import { api, callAs, confirmDialog, expect, node, openDiagram, ROLE_USERS, signIn, sizeTo, test, waitUntil, type Server } from "./fixtures.js";
import { openSite, test as exported, watch } from "./exportSite.js";

// The demo as it ships: without its checklist a decision cites an assumption that is gone, which would be a finding of its own.
test.use({ sampleRecords: true, sampleNotes: true });

const BOTTLENECK = "structure/bottleneck";
const LIMIT = `rule-limit-${BOTTLENECK}-dependents`;

const wsPath = (root: string) => path.join(root, "architecture", "workspace.json");
const sidecarPath = (folder: string) => path.join(folder, "designperspectives.json");
const architecture = (server: Server) => path.join(server.root, "architecture");
/** The rules as they are stored. */
const stored = (server: Server, folder = architecture(server)) => JSON.parse(fs.readFileSync(sidecarPath(folder), "utf-8")).rules;
/** Those the demo comes with: "Structure" is on, the rule about layers is off, and the one about names has a list of its own. */
const SHIPPED = JSON.parse(fs.readFileSync(sidecarPath(DEMO_DIR), "utf-8")).rules as { presets: string[]; overrides: Record<string, unknown> };
/** The demo's rules with these rules changed, and nothing else. */
const shippedWith = (overrides: Record<string, unknown>) => ({ ...SHIPPED, overrides: { ...SHIPPED.overrides, ...overrides } });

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
    expect(stored(server)).toEqual(SHIPPED);

    // The preset off: its rules go with it, and stay in sight.
    await preset.press("Space");
    await expect(said(page)).toHaveText("C4 basics is off.");
    await expect(preset).not.toBeChecked();
    await expect(rule).not.toBeChecked();
    await expect(page.getByTestId("rule-count-descriptions")).toHaveCount(0);
    expect(stored(server)).toEqual({ ...SHIPPED, presets: ["structure"] });
    expect((await api(server, "/findings")).findings.filter((f: { rule: string }) => f.rule === "descriptions")).toEqual([]);

    // One rule of it on by itself.
    await rule.press("Space");
    await expect(said(page)).toHaveText("Everything has a description: on.");
    await expect(rule).toBeChecked();
    await expect(preset).not.toBeChecked();
    await expect(page.getByTestId("rule-count-descriptions")).toHaveText("1 open");
    expect(stored(server)).toEqual({ ...shippedWith({ descriptions: { off: false } }), presets: ["structure"] });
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
    expect(stored(server)).toEqual({ ...shippedWith({ descriptions: { off: false } }), presets: ["structure"] });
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
    expect(stored(server)).toEqual(shippedWith({ scan: { off: false } }));
    // It is no empty field, so it is in the number.
    await page.getByTestId("rules-close").click();
    await expect(page.getByTestId("findings-btn")).toHaveAttribute("aria-label", "Findings: 1 to look at");
  });
});

test.describe("presets that are off", () => {
  test("are folded and named by what they are for; one that is switched on shows its rules and what they found, and off again finds nothing", async ({ page, server }) => {
    await openRules(page);
    await expect(page.getByTestId("presets-on")).toHaveText("On now: C4 basics, Structure.");
    const fold = page.getByTestId("preset-fold-security-basics");
    const facing = page.getByTestId("rule-security/external-facing");
    await expect(page.getByTestId("preset-fold-structure")).toHaveAttribute("aria-expanded", "true");
    await expect(page.getByTestId("preset-count-structure")).toHaveText("7 of 8 rules on, 3 open findings");
    await expect(fold).toHaveAttribute("aria-expanded", "false");
    await expect(page.getByTestId("preset-count-security-basics")).toHaveText("2 rules");
    await expect(page.getByTestId("preset-security-basics")).toContainText("Where the outside gets in");
    await expect(facing).toBeHidden();

    const preset = page.getByRole("checkbox", { name: "Security basics" });
    await preset.press("Space");
    await expect(said(page)).toHaveText("Security basics is on.");
    await expect(counted(page)).toHaveText(/^Security basics: [1-9]\d* open findings/);
    await expect(preset).toBeFocused();
    await expect(page.getByTestId("presets-on")).toHaveText("On now: C4 basics, Structure, Security basics.");
    await expect(fold).toHaveAttribute("aria-expanded", "true");
    await expect(page.getByTestId("rule-count-security/external-facing")).toHaveText(/^[1-9]\d* open$/);
    expect(stored(server)).toEqual({ ...SHIPPED, presets: ["c4-basics", "structure", "security-basics"] });
    await page.getByTestId("rule-fold-security/external-facing").press("Enter");
    await page.getByTestId("rule-list-security/external-facing").press("Enter");
    await expect(facing.getByTestId("findings-group-info")).toContainText('"Web Application" faces the outside');

    // Off again: nothing is found, and its rules stay where they were.
    await preset.press("Space");
    await expect(said(page)).toHaveText("Security basics is off.");
    await expect(page.getByTestId("rule-count-security/external-facing")).toHaveCount(0);
    await expect(facing).toBeVisible();
    await expect(facing.getByTestId("findings")).toBeHidden();
    expect(stored(server)).toEqual(SHIPPED);
    expect((await api(server, "/findings")).findings.filter((f: { rule: string }) => f.rule.startsWith("security/"))).toEqual([]);
    await fold.press("Enter");
    await expect(facing).toBeHidden();
  });

  test("a preset and dP's own checks of the same word are regions with names of their own", async ({ page }) => {
    await openRules(page);
    const rules = page.getByTestId("rules-page");
    for (const word of ["Structure", "Data"]) {
      await expect(rules.getByRole("region", { name: word, exact: true })).toHaveCount(1);
      await expect(rules.getByRole("region", { name: `dP's own checks ${word}`, exact: true })).toHaveCount(1);
    }
  });

  test("an address opens the preset its rule is in, and a rule that could not be checked is never counted as clean", async ({ page }) => {
    await openRules(page, "runtime/event-loop");
    await expect(headingOf(page, "runtime/event-loop")).toBeFocused();
    await expect(headingOf(page, "runtime/event-loop")).toBeInViewport();
    await expect(page.getByTestId("preset-fold-event-driven")).toHaveAttribute("aria-expanded", "true");
    await expect(page.getByTestId("preset-fold-data")).toHaveAttribute("aria-expanded", "false");
    await page.getByRole("checkbox", { name: "Event-driven" }).click();
    // The demo's lines to the event stream have no data letters: why is said at the rule, without opening a list.
    await expect(page.getByTestId("rule-not-checked-runtime/event-loop")).toContainText("have no data letters");
    await expect(page.getByTestId("preset-count-event-driven")).toHaveText(/, not all checked$/);
    await expect(counted(page)).toHaveText(/^Event-driven: .*, not all checked\.$/);
  });

  test("a rule of two presets is on while one of them is: each says so, and it has one switch", async ({ page, server }) => {
    const SHARED = "data/shared-database";
    await openRules(page);
    await page.getByRole("checkbox", { name: "Microservices" }).click();
    await expect(counted(page)).toHaveText(/^Microservices: /);
    // "Data" is off, and what is on above the switch just pressed opens nothing: it would move away from under the pointer.
    const data = page.getByRole("checkbox", { name: "Data", exact: true });
    await expect(data).not.toBeChecked();
    await expect(page.getByTestId("preset-fold-data")).toHaveAttribute("aria-expanded", "false");
    await expect(page.getByTestId("preset-count-data")).toHaveText(/^1 of 3 rules on/);
    const elsewhere = page.getByTestId(`rule-elsewhere-${SHARED}`);
    await expect(elsewhere).toContainText(/^On/);
    await expect(elsewhere).toContainText("shown under Data");
    await expect(elsewhere.getByRole("checkbox")).toHaveCount(0);

    await elsewhere.getByRole("button", { name: "A database belongs to one container" }).click();
    await expect(headingOf(page, SHARED)).toBeFocused();
    await expect(page.getByTestId(`rule-${SHARED}`)).toContainText("also in Microservices");
    const why = page.getByTestId(`rule-why-${SHARED}`);
    await expect(why).toHaveText("On with “Microservices”. It is in “Data” too, which is off.");
    await data.click();
    await expect(why).toHaveText("On with “Data” and “Microservices”.");
    await data.click();
    await expect(said(page)).toHaveText("Data is off. “A database belongs to one container” stays on with “Microservices”.");
    await expect(page.getByTestId(`rule-on-${SHARED}`)).toBeChecked();

    await page.getByTestId(`rule-on-${SHARED}`).click();
    await expect(why).toHaveText("This rule alone is switched off: “Microservices” is on.");
    await expect(elsewhere).toContainText(/^Off/);
    expect(stored(server)).toEqual({ presets: ["c4-basics", "structure", "microservices"], overrides: { ...SHIPPED.overrides, [SHARED]: { off: true } } });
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
    await expect(said(page)).toHaveText("Saved: Others with a line to it, from 1000.");
    await expect(counted(page)).toHaveText("Bottleneck candidates: Nothing found.");
    await preset.focus();
    await page.keyboard.press("ControlOrMeta+z");
    await expect(said(page)).toHaveText("Bottleneck candidates: Others with a line to it, from 4.");
  });

  test("a button that goes leaves the focus on the page: Back to the default after an undo, and Try again once it worked", async ({ page }) => {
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
    const retry = page.getByTestId("rules-page").getByRole("button", { name: "Try again" });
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
    // The rules of a preset that is off are folded.
    await page.getByTestId("preset-fold-c4-basics").click();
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

  test("when they cannot be loaded that is said, and nothing reads as being checked; Try again asks once more", async ({ page }) => {
    await page.route("**/api/findings", (r) => r.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ detail: "It broke." }) }));
    await page.reload();
    await openRules(page);
    const alert = page.getByTestId("rules-page").getByRole("alert");
    await expect(alert).toContainText("Could not load the findings: It broke.");
    await expect(page.getByTestId("rules-page")).not.toContainText("Checking…");
    await expect(page.getByTestId("preset-count-c4-basics")).toHaveText("");
    await page.unroute("**/api/findings");
    await alert.getByRole("button", { name: "Try again" }).click();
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
    expect(stored(server)).toEqual(shippedWith({ descriptions: { severity: "error" } }));

    await page.getByTestId("rule-list-descriptions").click();
    const list = page.getByTestId("rule-descriptions").getByTestId("findings-group-error");
    await expect(list).toContainText("Has to be fixed.");
    await expect(list.locator('[data-testid^="finding-ack-"]')).toHaveCount(0);

    await page.getByTestId("rule-default-descriptions").click();
    await expect(said(page)).toHaveText("Everything has a description is back to dP's own settings.");
    await expect(severity).toHaveValue("warning");
    await expect(page.getByTestId("rule-default-descriptions")).toHaveCount(0);
    await expect(page.getByTestId("rule-fold-descriptions")).toBeFocused();
    await expect(list).toHaveCount(0);
    expect(stored(server)).toEqual(SHIPPED);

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
    expect(stored(server)).toEqual(SHIPPED);

    await limit.fill("2");
    await limit.press("Enter");
    await expect(said(page)).toHaveText("Saved: Others with a line to it, from 2.");
    await expect(problem).toHaveCount(0);
    await expect(page.getByTestId(`rule-count-${BOTTLENECK}`)).toHaveText(/^\d+ open, 1 acknowledged$/);
    expect(stored(server)).toEqual(shippedWith({ [BOTTLENECK]: { params: { dependents: 2 } } }));

    // Leaving the field saves too; dp's own value leaves nothing stored.
    await limit.fill("4");
    await page.getByTestId(`rule-fold-${BOTTLENECK}`).focus();
    await expect(said(page)).toHaveText("Saved: Others with a line to it, from 4.");
    await expect(page.getByTestId(`rule-count-${BOTTLENECK}`)).toHaveText("1 acknowledged");
    expect(stored(server)).toEqual(SHIPPED);
  });

  test("a refused limit is never folded away: its preset opens again when the refusal comes later, and does not close over it", async ({ page }) => {
    // A rule of a preset: dp's own checks fold one by one only.
    const rule = "structure/many-dependents";
    await openRules(page, rule);
    const limit = page.getByTestId(`rule-limit-${rule}-from`);
    const fold = page.getByTestId("preset-fold-structure");
    // The first answer waits until the test lets it go, each later one comes at once.
    let answer = () => {};
    const answered = new Promise<void>((resolve) => (answer = resolve));
    let sent = 0;
    await page.route("**/api/rules-settings", async (r) => {
      sent++;
      await answered;
      await r.fulfill({ status: 422, json: { detail: "Not this number." } });
    });
    await limit.fill("7");
    await fold.click(); // leaves the field, which saves it, and folds the preset
    await expect.poll(() => sent).toBe(1);
    await expect(limit).toBeHidden();
    answer();
    await expect(limit).toBeVisible();
    await expect(limit).toHaveValue("7");
    await expect(page.getByText("Not this number.")).toBeVisible();
    // It stays open: the focus goes to the field instead.
    await fold.click();
    await expect(limit).toBeFocused();
    // The rule in it too: leaving the field sends the limit again, and it is refused again.
    await page.getByTestId(`rule-fold-${rule}`).click();
    await expect.poll(() => sent).toBe(2);
    await expect(page.getByText("Not this number.")).toBeVisible();
    await expect(limit).toBeVisible();
    await page.getByTestId(`rule-fold-${rule}`).click();
    await expect(limit).toBeFocused();
    // Taken back, both fold as before.
    await limit.press("Escape");
    await fold.click();
    await expect(limit).toBeHidden();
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

test.describe("a limit that is a tag group", () => {
  const LAYERS = "structure/layers";
  const GROUP = `rule-limit-${LAYERS}-group`;
  const count = (page: Page) => page.getByTestId(`rule-count-${LAYERS}`);

  test("is chosen from the model's groups by keyboard, follows a new name, and is none when the group is deleted; undo brings it back", async ({ page, server }) => {
    await openRules(page, LAYERS);
    const group = page.getByRole("combobox", { name: "Tag group of the layers" });
    await expect(group.locator("option")).toHaveText(["None chosen", "Risk", "Lifecycle", "Tier", "Hosting"]);
    await page.getByRole("checkbox", { name: "Lines follow the layers" }).press("Space");
    // On, and nothing chosen: not checked is not clean, and why is said there.
    await expect(count(page)).toHaveText("Not checked");
    await expect(page.getByTestId(`rule-not-checked-${LAYERS}`)).toContainText("No tag group is chosen for the layers");

    await group.focus();
    await page.keyboard.type("Ti");
    await expect(said(page)).toHaveText("Saved: Tag group of the layers: Tier.");
    await expect(count(page)).toHaveText(/^[1-9]\d* open/);
    await expect(group).toBeFocused();
    expect(stored(server).overrides[LAYERS]).toEqual({ params: { group: "Tier" } });

    await page.getByTestId("taggroup-Tier").click();
    await page.getByRole("dialog").getByRole("textbox").first().fill("Layer");
    await page.getByRole("dialog").getByRole("button", { name: "Save" }).click();
    await expect(group).toHaveValue("Layer");
    await expect(count(page)).toHaveText(/^[1-9]\d* open/);

    await page.getByRole("button", { name: "Delete Layer" }).click();
    await confirmDialog(page);
    await expect(said(page)).toHaveText("Lines follow the layers: Tag group of the layers: None chosen.");
    await expect(group).toHaveValue("");
    await expect(group.locator("option")).toHaveText(["None chosen", "Risk", "Lifecycle", "Hosting"]);
    await expect(count(page)).toHaveText("Not checked");
    expect(stored(server).overrides[LAYERS]).toBeUndefined();

    await page.keyboard.press("ControlOrMeta+z");
    await expect(group).toHaveValue("Layer");
    await expect(count(page)).toHaveText(/^[1-9]\d* open/);
  });

  test("a name no group has is shown as that; one that is refused is said at the field, and Escape takes it back", async ({ page, server }) => {
    writeRules(server, { ...SHIPPED, overrides: { ...SHIPPED.overrides, [LAYERS]: { params: { group: "Gone" } } } });
    await page.reload();
    await openRules(page, LAYERS);
    const group = page.getByTestId(GROUP);
    await expect(group.locator("option:checked")).toHaveText("Gone (not in this model)");
    await expect(page.getByTestId(`rule-not-checked-${LAYERS}`)).toContainText('"Gone", is not one of this model');

    // Deleted by someone else since this page was loaded.
    expect((await fetch(`${server.url}api/tag-groups/Risk`, { method: "DELETE" })).ok).toBe(true);
    await group.selectOption("Risk");
    await expect(page.getByTestId(`${GROUP}-problem`)).toHaveText('No tag group named "Risk".');
    await expect(group).toHaveAttribute("aria-invalid", "true");
    await expect(group.locator("option:checked")).toHaveText("Risk (not in this model)");
    await group.press("Escape");
    await expect(page.getByTestId(`${GROUP}-problem`)).toHaveCount(0);
    await expect(group).toHaveValue("Gone");
    await expect(page.getByTestId("rules-page")).toBeVisible();
    expect(stored(server).overrides[LAYERS]).toEqual({ params: { group: "Gone" } });
  });

  test.describe("in a model with no tag groups", () => {
    test.use({ project: "empty" });
    test("says where one is made", async ({ page }) => {
      await openRules(page, LAYERS);
      const group = page.getByTestId(GROUP);
      await expect(group.locator("option")).toHaveText(["None chosen"]);
      await expect(group).toHaveAccessibleDescription(/This model has no tag group yet: make one with “New tag group” in the sidebar\.$/);
      await expect(page.getByTestId("new-tag-group")).toBeVisible();
    });
  });
});

test.describe("a limit that is a list", () => {
  const NAMES = "structure/entity-trap";
  const WORDS = `rule-limit-${NAMES}-words`;

  test("is tidied and saved on Enter, refused at its field, taken back by Escape, and put back to dP's own", async ({ page, server }) => {
    await openRules(page, NAMES);
    const words = page.getByRole("textbox", { name: "Endings" });
    const problem = page.getByTestId(`${WORDS}-problem`);
    const count = page.getByTestId(`rule-count-${NAMES}`);
    const own = "Manager, Supervisor, Handler, Engine, Processor";
    await expect(words).toHaveValue(own);
    await expect(words).toHaveAccessibleDescription(/Words, with commas between them\. dP's own: Manager, Supervisor, Controller, Handler, Engine, Processor\.$/);
    await expect(count).toHaveText("Nothing found");

    await words.fill(`${own}, Controller,, controller `);
    await words.press("Enter");
    await expect(said(page)).toHaveText(`Saved: Endings: ${own}, Controller.`);
    await expect(counted(page)).toHaveText(/^Names that say what a box does: [1-9]\d* open\.$/);
    await expect(words).toHaveValue(`${own}, Controller`);
    await expect(words).toBeFocused();
    const saved = { params: { words: [...own.split(", "), "Controller"] } };
    expect(stored(server).overrides[NAMES]).toEqual(saved);

    await words.fill(`Manager, ${"x".repeat(61)}`);
    await words.press("Enter");
    await expect(problem).toHaveText('An entry of "Endings" can be at most 60 characters.');
    await expect(words).toHaveAttribute("aria-invalid", "true");
    await expect(words).toBeFocused();
    await words.press("Escape");
    await expect(problem).toHaveCount(0);
    await expect(words).toHaveValue(`${own}, Controller`);
    await expect(page.getByTestId("rules-page")).toBeVisible();
    // Left with Tab, one too many is refused as well.
    await words.fill(Array.from({ length: 51 }, (_, i) => `w${i}`).join(","));
    await words.press("Tab");
    await expect(problem).toHaveText('"Endings" can have at most 50 entries; this one has 51.');
    await words.press("Escape");
    expect(stored(server).overrides[NAMES]).toEqual(saved);

    await page.getByTestId(`rule-default-${NAMES}`).press("Enter");
    await expect(said(page)).toHaveText("Names that say what a box does is back to dP's own settings.");
    await expect(counted(page)).toHaveText(/^Names that say what a box does: [1-9]\d* open\.$/);
    await expect(words).toHaveValue("Manager, Supervisor, Controller, Handler, Engine, Processor");
    await expect(page.getByTestId(`rule-fold-${NAMES}`)).toBeFocused();
    expect(stored(server).overrides[NAMES]).toBeUndefined();

    await page.keyboard.press("ControlOrMeta+z");
    await expect(words).toHaveValue(`${own}, Controller`);
    await expect(said(page)).toHaveText(`Names that say what a box does: Endings: ${own}, Controller.`);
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
    expect(stored(server)).toEqual(shippedWith({ [BOTTLENECK]: { params: { dependents: 5 } } }));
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

  test("Ctrl/Cmd+Z after Enter takes the limit back, and leaving the field saves nothing", async ({ page, server }) => {
    await openRules(page, BOTTLENECK);
    const limit = page.getByTestId(LIMIT);
    const own = await limit.inputValue();
    let sent = 0;
    page.on("request", (r) => void (r.url().endsWith("/api/rules-settings") && sent++));
    await limit.press("ControlOrMeta+a");
    await limit.pressSequentially("7");
    await limit.press("ControlOrMeta+z");
    await expect(limit).toHaveValue(own);
    await limit.press("ControlOrMeta+a");
    await limit.pressSequentially("7");
    await limit.press("Enter");
    await expect(said(page)).toHaveText("Saved: Others with a line to it, from 7.");
    await limit.press("ControlOrMeta+z");
    await expect(limit).toHaveValue(own);
    await limit.press("Tab");
    await expect(limit).not.toHaveAttribute("data-unsaved", "true");
    expect(sent).toBe(1);
    expect(stored(server).overrides?.[BOTTLENECK]).toBeUndefined();
  });

  test("a limit's field that saved nothing leaves the change of rules before it alone", async ({ page, server }) => {
    await openRules(page, BOTTLENECK);
    const limit = page.getByTestId(LIMIT);
    const own = await limit.inputValue();
    await page.getByTestId(`rule-on-${BOTTLENECK}`).click();
    await expect(said(page)).not.toHaveText("");
    const before = stored(server);
    let undone = 0;
    page.on("request", (r) => void (r.url().endsWith("/api/undo") && undone++));
    const undo = async () => {
      await limit.press("ControlOrMeta+z");
      await page.waitForTimeout(300);
      expect(undone).toBe(0);
      expect(stored(server)).toEqual(before);
    };
    await limit.click();
    await undo();
    await limit.press("ControlOrMeta+a");
    await limit.pressSequentially("7");
    await limit.press("Escape");
    await undo();
    await limit.press("ControlOrMeta+a");
    await limit.pressSequentially(own);
    await limit.press("Enter");
    await undo();
  });

  test("a key pressed while a limit is being saved is not lost when the save returns", async ({ page }) => {
    await openRules(page, BOTTLENECK);
    let go = (): void => undefined;
    const held = new Promise<void>((r) => (go = r));
    await page.route("**/api/rules-settings", async (r) => {
      await held;
      await r.continue();
    });
    const limit = page.getByTestId(LIMIT);
    await limit.press("ControlOrMeta+a");
    await limit.pressSequentially("7");
    await limit.press("Enter");
    // Selected while the save is on its way: the answer must not take the selection away.
    await limit.press("ControlOrMeta+a");
    go();
    await expect(said(page)).toHaveText("Saved: Others with a line to it, from 7.");
    await limit.pressSequentially("9");
    await expect(limit).toHaveValue("9");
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
    expect(stored(server)).toEqual(shippedWith({ [BOTTLENECK]: { params: { dependents: 30 } } }));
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
    await expect(rule.getByTestId("findings-said")).toHaveText("Acknowledged. No finding is left to look at, 3 others are open.");
    await expect(page.getByTestId("rule-count-descriptions")).toHaveText("1 acknowledged");
    expect(fs.readFileSync(wsPath(server.root), "utf-8")).toContain("It is going away.");
    expect(await page.evaluate(() => !!document.activeElement?.closest('[data-testid="rules-page"]'))).toBe(true);
  });

  test("a line that breaks a rule is saved, counted and opened from its finding; acknowledged it leaves the number, and goes with the line", async ({ page, server }) => {
    // Steps 4 and 5 of stop 26 of the demo's tour.
    await openDiagram(page, "containers-internet-banking-system");
    const button = page.getByTestId("findings-btn");
    await expect(button).toHaveAttribute("aria-label", "Findings");
    const from = node(page, "single-page-application");
    await from.hover();
    const dot = (await from.locator(".connect-handle.h-r").boundingBox())!;
    const to = (await node(page, "database").boundingBox())!;
    await page.mouse.move(dot.x + dot.width / 2, dot.y + dot.height / 2);
    await page.mouse.down();
    await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 12 });
    await page.mouse.up();
    const line = await waitUntil(async () => (await api(server, "/state")).relationships.find((r: any) => r.sourceId === "single-page-application" && r.destinationId === "database"));
    await expect(button).toHaveAttribute("aria-label", "Findings: 1 to look at");

    await button.click();
    const finding = page.locator('[data-rule="structure/frontend-database"]');
    await expect(finding).toContainText('The line "Single-Page Application → Database" goes from a front end straight to a database');
    // The two empty fields of the new line are warnings beside it, and not in the number.
    await expect(page.getByTestId("findings-empty-fields")).toContainText("2 warnings are empty fields");
    await finding.getByTestId(`finding-target-${line.id}`).click();
    await expect(page).toHaveURL(/#\/d\/containers-internet-banking-system/);
    await expect(page.getByTestId("edge-panel")).toContainText("Single-Page Application → Database");

    await button.click();
    await finding.getByRole("button", { name: /^Acknowledge/ }).click();
    await page.getByTestId("finding-reason").fill("Only until the service is there.");
    await page.getByTestId("finding-save").click();
    await expect(page.getByTestId("findings-group-acknowledged")).toContainText("Only until the service is there.");
    await expect(button).toHaveAttribute("aria-label", "Findings");

    await finding.getByTestId(`finding-target-${line.id}`).click();
    await page.getByTestId(`edge-${line.id}`).click();
    await expect(page.getByTestId(`rf__edge-${line.id}`)).toHaveClass(/selected/);
    await page.keyboard.press("Delete");
    await confirmDialog(page);
    await waitUntil(async () => !(await api(server, "/state")).relationships.some((r: any) => r.id === line.id));
    await button.click();
    await expect(page.getByTestId("findings-group-acknowledged")).toBeVisible();
    await expect(finding).toHaveCount(0);
    await expect(page.getByTestId("findings-group-stale")).toHaveCount(0);
    expect(fs.readFileSync(wsPath(server.root), "utf-8")).not.toContain("Only until the service is there.");
  });

  test("a preset this version of dP does not know is named here and on the Findings page, though it is about no rule", async ({ page, server }) => {
    writeRules(server, { presets: ["c4-basic"] });
    await page.reload();
    await openRules(page);
    await expect(page.getByTestId("rules-not-checked")).toContainText('"c4-basic", which this version of dP does not know');
    await expect(page.getByRole("checkbox", { name: "C4 basics" })).not.toBeChecked();
    // Any other check that did not run is said at its rule, not here.
    await expect(page.getByTestId("rules-not-checked").getByRole("listitem")).toHaveCount(1);
    await expect(page.getByTestId("rule-count-code/unmapped")).toHaveText("Not checked");
    await page.getByTestId("rules-findings").click();
    await expect(page.getByTestId("findings-group-not-checked")).toContainText('"c4-basic", which this version of dP does not know');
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
    await expect(page.getByTestId("rules-unknown")).toHaveText("This version of dP has no rule called “no/such-rule”.");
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
    expect(stored(server)).toEqual(SHIPPED);
  });

  test("the search finds the page by what it is about", async ({ page }) => {
    await openDiagram(page, "landscape");
    await page.keyboard.press("ControlOrMeta+k");
    for (const preset of ["microservices", "security basics", "c4 basics"]) {
      await page.getByTestId("search-input").fill(preset);
      await expect(page.getByTestId("result-page-rules"), preset).toBeVisible();
    }
    await page.getByTestId("search-input").press("Enter");
    await expect(page.getByTestId("rules-page")).toBeVisible();
  });

  test("at 900 px and 700 px the page fits and scrolls to its end, and what is pressed on it is at least 24 px high", async ({ page, server }) => {
    // Every preset on: all its rules in sight, and the one that is shown under another preset.
    writeRules(server, { presets: PRESET_IDS });
    await page.reload();
    await openRules(page, BOTTLENECK);
    await expect(page.getByTestId("rule-elsewhere-data/shared-database")).toBeVisible();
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
  await expect(page.getByTestId(LIMIT)).toContainText("Others with a line to it, from 4.");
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
    await expectNoChange(page, /^Your role cannot change the main model, so the rules can only be read\. That needs the permission “Change the main model”\.$/);
    expect((await callAs(server, "viewer", "PATCH", "/rules-settings", { body: { presets: { "c4-basics": false } } })).status).toBe(403);
    expect(stored(server)).toEqual(SHIPPED);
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
    expect(stored(server)).toEqual(SHIPPED);
    const drafts = path.join(architecture(server), "drafts");
    expect(stored(server, path.join(drafts, fs.readdirSync(drafts)[0]!))).toEqual({ ...SHIPPED, presets: ["structure"] });

    await page.getByTestId("rules-close").click();
    await page.getByTestId("draft-apply").click();
    await expect(page.getByRole("dialog").getByTestId("change-list")).toContainText("C4 basics");
    await page.getByTestId("apply-confirm").click();
    await expect.poll(() => stored(server)).toEqual({ ...SHIPPED, presets: ["structure"] });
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

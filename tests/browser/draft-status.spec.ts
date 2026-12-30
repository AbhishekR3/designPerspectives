/** Status in a draft (Wave 38a, DRF-08): the mark Deprecated, the pills, the Status overlay, the key and a picture, what an apply keeps of a mark with its undo and redo, and who is offered nothing. */

import fs from "node:fs";
import path from "node:path";
import type { Page } from "@playwright/test";
import { api, callAs, expect, node, openDiagram, openTab, test, waitUntil, type Server } from "./fixtures.js";
import { HIDDEN, makePartner, openAs, PEOPLE, tagHidden } from "./hidingHelpers.js";
import { readSvg, take } from "./pictureHelpers.js";

const KEY = "containers-internet-banking-system";
const SAMPLE = "tell-customers-when-a-payment-is-held";
const ADDED = "held-payment-notifier";

const menu = (page: Page) => page.getByTestId("context-menu");
const box = (page: Page, id: string) => page.locator(`.react-flow__node[data-id="${id}"]`);
const pill = (page: Page, id: string) => page.getByTestId(`status-${id}`);
const pills = (page: Page) => page.locator(".status-pill");
const field = (page: Page) => page.getByTestId("field-deprecated");
const report = (page: Page) => page.getByTestId("toast-report");

async function call(server: Server, method: string, p: string, body?: unknown, draft?: string): Promise<any> {
  const headers: Record<string, string> = { "Content-Type": "application/json", ...(draft ? { "X-DP-Model": `draft:${draft}` } : {}) };
  const r = await fetch(`${server.url}api${p}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await r.text();
  expect(r.ok, `${method} ${p}: ${r.status} ${text}`).toBe(true);
  return JSON.parse(text);
}
const newDraft = async (server: Server, title = "Plan"): Promise<string> => (await call(server, "POST", "/drafts", { title })).id as string;
const mark = (server: Server, draft: string, id: string) => call(server, "PATCH", `/drafts/${draft}`, { deprecated: { id, on: true } });

const draftFile = (server: Server, draft: string, name: string) => path.join(server.root, "architecture", "drafts", draft, name);
/** The IDs that the draft's own file holds as marked. */
const stored = (server: Server, draft: string): string[] =>
  ((JSON.parse(fs.readFileSync(draftFile(server, draft, "draft.json"), "utf-8")).deprecated ?? []) as { id: string }[]).map((m) => m.id).sort();

async function openDraft(page: Page, draft: string, key = KEY): Promise<void> {
  await openDiagram(page, key);
  await page.getByTestId(`draft-${draft}`).click();
  await expect(page.getByTestId("draft-banner")).toBeVisible();
  await expect(node(page, "database")).toBeVisible();
}

/** The count at the end of a chip of the dock. */
const count = (page: Page, key: string) => page.getByTestId(`chip-${key}`).locator(".n");
const menuOn = (page: Page, id: string) => node(page, id).click({ button: "right" });

test("a box is marked Deprecated from its menu and unmarked in the panel; the mark is in the draft's own file only, and not offered for what the draft adds", async ({ page, server }) => {
  const id = await newDraft(server);
  const added = (await call(server, "POST", "/elements", { kind: "container", name: "Ledger", parentId: "internet-banking-system" }, id)).id as string;
  const workspaces = () => [path.join(server.root, "architecture", "workspace.json"), draftFile(server, id, "workspace.json")].map((f) => fs.readFileSync(f, "utf-8"));
  await openDraft(page, id);
  const before = workspaces();

  await menuOn(page, "session-cache");
  await expect(page.getByTestId("ctx-deprecated")).toHaveAttribute("aria-checked", "false");
  await page.getByTestId("ctx-deprecated").click();
  await expect(pill(page, "session-cache")).toHaveText("Deprecated");
  await expect(pill(page, "session-cache")).toHaveAttribute("title", "Deprecated: it stays for now, but is going away");
  await expect(pills(page)).toHaveCount(1);
  expect(stored(server, id)).toEqual(["session-cache"]);
  expect(workspaces()).toEqual(before);

  await menuOn(page, "session-cache");
  await expect(page.getByTestId("ctx-deprecated")).toHaveAttribute("aria-checked", "true");
  await page.keyboard.press("Escape");
  await node(page, "session-cache").click();
  await openTab(page, "details");
  await expect(field(page)).toBeChecked();
  await expect(page.getByTestId("deprecated-field")).toContainText("It stays for now, but is going away. The mark is kept in this draft only. Marked ");
  await field(page).click();
  await expect(pills(page)).toHaveCount(0);
  await expect(field(page)).not.toBeChecked();
  await waitUntil(async () => stored(server, id).length === 0);
  expect(workspaces()).toEqual(before);

  // What the draft adds is not there yet, so it cannot be going away.
  await node(page, added).click();
  await expect(page.getByTestId("field-name")).toHaveValue("Ledger");
  await expect(page.getByTestId("deprecated-field")).toHaveCount(0);
  await menuOn(page, added);
  await expect(page.getByTestId("ctx-rename")).toBeVisible();
  await expect(page.getByTestId("ctx-deprecated")).toHaveCount(0);
});

test("by keyboard alone: the mark is set in the right-click menu and taken off with Space on the checkbox", async ({ page, server }) => {
  const id = await newDraft(server);
  await openDraft(page, id);
  await box(page, "database").focus();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Shift+F10");
  await expect(menu(page)).toBeFocused();
  const row = page.getByTestId("ctx-deprecated");
  for (let i = 0; i < 40 && !(await row.evaluate((e) => e.classList.contains("on"))); i++) await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(menu(page)).toHaveCount(0);
  await expect(pill(page, "database")).toHaveText("Deprecated");
  await waitUntil(async () => stored(server, id).join() === "database");

  await openTab(page, "details");
  await field(page).focus();
  await page.keyboard.press(" ");
  await expect(field(page)).not.toBeChecked();
  await expect(pills(page)).toHaveCount(0);
  await waitUntil(async () => stored(server, id).length === 0);
  await expect(field(page)).toBeFocused();
  await page.keyboard.press(" ");
  await expect(pill(page, "database")).toHaveText("Deprecated");
});

test.describe("the sample draft", () => {
  test.use({ sampleDraft: true });

  test("shows the status the chips do not say already, counts and filters by it, and has none on main", async ({ page, server }) => {
    await call(server, "DELETE", "/elements/monitoring-platform", undefined, SAMPLE);
    await mark(server, SAMPLE, "session-cache");
    await openDraft(page, SAMPLE);
    // A draft opens with the Changes overlay: its chips say Added and Removed.
    await expect(node(page, ADDED)).toHaveAttribute("data-change", "added");
    await expect(pill(page, "session-cache")).toHaveText("Deprecated");
    await expect(pills(page)).toHaveCount(1);
    // An unchanged box is half faded there, but not one that is marked. The key counts only the faded ones.
    const strength = (id: string) => node(page, id).evaluate((e) => getComputedStyle(e).opacity);
    await expect.poll(() => strength("database")).toBe("0.5");
    await expect.poll(() => strength("session-cache")).toBe("1");
    await page.getByTestId("key-toggle").click();
    await expect(page.getByTestId("key-row-change-none")).toContainText(`Unchanged (faded) ${await page.locator(".c4-node.no-value").count()}`);
    await page.getByTestId("key-toggle").click();

    await page.getByTestId("overlay-@changes").click();
    await expect(pill(page, ADDED)).toHaveText("Future");
    await expect(pill(page, "monitoring-platform")).toHaveText("Removed");
    await expect(pill(page, "session-cache")).toHaveText("Deprecated");
    await expect(pills(page)).toHaveCount(3);
    const all = await page.locator(".react-flow__node .c4-node").count();

    await page.getByTestId("dock-status").click();
    await page.getByTestId("overlay-@status").click();
    await expect(pills(page)).toHaveCount(0);
    for (const [id, word] of [
      [ADDED, "Future"],
      ["monitoring-platform", "Removed"],
      ["session-cache", "Deprecated"],
      ["database", "Live"],
    ] as const)
      await expect(page.getByTestId(`badge-${id}`)).toHaveText(word);
    await expect(count(page, "future")).toHaveText("1");
    await expect(count(page, "removed")).toHaveText("1");
    await expect(count(page, "deprecated")).toHaveText("1");
    await expect(count(page, "live")).toHaveText(String(all - 3));
    await expect(page.getByTestId("chip-__none")).toHaveCount(0);

    await page.getByTestId("chip-deprecated").click();
    await page.getByTestId("filter-focus").click();
    await expect(page.locator(".c4-node.dimmed")).toHaveCount(all - 1);
    await expect(node(page, "session-cache")).not.toHaveClass(/dimmed/);
    await page.getByTestId("clear-filters").click();
    await page.getByTestId("chip-future").click();
    await page.getByTestId("filter-hide").click();
    await expect(node(page, ADDED)).toHaveCount(0);
    await expect(node(page, "database")).toBeVisible();
    await page.getByTestId("clear-filters").click();

    // Leaving the draft ends the overlay, and main says nothing of the kind.
    await page.getByTestId("draft-main").click();
    await expect(node(page, ADDED)).toHaveCount(0);
    await expect(node(page, "database")).toBeVisible();
    await expect(page.getByTestId("dock-status")).toHaveCount(0);
    await expect(page.getByTestId("overlay-@status")).toHaveCount(0);
    await expect(page.locator('[data-testid^="badge-"], [data-testid^="chip-"]')).toHaveCount(0);
    await expect(pills(page)).toHaveCount(0);
    await node(page, "session-cache").click();
    await expect(page.getByTestId("field-name")).toHaveValue("Session Cache");
    await expect(page.getByTestId("deprecated-field")).toHaveCount(0);
    await node(page, "session-cache").click({ button: "right" });
    await expect(page.getByTestId("ctx-rename")).toBeVisible();
    await expect(page.getByTestId("ctx-deprecated")).toHaveCount(0);
  });

  test("the Key has a row for each status that is drawn, and a downloaded picture has the pills", async ({ page, server }) => {
    await call(server, "DELETE", "/elements/monitoring-platform", undefined, SAMPLE);
    await mark(server, SAMPLE, "session-cache");
    await openDraft(page, SAMPLE);
    await page.getByTestId("overlay-@changes").click();
    await expect(pills(page)).toHaveCount(3);
    await page.getByTestId("key-toggle").click();
    for (const [status, words] of [
      ["future", "Future: this draft adds it"],
      ["removed", "Removed: this draft deletes it"],
      ["deprecated", "Deprecated: it stays for now, but is going away"],
    ] as const)
      await expect(page.getByTestId(`key-row-mark-status-${status}`)).toContainText(words);
    await page.getByTestId("key-toggle").click();

    const svg = await readSvg(page, await take(page, "svg"));
    expect(svg.boxes[ADDED]!.text).toContain("Future");
    expect(svg.boxes["monitoring-platform"]!.text).toContain("Removed");
    expect(svg.boxes["session-cache"]!.text).toContain("Deprecated");
    expect(svg.boxes.database!.text).not.toMatch(/Future|Removed|Deprecated|Live/);
    const rows = svg.key!.rows.map((r) => r.id);
    expect(rows).toEqual(expect.arrayContaining(["mark-status-future", "mark-status-removed", "mark-status-deprecated"]));
  });
});

/** The titles of the checklist items and of the decisions that are called "Retire …". */
const retired = async (server: Server) => ({
  items: ((await api(server, "/checklist")).items as { text: string }[]).map((i) => i.text).filter((t) => t.startsWith("Retire ")),
  decisions: ((await api(server, "/decisions")) as { title: string; status: string }[]).filter((d) => d.title.startsWith("Retire ")).map((d) => `${d.status}: ${d.title}`),
});

/** Apply the draft from its dialog, after `choose`. */
async function applyWith(page: Page, choose: () => Promise<void>): Promise<void> {
  await page.getByTestId("draft-apply").click();
  await expect(page.getByTestId("apply-going-away")).toBeVisible();
  await choose();
  await page.getByTestId("apply-confirm").click();
  await expect(page.getByTestId("apply-follow-ups")).toBeVisible();
}

test("an apply makes a checklist item, a proposed decision or nothing for each marked element; Undo takes them away and brings the marks back, Redo makes them again", async ({ page, server }) => {
  const id = await newDraft(server);
  const marked = ["mobile-app", "payment-events", "session-cache", "statement-store"];
  for (const element of marked) await mark(server, id, element);
  const before = await retired(server);
  expect(before).toEqual({ items: [], decisions: [] });
  await openDraft(page, id);

  await applyWith(page, async () => {
    const going = page.getByTestId("apply-going-away");
    await expect(going).toContainText("Going away: 4 elements marked Deprecated");
    for (const element of marked) await expect(page.getByTestId(`going-${element}`)).toHaveValue("checklist");
    await page.getByTestId("apply-undo").locator("summary").click();
    await expect(page.getByTestId("apply-undo")).toContainText("It also takes away the checklist items this apply makes, unless somebody changed them.");
    await page.getByTestId("going-all").selectOption("none");
    for (const element of marked) await expect(page.getByTestId(`going-${element}`)).toHaveValue("none");
    await page.getByTestId("going-mobile-app").selectOption("checklist");
    await page.getByTestId("going-payment-events").selectOption("decision");
  });
  const follow = page.getByTestId("apply-follow-ups");
  await expect(follow).toContainText("Added 1 checklist item: Retire Mobile App.");
  await expect(follow).toContainText(/Proposed decision \d{4}: Retire Payment Events\./);
  await expect(follow).not.toContainText(/Session Cache|Statement Store/);
  await page.getByTestId("apply-result-done").click();
  const made = { items: ["Retire Mobile App"], decisions: ["proposed: Retire Payment Events"] };
  expect(await retired(server)).toEqual(made);
  await expect(page.getByTestId(`draft-${id}`)).toHaveCount(0);

  await page.getByTestId("undo").click();
  await expect(report(page)).toContainText('The apply of "Plan" is undone.');
  await expect(report(page)).toContainText("The checklist item it made is gone too.");
  expect(await retired(server)).toEqual(before);
  expect(stored(server, id)).toEqual(marked);
  await report(page).getByRole("button", { name: "Open the draft" }).click();
  await expect(page.getByTestId("draft-banner")).toContainText("Draft: Plan");
  for (const element of ["mobile-app", "session-cache"]) await expect(pill(page, element)).toHaveText("Deprecated");
  await page.getByTestId("draft-main").click();
  await expect(pills(page)).toHaveCount(0);

  await page.getByTestId("redo").click();
  await expect(page.getByTestId("toast-info")).toContainText('The draft "Plan" is applied again.');
  await expect(page.getByTestId(`draft-${id}`)).toHaveCount(0);
  expect(await retired(server)).toEqual(made);
});

test("a checklist item that somebody changed stays when the apply is undone, and the page says so", async ({ page, server }) => {
  const id = await newDraft(server);
  await mark(server, id, "mobile-app");
  await mark(server, id, "session-cache");
  await openDraft(page, id);
  await applyWith(page, async () => expect(page.getByTestId("going-all")).toHaveCount(0));
  await expect(page.getByTestId("apply-follow-ups")).toContainText("Added 2 checklist items: Retire Mobile App, Retire Session Cache.");
  await page.getByTestId("apply-result-done").click();
  const item = ((await api(server, "/checklist")).items as { id: string; text: string }[]).find((i) => i.text === "Retire Mobile App")!;
  await call(server, "PATCH", `/checklist/${item.id}`, { status: "done" });

  await page.getByTestId("undo").click();
  await expect(report(page)).toContainText("The checklist item it made is gone too.");
  await expect(report(page)).toContainText("1 checklist item stays, because somebody changed it.");
  expect((await retired(server)).items).toEqual(["Retire Mobile App"]);
  expect(stored(server, id)).toEqual(["mobile-app", "session-cache"]);
});

test.describe("with sign-in", () => {
  test.use({ users: { list: PEOPLE } });

  async function draftAs(server: Server, marks: string[]): Promise<string> {
    const made = await callAs(server, "architect", "POST", "/drafts", { body: { title: "Plan" } });
    expect(made.status, JSON.stringify(made.json)).toBe(200);
    for (const id of marks) {
      const r = await callAs(server, "architect", "PATCH", `/drafts/${made.json.id}`, { body: { deprecated: { id, on: true } } });
      expect(r.status, JSON.stringify(r.json)).toBe(200);
    }
    return made.json.id as string;
  }

  test("a person without draft.edit reads who marked the element, and gets no checkbox and no menu row", async ({ browser, server }) => {
    const id = await draftAs(server, ["database"]);
    await makePartner(server, { permissions: ["open"], cannotSee: [] });
    const p = await openAs(browser, server, "pat");
    await openDraft(p.page, id);
    await expect(pill(p.page, "database")).toHaveText("Deprecated");
    await node(p.page, "database").click();
    const words = p.page.getByTestId("deprecated-field");
    await expect(words).toContainText("Deprecated: it stays for now, but is going away.");
    await expect(words).toContainText(/The mark is kept in this draft only\. Marked .+ by architect\./);
    await expect(field(p.page)).toHaveCount(0);
    await node(p.page, "session-cache").click();
    await expect(p.page.getByTestId("panel-head").or(p.page.getByTestId("object-panel")).first()).toContainText("Session Cache");
    await expect(words).toHaveCount(0);
    await menuOn(p.page, "database");
    await expect(menu(p.page)).toBeVisible();
    await expect(p.page.getByTestId("ctx-deprecated")).toHaveCount(0);
    await p.context.close();
  });

  test("a mark on a hidden part names nothing, and that person's apply is refused without naming it", async ({ browser, server }) => {
    await tagHidden(server);
    await makePartner(server);
    await draftAs(server, [HIDDEN.id]);
    const p = await openAs(browser, server, "pat");
    const answers: string[] = [];
    p.page.on("response", (r) => {
      if (new URL(r.url()).pathname.startsWith("/api/"))
        void r.text().then(
          (t) => answers.push(t),
          () => undefined,
        );
    });
    await p.page.reload();
    await openDiagram(p.page, KEY);
    // The draft is theirs to read and nothing more: it has no title, and no Apply.
    await p.page.locator('[data-testid^="draft-hidden-"]').click();
    await expect(p.page.getByTestId("draft-in-part")).toBeVisible();
    await expect(p.page.getByTestId("draft-plan")).toBeVisible();
    await expect(node(p.page, "database")).toBeVisible();
    await expect(node(p.page, HIDDEN.id)).toHaveCount(0);
    await expect(pills(p.page)).toHaveCount(0);
    await expect(p.page.getByTestId("draft-apply")).toHaveCount(0);
    await node(p.page, "database").click();
    await expect(p.page.getByTestId("field-name")).toHaveValue("Database");
    await expect(p.page.getByTestId("deprecated-field")).toHaveCount(0);

    // Asked for anyway, under the ID their list has, the apply is refused.
    const { drafts } = (await callAs(server, "pat", "GET", "/state")).json;
    const refused = await callAs(server, "pat", "POST", `/drafts/${drafts[0].id}/apply`, { body: {} });
    expect(refused.status).toBeGreaterThanOrEqual(400);
    expect(JSON.stringify(refused.json)).toContain("cannot see");
    expect(JSON.stringify(refused.json)).not.toMatch(/Session Cache|session-cache|Plan/);
    expect(await p.page.content()).not.toMatch(/Session Cache|session-cache/);
    expect(answers.join("\n")).not.toMatch(/Session Cache|session-cache/);
    expect((await callAs(server, "architect", "GET", "/state")).json.drafts).toHaveLength(1);
    await p.context.close();
  });
});

test.describe("read-only", () => {
  test.use({ readOnly: true, sampleDraft: true });

  test("the mark shows as a pill and in words, with no checkbox and no menu row", async ({ page, server }) => {
    const file = draftFile(server, SAMPLE, "draft.json");
    fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, "utf-8")), deprecated: [{ id: "session-cache", at: "2026-12-01T10:00:00.000Z" }] }));
    await page.reload();
    await openDraft(page, SAMPLE);
    await expect(pill(page, "session-cache")).toHaveText("Deprecated");
    await node(page, "session-cache").click();
    await expect(page.getByTestId("deprecated-field")).toContainText("Deprecated: it stays for now, but is going away.");
    await expect(field(page)).toHaveCount(0);
    await menuOn(page, "session-cache");
    await expect(menu(page)).toBeVisible();
    await expect(page.getByTestId("ctx-deprecated")).toHaveCount(0);
  });
});

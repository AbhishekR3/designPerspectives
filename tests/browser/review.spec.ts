/** Design reviews by hand in the browser (Wave 31, REC-05): starting one, answering by keyboard, the unsaved note, comments and follow-ups, acknowledging, a draft's review, the checklist card, read-only views, the ways to the page and the static export. */

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Locator, Page } from "@playwright/test";
import { BANK_DIR, exportAssetsDir, initProject } from "../../src/core/project.js";
import { exportHtml, writeExport } from "../../src/export/exportHtml.js";
import { createApp } from "../../src/server/app.js";
import type { ChecklistItem, ChecklistResponse, CommentList, DesignReviewRequest, DesignReviewResponse, FindingsResponse } from "../../src/shared/types.js";
import { api, confirmDialog, expect, node, openDiagram, plain, type Server, test, waitUntil } from "./fixtures.js";
import { openSite, watch } from "./exportSite.js";

const KEY = "containers-internet-banking-system";
const APP = "api-application";
const BOTTLENECK = "structure/bottleneck";
const OUTSIDE = "security/external-facing";
/** A review of the whole model, or of one container, with dp's own list. */
const PROJECT: DesignReviewRequest = { scope: { type: "project" }, list: true, notes: [], findings: [], rules: [] };
const CONTAINER: DesignReviewRequest = { ...PROJECT, scope: { type: "element", id: APP } };

async function send<T = unknown>(server: Server, method: string, p: string, body?: unknown, draft?: string): Promise<T> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (draft) headers["X-DP-Model"] = `draft:${draft}`;
  const r = await fetch(`${server.url}api${p}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await r.text();
  expect(r.ok, `${method} ${p}: ${text}`).toBe(true);
  return JSON.parse(text) as T;
}

/** The same, without a server: for a server that refuses changes, and for a project that is only exported. */
async function write<T = unknown>(root: string, method: string, p: string, body: unknown): Promise<T> {
  const r = await createApp(root).request(`/api${p}`, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const text = await r.text();
  expect(r.ok, `${method} ${p}: ${text}`).toBe(true);
  return JSON.parse(text) as T;
}

const start = (server: Server, request = PROJECT, draft?: string) => send<DesignReviewResponse>(server, "POST", "/reviews", request, draft);
const checklist = (server: Server) => api(server, "/checklist") as Promise<ChecklistResponse>;
const threads = async (server: Server) => ((await api(server, "/comments")) as CommentList).threads;
const itemOf = async (server: Server, id: string): Promise<ChecklistItem> => (await checklist(server)).items.find((i) => i.id === id)!;
/** The row of one problem of dp's own list. */
const rowId = (review: DesignReviewResponse, key: string) => review.rows.find((r) => r.item.review?.from.id === key)!.item.id;
const rows = (page: Page) => page.locator('[data-testid^="review-row-"]');
const verdict = (page: Page, id: string, v: string) => page.getByTestId(`review-verdict-${id}-${v}`);
const hash = (page: Page) => page.evaluate(() => window.location.hash);
const checklistFolder = (server: Server) => path.join(server.root, "architecture", "checklist");

/** Open the page by an address of it. */
async function openReview(page: Page, p: string, version = ""): Promise<void> {
  await openDiagram(page, "landscape");
  await page.evaluate((to) => (window.location.hash = to), `#/d/landscape?${version}p=${p}`);
  await expect(page.getByTestId("review-page")).toBeVisible();
}

/** Press Tab (or Shift+Tab) until `target` has the focus. */
async function tabTo(page: Page, target: Locator, key: "Tab" | "Shift+Tab" = "Tab"): Promise<void> {
  await expect(target).toBeVisible();
  for (let i = 0; i < 150; i++) {
    if (await target.evaluate((e) => e === document.activeElement)) return;
    await page.keyboard.press(key);
  }
  await expect(target).toBeFocused();
}

test.describe("starting", () => {
  test("from a container's right-click menu: the list is ticked and nothing else, nothing is written before Start, and the review has 12 rows", async ({ page, server }) => {
    await openDiagram(page, KEY);
    await node(page, APP).click({ button: "right" });
    await page.getByRole("menuitem", { name: "Review this design" }).click();
    await expect(page.getByTestId("review-form")).toBeVisible();
    await expect(page.getByTestId("review-scope")).toHaveValue(APP);
    await expect(page.getByTestId("review-pick-list")).toBeChecked();
    for (const part of ["notes", "findings", "rules"]) await expect(page.getByTestId(`review-count-${part}`)).toHaveText(/^0 of \d+ chosen$/);
    await expect(page.getByTestId("review-form").locator('input[type="checkbox"]:checked')).toHaveCount(1);
    await expect(page.getByTestId("review-total")).toHaveText("The review will have 12 rows.");
    expect((await checklist(server)).items).toEqual([]);
    expect(fs.existsSync(checklistFolder(server)) ? fs.readdirSync(checklistFolder(server)) : []).toEqual([]);

    await page.getByTestId("review-start").click();
    await expect(rows(page)).toHaveCount(12);
    await expect(page.getByRole("heading", { level: 1, name: "Review: API Application" })).toBeVisible();
    await expect(page.getByTestId("review-progress-text")).toHaveText("0 of 12 answered");
    const made = await checklist(server);
    expect(made.reviews).toHaveLength(1);
    expect(made.reviews[0]).toMatchObject({ scope: { type: "element", id: APP }, total: 12, answered: 0, where: "here" });
    expect(made.items.filter((i) => i.review)).toHaveLength(12);
    expect(fs.readdirSync(checklistFolder(server)).filter((f) => f.endsWith(".json"))).toHaveLength(12);
    expect(await hash(page)).toContain(`p=review/${made.reviews[0]!.id}`);
  });
});

test.describe("answering", () => {
  test("by keyboard only: two rows, take one back, does not apply and ask again; the progress, the API and a reload agree", async ({ page, server }) => {
    const review = await start(server);
    const first = rowId(review, "no-clear-job");
    const second = rowId(review, "no-owner");
    await page.reload();
    await openReview(page, `review/${review.review.id}`);
    const progress = page.getByTestId("review-progress-text");

    await tabTo(page, verdict(page, first, "present"));
    await page.keyboard.press("ArrowRight");
    await expect(verdict(page, first, "possible")).toBeChecked();
    await expect(verdict(page, first, "possible")).toBeFocused();
    await expect(progress).toHaveText("1 of 12 answered");
    await waitUntil(async () => (await itemOf(server, first)).verdict === "possible");

    await tabTo(page, verdict(page, second, "present"));
    await page.keyboard.press("Space");
    await expect(progress).toHaveText("2 of 12 answered");
    await waitUntil(async () => (await itemOf(server, second)).verdict === "present");
    expect((await checklist(server)).reviews[0]).toMatchObject({ answered: 2, skipped: 0, verdicts: { present: 1, possible: 1 } });

    await page.reload();
    await expect(progress).toHaveText("2 of 12 answered");
    await tabTo(page, page.getByTestId("review-filter-all"));
    await page.keyboard.press("Enter");
    await expect(verdict(page, first, "possible")).toBeChecked();
    await expect(verdict(page, second, "present")).toBeChecked();

    // Take the answer back: the focus goes on to the answers of the row, not to the start of the page.
    await tabTo(page, page.getByTestId(`review-undo-${first}`));
    await page.keyboard.press("Enter");
    await expect(progress).toHaveText("1 of 12 answered");
    await expect(verdict(page, first, "present")).toBeFocused();
    await expect(verdict(page, first, "possible")).not.toBeChecked();
    await waitUntil(async () => (await itemOf(server, first)).status === "open");
    expect((await itemOf(server, first)).verdict).toBeUndefined();

    await tabTo(page, page.getByTestId(`review-skip-${first}`));
    await page.keyboard.press("Enter");
    await expect(progress).toHaveText("1 of 12 answered, 1 does not apply");
    await expect(page.getByTestId(`review-answered-${first}`)).toHaveText("Does not apply");
    await expect(page.getByTestId(`review-answer-${first}`)).toHaveCount(0);
    await waitUntil(async () => (await itemOf(server, first)).status === "skipped");

    await expect(page.getByTestId(`review-ask-${first}`)).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(progress).toHaveText("1 of 12 answered");
    await expect(verdict(page, first, "present")).toBeFocused();
    await waitUntil(async () => (await itemOf(server, first)).status === "open");
  });

  test("a note is saved with Ctrl/Cmd+S; a half-typed one asks before the page or the version changes, and Cancel keeps it", async ({ page, server }) => {
    const review = await start(server);
    const row = rowId(review, "no-owner");
    const draft = (await send<{ id: string }>(server, "POST", "/drafts", { title: "Try a cache" })).id;
    await page.reload();
    await openReview(page, `review/${review.review.id}`);
    const note = page.getByTestId(`review-note-${row}`);
    await note.fill("Ask the platform team.");
    await note.press("ControlOrMeta+s");
    await waitUntil(async () => (await itemOf(server, row)).answer === "Ask the platform team.");
    await expect(page.getByTestId(`review-note-save-${row}`)).toHaveCount(0);

    const typed = "Ask the platform team on Friday.";
    await note.fill(typed);
    const before = await hash(page);
    const dialog = page.getByTestId("dialog");
    const stays = async () => {
      await expect(dialog).toContainText("The note of a row is not saved.");
      await page.getByTestId("dialog-cancel").click();
      await expect(dialog).toHaveCount(0);
      await expect(note).toHaveValue(typed);
      await expect(page.getByTestId("draft-banner")).toHaveCount(0);
      await expect.poll(() => hash(page)).toBe(before);
    };
    await page.getByTestId("review-close").click();
    await stays();
    await page.getByTestId("review-back").click();
    await stays();
    await page.getByTestId(`draft-${draft}`).click();
    await stays();
    await page.goBack();
    await stays();
    expect((await itemOf(server, row)).answer).toBe("Ask the platform team.");

    // Discard goes where it was asked to, and the stored note stays.
    await page.getByTestId(`draft-${draft}`).click();
    await confirmDialog(page);
    await expect(page.getByTestId("draft-banner")).toBeVisible();
    expect((await itemOf(server, row)).answer).toBe("Ask the platform team.");
  });
});

test.describe("comments and follow-ups", () => {
  test("are offered after a verdict other than Not found; cancelling writes nothing; the comment is on the object, and the follow-up is on the checklist and leads back", async ({ page, server }) => {
    const review = await start(server, CONTAINER);
    const row = rowId(review, "no-owner");
    await page.reload();
    await openReview(page, `review/${review.review.id}`);
    const badge = page.getByTestId("checklist-open").locator(".comments-count");
    const toComment = page.getByTestId(`review-comment-${row}`);
    const toFollow = page.getByTestId(`review-follow-up-${row}`);
    await expect(toComment).toHaveCount(0);
    await expect(toFollow).toHaveCount(0);
    await verdict(page, row, "not-found").check();
    await waitUntil(async () => (await itemOf(server, row)).verdict === "not-found");
    await expect(toComment).toHaveCount(0);
    await expect(toFollow).toHaveCount(0);
    await verdict(page, row, "present").check();
    await expect(toComment).toBeVisible();
    await expect(toFollow).toBeVisible();
    // Twelve rows, none of them in the number of the Checklist button.
    await expect(badge).toHaveCount(0);

    const stored = (await checklist(server)).items;
    await toComment.click();
    await expect(page.getByTestId(`review-comment-form-${row}`)).toContainText("API Application");
    await page.getByTestId(`review-comment-form-${row}`).getByRole("button", { name: "Cancel" }).click();
    await expect(page.getByTestId(`review-comment-form-${row}`)).toHaveCount(0);
    await toFollow.click();
    await page.getByTestId(`review-follow-up-cancel-${row}`).click();
    await expect(page.getByTestId(`review-follow-up-form-${row}`)).toHaveCount(0);
    expect(await threads(server)).toEqual([]);
    expect((await checklist(server)).items).toEqual(stored);

    await toComment.click();
    const text = page.getByTestId(`review-comment-new-${row}-text`);
    await expect(text).toHaveValue("A container has no owner.");
    await text.fill("Who owns this API?");
    await text.press("ControlOrMeta+Enter");
    const show = page.getByTestId(`review-thread-${row}`);
    await expect(show).toHaveText("Show the comment");
    await expect(toComment).toHaveCount(0);
    const [thread] = await threads(server);
    expect(thread).toMatchObject({ text: "Who owns this API?", target: { type: "element", id: APP } });
    expect((await itemOf(server, row)).comment).toBe(thread!.id);

    await toFollow.click();
    await page.getByTestId(`review-follow-up-text-${row}`).fill("Name an owner for the API");
    await page.getByTestId(`review-follow-up-text-${row}`).press("ControlOrMeta+Enter");
    await expect(page.getByTestId(`review-task-${row}`)).toHaveText("Follow-up: Name an owner for the API");
    const task = (await checklist(server)).items.find((i) => i.followUpOf === row)!;
    expect(task).toMatchObject({ text: "Name an owner for the API", status: "open", section: "Follow-ups from design reviews" });
    await expect(badge).toHaveText("1");

    await page.getByTestId("review-close").click();
    await page.getByTestId("checklist-open").click();
    const section = page.locator('[data-testid="checklist-section"][data-section="Follow-ups from design reviews"]');
    await expect(section.getByTestId(`checklist-item-${task.id}`)).toContainText("Name an owner for the API");
    await page.getByTestId(`checklist-from-review-${task.id}`).click();
    await expect(page.getByRole("heading", { level: 1, name: "Review: API Application" })).toBeVisible();

    await page.getByTestId("review-filter-all").click();
    await show.click();
    await expect(page.getByTestId("review-page")).toHaveCount(0);
    await expect(page.getByTestId(`thread-${thread!.id}`)).toContainText("Who owns this API?");
  });
});

test.describe("two people on one row", () => {
  /** A review whose row has an answer, open on the page. */
  async function answered(page: Page, server: Server, key: string): Promise<{ row: string; other: string }> {
    const review = await start(server);
    const [row, other] = [rowId(review, key), rowId(review, "unclear-copy")];
    await send(server, "PATCH", `/checklist/${row}`, { verdict: "present" });
    await page.reload();
    await openReview(page, `review/${review.review.id}`);
    await page.getByTestId("review-filter-all").click();
    return { row, other };
  }
  /** Something the person does on another row: the page sees then what changed meanwhile. */
  const look = (page: Page, other: string) => verdict(page, other, "possible").check();

  test("a comment or a follow-up that another person adds first: the typed text stays, and nothing is added twice", async ({ page, server }) => {
    const { row, other } = await answered(page, server, "no-owner");
    await page.getByTestId(`review-comment-${row}`).click();
    const text = page.getByTestId(`review-comment-new-${row}-text`);
    await text.fill("Three paragraphs about the owner.");
    await send(server, "POST", `/checklist/${row}/comment`, { text: "Mine first", kind: "comment" });
    // The page does not know yet: the server refuses, and the text stays.
    await text.press("ControlOrMeta+Enter");
    await expect(page.getByTestId(`review-comment-taken-${row}`)).toContainText("turned into a comment meanwhile");
    await expect(text).toHaveValue("Three paragraphs about the owner.");
    expect(await threads(server)).toHaveLength(1);
    await page.getByTestId(`review-comment-form-${row}`).getByRole("button", { name: "Cancel" }).click();
    await confirmDialog(page);
    await expect(page.getByTestId(`review-comment-form-${row}`)).toHaveCount(0);
    await expect(page.getByTestId(`review-comment-${row}`)).toHaveCount(0);

    await page.getByTestId(`review-follow-up-${row}`).click();
    const task = page.getByTestId(`review-follow-up-text-${row}`);
    await task.fill("Name an owner by Friday");
    const theirs = await send<ChecklistItem>(server, "POST", `/checklist/${row}/follow-up`, { text: "Mine first" });
    await look(page, other);
    await expect(page.getByTestId(`review-follow-up-taken-${row}`)).toBeVisible();
    await expect(task).toHaveValue("Name an owner by Friday");
    // Once the other task is done, this one can be added.
    await send(server, "PATCH", `/checklist/${theirs.id}`, { status: "done" });
    await verdict(page, other, "present").check();
    await expect(page.getByTestId(`review-follow-up-taken-${row}`)).toHaveCount(0);
    await task.press("ControlOrMeta+Enter");
    await expect(page.getByTestId(`review-follow-up-form-${row}`)).toHaveCount(0);
    expect((await checklist(server)).items.filter((i) => i.followUpOf === row).map((i) => [i.text, i.status])).toEqual(
      expect.arrayContaining([
        ["Mine first", "done"],
        ["Name an owner by Friday", "open"],
      ]),
    );
  });

  test("the answer of another person shows when the window has the focus again, also right after an answer of one's own", async ({ page, server }) => {
    const { row, other } = await answered(page, server, "no-owner");
    await look(page, other);
    await expect(page.getByTestId(`review-answered-${other}`)).toContainText("Possible");
    await page.waitForTimeout(500); // what the page asks for after its own answer is in
    await expect(verdict(page, other, "possible")).toBeFocused();
    await send(server, "PATCH", `/checklist/${row}`, { verdict: "not-found" });
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await expect(page.getByTestId(`review-answered-${row}`)).toContainText("Not found");

    // Not while a text is being written.
    await page.getByTestId(`review-note-${other}`).focus();
    await send(server, "PATCH", `/checklist/${row}`, { verdict: "possible" });
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await page.waitForTimeout(500);
    await expect(page.getByTestId(`review-answered-${row}`)).toContainText("Not found");
  });

  test("a review that another person deletes while a note is half typed: the page says so, and the text stays to be copied", async ({ page, server }) => {
    const { row, other } = await answered(page, server, "no-owner");
    const review = (await itemOf(server, row)).review!.id;
    const note = page.getByTestId(`review-note-${row}`);
    await note.fill("A long note");
    await send(server, "DELETE", `/reviews/${review}`);
    await note.press("ControlOrMeta+s");
    const gone = page.getByTestId("review-gone");
    await expect(gone).toContainText("This review was deleted. What you typed is not saved");
    await expect(page.getByTestId(`review-gone-${row}`)).toContainText("so the note cannot be saved. Copy your text");
    await expect(note).toHaveValue("A long note");
    // The page asks again when the window gets the focus: the text is still there.
    await page.getByTestId("review-filter-all").focus();
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await page.waitForTimeout(500);
    await expect(note).toHaveValue("A long note");
    await expect(page.getByTestId(`review-row-${other}`)).toBeVisible();

    // Leaving asks as always, and nothing of the review is left then.
    await page.getByTestId("review-back").click();
    await confirmDialog(page);
    await expect(page.getByTestId("review-none")).toBeVisible();
    await page.goBack();
    await expect(gone).toContainText("There is no review");
    await expect(rows(page)).toHaveCount(0);
  });

  test("a deleted review goes from the page as soon as the text typed in it is given up", async ({ page, server }) => {
    const { row } = await answered(page, server, "no-owner");
    const review = (await itemOf(server, row)).review!.id;
    const note = page.getByTestId(`review-note-${row}`);
    await note.fill("A long note");
    await send(server, "DELETE", `/reviews/${review}`);
    await note.press("ControlOrMeta+s");
    await expect(page.getByTestId(`review-gone-${row}`)).toBeVisible();
    await note.fill("");
    await expect(page.getByTestId("review-gone")).toContainText("There is no review");
    await expect(rows(page)).toHaveCount(0);
  });

  test("a note that another person changes meanwhile is shown, and replaced only after a question", async ({ page, server }) => {
    const { row, other } = await answered(page, server, "no-owner");
    const note = page.getByTestId(`review-note-${row}`);
    await note.fill("My note");
    await send(server, "PATCH", `/checklist/${row}`, { answer: "Checked with the database team." });
    await look(page, other);
    const theirs = page.getByTestId(`review-note-other-${row}`);
    await expect(theirs).toContainText("Checked with the database team.");
    await expect(note).toHaveValue("My note");

    await page.getByTestId(`review-note-save-${row}`).click();
    await expect(page.getByTestId("dialog")).toContainText("Checked with the database team.");
    await page.getByTestId("dialog-cancel").click();
    expect((await itemOf(server, row)).answer).toBe("Checked with the database team.");
    await expect(note).toHaveValue("My note");
    await page.getByTestId(`review-note-save-${row}`).click();
    await confirmDialog(page);
    await waitUntil(async () => (await itemOf(server, row)).answer === "My note");
    await expect(theirs).toHaveCount(0);
    await expect(page.getByTestId("dialog")).toHaveCount(0);
  });

  test("the chosen place of a comment stays when what dP found changes while it is written", async ({ page, server }) => {
    const { row } = await answered(page, server, "no-decision");
    await page.getByTestId(`review-comment-${row}`).click();
    const places = page.getByTestId(`review-comment-on-${row}`);
    const chosen = () => places.evaluate((s: HTMLSelectElement) => s.selectedOptions[0]?.textContent);
    await places.selectOption({ index: 1 });
    const name = await chosen();
    const dp = page.getByTestId(`review-dp-${row}`);
    // The first finding is the one of that place: acknowledged, it goes behind the others.
    await dp.locator('[data-testid^="finding-ack-"]').first().click();
    await page.getByTestId("finding-reason").fill("Settled long ago.");
    await page.getByTestId("finding-save").click();
    await expect(page.getByTestId(`review-dp-said-${row}`)).toContainText("1 of them acknowledged");
    expect(await places.locator("option").nth(1).textContent()).not.toBe(name);
    expect(await chosen()).toBe(name);
    await page.getByTestId(`review-comment-new-${row}-text`).press("ControlOrMeta+Enter");
    await expect(page.getByTestId(`review-thread-${row}`)).toHaveText("Show the comment");
    const [thread] = await threads(server);
    const state = (await api(server, "/state")) as { elements: { id: string; name: string }[] };
    const about = thread!.target;
    expect(about.type).toBe("element");
    expect(state.elements.find((e) => about.type !== "hidden" && e.id === about.id)?.name).toBe(name);
  });
});

test.describe("acknowledging", () => {
  // The demo as it ships, so that no other finding about its records comes beside it.
  test.use({ sampleRecords: true });

  test("the bottleneck finding from its row: the row says it is acknowledged, and the person's answer is not touched", async ({ page, server }) => {
    const found = (await api(server, "/findings")) as FindingsResponse;
    const bottleneck = found.findings.find((f) => f.rule === BOTTLENECK)!;
    // The demo ships it acknowledged: open it first.
    if (bottleneck.acknowledged) await send(server, "POST", "/findings/clear", { finding: bottleneck.id });
    const review = await start(server);
    const row = rowId(review, "single-point");
    await page.reload();
    await openReview(page, `review/${review.review.id}`);
    const dp = page.getByTestId(`review-dp-${row}`);
    await expect(page.getByTestId(`review-dp-said-${row}`)).toHaveText("dP found something: 1 finding.");
    await dp.getByTestId(`finding-ack-${bottleneck.id}`).click();
    await page.getByTestId("finding-reason").fill("The mainframe stays for now.");
    await page.getByTestId("finding-save").click();
    await expect(dp).toHaveAttribute("data-state", "acknowledged");
    await expect(page.getByTestId(`review-dp-said-${row}`)).toHaveText("What dP found here is acknowledged.");
    await expect(dp.getByTestId(`finding-${bottleneck.id}`)).toContainText("The mainframe stays for now.");
    await expect(dp.getByTestId(`finding-ack-${bottleneck.id}`)).toHaveCount(0);
    const after = ((await api(server, "/findings")) as FindingsResponse).findings.find((f) => f.id === bottleneck.id)!;
    expect(after.acknowledged?.reason).toBe("The mainframe stays for now.");
    expect((await itemOf(server, row)).verdict).toBeUndefined();
  });

  test("a rule that is off in the project offers no Acknowledge but Switch the rule on, which opens the Rules page at it", async ({ page, server }) => {
    const review = await start(server);
    const row = rowId(review, "outside-reach");
    await page.reload();
    await openReview(page, `review/${review.review.id}`);
    const dp = page.getByTestId(`review-dp-${row}`);
    await expect(dp).toContainText("is off in this project. It ran for this review only, so what it found cannot be acknowledged.");
    await page.getByTestId(`review-dp-said-${row}`).click();
    await expect(dp.locator("[data-row]").first()).toBeVisible();
    await expect(dp.locator('[data-testid^="finding-ack-"]')).toHaveCount(0);
    await dp.getByRole("button", { name: /^Switch the rule on/ }).click();
    await expect(page.getByTestId("rules-page")).toBeVisible();
    await expect.poll(() => hash(page)).toContain(`p=rules/${OUTSIDE}`);
    await expect(page.locator(`[data-rule-heading="${OUTSIDE}"]`)).toBeFocused();

    // Switched on, the review is asked again and what was found can be acknowledged.
    const rule = page.getByTestId(`rule-on-${OUTSIDE}`);
    await expect(rule).not.toBeChecked();
    await rule.click();
    await expect(rule).toBeChecked();
    await waitUntil(async () => ((await api(server, "/findings")) as FindingsResponse).findings.some((f) => f.rule === OUTSIDE));
    await page.goBack();
    await expect(page.getByTestId("review-page")).toBeVisible();
    const summary = page.getByTestId(`review-dp-said-${row}`);
    await expect(summary).toContainText("dP found something");
    await expect(dp).not.toContainText("is off in this project");
    if ((await dp.locator("details").getAttribute("open")) === null) await summary.click();
    await expect(dp.locator('[data-testid^="finding-ack-"]').first()).toBeVisible();
  });
});

test.describe("a draft's review", () => {
  test("is read-only from main with Open the draft, is answered there, and stays as a record once the draft is discarded", async ({ page, server }) => {
    const draft = (await send<{ id: string }>(server, "POST", "/drafts", { title: "Try a cache" })).id;
    const review = await start(server, PROJECT, draft);
    const row = rowId(review, "no-owner");
    await page.reload();
    await openReview(page, `review/${review.review.id}`);
    const where = page.getByTestId("review-where");
    await expect(where).toContainText("This review is about the draft “Try a cache”.");
    await expect(rows(page)).toHaveCount(12);
    await expect(page.locator('[data-testid^="review-answer-"], [data-testid^="review-note-"], [data-testid^="review-dp-"]')).toHaveCount(0);

    const heading = page.getByRole("heading", { level: 1, name: "Review: " });
    await page.getByRole("button", { name: "Open the draft" }).press("Enter");
    await expect(page.getByTestId("draft-banner")).toContainText("Try a cache");
    await expect(where).toHaveCount(0);
    await expect(heading).toBeFocused();
    await verdict(page, row, "present").check();
    await waitUntil(async () => (await itemOf(server, row)).verdict === "present");

    await page.getByTestId("draft-main").click();
    await expect(where).toContainText("This review is about the draft");
    await send(server, "DELETE", `/drafts/${draft}`);
    await page.reload();
    await expect(where).toContainText("Its draft was applied or discarded. The answers stay as a record.");
    await expect(page.getByTestId("review-open-version")).toHaveCount(0);
    await expect(rows(page)).toHaveCount(12);
    await expect(page.getByTestId(`review-answered-${row}`)).toContainText("Present");
    await expect(page.locator('[data-testid^="review-answer-"], [data-testid^="review-note-"]')).toHaveCount(0);
  });

  test("a review of the main model, looked at from a draft: Open the main model leaves the focus on the heading", async ({ page, server }) => {
    const draft = (await send<{ id: string }>(server, "POST", "/drafts", { title: "Try a cache" })).id;
    const review = await start(server);
    await page.reload();
    await openReview(page, `review/${review.review.id}`, `m=draft:${draft}&`);
    await page.getByRole("button", { name: "Open the main model" }).press("Enter");
    await expect(page.getByTestId("review-where")).toHaveCount(0);
    await expect(page.getByRole("heading", { level: 1, name: "Review: " })).toBeFocused();
  });
});

test.describe("the checklist card", () => {
  test("has one line per review and none of its rows; deleting the review leaves its comment and its follow-up", async ({ page, server }) => {
    const review = await start(server);
    const id = review.review.id;
    const row = rowId(review, "no-owner");
    await send(server, "PATCH", `/checklist/${row}`, { verdict: "present" });
    await send(server, "POST", `/checklist/${row}/comment`, { text: "Who owns this?", kind: "comment" });
    const task = await send<ChecklistItem>(server, "POST", `/checklist/${row}/follow-up`, { text: "Name an owner" });
    await page.reload();
    await openDiagram(page, "landscape");
    await page.getByTestId("checklist-open").click();
    const line = page.getByTestId(`checklist-review-${id}`);
    await expect(line).toContainText("The whole model");
    await expect(line).toContainText("1 of 12 answered");
    await page.getByTestId("checklist-filter-all").click();
    await expect(page.locator('[data-testid^="checklist-item-"]')).toHaveCount(1);
    await expect(page.getByTestId(`checklist-item-${task.id}`)).toBeVisible();
    await expect(page.getByTestId("checklist-list")).not.toContainText("A container has no owner.");

    await page.getByTestId(`checklist-review-open-${id}`).click();
    await expect(page.getByRole("heading", { level: 1, name: "Review: The whole model" })).toBeVisible();
    await page.getByTestId("review-delete").click();
    await page.getByTestId("dialog-cancel").click();
    expect((await checklist(server)).items).toHaveLength(13);
    await page.getByTestId("review-delete").click();
    await confirmDialog(page);
    await expect(page.getByTestId("review-none")).toBeVisible();
    expect((await checklist(server)).items.map((i) => i.id)).toEqual([task.id]);
    expect((await checklist(server)).reviews).toEqual([]);
    expect((await threads(server)).map((t) => t.text)).toEqual(["Who owns this?"]);

    await page.getByTestId("review-close").click();
    if (!(await page.getByTestId("checklist-card").isVisible())) await page.getByTestId("checklist-open").click();
    await expect(line).toHaveCount(0);
    await expect(page.getByTestId(`checklist-item-${task.id}`)).toBeVisible();
    await expect(page.getByTestId(`checklist-from-review-${task.id}`)).toHaveText("From a design review");
  });
});

/** A review with one answered row, a note, a comment made of it and a follow-up, written past the server's own refusals. */
async function answeredReview(root: string): Promise<{ id: string; row: string }> {
  const review = await write<DesignReviewResponse>(root, "POST", "/reviews", PROJECT);
  const row = rowId(review, "no-owner");
  await write(root, "PATCH", `/checklist/${row}`, { verdict: "present", answer: "Nobody said who." });
  return { id: review.review.id, row };
}

/** The page shows the review as text and has no control that changes anything. */
async function expectReadOnly(page: Page, made: { id: string; row: string }, why: string): Promise<void> {
  await expect(page.getByTestId("review-read-only")).toHaveText(why);
  await expect(rows(page)).toHaveCount(12);
  await expect(page.getByTestId(`review-answered-${made.row}`)).toContainText("Present");
  await expect(page.getByTestId(`review-note-text-${made.row}`)).toContainText("Nobody said who.");
  const view = page.getByTestId("review-page");
  await expect(view.locator("input, textarea, select")).toHaveCount(0);
  await expect(view.locator('[data-testid^="finding-ack-"], [data-testid^="finding-clear-"], [data-testid="review-delete"]')).toHaveCount(0);
  await expect(view.getByRole("button", { name: /^(Take the answer back|Does not apply|Ask again|Turn into a comment|Follow up|Switch the rule on|Start a review|Delete)/ })).toHaveCount(0);

  await page.getByTestId("review-back").click();
  await expect(page.getByTestId(`review-open-${made.id}`)).toBeVisible();
  await expect(page.getByTestId("review-new")).toHaveCount(0);
  await page.evaluate(() => (window.location.hash = window.location.hash.replace("p=review", "p=review/new")));
  // Who may run BMO can still ask it here (Wave 11): the form starts no review.
  await expect(page.getByRole("heading", { level: 1, name: "Ask BMO about a part" })).toBeVisible();
  await expect(page.getByTestId("review-ask-bmo")).toBeVisible();
  await expect(page.getByTestId("review-start")).toHaveCount(0);
  // It asks about problems and decisions. Findings and rules are for the rows of a started review.
  await expect(page.locator(".dreview-part h2")).toHaveText(["Design review list", "Reference notes", "Decisions"]);
}

test.describe("a read-only server", () => {
  test.use({ readOnly: true });

  test("shows a review and the card's line as text", async ({ page, server }) => {
    const made = await answeredReview(server.root);
    await page.reload();
    await openDiagram(page, "landscape");
    await page.getByTestId("checklist-open").click();
    await expect(page.getByTestId(`checklist-review-${made.id}`)).toContainText("1 of 12 answered");
    await expect(page.getByTestId("checklist-review-new")).toHaveCount(0);
    await expect(page.getByTestId("checklist-readonly")).toHaveText("This server is read-only, so the checklist can only be read.");
    await page.getByTestId(`checklist-review-open-${made.id}`).click();
    await expectReadOnly(page, made, "This server is read-only, so reviews can only be read.");
  });
});

test.describe("an older version from git", () => {
  test("shows a review as text", async ({ page, server }) => {
    const made = await answeredReview(server.root);
    const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...args], { cwd: server.root, stdio: "ignore" });
    git("init", "-q", "-b", "main");
    git("add", "architecture", "sample_code");
    git("commit", "-q", "-m", "first");
    await page.reload();
    await openDiagram(page, "landscape");
    await page.getByTestId("git-ref").selectOption("main");
    await page.getByTestId("git-open").click();
    await expect(page.getByTestId("version-strip")).toContainText("read-only");
    await page.getByTestId("checklist-open").click();
    await expect(page.getByTestId("checklist-review-new")).toHaveCount(0);
    await page.getByTestId(`checklist-review-open-${made.id}`).click();
    await expectReadOnly(page, made, "This is an earlier version from git, so reviews can only be read.");
  });
});

test.describe("the ways to the page", () => {
  test("the search and the Findings page lead to it", async ({ page }) => {
    await openDiagram(page, "landscape");
    await page.getByTestId("search").click();
    await page.getByTestId("search-input").fill("design review");
    await page.getByTestId("result-page-review").click();
    await expect(page.getByRole("heading", { level: 1, name: "Design reviews" })).toBeVisible();
    await page.getByTestId("review-close").click();
    await page.getByTestId("findings-btn").click();
    await page.getByRole("button", { name: "Review a design" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Design reviews" })).toBeVisible();
  });

  test("closing it with Escape or going back gives the focus to the Checklist button", async ({ page }) => {
    await openDiagram(page, "landscape");
    const button = page.getByTestId("checklist-open");
    const open = async () => {
      if (!(await page.getByTestId("checklist-card").isVisible())) await button.press("Enter");
      await page.getByTestId("checklist-review-new").press("Enter");
      await expect(page.getByRole("heading", { level: 1, name: "Start a review" })).toBeFocused();
    };
    await open();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("review-page")).toHaveCount(0);
    await expect(button).toBeFocused();
    await open();
    await page.goBack();
    await expect(page.getByTestId("review-page")).toHaveCount(0);
    await expect(button).toBeFocused();
  });

  test("its address opens one review directly", async ({ page, server }) => {
    const review = await start(server, CONTAINER);
    await page.goto(`${server.url}#/d/landscape?p=review/${review.review.id}`);
    await page.reload();
    await expect(page.getByRole("heading", { level: 1, name: "Review: API Application" })).toBeVisible();
    await expect(rows(page)).toHaveCount(12);
  });
});

plain.describe("a static export with the checklist", () => {
  plain("lists a review's rows with verdict and note on the card, and has no Review page in the search, the menu or an address", async ({ page }) => {
    plain.skip(!exportAssetsDir(), "The export UI is not built (static-export/)");
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dp-e2e-review-export-"));
    try {
      const root = path.join(dir, "project");
      initProject(root, { demo: true, from: BANK_DIR });
      fs.rmSync(path.join(root, "architecture", "drafts"), { recursive: true, force: true });
      const made = await answeredReview(root);
      const out = path.join(dir, "site");
      const result = await exportHtml({ root, out, date: "2026-12-01", with: ["checklist"] });
      writeExport(result.outDir, result.files);
      const site = { url: `file://${out}/index.html`, project: result.report.project, out };
      const seen = watch(page);

      await openSite(page, site);
      await openDiagram(page, KEY);
      await page.getByTestId("checklist-open").click();
      const line = page.getByTestId(`checklist-review-${made.id}`);
      await expect(line).toContainText("1 of 12 answered");
      await line.locator("summary").click();
      await expect(line.locator('[data-testid^="checklist-review-row-"]')).toHaveCount(12);
      const row = page.getByTestId(`checklist-review-row-${made.row}`);
      await expect(row).toContainText("A container has no owner.");
      await expect(row).toContainText("Present");
      await expect(row).toContainText("Nobody said who.");
      await expect(line.getByRole("button")).toHaveCount(0);
      await expect(line.locator("input, textarea, select")).toHaveCount(0);
      await expect(page.getByTestId("checklist-review-new")).toHaveCount(0);
      await expect(page.getByTestId("checklist-readonly")).toHaveText("This is a read-only snapshot, so the checklist can only be read.");
      await page.getByTestId("checklist-close").click();

      await node(page, APP).click({ button: "right" });
      await expect(page.getByTestId("context-menu")).toBeVisible();
      await expect(page.getByTestId("ctx-review")).toHaveCount(0);
      await page.keyboard.press("Escape");
      await page.getByTestId("search").click();
      await page.getByTestId("search-input").fill("design review");
      await expect(page.getByTestId("result-page-review")).toHaveCount(0);
      await page.keyboard.press("Escape");
      await page.evaluate((id) => (window.location.hash = `#/d/landscape?p=review/${id}`), made.id);
      await expect(page.getByTestId("breadcrumb")).toBeVisible();
      await expect(page.getByTestId("review-page")).toHaveCount(0);
      expect(seen.bad).toEqual([]);
      expect(seen.errors).toEqual([]);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

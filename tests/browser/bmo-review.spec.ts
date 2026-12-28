/** BMO's reviews in the browser (Wave 11, COD-18), with a fake backend: asking from the form and from a started review, taking an answer over, keeping a row on the checklist or as a comment, and a whole-model review asked part by part. */

import type { Page } from "@playwright/test";
import { reviewAnswer } from "../../src/assistant/fakeBackend.js";
import type { ChecklistResponse, CommentList, DesignReviewRequest, DesignReviewResponse } from "../../src/shared/types.js";
import { api, confirmDialog, expect, openDiagram, test, waitUntil, type Server } from "./fixtures.js";

const APP = "api-application";
const BANKING = "internet-banking-system";

const cite = (ref: string) => [{ kind: "model" as const, ref }];
/** The loop dp has acknowledged, called absent; a problem dp found nothing of, called present; the rest is not answered. */
const ANSWER = reviewAnswer([
  { entry: "list:loop", verdict: "not-found" },
  {
    entry: "list:chatty-pair",
    verdict: "present",
    statements: [
      { text: "The API Application calls the Database for every request.", cites: cite(APP) },
      { text: "A change of the tables changes the API Application.", cites: cite(APP) },
      { text: "The two are released together.", cites: cite(APP) },
    ],
    remedy: { text: "Give the data one owner and one way in.", cites: cite(APP) },
  },
  { entry: "list:shared-store", verdict: "possible", statements: [{ text: "Nothing shows who else writes there." }] },
]);

test.use({ sampleRecords: true, bmoFake: { answers: { "antipattern-review": ANSWER } } });

async function open(page: Page, p: string): Promise<void> {
  await openDiagram(page, "landscape");
  await page.evaluate((to) => (window.location.hash = to), `#/d/landscape?p=${p}`);
  await expect(page.getByTestId("review-page")).toBeVisible();
}

async function start(server: Server, scope: DesignReviewRequest["scope"]): Promise<DesignReviewResponse> {
  const body: DesignReviewRequest = { scope, list: true, notes: [], findings: [], rules: [] };
  const r = await fetch(`${server.url}api/reviews`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  expect(r.ok).toBe(true);
  return (await r.json()) as DesignReviewResponse;
}

const rowId = (review: DesignReviewResponse, key: string) => review.rows.find((r) => r.item.review?.from.id === key)!.item.id;

/** The request is shown, sent, and answered. */
async function send(page: Page): Promise<void> {
  await expect(page.getByTestId("bmo-preview")).toBeVisible();
  await page.getByTestId("bmo-send").click();
  await expect(page.getByTestId("bmo-review")).toBeVisible();
}

async function askFromForm(page: Page): Promise<void> {
  await open(page, `review/new/${APP}`);
  await page.getByTestId("review-none-notes").click();
  await page.getByTestId("review-ask-bmo").click();
  await send(page);
}

const sheetRow = (page: Page, key: string) => page.locator(`[data-testid="bmo-review-row"][data-from="list:${key}"]`);

test("asking from the form shows each row beside dp's own word, and keeps nothing on the checklist", async ({ page, server }) => {
  await askFromForm(page);
  await expect(page.getByTestId("bmo-review-about")).toHaveText("About API Application, main model");
  await expect(page.getByTestId("bmo-review-saved")).toHaveText("Not saved anywhere: copy it or add single rows.");
  await expect(page.getByTestId("bmo-review-counts")).toHaveText("1 present or possible, 1 not found, 1 without a citation dp could check, 9 no answer");
  await expect(sheetRow(page, "chatty-pair").getByTestId("bmo-review-verdict")).toHaveText("BMO says: Present");
  await expect(sheetRow(page, "chatty-pair").getByTestId("bmo-review-dp")).toContainText("dp's own check: dp looked and found nothing.");
  await expect(sheetRow(page, "chatty-pair").getByTestId("bmo-review-apart")).toHaveText('dp\'s own check found nothing here; BMO says "Present".');
  await expect(sheetRow(page, "chatty-pair").getByTestId("bmo-review-remedy")).toContainText("Give the data one owner");
  await expect(sheetRow(page, "loop").getByTestId("bmo-review-apart")).toContainText("which is acknowledged");
  await expect(sheetRow(page, "shared-store").getByTestId("bmo-review-problem")).toHaveText("No citation dp could check.");
  await expect(sheetRow(page, "shared-store").getByTestId("bmo-review-add")).toHaveCount(0);
  await expect(sheetRow(page, "no-owner").getByTestId("bmo-review-verdict")).toHaveText("BMO says: No answer");
  expect(((await api(server, "/checklist")) as ChecklistResponse).items.filter((i) => i.review)).toEqual([]);
});

test("a row is added to the checklist as BMO's, and another time as a comment", async ({ page, server }) => {
  await askFromForm(page);
  const row = sheetRow(page, "chatty-pair");
  await row.getByTestId("bmo-review-add").click();
  await expect(row.getByTestId("bmo-review-add-text")).toBeFocused();
  await expect(row.getByTestId("bmo-review-add-text")).toHaveValue(/What BMO would do: Give the data one owner/);
  await row.getByTestId("bmo-review-add-save").click();
  await expect(row.getByTestId("bmo-review-added")).toBeFocused();
  const items = await waitUntil(async () => {
    const found = ((await api(server, "/checklist")) as ChecklistResponse).items.filter((i) => i.source === "bmo");
    return found.length ? found : null;
  });
  expect(items).toMatchObject([{ kind: "task", source: "bmo", target: { type: "element", id: APP } }]);

  await row.getByTestId("bmo-review-comment").click();
  await expect(row.getByTestId("bmo-review-comment-new-text")).toHaveValue(/^BMO suggested: /);
  await row.getByTestId("bmo-review-comment-new").getByRole("button", { name: "Add the comment" }).click();
  await expect(row.getByTestId("bmo-review-commented")).toContainText("API Application");
  const threads = ((await api(server, "/comments")) as CommentList).threads;
  expect(threads.map((t) => t.target)).toContainEqual({ type: "element", id: APP });
});

test("a started review shows BMO's answer on its rows, and one is used as the person's own with an edited note", async ({ page, server }) => {
  const review = await start(server, { type: "element", id: APP });
  const id = rowId(review, "chatty-pair");
  await open(page, `review/${review.review.id}`);
  await page.getByTestId("review-ask-bmo").click();
  await expect(page.getByTestId("review-bmo-panel")).toContainText("Your answers and notes are not sent.");
  await expect(page.getByTestId("review-bmo-count")).toHaveText("Asks about 12 rows that BMO has not answered for this part.");
  await page.getByTestId("review-bmo-send").click();
  await send(page);
  await page.getByTestId("bmo-close").click();
  const row = page.getByTestId(`review-row-${id}`);
  await expect(row.getByTestId("bmo-review-verdict")).toHaveText("BMO says: Present");
  await expect(page.getByTestId("review-bmo-kept")).toHaveText("BMO's answers are gone when you reload the page.");
  await row.getByTestId("bmo-review-use").click();
  await expect(page.getByTestId(`review-use-verdict-${id}-present`)).toBeChecked();
  const note = page.getByTestId(`review-use-note-${id}`);
  await expect(note).toHaveValue(/^The API Application calls the Database/);
  await note.fill("Seen in the code review.");
  await page.getByTestId(`review-use-save-${id}`).click();
  await expect(page.getByTestId(`review-use-form-${id}`)).toHaveCount(0);
  await expect(page.getByTestId("review-said")).toHaveText("Saved as your answer: Present.");
  await expect(row.locator(".dreview-text")).toBeFocused();
  const stored = ((await api(server, "/checklist")) as ChecklistResponse).items.find((i) => i.id === id)!;
  expect([stored.verdict, stored.answer]).toEqual(["present", "Seen in the code review."]);
});

test("a review of the whole model is asked part by part, and each answer says its part", async ({ page, server }) => {
  const review = await start(server, { type: "project" });
  const id = rowId(review, "chatty-pair");
  await open(page, `review/${review.review.id}`);
  const parts = [`element:${BANKING}`, `element:${APP}`, "diagram:containers-internet-banking-system"];
  for (const part of parts) {
    if (part === parts[0]) await page.getByTestId("review-ask-bmo").click();
    await page.getByTestId("review-bmo-part").selectOption(part);
    await page.getByTestId("review-bmo-send").click();
    await send(page);
    await page.getByTestId("bmo-close").click();
  }
  const row = page.getByTestId(`review-row-${id}`);
  await expect(row.getByTestId("bmo-review-row")).toHaveCount(3);
  await expect(row.getByTestId("bmo-review-row").nth(1).getByTestId("bmo-review-verdict")).toHaveText("BMO, about API Application: Present");
  await expect(row.getByTestId("bmo-review-row").nth(2).getByTestId("bmo-review-verdict")).toHaveText("BMO, about Internet Banking System — containers: Present");
  await expect(page.getByTestId("review-bmo-asked").locator("summary")).toContainText("Asked: 3 parts.");
  await expect(page.getByTestId("review-bmo-part").locator("option", { hasText: "(asked)" })).toHaveCount(3);
  // The note of an answer that is taken over names its part.
  await row.getByTestId("bmo-review-use").nth(2).click();
  await expect(page.getByTestId(`review-use-note-${id}`)).toHaveValue(/^Internet Banking System — containers: /);
});

test("the BMO menu opens the form for the diagram, which only BMO can be asked about; the Rules page opens it too", async ({ page }) => {
  await openDiagram(page, "containers-internet-banking-system");
  await page.getByTestId("bmo-menu").click();
  await page.getByTestId("bmo-review-diagram").click();
  await expect(page.getByTestId("review-scope")).toHaveValue("bmo:diagram");
  await expect(page.getByTestId("review-start")).toHaveAttribute("aria-disabled", "true");
  await expect(page.getByTestId("review-total")).toHaveText("A review on the checklist is about the whole model, a software system or a container.");
  await expect(page.getByTestId("review-part-rules")).toHaveCount(0);
  await page.getByTestId("review-none-notes").click();
  // By keyboard from here: the button, the request, Send.
  await page.getByTestId("review-ask-bmo").focus();
  await page.keyboard.press("Enter");
  await send(page);
  await expect(page.getByTestId("bmo-review-about")).toContainText("Internet Banking System");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("review-ask-bmo")).toBeFocused();

  await page.evaluate(() => (window.location.hash = "#/d/containers-internet-banking-system?p=rules"));
  await page.getByTestId("rules-ask-bmo").click();
  await expect(page.getByTestId("review-scope")).toHaveValue("");
  await expect(page.getByTestId("review-ask-bmo")).toHaveAttribute("aria-disabled", "true");
  await expect(page.getByTestId("review-ask-why")).toHaveText("BMO looks at one part at a time: choose a system, a container or the diagram.");
});

test("Escape in a row's small form cancels it, and a chip asks before it takes typed text away", async ({ page }) => {
  await askFromForm(page);
  const row = sheetRow(page, "chatty-pair");
  await row.getByTestId("bmo-review-add").click();
  await page.keyboard.press("Escape");
  await expect(row.getByTestId("bmo-review-add")).toBeFocused();
  await expect(page.getByTestId("bmo-sheet")).toBeVisible();

  await row.getByTestId("bmo-review-add").click();
  await row.getByTestId("bmo-review-add-text").fill("My own task");
  await page.keyboard.press("Escape");
  await page.getByTestId("dialog").getByRole("button", { name: "Cancel" }).click();
  await expect(row.getByTestId("bmo-review-add-text")).toHaveValue("My own task");
  await row.getByTestId("bmo-cite").first().click();
  await page.getByTestId("dialog").getByRole("button", { name: "Cancel" }).click();
  await expect(row.getByTestId("bmo-review-add-text")).toHaveValue("My own task");
  await row.getByTestId("bmo-cite").first().click();
  await expect(page.getByTestId("dialog")).toContainText("What you typed here is not added yet. BMO's answer is not saved anywhere, and it is gone too.");
  await confirmDialog(page);
  await expect(page.getByTestId("bmo-sheet")).toHaveCount(0);
});

test("a chip asks before it closes an answer that nothing keeps, and closing the window or a started review does not", async ({ page, server }) => {
  await askFromForm(page);
  const chip = sheetRow(page, "chatty-pair").getByTestId("bmo-cite").first();
  await chip.click();
  const dialog = page.getByTestId("dialog");
  await expect(dialog).toContainText("BMO's answer is not saved anywhere: it is gone when you go to API Application.");
  await dialog.getByRole("button", { name: "Stay" }).click();
  await expect(chip).toBeFocused();
  await expect(page.getByTestId("bmo-review")).toBeVisible();
  await chip.click();
  await dialog.getByRole("button", { name: "Go" }).click();
  await expect(page.getByTestId("bmo-sheet")).toHaveCount(0);
  await expect(page.getByTestId("object-panel")).toBeVisible();

  await askFromForm(page);
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("bmo-sheet")).toHaveCount(0);
  await expect(dialog).toHaveCount(0);

  // The answer stays beside the rows of a started review.
  const review = await start(server, { type: "element", id: APP });
  await open(page, `review/${review.review.id}`);
  await page.getByTestId("review-ask-bmo").click();
  await page.getByTestId("review-bmo-send").click();
  await send(page);
  await chip.click();
  await expect(page.getByTestId("bmo-sheet")).toHaveCount(0);
  await expect(dialog).toHaveCount(0);
});

test("typed text is not lost: the other action waits, Cancel and Escape ask, and Ctrl/Cmd+S says what to press", async ({ page }) => {
  await askFromForm(page);
  const row = sheetRow(page, "chatty-pair");
  await row.getByTestId("bmo-review-comment").click();
  await expect(row.getByTestId("bmo-review-add")).toHaveCount(0);
  const text = row.getByTestId("bmo-review-comment-new-text");
  await text.fill("My own words");
  await page.keyboard.press("ControlOrMeta+s");
  await expect(page.getByText("What you typed here is not added yet. Press “Add the comment”.")).toBeVisible();
  await text.press("Escape");
  await page.getByTestId("dialog").getByRole("button", { name: "Cancel" }).click();
  await expect(text).toHaveValue("My own words");
  await row.getByTestId("bmo-review-comment-new").getByRole("button", { name: "Cancel" }).click();
  await confirmDialog(page);
  await expect(row.getByTestId("bmo-review-comment")).toBeFocused();
  // Nothing is unsaved any more: the sheet closes without a question.
  await page.getByTestId("bmo-close").click();
  await expect(page.getByTestId("bmo-sheet")).toHaveCount(0);
});

async function askInReview(page: Page, server: Server): Promise<{ review: DesignReviewResponse; id: string }> {
  const review = await start(server, { type: "element", id: APP });
  await open(page, `review/${review.review.id}`);
  await page.getByTestId("review-ask-bmo").click();
  await page.getByTestId("review-bmo-send").click();
  await send(page);
  await page.getByTestId("bmo-close").click();
  return { review, id: rowId(review, "chatty-pair") };
}

test("while BMO's answer is used the row's own answer is put away, and a typed note stays", async ({ page, server }) => {
  const { id } = await askInReview(page, server);
  const row = page.getByTestId(`review-row-${id}`);
  await row.getByTestId(`review-note-${id}`).fill("Half a sentence");
  await row.getByTestId("bmo-review-use").click();
  await expect(row.getByTestId(`review-answer-${id}`)).toBeHidden();
  await expect(row.getByTestId(`review-note-${id}`)).toBeHidden();
  await expect(row.getByTestId(`review-use-typed-${id}`)).toContainText("Half a sentence");
  await page.getByTestId(`review-use-save-${id}`).click();
  await expect(row.getByTestId(`review-note-${id}`)).toHaveValue("Half a sentence");
  await expect(row.getByTestId(`review-note-other-${id}`)).toContainText("You saved a note with BMO's answer");
});

test("a change meanwhile: the line about the model, a row answered by someone else and a deleted review", async ({ page, server }) => {
  const { review, id } = await askInReview(page, server);
  const row = page.getByTestId(`review-row-${id}`);
  await row.getByTestId("bmo-review-use").click();
  await page.getByTestId(`review-use-note-${id}`).fill("Mine");
  const headers = { "Content-Type": "application/json" };
  await fetch(`${server.url}api/checklist/${id}`, { method: "PATCH", headers, body: JSON.stringify({ verdict: "cannot-tell" }) });
  await fetch(`${server.url}api/elements/${APP}`, { method: "PATCH", headers, body: JSON.stringify({ description: "Changed by someone else." }) });
  // The window looks for changes when it gets the focus back, and not while the person types.
  const comeBack = async () => {
    await page.getByRole("heading", { level: 1 }).first().click();
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  };
  await comeBack();
  await expect(row.getByTestId("bmo-review-stale")).toHaveText("The model has changed since this answer.");
  await expect(row.getByTestId(`review-use-replaces-${id}`)).toContainText("Can't tell");
  await page.getByTestId(`review-use-save-${id}`).click();
  await expect(page.getByTestId("dialog")).toContainText("changed this row while this form was open");
  await page.getByTestId("dialog").getByRole("button", { name: "Cancel" }).click();

  await fetch(`${server.url}api/reviews/${review.review.id}`, { method: "DELETE", headers });
  await comeBack();
  await expect(row.getByTestId(`review-gone-${id}`)).toBeVisible();
  await expect(page.getByTestId(`review-use-note-${id}`)).toHaveValue("Mine");
});

test("BMO's answers stay when another page was open, and are gone after a reload", async ({ page, server }) => {
  const { review, id } = await askInReview(page, server);
  const here = `#/d/landscape?p=review/${review.review.id}`;
  await page.evaluate(() => (window.location.hash = "#/history"));
  await expect(page.getByTestId("review-page")).toHaveCount(0);
  await page.evaluate((to) => (window.location.hash = to), here);
  await expect(page.getByTestId(`review-row-${id}`).getByTestId("bmo-review-verdict")).toHaveText("BMO says: Present");
  await page.reload();
  await expect(page.getByTestId(`review-row-${id}`)).toBeVisible();
  await expect(page.getByTestId("bmo-review-verdict")).toHaveCount(0);
});

test("an answer belongs to the version it was asked in, also when another one is on screen as it comes", async ({ page, server }) => {
  const headers = { "Content-Type": "application/json" };
  const draft = (await (await fetch(`${server.url}api/drafts`, { method: "POST", headers, body: JSON.stringify({ title: "Split it" }) })).json()) as { id: string };
  const body: DesignReviewRequest = { scope: { type: "element", id: APP }, list: true, notes: [], findings: [], rules: [] };
  const made = await fetch(`${server.url}api/reviews`, { method: "POST", headers: { ...headers, "X-DP-Model": `draft:${draft.id}` }, body: JSON.stringify(body) });
  const review = (await made.json()) as DesignReviewResponse;
  const id = rowId(review, "chatty-pair");
  await openDiagram(page, "landscape");
  const inDraft = `#/d/landscape?m=draft:${draft.id}&p=review/${review.review.id}`;
  await page.evaluate((to) => (window.location.hash = to), inDraft);
  await page.getByTestId("review-ask-bmo").click();
  await page.getByTestId("review-bmo-send").click();
  await expect(page.getByTestId("bmo-preview")).toBeVisible();
  // The answer waits until the browser's Back has shown the main model.
  let go = () => {};
  const waiting = new Promise<void>((r) => (go = r));
  await page.route("**/api/bmo/run", async (route) => {
    await waiting;
    await route.continue();
  });
  await page.getByTestId("bmo-send").click();
  await page.goBack();
  await expect.poll(() => page.evaluate(() => window.location.hash)).not.toContain("draft:");
  go();
  await expect(page.getByTestId("bmo-review-elsewhere")).toContainText("Another version is on screen.");
  await page.getByTestId("bmo-close").click();
  await page.evaluate((to) => (window.location.hash = to), inDraft);
  await expect(page.getByTestId(`review-row-${id}`).getByTestId("bmo-review-verdict")).toHaveText("BMO says: Present");
});

test.describe("Back from what an answer cites", () => {
  let decision = "";
  const answer = (): string =>
    reviewAnswer([
      {
        entry: "list:chatty-pair",
        verdict: "present",
        statements: [
          { text: "The API Application calls the Database for every request.", cites: cite(APP) },
          { text: "It was decided so.", cites: [{ kind: "decision", ref: decision }] },
          { text: "The Database keeps everything.", cites: cite("database") },
        ],
      },
    ]);
  test.use({ bmoFake: { answers: { "antipattern-review": answer } } });

  test("leads to that row of the review again, whether the chip opened a decision or a box of the diagram", async ({ page, server }) => {
    const headers = { "Content-Type": "application/json" };
    const body = { title: "One store for all", context: "Why not.", decision: "Yes.", status: "accepted", affects: [APP] };
    decision = ((await (await fetch(`${server.url}api/decisions`, { method: "POST", headers, body: JSON.stringify(body) })).json()) as { id: string }).id;
    const review = await start(server, { type: "element", id: APP });
    const id = rowId(review, "chatty-pair");
    await openDiagram(page, `containers-${BANKING}`);
    await page.evaluate((to) => (window.location.hash = to), `#/d/containers-${BANKING}?p=review/${review.review.id}`);
    await page.getByTestId("review-ask-bmo").click();
    await page.getByTestId("review-bmo-send").click();
    await send(page);
    await page.getByTestId("bmo-close").click();
    const row = page.getByTestId(`review-row-${id}`);
    const isBack = async () => {
      await expect(page).toHaveURL(new RegExp(`p=review/${review.review.id}`));
      await expect(row.getByRole("heading").first()).toBeFocused();
      await expect(row.getByRole("heading").first()).toBeInViewport();
    };

    await row
      .getByTestId("bmo-cite")
      .filter({ hasText: `[decision ${decision}]` })
      .click();
    await expect(page).toHaveURL(new RegExp(`p=decisions/${decision}`));
    await page.goBack();
    await isBack();

    // The API Application is on the diagram under the page. The row has an answer by then, and other rows are open.
    await row.getByTestId(`review-verdict-${id}-present`).click();
    await expect(page.getByTestId("review-said")).toContainText("Saved");
    await row
      .getByTestId("bmo-cite")
      .filter({ hasText: `[model: ${APP}]` })
      .click();
    await expect(page.getByTestId("review-page")).toHaveCount(0);
    await expect(page.getByTestId("field-name")).toHaveValue("API Application");
    await page.goBack();
    await isBack();

    // A part that is gone meanwhile is said to be, and the review stays.
    expect((await fetch(`${server.url}api/elements/database`, { method: "DELETE" })).ok).toBe(true);
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await expect(page.getByTestId("node-database")).toHaveCount(0);
    await row.getByText("1 more reason").click();
    await row.getByTestId("bmo-cite").filter({ hasText: "[model: database]" }).click();
    await expect(page.locator(".toast-layer")).toContainText("This part is not in the version you are looking at.");
    await expect(page).toHaveURL(new RegExp(`p=review/${review.review.id}`));
    // One entry for the page, not two.
    await page.goBack();
    await expect(page.getByTestId("review-page")).toHaveCount(0);
  });
});

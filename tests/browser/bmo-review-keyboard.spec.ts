/** BMO's reviews with the keyboard only (Wave 11, COD-18): from a box to the form, a review, BMO's answer used as one's own, and a proposed star accepted. */

import type { Locator, Page } from "@playwright/test";
import { ratingsAnswer, reviewAnswer } from "../../src/assistant/fakeBackend.js";
import type { ChecklistResponse } from "../../src/shared/types.js";
import { send, storedRow } from "./characteristicsHelpers.js";
import { api, expect, node, openDiagram, test } from "./fixtures.js";

const APP = "api-application";
const KEY = "containers-internet-banking-system";
const cite = [{ kind: "model" as const, ref: APP }];

const ANSWER = reviewAnswer([{ entry: "list:chatty-pair", verdict: "present", statements: [{ text: "The API Application calls the Database for every request.", cites: cite }] }]);
const RATINGS = ratingsAnswer([{ name: "Performance", current: 3.5, needed: 4.25, statements: [{ text: "The API Application waits for the mainframe.", cites: cite }] }]);

test.use({ sampleRecords: true, bmoFake: { answers: { "antipattern-review": ANSWER, "propose-ratings": RATINGS } } });

/** Press Tab until the control has the focus: it is in the tab order, with a ring a person can see. */
async function tabTo(page: Page, to: Locator, back = false): Promise<void> {
  await expect(to).toBeVisible();
  for (let i = 0; i < 250; i++) {
    if (await to.evaluate((el) => el === document.activeElement)) return;
    await page.keyboard.press(back ? "Shift+Tab" : "Tab");
  }
  await expect(to).toBeFocused();
}

async function enter(page: Page, to: Locator): Promise<void> {
  await tabTo(page, to);
  await page.keyboard.press("Enter");
}

/** The request is shown with the focus above Send; Send is pressed, and the answer is said. */
async function sendRequest(page: Page): Promise<void> {
  await expect(page.getByTestId("bmo-preview")).toBeVisible();
  await enter(page, page.getByTestId("bmo-send"));
  await expect(page.getByTestId("bmo-review")).toBeVisible();
  await expect(page.getByTestId("bmo-review-said")).toContainText("BMO answered");
}

test("from a box to a review, and BMO's answer used as one's own", async ({ page, server }) => {
  await openDiagram(page, KEY);
  await tabTo(page, page.locator(".react-flow__node", { has: node(page, APP) }));
  // Enter selects the box; Shift+F10 opens its menu, whose arrow keys move a highlight.
  await page.keyboard.press("Enter");
  await page.keyboard.press("Shift+F10");
  const item = page.getByTestId("ctx-review-bmo");
  await expect(item).toBeVisible();
  for (let i = 0; i < 20 && !(await item.evaluate((el) => el.classList.contains("on"))); i++) await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("review-scope")).toHaveValue(APP);
  await expect(page.getByRole("heading", { level: 1, name: "Start a review" })).toBeFocused();

  await enter(page, page.getByTestId("review-none-notes"));
  await enter(page, page.getByTestId("review-start"));
  await expect(page.getByRole("heading", { level: 1, name: /^Review:/ })).toBeFocused();

  const ask = page.getByTestId("review-ask-bmo");
  await enter(page, ask);
  const panel = page.getByTestId("review-bmo-panel");
  await expect(panel).toBeFocused();
  // Escape closes the panel and not the page, also from the button that opened it.
  await tabTo(page, ask, true);
  await page.keyboard.press("Escape");
  await expect(panel).toHaveCount(0);
  await expect(page.getByTestId("review-page")).toBeVisible();
  await page.keyboard.press("Enter");

  const look = page.getByTestId("review-bmo-send");
  await enter(page, look);
  await sendRequest(page);
  await page.keyboard.press("Escape");
  await expect(look).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(ask).toBeFocused();

  const row = page.locator('[data-testid^="review-row-"]', { has: page.getByTestId("bmo-review-use") });
  const id = (await row.getAttribute("data-review-row"))!;
  const use = row.getByTestId("bmo-review-use");
  await enter(page, use);
  const present = page.getByTestId(`review-use-verdict-${id}-present`);
  await expect(present).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(use).toBeFocused();

  await page.keyboard.press("Enter");
  await expect(present).toBeFocused();
  await tabTo(page, page.getByTestId(`review-use-note-${id}`));
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("Seen in the code.");
  await enter(page, page.getByTestId(`review-use-save-${id}`));
  await expect(page.getByTestId("review-said")).toHaveText("Saved as your answer: Present.");
  await expect(row.locator(".dreview-text")).toBeFocused();
  const stored = ((await api(server, "/checklist")) as ChecklistResponse).items.find((i) => i.id === id)!;
  expect([stored.verdict, stored.answer]).toEqual(["present", "Seen in the code."]);
});

test("a proposed star is ticked and accepted", async ({ page, server }) => {
  await openDiagram(page, "landscape");
  await page.evaluate((to) => (window.location.hash = to), `#/d/landscape?p=characteristics/${APP}`);
  const ask = page.getByTestId("characteristics-ask-bmo");
  await enter(page, ask);
  await sendRequest(page);
  const needed = page.getByTestId("bmo-rating-take-needed");
  await expect(needed).toHaveAccessibleName(/^Needed: .*, Performance$/);
  await tabTo(page, needed);
  await page.keyboard.press("Space");
  await expect(needed).not.toBeChecked();
  await enter(page, page.getByTestId("bmo-rating-accept"));
  await expect(page.getByTestId("bmo-rating-accepted")).toBeFocused();
  expect(storedRow(server, APP, "Performance")).toMatchObject({ rating: 3.5, target: 4 });
  await page.keyboard.press("Escape");
  await expect(ask).toBeFocused();
});

test("a rule chosen with keys is added only when the person says so", async ({ page, server }) => {
  await send(server, "PUT", "/decisions/0005", { compliance: "" });
  await openDiagram(page, "landscape");
  await page.evaluate(() => (window.location.hash = "#/d/landscape?p=decisions/0005"));
  await enter(page, page.getByTestId("decision-add-compliance"));
  const list = page.getByTestId("decision-add-rule");
  await tabTo(page, list);
  // Which key changes a closed list is the system's: a key is pressed, then the value changes as it would.
  await page.keyboard.press("ArrowRight");
  await list.selectOption("structure/cycle");
  await expect(page.getByTestId("decision-compliance")).toHaveValue("");
  await enter(page, page.getByTestId("decision-add-rule-held"));
  await expect(page.getByTestId("decision-compliance")).toHaveValue(/structure\/cycle/);
  await expect(list).toBeFocused();
});

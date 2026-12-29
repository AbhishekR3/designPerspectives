/** The stars in the panel of an element (MOD-14): whole stars by click and by keyboard, quarters in the number field, text that is no number, and undo in that field. */

import fs from "node:fs";
import path from "node:path";
import type { Page } from "@playwright/test";
import { expect, node, openDiagram, test, waitUntil } from "./fixtures.js";
import { APP, gate, PAY, quiet, rate, storedRow } from "./characteristicsHelpers.js";

const KEY = "containers-internet-banking-system";

/** Rows are there for what is rated, and for what the system needs. */
async function openPanel(page: Page, id: string): Promise<void> {
  await openDiagram(page, KEY);
  await node(page, id).click();
  await expect(page.getByTestId("characteristics")).toBeVisible();
}

test("stars by click and by the number field are saved in workspace.json, and the gap follows", async ({ page, server }) => {
  await openPanel(page, APP);
  const row = page.getByTestId("characteristics").locator(".char-row", { hasText: "Extensibility" });
  await expect(row).toContainText("Not rated");
  await page.getByTestId("rate-Extensibility-3").click();
  await waitUntil(async () => storedRow(server, APP, "Extensibility")?.rating === 3);
  await page.getByTestId("need-Extensibility-5").click();
  await waitUntil(async () => storedRow(server, APP, "Extensibility")?.target === 5);
  await expect(row).toContainText("Gap: 2 short");
  await page.getByTestId("rating-value-Extensibility").fill("4.25");
  await page.getByTestId("rating-value-Extensibility").press("Enter");
  await waitUntil(async () => storedRow(server, APP, "Extensibility")?.rating === 4.25);
  await expect(row).toContainText("Gap: 0.75 short");
  await page.getByTestId("need-value-Extensibility").fill("4.75");
  await page.getByTestId("need-value-Extensibility").press("Tab");
  await waitUntil(async () => storedRow(server, APP, "Extensibility")?.target === 4.75);
  await page.reload();
  await node(page, APP).click();
  await expect(page.getByTestId("rating-value-Extensibility")).toHaveValue("4.25");
  await expect(page.getByTestId("need-value-Extensibility")).toHaveValue("4.75");
});

test("text typed right after a click on a star is kept while the model is read again", async ({ page, server }) => {
  await openPanel(page, APP);
  const read = gate();
  await page.route("**/api/state", async (route) => {
    await read.until;
    await route.continue();
  });
  await page.getByTestId("rate-Extensibility-4").click();
  await waitUntil(async () => storedRow(server, APP, "Extensibility")?.rating === 4);
  const field = page.getByTestId("rating-value-Extensibility");
  await field.fill("4.25");
  const answered = page.waitForResponse("**/api/state");
  read.open();
  await answered;
  await expect(page.getByTestId("rate-Extensibility-4")).toHaveAttribute("aria-checked", "true");
  await expect(field).toHaveValue("4.25");
});

test("by keyboard: one Tab stop per group, arrows move and set, Delete clears", async ({ page, server }) => {
  await openPanel(page, APP);
  const stops = async (kind: string) => page.locator(`[data-testid^="${kind}-Extensibility-"][tabindex="0"]`).count();
  expect(await stops("rate")).toBe(1);
  expect(await stops("need")).toBe(1);
  await page.getByTestId("rate-Extensibility-1").click();
  await waitUntil(async () => storedRow(server, APP, "Extensibility")?.rating === 1);
  await page.keyboard.press("ArrowRight");
  await expect(page.getByTestId("rate-Extensibility-2")).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByTestId("rate-Extensibility-3")).toBeFocused();
  await waitUntil(async () => storedRow(server, APP, "Extensibility")?.rating === 3);
  await expect(page.getByTestId("rate-Extensibility-3")).toHaveAttribute("aria-checked", "true");
  await page.keyboard.press("ArrowLeft");
  await waitUntil(async () => storedRow(server, APP, "Extensibility")?.rating === 2);
  expect(await stops("rate")).toBe(1);
  // One Tab leaves the group.
  await page.keyboard.press("Tab");
  await expect(page.getByTestId("rating-value-Extensibility")).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(page.getByTestId("rate-Extensibility-2")).toBeFocused();
  await page.keyboard.press("Delete");
  await waitUntil(async () => !storedRow(server, APP, "Extensibility"));
  await expect(page.getByTestId("rating-value-Extensibility")).toHaveValue("");
  // The key did not reach the diagram: the box is still there.
  await expect(node(page, APP)).toBeVisible();
});

test("by keyboard: the first arrow press on an unrated row moves to the next star", async ({ page }) => {
  await openPanel(page, APP);
  await page.getByTestId("rate-Extensibility-1").focus();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByTestId("rate-Extensibility-2")).toBeFocused();
  await expect(page.getByTestId("rate-Extensibility-2")).toHaveAttribute("aria-checked", "true");
});

test("by keyboard: Space chooses a star and never takes one away, Enter in the number field stays there", async ({ page, server }) => {
  await openPanel(page, APP);
  await page.getByTestId("rate-Extensibility-4").focus();
  await page.keyboard.press("Space");
  await waitUntil(async () => storedRow(server, APP, "Extensibility")?.rating === 4);
  await expect(page.getByTestId("rate-Extensibility-4")).toHaveAttribute("aria-checked", "true");
  let sent = 0;
  page.on("request", (r) => void (r.method() === "PATCH" && sent++));
  await page.keyboard.press("Space");
  await quiet(page);
  expect(sent).toBe(0);
  await expect(page.getByTestId("rate-Extensibility-4")).toHaveAttribute("aria-checked", "true");
  const field = page.getByTestId("rating-value-Extensibility");
  await field.fill("4.25");
  await field.press("Enter");
  await waitUntil(async () => storedRow(server, APP, "Extensibility")?.rating === 4.25);
  await expect(field).toBeFocused();
  // Four stars are not what it has: none is said to be chosen, and the nearest whole one is where the group is entered.
  await expect(page.locator('[data-testid^="rate-Extensibility-"][aria-checked="true"]')).toHaveCount(0);
  await expect(page.getByTestId("rate-Extensibility-4")).toHaveAttribute("tabindex", "0");
});

test("a click takes away only the star that is set: with 3.75 the fourth sets 4, and the arrows go to the next whole star", async ({ page, server }) => {
  await rate(server, APP, { name: "Elasticity", rating: 3.75 });
  await page.reload();
  await openPanel(page, APP);
  const rating = (n: number | undefined) => waitUntil(async () => storedRow(server, APP, "Elasticity")?.rating === n);
  await page.getByTestId("rate-Elasticity-4").focus();
  await page.keyboard.press("ArrowRight");
  await rating(4);
  await expect(page.getByTestId("rate-Elasticity-4")).toBeFocused();
  await page.keyboard.press("ControlOrMeta+z");
  await rating(3.75);
  await expect(page.getByTestId("rating-value-Elasticity")).toHaveValue("3.75");
  await page.getByTestId("rate-Elasticity-4").click();
  await rating(4);
  await expect(page.getByTestId("rate-Elasticity-4")).toHaveAttribute("aria-checked", "true");
  await page.getByTestId("rate-Elasticity-4").click();
  await rating(undefined);
});

test("a text that is no number says why in an empty field too", async ({ page }) => {
  await openPanel(page, APP);
  const field = page.getByTestId("rating-value-Extensibility");
  await expect(field).toHaveValue("");
  await field.click();
  await field.press("e");
  await field.press("Tab");
  await expect(page.getByTestId("rating-bad-Extensibility")).toContainText("Type a number from 1 to 5");
});

test("Escape on a text that is no number takes it back, and the box stays selected", async ({ page }) => {
  await openPanel(page, APP);
  const field = page.getByTestId("rating-value-Scalability");
  await field.click();
  await field.press("End");
  await field.press("e");
  await expect(page.getByTestId("rating-bad-Scalability")).toBeVisible();
  await field.press("Escape");
  await expect(page.getByTestId("rating-bad-Scalability")).toHaveCount(0);
  await expect(field).toHaveValue("3");
  await expect(page.getByTestId("object-panel")).toBeVisible();
});

test("a number that is typed is saved when the browser's Back leaves the diagram", async ({ page, server }) => {
  await openDiagram(page, "landscape");
  await openPanel(page, APP);
  await page.getByTestId("rating-value-Extensibility").fill("2.5");
  await page.goBack();
  await expect(page).toHaveURL(/#\/d\/landscape/);
  await waitUntil(async () => storedRow(server, APP, "Extensibility")?.rating === 2.5);
});

test("a refused value says why and changes nothing on disk", async ({ page, server }) => {
  await openPanel(page, APP);
  const before = fs.readFileSync(path.join(server.root, "architecture", "workspace.json"), "utf-8");
  const field = page.getByTestId("rating-value-Scalability");
  await field.fill("6");
  await field.press("Enter");
  await expect(page.getByTestId("error")).toContainText("from 1 to 5 in steps of 0.25");
  await expect(field).toHaveValue("3");
  await field.fill("3.3");
  await field.press("Enter");
  await expect(page.getByTestId("error")).toContainText("steps of 0.25");
  await expect(field).toHaveValue("3");
  // A number field takes no letters but "e": "abc" after the number leaves it as it was.
  await field.click();
  await field.press("End");
  await field.pressSequentially("abc");
  await field.press("Tab");
  await expect(field).toHaveValue("3");
  // "e" in its place is no number.
  await field.press("ControlOrMeta+a");
  await field.press("e");
  await field.press("Tab");
  await expect(page.getByTestId("rating-bad-Scalability")).toContainText("Type a number from 1 to 5");
  expect(fs.readFileSync(path.join(server.root, "architecture", "workspace.json"), "utf-8")).toBe(before);
});

test("letters typed over the marked number say why and clear nothing; an emptied field still clears", async ({ page, server }) => {
  await openPanel(page, APP);
  const field = page.getByTestId("rating-value-Scalability");
  await field.press("ControlOrMeta+a");
  await field.pressSequentially("abc");
  await field.press("Enter");
  await expect(page.getByTestId("rating-bad-Scalability")).toHaveText("Type a number from 1 to 5 in steps of 0.25.");
  await field.press("Tab");
  await quiet(page);
  expect(storedRow(server, APP, "Scalability")?.rating).toBe(3);
  await field.press("Escape");
  await expect(field).toHaveValue("3");
  await field.press("ControlOrMeta+a");
  await field.press("Delete");
  await field.press("Enter");
  await waitUntil(async () => storedRow(server, APP, "Scalability")?.rating === undefined);
});

test("Ctrl/Cmd+Z after Enter in the number field takes the save back, and leaving the field writes nothing", async ({ page, server }) => {
  await openPanel(page, PAY);
  const before = storedRow(server, PAY, "Availability");
  expect(before).toMatchObject({ rating: 4, by: "Ana Lima" });
  let sent = 0;
  page.on("request", (r) => void (r.method() === "PATCH" && sent++));
  const field = page.getByTestId("rating-value-Availability");
  const type = async (text: string) => {
    await field.press("ControlOrMeta+a");
    await field.pressSequentially(text);
  };
  // Not saved yet: the key is the field's own.
  await type("2");
  await field.press("ControlOrMeta+z");
  await expect(field).toHaveValue("4");
  await type("2.5");
  await field.press("Enter");
  await waitUntil(async () => storedRow(server, PAY, "Availability")?.rating === 2.5);
  // Typed on: the key goes back to what was saved, and no further.
  await type("3");
  await field.press("ControlOrMeta+z");
  await field.press("ControlOrMeta+z");
  await expect(field).toHaveValue("2.5");
  await field.press("Enter");
  await field.press("ControlOrMeta+z");
  await expect(field).toHaveValue("4");
  await waitUntil(async () => storedRow(server, PAY, "Availability")?.rating === 4);
  await field.press("Tab");
  await quiet(page);
  expect(sent).toBe(1);
  expect(storedRow(server, PAY, "Availability")).toEqual(before);
});

test("Ctrl/Cmd+Shift+Z in the same field saves it again", async ({ page, server }) => {
  await openPanel(page, PAY);
  const field = page.getByTestId("rating-value-Availability");
  await field.press("ControlOrMeta+a");
  await field.pressSequentially("2.5");
  await field.press("Enter");
  await field.press("ControlOrMeta+z");
  await waitUntil(async () => storedRow(server, PAY, "Availability")?.rating === 4);
  await expect(field).toHaveValue("4");
  await field.press("ControlOrMeta+Shift+z");
  await expect(field).toHaveValue("2.5");
  await waitUntil(async () => storedRow(server, PAY, "Availability")?.rating === 2.5);
});

test("Ctrl/Cmd+Z in a number field that saved nothing leaves the edit before it alone", async ({ page, server }) => {
  await openPanel(page, PAY);
  const own = storedRow(server, PAY, "Availability");
  // An edit of something else, in the same panel.
  await page.getByTestId("rate-Scalability-1").click();
  await waitUntil(async () => storedRow(server, PAY, "Scalability")?.rating === 1);
  await quiet(page);
  let undone = 0;
  page.on("request", (r) => void (r.url().endsWith("/api/undo") && undone++));
  const field = page.getByTestId("rating-value-Availability");
  const undo = async () => {
    await field.press("ControlOrMeta+z");
    await quiet(page);
    expect(undone).toBe(0);
    expect(storedRow(server, PAY, "Scalability")?.rating).toBe(1);
    expect(storedRow(server, PAY, "Availability")).toEqual(own);
  };
  await field.click();
  await undo();
  await field.press("ControlOrMeta+a");
  await field.pressSequentially("2");
  await field.press("Escape");
  await undo();
  await field.press("ControlOrMeta+a");
  await field.pressSequentially("4");
  await field.press("Enter");
  await undo();
  // Saved, left and entered again: what was saved is no longer the last thing done here.
  await field.press("ControlOrMeta+a");
  await field.pressSequentially("2");
  await field.press("Enter");
  await waitUntil(async () => storedRow(server, PAY, "Availability")?.rating === 2);
  await field.press("Tab");
  await field.focus();
  await field.press("ControlOrMeta+z");
  await quiet(page);
  expect(undone).toBe(0);
});

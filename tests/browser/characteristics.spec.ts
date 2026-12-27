/** The characteristics table in the browser (Wave 9, MOD-14): the ways in, editing stars, the gap, the details of a row, hints, vitality, the settings dialog, decisions, who may edit and the static export. */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test as plain, type Page } from "@playwright/test";
import { exportAssetsDir, initProject } from "../../src/core/project.js";
import { exportHtml, writeExport } from "../../src/export/exportHtml.js";
import type { MetricsResponse } from "../../src/shared/types.js";
import { api, callAs, expect, node, openDiagram, ROLE_USERS, signIn, test, waitUntil } from "./fixtures.js";
import { openSite, watch } from "./exportSite.js";
import { APP, BANK, decisionFile, gapCell, gate, newDraft, openTable, PAY, quiet, rate, repo, send, stored, storedRow, tableRows, writeRatings } from "./characteristicsHelpers.js";

const KEY = "containers-internet-banking-system";

/** "2 short" is 2, "met" 0, "0.5 over" -0.5; null where there is no gap. */
const gapNumber = (text: string): number | null => (text === "met" ? 0 : / short$/.test(text) ? parseFloat(text) : / over$/.test(text) ? -parseFloat(text) : null);
const gaps = async (page: Page) => (await page.locator('[data-testid^="char-row-"] .char-gap').allTextContents()).map(gapNumber);
const rowIds = (page: Page) => tableRows(page).evaluateAll((els) => els.map((e) => e.getAttribute("data-testid")!));

test.describe("the ways in and out", () => {
  test("there is no button for the page in the top bar", async ({ page }) => {
    await openDiagram(page, "landscape");
    await expect(page.getByTestId("topbar")).toBeVisible();
    await expect(page.getByTestId("topbar").getByRole("button", { name: /characteristic/i })).toHaveCount(0);
    await expect(page.getByTestId("topbar").locator('[data-page~="characteristics"]')).toHaveCount(0);
  });

  test("the link in a box's Characteristics section opens the table of that part, and Diagram closes it", async ({ page }) => {
    await openDiagram(page, "landscape");
    await node(page, BANK).click();
    await page.getByTestId("open-characteristics").click();
    await expect(page.getByTestId("characteristics-page")).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`p=characteristics/${BANK}`));
    await expect(page.getByTestId("characteristics-part")).toHaveValue(BANK);
    await page.getByTestId("characteristics-close").click();
    await expect(page.getByTestId("characteristics-page")).toHaveCount(0);
    await expect(page).not.toHaveURL(/p=characteristics/);
    // The link went with the selection: the focus is on the dock's tab, not lost.
    await expect(page.getByTestId("dock-char")).toBeFocused();
  });

  test("the dock's Characteristics tab opens the whole model, and Escape gives the focus back to the tab", async ({ page }) => {
    await openDiagram(page, "landscape");
    await page.getByTestId("dock-char").click();
    await page.getByTestId("dock-characteristics").click();
    await expect(page.getByTestId("characteristics-part")).toHaveValue("");
    await expect(page.getByRole("heading", { name: "Characteristics", level: 1 })).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("characteristics-page")).toHaveCount(0);
    await expect(page.getByTestId("dock-char")).toBeFocused();
  });

  test("the right-click menu of a system and of a container; a component and a person have no entry", async ({ page }) => {
    await openDiagram(page, "landscape");
    await node(page, BANK).click({ button: "right" });
    await page.getByTestId("ctx-characteristics").click();
    await expect(page.getByTestId("characteristics-part")).toHaveValue(BANK);
    await page.getByTestId("characteristics-close").click();
    await node(page, "personal-banking-customer").click({ button: "right" });
    await expect(page.getByRole("menu")).toBeVisible();
    await expect(page.getByTestId("ctx-characteristics")).toHaveCount(0);
    await page.keyboard.press("Escape");
    await openDiagram(page, KEY);
    await node(page, APP).click({ button: "right" });
    await page.getByTestId("ctx-characteristics").click();
    await expect(page.getByTestId("characteristics-part")).toHaveValue(APP);
  });

  test("the Metrics page and Ctrl/Cmd+K lead to it", async ({ page }) => {
    await openDiagram(page, "landscape");
    await page.getByTestId("metrics-btn").click();
    await page.getByTestId("metrics-to-characteristics").click();
    await expect(page.getByTestId("characteristics-table")).toBeVisible();
    await page.getByTestId("characteristics-close").click();
    await expect(page.getByTestId("characteristics-page")).toHaveCount(0);
    await page.keyboard.press("ControlOrMeta+k");
    await page.getByTestId("search-input").fill("ilities");
    await page.getByTestId("result-page-characteristics").click();
    await expect(page.getByTestId("characteristics-table")).toBeVisible();
  });
});

test.describe("stars", () => {
  test("by click, by the number field and cleared by Delete, each saved in workspace.json", async ({ page, server }) => {
    await openTable(page, APP);
    await page.getByTestId("rate-Elasticity-4").click();
    await waitUntil(async () => storedRow(server, APP, "Elasticity")?.rating === 4);
    await page.getByTestId("need-Elasticity-5").click();
    await waitUntil(async () => storedRow(server, APP, "Elasticity")?.target === 5);
    // The table is read again after a save: the gap shows that both have come back.
    await expect(gapCell(page, "Elasticity")).toHaveText("1 short");
    await page.getByTestId("rating-value-Elasticity").fill("4.25");
    await page.getByTestId("rating-value-Elasticity").press("Enter");
    await waitUntil(async () => storedRow(server, APP, "Elasticity")?.rating === 4.25);
    await expect(gapCell(page, "Elasticity")).toHaveText("0.75 short");
    await page.getByTestId("need-value-Elasticity").fill("4.75");
    await page.getByTestId("need-value-Elasticity").press("Tab");
    await waitUntil(async () => storedRow(server, APP, "Elasticity")?.target === 4.75);
    // A change of the stars says who and when.
    expect(storedRow(server, APP, "Elasticity")!.by).toBeTruthy();
    expect(storedRow(server, APP, "Elasticity")!.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    await page.reload();
    await expect(page.getByTestId("rating-value-Elasticity")).toHaveValue("4.25");
    await expect(page.getByTestId("need-value-Elasticity")).toHaveValue("4.75");
  });

  test("text typed right after a click on a star is kept while the table is read again", async ({ page, server }) => {
    await openTable(page, APP);
    let release = (): void => undefined;
    const held = new Promise<void>((resolve) => (release = resolve));
    await page.route("**/api/characteristics", async (route) => {
      await held;
      await route.continue();
    });
    await page.getByTestId("rate-Elasticity-4").click();
    await waitUntil(async () => storedRow(server, APP, "Elasticity")?.rating === 4);
    const field = page.getByTestId("rating-value-Elasticity");
    await field.fill("4.25");
    const read = page.waitForResponse("**/api/characteristics");
    release();
    await read;
    await expect(page.getByTestId("char-row-Elasticity").getByRole("radio", { name: "4 of 5" }).last()).toHaveAttribute("aria-checked", "true");
    await expect(field).toHaveValue("4.25");
  });

  test("by keyboard: one Tab stop per group, arrows move and set, Delete clears", async ({ page, server }) => {
    await openTable(page, APP);
    const stops = async (kind: string) => page.locator(`[data-testid^="${kind}-Elasticity-"][tabindex="0"]`).count();
    expect(await stops("rate")).toBe(1);
    expect(await stops("need")).toBe(1);
    await page.getByTestId("rate-Elasticity-1").click();
    await waitUntil(async () => storedRow(server, APP, "Elasticity")?.rating === 1);
    await page.keyboard.press("ArrowRight");
    await expect(page.getByTestId("rate-Elasticity-2")).toBeFocused();
    await page.keyboard.press("ArrowRight");
    await expect(page.getByTestId("rate-Elasticity-3")).toBeFocused();
    await waitUntil(async () => storedRow(server, APP, "Elasticity")?.rating === 3);
    await expect(page.getByTestId("rate-Elasticity-3")).toHaveAttribute("aria-checked", "true");
    await page.keyboard.press("ArrowLeft");
    await waitUntil(async () => storedRow(server, APP, "Elasticity")?.rating === 2);
    expect(await stops("rate")).toBe(1);
    // One Tab leaves the group.
    await page.keyboard.press("Tab");
    await expect(page.getByTestId("rating-value-Elasticity")).toBeFocused();
    await page.keyboard.press("Shift+Tab");
    await expect(page.getByTestId("rate-Elasticity-2")).toBeFocused();
    await page.keyboard.press("Delete");
    await waitUntil(async () => !storedRow(server, APP, "Elasticity"));
    await expect(page.getByTestId("rating-value-Elasticity")).toHaveValue("");
    // The key did not reach the diagram: the box is still there.
    expect(stored(server, APP).length).toBeGreaterThan(0);
  });

  test("a text that is no number says why in an empty field too", async ({ page }) => {
    await openTable(page, APP);
    const field = page.getByTestId("rating-value-Elasticity");
    await field.click();
    await field.press("e");
    await field.press("Tab");
    await expect(page.getByTestId("rating-bad-Elasticity")).toContainText("Type a number from 1 to 5");
  });

  test("by keyboard: the first arrow press on an unrated row moves to the next star", async ({ page }) => {
    await openTable(page, APP);
    await page.getByTestId("rate-Elasticity-1").focus();
    await page.keyboard.press("ArrowRight");
    await expect(page.getByTestId("rate-Elasticity-2")).toBeFocused();
    await expect(page.getByTestId("rate-Elasticity-2")).toHaveAttribute("aria-checked", "true");
  });

  test("by keyboard: Space chooses a star and never takes one away, Enter in the number field stays there", async ({ page, server }) => {
    await openTable(page, APP);
    await page.getByTestId("rate-Elasticity-4").focus();
    await page.keyboard.press("Space");
    await waitUntil(async () => storedRow(server, APP, "Elasticity")?.rating === 4);
    await expect(page.getByTestId("rate-Elasticity-4")).toHaveAttribute("aria-checked", "true");
    let sent = 0;
    page.on("request", (r) => void (r.method() === "PATCH" && sent++));
    await page.keyboard.press("Space");
    await quiet(page);
    expect(sent).toBe(0);
    await expect(page.getByTestId("rate-Elasticity-4")).toHaveAttribute("aria-checked", "true");
    const field = page.getByTestId("rating-value-Elasticity");
    await field.fill("4.25");
    await field.press("Enter");
    await waitUntil(async () => storedRow(server, APP, "Elasticity")?.rating === 4.25);
    await expect(field).toBeFocused();
    // Five stars are not what it has: none is said to be chosen, and the nearest whole one is where the group is entered.
    await expect(page.getByTestId("char-row-Elasticity").locator('[data-testid^="rate-"][aria-checked="true"]')).toHaveCount(0);
    await expect(page.getByTestId("rate-Elasticity-4")).toHaveAttribute("tabindex", "0");
  });

  test("Escape on a text that is no number takes it back and leaves the page open", async ({ page }) => {
    await openTable(page, APP);
    const field = page.getByTestId("rating-value-Scalability");
    await field.click();
    await field.press("End");
    await field.press("e");
    await expect(page.getByTestId("rating-bad-Scalability")).toBeVisible();
    await field.press("Escape");
    await expect(page.getByTestId("characteristics-page")).toBeVisible();
    await expect(page.getByTestId("rating-bad-Scalability")).toHaveCount(0);
    await expect(field).toHaveValue("3");
  });

  test("what is typed in a field is saved when the browser's Back leaves the page", async ({ page, server }) => {
    await openTable(page, APP);
    await page.getByTestId("rating-value-Elasticity").fill("2.5");
    await page.goBack();
    await expect(page.getByTestId("characteristics-page")).toHaveCount(0);
    await waitUntil(async () => storedRow(server, APP, "Elasticity")?.rating === 2.5);
  });

  test("Driving pressed twice before the table is read again is off again", async ({ page, server }) => {
    await openTable(page, APP);
    const driving = page.getByTestId("char-row-Elasticity").getByRole("button", { name: "Driving: Elasticity" });
    let release = (): void => undefined;
    const held = new Promise<void>((resolve) => (release = resolve));
    await page.route("**/api/characteristics", async (route) => {
      await held;
      await route.continue();
    });
    await driving.click();
    await expect(driving).toHaveAttribute("aria-pressed", "true");
    await waitUntil(async () => storedRow(server, APP, "Elasticity")?.driving === true);
    await driving.click();
    await expect(driving).toHaveAttribute("aria-pressed", "false");
    await waitUntil(async () => storedRow(server, APP, "Elasticity") === undefined);
    release();
    await expect(driving).toHaveAttribute("aria-pressed", "false");
  });

  test("undo right after a click on a star takes that star back, not the edit before it", async ({ page, server }) => {
    await openTable(page, APP);
    await page.getByTestId("rate-Elasticity-2").click();
    await waitUntil(async () => storedRow(server, APP, "Elasticity")?.rating === 2);
    let release = (): void => undefined;
    const held = new Promise<void>((resolve) => (release = resolve));
    await page.route("**/api/elements/**", async (route) => {
      await held;
      await route.continue();
    });
    await page.getByTestId("rate-Elasticity-5").click();
    await page.keyboard.press("ControlOrMeta+z");
    release();
    await expect(page.getByTestId("rating-value-Elasticity")).toHaveValue("2");
    await waitUntil(async () => storedRow(server, APP, "Elasticity")?.rating === 2);
  });

  test("an undo that waits for a star goes to the version it was pressed in, also when another is on screen by then", async ({ page, server }) => {
    const draft = await newDraft(server, "Option A");
    await rate(server, APP, { name: "Elasticity", rating: 3 }, draft);
    await page.reload();
    await openTable(page, APP);
    await page.getByTestId("rate-Elasticity-2").click();
    await waitUntil(async () => storedRow(server, APP, "Elasticity")?.rating === 2);
    await quiet(page);
    const save = gate();
    await page.route("**/api/elements/**", async (route) => {
      await save.until;
      await route.continue();
    });
    await page.getByTestId("rate-Elasticity-5").click();
    await page.keyboard.press("ControlOrMeta+z");
    await page.getByTestId("version-showing").selectOption(`draft:${draft}`);
    await expect(page.getByTestId("rating-value-Elasticity")).toHaveValue("3");
    const undone = page.waitForResponse("**/api/undo");
    save.open();
    expect((await undone).ok()).toBe(true);
    expect(storedRow(server, APP, "Elasticity")?.rating).toBe(2);
    expect(storedRow(server, APP, "Elasticity", draft)?.rating).toBe(3);
  });

  test("an undo pressed before a star is refused takes back nothing else", async ({ page, server }) => {
    await openTable(page, APP);
    await page.getByTestId("rate-Elasticity-2").click();
    await waitUntil(async () => storedRow(server, APP, "Elasticity")?.rating === 2);
    await quiet(page);
    const save = gate();
    let undone = 0;
    page.on("request", (r) => void (r.url().endsWith("/api/undo") && undone++));
    await page.route("**/api/elements/**", async (route) => {
      await save.until;
      await route.fulfill({ status: 422, json: { detail: "Not today" } });
    });
    await page.getByTestId("rate-Elasticity-5").click();
    await page.keyboard.press("ControlOrMeta+z");
    save.open();
    await expect(page.getByTestId("error")).toContainText("Not today");
    await quiet(page);
    expect(undone).toBe(0);
    expect(storedRow(server, APP, "Elasticity")?.rating).toBe(2);
    await expect(page.getByTestId("rating-value-Elasticity")).toHaveValue("2");
    // The next undo is one again.
    await page.keyboard.press("ControlOrMeta+z");
    await waitUntil(async () => storedRow(server, APP, "Elasticity") === undefined);
  });

  test("the reason of a refused save stays when Back opens another version meanwhile", async ({ page, server }) => {
    const draft = await newDraft(server, "Option A");
    await page.reload();
    await openTable(page, APP);
    await page.evaluate((to) => (window.location.hash = to), `#/d/landscape?m=draft:${draft}&p=characteristics/${APP}`);
    await expect(page.getByTestId("version-showing")).toHaveValue(`draft:${draft}`);
    await quiet(page);
    const [save, state] = [gate(), gate()];
    await page.route("**/api/elements/**", async (route) => {
      await save.until;
      await route.fulfill({ status: 422, json: { detail: "Not today" } });
    });
    await page.route("**/api/state", async (route) => {
      await state.until;
      await route.continue();
    });
    await page.getByTestId("rating-value-Elasticity").fill("2.5");
    await page.goBack();
    save.open();
    await expect(page.getByTestId("error")).toContainText("Not today");
    state.open();
    await expect(page.getByTestId("version-showing")).toHaveValue("main");
    await quiet(page);
    await expect(page.getByTestId("error")).toContainText("Not today");
  });

  test("two quick edits of two rows are both kept, and somebody else's edit of a third row stays", async ({ page, server }) => {
    await openTable(page, APP);
    await rate(server, APP, { name: "Testability", rating: 1 });
    await page.getByTestId("rate-Elasticity-4").click();
    await page.getByTestId("rate-Simplicity-2").click();
    await waitUntil(async () => storedRow(server, APP, "Elasticity")?.rating === 4 && storedRow(server, APP, "Simplicity")?.rating === 2);
    expect(storedRow(server, APP, "Testability")?.rating).toBe(1);
    await expect(page.getByTestId("rating-value-Testability")).toHaveValue("1");
    await expect(page.getByTestId("rating-value-Elasticity")).toHaveValue("4");
    await expect(page.getByTestId("rating-value-Simplicity")).toHaveValue("2");
  });

  test("a refused value says why and changes nothing on disk", async ({ page, server }) => {
    await openTable(page, APP);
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
    await openTable(page, APP);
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

  test("Ctrl/Cmd+Z after Enter in a number field takes the save back, and leaving the field writes nothing", async ({ page, server }) => {
    await openTable(page, PAY);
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
    await openTable(page, PAY);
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
    await openTable(page, PAY);
    const own = storedRow(server, PAY, "Availability");
    // An edit of something else, on the same page.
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

  test("a click takes away only the star that is set: with 3.75 the fourth sets 4, and the arrows go to the next whole star", async ({ page, server }) => {
    await rate(server, APP, { name: "Elasticity", rating: 3.75 });
    await page.reload();
    await openTable(page, APP);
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

  test("a row whose characteristic is not in the list any more says so and can only be cleared", async ({ page, server }) => {
    const file = path.join(server.root, "architecture", "designperspectives.json");
    const settings = JSON.parse(fs.readFileSync(file, "utf-8")) as { characteristics: { name: string }[] };
    settings.characteristics = settings.characteristics.filter((c) => c.name !== "Deployability");
    fs.writeFileSync(file, JSON.stringify(settings, null, 2));
    await page.reload();
    await openTable(page, PAY);
    const row = page.getByTestId("char-row-Deployability");
    await expect(row).toContainText("Not in the project's list of characteristics.");
    await expect(row.getByRole("radio")).toHaveCount(0);
    await expect(row.locator("input")).toHaveCount(0);
    await expect(row.getByRole("button", { name: /^Driving/ })).toHaveCount(0);
    await expect(page.getByTestId("char-row-Security").getByRole("radio")).toHaveCount(10);
    await page.getByTestId("char-clear-Deployability").click();
    await expect(page.getByTestId("char-clear-Deployability")).toHaveCount(0);
    await expect(row).toContainText("not rated");
    await expect(page.getByRole("region", { name: "Table of characteristics" })).toBeFocused();
    expect(storedRow(server, PAY, "Deployability")).toBeUndefined();
    // In the element panel too.
    await openDiagram(page, KEY);
    await node(page, APP).click();
    const panel = page.getByTestId("characteristics").locator(".char-row", { hasText: "Deployability" });
    await expect(panel).toContainText("Not in the project's list of characteristics.");
    await expect(panel.getByRole("radio")).toHaveCount(0);
    await panel.getByRole("button", { name: "Remove Deployability" }).click();
    await waitUntil(async () => storedRow(server, APP, "Deployability") === undefined);
  });
});

test.describe("needed stars and the gap", () => {
  test("a container shows its system's needed stars, can set its own, and clearing brings the system's back", async ({ page, server }) => {
    await openTable(page, APP);
    const row = page.getByTestId("char-row-Security");
    await expect(page.getByTestId("need-value-Security")).toHaveValue("4.5");
    await expect(row).toContainText("from the system");
    expect(storedRow(server, APP, "Security")?.target).toBeUndefined();
    await page.getByTestId("need-value-Security").fill("3");
    await page.getByTestId("need-value-Security").press("Enter");
    await waitUntil(async () => storedRow(server, APP, "Security")?.target === 3);
    await expect(row).not.toContainText("from the system");
    await expect(gapCell(page, "Security")).toHaveText("1 over");
    await page.getByTestId("need-value-Security").fill("");
    await page.getByTestId("need-value-Security").press("Enter");
    await waitUntil(async () => storedRow(server, APP, "Security")?.target === undefined);
    await expect(page.getByTestId("need-value-Security")).toHaveValue("4.5");
    await expect(row).toContainText("from the system");
  });

  test("the gap reads short, met and over, and says why where there is none", async ({ page, server }) => {
    await openTable(page, APP);
    await expect(gapCell(page, "Availability")).toHaveText("0.5 short");
    await rate(server, APP, { name: "Scalability", rating: 2 });
    await rate(server, APP, { name: "Deployability", rating: 4 });
    await page.reload();
    await expect(gapCell(page, "Scalability")).toHaveText("2 short");
    await expect(gapCell(page, "Deployability")).toHaveText("met");
    await page.getByTestId("rating-value-Deployability").fill("4.5");
    await page.getByTestId("rating-value-Deployability").press("Enter");
    await expect(gapCell(page, "Deployability")).toHaveText("0.5 over");
    await expect(gapCell(page, "Testability")).toHaveText("Nothing needed");
    await expect(gapCell(page, "Extensibility")).toHaveText("Not rated");
  });

  test("the whole model lists the biggest gap first, sorts, searches, keeps only gaps, and a save moves no row", async ({ page, server }) => {
    await openTable(page);
    const first = await gaps(page);
    const numbered = first.filter((g): g is number => g !== null);
    expect(numbered.length).toBeGreaterThan(5);
    expect(first.slice(0, numbered.length)).toEqual([...numbered].sort((a, b) => b - a));
    await expect(page.getByTestId("characteristics-count")).toContainText("biggest gap first");

    const order = await rowIds(page);
    await page.getByTestId("rating-value-database-Scalability").fill("5");
    await page.getByTestId("rating-value-database-Scalability").press("Enter");
    await waitUntil(async () => storedRow(server, "database", "Scalability")?.rating === 5);
    await expect(gapCell(page, "database-Scalability")).toHaveText("1 over");
    expect(await rowIds(page)).toEqual(order);

    await page.getByTestId("characteristics-search").fill("mainframe");
    const found = await rowIds(page);
    expect(found.length).toBeGreaterThan(0);
    expect(found.length).toBeLessThan(order.length);
    // The part, the characteristic or the reason (a field) holds the word.
    const texts = await tableRows(page).evaluateAll((els) => els.map((e) => e.textContent + [...e.querySelectorAll("input, textarea")].map((i) => (i as HTMLInputElement).value).join(" ")));
    expect(texts.filter((t) => !/mainframe/i.test(t))).toEqual([]);
    await expect(page.getByTestId("characteristics-count")).toContainText(`${found.length} of`);
    await page.getByTestId("characteristics-search").fill("zzzz");
    await expect(tableRows(page)).toHaveCount(0);
    await expect(page.getByText("No row matches.")).toBeVisible();
    await page.getByTestId("characteristics-search").fill("");

    await page.getByTestId("characteristics-only-gaps").check();
    const only = await tableRows(page).evaluateAll((els) => els.map((e) => e.querySelector(".char-gap")!.textContent));
    expect(only.length).toBeGreaterThan(0);
    expect(only.filter((t) => !/ short$/.test(t!) && t !== "Not rated")).toEqual([]);
    await page.getByTestId("characteristics-only-gaps").uncheck();

    const parts = () => page.locator('[data-testid^="char-row-"] th .link').allTextContents();
    await page.getByTestId("characteristics-sort-part").click();
    await expect(page.locator('th[aria-sort="ascending"]')).toHaveText(/Part/);
    const up = await parts();
    expect(up).toEqual([...up].sort((a, b) => a.localeCompare(b)));
    await page.getByTestId("characteristics-sort-part").click();
    await expect(page.locator('th[aria-sort="descending"]')).toHaveText(/Part/);
    expect(await parts()).toEqual([...up].reverse());
    await page.getByTestId("characteristics-sort-gap").click();
    const down = (await gaps(page)).filter((g): g is number => g !== null);
    expect(down).toEqual([...down].sort((a, b) => b - a));
  });

  test("more than 200 rows: the first 200, then Show all", async ({ page, server }) => {
    const names = ((await api(server, "/state")).characteristics as { name: string }[]).map((c) => c.name);
    writeRatings(server, () => names.map((name) => ({ name, rating: 3, target: 4 })));
    const total = ((await api(server, "/characteristics")).parts as { rows: unknown[] }[]).reduce((n, p) => n + p.rows.length, 0);
    expect(total).toBeGreaterThan(200);
    await openTable(page);
    await expect(tableRows(page)).toHaveCount(200);
    await expect(page.getByTestId("characteristics-all")).toHaveText(`Show all ${total}`);
    await page.getByTestId("characteristics-all").click();
    await expect(tableRows(page)).toHaveCount(total);
    await expect(page.getByTestId("characteristics-all")).toHaveCount(0);
  });
});

test.describe("who set it", () => {
  test("is in the details of a row, and nowhere else on the page, in the CSV or in the Markdown", async ({ page, context }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await openTable(page, PAY);
    const whole = page.getByTestId("characteristics-page");
    await expect(whole).not.toContainText("Ana Lima");
    await page.getByTestId("char-more-Availability").click();
    await expect(page.getByTestId("char-details-Availability")).toContainText("Last changed by Ana Lima on 2026-11-10");
    await page.getByTestId("char-more-Security").click();
    await expect(page.getByTestId("char-details-Security")).toContainText("Who set it is not recorded");
    await page.getByTestId("char-more-Availability").click();
    await expect(whole).not.toContainText("Ana Lima");

    const [download] = await Promise.all([page.waitForEvent("download"), page.getByTestId("characteristics-csv").click()]);
    const csv = fs.readFileSync((await download.path())!, "utf-8");
    expect(download.suggestedFilename()).toBe(`characteristics-${PAY}.csv`);
    expect(csv).toContain("Element ID,Element,Characteristic,Needed,Needed from,Current,Gap,Driving,Why,Expected change,Decisions");
    expect(csv).toContain("Four replicas across two zones");
    expect(csv).not.toContain("Ana Lima");
    expect(csv).not.toContain("2026-11-10");

    await page.getByTestId("characteristics-markdown").click();
    const markdown = await waitUntil(async () => {
      const t = await page.evaluate(() => navigator.clipboard.readText());
      return t.includes("Four replicas") ? t : "";
    });
    expect(markdown).toContain("| Characteristic |");
    expect(markdown).not.toContain("Ana Lima");
    expect(markdown).not.toContain("2026-11-10");
  });
});

test.describe("hints and vitality", () => {
  test("a hint chip opens the Metrics page at its figure and changes no stars", async ({ page, server }) => {
    const data = (await api(server, "/metrics")) as MetricsResponse;
    const row = data.levels.system.rows.find((r) => r.id === BANK)!;
    expect(row.ca).toBeGreaterThan(0);
    const before = stored(server, BANK);
    await openTable(page, BANK);
    const chip = page.getByTestId("char-hint-Evolvability-ca");
    await expect(chip).toContainText(`${row.ca} depend`);
    await chip.click();
    await expect(page).toHaveURL(/p=metrics\/ca/);
    await expect(page.getByTestId("metric-how-ca")).toBeFocused();
    expect(stored(server, BANK)).toEqual(before);
    // The browser's Back returns to where the hint is, and so does the way from Metrics to the whole model.
    await page.goBack();
    await expect(page.getByTestId("characteristics-part")).toHaveValue(BANK);
    await page.goForward();
    await page.getByTestId("metrics-to-characteristics").click();
    await expect(page.getByTestId("characteristics-part")).toHaveValue("");
    await page.goBack();
    await expect(page).toHaveURL(/p=metrics\/ca/);
  });

  test("vitality is five separate figures, each with how it is calculated", async ({ page }) => {
    await openTable(page);
    const vitality = page.getByTestId("vitality");
    for (const id of ["rated", "rating-age", "decision-age", "findings", "need-look"]) {
      await expect(page.getByTestId(`vitality-${id}`)).toBeVisible();
      const how = page.getByTestId(`vitality-how-${id}`);
      await expect(how).toHaveAttribute("aria-expanded", "false");
      await how.click();
      await expect(how).toHaveAttribute("aria-expanded", "true");
      await expect(page.locator(`#vitality-how-${id}`)).not.toBeEmpty();
    }
    await expect(vitality.locator("li")).toHaveCount(5);
    await expect(page.getByTestId("vitality-rated")).toContainText(/\d+ of \d+ \(\d+%\)/);
    await expect(page.getByTestId("vitality-rating-age")).toContainText(/\d+ days?/);
    await expect(page.getByTestId("vitality-findings")).toContainText(/\d+/);
  });
});

test.describe("an empty table", () => {
  test.describe("in an empty model", () => {
    test.use({ project: "empty" });

    test("with no software system, then with one and nothing rated, then with no characteristic in the list", async ({ page, server }) => {
      await openDiagram(page, "landscape");
      await page.evaluate(() => (window.location.hash = "#/d/landscape?p=characteristics"));
      await expect(page.getByTestId("characteristics-empty")).toContainText("No part to rate yet");

      const system = (await send(server, "POST", "/elements", { kind: "softwareSystem", name: "Shop" })).id;
      await page.reload();
      await expect(page.getByTestId("characteristics-empty")).toContainText("Nothing is rated yet");
      await page.getByTestId("characteristics-part").selectOption(system);
      await expect(page.getByTestId("characteristics-table")).toBeVisible();

      await send(server, "PUT", "/characteristics", []);
      await page.reload();
      await expect(page.getByTestId("characteristics-empty")).toContainText("No characteristic in the list");
    });
  });

  test("a load that fails says so and Try again loads it", async ({ page }) => {
    let fail = true;
    await page.route("**/api/characteristics", (route) => (fail ? route.fulfill({ status: 500, json: { error: "The disk is on fire" } }) : route.continue()));
    await openDiagram(page, "landscape");
    await page.evaluate(() => (window.location.hash = "#/d/landscape?p=characteristics"));
    await expect(page.getByTestId("characteristics-page")).toContainText("Could not load the table:");
    fail = false;
    await page.getByRole("button", { name: "Try again" }).click();
    await expect(page.getByTestId("characteristics-table")).toBeVisible();
  });

  test("Only gaps, Search and a sort work on the rows that are there when they cannot be loaded again", async ({ page, server }) => {
    await openTable(page);
    const all = await tableRows(page).count();
    await page.route("**/api/characteristics", (route) => route.fulfill({ status: 500, json: { detail: "The disk is on fire" } }));
    await rate(server, APP, { name: "Elasticity", rating: 2 });
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await expect(page.getByTestId("characteristics-page")).toContainText("Could not load the table: The disk is on fire");
    await page.getByTestId("characteristics-only-gaps").check();
    await expect.poll(() => tableRows(page).count()).toBeLessThan(all);
    expect((await gaps(page)).every((g) => g === null || g > 0)).toBe(true);
    await page.getByTestId("characteristics-only-gaps").uncheck();
    await expect(tableRows(page)).toHaveCount(all);
    await page.getByTestId("characteristics-search").fill("scalability");
    await expect.poll(() => tableRows(page).count()).toBeLessThan(all);
  });
});

test("a table wider than its box shows that there is more beyond a side, and the keyboard reaches it", async ({ page }) => {
  await page.setViewportSize({ width: 760, height: 900 });
  await openTable(page, PAY);
  const box = page.getByRole("region", { name: "Table of characteristics" });
  expect(await box.evaluate((e) => e.scrollWidth - e.clientWidth)).toBeGreaterThan(100);
  // Two lights that stay at the sides, under two covers that move with the table and hide them where it ends.
  await expect(box).toHaveCSS("background-attachment", "local, local, scroll, scroll");
  await box.focus();
  await page.keyboard.press("ArrowRight");
  await expect.poll(() => box.evaluate((e) => e.scrollLeft)).toBeGreaterThan(0);
});

test.describe("the list of characteristics", () => {
  const openDialog = async (page: Page) => {
    await openDiagram(page, "landscape");
    // The dock stays open across a move to the table and back.
    if ((await page.getByTestId("dock-char").getAttribute("aria-expanded")) !== "true") await page.getByTestId("dock-char").click();
    await page.getByTestId("edit-characteristics").click();
    await expect(page.getByRole("dialog")).toBeVisible();
  };
  const indexOf = async (server: Parameters<typeof api>[0], name: string) => ((await api(server, "/state")).characteristics as { name: string }[]).findIndex((c) => c.name === name);

  test("Quality groups a row under Qualities, How it is measured is kept, and a rename keeps the ratings", async ({ page, server }) => {
    const security = await indexOf(server, "Security");
    const scalability = await indexOf(server, "Scalability");
    await openDialog(page);
    await page.getByTestId(`char-quality-${security}`).check();
    await page.getByTestId(`char-measure-${security}`).fill("Open findings of the scan");
    await page.getByTestId(`char-name-${scalability}`).fill("Scaling");
    await page.getByTestId("char-save").click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    expect(storedRow(server, APP, "Scaling")?.rating).toBe(3);
    expect(storedRow(server, APP, "Scalability")).toBeUndefined();

    await openTable(page, APP);
    await expect(page.getByTestId("rating-value-Scaling")).toHaveValue("3");
    const names = await page.getByTestId("characteristics-table").locator("tbody tr").allTextContents();
    const group = names.findIndex((t) => t === "Qualities");
    expect(group).toBeGreaterThan(0);
    expect(names.findIndex((t) => t.startsWith("Security"))).toBeGreaterThan(group);
    expect(names.findIndex((t) => t.startsWith("Scaling"))).toBeLessThan(group);
    await page.getByTestId("char-more-Security").click();
    await expect(page.getByTestId("char-details-Security")).toContainText("Open findings of the scan");

    // Kept through another save of the dialog that changes something else.
    await page.getByTestId("characteristics-close").click();
    await openDialog(page);
    await expect(page.getByTestId(`char-measure-${security}`)).toHaveValue("Open findings of the scan");
    await expect(page.getByTestId(`char-quality-${security}`)).toBeChecked();
  });

  test("an entry without a name is not dropped: Save says what to do, and Remove deletes it", async ({ page, server }) => {
    const before = ((await api(server, "/state")).characteristics as { name: string }[]).length;
    const simplicity = await indexOf(server, "Simplicity");
    await openDialog(page);
    await page.getByTestId(`char-name-${simplicity}`).fill("");
    await page.getByTestId("char-save").click();
    await expect(page.getByRole("dialog")).toContainText('"Simplicity" needs a name.');
    expect(await indexOf(server, "Simplicity")).toBe(simplicity);
    // An added entry that only says it is a quality says something.
    await page.getByTestId(`char-name-${simplicity}`).fill("Simplicity");
    await page.getByTestId("char-add").click();
    await page.getByTestId(`char-quality-${before}`).check();
    await page.getByTestId("char-save").click();
    await expect(page.getByRole("dialog")).toContainText("This entry needs a name.");
    // One with nothing in it is nothing.
    await page.getByTestId(`char-quality-${before}`).uncheck();
    await page.getByTestId("char-save").click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    expect(((await api(server, "/state")).characteristics as unknown[]).length).toBe(before);
  });

  test("a new entry with the name of one just removed starts empty", async ({ page, server }) => {
    const list = (await api(server, "/state")).characteristics as { name: string; description: string }[];
    const at = await indexOf(server, "Security");
    await send(
      server,
      "PUT",
      "/characteristics",
      list.map((x) => (x.name === "Security" ? { ...x, category: "quality", measure: "Open findings of the scan" } : x)),
    );
    await openDialog(page);
    await page
      .getByTestId(`char-measure-${at}`)
      .locator("xpath=ancestor::*[.//button][1]")
      .getByRole("button", { name: /^Remove/ })
      .click();
    await page.getByTestId("char-add").click();
    await page.getByTestId(`char-name-${list.length - 1}`).fill("Security");
    await page.getByTestId("char-save").click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    const now = ((await api(server, "/state")).characteristics as { name: string; category?: string; measure?: string }[]).find((x) => x.name === "Security")!;
    expect([now.category ?? "", now.measure ?? ""]).toEqual(["", ""]);
  });

  test("a refusal of the server is said, and the dialog stays open with what was typed", async ({ page, server }) => {
    const scalability = await indexOf(server, "Scalability");
    const file = decisionFile(server, "0002");
    fs.writeFileSync(file, fs.readFileSync(file, "utf-8").replace(/^impacts: .*$/m, "impacts: [Scalability:+1, Speed:+1]"));
    await openDialog(page);
    await page.getByTestId(`char-name-${scalability}`).fill("Speed");
    await page.getByTestId("char-save").click();
    await expect(page.getByTestId("error")).toContainText("cannot be renamed");
    await expect(page.getByTestId(`char-name-${scalability}`)).toHaveValue("Speed");
    expect(storedRow(server, APP, "Scalability")?.rating).toBe(3);
  });
});

test("a screen reader hears the part and the characteristic for each cell, and the keyboard can pass a long table", async ({ page }) => {
  await openTable(page, APP);
  await expect(page.getByTestId("char-row-Scalability").getByRole("rowheader")).toHaveAttribute("abbr", "Scalability");
  await expect(page.getByTestId("characteristics-skip")).toHaveCount(0);
  await openTable(page);
  await expect(page.getByTestId(`char-row-${APP}-Scalability`).getByRole("rowheader")).toHaveCount(2);
  await page.getByTestId("characteristics-markdown").focus();
  await page.keyboard.press("Tab");
  await expect(page.getByTestId("characteristics-skip")).toBeFocused();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Tab");
  expect(await page.evaluate(() => !!document.activeElement?.closest('[data-testid="characteristics-table"]'))).toBe(false);
});

test.describe("expected impact in a decision", () => {
  const openDecision = async (page: Page, id: string) => {
    await openDiagram(page, "landscape");
    await page.evaluate((to) => (window.location.hash = to), `#/d/landscape?p=decisions/${id}`);
    await expect(page.getByTestId("decision-record")).toBeVisible();
  };

  test("is added, changed and removed in the editor and saved in the decision file", async ({ page, server }) => {
    await openDecision(page, "0007");
    await page.getByTestId("decision-edit").click();
    await page.getByTestId("impact-0-value").fill("2");
    await page.getByTestId("impact-1-remove").click();
    await page.getByTestId("impact-add").click();
    await page.getByTestId("impact-1-name").selectOption("Scalability");
    await page.getByTestId("impact-1-value").fill("-0.25");
    await page.getByTestId("decision-save").click();
    await expect(page.getByTestId("decision-editor")).toHaveCount(0);
    expect(fs.readFileSync(decisionFile(server, "0007"), "utf-8")).toContain("impacts: [Availability:+2, Scalability:-0.25]");
    await expect(page.getByTestId("decision-impacts")).toContainText("Availability +2");
  });

  test("a row that is not filled in keeps the save back and gets the focus; a removed one gives the focus on", async ({ page, server }) => {
    const file = decisionFile(server, "0007");
    const before = fs.readFileSync(file, "utf-8");
    await openDecision(page, "0007");
    await page.getByTestId("decision-edit").click();
    await page.getByTestId("impact-add").click();
    await page.getByTestId("impact-2-value").fill("1");
    await page.getByTestId("decision-save").click();
    await expect(page.getByTestId("impact-2-name")).toBeFocused();
    await expect(page.getByTestId("impact-2-name")).toHaveAttribute("aria-invalid", "true");
    await expect(page.getByTestId("impact-2-value")).not.toHaveAttribute("aria-invalid", "true");
    expect(fs.readFileSync(file, "utf-8")).toBe(before);
    await page.getByTestId("impact-2-remove").click();
    await expect(page.getByTestId("impact-add")).toBeFocused();
    await page.getByTestId("impact-0-remove").click();
    await expect(page.getByTestId("impact-0-remove")).toBeFocused();
    // An added row with nothing in it is nothing.
    await page.getByTestId("impact-add").click();
    await page.getByTestId("decision-save").click();
    await expect(page.getByTestId("decision-editor")).toHaveCount(0);
    expect(
      fs
        .readFileSync(file, "utf-8")
        .match(/^impacts: .*$/m)![0]
        .split(","),
    ).toHaveLength(1);
  });

  test("a line that is no list is shown as written and survives a save of another field", async ({ page, server }) => {
    const file = decisionFile(server, "0007");
    fs.writeFileSync(file, fs.readFileSync(file, "utf-8").replace(/^impacts: .*$/m, "impacts: nonsense"));
    await openDecision(page, "0007");
    await expect(page.getByTestId("decision-impacts")).toContainText("nonsense");
    await page.getByTestId("decision-edit").click();
    await expect(page.getByTestId("impact-unread")).toContainText("nonsense");
    await page.getByTestId("decision-title").fill("Keep sessions in the shared cache");
    await page.getByTestId("decision-save").click();
    await expect(page.getByTestId("decision-editor")).toHaveCount(0);
    const text = fs.readFileSync(file, "utf-8");
    expect(text).toContain("Keep sessions in the shared cache");
    expect(text).toMatch(/^impacts: nonsense$/m);

    // Replaced with nothing it goes, and the editor says so before.
    await page.getByTestId("decision-edit").click();
    await page.getByTestId("impact-replace").click();
    await expect(page.getByTestId("impact-gone")).toContainText("saving takes away what is written");
    await page.getByTestId("impact-add").click();
    await expect(page.getByTestId("impact-gone")).toHaveCount(0);
    await page.getByTestId("impact-0-remove").click();
    await expect(page.getByTestId("impact-gone")).toBeVisible();
    await page.getByTestId("decision-save").click();
    await expect(page.getByTestId("decision-editor")).toHaveCount(0);
    expect(fs.readFileSync(file, "utf-8")).not.toMatch(/^impacts:/m);
  });

  test("a name that is no longer in the list can stay", async ({ page, server }) => {
    const file = decisionFile(server, "0007");
    fs.writeFileSync(file, fs.readFileSync(file, "utf-8").replace(/^impacts: .*$/m, "impacts: [Speed:+1]"));
    await openDecision(page, "0007");
    await page.getByTestId("decision-edit").click();
    await page.getByTestId("decision-title").fill("Keep sessions elsewhere");
    await page.getByTestId("impact-add").click();
    await page.getByTestId("impact-1-name").selectOption("Security");
    await page.getByTestId("impact-1-value").fill("1");
    await page.getByTestId("decision-save").click();
    await expect(page.getByTestId("decision-editor")).toHaveCount(0);
    expect(fs.readFileSync(file, "utf-8")).toContain("impacts: [Speed:+1, Security:+1]");
  });
});

/** The table is there, and nothing in it can be changed. */
async function onlyText(page: Page): Promise<void> {
  const table = page.getByTestId("characteristics-table");
  await expect(table).toBeVisible();
  await expect(page.getByTestId("char-row-Availability")).toContainText("Availability");
  await expect(table.locator("input, textarea, select, [role=radio]")).toHaveCount(0);
  await expect(table.getByRole("button", { name: /^Driving:/ })).toHaveCount(0);
}
/** Stars can be changed here. */
async function controls(page: Page): Promise<void> {
  await expect(page.getByTestId("rate-Availability-3")).toBeVisible();
  await expect(page.getByTestId("need-value-Availability")).toBeEditable();
}

test.describe("on a read-only server", () => {
  test.use({ readOnly: true });
  test("the table is text", async ({ page }) => {
    await openTable(page, APP);
    await onlyText(page);
    await expect(page.getByTestId("char-row-Availability")).toContainText("4.5");
  });
});

test("a git version shows text, and main shows the controls again", async ({ page, server }) => {
  repo(server);
  await page.reload();
  await openTable(page, APP);
  await page.getByTestId("version-showing").selectOption("ref:main");
  await onlyText(page);
  await page.getByTestId("version-showing").selectOption("main");
  await controls(page);
});

test.describe("with sign-in", () => {
  test.use({ users: { list: ROLE_USERS } });
  const hash = `#/d/landscape?p=characteristics/${APP}`;

  test("a person with draft.edit and no edit sees text on main and controls in a draft", async ({ page, server }) => {
    const made = await callAs(server, "engineer", "POST", "/drafts", { body: { title: "Mine" } });
    expect(made.status).toBe(200);
    await signIn(page, "engineer");
    await openDiagram(page, "landscape");
    await page.evaluate((to) => (window.location.hash = to), hash);
    await onlyText(page);
    await page.getByTestId("version-showing").selectOption(`draft:${made.json.id}`);
    await controls(page);
    await page.getByTestId("rate-Elasticity-4").click();
    await waitUntil(async () => storedRow(server, APP, "Elasticity", made.json.id)?.rating === 4);
    expect(storedRow(server, APP, "Elasticity")).toBeUndefined();
    await page.getByTestId("char-more-Elasticity").click();
    await expect(page.getByTestId("char-details-Elasticity")).toContainText("Last changed by engineer on ");
    await expect(page.getByTestId("characteristics-table").locator("tbody tr:not(.char-details-row)")).not.toContainText(["engineer"]);
  });

  test("a person with no permission to edit sees text", async ({ page }) => {
    await signIn(page, "viewer");
    await openDiagram(page, "landscape");
    await page.evaluate((to) => (window.location.hash = to), hash);
    await onlyText(page);
  });
});

/** The demo exported with a date and without one. */
const exported = plain.extend<object, { sites: { dated: string; undated: string } | null }>({
  sites: [
    // eslint-disable-next-line no-empty-pattern
    async ({}, use) => {
      if (!exportAssetsDir()) return use(null);
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dp-e2e-chars-"));
      const root = path.join(dir, "project");
      initProject(root, { demo: true });
      fs.rmSync(path.join(root, "architecture", "drafts"), { recursive: true, force: true });
      const make = async (name: string, date?: string) => {
        const result = await exportHtml({ root, out: path.join(dir, name), ...(date ? { date } : {}) });
        writeExport(result.outDir, result.files);
        return `file://${path.join(dir, name)}/index.html`;
      };
      await use({ dated: await make("dated", "2026-12-01"), undated: await make("undated") });
      fs.rmSync(dir, { recursive: true, force: true });
    },
    { scope: "worker" },
  ],
});

exported.describe("an exported page", () => {
  for (const which of ["dated", "undated"] as const)
    exported(`has the table with no pickers and no controls (${which})`, async ({ page, sites }) => {
      exported.skip(!sites, "The export UI is not built (static-export/)");
      const w = watch(page);
      const site = { url: sites![which], project: "", out: "" };
      await openSite(page, site, `#/d/landscape?p=characteristics/${APP}`);
      await onlyText(page);
      await expect(page.getByTestId("version-showing")).toHaveCount(0);
      await expect(page.getByTestId("version-compared")).toHaveCount(0);
      await page.getByTestId("characteristics-part").selectOption("");
      await expect(tableRows(page).first()).toBeVisible();
      await expect(page.getByTestId("characteristics-table").locator("input, textarea, [role=radio]")).toHaveCount(0);
      // The whole model: it holds the one rating of the demo that has a day.
      await expect(page.getByTestId("vitality-rating-age")).toContainText(which === "dated" ? /\d+ days?/ : "not counted: this export has no date");
      await expect(page.getByTestId("vitality-decision-age")).toContainText(which === "dated" ? /\d+ days?/ : "not counted: this export has no date");
      expect(await page.evaluate(() => (window as { __DP_EXPORT_MISSES__?: string[] }).__DP_EXPORT_MISSES__ ?? [])).toEqual([]);
      expect(w.bad).toEqual([]);
      expect(w.errors).toEqual([]);
    });
});

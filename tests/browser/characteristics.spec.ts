/** The characteristics table in the browser (Wave 9, MOD-14): the ways in, editing stars, the gap, the details of a row, hints, vitality, the settings dialog, decisions, who may edit and the static export. */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Page } from "@playwright/test";
import { BANK_DIR, exportAssetsDir, initProject } from "../../src/core/project.js";
import { exportHtml, writeExport } from "../../src/export/exportHtml.js";
import type { MetricsResponse } from "../../src/shared/types.js";
import { api, callAs, expect, node, openDiagram, openPart, plain, ROLE_USERS, signIn, test, waitUntil, type Server } from "./fixtures.js";
import { openSite, watch } from "./exportSite.js";
import {
  APP,
  BANK,
  decisionFile,
  gapLine,
  gate,
  newDraft,
  openTable,
  PAY,
  pointAt,
  quiet,
  rate,
  repo,
  send,
  setStars,
  spot,
  stored,
  storedRow,
  tableRows,
  writeRatings,
} from "./characteristicsHelpers.js";

const KEY = "containers-internet-banking-system";

/** Needed minus current of each row that shows both, null for the others: the order "biggest gap first" goes by it. */
const gaps = (page: Page) =>
  tableRows(page).evaluateAll((rows) =>
    rows.map((row) => {
      const [needed, current] = ["need-value-", "rating-value-"].map((id) => parseFloat(row.querySelector(`[data-testid^="${id}"]`)!.textContent!));
      return Number.isNaN(needed) || Number.isNaN(current) ? null : needed! - current!;
    }),
  );
/** What the row of a characteristic has on disk becomes this. */
const rated = (server: Server, id: string, name: string, rating: number | undefined) => waitUntil(async () => storedRow(server, id, name)?.rating === rating);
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
  const workspace = (server: Server) => fs.readFileSync(path.join(server.root, "architecture", "workspace.json"), "utf-8");
  const number = (page: Page, row: string, kind: "rating" | "need" = "rating") => page.getByTestId(`${kind}-value-${row}`);
  /** How much of the row of stars is filled, from 0 to 1. */
  const filled = (page: Page, id: string) =>
    page
      .getByTestId(id)
      .locator(".stars-full")
      .evaluate((e) => 1 - parseFloat(getComputedStyle(e).clipPath.split(" ")[1]!) / 100);

  test("by click, whole ones and quarters, each saved in workspace.json", async ({ page, server }) => {
    await openTable(page, APP);
    await setStars(page, "rate-Elasticity", 4);
    await rated(server, APP, "Elasticity", 4);
    await setStars(page, "need-Elasticity", 5);
    await waitUntil(async () => storedRow(server, APP, "Elasticity")?.target === 5);
    // The table is read again after a save: the gap shows that both have come back.
    const gap = await gapLine(page, "Elasticity");
    await expect(gap).toHaveText("1 short");
    await setStars(page, "rate-Elasticity", 4.25);
    await rated(server, APP, "Elasticity", 4.25);
    await expect(gap).toHaveText("0.75 short");
    await setStars(page, "need-Elasticity", 4.75);
    await waitUntil(async () => storedRow(server, APP, "Elasticity")?.target === 4.75);
    // A change of the stars says who and when.
    expect(storedRow(server, APP, "Elasticity")!.by).toBeTruthy();
    expect(storedRow(server, APP, "Elasticity")!.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    await page.reload();
    await expect(number(page, "Elasticity")).toHaveText("4.25");
    await expect(page.getByTestId("need-value-Elasticity")).toHaveText("4.75");
  });

  test("every place in the five stars shows the value that a click there sets, never below 1", async ({ page, server }) => {
    await openTable(page, APP);
    for (let v = 1; v <= 5; v += 0.25) {
      await pointAt(page, "rate-Elasticity", v);
      await expect(number(page, "Elasticity")).toHaveText(String(v));
    }
    const box = (await page.getByTestId("rate-Elasticity").boundingBox())!;
    await page.getByTestId("rate-Elasticity").click({ position: { x: 1, y: box.height / 2 } });
    await rated(server, APP, "Elasticity", 1);
    // The right end of a star is the whole star.
    await page.getByTestId("rate-Elasticity").click({ position: { x: (box.width * 2.7) / 5, y: box.height / 2 } });
    await rated(server, APP, "Elasticity", 3);
  });

  test("pointing only shows a value: nothing is sent, and leaving takes it back", async ({ page, server }) => {
    await openTable(page, APP);
    const before = workspace(server);
    let sent = 0;
    page.on("request", (r) => void (r.method() !== "GET" && sent++));
    const stars = page.getByTestId("rate-Scalability");
    const control = page.getByTestId("char-row-Scalability").locator(".stars-pick.current");
    await expect.poll(() => filled(page, "rate-Scalability")).toBeCloseTo(3 / 5, 5);
    await pointAt(page, "rate-Scalability", 4.5);
    await expect(number(page, "Scalability")).toHaveText("4.5");
    await expect(control).toHaveClass(/pending/);
    // A pointer that happens to lie there says nothing to a screen reader, and is not what the keys work on.
    await expect(stars).toHaveAttribute("aria-valuetext", "3 of 5");
    await expect(stars).toHaveAttribute("aria-valuenow", "3");
    await expect.poll(() => filled(page, "rate-Scalability")).toBeGreaterThan(4.4 / 5);
    // On the value it has there is nothing to set.
    await pointAt(page, "rate-Scalability", 3);
    await expect(control).not.toHaveClass(/pending/);
    await pointAt(page, "rate-Scalability", 1.25);
    await expect(number(page, "Scalability")).toHaveText("1.25");
    await page.getByTestId("characteristics-csv").hover();
    await expect(number(page, "Scalability")).toHaveText("3");
    await expect(stars).toHaveAttribute("aria-valuetext", "3 of 5");
    await expect(control).not.toHaveClass(/pending/);
    await expect.poll(() => filled(page, "rate-Scalability")).toBeCloseTo(3 / 5, 5);
    await quiet(page);
    expect(sent).toBe(0);
    expect(workspace(server)).toBe(before);
  });

  test("a pointer that lies on the stars does not decide what the keys set, and a click without a move sets what shows", async ({ page, server }) => {
    await openTable(page, APP);
    const stars = page.getByTestId("rate-Scalability");
    const before = workspace(server);
    await stars.focus();
    await pointAt(page, "rate-Scalability", 1.25);
    await expect(number(page, "Scalability")).toHaveText("1.25");
    for (const key of ["Enter", "Space"]) await page.keyboard.press(key);
    await expect(number(page, "Scalability")).toHaveText("3");
    await quiet(page);
    expect(workspace(server)).toBe(before);
    await pointAt(page, "rate-Scalability", 1.5);
    await page.keyboard.press("ArrowRight");
    await expect(number(page, "Scalability")).toHaveText("3.25");
    await page.mouse.down();
    await page.mouse.up();
    await rated(server, APP, "Scalability", 3.25);
  });

  test("what the keys chose stays when the mouse moves on the stars or leaves them, and Enter sets it", async ({ page, server }) => {
    await openTable(page, APP);
    const stars = page.getByTestId("need-Security");
    await expect(number(page, "Security", "need")).toHaveText("4.5"); // from the system
    await stars.focus();
    for (const key of ["Home", "PageUp"]) await page.keyboard.press(key);
    await pointAt(page, "need-Security", 4);
    await expect(number(page, "Security", "need")).toHaveText("4");
    await expect(stars).toHaveAttribute("aria-valuetext", "2 of 5, not set yet: Enter sets it");
    await page.getByTestId("characteristics-csv").hover();
    await expect(number(page, "Security", "need")).toHaveText("2");
    await pointAt(page, "need-Security", 3);
    await page.keyboard.press("Enter");
    await waitUntil(async () => storedRow(server, APP, "Security")?.target === 2);
  });

  test("a value that was taken back is not set by a click: the click sets where the pointer is", async ({ page, server }) => {
    await openTable(page, APP);
    await page.getByTestId("rate-Scalability").focus();
    await pointAt(page, "rate-Scalability", 2);
    for (const key of ["End", "Escape"]) await page.keyboard.press(key);
    await expect(number(page, "Scalability")).toHaveText("3");
    await page.mouse.down();
    await page.mouse.up();
    await rated(server, APP, "Scalability", 2);
  });

  test("Ctrl+S on stars that the keys chose says that they are not set, not that everything is saved", async ({ page, server }) => {
    await openTable(page, APP);
    const before = workspace(server);
    await page.getByTestId("rate-Scalability").focus();
    await page.keyboard.press("PageUp");
    await page.keyboard.press("ControlOrMeta+s");
    await expect(page.getByTestId("toast-info")).toContainText("These stars are not set yet. Press Enter to set them.");
    await expect(number(page, "Scalability")).toHaveText("4");
    expect(workspace(server)).toBe(before);
    await page.keyboard.press("Enter");
    await rated(server, APP, "Scalability", 4);
  });

  test("a click on the value it has sends nothing", async ({ page, server }) => {
    await openTable(page, APP);
    const before = workspace(server);
    let sent = 0;
    page.on("request", (r) => void (r.method() !== "GET" && sent++));
    await setStars(page, "rate-Scalability", 3);
    await quiet(page);
    expect(sent).toBe(0);
    expect(workspace(server)).toBe(before);
  });

  test("the × takes the stars away, and is there only where there are some", async ({ page, server }) => {
    await openTable(page, APP);
    await expect(page.getByTestId("rating-clear-Elasticity")).toHaveCount(0);
    await setStars(page, "rate-Elasticity", 4);
    await rated(server, APP, "Elasticity", 4);
    const clear = page.getByRole("button", { name: "Take the current stars away: Elasticity" });
    await clear.click();
    await waitUntil(async () => storedRow(server, APP, "Elasticity") === undefined);
    await expect(number(page, "Elasticity")).toHaveText("–");
    await expect(clear).toHaveCount(0);
    // It went with the stars: the focus is not lost.
    await expect(page.getByTestId("rate-Elasticity")).toBeFocused();
    // By keyboard it comes right after the stars.
    await page.getByTestId("rate-Scalability").focus();
    await page.keyboard.press("Tab");
    await expect(page.getByTestId("rating-clear-Scalability")).toBeFocused();
    await page.keyboard.press("Enter");
    await rated(server, APP, "Scalability", undefined);
  });

  test("a value that a key shows right after a click is kept while the table is read again", async ({ page, server }) => {
    await openTable(page, APP);
    const read = gate();
    await page.route("**/api/characteristics", async (route) => {
      await read.until;
      await route.continue();
    });
    await setStars(page, "rate-Elasticity", 4);
    await rated(server, APP, "Elasticity", 4);
    await page.keyboard.press("ArrowRight");
    await expect(number(page, "Elasticity")).toHaveText("4.25");
    const answered = page.waitForResponse("**/api/characteristics");
    read.open();
    await answered;
    await quiet(page);
    await expect(number(page, "Elasticity")).toHaveText("4.25");
    await page.keyboard.press("Escape");
    await expect(number(page, "Elasticity")).toHaveText("4");
  });

  test("by keyboard: one Tab stop, the keys only show a value, Enter and Space set it, Delete clears", async ({ page, server }) => {
    await openTable(page, APP);
    const stars = page.getByRole("slider", { name: "Elasticity, current stars" });
    await expect(page.getByTestId("char-row-Elasticity").getByRole("slider")).toHaveCount(2);
    await expect(stars).toHaveAttribute("aria-valuemin", "0");
    await expect(stars).toHaveAttribute("aria-valuemax", "5");
    await expect(stars).toHaveAttribute("aria-valuetext", "not rated");
    await expect(stars).toHaveAttribute("aria-valuenow", "0");
    let sent = 0;
    page.on("request", (r) => void (r.method() === "PATCH" && sent++));
    await stars.focus();
    // With nothing chosen there is nothing to set.
    await page.keyboard.press("Enter");
    const steps: [string, string][] = [
      ["ArrowRight", "1"],
      ["ArrowRight", "1.25"],
      ["ArrowUp", "1.5"],
      ["ArrowLeft", "1.25"],
      ["ArrowDown", "1"],
      ["ArrowDown", "1"],
      ["PageUp", "2"],
      ["End", "5"],
      ["ArrowRight", "5"],
      ["PageDown", "4"],
      ["Home", "1"],
      ["PageUp", "2"],
    ];
    for (const [key, value] of steps) {
      await page.keyboard.press(key);
      await expect(number(page, "Elasticity"), key).toHaveText(value);
      await expect(stars).toHaveAttribute("aria-valuenow", value);
      await expect(stars).toHaveAttribute("aria-valuetext", `${value} of 5, not set yet: Enter sets it`);
    }
    await quiet(page);
    expect(sent).toBe(0);
    await page.keyboard.press("Enter");
    await rated(server, APP, "Elasticity", 2);
    await expect(stars).toHaveAttribute("aria-valuetext", "2 of 5");
    await expect(stars).toBeFocused();
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("Space");
    await rated(server, APP, "Elasticity", 2.25);
    // Enter on what is set sends nothing.
    await quiet(page);
    await page.keyboard.press("Enter");
    await quiet(page);
    expect(sent).toBe(2);
    // A click with no place, as a screen reader makes one, sets what shows, not what its missing place would mean.
    await page.keyboard.press("PageUp");
    await stars.evaluate((e: HTMLElement) => e.click());
    await rated(server, APP, "Elasticity", 3.25);
    await page.keyboard.press("Delete");
    await waitUntil(async () => storedRow(server, APP, "Elasticity") === undefined);
    await expect(number(page, "Elasticity")).toHaveText("–");
  });

  test("a pen that leaves before its click, and a mouse that slips off the stars and comes back, set what they press", async ({ page, server }) => {
    await openTable(page, APP);
    const stars = page.getByTestId("rate-Elasticity");
    const four = await spot(page, "rate-Elasticity", 4);
    // A pen that cannot hover: the browser says that it left when it is lifted, and the click comes after that.
    await stars.evaluate((e: HTMLElement, at) => {
      const box = e.getBoundingClientRect();
      const where = { bubbles: true, cancelable: true, clientX: box.left + at.position.x, clientY: box.top + at.position.y, button: 0, detail: 1, pointerType: "pen", pointerId: 7 };
      for (const type of ["pointerover", "pointerdown", "pointerup", "pointerout"]) e.dispatchEvent(new PointerEvent(type, { ...where, relatedTarget: null }));
      e.dispatchEvent(new PointerEvent("click", where));
    }, four);
    await rated(server, APP, "Elasticity", 4);
    const box = (await stars.boundingBox())!;
    const two = await spot(page, "rate-Elasticity", 2);
    const [x, y] = [box.x + two.position.x, box.y + two.position.y];
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x, y + 40);
    await page.mouse.move(x, y);
    await page.mouse.up();
    await rated(server, APP, "Elasticity", 2);
    // Let go elsewhere it sets nothing, and a click without a place that comes later is not taken for one with a place.
    await page.mouse.move(box.x + four.position.x, y);
    await page.mouse.down();
    await page.mouse.move(x, y + 40);
    await page.mouse.up();
    await stars.evaluate((e: HTMLElement) => e.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1, clientX: 0, clientY: 0 })));
    await quiet(page);
    await rated(server, APP, "Elasticity", 2);
  });

  test("Escape takes the value back and the page stays; the next one closes it", async ({ page, server }) => {
    await openTable(page, APP);
    const before = workspace(server);
    await page.getByTestId("rate-Scalability").focus();
    await page.keyboard.press("PageUp");
    await expect(number(page, "Scalability")).toHaveText("4");
    await page.keyboard.press("Escape");
    await expect(number(page, "Scalability")).toHaveText("3");
    await expect(page.getByTestId("characteristics-page")).toBeVisible();
    await expect(page.getByTestId("rate-Scalability")).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("characteristics-page")).toHaveCount(0);
    expect(workspace(server)).toBe(before);
  });

  test("leaving the stars by keyboard takes the value back", async ({ page, server }) => {
    await openTable(page, APP);
    const before = workspace(server);
    await page.getByTestId("rate-Scalability").focus();
    await page.keyboard.press("End");
    await expect(number(page, "Scalability")).toHaveText("5");
    await page.keyboard.press("Tab");
    await expect(number(page, "Scalability")).toHaveText("3");
    await quiet(page);
    expect(workspace(server)).toBe(before);
  });

  test("the keys of the stars do not reach the box that is selected on the diagram", async ({ page, server }) => {
    await openDiagram(page, "landscape");
    await node(page, BANK).click();
    await page.getByTestId("open-characteristics").click();
    const before = workspace(server);
    await page.getByTestId("rate-Elasticity").focus();
    for (const key of ["ArrowRight", "ArrowUp", "Escape", "Delete", "Backspace"]) await page.keyboard.press(key);
    await quiet(page);
    await expect(page.getByRole("dialog")).toHaveCount(0);
    expect(workspace(server)).toBe(before);
  });

  test("a save that is refused brings the stored stars back", async ({ page, server }) => {
    await openTable(page, APP);
    const save = gate();
    await page.route("**/api/elements/**", async (route) => {
      await save.until;
      await route.fulfill({ status: 422, json: { detail: "Not today" } });
    });
    await setStars(page, "rate-Scalability", 5);
    await page.getByTestId("characteristics-csv").hover();
    // It shows at once, as one that is set.
    await expect(number(page, "Scalability")).toHaveText("5");
    save.open();
    await expect(page.getByTestId("error")).toContainText("Not today");
    await expect(number(page, "Scalability")).toHaveText("3");
    expect(storedRow(server, APP, "Scalability")?.rating).toBe(3);
  });

  test("a new value sweeps to its place, and with reduced motion it is there at once", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await openTable(page, APP);
    const full = page.getByTestId("rate-Scalability").locator(".stars-full");
    await expect(full).toHaveCSS("transition-property", /clip-path/);
    await expect(full).toHaveCSS("transition-duration", /^0\.2s/);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await expect(full).toHaveCSS("transition-property", "none");
    await pointAt(page, "rate-Scalability", 5);
    await expect(number(page, "Scalability")).toHaveText("5");
    expect(await filled(page, "rate-Scalability")).toBeCloseTo(1, 5);
  });

  test("what is typed as the reason is saved when the browser's Back leaves the page, and a value that only shows is not", async ({ page, server }) => {
    await openTable(page, APP);
    await page.getByRole("textbox", { name: "Elasticity, why" }).fill("Two instances are enough");
    await page.goBack();
    await expect(page.getByTestId("characteristics-page")).toHaveCount(0);
    await waitUntil(async () => storedRow(server, APP, "Elasticity")?.note === "Two instances are enough");
    await page.goForward();
    await page.getByTestId("rate-Elasticity").focus();
    await page.keyboard.press("End");
    await expect(number(page, "Elasticity")).toHaveText("5");
    await page.goBack();
    await expect(page.getByTestId("characteristics-page")).toHaveCount(0);
    await quiet(page);
    expect(storedRow(server, APP, "Elasticity")?.rating).toBeUndefined();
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
    await setStars(page, "rate-Elasticity", 2);
    await rated(server, APP, "Elasticity", 2);
    let release = (): void => undefined;
    const held = new Promise<void>((resolve) => (release = resolve));
    await page.route("**/api/elements/**", async (route) => {
      await held;
      await route.continue();
    });
    await setStars(page, "rate-Elasticity", 5);
    await page.keyboard.press("ControlOrMeta+z");
    release();
    await expect(number(page, "Elasticity")).toHaveText("2");
    await rated(server, APP, "Elasticity", 2);
  });

  test("an undo that waits for a star goes to the version it was pressed in, also when another is on screen by then", async ({ page, server }) => {
    const draft = await newDraft(server, "Option A");
    await rate(server, APP, { name: "Elasticity", rating: 3 }, draft);
    await page.reload();
    await openTable(page, APP);
    await setStars(page, "rate-Elasticity", 2);
    await rated(server, APP, "Elasticity", 2);
    await quiet(page);
    const save = gate();
    await page.route("**/api/elements/**", async (route) => {
      await save.until;
      await route.continue();
    });
    await setStars(page, "rate-Elasticity", 5);
    await page.keyboard.press("ControlOrMeta+z");
    await page.getByTestId("version-showing").selectOption(`draft:${draft}`);
    await expect(number(page, "Elasticity")).toHaveText("3");
    const undone = page.waitForResponse("**/api/undo");
    save.open();
    expect((await undone).ok()).toBe(true);
    expect(storedRow(server, APP, "Elasticity")?.rating).toBe(2);
    expect(storedRow(server, APP, "Elasticity", draft)?.rating).toBe(3);
  });

  test("an undo pressed before a star is refused takes back nothing else", async ({ page, server }) => {
    await openTable(page, APP);
    await setStars(page, "rate-Elasticity", 2);
    await rated(server, APP, "Elasticity", 2);
    await quiet(page);
    const save = gate();
    let undone = 0;
    page.on("request", (r) => void (r.url().endsWith("/api/undo") && undone++));
    await page.route("**/api/elements/**", async (route) => {
      await save.until;
      await route.fulfill({ status: 422, json: { detail: "Not today" } });
    });
    await setStars(page, "rate-Elasticity", 5);
    await page.keyboard.press("ControlOrMeta+z");
    save.open();
    await expect(page.getByTestId("error")).toContainText("Not today");
    await quiet(page);
    expect(undone).toBe(0);
    expect(storedRow(server, APP, "Elasticity")?.rating).toBe(2);
    await expect(number(page, "Elasticity")).toHaveText("2");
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
    await setStars(page, "rate-Elasticity", 2.5);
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
    await setStars(page, "rate-Elasticity", 4);
    await setStars(page, "rate-Simplicity", 2);
    await waitUntil(async () => storedRow(server, APP, "Elasticity")?.rating === 4 && storedRow(server, APP, "Simplicity")?.rating === 2);
    expect(storedRow(server, APP, "Testability")?.rating).toBe(1);
    await expect(number(page, "Testability")).toHaveText("1");
    await expect(number(page, "Elasticity")).toHaveText("4");
    await expect(number(page, "Simplicity")).toHaveText("2");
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
    await expect(row.getByRole("slider")).toHaveCount(0);
    await expect(row.locator("input")).toHaveCount(0);
    await expect(row.getByRole("button", { name: /^(Driving|Take the)/ })).toHaveCount(0);
    await expect(page.getByTestId("char-row-Security").getByRole("slider")).toHaveCount(2);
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

  test.describe("on a touch screen", () => {
    test.use({ hasTouch: true });
    test("a tap sets the value under the finger", async ({ page, server }) => {
      await openTable(page, APP);
      const stars = page.getByTestId("rate-Scalability");
      const box = (await stars.boundingBox())!;
      await stars.tap({ position: { x: (box.width * 4.8) / 5, y: box.height / 2 } });
      await rated(server, APP, "Scalability", 5);
      await stars.tap({ position: { x: (box.width * 1.3) / 5, y: box.height / 2 } });
      await rated(server, APP, "Scalability", 1.5);
      await page.getByTestId("rating-clear-Scalability").tap();
      await rated(server, APP, "Scalability", undefined);
    });
  });
});

test.describe("needed stars and the gap", () => {
  test("a container shows its system's needed stars, can set its own, and clearing brings the system's back", async ({ page, server }) => {
    await openTable(page, APP);
    const row = page.getByTestId("char-row-Security");
    const needed = page.getByTestId("need-value-Security");
    await expect(needed).toHaveText("4.5");
    await expect(row).toContainText("from the system");
    await expect(page.getByTestId("need-Security")).toHaveAttribute("aria-valuetext", "4.5 of 5, from the system");
    await expect(page.getByTestId("need-clear-Security")).toHaveCount(0);
    expect(storedRow(server, APP, "Security")?.target).toBeUndefined();
    await setStars(page, "need-Security", 3);
    await waitUntil(async () => storedRow(server, APP, "Security")?.target === 3);
    await expect(row).not.toContainText("from the system");
    await expect(await gapLine(page, "Security")).toHaveText("1 over");
    await page.getByRole("button", { name: "Take the needed stars away: Security" }).click();
    await waitUntil(async () => storedRow(server, APP, "Security")?.target === undefined);
    await expect(needed).toHaveText("4.5");
    await expect(row).toContainText("from the system");
  });

  test("a click on the system's needed stars makes them the part's own, also at the same value, and so does Enter", async ({ page, server }) => {
    await openTable(page, APP);
    const row = page.getByTestId("char-row-Security");
    await expect(row).toContainText("from the system");
    await pointAt(page, "need-Security", 4.5);
    await expect(row.locator(".stars-pick.needed")).toHaveClass(/pending/);
    await setStars(page, "need-Security", 4.5);
    await waitUntil(async () => storedRow(server, APP, "Security")?.target === 4.5);
    await expect(row).not.toContainText("from the system");
    await page.getByTestId("need-clear-Security").click();
    await waitUntil(async () => storedRow(server, APP, "Security")?.target === undefined);
    await expect(row).toContainText("from the system");
    await page.getByTestId("need-Security").press("Enter");
    await waitUntil(async () => storedRow(server, APP, "Security")?.target === 4.5);
  });

  test("the gap reads short, met and over, and says why where there is none", async ({ page, server }) => {
    await openTable(page, APP);
    await expect(await gapLine(page, "Availability")).toHaveText("0.5 short");
    await rate(server, APP, { name: "Scalability", rating: 2 });
    await rate(server, APP, { name: "Deployability", rating: 4 });
    await page.reload();
    await expect(await gapLine(page, "Scalability")).toHaveText("2 short");
    await expect(await gapLine(page, "Deployability")).toHaveText("met");
    await setStars(page, "rate-Deployability", 4.5);
    await expect(await gapLine(page, "Deployability")).toHaveText("0.5 over");
    await expect(await gapLine(page, "Testability")).toHaveText("Nothing needed");
    await expect(await gapLine(page, "Extensibility")).toHaveText("Not rated");
  });

  test("the gap has no column: it is in the details of a row, which go over the whole table", async ({ page }) => {
    for (const [part, row, columns] of [
      [APP, "Availability", ["Characteristic", "Needed", "Current", "Why", "Decisions"]],
      ["", `${APP}-Availability`, ["Part", "Characteristic", "Needed", "Current", "Why", "Decisions"]],
    ] as const) {
      await openTable(page, part);
      await expect(page.getByTestId("characteristics-table").locator("thead th")).toHaveText([...columns]);
      await expect(page.getByTestId("characteristics-table")).not.toContainText("0.5 short");
      await expect(await gapLine(page, row)).toHaveText("0.5 short");
      await expect(page.getByTestId("characteristics-table").locator(".char-details-row td")).toHaveAttribute("colspan", String(columns.length));
    }
  });

  test("the whole model lists the biggest gap first, sorts, searches, keeps only gaps, and a save moves no row", async ({ page, server }) => {
    await openTable(page);
    const first = await gaps(page);
    const numbered = first.filter((g): g is number => g !== null);
    expect(numbered.length).toBeGreaterThan(5);
    expect(first.slice(0, numbered.length)).toEqual([...numbered].sort((a, b) => b - a));
    await expect(page.getByTestId("characteristics-count")).toContainText("biggest gap first");

    const order = await rowIds(page);
    await setStars(page, "rate-database-Scalability", 5);
    await rated(server, "database", "Scalability", 5);
    await expect(await gapLine(page, "database-Scalability")).toHaveText("1 over");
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
    // Short of what is needed, or needed and not rated.
    const only = await gaps(page);
    const needed = await tableRows(page).locator('[data-testid^="need-value-"]').allTextContents();
    expect(only.length).toBeGreaterThan(0);
    expect(only.filter((gap, i) => (gap === null ? !(parseFloat(needed[i]!) > 0) : gap <= 0))).toEqual([]);
    await page.getByTestId("characteristics-only-gaps").uncheck();

    const parts = () => page.locator('[data-testid^="char-row-"] th .link').allTextContents();
    await page.getByTestId("characteristics-sort-part").click();
    await expect(page.locator('th[aria-sort="ascending"]')).toHaveText(/Part/);
    const up = await parts();
    expect(up).toEqual([...up].sort((a, b) => a.localeCompare(b)));
    await page.getByTestId("characteristics-sort-part").click();
    await expect(page.locator('th[aria-sort="descending"]')).toHaveText(/Part/);
    expect(await parts()).toEqual([...up].reverse());
    await page.getByTestId("characteristics-sort-rating").click();
    const down = (await tableRows(page).locator('[data-testid^="rating-value-"]').allTextContents()).map(parseFloat);
    const stars = down.filter((n) => !Number.isNaN(n));
    expect(stars.length).toBeGreaterThan(5);
    // What is not rated is last.
    expect(down.slice(0, stars.length)).toEqual([...stars].sort((a, b) => b - a));
    // Pressed twice more: as it was opened, the biggest gap first.
    await page.getByTestId("characteristics-sort-rating").click();
    await page.getByTestId("characteristics-sort-rating").click();
    await expect(page.getByTestId("characteristics-count")).toContainText("biggest gap first");
    const again = (await gaps(page)).filter((g): g is number => g !== null);
    expect(again).toEqual([...again].sort((a, b) => b - a));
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
    expect(csv).toMatch(/,Availability,4\.75,,4,0\.75,yes,Four replicas across two zones/);
    expect(csv).not.toContain("Ana Lima");
    expect(csv).not.toContain("2026-11-10");

    await page.getByTestId("characteristics-markdown").click();
    const markdown = await waitUntil(async () => {
      const t = await page.evaluate(() => navigator.clipboard.readText());
      return t.includes("Four replicas") ? t : "";
    });
    expect(markdown).toContain("| Characteristic |");
    expect(markdown).toContain("0.75 short");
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
  // Two shades that stay at the sides, under two covers that move with the table and hide them where it ends.
  await expect(box).toHaveCSS("background-attachment", "local, local, scroll, scroll");
  await box.focus();
  await page.keyboard.press("ArrowRight");
  await expect.poll(() => box.evaluate((e) => e.scrollLeft)).toBeGreaterThan(0);
});

test.describe("the width of the table, with both side panels open", () => {
  /** Each column of the header, by its left and right edge in the box that scrolls, and how wide that box is. */
  const edges = (page: Page) =>
    page.getByRole("region", { name: "Table of characteristics" }).evaluate((box) => {
      const { left, width } = box.getBoundingClientRect();
      const columns = [...box.querySelectorAll("thead th")].map((th) => [th.textContent!.trim(), [th.getBoundingClientRect().left - left, th.getBoundingClientRect().right - left]] as const);
      return { width, columns: Object.fromEntries(columns) as Record<string, readonly [number, number]> };
    });

  for (const part of ["", PAY])
    test(`${part ? "one part" : "the whole model"}: Why is whole at 1440 by 900 and begins in sight at 1100 by 800`, async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await openTable(page, part);
      await expect(page.getByTestId("panel")).toBeVisible();
      const wide = await edges(page);
      expect(wide.columns.Why![1]).toBeLessThanOrEqual(wide.width + 1);
      expect(wide.columns.Decisions![1]).toBeLessThanOrEqual(wide.width + 1);
      await page.setViewportSize({ width: 1100, height: 800 });
      await expect(page.getByTestId("panel")).toBeVisible();
      const narrow = await edges(page);
      expect(narrow.columns.Current![1]).toBeLessThan(narrow.width);
      expect(narrow.columns.Why![0]).toBeLessThan(narrow.width - 30);
    });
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
    await expect(page.getByTestId("rating-value-Scaling")).toHaveText("3");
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
    await openPart(page, "impacts");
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
    await openPart(page, "impacts");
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
    await openPart(page, "title");
    await page.getByTestId("decision-title").fill("Keep sessions in the shared cache");
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("decision-editor")).toHaveCount(0);
    const text = fs.readFileSync(file, "utf-8");
    expect(text).toContain("Keep sessions in the shared cache");
    expect(text).toMatch(/^impacts: nonsense$/m);

    // Replaced with nothing it goes, and its fields say so before.
    await openPart(page, "impacts");
    await expect(page.getByTestId("impact-unread")).toContainText("nonsense");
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
    await openPart(page, "title");
    await page.getByTestId("decision-title").fill("Keep sessions elsewhere");
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("decision-editor")).toHaveCount(0);
    await openPart(page, "impacts");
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
  await expect(table.locator("input, textarea, select, [role=radio], [role=slider]")).toHaveCount(0);
  await expect(table.getByRole("button", { name: /^(Driving:|Take the)/ })).toHaveCount(0);
}
/** Stars can be changed here. */
async function controls(page: Page): Promise<void> {
  await expect(page.getByTestId("rate-Availability")).toBeVisible();
  await expect(page.getByTestId("need-Availability")).toBeVisible();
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
    await setStars(page, "rate-Elasticity", 4);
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
      initProject(root, { demo: true, from: BANK_DIR });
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
      await expect(page.getByTestId("characteristics-table").locator("input, textarea, [role=radio], [role=slider]")).toHaveCount(0);
      // The whole model: it holds the one rating of the demo that has a day.
      await expect(page.getByTestId("vitality-rating-age")).toContainText(which === "dated" ? /\d+ days?/ : "not counted: this export has no date");
      await expect(page.getByTestId("vitality-decision-age")).toContainText(which === "dated" ? /\d+ days?/ : "not counted: this export has no date");
      expect(await page.evaluate(() => (window as { __DP_EXPORT_MISSES__?: string[] }).__DP_EXPORT_MISSES__ ?? [])).toEqual([]);
      expect(w.bad).toEqual([]);
      expect(w.errors).toEqual([]);
    });
});

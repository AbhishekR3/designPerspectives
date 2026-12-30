/** Scale: on a generated 100-container model a container diagram draws, zooms and takes a selection, and the pages Model, Dependencies, History and Decisions and the search, with all 5,000 lines too, answer a press or a key, within their time budgets. */

import path from "node:path";
import type { Page } from "@playwright/test";
import { atomicWrite } from "../../src/core/project.js";
import { dumpWorkspace } from "../../src/core/workspace.js";
import type { AppState, Diagram } from "../../src/shared/types.js";
import { changesOf, largeHistory, largeWorkspace, scaleFactor, SIZE_M, writeDecisions } from "../unit/largeModel.js";
import { cleanGit } from "./decisionHelpers.js";
import { expect, test, type Server } from "./fixtures.js";

/** Milliseconds from loading the page to the 20 boxes of the diagram being drawn: three times the time measured on arm64, Apple M6, 2026-12-16 (measured 835 to 853 ms in three runs; 3x is about 2,550 ms, rounded up to 3,000). */
const BUDGET_MS = 3000 * scaleFactor; // DP_SCALE_FACTOR multiplies it (see tests/unit/scale.test.ts)

/**
 * Milliseconds from the press on a box, or on its badge, until the result is painted: the fastest of up to three tries, about 5x the
 * time measured on arm64, Apple M6, 2026-12-29. Selecting the box with the most lines of that diagram (24 boxes, 356 lines) took 68 to
 * 82 ms from no selection, with the other boxes and lines faded; opening the menu of a badge took 21 to 36 ms (the 250 ms floor).
 */
const SELECT_BUDGET_MS = 400 * scaleFactor;
const MENU_BUDGET_MS = 250 * scaleFactor;
/**
 * All 5,000 lines of the search, behind their button, on the same computer on 2026-12-30: 25 to 27 ms from the press, 27 to 31 ms for an
 * arrow key in that list, 16 to 18 ms for a letter (the 250 ms floor for each).
 */
const LIST_BUDGET_MS = 250 * scaleFactor;

/**
 * Wave 38: the fastest of up to three tries on arm64, Apple M6, 2026-12-30, five runs, load average 3. At least 3x the time measured, and more
 * than the time taken with eight of these tests at once.
 *
 * A press until its result is painted. The page Model: open 47 to 48 ms, sort 29 to 33 ms, filter 26 to 28 ms. Dependencies of the system
 * with 2,002 lines 31 to 32 ms. Of 300 decisions: the page 42 to 44 ms, another one 32 to 34 ms, a part to change 26 to 31 ms. The rest of a
 * commit in History 31 ms.
 */
const PRESS_BUDGET_MS = 200 * scaleFactor;
/** A letter until its rows are painted: in the search of the page Model 12 to 16 ms, the slowest of 8 in the search 16 to 17 ms. */
const KEY_BUDGET_MS = 100 * scaleFactor;
/** The longest frame while the zoom goes out over both levels and in again (20 ms), and while the diagram is dragged far out (22 ms). */
const FRAME_BUDGET_MS = 75 * scaleFactor;
/** All 5,005 lines of the page Model on screen (396 to 404 ms), and sorted there (330 to 343 ms). */
const ALL_ROWS_BUDGET_MS = 1300 * scaleFactor;
/** With all of them on screen: a cell opened (101 to 110 ms), and a letter typed in it (41 to 45 ms). Each took about 3,000 ms before `position: relative` on `.cell-field` (pages.css). */
const CELL_BUDGET_MS = 400 * scaleFactor;
/** A part of one of 300 decisions saved (222 to 234 ms): the state and the decisions are read again after it. */
const SAVE_BUDGET_MS = 1200 * scaleFactor;
/** From loading the page to the 20 commits of the History page, 100 changes in each, which the server looks at for the first time (884 to 903 ms). One look, because the server keeps what it found: 6x. */
const HISTORY_BUDGET_MS = 6000 * scaleFactor;

test.use({ project: "empty" });

/** The time from the next press in the page, of a button or a key, until every selector of `shown` is on screen and a frame with it was painted. */
async function pressToPaint(page: Page, shown: string[], press: () => Promise<void>): Promise<number> {
  await page.evaluate((shown) => {
    (window as unknown as { dpPainted: Promise<number> }).dpPainted = new Promise((resolve) => {
      const pressed = () => {
        for (const kind of ["pointerdown", "keydown"]) window.removeEventListener(kind, pressed, { capture: true });
        const t0 = performance.now();
        const look = () => {
          // The task after the next frame runs once that frame is painted.
          if (shown.every((q) => document.querySelector(q)?.getClientRects().length)) requestAnimationFrame(() => setTimeout(() => resolve(performance.now() - t0)));
          else requestAnimationFrame(look);
        };
        look();
      };
      for (const kind of ["pointerdown", "keydown"]) window.addEventListener(kind, pressed, { capture: true });
    });
  }, shown);
  await press();
  return page.evaluate(() => (window as unknown as { dpPainted: Promise<number> }).dpPainted);
}

/** The fastest of up to three tries (as `timedBest` in tests/unit/scale.test.ts): other tests run beside this one. */
async function within(label: string, budget: number, attempt: () => Promise<number>): Promise<void> {
  let best = Infinity;
  for (let n = 0; n < 3 && !(best < budget); n++) best = Math.min(best, await attempt());
  console.info(`SCALE ${label}: ${Math.round(best)} ms (budget ${budget} ms)`);
  expect(best).toBeLessThan(budget);
}

/** The longest time that the page showed nothing new while `run` went on: 17 ms when each frame is on time. */
async function longestFrame(page: Page, run: () => Promise<void>): Promise<number> {
  await page.evaluate(() => {
    const w = window as unknown as { dpFrames: number[] | null };
    const frames: number[] = (w.dpFrames = []);
    let was = performance.now();
    const next = () => {
      const now = performance.now();
      frames.push(now - was);
      was = now;
      if (w.dpFrames) requestAnimationFrame(next);
    };
    requestAnimationFrame(next);
  });
  await run();
  return page.evaluate(async () => {
    const w = window as unknown as { dpFrames: number[] | null };
    for (let i = 0; i < 3; i++) await new Promise((r) => requestAnimationFrame(r));
    const longest = Math.max(...w.dpFrames!);
    w.dpFrames = null;
    return longest;
  });
}

const id = (testId: string): string => `[data-testid="${testId}"]`;

/** Put the large model into the project of `server`, with what `more` adds to its folder, and open a container diagram of it. */
async function openLarge(page: Page, server: Server, key = "containers-system-01", more: (root: string) => void = () => undefined): Promise<void> {
  atomicWrite(path.join(server.root, "architecture", "workspace.json"), dumpWorkspace(largeWorkspace(SIZE_M)));
  more(server.root);
  await page.goto(`${server.url}#/d/${key}`);
  await page.waitForFunction(() => document.querySelectorAll(".react-flow__node").length >= 20 && document.querySelectorAll(".react-flow__edge").length >= 20);
}

test("a container diagram of the 100-container model draws within its budget", async ({ page, server }) => {
  test.setTimeout(120_000);
  // The server reloads the model when its file changes on disk.
  atomicWrite(path.join(server.root, "architecture", "workspace.json"), dumpWorkspace(largeWorkspace(SIZE_M)));
  const t0 = performance.now();
  await page.goto(server.url);
  await page.getByTestId("breadcrumb").waitFor();
  await page.waitForFunction(() => /^#\/d\/./.test(window.location.hash));
  await page.evaluate(() => (window.location.hash = "#/d/containers-system-01"));
  await page.waitForFunction(() => window.location.hash === "#/d/containers-system-01" && document.querySelectorAll(".react-flow__node").length >= 20);
  const ms = performance.now() - t0;
  console.info(`SCALE browser container diagram: ${Math.round(ms)} ms (budget ${BUDGET_MS} ms)`);
  expect(await page.locator(".react-flow__node").count()).toBeGreaterThanOrEqual(20);
  expect(ms).toBeLessThan(BUDGET_MS);
});

test("selecting a box of the 100-container model, and opening its menu, are within their budgets", async ({ page, server }) => {
  test.setTimeout(120_000);
  atomicWrite(path.join(server.root, "architecture", "workspace.json"), dumpWorkspace(largeWorkspace(SIZE_M)));
  await page.goto(`${server.url}#/d/containers-system-01`);
  await page.waitForFunction(() => document.querySelectorAll(".react-flow__node").length >= 20);
  // The box with the most lines: selecting it colours the most lines.
  const diagram = (await (await page.request.get(`${server.url}api/diagrams/containers-system-01`)).json()) as Diagram;
  const lines = (id: string) => diagram.edges.filter((e) => e.source === id || e.target === id).length;
  const busiest = diagram.nodes.filter((n) => n.inScope).sort((a, b) => lines(b.id) - lines(a.id))[0]!.id;
  expect(lines(busiest)).toBeGreaterThanOrEqual(20);
  const box = page.locator(`.react-flow__node[data-id="${busiest}"]`);

  await within("browser box menu", MENU_BUDGET_MS, async () => {
    const ms = await pressToPaint(page, ['[role="menu"]'], () => box.locator("button.drill-mark").click());
    await page.keyboard.press("Escape");
    await expect(page.getByRole("menu")).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(page.locator(".c4-node.selected")).toHaveCount(0);
    return ms;
  });

  await within("browser select a box", SELECT_BUDGET_MS, async () => {
    await page.keyboard.press("Escape");
    await expect(page.locator(".c4-node.selected")).toHaveCount(0);
    return pressToPaint(page, [`.react-flow__node[data-id="${busiest}"] .c4-node.selected`, '[data-testid="object-panel"]', ".edge-label.focus-in, .edge-label.focus-out"], () => box.click());
  });
});

test("zooming over both levels of a large diagram, and dragging it far out, drop no frames", async ({ page, server }) => {
  test.setTimeout(120_000);
  await openLarge(page, server, "containers-system-02");
  const pane = (await page.locator(".react-flow__pane").boundingBox())!;
  const level = () => page.locator(".canvas").getAttribute("data-detail");
  const zoomNow = () => page.locator(".react-flow__viewport").evaluate((e) => Number(/scale\(([\d.]+)\)/.exec((e as HTMLElement).style.transform)![1]));
  /** Turn the wheel in small steps until the zoom is there, as a hand does. */
  const wheel = async (by: number, there: (zoom: number) => boolean) => {
    for (let i = 0; i < 200 && !there(await zoomNow()); i++) await page.mouse.wheel(0, by);
    expect(there(await zoomNow())).toBe(true);
  };
  await page.mouse.move(pane.x + pane.width / 2, pane.y + pane.height / 2);
  await wheel(-120, (z) => z >= 1);
  await within("browser zoom out and in again", FRAME_BUDGET_MS, async () => {
    const seen: (string | null)[] = [await level()];
    const longest = await longestFrame(page, async () => {
      await wheel(60, (z) => z <= 0.5);
      seen.push(await level());
      await wheel(60, (z) => z <= 0.25);
      seen.push(await level());
      await wheel(-60, (z) => z >= 1);
    });
    expect(seen).toEqual(["near", "middle", "far"]);
    return longest;
  });
  await wheel(60, (z) => z <= 0.25);
  const stands = () => page.locator(".react-flow__viewport").evaluate((e) => (e as HTMLElement).style.transform);
  /** A place where nothing is drawn, with room for the drag. */
  const free = await page.locator(".react-flow__pane").evaluate((pane) => {
    const { left, top, right, bottom } = pane.getBoundingClientRect();
    for (let y = top + 20; y < bottom - 120; y += 10) for (let x = left + 20; x < right - 180; x += 10) if (document.elementFromPoint(x, y) === pane) return { x, y };
    return null;
  });
  expect(free).not.toBeNull();
  const { x, y } = free!;
  await within("browser drag the diagram far out", FRAME_BUDGET_MS, async () => {
    const at = await stands();
    let moved = at;
    const longest = await longestFrame(page, async () => {
      await page.mouse.move(x, y);
      await page.mouse.down();
      for (let k = 1; k <= 30; k++) await page.mouse.move(x + k * 5, y + k * 3);
      moved = await stands();
      for (let k = 29; k >= 0; k--) await page.mouse.move(x + k * 5, y + k * 3);
      await page.mouse.up();
    });
    expect(moved).not.toBe(at);
    return longest;
  });
});

test("the page Model of the 100-container model opens, sorts, filters and searches within its budgets, and edits with every row shown", async ({ page, server }) => {
  test.setTimeout(120_000);
  await openLarge(page, server);
  const [table, search] = [page.getByTestId("model-table"), page.getByTestId("model-search")];
  const row = `${id("model-table")} tbody tr`;

  await within("browser open the page Model", PRESS_BUDGET_MS, async () => {
    if (await table.isVisible()) await page.getByTestId("model-close").click();
    await expect(table).toHaveCount(0);
    return pressToPaint(page, [`${row}:nth-child(100)`], () => page.getByTestId("model-btn").click());
  });
  /** Press the header of a column of text; `n`: how often that was done before. From A, from Z, then the order of the model. */
  const sort = (column: string, n: number) =>
    pressToPaint(page, [`${id("model-table")} th.col-${column}${['[aria-sort="ascending"]', '[aria-sort="descending"]', ":not([aria-sort])"][n % 3]}`], () =>
      page.getByTestId(`model-sort-${column}`).click(),
    );
  let n = 0;
  await within("browser sort 1,110 elements", PRESS_BUDGET_MS, () => sort("kind", n++));
  let on = false;
  await within("browser filter 1,110 elements", PRESS_BUDGET_MS, () => {
    on = !on;
    return pressToPaint(page, [`${id("model-filter-code")}[aria-pressed="${on}"]`], () => page.getByTestId("model-filter-code").click());
  });
  await within("browser search the elements", KEY_BUDGET_MS, async () => {
    await search.fill("");
    await search.focus();
    const ms = await pressToPaint(page, [`${row}:nth-child(10)`], () => page.keyboard.press("7"));
    await expect(page.getByTestId("model-count")).toHaveText(/ of /);
    return ms;
  });

  // Every line shown, in a table that is wider than its box: there a field once took Chrome three seconds to open, and as long for each letter.
  await page.getByTestId("model-tab-lines").click();
  const ms = await pressToPaint(page, [`${row}:nth-child(5005)`], () => page.getByTestId("model-all").click());
  console.info(`SCALE browser show 5,005 lines: ${Math.round(ms)} ms (budget ${ALL_ROWS_BUDGET_MS} ms)`);
  expect(ms).toBeLessThan(ALL_ROWS_BUDGET_MS);
  expect(await table.evaluate((t) => t.parentElement!.scrollWidth > t.parentElement!.clientWidth)).toBe(true);
  n = 0;
  await within("browser sort 5,005 lines, all shown", ALL_ROWS_BUDGET_MS, () => sort("label", n++));
  const field = ".model-table .cell-field input";
  const cell = table.locator("td.col-technology .cell-text").nth(2);
  await within("browser open a cell, all lines shown", CELL_BUDGET_MS, async () => {
    if (await page.locator(field).count()) await page.keyboard.press("Escape");
    await expect(page.locator(field)).toHaveCount(0);
    return pressToPaint(page, [field], () => cell.click());
  });
  await within("browser type in a cell, all lines shown", CELL_BUDGET_MS, () => pressToPaint(page, [field], () => page.keyboard.press("x")));
  await expect(page.locator(field)).toHaveValue(/^x+$/);
});

test("the page Dependencies of a large system, and each letter typed in the search, are within their budgets", async ({ page, server }) => {
  test.setTimeout(120_000);
  await openLarge(page, server);
  await page.getByTestId("model-btn").click();
  await page.getByTestId("model-sort-kind").click();
  await page.getByTestId("model-search").fill("System 02");
  await within("browser open Dependencies", PRESS_BUDGET_MS, async () => {
    if (!(await page.getByTestId("model-table").isVisible())) await page.goBack();
    return pressToPaint(page, [`${id("deps-in")} li`, `${id("deps-out")} li`], () => page.getByTestId("model-lines-system-02").click());
  });
  await page.keyboard.press("Escape");

  await within("browser the slowest of 8 letters in the search", KEY_BUDGET_MS, async () => {
    await page.keyboard.press("Control+k");
    await expect(page.getByTestId("search-input")).toBeFocused();
    let slowest = 0;
    for (const letter of "operatio") slowest = Math.max(slowest, await pressToPaint(page, [`${id("search-results")} [role="option"]`], () => page.keyboard.press(letter)));
    await expect(page.getByTestId("search-input")).toHaveValue("operatio");
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("search-input")).toHaveCount(0);
    return slowest;
  });
});

test("300 decisions open, and one of them is chosen, changed and saved, within the budgets", async ({ page, server }) => {
  test.setTimeout(120_000);
  await openLarge(page, server, "containers-system-01", (root) => writeDecisions(root, 300));
  const list = page.getByTestId("decisions-page");
  await within("browser open Decisions", PRESS_BUDGET_MS, async () => {
    if (await list.isVisible()) await page.getByTestId("decisions-close").click();
    await expect(list).toHaveCount(0);
    return pressToPaint(page, [id("decision-0001"), id("decision-0300")], () => page.getByTestId("open-decisions").first().click());
  });
  let n = 10;
  await within("browser choose another decision", PRESS_BUDGET_MS, () => {
    const next = `decision-00${++n}`;
    return pressToPaint(page, [`${id(next)}[aria-current="true"]`, id("decision-change-context")], () => page.getByTestId(next).click());
  });
  await within("browser open a part of a decision", PRESS_BUDGET_MS, async () => {
    if (await page.getByTestId("decision-editor").count()) await page.getByTestId("decision-cancel").click();
    await expect(page.getByTestId("decision-editor")).toHaveCount(0);
    return pressToPaint(page, [id("decision-context")], () => page.getByTestId("decision-change-context").click());
  });
  await within("browser save a part of a decision", SAVE_BUDGET_MS, async () => {
    if (!(await page.getByTestId("decision-editor").count())) await page.getByTestId("decision-change-context").click();
    await page.getByTestId("decision-context").fill(`Other words ${++n}`);
    const ms = await pressToPaint(page, [`${id("decision-record")}:not(:has(${id("decision-editor")}))`], () => page.getByTestId("decision-save").click());
    await expect(page.getByTestId("decision-record")).toContainText(`Other words ${n}`);
    return ms;
  });
});

test.describe("in a repository", () => {
  cleanGit(test);

  test("the History page shows 20 large commits, and all of what one changed, within the budgets", async ({ page, server }) => {
    test.setTimeout(120_000);
    await openLarge(page, server, "containers-system-01", (root) => largeHistory(root, changesOf(root, 20)));
    const t0 = performance.now();
    await page.goto(`${server.url}#/history`);
    await page.locator(".hist-item").nth(19).waitFor();
    const ms = performance.now() - t0;
    console.info(`SCALE browser History, first look: ${Math.round(ms)} ms (budget ${HISTORY_BUDGET_MS} ms)`);
    expect(ms).toBeLessThan(HISTORY_BUDGET_MS);

    // The first of them shows a few of its 100 changes, and the rest when asked.
    const [says, rest] = [".hist-item:first-child .hist-says", page.locator(".hist-item").first().locator(".hist-rest")];
    await within("browser History, the rest of a commit", PRESS_BUDGET_MS, async () => {
      if ((await rest.getAttribute("aria-expanded")) === "true") await rest.click();
      await expect(rest).toHaveText(/more$/);
      return pressToPaint(page, [`${says} > :nth-child(100)`], () => rest.click());
    });
  });
});

test("all 5,000 lines of the search are shown, gone through and narrowed down within their budgets", async ({ page, server }) => {
  test.setTimeout(120_000);
  atomicWrite(path.join(server.root, "architecture", "workspace.json"), dumpWorkspace(largeWorkspace(SIZE_M)));
  await page.goto(`${server.url}#/d/containers-system-01`);
  await page.waitForFunction(() => document.querySelectorAll(".react-flow__node").length >= 20);
  const { relationships } = (await (await page.request.get(`${server.url}api/state`)).json()) as AppState;
  const lines = relationships.filter((r) => r.description.includes("operation")).length;
  expect(lines).toBeGreaterThanOrEqual(5_000);
  await page.keyboard.press("ControlOrMeta+k");
  const field = page.getByTestId("search-input");
  await field.fill("operation");
  const button = page.getByTestId("search-all-lines");
  await expect(button).toHaveText(`Show all ${lines.toLocaleString("en-US")}`);
  const rowAt = (n: number) => `[role="option"][aria-posinset="${n}"][aria-setsize="${lines}"][aria-selected="true"]`;

  await within("browser all lines of the search", LIST_BUDGET_MS, async () => {
    const ms = await pressToPaint(page, [rowAt(1)], () => button.click());
    await expect(page.getByTestId("search-only")).toHaveText(`Lines, ${lines.toLocaleString("en-US")}`);
    await page.keyboard.press("Escape");
    await expect(button).toBeVisible();
    return ms;
  });

  await button.click();
  let at = 1;
  await within("browser arrow key in all lines", LIST_BUDGET_MS, () => pressToPaint(page, [rowAt(++at)], () => page.keyboard.press("ArrowDown")));
  await within("browser letter in all lines", LIST_BUDGET_MS, async () => {
    await field.fill("operation ");
    // "operation 1" leaves fewer of them.
    return pressToPaint(page, [`[role="option"][aria-posinset="1"]:not([aria-setsize="${lines}"])`], () => page.keyboard.type("1"));
  });
});

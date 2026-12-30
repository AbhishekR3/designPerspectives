/** Scale: on a generated 100-container model a container diagram draws, a box is selected and its menu opens within their time budgets, and so do all 5,000 lines in the search. */

import path from "node:path";
import type { Page } from "@playwright/test";
import { atomicWrite } from "../../src/core/project.js";
import { dumpWorkspace } from "../../src/core/workspace.js";
import type { AppState, Diagram } from "../../src/shared/types.js";
import { SIZE_M, largeWorkspace, scaleFactor } from "../unit/largeModel.js";
import { expect, test } from "./fixtures.js";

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

test.use({ project: "empty" });

/** The time from the next press in the page, of a button or a key, until every selector of `shown` is on screen and a frame with it was painted. */
async function pressToPaint(page: Page, shown: string[], press: () => Promise<void>): Promise<number> {
  await page.evaluate((shown) => {
    (window as unknown as { dpPainted: Promise<number> }).dpPainted = new Promise((resolve) => {
      const pressed = () => {
        const t0 = performance.now();
        const look = () => {
          // The task after the next frame runs once that frame is painted.
          if (shown.every((q) => document.querySelector(q)?.getClientRects().length)) requestAnimationFrame(() => setTimeout(() => resolve(performance.now() - t0)));
          else requestAnimationFrame(look);
        };
        look();
      };
      for (const event of ["pointerdown", "keydown"]) window.addEventListener(event, pressed, { capture: true, once: true });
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

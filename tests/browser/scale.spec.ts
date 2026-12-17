/** Scale: the first load of a generated 100-container model draws a container diagram within its time budget. */

import path from "node:path";
import { atomicWrite } from "../../src/core/project.js";
import { dumpWorkspace } from "../../src/core/workspace.js";
import { SIZE_M, largeWorkspace, scaleFactor } from "../unit/largeModel.js";
import { expect, test } from "./fixtures.js";

/** Milliseconds from loading the page to the 20 boxes of the diagram being drawn: three times the time measured on arm64, Apple M6, 2026-12-16 (measured 835 to 853 ms in three runs; 3x is about 2,550 ms, rounded up to 3,000). */
const BUDGET_MS = 3000 * scaleFactor; // DP_SCALE_FACTOR multiplies it (see tests/unit/scale.test.ts)

test.use({ project: "empty" });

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

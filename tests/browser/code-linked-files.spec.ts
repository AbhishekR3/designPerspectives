/** "Only files on a line to another element" on a code diagram (Wave 5b, COD-05): which boxes and lines it hides, what the panel and the canvas say, that it is kept in the browser per diagram and writes nothing to the model, and where it is off or not offered. */

import fs from "node:fs";
import path from "node:path";
import type { Page } from "@playwright/test";
import { api, clickEmptyCanvas, expect, node, openDiagram, test, waitUntil, type Server } from "./fixtures.js";

const PAYMENTS = "code-payments-controller";
const DIR = "file:sample_code/payments/";
const LINKED = `${DIR}controller.ts`;
const UNLINKED = [`${DIR}session.ts`, `${DIR}types.ts`];

const modelBytes = (server: Server) => ["workspace.json", "designperspectives.json"].map((f) => fs.readFileSync(path.join(server.root, "architecture", f)));
/** Open a code diagram and wait for the positions the app saves on the first look at it, so that later bytes can be compared. */
async function openSaved(page: Page, server: Server, key: string): Promise<void> {
  await openDiagram(page, key);
  await waitUntil(async () => key in ((JSON.parse(String(modelBytes(server)[1])) as { layouts?: Record<string, unknown> }).layouts ?? {}));
}
const edge = (page: Page, id: string) => page.locator(`.react-flow__edge[data-id="${id}"]`);

test("ticked, it leaves the files on a line to another element, says so on the canvas, and Show all brings the rest back", async ({ page, server }) => {
  await openSaved(page, server, PAYMENTS);
  const before = modelBytes(server);
  const diagram: { edges: { id: string; source: string; target: string }[] } = await api(server, `/diagrams/${PAYMENTS}`);
  const gone = diagram.edges.filter((e) => UNLINKED.includes(e.source) || UNLINKED.includes(e.target));
  const kept = diagram.edges.filter((e) => !gone.includes(e));
  expect(gone.length).toBeGreaterThan(0);
  expect(kept.length).toBeGreaterThan(0);

  const only = page.getByTestId("code-only-linked");
  const count = page.getByTestId("code-linked-count");
  await expect(only).not.toBeChecked();
  await expect(count).toHaveText("3 of 3 files shown");
  for (const id of [LINKED, ...UNLINKED]) await expect(node(page, id)).toBeVisible();
  for (const e of diagram.edges) await expect(edge(page, e.id)).toHaveCount(1);
  await expect(page.getByTestId("hidden-files-notice")).toHaveCount(0);

  await only.check();
  await expect(count).toHaveText("1 of 3 files shown");
  await expect(node(page, LINKED)).toBeVisible();
  for (const id of UNLINKED) await expect(node(page, id)).toBeHidden();
  for (const e of gone) await expect(edge(page, e.id)).toHaveCount(0);
  for (const e of kept) await expect(edge(page, e.id)).toHaveCount(1);

  // The panel gives way to the selected box's panel; the canvas still says what is hidden.
  const notice = page.getByTestId("hidden-files-notice");
  await node(page, LINKED).click();
  await expect(notice).toContainText("2 files not on a line to another element are hidden");
  await notice.getByRole("button", { name: "Show all" }).press("Enter");
  await expect(notice).toHaveCount(0);
  // The button is gone with its notice: the diagram has the keyboard.
  await expect(page.getByTestId("canvas")).toBeFocused();
  for (const id of UNLINKED) await expect(node(page, id)).toBeVisible();
  for (const e of gone) await expect(edge(page, e.id)).toHaveCount(1);
  await clickEmptyCanvas(page);
  await expect(only).not.toBeChecked();
  expect(modelBytes(server)).toEqual(before);
});

test("the choice is kept after a reload, for that diagram only, and the model files do not change", async ({ page, server }) => {
  await openSaved(page, server, "code-payment-orchestrator");
  await openSaved(page, server, PAYMENTS);
  const before = modelBytes(server);
  const only = page.getByTestId("code-only-linked");
  await only.check();
  await expect(node(page, UNLINKED[0]!)).toBeHidden();

  await page.reload();
  await expect(only).toBeChecked();
  await expect(page.getByTestId("code-linked-count")).toHaveText("1 of 3 files shown");
  await expect(node(page, LINKED)).toBeVisible();
  await expect(node(page, UNLINKED[0]!)).toBeHidden();

  await openDiagram(page, "code-payment-orchestrator");
  await expect(only).not.toBeChecked();
  await expect(page.getByTestId("code-linked-count")).toHaveText("3 of 3 files shown");
  await expect(page.getByTestId("hidden-files-notice")).toHaveCount(0);

  await openDiagram(page, PAYMENTS);
  await expect(only).toBeChecked();
  await only.uncheck();
  await expect(node(page, UNLINKED[0]!)).toBeVisible();
  await page.reload();
  await expect(only).not.toBeChecked();
  expect(modelBytes(server)).toEqual(before);
});

test("with no file on a line to another element the box is off and says why", async ({ page }) => {
  await openDiagram(page, "code-currency-converter");
  const only = page.getByTestId("code-only-linked");
  await expect(only).toBeDisabled();
  await expect(only).not.toBeChecked();
  await expect(only).toHaveAccessibleDescription("No file here is on a line to another element.");
  await expect(page.getByTestId("code-linked-count")).toHaveText("2 of 2 files shown");
  await expect(page.getByTestId("hidden-files-notice")).toHaveCount(0);
});

test("a relationship's code diagram has no such box", async ({ page }) => {
  await openDiagram(page, "code-event-stream--data-warehouse");
  await expect(page.getByTestId("code-panel")).toBeVisible();
  await expect(page.getByTestId("code-coverage")).toBeVisible();
  await expect(page.getByTestId("code-only-linked")).toHaveCount(0);
  await expect(page.getByTestId("code-linked-count")).toHaveCount(0);
});

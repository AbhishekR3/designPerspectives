/** Right-click menus on boxes, lines and empty canvas. */

import type { Page } from "@playwright/test";
import { api, confirmDialog, expect, node, openDiagram, test, waitUntil, type Server } from "./fixtures.js";

const KEY = "containers-internet-banking-system";
const EDGE = "web-application--single-page-application";
const elements = async (server: Server) => (await api(server, "/state")).elements as any[];
const menu = (page: Page) => page.getByTestId("context-menu");

/** Right-click empty canvas: the right edge, mid-height (floating bars and the palette cover the rest). */
async function rightClickEmpty(page: Page, dy = 0) {
  const box = (await page.getByTestId("canvas").boundingBox())!;
  await page.getByTestId("canvas").click({ button: "right", position: { x: box.width - 40, y: box.height / 2 + dy } });
}

test("right-click a box: symbol, duplicate, delete", async ({ page, server }) => {
  await openDiagram(page, KEY);
  await node(page, "api-application").click({ button: "right" });
  await expect(menu(page)).toBeVisible();
  // Right-click also selects the box, like a left click.
  await expect(page.getByTestId("node-api-application")).toHaveClass(/selected/);
  await page.getByTestId("ctx-symbol").hover();
  await page.getByTestId("ctx-symbol-database").click();
  await expect(menu(page)).toHaveCount(0);
  await waitUntil(async () => (await elements(server)).find((e) => e.id === "api-application")?.archType === "database");

  await node(page, "api-application").click({ button: "right" });
  await page.getByTestId("ctx-duplicate").click();
  const copy = await waitUntil(async () => (await elements(server)).find((e) => e.name === "API Application copy"));
  await expect(node(page, copy.id)).toBeVisible();

  await node(page, copy.id).click({ button: "right" });
  await page.getByTestId("ctx-delete").click();
  await confirmDialog(page);
  await waitUntil(async () => !(await elements(server)).some((e) => e.id === copy.id));
});

test("right-click empty canvas: add here, paste here", async ({ page, server }) => {
  await openDiagram(page, KEY);
  const before = new Set((await elements(server)).map((e) => e.id));
  await rightClickEmpty(page);
  await expect(page.getByTestId("ctx-node-api-application")).toHaveCount(0); // a pane menu, not a box menu
  await page.getByTestId("ctx-add").hover();
  await page.getByTestId("ctx-add-container-queue").click();
  const field = page.getByTestId("inline-name");
  await expect(field).toBeFocused();
  await field.fill("Events");
  await field.press("Enter");
  const added = await waitUntil(async () => (await elements(server)).find((e) => !before.has(e.id) && e.name === "Events"));
  expect([added.kind, added.archType, added.parentId]).toEqual(["container", "queue", "internet-banking-system"]);
  // Placed near the click (the right edge of the view), not in the middle of the diagram.
  const canvas = (await page.getByTestId("canvas").boundingBox())!;
  const placed = (await node(page, added.id).boundingBox())!;
  expect(placed.x + placed.width / 2).toBeGreaterThan(canvas.x + canvas.width / 2);

  // Copy from a box's menu, paste from the canvas menu: the copy goes where the menu was opened.
  await node(page, "api-application").click({ button: "right" });
  await page.getByTestId("ctx-copy").click();
  await rightClickEmpty(page, 170);
  await expect(page.getByTestId("ctx-paste")).toHaveText(/Paste here/);
  await page.getByTestId("ctx-paste").click();
  const copy = await waitUntil(async () => (await elements(server)).find((e) => e.name === "API Application copy"));
  const d = await api(server, `/diagrams/${KEY}`);
  const pos = d.nodes.find((n: any) => n.id === copy.id).position;
  const orig = d.nodes.find((n: any) => n.id === "api-application").position;
  expect(pos).not.toEqual(orig);
  // One undo removes the pasted copy together with its position.
  await page.getByTestId("undo").click();
  await waitUntil(async () => !(await elements(server)).some((e) => e.id === copy.id));
});

test("right-click a line: shape, arrows, reset", async ({ page, server }) => {
  await openDiagram(page, KEY);
  const edge = async () => (await api(server, `/diagrams/${KEY}`)).edges.find((e: any) => e.id === EDGE);
  // Once the line is selected its bend grip sits on the label; a right-click there opens the same menu.
  const rightClickLine = () => page.getByTestId(`edge-${EDGE}`).click({ button: "right", force: true });
  await rightClickLine();
  await expect(menu(page)).toBeVisible();
  await expect(page.getByTestId("ctx-add")).toHaveCount(0); // a line menu, not the canvas menu
  await page.getByTestId("ctx-line-shape").hover();
  await page.getByTestId("ctx-line-orthogonal").click();
  await waitUntil(async () => (await edge()).layout.routing === "orthogonal");

  await rightClickLine();
  await expect(menu(page)).toBeVisible();
  await page.getByTestId("ctx-arrows").hover();
  await expect(page.getByTestId("ctx-arrow-end")).toHaveAttribute("aria-checked", "true");
  await page.getByTestId("ctx-arrow-both").click();
  await waitUntil(async () => (await edge()).style.arrow === "both");

  await rightClickLine();
  await page.getByTestId("ctx-reset-line").click();
  await waitUntil(async () => Object.keys((await edge()).layout).length === 0);
});

test("copy style from one box to another", async ({ page, server }) => {
  await openDiagram(page, KEY);
  await fetch(`${server.url}api/styles/api-application`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ fill: "#fde047", fontSize: 18 }) });
  await page.reload();
  await openDiagram(page, KEY);
  await node(page, "api-application").click({ button: "right" });
  await page.getByTestId("ctx-copy-style").click();
  await node(page, "database").click({ button: "right" });
  await page.getByTestId("ctx-paste-style").click();
  await waitUntil(async () => (await api(server, `/diagrams/${KEY}`)).nodes.find((n: any) => n.id === "database")?.style.fill === "#fde047");
});

test("menu keys: arrows, Escape; canvas shortcuts stay off while it is open", async ({ page, server }) => {
  await openDiagram(page, KEY);
  await node(page, "api-application").click({ button: "right" });
  await expect(menu(page)).toBeFocused();
  // Delete goes to the menu, not to the selected box.
  await page.keyboard.press("Delete");
  await page.keyboard.press("Escape");
  await expect(menu(page)).toHaveCount(0);
  expect((await elements(server)).some((e) => e.id === "api-application")).toBe(true);

  // Keyboard into a submenu and back out: Symbol ▸ (first entry) → Enter.
  await node(page, "api-application").click({ button: "right" });
  for (let i = 0; i < 20 && !(await page.getByTestId("ctx-symbol").evaluate((b) => b.classList.contains("on"))); i++) await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowRight");
  await expect(page.getByTestId("ctx-symbol-box")).toBeVisible();
  await page.keyboard.press("ArrowLeft");
  await expect(page.getByTestId("ctx-symbol-box")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(menu(page)).toHaveCount(0);

  // A click elsewhere closes it.
  await node(page, "api-application").click({ button: "right" });
  await page.getByTestId("search").click();
  await expect(menu(page)).toHaveCount(0);
});

test("the menu names the row the arrows are on, and a setting changes once for each press; Escape gives the focus back", async ({ page }) => {
  await openDiagram(page, KEY);
  await node(page, "api-application").click();
  const box = page.locator('.react-flow__node[data-id="api-application"]');
  await box.focus();
  await page.keyboard.press("Shift+F10");
  await expect(menu(page)).toBeFocused();
  /** The row that a screen reader is told, of the menu that has the focus. */
  const named = async () => {
    const id = await page.evaluate(() => document.activeElement!.getAttribute("aria-activedescendant"));
    return page.locator(`[id="${id}"]`);
  };
  await expect(await named()).toHaveText(/^Open/);
  // It is the one that can be seen: with a frame, because its ground is hardly lighter. Not the row the mouse is on.
  await expect(await named()).toHaveCSS("outline-style", "solid");
  await page.getByTestId("ctx-copy").hover();
  await expect(page.getByTestId("ctx-copy")).toHaveCSS("outline-style", "none");
  await page.keyboard.press("Escape");
  await expect(menu(page)).toHaveCount(0);
  await expect(box).toBeFocused();
  // A line is drawn as SVG, and has the focus like a box.
  const line = page.locator(".react-flow__edge").first();
  await line.focus();
  await page.keyboard.press("Shift+F10");
  await expect(menu(page)).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(menu(page)).toHaveCount(0);
  await expect(line).toBeFocused();

  await page.getByTestId("canvas").click({ button: "right", position: { x: (await page.getByTestId("canvas").boundingBox())!.width - 40, y: 300 } });
  await expect(menu(page)).not.toHaveAttribute("aria-activedescendant");
  for (let i = 0; i < 30 && !(await page.getByTestId("ctx-download").evaluate((b) => b.classList.contains("on"))); i++) await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("menu", { name: "Download" })).toBeFocused();
  await page.keyboard.press("ArrowUp");
  const setting = page.getByTestId("ctx-picture-key");
  await expect(await named()).toHaveAttribute("data-testid", "ctx-picture-key");
  await expect(setting).toBeChecked();
  await page.keyboard.press(" ");
  await expect(setting).not.toBeChecked();
  // Held down: the browser sends the key again and again.
  for (let i = 0; i < 4; i++) await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  await expect(setting).toBeChecked();
  await expect(await named()).toHaveAttribute("data-testid", "ctx-picture-key");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await expect(menu(page)).toHaveCount(0);
  await expect(page.getByTestId("canvas")).toBeFocused();
});

test("Space held down on Delete in the menu does not answer the question; a new Space does", async ({ page, server }) => {
  await openDiagram(page, KEY);
  const there = async () => (await elements(server)).some((e) => e.id === "mobile-app");
  await node(page, "mobile-app").click({ button: "right" });
  for (let i = 0; i < 30 && !(await page.getByTestId("ctx-delete").evaluate((b) => b.classList.contains("on"))); i++) await page.keyboard.press("ArrowDown");
  await page.keyboard.down(" ");
  await expect(page.getByTestId("dialog-confirm")).toBeFocused();
  for (let i = 0; i < 3; i++) await page.keyboard.down(" ");
  await page.keyboard.up(" ");
  await page.waitForTimeout(300);
  await expect(page.getByTestId("dialog")).toBeVisible();
  expect(await there()).toBe(true);
  await page.keyboard.press(" ");
  await expect(page.getByTestId("dialog")).toHaveCount(0);
  await waitUntil(async () => !(await there()));
});

test("flow diagrams: no editing items on lines", async ({ page }) => {
  // A flow is shown, not edited: its lines have no line or delete items.
  await openDiagram(page, "flow-sign-in");
  const firstEdge = page.locator(".edge-label").first();
  await firstEdge.click({ button: "right" });
  await expect(menu(page)).toBeVisible();
  await expect(page.getByTestId("ctx-line-shape")).toHaveCount(0);
  await expect(page.getByTestId("ctx-delete")).toHaveCount(0);
});

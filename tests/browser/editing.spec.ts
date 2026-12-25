/** 0.2: add palette (drag and drop, click), connect to empty space, rename on the canvas, quick bar,
 *  labels that slide only along their line, line shapes and arrowheads */

import type { Page } from "@playwright/test";
import { api, confirmDialog, expect, openDiagram, test, waitUntil, type Server } from "./fixtures.js";

const elements = async (server: Server) => (await api(server, "/state")).elements as any[];

/** HTML5 drag and drop from the palette onto the canvas at (x, y) in page coordinates. */
async function dropItem(page: Page, testId: string, x: number, y: number) {
  await page.evaluate(
    ([id, px, py]) => {
      const src = document.querySelector(`[data-testid="${id}"]`)!;
      const pane = document.querySelector(".react-flow__pane")!;
      const dt = new DataTransfer();
      src.dispatchEvent(new DragEvent("dragstart", { bubbles: true, dataTransfer: dt }));
      for (const type of ["dragenter", "dragover", "drop"]) {
        pane.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: dt, clientX: px as number, clientY: py as number }));
      }
    },
    [testId, x, y] as const,
  );
}

test("drag a database from the palette", async ({ page, server }) => {
  await openDiagram(page, "containers-internet-banking-system");
  const box = (await page.getByTestId("canvas").boundingBox())!;
  await dropItem(page, "add-container-database", box.x + box.width - 260, box.y + 200);
  const field = page.getByTestId("inline-name");
  await expect(field).toBeFocused();
  await field.fill("Ledger DB");
  await field.press("Enter");
  const el = await waitUntil(async () => (await elements(server)).find((e) => e.name === "Ledger DB"));
  expect([el.kind, el.archType, el.parentId]).toEqual(["container", "database", "internet-banking-system"]);
  await expect(page.getByTestId(`node-${el.id}`)).toHaveAttribute("data-shape", "database");
});

test("click a palette item, and the quick bar", async ({ page, server }) => {
  await openDiagram(page, "containers-internet-banking-system");
  await page.getByTestId("add-container-queue").click();
  await page.getByTestId("inline-name").press("Escape");
  const el = await waitUntil(async () => (await elements(server)).find((e) => e.name.startsWith("Queue")));
  expect(el.archType).toBe("queue");
  // Quick bar: change the symbol, then delete.
  await page.getByTestId("qb-symbol").selectOption("pipeline");
  await waitUntil(async () => (await elements(server)).find((e) => e.id === el.id)?.archType === "pipeline");
  await page.getByTestId("qb-delete").click();
  await confirmDialog(page);
  await waitUntil(async () => !(await elements(server)).some((e) => e.id === el.id));
});

/** Drag from a box's right-hand dot onto empty canvas; the kind menu opens at the drop point. */
async function dragToEmpty(page: Page, id: string) {
  const src = page.getByTestId(`node-${id}`);
  await src.hover();
  const h = (await src.locator(".connect-handle.h-r").boundingBox())!;
  const box = (await page.getByTestId("canvas").boundingBox())!;
  await page.mouse.move(h.x + h.width / 2, h.y + h.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width - 120, box.y + box.height / 2 + 40, { steps: 12 });
  await page.mouse.up();
}

test("a line to empty space offers a kind, and Escape adds nothing", async ({ page, server }) => {
  await openDiagram(page, "containers-internet-banking-system");
  const before = (await elements(server)).length;
  await dragToEmpty(page, "api-application");
  await expect(page.getByTestId("context-menu")).toBeVisible();
  for (const k of ["container", "person", "softwareSystem"]) await expect(page.getByTestId(`connect-kind-${k}`)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("context-menu")).toHaveCount(0);
  await page.waitForTimeout(300);
  expect((await elements(server)).length).toBe(before);
});

test("a line to empty space: pick another kind", async ({ page, server }) => {
  await openDiagram(page, "containers-internet-banking-system");
  const before = new Set((await elements(server)).map((e) => e.id));
  await dragToEmpty(page, "api-application");
  await page.getByTestId("connect-kind-person").click();
  await expect(page.getByTestId("inline-name")).toBeFocused();
  await page.getByTestId("inline-name").fill("Auditor");
  await page.getByTestId("inline-name").press("Enter");
  const added = await waitUntil(async () => (await elements(server)).filter((e) => !before.has(e.id)).find((e) => e.name === "Auditor"));
  expect(added).toMatchObject({ kind: "person", id: "auditor" });
  const rels = (await api(server, "/state")).relationships;
  expect(rels.some((r: any) => r.sourceId === "api-application" && r.destinationId === "auditor")).toBe(true);
  await expect(page.getByTestId("node-auditor")).toBeVisible();
});

test("a line to empty space adds a connected box", async ({ page, server }) => {
  await openDiagram(page, "containers-internet-banking-system");
  const before = new Set((await elements(server)).map((e) => e.id));
  await dragToEmpty(page, "api-application");
  await expect(page.getByTestId("context-menu")).toBeVisible();
  await page.keyboard.press("Enter"); // the usual kind is preselected
  await expect(page.getByTestId("inline-name")).toBeFocused();
  await page.getByTestId("inline-name").press("Escape");
  const added = await waitUntil(async () => {
    const n = (await elements(server)).filter((e) => !before.has(e.id));
    return n.length ? n : null;
  });
  expect(added).toHaveLength(1);
  expect(added[0].kind).toBe("container");
  const rels = (await api(server, "/state")).relationships;
  expect(rels.some((r: any) => r.sourceId === "api-application" && r.destinationId === added[0].id)).toBe(true);
});

test("a label slides only along its line", async ({ page }) => {
  await openDiagram(page, "containers-internet-banking-system");
  const label = page.getByTestId("edge-web-application--single-page-application");
  const b = (await label.boundingBox())!;
  const cx = b.x + b.width / 2;
  const cy = b.y + b.height / 2;
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  await page.mouse.move(cx + 200, cy + 200, { steps: 8 }); // pull far off the line
  await page.mouse.up();
  await page.waitForTimeout(500);
  // The label's centre must still lie on the drawn line (whatever its shape): sample the path in screen
  // coordinates and take the distance from the label centre to the nearest sample.
  const d = await page.evaluate(() => {
    const path = document.querySelector('[data-testid="rf__edge-web-application--single-page-application"] path.react-flow__edge-path') as SVGPathElement;
    const r = document.querySelector('[data-testid="edge-web-application--single-page-application"]')!.getBoundingClientRect();
    const [px, py] = [r.x + r.width / 2, r.y + r.height / 2];
    const m = path.getScreenCTM()!;
    const total = path.getTotalLength();
    let best = Infinity;
    for (let i = 0; i <= 400; i++) {
      const q = path.getPointAtLength((total * i) / 400).matrixTransform(m);
      best = Math.min(best, Math.hypot(q.x - px, q.y - py));
    }
    return best;
  });
  expect(d).toBeLessThan(25);
});

test("line shapes and arrowheads", async ({ page, server }) => {
  await openDiagram(page, "containers-internet-banking-system");
  await page.getByTestId("edge-web-application--single-page-application").click();
  for (const shape of ["smooth", "rounded", "orthogonal", "curved", "straight"]) {
    await page.getByTestId("line-shape").selectOption(shape);
    await page.waitForTimeout(250);
  }
  const d = await api(server, "/diagrams/containers-internet-banking-system");
  expect(d.edges.find((x: any) => x.id === "web-application--single-page-application").layout.routing).toBe("straight");
  await page.getByRole("button", { name: "Appearance" }).click();
  await page.getByTestId("style-arrow-head").selectOption("diamond");
  await waitUntil(async () => (await api(server, "/state")).styles["web-application--single-page-application"]?.arrowHead === "diamond");
  const p = page.locator('[data-testid="rf__edge-web-application--single-page-application"] path.react-flow__edge-path');
  await expect(p).toHaveAttribute("marker-end", "url('#dp-head-diamond')");
});

test("a box or line with the keyboard shows a ring, and keeps the keyboard after a rename or a delete", async ({ page }) => {
  await openDiagram(page, "containers-internet-banking-system");
  const box = page.locator('.react-flow__node[data-id="api-application"]');
  const line = page.locator(".react-flow__edge").first();
  const ring = () => box.evaluate((el) => getComputedStyle(el, "::after").borderTopStyle);
  const halo = () => line.locator(".react-flow__edge-interaction").evaluate((el) => getComputedStyle(el).strokeOpacity);

  // A click shows nothing new.
  await box.click();
  expect(await ring()).toBe("none");
  await page.keyboard.press("Escape");
  // React Flow takes the focus off the box a frame later: a focus set before that is lost.
  await expect(box).not.toBeFocused();

  await box.focus();
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Tab");
  await expect(box).toBeFocused();
  expect(await ring()).toBe("solid");
  expect(await halo()).toBe("0");
  await line.focus();
  expect(await halo()).not.toBe("0");

  await box.focus();
  await page.keyboard.press("Enter");
  await page.keyboard.press("F2");
  await page.getByTestId("inline-name").fill("API Service");
  await page.keyboard.press("Enter");
  await expect(box).toContainText("API Service");
  await expect(box).toBeFocused();
  await page.keyboard.press("F2");
  await page.keyboard.press("Escape");
  await expect(box).toBeFocused();

  await page.keyboard.press("Delete");
  await confirmDialog(page);
  await expect(box).toHaveCount(0);
  await expect(page.getByTestId("canvas")).toBeFocused();

  // The same from the box's menu and from its panel, which take the focus themselves.
  for (const [id, by] of [
    ["mobile-app", "ctx-delete"],
    ["web-application", "delete-element"],
  ] as const) {
    const other = page.getByTestId(`node-${id}`);
    await page.locator(`.react-flow__node[data-id="${id}"]`).focus();
    if (by === "ctx-delete") await other.click({ button: "right" });
    else await other.click();
    await page.getByTestId(by).click();
    await confirmDialog(page);
    await expect(other).toHaveCount(0);
    await expect(page.getByTestId("canvas")).toBeFocused();
  }
});

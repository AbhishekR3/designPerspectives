/** The bar of quick edits of a selected box can be moved (Wave 38a): by its grip and by keys; it opens there again for any box and after a reload, never out of reach, and one press puts it back. */

import type { Page } from "@playwright/test";
import { api, expect, node, openDiagram, test } from "./fixtures.js";

const KEY = "containers-internet-banking-system";
const API = "api-application";

test.use({ viewport: { width: 1400, height: 900 } });

const bar = (page: Page) => page.locator(".quick-bar");
const at = async (page: Page) => {
  const r = (await bar(page).boundingBox())!;
  return { x: Math.round(r.x), y: Math.round(r.y) };
};
/** The place on screen, within the pixel that a zoomed diagram rounds to. */
async function standsAt(page: Page, want: { x: number; y: number }): Promise<void> {
  await expect
    .poll(async () => {
      const p = await at(page);
      return Math.max(Math.abs(p.x - want.x), Math.abs(p.y - want.y));
    })
    .toBeLessThanOrEqual(1);
}
async function dragTo(page: Page, x: number, y: number): Promise<void> {
  const grip = (await page.getByTestId("qb-grip").boundingBox())!;
  await page.mouse.move(grip.x + 5, grip.y + 5);
  await page.mouse.down();
  await page.mouse.move(x + 60, y + 40, { steps: 5 });
  await page.mouse.move(x, y, { steps: 5 });
}
const selected = (page: Page, id: string) => expect(node(page, id)).toHaveClass(/selected/);

test("moved by its grip the bar stays at that place of the screen, for another box and after a reload, until it is put back", async ({ page, server }) => {
  await openDiagram(page, KEY);
  await node(page, API).click();
  const beside = await at(page);
  await expect(page.getByTestId("qb-back")).toHaveCount(0);
  const positions = JSON.stringify((await api(server, `/diagrams/${KEY}`)).positions);

  await dragTo(page, 560, 660);
  await page.mouse.up();
  const put = await at(page);
  expect(Math.abs(put.y - beside.y)).toBeGreaterThan(100);
  // Closed and opened again, for this box and for one that is somewhere else.
  await page.keyboard.press("Escape");
  if (await bar(page).count()) await page.keyboard.press("Escape");
  await expect(bar(page)).toHaveCount(0);
  await node(page, API).click();
  await standsAt(page, put);
  await node(page, "mobile-app").click();
  await selected(page, "mobile-app");
  await standsAt(page, put);
  // The diagram moves under it.
  await page.mouse.move(700, 450);
  await page.mouse.wheel(0, -200);
  await page.waitForTimeout(300);
  await standsAt(page, put);

  await page.reload();
  await openDiagram(page, KEY);
  await node(page, API).click();
  await standsAt(page, put);
  await page.getByTestId("qb-back").click();
  await standsAt(page, beside);
  await expect(page.getByTestId("qb-grip")).toBeFocused();
  await expect(page.getByTestId("qb-back")).toHaveCount(0);
  await node(page, "mobile-app").click();
  await selected(page, "mobile-app");
  expect((await at(page)).y).not.toBe(put.y);
  // Nothing of the model or of its diagram was changed by it.
  expect(JSON.stringify((await api(server, `/diagrams/${KEY}`)).positions)).toBe(positions);
});

test("the arrow keys on the grip move the bar and not the box, and Escape during a drag takes the drag back", async ({ page, server }) => {
  await openDiagram(page, KEY);
  await node(page, API).click();
  const beside = await at(page);
  const box = (await node(page, API).boundingBox())!;
  const written: string[] = [];
  page.on("request", (r) => r.method() !== "GET" && written.push(r.url()));
  await page.getByTestId("qb-grip").focus();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Shift+ArrowLeft");
  await standsAt(page, { x: beside.x - 40, y: beside.y + 10 });
  await page.waitForTimeout(700); // a nudge of the box would be saved by now
  expect(written).toEqual([]);
  expect((await node(page, API).boundingBox())!.x).toBeCloseTo(box.x, 0);

  const put = await at(page);
  await dragTo(page, 560, 660);
  expect((await at(page)).y).toBeGreaterThan(put.y + 100);
  await page.keyboard.press("Escape");
  await standsAt(page, put);
  await page.mouse.up();
  await standsAt(page, put);
  await selected(page, API);
  expect(written).toEqual([]);
  expect((await api(server, "/state")).canUndo ?? false).toBe(false);
});

test("Escape during a drag belongs to the bar also when the grip has lost the focus, as a pressed button does in Safari", async ({ page }) => {
  await openDiagram(page, KEY);
  await node(page, API).click();
  const beside = await at(page);
  await page.getByTestId("qb-grip").evaluate((b) => b.addEventListener("pointermove", () => b.blur()));
  await dragTo(page, 560, 660);
  await expect(page.getByTestId("qb-grip")).not.toBeFocused();
  await page.keyboard.press("Escape");
  await selected(page, API);
  await standsAt(page, beside);
  await page.mouse.up();
  await expect(page.getByTestId("qb-back")).toHaveCount(0);
});

test("a fast drop counts where it was let go, also when the last move was not drawn", async ({ page }) => {
  await openDiagram(page, KEY);
  await node(page, API).click();
  await dragTo(page, 560, 560);
  const before = await at(page);
  await page.getByTestId("qb-grip").evaluate((b) => {
    const r = b.getBoundingClientRect();
    const send = (type: string) =>
      b.dispatchEvent(
        new PointerEvent(type, { bubbles: true, pointerId: 1, pointerType: "mouse", isPrimary: true, buttons: type === "pointerup" ? 0 : 1, clientX: r.x + 5 + 40, clientY: r.y + 5 + 100 }),
      );
    send("pointermove");
    send("pointerup");
  });
  await page.mouse.up();
  await standsAt(page, { x: before.x + 40, y: before.y + 100 });
});

test("the bar is never out of reach: whole inside a smaller window, and beside the box while something covers its place", async ({ page }) => {
  await openDiagram(page, KEY);
  await node(page, API).click();
  await dragTo(page, 1390, 890);
  await page.mouse.up();
  const whole = async () => {
    const [b, c] = [(await bar(page).boundingBox())!, (await page.getByTestId("canvas").boundingBox())!];
    expect(b.x).toBeGreaterThanOrEqual(c.x);
    expect(b.y).toBeGreaterThanOrEqual(c.y);
    expect(b.x + b.width).toBeLessThanOrEqual(c.x + c.width);
    expect(b.y + b.height).toBeLessThanOrEqual(c.y + c.height);
  };
  await whole();
  await page.setViewportSize({ width: 1100, height: 700 });
  await openDiagram(page, KEY);
  // The box is still selected here and below: zoomed out its name fills the box (Wave 38c), and a click on the name of a selected box renames it.
  const select = async () => {
    if (!(await bar(page).count())) await node(page, API).click();
  };
  await select();
  await whole();

  // Its place under the Add list, which the tests start with open: the bar stands beside the box, and comes back when the list is folded.
  await page.setViewportSize({ width: 1400, height: 900 });
  await openDiagram(page, KEY);
  await select();
  await page.getByTestId("qb-back").click();
  await expect(page.getByTestId("qb-back")).toHaveCount(0);
  const palette = page.getByTestId("palette");
  await expect(palette).not.toHaveClass(/closed/);
  const list = (await palette.boundingBox())!;
  await page.getByTestId("palette-toggle").click();
  await expect(palette).toHaveClass(/closed/);
  if (!(await bar(page).count())) await node(page, API).click();
  await dragTo(page, list.x + 30, list.y + list.height / 2);
  await page.mouse.up();
  const put = await at(page);
  expect(put.x).toBeLessThan(list.x + list.width);
  await page.getByTestId("palette-toggle").click();
  await expect(palette).not.toHaveClass(/closed/);
  await node(page, "database").click();
  await selected(page, "database");
  expect((await at(page)).x).toBeGreaterThan(list.x + list.width);
  await page.getByTestId("palette-toggle").click();
  await node(page, API).click();
  await selected(page, API);
  await standsAt(page, put);
});

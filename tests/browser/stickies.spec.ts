/** Sticky notes on the canvas (REC-03, Wave 2a): add, stick to a box, follow it, edit, delete, the keyboard list, viewers, and Markdown links. */

import type { Page } from "@playwright/test";
import { callAs, clickEmptyCanvas, confirmDialog, expect, node, openDiagram, ROLE_USERS, signIn, test, waitUntil, type Server } from "./fixtures.js";

const KEY = "containers-internet-banking-system";

const stickiesOf = async (server: Server, key = KEY): Promise<any[]> => {
  const d = await (await fetch(`${server.url}api/diagrams/${key}`)).json();
  return d.stickies ?? [];
};
const addViaApi = async (server: Server, body: object): Promise<string> => {
  const r = await fetch(`${server.url}api/diagrams/${KEY}/stickies`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  return (await r.json()).id;
};
const centre = async (page: Page, testId: string) => {
  const b = (await page.getByTestId(testId).boundingBox())!;
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
};
const emptyRightClick = async (page: Page) => {
  const canvas = page.getByTestId("canvas");
  const box = (await canvas.boundingBox())!;
  await canvas.click({ button: "right", position: { x: box.width - 40, y: box.height / 2 } });
};

test("add a sticky on empty canvas from the menu; it is saved and shown after a reload", async ({ page, server }) => {
  await openDiagram(page, KEY);
  const before = (await stickiesOf(server)).length;
  await emptyRightClick(page);
  await page.getByTestId("ctx-add-sticky").click();
  await expect(page.getByTestId("canvas-sticky-composer")).toBeVisible();
  await page.getByTestId("new-sticky-text").fill("Remember the **rate limit**");
  await page.getByTestId("new-sticky-submit").click();
  await expect(page.getByTestId("canvas-sticky-composer")).toHaveCount(0);
  const list = await waitUntil(async () => {
    const s = await stickiesOf(server);
    return s.length === before + 1 ? s : null;
  });
  const made = list.find((s) => s.text === "Remember the **rate limit**");
  expect(made).toBeTruthy();
  const card = page.getByTestId(`sticky-${made.id}`);
  await expect(card).toContainText("Remember the rate limit");
  await expect(card).toHaveAttribute("data-on", "");
  await page.reload();
  await openDiagram(page, KEY);
  await expect(page.getByTestId(`sticky-${made.id}`)).toContainText("Remember the rate limit");
});

test("a sticky added to a box follows the box when it is dragged, can be edited, and is deleted after a confirm", async ({ page, server }) => {
  await openDiagram(page, KEY);
  await node(page, "mobile-app").click({ button: "right" });
  await page.getByTestId("ctx-add-sticky").click();
  await page.getByTestId("new-sticky-text").fill("Stuck here");
  await page.getByTestId("new-sticky-submit").click();
  const made = await waitUntil(async () => (await stickiesOf(server)).find((s) => s.text === "Stuck here"));
  expect(made.on).toBe("mobile-app");
  const card = page.getByTestId(`sticky-${made.id}`);
  await expect(card).toHaveAttribute("data-on", "mobile-app");

  // Drag the box: the card moves by the same distance.
  const c0 = (await card.boundingBox())!;
  const n0 = await centre(page, "node-mobile-app");
  await page.mouse.move(n0.x, n0.y);
  await page.mouse.down();
  await page.mouse.move(n0.x + 40, n0.y + 90, { steps: 8 });
  await page.mouse.up();
  const n1 = await centre(page, "node-mobile-app");
  const dx = n1.x - n0.x;
  const dy = n1.y - n0.y;
  expect(Math.abs(dx)).toBeGreaterThan(20);
  await expect
    .poll(async () => {
      const c1 = (await card.boundingBox())!;
      return Math.abs(c1.x - c0.x - dx) < 3 && Math.abs(c1.y - c0.y - dy) < 3;
    })
    .toBe(true);

  // Edit in place.
  await card.hover();
  await page.getByTestId(`sticky-edit-btn-${made.id}`).click();
  await page.getByTestId(`sticky-edit-${made.id}-text`).fill("Stuck here, edited");
  await page.getByTestId(`sticky-edit-${made.id}-submit`).click({ timeout: 4000 });
  await expect(page.getByTestId(`sticky-${made.id}`)).toContainText("Stuck here, edited");
  await waitUntil(async () => (await stickiesOf(server)).some((s) => s.id === made.id && s.text === "Stuck here, edited"));

  // Delete asks first.
  await page.getByTestId(`sticky-${made.id}`).hover();
  await page.getByTestId(`sticky-delete-${made.id}`).click();
  await confirmDialog(page);
  await expect(page.getByTestId(`sticky-${made.id}`)).toHaveCount(0);
  await waitUntil(async () => !(await stickiesOf(server)).some((s) => s.id === made.id));
});

test("the keyboard list: Tab to a row, Enter focuses its sticky", async ({ page, server }) => {
  const id = await addViaApi(server, { text: "Keyboard sticky", x: 100, y: 100 });
  await openDiagram(page, KEY);
  await clickEmptyCanvas(page);
  const list = page.getByTestId("sticky-list");
  await expect(list).toBeVisible();
  const row = page.getByTestId(`sticky-row-${id}`);
  await expect(row).toContainText("Keyboard sticky");
  await row.getByRole("button").first().focus();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId(`sticky-${id}`)).toBeFocused();
});

test("deleting the box leaves the sticky in place and free", async ({ page, server }) => {
  const id = await addViaApi(server, { text: "Outlives its box", x: 10, y: 10, on: "mobile-app" });
  await openDiagram(page, KEY);
  await expect(page.getByTestId(`sticky-${id}`)).toHaveAttribute("data-on", "mobile-app");
  const r = await fetch(`${server.url}api/elements/mobile-app`, { method: "DELETE" });
  expect(r.ok).toBe(true);
  await page.reload();
  await openDiagram(page, KEY);
  await expect(node(page, "mobile-app")).toHaveCount(0);
  const card = page.getByTestId(`sticky-${id}`);
  await expect(card).toContainText("Outlives its box");
  await expect(card).toHaveAttribute("data-on", "");
});

test.describe("a viewer", () => {
  test.use({ users: { list: ROLE_USERS } });
  test("sees stickies but cannot add or edit them", async ({ page, server }) => {
    const made = await callAs(server, "architect", "POST", `/diagrams/${KEY}/stickies`, { body: { text: "Look only", x: 50, y: 50 } });
    expect(made.status).toBeLessThan(300);
    await signIn(page, "viewer");
    await openDiagram(page, KEY);
    const card = page.getByTestId(`sticky-${made.json.id}`);
    await expect(card).toContainText("Look only");
    await card.hover();
    await expect(page.locator("[data-testid^=sticky-edit-btn-]")).toHaveCount(0);
    await expect(page.locator("[data-testid^=sticky-delete-]")).toHaveCount(0);
    await emptyRightClick(page);
    await expect(page.getByTestId("ctx-add-sticky")).toHaveCount(0);
  });
});

test("a sticky's Markdown links: javascript: is plain text, https is a safe link", async ({ page, server }) => {
  const id = await addViaApi(server, { text: "[x](javascript:alert(1)) and [ok](https://example.com)", x: 60, y: 60 });
  await openDiagram(page, KEY);
  const card = page.getByTestId(`sticky-${id}`);
  await expect(card).toContainText("[x](javascript:alert(1))".slice(0, 3));
  await expect(card.locator("a[href^='javascript' i]")).toHaveCount(0);
  const links = card.locator("a");
  await expect(links).toHaveCount(1);
  await expect(links).toHaveAttribute("href", "https://example.com/");
  expect(await links.getAttribute("rel")).toContain("noopener");
});

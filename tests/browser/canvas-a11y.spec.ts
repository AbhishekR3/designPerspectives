/** Keyboard and names on the canvas work of Wave 38a: the focus is not lost after a link, a delete, a step change or a menu entry, a faded box can be read, and tabs, the mark Deprecated and the small links are told and sized as they should be; a moved bar of quick edits and the steps of a flow say what happened and which step is meant. */

import type { Page } from "@playwright/test";
import { expect, node, openDiagram, test } from "./fixtures.js";

const KEY = "containers-internet-banking-system";
const API = "api-application";

const frames = (page: Page) => page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
const box = (page: Page, id: string) => page.locator(`.react-flow__node[data-id="${id}"]`);

async function pick(page: Page, id: string) {
  await box(page, id).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("object-panel")).toBeVisible();
}

test("the keyboard stays in the element panel when a link there goes to another element and when a line is deleted", async ({ page }) => {
  await openDiagram(page, KEY);
  await pick(page, API);
  await page.getByTestId("tab-connections").click();
  await page.getByTestId("neighbour-database").getByRole("button", { name: "Database", exact: true }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("object-panel").locator(".panel-title")).toHaveText("Database");
  await expect(page.getByTestId("tab-connections")).toBeFocused();
  // Also where the link goes to another diagram, which draws the panel anew a while later.
  await openDiagram(page, KEY);
  await pick(page, "mainframe-banking-system");
  await page.getByTestId("used-by-list").getByRole("button").first().focus();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("tab-connections")).toBeFocused();

  await openDiagram(page, KEY);
  await pick(page, "database");
  await page
    .getByRole("button", { name: /^Delete the relationship with / })
    .first()
    .focus();
  await page.keyboard.press("Enter");
  await page.getByTestId("dialog").getByRole("button", { name: "Delete" }).click();
  await expect(page.getByTestId("neighbours-empty")).toBeVisible();
  await expect(page.getByTestId("tab-connections")).toBeFocused();
});

test("a tab is named without a space before the comma, and the small links of the tabs are tall enough to press", async ({ page }) => {
  await openDiagram(page, KEY);
  await pick(page, API);
  await expect(page.getByTestId("tab-connections")).toHaveAccessibleName(/^Connections, \d+ neighbours$/);
  await expect(page.getByTestId("tab-appears-in")).toHaveAccessibleName(/^Appears in, \d+ places?$/);
  await page.getByTestId("tab-connections").click();
  const links = page.locator(".neighbours button.link");
  await expect(links.first()).toBeVisible();
  for (const h of await links.evaluateAll((all) => all.map((b) => (b as HTMLElement).offsetHeight))) expect(h).toBeGreaterThanOrEqual(24);
});

test("after a diagram is picked in the menu of a box, the keyboard is on the canvas", async ({ page }) => {
  await openDiagram(page, KEY);
  await pick(page, API);
  await page.getByTestId("qb-leads").focus();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("context-menu")).toBeFocused();
  await page.keyboard.press("Enter"); // the first row: the diagram inside
  await expect(node(page, "sign-in-controller")).toBeVisible();
  await expect(page.getByTestId("canvas")).toBeFocused();
});

test("a faded box is shown in full while the keyboard is on it", async ({ page }) => {
  await openDiagram(page, KEY);
  await pick(page, API);
  const other = node(page, "web-application");
  const opacity = () => other.evaluate((e) => getComputedStyle(e).opacity);
  await expect.poll(opacity).toBe("0.3");
  // A key first, so that the focus that follows is the keyboard's.
  await page.keyboard.press("Shift");
  await box(page, "web-application").focus();
  await expect.poll(opacity).toBe("1");
});

test("a step that is added leaves the keyboard in the form, and one that is removed as the last one on the button that opens it", async ({ page }) => {
  await openDiagram(page, "flow-publish-usage-event");
  const steps = page.getByTestId("flow-steps").locator(":scope > li");
  await expect(steps).toHaveCount(2);
  await page.getByTestId("step-add-open").focus();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("step-filter")).toBeFocused();
  await page.getByTestId("step-select").selectOption({ index: 1 });
  await page.getByTestId("add-step").focus();
  await page.keyboard.press("Enter");
  await expect(steps).toHaveCount(3);
  await expect(page.getByTestId("step-select")).toBeFocused();
  for (const left of [2, 1, 0]) {
    await page.getByRole("button", { name: "Remove step" }).last().focus();
    await page.keyboard.press("Enter");
    await expect(steps).toHaveCount(left);
  }
  await expect(page.getByTestId("step-add-open")).toBeFocused();
});

test("the row Deprecated of the right-click menu is a checkbox that says whether it is on", async ({ page }) => {
  await openDiagram(page, KEY);
  const api = `${new URL(page.url()).origin}/api/drafts`;
  const made = await page.request.post(api, { data: { title: "Marks" }, headers: { "content-type": "application/json" } });
  const { id } = (await made.json()) as { id: string };
  await page.goto(`${new URL(page.url()).origin}/#/d/${KEY}?m=draft:${id}`);
  await page.reload();
  const row = page.getByRole("menuitemcheckbox", { name: "Deprecated" });
  await expect(page.getByText("Draft: Marks")).toBeVisible();
  for (const checked of ["false", "true"]) {
    await pick(page, "database");
    await page.keyboard.press("Shift+F10");
    await expect(row).toHaveAttribute("aria-checked", checked);
    if (checked === "false") await row.click();
  }
});

test("the arrow keys and the button back of the bar of quick edits say what they did", async ({ page }) => {
  await openDiagram(page, KEY);
  await pick(page, API);
  const said = page.getByTestId("qb-said");
  await page.getByTestId("qb-grip").focus();
  await page.keyboard.press("ArrowDown");
  await expect(said).toHaveText("Buttons moved down");
  // The same words again are a new node, which is read out again.
  const first = await said.locator("span").elementHandle();
  await page.keyboard.press("ArrowDown");
  await expect.poll(() => first!.evaluate((e) => e.isConnected)).toBe(false);
  await expect(said).toHaveText("Buttons moved down");
  for (let i = 0; i < 40; i++) await page.keyboard.press("Shift+ArrowRight");
  await expect(said).toHaveText("The buttons cannot go further");
  // A bar that comes back says nothing old.
  await page.keyboard.press("Escape");
  await expect(page.locator(".quick-bar")).toHaveCount(0);
  await frames(page); // the canvas takes the focus off the box one frame after Escape
  await pick(page, API);
  await expect(said).toHaveText("");

  // The open Add list covers the left of the canvas: the bar goes beside the box then, and the words say so.
  await expect(page.getByTestId("palette")).not.toHaveClass(/closed/);
  await page.getByTestId("qb-grip").focus();
  let covered = false;
  for (let n = 0; n < 40 && !covered; n++) {
    await page.keyboard.press("Shift+ArrowLeft");
    await frames(page);
    covered = (await said.textContent()) === "That place is covered. The buttons are beside the box";
  }
  expect(covered).toBe(true);
  await page.getByTestId("qb-back").focus();
  await page.keyboard.press("Enter");
  await expect(said).toHaveText("Buttons are beside the box again");
});

test("near the right edge the first arrow key widens the bar with the button back, and still says which way it moved", async ({ page }) => {
  await openDiagram(page, KEY);
  const canvas = (await page.getByTestId("canvas").boundingBox())!;
  const ids = await page.locator(".react-flow__node").evaluateAll((all) =>
    all
      .map((n) => ({ id: n.getAttribute("data-id")!, right: n.getBoundingClientRect().right }))
      .sort((a, b) => b.right - a.right)
      .map((n) => n.id),
  );
  await pick(page, ids[0]!);
  const before = (await page.locator(".quick-bar").boundingBox())!;
  // The case is there: less room at its right than the button back needs.
  expect(canvas.x + canvas.width - before.x - before.width).toBeLessThan(25);
  await page.getByTestId("qb-grip").focus();
  await page.keyboard.press("ArrowDown");
  await expect(page.getByTestId("qb-said")).toHaveText("Buttons moved down");
  expect((await page.locator(".quick-bar").boundingBox())!.x).toBeLessThan(before.x - 5);
  await page.keyboard.press("ArrowRight");
  await expect(page.getByTestId("qb-said")).toHaveText("The buttons cannot go further");
});

test("the buttons of a step name their step, the title says what it opens and which step is shown, and equal words are read twice", async ({ page }) => {
  await openDiagram(page, "flow-sign-in");
  const rows = page.getByTestId("flow-steps").locator(":scope > li");
  const title = rows.nth(1).locator('[data-step-control="link"]');
  for (const name of ["Move up, step 2", "Move down, step 2", "Remove step 2"]) await expect(rows.nth(1).getByRole("button", { name, exact: true })).toBeVisible();
  await title.focus();
  await page.keyboard.press("Enter");
  await expect(title).toHaveAttribute("aria-current", "step");
  await expect(page.locator('[data-step-control="link"][aria-current]')).toHaveCount(1);
  const body = await title.getAttribute("aria-controls");
  await expect(page.locator(`[id="${body}"]`)).toBeVisible();
  await expect.poll(() => title.evaluate((e) => getComputedStyle(e).fontWeight)).toBe("700");
  const said = page.getByTestId("step-moved");
  await rows.nth(1).getByRole("button", { name: "Move up, step 2" }).focus();
  await page.keyboard.press("Enter");
  await expect(said).toHaveText("Step moved to place 1 of 6");
  const first = await said.locator("span").elementHandle();
  await rows.nth(1).getByRole("button", { name: "Move up, step 2" }).focus();
  await page.keyboard.press("Enter");
  await expect.poll(() => first!.evaluate((e) => e.isConnected)).toBe(false);
  await expect(said).toHaveText("Step moved to place 1 of 6");
});

/** Keyboard and names on the canvas work of Wave 38a: the focus is not lost after a link, a delete, a step change or a menu entry, a faded box can be read, and tabs, the mark Deprecated and the small links are told and sized as they should be. */

import type { Page } from "@playwright/test";
import { expect, node, openDiagram, test } from "./fixtures.js";

const KEY = "containers-internet-banking-system";
const API = "api-application";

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

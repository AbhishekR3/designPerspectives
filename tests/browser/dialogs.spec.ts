/** One dialog system: confirm and prompt dialogs, focus handling, and the global shortcuts staying off. */

import { api, confirmDialog, expect, node, openDiagram, test, waitUntil } from "./fixtures.js";

const KEY = "containers-internet-banking-system";

const dialog = (page: import("@playwright/test").Page) => page.getByTestId("dialog");
const inDialog = (page: import("@playwright/test").Page) => page.evaluate(() => !!document.activeElement?.closest('[role="dialog"]'));

test("Delete asks first: Cancel keeps the element, Confirm deletes it", async ({ page, server }) => {
  await openDiagram(page, KEY);
  const has = async () => (await api(server, "/state")).elements.some((e: { id: string }) => e.id === "mobile-app");
  await node(page, "mobile-app").click();
  await page.keyboard.press("Delete");
  await expect(dialog(page)).toBeVisible();
  await expect(page.getByTestId("dialog-title")).toContainText('Delete "Mobile App"');
  await expect(dialog(page)).toHaveAttribute("aria-modal", "true");
  await page.getByTestId("dialog-cancel").click();
  await expect(dialog(page)).toHaveCount(0);
  await expect(node(page, "mobile-app")).toBeVisible();
  expect(await has()).toBe(true);

  await page.keyboard.press("Delete");
  await expect(dialog(page)).toBeVisible();
  await confirmDialog(page);
  await waitUntil(async () => !(await has()));
});

test("Enter confirms a confirm dialog", async ({ page, server }) => {
  await openDiagram(page, KEY);
  await node(page, "mobile-app").click();
  await page.keyboard.press("Delete");
  await expect(dialog(page)).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(dialog(page)).toHaveCount(0);
  await waitUntil(async () => !(await api(server, "/state")).elements.some((e: { id: string }) => e.id === "mobile-app"));
});

test("the Enter that picks a search result does not answer the question it raises; a new Enter does", async ({ page }) => {
  await openDiagram(page, KEY);
  await node(page, "api-application").click({ button: "right" });
  await page.getByTestId("ctx-comment").click();
  await page.getByTestId("new-comment-text").fill("Is this behind the gateway?");
  await page.getByTestId("new-comment-name").fill("Sam");
  await page.getByTestId("new-comment-submit").click();
  const thread = page.locator("[data-testid^=thread-]").first();
  await thread.getByRole("button", { name: "Edit" }).click();
  const text = thread.locator("[data-testid^=edit-][data-testid$=-text]");
  await text.fill("Half typed");

  await page.getByTestId("search").click();
  await page.getByTestId("search-input").fill("Mobile App");
  await expect(page.getByTestId("result-mobile-app")).toBeVisible();
  // Held down for a moment: the second one is the keyboard's own repeat.
  await page.keyboard.down("Enter");
  await expect(dialog(page)).toContainText("Discard your unsaved changes?");
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  await page.waitForTimeout(300);
  await expect(dialog(page)).toBeVisible();
  await expect(text).toHaveValue("Half typed");
  await page.getByTestId("dialog-cancel").click();
  await expect(dialog(page)).toHaveCount(0);
  await expect(text).toHaveValue("Half typed");

  // Again, and this time the question is answered with an Enter of its own.
  await page.getByTestId("search").click();
  await page.getByTestId("search-input").fill("Mobile App");
  await page.keyboard.press("Enter");
  await expect(dialog(page)).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(dialog(page)).toHaveCount(0);
  await expect(node(page, "mobile-app")).toHaveClass(/selected/);
  await expect(text).toHaveCount(0);
});

test("an Enter held down on a button does not confirm the dialog that the button opens", async ({ page, server }) => {
  await openDiagram(page, KEY);
  const has = async () => (await api(server, "/state")).elements.some((e: { id: string }) => e.id === "mobile-app");
  await node(page, "mobile-app").click();
  await page.getByTestId("object-panel").getByRole("button", { name: "Delete", exact: true }).focus();
  await page.keyboard.down("Enter");
  await expect(dialog(page)).toBeVisible();
  await expect(page.getByTestId("dialog-confirm")).toBeFocused();
  for (let i = 0; i < 3; i++) await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  await page.waitForTimeout(300);
  await expect(dialog(page)).toBeVisible();
  expect(await has()).toBe(true);
  await page.keyboard.press("Enter");
  await expect(dialog(page)).toHaveCount(0);
  await waitUntil(async () => !(await has()));
});

test("Escape in a dialog closes it and does not clear the selection", async ({ page }) => {
  await openDiagram(page, KEY);
  await node(page, "mobile-app").click();
  await page.keyboard.press("Delete");
  await expect(dialog(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog(page)).toHaveCount(0);
  await expect(node(page, "mobile-app")).toHaveClass(/selected/);
  await expect(page.getByTestId("object-panel")).toBeVisible();
  // With no dialog open, Escape clears the selection as before.
  await page.keyboard.press("Escape");
  await expect(node(page, "mobile-app")).not.toHaveClass(/selected/);
});

test("with a dialog open, Delete and arrow keys do not reach the canvas", async ({ page, server }) => {
  await openDiagram(page, KEY);
  const count = async () => (await api(server, "/state")).elements.length;
  const before = await count();
  await node(page, "mobile-app").click();
  const box = await node(page, "mobile-app").boundingBox();
  await page.keyboard.press("Delete");
  await expect(dialog(page)).toBeVisible();
  for (const k of ["ArrowRight", "ArrowRight", "ArrowDown", "Delete", "Backspace", "Control+z", "Control+c"]) await page.keyboard.press(k);
  await page.waitForTimeout(500);
  await expect(dialog(page)).toBeVisible();
  expect(await node(page, "mobile-app").boundingBox()).toEqual(box);
  expect(await count()).toBe(before);
  await page.getByTestId("dialog-cancel").click();
  await expect(dialog(page)).toHaveCount(0);
});

test("Tab stays inside the dialog", async ({ page }) => {
  await openDiagram(page, KEY);
  await node(page, "mobile-app").click();
  await page.keyboard.press("Delete");
  await expect(dialog(page)).toBeVisible();
  expect(await inDialog(page)).toBe(true);
  for (let i = 0; i < 6; i++) {
    await page.keyboard.press("Tab");
    expect(await inDialog(page)).toBe(true);
  }
  for (let i = 0; i < 6; i++) {
    await page.keyboard.press("Shift+Tab");
    expect(await inDialog(page)).toBe(true);
  }
  await page.keyboard.press("Escape");
});

test("a prompt with only spaces cannot be confirmed", async ({ page, server }) => {
  await openDiagram(page, "landscape");
  await page.getByTestId("ws-name").click();
  await expect(dialog(page)).toBeVisible();
  const confirm = page.getByTestId("dialog-confirm");
  await expect(page.getByTestId("dialog-input")).toBeFocused();
  await page.getByTestId("dialog-input").fill("    ");
  await expect(confirm).toBeDisabled();
  await page.keyboard.press("Enter");
  await expect(dialog(page)).toBeVisible(); // Enter does nothing while it is disabled
  await page.getByTestId("dialog-input").fill("  Plan A  ");
  await expect(confirm).toBeEnabled();
  await page.keyboard.press("Enter");
  await expect(dialog(page)).toHaveCount(0);
  await waitUntil(async () => (await api(server, "/state")).workspace.name === "Plan A");
});

test("cancelling a prompt changes nothing", async ({ page, server }) => {
  await openDiagram(page, "landscape");
  const name = (await api(server, "/state")).workspace.name;
  await page.getByTestId("ws-name").click();
  await page.getByTestId("dialog-input").fill("Nope");
  await page.keyboard.press("Escape");
  await expect(dialog(page)).toHaveCount(0);
  await page.waitForTimeout(300);
  expect((await api(server, "/state")).workspace.name).toBe(name);
});

test("focus returns to the control that opened the dialog", async ({ page }) => {
  await openDiagram(page, KEY);
  await node(page, "mobile-app").click();
  const del = page.getByTestId("delete-element");
  await del.focus();
  await page.keyboard.press("Enter");
  await expect(dialog(page)).toBeVisible();
  await expect(page.getByTestId("dialog-confirm")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(dialog(page)).toHaveCount(0);
  await expect(del).toBeFocused();
});

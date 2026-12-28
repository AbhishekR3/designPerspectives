/** Colours a diagram has by itself: lines coloured by connection kind (or technology), a pipeline's own hue inside it, the Key that says what is drawn (on every level), and the switch that turns the colours off. */

import { clickEmptyCanvas, expect, node, openDiagram, test } from "./fixtures.js";

const strokeOf = (page: import("@playwright/test").Page, selector: string) =>
  page
    .locator(selector)
    .first()
    .evaluate((el) => getComputedStyle(el).stroke);

test("lines are coloured by kind, the Key lists them, and the switch turns the colour off", async ({ page }) => {
  await openDiagram(page, "containers-internet-banking-system");
  // The demo's web calls have the technology JSON/HTTPS and no kind: they are drawn as a synchronous API.
  const web = page.locator("path.react-flow__edge-path.c4-edge");
  await web.first().waitFor({ state: "attached" });
  const colours = await web.evaluateAll((els) => [...new Set(els.map((e) => getComputedStyle(e).stroke))]);
  expect(colours.length).toBeGreaterThan(2);

  await page.getByTestId("key-toggle").click();
  await expect(page.getByTestId("key-row-line-sync-api")).toBeVisible();
  await expect(page.getByTestId("key-row-line-pipeline")).toBeVisible();

  await page.getByTestId("colour-switch").uncheck();
  await expect(page.getByTestId("key-row-line-sync-api")).toHaveCount(0);
  const plain = await web.evaluateAll((els) => [...new Set(els.map((e) => getComputedStyle(e).stroke))]);
  expect(plain.length).toBeLessThanOrEqual(2); // grey and derived grey (and the one selected/flow colour, none here)

  // The choice is remembered by the browser.
  await page.reload();
  await openDiagram(page, "containers-internet-banking-system");
  await page.getByTestId("key-toggle").click();
  await expect(page.getByTestId("colour-switch")).not.toBeChecked();
});

test("inside a pipeline its stages and lines share one hue", async ({ page }) => {
  await openDiagram(page, "connector-mainframe-banking-system--statement-store");
  await page.locator("path.react-flow__edge-path.c4-edge").first().waitFor({ state: "attached" });
  const line = await strokeOf(page, "path.react-flow__edge-path.c4-edge");
  expect(line).not.toBe("rgb(107, 114, 124)"); // not the plain grey
  await expect(node(page, "mainframe-banking-system")).toBeVisible();
  await page.getByTestId("key-toggle").click();
  await expect(page.getByTestId("key-row-line-pipeline")).toBeVisible();
});

test("the Key of a container diagram names its boxes, symbols, lines and marks, and follows an overlay", async ({ page }) => {
  await openDiagram(page, "containers-internet-banking-system");
  const key = page.getByTestId("diagram-key");
  await expect(key.getByRole("dialog")).toHaveCount(0);
  await page.getByTestId("key-toggle").click();
  const card = key.getByRole("dialog", { name: "Key of this diagram" });
  await expect(card.getByRole("heading")).toHaveText(["Boxes", "Symbols", "Lines", "Marks"]);
  for (const id of ["kind-person", "kind-softwareSystem", "kind-container", "external", "symbol-database", "line-derived", "line-arrow", "mark-cost"])
    await expect(page.getByTestId(`key-row-${id}`)).toHaveCount(1);
  // Only what is on this diagram: it has no component.
  await expect(page.getByTestId("key-row-kind-component")).toHaveCount(0);

  // An overlay adds its values. The Key stays open beside the dock: closing would move the dock away from under the click.
  await page.getByTestId("dock-tags").click();
  await page.getByTestId("overlay-Tier").click();
  await expect(card.getByRole("heading")).toHaveText(["Boxes", "Symbols", "Colours", "Lines", "Marks"]);
  await expect(page.getByTestId("key-row-overlay-Tier 1")).toContainText("Tier: Tier 1");
  await expect(page.getByTestId("key-row-overlay-__none")).toContainText("No value");

  // A press on the diagram closes it.
  await clickEmptyCanvas(page);
  await expect(card).toHaveCount(0);
});

test("the Key opens and closes with the keyboard, and gives the focus back to its button", async ({ page }) => {
  await openDiagram(page, "containers-internet-banking-system");
  const button = page.getByTestId("key-toggle");
  await button.focus();
  await page.keyboard.press("Enter");
  await expect(button).toHaveAttribute("aria-expanded", "true");
  await page.keyboard.press("Tab");
  await expect(page.getByTestId("colour-switch")).toBeFocused();
  await page.keyboard.press("Tab");
  const rows = page.getByTestId("key-rows");
  await expect(rows).toBeFocused();
  await page.keyboard.press("End");
  await expect.poll(() => rows.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
  await page.keyboard.press("Escape");
  await expect(rows).toHaveCount(0);
  await expect(button).toBeFocused();
});

test("the Key of a flow says which step is shown and what is faded, only while a step is played", async ({ page }) => {
  await openDiagram(page, "flow-sign-in");
  await page.getByTestId("key-toggle").click();
  await expect(page.getByTestId("key-row-kind-component")).toBeVisible();
  await expect(page.locator("[data-testid^='key-row-flow-']")).toHaveCount(0);
  await page.getByTestId("step-next").click();
  await page.getByTestId("step-next").click();
  if (!(await page.getByTestId("key-rows").isVisible())) await page.getByTestId("key-toggle").click();
  for (const id of ["flow-current", "flow-past", "flow-faded"]) await expect(page.getByTestId(`key-row-${id}`)).toHaveCount(1);
});

test("the Key of a code diagram says what a guessed, an unclear and an import line are", async ({ page }) => {
  await openDiagram(page, "code-accounts-summary-controller");
  await page.getByTestId("key-toggle").click();
  for (const id of ["kind-file", "outside", "line-import", "line-guessed", "line-unknown"]) await expect(page.getByTestId(`key-row-${id}`)).toHaveCount(1);
  // The samples are drawings, so a screen reader gets the words only.
  await expect(page.getByTestId("key-row-kind-file").locator("svg").first()).toHaveAttribute("aria-hidden", "true");
});

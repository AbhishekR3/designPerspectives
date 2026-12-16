/** Stage A3: overlay dock (tags, characteristics, cost), Focus/Hide filters, ratings and cost in the
 *  object panel, the flow step card, and search. */

import { api, expect, openDiagram, test, waitUntil } from "./fixtures.js";

test("tag overlay, focus and hide", async ({ page }) => {
  await openDiagram(page, "components-api-application");
  await page.getByTestId("dock-tags").click();
  await page.getByTestId("overlay-Risk").click();
  await expect(page.getByTestId("badge-security-component")).toContainText("High");
  // Focus on High: other boxes are dimmed.
  await page.getByTestId("chip-High").click();
  await page.getByTestId("filter-focus").click();
  await expect(page.getByTestId("node-security-component")).not.toHaveClass("dimmed");
  expect(await page.getByTestId("node-sign-in-controller").getAttribute("class")).toContain("dimmed");
  // Hide High: those boxes leave the canvas.
  await page.getByTestId("chip-High").click();
  await page.getByTestId("filter-hide").click();
  await expect(page.getByTestId("node-security-component")).toHaveCount(0);
  await page.getByTestId("clear-filters").click();
  await expect(page.getByTestId("node-security-component")).toHaveCount(1);
});

test("characteristic overlay and rating", async ({ page, server }) => {
  await openDiagram(page, "containers-internet-banking-system");
  await page.getByTestId("node-web-application").click();
  await page.getByTestId("char-add-rating").selectOption("Testability");
  await page.getByTestId("rate-Testability-5").click();
  await waitUntil(async () => (await api(server, "/state")).elements.find((e: any) => e.id === "web-application").characteristics.some((r: any) => r.name === "Testability" && r.rating === 5));
  await page.getByTestId("dock-char").click();
  await page.locator("[data-testid='overlay-@char:Testability']").click();
  await expect(page.getByTestId("badge-web-application")).toContainText("★★★★★");
  await expect(page.getByTestId("badge-mobile-app")).toContainText("★★☆☆☆");
});

test("a rating in quarter steps is kept and shown", async ({ page, server }) => {
  await openDiagram(page, "containers-internet-banking-system");
  await page.getByTestId("node-web-application").click();
  await page.getByTestId("char-add-rating").selectOption("Testability");
  const field = page.getByTestId("rating-value-Testability");
  await field.fill("3.75");
  await field.blur();
  await waitUntil(async () => (await api(server, "/state")).elements.find((e: any) => e.id === "web-application").characteristics.some((r: any) => r.name === "Testability" && r.rating === 3.75));
  await page.reload();
  await page.getByTestId("node-web-application").click();
  await expect(page.getByTestId("rating-value-Testability")).toHaveValue("3.75");
  await page.getByTestId("dock-char").click();
  await page.locator("[data-testid='overlay-@char:Testability']").click();
  await expect(page.getByTestId("badge-web-application")).toContainText("3.75");
});

test("cost lines and overlay", async ({ page, server }) => {
  await openDiagram(page, "containers-internet-banking-system");
  await page.getByTestId("node-web-application").click();
  const sec = page.getByTestId("sec-cost");
  await sec.getByTestId("cost-rows-add").click();
  const rows = sec.locator(".rowed");
  const last = rows.nth((await rows.count()) - 1);
  await last.locator("input").nth(0).fill("CDN");
  await last.locator("input").nth(1).fill("20");
  await last.locator("input").nth(1).blur();
  await waitUntil(async () => (await api(server, "/state")).elements.find((e: any) => e.id === "web-application").costTotal === 200);
  await page.getByTestId("dock-cost").click();
  await page.locator("[data-testid='overlay-@cost']").click();
  await expect(page.getByTestId("badge-web-application")).toContainText("200");
  await expect(page.getByTestId("cost-total")).toContainText("/mo");
});

test("flow card: introduction, steps, conclusion", async ({ page }) => {
  await openDiagram(page, "flow-sign-in");
  const card = page.getByTestId("player");
  await expect(card).toContainText("Introduction");
  await page.getByTestId("step-next").click();
  await expect(card).toContainText("1.");
  await expect(card).toContainText("To");
  for (let i = 0; i < 30; i++) {
    // walk to the end; the flow has fewer steps than this
    if (await page.getByTestId("step-next").isDisabled()) break;
    await page.getByTestId("step-next").click();
  }
  await expect(card).toContainText("Conclusion");
  await expect(page.getByTestId("step-next")).toBeDisabled();
});

test("search reveals object", async ({ page }) => {
  await openDiagram(page, "landscape");
  await page.keyboard.press("Control+k");
  await page.getByTestId("search-input").fill("pii");
  await page.getByTestId("search-input").press("Enter");
  await page.waitForTimeout(1200);
  await expect(page.getByTestId("node-pii-masker")).toBeVisible();
  await expect(page.getByTestId("object-panel")).toBeVisible();
});

test("search is a modal dialog: Tab stays inside, Escape returns focus and keeps the selection", async ({ page }) => {
  await openDiagram(page, "containers-internet-banking-system");
  await page.getByTestId("node-web-application").click();
  await expect(page.getByTestId("object-panel")).toBeVisible();
  const opener = page.getByTestId("new-draft");
  await opener.focus();
  await expect(opener).toBeFocused();

  await page.keyboard.press("Control+k");
  const dialog = page.getByRole("dialog", { name: "Search" });
  await expect(dialog).toHaveAttribute("aria-modal", "true");
  await expect(page.getByTestId("search-input")).toBeFocused();
  await page.getByTestId("search-input").fill("a");
  const controls = await dialog.locator("input, button:not([disabled])").count();
  expect(controls).toBeGreaterThan(2);

  // More presses than there are controls, both ways round: focus never leaves the dialog.
  for (const key of ["Tab", "Shift+Tab"]) {
    for (let i = 0; i < controls + 2; i++) {
      await page.keyboard.press(key);
      expect(await dialog.evaluate((d) => d.contains(document.activeElement))).toBe(true);
    }
  }

  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(opener).toBeFocused();
  // Escape closed only the search; it did not clear the selection behind it.
  await expect(page.getByTestId("object-panel")).toBeVisible();
});

test("a typed rating is kept when Driving is clicked next", async ({ page, server }) => {
  await openDiagram(page, "containers-internet-banking-system");
  await page.getByTestId("node-web-application").click();
  await page.getByTestId("char-add-rating").selectOption("Testability");
  const field = page.getByTestId("rating-value-Testability");
  await field.fill("3.75");
  await page.getByTestId("characteristics").locator(".char-row", { hasText: "Testability" }).getByRole("button", { name: "Driving" }).click();
  const rated = (r: any) => r.name === "Testability" && r.rating === 3.75 && r.driving === true;
  await waitUntil(async () => (await api(server, "/state")).elements.find((e: any) => e.id === "web-application").characteristics.some(rated));
  await page.reload();
  await page.getByTestId("node-web-application").click();
  await expect(page.getByTestId("rating-value-Testability")).toHaveValue("3.75");
  expect((await api(server, "/state")).elements.find((e: any) => e.id === "web-application").characteristics.some(rated)).toBe(true);
});

test("text that is not a number is refused at the field and keeps the rating", async ({ page, server }) => {
  await openDiagram(page, "containers-internet-banking-system");
  await page.getByTestId("node-web-application").click();
  await page.getByTestId("char-add-rating").selectOption("Testability");
  const field = page.getByTestId("rating-value-Testability");
  await expect(field).toHaveValue("3");
  await field.fill("");
  await field.pressSequentially("3e");
  await field.blur();
  await expect(page.getByTestId("rating-bad-Testability")).toHaveText("Type a number from 1 to 5 in steps of 0.25.");
  await page.waitForTimeout(400);
  const rating = (await api(server, "/state")).elements.find((e: any) => e.id === "web-application").characteristics.find((r: any) => r.name === "Testability").rating;
  expect(rating).toBe(3);
});

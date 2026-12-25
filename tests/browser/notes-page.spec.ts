/** The Notes page (REC-02, Wave 2a): every object note and sticky note, grouped, searchable, reachable by keyboard, and each row shows its place. */

import { expect, openDiagram, test, waitUntil, type Server } from "./fixtures.js";

const KEY = "containers-internet-banking-system";

// The demo's own sticky notes and comment are what the page lists.
test.use({ sampleNotes: true });

async function setNote(server: Server, id: string, notes: string): Promise<void> {
  const r = await fetch(`${server.url}api/elements/${id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ notes }) });
  expect(r.ok).toBe(true);
}

test("the Notes page lists notes in groups, filters with the search and counts what matches", async ({ page, server }) => {
  await setNote(server, "mobile-app", "Needs a rewrite of the zebra login");
  await openDiagram(page, KEY);
  await page.getByTestId("notes-btn").click();
  await expect(page.getByTestId("notes-page")).toBeVisible();
  await expect(page).toHaveURL(/p=notes/);
  await expect(page.getByTestId("notes-group-container")).toContainText("Mobile App");
  await expect(page.getByTestId("notes-group-stickies")).toContainText("Rate limits");
  const total = await page.getByTestId("notes-count").innerText();
  expect(total).toMatch(/^\d+ notes?$/);

  await page.getByTestId("notes-search").fill("zebra");
  await expect(page.getByTestId("notes-count")).toHaveText(/^1 of \d+$/);
  await expect(page.getByTestId("notes-group-container")).toContainText("Mobile App");
  await expect(page.getByTestId("notes-group-stickies")).toHaveCount(0);

  await page.getByTestId("notes-search").fill("no such text anywhere");
  await expect(page.getByTestId("notes-count")).toHaveText(/^0 of \d+$/);
  await expect(page.getByTestId("notes-group-container")).toHaveCount(0);

  await page.getByTestId("notes-search").fill("");
  await expect(page.getByTestId("notes-count")).toHaveText(total);
});

test("keyboard: Tab from the search to a row's Show button, Enter shows the object, Escape closes", async ({ page, server }) => {
  await setNote(server, "mobile-app", "Needs a rewrite of the zebra login");
  await openDiagram(page, KEY);
  await page.getByTestId("notes-btn").click();
  await page.getByTestId("notes-search").focus();
  await page.getByTestId("notes-search").fill("zebra");
  await expect(page.getByTestId("notes-count")).toHaveText(/^1 of/);
  await page.keyboard.press("Tab");
  await expect(page.getByTestId("notes-row-mobile-app").getByRole("button")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("notes-page")).toHaveCount(0);
  await expect(page.getByTestId("object-panel").locator("input[value='Mobile App']")).toHaveCount(1);
  await expect(page.getByTestId("object-panel")).toContainText("Needs a rewrite of the zebra login");
  await expect(page).toHaveURL(/#\/d\//);

  // Escape closes the page.
  await page.getByTestId("notes-btn").click();
  await expect(page.getByTestId("notes-page")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("notes-page")).toHaveCount(0);
});

test("Escape closes the page with nothing selected and the focus on its button or nowhere", async ({ page }) => {
  await openDiagram(page, KEY);
  const button = page.getByTestId("notes-btn");
  await button.press("Enter");
  await expect(page.getByTestId("notes-page")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("notes-page")).toHaveCount(0);
  await expect(button).toBeFocused();
  await button.press("Enter");
  await expect(page.getByTestId("notes-page")).toBeVisible();
  await page.evaluate(() => (document.activeElement as HTMLElement).blur());
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("notes-page")).toHaveCount(0);
});

test("a sticky row opens its diagram on the sticky", async ({ page }) => {
  await openDiagram(page, "landscape");
  await page.getByTestId("notes-btn").click();
  await page.getByTestId("notes-search").fill("rate limits");
  await expect(page.getByTestId("notes-count")).toHaveText(/^1 of/);
  await page.keyboard.press("Tab");
  const row = page.getByTestId("notes-row-st-demo-rate-limits");
  await expect(row.getByRole("button")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("notes-page")).toHaveCount(0);
  await waitUntil(async () => page.url().includes(KEY));
  await expect(page.getByTestId("sticky-st-demo-rate-limits")).toBeVisible();
  await expect(page.getByTestId("sticky-st-demo-rate-limits")).toBeFocused();
});

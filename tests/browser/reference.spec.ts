/** Reference notes in the browser (Wave 3): starter entries, reading and editing an entry by keyboard, and the search finding the Decisions page. */

import { expect, openDiagram, test } from "./fixtures.js";

const KEY = "containers-internet-banking-system";

test.describe("reference notes", () => {
  test("add the starters, open an entry, edit and save it with the keyboard", async ({ page }) => {
    await openDiagram(page, KEY);
    await page.getByTestId("reference-btn").click();
    await expect(page.getByTestId("reference-page")).toBeVisible();
    await page.getByTestId("reference-starters").click();
    await expect(page.getByTestId("reference-starters")).toHaveCount(0);
    const rows = page.getByTestId("reference-list").locator("button.dec-item");
    expect(await rows.count()).toBeGreaterThan(5);

    // Search narrows the list; the first row opens with its sections.
    await page.getByTestId("reference-search").fill("entity");
    await rows.first().click();
    await expect(page.getByTestId("reference-entry")).toContainText("Summary");
    await page.getByTestId("reference-entry").getByRole("heading", { level: 2 }).textContent();

    await page.getByTestId("reference-edit").click();
    await page.getByTestId("reference-field-notes").fill("Seen in our statements service.");
    await page.keyboard.press("ControlOrMeta+Enter");
    await expect(page.getByTestId("reference-editor")).toHaveCount(0);
    await expect(page.getByTestId("reference-entry")).toContainText("Seen in our statements service.");

    // A heading line in a section is refused with the server's message.
    await page.getByTestId("reference-edit").click();
    await page.getByTestId("reference-field-example").fill("# Not allowed");
    await page.getByTestId("reference-save").click();
    await expect(page.getByTestId("reference-error")).toBeVisible();

    // Escape leaves the editor (asks first because of the unsaved text).
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("dialog")).toContainText("Discard your unsaved changes?");
    await page.getByTestId("dialog-confirm").click();
    await expect(page.getByTestId("reference-editor")).toHaveCount(0);
  });

  test("searching for ADR finds the Decisions page, which keeps its name", async ({ page }) => {
    await openDiagram(page, KEY);
    await page.keyboard.press("ControlOrMeta+k");
    await page.getByTestId("search-input").fill("ADR");
    await expect(page.getByTestId("result-page-decisions")).toBeVisible();
    await page.getByTestId("search-input").press("Enter");
    await expect(page.getByTestId("decisions-page")).toBeVisible();
    await expect(page.getByTestId("open-decisions")).toContainText("Decisions");
  });
});

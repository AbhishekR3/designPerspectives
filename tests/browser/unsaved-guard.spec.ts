/** The unsaved-work guard (CAN-11): a form with a Save button asks before its unsaved text is lost, and is quiet once saved. */

import { expect, openDiagram, test } from "./fixtures.js";

test.describe("unsaved-work guard", () => {
  test("a dialog with typed text asks before Escape closes it; Cancel keeps the text, Discard closes it", async ({ page }) => {
    await page.getByTestId("breadcrumb").waitFor();
    await page.getByTestId("new-tag-group").click();
    await page.getByTestId("tg-name").fill("Team");
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("dialog")).toContainText("Discard your unsaved changes?");
    await page.getByTestId("dialog-cancel").click();
    await expect(page.getByTestId("tg-name")).toHaveValue("Team");
    await page.keyboard.press("Escape");
    await page.getByTestId("dialog-confirm").click();
    await expect(page.getByTestId("tg-name")).toHaveCount(0);
  });

  test("an untouched dialog closes without a question", async ({ page }) => {
    await page.getByTestId("breadcrumb").waitFor();
    await page.getByTestId("new-tag-group").click();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("tg-name")).toHaveCount(0);
    await expect(page.getByTestId("dialog")).toHaveCount(0);
  });

  test("the import answers ask before another diagram opens, and not after Save", async ({ page }) => {
    await openDiagram(page, "containers-internet-banking-system");
    await page.getByTestId("open-import").click();
    await expect(page.getByTestId("import-page")).toBeVisible();
    await page.getByTestId("intake-name").fill("Internet Banking");
    await page.locator('[data-testid^="diagram-components-"]').first().click();
    await expect(page.getByTestId("dialog")).toContainText("Discard your unsaved changes?");
    await page.getByTestId("dialog-cancel").click();
    await expect(page.getByTestId("intake-name")).toHaveValue("Internet Banking");

    await page.getByTestId("intake-save").click();
    await expect(page.getByTestId("toast-success")).toContainText("Saved the answers");
    await page.locator('[data-testid^="diagram-components-"]').first().click();
    await expect(page.getByTestId("dialog")).toHaveCount(0);
  });

  test("a changed address is undone while the question is open", async ({ page }) => {
    await openDiagram(page, "landscape");
    const before = await page.evaluate(() => window.location.hash);
    await page.getByTestId("new-tag-group").click();
    await page.getByTestId("tg-name").fill("Team");
    await page.evaluate(() => (window.location.hash = "#/d/context-internet-banking-system"));
    await expect(page.getByTestId("dialog")).toContainText("Discard your unsaved changes?");
    expect(await page.evaluate(() => window.location.hash)).toBe(before);
    await page.getByTestId("dialog-cancel").click();
    await expect(page.getByTestId("tg-name")).toHaveValue("Team");
    expect(await page.evaluate(() => window.location.hash)).toBe(before);
  });
});

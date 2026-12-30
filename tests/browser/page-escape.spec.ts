/** Escape on the pages over the diagram (Wave 32b, CAN-11): the Import page, the guided import and the talk have it too, a field keeps it, and it closes nothing while a character is being composed. */

import type { Page } from "@playwright/test";
import { expect, openDiagram, test } from "./fixtures.js";
import { answered, openAt, putRepo, scanned } from "./interviewHelpers.js";

/** Escape as the browser sends it while an input method holds a half-made character: it is the method's, not the page's. */
const composing = (page: Page, testId: string) =>
  page.getByTestId(testId).evaluate((el) => {
    (el.querySelector("input, h1") ?? el).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true, isComposing: true }));
  });

test.describe("the pages over the diagram", () => {
  for (const [name, address, id] of [
    ["Model", "model", "model-page"],
    ["Dependencies", "dependencies/api-application", "dependencies-page"],
    ["Findings", "findings", "findings-page"],
    ["Coupling", "metrics", "metrics-page"],
    ["Rules", "rules", "rules-page"],
    ["Notes", "notes", "notes-page"],
    ["Review", "review", "review-page"],
    ["Characteristics", "characteristics", "characteristics-page"],
    ["Data access", "access", "access-page"],
    ["Decisions", "decisions", "decisions-page"],
    ["Library", "reference", "reference-page"],
    ["Import code", "import", "import-page"],
  ] as const)
    test(`${name}: Escape while a character is composed is not the page's, the next one closes it`, async ({ page }) => {
      await openDiagram(page, "landscape");
      await page.evaluate((p) => (window.location.hash = `#/d/landscape?p=${p}`), address);
      await expect(page.getByTestId(id)).toBeVisible();
      await composing(page, id);
      await page.waitForTimeout(100);
      await expect(page.getByTestId(id)).toBeVisible();
      await page.getByTestId(id).locator("h1").focus();
      await page.keyboard.press("Escape");
      await expect(page.getByTestId(id)).toHaveCount(0);
    });
});

test("Import code: Escape closes the page and gives the focus back; a field keeps the key, and a dialog comes first", async ({ page }) => {
  await openDiagram(page, "landscape");
  const button = page.getByTestId("open-import");
  await button.press("Enter");
  await expect(page.getByTestId("import-page")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("import-page")).toHaveCount(0);
  await expect(button).toBeFocused();

  await button.press("Enter");
  await page.getByTestId("import-advanced").locator("summary").first().click();
  const field = page.getByTestId("import-section-about").locator("textarea, input[type=text], input:not([type])").first();
  await field.fill("Half typed");
  await field.press("Escape");
  await expect(page.getByTestId("import-page")).toBeVisible();
  // Out of the field the key is the page's, and what is typed is asked about.
  await page.getByTestId("import-page").locator("h1").focus();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("dialog")).toContainText("The answers about this system are not saved.");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("dialog")).toHaveCount(0);
  await expect(page.getByTestId("import-page")).toBeVisible();
});

test.describe("inside the Import page", () => {
  test.use({ project: "empty" });
  test("the guided import and the talk go one step back, to the Import page", async ({ page, server }) => {
    putRepo(server.root);
    scanned(server.root);
    answered(server.root);
    await openAt(page);
    await expect(page.getByTestId("interview-page")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("interview-page")).toHaveCount(0);
    await expect(page.getByTestId("import-page")).toBeVisible();
    await page.getByTestId("import-talk").click();
    await expect(page.getByTestId("talk-page")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("talk-page")).toHaveCount(0);
    await expect(page.getByTestId("import-page")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("import-page")).toHaveCount(0);
  });
});

/** The unsaved-work guard (CAN-11): a form with a Save button asks before its unsaved text is lost, and is quiet once saved. */

import type { Page } from "@playwright/test";
import { expect, node, openDiagram, test } from "./fixtures.js";

const KEY = "containers-internet-banking-system";
const API = "api-application";
const hash = (page: Page) => page.evaluate(() => window.location.hash);

/** Write a note on the API box; its thread is shown in the details panel. */
async function writeNote(page: Page) {
  await openDiagram(page, KEY);
  await node(page, API).click({ button: "right" });
  await page.getByTestId("ctx-comment").click();
  await page.getByTestId("new-comment-text").fill("Is this behind the gateway?");
  const name = page.getByTestId("new-comment-name");
  if (await name.count()) await name.fill("Sam");
  await page.getByTestId("new-comment-submit").click();
  const thread = page.locator("[data-testid^=thread-]").first();
  await expect(thread).toContainText("Is this behind the gateway?");
  return thread;
}

/** Start editing a note: the edit has a Save button, so it is guarded. Returns its text box. */
async function editNote(thread: ReturnType<Page["locator"]>) {
  await thread.getByRole("button", { name: "Edit" }).click();
  const text = thread.locator("[data-testid^=edit-][data-testid$=-text]");
  await expect(text).toBeVisible();
  return text;
}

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

  test("browser Back with unsaved import answers asks; Cancel stays on the page, Discard goes back after one question", async ({ page }) => {
    await openDiagram(page, KEY);
    await page.getByTestId("open-import").click();
    await expect(page.getByTestId("import-page")).toBeVisible();
    const onPage = await hash(page);
    await page.getByTestId("intake-name").fill("Internet Banking");

    await page.goBack();
    await expect(page.getByTestId("dialog")).toContainText("Discard your unsaved changes?");
    expect(await hash(page)).toBe(onPage);
    await page.getByTestId("dialog-cancel").click();
    await expect(page.getByTestId("import-page")).toBeVisible();
    await expect(page.getByTestId("intake-name")).toHaveValue("Internet Banking");
    await page.waitForTimeout(300);
    expect(await hash(page)).toBe(onPage);

    // Cancel rewrote nothing: Back asks again.
    await page.goBack();
    await expect(page.getByTestId("dialog")).toContainText("Discard your unsaved changes?");
    await page.getByTestId("dialog-confirm").click();
    await expect(page.getByTestId("import-page")).toHaveCount(0);
    await expect.poll(() => hash(page)).toBe(`#/d/${KEY}`);
    await page.waitForTimeout(500);
    await expect(page.getByTestId("dialog")).toHaveCount(0);
  });

  test("a dialog with typed text and a click on another diagram: one question, then the dialog closes and the diagram opens", async ({ page }) => {
    await openDiagram(page, KEY);
    const link = page.locator('[data-testid^="diagram-components-"]').first();
    const target = (await link.getAttribute("data-testid"))!.slice("diagram-".length);
    await page.getByTestId("new-tag-group").click();
    await page.getByTestId("tg-name").fill("Team");
    // The dialog covers the sidebar, so the click is sent to the link itself.
    await link.dispatchEvent("click");
    await expect(page.getByTestId("dialog")).toContainText("Discard your unsaved changes?");
    await page.getByTestId("dialog-confirm").click();
    await expect.poll(() => hash(page)).toBe(`#/d/${target}`);
    await expect(page.getByTestId("tg-name")).toHaveCount(0);
    await page.waitForTimeout(500);
    await expect(page.getByTestId("dialog")).toHaveCount(0);
  });

  test("a note being edited asks before another diagram opens, and nothing changes on Cancel", async ({ page }) => {
    const text = await editNote(await writeNote(page));
    await text.fill("Is this behind the load balancer?");
    const before = await hash(page);
    await page.locator('[data-testid^="diagram-components-"]').first().click();
    await expect(page.getByTestId("dialog")).toContainText("This note has changes that are not saved.");
    // Asked before anything moved: the note editor is still on screen.
    await expect(text).toHaveValue("Is this behind the load balancer?");
    await page.getByTestId("dialog-cancel").click();
    await expect(text).toHaveValue("Is this behind the load balancer?");
    expect(await hash(page)).toBe(before);
  });

  test("the Import code button asks before it closes the page with unsaved answers", async ({ page }) => {
    await openDiagram(page, KEY);
    await page.getByTestId("open-import").click();
    await page.getByTestId("intake-name").fill("Internet Banking");
    // The page covers the top bar: the button is used from the keyboard.
    await page.getByTestId("open-import").focus();
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("dialog")).toContainText("Discard your unsaved changes?");
    await page.getByTestId("dialog-cancel").click();
    await expect(page.getByTestId("intake-name")).toHaveValue("Internet Banking");
  });

  test("leaving an untouched decision editor does not ask about a note being edited elsewhere", async ({ page }) => {
    const thread = await writeNote(page);
    await page.getByTestId("open-decisions").click();
    await page.getByTestId("decision-0003").click();
    await page.getByTestId("decision-edit").click();
    await expect(page.getByTestId("decision-editor")).toBeVisible();
    // A note edit started while the editor is open (the details panel stays beside the page).
    const text = await editNote(thread);
    await text.fill("Changed while a decision is open");
    await page.getByTestId("decision-cancel").click();
    await expect(page.getByTestId("decision-editor")).toHaveCount(0);
    await page.waitForTimeout(300);
    await expect(page.getByTestId("dialog")).toHaveCount(0);
    await expect(text).toHaveValue("Changed while a decision is open");
  });

  test("a note whose kind alone was changed asks before Escape closes the edit", async ({ page }) => {
    const thread = await writeNote(page);
    const text = await editNote(thread);
    await thread.locator("[data-testid^=edit-][data-testid$=-kind-idea]").click();
    await text.focus();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("dialog")).toContainText("This note has changes that are not saved.");
    await page.getByTestId("dialog-cancel").click();
    await expect(text).toBeVisible();
  });
});

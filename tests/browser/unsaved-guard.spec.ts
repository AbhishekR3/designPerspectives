/** The unsaved-work guard (CAN-11): a form with a Save button asks before its unsaved text is lost, and is quiet once saved. */

import type { Page } from "@playwright/test";
import { api, clickEmptyCanvas, expect, node, openDiagram, test, waitUntil, type Server } from "./fixtures.js";

const KEY = "containers-internet-banking-system";
const API = "api-application";
const hash = (page: Page) => page.evaluate(() => window.location.hash);
/** Whether a reload or closing the tab would be warned about now. */
const warnsOnUnload = (page: Page) =>
  page.evaluate(() => {
    const e = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(e);
    return e.defaultPrevented;
  });

async function newDraft(server: Server, title: string): Promise<string> {
  const r = await fetch(`${server.url}api/drafts`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ title }) });
  return ((await r.json()) as { id: string }).id;
}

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

  test("another decision on the Decisions page does not ask about a note being edited in the details panel", async ({ page }) => {
    const thread = await writeNote(page);
    await page.getByTestId("open-decisions").click();
    await page.getByTestId("decision-0003").click();
    const text = await editNote(thread);
    await text.fill("Still being written");
    await page.getByTestId("decision-0002").click();
    await expect(page.getByTestId("decisions-page")).toContainText("0002");
    await page.waitForTimeout(300);
    await expect(page.getByTestId("dialog")).toHaveCount(0);
    await expect(text).toHaveValue("Still being written");
  });

  test("a draft picked in the sidebar asks about a decision being edited; Cancel keeps the edit and the version", async ({ page, server }) => {
    const id = await newDraft(server, "Try a cache");
    await page.reload();
    await openDiagram(page, KEY);
    await page.getByTestId("open-decisions").click();
    await page.getByTestId("decision-0003").click();
    await page.getByTestId("decision-edit").click();
    await page.getByTestId("decision-context").fill("Half a thought");
    const before = await hash(page);
    await page.getByTestId(`draft-${id}`).click();
    await expect(page.getByTestId("dialog")).toContainText("This decision has changes that are not saved.");
    await page.getByTestId("dialog-cancel").click();
    await expect(page.getByTestId("decision-context")).toHaveValue("Half a thought");
    await expect(page.getByTestId("draft-banner")).toHaveCount(0);
    expect(await hash(page)).toBe(before);
  });

  test("a paste while a note is being edited does not ask, and the note keeps its text (the copy is not selected)", async ({ page, server }) => {
    const thread = await writeNote(page);
    const before = ((await api(server, "/state")).elements as { id: string }[]).length;
    await node(page, API).click();
    await page.keyboard.press("ControlOrMeta+c");
    // The note edited from the diagram's own panel (nothing selected), so it is on screen when the paste comes.
    await clickEmptyCanvas(page);
    const text = await editNote(thread);
    await text.fill("Being written while a box is pasted");
    await clickEmptyCanvas(page);
    await page.keyboard.press("ControlOrMeta+v");
    await waitUntil(async () => ((await api(server, "/state")).elements as unknown[]).length > before);
    await page.waitForTimeout(500);
    await expect(page.getByTestId("dialog")).toHaveCount(0);
    await expect(text).toHaveValue("Being written while a box is pasted");
    await expect(page.getByTestId("field-name")).toHaveCount(0);
  });

  test("BMO settings: Discard on a move that keeps the page resets the form, and the next change counts again", async ({ page }) => {
    await page.getByTestId("breadcrumb").waitFor();
    await page.evaluate(() => (window.location.hash = "#/settings/credentials"));
    const enabled = page.getByTestId("bmo-enabled");
    await expect(enabled).toBeVisible();
    const was = await enabled.isChecked();
    await enabled.click();
    expect(await warnsOnUnload(page)).toBe(true);
    // The same page under another address: the gate asks, and the page stays.
    await page.evaluate(() => (window.location.hash = "#/settings/credentials/"));
    await expect(page.getByTestId("dialog")).toContainText("The BMO settings are not saved.");
    await page.getByTestId("dialog-confirm").click();
    await expect.poll(() => hash(page)).toBe("#/settings/credentials/");
    await expect(enabled).toBeChecked({ checked: was });
    expect(await warnsOnUnload(page)).toBe(false);
    await enabled.click();
    expect(await warnsOnUnload(page)).toBe(true);
  });

  test("a typed address refused with Cancel keeps its place in the history: Forward to it asks again, and Discard opens it", async ({ page }) => {
    await openDiagram(page, "landscape");
    const before = await hash(page);
    await page.getByTestId("new-tag-group").click();
    await page.getByTestId("tg-name").fill("Team");
    await page.evaluate(() => (window.location.hash = "#/d/context-internet-banking-system"));
    await expect(page.getByTestId("dialog")).toContainText("Discard your unsaved changes?");
    await page.getByTestId("dialog-cancel").click();
    await expect.poll(() => hash(page)).toBe(before);
    await page.goForward();
    await expect(page.getByTestId("dialog")).toContainText("Discard your unsaved changes?");
    expect(await hash(page)).toBe(before);
    await page.getByTestId("dialog-confirm").click();
    await expect.poll(() => hash(page)).toBe("#/d/context-internet-banking-system");
    await expect(page.getByTestId("crumb-context-internet-banking-system")).toBeVisible();
    await expect(page.getByTestId("tg-name")).toHaveCount(0);
  });

  test("without the Navigation API a typed address cannot be measured: asked with it showing, Cancel shows the old address again, Discard opens it", async ({ page }) => {
    await page.addInitScript(() => Object.defineProperty(window, "navigation", { value: undefined, configurable: true }));
    await page.reload();
    await openDiagram(page, "landscape");
    const before = await hash(page);
    await page.getByTestId("new-tag-group").click();
    await page.getByTestId("tg-name").fill("Team");
    await page.evaluate(() => (window.location.hash = "#/d/context-internet-banking-system"));
    await expect(page.getByTestId("dialog")).toContainText("Discard your unsaved changes?");
    expect(await hash(page)).toBe("#/d/context-internet-banking-system");
    await page.getByTestId("dialog-cancel").click();
    await expect.poll(() => hash(page)).toBe(before);
    await expect(page.getByTestId("tg-name")).toHaveValue("Team");

    await page.evaluate(() => (window.location.hash = "#/d/context-internet-banking-system"));
    await page.getByTestId("dialog-confirm").click();
    await expect(page.getByTestId("crumb-context-internet-banking-system")).toBeVisible();
    expect(await hash(page)).toBe("#/d/context-internet-banking-system");
    await expect(page.getByTestId("tg-name")).toHaveCount(0);
  });

  test("a decision being edited asks before the change list opens another decision", async ({ page, server }) => {
    const id = await newDraft(server, "Plan");
    await fetch(`${server.url}api/decisions/0004`, { method: "PUT", headers: { "Content-Type": "application/json", "X-DP-Model": `draft:${id}` }, body: JSON.stringify({ status: "accepted" }) });
    await page.goto(`${server.url}#/d/${KEY}?m=draft%3A${id}&c=base&p=decisions/0003`);
    await page.getByTestId("decision-edit").click();
    await page.getByTestId("decision-context").fill("Half a thought");
    await page.getByTestId("change-0004").click();
    await expect(page.getByTestId("dialog")).toContainText("This decision has changes that are not saved.");
    await page.getByTestId("dialog-cancel").click();
    await expect(page.getByTestId("decision-context")).toHaveValue("Half a thought");
  });

  test("a decision being edited asks before New decision", async ({ page }) => {
    await openDiagram(page, KEY);
    await page.getByTestId("open-decisions").click();
    await page.getByTestId("decision-0003").click();
    await page.getByTestId("decision-edit").click();
    await page.getByTestId("decision-context").fill("Half a thought");
    await page.getByTestId("decision-new").click();
    await expect(page.getByTestId("dialog")).toContainText("This decision has changes that are not saved.");
    await page.getByTestId("dialog-cancel").click();
    await expect(page.getByTestId("decision-context")).toHaveValue("Half a thought");
    await page.getByTestId("decision-new").click();
    await page.getByTestId("dialog-confirm").click();
    await expect(page.getByTestId("decision-new-title")).toBeVisible();
  });

  test("a click on another box asks about a note being edited; Cancel keeps the note and the selection", async ({ page }) => {
    const text = await editNote(await writeNote(page));
    await text.fill("Is this behind the load balancer?");
    await node(page, "web-application").click();
    await expect(page.getByTestId("dialog")).toContainText("This note has changes that are not saved.");
    await page.getByTestId("dialog-cancel").click();
    await expect(text).toHaveValue("Is this behind the load balancer?");
    await expect(page.getByTestId("field-name")).toHaveValue("API Application");
  });

  test("a change picked on the same diagram asks about a note being edited", async ({ page, server }) => {
    const id = await newDraft(server, "Add a ledger");
    await fetch(`${server.url}api/elements`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-DP-Model": `draft:${id}` },
      body: JSON.stringify({ kind: "container", parentId: "internet-banking-system", name: "Ledger" }),
    });
    const thread = await writeNote(page);
    await page.goto(`${server.url}#/d/${KEY}?m=draft%3A${id}&c=base`);
    await expect(page.getByTestId("draft-banner")).toBeVisible();
    await clickEmptyCanvas(page);
    const text = await editNote(thread);
    await text.fill("Being written");
    await page.getByTestId("change-list").locator("[data-testid^=change-]").filter({ hasText: "Ledger" }).first().click();
    await expect(page.getByTestId("dialog")).toContainText("This note has changes that are not saved.");
    await page.getByTestId("dialog-cancel").click();
    await expect(text).toHaveValue("Being written");
  });

  test("an address changed between the first render and the effects is followed, not written over", async ({ page }) => {
    await page.getByTestId("breadcrumb").waitFor();
    await page.evaluate(() => (window.location.hash = "#/d/landscape"));
    // On the next load, as soon as the app has rendered (before its effects run), the address moves to another diagram.
    await page.addInitScript(() => {
      if (sessionStorage.getItem("moved")) return;
      const seen = new MutationObserver(() => {
        if (!document.querySelector("[data-testid=app-loading]")) return;
        seen.disconnect();
        sessionStorage.setItem("moved", "1");
        window.location.hash = "#/d/context-internet-banking-system";
      });
      seen.observe(document, { childList: true, subtree: true });
    });
    await page.reload();
    await expect(page.getByTestId("crumb-context-internet-banking-system")).toBeVisible();
    expect(await page.evaluate(() => sessionStorage.getItem("moved"))).toBe("1");
    await page.waitForTimeout(500);
    expect(await hash(page)).toBe("#/d/context-internet-banking-system");
  });

  test("a dialog with typed text asks before Forward opens a page over the diagram", async ({ page }) => {
    await openDiagram(page, KEY);
    await page.getByTestId("open-import").click();
    await expect(page.getByTestId("import-page")).toBeVisible();
    await page.goBack();
    await expect(page.getByTestId("import-page")).toHaveCount(0);
    await page.getByTestId("new-tag-group").click();
    await page.getByTestId("tg-name").fill("Team");
    await page.goForward();
    await expect(page.getByTestId("dialog")).toContainText("Discard your unsaved changes?");
    await page.getByTestId("dialog-cancel").click();
    await expect(page.getByTestId("tg-name")).toHaveValue("Team");
    await expect(page.getByTestId("import-page")).toHaveCount(0);
  });

  test("without the Navigation API, Back to an entry of another numbering is not guessed: asked with it showing, Cancel shows the screen's address", async ({ page }) => {
    await page.addInitScript(() => Object.defineProperty(window, "navigation", { value: undefined, configurable: true }));
    await page.reload();
    await openDiagram(page, "landscape");
    // A typed address while nothing is unsaved: let through, and it starts a numbering of its own.
    await page.evaluate(() => (window.location.hash = "#/d/context-internet-banking-system"));
    await expect(page.getByTestId("crumb-context-internet-banking-system")).toBeVisible();
    const shown = await hash(page);
    await page.getByTestId("new-tag-group").click();
    await page.getByTestId("tg-name").fill("Team");
    await page.goBack();
    await expect(page.getByTestId("dialog")).toContainText("Discard your unsaved changes?");
    await page.getByTestId("dialog-cancel").click();
    await expect.poll(() => hash(page)).toBe(shown);
    await expect(page.getByTestId("tg-name")).toHaveValue("Team");
  });

  test("an address that names another diagram and a page opens both (the page is not closed by the diagram change)", async ({ page }) => {
    await openDiagram(page, "landscape");
    await page.evaluate((k) => (window.location.hash = `#/d/${k}?p=decisions/0003`), KEY);
    await expect(page.getByTestId("decisions-page")).toBeVisible();
    await expect(page.getByTestId("decision-record")).toBeVisible();
    await page.waitForTimeout(500);
    await expect(page.getByTestId("decisions-page")).toBeVisible();
  });
});

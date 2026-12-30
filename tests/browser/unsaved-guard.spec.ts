/** The unsaved-work guard (CAN-11): a form with a Save button asks before its unsaved text is lost, and is quiet once saved. */

import type { Page } from "@playwright/test";
import { api, clickEmptyCanvas, expect, node, openAdvanced, openDiagram, test, waitUntil, type Server } from "./fixtures.js";

const KEY = "containers-internet-banking-system";
const API = "api-application";
/** A small import file over the demo model: one new container. */
const IMPORT = {
  schemaVersion: 1,
  level: "c2",
  source: { kind: "hand" },
  objects: [{ id: "audit-log", type: "container", name: "Audit Log", parent: "internet-banking-system", technologies: ["Postgres"] }],
  relationships: [],
};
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
    await openAdvanced(page);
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
    await openAdvanced(page);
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
    await openAdvanced(page);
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

  test("without the Navigation API, Discard after Back to an untagged entry keeps the history: Forward still works", async ({ page }) => {
    await page.addInitScript(() => Object.defineProperty(window, "navigation", { value: undefined, configurable: true }));
    await page.reload();
    await openDiagram(page, "landscape");
    const landscape = await hash(page);
    await page.getByTestId("new-tag-group").click();
    await page.getByTestId("tg-name").fill("Team");
    // A typed address refused with Cancel: its entry stays behind, untagged, and the screen's address is pushed after it.
    await page.evaluate(() => (window.location.hash = "#/d/context-internet-banking-system"));
    await page.getByTestId("dialog-cancel").click();
    await expect.poll(() => hash(page)).toBe(landscape);
    await page.goBack();
    await expect(page.getByTestId("dialog")).toContainText("Discard your unsaved changes?");
    await page.getByTestId("dialog-confirm").click();
    await expect(page.getByTestId("crumb-context-internet-banking-system")).toBeVisible();
    await expect(page.getByTestId("tg-name")).toHaveCount(0);
    await page.goForward();
    await expect.poll(() => hash(page)).toBe(landscape);
    await expect(page.getByTestId("crumb-context-internet-banking-system")).toHaveCount(0);
  });

  test("a note being edited when its diagram leaves the model (undo): the diagram is shown as gone, nothing is sent for it", async ({ page, server }) => {
    await page.getByTestId("breadcrumb").waitFor();
    await fetch(`${server.url}api/elements`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ kind: "softwareSystem", name: "Ledger" }) });
    const id = ((await api(server, "/state")).elements as { id: string; name: string }[]).find((e) => e.name === "Ledger")!.id;
    const key = `context-${id}`;
    await openDiagram(page, key);
    // A note on the diagram itself: its discussion stays in the panel while the diagram is shown.
    const canvas = (await page.getByTestId("canvas").boundingBox())!;
    await page.mouse.click(canvas.x + canvas.width - 30, canvas.y + canvas.height / 2, { button: "right" });
    await page.getByTestId("ctx-comment").click();
    await page.getByTestId("new-comment-text").fill("Who owns this?");
    const name = page.getByTestId("new-comment-name");
    if (await name.count()) await name.fill("Sam");
    await page.getByTestId("new-comment-submit").click();
    const text = await editNote(page.locator("[data-testid^=thread-]").first());
    await text.fill("Who owns this ledger?");
    const sent: string[] = [];
    page.on("request", (r) => r.method() !== "GET" && r.url().includes(key) && sent.push(r.url()));
    // Undo back to before the system was added (opening its diagram may have saved a layout after it).
    for (let i = 0; i < 5 && ((await api(server, "/state")).elements as { id: string }[]).some((e) => e.id === id); i++)
      await fetch(`${server.url}api/undo`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
    expect(((await api(server, "/state")).elements as { id: string }[]).some((e) => e.id === id)).toBe(false);
    await page.evaluate(() => {
      (document.activeElement as HTMLElement | null)?.blur();
      window.dispatchEvent(new Event("focus"));
    });
    await expect(page.getByTestId("diagram-gone")).toBeVisible();
    await expect(text).toHaveValue("Who owns this ledger?");
    await expect(page.getByTestId("canvas")).toHaveCount(0);
    await page.waitForTimeout(500);
    expect(sent).toEqual([]);
    // Moving on asks about the note.
    await page.getByTestId("diagram-gone-landscape").click();
    await expect(page.getByTestId("dialog")).toContainText("This note has changes that are not saved.");
  });

  test("a rename of a new box with a note being edited does not ask: the note and the selection are kept", async ({ page, server }) => {
    await openDiagram(page, "landscape");
    const before = new Set(((await api(server, "/state")).elements as { id: string }[]).map((e) => e.id));
    await page.getByTestId("add-softwareSystem").click();
    // A first name that is refused (taken): the box keeps its first ID, so its next rename gives it a readable one.
    await page.getByTestId("inline-name").fill("Internet Banking System");
    await page.getByTestId("inline-name").press("Enter");
    await expect(page.getByTestId("error")).toBeVisible();
    const made = await waitUntil(async () => ((await api(server, "/state")).elements as { id: string }[]).find((e) => !before.has(e.id)));
    await node(page, made.id).click({ button: "right" });
    await page.getByTestId("ctx-comment").click();
    await page.getByTestId("new-comment-text").fill("Who owns this?");
    const name = page.getByTestId("new-comment-name");
    if (await name.count()) await name.fill("Sam");
    await page.getByTestId("new-comment-submit").click();
    const text = await editNote(page.locator("[data-testid^=thread-]").first());
    await text.fill("Who owns the loans?");
    const field = page.getByTestId("field-name");
    await field.fill("Loans");
    await field.press("Enter");
    // Notes stay with an ID: while one is being edited the box keeps its ID (no readable one), so nothing is lost.
    await expect(node(page, made.id)).toContainText("Loans");
    await expect(field).toHaveValue("Loans");
    await expect(page.getByTestId("dialog")).toHaveCount(0);
    await expect(text).toHaveValue("Who owns the loans?");
  });

  test("deleting a box whose note is being edited asks Delete first; Cancel at it asks nothing more and deletes nothing", async ({ page, server }) => {
    const text = await editNote(await writeNote(page));
    await text.fill("Is this behind the load balancer?");
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.keyboard.press("Delete");
    await expect(page.getByTestId("dialog")).toContainText("Delete");
    await expect(page.getByTestId("dialog")).not.toContainText("not saved");
    await page.getByTestId("dialog-cancel").click();
    await expect(page.getByTestId("dialog")).toHaveCount(0);
    await expect(node(page, API)).toBeVisible();
    await expect(text).toHaveValue("Is this behind the load balancer?");
    expect(((await api(server, "/state")).elements as { id: string }[]).some((e) => e.id === API)).toBe(true);
    // After a yes, the unsaved note is asked about; Cancel there deletes nothing either.
    await page.keyboard.press("Delete");
    await page.getByTestId("dialog-confirm").click();
    await expect(page.getByTestId("dialog")).toContainText("This note has changes that are not saved.");
    await page.getByTestId("dialog-cancel").click();
    await expect(text).toHaveValue("Is this behind the load balancer?");
    expect(((await api(server, "/state")).elements as { id: string }[]).some((e) => e.id === API)).toBe(true);
  });

  test("the panel's Delete button asks before anything happens; Cancel deletes nothing", async ({ page, server }) => {
    const text = await editNote(await writeNote(page));
    await text.fill("Is this behind the load balancer?");
    await page.getByTestId("delete-element").click();
    await expect(page.getByTestId("dialog")).toContainText("Delete");
    await expect(page.getByTestId("dialog")).not.toContainText("not saved");
    await page.getByTestId("dialog-cancel").click();
    await expect(page.getByTestId("dialog")).toHaveCount(0);
    await expect(text).toHaveValue("Is this behind the load balancer?");
    expect(((await api(server, "/state")).elements as { id: string }[]).some((e) => e.id === API)).toBe(true);
  });

  test("a diagram that is gone shows its flow panel without edit controls", async ({ page, server }) => {
    await page.getByTestId("breadcrumb").waitFor();
    const r = await fetch(`${server.url}api/flows`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ title: "Gone flow" }) });
    const { key } = (await r.json()) as { key: string };
    await openDiagram(page, key);
    await expect(page.getByTestId("step-add-open")).toBeVisible();
    // A note on the diagram being edited keeps it shown as gone (as in the test above).
    const canvas = (await page.getByTestId("canvas").boundingBox())!;
    await page.mouse.click(canvas.x + canvas.width - 30, canvas.y + canvas.height / 2, { button: "right" });
    await page.getByTestId("ctx-comment").click();
    await page.getByTestId("new-comment-text").fill("Who owns this?");
    const name = page.getByTestId("new-comment-name");
    if (await name.count()) await name.fill("Sam");
    await page.getByTestId("new-comment-submit").click();
    const text = await editNote(page.locator("[data-testid^=thread-]").first());
    await text.fill("Who owns this flow?");
    const sent: string[] = [];
    page.on("request", (q) => q.method() !== "GET" && sent.push(q.url()));
    for (let i = 0; i < 5 && ((await api(server, "/state")).flows as { key: string }[]).some((f) => f.key === key); i++)
      await fetch(`${server.url}api/undo`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
    await page.evaluate(() => {
      (document.activeElement as HTMLElement | null)?.blur();
      window.dispatchEvent(new Event("focus"));
    });
    await expect(page.getByTestId("diagram-gone")).toBeVisible();
    await expect(page.locator("[data-testid=step-add-open], [data-testid=add-step]")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Delete flow" })).toHaveCount(0);
    expect(sent.filter((u) => u.includes("/api/flows"))).toEqual([]);
  });

  test("a rename kept the ID while a note was edited: after the note is saved, the next rename asks for a readable ID", async ({ page, server }) => {
    await openDiagram(page, "landscape");
    const before = new Set(((await api(server, "/state")).elements as { id: string }[]).map((e) => e.id));
    await page.getByTestId("add-softwareSystem").click();
    await page.getByTestId("inline-name").fill("Internet Banking System");
    await page.getByTestId("inline-name").press("Enter");
    await expect(page.getByTestId("error")).toBeVisible();
    const made = await waitUntil(async () => ((await api(server, "/state")).elements as { id: string }[]).find((e) => !before.has(e.id)));
    await node(page, made.id).click({ button: "right" });
    await page.getByTestId("ctx-comment").click();
    await page.getByTestId("new-comment-text").fill("Who owns this?");
    const name = page.getByTestId("new-comment-name");
    if (await name.count()) await name.fill("Sam");
    await page.getByTestId("new-comment-submit").click();
    const thread = page.locator("[data-testid^=thread-]").first();
    const text = await editNote(thread);
    await text.fill("Who owns the loans?");
    const field = page.getByTestId("field-name");
    await field.fill("Loans");
    await field.press("Enter");
    await expect(node(page, made.id)).toContainText("Loans");
    const renames: string[] = [];
    page.on("request", (q) => q.method() !== "GET" && q.url().includes("/api/elements/") && renames.push(q.postData() ?? ""));
    await thread.getByRole("button", { name: "Save" }).click();
    await expect(text).toHaveCount(0);
    await field.fill("Loans Ledger");
    await field.press("Enter");
    // The box is still new to the app: the rename asks for a readable ID (the server decides whether it can give one).
    await waitUntil(async () => ((await api(server, "/state")).elements as { id: string; name: string }[]).find((e) => e.name === "Loans Ledger"));
    expect(renames).toEqual([expect.stringContaining('"reslug":true')]);
  });

  test("a right-click on another box asks about a note being edited; Cancel opens no menu", async ({ page }) => {
    const text = await editNote(await writeNote(page));
    await text.fill("Is this behind the load balancer?");
    await node(page, "web-application").click({ button: "right" });
    await expect(page.getByTestId("dialog")).toContainText("This note has changes that are not saved.");
    await page.getByTestId("dialog-cancel").click();
    await expect(page.getByTestId("context-menu")).toHaveCount(0);
    await expect(text).toHaveValue("Is this behind the load balancer?");
    await expect(page.getByTestId("field-name")).toHaveValue("API Application");
  });

  test("a note to BMO in an import draft belongs to the draft: another selection does not ask and the text stays", async ({ page, server }) => {
    const r = await fetch(`${server.url}api/import/file`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text: JSON.stringify(IMPORT) }) });
    const { draftId } = (await r.json()) as { draftId: string };
    await page.goto(`${server.url}#/d/${KEY}?m=draft%3A${draftId}&c=base`);
    await expect(page.getByTestId("import-review")).toBeVisible();
    const box = page.getByTestId("review-draft-feedback");
    await box.fill("Keep the names short.");
    await node(page, API).click();
    await node(page, "web-application").click();
    await clickEmptyCanvas(page);
    await page.waitForTimeout(300);
    await expect(page.getByTestId("dialog")).toHaveCount(0);
    await expect(box).toHaveValue("Keep the names short.");
  });

  test("a rename of a draft stays unsaved while its save is on its way, and the dialog does not close until it answers", async ({ page, server }) => {
    const id = await newDraft(server, "Plan");
    await page.reload();
    await page.getByTestId(`draft-menu-${id}`).click();
    await page.getByTestId("draft-rename").click();
    await page.getByTestId("draft-title").fill("Plan B");
    let release: () => void = () => undefined;
    const held = new Promise<void>((r) => (release = r));
    await page.route(`**/api/drafts/${id}`, async (route) => {
      if (route.request().method() !== "PATCH") return route.continue();
      await held;
      await route.continue();
    });
    await page.getByTestId("draft-save").click();
    await page.keyboard.press("Escape");
    await page.waitForTimeout(300);
    await expect(page.getByTestId("edit-draft-dialog")).toBeVisible();
    await expect(page.getByTestId("dialog")).toHaveCount(0);
    expect(await warnsOnUnload(page)).toBe(true);
    release();
    await expect(page.getByTestId("edit-draft-dialog")).toHaveCount(0);
  });
});

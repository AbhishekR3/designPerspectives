/** "Update from main…" driven through the UI: an update with and without conflicts, the keyboard, the Apply dialog, who is offered it, and undo. */

import fs from "node:fs";
import path from "node:path";
import type { Page } from "@playwright/test";
import { api, callAs, expect, openDiagram, ROLE_USERS, signIn, test, waitUntil, type Server } from "./fixtures.js";

async function call(server: Server, method: string, p: string, opts: { body?: unknown; draft?: string } = {}): Promise<any> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (opts.draft) headers["X-DP-Model"] = `draft:${opts.draft}`;
  const r = await fetch(server.url + "api" + p, { method, headers, body: opts.body === undefined ? undefined : JSON.stringify(opts.body) });
  expect(r.ok, `${method} ${p}: ${r.status}`).toBe(true);
  return r.json();
}

const change = (server: Server, id: string, body: Record<string, unknown>, draft?: string) => call(server, "PATCH", `/elements/${id}`, { body, ...(draft ? { draft } : {}) });

async function element(server: Server, id: string, draft?: string): Promise<any> {
  const state = draft ? await call(server, "GET", "/state", { draft }) : await api(server, "/state");
  return (state.elements as any[]).find((e) => e.id === id);
}

const newDraft = async (server: Server, title = "Plan"): Promise<string> => (await call(server, "POST", "/drafts", { body: { title } })).id;

/** Open a draft on the landscape, with the page holding what the server holds. */
async function showDraft(page: Page, id: string): Promise<void> {
  await page.reload();
  await openDiagram(page, "landscape");
  await page.getByTestId(`draft-${id}`).click();
  await expect(page.getByTestId("draft-banner")).toBeVisible();
}

/** Tell the page to look at the server again, as coming back to its window does. */
const comeBack = (page: Page) => page.evaluate(() => window.dispatchEvent(new Event("focus")));

const dialog = (page: Page) => page.getByTestId("update-dialog");
const row = (page: Page, key: string) => dialog(page).locator(`[data-testid="update-row"][data-key="${key}"]`);

/** A draft and main that changed the description of each of `ids` differently. */
async function conflicting(server: Server, ...ids: string[]): Promise<string> {
  const id = await newDraft(server);
  for (const el of ids) {
    await change(server, el, { description: `Draft words for ${el}` }, id);
    await change(server, el, { description: `Main words for ${el}` });
  }
  return id;
}

/** Press Tab until the focused control has this test ID and, when asked, sits in the row of `key`. */
async function tabTo(page: Page, testId: string, key?: string): Promise<void> {
  for (let i = 0; i < 80; i++) {
    const at = await page.evaluate(() => [document.activeElement?.getAttribute("data-testid"), document.activeElement?.closest("[data-key]")?.getAttribute("data-key")]);
    if (at[0] === testId && (key === undefined || at[1] === key)) return;
    await page.keyboard.press("Tab");
  }
  throw new Error(`Tab does not reach ${testId}`);
}

test("main moves while a draft is open: the strip offers the update, it brings main's change in, and Undo takes it out again", async ({ page, server }) => {
  const id = await newDraft(server);
  await change(server, "atm", { description: "Draft words" }, id);
  await showDraft(page, id);
  await expect(page.getByTestId("strip-update")).toHaveCount(0);

  await change(server, "mainframe-banking-system", { description: "Main words" });
  await comeBack(page);
  await page.getByTestId("strip-update").click();
  await expect(dialog(page).getByTestId("update-behind")).toContainText("Main has changed 1 object");
  await expect(dialog(page).getByTestId("update-status")).toHaveText("Nothing is in conflict.");
  await expect(dialog(page).getByTestId("update-row")).toHaveCount(0);
  await expect(dialog(page).getByTestId("update-result")).toContainText("After the update the draft changes this compared with main");
  await dialog(page).getByTestId("update-confirm").click();
  await expect(dialog(page)).toHaveCount(0);
  await expect(page.getByTestId("toast-info").or(page.getByTestId("toast-success")).first()).toContainText("The draft has main's changes now");
  await expect(page.getByTestId("strip-update")).toHaveCount(0);
  await expect(page.getByTestId("draft-banner").getByTestId("draft-behind")).toHaveCount(0);
  expect((await element(server, "mainframe-banking-system", id)).description).toBe("Main words");
  expect((await element(server, "atm", id)).description).toBe("Draft words");

  await page.getByTestId("undo").click();
  await expect(page.getByTestId("strip-update")).toBeVisible();
  expect((await element(server, "mainframe-banking-system", id)).description).not.toBe("Main words");
  expect((await element(server, "atm", id)).description).toBe("Draft words");
});

test("two conflicts are decided with the keyboard only, the count follows, and the button works only at the end", async ({ page, server }) => {
  const id = await conflicting(server, "atm", "mainframe-banking-system");
  await showDraft(page, id);
  await page.getByTestId("strip-update").focus();
  await page.keyboard.press("Enter");
  const status = dialog(page).getByTestId("update-status");
  const confirm = dialog(page).getByTestId("update-confirm");
  await expect(status).toHaveText("0 of 2 decided.");
  await expect(confirm).toHaveAttribute("aria-disabled", "true");
  await expect(dialog(page).getByTestId("update-left")).toHaveText("2 still to decide");

  // The button that cannot be used yet is reached, and pressing it changes nothing.
  await tabTo(page, "update-confirm");
  await page.keyboard.press("Enter");
  await expect(dialog(page)).toBeVisible();
  expect((await element(server, "atm", id)).description).toBe("Draft words for atm");

  await tabTo(page, "choose-draft", "el:atm");
  await page.keyboard.press("Space");
  await expect(status).toHaveText("1 of 2 decided.");
  await expect(row(page, "el:atm").getByTestId("choose-draft")).toBeChecked();
  await page.keyboard.press("ArrowDown"); // the next choice of the same object
  await expect(row(page, "el:atm").getByTestId("choose-main")).toBeChecked();
  await expect(row(page, "el:atm").getByTestId("choose-main")).toBeFocused();
  await expect(status).toHaveText("1 of 2 decided.");

  await tabTo(page, "choose-draft", "el:mainframe-banking-system");
  await page.keyboard.press("Space");
  await expect(status).toHaveText("2 of 2 decided.");
  await expect(confirm).not.toHaveAttribute("aria-disabled", "true");
  await tabTo(page, "update-confirm");
  await page.keyboard.press("Enter");
  await expect(dialog(page)).toHaveCount(0);
  expect((await element(server, "atm", id)).description).toBe("Main words for atm");
  expect((await element(server, "mainframe-banking-system", id)).description).toBe("Draft words for mainframe-banking-system");
});

test("Keep both keeps what each side changed of one object", async ({ page, server }) => {
  const id = await newDraft(server);
  await change(server, "payments-service", { description: "Draft words" }, id);
  await change(server, "payments-service", { technology: ["Cobol"] });
  await showDraft(page, id);
  await page.getByTestId("strip-update").click();
  await row(page, "el:payments-service").getByLabel("Keep both").check();
  await expect(dialog(page).getByTestId("update-status")).toHaveText("1 of 1 decided.");
  await dialog(page).getByTestId("update-confirm").click();
  await expect(dialog(page)).toHaveCount(0);
  const e = await element(server, "payments-service", id);
  expect(e.description).toBe("Draft words");
  expect(e.technologies).toContain("Cobol");
});

test("an object that main removed: both texts say what happens, and it comes back with what hangs on it", async ({ page, server }) => {
  const id = await newDraft(server);
  await change(server, "payments-service", { description: "Draft words" }, id);
  await call(server, "DELETE", "/elements/payments-service");
  await showDraft(page, id);
  await page.getByTestId("strip-update").click();
  const r = row(page, "el:payments-service");
  await expect(r.getByTestId("update-side-main")).toContainText("Removed");
  await expect(r.getByTestId("update-side-draft")).toContainText("Draft words");
  await expect(r.getByLabel("Leave it removed, as in main")).toBeVisible();
  await expect(r).toContainText("Also comes back:");
  await expect(r).toContainText("Also goes:");
  await r.getByLabel("Bring it back, as the draft has it").check();
  await expect(dialog(page).getByTestId("update-confirm")).not.toHaveAttribute("aria-disabled", "true");
  await dialog(page).getByTestId("update-confirm").click();
  await expect(dialog(page)).toHaveCount(0);
  expect((await element(server, "payments-service", id)).description).toBe("Draft words");
  expect(await element(server, "payments-service")).toBeUndefined();
});

test("the Apply dialog sends to the update first, and the update leads back to Apply", async ({ page, server }) => {
  const id = await conflicting(server, "atm");
  await showDraft(page, id);
  await page.getByTestId("draft-apply").click();
  await expect(page.getByTestId("apply-conflicts")).toBeVisible();
  await page.getByTestId("apply-update-first").click();
  await row(page, "el:atm").getByTestId("choose-draft").check();
  await expect(dialog(page).getByTestId("update-confirm")).not.toHaveAttribute("aria-disabled", "true");
  await dialog(page).getByTestId("update-confirm").click();
  await expect(dialog(page).getByTestId("update-done")).toBeVisible();
  await expect(dialog(page).getByTestId("update-apply")).toBeFocused();
  await dialog(page).getByTestId("update-apply").click();
  // The Apply dialog again (the panel beside the diagram lists the changes too).
  await expect(page.getByRole("dialog").getByTestId("change-list")).toBeVisible();
  await expect(page.getByTestId("apply-conflicts")).toHaveCount(0);
  await page.getByTestId("apply-confirm").click();
  await waitUntil(async () => (await element(server, "atm")).description === "Draft words for atm");
});

test("choices are asked about before the dialog closes", async ({ page, server }) => {
  const id = await conflicting(server, "atm");
  await showDraft(page, id);
  await page.getByTestId("strip-update").click();
  await expect(dialog(page).getByTestId("update-status")).toHaveText("0 of 1 decided.");
  await row(page, "el:atm").getByTestId("choose-main").check();
  await expect(dialog(page).getByTestId("update-status")).toHaveText("1 of 1 decided.");

  await page.keyboard.press("Escape");
  await expect(page.getByTestId("dialog")).toContainText("The choices you made for this update are not kept.");
  await page.getByTestId("dialog").getByTestId("dialog-cancel").click();
  await expect(row(page, "el:atm").getByTestId("choose-main")).toBeChecked();

  await dialog(page).getByRole("button", { name: "Cancel" }).click();
  await page.getByTestId("dialog").getByTestId("dialog-confirm").click();
  await expect(dialog(page)).toHaveCount(0);
  expect((await element(server, "atm", id)).description).toBe("Draft words for atm");

  // With nothing chosen, nothing is asked.
  await page.getByTestId("strip-update").click();
  await expect(dialog(page).getByTestId("update-status")).toHaveText("0 of 1 decided.");
  await page.keyboard.press("Escape");
  await expect(dialog(page)).toHaveCount(0);
  await expect(page.getByTestId("dialog")).toHaveCount(0);
});

test("main changes while the dialog is open: the update is refused, the choice is asked again, and nothing was written", async ({ page, server }) => {
  const id = await conflicting(server, "atm");
  await showDraft(page, id);
  await page.getByTestId("strip-update").click();
  await row(page, "el:atm").getByTestId("choose-main").check();
  await expect(dialog(page).getByTestId("update-status")).toHaveText("1 of 1 decided.");

  await change(server, "atm", { description: "Main's newer words" });
  await dialog(page).getByTestId("update-confirm").click();
  await expect(row(page, "el:atm").getByTestId("update-row-problem")).toContainText("changed since you chose");
  await expect(row(page, "el:atm").getByTestId("update-side-main")).toContainText("Main's newer words");
  await expect(row(page, "el:atm").getByTestId("choose-main")).not.toBeChecked();
  await expect(dialog(page).getByTestId("update-status")).toHaveText("0 of 1 decided.");
  expect((await element(server, "atm", id)).description).toBe("Draft words for atm");

  await row(page, "el:atm").getByTestId("choose-main").check();
  await expect(dialog(page).getByTestId("update-status")).toHaveText("1 of 1 decided.");
  await dialog(page).getByTestId("update-confirm").click();
  await expect(dialog(page)).toHaveCount(0);
  expect((await element(server, "atm", id)).description).toBe("Main's newer words");
});

test("the menu entry says why it cannot be used until main has moved", async ({ page, server }) => {
  const id = await newDraft(server);
  await change(server, "atm", { description: "Draft words" }, id);
  await showDraft(page, id);
  await page.getByTestId(`draft-menu-${id}`).click();
  const entry = page.getByTestId("draft-update");
  await expect(entry).toHaveAttribute("aria-disabled", "true");
  await expect(entry).toContainText("No object changed in main");
  await entry.click({ force: true });
  await expect(dialog(page)).toHaveCount(0);
  await page.keyboard.press("Escape");

  await change(server, "mainframe-banking-system", { description: "Main words" });
  await comeBack(page);
  await expect(page.getByTestId("strip-update")).toBeVisible();
  await page.getByTestId(`draft-menu-${id}`).click();
  await expect(entry).not.toHaveAttribute("aria-disabled", "true");
  await entry.click();
  await expect(dialog(page).getByTestId("update-behind")).toContainText("Main has changed 1 object");
});

test.describe("with sign-in on", () => {
  test.use({ users: { list: ROLE_USERS } });

  for (const who of ["engineer", "viewer"]) {
    test(`a person who may not edit the draft is not offered the update: ${who}`, async ({ page, server }) => {
      const made = await callAs(server, "architect", "POST", "/drafts", { body: { title: "Architect's" } });
      const id = made.json.id as string;
      expect((await callAs(server, "architect", "PATCH", "/elements/atm", { body: { description: "Main words" } })).status).toBe(200);
      await signIn(page, who);
      await openDiagram(page, "landscape");
      await page.getByTestId(`draft-${id}`).click();
      await expect(page.getByTestId("draft-banner").getByTestId("draft-behind")).toHaveText("main +1");
      await expect(page.getByTestId("strip-update")).toHaveCount(0);
      const menu = page.getByTestId(`draft-menu-${id}`);
      if (await menu.count()) {
        await menu.click();
        await expect(page.getByTestId(`draft-menu-popup-${id}`)).toBeVisible();
      }
      await expect(page.getByTestId("draft-update")).toHaveCount(0);
      expect((await callAs(server, who, "POST", `/drafts/${id}/rebase`, { body: {} })).status).toBe(403);
    });
  }
});

test.describe("a read-only server", () => {
  test.use({ readOnly: true, sampleDraft: true });

  test("offers no update although main has moved", async ({ page, server }) => {
    const id = "tell-customers-when-a-payment-is-held";
    const file = path.join(server.root, "architecture", "workspace.json");
    const text = fs.readFileSync(file, "utf-8");
    expect(text).toContain('"ATM"');
    fs.writeFileSync(file, text.replace('"ATM"', '"Cash machine"'));
    await showDraft(page, id);
    await expect(page.getByTestId("draft-banner").getByTestId("draft-behind")).toBeVisible();
    await expect(page.getByTestId("strip-update")).toHaveCount(0);
    const menu = page.getByTestId(`draft-menu-${id}`);
    if (await menu.count()) await menu.click();
    await expect(page.getByTestId("draft-update")).toHaveCount(0);
  });
});

test("a conflict is decided, the draft is applied, and Undo gives the draft back: the notice names it, and it is in the list and opens", async ({ page, server }) => {
  const id = await newDraft(server, "Card reader rework");
  await change(server, "atm", { description: "Draft words" }, id);
  await change(server, "atm", { description: "Main words" });
  await showDraft(page, id);
  await page.getByTestId("strip-update").click();
  await row(page, "el:atm").getByTestId("choose-draft").check();
  await dialog(page).getByTestId("update-confirm").click();
  await expect(dialog(page)).toHaveCount(0);

  await page.getByTestId("draft-apply").click();
  await page.getByTestId("apply-confirm").click();
  await waitUntil(async () => (await element(server, "atm")).description === "Draft words");
  await expect(page.getByTestId(`draft-${id}`)).toHaveCount(0);

  await page.getByTestId("undo").click();
  await expect(page.getByTestId("toast-report")).toContainText("Card reader rework");
  expect((await element(server, "atm")).description).toBe("Main words");
  await page.getByTestId(`draft-${id}`).click();
  await expect(page.getByTestId("draft-banner")).toContainText("Card reader rework");
  expect((await element(server, "atm", id)).description).toBe("Draft words");
});

test("the focus stays in the dialog when its control goes, and a choice that is not used is said", async ({ page, server }) => {
  const id = await conflicting(server, "atm", "mainframe-banking-system");
  await showDraft(page, id);
  await page.getByTestId("strip-update").click();
  const status = dialog(page).getByTestId("update-status");
  await expect(status).toHaveText("0 of 2 decided.");
  await expect(dialog(page)).toHaveAccessibleDescription(/Main itself is not changed/);

  // Main changes under the open dialog: the choice made now is about what was there before, and the count does not move.
  await change(server, "atm", { description: "Newer words" });
  await row(page, "el:atm").getByTestId("choose-main").focus();
  await page.keyboard.press("Space");
  await expect(dialog(page).getByTestId("update-unused")).toContainText("Your choice is not used.");

  await page.route("**/rebase-preview", (r) => r.fulfill({ status: 500, contentType: "application/json", body: '{"detail":"The server is busy."}' }));
  await row(page, "el:atm").getByTestId("choose-draft").check();
  await expect(dialog(page).getByTestId("update-retry")).toBeVisible();
  await page.unroute("**/rebase-preview");
  await dialog(page).getByTestId("update-retry").press("Enter");
  await expect(status).toBeFocused();

  // Main takes its change back: the row the person is on goes, with its radio buttons.
  await change(server, "atm", { description: "Draft words for atm" });
  await row(page, "el:atm").getByTestId("choose-main").focus();
  await page.keyboard.press("Space");
  await expect(row(page, "el:atm")).toHaveCount(0);
  await expect(status).toBeFocused();
});

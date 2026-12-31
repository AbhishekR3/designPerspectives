/** "What the agent changed" driven through the UI: the mark, going through the changes, a tweak, taking one out, putting the draft back, undo of each, a draft that changed meanwhile, the keyboard, and who is offered what. */

import fs from "node:fs";
import path from "node:path";
import { parseBatch } from "../../src/core/batch.js";
import { draftWith } from "../../src/core/batchEdit.js";
import { Drafts } from "../../src/core/drafts.js";
import { Project } from "../../src/core/project.js";
import { agent, call, comeBack, newDraft, panel, places, row, said, SERVICE, showDraft, STORE, tabTo, WORDS, WORK, worked } from "./agentChangesHelpers.js";
import { api, callAs, clickEmptyCanvas, confirmDialog, expect, node, openDiagram, ROLE_USERS, signIn, sizeTo, test, waitUntil, type Server } from "./fixtures.js";

async function part(server: Server, id: string, draft: string): Promise<any> {
  const state = await call(server, "GET", "/state", { draft });
  return [...state.elements, ...state.relationships].find((x: any) => x.id === id);
}

test("an agent changes the draft that is open: the mark comes with who it worked for, and its button opens what the agent changed", async ({ page, server }) => {
  const id = await newDraft(server);
  await showDraft(page, id);
  await expect(page.getByTestId("strip-agent")).toHaveCount(0);

  agent(server, id, WORK);
  await comeBack(page);
  await expect(page.getByTestId("strip-agent")).toHaveText("Changed by an agent, just now");
  await expect(page.getByTestId("strip-agent")).toHaveAttribute("title", /^For Ann, /);
  await expect(page.getByTestId(`draft-agent-${id}`)).toHaveText("Changed by an agent, just now");
  await expect(node(page, "limits-service")).toBeVisible();

  const open = page.getByTestId("strip-agent-open");
  await expect(open).toHaveText("What the agent changed");
  await expect(open).toHaveAttribute("aria-expanded", "false");
  await open.click();
  await expect(open).toHaveAttribute("aria-expanded", "true");
  await expect(panel(page).getByTestId("agent-title")).toBeFocused();
  await expect(panel(page).getByTestId("agent-about")).toContainText("By an agent for Ann, ");
  await expect(panel(page).getByTestId("agent-since")).toHaveCount(0);
  await expect(row(page, `el:${SERVICE}`)).toContainText(WORDS);
  await expect(row(page, "el:session-cache")).toContainText("Cache team");
  await expect(row(page, `el:${STORE}`)).toContainText("removed");
  await expect(panel(page).getByTestId("agent-at")).toHaveText(`${await panel(page).getByTestId("agent-row").count()} changes`);

  // A later change of the agent comes in while the panel is open.
  agent(server, id, [{ op: "change", id: "database", set: { owner: "Data team" } }]);
  await comeBack(page);
  await expect(row(page, "el:database")).toContainText("Data team");

  await panel(page).getByTestId("agent-close").click();
  await expect(panel(page)).toHaveCount(0);
  await expect(open).toBeFocused();
});

test("Next goes through the changes with the diagram, and a tweak in the panel under the list is the person's own", async ({ page, server }) => {
  const id = await worked(page, server);
  const next = panel(page).getByTestId("agent-next");
  const at = panel(page).getByTestId("agent-at");
  const total = await panel(page).getByTestId("agent-row").count();
  await expect(panel(page).getByTestId("agent-previous")).toHaveAttribute("aria-disabled", "true");

  // Every change is shown once, and the panel under the list is about the one that is shown.
  const seen: string[] = [];
  for (let i = 1; i <= total; i++) {
    await next.click();
    await expect(at).toContainText(`${i} of ${total}`);
    const here = panel(page)
      .getByTestId("agent-row")
      .filter({ has: page.locator('[data-testid="agent-name"][aria-current="true"]') });
    await expect(here).toHaveCount(1);
    const key = (await here.getAttribute("data-key"))!;
    seen.push(key);
    if (key === "el:limit-rules") {
      await expect(page).toHaveURL(/components-limits-service/); // the diagram that shows it
      await expect(node(page, "limit-rules")).toBeVisible();
      await expect(page.getByTestId("field-name")).toHaveValue("Limit Rules");
    }
    if (key === `el:${STORE}`) await expect(page.getByTestId("ghost-panel")).toContainText("Statement Store");
  }
  expect(new Set(seen).size).toBe(total);
  await expect(next).toHaveAttribute("aria-disabled", "true");

  await row(page, `el:${SERVICE}`).getByTestId("agent-name").click();
  await expect(page.getByTestId("field-description")).toHaveValue(WORDS);
  await expect(row(page, `el:${SERVICE}`).getByTestId("agent-state")).toHaveCount(0);
  await row(page, `el:${SERVICE}`).getByTestId("agent-edit").click();
  await expect(page.getByTestId("object-panel")).toBeFocused();
  await page.getByTestId("field-description").fill("Takes payments up to the limit");
  await page.keyboard.press("Tab");
  await expect(row(page, `el:${SERVICE}`).getByTestId("agent-state")).toHaveText("Changed again since.");
  await expect(panel(page).getByTestId("agent-since")).toHaveText(" After that the draft was changed.");
  expect((await part(server, SERVICE, id)).description).toBe("Takes payments up to the limit");
  // The list is still there, at the same change.
  await expect(row(page, `el:${SERVICE}`).getByTestId("agent-name")).toHaveAttribute("aria-current", "true");
});

test("one change is taken out at once, another after a question that names what goes with it; Undo puts each back", async ({ page, server }) => {
  const id = await worked(page, server);
  const before = (await api(server, "/state")).elements.find((e: any) => e.id === SERVICE).description;

  // Nothing goes with a changed text: one press.
  await row(page, `el:${SERVICE}`).getByTestId("agent-take").click();
  await expect(row(page, `el:${SERVICE}`).getByTestId("agent-state")).toHaveText("Taken out.");
  await expect(said(page)).toHaveText("Taken out: Payments Service. Undo puts it back.");
  await expect(row(page, `el:${SERVICE}`).getByTestId("agent-take")).toHaveCount(0);
  await expect(row(page, `el:${SERVICE}`).getByTestId("agent-name")).toBeFocused(); // its button is gone
  expect((await part(server, SERVICE, id)).description).toBe(before);
  await page.getByTestId("undo").click();
  await expect(row(page, `el:${SERVICE}`).getByTestId("agent-state")).toHaveCount(0);
  await expect(said(page)).toHaveText(""); // it was said of another version
  expect((await part(server, SERVICE, id)).description).toBe(WORDS);

  // A box with a line and a component: the question first, and Cancel does nothing.
  const box = row(page, "el:limits-service");
  await box.getByTestId("agent-take").click();
  await expect(box.getByTestId("agent-ask")).toBeFocused();
  await expect(box.getByTestId("agent-ask")).toContainText("Goes with it");
  await expect(box.getByTestId("agent-ask")).toContainText("Limit Rules");
  await expect(box.getByTestId("agent-agree")).toHaveText("Take out, with 1 line and 1 box");
  await box.getByTestId("agent-cancel").click();
  await expect(box.getByTestId("agent-ask")).toHaveCount(0);
  await expect(box.getByTestId("agent-take")).toBeFocused();
  expect(await part(server, "limits-service", id)).toBeTruthy();

  await box.getByTestId("agent-take").click();
  await box.getByTestId("agent-agree").click();
  await expect(box.getByTestId("agent-state")).toHaveText("Taken out.");
  await expect(row(page, "el:limit-rules").getByTestId("agent-state")).toHaveText("Taken out.");
  await expect(node(page, "limits-service")).toHaveCount(0);
  expect(await part(server, "limits-service", id)).toBeUndefined();
  await page.getByTestId("undo").click();
  await expect(node(page, "limits-service")).toBeVisible();
  await expect(box.getByTestId("agent-state")).toHaveCount(0);
});

test("a removal is brought back with its lines, and Undo takes it out again", async ({ page, server }) => {
  const id = await worked(page, server);
  const box = row(page, `el:${STORE}`);
  await expect(box.getByTestId("agent-edit")).toHaveCount(0);
  await expect(box.getByTestId("agent-take")).toHaveText("Bring back");
  await box.getByTestId("agent-take").click();
  await expect(box.getByTestId("agent-ask")).toContainText("Comes back with it");
  await expect(box.getByTestId("agent-agree")).toHaveText("Bring back, with 2 lines");
  await box.getByTestId("agent-agree").click();
  await expect(box.getByTestId("agent-state")).toHaveText("Brought back.");
  await expect(said(page)).toHaveText("Brought back: Statement Store. Undo takes it out again.");
  expect(await part(server, STORE, id)).toBeTruthy();
  const lines = async () => (await call(server, "GET", "/state", { draft: id })).relationships.filter((r: any) => r.sourceId === STORE || r.destinationId === STORE).length;
  expect(await lines()).toBe(2);

  await page.getByTestId("undo").click();
  await expect(box.getByTestId("agent-state")).toHaveCount(0);
  await expect(box.getByTestId("agent-take")).toHaveText("Bring back");
  expect(await lines()).toBe(0);
});

test("the draft is put back to before the agent began, the dialog says what else goes, and Undo brings it all back", async ({ page, server }) => {
  const id = await newDraft(server);
  await call(server, "PATCH", "/elements/atm", { body: { description: "Mine, from before" }, draft: id });
  agent(server, id, WORK);
  await call(server, "PATCH", "/elements/atm", { body: { owner: "Mine, from after" }, draft: id });
  await showDraft(page, id);
  await page.getByTestId("strip-agent-open").click();
  await expect(panel(page).getByTestId("agent-since")).toBeVisible();

  const dialog = page.getByTestId("put-back-dialog");
  await panel(page).getByTestId("agent-put-back").click();
  await expect(dialog).toContainText("The draft goes back to how it was before the agent began, on ");
  await expect(dialog.getByTestId("put-back-also")).toContainText("It also takes away everything else that was changed in the draft since, whoever changed it.");
  await expect(dialog).toContainText("Undo brings it all back.");
  await expect(dialog.getByTestId("put-back-cancel")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(dialog).toHaveCount(0);
  await expect(panel(page).getByTestId("agent-put-back")).toBeFocused();
  expect((await part(server, "atm", id)).owner).toBe("Mine, from after");

  await panel(page).getByTestId("agent-put-back").click();
  await dialog.getByTestId("put-back-confirm").click();
  await expect(dialog).toHaveCount(0);
  await expect(panel(page)).toHaveCount(0);
  await expect(page.getByTestId("toast-info")).toContainText("The draft is as it was before the agent began. Undo brings back what was taken away.");
  await expect(node(page, "limits-service")).toHaveCount(0);
  expect((await part(server, "atm", id)).description).toBe("Mine, from before");
  expect((await part(server, "atm", id)).owner).not.toBe("Mine, from after");
  expect(await part(server, STORE, id)).toBeTruthy();

  await page.getByTestId("undo").click();
  await expect(node(page, "limits-service")).toBeVisible();
  expect((await part(server, "atm", id)).owner).toBe("Mine, from after");
  await expect(page.getByTestId("strip-agent")).toBeVisible();
});

test("a draft that the agent made is empty once it is put back, and the page says to discard it", async ({ page, server }) => {
  const { id } = draftWith(new Drafts(new Project(server.root)), { title: "From the agent", description: "", author: "Ann" }, { operations: parseBatch(WORK), sight: null, agent: "Ann" });
  await showDraft(page, id);
  await page.getByTestId("strip-agent-open").click();
  await panel(page).getByTestId("agent-put-back").click();
  await expect(page.getByTestId("put-back-dialog")).toContainText("The agent made this draft, so it is empty then. You can discard it.");
  await expect(page.getByTestId("put-back-also")).toHaveCount(0);
  await page.getByTestId("put-back-confirm").click();
  await expect(page.getByTestId("toast-info")).toContainText("The draft is empty now: discard it if you do not need it.");
  await expect(page.getByTestId("draft-banner").getByTestId("change-summary")).toContainText("+0~0−0"); // the page may have placed the boxes again
  expect(await part(server, "limits-service", id)).toBeUndefined();
  expect((await part(server, SERVICE, id)).description).not.toBe(WORDS);
});

test("a draft that changed meanwhile: nothing is taken out or put back until the person has seen it as it is now", async ({ page, server }) => {
  const id = await worked(page, server);
  // The page does not know of this one.
  agent(server, id, [{ op: "change", id: "database", set: { owner: "Data team" } }]);
  await row(page, "el:session-cache").getByTestId("agent-take").click();
  await expect(said(page)).toContainText("The draft changed meanwhile, so nothing was done.");
  await expect(said(page)).toBeFocused();
  await expect(row(page, "el:database")).toContainText("Data team");
  expect((await part(server, "session-cache", id)).owner).toBe("Cache team");
  await row(page, "el:session-cache").getByTestId("agent-take").click();
  await expect(row(page, "el:session-cache").getByTestId("agent-state")).toHaveText("Taken out.");

  await panel(page).getByTestId("agent-put-back").click();
  agent(server, id, [{ op: "change", id: "atm", set: { owner: "Branch team" } }]);
  await page.getByTestId("put-back-confirm").click();
  await expect(page.getByTestId("put-back-dialog")).toHaveCount(0);
  await expect(said(page)).toContainText("The draft changed meanwhile, so nothing was done.");
  await expect(row(page, "el:atm")).toContainText("Branch team");
  expect((await part(server, "limits-service", id)).name).toBe("Limits Service");
});

test("Apply does not apply what the dialog did not show: it shows the draft anew, keeps what was chosen, and waits for another press", async ({ page, server }) => {
  const thread = await call(server, "POST", "/comments", { body: { kind: "comment", target: { type: "element", id: STORE }, text: "Who reads this?", author: "Sam" } });
  const id = await newDraft(server);
  agent(server, id, WORK);
  await showDraft(page, id);
  await page.getByTestId("draft-apply").click();
  await page.getByTestId("apply-delete-threads").uncheck();
  await expect(page.getByTestId("apply-stale")).toHaveCount(0);

  agent(server, id, [{ op: "add_element", kind: "person", name: "Auditor" }]);
  await page.getByTestId("apply-confirm").click();
  await expect(page.getByTestId("apply-stale")).toContainText("Nothing was applied.");
  await expect(page.getByTestId("apply-stale")).toBeFocused();
  await expect(page.getByRole("dialog")).toContainText("Auditor");
  await expect(page.getByTestId("apply-delete-threads")).not.toBeChecked();
  const main = async () => (await api(server, "/state")).elements.map((e: any) => e.name);
  expect(await main()).not.toContain("Limits Service");

  await page.getByTestId("apply-confirm").click();
  await waitUntil(async () => (await main()).includes("Auditor"));
  expect(await main()).toContain("Limits Service");
  expect((await api(server, "/comments")).threads.map((t: any) => t.id)).toContain(thread.id);
});

test("the apply dialog asks again once the page has placed the agent's new boxes: that alone says nothing, and a change of the agent in between is told", async ({ page, server }) => {
  const id = await newDraft(server);
  agent(server, id, WORK);
  // The diagram comes late, so its new boxes are placed, and that is stored, while the dialog is open.
  const placed: string[] = [];
  page.on("response", (r) => void (r.request().method() === "PUT" && r.url().includes("/positions") && placed.push(r.url())));
  const late = async () => {
    await page.route("**/api/diagrams/containers-internet-banking-system", async (route) => {
      await new Promise((done) => setTimeout(done, 1200));
      await route.continue();
    });
  };
  const open = async () => {
    await page.reload();
    await openDiagram(page, "containers-internet-banking-system");
    await page.waitForLoadState("networkidle"); // the boxes of main are placed too, the first time
    placed.length = 0;
    await late();
    await page.getByTestId(`draft-${id}`).click();
    await page.getByTestId("draft-apply").click();
    await expect(page.getByRole("dialog")).toContainText("Limits Service");
    expect(placed).toHaveLength(0);
  };
  const confirm = page.getByTestId("apply-confirm");
  await open();
  agent(server, id, [{ op: "add_element", kind: "person", name: "Auditor" }]);
  await expect(page.getByTestId("apply-stale")).toContainText("changed while this was open");
  await expect(page.getByTestId("apply-stale")).toBeFocused();
  await expect(page.getByRole("dialog")).toContainText("Auditor");
  expect(placed.length).toBeGreaterThan(0);

  // Placing the boxes is no change of the draft that a person has to look at.
  await page.keyboard.press("Escape");
  await page.unrouteAll({ behavior: "wait" });
  await page.getByTestId("draft-main").click();
  await expect(page.getByTestId("draft-banner")).toHaveCount(0);
  agent(server, id, [{ op: "add_element", kind: "container", name: "Limits Store", parent: "internet-banking-system" }]);
  await open();
  await confirm.focus();
  await waitUntil(async () => placed.length > 0);
  await page.waitForLoadState("networkidle");
  await expect(page.getByTestId("apply-stale")).toHaveCount(0);
  await expect(confirm).toBeFocused(); // the dialog was not emptied meanwhile
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("draft-banner")).toHaveCount(0);
  expect((await api(server, "/state")).elements.map((e: any) => e.name)).toContain("Limits Store");
});

test("the apply dialog says what it shows to people whose role cannot see it, and Apply says it too", async ({ page, server }) => {
  const FILE = "keys/session.ts";
  await call(server, "POST", "/tag-groups", { body: { name: "Audience", values: [{ name: "Internal", color: "#d62728" }] } });
  await call(server, "PATCH", "/elements/session-cache", { body: { tags: { Audience: "Internal" } } });
  const { roles } = await call(server, "GET", "/roles");
  await call(server, "PUT", "/roles", { body: { roles: [...roles, { id: "partner", name: "Partner", permissions: ["open"], defaultLens: "architect", cannotSee: ["Audience: Internal"] }] } });
  const id = await newDraft(server);
  agent(server, id, [{ op: "change", id: SERVICE, set: { codePaths: [FILE] } }]);
  await showDraft(page, id);
  await page.getByTestId("draft-apply").click();
  const [says, confirm] = [page.getByTestId("apply-shows"), page.getByTestId("apply-confirm")];
  await expect(confirm).toBeEnabled();
  await expect(says).toHaveCount(0);
  await page.keyboard.press("Escape");
  // Since then somebody gave that file to the part that a Partner cannot see.
  await call(server, "PATCH", "/elements/session-cache", { body: { codePaths: [FILE] } });
  await page.getByTestId("draft-apply").click();
  await expect(says).toHaveText(`Applying this draft shows the code in "${FILE}" to people whose role cannot see it now.`);
  await expect(confirm).toHaveAccessibleDescription(/people whose role cannot see it now/);
  await confirm.click(); // it stops nothing
  await expect(page.getByTestId("draft-banner")).toHaveCount(0);
});

test("what a person typed just before Apply is their own change: one press applies it, and nothing says that somebody else changed the draft", async ({ page, server }) => {
  const id = await newDraft(server);
  agent(server, id, [{ op: "change", id: SERVICE, set: { description: WORDS } }]);
  await showDraft(page, id);
  await node(page, SERVICE).click();
  await page.getByTestId("field-description").fill("Typed last");
  // The save takes a while, so the dialog is open before it is done.
  await page.route(`**/api/elements/${SERVICE}`, async (route) => {
    await new Promise((done) => setTimeout(done, 1000));
    await route.continue();
  });
  await page.getByTestId("draft-apply").click(); // the field is saved by leaving it
  await page.getByTestId("apply-confirm").click();
  await expect(page.getByTestId("apply-stale")).toHaveCount(0);
  await expect(page.getByTestId("draft-banner")).toHaveCount(0);
  expect((await api(server, "/state")).elements.find((e: any) => e.id === SERVICE).description).toBe("Typed last");
});

test("the keyboard alone: open, go through, take one out, put the draft back", async ({ page, server }) => {
  const id = await newDraft(server);
  agent(server, id, WORK);
  await showDraft(page, id);
  await page.getByTestId("strip-agent-open").focus();
  await page.keyboard.press("Enter");
  await expect(panel(page).getByTestId("agent-title")).toBeFocused();

  // The arrows go through the changes and move no box.
  await expect(panel(page).getByTestId("agent-row").first()).toBeVisible();
  await page.waitForLoadState("networkidle"); // the agent's new boxes are placed
  const stood = await places(server, id);
  await page.keyboard.press("ArrowDown");
  await expect(panel(page).getByTestId("agent-at")).toContainText("1 of ");
  await page.keyboard.press("ArrowDown");
  await expect(panel(page).getByTestId("agent-at")).toContainText("2 of ");
  await page.keyboard.press("ArrowUp");
  await expect(panel(page).getByTestId("agent-at")).toContainText("1 of ");
  await page.keyboard.press("ArrowRight");
  expect(await places(server, id)).toBe(stood);

  await tabTo(page, "agent-take", "el:limits-service");
  await page.keyboard.press("Enter");
  await expect(row(page, "el:limits-service").getByTestId("agent-ask")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(row(page, "el:limits-service").getByTestId("agent-take")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(row(page, "el:limits-service").getByTestId("agent-ask")).toBeFocused();
  await tabTo(page, "agent-agree");
  await page.keyboard.press("Enter");
  await expect(row(page, "el:limits-service").getByTestId("agent-state")).toHaveText("Taken out.");
  await expect(row(page, "el:limits-service").getByTestId("agent-name")).toBeFocused();

  for (let i = 0; i < 40 && (await page.evaluate(() => document.activeElement?.getAttribute("data-testid"))) !== "agent-put-back"; i++) await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("put-back-cancel")).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.getByTestId("put-back-confirm")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(panel(page)).toHaveCount(0);
  // The mark and its button are gone with the agent's changes: the keyboard goes on in the strip of the draft.
  await expect(page.getByTestId("strip-agent-open")).toHaveCount(0);
  await expect(page.getByTestId("draft-plan")).toBeFocused();
  expect((await part(server, SERVICE, id)).description).not.toBe(WORDS);
});

test("the question of Take out can be answered the moment it is there", async ({ page, server }) => {
  const id = await newDraft(server);
  agent(server, id, WORK);
  await showDraft(page, id);
  await page.getByTestId("strip-agent-open").click();
  await expect(row(page, "el:limits-service").getByTestId("agent-take")).toBeVisible();
  // Pressed as soon as the button is in the page, before anything else runs there.
  await page.evaluate(() => {
    new MutationObserver((_, watch) => {
      const agree = document.querySelector<HTMLElement>('[data-testid="agent-agree"]');
      if (!agree) return;
      watch.disconnect();
      agree.click();
    }).observe(document.body, { childList: true, subtree: true });
  });
  await row(page, "el:limits-service").getByTestId("agent-take").click();
  await expect(row(page, "el:limits-service").getByTestId("agent-state")).toHaveText("Taken out.");
});

test("an unsaved note stays when the agent removes the part it is about, and the page follows once it is given up", async ({ page, server }) => {
  const id = await newDraft(server);
  await showDraft(page, id);
  await node(page, SERVICE).click({ button: "right" });
  await page.getByTestId("ctx-comment").click();
  await page.getByTestId("new-comment-text").fill("Is this behind the gateway?");
  const name = page.getByTestId("new-comment-name");
  if (await name.count()) await name.fill("Sam");
  await page.getByTestId("new-comment-submit").click();
  const thread = page.locator("[data-testid^=thread-]").first();
  await thread.getByRole("button", { name: "Edit" }).click();
  const text = thread.locator("[data-testid^=edit-][data-testid$=-text]");
  await text.fill("Is this behind the load balancer?");
  await page.getByTestId("field-name").focus();
  await page.evaluate(() => (document.activeElement as HTMLElement).blur());

  agent(server, id, [{ op: "remove", id: SERVICE }]);
  await comeBack(page);
  await expect(page.getByTestId("error")).toContainText("What you typed is still here");
  await expect(text).toHaveValue("Is this behind the load balancer?");
  await expect(node(page, SERVICE)).toBeVisible();

  // No need to come back to the window: the page looks again by itself.
  await thread.getByRole("button", { name: "Cancel" }).click();
  await confirmDialog(page);
  await expect(page.getByTestId("strip-agent")).toBeVisible();
  await expect(page.getByTestId("object-panel")).toHaveCount(0);
});

test("a new comment that is not posted stays when the agent removes the part it is about, and the page follows once the text is gone", async ({ page, server }) => {
  const id = await newDraft(server);
  await showDraft(page, id);
  await node(page, SERVICE).click({ button: "right" });
  await page.getByTestId("ctx-comment").click();
  const text = page.getByTestId("new-comment-text");
  await text.fill("Is this behind the gateway?");
  await page.getByTestId("new-comment-submit").focus();

  agent(server, id, [{ op: "remove", id: SERVICE }]);
  await comeBack(page);
  await expect(page.getByTestId("error")).toContainText("What you typed is still here. A comment can still be posted or saved.");
  await expect(text).toHaveValue("Is this behind the gateway?");
  await text.fill("");
  await page.getByTestId("new-comment-text").blur();
  await expect(page.getByTestId("strip-agent")).toBeVisible();
  await expect(page.getByTestId("object-panel")).toHaveCount(0);
  await expect(page.getByTestId("error")).toHaveCount(0); // it is not true any more
});

test("a draft that is discarded elsewhere takes no typed text with it: a comment holds the page, and the text of a field can be copied", async ({ page, server }) => {
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  const id = await newDraft(server);
  await showDraft(page, id);
  await node(page, SERVICE).click({ button: "right" });
  await page.getByTestId("ctx-comment").click();
  await page.getByTestId("new-comment-text").fill("Is this behind the gateway?");
  await page.getByTestId("new-comment-submit").focus();
  await call(server, "DELETE", `/drafts/${id}`);
  await comeBack(page);
  await expect(page.getByTestId("error")).toContainText("What you typed is still here, but it cannot be saved: copy it, then discard it.");
  await expect(page.getByTestId("new-comment-text")).toHaveValue("Is this behind the gateway?");
  await page.getByTestId("new-comment-text").fill("");
  await page.getByTestId("new-comment-text").blur();
  await expect(page.getByTestId("draft-banner")).toHaveCount(0);

  const other = await newDraft(server, "Fees");
  await showDraft(page, other);
  await node(page, SERVICE).click();
  await page.getByTestId("field-description").fill("Holds what looks wrong");
  await call(server, "DELETE", `/drafts/${other}`);
  await comeBack(page);
  // Leaving the field saves, and lets the page look: the second message takes the place of the first.
  await clickEmptyCanvas(page);
  await expect(page.getByTestId("error")).toContainText("Showing the main model.");
  await page.getByTestId("error-action").click();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe("Holds what looks wrong");
});

test("the message is right: a comment can be posted after the agent removed the part from the draft, and the page follows", async ({ page, server }) => {
  const id = await newDraft(server);
  await showDraft(page, id);
  await node(page, SERVICE).click({ button: "right" });
  await page.getByTestId("ctx-comment").click();
  await page.getByTestId("new-comment-text").fill("Is this behind the gateway?");
  const name = page.getByTestId("new-comment-name");
  if (await name.count()) await name.fill("Sam");
  await page.getByTestId("new-comment-submit").focus();
  agent(server, id, [{ op: "remove", id: SERVICE }]);
  await comeBack(page);
  await expect(page.getByTestId("error")).toContainText("A comment can still be posted or saved.");
  await page.getByTestId("new-comment-submit").click();
  await expect(page.getByTestId("strip-agent")).toBeVisible();
  await expect(page.getByTestId("error")).toHaveCount(0);
  const { threads } = (await call(server, "GET", "/comments")) as { threads: { target: { id?: string }; missing?: boolean }[] };
  expect(threads.filter((t) => t.target.id === SERVICE && !t.missing)).toHaveLength(1);
});

test("where the browser gives no clipboard, the text that was not saved is shown to be copied by hand", async ({ page, server }) => {
  const id = await newDraft(server);
  await showDraft(page, id);
  // As over plain http to another computer.
  await page.evaluate(() => Object.defineProperty(navigator, "clipboard", { value: undefined, configurable: true }));
  await node(page, SERVICE).click();
  await page.getByTestId("field-description").fill("Holds what looks wrong");
  agent(server, id, [{ op: "remove", id: SERVICE }]);
  await page.keyboard.press("Tab");
  await page.getByTestId("error-action").click();
  await expect(page.getByTestId("toast-report")).toContainText("Copying is not allowed here. What you typed:");
  await expect(page.getByTestId("toast-report")).toContainText("Holds what looks wrong");
});

test("another box that is refused keeps its own reason, also when the part that is open is gone", async ({ page, server }) => {
  const id = await newDraft(server);
  await showDraft(page, id);
  await node(page, SERVICE).click();
  agent(server, id, [{ op: "remove", id: SERVICE }]);
  const busy = "Another dP is saving this project at the moment, so this was not saved. Try again.";
  await page.route("**/api/diagrams/**", (r) => (r.request().method() === "GET" ? r.fallback() : r.fulfill({ status: 422, json: { detail: busy } })));
  const box = (await node(page, "session-cache").boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + 12);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 60, box.y + 40, { steps: 8 });
  await page.mouse.up();
  await expect(page.getByTestId("error")).toContainText(busy);
  await expect(page.getByTestId("strip-agent")).toBeVisible();
  await expect(page.getByTestId("error")).toContainText(busy);
});

test("the page does not look for changes while a box is being dragged, and does when the mouse is let go", async ({ page, server }) => {
  const id = await newDraft(server);
  await showDraft(page, id);
  await node(page, SERVICE).click();
  await page.getByTestId("field-owner").focus();
  agent(server, id, [{ op: "change", id: "session-cache", set: { owner: "Cache team" } }]);
  await comeBack(page); // the cursor is in a field: later
  const asked: string[] = [];
  page.on("request", (r) => r.url().endsWith("/api/state") && asked.push(r.url()));
  const box = (await node(page, "session-cache").boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + 12);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 60, box.y + 40, { steps: 8 });
  await page.waitForTimeout(400);
  expect(asked).toEqual([]);
  await expect(page.getByTestId("strip-agent")).toHaveCount(0);
  await page.mouse.up();
  await expect(page.getByTestId("strip-agent")).toBeVisible();
});

test("a drag that begins while the page is looking is not disturbed, and Safari's end of a drag counts as the mouse let go", async ({ page, server }) => {
  const id = await newDraft(server);
  await showDraft(page, id);
  await node(page, SERVICE).click();
  agent(server, id, [{ op: "change", id: "session-cache", set: { owner: "Cache team" } }]);
  await page.route("**/api/state", async (r) => {
    await new Promise((later) => setTimeout(later, 250));
    await r.fallback();
  });
  // The press that brings the window back is the start of the drag.
  await comeBack(page);
  const box = (await node(page, "session-cache").boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + 12);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 60, box.y + 40, { steps: 8 });
  await page.waitForTimeout(1_200); // time for the answer and a reload
  await expect(page.getByTestId("strip-agent")).toHaveCount(0);
  // Safari ends a drag from the palette with this event alone.
  await page.evaluate(() => window.dispatchEvent(new Event("dragend")));
  await expect(page.getByTestId("strip-agent")).toBeVisible();
  await page.mouse.up();
});

test("backtracking that is closed with Escape lets the page look", async ({ page, server }) => {
  const id = await newDraft(server);
  await page.reload();
  await openDiagram(page, "connector-mainframe-banking-system--statement-store");
  await page.getByTestId(`draft-${id}`).click();
  await expect(page.getByTestId("draft-banner")).toBeVisible();
  await page.getByTestId("pd-backtrack-7").click();
  await expect(page.getByTestId("backtrack")).toBeVisible();
  agent(server, id, [{ op: "change", id: "session-cache", set: { owner: "Cache team" } }]);
  await comeBack(page);
  await page.waitForTimeout(400);
  await expect(page.getByTestId("strip-agent")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("backtrack")).toHaveCount(0);
  await expect(page.getByTestId("strip-agent")).toBeVisible();
});

test("a dialog that closes lets the page look, also when the button that opened it is gone", async ({ page, server }) => {
  const id = await newDraft(server);
  await showDraft(page, id);
  await node(page, SERVICE).click({ button: "right" });
  await page.getByTestId("ctx-delete").click();
  const dialog = page.locator('[aria-modal="true"]');
  await expect(dialog).toBeVisible();
  agent(server, id, [{ op: "change", id: "session-cache", set: { owner: "Cache team" } }]);
  await comeBack(page);
  await page.waitForTimeout(400);
  await expect(page.getByTestId("strip-agent")).toHaveCount(0);
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByTestId("strip-agent")).toBeVisible();
});

test("a text that was typed into a part which the agent removed can be copied from the message that says so", async ({ page, server }) => {
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  const id = await newDraft(server);
  await showDraft(page, id);
  await node(page, SERVICE).click();
  const typed = "Takes payments, asks for a risk score, and holds what looks wrong";
  await page.getByTestId("field-description").fill(typed);

  agent(server, id, [{ op: "remove", id: SERVICE }]);
  await page.keyboard.press("Tab");
  await expect(page.getByTestId("error")).toContainText("The part you had open was removed meanwhile, by an agent or somebody else, so your change was not saved.");
  await expect(page.getByTestId("object-panel")).toHaveCount(0);
  await page.getByTestId("error").getByRole("button", { name: "Copy what you typed" }).click();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(typed);
});

test("a text that dP could not save, because another dP was saving, can be copied from the message", async ({ page, server }) => {
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  const id = await newDraft(server);
  await showDraft(page, id);
  await node(page, SERVICE).click();
  const busy = "Another dP is saving this project at the moment, so this was not saved. Try again.";
  await page.route("**/api/elements/**", (r) => (r.request().method() === "PATCH" ? r.fulfill({ status: 422, json: { detail: busy } }) : r.fallback()));
  const field = page.getByTestId("field-description");
  const was = await field.inputValue();
  await field.fill("Holds what looks wrong");
  await page.keyboard.press("Tab");
  await expect(page.getByTestId("error")).toContainText(busy);
  await expect(field).toHaveValue(was);
  await page.getByTestId("error-action").click();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe("Holds what looks wrong");

  // The next refusal is about something else: no button that would copy this text.
  await page.route("**/api/diagrams/**", (r) => (r.request().method() === "GET" ? r.fallback() : r.fulfill({ status: 422, json: { detail: `${busy} (2)` } })));
  const box = (await node(page, "session-cache").boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + 12);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 60, box.y + 40, { steps: 8 });
  await page.mouse.up();
  await expect(page.getByTestId("error")).toContainText(`${busy} (2)`);
  await expect(page.getByTestId("error-action")).toHaveCount(0);
});

test("the agent's change waits while the cursor is in a field, and is shown as soon as the person leaves it", async ({ page, server }) => {
  const id = await newDraft(server);
  await showDraft(page, id);
  await node(page, SERVICE).click();
  await page.getByTestId("field-owner").fill("Payments team");
  await page.keyboard.press("Tab");
  await waitUntil(async () => (await part(server, SERVICE, id)).owner === "Payments team");
  await page.getByTestId("field-description").focus();

  agent(server, id, [{ op: "change", id: "session-cache", set: { owner: "Cache team" } }]);
  await comeBack(page);
  await page.waitForTimeout(400);
  await expect(page.getByTestId("strip-agent")).toHaveCount(0);
  await page.getByTestId("field-owner").focus(); // from one field into the next: still at work
  await page.waitForTimeout(400);
  await expect(page.getByTestId("strip-agent")).toHaveCount(0);
  await page.getByTestId("field-owner").blur();
  await expect(page.getByTestId("strip-agent")).toBeVisible();
  await expect(page.getByTestId("field-owner")).toHaveValue("Payments team");
});

test("a draft whose copies are not on this computer says why nothing can be taken out", async ({ page, server }) => {
  const id = await newDraft(server);
  agent(server, id, WORK);
  fs.rmSync(path.join(server.root, ".dp", "trash", "drafts"), { recursive: true });
  await showDraft(page, id);
  await expect(page.getByTestId("strip-agent")).toBeVisible();
  await page.getByTestId("strip-agent-open").click();
  await expect(panel(page).getByTestId("agent-no-run")).toHaveText("What the agent changed is not kept on this computer, or not any more, so nothing can be taken out here.");
  await expect(panel(page)).toContainText("the list of changes still shows everything that this draft changes compared with main");
  await expect(panel(page).getByTestId("agent-put-back")).toHaveCount(0);
  await expect(panel(page).getByTestId("agent-row")).toHaveCount(0);
});

test.describe("with the details panel folded, as it starts", () => {
  test.use({ newPerson: true });
  test("at a small window the mark stands beside the counts and adds no row to the strip, and nothing of the strip is cut off", async ({ page, server }) => {
    const id = await newDraft(server);
    agent(server, id, WORK);
    await sizeTo(page, 840, 600);
    await showDraft(page, id);
    // The details panel is folded: the button stands beside the counts, and the words of the mark are for a screen reader only.
    const strip = page.getByTestId("draft-banner");
    const middle = (testId: string) => strip.getByTestId(testId).evaluate((el) => (el.getBoundingClientRect().top + el.getBoundingClientRect().bottom) / 2);
    const height = async () => (await strip.boundingBox())!.height;
    await expect.poll(async () => Math.abs((await middle("strip-agent-open")) - (await middle("change-summary")))).toBeLessThan(2);
    await expect(page.getByTestId("strip-agent")).toHaveText("Changed by an agent, just now");
    const show = (display: string) => strip.locator(".strip-agent").evaluate((el, d) => void ((el as HTMLElement).style.display = d), display);
    await expect(async () => {
      const withIt = await height();
      await show("none");
      const without = await height();
      await show("");
      // A button is higher than the counts by a few pixels; a row more would be about 30.
      expect(withIt - without).toBeLessThan(12);
    }).toPass();

    // Opening the changes opens the panel, which takes room from the strip.
    await page.getByTestId("strip-agent-open").click();
    await expect(panel(page).getByTestId("agent-title")).toBeFocused();
    await expect(page.getByTestId("strip-agent-open")).toBeInViewport({ ratio: 1 });
    await expect(page.getByTestId("draft-exit")).toBeInViewport({ ratio: 1 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });
});

test.describe("on a read-only server", () => {
  test.use({ readOnly: true });
  test("what the agent changed can be read, and nothing is offered that would be refused", async ({ page, server }) => {
    const id = draftWith(new Drafts(new Project(server.root)), { title: "Limits", description: "", author: "Ann" }, { operations: parseBatch(WORK), sight: null, agent: "Ann" }).id;
    await showDraft(page, id);
    await page.getByTestId("strip-agent-open").click();
    await expect(row(page, `el:${SERVICE}`)).toContainText(WORDS);
    await panel(page).getByTestId("agent-next").click();
    await expect(panel(page).getByTestId("agent-at")).toContainText("1 of ");
    for (const button of ["agent-take", "agent-edit", "agent-put-back"]) await expect(panel(page).getByTestId(button)).toHaveCount(0);
  });
});

test.describe("with sign-in on", () => {
  test.use({ users: { list: ROLE_USERS } });
  test("a person who may not change the draft reads the changes and is offered nothing; the author is", async ({ page, server }) => {
    const made = await callAs(server, "architect", "POST", "/drafts", { body: { title: "Limits" } });
    expect(made.status).toBe(200);
    agent(server, made.json.id, WORK);
    await page.goto(server.url);
    await signIn(page, "viewer");
    await showDraft(page, made.json.id);
    await page.getByTestId("strip-agent-open").click();
    await expect(row(page, `el:${SERVICE}`)).toContainText(WORDS);
    for (const button of ["agent-take", "agent-edit", "agent-put-back"]) await expect(panel(page).getByTestId(button)).toHaveCount(0);

    await page.context().clearCookies();
    await page.goto(server.url);
    await signIn(page, "architect");
    await showDraft(page, made.json.id);
    await page.getByTestId("strip-agent-open").click();
    await expect(row(page, `el:${SERVICE}`).getByTestId("agent-take")).toBeVisible();
    await expect(panel(page).getByTestId("agent-put-back")).toBeVisible();
  });
});

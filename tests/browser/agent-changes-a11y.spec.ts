/** "What the agent changed" and the refusals of Apply by keyboard and for a screen reader (Wave 36): where the keyboard is after each step, what is said and how often, and what a narrow window and high contrast colours show. */

import fs from "node:fs";
import path from "node:path";
import type { Locator, Page } from "@playwright/test";
import { agent, call, comeBack, newDraft, panel, places, row, said, SERVICE, showDraft, STORE, tabTo, WORK, worked } from "./agentChangesHelpers.js";
import { expect, node, sizeTo, test, waitUntil } from "./fixtures.js";

const LINE = "rel:limits-service--database";

/** Press a control as the keyboard does: it has the focus, then Enter. */
async function press(what: Locator) {
  await what.focus();
  await what.press("Enter");
}
const name = (page: Page, key: string) => row(page, key).getByTestId("agent-name");
const at = (page: Page) => panel(page).getByTestId("agent-at");

test("the arrows take the keyboard along to the change, from the heading too; Previous and Next keep it and say which change it is", async ({ page, server }) => {
  await worked(page, server);
  const total = await panel(page).getByTestId("agent-row").count();
  await expect(panel(page).getByTestId("agent-title")).toBeFocused();

  // The heading scrolls away with the list. The name that takes the focus is read out, so the count beside the buttons does not say it again.
  await page.keyboard.press("ArrowDown");
  const first = name(page, `el:${SERVICE}`);
  await expect(first).toBeFocused();
  await expect(first).toHaveAttribute("aria-current", "true");
  await expect(first).toBeInViewport({ ratio: 1 });
  await expect(at(page)).toHaveText(`1 of ${total}`);

  const next = panel(page).getByTestId("agent-next");
  await press(next);
  await expect(at(page)).toHaveText(`2 of ${total}: Session Cache, container, changed`);
  await expect(next).toBeFocused();
  await expect(panel(page).locator('[aria-current="true"]')).toHaveCount(1);
  await expect(name(page, "el:session-cache")).toHaveAttribute("aria-current", "true");
});

test("an arrow with Shift, which moves a box by a larger step, moves none from the list", async ({ page, server }) => {
  const id = await worked(page, server);
  await press(name(page, `el:${SERVICE}`));
  await expect(page.getByTestId("object-panel")).toBeVisible();
  await page.waitForLoadState("networkidle"); // the new boxes are placed
  const stood = await places(server, id);
  for (const key of ["Shift+ArrowDown", "Shift+ArrowRight"]) await page.keyboard.press(key);
  await page.waitForLoadState("networkidle");
  await page.waitForTimeout(500);
  expect(await places(server, id)).toBe(stood);
  await expect(at(page)).toContainText("1 of ");
  // The same key on the box does move it: the box was the selected one.
  await page.locator(`.react-flow__node[data-id="${SERVICE}"]`).focus();
  await page.keyboard.press("Shift+ArrowDown");
  await waitUntil(async () => (await places(server, id)) !== stood);
});

for (const [width, height] of [
  [1024, 640],
  [800, 500], // 1600 x 1000 at a zoom of 200%
] as const)
  test(`what the keyboard reaches in the short list is not under the bar that stays in place, at ${width} x ${height}`, async ({ page, server }) => {
    await sizeTo(page, width, height);
    const id = await newDraft(server);
    agent(server, id, WORK);
    await showDraft(page, id);
    await press(page.getByTestId("strip-agent-open"));
    await press(row(page, "el:session-cache").getByTestId("agent-take"));
    await expect(said(page)).not.toBeEmpty(); // the bar is higher with it
    await press(name(page, "el:limits-service"));
    await expect(page.getByTestId("object-panel")).toBeVisible();

    const last = panel(page).locator("[data-key] button").last();
    await last.focus();
    const under: string[] = [];
    for (let i = 0; i < 40 && (await page.evaluate(() => !!document.activeElement?.closest("[data-key]"))); i++) {
      const hidden = await page.evaluate(() => {
        const bar = document.querySelector(".agent-bar")!.getBoundingClientRect();
        const el = document.activeElement!;
        return el.getBoundingClientRect().top < bar.bottom - 1 ? `${el.getAttribute("aria-label") ?? el.textContent}` : null;
      });
      if (hidden) under.push(hidden);
      await page.keyboard.press("Shift+Tab");
    }
    await expect(panel(page).getByTestId("agent-next")).toBeFocused(); // all of the list was passed
    expect(under).toEqual([]);
  });

test("the question reads out what goes along, and what was done comes into a part that a screen reader knew before", async ({ page, server }) => {
  await worked(page, server);
  // By its role it is found only while it is not hidden: a part that comes together with its text is often not read out.
  const status = panel(page).getByRole("status");
  await expect(status).toHaveCount(1);
  await expect(status).toBeEmpty();

  const box = row(page, "el:limits-service");
  await press(box.getByTestId("agent-take"));
  const ask = box.getByRole("group", { name: "What this does beside Limits Service" });
  await expect(ask).toBeFocused();
  await expect(ask).toHaveAccessibleDescription(/^Goes with it.*Limit Rules.*Reads limits from$/);
  await tabTo(page, "agent-agree");
  await page.keyboard.press("Enter");
  await expect(status).toHaveText("Taken out: Limits Service. Undo puts it back.");
  await expect(name(page, "el:limits-service")).toBeFocused();
});

test("Edit takes the keyboard to the panel of the change, also where its diagram has to load first", async ({ page, server }) => {
  await worked(page, server, [...WORK, { op: "remove", id: "single-page-application--payments-controller" }]);
  // A slow diagram: its panel is not there at once.
  await page.route("**/api/diagrams/**", async (route) => {
    await new Promise((done) => setTimeout(done, 600));
    await route.continue();
  });
  await press(row(page, "el:limit-rules").getByTestId("agent-edit"));
  await expect(page.getByTestId("object-panel")).toBeFocused();
  await expect(page.getByTestId("field-name")).toHaveValue("Limit Rules");
  await press(row(page, LINE).getByTestId("agent-edit"));
  await expect(page.getByTestId("edge-panel")).toBeFocused();
  const flow = panel(page).getByTestId("agent-row").filter({ hasText: "Flow" }).first();
  await press(flow.getByTestId("agent-edit"));
  await expect(page.getByTestId("flow-panel")).toBeFocused();

  // A person who goes on before it is there is not called back.
  await press(row(page, LINE).getByTestId("agent-edit"));
  await expect(row(page, LINE).getByTestId("agent-name")).toHaveAttribute("aria-current", "true");
  await panel(page).getByTestId("agent-next").focus();
  await expect(page.getByTestId("edge-panel")).toBeVisible();
  await page.waitForTimeout(200);
  await expect(panel(page).getByTestId("agent-next")).toBeFocused();
  await page.unrouteAll({ behavior: "wait" });
});

test("the button in the strip takes the keyboard to the changes again after the panel was hidden, and says why nothing opens in a window without panels", async ({ page, server }) => {
  await worked(page, server);
  const open = page.getByTestId("strip-agent-open");
  await page.getByTestId("panel-close").click();
  await expect(open).toHaveAttribute("aria-expanded", "false");
  await press(open);
  await expect(panel(page).getByTestId("agent-title")).toBeFocused();
  await expect(open).toHaveAttribute("aria-expanded", "true");
  await press(panel(page).getByTestId("agent-close"));
  await expect(open).toBeFocused();

  await sizeTo(page, 720, 450); // 1440 x 900 at a zoom of 200%
  await press(open);
  await expect(page.getByTestId("toast-info")).toContainText("The window is too narrow for the details panel, which shows what the agent changed.");
  await expect(open).toBeFocused();
  await expect(open).toHaveAttribute("aria-expanded", "false");
  await sizeTo(page, 800, 450);
  await press(open);
  await expect(panel(page).getByTestId("agent-title")).toBeFocused();
});

test("with the high contrast colours of a system only the current change has the bar beside it", async ({ page, server }) => {
  await page.emulateMedia({ forcedColors: "active" });
  await worked(page, server);
  await press(name(page, "el:session-cache"));
  await expect(row(page, "el:session-cache")).toHaveCSS("border-left-width", "3px");
  await expect(row(page, `el:${STORE}`)).toHaveCSS("border-left-width", "0px");
});

test("a refused Apply is read out: a draft that is gone as an alert, and a conflict by taking the focus from the button that is off then", async ({ page, server }) => {
  const id = await newDraft(server);
  await call(server, "PUT", "/code/file", { body: { path: "sample_code/api/accounts.py", content: "# from the draft\n" }, draft: id });
  await showDraft(page, id);
  await press(page.getByTestId("draft-apply"));
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("accounts.py");
  // Changed on the disk while the dialog is open: that is found only when it is applied.
  fs.writeFileSync(path.join(server.root, "sample_code", "api", "accounts.py"), "# somebody else\n");
  await press(page.getByTestId("apply-confirm"));
  const head = dialog.getByRole("heading", { name: "Conflicts: the draft cannot be applied" });
  await expect(head).toBeFocused();
  await expect(page.getByTestId("apply-confirm")).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);

  const other = await newDraft(server, "Limits again");
  agent(server, other, WORK);
  await showDraft(page, other);
  await press(page.getByTestId("draft-apply"));
  await expect(dialog).toContainText("Limits Service");
  await call(server, "DELETE", `/drafts/${other}`);
  await press(page.getByTestId("apply-confirm"));
  await expect(dialog.getByRole("alert")).toContainText("No draft");
  await expect(page.getByTestId("apply-confirm")).toBeFocused();
});

test("the message about a part that was removed meanwhile gives the keyboard back to where it was when it is dismissed", async ({ page, server }) => {
  const id = await newDraft(server);
  await showDraft(page, id);
  await node(page, SERVICE).click({ button: "right" });
  await page.getByTestId("ctx-comment").click();
  await page.getByTestId("new-comment-text").fill("Is this behind the gateway?");
  const author = page.getByTestId("new-comment-name");
  if (await author.count()) await author.fill("Sam");
  await page.getByTestId("new-comment-submit").click();
  const thread = page.locator("[data-testid^=thread-]").first();
  await thread.getByRole("button", { name: "Edit" }).click();
  await thread.locator("[data-testid^=edit-][data-testid$=-text]").fill("Is this behind the load balancer?");
  const save = thread.getByRole("button", { name: "Save" });
  await save.focus();

  agent(server, id, [{ op: "remove", id: SERVICE }]);
  await comeBack(page);
  const message = page.getByTestId("error");
  await expect(message).toHaveRole("alert");
  await expect(message).toContainText("What you typed is still here");
  await expect(save).toBeFocused();
  await press(message.getByRole("button", { name: "Dismiss" }));
  await expect(message).toHaveCount(0);
  await expect(save).toBeFocused();
});

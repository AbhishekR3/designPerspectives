/** Wave 33a in the browser, stored conversations: cancel, ask again, one run's file, two tabs, versions, a store problem, deletion and whose list it is. A fake backend; no network. */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Page } from "@playwright/test";
import { answer, ask, calls, card, heading, input, next, nextButton, openChat, plan, QUESTION, rows, runNext, useWindow } from "./bmoTurnsHelpers.js";
import { api, callAs, confirmDialog, expect, openDiagram, ROLE_USERS, signIn, test, type Server } from "./fixtures.js";

const ONE = "How does [Sign In Controller] work?";
const OTHER = "What does [Security Component] do?";

test.use({ bmoFake: { answers: { ask: answer } } });
test.beforeEach(() => void Object.assign(next, { mode: "good", unknowns: [] }));

const conversations = async (server: Server) => (await api(server, "/bmo/conversations")).conversations as { id: string; title: string; turns: number }[];
const items = (page: Page) => page.getByTestId("bmo-conv-item");
const answers = (page: Page) => page.locator('[data-testid="bmo-chat-message"][data-role="bmo"]');

/** Ask a question that fits one turn, and send it. */
async function askAndSend(page: Page, question: string) {
  const before = await answers(page).count();
  await ask(page, question);
  await page.getByTestId("bmo-chat-send").click();
  await expect(answers(page)).toHaveCount(before + 1);
  await expect(card(page)).toHaveCount(0);
}

async function openFromList(page: Page, title: string) {
  await page.getByTestId("bmo-conv-toggle").click();
  await items(page).filter({ hasText: title }).getByTestId("bmo-conv-open").click();
  await expect(page.locator(".bmo-msg.you")).toContainText(title);
}

test("cancelling while the turns are planned keeps the question in the box, stores nothing, and it can be planned again", async ({ page, server }) => {
  useWindow(server, 8192);
  await openChat(page);
  await ask(page, QUESTION);
  let open!: () => void;
  const held = new Promise<void>((r) => (open = r));
  await page.route("**/api/bmo/conversations", async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    await held;
    // The page has given the request up by now.
    await route.continue().catch(() => undefined);
  });
  const given = page.waitForEvent("requestfailed", (r) => r.url().endsWith("/api/bmo/conversations") && r.method() === "POST");
  await page.getByTestId("bmo-turns-plan-turns").click();
  await page.getByTestId("bmo-turns-cancel").click();
  await given;
  open();
  await expect(page.getByTestId("bmo-chat-error")).toHaveText("Planning was cancelled. Nothing was stored.");
  await expect(page.getByTestId("bmo-turns-planning")).toHaveCount(0);
  await expect(page.getByTestId("bmo-turns-plan")).toHaveCount(0);
  await expect(input(page)).toHaveValue(QUESTION);
  await expect(input(page)).toBeFocused();
  await page.getByTestId("bmo-conv-toggle").click();
  await expect(page.getByTestId("bmo-conv-empty")).toBeVisible();
  await page.keyboard.press("Escape");
  expect(await conversations(server)).toEqual([]);

  await page.unroute("**/api/bmo/conversations");
  await input(page).press("Enter");
  await page.getByTestId("bmo-turns-plan-turns").click();
  await expect(page.getByTestId("bmo-turns-plan")).toBeVisible();
  expect(await conversations(server)).toHaveLength(1);
  expect(calls(server)).toBe(0);
});

test("a left-out item named by one of BMO's questions is asked for beside it, in the open answer and after a reload", async ({ page, server }) => {
  useWindow(server, 8192);
  await openChat(page);
  const question = "What does [API Application] do?";
  await ask(page, question);
  await page.getByTestId("bmo-left-out").locator("summary").click();
  const what = (await page.getByTestId("bmo-turns-include").first().textContent())!.replace(/^Ask again with | included$/g, "");
  next.unknowns = [`What is in ${what}?`];
  await page.getByTestId("bmo-chat-send").click();
  const beside = page.locator(".bmo-turns-unknown").getByTestId("bmo-turns-include");
  await expect(beside).toHaveText(`Ask again with ${what} included`);

  const check = async () => {
    await beside.click();
    await expect(heading(page)).toHaveText("Ask again");
    await expect(heading(page)).toBeFocused();
    await expect(page.getByTestId("bmo-chat-preview")).toBeVisible();
    await expect(page.getByTestId("bmo-left-out")).not.toContainText(`${what} —`);
  };
  const sent = page.waitForRequest((r) => r.url().endsWith("/api/bmo/preview"));
  await check();
  const body = (await sent).postDataJSON() as { text: string; include: string[] };
  expect(body.text).toBe(question);
  expect(body.include).toHaveLength(1);
  expect(calls(server)).toBe(1);

  await page.reload();
  await openChat(page);
  await page.getByTestId("bmo-conv-last-open").click();
  await expect(beside).toBeVisible();
  const again = page.waitForRequest((r) => r.url().endsWith("/api/bmo/preview"));
  await check();
  expect((await again).postDataJSON()).toMatchObject({ text: question, include: body.include });
  // The item is in what the preview shows and in what the backend receives; the first prompt left it out.
  expect(what).toMatch(/^decision \d{4}$/);
  const block = `### Decision ${what.slice("decision ".length)}:`;
  await expect(page.getByTestId("bmo-chat-prompt-user")).toContainText(block);
  await page.getByTestId("bmo-chat-send").click();
  await expect(answers(page)).toHaveCount(2);
  expect(calls(server)).toBe(2);
  expect(server.bmo!.calls[0]!.user).not.toContain(block);
  expect(server.bmo!.calls[1]!.user).toContain(block);
});

test.describe("with a file on this computer", () => {
  test.use({ opener: "stub" });

  test("a file picked for one turn goes with that run only, and the next turn does not offer it as chosen", async ({ page, server }) => {
    useWindow(server, 8192);
    await openChat(page);
    await plan(page);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dp-e2e-pick-"));
    const file = path.join(dir, "on-call.md");
    fs.writeFileSync(file, "Page the payments lead after 15 minutes.\n");
    // The same file on the first object of the first two parts, so both turns offer it.
    const id = (await conversations(server))[0]!.id;
    const stored = (await api(server, `/bmo/conversations/${id}`)) as { turns: { split: { covers?: { id: string }[] } }[] };
    for (const turn of stored.turns.slice(0, 2)) {
      const r = await fetch(`${server.url}api/elements/${turn.split.covers![0]!.id}/attachments`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ add: [{ local: file }] }),
      });
      expect(r.status).toBe(200);
    }
    const pick = page.getByTestId(`bmo-local-pick-${file}`);

    await nextButton(page).click();
    await expect(heading(page)).toHaveText("Part 1 of 3");
    await expect(pick).not.toBeChecked();
    await pick.click();
    await expect(page.getByTestId("bmo-local-file")).toContainText("Goes with the prompt: on-call.md");
    await expect(pick).toBeChecked();
    await page.getByTestId("bmo-chat-send").click();
    await expect(page.getByTestId("bmo-turns-answer-title")).toHaveText("Part 1 of 3");
    expect(server.bmo!.calls[0]!.user).toContain("Page the payments lead");

    await nextButton(page).click();
    await expect(heading(page)).toHaveText("Part 2 of 3");
    await expect(pick).not.toBeChecked();
    await expect(page.getByTestId("bmo-local-file")).toHaveCount(0);
    await page.getByTestId("bmo-chat-send").click();
    await expect(page.getByTestId("bmo-turns-answer-title")).toHaveCount(2);
    expect(server.bmo!.calls[1]!.user).not.toContain("Page the payments lead");
    fs.rmSync(dir, { recursive: true, force: true });
  });
});

test("a turn another tab already sent is refused in words, nothing is sent again, and the stored answer is shown", async ({ page, server }) => {
  useWindow(server, 8192);
  await openChat(page);
  await plan(page);

  const second = await page.context().newPage();
  const errors: string[] = [];
  second.on("pageerror", (e) => errors.push(String(e)));
  await second.goto(server.url);
  await openChat(second);
  await second.getByTestId("bmo-conv-last-open").click();
  await nextButton(second).click();
  await expect(heading(second)).toHaveText("Part 1 of 3");

  await runNext(page, server);
  await second.getByTestId("bmo-chat-send").click();
  await expect(second.getByTestId("bmo-chat-error")).toHaveText("This turn has its answer already. Open the conversation again to see it.");
  await expect(second.getByTestId("bmo-turns-answer-title")).toHaveText("Part 1 of 3");
  await expect(second.getByTestId("bmo-statement")).toContainText("This object takes requests.");
  await expect(rows(second).first()).toContainText("answered");
  await expect(nextButton(second)).toHaveText("Preview next");
  expect(calls(server)).toBe(1);
  expect(errors).toEqual([]);
  await second.close();
});

test("a turn planned on a draft is not previewed or sent on the main model, and the app says which version it was", async ({ page, server }) => {
  useWindow(server, 8192);
  const made = await fetch(`${server.url}api/drafts`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ title: "Audit log" }) });
  expect(made.ok).toBe(true);
  const { id } = (await made.json()) as { id: string };
  await page.reload();
  await openDiagram(page, `containers-internet-banking-system?m=draft%3A${id}`);
  await expect(page.getByTestId("draft-banner")).toContainText("Draft: Audit log");
  await page.getByTestId("bmo-menu").click();
  await page.getByTestId("bmo-ask").click();
  await plan(page);

  await page.reload();
  await openChat(page);
  await expect(page.getByTestId("draft-banner")).toHaveCount(0);
  await page.getByTestId("bmo-conv-last-open").click();
  await nextButton(page).click();
  await expect(page.getByTestId("bmo-chat-error")).toHaveText(`This turn was planned on the draft ${id}. Switch to it, or ask the question again.`);
  await expect(card(page)).toHaveCount(0);
  await expect(page.getByTestId("bmo-chat-send")).toHaveCount(0);
  await expect(rows(page).first()).toContainText("waiting");
  expect(calls(server)).toBe(0);
});

test("when conversations cannot be stored, the answer is shown with the words that it is not", async ({ page, server }) => {
  // A file where the folder of the conversations should be.
  fs.mkdirSync(path.join(server.root, ".dp", "bmo"), { recursive: true });
  fs.writeFileSync(path.join(server.root, ".dp", "bmo", "conversations"), "not a folder\n");
  const why = ".dp/bmo/conversations must be a plain folder (not a link or a file), so BMO conversations are not stored.";
  await openChat(page);
  await page.getByTestId("bmo-conv-toggle").click();
  await expect(page.getByTestId("bmo-conv-problem")).toHaveText(why);
  await page.keyboard.press("Escape");
  await askAndSend(page, ONE);
  await expect(page.getByTestId("bmo-statement")).toContainText("This object takes requests.");
  await expect(page.getByTestId("bmo-turns-not-stored")).toHaveText(`Not stored: ${why}`);
  expect(calls(server)).toBe(1);
  expect(await conversations(server)).toEqual([]);
});

test("what is unfolded in one conversation is folded in another opened from the list", async ({ page, server }) => {
  useWindow(server, 8192);
  await openChat(page);
  const first = "What does [API Application] do?";
  const second = "Who calls [API Application]?";
  await askAndSend(page, first);
  await page.getByTestId("bmo-chat-clear").click();
  await askAndSend(page, second);
  const leftOut = page.getByTestId("bmo-turns-left-out");
  await openFromList(page, first);
  await leftOut.locator("summary").click();
  await expect(leftOut).toHaveAttribute("open");
  await openFromList(page, second);
  await expect(page.locator(".bmo-msg.you")).not.toContainText(first);
  await expect(leftOut).toBeVisible();
  await expect(leftOut).not.toHaveAttribute("open");
});

test("combining the answers again is previewed and sent, replaces the combined answer, and ends with the next question", async ({ page, server }) => {
  useWindow(server, 8192);
  await openChat(page);
  await plan(page);
  for (let i = 0; i < 3; i++) await runNext(page, server);
  await nextButton(page).click();
  await page.getByTestId("bmo-chat-send").click();
  const combined = answers(page).filter({ hasText: "Combined answer" });
  await expect(combined).toContainText("Part 1.1 holds.");

  next.mode = "again";
  await combined.getByTestId("bmo-turns-again").click();
  await expect(heading(page)).toHaveText("Combine the answers");
  await expect(heading(page)).toBeFocused();
  expect(calls(server)).toBe(4);
  await page.getByTestId("bmo-chat-send").click();
  await expect(combined).toContainText("Part 1.1 still holds.");
  await expect(combined).toHaveCount(1);
  await expect(page.getByTestId("bmo-chat-log")).not.toContainText("Part 1.1 holds.");
  await expect(combined.getByTestId("bmo-turns-again")).toBeVisible();
  expect(calls(server)).toBe(5);
  expect((await conversations(server))[0]!.turns).toBe(4);

  next.mode = "good";
  await askAndSend(page, ONE);
  await expect(combined.getByTestId("bmo-turns-again")).toHaveCount(0);
});

test("deleting the open conversation empties the chat, and after a reload the list holds only the other one", async ({ page }) => {
  await openChat(page);
  await askAndSend(page, ONE);
  await page.getByTestId("bmo-chat-clear").click();
  await askAndSend(page, OTHER);
  await page.getByTestId("bmo-conv-toggle").click();
  await expect(items(page)).toHaveCount(2);
  const open = items(page).filter({ hasText: OTHER });
  await expect(open).toContainText("open now");
  await open.getByTestId("bmo-conv-delete").click();
  await confirmDialog(page);
  await expect(page.getByTestId("bmo-chat-message")).toHaveCount(0);
  await expect(items(page)).toHaveCount(1);

  await page.reload();
  await openChat(page);
  await expect(page.getByTestId("bmo-conv-last")).toContainText(ONE);
  await page.getByTestId("bmo-conv-toggle").click();
  await expect(items(page)).toHaveCount(1);
  await expect(items(page)).toContainText(ONE);
});

test.describe("with sign-in on", () => {
  test.use({ users: { list: ROLE_USERS } });

  test("a second person does not see the first person's conversations", async ({ page, server, browser }) => {
    await signIn(page, "architect");
    await openChat(page);
    await askAndSend(page, ONE);
    const mine = await callAs(server, "architect", "GET", "/bmo/conversations");
    expect(mine.json.conversations).toHaveLength(1);

    const context = await browser.newContext();
    const other = await context.newPage();
    await other.goto(server.url);
    await signIn(other, "engineer");
    await openChat(other);
    await other.getByTestId("bmo-conv-toggle").click();
    await expect(other.getByTestId("bmo-conv-empty")).toBeVisible();
    await expect(items(other)).toHaveCount(0);
    await expect(other.getByTestId("bmo-conv-last")).toHaveCount(0);
    expect((await callAs(server, "engineer", "GET", `/bmo/conversations/${mine.json.conversations[0].id}`)).status).toBe(404);
    await context.close();
  });
});

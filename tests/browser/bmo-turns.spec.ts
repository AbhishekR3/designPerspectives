/** Wave 33a in the browser: a question split into turns, each previewed and sent on its own, and the person's stored conversations. A fake backend; no model, no network. */

import fs from "node:fs";
import path from "node:path";
import type { Page, Route } from "@playwright/test";
import { BmoError, type BmoRequest } from "../../src/assistant/backend.js";
import { citedAnswer } from "../../src/assistant/fakeBackend.js";
import { EARLIER_ANSWERS } from "../../src/assistant/prompts.js";
import { BMO_CONVERSATION_LIMITS } from "../../src/shared/types.js";
import { confirmDialog, expect, openDiagram, sizeTo, test, type Server } from "./fixtures.js";

const KEY = "containers-internet-banking-system";
/** Twelve components: three parts in a context window of 8192 tokens. */
const TWELVE = [
  "Sign In Controller",
  "Accounts Summary Controller",
  "Reset Password Controller",
  "Security Component",
  "Mainframe Banking System Facade",
  "E-mail Component",
  "Payments Controller",
  "Payment Orchestrator",
  "Payment Validator",
  "Fraud Check Client",
  "Event Publisher",
  "Event Listener",
];
const IDS = TWELVE.map((n) => n.toLowerCase().replace(/ /g, "-"));
const QUESTION = `How do these work together? ${TWELVE.map((n) => `[${n}]`).join(" ")}`;

const block = (user: string, name: string): string => new RegExp(`<<<DATA name="${name}" fence="([0-9a-f]{16})">>>\\n([\\s\\S]*?)\\n<<<END DATA fence="\\1">>>`).exec(user)?.[2] ?? "";

/** What the fake model says next: set by a test before the send it is for. */
const next: { mode: "good" | "uncited" | "too-long" } = { mode: "good" };

/** An answer that cites what the prompt holds: the first statement of every part, the first object a part covers, or one of the question's. */
function answer(req: BmoRequest): string {
  if (next.mode === "too-long")
    throw new BmoError("too-large", "The model's server says the prompt is too long.", { tooLarge: { estTokens: 7000, limit: null, limits: null, narrow: "", suggestedWindow: 6144 } });
  if (next.mode === "uncited") return citedAnswer([{ text: "The fraud-check-client is surely slow." }]);
  const first = [...block(req.user, EARLIER_ANSWERS).matchAll(/^(\d+)\.1 \(/gm)].map((m) => `${m[1]}.1`);
  if (first.length) return citedAnswer(first.map((ref) => ({ text: `Part ${ref} holds.`, cites: [{ kind: "answer", ref }] })));
  const id = /This part covers:\n- .* \(([^)]+)\)/.exec(block(req.user, "part"))?.[1] ?? [...IDS, "api-application", "internet-banking-system"].find((x) => req.user.includes(x))!;
  return citedAnswer([{ text: "This object takes requests.", cites: [{ kind: "model", ref: id }] }]);
}

test.use({ bmoFake: { answers: { ask: answer } } });
test.beforeEach(() => void (next.mode = "good"));

/** A context window typed for the fake's settings; written before the first request. */
function useWindow(server: Server, tokens: number): void {
  fs.mkdirSync(path.join(server.root, ".dp"), { recursive: true });
  fs.writeFileSync(path.join(server.root, ".dp", "bmo.json"), JSON.stringify({ enabled: true, backend: "direct", provider: "ollama", model: "m", contextWindows: { "ollama/m": tokens } }));
}

async function openChat(page: Page) {
  await openDiagram(page, KEY);
  await page.getByTestId("bmo-menu").click();
  await page.getByTestId("bmo-ask").click();
  await expect(page.getByTestId("bmo-chat-input")).toBeFocused();
}

const input = (page: Page) => page.getByTestId("bmo-chat-input");
const card = (page: Page) => page.getByTestId("bmo-chat-preview");
const heading = (page: Page) => page.getByTestId("bmo-turns-preview-title");
const nextButton = (page: Page) => page.getByTestId("bmo-turns-next");
const rows = (page: Page) => page.getByTestId("bmo-turns-row");
const calls = (server: Server) => server.bmo!.calls.length;

async function ask(page: Page, question: string) {
  await input(page).fill(question);
  await input(page).press("Enter");
  await expect(card(page)).toBeVisible();
}

/** Plan the turns of the twelve components, by keyboard. */
async function plan(page: Page) {
  await ask(page, QUESTION);
  await page.getByTestId("bmo-turns-plan-turns").focus();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("bmo-turns-plan")).toBeVisible();
  await expect(nextButton(page)).toBeFocused();
}

/** Preview the next turn and send it, by keyboard. */
async function runNext(page: Page, server: Server) {
  const before = calls(server);
  await nextButton(page).press("Enter");
  await expect(heading(page)).toBeFocused();
  // Enter on the heading, held or not, sends nothing.
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  expect(calls(server)).toBe(before);
  await page.getByTestId("bmo-chat-send").focus();
  await page.keyboard.press("Enter");
  await expect(card(page)).toHaveCount(0);
  await expect(page.getByTestId("bmo-chat-running")).toHaveCount(0);
  expect(calls(server)).toBe(before + 1);
}

test("a question too large for one prompt is planned, run turn by turn and put together; a reload opens it again", async ({ page, server }) => {
  useWindow(server, 8192);
  await openChat(page);
  await ask(page, QUESTION);
  // The plan comes first: Enter in the box sends nothing.
  await expect(page.getByTestId("bmo-turns-needed")).toContainText("Plan the turns");
  await expect(page.getByTestId("bmo-chat-submit")).toHaveAttribute("aria-disabled", "true");
  await input(page).press("Enter");
  expect(calls(server)).toBe(0);
  await plan(page);
  await expect(input(page)).toHaveValue("");
  await expect(page.getByTestId("bmo-turns-plan")).toContainText("This needs 3 turns, and one turn that combines the answers");
  await expect(rows(page)).toHaveCount(4);
  await expect(rows(page).first()).toContainText("Part 1 of 3 · waiting · about");
  await expect(rows(page).last()).toContainText("Combine the answers · waiting until every part has its answer");
  await expect(nextButton(page)).toHaveText("Preview part 1");

  await runNext(page, server);
  await expect(page.getByTestId("bmo-turns-answer-title")).toHaveText("Part 1 of 3");
  await expect(nextButton(page)).toBeFocused();
  await expect(nextButton(page)).toHaveText("Preview next");
  await runNext(page, server);
  await runNext(page, server);
  await expect(nextButton(page)).toHaveText("Preview the combined answer");
  await nextButton(page).press("Enter");
  await expect(heading(page)).toHaveText("Combine the answers");
  await page.getByTestId("bmo-chat-send").click();
  await expect(page.getByTestId("bmo-turns-plan")).toHaveCount(0);

  const combined = page.getByTestId("bmo-chat-message").last();
  await expect(combined).toContainText("Combined answer");
  await expect(combined.getByTestId("bmo-turns-again")).toHaveText("Combine the answers again");
  const chip = combined.locator('[data-cite-to="answer"]').first();
  await expect(chip).toHaveText("Part 1, statement 1");
  // The parts are folded, so the chip shows the statement under itself; unfolded, it goes there.
  await chip.click();
  await expect(combined.getByTestId("bmo-turns-cited")).toContainText("This object takes requests.");
  await chip.click();
  await expect(combined.getByTestId("bmo-turns-cited")).toHaveCount(0);
  await page.getByTestId("bmo-turns-parts").locator("> summary").click();
  await chip.click();
  await expect(page.locator('[data-answer-ref$=":1.1"]')).toBeFocused();

  await page.reload();
  await openChat(page);
  await expect(page.getByTestId("bmo-chat-message")).toHaveCount(0);
  await expect(page.getByTestId("bmo-conv-last")).toContainText("Your last conversation: How do these work together?");
  await page.getByTestId("bmo-conv-toggle").click();
  await expect(page.getByTestId("bmo-conv-item")).toContainText("4 turns");
  await page.getByTestId("bmo-conv-open").press("Enter");
  await expect(page.getByTestId("bmo-turns-parts")).not.toHaveAttribute("open");
  await expect(page.getByTestId("bmo-chat-message").last()).toContainText("Combined answer");

  // Escape closes the list and gives the focus back; a delete asks first.
  await page.getByTestId("bmo-conv-toggle").click();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("bmo-conv-panel")).toHaveCount(0);
  await expect(page.getByTestId("bmo-conv-toggle")).toBeFocused();
  await page.getByTestId("bmo-conv-toggle").click();
  await page.getByTestId("bmo-conv-delete").click();
  await confirmDialog(page);
  await expect(page.getByTestId("bmo-conv-empty")).toBeVisible();
  await expect(page.getByTestId("bmo-chat-message")).toHaveCount(0);
});

test("an offered split leaves Send as the first choice", async ({ page, server }) => {
  useWindow(server, 8192);
  await openChat(page);
  // One object with much code: what one turn leaves out, turns over its children can hold.
  await ask(page, "What does [API Application] do?");
  await expect(page.getByTestId("bmo-turns-offered")).toContainText("Split into turns");
  await expect(page.getByTestId("bmo-chat-send")).toHaveText("Send");
  await expect(page.getByTestId("bmo-turns-plan-turns")).toHaveCount(0);
  await page.getByTestId("bmo-turns-split").click();
  await expect(page.getByTestId("bmo-turns-plan")).toBeVisible();
  expect(calls(server)).toBe(0);
});

test("the 51st object is refused at the box", async ({ page, server }) => {
  await openChat(page);
  const all = await (await fetch(`${server.url}api/state`)).json();
  const names = [...new Set((all.elements as { name: string; kind: string }[]).filter((e) => ["person", "softwareSystem", "container", "component"].includes(e.kind)).map((e) => e.name))];
  const relationships = (all.relationships as { sourceId: string; destinationId: string; description: string }[]).length;
  expect(names.length + relationships).toBeGreaterThan(50);
  const byId = new Map((all.elements as { id: string; name: string }[]).map((e) => [e.id, e.name]));
  const lines = (all.relationships as { sourceId: string; destinationId: string; description: string }[]).map(
    (r) => `${byId.get(r.sourceId)} → ${byId.get(r.destinationId)}${r.description.trim() ? `: ${r.description.trim()}` : ""}`,
  );
  const mentions = [...new Set([...names, ...lines])].filter((n) => !/[[\]]/.test(n)).slice(0, 51);
  await input(page).fill(mentions.map((n) => `[${n}]`).join(" "));
  await expect(page.getByTestId("bmo-turns-refs-over")).toHaveText("A question can name at most 50 objects; this one names 51. Remove some.");
  await expect(page.getByTestId("bmo-chat-submit")).toHaveAttribute("aria-disabled", "true");
  await input(page).press("Enter");
  await expect(card(page)).toHaveCount(0);
});

test("a left-out item can be asked for again, and the box keeps what is typed", async ({ page, server }) => {
  useWindow(server, 8192);
  await openChat(page);
  await ask(page, "What does [API Application] do?");
  await page.getByTestId("bmo-left-out").locator("summary").click();
  const include = page.getByTestId("bmo-turns-include").first();
  const what = (await include.textContent())!.replace(/^Ask again with | included$/g, "");
  await include.click();
  await expect(heading(page)).toBeFocused();
  await expect(heading(page)).toHaveText("Ask again");
  await expect(page.getByTestId("bmo-left-out")).not.toContainText(`${what} —`);
  await expect(input(page)).toHaveValue("What does [API Application] do?");
  expect(calls(server)).toBe(0);
});

test("a part with no usable statement is asked again; a prompt too long for the model is planned again", async ({ page, server }) => {
  useWindow(server, 8192);
  await openChat(page);
  await plan(page);
  next.mode = "uncited";
  await runNext(page, server);
  await expect(page.getByTestId("bmo-turns-again")).toHaveText("Ask this part again");
  await expect(page.getByTestId("bmo-chat-log")).toContainText("This answer has no statement with a valid citation.");
  next.mode = "good";
  await page.getByTestId("bmo-turns-again").press("Enter");
  await expect(heading(page)).toBeFocused();
  await expect(heading(page)).toHaveText("Part 1 of 3");
  await page.getByTestId("bmo-chat-send").click();
  await expect(page.getByTestId("bmo-statement")).toContainText("This object takes requests.");

  next.mode = "too-long";
  await nextButton(page).click();
  await page.getByTestId("bmo-chat-send").click();
  await expect(page.getByTestId("bmo-chat-error")).toContainText("A context window of 6,144 tokens may fit this model.");
  await expect(rows(page).nth(1)).toContainText("could not be answered: too long for the model");
  await expect(nextButton(page)).toBeFocused();
  await input(page).pressSequentially("ab");
  await expect(input(page)).toBeFocused();
  await expect(input(page)).toHaveValue("ab");
  await input(page).fill("");
  // The person types the smaller window; dp changes no setting.
  useWindow(server, 6144);
  next.mode = "good";
  await expect(page.getByTestId("bmo-turns-plan-rest")).not.toHaveClass(/ghost/);
  await page.getByTestId("bmo-turns-plan-rest").press("Enter");
  // Still offered while a part waits, but no longer the thing to do.
  await expect(page.getByTestId("bmo-turns-plan-rest")).toHaveClass(/ghost/);
  await expect(rows(page).first()).toContainText("answered");
  expect(await rows(page).count()).toBeGreaterThan(4);
  await runNext(page, server);
});

test("the chat at its narrowest keeps its controls reachable", async ({ page, server }) => {
  useWindow(server, 8192);
  await openChat(page);
  await plan(page);
  await sizeTo(page, 360, 700);
  const chat = (await page.getByTestId("bmo-chat").boundingBox())!;
  for (const id of ["bmo-conv-toggle", "bmo-chat-clear", "bmo-chat-close", "bmo-turns-next", "bmo-chat-input"]) {
    const box = (await page.getByTestId(id).boundingBox())!;
    expect(box.x + box.width, id).toBeLessThanOrEqual(chat.x + chat.width + 1);
    expect(box.x, id).toBeGreaterThanOrEqual(chat.x - 1);
  }
});

test.describe("with your own agent or chat app", () => {
  // No backend is plugged in: dp calls no model, and the reply is pasted.
  test.use({ bmoFake: null });

  test("a turn goes through your own agent too: write the files, paste the reply", async ({ page, server }) => {
    fs.mkdirSync(path.join(server.root, ".dp"), { recursive: true });
    fs.writeFileSync(path.join(server.root, ".dp", "bmo.json"), JSON.stringify({ enabled: true, backend: "handoff", contextWindows: { handoff: 8192 } }));
    await page.evaluate(() => window.localStorage.setItem("dp.bmoConnect", "handoff"));
    await page.reload();
    await openChat(page);
    await plan(page);
    await nextButton(page).click();
    await expect(heading(page)).toHaveText("Part 1 of 3");
    await expect(page.getByTestId("bmo-chat-send")).toHaveCount(0);
    await expect(page.getByTestId("bmo-turns-one-at-a-time")).toBeVisible();
    await page.getByTestId("bmo-chat-handoff-write").click();
    await expect(page.getByTestId("bmo-chat-handoff-offer")).toBeVisible();
    await page.getByText("or paste the answer here").click();
    const reply = citedAnswer([{ text: "This object takes requests.", cites: [{ kind: "model", ref: "sign-in-controller" }] }]);
    await page.getByTestId("bmo-chat-paste").fill(reply.replace("{", '{"dp": "000000000000", '));
    await page.getByTestId("bmo-chat-paste-check").press("Enter");
    await expect(page.getByTestId("bmo-chat-handoff-problems")).toContainText("for another prompt");
    await expect(page.getByTestId("bmo-chat-paste-check")).toBeFocused();
    await expect(page.getByTestId("bmo-chat-handoff-problems")).not.toContainText("changed since the preview");
    // Read the answer, with no file written by the agent: the keyboard stays on the button.
    await page.getByTestId("bmo-chat-paste").fill("");
    await page.getByTestId("bmo-chat-handoff-read").press("Enter");
    await expect(page.getByTestId("bmo-chat-handoff-problems")).toBeVisible();
    await expect(page.getByTestId("bmo-chat-handoff-read")).toBeFocused();
    await page.getByTestId("bmo-chat-paste").fill(reply);
    await page.getByTestId("bmo-chat-paste-check").click();
    await expect(page.getByTestId("bmo-turns-answer-title")).toHaveText("Part 1 of 3");
    await expect(nextButton(page)).toBeFocused();
  });
});

test.describe("a whole question through your own agent", () => {
  test.use({ bmoFake: null });

  test("the button beside the box says why it sends nothing", async ({ page, server }) => {
    fs.mkdirSync(path.join(server.root, ".dp"), { recursive: true });
    fs.writeFileSync(path.join(server.root, ".dp", "bmo.json"), JSON.stringify({ enabled: true, backend: "handoff" }));
    await page.evaluate(() => window.localStorage.setItem("dp.bmoConnect", "handoff"));
    await page.reload();
    await openChat(page);
    await ask(page, "How does [Sign In Controller] work?");
    await expect(page.getByTestId("bmo-chat-submit")).toHaveAttribute("aria-disabled", "true");
    await expect(page.getByTestId("bmo-chat-submit")).toHaveAccessibleDescription(/^Write the files in the card above/);
  });
});

test("an answer with every value sent as it is stays in this tab, and says so", async ({ page, server }) => {
  await openChat(page);
  await ask(page, "How does [Sign In Controller] work?");
  await page.getByTestId("bmo-send-all-as-is").check();
  await expect(card(page)).toBeVisible();
  await page.getByTestId("bmo-chat-send").click();
  await expect(page.getByTestId("bmo-turns-not-stored")).toContainText("Not stored:");
  expect(calls(server)).toBe(1);
  await page.getByTestId("bmo-conv-toggle").click();
  await expect(page.getByTestId("bmo-conv-empty")).toBeVisible();
});

/** Hold the requests to a route until `release`; each is then answered by `answer`. */
async function hold(page: Page, url: string, answer: (route: Route) => Promise<void>): Promise<() => Promise<void>> {
  let open!: () => void;
  const held = new Promise<void>((r) => (open = r));
  await page.route(url, async (route) => {
    await held;
    await answer(route);
  });
  return async () => {
    const answered = page.waitForResponse(url);
    open();
    await answered;
    // Time for what a late result would wrongly do.
    await page.waitForTimeout(400);
    await page.unroute(url);
  };
}
const failed = (route: Route) => route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ detail: "The preview failed." }) });

test("a preview or an open that ends after New changes nothing", async ({ page, server }) => {
  useWindow(server, 8192);
  await openChat(page);
  await plan(page);
  const preview = await hold(page, "**/api/bmo/preview", failed);
  await nextButton(page).press("Enter");
  await page.getByTestId("bmo-chat-clear").click();
  await preview();
  await expect(page.getByTestId("bmo-chat-message")).toHaveCount(0);
  await expect(page.getByTestId("bmo-turns-plan")).toHaveCount(0);
  await expect(page.getByTestId("bmo-chat-error")).toHaveCount(0);
  await expect(input(page)).toBeFocused();

  // While a conversation is read to be opened, Enter previews nothing.
  await page.reload();
  await openChat(page);
  const read = await hold(page, "**/api/bmo/conversations/*", (route) => route.continue());
  await page.getByTestId("bmo-conv-last-open").click();
  await input(page).fill("What calls it?");
  await input(page).press("Enter");
  await expect(page.getByTestId("bmo-chat-submit")).toHaveAttribute("aria-disabled", "true");
  await read();
  await expect(page.getByTestId("bmo-turns-plan")).toBeVisible();
  await expect(card(page)).toHaveCount(0);
  expect(calls(server)).toBe(0);
});

test("a part of a diagram's question names the diagram it was asked on", async ({ page, server }) => {
  useWindow(server, 8192);
  await openChat(page);
  await ask(page, "How does this work?");
  await page.getByTestId("bmo-turns-plan-turns").click();
  await expect(page.getByTestId("bmo-turns-plan")).toBeVisible();
  const asked = await page.locator(".bmo-chat-about").textContent();
  await openDiagram(page, "components-payments-service");
  await expect(page.locator(".bmo-chat-about")).not.toHaveText(asked!);
  await nextButton(page).click();
  await expect(page.getByTestId("bmo-chat-preview-context")).toHaveText(`No object referred to: only this part's boxes of the diagram ${asked!.replace(/^about /, "")} are sent.`);
});

test("a turn's preview shows while the box holds a command", async ({ page, server }) => {
  useWindow(server, 8192);
  await openChat(page);
  await plan(page);
  await input(page).fill("/find payments");
  await nextButton(page).click();
  await expect(heading(page)).toBeFocused();
  await expect(card(page)).toBeVisible();
  await expect(input(page)).toHaveValue("/find payments");
});

test("the rest is planned again after the model changed, or from the card of a turn that is too large", async ({ page, server }) => {
  useWindow(server, 8192);
  await openChat(page);
  await plan(page);
  const again = page.getByTestId("bmo-turns-plan-rest");
  await expect(again).toHaveClass(/ghost/);

  useWindow(server, 3072);
  await nextButton(page).click();
  await expect(card(page)).toBeVisible();
  await expect(again).not.toHaveClass(/ghost/);
  useWindow(server, 8192);
  await page.getByTestId("bmo-turns-card-plan-rest").click();
  await expect(card(page)).toHaveCount(0);
  await expect(again).toHaveClass(/ghost/);
  await expect(nextButton(page)).toBeFocused();

  expect((await fetch(`${server.url}api/elements/sign-in-controller`, { method: "DELETE" })).ok).toBe(true);
  await nextButton(page).click();
  await expect(page.getByTestId("bmo-chat-error")).toContainText("plan the turns again");
  await expect(again).not.toHaveClass(/ghost/);
  await again.click();
  await expect(page.getByTestId("bmo-chat-error")).toHaveCount(0);
  await expect(page.getByTestId("bmo-turns-plan")).not.toContainText("Sign In Controller");
  await runNext(page, server);
  expect(calls(server)).toBe(1);
});

test("an answer that could not be read back once is not shown twice, and a failed question keeps the focus in the box", async ({ page }) => {
  await openChat(page);
  next.mode = "too-long";
  await ask(page, "How does [Sign In Controller] work?");
  await page.getByTestId("bmo-chat-send").click();
  await expect(page.getByTestId("bmo-chat-error")).toBeVisible();
  await expect(input(page)).toBeFocused();

  next.mode = "good";
  await page.route("**/api/bmo/conversations/*", failed, { times: 1 });
  await input(page).press("Enter");
  await page.getByTestId("bmo-chat-send").click();
  const messages = page.getByTestId("bmo-chat-message");
  await expect(page.getByTestId("bmo-statement")).toHaveCount(1);
  await expect(messages).toHaveCount(2);
  // Opened again, the chat reads the stored turn: the tab's copy gives way to it.
  const read = page.waitForResponse("**/api/bmo/conversations/*");
  await page.getByTestId("bmo-chat-close").click();
  await page.getByTestId("bmo-menu").click();
  await page.getByTestId("bmo-ask").click();
  await read;
  await expect(page.locator(".bmo-turns-block")).toHaveCount(1);
  await expect(messages).toHaveCount(2);
  await expect(page.getByTestId("bmo-statement")).toHaveCount(1);
});

test("the keyboard is not lost while planning or waiting for an answer, and a held Enter cancels nothing", async ({ page, server }) => {
  useWindow(server, 8192);
  await openChat(page);
  await ask(page, QUESTION);
  const planned = await hold(page, "**/api/bmo/conversations", (route) => route.continue());
  await page.getByTestId("bmo-turns-plan-turns").press("Enter");
  await expect(page.getByTestId("bmo-turns-cancel")).toBeFocused();
  await planned();
  await expect(nextButton(page)).toBeFocused();

  await nextButton(page).press("Enter");
  await expect(heading(page)).toBeFocused();
  const run = await hold(page, "**/api/bmo/run", (route) => route.continue());
  await page.getByTestId("bmo-chat-send").focus();
  await page.keyboard.down("Enter");
  await expect(page.getByTestId("bmo-chat-cancel")).toBeFocused();
  // The same key, still held, repeats.
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  await expect(page.getByTestId("bmo-chat-running")).toBeVisible();
  await run();
  await expect(nextButton(page)).toBeFocused();

  // A question of its own: the box has the keyboard again after the answer, and after a choice that rebuilds the preview.
  await ask(page, "How does [Sign In Controller] work?");
  await page.getByTestId("bmo-send-all-as-is").press("Space");
  await expect(card(page)).toBeVisible();
  await expect(input(page)).toBeFocused();
  await page.getByTestId("bmo-send-all-as-is").press("Space");
  await expect(card(page)).toBeVisible();
  const plain = await hold(page, "**/api/bmo/run", (route) => route.continue());
  await page.getByTestId("bmo-chat-send").press("Enter");
  await expect(page.getByTestId("bmo-chat-cancel")).toBeFocused();
  await plain();
  await expect(input(page)).toBeFocused();
});

test("the list of conversations closes when the keyboard leaves it, fits a low window, and gives the focus back", async ({ page }) => {
  await openChat(page);
  // Enough conversations for a list that is taller than the chat.
  await page.route("**/api/bmo/conversations", (route) =>
    route.fulfill({
      json: {
        conversations: Array.from({ length: 12 }, (_, i) => ({ id: `c${i}`, title: `Conversation ${i}`, updated: "2026-01-01T00:00:00.000Z", turns: 1, waiting: 0 })),
        skipped: 0,
        problem: null,
      },
    }),
  );
  await sizeTo(page, 640, 360);
  const toggle = page.getByTestId("bmo-conv-toggle");
  const panel = page.getByTestId("bmo-conv-panel");
  await toggle.press("Enter");
  await expect(page.getByTestId("bmo-conv-item")).toHaveCount(12);
  const chat = (await page.getByTestId("bmo-chat").boundingBox())!;
  const box = (await panel.boundingBox())!;
  expect(box.y + box.height).toBeLessThanOrEqual(chat.y + chat.height);

  await page.getByTestId("bmo-conv-delete").first().press("Enter");
  await page.getByTestId("dialog-cancel").press("Enter");
  await expect(page.getByTestId("bmo-conv-delete").first()).toBeFocused();

  // A conversation that cannot be read: the list is closed, so the box takes the keyboard.
  await page.getByTestId("bmo-conv-open").first().press("Enter");
  await expect(page.getByTestId("bmo-chat-error")).toBeVisible();
  await expect(input(page)).toBeFocused();

  await toggle.press("Enter");
  await expect(panel).toBeVisible();
  await page.getByTestId("bmo-conv-delete").last().focus();
  await page.keyboard.press("Tab");
  await expect(page.getByTestId("bmo-chat-clear").or(page.getByTestId("bmo-chat-close")).and(page.locator(":focus"))).toHaveCount(1);
  await expect(panel).toHaveCount(0);
});

test("the small buttons of a plan and of what was left out say which part and why", async ({ page, server }) => {
  useWindow(server, 8192);
  await openChat(page);
  // A part that covers eight objects, and more left-out items than a question can take in.
  await page.route("**/api/bmo/conversations", async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    const response = await route.fetch();
    const conversation = await response.json();
    conversation.turns[0].split.covers = Array.from({ length: 8 }, (_, i) => ({ id: `x${i}`, name: `Object ${i}` }));
    await route.fulfill({ response, json: conversation });
  });
  await plan(page);
  await expect(page.getByRole("button", { name: "and 2 more in Part 1 of 3" })).toBeVisible();
  await page.getByTestId("bmo-turns-more").press("Enter");
  await expect(page.getByRole("button", { name: "show fewer in Part 1 of 3" })).toHaveAttribute("aria-expanded", "true");

  await page.getByTestId("bmo-chat-clear").click();
  await page.route("**/api/bmo/preview", async (route) => {
    const { include: _include, ...body } = route.request().postDataJSON() as { include?: string[] };
    const response = await route.fetch({ postData: JSON.stringify(body) });
    const preview = await response.json();
    preview.pack.leftOut = Array.from({ length: BMO_CONVERSATION_LIMITS.include + 1 }, (_, i) => ({ what: `item ${i}`, reason: "no room", include: `file:${i}` }));
    await route.fulfill({ response, json: preview });
  });
  await ask(page, "What does [API Application] do?");
  for (let i = 0; i < BMO_CONVERSATION_LIMITS.include; i++) {
    await page.getByTestId("bmo-left-out").locator("summary").click();
    await page.getByTestId("bmo-turns-include").first().press("Enter");
    await expect(heading(page)).toBeFocused();
  }
  await page.getByTestId("bmo-left-out").locator("summary").click();
  await expect(page.getByTestId("bmo-turns-include")).toHaveAttribute("aria-disabled", "true");
  await expect(page.getByTestId("bmo-turns-include")).toHaveAccessibleDescription(`At most ${BMO_CONVERSATION_LIMITS.include} left-out items can be included.`);
});

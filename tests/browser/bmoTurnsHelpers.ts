/** Shared by the browser tests of BMO's turns and conversations (Wave 33): the fake model's answers and the steps in the chat. */

import fs from "node:fs";
import path from "node:path";
import type { Page, Route } from "@playwright/test";
import { BmoError, type BmoRequest } from "../../src/assistant/backend.js";
import { citedAnswer } from "../../src/assistant/fakeBackend.js";
import { EARLIER_ANSWERS } from "../../src/assistant/prompts.js";
import { expect, openDiagram, type Server } from "./fixtures.js";

export const KEY = "containers-internet-banking-system";
/** Twelve components: three parts in a context window of 8192 tokens. */
export const TWELVE = [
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
export const IDS = TWELVE.map((n) => n.toLowerCase().replace(/ /g, "-"));
export const QUESTION = `How do these work together? ${TWELVE.map((n) => `[${n}]`).join(" ")}`;

export const block = (user: string, name: string): string => new RegExp(`<<<DATA name="${name}" fence="([0-9a-f]{16})">>>\\n([\\s\\S]*?)\\n<<<END DATA fence="\\1">>>`).exec(user)?.[2] ?? "";

/** What the fake model says next: set by a test before the send it is for. */
export const next: { mode: "good" | "uncited" | "too-long" | "again"; unknowns: string[] } = { mode: "good", unknowns: [] };

/** An answer that cites what the prompt holds: the first statement of every part, the first object a part covers, or one of the question's. */
export function answer(req: BmoRequest): string {
  if (next.mode === "too-long")
    throw new BmoError("too-large", "The model's server says the prompt is too long.", { tooLarge: { estTokens: 7000, limit: null, limits: null, narrow: "", suggestedWindow: 6144 } });
  if (next.mode === "uncited") return citedAnswer([{ text: "The fraud-check-client is surely slow." }]);
  const first = [...block(req.user, EARLIER_ANSWERS).matchAll(/^(\d+)\.1 \(/gm)].map((m) => `${m[1]}.1`);
  const holds = next.mode === "again" ? "still holds" : "holds";
  if (first.length)
    return citedAnswer(
      first.map((ref) => ({ text: `Part ${ref} ${holds}.`, cites: [{ kind: "answer", ref }] })),
      next.unknowns,
    );
  const id = /This part covers:\n- .* \(([^)]+)\)/.exec(block(req.user, "part"))?.[1] ?? [...IDS, "api-application", "internet-banking-system"].find((x) => req.user.includes(x))!;
  return citedAnswer([{ text: "This object takes requests.", cites: [{ kind: "model", ref: id }] }], next.unknowns);
}

/** A context window typed for the fake's settings; written before the first request. */
export function useWindow(server: Server, tokens: number): void {
  fs.mkdirSync(path.join(server.root, ".dp"), { recursive: true });
  fs.writeFileSync(path.join(server.root, ".dp", "bmo.json"), JSON.stringify({ enabled: true, backend: "direct", provider: "ollama", model: "m", contextWindows: { "ollama/m": tokens } }));
}

export async function openChat(page: Page) {
  await openDiagram(page, KEY);
  await page.getByTestId("bmo-menu").click();
  await page.getByTestId("bmo-ask").click();
  await expect(page.getByTestId("bmo-chat-input")).toBeFocused();
}

export const input = (page: Page) => page.getByTestId("bmo-chat-input");
export const card = (page: Page) => page.getByTestId("bmo-chat-preview");
export const heading = (page: Page) => page.getByTestId("bmo-turns-preview-title");
export const nextButton = (page: Page) => page.getByTestId("bmo-turns-next");
export const rows = (page: Page) => page.getByTestId("bmo-turns-row");
export const calls = (server: Server) => server.bmo!.calls.length;

export async function ask(page: Page, question: string) {
  await input(page).fill(question);
  await input(page).press("Enter");
  await expect(card(page)).toBeVisible();
}

/** Plan the turns of the twelve components, by keyboard. */
export async function plan(page: Page) {
  await ask(page, QUESTION);
  await page.getByTestId("bmo-turns-plan-turns").focus();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("bmo-turns-plan")).toBeVisible();
  await expect(nextButton(page)).toBeFocused();
}

/** Preview the next turn and send it, by keyboard. */
export async function runNext(page: Page, server: Server) {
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

/** Hold the requests to a route until `release`; each is then answered by `answer`. */
export async function hold(page: Page, url: string, answer: (route: Route) => Promise<void>): Promise<() => Promise<void>> {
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

/** A draft that a person's coding agent works in (Wave 36): what the tests of "What the agent changed" share. */

import type { Page } from "@playwright/test";
import { parseBatch } from "../../src/core/batch.js";
import { editDraft } from "../../src/core/batchEdit.js";
import { Drafts } from "../../src/core/drafts.js";
import { Project } from "../../src/core/project.js";
import { expect, openDiagram, type Server } from "./fixtures.js";

export async function call(server: Server, method: string, p: string, opts: { body?: unknown; draft?: string } = {}): Promise<any> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (opts.draft) headers["X-DP-Model"] = `draft:${opts.draft}`;
  const r = await fetch(server.url + "api" + p, { method, headers, body: opts.body === undefined ? undefined : JSON.stringify(opts.body) });
  expect(r.ok, `${method} ${p}: ${r.status}`).toBe(true);
  return r.json();
}

export const newDraft = async (server: Server, title = "Limits"): Promise<string> => (await call(server, "POST", "/drafts", { body: { title } })).id;

/** What a person's agent does: another program on the same files, while the server runs. */
export const agent = (server: Server, draft: string, operations: unknown[]) =>
  void editDraft(new Drafts(new Project(server.root)), draft, { operations: parseBatch(operations), sight: null, agent: "Ann" });

export const SERVICE = "payments-service";
export const STORE = "statement-store"; // two lines go with it
export const WORDS = "Takes payments and checks them against the limits";
/** Two boxes and a line added, two boxes changed, and a box with its two lines removed. */
export const WORK = [
  { op: "add_element", ref: "$limits", kind: "container", name: "Limits Service", parent: "internet-banking-system", description: "Holds the daily limits of each customer" },
  { op: "add_element", kind: "component", name: "Limit Rules", parent: "$limits" },
  { op: "add_relationship", from: "$limits", to: "database", description: "Reads limits from" },
  { op: "change", id: SERVICE, set: { description: WORDS } },
  { op: "change", id: "session-cache", set: { owner: "Cache team" } },
  { op: "remove", id: STORE },
];

/** Open a draft on the containers diagram, with the page holding what the server holds. */
export async function showDraft(page: Page, id: string): Promise<void> {
  await page.reload();
  await openDiagram(page, "containers-internet-banking-system");
  await page.getByTestId(`draft-${id}`).click();
  await expect(page.getByTestId("draft-banner")).toBeVisible();
}

/** Tell the page to look at the server again, as coming back to its window does. */
export const comeBack = (page: Page) => page.evaluate(() => window.dispatchEvent(new Event("focus")));

export const panel = (page: Page) => page.getByTestId("agent-changes");
export const row = (page: Page, key: string) => panel(page).locator(`[data-testid="agent-row"][data-key="${key}"]`);
export const said = (page: Page) => panel(page).getByTestId("agent-said");

/** A draft that an agent worked in, with the panel open. */
export async function worked(page: Page, server: Server, operations: unknown[] = WORK): Promise<string> {
  const id = await newDraft(server);
  agent(server, id, operations);
  await showDraft(page, id);
  await page.getByTestId("strip-agent-open").click();
  await expect(panel(page).getByTestId("agent-row").first()).toBeVisible();
  return id;
}

/** Press Tab until the focused control has this test ID and, when asked, sits in the row of `key`. */
export async function tabTo(page: Page, testId: string, key?: string): Promise<void> {
  for (let i = 0; i < 120; i++) {
    const at = await page.evaluate(() => [document.activeElement?.getAttribute("data-testid"), document.activeElement?.closest("[data-key]")?.getAttribute("data-key")]);
    if (at[0] === testId && (key === undefined || at[1] === key)) return;
    await page.keyboard.press("Tab");
  }
  throw new Error(`Tab does not reach ${testId}`);
}

/** Where the boxes of the containers diagram stand in the draft, as the server holds it. */
export const places = async (server: Server, draft: string): Promise<string> =>
  JSON.stringify((await call(server, "GET", "/diagrams/containers-internet-banking-system", { draft })).nodes.map((n: any) => [n.id, n.position]));

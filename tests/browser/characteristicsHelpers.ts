/** Helpers of the characteristics browser specs (Wave 9, MOD-14): what is on disk, edits made through the API, and the page's addresses. */

import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import type { Locator, Page } from "@playwright/test";
import { atomicWrite } from "../../src/core/util.js";
import { dumpWorkspace, readWorkspace } from "../../src/core/workspace.js";
import type { Rating } from "../../src/shared/types.js";
import { expect, openDiagram, waitUntil, type Server } from "./fixtures.js";

export const APP = "api-application";
export const BANK = "internet-banking-system";
export const PAY = "payments-service";

type Element = { id: string; properties?: Record<string, string>; containers?: Element[]; components?: Element[] };

const workspaceFile = (server: Server, draft?: string) =>
  draft ? path.join(server.root, "architecture", "drafts", draft, "workspace.json") : path.join(server.root, "architecture", "workspace.json");

function find(list: Element[], id: string): Element | undefined {
  for (const e of list) {
    const hit = e.id === id ? e : find([...(e.containers ?? []), ...(e.components ?? [])], id);
    if (hit) return hit;
  }
  return undefined;
}

/** The rating rows of an element as the project's `workspace.json` has them. */
export function stored(server: Server, id: string, draft?: string): Rating[] {
  const ws = readWorkspace(workspaceFile(server, draft));
  const el = find([...ws.model.people, ...ws.model.softwareSystems] as unknown as Element[], id);
  return JSON.parse(el?.properties?.["dp.characteristics"] ?? "[]") as Rating[];
}
export const storedRow = (server: Server, id: string, name: string, draft?: string): Rating | undefined => stored(server, id, draft).find((r) => r.name === name);

/** Write rating rows straight into `workspace.json`, as a script or a pull would. */
export function writeRatings(server: Server, rows: (id: string) => Rating[] | null): void {
  const file = workspaceFile(server);
  const ws = readWorkspace(file);
  const visit = (list: Element[]) => {
    for (const e of list) {
      const next = rows(e.id);
      if (next) e.properties = { ...e.properties, "dp.characteristics": JSON.stringify(next) };
      visit([...(e.containers ?? []), ...(e.components ?? [])]);
    }
  };
  visit(ws.model.softwareSystems as unknown as Element[]);
  atomicWrite(file, dumpWorkspace(ws));
}

export async function send<T = { id: string }>(server: Server, method: string, p: string, body?: unknown, draft?: string): Promise<T> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (draft) headers["X-DP-Model"] = `draft:${draft}`;
  const r = await fetch(`${server.url}api${p}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await r.text();
  expect(r.ok, `${method} ${p}: ${text}`).toBe(true);
  return JSON.parse(text) as T;
}

export const rate = (server: Server, id: string, patch: object, draft?: string) => send(server, "PATCH", `/elements/${id}`, { characteristic: patch }, draft);
export const newDraft = async (server: Server, title: string) => (await send(server, "POST", "/drafts", { title })).id;

/** Open the table by its address: of the whole model, or of one part; `version` is what goes before it, such as `m=draft:x&c=base&`. */
export async function openTable(page: Page, part = "", version = ""): Promise<void> {
  await openDiagram(page, "landscape");
  await page.evaluate((to) => (window.location.hash = to), `#/d/landscape?${version}p=characteristics${part ? `/${part}` : ""}`);
  await expect(page.getByTestId("characteristics-table")).toBeVisible();
}

/** Something that waits until it is opened: a request held back in a test. */
export function gate(): { open(): void; until: Promise<void> } {
  let open = (): void => undefined;
  const until = new Promise<void>((resolve) => (open = resolve));
  return { open: () => open(), until };
}

/** Wait until the page has asked for nothing for a while: what it loads after the table shows is there. */
export async function quiet(page: Page, ms = 400): Promise<void> {
  let last = Date.now();
  const on = () => void (last = Date.now());
  page.on("request", on);
  page.on("requestfinished", on);
  await waitUntil(async () => Date.now() - last >= ms);
  page.off("request", on);
  page.off("requestfinished", on);
}

export const tableRows = (page: Page) => page.locator('[data-testid^="char-row-"]');
/** The line of a row's details that says its gap; opens them where they are closed. */
export async function gapLine(page: Page, row: string): Promise<Locator> {
  const details = page.getByTestId(`char-more-${row}`);
  if ((await details.getAttribute("aria-expanded")) === "false") await details.click();
  return page.getByTestId(`char-details-${row}-gap`);
}

/** The middle of the place in the row of five stars that means a value: the last third of a star is the whole one. */
const placeOf = (value: number): number => {
  const before = Math.ceil(value) - 1;
  const quarters = (value - before) * 4;
  return (before + (quarters === 4 ? 5 / 6 : ((quarters - 0.5) * 2) / 9)) / 5;
};
/** Where to point at the stars `id` ("rate-Elasticity", "need-Elasticity") for a value. */
export async function spot(page: Page, id: string, value: number): Promise<{ position: { x: number; y: number } }> {
  const box = (await page.getByTestId(id).boundingBox())!;
  return { position: { x: box.width * placeOf(value), y: box.height / 2 } };
}
export const pointAt = async (page: Page, id: string, value: number) => page.getByTestId(id).hover(await spot(page, id, value));
/** Set stars of the page as a person does, by a click on the value. */
export const setStars = async (page: Page, id: string, value: number) => page.getByTestId(id).click(await spot(page, id, value));

export function git(server: Server, ...args: string[]): void {
  execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false", ...args], { cwd: server.root, stdio: "ignore" });
}
export function repo(server: Server): void {
  git(server, "init", "-q", "-b", "main");
  git(server, "add", "-A");
  git(server, "commit", "-q", "-m", "first");
}

export const decisionFile = (server: Server, number: string): string => {
  const dir = path.join(server.root, "architecture", "decisions");
  return path.join(
    dir,
    fs.readdirSync(dir).find((f) => f.startsWith(number))!,
  );
};

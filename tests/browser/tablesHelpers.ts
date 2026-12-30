/** What the tests of the pages Model and Dependencies share (Wave 38b): opening one of them, a cell and its field, changes made beside the page, and that a page stays inside the window. */

import path from "node:path";
import type { Locator, Page } from "@playwright/test";
import { buildIndex, type Index } from "../../src/core/modelEdits.js";
import { atomicWrite } from "../../src/core/util.js";
import { dumpWorkspace, readWorkspace, type Workspace } from "../../src/core/workspace.js";
import type { AppState, ElementSummary, Relationship } from "../../src/shared/types.js";
import { api, expect, outsideWindow, type Server } from "./fixtures.js";

export const DIAGRAM = "containers-internet-banking-system";

/** Go to one of the pages, over the container diagram of the demo, by its address: as a link does, with no reload. */
export async function openPage(page: Page, name: string, query = ""): Promise<void> {
  await page.getByTestId("breadcrumb").waitFor();
  await page.waitForFunction(() => /^#\/d\/./.test(window.location.hash));
  await page.evaluate((hash) => (window.location.hash = hash), `#/d/${DIAGRAM}?${query}p=${name}`);
  await expect(page.getByTestId(name.startsWith("model") ? "model-page" : "dependencies-page")).toBeVisible();
}

/** The address of the page that is open, without the diagram: "model/lines". */
export const pageAt = (page: Page): Promise<string | null> => page.evaluate(() => new URLSearchParams(window.location.hash.split("?")[1] ?? "").get("p"));

/** The IDs of the rows on screen, in their order. */
export const rowIds = (page: Page): Promise<string[]> =>
  page.locator('[data-testid="model-table"] tbody tr').evaluateAll((rows) => rows.map((r) => r.getAttribute("data-testid")!.slice("model-row-".length)));

export const cell = (page: Page, column: string, id: string): Locator => page.getByTestId(`model-${column}-${id}`);

/** Press a cell and get its field, which has the focus. */
export async function edit(page: Page, column: string, id: string): Promise<Locator> {
  await cell(page, column, id).click();
  const field = page.getByTestId(`model-${column}-${id}-field${column === "technology" ? "-input" : ""}`);
  await expect(field).toBeFocused();
  return field;
}

export const elementOf = async (server: Server, id: string): Promise<ElementSummary> => ((await api(server, "/state")) as AppState).elements.find((e) => e.id === id)!;
export const lineOf = async (server: Server, id: string): Promise<Relationship> => ((await api(server, "/state")) as AppState).relationships.find((r) => r.id === id)!;

/** Change the model as another person or a program does, beside the page. */
export async function send(server: Server, method: string, url: string, body?: unknown, headers: Record<string, string> = {}): Promise<any> {
  const r = await fetch(`${server.url}api${url}`, { method, headers: { "Content-Type": "application/json", ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  expect(r.status, `${method} ${url}`).toBe(200);
  return r.json();
}

/** Change the file of the model as a person does who edits it by hand: nothing is checked. */
export function byHand(server: Server, change: (ws: Workspace, idx: Index) => void): void {
  const file = path.join(server.root, "architecture", "workspace.json");
  const ws = readWorkspace(file);
  change(ws, buildIndex(ws));
  atomicWrite(file, dumpWorkspace(ws));
}

/** Nothing of the app is outside the window. Only a table may be wider than its box, and it scrolls there: the page around it does not. */
export async function expectInside(page: Page): Promise<void> {
  expect((await outsideWindow(page)).x).toBeLessThanOrEqual(0);
  const cut = await page.evaluate(() => {
    const scrolls = (e: Element): boolean => /auto|scroll/.test(getComputedStyle(e).overflowX);
    const out: string[] = [];
    for (const e of document.querySelectorAll<HTMLElement>(".page, .page *")) {
      const box = e.getBoundingClientRect();
      if (scrolls(e) && e.scrollWidth > e.clientWidth + 1 && !e.matches(".table-wrap")) out.push(`scrolls sideways: ${e.tagName} ${e.className} ${e.scrollWidth} in ${e.clientWidth}`);
      if (!box.width || !box.height || e.closest(".visually-hidden")) continue;
      let inBox = false;
      for (let up = e.parentElement; up && !up.classList.contains("page"); up = up.parentElement) inBox ||= scrolls(up);
      if (!inBox && (box.right > window.innerWidth + 1 || box.left < -1)) out.push(`${e.tagName} ${e.className} ${box.left}-${box.right}`);
      // A text that is longer than its own box, with no way to see the rest.
      const style = getComputedStyle(e);
      if (style.overflowX === "hidden" && e.scrollWidth > e.clientWidth + 1 && e.textContent?.trim()) out.push(`cut: ${e.tagName} ${e.className} "${e.textContent.trim().slice(0, 40)}"`);
    }
    return out;
  });
  expect(cut).toEqual([]);
}

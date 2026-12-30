/** What the specs of the search and of the pinned diagrams share (Wave 38b): pins written into a project's file, calls to the server, the search box by its rows, and what a browser remembers of the diagrams opened last. */

import fs from "node:fs";
import path from "node:path";
import type { Page } from "@playwright/test";
import { expect } from "./fixtures.js";

/** Pin these diagrams, and no other, in a project on disk. A test says itself which pins it starts from: the demo may have some of its own. */
export function setPins(project: string, keys: readonly string[]): void {
  const file = path.join(project, "architecture", "designperspectives.json");
  const { pinned: _, ...rest } = JSON.parse(fs.readFileSync(file, "utf-8")) as Record<string, unknown>;
  fs.writeFileSync(file, JSON.stringify(keys.length ? { ...rest, pinned: keys } : rest, null, 2));
}

/** A call that has to succeed. `more`: headers, such as the draft or the project. */
export async function call(url: string, method: string, p: string, body?: unknown, more: Record<string, string> = {}): Promise<any> {
  const r = await fetch(`${url}api${p}`, { method, headers: { "Content-Type": "application/json", ...more }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await r.text();
  expect(r.ok, `${method} ${p}: ${r.status} ${text}`).toBe(true);
  return JSON.parse(text);
}

export const FIND = /\/api\/find\?/;
export const input = (page: Page) => page.getByTestId("search-input");
export const status = (page: Page) => page.getByTestId("search-status");
export const options = (page: Page) => page.getByTestId("search-results").getByRole("option");
export const group = (page: Page, id: string) => page.getByTestId(`search-group-${id}`);

export async function openSearch(page: Page, typed?: string): Promise<void> {
  await page.keyboard.press("ControlOrMeta+k");
  await expect(input(page)).toBeFocused();
  if (typed !== undefined) await input(page).fill(typed);
}

/** Everything that is still to come has come: the server was asked and has answered. */
export async function answered(page: Page): Promise<void> {
  await expect(status(page)).toHaveText(/^\d+ results?(\.|$)|^$/);
}

/** The rows in their order, by their test IDs. */
export const rowIds = (page: Page): Promise<string[]> => options(page).evaluateAll((rows) => rows.map((r) => r.getAttribute("data-testid")!));

/**
 * The row that the keyboard is on, as a screen reader is told of it: the field names an option that is there, that one says that it is
 * selected, and no other does. Gives its test ID, or null when the field names none.
 */
export async function current(page: Page): Promise<string | null> {
  const seen = await input(page).evaluate((el) => {
    const id = el.getAttribute("aria-activedescendant");
    const named = id === null ? null : document.getElementById(id);
    const list = el.getAttribute("aria-controls");
    return {
      id,
      option: named?.getAttribute("role") ?? null,
      inside: !!named && !!list && !!document.getElementById(list)?.contains(named),
      testId: named?.getAttribute("data-testid") ?? null,
      selected: [...document.querySelectorAll('[role="option"][aria-selected="true"]')].map((r) => r.id),
    };
  });
  if (seen.id === null) {
    expect(seen.selected).toEqual([]);
    return null;
  }
  expect(seen).toMatchObject({ option: "option", inside: true, selected: [seen.id] });
  return seen.testId;
}

/** The row "Last opened" of the home page, and the diagrams in it. */
export const lastOpened = (page: Page) => page.getByTestId("home-last-opened");
export const openedKeys = (page: Page) =>
  lastOpened(page)
    .getByRole("link")
    .evaluateAll((links) => links.map((a) => a.getAttribute("data-testid")!.replace("last-opened-", "")));

/** What this browser keeps of the diagrams opened last: the keys of each record, newest first. */
export const remembered = (page: Page): Promise<Record<string, string[]>> =>
  page.evaluate(() =>
    Object.fromEntries(
      Object.keys(localStorage)
        .filter((k) => k.startsWith("dp.recentDiagrams:"))
        .flatMap((k) => {
          try {
            return [[k, (JSON.parse(localStorage.getItem(k)!) as { key: string }[]).map((d) => d.key)]];
          } catch {
            return []; // what a test wrote there
          }
        }),
    ),
  );

/** The diagram that was opened last in any project, as this browser keeps it. It is written once the page knows whose record it is. */
export const newest = (page: Page): Promise<string | null> =>
  page.evaluate(() => {
    const all = Object.keys(localStorage)
      .filter((k) => k.startsWith("dp.recentDiagrams:"))
      .flatMap((k) => JSON.parse(localStorage.getItem(k)!) as { key: string; at: number }[]);
    return all.sort((a, b) => b.at - a.at)[0]?.key ?? null;
  });

export const openHome = async (page: Page) => {
  await page.evaluate(() => (window.location.hash = "#/home"));
  await expect(page.getByTestId("home-page")).toBeVisible();
};

/** The mark of a pinned diagram in the list of diagrams. */
export const mark = (page: Page, key: string) => page.getByTestId(`pinned-${key}`);

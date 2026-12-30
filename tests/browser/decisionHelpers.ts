/** Decisions in the browser tests: one opened by its address, what the server holds of it, and changes that somebody else makes. */

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Locator, Page } from "@playwright/test";
import { expect, type Server } from "./fixtures.js";

export const KEY = "containers-internet-banking-system";

/** The address of a decision, in a version ("main" when left out). */
export const addressOf = (server: Server, id: string, version = "main"): string => `${server.url}#/d/${KEY}?${version === "main" ? "" : `m=${encodeURIComponent(version)}&`}p=decisions/${id}`;

/** Open a decision by its address, and wait until it stands there. */
export async function showDecision(page: Page, server: Server, id: string, version?: string): Promise<void> {
  await page.goto(addressOf(server, id, version));
  await expect(page.getByTestId("decision-record").locator(".dec-num").first()).toHaveText(id);
}

/** A call as the page makes it, for a server without sign-in. */
export async function call(server: Server, method: string, path: string, body?: unknown, version = "main"): Promise<any> {
  const r = await fetch(`${server.url}api${path}`, { method, headers: { "Content-Type": "application/json", "X-DP-Model": version }, body: body === undefined ? undefined : JSON.stringify(body) });
  const json = await r.json();
  expect(r.status, `${method} ${path}: ${JSON.stringify(json).slice(0, 300)}`).toBeLessThan(300);
  return json;
}
export const stored = (server: Server, id: string, version?: string): Promise<any> => call(server, "GET", `/decisions/${id}`, undefined, version);
/** Somebody else changes a decision while the page has it open. */
export const meanwhile = (server: Server, id: string, body: unknown): Promise<any> => call(server, "PUT", `/decisions/${id}`, body);

/** Everything on the document that changes something: pencils, what can be added, the status and its two buttons, Delete or Withdraw, and what can be ticked. */
const changers = (page: Page): Locator =>
  page
    .getByTestId("decision-record")
    .locator(
      '[data-testid^="decision-change-"], [data-testid^="decision-add-"], [data-testid="decision-status"], [data-testid="decision-accept"], [data-testid="decision-reject"], [data-testid="decision-delete"], input:not([disabled]), textarea, select',
    );
/** Nothing on the document to change it with, and a press on its text opens nothing. */
export async function onlyToRead(page: Page): Promise<void> {
  const record = page.getByTestId("decision-record");
  await expect(record).toBeVisible();
  await expect(changers(page)).toHaveCount(0);
  await record.locator(".dec-title").click();
  await record.locator(".dec-part-text").first().click();
  await expect(page.getByTestId("decision-editor")).toHaveCount(0);
}
// ------------------------------------------------------------------ git

/** The server runs in the process of the test: git there, and here, reads none of the person's own settings. Once at the top of a spec. */
export function cleanGit(t: { beforeAll(fn: () => void): void; afterAll(fn: () => void): void }): void {
  const before = new Map<string, string | undefined>();
  let home = "";
  t.beforeAll(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), "dp-e2e-gitconfig-"));
    const env = {
      GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_AUTHOR_NAME: "Ann",
      GIT_AUTHOR_EMAIL: "ann@example.com",
      GIT_COMMITTER_NAME: "Ann",
      GIT_COMMITTER_EMAIL: "ann@example.com",
    };
    for (const [key, value] of Object.entries({ ...env, XDG_CONFIG_HOME: home })) {
      before.set(key, process.env[key]);
      process.env[key] = value;
    }
  });
  t.afterAll(() => {
    for (const [key, value] of before) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    fs.rmSync(home, { recursive: true, force: true });
  });
}
const git = (dir: string, ...args: string[]): string => execFileSync("git", args, { cwd: dir, encoding: "utf-8", stdio: ["ignore", "pipe", "pipe"] }).trim();
/** Commits what stands under `what` in `dir`, which becomes a repository with the first one, and gives the ID of the commit. */
export function commitAll(dir: string, subject: string, what = "architecture"): string {
  if (!fs.existsSync(path.join(dir, ".git"))) git(dir, "init", "-q", "-b", "main", "--template=");
  git(dir, "add", "-A", "--", what);
  git(dir, "commit", "-q", "-m", subject);
  return git(dir, "rev-parse", "HEAD");
}

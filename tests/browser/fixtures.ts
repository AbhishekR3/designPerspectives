/** Browser-test fixtures: a real server on a free port with a fresh demo (or empty) project, and a page on it. */

import fs from "node:fs";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { serve } from "@hono/node-server";
import { test as playwright, expect, type Page } from "@playwright/test";
import { hashPassword, usersPath, writeUsers } from "../../src/core/users.js";
import { BANK_DIR, initProject, staticDir } from "../../src/core/project.js";
import { deleteSticky } from "../../src/core/stickies.js";
import { atomicWrite } from "../../src/core/util.js";
import { dumpWorkspace, readWorkspace } from "../../src/core/workspace.js";
import type { Role } from "../../src/shared/types.js";
import { fakeBackend, type FakeAnswer, type FakeBackend } from "../../src/assistant/fakeBackend.js";
import { createApp } from "../../src/server/app.js";
import { stubOpener, type StubOpener } from "../unit/openerFixture.js";
import { keySource, type KeySource } from "../../src/core/credentials.js";
import { LAYOUT_LIMITS, windowRules } from "../../ui/src/layoutLimits.js";

/** The demo's shipped sticky notes (the model data) and, besides them, the comment thread in `architecture/comments/`. */
const DEMO_STICKIES: [string, string][] = [
  ["containers-internet-banking-system", "st-demo-rate-limits"],
  ["landscape", "st-demo-landscape"],
];

export interface Server {
  url: string;
  root: string;
  /** The fake BMO backend plugged into this server (see the `bmoFake` option), with the requests it received; absent without one. */
  bmo?: FakeBackend;
  /** The key source of the server's credentials: a key folder of its own in a temporary folder (never the home folder). */
  keys: KeySource;
  /** The calls the server made to other services (the stub `fetch`), as `METHOD url`. */
  outgoing: string[];
  /** The stand-in opener (see the `opener` option): each program it was asked to start, recorded and never started; absent without one. */
  opened?: StubOpener["calls"];
}

/** Which project a test starts on: the demo (default) or an empty model. Opt in with `test.use({ project: "empty" })`. */
export type ProjectKind = "demo" | "empty";

export interface TestUser {
  name: string;
  role: Role;
}
/** One user of each role; `testPassword(name)` is the password of each. */
export const ROLE_USERS: TestUser[] = [
  { name: "architect", role: "architect" },
  { name: "engineer", role: "engineer" },
  { name: "viewer", role: "viewer" },
];
export const testPassword = (name: string) => `${name.toLowerCase()}-password`;
/** Fast hashes, so sign-in in a test takes milliseconds (the parameters are stored in each hash). */
const TEST_HASH = { N: 1024, r: 8, p: 1 };

/** Turn sign-in on for `root`: write `.dp/users.json`. */
export function writeTestUsers(root: string, users: TestUser[]): void {
  writeUsers(
    usersPath(root),
    users.map((u) => ({ name: u.name, role: u.role, password: hashPassword(testPassword(u.name), TEST_HASH) })),
  );
}

export interface UsersOption {
  list: TestUser[];
}

/** Canned BMO answers by task id (wrapped like `users`, because Playwright reads an array as a fixture/options pair). */
export interface BmoFakeOption {
  answers: Record<string, FakeAnswer>;
}

/** The status the stub `fetch` of the server answers to every outside call (default 401: a provider refusing the key). Wrapped like `users`. */
export interface OutsideStatusOption {
  status: number;
}

/** `"stub"` plugs in a stand-in opener that records calls and starts nothing (code, never the system's opener); `null` (default): opening is not possible, as in a hub. */
export type OpenerOption = "stub" | null;

/**
 * Playwright's `test` for every spec of the app, also those that start a hub or open an export themselves. The details panel and the Add list start
 * folded for a person who never opened them (CAN-05). Most tests use them right after a diagram opens, so here they start open, as for a person who
 * opened both once: in every page of a test, those of a context that it makes itself too, and again after it cleared the storage. What a page stores
 * stays. `test.use({ newPerson: true })` leaves the browser as it is on a first visit.
 */
export const plain = playwright.extend<{ newPerson: boolean; panelsStartOpen: void }>({
  newPerson: [false, { option: true }],
  panelsStartOpen: [
    async ({ browser, newPerson }, use) => {
      const newContext = browser.newContext.bind(browser);
      // Every context comes from here: the one of the `page` fixture, and those of `browser.newContext()` and `browser.newPage()`.
      browser.newContext = async (options) => {
        const context = await newContext(options);
        if (!newPerson)
          await context.addInitScript(
            (keys) => {
              try {
                for (const k of keys) if (window.localStorage.getItem(k) === null) window.localStorage.setItem(k, "1");
              } catch {
                /* a page with no storage, such as about:blank */
              }
            },
            ["dp.rightOpen", "dp.paletteOpen"], // RIGHT_OPEN_KEY and PALETTE_KEY in ui/src/preferences.ts
          );
        return context;
      };
      await use();
      browser.newContext = newContext;
    },
    { auto: true },
  ],
});

export const test = plain.extend<{
  opener: OpenerOption;
  server: Server;
  project: ProjectKind;
  readOnly: boolean;
  users: UsersOption | null;
  sampleDraft: boolean;
  sampleNotes: boolean;
  sampleRecords: boolean;
  shippedDemo: boolean;
  bmoFake: BmoFakeOption | null;
  outsideStatus: OutsideStatusOption;
  loopbackCalls: boolean;
  localAdmin: boolean;
}>({
  outsideStatus: [{ status: 401 }, { option: true }],
  /** Let the server's calls to 127.0.0.1 through, for a stand-in model server the test runs itself (every other call still ends in the stub). */
  loopbackCalls: [false, { option: true }],
  opener: [null, { option: true }],
  /** Start the server as `dp serve` does on a loopback address with no other host allowed: it may then accept a repository's programs for commits (`AppOptions.localAdmin`). */
  localAdmin: [false, { option: true }],
  project: ["demo", { option: true }],
  /** The demo as people get it (`demo/`), with everything in it, in place of the frozen bank that the other tests are written against (`demo/bmo-eval/bank/`). */
  shippedDemo: [false, { option: true }],
  /** Keep the demo's shipped sample draft (default: left out, so tests start with no drafts). */
  sampleDraft: [false, { option: true }],
  /** Keep the demo's shipped sticky notes and comment thread (default: left out, so tests count their own; kept with `sampleDraft`, which was made from a model that has them). */
  sampleNotes: [false, { option: true }],
  /** Keep the demo's checklist item and reference notes (default: left out, so tests start from an empty checklist and reference folder). */
  sampleRecords: [false, { option: true }],
  readOnly: [false, { option: true }],
  /** Turn sign-in on with these users (null: off). Opt in with `test.use({ users: { list: ROLE_USERS } })`
   *  (wrapped, because Playwright reads an array given to `use` as a fixture/options pair). */
  users: [null, { option: true }],
  /** Plug a fake BMO backend into the server (code, not a request or a setting): `test.use({ bmoFake: { answers: { explain: "text" } } })`. Null: BMO is as the settings say (on, handoff: no LLM). */
  bmoFake: [null, { option: true }],
  server: async ({ project, shippedDemo, readOnly, users, sampleDraft, sampleNotes, sampleRecords, bmoFake, outsideStatus, opener, loopbackCalls, localAdmin }, use, testInfo) => {
    testInfo.skip(staticDir() === null, "UI not built (run `npm ci && npm run build` in ui/)");
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "dp-e2e-"));
    initProject(root, { demo: project === "demo", ...(shippedDemo ? {} : { from: BANK_DIR }) });
    if (!sampleDraft && !shippedDemo) fs.rmSync(path.join(root, "architecture", "drafts"), { recursive: true, force: true });
    if (!sampleRecords && !shippedDemo) for (const sub of ["checklist", "reference"]) fs.rmSync(path.join(root, "architecture", sub), { recursive: true, force: true });
    if (project === "demo" && !sampleNotes && !sampleDraft && !shippedDemo) {
      fs.rmSync(path.join(root, "architecture", "comments"), { recursive: true, force: true });
      const file = path.join(root, "architecture", "workspace.json");
      const ws = readWorkspace(file);
      for (const [key, id] of DEMO_STICKIES) deleteSticky(ws, key, id);
      atomicWrite(file, dumpWorkspace(ws));
    }
    if (users) writeTestUsers(root, users.list);
    const bmo = bmoFake ? fakeBackend(bmoFake.answers) : undefined;
    const keyDir = fs.mkdtempSync(path.join(os.tmpdir(), "dp-e2e-keys-"));
    const keys = keySource({ env: null, dir: path.join(keyDir, "dp") });
    const outgoing: string[] = [];
    // No test reaches a real host: every call the server makes to another service ends here.
    const fetchStub = async (url: string, init: { method?: string }) => {
      outgoing.push(`${init.method ?? "GET"} ${url}`);
      if (loopbackCalls && new URL(url).hostname === "127.0.0.1") return fetch(url, init as RequestInit);
      return { ok: outsideStatus.status >= 200 && outsideStatus.status < 300, status: outsideStatus.status, json: async () => ({}), text: async () => "{}" };
    };
    const stub = opener === "stub" ? stubOpener() : undefined;
    const app = createApp(root, { readOnly, localAdmin, keys, fetch: fetchStub, ...(bmo ? { bmoBackend: bmo } : {}), ...(stub ? { opener: stub } : {}) });
    const srv = await new Promise<ReturnType<typeof serve>>((resolve) => {
      const s = serve({ fetch: app.fetch, port: 0, hostname: "127.0.0.1" }, () => resolve(s));
    });
    const { port } = srv.address() as AddressInfo;
    await use({ url: `http://127.0.0.1:${port}/`, root, keys, outgoing, ...(bmo ? { bmo } : {}), ...(stub ? { opened: stub.calls } : {}) });
    // Browsers keep connections open; without this, close() can wait on them until the test times out.
    (srv as { closeAllConnections?: () => void }).closeAllConnections?.();
    await new Promise((r) => srv.close(r));
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(keyDir, { recursive: true, force: true });
  },
  page: async ({ page, server }, use) => {
    // The app has its own dialogs; a native one (alert, confirm, prompt) is a regression.
    const native: string[] = [];
    page.on("dialog", (d) => {
      native.push(`${d.type()}: ${d.message()}`);
      void d.dismiss();
    });
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    await page.goto(server.url);
    await use(page);
    expect(errors).toEqual([]);
    expect(native).toEqual([]);
  },
});

export { expect };

/** Fill in the sign-in page and wait for the app to open. */
export async function signIn(page: Page, name: string, password = testPassword(name)): Promise<void> {
  await page.getByTestId("sign-in-name").fill(name);
  await page.getByTestId("sign-in-password").fill(password);
  await page.getByTestId("sign-in-submit").click();
  await page.getByTestId("breadcrumb").waitFor();
}

/** An API call as a signed-in user, from the test itself (not from the page): { status, json }. */
export async function callAs(server: Server, name: string, method: string, p: string, opts: { body?: unknown; draft?: string } = {}): Promise<{ status: number; json: any }> {
  const login = await fetch(server.url + "api/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name, password: testPassword(name) }) });
  const cookie = (login.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
  const headers: Record<string, string> = { "Content-Type": "application/json", Cookie: cookie };
  if (opts.draft) headers["X-DP-Model"] = `draft:${opts.draft}`;
  const r = await fetch(server.url + "api" + p, { method, headers, body: opts.body === undefined ? undefined : JSON.stringify(opts.body) });
  return { status: r.status, json: await r.json() };
}

/** A raw file upload as the page sends it (POST /api/attachments: the bytes, `application/octet-stream`, `X-DP-Upload: 1`, the URL-encoded name),
 *  from the test itself: signed in as `name` (null: sign-in is off). Returns { status, json }. */
export async function uploadAs(server: Server, name: string | null, fileName: string, bytes: Uint8Array | string): Promise<{ status: number; json: any }> {
  const headers: Record<string, string> = { "Content-Type": "application/octet-stream", "X-DP-Upload": "1", "X-DP-Name": encodeURIComponent(fileName) };
  if (name) {
    const login = await fetch(server.url + "api/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name, password: testPassword(name) }) });
    headers.Cookie = (login.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
  }
  const r = await fetch(server.url + "api/attachments", { method: "POST", headers, body: typeof bytes === "string" ? new TextEncoder().encode(bytes) : new Uint8Array(bytes) });
  return { status: r.status, json: await r.json() };
}

export async function api(server: Server, p: string): Promise<any> {
  const r = await fetch(server.url + "api" + p);
  return r.json();
}

/** Open a diagram by its key. Waits for the app's own first navigation (the lens's start diagram)
 *  first, so it cannot land after ours and replace it. */
export async function openDiagram(page: Page, key: string): Promise<void> {
  await page.getByTestId("breadcrumb").waitFor();
  await page.waitForFunction(() => /^#\/d\/./.test(window.location.hash));
  await page.evaluate((k) => (window.location.hash = `#/d/${k}`), key);
  await page.waitForFunction((k) => window.location.hash === `#/d/${k}`, key);
  await page.waitForTimeout(1200); // layout and fit-to-view settle
}

export const node = (page: Page, id: string) => page.getByTestId(`node-${id}`);

/** Open the fields of one part of the decision on screen, or add the part where it is empty ("context", "alternatives", "tags", as in `DECISION_PARTS`). */
export async function openPart(page: Page, part: string): Promise<void> {
  await page
    .getByTestId(`decision-change-${part}`)
    .or(page.getByTestId(`decision-add-${part}`))
    .click();
  await expect(page.getByTestId("decision-editor")).toBeVisible();
}
/** Save the part that is open with its button. */
export async function savePart(page: Page): Promise<void> {
  await page.getByTestId("decision-save").click();
  await expect(page.getByTestId("decision-editor")).toHaveCount(0);
}

/** Show a tab of the element panel. It is kept from box to box, so only the first element needs it. */
export async function openTab(page: Page, tab: "details" | "connections" | "appears-in"): Promise<void> {
  await page.getByTestId(`tab-${tab}`).click();
}

/** Click the canvas where no box is: the right edge, mid-height (floating bars and the palette cover the rest). */
export async function clickEmptyCanvas(page: Page): Promise<void> {
  const box = (await page.getByTestId("canvas").boundingBox())!;
  await page.getByTestId("canvas").click({ position: { x: box.width - 15, y: box.height / 2 } });
}

/** On the Import page: open the fold with the manual steps (the scan, the readiness report, "Bring in a level" ...), if it is closed. */
export async function openAdvanced(page: Page): Promise<void> {
  const fold = page.getByTestId("import-advanced");
  await fold.waitFor();
  if ((await fold.getAttribute("open")) === null) await fold.locator(":scope > summary").click();
  await expect(fold).toHaveAttribute("open", "");
}

/** Poll until `check` returns a truthy value (saves are asynchronous); return that value. */
export async function waitUntil<T>(check: () => Promise<T>, timeout = 5000): Promise<NonNullable<T>> {
  const end = Date.now() + timeout;
  for (;;) {
    let value: T | undefined;
    try {
      value = await check();
    } catch {
      value = undefined;
    }
    if (value) return value as NonNullable<T>;
    if (Date.now() > end) throw new Error("condition not met in time");
    await new Promise((r) => setTimeout(r, 100));
  }
}

export async function center(page: Page, testId: string): Promise<{ x: number; y: number }> {
  const b = (await page.getByTestId(testId).boundingBox())!;
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
}

/** Confirm the in-app dialog that is open (Delete, Discard, OK ...); wait until it is gone. */
export async function confirmDialog(page: Page): Promise<void> {
  const dialog = page.getByTestId("dialog");
  await dialog.getByTestId("dialog-confirm").click();
  await expect(dialog).toHaveCount(0);
}

/** Type into the in-app prompt dialog that is open and confirm it. */
export async function fillDialog(page: Page, text: string): Promise<void> {
  await page.getByTestId("dialog-input").fill(text);
  await confirmDialog(page);
}

/** How far the app sticks out of the window, to the right and below (0 and 0: all of it is inside). `#root` cuts off what sticks out, so the document does not show it: it is measured there too. */
export const outsideWindow = (page: Page): Promise<{ x: number; y: number }> =>
  page.evaluate(() => {
    const all = [document.documentElement, document.getElementById("root")!];
    return { x: Math.max(...all.map((e) => e.scrollWidth)) - window.innerWidth, y: Math.max(...all.map((e) => e.scrollHeight)) - window.innerHeight };
  });

/** Resize the window and wait until the window attributes on <html> (data-compact, data-narrow, data-tiny, data-short) agree with the media queries of the limits, so a test never races the change. */
export async function sizeTo(page: Page, width: number, height: number): Promise<void> {
  await page.setViewportSize({ width, height });
  await page.waitForFunction(
    (rules) => rules.every(([attr, query]) => document.documentElement.hasAttribute(attr) === window.matchMedia(query).matches),
    windowRules(LAYOUT_LIMITS).map(([a, q]) => [a, q] as [string, string]),
  );
}

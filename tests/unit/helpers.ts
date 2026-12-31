/** Test fixtures: a demo project in a temporary folder, and an HTTP client for the app (no network). */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, expect } from "vitest";
import { dumpWorkspace, readWorkspace, type Workspace } from "../../src/core/workspace.js";
import { buildIndex } from "../../src/core/modelEdits.js";
import { deleteSticky } from "../../src/core/stickies.js";
import { atomicWrite, stableJson } from "../../src/core/util.js";
import { BANK_DIR, initProject } from "../../src/core/project.js";
import { hashPassword, usersPath, writeUsers, type UserEntry } from "../../src/core/users.js";
import type { Role } from "../../src/shared/types.js";
import { createApp, type AppOptions } from "../../src/server/app.js";
import { writeSettings, type BmoSettings } from "../../src/assistant/settings.js";
import { acceptCommand } from "../../src/assistant/commandAccept.js";

const made: string[] = [];
afterEach(() => {
  // git can still be tidying up in a repository that a test made: a folder that gets a new file while it is emptied is emptied again.
  for (const d of made.splice(0)) fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

export function tmpDir(): string {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "dp-test-"));
  made.push(d);
  return d;
}

/** The sticky notes and comment thread the demo ships (scripts/make-demo.ts). */
const DEMO_STICKIES: [string, string][] = [
  ["containers-internet-banking-system", "st-demo-rate-limits"],
  ["landscape", "st-demo-landscape"],
];

/** Lines of the demo's model that say what passes; with `unlabelled` they say only "Uses". */
const DEMO_LABELLED = [
  "customer-service-staff--mainframe-banking-system",
  "back-office-staff--mainframe-banking-system",
  "atm--mainframe-banking-system",
  "sign-in-controller--security-component",
  "accounts-summary-controller--mainframe-banking-system-facade",
  "reset-password-controller--security-component",
  "reset-password-controller--e-mail-component",
];

/** The element the demo's runbook is attached to (scripts/make-demo.ts; the sketch is attached to the comment thread). */
const DEMO_ATTACHED = "payments-service";

/**
 * A copy of the demo project. The shipped sample draft is left out (tests make their own drafts); `withSampleDraft`
 * keeps it. The shipped sticky notes and comment thread are left out too (tests count their own); `withSampleNotes` keeps them (so does `withSampleDraft`: the draft was made from a model that has them).
 * The shipped checklist item and reference notes are left out (then decision 0006 cites an assumption that is not there); `withSampleRecords` keeps them.
 * The shipped attached files (Wave 16a: the runbook on the Payments Service, the sketch on the comment thread) are left
 * out, with the references to them; `withSampleAttachments` keeps them (so does `withSampleDraft`, made from a model that has them).
 * `unlabelled`: seven lines say "Uses" (every line of the shipped demo has a real label).
 */
export function demoDir(opts: { withSampleDraft?: boolean; withSampleNotes?: boolean; withSampleRecords?: boolean; withSampleAttachments?: boolean; unlabelled?: boolean } = {}): string {
  const d = tmpDir();
  initProject(d, { demo: true, from: BANK_DIR });
  if (!opts.withSampleDraft) fs.rmSync(path.join(d, "architecture", "drafts"), { recursive: true, force: true });
  // The demo's checklist item and reference notes: most tests start from an empty checklist and reference folder.
  if (!opts.withSampleRecords) for (const sub of ["checklist", "reference"]) fs.rmSync(path.join(d, "architecture", sub), { recursive: true, force: true });
  const file = path.join(d, "architecture", "workspace.json");
  const ws = readWorkspace(file);
  if (!opts.withSampleAttachments && !opts.withSampleDraft) {
    fs.rmSync(path.join(d, "architecture", "attachments"), { recursive: true, force: true });
    const el = ws.model.softwareSystems.flatMap((s) => s.containers ?? []).find((c) => c.id === DEMO_ATTACHED);
    if (el?.properties) delete el.properties["dp.attachments"];
    const comments = path.join(d, "architecture", "comments");
    for (const name of fs.existsSync(comments) ? fs.readdirSync(comments) : []) {
      const data = JSON.parse(fs.readFileSync(path.join(comments, name), "utf-8")) as { attachments?: unknown };
      if (data.attachments === undefined) continue;
      delete data.attachments;
      atomicWrite(path.join(comments, name), stableJson(data));
    }
  }
  if (!opts.withSampleNotes && !opts.withSampleDraft) {
    fs.rmSync(path.join(d, "architecture", "comments"), { recursive: true, force: true });
    for (const [key, id] of DEMO_STICKIES) deleteSticky(ws, key, id);
  }
  if (opts.unlabelled) for (const id of DEMO_LABELLED) buildIndex(ws).rel(id).description = "Uses";
  atomicWrite(file, dumpWorkspace(ws));
  return d;
}

/** The demo as people get it (`demo/`), with everything in it, for the few tests that are about it. `demoDir` is the frozen bank. */
export function shippedDemoDir(): string {
  const d = tmpDir();
  initProject(d, { demo: true });
  return d;
}

export function demoWs(dir = demoDir()): Workspace {
  return readWorkspace(path.join(dir, "architecture", "workspace.json"));
}

export interface Res {
  status: number;
  headers: Headers;
  text: string;
  json: () => any;
}

export class Client {
  readonly app: ReturnType<typeof createApp>;
  constructor(
    dir: string,
    opts: AppOptions = {},
    app?: ReturnType<typeof createApp>,
    readonly headers: Record<string, string> = {},
    /** What @hono/node-server passes a request (`from` sets the connection's remote address); absent: a request made in process. */
    readonly env?: object,
  ) {
    this.app = app ?? createApp(dir, opts);
  }

  /** The same server, with requests on another model version (X-DP-Model / X-DP-Compare); keeps the sign-in. */
  at(model: string, compare?: string): Client {
    const h: Record<string, string> = { "X-DP-Model": model };
    if (compare) h["X-DP-Compare"] = compare;
    if (this.headers.Cookie) h.Cookie = this.headers.Cookie;
    return new Client("", {}, this.app, h, this.env);
  }

  /** The same server, signed in as `name` (password: `testPassword(name)` unless given). */
  async as(name: string, password = testPassword(name)): Promise<Client> {
    const r = await this.post("/api/login", { name, password });
    expect(r.status, r.text).toBe(200);
    const m = /(dp_session(?:_\d+)?)=([^;]+)/.exec(r.headers.get("set-cookie") ?? "");
    expect(m?.[2]).toBeTruthy();
    return new Client("", {}, this.app, { ...this.headers, Cookie: `${m![1]}=${m![2]}` }, this.env);
  }

  /** The same server and sign-in, with requests that come from `address`: the remote address of the connection, as
   *  @hono/node-server gives it (`env.incoming.socket.remoteAddress`). A loopback address is a browser on this computer. */
  from(address: string): Client {
    return new Client("", {}, this.app, this.headers, { incoming: { socket: { remoteAddress: address } } });
  }

  /** The same server, sign-in and address, with `name: value` sent on every request too (null leaves one out). */
  header(name: string, value: string | null): Client {
    const h = { ...this.headers };
    if (value === null) delete h[name];
    else h[name] = value;
    return new Client("", {}, this.app, h, this.env);
  }

  async req(method: string, url: string, body?: unknown, query?: Record<string, string>): Promise<Res> {
    const qs = query ? "?" + new URLSearchParams(query).toString() : "";
    const headers: Record<string, string> = { ...this.headers };
    const init: RequestInit = { method, headers };
    if (body !== undefined) {
      init.body = JSON.stringify(body);
      headers["Content-Type"] = "application/json";
    }
    const r = await this.app.request(url + qs, init, this.env);
    const text = await r.text();
    return { status: r.status, headers: r.headers, text, json: () => JSON.parse(text) };
  }

  /** POST /api/attachments as the page sends a file: the raw bytes with Content-Type application/octet-stream, X-DP-Upload: 1
   *  and the URL-encoded name in X-DP-Name. `headers` (any letter case) adds or replaces headers; null leaves one out. */
  async upload(bytes: Uint8Array | string, name: string, headers: Record<string, string | null> = {}): Promise<Res> {
    const h: Record<string, string> = { "content-type": "application/octet-stream", "x-dp-upload": "1", "x-dp-name": encodeURIComponent(name) };
    for (const [k, v] of Object.entries(this.headers)) h[k.toLowerCase()] = v;
    for (const [k, v] of Object.entries(headers)) {
      if (v === null) delete h[k.toLowerCase()];
      else h[k.toLowerCase()] = v;
    }
    const r = await this.app.request("/api/attachments", { method: "POST", headers: h, body: typeof bytes === "string" ? new TextEncoder().encode(bytes) : new Uint8Array(bytes) }, this.env);
    const text = await r.text();
    return { status: r.status, headers: r.headers, text, json: () => JSON.parse(text) };
  }

  get = (url: string, query?: Record<string, string>) => this.req("GET", url, undefined, query);
  post = (url: string, body?: unknown) => this.req("POST", url, body);
  put = (url: string, body?: unknown) => this.req("PUT", url, body);
  patch = (url: string, body?: unknown) => this.req("PATCH", url, body);
  delete = (url: string) => this.req("DELETE", url);
}

/** Cheap hashing for tests (the parameters are stored in each hash, so the server accepts them). */
export const TEST_HASH = { N: 1024, r: 8, p: 1 };
export const testPassword = (name: string) => `${name.toLowerCase()}-password`;

export interface TestUser {
  name: string;
  role: Role;
  password?: string;
}
/** architect, engineer and viewer, each with `testPassword(name)`. */
export const ROLE_USERS: TestUser[] = [
  { name: "architect", role: "architect" },
  { name: "engineer", role: "engineer" },
  { name: "viewer", role: "viewer" },
];

/** Write `<dir>/.dp/users.json` (or `file`). */
export function writeTestUsers(dir: string, users: TestUser[] = ROLE_USERS, file = usersPath(dir)): string {
  const entries: UserEntry[] = users.map((u) => ({ name: u.name, role: u.role, password: hashPassword(u.password ?? testPassword(u.name), TEST_HASH) }));
  writeUsers(file, entries);
  return file;
}

/** `users`: turn sign-in on with these users (true: architect, engineer and viewer) before the app starts. */
export function client(dir = demoDir(), opts: AppOptions & { users?: true | TestUser[] } = {}): Client {
  const { users, ...rest } = opts;
  if (users) writeTestUsers(dir, users === true ? ROLE_USERS : users);
  return new Client(dir, rest);
}

/** Assert 200 and return the JSON body. */
export async function ok(p: Promise<Res>): Promise<any> {
  const r = await p;
  expect(r.status, r.text).toBe(200);
  return r.json();
}

export async function element(c: Client, id: string): Promise<any> {
  return (await ok(c.get("/api/state"))).elements.find((e: any) => e.id === id);
}

/** Write BMO settings as a person on this machine would (`dp bmo set`, the settings page): a command in them is accepted
 *  here too (Wave 25b). `writeSettings` alone is what a cloned folder brings: a command nobody accepted. */
export function writeAcceptedSettings(root: string, input: unknown): BmoSettings {
  const s = writeSettings(root, input);
  if (s.command) acceptCommand(root, s);
  return s;
}

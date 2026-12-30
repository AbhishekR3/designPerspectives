/** Helpers of the tests of the export from the app (Wave 38b): an app that answers this computer alone, its two requests, and a temporary folder that shows what is left. */

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { expect, vi } from "vitest";
import type { AppOptions } from "../../src/server/app.js";
import type { ExportAsk, ExportMade } from "../../src/shared/types.js";
import { client, tmpDir, type Client, type Res, type TestUser } from "./helpers.js";

/** The header that both requests need. */
export const LOCAL = "X-DP-Local";

/** Asks from this computer, with the header. */
export const here = (c: Client): Client => c.from("127.0.0.1").header(LOCAL, "1");

/** The app as `dp serve DIR` makes it (one project, for this computer alone), asked from this computer. */
export const served = (dir: string, opts: AppOptions & { users?: true | TestUser[] } = {}): Client => here(client(dir, { localAdmin: true, ...opts }));

export const sha256 = (b: Uint8Array): string => crypto.createHash("sha256").update(b).digest("hex");

/** Make an export; it has to work. */
export async function made(c: Client, ask: ExportAsk = {}): Promise<ExportMade> {
  const r = await c.post("/api/export", ask);
  expect(r.status, r.text).toBe(200);
  return r.json();
}

/** Ask for the file, with its exact bytes (`Client.post` reads an answer as text). */
export async function fetched(c: Client, hash: string, allow: string[] = []): Promise<{ status: number; headers: Headers; bytes: Buffer }> {
  const headers = { ...c.headers, "Content-Type": "application/json" };
  const r = await c.app.request("/api/export/file", { method: "POST", headers, body: JSON.stringify({ hash, allow }) }, c.env);
  return { status: r.status, headers: r.headers, bytes: Buffer.from(await r.arrayBuffer()) };
}

/** Post, and end the request when `signal` says so. */
export async function postUntil(c: Client, url: string, body: unknown, signal: AbortSignal): Promise<Res> {
  const r = await c.app.request(url, { method: "POST", headers: { ...c.headers, "Content-Type": "application/json" }, body: JSON.stringify(body), signal }, c.env);
  const text = await r.text();
  return { status: r.status, headers: r.headers, text, json: () => JSON.parse(text) };
}

export const detailOf = (r: Res): string => r.json().detail;

/** Give this test a temporary folder of its own (until `vi.unstubAllEnvs`). `left`: what is in it now but for the folders of the tests themselves. An export that is over leaves nothing. */
export function ownTmp(): { dir: string; left: () => string[] } {
  const dir = path.join(tmpDir(), "tmp");
  fs.mkdirSync(dir);
  vi.stubEnv("TMPDIR", dir);
  return { dir, left: () => fs.readdirSync(dir).filter((name) => !name.startsWith("dp-test-")) };
}

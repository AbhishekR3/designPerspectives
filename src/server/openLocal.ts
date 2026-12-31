/**
 * Opening a file on this computer (Wave 16b, SEC-03): the opener `dp serve` passes in, and the checks an open request
 * passes before a program is started. Which files may open, and the path rules, are core/openTypes.ts.
 *
 * Opening is possible only when all of these hold:
 * - `dp serve` started the server for a single project on a loopback address, without --allow-host: only then does it pass
 *   an opener (AppOptions `opener`). A hub, the static export and every other way of building the app pass none;
 * - the platform is macOS (`/usr/bin/open`) or Linux (`xdg-open`);
 * - the request came from this computer (`fromThisMachine`): its connection's remote address is a loopback address, the
 *   Host it was sent to is a loopback name, and it carries no header a proxy adds (Forwarded, X-Forwarded-For, Via, ...);
 * - it carries `X-DP-Open: 1`, which a page on another site cannot send: a custom header needs a preflight, which this
 *   server never answers with CORS headers (requestProtection.ts, as the upload's `X-DP-Upload`).
 * The program is started with an argument list (never a shell), detached, with its output ignored, and not waited for.
 *
 * On macOS a file can carry an app of its own (an "Open with" set on that file, kept in its extended attributes, or a
 * resource fork) or be a Finder alias, which opens what it points to: a real path does not show either. `macInspect` reads
 * the file's extended attributes with /usr/bin/xattr and refuses both; when it cannot check, it refuses.
 */

import { execFile, spawn as nodeSpawn } from "node:child_process";
import path from "node:path";
import type { Context } from "hono";
import { isLoopback } from "../core/hosts.js";
import { ModelError } from "../core/modelEdits.js";

/** The header an open request must carry with the value "1" (see the file's header). */
export const OPEN_HEADER = "X-DP-Open";

export type OpenPlatform = "darwin" | "linux";

/** What `spawn` returns, as far as the opener uses it. */
export interface ChildLike {
  once(event: "spawn", listener: () => void): unknown;
  on(event: "error", listener: (e: Error) => void): unknown;
  unref(): void;
}

/** The spawn options every open uses: no shell, its own process group, no output kept. */
export interface OpenSpawnOptions {
  shell: false;
  detached: true;
  stdio: "ignore";
}

/** node's `spawn` as the opener calls it (tests pass one that records the call). */
export type SpawnLike = (command: string, args: string[], options: OpenSpawnOptions) => ChildLike;

/** How dp starts the program that opens a file on this computer. */
export interface Opener {
  platform: OpenPlatform;
  spawn: SpawnLike;
  /** Why the real file would open in something other than the default app of its type (macOS: an "Open with" or a
   *  resource fork of its own, a Finder alias), or null. Linux: always null. */
  inspect: (real: string) => Promise<string | null>;
}

// ------------------------------------------------------------------ refusals

export const NOT_HERE = "Opening a file works only when dp runs on this computer: use Copy path.";
export const NOT_FROM_HERE = "Opening a file works only from a browser on the computer that runs dp: use Copy path.";
export const NEEDS_HEADER = `Opening a file needs the header ${OPEN_HEADER}: 1, which a page on another site cannot send.`;
export const MAC_OWN_APP =
  'The file carries an app of its own to open with (an "Open with" set on that file, or a resource fork), so dp will not open it: use Copy path, or remove that setting in Finder.';
export const MAC_ALIAS = "The file is a Finder alias or is marked as an application, which can open something else, so dp will not open it: use Copy path.";
export const MAC_CANNOT_CHECK = "dp could not check how macOS would open the file, so it will not open it: use Copy path.";

// ------------------------------------------------------------------ where the request came from

/** The remote address of the request's connection (@hono/node-server's `env.incoming`), or null (a request made in process). */
export function remoteAddressOf(c: Context): string | null {
  const env = c.env as { incoming?: { socket?: { remoteAddress?: unknown } } } | undefined;
  const a = env?.incoming?.socket?.remoteAddress;
  return typeof a === "string" && a ? a : null;
}

/** True for a request made in process (a test, the static export): it came over no connection. One whose connection is closed by now is none of these. */
export const madeInProcess = (c: Context): boolean => (c.env as { incoming?: unknown } | undefined)?.incoming === undefined;

/** Headers a proxy adds when it passes a request on: a request that carries one did not come straight from a browser here. */
const PROXY_HEADERS = ["forwarded", "x-forwarded-for", "x-forwarded-host", "x-forwarded-proto", "x-real-ip", "x-client-ip", "true-client-ip", "cf-connecting-ip", "via"];

/** The host name the request was sent to (the Host header; the URL's host when there is none, as in tests). */
function hostName(c: Context): string | null {
  const host = c.req.header("host") ?? new URL(c.req.url).host;
  try {
    return new URL(`http://${host}`).hostname;
  } catch {
    return null;
  }
}

/** True if the request was sent to a loopback name. Alone this says little: anybody can write a Host header. */
export function sentToLoopback(c: Context): boolean {
  const host = hostName(c);
  return host !== null && isLoopback(host);
}

/** True if the request came from a program on this computer: a loopback remote address and Host, and no proxy header. */
export function fromThisMachine(c: Context): boolean {
  const remote = remoteAddressOf(c);
  if (remote === null || !isLoopback(remote)) return false;
  if (!sentToLoopback(c)) return false;
  return PROXY_HEADERS.every((h) => c.req.header(h) === undefined);
}

/** The same for a request made in process too, which has no connection: that one counts by its Host. */
export const askedHere = (c: Context): boolean => (madeInProcess(c) ? sentToLoopback(c) : fromThisMachine(c));

/** True if this request may open a file on this computer at all: an opener, and the request came from this computer. */
export const canOpenHere = (opener: Opener | null, c: Context): boolean => opener !== null && fromThisMachine(c);

/**
 * True if the app may make an export of its project for this request (routes/export.ts, PRO-18): dp serves this one project to the computer it
 * runs on alone, and the request came from there. The person has to see the whole project too, which is asked elsewhere.
 */
export const canExportHere = (served: { projectId: string | null; localAdmin: boolean }, c: Context): boolean => served.projectId === null && served.localAdmin && fromThisMachine(c);

/** Why an open request is refused before its body is read (403), or null: no opener, not from this computer, no header. */
export function openRefusal(opener: Opener | null, c: Context): string | null {
  if (opener === null) return NOT_HERE;
  if (!fromThisMachine(c)) return NOT_FROM_HERE;
  if (c.req.header(OPEN_HEADER) !== "1") return NEEDS_HEADER;
  return null;
}

// ------------------------------------------------------------------ starting the opener

/** The program and arguments that open `real` (an absolute real path, so never read as an option). `editor`: in the text
 *  editor (macOS `open -t`; Linux has no such choice, so xdg-open opens it in the app for its type). */
export function openCommand(platform: OpenPlatform, real: string, editor = false): [string, string[]] {
  if (!path.isAbsolute(real)) throw new ModelError("dp opens a file only by its absolute path.");
  if (platform === "darwin") return ["/usr/bin/open", editor ? ["-t", real] : [real]];
  return ["xdg-open", [real]];
}

/**
 * Start the opener for `real` and answer once it has started (it is not waited for): an argument list and no shell,
 * detached, its output ignored, unreferenced so it never keeps dp running. An error after the start is caught and dropped.
 */
export function startOpener(opener: Opener, real: string, editor = false): Promise<void> {
  const [command, args] = openCommand(opener.platform, real, editor);
  return new Promise<void>((resolve, reject) => {
    let done = false;
    const finish = (e?: Error) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (e) reject(new ModelError(`dp could not start ${path.basename(command)} to open the file (${(e as NodeJS.ErrnoException).code ?? "error"}).`));
      else resolve();
    };
    // A start that says nothing either way within 5 seconds is taken as started.
    const timer = setTimeout(() => finish(), 5000);
    timer.unref?.();
    let child: ChildLike;
    try {
      child = opener.spawn(command, args, { shell: false, detached: true, stdio: "ignore" });
    } catch (e) {
      finish(e as Error);
      return;
    }
    child.on("error", (e) => finish(e)); // kept after the start too: a later error is never uncaught
    child.once("spawn", () => finish());
    child.unref();
  });
}

// ------------------------------------------------------------------ macOS: what a real path does not show

const XATTR = "/usr/bin/xattr";

function run(file: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(file, args, { encoding: "utf-8", timeout: 5000, maxBuffer: 1024 * 1024, shell: false }, (e, stdout) => (e ? reject(e) : resolve(stdout)));
  });
}

/** Extended attributes that give a file an app of its own: an "Open with" set on the file, or a resource fork (where older
 *  systems kept it). */
const OWN_APP_ATTRS = (name: string): boolean => name.startsWith("com.apple.LaunchServices") || name === "com.apple.ResourceFork";

/** File types (the four letters in a file's Finder information) of aliases and applications. */
const ALIAS_OR_APP_TYPES = new Set(["alis", "fdrp", "fapa", "fapn", "APPL", "APPC", "APPD", "appe", "appc"]);

/** True if a file's Finder information (the com.apple.FinderInfo attribute: type, creator, flags) marks it as an alias
 *  (the kIsAlias flag) or gives it the type of an alias or an application. */
export function finderInfoMarks(info: Buffer): boolean {
  if (info.length < 10) return false;
  return ALIAS_OR_APP_TYPES.has(info.toString("latin1", 0, 4)) || (info.readUInt16BE(8) & 0x8000) !== 0;
}

/** macOS: why the real file would open in something other than the default app of its type (see the file's header). */
export async function macInspect(real: string, exec: (file: string, args: string[]) => Promise<string> = run): Promise<string | null> {
  let names: string[];
  try {
    names = (await exec(XATTR, [real])).split("\n").map((n) => n.trim());
  } catch {
    return MAC_CANNOT_CHECK;
  }
  if (names.some(OWN_APP_ATTRS)) return MAC_OWN_APP;
  if (!names.includes("com.apple.FinderInfo")) return null;
  let hex: string;
  try {
    hex = await exec(XATTR, ["-px", "com.apple.FinderInfo", real]);
  } catch {
    return MAC_CANNOT_CHECK;
  }
  const clean = hex.replace(/\s+/g, "");
  if (!/^(?:[0-9a-fA-F]{2})*$/.test(clean)) return MAC_CANNOT_CHECK;
  return finderInfoMarks(Buffer.from(clean, "hex")) ? MAC_ALIAS : null;
}

/** The opener of this platform (macOS, Linux), or null where dp does not open files. */
export function systemOpener(platform: NodeJS.Platform = process.platform): Opener | null {
  const spawn: SpawnLike = (command, args, options) => nodeSpawn(command, args, options);
  if (platform === "darwin") return { platform: "darwin", spawn, inspect: (real) => macInspect(real) };
  if (platform === "linux") return { platform: "linux", spawn, inspect: async () => null };
  return null;
}

/**
 * Fixtures of the tests that let a coding agent work through a real `dp mcp` (Wave 36): a conversation with that process in raw lines, in each version of the
 * protocol, `dp serve` on a free port beside it, and a stop of `dp mcp` by the system right before one of its writes.
 */

import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { expect, vi } from "vitest";
import { CLIENT, modern, start, type ToolAnswer } from "./mcpFixture.js";
import { tmpDir } from "./helpers.js";

/** The protocol versions that are spoken here: the first one, one that says hello, and the one without a session. */
export const ERAS = ["2024-11-05", "2025-06-18", "2026-07-28"] as const;
export type Era = (typeof ERAS)[number];

/** The version that an answer about a draft gives, as an agent reads it. */
export function versionIn(text: string): string {
  const version = /[Tt]he version of the draft is (?:now )?`?([0-9a-f]+)`?/.exec(text)?.[1] ?? /\bversion\b[^`\n]*`([0-9a-f]+)`/i.exec(text)?.[1];
  expect(version, text).toBeDefined();
  return version!;
}

/** `dp mcp` with these arguments, greeted as an AI app of that time does it. */
export async function talkTo(args: string[], era: Era = "2025-06-18", preload: string[] = []) {
  const s = start(args, preload);
  const isModern = era === "2026-07-28";
  const params = isModern ? modern : (p: object): object => p;
  s.send(isModern ? { id: 1, method: "server/discover", params: params({}) } : { id: 1, method: "initialize", params: { protocolVersion: era, capabilities: {}, clientInfo: CLIENT } });
  const hello = await s.answer(1);
  expect(hello.error).toBeUndefined();
  if (!isModern) {
    expect(hello.result.protocolVersion).toBe(era);
    s.send({ method: "notifications/initialized" });
  }

  // Each message once, however many there are: `messages` of `start` reads all of them again.
  let rest = "";
  const junk: string[] = [];
  const waiting = new Map<number, (m: any) => void>();
  const read = (d: string): void => {
    const lines = (rest + d).split("\n");
    rest = lines.pop() ?? "";
    for (const text of lines) {
      let m: any = null;
      try {
        m = JSON.parse(text);
      } catch {
        // reported below
      }
      if (m?.jsonrpc !== "2.0") junk.push(text);
      waiting.get(m?.id)?.(m);
      waiting.delete(m?.id);
    }
  };
  read(s.said.out);
  s.child.stdout.on("data", (d: Buffer) => read(d.toString("utf-8")));
  let last = 1;
  /** A request, and what came back for it: `result` or `error`. */
  const ask = (method: string, more: object = {}): Promise<any> =>
    new Promise((resolve, reject) => {
      const id = ++last;
      waiting.set(id, resolve);
      void s.ended.then(() => reject(new Error(`dp mcp ended before it answered: ${s.said.err}`)));
      s.send({ id, method, params: params(more) });
    });
  return {
    ...s,
    ask,
    /** What came on standard output that is no message of the protocol. */
    junk: (): string[] => [...junk, ...(rest ? [rest] : [])],
    call: async (name: string, given: object = {}): Promise<ToolAnswer> => {
      const { result, error } = await ask("tools/call", { name, arguments: given });
      if (error) throw new Error(error.message);
      return { text: result.content.map((c: { text: string }) => c.text).join("\n"), isError: result.isError === true };
    },
  };
}
export type Talk = Awaited<ReturnType<typeof talkTo>>;

// ------------------------------------------------------------------ dp serve

const servers = new Set<ChildProcess>();
/** To run after each test that starts one. */
export function endServers(): void {
  for (const c of servers) c.kill("SIGKILL");
  servers.clear();
}

/** A port that nothing listens on now. */
async function freePort(): Promise<number> {
  const s = http.createServer();
  await new Promise<void>((resolve) => s.listen(0, "127.0.0.1", resolve));
  const { port } = s.address() as AddressInfo;
  await new Promise((resolve) => s.close(resolve));
  return port;
}

/** `dp serve` for a folder, once it listens. `api`: a request of the page, in the version it shows. */
export async function serve(dir: string) {
  const port = await freePort();
  const child = spawn(process.execPath, ["--import", "tsx", "src/cli.ts", "serve", dir, "--no-open", "--port", String(port)], { stdio: ["ignore", "pipe", "pipe"], env: process.env });
  servers.add(child);
  let said = "";
  for (const from of [child.stdout, child.stderr]) from.on("data", (d: Buffer) => (said += d.toString("utf-8")));
  await vi.waitFor(() => expect(said).toContain("Ctrl+C to stop"), { timeout: 30_000, interval: 20 });
  return {
    async api(method: string, at: string, body?: object, model = "main"): Promise<{ status: number; body: any }> {
      const r = await fetch(`http://127.0.0.1:${port}${at}`, {
        method,
        headers: { "X-DP-Model": model, ...(body ? { "Content-Type": "application/json" } : {}) },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
      return { status: r.status, body: await r.json() };
    },
  };
}

// ------------------------------------------------------------------ a process that is stopped while it writes

/**
 * A module that is loaded before `dp mcp`. It counts the calls that change something in `dir`, the lock's own ones too, and writes each into `log`. At the
 * call number `at` the process is killed as the system does it: before the call, or, with a text to write, when half of it is there. 0: never.
 */
export function killedAt(dir: string, at: number): { preload: string; calls: () => string[] } {
  const own = tmpDir();
  const [file, log] = [path.join(own, "kill.mjs"), path.join(own, "calls")];
  fs.writeFileSync(log, "");
  fs.writeFileSync(
    file,
    `import fs from "node:fs";
const [dir, log, at] = ${JSON.stringify([fs.realpathSync(dir), log, at])};
const [append, write, close] = [fs.appendFileSync, fs.writeSync, fs.closeSync].map((f) => f.bind(fs));
const open = new Map();
let n = 0;
const inDir = (p) => typeof p === "string" && (p.startsWith(dir + "/") || p.startsWith(${JSON.stringify(dir)} + "/"));
function seen(what, half) {
  n++;
  append(log, what + "\\n");
  if (n !== at) return;
  half?.();
  process.kill(process.pid, "SIGKILL");
  for (;;);
}
const short = (p) => p.slice((p.startsWith(dir) ? dir : ${JSON.stringify(dir)}).length + 1);
const about = (args) => args.filter(inDir).map(short).join(" > ");
for (const name of ["renameSync", "rmSync", "rmdirSync", "unlinkSync", "mkdirSync", "cpSync", "utimesSync", "chmodSync"]) {
  const real = fs[name];
  fs[name] = (...args) => {
    if (args.some(inDir)) seen(name + " " + about(args));
    return real.apply(fs, args);
  };
}
const openSync = fs.openSync;
fs.openSync = (p, flags, ...more) => {
  const writes = inDir(p) && (typeof flags === "string" ? flags !== "r" : (flags & 3) !== 0);
  if (writes) seen("openSync " + about([p]));
  const fd = openSync.call(fs, p, flags, ...more);
  if (writes) open.set(fd, p);
  else open.delete(fd);
  return fd;
};
fs.closeSync = (fd) => {
  open.delete(fd);
  return close(fd);
};
for (const name of ["writeFileSync", "writeSync"]) {
  const real = fs[name];
  fs[name] = (to, data, ...more) => {
    const p = typeof to === "number" ? open.get(to) : to;
    if (inDir(p)) {
      const bytes = Buffer.from(data);
      seen(name + " " + about([p]), () => {
        const fd = typeof to === "number" ? to : openSync.call(fs, p, "w");
        write(fd, bytes, 0, bytes.length >> 1);
      });
    }
    return real.call(fs, to, data, ...more);
  };
}
`,
  );
  return {
    preload: pathToFileURL(file).href,
    calls: () => fs.readFileSync(log, "utf-8").split("\n").slice(0, -1),
  };
}

/** System Testing's log file (Wave 29): off until switched on, one line of six facts for every call that ends, nothing of its content or of a person, and nothing written through a link, a folder or a pipe. */

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import { buildApp } from "../../src/server/app.js";
import { LOG_FILE, LOG_FILE_MAX_BYTES, OLD_LOG_FILE } from "../../src/server/testingLog.js";
import type { TestSession } from "../../src/server/testSession.js";
import type { TestingState } from "../../src/shared/types.js";
import { Client, demoDir, ok, ROLE_USERS, tmpDir, writeTestUsers } from "./helpers.js";
import { startStandIn } from "./standInService.js";

const PAY = "single-page-application--payments-controller";
const KEYS = ["time", "method", "path", "status", "relationship", "durationMs"];

const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const f of cleanup.splice(0).reverse()) await f();
});

async function setup(opts: { users?: boolean } = {}) {
  const target = await startStandIn();
  cleanup.push(() => target.close());
  const dir = demoDir();
  await ok(new Client(dir, {}, buildApp(dir).app).patch("/api/elements/payments-service", { runUrl: target.url }));
  if (opts.users) writeTestUsers(dir, ROLE_USERS);
  const built = buildApp(dir);
  const session = built.ctx.testing;
  cleanup.push(() => session.close());
  // As a testing page does: without it a call that arrives before the first look is not paused.
  session.state();
  const base = (await session.openPoint(PAY)).url!;
  const dp = path.join(dir, ".dp");
  return { dir, dp, file: path.join(dp, LOG_FILE), old: path.join(dp, OLD_LOG_FILE), target, session, base, c: new Client(dir, {}, built.app) };
}

const post = async (base: string, pathname: string, body: unknown, headers: Record<string, string> = {}) => {
  const r = await fetch(base + pathname, { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: typeof body === "string" ? body : JSON.stringify(body) });
  await r.arrayBuffer();
  return r.status;
};
const lines = (file: string): Record<string, unknown>[] =>
  fs
    .readFileSync(file, "utf-8")
    .split("\n")
    .filter(Boolean)
    .map((l) => JSON.parse(l) as Record<string, unknown>);

async function until(session: TestSession, done: (s: TestingState) => boolean): Promise<TestingState> {
  const end = Date.now() + 5000;
  for (;;) {
    const s = session.state();
    if (done(s)) return s;
    if (Date.now() > end) throw new Error("the state never got there");
    await new Promise((r) => setTimeout(r, 5));
  }
}
const paused = async (session: TestSession) => (await until(session, (s) => s.held.length > 0)).held[0]!;
const bp = { id: "b1", on: { type: "relationship", id: PAY } };

describe("the log file", () => {
  test("is not made by starting dP, also when it is switched on and no call comes", async () => {
    const dir = demoDir();
    const file = path.join(dir, ".dp", LOG_FILE);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(path.join(dir, ".dp", "testing.json"), '{"options": {"logFile": true}}');
    for (let start = 0; start < 2; start++) {
      const session = buildApp(dir).ctx.testing;
      cleanup.push(() => session.close());
      expect(session.state().options.logFile).toBe(true);
      await session.close();
      expect(fs.existsSync(file)).toBe(false);
    }
  });

  test("holds the six facts of a call and nothing of its content, its note or the people who handled it", async () => {
    const { c, file, session, base } = await setup({ users: true });
    const engineer = await c.as("engineer");
    await ok(engineer.put("/api/testing/options", { logFile: true }));
    await ok(engineer.put("/api/testing/breakpoints", { breakpoints: [bp] }));
    const first = post(base, "/api/payments?token=Zq9query", { note: "Zq9body" }, { "X-Trace-Me": "Zq9header", Authorization: "Bearer Zq9auth" });
    await ok(engineer.post(`/api/testing/calls/${await paused(session)}/release`, { do: "continue", request: { path: "/api/other?password=Zq9edited", body: '{"note":"Zq9new"}' } }));
    await first;
    (session as unknown as { options: { holdSeconds: number } }).options.holdSeconds = 0.05;
    await post(base, "/api/payments#frag?x=Zq9query", { note: "Zq9body" });
    await until(session, (s) => s.calls.every((x) => x.state === "done"));
    expect(session.state().calls[1]!.note).toMatch(/released automatically/);
    const all = lines(file);
    expect(all.map((l) => Object.keys(l))).toEqual([KEYS, KEYS]);
    expect(all[0]).toMatchObject({ method: "POST", path: "/api/other", status: 200, relationship: PAY });
    expect(fs.readFileSync(file, "utf-8")).not.toMatch(/Zq9|engineer|released|Bearer|token|password|\?/);
  });

  test("has one line for every way a call can end, a WebSocket upgrade included", async () => {
    const { file, session, base, target } = await setup();
    session.setOptions({ logFile: true });
    await post(base, "/api/payments", {});
    session.resend("c1", undefined);
    await until(session, (s) => s.calls.at(-1)!.state === "done");
    session.setBreakpoints([bp]);
    const dropped = post(base, "/api/payments", {}).catch(() => 0);
    session.release(await paused(session), { do: "drop" });
    await dropped;
    const answered = post(base, "/api/payments", {});
    session.release(await paused(session), { do: "reply", status: 418 });
    await answered;
    session.setBreakpoints([]);
    await post(base, "/api/payments", "x".repeat(1_100_000));
    const port = Number(new URL(base).port);
    await new Promise<void>((resolve) => {
      const s = net.connect(port, "127.0.0.1", () => s.write(`GET /socket?key=1 HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n`));
      s.on("data", () => s.end());
      s.on("close", () => resolve());
      s.on("error", () => resolve());
    });
    await target.close();
    await post(base, "/api/payments", {});
    const calls = (await until(session, (s) => s.calls.length === 7 && s.calls.every((x) => x.durationMs !== null))).calls;
    expect(calls.map((x) => x.state)).toEqual(["done", "done", "dropped", "replied", "passed", "passed", "failed"]);
    expect(lines(file).map((l) => [l.method, l.path, l.status])).toEqual(calls.map((x) => [x.method, x.path.split("?")[0], x.status]));
    expect(lines(file)).toHaveLength(7);
  });

  test("a file that others could read is closed to them by the next line, and one old file is kept", async () => {
    const { dp, file, old, session, base } = await setup();
    session.setOptions({ logFile: true });
    fs.writeFileSync(file, '{"old":1}\n');
    fs.chmodSync(file, 0o644);
    await post(base, "/api/payments", {});
    expect(fs.statSync(file).mode & 0o777).toBe(0o600);
    expect(lines(file)).toHaveLength(2);
    for (const fill of ["a", "b"]) {
      fs.writeFileSync(file, fill.repeat(LOG_FILE_MAX_BYTES));
      await post(base, "/api/payments", {});
      expect(lines(file)).toHaveLength(1);
      expect(fs.readFileSync(old, "utf-8")[0]).toBe(fill);
    }
    expect(fs.readdirSync(dp).filter((n) => n.startsWith("testing-log"))).toEqual([OLD_LOG_FILE, LOG_FILE].sort());
  });

  test("writes nothing through .dp as a link out of the project, and the call goes on", async () => {
    const { dp, session, base } = await setup();
    session.setOptions({ logFile: true });
    const outside = path.join(tmpDir(), "elsewhere");
    fs.renameSync(dp, outside);
    fs.symlinkSync(outside, dp);
    expect(await post(base, "/api/payments", {})).toBe(200);
    expect(fs.existsSync(path.join(outside, LOG_FILE))).toBe(false);
    expect(session.state().logProblem).toBe("The log file is not written: .dp is not a plain folder.");
  });

  test("says so when a folder or a pipe stands under its name or the old one's, and forgets it when switched off", async () => {
    const { file, old, session, base } = await setup();
    session.setOptions({ logFile: true });
    const problem = async () => {
      expect(await post(base, "/api/payments", {})).toBe(200);
      return session.state().logProblem;
    };
    const notPlain = (name: string) => `The log file is not written: .dp/${name} is not a plain file.`;

    fs.mkdirSync(file);
    expect(await problem()).toBe(notPlain(LOG_FILE));
    fs.rmdirSync(file);

    execFileSync("mkfifo", [file]);
    expect(await problem()).toBe(notPlain(LOG_FILE)); // nobody reads it
    const reader = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NONBLOCK);
    expect(await problem()).toBe(notPlain(LOG_FILE));
    fs.closeSync(reader);
    fs.rmSync(file);

    fs.writeFileSync(file, "x".repeat(LOG_FILE_MAX_BYTES));
    fs.mkdirSync(old);
    expect(await problem()).toBe(notPlain(OLD_LOG_FILE));
    expect(fs.statSync(file).size).toBe(LOG_FILE_MAX_BYTES);

    session.setOptions({ logFile: false });
    expect(session.state()).not.toHaveProperty("logProblem");
    session.setOptions({ logFile: true });
    expect(session.state()).not.toHaveProperty("logProblem");
  });
});

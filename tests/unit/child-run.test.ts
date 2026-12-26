/** The shared process runner (Wave 17a, moved from BMO's command backend): output caps, a signal, a helper that keeps the pipes open, a stop before the start, and both ways of ending. */

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { runChild, type ChildCall } from "../../src/core/childRun.js";
import { tmpDir } from "./helpers.js";

const sh = (script: string, over: Partial<ChildCall> = {}) =>
  runChild({
    argv: ["/bin/sh", "-c", script],
    cwd: tmpDir(),
    env: { PATH: "/usr/bin:/bin" },
    stdin: "",
    timeoutMs: 10_000,
    maxStdoutBytes: 1000,
    stderr: { bytes: 8, keep: "end" },
    ending: "kill",
    ...over,
  });
const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
const gone = (file: string) => vi.waitFor(() => expect(alive(Number(fs.readFileSync(file, "utf-8")))).toBe(false), { timeout: 3000 });
const handlers = () => ["exit", "SIGINT", "SIGTERM", "SIGHUP"].map((e) => process.listenerCount(e));

describe("runChild", () => {
  it("gives the output and the exit of a program, and removes its handlers afterwards", async () => {
    const before = handlers();
    expect(await sh("cat; echo err >&2", { stdin: "in" })).toEqual({ ok: true, stdout: Buffer.from("in"), stderr: Buffer.from("err\n") });
    expect(await sh("echo out; exit 3")).toMatchObject({ ok: false, why: "exit", code: 3, signal: null, stdout: Buffer.from("out\n") });
    expect(handlers()).toEqual(before);
  });

  it("says which signal ended a program", async () => {
    expect(await sh("kill -KILL $$")).toMatchObject({ ok: false, why: "exit", code: null, signal: "SIGKILL" });
  });

  it("keeps the start or the end of standard error, as asked", async () => {
    const script = "printf 'aaaaaaaaaaaaaaaaaaaabbbbbbbbbbbbbbbbbbbb' >&2";
    expect((await sh(script)) as { stderr: Buffer }).toMatchObject({ stderr: Buffer.from("bbbbbbbb") });
    expect((await sh(script, { stderr: { bytes: 8, keep: "start" } })) as { stderr: Buffer }).toMatchObject({ stderr: Buffer.from("aaaaaaaa") });
  });

  it.each(["kill", "gentle"] as const)("ends a program that prints too much (%s), and what it started", async (ending) => {
    const file = path.join(tmpDir(), "pid");
    const out = await sh(`sleep 60 & echo $! > '${file}'; while :; do echo 0123456789012345678901234567890123456789; done`, { ending });
    expect(out).toMatchObject({ ok: false, why: "too-large" });
    expect((out as { stdout: Buffer }).stdout.length).toBeLessThanOrEqual(1000);
    await gone(file);
  });

  it.each(["kill", "gentle"] as const)("ends when the program exits although a helper keeps the pipes open (%s), and ends the helper", async (ending) => {
    const file = path.join(tmpDir(), "pid");
    const began = Date.now();
    const out = await sh(`sleep 60 & echo $! > '${file}'; echo done`, { ending });
    expect(out).toMatchObject({ ok: true, stdout: Buffer.from("done\n") });
    expect(Date.now() - began).toBeLessThan(5000);
    await gone(file);
  });

  it("a signal that was aborted before the start: cancelled, and nothing is left", async () => {
    const before = handlers();
    expect(await sh("sleep 60", { signal: AbortSignal.abort(), ending: "gentle" })).toMatchObject({ ok: false, why: "cancelled" });
    expect(handlers()).toEqual(before);
  });

  it("says why a program did not start", async () => {
    expect(await sh("", { argv: ["/no/such/program"] })).toEqual({ ok: false, why: "start", errno: "ENOENT" });
    expect(await sh("", { cwd: "/no/such/folder" })).toEqual({ ok: false, why: "start", errno: "ENOENT" });
  });

  it("a program that does not read a large input is no error", async () => {
    expect(await sh("exit 0", { stdin: "x".repeat(4 * 1024 * 1024) })).toMatchObject({ ok: true });
  });
});

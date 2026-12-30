/** Nothing is left of an export that was made in the app (Wave 38b): no folder in the temporary folder and no process, after a download, a failure of each kind, a request that is ended before, during or after the making, the next export and the ten minutes. */

import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ChildCall, ChildOutcome, SpawnFn } from "../../src/core/childRun.js";
import { KEEP_MS } from "../../src/server/routes/export.js";
import { gitCommit, smallProject } from "./exportFixture.js";
import { detailOf, fetched, made, ownTmp, postUntil, served } from "./exportPageFixture.js";

type Go = (more?: Partial<ChildCall>) => Promise<ChildOutcome>;
/** Stands where the process that makes the page is started: `go` starts it. */
const run = vi.hoisted(() => ({ times: 0, around: null as null | ((go: Go, call: ChildCall) => Promise<ChildOutcome>) }));
vi.mock("../../src/core/childRun.js", async (original) => {
  const real = await original<typeof import("../../src/core/childRun.js")>();
  const runChild = (call: ChildCall): Promise<ChildOutcome> => {
    run.times += 1;
    const go: Go = (more = {}) => real.runChild({ ...call, ...more });
    return run.around ? run.around(go, call) : go();
  };
  return { ...real, runChild };
});

let tmp: ReturnType<typeof ownTmp>;
beforeEach(() => {
  Object.assign(run, { times: 0, around: null });
  tmp = ownTmp();
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

const CANCELLED = "The export was ended before it was ready.";
const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
const handlers = (): number[] => ["exit", "SIGINT", "SIGTERM", "SIGHUP"].map((e) => process.listenerCount(e));

describe("nothing is left of an export", () => {
  it("while it waits there is one folder, and after the download none; dp waits for no end any more then", async () => {
    const { dir } = await smallProject();
    const c = served(dir);
    const before = handlers();
    const { hash } = await made(c);
    expect(tmp.left()).toEqual([expect.stringMatching(/^dp-export-page-/)]);
    expect(handlers()).toEqual(before.map((n) => n + 1));
    expect((await fetched(c, hash)).status).toBe(200);
    expect(tmp.left()).toEqual([]);
    expect(handlers()).toEqual(before);
  });

  it("the next export takes the one that waits away", async () => {
    const { dir } = await smallProject();
    const c = served(dir);
    const first = await made(c);
    const [folder] = tmp.left();
    const second = await made(c, { date: "2026-12-17" });
    expect(tmp.left()).toHaveLength(1);
    expect(tmp.left()).not.toEqual([folder]);
    expect((await fetched(c, first.hash)).status).toBe(404);
    expect((await fetched(c, second.hash)).status).toBe(200);
    expect(tmp.left()).toEqual([]);
  });

  const none = { stdout: Buffer.alloc(0), stderr: Buffer.alloc(0) };
  it.each<[what: string, outcome: ChildOutcome]>([
    ["does not start", { ok: false, why: "start", errno: "ENOENT" }],
    ["ends with an error", { ok: false, why: "exit", code: 1, signal: null, ...none }],
    ["is ended by a signal", { ok: false, why: "exit", code: null, signal: "SIGKILL", ...none }],
    ["takes too long", { ok: false, why: "timeout", ...none }],
    ["answers too much", { ok: false, why: "too-large", ...none }],
    ["gives no answer", { ok: true, ...none }],
    ["gives half an answer", { ok: true, ...none, stdout: Buffer.from('{"ok":tr') }],
    ["says that the disk is full", { ok: true, ...none, stdout: Buffer.from('{"ok":false,"why":"no-room","detail":"ENOSPC"}') }],
  ])("nor when the process %s", async (_what, outcome) => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { dir } = await smallProject();
    run.around = (_go, call) => {
      fs.writeFileSync(path.join(call.cwd, "tmp", "half"), "half a page");
      return Promise.resolve(outcome);
    };
    const c = served(dir);
    const before = handlers();
    // Asked twice: an export that failed does not count as one that is being made.
    for (const time of [1, 2]) {
      const r = await c.post("/api/export", {});
      expect(r.status, r.text).toBeGreaterThanOrEqual(422);
      expect(run.times).toBe(time);
      expect(tmp.left()).toEqual([]);
      expect(handlers()).toEqual(before);
    }
  });

  it("nor of a version without a model, which only the process finds out, nor when dp cannot make the folder", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { dir } = await smallProject();
    fs.renameSync(path.join(dir, "architecture"), path.join(dir, "kept"));
    fs.mkdirSync(path.join(dir, "architecture"));
    fs.writeFileSync(path.join(dir, "architecture", "notes.txt"), "No model yet");
    gitCommit(dir, "Before the model", "2026-11-05T10:00:00Z");
    fs.rmSync(path.join(dir, "architecture"), { recursive: true });
    fs.renameSync(path.join(dir, "kept"), path.join(dir, "architecture"));
    const c = served(dir);
    const r = await c.post("/api/export", { version: "ref:HEAD" });
    expect([r.status, detailOf(r)]).toEqual([422, "This version has no model, so there is nothing to export."]);
    expect(run.times).toBe(1);
    expect(tmp.left()).toEqual([]);

    vi.stubEnv("TMPDIR", path.join(tmp.dir, "not-there"));
    expect((await c.post("/api/export", {})).status).toBe(500);
    expect(tmp.left()).toEqual([]);
  });
});

describe("the page that asked goes away", () => {
  it("before the making starts: nothing is started", async () => {
    const { dir } = await smallProject();
    const c = served(dir);
    const r = await postUntil(c, "/api/export", {}, AbortSignal.abort());
    expect([r.status, detailOf(r)]).toEqual([409, CANCELLED]);
    expect(run.times).toBe(0);
    expect(tmp.left()).toEqual([]);
  });

  it("while it is made: the process is ended with it, and the next export can be made at once", async () => {
    const { dir } = await smallProject();
    const c = served(dir);
    const gone = new AbortController();
    let child: ChildProcess | null = null;
    const started: SpawnFn = (command, args, options) => (child = spawn(command, args, options));
    // The process is there as soon as `go` returns, and nothing waited in between.
    run.around = (go) => {
      const out = go({ spawn: started });
      gone.abort();
      return out;
    };
    const r = await postUntil(c, "/api/export", {}, gone.signal);
    expect([r.status, detailOf(r)]).toEqual([409, CANCELLED]);
    expect(run.times).toBe(1);
    expect(child!.pid).toBeGreaterThan(0);
    expect(child!.signalCode).toBe("SIGKILL");
    expect(alive(child!.pid!)).toBe(false);
    expect(tmp.left()).toEqual([]);
    run.around = null;
    await made(c);
  });

  it("when the page is ready and nobody was told of it yet: it is not kept", async () => {
    const { dir } = await smallProject();
    const c = served(dir);
    const gone = new AbortController();
    run.around = async (go) => {
      const out = await go();
      gone.abort();
      return out;
    };
    expect((await postUntil(c, "/api/export", {}, gone.signal)).status).toBe(409);
    expect(tmp.left()).toEqual([]);
  });

  it("while the answer is on its way: the page goes too; the end of an older request does not touch a newer page", async () => {
    const { dir } = await smallProject();
    const c = served(dir);
    const [first, second] = [new AbortController(), new AbortController()];
    const old = await postUntil(c, "/api/export", {}, first.signal);
    expect(old.status).toBe(200);
    const now = await postUntil(c, "/api/export", { date: "2026-12-17" }, second.signal);
    first.abort();
    expect(tmp.left()).toHaveLength(1);
    second.abort();
    expect(tmp.left()).toEqual([]);
    expect((await fetched(c, now.json().hash)).status).toBe(404);
  });
});

describe("one export at a time", () => {
  it("a second request while one is made is told so, and the first goes on; dp answers other requests meanwhile", async () => {
    const { dir } = await smallProject();
    const c = served(dir);
    let [begun, goOn] = [() => {}, () => {}];
    const started = new Promise<void>((resolve) => (begun = resolve));
    const held = new Promise<void>((resolve) => (goOn = resolve));
    run.around = async (go) => {
      begun();
      await held;
      return go();
    };
    const first = made(c);
    await started;
    const second = await c.post("/api/export", { date: "2026-12-17" });
    expect([second.status, detailOf(second)]).toEqual([409, "dp is making an export at the moment, and makes one at a time. Try again when that one is ready."]);
    expect((await c.get("/api/state")).status).toBe(200);
    expect(run.times).toBe(1);
    goOn();
    const { hash, name } = await first;
    expect(name).not.toContain("2026-12-17");
    expect((await fetched(c, hash)).status).toBe(200);
  });
});

describe("ten minutes", () => {
  it("after them the page is gone by itself, and a download just before still works", async () => {
    const { dir } = await smallProject();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const c = served(dir);
    const first = await made(c);
    vi.advanceTimersByTime(KEEP_MS - 1);
    expect((await fetched(c, first.hash)).status).toBe(200);
    const second = await made(c);
    vi.advanceTimersByTime(KEEP_MS - 1);
    expect(tmp.left()).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(tmp.left()).toEqual([]);
    expect((await fetched(c, second.hash)).status).toBe(404);
  });

  it("count by the clock too, because a timer stands still while the computer sleeps", async () => {
    const { dir } = await smallProject();
    let clock = Date.parse("2026-12-29T10:00:00Z");
    const c = served(dir, { now: () => clock });
    const first = await made(c);
    clock += KEEP_MS;
    expect((await fetched(c, first.hash)).status).toBe(200);
    const second = await made(c);
    clock += KEEP_MS + 1;
    expect(tmp.left()).toHaveLength(1);
    expect((await fetched(c, second.hash)).status).toBe(404);
    expect(tmp.left()).toEqual([]);
  });

  it("are ten minutes, as the sentences say", () => {
    expect(KEEP_MS).toBe(600_000);
  });
});

/** Nothing is left of an export that was made in the app (Wave 38b): no folder in the temporary folder and no process, after a download, a failure of each kind, a request that is ended before, during or after the making, a new one right after Cancel, the next export and the ten minutes. */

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
const BUSY = "dP is making an export at the moment, and makes one at a time. Try again when that one is ready.";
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
  it("while it waits there is one folder, and after the download none; dP waits for no end any more then", async () => {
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

  it("nor of a version without a model, which only the process finds out, nor when dP cannot make the folder", async () => {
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
  it("a second request while one is made is told so, and the first goes on; dP answers other requests meanwhile", async () => {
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
    expect([second.status, detailOf(second)]).toEqual([409, BUSY]);
    expect((await c.get("/api/state")).status).toBe(200);
    expect(run.times).toBe(1);
    goOn();
    const { hash, name } = await first;
    expect(name).not.toContain("2026-12-17");
    expect((await fetched(c, hash)).status).toBe(200);
  });
});

describe("Cancel, and a new one at once", () => {
  /** The processes that were started. One that is held stands still, so that it is over only when dp ends it. */
  interface Held {
    pids: number[];
    /** By which signal each ended; null: by itself. */
    ended: (NodeJS.Signals | null)[];
    /** The most processes that ran at one time. */
    most: number;
    /** Waits until there are so many. */
    started: (n: number) => Promise<void>;
    /** Let the one that was started as the `n`th go on. */
    goOn: (n: number) => void;
  }
  /** Hold the first `n` processes. */
  function hold(n: number): Held {
    const held: Held = {
      pids: [],
      ended: [],
      most: 0,
      started: (count) => vi.waitFor(() => expect(held.pids.length).toBeGreaterThanOrEqual(count), { timeout: 10_000, interval: 5 }),
      goOn: (nth) => void process.kill(held.pids[nth - 1]!, "SIGCONT"),
    };
    let now = 0;
    run.around = async (go) => {
      const mine = held.pids.length;
      let child!: ChildProcess;
      held.most = Math.max(held.most, ++now);
      const out = go({ spawn: (command, args, options) => (child = spawn(command, args, options)) });
      held.pids.push(child.pid!);
      if (mine < n) child.kill("SIGSTOP");
      try {
        return await out;
      } finally {
        held.ended[mine] = child.signalCode;
        now--;
      }
    };
    return held;
  }
  const soon = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));

  it("the new request can be here before dP hears that the person left the old one: it waits, and the page is made", async () => {
    const { dir } = await smallProject();
    const c = served(dir);
    const before = handlers();
    const held = hold(1);
    const gone = new AbortController();
    const old = postUntil(c, "/api/export", {}, gone.signal);
    await held.started(1);
    const next = made(c, { date: "2026-12-17" });
    await soon(100);
    expect(run.times).toBe(1);
    gone.abort();
    expect([(await old).status, detailOf(await old)]).toEqual([409, CANCELLED]);
    const { hash, name } = await next;
    expect(name).toContain("2026-12-17");
    expect([run.times, held.most, held.ended]).toEqual([2, 1, ["SIGKILL", null]]);
    expect(held.pids.filter(alive)).toEqual([]);
    expect(tmp.left()).toHaveLength(1);
    expect((await fetched(c, hash)).status).toBe(200);
    expect([tmp.left(), handlers()]).toEqual([[], before]);
  });

  it("several times in a row: each takes the place of the one before, one at a time, and only the last is there", async () => {
    const { dir } = await smallProject();
    const c = served(dir);
    const before = handlers();
    const held = hold(4);
    const told: Promise<number>[] = [];
    let gone = new AbortController();
    told.push(postUntil(c, "/api/export", {}, gone.signal).then((r) => r.status));
    // Which of the two dp hears first changes: that the person left the old one, or that there is a new one.
    for (const n of [1, 2, 3, 4]) {
      await held.started(n);
      const was = gone;
      gone = new AbortController();
      if (n % 2) was.abort();
      told.push(postUntil(c, "/api/export", { date: `2026-12-0${n}` }, gone.signal).then((r) => r.status));
      await soon(20);
      was.abort();
    }
    expect(await Promise.all(told)).toEqual([409, 409, 409, 409, 200]);
    expect([run.times, held.most, held.ended]).toEqual([5, 1, ["SIGKILL", "SIGKILL", "SIGKILL", "SIGKILL", null]]);
    expect(held.pids.filter(alive)).toEqual([]);
    expect(tmp.left()).toHaveLength(1);
    gone.abort(); // its answer was not used: the page goes too
    expect([tmp.left(), handlers()]).toEqual([[], before]);
  });

  it("two that wait for the same end: one of them is made, and the other is told that dP makes one at a time", async () => {
    const { dir } = await smallProject();
    const c = served(dir);
    const held = hold(2);
    const gone = new AbortController();
    const old = postUntil(c, "/api/export", {}, gone.signal);
    await held.started(1);
    const both = [1, 2].map((n) => c.post("/api/export", { date: `2026-12-0${n}` }));
    await soon(50);
    gone.abort();
    await old;
    const refused = await Promise.race(both);
    expect([refused.status, detailOf(refused)]).toEqual([409, BUSY]);
    await held.started(2);
    held.goOn(2);
    expect((await Promise.all(both)).map((r) => r.status).sort()).toEqual([200, 409]);
    expect([run.times, held.most]).toEqual([2, 1]);
    expect(tmp.left()).toHaveLength(1);
  });

  it("two people who both wait for their own page: the second is refused after a moment, and the first gets the whole of it", async () => {
    const { dir } = await smallProject();
    const c = served(dir);
    const held = hold(1);
    const one = made(c, { date: "2026-12-01" });
    await held.started(1);
    const other = await c.post("/api/export", { date: "2026-12-02" });
    expect([other.status, detailOf(other)]).toEqual([409, BUSY]);
    held.goOn(1);
    const { hash, name } = await one;
    expect(name).toContain("2026-12-01");
    expect([run.times, held.ended]).toEqual([1, [null]]);
    expect((await fetched(c, hash)).status).toBe(200);
    expect(tmp.left()).toEqual([]);
  });

  it("the first one ends by itself while the second waits: the second is not refused, and is made", async () => {
    const { dir } = await smallProject();
    const c = served(dir);
    let [ready, end] = [() => {}, () => {}];
    const nearlyDone = new Promise<void>((resolve) => (ready = resolve));
    const over = new Promise<void>((resolve) => (end = resolve));
    run.around = async (go) => {
      const out = await go();
      ready();
      await over;
      return out;
    };
    const first = made(c, { date: "2026-12-01" });
    await nearlyDone;
    const second = c.post("/api/export", { date: "2026-12-02" });
    await soon(50);
    expect(run.times).toBe(1);
    end();
    const [one, two] = [await first, await second];
    expect(two.status, two.text).toBe(200);
    expect(two.json().name).toContain("2026-12-02");
    expect(run.times).toBe(2);
    // The newer page takes the place of the older one, as always.
    expect(tmp.left()).toHaveLength(1);
    expect((await fetched(c, one.hash)).status).toBe(404);
    expect((await fetched(c, two.json().hash)).status).toBe(200);
  });

  it("a person who goes away while the request waits gets none made, also when the way is free then", async () => {
    const { dir } = await smallProject();
    const c = served(dir);
    const before = handlers();
    const held = hold(9);
    const [first, second] = [new AbortController(), new AbortController()];
    const old = postUntil(c, "/api/export", {}, first.signal);
    await held.started(1);
    const waiting = postUntil(c, "/api/export", {}, second.signal);
    await soon(50);
    second.abort();
    first.abort();
    for (const r of [await old, await waiting]) expect([r.status, detailOf(r)]).toEqual([409, CANCELLED]);
    expect([run.times, held.pids.filter(alive), tmp.left(), handlers()]).toEqual([1, [], [], before]);
    // And it does not stand in the way of the next one.
    run.around = null;
    await made(c);
  });

  it("one that was told to end and does not: the next one is not held up for ever, and works once the end is there", async () => {
    const { dir } = await smallProject();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const c = served(dir);
    let [begun, end] = [() => {}, () => {}];
    const started = new Promise<void>((resolve) => (begun = resolve));
    const over = new Promise<void>((resolve) => (end = resolve));
    run.around = async () => {
      begun();
      await over;
      return { ok: false, why: "cancelled", stdout: Buffer.alloc(0), stderr: Buffer.alloc(0) };
    };
    const gone = new AbortController();
    const old = postUntil(c, "/api/export", {}, gone.signal);
    await started;
    gone.abort();
    const next = c.post("/api/export", {});
    await vi.advanceTimersByTimeAsync(60_000);
    expect([(await next).status, detailOf(await next)]).toEqual([409, BUSY]);
    end();
    expect((await old).status).toBe(409);
    vi.useRealTimers();
    run.around = null;
    await made(c);
    expect(tmp.left()).toHaveLength(1);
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

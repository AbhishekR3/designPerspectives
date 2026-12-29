/** System Testing's limits (Wave 29): 1,000 calls in the run log, 32 MB of bodies with no masked text kept beside them, 50 paused calls, 30 seconds of presence, and bodies over 1 MB that arrive in chunks. */

import http from "node:http";
import type { AddressInfo } from "node:net";
import v8 from "node:v8";
import vm from "node:vm";
import { afterEach, describe, expect, test, vi } from "vitest";
import { buildApp } from "../../src/server/app.js";
import { MAX_CALLS, MAX_LOG_BYTES, PRESENCE_MS, type TestSession } from "../../src/server/testSession.js";
import type { Breakpoint, TestingState } from "../../src/shared/types.js";
import { Client, demoDir, ok } from "./helpers.js";
import { startStandIn } from "./standInService.js";

const PAY = "single-page-application--payments-controller";

const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const f of cleanup.splice(0).reverse()) await f();
});

async function setup(targetUrl?: string) {
  let url = targetUrl;
  if (!url) {
    const target = await startStandIn();
    cleanup.push(() => target.close());
    url = target.url;
  }
  const dir = demoDir();
  const built = buildApp(dir);
  await ok(new Client(dir, {}, built.app).patch("/api/elements/payments-service", { runUrl: url }));
  const session = built.ctx.testing;
  cleanup.push(() => session.close());
  // As a testing page does: without it a call that arrives before the first look is not paused.
  session.state();
  return { session, base: (await session.openPoint(PAY)).url! };
}

const post = (base: string, body: unknown, pathname = "/api/payments") => fetch(base + pathname, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
const send = async (base: string, body: unknown) => {
  const r = await post(base, body);
  await r.arrayBuffer();
  return r.status;
};

async function until(session: TestSession, done: (s: TestingState) => boolean): Promise<TestingState> {
  const end = Date.now() + 10_000;
  for (;;) {
    const s = session.state();
    if (done(s)) return s;
    if (Date.now() > end) throw new Error("the state never got there");
    await new Promise((r) => setTimeout(r, 5));
  }
}

/** A breakpoint that pauses the requests whose body has `"hold": 1`. */
const onHold: Breakpoint = { id: "b1", on: { type: "relationship", id: PAY }, phase: "request", conditions: [{ field: "body.hold", op: "=", value: "1" }], enabled: true };

interface Kept {
  call: { id: string; state: string };
  request: { size: number };
  response: { size: number } | null;
}
const recs = (session: TestSession): Kept[] => (session as unknown as { recs: Kept[] }).recs;
const bytes = (r: Kept): number => r.request.size + (r.response?.size ?? 0);

/** The length of the longest string that can be reached from `value`; bytes in a Buffer are not strings. */
function longestString(value: unknown, seen = new Set<unknown>()): number {
  if (typeof value === "string") return value.length;
  if (!value || typeof value !== "object" || Buffer.isBuffer(value) || seen.has(value)) return 0;
  seen.add(value);
  const inside: unknown[] = value instanceof Map || value instanceof Set ? [...value.values()] : Object.values(value);
  return inside.reduce<number>((most, v) => Math.max(most, longestString(v, seen)), 0);
}

describe("the run log", () => {
  test("keeps 1,000 calls: the oldest finished one goes first, and a paused one stays however old it is", async () => {
    const { session, base } = await setup();
    const many = async (n: number) => {
      for (let i = 0; i < n; i += 50) await Promise.all(Array.from({ length: Math.min(50, n - i) }, () => send(base, { a: 1 })));
    };
    expect(MAX_CALLS).toBe(1000);
    await many(1001);
    let calls = session.state().calls;
    expect(calls).toHaveLength(1000);
    expect(calls.some((c) => c.id === "c1")).toBe(false);
    expect(() => session.detail("c1")).toThrow(/not in the run log any more/);

    session.step();
    const pending = post(base, { a: 2 });
    const id = (await until(session, (s) => s.held.length === 1)).held[0]!;
    await many(1001);
    calls = session.state().calls;
    expect(calls).toHaveLength(1000);
    expect(calls[0]).toMatchObject({ id, state: "held-request" });
    session.releaseAll();
    expect((await pending).status).toBe(200);
    // Once it is finished it is the oldest, and the next call takes its place.
    await send(base, { a: 3 });
    expect(session.state().calls.some((c) => c.id === id)).toBe(false);
  }, 30_000);

  test("finished and paused bodies together stay within 32 MB: the oldest finished go first, the paused keep theirs", async () => {
    const { session, base } = await setup();
    session.setBreakpoints([onHold]);
    const blob = "x".repeat(950_000);
    const held = Array.from({ length: 20 }, () => post(base, { hold: 1, blob }));
    await until(session, (s) => s.held.length === 20);
    for (let i = 0; i < 10; i++) await send(base, { hold: 0, blob });
    const all = recs(session);
    expect(all.reduce((n, r) => n + bytes(r), 0)).toBeLessThanOrEqual(MAX_LOG_BYTES);
    expect(all.filter((r) => r.call.state === "held-request").every((r) => r.request.size > 950_000)).toBe(true);
    const finished = all.filter((r) => r.call.state === "done");
    const gone = finished.filter((r) => bytes(r) === 0).length;
    expect(gone).toBeGreaterThan(0);
    expect(finished.slice(0, gone).every((r) => bytes(r) === 0)).toBe(true);
    session.releaseAll();
    await Promise.all(held);
    await until(session, (s) => s.calls.every((c) => c.state === "done"));
    expect(recs(session).reduce((n, r) => n + bytes(r), 0)).toBeLessThanOrEqual(MAX_LOG_BYTES);
  }, 30_000);

  test("keeps no masked or laid-out text beside the bytes, whatever was asked of a call", async () => {
    const { session, base } = await setup();
    const note = "y".repeat(100_000);
    session.setWatches([{ id: "w1", field: "body.amount" }]);
    session.setBreakpoints([{ ...onHold, phase: "both" }]);
    const pending = post(base, { hold: 1, amount: 7, note });
    const id = (await until(session, (s) => s.held.length === 1)).held[0]!;
    session.detail(id);
    session.release(id, { do: "continue" });
    await until(session, (s) => s.calls[0]!.state === "held-response" || s.calls[0]!.state === "done");
    session.releaseAll();
    await pending;
    await send(base, { amount: 8, note });
    for (const c of session.state().calls) expect(session.detail(c.id).request.body!.length).toBeGreaterThan(100_000);
    session.lastShapes();
    session.state();
    expect(longestString(recs(session))).toBeLessThan(5_000);
  });
});

describe("paused calls", () => {
  test.each(["request", "response"] as const)(
    "hold their bodies once, not with the parts they came in, when paused at the %s",
    async (phase) => {
      v8.setFlagsFromString("--expose_gc");
      const gc = vm.runInNewContext("gc") as () => void;
      // What a collection frees is counted a moment later.
      const buffers = async () => {
        for (let i = 0; i < 3; i++) {
          gc();
          await new Promise((r) => setTimeout(r, 50));
        }
        return process.memoryUsage().arrayBuffers;
      };
      const body = Buffer.from(JSON.stringify({ blob: "x".repeat(950_000) }));
      const [asked, answer] = phase === "request" ? [body, Buffer.from("{}")] : [Buffer.from("{}"), body];
      const target = http.createServer((req, res) => {
        req.resume().on("end", () => res.writeHead(200, { "Content-Type": "application/json", "Content-Length": answer.length }).end(answer));
      });
      await new Promise<void>((r) => target.listen(0, "127.0.0.1", r));
      cleanup.push(async () => target.close());
      const { session, base } = await setup(`http://127.0.0.1:${(target.address() as AddressInfo).port}/`);
      session.setBreakpoints([{ ...onHold, phase, conditions: [] }]);
      const before = await buffers();
      const answers = Array.from(
        { length: 20 },
        () =>
          new Promise<void>((resolve, reject) => {
            const req = http.request(`${base}/api/payments`, { method: "POST", headers: { "Content-Type": "application/json", "Content-Length": asked.length } }, (res) =>
              res.resume().on("end", resolve),
            );
            req.on("error", reject);
            req.end(asked); // one Buffer for all of them
          }),
      );
      await until(session, (s) => s.held.length === 20);
      const held = (await buffers()) - before;
      // Released as they are: nobody has to look for secrets in them.
      const read = vi.spyOn(Buffer.prototype, "toString");
      session.releaseAll();
      const large = read.mock.contexts.filter((b) => (b as unknown as Buffer).length > 900_000).length;
      read.mockRestore();
      await Promise.all(answers);
      expect(large).toBe(0);
      expect(held).toBeGreaterThan(18_000_000);
      expect(held).toBeLessThan(28_000_000);
    },
    30_000,
  );

  test("50 may be paused at once unless the setting says otherwise, and the 51st says why it was not", async () => {
    const { session, base } = await setup();
    expect(session.state().options.maxHeld).toBe(50);
    session.setBreakpoints([onHold]);
    const all = Array.from({ length: 51 }, () => post(base, { hold: 1 }));
    const s = await until(session, (x) => x.held.length === 50 && x.calls.filter((c) => c.state === "done").length === 1);
    expect(s.calls.find((c) => c.state === "done")!.note).toBe("not paused: paused-call limit reached (50)");
    for (const n of [200, 1]) {
      session.setOptions({ maxHeld: n });
      expect(session.state().options.maxHeld).toBe(n);
    }
    session.releaseAll();
    expect((await Promise.all(all)).every((r) => r.status === 200)).toBe(true);
  });

  test("a testing page counts as open for 30 seconds after it last asked", async () => {
    const { session, base } = await setup();
    let clock = 1_000_000;
    (session as unknown as { now: () => number }).now = () => clock;
    expect(PRESENCE_MS).toBe(30_000);
    session.setBreakpoints([onHold]);
    session.state();
    clock += 29_999;
    const pending = post(base, { hold: 1 });
    await until(session, (s) => s.held.length === 1); // asking also renews the presence
    session.releaseAll();
    await pending;
    clock += 30_000;
    expect(await send(base, { hold: 1 })).toBe(200);
    expect(session.state().calls[1]).toMatchObject({ note: "not paused: no testing page open", acts: [] });
  });
});

describe("a body over 1 MB that arrives in chunks, with no length said", () => {
  test("is passed through whole with the reason, in a request and in a reply", async () => {
    const got: number[] = [];
    const target = http.createServer((req, res) => {
      let size = 0;
      req.on("data", (b: Buffer) => (size += b.length));
      req.on("end", () => {
        got.push(size);
        if (req.url !== "/big") return void res.end("{}");
        res.write(Buffer.alloc(700_000, 1));
        res.end(Buffer.alloc(700_000, 2));
      });
    });
    await new Promise<void>((r) => target.listen(0, "127.0.0.1", r));
    cleanup.push(() => new Promise((r) => (target.closeAllConnections(), target.close(r))));
    const { session, base } = await setup(`http://127.0.0.1:${(target.address() as AddressInfo).port}/`);
    session.state();
    const chunk = new Uint8Array(700_000).fill(65);
    const body = new ReadableStream({
      start(c) {
        c.enqueue(chunk);
        c.enqueue(chunk);
        c.close();
      },
    });
    const r = await fetch(base + "/up", { method: "POST", body, duplex: "half" } as RequestInit);
    expect(r.status).toBe(200);
    await r.arrayBuffer();
    expect((await (await fetch(base + "/big")).arrayBuffer()).byteLength).toBe(1_400_000);
    expect(got).toEqual([1_400_000, 0]);
    const s = await until(session, (x) => x.calls.every((c) => c.state === "done" || c.state === "passed"));
    expect(s.calls.map((c) => c.note)).toEqual(["request body over 1 MB: passed through without pausing", "reply body over 1 MB: passed through without pausing"]);
    expect(() => session.resend("c1", undefined)).toThrow(/passed through without being read/);
    expect(session.resend("c2", undefined)).toBe("c3");
    await until(session, (x) => x.calls.at(-1)!.state === "done");
  });
});

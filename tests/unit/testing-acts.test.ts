/** A shared testing session (Wave 29): who did what with a call, the options, the watched values, the long poll, live shapes after an edit, two projects of a hub, and who is refused. */

import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import { buildApp } from "../../src/server/app.js";
import { copyDemoHub, createHubApp } from "../../src/server/hub.js";
import { LOG_FILE } from "../../src/server/testingLog.js";
import type { TestSession } from "../../src/server/testSession.js";
import type { FindingsResponse, TestCall, TestingState } from "../../src/shared/types.js";
import { payShop, put } from "./contractFixture.js";
import { Client, demoDir, ok, ROLE_USERS, tmpDir, writeTestUsers } from "./helpers.js";
import { startStandIn } from "./standInService.js";

const PAY = "single-page-application--payments-controller";
const DEFAULTS = { holdSeconds: 120, maxHeld: 50, logFile: false };

const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const f of cleanup.splice(0).reverse()) await f();
});

async function setup(opts: { users?: boolean; readOnly?: boolean; before?: (dir: string) => void } = {}) {
  const target = await startStandIn();
  cleanup.push(() => target.close());
  const dir = demoDir();
  await ok(new Client(dir, {}, buildApp(dir).app).patch("/api/elements/payments-service", { runUrl: target.url }));
  if (opts.users) writeTestUsers(dir, ROLE_USERS);
  opts.before?.(dir);
  const built = buildApp(dir, { readOnly: opts.readOnly });
  const session = built.ctx.testing;
  cleanup.push(() => session.close());
  // As a testing page does: without it a call that arrives before the first look is not paused.
  session.state();
  return { dir, target, session, c: new Client(dir, {}, built.app) };
}

const post = (base: string, body: unknown) => fetch(base + "/api/payments", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
const open = async (c: Client, relationshipId = PAY): Promise<string> => (await ok(c.post("/api/testing/points", { relationshipId }))).url;
const state = async (c: Client): Promise<TestingState> => ok(c.get("/api/testing"));

async function until(c: Client, done: (s: TestingState) => boolean): Promise<TestingState> {
  let s = await state(c);
  const end = Date.now() + 5000;
  while (!done(s)) {
    if (Date.now() > end) throw new Error("the state never got there");
    s = await ok(c.get("/api/testing/events", { since: String(s.version), wait: "1" }));
  }
  return s;
}
const held = async (c: Client): Promise<string> => (await until(c, (s) => s.held.length > 0)).held[0]!;
const release = (c: Client, id: string, action: object) => c.post(`/api/testing/calls/${id}/release`, action);
const acts = (c: TestCall): string[] => c.acts.map((a) => `${a.do}${a.message ? ` the ${a.message}` : ""}${a.breakpoint ? " at a breakpoint" : ""}${a.by ? ` by ${a.by}` : ""}`);
const callOf = async (c: Client, id: string): Promise<TestCall> => (await state(c)).calls.find((x) => x.id === id)!;
const bp = { id: "b1", on: { type: "relationship", id: PAY } };

describe("who did what", () => {
  test("Pause next, pause on the reply and Step name the person who asked, never a name a request sends", async () => {
    const { c } = await setup({ users: true });
    const architect = await c.as("architect");
    const engineer = await c.as("engineer");
    const base = await open(architect);
    await ok(engineer.post("/api/testing/step", { by: "mallory" }));
    const first = post(base, { n: 1 });
    const id = await held(architect);
    await ok(release(architect, id, { do: "continue", pauseOnReply: true, by: "mallory" }));
    await until(architect, (s) => s.calls[0]!.state === "held-response");
    await ok(release(engineer, id, { do: "continue-response", step: true }));
    await first;
    expect(acts(await callOf(architect, id))).toEqual(["paused by engineer", "released by architect", "paused by architect", "released by engineer"]);
    const second = post(base, { n: 2 });
    const id2 = await held(architect);
    expect(acts(await callOf(architect, id2))).toEqual(["paused by engineer"]);
    await ok(architect.post("/api/testing/release-all", { by: "mallory" }));
    await second;
    expect(acts(await callOf(architect, id2))).toEqual(["paused by engineer", "released by architect"]);
  });

  test("a change is changed and released; an answer, a drop and a resend are one act each; a refused release is none", async () => {
    const { c, target } = await setup({ users: true });
    const architect = await c.as("architect");
    const engineer = await c.as("engineer");
    const base = await open(architect);
    await ok(engineer.put("/api/testing/breakpoints", { breakpoints: [bp] }));

    const first = post(base, { n: 1 });
    const id = await held(architect);
    expect((await release(architect, id, { do: "continue", request: { body: '{"n":"•••"}' } })).status).toBe(422);
    expect((await release(architect, id, { do: "reply", status: 7 })).status).toBe(422);
    expect(acts(await callOf(architect, id))).toEqual(["paused at a breakpoint by engineer"]);
    await ok(release(architect, id, { do: "continue", request: { body: '{"n":2}' } }));
    await first;
    const changed = await callOf(architect, id);
    expect(acts(changed)).toEqual(["paused at a breakpoint by engineer", "changed the request by architect", "released by architect"]);
    expect(changed.acts.every((a) => a.at >= changed.start)).toBe(true);

    const second = post(base, { n: 3 });
    const answered = await held(architect);
    await ok(release(engineer, answered, { do: "reply", status: 201, body: "{}" }));
    expect((await second).status).toBe(201);
    expect(acts(await callOf(architect, answered))).toEqual(["paused at a breakpoint by engineer", "answered by engineer"]);

    const third = post(base, { n: 4 }).catch(() => "dropped");
    const dropped = await held(architect);
    await ok(release(architect, dropped, { do: "drop" }));
    await third;
    expect(acts(await callOf(architect, dropped))).toEqual(["paused at a breakpoint by engineer", "dropped by architect"]);

    const again = (await ok(engineer.post(`/api/testing/calls/${id}/resend`, { by: "mallory" }))).id;
    await until(architect, (s) => s.calls.find((x) => x.id === again)?.state === "done");
    // What was typed is sent again as it is: the request is still not the program's own.
    const typed = await callOf(architect, again);
    expect(acts(typed)).toEqual(["resent the request by engineer"]);
    expect(typed.edited).toBe(true);
    expect(target.received).toHaveLength(2);
    const twice = (await ok(engineer.post(`/api/testing/calls/${again}/resend`, {}))).id;
    await until(architect, (s) => s.calls.find((x) => x.id === twice)?.state === "done");
    expect(acts(await callOf(architect, twice))).toEqual(["resent the request by engineer"]);
    // A call nobody changed is sent again as the program sent it, also when its reply was typed by hand.
    const plain = (await ok(engineer.post(`/api/testing/calls/${answered}/resend`, {}))).id;
    await until(architect, (s) => s.calls.find((x) => x.id === plain)?.state === "done");
    expect(await callOf(architect, plain)).toMatchObject({ edited: false, acts: [{ do: "resent", by: "engineer" }] });
    expect((await callOf(architect, plain)).acts[0]).not.toHaveProperty("message");
  });

  test("two people who release the same call at once: one gets 409 and there is one act", async () => {
    const { c } = await setup({ users: true });
    const architect = await c.as("architect");
    const engineer = await c.as("engineer");
    const base = await open(architect);
    await ok(architect.put("/api/testing/breakpoints", { breakpoints: [bp] }));
    const pending = post(base, { n: 1 });
    const id = await held(architect);
    const both = await Promise.all([release(architect, id, { do: "continue" }), release(engineer, id, { do: "continue" })]);
    expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
    await pending;
    const winner = both[0]!.status === 200 ? "architect" : "engineer";
    expect(acts(await callOf(architect, id))).toEqual(["paused at a breakpoint by architect", `released by ${winner}`]);
  });

  test("a call that goes on by itself has no act for that", async () => {
    const { c, session } = await setup({ users: true });
    const engineer = await c.as("engineer");
    const base = await open(engineer);
    await ok(engineer.put("/api/testing/breakpoints", { breakpoints: [bp] }));
    (session as unknown as { options: { holdSeconds: number } }).options.holdSeconds = 0.05;
    expect((await post(base, { n: 1 })).status).toBe(200);
    const [call] = (await state(engineer)).calls;
    expect(call!.note).toMatch(/released automatically/);
    expect(acts(call!)).toEqual(["paused at a breakpoint by engineer"]);
  });

  test("with sign-in off there are no names anywhere, not even one the session file or a request brings", async () => {
    const { c } = await setup({
      before: (dir) => {
        fs.mkdirSync(path.join(dir, ".dp"), { recursive: true });
        fs.writeFileSync(path.join(dir, ".dp", "testing.json"), JSON.stringify({ breakpoints: [{ ...bp, by: "ada" }] }));
      },
    });
    expect((await state(c)).breakpoints).toHaveLength(1);
    const base = await open(c);
    const first = post(base, { n: 1 });
    await ok(release(c, await held(c), { do: "continue", request: { body: '{"n":2}' }, by: "mallory" }));
    await first;
    await ok(c.put("/api/testing/breakpoints", { breakpoints: [{ ...bp, id: "b2", by: "mallory" }] }));
    await ok(c.post("/api/testing/step", { by: "mallory" }));
    const second = post(base, { n: 3 });
    await held(c);
    await ok(c.post("/api/testing/release-all", { by: "mallory" }));
    await second;
    await ok(c.post("/api/testing/calls/c1/resend", { by: "mallory" }));
    const s = await until(c, (x) => x.calls.length === 3 && x.calls.every((y) => y.state === "done"));
    expect(s.calls.flatMap((x) => x.acts.map((a) => a.do))).toEqual(["paused", "changed", "released", "paused", "released", "resent"]);
    expect(JSON.stringify([s, await ok(c.get("/api/testing/calls/c1"))])).not.toMatch(/"by"|mallory|"ada"/);
  });
});

describe("the options", () => {
  test("a partial change keeps the others, a wrong one changes nothing, and they survive a restart", async () => {
    const { c, dir } = await setup();
    expect((await state(c)).options).toEqual(DEFAULTS);
    await ok(c.put("/api/testing/options", { logFile: true }));
    await ok(c.put("/api/testing/options", { maxHeld: 200 }));
    await ok(c.put("/api/testing/options", { holdSeconds: 600 }));
    const set = { holdSeconds: 600, maxHeld: 200, logFile: true };
    expect((await state(c)).options).toEqual(set);
    for (const wrong of [{ maxHeld: null }, { maxHeld: "5" }, { holdSeconds: 601 }, { holdSeconds: 10, maxHeld: 201 }, { logFile: false, maxHeld: 0 }])
      expect([wrong, (await c.put("/api/testing/options", wrong)).status]).toEqual([wrong, 422]);
    expect((await state(c)).options).toEqual(set);
    expect((await state(new Client(dir, {}, buildApp(dir).app))).options).toEqual(set);
  });

  test("a damaged session file gives the defaults", async () => {
    for (const text of ["{not json", "[]", "null", '{"options": 5}', '{"options": {"holdSeconds": null, "maxHeld": {}, "logFile": "yes"}}', ""]) {
      const dir = demoDir();
      fs.mkdirSync(path.join(dir, ".dp"), { recursive: true });
      fs.writeFileSync(path.join(dir, ".dp", "testing.json"), text);
      expect([text, (await state(new Client(dir))).options]).toEqual([text, DEFAULTS]);
    }
  });
});

describe("watched values", () => {
  const values = (s: TestingState, id: string) => s.watchValues[id]!.map((v) => v.value);

  test("a watch added later finds what kept bodies hold, at most 12, oldest first", async () => {
    const { c } = await setup();
    const base = await open(c);
    for (let i = 0; i < 15; i++) await post(base, { amount: i });
    await ok(c.put("/api/testing/watches", { watches: [{ id: "w1", field: "body.amount" }] }));
    expect(values(await state(c), "w1")).toEqual(["3", "4", "5", "6", "7", "8", "9", "10", "11", "12", "13", "14"]);
  });

  test("a changed request, a changed reply and a reply of your own are what the watches show", async () => {
    const { c } = await setup();
    const base = await open(c);
    await ok(
      c.put("/api/testing/watches", {
        watches: [
          { id: "req", field: "body.amount" },
          { id: "res", field: "body.answer" },
        ],
      }),
    );
    await ok(c.put("/api/testing/breakpoints", { breakpoints: [{ ...bp, phase: "both" }] }));
    const first = post(base, { amount: 1 });
    const id = await held(c);
    expect(values(await state(c), "req")).toEqual(["1"]);
    await ok(release(c, id, { do: "continue", request: { body: '{"amount":2}' } }));
    await until(c, (s) => s.calls[0]!.state === "held-response");
    expect(values(await state(c), "req")).toEqual(["2"]);
    await ok(release(c, id, { do: "continue-response", response: { body: '{"answer":"changed"}' } }));
    await first;
    expect(values(await state(c), "res")).toEqual(["changed"]);
    const second = post(base, { amount: 3 });
    await ok(release(c, await held(c), { do: "reply", status: 200, body: '{"answer":"mine"}' }));
    await second;
    expect(values(await state(c), "res")).toEqual(["changed", "mine"]);
  });
});

describe("the long poll", () => {
  test("tells a waiting page of a paused call, and of its release, at once, also while other news is held back", async () => {
    const { c, session } = await setup();
    const base = await open(c);
    await ok(c.put("/api/testing/breakpoints", { breakpoints: [bp] }));
    const inner = session as unknown as { quiet: ReturnType<typeof setTimeout> | null };
    /** As if a page had just been told: news that can wait is held back, here for longer than the test. */
    const holdBack = () => {
      if (inner.quiet) clearTimeout(inner.quiet);
      inner.quiet = setTimeout(() => {}, 60_000).unref();
    };
    const next = async (session_: TestSession, done: (s: TestingState) => boolean) => {
      let s = session_.state();
      while (!done(s)) {
        const waiting = session_.wait(s.version, 3000);
        const t0 = Date.now();
        s = await waiting;
        expect(Date.now() - t0).toBeLessThan(2000);
      }
      return s;
    };
    let v = session.state().version;
    holdBack();
    let waiting = session.wait(v, 3000);
    let t0 = Date.now();
    const pending = post(base, { n: 1 });
    let s = await waiting;
    expect(Date.now() - t0).toBeLessThan(2000);
    expect(s.held).toEqual(["c1"]);
    v = s.version;
    holdBack();
    waiting = session.wait(v, 3000);
    t0 = Date.now();
    session.release("c1", { do: "continue" });
    s = await waiting;
    expect(Date.now() - t0).toBeLessThan(2000);
    expect(s.held).toEqual([]);
    clearTimeout(inner.quiet!);
    inner.quiet = null;
    await pending;
    await next(session, (x) => x.calls[0]!.state === "done");
  });
});

describe("live calls against the example data", () => {
  test("a call that a person changed or answered holds what they typed, so the last untouched one still counts", async () => {
    const target = await startStandIn();
    cleanup.push(() => target.close());
    const dir = payShop();
    put(dir, "web--payments", "dp.example", JSON.stringify({ orderId: "a" }));
    put(dir, "payments", "dp.run.url", target.url);
    const built = buildApp(dir);
    cleanup.push(() => built.ctx.testing.close());
    const c = new Client(dir, {}, built.app);
    const base = await open(c, "web--payments");
    const shape = async () => ((await ok(c.get("/api/findings"))) as FindingsResponse).findings.filter((f) => f.rule === "contract/live-shape").map((f) => f.detail);
    await (await post(base, { currency: 1 })).arrayBuffer();
    const before = await shape();
    expect(before).toHaveLength(1);
    expect(before[0]).toContain('"currency"');
    await ok(c.put("/api/testing/breakpoints", { breakpoints: [{ id: "b1", on: { type: "relationship", id: "web--payments" } }] }));
    const edited = post(base, { currency: 1 });
    await ok(release(c, await held(c), { do: "continue", request: { body: '{"orderId":"typed"}' } }));
    await (await edited).arrayBuffer();
    expect(await shape()).toEqual(before);
    const answered = post(base, { other: 1 });
    await ok(release(c, await held(c), { do: "reply", status: 200, body: '{"orderId":"typed"}' }));
    await (await answered).arrayBuffer();
    expect(await shape()).toEqual(before);
  });
});

describe("a hub and a server that only reads", () => {
  test("each project of a hub has its own options and log file", async () => {
    const target = await startStandIn();
    cleanup.push(() => target.close());
    const dir = tmpDir();
    copyDemoHub(dir);
    const { app, hub } = createHubApp(dir);
    cleanup.push(() => hub.close());
    const list = (await ok(new Client("", {}, app).get("/api/hub"))).projects.filter((p: any) => !p.catalog);
    const [a, b] = list.slice(0, 2).map((p: any) => ({ c: new Client("", {}, app, { "X-DP-Project": p.id }), folder: path.resolve(dir, p.path) }));
    await ok(a!.c.put("/api/testing/options", { maxHeld: 3, logFile: true }));
    expect((await state(b!.c)).options).toEqual(DEFAULTS);
    await ok(b!.c.put("/api/testing/options", { maxHeld: 7 }));
    expect((await state(a!.c)).options).toEqual({ ...DEFAULTS, maxHeld: 3, logFile: true });
    for (const p of [a!, b!]) {
      const rel = (await ok(p.c.get("/api/state"))).relationships[0];
      await ok(p.c.patch(`/api/elements/${rel.destinationId}`, { runUrl: target.url }));
      await (await fetch((await open(p.c, rel.id)) + "/x")).arrayBuffer();
      await until(p.c, (s) => s.calls[0]!.state === "done");
    }
    expect(fs.existsSync(path.join(a!.folder, ".dp", LOG_FILE))).toBe(true);
    expect(fs.existsSync(path.join(b!.folder, ".dp", LOG_FILE))).toBe(false);
  });

  const changing: [string, string, unknown][] = [
    ["post", "/api/testing/points", { relationshipId: PAY }],
    ["post", "/api/testing/points", { saved: true }],
    ["delete", "/api/testing/points/x", undefined],
    ["put", "/api/testing/breakpoints", { breakpoints: [] }],
    ["put", "/api/testing/watches", { watches: [] }],
    ["put", "/api/testing/options", { logFile: true }],
    ["post", "/api/testing/step", {}],
    ["post", "/api/testing/calls/c1/release", { do: "continue" }],
    ["post", "/api/testing/release-all", {}],
    ["post", "/api/testing/calls/c1/resend", {}],
    ["delete", "/api/testing/calls", undefined],
  ];
  const statuses = async (c: Client) => {
    const out: [string, string, number][] = [];
    for (const [method, url, body] of changing) out.push([method, url, (await c.req(method.toUpperCase(), url, body)).status]);
    return out;
  };
  const refused = changing.map(([method, url]) => [method, url, 403]);

  test("a read-only server refuses every changing route", async () => {
    const { c, dir } = await setup({ readOnly: true });
    expect(await statuses(c)).toEqual(refused);
    expect(fs.existsSync(path.join(dir, ".dp", "testing.json"))).toBe(false);
  });

  test("without the permission testing every changing route is refused, and from another machine too", async () => {
    const { c } = await setup({ users: true });
    expect(await statuses(await c.as("viewer"))).toEqual(refused);
    const far = (await c.as("engineer")).header("Host", "dp.example.com");
    expect((await statuses(far)).every(([, , status]) => status === 403 || status === 421)).toBe(true);
    expect((await state(await c.as("engineer"))).options).toEqual(DEFAULTS);
  });
});

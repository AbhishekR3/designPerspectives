/** System Testing under hostile input (Wave 29): whatever a caller, a target, a file or a person sends, dp stays up, no call hangs, nothing secret is shown, memory stays in its limits and the guards hold. */

import fs from "node:fs";
import http from "node:http";
import net, { type AddressInfo } from "node:net";
import path from "node:path";
import { serve } from "@hono/node-server";
import { afterEach, describe, expect, test, vi } from "vitest";
import { maskMessage, mergeMasked, SHOWN_MAX, type RawMessage } from "../../src/core/testing.js";
import { buildApp } from "../../src/server/app.js";
import { copyDemoHub, createHubApp } from "../../src/server/hub.js";
import { KeptMessage, MASKED_KEPT } from "../../src/server/keptMessage.js";
import { MAX_LOG_BYTES, SHOWN_PATH_MAX, type TestSession } from "../../src/server/testSession.js";
import type { Breakpoint, TestCall, TestingState } from "../../src/shared/types.js";
import { Client, demoDir, ok, ROLE_USERS, tmpDir, writeTestUsers } from "./helpers.js";
import { startStandIn } from "./standInService.js";

const PAY = "single-page-application--payments-controller";
const POINT = "single-page-application--payments-service";

const cleanup: (() => unknown)[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const f of cleanup.splice(0).reverse()) await f();
});

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** A target that is no more than a socket: `on` gets each connection's first bytes. `open`: the connections that are open now. */
async function rawTarget(on: (socket: net.Socket, first: string) => void) {
  const open = new Set<net.Socket>();
  const server = net.createServer((s) => {
    open.add(s);
    s.on("close", () => open.delete(s));
    s.on("error", () => {});
    s.once("data", (b) => on(s, b.toString("latin1")));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  cleanup.push(() => {
    for (const s of open) s.destroy();
    server.close();
  });
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/`, open };
}
const answering = (text: string) => rawTarget((s) => s.write(text, "latin1"));

async function httpTarget(handler: http.RequestListener) {
  const server = http.createServer(handler);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  cleanup.push(() => {
    server.closeAllConnections();
    server.close();
  });
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/` };
}

async function setup(opts: { target?: string; upstreamMs?: number } = {}) {
  const standIn = opts.target ? null : await startStandIn();
  if (standIn) cleanup.push(() => standIn.close());
  const dir = demoDir();
  const built = buildApp(dir);
  const c = new Client(dir, {}, built.app);
  await ok(c.patch("/api/elements/payments-service", { runUrl: opts.target ?? standIn!.url }));
  const session = built.ctx.testing;
  if (opts.upstreamMs !== undefined) (session as unknown as { upstreamMs: number }).upstreamMs = opts.upstreamMs;
  cleanup.push(() => session.close());
  session.state();
  const base = (await session.openPoint(PAY)).url!;
  return { dir, c, session, base, port: Number(new URL(base).port), received: standIn?.received ?? [] };
}

const JSON_TYPE = { "Content-Type": "application/json" };
const post = (base: string, body: string, pathname = "/api/payments", headers: Record<string, string> = JSON_TYPE) => fetch(base + pathname, { method: "POST", headers, body });
const bp = (over: Partial<Breakpoint> = {}): Breakpoint => ({ id: "b1", on: { type: "relationship", id: PAY }, phase: "request", conditions: [], enabled: true, ...over });

async function until(session: TestSession, done: (s: TestingState) => boolean, ms = 3000): Promise<TestingState> {
  const end = Date.now() + ms;
  for (;;) {
    const s = session.state();
    if (done(s)) return s;
    if (Date.now() > end) throw new Error(`the state never got there: ${JSON.stringify(s.calls.map(({ id, state, note }) => ({ id, state, note })))}`);
    await wait(5);
  }
}
const over = (c: TestCall): boolean => !["forwarded", "held-request", "held-response"].includes(c.state);
const allOver = (s: TestingState): boolean => s.calls.length > 0 && s.calls.every(over);
const paused = async (session: TestSession): Promise<string> => (await until(session, (s) => s.held.length > 0)).held[0]!;

/** A caller that is no more than a socket: sends `text` and keeps what comes back. */
function rawCaller(port: number, text: string) {
  const socket = net.connect(port, "127.0.0.1", () => socket.write(text, "latin1"));
  const got = { text: "", closed: false };
  socket.on("data", (b) => (got.text += b.toString("latin1")));
  socket.on("error", () => {});
  socket.on("close", () => (got.closed = true));
  cleanup.push(() => socket.destroy());
  return { socket, got };
}

const jsonMessage = (body: string | Buffer, over: Partial<RawMessage> = {}): RawMessage => ({
  method: "POST",
  path: "/",
  headers: [["Content-Type", "application/json"]],
  body: Buffer.from(body as string),
  ...over,
});
const nested = (depth: number, inner = ""): string => "[".repeat(depth) + inner + "]".repeat(depth);

describe("an error nobody expected", () => {
  const failing = { state: "failed", note: "something went wrong in dp, so it ended this call" };

  test("ends its own call, in each phase and for a call that was sent again, and dp goes on", async () => {
    const { session, base } = await setup();
    session.setBreakpoints([bp({ phase: "both" })]);
    const inside = session as unknown as { hit(rec: unknown, phase: string): unknown };
    for (const at of ["request", "response"]) {
      const spy = vi.spyOn(inside, "hit").mockImplementation((_rec, phase) => {
        if (phase === at) throw new Error("boom");
        return null;
      });
      await expect(post(base, "{}")).rejects.toThrow();
      expect((await until(session, allOver)).calls.at(-1)).toMatchObject(failing);
      if (at === "response") {
        const id = session.resend("c1", undefined);
        expect((await until(session, allOver)).calls.find((c) => c.id === id)).toMatchObject(failing);
      }
      spy.mockRestore();
    }
    expect(session.state().held).toEqual([]);
    session.setBreakpoints([]);
    expect((await post(base, "{}")).status).toBe(200);
  });

  test("before the call is in the run log closes the caller's connection", async () => {
    const { session, base } = await setup();
    vi.spyOn(session as unknown as { add(): unknown }, "add").mockImplementation(() => {
      throw new Error("boom");
    });
    await expect(post(base, "{}")).rejects.toThrow();
  });

  test("in the text of an old message does not stop its bytes from going", () => {
    const kept = new KeptMessage(jsonMessage('{"password":"pw"}'));
    vi.spyOn(kept, "shown").mockImplementation(() => {
      throw new RangeError("Maximum call stack size exceeded");
    });
    kept.drop(["body.password"]);
    vi.restoreAllMocks();
    expect(kept.size).toBe(0);
    expect(kept.shown()).toMatchObject({ body: null, bodyKind: "dropped", bytes: 17 });
  });
});

describe("a body that is hard to show", () => {
  test("nested very deeply goes on unchanged and is withheld, and everything that reads calls keeps working", async () => {
    const got: Buffer[] = [];
    const target = await httpTarget((req, res) => {
      req.on("data", (b: Buffer) => got.push(b));
      req.on("end", () => res.end("{}"));
    });
    const { session, base } = await setup({ target: target.url });
    const body = nested(499_990, '{"password":"pw"}');
    session.setBreakpoints([bp({ conditions: [{ field: "body.0", op: "!=", value: "x" }] })]);
    session.setWatches(["body.0", "status"]);
    const pending = post(base, body);
    const id = await paused(session);
    const { request } = session.detail(id);
    expect(request).toMatchObject({ body: null, bodyKind: "binary", bytes: body.length, masked: [] });
    // An edit of the text is refused, so the real one is not lost; an edit of the rest leaves it alone.
    expect(() => session.release(id, { do: "continue", request: { body: "[]" } })).toThrow(/cannot be changed here/);
    session.release(id, { do: "continue", request: { path: "/api/other" } });
    expect((await pending).status).toBe(200);
    expect(Buffer.concat(got).toString() === body).toBe(true);
    expect(session.state().watchValues.w1).toEqual([]);
    expect(session.lastShapes()).toEqual([]);
  });

  test("a deeply nested edit is refused, and the call stays paused", async () => {
    const { session, base } = await setup();
    session.setBreakpoints([bp()]);
    const pending = post(base, '{"a":1}');
    const id = await paused(session);
    expect(() => session.release(id, { do: "continue", request: { body: nested(200_000) } })).toThrow("The body is nested more than 100 levels deep, so dp cannot change it.");
    expect(session.state().held).toEqual([id]);
    session.releaseAll();
    expect((await pending).status).toBe(200);
  });

  test("is laid out only while that stays small, and the names of its hidden fields are cut", () => {
    const wide = maskMessage(jsonMessage(nested(90, "1,".repeat(490_000) + "1")));
    expect(wide.bodyKind).toBe("json");
    expect(wide.body!.length).toBeLessThan(1_000_000);
    expect(maskMessage(jsonMessage(nested(99, '{"pin":1}'))).body).toContain('"pin": "•••"');
    expect(maskMessage(jsonMessage(nested(100, '{"pin":1}')))).toMatchObject({ body: null, bodyKind: "binary", masked: [] });

    const names = maskMessage(jsonMessage(`{"${"k".repeat(400_000)}":[${Array(50_000).fill('{"pin":1}').join(",")}]}`));
    expect(JSON.stringify(names).length).toBeLessThan(2 * SHOWN_MAX);
    expect(names.masked.length).toBe(1000);
    expect(names.masked.every((m) => m.length <= 200)).toBe(true);

    // Bytes that are no text take no more room than they had.
    const form = maskMessage({ headers: [["Content-Type", "application/x-www-form-urlencoded"]], body: Buffer.alloc(1_000_000, 0xff) });
    expect(form.body!.length).toBe(1_000_000);
  });

  test("a field called __proto__ is shown like any other", () => {
    const raw = jsonMessage('{"__proto__":{"note":"n","password":"pw"}}');
    expect(maskMessage(raw).body!.replace(/\s/g, "")).toBe('{"__proto__":{"note":"n","password":"•••"}}');
    expect(mergeMasked(raw, { body: '{"__proto__":{"note":"m","password":"•••"}}' }).message.body.toString()).toBe('{"__proto__":{"note":"m","password":"pw"}}');
  });
});

describe("what a person types", () => {
  test("a header or a path that cannot be sent is refused in words, and the call stays paused until it can", async () => {
    const { session, base, received } = await setup();
    session.setBreakpoints([bp({ phase: "both" })]);
    const pending = post(base, "{}");
    const id = await paused(session);
    const smile = [["X-Note", "☺"]] as [string, string][];
    const cannot = /^The value of the header X-Note has a character that a header cannot hold: "☺"\./;
    expect(() => session.release(id, { do: "continue", request: { headers: smile } })).toThrow(cannot);
    expect(() => session.release(id, { do: "continue", request: { headers: [["X-Note", "a\u0001b"]] } })).toThrow(/cannot hold: U\+0001\./);
    expect(() => session.release(id, { do: "continue", request: { path: "/caf\u2603" } })).toThrow(/^The path has a character that cannot be sent as it is: "☃"\. Write it as a %-code\.$/);
    expect(() => session.release(id, { do: "reply", status: 200, headers: smile })).toThrow(cannot);
    expect(() => session.release(id, { do: "reply", status: 200, headers: [["X Note", "a"]] })).toThrow(/not a header name/);
    expect(session.state().calls[0]).toMatchObject({ state: "held-request", edited: false });
    session.release(id, { do: "continue", request: { headers: [["X-Note", "café"]] } });
    await until(session, (s) => s.calls[0]!.state === "held-response");
    expect(received[0]!.headers["x-note"]).toBe("café");
    expect(() => session.release(id, { do: "continue-response", response: { headers: smile } })).toThrow(cannot);
    session.release(id, { do: "continue-response", response: { headers: [["X-Note", "ok"]] } });
    expect((await pending).headers.get("x-note")).toBe("ok");
  });
});

describe("a target", () => {
  test.each([
    ["a status that is none", "HTTP/1.1 099 Odd\r\nContent-Length: 0\r\n\r\n", /status 99,/],
    ["a status text that cannot be passed on", "HTTP/1.1 200 O\u0001K\r\nContent-Length: 0\r\n\r\n", /status text/],
    ["the same on an event stream", "HTTP/1.1 200 O\u0001K\r\nContent-Type: text/event-stream\r\n\r\ndata: 1\n\n", /status text/],
    ["the same on a reply over 1 MB", "HTTP/1.1 200 O\u0001K\r\nContent-Length: 2000000\r\n\r\n", /status text/],
    ["an upgrade nobody asked for", "HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n", /./],
  ])("that answers with %s gives the caller a 502 with the reason", async (_what, answer, why) => {
    const { session, base } = await setup({ target: (await answering(answer)).url });
    const r = await fetch(base + "/x", { signal: AbortSignal.timeout(2000) });
    expect(r.status).toBe(502);
    expect(await r.text()).toMatch(why);
    const [call] = (await until(session, allOver)).calls;
    expect(call).toMatchObject({ state: "failed", status: 502, note: expect.stringMatching(why) });
    session.resend("c1", undefined);
    await until(session, allOver);
  });

  test("that keeps an event stream open and quiet is not cut off, and one that never answers is", async () => {
    let end = () => {};
    const target = await httpTarget((req, res) => {
      if (req.url === "/never") return;
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      res.write("data: one\n\n");
      end = () => res.end("data: two\n\n");
    });
    const { session, base } = await setup({ target: target.url, upstreamMs: 100 });
    const events = fetch(base + "/events").then((r) => r.text());
    await until(session, (s) => s.calls[0]?.status === 200);
    await wait(350);
    expect(session.state().calls[0]!.state).toBe("forwarded");
    end();
    expect(await events).toBe("data: one\n\ndata: two\n\n");
    expect((await fetch(base + "/never")).status).toBe(504);
  });

  test("whose endless reply is asked for again ends that call at once", async () => {
    let open = 0;
    const target = await httpTarget((_req, res) => {
      open++;
      res.on("close", () => open--);
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      res.write("data: one\n\n");
    });
    const { session, base } = await setup({ target: target.url });
    const leave = new AbortController();
    const r = await fetch(base + "/events", { signal: leave.signal });
    leave.abort();
    await r.text().catch(() => "");
    await until(session, allOver);
    const id = session.resend("c1", undefined);
    const s = await until(session, allOver);
    expect(s.calls.find((c) => c.id === id)).toMatchObject({ state: "done", status: 200, note: "the reply was not paused: an event stream is passed through" });
    await expect.poll(() => open).toBe(0);
  });
});

describe("a caller", () => {
  test("that left before the reply came is not paused at it", async () => {
    let answer = () => {};
    const target = await httpTarget((_req, res) => void (answer = () => res.end("{}")));
    const { session, base } = await setup({ target: target.url });
    session.setBreakpoints([bp({ phase: "response" })]);
    const leave = new AbortController();
    const gone = fetch(base + "/x", { signal: leave.signal }).catch(() => "left");
    await until(session, (s) => s.calls.length === 1);
    await wait(50);
    leave.abort();
    expect(await gone).toBe("left");
    await wait(50);
    answer();
    const s = await until(session, allOver);
    expect(s.calls[0]).toMatchObject({ state: "done", status: 200, note: "the caller left before the reply ended", acts: [] });
  });

  test("that sends a body in chunks with a method that seldom has one is passed on in chunks", async () => {
    const got: string[] = [];
    const target = await rawTarget((s, first) => {
      got.push(first);
      s.on("data", (b) => got.push(b.toString("latin1")));
      const done = setInterval(() => {
        if (!got.join("").endsWith("0\r\n\r\n")) return;
        clearInterval(done);
        s.write("HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nok");
      }, 5);
      s.on("close", () => clearInterval(done));
    });
    const { session, port } = await setup({ target: target.url });
    const inner = "GET /smuggled HTTP/1.1\r\nHost: x\r\n\r\n";
    const caller = rawCaller(
      port,
      `DELETE /x HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nContent-Encoding: gzip\r\nTransfer-Encoding: chunked\r\n\r\n${inner.length.toString(16)}\r\n${inner}\r\n0\r\n\r\n`,
    );
    await expect.poll(() => caller.got.text).toMatch(/^HTTP\/1\.1 200 /);
    const sent = got.join("");
    expect(sent.slice(0, sent.indexOf("\r\n\r\n")).toLowerCase()).toContain("transfer-encoding: chunked");
    expect(sent).toContain(`${inner.length.toString(16)}\r\n${inner}\r\n`);
    expect((await until(session, allOver)).calls).toHaveLength(1);
  });
});

describe("a connection upgrade", () => {
  const ask = (port: number) => `GET /ws HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n`;

  test("whose caller breaks off before the target answered ends nothing but itself", async () => {
    const target = await rawTarget(() => {});
    const { session, port } = await setup({ target: target.url });
    const { socket } = rawCaller(port, ask(port));
    await expect.poll(() => target.open.size).toBe(1);
    socket.resetAndDestroy();
    // The target's side goes too, and the point still answers.
    await expect.poll(() => target.open.size).toBe(0);
    const { got } = rawCaller(port, "GET /x HTTP/1.1\r\nHost: evil.example.com\r\nConnection: close\r\n\r\n");
    await expect.poll(() => got.text).toMatch(/^HTTP\/1\.1 403 /);
    expect(session.state().calls[0]!.state).toBe("passed");
  });

  test("that the target refuses gives the caller its status, and closes both sides", async () => {
    const target = await answering("HTTP/1.1 403 Forbidden\r\nContent-Length: 100000\r\n\r\nno");
    const { port } = await setup({ target: target.url });
    const { got } = rawCaller(port, ask(port));
    await expect.poll(() => got.closed).toBe(true);
    expect(got.text).toMatch(/^HTTP\/1\.1 403 Forbidden\r\n/);
    await expect.poll(() => target.open.size).toBe(0);
  });

  test("that the target never answers is given up after the usual time, and an accepted one is not", async () => {
    const target = await rawTarget((s, first) => {
      if (first.startsWith("GET /ws")) s.write("HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n");
      s.on("data", (b) => s.write(b));
    });
    const { port } = await setup({ target: target.url, upstreamMs: 100 });
    const never = rawCaller(port, ask(port).replace("/ws", "/never"));
    await expect.poll(() => never.got.closed).toBe(true);
    const ws = rawCaller(port, ask(port));
    await expect.poll(() => ws.got.text).toMatch(/^HTTP\/1\.1 101 /);
    await wait(300);
    ws.socket.write("hello");
    await expect.poll(() => ws.got.text).toMatch(/hello$/);
  });

  test("that is still open does not keep dp from closing its points", async () => {
    const target = await answering("HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n");
    const { session, port } = await setup({ target: target.url });
    const { got } = rawCaller(port, ask(port));
    await expect.poll(() => got.text).toMatch(/^HTTP\/1\.1 101 /);
    expect(await Promise.race([session.close().then(() => "closed"), wait(1500)])).toBe("closed");
    await expect.poll(() => [got.closed, target.open.size]).toEqual([true, 0]);
  });
});

describe("opening a point", () => {
  test("twice at the same time opens one", async () => {
    const { session } = await setup();
    await session.closePoint(POINT);
    const [a, b] = await Promise.all([session.openPoint(PAY), session.openPoint(PAY)]);
    expect(a.port).toBe(b.port);
    expect(session.state().points).toHaveLength(1);
    await session.closePoint(POINT);
    await expect
      .poll(() =>
        fetch(a.url + "/x").then(
          () => "open",
          () => "closed",
        ),
      )
      .toBe("closed");
  });

  test("while the session closes leaves no listener and writes nothing", async () => {
    const { dir, session } = await setup();
    await session.closePoint(POINT);
    const opening = session.openPoint(PAY).then(
      () => "opened",
      (e: Error) => e.message,
    );
    fs.rmSync(path.join(dir, ".dp"), { recursive: true });
    await session.close();
    expect(await opening).toBe("The testing session is closed.");
    expect(fs.existsSync(path.join(dir, ".dp"))).toBe(false);
  });
});

describe("a waiting page is told", () => {
  test("of the status and the note of a stream that stays open", async () => {
    let answer = () => {};
    const target = await httpTarget((_req, res) => {
      answer = () => {
        res.writeHead(200, { "Content-Type": "text/event-stream" });
        res.write("data: one\n\n");
      };
    });
    const { session, base } = await setup({ target: target.url });
    const leave = new AbortController();
    const stream = fetch(base + "/events", { signal: leave.signal }).catch(() => null);
    await until(session, (x) => x.calls.length === 1);
    await wait(150); // what was new before is told by now
    const waiting = session.wait(session.state().version, 5000);
    const t0 = Date.now();
    answer();
    const s = await waiting;
    expect(Date.now() - t0).toBeLessThan(1000);
    expect(s.calls[0]).toMatchObject({ state: "forwarded", status: 200, note: expect.stringMatching(/event stream/) });
    leave.abort();
    await stream;
  });

  test("when a point closes because the model changed, once", async () => {
    const { c, session } = await setup();
    await wait(150);
    const before = session.state().version;
    const waiting = session.wait(before, 2000);
    await ok(c.patch("/api/elements/payments-service", { runUrl: "" }));
    const t0 = Date.now();
    const other = session.state(); // another page looks
    expect(other.points[0]!.state).toBe("saved");
    expect((await waiting).version).toBe(other.version);
    expect(Date.now() - t0).toBeLessThan(1000);
    expect(other.version).toBe(before + 1);
    expect(session.state().version).toBe(other.version);
  });
});

describe("hidden values", () => {
  test("in the parameters of a path are hidden, put back, and never in an endpoint to add", async () => {
    const raw = jsonMessage("{}", { path: "/cart;jsessionid=S1;v=2/items;token=T1;token=T2?page=1" });
    const shown = maskMessage(raw);
    expect(shown.path).toBe("/cart;jsessionid=•••;v=2/items;token=•••;token=•••?page=1");
    expect(shown.masked).toEqual(["path.jsessionid", "path.token", "path.token"]);
    const { message } = mergeMasked(raw, { path: "/cart;jsessionid=•••;v=3/items;token=•••;token=•••?page=2" });
    expect(message.path).toBe("/cart;jsessionid=S1;v=3/items;token=T1;token=T2?page=2");
    expect(() => mergeMasked(raw, { path: "/cart;v=•••" })).toThrow(/no hidden value there/);
    expect(() => mergeMasked(raw, { path: "/•••" })).toThrow(/no hidden value there/);

    const { session, base } = await setup();
    session.setOptions({ logFile: true });
    await fetch(base + "/basket;jsessionid=S3CRET;v=2/items");
    const [call] = (await until(session, allOver)).calls;
    expect(call).toMatchObject({ path: "/basket;jsessionid=•••;v=2/items", suggested: { path: "/basket/items" } });
  });

  test("in the log file are none of them", async () => {
    const { dir, session, base } = await setup();
    session.setOptions({ logFile: true });
    await fetch(base + "/basket;jsessionid=S3CRET");
    await until(session, allOver);
    expect(fs.readFileSync(path.join(dir, ".dp", "testing-log.jsonl"), "utf-8")).toContain('"path":"/basket;jsessionid=•••"');
  });

  test("in the addresses of Referer and Location are hidden, and put back when they are left", () => {
    const headers: [string, string][] = [
      ["Referer", "http://shop.example/a;jsessionid=S1?token=T1&page=1"],
      ["Location", "https://app.example/cb#access_token=T2&state=x"],
      ["X-Plain", "?page=3"],
      ["Referer", "http://shop.example/a b?page=1"],
    ];
    const raw: RawMessage = { status: 302, headers, body: Buffer.alloc(0) };
    const shown = maskMessage(raw);
    expect(shown.headers).toEqual([
      ["Referer", "http://shop.example/a;jsessionid=•••?token=•••&page=1"],
      ["Location", "https://app.example/cb#access_token=•••&state=x"],
      ["X-Plain", "?page=3"],
      ["Referer", "http://shop.example/a b?page=1"],
    ]);
    expect(shown.masked).toEqual(["header.referer.jsessionid", "header.referer.token", "header.location.access_token"]);
    const added = mergeMasked(raw, { headers: [...shown.headers, ["X-New", "1"]] });
    expect(added.message.headers).toEqual([...headers, ["X-New", "1"]]);
    const changed = shown.headers.map(([k, v]): [string, string] => [k, v.replace("page=1", "page=2")]);
    expect(mergeMasked(raw, { headers: changed }).message.headers[0]![1]).toBe("http://shop.example/a;jsessionid=S1?token=T1&page=2");
    expect(() => mergeMasked(raw, { headers: [["Location", "https://app.example/cb?other=•••"]] })).toThrow(/no hidden value there/);
  });

  const shownText = (body: string | Buffer) => maskMessage(jsonMessage(body));

  test("in a body that starts with a byte order mark are hidden as in any JSON", () => {
    const raw = jsonMessage('\uFEFF{"password":"pw","a":1}');
    const shown = maskMessage(raw);
    expect(shown.bodyKind).toBe("json");
    expect(JSON.parse(shown.body!)).toEqual({ password: "•••", a: 1 });
    expect(JSON.parse(mergeMasked(raw, { body: '{"password":"•••","a":2}' }).message.body.toString())).toEqual({ password: "pw", a: 2 });
  });

  test.each([
    ['{"password": "pw1", "user": "ada",}', '{"password": "•••", "user": "ada",}'],
    ['{"password":"a"b", "user":"ada"}', '{"password":"•••", "user":"ada"}'],
    ['{"a":1}\n{"pin": 1234, "token":null}\n{"token":"T1"}', '{"a":1}\n{"pin": •••, "token":null}\n{"token":"•••"}'],
    ["{password: 'pw1', user: 'ada'}", "{password: '•••', user: 'ada'}"],
    ['{"token": {"value": "T1", "more": ["T2}"]}, "user": "ada",}', '{"token": •••, "user": "ada",}'],
    ['{"user":"ada","password":"pw1', '{"user":"ada","password":"•••'],
    ['{"user":"ada","token":["T1","T2', '{"user":"ada","token":•••'],
    ["user=ada&password=pw1&page=1", "user=ada&password=•••&page=1"],
    ["Authorization: Bearer abc\nX-Page: 1", "Authorization: •••\nX-Page: 1"],
    ['{"url":"http://x/?token=T1&page=1",}', '{"url":"http://x/?token=•••&page=1",}'],
    ['{"user password" : "pw1",}', '{"user password" : "•••",}'],
    ['{"password":"","note":"none",}', '{"password":"","note":"none",}'],
  ])("in a body that should be JSON and is not are hidden by name: %s", (body, text) => {
    const raw = jsonMessage(body);
    const shown = maskMessage(raw);
    expect(shown).toMatchObject({ bodyKind: "text", body: text });
    // An edit beside them puts each back as it was.
    const edited = mergeMasked(raw, { body: ` ${text}` });
    expect(edited.message.body.toString()).toBe(` ${body}`);
  });

  test("in such a body cannot be moved or lost by an edit", () => {
    const raw = jsonMessage('{"token":"T1"}{"token":"T2","note":"n"}');
    const text = maskMessage(raw).body!;
    expect(() => mergeMasked(raw, { body: text.replace('"n"', '"•••"') })).toThrow(/no hidden value there/);
    expect(() => mergeMasked(raw, { body: text.replace('"•••"', '"•••x"') })).toThrow(/no hidden value there/);
    expect(() => mergeMasked(raw, { body: '{"token":"•••"}' })).toThrow(/number of fields called token changed/);
    expect(mergeMasked(raw, { body: '{"token":"mine"}' }).message.body.toString()).toBe('{"token":"mine"}');
    expect(mergeMasked(raw, { body: text.replace('"•••"', '"mine"') }).message.body.toString()).toBe('{"token":"mine"}{"token":"T2","note":"n"}');
  });

  test("in a body of two bytes a character are withheld with the body", () => {
    expect(shownText(Buffer.from('{"password":"pw"}', "utf16le"))).toMatchObject({ body: null, bodyKind: "binary" });
  });

  test("1 MB of anything is masked in a moment, and an edit of it is read as fast", () => {
    const fill = (s: string) => s.repeat(Math.ceil(1_000_000 / s.length)).slice(0, 1_000_000);
    const hostile = [
      " ",
      '"',
      "\\",
      '\\"',
      ":",
      "=",
      '":',
      '":"',
      '\\":',
      "{",
      '{"token":',
      "token:",
      "token: ",
      'token:"',
      "token=\t\n",
      "' ",
      "a",
      "a:",
      'token:"a"b',
      'token:"a" ',
      ";",
      "pin=1&",
      "pin=1,",
    ];
    for (const s of hostile) {
      for (const body of [fill(s), `token${fill(s)}`, `x ${fill(s)}: 1`]) {
        const raw = jsonMessage(body);
        const t0 = performance.now();
        const shown = maskMessage(raw);
        if (shown.body !== null) expect(mergeMasked(raw, { body: ` ${shown.body}` }).message.body.toString() === ` ${body}`).toBe(true);
        expect([s, performance.now() - t0 < 1500]).toEqual([s, true]);
      }
    }
  }, 60_000);

  test("in a long form are put back in a moment", () => {
    const body = "pin=1&".repeat(100_000);
    const raw: RawMessage = { headers: [["Content-Type", "application/x-www-form-urlencoded"]], body: Buffer.from(body) };
    const t0 = performance.now();
    expect(mergeMasked(raw, { body: `${maskMessage(raw).body}&a=1` }).message.body.toString()).toBe(`${body}&a=1`);
    expect(performance.now() - t0).toBeLessThan(1500);
  });
});

describe("hidden values in a second encoding", () => {
  const REAL = "Zq7hunter2Zq7";
  const FORM_TYPE = "application/x-www-form-urlencoded";
  const enc = encodeURIComponent;
  const message = (type: string, body: string, over: Partial<RawMessage> = {}) => jsonMessage(body, { headers: [["Content-Type", type]], ...over });
  const inJson = (value: string) => message("application/json", JSON.stringify({ payload: value, n: 1 }));
  const inForm = (pair: string) => message(FORM_TYPE, `${pair}&n=1`);
  const inQuery = (pair: string) => message(FORM_TYPE, "", { path: `/a?${pair}&n=1` });
  const json = JSON.stringify({ user: { password: REAL } });
  const form = `a=1&token=${REAL}`;
  const address = `/home?token=${REAL}`;

  test.each<[string, RawMessage, string]>([
    ["a form's name with codes in it", inForm(`user%5Bpassword%5D=${REAL}`), "user%5Bpassword%5D=•••&n=1"],
    ["a form's name with codes of codes", inForm(`user%255Bpassword%255D=${REAL}`), "user%255Bpassword%255D=•••&n=1"],
    ["a form's name with brackets", inForm(`user[password][0]=${REAL}`), "user[password][0]=•••&n=1"],
    ["a form's name with dots", inForm(`user.password.value=${REAL}`), "user.password.value=•••&n=1"],
    ["a form's name with a blank", inForm(`user+password+=${REAL}`), "user+password+=•••&n=1"],
    ["a form's name with a broken code", inForm(`%zz%5Bpassword%5D%=${REAL}`), "%zz%5Bpassword%5D%=•••&n=1"],
    ["a query's name with codes in it", inQuery(`user%5Bpassword%5D=${REAL}`), "/a?user%5Bpassword%5D=•••&n=1"],
    ["JSON in a form", inForm(`payload=${enc(json)}`), "payload=•••&n=1"],
    ["JSON in a query", inQuery(`payload=${enc(json)}`), "/a?payload=•••&n=1"],
    ["JSON in a query without a name", inQuery(enc(json)), "/a?•••&n=1"],
    ["an address in a form", inForm(`next=${enc(address)}`), "next=•••&n=1"],
    ["an address in a query", inQuery(`next=${enc(address)}`), "/a?next=•••&n=1"],
    ["an address in an address in a query", inQuery(`next=${enc(`/a?next=${enc(address)}`)}`), "/a?next=•••&n=1"],
    ["an address with a parameter in its path", inQuery(`next=${enc(`/home;jsessionid=${REAL}`)}`), "/a?next=•••&n=1"],
    ["an address with a token behind the #", inQuery(`next=${enc(`https://x/#access_token=${REAL}`)}`), "/a?next=•••&n=1"],
    ["JSON in an address in a form", inForm(`next=${enc(`/home?data=${enc(json)}`)}`), "next=•••&n=1"],
    ["four levels, too many to look through", inQuery(`next=${enc(enc(enc(enc(address))))}`), "/a?next=•••&n=1"],
    ["a parameter of the path", message(FORM_TYPE, "", { path: `/a;next=${enc(address)};n=1/b` }), "/a;next=•••;n=1/b"],
    ["JSON that names itself a form", message(FORM_TYPE, `{"password":"${REAL}&=","n":1}`), '"password": "•••"'],
    ["JSON that names itself text", message("text/plain;charset=UTF-8", `{"password":"${REAL}","n":1}`), '"password": "•••"'],
    ["a form that names itself text", message("text/plain", `user%5Bpassword%5D=${REAL}&n=1`), "user%5Bpassword%5D=•••&n=1"],
    ["JSON in JSON", inJson(json), '"payload": "•••"'],
    ["a list in JSON", inJson(`[1, ${json}]`), '"payload": "•••"'],
    ["JSON in JSON in JSON in JSON", inJson(JSON.stringify({ b: JSON.stringify({ c: json }) })), '"payload": "•••"'],
    ["JSON as a string in JSON", inJson(JSON.stringify(json)), '"payload": "•••"'],
    ["JSON whose quotes are \\u-codes", inJson(json.replaceAll('"', "\\u0022")), '"payload": "•••"'],
    ["JSON that does not parse in JSON", inJson(`{"password":"${REAL}",`), '"payload": "•••"'],
    ["a form in JSON", inJson(form), '"payload": "•••"'],
    ["a form with brackets in JSON", inJson(`user[password]=${REAL}`), '"payload": "•••"'],
    ["an address in JSON", inJson(`https://x${address}`), '"payload": "•••"'],
    ["an address in an address in JSON", inJson(`https://x/?next=${enc(address)}`), '"payload": "•••"'],
    ["a name with codes in JSON", message("application/json", JSON.stringify({ "user%5Bpassword%5D": REAL, "user[pin]": REAL, n: 1 })), '"user[pin]": "•••"'],
    ["an address in a list in JSON", message("application/json", JSON.stringify({ list: ["a", address], n: 1 })), '"•••"\n'],
  ])("%s", (_what, raw, seen) => {
    const shown = maskMessage(raw);
    expect(JSON.stringify(shown)).not.toContain("hunter");
    expect(`${shown.path} ${shown.body}`).toContain(seen);
    expect(shown.masked.length).toBeGreaterThan(0);
    // A change beside it keeps the real value.
    const inBody = raw.body.length > 0;
    const to = (t: string) => t.replace(/n("?[:=] ?)1/, "n$12");
    const { message: real } = mergeMasked(raw, inBody ? { body: to(shown.body!) } : { path: to(shown.path!) });
    const was = raw.body.toString();
    expect(inBody ? real.body.toString() : real.path).toBe(to(inBody ? was : raw.path!));
    // And "•••" in a field that hid nothing is refused.
    const moved = (t: string) => t.replace(/n("?)(: |=)1/, (_all, q: string, sign: string) => (q ? `n": "•••"` : `n${sign}•••`));
    expect(() => mergeMasked(raw, inBody ? { body: moved(shown.body!) } : { path: moved(shown.path!) })).toThrow(/no hidden value there/);
  });

  test("a header that is an address, and the fields of Referer and Location", () => {
    const headers: [string, string][] = [
      ["X-Original-Url", address],
      ["Referer", `http://x/?next=${enc(address)}&n=1`],
      ["Location", `http://x/#${enc(json)}`],
      ["X-Signature", "abc=="],
    ];
    const raw: RawMessage = { status: 302, headers, body: Buffer.alloc(0) };
    const shown = maskMessage(raw);
    expect(shown.headers.map(([, v]) => v)).toEqual(["•••", "http://x/?next=•••&n=1", "http://x/#•••", "abc=="]);
    const changed = shown.headers.map(([k, v]): [string, string] => [k, v.replace("n=1", "n=2")]);
    expect(mergeMasked(raw, { headers: changed }).message.headers).toEqual(headers.map(([k, v]) => [k, v.replace("n=1", "n=2")]));
  });

  test("JSON that does not parse is withheld when a value in it is in another encoding", () => {
    expect(maskMessage(jsonMessage(`{"next":"${enc(address)}","n":1,}`))).toMatchObject({ body: null, bodyKind: "binary" });
    const raw = jsonMessage(`{"payload":${JSON.stringify(JSON.stringify({ password: `a,"b"}\\`, n: 1 }))},}`);
    expect(maskMessage(raw).body).toBe('{"payload":"{\\"password\\":\\"•••\\",\\"n\\":1}",}');
    expect(mergeMasked(raw, { body: maskMessage(raw).body!.replace("1}", "2}") }).message.body.toString()).toBe(raw.body.toString().replace("1}", "2}"));
  });

  test("a plain text that looks like a pair, such as Base64, is sent as it was typed", () => {
    const edit = (type: string, from: string, to: string) => mergeMasked(message(type, from), { body: to }).message.body.toString("utf-8");
    expect(edit("text/plain", "a+b/cdE=", "a+b/cdF=")).toBe("a+b/cdF=");
    expect(edit("text/plain", `limit=10,20&token=${REAL}`, "limit=10,30&token=•••")).toBe(`limit=10,30&token=${REAL}`);
    expect(edit("application/x-www-form-urlencoded", "note=x", "note=a, b")).toBe("note=a%2C+b");
  });

  test("what holds no secret stays as it is, prose and addresses too", () => {
    const plain = {
      note: "please reset the password",
      more: "Password: must be changed. Is the token valid? Yes; see #3.",
      address: "https://x/reset-password?page=1&q=a%20b#top",
      inside: `/home?next=${enc("/a?page=1&q=100%")}`,
      json: JSON.stringify({ user: "ada", token: null, password: "", pages: [1, 2] }),
      form: "a=1&token=&b=2",
      sum: "1+1=2",
    };
    expect(JSON.parse(maskMessage(jsonMessage(JSON.stringify(plain))).body!)).toEqual(plain);
    const pairs = Object.entries(plain).map(([k, v]) => `${k}=${enc(v)}`);
    expect(maskMessage(message(FORM_TYPE, pairs.join("&"))).body).toBe(pairs.join("&"));
    for (const text of ["[INFO] the token: refreshed", "a password, please", "id;token\n1;abc", "<password>x</password>"]) expect(maskMessage(message("text/plain", text)).body).toBe(text);
  });

  test("the bytes of a form stay when a field beside them is changed", () => {
    const raw = message(FORM_TYPE, "name=J%F6rg+M%zz&password=p%E9%20s+s&page=1");
    expect(maskMessage(raw).body).toBe("name=J%F6rg+M%zz&password=•••&page=1");
    expect(mergeMasked(raw, { body: "name=J%F6rg+M%zz&password=•••&page=2 é" }).message.body.toString()).toBe("name=J%F6rg+M%zz&password=p%E9%20s+s&page=2+%C3%A9");
  });

  test("in the run log, and the target gets the real one when the call goes on, changed beside it or not", async () => {
    const { c, session, base, received } = await setup();
    session.setBreakpoints([bp()]);
    const calls: [string, string, string][] = [
      ["/api/payments", FORM_TYPE, `user%5Bpassword%5D=${REAL}&n=1`],
      ["/api/payments", "application/json", JSON.stringify({ payload: json, n: 1 })],
      ["/api/payments", FORM_TYPE, `payload=${enc(json)}&n=1`],
      [`/api/payments?next=${enc(address)}&n=1`, "application/json", "{}"],
    ];
    for (const [where, type, body] of calls) {
      for (const change of [false, true]) {
        const sent = post(base, body, where, { "Content-Type": type });
        const id = await paused(session);
        const text = JSON.stringify([await ok(c.get(`/api/testing/calls/${id}`)), await ok(c.get("/api/testing"))]);
        expect(text).toContain("•••");
        expect(text).not.toContain("hunter");
        const to = (t: string) => (change ? t.replace(/n("?[:=] ?)1/, "n$12") : t);
        const { request } = session.detail(id);
        session.release(id, { do: "continue", request: { path: to(request.path!), body: to(request.body!) } });
        await sent;
        const got = received.at(-1)!;
        expect([got.path, got.body]).toEqual([to(where), to(body)]);
      }
    }
  });

  test("1 MB of codes in codes is looked through in a moment", () => {
    const fill = (s: string) => s.repeat(Math.ceil(1_000_000 / s.length)).slice(0, 1_000_000);
    const wrap = (text: string, by: (t: string) => string) => {
      while (text.length < 500_000) text = by(text);
      return text;
    };
    const bodies: [string, string][] = [
      ["%25", fill("%25")],
      ["%41", fill("%41")],
      ["%253D", fill("%253D")],
      ["%zz", fill("%zz")],
      ["a=%3D&", fill("a=%3D&")],
      ["a%5B=%7B&", fill("a%5B=%7B&")],
      ["a.a.", fill("a.a.")],
      ["[", fill("[")],
      ["\\u0022", fill("\\u0022")],
      ["\\u005c", fill("\\u005c")],
      ['\\"a\\":', fill('\\"a\\":')],
      ['\\"pin\\":\\"', fill('\\"pin\\":\\"')],
      ['"pin":{\\"', fill('"pin":{\\"')],
      ["pin=", fill("pin=")],
      ["%22pin%22%3A", fill("%22pin%22%3A")],
      ["JSON in JSON", wrap('{"a":"b=1"}', (t) => JSON.stringify({ a: t }))],
      ["codes of codes", wrap("a=1&b=%", (t) => `a=${enc(t)}`)],
      ["a name of a second password", `{"${fill("passconfirm")}!":1}`],
      ["many small ones", JSON.stringify(Array.from({ length: 150_000 }, () => "{:}"))],
      ["many addresses", JSON.stringify(Array.from({ length: 30_000 }, () => "/a?b=%2Fc%3Fd%3D1"))],
    ];
    const slow: string[] = [];
    for (const [what, text] of bodies) {
      const raws = [
        message("text/plain", text),
        message(FORM_TYPE, text),
        jsonMessage(text),
        jsonMessage(JSON.stringify({ a: text })),
        message(FORM_TYPE, `a=${text}`),
        message(FORM_TYPE, "", { path: `/a;b=${text.slice(0, 200_000)}?${text.slice(0, 200_000)}` }), // Node takes 16 KB
      ];
      const time = (raw: RawMessage, i: number): number => {
        const t0 = performance.now();
        const shown = maskMessage(raw);
        if (shown.body) expect(mergeMasked(raw, { body: shown.bodyKind === "form" ? `${shown.body}&z=1` : ` ${shown.body}` }).edited).toBe(true);
        if (i === 5) expect(mergeMasked(raw, { path: `${shown.path}&z=1` }).message.path === `${raw.path}&z=1`).toBe(true);
        return performance.now() - t0;
      };
      raws.forEach((raw, i) => {
        let ms = time(raw, i);
        for (let again = 0; ms > 1500 && ms < 10_000 && again < 2; again++) ms = Math.min(ms, time(raw, i)); // a busy computer is no slow code
        if (process.env.SHOW_MS) console.log(what, i, Math.round(ms));
        if (ms > 1500) slow.push(`${what} ${i}: ${Math.round(ms)} ms`);
      });
    }
    expect(slow).toEqual([]);
  }, 120_000);
});

describe("an edit beside a hidden value", () => {
  const REAL = "Zx9Qk7";
  const message = (type: string, body: string, over: Partial<RawMessage> = {}) => jsonMessage(body, { headers: [["Content-Type", type]], ...over });
  const typed = (type: string) => ({ headers: [["Content-Type", type]] as [string, string][] });
  const FORM = "application/x-www-form-urlencoded";

  test.each<[string, RawMessage, Parameters<typeof mergeMasked>[1]]>([
    ["another type alone", message("application/json", `["ok",{"access_token":"${REAL}"}]`), typed("text/plain")],
    ["another type, under which a & ends a value", message("application/json", `["ok",{"access_token":"a&x=${REAL}"}]`), typed("application/x-www-form-urlencoded")],
    ["a text around a form that calls itself text", message("text/plain", `a=1&password=${REAL}`), { body: "< &a=1&password=•••" }],
    ["a word before JSON that does not parse, and another type", message("application/json", `{password: ${REAL},}`), { ...typed("text/plain"), body: "x {password: •••,}" }],
    ["the quotes of a value with a line break taken away", message("application/json", `{"password":"a\n${REAL}",}`), { body: '{"password":•••,}' }],
    ["the value within the text of another field", message("application/json", `{password: ${REAL},}`), { body: '{"note":"password: •••&x=1"}' }],
    ["••• in the codes of a form, and another type", message(FORM, `user=a&password=${REAL}`), { ...typed("text/plain"), body: `&user=a&password=${encodeURIComponent("•••")}` }],
    ["••• in the codes of JSON, and another type", message("application/json", `["ok",{"token":"${REAL}"}]`), { ...typed("text/plain"), body: '["ok",{"token":"\\u2022\\u2022\\u2022"}]' }],
    ["quotes around a list, so that its codes stand outside", message("application/json", '{"secrets":["a1","\\u043f\\u0430\\u0440"]}\n{"n":1}'), { body: '{"secrets":"•••"}\n{"n":1}' }],
    ["quotes around a list with zeros", message("application/json", '{"tokens":["a1","0000"],}'), { body: '{"tokens":"•••",}' }],
    ["quotes around a list with a word of JSON", message("application/json", '{"tokens":["a1",true],}'), { body: '{"tokens":"•••",}' }],
    ["no quotes around codes with a & between them", message("application/json", '{"token":"ab&%41=%42%43",}'), { body: '{"token":•••,}' }],
    ["another type, for a field that JSON has twice", message("application/json", `["ok",{"password":"${REAL}","password":""}]`), typed("text/plain")],
  ])("is refused when dp would show the value after it: %s", (_what, raw, edit) => {
    expect(JSON.stringify(maskMessage(raw))).not.toContain(REAL);
    expect(() => mergeMasked(raw, edit)).toThrow(/After this change dp would show what it hides of the body/);
  });

  test("shows a body that was withheld only as JSON that can be read", () => {
    const bodies = [`["ok",${nested(120, `{"password":"${REAL}"}`)}]`, `--x\nname="password"\n\n${REAL}`, `password: ${REAL}`, `["ok",{"token":"a&x=${REAL}"}]`, `a;password:${REAL}=1`, "a,b\n1,2"];
    for (const body of bodies) {
      for (const from of ["multipart/form-data; boundary=x", "application/octet-stream", "image/png"]) {
        const raw = message(from, body);
        expect(maskMessage(raw).body).toBeNull();
        for (const to of ["text/plain", FORM]) expect(() => mergeMasked(raw, typed(to)), `${body} as ${to}`).toThrow(/dp does not show this body, and after this change it would/);
      }
    }
    // Two changes, one after the other, are no way around it.
    const hiddenNow = mergeMasked(message("application/json", `password: ${REAL}`), typed("image/png")).message;
    for (const to of ["text/plain", FORM, "application/json"]) expect(() => mergeMasked(hiddenNow, typed(to))).toThrow(/dp does not show this body/);
    const readable = mergeMasked(message("image/png", `["ok",{"token":"${REAL}"}]`), typed("application/json")).message;
    expect(maskMessage(readable).body).toBe(JSON.stringify(["ok", { token: "•••" }], null, 2));
    expect(() => mergeMasked(readable, typed("text/plain"))).toThrow(/After this change dp would show/);
  });

  test("says nothing about a value that has no letter or digit to change", () => {
    for (const real of ["0000", "0", "0e0", "%30%31", "\\u0041", "-.-", "true"]) {
      const raw = message("application/json", `{"pin":${real},}`);
      expect(maskMessage(raw).body).toBe('{"pin":•••,}');
      expect(() => mergeMasked(raw, { ...typed("text/plain"), body: 'x {"pin":•••}' }), real).toThrow(/After this change dp would show/);
      expect(mergeMasked(raw, { body: '{"pin":•••,"a":1,}' }).message.body.toString()).toBe(`{"pin":${real},"a":1,}`);
    }
    // Mended JSON with a value that has nothing to change.
    expect(mergeMasked(message("application/json", '{"tokens":[],"a":1,}'), { body: '{"tokens":•••,"a":1}' }).message.body.toString()).toBe('{"tokens":[],"a":1}');
    expect(mergeMasked(message("application/json", '{"pin":0,"a":1,}'), { body: '{"pin":•••,"a":1}' }).message.body.toString()).toBe('{"pin":0,"a":1}');
  });

  test("keeps no hidden header under a name that would show it", () => {
    const card = "4111222233334444";
    const raw = jsonMessage("{}", { headers: [["X-CustomersPAN", card]] });
    expect(maskMessage(raw).headers).toEqual([["X-CustomersPAN", "•••"]]);
    expect(() => mergeMasked(raw, { headers: [["X-CustomerSpan", "•••"]] })).toThrow(/Under the name X-CustomerSpan dp would show the hidden value/);
    expect(mergeMasked(raw, { headers: [["x-customerspan", "•••"]] }).message.headers).toEqual([["x-customerspan", card]]);
  });

  test("is made when nothing comes into sight", () => {
    // Mended JSON: the value is hidden before and after, as text and as JSON.
    const broken = message("application/json", '{"pin": 1234, "a": 1,}');
    expect(maskMessage(broken).body).toBe('{"pin": •••, "a": 1,}');
    expect(mergeMasked(broken, { body: '{"pin": •••, "a": 1}' }).message.body.toString()).toBe('{"pin": 1234, "a": 1}');
    const large = message("application/json", '{"pin": 1e5, "a": 1,}');
    expect(mergeMasked(large, { body: '{"pin": •••, "a": 1}' }).message.body.toString()).toBe('{"pin": 1e5, "a": 1}');
    const odd = message("application/json", '{"password":"a"b", "user":"ada"}');
    expect(mergeMasked(odd, { body: '{"password":"•••", "user":"eve"}' }).message.body.toString()).toBe('{"password":"a"b", "user":"eve"}');
    // Another type that reads the same, or that does not show the body, and a value that a person typed.
    const json = message("application/json", `{"password":"${REAL}"}`);
    expect(mergeMasked(json, typed("application/problem+json")).edited).toBe(true);
    expect(mergeMasked(json, typed("image/png")).edited).toBe(true);
    const list = message("application/json", `["ok",{"password":"${REAL}"}]`);
    expect(mergeMasked(list, { ...typed("text/plain"), body: '["ok",{"password":"mine"}]' }).message.body.toString()).toContain("mine");
    expect(mergeMasked(message("application/octet-stream", `{"password":"${REAL}"}`), typed("application/json")).edited).toBe(true);
  });

  test("puts no value back when there were several of a name and one is gone", () => {
    const [A, B] = [`${REAL}a`, `${REAL}b`];
    const query = jsonMessage("{}", { path: `/x;token=${A}/y;token=${B}?token=${A}&token=${B}&page=1&q=1&q=2` });
    expect(maskMessage(query).path).toBe("/x;token=•••/y;token=•••?token=•••&token=•••&page=1&q=1&q=2");
    for (const path of ["/x;token=•••/y;token=•••?token=•••&page=1", "/y;token=•••?token=•••&token=•••", "/x;token=•••/y;token=•••?token=•••&token=•••&token=mine"])
      expect(() => mergeMasked(query, { path }), path).toThrow(/The number of (fields query|parameters path).token changed/);
    expect(mergeMasked(query, { path: "/x;token=•••/z;token=•••?token=•••&page=2&token=mine&q=2" }).message.path).toBe(`/x;token=${A}/z;token=${B}?token=${A}&page=2&token=mine&q=2`);
    const form = message(FORM, `password=${A}&password=${B}&n=1`);
    expect(() => mergeMasked(form, { body: "password=•••&n=1" })).toThrow(/The number of fields body.password changed/);
    expect(mergeMasked(form, { body: "password=&password=•••&n=1" }).message.body.toString()).toBe(`password=&password=${B}&n=1`);
    // One more of a name that was there once is no question.
    expect(mergeMasked(message(FORM, `token=${A}`), { body: "token=•••&token=mine" }).message.body.toString()).toBe(`token=${A}&token=mine`);
    const code = encodeURIComponent(JSON.stringify({ password: REAL }));
    expect(() => mergeMasked(message(FORM, `${code}&${code}1&n=1`), { body: "•••&n=1" })).toThrow(/The number of values without a name in the body changed/);
    const cookies = jsonMessage("{}", {
      headers: [
        ["Set-Cookie", `a=${A}`],
        ["Set-Cookie", `b=${B}`],
        ["X-A", "1"],
      ],
    });
    const headers = (...h: [string, string][]) => ({ headers: h });
    expect(() => mergeMasked(cookies, headers(["Set-Cookie", "•••"], ["X-A", "1"]))).toThrow(/The number of headers Set-Cookie changed/);
    expect(mergeMasked(cookies, headers(["Set-Cookie", "gone=1"], ["Set-Cookie", "•••"])).message.headers).toEqual([
      ["Set-Cookie", "gone=1"],
      ["Set-Cookie", `b=${B}`],
    ]);
    expect(mergeMasked(cookies, headers(["X-A", "2"])).message.headers).toEqual([["X-A", "2"]]);
  });

  test("sends no hidden value to another address", () => {
    const at = (value: string): RawMessage => ({ status: 302, headers: [["Location", value]], body: Buffer.alloc(0) });
    const to = (value: string) => ({ headers: [["Location", value]] as [string, string][] });
    const signIn = at(`https://app.example/cb?access_token=${REAL}&page=1#id_token=${REAL}`);
    expect(maskMessage(signIn).headers[0]![1]).toBe("https://app.example/cb?access_token=•••&page=1#id_token=•••");
    for (const elsewhere of [
      "https://evil.example/",
      "http://app.example/",
      "https://app.example:81/",
      "https://ada:x@app.example/",
      "https://app.example@evil.example/",
      "//evil.example/",
      "/\\evil.example/",
      "https://app.example\\@evil.example/",
      "https://app.example\\.evil.example/",
      "https:app.example/",
      "https://app.example\t@evil.example/",
      "app:/",
      "https:evil.example/",
      "",
    ]) {
      expect(() => mergeMasked(signIn, to(`${elsewhere}cb?access_token=•••`)), elsewhere).toThrow(/goes to another address/);
      expect(() => mergeMasked(signIn, to(`${elsewhere}cb#id_token=•••`)), elsewhere).toThrow(/goes to another address/);
    }
    for (const elsewhere of ["http:evil.example/cb", "https:evil.example/cb", "//evil.example/cb", "/\t/evil.example/cb", " //evil.example/cb"])
      expect(() => mergeMasked(at(`/cb?token=${REAL}`), to(`${elsewhere}?token=•••`)), elsewhere).toThrow(/goes to another address/);
    // A browser reads 012 as 10, and another program as 12.
    expect(() => mergeMasked(at(`http://10.0.0.5/cb?token=${REAL}`), to("http://012.0.0.5/cb?token=•••"))).toThrow(/goes to another address/);
    expect(mergeMasked(signIn, to("https://app.example/other?access_token=•••&page=2")).message.headers[0]![1]).toBe(`https://app.example/other?access_token=${REAL}&page=2`);
    expect(mergeMasked(at(`/cb?token=${REAL}`), to("/other?token=•••")).message.headers[0]![1]).toBe(`/other?token=${REAL}`);
    expect(mergeMasked(signIn, to("https://evil.example/cb?access_token=mine")).message.headers[0]![1]).toBe("https://evil.example/cb?access_token=mine");
  });

  test("sends no hidden value to another address that stands in a body", () => {
    const text = message("text/plain", `https://app.example/cb?page=1&token=${REAL}`);
    expect(maskMessage(text).body).toBe("https://app.example/cb?page=1&token=•••");
    for (const to of ["https://evil.example/cb?page=1", "//evil.example/cb?page=1", "https:evil.example/cb?page=1", "/\\evil.example/cb?page=1", "https://app.example\\@evil.example/cb?page=1"])
      for (const mask of ["•••", encodeURIComponent("•••")]) expect(() => mergeMasked(text, { body: `${to}&token=${mask}` }), to).toThrow(/goes to another address/);
    expect(mergeMasked(text, { body: "https://app.example/other?page=2&token=•••" }).message.body.toString()).toBe(`https://app.example/other?page=2&token=${REAL}`);
    expect(mergeMasked(text, { body: "https://evil.example/cb?page=1&token=mine" }).message.body.toString()).toBe("https://evil.example/cb?page=1&token=mine");
    const broken = message("application/json", `{"url":"http://x/?token=${REAL}&page=1",}`);
    expect(() => mergeMasked(broken, { body: '{"url":"http://evil.example/?token=•••&page=1",}' })).toThrow(/goes to another address/);
    expect(mergeMasked(broken, { body: '{"url":"http://x/?token=•••&page=2",}' }).message.body.toString()).toBe(`{"url":"http://x/?token=${REAL}&page=2",}`);
    const field = message("application/json", `{"token":"${REAL}","n":1,}`);
    expect(() => mergeMasked(field, { body: '{"next":"https://evil.example/?token=•••&x=1","n":1,}' })).toThrow(/goes to another address/);
    // An address beside a hidden field is none of its business.
    expect(mergeMasked(field, { body: '{"token":"•••","next":"https://other.example/","n":1,}' }).message.body.toString()).toBe(`{"token":"${REAL}","next":"https://other.example/","n":1,}`);
    const form = message(FORM, `next=https://a/&token=${REAL}`);
    expect(mergeMasked(form, { body: "next=https://b/&token=•••" }).message.body.toString()).toContain(`token=${REAL}`);
  });

  test("none of 20,000 random ones, nor one more after it, brings a value into sight or to another host", () => {
    let seed = 20261228;
    const upTo = (n: number) => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) >>> 8) % n;
    const pick = <T>(a: readonly T[]): T => a[upTo(a.length)]!;
    const types = ["application/json", "text/plain", FORM, "text/html", "", "image/png", "multipart/form-data"];
    const spelled = ["•••", "•••", "•••", encodeURIComponent("•••"), "\\u2022\\u2022\\u2022"];
    const secrets = [
      `"password":"${REAL}"`,
      `"token": ${REAL}`,
      `password=${REAL}`,
      `"pin":"a,${REAL}"`,
      `token=a,${REAL}`,
      `"note":"token=${REAL}"`,
      `%22password%22%3A%22${REAL}%22`,
      `{"token":{"v":"${REAL}"}}`,
      `password=x}${REAL}`,
      `'pin': 'a"${REAL}'`,
    ];
    const around = [
      (x: string) => `{${x},"z":1}`,
      (x: string) => `["ok",{${x}}]`,
      (x: string) => `a=1&${x}&b=2`,
      (x: string) => x,
      (x: string) => `{${x},}`,
      (x: string) => `${x}=`,
      (x: string) => `{"q":${JSON.stringify(x)}}`,
    ];
    const paths = [`token=${REAL}`, `cart;jsessionid=${REAL}`, `cart%3Bjsessionid=${REAL}`, `go%2F%3Faccess_token%3D${REAL}`, "a", "42"];
    const queries = [`token=${REAL}`, "a=1", `%7B%22password%22%3A%22${REAL}%22%7D=`, `q=token%3D${REAL}`];
    const signs = ["{", "}", "[", "]", "&", ",", "a=1", '"a":1', "\n", "<", "x", '"', "'", ":", "=", "\\", ";", "/", "?", "#", "//", "%3B", "%22"];
    const changed = (text: string): string => {
      let t = text.replace(/•••/g, () => pick(spelled));
      for (let i = upTo(3); i >= 0; i--) {
        const at = upTo(t.length + 1);
        t = upTo(4) ? t.slice(0, at) + pick(signs) + t.slice(at) : t.slice(0, at) + t.slice(at + 1 + upTo(3));
      }
      return t;
    };
    const headersOf = (type: string, location: string): [string, string][] => [...(type ? [["Content-Type", type] as [string, string]] : []), ["Location", location]];
    let made = 0;
    let twice = 0;
    let shownAnyway = 0;
    const edited = (raw: RawMessage): RawMessage | null => {
      const shown = maskMessage(raw);
      const part = upTo(3);
      const edit =
        part === 0
          ? { path: changed(shown.path!) }
          : {
              headers: headersOf(upTo(2) ? pick(types) : (raw.headers.find(([k]) => k === "Content-Type")?.[1] ?? ""), part === 1 ? changed(shown.headers.at(-1)![1]) : shown.headers.at(-1)![1]),
              ...(part === 2 && shown.body !== null ? { body: changed(shown.body) } : {}),
            };
      let after: RawMessage;
      try {
        after = mergeMasked(raw, edit).message;
      } catch (e) {
        expect(String(e)).toContain("ModelError");
        return null;
      }
      expect(JSON.stringify(maskMessage(after)), JSON.stringify({ raw: { ...raw, body: raw.body.toString() }, edit })).not.toContain(REAL);
      return after;
    };
    for (let i = 0; i < 20_000; i++) {
      const location = `${pick(["https://app.example", ""])}/${pick(paths)}?${pick(queries)}#${pick(queries)}`;
      const raw: RawMessage = { method: "POST", path: `/${pick(paths)}/${pick(paths)}?${pick(queries)}`, headers: headersOf(pick(types), location), body: Buffer.from(pick(around)(pick(secrets))) };
      const shown = maskMessage(raw);
      // Text that is neither JSON nor a form is shown as it is.
      if (JSON.stringify(shown).includes(REAL)) {
        expect(shown.bodyKind).toBe("text");
        shownAnyway++;
        continue;
      }
      for (let after = edited(raw), step = 0; after && step < 2; after = edited(after), step++) {
        if (step) twice++;
        else made++;
        const goes = after.headers.at(-1)![1];
        if (goes.includes(REAL)) expect(new URL(goes, "https://dp.example").host).toBe(new URL(location, "https://dp.example").host);
      }
    }
    expect(twice).toBeGreaterThan(1_000);
    expect(made).toBeGreaterThan(4_000);
    expect(shownAnyway).toBeLessThan(10_000);
  });
});

describe("a secret where a name or a path is", () => {
  const REAL = "Zx9Qk7";
  const code = encodeURIComponent(JSON.stringify({ password: REAL }));

  test("JSON sent as the name of a pair is hidden with it, in a form and in a query, and never named", () => {
    for (const pair of [`${code}=`, `${code}=1`, code]) {
      const raw = jsonMessage(`${pair}&page=1`, { path: `/a?${pair}&page=1`, headers: [["Content-Type", "application/x-www-form-urlencoded"]] });
      const shown = maskMessage(raw);
      expect(shown).toMatchObject({ path: "/a?•••&page=1", body: "•••&page=1", masked: ["query", "body"] });
      const { message } = mergeMasked(raw, { path: "/b?•••&page=2", body: "•••&page=2" });
      expect([message.path, message.body.toString()]).toEqual([`/b?${pair}&page=2`, `${pair}&page=2`]);
    }
  });

  test("a JSON body with one in the name of a field is withheld", () => {
    for (const key of [`{"password":"${REAL}"}`, `/home?token=${REAL}`]) expect(maskMessage(jsonMessage(JSON.stringify({ a: 1, [key]: 2 })))).toMatchObject({ body: null, bodyKind: "binary" });
    expect(maskMessage(jsonMessage('{"a:b":1,"/home?page=1":2}')).body).toContain("/home?page=1");
  });

  test("a value without quotes is hidden to its end", () => {
    const text = (body: string) => maskMessage(jsonMessage(body)).body;
    expect(text("user=a&password=pa,ss}w]rd&page=1")).toBe("user=a&password=•••&page=1");
    expect(text("{user: ada, password: pa,ss}w, page: 1}")).toBe("{user: ada, password: •••, page: 1}");
    expect(text("{user: ada, password: pa&ss}")).toBe("{user: ada, password: •••}");
    expect(text("password: pa&ss&page=1")).toBe("password: •••&page=1");
    expect(text('{"pin": 1234}\n{"a":[{"pin":5}, {"pin":6}]}\n{,')).toBe('{"pin": •••}\n{"a":[{"pin":•••}, {"pin":•••}]}\n{,');
  });

  test("a segment of a path is hidden whole, put back in its place, and stands as :id in an endpoint to add", async () => {
    const raw = jsonMessage("{}", { path: `/reset/token=${REAL}/cart%3Bjsessionid=${REAL}/a;token=${REAL}?page=1` });
    const shown = maskMessage(raw);
    expect(shown).toMatchObject({ path: "/reset/•••/•••/a;token=•••?page=1", masked: ["path", "path", "path.token"] });
    expect(mergeMasked(raw, { path: "/new/•••/•••/b;token=•••?page=2" }).message.path).toBe(`/new/token=${REAL}/cart%3Bjsessionid=${REAL}/b;token=${REAL}?page=2`);
    // A parameter with a secret in its name is in the segment that is hidden, and is not named.
    expect(maskMessage(jsonMessage("{}", { path: `/a;token%3D${REAL}=1/b` }))).toMatchObject({ path: "/•••/b", masked: ["path"] });
    expect(() => mergeMasked(raw, { path: "/reset/•••/a;token=•••" })).toThrow(/no hidden value there/);
    expect(() => mergeMasked(raw, { path: "/reset/•••/•••x/a" })).toThrow(/no hidden value there/);
    expect(maskMessage(jsonMessage("{}", { headers: [["Referer", `https://app.example/reset/token=${REAL}`]] })).headers[0]![1]).toBe("https://app.example/reset/•••");

    const { dir, session, base } = await setup();
    session.setOptions({ logFile: true });
    await fetch(`${base}/reset/token=${REAL}`);
    const [call] = (await until(session, allOver)).calls;
    expect(call).toMatchObject({ path: "/reset/•••", suggested: { path: "/reset/:id" } });
    expect(fs.readFileSync(path.join(dir, ".dp", "testing-log.jsonl"), "utf-8")).not.toContain(REAL);
  });

  test("an endpoint that dp finds or suggests for a call says nothing about a hidden value", async () => {
    const pins = Array.from({ length: 20 }, (_, i) => ({ method: "*", path: `/a;pin=${1000 + i}` }));
    const { c, session, port } = await setup();
    await ok(c.patch(`/api/relationships/${encodeURIComponent(PAY)}`, { endpoints: [...pins, { method: "GET", path: "/known/:id" }] }));
    for (const at of ["/a;pin=1007", `/x;token=ab\\${REAL}`, `/known/token=${REAL}`]) rawCaller(port, `GET ${at} HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nConnection: close\r\n\r\n`);
    const { calls } = await until(session, (u) => u.calls.length === 3 && allOver(u));
    expect(calls.sort((a, b) => a.path.localeCompare(b.path)).map((c) => [c.path, c.endpoint?.path ?? null, c.suggested?.path ?? null])).toEqual([
      ["/a;pin=•••", null, "/a"],
      ["/known/•••", "/known/:id", null],
      ["/x;token=•••", null, "/x"],
    ]);
  });

  test("names of a second password, a passphrase and a private key count", () => {
    const names = [
      "password2",
      "password_confirmation",
      "passwordConfirm",
      "newPassword",
      "password_hash",
      "pwd",
      "db_pwd",
      "passphrase",
      "private_key",
      "privateKey",
      "access_key",
      "awsAccessKey",
      "passcode",
    ];
    const shown = JSON.parse(maskMessage(jsonMessage(JSON.stringify(Object.fromEntries(names.map((n) => [n, REAL]))))).body!) as Record<string, string>;
    expect(Object.values(shown)).toEqual(names.map(() => "•••"));
    const plain = { private: true, passed: 1, password_rules: "long", publicKey: "k", accessKeyId: "a", allowCredentials: true };
    expect(JSON.parse(maskMessage(jsonMessage(JSON.stringify(plain))).body!)).toEqual(plain);
    const cors: [string, string][] = [["Access-Control-Allow-Credentials", "true"]];
    expect(maskMessage(jsonMessage("{}", { headers: cors })).headers).toEqual(cors);
  });
});

describe("memory", () => {
  test("the names of hidden fields that stay with a dropped message are cut", () => {
    const kept = new KeptMessage(jsonMessage(`{"${"k".repeat(300_000)}":{"pin":1},"pin":2}`));
    kept.drop([]);
    expect(kept.shown().masked).toEqual([expect.stringMatching(/^body\.k+…$/), "body.pin"]);
    expect(kept.shown().masked[0]!.length).toBe(200);
    expect(MASKED_KEPT).toBe(100);
  });

  test("large headers and paths count for the log's limit, and ordinary ones do not", () => {
    const big = "h".repeat(15_000);
    const small = new KeptMessage(jsonMessage("{}", { path: "/api/payments?page=1", headers: Array.from({ length: 20 }, (_, i): [string, string] => [`X-Header-${i}`, "v".repeat(100)]) }));
    expect(small.size).toBe(2);
    const large = new KeptMessage(jsonMessage("{}", { headers: [["X-Big", big]] }));
    expect(large.size).toBeGreaterThan(10_000);
    large.drop([]);
    // Its headers stay, so they go on counting.
    expect(large.size).toBeGreaterThan(10_000);
    expect(large.shown().headers).toEqual([["X-Big", big]]);
  });

  test("bodies make room for the large headers of many calls, and the log stays within its limit", async () => {
    const { session } = await setup();
    const inside = session as unknown as {
      points: Map<string, unknown>;
      add(p: unknown, target: URL, m: RawMessage): { call: TestCall };
      finish(r: unknown, state: string): void;
      recs: { request: { size: number } }[];
    };
    const p = inside.points.get(POINT);
    for (let i = 0; i < 1000; i++) {
      const message = jsonMessage(Buffer.alloc(30_000, 32), {
        headers: [
          ["Content-Type", "application/json"],
          ["X-Big", "h".repeat(14_000)],
        ],
      });
      inside.finish(inside.add(p, new URL("http://127.0.0.1:1/"), message), "done");
    }
    expect(inside.recs.reduce((n, r) => n + r.request.size, 0)).toBeLessThanOrEqual(MAX_LOG_BYTES);
    expect(session.detail("c1").request).toMatchObject({ bodyKind: "dropped", headers: [expect.anything(), ["X-Big", expect.stringMatching(/^h{14000}$/)]] });
    expect(session.detail("c1000").request.bodyKind).not.toBe("dropped");
  }, 20_000);

  test("the state holds the start of a long path, and the call the whole of it", async () => {
    const { session, base, received } = await setup();
    const long = `/files/${"part/".repeat(2000)}end`;
    await fetch(base + long);
    const [call] = (await until(session, allOver)).calls;
    expect([call!.path.length, call!.path.at(-1)]).toEqual([SHOWN_PATH_MAX, "…"]);
    expect([call!.suggested!.path.length, call!.suggested!.path.at(-1)]).toEqual([SHOWN_PATH_MAX, "…"]);
    const d = session.detail(call!.id);
    expect([d.path, d.suggested!.path, d.request.path]).toEqual([long, long, long]);
    session.resend(call!.id, undefined);
    await until(session, allOver);
    expect(received.map((r) => r.path)).toEqual([long, long]);
  });
});

describe("only a browser on this machine", () => {
  const REFUSED = /only in a browser on the machine/;

  test("a request of the network that names this machine is refused, and so is one whose connection is gone", async () => {
    const { c } = await setup();
    expect((await c.get("/api/testing")).status).toBe(200); // made in process: there is no connection to ask
    expect((await c.from("127.0.0.1").get("/api/testing")).status).toBe(200);
    expect((await c.from("::ffff:127.0.0.1").get("/api/testing")).status).toBe(200);
    const gone = new Client("", {}, c.app, {}, { incoming: { socket: { remoteAddress: undefined } } });
    for (const far of [c.from("192.168.1.20"), gone, c.from("127.0.0.1").header("X-Forwarded-For", "192.168.1.20")]) {
      for (const r of [await far.get("/api/testing"), await far.get("/api/testing/events"), await far.post("/api/testing/points", { relationshipId: PAY })]) {
        expect(r.status).toBe(403);
        expect(r.json().detail).toMatch(REFUSED);
      }
    }
  });

  test.each(["one project", "a hub"])("over a real connection, for %s", async (form) => {
    let app: { fetch(req: Request, env?: object): Response | Promise<Response> };
    const headers: Record<string, string> = {};
    if (form === "a hub") {
      const dir = tmpDir();
      copyDemoHub(dir);
      const built = createHubApp(dir);
      cleanup.push(() => built.hub.close());
      app = built.app;
      headers["X-DP-Project"] = built.hub.entries().find((e) => e.id !== "catalog")!.id;
    } else {
      const built = buildApp(demoDir());
      cleanup.push(() => built.ctx.testing.close());
      app = built.app;
    }
    let forged: string | null = null;
    const fetchIt = (req: Request, env: object) => app.fetch(req, forged === null ? env : { ...env, incoming: { socket: { remoteAddress: forged } } });
    const server = serve({ fetch: fetchIt, port: 0, hostname: "127.0.0.1" });
    cleanup.push(() => new Promise((r) => server.close(r)));
    await new Promise((r) => (server.listening ? r(null) : server.once("listening", r)));
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/testing`;
    expect((await fetch(url, { headers })).status).toBe(200);
    forged = "192.168.1.20";
    const far = await fetch(url, { headers });
    expect([far.status, await far.text()]).toEqual([403, expect.stringMatching(REFUSED)]);
  });
});

describe("a page that waits for news", () => {
  async function waitingAs(name: string) {
    const target = await startStandIn();
    cleanup.push(() => target.close());
    const dir = demoDir();
    writeTestUsers(dir, ROLE_USERS);
    const built = buildApp(dir);
    cleanup.push(() => built.ctx.testing.close());
    const c = await new Client(dir, {}, built.app).as(name);
    const { version } = await ok(c.get("/api/testing"));
    const answer = c.get("/api/testing/events", { since: String(version), wait: "20" });
    const session = built.ctx.testing as unknown as { waiting: number; step(): void };
    await expect.poll(() => session.waiting).toBe(1);
    return { dir, c, answer, news: () => session.step() };
  }

  test("is told nothing more once its person signed out", async () => {
    const { c, answer, news } = await waitingAs("engineer");
    await ok(c.post("/api/logout", {}));
    news();
    expect((await answer).status).toBe(401);
  });

  test("nor once they may not test any more", async () => {
    const { dir, answer, news } = await waitingAs("engineer");
    writeTestUsers(
      dir,
      ROLE_USERS.map((u) => (u.name === "engineer" ? { ...u, role: "viewer" as const } : u)),
    );
    news();
    const r = await answer;
    expect([401, 403]).toContain(r.status);
    expect(r.text).not.toContain('"calls"');
  });
});

describe("the session's file", () => {
  const FILE = "testing.json";
  /** A session of a project whose `.dp/testing.json` is `data`. */
  function sessionOf(data: unknown, dir = demoDir()) {
    fs.mkdirSync(path.join(dir, ".dp"), { recursive: true });
    fs.writeFileSync(path.join(dir, ".dp", FILE), typeof data === "string" ? data : JSON.stringify(data));
    const session = buildApp(dir).ctx.testing;
    cleanup.push(() => session.close());
    return session;
  }

  test("is not written or read through a link, and the change itself is made", async () => {
    const dir = demoDir();
    const outside = tmpDir();
    fs.writeFileSync(path.join(outside, FILE), JSON.stringify({ options: { maxHeld: 7 } }));
    fs.rmSync(path.join(dir, ".dp"), { recursive: true, force: true });
    fs.symlinkSync(outside, path.join(dir, ".dp"));
    const c = new Client(dir, {}, buildApp(dir).app);
    expect((await ok(c.get("/api/testing"))).options.maxHeld).toBe(50);
    const r = await c.put("/api/testing/options", { maxHeld: 9 });
    expect([r.status, r.json().detail]).toEqual([422, "This holds until dp stops, but it could not be saved: .dp is not a plain folder."]);
    expect((await ok(c.get("/api/testing"))).options.maxHeld).toBe(9);
    expect(fs.readdirSync(outside)).toEqual([FILE]);
    expect(fs.readFileSync(path.join(outside, FILE), "utf-8")).toBe('{"options":{"maxHeld":7}}');
  });

  test("that is a link itself is not read, and a save takes its place", async () => {
    const dir = demoDir();
    const outside = path.join(tmpDir(), "mine.json");
    fs.writeFileSync(outside, '{"options":{"maxHeld":7}}');
    fs.mkdirSync(path.join(dir, ".dp"), { recursive: true });
    fs.symlinkSync(outside, path.join(dir, ".dp", FILE));
    const session = buildApp(dir).ctx.testing;
    expect(session.state().options.maxHeld).toBe(50);
    session.setOptions({ maxHeld: 9 });
    expect(fs.readFileSync(outside, "utf-8")).toBe('{"options":{"maxHeld":7}}');
    expect(JSON.parse(fs.readFileSync(path.join(dir, ".dp", FILE), "utf-8")).options.maxHeld).toBe(9);
  });

  test("gives no more than the routes would take", () => {
    const session = sessionOf({
      points: Object.fromEntries([0, 1, 65535, 65536, -1, 1.5].map((port, i) => [`p${i}`, { port, relationshipId: PAY }])),
      breakpoints: Array.from({ length: 150 }, (_, i) => bp({ id: `b${i}` })),
      watches: Array.from({ length: 30 }, (_, i) => ({ id: `w${i}`, field: "status" })),
    });
    const s = session.state();
    expect(s.points.map((p) => p.port)).toEqual([1, 65535]);
    expect([s.breakpoints.length, s.watches.length]).toEqual([100, 20]);
  });

  test("that is far too large is left alone", () => {
    expect(sessionOf(`${" ".repeat(6_000_000)}{"options":{"maxHeld":7}}`).state().options.maxHeld).toBe(50);
  });

  test("of 0.13.0 is read as before", () => {
    const s = sessionOf({ points: { [POINT]: { port: 4321, relationshipId: PAY } }, breakpoints: [bp()], watches: [{ id: "w1", field: "body.amount" }], options: { holdSeconds: 60 } }).state();
    expect(s).toMatchObject({
      points: [{ id: POINT, port: 4321, state: "saved" }],
      breakpoints: [bp()],
      watches: [{ id: "w1", field: "body.amount" }],
      options: { holdSeconds: 60, maxHeld: 50, logFile: false },
    });
  });
});

/** The request log (Wave 27, HUB-04): one JSON line per request with fixed keys and a route pattern, never a value from the path, query string, header, cookie or body; the person and the project; refused requests; a hub's single line; and the project and person in error lines. */
import { serve } from "@hono/node-server";
import { once } from "node:events";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { logError, logLine, runWithLogContext, setLogPerson } from "../../src/core/logContext.js";
import { Project } from "../../src/core/project.js";
import { createApp } from "../../src/server/app.js";
import { copyDemoHub, createHubApp } from "../../src/server/hub.js";
import { Client, demoDir, ok, ROLE_USERS, tmpDir, writeTestUsers } from "./helpers.js";

afterEach(() => vi.restoreAllMocks());

const KEYS = ["time", "person", "project", "method", "route", "status", "ms"];
type Line = { time: string; person: string | null; project: string | null; method: string; route: string; status: number; ms: number };

/** A single project's client whose request lines are collected. */
function logged(opts: { users?: boolean; readOnly?: boolean } = {}) {
  const dir = demoDir();
  if (opts.users) writeTestUsers(dir, ROLE_USERS);
  const raw: string[] = [];
  const app = createApp(dir, { readOnly: opts.readOnly, requestLog: (l) => raw.push(l) });
  const c = new Client("", {}, app);
  return { dir, c, raw, lines: () => raw.map((l) => JSON.parse(l) as Line) };
}

/** A hub's client whose request lines are collected. */
function loggedHub(opts: { users?: boolean } = {}) {
  const dir = tmpDir();
  copyDemoHub(dir);
  if (opts.users) writeTestUsers(dir, ROLE_USERS);
  const raw: string[] = [];
  const { app, hub } = createHubApp(dir, { requestLog: (l) => raw.push(l) });
  const c = new Client("", {}, app);
  return { dir, c, hub, raw, lines: () => raw.map((l) => JSON.parse(l) as Line) };
}
const on = (c: Client, project: string) => new Client("", {}, c.app, { ...c.headers, "X-DP-Project": project });

describe("one line per request", () => {
  it("has exactly the keys time, person, project, method, route, status, ms, in that order", async () => {
    const { c, raw, lines } = logged();
    await ok(c.get("/api/state"));
    expect(raw).toHaveLength(1);
    expect(raw[0]).not.toContain("\n");
    expect(Object.keys(JSON.parse(raw[0]!))).toEqual(KEYS);
    const l = lines()[0]!;
    expect(l).toMatchObject({ person: null, project: null, method: "GET", route: "/api/state", status: 200 });
    expect(new Date(l.time).toISOString()).toBe(l.time);
    expect(Number.isInteger(l.ms) && l.ms >= 0).toBe(true);
    // The order of the text itself, not only of the parsed keys.
    expect(raw[0]).toMatch(/^\{"time":"[^"]+","person":null,"project":null,"method":"GET","route":"\/api\/state","status":200,"ms":\d+\}$/);
  });

  it("one line for each request, in order, with the method and the status", async () => {
    const { c, lines } = logged();
    await ok(c.get("/api/state"));
    await ok(c.patch("/api/elements/database", { description: "x" }));
    await c.post("/api/undo");
    expect(lines().map((l) => [l.method, l.route, l.status])).toEqual([
      ["GET", "/api/state", 200],
      ["PATCH", "/api/elements/:id", 200],
      ["POST", "/api/undo", 200],
    ]);
  });

  it("route is the pattern, and a request for an ID that does not exist names the same pattern", async () => {
    const { c, lines } = logged();
    await c.patch("/api/elements/database", { description: "x" });
    await c.patch("/api/elements/no-such-element", { description: "x" });
    await c.get("/api/diagrams/landscape");
    await c.get("/api/code/file", { path: "a/b.txt" });
    expect(lines().map((l) => [l.route, l.status])).toEqual([
      ["/api/elements/:id", 200],
      ["/api/elements/:id", 422],
      ["/api/diagrams/:key", 200],
      ["/api/code/file", expect.any(Number)],
    ]);
  });

  it("an unknown /api path is /api/*, and a page is page", async () => {
    const { c, lines } = logged();
    expect((await c.get("/api/does/not/exist")).status).toBe(404);
    expect((await c.post("/api/does-not-exist-either", {})).status).toBeGreaterThanOrEqual(400);
    await c.get("/");
    await c.get("/assets/app.js");
    await c.get("/some/page/path");
    expect(lines().map((l) => l.route)).toEqual(["/api/*", "/api/*", "page", "page", "page"]);
  });

  it("a request that fails inside the server still gets its line, with status 500", async () => {
    const { c, lines } = logged();
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(Project.prototype, "edit").mockImplementation(() => {
      throw new Error("boom");
    });
    const r = await c.patch("/api/elements/database", { description: "x" });
    expect(r.status).toBe(500);
    expect(lines().map((l) => [l.route, l.status])).toEqual([["/api/elements/:id", 500]]);
  });
});

describe("no option, no line", () => {
  it("a server made without requestLog writes nothing to standard error or the console", async () => {
    const dir = demoDir();
    const err = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const out = vi.spyOn(console, "log").mockImplementation(() => {});
    const c = new Client("", {}, createApp(dir));
    await ok(c.get("/api/state"));
    await c.get("/");
    await c.get("/api/nope");
    expect(err).not.toHaveBeenCalled();
    expect(log).not.toHaveBeenCalled();
    expect(out).not.toHaveBeenCalled();
  });

  it("a hub made without requestLog writes none either", async () => {
    const dir = tmpDir();
    copyDemoHub(dir);
    const err = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    const { app, hub } = createHubApp(dir);
    const c = new Client("", {}, app);
    await ok(on(c, "payments").get("/api/state"));
    await ok(c.get("/api/hub"));
    expect(err).not.toHaveBeenCalled();
    await hub.close();
  });

  it("a writer that throws never changes the answer", async () => {
    const dir = demoDir();
    const c = new Client(
      "",
      {},
      createApp(dir, {
        requestLog: () => {
          throw new Error("disk full");
        },
      }),
    );
    const r = await c.get("/api/state");
    expect(r.status).toBe(200);
  });
});

describe("nothing secret is in a line", () => {
  const SECRET = "SECRET-xyzzy-9f3a";

  it("a secret in a query string, a header, a cookie, a body and a path value never appears", async () => {
    const { c, raw } = logged({ users: true });
    const arch = await c.as("architect");
    await ok(arch.get("/api/state", { token: `${SECRET}-query`, password: `${SECRET}-q2` }));
    await arch.header("Authorization", `Bearer ${SECRET}-header`).header("X-Api-Key", `${SECRET}-key`).header("Referer", `http://x.test/${SECRET}-ref`).get("/api/state");
    await arch.header("Cookie", `${arch.headers.Cookie}; other=${SECRET}-cookie`).get("/api/state");
    await arch.patch("/api/elements/database", { description: `${SECRET}-body`, notes: `${SECRET}-notes` });
    await arch.patch(`/api/elements/${SECRET}-element`, { description: "x" });
    await arch.get(`/api/diagrams/${SECRET}-diagram`);
    await arch.delete(`/api/people/${SECRET}-person`);
    await arch.post(`/api/people/${SECRET}-person/password`, { password: `${SECRET}-new` });
    await arch.get(`/api/${SECRET}-unknown/thing`);
    await c.post("/api/login", { name: "architect", password: `${SECRET}-wrong` });
    await c.get(`/${SECRET}-page`);
    expect(raw.length).toBeGreaterThan(8);
    expect(raw.join("\n")).not.toContain("SECRET");
    expect(raw.join("\n")).not.toContain("xyzzy");
    // The session cookie's value is not there either.
    expect(raw.join("\n")).not.toContain(arch.headers.Cookie!.split("=")[1]!);
    const routes = raw.map((l) => (JSON.parse(l) as Line).route);
    expect(routes).toEqual(expect.arrayContaining(["/api/people/:name", "/api/people/:name/password", "/api/diagrams/:key", "/api/elements/:id", "/api/*", "page"]));
  });

  it("the same in a hub, with a project's name only as the project", async () => {
    const { c, raw, hub } = loggedHub({ users: true });
    const arch = await c.as("architect");
    await on(arch, "payments").patch(`/api/elements/${SECRET}-element`, { description: `${SECRET}-body` });
    await on(arch, "payments").get("/api/state", { q: `${SECRET}-query` });
    await arch.header("X-DP-Project", "payments").header("X-Secret", `${SECRET}-h`).get("/api/state");
    await arch.delete(`/api/people/${SECRET}-person`);
    await on(arch, `${SECRET}-project`).get("/api/state");
    expect(raw.join("\n")).not.toContain("SECRET");
    await hub.close();
  });
});

describe("the person", () => {
  it("is the signed-in name, and null before sign-in and with sign-in off", async () => {
    const { c, lines } = logged({ users: true });
    expect((await c.get("/api/state")).status).toBe(401);
    const eng = await c.as("architect");
    await ok(eng.get("/api/state"));
    await ok(eng.patch("/api/elements/database", { description: "x" }));
    const l = lines();
    expect(l.find((x) => x.route === "/api/login")!.person).toBeNull(); // the sign-in itself: nobody yet
    const mine = l.filter((x) => x.route === "/api/state" || x.route === "/api/elements/:id");
    expect(mine.map((x) => [x.person, x.status])).toEqual([
      [null, 401],
      ["architect", 200],
      ["architect", 200],
    ]);
    const off = logged();
    await ok(off.c.get("/api/state"));
    expect(off.lines()[0]!.person).toBeNull();
  });

  it("a session of another person is named for that person", async () => {
    const { c, lines } = logged({ users: true });
    for (const name of ["architect", "viewer"]) await ok((await c.as(name)).get("/api/state"));
    expect(
      lines()
        .filter((x) => x.route === "/api/state")
        .map((x) => x.person),
    ).toEqual(["architect", "viewer"]);
  });
});

describe("a refused request names its route", () => {
  it("a 401 before sign-in", async () => {
    const { c, lines } = logged({ users: true });
    expect((await c.get("/api/state")).status).toBe(401);
    expect((await c.patch("/api/elements/database", { description: "x" })).status).toBe(401);
    expect((await c.get("/api/nothing-here")).status).toBe(401);
    expect(lines().map((l) => [l.route, l.status, l.person])).toEqual([
      ["/api/state", 401, null],
      ["/api/elements/:id", 401, null],
      [expect.stringMatching(/^\/api\/\*$/), 401, null],
    ]);
  });

  it("a 403 for a permission the person lacks, with the person's name", async () => {
    const { c, lines } = logged({ users: true });
    const viewer = await c.as("viewer");
    const r = await viewer.patch("/api/elements/database", { description: "x" });
    expect(r.status).toBe(403);
    const l = lines().at(-1)!;
    expect(l).toMatchObject({ method: "PATCH", route: "/api/elements/:id", status: 403, person: "viewer" });
    expect((await viewer.post("/api/drafts", { title: "x" })).status).toBe(403);
    expect(lines().at(-1)).toMatchObject({ route: "/api/drafts", status: 403, person: "viewer" });
  });

  it("a read-only server and a refused host are named too", async () => {
    const { c, lines } = logged({ readOnly: true });
    expect((await c.patch("/api/elements/database", { description: "x" })).status).toBeGreaterThanOrEqual(400);
    expect(lines().at(-1)).toMatchObject({ route: "/api/elements/:id" });
    const bad = await c.header("Host", "evil.example").get("/api/state");
    expect(bad.status).toBeGreaterThanOrEqual(400);
    expect(lines().at(-1)).toMatchObject({ route: "/api/state", status: bad.status });
  });
});

describe("in a hub", () => {
  it("a request for a project gives one line with the project's ID, and a hub route one with none", async () => {
    const { c, lines, hub } = loggedHub();
    await ok(on(c, "payments").get("/api/state"));
    await ok(on(c, "onboarding").patch("/api/elements/customer-db", { owner: "x" }));
    await ok(c.get("/api/hub"));
    await ok(c.get("/api/home"));
    expect(lines().map((l) => [l.project, l.method, l.route, l.status])).toEqual([
      ["payments", "GET", "/api/state", 200],
      ["onboarding", "PATCH", "/api/elements/:id", 200],
      [null, "GET", "/api/hub", 200],
      [null, "GET", "/api/home", 200],
    ]);
    await hub.close();
  });

  it("a request the hub passes on gives one line, not two, with the person", async () => {
    const { c, lines, hub } = loggedHub({ users: true });
    const arch = await c.as("architect");
    const before = lines().length;
    await ok(on(arch, "payments").get("/api/state"));
    const added = lines().slice(before);
    expect(added).toHaveLength(1);
    expect(added[0]).toMatchObject({ person: "architect", project: "payments", route: "/api/state", status: 200 });
    await hub.close();
  });

  it("a person with no access to a project is refused with one line naming the project and the route", async () => {
    const { c, lines, hub, dir } = loggedHub({ users: true });
    const { setRole } = await import("../../src/core/users.js");
    setRole(path.join(dir, ".dp", "users.json"), "viewer", "none", "payments");
    const viewer = await c.as("viewer");
    const before = lines().length;
    expect((await on(viewer, "payments").get("/api/state")).status).toBe(403);
    const added = lines().slice(before);
    expect(added).toHaveLength(1);
    expect(added[0]).toMatchObject({ person: "viewer", route: "/api/state", status: 403 });
    await hub.close();
  });

  it("a request the hub cannot pass on (TRACE, over a real socket) still gets its one line", async () => {
    // A Request with the method TRACE cannot be made in process (the fetch standard refuses it), so this one comes over
    // HTTP, as from a client of `dp serve --hub`.
    const { c, lines, hub } = loggedHub();
    vi.spyOn(console, "error").mockImplementation(() => {});
    const server = serve({ fetch: c.app.fetch, port: 0, hostname: "127.0.0.1" });
    await once(server, "listening");
    const port = (server.address() as AddressInfo).port;
    try {
      for (const method of ["TRACE", "GET"]) {
        const before = lines().length;
        const status = await new Promise<number>((resolve, reject) => {
          const req = http.request({ host: "127.0.0.1", port, method, path: "/api/state", headers: { host: `localhost:${port}`, "X-DP-Project": "payments" } }, (res) => {
            res.resume();
            res.on("end", () => resolve(res.statusCode ?? 0));
          });
          req.on("error", reject);
          req.end();
        });
        const added = lines().slice(before);
        expect(added, method).toHaveLength(1);
        expect(added[0]).toMatchObject({ method, status });
      }
    } finally {
      await new Promise((r) => server.close(r));
      await hub.close();
    }
  });

  it("a project the hub does not have is a line too, and a page is page", async () => {
    const { c, lines, hub } = loggedHub();
    const r = await on(c, "nope").get("/api/state");
    expect(r.status).toBeGreaterThanOrEqual(400);
    await c.get("/");
    expect(lines()).toHaveLength(2);
    expect(lines()[1]!.route).toBe("page");
    expect(lines()[0]!.route).toMatch(/^\/api\//);
    await hub.close();
  });
});

describe("a client cannot switch a line off", () => {
  const TRICKS = {
    "X-DP-Forwarded": "1",
    "x-dp-forwarded": "true",
    dpForwarded: "true",
    "X-DP-No-Log": "1",
    "X-DP-Log": "off",
    "X-Forwarded-For": "127.0.0.1",
    Forwarded: "for=1",
    "X-Requested-With": "dp",
  };

  it("a single project still writes its line", async () => {
    const { c, lines } = logged();
    let n = 0;
    for (const [k, v] of Object.entries(TRICKS)) {
      await ok(c.header(k, v).get("/api/state"));
      expect(lines()).toHaveLength(++n);
    }
  });

  it("a hub writes exactly one line for each, for a hub route and for a project route", async () => {
    const { c, lines, hub } = loggedHub();
    let n = 0;
    for (const [k, v] of Object.entries(TRICKS)) {
      await ok(c.header(k, v).get("/api/hub"));
      expect(lines()).toHaveLength(++n);
      await ok(on(c, "payments").header(k, v).get("/api/state"));
      expect(lines()).toHaveLength(++n);
    }
    await hub.close();
  });
});

describe("error lines", () => {
  it("an error written during a request starts with [project <id>, person <name>], the 500 body is unchanged", async () => {
    const { c, hub } = loggedHub({ users: true });
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const arch = await c.as("architect");
    const edit = vi.spyOn(Project.prototype, "edit").mockImplementation(() => {
      throw new Error("boom");
    });
    const r = await on(arch, "payments").patch("/api/elements/customer-db", { description: "x" });
    expect(r.status).toBe(500);
    expect(r.json()).toEqual({ detail: "Internal error. See the server log." });
    expect(spy).toHaveBeenCalled();
    const first = spy.mock.calls.at(-1)!;
    expect(String(first[0]).startsWith("[project payments, person architect] ")).toBe(true);
    expect(String(first[0])).toContain("/api/elements/:id");
    expect(String(first[0])).not.toContain("customer-db");
    expect((first[1] as Error).message).toBe("boom");
    edit.mockRestore();
    await hub.close();
  });

  it("a single project has no project part, and with sign-in off no person part either", async () => {
    const { c } = logged({ users: true });
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const eng = await c.as("architect");
    vi.spyOn(Project.prototype, "edit").mockImplementation(() => {
      throw new Error("boom");
    });
    expect((await eng.patch("/api/elements/database", { description: "x" })).status).toBe(500);
    expect(String(spy.mock.calls.at(-1)![0])).toMatch(/^\[person architect\] /);
    spy.mockClear();
    const off = logged();
    expect((await off.c.patch("/api/elements/database", { description: "x" })).status).toBe(500);
    expect(String(spy.mock.calls.at(-1)![0])).toMatch(/^PATCH \/api\/elements\/:id failed with an unexpected error:/);
  });

  it("an error line is written the same with and without --log-requests", async () => {
    const dir = demoDir();
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(Project.prototype, "edit").mockImplementation(() => {
      throw new Error("boom");
    });
    const c = new Client("", {}, createApp(dir));
    expect((await c.patch("/api/elements/database", { description: "x" })).status).toBe(500);
    expect(String(spy.mock.calls.at(-1)![0])).toMatch(/^PATCH \/api\/elements\/:id failed/);
  });

  it("outside a request the text is exactly as given", () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    logError("plain message");
    logError("with error:", new Error("e"));
    logLine("a line");
    expect(spy.mock.calls[0]).toEqual(["plain message"]);
    expect(spy.mock.calls[1]![0]).toBe("with error:");
    expect(spy.mock.calls[2]).toEqual(["a line"]);
    // A person set outside any request is ignored.
    setLogPerson("ann");
    logError("still plain");
    expect(spy.mock.calls[3]).toEqual(["still plain"]);
  });

  it("inside a request context the prefix names what is known, and a person set later is named from then on", () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    runWithLogContext({ project: "payments", person: null }, () => {
      logLine("one");
      setLogPerson("ann");
      logError("two", "detail");
    });
    runWithLogContext({ project: null, person: null }, () => logLine("three"));
    runWithLogContext({ project: null, person: "bob" }, () => logLine("four"));
    expect(spy.mock.calls.map((c) => c[0])).toEqual(["[project payments] one", "[project payments, person ann] two", "three", "[person bob] four"]);
    expect(spy.mock.calls[1]![1]).toBe("detail");
  });

  it("the request log files are unchanged: nothing is written to the project", async () => {
    const { dir, c } = logged();
    const before = fs.readdirSync(dir).sort();
    await ok(c.get("/api/state"));
    expect(fs.readdirSync(dir).sort()).toEqual(before);
  });
});

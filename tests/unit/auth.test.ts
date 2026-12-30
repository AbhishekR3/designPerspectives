/** Optional sign-in and roles (Stage P4): users file, sessions, lockout, the role matrix, state, CLI. */

import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { addUser, ensureGitignored, hashPassword, parseUsers, readUsers, removeUser, setPassword, usersPath, UsersError, verifyPassword, writeUsers } from "../../src/core/users.js";
import { Drafts } from "../../src/core/drafts.js";
import { Project } from "../../src/core/project.js";
import { createApp } from "../../src/server/app.js";
import { createHubApp, initHub } from "../../src/server/hub.js";
import { CODE_ON_MAIN } from "../../src/server/routes/code.js";
import { decide, LOCK_MS, readableAsCode, READ_ONLY_SERVER, READ_ONLY_VERSION, ROUTE_RULES, SESSION_IDLE_MS, SIGN_IN, USERS_UNAVAILABLE, WRONG_LOGIN, type Who } from "../../src/server/auth.js";
import { client, demoDir, ok, ROLE_USERS, TEST_HASH, testPassword, tmpDir, writeTestUsers, type Client } from "./helpers.js";

const tsx = path.resolve("node_modules", ".bin", "tsx");
const dp = (input: string | undefined, ...args: string[]) => spawnSync(tsx, ["src/cli.ts", ...args], { encoding: "utf-8", input });
const hasGit = spawnSync("git", ["--version"]).status === 0;

const ROLES = ["architect", "engineer", "viewer"] as const;

// ---------------------------------------------------------------- hashing and the users file

describe("password hashes", () => {
  it("round trip, fresh salt, parameters in the string, tampering detected", async () => {
    const h = hashPassword("correct horse", TEST_HASH);
    expect(h).toMatch(/^scrypt\$1024\$8\$1\$[A-Za-z0-9_-]+\$[A-Za-z0-9_-]+$/);
    expect(await verifyPassword("correct horse", h)).toBe(true);
    expect(await verifyPassword("correct horsE", h)).toBe(false);
    expect(hashPassword("correct horse", TEST_HASH)).not.toBe(h); // a new salt each time
    const parts = h.split("$");
    const flip = (s: string) => (s[0] === "A" ? "B" : "A") + s.slice(1);
    expect(await verifyPassword("correct horse", [...parts.slice(0, 5), flip(parts[5]!)].join("$"))).toBe(false);
    expect(await verifyPassword("correct horse", [...parts.slice(0, 4), flip(parts[4]!), parts[5]].join("$"))).toBe(false);
    expect(await verifyPassword("correct horse", h.replace("$1024$", "$2048$"))).toBe(false);
    for (const bad of ["", "plain", "scrypt$1000$8$1$abc$def", "bcrypt$1024$8$1$AAAAAAAAAAA$AAAAAAAAAAAAAAAAAAAAAAA"]) expect(await verifyPassword("x", bad)).toBe(false);
    expect(hashPassword("pw-with-defaults")).toMatch(/^scrypt\$32768\$8\$1\$/);
  });
});

describe("users file", () => {
  const good = (extra: object[] = []) => JSON.stringify({ users: [{ name: "Ann", role: "architect", password: hashPassword("password1", TEST_HASH) }, ...extra] });

  it("is checked strictly, with messages that say what is wrong", () => {
    expect(parseUsers(good())).toMatchObject([{ name: "Ann", role: "architect" }]);
    const h = hashPassword("password1", TEST_HASH);
    const bad: [string, RegExp][] = [
      ["{", /not JSON/],
      ["[]", /"users" list/],
      ['{"users": {}}', /"users" list/],
      ['{"users": [1]}', /user 1 is not an object/],
      [JSON.stringify({ users: [{ name: "a b", role: "viewer", password: h }] }), /valid "name"/],
      [JSON.stringify({ users: [{ name: "x".repeat(41), role: "viewer", password: h }] }), /valid "name"/],
      [JSON.stringify({ users: [{ name: "bob", role: "none", password: h }] }), /"bob" has no valid "role"/],
      [JSON.stringify({ users: [{ name: "bob", role: "viewer", password: "secret" }] }), /"bob" has no valid "password"/],
      [good([{ name: "ANN", role: "viewer", password: h }]), /"ANN" is used twice/],
    ];
    for (const [text, msg] of bad) expect(() => parseUsers(text), text).toThrow(msg);
  });

  it("is written atomically, readable by its owner only", () => {
    const f = path.join(tmpDir(), ".dp", "users.json");
    writeUsers(f, parseUsers(good()));
    expect(fs.statSync(f).mode & 0o777).toBe(0o600);
    expect(fs.statSync(path.dirname(f)).mode & 0o077).toBe(0);
    expect(readUsers(f)).toHaveLength(1);
    expect(readUsers(path.join(tmpDir(), "none.json"))).toBeNull();
  });

  it("a malformed file stops the server; a given file must exist; it must not be readable as code", () => {
    const dir = demoDir();
    fs.mkdirSync(path.join(dir, ".dp"));
    fs.writeFileSync(usersPath(dir), '{"users": [{"name": "x"}]}');
    expect(() => createApp(dir)).toThrow(UsersError);
    fs.writeFileSync(usersPath(dir), "not json");
    expect(() => createApp(dir)).toThrow(/is not valid: it is not JSON/);
    fs.rmSync(usersPath(dir));
    expect(() => createApp(dir, { usersFile: path.join(dir, "nope.json") })).toThrow(/There is no users file/);
    const visible = writeTestUsers(dir, ROLE_USERS, path.join(dir, "users.json"));
    expect(() => createApp(dir, { usersFile: visible })).toThrow(/inside the code folder/);
    const outside = writeTestUsers(dir, ROLE_USERS, path.join(tmpDir(), "users.json"));
    expect(() => createApp(dir, { usersFile: outside })).not.toThrow();
  });
});

// ---------------------------------------------------------------- sign-in

function cookieOf(r: { headers: Headers }): string {
  return r.headers.get("set-cookie") ?? "";
}

describe("sign-in", () => {
  it("is off without a users file: everything as before", async () => {
    const c = client();
    expect(await ok(c.get("/api/me"))).toEqual({ loginRequired: false, user: null });
    const st = await ok(c.get("/api/state"));
    expect(st).toMatchObject({ me: null, loginRequired: false, readOnly: false, can: { editThis: true, createDraft: true, applyDraft: true, discardDraft: false, comment: true, openLocal: false } });
    expect(st.defaultLens).toBe("engineer");
    expect((await c.post("/api/login", { name: "a", password: "b" })).status).toBe(400);
    const { id } = await ok(c.post("/api/drafts", { title: "D", author: "Someone" }));
    const ds = await ok(c.at(`draft:${id}`).get("/api/state"));
    expect(ds.can).toEqual({
      editThis: true,
      createDraft: true,
      applyDraft: true,
      discardDraft: true,
      comment: true,
      attach: true,
      import: true,
      test: true,
      checklist: true,
      reference: true,
      propose: false,
      openLocal: false,
      exportHere: false,
    });
    expect(ds.drafts).toMatchObject([{ id, author: "Someone", canDiscard: true }]);
  });

  it("requires a session for the API but not for the page, health, me, login or logout", async () => {
    const c = client(demoDir(), { users: true });
    expect(await ok(c.get("/api/me"))).toEqual({ loginRequired: true, user: null });
    expect(await ok(c.get("/api/health"))).toMatchObject({ ok: true });
    expect((await c.get("/")).status).toBe(200);
    for (const [m, u] of [
      ["GET", "/api/state"],
      ["GET", "/api/diagrams/landscape"],
      ["GET", "/api/nothing-here"],
      ["POST", "/api/elements"],
      ["POST", "/api/undo"],
      ["DELETE", "/api/drafts/x"],
    ] as const) {
      const r = await c.req(m, u, m === "GET" ? undefined : {});
      expect(r.status, `${m} ${u}`).toBe(401);
      expect(r.json()).toEqual({ detail: SIGN_IN });
    }
    // A bad version header does not tell an anonymous caller which drafts exist.
    expect((await c.at("draft:nope").get("/api/state")).status).toBe(401);
    expect((await ok(c.post("/api/logout"))).ok).toBe(true);
  });

  it("signs in and out, with a strict cookie", async () => {
    const c = client(demoDir(), { users: true });
    const wrong = await c.post("/api/login", { name: "engineer", password: "nope-nope" });
    expect(wrong.status).toBe(401);
    expect(wrong.json()).toEqual({ detail: WRONG_LOGIN });
    const unknown = await c.post("/api/login", { name: "nobody", password: "whatever1" });
    expect(unknown.status).toBe(401);
    expect(unknown.json()).toEqual({ detail: WRONG_LOGIN });
    expect((await c.post("/api/login", { name: "engineer" })).status).toBe(422);

    const r = await c.post("/api/login", { name: "ENGINEER", password: testPassword("engineer") });
    expect(r.status).toBe(200);
    expect(r.json()).toEqual({ user: { name: "engineer", role: "engineer" } });
    const set = cookieOf(r);
    expect(set).toMatch(/^dp_session=[A-Za-z0-9_-]{43};/);
    expect(set).toContain("HttpOnly");
    expect(set).toContain("SameSite=Strict");
    expect(set).toContain("Path=/");
    expect(set).not.toContain("Secure");
    const viaProxy = await c.app.request("/api/login", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Forwarded-Proto": "https" },
      body: JSON.stringify({ name: "engineer", password: testPassword("engineer") }),
    });
    expect(viaProxy.headers.get("set-cookie")).toContain("Secure");

    const e = await c.as("engineer");
    expect(await ok(e.get("/api/me"))).toEqual({ loginRequired: true, user: { name: "engineer", role: "engineer" } });
    expect((await e.get("/api/state")).status).toBe(200);
    const out = await e.post("/api/logout");
    expect(out.status).toBe(200);
    expect(cookieOf(out)).toMatch(/dp_session=;.*Max-Age=0/);
    expect((await e.get("/api/state")).status).toBe(401);
    expect(await ok(e.get("/api/me"))).toEqual({ loginRequired: true, user: null });
  });

  it("names the session cookie after the port, so servers on one host do not sign each other out", async () => {
    const c = client(demoDir(), { users: true });
    const body = JSON.stringify({ name: "engineer", password: testPassword("engineer") });
    const login = (host: string) => c.app.request("/api/login", { method: "POST", headers: { "Content-Type": "application/json", Host: host }, body });
    const r = await login("localhost:8765");
    const set = r.headers.get("set-cookie") ?? "";
    expect(set).toMatch(/^dp_session_8765=[A-Za-z0-9_-]{43};/);
    const token = /dp_session_8765=([^;]+)/.exec(set)![1];
    const me = async (host: string, cookie: string) => (await c.app.request("/api/me", { headers: { Host: host, Cookie: cookie } })).json();
    expect(await me("localhost:8765", `dp_session_8765=${token}`)).toMatchObject({ user: { name: "engineer" } });
    // the same token under another port's name, or the plain name, is not a session here
    expect(await me("localhost:8765", `dp_session_9000=${token}`)).toMatchObject({ user: null });
    expect(await me("localhost:8765", `dp_session=${token}`)).toMatchObject({ user: null });
    expect(await me("localhost:9000", `dp_session_8765=${token}`)).toMatchObject({ user: null });
    expect((await login("[::1]:8766")).headers.get("set-cookie")).toMatch(/^dp_session_8766=/);
    expect((await login("localhost")).headers.get("set-cookie")).toMatch(/^dp_session=/);
    const out = await c.app.request("/api/logout", { method: "POST", headers: { Host: "localhost:8765", Cookie: `dp_session_8765=${token}` } });
    expect(out.headers.get("set-cookie")).toMatch(/dp_session_8765=;.*Max-Age=0/);
    expect(await me("localhost:8765", `dp_session_8765=${token}`)).toMatchObject({ user: null });
  });

  it("ends sessions when the user's password changes, the user is removed, or after 12 hours idle", async () => {
    let now = 1_000_000;
    const dir = demoDir();
    const c = client(dir, { users: [...ROLE_USERS, { name: "Second", role: "architect" }], now: () => now });
    const e = await c.as("engineer");
    const v = await c.as("viewer");
    const a = await c.as("architect");
    expect((await e.get("/api/state")).status).toBe(200);

    setPassword(usersPath(dir), "engineer", "a-new-password", TEST_HASH);
    expect((await e.get("/api/state")).status).toBe(401);
    expect((await c.post("/api/login", { name: "engineer", password: testPassword("engineer") })).status).toBe(401);
    expect((await c.post("/api/login", { name: "engineer", password: "a-new-password" })).status).toBe(200);
    expect((await v.get("/api/state")).status).toBe(200); // others stay signed in

    removeUser(usersPath(dir), "viewer");
    expect((await v.get("/api/state")).status).toBe(401);
    expect((await c.post("/api/login", { name: "viewer", password: testPassword("viewer") })).status).toBe(401);

    now += SESSION_IDLE_MS - 1000;
    expect((await a.get("/api/state")).status).toBe(200); // a request keeps the session alive
    now += SESSION_IDLE_MS + 1;
    expect((await a.get("/api/state")).status).toBe(401);
  });

  /** Run `fn` with console.error collected (the server logs users-file problems). */
  async function quietly(fn: () => Promise<void>): Promise<unknown[]> {
    const errs: unknown[] = [];
    const orig = console.error;
    console.error = (...x: unknown[]) => void errs.push(x);
    try {
      await fn();
    } finally {
      console.error = orig;
    }
    return errs;
  }

  it("a users file that goes missing or invalid while running: 503 for everyone, sessions kept until a valid file drops them", async () => {
    const dir = demoDir();
    const c = client(dir, { users: true });
    const a = await c.as("architect");
    const e = await c.as("engineer");
    const good = fs.readFileSync(usersPath(dir), "utf-8");
    const errs = await quietly(async () => {
      fs.writeFileSync(usersPath(dir), '{ "users": [ { "na'); // a half-written save
      for (const r of [await a.get("/api/state"), await a.patch("/api/elements/atm", { description: "x" }), await c.get("/api/state")]) {
        expect(r.status).toBe(503);
        expect(r.json().detail).toBe(USERS_UNAVAILABLE);
      }
      expect((await c.post("/api/login", { name: "architect", password: testPassword("architect") })).status).toBe(503);
      expect(await ok(a.get("/api/me"))).toEqual({ loginRequired: true, user: { name: "architect", role: "architect" } });
      fs.rmSync(usersPath(dir));
      expect((await a.get("/api/state")).status).toBe(503);
      expect(await ok(c.get("/api/me"))).toEqual({ loginRequired: true, user: null }); // still on
    });
    expect(errs.length).toBeGreaterThan(0);
    fs.writeFileSync(usersPath(dir), good);
    expect((await a.get("/api/state")).status).toBe(200); // the session survived
    expect((await e.get("/api/state")).status).toBe(200);
    removeUser(usersPath(dir), "engineer"); // a valid file without the user ends that session only
    expect((await e.get("/api/state")).status).toBe(401);
    expect((await a.get("/api/state")).status).toBe(200);
  });

  it("a users file that appears while running turns sign-in on, even when it is not valid", async () => {
    const dir = demoDir();
    const c = client(dir);
    expect((await c.get("/api/state")).status).toBe(200);
    await quietly(async () => {
      fs.mkdirSync(path.join(dir, ".dp"));
      fs.writeFileSync(usersPath(dir), '{"users": [{"name": "x"}]}');
      expect(await ok(c.get("/api/me"))).toEqual({ loginRequired: true, user: null });
      expect((await c.get("/api/state")).status).toBe(503);
      expect((await c.post("/api/elements", { kind: "person", name: "Sneaky" })).status).toBe(503);
      expect((await c.post("/api/login", { name: "x", password: "whatever1" })).status).toBe(503);
    });
    writeTestUsers(dir);
    expect((await c.get("/api/state")).status).toBe(401);
    expect((await c.as("viewer")).headers.Cookie).toBeTruthy();
  });

  it("parallel guesses cannot get past the limit", async () => {
    const c = client(demoDir(), { users: true });
    const res = await Promise.all(Array.from({ length: 12 }, (_, i) => c.post("/api/login", { name: "engineer", password: `parallel-${i}` })));
    const codes = res.map((r) => r.status).sort();
    expect(codes.filter((x) => x === 401)).toHaveLength(5);
    expect(codes.filter((x) => x === 429)).toHaveLength(7);
  });

  it("a lock that ends starts a fresh count, so one guess per 30 seconds cannot keep a name locked", async () => {
    let now = 9_000_000;
    const c = client(demoDir(), { users: true, now: () => now });
    for (let i = 0; i < 5; i++) expect((await c.post("/api/login", { name: "engineer", password: `wrong-${i}-xx` })).status).toBe(401);
    expect((await c.post("/api/login", { name: "engineer", password: "wrong-again" })).status).toBe(429);
    for (let round = 0; round < 6; round++) {
      now += LOCK_MS + 1;
      expect((await c.post("/api/login", { name: "engineer", password: "one-guess-each-time" })).status, `round ${round}`).toBe(401);
    }
    expect((await c.post("/api/login", { name: "engineer", password: testPassword("engineer") })).status).toBe(200);
  });

  it("a full failure table never forgets a live lock; new names wait instead", async () => {
    let now = 7_000_000;
    const c = client(demoDir(), { users: true, now: () => now, authLimits: { names: 2 } });
    const fail = (name: string) => c.post("/api/login", { name, password: "wrong-password" });
    for (let i = 0; i < 5; i++) await fail("engineer");
    expect((await fail("someone")).status).toBe(401); // {engineer (locked), someone}
    expect((await fail("other")).status).toBe(401); // evicts "someone" (not locked)
    for (let i = 0; i < 4; i++) await fail("other"); // now locked too
    const full = await fail("third");
    expect(full.status).toBe(429);
    expect(full.json().detail).toBe("Too many failed sign-ins right now. Try again in a minute.");
    expect((await c.post("/api/login", { name: "engineer", password: testPassword("engineer") })).status).toBe(429); // still locked
    now += LOCK_MS + 1;
    expect((await c.post("/api/login", { name: "viewer", password: testPassword("viewer") })).status).toBe(200); // room again
    expect((await c.post("/api/login", { name: "engineer", password: testPassword("engineer") })).status).toBe(200);
  });

  it("sessions are capped per user, and the global cap drops the idlest session", async () => {
    let now = 1_000;
    const c = client(demoDir(), { users: true, now: () => now, authLimits: { sessionsPerUser: 2, sessions: 3 } });
    const e1 = await c.as("engineer");
    now += 1000;
    const e2 = await c.as("engineer");
    now += 1000;
    const e3 = await c.as("engineer");
    expect((await e1.get("/api/state")).status).toBe(401); // that user's oldest
    now += 1000;
    const v = await c.as("viewer");
    now += 1000;
    expect((await e2.get("/api/state")).status).toBe(200);
    expect((await e3.get("/api/state")).status).toBe(200);
    now += 1000;
    const a = await c.as("architect"); // global cap: the viewer's session is the idlest
    expect((await v.get("/api/state")).status).toBe(401);
    for (const s of [e2, e3, a]) expect((await s.get("/api/state")).status).toBe(200);
  });

  it("unknown API paths answer 404 for every role and on a read-only server", async () => {
    const s = await setup();
    for (const r of ROLES) {
      expect((await s.as[r].post("/api/nope", {})).status, r).toBe(404);
      expect((await s.as[r].delete("/api/nope/deeper")).status, r).toBe(404);
    }
    const ro = await setup({ readOnly: true });
    expect((await ro.as.viewer.post("/api/nope", {})).status).toBe(404);
    expect((await client(demoDir(), { readOnly: true }).post("/api/nope", {})).status).toBe(404);
    expect((await client().put("/api/nope", {})).status).toBe(404);
  });

  it("the code-folder check on the users file follows symlinks and letter case", () => {
    const dir = demoDir();
    const outside = tmpDir();
    const inside = writeTestUsers(dir, ROLE_USERS, path.join(dir, "team", "users.json"));
    const link = path.join(outside, "users.json");
    fs.symlinkSync(inside, link);
    expect(() => createApp(dir, { usersFile: link })).toThrow(/inside the code folder/);
    fs.symlinkSync(path.join(dir, "team"), path.join(outside, "team-link"));
    expect(() => createApp(dir, { usersFile: path.join(outside, "team-link", "users.json") })).toThrow(/inside the code folder/);
    const hiddenLink = path.join(dir, ".private");
    fs.symlinkSync(path.join(dir, "team"), hiddenLink); // a hidden name for a visible folder: still readable as team/
    expect(() => createApp(dir, { usersFile: path.join(hiddenLink, "users.json") })).toThrow(/inside the code folder/);
    const upper = dir.toUpperCase();
    if (upper !== dir && fs.existsSync(upper)) {
      expect(readableAsCode(dir, path.join(upper, "team", "users.json"))).toBe(true);
      expect(readableAsCode(upper, path.join(dir, ".dp", "users.json"))).toBe(false);
    }
    expect(readableAsCode(dir, path.join(path.dirname(dir), "..x", "users.json"))).toBe(false);
    expect(readableAsCode(dir, path.join(dir, "..notes", "users.json"))).toBe(false); // a dot name: hidden
    expect(readableAsCode(dir, path.join(dir, "not-yet", "users.json"))).toBe(true);
  });

  it("stored hashes cannot ask for huge scrypt costs, and a failing check is just a mismatch", async () => {
    const h = hashPassword("password1", TEST_HASH).split("$");
    const withParams = (N: number, r: number, p: number) => ["scrypt", N, r, p, h[4], h[5]].join("$");
    const file = (pw: string) => JSON.stringify({ users: [{ name: "a", role: "architect", password: pw }] });
    expect(() => parseUsers(file(withParams(1 << 20, 8, 1)))).toThrow(/valid "password"/); // 1 GB
    expect(() => parseUsers(file(withParams(1 << 14, 128, 1)))).toThrow(/valid "password"/); // 256 MB
    expect(() => parseUsers(file(withParams(1024, 8, 5)))).toThrow(/valid "password"/);
    expect(parseUsers(file(withParams(1 << 17, 8, 4)))).toHaveLength(1); // exactly 128 MB
    expect(() => hashPassword("password1", { N: 1 << 20, r: 8, p: 1 })).toThrow(UsersError);
    expect(await verifyPassword(undefined as unknown as string, hashPassword("password1", TEST_HASH))).toBe(false);
  });

  it("locks a name for 30 seconds after 5 failures in 5 minutes", async () => {
    let now = 5_000_000;
    const c = client(demoDir(), { users: true, now: () => now });
    for (let i = 0; i < 5; i++) expect((await c.post("/api/login", { name: "Engineer", password: `wrong-${i}-xx` })).status).toBe(401);
    const locked = await c.post("/api/login", { name: "engineer", password: testPassword("engineer") });
    expect(locked.status).toBe(429);
    expect(locked.json().detail).toMatch(/^Too many failed sign-ins for this name\. Try again in 30 seconds\.$/);
    // Other names are not affected.
    expect((await c.post("/api/login", { name: "viewer", password: testPassword("viewer") })).status).toBe(200);
    now += LOCK_MS + 1;
    expect((await c.post("/api/login", { name: "engineer", password: testPassword("engineer") })).status).toBe(200);

    // Unknown names lock the same way (so a lock does not reveal which names exist).
    for (let i = 0; i < 5; i++) expect((await c.post("/api/login", { name: "ghost", password: `wrong-${i}-xx` })).status).toBe(401);
    expect((await c.post("/api/login", { name: "ghost", password: "whatever1" })).status).toBe(429);

    // Failures older than 5 minutes no longer count.
    for (let i = 0; i < 4; i++) expect((await c.post("/api/login", { name: "architect", password: `wrong-${i}-xx` })).status).toBe(401);
    now += 5 * 60 * 1000 + 1;
    expect((await c.post("/api/login", { name: "architect", password: "wrong-again" })).status).toBe(401);
    expect((await c.post("/api/login", { name: "architect", password: testPassword("architect") })).status).toBe(200);
  });
});

// ---------------------------------------------------------------- the role matrix

interface Setup {
  dir: string;
  anon: Client;
  as: Record<(typeof ROLES)[number], Client>;
  /** A fresh draft started by `author`. */
  draft: (by?: (typeof ROLES)[number]) => Promise<string>;
}

async function setup(opts: { readOnly?: boolean } = {}): Promise<Setup> {
  const dir = demoDir();
  const anon = client(dir, { users: true, readOnly: opts.readOnly });
  const as = { architect: await anon.as("architect"), engineer: await anon.as("engineer"), viewer: await anon.as("viewer") };
  let n = 0;
  const draft = async (by: (typeof ROLES)[number] = "architect") => (await ok(as[by].post("/api/drafts", { title: `Draft ${++n}` }))).id as string;
  return { dir, anon, as, draft };
}

type Expect = Record<(typeof ROLES)[number], number>;
const ARCH: Expect = { architect: 200, engineer: 403, viewer: 403 };
const ARCH_ENG: Expect = { architect: 200, engineer: 200, viewer: 403 };

describe("roles", () => {
  it("everyone reads everything, on main and in a draft", async () => {
    const s = await setup();
    const id = await s.draft();
    for (const r of ROLES) {
      for (const c of [s.as[r], s.as[r].at(`draft:${id}`), s.as[r].at(`draft:${id}`, "base")]) {
        expect((await c.get("/api/state")).status).toBe(200);
        expect((await c.get("/api/diagrams/landscape")).status).toBe(200);
      }
      expect((await s.as[r].get(`/api/drafts/${id}/plan`)).status).toBe(200);
      expect((await s.as[r].get(`/api/drafts/${id}/apply-preview`)).status).toBe(200);
      expect((await s.as[r].get("/api/code/file", { path: "sample_code/api/accounts.py" })).status).toBe(200);
    }
  });

  it("changes to main: architect only (model, sidecar, positions, automatic positions, undo, workspace)", async () => {
    const s = await setup();
    const rows: [string, (c: Client) => ReturnType<Client["get"]>][] = [
      ["element", (c) => c.patch("/api/elements/atm", { description: `by ${c.headers.Cookie}` })],
      ["new element", (c) => c.post("/api/elements", { kind: "person", name: `P ${Math.random()}` })],
      ["relationship", (c) => c.post("/api/relationships", { sourceId: "atm", destinationId: "mainframe-banking-system", description: `r ${Math.random()}` })],
      ["flow", (c) => c.post("/api/flows", { title: `F ${Math.random()}` })],
      ["tag group", (c) => c.post("/api/tag-groups", { name: `G ${Math.random()}`, values: [] })],
      ["lens", (c) => c.post("/api/lenses", { name: `L ${Math.random()}` })],
      ["characteristics", (c) => c.put("/api/characteristics", [{ name: "Speed" }])],
      ["cost", (c) => c.put("/api/cost-settings", { currency: "EUR", bands: [{ name: "All", max: null, color: "#888888" }] })],
      ["style", (c) => c.put("/api/styles/atm", { color: "#123456" })],
      ["styles", (c) => c.post("/api/styles", { updates: [{ target: "atm", patch: { fill: "#123456" } }] })],
      ["positions", (c) => c.put("/api/diagrams/landscape/positions", { positions: { atm: { x: 10, y: 20 } } })],
      ["auto positions", (c) => c.req("PUT", "/api/diagrams/landscape/positions", { positions: { atm: { x: 11, y: 21 } } }, { auto: "true" })],
      ["layout", (c) => c.req("PUT", "/api/diagrams/landscape/layout", { sizes: { atm: { w: 200, h: 120 } } }, { auto: "true" })],
      ["workspace", (c) => c.patch("/api/workspace", { description: "x" })],
      ["undo", (c) => c.post("/api/undo")],
    ];
    for (const [what, call] of rows) {
      for (const r of ROLES) {
        const res = await call(s.as[r]);
        expect(res.status, `${what} as ${r}: ${res.text}`).toBe(ARCH[r]);
      }
    }
    const eng = await s.as.engineer.patch("/api/elements/atm", { name: "X" });
    expect(eng.json().detail).toBe("You need `edit` here: the Engineer role does not hold it. Start a draft to propose the change.");
    const view = await s.as.viewer.patch("/api/elements/atm", { name: "X" });
    expect(view.json().detail).toBe("You need `edit` here: the Viewer role does not hold it.");
  });

  it("drafts: create (architect, engineer), edit inside (architect, engineer who started it), apply (architect)", async () => {
    const s = await setup();
    for (const r of ROLES) expect((await s.as[r].post("/api/drafts", { title: `New ${r}` })).status, r).toBe(ARCH_ENG[r]);
    expect((await s.as.viewer.post("/api/drafts", { title: "V" })).json().detail).toMatch(/the Viewer role/);

    const id = await s.draft("engineer");
    const rows: [string, (c: Client) => ReturnType<Client["get"]>][] = [
      ["element", (c) => c.patch("/api/elements/atm", { description: `d ${Math.random()}` })],
      ["new element", (c) => c.post("/api/elements", { kind: "person", name: `P ${Math.random()}` })],
      ["tag group", (c) => c.post("/api/tag-groups", { name: `G ${Math.random()}`, values: [] })],
      ["positions", (c) => c.put("/api/diagrams/landscape/positions", { positions: { atm: { x: 1, y: 2 } } })],
      ["auto positions", (c) => c.req("PUT", "/api/diagrams/landscape/positions", { positions: { atm: { x: 3, y: 4 } } }, { auto: "true" })],
      ["undo", (c) => c.post("/api/undo")],
      ["redo", (c) => c.post("/api/redo")],
      ["planned code edit", (c) => c.post("/api/code/file", { path: `sample_code/new_${Math.random().toString(36).slice(2)}.py`, content: "x = 1\n" })],
      ["planned code change", (c) => c.put("/api/code/file", { path: "sample_code/api/accounts.py", content: `# ${Math.random()}\n` })],
    ];
    for (const [what, call] of rows) {
      for (const r of ROLES) {
        const res = await call(s.as[r].at(`draft:${id}`));
        expect(res.status, `${what} in a draft as ${r}: ${res.text}`).toBe(ARCH_ENG[r]);
      }
    }
    // Draft details are changed by id, whatever version is shown.
    for (const r of ROLES) expect((await s.as[r].patch(`/api/drafts/${id}`, { branch: `feature/${r}` })).status, r).toBe(ARCH_ENG[r]);

    for (const r of ["engineer", "viewer"] as const) {
      const res = await s.as[r].post(`/api/drafts/${id}/apply`, { code: false });
      expect(res.status, r).toBe(403);
      if (r === "engineer") expect(res.json().detail).toBe("You need `draft.apply` here: the Engineer role does not hold it. You can keep working on the draft; someone who holds it applies it.");
      expect((await s.as[r].post(`/api/drafts/${id}/apply`)).status).toBe(403);
    }
    await ok(s.as.architect.post(`/api/drafts/${id}/apply`, { code: false }));
    const withCode = await s.draft("engineer");
    await ok(s.as.engineer.at(`draft:${withCode}`).put("/api/code/file", { path: "sample_code/api/accounts.py", content: "# planned\n" }));
    expect((await s.as.engineer.post(`/api/drafts/${withCode}/apply`)).status).toBe(403);
    await ok(s.as.architect.post(`/api/drafts/${withCode}/apply`));
    expect(fs.readFileSync(path.join(s.dir, "sample_code/api/accounts.py"), "utf-8")).toBe("# planned\n");
  });

  it("engineers change only drafts they started; architects any; everyone reads every draft", async () => {
    const s = await setup();
    const archDraft = await s.draft("architect");
    const engDraft = await s.draft("engineer");
    // A second engineer, signed in under another name.
    const file = usersPath(s.dir);
    addUser(file, "eve", "engineer", testPassword("eve"), TEST_HASH);
    const eve = await s.anon.as("eve");
    const theirs = { architect: archDraft, engineer: engDraft };
    for (const [owner, id] of Object.entries(theirs)) {
      const d = eve.at(`draft:${id}`);
      for (const res of [
        await d.patch("/api/elements/atm", { description: "x" }),
        await d.post("/api/elements", { kind: "person", name: "Eve's person" }),
        await d.put("/api/diagrams/landscape/positions", { positions: { atm: { x: 1, y: 2 } } }),
        await d.post("/api/undo"),
        await d.put("/api/code/file", { path: "sample_code/api/accounts.py", content: "# eve\n" }),
        await eve.patch(`/api/drafts/${id}`, { title: "Eve's now" }),
        await eve.patch(`/api/drafts/${id}`, { branch: "eve" }),
      ]) {
        expect(res.status, res.text).toBe(403);
        expect(res.json().detail).toBe(`This draft belongs to ${owner}: to change another person's draft you need \`draft.edit.any\`. Start your own draft, or ask someone who holds it.`);
      }
      expect((await eve.delete(`/api/drafts/${id}`)).status).toBe(403);
      expect((await eve.post(`/api/drafts/${id}/apply`, { code: false })).status).toBe(403);
      // Reading is open.
      await ok(d.get("/api/state"));
      await ok(eve.get(`/api/drafts/${id}/plan`));
      await ok(eve.get(`/api/drafts/${id}/apply-preview`));
      // Comments are not draft edits.
      await ok(d.post("/api/comments", { kind: "question", target: { type: "element", id: "atm" }, text: "Why?" }));
    }
    // The state says which drafts the user may change, for the UI.
    const st = await ok(eve.get("/api/state"));
    const own = await ok(eve.post("/api/drafts", { title: "Eve's" }));
    expect(Object.fromEntries(st.drafts.map((d: any) => [d.id, d.canEdit]))).toEqual({ [archDraft]: false, [engDraft]: false });
    expect((await ok(eve.get("/api/state"))).drafts.find((d: any) => d.id === own.id).canEdit).toBe(true);
    const inTheirs = await ok(eve.at(`draft:${engDraft}`).get("/api/state"));
    expect(inTheirs.can.editThis).toBe(false);
    expect(inTheirs.readOnly).toBe(true);
    // Their own draft: everything.
    await ok(eve.at(`draft:${own.id}`).patch("/api/elements/atm", { description: "Eve's change" }));
    await ok(eve.patch(`/api/drafts/${own.id}`, { title: "Eve's plan" }));
    // The architect changes and applies an engineer's draft.
    await ok(s.as.architect.at(`draft:${engDraft}`).patch("/api/elements/atm", { description: "Reviewed" }));
    await ok(s.as.architect.patch(`/api/drafts/${engDraft}`, { link: "https://example.com/pr/1" }));
    expect((await ok(s.as.architect.get("/api/state"))).drafts.every((d: any) => d.canEdit)).toBe(true);
    await ok(s.as.architect.post(`/api/drafts/${engDraft}/apply`, { code: false }));
    // A draft with no recorded author (made before sign-in was on): architects only.
    const anon = new Drafts(new Project(s.dir)).create("Before sign-in", "", null);
    const r = await s.as.engineer.at(`draft:${anon}`).patch("/api/elements/atm", { description: "x" });
    expect(r.status).toBe(403);
    expect(r.json().detail).toMatch(/no recorded author/);
    await ok(s.as.architect.at(`draft:${anon}`).patch("/api/elements/atm", { description: "x" }));
  });

  it("without sign-in, anyone changes any draft, as before", async () => {
    const c = client(demoDir());
    const { id } = await ok(c.post("/api/drafts", { title: "D", author: "Someone" }));
    await ok(c.at(`draft:${id}`).patch("/api/elements/atm", { description: "x" }));
    await ok(c.patch(`/api/drafts/${id}`, { title: "Renamed" }));
    expect((await ok(c.get("/api/state"))).drafts[0]).toMatchObject({ id, canEdit: true, canDiscard: true });
  });

  it("discard: architect any draft, engineer only their own, viewer none", async () => {
    const s = await setup();
    const archDraft = await s.draft("architect");
    const engDraft = await s.draft("engineer");
    const viewerTry = await s.as.viewer.delete(`/api/drafts/${engDraft}`);
    expect(viewerTry.status).toBe(403);
    const engTry = await s.as.engineer.delete(`/api/drafts/${archDraft}`);
    expect(engTry.status).toBe(403);
    expect(engTry.json().detail).toBe("This draft belongs to architect: to discard another person's draft you need `draft.discard.any`. Start your own draft, or ask someone who holds it.");
    expect((await s.as.engineer.delete("/api/drafts/no-such-draft")).status).toBe(404);
    await ok(s.as.engineer.delete(`/api/drafts/${engDraft}`));
    await ok(s.as.architect.delete(`/api/drafts/${archDraft}`));
    const another = await s.draft("engineer");
    await ok(s.as.architect.delete(`/api/drafts/${another}`));
  });

  it("real code files: never changed on main, whatever the role (Wave 16b); a draft plans the change", async () => {
    const s = await setup();
    const before = fs.readFileSync(path.join(s.dir, "sample_code/api/accounts.py"), "utf-8");
    for (const r of ROLES) {
      const opened = await ok(s.as[r].get("/api/code/file", { path: "sample_code/api/accounts.py" }));
      expect(opened.readOnly, r).toBe(true);
      const res = await s.as[r].put("/api/code/file", { path: "sample_code/api/accounts.py", content: `# ${r}\n`, mtime: opened.mtime });
      expect(res.status, `${r}: ${res.text}`).toBe(403);
    }
    expect((await s.as.architect.put("/api/code/file", { path: "sample_code/api/accounts.py", content: "# x\n" })).json().detail).toBe(CODE_ON_MAIN);
    // Without `edit`, refused by role first, with the way to a draft.
    expect((await s.as.engineer.put("/api/code/file", { path: "sample_code/api/accounts.py", content: "# x\n" })).json().detail).toMatch(
      /^You need `edit` here: the Engineer role does not hold it\. Open a draft to plan code edits\./,
    );
    // New files and removals outside a draft: refused by role first, then by the draft-only rule.
    expect((await s.as.engineer.post("/api/code/file", { path: "sample_code/n.py", content: "" })).status).toBe(403);
    expect((await s.as.architect.post("/api/code/file", { path: "sample_code/n.py", content: "" })).status).toBe(422);
    expect((await s.as.viewer.delete("/api/code/file?path=sample_code/api/accounts.py")).status).toBe(403);
    expect(fs.readFileSync(path.join(s.dir, "sample_code/api/accounts.py"), "utf-8")).toBe(before);
    // In a draft of their own, an architect plans the edit; the file is written when the draft is applied.
    const id = await s.draft("architect");
    const d = s.as.architect.at(`draft:${id}`);
    const opened = await ok(d.get("/api/code/file", { path: "sample_code/api/accounts.py" }));
    expect(opened.readOnly).toBe(false);
    await ok(d.put("/api/code/file", { path: "sample_code/api/accounts.py", content: "# planned\n", mtime: opened.mtime }));
    expect(fs.readFileSync(path.join(s.dir, "sample_code/api/accounts.py"), "utf-8")).toBe(before);
    await ok(s.as.architect.post(`/api/drafts/${id}/apply`, { code: true }));
    expect(fs.readFileSync(path.join(s.dir, "sample_code/api/accounts.py"), "utf-8")).toBe("# planned\n");
  });

  it(".dp/users.json cannot be read, listed or written through the code routes, even by an architect", async () => {
    const s = await setup();
    const a = s.as.architect;
    const p = ".dp/users.json";
    const before = fs.readFileSync(usersPath(s.dir), "utf-8");
    for (const res of [await a.get("/api/code/file", { path: p }), await a.get("/api/code/file", { path: "sample_code/../.dp/users.json" })]) {
      expect(res.status, res.text).toBe(422);
      expect(res.json().detail).toMatch(/Hidden files and folders/);
    }
    // One of the project's own folders: it reads as not there, as `architecture/` does.
    const listed = await a.get("/api/code/tree", { path: ".dp" });
    expect([listed.status, listed.json()]).toEqual([404, { detail: "No such folder." }]);
    // Main changes no code file at all (Wave 16b): refused before the path is looked at.
    expect((await a.put("/api/code/file", { path: p, content: '{"users": []}' })).json().detail).toBe(CODE_ON_MAIN);
    const id = await s.draft();
    const d = a.at(`draft:${id}`);
    expect((await d.post("/api/code/file", { path: p, content: "{}" })).status).toBe(422);
    expect((await d.put("/api/code/file", { path: p, content: "{}" })).status).toBe(422);
    expect((await d.get("/api/code/file", { path: p })).status).toBe(422);
    const tree = await ok(a.get("/api/code/tree"));
    expect(JSON.stringify(tree)).not.toContain(".dp");
    expect(fs.readFileSync(usersPath(s.dir), "utf-8")).toBe(before);
  });

  it("the server sets a draft's author to the signed-in user", async () => {
    const s = await setup();
    const { id } = await ok(s.as.engineer.post("/api/drafts", { title: "Mine", author: "Somebody Else" }));
    const st = await ok(s.as.architect.get("/api/state"));
    expect(st.drafts.find((d: any) => d.id === id).author).toBe("engineer");
  });

  it("state: me, can, readOnly, defaultLens, canDiscard and canEdit per role and version", async () => {
    const s = await setup();
    const archDraft = await s.draft("architect");
    const engDraft = await s.draft("engineer");
    const lens = { architect: "architect", engineer: "engineer", viewer: "architect" };
    const main = {
      architect: {
        editThis: true,
        createDraft: true,
        applyDraft: true,
        discardDraft: false,
        comment: true,
        attach: true,
        import: true,
        test: true,
        checklist: true,
        reference: true,
        propose: true,
        openLocal: false,
        exportHere: false,
      },
      engineer: {
        editThis: false,
        createDraft: true,
        applyDraft: false,
        discardDraft: false,
        comment: true,
        attach: true,
        import: true,
        test: true,
        checklist: true,
        reference: false,
        propose: true,
        openLocal: false,
        exportHere: false,
      },
      viewer: {
        editThis: false,
        createDraft: false,
        applyDraft: false,
        discardDraft: false,
        comment: true,
        attach: true,
        import: false,
        test: false,
        checklist: false,
        reference: false,
        propose: false,
        openLocal: false,
        exportHere: false,
      },
    };
    for (const r of ROLES) {
      const st = await ok(s.as[r].get("/api/state"));
      expect(st.me).toEqual({ name: r, role: r, roleName: r[0]!.toUpperCase() + r.slice(1) });
      expect(st.loginRequired).toBe(true);
      expect(st.can, r).toEqual(main[r]);
      expect(st.readOnly).toBe(r !== "architect");
      expect(st.defaultLens).toBe(lens[r]);
      const can = Object.fromEntries(st.drafts.map((d: any) => [d.id, d.canDiscard]));
      expect(can, r).toEqual({ [archDraft]: r === "architect", [engDraft]: r !== "viewer" });
      const edit = Object.fromEntries(st.drafts.map((d: any) => [d.id, d.canEdit]));
      expect(edit, r).toEqual({ [archDraft]: r === "architect", [engDraft]: r !== "viewer" });

      for (const [id, discard] of [
        [archDraft, r === "architect"],
        [engDraft, r !== "viewer"],
      ] as const) {
        const ds = await ok(s.as[r].at(`draft:${id}`).get("/api/state"));
        // An engineer changes (and discards) only drafts they started.
        expect(ds.can, `${r} in ${id}`).toEqual({
          editThis: discard,
          createDraft: r !== "viewer",
          applyDraft: r === "architect",
          discardDraft: discard,
          comment: true,
          attach: true,
          import: r !== "viewer",
          test: r !== "viewer",
          checklist: r !== "viewer",
          reference: r === "architect",
          propose: false, // a draft has its own rights
          openLocal: false,
          exportHere: false,
        });
        expect(ds.readOnly).toBe(!discard);
      }
    }
  });

  it("--read-only with sign-in: everyone can sign in and read; nobody can change anything", async () => {
    const s = await setup({ readOnly: true });
    for (const r of ROLES) {
      const st = await ok(s.as[r].get("/api/state"));
      expect(st.me).toEqual({ name: r, role: r, roleName: r[0]!.toUpperCase() + r.slice(1) });
      expect(st.readOnly).toBe(true);
      expect(st.can).toEqual({
        editThis: false,
        createDraft: false,
        applyDraft: false,
        discardDraft: false,
        comment: false,
        attach: false,
        import: false,
        test: false,
        checklist: false,
        reference: false,
        propose: false,
        openLocal: false,
        exportHere: false,
      });
      const res = await s.as[r].patch("/api/elements/atm", { name: "X" });
      expect(res.status).toBe(403);
      expect(res.json().detail).toBe(READ_ONLY_SERVER);
      expect((await s.as[r].post("/api/drafts", { title: "No" })).status).toBe(403);
    }
    expect((await s.as.architect.post("/api/logout")).status).toBe(200);
  });

  it("--read-only without sign-in: everyone is a viewer, as before", async () => {
    const c = client(demoDir(), { readOnly: true });
    const st = await ok(c.get("/api/state"));
    expect(st).toMatchObject({ me: null, loginRequired: false, readOnly: true });
    expect(st.can).toEqual({
      editThis: false,
      createDraft: false,
      applyDraft: false,
      discardDraft: false,
      comment: false,
      attach: false,
      import: false,
      test: false,
      checklist: false,
      reference: false,
      propose: false,
      openLocal: false,
      exportHere: false,
    });
    expect((await c.post("/api/drafts", { title: "No" })).json().detail).toBe(READ_ONLY_SERVER);
  });

  it("decide(): git versions are read-only for every role; unlisted routes are architect-only", () => {
    const who = (role: Who["role"]): Who => ({ user: { name: role, role }, role, cannotSee: [], loginRequired: true, readOnlyServer: false });
    for (const r of ROLES) {
      expect(decide("edit", who(r), "ref:HEAD")).toBe(READ_ONLY_VERSION);
      expect(decide("code", who(r), "ref:main")).toBe(READ_ONLY_VERSION);
      expect(decide("open", who(r), "ref:HEAD")).toBeNull();
    }
    expect(decide(undefined, who("architect"), "main")).toBeNull();
    expect(decide(undefined, who("engineer"), "draft:x")).toBe("No permission rule covers this request, so it needs every project permission: the engineer role does not hold them all.");
    expect(decide(undefined, who("viewer"), "draft:x")).toMatch(/viewer/);
  });

  it("decide(): credentials are the architects'; credentials.check also on a read-only server", () => {
    const who = (role: Who["role"], readOnlyServer = false): Who => ({ user: { name: role, role }, role, cannotSee: [], loginRequired: true, readOnlyServer });
    for (const ref of ["main", "draft:x", "ref:HEAD"]) {
      for (const r of ROLES) {
        const arch = r === "architect";
        expect(decide("credentials", who(r), ref) === null, `credentials ${r} ${ref}`).toBe(arch);
        expect(decide("credentials.check", who(r), ref) === null, `credentials.check ${r} ${ref}`).toBe(arch);
        // Changing, backing up and restoring write: a read-only server refuses everyone.
        expect(decide("credentials", who(r, true), ref), `credentials ${r} ${ref} read-only`).toBe(READ_ONLY_SERVER);
      }
    }
    const needCredentials = "You need the hub permission `credentials` here: you do not hold it. Saved credentials are shared by the whole hub.";
    expect(decide("credentials", who("engineer"), "main")).toBe(needCredentials);
    expect(decide("credentials", who("viewer"), "main")).toBe(needCredentials);
    expect(decide("credentials.check", who("engineer"), "main")).toBe(needCredentials);
    expect(decide("credentials.check", who("viewer"), "main")).toBe(needCredentials);
    expect(decide("credentials.check", who("architect", true), "main")).toBeNull();
  });

  it("ROUTE_RULES: every credentials route has a rule, and only the test route is a check", () => {
    const rules = Object.entries(ROUTE_RULES).filter(([k]) => k.includes("/api/credentials"));
    expect(Object.fromEntries(rules)).toEqual({
      "POST /api/credentials": "credentials",
      "PUT /api/credentials/:name": "credentials",
      "PATCH /api/credentials/:name": "credentials",
      "DELETE /api/credentials/:name": "credentials",
      "POST /api/credentials/backup": "credentials",
      "POST /api/credentials/restore": "credentials",
      "POST /api/credentials/:name/test": "credentials.check",
    });
  });

  it("decide(): import for architects and engineers on any version, import.final for architects; neither on a read-only server", () => {
    const who = (role: Who["role"], readOnlyServer = false): Who => ({ user: { name: role, role }, role, cannotSee: [], loginRequired: true, readOnlyServer });
    const expected: Record<string, Record<Who["role"], boolean>> = {
      import: { architect: true, engineer: true, viewer: false },
      testing: { architect: true, engineer: true, viewer: false },
      "import.final": { architect: true, engineer: false, viewer: false },
    };
    for (const [action, byRole] of Object.entries(expected)) {
      for (const r of ROLES) {
        for (const ref of ["main", "draft:x", "ref:HEAD"]) {
          expect(decide(action as "import", who(r), ref) === null, `${action} ${r} ${ref}`).toBe(byRole[r]);
          expect(decide(action as "import", who(r, true), ref), `${action} ${r} ${ref} read-only`).toBe(READ_ONLY_SERVER);
        }
      }
    }
    expect(decide("import.final", who("engineer"), "main")).toMatch(/^You need `import\.final` here: the engineer role does not hold it\./);
    expect(decide("import", who("viewer"), "main")).toMatch(/viewer/);
  });

  it("every non-GET API route is classified (deny by default), and no rule is stale", () => {
    const app = createApp(demoDir());
    const start = app.routes.findIndex((r) => r.handler.name === "dpAuthorize");
    expect(start).toBeGreaterThan(0);
    const handlers = app.routes.slice(start + 1).filter((r) => r.path.startsWith("/api") && r.method !== "GET");
    const keys = handlers.map((r) => `${r.method} ${r.path}`);
    for (const k of keys) expect(ROUTE_RULES, `add "${k}" to ROUTE_RULES in src/server/auth.ts`).toHaveProperty([k]);
    // A hub's own routes ask for their permission in the handler; a rule can name one of them too.
    const hub = tmpDir();
    initHub(hub);
    const all = new Set([...keys, ...createHubApp(hub).app.routes.map((r) => `${r.method} ${r.path}`)]);
    for (const k of Object.keys(ROUTE_RULES)) expect([...all], `ROUTE_RULES has "${k}", which is no route`).toContain(k);
  });
});

// ---------------------------------------------------------------- CLI

function passwords(stdout: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of stdout.matchAll(/^ {2}(\S+)\s+(architect|engineer|viewer)\s+([a-z0-9]{4}(?:-[a-z0-9]{4}){3})$/gm)) out[m[1]!] = m[3]!;
  return out;
}

async function canSignIn(dir: string, name: string, password: string): Promise<number> {
  return (await client(dir).post("/api/login", { name, password })).status;
}

describe("dp users", () => {
  it("init creates three users with printed passwords, once", async () => {
    const dir = demoDir();
    const r = dp(undefined, "users", "init", dir);
    expect(r.status, r.stderr).toBe(0);
    const pw = passwords(r.stdout);
    expect(Object.keys(pw)).toEqual(["architect", "engineer", "viewer"]);
    expect(r.stdout).toContain("shown only this once");
    expect(r.stdout).toMatch(/Reminder: never commit .*users\.json/);
    expect(readUsers(usersPath(dir))!.map((u) => [u.name, u.role])).toEqual([
      ["architect", "architect"],
      ["engineer", "engineer"],
      ["viewer", "viewer"],
    ]);
    expect(fs.readFileSync(usersPath(dir), "utf-8")).not.toContain(pw.architect!);
    expect(fs.statSync(usersPath(dir)).mode & 0o777).toBe(0o600);
    expect(await canSignIn(dir, "viewer", pw.viewer!)).toBe(200);
    expect(fs.existsSync(path.join(dir, ".gitignore"))).toBe(false); // not a git work tree

    const again = dp(undefined, "users", "init", dir);
    expect(again.status).toBe(1);
    expect(again.stderr).toContain("already exists");
  });

  it.skipIf(!hasGit)("keeps .dp/ out of git", () => {
    const fresh = demoDir();
    execFileSync("git", ["init", "-q"], { cwd: fresh });
    expect(dp(undefined, "users", "init", fresh).stdout).toContain("Created .gitignore with .dp/.");
    expect(fs.readFileSync(path.join(fresh, ".gitignore"), "utf-8")).toBe(".dp/\n");

    const appended = demoDir();
    fs.writeFileSync(path.join(appended, ".gitignore"), "node_modules");
    expect(dp(undefined, "users", "init", appended).stdout).toContain("Added .dp/ to .gitignore.");
    expect(fs.readFileSync(path.join(appended, ".gitignore"), "utf-8")).toBe("node_modules\n.dp/\n");

    const present = demoDir();
    fs.writeFileSync(path.join(present, ".gitignore"), "/.dp\n");
    const r = dp(undefined, "users", "init", present);
    expect(r.stdout).not.toContain(".gitignore");
    expect(fs.readFileSync(path.join(present, ".gitignore"), "utf-8")).toBe("/.dp\n");
  });

  it("a .gitignore that is a link is left alone: it can lead out of the project", () => {
    const dir = tmpDir();
    const outside = path.join(tmpDir(), "notes.txt");
    fs.writeFileSync(outside, "mine\n");
    fs.symlinkSync(outside, path.join(dir, ".gitignore"));
    expect(ensureGitignored(dir)).toBe("none");
    expect(fs.readFileSync(outside, "utf-8")).toBe("mine\n");
  });

  it("remove says where stored conversations were looked for when the users file is a separate one", () => {
    const dir = demoDir();
    const file = path.join(tmpDir(), "users.json");
    expect(dp(undefined, "users", "add", "ann", "--role", "architect", dir, "--users", file).status).toBe(0);
    expect(dp(undefined, "users", "add", "eve", "--role", "viewer", dir, "--users", file).status).toBe(0);
    const r = dp(undefined, "users", "remove", "eve", dir, "--users", file);
    expect(r.stdout).toContain("For another project with this users file, give its folder as [path].");
    expect(r.stdout).toContain(path.basename(dir));
  });

  it("add, passwd, remove and list", async () => {
    const dir = demoDir();
    // The first user of a new file must be an architect.
    expect(dp(undefined, "users", "add", "eve", "--role", "viewer", dir).status).toBe(1);
    const first = dp("first-password\n", "users", "add", "Lead", "--role", "architect", "--password-stdin", dir);
    expect(first.status, first.stderr).toBe(0);
    expect(first.stdout).not.toContain("first-password");
    expect(await canSignIn(dir, "lead", "first-password")).toBe(200);

    const add = dp(undefined, "users", "add", "dev.one", "--role", "engineer", dir);
    expect(add.status, add.stderr).toBe(0);
    const devPw = passwords(add.stdout)["dev.one"]!;
    expect(await canSignIn(dir, "dev.one", devPw)).toBe(200);

    expect(dp(undefined, "users", "add", "DEV.ONE", "--role", "viewer", dir).stderr).toContain('A user named "dev.one" already exists.');
    expect(dp(undefined, "users", "add", "bad name", "--role", "viewer", dir).stderr).toContain("not a valid user name");
    expect(dp(undefined, "users", "add", "x", "--role", "admin", dir).status).not.toBe(0);
    expect(dp("short\n", "users", "add", "x", "--role", "viewer", "--password-stdin", dir).stderr).toContain("at least 8 characters");

    const pass = dp(undefined, "users", "passwd", "Dev.One", dir);
    expect(pass.status, pass.stderr).toBe(0);
    const newPw = passwords(pass.stdout)["dev.one"]!;
    expect(newPw).not.toBe(devPw);
    expect(await canSignIn(dir, "dev.one", devPw)).toBe(401);
    expect(await canSignIn(dir, "dev.one", newPw)).toBe(200);
    expect(dp("set-by-stdin\n", "users", "passwd", "dev.one", "--password-stdin", dir).status).toBe(0);
    expect(await canSignIn(dir, "dev.one", "set-by-stdin")).toBe(200);
    expect(dp(undefined, "users", "passwd", "nobody", dir).stderr).toContain('No user named "nobody".');

    const list = dp(undefined, "users", "list", dir);
    expect(list.stdout).toMatch(/name\s+role\n\s+Lead\s+architect\n\s+dev\.one\s+engineer/);
    expect(list.stdout).not.toContain("scrypt");

    const last = dp(undefined, "users", "remove", "lead", dir);
    expect(last.status).toBe(1);
    expect(last.stderr).toMatch(/would leave no one who can manage this project: .*`people\.manage`/);
    expect(dp(undefined, "users", "remove", "dev.one", dir).status).toBe(0);
    expect(readUsers(usersPath(dir))!.map((u) => u.name)).toEqual(["Lead"]);
    expect(dp(undefined, "users", "list", tmpDir()).stderr).toContain("dp users init");
  });

  it("--users points at another file", async () => {
    const dir = demoDir();
    const file = path.join(tmpDir(), "team-users.json");
    const r = dp(undefined, "users", "init", dir, "--users", file);
    expect(r.status, r.stderr).toBe(0);
    expect(fs.existsSync(usersPath(dir))).toBe(false);
    const pw = passwords(r.stdout);
    const c = client(dir, { usersFile: file });
    expect((await c.post("/api/login", { name: "architect", password: pw.architect })).status).toBe(200);
  });
});

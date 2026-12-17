/** People and roles routes in depth (Wave 26a): permissions per route, no secret in any answer, one-time passwords, the last-manager guard, read-only and sign-in-off servers, bad input; single project and hub. */

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { presetRoles, rolesPath, serializeRoles } from "../../src/core/roles.js";
import { changeUser, hashPassword, readUsers, usersPath, writeUsers } from "../../src/core/users.js";
import { copyDemoHub, createHubApp } from "../../src/server/hub.js";
import { client, Client, demoDir, ok, tmpDir, TEST_HASH, testPassword, writeTestUsers, type Res } from "./helpers.js";

// ---------------------------------------------------------------- fixtures

/** Users for the permission matrix: `lead` manages the project (people.manage) with no hub permission; `ops` holds hub.admin only. */
const MATRIX = [
  { name: "architect", role: "architect" as const },
  { name: "engineer", role: "engineer" as const },
  { name: "viewer", role: "viewer" as const },
  { name: "lead", role: "architect" as const },
  { name: "ops", role: "viewer" as const },
];

function singleSetup() {
  const dir = demoDir();
  const file = writeTestUsers(dir, MATRIX);
  changeUser(file, "lead", { hub: [] });
  changeUser(file, "ops", { hub: ["hub.admin"] });
  return { dir, file, c: new Client(dir) };
}

function hubSetup(readOnly = false) {
  const dir = tmpDir();
  copyDemoHub(dir);
  const file = writeTestUsers(dir, MATRIX);
  changeUser(file, "lead", { hub: [] });
  changeUser(file, "ops", { hub: ["hub.admin"] });
  return { dir, file, c: new Client("", {}, createHubApp(dir, { readOnly }).app) };
}

/** The same server with every request made for hub project `id`. */
const inProject = (c: Client, id: string): Client => new Client("", {}, c.app, { ...c.headers, "X-DP-Project": id });

const text = (file: string) => fs.readFileSync(file, "utf-8");

/** Every file under `dir` with its bytes, to see that a refused request wrote nothing. */
function tree(dir: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (d: string) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else out[path.relative(dir, p)] = fs.readFileSync(p, "utf-8");
    }
  };
  walk(dir);
  return out;
}

const engineerWith = (...extra: string[]) => {
  const r = presetRoles();
  r[1]!.permissions.push(...(extra as never[]));
  return serializeRoles(r);
};

// ---------------------------------------------------------------- permissions per route

interface Route {
  name: string;
  need: "people.manage" | "hub.admin" | "open" | "either";
  prep?: (dir: string) => void;
  call: (c: Client) => Promise<Res>;
}

const ROUTES: Route[] = [
  { name: "GET /api/people", need: "either", call: (c) => c.get("/api/people") },
  { name: "POST /api/people", need: "hub.admin", call: (c) => c.post("/api/people", { name: "newbie", role: "viewer" }) },
  { name: "PATCH /api/people/:name", need: "people.manage", call: (c) => c.patch("/api/people/viewer", { role: "engineer" }) },
  { name: "PUT /api/people/:name/hub", need: "hub.admin", call: (c) => c.put("/api/people/viewer/hub", { hub: ["credentials"] }) },
  { name: "DELETE /api/people/:name", need: "hub.admin", call: (c) => c.delete("/api/people/viewer") },
  { name: "POST /api/people/:name/password", need: "hub.admin", call: (c) => c.post("/api/people/viewer/password") },
  { name: "GET /api/roles", need: "open", call: (c) => c.get("/api/roles") },
  { name: "PUT /api/roles", need: "people.manage", call: (c) => c.put("/api/roles", { roles: presetRoles() }) },
  { name: "GET /api/roles/pending", need: "people.manage", call: (c) => c.get("/api/roles/pending") },
  {
    name: "POST /api/roles/accept",
    need: "people.manage",
    prep: (dir) => fs.writeFileSync(rolesPath(dir), engineerWith("draft.apply")),
    call: async (c) => {
      const p = await c.get("/api/roles/pending");
      return c.post("/api/roles/accept", { hash: p.status === 200 ? (p.json().pending?.hash ?? "x") : "x" });
    },
  },
];

/** Who holds what in the matrix: the users that should and should not pass a route that needs `need`. */
const HOLDERS: Record<Route["need"], { yes: string[]; no: string[] }> = {
  "people.manage": { yes: ["architect", "lead"], no: ["engineer", "viewer", "ops"] },
  "hub.admin": { yes: ["architect", "ops"], no: ["engineer", "viewer", "lead"] },
  either: { yes: ["architect", "lead", "ops"], no: ["engineer", "viewer"] },
  open: { yes: ["architect", "engineer", "viewer", "lead", "ops"], no: [] },
};

describe("each route is allowed with its permission and refused (403, naming it) without", () => {
  for (const mode of ["single project", "hub"] as const) {
    describe(mode, () => {
      const setup = () => (mode === "hub" ? hubSetup() : singleSetup());
      /** The client for a roles route: a hub's project route needs the project header. */
      const target = (c: Client, route: Route) => (mode === "hub" && route.name.includes("/api/roles") ? inProject(c, "payments") : c);
      /** A hub's people routes name the project in the body, not the header. */
      const route = (r: Route): Route => {
        if (mode !== "hub") return r;
        if (r.name === "PATCH /api/people/:name") return { ...r, call: (c) => c.patch("/api/people/viewer", { project: "payments", role: "engineer" }) };
        return r;
      };
      for (const r0 of ROUTES) {
        const r = route(r0);
        for (const who of HOLDERS[r.need].yes) {
          it(`${r.name}: ${who} may`, async () => {
            const s = setup();
            r.prep?.(mode === "hub" ? path.join(s.dir, "payments") : s.dir);
            const hubDir = mode === "hub" ? hubProjectRoot(s.dir, "payments") : s.dir;
            if (r.prep && mode === "hub") r.prep(hubDir);
            const res = await r.call(target(await s.c.as(who), r));
            expect(res.status, res.text).toBe(200);
          });
        }
        for (const who of HOLDERS[r.need].no) {
          it(`${r.name}: ${who} is refused with 403 naming ${r.need}`, async () => {
            const s = setup();
            const before = text(s.file);
            const res = await r.call(target(await s.c.as(who), r));
            expect(res.status, res.text).toBe(403);
            expect(res.text).toContain(r.need === "either" ? "people.manage" : r.need);
            if (r.need === "either") expect(res.text).toContain("hub.admin");
            expect(text(s.file)).toBe(before);
          });
        }
      }
    });
  }
});

/** The folder of hub project `id` (read from hub.json). */
function hubProjectRoot(hubDir: string, id: string): string {
  const hub = JSON.parse(text(path.join(hubDir, "hub.json")));
  const entry = (hub.projects as { id: string; path: string }[]).find((p) => p.id === id)!;
  return path.resolve(hubDir, entry.path);
}

describe("a hub.admin holder without people.manage (single project)", () => {
  it("changes a person's hub permissions through PUT /api/people/:name/hub but not their role", async () => {
    const s = singleSetup();
    const ops = await s.c.as("ops");
    const r = await ops.put("/api/people/engineer/hub", { hub: ["bmo.settings", "credentials"] });
    expect(r.status, r.text).toBe(200);
    expect(readUsers(s.file)!.find((u) => u.name === "engineer")!.hub).toEqual(["credentials", "bmo.settings"]); // canonical order
    expect((await ops.patch("/api/people/engineer", { role: "viewer" })).status).toBe(403);
    expect((await ops.get("/api/roles/pending")).status).toBe(403);
  });

  it("GET /api/people shows every project and the hub permissions to a hub.admin, but a people.manage-only holder does not see hub or everywhere roles", async () => {
    const s = singleSetup();
    const ops = (await (await s.c.as("ops")).get("/api/people")).json();
    expect(ops.hubAdmin).toBe(true);
    expect(ops.people.find((p: any) => p.name === "architect").hub).toEqual(["hub.admin", "credentials", "bmo.settings"]);
    const lead = (await (await s.c.as("lead")).get("/api/people")).json();
    expect(lead.hubAdmin).toBe(false);
    for (const p of lead.people) {
      expect(p.hub).toBeNull();
      expect(p.role).toBeNull();
    }
  });
});

describe("in a hub, a project role only reaches that project", () => {
  it("a manager of payments changes roles in payments, not in onboarding, and sees only their column", async () => {
    const s = hubSetup();
    changeUser(s.file, "engineer", { projects: { payments: "architect" } });
    const boss = await s.c.as("engineer");
    const list = (await boss.get("/api/people")).json();
    expect(list.projects.map((p: any) => p.id)).toEqual(["payments"]);
    expect(list.hubAdmin).toBe(false);
    expect((await boss.patch("/api/people/viewer", { project: "payments", role: "engineer" })).status).toBe(200);
    const no = await boss.patch("/api/people/viewer", { project: "onboarding", role: "engineer" });
    expect(no.status).toBe(403);
    expect(no.text).toContain("people.manage");
    expect(no.json().detail).toBe('You need `people.manage` in the project "onboarding": the Engineer role does not hold it.'); // the role's name, as the page shows it
    expect((await boss.patch("/api/people/viewer", { everywhere: "engineer" })).status).toBe(403); // everywhere is hub.admin
    expect((await boss.post("/api/people", { name: "x", role: "viewer" })).status).toBe(403);
    expect((await inProject(boss, "payments").put("/api/roles", { roles: presetRoles() })).status).toBe(200);
    expect((await inProject(boss, "onboarding").put("/api/roles", { roles: presetRoles() })).status).toBe(403);
  });

  it("a hub.admin holder sets a role everywhere and in one project, and adds a person with per-project roles and hub permissions", async () => {
    const s = hubSetup();
    const ops = await s.c.as("ops"); // hub.admin, viewer everywhere: no people.manage anywhere
    const r = await ops.post("/api/people", { name: "kim", role: "viewer", projects: { payments: "engineer", onboarding: "none" }, hub: ["credentials"] });
    expect(r.status, r.text).toBe(200);
    expect(readUsers(s.file)!.find((u) => u.name === "kim")).toMatchObject({ role: "viewer", projects: { payments: "engineer", onboarding: "none" }, hub: ["credentials"] });
    expect((await ops.patch("/api/people/kim", { everywhere: "engineer" })).status).toBe(200);
    expect((await ops.patch("/api/people/kim", { project: "payments", role: "viewer" })).status).toBe(403); // hub.admin is not people.manage
  });
});

// ---------------------------------------------------------------- secrets

const SECRET_KEY = /hash|salt|session|token|password/i;

/** Every string value and key path in a JSON value. */
function walk(v: unknown, at: string, visit: (path: string, key: string | null, value: unknown) => void, key: string | null = null): void {
  visit(at, key, v);
  if (Array.isArray(v)) v.forEach((x, i) => walk(x, `${at}[${i}]`, visit));
  else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) walk(x, `${at}.${k}`, visit, k);
}

/** The raw secrets of a users file and the session cookies handed out: none may appear in any answer. */
function forbidden(file: string, extra: string[] = []): string[] {
  const out = [...extra];
  for (const u of readUsers(file) ?? []) {
    out.push(u.password);
    const parts = u.password.split("$");
    out.push(parts[4]!, parts[5]!); // salt and hash
  }
  return out;
}

function expectNoSecrets(label: string, r: Res, secrets: string[], allowKeys: string[] = []): void {
  for (const s of secrets) expect(r.text.includes(s), `${label} carries a secret (${s.slice(0, 12)}...)`).toBe(false);
  if (!r.text.trim().startsWith("{") && !r.text.trim().startsWith("[")) return;
  walk(r.json(), "$", (p, k) => {
    if (k && SECRET_KEY.test(k) && !allowKeys.includes(k)) throw new Error(`${label}: key "${p}" looks like a secret`);
  });
}

describe("no answer carries a stored password, a hash, a salt or a session", () => {
  for (const mode of ["single project", "hub"] as const) {
    it(`${mode}: every people, roles, state, me and hub answer, for every user`, async () => {
      const s = mode === "hub" ? hubSetup() : singleSetup();
      const arch = await s.c.as("architect");
      await ok(arch.post("/api/people", { name: "fresh", role: "viewer" })); // a person with a freshly made password
      const cookies = [] as string[];
      const paths = ["/api/people", "/api/people/viewer", "/api/me", "/api/state", "/api/hub", "/api/home"].filter((p) => mode === "hub" || (p !== "/api/hub" && p !== "/api/home"));
      for (const who of ["architect", "lead", "ops", "engineer", "viewer", "fresh"]) {
        let c: Client;
        try {
          c = await s.c.as(who, who === "fresh" ? undefined : testPassword(who));
        } catch {
          continue; // fresh: its password is unknown here
        }
        cookies.push(...Object.values(c.headers).flatMap((h) => h.split("=").slice(1)));
        const secrets = forbidden(s.file, cookies);
        const scoped = mode === "hub" ? inProject(c, "payments") : c;
        const urls = [...paths, "/api/roles", "/api/roles/pending"];
        for (const u of urls) {
          const r = await (u.startsWith("/api/roles") || u === "/api/state" ? scoped : c).get(u);
          expectNoSecrets(`${who} GET ${u}`, r, secrets, u === "/api/roles/pending" ? ["hash"] : []);
        }
        for (const [label, r] of [
          ["PATCH", await c.patch("/api/people/viewer", mode === "hub" ? { project: "payments", role: "viewer" } : { role: "viewer" })],
          ["PUT hub", await c.put("/api/people/viewer/hub", { hub: [] })],
        ] as const) {
          expectNoSecrets(`${who} ${label}`, r, forbidden(s.file, cookies));
        }
      }
    });
  }

  it("the answers that carry the one-time password carry nothing else secret, and no other answer carries any password field", async () => {
    const s = singleSetup();
    const arch = await s.c.as("architect");
    const added = await arch.post("/api/people", { name: "sam", role: "engineer" });
    const reset = await arch.post("/api/people/viewer/password");
    for (const [label, r] of [
      ["add", added],
      ["reset", reset],
    ] as const) {
      expect(r.status).toBe(200);
      const body = r.json();
      expect(Object.keys(body).sort()).toEqual(["password", "person"]);
      expect(typeof body.password).toBe("string");
      expectNoSecrets(label, r, forbidden(s.file), ["password"]);
      expect(r.text.match(/password/g)).toHaveLength(1);
    }
  });
});

describe("one-time passwords", () => {
  it("are returned once with Cache-Control: no-store, stored only as a hash, work to sign in, and are never returned again", async () => {
    for (const mode of ["single project", "hub"] as const) {
      const s = mode === "hub" ? hubSetup() : singleSetup();
      const arch = await s.c.as("architect");
      const added = await arch.post("/api/people", { name: "sam", role: "engineer" });
      expect(added.status, added.text).toBe(200);
      expect(added.headers.get("cache-control")).toBe("no-store");
      const pw = added.json().password as string;
      expect(pw.length).toBeGreaterThanOrEqual(8);
      const stored = readUsers(s.file)!.find((u) => u.name === "sam")!;
      expect(stored.password).toMatch(/^scrypt\$/);
      expect(text(s.file)).not.toContain(pw);
      const sam = await s.c.as("sam", pw);
      expect((await sam.get("/api/me")).status).toBe(200);

      const reset = await arch.post("/api/people/sam/password");
      expect(reset.headers.get("cache-control")).toBe("no-store");
      const pw2 = reset.json().password as string;
      expect(pw2).not.toBe(pw);
      expect(text(s.file)).not.toContain(pw2);
      // Not in any later request, by anyone.
      for (const u of ["/api/people", "/api/people/sam", "/api/me", "/api/state"]) {
        const r = await arch.get(u);
        expect(r.text, u).not.toContain(pw);
        expect(r.text, u).not.toContain(pw2);
      }
      const again = await arch.get("/api/people");
      expect(again.json().people.find((p: any) => p.name === "sam")).not.toHaveProperty("password");
    }
  });

  it("a reset ends the person's existing sessions and the old password; the new one signs in", async () => {
    const s = singleSetup();
    const arch = await s.c.as("architect");
    const sam = await s.c.as("viewer");
    expect((await sam.get("/api/state")).status).toBe(200);
    const pw = (await arch.post("/api/people/viewer/password")).json().password as string;
    expect((await sam.get("/api/state")).status).toBe(401);
    const old = await s.c.post("/api/login", { name: "viewer", password: testPassword("viewer") });
    expect(old.status).toBe(401);
    expect((await (await s.c.as("viewer", pw)).get("/api/state")).status).toBe(200);
    expect((await arch.get("/api/state")).status).toBe(200); // others are not signed out
  });
});

describe("a role change takes effect on the next request", () => {
  it("hub: a project role (and none) applies to the person's open session without signing in again", async () => {
    const s = hubSetup();
    const arch = await s.c.as("architect");
    const eng = await s.c.as("engineer");
    const pay = inProject(eng, "payments");
    const draft = await pay.post("/api/drafts", { title: "one" });
    expect(draft.status, draft.text).toBe(200);
    await ok(arch.patch("/api/people/engineer", { project: "payments", role: "viewer" }));
    const refused = await pay.post("/api/drafts", { title: "two" });
    expect(refused.status).toBe(403);
    expect((await pay.get("/api/state")).status).toBe(200); // still opens
    await ok(arch.patch("/api/people/engineer", { project: "payments", role: "none" }));
    const none = await pay.get("/api/state");
    expect([403, 404]).toContain(none.status);
    expect((await inProject(eng, "onboarding").get("/api/state")).status).toBe(200); // other projects unaffected
    await ok(arch.patch("/api/people/engineer", { project: "payments", role: "engineer" }));
    expect((await pay.post("/api/drafts", { title: "three" })).status).toBe(200);
  });

  it("single project: a role change applies to the person's next request", async () => {
    const s = singleSetup();
    const arch = await s.c.as("architect");
    const eng = await s.c.as("engineer");
    expect((await eng.post("/api/drafts", { title: "one" })).status).toBe(200);
    await ok(arch.patch("/api/people/engineer", { role: "viewer" }));
    const r = await eng.post("/api/drafts", { title: "two" });
    expect([401, 403]).toContain(r.status); // signed out or refused: never allowed
  });

  it("roles saved with a permission removed apply to the next request", async () => {
    const s = singleSetup();
    const arch = await s.c.as("architect");
    const eng = await s.c.as("engineer");
    expect((await eng.post("/api/drafts", { title: "one" })).status).toBe(200);
    const roles = presetRoles();
    roles[1]!.permissions = roles[1]!.permissions.filter((p) => p !== "draft.create");
    await ok(arch.put("/api/roles", { roles }));
    const r = await eng.post("/api/drafts", { title: "two" });
    expect(r.status).toBe(403);
    expect(r.text).toContain("draft.create");
  });
});

// ---------------------------------------------------------------- the guard

describe("the last-manager guard through the API", () => {
  it("single project: remove, demote and take people.manage away from the last manager are 422 with a reason", async () => {
    const dir = demoDir();
    writeTestUsers(dir);
    const c = new Client(dir);
    const arch = await c.as("architect");
    const file = usersPath(dir);
    const before = text(file);
    for (const r of [await arch.delete("/api/people/architect"), await arch.patch("/api/people/architect", { role: "engineer" }), await arch.patch("/api/people/architect", { role: "viewer" })]) {
      expect(r.status, r.text).toBe(422);
      expect(r.text).toContain("people.manage");
    }
    const roles = presetRoles();
    roles[0]!.permissions = roles[0]!.permissions.filter((p) => p !== "people.manage");
    const rr = await arch.put("/api/roles", { roles });
    expect(rr.status).toBe(422);
    expect(rr.text).toContain("people.manage");
    expect(text(file)).toBe(before);
    expect(fs.existsSync(rolesPath(dir))).toBe(false);
  });

  it("hub: setting the last manager of a project to none or another role is 422, and works once there are two", async () => {
    const s = hubSetup();
    const arch = await s.c.as("architect");
    const before = text(s.file);
    // Architect and lead both manage payments: lead is architect everywhere. Take lead away first.
    await ok(arch.patch("/api/people/lead", { project: "payments", role: "none" }));
    await ok(arch.patch("/api/people/ops", { project: "payments", role: "none" }));
    const r = await arch.patch("/api/people/architect", { project: "payments", role: "none" });
    expect(r.status, r.text).toBe(422);
    expect(r.text).toContain("people.manage");
    expect(r.text).toContain("payments");
    expect(readUsers(s.file)!.find((u) => u.name === "architect")!.projects).toBeUndefined();
    expect(text(s.file)).not.toBe(before); // the first two did apply
    await ok(arch.patch("/api/people/viewer", { project: "payments", role: "architect" }));
    await ok(arch.patch("/api/people/architect", { project: "payments", role: "none" })); // now not the last
  });

  it("removing the last hub.admin holder, or taking hub.admin from them, is 422", async () => {
    const dir = demoDir();
    writeTestUsers(dir);
    const file = usersPath(dir);
    const c = new Client(dir);
    const arch = await c.as("architect");
    const before = text(file);
    const a = await arch.put("/api/people/architect/hub", { hub: ["credentials"] });
    expect(a.status, a.text).toBe(422);
    expect(a.text).toContain("hub.admin");
    const b = await arch.put("/api/people/architect/hub", { hub: [] });
    expect(b.status).toBe(422);
    expect(b.text).toContain("hub.admin");
    expect(text(file)).toBe(before);
    await ok(arch.put("/api/people/engineer/hub", { hub: ["hub.admin"] }));
    await ok(arch.put("/api/people/architect/hub", { hub: [] })); // someone else holds it now
  });

  it("a role change that would take hub.admin from the last holder is 422 too (a hub-wide architect holds it by derivation)", async () => {
    const dir = demoDir();
    // Two managers (people.manage), but only `a` holds hub.admin (b's hub list is empty).
    writeTestUsers(dir, [
      { name: "a", role: "architect" },
      { name: "b", role: "architect" },
    ]);
    changeUser(usersPath(dir), "b", { hub: [] });
    const c = new Client(dir);
    const a = await c.as("a");
    const r = await a.patch("/api/people/a", { role: "viewer" });
    expect(r.status, r.text).toBe(422);
    expect(r.text).toMatch(/hub\.admin|people\.manage/);
  });

  it("a people.manage holder without hub.admin cannot grant or take hub permissions through a role change (keepHub)", async () => {
    const s = singleSetup();
    const lead = await s.c.as("lead");
    // Grant: viewer to architect must not give the derived hub permissions.
    await ok(lead.patch("/api/people/viewer", { role: "architect" }));
    expect(readUsers(s.file)!.find((u) => u.name === "viewer")!.hub).toEqual([]);
    const viewer = await s.c.as("viewer");
    expect((await viewer.post("/api/people", { name: "x", role: "viewer" })).status).toBe(403);
    expect((await viewer.put("/api/people/engineer/hub", { hub: ["credentials"] })).status).toBe(403);
    // Take: demoting a hub-wide architect (derived all three) writes the old permissions down.
    writeUsers(s.file, [...readUsers(s.file)!, { name: "old", role: "architect", password: hashPassword("old-password", TEST_HASH) }]);
    await ok(lead.patch("/api/people/old", { role: "viewer" }));
    expect(readUsers(s.file)!.find((u) => u.name === "old")!.hub).toEqual(["hub.admin", "credentials", "bmo.settings"]);
  });

  it("a hub.admin holder's role change derives hub permissions (no `hub` written)", async () => {
    const dir = demoDir();
    writeTestUsers(dir);
    const arch = await new Client(dir).as("architect");
    await ok(arch.patch("/api/people/viewer", { role: "architect" }));
    expect(readUsers(usersPath(dir))!.find((u) => u.name === "viewer")).not.toHaveProperty("hub");
  });
});

// ---------------------------------------------------------------- read-only, sign-in off

describe("a read-only server", () => {
  const writes = (hub = false): [string, (c: Client) => Promise<Res>][] => [
    ["POST /api/people", (c) => c.post("/api/people", { name: "zed", role: "viewer" })],
    ["PATCH /api/people/:name", (c) => c.patch("/api/people/viewer", hub ? { project: "payments", role: "engineer" } : { role: "engineer" })],
    ["PUT /api/people/:name/hub", (c) => c.put("/api/people/viewer/hub", { hub: ["credentials"] })],
    ["DELETE /api/people/:name", (c) => c.delete("/api/people/viewer")],
    ["POST /api/people/:name/password", (c) => c.post("/api/people/viewer/password")],
    ["PUT /api/roles", (c) => c.put("/api/roles", { roles: presetRoles() })],
    ["POST /api/roles/accept", (c) => c.post("/api/roles/accept", { hash: "x" })],
  ];

  it("single project: refuses every write, even from an architect, and changes no file", async () => {
    const dir = demoDir();
    writeTestUsers(dir);
    const arch = await new Client(dir, { readOnly: true }).as("architect");
    const before = tree(dir);
    for (const [name, call] of writes()) {
      const r = await call(arch);
      expect(r.status, name).toBe(403);
    }
    expect(tree(dir)).toEqual(before);
    expect((await arch.get("/api/people")).status).toBe(200); // reading is fine
  });

  it("hub: refuses every write and changes no file", async () => {
    const s = hubSetup(true);
    const arch = await s.c.as("architect");
    const before = tree(s.dir);
    for (const [name, call] of writes(true)) {
      const r = await call(name.includes("roles") ? inProject(arch, "payments") : arch);
      expect(r.status, name).toBe(403);
    }
    expect(tree(s.dir)).toEqual(before);
  });

  it("the roles pending view stays readable for a people.manage holder", async () => {
    const dir = demoDir();
    writeTestUsers(dir);
    fs.writeFileSync(rolesPath(dir), engineerWith("draft.apply"));
    const arch = await new Client(dir, { readOnly: true }).as("architect");
    const r = await arch.get("/api/roles/pending");
    expect(r.status, r.text).toBe(200);
    expect(r.json().pending.diff.lines.join()).toContain("draft.apply");
  });
});

describe("sign-in off", () => {
  it("account routes answer 409 and change nothing; the roles routes work", async () => {
    const dir = demoDir();
    const c = client(dir);
    const before = tree(dir);
    const calls: Promise<Res>[] = [
      c.post("/api/people", { name: "x", role: "viewer" }),
      c.patch("/api/people/viewer", { role: "engineer" }),
      c.put("/api/people/viewer/hub", { hub: [] }),
      c.delete("/api/people/viewer"),
      c.post("/api/people/viewer/password"),
    ];
    for (const r of await Promise.all(calls)) {
      expect(r.status, r.text).toBe(409);
      expect(r.text).toContain("dp users init");
    }
    expect(tree(dir)).toEqual(before);
    expect(fs.existsSync(usersPath(dir))).toBe(false);

    const roles = presetRoles();
    roles[2]!.permissions.push("checklist");
    expect((await ok(c.put("/api/roles", { roles }))).diff.lines).toContain("Viewer gains `checklist`.");
    fs.writeFileSync(rolesPath(dir), engineerWith("draft.apply"));
    const p = await ok(c.get("/api/roles/pending"));
    expect(p.pending.diff.lines.join()).toContain("draft.apply");
    await ok(c.post("/api/roles/accept", { hash: p.pending.hash }));
    expect((await ok(c.get("/api/roles"))).roles.find((r: any) => r.id === "engineer").permissions).toContain("draft.apply");
    expect(fs.existsSync(usersPath(dir))).toBe(false);
  });

  it("a hub with sign-in off: the same", async () => {
    const dir = tmpDir();
    copyDemoHub(dir);
    const c = new Client("", {}, createHubApp(dir).app);
    expect((await c.post("/api/people", { name: "x", role: "viewer" })).status).toBe(409);
    expect((await ok(c.get("/api/people"))).signIn).toBe(false);
    expect((await inProject(c, "payments").get("/api/roles")).status).toBe(200);
  });
});

// ---------------------------------------------------------------- bad input

describe("bad input", () => {
  it("an unknown name is 404 on every route that takes one", async () => {
    for (const mode of ["single project", "hub"] as const) {
      const s = mode === "hub" ? hubSetup() : singleSetup();
      const arch = await s.c.as("architect");
      const before = text(s.file);
      const res = [
        await arch.patch("/api/people/nobody", mode === "hub" ? { project: "payments", role: "viewer" } : { role: "viewer" }),
        await arch.put("/api/people/nobody/hub", { hub: [] }),
        await arch.delete("/api/people/nobody"),
        await arch.post("/api/people/nobody/password"),
      ];
      for (const r of res) expect(r.status, r.text).toBe(404);
      expect(text(s.file)).toBe(before);
    }
  });

  it("an unknown role id is 422 and lists the valid ids (POST, PATCH, a project role, a role file's own ids)", async () => {
    const s = singleSetup();
    const arch = await s.c.as("architect");
    const before = text(s.file);
    for (const r of [await arch.post("/api/people", { name: "zed", role: "boss" }), await arch.patch("/api/people/viewer", { role: "boss" })]) {
      expect(r.status, r.text).toBe(422);
      expect(r.text).toContain("Roles: architect, engineer, viewer");
    }
    expect(text(s.file)).toBe(before);

    const h = hubSetup();
    const ha = await h.c.as("architect");
    const r = await ha.patch("/api/people/viewer", { project: "payments", role: "boss" });
    expect(r.status).toBe(422);
    expect(r.text).toContain("architect, engineer, viewer");
    expect((await ha.patch("/api/people/viewer", { project: "payments", role: "default" })).status).toBe(200); // default removes a project's own role
    expect((await ha.patch("/api/people/viewer", { project: "nowhere", role: "viewer" })).status).toBe(404);
    // A role the project defines is valid; another project does not know it.
    const roles = presetRoles();
    roles.push({ id: "reviewer", name: "Reviewer", permissions: ["open", "comment"], defaultLens: "architect", cannotSee: [] });
    await ok(inProject(ha, "payments").put("/api/roles", { roles }));
    expect((await ha.patch("/api/people/viewer", { project: "payments", role: "reviewer" })).status).toBe(200);
    const other = await ha.patch("/api/people/viewer", { project: "onboarding", role: "reviewer" });
    expect(other.status).toBe(422);
  });

  it("unknown or wrongly typed fields are 422 and name what is allowed", async () => {
    for (const mode of ["single project", "hub"] as const) {
      const s = mode === "hub" ? hubSetup() : singleSetup();
      const arch = await s.c.as("architect");
      const before = text(s.file);
      const bad = [
        await arch.post("/api/people", { name: "zed", role: "viewer", admin: true }),
        await arch.post("/api/people", { name: "zed" }),
        await arch.post("/api/people", { name: "zed", role: "viewer", hub: ["root"] }),
        await arch.post("/api/people", { name: "zed", role: "viewer", hub: "credentials" }),
        await arch.patch("/api/people/viewer", { role: "viewer", password: "x" }),
        await arch.patch("/api/people/viewer", {}),
        await arch.patch("/api/people/viewer", { role: 5 }),
        await arch.put("/api/people/viewer/hub", { hub: ["root"] }),
        await arch.put("/api/people/viewer/hub", { hub: [], role: "architect" }),
        await arch.put("/api/people/viewer/hub", {}),
      ];
      for (const r of bad) expect(r.status, r.text).toBe(422);
      expect(bad[0]!.text).toContain("admin");
      expect(bad[2]!.text).toContain("hub.admin");
      expect(text(s.file)).toBe(before);
    }
    const h = hubSetup();
    const ha = await h.c.as("architect");
    expect((await ha.post("/api/people", { name: "zed", role: "viewer", projects: "payments" })).status).toBe(422);
    expect((await ha.patch("/api/people/viewer", { role: "viewer" })).status).toBe(422); // "project" is required with "role" in a hub
    expect((await ha.post("/api/people", { name: "zed", role: "viewer", projects: { "../x": "viewer" } })).status).toBe(422);
  });

  it("a duplicate or badly formed name is 422; a name with ../ or a slash makes no file outside the users file", async () => {
    for (const mode of ["single project", "hub"] as const) {
      const s = mode === "hub" ? hubSetup() : singleSetup();
      const parent = path.dirname(s.dir);
      const arch = await s.c.as("architect");
      const before = tree(s.dir);
      // Other test files make their own folders in the same parent at the same time: look only for names this test could make.
      const planted = (names: string[]) => names.filter((n) => /^(evil|a|b|x+|\.\.?)$/i.test(n) || n.toLowerCase().includes("evil"));
      const around = planted(fs.readdirSync(parent)).sort();
      expect((await arch.post("/api/people", { name: "viewer", role: "viewer" })).status).toBe(422);
      for (const name of ["../evil", "a/b", "a b", "x".repeat(41), "", "%2e%2e", "..\\evil", ".", ".."]) {
        const r = await arch.post("/api/people", { name, role: "viewer" });
        expect(r.status, `${JSON.stringify(name)}: ${r.text}`).toBe(422);
      }
      for (const raw of ["..%2Fevil", "%2e%2e%2Fevil", "a%2Fb", "..%5Cevil", "%2e%2e"]) {
        for (const r of [
          await arch.patch(`/api/people/${raw}`, { role: "viewer", project: "payments" }),
          await arch.put(`/api/people/${raw}/hub`, { hub: [] }),
          await arch.delete(`/api/people/${raw}`),
          await arch.post(`/api/people/${raw}/password`),
        ]) {
          expect([404, 422], `${raw}: ${r.status} ${r.text}`).toContain(r.status);
        }
      }
      // A literal slash is another route altogether.
      for (const r of [await arch.delete("/api/people/a/b"), await arch.delete("/api/people/../evil")]) expect([404, 405, 422], r.text).toContain(r.status);
      expect(tree(s.dir)).toEqual(before);
      expect(planted(fs.readdirSync(parent)).sort()).toEqual(around);
    }
  });

  it("a name is matched without regard to case and never creates a second account", async () => {
    const s = singleSetup();
    const arch = await s.c.as("architect");
    expect((await arch.post("/api/people", { name: "VIEWER", role: "viewer" })).status).toBe(422);
    expect((await arch.patch("/api/people/Viewer", { role: "engineer" })).status).toBe(200);
    expect(readUsers(s.file)!.filter((u) => u.name.toLowerCase() === "viewer")).toHaveLength(1);
  });

  it("roles: a role file with unknown permissions or fields, or no roles at all, is 422 and nothing is written", async () => {
    const s = singleSetup();
    const arch = await s.c.as("architect");
    const bad = presetRoles() as any[];
    for (const body of [
      { roles: [] },
      { roles: bad.map((r) => ({ ...r, permissions: [...r.permissions, "fly"] })) },
      { roles: bad.map((r) => ({ ...r, extra: 1 })) },
      { roles: bad.map((r) => ({ ...r, permissions: [...r.permissions, "hub.admin"] })) },
      { roles: bad.map((r) => ({ ...r, permissions: [...r.permissions, "commit"] })) },
      { roles: [...bad, { ...bad[0], name: "Dup" }] },
      "nope",
    ]) {
      const r = await arch.put("/api/roles", body);
      expect(r.status, JSON.stringify(body).slice(0, 80) + r.text).toBe(422);
    }
    expect(fs.existsSync(rolesPath(s.dir))).toBe(false);
    expect((await arch.post("/api/roles/accept", {})).status).toBe(422);
  });
});

/** The notices routes (REC-01, CAN-11, Wave 34): GET /api/notices and GET /api/home/notices in a single project and in a hub: the query rules, the names, sign-in, access, a project that fails to load, read-only and the request log. */
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { noticeScope } from "../../src/core/notices.js";
import { rolesFor } from "../../src/core/roles.js";
import { setRole, usersPath } from "../../src/core/users.js";
import { createApp } from "../../src/server/app.js";
import { copyDemoHub, createHubApp } from "../../src/server/hub.js";
import { Client, client, demoDir, ok, ROLE_USERS, tmpDir, writeTestUsers } from "./helpers.js";

const hasGit = spawnSync("git", ["--version"]).status === 0;
const closers: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const f of closers.splice(0)) await f();
});

const target = { type: "element", id: "api-application" };
const say = (c: Client, text: string, author?: string, extra: object = {}) => ok(c.post("/api/comments", { kind: "comment", target, text, ...(author ? { author } : {}), ...extra }));
const reply = (c: Client, id: string, text: string, author?: string) => ok(c.post(`/api/comments/${id}/replies`, { text, ...(author ? { author } : {}) }));
const notices = async (c: Client, query: Record<string, string> = {}) => ok(c.get("/api/notices", query));
const comments = (list: any) => list.notices.filter((n: any) => n.kind === "comment");

/** Every file under a folder with its content: to see that a GET writes nothing. */
function snapshot(dir: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (d: string) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else out[path.relative(dir, p)] = createHash("sha1").update(fs.readFileSync(p)).digest("hex");
    }
  };
  walk(dir);
  return out;
}

/** Make the project folder a git repository whose user.name is `name`. */
function gitNamed(dir: string, name: string): void {
  execFileSync("git", ["init", "-q", "-b", "main"], { cwd: dir, stdio: "ignore" });
  execFileSync("git", ["config", "user.name", name], { cwd: dir, stdio: "ignore" });
}

describe("GET /api/notices, a single project with sign-in off", () => {
  it("answers {now, scope, notices, total}, with the scope of the folder and the server's clock", async () => {
    const dir = demoDir();
    const c = client(dir, { now: () => Date.parse("2026-12-20T12:00:00.000Z") });
    const r = await notices(c);
    expect(Object.keys(r)).toEqual(["now", "scope", "notices", "total"]);
    expect(r.now).toBe("2026-12-20T12:00:00.000Z");
    expect(r.scope).toBe(noticeScope(path.resolve(dir)));
    expect(r.scope).toMatch(/^[0-9a-f]{16}$/);
    // The demo's decisions that need a look are state notices.
    expect(r.notices.length).toBeGreaterThan(0);
    for (const n of r.notices) expect(Object.keys(n)).toEqual(["subject", "kind", "at", "sig", "change", "text", "target"]);
  });

  it("every thread counts, except the ones whose last comment is my own typed name (in any case, trimmed)", async () => {
    const c = client();
    const a = await say(c, "From Ana", "Ana");
    const b = await say(c, "From Me", "Me");
    await reply(c, b.id, "Ana answers", "Ana");
    const mine = await say(c, "Mine alone", " me ");
    const subjects = async (me?: string) => comments(await notices(c, me ? { me } : {})).map((n: any) => n.subject);
    expect((await subjects()).sort()).toEqual([`comment:${a.id}`, `comment:${b.id}`, `comment:${mine.id}`].sort());
    expect((await subjects("ME")).sort()).toEqual([`comment:${a.id}`, `comment:${b.id}`].sort());
    // Ana's name, typed with spaces: her thread and the reply she wrote last are hers; "Me" threads by others stay.
    expect(await subjects("  ana ")).toEqual([`comment:${mine.id}`]);
  });

  it.skipIf(!hasGit)("git's user name counts as mine too, together with the typed name", async () => {
    const dir = demoDir();
    gitNamed(dir, "Gita Git");
    const c = client(dir);
    const g = await say(c, "Written under git's name", "gita git");
    const t = await say(c, "Typed", "Typed Tina");
    const other = await say(c, "Someone else", "Ana");
    const subjects = async (query: Record<string, string> = {}) => comments(await notices(c, query)).map((n: any) => n.subject);
    expect(await subjects()).not.toContain(`comment:${g.id}`);
    expect(await subjects({ me: "Typed Tina" })).not.toContain(`comment:${t.id}`);
    expect(await subjects()).toContain(`comment:${t.id}`);
    expect(await subjects({ me: "Typed Tina" })).toContain(`comment:${other.id}`);
  });

  it.skipIf(!hasGit)("a comment with no name sent is credited to git's name, and is mine", async () => {
    const dir = demoDir();
    gitNamed(dir, "Gita Git");
    const c = client(dir);
    const made = await say(c, "No author sent");
    expect(made.author).toBe("Gita Git");
    expect(comments(await notices(c)).map((n: any) => n.subject)).not.toContain(`comment:${made.id}`);
  });

  it("with no typed name and no git name the name is Anonymous", async () => {
    const was = { global: process.env.GIT_CONFIG_GLOBAL, system: process.env.GIT_CONFIG_NOSYSTEM };
    process.env.GIT_CONFIG_GLOBAL = "/dev/null";
    process.env.GIT_CONFIG_NOSYSTEM = "1";
    try {
      const c = client();
      const anon = await say(c, "Nobody");
      expect(anon.author).toBe("Anonymous");
      const ana = await say(c, "Ana", "Ana");
      expect(comments(await notices(c)).map((n: any) => n.subject)).toEqual([`comment:${ana.id}`]);
    } finally {
      for (const [k, v] of [
        ["GIT_CONFIG_GLOBAL", was.global],
        ["GIT_CONFIG_NOSYSTEM", was.system],
      ] as const) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }
  });

  it("`since` leaves out the events at or before it, and never a state notice", async () => {
    const c = client();
    const t = await say(c, "Hi", "Ana");
    const all = await notices(c);
    const mine = comments(all).find((n: any) => n.subject === `comment:${t.id}`);
    expect(mine.at).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
    const states = all.notices.filter((n: any) => n.at === null);
    expect(states.length).toBeGreaterThan(0);
    const at = await notices(c, { since: mine.at });
    expect(comments(at)).toEqual([]);
    expect(at.total).toBe(0);
    expect(at.notices.filter((n: any) => n.at === null)).toEqual(states);
    const before = await notices(c, { since: new Date(Date.parse(mine.at) - 1).toISOString() });
    expect(comments(before)).toHaveLength(1);
    expect(before.total).toBe(1);
    // The form without a fraction is also a time.
    expect((await c.get("/api/notices", { since: "2020-01-01T00:00:00Z" })).status).toBe(200);
  });

  it("422 for a `since` that is not a UTC time as the server writes it", async () => {
    const c = client();
    const bad = [
      "yesterday",
      "2026-12-21",
      "2026-12-21T09:30:00",
      "2026-12-21T09:30:00+01:00",
      "2026-12-21 09:30:00Z",
      "2026-12-21T09:30Z",
      "2026-02-30T09:30:00.000Z",
      "2026-13-01T09:30:00.000Z",
      "2026-12-21T25:00:00.000Z",
      "2026-12-21T09:30:00.1234567890Z",
      `2026-12-21T09:30:00.${"1".repeat(40)}Z`,
      "",
    ];
    for (const since of bad) {
      const r = await c.get("/api/notices", { since });
      expect(r.status, JSON.stringify(since)).toBe(422);
      expect(r.json().detail, since).toContain('"since"');
    }
    expect((await c.get("/api/notices", { since: "2026-12-21T09:30:00.123456789Z" })).status).toBe(200);
    const empty = await c.get("/api/notices?since=");
    expect(empty.status).toBe(422);
  });

  it("422 for a `me` over 80 characters; a name of 80 is fine, and one that is only white space counts as none", async () => {
    const c = client();
    const long = await c.get("/api/notices", { me: "x".repeat(81) });
    expect(long.status).toBe(422);
    expect(long.json().detail).toContain("80");
    expect((await c.get("/api/notices", { me: "x".repeat(80) })).status).toBe(200);
    expect((await c.get("/api/notices", { me: "   " })).status).toBe(200);
  });

  it("always reads the main model, whatever version the request shows", async () => {
    const c = client(demoDir(), { now: () => Date.parse("2026-12-20T12:00:00.000Z") });
    const { id } = await ok(c.post("/api/drafts", { title: "Plan" }));
    const t = await say(c, "On main", "Ana");
    await ok(c.at(`draft:${id}`).post("/api/decisions", { title: "Only in the draft" }));
    const main = await notices(c);
    const onDraft = await notices(c.at(`draft:${id}`));
    expect(onDraft).toEqual(main);
    expect(comments(onDraft).map((n: any) => n.subject)).toEqual([`comment:${t.id}`]);
    expect(onDraft.notices.some((n: any) => n.text.includes("Only in the draft"))).toBe(false);
    expect((await ok(c.at("main").get("/api/notices"))).scope).toBe(main.scope);
  });

  it("names a target only a draft has, and one nobody has", async () => {
    const c = client();
    const { id } = await ok(c.post("/api/drafts", { title: "Plan" }));
    await ok(c.at(`draft:${id}`).post("/api/elements", { kind: "container", parentId: "internet-banking-system", name: "Ledger" }));
    const inDraft = await ok(c.at(`draft:${id}`).post("/api/comments", { kind: "idea", target: { type: "element", id: "ledger" }, text: "Split it", author: "Ana" }));
    const nowhere = await say(c, "Orphan", "Ana", { target: { type: "element", id: "nowhere" } });
    const list = comments(await notices(c));
    expect(list.find((n: any) => n.subject === `comment:${inDraft.id}`).text).toBe('Ana started an idea about Ledger: "Split it"');
    expect(list.find((n: any) => n.subject === `comment:${nowhere.id}`).text).toContain("about an object not in the main model:");
  });

  it("a draft that is behind main is a notice for everyone; a layout-only change to main is not behind", async () => {
    const c = client();
    const { id } = await ok(c.post("/api/drafts", { title: "Plan" }));
    const behind = async () => (await notices(c)).notices.filter((n: any) => n.kind === "draft-behind");
    expect(await behind()).toEqual([]);
    // Moving a box is a layout change.
    const key = "containers-internet-banking-system";
    await ok(c.put(`/api/diagrams/${key}/positions`, { positions: { "api-application": { x: 333, y: 222 } } }));
    expect((await ok(c.get("/api/state"))).drafts.find((d: any) => d.id === id).behind).toBe(0);
    expect(await behind()).toEqual([]);
    // A change to an object is.
    await ok(c.patch("/api/elements/atm", { description: "Changed" }));
    const [one] = await behind();
    expect(one).toMatchObject({ kind: "draft-behind", sig: "1", change: "count", at: null, target: { type: "draft", id }, text: 'The draft "Plan" is 1 change behind the main model.' });
    expect(one.subject).toMatch(new RegExp(`^draft-behind:${id}@[0-9a-f]{12}$`));
  });
});

describe("GET /api/notices, sign-in on", () => {
  const signedIn = async () => {
    const dir = demoDir();
    const c = client(dir, { users: ROLE_USERS });
    return { dir, c, arch: await c.as("architect"), eng: await c.as("engineer"), view: await c.as("viewer") };
  };

  it("needs a sign-in", async () => {
    const { c } = await signedIn();
    expect((await c.get("/api/notices")).status).toBe(401);
  });

  it("a thread I started gets a notice when someone else replies; the one who replied gets none; the back-and-forth", async () => {
    const { arch, eng } = await signedIn();
    const t = await say(arch, "A question");
    const subjectOf = (list: any) => comments(list).map((n: any) => n.subject);
    expect(subjectOf(await notices(arch))).toEqual([]); // my own comment is not news
    expect(subjectOf(await notices(eng))).toEqual([]); // not mine, and no owner
    await reply(eng, t.id, "First answer");
    let mine = comments(await notices(arch));
    expect(mine).toMatchObject([{ subject: `comment:${t.id}`, sig: "1", change: "count", text: 'engineer replied to "A question" on API Application' }]);
    expect(subjectOf(await notices(eng))).toEqual([]); // the one who replied: not mine, no owner
    await reply(arch, t.id, "My reply");
    expect(subjectOf(await notices(arch))).toEqual([]);
    // The engineer replied, so the thread is theirs too: the architect's reply is news to them.
    expect(comments(await notices(eng)).map((n: any) => [n.subject, n.sig, n.text])).toEqual([[`comment:${t.id}`, "2", 'architect replied to "A question" on API Application']]); // two comments by others: the question and the reply
    await reply(eng, t.id, "Second answer");
    mine = comments(await notices(arch));
    expect(mine[0]).toMatchObject({ sig: "2", text: 'engineer replied to "A question" on API Application' });
    expect(subjectOf(await notices(eng))).toEqual([]);
  });

  it("`me` is ignored: the signed-in name is the only one", async () => {
    const { arch, eng } = await signedIn();
    const t = await say(arch, "Mine");
    await reply(eng, t.id, "Theirs");
    // Typing someone else's name changes nothing for the architect, nor typing the engineer's own for the engineer.
    expect(comments(await notices(arch, { me: "engineer" })).map((n: any) => n.subject)).toEqual([`comment:${t.id}`]);
    expect(comments(await notices(eng, { me: "architect" }))).toEqual([]);
    // The same answer, but for the server's clock (two requests can be a millisecond apart).
    const withoutNow = ({ now: _now, ...rest }: { now: string }) => rest;
    expect(withoutNow(await notices(arch, { me: "x" }))).toEqual(withoutNow(await notices(arch)));
    // `me` is not read at all with sign-in on: one over 80 characters is not refused, and changes nothing.
    expect(withoutNow(await ok(arch.get("/api/notices", { me: "x".repeat(81) })))).toEqual(withoutNow(await notices(arch)));
  });

  it("the owner of the target gets a notice for a comment by someone else, the shown (inherited) owner too", async () => {
    const { arch, eng, view } = await signedIn();
    await ok(arch.patch("/api/elements/internet-banking-system", { owner: "viewer" }));
    await ok(arch.patch("/api/elements/api-application", { owner: "" }));
    const t = await say(arch, "About the API");
    const own = await say(arch, "About the system", undefined, { target: { type: "element", id: "internet-banking-system" } });
    const diagram = await say(arch, "About the diagram", undefined, { target: { type: "diagram", id: "containers-internet-banking-system" } });
    const landscape = await say(arch, "About the landscape", undefined, { target: { type: "diagram", id: "landscape" } });
    const subjects = async (c: Client) =>
      comments(await notices(c))
        .map((n: any) => n.subject)
        .sort();
    expect(await subjects(view)).toEqual([`comment:${t.id}`, `comment:${own.id}`, `comment:${diagram.id}`].sort());
    expect(await subjects(view)).not.toContain(`comment:${landscape.id}`);
    expect(await subjects(eng)).toEqual([]);
    expect(await subjects(arch)).toEqual([]);
  });

  it("a draft changed by someone else is a notice for its author, and not for the one who changed it", async () => {
    const { eng, arch } = await signedIn();
    const { id } = await ok(eng.post("/api/drafts", { title: "Engineer plan" }));
    expect((await notices(eng)).notices.filter((n: any) => n.kind === "draft-changed")).toEqual([]);
    await ok(arch.at(`draft:${id}`).patch("/api/elements/atm", { description: "By the architect" }));
    const mine = (await notices(eng)).notices.filter((n: any) => n.kind === "draft-changed");
    expect(mine).toMatchObject([{ subject: `draft-changed:${id}`, change: "time", text: 'architect changed your draft "Engineer plan".', target: { type: "draft", id } }]);
    expect(mine[0].sig).toBe(mine[0].at);
    expect((await notices(arch)).notices.filter((n: any) => n.kind === "draft-changed")).toEqual([]);
  });

  it("a draft behind main is a notice for its author only", async () => {
    const { eng, arch } = await signedIn();
    const { id } = await ok(eng.post("/api/drafts", { title: "Engineer plan" }));
    await ok(arch.patch("/api/elements/atm", { description: "Main moves on" }));
    const behind = async (c: Client) => (await notices(c)).notices.filter((n: any) => n.kind === "draft-behind");
    expect(await behind(eng)).toMatchObject([{ text: 'Your draft "Engineer plan" is 1 change behind the main model.', target: { id } }]);
    expect(await behind(arch)).toEqual([]);
  });

  it("the decisions that need a look are for everyone who can open the project", async () => {
    const { arch, view } = await signedIn();
    const a = (await notices(arch)).notices.filter((n: any) => n.kind === "decision").map((n: any) => n.subject);
    const v = (await notices(view)).notices.filter((n: any) => n.kind === "decision").map((n: any) => n.subject);
    expect(a.length).toBeGreaterThan(0);
    expect(v).toEqual(a);
  });
});

describe("--read-only", () => {
  it("serves both routes and writes nothing", async () => {
    const dir = demoDir();
    const rw = client(dir);
    await say(rw, "Hello", "Ana");
    const before = snapshot(dir);
    const ro = new Client("", {}, createApp(dir, { readOnly: true }));
    const r = await notices(ro);
    expect(comments(r)).toHaveLength(1);
    expect((await ok(ro.get("/api/home/notices"))).projects[0]).toMatchObject({ id: "main", scope: r.scope });
    expect(snapshot(dir)).toEqual(before);
  });
});

describe("the request log", () => {
  it("names the route pattern and never a value of the query", async () => {
    const dir = demoDir();
    const raw: string[] = [];
    const c = new Client("", {}, createApp(dir, { requestLog: (l) => raw.push(l) }));
    await ok(c.get("/api/notices", { since: "2019-03-04T05:06:07.000Z", me: "Secret Sam" }));
    await ok(c.get("/api/home/notices", { since: "2019-03-04T05:06:07.000Z", me: "Secret Sam" }));
    expect((await c.get("/api/notices", { since: "garbage-since" })).status).toBe(422);
    const lines = raw.map((l) => JSON.parse(l));
    expect(lines.map((l) => [l.route, l.status])).toEqual([
      ["/api/notices", 200],
      ["/api/home/notices", 200],
      ["/api/notices", 422],
    ]);
    const text = raw.join("\n");
    for (const v of ["Secret", "Sam", "2019", "garbage-since", "since=", "me="]) expect(text, v).not.toContain(v);
  });
});

// ---------------------------------------------------------------------------------------------------- hubs

function hub(opts: { users?: boolean; edit?: (dir: string) => void; requestLog?: (l: string) => void } = {}) {
  const dir = tmpDir();
  copyDemoHub(dir);
  if (opts.users) writeTestUsers(dir, ROLE_USERS);
  opts.edit?.(dir);
  const { app, hub: h } = createHubApp(dir, { requestLog: opts.requestLog });
  closers.push(() => h.close());
  return { dir, c: new Client("", {}, app) };
}
const on = (c: Client, project: string) => new Client("", {}, c.app, { ...c.headers, "X-DP-Project": project });
const home = async (c: Client, query: Record<string, string> = {}) => ok(c.get("/api/home/notices", query));
const ids = (h: any) => h.projects.map((p: any) => p.id);

describe("GET /api/home/notices", () => {
  it("one entry per project the person can open, the catalog too, with the scope of each folder and the keys only", async () => {
    const { dir, c } = hub();
    await say(on(c, "payments"), "Hello", "Ana");
    const h = await home(c);
    expect(Object.keys(h)).toEqual(["now", "projects"]);
    expect(h.now).toMatch(/Z$/);
    expect(ids(h).sort()).toEqual(["catalog", "onboarding", "payments"]);
    expect(ids(h)).toEqual(ids(await ok(c.get("/api/home"))));
    for (const p of h.projects) {
      expect(Object.keys(p)).toEqual(["id", "scope", "notices", "total"]);
      for (const n of p.notices) expect(Object.keys(n)).toEqual(["subject", "kind", "at", "sig", "change"]);
    }
    const payments = h.projects.find((p: any) => p.id === "payments");
    expect(payments.scope).toBe(noticeScope(path.join(dir, "payments")));
    expect(payments.notices.some((n: any) => n.kind === "comment")).toBe(true);
    expect(JSON.stringify(h)).not.toContain("Hello");
    // The same scope as the project's own route and as its card on the home page.
    expect((await notices(on(c, "payments"))).scope).toBe(payments.scope);
    expect((await ok(c.get("/api/home"))).projects.find((p: any) => p.id === "payments").noticeScope).toBe(payments.scope);
  });

  it("gives each project's subjects as its own route does", async () => {
    const { c } = hub();
    await say(on(c, "onboarding"), "Hello", "Ana");
    const h = await home(c);
    for (const id of ids(h)) {
      const own = await notices(on(c, id));
      const entry = h.projects.find((p: any) => p.id === id);
      expect(entry.scope).toBe(own.scope);
      expect(entry.total).toBe(own.total);
      expect(entry.notices).toEqual(own.notices.map(({ subject, kind, at, sig, change }: any) => ({ subject, kind, at, sig, change })));
    }
  });

  it("takes the same since and me, with the same 422 rules", async () => {
    const { c } = hub();
    const p = on(c, "payments");
    const t = await say(p, "Hello", "Ana");
    const mine = (h: any) => h.projects.find((x: any) => x.id === "payments").notices.filter((n: any) => n.kind === "comment");
    expect(mine(await home(c))).toHaveLength(1);
    expect(mine(await home(c, { me: "ana" }))).toEqual([]);
    expect(mine(await home(c, { since: mine(await home(c))[0].at }))).toEqual([]);
    expect(t.id).toBeTruthy();
    for (const q of <Record<string, string>[]>[{ since: "yesterday" }, { since: "" }, { since: "2026-02-30T00:00:00.000Z" }, { me: "x".repeat(81) }])
      expect((await c.get("/api/home/notices", q)).status, JSON.stringify(q)).toBe(422);
  });

  it("a project that cannot be loaded is left out, and the answer is still 200", async () => {
    const { c } = hub({ edit: (dir) => fs.writeFileSync(path.join(dir, "onboarding", "architecture", "workspace.json"), "{ this is not json") });
    const r = await c.get("/api/home/notices");
    expect(r.status).toBe(200);
    expect(ids(r.json()).sort()).toEqual(["catalog", "payments"]);
  });

  it("reads only: it does not copy catalog changes into the projects (a request for one project does that, as for any route)", async () => {
    const { dir, c } = hub();
    // The catalog's customer-db changes on disk, behind the app's back.
    const catFile = path.join(dir, "catalog", "architecture", "workspace.json");
    const ws = JSON.parse(fs.readFileSync(catFile, "utf-8"));
    const containers = ws.model.softwareSystems.flatMap((s: any) => s.containers ?? []);
    const entry = containers.find((e: any) => e.id === "customer-db");
    entry.description = "Changed only in the catalog file";
    fs.writeFileSync(catFile, JSON.stringify(ws, null, 2) + "\n");
    const copy = path.join(dir, "payments", "architecture", "workspace.json");
    const before = fs.readFileSync(copy, "utf-8");
    const filesBefore = snapshot(dir);
    await home(c);
    await home(c, { me: "Ana", since: "2020-01-01T00:00:00.000Z" });
    expect(fs.readFileSync(copy, "utf-8")).toBe(before);
    expect(snapshot(dir)).toEqual(filesBefore);
    // The home page's own route syncs copies, so this check would notice if the notices did too.
    await ok(c.get("/api/home"));
    expect(fs.readFileSync(copy, "utf-8")).not.toBe(before);
  });

  it("a hub that is read-only serves it and writes nothing", async () => {
    const dir = tmpDir();
    copyDemoHub(dir);
    const { app, hub: h } = createHubApp(dir, { readOnly: true });
    closers.push(() => h.close());
    const before = snapshot(dir);
    expect(ids(await home(new Client("", {}, app))).sort()).toEqual(["catalog", "onboarding", "payments"]);
    expect(snapshot(dir)).toEqual(before);
  });

  it("the request log names the route, never a value", async () => {
    const raw: string[] = [];
    const { c } = hub({ requestLog: (l) => raw.push(l) });
    await ok(c.get("/api/home/notices", { since: "2019-03-04T05:06:07.000Z", me: "Secret Sam" }));
    await ok(on(c, "payments").get("/api/notices", { me: "Secret Sam" }));
    expect(raw.map((l) => JSON.parse(l).route)).toEqual(["/api/home/notices", "/api/notices"]);
    expect(raw.join("\n")).not.toMatch(/Secret|Sam|2019|since=|me=/);
  });
});

describe("a hub with sign-in", () => {
  it("a project the person has no role in answers 403 and is left out of the home route", async () => {
    const { dir, c } = hub({ users: true });
    setRole(usersPath(dir), "viewer", "none", "onboarding");
    const view = await c.as("viewer");
    expect((await on(view, "onboarding").get("/api/notices")).status).toBe(403);
    expect((await on(view, "payments").get("/api/notices")).status).toBe(200);
    const h = await home(view);
    expect(ids(h)).not.toContain("onboarding");
    expect(ids(h)).toContain("payments");
    expect(JSON.stringify(h)).not.toContain("onboarding");
    const arch = await c.as("architect");
    expect(ids(await home(arch))).toContain("onboarding");
    expect((await on(arch, "onboarding").get("/api/notices")).status).toBe(200);
  });

  it("with “Only people I add”, a person with no role of their own there gets 403 and no entry; one with a role gets both", async () => {
    const onlyPeopleIAdd = (dir: string) => {
      const file = path.join(dir, "hub.json");
      const h = JSON.parse(fs.readFileSync(file, "utf-8"));
      h.projects.find((p: any) => p.id === "payments").onlyPeopleIAdd = true;
      fs.writeFileSync(file, JSON.stringify(h, null, 2) + "\n");
    };
    const { dir, c } = hub({ users: true, edit: onlyPeopleIAdd });
    const view = await c.as("viewer");
    expect((await on(view, "payments").get("/api/notices")).status).toBe(403);
    expect(ids(await home(view))).not.toContain("payments");
    setRole(usersPath(dir), "engineer", "engineer", "payments", [{ id: "payments", roles: rolesFor(path.join(dir, "payments")), onlyPeopleIAdd: true }]);
    const eng = await c.as("engineer");
    expect((await on(eng, "payments").get("/api/notices")).status).toBe(200);
    expect(ids(await home(eng))).toContain("payments");
  });

  it("needs a sign-in", async () => {
    const { c } = hub({ users: true });
    expect((await c.get("/api/home/notices")).status).toBe(401);
    expect((await on(c, "payments").get("/api/notices")).status).toBe(401);
  });

  it("`me` is ignored with sign-in on: each person's own comments are not news to them", async () => {
    const { c } = hub({ users: true });
    const arch = await c.as("architect");
    const eng = await c.as("engineer");
    const t = await say(on(arch, "payments"), "From the architect");
    await reply(on(eng, "payments"), t.id, "From the engineer");
    const mine = async (who: Client, me?: string) => (await home(who, me ? { me } : {})).projects.find((p: any) => p.id === "payments").notices.filter((n: any) => n.kind === "comment");
    expect(await mine(arch)).toHaveLength(1);
    expect(await mine(arch, "engineer")).toHaveLength(1);
    expect(await mine(eng, "architect")).toEqual([]);
    // Not read at all: one over 80 characters is not refused either.
    expect(await mine(arch, "x".repeat(81))).toHaveLength(1);
  });
});

describe("a single project answers the hub route as a hub of one", () => {
  it("one entry, id main, with the same scope as /api/notices", async () => {
    const c = client();
    await say(c, "Hello", "Ana");
    const list = await notices(c);
    const h = await home(c);
    expect(h.projects).toHaveLength(1);
    expect(h.projects[0]).toMatchObject({ id: "main", scope: list.scope, total: list.total });
    expect(h.projects[0].notices).toEqual(list.notices.map(({ subject, kind, at, sig, change }: any) => ({ subject, kind, at, sig, change })));
  });
});

/** Rating rows of the characteristics table (MOD-14, Wave 9): needed stars, one row per save, who set the stars and when, copies, the file text and who may change them. */

import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { initProject } from "../../src/core/project.js";
import { presetRoles, saveRoles } from "../../src/core/roles.js";
import { createHubApp, initHub } from "../../src/server/hub.js";
import { dumpWorkspace, readWorkspace, type Workspace } from "../../src/core/workspace.js";
import { buildIndex, CHARS_KEY } from "../../src/core/modelEdits.js";
import type { Rating, RoleDef } from "../../src/shared/types.js";
import { Client, client, element, ok, tmpDir, type TestUser } from "./helpers.js";

const hasGit = spawnSync("git", ["--version"]).status === 0;
const DAY_1 = Date.parse("2026-03-10T12:00:00Z");
const DAY_2 = Date.parse("2026-03-11T12:00:00Z");

const role = (id: string, permissions: RoleDef["permissions"]): RoleDef => ({ id, name: id, permissions, defaultLens: "architect", cannotSee: [] });
const PEOPLE: TestUser[] = [
  { name: "ana", role: "writer" },
  { name: "ben", role: "writer" },
  { name: "looker", role: "looker" },
  { name: "drafter", role: "drafter" },
];

const wsFile = (dir: string) => path.join(dir, "architecture", "workspace.json");
const fileText = (dir: string) => fs.readFileSync(wsFile(dir), "utf-8");

function editFile(dir: string, fn: (ws: Workspace) => void): void {
  const ws = readWorkspace(wsFile(dir));
  fn(ws);
  fs.writeFileSync(wsFile(dir), dumpWorkspace(ws));
}

/** Put the rating property of an element as this exact text, as a person editing the file could. */
function storeRatings(dir: string, id: string, raw: string): void {
  editFile(dir, (ws) => {
    const el = buildIndex(ws).el(id);
    el.properties = { ...el.properties, [CHARS_KEY]: raw };
  });
}

/** The rows of one element as they are in the file. */
function storedRows(dir: string, id: string): Rating[] {
  const raw = buildIndex(readWorkspace(wsFile(dir))).el(id).properties?.[CHARS_KEY];
  return raw ? (JSON.parse(raw) as Rating[]) : [];
}

/** A new project with a software system `shop` that holds the containers `web` and `api`. */
async function shop() {
  const dir = tmpDir();
  initProject(dir, { name: "Shop" });
  const c = client(dir);
  const make = async (body: object): Promise<string> => (await ok(c.post("/api/elements", body))).id;
  const sys = await make({ kind: "softwareSystem", name: "Shop" });
  const web = await make({ kind: "container", parentId: sys, name: "Web" });
  const api = await make({ kind: "container", parentId: sys, name: "Api" });
  return { dir, sys, web, api };
}

/** The same shop with sign-in on, at a clock the test can move. */
async function signedIn() {
  const p = await shop();
  saveRoles(p.dir, [...presetRoles(), role("writer", ["open", "edit", "draft.create", "draft.edit"]), role("looker", ["open"]), role("drafter", ["open", "draft.create", "draft.edit"])], null);
  const clock = { now: DAY_1 };
  const base = client(p.dir, { users: PEOPLE, now: () => clock.now });
  return { ...p, clock, base, ana: await base.as("ana"), ben: await base.as("ben") };
}

const rate = (c: Client, id: string, characteristic: object) => c.patch(`/api/elements/${id}`, { characteristic });

describe("needed stars", () => {
  it("takes needed stars from 1 to 5 in steps of 0.25, and keeps a row that has nothing else", async () => {
    const { dir, web } = await shop();
    const c = client(dir);
    for (const target of [1, 1.25, 3.5, "3.75", 5]) {
      await ok(rate(c, web, { name: "Security", target }));
      expect(storedRows(dir, web), String(target)).toHaveLength(1);
      expect(storedRows(dir, web)[0]).toMatchObject({ name: "Security", target: Number(target) });
      expect(storedRows(dir, web)[0]).not.toHaveProperty("rating");
    }
  });

  it("refuses other needed stars, in words, and never truncates one", async () => {
    const { dir, web } = await shop();
    const c = client(dir);
    await ok(rate(c, web, { name: "Security", target: 3.25 }));
    const before = fileText(dir);
    for (const target of [3.3, 0.75, 0, 5.25, 6, "high", true]) {
      const r = await rate(c, web, { name: "Security", target });
      expect(r.status, String(target)).toBe(422);
      expect(r.json().detail).toBe("Needed stars for Security must be from 1 to 5 in steps of 0.25.");
      const whole = await c.patch(`/api/elements/${web}`, { characteristics: [{ name: "Security", target }] });
      expect(whole.status, `whole list ${String(target)}`).toBe(422);
    }
    expect(fileText(dir)).toBe(before);
  });

  it("lets another row and the note be changed beside an odd stored value, and keeps the value as it is", async () => {
    const { dir, web } = await shop();
    storeRatings(dir, web, JSON.stringify([{ name: "Security", rating: 3.1, target: 7 }]));
    const c = client(dir);
    await ok(rate(c, web, { name: "Scalability", target: 4 }));
    await ok(rate(c, web, { name: "Security", note: "looked at by hand" }));
    // The odd values sent back as they are pass too; another odd value does not.
    await ok(rate(c, web, { name: "Security", rating: 3.1, target: 7, driving: true }));
    expect(storedRows(dir, web)[0]).toEqual({ name: "Security", rating: 3.1, target: 7, driving: true, note: "looked at by hand" });
    expect((await rate(c, web, { name: "Security", target: 6 })).status).toBe(422);
    await ok(c.patch(`/api/elements/${web}`, { characteristics: [{ name: "Security", rating: 3.1, target: 7 }] }));
    expect(storedRows(dir, web)).toEqual([{ name: "Security", rating: 3.1, target: 7 }]);
  });

  it("takes the first of two stored rows with one name, as every reader does, when the whole list is saved again", async () => {
    const { dir, web } = await shop();
    const rows = [
      { name: "Security", rating: 3, by: "Bo", date: "2026-01-02" },
      { name: "Security", rating: 4 },
    ];
    storeRatings(dir, web, JSON.stringify(rows));
    await ok(client(dir).patch(`/api/elements/${web}`, { characteristics: rows }));
    expect(storedRows(dir, web)).toEqual([rows[0]]);
  });

  it("keeps keys of a row that dp does not know, through one row, the whole list and a rename", async () => {
    const { dir, web } = await shop();
    storeRatings(dir, web, JSON.stringify([{ name: "Security", rating: 3, xFuture: { a: 1 } }]));
    const c = client(dir);
    await ok(rate(c, web, { name: "Security", target: 4 }));
    expect(storedRows(dir, web)[0]).toMatchObject({ rating: 3, target: 4, xFuture: { a: 1 } });
    await ok(c.patch(`/api/elements/${web}`, { characteristics: [{ name: "Security", rating: 2, target: 4 }] }));
    expect(storedRows(dir, web)[0]).toMatchObject({ rating: 2, target: 4, xFuture: { a: 1 } });
    const defs = (await ok(c.get("/api/state"))).characteristics as { name: string }[];
    await ok(
      c.put(
        "/api/characteristics",
        defs.map((d) => (d.name === "Security" ? { ...d, name: "Safety", previousName: "Security" } : d)),
      ),
    );
    expect(storedRows(dir, web)).toEqual([expect.objectContaining({ name: "Safety", rating: 2, target: 4, xFuture: { a: 1 } })]);
  });
});

describe("one row per save", () => {
  it("keeps both rows, each with its own name, when two people edit two rows of one part", async () => {
    const { dir, web, ana, ben } = await signedIn();
    await ok(rate(ana, web, { name: "Security", target: 4 }));
    await ok(rate(ben, web, { name: "Scalability", rating: 2 }));
    await ok(rate(ana, web, { name: "Security", rating: 3 }));
    expect(storedRows(dir, web)).toEqual([
      { name: "Security", rating: 3, target: 4, by: "ana", date: "2026-03-10" },
      { name: "Scalability", rating: 2, by: "ben", date: "2026-03-10" },
    ]);
  });

  it("clears what is sent as null, leaves what is left out, and removes a row with nothing left", async () => {
    const { dir, web } = await shop();
    const c = client(dir);
    await ok(rate(c, web, { name: "Security", rating: 3, target: 4, driving: true, note: "audit" }));
    await ok(rate(c, web, { name: "Scalability", rating: 2 }));
    await ok(rate(c, web, { name: "Security", rating: null }));
    expect(storedRows(dir, web)[0]).toMatchObject({ target: 4, driving: true, note: "audit" });
    expect(storedRows(dir, web)[0]).not.toHaveProperty("rating");
    await ok(rate(c, web, { name: "Security", target: null, driving: null, note: null }));
    expect(storedRows(dir, web).map((r) => r.name)).toEqual(["Scalability"]);
    await ok(rate(c, web, { name: "Scalability", rating: null }));
    expect(storedRows(dir, web)).toEqual([]);
    expect(buildIndex(readWorkspace(wsFile(dir))).el(web).properties?.[CHARS_KEY]).toBeUndefined();
  });

  it("refuses a change of one row together with the whole list, and a change that names no characteristic", async () => {
    const { dir, web } = await shop();
    const c = client(dir);
    const before = fileText(dir);
    const both = await c.patch(`/api/elements/${web}`, { characteristic: { name: "Security", rating: 3 }, characteristics: [] });
    expect(both.status).toBe(422);
    expect(both.json().detail).toContain('"characteristic" (one row) or "characteristics"');
    for (const bad of [null, "Security", {}, { name: "  " }, [{ name: "Security" }]]) {
      expect((await c.patch(`/api/elements/${web}`, { characteristic: bad })).status, JSON.stringify(bad)).toBe(422);
    }
    expect(fileText(dir)).toBe(before);
  });

  it("refuses a name that is not in the list, but lets a row with such a name be cleared", async () => {
    const { dir, web } = await shop();
    storeRatings(dir, web, JSON.stringify([{ name: "Beauty", rating: 3, note: "old" }]));
    const c = client(dir);
    for (const change of [{ rating: 4 }, { target: 2 }, { note: "new" }, { driving: true }]) {
      const r = await rate(c, web, { name: "Beauty", ...change });
      expect(r.status, JSON.stringify(change)).toBe(422);
      expect(r.json().detail).toContain('"Beauty" is not in the list');
    }
    expect((await rate(c, web, { name: "Charm", rating: null })).status).toBe(422);
    await ok(rate(c, web, { name: "Beauty", rating: null, note: null }));
    expect(storedRows(dir, web)).toEqual([]);
  });

  it("does not write over ratings that dp cannot read", async () => {
    const { dir, web } = await shop();
    storeRatings(dir, web, "[{broken");
    const before = fileText(dir);
    const r = await rate(client(dir), web, { name: "Security", rating: 3 });
    expect(r.status).toBe(422);
    expect(r.json().detail).toContain("cannot be read");
    expect(fileText(dir)).toBe(before);
  });

  it("leaves an entry that is no rating row as it is when another row changes", async () => {
    const { dir, web } = await shop();
    storeRatings(dir, web, JSON.stringify([{ rating: 2 }, "a note by hand", { name: "Security", rating: 3 }]));
    await ok(rate(client(dir), web, { name: "Security", rating: 4 }));
    const raw = storedRows(dir, web) as unknown[];
    expect(raw.slice(0, 2)).toEqual([{ rating: 2 }, "a note by hand"]);
    expect(raw[2]).toMatchObject({ name: "Security", rating: 4 });
  });

  it("takes one row for several elements at once, and changes none when one is refused", async () => {
    const { dir, web, api } = await shop();
    const c = client(dir);
    const update = (patches: [string, object][]) => c.post("/api/elements/update", { updates: patches.map(([id, characteristic]) => ({ id, patch: { characteristic } })) });
    await ok(
      update([
        [web, { name: "Security", target: 4 }],
        [api, { name: "Security", rating: 2 }],
      ]),
    );
    expect(storedRows(dir, web)[0]).toMatchObject({ target: 4, date: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) });
    expect(storedRows(dir, api)[0]).toMatchObject({ rating: 2, date: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) });
    const before = fileText(dir);
    const r = await update([
      [web, { name: "Security", target: 5 }],
      [api, { name: "Security", rating: 3.3 }],
    ]);
    expect(r.status).toBe(422);
    expect(fileText(dir)).toBe(before);
  });
});

describe("who set the stars, and when", () => {
  it("is set by the server, and what a request says of it changes nothing", async () => {
    const { dir, web, ana } = await signedIn();
    const forged = { by: "mallory", date: "1999-01-01" };
    await ok(rate(ana, web, { name: "Security", target: 4, ...forged }));
    await ok(
      ana.patch(`/api/elements/${web}`, {
        characteristics: [
          { name: "Security", target: 4, ...forged },
          { name: "Scalability", rating: 2, ...forged },
        ],
      }),
    );
    await ok(ana.post("/api/elements/update", { updates: [{ id: web, patch: { characteristic: { name: "Testability", rating: 1, ...forged } } }] }));
    expect(storedRows(dir, web).map((r) => [r.name, r.by, r.date])).toEqual([
      ["Security", "ana", "2026-03-10"],
      ["Scalability", "ana", "2026-03-10"],
      ["Testability", "ana", "2026-03-10"],
    ]);
    // A request that sends only who and when changes nothing at all.
    const before = fileText(dir);
    await ok(rate(ana, web, { name: "Security", ...forged }));
    expect(fileText(dir)).toBe(before);
  });

  it.each(["rating", "target"])("moves to the person who changes the %s stars", async (key) => {
    const p = await signedIn();
    const { dir, web, ana, clock } = p;
    let ben = p.ben;
    await ok(rate(ana, web, { name: "Security", rating: 2, target: 3 }));
    clock.now = DAY_2;
    ben = await ben.as("ben"); // the session of the day before is over
    await ok(rate(ben, web, { name: "Security", [key]: 5 }));
    expect(storedRows(dir, web)[0]).toMatchObject({ [key]: 5, by: "ben", date: "2026-03-11" });
  });

  it("stays when only the note or driving changes, or the same stars are sent again", async () => {
    const p = await signedIn();
    const { dir, web, ana, clock } = p;
    let ben = p.ben;
    await ok(rate(ana, web, { name: "Security", rating: 2, target: 3 }));
    clock.now = DAY_2;
    ben = await ben.as("ben");
    for (const change of [{ note: "audit" }, { driving: true }, { rating: 2, target: 3 }, { rating: "2", target: "3" }]) {
      await ok(rate(ben, web, { name: "Security", ...change }));
      expect(storedRows(dir, web)[0], JSON.stringify(change)).toMatchObject({ by: "ana", date: "2026-03-10" });
    }
    await ok(ben.patch(`/api/elements/${web}`, { characteristics: [{ name: "Security", rating: 2, target: 3, note: "again", driving: true }] }));
    expect(storedRows(dir, web)[0]).toMatchObject({ note: "again", by: "ana", date: "2026-03-10" });
  });

  it("is dropped when both kinds of stars are cleared, and not added by a note", async () => {
    const { dir, web, ana, ben } = await signedIn();
    await ok(rate(ana, web, { name: "Security", rating: 2, target: 3, note: "why" }));
    await ok(rate(ben, web, { name: "Security", rating: null }));
    expect(storedRows(dir, web)[0]).toMatchObject({ target: 3, by: "ben" });
    await ok(rate(ben, web, { name: "Security", target: null }));
    expect(storedRows(dir, web)).toEqual([{ name: "Security", note: "why" }]);
    await ok(rate(ben, web, { name: "Scalability", note: "not rated yet", driving: true }));
    expect(storedRows(dir, web)[1]).toEqual({ name: "Scalability", driving: true, note: "not rated yet" });
  });

  it("does not come along with a duplicated box, which keeps the stars", async () => {
    const { dir, web, ana } = await signedIn();
    await ok(rate(ana, web, { name: "Security", rating: 2, target: 3, note: "why" }));
    const { id } = await ok(ana.post(`/api/elements/${web}/duplicate`));
    expect(storedRows(dir, id)).toEqual([{ name: "Security", rating: 2, target: 3, note: "why" }]);
    expect(storedRows(dir, web)[0]).toMatchObject({ by: "ana" });
  });

  it("does not come along with a hub project started from a copy, which keeps the stars at every level", async () => {
    const dir = path.join(tmpDir(), "hub");
    initHub(dir, { name: "Test hub" });
    const { app } = createHubApp(dir);
    const demo = new Client("", {}, app, { "X-DP-Project": "demo" });
    const levels = ["internet-banking-system", "api-application", "sign-in-controller"];
    for (const id of levels) await ok(rate(demo, id, { name: "Security", rating: 2, target: 3 }));
    const from = path.join(dir, "demo");
    for (const id of levels) expect(storedRows(from, id).find((r) => r.name === "Security")!.date, id).toBeTruthy();
    await ok(demo.post("/api/hub/projects", { id: "copy", name: "Copy", template: "copy", from: "demo" }));
    for (const id of levels) {
      const row = storedRows(path.join(dir, "copy"), id).find((r) => r.name === "Security")!;
      expect(row, id).toMatchObject({ rating: 2, target: 3 });
      expect(row, id).not.toHaveProperty("by");
      expect(row, id).not.toHaveProperty("date");
    }
    // Not on any rating row of the whole copy (an attached file still says who attached it).
    const copied = [...buildIndex(readWorkspace(wsFile(path.join(dir, "copy")))).elements.keys()].flatMap((id) => storedRows(path.join(dir, "copy"), id));
    expect(copied.length).toBeGreaterThan(levels.length);
    expect(copied.filter((r) => r.by !== undefined || r.date !== undefined)).toEqual([]);
  });
});

describe("the text of workspace.json", () => {
  it("is byte for byte the same after an edit that changes nothing, also for a row written by hand in another order", async () => {
    const { dir, web } = await shop();
    storeRatings(dir, web, '[ {"note":"why","target":4,"name":"Security","rating":3,"by":"zed","date":"2026-01-02"} ]');
    const c = client(dir);
    const before = fileText(dir);
    for (const change of [{}, { rating: 3 }, { target: 4 }, { note: "why" }, { driving: null }, { driving: false }]) {
      await ok(rate(c, web, { name: "Security", ...change }));
      expect(fileText(dir), JSON.stringify(change)).toBe(before);
    }
    await ok(rate(c, web, { name: "Scalability", rating: null }));
    expect(fileText(dir)).toBe(before);
  });

  it("is byte for byte the old one again after undo", async () => {
    const { dir, web } = await shop();
    const c = client(dir);
    await ok(rate(c, web, { name: "Security", rating: 2 }));
    const before = fileText(dir);
    await ok(rate(c, web, { name: "Security", rating: 5, target: 5, note: "x" }));
    expect(fileText(dir)).not.toBe(before);
    await ok(c.post("/api/undo"));
    expect(fileText(dir)).toBe(before);
  });
});

describe("who may change stars", () => {
  const row = { name: "Security", target: 4 };
  const bulk = (id: string) => ({ updates: [{ id, patch: { characteristic: row } }] });

  it("refuses a person without `edit`, on both routes", async () => {
    const { dir, web, base } = await signedIn();
    const looker = await base.as("looker");
    const before = fileText(dir);
    expect((await rate(looker, web, row)).status).toBe(403);
    expect((await looker.post("/api/elements/update", bulk(web))).status).toBe(403);
    expect((await rate(base, web, row)).status).toBe(401);
    expect(fileText(dir)).toBe(before);
  });

  it("takes `draft.edit` in a draft, which is not enough on main", async () => {
    const { dir, web, base } = await signedIn();
    const drafter = await base.as("drafter");
    const before = fileText(dir);
    expect((await rate(drafter, web, row)).status).toBe(403);
    const { id } = await ok(drafter.post("/api/drafts", { title: "Plan" }));
    const inDraft = drafter.at(`draft:${id}`);
    await ok(rate(inDraft, web, row));
    await ok(inDraft.post("/api/elements/update", bulk(web)));
    expect((await element(inDraft, web)).characteristics).toEqual([expect.objectContaining({ target: 4, by: "drafter" })]);
    expect(fileText(dir)).toBe(before);
  });

  it("refuses every change on a read-only server", async () => {
    const { dir, web } = await shop();
    const before = fileText(dir);
    const ro = client(dir, { readOnly: true });
    expect((await rate(ro, web, row)).status).toBe(403);
    expect((await ro.post("/api/elements/update", bulk(web))).status).toBe(403);
    expect((await ro.put("/api/characteristics", [{ name: "Security" }])).status).toBe(403);
    expect(fileText(dir)).toBe(before);
  });

  it.skipIf(!hasGit)("refuses every change of a git version", async () => {
    const { dir, web } = await shop();
    const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false", ...args], { cwd: dir, stdio: "ignore" });
    git("init", "-q", "-b", "main");
    git("add", "-A");
    git("commit", "-q", "-m", "first");
    const before = fileText(dir);
    const old = client(dir).at("ref:HEAD");
    expect((await rate(old, web, row)).status).toBe(403);
    expect((await old.post("/api/elements/update", bulk(web))).status).toBe(403);
    expect((await old.put("/api/characteristics", [{ name: "Security" }])).status).toBe(403);
    expect(fileText(dir)).toBe(before);
  });
});

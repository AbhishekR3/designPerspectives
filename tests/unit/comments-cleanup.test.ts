/** Comment threads and the model (Wave 2a, REC-01): box anchors on placed notes, "Not in this version" (deleted, or still in main or a draft), and the offer to delete threads about objects an apply removes. */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { commentsPath } from "../../src/core/comments.js";
import { presetRoles, saveRoles } from "../../src/core/roles.js";
import { stableJson } from "../../src/core/util.js";
import type { ProjectPermission, RoleDef } from "../../src/shared/permissions.js";
import { client, Client, demoDir, ok, type TestUser } from "./helpers.js";

const diagram = { type: "diagram", id: "containers-internet-banking-system" };
const post = (c: Client, body: object) => c.post("/api/comments", body);
const placed = (extra: object = {}) => ({ kind: "comment", target: diagram, text: "look here", position: { x: 10, y: 20 }, ...extra });
const fileOf = (dir: string, id: string) => path.join(commentsPath(dir), `${id}.json`);

describe("anchoring a placed note to a box", () => {
  it("accepts an anchor with a position, rounds the offset to 0.01, and stores it after the position", async () => {
    const dir = demoDir();
    const c = client(dir);
    const t = await ok(post(c, placed({ anchor: { id: "database", dx: 1.236, dy: -2.004 } })));
    expect(t.anchor).toEqual({ id: "database", dx: 1.24, dy: -2 });
    expect(t.position).toEqual({ x: 10, y: 20 });
    const stored = JSON.parse(fs.readFileSync(fileOf(dir, t.id), "utf-8"));
    expect(Object.keys(stored)).toEqual(["id", "kind", "target", "position", "anchor", "diagram", "author", "at", "text", "status"].filter((k) => k in stored));
    expect(Object.keys(stored).indexOf("anchor")).toBe(Object.keys(stored).indexOf("position") + 1);
    expect((await ok(c.get("/api/comments"))).threads[0].anchor).toEqual({ id: "database", dx: 1.24, dy: -2 });
  });

  it("can be anchored to a line's ID, and keeps its position as the fallback", async () => {
    const c = client(demoDir());
    const t = await ok(post(c, placed({ anchor: { id: "personal-banking-customer--web-application", dx: 0, dy: 5 } })));
    expect(t.anchor.id).toBe("personal-banking-customer--web-application");
    expect(t.position).toEqual({ x: 10, y: 20 });
  });

  it("needs a position: an anchor without one is refused on add and on change, and only a diagram note can have one", async () => {
    const c = client(demoDir());
    const r = await post(c, { kind: "comment", target: diagram, text: "x", anchor: { id: "database", dx: 1, dy: 1 } });
    expect(r.status).toBe(422);
    expect(r.json().detail).toMatch(/place it first/);
    const plain = await ok(post(c, { kind: "comment", target: diagram, text: "unplaced" }));
    expect((await c.patch(`/api/comments/${plain.id}`, { anchor: { id: "database", dx: 1, dy: 1 } })).status).toBe(422);
    const onBox = await post(c, { kind: "comment", target: { type: "element", id: "database" }, text: "x", position: { x: 1, y: 1 } });
    expect(onBox.status).toBe(422);
  });

  it("refuses a bad anchor", async () => {
    const c = client(demoDir());
    for (const anchor of [
      { id: "", dx: 1, dy: 1 },
      { id: "x".repeat(301), dx: 1, dy: 1 },
      { id: "database", dx: "1", dy: 1 },
      { id: "database", dx: 1 },
      { id: "database", dx: 1e7, dy: 1 },
      "database",
      5,
      [],
    ]) {
      const r = await post(c, placed({ anchor }));
      expect(r.status, JSON.stringify(anchor)).toBe(422);
    }
  });

  it("is set, changed and removed with a change of the thread (null removes it); anyone who may comment may anchor", async () => {
    const dir = demoDir();
    const c = client(dir);
    const t = await ok(post(c, placed()));
    expect(t.anchor).toBeUndefined();
    const a = await ok(c.patch(`/api/comments/${t.id}`, { anchor: { id: "database", dx: 3, dy: 4 } }));
    expect(a).toMatchObject({ anchor: { id: "database", dx: 3, dy: 4 }, text: "look here", author: t.author, at: t.at });
    const b = await ok(c.patch(`/api/comments/${t.id}`, { anchor: { id: "api-application", dx: 5, dy: 6 }, position: { x: 50, y: 60 } }));
    expect(b).toMatchObject({ anchor: { id: "api-application" }, position: { x: 50, y: 60 } });
    const gone = await ok(c.patch(`/api/comments/${t.id}`, { anchor: null }));
    expect(gone.anchor).toBeUndefined();
    expect(gone.position).toEqual({ x: 50, y: 60 });
    expect(JSON.parse(fs.readFileSync(fileOf(dir, t.id), "utf-8")).anchor).toBeUndefined();
  });

  it("removing the position drops the anchor with it", async () => {
    const dir = demoDir();
    const c = client(dir);
    const t = await ok(post(c, placed({ anchor: { id: "database", dx: 3, dy: 4 } })));
    const r = await ok(c.patch(`/api/comments/${t.id}`, { position: null }));
    expect(r.position).toBeUndefined();
    expect(r.anchor).toBeUndefined();
    const stored = JSON.parse(fs.readFileSync(fileOf(dir, t.id), "utf-8"));
    expect(stored.position).toBeUndefined();
    expect(stored.anchor).toBeUndefined();
  });

  it("an anchor alone in a hand-edited file (no position) is dropped on reading, and a bad anchor is dropped, the thread kept", async () => {
    const dir = demoDir();
    const c = client(dir);
    const a = await ok(post(c, { kind: "comment", target: diagram, text: "a" }));
    const b = await ok(post(c, placed()));
    const edit = (id: string, f: (o: any) => void) => {
      const o = JSON.parse(fs.readFileSync(fileOf(dir, id), "utf-8"));
      f(o);
      fs.writeFileSync(fileOf(dir, id), stableJson(o));
    };
    edit(a.id, (o) => (o.anchor = { id: "database", dx: 1, dy: 1 }));
    edit(b.id, (o) => (o.anchor = { id: "", dx: "x" }));
    const threads = (await ok(client(dir).get("/api/comments"))).threads;
    expect(threads.map((t: any) => [t.id, t.anchor])).toEqual([
      [a.id, undefined],
      [b.id, undefined],
    ]);
  });

  it("a thread file of 0.6.0 (no anchor) loads, and is written back unchanged after a change to another thread", async () => {
    const dir = demoDir();
    const c = client(dir);
    const old = await ok(post(c, placed({ text: "old placed note" })));
    const other = await ok(post(c, { kind: "idea", target: diagram, text: "another" }));
    // the old file, exactly as 0.6.0 wrote it
    const text = fs.readFileSync(fileOf(dir, old.id), "utf-8");
    expect(text).not.toContain("anchor");
    const fresh = client(dir);
    const loaded = (await ok(fresh.get("/api/comments"))).threads.find((t: any) => t.id === old.id);
    expect(loaded).toMatchObject({ position: { x: 10, y: 20 }, text: "old placed note" });
    expect(loaded.anchor).toBeUndefined();
    await ok(fresh.post(`/api/comments/${other.id}/replies`, { text: "reply" }));
    await ok(fresh.patch(`/api/comments/${other.id}`, { status: "resolved" }));
    expect(fs.readFileSync(fileOf(dir, old.id), "utf-8")).toBe(text);
    // even moving the old note keeps its other fields as they were
    const moved = await ok(fresh.patch(`/api/comments/${old.id}`, { position: { x: 11, y: 21 } }));
    expect(moved.anchor).toBeUndefined();
    expect(JSON.parse(fs.readFileSync(fileOf(dir, old.id), "utf-8"))).toMatchObject({ position: { x: 11, y: 21 }, text: "old placed note" });
  });
});

describe("Not in this version: deleted, or still in main or a draft", () => {
  it("a thread about something no version has is 'deleted'; one about something only a draft has is 'draft'", async () => {
    const c = client(demoDir());
    const { id } = await ok(c.post("/api/drafts", { title: "New box" }));
    const d = c.at(`draft:${id}`);
    const cache = (await ok(d.post("/api/elements", { kind: "container", parentId: "internet-banking-system", name: "Cache Layer" }))).id;
    const inDraft = await ok(post(c, { kind: "comment", target: { type: "element", id: cache }, text: "about the new box" }));
    const nowhere = await ok(post(c, { kind: "comment", target: { type: "element", id: "no-such-element" }, text: "orphan" }));
    const fine = await ok(post(c, { kind: "comment", target: { type: "element", id: "database" }, text: "fine" }));
    const lineNowhere = await ok(post(c, { kind: "comment", target: { type: "relationship", id: "nope" }, text: "line" }));
    const diagNowhere = await ok(post(c, { kind: "comment", target: { type: "diagram", id: "nope-diagram" }, text: "diagram" }));
    expect(inDraft).toMatchObject({ missing: true, missingIn: "draft" });
    expect(nowhere).toMatchObject({ missing: true, missingIn: "deleted" });
    expect(lineNowhere).toMatchObject({ missing: true, missingIn: "deleted" });
    expect(diagNowhere).toMatchObject({ missing: true, missingIn: "deleted" });
    expect(fine.missing).toBeUndefined();
    expect(fine.missingIn).toBeUndefined();
    const list = (await ok(c.get("/api/comments"))).threads;
    expect(list.map((t: any) => t.missingIn)).toEqual(["draft", "deleted", undefined, "deleted", "deleted"]);
    // in the draft itself, the thread is found
    const there = (await ok(d.get("/api/comments"))).threads.find((t: any) => t.id === inDraft.id);
    expect(there.missing).toBeUndefined();
  });

  it("a thread about a box that main has and the draft removed is missing in the draft (and still present in main); deleting it in main makes it 'deleted' once no draft has it", async () => {
    const c = client(demoDir());
    const t = await ok(post(c, { kind: "comment", target: { type: "element", id: "atm" }, text: "about the atm" }));
    const { id } = await ok(c.post("/api/drafts", { title: "No ATM" }));
    await ok(c.at(`draft:${id}`).delete("/api/elements/atm"));
    const inDraftView = (await ok(c.at(`draft:${id}`).get("/api/comments"))).threads[0];
    expect(inDraftView).toMatchObject({ id: t.id, missing: true, missingIn: "draft" }); // main still has it
    expect((await ok(c.get("/api/comments"))).threads[0].missing).toBeUndefined();
    await ok(c.delete("/api/elements/atm"));
    expect((await ok(c.get("/api/comments"))).threads[0]).toMatchObject({ missing: true, missingIn: "deleted" }); // the draft deleted it too
    await ok(c.delete(`/api/drafts/${id}`));
    expect((await ok(c.get("/api/comments"))).threads[0]).toMatchObject({ missing: true, missingIn: "deleted" });
  });

  it("a diagram of an element a draft adds counts as 'draft'", async () => {
    const c = client(demoDir());
    const { id } = await ok(c.post("/api/drafts", { title: "New system" }));
    const sys = (await ok(c.at(`draft:${id}`).post("/api/elements", { kind: "softwareSystem", name: "Billing" }))).id;
    const t = await ok(post(c, { kind: "comment", target: { type: "diagram", id: `context-${sys}` }, text: "about the new diagram" }));
    expect(t).toMatchObject({ missing: true, missingIn: "draft" });
  });
});

describe("apply offers to delete threads about objects it removes", () => {
  const role = (id: string, permissions: ProjectPermission[]): RoleDef => ({ id, name: id, permissions, defaultLens: "architect", cannotSee: [] });
  const APPLY: ProjectPermission[] = ["open", "draft.create", "draft.edit", "draft.apply"];
  const users: TestUser[] = [
    { name: "admin", role: "architect" },
    { name: "alice", role: "commenter" },
    { name: "bob", role: "commenter" },
    { name: "mona", role: "moderator" },
    { name: "nina", role: "silent" },
  ];

  /** A project with sign-in; a draft (by admin) that removes the Database; threads by alice, bob and mona about it, one by alice about the ATM. */
  async function setup() {
    const dir = demoDir();
    saveRoles(dir, [...presetRoles(), role("commenter", ["comment", ...APPLY]), role("moderator", ["comment", "comment.moderate", ...APPLY]), role("silent", APPLY)], null);
    const c = client(dir, { users });
    const [admin, alice, bob, mona, nina] = [await c.as("admin"), await c.as("alice"), await c.as("bob"), await c.as("mona"), await c.as("nina")];
    const about = (id: string, text = "t") => ({ kind: "comment", target: { type: "element", id }, text });
    const t1 = (await ok(post(alice, about("database", "alice on db")))).id as string;
    const t2 = (await ok(post(bob, about("database", "bob on db")))).id as string;
    const t3 = (await ok(post(mona, about("database", "mona on db")))).id as string;
    const t4 = (await ok(post(alice, about("atm", "alice on atm")))).id as string;
    const { id } = await ok(admin.post("/api/drafts", { title: "Drop the database" }));
    await ok(admin.at(`draft:${id}`).delete("/api/elements/database"));
    return { dir, c, id, admin, alice, bob, mona, nina, t1, t2, t3, t4 };
  }
  const exists = async (c: Client, id: string) => (await ok(c.get("/api/comments"))).threads.some((t: any) => t.id === id);
  const hasDatabase = async (c: Client) => (await ok(c.get("/api/state"))).elements.some((e: any) => e.id === "database");

  it("the preview lists the threads about objects the draft removes, with who may delete each", async () => {
    const s = await setup();
    const p = await ok(s.alice.get(`/api/drafts/${s.id}/apply-preview`));
    expect(p.threads.map((t: any) => t.id)).toEqual([s.t1, s.t2, s.t3]); // not the one about the ATM
    expect(p.threads[0]).toMatchObject({ kind: "comment", target: { type: "element", id: "database" }, targetName: "Database", author: "alice", text: "alice on db", mayDelete: true });
    expect(p.threads.map((t: any) => t.mayDelete)).toEqual([true, false, false]);
    expect((await ok(s.mona.get(`/api/drafts/${s.id}/apply-preview`))).threads.map((t: any) => t.mayDelete)).toEqual([true, true, true]);
    expect((await ok(s.nina.get(`/api/drafts/${s.id}/apply-preview`))).threads.map((t: any) => t.mayDelete)).toEqual([false, false, false]);
    // the text is cut at 120 characters
    const long = (await ok(post(s.alice, { kind: "comment", target: { type: "element", id: "database" }, text: "y".repeat(500) }))).id;
    expect((await ok(s.alice.get(`/api/drafts/${s.id}/apply-preview`))).threads.find((t: any) => t.id === long).text).toHaveLength(120);
  });

  it("the preview has no threads when the draft removes nothing, and nothing is deleted without being asked", async () => {
    const s = await setup();
    const { id } = await ok(s.admin.post("/api/drafts", { title: "Rename" }));
    await ok(s.admin.at(`draft:${id}`).patch("/api/elements/atm", { description: "x" }));
    expect((await ok(s.alice.get(`/api/drafts/${id}/apply-preview`))).threads).toEqual([]);
    const r = await ok(s.alice.post(`/api/drafts/${s.id}/apply`, {}));
    expect(r).toMatchObject({ ok: true, threadsDeleted: [], threadsKept: [] });
    for (const t of [s.t1, s.t2, s.t3, s.t4]) expect(await exists(s.admin, t)).toBe(true);
    expect(await hasDatabase(s.admin)).toBe(false);
  });

  it("deletes only the offered threads the person may: their own, not another person's", async () => {
    const s = await setup();
    const r = await ok(s.alice.post(`/api/drafts/${s.id}/apply`, { deleteThreads: [s.t1, s.t2, s.t3] }));
    expect(r.threadsDeleted).toEqual([s.t1]);
    expect(r.threadsKept.map((k: any) => k.id)).toEqual([s.t2, s.t3]);
    for (const k of r.threadsKept) expect(k.reason).toContain("comment.moderate");
    expect(await exists(s.admin, s.t1)).toBe(false);
    expect(await exists(s.admin, s.t2)).toBe(true);
    expect(await hasDatabase(s.admin)).toBe(false);
  });

  it("someone with comment.moderate deletes all of them", async () => {
    const s = await setup();
    const r = await ok(s.mona.post(`/api/drafts/${s.id}/apply`, { deleteThreads: [s.t1, s.t2, s.t3] }));
    expect(r.threadsDeleted).toEqual([s.t1, s.t2, s.t3]);
    expect(r.threadsKept).toEqual([]);
    expect(await exists(s.admin, s.t4)).toBe(true);
  });

  it("a person without `comment` deletes none and the apply still happens", async () => {
    const s = await setup();
    const r = await ok(s.nina.post(`/api/drafts/${s.id}/apply`, { deleteThreads: [s.t1, s.t2, s.t3] }));
    expect(r.threadsDeleted).toEqual([]);
    expect(r.threadsKept).toHaveLength(3);
    for (const k of r.threadsKept) expect(k.reason).toContain("`comment`");
    expect(await exists(s.admin, s.t1)).toBe(true);
    expect(await hasDatabase(s.admin)).toBe(false);
  });

  it("with sign-in off every offered thread may be deleted", async () => {
    const c = client(demoDir());
    const t = (await ok(post(c, { kind: "comment", target: { type: "element", id: "database" }, text: "a", author: "Sam" }))).id;
    const u = (await ok(post(c, { kind: "comment", target: { type: "element", id: "database" }, text: "b", author: "Kim" }))).id;
    const keep = (await ok(post(c, { kind: "comment", target: { type: "element", id: "atm" }, text: "c" }))).id;
    const { id } = await ok(c.post("/api/drafts", { title: "Drop db" }));
    await ok(c.at(`draft:${id}`).delete("/api/elements/database"));
    const p = await ok(c.get(`/api/drafts/${id}/apply-preview`));
    expect(p.threads.map((x: any) => [x.id, x.mayDelete])).toEqual([
      [t, true],
      [u, true],
    ]);
    const r = await ok(c.post(`/api/drafts/${id}/apply`, { deleteThreads: [t, u] }));
    expect(r.threadsDeleted).toEqual([t, u]);
    expect((await ok(c.get("/api/comments"))).threads.map((x: any) => x.id)).toEqual([keep]);
  });

  it("a thread that was not offered, one that no longer exists, and one named twice are handled safely", async () => {
    const s = await setup();
    const r = await ok(s.mona.post(`/api/drafts/${s.id}/apply`, { deleteThreads: [s.t4, "c-0000000000", s.t1, s.t1] }));
    expect(r.threadsDeleted).toEqual([s.t1]);
    expect(r.threadsKept).toEqual([
      { id: s.t4, reason: "It is not about an object this apply removed." },
      { id: "c-0000000000", reason: "That comment no longer exists." },
    ]);
    expect(await exists(s.admin, s.t4)).toBe(true);
  });

  it("threads about an object that main already lacks, or that stays, are never deleted by an apply that does not remove it", async () => {
    const s = await setup();
    const orphan = (await ok(post(s.mona, { kind: "comment", target: { type: "element", id: "was-deleted-earlier" }, text: "orphan" }))).id;
    const r = await ok(s.mona.post(`/api/drafts/${s.id}/apply`, { deleteThreads: [orphan, s.t4] }));
    expect(r.threadsDeleted).toEqual([]);
    expect(r.threadsKept.map((k: any) => k.id)).toEqual([orphan, s.t4]);
  });

  it("refuses a bad deleteThreads, and refusing it applies nothing", async () => {
    const s = await setup();
    for (const bad of ["c-x", [1], { a: 1 }, null]) {
      const r = await s.mona.post(`/api/drafts/${s.id}/apply`, { deleteThreads: bad });
      if (bad === null) continue;
      expect(r.status, JSON.stringify(bad)).toBe(422);
    }
    expect(await hasDatabase(s.admin)).toBe(true);
  });

  it("the model apply is not undone when a thread cannot be deleted", async () => {
    const s = await setup();
    const dirMode = fs.statSync(commentsPath(s.dir)).mode;
    fs.chmodSync(commentsPath(s.dir), 0o555); // files cannot be removed from it
    try {
      const r = await s.mona.post(`/api/drafts/${s.id}/apply`, { deleteThreads: [s.t1] });
      expect(r.status).toBe(200);
      const body = r.json();
      expect(body.ok).toBe(true);
      expect(body.threadsDeleted).toEqual([]);
      expect(body.threadsKept).toHaveLength(1);
      expect(body.threadsKept[0].id).toBe(s.t1);
      expect(body.threadsKept[0].reason).toBeTruthy();
    } finally {
      fs.chmodSync(commentsPath(s.dir), dirMode);
    }
    expect(await hasDatabase(s.admin)).toBe(false);
    expect(await exists(s.admin, s.t1)).toBe(true);
  });

  it("undoing the apply brings back the threads it deleted, as they were; doing it again leaves them", async () => {
    const s = await setup();
    const threads = async () => (await ok(s.admin.get("/api/comments"))).threads;
    const before = await threads();
    await ok(s.mona.post(`/api/drafts/${s.id}/apply`, { deleteThreads: [s.t1, s.t2] }));
    expect(await exists(s.admin, s.t1)).toBe(false);
    expect((await ok(s.admin.post("/api/undo"))).applied).toMatchObject({ draft: "restored", threadsRestored: 2 });
    expect(await hasDatabase(s.admin)).toBe(true);
    expect(await threads()).toEqual(before);
    expect((await ok(s.admin.post("/api/redo"))).applied).toMatchObject({ draft: "removed", threadsRestored: 0 });
    expect(await hasDatabase(s.admin)).toBe(false);
    const about = before.map((t: { target: { id: string } }) => (t.target.id === "database" ? { ...t, missing: true, missingIn: "deleted" } : t));
    expect(await threads()).toEqual(about);
  });
});

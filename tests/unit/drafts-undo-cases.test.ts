/** Undoing the apply of a draft through the routes, over a restart and after a process that stopped half way: who may, what comes back, what still refers to it, and what a person can bring back by hand. */
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CommentStore, commentsPath } from "../../src/core/comments.js";
import { createDecision } from "../../src/core/decisions.js";
import { Drafts } from "../../src/core/drafts.js";
import { buildIndex, createElement, createRelationship, deleteElement, updateElement } from "../../src/core/modelEdits.js";
import { lockEnv } from "../../src/core/modelLock.js";
import { initProject, Project } from "../../src/core/project.js";
import { TRASH_DAYS } from "../../src/core/recovery.js";
import { acceptRoles, presetRoles, rolesPath, serializeRoles } from "../../src/core/roles.js";
import { importToDraft } from "../../src/import/importer.js";
import "../../src/import/review.js";
import { createHubApp, copyDemoHub } from "../../src/server/hub.js";
import { fakeBackend, citedAnswer } from "../../src/assistant/fakeBackend.js";
import { Client, client, demoDir, ok, ROLE_USERS, tmpDir } from "./helpers.js";
import { sampleImport, SAMPLE_NOTES, typeIntake } from "./importFixture.js";

type Tree = Record<string, string>;
/** Files by their path below `dir`, without folders (dp may leave an empty one) and without `skip` at the top. */
function files(dir: string, skip: string[] = [], prefix = ""): Tree {
  const out: Tree = {};
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (!prefix && skip.includes(e.name)) continue;
    const [at, rel] = [path.join(dir, e.name), `${prefix}${e.name}`];
    if (e.isSymbolicLink()) out[rel] = `-> ${fs.readlinkSync(at)}`;
    else if (e.isDirectory()) Object.assign(out, files(at, [], `${rel}/`));
    else out[rel] = fs.readFileSync(at, "latin1");
  }
  return out;
}
const project = (dir: string) => files(dir, [".dp"]);
const trash = (dir: string, ...parts: string[]) => path.join(dir, ".dp", "trash", ...parts);
const applies = (dir: string) => (fs.existsSync(trash(dir)) ? fs.readdirSync(trash(dir)).filter((n) => n.startsWith("apply-")) : []).sort();
const read = (dir: string, rel: string) => fs.readFileSync(path.join(dir, rel), "utf-8");
const under = (t: Tree, prefix: string) => Object.fromEntries(Object.entries(t).filter(([k]) => k.startsWith(prefix)));

/** A project with Shop (Web, Store), a decision, code files and a comment on Store, and the draft Plan, which changes all of it. */
function shop() {
  const dir = tmpDir();
  initProject(dir);
  const main = new Project(dir);
  main.edit((ws, _sc, decs) => {
    createElement(ws, { kind: "softwareSystem", name: "Shop" });
    for (const name of ["Web", "Store"]) createElement(ws, { kind: "container", parentId: "shop", name });
    createRelationship(ws, { sourceId: "web", destinationId: "store", description: "Reads" });
    createDecision(decs, { title: "Keep one store", affects: ["store"] });
  });
  fs.mkdirSync(path.join(dir, "src"));
  fs.writeFileSync(path.join(dir, "src", "web.ts"), "export const web = 1;\n");
  fs.writeFileSync(path.join(dir, "src", "old.ts"), "export const old = 1;\n");
  const comments = new CommentStore(commentsPath(dir));
  const drafts = new Drafts(main);
  const id = drafts.create("Plan", "Drop the store", "Ann", "2026-12-01");
  drafts.update(id, { branch: "feat/search", link: "https://example.com/1" });
  drafts.get(id).edit((ws, sc, decs) => {
    deleteElement(ws, "store");
    createElement(ws, { kind: "container", parentId: "shop", name: "Search" });
    updateElement(ws, sc, "web", { description: "The new web" });
    createDecision(decs, { title: "Search instead" });
  });
  const plan = drafts.codePlan(id);
  plan.write("src/web.ts", "export const web = 2;\n", "export const web = 1;\n");
  plan.write("lib/search.ts", "export const search = 1;\n", null);
  plan.remove("src/old.ts", "export const old = 1;\n");
  const thread = comments.add({ kind: "comment", target: { type: "element", id: "store" }, text: "Why one store?", author: "Ben" });
  return { dir, id, thread };
}

const applyWith = (c: Client, s: { id: string; thread: { id: string } }) => ok(c.post(`/api/drafts/${s.id}/apply`, { deleteThreads: [s.thread.id] }));
const state = (c: Client) => ok(c.get("/api/state"));

/** The demo with an import draft that has planned code, and two of its items accepted. */
async function partly() {
  const dir = demoDir();
  typeIntake(dir, ...SAMPLE_NOTES);
  const drafts = new Drafts(new Project(dir));
  const id = importToDraft(drafts, sampleImport(), { title: "Import C2", author: "Importer", date: "2026-11-16", evidence: null }).draftId;
  const c = client(dir);
  const draft = c.at(`draft:${id}`);
  for (const key of ["object:ledger-events", "relationship:ledger-events--database"]) {
    await ok(draft.post(`/api/import/review/items/${key}`, { action: "accept" }));
  }
  return { dir, id, c, draft };
}

describe("who may", () => {
  it("a person with `edit` and without `draft.apply` can neither undo nor redo an apply; the step stays for one who may", async () => {
    const s = shop();
    const roles = presetRoles().map((r) => (r.id === "engineer" ? { ...r, permissions: [...r.permissions.filter((p) => p !== "draft.apply" && p !== "edit"), "edit" as const] } : r));
    fs.writeFileSync(rolesPath(s.dir), serializeRoles(roles));
    acceptRoles(s.dir, null);
    const c = client(s.dir, { users: ROLE_USERS });
    const [may, mayNot] = [await c.as("architect"), await c.as("engineer")];
    await applyWith(may, s);
    const applied = project(s.dir);
    const needs = "You need `draft.apply` here: the Engineer role does not hold it.";
    const noUndo = await mayNot.post("/api/undo");
    expect([noUndo.status, noUndo.json().detail]).toEqual([403, `The last change on main is the apply of draft "Plan". ${needs} Someone who holds it can undo this apply.`]);
    // The page is told which step it is, so it does not offer what would be refused.
    expect(await state(mayNot)).toMatchObject({ canUndo: true, canRedo: false, stepNeedsApply: ["undo"] });
    expect(await state(may)).not.toHaveProperty("stepNeedsApply");
    // Somebody who cannot change main has no such button, and is not told what the last change was.
    expect(await state(await c.as("viewer"))).not.toHaveProperty("stepNeedsApply");
    expect(project(s.dir)).toEqual(applied);
    await ok(may.post("/api/undo"));
    const undone = project(s.dir);
    const refused = await mayNot.post("/api/redo");
    expect(refused.status).toBe(403);
    expect(refused.json().detail).toBe(`The change to do again is the apply of draft "Plan". ${needs} Someone who holds it can redo this apply.`);
    expect(await state(mayNot)).toMatchObject({ canRedo: true, stepNeedsApply: ["redo"] });
    expect(project(s.dir)).toEqual(undone);
    expect((await ok(may.post("/api/redo"))).applied.draft).toBe("removed");
  });

  it("a read-only server applies, undoes and redoes nothing", async () => {
    const s = shop();
    const c = client(s.dir, { readOnly: true });
    const before = project(s.dir);
    for (const url of [`/api/drafts/${s.id}/apply`, "/api/undo", "/api/redo"]) expect((await c.post(url)).status, url).toBe(403);
    expect(project(s.dir)).toEqual(before);
  });
});

describe("a file of the model changed outside dP after an apply", () => {
  it.each(["workspace.json", "decisions/0001-keep-one-store.md"])("%s: undo writes nothing over it, and the state names the apply and its copy to those it may tell", async (file) => {
    const s = shop();
    const roles = presetRoles().map((r) => (r.id === "engineer" ? { ...r, permissions: [...presetRoles()[0]!.permissions], cannotSee: ["Internal"] } : r));
    fs.writeFileSync(rolesPath(s.dir), serializeRoles(roles));
    acceptRoles(s.dir, null);
    const c = client(s.dir, { users: ROLE_USERS });
    const [may, partly, viewer] = [await c.as("architect"), await c.as("engineer"), await c.as("viewer")];
    await applyWith(may, s);
    expect(await state(may)).not.toHaveProperty("lostApply");
    fs.appendFileSync(path.join(s.dir, "architecture", file), "\n");
    const changed = project(s.dir);
    expect(await ok(may.post("/api/undo"))).toEqual({ ok: false });
    expect(project(s.dir)).toEqual(changed);

    const told = await state(may);
    expect(told).toMatchObject({ canUndo: false, lostApply: { what: 'the apply of draft "Plan"', before: 0, copy: ".dp/trash/apply-1" } });
    expect(fs.existsSync(path.join(s.dir, told.lostApply.copy, "draft", "draft.json"))).toBe(true);
    // Who does not see everything learns nothing of it, nor does who may apply no draft. A draft has a history of its own.
    for (const other of [partly, viewer]) expect(await state(other)).not.toHaveProperty("lostApply");
    const { id } = await ok(may.post("/api/drafts", { title: "Next" }));
    expect(await state(may.at(`draft:${id}`))).not.toHaveProperty("lostApply");
    // Gone, or a later copy under the same number: the folder is not named any more.
    const copy = path.join(s.dir, told.lostApply.copy);
    fs.renameSync(copy, `${copy}-by-hand`);
    expect((await state(may)).lostApply).toEqual({ ...told.lostApply, copy: null });
    await ok(may.post(`/api/drafts/${id}/apply`));
    expect(fs.existsSync(copy)).toBe(true);
    expect((await state(may)).lostApply).toEqual({ ...told.lostApply, copy: null });
  });

  it("is about an apply only: an edit that can be undone no more is not told, nor an apply that was undone", async () => {
    const s = shop();
    const c = client(s.dir);
    const touch = () => fs.appendFileSync(path.join(s.dir, "architecture", "workspace.json"), "\n");
    await ok(c.patch("/api/elements/shop", { description: "Words" }));
    touch();
    expect(await state(c)).not.toHaveProperty("lostApply");
    await applyWith(c, s);
    await ok(c.post("/api/undo"));
    touch();
    const now = await state(c);
    expect(now.drafts).toMatchObject([{ id: s.id }]);
    expect(now).not.toHaveProperty("lostApply");
  });
});

describe("what comes back through the routes", () => {
  it("answers what happened, and the draft is listed again as it was, planned code included", async () => {
    const s = shop();
    const c = client(s.dir);
    const listed = (await state(c)).drafts;
    const planned = async () => {
      const f = await ok(c.at(`draft:${s.id}`).get("/api/code/file", { path: "src/web.ts" }));
      return [f.content, f.original.content, f.planned];
    };
    const was = await planned();
    const before = project(s.dir);
    expect(await applyWith(c, s)).toMatchObject({ ok: true, kept: false, held: 0, undo: "all", threadsDeleted: [s.thread.id] });
    expect((await state(c)).drafts).toEqual([]);
    const undone = await ok(c.post("/api/undo"));
    expect(undone).toEqual({ ok: true, applied: { title: "Plan", draft: "restored", codeRestored: ["lib/search.ts", "src/old.ts", "src/web.ts"], codeLeft: [], threadsRestored: 1 } });
    expect(project(s.dir)).toEqual(before);
    expect((await state(c)).drafts).toEqual(listed);
    expect(listed).toMatchObject([{ id: s.id, title: "Plan", author: "Ann", description: "Drop the store", branch: "feat/search", link: "https://example.com/1", plannedFiles: 3 }]);
    expect(await planned()).toEqual(was);
    expect((await ok(c.get("/api/comments"))).threads.map((t: { id: string }) => t.id)).toEqual([s.thread.id]);
  });

  it("answers for a partial apply that the draft stayed, and the import review holds the accepted items again", async () => {
    const { dir, id, c, draft } = await partly();
    const review = await ok(draft.get("/api/import/review"));
    const before = project(dir);
    const applied = await ok(c.post(`/api/drafts/${id}/apply`));
    expect(applied).toMatchObject({ ok: true, kept: true, undo: "all" });
    expect(applied.held).toBeGreaterThan(0);
    expect((await ok(draft.get("/api/import/review"))).review.items["object:ledger-events"]).toBeUndefined();
    expect(await ok(c.post("/api/undo"))).toEqual({ ok: true, applied: { title: "Import C2", draft: "kept", codeRestored: [], codeLeft: [], threadsRestored: 0 } });
    expect(project(dir)).toEqual(before);
    expect(await ok(draft.get("/api/import/review"))).toEqual(review);
    expect(await ok(c.post("/api/redo"))).toMatchObject({ ok: true, applied: { draft: "kept" } });
  });

  it("a redo of a partial apply writes the code that the apply wrote, although the draft planned that file anew before the undo", async () => {
    const { dir, id, c, draft } = await partly();
    await ok(draft.post("/api/code/file", { path: "lib/ledger.ts", content: "export const first = 1;\n" }));
    await ok(c.post(`/api/drafts/${id}/apply`));
    expect(read(dir, "lib/ledger.ts")).toBe("export const first = 1;\n");
    await ok(draft.put("/api/code/file", { path: "lib/ledger.ts", content: "export const second = 2;\n", previous: "export const first = 1;\n" }));
    await ok(c.post("/api/undo"));
    expect(fs.existsSync(path.join(dir, "lib", "ledger.ts"))).toBe(false);
    const redone = (await ok(c.post("/api/redo"))).applied;
    expect(redone.codeLeft).toEqual([]);
    expect(read(dir, "lib/ledger.ts")).toBe("export const first = 1;\n");
  });

  it("BMO's conversations and the design reviews about the draft are still about it", async () => {
    const s = shop();
    fs.mkdirSync(path.join(s.dir, ".dp"), { recursive: true });
    fs.writeFileSync(path.join(s.dir, ".dp", "bmo.json"), JSON.stringify({ enabled: true, backend: "direct", provider: "ollama", model: "m" }));
    const c = client(s.dir, { bmoBackend: fakeBackend({ ask: citedAnswer([{ text: "It serves pages.", cites: [{ kind: "model", ref: "web" }] }]) }) });
    const draft = c.at(`draft:${s.id}`);
    const question = { task: "ask", text: "What does Web do?", refs: ["web"], lens: "architect", conversation: "new" };
    const { hash } = await ok(draft.post("/api/bmo/preview", question));
    await ok(draft.post("/api/bmo/run", { ...question, hash }));
    const review = await ok(draft.post("/api/reviews", { scope: { type: "project" }, list: true, notes: [], findings: [], rules: [] }));
    const chats = await ok(c.get("/api/bmo/conversations"));
    expect(chats.conversations).toHaveLength(1);
    const rows = await ok(draft.get(`/api/reviews/${review.review.id}`));

    await applyWith(c, s);
    expect((await ok(c.get("/api/bmo/conversations"))).conversations).toEqual(chats.conversations);
    await ok(c.post("/api/undo"));
    expect((await ok(c.get("/api/bmo/conversations"))).conversations).toEqual(chats.conversations);
    expect(await ok(draft.get(`/api/reviews/${review.review.id}`))).toEqual(rows);
  });

  it("no new draft with the same title takes the ID while the apply can be undone", async () => {
    const s = shop();
    const c = client(s.dir);
    await applyWith(c, s);
    expect(await ok(c.post("/api/drafts", { title: "Plan" }))).toEqual({ id: "plan-2" });
    await ok(c.post("/api/drafts/plan-2/apply"));
    await ok(c.post("/api/undo"));
    expect((await ok(c.post("/api/undo"))).applied.draft).toBe("restored");
    expect((await state(c)).drafts.map((d: { id: string }) => d.id).sort()).toEqual(["plan", "plan-2"]);
  });
});

describe("a stored file of the applied draft", () => {
  const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0, 0x1f, 0x15, 0xc4, 0x89]);

  it("cannot be removed while an undo could need it", async () => {
    const s = shop();
    const c = client(s.dir);
    const uploaded = await c.upload(png, "sketch.png");
    expect(uploaded.status, uploaded.text).toBe(200);
    const { hash } = uploaded.json();
    // Only the draft has it, on an element that main gets, and main takes it off again.
    await ok(c.at(`draft:${s.id}`).post("/api/elements/search/attachments", { add: [{ hash, name: "sketch.png" }] }));
    await applyWith(c, s);
    await ok(c.post("/api/elements/search/attachments", { remove: [hash] }));
    expect((await c.delete(`/api/attachments/${hash}`)).status).toBe(422);
    await ok(c.post("/api/undo"));
    await ok(c.post("/api/undo"));
    expect((await state(c.at(`draft:${s.id}`))).elements.find((e: { id: string }) => e.id === "search")).toBeDefined();
    expect((await c.delete(`/api/attachments/${hash}`)).status).toBe(422);
  });

  it("that only a comment deleted by the apply used cannot be removed either", async () => {
    const s = shop();
    const c = client(s.dir);
    const { hash } = (await c.upload(png, "sketch.png")).json();
    await ok(c.patch(`/api/comments/${s.thread.id}`, { text: `![x](attachment:${hash})` }));
    await applyWith(c, s);
    expect((await c.delete(`/api/attachments/${hash}`)).status).toBe(422);
    await ok(c.post("/api/attachments/remove-unused"));
    await ok(c.post("/api/undo"));
    expect((await c.get(`/api/attachments/${hash}`)).status).toBe(200);
  });
});

describe("in a hub", () => {
  it("an undo in one project leaves the other and its history as they are", async () => {
    const dir = tmpDir();
    copyDemoHub(dir);
    const { app } = createHubApp(dir);
    const hub = new Client("", {}, app);
    const ids: string[] = (await ok(hub.get("/api/hub"))).projects.map((p: { id: string }) => p.id);
    expect(ids.length).toBeGreaterThan(1);
    const [one, two] = ids.slice(0, 2).map((id) => new Client("", {}, app, { "X-DP-Project": id }));
    for (const c of [one!, two!]) {
      const { id } = await ok(c.post("/api/drafts", { title: "Same title" }));
      await ok(c.header("X-DP-Model", `draft:${id}`).post("/api/elements", { kind: "softwareSystem", name: "Newcomer" }));
      await ok(c.post(`/api/drafts/${id}/apply`));
    }
    const roots = fs
      .readdirSync(dir, { recursive: true, withFileTypes: true })
      .flatMap((e) => (e.name === "workspace.json" && e.parentPath.endsWith("architecture") ? [path.dirname(e.parentPath)] : []));
    const before = roots.map((r) => project(r));
    expect((await ok(one!.post("/api/undo"))).applied.draft).toBe("restored");
    const changed = roots.filter((r, i) => JSON.stringify(project(r)) !== JSON.stringify(before[i]));
    expect(changed).toHaveLength(1);
    expect(await state(two!)).toMatchObject({ canUndo: true, canRedo: false, drafts: expect.not.arrayContaining([expect.objectContaining({ title: "Same title" })]) });
    expect((await ok(two!.post("/api/redo"))).ok).toBe(false);
  });
});

/** Bring back an apply as the words of its apply.json say, with dp stopped. */
function byHand(dir: string, n = "apply-1"): void {
  const copy = trash(dir, n);
  const info = JSON.parse(fs.readFileSync(path.join(copy, "apply.json"), "utf-8")) as { draft: { id: string }; code?: { path: string; before: string }[] };
  const id = info.draft.id;
  const arch = path.join(dir, "architecture");
  const put = (from: string, to: string) => fs.cpSync(path.join(copy, from), to, { recursive: true, force: true });
  if (fs.existsSync(path.join(copy, "draft"))) put("draft", path.join(arch, "drafts", id));
  put("main", arch);
  const kept = fs.existsSync(path.join(copy, "main", "decisions")) ? fs.readdirSync(path.join(copy, "main", "decisions")) : [];
  for (const f of fs.existsSync(path.join(arch, "decisions")) ? fs.readdirSync(path.join(arch, "decisions")) : []) if (!kept.includes(f)) fs.rmSync(path.join(arch, "decisions", f));
  for (const f of info.code ?? []) {
    const to = path.join(dir, f.path);
    if (f.before === "not there") fs.rmSync(to, { force: true });
    else {
      fs.mkdirSync(path.dirname(to), { recursive: true });
      fs.copyFileSync(path.join(copy, f.before), to);
    }
  }
  if (fs.existsSync(path.join(copy, "threads"))) put("threads", path.join(arch, "comments"));
  const records = { "ledger.json": ["import", "ledger.json"], "pending.json": ["import", "pending", `${id}.json`], "review.json": ["import", "reviews", `${id}.json`] };
  for (const [name, to] of Object.entries(records)) {
    if (!fs.existsSync(path.join(copy, "import", name))) continue;
    fs.mkdirSync(path.dirname(path.join(arch, ...to)), { recursive: true });
    fs.copyFileSync(path.join(copy, "import", name), path.join(arch, ...to));
  }
}

describe("after a restart", () => {
  it("there is nothing to undo, the copy is still there, and its words give the earlier state back", async () => {
    const s = shop();
    const before = project(s.dir);
    await applyWith(client(s.dir), s);
    const again = client(s.dir);
    expect(await state(again)).toMatchObject({ canUndo: false, canRedo: false });
    expect(await ok(again.post("/api/undo"))).toEqual({ ok: false });
    expect(applies(s.dir)).toEqual(["apply-1"]);
    byHand(s.dir);
    expect(project(s.dir)).toEqual(before);
    expect((await state(client(s.dir))).drafts).toMatchObject([{ id: s.id, title: "Plan" }]);
  });

  it("the words give a partly applied import back too", async () => {
    const { dir, id, c } = await partly();
    const before = project(dir);
    await ok(c.post(`/api/drafts/${id}/apply`));
    byHand(dir);
    const now = project(dir);
    // The ledger of the import is the one file that the words cannot take away again when there was none before.
    if (!before["architecture/import/ledger.json"]) delete now["architecture/import/ledger.json"];
    expect(now).toEqual(before);
  });

  it.each([
    [TRASH_DAYS - 1, ["apply-1"]],
    [TRASH_DAYS + 1, []],
  ])("a copy that is %d days old: what a start leaves is %j", async (days, left) => {
    const s = shop();
    await applyWith(client(s.dir), s);
    client(s.dir, { now: () => Date.now() + days * 24 * 60 * 60 * 1000 });
    expect(applies(s.dir)).toEqual(left);
  });
});

const WRITES = ["renameSync", "rmSync", "rmdirSync", "mkdirSync"] as const;

/** `dir` as a process that stopped there would leave it: a copy before each call that changes what is on disk, while `work` runs. */
async function stops(dir: string, work: () => Promise<unknown>): Promise<{ at: string; dir: string }[]> {
  const out: { at: string; dir: string }[] = [];
  const holder = tmpDir();
  const copy = fs.cpSync.bind(fs);
  let inside = false;
  const spies = WRITES.map((name) => {
    const real = (fs[name] as (...a: unknown[]) => unknown).bind(fs);
    return vi.spyOn(fs, name).mockImplementation(((...args: unknown[]) => {
      if (!inside && String(args[0]).startsWith(dir)) {
        inside = true;
        const to = path.join(holder, String(out.length));
        copy(dir, to, { recursive: true, verbatimSymlinks: true });
        out.push({
          at: `${name} ${args
            .filter((a) => typeof a === "string")
            .join(" ")
            .split(dir)
            .join("")}`,
          dir: to,
        });
        inside = false;
      }
      return real(...args);
    }) as never);
  });
  try {
    await work();
  } finally {
    for (const spy of spies) spy.mockRestore();
  }
  return out;
}

/** What of `before` is neither in its place nor in a copy under `.dp/trash/`. */
function lost(dir: string, before: Tree): string[] {
  const now = project(dir);
  const copies = applies(dir).map((n) => ({ all: files(trash(dir, n)), info: fs.existsSync(trash(dir, n, "apply.json")) ? JSON.parse(read(dir, `.dp/trash/${n}/apply.json`)) : null }));
  const same = (a: Tree, b: Tree) => JSON.stringify(Object.entries(a).sort()) === JSON.stringify(Object.entries(b).sort());
  const strip = (t: Tree, prefix: string) => Object.fromEntries(Object.entries(under(t, prefix)).map(([k, v]) => [k.slice(prefix.length), v]));
  const out: string[] = [];
  const draft = strip(before, "architecture/drafts/plan/");
  if (Object.keys(draft).length && !same(strip(now, "architecture/drafts/plan/"), draft) && !copies.some((c) => same(strip(c.all, "draft/"), draft))) out.push("the draft");
  for (const [file, text] of Object.entries(before)) {
    if (file.startsWith("architecture/drafts/") || now[file] === text) continue;
    const found = copies.some(({ all, info }) => {
      if (file.startsWith("architecture/comments/")) return all[`threads/${path.basename(file)}`] === text;
      if (file.startsWith("architecture/")) return all[`main/${file.slice("architecture/".length)}`] === text;
      const listed = (info?.code as { path: string; before: string }[] | undefined)?.find((f) => f.path === file);
      return !!listed && all[listed.before] === text;
    });
    if (!found) out.push(file);
  }
  return out;
}

/** The model of main in words that two ways to the same result share. */
const model = (dir: string) => {
  const p = new Project(dir);
  const idx = buildIndex(p.workspace);
  return { elements: [...idx.elements.keys()].sort(), relationships: [...idx.relationships.keys()].sort(), web: idx.el("web").description ?? "", decisions: p.decisions.map((d) => d.title).sort() };
};

describe("a process that stops half way", () => {
  // The copies hold the lock of this process, which stands for the one that stopped.
  beforeEach(() => void vi.spyOn(lockEnv, "gone").mockReturnValue(true));
  afterEach(() => vi.restoreAllMocks());

  it.each(["apply", "undo", "redo"] as const)("in an %s: the project opens again and nothing is lost", async (step) => {
    const s = shop();
    const c = client(s.dir);
    // What the apply takes away: that is what has to be somewhere at every moment, whatever the step.
    const before = project(s.dir);
    if (step !== "apply") await applyWith(c, s);
    if (step === "redo") await ok(c.post("/api/undo"));
    const crashed = await stops(s.dir, () => ok(step === "apply" ? c.post(`/api/drafts/${s.id}/apply`, { deleteThreads: [s.thread.id] }) : c.post(`/api/${step}`)));
    expect(crashed.length).toBeGreaterThan(5);
    const bad: string[] = [];
    for (const x of crashed) {
      const gone = lost(x.dir, before);
      if (gone.length) bad.push(`${x.at}: lost ${gone.join(", ")}`);
      const again = await client(x.dir).get("/api/state");
      if (again.status !== 200) bad.push(`${x.at}: does not open (${again.status})`);
    }
    expect(bad).toEqual([]);
  });

  it("in an apply: applying the draft again, where it is still there, ends as one apply does", async () => {
    const s = shop();
    const c = client(s.dir);
    const crashed = await stops(s.dir, () => applyWith(c, s));
    const wanted = model(s.dir);
    const bad: string[] = [];
    for (const x of crashed) {
      if (!fs.existsSync(path.join(x.dir, "architecture", "drafts", s.id, "workspace.json"))) continue;
      const r = await client(x.dir).post(`/api/drafts/${s.id}/apply`);
      const got = r.status === 200 ? JSON.stringify(model(x.dir)) : `${r.status} ${r.text.slice(0, 300)}`;
      if (got !== JSON.stringify(wanted)) bad.push(`${x.at}: ${got}`);
    }
    expect(bad, JSON.stringify(wanted)).toEqual([]);
  });
});

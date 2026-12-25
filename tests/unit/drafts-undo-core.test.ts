/** Undoing and redoing the apply of a draft (core/applyStep.ts): the draft, the code files, the comments and the import's records come back, and nothing is half done. */
import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AppliedDraft } from "../../src/core/applyStep.js";
import { keptHashes, type RefSources } from "../../src/core/attachmentRefs.js";
import { CommentStore, commentsPath } from "../../src/core/comments.js";
import { createDecision } from "../../src/core/decisions.js";
import { Drafts, type ApplyRecord } from "../../src/core/drafts.js";
import { FileJournal } from "../../src/core/fileJournal.js";
import { buildIndex, createElement, createRelationship, deleteElement, ModelError, setAttachments, updateElement } from "../../src/core/modelEdits.js";
import { initProject, Project } from "../../src/core/project.js";
import { APPLIES_KEPT, Recovery, TRASH_DAYS } from "../../src/core/recovery.js";
import { referencePath, ReferenceStore } from "../../src/core/reference.js";
import { acceptRoles, presetRoles, rolesPath, serializeRoles } from "../../src/core/roles.js";
import type { Workspace } from "../../src/core/workspace.js";
import { importToDraft } from "../../src/import/importer.js";
import { ledgerPath, pendingPath, reviewPath } from "../../src/import/lastImport.js";
import { readReview, setDecision } from "../../src/import/review.js";
import type { UndoneApply } from "../../src/shared/types.js";
import { client, demoDir, ok, ROLE_USERS, tmpDir } from "./helpers.js";
import { sampleImport, SAMPLE_NOTES, typeIntake } from "./importFixture.js";

/** Folders that a test closed, opened again after it. */
const closed: string[] = [];
function close(dir: string): void {
  fs.chmodSync(dir, 0o555);
  closed.push(dir);
}
afterEach(() => {
  vi.restoreAllMocks();
  for (const dir of closed.splice(0)) fs.chmodSync(dir, 0o755);
});

/** Everything below `dir` by its path: the text and permissions of a file, where a link points, and the folders. `skip`: names left out at the top. */
function snapshot(dir: string, skip: string[] = [], prefix = ""): Record<string, string> {
  const out: Record<string, string> = {};
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (!prefix && skip.includes(e.name)) continue;
    const [at, rel] = [path.join(dir, e.name), `${prefix}${e.name}`];
    if (e.isSymbolicLink()) out[rel] = `-> ${fs.readlinkSync(at)}`;
    else if (e.isDirectory()) Object.assign(out, { [`${rel}/`]: "" }, snapshot(at, [], `${rel}/`));
    else out[rel] = `${(fs.statSync(at).mode & 0o777).toString(8)} ${fs.readFileSync(at, "latin1")}`;
  }
  return out;
}
/** The project as git and a person see it: without dp's own `.dp/`. */
const project = (dir: string) => snapshot(dir, [".dp"]);
const trash = (dir: string, ...parts: string[]) => path.join(dir, ".dp", "trash", ...parts);
const applies = (dir: string) => (fs.existsSync(trash(dir)) ? fs.readdirSync(trash(dir)) : []).filter((n) => n.startsWith("apply-")).sort();

const STRANGE = Buffer.from([0x00, 0xff, 0x80, 0x0a]); // no text in any encoding dp writes

/** A project with Shop (Web, Store), a decision, three code files and a comment on Store, and the draft Plan, which changes all of it. */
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
  fs.writeFileSync(path.join(dir, "src", "run.sh"), "echo run\n");
  fs.chmodSync(path.join(dir, "src", "run.sh"), 0o755);
  fs.writeFileSync(path.join(dir, "src", "old.bin"), STRANGE);
  fs.chmodSync(path.join(dir, "src", "old.bin"), 0o640);
  const comments = new CommentStore(commentsPath(dir));
  const drafts = new Drafts(main);
  const id = drafts.create("Plan", "Drop the store", "Ann", "2026-12-01");
  drafts.get(id).edit((ws, sc, decs) => {
    deleteElement(ws, "store");
    createElement(ws, { kind: "container", parentId: "shop", name: "Search" });
    updateElement(ws, sc, "web", { description: "The new web" });
    decs.splice(0, decs.length);
    createDecision(decs, { title: "Search instead" });
  });
  const plan = drafts.codePlan(id);
  plan.write("src/web.ts", "export const web = 2;\n", "export const web = 1;\n");
  plan.write("src/run.sh", "echo run faster\n", "echo run\n");
  plan.write("lib/new/search.ts", "export const search = 1;\n", null);
  plan.remove("src/old.bin", STRANGE.toString("utf-8"));
  const thread = comments.add({ kind: "comment", target: { type: "element", id: "store" }, text: "Why one store?", author: "Ben" });
  const old = new Date("2026-11-01T10:00:00.250Z");
  fs.utimesSync(path.join(commentsPath(dir), `${thread.id}.json`), old, old);
  const threads = { store: comments, wanted: [thread.id], whyNot: () => () => null };
  return { dir, main, drafts, id, folder: path.join(drafts.dir, id), comments, thread, apply: () => drafts.applyAndReport(id, { threads }) };
}
type Shop = ReturnType<typeof shop>;
const has = (s: { main: Project }, id: string) => buildIndex(s.main.workspace).elements.has(id);
const undo = (s: { main: Project }) => s.main.step("undo")!.report as UndoneApply;
const redo = (s: { main: Project }) => s.main.step("redo")!.report as UndoneApply;
const code = (s: Shop, rel: string) => path.join(s.dir, ...rel.split("/"));
const text = (s: Shop, rel: string) => fs.readFileSync(code(s, rel), "utf-8");
const describeAs = (id: string, description: string) => (ws: Workspace, sc: Parameters<typeof updateElement>[1]) => void updateElement(ws, sc, id, { description });
const CODE = ["lib/new/search.ts", "src/old.bin", "src/run.sh", "src/web.ts"];

describe("undo and redo of an apply", () => {
  it("brings back everything the apply took away, applies it again, and can be undone again", () => {
    const s = shop();
    const before = project(s.dir);
    const arrived = s.comments.listWithTimes().map((t) => t.modifiedAt);
    expect(s.apply()).toEqual({ kept: false, held: 0, renumbered: [{ from: "0001", to: "0002", title: "Search instead" }], threadsDeleted: [s.thread.id], threadsKept: [], undo: "all", notes: [] });
    const after = project(s.dir);
    expect(after["architecture/drafts/plan/"]).toBeUndefined();
    expect(CODE.map((f) => after[f]?.replace(/^6../, "file"))).toEqual(["file export const search = 1;\n", undefined, "755 echo run faster\n", "file export const web = 2;\n"]);

    expect(undo(s)).toEqual({ title: "Plan", draft: "restored", codeRestored: CODE, codeLeft: [], threadsRestored: 1 });
    expect(project(s.dir)).toEqual(before);
    expect(s.comments.listWithTimes().map((t) => t.modifiedAt)).toEqual(arrived); // not new to anybody
    expect(applies(s.dir)).toEqual([]);
    expect(s.drafts.list().map((d) => [d.id, d.title, d.author])).toEqual([["plan", "Plan", "Ann"]]);

    // Redo: the same as after the apply, but the comment stays.
    const comment = `architecture/comments/${s.thread.id}.json`;
    expect(redo(s)).toMatchObject({ draft: "removed", codeRestored: CODE, codeLeft: [], threadsRestored: 0 });
    expect(project(s.dir)).toEqual({ ...after, [comment]: before[comment] });
    s.comments.remove(s.thread.id);

    // The comment that a person deleted since does not come back with the next undo.
    expect(undo(s)).toMatchObject({ draft: "restored", threadsRestored: 0 });
    expect({ ...project(s.dir), [comment]: before[comment] }).toEqual(before);
    expect(s.comments.list()).toEqual([]);
  });

  it("the draft that came back is a draft like any other: it can be edited and applied, and its own history starts anew", () => {
    const s = shop();
    s.apply();
    s.main.undo();
    const draft = s.drafts.get(s.id);
    expect([draft.undoStack.length, draft.redoStack.length]).toEqual([0, 0]);
    draft.edit(describeAs("web", "Newer"));
    s.drafts.apply(s.id);
    expect(buildIndex(s.main.workspace).el("web").description).toBe("Newer");
    expect(text(s, "src/web.ts")).toBe("export const web = 2;\n");
  });

  it("an undo after an ordinary edit is about that edit, and two applies come back in turn", () => {
    const s = shop();
    s.apply();
    const applied = project(s.dir);
    s.main.edit(describeAs("search", "Edited on main"));
    const second = s.drafts.create("Second", "", "Ann", "2026-12-02");
    s.drafts.get(second).edit((ws) => void deleteElement(ws, "search"));
    s.drafts.codePlan(second).write("src/web.ts", "export const web = 3;\n", "export const web = 2;\n");
    const edited = project(s.dir);
    s.drafts.apply(second);
    const both = project(s.dir);

    expect(undo(s)).toMatchObject({ title: "Second", draft: "restored", codeRestored: ["src/web.ts"] });
    expect(project(s.dir)).toEqual(edited);
    expect(s.main.step("undo")).toEqual({ effect: null, report: undefined });
    const inSecond = Object.fromEntries(Object.entries(edited).filter(([k]) => k.startsWith("architecture/drafts/second/")));
    expect(project(s.dir)).toEqual({ ...applied, ...inSecond });
    expect(undo(s)).toMatchObject({ title: "Plan", draft: "restored", threadsRestored: 1 });
    expect(s.drafts.ids()).toEqual(["plan", "second"]);

    s.comments.remove(s.thread.id);
    expect(redo(s)).toMatchObject({ title: "Plan", draft: "removed" });
    expect(s.main.step("redo")).toEqual({ effect: null, report: undefined });
    expect(redo(s)).toMatchObject({ title: "Second", draft: "removed" });
    expect(project(s.dir)).toEqual(both);
    expect(s.main.step("redo")).toBeNull();
  });

  it("without the code files, the planned edits come back with the draft and no code file is touched", () => {
    const s = shop();
    const before = project(s.dir);
    s.drafts.apply(s.id, { code: false });
    expect(text(s, "src/web.ts")).toBe("export const web = 1;\n");
    expect(undo(s)).toMatchObject({ draft: "restored", codeRestored: [], codeLeft: [] });
    expect(project(s.dir)).toEqual(before);
  });

  it("keeps a link in the draft as a link", () => {
    const s = shop();
    const outside = path.join(tmpDir(), "notes.txt");
    fs.writeFileSync(outside, "mine");
    fs.symlinkSync(outside, path.join(s.folder, "notes.txt"));
    fs.symlinkSync(path.dirname(outside), path.join(s.folder, "folder"));
    const before = project(s.dir);
    s.apply();
    s.main.undo();
    expect(project(s.dir)).toEqual(before);
    s.main.redo();
    expect(fs.readFileSync(outside, "utf-8")).toBe("mine");
  });

  it("brings a comment of an earlier dp's single file back, as a file of its own", () => {
    const s = shop();
    const file = path.join(commentsPath(s.dir), `${s.thread.id}.json`);
    const stored = JSON.parse(fs.readFileSync(file, "utf-8")) as Record<string, unknown>;
    fs.writeFileSync(`${commentsPath(s.dir)}.json`, JSON.stringify({ threads: [stored, { ...stored, id: "c-ffffffffff", text: "Another" }] }));
    fs.rmSync(commentsPath(s.dir), { recursive: true });
    const threads = s.comments.list();
    const at = s.comments.listWithTimes()[0]!.modifiedAt;
    expect(threads.map((t) => t.text)).toEqual(["Why one store?", "Another"]);
    expect(s.apply().threadsDeleted).toEqual([s.thread.id]);
    expect(s.comments.list()).toEqual([threads[1]]);
    expect(undo(s).threadsRestored).toBe(1);
    expect(s.comments.list()).toEqual(threads);
    expect(s.comments.listWithTimes()[0]!.modifiedAt).toBe(at);
  });

  it("leaves a comment that is there again", () => {
    const s = shop();
    const file = path.join(commentsPath(s.dir), `${s.thread.id}.json`);
    const changed = fs.readFileSync(file, "utf-8").replace("Why one store?", "Changed elsewhere");
    s.apply();
    fs.writeFileSync(file, changed);
    expect(undo(s).threadsRestored).toBe(0);
    expect(fs.readFileSync(file, "utf-8")).toBe(changed);
  });

  it("no new draft gets the ID of a draft that may come back", () => {
    const s = shop();
    s.apply();
    expect(s.drafts.create("Plan")).toBe("plan-2");
    s.drafts.remove("plan-2");
    s.main.undo();
    s.drafts.remove("plan");
    expect(s.drafts.create("Plan")).toBe("plan-2"); // a redo is still about the first one
    expect(() => s.main.redo()).toThrow(/was removed since its apply was undone/);
  });

  it("keeps the stored files that the draft and the deleted comments refer to", () => {
    const s = shop();
    const [inDraft, inComment] = ["a".repeat(64), "b".repeat(64)];
    const stored = { by: "Ann", at: "2026-12-01T10:00:00.000Z", lookup: () => ({ type: "png" as const, size: 1 }) };
    s.drafts.get(s.id).edit((ws) => void setAttachments(buildIndex(ws).el("web"), { add: [{ hash: inDraft, name: "x.png" }] }, stored));
    s.comments.edit(s.thread.id, { text: `![x](attachment:${inComment})` });
    const src: RefSources = { project: s.main, drafts: s.drafts, comments: s.comments, reference: new ReferenceStore(referencePath(s.dir), "project"), nameOf: () => "" };
    s.apply();
    // Main holds the first one in its own model and history now; the comment's is only in the step.
    expect([...keptHashes(src)]).toEqual([inDraft]);
    expect([...keptHashes(src, { history: true })].sort()).toEqual([inDraft, inComment]);
    const step = s.main.undoStack.at(-1)![3]!;
    expect([...step.hashes!()].sort()).toEqual([inDraft, inComment]);
  });
});

describe("a code file that was changed since", () => {
  it("is left as it is and named; its earlier text stays in the copy", () => {
    const s = shop();
    s.apply();
    fs.writeFileSync(code(s, "src/web.ts"), "mine\n");
    fs.rmSync(code(s, "src/run.sh"));
    fs.writeFileSync(code(s, "src/old.bin"), "made again\n");
    fs.writeFileSync(code(s, "lib/new/other.ts"), "a neighbour\n");
    const r = undo(s);
    expect(r).toMatchObject({
      draft: "restored",
      codeRestored: ["lib/new/search.ts"],
      codeLeft: [
        { path: "src/old.bin", reason: "A file with that name was made after the draft was applied." },
        { path: "src/run.sh", reason: "It was removed after the draft was applied." },
        { path: "src/web.ts", reason: "It was changed after the draft was applied." },
      ],
    });
    expect(r.note).toContain(".dp/trash/apply-1");
    expect([text(s, "src/web.ts"), fs.existsSync(code(s, "src/run.sh")), text(s, "src/old.bin")]).toEqual(["mine\n", false, "made again\n"]);
    // The folder that the apply made holds something of a person's.
    expect(fs.readdirSync(code(s, "lib/new"))).toEqual(["other.ts"]);
    const list = JSON.parse(fs.readFileSync(trash(s.dir, "apply-1", "apply.json"), "utf-8")).code as { path: string; before: string }[];
    expect(fs.readFileSync(trash(s.dir, "apply-1", list.find((f) => f.path === "src/web.ts")!.before), "utf-8")).toBe("export const web = 1;\n");

    // Redo writes only the file that the undo changed. A file that a person puts back as the apply had it takes part again.
    expect(redo(s)).toMatchObject({ draft: "removed", codeRestored: ["lib/new/search.ts"], codeLeft: [{ path: "src/old.bin" }, { path: "src/run.sh" }, { path: "src/web.ts" }] });
    fs.writeFileSync(code(s, "src/web.ts"), "export const web = 2;\n");
    expect(undo(s).codeRestored).toEqual(["lib/new/search.ts", "src/web.ts"]);
    expect(text(s, "src/web.ts")).toBe("export const web = 1;\n");
  });

  it("nor is one written whose path leads somewhere else now", () => {
    const s = shop();
    s.apply();
    const elsewhere = path.join(s.dir, "elsewhere");
    fs.cpSync(code(s, "src"), elsewhere, { recursive: true });
    fs.rmSync(code(s, "src"), { recursive: true });
    fs.symlinkSync(elsewhere, code(s, "src"));
    const outside = tmpDir();
    fs.writeFileSync(path.join(outside, "search.ts"), "export const search = 1;\n");
    fs.rmSync(code(s, "lib/new"), { recursive: true });
    fs.symlinkSync(outside, code(s, "lib/new"));
    const there = [snapshot(elsewhere), snapshot(outside)];
    const r = undo(s);
    expect([r.codeRestored, r.codeLeft.map((f) => f.path)]).toEqual([[], CODE]);
    expect([snapshot(elsewhere), snapshot(outside)]).toEqual(there);
    expect(has(s, "store")).toBe(true);
  });

  it("a file that already is as before needs nothing", () => {
    const s = shop();
    s.apply();
    fs.writeFileSync(code(s, "src/web.ts"), "export const web = 1;\n");
    expect(undo(s)).toMatchObject({ codeRestored: CODE.slice(0, 3), codeLeft: [] });
  });

  it("an apply does not empty a file whose planned text is missing in the draft", () => {
    const s = shop();
    fs.rmSync(path.join(s.folder, "code", "src", "web.ts"));
    const before = project(s.dir);
    expect(() => s.apply()).toThrow(/planned text of src\/web\.ts cannot be read/);
    expect(project(s.dir)).toEqual(before);
  });
});

describe("a redo", () => {
  it("is refused, and changes nothing, once the draft was edited", () => {
    const s = shop();
    s.apply();
    s.main.undo();
    s.drafts.get(s.id).edit(describeAs("web", "More work"));
    const before = project(s.dir);
    expect(() => s.main.redo()).toThrow(ModelError);
    expect(() => s.main.redo()).toThrow(/The draft "Plan" was changed since its apply was undone/);
    expect(project(s.dir)).toEqual(before);
    expect([s.main.undoStack.length, s.main.redoStack.length]).toEqual([1, 1]);
  });

  it.each([
    ["a planned code edit", (s: Shop) => s.drafts.codePlan(s.id).write("src/web.ts", "other\n", "export const web = 1;\n")],
    ["a new name", (s: Shop) => s.drafts.update(s.id, { title: "Renamed" })],
  ])("is refused after %s too, but not because someone looked at the draft", (_what, change) => {
    const s = shop();
    s.apply();
    s.main.undo();
    s.drafts.preview(s.id);
    s.drafts.list();
    expect(s.main.redo()).toBe(true);
    s.main.undo();
    change(s);
    expect(() => s.main.redo()).toThrow(/was changed since/);
  });

  it("is refused when no copy can be kept, because it would delete the draft", () => {
    const s = shop();
    s.apply();
    s.main.undo();
    const before = project(s.dir);
    fs.rmSync(trash(s.dir), { recursive: true });
    fs.writeFileSync(trash(s.dir), "a file");
    expect(() => s.main.redo()).toThrow(/cannot keep a copy .*\.dp\/trash must be a plain folder/);
    expect(project(s.dir)).toEqual(before);
    fs.rmSync(trash(s.dir));
    expect(s.main.redo()).toBe(true);
  });
});

describe("the copy in .dp/trash", () => {
  it("is closed to others, out of git, and says in words what is where", () => {
    const s = shop();
    fs.mkdirSync(trash(s.dir), { recursive: true, mode: 0o755 });
    s.apply();
    const at = snapshot(trash(s.dir));
    expect(at[".gitignore"]).toBe("600 *\n");
    const mine = Object.entries(at).filter(([k]) => !k.startsWith("apply-1/draft/") && !k.endsWith("/"));
    expect(mine.filter(([, v]) => !v.startsWith("600 "))).toEqual([]);
    for (const dir of [trash(s.dir), ...["", "code", "main", "threads"].map((d) => trash(s.dir, "apply-1", d))]) expect(fs.statSync(dir).mode & 0o777, dir).toBe(0o700);
    // By its words, a person can bring all of it back.
    const info = JSON.parse(fs.readFileSync(trash(s.dir, "apply-1", "apply.json"), "utf-8"));
    expect(info.draft).toEqual({ id: "plan", title: "Plan" });
    expect(info.readMe.join("\n")).toMatch(/copy the folder draft\/ to architecture\/drafts\/plan\//);
    expect(at[`apply-1/threads/${s.thread.id}.json`]).toContain("Why one store?");
    expect(at["apply-1/draft/workspace.json"]).toContain("Search");
    expect(at["apply-1/main/workspace.json"]).toContain("Store");
    expect(at["apply-1/main/decisions/0001-keep-one-store.md"]).toContain("Keep one store");
    const files = Object.fromEntries((info.code as { path: string; before: string; apply: string }[]).map((f) => [f.path, f]));
    expect(files["lib/new/search.ts"]).toMatchObject({ before: "not there", apply: "written" });
    expect(files["src/old.bin"]!.apply).toBe("removed");
    expect(fs.readFileSync(trash(s.dir, "apply-1", files["src/old.bin"]!.before))).toEqual(STRANGE);
  });

  it("is kept for the last applies; an older one is undone without the draft and the code, and says so", () => {
    const s = shop();
    s.apply();
    for (let i = 1; i <= APPLIES_KEPT; i++) {
      const id = s.drafts.create(`Small ${i}`);
      s.drafts.get(id).edit(describeAs("web", `Small ${i}`));
      s.drafts.apply(id);
    }
    expect(applies(s.dir)).toEqual([2, 3, 4, 5, 6].map((n) => `apply-${n}`));
    for (let i = APPLIES_KEPT; i >= 1; i--) expect(undo(s)).toMatchObject({ title: `Small ${i}`, draft: "restored" });
    const r = undo(s);
    expect(r).toMatchObject({ draft: "missing", codeRestored: [], threadsRestored: 1 });
    expect(r.codeLeft.map((f) => f.path)).toEqual(CODE);
    expect(r.note).toMatch(/\.dp\/trash\/apply-1 is not there any more/);
    expect([has(s, "store"), fs.existsSync(s.folder), text(s, "src/web.ts")]).toEqual([true, false, "export const web = 2;\n"]);
    expect(redo(s)).toMatchObject({ draft: "missing", codeLeft: [] });
    expect([has(s, "store"), has(s, "search")]).toEqual([false, true]);
    expect(undo(s).draft).toBe("missing");
  });

  it("goes by its age at a start, and never when the server only reads", () => {
    const s = shop();
    s.apply();
    const late = new Date(Date.now() - (TRASH_DAYS + 1) * 24 * 60 * 60 * 1000);
    fs.mkdirSync(trash(s.dir, "apply-7"));
    fs.utimesSync(trash(s.dir, "apply-1"), late, late);
    client(s.dir, { readOnly: true });
    expect(applies(s.dir)).toEqual(["apply-1", "apply-7"]);
    client(s.dir);
    expect(applies(s.dir)).toEqual(["apply-7"]);
  });

  it("only real folders that dp named are removed, and nothing behind a link", () => {
    const [dir, outside] = [tmpDir(), tmpDir()];
    fs.writeFileSync(path.join(outside, "kept.txt"), "mine");
    fs.mkdirSync(trash(dir, "apply-1", "inside"), { recursive: true });
    fs.symlinkSync(outside, trash(dir, "apply-1", "inside", "link"));
    for (const name of ["apply-x", "apply-2-mine", "notes"]) fs.mkdirSync(trash(dir, name));
    fs.symlinkSync(outside, trash(dir, "apply-3"));
    fs.writeFileSync(trash(dir, "apply-4"), "a file");
    const there = snapshot(outside);
    const store = new Recovery(dir);
    store.keepLast(0);
    store.dropOlderThan(Date.now() + 1e12);
    store.remove(path.join("..", "..", path.basename(outside)));
    expect(fs.readdirSync(trash(dir)).sort()).toEqual(["apply-2-mine", "apply-3", "apply-4", "apply-x", "notes"]);
    expect(snapshot(outside)).toEqual(there);
    expect(store.open(null).shown).toBe(".dp/trash/apply-5"); // above whatever has such a name
  });

  it("when it was changed by hand, the draft stays out and the copy stays there", () => {
    const s = shop();
    s.apply();
    fs.writeFileSync(trash(s.dir, "apply-1", "draft", "workspace.json"), "{}");
    const r = undo(s);
    expect(r).toMatchObject({ draft: "missing", codeLeft: [] });
    expect(r.note).toMatch(/changed or removed by hand/);
    expect([fs.existsSync(s.folder), applies(s.dir)]).toEqual([false, ["apply-1"]]);
  });

  it("when another draft has the ID, that one stays, and a later undo brings the draft back once the place is free", () => {
    const s = shop();
    s.apply();
    const after = project(s.dir);
    fs.mkdirSync(s.folder);
    fs.writeFileSync(path.join(s.folder, "workspace.json"), "from git");
    const r = undo(s);
    expect(r).toMatchObject({ draft: "missing", codeLeft: [], codeRestored: CODE });
    expect(r.note).toContain(".dp/trash/apply-1/draft");
    expect(redo(s)).toMatchObject({ draft: "missing", codeRestored: CODE });
    expect(fs.readFileSync(path.join(s.folder, "workspace.json"), "utf-8")).toBe("from git");
    fs.rmSync(s.folder, { recursive: true });
    s.comments.remove(s.thread.id);
    expect(project(s.dir)).toEqual(after);
    expect(undo(s)).toMatchObject({ draft: "restored" });
    expect(s.drafts.info(s.id).title).toBe("Plan");
  });

  it.each<[string, RegExp, (dir: string, outside: string) => void]>([
    [".dp is a link", /^\.dp must be a plain folder/, (dir, outside) => fs.symlinkSync(outside, path.join(dir, ".dp"))],
    [
      ".dp/trash is a link",
      /^\.dp\/trash must be a plain folder/,
      (dir, outside) => {
        fs.mkdirSync(path.join(dir, ".dp"));
        fs.symlinkSync(outside, trash(dir));
      },
    ],
    [".dp is a file", /^\.dp must be a plain folder/, (dir) => fs.writeFileSync(path.join(dir, ".dp"), "")],
    [
      ".dp cannot be written",
      /^dp cannot write \.dp\/trash \(EACCES\)$/,
      (dir) => {
        fs.mkdirSync(path.join(dir, ".dp"));
        close(path.join(dir, ".dp"));
      },
    ],
  ])("is not needed to apply, and nothing is written elsewhere: %s", (_what, reason, prepare) => {
    const s = shop();
    const outside = tmpDir();
    fs.mkdirSync(path.join(outside, "apply-1"));
    fs.writeFileSync(path.join(outside, "apply-1", "kept.txt"), "mine");
    prepare(s.dir, outside);
    const [there, before] = [snapshot(outside), project(s.dir)];
    const r = s.apply();
    expect(r).toMatchObject({ undo: "model", undoReason: expect.stringMatching(reason) });
    expect([fs.readdirSync(s.drafts.dir), text(s, "src/web.ts")]).toEqual([[], "export const web = 2;\n"]);
    const u = undo(s);
    expect(u).toMatchObject({ draft: "missing", codeRestored: [], threadsRestored: 1 });
    expect(u.note).toContain(r.undoReason);
    const model = (all: Record<string, string>) => Object.fromEntries(Object.entries(all).filter(([k]) => /^architecture\/(workspace|designperspectives|decisions|comments)/.test(k)));
    expect(model(project(s.dir))).toEqual(model(before));
    expect(redo(s).draft).toBe("missing");
    expect(snapshot(outside)).toEqual(there);
  });

  it("a link put at the copy's place later leads nowhere", () => {
    const s = shop();
    s.apply();
    const outside = tmpDir();
    fs.renameSync(trash(s.dir, "apply-1"), path.join(outside, "moved"));
    fs.symlinkSync(path.join(outside, "moved"), trash(s.dir, "apply-1"));
    const there = snapshot(outside);
    expect(undo(s)).toMatchObject({ draft: "missing", codeRestored: [] });
    expect([snapshot(outside), fs.existsSync(s.folder)]).toEqual([there, false]);
  });
});

/** The demo with an import draft. `accept`: the review items accepted; "all" of them for a whole apply. */
function imported(accept: string[] | "all" = ["object:ledger-events", "relationship:ledger-events--database"]) {
  const dir = demoDir();
  typeIntake(dir, ...SAMPLE_NOTES);
  const main = new Project(dir);
  const drafts = new Drafts(main);
  const id = importToDraft(drafts, sampleImport(), { title: "Import C2", author: "Importer", date: "2026-11-16", evidence: null }).draftId;
  for (const key of accept === "all" ? Object.keys(readReview(main.dir, id)!.items) : accept) setDecision(drafts, id, key, "accepted", "Ann");
  return { dir, main, drafts, id, folder: path.join(drafts.dir, id) };
}
type Imported = ReturnType<typeof imported>;

const CALLS = ["renameSync", "rmSync", "rmdirSync", "mkdirSync", "utimesSync", "chmodSync"] as const;

/** Let the n-th call that changes the disk fail, once (0: none). `calls` are all of them in words. */
function failAt(n: number): { calls: string[] } {
  const calls: string[] = [];
  for (const name of CALLS) {
    const real = fs[name] as (...args: unknown[]) => unknown;
    vi.spyOn(fs, name).mockImplementation(((...args: unknown[]) => {
      calls.push(`${name} ${args.filter((a) => typeof a === "string").join(" ")}`);
      if (calls.length !== n) return real.apply(fs, args);
      throw Object.assign(new Error(`no space left: ${name}`), { code: "ENOSPC" });
    }) as never);
  }
  return { calls };
}

/**
 * Take a step once for each write in it, with that write failing: the project is as it was, or the step is done. `prepare` leads up to
 * the step; `least`: how many of the failures must refuse it; `refused` looks at a project whose step was refused.
 */
function everyPoint<S extends { dir: string; main: Project }>(make: () => S, prepare: (s: S) => void, take: (s: S) => unknown, least: number, refused: (s: S) => void = () => {}): void {
  const stacks = (s: S) => [s.main.undoStack.length, s.main.redoStack.length];
  // Not the names of comments and checklist items, which are made anew in each run, and not what a failure that stops nothing may leave: an empty folder, a draft that was moved out of the way, an import ledger that is not up to date.
  const names = (s: S) =>
    Object.keys(project(s.dir))
      .filter((k) => !k.endsWith("/") && !/comments\/c-|checklist\/k-|\.gone\/|import\/ledger/.test(k))
      .sort();
  const whole = make();
  prepare(whole);
  const { calls } = failAt(0);
  take(whole);
  vi.restoreAllMocks();

  let times = 0;
  for (const [i, failed] of calls.entries()) {
    // The files of a model go into the copy one like the other: one stands for all.
    if (/apply-\d+\/(main|draft)\//.test(failed) && !failed.includes(".workspace.json")) continue;
    const s = make();
    prepare(s);
    const [before, was] = [project(s.dir), stacks(s)];
    vi.spyOn(console, "error").mockImplementation(() => {});
    failAt(i + 1);
    let error: unknown = null;
    try {
      take(s);
    } catch (e) {
      error = e;
    }
    vi.restoreAllMocks();
    if (error) {
      times++;
      expect(project(s.dir), `${failed}: ${String(error)}`).toEqual(before);
      expect(stacks(s), failed).toEqual(was);
      refused(s);
      take(s); // nothing is in the way of doing it after all
    }
    expect(names(s), failed).toEqual(names(whole));
    expect(stacks(s), failed).toEqual(stacks(whole));
  }
  expect(times).toBeGreaterThanOrEqual(least);
}

describe("a failure while writing", () => {
  const RULE = "at any point of the %s leaves everything as it was, or the step is done";

  it.each<[string, (s: Shop) => void, (s: Shop) => unknown]>([
    ["apply", () => {}, (s) => s.apply()],
    ["undo", (s) => void s.apply(), (s) => s.main.undo()],
    [
      "redo",
      (s) => {
        s.apply();
        s.main.undo();
        s.comments.remove(s.thread.id);
      },
      (s) => s.main.redo(),
    ],
  ])(RULE, (_what, prepare, take) => everyPoint(shop, prepare, take, 6));

  const moreWork = (s: Imported) => {
    s.drafts.apply(s.id);
    s.drafts.get(s.id).edit(describeAs("ledger-service", "Better words"));
    setDecision(s.drafts, s.id, "object:ledger-service", "accepted", "Ben");
  };
  it.each<[string, (s: Imported) => void, (s: Imported) => unknown]>([
    ["apply of a part of an import", () => {}, (s) => s.drafts.apply(s.id)],
    ["undo of it", (s) => void s.drafts.apply(s.id), (s) => s.main.undo()],
    ["undo of it after more work", moreWork, (s) => s.main.undo()],
    [
      "redo of it",
      (s) => {
        moreWork(s);
        s.main.undo();
      },
      (s) => s.main.redo(),
    ],
  ])(RULE, (_what, prepare, take) => everyPoint(() => imported(), prepare, take, 3));

  it.each<[string, (s: Shop) => unknown]>([
    [
      "an edit",
      (s) =>
        s.main.edit((ws, sc, decs) => {
          updateElement(ws, sc, "web", { description: "Refused" });
          decs[0]!.title = "Refused";
        }),
    ],
    ["an apply", (s) => s.apply()],
  ])("where a model file is a link, the link is there again and the refused change is not: %s", (_what, take) => {
    const make = () => {
      const s = shop();
      const elsewhere = path.join(s.dir, "elsewhere");
      fs.mkdirSync(elsewhere);
      for (const file of [s.main.wsPath, s.main.scPath]) {
        fs.renameSync(file, path.join(elsewhere, path.basename(file)));
        fs.symlinkSync(path.join(elsewhere, path.basename(file)), file);
      }
      s.main.reloadIfChanged();
      return s;
    };
    everyPoint(
      make,
      () => {},
      take,
      3,
      (s) => {
        expect(s.main.reloadIfChanged()).toBe(false);
        const [held, read] = [s.main, new Project(s.dir)].map((p) => [buildIndex(p.workspace).el("web").description ?? null, p.decisions[0]!.title]);
        expect(held).toEqual(read);
        expect(held![1]).toBe("Keep one store");
      },
    );
  });

  it("a journal puts back a link, and says so when it could not record what was there", () => {
    const dir = tmpDir();
    const [folder, link, file] = ["folder", "link", "file"].map((n) => path.join(dir, n)) as [string, string, string];
    fs.mkdirSync(folder);
    fs.symlinkSync("nowhere", link);
    const journal = new FileJournal();
    journal.keep(link);
    journal.keep(file);
    fs.rmSync(link);
    fs.writeFileSync(link, "written");
    fs.writeFileSync(file, "written");
    expect(journal.restore()).toBe(true);
    expect([fs.readlinkSync(link), fs.existsSync(file)]).toEqual(["nowhere", false]);
    journal.keep(folder);
    expect(journal.restore()).toBe(false);
    expect(fs.readdirSync(dir).sort()).toEqual(["folder", "link"]);
  });

  it("takes back no step of a full history", () => {
    const s = shop();
    for (let i = 0; i < Project.HISTORY + 3; i++) s.main.edit(describeAs("shop", `Edit ${i}`));
    const steps = [...s.main.undoStack];
    expect(steps).toHaveLength(Project.HISTORY);
    const real = fs.renameSync;
    vi.spyOn(fs, "renameSync").mockImplementation((from, to) => {
      if (String(from) === s.folder) throw Object.assign(new Error("not allowed"), { code: "EACCES" });
      real(from, to);
    });
    const before = project(s.dir);
    expect(() => s.apply()).toThrow('The folder of draft "Plan" cannot be removed (EACCES). Nothing was applied.');
    expect(project(s.dir)).toEqual(before);
    expect(s.main.undoStack.length).toBe(steps.length);
    expect(s.main.undoStack.every((step, i) => step === steps[i])).toBe(true);
    vi.restoreAllMocks();
    s.apply();
    s.main.undo();
    expect(project(s.dir)).toEqual(before);
    s.main.undo();
    expect(buildIndex(s.main.workspace).el("shop").description).toBe(`Edit ${Project.HISTORY + 1}`);
  });

  it("refuses the apply when another program writes main in the middle of it", () => {
    const s = shop();
    const real = s.drafts.codePlan.bind(s.drafts);
    vi.spyOn(s.drafts, "codePlan").mockImplementation((id) => {
      const model = JSON.parse(fs.readFileSync(s.main.wsPath, "utf-8")) as { description?: string };
      fs.writeFileSync(s.main.wsPath, JSON.stringify({ ...model, description: "Pulled from git" }));
      return real(id);
    });
    expect(() => s.apply()).toThrow(/changed on disk while the draft was being applied/);
    vi.restoreAllMocks();
    expect([s.main.workspace.description, fs.existsSync(s.folder), text(s, "src/web.ts")]).toEqual(["Pulled from git", true, "export const web = 1;\n"]);
    s.apply();
    expect([s.main.workspace.description, has(s, "search")]).toEqual(["Pulled from git", true]);
  });

  it("names the code file, not its absolute path", () => {
    const s = shop();
    close(code(s, "src"));
    const before = project(s.dir);
    expect(() => s.apply()).toThrow(/^Could not write src\/\S+ in the code folder \(EACCES\)\. Nothing was applied\.$/);
    expect(project(s.dir)).toEqual(before);
    fs.chmodSync(code(s, "src"), 0o755);
    s.apply();
    const after = project(s.dir);
    close(code(s, "src"));
    expect(() => s.main.undo()).toThrow(/^Could not write src\/\S+ in the code folder \(EACCES\)\. Nothing was undone\.$/);
    expect({ ...project(s.dir), "src/": "" }).toEqual(after);
    expect(s.main.undoStack.at(-1)![3]).toBeInstanceOf(AppliedDraft);
  });
});

describe("an import draft", () => {
  const items = (s: Imported) => Object.entries(readReview(s.main.dir, s.id)!.items);
  const accepted = (s: Imported) =>
    items(s)
      .flatMap(([k, i]) => (i.decision === "accepted" ? [k] : []))
      .sort();
  const records = (s: Imported) => [pendingPath, reviewPath].map((at) => fs.existsSync(at(s.main.dir, s.id)));

  it("applied whole: its review and its part of the ledger come back with it", () => {
    const s = imported("all");
    const before = project(s.dir);
    expect(s.drafts.apply(s.id)).toMatchObject({ kept: false });
    const after = project(s.dir);
    expect(records(s)).toEqual([false, false]);
    expect(undo(s)).toMatchObject({ draft: "restored" });
    expect(project(s.dir)).toEqual(before);
    expect(redo(s)).toMatchObject({ draft: "removed" });
    expect(project(s.dir)).toEqual(after);
  });

  it("a ledger that was written since stays", () => {
    const s = imported("all");
    s.drafts.apply(s.id);
    fs.appendFileSync(ledgerPath(s.main.dir), "\n");
    const ledger = fs.readFileSync(ledgerPath(s.main.dir), "utf-8");
    undo(s);
    expect(fs.readFileSync(ledgerPath(s.main.dir), "utf-8")).toBe(ledger);
  });

  it("a redo is refused once its review went on", () => {
    const s = imported("all");
    s.drafts.apply(s.id);
    undo(s);
    setDecision(s.drafts, s.id, "object:ledger-events", "pending", "Ann");
    expect(() => s.main.redo()).toThrow(/was changed since/);
  });

  it("applied in part: undo and redo put its files, base copy, review and records back as they were", () => {
    const s = imported();
    const before = project(s.dir);
    expect(s.drafts.applyAndReport(s.id)).toMatchObject({ kept: true, undo: "all" });
    const after = project(s.dir);
    expect(accepted(s)).toEqual([]);
    expect(undo(s)).toEqual({ title: "Import C2", draft: "kept", codeRestored: [], codeLeft: [], threadsRestored: 0 });
    expect(project(s.dir)).toEqual(before);
    expect(redo(s)).toMatchObject({ draft: "kept" });
    expect(project(s.dir)).toEqual(after);
    undo(s);
    expect(project(s.dir)).toEqual(before);
    // And the next apply brings the accepted items in again.
    s.drafts.apply(s.id);
    expect(has(s, "ledger-events")).toBe(true);
  });

  it("applied in part and worked on since: the work stays, the accepted items are in the draft and its review, and the next apply loses nothing", () => {
    const s = imported();
    s.drafts.apply(s.id);
    s.drafts.get(s.id).edit(describeAs("ledger-service", "Better words"));
    setDecision(s.drafts, s.id, "object:ledger-service", "accepted", "Ben");
    const edited = project(s.dir);
    expect(undo(s)).toMatchObject({ draft: "kept" });
    expect(has(s, "ledger-events")).toBe(false);
    const draft = buildIndex(s.drafts.get(s.id).workspace);
    expect([draft.el("ledger-service").description, draft.elements.has("ledger-events")]).toEqual(["Better words", true]);
    expect(s.drafts.get(s.id).undoStack).toEqual([]);
    expect(accepted(s)).toEqual(["object:ledger-events", "object:ledger-service", "relationship:ledger-events--database"]);
    expect(s.drafts.info(s.id).behind).toBe(0); // its copy of main is main

    // Redo is the way back, exactly.
    redo(s);
    expect(project(s.dir)).toEqual(edited);
    undo(s);
    s.drafts.apply(s.id);
    expect([has(s, "ledger-events"), buildIndex(s.main.workspace).el("ledger-service").description]).toEqual([true, "Better words"]);
  });

  it("applied in part and discarded since: main comes back, and the report says that the draft is gone", () => {
    const s = imported();
    s.drafts.apply(s.id);
    s.drafts.remove(s.id);
    const r = undo(s);
    expect(r.draft).toBe("missing");
    expect(r.note).toMatch(/is not there any more\. Its files from before the apply are in \.dp\/trash\/apply-1\/draft\./);
    expect([has(s, "ledger-events"), fs.existsSync(s.folder), ...records(s)]).toEqual([false, false, false, false]);
    expect(redo(s).draft).toBe("missing");
    expect(has(s, "ledger-events")).toBe(true);
  });

  it("applied in part: undo writes through no link that was put in the draft", () => {
    const s = imported();
    s.drafts.apply(s.id);
    const outside = tmpDir();
    fs.cpSync(path.join(s.folder, "base"), outside, { recursive: true });
    fs.rmSync(path.join(s.folder, "base"), { recursive: true });
    fs.symlinkSync(outside, path.join(s.folder, "base"));
    const there = [project(s.dir), snapshot(outside)];
    expect(() => s.main.undo()).toThrow(/base is a link/);
    expect([project(s.dir), snapshot(outside)]).toEqual(there);
    // Without the draft it goes ahead.
    s.drafts.remove(s.id);
    expect(undo(s).draft).toBe("missing");
    expect(snapshot(outside)).toEqual(there[1]);
  });

  it("applied in part without a place for the copy: the draft and the records still go back", () => {
    const s = imported();
    fs.writeFileSync(path.join(s.dir, ".dp"), "");
    const before = project(s.dir);
    expect(s.drafts.applyAndReport(s.id)).toMatchObject({ kept: true, undo: "all" });
    undo(s);
    expect(project(s.dir)).toEqual(before);
    expect(s.main.redo()).toBe(true);
  });
});

describe("what follows an apply (afterApply)", () => {
  it("is told once of an apply, never of an undo or a redo, and may leave a note", () => {
    const s = shop();
    const told: ApplyRecord[] = [];
    s.drafts.afterApply.push(
      (r) => {
        told.push(r);
        return "First.";
      },
      () => {
        throw new Error("no network");
      },
      () => undefined,
      () => "Last.",
    );
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(s.apply().notes).toEqual(["First.", "Last."]);
    expect(logged).toHaveBeenCalled();
    undo(s);
    redo(s);
    expect(told).toHaveLength(1);
    expect(told[0]).toMatchObject({
      draft: { id: "plan", title: "Plan", description: "Drop the store", author: "Ann" },
      kept: false,
      threadsDeleted: [s.thread.id],
      codeFiles: CODE,
    });
    expect(told[0]!.files.filter((f) => !f.includes("decisions/"))).toEqual([`architecture/comments/${s.thread.id}.json`, "architecture/drafts/plan", "architecture/workspace.json"]);
    expect(told[0]!.files.filter((f) => f.includes("decisions/"))).toHaveLength(2); // one added, one removed
    expect(told[0]!.changes.elements.map((e) => [e.id, e.change]).sort()).toEqual([
      ["search", "added"],
      ["store", "removed"],
      ["web", "changed"],
    ]);
  });

  it("is not told of an apply that was refused", () => {
    const s = shop();
    const after = vi.fn();
    s.drafts.afterApply.push(after);
    s.main.edit(describeAs("web", "Main's words"));
    expect(() => s.apply()).toThrow(/conflict/);
    expect(after).not.toHaveBeenCalled();
  });
});

describe("through the server", () => {
  it("answers what an undo and a redo of an apply did; an ordinary step and an empty history have nothing to add", async () => {
    const c = client(demoDir());
    expect(await ok(c.post("/api/undo"))).toEqual({ ok: false });
    const { id } = await ok(c.post("/api/drafts", { title: "Words" }));
    await ok(c.at(`draft:${id}`).patch("/api/elements/atm", { description: "New" }));
    expect(await ok(c.post(`/api/drafts/${id}/apply`))).toMatchObject({ ok: true, undo: "all", notes: [] });
    expect(await ok(c.post("/api/undo"))).toEqual({ ok: true, applied: { title: "Words", draft: "restored", codeRestored: [], codeLeft: [], threadsRestored: 0 } });
    expect(await ok(c.post("/api/redo"))).toMatchObject({ ok: true, applied: { draft: "removed" } });
    await ok(c.patch("/api/elements/atm", { description: "Newer" }));
    expect(await ok(c.post("/api/undo"))).toEqual({ ok: true });
  });

  it("needs draft.apply for the step of an apply, names it, and leaves it where it is", async () => {
    const dir = demoDir();
    // An engineer who may edit main, but not apply a draft.
    const roles = presetRoles().map((r) => (r.id === "engineer" ? { ...r, permissions: [...r.permissions.filter((p) => p !== "edit" && p !== "draft.apply"), "edit" as const] } : r));
    fs.writeFileSync(rolesPath(dir), serializeRoles(roles));
    acceptRoles(dir, null);
    const c = client(dir, { users: ROLE_USERS });
    const [arch, eng] = [await c.as("architect"), await c.as("engineer")];
    const { id } = await ok(arch.post("/api/drafts", { title: "Words" }));
    await ok(arch.at(`draft:${id}`).patch("/api/elements/atm", { description: "New" }));
    await ok(arch.post(`/api/drafts/${id}/apply`));
    const before = project(dir);
    const refused = await eng.post("/api/undo");
    expect(refused.status).toBe(403);
    expect(refused.json().detail).toMatch(/^The last change on main is the apply of draft "Words"\. .*`draft\.apply`/);
    expect(project(dir)).toEqual(before);
    expect((await ok(arch.post("/api/undo"))).applied.draft).toBe("restored");
    expect((await eng.post("/api/redo")).status).toBe(403);
    await ok(arch.post("/api/redo"));
    // An edit of their own is theirs to undo.
    await ok(eng.patch("/api/elements/atm", { description: "Newer" }));
    expect(await ok(eng.post("/api/undo"))).toEqual({ ok: true });
  });
});

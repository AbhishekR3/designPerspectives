/** The copies that dp keeps of a draft before a coding agent changes it (Wave 36, DRF-03): where one run of changes ends and the next begins, how many are kept and for how long, when they go, and that no link, damage or stopped process makes dp use, lose or overwrite anything. */

import fs from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { keptHashes, type RefSources } from "../../src/core/attachmentRefs.js";
import { parseBatch } from "../../src/core/batch.js";
import { editDraft } from "../../src/core/batchEdit.js";
import { CommentStore, commentsPath } from "../../src/core/comments.js";
import { setPositions } from "../../src/core/diagrams.js";
import { DraftCopies, isUsable, RUNS_KEPT, type DraftRun } from "../../src/core/draftCopies.js";
import { readModelFiles } from "../../src/core/draftFiles.js";
import { Drafts } from "../../src/core/drafts.js";
import { buildIndex, setAttachments, updateElement } from "../../src/core/modelEdits.js";
import { Project } from "../../src/core/project.js";
import { referencePath, ReferenceStore } from "../../src/core/reference.js";
import { createApp } from "../../src/server/app.js";
import { change, element, filesOf, type Ops } from "./agentDraftFixture.js";
import { tmpDir } from "./helpers.js";
import { shop } from "./visibleFixture.js";

const DAY = 24 * 60 * 60 * 1000;

beforeEach(() => {
  vi.stubEnv("XDG_CONFIG_HOME", tmpDir());
  return () => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  };
});

/** The shop with one draft, and what an agent and a person do in it. */
function place() {
  const main = shop();
  const drafts = new Drafts(main);
  const id = drafts.create("Payments", "", "Ann");
  const folder = drafts.folder(id);
  const copies = path.join(main.root, ".dp", "trash", "drafts", id);
  let n = 0;
  return {
    main,
    dir: main.root,
    drafts,
    id,
    folder,
    copies,
    agent: (list: Ops = [change("web", { description: `Agent ${n++}` })], by = "ann") => editDraft(drafts, id, { operations: parseBatch(list), sight: null, agent: by }),
    person: (description = `Person ${n++}`) => drafts.get(id).edit((ws, sc) => updateElement(ws, sc, "api", { description })),
    runs: () => drafts.copies.runs(id),
    /** The one run there is, or the one that is asked for. */
    run: (at = 0): DraftRun => {
      const r = drafts.copies.runs(id)[at];
      if (!r || !isUsable(r)) throw new Error("no such run");
      return r;
    },
    names: () => (fs.existsSync(copies) ? fs.readdirSync(copies).sort() : []),
  };
}
type Place = ReturnType<typeof place>;
const same = (a: ReadonlyMap<string, Buffer>, b: ReadonlyMap<string, Buffer>): void =>
  expect([...a].map(([f, d]) => [f, d.toString()]).sort()).toEqual([...b].map(([f, d]) => [f, d.toString()]).sort());

describe("a run of an agent's changes", () => {
  it("holds the draft before the first of them with its copy of main, and as the last one left it", () => {
    const p = place();
    p.person();
    const [before, base] = [readModelFiles(p.folder), readModelFiles(path.join(p.folder, "base"))];
    p.agent();
    p.agent([element("container", "Ledger", "shop")]);
    const run = p.run();
    expect([p.runs().length, run.run, run.by, run.made, run.agent]).toEqual([1, 1, "ann", false, null]);
    expect(Date.parse(run.last)).toBeGreaterThanOrEqual(Date.parse(run.began));
    same(run.before.model, before);
    same(run.before.base, base);
    same(run.after, readModelFiles(p.folder));
    expect([...run.before.model.keys()].filter((f) => f.startsWith("decisions/"))).toHaveLength(5);
  });

  it("is kept where git and other accounts do not see it", () => {
    const p = place();
    p.agent();
    expect(fs.readFileSync(path.join(p.dir, ".dp", "trash", ".gitignore"), "utf-8").trim()).toBe("*");
    for (const e of fs.readdirSync(p.copies, { withFileTypes: true, recursive: true })) {
      const at = path.join(e.parentPath, e.name);
      expect([at, fs.statSync(at).mode & 0o777]).toEqual([at, e.isDirectory() ? 0o700 : 0o600]);
    }
  });

  it("ends when somebody else changes the draft, and the next one says what the mark was before it", () => {
    const p = place();
    p.agent();
    p.person();
    p.agent();
    p.agent();
    expect(p.runs().map((r) => r.run)).toEqual([2, 1]);
    const [second, first] = [p.run(0), p.run(1)];
    expect(second.agent).toEqual({ at: first.last, by: "ann" });
    expect(first.agent).toBeNull();
  });

  it("does not end with the places that the page saves by itself, and does with those that a person gives", () => {
    const p = place();
    p.agent();
    const at = (places: Parameters<typeof setPositions>[2], record: boolean): void => p.drafts.get(p.id).edit((ws) => setPositions(ws, "containers-shop", places), record);
    at({ web: { x: 10, y: 10 }, api: { x: 400, y: 10 } }, false); // the page: boxes that had no place yet
    p.agent();
    expect(p.runs()).toHaveLength(1);
    at({ web: { x: 900, y: 10 } }, true);
    p.agent();
    expect(p.runs()).toHaveLength(2);
  });

  it("ends with an update from main, an undo, another agent, and a decision that somebody writes", () => {
    const steps: ((p: Place) => void)[] = [
      (p) => {
        p.main.edit((ws, sc) => updateElement(ws, sc, "bank", { description: "Changed" }));
        p.drafts.rebase(p.id, []);
      },
      (p) => void p.drafts.get(p.id).undo(),
      (p) => fs.appendFileSync(path.join(p.folder, "decisions", fs.readdirSync(path.join(p.folder, "decisions"))[0]!), "\nMore.\n"),
    ];
    for (const step of steps) {
      const p = place();
      p.agent();
      p.agent();
      step(p);
      p.agent();
      expect(p.runs().map((r) => r.run)).toEqual([2, 1]);
    }
    // An update that leaves the draft as it is: main has the same now, and only the copy of main is another one.
    const q = place();
    q.agent([change("web", { description: "The same" })]);
    q.main.edit((ws, sc) => updateElement(ws, sc, "web", { description: "The same" }));
    const left = readModelFiles(q.folder);
    q.drafts.rebase(q.id, []);
    same(readModelFiles(q.folder), left);
    q.agent();
    expect(q.runs()).toHaveLength(2);

    const p = place();
    p.agent();
    p.agent(undefined, "bo");
    expect(p.runs().map((r) => isUsable(r) && r.by)).toEqual(["bo", "ann"]);
  });

  it("goes on in another process, and for one that changed nothing there is none", () => {
    const p = place();
    p.agent([change("web", { name: "The web" })]);
    expect(p.names()).toEqual([]);
    p.agent();
    const other = new Drafts(new Project(p.dir));
    editDraft(other, p.id, { operations: parseBatch([change("web", { description: "From the other" })]), sight: null, agent: "ann" });
    expect(p.runs()).toHaveLength(1);
    same(p.run().after, readModelFiles(p.folder));
  });
});

describe("how long they are kept", () => {
  it("the last five of a draft", () => {
    const p = place();
    for (let i = 0; i < 6; i++) {
      p.person();
      p.agent();
    }
    expect(p.runs().map((r) => r.run)).toEqual([6, 5, 4, 3, 2]);
    expect(p.names()).toEqual(["2", "3", "4", "5", "6"]);
    expect(RUNS_KEPT).toBe(5);
  });

  it("thirty days, once dP clears up; a run that went on lately stays", () => {
    const p = place();
    p.agent();
    p.person();
    p.agent();
    fs.mkdirSync(path.join(p.copies, ".new-0123456789ab")); // of a process that was stopped
    const old = (name: string, days: number): void => fs.utimesSync(path.join(p.copies, name), new Date(Date.now() - days * DAY), new Date(Date.now() - days * DAY));
    old("1", 31);
    old(".new-0123456789ab", 31);
    old("2", 29);
    createApp(p.dir, { readOnly: true });
    expect(p.names()).toEqual([".new-0123456789ab", "1", "2"]); // one that keeps no house
    createApp(p.dir);
    expect(p.names()).toEqual(["2"]);
    p.drafts.copies.dropOlderThan(Date.now() + 2 * DAY);
    expect(fs.existsSync(path.join(p.dir, ".dp", "trash", "drafts"))).toBe(false);
  });

  it("as long as the draft: gone when it is discarded or applied, and none for a new one with its ID", () => {
    for (const end of ["remove", "apply"] as const) {
      const p = place();
      const others = p.drafts.create("Another", "", "Ann");
      editDraft(p.drafts, others, { operations: parseBatch([change("web", { description: "x" })]), sight: null, agent: "ann" });
      p.agent();
      if (end === "remove") p.drafts.remove(p.id);
      else p.drafts.apply(p.id);
      expect(p.names()).toEqual([]);
      expect(p.drafts.copies.runs(others)).toHaveLength(1);
    }
    const p = place();
    p.agent();
    fs.rmSync(p.folder, { recursive: true }); // by hand, or by a git checkout
    const again = p.drafts.create("Payments", "", "Bo");
    expect([again, p.names()]).toEqual([p.id, []]);
  });

  it("undoing an apply brings the draft back, and says that they are gone", () => {
    const p = place();
    p.agent();
    p.drafts.apply(p.id);
    const u = p.main.step("undo")!.report;
    expect(fs.existsSync(p.folder)).toBe(true);
    expect(JSON.stringify(u)).toContain("What a coding agent changed in the draft can no longer be taken out change by change or put back: dP's copies for that went with the apply.");
    expect(p.names()).toEqual([]);
    // A draft that no agent changed: nothing to say.
    const q = place();
    q.person();
    q.drafts.apply(q.id);
    expect(JSON.stringify(q.main.step("undo")!.report)).not.toContain("coding agent");
  });

  it("a stored file that only a copy names is in use as long as the copy is", () => {
    const hash = "ab".repeat(32);
    const p = place();
    const draft = p.drafts.get(p.id);
    const stored = { by: "Ann", at: "2026-12-01T10:00:00.000Z", lookup: () => ({ type: "png" as const, size: 1 }) };
    draft.edit((ws) => void setAttachments(buildIndex(ws).el("web"), { add: [{ hash, name: "x.png" }] }, stored));
    p.agent();
    draft.edit((ws) => void delete buildIndex(ws).el("web").properties!["dp.attachments"]);
    const src: RefSources = { project: p.main, drafts: p.drafts, comments: new CommentStore(commentsPath(p.dir)), reference: new ReferenceStore(referencePath(p.dir), "project"), nameOf: () => "" };
    expect([...keptHashes(src)]).toEqual([hash]);
    p.drafts.copies.remove(p.id);
    expect([...keptHashes(src)]).toEqual([]);
  });
});

describe("links, damage and stopped processes", () => {
  const LINKED: [string, (p: Place) => string][] = [
    ["the folder of all copies", (p) => path.dirname(p.copies)],
    ["the folder of a draft's copies", (p) => p.copies],
  ];
  it.each(LINKED)("a link in the place of %s: nothing is read, written or removed through it, and an agent is refused", (_what, at) => {
    const p = place();
    p.agent();
    const [outside, from] = [path.join(tmpDir(), "moved"), at(p)];
    fs.renameSync(from, outside);
    fs.symlinkSync(outside, from);
    const [there, here] = [filesOf(p.dir), JSON.stringify(everything(outside))];
    expect(p.runs()).toEqual([]);
    expect(() => p.agent()).toThrow(
      "dP keeps a copy of a draft before an agent changes it, so that a person can put it back, and that did not work: .dp/trash/drafts must hold plain folders only, not a link or a file. Nothing was changed.",
    );
    expect(filesOf(p.dir)).toEqual(there);
    p.person(); // a person goes on
    p.drafts.copies.dropOlderThan(Date.now() + 99 * DAY);
    p.drafts.remove(p.id);
    expect(JSON.stringify(everything(outside))).toBe(here);
  });

  it.each<[string, (run: string, outside: string) => void]>([
    ["a file of the model was changed", (run) => fs.appendFileSync(path.join(run, "before", "workspace.json"), " ")],
    ["the copy of main was changed", (run) => fs.appendFileSync(path.join(run, "before", "base", "workspace.json"), " ")],
    ["what the agent left was changed", (run) => fs.appendFileSync(path.join(run, "after-1", "workspace.json"), " ")],
    ["a decision is gone", (run) => fs.rmSync(path.join(run, "before", "decisions", fs.readdirSync(path.join(run, "before", "decisions"))[0]!))],
    ["the record is no JSON", (run) => fs.writeFileSync(path.join(run, "run.json"), "{")],
    ["the record is a list", (run) => fs.writeFileSync(path.join(run, "run.json"), "[]")],
    ["the record has another mark", (run) => edit(path.join(run, "run.json"), (r) => (r.agent = { at: "yesterday", by: 5 }))],
    ["the record has no time", (run) => edit(path.join(run, "run.json"), (r) => delete r.began)],
    ["what the agent left is gone", (run) => fs.rmSync(path.join(run, "after-1"), { recursive: true })],
    ["the folder before it is a link", (run, outside) => swap(path.join(run, "before"), outside)],
    ["what the agent left is a link", (run, outside) => swap(path.join(run, "after-1"), outside)],
    ["a file of it is a link", (run, outside) => swap(path.join(run, "before", "workspace.json"), outside)],
  ])("%s: the run is listed as one that cannot be used, and the next change begins a new one", (_what, damage) => {
    const p = place();
    p.agent();
    p.person();
    p.agent();
    damage(path.join(p.copies, "2"), path.join(tmpDir(), "moved"));
    const [second, first] = p.runs();
    expect(second).toEqual({ run: 2, problem: "The copy of these changes on this computer (.dp/trash/drafts/payments/2) is damaged or not whole, so they can only be changed by hand." });
    expect(isUsable(first!)).toBe(true);
    p.agent();
    expect(p.runs().map((r) => [r.run, isUsable(r)])).toEqual([
      [3, true],
      [2, false],
      [1, true],
    ]);
  });

  it("a run that is a link or a file is none, and names that dP does not give are left alone", () => {
    const p = place();
    p.agent();
    p.person();
    p.agent();
    swap(path.join(p.copies, "1"), path.join(tmpDir(), "moved"));
    fs.writeFileSync(path.join(p.copies, "notes.txt"), "mine");
    fs.mkdirSync(path.join(p.copies, "07"));
    expect(p.runs().map((r) => r.run)).toEqual([2]);
    expect(p.drafts.copies.read(p.id, 1)).toBeNull();
    for (const id of ["../payments", "", ".", "a/b"]) expect(p.drafts.copies.runs(id)).toEqual([]);
    p.agent();
    expect(p.names()).toEqual(["07", "1", "2", "notes.txt"]);
  });

  it("what a stopped process left does not count, and goes with the next change", () => {
    const p = place();
    p.agent();
    p.agent();
    const run = path.join(p.copies, "1");
    const [has] = fs.readdirSync(run).filter((f) => f.startsWith("after-"));
    // Stopped before the new state of the draft got its name, and before a new run did.
    fs.cpSync(path.join(run, has!), path.join(p.copies, ".new-0123456789ab"), { recursive: true });
    fs.cpSync(run, path.join(p.copies, ".new-ba9876543210"), { recursive: true });
    fs.rmSync(path.join(p.copies, ".new-ba9876543210", "run.json"));
    expect(p.runs().map((r) => [r.run, isUsable(r)])).toEqual([[1, true]]);
    // Stopped after the new state got its name, and before the old one went: the later one counts.
    fs.cpSync(path.join(run, has!), path.join(run, "after-1"), { recursive: true });
    edit(path.join(run, "after-1", "change.json"), (c) => (c.last = "2020-01-01T00:00:00.000Z"));
    expect(p.run().last).not.toContain("2020");
    p.agent();
    expect(p.names()).toEqual(["1"]);
    expect(fs.readdirSync(run).filter((f) => f.startsWith("after-"))).toHaveLength(1);
  });

  it("one that was copied, and whose change was never written: the draft is not as the agent left it, so the next change begins a run", () => {
    const p = place();
    p.agent();
    const before = readModelFiles(p.folder);
    // The process is stopped between the copy and the change.
    const kept = p.drafts.copies.keep(p.id, {
      before: { model: before, base: readModelFiles(path.join(p.folder, "base")) },
      after: new Map([...before, ["workspace.json", Buffer.from("{}")]]),
      at: new Date().toISOString(),
      by: "ann",
      made: false,
      agent: null,
    });
    void kept;
    p.agent();
    expect(p.runs().map((r) => r.run)).toEqual([2, 1]);
    same(p.run().before.model, before);
  });

  it("a number that leaves no room says so, and only this draft is stopped", () => {
    const p = place();
    fs.mkdirSync(path.join(p.copies, "999999999"), { recursive: true });
    expect(() => p.agent()).toThrow("something in .dp/trash/drafts is in the way: remove the folder of this draft there");
    p.person();
  });

  it("copies that cannot be made: the agent is refused, and nothing has changed", () => {
    const p = place();
    p.agent();
    p.person();
    const before = filesOf(p.dir);
    fs.chmodSync(p.copies, 0o500);
    try {
      expect(() => p.agent()).toThrow(/^dP keeps a copy of a draft before an agent changes it, .+: dP cannot write \.dp\/trash\/drafts \(EACCES\)\. Nothing was changed\.$/);
    } finally {
      fs.chmodSync(p.copies, 0o700);
    }
    expect(filesOf(p.dir)).toEqual(before);
    expect(new DraftCopies(p.dir).runs(p.id)).toHaveLength(1);
  });
});

function everything(dir: string): string[][] {
  return fs
    .readdirSync(dir, { withFileTypes: true, recursive: true })
    .map((e) => [path.join(e.parentPath, e.name), e.isFile() ? fs.readFileSync(path.join(e.parentPath, e.name), "utf-8") : ""])
    .sort();
}
function edit(file: string, fn: (v: any) => unknown): void {
  const v = JSON.parse(fs.readFileSync(file, "utf-8"));
  fn(v);
  fs.writeFileSync(file, JSON.stringify(v));
}
/** Move something out of the project, with a link in its place. */
function swap(at: string, to: string): void {
  fs.renameSync(at, to);
  fs.symlinkSync(to, at);
}

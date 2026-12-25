/** Seeded random work on main, drafts, code files and comments, with applies, updates from main, undo and redo: what undoing an apply gives back, what it must never lose, and that a refused action changes nothing. */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { CommentStore, commentsPath } from "../../src/core/comments.js";
import { createDecision } from "../../src/core/decisions.js";
import { setPositions } from "../../src/core/diagrams.js";
import { ApplyConflict, Drafts, RebaseConflict } from "../../src/core/drafts.js";
import { buildIndex, createElement, createRelationship, deleteElement, deleteRelationship, ModelError, updateElement } from "../../src/core/modelEdits.js";
import { canon, flatten, type Units } from "../../src/core/modelUnits.js";
import { initProject, NotFound, Project } from "../../src/core/project.js";
import { APPLIES_KEPT } from "../../src/core/recovery.js";
import { importToDraft } from "../../src/import/importer.js";
import { readReview, setDecision } from "../../src/import/review.js";
import type { RebaseChoice, UndoneApply } from "../../src/shared/types.js";
import { demoDir, tmpDir } from "./helpers.js";
import { sampleImport, SAMPLE_NOTES, typeIntake } from "./importFixture.js";

/** A normal run; DP_UNDO_SEEDS and DP_UNDO_FROM ask for other and more cases. */
const SEEDS = Number(process.env.DP_UNDO_SEEDS ?? 36);
const FROM = Number(process.env.DP_UNDO_FROM ?? 1);
const ACTIONS = 40;
const CODE_FILES = ["a.ts", "b.ts", "d/c.ts", "new/n.ts", "new/deeper/m.ts"];
const NAMES = ["Cache", "Queue", "Search", "Worker", "Audit", "Mail"];
const WORDS = ["one", "two", "three", "four"];

type Rng = { int: (n: number) => number; pick: <T>(a: readonly T[]) => T; chance: (p: number) => boolean };
function rngOf(seed: number): Rng {
  let s = (seed * 2654435761) >>> 0;
  const next = (): number => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (n: number) => Math.floor(next() * n);
  return { int, pick: (a) => a[int(a.length)]!, chance: (p) => next() < p };
}

/** Files by their path: text of a file, where a link points, and "" for a folder. */
type Tree = Record<string, string>;
function snapshot(dir: string, skip: string[] = [], prefix = ""): Tree {
  const out: Tree = {};
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (!prefix && skip.includes(e.name)) continue;
    const [at, rel] = [path.join(dir, e.name), `${prefix}${e.name}`];
    if (e.isSymbolicLink()) out[rel] = `-> ${fs.readlinkSync(at)}`;
    else if (e.isDirectory()) Object.assign(out, { [`${rel}/`]: "" }, snapshot(at, [], `${rel}/`));
    else out[rel] = fs.readFileSync(at, "latin1");
  }
  return out;
}
const under = (t: Tree, prefix: string): Tree => Object.fromEntries(Object.entries(t).filter(([k]) => k.startsWith(prefix)));
const only = (t: Tree, test: (k: string) => boolean): Tree => Object.fromEntries(Object.entries(t).filter(([k]) => test(k)));
const isModelFile = (k: string) => /^P\/architecture\/(workspace\.json|designperspectives\.json|decisions\/.+)$/.test(k);

/** The templates are made once: a small shop, and the demo for the seeds with an import. */
const templates = new Map<boolean, string>();
function template(demo: boolean): string {
  const made = tmpDir();
  if (demo) {
    const d = demoDir();
    typeIntake(d, ...SAMPLE_NOTES);
    fs.cpSync(d, made, { recursive: true });
    return made;
  }
  initProject(made);
  new Project(made).edit((ws, _sc, decs) => {
    createElement(ws, { kind: "softwareSystem", name: "Shop" });
    for (const name of ["Web", "Store", "Jobs"]) createElement(ws, { kind: "container", parentId: "shop", name });
    createRelationship(ws, { sourceId: "web", destinationId: "store", description: "Reads" });
    createDecision(decs, { title: "Keep one store", affects: ["store"] });
  });
  return made;
}

interface ApplyStepSeen {
  draft: string;
  partial: boolean;
  before: Tree;
  after: Tree;
  /** As the last undo of it left things. */
  undone: Tree;
  threads: string[];
  /** How many copies had been made when the newest one of this step was made. */
  copy: number;
}
interface Entry {
  before: Tree;
  after: Tree;
  apply: ApplyStepSeen | null;
}
/** What a person did to a draft: only this may make an apply remove or change something that main has. */
interface Touched {
  changed: Set<string>;
  removed: Set<string>;
}

function unitsOf(p: Project): Units {
  return flatten(p.workspace, p.sidecar, p.decisions);
}
const isObject = (k: string) => k.startsWith("el:") || k.startsWith("rel:");
function differing(a: Units, b: Units): string[] {
  return [...new Set([...a.keys(), ...b.keys()])].filter((k) => isObject(k) && (!a.has(k) || !b.has(k) || canon(a.get(k)) !== canon(b.get(k))));
}
const modelText = (p: Project) =>
  [...unitsOf(p)]
    .map(([k, u]) => `${k} ${canon(u)}`)
    .sort()
    .join("\n");

function run(seed: number): { seed: number; problem: string; trail: string[] } | null {
  const r = rngOf(seed);
  const demo = seed % 4 === 0;
  const parent = tmpDir();
  const dir = path.join(parent, "project");
  const codeRoot = path.join(parent, "code");
  const outside = path.join(parent, "outside");
  fs.cpSync(templates.get(demo)!, dir, { recursive: true });
  fs.mkdirSync(path.join(codeRoot, "d"), { recursive: true });
  fs.mkdirSync(outside);
  if (demo) fs.cpSync(path.join(dir, "sample_code"), path.join(codeRoot, "sample_code"), { recursive: true });
  fs.writeFileSync(path.join(outside, "mine.txt"), "mine\n");
  for (const f of ["a.ts", "b.ts", "d/c.ts"]) fs.writeFileSync(path.join(codeRoot, f), `export const was = "${f}";\n`);

  const main = new Project(dir, codeRoot);
  const drafts = new Drafts(main);
  const comments = new CommentStore(commentsPath(dir));
  const problemsAtStart = new Set(main.loadErrors);
  const undoStack: Entry[] = [];
  const redoStack: Entry[] = [];
  const touched = new Map<string, Touched>();
  const trail: string[] = [];
  let copies = 0;
  let n = 0;

  const all = (): Tree => ({
    ...Object.fromEntries(Object.entries(snapshot(dir, [".dp"])).map(([k, v]) => [`P/${k}`, v])),
    ...Object.fromEntries(Object.entries(snapshot(codeRoot)).map(([k, v]) => [`C/${k}`, v])),
  });
  const draftTree = (t: Tree, id: string) => under(t, `P/architecture/drafts/${id}/`);
  const touchedOf = (id: string) => touched.get(id) ?? touched.set(id, { changed: new Set(), removed: new Set() }).get(id)!;
  const note = (id: string, before: Units, after: Units) => {
    const t = touchedOf(id);
    for (const k of differing(before, after)) {
      t.changed.add(k);
      if (before.has(k) && !after.has(k)) t.removed.add(k);
    }
  };
  const lengths = () => [main.undoStack.length, main.redoStack.length];
  const refusal = (e: unknown) => e instanceof ModelError || e instanceof ApplyConflict || e instanceof RebaseConflict || e instanceof NotFound;

  /** Run what a person does; false when dp refused it, and then nothing may have changed. */
  const act = (what: string, work: () => void): boolean => {
    trail.push(what);
    const key = what
      .replace(/ (other|plan|third|two|import|c\d)[\w-]*/g, "")
      .replace(/\d+/g, "")
      .replace(/(review.*?:\s\w+).*/, "$1")
      .replace(/(plan) .*/, "$1");
    const [before, stacks] = [all(), lengths()];
    try {
      work();
      COUNT[key] = (COUNT[key] ?? 0) + 1;
      return true;
    } catch (e) {
      if (!refusal(e)) throw e;
      trail.push(`  refused: ${(e as Error).message}`);
      const why = key.startsWith("import") || key.startsWith("update") || key.startsWith("apply") ? `${key}: ${(e as Error).message}` : key;
      COUNT["REFUSED " + why] = (COUNT["REFUSED " + why] ?? 0) + 1;
      expect(all(), "a refused action changed the disk").toEqual(before);
      expect(lengths(), "a refused action changed the history").toEqual(stacks);
      return false;
    }
  };
  const pushed = (before: Tree, apply: ApplyStepSeen | null) => {
    undoStack.push({ before, after: all(), apply });
    redoStack.length = 0;
  };

  // ---------------------------------------------------------------- what a person does

  const edit = (p: Project, what: string) => {
    const idx = buildIndex(p.workspace);
    const ids = [...idx.elements.keys()];
    const inner = ids.filter((i) => idx.kindOf(i) === "container" || idx.kindOf(i) === "component");
    const rels = [...idx.relationships.keys()];
    const kind = r.pick(["describe", "describe", "add", "remove", "line", "unline", "decide", "place"]);
    return act(`${what}: ${kind}`, () => {
      p.edit((ws, sc, decs) => {
        n++;
        if (kind === "describe") updateElement(ws, sc, r.pick(ids), { description: `${r.pick(WORDS)} ${n}` });
        else if (kind === "add") createElement(ws, { kind: "container", parentId: r.pick(ids.filter((i) => idx.kindOf(i) === "softwareSystem")), name: r.pick(NAMES) });
        else if (kind === "remove") deleteElement(ws, r.pick(inner.length ? inner : ids));
        else if (kind === "line") createRelationship(ws, { sourceId: r.pick(inner), destinationId: r.pick(inner), description: `${r.pick(WORDS)} ${n}` });
        else if (kind === "unline") deleteRelationship(ws, r.pick(rels));
        else if (kind === "decide") createDecision(decs, { title: `Decision ${n}`, affects: r.chance(0.5) ? [r.pick(ids)] : [] });
        else if (inner.length) {
          const id = r.pick(inner);
          setPositions(ws, `${idx.kindOf(id) === "container" ? "containers" : "components"}-${idx.parentOf(id)!}`, { [id]: { x: r.int(900), y: r.int(900) } });
        }
      });
    });
  };

  const mainEdit = () => {
    const before = all();
    const history = lengths();
    if (edit(main, "main") && canon(history) !== canon(lengths())) pushed(before, null);
  };

  const create = () =>
    act("new draft", () => {
      const id = drafts.create(r.pick(["Plan", "Other", "Third"]) + (r.chance(0.5) ? "" : " two"), "about", "Ann", "2026-12-01");
      touched.delete(id);
    });

  const importDraft = () =>
    act("import into a draft", () => {
      const id = importToDraft(drafts, sampleImport(), { title: "Import C2", author: "Importer", date: "2026-11-16", evidence: null }).draftId;
      touched.delete(id);
      const base = drafts.base(id);
      note(id, flatten(base.workspace, base.sidecar, base.decisions), unitsOf(drafts.get(id)));
    });

  const review = (id: string) => {
    const items = Object.keys(readReview(main.dir, id)?.items ?? {});
    if (!items.length) return;
    const key = r.pick(items);
    const decision = r.pick(["accepted", "accepted", "accepted", "rejected", "pending"] as const);
    const before = unitsOf(drafts.get(id));
    if (act(`review ${id}: ${decision} ${key}`, () => void setDecision(drafts, id, key, decision, "Ann"))) note(id, before, unitsOf(drafts.get(id)));
  };

  const draftEdit = (id: string) => {
    const draft = drafts.get(id);
    draft.reloadIfChanged();
    const before = unitsOf(draft);
    if (edit(draft, `draft ${id}`)) note(id, before, unitsOf(draft));
  };

  const planCode = (id: string) => {
    const rel = r.pick(CODE_FILES);
    const file = path.join(codeRoot, rel);
    const disk = fs.existsSync(file) ? fs.readFileSync(file, "utf-8") : null;
    n++;
    act(`draft ${id}: plan ${rel}`, () => {
      const plan = drafts.codePlan(id);
      if (disk !== null && r.chance(0.25)) plan.remove(rel, disk);
      else plan.write(rel, `export const planned = ${n};\n`, disk);
    });
  };

  const handEdit = (rel = r.pick(CODE_FILES)) => {
    const file = path.join(codeRoot, rel);
    const how = r.pick(["write", "write", "delete", "link"]);
    n++;
    trail.push(`by hand: ${how} ${rel}`);
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.rmSync(file, { force: true });
      if (how === "write") fs.writeFileSync(file, `// mine ${n}\n`);
      else if (how === "link") fs.symlinkSync(path.join(outside, "mine.txt"), file);
    } catch {
      /* something else is in the way */
    }
  };

  const comment = () => {
    const ids = [...buildIndex(main.workspace).elements.keys()];
    act("comment", () => void comments.add({ kind: "comment", target: { type: "element", id: r.pick(ids) }, text: `Why ${++n}?`, author: "Ben" }));
  };

  const update = (id: string) => {
    const t = touchedOf(id);
    const before = unitsOf(drafts.get(id));
    let rows = 0;
    const done = act(`update ${id} from main`, () => {
      const choices = new Map<string, RebaseChoice>();
      for (let round = 0; round < 4; round++) {
        const preview = drafts.rebasePreview(id, [...choices.values()]);
        rows = Math.max(rows, preview.rows.length);
        for (const row of preview.rows) if (row.open && row.options.length) choices.set(row.key, { key: row.key, take: r.pick(row.options).take, of: row.of });
      }
      drafts.rebase(id, [...choices.values()]);
      if (rows) COUNT["UPDATE with rows"] = (COUNT["UPDATE with rows"] ?? 0) + 1;
    });
    if (!done) return;
    const after = unitsOf(drafts.get(id));
    for (const k of differing(before, after)) t.changed.add(k);
    // A choice of the person's can take out what main has.
    if (rows) for (const k of differing(unitsOf(main), after)) if (!after.has(k)) t.removed.add(k);
  };

  const apply = (id: string) => {
    const before = all();
    const unitsBefore = unitsOf(main);
    const wanted = comments
      .list()
      .map((c) => c.id)
      .filter(() => r.chance(0.6));
    const code = r.chance(0.75);
    let outcome: ReturnType<Drafts["applyAndReport"]> | null = null;
    const done = act(`apply ${id}${code ? "" : " without code"}, delete ${wanted.length} comments`, () => {
      outcome = drafts.applyAndReport(id, { code, threads: { store: comments, wanted, whyNot: () => () => null } });
    });
    if (!done) return;
    const o = outcome!;
    copies++;
    const t = touchedOf(id);
    const unitsAfter = unitsOf(main);
    COUNT[`APPLIED partial=${o.kept}`] = (COUNT[`APPLIED partial=${o.kept}`] ?? 0) + 1;
    for (const k of differing(unitsBefore, unitsAfter)) {
      if (!unitsBefore.has(k)) continue;
      if (!unitsAfter.has(k)) expect(t.removed.has(k), `the apply removed ${k} from main, which nobody removed in the draft`).toBe(true);
      else expect(t.changed.has(k), `the apply changed ${k} on main, which nobody changed in the draft`).toBe(true);
    }
    expect(o.undo).toBe("all");
    pushed(before, { draft: id, partial: o.kept, before, after: all(), undone: {}, threads: o.threadsDeleted, copy: copies });
  };

  /** The code files after a step of an apply: `from` is what the step before left, `to` what this one brings back. */
  const checkCode = (now: Tree, then: Tree, from: Tree, to: Tree, report: UndoneApply, copyThere: boolean) => {
    const left = new Set(report.codeLeft.map((f) => `C/${f.path}`));
    for (const k of Object.keys({ ...now, ...then })) {
      if (!k.startsWith("C/") || k.endsWith("/")) continue;
      if (from[k] === to[k]) expect(then[k], `${k} is none of the apply's`).toBe(now[k]);
      else if (now[k] === to[k]) expect(then[k], `${k} was there already`).toBe(now[k]);
      else if (now[k] !== from[k]) {
        expect(then[k], `${k} was changed by a person`).toBe(now[k]);
        expect(left.has(k), `${k} is left and not named`).toBe(true);
      } else if (copyThere) expect(then[k], `${k} did not get its other text (left: ${canon(report.codeLeft)})`).toBe(to[k]);
      else expect(then[k] === to[k] || (then[k] === now[k] && left.has(k)), `${k} is neither restored nor named`).toBe(true);
    }
  };

  const undo = () => {
    if (!undoStack.length) return;
    const entry = undoStack.at(-1)!;
    const now = all();
    let report: UndoneApply | null = null;
    const done = act(`undo${entry.apply ? ` the apply of ${entry.apply.draft}` : ""}`, () => {
      report = (main.step("undo")?.report ?? null) as UndoneApply | null;
    });
    expect(done, "an undo was refused").toBe(true);
    undoStack.pop();
    redoStack.push(entry);
    const then = all();
    const a = entry.apply;
    if (!a) {
      expect(only(then, isModelFile), "undo of an edit").toEqual(only(entry.before, isModelFile));
      return;
    }
    const rep = report as unknown as UndoneApply;
    a.undone = then;
    COUNT[`UNDOAPPLY partial=${a.partial} untouched=${canon(now) === canon(a.after)} left=${rep.codeLeft.length > 0} ${rep.draft}`] =
      (COUNT[`UNDOAPPLY partial=${a.partial} untouched=${canon(now) === canon(a.after)} left=${rep.codeLeft.length > 0} ${rep.draft}`] ?? 0) + 1;
    const copyThere = copies - a.copy < APPLIES_KEPT;
    const untouched = canon(now) === canon(a.after);
    expect(only(then, isModelFile), "main after the undo of an apply").toEqual(only(a.before, isModelFile));
    if (untouched && copyThere) expect(then, "undo right after an apply").toEqual(a.before);
    checkCode(now, then, a.after, a.before, rep, copyThere);
    for (const k of Object.keys(now)) {
      const other = /^P\/architecture\/drafts\/([^/]+)\//.exec(k)?.[1];
      if (other && other !== a.draft) expect(then[k], `${k}: the undo touched another draft`).toBe(now[k]);
    }
    for (const id of a.threads) expect(then[`P/architecture/comments/${id}.json`], `comment ${id} is not back`).toBeDefined();
    if (a.partial) expect(rep.draft).toBe("kept");
    else if (copyThere) {
      expect(rep.draft, rep.note).toBe("restored");
      expect(draftTree(then, a.draft), "the draft that came back").toEqual(draftTree(a.before, a.draft));
    }
  };

  const redo = () => {
    if (!redoStack.length) return;
    const entry = redoStack.at(-1)!;
    const now = all();
    const a = entry.apply;
    let report: UndoneApply | null = null;
    const done = act(`redo${a ? ` the apply of ${a.draft}` : ""}`, () => {
      report = (main.step("redo")?.report ?? null) as UndoneApply | null;
    });
    if (!done) {
      expect(a, "a redo of an edit was refused").not.toBeNull();
      const records = (t: Tree) => only(t, (k) => k.startsWith(`P/architecture/drafts/${a!.draft}/`) || k.endsWith(`import/reviews/${a!.draft}.json`) || k.endsWith(`import/pending/${a!.draft}.json`));
      expect(records(now), "a redo was refused although the draft is as the undo left it").not.toEqual(records(a!.undone));
      return;
    }
    redoStack.pop();
    undoStack.push(entry);
    const then = all();
    if (!a) {
      expect(only(then, isModelFile), "redo of an edit").toEqual(only(entry.after, isModelFile));
      return;
    }
    const rep = report as unknown as UndoneApply;
    expect(only(then, isModelFile), "main after an apply was done again").toEqual(only(a.after, isModelFile));
    checkCode(now, then, a.before, a.after, rep, true);
    for (const [k, v] of Object.entries(under(now, "P/architecture/comments/"))) expect(then[k], `${k}: a redo leaves the comments`).toBe(v);
    if (canon(now) === canon(a.before)) {
      const comments = (k: string) => k.startsWith("P/architecture/comments/");
      expect(then, "redo right after an undo").toEqual({ ...only(a.after, (k) => !comments(k)), ...only(now, comments) });
    }
    copies++;
    a.copy = copies;
    entry.before = a.before = now;
    entry.after = a.after = then;
  };

  // ---------------------------------------------------------------- what always holds

  const always = () => {
    const fresh = new Project(dir, codeRoot);
    expect(
      fresh.loadErrors.filter((e) => !problemsAtStart.has(e)),
      "main loads with new problems",
    ).toEqual([]);
    main.reloadIfChanged();
    expect(modelText(main), "memory and disk differ").toBe(modelText(fresh));
    expect([main.undoStack.length, main.redoStack.length]).toEqual([undoStack.length, redoStack.length]);
    const trash = path.join(dir, ".dp", "trash");
    const folders = fs.existsSync(trash) ? fs.readdirSync(trash).filter((f) => f.startsWith("apply-")) : [];
    expect(folders.length).toBeLessThanOrEqual(APPLIES_KEPT);
    expect(snapshot(outside), "something was written outside").toEqual({ "mine.txt": "mine\n" });
    expect(fs.readdirSync(parent).sort()).toEqual(["code", "outside", "project"]);

    for (const { apply: a } of undoStack) {
      if (!a || a.partial || copies - a.copy >= APPLIES_KEPT) continue;
      const now = all();
      const inPlace = Object.keys(draftTree(now, a.draft)).length > 0;
      const top = `P/architecture/drafts/${a.draft}/`;
      const wanted = Object.fromEntries(Object.entries(draftTree(a.before, a.draft)).flatMap(([k, v]) => (k === top ? [] : [[k.slice(top.length), v]])));
      const inCopy = folders.some((f) => canon(snapshot(path.join(trash, f, "draft"))) === canon(wanted));
      expect(inPlace || inCopy, `the draft ${a.draft} is in no place`).toBe(true);
      for (const id of a.threads) {
        const there = fs.existsSync(path.join(commentsPath(dir), `${id}.json`)) || folders.some((f) => fs.existsSync(path.join(trash, f, "threads", `${id}.json`)));
        expect(there, `comment ${id} is in no place`).toBe(true);
      }
    }
  };

  try {
    if (demo) importDraft();
    else create();
    for (let i = 0; i < ACTIONS; i++) {
      const ids = drafts.ids();
      const imports = ids.filter((id) => readReview(main.dir, id));
      const what = r.pick([
        "main",
        "main",
        "new",
        "draft",
        "draft",
        "draft",
        "plan",
        "plan",
        "comment",
        "apply",
        "apply",
        "apply",
        "update",
        "undo",
        "undo",
        "undo",
        "redo",
        "redo",
        "hand",
        "review",
        "review",
        "review",
        ...(demo ? (["part", "part", "part", "part"] as const) : []),
      ]);
      if (what === "main") mainEdit();
      else if (what === "new") {
        if (demo && !imports.length) importDraft();
        else if (ids.length < 3) create();
      } else if (what === "comment") comment();
      else if (what === "undo") {
        undo();
        // Often straight back again, and again.
        if (r.chance(0.3)) redo();
      } else if (what === "redo") redo();
      else if (what === "hand") handEdit();
      else if (what === "review") {
        if (imports.length) review(r.pick(imports));
      } else if (what === "part") {
        // Items of an import, a few at a time.
        if (imports.length) {
          const id = r.pick(imports);
          review(id);
          review(id);
          apply(id);
        }
      } else if (!ids.length) create();
      else if (what === "draft") draftEdit(r.pick(ids));
      else if (what === "plan") planCode(r.pick(ids));
      else if (what === "update") update(r.pick(ids));
      else {
        apply(r.pick(imports.length && r.chance(0.6) ? imports : ids));
        if (r.chance(0.5)) {
          always();
          // Often a person changes a file that the apply wrote, before taking it back.
          if (r.chance(0.4)) {
            const last = undoStack.at(-1)?.apply;
            const written = last ? Object.keys(last.after).filter((k) => k.startsWith("C/") && !k.endsWith("/") && last.after[k] !== last.before[k]) : [];
            if (written.length) handEdit(r.pick(written).slice(2));
          }
          undo();
        }
      }
      always();
    }
    return null;
  } catch (e) {
    return { seed, problem: (e as Error).message.slice(0, 600), trail };
  }
}

const COUNT: Record<string, number> = {};
describe("random work with applies, undo and redo", () => {
  it("gives back what an apply took away, loses no draft or comment, leaves a person's files alone, and a refused action changes nothing", () => {
    templates.set(false, template(false));
    templates.set(true, template(true));
    const failed = [];
    for (let seed = FROM; seed < FROM + SEEDS; seed++) {
      const problem = run(seed);
      if (problem) failed.push(problem);
      if (failed.length >= Number(process.env.DP_UNDO_FAILURES ?? 3)) break;
    }
    const text = failed.map((f) => `seed ${f.seed} (DP_UNDO_FROM=${f.seed} DP_UNDO_SEEDS=1): ${f.problem}\n  ${f.trail.slice(-25).join("\n  ")}`).join("\n\n");
    expect(failed.length, text).toBe(0);
    fs.writeFileSync(process.env.DP_COUNT ?? "/dev/null", JSON.stringify(COUNT, Object.keys(COUNT).sort(), 1));
  }, 600_000);
});

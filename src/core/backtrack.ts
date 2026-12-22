/**
 * Backtracking: from one step of a pipeline (a connector's stages) or a flow, back to where its data
 * came from. For every step up to the chosen one it gathers the sample data, the code behind the
 * step (mapped files and the functions in them), the commits that changed those files, and the
 * commits that changed the step in the model. Steps with a change in the recent window (or an
 * uncommitted change) are marked, so the likely causes of a problem stand out.
 *
 * Code behind a step: a connector stage → the code of the element that implements it; step 0 (the
 * data entering) → the connector's own code; a flow step → the relationship's code and the code of
 * the element that receives the step. Field-by-field comparison of the samples is done in the UI.
 *
 * History comes from git (git.ts): the code folder's repository for files, the model folder's for
 * the model. Without a repository the step still lists its data, files and functions.
 *
 * Highlights are put together for each step (Wave 5b), in line order. `pinned`: the step's element's key code names something in
 * the file: the lines of its definition (chosen as the key code check chooses it, keyCode.ts), else the one line the name is on.
 * `changed`: below. `pinOwner` is the step's element when its code paths cover the file, so a pin can be added from there.
 *
 * Changed lines are the lines of the text shown that are not in the file as it was before the window (changedLines.ts), so a
 * draft's planned edit is marked too, and a git version is compared with its own past: its history ends at that commit, and
 * the files in the code folder today are not asked.
 */

import { CODE_KEY, elementSummary, getJson, pathsCover, relationshipSummary, STAGES_KEY, ModelError, buildIndex, storedKeyCode, type Index } from "./modelEdits.js";
import { definitionsIn, type FoundDefinition } from "./codeReader.js";
import { BINARY_PROBE } from "./codeSearch.js";
import { definitionsNamed, nearestLine, occurrences } from "./keyCode.js";
import { listFlows } from "./flows.js";
import { allLines, changedLines, sameText, type LineRange } from "./changedLines.js";
import { expandPaths, findFunctions } from "./codeMap.js";
import { cleanRel, type CodeSource } from "./codeFiles.js";
import { headCommit, keptInAnotherForm, logFor, parentOf, textsAt, trackedOrNew, type LogEntry } from "./git.js";
import type { Workspace } from "./workspace.js";
import type { BacktrackFile, BacktrackResult, BacktrackStep, CodeHighlight, KeyCodeEntry, ModelChange, Stage } from "../shared/types.js";

export const RECENT_DAYS = 7;
/** Most commits read of the model file and, to mark changed lines, per code file. */
const LOG_LIMIT = 15;
/** Most commits of a code file in the window that are returned (newest first). */
const FILE_COMMITS = 3;

export interface BacktrackQuery {
  connector?: string;
  /** 0 = the data entering; 1.. = stages. */
  stage?: number;
  flow?: string;
  /** 1.. */
  step?: number;
  days?: number;
}

export interface HistorySources {
  /** The code folder, whose repository is asked (null: no code folder, or its repository does not have the git version shown). Paths are relative to it. */
  codeDir: string | null;
  /** The commit the code shown is from, for a git version. Null: the code folder, with a draft's planned edits or without. */
  codeSha: string | null;
  /** The files in the code folder now (on main, the code shown). Not asked for a git version. */
  working: CodeSource;
  /** The model folder (architecture/); its workspace file is "workspace.json". */
  modelDir: string | null;
  /** The commit the model shown is from, for a git version. */
  modelSha: string | null;
  /** The model at a commit (GitModels.at), for the model history. */
  modelAt: ((sha: string) => Workspace) | null;
}

interface Draft {
  index: number;
  name: string;
  description: string;
  elementId: string | null;
  relationshipId: string;
  stageId: string | null;
  example: string;
  format: string;
  paths: string[];
}

function stepsOf(idx: Index, ws: Workspace, q: BacktrackQuery): { title: string; target: number; steps: Draft[] } {
  if (q.connector) {
    const rel = idx.rel(q.connector);
    const s = relationshipSummary(rel);
    const target = q.stage ?? s.stages.length;
    if (!Number.isInteger(target) || target < 0 || target > s.stages.length) throw new ModelError(`Stage ${target} is not in this connector (it has ${s.stages.length}).`);
    const steps: Draft[] = [
      {
        index: 0,
        name: `${idx.el(rel.sourceId).name} sends`,
        description: s.description,
        elementId: rel.sourceId,
        relationshipId: rel.id,
        stageId: null,
        example: s.example,
        format: s.format,
        paths: s.codePaths,
      },
    ];
    s.stages.slice(0, target).forEach((st: Stage, i) => {
      const el = st.elementId && idx.elements.has(st.elementId) ? st.elementId : null;
      steps.push({
        index: i + 1,
        name: st.name,
        description: st.description ?? "",
        elementId: el,
        relationshipId: rel.id,
        stageId: st.id,
        example: st.example ?? "",
        format: st.format ?? "",
        paths: el ? getJson<string>(idx.el(el), CODE_KEY) : [],
      });
    });
    const label = target === 0 ? "the data entering it" : `stage ${target} of ${s.stages.length}`;
    return { title: `${idx.el(rel.sourceId).name} → ${idx.el(rel.destinationId).name}: ${label}`, target, steps };
  }
  if (q.flow) {
    const flow = listFlows(ws).find((f) => f.key === q.flow);
    if (!flow) throw new ModelError(`No flow with key "${q.flow}".`);
    const target = q.step ?? flow.steps.length;
    if (!Number.isInteger(target) || target < 1 || target > flow.steps.length) throw new ModelError(`Step ${target} is not in this flow (it has ${flow.steps.length}).`);
    const steps = flow.steps.slice(0, target).map((st, i): Draft => {
      const rel = idx.rel(st.relationshipId);
      const receiver = st.response ? rel.sourceId : rel.destinationId;
      return {
        index: i + 1,
        name: st.description || rel.description || "",
        description: `${idx.el(st.response ? rel.destinationId : rel.sourceId).name} → ${idx.el(receiver).name}`,
        elementId: receiver,
        relationshipId: rel.id,
        stageId: null,
        example: st.example ?? "",
        format: st.format ?? "",
        paths: [...getJson<string>(rel, CODE_KEY), ...getJson<string>(idx.el(receiver), CODE_KEY)],
      };
    });
    return { title: `${flow.title}: step ${target} of ${flow.steps.length}`, target, steps };
  }
  throw new ModelError('Say where to start: "connector" and "stage", or "flow" and "step".');
}

/** What git says about a code file, and the lines of the text shown that changed inside the window or are not committed yet. */
interface FileHistory {
  /** The commits inside the window, newest first. */
  recent: LogEntry[];
  uncommitted: boolean;
  changed: LineRange[];
}

const NO_HISTORY: FileHistory = { recent: [], uncommitted: false, changed: [] };

/**
 * The history of the code files behind the steps, asked of git for all of them together (one `git log` per file; the texts to
 * compare with in a few calls whatever the number of files). `shown`: each file's text in the version shown.
 *
 * A file whose text cannot be compared with a commit's (a link, over 1 MB, one git keeps in another form such as Git LFS, or
 * git fails) is not marked, but for what a draft plans: no mark is better than a wrong one.
 */
function fileHistories(shown: ReadonlyMap<string, string>, src: HistorySources, since: number): Map<string, FileHistory> {
  const out = new Map<string, FileHistory>();
  const dir = src.codeDir;
  const files = [...shown.keys()];
  if (dir === null || !files.length) return out;
  const now = src.codeSha === null; // the code folder as it is now, with a draft's planned edits or without
  const head = now ? headCommit(dir) : null;
  const last = head === null ? new Map(files.map((f) => [f, null])) : textsAt(dir, head, files);
  const fresh = now
    ? trackedOrNew(
        dir,
        files.filter((f) => last.get(f) === null),
      )
    : new Set<string>();
  const otherForm = now ? keptInAnotherForm(dir, files) : new Set<string>();

  // The commits of each file in the window, and the text the file had before the oldest of them: files that share that commit are asked for together.
  const recent = new Map<string, LogEntry[]>();
  const byOldest = new Map<string, string[]>();
  for (const f of files) {
    // The newest LOG_LIMIT commits are read and the window is cut here by author date (git's own --since stops at the first old commit date, which can hide newer ones).
    const commits = logFor(dir, [f], LOG_LIMIT, src.codeSha).filter((c) => Date.parse(c.date) >= since);
    recent.set(f, commits);
    const oldest = commits.at(-1)?.sha;
    if (oldest !== undefined) byOldest.set(oldest, [...(byOldest.get(oldest) ?? []), f]);
  }
  const before = new Map<string, string | null>();
  for (const [sha, group] of byOldest) {
    const parent = parentOf(dir, sha);
    for (const [f, text] of parent === null ? group.map((g) => [g, null] as const) : textsAt(dir, parent, group)) before.set(f, text);
  }

  for (const [f, text] of shown) {
    const commits = recent.get(f)!;
    const working = now ? src.working.read(f) : null;
    const committed = last.get(f);
    const uncommitted = working !== null && !otherForm.has(f) && (committed === null ? fresh.has(f) : committed !== undefined && !sameText(committed, working));
    // Compared with the file as it was before the window, else as it is in the last commit. Failing both, only what a draft
    // plans can be told: the file in the code folder is compared with, and a file that is not there is new.
    const older = commits.length ? before.get(f) : uncommitted ? committed : undefined;
    const base = older !== undefined && !otherForm.has(f) ? older : now ? working : text;
    out.set(f, { recent: commits, uncommitted, changed: base === null ? allLines(text) : changedLines(base, text) });
  }
  return out;
}

/** What is the same about a file in every step: one read, and at most one reading of its definitions. */
interface FileFacts {
  info: Omit<BacktrackFile, "highlights" | "pinOwner">;
  text: string | null;
  changed: CodeHighlight[];
  definitions(): FoundDefinition[];
}

function fileFacts(file: string, text: string | null, history: FileHistory): FileFacts {
  const functions = text === null ? [] : findFunctions(file, text);
  let definitions: FoundDefinition[] | undefined;
  return {
    info: {
      path: file,
      exists: text !== null,
      functions: functions.map((f) => ({ name: f.name, kind: f.kind, line: f.line, changed: history.changed.some((r) => r.from <= f.end && r.to >= f.line) })),
      commits: history.recent.slice(0, FILE_COMMITS),
      commitsInWindow: history.recent.length,
      uncommitted: history.uncommitted,
    },
    text,
    changed: history.changed.map((r) => ({ kind: "changed", from: r.from, to: r.to })),
    definitions: () => (definitions ??= text === null || text.slice(0, BINARY_PROBE).includes("\u0000") ? [] : definitionsIn(file, text)),
  };
}

/** The lines of what each pin names in the file; a pin with no name, or whose name is not in the file, has none. */
function pinned(facts: FileFacts, pins: readonly KeyCodeEntry[]): CodeHighlight[] {
  const out: CodeHighlight[] = [];
  const { text } = facts;
  if (text === null) return out;
  for (const { name, line } of pins) {
    if (name === undefined) continue;
    const lines = occurrences(text, name);
    if (!lines?.length) continue;
    const definitions = definitionsNamed(facts.definitions(), name);
    const start = nearestLine(
      definitions.map((d) => d.line),
      line,
    );
    const definition = definitions.find((d) => d.line === start);
    const from = definition?.line ?? nearestLine(lines, line)!; // `lines` is not empty, checked above
    // The last definition's range may count the empty line behind the last line break.
    const last = text.split("\n").length - (text.endsWith("\n") ? 1 : 0);
    out.push({ kind: "pinned", from, to: definition ? Math.min(definition.end, last) : from, name });
  }
  return out;
}

const KIND_ORDER = { pinned: 0, changed: 1, imported: 2 } as const satisfies Record<CodeHighlight["kind"], number>;

/** A file as one step shows it: what the element of the step (`elementId`) pins and may pin is its own. */
function stepFile(idx: Index, elementId: string | null, facts: FileFacts): BacktrackFile {
  const element = elementId === null ? undefined : idx.elements.get(elementId);
  const file = facts.info.path;
  const covers =
    element !== undefined &&
    pathsCover(
      getJson<unknown>(element, CODE_KEY).filter((p) => typeof p === "string"),
      file,
    );
  const pins = storedKeyCode(element).filter((e) => cleanRel(e.path) === file);
  const highlights = [...pinned(facts, pins), ...facts.changed].sort((a, b) => a.from - b.from || KIND_ORDER[a.kind] - KIND_ORDER[b.kind]);
  return { ...facts.info, highlights, pinOwner: covers ? elementId : null };
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

function changedKeys(a: object, b: object): string[] {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  return [...keys].filter((k) => !same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

/** An element's fields that describe it (not values derived from its children). */
function elementFacts(idx: Index, id: string): Record<string, unknown> | null {
  if (!idx.elements.has(id)) return null;
  const { costRollup: _r, childCount: _c, ...rest } = elementSummary(idx, id);
  return rest;
}

function stageOf(idx: Index, relId: string, stageId: string): Stage | null {
  const r = idx.relationships.get(relId);
  return r ? (getJson<Stage>(r, STAGES_KEY).find((s) => s.id === stageId) ?? null) : null;
}

/** How each step's part of the model changed in each commit that changed the model file. */
function modelChanges(src: HistorySources, steps: Draft[]): Map<number, ModelChange[]> {
  const out = new Map<number, ModelChange[]>(steps.map((s) => [s.index, []]));
  if (!src.modelDir || !src.modelAt) return out;
  const commits = logFor(src.modelDir, ["workspace.json"], LOG_LIMIT, src.modelSha);
  // Each commit in this list changed the model file, so the next older one holds the version before it.
  const usable = commits.length === LOG_LIMIT ? commits.length - 1 : commits.length;
  const idxAt = new Map<string, Index | null>();
  /** The model at a commit; null when that version cannot be read. */
  const index = (sha: string) => {
    let i = idxAt.get(sha);
    if (i === undefined) {
      try {
        i = buildIndex(src.modelAt!(sha));
      } catch {
        i = null;
      }
      idxAt.set(sha, i);
    }
    return i;
  };
  for (let n = 0; n < usable; n++) {
    const c = commits[n]!;
    const older = commits[n + 1];
    const after = index(c.sha);
    const before = older ? index(older.sha) : null;
    if (!after || (older && !before)) continue; // what this commit changed cannot be told
    for (const s of steps) {
      const list = out.get(s.index)!;
      const record = (change: ModelChange["change"], what: string) => list.push({ ...c, change, what });
      if (s.stageId) {
        const a = before ? stageOf(before, s.relationshipId, s.stageId) : null;
        const b = stageOf(after, s.relationshipId, s.stageId);
        if (!a && b) record("added", `Stage "${b.name}" added`);
        else if (a && !b) record("removed", `Stage "${a.name}" removed`);
        else if (a && b && !same(a, b)) record("changed", `Stage "${b.name}": ${changedKeys(a, b).join(", ")}`);
      } else {
        const ra = before?.relationships.get(s.relationshipId);
        const rb = after.relationships.get(s.relationshipId);
        if (!ra && rb) record("added", "Relationship added");
        else if (ra && rb) {
          const { stages: _a, ...x } = relationshipSummary(ra);
          const { stages: _b, ...y } = relationshipSummary(rb);
          if (!same(x, y)) record("changed", `Relationship: ${changedKeys(x, y).join(", ")}`);
        }
      }
      if (s.elementId) {
        const a = before ? elementFacts(before, s.elementId) : null;
        const b = elementFacts(after, s.elementId);
        const label = (f: Record<string, unknown>) => `"${String(f.name)}"`;
        if (!a && b) record("added", `${label(b)} added to the model`);
        else if (a && b && !same(a, b)) record("changed", `${label(b)}: ${changedKeys(a, b).join(", ")}`);
      }
    }
  }
  return out;
}

/** `now`: where the window ends, in milliseconds; for a git version, the time of its commit. */
export function backtrack(ws: Workspace, code: CodeSource, src: HistorySources, q: BacktrackQuery, now = Date.now()): BacktrackResult {
  const idx = buildIndex(ws);
  const { title, target, steps } = stepsOf(idx, ws, q);
  const days = q.days ?? RECENT_DAYS;
  if (!Number.isInteger(days) || days < 1 || days > 365) throw new ModelError('"days" must be a whole number from 1 to 365.');
  const since = now - days * 86_400_000;
  const changes = modelChanges(src, steps);
  const filesOf = new Map(steps.map((s) => [s.index, expandPaths(code, s.paths)[0]]));
  const texts = new Map([...new Set([...filesOf.values()].flat())].map((f) => [f, code.read(f)]));
  const histories = fileHistories(new Map([...texts].filter((e): e is [string, string] => e[1] !== null)), src, since);
  const facts = new Map([...texts].map(([f, text]) => [f, fileFacts(f, text, histories.get(f) ?? NO_HISTORY)]));
  const result: BacktrackStep[] = steps.map((s) => {
    const files = filesOf.get(s.index)!.map((f) => stepFile(idx, s.elementId, facts.get(f)!));
    const modelChanges = changes.get(s.index) ?? [];
    const recent = files.some((f) => f.uncommitted || f.commitsInWindow > 0) || modelChanges.some((c) => Date.parse(c.date) >= since);
    const { paths: _p, ...rest } = s;
    return { ...rest, files, modelChanges, recent };
  });
  return {
    title,
    target,
    steps: result,
    recentDays: days,
    since: new Date(since).toISOString(),
    until: src.modelSha === null ? null : new Date(now).toISOString(),
    codeHistory: Boolean(src.codeDir && logFor(src.codeDir, ["."], 1, src.codeSha).length),
    modelHistory: Boolean(src.modelDir && src.modelAt && logFor(src.modelDir, ["workspace.json"], 1, src.modelSha).length),
  };
}

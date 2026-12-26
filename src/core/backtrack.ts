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
 * `changed`: below. `imported`: a function (its lines) or a class (its first line) of the file that a file of another step
 * imports and names; `steps` are those steps. `pinOwner` is the step's element when its code paths cover the file, so a pin
 * can be added from there.
 *
 * Which file imports which is the pattern reader's answer (importReader.ts): only an import that leads to one file, or to a
 * folder, counts; one that several files match marks nothing. A file the gate does not open is never read, matched or named, and the
 * reader leaves every dot path out, so a file at one is not marked and marks nothing.
 * "Names" means that the name of a definition of the imported file stands as a whole word anywhere in the importing file's
 * masked text. No rule per language, so it misses a default or renamed import used under another name only and a name passed
 * on by a file in between, and it may mark a function whose name the importing file only has in a comment or for something of
 * its own.
 *
 * Changed lines are the lines of the text shown that are not in the file as it was before the window (changedLines.ts), so a
 * draft's planned edit is marked too, and a git version is compared with its own past: its history ends at that commit, and
 * the files in the code folder today are not asked.
 *
 * What is looked for in a file by name must not tell what the file viewer hides (SEC-02). Names are looked for in the text as
 * the caller's `CodeGate` masks it, as the key code check does, so a pin whose name is a guess of a masked value finds nothing,
 * right or wrong, and a masked value never counts as a use of a function by that name. In a file at a dot path, which people see masked only, the functions come from the masked text too, and one
 * the gate does not open gives no functions and no highlights. Changed lines are worked out from the texts as they are.
 */

import { CODE_KEY, elementSummary, getJson, pathsCover, relationshipSummary, STAGES_KEY, ModelError, buildIndex, storedKeyCode, type Index } from "./modelEdits.js";
import { definitionsIn, type FoundDefinition } from "./codeReader.js";
import { BINARY_PROBE, TOKEN } from "./codeSearch.js";
import { ImportReader } from "./importReader.js";
import { definitionsNamed, nearestLine, occurrences, wholePart } from "./keyCode.js";
import { listFlows } from "./flows.js";
import { allLines, changedLines, sameText, type LineRange } from "./changedLines.js";
import { expandPaths, findFunctions } from "./codeMap.js";
import { cleanRel, MAX_BYTES, readFiles, type CodeGate, type CodeSource } from "./codeFiles.js";
import { headCommit, keptInAnotherForm, logFor, parentOf, slowGit, textsAt, trackedOrNew, type LogEntry } from "./git.js";
import { isHidden, withRealpathMemo } from "./util.js";
import type { Workspace } from "./workspace.js";
import type { BacktrackFile, BacktrackResult, BacktrackStep, CodeHighlight, KeyCodeEntry, ModelChange, Stage } from "../shared/types.js";

export const RECENT_DAYS = 7;
/** Most commits read of the model file and, to mark changed lines, per code file. */
const LOG_LIMIT = 15;
/** Most commits of a code file in the window that are returned (newest first). */
const FILE_COMMITS = 3;
/** Most `imported` highlights of a file (the first by line): a file of helpers would else be marked nearly whole. */
export const IMPORTED_MAX = 50;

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
  /** For a person whose role has a "Cannot see" list (Wave 19, SEC-04): what they may read of the commits. The model, the code and `working` are as they see them already. */
  sees?: {
    /** A commit's subject, or what stands in its place. */
    subject: (commit: LogEntry) => string;
    /** `modelAt` as they see it beside another commit (null: none), with which it is compared: what is hidden in one of the two is hidden in both, or it would read as added or removed. */
    modelAt: (sha: string, beside: string | null) => Workspace;
  };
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
 * compare with in a few calls whatever the number of files). `shown`: each file's text in the version shown, as read from
 * `code`; a file is not read a second time when that is the code folder itself.
 *
 * A file whose text cannot be compared with a commit's (a link, over 1 MB, one git keeps in another form such as Git LFS, or
 * git fails) is not marked, but for what a draft plans: no mark is better than a wrong one.
 */
function fileHistories(shown: ReadonlyMap<string, string>, code: CodeSource, src: HistorySources, since: number): Map<string, FileHistory> {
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
    let parent: string | null;
    try {
      parent = parentOf(dir, sha);
    } catch {
      continue; // git took too long: what these files were before is not known, and no line of them is marked
    }
    for (const [f, text] of parent === null ? group.map((g) => [g, null] as const) : textsAt(dir, parent, group)) before.set(f, text);
  }

  for (const [f, text] of shown) {
    const commits = recent.get(f)!;
    const working = !now ? null : src.working === code ? text : src.working.read(f);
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

/** The caller's gate, or why it has none (then no file is opened). */
export type GateOrProblem = CodeGate | { problem: string };

/** The text of a file that names are looked for in: masked, as the key code check reads it; null when the gate does not open the file. */
function maskedText(gate: GateOrProblem, file: string, text: string | null): string | null {
  if (text === null || "problem" in gate || !gate.allows(file)) return null;
  return text.slice(0, BINARY_PROBE).includes("\u0000") ? null : gate.mask(file, text);
}

/** A commit as the person may read it. */
const shownCommit = (c: LogEntry, sees: HistorySources["sees"]): LogEntry => (sees ? { ...c, subject: sees.subject(c) } : c);

/** What is the same about a file in every step: one read, and at most one masking and one reading of its definitions. */
interface FileFacts {
  info: Omit<BacktrackFile, "highlights" | "pinOwner">;
  /** See `maskedText`. An ordinary file is masked when a pin first asks. */
  masked(): string | null;
  changed: CodeHighlight[];
  definitions(): FoundDefinition[];
}

function fileFacts(file: string, text: string | null, history: FileHistory, gate: GateOrProblem, sees: HistorySources["sees"]): FileFacts {
  let kept: string | null | undefined;
  const masked = (): string | null => (kept === undefined ? (kept = maskedText(gate, file, text)) : kept);
  const shown = isHidden(file) ? masked() : text;
  const functions = shown === null ? [] : findFunctions(file, shown);
  let definitions: FoundDefinition[] | undefined;
  return {
    info: {
      path: file,
      exists: text !== null,
      functions: functions.map((f) => ({ name: f.name, kind: f.kind, line: f.line, changed: history.changed.some((r) => r.from <= f.end && r.to >= f.line) })),
      commits: history.recent.slice(0, FILE_COMMITS).map((c) => shownCommit(c, sees)),
      commitsInWindow: history.recent.length,
      uncommitted: history.uncommitted,
    },
    masked,
    changed: shown === null ? [] : history.changed.map((r) => ({ kind: "changed", from: r.from, to: r.to })),
    definitions: () => (definitions ??= definitionsIn(file, masked() ?? "")),
  };
}

/** The lines of what each pin names in the file; a pin with no name, or whose name is not in the file, has none. */
function pinned(facts: FileFacts, pins: readonly KeyCodeEntry[]): CodeHighlight[] {
  const out: CodeHighlight[] = [];
  for (const { name, line } of pins) {
    if (name === undefined) continue;
    const text = facts.masked();
    if (text === null) break;
    const lines = occurrences(text, name);
    if (!lines?.length) continue;
    const definitions = definitionsNamed(facts.definitions(), name);
    const start = nearestLine(
      definitions.map((d) => d.line),
      line,
    );
    const definition = definitions.find((d) => d.line === start);
    const from = definition?.line ?? nearestLine(lines, line)!; // `lines` is not empty, checked above
    out.push({ kind: "pinned", from, to: definition?.end ?? from, name });
  }
  return out;
}

const KIND_ORDER = { pinned: 0, changed: 1, imported: 2 } as const satisfies Record<CodeHighlight["kind"], number>;

// ------------------------------------------------------------------ what other steps use

/** A function or class of a file, and the steps (ascending) that have a file which imports the file and names it. */
interface Used {
  from: number;
  to: number;
  name: string;
  steps: number[];
}

/** `code`, with the texts already read given from memory, so the import reader reads no file of a step a second time. Everything else is asked of `code`, so what is hidden in it (codeView.ts) stays hidden. */
function alreadyRead(code: CodeSource, texts: ReadonlyMap<string, string | null>): CodeSource {
  return {
    hasRoot: code.hasRoot,
    label: code.label,
    off: code.off,
    dots: code.dots,
    kind: (rel) => code.kind(rel),
    list: (rel) => code.list(rel),
    read: (rel) => (texts.has(rel) ? (texts.get(rel) ?? null) : code.read(rel)),
    sizeOf: code.sizeOf?.bind(code),
    resolved: code.resolved?.bind(code),
    files: code.files?.bind(code),
    *readMany(rels, maxBytes) {
      const rest = new Map(
        readFiles(
          code,
          rels.filter((rel) => !texts.has(rel)),
          maxBytes,
        ),
      );
      for (const rel of rels) {
        const held = texts.get(rel);
        // A batch read gives no part of a file that is over the limit, as `read` would. A text with fewer bytes than the limit is
        // no part of one, so its size is not asked for (a process each at a git version).
        if (held !== undefined) yield [rel, held !== null && Buffer.byteLength(held, "utf-8") >= MAX_BYTES && (code.sizeOf?.(rel) ?? 0) > MAX_BYTES ? null : held];
        else if (rest.has(rel)) yield [rel, rest.get(rel) ?? null];
        else return;
      }
    },
  };
}

/** A word, with a `?`, `!` or `=` that stands behind it and before no other word (`valid?`, `save!`, `name=`). */
const WORDS = new RegExp(`${TOKEN}+(?:[?!=](?!${TOKEN}))?`, "gu");
const ONE_WORD = new RegExp(`^${TOKEN}+[?!=]?$`, "u");
/**
 * Most names that are not such a word (one in backticks with blanks, an operator) looked for in one importing file: each takes
 * a pass over the whole text, and a file can define any number of them. The rest count as not named there.
 */
export const ODD_NAMES_MAX = 20;

/** The words of a text (`WORDS`), each also without the mark behind it. */
function wordsIn(text: string): Set<string> {
  const out = new Set<string>();
  for (const [word] of text.matchAll(WORDS)) {
    out.add(word);
    const last = word.at(-1);
    if (last === "?" || last === "!" || last === "=") out.add(word.slice(0, -1));
  }
  return out;
}

/**
 * For each file of a step, its functions and classes that a file of a step imports and names (see the top of this file), in
 * line order. `filesOf`: the files of each step, in the order of the steps.
 */
function usedByOtherSteps(code: CodeSource, gate: GateOrProblem, filesOf: ReadonlyMap<number, readonly string[]>, facts: ReadonlyMap<string, FileFacts>): Map<string, Used[]> {
  const out = new Map<string, Used[]>();
  // With the files of one step only there is no other step, and the code need not be listed.
  if ("problem" in gate || [...filesOf.values()].filter((files) => files.length).length < 2) return out;
  const stepsWith = new Map<string, number[]>();
  for (const [step, files] of filesOf) {
    for (const f of files) {
      const steps = stepsWith.get(f);
      if (steps) steps.push(step);
      else stepsWith.set(f, [step]);
    }
  }
  const reader = new ImportReader(code, { allows: (file) => gate.allows(file) });
  const importers = new Map<string, string[]>();
  for (const { from, to } of reader.scan([...stepsWith.keys()]).edges) {
    if (from === to || !facts.has(to)) continue;
    const list = importers.get(to);
    if (list) list.push(from);
    else importers.set(to, [from]);
  }
  /** What was looked at in an importing file: its masked text, the words of it, and the other names looked for in it. */
  interface Named {
    text: string;
    words: ReadonlySet<string>;
    odd: Map<string, boolean>;
  }
  const read = new Map<string, Named>();
  const names = (file: string, name: string): boolean => {
    let found = read.get(file);
    if (!found) {
      const text = facts.get(file)?.masked() ?? "";
      read.set(file, (found = { text, words: wordsIn(text), odd: new Map() }));
    }
    if (ONE_WORD.test(name)) return found.words.has(name);
    let there = found.odd.get(name);
    if (there === undefined && found.odd.size < ODD_NAMES_MAX) found.odd.set(name, (there = wholePart(name).test(found.text)));
    return there ?? false;
  };
  for (const [to, froms] of importers) {
    const used: Used[] = [];
    for (const d of facts.get(to)?.definitions() ?? []) {
      if (d.kind !== "function" && d.kind !== "class") continue;
      const steps = new Set<number>();
      for (const from of froms) if (names(from, d.name)) for (const step of stepsWith.get(from) ?? []) steps.add(step);
      if (steps.size) used.push({ from: d.line, to: d.kind === "class" ? d.line : d.end, name: d.name, steps: [...steps].sort((a, b) => a - b) });
    }
    out.set(to, used);
  }
  return out;
}

/** The `imported` highlights of a file as one step shows it: a use by the step itself does not count. */
function imported(used: readonly Used[], step: number): CodeHighlight[] {
  const out: CodeHighlight[] = [];
  for (const { from, to, name, steps } of used) {
    const others = steps.filter((s) => s !== step);
    if (others.length) out.push({ kind: "imported", from, to, name, steps: others });
    if (out.length >= IMPORTED_MAX) break;
  }
  return out;
}

/** A file as one step shows it: what the element of the step (`elementId`) pins and may pin is its own. */
function stepFile(idx: Index, { index, elementId }: Draft, facts: FileFacts, used: readonly Used[]): BacktrackFile {
  const element = elementId === null ? undefined : idx.elements.get(elementId);
  const file = facts.info.path;
  const covers =
    element !== undefined &&
    pathsCover(
      getJson<unknown>(element, CODE_KEY).filter((p) => typeof p === "string"),
      file,
    );
  const pins = storedKeyCode(element).filter((e) => cleanRel(e.path) === file);
  const highlights = [...pinned(facts, pins), ...facts.changed, ...imported(used, index)].sort((a, b) => a.from - b.from || KIND_ORDER[a.kind] - KIND_ORDER[b.kind]);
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
  /** The model at a commit; null when that version cannot be read. `beside`: the commit it is compared with. */
  const index = (sha: string, beside: string | null) => {
    const key = src.sees ? `${sha} ${beside}` : sha;
    let i = idxAt.get(key);
    if (i === undefined) {
      try {
        i = buildIndex(src.sees ? src.sees.modelAt(sha, beside) : src.modelAt!(sha));
      } catch {
        i = null;
      }
      idxAt.set(key, i);
    }
    return i;
  };
  for (let n = 0; n < usable; n++) {
    const c = commits[n]!;
    const older = commits[n + 1];
    const after = index(c.sha, older?.sha ?? null);
    const before = older ? index(older.sha, c.sha) : null;
    if (!after || (older && !before)) continue; // what this commit changed cannot be told
    for (const s of steps) {
      const list = out.get(s.index)!;
      const record = (change: ModelChange["change"], what: string) => list.push({ ...shownCommit(c, src.sees), change, what });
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

/** `gate`: the gate of `code` (`searchGate`, src/assistant/fileGate.ts). `now`: where the window ends, in milliseconds; for a git version, the time of its commit. */
export function backtrack(ws: Workspace, code: CodeSource, gate: GateOrProblem, src: HistorySources, q: BacktrackQuery, now = Date.now()): BacktrackResult {
  // The listing, the gate and the reads ask for the real path of the same files: once each is enough.
  return withRealpathMemo(() => trace(ws, code, gate, src, q, now));
}

function trace(ws: Workspace, code: CodeSource, gate: GateOrProblem, src: HistorySources, q: BacktrackQuery, now: number): BacktrackResult {
  const idx = buildIndex(ws);
  const { title, target, steps } = stepsOf(idx, ws, q);
  const days = q.days ?? RECENT_DAYS;
  if (!Number.isInteger(days) || days < 1 || days > 365) throw new ModelError('"days" must be a whole number from 1 to 365.');
  const since = now - days * 86_400_000;
  const changes = modelChanges(src, steps);
  const filesOf = new Map(steps.map((s) => [s.index, expandPaths(code, s.paths)[0]]));
  const all = [...new Set([...filesOf.values()].flat())];
  const batch = new Map(readFiles(code, all)); // one process for all files at a git version; what it gives no text for is read alone
  const texts = new Map(all.map((f) => [f, batch.get(f) ?? code.read(f)]));
  const histories = fileHistories(new Map([...texts].filter((e): e is [string, string] => e[1] !== null)), code, src, since);
  const facts = new Map([...texts].map(([f, text]) => [f, fileFacts(f, text, histories.get(f) ?? NO_HISTORY, gate, src.sees)]));
  const used = usedByOtherSteps(alreadyRead(code, texts), gate, filesOf, facts);
  const result: BacktrackStep[] = steps.map((s) => {
    const files = filesOf.get(s.index)!.map((f) => stepFile(idx, s, facts.get(f)!, used.get(f) ?? []));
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
    ...(code.off === undefined ? {} : { codeOff: code.off }),
    codeHistory: Boolean(src.codeDir && logFor(src.codeDir, ["."], 1, src.codeSha).length),
    modelHistory: Boolean(src.modelDir && src.modelAt && logFor(src.modelDir, ["workspace.json"], 1, src.modelSha).length),
    historyProblem: (src.codeDir && slowGit(src.codeDir)) || (src.modelDir && slowGit(src.modelDir)) || null,
  };
}

/**
 * Key code checks and hints (Wave 5a, COD-15): an element's main files and the named things in them, checked against the code
 * shown, and files dp suggests. Core only: the caller gives the `CodeGate` (BMO's file gate, `src/assistant/fileGate.ts`).
 *
 * - `checkKeyCode`: one `KeyCodeCheck` per entry, in order (`checkKeyCodes`: of many elements at once). Each distinct file is read once per call, masked by the gate, and a
 *   name is looked for in the MASKED text, so a pinned secret value reads `name-missing`, never "found at line N". A closed
 *   file is `not-checked` and its text never says whether it exists. Where the pattern reader finds definitions of the name
 *   (Wave 5b: named like its last part; for `A.b` those inside a definition named `A`, when there are some), the check follows
 *   them, not other lines the name is on: `ok` on one, else `moved` to the nearest. Without one, any line of the name counts.
 * - `keyCodeHints`: up to 5 files of the element (gate-allowed only), each with the first signal that applies: name, folder,
 *   entry point, used, longest (never a test file). Bounded by the search caps (paths listed, files and bytes read, the time budget), and read in rounds as a
 *   search is (`readGated`); a cut look says how many files it looked at of how many ("of at least" when the time ran out
 *   before every file was counted).
 * - `keyCodeResponse`: the checks, and the hints only when asked (`hints`), in the shape of `GET /api/code/key`: the hints read
 *   the element's code up to the search caps, so they are never made just because the element was opened. Every answer counts
 *   the element's code files per language, from their names (nothing is opened).
 * - `keyCodeListText`: a key code list in words, for `dp diff`'s table and the coding plan.
 *
 * Each runs in `withRealpathMemo`, so the real paths the listing and the gate ask for are asked of the disk once per call.
 */

import { definitionsIn, entryPointIn, isTestFile, type FoundDefinition } from "./codeReader.js";
import { cleanRel, FILES_MAX, READ_MANY_MAX_BYTES, readFiles, whyNoCode, type CodeGate, type CodeSource } from "./codeFiles.js";
import { BINARY_PROBE, pathsOf, readGated, SEARCH_BUDGET_MS, SEARCH_FILES_MAX, TOKEN } from "./codeSearch.js";
import { isCodeFile, languageName, languageOf } from "./fileTypes.js";
import { pathsCover, storedKeyCode } from "./modelEdits.js";
import { isObj, withRealpathMemo } from "./util.js";
import { KEY_CODE_RULES, type KeyCodeCheck, type KeyCodeEntry, type KeyCodeHint, type KeyCodeResponse, type LanguageCount } from "../shared/types.js";

/** The most hints given. */
export const KEY_CODE_HINTS_MAX = 5;
/** A file's name is "used" when it appears as a whole word in at least this many other files of the element. */
export const KEY_CODE_USED_MIN = 3;
/** The most files of an element counted by language. */
export const LANGUAGE_FILES_MAX = 2_000;

/** What the checks need of an element. */
export interface KeyCodeElement {
  codePaths: readonly string[];
  keyCode: readonly KeyCodeEntry[];
}

/** The stored key code of an element, read defensively (`storedKeyCode`: a hand-edited file cannot break the checks). */
export function keyCodeEntriesOf(el: Parameters<typeof storedKeyCode>[0]): KeyCodeEntry[] {
  return storedKeyCode(el);
}

const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
const count = (n: number): string => n.toLocaleString("en-US");
const isBinary = (text: string): boolean => text.slice(0, BINARY_PROBE).includes("\u0000");

// ------------------------------------------------------------------ the checks

/** The line (1-based) each offset is on, by binary search over the line starts. */
function lineStarts(text: string): number[] {
  const starts = [0];
  for (let i = text.indexOf("\n"); i !== -1; i = text.indexOf("\n", i + 1)) starts.push(i + 1);
  return starts;
}
function lineAt(starts: readonly number[], at: number): number {
  let lo = 0;
  let hi = starts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if ((starts[mid] ?? 0) <= at) lo = mid;
    else hi = mid - 1;
  }
  return lo + 1;
}

/** A name's parts: split on ".", "::" and "#". */
export const partsOf = (name: string): string[] => name.split(/\.|::|#/).filter((p) => p !== "");

/** One part of a name as a whole token, letter case kept (not inside a longer token). BMO's proposals check with it too. */
export const wholePart = (part: string, flags = "u"): RegExp => new RegExp(`(?<!${TOKEN})${escapeRe(part)}(?!${TOKEN})`, flags);

/** The lines the last part of a name is on (ascending, no repeats), or null when some part is not a whole token of the text. */
export function occurrences(text: string, name: string): number[] | null {
  const parts = partsOf(name);
  const last = parts[parts.length - 1];
  if (last === undefined) return null;
  const whole = (p: string): RegExp => wholePart(p, "gu");
  for (const p of parts) if (!whole(p).test(text)) return null;
  const starts = lineStarts(text);
  const lines: number[] = [];
  for (const m of text.matchAll(whole(last))) {
    const line = lineAt(starts, m.index);
    if (lines[lines.length - 1] !== line) lines.push(line);
  }
  return lines;
}

/**
 * The definitions a name means, of the definitions of one file in text order: those named like its last part; for `A.b`, when
 * some of them are inside a definition named `A`, only those. One pass, whatever the file holds.
 */
export function definitionsNamed(all: readonly FoundDefinition[], name: string): FoundDefinition[] {
  const parts = partsOf(name);
  const last = parts.at(-1);
  const outer = parts.at(-2);
  const named: FoundDefinition[] = [];
  const inside: FoundDefinition[] = [];
  /** The last line of any definition named `outer` that starts no later than the one looked at. */
  let reach = 0;
  for (const d of all) {
    if (d.name === last) {
      named.push(d);
      if (d.line <= reach) inside.push(d);
    }
    if (d.name === outer) reach = Math.max(reach, d.end);
  }
  return inside.length ? inside : named;
}

/** The line of `lines` (ascending) nearest to `stored`, the earlier one on a tie; the first without a stored line. */
export function nearestLine(lines: readonly number[], stored: number | undefined): number | undefined {
  let best = lines[0];
  if (stored === undefined || best === undefined) return best;
  for (const l of lines) if (Math.abs(l - stored) < Math.abs(best - stored)) best = l;
  return best;
}

/** `text` for key code somebody proposes: nothing says that it was ever there. */
export const proposedText = (c: KeyCodeCheck): string =>
  c.status === "name-missing"
    ? `dp did not find "${c.entry.name}" in the file.`
    : c.status === "file-missing"
      ? "There is no such file."
      : c.status === "outside-paths"
        ? "The file is not under this element's code paths."
        : c.text;

/** One element whose key code is checked. `missingPaths`: its code paths that are missing or hidden (`dp check` says so already). */
export interface KeyCodeCheckInput {
  el: KeyCodeElement;
  missingPaths?: readonly string[];
}

/** How much a look at the key code of a whole model may read (`checkKeyCodes`). */
export interface KeyCodeBudget {
  ms: number;
  /** Bytes of text. */
  bytes: number;
  /** The clock in milliseconds (default `performance.now`); tests set it. */
  now?: () => number;
}

/** Each entry of the element checked against `source` (see the top of this file). */
export function checkKeyCode(source: CodeSource, gate: CodeGate, el: KeyCodeElement, opts: { missingPaths?: readonly string[] } = {}): KeyCodeCheck[] {
  return checkKeyCodes(source, gate, [{ el, ...opts }]).checks[0] ?? [];
}

/**
 * `checkKeyCode` for many elements, in their order: each distinct file is read, masked and parsed once, whichever elements
 * name it. Past the budget no further file is read: the entries that needed one are `not-checked`, and `cut` says so.
 */
export function checkKeyCodes(source: CodeSource, gate: CodeGate, els: readonly KeyCodeCheckInput[], budget?: KeyCodeBudget): { checks: KeyCodeCheck[][]; cut: boolean } {
  return withRealpathMemo(() => {
    const plans = els.map(({ el, missingPaths }) => el.keyCode.map((entry) => planEntry(source, gate, el, entry, missingPaths ?? [])));
    const wanted = new Map<string, Set<string>>();
    for (const p of plans.flat()) {
      if ("status" in p) continue;
      const names = wanted.get(p.rel);
      if (names) names.add(p.name);
      else wanted.set(p.rel, new Set([p.name]));
    }
    const looks = lookUp(source, gate, wanted, budget);
    let cut = false;
    const checks = plans.map((entries) =>
      entries.map((p) => {
        if ("status" in p) return p;
        const file = looks.get(p.rel);
        if (file === undefined) cut = true;
        return file === undefined ? notChecked(p.entry, "dp stopped before it got to this file") : settled(p.entry, p.name, file?.get(p.name) ?? null);
      }),
    );
    return { checks, cut };
  });
}

const notChecked = (entry: KeyCodeEntry, why: string): KeyCodeCheck => ({ entry, status: "not-checked", text: `Not checked: ${why}.` });

/** What an entry is without opening its file, or the file and the name to look for in it. */
function planEntry(source: CodeSource, gate: CodeGate, el: KeyCodeElement, entry: KeyCodeEntry, missingPaths: readonly string[]): KeyCodeCheck | { entry: KeyCodeEntry; rel: string; name: string } {
  const rel = cleanRel(entry.path);
  if (el.codePaths.length && !pathsCover(el.codePaths, rel ?? entry.path)) {
    return { entry, status: "outside-paths", text: "The file is not under this element's code paths any more.", rule: KEY_CODE_RULES.outsidePaths };
  }
  if (!source.hasRoot) return notChecked(entry, whyNoCode(source) ?? "there is no code folder");
  // Closed before missing: whether a closed code path is there must not change what its entries say.
  const closed = gate.closed(entry.path);
  if (closed !== null || rel === null) return notChecked(entry, closed ?? "it is outside the code folder");
  if (missingPaths.length && pathsCover(missingPaths, rel)) return notChecked(entry, "a code path of this element that holds the file is missing or hidden");
  if (source.kind(rel) !== "file") return { entry, status: "file-missing", text: "The file is not there any more.", rule: KEY_CODE_RULES.fileMissing };
  if (!gate.allows(rel)) return notChecked(entry, "dp does not open this file");
  if (entry.name === undefined || entry.name === "") return { entry, status: "ok", text: "The file is there." };
  return { entry, rel, name: entry.name };
}

/** Where a name is in a file: the lines it is on, and those it is defined on. */
interface NameAt {
  lines: number[];
  defined: number[];
}

/** Each wanted file, read once, with where its names are (null: the file cannot be read as text). A file the budget did not reach is not in the map. */
function lookUp(source: CodeSource, gate: CodeGate, wanted: ReadonlyMap<string, ReadonlySet<string>>, budget: KeyCodeBudget | undefined): Map<string, Map<string, NameAt> | null> {
  const out = new Map<string, Map<string, NameAt> | null>();
  const now = budget?.now ?? (() => performance.now());
  const end = budget ? now() + budget.ms : Infinity;
  for (const [rel, raw] of readFiles(source, [...wanted.keys()], budget?.bytes ?? Infinity)) {
    const text = raw === null || isBinary(raw) ? null : gate.mask(rel, raw);
    if (text === null) out.set(rel, null);
    else {
      const at = new Map<string, NameAt>();
      let definitions: FoundDefinition[] | undefined;
      for (const name of wanted.get(rel) ?? []) {
        const lines = occurrences(text, name) ?? [];
        if (lines.length) definitions ??= definitionsIn(rel, text);
        at.set(name, { lines, defined: lines.length ? definitionsNamed(definitions ?? [], name).map((d) => d.line) : [] });
      }
      out.set(rel, at);
    }
    if (budget && now() >= end) break;
  }
  return out;
}

/** What an entry with a name is, once its file was looked at; `at` is null when the file cannot be read as text. */
function settled(entry: KeyCodeEntry, name: string, at: NameAt | null): KeyCodeCheck {
  if (at === null) return notChecked(entry, "the file cannot be read as text");
  if (!at.lines.length) return { entry, status: "name-missing", text: `"${name}" is not in the file any more.`, rule: KEY_CODE_RULES.nameMissing };
  const isDef = at.defined.length > 0;
  const stored = entry.line;
  // `lines` is not empty, so there is a nearest one.
  const line = nearestLine(isDef ? at.defined : at.lines, stored) ?? 1;
  const def = isDef ? { def: true as const } : {};
  if (stored !== undefined && line !== stored) {
    const where = isDef ? "Defined at" : "Moved to";
    return { entry, status: "moved", line, ...def, text: `${where} line ${line} (pinned at line ${stored}).` };
  }
  // A pinned line that is still right reads "Found", a definition or not.
  return { entry, status: "ok", line, ...def, text: `${isDef && stored === undefined ? "Defined" : "Found"} at line ${line}.` };
}

// ------------------------------------------------------------------ the hints

/** A name as compared: lower case, every character that is not a letter or digit dropped. */
const squash = (s: string): string => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
const stemOf = (rel: string): string => {
  const base = rel.slice(rel.lastIndexOf("/") + 1);
  const dot = base.lastIndexOf(".");
  return dot > 0 ? base.slice(0, dot) : base;
};
/** A word: a run of token characters, or such runs joined by "-". */
const WORD = new RegExp(`${TOKEN}+(?:-${TOKEN}+)*`, "gu");

interface HintFile {
  rel: string;
  lines: number;
}

/** What cut the hints, in a fixed order. */
const CUT_WORDS = {
  list: `the code has more than ${count(FILES_MAX)} files, and only the first ${count(FILES_MAX)} were listed`,
  files: `hints read at most ${count(SEARCH_FILES_MAX)} files`,
  bytes: `hints read at most ${READ_MANY_MAX_BYTES / (1024 * 1024)} MB of text`,
  time: (ms: number) => `hints stopped at their time limit of ${ms / 1000} second${ms === 1000 ? "" : "s"}`,
};

/** Files dp suggests as the element's key code (see the top of this file); `cut` says when a cap cut the look. */
export function keyCodeHints(
  source: CodeSource,
  gate: CodeGate,
  el: KeyCodeElement & { name: string },
  opts: { now?: () => number; budgetMs?: number } = {},
): { hints: KeyCodeHint[]; cut: string | null } {
  return withRealpathMemo(() => hintsOf(source, gate, el, opts));
}

function hintsOf(source: CodeSource, gate: CodeGate, el: KeyCodeElement & { name: string }, opts: { now?: () => number; budgetMs?: number }): { hints: KeyCodeHint[]; cut: string | null } {
  if (!source.hasRoot || !el.codePaths.length) return { hints: [], cut: null };
  const now = opts.now ?? (() => performance.now());
  const budgetMs = opts.budgetMs ?? SEARCH_BUDGET_MS;
  const started = now();
  const listed = pathsOf(source, { id: "", paths: el.codePaths });
  const pinned = new Set(el.keyCode.map((k) => k.path));
  const files: HintFile[] = [];
  /** Files that look like an entry point, with why, in the path order they are read: no more than can be given. */
  const entries = new Map<string, string>();
  let looked = 0;
  /** Files whose text dp saw, a binary file included: not one the gate closes, one over the size limit or one that cannot be masked. */
  let seen = 0;
  const df = new Map<string, number>();
  const own = new Map<string, boolean>();
  // Words of the file stems only are counted, so memory follows the number of files, not the number of words. The stems of
  // every listed file, since a file read in one round may name one read in a later round; `pick` asks only of files read.
  const stems = new Set(listed.paths.map(stemOf));
  const got = readGated(source, gate, listed.paths, { elapsed: () => now() - started, budgetMs }, (rel, raw) => {
    if (raw === null) return;
    if (isBinary(raw)) {
      seen++;
      return;
    }
    const text = gate.mask(rel, raw);
    if (text === null) return;
    seen++;
    looked++;
    const why = entries.size < KEY_CODE_HINTS_MAX && !pinned.has(rel) ? entryPointIn(rel, text) : null;
    if (why !== null) entries.set(rel, why);
    const words = new Set<string>();
    for (const m of text.matchAll(WORD)) {
      const w = m[0];
      if (stems.has(w)) words.add(w);
      if (w.includes("-")) for (const part of w.split("-")) if (stems.has(part)) words.add(part);
    }
    for (const w of words) df.set(w, (df.get(w) ?? 0) + 1);
    own.set(rel, words.has(stemOf(rel)));
    let lines = 0;
    for (let i = text.indexOf("\n"); i !== -1; i = text.indexOf("\n", i + 1)) lines++;
    files.push({ rel, lines: text.endsWith("\n") || text === "" ? lines : lines + 1 });
  });
  const cuts: string[] = [];
  if (listed.cut) cuts.push(CUT_WORDS.list);
  if (got.cuts.has("files")) cuts.push(CUT_WORDS.files);
  if (got.cuts.has("bytes")) cuts.push(CUT_WORDS.bytes);
  if (got.cuts.has("time")) cuts.push(CUT_WORDS.time(budgetMs));
  return { hints: pick(el, files, pinned, entries, df, own, !cuts.length && seen === listed.paths.length), cut: cutText(looked, got.total, got.counted, cuts) };
}

/** What a cut look says (see `cutText` in codeSearch.ts): "of at least" when `counted` is false, "no file" when the time ran out before one was read. */
function cutText(looked: number, total: number, counted: boolean, cuts: readonly string[]): string | null {
  if (!cuts.length) return null;
  const said = cuts.join("; ");
  const head = looked === 0 && !counted ? "Hints looked at no file" : `Hints looked at ${count(looked)} of ${counted ? "" : "at least "}${count(total)} files`;
  return `${head}: ${said}.`;
}

/**
 * The hints from the files read: name, folder, entry point, used (more files first, then path), longest (the longest file that
 * is no test, not pinned and not named by an earlier signal); up to KEY_CODE_HINTS_MAX, each file once. `whole`: dp saw the text of every file.
 */
function pick(
  el: KeyCodeElement & { name: string },
  files: readonly HintFile[],
  pinned: ReadonlySet<string>,
  entries: ReadonlyMap<string, string>,
  df: ReadonlyMap<string, number>,
  own: ReadonlyMap<string, boolean>,
  whole: boolean,
): KeyCodeHint[] {
  const free = files.filter((f) => !pinned.has(f.rel)).sort((a, b) => cmp(a.rel, b.rel));
  const taken = new Set<string>();
  const hints: KeyCodeHint[] = [];
  const add = (path: string, signal: KeyCodeHint["signal"], why: string): void => {
    if (hints.length < KEY_CODE_HINTS_MAX && !taken.has(path)) {
      taken.add(path);
      hints.push({ path, signal, why });
    }
  };
  const elName = squash(el.name);
  if (elName) for (const f of free) if (squash(stemOf(f.rel)) === elName) add(f.rel, "name", "Named like this element.");
  const folders = el.codePaths.map((p) => cleanRel(p)).filter((p): p is string => p !== null && p !== "");
  for (const f of free) {
    const seg = folders
      .filter((p) => f.rel.startsWith(`${p.replace(/\/$/, "")}/`))
      .map((p) => p.replace(/\/$/, "").split("/").pop() ?? "")
      .find((s) => squash(s) !== "" && squash(s) === squash(stemOf(f.rel)));
    if (seg !== undefined) add(f.rel, "folder", `Named like its folder "${seg}".`);
  }
  for (const f of free) {
    const why = entries.get(f.rel);
    if (why !== undefined) add(f.rel, "entry", `It ${why}.`);
  }
  const used = free
    .map((f) => ({ f, n: (df.get(stemOf(f.rel)) ?? 0) - (own.get(f.rel) ? 1 : 0) }))
    .filter((u) => u.n >= KEY_CODE_USED_MIN)
    .sort((a, b) => b.n - a.n || cmp(a.f.rel, b.f.rel));
  for (const u of used) add(u.f.rel, "used", `Its name appears in ${u.n} other files of this element.`);
  let longest: HintFile | undefined;
  for (const f of free) if (!taken.has(f.rel) && !isTestFile(f.rel) && (!longest || f.lines > longest.lines)) longest = f;
  if (longest) add(longest.rel, "longest", longestWhy(longest, files, pinned, taken, whole));
  return hints;
}

/** Why `f` is the `longest` hint. Longer files that were passed over are named by why they were, so the reason stays true. */
function longestWhy(f: HintFile, files: readonly HintFile[], pinned: ReadonlySet<string>, taken: ReadonlySet<string>, whole: boolean): string {
  const longer = files.filter((x) => x.lines > f.lines);
  const over = [
    longer.some((x) => pinned.has(x.rel)) ? "pinned files" : "",
    longer.some((x) => !pinned.has(x.rel) && taken.has(x.rel)) ? "the other suggested files" : "",
    longer.some((x) => !pinned.has(x.rel) && !taken.has(x.rel) && isTestFile(x.rel)) ? "tests" : "",
  ].filter(Boolean);
  const but = over.length ? `, apart from ${over.length > 1 ? `${over.slice(0, -1).join(", ")} and ` : ""}${over[over.length - 1]}` : "";
  return `The longest file of this element${whole ? "" : " that was looked at"} (${count(f.lines)} lines)${but}.`;
}

// ------------------------------------------------------------------ the languages

interface Languages {
  languages: LanguageCount[];
  languagesCut: string | null;
}

/** The element's code files that dp may open, per language, told by their names: most files first, then by name. */
function languagesOf(source: CodeSource, gate: CodeGate, el: KeyCodeElement): Languages {
  if (!source.hasRoot || !el.codePaths.length) return { languages: [], languagesCut: null };
  const listed = pathsOf(source, { id: "", paths: el.codePaths }, LANGUAGE_FILES_MAX);
  const counts = new Map<string, number>();
  for (const rel of listed.paths) {
    const id = languageOf(rel);
    // As a search does: a name `cleanRel` would change is judged as another path, so it is not counted.
    if (id === null || !isCodeFile(rel) || cleanRel(rel) !== rel || !gate.allows(rel)) continue;
    const language = languageName(id);
    counts.set(language, (counts.get(language) ?? 0) + 1);
  }
  return {
    languages: [...counts].map(([language, files]) => ({ language, files })).sort((a, b) => b.files - a.files || cmp(a.language, b.language)),
    languagesCut: listed.cut ? `Counted in the first ${count(LANGUAGE_FILES_MAX)} files.` : null,
  };
}

// ------------------------------------------------------------------ the response

/**
 * `GET /api/code/key`: the entries checked, and the hints when `opts.hints` asks for them (none otherwise); with a `problem`
 * (the gate cannot be built) every entry is not-checked and there are no hints.
 */
export function keyCodeResponse(
  source: CodeSource,
  gate: CodeGate | { problem: string },
  owner: string,
  el: KeyCodeElement & { name: string },
  opts: { missingPaths?: readonly string[]; hints?: boolean; now?: () => number; budgetMs?: number } = {},
): KeyCodeResponse {
  if ("problem" in gate) {
    return { owner, entries: el.keyCode.map((entry) => ({ entry, status: "not-checked", text: `Not checked: ${gate.problem}` })), hints: [], hintsCut: null, languages: [], languagesCut: null };
  }
  return withRealpathMemo(() => {
    const { hints, cut } = opts.hints ? keyCodeHints(source, gate, el, opts) : { hints: [], cut: null };
    return { owner, entries: checkKeyCode(source, gate, el, opts), hints, hintsCut: cut, ...languagesOf(source, gate, el) };
  });
}

/**
 * A key code list for one line or table cell: each entry as "path" or "path: name (line N)", with the person's note in quotes,
 * joined by "; " (a cell turns line breaks into spaces). Text from the model, so each entry is checked before it is read.
 */
export function keyCodeListText(v: readonly unknown[]): string {
  return v
    .filter((e): e is KeyCodeEntry => isObj(e) && typeof e.path === "string")
    .map(
      (e) =>
        `${e.path}${typeof e.name === "string" && e.name ? `: ${e.name}` : ""}${typeof e.line === "number" ? ` (line ${e.line})` : ""}${typeof e.note === "string" && e.note ? ` "${e.note}"` : ""}`,
    )
    .join("; ");
}

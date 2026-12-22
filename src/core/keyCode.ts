/**
 * Key code checks and hints (Wave 5a, COD-15): an element's main files and the named things in them, checked against the code
 * shown, and files dp suggests. Core only: the caller gives the `CodeGate` (BMO's file gate, `src/assistant/fileGate.ts`).
 *
 * - `checkKeyCode`: one `KeyCodeCheck` per entry, in order. Each distinct file is read once per call, masked by the gate, and a
 *   name is looked for in the MASKED text, so a pinned secret value reads `name-missing`, never "found at line N". A closed
 *   file is `not-checked` and its text never says whether it exists.
 * - `keyCodeHints`: up to 5 files of the element (gate-allowed only), each with the first signal that applies: name, folder,
 *   used, longest. Bounded by the search caps (paths listed, files and bytes read, the time budget), and read in rounds as a
 *   search is (`readGated`); a cut look says how many files it looked at of how many ("of at least" when the time ran out
 *   before every file was counted).
 * - `keyCodeResponse`: the checks, and the hints only when asked (`hints`), in the shape of `GET /api/code/key`: the hints read
 *   the element's code up to the search caps, so they are never made just because the element was opened.
 * - `keyCodeListText`: a key code list in words, for `dp diff`'s table and the coding plan.
 *
 * Each runs in `withRealpathMemo`, so the real paths the listing and the gate ask for are asked of the disk once per call.
 */

import { cleanRel, FILES_MAX, READ_MANY_MAX_BYTES, readFiles, type CodeGate, type CodeSource } from "./codeFiles.js";
import { BINARY_PROBE, pathsOf, readGated, SEARCH_BUDGET_MS, SEARCH_FILES_MAX, TOKEN } from "./codeSearch.js";
import { pathsCover, storedKeyCode } from "./modelEdits.js";
import { isObj, withRealpathMemo } from "./util.js";
import { KEY_CODE_RULES, type KeyCodeCheck, type KeyCodeEntry, type KeyCodeHint, type KeyCodeResponse } from "../shared/types.js";

/** The most hints given. */
export const KEY_CODE_HINTS_MAX = 5;
/** A file's name is "used" when it appears as a whole word in at least this many other files of the element. */
export const KEY_CODE_USED_MIN = 3;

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
function occurrences(text: string, name: string): number[] | null {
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

/** Each entry of the element checked against `source` (see the top of this file). `missingPaths`: its code paths that are missing or hidden (`dp check` says so already). */
export function checkKeyCode(source: CodeSource, gate: CodeGate, el: KeyCodeElement, opts: { missingPaths?: readonly string[] } = {}): KeyCodeCheck[] {
  return withRealpathMemo(() => checkEntries(source, gate, el, opts));
}

function checkEntries(source: CodeSource, gate: CodeGate, el: KeyCodeElement, opts: { missingPaths?: readonly string[] }): KeyCodeCheck[] {
  const missingPaths = opts.missingPaths ?? [];
  const out: (KeyCodeCheck | null)[] = [];
  const toRead = new Set<string>();
  const entryRel: (string | null)[] = [];
  const notChecked = (entry: KeyCodeEntry, why: string): KeyCodeCheck => ({ entry, status: "not-checked", text: `Not checked: ${why}.` });
  for (const entry of el.keyCode) {
    const rel = cleanRel(entry.path);
    entryRel.push(null);
    if (el.codePaths.length && !pathsCover(el.codePaths, rel ?? entry.path)) {
      out.push({ entry, status: "outside-paths", text: "The file is not under this element's code paths any more.", rule: KEY_CODE_RULES.outsidePaths });
      continue;
    }
    if (!source.hasRoot) {
      out.push(notChecked(entry, "there is no code folder"));
      continue;
    }
    // Closed before missing: whether a closed code path is there must not change what its entries say.
    const closed = gate.closed(entry.path);
    if (closed !== null || rel === null) {
      out.push(notChecked(entry, closed ?? "it is outside the code folder"));
      continue;
    }
    if (missingPaths.length && pathsCover(missingPaths, rel)) {
      out.push(notChecked(entry, "a code path of this element that holds the file is missing or hidden"));
      continue;
    }
    if (source.kind(rel) !== "file") {
      out.push({ entry, status: "file-missing", text: "The file is not there any more.", rule: KEY_CODE_RULES.fileMissing });
      continue;
    }
    if (!gate.allows(rel)) {
      out.push(notChecked(entry, "dp does not open this file"));
      continue;
    }
    if (entry.name === undefined || entry.name === "") {
      out.push({ entry, status: "ok", text: "The file is there." });
      continue;
    }
    out.push(null); // decided below, once the text is read
    entryRel[entryRel.length - 1] = rel;
    toRead.add(rel);
  }
  // One read of each distinct file, masked once.
  const masked = new Map<string, string | null>();
  for (const [rel, raw] of readFiles(source, [...toRead])) masked.set(rel, raw === null || isBinary(raw) ? null : gate.mask(rel, raw));
  const found = new Map<string, number[] | null>();
  return el.keyCode.map((entry, i) => {
    const done = out[i];
    if (done) return done;
    const rel = entryRel[i];
    const name = entry.name;
    if (rel === null || rel === undefined || name === undefined) return notChecked(entry, "the file cannot be read as text");
    const text = masked.get(rel);
    if (text === null || text === undefined) return notChecked(entry, "the file cannot be read as text");
    const key = `${rel}\u0000${name}`;
    if (!found.has(key)) found.set(key, occurrences(text, name));
    const lines = found.get(key);
    if (!lines?.length) return { entry, status: "name-missing", text: `"${name}" is not in the file any more.`, rule: KEY_CODE_RULES.nameMissing };
    const stored = entry.line;
    if (stored === undefined) return { entry, status: "ok", line: lines[0], text: `Found at line ${lines[0]}.` };
    if (lines.includes(stored)) return { entry, status: "ok", line: stored, text: `Found at line ${stored}.` };
    let nearest = lines[0] ?? stored;
    for (const l of lines) if (Math.abs(l - stored) < Math.abs(nearest - stored)) nearest = l;
    return { entry, status: "moved", line: nearest, text: `Moved to line ${nearest} (pinned at line ${stored}).` };
  });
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
  let looked = 0;
  const df = new Map<string, number>();
  const own = new Map<string, boolean>();
  // Words of the file stems only are counted, so memory follows the number of files, not the number of words. The stems of
  // every listed file, since a file read in one round may name one read in a later round; `pick` asks only of files read.
  const stems = new Set(listed.paths.map(stemOf));
  const got = readGated(source, gate, listed.paths, { elapsed: () => now() - started, budgetMs }, (rel, raw) => {
    if (raw === null || isBinary(raw)) return;
    const text = gate.mask(rel, raw);
    if (text === null) return;
    looked++;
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
  return { hints: pick(el, files, pinned, df, own), cut: cutText(looked, got.total, got.counted, cuts) };
}

/** What a cut look says (see `cutText` in codeSearch.ts): "of at least" when `counted` is false, "no file" when the time ran out before one was read. */
function cutText(looked: number, total: number, counted: boolean, cuts: readonly string[]): string | null {
  if (!cuts.length) return null;
  const said = cuts.join("; ");
  const head = looked === 0 && !counted ? "Hints looked at no file" : `Hints looked at ${count(looked)} of ${counted ? "" : "at least "}${count(total)} files`;
  return `${head}: ${said}.`;
}

/** The hints from the files read: name, folder, used (more files first, then path), longest (the longest file no earlier signal named); up to KEY_CODE_HINTS_MAX, each file once. */
function pick(el: KeyCodeElement & { name: string }, files: readonly HintFile[], pinned: ReadonlySet<string>, df: ReadonlyMap<string, number>, own: ReadonlyMap<string, boolean>): KeyCodeHint[] {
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
  const used = free
    .map((f) => ({ f, n: (df.get(stemOf(f.rel)) ?? 0) - (own.get(f.rel) ? 1 : 0) }))
    .filter((u) => u.n >= KEY_CODE_USED_MIN)
    .sort((a, b) => b.n - a.n || cmp(a.f.rel, b.f.rel));
  for (const u of used) add(u.f.rel, "used", `Its name appears in ${u.n} other files of this element.`);
  let longest: HintFile | undefined;
  for (const f of free) if (!taken.has(f.rel) && (!longest || f.lines > longest.lines)) longest = f;
  if (longest) add(longest.rel, "longest", `The longest file of this element (${count(longest.lines)} lines).`);
  return hints;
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
    return { owner, entries: checkKeyCode(source, gate, el, opts), hints, hintsCut: cut, languages: [], languagesCut: null };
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

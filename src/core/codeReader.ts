/**
 * The pattern reader (Wave 5b, COD-06): the imports and the definitions of a code file, found by the patterns of its language
 * pack (codePatterns.ts). One engine for every language: nothing here knows one. It is approximate by design ("Found by
 * pattern"): no parser, no tokenizer, and what a pattern cannot see is not found.
 *
 * How a file is read:
 * - the text is masked first (codeMask.ts), so comments and strings are never read as code;
 * - a pattern runs only at an anchor: where a line starts, or behind one of the pack's separators, blanks skipped. A line
 *   longer than LINE_MAX characters (generated code) has none. Only a call that imports is looked for everywhere in a line;
 * - brackets are jumped, not joined into one line: a pattern stops before an opening bracket and goes on at its partner, so
 *   what is inside keeps its own anchors. An opening bracket with no partner ends the attempt;
 * - behind what was found the reading goes on, so no text is read twice.
 *
 * Every step is linear in the text whatever it holds, because the code is not trusted. What a string holds is taken from the
 * original text; lines are counted there too, so a joined line keeps its own number.
 */

import { bracketPairs, isNameCode, maskCode, STRING_CHAR } from "./codeMask.js";
import type { DefinitionKind, ImportPattern, LanguagePack } from "./codePatterns.js";
import { languageName, languageOf, packOf } from "./fileTypes.js";

/** A line longer than this is not read: it is generated code, not something a person looks at. */
export const LINE_MAX = 2000;
/** At most this many imports of a file are given. */
export const IMPORTS_MAX = 2000;
/** A longer imported text is no import. */
export const IMPORT_CHARS_MAX = 200;
/** Lists inside a list of names: what is deeper is not read. */
export const LIST_DEPTH_MAX = 5;
/** At most this many words and marks before a definition are skipped. */
const MODIFIERS_MAX = 8;

const LF = 10;
const SPACE = 32;
const COMMA = 44;
const DOT = 46;
const LESS = 60;
const MASKED = STRING_CHAR.charCodeAt(0);

export interface FoundDefinition {
  name: string;
  kind: DefinitionKind;
  /** The line its name is on (from 1), and the last line of its range: the line before the next definition at the same or a smaller indent, or the last line of the file. */
  line: number;
  end: number;
}

export interface FoundImport {
  /** The line the text is on (for a name of a list: that name). */
  line: number;
  /** What is imported, as the file has it, without quotes; a name of a list with the common start in front. */
  spec: string;
  /** The entry of the pack's `resolve` that says where it leads. */
  rule: string;
}

/** The imports of a file in the order of the text (`cut`: there were more than IMPORTS_MAX), or why they could not be read, in words. */
export type ImportsRead = { imports: FoundImport[]; cut: boolean } | { notRead: string };

// ------------------------------------------------------------------ a pack, ready to run

interface ReadyImport {
  start: RegExp;
  afterBracket: RegExp | null;
  indented: boolean | undefined;
  /** The pattern of a name; null when the text is a string. */
  name: RegExp | null;
  rule: string;
  separator: string;
  wildcards: readonly string[];
}

interface ReadyDefinition {
  kind: DefinitionKind;
  start: RegExp;
  afterBracket: RegExp | null;
  indented: boolean | undefined;
}

/** A pack's patterns as the engine runs them: sticky, so each is tried at one place; a call's start is global, so it is searched for. */
interface ReadyPack {
  /** 1 for the code of a separator. */
  separators: Uint8Array;
  statements: ReadyImport[];
  calls: ReadyImport[];
  modifier: RegExp | null;
  notNames: ReadonlySet<string>;
  definitions: ReadyDefinition[];
  entryPoints: { pattern: RegExp; reason: string }[];
}

const sticky = (re: RegExp): RegExp => new RegExp(re.source, "y");
const maybeSticky = (re: RegExp | undefined): RegExp | null => (re ? sticky(re) : null);

function readyPack(pack: LanguagePack): ReadyPack {
  const separators = new Uint8Array(128);
  for (const c of pack.separators ?? "") separators[c.charCodeAt(0)] = 1;
  const readyImport = (p: ImportPattern): ReadyImport => ({
    start: p.anywhere ? new RegExp(p.start.source, "g") : sticky(p.start),
    afterBracket: maybeSticky(p.afterBracket),
    indented: p.indented,
    name: p.reads === "string" ? null : sticky(p.reads),
    rule: p.rule,
    separator: pack.resolve?.[p.rule]?.separator ?? "",
    wildcards: pack.resolve?.[p.rule]?.wildcards ?? [],
  });
  const imports = pack.imports ?? [];
  return {
    separators,
    statements: imports.filter((p) => !p.anywhere).map(readyImport),
    calls: imports.filter((p) => p.anywhere).map(readyImport),
    modifier: maybeSticky(pack.definitions?.modifier),
    notNames: new Set(pack.definitions?.notNames),
    definitions: (pack.definitions?.patterns ?? []).map((p) => ({ kind: p.kind, start: sticky(p.start), afterBracket: maybeSticky(p.afterBracket), indented: p.indented })),
    entryPoints: (pack.entryPoints ?? []).map((p) => ({ pattern: sticky(p.pattern), reason: p.reason })),
  };
}

const ready = new WeakMap<LanguagePack, ReadyPack>();

function readyOf(pack: LanguagePack): ReadyPack {
  let r = ready.get(pack);
  if (!r) ready.set(pack, (r = readyPack(pack)));
  return r;
}

// ------------------------------------------------------------------ the masked text

/** A file's text with what the patterns need of it. */
interface Code {
  /** As written. */
  raw: string;
  /** Masked: the same length. */
  text: string;
  /** The offset of the bracket that closes the one at `at`; 0 when there is none, or no opening bracket. */
  partner(at: number): number;
}

/** Null when the pack does not say how to mask, or the text was given up. */
function codeOf(pack: LanguagePack, raw: string): Code | null {
  const masked = pack.mask ? maskCode(pack.mask, raw) : null;
  if (!masked) return null;
  const { text } = masked;
  let pairs: Int32Array | null = null; // made when the first bracket is jumped: many files need none
  return { raw, text, partner: (at) => (pairs ??= bracketPairs(text))[at] ?? 0 };
}

/** The match of a sticky pattern at `at`. */
function matchAt(re: RegExp, text: string, at: number): RegExpExecArray | null {
  re.lastIndex = at;
  return re.exec(text);
}

const isOpening = (c: number): boolean => c === 40 || c === 91 || c === 123; // ( [ {
/** What ends a statement that no bracket holds. */
const endsStatement = (c: number): boolean => c === LF || c === 59 || c === 41 || c === 93 || c === 125; // ; ) ] }
/** An operator that adds to a string. */
const addsTo = (c: number): boolean => c === 43 || c === DOT || c === 37; // + . %

function skipSpaces(text: string, at: number): number {
  let i = at;
  while (text.charCodeAt(i) === SPACE) i++;
  return i;
}

function lineEnd(text: string, at: number): number {
  const end = text.indexOf("\n", at);
  return end < 0 ? text.length : end;
}

/** The line (from 1) of offsets of the original text, asked for in ascending order. */
function lineCounter(raw: string): (at: number) => number {
  let line = 1;
  let next = raw.indexOf("\n");
  return (at) => {
    for (; next >= 0 && next < at; next = raw.indexOf("\n", next + 1)) line++;
    return line;
  };
}

interface Anchor {
  at: number;
  /** How many characters of its line are before it. */
  column: number;
  /** Nothing but blanks is before it on its line. */
  startsLine: boolean;
}

/** Whether an anchor has the indent a pattern asks for (`indented` of the format). */
const atIndent = (indented: boolean | undefined, anchor: Anchor): boolean => indented === undefined || (anchor.startsLine && anchor.column > 0 === indented);

/** Calls `read` at each anchor of the text, in order. `read` gives where the reading goes on, or 0 when it found nothing. */
function eachAnchor(text: string, separators: Uint8Array, read: (anchor: Anchor) => number): void {
  const n = text.length;
  for (let line = 0; line < n;) {
    let end = lineEnd(text, line);
    let startsLine = true;
    for (let i = line; end - line <= LINE_MAX;) {
      const at = skipSpaces(text, i);
      if (at >= end) break;
      const next = read({ at, column: at - line, startsLine });
      startsLine = false;
      i = Math.max(at, next);
      if (i > end) {
        // What was found ends on a later line: the reading goes on there, at its start when only blanks of it were read.
        line = text.lastIndexOf("\n", i - 1) + 1;
        end = lineEnd(text, i);
        startsLine = skipSpaces(text, line) >= i;
        if (startsLine) continue;
      }
      while (i < end && separators[text.charCodeAt(i)] !== 1) i++;
      if (i >= end) break;
      i++;
    }
    line = end + 1;
  }
}

// ------------------------------------------------------------------ imports

interface ImportAt {
  at: number;
  spec: string;
  rule: string;
}

/** The content of the string whose opening mark is at `at`, as [start, end); null when there is none, or it is empty, holds code or is added to. */
function stringAt(text: string, at: number): [number, number] | null {
  const from = at + 1;
  let to = from;
  while (text.charCodeAt(to) === MASKED) to++;
  if (to === from || text[to] !== text[at]) return null;
  return addsTo(text.charCodeAt(skipSpaces(text, to + 1))) ? null : [from, to];
}

/** Reads the string at `at`, or every string of the bracket that opens there. */
function readStrings(code: Code, p: ReadyImport, at: number, out: ImportAt[]): number {
  const { raw, text } = code;
  if (!isOpening(text.charCodeAt(at))) {
    const s = stringAt(text, at);
    if (!s) return 0;
    out.push({ at, spec: raw.slice(...s), rule: p.rule });
    return s[1] + 1;
  }
  const close = code.partner(at);
  if (!close) return 0;
  for (let i = at + 1; i < close; i++) {
    // The mark is the character before the content.
    if (text.charCodeAt(i) !== MASKED) continue;
    const s = stringAt(text, i - 1);
    if (s) out.push({ at: i - 1, spec: raw.slice(...s), rule: p.rule });
    while (i < close && text.charCodeAt(i) === MASKED) i++;
  }
  return close + 1;
}

/** A list of names being read: the start they share, and where its bracket closes (0: no bracket, it ends with the statement). */
interface NameList {
  start: string;
  close: number;
}

/**
 * Reads the name at `at`, or a list of names: see `ImportPattern`. A list without a bracket ends at a line end that no comma
 * comes before, at a `;` or at a closing bracket. The first name must be there: what is read is then an import, and the
 * reading goes on behind it whatever else the list holds, so no text is read twice.
 */
function readNames(code: Code, p: ReadyImport, name: RegExp, base: string, at: number, out: ImportAt[]): number {
  const { text } = code;
  /** Whether a start is an import of its own: one that ends in the separator is not. */
  const whole = (start: string): boolean => start !== "" && !start.endsWith(p.separator);
  let i = skipSpaces(text, at);
  const lists: NameList[] = [{ start: base, close: code.partner(i) }];
  if (isOpening(text.charCodeAt(i))) {
    if (!code.partner(i)) return 0;
    i++;
  }
  let first = true;
  let named = false; // whether the name at this place of the list was read: up to the next comma, the rest is dropped
  for (let list = lists[0]; list; list = lists[lists.length - 1]) {
    const { start, close } = list;
    const ends = (k: number): boolean => (close ? k >= close : k >= text.length || endsStatement(text.charCodeAt(k)));
    if (!named) {
      // In a bracket, and behind a comma, the name may be on a later line.
      while (text.charCodeAt(i) === SPACE || ((close || !first) && text.charCodeAt(i) === LF)) i++;
      const found = ends(i) ? undefined : matchAt(name, text, i)?.[0];
      if (first && !found) return 0;
      first = false;
      named = true;
      if (found) {
        const spec = whole(start) ? start + p.separator + found : start + found;
        const behind = i + found.length;
        const inner = code.partner(behind);
        if (!inner && isOpening(text.charCodeAt(behind))) return behind;
        if (inner && lists.length < LIST_DEPTH_MAX) {
          lists.push({ start: spec, close: inner });
          named = false;
          i = behind + 1;
          continue;
        }
        if (!inner && !(whole(start) && p.wildcards.includes(found))) out.push({ at: i, spec, rule: p.rule });
        i = behind;
      }
    }
    for (; !ends(i) && text.charCodeAt(i) !== COMMA; i++) if (isOpening(text.charCodeAt(i))) i = Math.max(i, code.partner(i));
    if (!ends(i)) {
      named = false;
      i++;
    } else {
      lists.pop();
      if (close) i = Math.max(i, close) + 1;
    }
  }
  return i;
}

/** Reads the import that `p` finds at `at`; gives where the reading goes on, or 0. */
function readImport(code: Code, p: ReadyImport, at: number, out: ImportAt[]): number {
  const { text } = code;
  const m = matchAt(p.start, text, at);
  if (!m) return 0;
  let i = at + m[0].length;
  if (p.afterBracket) {
    const close = code.partner(i);
    const after = close ? matchAt(p.afterBracket, text, close) : null;
    if (!after) return 0;
    i = close + after[0].length;
  }
  if (!p.name) return readStrings(code, p, i, out);
  const base = (m.groups?.base ?? "").replaceAll(" ", "");
  const names: ImportAt[] = [];
  const next = readNames(code, p, p.name, base, i, names);
  if (!next) return 0;
  if (base && !base.endsWith(p.separator)) out.push({ at, spec: base, rule: p.rule });
  for (const x of names) out.push(x);
  return next;
}

/** Whether what starts at `at` is the end of a longer name, or a member (three dots before it spread it, they do not name it). */
function isPartOfName(text: string, at: number): boolean {
  const c = at > 0 ? text.charCodeAt(at - 1) : 0;
  return isNameCode(c) || (c === DOT && text.charCodeAt(at - 2) !== DOT);
}

/** The imports of `p`, a call, wherever they stand in a line. */
function readCalls(code: Code, p: ReadyImport, out: ImportAt[]): void {
  const { text } = code;
  let line = 0;
  let end = lineEnd(text, 0);
  p.start.lastIndex = 0;
  for (let m = p.start.exec(text); m && out.length <= IMPORTS_MAX; m = p.start.exec(text)) {
    if (m.index > end) {
      line = text.lastIndexOf("\n", m.index) + 1;
      end = lineEnd(text, m.index);
    }
    const behind = m.index + m[0].length;
    if (end - line > LINE_MAX) p.start.lastIndex = end;
    else if (!isPartOfName(text, m.index)) p.start.lastIndex = Math.max(behind, readStrings(code, p, behind, out));
  }
}

/** The imports of a text by the patterns of `pack`; null when the text was given up. */
export function readImports(pack: LanguagePack, raw: string): Extract<ImportsRead, { imports: unknown }> | null {
  const code = codeOf(pack, raw);
  if (!code) return null;
  const { separators, statements, calls } = readyOf(pack);
  const found: ImportAt[] = [];
  if (statements.length) {
    eachAnchor(code.text, separators, (anchor) => {
      if (found.length > IMPORTS_MAX) return 0;
      for (const p of statements) {
        const next = atIndent(p.indented, anchor) ? readImport(code, p, anchor.at, found) : 0;
        if (next) return next;
      }
      return 0;
    });
  }
  for (const p of calls) {
    const called: ImportAt[] = [];
    readCalls(code, p, called);
    for (const x of called) found.push(x);
  }
  found.sort((a, b) => a.at - b.at);
  const lineOf = lineCounter(raw);
  const kept = found.filter((x) => x.spec.length <= IMPORT_CHARS_MAX).slice(0, IMPORTS_MAX);
  return { imports: kept.map((x) => ({ line: lineOf(x.at), spec: x.spec, rule: x.rule })), cut: found.length > IMPORTS_MAX };
}

/** The imports of a file (see `ImportsRead`); its language is told by its name. */
export function importsIn(path: string, text: string): ImportsRead {
  const pack = packOf(path);
  if (pack?.imports) return readImports(pack, text) ?? { notRead: "it has too many quotes that never close" };
  const language = languageOf(path);
  return { notRead: `dp has no import patterns for ${language ? languageName(language) : "this kind of file"}` };
}

// ------------------------------------------------------------------ definitions

/** Whether the character at `at` can be the first of what stands behind a modifier: a name, another modifier, or a mark of the definition. */
function startsDefinition(text: string, at: number): boolean {
  const c = text.charCodeAt(at);
  // A `<` right behind the word makes the word itself a name with type parameters.
  if (c === LESS) return text.charCodeAt(at - 1) === SPACE;
  return (isNameCode(c) && !(c >= 48 && c <= 57)) || c === 35 || c === 42 || c === 64 || c === 91 || c === 96 || c === 126; // # * @ [ ` ~
}

/** Skips the words and marks that may stand before a definition; gives where the definition itself starts. */
function skipModifiers(code: Code, modifier: RegExp, at: number): number {
  const { text } = code;
  let from = at;
  for (let k = 0; k < MODIFIERS_MAX; k++) {
    const m = matchAt(modifier, text, from);
    if (!m) break;
    let behind = from + m[0].length;
    if (isOpening(text.charCodeAt(behind))) {
      const close = code.partner(behind);
      if (!close) break;
      behind = close + 1;
    }
    const next = skipSpaces(text, behind);
    if (next === from || !startsDefinition(text, next)) break;
    from = next;
  }
  return from;
}

/** Where a match that starts at `at` has its name. Only the line of it matters, so it is looked for (which doubles the work) only in a match over several lines. */
function nameAt(re: RegExp, m: RegExpExecArray, text: string, at: number): number {
  if (!m[0].includes("\n")) return at;
  return matchAt(new RegExp(re.source, "dy"), text, at)?.indices?.groups?.name?.[0] ?? at;
}

/** The definitions of a text by the patterns of `pack`, in the order of the text; none when it could not be read. */
export function readDefinitions(pack: LanguagePack, raw: string): FoundDefinition[] {
  const code = pack.definitions ? codeOf(pack, raw) : null;
  if (!code) return [];
  const { text } = code;
  const { separators, modifier, notNames, definitions } = readyOf(pack);
  const found: { at: number; column: number; name: string; kind: DefinitionKind }[] = [];
  eachAnchor(text, separators, (anchor) => {
    const from = modifier ? skipModifiers(code, modifier, anchor.at) : anchor.at;
    for (const p of definitions) {
      const m = atIndent(p.indented, anchor) ? matchAt(p.start, text, from) : null;
      if (!m) continue;
      let name = m.groups?.name;
      let at = nameAt(p.start, m, text, from);
      let behind = from + m[0].length;
      if (p.afterBracket) {
        const close = code.partner(behind);
        const after = close ? matchAt(p.afterBracket, text, close) : null;
        if (!after) continue;
        if (!name) {
          name = after.groups?.name;
          at = nameAt(p.afterBracket, after, text, close);
        }
        behind = close + after[0].length;
      }
      if (!name || notNames.has(name)) continue;
      found.push({ at, column: anchor.column, name, kind: p.kind });
      return behind;
    }
    return 0;
  });
  return withRanges(raw, found);
}

/** Gives each definition its lines (see `FoundDefinition`), and makes a function that is directly inside a class a method. */
function withRanges(raw: string, found: readonly { at: number; column: number; name: string; kind: DefinitionKind }[]): FoundDefinition[] {
  const lineOf = lineCounter(raw);
  const out: FoundDefinition[] = [];
  /** The definitions the next one may still be inside of, outermost first. */
  const open: { def: FoundDefinition; column: number }[] = [];
  /** Ends the ranges of those a definition at this column is not inside of; gives the one it is directly inside of. */
  const closeTo = (column: number, end: number): FoundDefinition | undefined => {
    let last = open[open.length - 1];
    for (; last && last.column >= column; last = open[open.length - 1]) {
      last.def.end = Math.max(last.def.line, end);
      open.pop();
    }
    return last?.def;
  };
  for (const { at, column, name, kind } of found) {
    const line = lineOf(at);
    const parent = closeTo(column, line - 1);
    const def: FoundDefinition = { name, kind: kind === "function" && parent?.kind === "class" ? "method" : kind, line, end: line };
    out.push(def);
    open.push({ def, column });
  }
  closeTo(0, lineOf(raw.length));
  return out;
}

/** The definitions of a file (see `readDefinitions`); its language is told by its name. */
export function definitionsIn(path: string, text: string): FoundDefinition[] {
  const pack = packOf(path);
  return pack ? readDefinitions(pack, text) : [];
}

// ------------------------------------------------------------------ hints

/** Why a file looks like an entry point ("has a main method"), or null: a hint for a person, never a fact. */
export function entryPointIn(path: string, text: string): string | null {
  const pack = packOf(path);
  const code = pack?.entryPoints?.length ? codeOf(pack, text) : null;
  if (!pack || !code) return null;
  const { separators, entryPoints } = readyOf(pack);
  let best = entryPoints.length;
  eachAnchor(code.text, separators, ({ at }) => {
    for (const [i, p] of entryPoints.entries()) if (i < best && matchAt(p.pattern, code.text, at)) best = i;
    return 0;
  });
  return entryPoints[best]?.reason ?? null;
}

/** Whether a file looks like a test by its folder or its name: a hint for a person, never a fact. */
export function isTestFile(path: string): boolean {
  const pack = packOf(path);
  if (!pack) return false;
  const slash = path.lastIndexOf("/");
  const folders = `/${path.slice(0, slash + 1)}`;
  if (pack.testFolders?.some((f) => folders.includes(`/${f}/`))) return true;
  const file = path.slice(slash + 1);
  const name = file.slice(0, file.lastIndexOf("."));
  return pack.testFiles?.some((pattern) => matchesStar(pattern, name)) ?? false;
}

/** Whether `name` is `pattern`, whose one `*` stands for any text. */
function matchesStar(pattern: string, name: string): boolean {
  const star = pattern.indexOf("*");
  if (star < 0) return pattern === name;
  const before = pattern.slice(0, star);
  const after = pattern.slice(star + 1);
  return name.length >= before.length + after.length && name.startsWith(before) && name.endsWith(after);
}

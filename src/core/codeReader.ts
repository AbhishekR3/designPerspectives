/**
 * The pattern reader (Wave 5b, COD-06): the imports and the definitions of a code file, found by the patterns of its language
 * pack (codePatterns.ts). One engine for every language: nothing here knows one. It is approximate by design ("Found by
 * pattern"): no parser, no tokenizer, and what a pattern cannot see is not found.
 *
 * How a file is read:
 * - the text is masked first (codeMask.ts), so comments and strings are never read as code;
 * - a pattern runs only at an anchor: where a line starts, or behind one of the pack's separators, blanks skipped. A line
 *   longer than LINE_MAX characters (generated code) has none, and one that only joining made so long has the first alone.
 *   Only a call that imports is looked for everywhere in a line;
 * - brackets are jumped, not joined into one line: a pattern stops before an opening bracket and goes on at its partner, so
 *   what is inside keeps its own anchors. An opening bracket with no partner ends the attempt;
 * - behind what was found the reading goes on, so no text is read twice.
 *
 * Every step is linear in the text whatever it holds, because the code is not trusted. What a string holds is taken from the
 * original text; lines are counted there too, so a joined line keeps its own number.
 */

import { bracketPairs, firstLineStart, isNameCode, maskCode, STRING_CHAR, type MaskedCode } from "./codeMask.js";
import type { DefinitionKind, DefinitionPattern, ImportPattern, LanguagePack } from "./codePatterns.js";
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
const SEMICOLON = 59;
const LESS = 60;
const EQUALS = 61;
const GREATER = 62;
const CURLY = 123;
const MASKED = STRING_CHAR.charCodeAt(0);

export interface FoundDefinition {
  name: string;
  kind: DefinitionKind;
  /** The line its name is on (from 1), and the last line of its body (see `withRanges`). */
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

/**
 * The imports of a file in the order of the text, or why they could not be read, in words. `cut`: it may have more, because
 * there were more than IMPORTS_MAX, or because it has code on a line longer than LINE_MAX, which is not read.
 */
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
  kind: DefinitionPattern["kind"];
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
  closing: RegExp | null;
  goesOn: RegExp | null;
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
    closing: maybeSticky(pack.definitions?.closing),
    goesOn: maybeSticky(pack.definitions?.goesOn),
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
  /** Its strings over several lines (see `MaskedCode`). */
  strings: MaskedCode["strings"];
  /** The offset of the bracket that closes the one at `at`; 0 when there is none, or no opening bracket. */
  partner(at: number): number;
}

/** Null when the pack does not say how to mask, or the text was given up. */
function codeOf(pack: LanguagePack, raw: string): Code | null {
  const masked = pack.mask ? maskCode(pack.mask, raw) : null;
  if (!masked) return null;
  const { text, strings } = masked;
  let pairs: Int32Array | null = null; // made when the first bracket is jumped: many files need none
  return { raw, text, strings, partner: (at) => (pairs ??= bracketPairs(text))[at] ?? 0 };
}

/** The match of a sticky pattern at `at`. */
function matchAt(re: RegExp, text: string, at: number): RegExpExecArray | null {
  re.lastIndex = at;
  return re.exec(text);
}

const isOpening = (c: number): boolean => c === 40 || c === 91 || c === 123; // ( [ {
const isClosing = (c: number): boolean => c === 41 || c === 93 || c === 125; // ) ] }
/** Whether what starts at `at` can start no statement: a line that does belongs to the one before it. */
function continues(text: string, at: number): boolean {
  const c = text.charCodeAt(at);
  return isClosing(c) || c === COMMA || c === GREATER || (c === DOT && isNameCode(text.charCodeAt(at + 1)));
}
/** Whether the character at `at` is the end of a mark that needs something behind it: a line that ends there is not the end of its statement. */
function needsMore(text: string, at: number): boolean {
  const c = text.charCodeAt(at);
  return c === EQUALS || c === 63 || c === 38 || c === 124 || (c === GREATER && text.charCodeAt(at - 1) === EQUALS); // = ? & | =>
}
/** Whether what starts at `at` needs a value before it: a call on it, or an operator that starts no value itself. */
function operates(text: string, at: number): boolean {
  const c = text.charCodeAt(at);
  return (c === DOT && isNameCode(text.charCodeAt(at + 1))) || c === 63 || c === 58 || c === 38 || c === 124; // ? : & |
}
/** Whether the bracket that opens at `at` holds a value, not a body: it stands right behind a name or its type parameters. */
const isValue = (text: string, at: number): boolean => at > 0 && (isNameCode(text.charCodeAt(at - 1)) || text.charCodeAt(at - 1) === GREATER);
/** What ends a statement that no bracket holds. */
const endsStatement = (c: number): boolean => c === LF || c === SEMICOLON || isClosing(c);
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

/** Whether a text has code on a line, as written, that is not read. One that holds only a comment (a source map) hides nothing. */
function hasLongLine({ raw, text }: Code): boolean {
  for (let line = 0; line < raw.length;) {
    const end = lineEnd(raw, line);
    if (end - line > LINE_MAX) for (let i = line; i < end; i++) if (text.charCodeAt(i) !== SPACE) return true;
    line = end + 1;
  }
  return false;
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

/** Whether what ends at `end` has a separator as its last character that is no blank: a statement can start right behind it. */
function endsWith(text: string, end: number, separators: Uint8Array): boolean {
  let i = end - 1;
  while (i > 0 && text.charCodeAt(i) === SPACE) i--;
  return separators[text.charCodeAt(i)] === 1;
}

/** Calls `read` at each anchor of the text, in order. `read` gives where the reading goes on, or 0 when it found nothing. */
function eachAnchor({ raw, text }: Code, separators: Uint8Array, read: (anchor: Anchor) => number): void {
  const n = text.length;
  for (let line = firstLineStart(raw); line < n;) {
    let end = lineEnd(text, line);
    let startsLine = true;
    // Of a long line made of joined ones only the start is read: an attempt can take as long as the line.
    for (let i = line; end - line <= LINE_MAX || (startsLine && lineEnd(raw, line) - line <= LINE_MAX);) {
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
      if (next > at && endsWith(text, next, separators)) continue;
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

/**
 * Keeps an import, unless its text is too long to be one, or enough are kept: one more than IMPORTS_MAX, which says that there
 * are more. Everything that is found goes through here, so what a file holds never decides how much is kept.
 */
function keep(out: ImportAt[], at: number, spec: string, rule: string): void {
  if (spec.length <= IMPORT_CHARS_MAX && out.length <= IMPORTS_MAX) out.push({ at, spec, rule });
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
    keep(out, at, raw.slice(...s), p.rule);
    return s[1] + 1;
  }
  const close = code.partner(at);
  if (!close) return 0;
  for (let i = at + 1; i < close; i++) {
    // The mark is the character before the content.
    if (text.charCodeAt(i) !== MASKED) continue;
    const s = stringAt(text, i - 1);
    if (s) keep(out, i - 1, raw.slice(...s), p.rule);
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
 * reading goes on behind it whatever else the list holds, so no text is read twice. A list whose start is longer than
 * IMPORT_CHARS_MAX is jumped: all of its names would be.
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
        if (inner && lists.length < LIST_DEPTH_MAX && spec.length <= IMPORT_CHARS_MAX) {
          lists.push({ start: spec, close: inner });
          named = false;
          i = behind + 1;
          continue;
        }
        if (!inner && !(whole(start) && p.wildcards.includes(found))) keep(out, i, spec, p.rule);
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
  if (base && !base.endsWith(p.separator)) keep(out, at, base, p.rule);
  for (const x of names) keep(out, x.at, x.spec, x.rule);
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
    eachAnchor(code, separators, (anchor) => {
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
  return { imports: found.slice(0, IMPORTS_MAX).map((x) => ({ line: lineOf(x.at), spec: x.spec, rule: x.rule })), cut: found.length > IMPORTS_MAX || hasLongLine(code) };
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
  const { separators, modifier, notNames, definitions, closing, goesOn } = readyOf(pack);
  const found: Found[] = [];
  eachAnchor(code, separators, (anchor) => {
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
      if (p.kind !== "scope" && (!name || notNames.has(name))) continue;
      found.push({ start: anchor.at, at, behind, name: name ?? "", kind: p.kind });
      return behind;
    }
    return 0;
  });
  return withRanges(code, found, closing, goesOn);
}

/** What a pattern found, as offsets: where it starts, its modifiers counted, where its name is, and what is behind the match. */
interface Found {
  start: number;
  at: number;
  behind: number;
  name: string;
  kind: DefinitionPattern["kind"];
}

/** A definition whose end is not reached yet. */
interface OpenDefinition {
  /** Null for a "scope", which is not given. */
  def: FoundDefinition | null;
  start: number;
  behind: number;
  /** A function directly inside it is a method. */
  holdsMethods: boolean;
  /** The indent of the line it starts on. */
  indent: number;
  /** Where its statement ended, at the end of a line; -1 while it is read. The next line can take that back (`lineStarts`). */
  headEnd: number;
  /** What its statement has had so far. */
  has: typeof NOTHING | typeof BLOCK | typeof UNPAIRED;
}
// In this order: what is set later is never less.
const NOTHING = 0;
/** A `{` with its partner. */
const BLOCK = 1;
/** An opening bracket with no partner: the brackets of the statement say nothing. */
const UNPAIRED = 2;

/**
 * Gives each definition its last line, and makes a function that is directly inside a class a method. A definition ends
 * - by its block: its statement is read to the end of the line, brackets jumped. When it had a `{`, the definition ends there,
 *   unless the next line belongs to the statement too (`goesOnBehind`). When it had none, a `{` that starts the next line, or a
 *   later line at the definition's indent, is still read. So is the line behind one that `needsMore`. A `;` ends it too. A
 *   language with `closing` has no blocks: its bodies end with that word;
 * - by its indent, when there was no `{` or a bracket has no partner: before the next line that starts at its indent or before
 *   it. Lines in a string or in a bracket that opened in it do not count, nor do those that go on with what is before them
 *   (`continues`, and `goesOn` of the pack). Blank lines and comments at the end are left out;
 * - never behind the bracket that holds it, nor before the line of its name.
 *
 * It is one pass over the text, with a list of the definitions that are open: what can end one is asked of the innermost first,
 * and of those around it only when that one ends, so the time is linear however deep they are.
 */
function withRanges(code: Code, found: readonly Found[], closing: RegExp | null, goesOn: RegExp | null): FoundDefinition[] {
  const { raw, text, strings } = code;
  const out: FoundDefinition[] = [];
  if (!found.length) return out;
  const lineOfName = lineCounter(raw);
  const lineOfEnd = lineCounter(raw);
  /** The definitions that are open, and the brackets that are open and have a partner: outermost first. */
  const open: OpenDefinition[] = [];
  const brackets: { at: number; close: number }[] = [];
  /** The last character so far that is no blank. */
  let last = 0;
  /** Where the bracket opened that closed last, of those with a partner. */
  let lastOpen = 0;

  /** Ends the innermost definition on the line of `last`. */
  const end = (): void => {
    const def = open.pop()?.def;
    if (def) def.end = Math.max(def.line, lineOfEnd(last));
  };
  /** Whether no bracket that opened in `d` is open. */
  const isOutside = (d: OpenDefinition): boolean => (brackets[brackets.length - 1]?.at ?? -1) < d.start;
  /** Whether what comes now is part of the statement of `d`, and not in a bracket of it. */
  const inStatement = (d: OpenDefinition | undefined): d is OpenDefinition => d !== undefined && d.headEnd < 0 && isOutside(d);
  const innermost = (): OpenDefinition | undefined => open[open.length - 1];

  /** A bracket opens: `what` it says about the statements being read. */
  const opens = (what: OpenDefinition["has"]): void => {
    for (let k = open.length - 1; k >= 0; k--) {
      const d = open[k];
      if (!inStatement(d) || d.has >= what) break;
      d.has = what;
    }
  };
  const lineEnds = (at: number): void => {
    if (at < (innermost()?.behind ?? 0)) return;
    for (let k = open.length - 1; k >= 0; k--) {
      const d = open[k];
      if (!inStatement(d) || (d.has === BLOCK && needsMore(text, last))) break;
      d.headEnd = at;
    }
  };
  /**
   * Whether the line that starts at `at` goes on with the statement of `d`, though that had a block: `= a.map { b }` and then
   * `.filter { c }`, deeper than the definition; or, where the block is a value (`: a_{b}`), more of them and the `{` of the body.
   */
  const goesOnBehind = (d: OpenDefinition, at: number, indent: number): boolean => {
    const value = isValue(text, lastOpen);
    if (text.charCodeAt(at) === CURLY) return value || !isClosing(text.charCodeAt(last));
    if (indent >= d.indent && text.charCodeAt(at) === GREATER) return true; // the end of type parameters
    if (indent < d.indent || (indent === d.indent && !value)) return false;
    return text.charCodeAt(last) === COMMA || text.charCodeAt(at) === COMMA || (indent > d.indent && operates(text, at));
  };
  const lineStarts = (at: number, indent: number): void => {
    if (closing && matchAt(closing, text, at)) {
      // The word counts inside a bracket too: one whose partner is missing would hide it.
      while ((innermost()?.indent ?? 0) > indent) end();
      if (innermost()?.indent !== indent) return;
      last = at;
      return end();
    }
    const c = text.charCodeAt(at);
    for (let d = innermost(); d && d.headEnd >= 0 && isOutside(d); d = innermost()) {
      if (d.has === BLOCK) {
        if (goesOnBehind(d, at, indent)) {
          d.headEnd = -1;
          return;
        }
        end();
        continue;
      }
      if (c === CURLY && !closing && (indent <= d.indent || last < d.headEnd)) {
        d.headEnd = -1;
        d.has = NOTHING;
        return;
      }
      if (indent > d.indent || continues(text, at)) return;
      if (indent === d.indent && goesOn && matchAt(goesOn, text, at)) return;
      end();
    }
  };
  const bracketCloses = (at: number): void => {
    // One of another kind that is closed too late ends with the one around it.
    for (let b = brackets[brackets.length - 1]; b && b.close <= at; b = brackets[brackets.length - 1]) {
      for (let d = innermost(); d && d.start > b.at; d = innermost()) end();
      if (b.close === at) lastOpen = b.at;
      brackets.pop();
    }
  };
  const starts = (f: Found, indent: number): void => {
    for (let d = innermost(); inStatement(d) && d.has === BLOCK; d = innermost()) end();
    const kind = f.kind === "function" && innermost()?.holdsMethods ? "method" : f.kind;
    const line = lineOfName(f.at);
    const def = kind === "scope" ? null : { name: f.name, kind, line, end: line };
    if (def) out.push(def);
    open.push({ def, start: f.start, behind: f.behind, holdsMethods: kind === "class" || kind === "scope", indent, headEnd: -1, has: NOTHING });
  };

  let next = 0; // of `found`
  let string = 0; // of `strings`: the first that does not end before this line, or before the line end that is read
  let line = firstLineStart(raw); // where it starts
  let indent = -1; // until its first character that is no blank
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c === SPACE) continue;
    if (c === LF) {
      // A line end in a string ends no statement.
      while ((strings[string]?.to ?? Infinity) <= i) string++;
      if ((strings[string]?.from ?? Infinity) > i) lineEnds(i);
      line = i + 1;
      indent = -1;
      continue;
    }
    if (indent < 0) {
      indent = i - line;
      while ((strings[string]?.to ?? line) < line) string++;
      if ((strings[string]?.from ?? Infinity) > line) lineStarts(i, indent);
    }
    const f = found[next];
    if (f?.start === i) {
      starts(f, indent);
      next++;
    }
    if (isClosing(c)) bracketCloses(i);
    last = i;
    if (isOpening(c)) {
      const close = code.partner(i);
      opens(!close ? UNPAIRED : c === CURLY && !closing ? BLOCK : NOTHING);
      if (close) brackets.push({ at: i, close });
    } else if (c === SEMICOLON && !closing) {
      for (let d = innermost(); inStatement(d) && d.has !== UNPAIRED; d = innermost()) end();
    }
  }
  while (open.length) end();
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
  eachAnchor(code, separators, ({ at }) => {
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
export function matchesStar(pattern: string, name: string): boolean {
  const star = pattern.indexOf("*");
  if (star < 0) return pattern === name;
  const before = pattern.slice(0, star);
  const after = pattern.slice(star + 1);
  return name.length >= before.length + after.length && name.startsWith(before) && name.endsWith(after);
}

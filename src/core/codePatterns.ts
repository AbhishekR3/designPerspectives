/**
 * The format of a language pack (Wave 5b, COD-06), and the check that a pack's patterns are safe to run on code nobody has
 * looked at. A pack is data only: what a language's comments and strings look like, the patterns of its imports and its
 * definitions, and where an imported text leads. One engine reads every language from its pack: codeMask.ts masks comments
 * and strings, codeReader.ts runs the patterns, codeResolve.ts finds the files. The packs, and a guide to writing one, are in
 * languagePacks/.
 *
 * What a pattern sees is the masked text: a comment is blanks, each character of a string's content is a `·` (the quote marks
 * stay), and every blank is a plain space; only line ends stay line ends. So a pattern writes ` *` where it means blanks, and
 * never has to think of a comment, a tab or a carriage return.
 *
 * What a pattern may be: a regular expression without flags. The engine tries it at one place (it is searched for only where
 * the format says so), and its time must be linear in what it reads, whatever that is. `validatePack` checks this from the
 * pattern's source; a test runs it on every pack, and nothing is checked when code is read.
 */

/**
 * Goes up when a pack, the engine or the scan's component folder rule (scan.ts) changes what is found, so that a stored
 * result can say it is older. 2: a folder that only leads to one other folder does not count toward the depth. 3: a folder of
 * tests, docs or the like, and the root of another container, is no component; the evidence holds the lists the interview reads.
 */
export const READER_VERSION = 3;

/** One language of a pack: a row of the file type table (fileTypes.ts). */
export interface Language {
  /** As stored and compared: lower case. */
  id: string;
  /** As shown. */
  name: string;
  /** With the dot, lower case. An extension belongs to one language only. */
  extensions: readonly string[];
}

/** All that dp knows about a language, or about several that read the same way. With `languages` alone it only gives file types. */
export interface LanguagePack {
  languages: readonly Language[];
  /** Needed for everything below but `resolve` and the test names. */
  mask?: MaskRules;
  /** The characters after which a statement can start in the middle of a line. */
  separators?: string;
  imports?: readonly ImportPattern[];
  definitions?: DefinitionRules;
  /** Where an imported text leads, by name: each import pattern names one of these. */
  resolve?: Readonly<Record<string, ResolveRule>>;
  /** Hints for a person, never facts: the first one found says why a file looks like an entry point. */
  entryPoints?: readonly EntryPoint[];
  /** Folders that hold tests: a name, or a path of several (`a/b`). A hint, never a fact. */
  testFolders?: readonly string[];
  /** Names of test files without their extension, with one `*` for any text. A hint, never a fact. */
  testFiles?: readonly string[];
}

// ------------------------------------------------------------------ comments and strings

/** What is masked before a pattern runs. At one place, comments go before quotes, patterns before fixed marks, longer marks before shorter ones. */
export interface MaskRules {
  /** The marks of a comment that runs to the end of its line. */
  lineComments?: readonly (string | LineComment)[];
  blockComments?: readonly BlockComment[];
  quotes?: readonly Quote[];
  /** A character that, as the last one of a line, joins the line to the next: both become one line. */
  joinsLines?: string;
  /** Only what is between these marks is code; the rest is masked like a comment. `open` is searched for. */
  codeBetween?: { open: RegExp; close: string };
}

/** A mark that starts no comment when `not` is right behind it. */
export interface LineComment {
  mark: string;
  not: string;
}

/** A comment between two marks. A mark that begins with a line end (`"\n…"`) counts only at the start of a line. */
export interface BlockComment {
  open: string;
  close: string;
  /** A comment may hold another one. */
  nested?: true;
}

/**
 * A kind of string. One that does not close is no string: its opening mark is then an ordinary character. The pattern of an
 * opening mark starts with a plain character, because the engine looks a character up before it tries a pattern.
 */
export type Quote = StringQuote | RegexQuote | RawQuote | HeredocQuote | WholeQuote;

export interface StringQuote {
  kind: "string";
  open: string;
  close: string;
  /** The character that makes the next one text. The closing mark itself, where two of them in a row stand for one. */
  escape?: string;
  /** It may run over several lines. */
  lines?: true;
  /** The marks around code inside the string. Brackets of the closing mark's kind may be nested in it. */
  hole?: Hole;
  /** The opening mark of the hole twice in a row is text. */
  doubled?: true;
}

/** The opening mark, whose last character is a bracket, and the closing mark, its partner. */
export type Hole = readonly [open: string, close: string];

/** A regular expression literal: its mark is a division elsewhere, and does not close it between `[` and `]`. */
export interface RegexQuote {
  kind: "regex";
  mark: string;
  escape: string;
  hole?: Hole;
  /** It starts only at the start of the text, after one of these characters, or after one of these words. */
  follows: { characters: string; words: readonly string[] };
}

/** A string with no escapes whose closing mark depends on the opening one: `$id` in `close` is what the group `id` of `open` matched. */
export interface RawQuote {
  kind: "raw";
  open: RegExp;
  close: string;
}

/** Text that starts on the next line and ends before the line that starts with what the group `id` of `open` matched. */
export interface HeredocQuote {
  kind: "heredoc";
  open: RegExp;
}

/**
 * A short literal, matched as a whole with its marks (one character long each), where the same mark also has other uses:
 * `/'(?:\\.[^'\n]{0,8}|[^'\\\n])'/` is one character or an escape between apostrophes.
 */
export interface WholeQuote {
  kind: "whole";
  pattern: RegExp;
}

// ------------------------------------------------------------------ imports

/**
 * One way to write an import. The statement stands at an anchor (see codeReader.ts). What it imports is one text or a list:
 * - a bracket at the place where the text is expected holds a list, over several lines if need be;
 * - names are separated by commas, and what follows a name up to the next comma (another name for it, with its brackets) is
 *   dropped;
 * - a name with a bracket right behind it is the common start of the names in that bracket, at most LIST_DEPTH_MAX deep;
 * - every string in a bracket is an import.
 */
export interface ImportPattern {
  /**
   * From the statement's first word to where the imported text starts. A group `base` in it is imported too, and is the
   * common start of the names that follow; one that ends in the rule's separator is only their start.
   */
  start: RegExp;
  /** `start` ends before an opening bracket: the statement goes on at its partner, with this pattern. */
  afterBracket?: RegExp;
  /**
   * The text is what a string holds (the whole of it: a string that an operator adds to is no import), or a name: the pattern
   * matches one name, without its other name.
   */
  reads: "string" | RegExp;
  /** The entry of the pack's `resolve` that says where the text leads. */
  rule: string;
  /** Only at the start of an indented line (true), or of one with no indent (false); anywhere a statement can start when absent. */
  indented?: boolean;
  /** A call: it also counts in the middle of a line, unless it is part of a longer name or a member. `start` is searched for. */
  anywhere?: true;
}

// ------------------------------------------------------------------ definitions

/**
 * What a definition is. A "class" is a type with code of its own, so a function directly inside it is a method. A "type" is a named
 * type with no code of its own (an alias, a list of values): it counts for search and key code, and is no function to list.
 */
export type DefinitionKind = "function" | "method" | "class" | "type";

export interface DefinitionRules {
  /**
   * One word or mark that may stand before a definition; a bracket right behind it belongs to it. It may match nothing before
   * a bracket. It counts only when something that can start a definition follows, because such a word can also be a name.
   */
  modifier?: RegExp;
  /** Words that are never the name of a definition. */
  notNames?: readonly string[];
  /** Tried in this order, behind the modifiers; the first that matches wins. */
  patterns: readonly DefinitionPattern[];
  /** The word that ends a body, where brackets do not: a line that starts with it at the indent of a definition is its last one. */
  closing?: RegExp;
  /** What a line at the indent of a definition starts with when the definition goes on there: a part of its head before the body, or between two parts of the body. */
  goesOn?: RegExp;
}

/** One way to write a definition. Its name is the group `name`, in either pattern. */
export interface DefinitionPattern {
  /** A `function` directly inside a class is given as a method. So is one inside a "scope", which is itself no definition: it is not given, and needs no name. */
  kind: DefinitionKind | "scope";
  start: RegExp;
  /** `start` ends before an opening bracket: the definition goes on at its partner, with this pattern. */
  afterBracket?: RegExp;
  /** Only at the start of an indented line (true), or of one with no indent (false); anywhere a statement can start when absent. */
  indented?: boolean;
}

export interface EntryPoint {
  /** Tried at each anchor, before any modifier. */
  pattern: RegExp;
  /** What the file does, to go behind its name ("has a main method"). */
  reason: string;
}

// ------------------------------------------------------------------ where an import leads

/**
 * How an imported text leads to files (codeResolve.ts). The places are tried in this order, each with the endings in theirs:
 * 1. from the importing file, for a text that says so (`relative`): nowhere else, unless `relative` is "first";
 * 2. nowhere, for a text that `outside` matches: a library;
 * 3. from the project files (`projectFiles`), the longest prefix first, and all the folders of one prefix, those of the
 *    nearest project file first and in the file's order;
 * 4. from the code folder, the importing file's folder and each folder above it, then the usual folders in each of those;
 * 5. every file whose path ends in the whole text: one is the import, several are ambiguous, none is a library.
 *
 * A file never imports itself. A text that ends in the separator, or that names only a folder (`..`), is a folder: only the
 * endings that begin with `/` count, and nothing else does for a text with an empty segment, or with `.` or `..` in it.
 */
export interface ResolveRule {
  /** What stands between the segments of the text. */
  separator: string;
  /** Texts taken out of the imported text, wherever they stand in it, before it is looked for: marks around a segment, or a start that says nothing. */
  drops?: readonly string[];
  /**
   * Which texts start at the importing file:
   * - "path": those that start with `./` or `../`;
   * - "dots": those that start with dots, one for the file's own folder and one more for each folder up;
   * - "always": all of them;
   * - "first": all of them, and the other places are tried after it;
   * - words: those whose first segments are `here`, `up` (once for each folder) or `root`: the folder that the code of the
   *   nearest project file starts in (`dir`). For a file of that project outside it: the topmost folder with a file of its
   *   own (an ending that begins with `/`), and the folder directly in the project's.
   *
   * From the importing file, a text loses a separator it starts with: it is no path from the top of the disk.
   */
  relative?: "path" | "dots" | "always" | "first" | { here: string; up: string; root: string };
  /**
   * File names, without extension, that stand for their folder. With this, a file of any other name starts at the folder of its
   * own name beside it (then at its own folder, for a text that goes no folder up), and a folder's own file may also be beside it.
   */
  folderFiles?: readonly string[];
  /** What is put behind the segments to make a file's path, in the order tried: an extension, a file in the folder, or "" for the text as it is. */
  endings: readonly string[];
  /** Endings of the text that also stand for others, tried last (a file is imported by the name it is compiled to). */
  swaps?: Readonly<Record<string, readonly string[]>>;
  /** Texts that are always a library: tried at the start of the text. */
  outside?: RegExp;
  /** The text names a folder: all of its files. */
  folder?: true;
  /**
   * Last segments that stand for all there is: the text then names what is before it, a file or else a folder (or what `member`
   * says). A folder counts only where no ending begins with `/`: with one, that file says what the folder has.
   */
  wildcards?: readonly string[];
  /**
   * The last segment may be something inside a file, and the one before it a type there: when nothing matches, the text is tried
   * again without the last segment, then without the last two, for a file. With "folder" what is left may also name a folder, and
   * the segment behind it be in any of the folder's files, whatever that file is called: of those that define it
   * (`definitions`; a method only when nothing else has the name) one is the import, several are ambiguous. When none defines the last segment, the
   * text names the folder, unless the folder's name is shorter than `shortestTail`.
   */
  member?: true | "folder";
  projectFiles?: readonly ProjectFile[];
  /** Where there is such a project file, a text with none of their prefixes is a library. */
  projectsOnly?: true;
  /** Folders that often hold the code, tried in each folder of step 4. */
  usualFolders?: readonly string[];
  /** Step 4 tries the importing file's folder and the folders above it only for their usual folders, not themselves. */
  usualOnly?: true;
  /** The fewest segments a text must have for step 5 (default SHORTEST_TAIL). */
  shortestTail?: number;
}

/** The fewest segments of a text that is looked for at the end of every path: a single common name would match by chance. */
export const SHORTEST_TAIL = 2;

/** A file that says how the imports of the project around it start. */
export interface ProjectFile {
  /** Its name, with one `*` for any text. */
  file: string;
  /**
   * Searched for in the whole file as it is written (nothing is masked; `^` is a line start), each match one prefix: the group
   * `prefix` is how a text starts, the group `dir` the folder it stands for, from the file's folder. In a prefix a dash also
   * stands for an underscore, and two backslashes are one. Without a pattern, the prefix is the file's own name.
   */
  pattern?: RegExp;
  /** The folder a prefix stands for when the pattern does not say (default: the file's own). */
  dir?: string;
}

// ------------------------------------------------------------------ the check of a pack

/** A run (a character or class that may repeat) longer than this must not leave its statement: see `validatePack`. */
const RUN_MAX = 400;
/** The same for a pattern that is searched for: a longer run must not start again inside itself. */
const SEARCHED_RUN_MAX = 50;
/** Characters that stand for all: ASCII, the mark of a string's content, and a few from beyond. */
const SAMPLE = [...Array.from({ length: 128 }, (_, c) => String.fromCharCode(c)), "\u00b7", "\u00e9", "\u4e2d", "\u2028"];

/** One character or class of a pattern, with how often it may stand in a row, and what can come behind it. */
export interface PatternAtom {
  /** As written, with its count. */
  text: string;
  /** Which of SAMPLE it matches. */
  chars: ReadonlySet<string>;
  min: number;
  max: number;
  next: PatternAtom[];
}

/** A pattern, or a part of one: what it can start and end with, and whether it can match nothing. */
interface PatternPart {
  first: PatternAtom[];
  last: PatternAtom[];
  empty: boolean;
}

/** The source of a pattern, read: its atoms from left to right, those it can start with, and what no pattern of a pack may hold. */
export interface PatternShape {
  atoms: PatternAtom[];
  first: PatternAtom[];
  empty: boolean;
  problems: string[];
}

/** Reads the source of a pattern. A lookahead's atoms come behind what is before it, and nothing comes behind them. */
export function readPattern(source: string): PatternShape {
  const atoms: PatternAtom[] = [];
  const problems: string[] = [];
  let at = 0;
  const take = (re: RegExp): RegExpExecArray | null => {
    re.lastIndex = at;
    const m = re.exec(source);
    if (m) at = re.lastIndex;
    return m;
  };
  /** The count behind an atom or a group: [least, most]. */
  const count = (): [number, number] => {
    const m = take(/(?:([*+?])|\{(\d+)(,?)(\d*)\})\??/y);
    if (!m) return [1, 1];
    if (m[1]) return [m[1] === "+" ? 1 : 0, m[1] === "?" ? 1 : Infinity];
    const least = Number(m[2]);
    return [least, m[4] ? Number(m[4]) : m[3] ? Infinity : least];
  };
  const one = (): PatternPart => {
    const start = at;
    const nothing: PatternPart = { first: [], last: [], empty: true };
    const open = take(/\((?:\?(?:<?[=!]|:|<\w+>))?/y)?.[0];
    if (open) {
      const inside = branches();
      if (open.startsWith("(?<=") || open.startsWith("(?<!")) problems.push(`it looks behind (${open})`);
      if (open === "(?=" || open === "(?!") return { ...inside, last: [], empty: true };
      const [least, most] = count();
      if (most > 1) problems.push(`a group may be optional, but not repeated: ${source.slice(start, at)}`);
      return { ...inside, empty: inside.empty || least === 0 };
    }
    if (take(/\\(?:[1-9]|k<\w+>)/y)) {
      problems.push(`it refers back to a group (${source.slice(start, at)})`);
      return nothing;
    }
    if (take(/\\[bB]|[\^$]/y)) return nothing;
    const text = take(/\\(?:u[\da-fA-F]{4}|x[\da-fA-F]{2}|[^])|\[(?:\\[^]|[^\]\\])*\]|[^]/y)?.[0] ?? "";
    const re = new RegExp(`^${text}$`);
    const [min, max] = count();
    const atom: PatternAtom = { text: source.slice(start, at), chars: new Set(SAMPLE.filter((c) => re.test(c))), min, max, next: [] };
    atoms.push(atom);
    return { first: [atom], last: [atom], empty: min === 0 };
  };
  const sequence = (): PatternPart => {
    let whole: PatternPart = { first: [], last: [], empty: true };
    while (at < source.length && source[at] !== "|" && source[at] !== ")") {
      const part = one();
      for (const atom of whole.last) atom.next.push(...part.first);
      whole = {
        first: whole.empty ? [...whole.first, ...part.first] : whole.first,
        last: part.empty ? [...whole.last, ...part.last] : part.last,
        empty: whole.empty && part.empty,
      };
    }
    return whole;
  };
  /** The branches up to the closing bracket of their group, or to the end. */
  const branches = (): PatternPart => {
    const all = [sequence()];
    while (take(/\|/y)) all.push(sequence());
    at++;
    return { first: all.flatMap((p) => p.first), last: all.flatMap((p) => p.last), empty: all.some((p) => p.empty) };
  };
  const { first, empty } = branches();
  return { atoms, first, empty, problems };
}

/** Whether a text of `chars` alone can lead from one of `from` to `to`. */
function leadsTo(from: readonly PatternAtom[], to: PatternAtom, chars: readonly string[]): boolean {
  const seen = new Set<PatternAtom>();
  const todo = chars.length ? [...from] : [];
  for (let atom = todo.pop(); atom; atom = todo.pop()) {
    if (atom === to) return true;
    if (seen.has(atom) || !chars.some((c) => atom.chars.has(c))) continue;
    seen.add(atom);
    todo.push(...atom.next);
  }
  return false;
}

/** A pattern of a pack, with its place in it and what the engine needs of it. */
export interface PackPattern {
  where: string;
  pattern: RegExp;
  /** It is searched for, or tried at every one of its first characters, and not only at anchors. */
  searched?: true;
  /** It may match nothing. */
  empty?: true;
  /** The groups it must have. */
  groups?: readonly ("id" | "name" | "prefix")[];
  /** What it must start with: a plain character, or a closing bracket. */
  startsWith?: "plain" | "bracket";
}

/** Every pattern of a pack. */
export function patternsOf(pack: LanguagePack): PackPattern[] {
  const out: PackPattern[] = [];
  const add = (where: string, pattern: RegExp | undefined, needs: Omit<PackPattern, "where" | "pattern"> = {}): void => {
    if (pattern) out.push({ where, pattern, ...needs });
  };
  add("mask.codeBetween.open", pack.mask?.codeBetween?.open, { searched: true });
  for (const [i, q] of (pack.mask?.quotes ?? []).entries()) {
    if (q.kind === "raw" || q.kind === "heredoc") add(`mask.quotes[${i}].open`, q.open, { searched: true, groups: ["id"], startsWith: "plain" });
    else if (q.kind === "whole") add(`mask.quotes[${i}].pattern`, q.pattern, { searched: true, startsWith: "plain" });
  }
  for (const [i, p] of (pack.imports ?? []).entries()) {
    add(`imports[${i}].start`, p.start, p.anywhere && { searched: true });
    add(`imports[${i}].afterBracket`, p.afterBracket, { startsWith: "bracket" });
    if (p.reads !== "string") add(`imports[${i}].reads`, p.reads);
  }
  add("definitions.modifier", pack.definitions?.modifier, { empty: true });
  for (const [i, p] of (pack.definitions?.patterns ?? []).entries()) {
    const named = p.kind === "scope" || p.afterBracket?.source.includes("(?<name>");
    add(`definitions.patterns[${i}].start`, p.start, named ? {} : { groups: ["name"] });
    add(`definitions.patterns[${i}].afterBracket`, p.afterBracket, { startsWith: "bracket" });
  }
  add("definitions.closing", pack.definitions?.closing);
  add("definitions.goesOn", pack.definitions?.goesOn);
  for (const [i, p] of (pack.entryPoints ?? []).entries()) add(`entryPoints[${i}].pattern`, p.pattern);
  for (const [name, rule] of Object.entries(pack.resolve ?? {})) {
    add(`resolve.${name}.outside`, rule.outside);
    for (const [i, f] of (rule.projectFiles ?? []).entries()) add(`resolve.${name}.projectFiles[${i}].pattern`, f.pattern, { searched: true, groups: ["prefix"] });
  }
  return out;
}

/** What is wrong with one pattern, in words. */
function patternProblems(p: PackPattern, separators: string): string[] {
  const { source, flags } = p.pattern;
  const { atoms, first, empty, problems } = readPattern(source);
  if (flags) problems.push(`it has flags (${flags}); the engine sets its own`);
  if (empty && !p.empty) problems.push("it can match nothing");
  for (const group of p.groups ?? []) if (!source.includes(`(?<${group}>`)) problems.push(`it needs a group ${group}`);
  if (p.startsWith === "plain") {
    const c = source.charAt(source.startsWith("\\") ? 1 : 0);
    const [only, ...others] = first;
    if (!only || others.length || only.max > 1 || only.chars.size > 1 || !only.chars.has(c)) problems.push("it must start with one plain character");
  } else if (p.startsWith === "bracket" && !first.every((a) => a.min === 1 && a.max === 1 && [...a.chars].every((c) => ")]}".includes(c)))) {
    problems.push("it must start with the closing bracket");
  }
  const leaves: [string, string][] = [["\n", "a line end"], ["\u00b7", "the content of a string"], ...[...separators].map((c): [string, string] => [c, `the separator ${c}`])];
  const runs = atoms.filter((a) => a.max > 1 && a.max > a.min);
  for (const a of atoms) if (a.max > RUN_MAX) for (const [c, what] of leaves) if (a.chars.has(c)) problems.push(`${a.text} can match ${what}, so it needs a limit of at most ${RUN_MAX}`);
  for (const a of runs) {
    for (const b of runs) {
      const both = [...a.chars].filter((c) => b.chars.has(c));
      if (a !== b && leadsTo(a.next, b, both)) problems.push(`${a.text} and the ${b.text} behind it can match the same text`);
    }
    if (p.searched && a.max > SEARCHED_RUN_MAX && leadsTo(first, a, [...a.chars])) problems.push(`${a.text} can start again inside itself, so it needs a limit of at most ${SEARCHED_RUN_MAX}`);
  }
  return problems;
}

/**
 * What is wrong with a pack, in words that name the pack and the place; empty when it is fine. The rules for a pattern keep its
 * time linear in what it reads, whatever that is:
 * - no flags, no reference back to a group, no look behind, and no repeated group;
 * - two runs that can match the same text never stand one behind the other, nor with only such text between them, through any
 *   optional part or branch: the text could then be split between them at every place;
 * - a run that can match a line end, the content of a string or a separator is limited (RUN_MAX), so a pattern tried at each
 *   place where a statement can start never reads the rest of the file each time;
 * - in a pattern that is searched for, so is a run that can start again inside itself (SEARCHED_RUN_MAX).
 */
export function validatePack(pack: LanguagePack): string[] {
  const name = pack.languages[0]?.name ?? "A pack with no language";
  const problems: string[] = [];
  const say = (where: string, what: string): void => void problems.push(`${name}, ${where}: ${what}`);
  for (const l of pack.languages) for (const ext of l.extensions) if (!/^\.[a-z0-9]+$/.test(ext)) say("languages", `${ext} is no extension (a dot and lower case letters)`);
  const rules = Object.keys(pack.resolve ?? {});
  for (const [i, p] of (pack.imports ?? []).entries()) {
    if (!rules.includes(p.rule)) say(`imports[${i}].rule`, `the pack has no resolve rule ${p.rule}`);
    if (p.anywhere && p.indented !== undefined) say(`imports[${i}].indented`, "a call is looked for anywhere in a line");
  }
  for (const [name, rule] of Object.entries<ResolveRule>(pack.resolve ?? {})) {
    if (!pack.imports?.some((p) => p.rule === name)) say(`resolve.${name}`, "no import uses it");
    if (rule.separator === "") say(`resolve.${name}.separator`, "it is empty");
    if (rule.drops?.includes("")) say(`resolve.${name}.drops`, "it holds an empty text");
  }
  if ((pack.imports || pack.definitions || pack.entryPoints) && !pack.mask) say("mask", "patterns need it");
  for (const p of patternsOf(pack)) for (const what of patternProblems(p, pack.separators ?? "")) say(`${p.where} /${p.pattern.source}/`, what);
  return problems;
}

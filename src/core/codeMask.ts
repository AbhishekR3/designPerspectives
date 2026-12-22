/**
 * The masking pass of the pattern reader (Wave 5b, COD-06): the text of a code file with its comments and strings masked, so
 * that a pattern never finds what only looks like code. The marks are data (`MaskRules` in codePatterns.ts); nothing here
 * knows a language.
 *
 * The output has exactly the input's length, so an offset in one is an offset in the other:
 * - a comment becomes spaces; each character of a string's content becomes `·`, and its marks stay;
 * - every other blank becomes a plain space (a tab, a carriage return, a no-break space, a byte order mark);
 * - a line end stays, but for one that a joining character takes back: both become spaces, and the two lines are one line.
 *
 * Time is linear in the text, whatever it holds, because the code is not trusted. A string or a comment that does not close
 * is not one: its opening mark is an ordinary character, and how far the search went is kept for each kind of mark, so the
 * next one before that point fails at once. Searches whose closing mark is built from the opening one cannot share that, so
 * the steps are counted, and a text that needs more than STEPS_PER_CHAR for each character is given up. Code inside a string
 * (a hole) is read in the same loop, with a list of the open holes instead of recursion.
 */

import { isSpaceCode } from "../shared/text.js";
import type { BlockComment, Hole, MaskRules, Quote } from "./codePatterns.js";

/** What a character of a string's content becomes. */
export const STRING_CHAR = "\u00b7";
/** A text that needs more steps for each of its characters is given up; real code needs about one. */
export const STEPS_PER_CHAR = 20;
/** Holes inside holes: the mark of one that would be deeper is part of its string. */
const HOLES_MAX = 50;

const LF = 10;
const CR = 13;
const SPACE = 32;
const DOT = 46;
const MASKED = STRING_CHAR.charCodeAt(0);

export interface MaskedCode {
  text: string;
  /** The strings over several lines, in the order of the text: a line that starts from `from` to `to` starts inside a string. */
  strings: { from: number; to: number }[];
  /** The opening mark of the first string or comment that ran to the end of the text without its closing mark (or of a hole still open there); null when all closed. */
  open: string | null;
}

/** A string with fixed marks, ready to be read. */
interface StringStart {
  what: "string";
  open: string;
  close: string;
  /** The character code of the escape (-1: none). */
  escape: number;
  lines: boolean;
  hole: Hole | null;
  /** The opening mark of its hole, twice, is text. */
  doubled: boolean;
  /** Set for a regular expression literal: what it may follow. */
  follows: { characters: ReadonlySet<number>; words: ReadonlySet<string> } | null;
  /** Its place in `Masking.searched`. */
  index: number;
}

/** What may start at a character, looked up by the character's code. */
type Start =
  | { what: "join" }
  | { what: "codeEnd"; close: string }
  | { what: "line"; mark: string; not: string | null }
  | { what: "block"; rule: BlockComment; index: number }
  | { what: "hole" }
  | { what: "raw"; open: RegExp; close: string }
  | { what: "heredoc"; open: RegExp }
  | { what: "heredocs" }
  | { what: "whole"; pattern: RegExp }
  | StringStart;

/** The rules of a pack as a table: for each character that may start something, what it may start, in the order to try. */
interface Plan {
  /** 1 for a character code below 128 that needs a look. */
  special: Uint8Array;
  starts: readonly (readonly Start[])[];
  /** Comments that may start on the first line without its line end. */
  onFirstLine: readonly Extract<Start, { what: "block" }>[];
  codeOpen: RegExp | null;
  codeClose: string | null;
  searches: number;
}

const sticky = (re: RegExp): RegExp => new RegExp(re.source, "y");

/** The first character of an opening pattern: a plain one, by the rules of the format. */
const firstOf = (re: RegExp): number => re.source.charCodeAt(re.source.startsWith("\\") ? 1 : 0);

/** The starts of a quote, with the character it starts with. */
function quoteStart(q: Quote, index: number): [number, Start] {
  switch (q.kind) {
    case "string":
      return [
        q.open.charCodeAt(0),
        {
          what: "string",
          open: q.open,
          close: q.close,
          escape: q.escape ? q.escape.charCodeAt(0) : -1,
          lines: q.lines ?? false,
          hole: q.hole ?? null,
          doubled: q.doubled ?? false,
          follows: null,
          index,
        },
      ];
    case "regex": {
      const follows = { characters: new Set([...q.follows.characters].map((c) => c.charCodeAt(0))), words: new Set(q.follows.words) };
      return [q.mark.charCodeAt(0), { what: "string", open: q.mark, close: q.mark, escape: q.escape.charCodeAt(0), lines: false, hole: q.hole ?? null, doubled: false, follows, index }];
    }
    case "raw":
      return [firstOf(q.open), { what: "raw", open: sticky(q.open), close: q.close }];
    case "heredoc":
      return [firstOf(q.open), { what: "heredoc", open: sticky(q.open) }];
    case "whole":
      return [firstOf(q.pattern), { what: "whole", pattern: sticky(q.pattern) }];
    default: {
      const never: never = q;
      return never;
    }
  }
}

function makePlan(rules: MaskRules): Plan {
  const special = new Uint8Array(128);
  const starts: Start[][] = Array.from({ length: 128 }, () => []);
  const add = (code: number, start: Start): void => {
    starts[code]?.push(start);
    special[code] = 1;
  };
  for (let c = 0; c < 128; c++) if (c !== LF && c !== SPACE && isSpaceCode(c)) special[c] = 1;
  let searches = 0;
  const longestFirst = (a: string, b: string): number => b.length - a.length;
  if (rules.joinsLines) add(rules.joinsLines.charCodeAt(0), { what: "join" });
  if (rules.codeBetween) add(rules.codeBetween.close.charCodeAt(0), { what: "codeEnd", close: rules.codeBetween.close });
  const blocks = [...(rules.blockComments ?? [])].sort((a, b) => longestFirst(a.open, b.open)).map((rule) => ({ what: "block" as const, rule, index: searches++ }));
  for (const b of blocks) add(b.rule.open.charCodeAt(0), b);
  for (const c of rules.lineComments ?? []) {
    const { mark, not } = typeof c === "string" ? { mark: c, not: null } : c;
    add(mark.charCodeAt(0), { what: "line", mark, not });
  }
  const quotes = (rules.quotes ?? []).map((q) => quoteStart(q, searches++));
  // The brackets of a hole count only while one is open, and are never the start of anything else then.
  const brackets = new Set<number>();
  for (const [, q] of quotes) if (q.what === "string" && q.hole) for (const mark of q.hole) brackets.add(mark.charCodeAt(mark.length - 1));
  for (const c of brackets) add(c, { what: "hole" });
  const patterns = quotes.filter(([, q]) => q.what !== "string");
  const strings = quotes.filter((q): q is [number, StringStart] => q[1].what === "string").sort(([, a], [, b]) => longestFirst(a.open, b.open));
  for (const [c, q] of [...patterns, ...strings]) add(c, q);
  if (patterns.some(([, q]) => q.what === "heredoc")) add(LF, { what: "heredocs" });
  return {
    special,
    starts,
    onFirstLine: blocks.filter((b) => b.rule.open.startsWith("\n")),
    codeOpen: rules.codeBetween ? new RegExp(rules.codeBetween.open.source, "g") : null,
    codeClose: rules.codeBetween?.close ?? null,
    searches,
  };
}

const plans = new WeakMap<MaskRules, Plan>();

function planOf(rules: MaskRules): Plan {
  let plan = plans.get(rules);
  if (!plan) plans.set(rules, (plan = makePlan(rules)));
  return plan;
}

/** Where the first line of a text starts: behind a byte order mark, which is no indent. */
export const firstLineStart = (text: string): number => (text.charCodeAt(0) === 0xfeff ? 1 : 0);

/** Whether a character code can be part of a name: a letter (any that is not ASCII counts), a digit, `_` or `$`. */
export const isNameCode = (c: number): boolean => (c >= 97 && c <= 122) || (c >= 65 && c <= 90) || (c >= 48 && c <= 57) || c === 95 || c === 36 || c >= 0xc0;

/** The masked text of a code file, or null when the text is given up (see the top of this file). */
export function maskCode(rules: MaskRules, text: string): MaskedCode | null {
  return new Masking(planOf(rules), text).run();
}

/** One text being masked. The methods that read something from an offset give the offset behind it, or 0 when it is not there. */
class Masking {
  private readonly n: number;
  private readonly bytes: Buffer;
  /** The text's character codes, masked in place: what is before the offset being read is masked, the rest is as written. */
  private readonly out: Uint16Array;
  private readonly stepsMax: number;
  private steps = 0;
  /** For each kind of mark, how far a search for its closing mark went in vain: there is none before that offset. */
  private readonly searched: Int32Array;
  /** Built closing marks that are nowhere in the rest of the text. */
  private readonly missing = new Set<string>();
  private readonly holes: { string: StringStart; close: number; nest: number; depth: number }[] = [];
  /** The IDs of the heredocs opened on this line. */
  private heredocs: string[] = [];
  /** The last search for a line end: there is none from `from` to `end`. */
  private readonly line = { from: 0, end: -1 };
  private open: string | null = null;
  private readonly strings: MaskedCode["strings"] = [];

  constructor(
    private readonly plan: Plan,
    private readonly text: string,
  ) {
    this.n = text.length;
    this.bytes = Buffer.allocUnsafeSlow(this.n * 2);
    this.bytes.write(text, "utf16le");
    this.out = new Uint16Array(this.bytes.buffer, this.bytes.byteOffset, this.n);
    this.stepsMax = this.n * STEPS_PER_CHAR;
    this.searched = new Int32Array(plan.searches);
  }

  run(): MaskedCode | null {
    const { n, out } = this;
    const { special, starts } = this.plan;
    let i = this.firstLine();
    while (i < n) {
      const c = out[i]!; // i < n
      if (c < 128 ? special[c] === 0 : !isSpaceCode(c)) {
        i++;
        continue;
      }
      let next = 0;
      if (c < 128) for (const start of starts[c] ?? []) if ((next = this.begin(start, i))) break;
      if (this.steps > this.stepsMax) return null;
      if (next) i = next;
      else {
        if (c !== LF && isSpaceCode(c)) out[i] = SPACE;
        i++;
      }
    }
    const hole = this.holes[0];
    if (hole) this.open ??= hole.string.open;
    return { text: this.bytes.toString("utf16le"), strings: this.strings, open: this.open };
  }

  /** What only the start of the text can have: what is before the first code mark, or a comment whose mark needs a line start. */
  private firstLine(): number {
    if (this.plan.codeOpen) return this.outside(0);
    const from = firstLineStart(this.text);
    for (const b of this.plan.onFirstLine) {
      if (!this.text.startsWith(b.rule.open.slice(1), from)) continue;
      const end = this.blockEnd(b, from + b.rule.open.length - 1);
      if (end) return this.fill(0, end, SPACE);
    }
    return 0;
  }

  /** Reads what may start at `i`; gives where the reading goes on, or 0 when it does not start here. */
  private begin(start: Start, i: number): number {
    const { text, out } = this;
    switch (start.what) {
      case "string":
        if (!text.startsWith(start.open, i) || (start.follows && !this.follows(start.follows, i))) return 0;
        return this.string(start, i + start.open.length);
      case "line": {
        if (!text.startsWith(start.mark, i) || (start.not !== null && text.startsWith(start.not, i + start.mark.length))) return 0;
        return this.fill(i, this.lineCommentEnd(i), SPACE);
      }
      case "block": {
        if (!text.startsWith(start.rule.open, i)) return 0;
        const end = this.blockEnd(start, i + start.rule.open.length);
        return end && this.fill(i, end, SPACE);
      }
      case "hole":
        return this.holeBracket(out[i], i);
      case "join": {
        const end = out[i + 1] === CR ? i + 2 : i + 1;
        if (out[end] !== LF) return 0;
        out.fill(SPACE, i, end + 1);
        return end + 1;
      }
      case "whole": {
        const m = this.at(start.pattern, i);
        if (!m) return 0;
        this.fill(i + 1, i + m[0].length - 1, MASKED);
        return i + m[0].length;
      }
      case "raw": {
        const m = this.at(start.open, i);
        return m ? this.raw(m[0], start.close.split("$id").join(m.groups?.id ?? ""), i + m[0].length) : 0;
      }
      case "heredoc": {
        const m = this.at(start.open, i);
        if (!m?.groups?.id) return 0;
        this.heredocs.push(m.groups.id);
        return i + m[0].length;
      }
      case "heredocs":
        return this.heredocs.length ? this.heredocBodies(i + 1) : 0;
      case "codeEnd":
        if (!text.startsWith(start.close, i)) return 0;
        this.fill(i, i + start.close.length, SPACE);
        return this.outside(i + start.close.length);
      default: {
        const never: never = start;
        return never;
      }
    }
  }

  private at(re: RegExp, i: number): RegExpExecArray | null {
    re.lastIndex = i;
    return re.exec(this.text);
  }

  /** Masks [from, to) with `code`, line ends kept, and gives `to`. */
  private fill(from: number, to: number, code: number): number {
    const { out } = this;
    let lines = false;
    for (let k = from; k < to; k++) {
      if (out[k] !== LF) out[k] = code;
      else lines = true;
    }
    if (lines && code === MASKED) this.strings.push({ from, to });
    return to;
  }

  private lineEnd(from: number): number {
    const { line } = this;
    if (from < line.from || from > line.end) {
      const end = this.text.indexOf("\n", from);
      line.from = from;
      line.end = end < 0 ? this.n : end;
    }
    return line.end;
  }

  /** A comment ends with its line, or before the mark that ends the code when the line has one. */
  private lineCommentEnd(i: number): number {
    const end = this.lineEnd(i);
    const { codeClose } = this.plan;
    const close = codeClose === null ? -1 : this.text.slice(i, end).indexOf(codeClose);
    return close < 0 ? end : i + close;
  }

  /** The end of a comment whose content starts at `at`. */
  private blockEnd(b: Extract<Start, { what: "block" }>, at: number): number {
    if (at <= (this.searched[b.index] ?? 0)) return 0;
    const { text } = this;
    const { open, close } = b.rule;
    let depth = 1;
    // The next opening mark, for comments that nest: found once, and kept until the reading passes it.
    let inner = b.rule.nested ? text.indexOf(open, at) : -1;
    for (let end = text.indexOf(close, at); end >= 0; end = text.indexOf(close, end + close.length)) {
      for (; inner >= 0 && inner < end; inner = text.indexOf(open, inner + open.length)) depth++;
      const behind = end + close.length;
      if (--depth === 0) return behind;
      if (inner >= 0 && inner < behind) inner = text.indexOf(open, behind);
    }
    this.fail(b.index, this.n, open);
    return 0;
  }

  /** A search for a closing mark went from its start to `end` in vain. `mark`: the opening mark, when the end of the text stopped it. */
  private fail(index: number, end: number, mark: string | null): void {
    this.searched[index] = end;
    if (mark !== null) this.open ??= mark;
  }

  /** Whether what stands before `i` lets a regular expression literal start there. Comments and blanks before it are spaces by now. */
  private follows(what: NonNullable<StringStart["follows"]>, i: number): boolean {
    const { out } = this;
    let last = i - 1;
    while (last >= 0 && (out[last] === SPACE || out[last] === LF)) last--;
    if (last < 0) return true;
    if (what.characters.has(out[last]!)) return true; // 0 <= last < i
    let from = last;
    while (from >= 0 && isNameCode(out[from]!)) from--; // 0 <= from < i
    return from < last && out[from] !== DOT && what.words.has(this.text.slice(from + 1, last + 1));
  }

  /** Masks a string's content from `at` to its closing mark, or to a hole, whose code is then read by the main loop. */
  private string(s: StringStart, at: number): number {
    if (at <= (this.searched[s.index] ?? 0)) return 0;
    const { text, out, n } = this;
    const close = s.close.charCodeAt(0);
    const hole = s.hole && this.holes.length < HOLES_MAX ? s.hole : null;
    const holeStart = hole ? hole[0].charCodeAt(0) : -1;
    let inBrackets = false;
    let k = at;
    for (; k < n; k++) {
      const c = out[k]!; // k < n
      if (hole && c === holeStart && text.startsWith(hole[0], k)) {
        if (s.doubled && text.startsWith(hole[0], k + hole[0].length)) {
          k += 2 * hole[0].length - 1;
          continue;
        }
        this.steps += k - at;
        this.fill(at, k, MASKED);
        this.holes.push({ string: s, close: hole[1].charCodeAt(0), nest: hole[0].charCodeAt(hole[0].length - 1), depth: 0 });
        return k + hole[0].length;
      }
      if (c === s.escape && (c !== close || out[k + 1] === close)) {
        // The next character is text; a line end may be two characters long.
        k += out[k + 1] === CR && out[k + 2] === LF ? 2 : 1;
        continue;
      }
      if (c === close && !inBrackets && text.startsWith(s.close, k)) {
        this.steps += k - at;
        this.fill(at, k, MASKED);
        return k + s.close.length;
      }
      if (c === LF && !s.lines) break;
      if (s.follows) {
        if (c === 91) inBrackets = true;
        else if (c === 93) inBrackets = false;
      }
    }
    const end = Math.min(k, n);
    this.steps += end - at;
    this.fail(s.index, end, end === n && s.lines ? s.open : null);
    return 0;
  }

  /** A bracket of a hole's kind: it nests, or it closes the hole and its string goes on. Nothing when no hole is open. */
  private holeBracket(c: number | undefined, i: number): number {
    const hole = this.holes[this.holes.length - 1];
    if (!hole) return 0;
    if (c === hole.nest) hole.depth++;
    else if (c !== hole.close) return 0;
    else if (hole.depth > 0) hole.depth--;
    else {
      this.holes.pop();
      return this.string(hole.string, i + 1) || i + 1;
    }
    return i + 1;
  }

  /** Masks the content of a raw string from `at` to the closing mark built for it. */
  private raw(open: string, close: string, at: number): number {
    if (this.missing.has(close)) return 0;
    const end = this.text.indexOf(close, at);
    this.steps += (end < 0 ? this.n : end) - at;
    if (end < 0) {
      this.missing.add(close);
      this.open ??= open;
      return 0;
    }
    return this.fill(at, end, MASKED) + close.length;
  }

  /** Masks the texts of the heredocs opened on the line that ends just before `at`, one after the other. */
  private heredocBodies(at: number): number {
    const ids = this.heredocs;
    this.heredocs = [];
    let next = at;
    let from = at;
    for (const id of ids) {
      // Each search may go to the end of the text, and a line can open thousands: past the limit, `run` gives the text up.
      if (this.steps > this.stepsMax) break;
      const line = this.heredocEnd(id, from);
      if (line < 0) continue; // no such line: the mark was something else
      this.fill(from, line, MASKED);
      next = this.text.indexOf(id, line) + id.length;
      from = Math.min(this.lineEnd(next) + 1, this.n);
    }
    return next;
  }

  /** The start of the first line from `from` on that starts with `id` (after blanks), or -1. */
  private heredocEnd(id: string, from: number): number {
    if (this.missing.has(id)) return -1;
    const { text, n } = this;
    for (let line = from; line < n; line = this.lineEnd(line) + 1) {
      let k = line;
      while (k < n && text.charCodeAt(k) !== LF && isSpaceCode(text.charCodeAt(k))) k++;
      if (text.startsWith(id, k) && !isNameCode(text.charCodeAt(k + id.length))) {
        this.steps += k - from;
        return line;
      }
    }
    this.steps += n - from;
    this.missing.add(id);
    return -1;
  }

  /** Masks what is not code from `at` to behind the next mark that starts code (or to the end). */
  private outside(at: number): number {
    const m = this.plan.codeOpen ? this.search(this.plan.codeOpen, at) : null;
    return this.fill(at, m ? m.index + m[0].length : this.n, SPACE);
  }

  private search(re: RegExp, from: number): RegExpExecArray | null {
    re.lastIndex = from;
    return re.exec(this.text);
  }
}

/**
 * The brackets of a masked text: for each opening `(`, `[` or `{`, the offset of its partner (0: it has none, and for every
 * other character). Each kind has its own stack, so a closing bracket takes the last open one of its kind whatever else is
 * open: one that is missing or left over never costs a search.
 */
export function bracketPairs(text: string): Int32Array {
  const pairs = new Int32Array(text.length);
  const round: number[] = [];
  const square: number[] = [];
  const curly: number[] = [];
  const close = (stack: number[], at: number): void => {
    const open = stack.pop();
    if (open !== undefined) pairs[open] = at;
  };
  for (let i = 0; i < text.length; i++) {
    switch (text.charCodeAt(i)) {
      case 40:
        round.push(i);
        break;
      case 41:
        close(round, i);
        break;
      case 91:
        square.push(i);
        break;
      case 93:
        close(square, i);
        break;
      case 123:
        curly.push(i);
        break;
      case 125:
        close(curly, i);
        break;
    }
  }
  return pairs;
}

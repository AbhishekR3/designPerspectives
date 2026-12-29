/**
 * The citation check of BMO's text answers (Wave 1, ★Q1.1). A text answer is a list of statements, each with
 * cites; dp checks every cite against the context pack that was actually sent (after redaction), never against
 * the repository or the model as a whole, and holds back a statement that names something in the material
 * without a valid cite. No LLM is involved: names, ids, paths, decision numbers, numbers and counts are matched
 * by fixed rules (approximate: a paraphrase is missed; see docs/determinism.md).
 *
 * The pack builder (`contextPack.ts`) fills a `CiteIndex` from the same redacted text it places in the blocks.
 *
 * The turn that combines the parts of a split question (Wave 33) has only the parts' own statements as material. It cites them
 * with the kind "answer" ("2.3": part 2, statement 3, counted over the statements shown). Only shown statements go in; a
 * combined statement is never rated above the best one it cites; and what the parts' statements name counts as named material
 * here too (`answerNames`), so a combined statement that names an object without a cite is held back like any other.
 */

import { findIn } from "../import/review.js";
import type { BmoCheckedCite, BmoCite, BmoCitedAnswer, BmoCiteTarget, BmoStatement, BmoStatementStatus } from "../shared/types.js";

/** One excerpt of a file or a section of a Markdown doc, as sent: `lines[0]` is line `first` of the file. */
export interface CiteFile {
  path: string;
  first: number;
  /** The line texts as sent (after redaction, without the `N: ` prefix). */
  lines: string[];
  /** Set for a Markdown doc section: its heading. */
  doc?: { heading: string };
}

/** One attached file of the attached-files block (Wave 16a), as sent. */
export interface CiteAttachment {
  /** The name it is listed under; null when redaction changed it in what was sent (a cite can still use the sha256). */
  name: string | null;
  /** A stored file's sha256 (none for a file on the person's computer). */
  hash?: string;
  /** Its line of the list, as sent ("" when only its contents were placed). */
  line: string;
  /** A text file whose contents were sent: `lines[0]` is line `first` of the file. */
  content?: { first: number; lines: string[] };
}

/** A name, id, path or decision number from the material that a statement may refer to. */
export interface Matchable {
  /** The text matched in a statement. */
  text: string;
  /** What it stands for, shown in `refersTo` (e.g. `model:api`, `file:src/x.ts`, `decision:0003`). */
  ref: string;
  /** Match case-sensitively (short or all-caps names, ids). */
  exactCase: boolean;
}

/** One statement of an earlier part's answer, as sent to the turn that combines the parts (Wave 33). */
export interface CiteAnswer {
  part: number;
  statement: number;
  /** Its text as sent (after redaction, one line). */
  text: string;
  status: BmoStatementStatus;
  /** Its own checked cites, without their quotes. */
  cites: BmoCheckedCite[];
}

/** One message of an observed call (Wave 29), as sent: `lines[0]` is line `first` of the whole message. */
export interface CiteCallLines {
  first: number;
  lines: string[];
}

/** Everything a cite may point at, built by the pack builder from what was placed in the blocks. */
export interface CiteIndex {
  /** Object (element or relationship) ids that appear in a sent model block, with what the chip shows and the text sent about it. */
  objects: Map<string, { name: string; kind: string; text: string }>;
  /** Object id → its note as sent (the notes block, REC-03). */
  notes: Map<string, string>;
  /** Sticky note id → its text as sent and the key of its diagram (absent in an index made before Wave 2b: none sent). */
  stickies?: Map<string, { text: string; diagram: string }>;
  /** Comment thread id → the thread as sent (absent: none sent). A cite to a thread that is not here is refused. */
  comments?: Map<string, string>;
  /**
   * Attached files (Wave 16a): a stored file by its sha256, a file on the person's computer by `local:<n>` (its path is never
   * sent). Absent: none sent.
   */
  attachments?: Map<string, CiteAttachment>;
  /** The help task only: help section ID (`README.md#install`) → its heading and the text sent. A `doc` cite resolves here, not to a file. */
  help?: Map<string, { heading: string; text: string }>;
  /** Code excerpts and doc sections sent (a path may have several). */
  files: CiteFile[];
  /** Decision id ("0003") → its title and the text sent. */
  decisions: Map<string, { title: string; text: string }>;
  /** Scan fact id → the fact line sent. */
  facts: Map<string, string>;
  /** The combine turn only (Wave 33): "2.3" → that statement of an earlier part. Absent: the kind "answer" is not known here. */
  answers?: Map<string, CiteAnswer>;
  /** An observed call only (Wave 29): what of its two messages was sent. Absent: the kind "call" is not known here. */
  call?: { request?: CiteCallLines; reply?: CiteCallLines };
  /** Names, ids, paths and decision numbers a statement may refer to. */
  names: Matchable[];
  /** Decision ids ("0003") that are named by the material although no record was sent (the combine turn). */
  namedDecisions?: ReadonlySet<string>;
  /** Numbers that appear in sent field values and excerpt content (not line prefixes, headers or ids). */
  numbers: Set<string>;
}

/** The answer as BMO wrote it (after the schema check). */
export interface CitedAnswerInput {
  statements: { text: string; cites: BmoCite[] }[];
  unknowns: string[];
}

export interface VerifyOptions {
  /** The template, `id@version`. */
  template: string;
  /** Whether an id exists in the model version the prompt was built from (for a clearer "not in this version" message). */
  inVersion?: (id: string) => boolean;
}

export type { BmoCitedAnswer };

// ------------------------------------------------------------------ one cite

const NOT_SENT = "not in the material sent";
const NOT_IN_VERSION = "not in this version of the model";
const QUOTE_MISSING = "the quote is not in the cited material";

/** Whitespace normalised (runs of spaces, tabs and line breaks become one space) and trimmed. */
export const squashSpace = (s: string): string => s.replace(/\s+/g, " ").trim();

/** The cite as written, with only the fields of the contract (nothing else BMO may have added is carried on). */
function copyOf(c: BmoCite): BmoCite {
  const out: BmoCite = { kind: c.kind, ref: c.ref };
  if (c.lines !== undefined) out.lines = c.lines;
  if (c.quote !== undefined) out.quote = c.quote;
  return out;
}
const bad = (c: BmoCite, problem: string): BmoCheckedCite => ({ ...copyOf(c), ok: false, problem });
const good = (c: BmoCite, target?: BmoCiteTarget): BmoCheckedCite => ({ ...copyOf(c), ok: true, ...(target ? { target } : {}) });

/** The quote to look for, or undefined when there is none (an empty or blank quote counts as none). */
const quoteOf = (c: BmoCite): string | undefined => (typeof c.quote === "string" && c.quote.trim() ? c.quote : undefined);

/** Whether `quote` is in `text` (spaces and letter case ignored, may span lines). */
const inText = (text: string, quote: string): boolean => findIn(text.split("\n"), 1, quote) !== null;

const squashed = new WeakMap<CiteIndex, Map<string, string>>();
const SQUASHED_MAX = 8;

/** `inText` for the text of an object, which can be that of a whole system: an answer has hundreds of cites of it, so the last few texts are squashed once. */
function inObject(idx: CiteIndex, text: string, quote: string): boolean {
  let texts = squashed.get(idx);
  if (!texts) squashed.set(idx, (texts = new Map()));
  let s = texts.get(text);
  if (s === undefined) {
    if (texts.size >= SQUASHED_MAX) texts.clear();
    texts.set(text, (s = squashSpace(text).toLowerCase()));
  }
  return s.includes(squashSpace(quote).toLowerCase());
}

/** The decision id ("0003") a ref names: "3", "0003", "ADR-3", "decision 3", "0003-use-a-queue.md"; null for anything else. */
export function decisionId(ref: string): string | null {
  const m = /^(?:adr|decision)?[\s#-]*0*(\d{1,6})(?:-[\p{L}\p{N}_.-]*)?$/iu.exec(squashSpace(ref));
  return m ? m[1]!.padStart(4, "0") : null;
}

/**
 * "a" or "a-b" (spaces and an en dash allowed) as [a, b] with 1 ≤ a ≤ b, or null. Trimmed first, so no two runs of white
 * space meet in the pattern: the same results as the older `/^\s*(\d{1,6})\s*(?:[-–]\s*(\d{1,6}))?\s*$/`, in linear time.
 */
function parseLines(s: string): [number, number] | null {
  const m = /^(\d{1,6})(?:\s*[-–]\s*(\d{1,6}))?$/.exec(s.trim());
  if (!m) return null;
  const a = Number(m[1]);
  const b = m[2] === undefined ? a : Number(m[2]);
  return a >= 1 && b >= a ? [a, b] : null;
}

/**
 * A file or doc ref as BMO may write it: `src/x.ts`, `./src/x.ts`, `src/x.ts:10-20`, `docs/a.md § Heading`, or the
 * block title itself (`### docs/a.md § Heading (lines 3-9)`, `### src/x.ts (first 400 of 900 lines; 2 values hidden)`).
 * Only the path, the heading and the lines are taken: a size note in brackets at the end is dropped.
 */
export function parseFileRef(ref: string): { path: string; heading?: string; lines?: string } {
  let r = squashSpace(ref).replace(/^#{1,6}\s+/, "");
  let lines: string | undefined;
  const lm = /\s*\(lines? (\d{1,6}(?:\s*[-–]\s*\d{1,6})?)\)$/i.exec(r);
  if (lm) {
    lines = lm[1];
    r = r.slice(0, lm.index);
  } else {
    // The size note of a code excerpt's title: `(120 lines)`, `(first 400 of 900 lines; 2 values hidden)`.
    const sm = /\s*\([^()]*\blines?\b[^()]*\)$/i.exec(r);
    if (sm) r = r.slice(0, sm.index);
  }
  let heading: string | undefined;
  const sm = /^(.*?)\s*§\s*(.*)$/.exec(r);
  if (sm) {
    r = sm[1]!;
    heading = sm[2]!.trim() || undefined;
  }
  if (lines === undefined) {
    const cm = /^(.*\S):(\d{1,6}(?:-\d{1,6})?)$/.exec(r);
    if (cm) {
      r = cm[1]!;
      lines = cm[2];
    }
  }
  return { path: r.replace(/^(\.\/)+/, ""), ...(heading ? { heading } : {}), ...(lines !== undefined ? { lines } : {}) };
}

const lastLine = (f: CiteFile): number => f.first + Math.max(f.lines.length, 1) - 1;
const fileTarget = (path: string, from: number, to: number): BmoCiteTarget => ({ to: "file", path, from, to_: to });

/** Excerpts of one file without a gap between them, as one text: parts of a file are sent one by one, and lines are cited across them. */
function joined(excerpts: readonly CiteFile[]): CiteFile[] {
  const out: CiteFile[] = [];
  for (const f of [...excerpts].sort((a, b) => a.first - b.first)) {
    const before = out.at(-1);
    if (before && f.first <= lastLine(before) + 1) out[out.length - 1] = { ...before, lines: [...before.lines, ...f.lines.slice(lastLine(before) + 1 - f.first)] };
    else out.push(f);
  }
  return out;
}

function checkFile(c: BmoCite, idx: CiteIndex): BmoCheckedCite {
  const ref = parseFileRef(c.ref);
  let excerpts = idx.files.filter((f) => f.path === ref.path);
  // A path that was not sent (one the file gate closes never is) fails here, whatever the lines or quote say.
  if (excerpts.length === 0) return bad(c, NOT_SENT);
  if (c.kind === "doc" && excerpts.some((f) => f.doc)) excerpts = excerpts.filter((f) => f.doc);
  if (ref.heading) {
    const h = squashSpace(ref.heading).toLowerCase();
    excerpts = excerpts.filter((f) => f.doc && squashSpace(f.doc.heading).toLowerCase() === h);
    if (excerpts.length === 0) return bad(c, `the section "${ref.heading}" was not sent`);
  }
  const linesText = c.lines ?? ref.lines;
  let range: [number, number] | null = null;
  if (linesText !== undefined) {
    range = parseLines(linesText);
    if (!range) return bad(c, `"${linesText}" is not a line or a range of lines`);
  }
  const holds = (all: readonly CiteFile[], [from, to]: readonly [number, number]) => all.filter((f) => f.lines.length > 0 && f.first <= from && to <= lastLine(f));
  let within = range ? holds(excerpts, range) : excerpts;
  if (range && within.length === 0) within = holds(joined(excerpts), range);
  if (within.length === 0) return bad(c, range![0] === range![1] ? `line ${range![0]} was not sent` : `lines ${range![0]}-${range![1]} were not sent`);
  const quote = quoteOf(c);
  if (quote === undefined) {
    const f = within[0]!;
    return good(c, range ? fileTarget(f.path, range[0], range[1]) : fileTarget(f.path, f.first, lastLine(f)));
  }
  for (const f of within) {
    const [a, b] = range ?? [f.first, lastLine(f)];
    const at = findIn(f.lines.slice(a - f.first, b - f.first + 1), a, quote);
    if (at !== null) return good(c, range ? fileTarget(f.path, a, b) : fileTarget(f.path, at, at));
  }
  return bad(c, QUOTE_MISSING);
}

/** The help task's `doc` cite: the ref is a help section ID that was sent (`doc:` in front is tolerated); a quote must be in that section's text. */
function checkHelp(c: BmoCite, help: NonNullable<CiteIndex["help"]>): BmoCheckedCite {
  const id = squashSpace(typeof c.ref === "string" ? c.ref : "").replace(/^doc:\s*/i, "");
  const s = help.get(id);
  if (!s) return bad(c, NOT_SENT);
  const quote = quoteOf(c);
  if (quote !== undefined && !inText(s.text, quote)) return bad(c, QUOTE_MISSING);
  return good(c, { to: "doc", id, heading: s.heading });
}

function objectTarget(idx: CiteIndex, id: string): BmoCiteTarget {
  const o = idx.objects.get(id);
  return { to: "object", id, name: o?.name ?? id, kind: o?.kind ?? "object" };
}

/** A sticky note's ID as a cite writes it ("st-1", "sticky: st-1"). */
const stickyId = (ref: string): string => squashSpace(ref).replace(/^sticky:\s*/i, "");
/** A comment thread's ID as a cite writes it ("c-1", "comment: c-1", "thread c-1"). */
const commentId = (ref: string): string => squashSpace(ref).replace(/^(?:comment:|thread)\s*/i, "");

const AMBIGUOUS_ATTACHMENT = "more than one attached file that was sent has that name: cite it by its sha256";

/**
 * What an attachment cite names, as BMO may write it: the name (in quotes or not), "attachment: <name>", the sha256 (or
 * "sha256 <hash>"), or the title of its contents (`### Attached file "x.md" (sha256 …; 20 lines)`). The ref as written comes
 * first, then without a note in brackets at its end.
 */
function attachmentRefs(ref: string): string[] {
  const r = squashSpace(ref)
    .replace(/^#{1,6}\s+/, "")
    .replace(/^(?:attachment|attached file|attached-files)\s*:?\s*/i, "");
  const unquoted = (s: string) => s.replace(/^"(.*)"$/s, "$1").replace(/^'(.*)'$/s, "$1");
  const out = [unquoted(r)];
  const plain = r.replace(/\s*\([^()]*\)$/, "");
  if (plain !== r) out.push(unquoted(plain));
  return [...new Set(out.filter(Boolean))];
}

const HEX_REF = /^(?:sha256[:\s]*)?([0-9a-f]{8,64})$/i;

/**
 * The attached file a cite names among those sent: by its sha256 (or its first 8 or more hex digits, when only one sent file
 * starts with them), else by its name (letter case ignored, when only one sent file has it); "ambiguous" when more than one
 * matches, null when none does.
 */
function findAttachment(ref: string, files: ReadonlyMap<string, CiteAttachment>): { key: string; file: CiteAttachment } | "ambiguous" | null {
  for (const r of attachmentRefs(ref)) {
    const hex = HEX_REF.exec(r)?.[1]?.toLowerCase();
    if (hex) {
      const hits = [...files].filter(([, a]) => a.hash?.startsWith(hex));
      if (hits.length === 1) return { key: hits[0]![0], file: hits[0]![1] };
      if (hits.length > 1) return "ambiguous";
    }
    const name = r.toLowerCase();
    const named = [...files].filter(([, a]) => a.name !== null && squashSpace(a.name).toLowerCase() === name);
    if (named.length === 1) return { key: named[0]![0], file: named[0]![1] };
    if (named.length > 1) return "ambiguous";
  }
  return null;
}

/** The name an attachment chip shows: the name as listed, or "(name hidden)" when redaction changed it in what was sent. */
const HIDDEN_NAME = "(name hidden)";

/** An attachment cite: the file must have been listed or its contents sent; lines only within the contents sent; a quote in
 *  the cited lines, the contents or the file's line of the list. */
function checkAttachment(c: BmoCite, files: ReadonlyMap<string, CiteAttachment> | undefined): BmoCheckedCite {
  const found = files ? findAttachment(typeof c.ref === "string" ? c.ref : "", files) : null;
  if (found === "ambiguous") return bad(c, AMBIGUOUS_ATTACHMENT);
  if (!found) return bad(c, NOT_SENT);
  const a = found.file;
  const target = (lines?: [number, number]): BmoCiteTarget => ({
    to: "attachment",
    name: a.name ?? HIDDEN_NAME,
    ...(a.hash ? { hash: a.hash } : {}),
    ...(lines ? { from: lines[0], to_: lines[1] } : {}),
  });
  const quote = quoteOf(c);
  if (c.lines !== undefined) {
    const range = parseLines(c.lines);
    if (!range) return bad(c, `"${c.lines}" is not a line or a range of lines`);
    const f = a.content;
    if (!f || !f.lines.length || range[0] < f.first || range[1] > f.first + f.lines.length - 1)
      return bad(c, range[0] === range[1] ? `line ${range[0]} was not sent` : `lines ${range[0]}-${range[1]} were not sent`);
    if (quote === undefined) return good(c, target(range));
    return findIn(f.lines.slice(range[0] - f.first, range[1] - f.first + 1), range[0], quote) !== null ? good(c, target(range)) : bad(c, QUOTE_MISSING);
  }
  if (quote === undefined) return good(c, target());
  const at = a.content ? findIn(a.content.lines, a.content.first, quote) : null;
  if (at !== null) return good(c, target([at, at]));
  return inText(a.line, quote) ? good(c, target()) : bad(c, QUOTE_MISSING);
}

/** The number of an earlier statement as a cite writes it ("2.3", "answer 2.3", "[2.3]"), or null. */
function answerKey(ref: string): string | null {
  const m = /^\[?(?:(?:answer|statement)[\s:#]*)?(\d{1,3})\.(\d{1,3})\]?$/i.exec(squashSpace(ref));
  return m ? `${Number(m[1])}.${Number(m[2])}` : null;
}

/** A cite of an earlier part's statement (Wave 33): it must have been sent; the target carries that statement's own cites. */
function checkAnswer(c: BmoCite, answers: NonNullable<CiteIndex["answers"]>): BmoCheckedCite {
  const key = answerKey(typeof c.ref === "string" ? c.ref : "");
  const a = key === null ? undefined : answers.get(key);
  if (!a) return bad(c, NOT_SENT);
  const quote = quoteOf(c);
  if (quote !== undefined && !inText(a.text, quote)) return bad(c, QUOTE_MISSING);
  return good(c, { to: "answer", part: a.part, statement: a.statement, text: a.text, cites: a.cites });
}

/** Which message of an observed call a cite names ("request", "the reply", "call: response"), or null. */
function callSide(ref: string): "request" | "reply" | null {
  const r = squashSpace(ref)
    .toLowerCase()
    .replace(/^#{1,6} /, "")
    .replace(/^call: ?/, "")
    .replace(/^the /, "");
  return r === "request" ? "request" : r === "reply" || r === "response" ? "reply" : null;
}

/** A cite of an observed call (Wave 29): lines only among those sent, a quote in the cited lines, or in what was sent of that message. It has no place to open. */
function checkCall(c: BmoCite, call: NonNullable<CiteIndex["call"]>): BmoCheckedCite {
  const side = callSide(typeof c.ref === "string" ? c.ref : "");
  const m = side && call[side];
  if (!m) return bad(c, NOT_SENT);
  let { first, lines } = m;
  if (c.lines !== undefined) {
    const range = parseLines(c.lines);
    if (!range) return bad(c, `"${c.lines}" is not a line or a range of lines`);
    const [from, to] = range;
    if (from < first || to > first + lines.length - 1) return bad(c, from === to ? `line ${from} was not sent` : `lines ${from}-${to} were not sent`);
    lines = lines.slice(from - first, to - first + 1);
    first = from;
  }
  const quote = quoteOf(c);
  return quote === undefined || findIn(lines, first, quote) !== null ? good(c) : bad(c, QUOTE_MISSING);
}

/**
 * Check one cite against the material that was sent. A cite holds only when what it points at was in a block
 * of this prompt and its quote (if any) is inside that item: a quote is never looked for anywhere else, so text
 * that only looks like a cite (in a code comment, a doc or a description) counts for nothing. The target comes
 * from the index, never from the cite, and is never a URL.
 */
export function checkCite(c: BmoCite, idx: CiteIndex, opts: VerifyOptions): BmoCheckedCite {
  const quote = quoteOf(c);
  const ref = typeof c.ref === "string" ? c.ref : "";
  switch (c.kind) {
    case "model": {
      const id = squashSpace(ref).replace(/^(?:model|element|relationship):\s*/i, "");
      const o = idx.objects.get(id);
      if (!o) return bad(c, opts.inVersion && !opts.inVersion(id) ? NOT_IN_VERSION : NOT_SENT);
      if (quote !== undefined && !inObject(idx, o.text, quote)) return bad(c, QUOTE_MISSING);
      return good(c, objectTarget(idx, id));
    }
    case "note": {
      const id = squashSpace(ref).replace(/^(?:note|model):\s*/i, "");
      const text = idx.notes.get(id);
      if (text === undefined) return bad(c, opts.inVersion && !opts.inVersion(id) ? NOT_IN_VERSION : NOT_SENT);
      if (quote !== undefined && !inText(text, quote)) return bad(c, QUOTE_MISSING);
      return good(c, objectTarget(idx, id));
    }
    case "decision": {
      const id = decisionId(ref);
      const d = id === null ? undefined : idx.decisions.get(id);
      if (!d || id === null) return bad(c, NOT_SENT);
      if (quote !== undefined && !inText(d.text, quote)) return bad(c, QUOTE_MISSING);
      return good(c, { to: "decision", id, title: d.title });
    }
    case "fact": {
      const id = squashSpace(ref);
      const line = idx.facts.get(id);
      if (line === undefined) return bad(c, NOT_SENT);
      if (quote !== undefined && !inText(line, quote)) return bad(c, QUOTE_MISSING);
      return good(c); // a scan fact has no place of its own to open
    }
    case "sticky": {
      const id = stickyId(ref);
      const st = idx.stickies?.get(id);
      if (!st) return bad(c, NOT_SENT);
      if (quote !== undefined && !inText(st.text, quote)) return bad(c, QUOTE_MISSING);
      return good(c, { to: "sticky", id, diagram: st.diagram });
    }
    case "comment": {
      const id = commentId(ref);
      const text = idx.comments?.get(id);
      if (text === undefined) return bad(c, NOT_SENT);
      if (quote !== undefined && !inText(text, quote)) return bad(c, QUOTE_MISSING);
      return good(c, { to: "comment", id });
    }
    case "attachment":
      return checkAttachment(c, idx.attachments);
    case "answer":
      if (idx.answers) return checkAnswer(c, idx.answers);
      return bad(c, "not a kind of cite dp knows");
    case "call":
      if (idx.call) return checkCall(c, idx.call);
      return bad(c, "not a kind of cite dp knows");
    case "doc":
      if (idx.help) return checkHelp(c, idx.help);
      return checkFile(c, idx);
    case "file":
      return checkFile(c, idx);
    default:
      return bad(c, "not a kind of cite dp knows");
  }
}

/**
 * What a checked cite points at, as the refs the evaluation cases use (`eval.ts`): `model:ID` (a note cite also gives
 * `note:ID`), `file:PATH` (code excerpts and doc sections alike), `decision:NNNN`, `fact:ID`, `sticky:ID`, `comment:ID`,
 * `attachment:SHA256` and `attachment:NAME` (a stored file gives both; a file on the person's computer its name), `answer:2.3`,
 * `call:request` and `call:reply`.
 * An accepted cite gives the target dp found; a failed one gives what it names as written, so a cite of something that was never sent is still seen.
 */
export function citeKeys(c: BmoCheckedCite): string[] {
  const ref = typeof c.ref === "string" ? c.ref : "";
  const t = c.ok ? c.target : undefined;
  if (t?.to === "object") return c.kind === "note" ? [`note:${t.id}`, `model:${t.id}`] : [`model:${t.id}`];
  if (t?.to === "file") return [`file:${t.path}`];
  if (t?.to === "doc") return [`doc:${t.id}`];
  if (t?.to === "decision") return [`decision:${t.id}`];
  if (t?.to === "sticky") return [`sticky:${t.id}`];
  if (t?.to === "comment") return [`comment:${t.id}`];
  if (t?.to === "attachment") return [...(t.hash ? [`attachment:${t.hash}`] : []), `attachment:${t.name}`];
  if (t?.to === "answer") return [`answer:${t.part}.${t.statement}`];
  switch (c.kind) {
    case "model": {
      const id = squashSpace(ref).replace(/^(?:model|element|relationship):\s*/i, "");
      return id ? [`model:${id}`] : [];
    }
    case "note": {
      const id = squashSpace(ref).replace(/^(?:note|model):\s*/i, "");
      return id ? [`note:${id}`, `model:${id}`] : [];
    }
    case "file":
    case "doc": {
      // A help section ID has a "#" (`README.md#install`), a path never does.
      const p = c.kind === "doc" && /^(?:doc:\s*)?[^\s#]+#\S/i.test(squashSpace(ref)) ? squashSpace(ref).replace(/^doc:\s*/i, "") : parseFileRef(ref).path;
      return p ? [c.kind === "doc" && p.includes("#") ? `doc:${p}` : `file:${p}`] : [];
    }
    case "decision": {
      const id = decisionId(ref) ?? squashSpace(ref);
      return id ? [`decision:${id}`] : [];
    }
    case "fact": {
      const id = squashSpace(ref);
      return id ? [`fact:${id}`] : [];
    }
    case "sticky": {
      const id = stickyId(ref);
      return id ? [`sticky:${id}`] : [];
    }
    case "comment": {
      const id = commentId(ref);
      return id ? [`comment:${id}`] : [];
    }
    case "attachment": {
      const r = attachmentRefs(ref)[0];
      if (!r) return [];
      const hex = HEX_REF.exec(r)?.[1];
      return [`attachment:${hex && hex.length === 64 ? hex.toLowerCase() : r}`];
    }
    case "answer": {
      const key = answerKey(ref) ?? squashSpace(ref);
      return key ? [`answer:${key}`] : [];
    }
    case "call": {
      const side = callSide(ref) ?? squashSpace(ref);
      return side ? [`call:${side}`] : [];
    }
    default:
      return [];
  }
}

/**
 * Why a cite failed, in three kinds the evaluation counts: "forged" (what it points at, or the section or lines, was not
 * sent), "misquoted" (the place was sent, the quote is not in it), "malformed" (lines that are not a range, a kind dp does
 * not know). Null for an accepted cite.
 */
export function citeFailure(c: BmoCheckedCite): "forged" | "misquoted" | "malformed" | null {
  if (c.ok) return null;
  const p = c.problem ?? "";
  if (p === QUOTE_MISSING) return "misquoted";
  if (p === NOT_SENT || p === NOT_IN_VERSION || /^the section ".*" was not sent$/s.test(p) || /^lines? \d+(?:-\d+)? (?:was|were) not sent$/.test(p)) return "forged";
  return "malformed";
}

// ------------------------------------------------------------------ what a statement refers to

const BEFORE = "(?<![\\p{L}\\p{N}_])";
const AFTER = "(?![\\p{L}\\p{N}_])";
const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");

interface Pattern {
  /** The name as `sameCase` writes it: a statement that does not hold it needs no expression, and a large model has thousands. */
  has: string;
  re: () => RegExp;
  ref: string;
}

/** Letter case taken out, for a first look: whatever an expression with the flag `i` takes for the same is the same here. */
const sameCase = (s: string): string => s.toLowerCase().toUpperCase();

/** Short names (4 characters or fewer) and all-caps names match with their exact case; others in any case. */
function exactCase(text: string, given: boolean): boolean {
  return given || [...text].length <= 4 || (/\p{L}/u.test(text) && text === text.toUpperCase());
}

/** The pattern of one name: the whole name (spaces may be any run of whitespace), not inside a longer word. `text` is already squashed. */
const termRe = (text: string, caseSensitive: boolean): RegExp => new RegExp(`${BEFORE}${escapeRe(text).replace(/ /g, "\\s+")}${AFTER}`, caseSensitive ? "u" : "iu");

/**
 * Whether `text` names `term` as a whole term, letter case ignored, by the same rules as `refersTo` (whitespace squashed,
 * no letter, digit or underscore just before or after it): "FRAUD-CLIENT.TS" names "fraud-client.ts", "fraud-clients" does not.
 */
export function mentionsTerm(text: string, term: string): boolean {
  const t = squashSpace(term);
  return t !== "" && termRe(t, false).test(squashSpace(text));
}

const patternCache = new WeakMap<CiteIndex, Pattern[]>();
const numberCache = new WeakMap<CiteIndex, Set<string>>();

/** The fixed patterns of an index: its names, ids and paths, plus the object names and ids, sent paths, unique basenames and long decision titles. */
function patternsOf(idx: CiteIndex): Pattern[] {
  const cached = patternCache.get(idx);
  if (cached) return cached;
  const out: Pattern[] = [];
  const seen = new Set<string>();
  const add = (raw: string, ref: string, exact: boolean) => {
    const text = squashSpace(raw);
    if ([...text].length < 2) return; // names under 2 characters are ignored
    const cs = exactCase(text, exact);
    const key = `${cs ? "c" : "i"}\u0000${cs ? text : text.toLowerCase()}\u0000${ref}`;
    if (seen.has(key)) return;
    seen.add(key);
    let re: RegExp | undefined;
    out.push({ has: sameCase(text), re: () => (re ??= termRe(text, cs)), ref });
  };
  for (const m of idx.names) add(m.text, m.ref, m.exactCase);
  for (const [id, o] of [...idx.objects].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    if (id.length >= 3) add(id, `model:${id}`, true);
    add(o.name, `model:${id}`, false);
  }
  const paths = [...new Set(idx.files.map((f) => f.path))].sort();
  const baseCount = new Map<string, number>();
  const baseOf = (p: string) => p.slice(p.lastIndexOf("/") + 1);
  for (const p of paths) baseCount.set(baseOf(p), (baseCount.get(baseOf(p)) ?? 0) + 1);
  for (const p of paths) {
    add(p, `file:${p}`, true);
    const base = baseOf(p);
    // A basename counts only when no other sent file has it and it has a dot (so "index" or "Makefile" alone do not).
    if (base !== p && base.includes(".") && baseCount.get(base) === 1) add(base, `file:${p}`, true);
  }
  for (const [id, d] of [...idx.decisions].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    if (squashSpace(d.title).split(" ").length >= 3) add(d.title, `decision:${id}`, false);
  }
  // An attached file's name, when it has a dot (like a file's basename: "runbook.md", not "Plan").
  for (const [key, a] of [...(idx.attachments ?? [])].sort(([x], [y]) => (x < y ? -1 : x > y ? 1 : 0))) {
    if (a.name !== null && a.name.includes(".")) add(a.name, `attachment:${key}`, true);
  }
  patternCache.set(idx, out);
  return out;
}

const numberKey = (s: string): string => s.replace(/,/g, "");

function numbersOf(idx: CiteIndex): Set<string> {
  let s = numberCache.get(idx);
  if (!s) {
    s = new Set([...idx.numbers].map(numberKey));
    numberCache.set(idx, s);
  }
  return s;
}

/** Units that let a single digit count as a number ("5 ms", "3GB", "2x"). */
const UNITS = new Set(
  (
    "% percent ms msec s sec secs second seconds min mins minute minutes h hr hrs hour hours d day days week weeks month months year years " +
    "b kb mb gb tb pb kib mib gib tib k m x rps qps tps req reqs request requests token tokens cpu cpus vcpu vcpus core cores " +
    "replica replicas instance instances node nodes pod pods user users"
  ).split(" "),
);
const CURRENCY = new Set(["$", "€", "£", "¥"]);

const NUMBER_RE = /(?<![\p{L}\p{N}_./:#-])(\d[\d,]*(?:\.\d+)?)(%|\p{L}{1,8})?(?![\p{L}\p{N}_])/gu;
const DECISION_RE = /(?<![\p{L}\p{N}_])(?:ADR|decision)[\s#-]*0*(\d{1,6})(?![\p{L}\p{N}_])/giu;
const COUNT_RE =
  /(?<![\p{L}\p{N}_])(\d+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\s+(containers?|components?|systems?|people|persons?|relationships?|files?|decisions?|services?)(?![\p{L}\p{N}_])/giu;

/**
 * What a statement names from the material, by fixed rules (approximate; it leans to finding too much, so a
 * claim is held back rather than shown unchecked): object and relationship names and ids, sent paths (and a
 * unique basename with a dot), long decision titles, decision numbers ("ADR-3", "decision 0003") that exist,
 * numbers that appear in the material (a single digit only with a unit or a currency sign), and counts of things
 * ("three containers"), which always count. Returns refs such as `model:api`, `file:src/x.ts`, `decision:0003`,
 * `number:250`, `count:three containers`, in the order they appear.
 */
export function refersTo(text: string, idx: CiteIndex): string[] {
  const t = squashSpace(text);
  const hits = new Map<string, number>();
  const hit = (ref: string, pos: number) => {
    const p = hits.get(ref);
    if (p === undefined || pos < p) hits.set(ref, pos);
  };
  const flat = sameCase(t);
  for (const p of patternsOf(idx)) {
    const m = flat.includes(p.has) ? p.re().exec(t) : null;
    if (m) hit(p.ref, m.index);
  }
  for (const m of t.matchAll(DECISION_RE)) {
    const id = m[1]!.padStart(4, "0");
    if (idx.decisions.has(id) || idx.namedDecisions?.has(id)) hit(`decision:${id}`, m.index);
  }
  const nums = numbersOf(idx);
  for (const m of t.matchAll(NUMBER_RE)) {
    // The commas at its end dropped, as `.replace(/,+$/, "")` dropped them, in time linear in a run of commas.
    let cut = m[1]!.length;
    while (cut > 0 && m[1]!.charCodeAt(cut - 1) === 44) cut--; // ","
    const raw = m[1]!.slice(0, cut);
    const suffix = m[2];
    if (suffix !== undefined && !UNITS.has(suffix.toLowerCase())) continue; // "2nd", "4xx", "3d"-like words
    const end = m.index + raw.length;
    // A list marker ("1." or "2)" at the start) is not a number of the material.
    if (m.index === 0 && suffix === undefined && (t[end] === "." || t[end] === ")")) continue;
    const key = numberKey(raw);
    if (/^\d$/.test(key)) {
      const unitAfter = /^\s+(\p{L}+|%)/u.exec(t.slice(end));
      const withUnit = suffix !== undefined || CURRENCY.has(t[m.index - 1] ?? "") || (!!unitAfter && UNITS.has(unitAfter[1]!.toLowerCase()));
      if (!withUnit) continue;
    }
    if (nums.has(key)) hit(`number:${key}`, m.index);
  }
  for (const m of t.matchAll(COUNT_RE)) hit(`count:${m[0].replace(/\s+/g, " ").toLowerCase()}`, m.index);
  return [...hits].sort((a, b) => a[1] - b[1] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)).map(([ref]) => ref);
}

// ------------------------------------------------------------------ the whole answer

/** The statuses that are held back (listed under "N claims without a valid citation", not shown in the answer). */
export const HELD_BACK: ReadonlySet<BmoStatementStatus> = new Set<BmoStatementStatus>(["no-citation", "bad-cite"]);

/**
 * A statement whose cites all hold, by what they point at (Wave 33): one that rests on earlier statements only is as good as the
 * best of them. With general remarks only there is no source behind it at all: it is general itself, or held back as one without a
 * citation when it names something of the material.
 */
function ratedBy(cites: readonly BmoCheckedCite[], refs: readonly string[], idx: CiteIndex): BmoStatementStatus {
  const earlier = cites.flatMap((c) => (c.target?.to === "answer" ? [idx.answers?.get(`${c.target.part}.${c.target.statement}`)?.status] : []));
  if (earlier.length < cites.length || earlier.includes("cited")) return "cited";
  if (earlier.includes("partly-cited")) return "partly-cited";
  return refs.length > 0 ? "no-citation" : "general";
}

/**
 * Check every statement of an answer (★Q1.1): cited (every cite holds), partly cited (some hold), general (no
 * cite and names nothing in the material), no citation (names something, no cite) and bad cite (cites, none
 * holds). The last two are held back. Whether a cite covers everything a statement names is not checked. A
 * statement with no text is left out (its index is kept by the others). `unknowns` are BMO's questions back and
 * are not checked.
 */
export function verifyAnswer(a: CitedAnswerInput, idx: CiteIndex, opts: VerifyOptions): BmoCitedAnswer {
  const shown: BmoStatement[] = [];
  const heldBack: BmoStatement[] = [];
  a.statements.forEach((s, index) => {
    const text = typeof s.text === "string" ? s.text.trim() : "";
    if (!text) return;
    const cites = (Array.isArray(s.cites) ? s.cites : []).map((c) => checkCite(c, idx, opts));
    const refs = refersTo(text, idx);
    const valid = cites.filter((c) => c.ok).length;
    const status: BmoStatementStatus = cites.length > 0 ? (valid === cites.length ? ratedBy(cites, refs, idx) : valid > 0 ? "partly-cited" : "bad-cite") : refs.length > 0 ? "no-citation" : "general";
    (HELD_BACK.has(status) ? heldBack : shown).push({ index, text, status, cites, refersTo: refs });
  });
  const unknowns = a.unknowns.map((u) => u.trim()).filter(Boolean);
  const count = (st: BmoStatementStatus) => shown.filter((s) => s.status === st).length;
  return {
    template: opts.template,
    shown,
    heldBack,
    unknowns,
    counts: { total: shown.length + heldBack.length, cited: count("cited"), partly: count("partly-cited"), general: count("general"), heldBack: heldBack.length },
  };
}

/** "N of M statements cited" (N counts fully cited statements only). */
export const citedCountText = (c: BmoCitedAnswer["counts"]): string => `${c.cited} of ${c.total} statement${c.total === 1 ? "" : "s"} cited`;

/** A cite as a short plain-text mark: `[model: api]`, `[src/x.ts:10-20]`, `[decision 0003]`, `[note: api]`, `[fact: f12]`, `[sticky: st-1]`, `[comment: c-1]`, `[attachment: runbook.md:3-5]`, `[answer 2.3]`, `[Reply, lines 1-6]`. */
export function citeMark(c: BmoCheckedCite): string {
  const t = c.target;
  if (c.kind === "call") return `[${c.ref === "reply" ? "Reply" : c.ref === "request" ? "Request" : squashSpace(c.ref)}${c.lines ? `, ${c.lines.includes("-") ? "lines" : "line"} ${c.lines}` : ""}]`;
  if (t?.to === "object") return c.kind === "note" ? `[note: ${t.id}]` : `[model: ${t.id}]`;
  if (t?.to === "file") return `[${t.path}:${t.from === t.to_ ? t.from : `${t.from}-${t.to_}`}]`;
  if (t?.to === "decision") return `[decision ${t.id}]`;
  if (t?.to === "sticky") return `[sticky: ${t.id}]`;
  if (t?.to === "comment") return `[comment: ${t.id}]`;
  if (t?.to === "attachment") return `[attachment: ${t.name}${t.from !== undefined ? `:${t.from === t.to_ ? t.from : `${t.from}-${t.to_}`}` : ""}]`;
  if (t?.to === "answer") return `[answer ${t.part}.${t.statement}]`;
  return `[${c.kind}: ${squashSpace(c.ref)}]`;
}

// ------------------------------------------------------------------ the parts' answers as material (Wave 33)

/** What the combine turn is made of: per answered part its number, what it covered and its answer as dp checked it. */
export interface CombineInput {
  parts: { index: number; covers: { id: string; name: string }[]; answer: BmoCitedAnswer }[];
}

/** One statement the combine turn may cite: its number, and its place in line when there is not room for all (lower first). */
export interface AnswerLine extends CiteAnswer {
  key: string;
  rank: number;
}

const RANK: Partial<Record<BmoStatementStatus, number>> = { cited: 0, "partly-cited": 1, general: 2 };

const withoutQuote = (c: BmoCheckedCite): BmoCheckedCite => {
  const { quote: _quote, ...rest } = c;
  return rest;
};

/**
 * The statements the combine turn gets, part by part: only the shown ones (a held-back claim never goes on), numbered over them
 * from 1. The cited ones come first when there is not room for all, then the partly cited, then the general; within these the
 * first statement of every part before the second of any, so no part is left out for another's detail.
 */
export function answerLines(parts: CombineInput["parts"]): AnswerLine[] {
  return parts.flatMap((p) =>
    p.answer.shown
      .filter((s) => !HELD_BACK.has(s.status) && s.text.trim())
      .map((s, i) => ({
        key: `${p.index}.${i + 1}`,
        part: p.index,
        statement: i + 1,
        text: squashSpace(s.text),
        status: s.status,
        cites: s.cites.map(withoutQuote),
        rank: (RANK[s.status] ?? 2) * 1000 + i,
      })),
  );
}

/** How the names behind a statement's refs are found: an object's name by its ID, a decision's title by its number. */
export interface NameLookup {
  objectName(id: string): string | undefined;
  decisionTitle(id: string): string | undefined;
}

/** An object as something a statement can name: its ID (3 characters or more) and its name. */
export const namesOf = (id: string, name: string | undefined): Matchable[] => [
  ...(id.length >= 3 ? [{ text: id, ref: `model:${id}`, exactCase: true }] : []),
  ...(name && name !== id ? [{ text: name, ref: `model:${id}`, exactCase: false }] : []),
];

/**
 * What the parts' statements name, and what the parts cover, for the combine turn's cite index: none of it is material that can
 * be cited there, but a combined statement that names it needs a cite. (Numbers and counts are matched from the statements' text.)
 */
export function answerNames(parts: CombineInput["parts"], look: NameLookup): { names: Matchable[]; decisions: Set<string> } {
  const names: Matchable[] = [];
  const decisions = new Set<string>();
  const seen = new Set<string>();
  const add = (ref: string) => {
    if (seen.has(ref)) return;
    seen.add(ref);
    const at = ref.indexOf(":");
    const kind = ref.slice(0, at);
    const id = ref.slice(at + 1);
    if (kind === "model") names.push(...namesOf(id, look.objectName(id)));
    else if (kind === "file") {
      names.push({ text: id, ref, exactCase: true });
      const base = id.slice(id.lastIndexOf("/") + 1);
      if (base !== id && base.includes(".")) names.push({ text: base, ref, exactCase: true });
    } else if (kind === "decision") {
      decisions.add(id);
      const title = look.decisionTitle(id);
      if (title && squashSpace(title).split(" ").length >= 3) names.push({ text: title, ref, exactCase: false });
    }
  };
  for (const p of parts) {
    for (const c of p.covers) if (!seen.has(`model:${c.id}`) && seen.add(`model:${c.id}`)) names.push(...namesOf(c.id, c.name));
    for (const s of p.answer.shown) {
      s.refersTo.forEach(add);
      // An attached file is named by its key in `refersTo`; its name is on the cite that points at it.
      for (const c of s.cites)
        if (c.target?.to === "attachment" && c.target.name.includes(".")) names.push({ text: c.target.name, ref: `attachment:${c.target.hash ?? c.target.name}`, exactCase: true });
    }
  }
  return { names, decisions };
}

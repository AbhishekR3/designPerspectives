/**
 * An observed call in a prompt ("Send this call to BMO", Wave 29, RUN-06, COD-08). Pure: no file, no network, nothing of the server.
 *
 * What comes in is the call as the browser shows it (`TestCallDetail`): secret-looking values are masked by field name. What an ordinary field
 * holds is still real data. From it `observedCall` makes two lists of lines, the request's and the reply's, in this order:
 *
 * 1. Characters that nobody sees are written out (`\u200b`), and lines end at "\n" only.
 * 2. BMO's own redaction runs over each body alone (its rules read JSON as such) and then over the whole call. It runs outside the redaction of
 *    the prompt (`RedactionScope`), so neither "send as it is", nor the project's "not a secret" list, nor a value that another place lets
 *    through can bring back anything here. Its masks are not in the preview's list of masked items: there is nothing to choose.
 * 3. A last look goes over the block as it is sent, with its line numbers (`settled`), first over the whole call.
 * 4. Only then is it cut: without its bodies, or in pieces by lines (`cutCall`), the same way every time, so that a piece holds nothing the whole
 *    call hides. A line longer than a piece is cut by characters, never inside a surrogate pair. Lines keep the numbers they have in the whole
 *    message, so a cite of a piece is one of the call.
 *
 * The bodies of a call that is far too large for all of that are not looked at (`tooLongToBuild`): it can be asked about without them.
 *
 * `CallShown` is what one prompt holds of it, and `callText` makes the block's text from that alone. The hand-off keeps it beside the prompt
 * (`call.json`), so that file never holds more than the preview showed. `readShownCall` and `readCase` read what was in a file.
 *
 * dp's own lines at the top say whether the call is still under way and what a person did with it by hand (`factsOf`), as far as the run log tells,
 * since a reply that a person typed is not the service's. Not in it: names, the duration, the notes, the point and the times.
 */

import { createHash } from "node:crypto";
import { isObj, ONE_LINE_BAD, UNSEEN } from "../core/util.js";
import { MASK } from "../shared/secretFields.js";
import { BMO_CALL_PIECES_MAX, type BmoCallPart, type CallMessage, type TestCallAct, type TestCallDetail } from "../shared/types.js";
import { BmoError } from "./backend.js";
import { redactText } from "./redact.js";

/** What of a call of the run log a prompt is made from. Without a state it is over, and nobody touched it. */
export type CallSeen = Pick<TestCallDetail, "id" | "relationshipId" | "request" | "response"> & Partial<Pick<TestCallDetail, "state" | "edited" | "acts">>;

export const CALL_SIDES = ["request", "reply"] as const;
export type CallSide = (typeof CALL_SIDES)[number];

/** A call's ID as the run log makes it. */
export const CALL_ID = /^[a-z0-9-]{1,40}$/i;

// ------------------------------------------------------------------ what a person is told

/** There is no run log to read here: the terminal, or a page that may not see one. */
export const CALL_NOT_HERE = "A call is sent to BMO from System Testing in the app.";
export const CALL_GONE = "That call is not in the run log any more, so it cannot be sent to BMO.";
/** A call holds what a program sent, so nothing says whether a hidden part of the model is in it. */
export const CALL_MAIN_ONLY = "System Testing works on the main model, so a call is sent to BMO with the main model alone. Leave the draft, the older version or the comparison first.";
export const CALL_LINE_GONE = "The relationship of this call is not in the model any more, so BMO cannot be asked about it.";
const CALL_NOT_REDACTED = "dp could not check this call for secrets, so nothing was sent.";
/** An answer to a written prompt is asked for, and dp has neither that prompt nor the call any more. */
export const CALL_PROMPT_GONE =
  "The prompt about this call is gone: dp removed it together with the run log or when it stopped, or another prompt took its place. So an answer to it cannot be read any more.";
export const STALE_CALL =
  "The prompt is not the one that was shown (the call went on, or the model, the code or the LLM's context window changed since the preview). Look at the preview again and confirm it.";
export const STALE_PIECES =
  "This call is cut into other pieces now (the call went on, or the model, the code or the LLM's context window changed since). Look at the preview of the whole call again, then choose a piece.";

// ------------------------------------------------------------------ what became of it

/** What dp says of a call beside its lines, by the key that `call.json` keeps. Only what the run log can tell, and never who. */
const FACTS = {
  resent: "A person sent this call again from System Testing.",
  "resent-changed": "A person changed the request by hand and sent the call again from System Testing.",
  "request-changed": "A person changed the request by hand while the call was paused.",
  "reply-changed": "A person changed the reply by hand while the call was paused.",
  changed: "A person changed the request or the reply by hand while the call was paused; dp did not record which.",
  answered: "A person answered this call by hand: the reply did not come from the service.",
  dropped: "A person dropped this call: it never reached the service.",
  "reply-dropped": "A person dropped this call at its reply: the caller never got it.",
  "under-way": "The call is still under way, so there is no reply yet.",
  "reply-paused": "The reply is paused: the caller has not got it yet.",
  "reply-under-way": "The call is still under way: the caller may not have all of this reply yet.",
  "no-reply": "dp recorded no reply to this call.",
} as const;
export type CallFact = keyof typeof FACTS;
const isFact = (v: unknown): v is CallFact => typeof v === "string" && Object.hasOwn(FACTS, v);

/** What became of the call, as far as its state and the acts say. A call pauses at its request, at its reply, or at both in that order. */
function factsOf({ state = "done", edited = false, acts = [], response }: CallSeen): CallFact[] {
  const out = new Set<CallFact>();
  const did = (what: TestCallAct["do"]): boolean => acts.some((a) => a.do === what);
  const resent = did("resent");
  // An answer by hand counts as a change too, so only without one is it the request that was changed before it was sent again.
  if (resent) out.add(edited && !did("changed") && !did("answered") ? "resent-changed" : "resent");
  for (const [i, a] of acts.entries()) {
    if (a.do !== "changed") continue;
    const pauses = acts.slice(0, i).filter((x) => x.do === "paused").length;
    // A call that is sent again pauses at its reply only. One pause alone does not say where it was, unless no reply came.
    if (resent || pauses > 1) out.add("reply-changed");
    else out.add(!response || acts.slice(i).some((x) => x.do === "paused") ? "request-changed" : "changed");
  }
  switch (state) {
    case "held-request":
    case "forwarded":
      out.add(response ? "reply-under-way" : "under-way");
      break;
    case "held-response":
      out.add("reply-paused");
      break;
    case "dropped":
      out.add(response ? "reply-dropped" : "dropped");
      break;
    case "replied":
      out.add("answered");
      break;
    case "done":
    case "passed":
    case "failed":
      if (!response) out.add("no-reply");
      break;
    default: {
      const never: never = state;
      return never;
    }
  }
  return [...out];
}

// ------------------------------------------------------------------ the call as lines

interface Body {
  kind: CallMessage["bodyKind"];
  /** Its size as it was sent, before anything was masked. */
  bytes: number;
}

/** One message of a call: the first line, a line for each header and, after an empty one, those of a body that is text. */
export interface CallLines {
  lines: string[];
  /** How many of the lines stand before the body. */
  head: number;
  /** How many lines the message has: more than there are here when its body was not looked at. */
  total: number;
  body: Body;
}

/** A call, masked as BMO gets it. */
export interface ObservedCall {
  id: string;
  relationshipId: string;
  facts: CallFact[];
  request: CallLines;
  reply: CallLines | null;
  /** All of it as a prompt holds it. The lines above are the ones in here. */
  whole: CallShown;
}

const HIDDEN_SIGN = new RegExp(`(?!\t)${ONE_LINE_BAD.source}`, "gu");
const code = (c: string): string => `\\u${c.codePointAt(0)!.toString(16).padStart(4, "0")}`;
/** A line whose characters all show: a tab stays, and what no editor shows is written out. */
const visible = (line: string): string => line.replace(HIDDEN_SIGN, code).replace(UNSEEN, code);

function redacted(lines: readonly string[]): string[] {
  const r = redactText(lines.join("\n"));
  if (r.failed) throw new BmoError("refused", CALL_NOT_REDACTED);
  return r.text.split("\n");
}

const bodyText = (m: CallMessage): string => (m.body === null || m.bodyKind === "binary" || m.bodyKind === "none" || m.bodyKind === "dropped" ? "" : m.body);

/** The lines of a body. The line break at its end starts no line of its own. */
function countLines(text: string): number {
  let n = text === "" || text.endsWith("\n") ? 0 : 1;
  for (let at = text.indexOf("\n"); at >= 0; at = text.indexOf("\n", at + 1)) n++;
  return n;
}

/** `bodies`: false leaves the body out without a look at it. */
function linesOf(m: CallMessage, first: string, bodies: boolean): CallLines {
  const head = [first, ...m.headers.map(([k, v]) => `${k}: ${v}`)].map(visible);
  const text = bodyText(m);
  const body =
    !bodies || text === ""
      ? []
      : text
          .replace(/\n$/, "")
          .split("\n")
          .map((l) => visible(l.endsWith("\r") ? l.slice(0, -1) : l));
  return {
    lines: body.length ? [...head, "", ...redacted(body)] : head,
    head: head.length,
    total: text === "" ? head.length : head.length + 1 + countLines(text),
    body: { kind: m.bodyKind, bytes: m.bytes },
  };
}

/** Between the two messages while they are looked at together, so that a header at the end of the one takes nothing of the other for its value. */
const BETWEEN = ["", "---", ""];

/** The call as BMO may get it; `bodies`: false for one whose bodies are not even looked at. BmoError "refused" when it cannot be redacted. */
export function observedCall(d: CallSeen, bodies = true): ObservedCall {
  const request = linesOf(d.request, [d.request.method, d.request.path].filter(Boolean).join(" ") || "(no first line)", bodies);
  const reply = d.response ? linesOf(d.response, d.response.status === undefined ? "HTTP" : `HTTP ${d.response.status}`, bodies) : null;
  const all = redacted([...request.lines, ...BETWEEN, ...(reply?.lines ?? [])]);
  const at = request.lines.length + BETWEEN.length;
  const call = {
    id: d.id,
    relationshipId: d.relationshipId,
    facts: factsOf(d),
    request: { ...request, lines: all.slice(0, request.lines.length) },
    reply: reply && { ...reply, lines: all.slice(at, at + reply.lines.length) },
  };
  // What is cut out of the call later is cut out of these lines: what only the last look at the whole of it hides stays hidden in a piece.
  const whole = excerpts(call, null);
  const last = (side: CallSide, m: CallLines): CallLines => ({ ...m, lines: whole[side]?.lines ?? [] });
  return { ...call, request: last("request", call.request), reply: call.reply && last("reply", call.reply), whole };
}

/** A line's number and the signs behind it, about. */
const NUMBER_BYTES = 8;
/** The most bytes of bodies, laid out with their line numbers, that dp looks through: that already takes a few seconds, in which it does nothing else. */
const LOOK_MAX_BYTES = 6_000_000;
/** How much larger than all the pieces a call must be before dp leaves its bodies alone: what is masked makes it smaller. */
const FAR = 2;

/**
 * About how many tokens the bodies of a call take when it is far too large to be asked about with them, at once or in pieces; else null.
 * Worked out before any look at them. `limit`: the tokens a prompt may have.
 */
export function tooLongToBuild(d: CallSeen, limit: number | undefined): number | null {
  let bytes = 0;
  for (const m of [d.request, d.response]) {
    const text = m ? bodyText(m) : "";
    bytes += Buffer.byteLength(text, "utf-8");
    if (bytes <= LOOK_MAX_BYTES) bytes += countLines(text) * NUMBER_BYTES;
  }
  return bytes > Math.min(LOOK_MAX_BYTES, limit === undefined ? Infinity : FAR * BMO_CALL_PIECES_MAX * limit * 4) ? Math.ceil(bytes / 4) : null;
}

// ------------------------------------------------------------------ pieces

/** Lines `first` to `last` of a message. `from`: the first of them starts at this character of the line; `to`: the last one ends with this one. Both count from 1. */
export interface CallSpan {
  first: number;
  last: number;
  from?: number;
  to?: number;
}
export type CallPiece = { [K in CallSide]?: CallSpan };

/** The bytes a line takes in the block, with its number. */
const costOf = (n: number, line: string): number => Buffer.byteLength(`${n}: ${line}\n`, "utf-8");

/** Where a part of `line` that starts at `from` and takes at most `room` bytes ends: at least one character, and never half of one. */
function partEnd(line: string, from: number, room: number): number {
  let end = from;
  for (let used = 0; end < line.length;) {
    const c = line.codePointAt(end)!;
    used += c < 0x80 ? 1 : c < 0x800 ? 2 : c < 0x10000 ? 3 : 4;
    if (used > room && end > from) break;
    end += c > 0xffff ? 2 : 1;
  }
  return end;
}

const CUT_CHARS = 12;
const CUT = new RegExp(`^[0-9a-f]{${CUT_CHARS}}$`);
/** Names one cutting of a call: the bounds of its pieces and the text they are cut from (`BmoCallPreview.cut`). */
export const cutName = (call: ObservedCall, pieces: readonly CallPiece[]): string =>
  createHash("sha256")
    .update(`${JSON.stringify(pieces)}\n${callText(call.whole)}`, "utf-8")
    .digest("hex")
    .slice(0, CUT_CHARS);

/** The call in pieces of at most `room` bytes each, or null when that takes more than `BMO_CALL_PIECES_MAX`. */
export function cutCall(call: ObservedCall, room: number): CallPiece[] | null {
  const out: CallPiece[] = [{}];
  let left = room;
  const next = (): void => {
    out.push({});
    left = room;
  };
  for (const side of CALL_SIDES) {
    for (const [i, line] of (call[side]?.lines ?? []).entries()) {
      const n = i + 1;
      const cost = costOf(n, line);
      if (cost > left && left < room) next();
      if (out.length > BMO_CALL_PIECES_MAX) return null;
      if (cost <= left) {
        const piece = out.at(-1)!;
        piece[side] = { ...(piece[side] ?? { first: n }), last: n };
        left -= cost;
        continue;
      }
      const prefix = costOf(n, "");
      for (let from = 0; from < line.length;) {
        if (from > 0) next();
        if (out.length > BMO_CALL_PIECES_MAX) return null;
        const to = partEnd(line, from, room - prefix);
        out.at(-1)![side] = { first: n, last: n, ...(from > 0 ? { from: from + 1 } : {}), ...(to < line.length ? { to } : {}) };
        left = room - costOf(n, line.slice(from, to));
        from = to;
      }
    }
  }
  return out.length > BMO_CALL_PIECES_MAX ? null : out;
}

// ------------------------------------------------------------------ what one prompt holds

/** What a prompt holds of one message. */
export interface CallExcerpt {
  span: CallSpan;
  lines: string[];
  /** How many lines the whole message has. */
  total: number;
  body: Body;
}

/** What a prompt holds of a call: all that its block says is made from this. */
export interface CallShown {
  id: string;
  relationshipId: string;
  part: BmoCallPart | null;
  facts: CallFact[];
  request?: CallExcerpt;
  reply?: CallExcerpt;
  /** Of a piece: what each piece holds, this one too. */
  pieces?: CallPiece[];
}

function excerptOf(m: CallLines, span: CallSpan): CallExcerpt {
  const lines = m.lines.slice(span.first - 1, span.last);
  const end = lines.length - 1;
  // The end first: on one line both count from its start.
  if (span.to !== undefined) lines[end] = lines[end]!.slice(0, span.to);
  if (span.from !== undefined) lines[0] = lines[0]!.slice(span.from - 1);
  return { span, lines, total: m.total, body: m.body };
}

/** The part of a call that a prompt asks about. `pieces`: how it was cut, for a numbered piece. */
export const shownOf = (call: ObservedCall, part: BmoCallPart | null, pieces?: CallPiece[]): CallShown => (part === null ? call.whole : excerpts(call, part, pieces));

function excerpts(call: Omit<ObservedCall, "whole">, part: BmoCallPart | null, pieces?: CallPiece[]): CallShown {
  const spans: CallPiece = {};
  if (typeof part === "object" && part !== null) Object.assign(spans, pieces?.[part.n - 1]);
  else for (const side of CALL_SIDES) if (call[side]) spans[side] = { first: 1, last: part === "no-bodies" ? call[side].head : call[side].lines.length };
  const out: CallShown = { id: call.id, relationshipId: call.relationshipId, part, facts: call.facts, ...(pieces ? { pieces } : {}) };
  for (const side of CALL_SIDES) if (spans[side] && call[side]) out[side] = excerptOf(call[side], spans[side]);
  return settled(out);
}

const BODY_WORDS: Record<CallMessage["bodyKind"], string> = { json: "JSON", form: "form fields", text: "text", binary: "not text", none: "", dropped: "not kept any more" };
const count = (n: number): string => n.toLocaleString("en-US");

/** What dp says of a body that is not in the lines, or null: it is, or there is none. */
function bodyNote(side: CallSide, { span, total, body: { kind, bytes } }: CallExcerpt, part: BmoCallPart | null): string | null {
  const size = `${count(bytes)} byte${bytes === 1 ? "" : "s"}`;
  // It can have had one: an event stream and a body over 1 MB go through unread.
  if (kind === "none") return `dp recorded no body of the ${side}.`;
  if (kind === "binary" || kind === "dropped") return `The body of the ${side} is ${BODY_WORDS[kind]}, so it is not here (${size}).`;
  if (part === "no-bodies" && bytes > 0) return `The body of the ${side} was left out on purpose (${BODY_WORDS[kind]}, ${size}).`;
  return part === null && total > span.last ? `The body of the ${side} is not here, because the call is far too long (${BODY_WORDS[kind]}, ${size}).` : null;
}

/** "lines 3-9", "line 4", "line 4 from its character 2,001": one piece of a message in words. */
function spanText({ first, last, from, to }: CallSpan): string {
  const cuts = first === last && from !== undefined && to !== undefined ? [`characters ${count(from)}-${count(to)}`] : [];
  if (!cuts.length && from !== undefined) cuts.push(`line ${first} from its character ${count(from)}`);
  if (!cuts.length || from === undefined || first !== last) if (to !== undefined) cuts.push(`line ${last} up to its character ${count(to)}`);
  return `${first === last ? `line ${first}` : `lines ${first}-${last}`}${cuts.length ? ` (${cuts.join(", ")})` : ""}`;
}

interface Row {
  text: string;
  /** A line of the call: which one of what is shown. */
  of?: { side: CallSide; i: number };
}

/** The block as rows: a line that dp wrote never starts with a number, and one of the call always does. */
function rowsOf(s: CallShown): Row[] {
  const out: Row[] = [];
  const say = (text: string | null): void => {
    if (text !== null) out.push({ text });
  };
  const { part, pieces } = s;
  for (const fact of s.facts) say(FACTS[fact]);
  if (typeof part === "object" && part !== null) {
    say(`This is piece ${part.n} of ${part.of} of one observed call. The other pieces are asked about one by one and are not here. They hold:`);
    for (const [i, p] of (pieces ?? []).entries()) if (i !== part.n - 1) say(`- piece ${i + 1}: ${CALL_SIDES.flatMap((side) => (p[side] ? [`${side} ${spanText(p[side])}`] : [])).join("; ")}`);
  }
  for (const side of CALL_SIDES) {
    const x = s[side];
    if (!x) continue;
    say(`### ${side}: ${spanText(x.span)} of ${count(x.total)}`);
    say("```");
    x.lines.forEach((l, i) => out.push({ text: `${x.span.first + i}: ${l}`, of: { side, i } }));
    say("```");
    say(bodyNote(side, x, part));
  }
  return out;
}

/** The text of each excerpt that `settled` made: its last look found nothing more to mask in exactly this text. */
const SETTLED = new WeakMap<CallShown, string>();
/** Whether dp's rules were just run over the text of this very excerpt; not for one that was read from a file. */
export const isSettled = (s: CallShown): boolean => SETTLED.has(s);

/** The text of the block. */
export const callText = (s: CallShown): string =>
  SETTLED.get(s) ??
  rowsOf(s)
    .map((r) => r.text)
    .join("\n");

/** How often a call is looked at once more before what still changes is hidden whole. */
const LOOKS = 3;

/**
 * The same with whatever the redaction finds only now, in the numbered lines or at a cut, masked too, until it finds nothing more: what
 * is shown, sent and kept is then one text.
 */
function settled(s: CallShown): CallShown {
  const out: CallShown = { ...s, ...(s.request ? { request: { ...s.request, lines: [...s.request.lines] } } : {}), ...(s.reply ? { reply: { ...s.reply, lines: [...s.reply.lines] } } : {}) };
  for (let look = 1; look <= 2 * LOOKS; look++) {
    const rows = rowsOf(out);
    const now = redacted(rows.map((r) => r.text));
    let same = true;
    for (const [n, { text, of }] of rows.entries()) {
      const red = now[n]!;
      if (red === text) continue;
      same = false;
      if (!of) {
        // A line of the call that ends with a name took dp's own line for its value.
        const above = rows.slice(0, n).findLast((r) => r.of)?.of;
        if (!above) throw new BmoError("refused", CALL_NOT_REDACTED);
        out[above.side]!.lines[above.i] = MASK;
        continue;
      }
      const x = out[of.side]!;
      const prefix = `${x.span.first + of.i}: `;
      x.lines[of.i] = look > LOOKS ? MASK : red.startsWith(prefix) ? red.slice(prefix.length) : red;
    }
    if (!same) continue;
    SETTLED.set(out, now.join("\n"));
    return out;
  }
  throw new BmoError("refused", CALL_NOT_REDACTED);
}

/** How many hidden values the shown lines have. */
export const masksIn = (s: CallShown): number => CALL_SIDES.reduce((n, side) => n + (s[side]?.lines ?? []).reduce((m, l) => m + l.split(MASK).length - 1, 0), 0);

// ------------------------------------------------------------------ reading one from a file

const wholeNumber = (v: unknown, min: number): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= min;
const KINDS = Object.keys(BODY_WORDS);
const isKind = (v: unknown): v is CallMessage["bodyKind"] => typeof v === "string" && KINDS.includes(v);
const isText = (v: unknown): v is string => typeof v === "string";
/** Only these fields, and each of the first list. */
const holds = (o: Record<string, unknown>, must: readonly string[], may: readonly string[] = []): boolean =>
  must.every((k) => Object.hasOwn(o, k)) && Object.keys(o).every((k) => must.includes(k) || may.includes(k));

/** `callPart` as a request or a file has it; undefined: it is none. */
export function readCallPart(v: unknown): BmoCallPart | undefined {
  if (v === "no-bodies") return v;
  if (!isObj(v) || !holds(v, ["n", "of"], ["cut"])) return undefined;
  const { n, of, cut } = v;
  if (!wholeNumber(n, 1) || !wholeNumber(of, 2) || n > of || of > BMO_CALL_PIECES_MAX) return undefined;
  if (cut === undefined) return { n, of };
  return isText(cut) && CUT.test(cut) ? { n, of, cut } : undefined;
}

/** Whether two parts are the same one. A piece that does not say of which cutting it is goes by its number. */
export function samePart(a: BmoCallPart | null, b: BmoCallPart | null): boolean {
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return a === b;
  return a.n === b.n && a.of === b.of && (a.cut === undefined || b.cut === undefined || a.cut === b.cut);
}

function readSpan(v: unknown): CallSpan | null {
  if (!isObj(v) || !holds(v, ["first", "last"], ["from", "to"])) return null;
  const { first, last, from, to } = v;
  if (!wholeNumber(first, 1) || !wholeNumber(last, first)) return null;
  if ((from !== undefined && !wholeNumber(from, 1)) || (to !== undefined && !wholeNumber(to, 1))) return null;
  return { first, last, ...(from === undefined ? {} : { from }), ...(to === undefined ? {} : { to }) };
}

function readExcerpt(v: unknown): CallExcerpt | null {
  if (!isObj(v) || !holds(v, ["span", "lines", "total", "body"]) || !isObj(v.body) || !holds(v.body, ["kind", "bytes"])) return null;
  const span = readSpan(v.span);
  const { lines, total } = v;
  const { kind, bytes } = v.body;
  if (!span || !Array.isArray(lines) || !lines.every(isText) || lines.length !== span.last - span.first + 1) return null;
  return wholeNumber(total, span.last) && isKind(kind) && wholeNumber(bytes, 0) ? { span, lines, total, body: { kind, bytes } } : null;
}

/** What a file kept of a call that was shown (`CallShown`), or null when it is not one. */
export function readShownCall(v: unknown): CallShown | null {
  if (!isObj(v) || !holds(v, ["id", "relationshipId", "part", "facts"], ["request", "reply", "pieces"])) return null;
  const { id, relationshipId, facts, pieces: list } = v;
  const part = v.part === null ? null : readCallPart(v.part);
  if (!isText(id) || !CALL_ID.test(id) || !isText(relationshipId) || part === undefined) return null;
  if (!Array.isArray(facts) || !facts.every(isFact) || new Set(facts).size !== facts.length) return null;
  const out: CallShown = { id, relationshipId, part, facts };
  for (const side of CALL_SIDES) {
    if (v[side] === undefined) continue;
    const x = readExcerpt(v[side]);
    if (!x) return null;
    out[side] = x;
  }
  const numbered = typeof part === "object" && part !== null;
  if (list === undefined) return numbered ? null : out;
  if (!numbered || !Array.isArray(list) || list.length !== part.of) return null;
  const pieces: CallPiece[] = [];
  for (const p of list as unknown[]) {
    if (!isObj(p) || !holds(p, [], CALL_SIDES)) return null;
    const piece: CallPiece = {};
    for (const side of CALL_SIDES) {
      if (p[side] === undefined) continue;
      const span = readSpan(p[side]);
      if (!span) return null;
      piece[side] = span;
    }
    pieces.push(piece);
  }
  return { ...out, pieces };
}

/** One message of a made-up call, as `CallMessage` has it; a sentence says what is wrong with it. */
function readMessage(v: unknown, at: string, first: readonly ("method" | "path" | "status")[]): CallMessage | string {
  const rest = ["headers", "body", "bodyKind", "bytes", "masked"] as const;
  if (!isObj(v) || !holds(v, [...first, ...rest])) return `"${at}" must have exactly the fields ${[...first, ...rest].join(", ")}`;
  const { method, path, status, headers, body, bodyKind, bytes, masked } = v;
  if (first.includes("method") && !(isText(method) && isText(path))) return `"${at}": "method" and "path" must be text`;
  if (first.includes("status") && !(wholeNumber(status, 100) && status <= 599)) return `"${at}.status" must be a number from 100 to 599`;
  const pairs: [string, string][] = [];
  if (!Array.isArray(headers)) return `"${at}.headers" must be a list of [name, value]`;
  for (const h of headers as unknown[]) {
    if (!Array.isArray(h) || h.length !== 2 || !isText(h[0]) || !isText(h[1])) return `"${at}.headers" must be a list of [name, value]`;
    pairs.push([h[0], h[1]]);
  }
  if (!isKind(bodyKind)) return `"${at}.bodyKind" must be one of ${KINDS.join(", ")}`;
  const shown = bodyKind === "json" || bodyKind === "form" || bodyKind === "text";
  if (shown ? !isText(body) : body !== null) return `"${at}.body" must be ${shown ? "text" : "null"} for the kind "${bodyKind}"`;
  if (!wholeNumber(bytes, 0)) return `"${at}.bytes" must be a whole number`;
  if (!Array.isArray(masked) || !masked.every(isText)) return `"${at}.masked" must be a list of texts`;
  return {
    ...(isText(method) ? { method } : {}),
    ...(isText(path) ? { path } : {}),
    ...(typeof status === "number" ? { status } : {}),
    headers: pairs,
    body: isText(body) ? body : null,
    bodyKind,
    bytes,
    masked,
  };
}

/** The made-up call of an evaluation case (`call`), or a sentence that says what is wrong with it. */
export function readCase(v: unknown): CallSeen | string {
  if (!isObj(v) || !holds(v, ["id", "relationshipId", "request", "response"])) return "must have exactly the fields id, relationshipId, request, response";
  const { id, relationshipId } = v;
  if (!isText(id) || !CALL_ID.test(id)) return '"id" must be letters, digits and dashes (at most 40)';
  if (!isText(relationshipId) || !relationshipId) return '"relationshipId" must be the ID of a relationship';
  const request = readMessage(v.request, "request", ["method", "path"]);
  if (typeof request === "string") return request;
  const response = v.response === null ? null : readMessage(v.response, "response", ["status"]);
  return typeof response === "string" ? response : { id, relationshipId, request, response };
}

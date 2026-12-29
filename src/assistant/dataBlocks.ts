/**
 * Texts of the model for a reader that takes what it reads for instructions when it can: the file of `dp context --write` (contextFile.ts)
 * and the answers for a coding agent (agentContext.ts).
 *
 * Whoever may edit the model, or send a change to the repository, chose the names and descriptions. So none of them stands in a heading or a
 * sentence of dp's: each is one row of a fenced block, where a heading, a link, an HTML comment or a fence of its own means nothing. The rows
 * are masked like all that BMO is sent, before they are cut.
 *
 * Also here: `behindName`, which masks what the marks of a row would have shown (`API key: …`) in a row without them, `openModel`, the copy of a
 * model that such a text is made from, and `shareOut`, how the room of a text is shared.
 */

import { cleanRel } from "../core/codeFiles.js";
import { storedContracts, writeContracts } from "../core/contractData.js";
import {
  buildIndex,
  CODE_FROM_KEY,
  CODE_KEY,
  CODE_TO_KEY,
  CONDITION_KEY,
  conditionOf,
  DATA_KEY,
  elementTags,
  getJson,
  KEY_CODE_KEY,
  ModelError,
  setJson,
  setProp,
  STAGES_KEY,
  storedCodePaths,
  storedKeyCode,
  TAG_PREFIX,
  type Index,
} from "../core/modelEdits.js";
import { isObj, terminalSafe, UNSEEN } from "../core/util.js";
import type { Workspace } from "../core/workspace.js";
import { isSecretName, MASK } from "../shared/secretFields.js";
import { fileGate, type GateEnv } from "./fileGate.js";
import { oneRow } from "./modelText.js";
import { openNow } from "./openNow.js";
import { isValueText, redactText } from "./redact.js";

/** A text of the model could not be looked at for secrets, so nothing of it is given. */
export class NotMasked extends ModelError {
  constructor() {
    super("The texts of the model could not be checked for secrets.");
  }
}

export function masked(text: string): string {
  const r = redactText(text);
  if (r.failed) throw new NotMasked();
  return r.text;
}

/** A free text of the model on one line, without control and direction characters, and masked. */
export const clean = (text: string): string => masked(terminalSafe(oneRow(text)).replace(UNSEEN, ""));

/** The most of one row, in characters. */
const ROW_MAX = 3000;

/** `clean`, and no longer than a row may be. It is masked before it is cut: half a secret does not look like one. */
export function rowOf(text: string): string {
  const row = clean(text);
  return row.length > ROW_MAX ? masked(`${row.slice(0, ROW_MAX - 1)}…`) : row;
}

// ------------------------------------------------------------------ what stands behind a name

/** A word without the marks of a sentence around it. (A "!" stays: a password can end in one.) */
const bare = (word: string): string => word.replace(/^[("'`[{<]+/, "").replace(/[)"'`\]}>,;:.?…]{1,3}$/, "");
const plain = (text: string): string =>
  text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
const LETTERS = /^\p{L}+$/u;
/** Words and numbers as people write them together: `OAuth2`, `SHA-256`, `EC2-based`, `30s`. Letters behind digits behind letters are none (`k7Qx2m`). */
const WITH_NUMBERS = /^(?:\p{L}+\d*|\d+\p{L}{0,3})?(?:[-_./:%+](?:\p{L}+\d*|\d+\p{L}{0,3})?)*$/u;
/** What a sentence can hold that is no single word: words that are joined (`single-sign-on`, `user's`), and a product with its version (`OAuth2.0`). */
const IN_SENTENCE = /^(?:\p{L}+(?:[-_.'’&]\p{L}+)*|\p{Lu}[\p{L}-]*\d+(?:\.\d+)*)$/u;

/**
 * A text that a person wrote behind a name of theirs (a tag behind its group, the value of a feature flag, a description), for a row that has no
 * ":" or "=" between the two. The masking goes by those marks: it takes `session-cache: Session Cache` for a key with its secret, and sees no
 * key in `API key "8sk2x9qq"`. So it is done here, by the same two rules: behind a name that says "secret" (`isSecretName`), what looks like a
 * value (`isValueText`) is masked, and words are not. The first word is where a value stands: there a short one is masked too. A later one that
 * is a path, an address, a number or `IN_SENTENCE` is part of what the person says. What the name itself holds ("eu-west-1") is no secret behind it.
 * The masking goes over the text first, as long as its marks are there: without the first word of `password="…"` it would not know the rest.
 */
export function behindName(name: string, text: string): string {
  const key = name.trim().replace(/\s+/g, "_").slice(-120);
  if (!isSecretName(key)) return text;
  const known = plain(name);
  let isFirst = true;
  return masked(text).replace(/\S+/g, (word) => {
    const [starts, w] = [isFirst, bare(word)];
    isFirst = false;
    const isShort = starts && w.length >= 6 && /\p{L}/u.test(w) && /\d/.test(w) && !WITH_NUMBERS.test(w);
    if (!(isShort || isValueText(key, word)) || LETTERS.test(w) || (plain(w) && known.includes(plain(w)))) return word;
    if (!starts && (!/\p{L}/u.test(w) || w.includes("/") || IN_SENTENCE.test(w))) return word;
    const quote = /^(["'`]).*\1$/.exec(word)?.[1] ?? "";
    return quote + MASK + quote;
  });
}

/** Rows that go in together or not at all. A lower `rank` gets the room first. */
export interface Entry {
  rows: string[];
  rank: 0 | 1;
  /** An entry of rank 0 whose rest this is: without that one its rows would read as the rest of another. */
  restOf?: Entry;
}

/** How long a text is: a file counts bytes, and an AI app characters. */
export type Length = (text: string) => number;
export const inBytes: Length = (text) => Buffer.byteLength(text, "utf-8");
export const inCharacters: Length = (text) => text.length;

/** The room an entry takes, with the line breaks. */
const roomOf = (e: Entry, length: Length): number => e.rows.reduce((n, row) => n + length(row) + 1, 0);
export const roomOfAll = (entries: readonly Entry[], length: Length): number => entries.reduce((n, e) => n + roomOf(e, length), 0);

/**
 * The entries there is room for, in their own order. After the first that does not fit none is taken, so that what is missing is the end of
 * a list. `isEachAlone`: they are no list, so the ones after it are looked at too.
 */
export function fitting<E extends Entry>(entries: readonly E[], most: number, length: Length, isEachAlone = false): { rows: string[]; left: E[] } {
  const kept = new Set<Entry>();
  let room = most;
  for (const e of [...entries].sort((a, b) => a.rank - b.rank)) {
    if (e.restOf && !kept.has(e.restOf)) continue;
    const needed = roomOf(e, length);
    if (needed > room) {
      if (isEachAlone) continue;
      break;
    }
    room -= needed;
    kept.add(e);
  }
  return { rows: entries.filter((e) => kept.has(e)).flatMap((e) => e.rows), left: entries.filter((e) => !kept.has(e)) };
}

/**
 * The room of a text, shared between lists: each has its part of it, and what one does not need goes to the others. So a long list never
 * pushes out a short one, and a short one leaves nothing unused.
 */
export function shareOut(room: number, lists: readonly { need: number; part: number }[]): number[] {
  const got = lists.map(() => 0);
  let left = Math.max(0, room);
  let open = lists.map((list, at) => ({ ...list, at })).filter((x) => x.need > 0);
  while (open.length) {
    const parts = open.reduce((n, x) => n + x.part, 0);
    const [each, ofAll] = [left, parts];
    const has = (x: { part: number }): number => Math.floor((each * x.part) / ofAll);
    const settled = open.filter((x) => x.need <= has(x));
    if (!settled.length) {
      for (const x of open) got[x.at] = has(x);
      break;
    }
    for (const x of settled) {
      got[x.at] = x.need;
      left -= x.need;
    }
    open = open.filter((x) => !settled.includes(x));
  }
  return got;
}

/** Rows as a fenced block. Its fence is longer than any run of backticks in it, for a reader that takes one inside a row for the end. */
export function block(rows: readonly string[]): string {
  const text = masked(rows.join("\n"));
  const longest = (text.match(/`+/g) ?? []).reduce((n, run) => Math.max(n, run.length), 2);
  const fence = "`".repeat(longest + 1);
  return `${fence}text\n${text}\n${fence}\n`;
}

/** `behindName` for each text of a model that a person wrote behind a name, whatever row it goes in later. `idx` is that of a copy. */
function hideBehindNames(idx: Index): void {
  const inRows = (o: Parameters<typeof setJson>[0], key: string, field: "description" | "note"): void => {
    const rows = getJson<unknown>(o, key);
    // A list that cannot be read has no row, and stays as it is.
    if (!rows.length) return;
    const row = (x: unknown): unknown => {
      if (!isObj(x)) return x;
      const text = x[field];
      return typeof x.name === "string" && typeof text === "string" ? { ...x, [field]: behindName(x.name, text) } : x;
    };
    setJson(o, key, rows.map(row));
  };
  for (const el of idx.elements.values()) {
    if (el.description) el.description = behindName(el.name, el.description);
    for (const [group, value] of Object.entries(elementTags(el))) setProp(el, TAG_PREFIX + group, behindName(group, value));
    inRows(el, DATA_KEY, "description");
    inRows(el, KEY_CODE_KEY, "note");
  }
  for (const r of idx.relationships.values()) {
    if (r.description) r.description = behindName([r.sourceId, r.destinationId].map((id) => idx.elements.get(id)?.name ?? id).join(" → "), r.description);
    const { flag, value, text } = conditionOf(r) ?? {};
    if (flag && value) setProp(r, CONDITION_KEY, JSON.stringify({ flag, value: behindName(flag, value), text }));
    inRows(r, STAGES_KEY, "description");
  }
}

/** What an answer may show of the code. */
export interface OpenModel {
  ws: Workspace;
  idx: Index;
  /** Why dp cannot tell which files are closed; no path is in the copy then. */
  problem: string | null;
}

/**
 * A copy of the model as such a text may show it: without the code paths, key code and contract files that are closed now (COD-03) or that name
 * a place outside the code folder, with the long texts masked before they are cut, and with `behindName` done for each text that a person
 * wrote behind a name, whatever row it goes in. `keyCodeNotes`: with the notes on key code.
 */
export function openModel(seen: Workspace, env: GateEnv, { keyCodeNotes = false }: { keyCodeNotes?: boolean } = {}): OpenModel {
  const gate = fileGate(env);
  const now = "problem" in gate ? null : openNow(env.view.code, gate);
  const folder = (p: string): boolean => {
    const rel = cleanRel(p);
    return now !== null && rel !== null && now.folder(rel);
  };
  const file = (p: string): boolean => {
    const rel = cleanRel(p);
    return now !== null && rel !== null && rel !== "" && now.file(rel);
  };
  const ws = structuredClone(seen);
  const idx = buildIndex(ws);
  if (ws.description) ws.description = clean(ws.description);
  for (const el of idx.elements.values()) {
    if (el.description) el.description = clean(el.description);
    setJson(el, CODE_KEY, storedCodePaths(el).filter(folder));
    const key = storedKeyCode(el).filter((e) => file(e.path));
    setJson(
      el,
      KEY_CODE_KEY,
      key.map((e) => ({ path: e.path, name: e.name, line: e.line, ...(keyCodeNotes && e.note ? { note: clean(e.note) } : {}) })),
    );
  }
  for (const r of idx.relationships.values()) {
    setJson(r, CODE_KEY, storedCodePaths(r).filter(folder));
    for (const key of [CODE_FROM_KEY, CODE_TO_KEY]) {
      const path = r.properties?.[key];
      if (r.properties && path && !folder(path)) delete r.properties[key];
    }
    const open = storedContracts(r).filter((c) => c.file === undefined || file(c.file));
    writeContracts(r, open);
  }
  hideBehindNames(idx);
  return { ws, idx, problem: "problem" in gate ? gate.problem : null };
}

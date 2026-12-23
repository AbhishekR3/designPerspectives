/**
 * Stored BMO conversations (Wave 33, COD-08, COD-09): the chats and split requests of one person in one project, private to them.
 *
 *   <project>/.dp/bmo/conversations/<owner>/<id>.json   folders 0700, files 0600, written atomically, never through a link
 *   <project>/.dp/bmo/conversations/.gitignore          "*", so git leaves the folder alone whatever the project's own .gitignore says
 *   <key folder>/bmo-conversations.key                  next to dp's key file (`keyDir()`), outside every project; mode 0600
 *
 *   {"seal":"<64 hex>","v":1,"conversation":{...}}      one line of JSON
 *
 * - **Owner** (`ownerOf`): a hash of the account's ID (or, for an account made before Wave 33, of the users file's path and the
 *   name), "local" only when sign-in is off. The routes ask for the caller's own folder; nothing here lists owners.
 * - **Seal**: an HMAC over the owner, the ID and the exact bytes behind the seal, with a random key only this computer has. A file
 *   that came with a cloned or copied folder, or was moved to another owner or ID, fails it and is skipped: a planted answer or
 *   question never reaches the page or a prompt. The project's path is not part of it, so a renamed folder keeps its chats; the
 *   chats of a folder moved to another computer cannot be read there.
 * - **Skipped** files (the seal, the strict parser, the size, a link, another name) are counted, never shown, written over or
 *   deleted by the pruning.
 * - **Never stored**: a prompt, a cite's quoted text, a picked local file, a "send as it is" choice, a provider's error text.
 *   `answerToStore` takes the values such a choice let through out of the answer; the question and the title are masked on every
 *   write. The parser refuses a cite with a quote, so an answer that did not go through `answerToStore` is not written.
 * - **A part of an import** (or of the relationship labels) keeps its checked import file in place of an answer, whole: a value
 *   cannot be taken out of it, as the draft is made from it. `importToStore` refuses a file that holds one a "send as it is" choice
 *   let through, or anything that looks like a secret. `rests` says which earlier answers it was made with.
 *
 * Synchronous on purpose: within one process a read, the change and the write are never interleaved with another request's.
 */

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { keyDir as defaultKeyDir } from "../core/credentials.js";
import { ensureGitignored, type UserEntry } from "../core/users.js";
import { atomicWrite, createExclusive, isObj, realLoose, terminalLine, type Obj } from "../core/util.js";
import { historyText, historyToSend } from "../shared/bmoHistory.js";
import { MASK } from "../shared/secretFields.js";
import {
  BMO_ASK_LIMITS,
  BMO_CONVERSATION_LIMITS,
  type BmoCheckedCite,
  type BmoCiteTarget,
  type BmoCitedAnswer,
  type BmoConversation,
  type BmoConversationDraft,
  type BmoConversationList,
  type BmoConversationSummary,
  type BmoConversationTurn,
  type BmoImportAbout,
  type BmoLeftOut,
  type BmoRunLimits,
  type BmoStatement,
  type BmoTaskId,
  type BmoTurn,
  type BmoTurnProblem,
  type FieldError,
  type ImportFile,
} from "../shared/types.js";
import { parseImportFile } from "../import/schema.js";
import { BmoError } from "./backend.js";
import { proposalOf } from "./importParts.js";
import { redactText, type SentValues } from "./redact.js";
import { parseStoredSelectors, type Selectors } from "./runTask.js";
import { STORED_KEYS, STORED_PART } from "./storedSelectors.js";
import { TASK_IDS, TASKS } from "./tasks.js";

export type { SentValues };

/** A turn as it is stored: the public one, with the selectors the server builds its prompt from in place of their public parts. */
export interface StoredTurn extends Omit<BmoConversationTurn, "question" | "refs" | "diagram" | "lens" | "include" | "proposal" | "outdated"> {
  selectors: Selectors;
  /** An answered part of an import: its checked import file, and what the checks said of it. */
  file?: ImportFile;
  warnings?: FieldError[];
  /** The earlier parts that file was made with: their numbers, and when each was answered. */
  rests?: TurnAt[];
}

/** A turn with the time of its answer. */
export interface TurnAt {
  n: number;
  at: string;
}

export interface StoredConversation {
  id: string;
  title: string;
  task: BmoTaskId;
  /** The model version of its latest turn. */
  version: string;
  created: string;
  updated: string;
  turns: StoredTurn[];
  /** An import in parts: the last draft made from it. */
  draft?: BmoConversationDraft;
}

/** Whether a stored turn is a part of an import (or of the relationship labels) and not of a question. */
export const isImportTurn = (t: Pick<StoredTurn, "selectors">): boolean => t.selectors.task !== "ask";

/** The key's file, next to dp's key file. */
export const CONVERSATION_KEY_FILE = "bmo-conversations.key";
/** What the person is told when a run's answer cannot be stored because of a "send as it is" choice (`answerToStore` gave null). */
export const NOT_STORED_AS_IS = "This run sent a value as it is that dp cannot take out of the answer with certainty, so the answer is shown but not stored.";
/** The same for a part of an import, whose file is kept as it is or not at all. */
export const FILE_NOT_STORED =
  "The answer holds a value that this run sent as it is, or something that looks like a secret, so it is shown but not stored. Ask the part again without sending that value.";

const LIMITS = BMO_CONVERSATION_LIMITS;
/** The owner of every conversation while sign-in is off. */
const LOCAL = "local";
const OWNER_RE = /^(?:local|[0-9a-f]{64})$/;
const ID_RE = /^[a-z0-9-]{1,40}$/;
const FOLDERS = [".dp", "bmo", "conversations"] as const;
const REL = FOLDERS.join("/");
const TITLE_MAX = 80;
/** Entries of an owner's folder looked at (dp keeps `kept` files): a folder someone filled cannot keep the server busy. */
const LOOK_MAX = 1000;
/** Left-out items stored with one answer: a question about large folders leaves out over a thousand files. */
const LEFT_OUT_KEPT = 100;

// ------------------------------------------------------------------ whose

/**
 * Whose conversations a request may see: the name of their folder, or null when there is none (sign-in is on and nobody is
 * signed in). "local" comes from `loginRequired` alone, so a request without a person never reaches the folder used with
 * sign-in off. Nobody can turn the folder's name back into the account.
 */
export function ownerOf(o: { loginRequired: boolean; user: UserEntry | null; usersFile: string }): string | null {
  if (o.loginRequired === false) return LOCAL;
  if (!o.user) return null;
  const who = o.user.id ? ["id", o.user.id] : ["name", realLoose(o.usersFile), o.user.name.toLowerCase()];
  return crypto
    .createHash("sha256")
    .update(["dp-bmo-owner", ...who].join("\u0000"), "utf-8")
    .digest("hex");
}

// ------------------------------------------------------------------ folders and the key

/** Why nothing can be stored or read here, in words that name no path outside the project. */
class StoreProblem extends Error {}

const isMissing = (e: unknown): boolean => (e as NodeJS.ErrnoException).code === "ENOENT";
const codeOf = (e: unknown): string => (e as NodeJS.ErrnoException).code ?? "error";

/**
 * The owner's folder, each level from the project down checked to be a real folder (not a link, not a file). `make`: create the
 * missing ones, one at a time, closed to other accounts, with the `.gitignore` before anything else is in there. Null when it
 * is not there (and `make` is false).
 */
function openFolder(projectRoot: string, owner: string, make: boolean): string | null {
  let dir = path.resolve(projectRoot);
  let rel = "";
  for (const name of [...FOLDERS, owner]) {
    dir = path.join(dir, name);
    rel = rel ? `${rel}/${name}` : name;
    // The owner's own folder is named by a hash, which says nothing to a person.
    const shown = name === owner ? `a folder in ${REL}` : rel;
    let st: fs.Stats | null = null;
    try {
      st = fs.lstatSync(dir);
    } catch (e) {
      if (!isMissing(e)) throw new StoreProblem(`dp cannot read ${shown} (${codeOf(e)}), so BMO conversations are not stored.`);
    }
    if (st && (st.isSymbolicLink() || !st.isDirectory())) throw new StoreProblem(`${shown} must be a plain folder (not a link or a file), so BMO conversations are not stored.`);
    if (!st && !make) return null;
    if (!make) continue;
    try {
      if (!st) fs.mkdirSync(dir, { mode: 0o700 });
      else if (rel.startsWith(REL) && st.mode & 0o077) fs.chmodSync(dir, 0o700);
      if (rel === REL) ignoreAll(dir);
    } catch (e) {
      throw new StoreProblem(`dp cannot write ${shown} (${codeOf(e)}), so BMO conversations are not stored.`);
    }
  }
  return dir;
}

/** `*` in the conversations folder's `.gitignore` (a link or another text there is replaced, never followed). */
function ignoreAll(dir: string): void {
  const file = path.join(dir, ".gitignore");
  try {
    const st = fs.lstatSync(file);
    if (st.isFile() && st.size === 2 && fs.readFileSync(file, "utf-8") === "*\n") return;
  } catch (e) {
    if (!isMissing(e)) throw e;
  }
  atomicWrite(file, "*\n", 0o600);
}

const KEY_BYTES = 32;
const KEY_NAME = `${CONVERSATION_KEY_FILE} (next to dp's key file)`;

/** Reads at most `max` bytes of a plain file through one handle, never through a link; null when there is no such file. `check`: refuses it by its facts. */
function readPlain(file: string, max: number, check?: (st: fs.Stats) => void): Buffer | "link" | "not a file" | "too large" | null {
  let fd: number;
  try {
    // O_NONBLOCK: a pipe planted under the name does not hold the server.
    fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
  } catch (e) {
    if (isMissing(e)) return null;
    if (codeOf(e) === "ELOOP") return "link";
    throw e;
  }
  try {
    const st = fs.fstatSync(fd);
    if (!st.isFile()) return "not a file";
    check?.(st);
    if (st.size > max) return "too large";
    const buf = Buffer.alloc(st.size + 1);
    let n = 0;
    for (let got = -1; n < buf.length && got !== 0; n += got) got = fs.readSync(fd, buf, n, buf.length - n, null);
    return n > st.size ? "too large" : buf.subarray(0, n); // it grew while it was read
  } finally {
    fs.closeSync(fd);
  }
}

/** The key, or null when there is none yet. StoreProblem when the file cannot be used: it is then never written over. */
function readKey(dir: string): Buffer | null {
  const uid = typeof process.getuid === "function" ? process.getuid() : undefined;
  let got: ReturnType<typeof readPlain>;
  try {
    got = readPlain(path.join(dir, CONVERSATION_KEY_FILE), 1024, (st) => {
      if (st.mode & 0o077) throw new StoreProblem(`${KEY_NAME} can be read or written by other accounts, so dp does not use it and BMO conversations are not stored. Run \`chmod 600\` on it.`);
      if (typeof uid === "number" && st.uid !== uid) throw new StoreProblem(`${KEY_NAME} belongs to another account, so dp does not use it and BMO conversations are not stored.`);
    });
  } catch (e) {
    if (e instanceof StoreProblem) throw e;
    throw new StoreProblem(`dp cannot read ${KEY_NAME}: ${codeOf(e)}. BMO conversations are not stored.`);
  }
  if (got === null) return null;
  if (got === "link" || got === "not a file") throw new StoreProblem(`${KEY_NAME} is not a plain file that dp made, so BMO conversations are not stored.`);
  const text = got === "too large" ? "" : got.toString("utf-8").replace(/\r?\n$/, "");
  const key = Buffer.from(text, "base64");
  if (key.length !== KEY_BYTES || key.toString("base64") !== text)
    throw new StoreProblem(`${KEY_NAME} is damaged, so BMO conversations are not stored. Remove it to start again (the conversations stored so far are then not shown).`);
  return key;
}

/** The key, made now when there is none. */
function keyForWriting(dir: string): Buffer {
  const have = readKey(dir);
  if (have) return have;
  try {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    fs.chmodSync(dir, 0o700); // this one folder only, never its parents
    createExclusive(path.join(dir, CONVERSATION_KEY_FILE), crypto.randomBytes(KEY_BYTES).toString("base64") + "\n", 0o600);
  } catch (e) {
    if (codeOf(e) !== "EEXIST") throw new StoreProblem(`dp cannot create ${KEY_NAME}: ${codeOf(e)}. BMO conversations are not stored.`);
  }
  const made = readKey(dir); // another dp's, when it was first
  if (!made) throw new StoreProblem(`dp cannot create ${KEY_NAME}. BMO conversations are not stored.`);
  return made;
}

// ------------------------------------------------------------------ what a file holds

/** The fields of one object of the file: `must` be there, `may` be there; any other makes the file unreadable. */
interface Shape {
  must: readonly string[];
  may: readonly string[];
}

/**
 * What a conversation's file holds, object by object. The strict parser below takes its fields and values from here, and so does
 * the public-surface snapshot (scripts/surface.ts), so a changed field cannot go unseen: later versions of dp read these files.
 */
export const CONVERSATION_FILE = {
  path: `${REL}/<owner>/<id>.json`,
  version: 1,
  objects: {
    file: { must: ["seal", "v", "conversation"], may: [] },
    conversation: { must: ["id", "title", "task", "version", "created", "updated", "turns"], may: ["draft"] },
    draft: { must: ["id", "at", "parts"], may: [] },
    turn: {
      must: ["n", "kind", "state", "selectors"],
      // `file` is an import file, as `IMPORT_SCHEMA` has it.
      may: ["split", "estTokens", "answer", "file", "warnings", "rests", "at", "hash", "template", "provider", "model", "version", "limits", "leftOut", "problem"],
    },
    warning: { must: ["pointer", "message"], may: [] },
    rest: { must: ["n", "at"], may: [] },
    selectors: { must: ["task"], may: STORED_KEYS.filter((k) => k !== "task") },
    "selectors.part": STORED_PART,
    split: { must: ["group", "of"], may: ["index", "covers", "short"] },
    "split.covers": { must: ["id", "name"], may: [] },
    problem: { must: ["kind", "at"], may: ["suggestedWindow"] },
    leftOut: { must: ["what", "reason"], may: ["include"] },
    limits: { must: ["window", "inputTokens", "replyTokens", "spareTokens"], may: [] },
    "limits.window": { must: ["tokens", "source"], may: [] },
    answer: { must: ["template", "shown", "heldBack", "unknowns", "counts"], may: [] },
    "answer.counts": { must: ["total", "cited", "partly", "general", "heldBack"], may: [] },
    statement: { must: ["index", "text", "status", "cites", "refersTo"], may: [] },
    cite: { must: ["kind", "ref", "ok"], may: ["lines", "problem", "target"] },
    "target:object": { must: ["to", "id", "name", "kind"], may: [] },
    "target:file": { must: ["to", "path", "from", "to_"], may: [] },
    "target:doc": { must: ["to", "id", "heading"], may: [] },
    "target:decision": { must: ["to", "id", "title"], may: [] },
    "target:comment": { must: ["to", "id"], may: [] },
    "target:sticky": { must: ["to", "id", "diagram"], may: [] },
    "target:attachment": { must: ["to", "name"], may: ["hash", "from", "to_"] },
    "target:answer": { must: ["to", "part", "statement", "text", "cites"], may: [] },
  },
  values: {
    turnKind: ["ask", "part", "combine"],
    turnState: ["waiting", "answered"],
    windowSource: ["typed", "reported", "table"],
    citeKind: ["model", "file", "decision", "note", "doc", "fact", "sticky", "comment", "attachment", "answer"],
    statementStatus: ["cited", "partly-cited", "general", "no-citation", "bad-cite"],
  },
} as const satisfies { path: string; version: number; objects: Record<string, Shape>; values: Record<string, readonly string[]> };

const HOLDS = CONVERSATION_FILE.objects;
const VALUES = CONVERSATION_FILE.values;

// ------------------------------------------------------------------ one file

/** The start of a file, up to the bytes the seal covers. */
const HEAD_RE = /^\{"seal":"([0-9a-f]{64})",$/;
const HEAD_BYTES = '{"seal":"",'.length + 64;

const sealOf = (key: Buffer, owner: string, id: string, rest: Buffer): Buffer =>
  crypto.createHmac("sha256", key).update(`dp-bmo-conversation\u0000${owner}\u0000${id}\u0000`, "utf-8").update(rest).digest();

function sealed(key: Buffer, owner: string, c: StoredConversation): Buffer {
  const rest = Buffer.from(`${JSON.stringify({ v: CONVERSATION_FILE.version, conversation: c }).slice(1)}\n`, "utf-8");
  return Buffer.concat([Buffer.from(`{"seal":"${sealOf(key, owner, c.id, rest).toString("hex")}",`, "utf-8"), rest]);
}

/** The conversation in a file's bytes, or null: another seal, or not what dp writes. */
function unsealed(key: Buffer, owner: string, id: string, bytes: Buffer): StoredConversation | null {
  const seal = HEAD_RE.exec(bytes.subarray(0, HEAD_BYTES).toString("latin1"))?.[1];
  if (!seal || !crypto.timingSafeEqual(Buffer.from(seal, "hex"), sealOf(key, owner, id, bytes.subarray(HEAD_BYTES)))) return null;
  try {
    const doc = fields(JSON.parse(bytes.toString("utf-8")), HOLDS.file);
    if (doc.v !== CONVERSATION_FILE.version) return null;
    const c = readConversation(doc.conversation);
    return c.id === id ? c : null;
  } catch {
    return null;
  }
}

// ------------------------------------------------------------------ the strict parser (every object is built anew from known fields)

class NotStored extends Error {}
const TEXT_MAX = 200_000;
const LIST_MAX = 5000;
const ISO_RE = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/;

/** `v` as an object with every field that must be there, perhaps those that may be, and no other. */
function fields(v: unknown, { must, may }: Shape): Obj {
  if (!isObj(v)) throw new NotStored("not an object");
  for (const k of Object.keys(v)) if (!must.includes(k) && !may.includes(k)) throw new NotStored(`unknown field ${k}`);
  for (const k of must) if (!Object.hasOwn(v, k)) throw new NotStored(`no ${k}`);
  return v;
}
function text(v: unknown, max = TEXT_MAX): string {
  if (typeof v !== "string" || v.length > max) throw new NotStored("not text");
  return v;
}
function matching(v: unknown, re: RegExp): string {
  if (typeof v !== "string" || !re.test(v)) throw new NotStored("not in its form");
  return v;
}
function whole(v: unknown, min = 0): number {
  if (typeof v !== "number" || !Number.isSafeInteger(v) || v < min) throw new NotStored("not a whole number");
  return v;
}
function oneOf<T extends string>(v: unknown, of: readonly T[]): T {
  if (!(of as readonly unknown[]).includes(v)) throw new NotStored("not one of its values");
  return v as T;
}
function list<T>(v: unknown, read: (x: unknown) => T, max = LIST_MAX): T[] {
  if (!Array.isArray(v) || v.length > max) throw new NotStored("not a list");
  return v.map((x) => read(x));
}
/** `{k: read(v)}`, or nothing when the field is not there. */
const opt = <K extends string, T>(o: Obj, k: K, read: (v: unknown) => T): { [P in K]?: T } => (o[k] === undefined ? {} : ({ [k]: read(o[k]) } as { [P in K]: T }));
const orNull =
  <T>(read: (v: unknown) => T) =>
  (v: unknown): T | null =>
    v === null ? null : read(v);

/** `depth`: a statement of an earlier part brings its own cites, which bring none (a cite of a cite is not made by any template). */
function readCite(v: unknown, depth = 0): BmoCheckedCite {
  const o = fields(v, HOLDS.cite);
  if (typeof o.ok !== "boolean") throw new NotStored("ok");
  return { kind: oneOf(o.kind, VALUES.citeKind), ref: text(o.ref), ...opt(o, "lines", text), ok: o.ok, ...opt(o, "problem", text), ...opt(o, "target", (t) => readTarget(t, depth)) };
}

function readTarget(v: unknown, depth: number): BmoCiteTarget {
  const to = isObj(v) ? v.to : undefined;
  switch (to) {
    case "object": {
      const o = fields(v, HOLDS["target:object"]);
      return { to, id: text(o.id), name: text(o.name), kind: text(o.kind) };
    }
    case "file": {
      const o = fields(v, HOLDS["target:file"]);
      return { to, path: text(o.path), from: whole(o.from), to_: whole(o.to_) };
    }
    case "doc": {
      const o = fields(v, HOLDS["target:doc"]);
      return { to, id: text(o.id), heading: text(o.heading) };
    }
    case "decision": {
      const o = fields(v, HOLDS["target:decision"]);
      return { to, id: text(o.id), title: text(o.title) };
    }
    case "comment":
      return { to, id: text(fields(v, HOLDS["target:comment"]).id) };
    case "sticky": {
      const o = fields(v, HOLDS["target:sticky"]);
      return { to, id: text(o.id), diagram: text(o.diagram) };
    }
    case "attachment": {
      const o = fields(v, HOLDS["target:attachment"]);
      return { to, name: text(o.name), ...opt(o, "hash", (h) => matching(h, /^[0-9a-f]{64}$/)), ...opt(o, "from", whole), ...opt(o, "to_", whole) };
    }
    case "answer": {
      if (depth > 0) throw new NotStored("a cite in a cite");
      const o = fields(v, HOLDS["target:answer"]);
      return { to, part: whole(o.part), statement: whole(o.statement), text: text(o.text), cites: list(o.cites, (c) => readCite(c, depth + 1)) };
    }
    default:
      throw new NotStored("target");
  }
}

function readStatement(v: unknown): BmoStatement {
  const o = fields(v, HOLDS.statement);
  return { index: whole(o.index), text: text(o.text), status: oneOf(o.status, VALUES.statementStatus), cites: list(o.cites, (c) => readCite(c)), refersTo: list(o.refersTo, (x) => text(x)) };
}

function readAnswer(v: unknown): BmoCitedAnswer {
  const o = fields(v, HOLDS.answer);
  const n = fields(o.counts, HOLDS["answer.counts"]);
  return {
    template: text(o.template, 200),
    shown: list(o.shown, readStatement),
    heldBack: list(o.heldBack, readStatement),
    unknowns: list(o.unknowns, (x) => text(x)),
    counts: { total: whole(n.total), cited: whole(n.cited), partly: whole(n.partly), general: whole(n.general), heldBack: whole(n.heldBack) },
  };
}

function readLimits(v: unknown): BmoRunLimits {
  const o = fields(v, HOLDS.limits);
  const w = fields(o.window, HOLDS["limits.window"]);
  return {
    window: { tokens: whole(w.tokens), source: oneOf(w.source, VALUES.windowSource) },
    inputTokens: whole(o.inputTokens),
    replyTokens: whole(o.replyTokens),
    spareTokens: whole(o.spareTokens),
  };
}

function readLeftOut(v: unknown): BmoLeftOut {
  const o = fields(v, HOLDS.leftOut);
  return { what: text(o.what), reason: text(o.reason), ...opt(o, "include", text) };
}

function readProblem(v: unknown): BmoTurnProblem {
  const o = fields(v, HOLDS.problem);
  return { kind: matching(o.kind, /^[a-z-]{1,40}$/), at: matching(o.at, ISO_RE), ...opt(o, "suggestedWindow", (x) => whole(x, 1)) };
}

function readSplit(v: unknown): NonNullable<StoredTurn["split"]> {
  const o = fields(v, HOLDS.split);
  if (o.short !== undefined && o.short !== true) throw new NotStored("short");
  const covers = (x: unknown) => {
    const c = fields(x, HOLDS["split.covers"]);
    return { id: text(c.id), name: text(c.name) };
  };
  return { group: whole(o.group, 1), ...opt(o, "index", (x) => whole(x, 1)), of: whole(o.of, 1), ...opt(o, "covers", (x) => list(x, covers)), ...(o.short ? { short: true as const } : {}) };
}

/** An import file, by the same strict parser as one a person brings. */
function readFile(v: unknown): ImportFile {
  const { file } = parseImportFile(JSON.stringify(v));
  if (!file) throw new NotStored("not an import file");
  return file;
}

function readWarning(v: unknown): FieldError {
  const o = fields(v, HOLDS.warning);
  return { pointer: text(o.pointer), message: text(o.message) };
}

function readRest(v: unknown): TurnAt {
  const o = fields(v, HOLDS.rest);
  return { n: whole(o.n, 1), at: matching(o.at, ISO_RE) };
}

function readDraft(v: unknown): BmoConversationDraft {
  const o = fields(v, HOLDS.draft);
  return { id: text(o.id, 200), at: matching(o.at, ISO_RE), parts: list(o.parts, (x) => whole(x, 1), LIMITS.parts) };
}

function readTurn(v: unknown): StoredTurn {
  const o = fields(v, HOLDS.turn);
  const state = oneOf(o.state, VALUES.turnState);
  const selectors = parseStoredSelectors(o.selectors);
  const imports = isImportTurn({ selectors });
  if (imports && !selectors.part) throw new NotStored("an import is stored in parts only");
  const has = imports ? o.file : o.answer;
  if ((state === "answered") !== (has !== undefined)) throw new NotStored("an answered turn has an answer, a waiting one has none");
  if ((imports ? o.answer : (o.file ?? o.warnings ?? o.rests)) !== undefined) throw new NotStored("the answer of another task");
  return {
    n: whole(o.n, 1),
    kind: oneOf(o.kind, VALUES.turnKind),
    state,
    selectors,
    ...opt(o, "split", readSplit),
    ...opt(o, "estTokens", whole),
    ...opt(o, "answer", readAnswer),
    ...opt(o, "file", readFile),
    ...opt(o, "warnings", (x) => list(x, readWarning)),
    ...opt(o, "rests", (x) => list(x, readRest, LIMITS.parts)),
    ...opt(o, "at", (x) => matching(x, ISO_RE)),
    ...opt(o, "hash", (x) => matching(x, /^[0-9a-f]{1,128}$/)),
    ...opt(o, "template", (x) => text(x, 200)),
    ...opt(
      o,
      "provider",
      orNull((x) => text(x, 200)),
    ),
    ...opt(
      o,
      "model",
      orNull((x) => text(x, 500)),
    ),
    ...opt(o, "version", (x) => text(x, 500)),
    ...opt(o, "limits", orNull(readLimits)),
    ...opt(o, "leftOut", (x) => list(x, readLeftOut)),
    ...opt(o, "problem", readProblem),
  };
}

function readConversation(v: unknown): StoredConversation {
  const o = fields(v, HOLDS.conversation);
  const turns = list(o.turns, readTurn, LIMITS.turns);
  if (turns.some((t, i) => i > 0 && t.n <= turns[i - 1]!.n)) throw new NotStored("the turns are not in order");
  return {
    id: matching(o.id, ID_RE),
    title: text(o.title, 1000),
    task: oneOf(o.task, TASK_IDS),
    version: text(o.version, 500),
    created: matching(o.created, ISO_RE),
    updated: matching(o.updated, ISO_RE),
    turns,
    ...opt(o, "draft", readDraft),
  };
}

/** A turn as it is written: only what is kept of its selectors (never a picked local file, a "send as it is" choice, the earlier
 *  turns or a combine turn's answers), and its question masked. */
function turnToWrite(t: StoredTurn): StoredTurn {
  const kept = Object.fromEntries(STORED_KEYS.filter((k) => t.selectors[k] !== undefined).map((k) => [k, t.selectors[k]])) as unknown as Selectors;
  return { ...t, selectors: kept.text === undefined ? kept : { ...kept, text: masked(kept.text) } };
}

// ------------------------------------------------------------------ the store

/** Newest first; the same moment by ID, so the order is always the same. */
const newestFirst = (a: StoredConversation, b: StoredConversation): number =>
  a.updated !== b.updated ? (a.updated < b.updated ? 1 : -1) : a.created !== b.created ? (a.created < b.created ? 1 : -1) : a.id < b.id ? -1 : 1;

/** One person's conversations in one project. Cheap to make: nothing is read until it is asked. */
export class ConversationStore {
  readonly #root: string;
  readonly #owner: string;
  readonly #readOnly: boolean;
  readonly #keyDir: string | undefined;
  readonly #now: () => Date;

  /** `readOnly`: a read-only server stores conversations too, but never touches the project's own `.gitignore`. */
  constructor(o: { projectRoot: string; owner: string; readOnly?: boolean; keyDir?: string; now?: () => Date }) {
    if (!OWNER_RE.test(o.owner)) throw new Error("Not an owner of conversations (ownerOf).");
    this.#root = path.resolve(o.projectRoot);
    this.#owner = o.owner;
    this.#readOnly = o.readOnly === true;
    this.#keyDir = o.keyDir;
    this.#now = o.now ?? (() => new Date());
  }

  #keys(): string {
    return path.resolve(this.#keyDir ?? defaultKeyDir());
  }

  /** The owner's folder and the key; `dir` null: nothing is stored yet. StoreProblem when either cannot be used. */
  #open(): { dir: string | null; key: Buffer | null } {
    return { dir: openFolder(this.#root, this.#owner, false), key: readKey(this.#keys()) };
  }

  /** Why nothing can be stored or read here (the key file cannot be used, a linked folder), in words; null when it can. */
  problem(): string | null {
    try {
      this.#open();
      return null;
    } catch (e) {
      if (e instanceof StoreProblem) return e.message;
      throw e;
    }
  }

  #read(dir: string, key: Buffer | null, id: string): StoredConversation | null {
    if (!key) return null; // without the key no file here can be dp's
    let bytes: ReturnType<typeof readPlain>;
    try {
      bytes = readPlain(path.join(dir, `${id}.json`), LIMITS.bytes);
    } catch {
      return null;
    }
    return Buffer.isBuffer(bytes) ? unsealed(key, this.#owner, id, bytes) : null;
  }

  /** Every conversation that is the owner's and dp's, newest first, and how many other entries the folder holds. */
  #all(): { all: StoredConversation[]; skipped: number } {
    let dir: string | null;
    let key: Buffer | null;
    let names: string[];
    try {
      ({ dir, key } = this.#open());
      if (!dir) return { all: [], skipped: 0 };
      names = fs.readdirSync(dir).filter((n) => !n.startsWith(".")); // a half-written file of a crash starts with a dot
    } catch {
      return { all: [], skipped: 0 }; // `problem` says why
    }
    const all: StoredConversation[] = [];
    for (const name of names.slice(0, LOOK_MAX)) {
      const id = name.endsWith(".json") ? name.slice(0, -5) : "";
      const c = ID_RE.test(id) ? this.#read(dir, key, id) : null;
      if (c) all.push(c);
    }
    return { all: all.sort(newestFirst), skipped: names.length - all.length };
  }

  /** The owner's conversations, newest first (empty when `problem` says why; the route puts the two together). */
  list(): Omit<BmoConversationList, "problem"> {
    const { all, skipped } = this.#all();
    return { conversations: all.map(summaryOf), skipped };
  }

  /** One conversation; null when it is not there, not the owner's or not valid: the answer never says which. */
  get(id: string): StoredConversation | null {
    if (typeof id !== "string" || !ID_RE.test(id)) return null;
    try {
      const { dir, key } = this.#open();
      return dir ? this.#read(dir, key, id) : null;
    } catch (e) {
      if (e instanceof StoreProblem) return null;
      throw e;
    }
  }

  /**
   * Store a new conversation under an ID made here, then delete the owner's oldest beyond `kept`. BmoError "refused" when it
   * cannot be stored (`problem`, a full disk, too large): the caller still has its answer to show.
   */
  create(c: { task: BmoTaskId; title: string; version: string; turns: StoredTurn[] }): StoredConversation {
    const at = this.#now().toISOString();
    const made = this.#write({ id: crypto.randomBytes(16).toString("hex"), title: c.title, task: c.task, version: c.version, created: at, updated: at, turns: c.turns });
    this.#prune(made.id);
    return made;
  }

  /**
   * Read a conversation again, change it with `fn` and write it. Null when it is gone (deleted meanwhile, or never the owner's):
   * it is never made again. Its ID and its start stay; `updated` is now. BmoError "refused" as for `create`.
   */
  update(id: string, fn: (c: StoredConversation) => StoredConversation): StoredConversation | null {
    const was = this.get(id);
    if (!was) return null;
    const next = fn(structuredClone(was));
    return this.#write({ ...next, id: was.id, created: was.created, updated: this.#now().toISOString() });
  }

  /** Delete one conversation; false when `get` would not give it. */
  delete(id: string): boolean {
    if (!this.get(id)) return false;
    try {
      fs.unlinkSync(path.join(openFolder(this.#root, this.#owner, false)!, `${id}.json`));
      return true;
    } catch (e) {
      if (isMissing(e)) return false;
      throw new BmoError("refused", `dp could not delete the conversation (${codeOf(e)}).`);
    }
  }

  /** Write one conversation and give it as it is read back. */
  #write(c: StoredConversation): StoredConversation {
    if (c.turns.length > LIMITS.turns) throw new BmoError("refused", `This conversation has ${LIMITS.turns} turns, the most dp keeps in one. Start a new conversation.`);
    let kept: StoredConversation;
    try {
      const raw = { id: c.id, title: titleOf(c.title), task: c.task, version: c.version, created: c.created, updated: c.updated, turns: c.turns.map(turnToWrite), draft: c.draft };
      kept = readConversation(JSON.parse(JSON.stringify(raw)));
    } catch {
      // Not written: `list` would skip it. A cite with its quote ends here too (an answer that did not go through `answerToStore`).
      throw new BmoError("refused", "dp could not store this conversation: it holds something that dp does not keep.");
    }
    try {
      const key = keyForWriting(this.#keys());
      const bytes = sealed(key, this.#owner, kept);
      if (bytes.length > LIMITS.bytes) throw new BmoError("refused", `This conversation would be larger than ${LIMITS.bytes / 1_000_000} MB, the most dp keeps in one. Start a new conversation.`);
      const first = openFolder(this.#root, this.#owner, false) === null;
      const dir = openFolder(this.#root, this.#owner, true)!;
      if (first && !this.#readOnly) {
        try {
          ensureGitignored(this.#root);
        } catch {
          // The folder's own `.gitignore` keeps it out of git all the same.
        }
      }
      atomicWrite(path.join(dir, `${kept.id}.json`), bytes, 0o600);
    } catch (e) {
      if (e instanceof BmoError) throw e;
      throw new BmoError("refused", e instanceof StoreProblem ? e.message : `dp could not write the conversation (${codeOf(e)}).`);
    }
    return kept;
  }

  /** Delete the oldest beyond `kept`, never `made` (a clock that was set back) and never a file `list` skips. */
  #prune(made: string): void {
    const others = this.#all().all.filter((c) => c.id !== made);
    for (const c of others.slice(LIMITS.kept - 1)) {
      try {
        this.delete(c.id);
      } catch {
        // It goes with the next one.
      }
    }
  }
}

// ------------------------------------------------------------------ what is shown

/** What an import in parts is about, and the last draft made from it. */
function importOf(c: StoredConversation): { about?: BmoImportAbout; draft?: BmoConversationDraft } {
  const first = c.turns[0];
  if (!first || !isImportTurn(first)) return {};
  const { level, container } = first.selectors;
  return { about: { ...(level === "c2" || level === "c3" ? { level } : {}), ...(container !== undefined ? { container } : {}) }, ...(c.draft ? { draft: c.draft } : {}) };
}

/** Whether an earlier part that this one was made with was answered again since, or has no answer any more. */
const isOutdated = (t: StoredTurn, turns: readonly StoredTurn[]): boolean => !!t.rests?.some((r) => turns.find((x) => x.n === r.n)?.at !== r.at);

const summaryOf = (c: StoredConversation): BmoConversationSummary => ({
  id: c.id,
  title: c.title,
  task: c.task,
  version: c.version,
  created: c.created,
  updated: c.updated,
  turns: c.turns.length,
  waiting: c.turns.filter((t) => t.state === "waiting").length,
  ...importOf(c),
});

/** The first turn waiting for an answer whose turn it is: a combine turn only once every part of its split is answered. */
function nextOf(turns: readonly StoredTurn[]): number | null {
  const ready = (t: StoredTurn): boolean => {
    if (t.kind !== "combine") return true;
    const parts = turns.filter((p) => p.kind === "part" && p.split?.group === t.split?.group);
    return parts.length > 0 && parts.every((p) => p.state === "answered");
  };
  return turns.find((t) => t.state === "waiting" && ready(t))?.n ?? null;
}

/** A conversation as its owner gets it, field by field: what only the server uses (a part's selector, picked docs) stays here. */
export function publicConversation(c: StoredConversation): BmoConversation {
  return {
    id: c.id,
    title: c.title,
    task: c.task,
    version: c.version,
    created: c.created,
    updated: c.updated,
    turns: c.turns.map((t) => {
      const s = t.selectors;
      return {
        n: t.n,
        kind: t.kind,
        state: t.state,
        question: s.text ?? "",
        ...(t.split ? { split: t.split } : {}),
        ...(s.refs ? { refs: s.refs } : {}),
        ...(s.diagram !== undefined ? { diagram: s.diagram } : {}),
        ...(s.lens !== undefined ? { lens: s.lens } : {}),
        ...(s.include ? { include: s.include } : {}),
        ...(t.estTokens !== undefined ? { estTokens: t.estTokens } : {}),
        ...(t.answer ? { answer: t.answer } : {}),
        ...(t.file ? { proposal: proposalOf(t.file, t.warnings ?? []) } : {}),
        ...(isOutdated(t, c.turns) ? { outdated: true as const } : {}),
        ...(t.at !== undefined ? { at: t.at } : {}),
        ...(t.hash !== undefined ? { hash: t.hash } : {}),
        ...(t.template !== undefined ? { template: t.template } : {}),
        ...(t.provider !== undefined ? { provider: t.provider } : {}),
        ...(t.model !== undefined ? { model: t.model } : {}),
        ...(t.version !== undefined ? { version: t.version } : {}),
        ...(t.limits !== undefined ? { limits: t.limits } : {}),
        ...(t.leftOut ? { leftOut: t.leftOut } : {}),
        ...(t.problem ? { problem: t.problem } : {}),
      };
    }),
    next: nextOf(c.turns),
    ...importOf(c),
  };
}

// ------------------------------------------------------------------ one sender per turn

/** The turns being sent now, in this process. */
const sending = new Set<string>();

/**
 * Take a turn before its prompt is sent, so a second tab is refused before anything is paid for: `n` a stored turn, "next" a new
 * question in the conversation. Gives the release (harmless when called twice); BmoError "busy" (409) when it is taken.
 */
export function reserveTurn(projectRoot: string, owner: string, id: string, n: number | "next"): () => void {
  const key = JSON.stringify([realLoose(projectRoot), owner, id, n]);
  if (sending.has(key)) {
    throw new BmoError("busy", `${n === "next" ? "The next turn of this conversation" : "This turn"} is being sent from another tab or window. Wait for its answer, then open the conversation again.`);
  }
  sending.add(key);
  let held = true;
  return () => {
    if (held) sending.delete(key);
    held = false; // a second call must not free the turn for whoever holds it by then
  };
}

// ------------------------------------------------------------------ removal

/** Delete every conversation of `owner` in the project (never through a link: a linked folder is refused). BmoError "refused" says why it could not. */
export function removeConversationsOf(projectRoot: string, owner: string): void {
  if (!OWNER_RE.test(owner)) throw new Error("Not an owner of conversations (ownerOf).");
  try {
    const dir = openFolder(projectRoot, owner, false);
    if (dir) fs.rmSync(dir, { recursive: true, force: true }); // a link inside is removed as a link
  } catch (e) {
    throw new BmoError("refused", e instanceof StoreProblem ? e.message.replace("are not stored", "are not deleted") : `dp could not delete them (${codeOf(e)}).`);
  }
}

/**
 * After an account was removed: delete the person's conversations in each of `projects`. Never throws, as the account is gone
 * by then; gives the projects where it did not work, with the reason, for the log or the terminal.
 */
export function removeConversationsOfPerson(projects: readonly { name: string; root: string }[], user: UserEntry, usersFile: string): { project: string; why: string }[] {
  const failed: { project: string; why: string }[] = [];
  for (const p of projects) {
    try {
      removeConversationsOf(p.root, ownerOf({ loginRequired: true, user, usersFile })!);
    } catch (e) {
      failed.push({ project: p.name, why: (e as Error).message });
    }
  }
  return failed;
}

// ------------------------------------------------------------------ masking

/** `text` with what looks like a secret masked, outside any build (no choice of a run applies); all of it when that fails. */
function masked(s: string): string {
  const r = redactText(s);
  return r.failed ? MASK : r.text;
}

/**
 * Finds the values a choice let through, wherever they stand in a text: the longest first, in any letter case, and with the
 * backslashes Markdown puts before a sign (`db\_pass`). Null when there are none.
 */
function finderOf(values: readonly string[]): RegExp | null {
  const parts = [...new Set(values)]
    .filter((v) => v !== "")
    .sort((a, b) => b.length - a.length || (a < b ? -1 : 1))
    .map((v) => [...v].map((ch) => (/[\p{L}\p{N}]/u.test(ch) ? ch : `\\\\?\\u{${ch.codePointAt(0)!.toString(16)}}`)).join(""));
  return parts.length ? new RegExp(parts.join("|"), "giu") : null;
}

/**
 * A question or another text of a run as it may be stored: the values the run's "send as it is" choice let through (`sent`) and
 * what looks like a secret are masked. The store masks questions and titles itself; a caller with a choice masks them first,
 * with the values only it knows.
 */
export function textToStore(s: string, sent?: SentValues): string {
  const find = finderOf(sent?.values ?? []);
  return masked(find ? s.replace(find, MASK) : s);
}

/**
 * An answer as it may be stored: no cite keeps its quote, the values the run let through with "send as it is" are masked wherever
 * they stand, then whatever looks like a secret. Null when dp cannot list those values (`complete` false): the answer is then
 * shown and not stored (`NOT_STORED_AS_IS`). Statuses, kinds and line numbers of targets are dp's own words and stay.
 */
export function answerToStore(answer: BmoCitedAnswer, sent: SentValues): BmoCitedAnswer | null {
  if (!sent.complete) return null;
  const find = finderOf(sent.values);
  const clean = (s: string): string => masked(find ? s.replace(find, MASK) : s);
  const target = (t: BmoCiteTarget): BmoCiteTarget => {
    switch (t.to) {
      case "object":
        return { to: t.to, id: clean(t.id), name: clean(t.name), kind: clean(t.kind) };
      case "file":
        return { to: t.to, path: clean(t.path), from: t.from, to_: t.to_ };
      case "doc":
        return { to: t.to, id: clean(t.id), heading: clean(t.heading) };
      case "decision":
        return { to: t.to, id: clean(t.id), title: clean(t.title) };
      case "comment":
        return { to: t.to, id: clean(t.id) };
      case "sticky":
        return { to: t.to, id: clean(t.id), diagram: clean(t.diagram) };
      case "attachment":
        // The hash names a stored file; one that a value let through stands in is dropped, as a masked one names nothing.
        return {
          to: t.to,
          name: clean(t.name),
          ...(t.hash !== undefined && clean(t.hash) === t.hash ? { hash: t.hash } : {}),
          ...(t.from !== undefined ? { from: t.from } : {}),
          ...(t.to_ !== undefined ? { to_: t.to_ } : {}),
        };
      case "answer":
        return { to: t.to, part: t.part, statement: t.statement, text: clean(t.text), cites: t.cites.map(cite) };
      default:
        return t satisfies never;
    }
  };
  const cite = (c: BmoCheckedCite): BmoCheckedCite => ({
    kind: c.kind,
    ref: clean(c.ref),
    ...(c.lines !== undefined ? { lines: clean(c.lines) } : {}),
    ok: c.ok,
    ...(c.problem !== undefined ? { problem: clean(c.problem) } : {}),
    ...(c.target ? { target: target(c.target) } : {}),
  });
  const statement = (s: BmoStatement): BmoStatement => ({ index: s.index, text: clean(s.text), status: s.status, cites: s.cites.map(cite), refersTo: s.refersTo.map(clean) });
  return {
    template: answer.template,
    shown: answer.shown.map(statement),
    heldBack: answer.heldBack.map(statement),
    unknowns: answer.unknowns.map(clean),
    counts: { total: answer.counts.total, cited: answer.counts.cited, partly: answer.counts.partly, general: answer.counts.general, heldBack: answer.counts.heldBack },
  };
}

/**
 * The checked file of a part of an import as it may be stored, or why it may not. It is kept whole or not at all: with a part of a
 * value masked it would make another draft than the one the person saw.
 */
export function importToStore(file: ImportFile, warnings: readonly FieldError[], sent: SentValues): { file: ImportFile; warnings: FieldError[] } | { why: string } {
  if (!sent.complete) return { why: NOT_STORED_AS_IS };
  const find = finderOf(sent.values);
  const holds = (v: unknown): boolean => {
    if (typeof v === "string") return (!!find && v.search(find) >= 0) || masked(v) !== v;
    if (Array.isArray(v)) return v.some(holds);
    return isObj(v) && Object.entries(v).some(([k, x]) => holds(k) || holds(x));
  };
  if (holds(file)) return { why: FILE_NOT_STORED };
  return { file, warnings: warnings.map((w) => ({ pointer: textToStore(w.pointer, sent), message: textToStore(w.message, sent) })) };
}

// ------------------------------------------------------------------ titles and earlier turns

/** Of the items a prompt left out, what is stored with its answer: the first ones, then how many more there were. */
export function leftOutToStore(leftOut: readonly BmoLeftOut[]): BmoLeftOut[] {
  const more = leftOut.length - LEFT_OUT_KEPT;
  return more > 0 ? [...leftOut.slice(0, LEFT_OUT_KEPT), { what: `${more} more`, reason: "not listed here" }] : [...leftOut];
}

/** Why a conversation takes no further question, or null. Asked before the run: an answer that is paid for should find room. */
export function fullProblem(c: StoredConversation): string | null {
  const next = "Start a new conversation for the next question.";
  if (c.turns.some(isImportTurn)) return "This conversation holds the parts of an import, so it takes no question. Start a new conversation for it.";
  if (c.turns.length >= LIMITS.turns) return `This conversation has ${LIMITS.turns} turns, the most dp keeps in one. ${next}`;
  return Buffer.byteLength(JSON.stringify(c)) > LIMITS.fullBytes ? `This conversation is full: dp keeps at most ${LIMITS.bytes / 1_000_000} MB in one, and the next answers need room. ${next}` : null;
}

/** Why a part of an import is not sent: its answer might find no room. What it has now is replaced, so it does not count. */
export function noRoomFor(c: StoredConversation, turn: StoredTurn): string | null {
  const { file: _file, warnings: _warnings, ...without } = turn;
  const now = Buffer.byteLength(JSON.stringify({ ...c, turns: c.turns.map((t) => (t.n === turn.n ? without : t)) }));
  if (now + TASKS[turn.selectors.task].maxOutputTokens * 4 <= LIMITS.bytes) return null;
  return `This conversation has no room for another answer: dp keeps at most ${LIMITS.bytes / 1_000_000} MB in one. Make the draft from the parts you have, apply it, and import the rest after that.`;
}

/** The title of a conversation that starts with `question`: its first words on one line, masked before they are cut (a cut secret is not recognised). */
export function titleOf(question: string): string {
  const line = terminalLine(masked(question)).replace(/\s+/g, " ").trim();
  const chars = [...line];
  return chars.length > TITLE_MAX
    ? `${chars
        .slice(0, TITLE_MAX - 1)
        .join("")
        .trimEnd()}…`
    : line || "Conversation";
}

/** Texts that go into one turn of `max` characters together: each gets an equal share, and what a short one leaves goes to the others. A cut one ends in "…". */
function shared(texts: readonly string[], max: number): string[] {
  const out = [...texts];
  let room = max - (texts.length - 1); // the line breaks between them
  let open = texts.length;
  for (const { s, i } of texts.map((s, i) => ({ s, i })).sort((a, b) => a.s.length - b.s.length || a.i - b.i)) {
    const share = Math.max(1, Math.floor(room / open--));
    if (s.length > share) out[i] = `${s.slice(0, share - 1).trimEnd()}…`;
    room -= out[i]!.length;
  }
  return out;
}

/**
 * The earlier turns that go into the prompt of a turn, oldest first and within the ask limits: per answered question what the
 * person asked and what BMO answered; for a split its combined answer, or while there is none the answers its parts gave.
 * `beforeGroupOf`: the turn the prompt is for. What stands before its question counts, so every part of a split gets the same.
 */
export function earlierTurns(c: StoredConversation, beforeGroupOf?: number): BmoTurn[] {
  const forTurn = c.turns.find((t) => t.n === beforeGroupOf);
  const end = forTurn ? (forTurn.split?.group ?? forTurn.n) : (beforeGroupOf ?? Infinity);
  const out: BmoTurn[] = [];
  const seen = new Set<number>();
  for (const t of c.turns) {
    const start = t.split?.group ?? t.n;
    if (start >= end || seen.has(start)) continue;
    seen.add(start);
    const answered = c.turns.filter((x) => (x.split?.group ?? x.n) === start && x.answer);
    if (!answered.length) continue;
    const texts = (kind: "combine" | "other") =>
      answered
        .filter((x) => (x.kind === "combine") === (kind === "combine"))
        .map((x) => historyText(x.answer!))
        .filter(Boolean);
    // A combined answer that has nothing to show stands for nothing: the parts' answers do.
    const combined = texts("combine");
    const answers = combined.length ? combined : shared(texts("other"), BMO_ASK_LIMITS.turnChars);
    out.push({ role: "you", text: t.selectors.text ?? "" }, { role: "bmo", text: answers.join("\n") });
  }
  return historyToSend(out, BMO_ASK_LIMITS);
}

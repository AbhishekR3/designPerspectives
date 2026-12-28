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
 * - **A prompt that waits** for the person's own agent (`handoffBackend.ts`) goes with its conversation, however that goes: deleted, pruned
 *   or removed with the account. Not on a read-only server, which changes no file of the project, and not with a file that is skipped.
 * - **Never stored**: a prompt, a cite's quoted text, a picked local file, a "send as it is" choice, a provider's error text.
 *   `answerToStore` takes the values such a choice let through out of the answer; the question and the title are masked on every
 *   write. The parser refuses a cite with a quote, so an answer that did not go through `answerToStore` is not written.
 * - **A part of an import** (or of the relationship labels) keeps its checked import file in place of an answer, whole: a value
 *   cannot be taken out of it, as the draft is made from it. `importToStore` refuses a file that holds one a "send as it is" choice
 *   let through, or anything that looks like a secret. `rests` says which earlier answers it was made with.
 * - **A talk** (Wave 20, "Talk it through") is a conversation of its own kind, at most one for each person and project, under an ID that
 *   starts with `talk-`. It is not among the `kept`, is never pruned and is in no list. What a change does to it is in `talkStore.ts`;
 *   the plan of its rounds is worked out at each look and never stored.
 *
 * Synchronous on purpose: within one process a read, the change and the write are never interleaved with another request's.
 */

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { keyDir as defaultKeyDir } from "../core/credentials.js";
import { logError } from "../core/logContext.js";
import { FolderProblem, privateFolder } from "../core/privateFolder.js";
import { ensureGitignored, type UserEntry } from "../core/users.js";
import { atomicWrite, isObj, realLoose, terminalLine, type Obj } from "../core/util.js";
import { historyText, historyToSend } from "../shared/bmoHistory.js";
import { MASK } from "../shared/secretFields.js";
import {
  BMO_ASK_LIMITS,
  BMO_CONVERSATION_LIMITS,
  BMO_TALK_LIMITS,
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
  type BmoTalkAsked,
  type BmoTalkKind,
  type BmoTalkQuestion,
  type BmoTalkReply,
  type BmoTaskId,
  type BmoTurn,
  type BmoTurnProblem,
  type FieldError,
  type ImportFile,
} from "../shared/types.js";
import { parseImportFile } from "../import/schema.js";
import { BmoError } from "./backend.js";
import { clearBmoHandoffOf } from "./handoffBackend.js";
import { proposalOf } from "./importParts.js";
import { codeOf, CONVERSATION_KEY_FILE, isMissing, isSealed, keyForWriting, readKey, readPlain, sealed, StoreProblem, type KeyWords } from "./localKey.js";
import { BMO_HANDOFF_FOLDER } from "./prompts.js";
import { redactText, type SentValues } from "./redact.js";
import { parseStoredSelectors, type Selectors } from "./runTask.js";
import { STORED_KEYS, STORED_PART, STORED_SAID, STORED_TALK } from "./storedSelectors.js";
import { TASK_IDS, TASKS } from "./tasks.js";

export { CONVERSATION_KEY_FILE, type SentValues };

/** A turn as it is stored: the public one, with the selectors the server builds its prompt from in place of their public parts. */
export interface StoredTurn extends Omit<BmoConversationTurn, "question" | "refs" | "diagram" | "lens" | "include" | "proposal" | "outdated"> {
  selectors: Selectors;
  /** An answered part of an import: its checked import file, and what the checks said of it. */
  file?: ImportFile;
  warnings?: FieldError[];
  /** The earlier parts that file was made with: their numbers, and when each was answered. */
  rests?: TurnAt[];
  /** What the person's role saw of the turn's version when it was planned or answered (Wave 19, `shownKey` in sight.ts); not there for a person who saw everything. */
  sight?: string;
  /** A round (Wave 20): the part it is about, as it was called when the round was opened. Its ID is `selectors.element`. */
  about?: { name: string; kind: BmoTalkKind };
  /** A round that waits: its prompt is in files for the person's own agent. It is gone when the round is opened anew, with another prompt. */
  written?: true;
  /** An answered round: the questions of the answer, what the person said to them (by question number), and the statements they keep (their `index`). */
  asked?: BmoTalkAsked;
  replies?: Record<string, StoredReply>;
  kept?: number[];
  /** An answered round whose prompt had digests of the code: what the project closed then (`closesNow`, a hash). */
  closes?: string;
}

/** What the person said to a question of a round, and when. */
export type StoredReply = BmoTalkReply & { at: string };

/** What a talk holds besides its turns (Wave 20): element IDs of rounds. */
export interface StoredTalk {
  /** Goes up with each change. It starts at the time the talk was made, in milliseconds, so that no number of a deleted talk comes back in the next one. */
  rev: number;
  added: string[];
  skipped: string[];
  /** Rounds the person called done with questions left. */
  done: string[];
  /** The person said it is enough for now. */
  enough?: true;
}

/** Whether the person may still read a turn: what their role sees of its version is what it saw then. Null: they see everything, so all of them. */
export type MayRead = ((t: StoredTurn) => boolean) | null;

/** In place of the title of a conversation with a turn that the person may not read now, and of the question of that turn. */
export const NOT_SHOWN_TITLE = "A conversation from when you could see other parts of the project";
export const NOT_SHOWN = "This question and its answer are not shown: what you can see in this project is not what it was then. Ask it again as a new question.";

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
  /** A talk, and only a talk. */
  talk?: StoredTalk;
}

/** What a conversation holds: questions of the chat, the parts of an import (or of the relationship labels), or the rounds of a talk. */
export type ConversationKind = "ask" | "import" | "talk";

/** The kind of conversation that the turns of each task belong to; null: no turn of it is stored. Every task is named, so a new one is taken for no other. */
const KIND_OF: Readonly<Record<BmoTaskId, ConversationKind | null>> = {
  ask: "ask",
  "import-level": "import",
  "suggest-labels": "import",
  talk: "talk",
  "describe-to-model": null,
  explain: null,
  challenge: null,
  "draft-summary": null,
  "decision-from-draft": null,
  help: null,
  "propose-key-code": null,
  "resolve-imports": null,
  "antipattern-review": null,
  "check-decisions": null,
  "propose-ratings": null,
  "digest-summary": null,
};

/** The kind of a conversation, or of a turn by its selectors. */
export const kindOf = (x: Pick<StoredConversation, "task"> | Pick<StoredTurn, "selectors">): ConversationKind | null => KIND_OF["task" in x ? x.task : x.selectors.task];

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
/** How the ID of a talk starts, so that it is found by its file's name. The others are hex digits. */
const TALK_ID = "talk-";
const TALK_TITLE = "Talk it through";
/** Rounds a talk remembers as skipped, or as done. */
const TALK_IDS_MAX = 1000;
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

/**
 * The owner's folder, each level from the project down checked to be a real folder (not a link, not a file). `make`: create the
 * missing ones, one at a time, closed to other accounts, with the `.gitignore` before anything else is in there. Null when it
 * is not there (and `make` is false).
 */
function openFolder(projectRoot: string, owner: string, make: boolean): string | null {
  try {
    return privateFolder(projectRoot, [...FOLDERS, owner], FOLDERS.length - 1, make);
  } catch (e) {
    if (!(e instanceof FolderProblem)) throw e;
    // The owner's own folder is named by a hash, which says nothing to a person.
    const shown = e.rel.endsWith(`/${owner}`) ? `a folder in ${REL}` : e.rel;
    if (e.kind === "plain") throw new StoreProblem(`${shown} must be a plain folder (not a link or a file), so BMO conversations are not stored.`);
    throw new StoreProblem(`dp cannot ${e.kind} ${shown} (${e.code}), so BMO conversations are not stored.`);
  }
}

/** How the messages about the key end here. */
const WORDS: KeyWords = { not: "BMO conversations are not stored", gone: "the conversations stored so far are then not shown" };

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
    conversation: { must: ["id", "title", "task", "version", "created", "updated", "turns"], may: ["draft", "talk"] },
    // A talk (Wave 20).
    talk: { must: ["rev", "added", "skipped", "done"], may: ["enough"] },
    draft: { must: ["id", "at", "parts"], may: [] },
    turn: {
      must: ["n", "kind", "state", "selectors"],
      // `file` is an import file, as `IMPORT_SCHEMA` has it.
      may: [
        ...["split", "estTokens", "answer", "file", "warnings", "rests", "at", "hash", "template", "provider", "model", "version", "limits", "leftOut", "problem", "sight"],
        ...["about", "written", "asked", "replies", "kept", "closes"],
      ],
    },
    // A round of a talk (Wave 20): `replies` has the number of a question for each key.
    "turn.about": { must: ["name", "kind"], may: [] },
    asked: { must: ["questions", "heldBack", "leftOut"], may: [] },
    "asked.leftOut": { must: ["over", "repeated"], may: [] },
    question: { must: ["n", "text", "kind", "evidence"], may: ["options", "why", "about", "names"] },
    "question.about": { must: ["id", "name"], may: [] },
    reply: { must: ["at"], may: ["choice", "text", "skip", "unknown"] },
    warning: { must: ["pointer", "message"], may: [] },
    rest: { must: ["n", "at"], may: [] },
    selectors: { must: ["task"], may: STORED_KEYS.filter((k) => k !== "task") },
    "selectors.part": STORED_PART,
    "selectors.talk": STORED_TALK,
    "selectors.talk.told": STORED_SAID,
    "selectors.talk.kept": { must: ["round", "text"], may: [] },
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
    turnKind: ["ask", "part", "combine", "round"],
    turnState: ["waiting", "answered"],
    windowSource: ["typed", "reported", "table"],
    citeKind: ["model", "file", "decision", "note", "doc", "fact", "sticky", "comment", "attachment", "answer"],
    statementStatus: ["cited", "partly-cited", "general", "no-citation", "bad-cite"],
    partKind: ["system", "container", "component"],
    questionKind: ["choice", "text"],
    questionEvidence: ["cited", "none"],
  },
} as const satisfies { path: string; version: number; objects: Record<string, Shape>; values: Record<string, readonly string[]> };

const HOLDS = CONVERSATION_FILE.objects;
const VALUES = CONVERSATION_FILE.values;

// ------------------------------------------------------------------ one file

const purposeOf = (owner: string, id: string): string => `dp-bmo-conversation\u0000${owner}\u0000${id}\u0000`;

const sealedFile = (key: Buffer, owner: string, c: StoredConversation): Buffer => sealed(key, purposeOf(owner, c.id), `${JSON.stringify({ v: CONVERSATION_FILE.version, conversation: c })}\n`);

/** The conversation in a file's bytes, or null: another seal, or not what dp writes. */
function unsealed(key: Buffer, owner: string, id: string, bytes: Buffer): StoredConversation | null {
  if (!isSealed(key, purposeOf(owner, id), bytes)) return null;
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

function readQuestion(v: unknown): BmoTalkQuestion {
  const o = fields(v, HOLDS.question);
  const about = (x: unknown) => {
    const a = fields(x, HOLDS["question.about"]);
    return { id: text(a.id), name: text(a.name) };
  };
  return {
    n: whole(o.n, 1),
    text: text(o.text),
    kind: oneOf(o.kind, VALUES.questionKind),
    ...opt(o, "options", (x) => list(x, (y) => text(y))),
    ...opt(o, "why", readStatement),
    evidence: oneOf(o.evidence, VALUES.questionEvidence),
    ...opt(o, "about", about),
    ...opt(o, "names", (x) => list(x, (y) => text(y))),
  };
}

function readAsked(v: unknown): BmoTalkAsked {
  const o = fields(v, HOLDS.asked);
  const n = fields(o.leftOut, HOLDS["asked.leftOut"]);
  const asked: BmoTalkAsked = { questions: list(o.questions, readQuestion), heldBack: list(o.heldBack, readQuestion), leftOut: { over: whole(n.over), repeated: whole(n.repeated) } };
  if (new Set(asked.questions.map((q) => q.n)).size !== asked.questions.length) throw new NotStored("two questions with one number");
  return asked;
}

/** A reply says one thing: that the question is skipped, that the person does not know, or an option of it, words of their own, or both. */
function readReply(v: unknown, q: BmoTalkQuestion): StoredReply {
  const o = fields(v, HOLDS.reply);
  const at = matching(o.at, ISO_RE);
  const said = Object.keys(o).filter((k) => k !== "at");
  for (const k of ["skip", "unknown"] as const) {
    if (o[k] === undefined) continue;
    if (o[k] !== true || said.length !== 1) throw new NotStored(k);
    return k === "skip" ? { skip: true, at } : { unknown: true, at };
  }
  if (!said.length || (o.choice !== undefined && !q.options?.some((x) => x === o.choice))) throw new NotStored("not a reply to its question");
  return { ...opt(o, "choice", (x) => text(x)), ...opt(o, "text", (x) => text(x, BMO_TALK_LIMITS.answerChars)), at };
}

function readReplies(v: unknown, asked: BmoTalkAsked | undefined): Record<string, StoredReply> {
  if (!isObj(v)) throw new NotStored("replies");
  const byNumber = new Map(asked?.questions.map((q) => [String(q.n), q]));
  return Object.fromEntries(
    Object.entries(v).map(([n, x]) => {
      const q = byNumber.get(n);
      if (!q) throw new NotStored("a reply to no question");
      return [n, readReply(x, q)];
    }),
  );
}

function readKept(v: unknown, answer: BmoCitedAnswer | undefined): number[] {
  const kept = list(v, (x) => whole(x));
  if (new Set(kept).size !== kept.length || kept.some((i) => !answer?.shown.some((s) => s.index === i))) throw new NotStored("not a statement of the answer");
  return kept;
}

function readTurnAbout(v: unknown): NonNullable<StoredTurn["about"]> {
  const o = fields(v, HOLDS["turn.about"]);
  return { name: text(o.name, 1000), kind: oneOf(o.kind, VALUES.partKind) };
}

/** What only the turns of one kind of conversation have. A field of another kind makes the file unreadable. */
const ONLY_IN: Readonly<Record<ConversationKind, readonly (keyof StoredTurn)[]>> = {
  ask: ["answer", "split"],
  import: ["file", "warnings", "rests", "split"],
  talk: ["answer", "about", "written", "asked", "replies", "kept", "closes"],
};
const ONLY_IN_ONE = [...new Set(Object.values(ONLY_IN).flat())];

function readTurn(v: unknown): StoredTurn {
  const o = fields(v, HOLDS.turn);
  const state = oneOf(o.state, VALUES.turnState);
  const kind = oneOf(o.kind, VALUES.turnKind);
  const selectors = parseStoredSelectors(o.selectors);
  const of = kindOf({ selectors });
  if (!of) throw new NotStored("a task that no conversation holds");
  if (of === "import" && !selectors.part) throw new NotStored("an import is stored in parts only");
  if ((of === "talk") !== (kind === "round") || (of === "talk") !== (selectors.element !== undefined)) throw new NotStored("a round, and only a round, is about an element");
  if (of === "talk" && (!selectors.talk || o.about === undefined)) throw new NotStored("a round says what it is told, and about which part");
  if ((state === "answered") !== ((of === "import" ? o.file : o.answer) !== undefined)) throw new NotStored("an answered turn has an answer, a waiting one has none");
  if (of === "talk" && (o.answer === undefined) !== (o.asked === undefined)) throw new NotStored("the answer of a round has its questions");
  if (o.written !== undefined && (o.written !== true || state === "answered")) throw new NotStored("only a round that waits has its prompt in files");
  if (ONLY_IN_ONE.some((k) => o[k] !== undefined && !ONLY_IN[of].includes(k))) throw new NotStored("the answer of another task");
  const answer = opt(o, "answer", readAnswer);
  const asked = opt(o, "asked", readAsked);
  return {
    n: whole(o.n, 1),
    kind,
    state,
    selectors,
    ...opt(o, "split", readSplit),
    ...opt(o, "estTokens", whole),
    ...opt(o, "about", readTurnAbout),
    ...(o.written ? { written: true as const } : {}),
    ...answer,
    ...asked,
    ...opt(o, "replies", (x) => readReplies(x, asked.asked)),
    ...opt(o, "kept", (x) => readKept(x, answer.answer)),
    ...opt(o, "closes", (x) => matching(x, /^[0-9a-f]{1,128}$/)),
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
    ...opt(o, "sight", (x) => matching(x, /^[0-9a-f]{64}$/)),
  };
}

function readTalk(v: unknown): StoredTalk {
  const o = fields(v, HOLDS.talk);
  if (o.enough !== undefined && o.enough !== true) throw new NotStored("enough");
  const ids = (x: unknown) => list(x, (y) => text(y, 500), TALK_IDS_MAX);
  return { rev: whole(o.rev, 1), added: ids(o.added), skipped: ids(o.skipped), done: ids(o.done), ...(o.enough ? { enough: true as const } : {}) };
}

function readConversation(v: unknown): StoredConversation {
  const o = fields(v, HOLDS.conversation);
  const turns = list(o.turns, readTurn, LIMITS.turns);
  if (turns.some((t, i) => i > 0 && t.n <= turns[i - 1]!.n)) throw new NotStored("the turns are not in order");
  const id = matching(o.id, ID_RE);
  const task = oneOf(o.task, TASK_IDS);
  // A talk is one by its ID, its task, what it holds and each of its turns, or it is none.
  const talk = kindOf({ task }) === "talk";
  if ([id.startsWith(TALK_ID), o.talk !== undefined, ...turns.map((t) => kindOf(t) === "talk")].some((is) => is !== talk)) throw new NotStored("not a talk, or not all of it");
  return {
    id,
    title: text(o.title, 1000),
    task,
    version: text(o.version, 500),
    created: matching(o.created, ISO_RE),
    updated: matching(o.updated, ISO_RE),
    turns,
    ...opt(o, "draft", readDraft),
    ...opt(o, "talk", readTalk),
  };
}

/** The selectors that only a round has. */
const TALK_KEYS: readonly (typeof STORED_KEYS)[number][] = ["element", "talk"];

/** A turn as it is written: only what is kept of its selectors (never a picked local file, a "send as it is" choice, the earlier
 *  turns or a combine turn's answers), and its question masked. */
function turnToWrite(t: StoredTurn): StoredTurn {
  const talk = kindOf(t) === "talk";
  const kept = Object.fromEntries(STORED_KEYS.filter((k) => t.selectors[k] !== undefined && (talk || !TALK_KEYS.includes(k))).map((k) => [k, t.selectors[k]])) as unknown as Selectors;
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
    return { dir: openFolder(this.#root, this.#owner, false), key: readKey(this.#keys(), WORDS) };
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

  /** The owner's conversations, newest first (empty when `problem` says why; the route puts the two together). A talk is not one of them: it has a page of its own. */
  list(mayRead: MayRead = null): Omit<BmoConversationList, "problem"> {
    const { all, skipped } = this.#all();
    return { conversations: all.filter((c) => kindOf(c) !== "talk").map((c) => summaryOf(c, mayRead)), skipped };
  }

  /** The owner's talk (Wave 20), or null. Were there ever two (two dp on one folder), it is always the one that was made first. */
  talk(): StoredConversation | null {
    return this.#talks().talk;
  }

  /** Whether the owner has no talk because dp cannot read the file of one: what they said is not simply gone without a word. */
  talkNotRead(): boolean {
    const { talk, files } = this.#talks();
    return talk === null && files > 0;
  }

  #talks(): { talk: StoredConversation | null; files: number } {
    try {
      const { dir, key } = this.#open();
      if (!dir) return { talk: null, files: 0 };
      const ids = fs.readdirSync(dir).flatMap((n) => (n.startsWith(TALK_ID) && n.endsWith(".json") && ID_RE.test(n.slice(0, -5)) ? [n.slice(0, -5)] : []));
      const talks = ids.slice(0, LOOK_MAX).flatMap((id) => this.#read(dir, key, id) ?? []);
      return { talk: talks.sort((a, b) => (a.created !== b.created ? (a.created < b.created ? -1 : 1) : a.id < b.id ? -1 : 1))[0] ?? null, files: ids.length };
    } catch {
      return { talk: null, files: 0 }; // `problem` says why
    }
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

  /** Store the owner's talk with what the first change made of an empty one. Nothing is deleted for it: it does not count among the `kept`. BmoError "refused" as for `create`. */
  createTalk(c: { talk: StoredTalk; turns: StoredTurn[] }): StoredConversation {
    const at = this.#now().toISOString();
    return this.#write({ id: `${TALK_ID}${crypto.randomBytes(16).toString("hex")}`, title: TALK_TITLE, task: "talk", version: "main", created: at, updated: at, turns: c.turns, talk: c.talk });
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

  /** Delete one conversation, with a prompt of it that waits for the person's own agent; false when `get` would not give it. */
  delete(id: string): boolean {
    if (!this.get(id)) return false;
    try {
      fs.unlinkSync(path.join(openFolder(this.#root, this.#owner, false)!, `${id}.json`));
    } catch (e) {
      if (isMissing(e)) return false;
      throw new BmoError("refused", `dp could not delete the conversation (${codeOf(e)}).`);
    }
    this.#clearPrompt();
    return true;
  }

  /**
   * Take the owner's prompt out of BMO's handoff folder when its conversation has no file here any more: it holds what they said, in a folder
   * that is not private. It need not be the one that was just deleted: a read-only server leaves the prompt, and so does a folder emptied by hand.
   */
  #clearPrompt(): void {
    if (this.#readOnly) return; // it changes no file of the project
    try {
      const dir = openFolder(this.#root, this.#owner, false);
      if (dir) clearBmoHandoffOf(this.#root, this.#owner, (id) => id !== undefined && !(ID_RE.test(id) && fs.existsSync(path.join(dir, `${id}.json`))));
    } catch (e) {
      logError("designPerspectives: the files of a BMO handoff could not be removed:", e);
    }
  }

  /** Write one conversation and give it as it is read back. */
  #write(c: StoredConversation): StoredConversation {
    const talk = kindOf(c) === "talk";
    if (c.turns.length > LIMITS.turns) throw new BmoError("refused", talk ? TALK_TURNS : `This conversation has ${LIMITS.turns} turns, the most dp keeps in one. Start a new conversation.`);
    let kept: StoredConversation;
    try {
      const raw = { id: c.id, title: titleOf(c.title), task: c.task, version: c.version, created: c.created, updated: c.updated, turns: c.turns.map(turnToWrite), draft: c.draft, talk: c.talk };
      kept = readConversation(JSON.parse(JSON.stringify(raw)));
    } catch {
      // Not written: `list` would skip it. A cite with its quote ends here too (an answer that did not go through `answerToStore`).
      throw new BmoError("refused", "dp could not store this conversation: it holds something that dp does not keep.");
    }
    try {
      const key = keyForWriting(this.#keys(), WORDS);
      const bytes = sealedFile(key, this.#owner, kept);
      if (bytes.length > LIMITS.bytes)
        throw new BmoError("refused", talk ? TALK_FULL : `This conversation would be larger than ${LIMITS.bytes / 1_000_000} MB, the most dp keeps in one. Start a new conversation.`);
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

  /** Delete the oldest beyond `kept`, never `made` (a clock that was set back), never a talk and never a file `list` skips. */
  #prune(made: string): void {
    const others = this.#all().all.filter((c) => c.id !== made && kindOf(c) !== "talk");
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
  if (!first || kindOf(first) !== "import") return {};
  const { level, container } = first.selectors;
  return { about: { ...(level === "c2" || level === "c3" ? { level } : {}), ...(container !== undefined ? { container } : {}) }, ...(c.draft ? { draft: c.draft } : {}) };
}

/** Whether an earlier part that this one was made with was answered again since, or has no answer any more. */
const isOutdated = (t: StoredTurn, turns: readonly StoredTurn[]): boolean => !!t.rests?.some((r) => turns.find((x) => x.n === r.n)?.at !== r.at);

/** Whether every turn of it may be read. The title is the first question, and what an import is about names a part of the model. */
const allRead = (c: StoredConversation, mayRead: MayRead): boolean => !mayRead || c.turns.every(mayRead);

const summaryOf = (c: StoredConversation, mayRead: MayRead): BmoConversationSummary => ({
  id: c.id,
  title: allRead(c, mayRead) ? c.title : NOT_SHOWN_TITLE,
  task: c.task,
  version: c.version,
  created: c.created,
  updated: c.updated,
  turns: c.turns.length,
  waiting: c.turns.filter((t) => t.state === "waiting" && (!mayRead || mayRead(t))).length,
  ...(allRead(c, mayRead) ? importOf(c) : {}),
});

/** The first turn waiting for an answer whose turn it is: a combine turn only once every part of its split is answered. */
function nextOf(turns: readonly StoredTurn[], mayRead: MayRead): number | null {
  const ready = (t: StoredTurn): boolean => {
    if (mayRead && !mayRead(t)) return false;
    if (t.kind !== "combine") return true;
    const parts = turns.filter((p) => p.kind === "part" && p.split?.group === t.split?.group);
    return parts.length > 0 && parts.every((p) => p.state === "answered" && (!mayRead || mayRead(p)));
  };
  return turns.find((t) => t.state === "waiting" && ready(t))?.n ?? null;
}

/** A turn as its owner gets it. `all`: the turns of its conversation. */
function publicTurn(t: StoredTurn, all: readonly StoredTurn[]): BmoConversationTurn {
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
    ...(isOutdated(t, all) ? { outdated: true as const } : {}),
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
}

/**
 * A conversation as its owner gets it, field by field: what only the server uses (a part's selector, picked docs) stays here. Of a turn that
 * they may not read now there is its place alone: an answer, and the names of what a question was about, can tell of hidden parts.
 */
export function publicConversation(c: StoredConversation, mayRead: MayRead = null): BmoConversation {
  return {
    id: c.id,
    title: allRead(c, mayRead) ? c.title : NOT_SHOWN_TITLE,
    task: c.task,
    version: c.version,
    created: c.created,
    updated: c.updated,
    turns: c.turns.flatMap((t, i): BmoConversationTurn[] => {
      if (!mayRead || mayRead(t)) return [publicTurn(t, c.turns)];
      // One place for all the turns of a question that was split: they are read or not read together.
      const first = c.turns.findIndex((x) => x === t || (x.split !== undefined && x.split.group === t.split?.group && !mayRead(x))) === i;
      return first ? [{ n: t.n, kind: "ask", state: "answered", question: NOT_SHOWN, notShown: true }] : [];
    }),
    next: nextOf(c.turns, mayRead),
    ...(allRead(c, mayRead) ? importOf(c) : {}),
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
  const key = sendingKey(projectRoot, owner, id, n);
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

/** Whether a turn is being sent now. */
export const isSending = (projectRoot: string, owner: string, id: string, n: number): boolean => sending.has(sendingKey(projectRoot, owner, id, n));

const sendingKey = (projectRoot: string, owner: string, id: string, n: number | "next"): string => JSON.stringify([realLoose(projectRoot), owner, id, n]);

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
 * After an account was removed: delete the person's conversations in each of `projects`, and the prompt of theirs that waits there for their
 * agent, also when nothing is left of the conversations or they cannot be deleted. Never throws, as the account is gone by then; gives what did
 * not work, a sentence each, for the log or the terminal. `hub`: the projects are those that a hub lists now, and `elsewhere` says what dp
 * did not look at.
 */
export function removeConversationsOfPerson(projects: readonly { name: string; root: string }[], user: UserEntry, usersFile: string, hub: boolean): { failed: string[]; elsewhere: string | null } {
  const owner = ownerOf({ loginRequired: true, user, usersFile })!;
  const failed: string[] = [];
  const tried = (what: string, fn: () => void): void => {
    try {
      fn();
    } catch (e) {
      failed.push(`${what}: ${(e as Error).message}`);
    }
  };
  for (const p of projects) {
    tried(`The BMO conversations of ${user.name} in ${p.name} could not be deleted`, () => removeConversationsOf(p.root, owner));
    tried(`A prompt of ${user.name} in ${p.name}, written for their own agent, could not be looked for or deleted`, () => clearBmoHandoffOf(p.root, owner, () => true));
  }
  const elsewhere = hub
    ? `dp looked in the projects that the hub lists now. A project that was taken off the list with its files kept can still hold BMO conversations of ${user.name}, in ${REL}/${owner}/, and a prompt written for their agent, in ${BMO_HANDOFF_FOLDER}/. Delete them there if they should go too.`
    : null;
  return { failed, elsewhere };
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

/** Cleans the texts and the statements of an answer for the store; null when dp cannot list the values that a choice let through (`complete` false). */
function cleanerOf(sent: SentValues): { clean: (s: string) => string; statement: (s: BmoStatement) => BmoStatement } | null {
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
  return { clean, statement: (s) => ({ index: s.index, text: clean(s.text), status: s.status, cites: s.cites.map(cite), refersTo: s.refersTo.map(clean) }) };
}

/**
 * An answer as it may be stored: no cite keeps its quote, the values the run let through with "send as it is" are masked wherever
 * they stand, then whatever looks like a secret. Null when dp cannot list those values: the answer is then shown and not stored
 * (`NOT_STORED_AS_IS`). Statuses, kinds and line numbers of targets are dp's own words and stay.
 */
export function answerToStore(answer: BmoCitedAnswer, sent: SentValues): BmoCitedAnswer | null {
  const cleaner = cleanerOf(sent);
  if (!cleaner) return null;
  const { clean, statement } = cleaner;
  return {
    template: answer.template,
    shown: answer.shown.map(statement),
    heldBack: answer.heldBack.map(statement),
    unknowns: answer.unknowns.map(clean),
    counts: { total: answer.counts.total, cited: answer.counts.cited, partly: answer.counts.partly, general: answer.counts.general, heldBack: answer.counts.heldBack },
  };
}

/** The questions of a round's answer as they may be stored, by the same rules (Wave 20). Two options that are the same once a value is masked are one. */
export function askedToStore(asked: BmoTalkAsked, sent: SentValues): BmoTalkAsked | null {
  const cleaner = cleanerOf(sent);
  if (!cleaner) return null;
  const { clean, statement } = cleaner;
  const question = (q: BmoTalkQuestion): BmoTalkQuestion => {
    const options = [...new Set((q.options ?? []).map(clean))];
    const choice = q.kind === "choice" && options.length > 1;
    return {
      n: q.n,
      text: clean(q.text),
      kind: choice ? "choice" : "text",
      ...(choice ? { options } : {}),
      ...(q.why ? { why: statement(q.why) } : {}),
      evidence: q.evidence,
      ...(q.about ? { about: { id: clean(q.about.id), name: clean(q.about.name) } } : {}),
      ...(q.names ? { names: q.names.map(clean) } : {}),
    };
  };
  return { questions: asked.questions.map(question), heldBack: asked.heldBack.map(question), leftOut: { over: asked.leftOut.over, repeated: asked.leftOut.repeated } };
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

/** What is said of a talk where only a question or an import has a place. */
export const IS_TALK = "This is your talk with BMO about the system";
const TALK_AGAIN = "Start again to go on. That deletes what was said so far.";
const TALK_TURNS = `Your talk has ${LIMITS.turns} runs, the most dp keeps. ${TALK_AGAIN}`;
const TALK_FULL = `Your talk has no room for more: dp keeps at most ${LIMITS.bytes / 1_000_000} MB of it. ${TALK_AGAIN}`;

/** Why a conversation takes no further question, or null. Asked before the run: an answer that is paid for should find room. */
export function fullProblem(c: StoredConversation): string | null {
  const next = "Start a new conversation for the next question.";
  if (kindOf(c) === "talk") return `${IS_TALK}, so it takes no question of the chat. Start a new conversation for it.`;
  if (c.turns.some((t) => kindOf(t) === "import")) return "This conversation holds the parts of an import, so it takes no question. Start a new conversation for it.";
  if (c.turns.length >= LIMITS.turns) return `This conversation has ${LIMITS.turns} turns, the most dp keeps in one. ${next}`;
  return Buffer.byteLength(JSON.stringify(c)) > LIMITS.fullBytes ? `This conversation is full: dp keeps at most ${LIMITS.bytes / 1_000_000} MB in one, and the next answers need room. ${next}` : null;
}

/**
 * Why a part of an import or a round of a talk is not sent: its answer might find no room. What it has now is replaced, so it does not
 * count. A round also needs room for what the person says to its questions.
 */
export function noRoomFor(c: StoredConversation, turn: StoredTurn): string | null {
  const { file: _file, warnings: _warnings, ...without } = turn;
  const now = Buffer.byteLength(JSON.stringify({ ...c, turns: c.turns.map((t) => (t.n === turn.n ? without : t)) }));
  const replies = (turn.selectors.talk?.cap ?? 0) * BMO_TALK_LIMITS.answerChars * 4;
  if (now + TASKS[turn.selectors.task].maxOutputTokens * 4 + replies <= LIMITS.bytes) return null;
  if (kindOf(c) === "talk") return TALK_FULL;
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
 * A turn that the person may not read now is not sent on, and only the turns of a question are: never a round of a talk.
 */
export function earlierTurns(c: StoredConversation, beforeGroupOf?: number, mayRead: MayRead = null): BmoTurn[] {
  const forTurn = c.turns.find((t) => t.n === beforeGroupOf);
  const end = forTurn ? (forTurn.split?.group ?? forTurn.n) : (beforeGroupOf ?? Infinity);
  const out: BmoTurn[] = [];
  const seen = new Set<number>();
  for (const t of c.turns) {
    if (kindOf(t) !== "ask") continue;
    const start = t.split?.group ?? t.n;
    if (start >= end || seen.has(start)) continue;
    seen.add(start);
    const answered = c.turns.filter((x) => (x.split?.group ?? x.n) === start && x.answer);
    if (!answered.length || (mayRead && !answered.every(mayRead))) continue;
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

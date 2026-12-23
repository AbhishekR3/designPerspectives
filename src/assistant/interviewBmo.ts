/**
 * BMO's answers for the cards of the guided import, as they are kept (COD-17, Wave 15b): `architecture/import/bmo-suggestions.json`,
 * the checked import file of the newest answer for each section, sealed with this computer's key, never in git. Storage only: it
 * must not import importStatus.ts, which reads this file.
 *
 *   {"seal":"<64 hex>",
 *     "schemaVersion": 1,
 *     "runs": { "c2": { "at": …, "by": …, …, "file": { … } } }
 *   }
 *
 * A repository can bring a file by this name. Without the seal of this computer it is not read, so nothing BMO never said is shown as
 * BMO's, and nothing gets past the checks that `keepForCards` makes. On another computer one asks again.
 */

import fs from "node:fs";
import path from "node:path";
import { keyDir } from "../core/credentials.js";
import { ModelError } from "../core/modelEdits.js";
import { atomicWrite, isObj, stableJson } from "../core/util.js";
import { ensureImportGitignore, importDir, leavesProject, OUTSIDE } from "../import/intake.js";
import { MAX_FILE_BYTES, parseImportFile } from "../import/schema.js";
import type { ImportFile } from "../shared/types.js";
import { codeOf, CONVERSATION_KEY_FILE, isSealed, keyForWriting, readKey, readPlain, sealed, StoreProblem, type KeyWords } from "./localKey.js";

/** One answer that is kept. */
export interface BmoRunKept {
  at: string;
  /** Who asked. */
  by: string | null;
  task: "import-level" | "suggest-labels";
  /** The template that built the prompt, `id@version`. */
  template: string;
  backend: string | null;
  model: string | null;
  /** sha1 of the bytes of evidence.json when BMO answered; "" when there was no scan. */
  scan: string;
  file: ImportFile;
}

export interface BmoKept {
  /** By `runSection`: "c1", "c2", "c3:<container ID>" and "labels". */
  runs: Record<string, BmoRunKept>;
  /** Why none are shown although a file is there, one sentence, or null. */
  problem: string | null;
}

/** The most dp keeps. Beyond it the oldest answers go first. */
export const BMO_KEPT_LIMITS = { bytes: 4_000_000, runs: 200 } as const;
export const CANNOT_READ = "BMO's suggestions cannot be read, so none are shown. Ask BMO again to replace them.";
export const TOO_LARGE = "The answer is too large to keep.";

const PURPOSE = "dp-bmo-suggestions\u0000";
const WORDS: KeyWords = { not: "BMO's answers for the cards are not kept", gone: "the conversations and suggestions kept so far are then not shown" };
const NAME = "architecture/import/bmo-suggestions.json";

export const bmoSuggestionsPath = (root: string): string => path.join(importDir(root), "bmo-suggestions.json");

/** The key of `BmoKept.runs` for a task: "labels", a level, or `c3:<container ID>`. */
export function runSection(task: string, level?: string, container?: string): string {
  if (task === "suggest-labels") return "labels";
  return level === "c3" ? `c3:${container ?? ""}` : (level ?? "");
}

// ------------------------------------------------------------------ the strict parser

class NotKept extends Error {}
const ISO_RE = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/;
const SECTION_RE = /^(?:c1|c2|labels|c3:.{1,500})$/s;
const RUN_KEYS = ["at", "by", "task", "template", "backend", "model", "scan", "file"] as const;

function text(v: unknown, max: number): string {
  if (typeof v !== "string" || v.length > max) throw new NotKept("not text");
  return v;
}
const orNull = (v: unknown, max: number): string | null => (v === null ? null : text(v, max));

/** One run, built anew from known fields; an unknown field, or one that is missing, makes the whole file unreadable. */
function readRun(v: unknown): BmoRunKept {
  if (!isObj(v) || Object.keys(v).length !== RUN_KEYS.length || !RUN_KEYS.every((k) => Object.hasOwn(v, k))) throw new NotKept("not a run");
  const { at, task, scan } = v;
  if (typeof at !== "string" || !ISO_RE.test(at)) throw new NotKept("no time");
  if (task !== "import-level" && task !== "suggest-labels") throw new NotKept("not a task");
  if (typeof scan !== "string" || !/^(?:[0-9a-f]{40})?$/.test(scan)) throw new NotKept("no scan");
  const { file } = parseImportFile(JSON.stringify(v.file));
  if (!file) throw new NotKept("not an import file");
  return { at, by: orNull(v.by, 200), task, template: text(v.template, 200), backend: orNull(v.backend, 200), model: orNull(v.model, 500), scan, file };
}

function parse(bytes: Buffer): Record<string, BmoRunKept> {
  const doc: unknown = JSON.parse(bytes.toString("utf-8"));
  if (!isObj(doc) || doc.schemaVersion !== 1 || !isObj(doc.runs) || Object.keys(doc).some((k) => !["seal", "schemaVersion", "runs"].includes(k))) throw new NotKept("not the file");
  const runs = Object.entries(doc.runs);
  if (runs.length > BMO_KEPT_LIMITS.runs || runs.some(([k]) => !SECTION_RE.test(k))) throw new NotKept("not its sections");
  return Object.fromEntries(runs.map(([k, run]) => [k, readRun(run)]));
}

// ------------------------------------------------------------------ reading

/** The answers last asked for, by project folder: every look at the page needs them, and they can have 4 MB. Nobody changes one. */
const lastRead = new Map<string, { stamp: string; kept: BmoKept }>();
const KEPT = 4;

const stampOf = (file: string): string | null => {
  const st = fs.lstatSync(file, { throwIfNoEntry: false });
  return st ? `${st.mtimeMs}:${st.ctimeMs}:${st.size}:${st.ino}:${st.mode}` : null;
};

/**
 * What is kept. No file is no problem. It writes nothing: a missing key is not made. The same objects as the last time while neither the
 * file nor the key changed.
 */
export function readKept(root: string): BmoKept {
  const file = bmoSuggestionsPath(root);
  const none = (problem: string | null): BmoKept => ({ runs: {}, problem });
  try {
    const now = stampOf(file);
    if (now === null) {
      lastRead.delete(root);
      return none(null);
    }
    // Asked each time: the folder above can have become a link since.
    if (leavesProject(file)) return none(CANNOT_READ);
    const dir = keyDir();
    const stamp = `${now} ${dir} ${stampOf(path.join(dir, CONVERSATION_KEY_FILE)) ?? ""}`;
    const known = lastRead.get(root);
    lastRead.delete(root);
    const kept = known?.stamp === stamp ? known.kept : readNow(file, dir);
    lastRead.set(root, { stamp, kept });
    for (const oldest of lastRead.keys()) {
      if (lastRead.size <= KEPT) break;
      lastRead.delete(oldest);
    }
    return kept;
  } catch {
    return none(CANNOT_READ);
  }
}

function readNow(file: string, dir: string): BmoKept {
  try {
    const key = readKey(dir, WORDS);
    const bytes = key && readPlain(file, BMO_KEPT_LIMITS.bytes);
    if (key && Buffer.isBuffer(bytes) && isSealed(key, PURPOSE, bytes)) return { runs: parse(bytes), problem: null };
  } catch {
    // The one sentence says it: what is wrong with a file nobody edits by hand helps no one.
  }
  return { runs: {}, problem: CANNOT_READ };
}

// ------------------------------------------------------------------ writing

/** The bytes of the file with these answers, its keys sorted. */
const fileOf = (key: Buffer, runs: ReadonlyMap<string, BmoRunKept>): Buffer =>
  sealed(key, PURPOSE, stableJson({ schemaVersion: 1, runs: Object.fromEntries([...runs].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) }));

/** Puts the newest answer of a section in the place of the one before. Throws a ModelError when it cannot be kept (too large, no key, a link out of the project). */
export function writeRun(root: string, section: string, run: BmoRunKept): void {
  const file = bmoSuggestionsPath(root);
  // Before anything is written, the .gitignore and the key too.
  const link = leavesProject(file) ? OUTSIDE : fs.lstatSync(file, { throwIfNoEntry: false })?.isSymbolicLink() ? "it is a link" : null;
  if (link) throw new ModelError(`dp does not write ${NAME}: ${link}. Remove the link, then ask BMO again.`);
  try {
    // What is written has to be readable again: one bad run would take every other with it.
    if (!SECTION_RE.test(section)) throw new NotKept("not a section");
    if (Buffer.byteLength(JSON.stringify(run.file)) > MAX_FILE_BYTES) throw new ModelError(TOO_LARGE);
    const next = readRun({ ...run });
    const key = keyForWriting(keyDir(), WORDS);
    /** What one answer takes, as a file of its own: together they are never less than the file with all of them. */
    const size = (k: string, r: BmoRunKept): number => fileOf(key, new Map([[k, r]])).length;
    let left = BMO_KEPT_LIMITS.bytes - size(section, next);
    if (left < 0) throw new ModelError(TOO_LARGE);
    const runs = new Map([[section, next]]);
    const others = Object.entries(readKept(root).runs).filter(([k]) => k !== section);
    // The newest first, until one finds no room.
    for (const [k, r] of others.sort(([a, x], [b, y]) => (x.at !== y.at ? (x.at < y.at ? 1 : -1) : a < b ? -1 : 1))) {
      left -= size(k, r);
      if (left < 0 || runs.size >= BMO_KEPT_LIMITS.runs) break;
      runs.set(k, r);
    }
    const bytes = fileOf(key, runs);
    ensureImportGitignore(importDir(root));
    atomicWrite(file, bytes, 0o600);
  } catch (e) {
    if (e instanceof ModelError) throw e;
    if (e instanceof StoreProblem) throw new ModelError(e.message);
    if (e instanceof NotKept) throw new ModelError("The answer holds something that dp does not keep.");
    throw new ModelError(`dp cannot write ${NAME} (${codeOf(e)}).`);
  }
}

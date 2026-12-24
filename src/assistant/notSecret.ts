/**
 * A project's "not a secret" list (Wave 25a, COD-03): known false positives of BMO's masking, let through in later runs.
 * Kept in `<project>/.dp/bmo-not-secret.json` (the project's own `.dp/`, in a hub too: mode 0600, outside git, written
 * atomically, one fixed order), changed with the hub permission `bmo.settings` (`PUT /api/bmo/not-secret`).
 *
 * An entry is a file plus a key name (`{"path": "config/.env.example", "key": "DB_PASSWORD"}`; the path is relative to the
 * code folder, or a pack item of dp's own text such as `note:api`), or a key-name pattern (`{"pattern": "*_EXAMPLE"}`) where
 * `*` stands for any run of characters. Both match key names only, letter case ignored, never values: a value pattern would
 * need the person to type (part of) the secret, and this file would then hold it. The cost: a masked item without a key
 * name (a token shape, a high-entropy run, a private key) cannot be listed; it can still be sent as it is for one run.
 *
 * The list is applied by the redaction (`RedactionScope` in redact.ts) and is part of what builds the prompt, so it changes
 * the prompt and the preview's hash. It never applies to a hidden path (a value in one dp reads is always masked), a code path
 * under `.dp/` or a name of the deny-list (those are never opened for BMO), and the credential store is never part of a prompt.
 * A file that cannot be read is not applied (everything stays masked) and the preview says why.
 */

import fs from "node:fs";
import path from "node:path";
import { ensureGitignored } from "../core/users.js";
import { atomicWrite, isObj } from "../core/util.js";
import type { BmoNotSecretEntry, FieldError } from "../shared/types.js";

export const NOT_SECRET_FILE = "bmo-not-secret.json";
/** The file, relative to the project folder. */
export const NOT_SECRET_REL = `.dp/${NOT_SECRET_FILE}`;
export const MAX_NOT_SECRET = 200;
const MAX_PATH = 500;
const MAX_KEY = 200;
/** A pattern: key-name characters and `*`, with at least this many characters that are not `*` (so `*` alone, which would let every keyed value through, is refused). */
const PATTERN = /^[A-Za-z0-9_.*-]{1,200}$/;
const PATTERN_MIN_LITERAL = 3;
/** Control characters (a line break, a NUL, ...): never part of a path or a key name. */
const hasControl = (t: string): boolean => [...t].some((ch) => ch.charCodeAt(0) < 0x20 || ch.charCodeAt(0) === 0x7f);

export const notSecretPath = (projectRoot: string): string => path.join(path.resolve(projectRoot), ".dp", NOT_SECRET_FILE);

function pathProblem(p: string): string | null {
  if (!p || p.length > MAX_PATH) return `must be 1 to ${MAX_PATH} characters`;
  if (hasControl(p)) return "must not hold control characters";
  if (p.includes("\\")) return 'must use "/" between folders';
  if (p.startsWith("/")) return "must be relative to the code folder (no leading /)";
  if (p.split("/").some((s) => s === "" || s === "." || s === "..")) return 'must not hold empty, "." or ".." parts';
  return null;
}

/** Check a list strictly (`{entries: [...]}`, nothing else): the entries, or the problems by JSON pointer. */
export function parseNotSecret(v: unknown): { entries: BmoNotSecretEntry[]; errors: FieldError[] } {
  const errors: FieldError[] = [];
  const err = (pointer: string, message: string) => errors.push({ pointer, message });
  if (!isObj(v)) return { entries: [], errors: [{ pointer: "", message: 'must be a JSON object: {"entries": [...]}.' }] };
  for (const k of Object.keys(v)) if (k !== "entries") err(`/${k}`, 'is not a field of the list: send only "entries".');
  const list = v.entries;
  if (!Array.isArray(list)) {
    err("/entries", 'must be a list of entries: {"path", "key"} or {"pattern"}.');
    return { entries: [], errors };
  }
  if (list.length > MAX_NOT_SECRET) err("/entries", `holds ${list.length} entries; at most ${MAX_NOT_SECRET}.`);
  const entries: BmoNotSecretEntry[] = [];
  list.slice(0, MAX_NOT_SECRET).forEach((e, i) => {
    const at = `/entries/${i}`;
    if (!isObj(e)) return err(at, 'must be {"path", "key"} or {"pattern"}.');
    const keys = Object.keys(e).sort();
    if (keys.join(",") === "key,path") {
      if (typeof e.path !== "string") return err(`${at}/path`, "must be text.");
      const why = pathProblem(e.path);
      if (why) return err(`${at}/path`, why + ".");
      if (typeof e.key !== "string" || !e.key || e.key.length > MAX_KEY || hasControl(e.key)) return err(`${at}/key`, `must be a key name of 1 to ${MAX_KEY} characters.`);
      entries.push({ path: e.path, key: e.key });
    } else if (keys.join(",") === "pattern") {
      const p = e.pattern;
      if (typeof p !== "string" || !PATTERN.test(p)) return err(`${at}/pattern`, "must be a key-name pattern: letters, digits, _ . - and * (any run of characters), up to 200.");
      if (p.replace(/\*/g, "").length < PATTERN_MIN_LITERAL) return err(`${at}/pattern`, `must hold at least ${PATTERN_MIN_LITERAL} characters besides *.`);
      entries.push({ pattern: p });
    } else err(at, 'must be {"path", "key"} or {"pattern"}, with no other fields (a value is never listed).');
  });
  return { entries: errors.length ? [] : sortEntries(entries), errors };
}

const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** One fixed order (path entries by path and key, then patterns), duplicates dropped: the same list is the same bytes. */
function sortEntries(entries: BmoNotSecretEntry[]): BmoNotSecretEntry[] {
  const keyOf = (e: BmoNotSecretEntry) => ("pattern" in e ? `1\u0000${e.pattern}` : `0\u0000${e.path}\u0000${e.key}`);
  const seen = new Map<string, BmoNotSecretEntry>();
  for (const e of entries) if (!seen.has(keyOf(e))) seen.set(keyOf(e), "pattern" in e ? { pattern: e.pattern } : { path: e.path, key: e.key });
  return [...seen.entries()].sort(([a], [b]) => cmp(a, b)).map(([, e]) => e);
}

/** The project's list: none when there is no file; a file that cannot be read gives none and the reason (fail closed: everything stays masked). */
export function readNotSecret(projectRoot: string): { entries: BmoNotSecretEntry[]; problem: string | null } {
  const file = notSecretPath(projectRoot);
  let st: fs.Stats;
  try {
    st = fs.lstatSync(file);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return { entries: [], problem: null };
    return { entries: [], problem: `${NOT_SECRET_REL} could not be read, so it is not applied.` };
  }
  if (!st.isFile()) return { entries: [], problem: `${NOT_SECRET_REL} must be a plain file (not a link or a folder), so it is not applied.` };
  let v: unknown;
  try {
    v = JSON.parse(fs.readFileSync(file, "utf-8"));
  } catch {
    return { entries: [], problem: `${NOT_SECRET_REL} is not valid JSON, so it is not applied.` };
  }
  const { entries, errors } = parseNotSecret(v);
  if (errors.length) return { entries: [], problem: `${NOT_SECRET_REL} is not applied: ${errors.map((e) => `${e.pointer || "/"} ${e.message}`).join("; ")}` };
  return { entries, problem: null };
}

/** The list as written: `{"entries": [...]}` in one fixed order, 2-space JSON. */
export function notSecretText(entries: BmoNotSecretEntry[]): string {
  return JSON.stringify({ entries: sortEntries(entries) }, null, 2) + "\n";
}

/** Write the project's list (checked with `parseNotSecret` first), mode 0600; `.dp/` is made (0700) when missing and added to .gitignore. */
export function writeNotSecret(projectRoot: string, entries: BmoNotSecretEntry[]): void {
  const dir = path.join(path.resolve(projectRoot), ".dp");
  let st: fs.Stats | null = null;
  try {
    st = fs.lstatSync(dir);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
  }
  if (st && (st.isSymbolicLink() || !st.isDirectory())) throw new Error(".dp must be a plain folder (not a link or a file).");
  ensureGitignored(projectRoot);
  if (!st) fs.mkdirSync(dir, { mode: 0o700 });
  const file = notSecretPath(projectRoot);
  try {
    if (fs.lstatSync(file).isSymbolicLink()) throw new Error(`${NOT_SECRET_REL} is a link; dp does not write through it.`);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
  }
  atomicWrite(file, notSecretText(entries), 0o600);
}

/** `*` glob matching, letter case ignored, in O(pattern × key) steps (no regular expression, so no pattern can be slow). */
function globMatch(pattern: string, key: string): boolean {
  const p = pattern.toLowerCase();
  const k = key.toLowerCase();
  let i = 0;
  let j = 0;
  let star = -1;
  let mark = 0;
  while (j < k.length) {
    if (i < p.length && p[i] !== "*" && p[i] === k[j]) {
      i++;
      j++;
    } else if (i < p.length && p[i] === "*") {
      star = i++;
      mark = j;
    } else if (star >= 0) {
      i = star + 1;
      j = ++mark;
    } else return false;
  }
  while (i < p.length && p[i] === "*") i++;
  return i === p.length;
}

/** Whether `entry` lets through the masked value of `key` in `file` (key names compared without regard to case). */
export function entryMatches(entry: BmoNotSecretEntry, file: string, key: string): boolean {
  if ("pattern" in entry) return globMatch(entry.pattern, key);
  return entry.path === file && entry.key.toLowerCase() === key.toLowerCase();
}

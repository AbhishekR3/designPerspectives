/**
 * Which `claude` program dP uses for the provider `claude-code` (COD-20), and whether somebody on this computer chose it for this folder.
 *
 * The settings name no program: `.dp/bmo.json` only says `claude-code`, and dP looks for the program itself: `DP_CLAUDE` when it is set, else the PATH
 * and the folders its installers use. So a cloned or copied folder cannot name one of its own; what lies in the folder itself, or in a
 * `node_modules`, does not count when the PATH leads there. That it is used at all counts only once a person chose it here, for the folder that holds
 * `.dp/bmo.json`: a folder from somewhere else would otherwise spend the plan of whoever opens it.
 *
 *   <key folder>/claude-code-accepted.json   next to dP's key file, outside every project (core/acceptRecord.ts)
 *     hash     covers the program's path, so a program at another place is one that nobody chose
 *     tested   the version that kept to a prompt when dP asked it its test question (claudeBackend.ts); another version is asked again
 */

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { folderKey, readEntries, recordFile, writeEntries, type AcceptRecord, type EntryForm } from "../core/acceptRecord.js";
import { ModelError } from "../core/modelEdits.js";
import { isObj } from "../core/util.js";
import type { BmoSettings } from "./settings.js";

export const CLAUDE_ACCEPTED_FILE = "claude-code-accepted.json";
const RECORD: AcceptRecord = { file: CLAUDE_ACCEPTED_FILE, again: "choose Claude Code again in the BMO settings", showPath: true };

interface ClaudeEntry {
  hash: string;
  at: string;
  tested?: string;
}
const VERSION_RE = /^\d+\.\d+\.\d+$/;
const FORM: EntryForm<ClaudeEntry> = {
  read: (e) => {
    if (!isObj(e) || Object.keys(e).some((k) => k !== "hash" && k !== "at" && k !== "tested")) return null;
    if (typeof e.hash !== "string" || !/^[0-9a-f]{64}$/.test(e.hash) || typeof e.at !== "string") return null;
    if (e.tested !== undefined && (typeof e.tested !== "string" || !VERSION_RE.test(e.tested))) return null;
    return { hash: e.hash, at: e.at, ...(e.tested ? { tested: e.tested } : {}) };
  },
  write: (e) => ({ hash: e.hash, at: e.at, ...(e.tested ? { tested: e.tested } : {}) }),
};

/** Where its installers put the program when the PATH of dP does not lead there (a server that was not started from a terminal). */
const PLACES = ["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin"] as const;
const HOME_PLACES = [".local/bin", ".claude/local", ".npm-global/bin"] as const;

export const CLAUDE_NOT_FOUND = "dP did not find the claude program on this computer. Install Claude Code, sign in there once, and look again.";
export const CLAUDE_NOT_ACCEPTED = "Claude Code was not chosen on this computer for this folder. Choose it in the BMO settings, or run dp bmo set --provider claude-code.";

const isProgram = (file: string): boolean => {
  try {
    fs.accessSync(file, fs.constants.X_OK);
    return fs.statSync(file).isFile();
  } catch {
    return false;
  }
};

const real = (p: string): string | null => {
  try {
    return fs.realpathSync(p);
  } catch {
    return null;
  }
};

/**
 * The `claude` program (an absolute path), or null. `DP_CLAUDE` in dP's own environment names it, and then no other counts. A PATH entry that is not
 * absolute depends on the folder dP was started in, so it does not count; nor does one in `root` (the settings folder) or in a `node_modules`: a
 * terminal or an npm script can put a project's own folder there, and what lies in it came with the project. When `root` is the person's home folder
 * or holds it, everything they installed for themselves lies in it, and that is no sign of a project.
 */
export function findClaude(root: string | null | undefined, env: NodeJS.ProcessEnv = process.env): string | null {
  const named = env.DP_CLAUDE;
  if (named) return path.isAbsolute(named) && isProgram(named) ? named : null;
  const home = env.HOME && path.isAbsolute(env.HOME) ? env.HOME : null;
  const inside = (p: string | null, folder: string): boolean => p !== null && (p === folder || p.startsWith(folder === path.sep ? folder : folder + path.sep));
  const at = root ? real(path.resolve(root)) : null;
  const top = at !== null && !inside(home && real(home), at) ? at : null;
  const ofProject = (p: string | null): boolean => top !== null && inside(p, top);
  const mayLead = (p: string): boolean => path.isAbsolute(p) && !p.split(path.sep).includes("node_modules") && !ofProject(real(p));
  const folders = [...(env.PATH ?? "").split(path.delimiter).filter(mayLead), ...(home ? HOME_PLACES.map((p) => path.join(home, p)) : []), ...PLACES];
  for (const folder of new Set(folders)) {
    const file = path.join(folder, "claude");
    if (isProgram(file) && !ofProject(real(file))) return file;
  }
  return null;
}

const claudeHash = (program: string): string => crypto.createHash("sha256").update(`claude-code\0${program}`, "utf-8").digest("hex");

/** The entry of `root` when it is for `program` (null: none, or the record cannot be used). */
function entryOf(root: string, program: string, dir?: string): ClaudeEntry | null {
  try {
    const e = readEntries(RECORD, recordFile(RECORD, dir), FORM)[folderKey(root)];
    return e?.hash === claudeHash(program) ? e : null;
  } catch {
    return null;
  }
}

/** Whether `program` was chosen for the settings folder `root` on this computer. */
export const isClaudeAccepted = (root: string, program: string, dir?: string): boolean => entryOf(root, program, dir) !== null;

/** Whether this version of the program kept to a prompt when dP last asked it. */
export const isClaudeTested = (root: string, program: string, version: string | null, dir?: string): boolean => version !== null && entryOf(root, program, dir)?.tested === version;

/**
 * What the test question showed: `version` keeps to a prompt, or (null) the program is to be asked again. Nothing when nobody chose it here. When the
 * record cannot be written the run goes on, and the next one asks again.
 */
export function noteClaudeTested(root: string, program: string, version: string | null, dir?: string): void {
  const e = entryOf(root, program, dir);
  if (!e || e.tested === (version ?? undefined)) return;
  try {
    writeEntry(root, { hash: e.hash, at: e.at, ...(version ? { tested: version } : {}) }, dir);
  } catch (err) {
    console.error(`dP could not note that this version of Claude Code was asked its test question: ${err instanceof Error ? err.message : String(err)}`);
  }
}

function writeEntry(root: string, entry: ClaudeEntry | null, dir?: string): void {
  const file = recordFile(RECORD, dir);
  const accepted = readEntries(RECORD, file, FORM);
  const key = folderKey(root);
  if (entry) accepted[key] = entry;
  else if (key in accepted) delete accepted[key];
  else return;
  writeEntries(RECORD, file, FORM, accepted);
}

/** Whether these settings ask Claude Code. */
export const choosesClaude = (s: Pick<BmoSettings, "backend" | "provider">): boolean => s.backend === "direct" && s.provider === "claude-code";

/** The program found here and whether it was chosen, for the status. Null: the settings ask somebody else, or there is no program. */
export function claudeAcceptance(root: string, s: Pick<BmoSettings, "backend" | "provider">): { hash: string; accepted: boolean } | null {
  const program = choosesClaude(s) ? findClaude(root) : null;
  return program ? { hash: claudeHash(program), accepted: isClaudeAccepted(root, program) } : null;
}

/**
 * What saving settings on this computer does to the record. Choosing Claude Code is the OK; it stays with every later change, and ends when another way
 * is chosen. Settings that named it before anybody here did (a cloned or copied folder), for a run or beside another way, get none from another
 * change: `acceptClaude` is for those.
 * `before`: the settings until now, null when they could not be read. `named`: the person named Claude Code in this very change. `closed`: this dP is
 * not for one person alone, so nobody can choose it here (the settings may still say so while BMO is off).
 */
export function noteClaude(root: string, before: BmoSettings | null, saved: BmoSettings, o: { named?: boolean; closed?: boolean } = {}): void {
  if (!choosesClaude(saved)) forgetClaude(root);
  else if (!o.closed && (o.named || (before && before.provider !== "claude-code"))) acceptClaude(root);
}

/** Why Claude Code cannot be chosen now, before anything is written: there is no such program. Null: it can, or it was chosen before. */
export const claudeMissing = (root: string, before: BmoSettings | null, next: Pick<BmoSettings, "backend" | "provider">): string | null =>
  choosesClaude(next) && !(before && choosesClaude(before)) && !findClaude(root) ? CLAUDE_NOT_FOUND : null;

/** Whether a run may use the program now: the program, or why not. */
export function claudeReady(root: string | null | undefined): { ok: true; program: string } | { ok: false; reason: string } {
  const program = findClaude(root);
  if (!program) return { ok: false, reason: CLAUDE_NOT_FOUND };
  return root && isClaudeAccepted(root, program) ? { ok: true, program } : { ok: false, reason: CLAUDE_NOT_ACCEPTED };
}

/**
 * Record that a person chose Claude Code for `root` on this computer. `tested`: the program that just kept to a prompt, and its version. ModelError when
 * there is no program, another one than that is found by now, or the record cannot be used.
 */
export function acceptClaude(root: string, tested?: { program: string; version: string | null }, dir?: string, now: () => Date = () => new Date()): void {
  const program = findClaude(root);
  if (!program) throw new ModelError(CLAUDE_NOT_FOUND);
  if (tested && tested.program !== program) throw new ModelError("dP finds another claude program now than the one it asked. Try again.");
  const kept = tested ? tested.version : entryOf(root, program, dir)?.tested;
  writeEntry(root, { hash: claudeHash(program), at: now().toISOString(), ...(kept ? { tested: kept } : {}) }, dir);
}

/** Take it back (another provider was chosen); nothing when there is none or the record cannot be used. */
export function forgetClaude(root: string, dir?: string): void {
  try {
    writeEntry(root, null, dir);
  } catch {
    // what is left there counts only for the same program and the same folder
  }
}

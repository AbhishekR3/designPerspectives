/**
 * Which `claude` program dP uses for the provider `claude-code` (COD-20), and whether somebody on this computer chose it for this folder.
 *
 * The settings name no program: `.dp/bmo.json` only says `claude-code`, and dP looks for the program itself: `DP_CLAUDE` when it is set, else the PATH
 * and the folders its installers use. So a cloned or copied folder cannot name one of its own. That it is used at all counts only once a person chose it here, for the
 * folder that holds `.dp/bmo.json`: a folder from somewhere else would otherwise spend the plan of whoever opens it.
 *
 *   <key folder>/claude-code-accepted.json   next to dP's key file, outside every project (core/acceptRecord.ts); the hash covers the
 *                                            program's path, so a program at another place is one that nobody chose
 */

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { folderKey, readAccepted, recordFile, writeAccepted, type AcceptRecord } from "../core/acceptRecord.js";
import { ModelError } from "../core/modelEdits.js";
import type { BmoSettings } from "./settings.js";

export const CLAUDE_ACCEPTED_FILE = "claude-code-accepted.json";
const RECORD: AcceptRecord = { file: CLAUDE_ACCEPTED_FILE, again: "choose Claude Code again in the BMO settings", showPath: true };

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

/**
 * The `claude` program (an absolute path), or null. `DP_CLAUDE` in dP's own environment names it, and then no other counts. A PATH entry that is not
 * absolute depends on the folder dP was started in, so it does not count.
 */
export function findClaude(env: NodeJS.ProcessEnv = process.env): string | null {
  const named = env.DP_CLAUDE;
  if (named) return path.isAbsolute(named) && isProgram(named) ? named : null;
  const home = env.HOME && path.isAbsolute(env.HOME) ? env.HOME : null;
  const folders = [...(env.PATH ?? "").split(path.delimiter).filter((p) => path.isAbsolute(p)), ...(home ? HOME_PLACES.map((p) => path.join(home, p)) : []), ...PLACES];
  for (const folder of new Set(folders)) {
    const file = path.join(folder, "claude");
    if (isProgram(file)) return file;
  }
  return null;
}

const claudeHash = (program: string): string => crypto.createHash("sha256").update(`claude-code\0${program}`, "utf-8").digest("hex");

/** Whether `program` was chosen for the settings folder `root` on this computer (false when the record cannot be used). */
export function isClaudeAccepted(root: string, program: string, dir?: string): boolean {
  try {
    return readAccepted(RECORD, recordFile(RECORD, dir))[folderKey(root)]?.hash === claudeHash(program);
  } catch {
    return false;
  }
}

/** Whether these settings ask Claude Code. */
export const choosesClaude = (s: Pick<BmoSettings, "backend" | "provider">): boolean => s.backend === "direct" && s.provider === "claude-code";

/** The program found here and whether it was chosen, for the status. Null: the settings ask somebody else, or there is no program. */
export function claudeAcceptance(root: string, s: Pick<BmoSettings, "backend" | "provider">): { hash: string; accepted: boolean } | null {
  const program = choosesClaude(s) ? findClaude() : null;
  return program ? { hash: claudeHash(program), accepted: isClaudeAccepted(root, program) } : null;
}

/**
 * What saving settings on this computer does to the record. Choosing Claude Code is the OK; it stays with every later change, and ends when another way
 * is chosen. Settings that chose it before anybody here did (a cloned or copied folder) get none from another change: `acceptClaude` is for those.
 * `before`: the settings until now, null when they could not be read. `named`: the person named Claude Code in this very change.
 */
export function noteClaude(root: string, before: BmoSettings | null, saved: BmoSettings, named = false): void {
  if (!choosesClaude(saved)) forgetClaude(root);
  else if (named || (before && !choosesClaude(before))) acceptClaude(root);
}

/** Why Claude Code cannot be chosen now, before anything is written: there is no such program. Null: it can, or it was chosen before. */
export const claudeMissing = (before: BmoSettings | null, next: Pick<BmoSettings, "backend" | "provider">): string | null =>
  choosesClaude(next) && !(before && choosesClaude(before)) && !findClaude() ? CLAUDE_NOT_FOUND : null;

/** Whether a run may use the program now: the program, or why not. */
export function claudeReady(root: string | null | undefined): { ok: true; program: string } | { ok: false; reason: string } {
  const program = findClaude();
  if (!program) return { ok: false, reason: CLAUDE_NOT_FOUND };
  return root && isClaudeAccepted(root, program) ? { ok: true, program } : { ok: false, reason: CLAUDE_NOT_ACCEPTED };
}

/** Record that a person chose Claude Code for `root` on this computer. ModelError when there is no program or the record cannot be used. */
export function acceptClaude(root: string, dir?: string, now: () => Date = () => new Date()): void {
  const program = findClaude();
  if (!program) throw new ModelError(CLAUDE_NOT_FOUND);
  const file = recordFile(RECORD, dir);
  const accepted = readAccepted(RECORD, file);
  accepted[folderKey(root)] = { hash: claudeHash(program), at: now().toISOString() };
  writeAccepted(RECORD, file, accepted);
}

/** Take it back (another provider was chosen); nothing when there is none or the record cannot be used. */
export function forgetClaude(root: string, dir?: string): void {
  try {
    const file = recordFile(RECORD, dir);
    const accepted = readAccepted(RECORD, file);
    const key = folderKey(root);
    if (!(key in accepted)) return;
    delete accepted[key];
    writeAccepted(RECORD, file, accepted);
  } catch {
    // what is left there counts only for the same program and the same folder
  }
}

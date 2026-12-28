/**
 * Accepted commands (Wave 25b, security review, COD-08): a command in `.dp/bmo.json` counts only when it was accepted on
 * this machine. A cloned or copied folder can carry a `.dp/bmo.json` with the command backend and a program of its choice;
 * without an acceptance dp never runs it (route "none" with NOT_ACCEPTED), whether from a run, a Test or the CLI.
 *
 *   <key folder>/bmo-commands-accepted.json   next to dp's key file (`keyDir()`: `$XDG_CONFIG_HOME/dp/` for an absolute
 *                                             XDG_CONFIG_HOME, else `~/.config/dp/`), outside every project and hub;
 *                                             mode 0600 in a 0700 folder, written atomically, never through a link
 *
 *   {"version": 1, "accepted": {"<real path of the settings folder>": {"hash": "<sha256>", "at": "<ISO time>"}}}
 *
 * The key is the real path of the folder holding `.dp/bmo.json` (the project, or the hub in a hub): a copy of a folder at
 * another path needs its own accept. The hash covers the canonical {argv, timeoutSeconds} (the command's own timeout, else
 * the settings'), so any change to the program, an argument or the timeout is a command nobody accepted. The one exception is dp's
 * own default time, which was 180 seconds before 2026-12-27: a command accepted with 180 seconds stays
 * accepted when it names no time. One command per folder:
 * accepting another replaces it. How the file is read and written, and that one that cannot be used (a link, not a plain file,
 * readable by other accounts, another owner, damaged) accepts nothing and is never written over, is core/acceptRecord.ts.
 */

import crypto from "node:crypto";
import { folderKey, readAccepted, recordFile, writeAccepted, type AcceptRecord } from "../core/acceptRecord.js";
import { ModelError } from "../core/modelEdits.js";
import { DEFAULT_RUN_SECONDS } from "./backend.js";
import type { BmoSettings } from "./settings.js";

export const ACCEPTED_COMMANDS_FILE = "bmo-commands-accepted.json";
const RECORD: AcceptRecord = { file: ACCEPTED_COMMANDS_FILE, again: "accept the commands again", showPath: true };

/** The reason a command that was not accepted is no route (status, run, Test and the CLI). */
export const NOT_ACCEPTED = "This command was not set on this machine. Check it and accept it in the BMO settings, or run dp bmo set --accept-command.";

/** The command a settings object holds, with its effective timeout (whatever the backend), or null. */
export const commandOf = (s: Pick<BmoSettings, "command" | "timeoutSeconds">): { argv: string[]; timeoutSeconds: number } | null =>
  s.command ? { argv: [...s.command.argv], timeoutSeconds: s.command.timeoutSeconds ?? s.timeoutSeconds } : null;

/** The hash of a command: sha256 of its canonical JSON (argv, then timeoutSeconds). */
export const commandHash = (cmd: { argv: readonly string[]; timeoutSeconds: number }): string =>
  crypto
    .createHash("sha256")
    .update(JSON.stringify({ argv: [...cmd.argv], timeoutSeconds: cmd.timeoutSeconds }), "utf-8")
    .digest("hex");

/** dp's default time for a run before 2026-12-27. A command that names no time takes the default, and the hash covers it. */
const OLD_DEFAULT_TIMEOUT = 180;

/** The hashes that count as an acceptance of the command: its own, and with dp's default time also the one it had under the old default (the same program and arguments; only dp's waiting time changed). */
function acceptedHashes(s: Pick<BmoSettings, "command" | "timeoutSeconds">, cmd: { argv: string[]; timeoutSeconds: number }): string[] {
  const byDefault = s.command?.timeoutSeconds === undefined && s.timeoutSeconds === DEFAULT_RUN_SECONDS;
  return [commandHash(cmd), ...(byDefault ? [commandHash({ argv: cmd.argv, timeoutSeconds: OLD_DEFAULT_TIMEOUT })] : [])];
}

/** The acceptance file's path (`dir`: the key folder, default `keyDir()` read from the environment now). */
export const acceptedCommandsFile = (dir?: string): string => recordFile(RECORD, dir);

/** Whether the command of `s` was accepted for the settings folder `root` on this machine (false when the file cannot be used). */
export function isCommandAccepted(root: string, s: Pick<BmoSettings, "command" | "timeoutSeconds">, dir?: string): boolean {
  const cmd = commandOf(s);
  if (!cmd) return false;
  try {
    const hash = readAccepted(RECORD, acceptedCommandsFile(dir))[folderKey(root)]?.hash;
    return hash !== undefined && acceptedHashes(s, cmd).includes(hash);
  } catch {
    return false;
  }
}

/** The command of `s` and whether it was accepted here (null: no command), for the status. */
export function commandAcceptance(root: string, s: Pick<BmoSettings, "command" | "timeoutSeconds">, dir?: string): { hash: string; accepted: boolean } | null {
  const cmd = commandOf(s);
  return cmd ? { hash: commandHash(cmd), accepted: isCommandAccepted(root, s, dir) } : null;
}

/** Record the command of `s` as accepted for `root` (replacing the folder's earlier one). ModelError when the file cannot be used. */
export function acceptCommand(root: string, s: Pick<BmoSettings, "command" | "timeoutSeconds">, dir?: string, now: () => Date = () => new Date()): string {
  const cmd = commandOf(s);
  if (!cmd) throw new ModelError("No command is set in the BMO settings.");
  const file = acceptedCommandsFile(dir);
  const accepted = readAccepted(RECORD, file);
  const hash = commandHash(cmd);
  accepted[folderKey(root)] = { hash, at: now().toISOString() };
  writeAccepted(RECORD, file, accepted);
  return hash;
}

/** Remove the acceptance of `root` (the command was cleared); nothing when there is none or the file cannot be used. */
export function forgetCommand(root: string, dir?: string): void {
  const file = acceptedCommandsFile(dir);
  try {
    const accepted = readAccepted(RECORD, file);
    const key = folderKey(root);
    if (!(key in accepted)) return;
    delete accepted[key];
    writeAccepted(RECORD, file, accepted);
  } catch {
    // a stale acceptance is harmless: it matches no command but the one accepted
  }
}

/**
 * Whether saving `next` (a settings change typed on this machine) records its command as accepted: it has a command, and
 * either the person typed the arguments now (`typedArgv`: `dp bmo set --command-arg`), or the folder had no command, or the
 * command there was accepted, or the saved arguments differ from the ones in the file. Saving the same arguments as a
 * command nobody accepted here (a form sent back as it was shown, a timeout changed around it) accepts nothing: that
 * command is accepted only by the accept step, where the person sees it whole.
 */
export function savingAccepts(root: string, before: Pick<BmoSettings, "command" | "timeoutSeconds"> | null, next: Pick<BmoSettings, "command">, typedArgv = false, dir?: string): boolean {
  if (!next.command) return false;
  if (typedArgv || !before?.command) return true;
  if (isCommandAccepted(root, before, dir)) return true;
  return JSON.stringify(before.command.argv) !== JSON.stringify(next.command.argv);
}

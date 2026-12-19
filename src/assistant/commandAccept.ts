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
 * the settings'), so any change to the program, an argument or the timeout is a command nobody accepted. One command per
 * folder: accepting another replaces it. A file that cannot be used (a link, not a plain file, readable by other accounts,
 * another owner, damaged) accepts nothing and is never written over.
 */

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { keyDir } from "../core/credentials.js";
import { ModelError } from "../core/modelEdits.js";
import { atomicWrite, isObj } from "../core/util.js";
import type { BmoSettings } from "./settings.js";

export const ACCEPTED_COMMANDS_FILE = "bmo-commands-accepted.json";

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

/** The acceptance file's path (`dir`: the key folder, default `keyDir()` read from the environment now). */
export const acceptedCommandsFile = (dir: string = keyDir()): string => path.join(path.resolve(dir), ACCEPTED_COMMANDS_FILE);

/** The key of a settings folder: its real path (the folder must exist). */
const rootKey = (root: string): string => fs.realpathSync(path.resolve(root));

interface Entry {
  hash: string;
  at: string;
}
interface Doc {
  version: 1;
  accepted: Record<string, Entry>;
}

const HASH_RE = /^[0-9a-f]{64}$/;

/** The file, strictly: ModelError when it cannot be used; an empty list when there is none. */
function readDoc(file: string): Doc {
  let st: fs.Stats;
  try {
    st = fs.lstatSync(file);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return { version: 1, accepted: {} };
    throw new ModelError(`dp cannot read ${file}: ${(e as NodeJS.ErrnoException).code ?? "error"}.`);
  }
  if (st.isSymbolicLink()) throw new ModelError(`${file} is a symbolic link; dp only uses a plain file it made.`);
  if (!st.isFile()) throw new ModelError(`${file} is not a plain file.`);
  if (st.mode & 0o077) throw new ModelError(`${file} can be read or written by other accounts; dp will not use it. Run \`chmod 600 ${file}\`.`);
  const uid = typeof process.getuid === "function" ? process.getuid() : undefined;
  if (typeof uid === "number" && st.uid !== uid) throw new ModelError(`${file} belongs to another account; dp will not use it.`);
  if (st.size > 4 * 1024 * 1024) throw new ModelError(`${file} is damaged.`);
  let doc: unknown;
  try {
    doc = JSON.parse(fs.readFileSync(file, "utf-8"));
  } catch {
    throw new ModelError(`${file} is damaged (not JSON).`);
  }
  const damaged = () => new ModelError(`${file} is damaged; remove it and accept the commands again.`);
  if (!isObj(doc) || doc.version !== 1 || !isObj(doc.accepted) || Object.keys(doc).some((k) => k !== "version" && k !== "accepted")) throw damaged();
  const accepted: Record<string, Entry> = {};
  for (const [root, e] of Object.entries(doc.accepted)) {
    if (!path.isAbsolute(root) || !isObj(e) || Object.keys(e).some((k) => k !== "hash" && k !== "at")) throw damaged();
    if (typeof e.hash !== "string" || !HASH_RE.test(e.hash) || typeof e.at !== "string") throw damaged();
    accepted[root] = { hash: e.hash, at: e.at };
  }
  return { version: 1, accepted };
}

/** Write the file: roots in sorted order, `hash` before `at`; mode 0600 in a 0700 folder; never over a link. */
function writeDoc(file: string, doc: Doc): void {
  const dir = path.dirname(file);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  fs.chmodSync(dir, 0o700); // this one folder only, never its parents
  readDoc(file); // a file that cannot be used (a link included) is never written over
  const accepted: Record<string, Entry> = {};
  for (const root of Object.keys(doc.accepted).sort()) accepted[root] = { hash: doc.accepted[root]!.hash, at: doc.accepted[root]!.at };
  atomicWrite(file, JSON.stringify({ version: 1, accepted }, null, 2) + "\n", 0o600);
}

/** Whether the command of `s` was accepted for the settings folder `root` on this machine (false when the file cannot be used). */
export function isCommandAccepted(root: string, s: Pick<BmoSettings, "command" | "timeoutSeconds">, dir?: string): boolean {
  const cmd = commandOf(s);
  if (!cmd) return false;
  try {
    return readDoc(acceptedCommandsFile(dir)).accepted[rootKey(root)]?.hash === commandHash(cmd);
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
  const doc = readDoc(file);
  const hash = commandHash(cmd);
  doc.accepted[rootKey(root)] = { hash, at: now().toISOString() };
  writeDoc(file, doc);
  return hash;
}

/** Remove the acceptance of `root` (the command was cleared); nothing when there is none or the file cannot be used. */
export function forgetCommand(root: string, dir?: string): void {
  const file = acceptedCommandsFile(dir);
  try {
    const doc = readDoc(file);
    const key = rootKey(root);
    if (!(key in doc.accepted)) return;
    delete doc.accepted[key];
    writeDoc(file, doc);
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

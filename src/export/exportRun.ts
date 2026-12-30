/**
 * Making an export for the page (PRO-18, Wave 38b): `makePage` runs `exportHtml` in a process of its own (exportProcess.ts), because it can
 * take half a minute, in which dp could answer nobody. Who may ask, how long the page is kept and what a person is told is in
 * server/routes/export.ts.
 *
 * - The process is started from an argument list, never through a shell, and gets what it is asked on standard input, so no name or path of a
 *   project is ever an argument. Its environment is the short list below (`PASSED`): none of dp's own settings, and nothing that looks like a secret.
 * - It writes into a private folder (mode 0700), which is its temporary folder too: whatever the export writes on the way is in there and goes
 *   with it. The folder goes when nothing was made, when the caller drops the page, and when dp ends, after the process was ended
 *   (`whenDpEnds`). Only a dp that is ended by force (SIGKILL, SIGQUIT, a crash) leaves the folder of a page that was ready, still private; one that was
 *   being made then goes too.
 * - The page is what one version of the project says, not half of one and half of the next. So what the export reads is looked at before and
 *   after (`lookAt`), and when it changed meanwhile the export is made once more, and then given up.
 */

import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { CONTEXT_FILE } from "../assistant/contextFile.js";
import { ATTACHMENTS_DIR } from "../core/attachments.js";
import { runChild, whenDpEnds, type ChildOutcome } from "../core/childRun.js";
import { DECISIONS_DIR } from "../core/decisions.js";
import { DRAFTS_DIR } from "../core/drafts.js";
import { findRepo, GitError, resolveRef } from "../core/git.js";
import { logError } from "../core/logContext.js";
import { ARCH_DIR, NotFound, SIDECAR_FILE, WORKSPACE_FILE } from "../core/project.js";
import { canonicalRoles, rolesFor } from "../core/roles.js";
import { IMPORT_DIR } from "../import/lastImport.js";
import type { ExportFacts, ExportWithName, ExportWithoutName } from "../shared/types.js";
import { asRole, ExportRefused, type RefusedWhy } from "./asRole.js";

/** What is asked for. */
export interface PageAsk {
  root: string;
  codeRoot: string | null;
  version: "main" | `ref:${string}`;
  /** The role it is for: its ID or its name. */
  as: string | null;
  with: readonly ExportWithName[];
  without: readonly ExportWithoutName[];
  date: string | null;
}

/** What the process gets: `dir` is the private folder, `parent` the ID of dp's own process, `markKey` what the marks of the flagged texts are made with. */
export interface ExportRequest extends PageAsk {
  dir: string;
  parent: number;
  markKey: string;
}

/** One key for as long as dp runs, so that the page knows a text again in the next report. It goes to the process on standard input and nowhere else. */
const MARK_KEY = crypto.randomBytes(32).toString("hex");

/** What the process answers. */
export type ExportAnswer = { ok: true; facts: ExportFacts } | { ok: false; why: NotMadeWhy; detail: string };

export type NotMadeWhy = RefusedWhy | "no-model" | "model-broken" | "version" | "no-room" | "changed" | "timeout" | "cancelled";

/** No export was made. The message is for dp's log only: it can name anything of the project and of this computer. */
export class NotMade extends Error {
  constructor(
    readonly why: NotMadeWhy,
    detail: string,
  ) {
    super(detail);
  }
}

/** The page, in the private folder. */
export const PAGE_FILE = "page.html";
/** The time for one export, with the second try. */
export const MAKE_MS = 10 * 60_000;
/** The most the answer may take: the report of a project in which very much looks like a secret. */
const MAX_ANSWER_BYTES = 32 * 1024 * 1024;

/** "no-room" when the system refused because the disk is full, or the person's part of it. */
export const whyNoRoom = (e: unknown): "no-room" | null => (e instanceof Error && "code" in e && (e.code === "ENOSPC" || e.code === "EDQUOT") ? "no-room" : null);

// ------------------------------------------------------------------ what the export is of

/** The role that an export is for, and a hash of its definition as it counts now. Null: no role was named, and none has to be. Throws NotMade. */
export interface ForRole {
  id: string;
  definition: string;
}

/** The role `as` as it is defined now, by the rules of the command (`asRole`); null when no role was named and none has to be. Throws NotMade. */
export function roleNow(root: string, as: string | null): ForRole | null {
  try {
    const role = asRole(root, as);
    if (!role) return null;
    const definition = canonicalRoles(rolesFor(root).filter((r) => r.id === role.id));
    return { id: role.id, definition: crypto.createHash("sha256").update(JSON.stringify(definition)).digest("hex") };
  } catch (e) {
    throw e instanceof ExportRefused ? new NotMade(e.why, e.message) : e;
  }
}

/** Size and times of what is at `file`, a link followed as a read follows it. */
function stampOf(file: string): string {
  try {
    const { size, mtimeNs, ino } = fs.statSync(file, { bigint: true });
    return `${size}:${mtimeNs}:${ino}`;
  } catch {
    return "-";
  }
}

/** The stamps of the files directly in `architecture/` and in its folders, for the names that `reads` passes. Everything an export reads there lies on these two levels. */
function stampsIn(root: string, reads: (name: string) => boolean): string {
  const arch = path.join(root, ARCH_DIR);
  const namesIn = (dir: string): fs.Dirent[] => {
    try {
      return fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1));
    } catch {
      return [];
    }
  };
  const lines = namesIn(arch)
    .filter((e) => reads(e.name))
    .flatMap((e) => [e.name, ...(e.isDirectory() ? namesIn(path.join(arch, e.name)).map((f) => path.join(e.name, f.name)) : [])]);
  return JSON.stringify(lines.map((rel) => [rel, stampOf(path.join(arch, rel))]));
}

/** What an export never reads in `architecture/`. */
const NOT_READ: ReadonlySet<string> = new Set([DRAFTS_DIR, IMPORT_DIR, CONTEXT_FILE]);
/** What it reads there for a git version: the main model, which says what a role cannot see. */
const MAIN_MODEL: ReadonlySet<string> = new Set([WORKSPACE_FILE, SIDECAR_FILE, DECISIONS_DIR]);

interface Look {
  /** The commit that a git version is now. */
  commit: string | null;
  role: ForRole | null;
  files: string;
}

/** What the export is of, as it is now. Throws NotMade where it cannot be made at all. */
function lookAt({ root, version, as, with: added }: PageAsk): Look {
  const role = roleNow(root, as);
  if (version === "main") return { commit: null, role, files: stampsIn(root, (name) => !NOT_READ.has(name) && (name !== ATTACHMENTS_DIR || added.includes("attachments"))) };
  try {
    const repo = findRepo(root);
    if (!repo) throw new GitError("The project is not in a git repository (or git is not installed).");
    return { commit: resolveRef(repo, version.slice("ref:".length)), role, files: role ? stampsIn(root, (name) => MAIN_MODEL.has(name)) : "" };
  } catch (e) {
    throw e instanceof GitError || e instanceof NotFound ? new NotMade("version", e.message) : e;
  }
}

// ------------------------------------------------------------------ the process

/** The variables the process gets, where dp has them: to find programs and settings, for the order of words, and for git. */
const PASSED = [
  ...["PATH", "HOME", "XDG_CONFIG_HOME"],
  ...["LANG", "LANGUAGE", "LC_ALL", "LC_COLLATE", "LC_CTYPE", "LC_MESSAGES", "TZ"],
  ...["GIT_CONFIG_GLOBAL", "GIT_CONFIG_SYSTEM", "GIT_CONFIG_NOSYSTEM", "GIT_EXEC_PATH", "DEVELOPER_DIR"],
];

const childEnv = (env: NodeJS.ProcessEnv): Record<string, string> => Object.fromEntries(PASSED.flatMap((k) => (env[k] === undefined ? [] : [[k, env[k]]])));

/** node's arguments for exportProcess: the built file, or from the source with the loader that dp itself runs with, by its whole path because the process starts in another folder. */
function programArgs(): string[] {
  const own = fileURLToPath(import.meta.url);
  const beside = (ext: string): string => path.join(path.dirname(own), `exportProcess${ext}`);
  return own.endsWith(".ts") ? ["--import", import.meta.resolve("tsx"), beside(".ts")] : [beside(".js")];
}

/** What came of the process, when it gave no answer. */
function withoutAnswer(out: ChildOutcome): NotMade {
  const printed = "stderr" in out ? `\n${out.stderr.toString("utf-8")}` : "";
  if (out.ok) return new NotMade("other", `The export gave no answer that dp can read.${printed}`);
  switch (out.why) {
    case "timeout":
    case "cancelled":
      return new NotMade(out.why, `The export was ended (${out.why}).`);
    case "start":
      return new NotMade("other", `The export could not be started (${out.errno ?? "no reason given"}).`);
    case "too-large":
      return new NotMade("other", `The answer of the export is larger than ${MAX_ANSWER_BYTES} bytes.`);
    case "exit":
      return new NotMade("other", `The export ended with ${out.code === null ? (out.signal ?? "a signal") : `code ${out.code}`}.${printed}`);
  }
}

async function runExport(ask: PageAsk, dir: string, timeoutMs: number, signal: AbortSignal): Promise<ExportAnswer> {
  const tmp = path.join(dir, "tmp");
  fs.mkdirSync(tmp, { mode: 0o700 });
  const out = await runChild({
    argv: [process.execPath, ...programArgs()],
    cwd: dir,
    env: { ...childEnv(process.env), TMPDIR: tmp },
    stdin: JSON.stringify({ ...ask, dir, parent: process.pid, markKey: MARK_KEY } satisfies ExportRequest),
    timeoutMs,
    maxStdoutBytes: MAX_ANSWER_BYTES,
    stderr: { bytes: 16 * 1024, keep: "end" },
    ending: "kill",
    signal,
  });
  if (out.ok) {
    try {
      return JSON.parse(out.stdout.toString("utf-8")) as ExportAnswer;
    } catch {
      // said below
    }
  }
  throw withoutAnswer(out);
}

// ------------------------------------------------------------------ the private folder

interface PrivateFolder {
  dir: string;
  /** Remove it with everything in it. Never throws. */
  drop: () => void;
}

function privateFolder(): PrivateFolder {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dp-export-page-")); // for this account alone: mkdtemp gives it the mode 0700
  // Tried again for a moment: a process that was just killed may have a last file on its way.
  const clear = (): void => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 20 });
  const notAtEnd = whenDpEnds(clear);
  const drop = (): void => {
    notAtEnd();
    try {
      clear();
    } catch (e) {
      logError("designPerspectives: the temporary folder of an export could not be removed:", e);
    }
  };
  return { dir, drop };
}

// ------------------------------------------------------------------ making it

/** An export as one file, in a private folder until it is dropped. */
export interface MadePage {
  facts: ExportFacts;
  role: ForRole | null;
  file: string;
  /** Whether what the export is of is still as it was when it was made. */
  current: () => boolean;
  /** Remove the file and its folder. Never throws. */
  drop: () => void;
}

/** Whether `was` is still what the export is of. One that cannot be made any more is another one. */
function isStill(was: Look, ask: PageAsk): boolean {
  try {
    return JSON.stringify(lookAt(ask)) === JSON.stringify(was);
  } catch (e) {
    if (e instanceof NotMade) return false;
    throw e;
  }
}

/** Make the export as one file. Throws NotMade, with nothing left of it. `signal`: whoever asked is gone. */
export async function makePage(ask: PageAsk, signal: AbortSignal): Promise<MadePage> {
  const until = performance.now() + MAKE_MS;
  let before = lookAt(ask);
  for (let second = false; ; second = true) {
    if (signal.aborted) throw new NotMade("cancelled", "Whoever asked for the export is gone.");
    let folder: PrivateFolder | null = null;
    let made: MadePage | null = null;
    try {
      folder = privateFolder();
      const answer = await runExport(ask, folder.dir, Math.max(1, until - performance.now()), signal);
      const after = lookAt(ask);
      if (JSON.stringify(after) === JSON.stringify(before)) {
        if (!answer.ok) throw new NotMade(answer.why, answer.detail);
        // Something in dp's environment points git at another repository than the project's own. The page named a version of that one.
        if (answer.facts.commit !== after.commit) throw new NotMade("version", `The export is of commit ${answer.facts.commit}, and dp reads ${after.commit} for the same version.`);
        return (made = { facts: answer.facts, role: after.role, file: path.join(folder.dir, PAGE_FILE), current: () => isStill(after, ask), drop: folder.drop });
      }
      if (second) throw new NotMade("changed", "The model changed while the export was made, twice.");
      before = after;
    } catch (e) {
      const full = whyNoRoom(e);
      throw full ? new NotMade(full, (e as Error).message) : e;
    } finally {
      if (!made) folder?.drop();
    }
  }
}

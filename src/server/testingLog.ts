/**
 * The log file of System Testing (RUN-06): `.dp/testing-log.jsonl`, off until somebody switches it on.
 *
 * One JSON line for each finished call, with what `lineOf` names and nothing else: never a body, a header, a query, a note or a name.
 * Only this account can read the file, and no link is followed on the way to it or at its end. When it would pass 10 MB it becomes
 * `testing-log.1.jsonl`, in place of the one before.
 *
 * Writing never throws, so it cannot stop a call: `problem` says why nothing is written, until a line gets through again.
 */

import fs from "node:fs";
import path from "node:path";
import { whyRefused } from "../core/logContext.js";
import { FolderProblem, privateFolder } from "../core/privateFolder.js";
import { ensureGitignored } from "../core/users.js";
import type { TestCall } from "../shared/types.js";

export const LOG_FILE = "testing-log.jsonl";
export const OLD_LOG_FILE = "testing-log.1.jsonl";
export const LOG_FILE_MAX_BYTES = 10_000_000;

/** What the system says of a name that is a link, a folder or a pipe without a reader. */
const NOT_PLAIN = new Set(["ELOOP", "EISDIR", "ENOTDIR", "ENXIO"]);

/** Something else than a plain file is where the log file or the old one belongs. */
class NotPlain extends Error {
  constructor(readonly file: string) {
    super(`${file} is not a plain file`);
  }
}

const codeOf = (e: unknown): string => (e instanceof Error && "code" in e && typeof e.code === "string" ? e.code : "");

/** Why a file of dp's own under `.dp/` is not written, in words and without a full path. */
export function whyNotWritten(e: unknown): string {
  if (e instanceof NotPlain) return `.dp/${e.file} is not a plain file`;
  if (e instanceof FolderProblem) return `${e.rel} ${e.kind === "plain" ? "is not a plain folder" : `cannot be used (${whyRefused(e.code)})`}`;
  return codeOf(e) ? whyRefused(codeOf(e)) : "an unexpected error";
}

/** A line of the file. `time` is when the call arrived, as the run log shows it. */
function lineOf(call: TestCall): string {
  const [pathOnly] = call.path.split("?", 1);
  return JSON.stringify({ time: new Date(call.start).toISOString(), method: call.method, path: pathOnly, status: call.status, relationship: call.relationshipId, durationMs: call.durationMs }) + "\n";
}

/** The log file, open to add to, and its size. Made when it is missing; closed to other accounts when it is not. */
function openLog(file: string): { fd: number; size: number } {
  const { O_WRONLY, O_APPEND, O_CREAT, O_NOFOLLOW, O_NONBLOCK } = fs.constants;
  let fd: number;
  try {
    // O_NONBLOCK: a pipe planted under the name does not hold the server.
    fd = fs.openSync(file, O_WRONLY | O_APPEND | O_CREAT | O_NOFOLLOW | O_NONBLOCK, 0o600);
  } catch (e) {
    throw NOT_PLAIN.has(codeOf(e)) ? new NotPlain(LOG_FILE) : e;
  }
  try {
    const st = fs.fstatSync(fd);
    if (!st.isFile()) throw new NotPlain(LOG_FILE);
    if ((st.mode & 0o777) !== 0o600) fs.fchmodSync(fd, 0o600);
    return { fd, size: st.size };
  } catch (e) {
    fs.closeSync(fd);
    throw e;
  }
}

export class TestingLog {
  /** Why nothing is written, in words; null while all is well. */
  problem: string | null = null;
  /** Git was told to leave `.dp/` alone. */
  private ignored = false;

  /** `root`: the project folder. Nothing is made before the first call. */
  constructor(private readonly root: string) {}

  /** Add the line of a finished call. */
  write(call: TestCall): void {
    try {
      this.append(Buffer.from(lineOf(call), "utf-8"));
      this.problem = null;
    } catch (e) {
      this.problem = `The log file is not written: ${whyNotWritten(e)}.`;
    }
  }

  private append(line: Buffer): void {
    const dir = privateFolder(this.root, [".dp"], 1, true)!; // null only when it is not to be made
    if (!this.ignored) ensureGitignored(this.root);
    this.ignored = true;
    const file = path.join(dir, LOG_FILE);
    let log = openLog(file);
    if (log.size > 0 && log.size + line.length > LOG_FILE_MAX_BYTES) {
      fs.closeSync(log.fd);
      try {
        fs.renameSync(file, path.join(dir, OLD_LOG_FILE));
      } catch (e) {
        throw NOT_PLAIN.has(codeOf(e)) ? new NotPlain(OLD_LOG_FILE) : e;
      }
      log = openLog(file);
    }
    try {
      fs.writeFileSync(log.fd, line);
    } catch (e) {
      cutTo(log.fd, log.size); // a full disk may have taken half a line
      throw e;
    } finally {
      fs.closeSync(log.fd);
    }
  }
}

function cutTo(fd: number, size: number): void {
  try {
    fs.ftruncateSync(fd, size);
  } catch {
    /* the next line shows it */
  }
}

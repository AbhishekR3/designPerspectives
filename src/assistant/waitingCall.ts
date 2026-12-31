/**
 * The prompt about an observed call that waits in BMO's handoff folder ("Send this call to BMO", Wave 29, RUN-02): when it goes besides when its
 * answer was read. The owner decided that a masked call may stand there until its answer is read, and no longer than the run log it is from:
 * clearing the log removes it (routes/testing.ts), and so do the start and the stop of `dp serve`, since a log ends with its server. The
 * prompt of anything else is never removed here.
 */

import { logError } from "../core/logContext.js";
import { ModelError } from "../core/modelEdits.js";
import { BmoError } from "./backend.js";
import { callRuns } from "./commandBackend.js";
import { clearCallHandoff } from "./handoffBackend.js";
import { BMO_HANDOFF_FOLDER } from "./prompts.js";

/** What a person is told before an answer that nobody has read goes with the run log. */
export const UNREAD_CALL_ANSWER = `BMO's answer about an observed call lies in ${BMO_HANDOFF_FOLDER}/ and nobody has read it. Clearing the run log deletes it, with its prompt. If it is still wanted, read it first.`;

/**
 * Take it out of the folder with the run log. "unread": an answer to it lies there that nobody has read, so nothing was removed (`discard`: it goes
 * too). While a command runs with a prompt about a call its files stay, because that run removes them itself. ModelError when a file cannot be removed.
 */
export function dropWaitingCall(projectDir: string, discard: boolean): "unread" | "done" {
  if (callRuns(projectDir)) return "done";
  try {
    return clearCallHandoff(projectDir, !discard) === "unread" ? "unread" : "done";
  } catch (e) {
    if (e instanceof BmoError) return "done"; // no plain folder: dp wrote nothing there
    throw new ModelError(`dP could not remove BMO's prompt about a call from ${BMO_HANDOFF_FOLDER}/ (${e instanceof Error ? e.message : String(e)}), so the run log was not cleared either.`);
  }
}

/**
 * The same for the projects of a `dp serve` that starts or stops: whatever a server before it, or this one, left there. Called by that command
 * alone and never by building an app: a static export and other commands build the same app beside a running server. Never throws.
 */
export function clearLeftCalls(projectDirs: () => readonly string[]): void {
  const failed = (e: unknown): void => logError(`designPerspectives: a prompt about an observed call could not be removed from ${BMO_HANDOFF_FOLDER}/:`, e);
  try {
    for (const dir of projectDirs()) {
      try {
        clearCallHandoff(dir);
      } catch (e) {
        if (!(e instanceof BmoError)) failed(e);
      }
    }
  } catch (e) {
    failed(e); // the hub's list of projects cannot be read
  }
}

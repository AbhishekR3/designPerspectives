/**
 * The one way BMO's answer to an import task comes onto the cards of the guided import (COD-17, Wave 15b), for a direct run, for the answer of
 * a person's own agent and for the parts of a conversation: what may not be kept is refused, what is gone or closed is left out, the
 * answer is stored, and its questions go to the checklist. No draft is made.
 */

import type { CodeSource } from "../core/codeFiles.js";
import type { Drafts } from "../core/drafts.js";
import type { Project } from "../core/project.js";
import type { BmoCardsMade, FieldError, ImportFile } from "../shared/types.js";
import type { BmoRunKept } from "./interviewBmo.js";
import type { SentValues } from "./redact.js";

/** Who asked what. The time and the scan are the ones of now. */
export interface KeepRun extends Omit<BmoRunKept, "at" | "scan" | "file"> {
  level?: string;
  container?: string;
}

/** `sent`: what the run let through as it is; `{ values: [], complete: true }` for an answer dp sent nothing for. */
export function keepForCards(_env: { project: Project; drafts: Drafts; disk: CodeSource }, _run: KeepRun, _file: ImportFile, _warnings: FieldError[], _sent: SentValues): BmoCardsMade {
  throw new Error("not built yet");
}

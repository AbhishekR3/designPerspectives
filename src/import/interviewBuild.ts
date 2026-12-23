/**
 * Makes the draft of one section of the interview (COD-17): the plan, the import file, then the importer every import goes
 * through. The accepts are written inside `importToDraft`, so a failure at any point leaves no draft behind.
 */

import type { CodeSource } from "../core/codeFiles.js";
import type { Drafts } from "../core/drafts.js";
import { ModelError } from "../core/modelEdits.js";
import type { Project } from "../core/project.js";
import type { InterviewBuildResult } from "../shared/types.js";

/** Not built: the HTTP status and what the answer holds besides `detail` (409: `draftId`, `title`; 422: `errors`, `warnings`). */
export class InterviewBuildRefused extends ModelError {
  constructor(
    message: string,
    readonly status: 409 | 422,
    readonly body: Readonly<Record<string, unknown>> = {},
  ) {
    super(message);
    this.name = "InterviewBuildRefused";
  }
}

export interface InterviewBuildOptions {
  section: string;
  /** Who builds: `by` of every accepted item (signed-in name, else the git name). */
  by: string | null;
  /** The draft's author (the signed-in name; left out: the Drafts' author). */
  author?: string | null;
  /** ISO time. */
  now: string;
}

/** Refused while the section's last draft is open; a discarded or an applied one counts as none (`InterviewFile.drafts`). */
export function buildInterviewDraft(_project: Project, _drafts: Drafts, _code: CodeSource, _o: InterviewBuildOptions): InterviewBuildResult {
  throw new Error("not built yet");
}

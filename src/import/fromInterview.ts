/**
 * From the answers of one section to an import file (COD-17). Pure: the same answers give the same file, byte for byte. It only
 * writes what an answered card proposes (`InterviewPlan.proposals`) or a person typed; the checks, the draft and the review are
 * the ones every import file goes through.
 */

import type { ImportFile } from "../shared/types.js";
import type { InterviewInputs, InterviewPlan } from "./interview.js";
import type { ReviewSeed } from "./review.js";

export interface InterviewBuild {
  file: ImportFile;
  /** By JSON pointer into `file` (`/objects/0`). */
  seeds: ReadonlyMap<string, ReviewSeed>;
  /** Model ID (or relationship ID) on main to the fields a card answered: the importer may write over these. */
  replace: ReadonlyMap<string, ReadonlySet<string>>;
  /** Card ID to model ID, for interview.json. */
  made: Readonly<Record<string, string>>;
  /** Answers that are not in the file. */
  held: { card: string; why: string }[];
}

/** `builder`: who builds. `section`: `c1`, `c2` or `c3:<container ID>`. */
export function importFileFrom(_plan: InterviewPlan, _i: InterviewInputs, _section: string, _builder: string | null): InterviewBuild {
  throw new Error("not built yet");
}

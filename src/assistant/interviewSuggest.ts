/**
 * What BMO's kept answers say to the cards of the guided import (COD-17, Wave 15b): a proposal for a field of a card dp has, or a card
 * of its own for what only BMO found. Pure: the same input gives the same output, and nothing here approves anything.
 */

import type { InterviewBmo } from "../shared/types.js";
import type { Workspace } from "../core/workspace.js";
import type { BmoFound, InterviewInputs, InterviewPlan } from "../import/interview.js";
import type { BmoKept } from "./interviewBmo.js";

export interface SuggestInput {
  /** The plan with nothing of BMO in it. */
  base: InterviewPlan;
  inputs: InterviewInputs;
  kept: BmoKept;
  workspace: Workspace;
  /** sha1 of the bytes of evidence.json now (`BmoRunKept.scan`). */
  scan: string;
}

export interface Suggested {
  bmo: InterviewBmo;
  /** By section ID: what BMO found, dp did not, and nobody has answered yet (`InterviewInputs.bmo`). */
  found: Record<string, BmoFound[]>;
}

export function suggest(_i: SuggestInput): Suggested {
  throw new Error("not built yet");
}

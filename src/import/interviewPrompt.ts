/**
 * What of the guided import goes into BMO's prompt for a level (COD-17, Wave 15b): the answers of the section, and the general context with the
 * files it names. Pure, plain data: it is stored beside a written handoff, so that the prompt can be built again as it was sent.
 */

import type { FeedbackNote } from "../assistant/tasks.js";
import type { LoadedInterview } from "./importStatus.js";

export interface InterviewForPrompt {
  /** The answers, one note for each card, in the order of the cards. */
  notes: FeedbackNote[];
  /** How many more answers there are than fit. */
  more: number;
  /** General context, the wider first. `head`: dp's own words for what it is about. */
  contexts: { head: string; text: string }[];
  /** Files of the code folder that a person named. */
  files: { code: string }[];
  /** Files on a person's computer: only the name is ever told. */
  local: { path: string; name: string }[];
  /** Why the answers cannot be read, or null. */
  problem: string | null;
}

/** `section`: `c1`, `c2` or `c3:<container ID>`. */
export function interviewForPrompt(_l: LoadedInterview, _section: string): InterviewForPrompt {
  throw new Error("not built yet");
}

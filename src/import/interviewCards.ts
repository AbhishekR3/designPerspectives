/**
 * The cards of one section of the interview, from interviewFamilies.ts and interviewBank.ts (COD-17). Pure. It makes each card
 * with its fields, prefills, options and proposal; interview.ts adds the state, the pages, the floor and the counts.
 */

import type { InterviewCard } from "../shared/types.js";
import type { CardProposal, InterviewInputs, OwnSystem } from "./interview.js";

export interface PlannedCard {
  card: Omit<InterviewCard, "of" | "state" | "note" | "answer" | "modelId">;
  /** null: no answer to it writes to a draft. */
  proposal: CardProposal | null;
  /** Sorted IDs of what the card lists: what a stored decision has to cover (families compared by `items`), and the services of a `c2:shared` card. Part of `of`. */
  items?: string[];
  /** The candidate or thing on main: the card is `inModel`. */
  modelId?: string;
}

/**
 * Which answers of the section count:
 * - `stored`: the ones in interview.json; this is what the page shows.
 * - `none`: as if nobody had answered anything in the section; the floor is decided on these.
 * - `widest`: as `none`, but every `c2:shared` card is taken as "each" and every `c3:layers` card as "apart"; whether a group is
 *   one page of rows is decided on these, so a page never changes its shape while a person answers.
 */
export type AnswersUsed = "stored" | "none" | "widest";

/** The cards of a section, in order, follow-ups right after their parent, without the standing questions. */
export function sectionCards(_section: string, _i: InterviewInputs, _own: OwnSystem, _answers: AnswersUsed): PlannedCard[] {
  throw new Error("not built yet");
}

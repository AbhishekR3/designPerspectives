/**
 * The review of an import draft in words (COD-02, COD-17), pure: what a person accepted although dp could not check it, and who
 * said so. An answer of the guided import is accepted when the draft is made, so the review has to say plainly what that means.
 */

import type { ReviewItem } from "../../../src/shared/types.js";

/** Accepted by a person, and nothing dp could check backs it. */
export const acceptedUnchecked = (item: Pick<ReviewItem, "decision" | "level">): boolean => item.decision === "accepted" && item.level === "unverified";

/** `me`: the signed-in person, or null without sign-in (then every person is "you"). */
export function acceptedText(by: string | undefined, me: string | null): string {
  const who = by && me !== null && by !== me ? by : "You";
  return `${who} accepted this; dp could not check it`;
}

const listed = (names: readonly string[]): string => (names.length < 3 ? names.join(" and ") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`);

/** Who gave the answers the item comes from, where that is someone else than who made the draft. Null: nothing to add. */
export const answeredText = (item: Pick<ReviewItem, "answeredBy">): string | null => (item.answeredBy?.length ? `Answered by ${listed(item.answeredBy)} in the guided import.` : null);

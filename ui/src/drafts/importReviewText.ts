/**
 * The review of an import draft in words (COD-02, COD-17), pure: what a person accepted although dp could not check it, and who
 * said so. An answer of the guided import is accepted when the draft is made, so the review has to say plainly what that means.
 */

import type { ChangeSet, Decision, ReviewItem, ReviewState } from "../../../src/shared/types.js";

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

/** Beside a note to BMO: `importFeedback` (src/assistant/importTasks.ts) reads it from the review, which goes when the draft does. */
export const NOTE_KEPT = "Kept with this draft: BMO gets it with the next import prompt, so write that prompt before you apply or discard the draft.";

/**
 * The items that change nothing in the draft any more (rejected, undone, or deleted by hand): dp refuses to accept them. Told from what
 * the draft changes against its base, by the same rule as `liveItems` in src/import/review.ts. `decisions`: the draft's own.
 */
export function goneItems(
  items: ReviewState["items"],
  changes: Pick<ChangeSet, "elements" | "relationships" | "flows" | "decisions">,
  decisions: readonly Pick<Decision, "id" | "title" | "file">[],
): Set<string> {
  const changed = new Set([...changes.elements.map((c) => `object:${c.id}`), ...changes.relationships.map((c) => `relationship:${c.id}`), ...changes.flows.map((c) => `flow:${c.id}`)]);
  // A decision's item is named by its file, a change by number and title.
  const names = new Set(changes.decisions.filter((c) => c.change !== "removed").map((c) => c.name));
  for (const d of decisions) if (names.has(`${d.id} ${d.title}`)) changed.add(`decision:${d.file.replace(/^\d{4}-/, "").replace(/\.md$/, "")}`);
  return new Set(Object.keys(items).filter((k) => !changed.has(k)));
}

/** What stands with such an item in place of Accept. */
export const goneText = (mayEdit: boolean): string => `Not in the draft any more.${mayEdit ? " Undo in the draft, or import again, to bring it back." : ""}`;

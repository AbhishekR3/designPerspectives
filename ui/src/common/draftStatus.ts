/**
 * Status in a draft (DRF-08): what will happen to an element when the draft is applied, in words, and what the page offers for one that is
 * marked Deprecated. Nothing of this is in the model, and there is no status outside a draft. Pure: no React, no DOM.
 */
import type { ApplyFollowUp, ApplyFollowUpResult, AppState, DeprecatedMark, DiagramNode, FollowUpKind } from "../../../src/shared/types.js";
import { onlyOffDiagram } from "../drafts/ghostText.js";
import { plural } from "./plural.js";
import { timeAgo } from "./timeAgo.js";

export const DRAFT_STATUSES = ["future", "deprecated", "removed", "live"] as const;
export type DraftStatus = (typeof DRAFT_STATUSES)[number];
/** A box that is Live has no pill. */
export type PillStatus = Exclude<DraftStatus, "live">;

export const STATUS_WORD: Record<DraftStatus, string> = { future: "Future", deprecated: "Deprecated", removed: "Removed", live: "Live" };
/** The title of a pill, and its row in the key. */
export const STATUS_SENTENCE: Record<PillStatus, string> = {
  future: "Future: this draft adds it",
  removed: "Removed: this draft deletes it",
  deprecated: "Deprecated: it stays for now, but is going away",
};
export const STATUS_ICON: Record<PillStatus, string> = { future: "plus", deprecated: "clock", removed: "trash" };

export const inDraft = (state: Pick<AppState, "model">): boolean => state.model.ref.startsWith("draft:");

/** Only against the main model the draft started from does "added" or "gone" say what the draft did: main as it is now may have changed since. */
export const againstStart = (state: Pick<AppState, "compare">): boolean => state.compare?.against === "base";

export const markOf = (state: Pick<AppState, "deprecated">, id: string): DeprecatedMark | undefined => state.deprecated?.find((m) => m.id === id);

/**
 * The status of a box. Null: none to tell (not in a draft, not an element, or a box that only the compared version has, where that version
 * is not the main model the draft started from).
 */
export function statusOf(node: Pick<DiagramNode, "id" | "kind" | "change" | "ghost">, state: Pick<AppState, "model" | "compare" | "elements" | "deprecated">): DraftStatus | null {
  if (!inDraft(state) || node.kind === "stage" || node.kind === "file") return null;
  const gone = !!node.ghost && !onlyOffDiagram(node, state);
  if (gone) return againstStart(state) ? "removed" : null;
  if (againstStart(state) && node.change === "added") return "future";
  return markOf(state, node.id) ? "deprecated" : "live";
}

/** The pill of a box, unless the box says it already: the chip of the Changes overlay says "Added" or "Removed", and the chip of the Status overlay the status. */
export function pillOf(status: DraftStatus | null, overlay: string | null | undefined): PillStatus | null {
  if (!status || status === "live" || overlay === "status") return null;
  return overlay === "changes" && status !== "deprecated" ? null : status;
}

/** Whether to offer the mark on an element. An element that the draft adds cannot have it; where the page cannot tell, the server says. */
export const mayOfferMark = (node: Pick<DiagramNode, "change"> | undefined, state: Pick<AppState, "compare">): boolean => !(againstStart(state) && node?.change === "added");

export const markedBy = (mark: DeprecatedMark, now?: number): string => `Marked ${timeAgo(mark.at, now)}${mark.by ? ` by ${mark.by}` : ""}.`;

// ---- what an apply makes for the marked elements

export type FollowUpChoice = FollowUpKind | "none";
export const FOLLOW_UP_WORD: Record<FollowUpChoice, string> = { checklist: "Checklist item", decision: "Proposed decision", none: "Nothing" };

export const offeredFollowUps = (may: Record<FollowUpKind, boolean> | undefined): FollowUpChoice[] => [
  ...(may?.checklist ? (["checklist"] as const) : []),
  ...(may?.decision ? (["decision"] as const) : []),
  "none",
];

/** What an element gets: what was chosen for it while that is still offered, else the first thing that is (a checklist item before a decision). */
export const followUpFor = (may: Record<FollowUpKind, boolean> | undefined, chosen: FollowUpChoice | undefined): FollowUpChoice => {
  const offered = offeredFollowUps(may);
  return chosen && offered.includes(chosen) ? chosen : offered[0]!;
};

/** The `followUps` of an apply: nothing is sent for an element that gets nothing. */
export const followUpsToSend = (marked: readonly { id: string }[] | undefined, may: Record<FollowUpKind, boolean> | undefined, chosen: ReadonlyMap<string, FollowUpChoice>): ApplyFollowUp[] =>
  (marked ?? []).flatMap(({ id }) => {
    const as = followUpFor(may, chosen.get(id));
    return as === "none" ? [] : [{ id, as }];
  });

/** What the report after an apply says of them: one line for what was made of each kind, and one for each failure. */
export function followUpLines(results: readonly ApplyFollowUpResult[]): string[] {
  const items = results.flatMap((r) => (r.as === "checklist" && "made" in r ? [r.name] : []));
  const decisions = results.flatMap((r) => (r.as === "decision" && "made" in r ? [r] : []));
  return [
    ...(items.length ? [`Added ${plural(items.length, "checklist item")}: ${items.map((n) => `Retire ${n}`).join(", ")}.`] : []),
    ...decisions.map((r) => `Proposed decision ${r.made}: Retire ${r.name}.`),
    ...results.flatMap((r) => ("error" in r ? [`No checklist item "Retire ${r.name}": ${r.error}`] : [])),
  ];
}

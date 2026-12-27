/**
 * The words and rules of BMO's reviews (Wave 11, COD-18) that the server and the page share: what a verdict is called, which
 * verdicts name a problem, what a verdict is as a person's own answer on a row, and where dp and BMO do not agree. Pure: no Node, no DOM.
 */

import { isDesignReviewVerdict, REVIEW_VERDICT_LABEL } from "./types.js";
import type { BmoReviewRow, BmoReviewVerdict, DecisionVerdict, DesignReviewCheck, DesignReviewCheckState, DesignReviewVerdict, Finding } from "./types.js";

const DECISION_VERDICT_LABEL: Record<DecisionVerdict, string> = { holds: "Holds", "possibly-violated": "Possibly violated", "cannot-tell": "Can't tell" };
export const bmoVerdictLabel = (v: BmoReviewVerdict): string => (isDesignReviewVerdict(v) ? REVIEW_VERDICT_LABEL[v] : DECISION_VERDICT_LABEL[v]);

/** Verdicts that say something is wrong: they need a reason with a valid cite. That something is absent has nothing to point at. */
export const namesProblem = (v: BmoReviewVerdict): boolean => v === "present" || v === "possible" || v === "possibly-violated";

/** BMO's verdict as a person's answer on a row, for "Use this answer": the row of a decision names the problem that it is not followed. */
export const asRowVerdict = (v: BmoReviewVerdict): DesignReviewVerdict => (v === "holds" ? "not-found" : v === "possibly-violated" ? "possible" : v);

/** How the row of a decision names the problem, in a review by hand, a task and a comment. */
export const NOT_FOLLOWED = "Not followed: ";

/** How a comment made from a row of an answer starts: its words are BMO's. */
export const BMO_SUGGESTED = "BMO suggested: ";

/** What heads a row of an answer. The text of a decision's row names a problem, which reads the wrong way round beside "Holds". */
export const reviewRowTitle = ({ from, text }: Pick<BmoReviewRow, "from" | "text">): string =>
  from.type === "decision" ? `Decision ${from.id}: ${text.startsWith(NOT_FOLLOWED) ? text.slice(NOT_FOLLOWED.length) : text}` : text.replace(/\.$/, "");

/** The key of a row as a request names it: `list:<key>` or `note:<slug>`; a decision goes by its number alone. */
export const entryKey = (from: Pick<BmoReviewRow["from"], "type" | "id">): string => (from.type === "decision" ? from.id : `${from.type}:${from.id}`);

/** A finding of dp's in words beside BMO's verdict. */
export const dpTitle = (dp: Pick<DesignReviewCheck, "outside">, f: Pick<Finding, "id" | "title">): string => `${f.title}${dp.outside?.includes(f.id) ? " (about something outside this part)" : ""}`;

/** What dp says of the part itself, for `disagreement`: a finding about something outside it that only names what is in it says nothing of the part. */
export function stateOfPart({ state, findings, outside }: Pick<DesignReviewCheck, "state" | "findings" | "outside">): DesignReviewCheckState {
  if (!outside?.length) return state;
  const own = findings.filter((f) => !outside.includes(f.id));
  return own.some((f) => !f.acknowledged) ? "found" : own.length ? "acknowledged" : "none";
}

/** Where dp's own check and BMO's verdict do not agree, as a sentence; null when they do, or when one of them says nothing. */
export function disagreement(dp: DesignReviewCheckState, verdict: BmoReviewVerdict): string | null {
  const says = `BMO says "${bmoVerdictLabel(verdict)}"`;
  if (namesProblem(verdict)) return dp === "clear" ? `dp's own check found nothing here; ${says}.` : null;
  if (verdict === "cannot-tell") return null;
  if (dp === "found") return `dp's own check found something here; ${says}.`;
  return dp === "acknowledged" ? `dp's own check found something here, which is acknowledged; ${says}.` : null;
}

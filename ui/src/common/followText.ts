/**
 * Whether an accepted decision is followed (Wave 11, REC-04), in words: what dp's rules say about it, what BMO is asked about, and
 * the rules its Compliance section names. Pure.
 */

import { complianceRules, complianceRuleText } from "../../../src/shared/compliance.js";
import type { RuleId } from "../../../src/shared/rules.js";
import { BMO_REVIEW_LIMITS, type DesignReviewCheck, type DesignReviewCheckState } from "../../../src/shared/types.js";
import { dpText } from "./reviewText.js";
import { plural } from "./plural.js";

export const VIOLATED = "Possibly violated";
export const NO_RULE = "It names no rule, so dp cannot check it.";

/** An open finding of a rule the decision names. */
export const isViolated = (dp: Pick<DesignReviewCheck, "state"> | undefined): boolean => dp?.state === "found";

const WORDS: Partial<Record<DesignReviewCheckState, string>> = {
  clear: "dp's checks found nothing, which does not prove that the decision is followed.",
  "not-checked": "Not checked: dp could not check everything here.",
  "switched-off": "Not checked: a rule it names is switched off in this project.",
};

export function followedText(dp: DesignReviewCheck): string {
  if (dp.state === "found") {
    const known = dp.findings.filter((f) => f.acknowledged).length;
    return `${VIOLATED}: dp found ${plural(dp.findings.length + dp.more, "finding")}${known ? `, ${known} of them acknowledged` : ""}.`;
  }
  return WORDS[dp.state] ?? dpText(dp);
}

/** What is special about a rule a decision names; null for one the project has on. */
export function namedRuleNote(title: string, state: DesignReviewCheck["rules"][number]["state"]): string | null {
  if (state === "review-only") return `“${title}” is off in this project. It ran for this decision only.`;
  return state === "switched-off" ? `“${title}” is switched off in this project, so it did not run.` : null;
}

/** The text of the Compliance section with a rule added at its end. */
export function withRule(text: string, rule: RuleId): string {
  const before = text.trimEnd();
  return before ? `${before}\n${complianceRuleText(rule)}` : complianceRuleText(rule);
}

export const namedRules = complianceRules;

/** The part of the design BMO looks at for one decision: null when it names nothing that is there, or too much, and the person chooses it. */
export function followScope(affects: readonly string[], kindOf: (id: string) => string | undefined, isLine: (id: string) => boolean): { element: string } | { refs: string[] } | null {
  const there = affects.filter((id) => kindOf(id) !== undefined || isLine(id));
  if (!there.length || there.length > BMO_REVIEW_LIMITS.refs) return null;
  const kind = there.length === 1 ? kindOf(there[0]!) : undefined;
  return kind === "softwareSystem" || kind === "container" || kind === "component" ? { element: there[0]! } : { refs: there };
}

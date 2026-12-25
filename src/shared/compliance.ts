/**
 * Which of dp's rules the Compliance section of a decision names (Wave 11, REC-04). The section is free Markdown, so a rule counts only
 * when it is written so that nothing else can be meant: an ID with a slash as a word of its own (`structure/cycle`, and not a path such
 * as `src/structure/cycle`), an ID of one word (`people`) only as code, between backticks. Pure: no Node, no DOM.
 */

import { isRuleId, RULE_IDS, ruleDef, type RuleId } from "./rules.js";

/** What a decision can name: not the checks of the checklist only, which never give a finding. */
const nameable = (id: string): id is RuleId => isRuleId(id) && !ruleDef(id).checklistOnly;
export const COMPLIANCE_RULES: readonly RuleId[] = RULE_IDS.filter(nameable);

/** Two words with a slash between them that are no part of a longer path, address or file name. */
const SLASHED = /(?<![\w./:-])([a-z0-9-]+\/[a-z0-9-]+)(?![\w/-]|\.\w)/g;
const CODE = /`([^`\n]{1,60})`/g;

/** The rules the text names, each once, in the order of the table of rules. */
export function complianceRules(text: string): RuleId[] {
  const named = new Set<string>();
  for (const [, id] of text.matchAll(SLASHED)) if (id) named.add(id);
  for (const [, id] of text.matchAll(CODE)) if (id) named.add(id.trim());
  return COMPLIANCE_RULES.filter((id) => named.has(id));
}

/** How a rule is written so that dp finds it again; "Add a rule" in the editor puts this in. */
export const complianceRuleText = (rule: RuleId): string => `\`${rule}\` (${ruleDef(rule).title})`;

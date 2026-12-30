/**
 * The pure rules and words of a decision's page (REC-04): the parts it is read and changed in, what a status can become, what somebody else
 * changed meanwhile, and its history.
 */

import {
  DECISION_KIND_INFO,
  DECISION_STATUS_LABEL,
  DECISION_STATUSES,
  type Decision,
  type DecisionAlternative,
  type DecisionCommit,
  type DecisionStatus,
  type DecisionTrigger,
} from "../../../src/shared/types.js";
import { changedFields } from "./historyText.js";
import { impactWords } from "./impactText.js";

/**
 * The parts of a decision, each changed by itself. `what`: after "Change" and "Add" on a button; `add`: on the button of an empty part, in the
 * line that offers all of them.
 */
export const DECISION_PARTS = {
  title: { what: "the title" },
  kind: { what: "the kind" },
  date: { what: "the date" },
  "review-by": { what: "the review date", add: "Review date" },
  "decide-by": { what: "the date to decide by" },
  expires: { what: "the date it expires" },
  "applies-to": { what: "what it applies to" },
  deciders: { what: "who decides", add: "Who decides" },
  tags: { what: "the tags", add: "Tags" },
  about: { what: "what it is about", add: "What it is about" },
  replaces: { what: "what it replaces" },
  context: { what: "the context" },
  decision: { what: "the decision" },
  alternatives: { what: "the alternatives", add: "Alternatives" },
  consequences: { what: "the consequences", add: "Consequences" },
  impacts: { what: "the expected impact", add: "Expected impact" },
  compliance: { what: "the compliance", add: "Compliance" },
  assumptions: { what: "the assumptions", add: "Assumptions" },
  links: { what: "the links", add: "Links" },
  attachments: { what: "the attachments", add: "Attachments" },
  triggers: { what: "when to revisit it", add: "When to revisit it" },
} as const satisfies Record<string, { what: string; add?: string }>;
export type DecisionPartId = keyof typeof DECISION_PARTS;

export const partWhat = (part: DecisionPartId, d: Pick<Decision, "kind">): string => (part === "decision" && d.kind === "deferred" ? "where it stands" : DECISION_PARTS[part].what);

// ------------------------------------------------------------------ status

/** What the status can become, the likely ones first. Nothing while an accepted decision replaces this one: dp keeps it superseded as long as that is so. */
export function nextStatuses(d: Pick<Decision, "status" | "supersededBy">): DecisionStatus[] {
  if (d.supersededBy.length) return [];
  const likely: DecisionStatus[] = d.status === "proposed" ? ["accepted", "rejected"] : [];
  return [...likely, ...DECISION_STATUSES.filter((s) => s !== d.status && !likely.includes(s))];
}

/** The decisions that become superseded when this one is accepted. */
export const willReplace = (d: Pick<Decision, "status" | "supersedes">, all: readonly Pick<Decision, "id" | "status">[]): string[] =>
  d.status === "accepted" ? [] : d.supersedes.filter((id) => all.some((x) => x.id === id && x.status !== "superseded"));

// ------------------------------------------------------------------ before a save

/** Text that looks like a credential. Decision records are committed to git, so they must not hold one. */
const SECRET_TEXT = /\b(pass(word|wd)?|secret|token|api[-_ ]?key|private[-_ ]?key)\b\s*[:=]\s*\S{6,}|\b(sk|pk|ghp|gho|xox[abp]|AKIA)[-_]?[A-Za-z0-9]{12,}|-----BEGIN [A-Z ]*PRIVATE KEY-----/i;
export const looksSecret = (body: unknown): boolean => SECRET_TEXT.test(JSON.stringify(body));
export const SECRET_WARNING = "This text looks like it contains a password or key. Decision records are committed to git: remove it before saving.";

/**
 * Which of the fields that a save sends are other ones now than when the part was opened. Not the attachments: what is sent of them is what was
 * attached and taken off, so it keeps what somebody else did.
 */
export function changedMeanwhile(opened: Decision, now: Decision, sent: object): (keyof Decision)[] {
  const keys = (Object.keys(sent) as (keyof Decision)[]).filter((k) => k !== "attachments").flatMap((k) => (k === "impacts" ? (["impacts", "impactsRaw"] as const) : [k]));
  return keys.filter((k) => JSON.stringify(opened[k] ?? null) !== JSON.stringify(now[k] ?? null));
}

/** What stands in these fields now, a line each, for the question whether to save over it. `name`: an object of the model or an item of the checklist, by its ID. */
export function standsThere(d: Decision, fields: readonly (keyof Decision)[], name: (id: string) => string): string[] {
  const lines = fields.flatMap((k): string[] => {
    if (k === "status") return [DECISION_STATUS_LABEL[d.status]];
    if (k === "kind") return [DECISION_KIND_INFO[d.kind].label];
    if (k === "impactsRaw") return d.impactsRaw === undefined ? [] : [d.impactsRaw];
    if (k === "impacts") return d.impacts.length ? [impactWords(d.impacts)] : [];
    if (k === "alternatives") return d.alternatives.map((a) => [a.name, a.whyNot, ...a.wouldChooseIf, a.notes].filter(Boolean).join("; "));
    if (k === "triggers") return d.triggers.map((t) => `${t.text}${t.met ? " (happened)" : ""}`);
    if (k === "links") return d.links.map((l) => [l.title, l.target].filter(Boolean).join(": "));
    const v = d[k];
    if (Array.isArray(v)) return v.length ? [(v as string[]).map((x) => (k === "affects" || k === "assumptions" ? name(x) : x)).join(", ")] : [];
    return typeof v === "string" && v.trim() ? [v] : [];
  });
  return lines.length ? lines : ["Nothing"];
}

/** Every condition of every alternative as a trigger to watch, but for those that are watched already. */
export function conditionTriggers(alternatives: readonly Pick<DecisionAlternative, "name" | "wouldChooseIf">[], triggers: readonly DecisionTrigger[]): DecisionTrigger[] {
  const have = new Set(triggers.map((t) => t.text));
  return alternatives.flatMap((a) => a.wouldChooseIf.flatMap((c) => (have.has(c) ? [] : (have.add(c), [{ text: c, met: false, alternative: a.name }]))));
}

/** The triggers after alternatives got other names: a trigger names the alternative that it would favour. */
export const renamedIn = (triggers: readonly DecisionTrigger[], names: ReadonlyMap<string, string>): DecisionTrigger[] =>
  triggers.map((t) => (names.has(t.alternative) ? { ...t, alternative: names.get(t.alternative)! } : t));

/** One condition for each line that holds something. */
export const conditionLines = (text: string): string[] =>
  text
    .split("\n")
    .map((x) => x.trim())
    .filter(Boolean);

// ------------------------------------------------------------------ history

/** The commits that show before a person asks for the rest. */
export const COMMITS_FIRST = 5;

/** What a commit did to the decision, in short words: "Accepted", "Context and links changed", "Added as Proposed". */
export function commitWords(c: Pick<DecisionCommit, "status" | "was" | "added" | "fields">): string {
  const status = c.status && DECISION_STATUS_LABEL[c.status];
  const fields = c.fields?.length ? `${changedFields(c.fields)} changed` : "";
  if (c.added) return status ? `Added as ${status}` : "Added";
  if (c.was && status) return fields ? `${status}; ${fields}` : status;
  return fields ? fields[0]!.toUpperCase() + fields.slice(1) : "Changed";
}

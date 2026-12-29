/** The words, the order and the marks of findings (MOD-19), for the page, the overlay, the badge and the bell. Pure. */

import { inTheNumber, isGap, isRuleId, RULE_IDS, ruleDef } from "../../../src/shared/rules.js";
import type { ElementSummary, Finding, FindingSeverity, FindingsResponse, ObjectTarget, Relationship } from "../../../src/shared/types.js";
import { objectNames } from "./objectName.js";

export const SEVERITIES: readonly FindingSeverity[] = ["error", "warning", "info"];

export const SEVERITY_WORD: Record<FindingSeverity, string> = { error: "Problem", warning: "Warning", info: "Suggestion" };
export const SEVERITY_PLURAL: Record<FindingSeverity, string> = { error: "Problems", warning: "Warnings", info: "Suggestions" };

const RANK: Record<FindingSeverity, number> = { info: 1, warning: 2, error: 3 };

/** An answer of the server, or a part of one: the findings in full, and the open ones past the first of a rule by their target only. */
export type Listed = Pick<FindingsResponse, "findings" | "more">;

/**
 * The answer with one finding still whole that it now only names the target of: new findings of the same rule came before it, and
 * the reason being written for it must not go with its row. The numbers stay the same. An answer that has it, or has it no more, stays as it is.
 */
export function withKept(r: Listed, kept: Finding | null): Listed {
  if (!kept || r.findings.some((f) => f.id === kept.id)) return r;
  const target = JSON.stringify(kept.target);
  const of = r.more?.find((m) => m.rule === kept.rule && m.targets.some((t) => JSON.stringify(t) === target));
  if (!of) return r;
  const gone = of.targets.findIndex((t) => JSON.stringify(t) === target);
  const targets = of.targets.filter((_, i) => i !== gone);
  return { findings: [...r.findings, { ...kept, severity: of.severity }], more: r.more!.flatMap((m) => (m !== of ? [m] : targets.length ? [{ ...of, targets }] : [])) };
}

export interface OpenFinding {
  rule: string;
  severity: FindingSeverity;
  target: ObjectTarget;
}

/** Every open finding, also those the answer only names the target of. */
export const openFindings = (r: Listed): OpenFinding[] => [
  ...r.findings.filter((f) => !f.acknowledged),
  ...(r.more ?? []).flatMap((m) => m.targets.map((target) => ({ rule: m.rule, severity: m.severity, target }))),
];

/** The one number of the toolbar badge, the bell and the home page (which counts with `inTheNumber` too). */
export const toLookAt = (r: Listed): number => openFindings(r).filter(inTheNumber).length;

/** The open warnings about an empty field: listed, and not in the number. */
export const emptyFields = (r: Listed): number => openFindings(r).filter((f) => f.severity === "warning" && isGap(f.rule)).length;

/** The rules about an empty field of an element or a line: each is about one field. */
export type FieldRule = "descriptions" | "technology" | "labels" | "c4/line-technology";
export type FieldHint = (rule: FieldRule, id: string) => string | undefined;

/** A finding also says what passes the check. Beside the field it only says what to write. */
const atField = (text: string) => text.replace(/;? "TBD" counts as filled in\.$/, "").replace(/([^.])$/, "$1.");

/**
 * What to write in an empty field, for the panel (MOD-16): the words of the open finding about it. A rule that is off, or a finding
 * that somebody acknowledged, says nothing. Of a finding past the first of its rule the answer names only the target: then the rule's words.
 */
export function fieldHints(r: Listed | null): FieldHint {
  const says = new Map<string, string>();
  for (const f of r?.findings ?? []) if (!f.acknowledged && "id" in f.target && isGap(f.rule)) says.set(`${f.rule} ${f.target.id}`, atField(f.detail));
  for (const m of r?.more ?? []) if (isRuleId(m.rule) && isGap(m.rule)) for (const t of m.targets) if ("id" in t) says.set(`${m.rule} ${t.id}`, atField(ruleDef(m.rule).explain));
  return (rule, id) => says.get(`${rule} ${id}`);
}

/** What is left after a change, read out: also what is not in the number, since the focus may go to one of those. */
export function leftText(r: Listed): string {
  const left = toLookAt(r);
  const others = openFindings(r).length - left;
  const look = `${left === 0 ? "No finding is" : `${left} ${left === 1 ? "finding is" : "findings are"}`} left to look at`;
  return others ? `${look}, ${others} ${others === 1 ? "other is" : "others are"} open.` : `${look}.`;
}

/** More open findings of a rule than this are one block that can be folded. */
export const LOOSE_MAX = 5;

/** The many findings of one rule. */
export interface RuleBlock {
  rule: string;
  findings: Finding[];
  /** How many more there are than `findings` holds. */
  more: number;
  /** All of them. */
  count: number;
  /** Closed until a person opens it: a long list of empty fields says little row by row. */
  closed: boolean;
}

export interface OpenGroup {
  severity: FindingSeverity;
  /** All of them, those in `blocks` and those not listed as well. */
  count: number;
  /** One by one: those of the rules with few of them. */
  findings: Finding[];
  blocks: RuleBlock[];
}

/** Where a rule stands among the others: its place in the table, the empty fields last. */
const orderOf = (rule: string): number => (isGap(rule) ? RULE_IDS.length + 1 : 0) + (isRuleId(rule) ? RULE_IDS.indexOf(rule) : RULE_IDS.length);

/**
 * The findings as the page lists them: the open ones by severity (problems first). In each, the findings of one object together
 * and the project's last, else in the order given; then a block for each rule with more than `LOOSE_MAX`. The acknowledged ones apart.
 */
export function groupFindings(r: Listed): { open: OpenGroup[]; acknowledged: Finding[] } {
  const open = SEVERITIES.map((severity): OpenGroup => {
    const mine = r.findings.filter((f) => f.severity === severity && !f.acknowledged);
    const more = new Map((r.more ?? []).filter((m) => m.severity === severity).map((m) => [m.rule, m.targets.length]));
    const byRule = new Map<string, Finding[]>([...more.keys()].map((rule) => [rule, []]));
    for (const f of mine) {
      const list = byRule.get(f.rule);
      if (list) list.push(f);
      else byRule.set(f.rule, [f]);
    }
    const blocks = [...byRule]
      .map(([rule, findings]): RuleBlock => ({ rule, findings, more: more.get(rule) ?? 0, count: findings.length + (more.get(rule) ?? 0), closed: isGap(rule) }))
      .filter((b) => b.count > LOOSE_MAX || b.more > 0)
      .sort((a, b) => orderOf(a.rule) - orderOf(b.rule));
    const blocked = new Set(blocks.map((b) => b.rule));
    const byTarget = new Map<string, Finding[]>();
    const project: Finding[] = [];
    for (const f of mine) {
      if (blocked.has(f.rule)) continue;
      if (f.target.type === "project") {
        project.push(f);
        continue;
      }
      const key = `${f.target.type}:${f.target.id}`;
      const list = byTarget.get(key);
      if (list) list.push(f);
      else byTarget.set(key, [f]);
    }
    return { severity, count: mine.length + [...more.values()].reduce((n, x) => n + x, 0), findings: [...[...byTarget.values()].flat(), ...project], blocks };
  }).filter((g) => g.count);
  return { open, acknowledged: r.findings.filter((f) => f.acknowledged) };
}

/** "2 warnings, 1 suggestion, 1 acknowledged". */
export function findingsSummary(r: Listed): string {
  const { open, acknowledged } = groupFindings(r);
  const parts = open.map((g) => `${g.count} ${(g.count === 1 ? SEVERITY_WORD : SEVERITY_PLURAL)[g.severity].toLowerCase()}`);
  if (!parts.length) parts.push("Nothing open");
  if (acknowledged.length) parts.push(`${acknowledged.length} acknowledged`);
  return parts.join(", ");
}

export interface FindingMark {
  severity: FindingSeverity;
  /** The highest severity comes only from something inside the element. */
  inside: boolean;
}

/** For the overlay: the highest severity of the open findings about each element or anything inside it. */
export function findingMarks(r: Listed, elements: readonly Pick<ElementSummary, "id" | "parentId">[]): Map<string, FindingMark> {
  const parent = new Map(elements.map((e) => [e.id, e.parentId]));
  const own = new Map<string, FindingSeverity>();
  for (const f of openFindings(r)) {
    if (f.target.type !== "element" || !parent.has(f.target.id)) continue;
    const had = own.get(f.target.id);
    if (!had || RANK[f.severity] > RANK[had]) own.set(f.target.id, f.severity);
  }
  const marks = new Map<string, FindingMark>([...own].map(([id, severity]) => [id, { severity, inside: false }]));
  const below = new Map<string, FindingSeverity>();
  for (const [id, severity] of own) {
    // Up to the first parent already told of something as bad from inside: its parents were told then.
    for (let p = parent.get(id); p; p = parent.get(p)) {
      const had = below.get(p);
      if (had && RANK[had] >= RANK[severity]) break;
      below.set(p, severity);
      const mine = own.get(p);
      if (!mine || RANK[severity] > RANK[mine]) marks.set(p, { severity, inside: true });
    }
  }
  return marks;
}

export interface NamedModel {
  elements: readonly ElementSummary[];
  relationships: readonly Relationship[];
  diagrams: readonly { key: string; title: string }[];
  flows: readonly { key: string; title: string }[];
}

export interface TargetNames {
  /** The words for what a finding is about; the ID when this version of the model does not have it. */
  target(target: ObjectTarget): string;
  /** An element's name, or null when this version of the model does not have it. */
  element(id: string): string | null;
  /** What a click can show of a target: an object on its diagram, a diagram, or nothing. */
  shows(target: ObjectTarget): "object" | "diagram" | null;
}

/** The names of a list's targets: the model is gone through once, here, and not for each row. */
export function targetNames(model: NamedModel): TargetNames {
  const elements = new Map(model.elements.map((e) => [e.id, e.name]));
  const sources = new Map(model.relationships.map((r) => [r.id, r.sourceId]));
  const views = new Map([...model.flows, ...model.diagrams].map((d) => [d.key, d.title]));
  const object = objectNames(model);
  return {
    target: (t) => (t.type === "project" ? "The project" : ((t.type === "diagram" ? views.get(t.id) : object(t.id)) ?? t.id)),
    element: (id) => elements.get(id) ?? null,
    shows: (t) => {
      if (t.type === "element") return elements.has(t.id) ? "object" : null;
      if (t.type === "relationship") return elements.has(sources.get(t.id) ?? "") ? "object" : null;
      return t.type === "diagram" && views.has(t.id) ? "diagram" : null;
    },
  };
}

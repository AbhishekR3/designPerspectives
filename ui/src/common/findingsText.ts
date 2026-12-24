/** The words, the order and the marks of findings (MOD-19), for the page, the overlay, the badge and the bell. Pure. */

import type { ElementSummary, Finding, FindingSeverity, ObjectTarget, Relationship } from "../../../src/shared/types.js";
import { objectName } from "./objectName.js";

export const SEVERITIES: readonly FindingSeverity[] = ["error", "warning", "info"];

export const SEVERITY_WORD: Record<FindingSeverity, string> = { error: "Problem", warning: "Warning", info: "Suggestion" };
export const SEVERITY_PLURAL: Record<FindingSeverity, string> = { error: "Problems", warning: "Warnings", info: "Suggestions" };
/** The --danger, --amber and --link tokens as values: a box mixes its overlay colour into its fill, which needs one. */
export const SEVERITY_COLOR: Record<FindingSeverity, string> = { error: "#f87171", warning: "#f59e0b", info: "#7cc4fa" };

const RANK: Record<FindingSeverity, number> = { info: 1, warning: 2, error: 3 };

/** The one number of the toolbar badge, the bell and the home page: warnings nobody acknowledged. */
export const toLookAt = (findings: readonly Finding[]): number => findings.filter((f) => f.severity === "warning" && !f.acknowledged).length;

/**
 * The findings as the page lists them: the open ones by severity (problems first), the findings of one object together and
 * the project's last, else in the order given; the acknowledged ones apart.
 */
export function groupFindings(findings: readonly Finding[]): { open: { severity: FindingSeverity; findings: Finding[] }[]; acknowledged: Finding[] } {
  const open = SEVERITIES.map((severity) => {
    const byTarget = new Map<string, Finding[]>();
    const project: Finding[] = [];
    for (const f of findings) {
      if (f.severity !== severity || f.acknowledged) continue;
      if (f.target.type === "project") {
        project.push(f);
        continue;
      }
      const key = `${f.target.type}:${f.target.id}`;
      const list = byTarget.get(key);
      if (list) list.push(f);
      else byTarget.set(key, [f]);
    }
    return { severity, findings: [...[...byTarget.values()].flat(), ...project] };
  }).filter((g) => g.findings.length);
  return { open, acknowledged: findings.filter((f) => f.acknowledged) };
}

/** "2 warnings, 1 suggestion, 1 acknowledged". */
export function findingsSummary(findings: readonly Finding[]): string {
  const { open, acknowledged } = groupFindings(findings);
  const parts = open.map((g) => `${g.findings.length} ${(g.findings.length === 1 ? SEVERITY_WORD : SEVERITY_PLURAL)[g.severity].toLowerCase()}`);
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
export function findingMarks(findings: readonly Finding[], elements: readonly Pick<ElementSummary, "id" | "parentId">[]): Map<string, FindingMark> {
  const parent = new Map(elements.map((e) => [e.id, e.parentId]));
  const own = new Map<string, FindingSeverity>();
  for (const f of findings) {
    if (f.acknowledged || f.target.type !== "element" || !parent.has(f.target.id)) continue;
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

/** The title of a diagram or a flow (the two lists of the app state), or undefined when this version has none with that key. */
export const viewTitle = (key: string, model: Pick<NamedModel, "diagrams" | "flows">): string | undefined => [...model.diagrams, ...model.flows].find((d) => d.key === key)?.title;

/** The words for what a finding is about; the ID when this version of the model does not have it. */
export function targetName(target: ObjectTarget, model: NamedModel): string {
  if (target.type === "project") return "The project";
  if (target.type === "diagram") return viewTitle(target.id, model) ?? target.id;
  return objectName(model, target.id) ?? target.id;
}

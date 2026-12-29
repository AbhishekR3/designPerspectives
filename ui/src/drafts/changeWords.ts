/** How a list of changes names its groups, what kind of object each change is about, and the steps of a flow before and after: for the change list and for what an agent changed. */
import { compareSteps } from "../../../src/shared/variants.js";
import { DECISION_KIND_INFO, KIND_LABEL, type ChangeSet, type DecisionKind, type FlowStep, type ObjectChange } from "../types.js";

/** The groups of a change set, in the order they are listed. */
export const CHANGE_GROUPS = ["elements", "relationships", "flows", "decisions", "stickies", "acks", "marks", "settings"] as const satisfies readonly (keyof ChangeSet)[];
export type ChangeGroup = (typeof CHANGE_GROUPS)[number];

export const GROUP_LABEL: Readonly<Record<ChangeGroup, string>> = {
  elements: "Elements",
  relationships: "Relationships",
  flows: "Flows",
  decisions: "Decisions",
  stickies: "Sticky notes",
  acks: "Acknowledgements",
  marks: "Contracts marked as checked",
  settings: "Settings",
};

export function kindLabel(c: Pick<ObjectChange, "type" | "kind">): string {
  if (c.type === "element") return KIND_LABEL[c.kind as keyof typeof KIND_LABEL] ?? c.kind;
  if (c.type === "relationship") return "Relationship";
  if (c.type === "flow") return "Flow";
  if (c.type === "decision") return `${DECISION_KIND_INFO[c.kind as DecisionKind]?.label ?? c.kind} decision`;
  if (c.type === "sticky") return "Sticky note";
  if (c.type === "acknowledgement") return "Acknowledgement";
  if (c.type === "mark") return "Contract check";
  return "Setting";
}

const stepsOf = (v: unknown): FlowStep[] => (Array.isArray(v) ? (v as FlowStep[]) : []);
const stepLine = (s: FlowStep, i: number): string => `${i + 1}. ${s.description || s.relationshipId}`;
/** All that a step says: the place it has in the flow is not part of it. */
const said = ({ order: _place, ...s }: FlowStep): string => JSON.stringify(s);

/** The steps of a flow in words, a line each: only those that one side does not have, or has in other words. */
export function stepsChangeText(before: unknown, after: unknown): { before: string; after: string } {
  const [a, b] = [stepsOf(before), stepsOf(after)];
  const { onlyA, onlyB, matched } = compareSteps(a, b);
  const other = matched.filter(([i, j]) => said(a[i]!) !== said(b[j]!));
  const lines = (steps: FlowStep[], at: number[]) =>
    [...new Set(at)]
      .sort((x, y) => x - y)
      .map((i) => stepLine(steps[i]!, i))
      .join("\n") || "—";
  return { before: lines(a, [...onlyA, ...other.map(([i]) => i)]), after: lines(b, [...onlyB, ...other.map(([, j]) => j)]) };
}

/**
 * A diagram or a flow by its key, for where it is named without being on screen: a pin, one that was opened last, a result of the search.
 * Pure. `core/pins.ts` (`diagramNamed`) is the same question on the server: every software system, container and line has its diagrams,
 * also the ones that the list of diagrams leaves out because nothing is in them, and a code diagram is one of the list or none.
 */

import type { AppState, DiagramLevel } from "../../../src/shared/types.js";

export interface NamedDiagram {
  key: string;
  title: string;
  level: DiagramLevel;
  /** "C2"; empty for a flow. */
  c4: string;
  /** Where it is: what its subject is inside, or where a flow starts. */
  where: string;
}

type Names = Pick<AppState, "elements" | "relationships" | "diagrams" | "flows">;

/** The top of the model: what a person or a software system is on. */
export const TOP = "System landscape";

/** What an element is inside, from the outside in: "Internet Banking System › API Application". One that is in nothing is on the landscape. */
export function pathNames(elements: Names["elements"]): (id: string) => string {
  const byId = new Map(elements.map((e) => [e.id, e]));
  return (id) => {
    const seen = new Set([id]);
    const names: string[] = [];
    for (let at = byId.get(id)?.parentId; at && !seen.has(at) && byId.has(at); at = byId.get(at)!.parentId) {
      seen.add(at);
      names.unshift(byId.get(at)!.name);
    }
    return names.join(" › ") || TOP;
  };
}

/** Whether the diagram on screen can be pinned: a code diagram stays there when the last code of its part is taken out, and is none any more then. */
export const canBePinned = (state: Pick<AppState, "diagrams">, d: { key: string; level: DiagramLevel }): boolean => d.level !== "code" || state.diagrams.some((x) => x.key === d.key);

/** The diagrams that need not be in the list: what their key starts with, whose they are, and how `titleFor` (core/diagrams.ts) ends their title. */
const UNLISTED: readonly { prefix: string; level: DiagramLevel; c4: string; of: string; ends: string }[] = [
  { prefix: "context-", level: "context", c4: "C1", of: "softwareSystem", ends: "context" },
  { prefix: "containers-", level: "container", c4: "C2", of: "softwareSystem", ends: "containers" },
  { prefix: "components-", level: "component", c4: "C3", of: "container", ends: "components" },
  { prefix: "connector-", level: "connector", c4: "C3", of: "line", ends: "connector detail" },
];

/** Built once for a state; null for a key that this version has no diagram for. */
export function diagramNames({ elements, relationships, diagrams, flows }: Names): (key: string) => NamedDiagram | null {
  const byId = new Map(elements.map((e) => [e.id, e]));
  const lines = new Map(relationships.map((r) => [r.id, r]));
  const listed = new Map(diagrams.map((d) => [d.key, d]));
  const byKey = new Map(flows.map((f) => [f.key, f]));
  const pathOf = pathNames(elements);
  const whereOf = (scope: string | null): string => {
    if (!scope) return "The whole model";
    return pathOf(lines.get(scope)?.sourceId ?? scope);
  };
  return (key) => {
    const d = listed.get(key);
    if (d) return { key, title: d.title, level: d.level, c4: d.c4, where: whereOf(d.scope) };
    const kind = UNLISTED.find((u) => key.startsWith(u.prefix));
    const scope = kind ? key.slice(kind.prefix.length) : "";
    const line = kind?.of === "line" ? lines.get(scope) : undefined;
    const name = line ? [line.sourceId, line.destinationId].map((id) => byId.get(id)?.name ?? id).join(" → ") : byId.get(scope)?.kind === kind?.of ? byId.get(scope)?.name : undefined;
    if (kind && name !== undefined) return { key, title: `${name} \u2014 ${kind.ends}`, level: kind.level, c4: kind.c4, where: whereOf(scope) };
    const flow = byKey.get(key);
    if (!flow) return null;
    const first = flow.steps[0];
    const r = first && lines.get(first.relationshipId);
    const start = r && byId.get(first.response ? r.destinationId : r.sourceId)?.name;
    return { key, title: flow.title, level: "flow", c4: "", where: start ? `Starts at ${start}` : "No steps to show" };
  };
}

/** The icon that stands for a diagram that has no picture. */
export const LEVEL_ICON: Readonly<Record<DiagramLevel, string>> = {
  landscape: "layers",
  context: "system",
  container: "container",
  component: "component",
  code: "code",
  connector: "stage",
  flow: "flows",
};

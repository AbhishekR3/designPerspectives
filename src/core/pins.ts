/**
 * The pinned diagrams of a version (HUB-03), as the page and the home page list them. What is stored is a list of keys in
 * `designperspectives.json` (`readPins` in designPerspectivesFile.ts); `setPinned` in modelEdits.ts is the edit, and a pin goes with its
 * diagram (`prune` in diagrams.ts).
 *
 * All of it works on a version as somebody sees it, so for a role with a "Cannot see" list a hidden diagram is one that is not there.
 */

import { readPins, type Sidecar } from "./designPerspectivesFile.js";
import { diagramList, parseKey, titleOf, validRef, type DrawnFrom } from "./diagrams.js";
import { flowTitle } from "./flows.js";
import { buildIndex, storedCodePaths, type Index } from "./modelEdits.js";
import type { Workspace } from "./workspace.js";
import type { DiagramInfo, DiagramLevel } from "../shared/types.js";

/** A diagram or a flow, by its key and its title. */
export interface NamedDiagram {
  key: string;
  title: string;
  level: DiagramLevel;
}

/**
 * The diagram or flow with this key that can be pinned, or listed as one that was opened; null when there is none. As in the list of
 * diagrams, there is a code diagram only of what names some code: so it is the same for a person who may not see that code as when there is none.
 */
export function diagramNamed(ws: Workspace, idx: Index, key: string): NamedDiagram | null {
  const r = parseKey(key);
  if (r && validRef(idx, r)) {
    if (r.level === "code" && !storedCodePaths(idx.elements.get(r.scope ?? "") ?? idx.relationships.get(r.scope ?? "")).length) return null;
    return { key, title: titleOf(idx, r), level: r.level };
  }
  const flow = ws.views.dynamicViews.find((v) => v.key === key);
  return flow ? { key, title: flowTitle(flow), level: "flow" } : null;
}

/**
 * The pinned diagrams in the order of the list of diagrams (`diagramList`), then those that it does not list, by their keys, then the flows in their order.
 * `listed` and `from`: for who has them already.
 */
export function pinnedDiagrams(ws: Workspace, sc: Pick<Sidecar, "pinned">, listed?: readonly DiagramInfo[], from?: DrawnFrom): NamedDiagram[] {
  const { keys } = readPins(sc);
  if (!keys.length) return [];
  const idx = from?.idx ?? buildIndex(ws);
  const diagrams = new Map((listed ?? diagramList(ws, from)).map((d, i) => [d.key, i]));
  const flows = new Map(ws.views.dynamicViews.map((v, i) => [v.key, i]));
  const place = ({ key, level }: NamedDiagram): number => (level === "flow" ? diagrams.size + 1 + (flows.get(key) ?? 0) : (diagrams.get(key) ?? diagrams.size));
  return keys.flatMap((key) => diagramNamed(ws, idx, key) ?? []).sort((a, b) => place(a) - place(b));
}

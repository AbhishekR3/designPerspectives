// What a list of findings needs to name its targets and to go to them, from the model on screen (the Findings and the Rules page).

import { useMemo } from "react";
import { targetNames } from "../common/findingsText";
import type { AppState, ObjectTarget } from "../types";

export interface FindingTargets {
  targetName(target: ObjectTarget): string;
  elementName(id: string): string | null;
  reveal(target: ObjectTarget): (() => void) | null;
}

/** `onReveal` shows an element, or the line of a relationship, on its diagram. */
export function useFindingTargets(state: AppState, onReveal: (id: string) => void, onOpenDiagram: (key: string) => void): FindingTargets {
  const { elements, relationships, diagrams, flows } = state;
  const names = useMemo(() => targetNames({ elements, relationships, diagrams, flows }), [elements, relationships, diagrams, flows]);
  return {
    targetName: names.target,
    elementName: names.element,
    reveal: (t) => {
      const kind = names.shows(t);
      if (!kind || t.type === "project") return null;
      return kind === "diagram" ? () => onOpenDiagram(t.id) : () => onReveal(t.id);
    },
  };
}

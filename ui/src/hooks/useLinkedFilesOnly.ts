/**
 * "Only files on a line to another element" on an element's code diagram (Wave 5b, COD-05), remembered in this browser per
 * project, person and diagram. It hides boxes on screen only (`decorate`): no box moves and nothing of the model changes.
 */

import { useCallback, useMemo, useState } from "react";
import { linkedFiles } from "../canvas/linkedFiles";
import { isExport } from "../exportMode";
import { linkedFilesKey, storage } from "../preferences";
import type { AppState, Diagram } from "../types";

const NONE: ReadonlySet<string> = new Set();

export interface LinkedFilesOnly {
  /** The box is offered: an element's code diagram with file boxes, not in a static export. */
  offered: boolean;
  files: number;
  linked: number;
  /** Ticked, and at least one file is on such a line (else it would hide every file). */
  on: boolean;
  /** The file boxes hidden now. */
  hidden: ReadonlySet<string>;
  set(on: boolean): void;
}

export function useLinkedFilesOnly(state: AppState | null, diagram: Diagram | null): LinkedFilesOnly {
  // Storage holds the choice; this only makes a change show.
  const [, setChanges] = useState(0);
  const eligible = !!state && diagram?.level === "code" && !isExport() && !state.relationships.some((r) => r.id === diagram.scope);
  const counts = useMemo(() => (eligible && diagram ? linkedFiles(diagram) : null), [eligible, diagram]);
  const offered = !!counts && counts.files > 0;
  const key = offered && state && diagram ? linkedFilesKey(state.root, state.me?.name, diagram.key) : null;
  const on = !!key && !!counts && counts.linked > 0 && storage.get(key) === "1";
  const set = useCallback(
    (next: boolean) => {
      if (!key) return;
      if (next) storage.set(key, "1");
      else storage.remove(key);
      setChanges((n) => n + 1);
    },
    [key],
  );
  return { offered, files: counts?.files ?? 0, linked: counts?.linked ?? 0, on, hidden: on ? counts!.unlinked : NONE, set };
}

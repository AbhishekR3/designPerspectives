// The list of reference notes for a page that links to them: the Rules page and the Findings page. Asked when that page opens,
// and never by the app itself. The notes are kept beside the model (REC-06), so the version shown does not matter.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "../api";
import { notesOfRule } from "../common/rulesText";
import { errorMessage, notify } from "../common/notify";
import { inSnapshot, isExport } from "../exportMode";
import type { ReferenceListResponse, ReferenceSummary } from "../types";

export interface ReferenceNotes {
  /** null until it is known; it stays null when it could not be loaded, and in a static export that holds no notes. */
  list: ReferenceListResponse | null;
  /** The notes about a rule, looked for once per rule. */
  of(rule: string): readonly ReferenceSummary[];
  /** Add the starter entries that are not here yet: whether it worked. */
  addStarters(): Promise<boolean>;
}

export function useReferenceNotes(): ReferenceNotes {
  const [list, setList] = useState<ReferenceListResponse | null>(null);
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    // A page without its links to notes still says everything else, so a failure is not an error of the page.
    if (!isExport() || inSnapshot("/reference"))
      api.reference().then(
        (l) => live.current && setList(l),
        () => undefined,
      );
    return () => {
      live.current = false;
    };
  }, []);
  const of = useMemo(() => {
    const found = new Map<string, readonly ReferenceSummary[]>();
    return (rule: string) => {
      let notes = found.get(rule);
      if (!notes) found.set(rule, (notes = notesOfRule(list?.entries ?? [], rule)));
      return notes;
    };
  }, [list]);
  const addStarters = useCallback(async () => {
    try {
      const after = await api.addReferenceStarters();
      if (live.current) setList(after);
      return true;
    } catch (e) {
      notify.error(errorMessage(e));
      return false;
    }
  }, []);
  return { list, of, addStarters };
}

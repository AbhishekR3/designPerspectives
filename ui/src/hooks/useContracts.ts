// The contracts of the version shown (Wave 13), for the relationship panel, the badges of the diagram and the Findings list.
// One instance, in App. The server computes them at each request (see `useVersionAnswer`); they are asked only while the model
// has a contract and something shows it, and again when the window gets the focus or a list of findings is fetched, since a
// contract file can change with no change of the model. A static export holds no answer and nothing is asked there.

import { useCallback, useEffect, useState } from "react";
import { api } from "../api";
import { isExport } from "../exportMode";
import { dialogOpen, typingNow } from "../panels/formParts";
import type { AppState, ContractsResponse } from "../types";
import { useVersionAnswer } from "./useVersionAnswer";

export interface ContractsApi {
  /** False in a static export: only the stored references are shown, with no state. */
  shown: boolean;
  data: ContractsResponse | null;
  error: string | null;
  /** This person may mark as checked in the version shown (a change of the model). */
  can: boolean;
  reload(): void;
  /** The answer of a mark: shown at once, until the list is asked again. */
  put(data: ContractsResponse): void;
}

/** `listed`: the findings that a page shows now (null: none does), so that the two agree. */
export function useContracts(state: AppState | null, watching: boolean, opening: boolean, listed: unknown): ContractsApi {
  const shown = !isExport();
  const any = !!state?.relationships.some((r) => r.contracts.length > 0);
  const wanted = shown && any && watching;
  const answer = useVersionAnswer(state, "/contracts", api.contracts, wanted, opening);
  const { data, reload } = answer;
  const [marked, setMarked] = useState<{ instead: ContractsResponse | null; data: ContractsResponse } | null>(null);
  useEffect(() => {
    if (wanted && listed) reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only a list fetched anew
  }, [listed]);
  useEffect(() => {
    if (!wanted) return;
    // Not while someone is typing or a dialog is open.
    const onFocus = () => !typingNow() && !dialogOpen() && reload();
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [wanted, reload]);
  return {
    shown,
    data: !shown || !any ? null : marked && marked.instead === data ? marked.data : data,
    error: shown && any ? answer.error : null,
    can: !!state && !state.readOnly && shown,
    reload,
    put: useCallback((next: ContractsResponse) => setMarked({ instead: data, data: next }), [data]),
  };
}

// The findings of the version shown (MOD-19), for the page, the overlay, the toolbar badge and the bell. One instance, in App.
// They are computed by the server at each request, so they are asked again when the model or its version changes, when the
// page or the overlay is opened and, while one of them is open, when the window regains focus (code files may have changed).

import { useCallback, useEffect, useRef, useState } from "react";
import { api, requestedModel } from "../api";
import { inSnapshot, isExport } from "../exportMode";
import { errorMessage } from "../common/notify";
import { dialogOpen, typingNow } from "../panels/formParts";
import type { RulesSettings } from "../../../src/shared/rules";
import type { AppState, FindingsResponse } from "../types";

export interface FindingsApi {
  /** False in a static export that holds no findings: then nothing about them is shown, and nothing is asked. */
  shown: boolean;
  /** The findings of the version on screen; null until they are known. */
  data: FindingsResponse | null;
  /** The rules settings as they were when `data` was asked for: a rule changed since then is not in it yet. */
  askedWith: RulesSettings | null;
  /** Why the last load failed (what was loaded before stays in `data`). */
  error: string | null;
  loading: boolean;
  /** This person may acknowledge and clear in the version shown (a change of the model). */
  can: boolean;
  reload(): void;
  /** Whether it worked; a failure is shown as that of any other edit. */
  acknowledge(finding: string, reason: string): Promise<boolean>;
  clear(finding: string): Promise<boolean>;
  /** Another edit that answers findings (marking a contract as checked): the findings are read again as part of it. */
  after(edit: () => Promise<unknown>): Promise<boolean>;
}

/** `watching`: the Findings page or the findings overlay is open. `mutate` is that of useModel. */
export function useFindings(state: AppState | null, mutate: (fn: () => Promise<unknown>) => Promise<boolean>, watching: boolean): FindingsApi {
  const shown = !isExport() || inSnapshot("/findings");
  const loaded = !!state && shown;
  // Which version an answer is of: one of another project or version is dropped, and never shown for the one on screen.
  const of = state ? `${state.root}|${state.model.ref}` : "";
  const ofRef = useRef(of);
  ofRef.current = of;
  const shownModel = useRef<string | undefined>(undefined);
  shownModel.current = state?.model.ref;
  // Read before a request goes out, never when its answer comes: a rule can be switched on in between.
  const settings = useRef<RulesSettings | null>(null);
  settings.current = state?.rulesSettings ?? null;
  const [held, setHeld] = useState<{ of: string; data: FindingsResponse; askedWith: RulesSettings | null } | null>(null);
  const [failed, setFailed] = useState<{ of: string; text: string } | null>(null);
  const [loading, setLoading] = useState(false);
  // One request at a time: asked for again meanwhile, it runs once more when this one is done.
  const running = useRef(false);
  const again = useRef(false);
  /** Changes with each answer of an edit: a load that started before it is older than what is shown. */
  const edits = useRef(0);

  const reload = useCallback(() => {
    if (running.current) {
      again.current = true;
      return;
    }
    running.current = true;
    setLoading(true);
    void (async () => {
      do {
        again.current = false;
        const asked = ofRef.current;
        const before = edits.current;
        const askedWith = settings.current;
        // While another version is being opened, requests go to that one already: its answer is not for what is still shown.
        const sent = requestedModel() === shownModel.current;
        const current = () => sent && asked === ofRef.current && before === edits.current;
        try {
          const data = await api.findings();
          if (current()) {
            setHeld({ of: asked, data, askedWith });
            setFailed(null);
          }
        } catch (e) {
          if (current()) setFailed({ of: asked, text: errorMessage(e) });
        }
      } while (again.current);
      running.current = false;
      setLoading(false);
    })();
  }, []);

  const version = state?.version;
  useEffect(() => {
    if (loaded) reload();
  }, [loaded, of, version, reload]);
  // Looked at: ask again, since code files may have changed with no change of the model.
  useEffect(() => {
    if (loaded && watching) reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only the opening of the page or the overlay
  }, [watching]);
  useEffect(() => {
    if (!loaded || !watching) return;
    // Not while someone is typing or a dialog is open: a reason being written must not be disturbed.
    const onFocus = () => !typingNow() && !dialogOpen() && reload();
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [loaded, watching, reload]);

  /** Runs an edit and shows the findings it answers with; null when there are none to show, and then the new version of the model asks for them. */
  const change = useCallback(
    async (fn: () => Promise<FindingsResponse | null>) => {
      const ok = await mutate(async () => {
        const asked = ofRef.current;
        const askedWith = settings.current;
        const data = await fn();
        edits.current++;
        if (data && asked === ofRef.current) setHeld({ of: asked, data, askedWith });
      });
      // A refusal can mean that the finding is gone (the code changed): look again.
      if (!ok) reload();
      return ok;
    },
    [mutate, reload],
  );

  return {
    shown,
    data: held && held.of === of ? held.data : null,
    askedWith: held && held.of === of ? held.askedWith : null,
    error: failed && failed.of === of ? failed.text : null,
    loading,
    can: !!state && !state.readOnly && !isExport(),
    reload,
    acknowledge: useCallback((finding, reason) => change(() => api.findingAcknowledge(finding, reason)), [change]),
    clear: useCallback((finding) => change(() => api.findingClear(finding)), [change]),
    after: useCallback(
      (edit) =>
        change(async () => {
          const model = requestedModel();
          await edit();
          // The edit is made, whatever comes of this: another version may be opening by now, and a request that fails is no refusal of the edit.
          return requestedModel() === model ? api.findings().catch(() => null) : null;
        }),
      [change],
    ),
  };
}

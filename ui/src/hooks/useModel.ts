import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type Dispatch, type RefObject, type SetStateAction } from "react";
import { api, ApiError, madeIn, onComparedMissing, onForbidden, setContext } from "../api";
import { ratingsSent } from "../common/rateOne";
import { stepsSent } from "../common/flowSaves";
import { dialogOpen, typingNow, unsentText, watchDialogs } from "../panels/formParts";
import { inLens, lensOverlay, pickLens, savedLens } from "./useLens";
import { addRecent, lensKey, lostApplyKey, readRecent, recentVersionsKey, storage, type RecentVersion } from "../preferences";
import { isExport } from "../exportMode";
import { errorMessage, errorsSoFar, notify, useErrorSlot, type ErrorAction } from "../common/notify";
import { historyReport, lostApplyText } from "../drafts/undoText";
import { fromHash, hashFor } from "./useNavigation";
import { serverSays } from "../common/serverVersion";
import { mayMove, unsavedAbout, versionKey, watchUnsaved } from "../common/unsavedRegistry";
import { notShown, versionLabel } from "../common/versions";
import type { Filter, OverlaySpec } from "../colourOverlays";
import type { AppState, ChangesResponse, Diagram, Selection, UndoneApply } from "../types";

type Version = { model: string; compare: string | null };
const versionKeyOf = (v: Version) => versionKey(v.model, v.compare);

/** Whether a version is compared with a draft, which anyone may discard or apply meanwhile. */
const comparesDraft = (v: Version): boolean => !!v.compare?.startsWith("draft:");

const PART_IS_GONE =
  "The part you have open was removed meanwhile, by an agent or somebody else. What you typed is still here. A comment can still be posted or saved. Anything else has nothing to be saved to: copy it if you need it, then discard it.";

/** Replace the current history entry's hash (no new entry); nothing if it is already that. */
function replaceHash(h: string): void {
  if (window.location.hash !== h) window.history.replaceState(null, "", h);
}

/** Whether what is selected was in the model and is not in it now. `named`: and whose ID stands in this text, between quotes. */
function selectedIsGone(before: AppState, now: AppState, selection: Selection, named?: string): boolean {
  const has = (s: AppState, id: string) => s.elements.some((e) => e.id === id) || s.relationships.some((r) => r.id === id);
  const ids = !selection ? [] : selection.type === "nodes" ? selection.ids : [selection.id];
  return ids.some((id) => has(before, id) && !has(now, id) && (named === undefined || named.includes(`"${id}"`)));
}

/** A model version that cannot be opened (missing draft or git ref, bad version name, read-only). */
const unopenable = (e: unknown) => e instanceof ApiError && [403, 404, 422].includes(e.status);

/**
 * Server state: the model summary, the diagram on screen, the changes against the compared version,
 * the last error, and the model version every request works on (main, a draft or a git ref; sent as
 * headers by api.ts). All edits go through `mutate`, which reloads afterwards.
 *
 * Responses can arrive out of order, so every refresh takes a ticket (`epoch`) and only the newest
 * one may set state: a new refresh, the start of an edit or undo/redo, and a version switch each take
 * a new ticket, which silently drops whatever older requests return. Diagram requests also take a
 * ticket of their own (`diagSeq`), so only the newest one for the diagram on screen is shown.
 *
 * Once the project view is left (Home, or another project of the hub) nothing reloads any more: the requests would go to
 * no project or to the wrong one. What is still on its way is dropped; an edit that fails is still reported.
 */
export function useModel(p: {
  keyRef: RefObject<string | null>;
  setKey: Dispatch<SetStateAction<string | null>>;
  setSelection: Dispatch<SetStateAction<Selection>>;
  selectionRef: RefObject<Selection>;
  setLensId: Dispatch<SetStateAction<string | null>>;
  overlay: OverlaySpec | null;
  setOverlay: Dispatch<SetStateAction<OverlaySpec | null>>;
  filters: Filter[];
  setFilters: Dispatch<SetStateAction<Filter[]>>;
  /** Show a draft, as a move the person starts: offered after an undo has brought one back. */
  openDraft: RefObject<(id: string) => void>;
}) {
  const { keyRef, setKey, setSelection, selectionRef, setLensId, setOverlay, setFilters } = p;
  const [state, setState] = useState<AppState | null>(null);
  const stateRef = useRef(state);
  stateRef.current = state;
  const overlayRef = useRef(p.overlay);
  overlayRef.current = p.overlay;
  const filtersRef = useRef(p.filters);
  filtersRef.current = p.filters;
  const [diagram, setDiagram] = useState<Diagram | null>(null);
  // The diagram on screen is not in the model any more, and the move to the landscape waits for unsaved work (CAN-11).
  const [gone, setGone] = useState<string | null>(null);
  // Model version shown (main or a draft) and the version it is compared with; sent with every request.
  const [version, setVersion] = useState<Version>(() => {
    const h = fromHash();
    setContext(h.model, h.compare);
    return { model: h.model, compare: h.compare };
  });
  const versionRef = useRef(version);
  versionRef.current = version;
  // Versions opened before in this browser (DRF-04): added only when a switch has loaded, never from the address on the first load.
  const [recent, setRecent] = useState<RecentVersion[]>([]);
  const [changes, setChanges] = useState<ChangesResponse | null>(null);
  const [error, setError] = useErrorSlot();
  // The first load failed (shown full-screen, with Try again).
  const [loadError, setLoadError] = useState<string | null>(null);
  // Diagram and version switches in flight (edits are not counted: they have their own feedback). Shown as a thin loading bar.
  const [pending, setPending] = useState(0);
  // Edits and undos whose reload is not on screen yet (`settled`, see common/chosen.ts).
  const [edits, setEdits] = useState(0);
  const track = useCallback(async <T>(work: () => Promise<T>): Promise<T> => {
    setPending((n) => n + 1);
    try {
      return await work();
    } finally {
      setPending((n) => n - 1);
    }
  }, []);

  // Request tickets (see above), the version whose state last loaded (a diagram that fails to load only
  // sends the user to the landscape when its version itself loads), edits in flight, and the started flag.
  const epoch = useRef(0);
  const diagSeq = useRef(0);
  const committed = useRef<string | null>(null);
  const inFlight = useRef(0);
  // A window-focus recheck skipped because an edit was in flight, and the recheck itself (set below).
  const recheckPending = useRef(false);
  const recheck = useRef<(() => void) | null>(null);
  const started = useRef(false);
  const switchSeq = useRef(0);
  // This project's view was left. A layout effect: it runs with the change of page, before an answer can arrive in between.
  const left = useRef(false);
  useLayoutEffect(() => {
    left.current = false;
    return () => {
      left.current = true;
      // It is about this project, and its button would act in another one.
      notify.clearReport();
      // eslint-disable-next-line react-hooks/exhaustive-deps -- a ticket counter, not a node: its value at this moment is the one to pass
      ++epoch.current;
      // eslint-disable-next-line react-hooks/exhaustive-deps -- as above
      ++switchSeq.current;
    };
  }, []);

  const applyVersion = (v: Version) => {
    setContext(v.model, v.compare);
    versionRef.current = v;
    setVersion(v);
  };

  /** Fix the lens, overlay and start diagram from the first state that loads. */
  const start = (s: AppState, v: Version) => {
    started.current = true;
    if (!isExport()) setRecent(readRecent(storage.get(recentVersionsKey(s.root, s.me?.name))));
    const l = pickLens(s, savedLens(s.root, s.me?.name));
    // Fix the choice now and remember it for this project: the default (Architect for an empty
    // model) must not flip to another lens when the first container is added and the page reloads.
    setLensId(l.id);
    storage.set(lensKey(s.root, s.me?.name), l.id);
    setOverlay(v.compare ? { kind: "changes" } : lensOverlay(l, s));
    if (!keyRef.current) {
      const first = s.diagrams.find((d) => inLens(l, d.level)) ?? s.diagrams[0];
      setKey(first?.key ?? "landscape");
    }
  };

  const toldLost = useRef(0);
  /** Say once that an apply cannot be undone any more. The browser remembers it: the server names it in every state until it is stopped. */
  const tellLost = (s: AppState) => {
    const key = lostApplyKey(s.root, s.me?.name);
    if (!s.lostApply || s.lostApply.at === toldLost.current || storage.get(key) === String(s.lostApply.at)) return;
    toldLost.current = s.lostApply.at;
    storage.set(key, String(s.lostApply.at));
    notify.report(lostApplyText(s.lostApply));
  };

  /** Load diagram `k` under ticket `ep`; shown only if nothing newer was asked for meanwhile. */
  const fetchDiagram = useCallback(async (k: string, ep: number) => {
    const my = ++diagSeq.current;
    const v = versionKeyOf(versionRef.current);
    const current = () => my === diagSeq.current && ep === epoch.current && keyRef.current === k && versionKeyOf(versionRef.current) === v;
    try {
      const d = await api.diagram(k);
      if (current()) {
        setDiagram(d);
        setGone(null);
      }
    } catch (e) {
      // Not while the version itself has not loaded: then the version's error is what counts.
      if (!current() || committed.current !== v) return;
      // With the compared draft gone every request answers 404: that says nothing about the diagram. Asked for on its own, the
      // state tells which it is; the look it sets off ends the comparison.
      if (e instanceof ApiError && e.status === 404 && comparesDraft(versionRef.current)) {
        const there = await api.state().then(Boolean, () => false);
        if (!there || !current()) return;
      }
      if (e instanceof ApiError && e.status === 404 && k !== "landscape") {
        // The diagram is gone (deleted, or not in this version): the landscape takes its place in the history too,
        // so Back does not land on the missing diagram again and again. A move the app makes: not while it would leave
        // unsaved work (CAN-11); then the person is told and stays.
        if (!mayMove({ key: "landscape", selection: null })) {
          setGone(k);
          return;
        }
        const at = versionRef.current;
        replaceHash(hashFor("landscape", at.model, at.compare));
        notify.info("That diagram is not in the model (any more). Showing the landscape.");
        setKey("landscape");
      } else {
        // Anything else (the server, the network) is not "gone": say so and stay.
        setError(`Could not load the diagram: ${errorMessage(e)}`);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- keyRef, setKey are stable (state setters or refs), so it is safe to leave out of the dependencies
  }, []);

  const loadDiagram = useCallback((k: string) => track(() => fetchDiagram(k, epoch.current)), [fetchDiagram, track]);

  /**
   * Reload the state, the changes and the diagram of the current version. Resolves with the state it
   * showed, or null when a newer request superseded it or the project was left (then it shows nothing and reports no error).
   */
  const refresh = useCallback(async (): Promise<AppState | null> => {
    if (left.current) return null;
    const ep = ++epoch.current;
    const v = versionRef.current;
    try {
      const s = await api.state();
      if (ep !== epoch.current) return null;
      const ch = v.compare ? await api.changes() : null;
      if (ep !== epoch.current) return null;
      setState(s);
      setChanges(ch);
      committed.current = versionKeyOf(v);
      if (!started.current) start(s, v);
      tellLost(s);
      serverSays(s.dp);
      if (keyRef.current) await fetchDiagram(keyRef.current, ep);
      return s;
    } catch (e) {
      if (ep !== epoch.current) return null;
      throw e;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- keyRef and the setters used by start are stable (state setters or refs), so it is safe to leave out of the dependencies
  }, [fetchDiagram]);

  /** "Try again" for a view that could not be refreshed. */
  const retryRefresh: ErrorAction = useMemo(() => {
    const action: ErrorAction = {
      label: "Try again",
      run: () =>
        void refresh().then(
          () => setError(null),
          (e) => setError(`The view could not be refreshed: ${errorMessage(e)}`, action),
        ),
    };
    return action;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- setError is stable (a state setter or ref), so it is safe to leave out of the dependencies
  }, [refresh]);

  // The last version that loaded, with its overlay, filters and diagram: what a failed switch goes back to.
  // Kept while switches overlap, so a second switch cannot make a not-yet-loaded version the way back.
  const restorePoint = useRef<{ v: Version; key: string | null; overlay: OverlaySpec | null; filters: Filter[] } | null>(null);

  /**
   * Show another model version (main, a draft or a git ref), optionally compared with another one, and
   * with `key` another diagram too (a changed URL). If it cannot be loaded, everything goes back to the
   * version shown before (request headers, overlay, filters, diagram and URL) and the error says why.
   * `keepError`: the message on screen stays, for one that takes its place and keeps its button (a text to copy).
   */
  const switchRaw = useCallback(
    async (model: string, compare: string | null, opts: { key?: string | null; keepError?: boolean } = {}) => {
      if (left.current) return;
      const my = ++switchSeq.current;
      const before = errorsSoFar();
      restorePoint.current ??= { v: versionRef.current, key: keyRef.current, overlay: overlayRef.current, filters: filtersRef.current };
      const prev = restorePoint.current;
      const nextKey = opts.key ?? keyRef.current;
      applyVersion({ model, compare });
      setSelection(null);
      // The status is of a draft: outside one its overlay and filters end.
      const draft = model.startsWith("draft:");
      setFilters((fs) => fs.filter((f) => f.spec !== "@changes" && (draft || f.spec !== "@status")));
      setOverlay((o) => (compare ? { kind: "changes" } : o?.kind === "changes" || (!draft && o?.kind === "status") ? null : o));
      if (nextKey !== keyRef.current) {
        keyRef.current = nextKey;
        setKey(nextKey);
      }
      if (nextKey) replaceHash(hashFor(nextKey, model, compare));
      try {
        // A null answer means another reload (an edit made meanwhile) took over: ask again, so this
        // switch still learns whether the version loads.
        let loaded: AppState | null;
        while (!(loaded = await refresh()) && my === switchSeq.current);
        if (my !== switchSeq.current) return;
        restorePoint.current = null;
        if (loaded && !isExport()) {
          const k = recentVersionsKey(loaded.root, loaded.me?.name);
          const next = addRecent(readRecent(storage.get(k)), compare ? { m: model, c: compare } : { m: model });
          storage.set(k, JSON.stringify(next));
          setRecent(next);
        }
        if (errorsSoFar() === before && !opts.keepError) setError(null);
      } catch (e) {
        if (my !== switchSeq.current) return;
        restorePoint.current = null;
        applyVersion(prev.v);
        setOverlay(prev.overlay);
        setFilters(prev.filters);
        if (prev.key) replaceHash(hashFor(prev.key, prev.v.model, prev.v.compare));
        if (prev.key !== keyRef.current) {
          keyRef.current = prev.key;
          setKey(prev.key);
        }
        const [what, ref] = model !== prev.v.model || !compare ? (["open", model] as const) : (["compare with", compare] as const);
        setError(notShown(what, ref, errorMessage(e), stateRef.current?.drafts));
        // Requests of the version shown before were dropped by this switch: load it again.
        void refresh().catch(() => undefined);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- keyRef, setError, setFilters, setKey, setOverlay, setSelection are stable (state setters or refs), so it is safe to leave out of the dependencies
    [refresh],
  );
  const switchVersion = useCallback(
    (model: string, compare: string | null, opts: { key?: string | null; keepError?: boolean } = {}) => track(() => switchRaw(model, compare, opts)),
    [switchRaw, track],
  );

  /** An edit or undo is done: when a focus recheck was skipped meanwhile and nothing else is in flight, run it now. */
  const endFlight = useCallback(() => {
    inFlight.current--;
    setEdits((n) => n - 1);
    if (inFlight.current === 0 && recheckPending.current) {
      recheckPending.current = false;
      setTimeout(() => recheck.current?.(), 0); // after the state set by the reload has rendered
    }
  }, []);

  /** Run an edit, then reload. True when the edit was made (even if the reload after it failed). */
  const mutate = useCallback(
    async (fn: () => Promise<unknown>) => {
      // Responses already on their way may predate this edit: drop them (the reload after it shows it).
      ++epoch.current;
      inFlight.current++;
      setEdits((n) => n + 1);
      // An edit that worked takes away an older message, and not one that came while it was on its way (the refusal of another edit).
      const before = errorsSoFar();
      try {
        try {
          await fn();
        } catch (e) {
          setError(errorMessage(e));
          const [was, selection, said] = [stateRef.current, selectionRef.current, errorsSoFar()];
          const now = await refresh().catch(() => null);
          // The server says that it knows no such ID; the person sees a panel that is gone. Any other refusal keeps its own reason.
          if (was && now && selectedIsGone(was, now, selection, errorMessage(e)) && errorsSoFar() === said)
            setError("The part you had open was removed meanwhile, by an agent or somebody else, so your change was not saved.");
          return false;
        }
        if (left.current) return true;
        if (errorsSoFar() === before) setError(null);
        try {
          await refresh();
        } catch (e) {
          setError(`Saved, but the view could not be refreshed: ${errorMessage(e)}`, retryRefresh);
        }
        return true;
      } finally {
        endFlight();
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- setError is stable (a state setter or ref), so it is safe to leave out of the dependencies
    [refresh, retryRefresh, endFlight],
  );

  /**
   * The version shown, without its comparison: for a compared draft that is gone. Not a move to another version, so the
   * selection and what is typed stay. Rejects when the version shown cannot be loaded either.
   */
  const endComparison = useCallback(async () => {
    if (left.current) return;
    const { model } = versionRef.current;
    applyVersion({ model, compare: null });
    setFilters((fs) => fs.filter((f) => f.spec !== "@changes"));
    setOverlay((o) => (o?.kind === "changes" ? null : o));
    if (keyRef.current) replaceHash(hashFor(keyRef.current, model, null));
    await refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- applyVersion, keyRef and the setters use refs and state setters only
  }, [refresh]);

  // First load. A version in the URL that cannot be opened is given up, first its comparison and then itself, with a notice;
  // only a main model that cannot load is shown full-screen (with Try again).
  const firstLoad = useCallback(async () => {
    setLoadError(null);
    try {
      await refresh();
      return;
    } catch (e) {
      const v = versionRef.current;
      if ((v.model === "main" && !v.compare) || !unopenable(e)) {
        setLoadError(errorMessage(e));
        return;
      }
      if (v.model !== "main" && v.compare) {
        try {
          await endComparison();
          setError(`${notShown("open", v.compare, errorMessage(e))} Showing ${versionLabel(v.model)} without a comparison.`);
          return;
        } catch (again) {
          if (!unopenable(again)) {
            setLoadError(errorMessage(again));
            return;
          }
        }
      }
      applyVersion({ model: "main", compare: null });
      if (keyRef.current) replaceHash(hashFor(keyRef.current, "main", null));
      setError(`${notShown("open", v.model !== "main" ? v.model : v.compare!, errorMessage(e))} Showing the main model.`);
    }
    try {
      await refresh();
    } catch (e) {
      setLoadError(errorMessage(e));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- keyRef, setError are stable (state setters or refs), so it is safe to leave out of the dependencies
  }, [refresh, endComparison]);

  // Declared before the first load: the context must be set before that load's request reads it.
  // The version context is module-wide: when the project view goes (the hub pages take over), it goes back
  // to main, so no hub request carries a draft that may be deleted meanwhile. Set again on a (re)mount.
  useEffect(() => {
    setContext(versionRef.current.model, versionRef.current.compare);
    return () => setContext("main", null);
  }, []);

  useEffect(() => {
    void firstLoad();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // A change the server refused (403: the role or the version no longer allows it): the caller shows the
  // server's message; reloading the state here makes the controls match what is allowed now.
  useEffect(() => {
    onForbidden(() => void refresh().catch(() => undefined));
    return () => onForbidden(null);
  }, [refresh]);

  /** Say what undoing or redoing an apply did; `had`: the drafts before it, `now`: the state after it (null: not loaded). */
  const tell = useCallback((dir: "undo" | "redo", applied: UndoneApply, had: AppState["drafts"], now: AppState | null) => {
    if (left.current) return;
    const report = historyReport(dir, applied);
    notify.clearShort(); // what the apply said, or an undo or redo that ended before
    if (!report.stays) {
      notify.clearReport(); // an undo that ended meanwhile said the opposite
      return notify.info(report.text);
    }
    // The draft that came back is the one that was not there before.
    const back = report.offersDraft ? now?.drafts.find((d) => d.title === applied.title && !had.some((h) => h.id === d.id)) : undefined;
    notify.report(report.text, back && { label: "Open the draft", run: () => p.openDraft.current(back.id) });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- p.openDraft is a ref
  }, []);

  /** Undo or redo the last edit of this model version. */
  const steps = useRef({ asked: 0, applied: 0 });
  const doHistory = useCallback(
    async (dir: "undo" | "redo") => {
      const step = ++steps.current.asked;
      ++epoch.current;
      inFlight.current++;
      setEdits((n) => n + 1);
      const before = errorsSoFar();
      // The version on screen, also when another one is by the time the ratings on their way are stored.
      const at = madeIn(stateRef.current?.model.ref ?? versionRef.current.model);
      const had = stateRef.current?.drafts ?? [];
      let applied: UndoneApply | undefined;
      // It is about the step before this one.
      notify.clearReport();
      try {
        const stored = (await Promise.all([ratingsSent(), stepsSent()])).every(Boolean);
        try {
          // A star or a change of a flow's steps that was refused changed nothing: what the person saw is gone already, and an undo would take back the edit before it.
          if (dir === "undo" && !stored) return;
          applied = (await (dir === "undo" ? api.undo(at) : api.redo(at))).applied;
          if (applied) steps.current.applied = step;
          if (!left.current && errorsSoFar() === before) setError(null);
        } catch (e) {
          setError(errorMessage(e));
        }
        let now = await refresh().catch(() => null);
        // A step taken right after this one took over the reload: the drafts are asked for apart, for the button of the notice.
        if (applied && !now && !left.current) now = await api.state().catch(() => null);
        // A later step about an apply says how it stands now.
        if (applied && steps.current.applied === step) tell(dir, applied, had, now);
      } finally {
        endFlight();
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- setError is stable (a state setter or ref), so it is safe to leave out of the dependencies
    [refresh, endFlight, tell],
  );

  useEffect(() => {
    onComparedMissing(() => window.setTimeout(() => recheck.current?.(), 0));
    return () => onComparedMissing(null);
  }, []);

  // The model can change on disk (git checkout, another tab, the CLI). When the window comes back,
  // ask for the state once and reload only if it changed. Not while an edit or a version switch is
  // under way (it then runs when the edit is done), nor while the user types or a dialog is open: then it runs when that is over.
  // A compared draft that is gone is dealt with even then, since ending the comparison closes and loses nothing.
  useEffect(() => {
    /** The version shown, or the part whose panel is open, is gone, and a form with unsaved text keeps it on the screen. */
    let heldBack = false;
    /** A look is under way: its own requests must not start another. */
    let looking = false;
    /** The person was at work when dp wanted to look: it looks when they leave the field or the dialog. */
    let lookLater = false;
    /** The button of the mouse, or a finger, is down: a box may be on its way, and new boxes under it would throw it back. */
    let isPressed = false;
    const look = async () => {
      const cur = stateRef.current;
      if (inFlight.current > 0) {
        recheckPending.current = true; // retried when the edit in flight is done
        return;
      }
      const v = versionRef.current;
      const busy = () => {
        const is = isPressed || dialogOpen() || typingNow();
        if (is) lookLater = true;
        return is;
      };
      if (!cur || restorePoint.current || (busy() && !comparesDraft(v))) return;
      const ep = epoch.current;
      let s: AppState;
      try {
        s = await api.state();
      } catch (e) {
        const missing = (x: unknown): boolean => x instanceof ApiError && x.status === 404;
        if (left.current) return;
        // Another version is being opened, or is there already: this answer says nothing about it.
        if (!missing(e) || restorePoint.current || versionRef.current.model !== v.model) return;
        if (inFlight.current > 0) {
          recheckPending.current = true;
          return;
        }
        let why = errorMessage(e);
        if (comparesDraft(v)) {
          if (versionRef.current !== v) return; // compared with something else by now
          const title = cur.drafts.find((d) => `draft:${d.id}` === v.compare)?.title;
          try {
            await endComparison();
            if (left.current) return;
            setError(`The ${title ? `draft "${title}"` : versionLabel(v.compare!)} is gone: it may have been applied or discarded. The comparison has ended.`);
            return;
          } catch (again) {
            if (!missing(again)) {
              setError(`The view could not be refreshed: ${errorMessage(again)}`, retryRefresh);
              return;
            }
            // The version shown is gone too.
            why = errorMessage(again);
          }
        }
        // The version shown is gone (a draft discarded elsewhere): back to the main model.
        // Not over a form that this would close with unsaved text in it: that stays, until the text is given up.
        if (!busy() && v.model !== "main") {
          const said = notShown("open", v.model, why, cur.drafts);
          if (mayMove({ version: versionKey("main", null) }) && !unsentText()) {
            heldBack = false;
            await switchVersion("main", null, { keepError: true });
            setError(`${said} Showing the main model.`, notify.typedOffer());
          } else if (!heldBack) {
            heldBack = true;
            setError(`${said} What you typed is still here, but it cannot be saved: copy it, then discard it.`);
          }
        }
        return;
      }
      if (inFlight.current > 0) {
        recheckPending.current = true;
        return;
      }
      if (ep !== epoch.current || busy()) return; // something newer has reloaded already, or the person is at work
      // What is typed about a part that is gone would go with its panel: the page stays as it is until the text is saved or given up.
      const dec = /[?&]p=decisions\/(\w+)/.exec(window.location.hash)?.[1];
      const decGone = !!dec && cur.decisions.some((d) => d.id === dec && !d.error) && !s.decisions.some((d) => d.id === dec && !d.error) && unsavedAbout(`decision:${dec}`);
      if (decGone || (selectedIsGone(cur, s, selectionRef.current) && (!mayMove({ selection: null }) || unsentText()))) {
        if (!heldBack) setError(PART_IS_GONE);
        heldBack = true;
        return;
      }
      if (heldBack) notify.clearError(PART_IS_GONE); // nothing typed is here any more
      heldBack = false;
      if (s.version === cur.version && JSON.stringify(s) === JSON.stringify(cur)) return;
      try {
        await refresh();
      } catch (e) {
        setError(`The view could not be refreshed: ${errorMessage(e)}`, retryRefresh);
      }
    };
    const check = async () => {
      if (looking) return;
      looking = true;
      try {
        await look();
      } finally {
        looking = false;
      }
    };
    recheck.current = () => void check();
    const onFocus = () => void check();
    // The focus goes to nothing for a moment on its way to the next field.
    const onMoved = () =>
      lookLater &&
      window.setTimeout(() => {
        if (!lookLater || isPressed || dialogOpen() || typingNow()) return;
        lookLater = false;
        void check();
      }, 0);
    // The menu of the browser, on the other button, can keep its release for itself.
    const onPress = (e: PointerEvent) => {
      isPressed = e.button === 0 && !e.ctrlKey;
    };
    const onRelease = () => {
      isPressed = false;
      onMoved();
    };
    // Safari tells the end of a drag from the palette by `dragend` alone.
    const releases = ["pointerup", "pointercancel", "dragend"] as const;
    const onVisible = () => document.visibilityState === "visible" && void check();
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisible);
    document.addEventListener("focusout", onMoved);
    document.addEventListener("focusin", onMoved); // Safari sends no focusout for a field that is taken away
    window.addEventListener("pointerdown", onPress, true);
    for (const e of releases) window.addEventListener(e, onRelease, true);
    const unwatchDialogs = watchDialogs(onMoved);
    // Later: the question that was answered with Discard is still closing.
    const unwatch = watchUnsaved(() => heldBack && window.setTimeout(() => recheck.current?.(), 0));
    return () => {
      unwatch();
      recheck.current = null;
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisible);
      document.removeEventListener("focusout", onMoved);
      document.removeEventListener("focusin", onMoved);
      window.removeEventListener("pointerdown", onPress, true);
      for (const e of releases) window.removeEventListener(e, onRelease, true);
      unwatchDialogs();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- setError is stable (a state setter or ref), so it is safe to leave out of the dependencies
  }, [refresh, switchVersion, retryRefresh, endComparison]);

  return {
    endComparison,
    recent,
    state,
    diagram,
    gone,
    version,
    versionRef,
    loading: pending > 0,
    settled: edits === 0,
    changes,
    error,
    loadError,
    retryLoad: firstLoad,
    setError,
    loadDiagram,
    refresh,
    switchVersion,
    mutate,
    doHistory,
  };
}

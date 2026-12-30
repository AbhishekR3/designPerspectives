import { useCallback, useEffect, useRef, useState, type Dispatch, type RefObject, type SetStateAction } from "react";
import { encodePart } from "../common/encodePart";
import { homeDiagramOf } from "../types";
import type { AppState, Diagram, Selection } from "../types";

/**
 * The URL hash: `#/d/<diagram>`, plus `?m=<model version>&c=<compared version>` when not the main model,
 * and `p=<page>` while a page covers the diagram (`decisions` or `decisions/<id>`, `rules/<rule>`, `review/<id>`, `characteristics/<element>`). The diagram stays in the
 * hash under a page, so closing the page (or Back) returns to it, in the same model version.
 */
export interface HashState {
  key: string | null;
  model: string;
  compare: string | null;
  page: string | null;
  /** The hub project (`pr=`), or null for a single-project server. */
  project: string | null;
  /** An element to show once the model is loaded (`reveal=`, from links on the home page). */
  reveal: string | null;
  /** The system testing mode is on (`t=1`). */
  testing: boolean;
}
/** A hash someone typed can hold a broken escape (`100%`): take it as written, do not fail. */
function safeDecode(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}
export function fromHash(): HashState {
  const h = window.location.hash;
  const m = /^#\/d\/([^?]+)(?:\?(.*))?$/.exec(h);
  // A page with no diagram yet: `#/decisions...` (a link someone typed or shared).
  const bare = /^#\/((?:decisions|notes|findings|metrics|rules|review|characteristics|model|dependencies)(?:\/[^?]*)?)(?:\?(.*))?$/.exec(h);
  const q = new URLSearchParams(m?.[2] ?? bare?.[2] ?? "");
  const model = q.get("m") || "main";
  const compare = q.get("c") || null;
  return {
    key: m?.[1] ? safeDecode(m[1]) : null,
    model,
    // A version compared with itself opens with no comparison.
    compare: compare === model ? null : compare,
    page: q.get("p") || bare?.[1] || null,
    project: q.get("pr") || null,
    reveal: q.get("reveal") || null,
    testing: q.get("t") === "1",
  };
}
export function keyFromHash(): string | null {
  return fromHash().key;
}

/** The page shown over the diagram, as in the hash; hashes written for the diagram keep it. */
let currentPage: string | null = fromHash().page;
/** The system testing mode, as in the hash; it stays on while another diagram opens, so every hash the app writes keeps it. */
let currentTesting: boolean = fromHash().testing;
/** The hub project the app shows; every hash the app writes keeps it (set by Root before the app mounts). */
let currentProject: string | null = null;
export function setHashProject(id: string | null): void {
  currentProject = id;
}

/** A link into a project: a diagram, with optional page, version and element to reveal. */
export function projectLink(project: string | null, o: { key?: string; page?: string; model?: string; compare?: string; reveal?: string } = {}): string {
  const q = new URLSearchParams();
  if (project) q.set("pr", project);
  if (o.model && o.model !== "main") q.set("m", o.model);
  if (o.compare) q.set("c", o.compare);
  if (o.page) q.set("p", o.page);
  if (o.reveal) q.set("reveal", o.reveal);
  const qs = q.toString().replace(/%2F/g, "/");
  return `#/d/${encodePart(o.key ?? "landscape")}${qs ? `?${qs}` : ""}`;
}

export function hashFor(key: string, model: string, compare: string | null, page: string | null = currentPage): string {
  const q = new URLSearchParams();
  if (currentProject) q.set("pr", currentProject);
  if (model !== "main") q.set("m", model);
  if (compare) q.set("c", compare);
  if (page) q.set("p", page);
  if (currentTesting) q.set("t", "1");
  const qs = q.toString().replace(/%2F/g, "/");
  return `#/d/${encodePart(key)}${qs ? `?${qs}` : ""}`;
}

/** The spot of the page (`data-return`: a row of a review, a question of a talk) that a link of it took the person from. The history entry of the page holds it. */
export const returnSpot = (): string | null => (window.history.state as { dpSpot?: string } | null)?.dpSpot ?? null;
function noteSpot(spot: string | undefined): void {
  if ((spot ?? null) !== returnSpot()) window.history.replaceState({ ...(window.history.state as object | null), dpSpot: spot }, "");
}

/** The page over the diagram (null: the diagram itself). Opening one is a new history entry, so Back closes it. */
export function usePage(keyRef: RefObject<string | null>) {
  // The hash as it is when the app opens (not when this file was first loaded: the home page comes first in a hub,
  // and its links to a decision carry the page).
  const [page, setPageState] = useState<string | null>(() => (currentPage = fromHash().page));
  useEffect(() => {
    const onHash = () => {
      currentPage = fromHash().page;
      setPageState(currentPage);
    };
    window.addEventListener("hashchange", onHash);
    window.addEventListener("popstate", onHash);
    // The address may have changed between the first render and this effect (see useHashSync).
    onHash();
    return () => {
      window.removeEventListener("hashchange", onHash);
      window.removeEventListener("popstate", onHash);
    };
  }, []);
  const setPage = useCallback(
    /** `withNextEntry`: no history change now; the next entry the app writes (another diagram) is written without it. */
    (p: string | null, opts: { replace?: boolean; withNextEntry?: boolean } = {}) => {
      if (p === currentPage) return;
      if (currentPage && !opts.replace) noteSpot(document.activeElement?.closest<HTMLElement>(".page [data-return]")?.dataset.return);
      currentPage = p;
      setPageState(p);
      if (opts.withNextEntry) return;
      const h = fromHash();
      const next = hashFor(keyRef.current ?? h.key ?? "landscape", h.model, h.compare, p);
      if (opts.replace) window.history.replaceState(null, "", next);
      else window.history.pushState(null, "", next);
    },
    [keyRef],
  );
  return { page, setPage };
}

/** Whether the page over the diagram lies over the middle of an element. */
function underPage(e: Element): boolean {
  const r = e.getBoundingClientRect();
  return !!document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)?.closest(".page");
}

/**
 * The focus when a page over the diagram opens and closes. The page covers the bar with the button that opened it, and some forty
 * more places to tab through: the focus goes to the page's heading, unless the page put it somewhere itself. When the page closes,
 * what had the focus is gone with it: the focus goes to the page's button in the bar (`data-page`: the pages a button is the way to).
 * A page that is already open when the screen opens (a line of the home page, a typed address) gets it too, once its heading is there.
 * Back to a page: the focus goes on to the spot a link of it was pressed at (`returnSpot`), once the page has loaded that far.
 */
export function usePageFocus(page: string | null): void {
  const name = page?.split("/")[0] ?? null;
  const before = useRef(name);
  /** The page the screen opened with, until its heading had the focus or something else did. */
  const arrived = useRef(name);
  useEffect(() => {
    if (name !== arrived.current) arrived.current = null;
    if (arrived.current === null) return;
    const stop = () => {
      watch.disconnect();
      document.removeEventListener("focusin", taken);
    };
    // The person, or the page itself, put the focus somewhere first: it stays there.
    const taken = () => {
      arrived.current = null;
      stop();
    };
    const take = () => {
      if (document.activeElement && document.activeElement !== document.body) return taken();
      const heading = document.querySelector<HTMLElement>(".page h1");
      if (!heading) return;
      taken();
      heading.tabIndex = -1;
      heading.focus();
    };
    const watch = new MutationObserver(take);
    watch.observe(document.body, { childList: true, subtree: true });
    document.addEventListener("focusin", taken);
    take();
    return stop;
  }, [name]);
  useEffect(() => {
    const was = before.current;
    before.current = name;
    if (name === was) return;
    const at = document.activeElement;
    const lost = !at || at === document.body;
    if (name === null) {
      if (lost) document.querySelector<HTMLElement>(`[data-page~="${CSS.escape(was!)}"]`)?.focus();
      return;
    }
    const heading = document.querySelector<HTMLElement>(".page h1");
    if (!heading || at?.closest(".page") || !(lost || underPage(at!))) return;
    heading.tabIndex = -1;
    heading.focus();
  }, [name]);
  useEffect(() => {
    const spot = page && returnSpot();
    if (!spot) return;
    const stop = () => {
      watch.disconnect();
      document.removeEventListener("pointerdown", stop, true);
      document.removeEventListener("keydown", stop, true);
    };
    const take = () => {
      const there = document.querySelector<HTMLElement>(`.page [data-return="${CSS.escape(spot)}"]`);
      if (!there) return;
      stop();
      noteSpot(undefined);
      there.scrollIntoView({ block: "start" });
      // A place made for the focus, or the first button there: the row's name in a table or a list.
      (there.querySelector<HTMLElement>('[tabindex="-1"]') ?? there.querySelector<HTMLElement>("button"))?.focus({ preventScroll: true });
    };
    const watch = new MutationObserver(take);
    watch.observe(document.body, { childList: true, subtree: true });
    // The person went on by themselves: they stay where they are.
    document.addEventListener("pointerdown", stop, true);
    document.addEventListener("keydown", stop, true);
    take();
    return stop;
  }, [page]);
}

/**
 * The system testing mode (`t=1`). Entering it is a new history entry, so Back leaves it. Unlike a page it stays on when
 * another diagram opens.
 */
export function useTestingParam(keyRef: RefObject<string | null>) {
  const [testing, setTestingState] = useState(() => (currentTesting = fromHash().testing));
  useEffect(() => {
    const onHash = () => {
      currentTesting = fromHash().testing;
      setTestingState(currentTesting);
    };
    window.addEventListener("hashchange", onHash);
    window.addEventListener("popstate", onHash);
    // The address may have changed between the first render and this effect (see useHashSync).
    onHash();
    return () => {
      window.removeEventListener("hashchange", onHash);
      window.removeEventListener("popstate", onHash);
    };
  }, []);
  const setTesting = useCallback(
    (on: boolean, opts: { replace?: boolean } = {}) => {
      if (on === currentTesting) return;
      // Leaving a mode this app entered itself goes Back, so the history does not grow a copy of the diagram.
      if (!on && !opts.replace && (window.history.state as { dpTesting?: boolean } | null)?.dpTesting) {
        window.history.back();
        return;
      }
      currentTesting = on;
      setTestingState(on);
      const h = fromHash();
      const next = hashFor(keyRef.current ?? h.key ?? "landscape", h.model, h.compare, h.page);
      if (opts.replace || !on) window.history.replaceState(null, "", next);
      else window.history.pushState({ dpTesting: true }, "", next);
    },
    [keyRef],
  );
  return { testing, setTesting };
}

/**
 * The diagram on screen (its key, also in a ref for async code) and opening another one. These are the plain moves: the
 * caller (App) puts the ones the person starts behind the navigation gate (`navigate`, CAN-11).
 */
export function useNavigation(setSelection: Dispatch<SetStateAction<Selection>>) {
  const [key, setKey] = useState<string | null>(keyFromHash());
  const keyRef = useRef(key);
  keyRef.current = key;

  const open = useCallback((k: string) => {
    setSelection(null);
    setKey(k);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- setSelection is stable (a state setter or ref), so it is safe to leave out of the dependencies
  }, []);

  /** A change picked in the change list: open the diagram it is drawn on and select it. */
  const pickChange = (c: { id: string; type: string; homeKey: string | null }) => {
    if (!c.homeKey) return;
    if (c.homeKey !== keyRef.current) setKey(c.homeKey);
    if (c.type === "element") setSelection({ type: "node", id: c.id });
    else if (c.type === "relationship") setSelection({ type: "edge", id: c.id });
    else setSelection(null);
  };

  return { key, setKey, keyRef, open, pickChange };
}

/**
 * Keeps the URL hash and the browser history in step with the diagram and the model version:
 * a new diagram is a new history entry, and Back/Forward (or an edited hash) switch back. Those reach this hook only
 * once the navigation gate (`installNavigationGate`) let them through, so it uses the plain setters.
 */
export function useHashSync(p: {
  key: string | null;
  keyRef: RefObject<string | null>;
  setKey: Dispatch<SetStateAction<string | null>>;
  versionRef: RefObject<{ model: string; compare: string | null }>;
  loadDiagram(k: string): Promise<void>;
  switchVersion(model: string, compare: string | null, opts?: { key?: string | null }): Promise<void>;
  setSelection: Dispatch<SetStateAction<Selection>>;
  /** Reset when another diagram opens: the right-click menu and the flow player. */
  setMenu(m: null): void;
  setFlowStep(n: number | null): void;
  setPlaying(v: boolean): void;
  /** Set just before a move between the variants of a flow: the step the next diagram opens at (otherwise a new diagram starts at the introduction). */
  keepStep?: RefObject<{ key: string; step: number | null } | null>;
}) {
  const { key, keyRef, setKey, versionRef, loadDiagram, switchVersion, setSelection, setMenu, setFlowStep, setPlaying, keepStep } = p;
  const navStarted = useRef(false);

  useEffect(() => {
    if (!key) return;
    // Before the first diagram is written to the address: an address that names another diagram changed after the
    // first render read it (a link followed while the app was starting). It wins; the catch-up below opens it.
    const inAddress = keyFromHash();
    if (!navStarted.current && inAddress !== null && inAddress !== key) return;
    if (inAddress !== key) {
      // A new diagram is a new history entry, so the browser Back/Forward buttons walk through diagrams.
      const first = !navStarted.current;
      const h = hashFor(key, versionRef.current.model, versionRef.current.compare);
      if (first) window.history.replaceState(null, "", h);
      else window.history.pushState(null, "", h);
    }
    navStarted.current = true;
    setMenu(null);
    // One-shot: read and cleared here, and used only by the diagram it was set for.
    const kept = keepStep?.current ?? null;
    if (keepStep) keepStep.current = null;
    setFlowStep(kept && kept.key === key ? kept.step : null);
    setPlaying(false);
    loadDiagram(key);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- setFlowStep, setMenu, setPlaying, versionRef are stable (state setters or refs), so it is safe to leave out of the dependencies
  }, [key, loadDiagram]);

  useEffect(() => {
    const onHash = () => {
      const h = fromHash();
      const v = versionRef.current;
      // Another version (Back/Forward across a version switch, or an edited URL): switch to it and to the
      // diagram in the URL together, so the switch cannot rewrite the URL with the old diagram.
      if (h.model !== v.model || h.compare !== v.compare) {
        void switchVersion(h.model, h.compare, { key: h.key });
        return;
      }
      const k = h.key;
      if (k && k !== keyRef.current) {
        setSelection(null);
        setKey(k);
      }
    };
    window.addEventListener("hashchange", onHash);
    // A move made between the first render (which read the address) and this effect was heard by no one: a link
    // opened with a draft in its address while the app was starting stayed on the main model. Catch up once.
    onHash();
    return () => window.removeEventListener("hashchange", onHash);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- keyRef, setKey, setSelection, versionRef are stable (state setters or refs), so it is safe to leave out of the dependencies
  }, [switchVersion]);
}

/**
 * Where showing an element goes: null to select it on this diagram, else the diagram it belongs to. With `home` it
 * is always the diagram it belongs to (after a move, to see the element in its new place).
 */
export function revealTarget(state: AppState, diagram: Diagram | null, id: string, opts: { home?: boolean } = {}): string | null {
  const el = state.elements.find((e) => e.id === id);
  if (diagram?.nodes.some((n) => n.id === id) && !(opts.home && el && diagram.key !== homeDiagramOf(el))) return null;
  return el ? homeDiagramOf(el) : null;
}

/** Show an element (see `revealTarget`). Takes the plain setters: the caller asks the navigation gate first. */
export function useReveal(state: AppState | null, diagram: Diagram | null, setKey: Dispatch<SetStateAction<string | null>>, setSelection: Dispatch<SetStateAction<Selection>>) {
  return useCallback(
    (id: string, opts: { home?: boolean } = {}) => {
      if (!state) return;
      const to = revealTarget(state, diagram, id, opts);
      // An id that is no element and not on this diagram: nothing to show.
      if (to === null && !diagram?.nodes.some((n) => n.id === id)) return;
      if (to !== null) setKey(to);
      setSelection({ type: "node", id });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- setKey, setSelection are stable (state setters or refs), so it is safe to leave out of the dependencies
    [state, diagram],
  );
}

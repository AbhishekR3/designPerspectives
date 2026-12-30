import { importPlace } from "../pages/importRoute";
import { confirmDialog } from "./dialogs";
import { saveByLeaving } from "./leaveField";

/**
 * The forms that have unsaved text, and the one navigation gate in front of them (CAN-11). Each form with a Save
 * button registers one entry (see `useUnsavedGuard`) with the scope it lives in. What a move leaves is decided by one
 * rule, `leaves(from, to)`, from the place before and after it (see `Place`):
 * - A move the person starts asks once about the dirty forms in the scopes it leaves, and goes ahead only on Discard:
 *   in-app moves through `move` (or `confirmMove` when work comes first), the browser's own (Back, Forward, a link, a
 *   typed address) through the `popstate` gate that `installNavigationGate` puts in front of the app's listeners.
 * - A move the app makes itself never asks and never throws work away: it checks `mayMove` and, when the move would
 *   leave a dirty form, leaves that part as it is (the selection stays, the diagram stays).
 */

/**
 * Where a form lives, which says which moves leave it:
 * - `selection`: the details and side panels of the selected object (note and comment edits, panel forms); left by
 *   another selection, diagram or model version.
 * - `page:<name>`: a page over the diagram or a page of the server (`page:decisions`, `page:import`,
 *   `page:credentials`); left when the page closes or shows something else (on the Decisions page: another decision,
 *   or a new one started; in the guided import: another question), and `page:decisions`, `page:findings`, `page:rules` and
 *   `page:review` also when the version changes.
 * - `version`: what belongs to the model version on screen whatever is selected (the notes to BMO in an import
 *   draft's review); left by another version.
 * - `dialog`: a modal dialog; left by its own close, by every browser move, and by an in-app move to another diagram,
 *   version or page (a click that reaches past the dialog).
 */
export type GuardScope = "selection" | "version" | "dialog" | `page:${string}`;
/** The scopes a move leaves; `"*"`: everything on screen (another project or page of the server). */
export type Leaves = readonly (GuardScope | "*")[];

export interface GuardEntry {
  scope: GuardScope;
  /** What the text is about, for one that cannot be saved without it. */
  about?(): string | undefined;
  /** Has unsaved changes, and they were not discarded already. */
  isDirty(): boolean;
  message(): string;
  /** What to do about it, said by Ctrl/Cmd+S, for a field that has no Save button of its own. */
  fix?(): string | undefined;
  /** Save it: Ctrl/Cmd+S does so for a form that takes the key, also while the focus is not in it. */
  save?(): (() => void) | undefined;
  /** Bring the form into sight, where it can be hidden (a tab that is not shown). */
  reveal?(): void;
  /** The person chose Discard: stop counting as unsaved (until the form changes again), and close or reset the form. */
  discard(): void;
}

const entries = new Set<GuardEntry>();

const watchers = new Set<() => void>();
/** Tells who watches (`watchUnsaved`) that a form changed, was saved or was discarded. */
export const unsavedChanged = (): void => watchers.forEach((w) => w());
export function watchUnsaved(w: () => void): () => void {
  watchers.add(w);
  return () => void watchers.delete(w);
}

export function registerGuard(e: GuardEntry): () => void {
  entries.add(e);
  return () => {
    entries.delete(e);
    unsavedChanged();
  };
}

/** The messages of every form that has unsaved changes, in registration order. */
export const unsavedMessages = (): string[] => [...entries].filter((e) => e.isDirty()).map((e) => e.message());

/** What to do about the first of them, when that is not its Save button. */
export const unsavedFix = (): string | undefined => [...entries].find((e) => e.isDirty())?.fix?.();

/** How to save the first of them, when it takes Ctrl/Cmd+S. */
export const unsavedSave = (): (() => void) | undefined => [...entries].find((e) => e.isDirty())?.save?.();

/** Bring the first form with unsaved changes into sight. */
export const revealUnsaved = (): void => [...entries].find((e) => e.isDirty())?.reveal?.();

const dirtyIn = (leaves: Leaves): GuardEntry[] => [...entries].filter((e) => (leaves.includes("*") || leaves.includes(e.scope)) && e.isDirty());

/** True while a form that lives in `scope` has unsaved changes. */
export const unsavedIn = (scope: GuardScope): boolean => dirtyIn([scope]).length > 0;

/** True while a form holds unsaved changes of this one thing. */
export const unsavedAbout = (what: string): boolean => [...entries].some((e) => e.about?.() === what && e.isDirty());

/**
 * Where the person is: a page of the server (`hub`), or a project's diagram in a model version, with the page over it
 * (`decisions/0003` when the Decisions page shows one) and the selected object (its key, or null).
 */
export interface Place {
  hub: string | null;
  project: string | null;
  /** `versionKey(model, compare)`. */
  version: string;
  key: string | null;
  page: string | null;
  selection: string | null;
}

/** A model version (and the version it is compared with) as one comparable string. A version compared with itself is not compared. */
export const versionKey = (model: string, compare: string | null): string => `${model}|${compare && compare !== model ? compare : ""}`;

/** The place an address shows; the selection is not in an address, so it is given. */
export function placeOf(href: string, selection: string | null = null): Place {
  const hash = new URL(href).hash;
  const m = /^#\/d\/([^?]+)(?:\?(.*))?$/.exec(hash);
  const bare = /^#\/((?:decisions|findings|metrics|rules|review|characteristics|model|dependencies)(?:\/[^?]*)?)(?:\?(.*))?$/.exec(hash);
  // The People and permissions page: its tab and project are part of the place (an unsaved role edit is asked about when either changes).
  const people = /^#\/people(?:\?(.*))?$/.exec(hash);
  if (people) {
    const pq = new URLSearchParams(people[1] ?? "");
    return { hub: `#/people?tab=${pq.get("tab") ?? "people"}&project=${pq.get("project") ?? ""}`, project: null, version: "", key: null, page: null, selection: null };
  }
  if (!m && !bare && hash.length > 1) return { hub: hash.split("?")[0], project: null, version: "", key: null, page: null, selection: null };
  const q = new URLSearchParams(m?.[2] ?? bare?.[2] ?? "");
  let key = m?.[1] ?? null;
  try {
    if (key) key = decodeURIComponent(key);
  } catch {
    // A hash someone typed can hold a broken escape: taken as written.
  }
  return { hub: null, project: q.get("pr"), version: versionKey(q.get("m") || "main", q.get("c")), key, page: q.get("p") || bare?.[1] || null, selection };
}

/** The scope of a page over the diagram (`decisions/0003` is the decisions page), or null for none. */
export const pageScope = (page: string | null): GuardScope | null => (page ? `page:${page.split("/")[0]}` : null);

/** What a move from one place to another leaves: the one rule for every move, in the app (`by: "app"`) or the browser's own. */
export function leaves(from: Place, to: Place, by: "app" | "browser" = "app"): Leaves {
  if (from.hub !== to.hub || from.project !== to.project) return ["*"];
  const out: GuardScope[] = [];
  const otherVersion = from.version !== to.version;
  const otherDiagram = from.key !== to.key;
  if (otherVersion || otherDiagram || from.selection !== to.selection) out.push("selection");
  if (otherVersion) out.push("version");
  const page = pageScope(from.page);
  // The Import page is one place, whatever level its address names (`importPlace`).
  const otherPage = importPlace(from.page) !== importPlace(to.page);
  if (page && (otherPage || (otherVersion && (page === "page:decisions" || page === "page:findings" || page === "page:rules" || page === "page:review" || page === "page:characteristics"))))
    out.push(page);
  if (by === "browser" || otherVersion || otherDiagram || otherPage) out.push("dialog");
  return out;
}

/** The place the app shows now (set by the app while it is on screen; else the address tells). */
let placeSource: (() => Place) | null = null;
export function setPlaceSource(source: (() => Place) | null): void {
  placeSource = source;
}
const placeNow = (): Place => placeSource?.() ?? placeOf(window.location.href);

let asking: Promise<boolean> | null = null;
/** "Discard your unsaved changes?" One question at a time: a second asker while it is open gets the same answer. `first`: what is typed is in a question itself. */
export function askDiscard(message: string, first = false): Promise<boolean> {
  asking ??= confirmDialog({ title: "Discard your unsaved changes?", message, confirmLabel: "Discard", danger: true, first }).finally(() => (asking = null));
  return asking;
}

/** Ask about the dirty forms in `left` (one question for all of them, with `also`); on Discard they are discarded. True when the move may go on. */
async function confirmLeaving(left: Leaves, also?: string): Promise<boolean> {
  const first = dirtyIn(left)[0];
  if (!first) return true;
  if (!(await askDiscard(also ? `${first.message()} ${also}` : first.message()))) {
    // The person stays: with the form that was asked about in front of them.
    first.reveal?.();
    return false;
  }
  for (const e of dirtyIn(left)) e.discard();
  return true;
}

/** The own close of what holds the forms of `scope` (a dialog with several forms in it): asks as a move that leaves them does. `also`: what else is lost. */
export const confirmScope = (scope: GuardScope, also?: string): Promise<boolean> => confirmLeaving([scope], also);

/** Before the page is loaded again: everything on it goes. `also`: what else is lost, which no form with a guard holds. One question for all of it. */
export const confirmReload = (also?: string): Promise<boolean> => (also && !dirtyIn(["*"]).length ? askDiscard(also) : confirmLeaving(["*"], also));

/**
 * A move the person started to `to` (the parts of the place it changes): `go` runs at once when it leaves nothing
 * unsaved, else after a Discard, and not at all on Cancel. Resolves whether the move went ahead.
 */
export function move(to: Partial<Place>, go: () => void): Promise<boolean> {
  const from = placeNow();
  const left = leaves(from, { ...from, ...to });
  if (dirtyIn(left).length === 0) {
    go();
    return Promise.resolve(true);
  }
  return confirmLeaving(left).then((ok) => {
    if (ok) go();
    return ok;
  });
}

/** `move` for a move whose work comes first (create, apply or discard a draft, then show another version): only the question. */
export function confirmMove(to: Partial<Place>): Promise<boolean> {
  const from = placeNow();
  return confirmLeaving(leaves(from, { ...from, ...to }));
}

/** A move the app makes itself: true when it leaves no unsaved form. Never asks; when false, the app leaves that part as it is. */
export function mayMove(to: Partial<Place>): boolean {
  const from = placeNow();
  return dirtyIn(leaves(from, { ...from, ...to })).length === 0;
}

/** Where an entry is in the history: its place in one numbering (`dpEpoch`). Two entries' distance is known only within one numbering. */
interface Tag {
  dpEpoch: string;
  dpIdx: number;
}
const tagOf = (s: unknown): Tag | null => {
  const t = s && typeof s === "object" ? (s as Partial<Tag>) : null;
  return t && typeof t.dpEpoch === "string" && typeof t.dpIdx === "number" ? { dpEpoch: t.dpEpoch, dpIdx: t.dpIdx } : null;
};
const withTag = (s: unknown, t: Tag): unknown => (s === null || s === undefined ? { ...t } : typeof s === "object" ? { ...s, ...t } : s);
const newEpoch = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;

/**
 * The browser's own moves within the app. Every entry the gate sees carries its place in a numbering (`dpEpoch` and
 * `dpIdx` in `history.state`, set by wrapping `pushState`/`replaceState`, and on arrival with the entry's URL and state
 * kept). A tag is never guessed: an entry is tagged in the current numbering only when its place is known (a new
 * entry the Navigation API reports as a push), else it starts a numbering of its own. A move that leaves dirty forms
 * is stopped before the app's listeners see it (a capture listener installed before the app renders) and its hash
 * changes never reach the app; then:
 * - Distance known (both entries in one numbering): the move is undone with `history.go(-delta)`, the person is asked
 *   with the address back on what the screen shows, and on Discard it is done again with `history.go(delta)`.
 * - Distance not known: it is not undone. The person is asked with the new address showing.
 * While a question is open a further Back or Forward is taken back when its distance is known, else held. After a
 * question whose move was not undone (distance not known, or held moves), the gate settles on the entry the browser is
 * really on: on Discard that entry is tagged in place (its URL and state kept) and the app is told of the move (the
 * `popstate` and `hashchange` it did not see); on Cancel, unless the browser is back on what the screen shows, the
 * address of what the screen shows is pushed as a new entry. The gate only ever adds its tag to an entry's state,
 * and pushes only on that Cancel. Install once.
 */
export function installNavigationGate(): void {
  const h = window.history;
  const push = h.pushState.bind(h);
  const replace = h.replaceState.bind(h);
  const start = tagOf(h.state);
  let epoch = start?.dpEpoch ?? newEpoch();
  let current = start?.dpIdx ?? 0;
  if (!start) replace(withTag(h.state, { dpEpoch: epoch, dpIdx: current }), "");
  /** The address the app was last allowed to see, and that entry's state. */
  let here = window.location.href;
  let hereState: unknown = h.state;
  h.pushState = (s, unused, url) => {
    push(withTag(s, { dpEpoch: epoch, dpIdx: ++current }), unused, url);
    here = window.location.href;
    hereState = h.state;
  };
  h.replaceState = (s, unused, url) => {
    replace(withTag(s, { dpEpoch: epoch, dpIdx: current }), unused, url);
    here = window.location.href;
    hereState = h.state;
  };
  /** A new entry after wherever the browser is, in a numbering of its own (nothing about its neighbours is known). */
  const pushFresh = (state: unknown, url: string) => {
    epoch = newEpoch();
    current = 0;
    push(withTag(state, { dpEpoch: epoch, dpIdx: 0 }), "", url);
    here = window.location.href;
    hereState = h.state;
  };
  // A new entry the browser made (a typed hash, a link) has no tag yet; the Navigation API, where there is one, says it was a push.
  let pushed = false;
  const nav = (window as { navigation?: EventTarget }).navigation;
  nav?.addEventListener("navigate", (e) => (pushed = (e as Event & { navigationType?: string }).navigationType === "push"));

  /** Taking the browser back to `current`: resolved by the `popstate` that arrives there (or after a second, if none does). */
  let back: { done(): void } | null = null;
  /** A question from this gate is open, or a move is being taken back. */
  let held = false;
  /** A further move while the question was open that could not be taken back: the gate settles after the answer. */
  let disturbed = false;
  /** The open question is about a move that was not undone (the browser is not where the gate counts from). */
  let unknownOpen = false;
  /** A synthetic event the gate sends the app itself (a move it let through after the question). */
  let telling = false;

  const goBackTo = (from: number): Promise<void> => {
    if (back) {
      h.go(current - from);
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      const done = () => {
        clearTimeout(timer);
        back = null;
        resolve();
      };
      const timer = setTimeout(done, 1000);
      back = { done };
      h.go(current - from);
    });
  };
  /** Tell the app of a move it did not see. */
  const tell = (from: string, to: string, state: unknown) => {
    telling = true;
    try {
      window.dispatchEvent(new PopStateEvent("popstate", { state }));
      if (new URL(from).hash !== new URL(to).hash) window.dispatchEvent(new HashChangeEvent("hashchange", { oldURL: from, newURL: to }));
    } finally {
      telling = false;
    }
  };
  /** The person answered: the gate opens at once. True when the browser moved on meanwhile (held moves). */
  const answered = () => {
    held = false;
    const was = disturbed;
    disturbed = false;
    return was;
  };
  /**
   * After a question whose move was not undone: settle on the entry the browser is really on. Discard: tag it in place
   * (or take its tag) and tell the app; Cancel: the screen's address again (pushed, unless the browser is back on it).
   */
  const settle = (ok: boolean, fromUrl: string, fromState: unknown) => {
    const nowUrl = window.location.href;
    const nowTag = tagOf(h.state);
    if (!ok && nowUrl !== fromUrl) return pushFresh(fromState, fromUrl);
    if (nowTag) [epoch, current] = [nowTag.dpEpoch, nowTag.dpIdx];
    else {
      epoch = newEpoch();
      current = 0;
      replace(withTag(h.state, { dpEpoch: epoch, dpIdx: 0 }), "");
    }
    here = nowUrl;
    hereState = h.state;
    if (nowUrl !== fromUrl) tell(fromUrl, nowUrl, h.state);
  };

  window.addEventListener(
    "popstate",
    (e) => {
      if (telling) return;
      const there = window.location.href;
      const tag = tagOf(e.state);
      // The arrival's index in the current numbering, or null when its distance is not known.
      let to: number | null = null;
      if (tag && tag.dpEpoch === epoch) to = tag.dpIdx;
      else if (!tag && pushed) {
        to = current + 1;
        replace(withTag(e.state, { dpEpoch: epoch, dpIdx: to }), "");
      }
      // The browser is back where the screen is: the end of taking a move back.
      if (back && to === current) {
        e.stopImmediatePropagation();
        back.done();
        return;
      }
      /** Let the move through: the app sees it, and the gate counts from the new entry. */
      const arrive = () => {
        // The app takes a field away without leaving it, and what is typed in it would go without a word.
        const field = document.activeElement;
        if (field instanceof HTMLElement && field.dataset.unsaved === "true") saveByLeaving(field);
        if (to !== null) current = to;
        else if (tag) [epoch, current] = [tag.dpEpoch, tag.dpIdx];
        else {
          // Untagged, reached by Back or Forward: it starts a numbering of its own.
          epoch = newEpoch();
          current = 0;
          replace(withTag(e.state, { dpEpoch: epoch, dpIdx: 0 }), "");
        }
        here = there;
        hereState = h.state;
      };
      const source = placeSource?.();
      const from = { ...placeOf(here), selection: source?.selection ?? null };
      const target = placeOf(there);
      const same = from.hub === target.hub && from.project === target.project && from.version === target.version && from.key === target.key;
      const left = leaves(from, { ...target, selection: same ? from.selection : null }, "browser");
      if (!held && (to === current || dirtyIn(left).length === 0)) return arrive();
      e.stopImmediatePropagation();
      if (held) {
        // A further move while the question is open: taken back when its distance is known and the browser is where
        // the gate counts from; else held, and the gate settles after the answer.
        if (to !== null && to !== current && !disturbed && !unknownOpen) void goBackTo(to);
        else if (to !== current || unknownOpen) disturbed = true;
        return;
      }
      held = true;
      const fromUrl = here;
      const fromState = hereState;
      if (to === null) {
        // The browser stays on the new entry while the person is asked.
        unknownOpen = true;
        void confirmLeaving(left).then((ok) => {
          unknownOpen = false;
          answered();
          settle(ok, fromUrl, fromState);
        });
        return;
      }
      const delta = to - current;
      void goBackTo(to)
        .then(() => confirmLeaving(left))
        .then((ok) => {
          if (answered()) return settle(ok, fromUrl, fromState);
          if (ok) h.go(delta);
        });
    },
    true,
  );
  // While a question is open, no hash change reaches the app: those of the stopped move, of its undoing and of any
  // held move (each follows its `popstate` as a task, and the question waits for the undoing).
  window.addEventListener(
    "hashchange",
    (e) => {
      if (!telling && held) e.stopImmediatePropagation();
    },
    true,
  );
}

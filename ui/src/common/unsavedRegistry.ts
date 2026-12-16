import { confirmDialog } from "./dialogs";

/**
 * The forms that have unsaved text, and the one navigation gate in front of them (CAN-11). Each form with a Save
 * button registers one entry (see `useUnsavedGuard`) with the scope it lives in. Every move the person starts names
 * the scopes it leaves and asks about the dirty forms in those scopes only: in-app moves through `navigate`, the
 * browser's own (Back, Forward, a link, a typed address) through the `popstate` gate that `installNavigationGate`
 * puts in front of the app's listeners. Moves the app makes itself (a first load, a reveal after a paste, the version
 * a saved dialog opens) do not go through the gate.
 */

/**
 * Where a form lives, which says which moves leave it:
 * - `diagram`: the details and side panels of the diagram on screen and its selection (note edits, panel forms);
 *   left by another diagram, another model version, or a cleared selection.
 * - `dialog`: a modal dialog; left by its own close, and by a move to another diagram, version or page (reached
 *   through the browser, or a click past the dialog).
 * - `page:<name>`: a page over the diagram or a page of the server (`page:decisions`, `page:import`,
 *   `page:credentials`); left when that page closes or shows something else.
 */
export type GuardScope = "diagram" | "dialog" | `page:${string}`;
/** The scopes a move leaves; `"*"`: everything on screen (another project or page of the server). */
export type Leaves = readonly (GuardScope | "*")[];

export interface GuardEntry {
  scope: GuardScope;
  /** Has unsaved changes, and they were not discarded already. */
  isDirty(): boolean;
  message(): string;
  /** The person chose Discard: stop counting as unsaved (until the form changes again), and close or reset the form. */
  discard(): void;
}

const entries = new Set<GuardEntry>();

export function registerGuard(e: GuardEntry): () => void {
  entries.add(e);
  return () => void entries.delete(e);
}

const dirtyIn = (leaves: Leaves): GuardEntry[] => [...entries].filter((e) => (leaves.includes("*") || leaves.includes(e.scope)) && e.isDirty());

/** The scope of a page over the diagram (`decisions/0003` is the decisions page), or null for none. */
export const pageScope = (page: string | null): GuardScope | null => (page ? `page:${page.split("/")[0]}` : null);

let asking: Promise<boolean> | null = null;
/** "Discard your unsaved changes?" One question at a time: a second asker while it is open gets the same answer. */
export function askDiscard(message: string): Promise<boolean> {
  asking ??= confirmDialog({ title: "Discard your unsaved changes?", message, confirmLabel: "Discard", danger: true }).finally(() => (asking = null));
  return asking;
}

/** Ask about the unsaved forms in the scopes being left (one question for all of them); on Discard they are discarded. True when the move may go on. */
export async function confirmLeave(leaves: Leaves): Promise<boolean> {
  const first = dirtyIn(leaves)[0];
  if (!first) return true;
  if (!(await askDiscard(first.message()))) return false;
  for (const e of dirtyIn(leaves)) e.discard();
  return true;
}

/** A move the person started, leaving `leaves`: runs `go` at once when nothing there is unsaved, else after a Discard (and not at all on Cancel). */
export function navigate(leaves: Leaves, go: () => void): void {
  if (dirtyIn(leaves).length === 0) return go();
  void confirmLeave(leaves).then((ok) => ok && go());
}

/** What an address shows: a page of the server (`hub`), or a project's diagram with its version and page. */
interface View {
  hub: string | null;
  project: string | null;
  key: string | null;
  version: string;
  page: string | null;
}
function viewOf(href: string): View {
  const hash = new URL(href).hash;
  const m = /^#\/d\/([^?]+)(?:\?(.*))?$/.exec(hash);
  const bare = /^#\/(decisions(?:\/[^?]*)?)(?:\?(.*))?$/.exec(hash);
  if (!m && !bare && hash.length > 1) return { hub: hash.split("?")[0], project: null, key: null, version: "", page: null };
  const q = new URLSearchParams(m?.[2] ?? bare?.[2] ?? "");
  return { hub: null, project: q.get("pr"), key: m?.[1] ?? null, version: `${q.get("m") || "main"}|${q.get("c") ?? ""}`, page: q.get("p") || bare?.[1] || null };
}
/** The scopes a move between two addresses leaves (the testing mode alone leaves nothing). */
export function leavesBetween(from: string, to: string): Leaves {
  const a = viewOf(from);
  const b = viewOf(to);
  if (a.hub !== null || b.hub !== null) return a.hub === b.hub ? [] : ["*"];
  if (a.project !== b.project) return ["*"];
  const out: (GuardScope | "*")[] = [];
  const otherVersion = a.version !== b.version;
  if (a.key !== b.key || otherVersion) out.push("diagram", "dialog");
  const page = pageScope(a.page);
  if (page && (a.page !== b.page || (otherVersion && page === "page:decisions"))) out.push(page);
  return out;
}

type Indexed = { dpIdx?: unknown };
const indexOf = (s: unknown): number | null => (s && typeof s === "object" && typeof (s as Indexed).dpIdx === "number" ? ((s as Indexed).dpIdx as number) : null);
const withIndex = (s: unknown, i: number): unknown => (s === null || s === undefined ? { dpIdx: i } : typeof s === "object" ? { ...s, dpIdx: i } : s);

/**
 * The browser's own moves within the app. Every history entry carries its place (`dpIdx` in `history.state`: set by
 * wrapping `pushState`/`replaceState`, and on every entry the gate arrives at, with its URL and state kept), so a
 * `popstate` knows how far it went. A move that leaves dirty forms is stopped before the app's listeners see it (a
 * capture listener installed before the app renders) and its hash changes never reach the app; then:
 * - Its distance known (a tagged entry, or a new entry the browser reports as a push: a typed hash, a link): it is
 *   undone with `history.go(-delta)`, the person is asked with the address back on what the screen shows, and on
 *   Discard it is done again with `history.go(delta)` (the discarded forms no longer count, so it passes).
 * - Its distance not known (an entry no gate tagged, reached by Back or Forward in a browser without the Navigation
 *   API): it is not undone. The person is asked with the new address already showing; on Discard the app is told of
 *   the move (the `popstate` and `hashchange` it did not see), on Cancel the address of what the screen shows is
 *   pushed as a new entry. No other entry is ever rewritten.
 * While a question is open, a further Back or Forward is taken back without a second question. Install once.
 */
export function installNavigationGate(): void {
  const h = window.history;
  const push = h.pushState.bind(h);
  const replace = h.replaceState.bind(h);
  let current = indexOf(h.state) ?? 0;
  if (indexOf(h.state) === null) replace(withIndex(h.state, current), "");
  /** The address the app was last allowed to see, and that entry's state. */
  let here = window.location.href;
  let hereState: unknown = h.state;
  h.pushState = (s, unused, url) => {
    push(withIndex(s, ++current), unused, url);
    here = window.location.href;
    hereState = h.state;
  };
  h.replaceState = (s, unused, url) => {
    replace(withIndex(s, current), unused, url);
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
  /** Hash changes not to pass on (`old new`): those of stopped moves and of their undoing. */
  const swallow: string[] = [];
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
  /**
   * The person answered: the gate opens at once. The hash changes of the stop and of its undoing fired long before
   * (each follows its `popstate` as a task, and the question waited for the undoing), so none is left to swallow.
   */
  const answered = () => {
    held = false;
    swallow.length = 0;
  };

  window.addEventListener(
    "popstate",
    (e) => {
      if (telling) return;
      const there = window.location.href;
      const tagged = indexOf(e.state);
      const known = tagged !== null || pushed;
      const to = tagged ?? current + 1;
      if (tagged === null) replace(withIndex(e.state, to), "");
      // The browser is back where the screen is: the end of taking a move back.
      if (back && to === current) {
        e.stopImmediatePropagation();
        back.done();
        return;
      }
      const leaves = leavesBetween(here, there);
      if (!held && (to === current || dirtyIn(leaves).length === 0)) {
        current = to;
        here = there;
        hereState = h.state;
        return;
      }
      e.stopImmediatePropagation();
      if (there !== here) swallow.push(`${here} ${there}`, `${there} ${here}`);
      if (held) {
        // A further move while a question is open: taken back, no second question.
        if (known && to !== current) void goBackTo(to);
        return;
      }
      held = true;
      if (!known) {
        // The browser stays on the new entry while the person is asked; further moves are measured from it.
        const from = here;
        const fromState = hereState;
        const state = h.state as unknown;
        current = to;
        void confirmLeave(leaves).then((ok) => {
          answered();
          if (!ok) return h.pushState(fromState, "", from);
          here = there;
          hereState = state;
          telling = true;
          try {
            window.dispatchEvent(new PopStateEvent("popstate", { state }));
            window.dispatchEvent(new HashChangeEvent("hashchange", { oldURL: from, newURL: there }));
          } finally {
            telling = false;
          }
        });
        return;
      }
      const delta = to - current;
      void goBackTo(to)
        .then(() => confirmLeave(leaves))
        .then((ok) => {
          answered();
          if (ok) h.go(delta);
        });
    },
    true,
  );
  window.addEventListener(
    "hashchange",
    (e) => {
      if (telling) return;
      const i = swallow.indexOf(`${e.oldURL} ${e.newURL}`);
      if (i < 0) return;
      swallow.splice(i, 1);
      e.stopImmediatePropagation();
    },
    true,
  );
}

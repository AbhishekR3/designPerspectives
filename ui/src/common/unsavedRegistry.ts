import { confirmDialog } from "./dialogs";

/**
 * The forms that have unsaved text, and the one navigation gate in front of them (CAN-11). Each form with a Save
 * button registers one entry (see `useUnsavedGuard`). Every move the person starts asks here first: in-app moves
 * through `navigate`, and the browser's own (Back, Forward, a link, a typed address) through the `popstate` gate
 * that `installNavigationGate` puts in front of the app's listeners.
 */
export interface GuardEntry {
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

export const anyUnsaved = (): boolean => [...entries].some((e) => e.isDirty());

let asking: Promise<boolean> | null = null;
/** "Discard your unsaved changes?" One question at a time: a second asker while it is open gets the same answer. */
export function askDiscard(message: string): Promise<boolean> {
  asking ??= confirmDialog({ title: "Discard your unsaved changes?", message, confirmLabel: "Discard", danger: true }).finally(() => (asking = null));
  return asking;
}

/** Ask about the unsaved forms (one question for all of them); on Discard they are discarded. True when the app may move on. */
export async function confirmLeaveAll(): Promise<boolean> {
  const first = [...entries].find((e) => e.isDirty());
  if (!first) return true;
  if (!(await askDiscard(first.message()))) return false;
  for (const e of [...entries]) if (e.isDirty()) e.discard();
  return true;
}

/** A move the person started (another diagram, page or mode): runs `go` at once when nothing is unsaved, else after a Discard. */
export function navigate(go: () => void): void {
  if (!anyUnsaved()) return go();
  void confirmLeaveAll().then((ok) => ok && go());
}

type Indexed = { dpIdx?: unknown };
const indexOf = (s: unknown): number | null => (s && typeof s === "object" && typeof (s as Indexed).dpIdx === "number" ? ((s as Indexed).dpIdx as number) : null);
const withIndex = (s: unknown, i: number): unknown => (s === null || s === undefined ? { dpIdx: i } : typeof s === "object" ? { ...s, dpIdx: i } : s);

/**
 * The browser's own moves within the app. Every history entry carries its place (`dpIdx` in `history.state`, set by
 * wrapping `pushState`/`replaceState`), so a `popstate` knows how far it went. With unsaved text the move is stopped
 * before the app's listeners see it (a capture listener installed before the app renders), undone with
 * `history.go(-delta)`, and the person is asked; on Discard it is done again with `history.go(delta)`. No entry is
 * rewritten, and the hash changes of a stopped move and of its undoing never reach the app. Install once.
 */
export function installNavigationGate(): void {
  const h = window.history;
  const push = h.pushState.bind(h);
  const replace = h.replaceState.bind(h);
  let current = indexOf(h.state) ?? 0;
  if (indexOf(h.state) === null) replace(withIndex(h.state, current), "");
  /** The address the app was last allowed to see. */
  let here = window.location.href;
  h.pushState = (s, unused, url) => {
    push(withIndex(s, ++current), unused, url);
    here = window.location.href;
  };
  h.replaceState = (s, unused, url) => {
    replace(withIndex(s, current), unused, url);
    here = window.location.href;
  };

  /** The `popstate` of the move back after a stopped one: swallowed, then the question is asked. */
  let undoing: (() => void) | null = null;
  /** The move done again after a Discard: let through once. */
  let replaying = false;
  /** A question from this gate is open: a further Back or Forward is undone without a second question. */
  let held = false;
  /** Hash changes not to pass on (`old new`): those of a stopped move and of its undoing. */
  const swallow: string[] = [];

  /** Undo a move of `delta` entries; resolves once the browser is back (or after a second, if it never says so). */
  const undo = (delta: number): Promise<void> =>
    new Promise((resolve) => {
      const there = window.location.href;
      if (there !== here) swallow.push(`${here} ${there}`, `${there} ${here}`);
      const done = () => {
        clearTimeout(timer);
        if (undoing === done) undoing = null;
        resolve();
      };
      const timer = setTimeout(done, 1000);
      undoing = done;
      h.go(-delta);
    });
  /** After the hash change events of a stop and its undoing have fired (they follow their `popstate` as tasks). */
  const settled = () => new Promise<void>((resolve) => setTimeout(() => ((swallow.length = 0), resolve()), 0));

  window.addEventListener(
    "popstate",
    (e) => {
      // An entry without a place is new: a hash typed in the address bar or a link followed, one after this one.
      const to = indexOf(e.state) ?? current + 1;
      if (undoing) {
        e.stopImmediatePropagation();
        undoing();
        return;
      }
      const delta = to - current;
      if (replaying || delta === 0 || (!held && !anyUnsaved())) {
        replaying = false;
        current = to;
        if (indexOf(e.state) === null) replace(withIndex(e.state, to), "");
        here = window.location.href;
        return;
      }
      e.stopImmediatePropagation();
      if (held) {
        void undo(delta);
        return;
      }
      held = true;
      void undo(delta)
        .then(confirmLeaveAll)
        .then(async (ok) => {
          await settled();
          held = false;
          if (!ok) return;
          replaying = true;
          setTimeout(() => (replaying = false), 1000);
          h.go(delta);
        });
    },
    true,
  );
  window.addEventListener(
    "hashchange",
    (e) => {
      const i = swallow.indexOf(`${e.oldURL} ${e.newURL}`);
      if (i < 0) return;
      swallow.splice(i, 1);
      e.stopImmediatePropagation();
    },
    true,
  );
}

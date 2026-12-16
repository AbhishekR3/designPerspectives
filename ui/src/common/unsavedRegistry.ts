/**
 * The forms that have unsaved text (CAN-11). Each form with a Save button registers one entry (see `useUnsavedGuard`);
 * in-app navigation asks the entries before it moves away (a Modal asks through its own `guard`).
 */
export interface GuardEntry {
  isDirty(): boolean;
  /** Resolves true at once when nothing is unsaved, else after asking the person; false means stay. */
  confirmLeave(): Promise<boolean>;
}

const entries = new Set<GuardEntry>();

export function registerGuard(e: GuardEntry): () => void {
  entries.add(e);
  return () => void entries.delete(e);
}

export const anyUnsaved = (): boolean => [...entries].some((e) => e.isDirty());

/** Ask about the unsaved forms (one question for all of them); true when the app may move on. */
export async function confirmLeaveAll(): Promise<boolean> {
  const dirty = [...entries].find((e) => e.isDirty());
  return dirty ? dirty.confirmLeave() : true;
}

/**
 * In-app moves that are not a click handler: a hash change (Back/Forward, a link, a typed URL) with unsaved text
 * is undone first, the person is asked, and the change is replayed when they agree. Install once.
 */
export function installHashGuard(): () => void {
  let replaying = false;
  const onHash = (e: HashChangeEvent) => {
    if (replaying || !anyUnsaved()) return;
    e.stopImmediatePropagation();
    const target = e.newURL;
    const previous = e.oldURL;
    window.history.replaceState(window.history.state, "", previous);
    void confirmLeaveAll().then((ok) => {
      if (!ok) return;
      replaying = true;
      window.history.replaceState(window.history.state, "", target);
      window.dispatchEvent(new HashChangeEvent("hashchange", { oldURL: previous, newURL: target }));
      replaying = false;
    });
  };
  // Capture phase on window and installed before the app's own listeners, so a refused change never reaches them.
  window.addEventListener("hashchange", onHash, true);
  return () => window.removeEventListener("hashchange", onHash, true);
}

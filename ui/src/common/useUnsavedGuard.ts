import { createContext, useContext, useEffect, useRef } from "react";
import { askDiscard, registerGuard, unsavedChanged, type GuardEntry, type GuardScope } from "./unsavedRegistry";

interface GuardOptions {
  /** Where the form lives: which moves leave it (see `GuardScope`). */
  scope: GuardScope;
  /** What the text is about (`decision:0003`): when that is gone, there is nothing to save it to (`unsavedAbout`). */
  about?: string;
  /** The line under "Discard your unsaved changes?". */
  message?: string;
  /** What to do about it, for a field with no Save button (Ctrl/Cmd+S says it); left out, that is "Use its Save button." */
  fix?: string;
  /** Ctrl/Cmd+S saves the form with this, wherever the focus is. Left out, the key only says what is not saved. */
  save?(): void;
  /**
   * Called when the person discards the changes to move elsewhere (the navigation gate), so a form that stays on
   * screen does not keep the discarded text: a dialog closes, a form resets to its saved values. Not called by the
   * form's own `confirmLeave`, whose caller closes the form itself.
   */
  onDiscard?(): void;
}

/** Brings the place of a form into sight, where something can hide it while it stays mounted (a tab that is not shown). */
export const RevealContext = createContext<(() => void) | null>(null);

/**
 * One guard for every form with a Save button (CAN-11): while `dirty`, the browser warns before a reload or closing
 * the tab, and every move the person starts that leaves the form's scope (another diagram or page, Back, closing the
 * dialog the form is in) asks first, through the navigation gate in `unsavedRegistry`. Returns `confirmLeave()` for the form's own
 * Cancel and close buttons: true at once when nothing is unsaved, else the answer to "Discard your unsaved changes?".
 * Once discarded, the form no longer counts as unsaved until it is clean again (saved or reset) and changes anew.
 */
export function useUnsavedGuard(dirty: boolean, { scope, about, message = "This form has changes that are not saved.", fix, save, onDiscard }: GuardOptions): () => Promise<boolean> {
  // Every field is read when the gate asks, so a form that changes its scope, message or reset is asked about as it is now.
  const reveal = useContext(RevealContext);
  const state = useRef({ dirty, scope, about, message, fix, save, onDiscard, reveal });
  state.current = { dirty, scope, about, message, fix, save, onDiscard, reveal };
  const discarded = useRef(false);
  const entry = useRef<(GuardEntry & { confirmLeave(): Promise<boolean> }) | null>(null);
  entry.current ??= {
    get scope() {
      return state.current.scope;
    },
    about: () => state.current.about,
    isDirty: () => state.current.dirty && !discarded.current,
    message: () => state.current.message,
    fix: () => state.current.fix,
    save: () => state.current.save,
    reveal: () => state.current.reveal?.(),
    discard: () => {
      discarded.current = true;
      state.current.onDiscard?.();
    },
    confirmLeave: async () => {
      if (!entry.current!.isDirty()) return true;
      const ok = await askDiscard(state.current.message);
      if (ok) discarded.current = true;
      return ok;
    },
  };
  useEffect(() => registerGuard(entry.current!), []);
  // Clean again (saved, or reset after a Discard): its next change counts as unsaved again.
  useEffect(() => {
    if (!dirty) discarded.current = false;
    unsavedChanged();
  }, [dirty]);
  useEffect(() => {
    if (!dirty) return;
    const on = (e: BeforeUnloadEvent) => {
      if (entry.current!.isDirty()) e.preventDefault();
    };
    window.addEventListener("beforeunload", on);
    return () => window.removeEventListener("beforeunload", on);
  }, [dirty]);
  return entry.current.confirmLeave;
}

/** True while `value` differs from what it was when the form opened (compared as JSON). */
export function useChanged(value: unknown): boolean {
  const first = useRef<string | null>(null);
  const now = JSON.stringify(value);
  first.current ??= now;
  return now !== first.current;
}

import { useEffect, useRef } from "react";
import { confirmDialog } from "./dialogs";
import { registerGuard, type GuardEntry } from "./unsavedRegistry";

/**
 * One guard for every form with a Save button (CAN-11): while `dirty`, the browser warns before a reload, closing
 * the tab or Back, and dp asks before moving elsewhere in the app (another diagram or page, closing the dialog the
 * form is in). Returns `confirmLeave()` for the form's own Cancel and close buttons: true at once when nothing is
 * unsaved, else the answer to "Discard your unsaved changes?".
 */
export function useUnsavedGuard(dirty: boolean, message = "This form has changes that are not saved."): () => Promise<boolean> {
  const state = useRef({ dirty, message });
  state.current = { dirty, message };
  const asking = useRef<Promise<boolean> | null>(null);
  const entry = useRef<GuardEntry | null>(null);
  entry.current ??= {
    isDirty: () => state.current.dirty,
    confirmLeave: () => {
      if (!state.current.dirty) return Promise.resolve(true);
      // A second Escape or click while the question is open gets the same answer.
      asking.current ??= confirmDialog({ title: "Discard your unsaved changes?", message: state.current.message, confirmLabel: "Discard", danger: true }).finally(() => (asking.current = null));
      return asking.current;
    },
  };
  useEffect(() => registerGuard(entry.current!), []);
  useEffect(() => {
    if (!dirty) return;
    const on = (e: BeforeUnloadEvent) => e.preventDefault();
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

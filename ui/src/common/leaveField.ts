import { useState, type RefObject } from "react";

/** Leaves a field and enters it again: a field that saves when it is left saves what is typed, as Tab saves it; other fields ignore it. */
export function saveByLeaving(field: HTMLElement): void {
  field.blur();
  if (field.isConnected) field.focus();
}

/** What is in a field is saved: the browser forgets what was typed before, else its own undo brings an old text back, to be saved as a new edit. */
export function forgetTyped(field: HTMLInputElement): void {
  const { value } = field;
  field.value = "";
  field.value = value;
}

/**
 * Whether a field that saves by itself sent a save since the focus came into it: then Ctrl/Cmd+Z takes that save back (`data-saved`, read by
 * `savedField`). In a field that saved nothing the key would undo an edit that the person made elsewhere.
 */
export function useSavedHere(field: RefObject<HTMLElement | null>): { savedHere: boolean; setSavedHere(yes: boolean): void; left(): void } {
  const [savedHere, setSavedHere] = useState(false);
  // Ctrl/Cmd+S leaves the field and enters it again in one go (`saveByLeaving`): a microtask runs after both.
  const left = () => queueMicrotask(() => document.activeElement !== field.current && setSavedHere(false));
  return { savedHere, setSavedHere, left };
}

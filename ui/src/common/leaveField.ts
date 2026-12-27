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

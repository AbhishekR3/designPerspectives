/** Leaves a field and enters it again: a field that saves when it is left saves what is typed, as Tab saves it; other fields ignore it. */
export function saveByLeaving(field: HTMLElement): void {
  field.blur();
  if (field.isConnected) field.focus();
}

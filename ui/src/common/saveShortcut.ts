import { notify } from "./notify";
import { unsavedMessages } from "./unsavedRegistry";
import { isExport } from "../exportMode";

/**
 * Ctrl/Cmd+S (CAN-12). Every change is saved at once, so the key never saves a document; it saves the text field the
 * person is in, or says why there is nothing to do. Installed once from `main.tsx`, on every page (the hub pages render
 * outside `App`). The code editor handles the key itself and calls `preventDefault`, which this listener respects.
 */

/** What Ctrl/Cmd+S does: the rules in order (see the Wave 27 file, item 7). Pure. */
export function saveShortcutAction(s: { fieldUnsaved: boolean; dirtyMessages: string[]; isExport: boolean }): { kind: "save-field" } | { kind: "info" | "success"; message: string } {
  if (s.fieldUnsaved) return { kind: "save-field" };
  if (s.dirtyMessages.length > 0) {
    const more = s.dirtyMessages.length - 1;
    return { kind: "info", message: `${s.dirtyMessages[0]} Use its Save button.${more > 0 ? ` (and ${more} more)` : ""}` };
  }
  if (s.isExport) return { kind: "info", message: "Nothing to save: this is a read-only snapshot." };
  return { kind: "success", message: "Everything is saved; nothing to do" };
}

/** The TextField the focus is in, when it has unsaved text and is not inside a modal dialog. */
function unsavedField(): HTMLElement | null {
  const el = document.activeElement;
  if (!(el instanceof HTMLElement) || el.dataset.unsaved !== "true") return null;
  return el.closest('[aria-modal="true"]') ? null : el;
}

export function installSaveShortcut(): void {
  window.addEventListener("keydown", (e) => {
    if (e.defaultPrevented || !(e.metaKey || e.ctrlKey) || e.altKey || e.key.toLowerCase() !== "s") return;
    e.preventDefault();
    const field = unsavedField();
    const action = saveShortcutAction({ fieldUnsaved: field !== null, dirtyMessages: unsavedMessages(), isExport: isExport() });
    if (action.kind === "save-field") {
      // Leaving and entering the field saves it as Tab does; the field's own check and the server's answer say the rest.
      field?.blur();
      field?.focus();
    } else if (action.kind === "info") notify.info(action.message);
    else notify.success(action.message);
  });
}

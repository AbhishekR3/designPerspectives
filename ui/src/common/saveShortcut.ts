import { saveByLeaving } from "./leaveField";
import { notify } from "./notify";
import { revealUnsaved, unsavedFix, unsavedMessages, unsavedSave } from "./unsavedRegistry";
import { isExport } from "../exportMode";

/**
 * Ctrl/Cmd+S (CAN-12). Every change is saved at once, so the key never saves a document; it saves the text field the
 * person is in, or says why there is nothing to do. Installed once from `main.tsx`, on every page (the hub pages render
 * outside `App`).
 *
 * The listener runs in the capture phase, so a component that keeps its keys to itself (the right-click menu, the in-place
 * rename of a box) cannot let the browser's Save dialog through. An element that saves with the key itself is marked
 * `data-own-save` and left alone: the code editor, which saves to the draft, and the open part of a decision (their handlers call
 * `preventDefault`).
 */

export const NOTHING_TO_SAVE = "Everything is saved; nothing to do";

/** What Ctrl/Cmd+S does: the rules in order (see the Wave 27 file, item 7). `fix`: what to do about the first message, when it is no Save button. Pure. */
export function saveShortcutAction(s: { fieldUnsaved: boolean; dirtyMessages: string[]; fix?: string; isExport: boolean }): { kind: "save-field" } | { kind: "info" | "success"; message: string } {
  if (s.fieldUnsaved) return { kind: "save-field" };
  if (s.dirtyMessages.length > 0) {
    const more = s.dirtyMessages.length - 1;
    return { kind: "info", message: `${s.dirtyMessages[0]} ${s.fix ?? "Use its Save button."}${more > 0 ? ` (and ${more} more)` : ""}` };
  }
  if (s.isExport) return { kind: "info", message: "Nothing to save: this is a read-only snapshot." };
  return { kind: "success", message: NOTHING_TO_SAVE };
}

/** Input types that take no typed text: leaving them saves nothing. */
const NOT_TEXT = new Set(["button", "checkbox", "color", "file", "hidden", "image", "radio", "range", "reset", "submit"]);

/**
 * The text entry the focus is in (an input that takes text, a text area or an editable element), when it is not inside a
 * modal dialog: a dialog's form has its own Save button. Fields that save when they are left are text entries like these:
 * a TextField, a row of a list editor, the in-place rename.
 */
function focusedEntry(): HTMLElement | null {
  const el = document.activeElement;
  if (!(el instanceof HTMLElement) || el.closest('[aria-modal="true"]')) return null;
  if (el instanceof HTMLInputElement) return NOT_TEXT.has(el.type) ? null : el;
  return el instanceof HTMLTextAreaElement || el.isContentEditable ? el : null;
}

export function installSaveShortcut(): void {
  window.addEventListener(
    "keydown",
    (e) => {
      if (!(e.metaKey || e.ctrlKey) || e.altKey || e.key.toLowerCase() !== "s") return;
      if (e.target instanceof Element && e.target.closest("[data-own-save]")) return;
      e.preventDefault();
      const entry = focusedEntry();
      // A TextField marks unsaved text with data-unsaved: its own check and the server's answer say what became of it.
      // Stars show a value that only a click or Enter sets (StarsPick): the key sets nothing there, and says so.
      const stars = !entry && !!document.activeElement?.matches('[role="slider"][data-unsaved="true"]');
      const action = saveShortcutAction({
        fieldUnsaved: entry?.dataset.unsaved === "true",
        dirtyMessages: stars ? ["These stars are not set yet.", ...unsavedMessages()] : unsavedMessages(),
        fix: stars ? "Press Enter to set them." : unsavedFix(),
        isExport: isExport(),
      });
      if (entry) saveByLeaving(entry);
      if (action.kind === "save-field") return;
      const save = action.kind === "info" && !stars && unsavedSave();
      if (save) return save();
      // What the message is about may be on a tab that is not shown.
      if (action.kind === "info" && !stars) revealUnsaved();
      if (action.kind === "info") notify.info(action.message);
      else notify.success(action.message);
    },
    true,
  );
}

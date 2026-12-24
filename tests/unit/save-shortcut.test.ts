/** What Ctrl/Cmd+S does (CAN-12, ui/src/common/saveShortcut.ts): the rules in order for a text field with unsaved text, forms with a Save button of their own, the export and nothing at all; and the messages of the forms with unsaved changes. */

import { afterEach, beforeAll, describe, expect, it } from "vitest";

/*
 * The page's own modules are loaded by a path held in a variable: they are written for the page's build (imports with no
 * file extension), which the one-pass typecheck of the server, the tests and the scripts does not accept when it reads them.
 * The shapes below are what these tests use.
 */
interface GuardEntry {
  scope: string;
  isDirty(): boolean;
  message(): string;
  discard(): void;
}
let saveShortcutAction: (s: { fieldUnsaved: boolean; dirtyMessages: string[]; fix?: string; isExport: boolean }) => { kind: "save-field" } | { kind: "info" | "success"; message: string };
let registerGuard: (e: GuardEntry) => () => void;
let unsavedMessages: () => string[];
beforeAll(async () => {
  const shortcut = "../../ui/src/common/saveShortcut.js";
  const registry = "../../ui/src/common/unsavedRegistry.js";
  ({ saveShortcutAction } = await import(shortcut));
  ({ registerGuard, unsavedMessages } = await import(registry));
});

const none = { fieldUnsaved: false, dirtyMessages: [] as string[], isExport: false };

describe("saveShortcutAction", () => {
  it("saves the field when the text field has unsaved text, and says nothing", () => {
    expect(saveShortcutAction({ ...none, fieldUnsaved: true })).toEqual({ kind: "save-field" });
  });

  it("the field comes first: unsaved text wins over a dirty form and over the export", () => {
    expect(saveShortcutAction({ fieldUnsaved: true, dirtyMessages: ["This form has changes that are not saved."], isExport: true })).toEqual({ kind: "save-field" });
  });

  it("names a form with its own Save button and points at the button", () => {
    expect(saveShortcutAction({ ...none, dirtyMessages: ["This form has changes that are not saved."] })).toEqual({
      kind: "info",
      message: "This form has changes that are not saved. Use its Save button.",
    });
  });

  it("says what to do about a field that has no Save button", () => {
    expect(saveShortcutAction({ ...none, dirtyMessages: ["The limit “Others with a line to it, from” is not saved.", "B"], fix: "Correct it, or press Escape in its field." })).toEqual({
      kind: "info",
      message: "The limit “Others with a line to it, from” is not saved. Correct it, or press Escape in its field. (and 1 more)",
    });
  });

  it("names the first form and counts the others", () => {
    expect(saveShortcutAction({ ...none, dirtyMessages: ["This decision has changes that are not saved.", "This note has changes that are not saved.", "The person is not added."] })).toEqual({
      kind: "info",
      message: "This decision has changes that are not saved. Use its Save button. (and 2 more)",
    });
    expect(saveShortcutAction({ ...none, dirtyMessages: ["A", "B"] })).toEqual({ kind: "info", message: "A Use its Save button. (and 1 more)" });
  });

  it("a dirty form is named in the export too (forms cannot be dirty there, but the rule does not look)", () => {
    expect(saveShortcutAction({ fieldUnsaved: false, dirtyMessages: ["X."], isExport: true })).toEqual({ kind: "info", message: "X. Use its Save button." });
  });

  it("the export says it is a read-only snapshot", () => {
    expect(saveShortcutAction({ ...none, isExport: true })).toEqual({ kind: "info", message: "Nothing to save: this is a read-only snapshot." });
  });

  it("with nothing unsaved it says everything is saved, as a success", () => {
    expect(saveShortcutAction(none)).toEqual({ kind: "success", message: "Everything is saved; nothing to do" });
  });

  it("an empty list of messages is not a dirty form", () => {
    expect(saveShortcutAction({ fieldUnsaved: false, dirtyMessages: [], isExport: false }).kind).toBe("success");
  });
});

describe("unsavedMessages", () => {
  const added: (() => void)[] = [];
  afterEach(() => {
    while (added.length) added.pop()!();
  });
  const guard = (message: string, dirty: boolean, scope = "dialog") => {
    const entry: GuardEntry = { scope, isDirty: () => dirty, message: () => message, discard: () => undefined };
    added.push(registerGuard(entry));
    return entry;
  };

  it("is empty with no form registered", () => {
    expect(unsavedMessages()).toEqual([]);
  });

  it("lists only the forms that have unsaved changes, in the order they registered", () => {
    guard("First form.", true);
    guard("Quiet form.", false);
    guard("Second form.", true, "selection");
    expect(unsavedMessages()).toEqual(["First form.", "Second form."]);
  });

  it("follows the form: a form that becomes clean drops out, one that becomes dirty comes in", () => {
    let dirty = false;
    const e: GuardEntry = { scope: "page:decisions", isDirty: () => dirty, message: () => "This decision has changes that are not saved.", discard: () => undefined };
    added.push(registerGuard(e));
    expect(unsavedMessages()).toEqual([]);
    dirty = true;
    expect(unsavedMessages()).toEqual(["This decision has changes that are not saved."]);
    dirty = false;
    expect(unsavedMessages()).toEqual([]);
  });

  it("reads the message when asked, so a message that changes is read fresh", () => {
    let text = "Before.";
    added.push(registerGuard({ scope: "dialog", isDirty: () => true, message: () => text, discard: () => undefined }));
    expect(unsavedMessages()).toEqual(["Before."]);
    text = "After.";
    expect(unsavedMessages()).toEqual(["After."]);
  });

  it("a form that unregisters is gone", () => {
    const off = registerGuard({ scope: "dialog", isDirty: () => true, message: () => "Gone soon.", discard: () => undefined });
    expect(unsavedMessages()).toEqual(["Gone soon."]);
    off();
    expect(unsavedMessages()).toEqual([]);
  });
});

/** The technology field: a pick from its list is told apart from typing by the change event's input type. */

import { describe, expect, it } from "vitest";
import { isPickedFromList } from "../../ui/src/panels/tagText.js";

describe("a change of a field with a list", () => {
  it("is a pick with no input type or a replacement", () => {
    expect(isPickedFromList(undefined)).toBe(true);
    expect(isPickedFromList("")).toBe(true);
    expect(isPickedFromList("insertReplacementText")).toBe(true);
  });

  it("is typing when typed, deleted, composed, pasted or dropped", () => {
    for (const t of ["insertText", "deleteContentBackward", "insertCompositionText", "insertFromPaste", "insertFromDrop", "historyUndo"]) expect(isPickedFromList(t), t).toBe(false);
  });
});

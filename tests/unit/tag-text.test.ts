/** The technology field: a pick from the list of the browser is told apart from typing by the change event's input type, and what the list of dp's own offers, in which order. */

import { describe, expect, it } from "vitest";
import { isPickedFromList, matching } from "../../ui/src/panels/tagText.js";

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

describe("the names that the list offers", () => {
  const names = ["Oracle Database Schema", "Data Lake", "MySQL", "SQL Server", "PostgreSQL"];

  it("are those that hold what is typed, in any letters, and those that begin with it first", () => {
    expect(matching(names, "sql")).toEqual(["SQL Server", "MySQL", "PostgreSQL"]);
    expect(matching(names, " DATA ")).toEqual(["Data Lake", "Oracle Database Schema"]);
    expect(matching(names, "x")).toEqual([]);
  });

  it("are all of them in their order while nothing is typed", () => {
    expect(matching(names, "  ")).toEqual(names);
  });
});

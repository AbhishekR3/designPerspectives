/** The History page in words (DRF-06, DRF-07): it says that it commits and pushes only to people who can, and marks "visible parts only" on the projects where that is so. */

import { describe, expect, it } from "vitest";
import { pageDoes, seenInPart } from "../../ui/src/common/historyText.js";

const row = (project: string, mayCommit: boolean, partial?: true) => ({ project, git: true, mayCommit, ...(partial ? { partial } : {}) });
const none = new Set<string>();

describe("what the page says it does", () => {
  it("names only what the person may do in a project that is shown", () => {
    const rows = [row("shop", false), row("other", true)];
    expect(pageDoes(rows, new Set(["shop"]))).toBe("This page reads git, and commits and pushes when you ask it to.");
    expect(pageDoes(rows, none)).toBe("This page reads git, and commits when you ask it to.");
    expect(pageDoes([rows[0]!], new Set(["shop"]))).toBe("This page reads git, and pushes when you ask it to.");
  });

  it("only that it reads git to a person who holds neither, and while nothing is known yet", () => {
    expect(pageDoes([row("shop", false)], none)).toBe("This page reads git.");
    // They may push in a project that is not shown now.
    expect(pageDoes([row("shop", false)], new Set(["other"]))).toBe("This page reads git.");
    expect(pageDoes([], none)).toBe("This page reads git.");
    // They may commit, but the project is in no git repository.
    expect(pageDoes([{ ...row("shop", true), git: false }], none)).toBe("This page reads git.");
  });
});

describe("a commit with parts that the person cannot see", () => {
  const rows = [row("shop", false, true), row("other", false)];

  it("shows visible parts only of the project they see a part of, and all of the one they see whole", () => {
    expect(seenInPart({ partial: true }, "shop", rows)).toBe(true);
    expect(seenInPart({ partial: true }, "other", rows)).toBe(false);
  });

  it("no commit without the mark is in part, wherever it is", () => {
    for (const id of ["shop", "other"]) expect(seenInPart({}, id, rows)).toBe(false);
  });
});

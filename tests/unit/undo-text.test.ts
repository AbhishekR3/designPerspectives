/** The words about undoing the apply of a draft: before it, and after an undo or a redo. */
import { describe, expect, it } from "vitest";
import { historyReport, lostApplyText, stepRefusal, undoBefore, undoModelOnly } from "../../ui/src/drafts/undoText.js";
import { APPLIES_KEPT } from "../../src/core/recovery.js";
import type { UndoneApply } from "../../src/shared/types.js";

const applied = (over: Partial<UndoneApply> = {}): UndoneApply => ({ title: "Payments split", draft: "restored", codeRestored: [], codeLeft: [], threadsRestored: 0, ...over });
const left = (n: number) => Array.from({ length: n }, (_, i) => ({ path: `src/f${i}.ts`, reason: "It was changed since." }));

describe("a step that this person may not take", () => {
  const me = { name: "Kim" } as Parameters<typeof stepRefusal>[0]["me"];
  it("says which step it is and which permission it needs, and nothing of a step they may take", () => {
    expect(stepRefusal({ me, stepNeedsApply: ["undo"] }, "undo")).toBe("The last change on main is the apply of a draft. That needs the permission “Apply a draft to main”.");
    expect(stepRefusal({ me, stepNeedsApply: ["redo"] }, "redo")).toBe("The change to do again is the apply of a draft. That needs the permission “Apply a draft to main”.");
    expect(stepRefusal({ me, stepNeedsApply: ["undo"] }, "redo")).toBeNull();
    expect(stepRefusal({ me }, "undo")).toBeNull();
  });
});

describe("after an undo", () => {
  it("says what came back, and offers the draft", () => {
    const r = historyReport("undo", applied({ codeRestored: ["a", "b", "c"], threadsRestored: 2 }));
    expect(r.text).toBe('The apply of "Payments split" is undone.\nThe draft is back, and so are 3 code files and 2 comments.');
    expect(r).toMatchObject({ stays: true, offersDraft: true });
  });
  it("says that a commit dP made stays, and keeps the notice", () => {
    const r = historyReport("undo", applied({ draft: "kept", commit: "1a2b3c4d5e" }));
    expect(r.text).toContain("The commit 1a2b3c4 stays. What undo wrote is a new change that is not committed yet.");
    expect(r.stays).toBe(true);
  });
  it("says nothing of the commit after a redo, which writes again what the commit holds", () => {
    expect(historyReport("redo", applied({ draft: "removed", commit: "1a2b3c4d5e" }))).toEqual({ text: 'The draft "Payments split" is applied again.', stays: false, offersDraft: false });
  });
  it("counts one and none", () => {
    expect(historyReport("undo", applied({ codeRestored: ["a"] })).text).toContain("The draft is back, and so is 1 code file.");
    expect(historyReport("undo", applied({ threadsRestored: 1 })).text).toContain("and so is 1 comment.");
    expect(historyReport("undo", applied()).text).toContain("\nThe draft is back.");
  });
  it("names the first files that were left, then counts the rest", () => {
    const r = historyReport("undo", applied({ codeLeft: left(5), note: "Where the old text is." }));
    expect(r.text.split("\n").slice(2)).toEqual([
      "5 code files were left as they are:",
      "src/f0.ts: It was changed since.",
      "src/f1.ts: It was changed since.",
      "src/f2.ts: It was changed since.",
      "And 2 more.",
      "Where the old text is.",
    ]);
    expect(r.stays).toBe(true);
  });
  it("leaves a missing draft to the note, and says it when there is none", () => {
    const r = historyReport("undo", applied({ draft: "missing", threadsRestored: 2, note: "The copy is not there any more." }));
    expect(r.text).toBe('The apply of "Payments split" is undone.\n2 comments are back.\nThe copy is not there any more.');
    expect(r).toMatchObject({ stays: true, offersDraft: false });
    expect(historyReport("undo", applied({ draft: "missing" })).text).toContain("The draft is not back.");
  });
  it("says of an import applied in part that the draft stayed, and goes by itself", () => {
    const r = historyReport("undo", applied({ draft: "kept", threadsRestored: 1 }));
    expect(r.text).toBe('The apply of "Payments split" is undone.\nThe draft stayed, and what was accepted is back in its review.\n1 comment is back too.');
    expect(r).toMatchObject({ stays: false, offersDraft: false });
  });
});

describe("after a redo", () => {
  it("is one sentence, unless something was left", () => {
    expect(historyReport("redo", applied({ draft: "removed", codeRestored: ["a"] }))).toEqual({ text: 'The draft "Payments split" is applied again.', stays: false, offersDraft: false });
    const r = historyReport("redo", applied({ draft: "removed", codeLeft: left(1) }));
    expect(r.text).toContain("1 code file was left as it is:\nsrc/f0.ts: It was changed since.");
    expect(r.stays).toBe(true);
  });
});

describe("after a change outside dP", () => {
  it("says that the apply cannot be undone any more, and where the copy is while there is one", () => {
    const what = 'the apply of draft "Plan"';
    const first = 'Files of the model were changed outside dP, so the apply of draft "Plan" cannot be undone here any more.';
    expect(lostApplyText({ what, before: 0, copy: null, at: 1 })).toBe(first);
    expect(lostApplyText({ what, before: 0, copy: ".dp/trash/apply-3", at: 1 })).toBe(
      `${first}\nA copy of what it took away is in .dp/trash/apply-3. The file apply.json there says how to bring it back by hand.`,
    );
    expect(lostApplyText({ what, before: 1, copy: null, at: 1 })).toContain('so the apply of draft "Plan" and 1 apply before it cannot be undone');
    expect(lostApplyText({ what, before: 2, copy: null, at: 1 })).toContain("and 2 applies before it cannot");
  });
});

describe("in the Apply dialog", () => {
  it("says what Undo brings back", () => {
    expect(undoBefore(false, true).back).toContain("Undo brings back the model, the draft, the code files that nobody changed since and the comments deleted with it, as long as dP keeps running");
    expect(undoBefore(false, false).back).toContain("Undo brings back the model, the draft and the comments deleted with it");
    expect(undoBefore(true, false).back).toContain("the draft as it was");
  });
  it("says first, in a sentence or two, what becomes of the draft", () => {
    expect(undoBefore(false, false).draft).toBe("The draft is then deleted. Undo can bring it back.");
    expect(undoBefore(false, true).draft).toBe("The code edits are written to the code folder and the draft is deleted. Undo can bring back the draft, and the code files that nobody changed since.");
    expect(undoBefore(true, false).draft).toBe("The draft is not deleted.");
    expect(undoBefore(true, true).draft).toBe("The code edits are written to the code folder. The draft is not deleted.");
  });
  it("says that only the last applies can bring a draft back that goes", () => {
    for (const code of [true, false]) expect(undoBefore(false, code).back).toMatch(new RegExp(`no file of the model is changed outside dP, and this is one of the last ${APPLIES_KEPT} applies\\.$`));
    expect(undoBefore(true, false).back).toMatch(/as long as dP keeps running and no file of the model is changed outside dP\.$/); // it stays
    expect(undoBefore(true, false).back).not.toContain("code");
    // The code files come from the copy that only the last applies have, also where the draft stays.
    expect(undoBefore(true, true).back).toMatch(new RegExp(`outside dP\\. The code files that nobody changed since come back too, while this is one of the last ${APPLIES_KEPT} applies\\.$`));
  });
  it("says why only the model will come back", () => {
    expect(undoModelOnly(".dp/trash must be a plain folder")).toBe("Undo will bring back the model and the comments, not the draft or the code files: .dp/trash must be a plain folder.");
    // An import applied in part: its draft stayed, and dp still holds what it was.
    expect(undoModelOnly("the disk is full", true)).toBe("Undo will bring back the model, the draft as it was and the comments, not the code files: the disk is full.");
  });
});

describe("the checklist items an apply made", () => {
  it("are said to go with the undo, and the ones that stay keep the notice on the screen", () => {
    expect(historyReport("undo", applied({ itemsRemoved: 2 })).text).toContain("\nThe 2 checklist items it made are gone too.");
    expect(historyReport("undo", applied({ itemsRemoved: 1 })).text).toContain("The checklist item it made is gone too.");
    const r = historyReport("undo", applied({ draft: "removed", itemsLeft: 1 }));
    expect(r.text).toContain("1 checklist item stays, because somebody changed it.");
    expect(r.stays).toBe(true);
  });
  it("are named before the apply only when it makes some", () => {
    expect(undoBefore(false, false, true).back).toContain("takes away the checklist items this apply makes");
    expect(undoBefore(false, false).back).not.toContain("checklist");
  });
});

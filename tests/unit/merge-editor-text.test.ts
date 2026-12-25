/** Wave 18: the rules and words of "Update from main…": counts, what each choice is called, which choices are sent. */

import { describe, expect, it } from "vitest";
import type { ObjectChange, RebaseOption, RebaseRow } from "../../src/shared/types.js";
import {
  behindWords,
  checkedSide,
  choiceWords,
  choicesKey,
  choose,
  chooseAllOpen,
  countRows,
  effectLines,
  headline,
  leftWords,
  openRows,
  rowState,
  sentChoices,
  updatedNotice,
  updateHelps,
  withoutUnused,
} from "../../ui/src/drafts/mergeEditorText.js";

const option = (take: RebaseOption["take"], more: Partial<RebaseOption> = {}): RebaseOption => ({ take, brings: [], bringsMore: 0, drops: [], dropsMore: 0, ...more });
const change = (what: ObjectChange["change"]): ObjectChange => ({ id: "a", type: "element", kind: "container", name: "A", change: what, fields: [], homeKey: null });
const row = (key: string, more: Partial<RebaseRow> = {}): RebaseRow => ({
  key,
  label: key,
  reasons: ["Changed in both main and the draft, differently."],
  main: change("changed"),
  draft: change("changed"),
  options: [option("draft"), option("main")],
  of: `of-${key}`,
  taken: null,
  open: true,
  ...more,
});
const rule = row("", { options: [], of: "", main: null, draft: null });

describe("counts", () => {
  const rows = [row("el:a", { taken: "main", open: false }), row("el:b"), row("el:c", { open: false }), rule];

  it("counts a row that another choice settled as decided, and a rule apart", () => {
    expect(countRows(rows)).toEqual({ total: 3, decided: 2, open: 1, blocked: 1 });
    expect(openRows(rows).map((r) => r.key)).toEqual(["el:b"]);
    expect(headline(rows)).toBe("2 of 3 decided. 1 thing to change in the draft first.");
    expect(leftWords(rows)).toBe("1 still to decide, 1 thing to change in the draft first");
  });

  it("says when nothing is in conflict or left", () => {
    expect(headline([])).toBe("Nothing is in conflict.");
    expect(leftWords([row("el:a", { open: false, taken: "draft" })])).toBeNull();
    expect(headline([rule])).toBe("1 thing to change in the draft first.");
  });

  it("says where a row stands", () => {
    expect(rows.map(rowState)).toEqual(["Decided", "Not decided", "Settled by another choice", "Change in the draft"]);
  });

  it("says how far main has moved", () => {
    expect(behindWords({ behind: 1, mainChanged: true })).toBe("Main has changed 1 object since this draft was started or last updated.");
    expect(behindWords({ behind: 0, mainChanged: true })).toBe("Only places or styles changed in main since this draft was started or last updated.");
    expect(behindWords({ behind: 0, mainChanged: false })).toBe("Main has not changed since this draft was started or last updated.");
  });
});

describe("choices", () => {
  it("keeps one choice for each row, with the fingerprint of the row it was made on", () => {
    const one = choose({}, row("el:a"), "main");
    const two = choose(choose(one, row("el:b"), "draft"), row("el:a"), "both");
    expect(sentChoices(two)).toEqual([
      { key: "el:a", take: "both", of: "of-el:a" },
      { key: "el:b", take: "draft", of: "of-el:b" },
    ]);
  });

  it("chooses for the open rows that offer the side, and leaves the others", () => {
    const rows = [row("el:a", { open: false, taken: "draft" }), row("el:b"), row("el:c", { options: [option("draft")] }), rule];
    expect(sentChoices(chooseAllOpen({}, rows, "main"))).toEqual([{ key: "el:b", take: "main", of: "of-el:b" }]);
  });

  it("drops the choices whose row is gone", () => {
    const made = choose(choose({}, row("el:a"), "main"), row("el:b"), "draft");
    expect(Object.keys(withoutUnused(made, ["el:b"]))).toEqual(["el:a"]);
    expect(withoutUnused(made, [])).toBe(made);
  });

  it("gives the same key to the same choices in any order, and another to another side", () => {
    const one = choose(choose({}, row("el:a"), "main"), row("el:b"), "draft");
    const other = choose(choose({}, row("el:b"), "draft"), row("el:a"), "main");
    expect(choicesKey(one)).toBe(choicesKey(other));
    expect(choicesKey(choose(one, row("el:a"), "draft"))).not.toBe(choicesKey(one));
  });

  it("shows a choice as made only for the row as it was chosen on", () => {
    const made = choose({}, row("el:a"), "main");
    expect(checkedSide(row("el:a"), made)).toBe("main");
    expect(checkedSide(row("el:a", { of: "other" }), made)).toBeNull();
    expect(checkedSide(row("el:b", { taken: "draft" }), made)).toBe("draft");
  });
});

describe("words", () => {
  it("says what happens where one side removed the object", () => {
    const changed = row("el:a");
    expect([choiceWords(changed, "draft"), choiceWords(changed, "main"), choiceWords(changed, "both")]).toEqual(["Keep the draft's", "Take main's", "Keep both"]);
    const mainRemoved = row("el:a", { main: change("removed") });
    expect([choiceWords(mainRemoved, "draft"), choiceWords(mainRemoved, "main")]).toEqual(["Bring it back, as the draft has it", "Leave it removed, as in main"]);
    const draftRemoved = row("el:a", { draft: change("removed") });
    expect([choiceWords(draftRemoved, "draft"), choiceWords(draftRemoved, "main")]).toEqual(["Keep it removed, as the draft has it", "Keep it, as main has it"]);
  });

  it("names what a choice brings and takes", () => {
    expect(effectLines("el:a", option("draft", { brings: ['Container "B"', 'Container "C"'], bringsMore: 3 }))).toEqual(['Also comes back: Container "B", Container "C" and 3 more']);
    expect(effectLines("el:a", option("main", { drops: ['Relationship "calls"'] }))).toEqual(['Also goes: Relationship "calls"']);
    expect(effectLines("el:a", option("both", { newId: "cache-2" }))).toEqual(["The draft's gets the new ID cache-2.", "Comments stay with main's one."]);
    expect(effectLines("dec:0006-x.md", option("both", { newId: "0007" }))).toEqual(["The draft's gets the new number 0007."]);
  });

  it("says in the notice what got a new number or ID", () => {
    expect(updatedNotice({ renumbered: [{ from: "0006", to: "0007", title: "Cache" }], renamed: [{ from: "cache", to: "cache-2", label: 'Container "Cache"' }], notes: [] })).toBe(
      'The draft has main\'s changes now. Undo puts it back. Decision 0006 "Cache" gets the new number 0007. The draft\'s container "Cache" gets the new ID cache-2.',
    );
  });

  it("adds what nobody was asked about to the notice", () => {
    expect(updatedNotice({ renumbered: [], renamed: [], notes: ["A note.", "Another."] })).toBe("The draft has main's changes now. Undo puts it back. Also: A note. Another.");
  });

  it("offers the update from the Apply dialog only when it can help", () => {
    const model = { label: 'Container "A"', reason: "Changed in both main and the draft, differently." };
    const code = { label: "File src/a.ts", reason: "Changed in the code folder since the draft planned a change to it." };
    expect(updateHelps([code, model])).toBe(true);
    expect(updateHelps([code])).toBe(false);
  });
});

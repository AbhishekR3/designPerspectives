/** The shared option lists of the import interview (COD-17, Wave 15a): sent once per part and named by the fields, read the same way by the page and by the check of a save, and a plan that grows with the folders and not with their square. */

import { describe, expect, it } from "vitest";
import { emptyInterview, mergeInterview } from "../../src/import/interviewState.js";
import { filledCard, listsNamed, optionsOf } from "../../src/shared/interviewOptions.js";
import type { InterviewCard, InterviewField, InterviewOptions, InterviewSection } from "../../src/shared/types.js";
import { cardsOf } from "../../ui/src/pages/interviewText.js";
import { container, files, folders, imports, Interview, modelOf, optionsIn, service, system, type Piece } from "./interviewPlanFixture.js";

const NOW = "2026-12-23T09:00:00.000Z";
const inApp = (...pieces: Piece[]) => new Interview(pieces, { model: modelOf(system("shop"), container("app", ["src"])) });
const fieldsOf = (c: InterviewCard): InterviewField[] => [...c.fields, ...c.choices.flatMap((x) => x.fields ?? [])];
const pick = (c: InterviewCard, key: string): InterviewOptions => {
  const f = fieldsOf(c).find((x) => x.key === key);
  if (f?.kind !== "pick" && f?.kind !== "ticks") throw new Error(`No list: ${key}`);
  return f.options;
};
const cardIn = (s: InterviewSection, id: string): InterviewCard => s.cards.find((c) => c.id === id)!;

describe("an option list", () => {
  const list = [
    { id: "a", label: "A" },
    { id: "b", label: "B" },
  ];

  it("is the field's own, or the section's without what the field leaves out, in its order", () => {
    expect(optionsOf(list, {})).toBe(list);
    expect(optionsOf({ list: "x" }, { x: list })).toBe(list);
    expect(optionsOf({ list: "x", but: "a" }, { x: list })).toEqual([list[1]]);
    expect(optionsOf({ list: "gone" }, { x: list })).toEqual([]);
    expect(optionsOf({ list: "constructor" }, { x: list })).toEqual([]);
  });

  it("is sent once for the components, and each folder's card leaves itself out", () => {
    const i = inApp(folders("src/c", "src/a", "src/b"));
    const s = i.section("c3:app");
    expect(s.lists.components!.map((o) => o.id)).toEqual(["card:c3:src/a", "card:c3:src/b", "card:c3:src/c"]);
    expect(pick(cardIn(s, "c3:src/b"), "which")).toEqual({ list: "components", but: "card:c3:src/b" });
    expect(optionsIn(i.card("c3:src/b"), "part.which")).toEqual(["card:c3:src/a", "card:c3:src/c"]);
    // What is on no list is not named as if it were.
    i.say("c3:src/b", "part", { which: "card:c3:src/a" });
    expect(pick(cardIn(i.section("c3:app"), "c3:src/b"), "which")).toEqual({ list: "components" });
  });

  it("is sent only where a field names it, and every one that is named is sent", () => {
    const i = new Interview([service("api", 1, { folder: "api" }), service("web", 2, { folder: "web" }), files("api/a.ts", "web/a.ts", "tools/a.ts"), folders("api/x", "api/y")], {
      model: modelOf(system("shop"), container("api", ["api"])),
    });
    const { sections } = i.plan();
    expect(sections.length).toBeGreaterThan(3);
    for (const s of sections) expect([s.id, Object.keys(s.lists)]).toEqual([s.id, listsNamed(s.cards)]);
    expect(Object.keys(i.section("c2").lists)).toEqual(["containers", "ends"]);
  });

  it("is the same card on the page for as long as the answer of the server is", () => {
    const i = inApp(folders("src/a", "src/b"));
    const s = i.section("c3:app");
    const page = s.pages.find((p) => p.cards.includes("c3:src/a"))!;
    expect(cardsOf(s, page)).toEqual(page.cards.map((id) => i.card(id)));
    cardsOf(s, page).forEach((c, n) => expect(cardsOf(s, page)[n]).toBe(c));
  });

  it("is what a save is checked against: another folder is taken, the card itself and an unknown one are not", () => {
    const i = inApp(folders("src/a", "src/b"));
    const plan = i.plan();
    const { of } = i.card("c3:src/a");
    const save = (which: string) => mergeInterview(emptyInterview(), { answers: { "c3:src/a": { choice: "part", values: { which }, of } } }, { plan, intake: i.intake, who: "Ann", now: NOW });
    expect(save("card:c3:src/b").errors).toEqual([]);
    for (const no of ["card:c3:src/a", "card:c3:src/x", ""]) expect([no, save(no).errors.map((e) => e.pointer)]).toEqual([no, ["/answers/c3:src~1a/values/which"]]);
  });
});

describe("the size of a plan", () => {
  /** One container with this many component folders, each of which calls the one before it. */
  const plan = (n: number): { bytes: number; sections: InterviewSection[] } => {
    const names = Array.from({ length: n }, (_, k) => `src/part${String(k).padStart(4, "0")}`);
    const { sections } = inApp(folders(...names), ...names.slice(1).map((x, k) => imports(x, names[k]!, 1))).plan();
    return { bytes: JSON.stringify(sections).length, sections };
  };

  it("grows with the folders, not with their square, and stays under 1.5 MB for 400 of them", () => {
    const [few, many] = [plan(100), plan(400)];
    expect(many.sections.at(-1)!.counts.cards.total).toBeGreaterThan(1_000);
    expect(many.bytes).toBeLessThan(1_500_000);
    // Four times the folders: with a list in every card it was thirteen times the size.
    expect(many.bytes / few.bytes).toBeLessThan(4.4);
    // What the page puts together from it is the whole list, less the folder itself.
    const s = many.sections.at(-1)!;
    const c = filledCard(cardIn(s, "c3:src/part0007"), s.lists);
    const which = c.choices.flatMap((x) => x.fields ?? []).find((f) => f.key === "which");
    expect(which?.kind === "pick" && which.options.length).toBe(399);
  });
});

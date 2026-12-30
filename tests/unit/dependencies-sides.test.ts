/** The two sides of the page Dependencies (Wave 38b): what uses an element and what it uses, each neighbour with the lines of that side only, and the words for them. */

import { describe, expect, it } from "vitest";
import { dependenciesPage, emptySide, neighboursOf, SIDE, sideLinesSaid, sidesOf } from "../../ui/src/common/neighbours.js";
import { demoWs } from "./helpers.js";
import { line, linesOf, pageState, part, randomStates } from "./modelTablesFixture.js";

const ELEMENTS = [part("shop"), part("web", "shop"), part("api", "shop"), part("bank"), part("anna"), part("ledger", "bank")];

describe("sidesOf", () => {
  it("a neighbour with lines both ways is on both sides, each with the lines and the counts of that side", () => {
    const lines = [line("shop", "bank"), line("api", "bank"), line("web", "bank"), line("bank", "web"), line("anna", "shop"), line("api", "ledger")];
    const { in: uses, out: used } = sidesOf(neighboursOf(ELEMENTS, lines, "shop"));
    const said = (side: typeof uses) => side.map((n) => [n.id, n.direction, n.direct, n.inside, n.lines.map((l) => l.relationship.id)]);
    expect(said(uses)).toEqual([
      ["anna", "in", 1, 0, ["anna--shop"]],
      ["bank", "in", 0, 1, ["bank--web"]],
    ]);
    expect(said(used)).toEqual([
      ["bank", "out", 1, 2, ["shop--bank", "api--bank", "web--bank"]],
      ["ledger", "out", 0, 1, ["api--ledger"]],
    ]);
  });

  it("an element without a line has nothing on either side", () => {
    expect(sidesOf(neighboursOf(ELEMENTS, [line("web", "api")], "shop"))).toEqual({ in: [], out: [] });
  });

  it("every line of an element is on one side once, under the element at its other end, in the demo and in random models", () => {
    const states = [{ seed: 0, state: pageState(demoWs()) }, ...randomStates(200)];
    let both = 0;
    for (const { seed, state: s } of states)
      for (const { id } of s.elements) {
        const sides = sidesOf(neighboursOf(s.elements, s.relationships, id));
        const shown = (["in", "out"] as const).flatMap((side) =>
          sides[side].flatMap((n) => {
            expect(n.lines.length, `seed ${seed}, ${id}`).toBe(n.direct + n.inside);
            return n.lines.map((l) => {
              const [own, other] = side === "in" ? [l.relationship.destinationId, l.relationship.sourceId] : [l.relationship.sourceId, l.relationship.destinationId];
              expect([l.direction, other, l.via ?? id], `seed ${seed}, ${id}`).toEqual([side, n.id, own]);
              return l.relationship.id;
            });
          }),
        );
        expect(new Set(shown).size, `seed ${seed}, ${id}`).toBe(shown.length);
        expect(shown.length, `seed ${seed}, ${id}`).toBe(linesOf(s, id));
        if (sides.in.some((n) => sides.out.some((m) => m.id === n.id))) both++;
      }
    expect(both).toBeGreaterThan(40);
  });
});

describe("the words", () => {
  const said = (side: "in" | "out") => [
    sideLinesSaid(side, { direct: 1, inside: 0 }, "Shop"),
    sideLinesSaid(side, { direct: 3, inside: 0 }, "Shop"),
    sideLinesSaid(side, { direct: 0, inside: 1 }, "Shop"),
    sideLinesSaid(side, { direct: 0, inside: 2 }, "Shop"),
    sideLinesSaid(side, { direct: 1, inside: 1 }, "Shop"),
    sideLinesSaid(side, { direct: 2, inside: 3 }, "Shop"),
  ];

  it("say how many lines, and how many of them are of the parts inside Shop", () => {
    expect(said("out")).toEqual([
      "1 line",
      "3 lines",
      "1 line from a part inside Shop",
      "2 lines from parts inside Shop",
      "2 lines: 1 direct, 1 from a part inside Shop",
      "5 lines: 2 direct, 3 from parts inside Shop",
    ]);
    expect(said("in")).toEqual([
      "1 line",
      "3 lines",
      "1 line to a part inside Shop",
      "2 lines to parts inside Shop",
      "2 lines: 1 direct, 1 to a part inside Shop",
      "5 lines: 2 direct, 3 to parts inside Shop",
    ]);
  });

  it("the two sides have a name, and an empty one says so; to a person who sees a part only, that they see none", () => {
    expect(SIDE).toEqual({ in: "What uses it", out: "What it uses" });
    expect([emptySide("in", false), emptySide("out", false)]).toEqual(["Nothing uses it.", "It uses nothing."]);
    expect([emptySide("in", true), emptySide("out", true)]).toEqual(["Nothing that you can see uses it.", "It uses nothing that you can see."]);
  });

  it("the page has an address for each element", () => {
    expect(dependenciesPage("api-application")).toBe("dependencies/api-application");
  });
});

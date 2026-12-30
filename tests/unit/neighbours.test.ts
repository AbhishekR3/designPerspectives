/** The neighbours of an element for the Connections tab of its panel: each once, direct and inside counts, directions, order and words. */

import { describe, expect, it } from "vitest";
import type { Relationship } from "../../src/shared/types.js";
import { DIRECTION, linesSaid, neighboursOf, neighboursSaid, placesSaid } from "../../ui/src/common/neighbours.js";

const el = (id: string, parentId: string | null = null, name = id) => ({ id, parentId, name });
const line = (sourceId: string, destinationId: string, description = "uses") => ({ id: `${sourceId}--${destinationId}--${description}`, sourceId, destinationId, description }) as Relationship;

const elements = [el("shop"), el("web", "shop"), el("api", "shop"), el("cart", "api"), el("bank", null, "Bank"), el("ledger", "bank", "Ledger"), el("anna", null, "Anna")];

describe("neighboursOf", () => {
  it("lists each element at the other end once, with the lines that end at the element and at parts inside it", () => {
    const [bank, ...rest] = neighboursOf(elements, [line("shop", "bank", "a"), line("shop", "bank", "b"), line("web", "bank"), line("cart", "bank"), line("api", "bank")], "shop");
    expect(rest).toEqual([]);
    expect(bank).toMatchObject({ id: "bank", name: "Bank", direct: 2, inside: 3, direction: "out" });
    expect(bank!.lines.map((l) => l.via)).toEqual([null, null, "web", "cart", "api"]);
  });

  it("says in, out or both ways, with the incoming lines first", () => {
    const [anna, bank] = neighboursOf(elements, [line("shop", "bank", "pays"), line("bank", "shop", "answers"), line("anna", "web")], "shop");
    expect(anna).toMatchObject({ id: "anna", direction: "in", direct: 0, inside: 1 });
    expect(bank!.direction).toBe("both");
    expect(bank!.lines.map((l) => [l.direction, l.relationship.description])).toEqual([
      ["in", "answers"],
      ["out", "pays"],
    ]);
  });

  it("keeps a system and its own component apart", () => {
    expect(neighboursOf(elements, [line("shop", "bank"), line("shop", "ledger")], "shop").map((n) => n.id)).toEqual(["bank", "ledger"]);
  });

  it("does not count a line within the element", () => {
    expect(neighboursOf(elements, [line("web", "api"), line("cart", "web"), line("web", "web")], "shop")).toEqual([]);
  });

  it("lists the parent when a line runs between the element and its own parent", () => {
    // The model check reports such a line. It is listed, so that it can be deleted here.
    expect(neighboursOf(elements, [line("api", "shop")], "api")).toMatchObject([{ id: "shop", direction: "out", direct: 1, inside: 0 }]);
  });

  it("orders by name, and names an end that is no element by its ID", () => {
    const all = neighboursOf(elements, [line("shop", "zzz"), line("shop", "ledger"), line("shop", "bank"), line("anna", "shop")], "shop");
    expect(all.map((n) => n.name)).toEqual(["Anna", "Bank", "Ledger", "zzz"]);
  });
});

describe("the words", () => {
  it("leaves out what is 0, and says nothing of a single line", () => {
    expect(linesSaid({ direct: 2, inside: 3 })).toBe("2 direct, 3 from parts inside");
    expect(linesSaid({ direct: 1, inside: 1 })).toBe("1 direct, 1 from parts inside");
    expect(linesSaid({ direct: 0, inside: 2 })).toBe("2 from parts inside");
    expect([linesSaid({ direct: 1, inside: 0 }), linesSaid({ direct: 0, inside: 1 })]).toEqual(["", ""]);
  });

  it("counts one and several", () => {
    expect([neighboursSaid(1), neighboursSaid(2), neighboursSaid(0)]).toEqual(["1 neighbour", "2 neighbours", "0 neighbours"]);
    expect([placesSaid(1), placesSaid(4)]).toEqual(["1 place", "4 places"]);
  });

  it("gives each direction a sign and a word", () => {
    expect(Object.values(DIRECTION).map((d) => d.word)).toEqual(["in", "out", "both ways"]);
  });
});

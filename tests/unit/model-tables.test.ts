/** The rows of the page Model (Wave 38b): what is counted for an element, a line, a technology and a flow, the addresses of its tabs, the search, a row that keeps its place while the model changes, and an empty table. */

import { describe, expect, it } from "vitest";
import {
  elementRows,
  emptyTable,
  flowRows,
  followed,
  found,
  lineRows,
  MODEL_TABS,
  modelPage,
  orderOf,
  placed,
  tabOfPage,
  technologyRows,
  type ElementRow,
  type Order,
} from "../../ui/src/common/modelTables.js";
import { neighboursOf, sidesOf } from "../../ui/src/common/neighbours.js";
import { client, demoDir, demoWs, ok } from "./helpers.js";
import { chainOf, flow, flowsOf, line, linesOf, pageState, part, randomStates, type PageState } from "./modelTablesFixture.js";

const state = (elements: PageState["elements"], relationships: PageState["relationships"] = [], flows: PageState["flows"] = []): PageState => ({ elements, relationships, flows, compare: null });
const rowOf = (s: PageState, id: string): ElementRow => elementRows(s).find((r) => r.id === id)!;
/** How many lines the two sides of the page Dependencies show together. */
const onBothSides = (s: PageState, id: string): number =>
  Object.values(sidesOf(neighboursOf(s.elements, s.relationships, id)))
    .flat()
    .reduce((n, neighbour) => n + neighbour.lines.length, 0);

const SHOP = [part("shop"), part("web", "shop"), part("api", "shop"), part("cart", "api", { kind: "component" }), part("bank"), part("ledger", "bank"), part("anna", null, { kind: "person" })];

describe("the addresses of the tabs", () => {
  it("each tab has one of its own and is found by it", () => {
    expect(MODEL_TABS.map(modelPage)).toEqual(["model", "model/lines", "model/technologies", "model/flows"]);
    for (const tab of MODEL_TABS) expect(tabOfPage(modelPage(tab))).toBe(tab);
  });

  it("an address with a tab that dp does not know shows the elements", () => {
    for (const page of ["model/", "model/Lines", "model/lines/", "model/elements/x", "model/flow"]) expect(tabOfPage(page), page).toBe("elements");
  });
});

describe("the rows of the elements", () => {
  it("the state that these tests build is the one that the server sends", async () => {
    const dir = demoDir();
    const sent = await ok(client(dir).get("/api/state"));
    const { elements, relationships, flows } = pageState(demoWs(dir));
    expect(JSON.parse(JSON.stringify({ elements, relationships, flows }))).toEqual({ elements: sent.elements, relationships: sent.relationships, flows: sent.flows });
  });

  it("has one row for each element, in the order of the model, with the name of what it is directly inside", () => {
    expect(elementRows(state(SHOP)).map((r) => [r.id, r.inside])).toEqual([
      ["shop", null],
      ["web", "SHOP"],
      ["api", "SHOP"],
      ["cart", "API"],
      ["bank", null],
      ["ledger", "BANK"],
      ["anna", null],
    ]);
  });

  it("counts the lines of the parts inside an element for it too", () => {
    const s = state(SHOP, [line("cart", "ledger"), line("anna", "web"), line("shop", "bank")]);
    expect(elementRows(s).map((r) => [r.id, r.lines])).toEqual([
      ["shop", 3],
      ["web", 1],
      ["api", 1],
      ["cart", 1],
      ["bank", 2],
      ["ledger", 1],
      ["anna", 1],
    ]);
  });

  it("counts a line between two parts of an element for them and not for it, and one to itself for nobody", () => {
    const s = state(SHOP, [line("web", "cart"), line("api", "api")]);
    expect(["shop", "web", "api", "cart"].map((id) => rowOf(s, id).lines)).toEqual([0, 1, 1, 1]);
  });

  it("counts a line whose other end is gone for the end that is there", () => {
    const s = state(SHOP, [line("cart", "nowhere"), line("nowhere", "web")]);
    expect(["shop", "web", "api", "cart", "bank"].map((id) => rowOf(s, id).lines)).toEqual([2, 1, 1, 1, 0]);
  });

  it("counts a flow once, however many of its steps pass the element or a part inside it", () => {
    const lines = [line("anna", "web"), line("web", "cart"), line("cart", "bank")];
    const s = state(SHOP, lines, [flow("buy", "anna--web", "web--cart", "cart--bank", "web--cart"), flow("ask", "anna--web"), flow("gone", "not-there"), flow("empty")]);
    expect(elementRows(s).map((r) => [r.id, r.flows])).toEqual([
      ["shop", 2],
      ["web", 2],
      ["api", 1],
      ["cart", 1],
      ["bank", 1],
      ["ledger", 0],
      ["anna", 2],
    ]);
  });

  it("the numbers of lines and flows of every element of the demo are those of a slow count, and the lines those that Dependencies shows", () => {
    const s = pageState(demoWs());
    const rows = elementRows(s);
    expect(rows).toHaveLength(s.elements.length);
    for (const r of rows) {
      expect([r.lines, r.flows], r.id).toEqual([linesOf(s, r.id), flowsOf(s, r.id)]);
      expect(onBothSides(s, r.id), r.id).toBe(r.lines);
    }
    expect(rows.filter((r) => r.lines > 1).length).toBeGreaterThan(10);
    expect(rows.filter((r) => r.flows > 1).length).toBeGreaterThan(3);
  });

  it("so they are in random models, with lines to nowhere, into what a part is inside, and to itself", () => {
    const seen = { lines: 0, flows: 0, up: 0, itself: 0, nowhere: 0, oneKey: 0 };
    for (const { seed, state: s } of randomStates(400)) {
      for (const r of elementRows(s)) {
        expect([r.lines, r.flows], `seed ${seed}, ${r.id}`).toEqual([linesOf(s, r.id), flowsOf(s, r.id)]);
        expect(onBothSides(s, r.id), `seed ${seed}, ${r.id}`).toBe(r.lines);
        seen.lines += r.lines;
        seen.flows += r.flows;
      }
      for (const { sourceId: from, destinationId: to } of s.relationships) {
        if (from === to) seen.itself++;
        else if (chainOf(s, from).includes(to) || chainOf(s, to).includes(from)) seen.up++;
        if (to === "nowhere") seen.nowhere++;
      }
      if (new Set(s.flows.map((f) => f.key)).size < s.flows.length) seen.oneKey++;
    }
    for (const [what, n] of Object.entries(seen)) expect(n, what).toBeGreaterThan(40);
  });

  it("takes an owner over from the nearest box around it that has one, and says from which", () => {
    const s = state([
      part("shop", null, { owner: "Shop team" }),
      part("web", "shop"),
      part("api", "shop", { owner: " API team " }),
      part("cart", "api"),
      part("bank"),
      part("ledger", "bank", { owner: "  " }),
    ]);
    expect(elementRows(s).map((r) => [r.id, r.owner, r.ownerFrom])).toEqual([
      ["shop", "Shop team", null],
      ["web", "Shop team", "SHOP"],
      ["api", "API team", null],
      ["cart", "API team", "API"],
      ["bank", "", null],
      ["ledger", "", null],
    ]);
  });

  it("an element inside one that is not there is shown as one that is inside nothing", () => {
    const s = state([part("web", "gone"), part("cart", "web"), part("bank")], [line("cart", "bank")], [flow("pay", "cart--bank")]);
    expect(elementRows(s).map(({ id, inside, owner, ownerFrom, lines, flows }) => ({ id, inside, owner, ownerFrom, lines, flows }))).toEqual([
      { id: "web", inside: null, owner: "", ownerFrom: null, lines: 1, flows: 1 },
      { id: "cart", inside: "WEB", owner: "", ownerFrom: null, lines: 1, flows: 1 },
      { id: "bank", inside: null, owner: "", ownerFrom: null, lines: 1, flows: 1 },
    ]);
  });

  it("ends where elements are inside each other, or one is inside itself", () => {
    const s = state([part("a", "b"), part("b", "a"), part("self", "self"), part("bank")], [line("a", "bank"), line("self", "bank")], [flow("pay", "a--bank", "self--bank")]);
    expect(elementRows(s).map((r) => [r.id, r.inside, r.lines, r.flows])).toEqual([
      ["a", "B", 1, 1],
      ["b", "A", 1, 1],
      ["self", "SELF", 1, 1],
      ["bank", null, 2, 1],
    ]);
    for (const r of elementRows(s)) expect(onBothSides(s, r.id), r.id).toBe(r.lines);
  });
});

describe("the rows of the lines", () => {
  it("names both ends, one that is gone by its ID, and counts the flows that use the line once each", () => {
    const s = state(SHOP, [line("anna", "web"), line("web", "gone")], [flow("buy", "anna--web", "anna--web"), flow("ask", "anna--web"), flow("odd", "nothing")]);
    expect(lineRows(s).map(({ id, from, to, flows }) => [id, from, to, flows])).toEqual([
      ["anna--web", "ANNA", "WEB", 2],
      ["web--gone", "WEB", "gone", 0],
    ]);
  });
});

describe("the rows of the technologies", () => {
  it("counts a technology once for each element and line that has it, the most used first and then by name", () => {
    const s = state(
      [part("a", null, { technologies: ["Go", "SQL", "Go"] }), part("b", null, { technologies: ["Go"] }), part("c", null, { technologies: ["Zig"] })],
      [line("a", "b", { technologies: ["HTTPS", "HTTPS"] }), line("b", "c", { technologies: ["Go", "HTTPS"] }), line("c", "a", { technologies: ["AMQP"] })],
    );
    expect(technologyRows(s)).toEqual([
      { id: "Go", elements: 2, lines: 1 },
      { id: "HTTPS", elements: 0, lines: 2 },
      { id: "AMQP", elements: 0, lines: 1 },
      { id: "SQL", elements: 1, lines: 0 },
      { id: "Zig", elements: 1, lines: 0 },
    ]);
  });

  it("each number is that of the elements and the lines that the tables show for the technology, in the demo", () => {
    const s = pageState(demoWs());
    const rows = technologyRows(s);
    for (const t of rows) {
      expect(t.elements, t.id).toBe(elementRows(s).filter((r) => r.element.technologies.includes(t.id)).length);
      expect(t.lines, t.id).toBe(lineRows(s).filter((r) => r.line.technologies.includes(t.id)).length);
    }
    const written = [...s.elements, ...s.relationships].flatMap((x) => x.technologies);
    expect(rows.map((r) => r.id).sort()).toEqual([...new Set(written)].sort());
    const uses = rows.map((r) => r.elements + r.lines);
    expect(uses).toEqual([...uses].sort((a, b) => b - a));
  });
});

describe("the rows of the flows", () => {
  it("counts the steps, and the elements that they start or end at", () => {
    const s = state(SHOP, [line("anna", "web"), line("web", "gone")], [flow("buy", "anna--web", "web--gone", "anna--web", "nothing"), flow("empty")]);
    expect(flowRows(s).map(({ id, title, steps, parts, names }) => ({ id, title, steps, parts, names }))).toEqual([
      { id: "buy", title: "BUY", steps: 4, parts: 3, names: ["ANNA", "WEB", "gone"] },
      { id: "empty", title: "EMPTY", steps: 0, parts: 0, names: [] },
    ]);
  });

  it("of two flows with one key only the first has a row, which is the one that opens", () => {
    const s = state(SHOP, [line("anna", "web")], [{ ...flow("buy", "anna--web"), title: "First" }, flow("ask"), { ...flow("buy"), title: "Second" }]);
    expect(flowRows(s).map((r) => [r.id, r.title, r.steps])).toEqual([
      ["buy", "First", 1],
      ["ask", "ASK", 0],
    ]);
  });
});

describe("the search", () => {
  it("finds a part of a text, in capitals or not, and takes no notice of spaces around it", () => {
    expect(found("  cArT ", ["The shopping Cart", null])).toBe(true);
    expect(found("cart", ["Web", null, ""])).toBe(false);
    expect(found(" ", [])).toBe(true);
    expect(found("a.t", ["cart"])).toBe(false);
  });
});

describe("the order of the rows", () => {
  const rows = (...ids: string[]): { id: string }[] => ids.map((id) => ({ id }));
  const all = (): boolean => true;
  const none = (): boolean => false;
  const keys = (order: Order, now: readonly { id: string }[], keeps = none): string[] => placed(order, now, keeps).map((p) => p.key);
  /** Sorted the other way round than the model, with only b, c and d shown. */
  const order = orderOf("q", rows("d", "c", "b"), rows("a", "b", "c", "d"));

  it("a save moves no row and takes none away, though the filter would not keep it any more", () => {
    const after = [{ id: "a" }, { id: "b" }, { id: "c", name: "changed" }, { id: "d" }];
    expect(followed(order, after)).toBe(order);
    expect(placed(followed(order, after), after, none).map((p) => p.row)).toEqual([after[3], after[2], after[1]]);
  });

  it("a row that the filter keeps since a save is at the end, and those before it stay", () => {
    expect(keys(order, rows("a", "b", "c", "d"), all)).toEqual(["d", "c", "b", "a"]);
  });

  it("a new part is at the end when the filter keeps it, and not shown when it does not", () => {
    const now = rows("a", "new", "b", "c", "d");
    const next = followed(order, now);
    expect(keys(next, now, (r?: { id: string }) => r?.id === "new")).toEqual(["d", "c", "b", "new"]);
    expect(keys(next, now)).toEqual(["d", "c", "b"]);
  });

  it("a part that was deleted has no row, and the others stay; brought back by undo it has its old place", () => {
    const without = rows("a", "b", "d");
    const next = followed(order, without);
    expect(keys(next, without)).toEqual(["d", "b"]);
    expect(keys(followed(next, rows("a", "b", "c", "d")), rows("a", "b", "c", "d"))).toEqual(["d", "c", "b"]);
  });

  it("a part that gets a new ID keeps its place and its key, once and again", () => {
    const now = rows("a", "b", "checkout", "d");
    const next = followed(order, now);
    expect(placed(next, now, none).map((p) => [p.key, p.row.id])).toEqual([
      ["d", "d"],
      ["c", "checkout"],
      ["b", "b"],
    ]);
    const again = rows("a", "b", "till", "d");
    expect(placed(followed(next, again), again, all).map((p) => [p.key, p.row.id])).toEqual([
      ["d", "d"],
      ["c", "till"],
      ["b", "b"],
      ["a", "a"],
    ]);
  });

  it("two gone or two new at once are not taken for the same part", () => {
    const [twoNew, twoGone] = [rows("a", "b", "x", "y", "d"), rows("a", "x", "d")];
    expect(keys(followed(order, twoNew), twoNew, all)).toEqual(["d", "b", "a", "x", "y"]);
    expect(keys(followed(order, twoGone), twoGone, all)).toEqual(["d", "a", "x"]);
  });

  it("a part that goes while no row of it is shown takes no place away", () => {
    const now = rows("b", "c", "d", "new");
    expect(keys(followed(order, now), now, all)).toEqual(["d", "c", "b", "new"]);
  });

  it("a part that went with one change and one that came with a later one are not the same part", () => {
    // Undo twice: the box added last goes, and then the one deleted before it is there again.
    const without = rows("a", "b", "d");
    const later = rows("a", "b", "back", "d");
    const next = followed(followed(order, without), later);
    expect(keys(next, later)).toEqual(["d", "b"]);
    expect(placed(next, later, all).map((p) => [p.key, p.row.id])).toEqual([
      ["d", "d"],
      ["b", "b"],
      ["a", "a"],
      ["back", "back"],
    ]);
  });

  it("no two rows have one key, also when a new part has the ID that a renamed one had", () => {
    const renamed = followed(order, rows("a", "b", "checkout", "d"));
    const now = rows("a", "b", "checkout", "d", "c");
    const shown = keys(followed(renamed, now), now, all);
    expect(shown).toHaveLength(5);
    expect(new Set(shown).size).toBe(5);
  });

  it("another sort, search or filter works it out again", () => {
    const now = rows("a", "b", "checkout", "d");
    const next = orderOf("other", rows("a", "checkout"), now);
    expect([next.of, keys(next, now)]).toEqual(["other", ["a", "checkout"]]);
  });
});

describe("an empty table", () => {
  it("says that there is none in the model, and to a person who sees a part only that they see none", () => {
    expect(MODEL_TABS.map((t) => emptyTable(t, false).title)).toEqual(["No elements in this model", "No lines in this model", "No technologies in this model", "No flows in this model"]);
    expect(MODEL_TABS.map((t) => emptyTable(t, true).title)).toEqual(["No elements that you can see", "No lines that you can see", "No technologies that you can see", "No flows that you can see"]);
    for (const tab of MODEL_TABS) expect(emptyTable(tab, true).next).toMatch(/\.$/);
  });
});

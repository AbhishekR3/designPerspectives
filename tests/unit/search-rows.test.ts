/** The search of the page while somebody types (Wave 38b, CAN-14, ui/src/common/searchRows.ts): what a part of a word finds at once, that nothing the search before found is lost, which row comes first, the limits and their counts, odd texts, what shows before anything is typed, and the words for nothing found. */

import { beforeAll, describe, expect, it } from "vitest";
import { createElement, createRelationship, updateElement, updateRelationship } from "../../src/core/modelEdits.js";
import type { AppState } from "../../src/shared/types.js";
import { idleGroups, instantGroups, noRows, SEARCH_PAGES, searched, searchIndex, type SearchGroup, type SearchIndex } from "../../ui/src/common/searchRows.js";
import { client, ok } from "./helpers.js";
import { random, shop } from "./visibleFixture.js";

/** The state as the page has it; which diagrams are pinned is said by each test. */
const stateOf = async (dir?: string): Promise<AppState> => ({ ...((await ok(client(dir).get("/api/state"))) as AppState), pinned: [] });
const indexOf = (state: AppState): SearchIndex => searchIndex(state, (kind) => `icon-${kind}`);
const at = (index: SearchIndex, typed: string, hidePages: string[] = []): SearchGroup[] => instantGroups(index, typed, hidePages).groups;
const ids = (groups: readonly SearchGroup[], group: string): string[] => groups.find((g) => g.id === group)?.rows.map((r) => r.id) ?? [];
/** Each row as a reader has it: the group, the name, where it is, what it is and is made with. */
const said = (groups: readonly SearchGroup[]): string[] =>
  groups.flatMap((g) => g.rows.map((r) => [g.title, r.label, r.where, r.technologies?.length ? `${r.kind} · ${r.technologies.join(", ")}` : r.kind].join(" | ")));

let demo: AppState;
let small: AppState;
beforeAll(async () => {
  demo = await stateOf();
  small = await stateOf(
    shop((ws, sc) => {
      updateElement(ws, sc, "api", { description: "Takes the orders of the page", technology: ["Go", "gRPC"] });
      updateRelationship(ws, "page--orders", { technology: ["JSON/HTTPS"] });
    }).root,
  );
});

/** A model of nothing but these names. */
const modelOf = (parts: { elements?: string[]; lines?: [from: number, to: number, label: string][] }): AppState =>
  ({
    ...small,
    elements: (parts.elements ?? []).map((name, i) => ({ ...small.elements[0]!, id: `e${i}`, name, description: "", technologies: [], parentId: null, notes: "" })),
    relationships: (parts.lines ?? []).map(([from, to, description], i) => ({
      ...small.relationships[0]!,
      id: `r${i}`,
      sourceId: `e${from}`,
      destinationId: `e${to}`,
      description,
      technologies: [],
      notes: "",
    })),
    diagrams: [],
    flows: [],
  }) as AppState;

describe("what a part of a word finds at once", () => {
  it("an element by its name, its description and its technology", () => {
    const index = indexOf(small);
    expect(ids(at(index, "aymen"), "elements")).toEqual(["element:payments"]);
    expect(said(at(index, "takes the ord"))).toEqual(["Elements | The api | The shop | Container · Go, gRPC"]);
    expect(ids(at(index, "grp"), "elements")).toEqual(["element:api"]);
  });

  it("a line by its label, its technology and the name of either end, and says from where to where it goes", () => {
    const index = indexOf(small);
    expect(said(at(index, "page to ord").slice(0, 1))).toEqual(["Lines | page to orders | The page → The orders | Line · JSON/HTTPS"]);
    expect(ids(at(index, "json/h"), "lines")).toEqual(["line:page--orders"]);
    // No label says "the bank": both lines are found by their end.
    expect(ids(at(index, "the bank"), "lines").sort()).toEqual(["line:keys--bank", "line:payments--bank"]);
    expect(ids(at(index, "the customer"), "lines")).toEqual(["line:customer--page"]);
  });

  it("a line with no label by its ends, with words in place of the label", () => {
    const state = modelOf({ elements: ["Till", "Bank"], lines: [[0, 1, ""]] });
    expect(said(at(indexOf(state), "till"))).toEqual(["Elements | Till | System landscape | Person", "Lines | No label | Till → Bank | Line"]);
  });

  it("a diagram, a flow and a page, each with where it is and what it is", () => {
    const index = indexOf(small);
    expect(said(at(index, "shop — conta"))).toEqual(["Diagrams | The shop — containers | System landscape | C2 · Container diagram"]);
    expect(said(at(index, "uy"))).toEqual(["Flows | Buy | Starts at The customer | Flow"]);
    expect(said(at(index, "adr"))).toEqual(["Pages | Decisions | Architecture decision records (ADRs) | Page"]);
    expect(at(index, "uy")[0]!.rows[0]!.target).toEqual({ to: "diagram", key: "flow-buy" });
    expect(at(index, "adr")[0]!.rows[0]!.target).toEqual({ to: "page", page: "decisions" });
  });

  it("words that stand in different places of one thing find it, after the things that have the text as it is typed", () => {
    const state = modelOf({ elements: ["Orders of the shop", "Shop orders", "Orders"] });
    expect(ids(at(indexOf(state), "shop orders"), "elements")).toEqual(["element:e1", "element:e0"]);
    expect(ids(at(indexOf(state), " ORDERS   Shop "), "elements")).toEqual(["element:e0", "element:e1"]);
    expect(at(indexOf(state), "shop payments")).toEqual([]);
  });
});

/** The search before this wave: what it matched, in its order, before its limits (10 elements, 5 diagrams, every page). Its pages and their keywords are still those of `SEARCH_PAGES`. */
function before(state: AppState, typed: string) {
  const t = typed.trim().toLowerCase();
  return {
    pages: SEARCH_PAGES.filter((p) => p.label.toLowerCase().includes(t) || p.keywords.some((k) => k.includes(t) || (t.length > 2 && t.includes(k)))).map((p) => `page:${p.page}`),
    elements: state.elements.filter((e) => e.name.toLowerCase().includes(t) || e.description.toLowerCase().includes(t) || e.technologies.some((x) => x.toLowerCase().includes(t))),
    diagrams: state.diagrams.filter((d) => d.title.toLowerCase().includes(t) || d.label.toLowerCase().includes(t)).map((d) => `diagram:${d.key}`),
  };
}

function losesNothing(index: SearchIndex, typed: string): void {
  const { state } = index;
  const old = before(state, typed);
  const { groups, found } = instantGroups(index, typed, []);
  expect(ids(groups, "pages"), typed).toEqual(old.pages);
  const diagrams = ids(groups, "diagrams");
  if (old.diagrams.length > 5)
    expect(
      diagrams.filter((d) => old.diagrams.includes(d)),
      typed,
    ).toHaveLength(5);
  else
    expect(
      old.diagrams.filter((d) => !diagrams.includes(d)),
      typed,
    ).toEqual([]);
  const elements = groups.find((g) => g.id === "elements");
  const shown = elements?.rows.map((r) => r.id) ?? [];
  expect(
    old.elements.filter((e) => !found.has(e.id)),
    typed,
  ).toEqual([]);
  if (!elements?.more)
    expect(
      old.elements.filter((e) => !shown.includes(`element:${e.id}`)).map((e) => e.id),
      typed,
    ).toEqual([]);
  else expect(shown, typed).toHaveLength(10);
  // The first row is as good as the one of before: a name that has the text comes before everything else that has it.
  const t = searched(typed);
  if (old.elements.some((e) => e.name.toLowerCase().includes(t))) expect(elements!.rows[0]!.label.toLowerCase(), typed).toContain(t);
  // No row twice, and no group with nothing in it.
  const all = groups.flatMap((g) => g.rows.map((r) => r.id));
  expect(new Set(all).size, typed).toBe(all.length);
  expect(groups.filter((g) => !g.rows.length)).toEqual([]);
}

describe("what the search before this wave found is still found", () => {
  const wordsOf = (state: AppState): string[] => {
    const texts = [...state.elements.flatMap((e) => [e.name, e.description, ...e.technologies]), ...state.diagrams.flatMap((d) => [d.title, d.label]), ...state.flows.map((f) => f.title)];
    return [...new Set(texts.flatMap((t) => [t, ...t.split(/\s+/)]).filter((t) => t.trim()))];
  };

  it("for every name, technology and word of a description of the demo", () => {
    const index = indexOf(demo);
    const words = wordsOf(demo);
    expect(words.length).toBeGreaterThan(300);
    for (const w of words) losesNothing(index, w);
  });

  it("for texts made at random: pieces of what is there, in any case, two of them together, and letters that mean nothing", () => {
    const index = indexOf(demo);
    const words = wordsOf(demo);
    const next = random(38);
    const n = (below: number): number => Math.floor(next() * below);
    const piece = (): string => {
      const w = words[n(words.length)]!;
      const from = n(w.length);
      return w.slice(from, from + 1 + n(12));
    };
    let hits = 0;
    for (let i = 0; i < 1500; i++) {
      const typed = [piece, () => piece().toUpperCase(), () => `${piece()} ${piece()}`, () => ` ${piece()}  `, () => String.fromCharCode(33 + n(94), 33 + n(94))][n(5)]!();
      if (!typed.trim()) continue;
      losesNothing(index, typed);
      hits += at(index, typed).length ? 1 : 0;
    }
    expect(hits).toBeGreaterThan(500);
  });
});

describe("which row comes first", () => {
  /** The names of which the first row of a group, or of the whole list, is another thing. */
  const others = (index: SearchIndex, things: readonly { name: string; row: string }[], group: string | null): string[] =>
    things.flatMap(({ name, row }) => {
      const groups = at(index, name);
      const first = group === null ? groups[0]?.rows[0] : groups.find((g) => g.id === group)?.rows[0];
      return first?.id === row ? [] : [`${name}: ${first?.label ?? "nothing"} (${first?.kind ?? ""})`];
    });
  const elementsOf = (state: AppState) => state.elements.map((e) => ({ name: e.name, row: `element:${e.id}` }));

  it("a name that is typed in full: its element is the first of the elements, also when a longer name has it too", () => {
    expect(others(indexOf(demo), elementsOf(demo), "elements")).toEqual([]);
  });

  it("a name that is typed in full is what Enter opens: no page stands before it because one of its keywords is in the name", () => {
    expect(others(indexOf(demo), elementsOf(demo), null).filter((o) => o.endsWith("(Page)"))).toEqual([]);
  });

  it("the title of a diagram or a flow that is typed in full: it is the first of its group", () => {
    const index = indexOf(demo);
    expect(
      others(
        index,
        demo.diagrams.map((d) => ({ name: d.title, row: `diagram:${d.key}` })),
        "diagrams",
      ),
    ).toEqual([]);
    expect(
      others(
        index,
        demo.flows.map((f) => ({ name: f.title, row: `diagram:${f.key}` })),
        "flows",
      ),
    ).toEqual([]);
  });

  it("the label of a line that is typed in full: the first line has it", () => {
    const index = indexOf(demo);
    for (const r of demo.relationships) {
      const first = at(index, r.description).find((g) => g.id === "lines")!.rows[0]!;
      expect(first.label.toLowerCase(), r.id).toContain(r.description.toLowerCase());
    }
  });

  it("the groups stand in one order: pages, elements, lines, diagrams, flows", () => {
    const state = modelOf({ elements: ["Notes store"], lines: [[0, 0, "Keeps notes"]] });
    const all = {
      ...state,
      diagrams: [{ ...small.diagrams.find((d) => d.level === "container")!, title: "Notes store — containers", label: "Notes store" }],
      flows: [{ ...small.flows[0]!, title: "Write notes" }],
    };
    expect(at(indexOf(all), "notes").map((g) => [g.id, g.title])).toEqual([
      ["pages", "Pages"],
      ["elements", "Elements"],
      ["lines", "Lines"],
      ["diagrams", "Diagrams"],
      ["flows", "Flows"],
    ]);
  });
});

describe("how many rows a group shows", () => {
  it("ten elements, five lines, and how many more match; every page", () => {
    const state = modelOf({ elements: Array.from({ length: 23 }, (_, i) => `Till ${i}`), lines: Array.from({ length: 8 }, (_, i) => [i, i + 1, `Pays ${i}`]) });
    const { groups, found } = instantGroups(indexOf(state), "till", []);
    expect(groups.map((g) => [g.id, g.rows.length, g.more])).toEqual([
      ["elements", 10, 13],
      ["lines", 5, 3],
    ]);
    // Also what there is no room for is known as found, so that the server's answer does not add it below.
    expect(found.size).toBe(31);
    const pages = at(indexOf(state), "e").find((g) => g.id === "pages")!;
    expect([pages.rows.length > 5, pages.more]).toEqual([true, 0]);
  });

  it("says no number when there is room for all of them", () => {
    const state = modelOf({ elements: Array.from({ length: 10 }, (_, i) => `Till ${i}`), lines: Array.from({ length: 5 }, (_, i) => [i, i + 1, "Pays"]) });
    expect(at(indexOf(state), "till").map((g) => [g.rows.length, g.more])).toEqual([
      [10, 0],
      [5, 0],
    ]);
  });
});

describe("texts of every kind", () => {
  it("a page that is not offered here is not found by its name or by a keyword", () => {
    const index = indexOf(small);
    expect(ids(at(index, "reference"), "pages")).toContain("page:reference");
    expect(ids(at(index, "reference", ["reference"]), "pages")).not.toContain("page:reference");
    expect(ids(at(index, "anti-patterns", ["reference", "review"]), "pages")).toEqual([]);
    for (const { page, label } of SEARCH_PAGES) expect(ids(at(index, label, [page]), "pages"), label).not.toContain(`page:${page}`);
  });

  it("characters with a meaning in patterns stand for themselves", () => {
    const names = ["C++ (old)", "a.b", "50% off", "$& and \\d", "[draft]", "x*y?", "^top$", "one|two", "{n}", "tab\tname"];
    const index = indexOf(modelOf({ elements: names }));
    for (const [i, name] of names.entries()) expect(ids(at(index, name), "elements"), name).toEqual([`element:e${i}`]);
    for (const typed of [".*", "a.c", "(", "\\", "[a-z]", "$&", "x+", "|", "\\w"]) {
      const shown = names.filter((n) => n.toLowerCase().includes(typed.toLowerCase()));
      expect(
        ids(at(index, typed), "elements").map((id) => names[Number(id.slice("element:e".length))]),
        typed,
      ).toEqual(shown);
    }
  });

  it("upper and lower case are the same, and spaces around the text do not count", () => {
    const index = indexOf(demo);
    for (const typed of ["internet banking", "Api", "rest", "Sign In"]) {
      const want = said(at(index, typed));
      expect(want.length).toBeGreaterThan(0);
      for (const same of [typed.toUpperCase(), typed.toLowerCase(), `  ${typed}\t`]) expect(said(at(index, same)), same).toEqual(want);
    }
    expect(searched("  Über UNS ")).toBe("über uns");
    expect(ids(at(indexOf(modelOf({ elements: ["Über uns", "ΣΟΦΙΑ"] })), "ÜBER"), "elements")).toEqual(["element:e0"]);
  });

  it("only spaces is nothing typed", () => {
    for (const typed of ["", " ", "\t \n", "\u00a0"]) expect(searched(typed)).toBe("");
  });

  it("a very long text, one word or hundreds, finds nothing and breaks nothing", () => {
    const index = indexOf(demo);
    for (const typed of ["x".repeat(100_000), "payments zz ".repeat(5000)]) expect(at(index, typed).filter((g) => g.id !== "pages")).toEqual([]);
    // A very long name is found, and shown as it is.
    const long = "Till ".repeat(4000).trim();
    expect(at(indexOf(modelOf({ elements: [long] })), "till")[0]!.rows[0]!.label).toBe(long);
  });
});

describe("before anything is typed", () => {
  const PINS = ["containers-internet-banking-system", "flow-make-a-payment"];
  const idle = (state: AppState, recent: string[], here: string | null): SearchGroup[] => idleGroups(indexOf(state), recent, here);

  it("the pinned diagrams in their order, then those opened last, then the first ten elements", () => {
    const groups = idle({ ...demo, pinned: PINS }, ["components-api-application", "landscape"], "landscape");
    expect(groups.map((g) => [g.title, g.more])).toEqual([
      ["Pinned", 0],
      ["Last opened", 0],
      ["Elements", 0],
    ]);
    expect(ids(groups, "pinned")).toEqual(PINS.map((k) => `diagram:${k}`));
    // The one on screen is not offered.
    expect(ids(groups, "recent")).toEqual(["diagram:components-api-application"]);
    expect(ids(groups, "elements")).toEqual(demo.elements.slice(0, 10).map((e) => `element:${e.id}`));
  });

  it("a diagram that is pinned and was opened last stands there once, and one on screen that is pinned stays", () => {
    const groups = idle({ ...demo, pinned: PINS }, [PINS[1]!, "landscape", PINS[0]!], PINS[0]!);
    expect(ids(groups, "pinned")).toEqual(PINS.map((k) => `diagram:${k}`));
    expect(ids(groups, "recent")).toEqual(["diagram:landscape"]);
  });

  it("a pin and a remembered key that name nothing are left out without a word, and a group of only those is not there", () => {
    const gone = ["containers-gone", "flow-gone", "", "nonsense", "context-api-application", "connector-", "__proto__"];
    const some = idle({ ...demo, pinned: [gone[0]!, PINS[0]!, gone[3]!] }, [...gone, "landscape"], null);
    expect(ids(some, "pinned")).toEqual([`diagram:${PINS[0]}`]);
    expect(ids(some, "recent")).toEqual(["diagram:landscape"]);
    expect(idle({ ...demo, pinned: gone }, gone, null).map((g) => g.id)).toEqual(["elements"]);
  });

  it("every pin shows, however many there are", () => {
    const pinned = demo.diagrams.map((d) => d.key);
    expect(pinned.length).toBeGreaterThan(10);
    expect(idle({ ...demo, pinned }, [], null)[0]).toMatchObject({ rows: { length: pinned.length }, more: 0 });
  });

  it("a model with nothing in it has no group at all", () => {
    expect(idle({ ...modelOf({}), pinned: [] }, ["containers-gone"], null)).toEqual([]);
  });
});

describe("why there is no row", () => {
  it("names the text as it was typed, and says that the model is empty when nothing is", () => {
    expect(noRows("  Zebra x ", false)).toBe("Nothing matches “Zebra x”.");
    expect(noRows("", false)).toBe("This model is empty.");
    expect(noRows("   ", false)).toBe("This model is empty.");
  });

  it("a person who does not see everything is never told that there is nothing", () => {
    expect(noRows("zebra", true)).toBe("Nothing that you can see matches “zebra”.");
    expect(noRows("", true)).toBe("There is nothing in this model that you can see.");
  });
});

it("a line is found in a model that is edited: the lines that a new element got", async () => {
  const state = await stateOf(
    shop((ws) => {
      const id = createElement(ws, { kind: "softwareSystem", name: "Zebra desk" });
      createRelationship(ws, { sourceId: "customer", destinationId: id, description: "Waves at" });
    }).root,
  );
  expect(said(at(indexOf(state), "zebra"))).toEqual([
    "Elements | Zebra desk | System landscape | Software System",
    "Lines | Waves at | The customer → Zebra desk | Line",
    "Diagrams | Zebra desk — context | System landscape | C1 · Context diagram",
    "Diagrams | Zebra desk — containers | System landscape | C2 · Container diagram",
  ]);
});

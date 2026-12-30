/** The page's side of the characteristics table (MOD-14, Wave 9): the rows, sorting, search and their order after a save, the vitality inputs, the expected impact of a decision, the gap overlay, the order of rating saves and the right-click entry. */

import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { AppState, CharacteristicRow, CharacteristicsResponse, Diagram, DiagramNode, ElementSummary, Finding, FindingsResponse, NodeKind, ObjectTarget, Rating } from "../../src/shared/types.js";
import { byGap, type VitalityInput } from "../../src/shared/characteristics.js";
import { COLOURS } from "../../ui/src/colours.js";
import { counts, decodeSpec, encodeSpec, legendItems, matchesFilter, NONE, overlayOf, sameSpec, specExists, specLabel } from "../../ui/src/colourOverlays.js";

/*
 * The page's other modules are loaded by a path held in a variable: they are written for the page's build (imports with no file
 * extension), which the one-pass typecheck of the server, the tests and the scripts does not accept when it reads them.
 * The shapes below are what these tests use.
 */
interface PageRow extends CharacteristicRow {
  part: { id: string; name: string };
  key: string;
  kind: NodeKind;
}
type SortColumn = "part" | "name" | "target" | "rating";
type Sort = { column: SortColumn; descending: boolean } | null;
interface Sources {
  elements: readonly ElementSummary[];
  relationships: { id: string; sourceId: string; destinationId: string }[];
  decisions: Record<string, unknown>[];
  today: string;
  findings: { shown: boolean; data: FindingsResponse | null; error: string | null };
  snapshot: boolean;
}
interface ImpactRow {
  key: number;
  item: string | null;
  asWritten: boolean;
  name: string;
  value: string;
}
interface MenuItem {
  label?: string;
  testId?: string;
  onSelect?: () => void;
}

let modelRows: (data: CharacteristicsResponse, elements: ReadonlyMap<string, ElementSummary>) => PageRow[];
let partRows: (data: CharacteristicsResponse, el: ElementSummary, defs: readonly { name: string; description: string; category?: string }[]) => PageRow[];
let nextSort: (sort: Sort, column: SortColumn) => Sort;
let sortRows: (rows: readonly PageRow[], sort: Sort) => PageRow[];
let hasGap: (r: { gap: number | null; rating?: number; target?: number }) => boolean;
let matches: (r: PageRow, query: string, onlyGaps: boolean) => boolean;
let inOrder: (order: readonly string[], rows: readonly PageRow[], elements: ReadonlyMap<string, ElementSummary>, keep: (r: PageRow) => boolean) => PageRow[];
let insideOf: (elements: readonly ElementSummary[], partId: string | null) => ReadonlySet<string> | null;
let vitalityInput: (from: Sources, partId: string | null) => VitalityInput;
let impactWords: (items: readonly string[]) => string;
let impactRows: (items: readonly string[], names: readonly string[]) => ImpactRow[];
let newImpactRow: (rows: readonly ImpactRow[]) => ImpactRow;
let impactItems: (rows: readonly ImpactRow[]) => string[];
let impactProblem: (row: ImpactRow, rows: readonly ImpactRow[]) => string | null;
let listKey: (rows: string, sort: Sort, query: string, onlyGaps: boolean) => string;
let rowsKey: (version: { model: string; compare: string | null }, defs: readonly { name: string; description: string }[]) => string;
let clickedStars: (own: number | undefined, star: number) => number | null;
let arrowStar: (shown: number | undefined, up: boolean) => number;
let noNumber: (field: { value: string; badInput: boolean }, inputType: string | undefined) => boolean;
let starsAt: (place: number) => number;
let stepStars: (shown: number | undefined, steps: number) => number;
let filledPart: (value: number | undefined) => number;
let starsText: (kind: "current" | "needed", shown: number | undefined, how: { pending: boolean; fromSystem: boolean }) => string;
let ratingsSent: () => Promise<boolean>;
let rateOne: (mutate: (fn: () => Promise<unknown>) => Promise<boolean>, shown: string, id: string, patch: Record<string, unknown>) => Promise<boolean>;
let pageApi: {
  api: {
    updateElement: (id: string, patch: object, at?: { model: string; project: string | null }) => Promise<unknown>;
    characteristics: () => Promise<unknown>;
    uploadAttachment: (file: Blob, name: string) => Promise<unknown>;
    attachmentBlob: (hash: string) => Promise<unknown>;
  };
  setContext(model: string, compare: string | null): void;
  setProject(id: string | null): void;
};
let menuItems: (menu: unknown, context: unknown) => MenuItem[];

beforeAll(async () => {
  const text = "../../ui/src/common/characteristicsText.js";
  const impact = "../../ui/src/common/impactText.js";
  const rate = "../../ui/src/common/rateOne.js";
  const api = "../../ui/src/api.js";
  const menus = "../../ui/src/contextMenus.js";
  ({ modelRows, partRows, nextSort, sortRows, hasGap, matches, inOrder, listKey, rowsKey, insideOf, vitalityInput, clickedStars, arrowStar, noNumber } = await import(text));
  ({ starsAt, stepStars, filledPart, starsText } = await import(text));
  ({ impactWords, impactRows, newImpactRow, impactItems, impactProblem } = await import(impact));
  ({ rateOne, ratingsSent } = await import(rate));
  pageApi = await import(api);
  ({ menuItems } = await import(menus));
});

// ------------------------------------------------------------------ a small model

const element = (id: string, kind: NodeKind, parentId: string | null = null, more: Partial<ElementSummary> = {}): ElementSummary =>
  ({ id, kind, parentId, name: id, external: false, characteristics: [], tags: {}, technologies: [], cost: [], costRollup: 0, ...more }) as unknown as ElementSummary;
const byId = (els: readonly ElementSummary[]) => new Map(els.map((e) => [e.id, e]));
const stored = (name: string, more: Partial<CharacteristicRow> = {}): CharacteristicRow => ({ name, gap: null, decisions: [], ...more });
const answer = (parts: CharacteristicsResponse["parts"]): CharacteristicsResponse => ({ parts, decisions: [], before: null });
const DEFS = [
  { name: "Scalability", description: "" },
  { name: "Security", description: "" },
  { name: "Extensibility", description: "", category: "quality" },
  { name: "Simplicity", description: "" },
];

const shop = element("shop", "softwareSystem", null, { name: "Shop" });
const bank = element("bank", "softwareSystem", null, { name: "Bank" });
const api = element("api", "container", "shop", { name: "API" });
const ELEMENTS = [shop, bank, api];

const DATA = answer([
  { id: "shop", rows: [stored("Scalability", { rating: 2, target: 5, gap: 3, note: "Black Friday peaks" }), stored("Security", { rating: 4, target: 3, gap: -1 })] },
  { id: "bank", rows: [stored("Security", { target: 4 }), stored("Simplicity", { rating: 5 })] },
  { id: "api", rows: [stored("Scalability", { rating: 3, target: 3, gap: 0 })] },
]);
const all = () => modelRows(DATA, byId(ELEMENTS));
const label = (r: PageRow) => `${r.part.name}/${r.name}`;

describe("what a click and an arrow key do to stars", () => {
  it("a click clears only where exactly that star is set, not a quarter near it and not what comes from the system", () => {
    expect(clickedStars(4, 4)).toBeNull();
    expect([3.75, 4.25, 3, undefined].map((own) => clickedStars(own, 4))).toEqual([4, 4, 4, 4]);
  });

  it("an arrow goes to the next whole star above or below", () => {
    expect([3, 3.25, 3.75, 4].map((v) => arrowStar(v, true))).toEqual([4, 4, 4, 5]);
    expect([3, 3.25, 3.75, 4].map((v) => arrowStar(v, false))).toEqual([2, 3, 3, 3]);
  });

  it("an arrow goes from the last star to the first and back, and from an unrated row as from the first star", () => {
    expect([arrowStar(5, true), arrowStar(4.75, true), arrowStar(1, false), arrowStar(1.25, false)]).toEqual([1, 5, 5, 1]);
    expect([arrowStar(undefined, true), arrowStar(undefined, false)]).toEqual([2, 5]);
  });

  it("text that is no number is told from an emptied field, also when the browser drops it as it is typed", () => {
    expect(noNumber({ value: "", badInput: true }, "insertText")).toBe(true);
    expect(noNumber({ value: "", badInput: false }, "insertText")).toBe(true);
    expect(noNumber({ value: "", badInput: false }, "insertFromPaste")).toBe(true);
    for (const how of ["deleteContentBackward", "deleteByCut", "historyUndo", undefined]) expect(noNumber({ value: "", badInput: false }, how), how).toBe(false);
    expect(noNumber({ value: "3", badInput: false }, "insertText")).toBe(false);
  });
});

describe("the stars that are set by pointing (the page)", () => {
  /** A place in a star, counted from the left end of the first one: 2.5 is the middle of the third. */
  const at = (stars: number) => starsAt(stars / 5);

  it("a place means the quarter it lies in, and the last third of a star the whole star", () => {
    expect([2.01, 2.2].map(at)).toEqual([2.25, 2.25]);
    expect([2.24, 2.44].map(at)).toEqual([2.5, 2.5]);
    expect([2.46, 2.66].map(at)).toEqual([2.75, 2.75]);
    expect([2.67, 2.85, 2.99].map(at)).toEqual([3, 3, 3]);
  });

  it("is never below 1 and never above 5, also at the ends and past them", () => {
    expect([-1, 0, 0.1, 0.5, 0.99].map(at)).toEqual([1, 1, 1, 1, 1]);
    expect([4.7, 5, 9].map(at)).toEqual([5, 5, 5]);
    // The left end of a star is its first quarter, not the star before it.
    expect([1, 4].map(at)).toEqual([1.25, 4.25]);
  });

  it("gives every step of a quarter, rising from left to right", () => {
    const seen = [...new Set(Array.from({ length: 1001 }, (_, i) => starsAt(i / 1000)))];
    expect(seen).toEqual(Array.from({ length: 17 }, (_, i) => 1 + i / 4));
  });

  it("a key goes up or down by quarters and stays between 1 and 5", () => {
    expect([1, -1, 4, -4].map((steps) => stepStars(3, steps))).toEqual([3.25, 2.75, 4, 2]);
    expect([stepStars(4.75, 4), stepStars(5, 1), stepStars(1.25, -4), stepStars(1, -1)]).toEqual([5, 5, 1, 1]);
  });

  it("the first key on unrated stars goes to 1, and from a value between two steps to the next step", () => {
    expect([1, -1, 4].map((steps) => stepStars(undefined, steps))).toEqual([1, 1, 1]);
    expect([stepStars(3.3, 1), stepStars(3.3, -1)]).toEqual([3.5, 3.25]);
    // Off the scale on disk.
    expect([stepStars(9, 1), stepStars(9, -1), stepStars(0, 1)]).toEqual([5, 5, 1]);
  });

  it("the filled part ends between two stars for a whole value, and grows with every quarter", () => {
    expect([undefined, 0, 1, 3, 5, 9].map(filledPart)).toEqual([0, 0, 0.2, 0.6, 1, 1]);
    const all = Array.from({ length: 17 }, (_, i) => filledPart(1 + i / 4));
    expect(all).toEqual([...new Set(all)].sort((a, b) => a - b));
    // Half of the star, not half of the space it stands in.
    expect(filledPart(2.5)).toBeCloseTo((2 * 21 + 10.5) / 105);
  });

  it("the value in words says when it is not set yet, and when it is the system's", () => {
    const set = { pending: false, fromSystem: false };
    expect(starsText("current", 3.25, set)).toBe("3.25 of 5");
    expect(starsText("current", 4, { ...set, pending: true })).toBe("4 of 5, not set yet: Enter sets it");
    expect(starsText("needed", 4.5, { ...set, fromSystem: true })).toBe("4.5 of 5, from the system");
    expect([starsText("current", undefined, set), starsText("needed", undefined, set)]).toEqual(["not rated", "none"]);
  });
});

describe("the rows", () => {
  it("of the whole model keep the order of the answer, with each part's name and kind", () => {
    expect(all().map(label)).toEqual(["Shop/Scalability", "Shop/Security", "Bank/Security", "Bank/Simplicity", "API/Scalability"]);
    expect(all()[4]).toMatchObject({ part: { id: "api", name: "API" }, kind: "container", rating: 3 });
    expect(new Set(all().map((r) => r.key)).size).toBe(5);
  });

  it("of the whole model leave out a part that this version does not have", () => {
    expect(modelRows(DATA, byId([shop])).map(label)).toEqual(["Shop/Scalability", "Shop/Security"]);
  });

  it("of one part show every characteristic, driving first and the Qualities last, and also a stored name that is not listed", () => {
    const data = answer([{ id: "shop", rows: [stored("Old name", { rating: 2 }), stored("Simplicity", { driving: true }), stored("Extensibility", { driving: true })] }]);
    const rows = partRows(data, shop, DEFS);
    expect(rows.map((r) => r.name)).toEqual(["Simplicity", "Scalability", "Security", "Old name", "Extensibility"]);
    expect(rows.find((r) => r.name === "Security")).toMatchObject({ gap: null, decisions: [], part: { id: "shop" } });
    expect(rows.find((r) => r.name === "Old name")?.rating).toBe(2);
  });

  it("of a part with nothing stored are the whole list, ready to be filled in", () => {
    expect(partRows(answer([]), bank, DEFS).map((r) => r.name)).toEqual(["Scalability", "Security", "Simplicity", "Extensibility"]);
  });
});

describe("sorting", () => {
  it("starts names from A and numbers from the highest, then turns, then goes back to the order as opened", () => {
    for (const column of ["part", "name", "target", "rating"] as const) {
      const first = column !== "part" && column !== "name";
      const one = nextSort(null, column);
      const two = nextSort(one, column);
      expect(one, column).toEqual({ column, descending: first });
      expect(two, column).toEqual({ column, descending: !first });
      expect(nextSort(two, column), column).toBeNull();
    }
  });

  it("starts afresh when another header is pressed", () => {
    expect(nextSort({ column: "target", descending: false }, "name")).toEqual({ column: "name", descending: false });
    expect(nextSort({ column: "name", descending: true }, "rating")).toEqual({ column: "rating", descending: true });
  });

  it("sorts by part and by characteristic, both ways", () => {
    expect(sortRows(all(), { column: "part", descending: false }).map((r) => r.part.name)).toEqual(["API", "Bank", "Bank", "Shop", "Shop"]);
    expect(sortRows(all(), { column: "part", descending: true }).map((r) => r.part.name)).toEqual(["Shop", "Shop", "Bank", "Bank", "API"]);
    expect(sortRows(all(), { column: "name", descending: false }).map((r) => r.name)).toEqual(["Scalability", "Scalability", "Security", "Security", "Simplicity"]);
    expect(sortRows(all(), { column: "name", descending: true }).map((r) => r.name)).toEqual(["Simplicity", "Security", "Security", "Scalability", "Scalability"]);
  });

  it("sorts numbers both ways with the rows that have none last either way", () => {
    const by = (column: SortColumn, descending: boolean) => sortRows(all(), { column, descending }).map((r) => (r as unknown as Record<string, unknown>)[column] ?? null);
    expect(by("rating", true)).toEqual([5, 4, 3, 2, null]);
    expect(by("rating", false)).toEqual([2, 3, 4, 5, null]);
    expect(by("target", true)).toEqual([5, 4, 3, 3, null]);
    expect(by("target", false)).toEqual([3, 3, 4, 5, null]);
  });

  it("leaves the rows as given with no sort, and never changes the list it was given", () => {
    const rows = all();
    expect(sortRows(rows, null)).toEqual(rows);
    sortRows(rows, { column: "rating", descending: false });
    expect(rows).toEqual(all());
  });
});

describe("search and Only gaps", () => {
  const found = (query: string, onlyGaps = false) =>
    all()
      .filter((r) => matches(r, query, onlyGaps))
      .map(label);

  it("finds by the part, the characteristic or the reason, whatever the case and the spaces around", () => {
    expect(found("  bAnK ")).toEqual(["Bank/Security", "Bank/Simplicity"]);
    expect(found("security")).toEqual(["Shop/Security", "Bank/Security"]);
    expect(found("black friday")).toEqual(["Shop/Scalability"]);
    expect(found("")).toHaveLength(5);
    expect(found("nothing like it")).toEqual([]);
  });

  it("keeps with Only gaps the rows that are short, and those needed and not rated", () => {
    expect(found("", true)).toEqual(["Shop/Scalability", "Bank/Security"]);
    expect(found("bank", true)).toEqual(["Bank/Security"]);
  });

  it("does not count a met or over row, a row that needs nothing, or one with nothing set", () => {
    expect([hasGap({ gap: 0.25, rating: 3, target: 3.25 }), hasGap({ gap: 0, rating: 3, target: 3 }), hasGap({ gap: -1, rating: 4, target: 3 })]).toEqual([true, false, false]);
    expect([hasGap({ gap: null, target: 2 }), hasGap({ gap: null, rating: 2 }), hasGap({ gap: null })]).toEqual([true, false, false]);
  });
});

describe("the order after a save", () => {
  const keys = () => byGap(all()).map((r) => r.key);
  const elements = byId(ELEMENTS);

  it("does not move the row that was edited, and shows its new numbers", () => {
    const order = keys();
    const after = modelRows(answer([{ id: "shop", rows: [stored("Scalability", { rating: 5, target: 5, gap: 0 }), DATA.parts[0]!.rows[1]!] }, DATA.parts[1]!, DATA.parts[2]!]), elements);
    const rows = inOrder(order, after, elements, () => true);
    expect(rows.map((r) => r.key)).toEqual(order);
    expect(rows[0]).toMatchObject({ rating: 5, gap: 0 });
  });

  it("keeps a row that lost all it had where it was, empty, so that it can be filled in again", () => {
    const order = keys();
    const after = modelRows(answer([DATA.parts[0]!, DATA.parts[1]!]), elements);
    const rows = inOrder(order, after, elements, () => true);
    expect(rows.map((r) => r.key)).toEqual(order);
    const emptied = rows.find((r) => r.part.id === "api")!;
    expect(emptied).toMatchObject({ name: "Scalability", gap: null, decisions: [], kind: "container" });
    expect(emptied.rating).toBeUndefined();
  });

  it("is worked out again when the list of characteristics has other names, the sort, the search or the versions do, and not when a rating does", () => {
    const main = { model: "main", compare: null };
    const rows = rowsKey(main, DEFS);
    const key = listKey(rows, null, "", false);
    expect(rowsKey({ ...main }, [...DEFS.map((d) => ({ ...d, description: "Another one" }))])).toBe(rows);
    const others = [
      listKey(rowsKey(main, DEFS.slice(1)), null, "", false),
      listKey(rowsKey(main, [{ ...DEFS[0]!, name: "Safety" }, ...DEFS.slice(1)]), null, "", false),
      listKey(rowsKey({ model: "draft:a", compare: null }, DEFS), null, "", false),
      listKey(rowsKey({ model: "main", compare: "draft:a" }, DEFS), null, "", false),
      listKey(rows, { column: "target", descending: true }, "", false),
      listKey(rows, { column: "target", descending: false }, "", false),
      listKey(rows, null, "shop", false),
      listKey(rows, null, "", true),
    ];
    expect(new Set([key, ...others]).size).toBe(others.length + 1);
  });

  it("drops the rows of a part that is gone", () => {
    const left = byId([shop, bank]);
    expect(inOrder(keys(), modelRows(DATA, left), left, () => true).map((r) => r.part.id)).not.toContain("api");
  });

  it("puts a new row at the end, and only when the filter lets it in", () => {
    const order = keys();
    const more = answer([...DATA.parts.slice(0, 2), { id: "api", rows: [stored("Scalability", { rating: 3 }), stored("Security", { rating: 1, target: 5, gap: 4 })] }]);
    const after = modelRows(more, elements);
    const added = inOrder(order, after, elements, () => true);
    expect(added.map((r) => r.key).slice(0, order.length)).toEqual(order);
    expect(label(added.at(-1)!)).toBe("API/Security");
    expect(added).toHaveLength(order.length + 1);
    expect(inOrder(order, after, elements, () => false).map((r) => r.key)).toEqual(order);
  });
});

// ------------------------------------------------------------------ vitality

const rated = (rating: number, date?: string): Rating => ({ name: "Security", rating, ...(date ? { date } : {}) });
const MODEL = [
  element("user", "person"),
  element("shop", "softwareSystem", null, { characteristics: [rated(3, "2026-01-01")] }),
  element("web", "container", "shop"),
  element("db", "container", "shop", { characteristics: [{ name: "Security", target: 4 }] }),
  element("cart", "component", "web", { characteristics: [rated(2, "2026-02-02")] }),
  element("other", "softwareSystem", null, { characteristics: [{ name: "Security", note: "no stars" }] }),
  element("pay", "softwareSystem", null, { external: true, characteristics: [rated(5, "2025-05-05")] }),
  element("payapi", "container", "pay", { characteristics: [rated(1)] }),
];
const LINES = [
  { id: "r-in", sourceId: "user", destinationId: "cart" },
  { id: "r-out", sourceId: "other", destinationId: "pay" },
];
const decision = (status: string, date: string, affects: string[], more: Record<string, unknown> = {}) => ({
  status,
  date,
  affects,
  kind: "standard",
  reviewBy: "",
  decideBy: "",
  expires: "",
  triggers: { total: 0, met: 0 },
  ...more,
});
const DECISIONS = [
  decision("accepted", "2026-01-10", ["shop"]),
  decision("accepted", "2026-02-10", ["cart"], { reviewBy: "2026-03-01" }),
  decision("proposed", "2026-03-10", ["r-in"]),
  decision("rejected", "2026-04-10", ["web"]),
  decision("accepted", "2026-05-10", ["other"]),
  decision("accepted", "2026-06-10", []),
];
let n = 0;
const finding = (target: ObjectTarget, more: Partial<Finding> = {}): Finding =>
  ({ id: `f${++n}`, rule: "code/path-missing", target, severity: "warning", class: "computed", outcome: "found", title: "t", detail: "d", evidence: [], ...more }) as Finding;
const el = (id: string): ObjectTarget => ({ type: "element", id });
const diagram = (id: string): ObjectTarget => ({ type: "diagram", id });
const findingsOf = (findings: Finding[], more: Partial<FindingsResponse> = {}): FindingsResponse => ({ findings, stale: [], notChecked: [], ...more });
const sources = (more: Partial<Sources> = {}): Sources => ({
  elements: MODEL,
  relationships: LINES,
  decisions: DECISIONS,
  today: "2026-12-24",
  findings: { shown: true, data: findingsOf([]), error: null },
  snapshot: false,
  ...more,
});
const open = (from: Partial<Sources>, part: string | null) => {
  const f = vitalityInput(sources(from), part).findings as { open: number };
  return f.open;
};

describe("what is inside a part", () => {
  it("is the part and everything below it, and null for the whole model", () => {
    expect([...insideOf(MODEL, "shop")!].sort()).toEqual(["cart", "db", "shop", "web"]);
    expect([...insideOf(MODEL, "web")!].sort()).toEqual(["cart", "web"]);
    expect([...insideOf(MODEL, "cart")!]).toEqual(["cart"]);
    expect(insideOf(MODEL, null)).toBeNull();
  });
});

describe("what vitality is worked out from", () => {
  it("counts the project's own systems and containers: no person, component or external system or its container", () => {
    expect(vitalityInput(sources(), null).parts).toEqual({ of: 4, rated: 1 });
  });

  it("counts for one part only what is in it, and needed stars alone do not make a part rated", () => {
    expect(vitalityInput(sources(), "shop").parts).toEqual({ of: 3, rated: 1 });
    expect(vitalityInput(sources(), "db").parts).toEqual({ of: 1, rated: 0 });
    expect(vitalityInput(sources(), "pay").parts).toEqual({ of: 0, rated: 0 });
  });

  it("gives a day for every row with stars, an empty one where it is not recorded, and none for a row without stars", () => {
    expect([...vitalityInput(sources(), "shop").ratingDays].sort()).toEqual(["", "2026-01-01", "2026-02-02"]);
    expect([...vitalityInput(sources(), null).ratingDays].sort()).toEqual(["", "", "2025-05-05", "2026-01-01", "2026-02-02"]);
    expect(vitalityInput(sources(), "other").ratingDays).toEqual([]);
  });

  it("takes the days of proposed and accepted decisions, and counts those that need a look", () => {
    expect(vitalityInput(sources(), null).decisions).toEqual({ days: ["2026-01-10", "2026-02-10", "2026-03-10", "2026-05-10", "2026-06-10"], needLook: 2 });
  });

  it("takes for a part the decisions about it, a line of it or something inside it", () => {
    expect(vitalityInput(sources(), "shop").decisions).toEqual({ days: ["2026-01-10", "2026-02-10", "2026-03-10"], needLook: 2 });
    expect(vitalityInput(sources(), "db").decisions).toEqual({ days: [], needLook: 0 });
  });

  it("counts the findings on the part, inside it, on its lines and on its diagrams", () => {
    const mine = [el("shop"), el("cart"), { type: "relationship", id: "r-in" } as ObjectTarget, ...["context-shop", "containers-shop", "components-web", "code-cart", "connector-r-in"].map(diagram)];
    const others = [
      el("other"),
      { type: "relationship", id: "r-out" } as ObjectTarget,
      ...["landscape", "context-other", "connector-r-out", "flow-checkout"].map(diagram),
      { type: "project" } as ObjectTarget,
    ];
    const data = findingsOf([...mine, ...others].map((t) => finding(t)));
    const findings = { shown: true, data, error: null };
    expect(open({ findings }, "shop")).toBe(mine.length);
    expect(open({ findings }, null)).toBe(mine.length + others.length);
  });

  it("counts findings as the number on the Findings button does, also those the answer only names", () => {
    const data = findingsOf(
      [finding(el("shop")), finding(el("shop"), { acknowledged: { reason: "fine", date: "2026-12-01" } }), finding(el("shop"), { rule: "descriptions" }), finding(el("shop"), { severity: "info" })],
      {
        more: [
          { rule: "code/path-missing", severity: "warning", targets: [el("web"), el("other")] },
          { rule: "labels", severity: "warning", targets: [el("web")] },
        ],
      },
    );
    const findings = { shown: true, data, error: null };
    expect(open({ findings }, null)).toBe(3);
    expect(open({ findings }, "shop")).toBe(2);
  });

  it("says that some checks could not look", () => {
    const findings = { shown: true, data: findingsOf([], { notChecked: [{ rules: ["x"], reason: "no code folder" }] }), error: null };
    expect(vitalityInput(sources({ findings }), null).findings).toEqual({ open: 0, partly: true });
    expect(vitalityInput(sources(), null).findings).toEqual({ open: 0, partly: false });
  });

  it("never counts 0 findings where it cannot look, and says why", () => {
    const why = (findings: Sources["findings"]) => vitalityInput(sources({ findings }), null).findings;
    expect(why({ shown: true, data: null, error: null })).toEqual({ notCounted: "the findings are not known yet" });
    expect(why({ shown: true, data: null, error: "500" })).toEqual({ notCounted: "the findings could not be loaded" });
    expect(why({ shown: false, data: null, error: null })).toEqual({ notCounted: "this snapshot holds no findings" });
  });

  it("does not count the decisions of a snapshot that holds none, but does count 0 of a project without any", () => {
    expect(vitalityInput(sources({ decisions: [], snapshot: true }), null).decisions).toEqual({ notCounted: "this snapshot holds no decisions" });
    expect(vitalityInput(sources({ decisions: [] }), null).decisions).toEqual({ days: [], needLook: 0 });
    expect(vitalityInput(sources({ snapshot: true }), "db").decisions).toEqual({ days: [], needLook: 0 });
  });

  it("passes the day on as it is", () => {
    expect(vitalityInput(sources({ today: "0000-01-01" }), null).today).toBe("0000-01-01");
  });
});

// ------------------------------------------------------------------ the expected impact of a decision

const NAMES = ["Scalability", "Simplicity", "Cost: run"];

describe("the expected impact in words and rows", () => {
  it("shows a change with its sign, a real minus, and an item it cannot read as it is written", () => {
    expect(impactWords(["Scalability:+1", "Simplicity:-0.5", "more speed please", "Cost: run:+2"])).toBe("Scalability +1, Simplicity \u22120.5, more speed please, Cost: run +2");
    expect(impactWords([])).toBe("");
  });

  it("reads an item as a row with the listed name, whatever the case it was written in", () => {
    expect(impactRows(["scalability:+1", "Cost: run:-4"], NAMES)).toEqual([
      { key: 0, item: "scalability:+1", asWritten: false, name: "Scalability", value: "1" },
      { key: 1, item: "Cost: run:-4", asWritten: false, name: "Cost: run", value: "-4" },
    ]);
  });

  it("shows as written what cannot be read, what names nothing in the list, and a name that fits two", () => {
    const rows = impactRows(["garbage", "Speed:+1", "Scalability:+9", "Scalability:0"], NAMES);
    expect(rows.map((r) => [r.asWritten, r.name, r.value])).toEqual(Array(4).fill([true, "", ""]));
    expect(impactRows(["SECURITY:+1"], ["Security", "security"])[0]!.asWritten).toBe(true);
  });

  it("writes back unchanged rows in the words they had, the unreadable ones too", () => {
    const items = ["scalability: +1.0", "garbage", "Speed:+1", "Simplicity:\u22121"];
    expect(impactItems(impactRows(items, NAMES))).toEqual(items);
  });

  it("writes a changed row anew and keeps the others", () => {
    const rows = impactRows(["scalability:+1", "garbage", "Simplicity:-1"], NAMES);
    const changed = [{ ...rows[0]!, value: "2.25" }, rows[1]!, { ...rows[2]!, name: "Scalability" }];
    expect(impactItems(changed)).toEqual(["Scalability:+2.25", "garbage", "Scalability:-1"]);
  });

  it("drops a row that was removed, also an unreadable one, and only that", () => {
    const rows = impactRows(["garbage", "Scalability:+1"], NAMES);
    expect(impactItems(rows.slice(1))).toEqual(["Scalability:+1"]);
  });

  it("adds a row under a key of its own, and stores nothing for one left empty", () => {
    const rows = impactRows(["Scalability:+1", "Simplicity:+1"], NAMES);
    const added = newImpactRow(rows.slice(1));
    expect(added).toEqual({ key: 2, item: null, asWritten: false, name: "", value: "" });
    expect(newImpactRow([]).key).toBe(0);
    expect(impactItems([...rows, added])).toEqual(["Scalability:+1", "Simplicity:+1"]);
    expect(impactItems([...rows, { ...added, name: "Cost: run", value: "-0.25" }])).toEqual(["Scalability:+1", "Simplicity:+1", "Cost: run:-0.25"]);
  });

  it("says what keeps a row from being saved", () => {
    const row = (name: string, value: string, key = 0): ImpactRow => ({ key, item: null, asWritten: false, name, value });
    const problem = (r: ImpactRow) => impactProblem(r, [r]);
    expect(problem(row("", "1"))).toMatch(/Choose a characteristic/);
    expect(problem(row("Scalability", "  "))).toMatch(/Type the stars/);
    expect(problem(row("Scalability", "0"))).toMatch(/0 is no change/);
    for (const bad of ["4.25", "-5", "0.3", "abc"]) expect(problem(row("Scalability", bad)), bad).toMatch(/From -4 to \+4 in steps of 0\.25/);
    for (const good of ["4", "-4", "0.25", "-1.75"]) expect(problem(row("Scalability", good)), good).toBeNull();
  });

  it("says when a characteristic is named twice, on both rows, and never faults a row kept as written", () => {
    const rows = impactRows(["Scalability:+1", "scalability:-1", "garbage"], NAMES);
    expect(impactProblem(rows[0]!, rows)).toMatch(/Scalability is there twice/);
    expect(impactProblem(rows[1]!, rows)).toMatch(/Scalability is there twice/);
    expect(impactProblem(rows[2]!, rows)).toBeNull();
  });
});

// ------------------------------------------------------------------ the overlay

const node = (id: string, kind: NodeKind, parentId: string | null, characteristics: Rating[]) => element(id, kind, parentId, { characteristics }) as DiagramNode;
const system = node("sys", "softwareSystem", null, [
  { name: "Security", rating: 2, target: 5 },
  { name: "Simplicity", target: 3 },
]);
const inherits = node("c1", "container", "sys", [{ name: "Security", rating: 4 }]);
const own = node("c2", "container", "sys", [{ name: "Security", rating: 4, target: 4 }]);
const component = node("k", "component", "c2", [{ name: "Security", rating: 4 }]);
const bare = node("c3", "container", "sys", []);
const overlayState = { elements: [system, inherits, own, component, bare], characteristics: DEFS, compare: null } as unknown as AppState;
const gapOfBox = (el: ElementSummary, name = "Security") => overlayOf({ kind: "gap", name }, el, overlayState, new Map(), COLOURS.dark);

describe("the gap overlay", () => {
  it("is written and read as @gap:<name>, also for a name with a colon, and is not the rating overlay", () => {
    for (const name of ["Security", "Cost: run"]) {
      expect(encodeSpec({ kind: "gap", name })).toBe(`@gap:${name}`);
      expect(decodeSpec(`@gap:${name}`)).toEqual({ kind: "gap", name });
    }
    expect(sameSpec({ kind: "gap", name: "Security" }, { kind: "char", name: "Security" })).toBe(false);
    expect(specLabel({ kind: "gap", name: "Security" })).toBe("Security gap");
  });

  it("is there only for a characteristic of the list", () => {
    expect(specExists({ kind: "gap", name: "Security" }, overlayState, [])).toBe(true);
    expect(specExists({ kind: "gap", name: "Speed" }, overlayState, [])).toBe(false);
  });

  it("has four bands in the legend, each with a colour of its own that is not one of another", () => {
    const items = legendItems({ kind: "gap", name: "Security" }, overlayState, {} as Diagram, COLOURS.dark);
    expect(items.map((i) => i.key)).toEqual(["met", "short-1", "short-2", "short-more"]);
    expect(new Set(items.map((i) => i.color)).size).toBe(4);
  });

  it("sorts the gaps into the bands at their edges", () => {
    const band = (rating: number, target: number) => gapOfBox(node("x", "softwareSystem", null, [{ name: "Security", rating, target }])).key;
    expect(band(5, 1)).toBe("met");
    expect(band(3.25, 3)).toBe("met");
    expect(band(3, 3)).toBe("met");
    expect(band(3, 3.25)).toBe("short-1");
    expect(band(2, 3)).toBe("short-1");
    expect(band(2, 3.25)).toBe("short-2");
    expect(band(2, 4)).toBe("short-2");
    expect(band(2, 4.25)).toBe("short-more");
  });

  it("colours a box as its band in the legend, and says the gap in words", () => {
    const [short] = legendItems({ kind: "gap", name: "Security" }, overlayState, {} as Diagram, COLOURS.dark).filter((i) => i.key === "short-more");
    expect(gapOfBox(system)).toEqual({ key: "short-more", chip: "3 short", color: short!.color, title: "3 short", spoken: "Security gap: 3 short" });
  });

  it("gives a container without needed stars its system's, one with its own its own", () => {
    expect(gapOfBox(inherits)).toMatchObject({ key: "short-1", chip: "1 short" });
    expect(gapOfBox(own)).toMatchObject({ key: "met", chip: "met" });
  });

  it("gives a component nothing from above", () => {
    expect(gapOfBox(component)).toMatchObject({ key: null, chip: "Nothing needed", color: null });
  });

  it("says not rated where stars are needed and there are none, and nothing needed otherwise", () => {
    expect(gapOfBox(bare)).toMatchObject({ key: null, chip: "Not rated", color: null });
    expect(gapOfBox(system, "Simplicity")).toEqual({ key: null, chip: "Not rated", color: null, title: "Not rated", spoken: "Simplicity gap: Not rated" });
    expect(gapOfBox(system, "Scalability")).toMatchObject({ key: null, chip: "Nothing needed", color: null });
  });

  it("goes by the stars of the box itself when it comes from an older version of the model", () => {
    const older = node("c2", "container", "sys", [{ name: "Security", rating: 1, target: 2 }]);
    expect(gapOfBox(older)).toMatchObject({ key: "short-1", chip: "1 short" });
    // A box that the version shown does not have at all: its own stars, with the system's need from the state.
    const gone = node("removed", "container", "sys", [{ name: "Security", rating: 3 }]);
    expect(gapOfBox(gone)).toMatchObject({ key: "short-2", chip: "2 short" });
  });

  it("counts and filters the boxes by band", () => {
    const spec = { kind: "gap", name: "Security" } as const;
    const d = { nodes: [system, inherits, own, component, bare] } as unknown as Diagram;
    const c = counts(spec, d, overlayState, new Map());
    expect([...c.byKey].sort()).toEqual([
      ["met", 1],
      ["short-1", 1],
      ["short-more", 1],
    ]);
    expect(c.none).toBe(2);
    const by = (key: string) => d.nodes.filter((x) => matchesFilter({ spec: "@gap:Security", key, label: "", mode: "focus" }, x, overlayState, new Map())).map((x) => x.id);
    expect(by("short-1")).toEqual(["c1"]);
    expect(by(NONE)).toEqual(["k", "c3"]);
  });
});

// ------------------------------------------------------------------ one rating saved

describe("saving one rating", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    pageApi.setContext("main", null);
    pageApi.setProject(null);
  });
  const settled = () => new Promise((r) => setTimeout(r, 0));
  /** As the app's `mutate`: runs the change and says whether the server took it. */
  const mutate = (fn: () => Promise<unknown>) =>
    fn().then(
      () => true,
      () => false,
    );

  it("sends only the row that changed, and one save waits for the one before", async () => {
    const sent: unknown[][] = [];
    const replies: (() => void)[] = [];
    vi.spyOn(pageApi.api, "updateElement").mockImplementation((...args) => {
      sent.push(args);
      return new Promise<void>((r) => replies.push(r));
    });
    const first = rateOne(mutate, "main", "shop", { name: "Security", rating: 2 });
    const second = rateOne(mutate, "main", "shop", { name: "Security", rating: 3 });
    await settled();
    expect(sent).toEqual([["shop", { characteristic: { name: "Security", rating: 2 } }, { model: "main", project: null }]]);
    replies[0]!();
    await settled();
    expect(sent).toHaveLength(2);
    expect(sent[1]![1]).toEqual({ characteristic: { name: "Security", rating: 3 } });
    replies[1]!();
    expect(await Promise.all([first, second])).toEqual([true, true]);
  });

  it("goes to the version and project it was made in, also when another is on screen by its turn", async () => {
    const at: unknown[] = [];
    const replies: (() => void)[] = [];
    vi.spyOn(pageApi.api, "updateElement").mockImplementation((_id, _patch, made) => {
      at.push(made);
      return new Promise<void>((r) => replies.push(r));
    });
    pageApi.setProject("one");
    pageApi.setContext("draft:cards", null);
    const first = rateOne(mutate, "draft:cards", "shop", { name: "Security", rating: 2 });
    // Another version is being opened, and the draft is still on screen.
    pageApi.setContext("main", null);
    const second = rateOne(mutate, "draft:cards", "shop", { name: "Security", target: 4 });
    pageApi.setProject("two");
    await settled();
    replies[0]!();
    await settled();
    replies[1]!();
    await Promise.all([first, second]);
    expect(at).toEqual([
      { model: "draft:cards", project: "one" },
      { model: "draft:cards", project: "one" },
    ]);
  });

  it("answers false for a refused save and still sends the next one", async () => {
    const spy = vi.spyOn(pageApi.api, "updateElement").mockRejectedValueOnce(new Error("422")).mockResolvedValue({});
    const first = rateOne(mutate, "main", "shop", { name: "Security", rating: 9 });
    const second = rateOne(mutate, "main", "shop", { name: "Security", rating: 3 });
    expect(await Promise.all([first, second])).toEqual([false, true]);
    expect(spy).toHaveBeenCalledTimes(2);
  });

  it("says when all saves asked for are answered, which an undo waits for, also after a refused one", async () => {
    const replies: ((ok: boolean) => void)[] = [];
    vi.spyOn(pageApi.api, "updateElement").mockImplementation(() => new Promise((yes, no) => replies.push((ok) => (ok ? yes({}) : no(new Error("422"))))));
    const both = [rateOne(mutate, "main", "shop", { name: "Security", rating: 9 }), rateOne(mutate, "main", "shop", { name: "Security", rating: 3 })];
    let done = false;
    const sent = ratingsSent().then(() => (done = true));
    await settled();
    replies[0]!(false);
    await settled();
    expect(done).toBe(false);
    replies[1]!(true);
    await sent;
    expect(await Promise.all(both)).toEqual([false, true]);
  });

  it("says whether the last one on its way was stored: there is nothing to undo of a refused one, and an old refusal does not count", async () => {
    expect(await ratingsSent()).toBe(true);
    vi.spyOn(pageApi.api, "updateElement").mockResolvedValueOnce({}).mockRejectedValueOnce(new Error("422"));
    void rateOne(mutate, "main", "shop", { name: "Security", rating: 3 });
    void rateOne(mutate, "main", "shop", { name: "Security", rating: 9 });
    expect(await ratingsSent()).toBe(false);
    await settled();
    expect(await ratingsSent()).toBe(true);
  });
});

// ------------------------------------------------------------------ the right-click menu

describe("the right-click entry Characteristics table", () => {
  const model = [element("sys", "softwareSystem"), element("con", "container", "sys"), element("cmp", "component", "con"), element("who", "person")];
  const nodes = [...model, element("gone", "container", "sys", { characteristics: [] })].map((e) => ({ ...e, style: {}, size: null, childCount: 0, ...(e.id === "gone" ? { ghost: true } : {}) }));
  const context = (more: Record<string, unknown> = {}) => ({
    state: { model: { ref: "main", title: "" }, readOnly: false, elements: model, enums: { archTypes: [] } },
    diagram: { level: "container", nodes, edges: [] },
    key: "k",
    selection: null,
    clip: { clipboard: { current: null }, styleClip: { current: null } },
    canSticky: false,
    canComment: false,
    ...more,
  });
  const entry = (id: string, more: Record<string, unknown> = {}) => {
    const items = menuItems({ x: 0, y: 0, seq: 1, keyboard: false, target: { type: "node", id } }, context({ openCharacteristics: () => undefined, ...more }));
    return items.find((i) => i.testId === "ctx-characteristics");
  };

  it("is on a software system and a container, and opens the table of that box", () => {
    const opened: string[] = [];
    for (const id of ["sys", "con"]) {
      const item = entry(id, { openCharacteristics: (x: string) => opened.push(x) });
      expect(item?.label, id).toBe("Characteristics table");
      item?.onSelect?.();
    }
    expect(opened).toEqual(["sys", "con"]);
  });

  it("is there for a reader too: looking at the table changes nothing", () => {
    expect(entry("con", { state: { readOnly: true, elements: model, enums: { archTypes: [] } } })).toBeDefined();
  });

  it("is on nothing else: a component, a person, a removed box, several boxes, or where there is no table", () => {
    expect(entry("cmp")).toBeUndefined();
    expect(entry("who")).toBeUndefined();
    expect(entry("gone")).toBeUndefined();
    expect(entry("sys", { selection: { type: "nodes", ids: ["sys", "con"] } })).toBeUndefined();
    expect(entry("sys", { openCharacteristics: undefined })).toBeUndefined();
  });
});

describe("what a request says it is compared with", () => {
  it("only a question about the model carries it: a change and a file do not, so none is refused when the compared draft is gone", async () => {
    const asked: Record<string, string>[] = [];
    vi.stubGlobal("fetch", (_url: string, init: { headers: Record<string, string> }) => {
      asked.push(init.headers);
      return Promise.resolve(new Response("{}"));
    });
    try {
      pageApi.setProject("one");
      pageApi.setContext("draft:cards", "draft:cash");
      await pageApi.api.characteristics();
      await pageApi.api.updateElement("shop", { name: "Shop" });
      await pageApi.api.uploadAttachment(new Blob(["x"]), "x.txt");
      await pageApi.api.attachmentBlob("abc.txt");
      expect(asked.map((h) => h["X-DP-Compare"])).toEqual(["draft:cash", undefined, undefined, undefined]);
      expect(asked.map((h) => h["X-DP-Model"])).toEqual(Array(4).fill("draft:cards"));
      expect(asked.map((h) => h["X-DP-Project"])).toEqual(Array(4).fill("one"));
    } finally {
      vi.unstubAllGlobals();
      pageApi.setProject(null);
      pageApi.setContext("main", null);
    }
  });
});

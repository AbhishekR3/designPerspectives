/** The BM25 word index: deterministic ranking, id tie order, accent folding, id splitting, stopwords and empty queries. */
import { describe, expect, it } from "vitest";
import { buildIndex, search, tokenize } from "../../src/core/wordIndex.js";

const docs = [
  { id: "b", fields: [{ name: "text", text: "Sticky notes stay with the model" }] },
  { id: "a", fields: [{ name: "text", text: "Sticky notes stay with the model" }] },
  {
    id: "c",
    fields: [
      { name: "heading", text: "Café menu", weight: 3 },
      { name: "text", text: "decision-log and dp_bmo" },
    ],
  },
];

describe("tokenize", () => {
  it("lowercases, folds accents and drops stopwords", () => {
    expect(tokenize("The Café of Zoë")).toEqual(["cafe", "zoe"]);
  });
  it("indexes ids whole and split", () => {
    expect(tokenize("decision-log dp_bmo")).toEqual(["decision-log", "decision", "log", "dp_bmo", "dp", "bmo"]);
  });
  it("finds the same words in an ASCII text as in one with other letters", () => {
    const text = "GET /api/orders?limit=20, the -x- of a__b; e-mail: `Order_Items[3]` (v1.2)\tand\nthe-end -- _";
    expect(tokenize(text)).toEqual(["get", "api", "orders", "limit", "20", "x", "a__b", "b", "e-mail", "e", "mail", "order_items", "order", "items", "3", "v1", "2", "the-end", "end"]);
    expect(tokenize(`${text} ζ`)).toEqual([...tokenize(text), "ζ"]);
  });
});

describe("search", () => {
  const index = buildIndex(docs);
  it("gives the same answer twice and breaks ties by id", () => {
    const one = search(index, "sticky notes");
    expect(search(index, "sticky notes")).toEqual(one);
    expect(one.map((h) => h.id)).toEqual(["a", "b"]);
    expect(one[0]!.score).toBe(one[1]!.score);
  });
  it("finds accented words and split ids", () => {
    expect(search(index, "cafe")[0]!.id).toBe("c");
    expect(search(index, "log")[0]!.id).toBe("c");
    expect(search(index, "decision-log")[0]!.id).toBe("c");
  });
  it("rounds scores to 6 decimals and honours the limit", () => {
    const hits = search(index, "sticky notes model", { limit: 1 });
    expect(hits).toHaveLength(1);
    expect(hits[0]!.score).toBe(Math.round(hits[0]!.score * 1e6) / 1e6);
  });
  it("gives the same hits and scores when only the words of the search were indexed", () => {
    for (const query of ["sticky notes", "Café decision-log", "model model", "zebra", "the"]) expect(search(buildIndex(docs, new Set(tokenize(query))), query)).toEqual(search(index, query));
  });
  it("returns nothing for empty, stopword-only or unknown queries", () => {
    expect(search(index, "")).toEqual([]);
    expect(search(index, "the of and")).toEqual([]);
    expect(search(index, "zebra")).toEqual([]);
  });
});

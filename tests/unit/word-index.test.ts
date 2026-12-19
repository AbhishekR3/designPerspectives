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
  it("returns nothing for empty, stopword-only or unknown queries", () => {
    expect(search(index, "")).toEqual([]);
    expect(search(index, "the of and")).toEqual([]);
    expect(search(index, "zebra")).toEqual([]);
  });
});

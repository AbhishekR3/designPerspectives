/** The Key code section's text rules (Wave 5a, COD-15, ui/src/panels/keyCodeText.ts): the name a search line pins is the whole name around the match, never a part of it or a name that may be cut off, and an entry's label. */

import { describe, expect, it } from "vitest";
import { keyCodeLabel, nameAt, sameEntry } from "../../ui/src/panels/keyCodeText.js";
import { CODE_SEARCH_LINE_CHARS } from "../../src/shared/types.js";

const at = (text: string, part: string, from = 0) => {
  const i = text.indexOf(part, from);
  return { line: 1, text, at: [i, i + part.length] as [number, number] };
};

describe("nameAt: the name a search line pins", () => {
  it("is the whole name around the match: a whole match, another naming style, or part of a longer name", () => {
    expect(nameAt(at("export function convert(tx) {", "convert"))).toBe("convert");
    expect(nameAt(at("def parse_order(x):", "parse_order"))).toBe("parse_order");
    // A part match pins the longer name the check will find as a whole token.
    expect(nameAt(at("export function convertAll(txs) {", "conv"))).toBe("convertAll");
    expect(nameAt(at("const $el = $root.find(x)", "root"))).toBe("$root");
    expect(nameAt(at("let ñandú_2 = 1", "and"))).toBe("ñandú_2");
    // A letter outside the BMP is one character of the name, not a stop.
    expect(nameAt(at("const a𝑥b = 1", "b"))).toBe("a𝑥b");
  });

  it("gives no name for a bad range, a match with no identifier in it, or a name at the edge of a cut line", () => {
    expect(nameAt({ line: 1, text: "abc", at: [2, 9] })).toBeUndefined();
    expect(nameAt({ line: 1, text: "abc", at: [1, 1] })).toBeUndefined();
    expect(nameAt(at("x = a -> b", "->"))).toBeUndefined();
    // A text as long as the cap was cut around the match: a name touching its end may go on; a shorter text was not cut.
    const cut = "y".repeat(CODE_SEARCH_LINE_CHARS - 10) + " tail_name";
    expect(cut.length).toBe(CODE_SEARCH_LINE_CHARS);
    expect(nameAt(at(cut, "tail"))).toBeUndefined();
    expect(nameAt(at("y".repeat(40) + " tail_name", "tail"))).toBe("tail_name");
    expect(nameAt(at("q".repeat(121) + " ", "q"))).toBeUndefined(); // longer than 120
  });
});

describe("labels and sameness", () => {
  it("label: the path, or path: name (line N); the same entry is the same path and name, whatever the line", () => {
    expect(keyCodeLabel({ path: "a/b.ts" })).toBe("a/b.ts");
    expect(keyCodeLabel({ path: "a/b.ts", name: "run", line: 4 })).toBe("a/b.ts: run (line 4)");
    expect(keyCodeLabel({ path: "a/b.ts", name: "run" })).toBe("a/b.ts: run");
    expect(sameEntry({ path: "a", name: "x", line: 1 }, { path: "a", name: "x", line: 9 })).toBe(true);
    expect(sameEntry({ path: "a" }, { path: "a", name: "x" })).toBe(false);
  });
});

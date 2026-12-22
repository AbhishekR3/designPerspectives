/** The Key code section's text rules (Wave 5a, COD-15, ui/src/panels/keyCodeText.ts): the name a search line pins is the whole name around the match, never a part of it or a name that may be cut off; a line with no name has no Pin of its own; an entry's label and its check in words. */

import { describe, expect, it } from "vitest";
import { checkLine, keyCodeLabel, linePin, nameAt, sameEntry } from "../../ui/src/panels/keyCodeText.js";
import type { CodeGate, CodeSource } from "../../src/core/codeFiles.js";
import { searchCode } from "../../src/core/codeSearch.js";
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

  it("gives no name touching the edge of a line the search cut, also when the cut dropped a unit at each edge", () => {
    // Letters outside the BMP on both sides: the cut keeps whole characters, so the text shown is two units short of the cap.
    const line = "𝑥".repeat(150) + "  key_name_x" + "𝑦".repeat(150);
    const one: CodeSource = {
      hasRoot: true,
      label: "one file",
      kind: (rel) => (rel === "a.ts" ? "file" : rel === "" ? "dir" : null),
      list: (rel) => (rel === "" ? [{ name: "a.ts", type: "file" }] : []),
      read: (rel) => (rel === "a.ts" ? `${line}\n` : null),
    };
    const open: CodeGate = { allows: () => true, closed: () => null, mask: (_rel, text) => text };
    const shown = searchCode(one, open, "key_name_x").files[0]?.lines[0];
    expect(shown?.text.length).toBe(CODE_SEARCH_LINE_CHARS - 2);
    // The name runs on past the end of what is shown: it is not given.
    expect(shown && nameAt(shown)).toBeUndefined();
    // A line that short which was not cut gives its name.
    const whole = "y".repeat(CODE_SEARCH_LINE_CHARS - 13) + " tail_name";
    expect(nameAt(at(whole, "tail"))).toBe("tail_name");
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

describe("linePin: what a search line's Pin keeps", () => {
  it("the name around the match at that line, or nothing when no name can be taken there", () => {
    expect(linePin("src/a.ts", { ...at("export function convertAll(txs) {", "conv"), line: 42 })).toEqual({ path: "src/a.ts", name: "convertAll", line: 42 });
    // A kebab-case match is not a name: the line has no Pin, and the file's own Pin covers the file.
    expect(linePin("src/a.css", { ...at(".parse-order { color: red }", "parse-order"), line: 3 })).toBeNull();
    expect(linePin("src/a.ts", { line: 1, text: "abc", at: [2, 9] })).toBeNull();
  });
});

describe("checkLine: an entry's check in words", () => {
  const entry = { path: "src/a.ts", name: "f" };
  it("says Not checked once, in the server's words, and puts Warning before a problem", () => {
    expect(checkLine({ entry, status: "not-checked", text: "Not checked: it is in the intake's must-not-open list." })).toEqual({
      text: "Not checked: it is in the intake's must-not-open list.",
      warn: false,
    });
    expect(checkLine({ entry, status: "ok", line: 6, text: "Found at line 6." })).toEqual({ text: "Found at line 6.", warn: false });
    expect(checkLine({ entry: { path: "src/a.ts" }, status: "ok", text: "The file is there." })).toEqual({ text: "Found.", warn: false });
    expect(checkLine({ entry, status: "moved", line: 9, text: "Moved to line 9 (pinned at line 6)." })).toEqual({ text: "Moved to line 9 (pinned at line 6).", warn: false });
    expect(checkLine({ entry, status: "name-missing", text: '"f" is not in the file any more.', rule: "key-code/name-missing" })).toEqual({
      text: 'Warning: "f" is not in the file any more.',
      warn: true,
    });
  });
});

describe("checkLine with a line that looks like the definition", () => {
  const entry = { path: "a.ts", name: "f" };

  it("says it for a found entry, adds it to the server's words for a moved one, and not otherwise", () => {
    expect(checkLine({ entry, status: "ok", line: 42, def: true, text: "Found at line 42." })).toEqual({ text: "Found at line 42, looks like the definition.", warn: false });
    expect(checkLine({ entry, status: "moved", line: 9, def: true, text: "Moved to line 9 (pinned at line 4)." })).toEqual({
      text: "Moved to line 9 (pinned at line 4), looks like the definition.",
      warn: false,
    });
    expect(checkLine({ entry, status: "ok", line: 42, text: "Found at line 42." }).text).toBe("Found at line 42.");
  });
});

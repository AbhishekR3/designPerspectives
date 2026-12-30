/** A key or an ID as a part of an address (Wave 38b, HUB-03): a text that holds half of a character pair gives an address, so that one project's file cannot take the home page of a hub down. */

import { describe, expect, it } from "vitest";
import { encodePart } from "../../ui/src/common/encodePart.js";

describe("a part of an address", () => {
  it("is what the browser makes of it for every whole text", () => {
    for (const text of ["", "containers-shop", "a b/c?d#e&f%", "Größe", "日本", "🙂", "a🙂b"]) expect(encodePart(text)).toBe(encodeURIComponent(text));
  });

  it("has the replacement character for half of a pair, and nothing throws", () => {
    for (const text of ["\ud800", "a\udc00b", "\udc00\ud800", "🙂\ud83d"]) expect(decodeURIComponent(encodePart(text)).replace("🙂", "")).toMatch(/^[ab]?\ufffd+[ab]?$/);
  });
});

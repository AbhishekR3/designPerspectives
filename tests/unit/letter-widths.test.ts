/** How wide the letters are in the texts of a diagram (Wave 38c, ui/src/canvas/labelSize.ts): each letter of a mark as the font file has it, and in every other text not less than that. */

import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { markTextWidth, textWidth } from "../../ui/src/canvas/labelSize.js";
import { openFont, widthsIn } from "./fontFile.js";

const font = openFont(fs.readFileSync("ui/src/fonts/inter-latin.woff2"));
const LETTERS = Array.from({ length: 95 }, (_, i) => String.fromCharCode(32 + i));

describe("the widths of letters", () => {
  it("in a mark are those of the font at its weight, rounded up", () => {
    const real = widthsIn(font, 500);
    for (const c of LETTERS) {
      const more = markTextWidth(c, 1) - real(c);
      expect(more >= -1e-9 && more < 0.001 + 1e-9, `${c}: ${markTextWidth(c, 1)}, in the font ${real(c)}`).toBe(true);
    }
    expect(markTextWidth("Sensitive: restricted", 10)).toBeCloseTo([..."Sensitive: restricted"].reduce((w, c) => w + real(c), 0) * 10, 0);
  });

  it("in any other text are not less than in the font, at the two weights that a label uses", () => {
    for (const weight of [400, 500]) {
      const real = widthsIn(font, weight);
      const short = LETTERS.filter((c) => textWidth(c, 1) < real(c) - 0.002);
      expect(short, `weight ${weight}`).toEqual([]);
    }
  });

  it("of a letter that the table does not have, such as one of another alphabet, are the generous ones", () => {
    for (const text of ["é", "Ж", "支", "★", "·", "🔒"]) expect(markTextWidth(text, 10), text).toBeCloseTo(textWidth(text, 10), 5);
    // As a browser draws them on a Mac at 10 px: with less, "★ Scalability" ends in dots although it has room.
    for (const [text, drawn] of [
      ["★", 10.38],
      ["支", 10.23],
      ["🔒", 14],
    ] as const)
      expect(markTextWidth(text, 10), text).toBeGreaterThanOrEqual(drawn);
  });
});

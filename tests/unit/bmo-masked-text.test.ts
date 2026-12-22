/** The "send as it is" list of the BMO preview (Wave 5b, ui/src/common/maskedText.ts): which files' values get no tick box, the same files the server never lets through. */

import { describe, expect, it } from "vitest";
import { isHidden } from "../../src/core/util.js";
import { alwaysHidden } from "../../ui/src/common/maskedText.js";

describe("alwaysHidden", () => {
  it("is true for a dot file or a file in a dot folder, as the server has it", () => {
    const files = [".env.example", ".github/workflows/x.yml", "a/.config/b.json", "a\\.b\\c", "src/env.example", "./src/a.ts", "a/../b.ts", "a.b/c"];
    expect(files.map(alwaysHidden)).toEqual([true, true, true, true, false, false, false, false]);
    for (const f of files) expect(alwaysHidden(f)).toBe(isHidden(f));
  });
});

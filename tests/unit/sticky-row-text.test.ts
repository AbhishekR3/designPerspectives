/** The row of a sticky note in the panels' list (ui/src/panels/stickyText.ts): its first line as plain text, without the Markdown marks. */

import { describe, expect, it } from "vitest";
import { firstLine } from "../../ui/src/panels/stickyText.js";

describe("firstLine", () => {
  it("leaves the Markdown marks out", () => {
    expect(firstLine("**Rate limits** live at the gateway.")).toBe("Rate limits live at the gateway.");
    expect(firstLine("# Open points\n\nOne.")).toBe("Open points");
    expect(firstLine("- `retry` *twice*\n- then stop")).toBe("retry twice");
    expect(firstLine("See [the runbook](https://example.com/runbook) first")).toBe("See the runbook first");
    expect(firstLine("```\n**kept in code**\n```")).toBe("**kept in code**");
  });

  it("keeps a sign that is no mark, and text that only looks like HTML", () => {
    expect(firstLine("2 * 3 is not 2_3")).toBe("2 * 3 is not 2_3");
    expect(firstLine("<b>bold</b>")).toBe("<b>bold</b>");
  });

  it("is the first line that has text, cut at 70 characters of what is shown", () => {
    expect(firstLine("\n\n  first  \nsecond")).toBe("first");
    expect(firstLine(`**${"a".repeat(70)}**`)).toBe("a".repeat(70));
    expect(firstLine("a".repeat(71))).toBe(`${"a".repeat(70)}…`);
  });

  it("names a picture by its description, and says so when there are no words", () => {
    const hash = "a".repeat(64);
    expect(firstLine(`![the old flow](attachment:${hash})`)).toBe("the old flow");
    expect(firstLine(`![](attachment:${hash})`)).toBe("(no text)");
    expect(firstLine(`![](attachment:${hash})\n\nand words`)).toBe("and words");
    expect(firstLine("  \n ")).toBe("");
  });
});

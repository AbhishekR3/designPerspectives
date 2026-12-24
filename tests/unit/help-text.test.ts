/** The help card's search results as readable text (src/shared/helpText.ts, GET /api/help/search): a plain-text excerpt, the section in blocks (tables, command help, links into the repository), the size bound and its mark, and that `dp help`'s own snippet stays as it was. */

import { describe, expect, it } from "vitest";
import { loadCorpus } from "../../src/assistant/help.js";
import { snippetOfSection } from "../../src/assistant/helpSnippet.js";
import { boundedText, HELP_TEXT_MAX, helpBlocks, helpExcerpt } from "../../src/shared/helpText.js";
import { markdownBlocks } from "../../src/shared/markdown.js";
import type { HelpSearchResponse } from "../../src/shared/types.js";
import { client, demoDir, ok } from "./helpers.js";

const DOC = "docs/x.md";
const any = () => true;
const none = () => false;

describe("helpBlocks", () => {
  it("joins wrapped lines, keeps web links, and leaves the text of a link into the repository", () => {
    const text = "A **draft** is\na copy, see [the how-to](planned-change.md#x) and\n[the site](https://example.com/a).\n\n- one\n  goes on\n- two [`notes`](../notes/a.md)";
    expect(helpBlocks(DOC, text)).toEqual([{ type: "md", text: "A **draft** is a copy, see the how-to and [the site](https://example.com/a).\n\n- one goes on\n- two `notes`" }]);
  });

  it("leaves code alone: a fence with table bars and a link, a code span with a link", () => {
    const fenced = "```md\n| a | b |\n| - | - |\n[x](y.md)\n```";
    expect(helpBlocks(DOC, fenced)).toEqual([{ type: "md", text: fenced.replace("```md", "```") }]);
    expect(helpBlocks(DOC, "Write `[x](y.md)` there.")).toEqual([{ type: "md", text: "Write `[x](y.md)` there." }]);
  });

  it("keeps code inside a list as code, without the list's indentation", () => {
    const text = "- The message:\n\n    ```\n    Title\n\n      - deeper\n    Applied-by: x\n    ```\n- Next";
    expect(helpBlocks(DOC, text)).toEqual([{ type: "md", text: "- The message:\n\n```\nTitle\n\n  - deeper\nApplied-by: x\n```\n\n- Next" }]);
  });

  it("reads a table between text, with a bar inside a cell", () => {
    expect(helpBlocks(DOC, "Before\n\n| Piece | What |\n| --- | :-: |\n| **Draft** | `a\\|b` in [x](y.md) |\n| Base | |\nAfter")).toEqual([
      { type: "md", text: "Before" },
      {
        type: "table",
        head: ["Piece", "What"],
        rows: [
          ["**Draft**", "`a|b` in x"],
          ["Base", ""],
        ],
      },
      { type: "md", text: "After" },
    ]);
  });

  it("reads a command's help: paragraphs, and an option with what it does over several lines, as literal text", () => {
    const text = "Usage: dp x [options]\n\nWrites a\nfile.\n\nOptions:\n  --out <f>   The *folder*\n              to write.\n  -h, --help  display help\n  name";
    expect(helpBlocks("cli", text)).toEqual([
      { type: "text", text: "Usage: dp x [options]" },
      { type: "text", text: "Writes a file." },
      { type: "text", text: "Options:" },
      {
        type: "table",
        head: ["", ""],
        rows: [
          ["`--out <f>`", "The \\*folder\\* to write."],
          ["`-h, --help`", "display help"],
          ["`name`", ""],
        ],
      },
    ]);
  });

  it("gives nothing for a heading with no text of its own, and a hint of the card as it is", () => {
    expect(helpBlocks(DOC, "\n")).toEqual([]);
    expect(helpBlocks("ui", "*: all")).toEqual([{ type: "text", text: "*: all" }]);
  });
});

describe("helpExcerpt", () => {
  it("is the first piece that matches, else the first, as plain text", () => {
    const text = "First [line](a.md).\n\n| Piece | What | Where |\n| - | - | - |\n| **Draft** | A `copy` | here |\n\n- **One** draft\n  per change";
    expect(helpExcerpt(DOC, text, none)).toBe("First line.");
    expect(helpExcerpt(DOC, text, (p) => p.includes("copy"))).toBe("Draft: A copy · here");
    expect(helpExcerpt(DOC, text, (p) => p.includes("change"))).toBe("One draft per change");
    expect(helpExcerpt(DOC, "", any)).toBe("");
  });

  it("is cut at a word", () => {
    expect(helpExcerpt(DOC, "alpha beta gamma delta", any, 14)).toBe("alpha beta…");
    expect(helpExcerpt(DOC, "abcdefghijklmnop", any, 10)).toBe("abcdefghi…");
  });

  it("shows no raw Markdown for any section of dp's docs", () => {
    const raw = loadCorpus()
      .filter((s) => s.file !== "ui")
      .map((s) => `${s.id}: ${helpExcerpt(s.file, s.text, none)}`)
      .filter((e) => /\*\*|`|\]\(|: \|/.test(e));
    expect(raw).toEqual([]);
    const fences = loadCorpus().filter((s) => helpBlocks(s.file, s.text).some((b) => b.type === "md" && markdownBlocks(b.text).some((m) => m.type !== "code" && JSON.stringify(m).includes("```"))));
    expect(fences.map((s) => s.id)).toEqual([]);
  });
});

describe("GET /api/help/search", () => {
  it("answers each result with its text, whole or cut at a line end and marked, and a plain excerpt", async () => {
    const corpus = new Map(loadCorpus().map((s) => [s.id, s]));
    expect(Math.max(...[...corpus.values()].map((s) => s.text.length))).toBeGreaterThan(HELP_TEXT_MAX);
    const c = client(demoDir());
    let cut = 0;
    let table = 0;
    for (const q of ["apply a draft", "commands", "security model hidden paths"]) {
      const r = (await ok(c.get(`/api/help/search?q=${encodeURIComponent(q)}&limit=20`))) as HelpSearchResponse;
      expect(r.hits.length).toBeGreaterThan(0);
      for (const h of r.hits) {
        const whole = corpus.get(h.id)!.text;
        expect(h.text!.length).toBeLessThanOrEqual(HELP_TEXT_MAX);
        expect(whole.startsWith(h.text!)).toBe(true);
        expect(h.textCut === true).toBe(h.text !== whole);
        expect(h.snippet).not.toMatch(/\*\*|^\|/);
        if (h.textCut) cut++;
        if (snippetOfSection(whole, q).startsWith("|")) table++; // `dp help` still prints the line as the file has it
      }
    }
    expect(cut).toBeGreaterThan(0);
    expect(table).toBeGreaterThan(0);
  });

  it("boundedText cuts at the last line end, or in a line that is longer than the bound", () => {
    expect(boundedText("short", 10)).toEqual({ text: "short" });
    expect(boundedText("one\ntwo\nthree", 9)).toEqual({ text: "one\ntwo", textCut: true });
    expect(boundedText("abcdefghijkl", 5)).toEqual({ text: "abcde", textCut: true });
  });
});

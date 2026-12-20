/** Wave 16a Markdown for stored files: `![alt](attachment:<64 hex>)` is an image node and `[text](attachment:<hash>)` an attachment node; a remote, data, short, upper-case or otherwise odd image stays literal text; `attachmentRefsIn` lists each hash once and skips code. */
import { describe, expect, it } from "vitest";
import { attachmentRefsIn, inlineMarkdown, inlineText, markdownBlocks, type MdInline } from "../../src/shared/markdown.js";

const A = "ab".repeat(32);
const B = "01".repeat(32);

/** Every node of a tree, flat. */
const flat = (nodes: MdInline[]): MdInline[] => nodes.flatMap((n) => [n, ...("children" in n ? flat(n.children) : [])]);

describe("inline", () => {
  it("![alt](attachment:<hash>) is an image node holding the hash and the alt text", () => {
    expect(inlineMarkdown(`![the board](attachment:${A})`)).toEqual([{ type: "image", hash: A, alt: "the board" }]);
    expect(inlineMarkdown(`before ![**bold** alt](attachment:${A}) after`)).toEqual([
      { type: "text", text: "before " },
      { type: "image", hash: A, alt: "bold alt" },
      { type: "text", text: " after" },
    ]);
  });

  it("[text](attachment:<hash>) is an attachment node with the text as children", () => {
    expect(inlineMarkdown(`[the *runbook*](attachment:${B})`)).toEqual([
      {
        type: "attachment",
        hash: B,
        children: [
          { type: "text", text: "the " },
          { type: "em", children: [{ type: "text", text: "runbook" }] },
        ],
      },
    ]);
  });

  const literal: [string, string][] = [
    ["a remote image", "![a](https://tracker.example/pixel.png)"],
    ["a plain http image", "![a](http://tracker.example/pixel.png)"],
    ["a protocol-relative image", "![a](//tracker.example/pixel.png)"],
    ["a data image", "![a](data:image/png;base64,iVBORw0KGgo=)"],
    ["a javascript image", "![a](javascript:alert(1))"],
    ["a short hash", "![a](attachment:abcd)"],
    ["a 63 digit hash", `![a](attachment:${A.slice(1)})`],
    ["a 65 digit hash", `![a](attachment:${A}0)`],
    ["an upper-case hash", `![a](attachment:${A.toUpperCase()})`],
    ["a hash with a path", `![a](attachment:../${A})`],
    ["a hash with a title", `![a](attachment:${A} "t")`],
    ["a relative image", "![a](pixel.png)"],
  ];
  for (const [what, text] of literal) {
    it(`${what} stays literal text: no image node, no link`, () => {
      const nodes = inlineMarkdown(text);
      expect(
        flat(nodes).filter((n) => n.type !== "text"),
        text,
      ).toEqual([]);
      expect(inlineText(nodes)).toBe(text);
    });
  }

  it("a link with another scheme or a bad hash is no attachment either, and a normal https link still is a link", () => {
    expect(flat(inlineMarkdown("[x](attachment:abcd)")).filter((n) => n.type !== "text")).toEqual([]);
    expect(flat(inlineMarkdown(`[x](attachment:${A.toUpperCase()})`)).filter((n) => n.type !== "text")).toEqual([]);
    expect(inlineMarkdown("[x](https://example.com)")).toEqual([{ type: "link", href: "https://example.com/", children: [{ type: "text", text: "x" }] }]);
  });

  it("an attachment node never holds another attachment or an image in its text", () => {
    for (const text of [`[see ![a](attachment:${A})](attachment:${B})`, `[![a](attachment:${A})](attachment:${B})`, `[[x](attachment:${A})](attachment:${B})`]) {
      for (const n of flat(inlineMarkdown(text)))
        if (n.type === "attachment")
          expect(
            flat(n.children).filter((c) => c.type === "image" || c.type === "attachment"),
            text,
          ).toEqual([]);
    }
  });

  it("an HTML tag in the alt text or the text stays text", () => {
    const nodes = inlineMarkdown(`![<img src=x onerror=1>](attachment:${A})`);
    expect(nodes).toEqual([{ type: "image", hash: A, alt: "<img src=x onerror=1>" }]);
  });
});

describe("attachmentRefsIn", () => {
  it("lists each stored file once, in order of first use, from paragraphs and lists", () => {
    const text = `Intro ![a](attachment:${B}) and [b](attachment:${A}).\n\n- item ![c](attachment:${A})\n- [d](attachment:${B})\n\n1. ![e](attachment:${"cd".repeat(32)})`;
    expect(attachmentRefsIn(text)).toEqual([B, A, "cd".repeat(32)]);
  });

  it("skips code, remote images and bad hashes", () => {
    expect(attachmentRefsIn("`![a](attachment:" + A + ")`")).toEqual([]);
    expect(attachmentRefsIn("```\n![a](attachment:" + A + ")\n```")).toEqual([]);
    expect(attachmentRefsIn("![a](https://example.com/a.png) ![b](attachment:abcd)")).toEqual([]);
    expect(attachmentRefsIn("no references here")).toEqual([]);
    expect(attachmentRefsIn("")).toEqual([]);
  });

  it("finds a reference inside emphasis and in a heading's paragraph neighbours, and agrees with the blocks parser", () => {
    expect(attachmentRefsIn(`**![a](attachment:${A})**`)).toEqual([A]);
    expect(attachmentRefsIn(`*see [b](attachment:${B})*`)).toEqual([B]);
    expect(markdownBlocks(`![a](attachment:${A})`)).toEqual([{ type: "p", text: `![a](attachment:${A})` }]);
  });
});

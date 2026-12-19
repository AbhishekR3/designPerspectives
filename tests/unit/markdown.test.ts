/** The shared safe Markdown parser (notes, sticky notes, BMO answers): blocks, inline emphasis and code, http/https links only, no HTML or images, line breaks kept. */
import { describe, expect, test } from "vitest";
import { inlineMarkdown, inlineText, markdownBlocks, safeLinkUrl, type MdInline } from "../../src/shared/markdown.js";

const t = (text: string): MdInline => ({ type: "text", text });
/** Every link in a tree of inline nodes. */
const links = (nodes: MdInline[]): string[] => nodes.flatMap((n) => (n.type === "link" ? [n.href] : n.type === "strong" || n.type === "em" ? links(n.children) : []));

describe("blocks", () => {
  test("paragraphs, bullet and numbered lists (with their first number), and code", () => {
    expect(markdownBlocks("One\ntwo\n\n- a\n* b\n  more\n+ c\n\n3. x\n4) y\n\nthen\n1. z\n\n```ts\nlet a = 1;\n\n<b>\n```\nafter")).toEqual([
      { type: "p", text: "One\ntwo" },
      { type: "ul", items: ["a", "b more", "c"] },
      { type: "ol", items: ["x", "y"], start: 3 },
      { type: "p", text: "then" },
      { type: "ol", items: ["z"] },
      { type: "code", text: "let a = 1;\n\n<b>" },
      { type: "p", text: "after" },
    ]);
  });

  test("an unclosed fence runs to the end and is still code; a shorter or other fence does not close it", () => {
    expect(markdownBlocks("Intro\n````\ncode\n```\n~~~\n# not a heading")).toEqual([
      { type: "p", text: "Intro" },
      { type: "code", text: "code\n```\n~~~\n# not a heading" },
    ]);
    expect(markdownBlocks("~~~\nx\n~~~~\ny")).toEqual([
      { type: "code", text: "x" },
      { type: "p", text: "y" },
    ]);
  });

  test("headings: one to three # are level 3, then 4, 5 and 6; a closing # run is dropped; #word and a bare # are text", () => {
    expect(markdownBlocks("# A\n## B\n### C\n#### D\n##### E\n###### F\n####### G\n# Closed ##\n#tag\n#")).toEqual([
      { type: "h", level: 3, text: "A" },
      { type: "h", level: 3, text: "B" },
      { type: "h", level: 3, text: "C" },
      { type: "h", level: 4, text: "D" },
      { type: "h", level: 5, text: "E" },
      { type: "h", level: 6, text: "F" },
      { type: "p", text: "####### G" },
      { type: "h", level: 3, text: "Closed" },
      { type: "p", text: "#tag\n#" },
    ]);
  });

  test("Windows line ends are read as line breaks", () => {
    expect(markdownBlocks("a\r\nb\r\n\r\nc")).toEqual([
      { type: "p", text: "a\nb" },
      { type: "p", text: "c" },
    ]);
  });
});

describe("inline", () => {
  test("line breaks inside a paragraph are kept", () => {
    expect(inlineMarkdown("first\nsecond")).toEqual([t("first"), { type: "br" }, t("second")]);
  });

  test("strong, emphasis and code, nested", () => {
    expect(inlineMarkdown("**bold *and em* text**")).toEqual([{ type: "strong", children: [t("bold "), { type: "em", children: [t("and em")] }, t(" text")] }]);
    expect(inlineMarkdown("*em **strong** em*")).toEqual([{ type: "em", children: [t("em "), { type: "strong", children: [t("strong")] }, t(" em")] }]);
    expect(inlineMarkdown("***both***")).toEqual([{ type: "strong", children: [{ type: "em", children: [t("both")] }] }]);
    expect(inlineMarkdown("__strong__ and `a *b* c`")).toEqual([{ type: "strong", children: [t("strong")] }, t(" and "), { type: "code", text: "a *b* c" }]);
    expect(inlineMarkdown("``a ` b``")).toEqual([{ type: "code", text: "a ` b" }]);
  });

  test("stray markers, snake_case, escapes and unclosed code stay text", () => {
    expect(inlineText(inlineMarkdown("2 * 3 * 4"))).toBe("2 * 3 * 4");
    expect(inlineMarkdown("my__snake__case")).toEqual([t("my__snake__case")]);
    expect(inlineMarkdown("\\*not em\\*")).toEqual([t("*not em*")]);
    expect(inlineMarkdown("a `b")).toEqual([t("a `b")]);
    expect(inlineMarkdown("**open")).toEqual([t("**open")]);
  });

  test("raw HTML and attribute injection are text", () => {
    for (const s of ["<script>alert(1)</script>", "<img src=x onerror=alert(1)>", '"><x onclick=alert(1)>', '<a href="javascript:alert(1)">x</a>', "&lt;b&gt; &#106;"]) {
      expect(inlineMarkdown(s)).toEqual([t(s)]);
    }
    expect(markdownBlocks("<div>\n<b>x</b>\n</div>")).toEqual([{ type: "p", text: "<div>\n<b>x</b>\n</div>" }]);
  });

  test("images are never shown: ![alt](src) stays its literal text and is no link", () => {
    expect(inlineMarkdown("see ![logo](https://example.com/a.png) here")).toEqual([t("see ![logo](https://example.com/a.png) here")]);
    expect(inlineMarkdown("![x](javascript:alert(1))")).toEqual([t("![x](javascript:alert(1))")]);
  });
});

describe("links", () => {
  test("http and https links are kept, with the URL normalised and the text parsed", () => {
    expect(inlineMarkdown("Read [the **docs**](https://example.com/a?b=1#c) and [this](http://example.org)")).toEqual([
      t("Read "),
      { type: "link", href: "https://example.com/a?b=1#c", children: [t("the "), { type: "strong", children: [t("docs")] }] },
      t(" and "),
      { type: "link", href: "http://example.org/", children: [t("this")] },
    ]);
    expect(links(inlineMarkdown("[x](HTTPS://Example.COM/path_(1))"))).toEqual(["https://example.com/path_(1)"]);
    expect(links(inlineMarkdown("**see [x](https://a.example)**"))).toEqual(["https://a.example/"]);
  });

  test("every other scheme, relative or obfuscated URL renders as the literal text", () => {
    const bad = [
      "javascript:alert(1)",
      "JaVaScRiPt:alert(1)",
      "data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==",
      "vbscript:msgbox(1)",
      "&#106;avascript:alert(1)",
      "&#x6A;avascript:alert(1)",
      "java\tscript:alert(1)",
      "java\u0000script:alert(1)",
      "\u0001javascript:alert(1)",
      "//evil.com",
      "/relative/path",
      "relative.html",
      "#top",
      "http:evil.com",
      "ftp://example.com",
      "mailto:a@example.com",
      "file:///etc/passwd",
      "https://exa\u200bmple.com",
      "http://",
    ];
    for (const url of bad) {
      const src = `[click](${url})`;
      expect(links(inlineMarkdown(src)), url).toEqual([]);
      expect(inlineText(inlineMarkdown(src)), url).not.toBe("click");
      expect(safeLinkUrl(url), url).toBeNull();
    }
    expect(inlineMarkdown("[click](javascript:alert(1))")).toEqual([t("[click](javascript:alert(1))")]);
    expect(inlineMarkdown("[click](//evil.com)")).toEqual([t("[click](//evil.com)")]);
  });

  test("bare URLs are not made into links", () => {
    expect(inlineMarkdown("Go to https://example.com now")).toEqual([t("Go to https://example.com now")]);
    expect(inlineMarkdown("<https://example.com>")).toEqual([t("<https://example.com>")]);
  });

  test("a link inside link text is not made", () => {
    expect(links(inlineMarkdown("[a [b](https://b.example)](https://a.example)"))).toEqual(["https://b.example/"]);
  });
});

describe("size", () => {
  test("a long note with many unclosed markers is parsed quickly", () => {
    const text = "*a _b [d ![e ".repeat(20000);
    const start = Date.now();
    expect(inlineText(inlineMarkdown(text))).toBe(text);
    expect(Date.now() - start).toBeLessThan(2000);
  });
});

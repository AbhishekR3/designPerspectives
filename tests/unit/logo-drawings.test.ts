/** The drawings of the logos (MOD-23, scripts/make-logos.ts): only drawing elements get through, the committed file is what the script writes, and each logo of the table has one. */
import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { cleanDrawing, DRAWINGS_FILE, inOneColour, logosText } from "../../scripts/make-logos.js";
import { LOGO_ROWS } from "../../src/shared/logoTable.js";
import { LOGOS, type LogoDrawings } from "../../src/shared/logos.js";

const text = fs.readFileSync(DRAWINGS_FILE, "utf8");
const drawings = JSON.parse(text) as LogoDrawings;

describe("what may stand in a drawing", () => {
  it("lets a drawing through, with short names for its parts", () => {
    expect(
      cleanDrawing(
        '<defs><linearGradient id="svgIDa-1" x1="0%" gradientTransform="rotate(90)"><stop offset="0" stop-color="#fff"/></linearGradient></defs><path fill="url(#svgIDa-1)" d="M0 0h1.5e-3z"/>',
      ),
    ).toBe('<defs><linearGradient id="p0" x1="0%" gradientTransform="rotate(90)"><stop offset="0" stop-color="#fff"/></linearGradient></defs><path fill="url(#p0)" d="M0 0h1.5e-3z"/>');
    // Two parts whose names begin alike keep each their own.
    expect(cleanDrawing('<g id="a"/><g id="ab"/><use href="#ab"/><use href="#a"/>')).toBe('<g id="p0"/><g id="p1"/><use href="#p1"/><use href="#p0"/>');
  });

  it.each([
    ["a script", "<script>alert(1)</script>"],
    ["a script inside a group", "<g><script/></g>"],
    ["something that runs", '<path onload="alert(1)" d="M0 0"/>'],
    ["something that runs at a click", '<g onclick="x"><path d="M0 0"/></g>'],
    ["a link", '<a href="https://example.com"><path d="M0 0"/></a>'],
    ["a picture", '<image href="data:image/png;base64,AAAA"/>'],
    ["an address of a part", '<use href="https://example.com/a.svg#b"/>'],
    ["an address in a script's words", '<use href="javascript:alert(1)"/>'],
    ["an address in the older form", '<use xlink:href="#a"/>'],
    ["an address as a colour", '<path fill="url(https://example.com/#a)" d="M0 0"/>'],
    ["an address as a mask", '<path mask="url(//example.com#a)" d="M0 0"/>'],
    ["a style", '<path style="fill:url(//example.com)" d="M0 0"/>'],
    ["a style sheet", "<style>@import url(//example.com)</style>"],
    ["a class", '<path class="a" d="M0 0"/>'],
    ["other HTML", "<foreignObject><p>hi</p></foreignObject>"],
    ["something that moves", '<animate attributeName="href" to="javascript:alert(1)"/>'],
    ["text", "<text>AWS</text>"],
    ["text between the parts", '<g>AWS<path d="M0 0"/></g>'],
    ["a comment", '<!-- a --><path d="M0 0"/>'],
    ["an entity", '<path d="M0&#32;0"/>'],
    ["a path that is none", '<path d="M0 0&quot;"/>'],
    ["a value without marks", "<path d=M0/>"],
    ["an unknown attribute", '<path data-x="1" d="M0 0"/>'],
    ["a name of an object", '<path constructor="1" d="M0 0"/>'],
    ["an element that is not closed", '<g><path d="M0 0"/>'],
    ["an element that closes another", "<g><defs></g></defs>"],
    ["a part that is not there", '<path fill="url(#a)" d="M0 0"/>'],
  ])("stops at %s", (_what, body) => {
    expect(() => cleanDrawing(body)).toThrow();
  });
});

describe("a logo in one colour", () => {
  it("draws a black one in white and a white one in black, and leaves what is not painted", () => {
    expect(inOneColour('<path fill="#1f1f1f" stroke="none" d="M0 0"/><path d="M1 1"/>', "white")).toBe('<g fill="#fff"><path fill="#fff" stroke="none" d="M0 0"/><path d="M1 1"/></g>');
    expect(inOneColour('<path fill="#ffffff" d="M0 0"/>', "black")).toBe('<path fill="#000" d="M0 0"/>');
  });
  it("never takes a colour away", () => {
    expect(() => inOneColour('<path fill="#e6522c" d="M0 0"/>', "white")).toThrow("#e6522c");
    expect(() => inOneColour('<path fill="#000"/><path fill="url(#p0)" d="M0 0"/>', "white")).toThrow();
    expect(() => inOneColour('<path d="M0 0"/>', "black")).toThrow();
  });
});

describe("ui/public/assets/logos.json", () => {
  it("is what `npm run make-logos` writes from the table", async () => {
    // Not with toBe: a difference would print all of it.
    expect((await logosText()) === text, "run `npm run make-logos` at the top of the repository, then build the page").toBe(true);
  });

  it("has one drawing for each logo of the table, and no other", () => {
    expect(Object.keys(drawings).sort()).toEqual(LOGOS.map((l) => l.id).sort());
    expect(new Set(LOGO_ROWS.map(([, , , needs]) => JSON.stringify(needs ?? {}))).size).toBeGreaterThan(3);
  });

  it("holds the white or black form where the table asks for one, and only there", () => {
    const differs = (l: (typeof LOGOS)[number], theme: "dark" | "light") => !!drawings[l.id]![theme] !== ["white", "black"].includes(l.needs[theme] ?? "");
    expect(LOGOS.filter((l) => differs(l, "dark") || differs(l, "light")).map((l) => l.name)).toEqual([]);
  });

  it("nothing in it can run, links anywhere or names an address, and none is large", () => {
    expect(/<(?!\/?(?:g|path|rect|circle|ellipse|polygon|polyline|line|defs|use|linearGradient|radialGradient|stop|clipPath|mask)[\s/>])/.exec(text)?.[0]).toBeUndefined();
    expect(/https?:|javascript:|\bon[a-z]+=|style=|<!|&/i.exec(text)?.[0]).toBeUndefined();
    expect(Object.entries(drawings).filter(([, d]) => d.art.length > 12 * 1024 || !/^-?[\d.]+ -?[\d.]+ [\d.]+ [\d.]+$/.test(d.box))).toEqual([]);
    expect(text.length).toBeLessThan(900 * 1024);
  });
});

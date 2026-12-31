/** A downloaded picture of a diagram: where the title, the diagram and the key go, the text that XML allows, the arrowheads' IDs, the one SVG file and the sizes of a PNG (ui/src/canvas/picture.ts). */

import { describe, expect, test } from "vitest";
import { COLOURS } from "../../ui/src/colours.js";
import {
  canvasSize,
  cleanDeep,
  cleanXml,
  composeSvg as compose,
  joinBounds,
  PICTURE_TEXT,
  PICTURE_FONT,
  pictureHeadId,
  planPicture,
  ratiosToTry,
  withFont,
  wrapText,
  type Measure,
  type PicturePlan,
  type PlannedText,
} from "../../ui/src/canvas/picture.js";
import { FONT_NAME, fontRule, partsFor, type FontPart } from "../../ui/src/fonts/parts.js";
import { KEY_GROUP_TITLE, KEY_GROUPS, type KeyGroup, type KeyRow, type PictureHeading } from "../../ui/src/common/keyTypes.js";

/** Every character as wide as 0.6 of the size of the font. */
const measure: Measure = (text, font) => Array.from(text).length * 0.6 * Number(/(\d+)px/.exec(font)?.[1]);
const sample = { w: 34, h: 20 };
const heading: PictureHeading = { title: "Container diagram of Shop", lines: ["C4 level 2: containers. Main model. 28 December 2026"] };
const rowsOf = (group: KeyGroup, n: number, label = (i: number) => `${KEY_GROUP_TITLE[group]} ${i}`): KeyRow[] =>
  Array.from({ length: n }, (_, i) => ({ id: `${group}-${i}`, group, label: label(i), sample: { type: "dot", color: "#38bdf8" } }));
const plan = (o: { bounds?: { x: number; y: number; w: number; h: number }; heading?: PictureHeading | null; rows?: KeyRow[] } = {}): PicturePlan =>
  planPicture({ bounds: o.bounds ?? { x: 0, y: 0, w: 900, h: 500 }, heading: o.heading === undefined ? heading : o.heading, rows: o.rows ?? [], sample, measure });

/** The rectangle a planned text covers. */
const boxOf = (t: PlannedText) => {
  const { size, line } = PICTURE_TEXT[t.kind];
  return { x: t.x, y: t.y - size, w: Math.max(...t.lines.map((l) => measure(l.trimEnd(), `${size}px`))), h: size * 1.3 + (t.lines.length - 1) * line };
};
type Box = { x: number; y: number; w: number; h: number };
const overlap = (a: Box, b: Box) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/** What every picture with a key has to keep: nothing outside, nothing over something else, each group in its order under its own heading. */
function checkPlan(p: PicturePlan, rows: KeyRow[]) {
  const key = p.key;
  if (!key) throw new Error("no key");
  const parts: [string, Box][] = [
    ...(p.title ? [["title", boxOf(p.title)] as [string, Box]] : []),
    ...p.about.map((t, i): [string, Box] => [`about ${i}`, boxOf(t)]),
    ["diagram", p.diagram],
    ["Key", boxOf(key.title)],
    ...key.groups.map((g): [string, Box] => [`heading ${g.group}`, boxOf(g.text)]),
    ...key.rows.map((r): [string, Box] => [`row ${r.row.id}`, r]),
  ];
  // Collected and compared once: with hundreds of rows there are a million pairs.
  const wrong: string[] = [];
  for (const [name, b] of parts) if (b.x < 40 || b.y < 20 || b.x + b.w > p.width - 40 || b.y + b.h > p.height - 20) wrong.push(`${name} leaves the picture`);
  parts.forEach(([name, a], i) => {
    for (const [other, b] of parts.slice(i + 1)) if (overlap(a, b)) wrong.push(`${name} lies over ${other}`);
  });
  for (const r of key.rows) {
    const text = boxOf(r.text);
    if (text.x < r.x + sample.w) wrong.push(`${r.row.id}: the label lies over its sample`);
    if (text.x + text.w > r.x + r.w || text.y + text.h > r.y + r.h + 2) wrong.push(`${r.row.id}: the label leaves its row`);
    if (r.text.lines.join("") !== r.row.label) wrong.push(`${r.row.id}: the label is not whole`);
  }
  expect(wrong).toEqual([]);
  // Every row once, in the order of the groups; a group has one heading, right above its first row.
  expect(key.rows.map((r) => r.row.id)).toEqual(KEY_GROUPS.flatMap((g) => rows.filter((r) => r.group === g).map((r) => r.id)));
  const groups = KEY_GROUPS.filter((g) => rows.some((r) => r.group === g));
  expect(key.groups.map((g) => g.group)).toEqual(groups);
  for (const g of key.groups) {
    const first = key.rows.find((r) => r.row.group === g.group)!;
    expect(g.text.lines).toEqual([KEY_GROUP_TITLE[g.group]]);
    expect(first.x).toBe(g.text.x);
    expect(first.y - g.text.y).toBeGreaterThan(0);
    expect(first.y - g.text.y).toBeLessThan(12);
  }
  return key;
}

describe("what the diagram covers", () => {
  test("a line far outside the boxes counts, and what was not measured does not", () => {
    const boxes = [
      { x: 100, y: 50, w: 200, h: 100 },
      { x: NaN, y: 0, w: 10, h: 10 },
    ];
    expect(joinBounds(boxes, [])).toEqual({ x: 100, y: 50, w: 200, h: 100 });
    expect(joinBounds(boxes, [[{ x: 300, y: 100 }], [{ x: -400, y: 900 }]])).toEqual({ x: -400, y: 50, w: 700, h: 850 });
  });

  test("a diagram with nothing in it", () => expect(joinBounds([], [])).toEqual({ x: 0, y: 0, w: 0, h: 0 }));

  test("many points", () => {
    const line = Array.from({ length: 300_000 }, (_, i) => ({ x: i, y: -i }));
    expect(joinBounds([], [line])).toEqual({ x: 0, y: -299_999, w: 299_999, h: 299_999 });
  });
});

describe("the plan", () => {
  test("title and key switched off: the diagram with an edge of 40, whatever rows there are", () => {
    const p = plan({ bounds: { x: -100.4, y: 20.2, w: 300, h: 200 }, heading: null, rows: rowsOf("boxes", 3) });
    expect(p).toEqual({ width: 381, height: 281, shift: { x: 141, y: 20 }, diagram: { x: 40, y: 40, w: 301, h: 201 }, title: null, about: [], key: null });
  });

  test("a wide diagram keeps its place at the left edge, the title above it and the key below it", () => {
    const rows = [...rowsOf("marks", 2), ...rowsOf("boxes", 4), ...rowsOf("lines", 3)];
    const p = plan({ bounds: { x: 60, y: -30, w: 1800, h: 500 }, rows });
    const key = checkPlan(p, rows);
    expect(p.width).toBe(1880);
    expect(p.diagram.x).toBe(40);
    expect(p.shift).toEqual({ x: -20, y: p.diagram.y + 30 });
    expect(p.title!.y).toBeLessThan(p.about[0]!.y);
    expect(p.about[0]!.y).toBeLessThan(p.diagram.y);
    expect(key.ruleY).toBeGreaterThanOrEqual(p.diagram.y + p.diagram.h);
  });

  test("a diagram of one box gets a picture that is wide enough to read, with the box in the middle", () => {
    const rows = [...rowsOf("boxes", 1), ...rowsOf("lines", 1)];
    const p = plan({ bounds: { x: 0, y: 0, w: 200, h: 100 }, rows });
    checkPlan(p, rows);
    expect(p.width).toBe(640);
    expect(p.diagram.x).toBe(220);
  });

  test("a long name without a space is broken and stays inside", () => {
    const title = `Component diagram of ${"Unbroken".repeat(80)}`;
    const rows = rowsOf("colours", 3, (i) => (i ? `Team ${i}` : "AlsoUnbroken".repeat(30)));
    const p = plan({ bounds: { x: 0, y: 0, w: 200, h: 100 }, heading: { title, lines: ["x".repeat(500)] }, rows });
    checkPlan(p, rows);
    expect(p.title!.lines.join("")).toBe(title);
    expect(p.title!.lines.length).toBeGreaterThan(5);
  });

  test("empty lines of a heading take no room, and a heading without rows has no key", () => {
    const p = plan({ heading: { title: heading.title, lines: ["", "  ", "One"] } });
    expect(p.about.map((t) => t.lines)).toEqual([["One"]]);
    expect(p.key).toBeNull();
    expect(p.height).toBe(p.diagram.y + p.diagram.h + 40);
  });

  // A group is kept in one column while it is small; a large one goes on in the next column.
  test.each([1, 2, 3, 5, 9, 30, 200])("%i rows in each group, in narrow and wide pictures", (n) => {
    const rows = KEY_GROUPS.flatMap((g) => rowsOf(g, n, (i) => (i % 4 === 1 ? `${g} ${"with a label of many words ".repeat(4)}${i}` : `${g} ${i}`)));
    for (const w of [100, 700, 1300, 5000]) {
      const p = plan({ bounds: { x: 0, y: 0, w, h: 300 }, rows });
      const key = checkPlan(p, rows);
      if (n > 3) continue;
      for (const g of KEY_GROUPS) expect(new Set(key.rows.filter((r) => r.row.group === g).map((r) => r.x)).size, `${g} at ${w}`).toBe(1);
    }
  });

  test("a large group starts in the next column when only its heading would fit under the group before it", () => {
    const rows = [...rowsOf("boxes", 11), ...rowsOf("colours", 60)];
    const p = plan({ bounds: { x: 0, y: 0, w: 5000, h: 100 }, rows });
    const [boxes, colours] = checkPlan(p, rows).groups;
    expect(colours!.text.y).toBe(boxes!.text.y);
    expect(colours!.text.x).toBeGreaterThan(boxes!.text.x);
  });

  test("a wide picture uses its width for a long key", () => {
    const rows = rowsOf("colours", 60);
    const narrow = plan({ bounds: { x: 0, y: 0, w: 100, h: 100 }, rows });
    const wide = plan({ bounds: { x: 0, y: 0, w: 3000, h: 100 }, rows });
    expect(new Set(narrow.key!.rows.map((r) => r.x)).size).toBe(2);
    expect(new Set(wide.key!.rows.map((r) => r.x)).size).toBeGreaterThan(4);
    const keyHeight = (p: PicturePlan) => p.height - p.key!.ruleY;
    expect(keyHeight(wide)).toBeLessThan(keyHeight(narrow) / 2);
  });

  test("a key of thousands of rows and a name of 100,000 characters are planned at once", () => {
    const start = performance.now();
    const rows = [...rowsOf("colours", 5000), ...rowsOf("marks", 1, () => "n".repeat(100_000))];
    expect(plan({ rows }).key!.rows).toHaveLength(5001);
    expect(performance.now() - start).toBeLessThan(3000);
  });
});

describe("wrapping", () => {
  const font = "400 10px x"; // 6 for each character, with some room for another font
  test("the lines put together are the whole text, and white space is one space", () => {
    const lines = wrapText("  one two\n three\tfour  ", 60, font, measure);
    expect(lines.length).toBeGreaterThan(1);
    expect(lines.join("")).toBe("one two three four");
    for (const l of lines) expect(measure(l.trimEnd(), font)).toBeLessThanOrEqual(60);
  });
  test("an emoji is not cut in half", () => {
    const lines = wrapText("\u{1F680}".repeat(20), 45, font, measure);
    expect(lines.length).toBeGreaterThan(2);
    for (const l of lines) expect(cleanXml(l)).toBe(l);
  });
  test("a width that holds nothing still gives one character for each line", () => expect(wrapText("abc", 1, font, measure)).toEqual(["a", "b", "c"]));
  test("no text, no lines", () => expect(wrapText(" \n", 100, font, measure)).toEqual([]));
});

describe("text that XML allows", () => {
  test("control characters, half an emoji and the two last code points go; the rest stays", () => {
    expect(cleanXml("a\u0000b\u0008c\u000bd\u000ce\u001ff\ufffeg\uffffh")).toBe("abcdefgh");
    expect(cleanXml("tab\tline\nreturn\r")).toBe("tab\tline\nreturn\r");
    expect(cleanXml("\u{1F680} \ud83d x \ude80 \ude80\ud83d")).toBe("\u{1F680}  x  ");
    expect(cleanXml("\ud83d\u{1F680}\ude80")).toBe("\u{1F680}");
    expect(cleanXml('a < b & c > d "e" \u{1F468}\u200d\u{1F469} \u0085 \ufffd')).toBe('a < b & c > d "e" \u{1F468}\u200d\u{1F469} \u0085 \ufffd');
  });

  test("in a value: the same object when nothing changes, and only the changed parts are new", () => {
    const call = () => "x";
    const when = new Date();
    const value = { id: "a", n: NaN, none: undefined, nothing: null, list: ["x", { y: "\u{1F680}" }], call, when };
    expect(cleanDeep(value)).toBe(value);
    const bad = { same: value, list: ["x", { name: "Bil\u0001ling \ud83d" }], call };
    const clean = cleanDeep(bad);
    expect(clean).toEqual({ same: value, list: ["x", { name: "Billing " }], call });
    expect(clean.same).toBe(value);
    expect(bad.list[1]).toEqual({ name: "Bil\u0001ling \ud83d" });
    expect(cleanDeep("a\u0001")).toBe("a");
  });
});

describe("arrowheads", () => {
  test("one ID for each head and colour, without a character that ends an address", () => {
    expect(pictureHeadId("diamond", "#38bdf8")).toBe(pictureHeadId("diamond", " #38bdf8 "));
    const ids = [
      pictureHeadId("diamond", "#38bdf8"),
      pictureHeadId("diamond-open", "#38bdf8"),
      pictureHeadId("bar", "#38bdf8"),
      pictureHeadId("bar", "rgb(1, 23, 4)"),
      pictureHeadId("bar", "rgb(12, 3, 4)"),
      pictureHeadId("bar", "rgb(12 3 4)"),
      pictureHeadId("bar", "url('#x')\"<"),
    ];
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(id).toMatch(/^[a-z][a-z0-9_-]*$/i);
  });
});

describe("the typeface in a picture", () => {
  const ALL: FontPart[] = ["cyrillic-ext", "cyrillic", "greek-ext", "greek", "vietnamese", "latin-ext", "latin"];

  test("only the parts that the text needs are taken, and a character that is in several parts takes the last one", () => {
    expect(partsFor("Payments Service: 24 calls, 3 % slower", ALL)).toEqual(["latin"]);
    expect(partsFor("Zażółć", ALL)).toEqual(["latin-ext", "latin"]);
    expect(partsFor("Оплата and Πληρωμή", ALL)).toEqual(["cyrillic", "greek", "latin"]);
    expect(partsFor("", ALL)).toEqual([]);
  });

  test("what no part has, or a part that is not there, takes nothing", () => {
    expect(partsFor("\u2192\u2605\u4e2d", ALL)).toEqual([]);
    expect(partsFor("Оплата", ["latin-ext", "latin"])).toEqual([]);
  });

  test("the font stands right behind the title and is the first one that a text of the picture asks for", () => {
    const rule = fontRule("latin", "AAAA");
    expect(rule).toContain(`font-family:${FONT_NAME};`);
    expect(rule).toContain('url(data:font/woff2;base64,AAAA) format("woff2")');
    expect(withFont("<svg><title>A</title><g/></svg>", `<style>${rule}</style>`)).toBe(`<svg><title>A</title><style>${rule}</style><g/></svg>`);
    expect(PICTURE_FONT.startsWith(`${FONT_NAME}, `)).toBe(true);
  });
});

describe("one SVG file", () => {
  const composeSvg = (parts: Omit<Parameters<typeof compose>[0], "colours">, colours = COLOURS.dark) => compose({ ...parts, colours });
  const capture = (inner: string) =>
    `data:image/svg+xml;charset=utf-8,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><foreignObject>${inner}</foreignObject></svg>`)}`;

  test("background and title before the captured part, the key after it, and the name escaped", () => {
    const svg = composeSvg({ capture: capture("<div>,A &amp; B</div>"), title: "Shop <1> & Co", defs: "<defs/>", before: "<g>title</g>", after: "<g>key</g>" });
    expect(svg).toBe(
      '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10" role="graphics-document document"><title>Shop &lt;1&gt; &amp; Co</title><defs/><rect width="100%" height="100%" fill="#121417"/>' +
        "<g>title</g><foreignObject><div>,A &amp; B</div></foreignObject><g>key</g></svg>",
    );
  });

  test("the background is the one of the theme on screen", () => {
    const parts = { capture: capture("<p/>"), title: "x", defs: "", before: "", after: "" };
    expect(composeSvg(parts, COLOURS.light)).toContain('<rect width="100%" height="100%" fill="#f3f4f6"/>');
  });

  test("an <svg> inside the diagram is not taken for the end of the picture", () => {
    const svg = composeSvg({ capture: capture("<svg><path/></svg>"), title: "x", defs: "", before: "", after: "<g>key</g>" });
    expect(svg.endsWith("</foreignObject><g>key</g></svg>")).toBe(true);
  });

  test("what XML forbids is gone from every part", () => {
    const svg = composeSvg({ capture: capture("<div>Bil\u0001ling \u{1F680}</div>"), title: "T\u0002 \ud83d", defs: "", before: "<g>\u0003</g>", after: "<g>\ude80\uffff</g>" });
    expect(cleanXml(svg)).toBe(svg);
    expect(svg).toContain("<div>Billing \u{1F680}</div>");
    expect(() => encodeURIComponent(svg)).not.toThrow();
  });

  test("a text that is cut after some lines keeps its dots", () => {
    const styled = (style: string) => composeSvg({ capture: capture(`<div style="${style}">Text</div>`), title: "x", defs: "", before: "", after: "" });
    expect(styled("color: red; display: flow-root; width: 9px; -webkit-line-clamp: 2;")).toContain('style="color: red; display: -webkit-box; width: 9px; -webkit-line-clamp: 2;"');
    expect(styled("color: red; display: -webkit-box; line-clamp: 2 -webkit-legacy;")).toContain('style="color: red; display: -webkit-box; -webkit-line-clamp: 2;"');
    for (const other of ["color: red; display: flow-root; -webkit-line-clamp: none;", "color: red; display: flow-root;", "color: red; display: flex; -webkit-line-clamp: 2;"])
      expect(styled(other)).toContain(`style="${other}"`);
  });

  const composed = (inner: string) => composeSvg({ capture: capture(inner), title: "x", defs: "", before: "", after: "" });
  const partOf = (svg: string) => /<foreignObject>(.*)<\/foreignObject>/s.exec(svg)![1];

  test("tooltips, IDs and words for a screen reader are taken off the captured part, and what draws it stays", () => {
    expect(
      partOf(
        composed(
          '<div class="c4-node u1a2b3 u0z9k12" data-testid="node-billing" data-id="billing" data-tip="Linked to code: src/billing.ts" title="All of the description" aria-label="Billing" role="button" tabindex="0" style="color: red;">Billing</div>' +
            '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10" width="10" aria-hidden="true" externalResourcesRequired="true"><path id="shop--billing" class="react-flow__edge-path" d="M0 0 L9 9" fill="none" stroke-dasharray="6 4" vector-effect="non-scaling-stroke" marker-end="url(\'#1__color=red\')"/>' +
            '<defs><marker id="1__color=red" class="react-flow__arrowhead" refX="0" orient="auto-start-reverse"><polyline points="0,0 1,1"/></marker></defs></svg>' +
            '<a href="https://example.com/secret" contenteditable="true"><img src="https://example.com/x.png" alt="Secret"/></a>',
        ),
      ),
    ).toBe(
      '<div class="u1a2b3 u0z9k12" style="color: red;">Billing</div>' +
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10" width="10"><path d="M0 0 L9 9" fill="none" stroke-dasharray="6 4" vector-effect="non-scaling-stroke" marker-end="url(\'#1__color=red\')"/>' +
        '<defs><marker id="1__color=red" refX="0" orient="auto-start-reverse"><polyline points="0,0 1,1"/></marker></defs></svg>' +
        "<a><img/></a>",
    );
  });

  test("words of the model that look like an attribute or a style stay as they are, and so do dP's own title and key", () => {
    const words = 'Set title="x" and data-id="y"; display: flow-root; width: 9px; -webkit-line-clamp: 2; line-clamp: 2 -webkit-legacy; &lt;div class="z"&gt;';
    expect(partOf(composed(`<div title="gone" style="color: red; display: flow-root; -webkit-line-clamp: 2;">${words}</div>`))).toBe(
      `<div style="color: red; display: -webkit-box; -webkit-line-clamp: 2;">${words}</div>`,
    );
    const ours = '<g data-picture="key"><g data-key-row="external" id="k"/></g>';
    const svg = composeSvg({ capture: capture("<p/>"), title: 'title="x"', defs: '<defs><marker id="dp-picture-bar-red"/></defs>', before: ours, after: ours });
    expect(svg.split(ours)).toHaveLength(3);
    expect(svg).toContain('<title>title="x"</title><defs><marker id="dp-picture-bar-red"/></defs>');
  });

  test("a description of a megabyte that is full of such words is put together at once", () => {
    for (const words of [" display: flow-root;", ' title="x"', ' title="', " line-clamp: 2", "&lt;p "]) {
      const text = words.repeat(Math.ceil(1_000_000 / words.length));
      const start = performance.now();
      expect(partOf(composed(`<div title="${text.replaceAll('"', "&quot;")}">${text}</div>`))).toBe(`<div>${text}</div>`);
      expect(performance.now() - start, words).toBeLessThan(3000);
    }
  });

  test("something else than a picture is refused", () => {
    expect(() => composeSvg({ capture: "data:,", title: "x", defs: "", before: "", after: "" })).toThrow("could not be captured");
  });
});

describe("the size of a PNG", () => {
  test("twice the size first, then less", () => expect(ratiosToTry(1000, 600)).toEqual([2, 1.5, 1, 0.75, 0.5, 0.25]));

  test.each([
    [9000, 500],
    [500, 40_000],
    [16_000, 16_000],
    [12_345, 9_877],
    [200_000, 300],
    [1, 1],
  ])("%i x %i stays within what a canvas holds, and there is always something smaller to try", (w, h) => {
    const ratios = ratiosToTry(w, h);
    expect(ratios.length).toBeGreaterThanOrEqual(3);
    expect([...ratios].sort((a, b) => b - a)).toEqual(ratios);
    expect(new Set(ratios).size).toBe(ratios.length);
    for (const r of ratios) {
      const c = canvasSize(w, h, r);
      expect(Math.max(c.w, c.h)).toBeLessThanOrEqual(16_384);
      expect(c.w * c.h).toBeLessThanOrEqual(268_435_456);
      expect(Math.min(c.w, c.h)).toBeGreaterThanOrEqual(1);
    }
    // As sharp as it can be: twice the size, or one side at the limit.
    const first = canvasSize(w, h, ratios[0]!);
    expect(ratios[0] === 2 || Math.max(first.w, first.h) >= 16_383).toBe(true);
  });
});

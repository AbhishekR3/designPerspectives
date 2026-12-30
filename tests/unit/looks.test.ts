/** How boxes and lines look (ui/src/canvas/looks.ts): fill, border, dash and text colour by kind, hand-set style, overlay and flow step, and the same colours in the stylesheet. */
import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { boxLook as boxLookIn, colourOf, FADED, lineLook as lineLookIn, mix, textColorFor } from "../../ui/src/canvas/looks.js";
import { COLOURS, contrast, type MarkName } from "../../ui/src/colours.js";

/** The fills that the Style panel offers. */
const SWATCHES = [
  ...readFileSync(new URL("../../ui/src/panels/StylePanel.tsx", import.meta.url), "utf8")
    .split("const SWATCHES = [")[1]!
    .split("]")[0]!
    .matchAll(/#[0-9a-f]{6}/gi),
].map(([c]) => c);

const box = (over: Partial<Parameters<typeof boxLook>[0]> = {}) => ({ kind: "container" as const, archType: "", external: false, style: {}, ...over });

const { dark, light } = COLOURS;
type Rest<F extends (...a: never[]) => unknown, N extends number> = Parameters<F>[N];
const boxLook = (el: Rest<typeof boxLookIn, 0>, how: Rest<typeof boxLookIn, 1>, c = dark) => boxLookIn(el, how, c);
const lineLook = (d: Rest<typeof lineLookIn, 0>, selected = false, c = dark) => lineLookIn(d, c, selected);

describe("boxLook", () => {
  test("a box takes a quiet tint of its kind, and is a plain card with the colours off", () => {
    expect(boxLook(box(), { colourful: true })).toMatchObject({
      type: "box",
      outline: false,
      fill: mix(dark.kindHue.container!, dark.card, 0.08),
      stroke: mix(dark.kindHue.container!, dark.cardStroke, 0.45),
      strokeWidth: 1.2,
      dash: undefined,
      text: "#e8eaed",
      icon: dark.kindHue.container,
    });
    expect(boxLook(box(), { colourful: false })).toMatchObject({ fill: dark.card, stroke: dark.cardStroke, icon: dark.kindIcon.container });
  });
  test("an external box is darker and dashed, until a border is set by hand", () => {
    const el = box({ kind: "softwareSystem", external: true });
    expect(boxLook(el, { colourful: false })).toMatchObject({ fill: dark.externalCard, stroke: dark.cardStroke, dash: "6 4" });
    expect(boxLook({ ...el, style: { stroke: "#ff0000" } }, { colourful: true })).toMatchObject({ stroke: "#ff0000", dash: undefined });
  });
  test("what is set by hand wins over the tint, and an overlay over both", () => {
    const el = box({ style: { fill: "#ffffff", stroke: "#ff0000", strokeStyle: "dotted" } });
    expect(boxLook(el, { colourful: true })).toMatchObject({ fill: "#ffffff", stroke: "#ff0000", dash: "2 4", text: "#111" });
    expect(boxLook(el, { colourful: true, overlayColor: "#22c55e" })).toMatchObject({ fill: mix("#22c55e", "#ffffff", 0.2), stroke: "#22c55e", strokeWidth: 1.6, text: "#111" });
  });
  test("in the light theme, on a fill set by hand: every text and the icon can be read, dark, pale or between, with an overlay too", () => {
    const greys = Array.from({ length: 16 }, (_, i) => `#${i.toString(16).repeat(6)}`);
    expect(SWATCHES).toContain("#ff7f0e");
    for (const fill of [...SWATCHES, ...greys, "#fff", "#1f2937"])
      for (const kind of ["container", "person", "softwareSystem"] as const)
        for (const overlayColor of [null, "#22c55e", "#ef4444"]) {
          const look = boxLook(box({ kind, external: kind === "softwareSystem", style: { fill } }), { colourful: true, overlayColor }, light);
          const at = `${kind} on ${fill}, overlay ${overlayColor}`;
          expect(contrast(look.text, look.fill), at).toBeGreaterThanOrEqual(4.5);
          expect(contrast(look.quiet!, look.fill), at).toBeGreaterThanOrEqual(4.5);
          expect(contrast(look.icon!, look.fill), at).toBeGreaterThanOrEqual(3);
        }
    // Chosen with the fill, the text counts for the quiet texts too, written in whatever way.
    expect(boxLook(box({ style: { fill: "navy", text: "white" } }), { colourful: true }, light)).toMatchObject({ text: "white", quiet: "white" });
    expect(boxLook(box({ style: { fill: "#08427b", text: "white" } }), { colourful: true }, light)).toMatchObject({ text: "white", quiet: "white" });
    // Nothing can be worked out on a fill that is no hex number: dp's own quiet texts stay.
    for (const fill of ["white", "rgb(254, 249, 195)", "#fef9c3ff"]) expect(boxLook(box({ style: { fill } }), { colourful: true }, light).quiet, fill).toBeUndefined();
    // dp's own cards, and the dark theme, keep the colours of the stylesheet.
    expect(boxLook(box(), { colourful: true }, light).quiet).toBeUndefined();
    expect(boxLook(box({ style: { fill: "#08427b" } }), { colourful: true }, dark).quiet).toBeUndefined();
  });
  test("in both themes, on dp's own cards: every text and the icon can be read with an overlay on and on the stage of a pipeline", () => {
    for (const c of [dark, light]) {
      const values = [...Object.values(c.change), ...Object.values(c.severity), ...Object.values(c.rating), ...Object.values(c.gap), ...c.technology, ...c.metric, ...SWATCHES];
      const looks = [
        ...values.flatMap((overlayColor) => [false, true].map((external) => boxLook(box({ external }), { colourful: true, overlayColor }, c))),
        ...c.pipelines.flatMap((color) => [0.4, 0.7, 1].map((strength) => boxLook(box({ kind: "stage" }), { colourful: true, accent: { color, strength } }, c))),
        ...(["person", "softwareSystem", "container", "component"] as const).flatMap((kind) => [false, true].map((external) => boxLook(box({ kind, external }), { colourful: true }, c))),
      ];
      for (const look of looks) {
        const at = `${c.theme}: ${look.fill}`;
        expect(contrast(look.text, look.fill), at).toBeGreaterThanOrEqual(4.5);
        expect(contrast(look.quiet ?? c.boxFaint, look.fill), at).toBeGreaterThanOrEqual(4.5);
        if (look.icon) expect(contrast(look.icon, look.fill), at).toBeGreaterThanOrEqual(3);
        // Only a fill set by hand stays under the light of a flow's step.
        expect(look.byHand, at).toBeUndefined();
      }
      // A quiet tint changes nothing.
      expect(boxLook(box(), { colourful: true }, c).quiet).toBeUndefined();
    }
  });
  test("in the light theme: its own cards, and a colour chosen on the dark canvas drawn so that it shows", () => {
    expect(boxLook(box(), { colourful: false }, light)).toMatchObject({ fill: "#ffffff", stroke: light.cardStroke, text: light.boxText, icon: light.kindIcon.container });
    const pale = boxLook(box({ style: { stroke: "#fef9c3", text: "#e8eaed" } }), { colourful: true }, light);
    expect(contrast(pale.stroke, light.ground)).toBeGreaterThanOrEqual(3);
    expect(contrast(pale.text, pale.fill)).toBeGreaterThanOrEqual(4.5);
    // A fill and a text that were chosen together, and a colour that shows, are drawn as they are.
    expect(boxLook(box({ style: { fill: "#08427b", stroke: "#1168bd", text: "#ffffff" } }), { colourful: true }, light)).toMatchObject({ fill: "#08427b", stroke: "#1168bd", text: "#ffffff" });
    expect(boxLook(box({ style: { stroke: "#fef9c3", text: "#777777" } }), { colourful: true }, dark)).toMatchObject({ stroke: "#fef9c3", text: "#777777" });
  });
  test("a stage takes the hue of its pipeline, stronger along it", () => {
    const at = (strength: number) => boxLook(box({ kind: "stage", archType: "pipeline" }), { colourful: true, accent: { color: "#fb923c", strength } });
    expect(at(1)).toMatchObject({ type: "pipeline", outline: true, stroke: mix("#fb923c", dark.cardStroke, 0.75) });
    expect(at(0.5).stroke).toBe(mix("#fb923c", dark.cardStroke, 0.375));
  });
  test("a person is drawn as one, whatever symbol is stored", () => {
    expect(boxLook(box({ kind: "person", archType: "database" }), { colourful: true })).toMatchObject({ type: "person", outline: false });
  });
});

describe("a stored colour", () => {
  test.each(["#abc", "#abcd", "#1168BD", "#1168bdcc", "red", "Transparent", "rgb(1, 2, 3)", "rgba(1 2 3 / 50%)", "hsl(120deg, 10%, 20.5%)", "HSLA(120,10%,20%,.5)"])("%s is one", (c) => {
    expect(colourOf(c)).toBe(c);
    expect(colourOf(` ${c} `)).toBe(c);
  });
  test.each([
    'url("/api/state")',
    "url(https://example.com/x.svg)",
    "red url(#x)",
    "rgb(url(x))",
    "rgb(1, 2, 3) url(x)",
    "rgb(1, 2, 3",
    "var(--bg)",
    "image-set('x' 1x)",
    "#12345",
    "#1234567",
    "#ggg",
    "red;",
    "re\\64",
    "red\nblue",
    "",
    " ",
    null,
    undefined,
    7,
    ["red"],
  ])("%j is none", (c) => expect(colourOf(c)).toBeUndefined());
  test("a long value is read at once", () => {
    const start = performance.now();
    for (const part of ["1", "deg", "d", " ", "a"]) expect(colourOf(`rgb(${part.repeat(300_000)}!`)).toBeUndefined();
    expect(performance.now() - start).toBeLessThan(3000);
  });

  // The browser would load the address with the session of the person, and a downloaded picture would hold the answer.
  const url = 'url("/api/state")';
  test("one that is none is drawn as if it was not set", () => {
    const style = { fill: url, stroke: url, text: url };
    for (const over of [{}, { external: true }, { kind: "stage" as const }])
      for (const how of [{ colourful: true }, { colourful: false }, { colourful: true, overlayColor: "#22c55e" }]) expect(boxLook(box({ ...over, style }), how)).toEqual(boxLook(box(over), how));
    const line = { derived: false, auto: { color: "#c084fc", group: "batch" } };
    expect(lineLook({ ...line, style: { stroke: url } })).toEqual(lineLook({ ...line, style: {} }));
    expect(lineLook({ derived: true, style: { stroke: url } }).stroke).toBe("#5d656f");
  });
});

describe("lineLook", () => {
  const plain = { derived: false, style: {} };
  test("a line is grey, darker and dashed when it stands for others", () => {
    expect(lineLook(plain)).toEqual({ stroke: "#6b727c", strokeWidth: 1.6, strokeDasharray: undefined, fill: "none", opacity: 1 });
    expect(lineLook({ ...plain, derived: true })).toMatchObject({ stroke: "#5d656f", strokeDasharray: "6 5" });
  });
  test("its own colour and pattern, and those set by hand before them", () => {
    const auto = { color: "#c084fc", dash: "9 5", group: "async-message" };
    expect(lineLook({ ...plain, auto })).toMatchObject({ stroke: "#c084fc", strokeDasharray: "9 5" });
    expect(lineLook({ ...plain, derived: true, auto: { color: auto.color, group: auto.group } })).toMatchObject({ stroke: "#c084fc", strokeDasharray: "6 5" });
    expect(lineLook({ ...plain, auto, style: { stroke: "#ff0000", strokeStyle: "dotted", strokeWidth: 4 } })).toMatchObject({ stroke: "#ff0000", strokeDasharray: "2 4", strokeWidth: 4 });
    expect(lineLook({ ...plain, auto: { color: "#fb923c", group: "pipeline" } }).strokeWidth).toBe(2.2);
  });
  test("a step of a flow, a change, a line of the other version and the selected line", () => {
    expect(lineLook({ ...plain, highlight: "current", style: { strokeStyle: "dashed" } })).toMatchObject({ stroke: dark.flowCurrent, strokeWidth: 2.6, strokeDasharray: undefined });
    expect(lineLook({ ...plain, highlight: "past" })).toMatchObject({ stroke: dark.flowPast, strokeWidth: 2 });
    expect(lineLook({ ...plain, changeColor: "#ef4444", ghost: true })).toMatchObject({ stroke: "#ef4444", strokeWidth: 2.2, strokeDasharray: "3 5", opacity: 0.6 });
    expect(lineLook({ ...plain, dimmed: true }).opacity).toBe(0.2);
    expect(lineLook(plain, true)).toMatchObject({ stroke: dark.selected, strokeWidth: 3 });
  });
});

test("text on a fill is dark on a light one and light on a dark one", () => {
  expect(mix("#22c55e", "#fff", 0.2)).toBe(mix("#22c55e", "#ffffff", 0.2));
  expect(textColorFor("#ffffff")).toBe("#111");
  expect(textColorFor("#101010")).toBe("#fff");
  expect(textColorFor("red")).toBe("#fff");
});

describe("the stylesheet draws the same", () => {
  const css = (file: string) => readFileSync(new URL(`../../ui/src/styles/${file}.css`, import.meta.url), "utf-8");
  const canvas = css("canvas");
  /** The tokens of a theme: its own block over the first one, which is the dark set. */
  const blocks = [...css("tokens").matchAll(/^(:root[^{]*)\{([\s\S]*?)^\}/gm)].map(
    ([, head, body]) => [head!.trim(), [...body!.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map((m) => [m[1]!, m[2]!] as const)] as const,
  );
  const tokensOf = (theme: string) => new Map(blocks.filter(([head]) => head === ":root" || head.includes(`"${theme}"`)).flatMap(([, list]) => list));
  /** A property of the rule with exactly this selector, its token as the token's value in a theme. */
  const value = (selector: string, prop: string, tokens = tokensOf("dark")): string | undefined => {
    for (const [, head, body] of canvas.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      const selectors = head!.replace(/\/\*[\s\S]*?\*\//g, "").split(",");
      if (!selectors.some((s) => s.trim() === selector)) continue;
      const found = new RegExp(`(?:^|;)\\s*${prop}:\\s*([^;]+)`).exec(body!);
      if (found) return found[1]!.trim().replace(/var\((--[\w-]+)\)/g, (_, t: string) => tokens.get(t) ?? "?");
    }
    return undefined;
  };
  test("how faded a box is", () => {
    for (const [name, selector] of [
      ["dimmed", ".c4-node.dimmed"],
      ["noValue", ".c4-node.no-value"],
      ["ghost", ".c4-node.ghost"],
      ["outside", ".c4-node.outside"],
    ] as const)
      expect(Number(value(selector, "opacity")), selector).toBe(FADED[name]);
  });
  test.each([dark, light])("the colours of the marks in the $theme theme", (c) => {
    const tokens = tokensOf(c.theme);
    // On a fill set by hand a quiet text has a colour of its own (`quiet` of the box's look); here is the one without.
    const of = (selector: string, prop: string) => value(selector, prop, tokens)?.replace(/^var\(--on-fill, (.*)\)$/, "$1");
    const base = of(".badge", "background");
    const marks: [MarkName, string][] = [
      ["subtle", ".badge.subtle"],
      ["cost", ".badge.cost"],
      ["sens-public", ".badge.sens-public"],
      ["sens-internal", ".badge.sens-internal"],
      ["sens-confidential", ".badge.sens-confidential"],
      ["sens-restricted", ".badge.sens-restricted"],
      ["changed", ".badge.contract-badge"],
      ["breaking", ".badge.contract-badge.breaking"],
      ["condition", ".edge-cond .cond-chip"],
    ];
    for (const [name, selector] of marks) {
      const look = c.marks[name];
      expect(of(selector, "color"), selector).toBe(look.color);
      expect(of(selector, "border-color") ?? of(".badge", "border")!.split(" ").at(-1), selector).toBe(look.border);
      expect(of(selector, "background") ?? base, selector).toBe(look.fill ?? "transparent");
    }
    for (const status of ["future", "deprecated", "removed"] as const) {
      const look = c.marks[`status-${status}`];
      expect(of(`.status-pill.${status}`, "border-color"), status).toBe(look.border);
      expect(of(`.status-pill.${status} svg`, "color"), status).toBe(look.color);
      expect(of(".status-pill", "background"), status).toBe(look.fill);
      expect([look.color, tokens.get(`--status-${status}`)]).toEqual([c.status[status], c.status[status]]);
    }
    expect(of(".hidden-links", "border")).toBe(`1px dashed ${c.marks["hidden-links"].border}`);
    expect(of(".hidden-links", "color")).toBe(c.marks["hidden-links"].color);
    expect(of(".hidden-links", "background")).toBe(c.marks["hidden-links"].fill);
    expect(of(".edge-label.variant-only", "border-color")).toBe(c.marks["variant-only"].border);
  });
  test.each([dark, light])("the lines, the badge of a person and the canvas in the $theme theme", (c) => {
    const tokens = tokensOf(c.theme);
    const of = (selector: string, prop: string) => value(selector, prop, tokens);
    expect(of(".react-flow__edge-path.c4-edge", "stroke")).toBe(c.line);
    expect(of(".react-flow__edge-path.c4-edge.derived", "stroke")).toBe(c.derivedLine);
    expect(of(".react-flow__edge-path.c4-edge.past", "stroke")).toBe(c.flowPast);
    expect(of(".person-badge", "background")).toBe(c.personBadge);
    for (const [token, colour] of [
      ["--bg", c.ground],
      ["--text", c.text],
      ["--muted", c.muted],
      ["--line-strong", c.rule],
      ["--accent", c.flowCurrent],
      ["--select", c.selected],
      ["--tag-text", c.boxText],
    ] as const)
      expect(tokens.get(token), token).toBe(colour);
  });
});

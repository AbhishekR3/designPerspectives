/** How boxes and lines look (ui/src/canvas/looks.ts): fill, border, dash and text colour by kind, hand-set style, overlay and flow step, and the same colours in the stylesheet. */
import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { boxLook, CARD_FILL, CARD_STROKE, colourOf, EXTERNAL_FILL, FADED, FLOW_CURRENT, FLOW_PAST, KIND_COLOR, lineLook, MARK_LOOK, mix, textColorFor } from "../../ui/src/canvas/looks.js";
import { KIND_HUE } from "../../ui/src/lineColours.js";

const box = (over: Partial<Parameters<typeof boxLook>[0]> = {}) => ({ kind: "container" as const, archType: "", external: false, style: {}, ...over });

describe("boxLook", () => {
  test("a box takes a quiet tint of its kind, and is a plain card with the colours off", () => {
    expect(boxLook(box(), { colourful: true })).toMatchObject({
      type: "box",
      outline: false,
      fill: mix(KIND_HUE.container!, CARD_FILL, 0.08),
      stroke: mix(KIND_HUE.container!, CARD_STROKE, 0.45),
      strokeWidth: 1.2,
      dash: undefined,
      text: "#e8eaed",
      icon: KIND_HUE.container,
    });
    expect(boxLook(box(), { colourful: false })).toMatchObject({ fill: CARD_FILL, stroke: CARD_STROKE, icon: KIND_COLOR.container });
  });
  test("an external box is darker and dashed, until a border is set by hand", () => {
    const el = box({ kind: "softwareSystem", external: true });
    expect(boxLook(el, { colourful: false })).toMatchObject({ fill: EXTERNAL_FILL, stroke: CARD_STROKE, dash: "6 4" });
    expect(boxLook({ ...el, style: { stroke: "#ff0000" } }, { colourful: true })).toMatchObject({ stroke: "#ff0000", dash: undefined });
  });
  test("what is set by hand wins over the tint, and an overlay over both", () => {
    const el = box({ style: { fill: "#ffffff", stroke: "#ff0000", strokeStyle: "dotted" } });
    expect(boxLook(el, { colourful: true })).toMatchObject({ fill: "#ffffff", stroke: "#ff0000", dash: "2 4", text: "#111" });
    expect(boxLook(el, { colourful: true, overlayColor: "#22c55e" })).toMatchObject({ fill: mix("#22c55e", "#ffffff", 0.2), stroke: "#22c55e", strokeWidth: 1.6, text: "#e8eaed" });
  });
  test("a stage takes the hue of its pipeline, stronger along it", () => {
    const at = (strength: number) => boxLook(box({ kind: "stage", archType: "pipeline" }), { colourful: true, accent: { color: "#fb923c", strength } });
    expect(at(1)).toMatchObject({ type: "pipeline", outline: true, stroke: mix("#fb923c", CARD_STROKE, 0.75) });
    expect(at(0.5).stroke).toBe(mix("#fb923c", CARD_STROKE, 0.375));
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
    expect(lineLook({ derived: true, style: { stroke: url } }).stroke).toBe("#4f565f");
  });
});

describe("lineLook", () => {
  const plain = { derived: false, style: {} };
  test("a line is grey, darker and dashed when it stands for others", () => {
    expect(lineLook(plain)).toEqual({ stroke: "#6b727c", strokeWidth: 1.6, strokeDasharray: undefined, fill: "none", opacity: 1 });
    expect(lineLook({ ...plain, derived: true })).toMatchObject({ stroke: "#4f565f", strokeDasharray: "6 5" });
  });
  test("its own colour and pattern, and those set by hand before them", () => {
    const auto = { color: "#c084fc", dash: "9 5", group: "async-message" };
    expect(lineLook({ ...plain, auto })).toMatchObject({ stroke: "#c084fc", strokeDasharray: "9 5" });
    expect(lineLook({ ...plain, derived: true, auto: { color: auto.color, group: auto.group } })).toMatchObject({ stroke: "#c084fc", strokeDasharray: "6 5" });
    expect(lineLook({ ...plain, auto, style: { stroke: "#ff0000", strokeStyle: "dotted", strokeWidth: 4 } })).toMatchObject({ stroke: "#ff0000", strokeDasharray: "2 4", strokeWidth: 4 });
    expect(lineLook({ ...plain, auto: { color: "#fb923c", group: "pipeline" } }).strokeWidth).toBe(2.2);
  });
  test("a step of a flow, a change, a line of the other version and the selected line", () => {
    expect(lineLook({ ...plain, highlight: "current", style: { strokeStyle: "dashed" } })).toMatchObject({ stroke: FLOW_CURRENT, strokeWidth: 2.6, strokeDasharray: undefined });
    expect(lineLook({ ...plain, highlight: "past" })).toMatchObject({ stroke: FLOW_PAST, strokeWidth: 2 });
    expect(lineLook({ ...plain, changeColor: "#ef4444", ghost: true })).toMatchObject({ stroke: "#ef4444", strokeWidth: 2.2, strokeDasharray: "3 5", opacity: 0.6 });
    expect(lineLook({ ...plain, dimmed: true }).opacity).toBe(0.2);
    expect(lineLook(plain, true)).toMatchObject({ stroke: "#f59e0b", strokeWidth: 3 });
  });
});

test("text on a fill is dark on a light one and light on a dark one", () => {
  expect(textColorFor("#ffffff")).toBe("#111");
  expect(textColorFor("#101010")).toBe("#fff");
  expect(textColorFor("red")).toBe("#fff");
});

describe("the stylesheet draws the same", () => {
  const css = (file: string) => readFileSync(new URL(`../../ui/src/styles/${file}.css`, import.meta.url), "utf-8");
  const canvas = css("canvas");
  const tokens = new Map([...css("tokens").matchAll(/(--[\w-]+):\s*([^;]+);/g)].map((m) => [m[1]!, m[2]!]));
  /** A property of the rule with exactly this selector, its token as the token's value. */
  const value = (selector: string, prop: string): string | undefined => {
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
  test("the colours of the marks", () => {
    const base = value(".badge", "background");
    const marks: [keyof typeof MARK_LOOK, string, string?][] = [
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
      const look: { color: string; border: string; fill?: string } = MARK_LOOK[name];
      expect(value(selector, "color"), selector).toBe(look.color);
      expect(value(selector, "border-color") ?? value(".badge", "border")!.split(" ").at(-1), selector).toBe(look.border);
      expect(value(selector, "background") ?? base, selector).toBe(look.fill ?? "transparent");
    }
    expect(value(".hidden-links", "border")).toBe(`1px dashed ${MARK_LOOK["hidden-links"].border}`);
    expect(value(".hidden-links", "color")).toBe(MARK_LOOK["hidden-links"].color);
    expect(value(".edge-label.variant-only", "border-color")).toBe(MARK_LOOK["variant-only"].border);
  });
});

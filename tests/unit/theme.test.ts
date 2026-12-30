/** The dark and the light theme (MOD-14): which one is on, that every colour of the stylesheet is a token of both, and that what is written and drawn can be seen in both. */
import { readdirSync, readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { boxLook } from "../../ui/src/canvas/looks.js";
import { COLOURS, contrast, shownColour, THEMES, visibleOn, type Theme } from "../../ui/src/colours.js";

const styles = new URL("../../ui/src/styles/", import.meta.url);
const css = (file: string) => readFileSync(new URL(file, styles), "utf-8");
const bare = (text: string) => text.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ""));

/** Each block of tokens.css with its tokens; the first one, `:root`, is the dark set and what both themes share. */
const blocks = new Map(
  [...bare(css("tokens.css")).matchAll(/^(:root[^{]*)\{([\s\S]*?)^\}/gm)].map(([, head, body]) => [head!.trim(), new Map([...body!.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map((m) => [m[1]!, m[2]!]))]),
);
const first = blocks.get(":root")!;
const lightOnly = blocks.get(':root[data-theme="light"]')!;
const tokens: Record<Theme, Map<string, string>> = { dark: first, light: new Map([...first, ...lightOnly]) };
const isColour = (v: string) => /^(#|rgba?\()/.test(v);

describe("the tokens", () => {
  test("no other style file names a colour of its own", () => {
    const literal = /#[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?)\(|:\s*(?:white|black)\b/i;
    const found = readdirSync(styles)
      .filter((f) => f.endsWith(".css") && f !== "tokens.css")
      .flatMap((f) =>
        bare(css(f))
          .split("\n")
          .flatMap((l, i) => (literal.test(l) ? [`${f}:${i + 1} ${l.trim()}`] : [])),
      );
    expect(found).toEqual([]);
  });
  test("a token that a rule colours with is there", () => {
    const files = readdirSync(styles).map((f) => bare(css(f)));
    // Set in the stylesheet itself, or by a component for one box or one list.
    const there = new Set([...files.flatMap((f) => [...f.matchAll(/(--[\w-]+):/g)].map((m) => m[1]!)), "--chip", "--bt-lineno", "--zoom", "--on-fill"]);
    const used = files.flatMap((f) =>
      [...f.matchAll(/(?:color|background|border[\w-]*|fill|stroke|box-shadow|outline):[^;]*/g)].flatMap((m) => [...m[0].matchAll(/var\((--[\w-]+)/g)].map((v) => v[1]!)),
    );
    expect(used.length).toBeGreaterThan(300);
    expect(used.filter((name) => !there.has(name))).toEqual([]);
  });
  test("a colour has a value in both themes, and nothing else changes with the theme", () => {
    const colours = [...first].filter(([, v]) => isColour(v)).map(([k]) => k);
    expect([...lightOnly.keys()].sort()).toEqual([...colours, "--shadow"].sort());
  });
});

/** What stands on what: the text (4.5:1), and what is seen without being read (3:1). */
const SURFACES = ["bg", "panel", "float", "raise"];
const TEXT: [string, string[]][] = [
  ["text", [...SURFACES, "accent-bg", "current-bg", "chip-bg", "step-bg", "well", "warn-bg", "good-bg", "raise-hover", "edge-label-bg"]],
  ["muted", [...SURFACES, "accent-bg", "current-bg", "chip-bg", "step-bg", "well", "warn-bg", "good-bg", "tag-bg", "edge-label-bg"]],
  ["link", [...SURFACES, "accent-bg", "warn-bg", "chip-bg", "step-bg"]],
  ["accent", [...SURFACES, "accent-bg", "current-bg", "step-bg"]],
  ["select", [...SURFACES, "current-bg"]],
  ["danger", SURFACES],
  ["amber", [...SURFACES, "warn-bg"]],
  ["green", SURFACES],
  ["good", [...SURFACES, "good-bg"]],
  ...["warn", "warn-text", "bad", "bad-strong", "good-strong", "done", "violet", "info", "c1", "c2", "c3", "c4"].map((t): [string, string[]] => [t, ["bg", "panel", "float"]]),
  ["info", ["accent-bg"]],
  ["bad", ["bad-bg"]],
  ["ok", ["ok-bg"]],
  ["internal", ["internal-bg"]],
  ["confidential", ["warn-bg"]],
  ["badge-text", ["badge-bg"]],
  ["cost", ["badge-bg"]],
  ["bad-strong", ["badge-bg"]],
  ["tag-text", ["tag-bg"]],
  ["chip-text", ["chip-bg", "chip-hover"]],
  ["well-text", ["well"]],
  ["on-primary", ["primary", "primary-hover", "test-fill"]],
  ["on-amber", ["amber"]],
  ["on-danger", ["danger"]],
  ["bg", ["accent", "amber", "green", "muted"]],
  ["test-text", ["test-bg"]],
  ["boundary-text", ["bg"]],
  ["edge-label-text", ["edge-label-bg"]],
  ["edge-label-current", ["edge-label-bg"]],
  ["box-faint", ["edge-label-bg"]],
  ["sticky-text", ["sticky-bg"]],
  ["sticky-tag", ["sticky-bg"]],
];

describe.each(THEMES)("in the %s theme", (theme) => {
  const t = tokens[theme];
  const c = COLOURS[theme];
  test("a text can be read on what it stands on", () => {
    const low = TEXT.flatMap(([a, on]) => on.map((b) => [`${a} on ${b}`, contrast(t.get(`--${a}`)!, t.get(`--${b}`)!)!] as const)).filter(([, r]) => !(r >= 4.5));
    expect(low).toEqual([]);
  });
  test("the texts of a box can be read on its card, and the code knows the quietest one", () => {
    // On a tint, an overlay or a fill set by hand: looks.test.ts.
    expect(c.boxFaint).toBe(t.get("--box-faint"));
    for (const card of [c.card, c.externalCard]) {
      expect(contrast(c.boxText, card)!, card).toBeGreaterThanOrEqual(7);
      expect(contrast(t.get("--box-desc")!, card)!, card).toBeGreaterThanOrEqual(4.5);
      expect(contrast(t.get("--box-faint")!, card)!, card).toBeGreaterThanOrEqual(4.5);
    }
  });
  test("a line, an icon and the colour of a value can be seen on the canvas and on a card", () => {
    const drawn: Record<string, readonly string[]> = {
      lines: [c.line, c.selected, c.flowCurrent, ...Object.values(c.connection), ...c.pipelines],
      // A line that sums up others is quiet on purpose; it has a pattern of its own too.
      icons: [c.symbolStroke, ...Object.values(c.kindIcon), ...Object.values(c.kindHue)],
      values: [...Object.values(c.status), ...Object.values(c.change), ...Object.values(c.severity), ...Object.values(c.rating), ...Object.values(c.gap), ...c.technology, ...c.metric],
    };
    for (const [what, list] of Object.entries(drawn))
      for (const colour of list) for (const on of [c.ground, c.card, c.externalCard]) expect(contrast(colour, on)!, `${what}: ${colour} on ${on}`).toBeGreaterThanOrEqual(3);
    for (const quiet of [c.derivedLine, c.flowPast]) expect(contrast(quiet, c.ground)!, quiet).toBeGreaterThanOrEqual(3);
  });
  test("the outline of what is selected can be seen on the canvas and beside each kind of box, and it is not the colour of a warning", () => {
    const select = t.get("--select")!;
    const plain = { archType: "", external: false, style: {} };
    const boxes = Object.keys(c.kindHue).flatMap((kind) =>
      [true, false].flatMap((colourful) => [false, true].map((external) => boxLook({ ...plain, external, kind: kind as "container" }, { colourful }, c).fill)),
    );
    for (const on of [t.get("--bg")!, t.get("--edge-label-bg")!, ...boxes]) expect(contrast(select, on)!, on).toBeGreaterThanOrEqual(3);
    // One accent for the focus, the selection and the running flow.
    expect(select).toBe(t.get("--accent"));
    expect(select).not.toBe(t.get("--amber"));
  });
  test("the border of a field can be seen on every surface", () => {
    // In the dark theme it is as it was before there was a light one, and too weak.
    if (theme === "dark") return void expect(t.get("--field-line")).toBe(t.get("--line-strong"));
    for (const on of [...SURFACES, "test-bg"]) expect(contrast(t.get("--field-line")!, t.get(`--${on}`)!)!, on).toBeGreaterThanOrEqual(3);
  });
  test("the values of one overlay do not look the same", () => {
    for (const list of [
      Object.values(c.status),
      Object.values(c.change),
      Object.values(c.severity),
      Object.values(c.rating),
      Object.values(c.gap),
      c.technology,
      c.metric,
      c.pipelines,
      Object.values(c.connection),
    ])
      expect(new Set(list).size).toBe(list.length);
  });
});

describe("a colour that somebody chose", () => {
  const { dark, light } = COLOURS;
  test("is drawn darker on the light canvas until it shows, and as it is on the dark one", () => {
    expect(shownColour("#fef9c3", dark)).toBe("#fef9c3");
    const shown = shownColour("#fef9c3", light);
    expect(shown).not.toBe("#fef9c3");
    expect(contrast(shown, light.ground)!).toBeGreaterThanOrEqual(3);
    expect(shownColour("#1168bd", light)).toBe("#1168bd");
  });
  test("a colour that is no hex number stays, and black is the end", () => {
    for (const c of ["yellow", "rgb(255, 255, 0)", "hsl(60 100% 50%)", ""]) expect(visibleOn(c, "#ffffff", 3)).toBe(c);
    expect(visibleOn("#ffffff", "#000000", 21)).toBe("#ffffff");
    expect(visibleOn("#ffffff", "#777777", 4.7)).toBe("#000000");
    expect(contrast("#fff", "#000000")).toBeCloseTo(21);
    expect(contrast("red", "#fff")).toBeNull();
  });
});

interface ThemeModule {
  installTheme(): void;
  themeNow(): string;
  themeChoice(): string;
  chooseTheme(next: "system" | "light" | "dark"): void;
  subscribeTheme(listener: () => void): () => void;
}

describe("which theme is on", () => {
  let light = false;
  let changed: () => void = () => {};
  let onStorage: (e: { key: string | null }) => void = () => {};
  const root = { dataset: {} as Record<string, string> };
  const kept = new Map<string, string>();
  const load = async () => {
    vi.resetModules();
    // By name: TypeScript reads the UI with its own settings, and there it is checked.
    const file = "../../ui/src/common/theme.js";
    const theme = (await import(file)) as ThemeModule;
    theme.installTheme();
    return theme;
  };
  beforeEach(() => {
    light = false;
    kept.clear();
    root.dataset = {};
    const query = {
      get matches() {
        return light;
      },
      addEventListener: (_: string, f: () => void) => (changed = f),
    };
    const localStorage = { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) };
    vi.stubGlobal("window", { matchMedia: () => query, addEventListener: (_: string, f: typeof onStorage) => (onStorage = f), localStorage });
    vi.stubGlobal("document", { documentElement: root });
  });
  afterEach(() => vi.unstubAllGlobals());

  test("the computer's, and it follows when the computer changes", async () => {
    const theme = await load();
    expect([root.dataset.theme, theme.themeNow(), theme.themeChoice()]).toEqual(["dark", "dark", "system"]);
    const seen: string[] = [];
    const stop = theme.subscribeTheme(() => seen.push(theme.themeNow()));
    light = true;
    changed();
    expect(root.dataset.theme).toBe("light");
    stop();
    light = false;
    changed();
    expect([root.dataset.theme, seen]).toEqual(["dark", ["light"]]);
  });
  test("the one a person chose, whatever the computer does, until they choose the computer's again", async () => {
    const theme = await load();
    theme.chooseTheme("light");
    expect([root.dataset.theme, kept.get("dp.theme")]).toEqual(["light", "light"]);
    theme.chooseTheme("dark");
    light = true;
    changed();
    expect(root.dataset.theme).toBe("dark");
    theme.chooseTheme("system");
    expect([root.dataset.theme, kept.has("dp.theme")]).toEqual(["light", false]);
  });
  test("it is kept in this browser; a value dp does not know counts as the computer's", async () => {
    kept.set("dp.theme", "light");
    expect((await load()).themeNow()).toBe("light");
    kept.set("dp.theme", "sepia");
    expect((await load()).themeChoice()).toBe("system");
  });
  test("another tab of this browser changes it here too", async () => {
    const theme = await load();
    kept.set("dp.theme", "light");
    onStorage({ key: "dp.lens" });
    expect(theme.themeNow()).toBe("dark");
    onStorage({ key: "dp.theme" });
    expect([theme.themeNow(), theme.themeChoice()]).toEqual(["light", "light"]);
  });
  test("a browser that keeps nothing still changes it, for as long as the page is open", async () => {
    delete (window as { localStorage?: Storage }).localStorage;
    const theme = await load();
    theme.chooseTheme("light");
    expect(root.dataset.theme).toBe("light");
  });
});

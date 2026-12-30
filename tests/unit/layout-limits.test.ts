/** Wave 32a: the layout limits (ui/src/layoutLimits.ts) reproduce the old screen-size rules exactly, and no stray size limit or dev panel is left in the CSS, the source or the built bundles. */

import fs from "node:fs";
import path from "node:path";
import { describe, expect, test } from "vitest";
import { canvasClass, defaultPanelWidth, LAYOUT_LIMITS, LIMIT_INFO, layoutCssVars, panelLayout, storedPanelWidth, windowRules, type LayoutLimits, type LimitKey } from "../../ui/src/layoutLimits.js";

const ROOT = path.resolve(import.meta.dirname, "../..");
const L = LAYOUT_LIMITS;

const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), "utf8");
const stripCss = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "");
const stripCode = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:\w"'`])\/\/.*$/gm, "$1");

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...walk(p));
    else out.push(p);
  }
  return out;
}

// ---- The old code at dcafaa8, copied verbatim (ui/src/hooks/usePanels.ts and ui/src/App.tsx line 322) ----

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const MIN_CANVAS = 420;
const TINY = 760;
const RAIL = 36;
const BOUNDS = { left: [180, 560], right: [240, 720] } as const;
const DEFAULTS = { left: 250, right: 320 } as const;
const RESIZER = 5;

function oldPanels(vw: number, leftPref: boolean, rightPref: boolean, storedLeft: string | null, storedRight: string | null) {
  const leftWant = clamp(Number(storedLeft) || DEFAULTS.left, BOUNDS.left[0], BOUNDS.left[1]);
  const rightWant = clamp(Number(storedRight) || DEFAULTS.right, BOUNDS.right[0], BOUNDS.right[1]);
  const tiny = vw < TINY;
  const room = (leftOpen: boolean, rightOpen: boolean) => vw - MIN_CANVAS - (leftOpen ? RESIZER : 0) - (rightOpen ? RESIZER : 0);
  const fitsBoth = room(true, true) >= BOUNDS.left[0] + BOUNDS.right[0];
  let leftOpen = !tiny && leftPref;
  let rightOpen = !tiny && rightPref;
  if (leftOpen && rightOpen && !fitsBoth) rightOpen = false;
  let left = leftOpen ? leftWant : 0;
  let right = rightOpen ? rightWant : RAIL;
  let over = left + right - room(leftOpen, rightOpen);
  if (over > 0 && rightOpen) {
    const cut = Math.min(over, right - BOUNDS.right[0]);
    right -= cut;
    over -= cut;
  }
  if (over > 0 && leftOpen) left -= Math.min(over, Math.max(0, left - BOUNDS.left[0]));
  if (leftOpen && left < BOUNDS.left[0]) leftOpen = false;
  const gridTemplateColumns = `${leftOpen ? `${left}px ${RESIZER}px` : "0 0"} minmax(0, 1fr) ${rightOpen ? `${RESIZER}px ${right}px` : `0 ${RAIL}px`}`;
  return { leftOpen, rightOpen, fitsBoth, gridTemplateColumns };
}

// ui/src/App.tsx line 322 at dcafaa8, verbatim (wrapSize is a stand-in for the measured canvas size).
const oldCw = (w: number) => {
  const wrapSize: { w: number } | null = { w };
  return !wrapSize ? "md" : wrapSize.w < 560 ? "xs" : wrapSize.w < 800 ? "sm" : wrapSize.w < 1100 ? "md" : "lg";
};
// The @media lines of ui/src/styles/layout.css at dcafaa8 (lines 838, 852, 867 and 884), verbatim.
const OLD_LAYOUT_CSS_MEDIA = `@media (max-width: 1100px) {
@media (max-width: 900px) {
@media (max-height: 720px) {
@media (max-width: 759px) {`;

function newPanels(vw: number, leftPref: boolean, rightPref: boolean, storedLeft: string | null, storedRight: string | null) {
  const r = panelLayout({ vw, leftPref, rightPref, leftWant: storedPanelWidth(storedLeft, "left", L), rightWant: storedPanelWidth(storedRight, "right", L) }, L);
  return { leftOpen: r.leftOpen, rightOpen: r.rightOpen, fitsBoth: r.fitsBoth, gridTemplateColumns: r.gridTemplateColumns };
}

describe("layout limits: helpers match the old code", () => {
  test("windowRules gives the query strings of the old @media rules, but that data-compact ends below its limit", () => {
    expect(windowRules(L)).toEqual([
      ["data-compact", "(max-width: 1099px)"],
      ["data-narrow", "(max-width: 900px)"],
      ["data-tiny", "(max-width: 759px)"],
      ["data-short", "(max-height: 720px)"],
    ]);
    // The limit is the first width that is not compact any more, so the rules for a compact window end one pixel below it (Wave 32b).
    const oldQueries = [...stripCss(OLD_LAYOUT_CSS_MEDIA).matchAll(/@media\s*(\([^)]*\))/g)].map((m) => m[1]!.replace("1100px", "1099px"));
    expect([...oldQueries].sort()).toEqual(
      windowRules(L)
        .map((r) => r[1])
        .sort(),
    );
  });

  test("canvasClass has the four classes at their edges", () => {
    for (const [w, c] of [
      [0, "xs"],
      [559, "xs"],
      [560, "sm"],
      [799, "sm"],
      [800, "md"],
      [1099, "md"],
      [1100, "lg"],
      [3000, "lg"],
    ] as const) {
      expect(canvasClass(w, L), `width ${w}`).toBe(c);
    }
  });

  test("canvasClass equals the old App.tsx chain for every width from 0 to 2000", () => {
    for (let w = 0; w <= 2000; w++) expect(canvasClass(w, L), `width ${w}`).toBe(oldCw(w));
  });

  test("panelLayout equals the old usePanels arithmetic over the whole cross product", () => {
    const vws = [700, 759, 760, 850, 900, 1024, 1099, 1100, 1280, 1440, 1920];
    const prefs = [true, false];
    const lefts = [null, "", "0", "250", "600", "100", "abc", "-5", "Infinity"];
    const rights = [null, "", "0", "320", "800", "100", "abc"];
    let n = 0;
    for (const vw of vws)
      for (const lp of prefs)
        for (const rp of prefs)
          for (const sl of lefts)
            for (const sr of rights) {
              expect(newPanels(vw, lp, rp, sl, sr), `vw ${vw} leftPref ${lp} rightPref ${rp} left ${sl} right ${sr}`).toEqual(oldPanels(vw, lp, rp, sl, sr));
              n++;
            }
    expect(n).toBe(11 * 4 * 9 * 7);
  });

  test("panelLayout: the right panel gives way first, then the sidebar", () => {
    // 1024: both fit with room to spare, nothing is cut.
    const a0 = panelLayout({ vw: 1024, leftPref: true, rightPref: true, leftWant: 250, rightWant: 320 }, L);
    expect([a0.left, a0.right]).toEqual([250, 320]);
    // 880: both fit at their minimums only, so the right panel is cut to its minimum first and the sidebar gives up the rest.
    const a = panelLayout({ vw: 880, leftPref: true, rightPref: true, leftWant: 250, rightWant: 320 }, L);
    expect(a.leftOpen && a.rightOpen).toBe(true);
    expect(a.right).toBe(L.rightMin);
    expect(a.left).toBeLessThan(250);
    expect(a.left).toBeGreaterThanOrEqual(L.leftMin);
    expect(a.gridTemplateColumns).toBe(oldPanels(880, true, true, null, null).gridTemplateColumns);
    // 1100 with 560 and 720 wanted: the right panel is cut first (to its minimum) and the sidebar loses the rest.
    const b = panelLayout({ vw: 1100, leftPref: true, rightPref: true, leftWant: 560, rightWant: 720 }, L);
    expect(b.right).toBe(L.rightMin);
    expect(b.left).toBeLessThan(560);
    expect(b.left).toBeGreaterThanOrEqual(L.leftMin);
    expect(b.gridTemplateColumns).toBe(oldPanels(1100, true, true, "560", "720").gridTemplateColumns);
    // Too narrow for both: the right panel closes, the sidebar stays.
    const c = panelLayout({ vw: 849, leftPref: true, rightPref: true, leftWant: 250, rightWant: 320 }, L);
    expect(c.fitsBoth).toBe(false);
    expect(c.rightOpen).toBe(false);
    expect(c.leftOpen).toBe(true);
  });

  test("panelLayout holds a wish inside the drag bounds", () => {
    const at = (leftWant: number, rightWant: number, l: LayoutLimits = L) => panelLayout({ vw: 1440, leftPref: true, rightPref: true, leftWant, rightWant }, l);
    expect(at(100, 320).left).toBe(180);
    expect(at(900, 320).left).toBe(560);
    // A raised minimum keeps the sidebar open at that minimum (it used to close: the wish was below it).
    const raised = at(250, 320, { ...L, leftMin: 300 });
    expect(raised.leftOpen).toBe(true);
    expect(raised.left).toBe(300);
    expect(at(250, 100).right).toBe(240);
    expect(at(250, 900).right).toBe(720);
  });

  test("defaultPanelWidth is 250 and 320 at every window width with today's limits", () => {
    for (let vw = 300; vw <= 3000; vw += 10) {
      expect(defaultPanelWidth("left", vw, L), `left at ${vw}`).toBe(250);
      expect(defaultPanelWidth("right", vw, L), `right at ${vw}`).toBe(320);
    }
  });

  test("defaultPanelWidth follows the share of the window when the default range is opened up", () => {
    const wide: LayoutLimits = { ...L, leftDefaultMin: 200, leftDefaultMax: 400 };
    expect(defaultPanelWidth("left", 800, wide)).toBeCloseTo(200, 5);
    expect(defaultPanelWidth("left", 1280, wide)).toBeCloseTo(0.195 * 1280, 5);
    expect(defaultPanelWidth("left", 1920, wide)).toBeCloseTo(0.195 * 1920, 5);
    expect(defaultPanelWidth("left", 3000, wide)).toBe(400);
  });

  test("defaultPanelWidth is held inside the drag bounds, and the minimum wins over a lower maximum", () => {
    expect(defaultPanelWidth("left", 1280, { ...L, leftDefaultMin: 100, leftDefaultMax: 100 })).toBe(L.leftMin);
    expect(defaultPanelWidth("left", 1280, { ...L, leftDefaultMin: 900, leftDefaultMax: 900 })).toBe(L.leftMax);
    expect(defaultPanelWidth("right", 1280, { ...L, rightDefaultMin: 100, rightDefaultMax: 100 })).toBe(L.rightMin);
    expect(defaultPanelWidth("right", 1280, { ...L, rightDefaultMin: 900, rightDefaultMax: 900 })).toBe(L.rightMax);
    // CSS clamp order: min 300 above max 200 gives 300.
    expect(defaultPanelWidth("left", 1280, { ...L, leftDefaultMin: 300, leftDefaultMax: 200 })).toBe(300);
    expect(defaultPanelWidth("right", 1280, { ...L, rightDefaultMin: 400, rightDefaultMax: 300 })).toBe(400);
  });

  test("storedPanelWidth reads storage like the old initial clamps", () => {
    for (const raw of [null, "", "0", "abc"]) expect(storedPanelWidth(raw, "left", L), String(raw)).toBeNull();
    expect(storedPanelWidth("250", "left", L)).toBe(250);
    expect(storedPanelWidth("600", "left", L)).toBe(560);
    expect(storedPanelWidth("-5", "left", L)).toBe(180);
    expect(storedPanelWidth("800", "right", L)).toBe(720);
    expect(storedPanelWidth("100", "right", L)).toBe(240);
  });

  test("layoutCssVars gives the three variables of tokens.css", () => {
    expect(layoutCssVars(L)).toEqual({
      "--layout-left-default": "clamp(250px, 19.5vw, 250px)",
      "--layout-right-default": "clamp(320px, 25vw, 320px)",
      "--layout-resizer": "5px",
    });
  });

  test("every limit sits on its slider: inside min and max, on a whole number of steps from min", () => {
    for (const k of Object.keys(L) as LimitKey[]) {
      const { min, max, step } = LIMIT_INFO[k];
      const steps = (L[k] - min) / step;
      expect(L[k], k).toBeGreaterThanOrEqual(min);
      expect(L[k], k).toBeLessThanOrEqual(max);
      expect(Math.abs(steps - Math.round(steps)), `${k} is ${steps} steps from its minimum`).toBeLessThan(1e-9);
    }
  });

  test("LIMIT_INFO describes every limit, with today's value inside its slider range", () => {
    const keys = Object.keys(L).sort();
    expect(Object.keys(LIMIT_INFO).sort()).toEqual(keys);
    for (const k of keys as LimitKey[]) {
      const i = LIMIT_INFO[k];
      expect(L[k], k).toBeGreaterThanOrEqual(i.min);
      expect(L[k], k).toBeLessThanOrEqual(i.max);
      expect(i.step, k).toBeGreaterThan(0);
      expect(i.label.trim(), k).not.toBe("");
      expect(i.meaning.trim(), k).not.toBe("");
    }
  });
});

describe("layout limits: the CSS", () => {
  const sourceFiles = fs
    .readdirSync(path.join(ROOT, "ui/src/styles"))
    .filter((f) => f.endsWith(".css"))
    .sort();
  const source = Object.fromEntries(sourceFiles.map((f) => [f, stripCss(read(`ui/src/styles/${f}`))]));
  const allSource = Object.values(source).join("\n");
  const built = { "static/assets/app.css": stripCss(read("static/assets/app.css")), "static-export/assets/app.css": stripCss(read("static-export/assets/app.css")) };

  test("the only @media rules left are prefers-reduced-motion, and there is no @container", () => {
    const media = [...allSource.matchAll(/@media\s*([^{]*)\{/g)].map((m) => m[1]?.trim());
    // Two in base.css (all motion, the tooltip) and one in canvas.css: the lights on lines are not drawn, as they would stand still.
    expect(media).toEqual(["(prefers-reduced-motion: reduce)", "(prefers-reduced-motion: reduce)", "(prefers-reduced-motion: reduce)"]);
    expect(allSource).not.toContain("@container");
  });

  test("window attributes appear only as :where(:root[data-X]) <selector> or exactly :root:where([data-short]), and data-theme only on the two blocks of tokens", () => {
    // Beside the sizes one that is none: nothing on this screen can hover (`NO_HOVER` in common/windowClasses.ts).
    const attrs = [...windowRules(L).map((r) => r[0]), "data-no-hover"];
    const attrRe = "data-(?:compact|narrow|tiny|short|no-hover)";
    let used = "";
    for (const [file, css] of Object.entries(source)) {
      const rest = css
        .replace(new RegExp(`:where\\(:root\\[(${attrRe})\\]\\)(?=\\s+[^\\s{,])`, "g"), (_m, a: string) => ((used += ` ${a}`), ""))
        .replace(/:root:where\(\[data-short\]\)/g, () => ((used += " data-short"), ""));
      expect(rest, file).not.toMatch(new RegExp(attrRe));
      // The two themes are the only other ones (MOD-14, theme.test.ts): a block of tokens each.
      expect(file === "tokens.css" ? rest.replace(/^:root\[data-theme="(?:dark|light)"\] \{/gm, "") : rest, file).not.toMatch(/:root\[data-/);
      expect(rest, file).not.toMatch(/:root:where/);
    }
    for (const a of attrs) expect(used, a).toContain(a);
    expect(source["layout.css"]).toMatch(/:root:where\(\[data-short\]\)\s*\{/);
  });

  test("every [data-cw] value is a canvas class", () => {
    const values = [...allSource.matchAll(/\[data-cw\s*=\s*["']?([^"'\]]*)["']?\]/g)].map((m) => m[1]);
    expect(values.length).toBeGreaterThan(0);
    for (const v of values) expect(["xs", "sm", "md", "lg"], String(v)).toContain(v);
  });

  test("tokens.css declares the --layout-* variables with the values of layoutCssVars, and every use is declared", () => {
    const declared = Object.fromEntries([...source["tokens.css"]!.matchAll(/(--layout-[\w-]+)\s*:\s*([^;]+);/g)].map((m) => [m[1]!, m[2]!.trim()]));
    expect(declared).toEqual(layoutCssVars(L));
    const used = new Set([...allSource.matchAll(/var\((--layout-[\w-]+)/g)].map((m) => m[1]!));
    expect(used.size).toBeGreaterThan(0);
    for (const v of used) expect(Object.keys(declared), v).toContain(v);
  });

  test.each(Object.keys(built))("built %s has no width or height @media and keeps data-narrow", (file) => {
    const css = built[file as keyof typeof built];
    expect(css).not.toMatch(/@media[^{]*max-(width|height)/);
    expect(css).toContain("data-narrow");
  });
});

describe("layout limits: the source", () => {
  test("usePanels.ts has no number above 2", () => {
    const code = stripCode(read("ui/src/hooks/usePanels.ts"));
    const nums = [...code.matchAll(/(?<![\w.$])\d+(?:\.\d+)?(?!\w)/g)].map((m) => Number(m[0]));
    expect(nums.filter((n) => n > 2)).toEqual([]);
  });

  test("App.tsx has no hard-coded width test and no PALETTE_OPEN_FROM", () => {
    const code = stripCode(read("ui/src/App.tsx"));
    expect(code).not.toMatch(/wrapSize\.w\s*[<>]=?\s*\d/);
    expect(code).not.toContain("PALETTE_OPEN_FROM");
  });

  test("the old constant names are gone from ui/src", () => {
    const files = walk(path.join(ROOT, "ui/src")).filter((f) => /\.(ts|tsx)$/.test(f));
    expect(files.length).toBeGreaterThan(50);
    for (const f of files) {
      const code = stripCode(fs.readFileSync(f, "utf8"));
      for (const re of [/MIN_CANVAS/, /\bTINY\b/, /\bCOMPACT\b/, /\bRAIL\b/, /PALETTE_OPEN_FROM/]) expect(code, `${path.relative(ROOT, f)} ${re}`).not.toMatch(re);
    }
  });

  test("only main.tsx mentions dev/LayoutTuner, in the development-only branch", () => {
    const devDir = path.join(ROOT, "ui/src/dev") + path.sep;
    const hits: string[] = [];
    for (const f of walk(path.join(ROOT, "ui/src")).filter((x) => /\.(ts|tsx)$/.test(x) && !x.startsWith(devDir))) {
      if (stripCode(fs.readFileSync(f, "utf8")).includes("dev/LayoutTuner")) hits.push(path.relative(ROOT, f));
    }
    expect(hits).toEqual(["ui/src/main.tsx"]);
    // And it is the only mention in main.tsx: no second, unconditional import.
    expect(stripCode(read("ui/src/main.tsx")).split("dev/LayoutTuner").length - 1).toBe(1);
    // The mention sits right under the DEV test, however the import is split over lines.
    expect(stripCode(read("ui/src/main.tsx"))).toMatch(/if \(import\.meta\.env\.DEV\)\s*void import\("\.\/dev\/LayoutTuner"\)/);
  });
});

describe("layout limits: the built bundles", () => {
  const dirs = ["static/assets", "static-export/assets"];
  const markers = ["dp-layout-tuner", "dp.dev.layoutLimits", "Layout limits (development only)"];

  test.each(dirs)("%s holds exactly app.css, app.js, diagram-layout.js and the licences, and the app the files of its typeface and the drawings of the logos", (dir) => {
    // An export has the font in app.js, and of the logos those that its model names, in its data: it is copied as these three files (ASSET_FILES).
    const font = fs.readdirSync(path.join(ROOT, "ui/src/fonts")).filter((f) => f.endsWith(".woff2"));
    expect(font).toHaveLength(7);
    expect(fs.readdirSync(path.join(ROOT, dir)).sort()).toEqual(["app.css", "app.js", "diagram-layout.js", "licences.txt", ...(dir === "static/assets" ? ["logos.json", ...font] : [])].sort());
  });

  test("the tuner's markers are in its source and in no bundle", () => {
    const tuner = read("ui/src/dev/LayoutTuner.tsx");
    for (const m of markers) expect(tuner, `${m} in LayoutTuner.tsx`).toContain(m);
    for (const dir of dirs)
      for (const f of ["app.js", "app.css"]) {
        const text = read(`${dir}/${f}`);
        for (const m of markers) expect(text, `${m} in ${dir}/${f}`).not.toContain(m);
        if (f === "app.js") expect(text, `mountLayoutTuner in ${dir}/${f}`).not.toContain("mountLayoutTuner");
      }
  });

  test.each(dirs)("%s/app.js builds the window queries at run time from the limits (positive control)", (dir) => {
    const js = read(`${dir}/app.js`);
    // The minifier keeps the template text: the query strings are built from the limits, so "max-width: 1100px" itself is not in the bundle.
    expect(js).toContain("data-narrow");
    expect(js).toContain("(max-width: ${");
    expect(js).toContain("(max-height: ${");
    expect(js).toContain("compactWindow:1100");
  });
});

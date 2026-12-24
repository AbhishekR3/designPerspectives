/** The rules settings in merges and comparisons (Wave 8, MOD-20): each preset and each rule merges on its own, a block dp does not write stays whole, nothing is lost when only one side has it whole, and the change list and `dp diff` say before and after in words. */
import { describe, expect, it } from "vitest";
import { diffMarkdown } from "../../src/core/cliReports.js";
import { parseSidecar, sidecarData } from "../../src/core/designPerspectivesFile.js";
import { diffModels, type Snapshot } from "../../src/core/diff.js";
import { merge3 } from "../../src/core/merge.js";
import { flatten, unflatten, unitLabel } from "../../src/core/modelUnits.js";
import { emptyWorkspace } from "../../src/core/workspace.js";
import type { ObjectChange } from "../../src/shared/types.js";
import { client, demoDir, ok } from "./helpers.js";

/** A model with nothing but these rules settings ("" for none), as the file has them. */
function model(rules: string): Snapshot {
  return { workspace: emptyWorkspace("W"), sidecar: parseSidecar(`{"version":1,"other":1${rules ? `,"rules":${rules}` : ""}}`) };
}
const units = (rules: string) => {
  const m = model(rules);
  return flatten(m.workspace, m.sidecar);
};
const rulesUnits = (rules: string) => [...units(rules).keys()].filter((k) => /^(sc:rules|preset:|rule:)/.test(k));
const textOf = (u: ReturnType<typeof units>): string => {
  const rules = sidecarData(unflatten(u).sc).rules;
  return rules === undefined ? "" : JSON.stringify(rules);
};
/** The merged block as text, or the conflicts. */
function merged(base: string, ours: string, theirs: string): string | { label: string; reason: string }[] {
  const r = merge3(units(base), units(ours), units(theirs));
  return r.conflicts.length ? r.conflicts : textOf(r.units);
}
/** The same with the sides changed over: the outcome may not depend on which side is main. */
function bothWays(base: string, a: string, b: string): string {
  const one = merged(base, a, b);
  expect(merged(base, b, a)).toEqual(one);
  expect(typeof one, JSON.stringify(one)).toBe("string");
  return one as string;
}
const over = (o: string) => `{"overrides":{${o}}}`;
const LABELS_OFF = '"labels":{"off":true}';
const TECH_ERROR = '"technology":{"severity":"error"}';

describe("units", () => {
  it("one per preset that is not as by default and one per rule, when the block is as dp writes it", () => {
    expect(rulesUnits("")).toEqual([]);
    expect(rulesUnits('{"presets":[]}')).toEqual(["preset:c4-basics"]);
    expect(rulesUnits(`{"presets":["c4-basics","from-newer"],"overrides":{${LABELS_OFF},"newer/rule":{"severity":"critical","x":1}}}`)).toEqual([
      "preset:from-newer",
      "rule:labels",
      "rule:newer/rule",
    ]);
  });

  it("the block stays whole when dp would write it otherwise, or does not know a part of it", () => {
    for (const rules of [
      "7",
      '"x"',
      "[]",
      "{}",
      '{"presets":["c4-basics"]}',
      '{"presets":["from-newer","c4-basics"]}',
      '{"presets":["from-newer","from-newer"]}',
      '{"presets":"c4-basics"}',
      '{"overrides":{}}',
      over(`${TECH_ERROR},${LABELS_OFF}`),
      over('"labels":{"severity":"error","off":true}'),
      over('"labels":{}'),
      over('"labels":"off"'),
      '{"presets":[],"profile":1}',
      '{"overrides":{"labels":{"off":true}},"presets":[]}',
    ])
      expect(rulesUnits(rules), rules).toEqual(["sc:rules"]);
  });

  it("put back give the same block, byte for byte, in either form", () => {
    for (const rules of [
      "",
      '{"presets":[]}',
      '{"presets":["from-newer"]}',
      '{"presets":["c4-basics","zz-newer","a-newer"]}',
      over(LABELS_OFF),
      over(`"__proto__":{"off":true},"constructor":{"off":true},${LABELS_OFF}`),
      over('"newer/rule":{"off":false,"severity":"critical","params":{"a":[],"b":{"c":1}},"note":null}'),
      `{"presets":[],"overrides":{${LABELS_OFF},"structure/bottleneck":{"params":{"dependents":6}},${TECH_ERROR}}}`,
      '{"presets":["c4-basics"],"overrides":{"labels":"off"},"profile":{"x":[1]}}',
      '"typing slip"',
    ])
      expect(textOf(units(rules)), rules).toBe(rules);
  });

  it("put back beside a whole block go on top of it, and what it says of other rules stays", () => {
    const both = units('{"presets":["c4-basics"],"overrides":{"labels":{"severity":"error"},"technology":"off"},"profile":1}');
    for (const [k, u] of units(`{"presets":[],"overrides":{${LABELS_OFF}}}`)) both.set(k, u);
    expect(textOf(both)).toBe(`{"presets":[],"overrides":{${LABELS_OFF},"technology":"off"},"profile":1}`);
  });

  it("have a label a person can read", () => {
    const label = (rules: string) => rulesUnits(rules).map((k) => unitLabel(units(rules).get(k)!));
    expect(label('{"presets":["from-newer"]}')).toEqual(['Preset "C4 basics"', 'Preset "from-newer"']);
    expect(label(over(`${LABELS_OFF},"newer/rule":{"off":true}`))).toEqual(['Rule "Every line says what flows"', 'Rule "newer/rule"']);
    expect(label("7")).toEqual(["Rules and presets"]);
  });
});

describe("merging", () => {
  it("two sides that change different presets or different rules do not conflict", () => {
    expect(bothWays("", '{"presets":["c4-basics","from-newer"]}', '{"presets":[]}')).toBe('{"presets":["from-newer"]}');
    expect(bothWays("", over(LABELS_OFF), over(TECH_ERROR))).toBe(over(`${LABELS_OFF},${TECH_ERROR}`));
    expect(bothWays(over(LABELS_OFF), "", over(`${LABELS_OFF},${TECH_ERROR}`))).toBe(over(TECH_ERROR));
    expect(bothWays("", '{"presets":[]}', over(LABELS_OFF))).toBe(`{"presets":[],"overrides":{${LABELS_OFF}}}`);
    expect(bothWays("", over(LABELS_OFF), over(LABELS_OFF))).toBe(over(LABELS_OFF));
  });

  it("the same rule changed differently on both sides is one conflict, named by the rule", () => {
    expect(merged("", over(LABELS_OFF), over('"labels":{"severity":"error"}'))).toEqual([{ label: 'Rule "Every line says what flows"', reason: "Added in both main and the draft, differently." }]);
    expect(merged(over(LABELS_OFF), "", over(`"labels":{"off":true,"severity":"error"}`))).toEqual([{ label: 'Rule "Every line says what flows"', reason: "Removed in main, changed in the draft." }]);
  });

  it("a block that only one version has whole is compared whole, so no change is lost or doubled", () => {
    const hand = '{"presets":["c4-basics"],"overrides":{"labels":{"severity":"error"}}}'; // as nobody but a hand writes it
    const whole = [{ label: "Rules and presets", reason: expect.any(String) }];
    // Only one side changed: that side's block, as it is.
    expect(bothWays("", "", hand)).toBe(hand);
    expect(bothWays(over(LABELS_OFF), over(LABELS_OFF), hand)).toBe(hand);
    expect(bothWays(hand, hand, over(LABELS_OFF))).toBe(over(LABELS_OFF));
    expect(bothWays(hand, hand, "")).toBe("");
    // Both did: a conflict, never one side's change on top of the other's without a word.
    for (const [base, a, b] of [
      ["", over(LABELS_OFF), hand],
      ["", '{"presets":[]}', hand],
      [over(TECH_ERROR), "", hand],
      [hand, over(LABELS_OFF), over(TECH_ERROR)],
      [hand, "", "7"],
    ] as const) {
      expect(merged(base, a, b), `${base} | ${a} | ${b}`).toEqual(whole);
      expect(merged(base, b, a), `${base} | ${b} | ${a}`).toEqual(whole);
    }
  });

  it("two drafts that change different rules both apply, and the second keeps the first's change", async () => {
    const c = client(demoDir());
    const start = (await ok(c.get("/api/state"))).rulesSettings;
    const draft = async (title: string, change: object) => {
      const { id } = await ok(c.post("/api/drafts", { title }));
      await ok(c.at(`draft:${id}`).req("PATCH", "/api/rules-settings", change));
      return id as string;
    };
    const first = await draft("One", { overrides: { "code/unmapped": { off: true } } });
    const second = await draft("Two", { overrides: { "code/path-missing": { severity: "error" } }, presets: { "c4-basics": false } });
    const changes = (await ok(c.at(`draft:${second}`, "base").get("/api/changes"))).settings as ObjectChange[];
    expect(changes.map((s) => s.name)).toEqual(['Preset "C4 basics"', 'Rule "Code paths that exist"']);
    await ok(c.post(`/api/drafts/${first}/apply`, {}));
    await ok(c.post(`/api/drafts/${second}/apply`, {}));
    const after = (await ok(c.get("/api/state"))).rulesSettings;
    expect(after.presets).toEqual(start.presets.filter((p: string) => p !== "c4-basics"));
    expect(after.overrides).toEqual({ ...start.overrides, "code/unmapped": { off: true }, "code/path-missing": { severity: "error" } });
  });
});

describe("what changed", () => {
  const settings = (a: string, b: string) => diffModels(model(a), model(b), "base").settings;
  /** Each change as `name | label: before → after`. */
  const said = (a: string, b: string) => settings(a, b).flatMap((c) => c.fields.map((f) => `${c.name} | ${f.field === "other" ? f.label : `${f.label}: ${String(f.before)} → ${String(f.after)}`}`));
  const LINES = 'Rule "Every line says what flows"';

  it("nothing for the same settings", () => {
    for (const rules of ["", "7", over(LABELS_OFF)]) expect(settings(rules, rules)).toEqual([]);
  });

  it("a file that names 100,000 presets is compared in well under the time a request may take", () => {
    const many = JSON.stringify({ presets: Array.from({ length: 100_000 }, (_, i) => `x${i}`) });
    const start = performance.now();
    expect(settings("", many)).toHaveLength(100_001); // each of them on, and c4-basics off
    expect(performance.now() - start).toBeLessThan(5_000);
  });

  it("a preset with on and off, a rule with each part and the default it had", () => {
    expect(settings("", '{"presets":[]}')).toEqual([
      {
        id: "preset:c4-basics",
        type: "setting",
        kind: "rules",
        name: 'Preset "C4 basics"',
        change: "changed",
        homeKey: null,
        fields: [{ field: "off", label: "On or off", before: "On", after: "Off" }],
      },
    ]);
    expect(said('{"presets":[]}', '{"presets":["c4-basics","from-newer"]}')).toEqual(['Preset "C4 basics" | On or off: Off → On', 'Preset "from-newer" | On or off: Off → On']);
    expect(said("", over('"labels":{"off":true,"severity":"error"}'))).toEqual([`${LINES} | On or off: On → Off`, `${LINES} | How serious: Warning → Problem`]);
    expect(said(over('"labels":{"severity":"info"}'), "")).toEqual([`${LINES} | How serious: Suggestion → Warning`]);
    expect(said("", over('"structure/bottleneck":{"params":{"dependents":6}}'))).toEqual(['Rule "Bottleneck candidates" | Others with a line to it, from: 4 → 6']);
    expect(said("", over('"people":{"off":false}'))).toEqual(['Rule "The model has people" | On or off: Off → On']);
  });

  it("a switch that changes nothing now says that it holds whatever the presets say", () => {
    expect(said("", over('"labels":{"off":false}'))).toEqual([`${LINES} | On or off: On → On, whatever the presets say`]);
    expect(said(over('"people":{"off":true}'), "")).toEqual(['Rule "The model has people" | On or off: Off, whatever the presets say → Off']);
  });

  it("what dp does not know by its ID, and what cannot be said as Other data", () => {
    expect(said("", over('"newer/rule":{"off":true,"severity":"error","params":{"n":1}}'))).toEqual([
      'Rule "newer/rule" | On or off: The default → Off',
      'Rule "newer/rule" | How serious: The default → Problem',
      'Rule "newer/rule" | Other data',
    ]);
    expect(said(over('"labels":{"off":true}'), over('"labels":{"off":true,"since":"1.2"}'))).toEqual([`${LINES} | Other data`]);
    expect(said("", over('"labels":{"severity":"critical"}'))).toEqual([`${LINES} | Other data`]);
    expect(said("", over('"labels":"off"'))).toEqual([`${LINES} | Other data`]);
    // Neither can have what a hand gave it, so it changes nothing.
    expect(said("", over('"connection/missing-end":{"off":true}'))).toEqual(['Rule "Lines with two ends" | Other data']);
    expect(said("", over('"structure/bottleneck":{"severity":"error"}'))).toEqual(['Rule "Bottleneck candidates" | Other data']);
  });

  it("reads a block that is whole in one or both versions the same way", () => {
    const hand = '{"presets":["c4-basics"],"overrides":{"labels":{"severity":"error","off":true}}}';
    expect(said("", hand)).toEqual([`${LINES} | On or off: On → Off`, `${LINES} | How serious: Warning → Problem`]);
    expect(said(hand, '{"presets":[],"overrides":{"labels":{"severity":"error","off":true}}}')).toEqual(['Preset "C4 basics" | On or off: On → Off']);
    expect(settings("", '{"presets":["c4-basics"]}')).toMatchObject([{ id: "sc:rules", name: "Rules and presets", change: "changed", fields: [{ field: "other" }] }]);
    expect(said("", "7")).toEqual(["Rules and presets | Other data"]);
  });

  it("dp diff has before and after for the rules, and only the labels for every other setting", () => {
    const [a, b] = [model(""), model(over('"labels":{"off":true,"severity":"error"},"newer|rule":{"x":1}'))];
    b.sidecar.tagGroups.push({ name: "Tier", values: [] });
    b.sidecar.cost.currency = "EUR";
    const md = diffMarkdown(diffModels(a, b, "base"), a, b, "main", "head");
    expect(md).toContain('| Changed | Rule "Every line says what flows" | On or off: On → Off; How serious: Warning → Problem |');
    expect(md).toContain('| Changed | Rule "newer\\|rule" | Other data |');
    expect(md).toContain('| Added | Tag group "Tier" |  |');
    expect(md).toContain("| Added | Cost settings |  |");
  });
});

/** The rules settings (Wave 8, MOD-20): the reading of the sidecar's `rules` block never fails or loses anything, the one edit of it with its refusals, the block as it is written, a tag group that is renamed or removed, and the route with its permission, versions and undo. */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { emptySidecar, parseSidecar, sidecarData, type Sidecar } from "../../src/core/designPerspectivesFile.js";
import { ModelError } from "../../src/core/modelEdits.js";
import { presetRoles, saveRoles } from "../../src/core/roles.js";
import { followTagGroup } from "../../src/core/rulesData.js";
import { changeRules, cleanParam, readRules, RULE_WORD_MAX, RULE_WORDS_MAX } from "../../src/core/rules/settings.js";
import { stableJson } from "../../src/core/util.js";
import { DEFAULT_PRESETS, DEFAULT_RULES, isPresetId, isRuleId, ruleState, type RuleParam } from "../../src/shared/rules.js";
import { client, demoDir, ok } from "./helpers.js";
import { runExport, smallProject, stateOf } from "./exportFixture.js";

/** A sidecar file with this text as its `rules`, read as dp reads it. */
const withRules = (rules: string): Sidecar => parseSidecar(`{"version": 1, "tagGroups": [{"name": "Layer", "values": []}], "lenses": [], "rules": ${rules}}`);
/** The `rules` block as the file would have it, as text, so that the order of its keys counts. */
const written = (sc: Sidecar): string => JSON.stringify(sidecarData(sc).rules);
const changed = (rules: string, change: Record<string, unknown>): string => {
  const sc = withRules(rules);
  changeRules(sc, change);
  return written(sc);
};
const NEWER = '{"presets":["c4-basics","from-newer"],"overrides":{"labels":{"off":true,"since":"1.2"},"newer/rule":{"severity":"critical","params":{"words":["a"]}}},"profile":{"x":1}}';

describe("reading", () => {
  it("a project that never changed its rules has the default", () => {
    expect(readRules(emptySidecar())).toEqual(DEFAULT_RULES);
    expect(readRules(emptySidecar()).presets).not.toBe(DEFAULT_RULES.presets);
  });

  it("a block that cannot be read counts as none, part by part", () => {
    for (const rules of ["null", "7", '"c4-basics"', "[]", "{}", '{"presets":"c4-basics"}', '{"presets":{}}', '{"overrides":["labels"]}', '{"overrides":null}'])
      expect(readRules(withRules(rules)), rules).toEqual(DEFAULT_RULES);
    expect(readRules(withRules('{"presets":7,"overrides":{"labels":{"off":true}}}'))).toEqual({ presets: [...DEFAULT_PRESETS], overrides: { labels: { off: true } } });
  });

  it("an empty list of presets means none is on", () => {
    expect(readRules(withRules('{"presets":[]}')).presets).toEqual([]);
  });

  it("names each preset once, dp's own first, and keeps what it does not know", () => {
    expect(readRules(withRules('{"presets":["from-newer","c4-basics","from-newer",3,null,"another"]}')).presets).toEqual(["c4-basics", "from-newer", "another"]);
    expect(readRules(withRules(NEWER))).toEqual({
      presets: ["c4-basics", "from-newer"],
      overrides: { labels: { off: true }, "newer/rule": { params: { words: ["a"] } } },
    });
  });

  it("a severity, a switch or a limit of the wrong kind counts as not set", () => {
    const r = readRules(
      withRules(
        '{"overrides":{"labels":{"off":"yes","severity":"fatal"},"descriptions":"off","structure/bottleneck":{"severity":7,"params":{"dependents":"6","other":{"x":1}}},"technology":{"severity":"error"}}}',
      ),
    );
    expect(r.overrides).toEqual({ technology: { severity: "error" } });
    for (const n of ["1", "1001", "4.5", "null", '"5"'])
      expect(ruleState(readRules(withRules(`{"overrides":{"structure/bottleneck":{"params":{"dependents":${n}}}}}`)), "structure/bottleneck").params, n).toEqual({ dependents: 4 });
    expect(ruleState(readRules(withRules('{"overrides":{"structure/bottleneck":{"params":{"dependents":6}}}}')), "structure/bottleneck").params).toEqual({ dependents: 6 });
  });

  it("a rule or a preset with the name of something every object has is one dp does not know", () => {
    const text = '{"presets":["constructor","__proto__"],"overrides":{"__proto__":{"off":true},"constructor":{"off":true},"labels":{"params":{"__proto__":{"dependents":9},"toString":4}}}}';
    const r = readRules(withRules(text));
    expect(r.presets).toEqual(["constructor", "__proto__"]);
    expect(Object.keys(r.overrides)).toEqual(["__proto__", "constructor", "labels"]);
    expect(Object.getPrototypeOf(r.overrides)).toBe(Object.prototype);
    expect(Object.getPrototypeOf(r.overrides.labels!.params!)).toBe(Object.prototype);
    expect(ruleState(r, "descriptions").on).toBe(false);
    expect(({} as Record<string, unknown>).off).toBeUndefined();
    expect(isRuleId("constructor") || isPresetId("__proto__")).toBe(false);
  });
});

describe("the file", () => {
  it("keeps a block as it was read, whatever it holds, and one without it is unchanged", () => {
    for (const rules of [NEWER, '{"presets":[]}', '"typing slip"', '{"presets":["c4-basics"],"overrides":{"descriptions":"off","__proto__":{"off":true}}}'])
      expect(written(withRules(rules)), rules).toBe(rules);
    expect(Object.keys(sidecarData(emptySidecar()))).not.toContain("rules");
  });

  it("has the block after the layouts and before what dp does not know", () => {
    const sc = parseSidecar('{"other":1,"rules":{"presets":[]},"layouts":{"landscape":{"note":"n"}},"version":1}');
    expect(Object.keys(sidecarData(sc))).toEqual(["version", "tagGroups", "lenses", "layouts", "rules", "other"]);
  });
});

describe("changing", () => {
  it("a preset switched off and on again leaves no trace", () => {
    const sc = emptySidecar();
    const before = stableJson(sidecarData(sc));
    changeRules(sc, { presets: { "c4-basics": false } });
    expect(written(sc)).toBe('{"presets":[]}');
    expect(readRules(sc).presets).toEqual([]);
    changeRules(sc, { presets: { "c4-basics": true } });
    expect(stableJson(sidecarData(sc))).toBe(before);
    expect("rules" in sc).toBe(false);
  });

  it("writes rules in the order of their IDs, each with off, severity and params in that order", () => {
    const sc = emptySidecar();
    changeRules(sc, { overrides: { technology: { severity: "error" } } });
    changeRules(sc, { overrides: { "structure/bottleneck": { params: { dependents: 6 }, off: false }, descriptions: { severity: "info" } } });
    changeRules(sc, { overrides: { descriptions: { off: true } } });
    expect(written(sc)).toBe('{"overrides":{"descriptions":{"off":true,"severity":"info"},"structure/bottleneck":{"off":false,"params":{"dependents":6}},"technology":{"severity":"error"}}}');
  });

  it("null takes a part back, and null for a rule all of it", () => {
    const start = '{"overrides":{"labels":{"off":true,"severity":"error"},"structure/bottleneck":{"off":true,"params":{"dependents":6}}}}';
    expect(changed(start, { overrides: { labels: { off: null } } })).toBe('{"overrides":{"labels":{"severity":"error"},"structure/bottleneck":{"off":true,"params":{"dependents":6}}}}');
    expect(changed(start, { overrides: { labels: { severity: null }, "structure/bottleneck": { params: { dependents: null } } } })).toBe(
      '{"overrides":{"labels":{"off":true},"structure/bottleneck":{"off":true}}}',
    );
    expect(changed(start, { overrides: { labels: null, "structure/bottleneck": null } })).toBe(undefined);
  });

  it("does not store a severity or a limit equal to the default, and stores off as given", () => {
    const start = '{"overrides":{"labels":{"severity":"error"},"structure/bottleneck":{"params":{"dependents":6}}}}';
    expect(changed(start, { overrides: { labels: { severity: "warning" }, "structure/bottleneck": { params: { dependents: 4 } } } })).toBe(undefined);
    expect(changed("{}", { overrides: { labels: { off: false } } })).toBe('{"overrides":{"labels":{"off":false}}}');
  });

  it("keeps what a newer dp wrote through every edit", () => {
    expect(changed(NEWER, { presets: { "c4-basics": false }, overrides: { labels: { severity: "error" } } })).toBe(
      '{"presets":["from-newer"],"overrides":{"labels":{"off":true,"severity":"error","since":"1.2"},"newer/rule":{"severity":"critical","params":{"words":["a"]}}},"profile":{"x":1}}',
    );
    // An unreadable value of another rule stays too; that of the rule itself starts again.
    expect(changed('{"overrides":{"descriptions":"off","labels":"off"}}', { overrides: { labels: { off: true } } })).toBe('{"overrides":{"descriptions":"off","labels":{"off":true}}}');
    expect(changed('{"overrides":{"__proto__":{"off":true},"constructor":{"off":true}}}', { overrides: { labels: { off: true } } })).toBe(
      '{"overrides":{"__proto__":{"off":true},"constructor":{"off":true},"labels":{"off":true}}}',
    );
  });

  it("starts from the default for a part that cannot be read once that part is edited, and leaves it as it is until then", () => {
    expect(changed('"typing slip"', { overrides: { labels: { off: true } } })).toBe('{"overrides":{"labels":{"off":true}}}');
    const odd = '{"presets":"c4-basics","overrides":{"labels":{"off":true}},"profile":1}';
    expect(changed(odd, { overrides: { technology: { off: true } } })).toBe('{"presets":"c4-basics","overrides":{"labels":{"off":true},"technology":{"off":true}},"profile":1}');
    expect(changed(odd, { presets: { "c4-basics": false } })).toBe('{"presets":[],"overrides":{"labels":{"off":true}},"profile":1}');
    expect(changed('{"presets":[],"overrides":["labels"]}', { overrides: { technology: { off: true } } })).toBe('{"presets":[],"overrides":{"technology":{"off":true}}}');
  });

  it("refuses what does not fit, in plain words, and then changes nothing", () => {
    const cases: [Record<string, unknown>, RegExp][] = [
      [{}, /Say what to change of the rules/],
      [{ presets: {}, preset: {} }, /can only have: presets, overrides\. It has "preset"/],
      [{ presets: ["c4-basics"] }, /"presets" must be an object/],
      [{ overrides: null }, /"overrides" must be an object/],
      [{ presets: { nope: true } }, /dp has no preset "nope"/],
      [{ presets: { constructor: true } }, /dp has no preset "constructor"/],
      [{ presets: { "c4-basics": null } }, /The preset "c4-basics" is on \(true\) or off \(false\)/],
      [{ overrides: { nope: { off: true } } }, /dp has no rule "nope"/],
      [{ overrides: { nope: null } }, /dp has no rule "nope"/],
      [JSON.parse('{"overrides":{"__proto__":{"off":true}}}'), /dp has no rule "__proto__"/],
      [{ overrides: { labels: true } }, /The change of "Every line says what flows" must be an object/],
      [{ overrides: { labels: { on: true } } }, /can only have: off, severity, params\. It has "on"/],
      [{ overrides: { labels: { off: "yes" } } }, /must be true, false or null/],
      [{ overrides: { labels: { severity: "fatal" } } }, /must be one of: error, warning, info/],
      [{ overrides: { labels: { params: { dependents: 5 } } } }, /has no limit named "dependents"/],
      [{ overrides: { "structure/bottleneck": { params: null } } }, /The limits of "Bottleneck candidates" must be an object/],
      [{ overrides: { "structure/bottleneck": { params: { toString: 5 } } } }, /has no limit named "toString"/],
      [{ overrides: { "structure/bottleneck": { severity: "error" } } }, /is a guess, so it stays a suggestion/],
      [{ overrides: { "connection/missing-end": { off: true } } }, /cannot be switched off\. The model is broken until this is fixed/],
      [{ overrides: { "connection/missing-end": { severity: "info" } } }, /How serious "Lines with two ends" is cannot be changed/],
      [{ overrides: { "data/check-skipped": { off: true } } }, /it is on and off with "People who can delete sensitive data"/],
      [{ overrides: { "model-errors": { off: false } } }, /is a check of the checklist only/],
      [{ overrides: { "model-errors": { severity: "info" } } }, /is a check of the checklist only/],
      ...[1, 1001, 4.5, "5", NaN, [5]].map((n): [Record<string, unknown>, RegExp] => [
        { overrides: { labels: { off: true }, "structure/bottleneck": { params: { dependents: n } } } },
        /"Others with a line to it, from" must be a whole number from 2 to 1000/,
      ]),
    ];
    for (const [change, message] of cases) {
      const sc = withRules(NEWER);
      expect(() => changeRules(sc, change), JSON.stringify(change)).toThrow(ModelError);
      expect(() => changeRules(sc, change), JSON.stringify(change)).toThrow(message);
      expect(written(sc)).toBe(NEWER);
    }
  });

  it("null is taken for a rule that has no switch: it cleans up what a hand edit left", () => {
    expect(changed('{"overrides":{"connection/missing-end":{"off":true}}}', { overrides: { "connection/missing-end": { off: null } } })).toBe(undefined);
  });
});

describe("the kinds of a limit", () => {
  const sc = withRules("null");
  const list: RuleParam = { id: "names", kind: "list", label: "Endings", hint: "", default: ["Manager"] };
  const group: RuleParam = { id: "group", kind: "tagGroup", label: "Layers", hint: "", default: "" };

  it("a tag group must exist; empty means none is chosen", () => {
    expect(cleanParam(group, "Layer", sc)).toBe("Layer");
    expect(cleanParam(group, "", sc)).toBe("");
    expect(() => cleanParam(group, "Nope", sc)).toThrow(/No tag group named "Nope"/);
    expect(() => cleanParam(group, 3, sc)).toThrow(/must be the name of a tag group/);
  });

  it("words are trimmed, an empty or a repeated one is left out, and the limits hold", () => {
    expect(cleanParam(list, [" Manager ", "", "manager", "Handler"], sc)).toEqual(["Manager", "Handler"]);
    expect(cleanParam(list, [], sc)).toEqual([]);
    expect(cleanParam(list, ["x".repeat(RULE_WORD_MAX)], sc)).toHaveLength(1);
    expect(
      cleanParam(
        list,
        Array.from({ length: RULE_WORDS_MAX }, (_, i) => `w${i}`),
        sc,
      ),
    ).toHaveLength(RULE_WORDS_MAX);
    expect(() => cleanParam(list, ["x".repeat(RULE_WORD_MAX + 1)], sc)).toThrow(/at most 60 characters/);
    expect(() => cleanParam(list, Array(RULE_WORDS_MAX + 1).fill("x"), sc)).toThrow(/at most 50 entries; this one has 51/);
    for (const bad of ["a\nb", "a\u0000b", "a\u202eb", "a\u2028b", "a\tb"]) expect(() => cleanParam(list, [bad], sc), JSON.stringify(bad)).toThrow(/is one line/);
    expect(() => cleanParam(list, "Manager", sc)).toThrow(/must be a list of words/);
    expect(() => cleanParam(list, [1], sc)).toThrow(/must be text/);
  });

  it("a limit that names a tag group follows a rename and is not chosen once the group is gone", () => {
    const params = [{ rule: "labels", param: "group" }];
    const start = '{"overrides":{"descriptions":{"params":{"group":"Layer"}},"labels":{"off":true,"params":{"group":"Layer","n":2}}}}';
    const follow = (rules: string, from: string, to: string | null) => {
      const s = withRules(rules);
      followTagGroup(s, from, to, params);
      return written(s);
    };
    expect(follow(start, "Layer", "Tier")).toBe('{"overrides":{"descriptions":{"params":{"group":"Layer"}},"labels":{"off":true,"params":{"group":"Tier","n":2}}}}');
    expect(follow(start, "Layer", null)).toBe('{"overrides":{"descriptions":{"params":{"group":"Layer"}},"labels":{"off":true,"params":{"n":2}}}}');
    expect(follow('{"overrides":{"labels":{"params":{"group":"Layer"}}}}', "Layer", null)).toBe(undefined);
    // Another group, or nothing readable: the block is not touched, not even tidied.
    for (const rules of [start, '"typing slip"', '{"presets":["c4-basics"],"overrides":{"labels":{"params":"Layer"}}}']) expect(follow(rules, "Other", "Tier"), rules).toBe(rules);
  });
});

describe("PATCH /api/rules-settings", () => {
  const PATH = "/api/rules-settings";
  const file = (dir: string) => path.join(dir, "architecture", "designperspectives.json");
  const stored = (f: string) => JSON.parse(fs.readFileSync(f, "utf-8")).rules as unknown;
  const git = (dir: string, ...args: string[]) => execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...args], { cwd: dir, stdio: "ignore" });

  it("changes the settings, which the state gives, and undo and redo take them back and forth", async () => {
    const dir = demoDir();
    const c = client(dir);
    const start = stored(file(dir));
    const was = (await ok(c.get("/api/state"))).rulesSettings;
    expect(await ok(c.req("PATCH", PATH, { overrides: { "code/unmapped": { off: true } } }))).toEqual({ ok: true });
    await ok(c.req("PATCH", PATH, { overrides: { "code/unmapped": { severity: "info" } } }));
    expect((await ok(c.get("/api/state"))).rulesSettings).toEqual({ ...was, overrides: { ...was.overrides, "code/unmapped": { off: true, severity: "info" } } });
    await ok(c.post("/api/undo"));
    expect((await ok(c.get("/api/state"))).rulesSettings.overrides["code/unmapped"]).toEqual({ off: true });
    await ok(c.post("/api/undo"));
    expect(stored(file(dir))).toEqual(start);
    await ok(c.post("/api/redo"));
    expect((await ok(c.get("/api/state"))).rulesSettings.overrides["code/unmapped"]).toEqual({ off: true });
  });

  it("refuses a body that does not fit with 422 and leaves the file", async () => {
    const dir = demoDir();
    const c = client(dir);
    const before = fs.readFileSync(file(dir), "utf-8");
    for (const body of [[], "x", null, {}, { rules: {} }, { presets: { "c4-basics": "off" } }, { overrides: { "connection/missing-end": { off: true } } }]) {
      const r = await c.req("PATCH", PATH, body);
      expect(r.status, JSON.stringify(body)).toBe(422);
      expect(typeof r.json().detail).toBe("string");
    }
    expect(fs.readFileSync(file(dir), "utf-8")).toBe(before);
  });

  it("changes a draft without the main model, and never a git version", async () => {
    const dir = demoDir();
    git(dir, "init", "-q", "-b", "main");
    git(dir, "add", "architecture");
    git(dir, "commit", "-q", "-m", "first");
    const c = client(dir);
    const main = stored(file(dir));
    const { id } = await ok(c.post("/api/drafts", { title: "Rules" }));
    const draft = c.at(`draft:${id}`);
    await ok(draft.req("PATCH", PATH, { presets: { "c4-basics": false } }));
    expect((await ok(draft.get("/api/state"))).rulesSettings.presets).not.toContain("c4-basics");
    expect((await ok(c.get("/api/state"))).rulesSettings.presets).toContain("c4-basics");
    expect(stored(file(dir))).toEqual(main);
    const old = await c.at("ref:HEAD").req("PATCH", PATH, { presets: { "c4-basics": false } });
    expect(old.status).toBe(403);
    expect((await ok(c.at("ref:HEAD").get("/api/state"))).rulesSettings.presets).toContain("c4-basics");
  });

  it("needs `edit` on main and `draft.edit` in a draft, and is refused on a read-only server", async () => {
    const dir = demoDir();
    const role = (id: string, permissions: ("open" | "edit" | "draft.create" | "draft.edit")[]) => ({ id, name: id, permissions, defaultLens: "architect", cannotSee: [] });
    saveRoles(dir, [...presetRoles(), role("editor", ["open", "edit"]), role("drafter", ["open", "draft.create", "draft.edit"])], null);
    const c = client(dir, {
      users: [
        { name: "eve", role: "editor" },
        { name: "dan", role: "drafter" },
      ],
    });
    const change = { overrides: { "code/unmapped": { off: true } } };
    const dan = await c.as("dan");
    const refused = await dan.req("PATCH", PATH, change);
    expect(refused.status).toBe(403);
    expect(refused.json().detail).toContain("`edit`");
    const { id } = await ok(dan.post("/api/drafts", { title: "Mine" }));
    await ok(dan.at(`draft:${id}`).req("PATCH", PATH, change));
    await ok((await c.as("eve")).req("PATCH", PATH, change));
    expect((await c.req("PATCH", PATH, change)).status).toBe(401);
    expect((await client(demoDir(), { readOnly: true }).req("PATCH", PATH, change)).status).toBe(403);
  });

  it("a static export has no rules page and carries none of the settings", async () => {
    const { dir } = await smallProject();
    const f = file(dir);
    const sc = parseSidecar(fs.existsSync(f) ? fs.readFileSync(f, "utf-8") : "{}");
    changeRules(sc, { overrides: { labels: { off: true } } });
    fs.writeFileSync(f, stableJson(sidecarData(sc)));
    const result = await runExport(dir);
    expect((stateOf(result.files) as { rulesSettings: unknown }).rulesSettings).toEqual({ presets: [], overrides: {} });
  });
});

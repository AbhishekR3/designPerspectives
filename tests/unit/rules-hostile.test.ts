/** Hostile and odd `rules` blocks in the sidecar (Wave 8, MOD-20): names every object has already, values of the wrong type at every level and very many entries, through the reading, the routes, `dp check`, drafts and their apply, and `dp diff`; and what a change of one rule may not lose. */

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { diffMarkdown } from "../../src/core/cliReports.js";
import { parseSidecar, sidecarData } from "../../src/core/designPerspectivesFile.js";
import { diffModels, type Snapshot } from "../../src/core/diff.js";
import { merge3 } from "../../src/core/merge.js";
import { createElement } from "../../src/core/modelEdits.js";
import { flatten } from "../../src/core/modelUnits.js";
import { initProject, Project } from "../../src/core/project.js";
import { changeRules, readRules } from "../../src/core/rules/settings.js";
import { stableJson } from "../../src/core/util.js";
import { emptyWorkspace } from "../../src/core/workspace.js";
import type { AppState, ChangeSet, FindingsResponse } from "../../src/shared/types.js";
import { gitCommit } from "./exportFixture.js";
import { check } from "./findingsFixture.js";
import { client, ok, tmpDir, type Client } from "./helpers.js";

type Json = Record<string, unknown>;
const PATH = "/api/rules-settings";
const scFile = (dir: string): string => path.join(dir, "architecture", "designperspectives.json");
const draftFile = (dir: string, id: string): string => path.join(dir, "architecture", "drafts", id, "designperspectives.json");
const hasGit = spawnSync("git", ["--version"]).status === 0;
/** What dp says of names it does not know. */
const UNKNOWN = "this version of dp does not know";

/** Put this text into a sidecar file as its rules; the rest is written as dp writes it. */
function putBlock(file: string, rules: string): void {
  const { rules: _old, ...rest } = JSON.parse(fs.readFileSync(file, "utf-8")) as Json;
  fs.writeFileSync(file, stableJson({ ...rest, rules: JSON.parse(rules) as unknown }));
}
const blockIn = (file: string): string => JSON.stringify((JSON.parse(fs.readFileSync(file, "utf-8")) as Json).rules);
/** A project with one system that has no description, and these rules. */
function project(rules: string): string {
  const dir = tmpDir();
  initProject(dir, { name: "Odd" });
  new Project(dir).edit((ws) => void createElement(ws, { kind: "softwareSystem", name: "Shop" }));
  putBlock(scFile(dir), rules);
  return dir;
}
const model = (rules: string): Snapshot => ({ workspace: emptyWorkspace("W"), sidecar: parseSidecar(`{"version":1,"rules":${rules}}`) });
const findings = async (c: Client): Promise<FindingsResponse> => ok(c.get("/api/findings"));
const newDraft = async (c: Client): Promise<string> => (await ok(c.post("/api/drafts", { title: "Odd" }))).id;

/** A block, whether "C4 basics" is on with it, and the names in it that dp does not know. */
const BLOCKS: [block: string, basics: boolean, unknown: string[]][] = [
  // The block itself.
  ["true", true, []],
  ["0", true, []],
  ["-1.5", true, []],
  ['""', true, []],
  ['"presets"', true, []],
  ["[]", true, []],
  ['[{"presets":[]}]', true, []],
  ["{}", true, []],
  ['{"presets":null,"overrides":null}', true, []],
  // The presets.
  ['{"presets":{"c4-basics":false}}', true, []],
  ['{"presets":0}', true, []],
  ['{"presets":[null,1,true,["c4-basics"],{"id":"c4-basics"}]}', false, []],
  ['{"presets":["C4-Basics"," c4-basics",""]}', false, ["C4-Basics", " c4-basics", ""]],
  ['{"presets":["__proto__","constructor","toString","hasOwnProperty","valueOf"]}', false, ["__proto__", "constructor", "toString", "hasOwnProperty", "valueOf"]],
  // The changes of rules.
  ['{"overrides":[{"descriptions":{"off":true}}]}', true, []],
  ['{"overrides":"descriptions"}', true, []],
  ['{"overrides":{"descriptions":null}}', true, []],
  ['{"overrides":{"descriptions":true}}', true, []],
  ['{"overrides":{"descriptions":[{"off":true}]}}', true, []],
  ['{"overrides":{"descriptions":{"off":1,"severity":["error"],"params":"none"}}}', true, []],
  ['{"overrides":{"descriptions":{"off":"true","severity":"ERROR","params":[1]}}}', true, []],
  ['{"overrides":{"descriptions":{"OFF":true,"toString":{"off":true},"__proto__":{"off":true}}}}', true, []],
  [
    '{"overrides":{"__proto__":{"off":true},"constructor":{"off":true},"hasOwnProperty":null,"toString":{"params":{"__proto__":{"x":1}}}}}',
    true,
    ["__proto__", "constructor", "hasOwnProperty", "toString"],
  ],
  ['{"overrides":{"1":{"off":true},"10":{},"02":7,"":{"off":false}}}', true, ["1", "10", "02", ""]],
  // The limits.
  ['{"overrides":{"structure/bottleneck":{"params":{"__proto__":2,"constructor":2,"toString":2,"dependents":[2]}}}}', true, []],
  ['{"overrides":{"structure/bottleneck":{"params":{"dependents":{"valueOf":2}}}}}', true, []],
  // What the block has beside them.
  ['{"__proto__":{"presets":[]},"constructor":{"presets":[]},"hasOwnProperty":1}', true, []],
];
const texts = BLOCKS.map(([b]) => b);

describe("a block that is odd or hostile", () => {
  it("never stops the state, the findings or dp check; what fits counts, and what dp does not know is said once in each", async () => {
    for (const [block, basics, unknown] of BLOCKS) {
      const dir = project(block);
      const before = fs.readFileSync(scFile(dir), "utf-8");
      const c = client(dir);
      const { rulesSettings } = (await ok(c.get("/api/state"))) as AppState;
      expect(rulesSettings.presets.includes("c4-basics"), block).toBe(basics);
      const answer = await findings(c);
      const printed = check(dir);
      for (const found of [answer.findings, printed.findings])
        expect(
          found.map((f) => [f.rule, f.severity]),
          block,
        ).toEqual(basics ? [["descriptions", "warning"]] : []);
      expect([printed.errors, printed.stale], block).toEqual([[], []]);
      const said = [answer.notChecked.map((n) => n.reason), printed.notChecked.map((n) => n.reason), printed.infos].map((list) => list.filter((x) => x.includes(UNKNOWN)));
      for (const one of said) {
        expect(one, block).toHaveLength(unknown.length ? 1 : 0);
        for (const name of unknown.slice(0, 3)) expect(one[0], block).toContain(`"${name}"`);
      }
      // Looking changes no byte.
      expect(fs.readFileSync(scFile(dir), "utf-8"), block).toBe(before);
    }
    expect([({} as Json).off, ({} as Json).presets, ({} as Json).x]).toEqual([undefined, undefined, undefined]);
  });

  it("is kept to the byte by an edit of something else, and by an undo of one", async () => {
    for (const block of texts) {
      const dir = project(block);
      const before = fs.readFileSync(scFile(dir), "utf-8");
      const c = client(dir);
      await ok(c.post("/api/elements", { kind: "person", name: "Ana" }));
      expect(fs.readFileSync(scFile(dir), "utf-8"), block).toBe(before);
      await ok(c.post("/api/tag-groups", { name: "Tier", values: [] }));
      expect(blockIn(scFile(dir)), block).toBe(JSON.stringify(JSON.parse(block)));
      await ok(c.patch(PATH, { overrides: { labels: { off: true } } }));
      for (let i = 0; i < 3; i++) await ok(c.post("/api/undo"));
      expect(fs.readFileSync(scFile(dir), "utf-8"), block).toBe(before);
    }
  });

  it("takes a change of one rule in a draft, and applied it is what main has", async () => {
    for (const [block, basics] of BLOCKS) {
      const dir = project(block);
      const c = client(dir);
      const id = await newDraft(c);
      const draft = c.at(`draft:${id}`, "base");
      await ok(draft.patch(PATH, { overrides: { descriptions: { off: null, severity: "error" } } }));
      expect(
        (await findings(draft)).findings.map((f) => f.severity),
        block,
      ).toEqual(basics ? ["error"] : []);
      const { settings } = (await ok(draft.get("/api/changes"))) as ChangeSet;
      expect(
        settings.map((s) => s.name),
        block,
      ).toContain('Rule "Everything has a description"');
      const want = blockIn(draftFile(dir, id));
      const preview = await ok(c.get(`/api/drafts/${id}/apply-preview`));
      expect(preview.conflicts, block).toEqual([]);
      await ok(c.post(`/api/drafts/${id}/apply`, {}));
      expect(blockIn(scFile(dir)), block).toBe(want);
      expect(check(dir).errors, block).toHaveLength(basics ? 1 : 0);
    }
  });

  it("and any other: the comparison says something when they differ and nothing when they do not, in dp diff too", () => {
    const all = [...texts, '{"presets":[]}', '{"overrides":{"descriptions":{"off":true}}}'];
    const models = all.map((b) => model(b));
    const content = all.map((b) => stableJson(JSON.parse(b)));
    for (let i = 0; i < all.length; i++)
      for (let j = 0; j < all.length; j++) {
        const cs = diffModels(models[i]!, models[j]!, "base");
        const what = `${all[i]} → ${all[j]}`;
        expect(cs.settings.length > 0, what).toBe(content[i] !== content[j]);
        const md = diffMarkdown(cs, models[i]!, models[j]!, "base", "head");
        expect(md.includes("### Settings"), what).toBe(cs.settings.length > 0);
      }
  });
});

describe("a change of the rules that a client sends", () => {
  const NAMES = ["__proto__", "constructor", "toString", "hasOwnProperty"];
  const bodies = NAMES.flatMap((n) => [
    `{"presets":{"${n}":true}}`,
    `{"overrides":{"${n}":{"off":true}}}`,
    `{"overrides":{"${n}":null}}`,
    `{"overrides":{"labels":{"off":true,"${n}":1}}}`,
    `{"overrides":{"labels":{"off":true},"structure/bottleneck":{"params":{"dependents":5,"${n}":5}}}}`,
    `{"presets":{"c4-basics":false},"${n}":{"presets":{}}}`,
  ]);
  it("with a name every object has already, for a preset, a rule, a field or a limit, is refused whole", async () => {
    const dir = project("{}");
    const c = client(dir);
    const before = fs.readFileSync(scFile(dir), "utf-8");
    for (const body of bodies) {
      const r = await c.patch(PATH, JSON.parse(body));
      expect([r.status, typeof r.json().detail], body).toEqual([422, "string"]);
    }
    expect(fs.readFileSync(scFile(dir), "utf-8")).toBe(before);
    expect(({} as Json).off).toBeUndefined();
  });
});

describe("a change of one rule or preset", () => {
  const LABELS_OFF = { overrides: { labels: { off: true } } };
  /** A part of the block that this dp cannot read, the change of something else, and the part that has to be there after it. */
  const lost: [string, string, Json, string][] = [
    ["a preset that a newer dp wrote as an object", '{"presets":["c4-basics",{"id":"structure","level":2}]}', LABELS_OFF, '{"id":"structure","level":2}'],
    ["presets that are not a list", '{"presets":{"c4-basics":{"level":2}}}', LABELS_OFF, '{"c4-basics":{"level":2}}'],
    ["changes of rules that are a list", '{"overrides":[{"rule":"technology","off":true}]}', { presets: { "c4-basics": false } }, '{"rule":"technology","off":true}'],
    ["a rule of a newer dp with nothing in it yet", '{"overrides":{"newer/rule":{}}}', LABELS_OFF, '"newer/rule"'],
  ];
  it.each(lost)("does not lose %s", (_, block, change, part) => {
    const sc = parseSidecar(`{"version":1,"rules":${block}}`);
    changeRules(sc, change);
    expect(JSON.stringify(sidecarData(sc).rules)).toContain(part);
  });
});

describe("what dp diff and the list of changes say", () => {
  // As the comment of `rulesChanges` has it: what cannot be said in words is "Other data", of its rule or of the settings.
  it("a part of the block that dp does not know changed too, beside a rule or a preset that it names", () => {
    const before = model('{"overrides":{"labels":{"off":true}},"profile":{"strict":true}}');
    for (const after of ['{"overrides":{"labels":{"severity":"error"}}}', '{"presets":[],"overrides":{"labels":{"off":true}},"profile":{"strict":false}}']) {
      const { settings } = diffModels(before, model(after), "base");
      expect(
        settings.flatMap((s) => s.fields.map((f) => f.label)),
        after,
      ).toContain("Other data");
    }
  });

  it.skipIf(!hasGit)("a rule with a name that is made to look like a row, a tag or a command of the terminal stays one plain cell", () => {
    const dir = project("{}");
    gitCommit(dir, "first", "2026-12-01T10:00:00Z");
    const name = 'x | y |\n| Added | Setting "fake" | <img src=x> \u001b[2J\u202e';
    putBlock(scFile(dir), JSON.stringify({ presets: ["c4-basics", name], overrides: { [name]: { off: true } } }));
    const tsx = path.resolve("node_modules", ".bin", "tsx");
    const dp = (...args: string[]) => spawnSync(tsx, ["src/cli.ts", ...args], { encoding: "utf-8" });
    const diff = dp("diff", dir, "--base", "HEAD");
    expect([diff.status, diff.stderr]).toEqual([0, ""]);
    expect(diff.stdout.split("\n").filter((l) => /^\| (Added|Changed|Removed) \|/.test(l))).toHaveLength(2);
    const checked = dp("check", dir);
    expect([checked.status, checked.stderr]).toEqual([0, ""]);
    expect(checked.stdout.split("\n").filter((l) => l.includes(UNKNOWN))).toHaveLength(1);
    for (const out of [diff.stdout, checked.stdout]) expect([out.includes("\u001b"), out.includes("\u202e")]).toEqual([false, false]);
    expect(diff.stdout).not.toContain("<img");
  });
});

// ------------------------------------------------------------------ very many

describe("very many changes of rules", () => {
  const N = 100_000;
  /** The block with `n` rules this dp does not know, as dp writes it. */
  const many = (n: number, name = "newer/rule"): string =>
    JSON.stringify({ overrides: Object.fromEntries(Array.from({ length: n }, (_, i) => [`${name}-${String(i).padStart(6, "0")}`, { off: true }])) });
  const timed = <T>(run: () => T): [T, number] => {
    const start = performance.now();
    const value = run();
    return [value, performance.now() - start];
  };

  it("100,000 are read, changed, checked and compared within a few seconds, on main and in a draft, and none is lost", async () => {
    const dir = project(many(N));
    const start = performance.now();
    const c = client(dir);
    const id = await newDraft(c);
    for (const [at, file] of [
      [c, scFile(dir)],
      [c.at(`draft:${id}`, "base"), draftFile(dir, id)],
    ] as const) {
      await ok(at.patch(PATH, { overrides: { labels: { off: true } } }));
      const { rulesSettings } = (await ok(at.get("/api/state"))) as AppState;
      expect(Object.keys(rulesSettings.overrides)).toHaveLength(N + 1);
      expect((await findings(at)).findings.map((f) => f.rule)).toEqual(["descriptions"]);
      expect(Object.keys(readRules(parseSidecar(fs.readFileSync(file, "utf-8"))).overrides)).toHaveLength(N + 1);
    }
    expect(((await ok(c.at(`draft:${id}`, "base").get("/api/changes"))) as ChangeSet).settings.map((s) => s.id)).toEqual(["rule:labels"]);
    expect(check(dir).infos.filter((i) => i.includes(UNKNOWN))).toHaveLength(1);
    await ok(c.post(`/api/drafts/${id}/apply`, {}));
    expect(diffModels(model("{}"), model(many(N)), "base").settings).toHaveLength(N);
    // About 5 s on the reference machine, with everything above.
    expect(performance.now() - start).toBeLessThan(15_000);
  }, 60_000);

  // The place of each new unit in the model is found in one pass (`keyOrder` in merge.ts), however many there are.
  it("that only the draft has are merged in about the time it takes to take the model apart", () => {
    const [main, draft] = [model('{"presets":[]}'), model(many(20_000))];
    const [units, apart] = timed(() => [main, main, draft].map((m) => flatten(m.workspace, m.sidecar)));
    const [merged, took] = timed(() => merge3(units[0]!, units[1]!, units[2]!));
    expect(merged.conflicts).toEqual([]);
    expect(took).toBeLessThan(10 * Math.max(apart, 5));
  });

  // More changes than one call can take as arguments.
  it("that are all others in the second version can be compared", () => {
    expect(diffModels(model(many(N, "one")), model(many(N, "two")), "base").settings).toHaveLength(2 * N);
  });
});

/** The rules settings over time (Wave 8, MOD-20): acknowledgements while a rule is switched off, made more or less serious and back; drafts and main that both change presets, rules and blocks dp cannot read; undo and redo to the byte; an older git version; a hub whose projects have different rules; and an export of a project with its own. */

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { parseSidecar, sidecarData } from "../../src/core/designPerspectivesFile.js";
import { merge3 } from "../../src/core/merge.js";
import { createElement, createRelationship } from "../../src/core/modelEdits.js";
import { flatten, unflatten, type Units } from "../../src/core/modelUnits.js";
import { initProject, Project } from "../../src/core/project.js";
import { changeRules } from "../../src/core/rules/settings.js";
import { stableJson } from "../../src/core/util.js";
import { emptyWorkspace } from "../../src/core/workspace.js";
import { readAnswers } from "../../src/export/exportReport.js";
import { checkHubFolder, copyDemoHub, createHubApp } from "../../src/server/hub.js";
import type { RulesChange } from "../../src/shared/rules.js";
import type { ChangeSet, Finding, FindingSeverity, FindingsResponse, HomeSummary } from "../../src/shared/types.js";
import { gitCommit, runExport } from "./exportFixture.js";
import { acknowledge, check, wsFile } from "./findingsFixture.js";
import { Client, client, ok, tmpDir } from "./helpers.js";

type Json = Record<string, unknown>;
const RULES_PATH = "/api/rules-settings";
const scFile = (dir: string): string => path.join(dir, "architecture", "designperspectives.json");
const hasGit = spawnSync("git", ["--version"]).status === 0;

/** One system with two containers: the three have no description, "Db" has no technology, the line between the two says "Uses" and names none, and the system has no line to anything outside it. */
function bare(): string {
  const dir = tmpDir();
  initProject(dir, { name: "Bare" });
  new Project(dir).edit((ws) => {
    createElement(ws, { kind: "softwareSystem", name: "Shop" });
    createElement(ws, { kind: "container", parentId: "shop", name: "Api", technology: "Go" });
    createElement(ws, { kind: "container", parentId: "shop", name: "Db" });
    createRelationship(ws, { sourceId: "api", destinationId: "db", description: "Uses" });
  });
  return dir;
}
/** The rules block of a sidecar file as text, with the order of its keys; "" for none. */
function blockIn(file: string): string {
  const { rules } = JSON.parse(fs.readFileSync(file, "utf-8")) as Json;
  return rules === undefined ? "" : JSON.stringify(rules);
}
/** Put a rules block into a sidecar file as a hand does ("" takes it out); the rest is written as dp writes it. */
function putBlock(file: string, rules: string): void {
  const { rules: _old, ...rest } = JSON.parse(fs.readFileSync(file, "utf-8")) as Json;
  fs.writeFileSync(file, stableJson(rules ? { ...rest, rules: JSON.parse(rules) } : rest));
}
const change = (dir: string, c: RulesChange): void => new Project(dir).edit((_ws, sc) => changeRules(sc, c));
const both = (dir: string): string => fs.readFileSync(wsFile(dir), "utf-8") + fs.readFileSync(scFile(dir), "utf-8");
const ruleOf = (list: readonly Finding[], rule: string): Finding[] => list.filter((f) => f.rule === rule);

// ------------------------------------------------------------------ acknowledgements

describe("acknowledgements of a rule", () => {
  /** The rules of this model with a finding. */
  const WITH = ["descriptions", "technology", "labels", "c4/line-technology", "c4/unconnected"] as const;
  /** The shop with every warning acknowledged; what dp says of them, and the model file. */
  function acked(): { dir: string; found: Finding[]; model: string } {
    const dir = bare();
    acknowledge(dir, check(dir).findings);
    const { findings } = check(dir);
    expect(findings.map((f) => f.rule).sort()).toEqual(["c4/line-technology", "c4/unconnected", "descriptions", "descriptions", "descriptions", "labels", "technology"]);
    expect(findings.every((f) => f.acknowledged?.reason === "Known.")).toBe(true);
    return { dir, found: findings, model: fs.readFileSync(wsFile(dir), "utf-8") };
  }

  it("a rule switched off and on, or with all its preset, has them as they were, and none is stale in between", () => {
    const { dir, found, model } = acked();
    const ways: [RulesChange, RulesChange, readonly string[]][] = [
      ...WITH.map((r): [RulesChange, RulesChange, readonly string[]] => [{ overrides: { [r]: { off: true } } }, { overrides: { [r]: { off: null } } }, [r]]),
      // On by itself, whatever the presets say.
      ...WITH.map((r): [RulesChange, RulesChange, readonly string[]] => [{ overrides: { [r]: { off: true } } }, { overrides: { [r]: { off: false } } }, [r]]),
      [{ presets: { "c4-basics": false } }, { presets: { "c4-basics": true } }, WITH],
    ];
    for (const [off, on, gone] of ways) {
      const what = JSON.stringify([off, on]);
      change(dir, off);
      const without = check(dir);
      const own = blockIn(scFile(dir)).includes('"off":false');
      expect(without.stale, what).toEqual([]);
      // Rules that an earlier round left on by themselves stay on without the preset.
      if (!own) expect(without.findings, what).toEqual(found.filter((f) => !gone.includes(f.rule)));
      change(dir, on);
      const again = check(dir);
      expect([again.findings, again.stale, again.warnings], what).toEqual([found, [], []]);
    }
    expect(fs.readFileSync(wsFile(dir), "utf-8")).toBe(model);
  });

  it("made a problem opens them again and fails the check, made less serious or as it was brings each back with its words", () => {
    const { dir, found, model } = acked();
    for (const rule of WITH) {
      const steps: FindingSeverity[] = ["error", "warning", "error", "info", "error", "warning"];
      for (const severity of steps) {
        change(dir, { overrides: { [rule]: { severity } } });
        const r = check(dir);
        const what = `${rule} as ${severity}`;
        const want = found.map((f) => {
          if (f.rule !== rule) return f;
          const { acknowledged, ...open } = f;
          return severity === "error" ? { ...open, severity } : { ...f, severity, acknowledged };
        });
        expect(r.findings, what).toEqual(want);
        expect(r.errors, what).toHaveLength(severity === "error" ? 1 : 0);
        expect([r.stale, r.modelErrors, r.warnings], what).toEqual([[], [], []]);
      }
    }
    expect(blockIn(scFile(dir))).toBe("");
    expect(fs.readFileSync(wsFile(dir), "utf-8")).toBe(model);
  });

  it("dp check exits 1 while an acknowledged rule is a problem, and 0 again after, also with --strict", () => {
    const { dir } = acked();
    const dp = (...options: string[]) => spawnSync(path.resolve("node_modules", ".bin", "tsx"), ["src/cli.ts", "check", dir, ...options], { encoding: "utf-8" });
    change(dir, { overrides: { labels: { severity: "error" } } });
    const raised = dp();
    expect([raised.status, raised.stdout]).toEqual([1, expect.stringContaining('- 1 line has no label or only "Uses": Api → Db.')]);
    change(dir, { overrides: { labels: null } });
    expect(dp("--strict").status).toBe(0);
  });

  it("the home page counts an acknowledged finding again once its rule is a problem, and not after", async () => {
    const { dir } = acked();
    const c = client(dir);
    const problems = async () => ((await ok(c.get("/api/home"))) as HomeSummary).projects[0]!.problems;
    expect(await problems()).toEqual({ errors: 0, warnings: 0 });
    await ok(c.patch(RULES_PATH, { overrides: { descriptions: { severity: "error" } } }));
    expect(await problems()).toEqual({ errors: 0, warnings: 3 });
    await ok(c.patch(RULES_PATH, { overrides: { descriptions: { severity: "warning" } } }));
    expect(await problems()).toEqual({ errors: 0, warnings: 0 });
  });

  it("one that was mended while its rule was a problem is stale, whatever the rule is then", () => {
    const { dir } = acked();
    change(dir, { overrides: { technology: { severity: "error" } } });
    new Project(dir).edit((_ws) => {
      _ws.model.softwareSystems[0]!.containers![1]!.technology = "SQL";
    });
    for (const severity of ["error", "info", "warning"] as const) {
      change(dir, { overrides: { technology: { severity } } });
      const r = check(dir);
      expect([r.errors, r.stale.map((s) => s.rule)], severity).toEqual([[], ["technology"]]);
    }
  });

  it("a draft that makes the rule a problem opens them on main when it is applied, and undo and redo take that back and forth to the byte", async () => {
    const { dir, found } = acked();
    const c = client(dir);
    const before = both(dir);
    const { id } = await ok(c.post("/api/drafts", { title: "Strict" }));
    const draft = c.at(`draft:${id}`);
    await ok(draft.patch(RULES_PATH, { overrides: { labels: { severity: "error" } } }));
    const label = async (at: Client): Promise<Finding> => ruleOf(((await ok(at.get("/api/findings"))) as FindingsResponse).findings, "labels")[0]!;
    expect((await label(draft)).acknowledged).toBeUndefined();
    expect((await label(c)).acknowledged?.reason).toBe("Known.");
    await ok(c.post(`/api/drafts/${id}/apply`, {}));
    const applied = both(dir);
    expect(applied).not.toBe(before);
    expect(check(dir).errors).toHaveLength(1);
    await ok(c.post("/api/undo"));
    expect(both(dir)).toBe(before);
    expect(check(dir).findings).toEqual(found);
    await ok(c.post("/api/redo"));
    expect(both(dir)).toBe(applied);
  });
});

// ------------------------------------------------------------------ both sides

/** Blocks exactly as dp writes them, and what each says: a preset that is on (true) or off, and a rule with its change. */
const TIDY: [string, Record<string, unknown>][] = [
  ["", {}],
  ['{"presets":[]}', { "c4-basics": false }],
  ['{"presets":["from-newer"]}', { "c4-basics": false, "from-newer": true }],
  ['{"presets":["c4-basics","from-newer"]}', { "from-newer": true }],
  ['{"presets":["c4-basics","__proto__"]}', { "__proto__ (preset)": true }],
  ['{"overrides":{"labels":{"off":true}}}', { labels: { off: true } }],
  ['{"overrides":{"labels":{"severity":"error"}}}', { labels: { severity: "error" } }],
  ['{"overrides":{"labels":{"off":true},"technology":{"severity":"error"}}}', { labels: { off: true }, technology: { severity: "error" } }],
  ['{"presets":[],"overrides":{"technology":{"off":false}}}', { "c4-basics": false, technology: { off: false } }],
  ['{"overrides":{"newer/rule":{"severity":"critical","since":2}}}', { "newer/rule": { severity: "critical", since: 2 } }],
  ['{"overrides":{"__proto__":{"off":true},"structure/bottleneck":{"params":{"dependents":6}}}}', { "__proto__ (rule)": { off: true }, "structure/bottleneck": { params: { dependents: 6 } } }],
];
/** Blocks dp would write otherwise, or that hold a part it does not know or cannot read: each counts as one value. */
const WHOLE = [
  "7",
  "[]",
  '{"presets":["c4-basics"]}',
  '{"presets":"c4-basics"}',
  '{"presets":[{"id":"from-newer"}]}',
  '{"presets":[],"profile":{"level":1}}',
  '{"overrides":{"labels":"off"}}',
  '{"overrides":{"technology":{"off":true},"labels":{"off":true}}}',
  '{"overrides":["labels"]}',
];
const saysOf = new Map(TIDY);

/** Any JSON with its keys in order, to compare what two blocks hold. */
function same(v: unknown): string {
  return JSON.stringify(v, (_k, x: unknown) => (x !== null && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) : x));
}
/** What to expect of one thing that three versions have: the side that changed it wins; `clash` when both did, differently. */
function pick<T>(base: T, ours: T, theirs: T): { value: T } | "clash" {
  const [b, o, t] = [same(base), same(ours), same(theirs)];
  if (o === t || t === b) return { value: ours };
  return o === b ? { value: theirs } : "clash";
}
/** A merge of blocks as settled, worked out here: thing by thing when all three are as dp writes them, else as one value. */
function settled(base: string, ours: string, theirs: string): { clashes: number; says?: unknown; block?: string } {
  const [b, o, t] = [saysOf.get(base), saysOf.get(ours), saysOf.get(theirs)];
  if (!b || !o || !t) {
    const p = pick(base, ours, theirs);
    return p === "clash" ? { clashes: 1 } : { clashes: 0, block: p.value };
  }
  const things = [...new Set([b, o, t].flatMap((x) => Object.keys(x)))].map((k) => [k, pick(b[k], o[k], t[k])] as const);
  const clashes = things.filter(([, p]) => p === "clash").length;
  if (clashes) return { clashes };
  return { clashes, says: Object.fromEntries(things.flatMap(([k, p]) => (p !== "clash" && p.value !== undefined ? [[k, p.value]] : []))) };
}
/** What a block as dp writes it says, in the form of TIDY. */
function saysNow(block: string): unknown {
  const { presets = ["c4-basics"], overrides = {} } = (block ? JSON.parse(block) : {}) as { presets?: string[]; overrides?: Json };
  const out: [string, unknown][] = presets.filter((p) => p !== "c4-basics").map((p) => [p === "__proto__" ? "__proto__ (preset)" : p, true]);
  if (!presets.includes("c4-basics")) out.push(["c4-basics", false]);
  for (const [id, v] of Object.entries(overrides)) out.push([id === "__proto__" ? "__proto__ (rule)" : id, v]);
  return Object.fromEntries(out);
}

function unitsOf(block: string): Units {
  return flatten(emptyWorkspace("W"), parseSidecar(`{"version":1${block ? `,"rules":${block}` : ""}}`));
}
function blockOf(units: Units): string {
  const { rules } = sidecarData(unflatten(units).sc);
  return rules === undefined ? "" : JSON.stringify(rules);
}

describe("main and a draft that both changed the rules", () => {
  it("every combination of presets, rules and blocks dP cannot read: each change is kept, or there is a conflict, whichever side is main", () => {
    const all = [...saysOf.keys(), ...WHOLE];
    const units = new Map(all.map((b) => [b, unitsOf(b)]));
    let [kept, conflicts] = [0, 0];
    for (const base of all)
      for (const ours of all)
        for (const theirs of all) {
          const what = `base ${base || "none"} | main ${ours || "none"} | draft ${theirs || "none"}`;
          const want = settled(base, ours, theirs);
          const r = merge3(units.get(base)!, units.get(ours)!, units.get(theirs)!);
          expect(r.conflicts.length, what).toBe(want.clashes);
          if (want.clashes) {
            conflicts++;
            continue;
          }
          kept++;
          const block = blockOf(r.units);
          if (want.block !== undefined) expect(same(block ? JSON.parse(block) : null), what).toBe(same(want.block ? JSON.parse(want.block) : null));
          else expect(same(saysNow(block)), what).toBe(same(want.says));
        }
    expect(kept).toBeGreaterThan(1000);
    expect(conflicts).toBeGreaterThan(1000);
  });

  /** Main's block, then what main and the draft made of it, and what an apply gives: the block, or the labels of the conflicts. */
  const cases: [string, string, string, string | string[]][] = [
    ["", '{"presets":[]}', '{"overrides":{"labels":{"off":true}}}', '{"presets":[],"overrides":{"labels":{"off":true}}}'],
    ['{"presets":[]}', "", '{"presets":["from-newer"]}', '{"presets":["c4-basics","from-newer"]}'],
    ['{"overrides":{"labels":{"off":true},"technology":{"off":true}}}', '{"overrides":{"technology":{"off":true}}}', '{"overrides":{"labels":{"off":true}}}', ""],
    ["7", "7", '{"overrides":{"labels":{"off":true}}}', '{"overrides":{"labels":{"off":true}}}'],
    ["", '{"overrides":{"labels":"off"}}', "", '{"overrides":{"labels":"off"}}'],
    ['{"overrides":{"labels":{"off":true}}}', '{"overrides":{"labels":{"off":false}}}', "", ['Rule "Every line says what flows"']],
    ["", '{"overrides":{"newer/rule":{"off":true}}}', '{"overrides":{"newer/rule":{"off":false}}}', ['Rule "newer/rule"']],
    ["", '{"presets":[],"profile":1}', '{"overrides":{"labels":{"off":true}}}', ["Rules and presets"]],
  ];
  it.each(cases)("applied: main %s became %s, the draft has %s", async (base, ours, theirs, want) => {
    const dir = bare();
    putBlock(scFile(dir), base);
    const c = client(dir);
    const { id } = await ok(c.post("/api/drafts", { title: "Mine" }));
    const draft = path.join(dir, "architecture", "drafts", id, "designperspectives.json");
    putBlock(scFile(dir), ours);
    putBlock(draft, theirs);
    const [main, mine] = [both(dir), fs.readFileSync(draft, "utf-8")];
    const preview = await ok(c.get(`/api/drafts/${id}/apply-preview`));
    const applied = await c.post(`/api/drafts/${id}/apply`, {});
    if (typeof want === "string") {
      expect(preview.conflicts).toEqual([]);
      expect(applied.status, applied.text).toBe(200);
      expect(blockIn(scFile(dir))).toBe(want);
      await ok(c.post("/api/undo"));
      expect(both(dir)).toBe(main);
      return;
    }
    expect(preview.conflicts.map((x: { label: string }) => x.label)).toEqual(want);
    expect(applied.status).toBe(409);
    expect(applied.json().conflicts.map((x: { label: string }) => x.label)).toEqual(want);
    // Refused: neither side lost a byte.
    expect([both(dir), fs.readFileSync(draft, "utf-8")]).toEqual([main, mine]);
  });

  it("an acknowledgement on main and a rule changed in the draft meet without a conflict, and one made in the draft comes along", async () => {
    const dir = bare();
    const c = client(dir);
    const { id } = await ok(c.post("/api/drafts", { title: "Mine" }));
    const draft = c.at(`draft:${id}`);
    const say = async (at: Client, rule: string): Promise<void> => {
      const { findings } = (await ok(at.get("/api/findings"))) as FindingsResponse;
      await ok(at.post("/api/findings/acknowledge", { finding: ruleOf(findings, rule)[0]!.id, reason: "Fine." }));
    };
    await say(c, "labels");
    await say(draft, "technology");
    await ok(draft.patch(RULES_PATH, { overrides: { labels: { off: true }, "c4/line-technology": { severity: "info" } } }));
    await ok(c.post(`/api/drafts/${id}/apply`, {}));
    const r = check(dir);
    expect(ruleOf(r.findings, "labels")).toEqual([]);
    expect(ruleOf(r.findings, "technology")[0]!.acknowledged?.reason).toBe("Fine.");
    expect(ruleOf(r.findings, "c4/line-technology")[0]!.severity).toBe("info");
    change(dir, { overrides: { labels: null } });
    expect(ruleOf(check(dir).findings, "labels")[0]!.acknowledged?.reason).toBe("Fine.");
  });
});

// ------------------------------------------------------------------ undo

describe("undo and redo", () => {
  const blocks = ["", ...TIDY.slice(1).map(([b]) => b), ...WHOLE];
  it("of a change of the rules give back the exact bytes, whatever the block was, on main and in a draft", async () => {
    for (const block of blocks) {
      const dir = bare();
      putBlock(scFile(dir), block);
      const c = client(dir);
      const { id } = await ok(c.post("/api/drafts", { title: "Mine" }));
      for (const [at, file] of [
        [c, scFile(dir)],
        [c.at(`draft:${id}`), path.join(dir, "architecture", "drafts", id, "designperspectives.json")],
      ] as const) {
        const states = [fs.readFileSync(file, "utf-8")];
        for (const body of [{ presets: { "c4-basics": false } }, { overrides: { labels: { severity: "info" } } }, { presets: { "c4-basics": true }, overrides: { labels: null } }]) {
          await ok(at.patch(RULES_PATH, body));
          states.push(fs.readFileSync(file, "utf-8"));
        }
        for (const want of [...states].reverse().slice(1)) {
          await ok(at.post("/api/undo"));
          expect(fs.readFileSync(file, "utf-8"), block).toBe(want);
        }
        for (const want of states.slice(1)) {
          await ok(at.post("/api/redo"));
          expect(fs.readFileSync(file, "utf-8"), block).toBe(want);
        }
      }
    }
  });
});

// ------------------------------------------------------------------ versions

describe.skipIf(!hasGit)("an older git version", () => {
  it("is checked by the rules it had, and the comparison says what changed of them since, whatever form each version has them in", async () => {
    const dir = bare();
    putBlock(scFile(dir), '{"presets":["c4-basics"],"overrides":{"labels":{"severity":"error"},"descriptions":{"off":true}}}');
    gitCommit(dir, "first", "2026-12-01T10:00:00Z");
    putBlock(scFile(dir), '{"overrides":{"labels":{"off":true},"newer/rule":{"off":true}}}');
    const c = client(dir);
    const old = (await ok(c.at("ref:HEAD").get("/api/findings"))) as FindingsResponse;
    const now = (await ok(c.get("/api/findings"))) as FindingsResponse;
    expect(old.findings.map((f) => [f.rule, f.severity])).toEqual([
      ["labels", "error"],
      ["c4/line-technology", "warning"],
      ["technology", "warning"],
      ["c4/unconnected", "warning"],
    ]);
    expect([...new Set(now.findings.map((f) => f.rule))].sort()).toEqual(["c4/line-technology", "c4/unconnected", "descriptions", "technology"]);
    expect([old, now].map((r) => r.notChecked.filter((n) => n.reason.includes('"newer/rule"')).length)).toEqual([0, 1]);

    const { settings } = (await ok(c.at("main", "ref:HEAD").get("/api/changes"))) as ChangeSet;
    expect(settings.map((s) => [s.name, ...s.fields.map((f) => `${f.label}: ${String(f.before)} → ${String(f.after)}`)])).toEqual([
      ['Rule "Everything has a description"', "On or off: Off → On"],
      ['Rule "Every line says what flows"', "On or off: On → Off", "How serious: Problem → Warning"],
      ['Rule "newer/rule"', "On or off: The default → Off"],
    ]);
  });

  it("without a block of rules has the default, also when the files on disk have one dP cannot read", async () => {
    const dir = bare();
    gitCommit(dir, "first", "2026-12-01T10:00:00Z");
    putBlock(scFile(dir), '{"presets":[],"overrides":"none"}');
    const c = client(dir);
    expect(ruleOf(((await ok(c.at("ref:HEAD").get("/api/findings"))) as FindingsResponse).findings, "descriptions")).toHaveLength(3);
    expect(((await ok(c.get("/api/findings"))) as FindingsResponse).findings).toEqual([]);
  });
});

describe("a hub", () => {
  it("checks each project by its own rules: one switched off, one made a problem, one with a name dP does not know", async () => {
    const hub = tmpDir();
    copyDemoHub(hub);
    const roots = { onboarding: path.join(hub, "onboarding"), payments: path.join(hub, "payments"), catalog: path.join(hub, "catalog") };
    for (const root of Object.values(roots)) new Project(root).edit((ws) => void createElement(ws, { kind: "softwareSystem", name: "Bare One" }));
    const plain = checkHubFolder(hub);
    const c = new Client("", {}, createHubApp(hub).app);
    const on = (id: string) => new Client("", {}, c.app, { "X-DP-Project": id });
    await ok(on("onboarding").patch(RULES_PATH, { presets: { "c4-basics": false } }));
    await ok(on("payments").patch(RULES_PATH, { overrides: { descriptions: { severity: "error" } } }));
    putBlock(scFile(roots.catalog), '{"presets":["c4-basics","from-newer"]}');

    const r = checkHubFolder(hub);
    const bareOnes = (list: string[]) => list.filter((l) => l.includes("Bare One") && l.includes("no description")).map((l) => l.slice(1, l.indexOf("]")));
    expect([bareOnes(plain.errors), bareOnes(plain.warnings).sort()]).toEqual([[], ["catalog", "onboarding", "payments"]]);
    expect([bareOnes(r.errors), bareOnes(r.warnings)]).toEqual([["payments"], ["catalog"]]);
    expect(r.infos.filter((i) => i.includes('"from-newer"'))).toEqual([expect.stringMatching(/^\[catalog\] /)]);
    expect(Object.entries(r.notCheckedByProject).flatMap(([id, list]) => (list.some((n) => n.reason.includes('"from-newer"')) ? [id] : []))).toEqual(["catalog"]);

    // The routes and the home page say the same of each project: an empty field counts only where a team made it a problem. A box with no line
    // counts where the preset is on, and never in the catalog.
    const { projects } = (await ok(c.get("/api/home"))) as HomeSummary;
    for (const id of Object.keys(roots) as (keyof typeof roots)[]) {
      const { findings } = (await ok(on(id).get("/api/findings"))) as FindingsResponse;
      expect(
        ruleOf(findings, "descriptions").map((f) => f.severity),
        id,
      ).toEqual({ onboarding: [], payments: ["error"], catalog: ["warning"] }[id]);
      expect(ruleOf(findings, "c4/unconnected"), id).toHaveLength(id === "payments" ? 1 : 0);
      expect(projects.find((p) => p.id === id)!.problems, id).toEqual({ errors: 0, warnings: id === "payments" ? 2 : 0 });
    }
  });
});

describe("an export", () => {
  it("has the findings the project's own rules give, and not those of a rule it switched off", async () => {
    const dir = bare();
    acknowledge(dir, ruleOf(check(dir).findings, "labels"));
    putBlock(scFile(dir), '{"presets":["c4-basics","__proto__"],"overrides":{"__proto__":{"off":true},"labels":{"severity":"error"},"technology":{"off":true}}}');
    const { files } = await runExport(dir);
    const { findings, notChecked } = readAnswers(files).answers.get("/findings") as FindingsResponse;
    const live = (await ok(client(dir).get("/api/findings"))) as FindingsResponse;
    expect(findings).toEqual(live.findings);
    // The label was acknowledged, and is open because its rule is a problem here.
    expect(findings.map((f) => `${f.rule}: ${f.severity}${f.acknowledged ? ", acknowledged" : ""}`).sort()).toEqual([
      "c4/line-technology: warning",
      "c4/unconnected: warning",
      ...Array<string>(3).fill("descriptions: warning"),
      "labels: error",
    ]);
    expect(notChecked.filter((n) => n.reason.includes('"__proto__"'))).toHaveLength(1);
  });
});

/** Which rules run and how serious they are (Wave 8, MOD-20): switched off, made a problem or a suggestion, a limit, names dp does not know, the presets of one `dp check`, the checklist's rules as findings, the first findings of each rule in an answer, and one producer for every rule. */

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { findingId } from "../../src/core/ackData.js";
import { projectErrors } from "../../src/core/cliReports.js";
import { computeFindings, ownChecks, type FindingsInput } from "../../src/core/findingChecks.js";
import { finish, runChecks, statesOf, type Check, type FindingsRun } from "../../src/core/findings.js";
import { createElement, createRelationship } from "../../src/core/modelEdits.js";
import { initProject, Project } from "../../src/core/project.js";
import { MAX_IDS } from "../../src/core/rules/checklist.js";
import { ruleContext } from "../../src/core/rules/context.js";
import { ruleChecks } from "../../src/core/rules/index.js";
import { changeRules } from "../../src/core/rules/settings.js";
import { readAnswers } from "../../src/export/exportReport.js";
import { canSwitch, DEFAULT_RULES, RULE_IDS, ruleDef, type RuleId, type RulesChange, type RulesSettings } from "../../src/shared/rules.js";
import { FINDINGS_PER_RULE, type Finding, type FindingsResponse } from "../../src/shared/types.js";
import { acknowledge, acknowledgedShop, brokenShop, byHand, check, inputOf } from "./findingsFixture.js";
import { runExport } from "./exportFixture.js";
import { client, ok, tmpDir, type Client } from "./helpers.js";

/** Change the project's rules as the Rules page does. */
const rules = (dir: string, change: RulesChange): void => new Project(dir).edit((_ws, sc) => changeRules(sc, change));
const settings = (overrides: RulesSettings["overrides"], presets = DEFAULT_RULES.presets): RulesSettings => ({ presets: [...presets], overrides });
const findingsOf = (run: FindingsRun): Finding[] => run.items.map((i) => i.finding);
const byRule = (list: readonly Finding[], rule: string): Finding[] => list.filter((f) => f.rule === rule);
const get = (c: Client): Promise<FindingsResponse> => ok(c.get("/api/findings"));
const sidecar = (dir: string): string => path.join(dir, "architecture", "designperspectives.json");

/** The files of the code import of the project in `dir`, as a request for its main model has them. */
const reviewOf = (dir: string): FindingsInput["review"] => ({ root: dir, modelDir: path.join(dir, "architecture"), draftIds: [] });

/** A new project where nothing is filled in: one system with `n` containers. */
function bare(n: number, prefix = "Box"): string {
  const dir = tmpDir();
  initProject(dir, { name: "Bare" });
  new Project(dir).edit((ws) => {
    createElement(ws, { kind: "softwareSystem", name: "Shop", description: "Sells things." });
    for (let i = 1; i <= n; i++) createElement(ws, { kind: "container", parentId: "shop", name: `${prefix} ${i}`, technology: "Node.js" });
  });
  return dir;
}

describe("every rule", () => {
  it("is checked by exactly one check, or by the checklist alone, and a check answers for no other", () => {
    const dir = brokenShop();
    const input = inputOf(dir, { rules: settings(Object.fromEntries(RULE_IDS.filter(canSwitch).map((r) => [r, { off: false }]))), review: reviewOf(dir), live: [] });
    const { workspace, index, decisions, tagGroups } = input;
    const ctx = ruleContext({ workspace, index, decisions, tagGroups, review: input.review!, state: statesOf(input.rules) });
    const checks = [...ownChecks(input, ctx, []), ...ruleChecks(ctx)];
    expect(checks.flatMap((c) => [...c.rules]).sort()).toEqual(RULE_IDS.filter((r) => !ruleDef(r).checklistOnly).sort());
    for (const c of checks) {
      const r = c.run();
      expect([...r.rules].sort()).toEqual([...c.rules].sort());
      for (const k of [...r.found, ...(r.skipped ?? [])]) expect(c.rules).toContain(k.rule);
      for (const n of r.notRun ?? []) for (const rule of n.rules) expect(c.rules).toContain(rule);
    }
  });

  it("is not checked when it is off, and neither is a check whose rules are all off", () => {
    const ran: string[] = [];
    const make = (name: string, ...of: RuleId[]): Check => ({
      rules: of,
      run: () => {
        ran.push(name);
        return { rules: of, found: [] };
      },
    });
    const state = statesOf(settings({ "code/path-hidden": { off: true }, "code/path-missing": { off: true } }));
    runChecks([make("both off", "code/path-hidden", "code/path-missing"), make("one off", "code/path-hidden", "code/unmapped"), make("not switched on", "people")], state);
    expect(ran).toEqual(["one off"]);
  });
});

describe("a rule that is switched off", () => {
  it("has no finding, line or acknowledgement in the count; the others keep their IDs and lines", () => {
    const dir = brokenShop();
    const before = check(dir);
    rules(dir, { overrides: { "code/path-missing": { off: true } } });
    const after = check(dir);
    expect(after.findings).toEqual(before.findings.filter((f) => f.rule !== "code/path-missing"));
    expect(after.warnings).toEqual(before.warnings.filter((w) => !/^("API"|Relationship "API → Cards") points to "src\/(none|link)"/.test(w)));
    expect(after.warnings).toHaveLength(before.warnings.length - 2);
    expect(after).toMatchObject({ notChecked: [], stale: [] });
  });

  it("makes no acknowledgement stale, also when its finding is gone, and what was acknowledged counts again once it is on", () => {
    const dir = acknowledgedShop();
    const { findings } = check(dir);
    rules(dir, { overrides: { "code/path-hidden": { off: true }, "data/not-listed": { off: true } } });
    const off = check(dir);
    expect(off.stale).toEqual([]);
    expect(off.acknowledged).toBe(findings.length - 2);
    rules(dir, { overrides: { "code/path-hidden": null, "data/not-listed": null } });
    expect(check(dir)).toMatchObject({ acknowledged: findings.length, warnings: [], stale: [] });

    // Mended while it is off: nobody looks, so nobody can say that the acknowledgement is stale.
    rules(dir, { overrides: { "data/not-listed": { off: true } } });
    byHand(dir, (_, idx) => delete idx.rel("api--cards").properties!["dp.data.access"]);
    expect(check(dir).stale.map((s) => s.rule)).not.toContain("data/not-listed");
    rules(dir, { overrides: { "data/not-listed": null } });
    expect(check(dir).stale.map((s) => s.rule)).toContain("data/not-listed");
  });

  it("says nothing about what it could not look at", () => {
    const dir = brokenShop();
    const problem = { problem: "There is no code here." };
    const all = computeFindings(inputOf(dir, { code: problem }));
    expect(all.notChecked.flatMap((n) => n.rules)).toContain("code/unmapped");
    const off = computeFindings(inputOf(dir, { code: problem, rules: settings({ "code/unmapped": { off: true } }) }));
    expect(off.notChecked.flatMap((n) => n.rules)).not.toContain("code/unmapped");
    expect(off.notChecked.flatMap((n) => n.rules)).toHaveLength(all.notChecked.flatMap((n) => n.rules).length - 1);
  });

  it("takes the note about a check that was skipped with it (data/check-skipped follows data/sensitive-delete)", () => {
    const dir = brokenShop();
    const { workspace, index } = inputOf(dir);
    const skipped = { rules: ["data/sensitive-delete", "data/check-skipped"] as const, found: [], skipped: [{ rule: "data/check-skipped" as const, target: { type: "project" as const }, facts: [] }] };
    const run = (s: RulesSettings) => finish([{ ...skipped, notRun: [{ rules: skipped.rules, reason: "Too large." }] }], { workspace, index, settings: s }).notChecked;
    expect(run(DEFAULT_RULES)).toHaveLength(1);
    expect(run(settings({ "data/sensitive-delete": { off: true } }))).toEqual([]);
  });

  it("is off in the draft that switched it off, and still on in the main model", async () => {
    const c = client(bare(1));
    const { id } = await ok(c.post("/api/drafts", { title: "Plan" }));
    const draft = c.at(`draft:${id}`);
    await ok(draft.patch("/api/rules-settings", { overrides: { descriptions: { off: true } } }));
    expect(byRule((await get(draft)).findings, "descriptions")).toEqual([]);
    expect(byRule((await get(c)).findings, "descriptions")).toHaveLength(1);
  });
});

describe("how serious a rule is", () => {
  it("a rule made a problem has the same IDs, prints an error line, and is no problem of the model", () => {
    const dir = brokenShop();
    const before = check(dir);
    rules(dir, { overrides: { "data/nobody-creates": { severity: "error" } } });
    const after = check(dir);
    expect(after.findings.map((f) => f.id)).toEqual(before.findings.map((f) => f.id));
    expect(byRule(after.findings, "data/nobody-creates")).toMatchObject([{ severity: "error" }]);
    expect(after.errors).toEqual([expect.stringMatching(/^Nobody creates "audit log" of Cards/)]);
    expect(after.modelErrors).toEqual([]);
    expect(after.warnings).toEqual(before.warnings.filter((w) => !w.startsWith("Nobody creates")));
    // Marking a level of the code import final asks for these only.
    expect(projectErrors(new Project(dir))).toEqual([]);
  });

  it("a problem cannot be acknowledged, and what was acknowledged before does not silence it, nor is it stale", async () => {
    const dir = acknowledgedShop();
    rules(dir, { overrides: { "data/nobody-creates": { severity: "error" } } });
    const r = check(dir);
    const [f] = byRule(r.findings, "data/nobody-creates");
    expect(f!.acknowledged).toBeUndefined();
    expect(r.errors).toHaveLength(1);
    expect(r.stale).toEqual([]);
    const refused = await client(dir).post("/api/findings/acknowledge", { finding: f!.id, reason: "Known." });
    expect([refused.status, refused.text]).toEqual([422, expect.stringContaining("cannot be acknowledged")]);
  });

  it("a rule made a suggestion prints a note, and a guess stays a suggestion whatever the file says", () => {
    const dir = brokenShop();
    const before = check(dir);
    rules(dir, { overrides: { "data/nobody-creates": { severity: "info" } } });
    const r = check(dir);
    expect(r.infos).toEqual([expect.stringMatching(/^Less serious in this project/), ...before.infos, expect.stringMatching(/^Nobody creates "audit log"/)]);
    expect(r.warnings.some((w) => w.startsWith("Nobody creates"))).toBe(false);
    const run = computeFindings(inputOf(dependents(4), { rules: settings({ "structure/bottleneck": { severity: "error" } }) }));
    expect(byRule(findingsOf(run), "structure/bottleneck")).toMatchObject([{ severity: "info" }]);
  });
});

/** A project where `n` containers have a line to one more. */
function dependents(n: number): string {
  const dir = bare(n);
  new Project(dir).edit((ws) => {
    createElement(ws, { kind: "container", parentId: "shop", name: "Hub", technology: "Node.js" });
    for (let i = 1; i <= n; i++) createRelationship(ws, { sourceId: `box-${i}`, destinationId: "hub", description: "Calls", technology: "HTTPS" });
  });
  return dir;
}

describe("the limit of a rule", () => {
  it("how many lines make a bottleneck candidate, in the finding's words too; a value that does not fit is dP's own", () => {
    const dir = dependents(3);
    // `as number`: what a file holds may be anything, and the reading of the settings has to take it.
    const found = (limit?: unknown): Finding[] => {
      const own = settings(limit === undefined ? {} : { "structure/bottleneck": { params: { dependents: limit as number } } });
      return byRule(findingsOf(computeFindings(inputOf(dir, { rules: own }))), "structure/bottleneck");
    };
    expect(found()).toEqual([]);
    const [f] = found(3);
    expect(f!.target).toEqual({ type: "element", id: "hub" });
    expect(f!.detail).toContain("dP suggests a container or software system that 3 or more other containers and software systems have a line to");
    expect(f!.evidence.at(-1)).toEqual({ fact: "The rule: 3 or more with a line to it" });
    expect(found(4)).toEqual([]);
    for (const wrong of [1, 2.5, "3", null]) expect(found(wrong), String(wrong)).toEqual([]);
  });
});

describe("names this version of dP does not know", () => {
  it("are one entry of what was not checked, and change nothing else", () => {
    const dir = brokenShop();
    const plain = computeFindings(inputOf(dir));
    const run = computeFindings(inputOf(dir, { rules: settings({ "newer/rule": { off: true }, "another/one": {} }, [...DEFAULT_RULES.presets, "from-newer"]) }));
    expect(run.items.map((i) => i.finding)).toEqual(plain.items.map((i) => i.finding));
    expect(run.notChecked).toEqual([
      ...plain.notChecked,
      {
        rules: ["newer/rule", "another/one"],
        reason:
          'The rules of this project name "from-newer", "newer/rule", "another/one", which this version of dP does not know, so they do nothing here. A newer dP wrote them, or they have typing slips.',
      },
    ]);
  });

  it("one is told in the words for one, and of many the first five and how many more", () => {
    const dir = brokenShop();
    const reason = (ids: string[]): string => computeFindings(inputOf(dir, { rules: settings(Object.fromEntries(ids.map((id) => [id, {}]))) })).notChecked.at(-1)!.reason;
    expect(reason(["x/a"])).toBe('The rules of this project name "x/a", which this version of dP does not know, so it does nothing here. A newer dP wrote it, or it has a typing slip.');
    expect(reason(["x/a", "x/b", "x/c", "x/d", "x/e", "x/f", "x/g"])).toContain('"x/d", "x/e" and 2 more, which');
  });
});

describe("names this version of dP does not know, in dp check", () => {
  it("are a note, which never fails the check, and none is there without them", () => {
    const dir = bare(1);
    const before = check(dir);
    const file = JSON.parse(fs.readFileSync(sidecar(dir), "utf-8")) as object;
    fs.writeFileSync(sidecar(dir), JSON.stringify({ ...file, rules: { presets: ["c4-basic"] } }));
    const after = check(dir);
    expect(after.infos).toEqual([
      'The rules of this project name "c4-basic", which this version of dP does not know, so it does nothing here. A newer dP wrote it, or it has a typing slip.',
      // The preset it was meant to be is off, which is said too.
      'Switched off in this project: "C4 basics".',
      ...before.infos,
    ]);
    expect(before.warnings).toHaveLength(1);
    expect(after.warnings).toEqual([]);
    expect(after.errors).toEqual([]);
  });
});

describe("what a project switched off or made less serious", () => {
  it("is a note of dp check, so a check with less in it never looks like a clean one", () => {
    const dir = bare(1);
    const notes = (opts?: Parameters<typeof check>[1]) => check(dir, opts).infos.filter((i) => i.includes("in this project"));
    expect(notes()).toEqual([]);
    rules(dir, { overrides: { "code/unmapped": { off: true }, labels: { severity: "info" }, "data/not-listed": { severity: "error" } } });
    expect(notes()).toEqual(['Switched off in this project: "' + ruleDef("code/unmapped").title + '".', "Less serious in this project than dP's own setting: \"" + ruleDef("labels").title + '".']);
    // A preset that is on by default counts too, but not in a check that runs it all the same.
    rules(dir, { presets: { "c4-basics": false }, overrides: { "code/unmapped": null } });
    expect(notes()).toEqual(['Switched off in this project: "C4 basics".']);
    expect(notes({ presets: ["c4-basics"] })).toEqual(["Less serious in this project than dP's own setting: \"" + ruleDef("labels").title + '".']);
  });
});

describe("the home page", () => {
  it("looks again when the files of the code import change, which some rules read", async () => {
    const dir = bare(1);
    rules(dir, { overrides: { scan: { off: false }, descriptions: { off: true } } });
    const c = client(dir);
    const count = async (): Promise<number> => (await ok(c.get("/api/home"))).projects[0].problems.warnings;
    expect(await count()).toBe(1);
    await ok(c.post("/api/import/scan"));
    expect(await count()).toBe(0);
  });

  it("looks again when an item of an import draft is reviewed", async () => {
    const dir = bare(1);
    rules(dir, { overrides: { review: { off: false }, descriptions: { off: true } } });
    const c = client(dir);
    const { id } = await ok(c.post("/api/drafts", { title: "From the code" }));
    const file = path.join(dir, "architecture", "import", "reviews", `${id}.json`);
    const review = (decision: string): void => {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, JSON.stringify({ schemaVersion: 1, items: { "object:a": { kind: "object", name: "A", pointer: "/objects/0", level: "unverified", checks: [], decision } } }));
    };
    review("pending");
    const count = async (): Promise<number> => (await ok(c.get("/api/home"))).projects[0].problems.warnings;
    expect(await count()).toBe(1);
    review("accepted");
    expect(await count()).toBe(0);
  });
});

describe("a static export", () => {
  it("does not say that there is no decision, since it can have left them out, and holds no rules settings", async () => {
    const dir = bare(1);
    rules(dir, { overrides: { decisions: { off: false } } });
    const live = await ok(client(dir).get("/api/findings"));
    expect(live.findings.map((f: { rule: string }) => f.rule)).toContain("decisions");
    const exported = await ok(client(dir, { readOnly: true, noCode: true }).get("/api/findings"));
    expect(exported.findings.map((f: { rule: string }) => f.rule)).not.toContain("decisions");
    expect(exported.notChecked.find((n: { rules: string[] }) => n.rules.includes("decisions")).reason).toMatch(/holds no decisions/);
  });
});

describe("the presets of one dp check", () => {
  it("run besides the project's own, for that check only, and leave a rule off that the team switched off", () => {
    const dir = bare(2);
    rules(dir, { presets: { "c4-basics": false } });
    const stored = fs.readFileSync(sidecar(dir), "utf-8");
    expect(check(dir).warnings).toEqual([]);
    expect(check(dir, { presets: ["c4-basics"] }).warnings).toEqual(["2 elements have no description: Box 1, Box 2."]);
    expect(fs.readFileSync(sidecar(dir), "utf-8")).toBe(stored);
    rules(dir, { overrides: { descriptions: { off: true } } });
    expect(check(dir, { presets: ["c4-basics"] }).warnings).toEqual([]);
  });

  it("`leaveOut` takes rules out of one check, as if they were off", () => {
    const dir = bare(2);
    acknowledge(dir, byRule(check(dir).findings, "descriptions").slice(0, 1));
    expect(check(dir, { leaveOut: ["descriptions"] })).toMatchObject({ warnings: [], findings: [], stale: [], acknowledged: 0 });
    expect(check(dir).warnings).toEqual(["1 element has no description: Box 2."]);
  });
});

describe("the checklist's rules as findings", () => {
  const on = (dir: string, ...ids: RuleId[]): void => rules(dir, { overrides: Object.fromEntries(ids.map((id) => [id, { off: false }])) });

  it("are none until a team switches one on", () => {
    expect(check(bare(0))).toMatchObject({ warnings: [], findings: [] });
  });

  it("about the project: one finding each, whose line says what is missing", () => {
    const dir = bare(0);
    on(dir, "people", "containers", "decisions", "flows", "scan", "level-c1", "review");
    const r = check(dir);
    expect(r.warnings).toEqual([
      "There is no person in the model yet.",
      "1 system of your own has no containers: Shop.",
      "The model has no decision record yet.",
      "The model has no flow yet.",
      "The code has not been scanned yet.",
      "The system context (C1) of the code import is not marked final.",
    ]);
    expect(r.findings.map((f) => [f.rule, f.target.type, f.id])).toEqual([
      ...(["people"] as const).map((x) => [x, "project", findingId(x, { type: "project" }, [])]),
      ["containers", "element", findingId("containers", { type: "element", id: "shop" }, [])],
      ...(["decisions", "flows", "scan", "level-c1"] as const).map((x) => [x, "project", findingId(x, { type: "project" }, [])]),
    ]);
  });

  it("no system of one's own is one finding about the project", () => {
    const dir = tmpDir();
    initProject(dir, { name: "Empty" });
    on(dir, "containers");
    expect(check(dir).findings).toMatchObject([{ rule: "containers", target: { type: "project" }, title: "There is no system of your own yet" }]);
  });

  it("about elements: one finding for each, also past what the checklist lists", () => {
    const dir = bare(MAX_IDS + 5);
    on(dir, "code-paths");
    const r = check(dir);
    expect(byRule(r.findings, "code-paths")).toHaveLength(MAX_IDS + 5);
    expect(r.warnings.at(-1)).toBe("55 containers and components are not mapped to code: Box 1, Box 2, Box 3 and 52 more. The Findings page and `dp check --json` list them all.");
    // One mapped: its acknowledgement of not being mapped is stale then.
    const [f] = byRule(r.findings, "code-paths");
    acknowledge(dir, [f!]);
    byHand(dir, (_, idx) => (idx.el("box-1").properties = { ...idx.el("box-1").properties, "dp.code.paths": '["src"]' }));
    expect(check(dir).stale.map((s) => s.finding)).toEqual([f!.id]);
  });

  it("a file of the import that cannot be read is a check that did not run, with no path of this computer", () => {
    const dir = bare(0);
    on(dir, "intake", "scan");
    fs.mkdirSync(path.join(dir, "architecture", "import"), { recursive: true });
    fs.writeFileSync(path.join(dir, "architecture", "import", "intake.json"), "{ nope");
    const r = check(dir);
    expect(byRule(r.findings, "intake")).toEqual([]);
    const missed = r.notChecked.find((n) => n.rules.includes("intake"))!;
    expect(missed.reason).toContain("has problems");
    expect(JSON.stringify(r.notChecked)).not.toContain(dir);
  });

  it("the rules about the import say why they are not checked where its files are not looked at", () => {
    const dir = bare(0);
    on(dir, "intake", "level-c3", "people");
    const run = computeFindings(inputOf(dir));
    expect(byRule(findingsOf(run), "people")).toHaveLength(1);
    expect(run.notChecked.find((n) => n.rules.includes("intake"))).toEqual({ rules: ["intake", "level-c3"], reason: "The files of the code import are not looked at here." });
  });
});

describe("the first findings of each rule in an answer", () => {
  const N = FINDINGS_PER_RULE + 30;
  const act = (c: Client, what: "acknowledge" | "clear", finding: string): Promise<FindingsResponse> =>
    ok(c.post(`/api/findings/${what}`, what === "clear" ? { finding } : { finding, reason: "Later." }));

  it("are whole, the rest are named by what they are about, and `dp check` has them all", async () => {
    const dir = bare(N);
    const r = await get(client(dir));
    expect(byRule(r.findings, "descriptions")).toHaveLength(FINDINGS_PER_RULE);
    expect(r.more).toEqual([{ rule: "descriptions", severity: "warning", targets: expect.any(Array) }]);
    const named = [...r.findings.map((f) => f.target), ...r.more![0]!.targets].map((t) => (t.type === "project" ? "" : t.id));
    expect(new Set(named).size).toBe(N);
    expect(byRule(check(dir).findings, "descriptions")).toHaveLength(N);
  });

  it("has no `more` when nothing is left out", async () => {
    expect(await get(client(bare(FINDINGS_PER_RULE)))).not.toHaveProperty("more");
  });

  it("are in a static export too, with why the files of the code import were not looked at", async () => {
    const dir = bare(N);
    rules(dir, { overrides: { intake: { off: false } } });
    const { files } = await runExport(dir);
    const answer = readAnswers(files).answers.get("/findings") as FindingsResponse;
    expect(answer.more).toMatchObject([{ rule: "descriptions", targets: { length: 30 } }]);
    expect(answer.notChecked.find((n) => n.rules.includes("intake"))!.reason).toMatch(/the form, the scan, the final levels and the review of the code import were not checked\.$/);
  });

  it("one that is only named can be acknowledged and cleared, and an acknowledged one takes no place", async () => {
    const c = client(bare(N));
    const target = (await get(c)).more![0]!.targets[0]!;
    const id = findingId("descriptions", target, []);
    const after = await act(c, "acknowledge", id);
    expect(after.findings.find((f) => f.id === id)?.acknowledged?.reason).toBe("Later.");
    expect(after.findings.filter((f) => !f.acknowledged)).toHaveLength(FINDINGS_PER_RULE);
    expect(after.more![0]!.targets).toHaveLength(29);
    const cleared = await act(c, "clear", id);
    expect(cleared.findings.some((f) => f.acknowledged)).toBe(false);
    expect(cleared.more![0]!.targets).toHaveLength(30);
  });
});

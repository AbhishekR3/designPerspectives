/** Decisions and rules (Wave 11): which rules a Compliance section names, what is in a scope of several parts, what dp says about an accepted decision that names a rule (the compliance route), and decisions as rows of a design review. */

import fs from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { decisionInScope, decisionPart, inScope, reviewChecker, type PartsScope } from "../../src/core/designReview.js";
import { modelRun } from "../../src/core/modelRun.js";
import { buildIndex } from "../../src/core/modelEdits.js";
import { Project } from "../../src/core/project.js";
import { COMPLIANCE_RULES, complianceRules, complianceRuleText } from "../../src/shared/compliance.js";
import { RULE_IDS, ruleDef, type RuleId } from "../../src/shared/rules.js";
import { REVIEW_ROWS_MAX, type DecisionComplianceResponse, type DesignReviewChoices, type ObjectTarget } from "../../src/shared/types.js";
import { model, times, type Parts } from "./detectorFixture.js";
import { gitCommit } from "./exportFixture.js";
import { client, ok, type Client } from "./helpers.js";
import { at, filesIn, findingsOf, LOOP, patch, PROJECT, projectOf, refused, review, says, start, watched } from "./reviewFixture.js";

const CYCLE = "structure/cycle";

describe("the rules a Compliance section names", () => {
  it("an ID with a slash as a word of its own, also at the end of a sentence", () => {
    expect(complianceRules("Checked by structure/cycle.")).toEqual([CYCLE]);
    expect(complianceRules("(structure/cycle), and data/shared-database")).toEqual(expect.arrayContaining([CYCLE, "data/shared-database"]));
    expect(complianceRules("`structure/cycle` `structure/cycle` structure/cycle")).toEqual([CYCLE]);
  });

  it.each([
    "src/structure/cycle",
    "structure/cycle/index",
    "https://example.org/structure/cycle",
    "example.org:structure/cycle",
    "structure/cycle.ts",
    "./structure/cycle",
    "structure/cycles",
    "src/data/x",
    "structure/nothing",
  ])("not %s", (text) => expect(complianceRules(`See ${text} for it.`)).toEqual([]));

  it("an ID of one word only between backticks", () => {
    expect(complianceRules("All people use single sign-on.")).toEqual([]);
    const word = COMPLIANCE_RULES.find((r) => !r.includes("/"));
    if (word) {
      expect(complianceRules(`Checked by \`${word}\`.`)).toEqual([word]);
      expect(complianceRules(`Checked by ${word}.`)).toEqual([]);
    }
  });

  it("not a check of the checklist only, and in the order of the table", () => {
    const only = RULE_IDS.filter((id) => ruleDef(id).checklistOnly);
    expect(only.length).toBeGreaterThan(0);
    expect(complianceRules(only.map((id) => `\`${id}\``).join(" "))).toEqual([]);
    expect(complianceRules([...COMPLIANCE_RULES].reverse().map(complianceRuleText).join("\n"))).toEqual(COMPLIANCE_RULES);
  });

  it("in linear time on long runs of letters and slashes", () => {
    const from = performance.now();
    for (const text of ["a".repeat(300_000), "a/".repeat(150_000), "a-".repeat(150_000), "/".repeat(300_000), "`".repeat(300_000), `a/${"b".repeat(300_000)}.`]) complianceRules(text);
    expect(performance.now() - from).toBeLessThan(2000);
  });
});

describe("a scope of several parts", () => {
  const ws = model(LOOP);
  const idx = buildIndex(ws);
  const parts = (o: Partial<PartsScope>): PartsScope => ({ type: "parts", within: [], elements: [], relationships: [], ...o });
  const has = (scope: PartsScope, target: ObjectTarget, involved: string[] = []) => inScope(ws, idx, scope, target, involved);

  it("has a box alone, or with what is inside it", () => {
    expect([has(parts({ elements: ["a"] }), at("a")), has(parts({ elements: ["a"] }), at("a1")), has(parts({ within: ["a"] }), at("a1"))]).toEqual([true, false, true]);
    expect(has(parts({ elements: ["b"] }), PROJECT, ["b"])).toBe(true);
    expect(has(parts({ elements: ["a"] }), PROJECT, ["b"])).toBe(false);
  });

  it("has a line, and what names both ends of one", () => {
    const scope = parts({ relationships: ["a--b"] });
    expect(has(scope, { type: "relationship", id: "a--b" })).toBe(true);
    expect(has(scope, PROJECT, ["a", "b"])).toBe(true);
    expect([has(scope, PROJECT, ["a"]), has(scope, at("a")), has(scope, { type: "relationship", id: "b--c" })]).toEqual([false, false, false]);
  });

  it("has not another line between the same two boxes, but what is about several lines when one of them is its own", () => {
    const twice = model({ ...LOOP, lines: [...(LOOP.lines ?? []), says("a", "b")] });
    const [first, second] = ["a--b", "a--b-2"] as const;
    const about = (line: string, target: string, involved: string[]) => inScope(twice, buildIndex(twice), parts({ relationships: [line] }), { type: "relationship", id: target }, involved);
    expect([about(second, first, []), about(second, first, ["a", "b"]), about(second, second, ["a", "b"])]).toEqual([false, false, true]);
    expect(about(second, first, ["a", "b", first, second])).toBe(true);
  });

  it("two containers with many lines between them: found from each of the lines, and never clear when dp could not count them all", () => {
    const rule = "runtime/chatty-pair";
    const many: Parts = { ...LOOP, lines: [...(LOOP.lines ?? []), ...times(4, "a", "b"), says("a1", "b")] };
    const dir = projectOf(many, { overrides: { [rule]: { off: false } } });
    const run = modelRun(new Project(dir));
    const lines = [...run.index!.relationships.values()];
    const between = lines.filter((r) => ["a", "a1"].includes(r.sourceId) && r.destinationId === "b").map((r) => r.id);
    const state = (line: string, r = run) => reviewChecker(r, parts({ relationships: [line] }))({ type: "rule", id: rule }, [rule]).state;
    expect(between).toHaveLength(6);
    expect(between.map((id) => state(id))).toEqual(Array(6).fill("found"));
    expect(state("b--c")).toBe("clear");
    const [found] = run.run.items.filter((i) => i.finding.rule === rule);
    const unsure = { ...run, run: { ...run.run, items: [], skipped: [{ id: found!.finding.id, rule: rule as RuleId, target: found!.finding.target }], notChecked: [] } };
    expect(between.map((id) => state(id, unsure))).toEqual(Array(6).fill("not-checked"));
    expect(state("b--c", unsure)).toBe("clear");
  });

  it("has what is found on the diagram itself, and no other diagram", () => {
    const scope = parts({ diagram: "containers-shop", elements: ["a"] });
    expect(has(scope, { type: "diagram", id: "containers-shop" })).toBe(true);
    expect(has(scope, { type: "diagram", id: "landscape" })).toBe(false);
  });

  it("says what a check could not tell about one of its boxes, and nothing about a box outside it", () => {
    const run = modelRun(new Project(projectOf(LOOP)));
    const skipped = [{ id: `${CYCLE}:x`, rule: CYCLE, target: at("d") }] as const;
    const check = (scope: PartsScope) => reviewChecker({ ...run, run: { ...run.run, items: [], skipped: [...skipped], notChecked: [] } }, scope)({ type: "rule", id: CYCLE }, [CYCLE]);
    expect(check(parts({ elements: ["d"] }))).toMatchObject({ state: "not-checked", reasons: ['dp could not tell for "D".'] });
    expect(check(parts({ elements: ["vault"] }))).toMatchObject({ state: "clear", reasons: [] });
  });

  it("is what a decision is about, as far as the model has it", () => {
    expect(decisionPart(idx, { affects: [] })).toEqual({ scope: PROJECT, reasons: [] });
    expect(decisionPart(idx, { affects: ["old"] })).toEqual({ scope: null, reasons: ['The decision is also about "old", which is not in the model any more.'] });
    expect(decisionPart(idx, { affects: ["a", "b--c", "old", "older"] })).toEqual({
      scope: { type: "parts", within: ["a"], elements: [], relationships: ["b--c"] },
      reasons: ['The decision is also about "old", "older", which are not in the model any more.'],
    });
  });

  it("decides which decisions a review can ask about", () => {
    const can = (scope: ObjectTarget, ...affects: string[]) => decisionInScope(ws, idx, scope, { affects });
    expect([can(PROJECT, "old"), can(at("a")), can(at("a"), "a"), can(at("a"), "a1"), can(at("a"), "shop"), can(at("a"), "a--b"), can(at("a"), "c--a")]).toEqual(Array(7).fill(true));
    expect([can(at("a"), "b"), can(at("a"), "b--c"), can(at("a"), "bank"), can(at("a"), "old")]).toEqual(Array(4).fill(false));
  });
});

// ------------------------------------------------------------------ over the API

let dir: string;
let c: Client;
beforeEach(() => {
  dir = projectOf(LOOP, { presets: { structure: true } });
  c = client(dir);
});

const decide = async (title: string, more: object = {}, by = c): Promise<string> =>
  ((await ok(by.post("/api/decisions", { title, status: "accepted", compliance: "No loops: `structure/cycle`.", ...more }))) as { id: string }).id;
const compliance = async (by = c): Promise<DecisionComplianceResponse["decisions"]> => ((await ok(by.get("/api/decisions/compliance"))) as DecisionComplianceResponse).decisions;

describe("GET /api/decisions/compliance", () => {
  it("lists nothing while no accepted decision names a rule", async () => {
    await decide("Words only", { compliance: "Ask the team." });
    await decide("Not yet", { status: "proposed" });
    expect(await compliance()).toEqual([]);
  });

  it("says found for what the decision is about, and clear where nothing was found; a read writes nothing", async () => {
    const whole = await decide("No loops");
    const apart = await decide("D stays apart", { affects: ["d"] });
    await decide("Old way", { status: "superseded" });
    const { answer, files } = await watched(dir, () => compliance());
    expect(files).toEqual([]);
    expect(answer.map((d) => [d.id, d.rules, d.dp.state])).toEqual([
      [whole, [CYCLE], "found"],
      [apart, [CYCLE], "clear"],
    ]);
    expect(answer[0]!.dp.findings.map((f) => f.rule)).toEqual([CYCLE]);
  });

  it("runs a rule the project has off, but not one a person switched off", async () => {
    const off = client(projectOf(LOOP));
    await decide("No loops", {}, off);
    expect((await compliance(off))[0]!.dp).toMatchObject({ state: "found", rules: [{ id: CYCLE, state: "review-only" }] });
    await ok(off.patch("/api/rules-settings", { overrides: { [CYCLE]: { off: true } } }));
    expect((await compliance(off))[0]!.dp).toMatchObject({ state: "switched-off", findings: [] });
  });

  it("does not call an acknowledged finding a violation", async () => {
    await decide("No loops");
    const [loop] = await findingsOf(c, CYCLE);
    await ok(c.post("/api/findings/acknowledge", { finding: loop!.id, reason: "Known." }));
    expect((await compliance())[0]!.dp.state).toBe("acknowledged");
  });

  it("is not checked when all that the decision is about is gone", async () => {
    await decide("Gone", { affects: ["d"] });
    await ok(c.delete("/api/elements/d"));
    const [only] = await compliance();
    expect(only!.dp).toMatchObject({ state: "not-checked", reasons: ["Everything this decision is about is gone from the model, so there is nothing to check."] });
  });

  it("shows the decisions of the draft, and of a git version", async () => {
    gitCommit(dir, "No decisions", "2026-12-01T10:00:00Z");
    await decide("No loops");
    gitCommit(dir, "One decision", "2026-12-02T10:00:00Z");
    const { id } = (await ok(c.post("/api/drafts", { title: "Split" }))) as { id: string };
    const d = c.at(`draft:${id}`);
    await decide("Only in the draft", {}, d);
    expect((await compliance(d)).length).toBe(2);
    expect((await compliance()).length).toBe(1);
    expect((await compliance(c.at("ref:HEAD"))).map((x) => x.dp.state)).toEqual(["found"]);
    expect(await compliance(c.at("ref:HEAD~1"))).toEqual([]);
  });
});

describe("a decision as a row of a design review", () => {
  const choices = async (scope?: string): Promise<DesignReviewChoices["decisions"]> => ((await ok(c.get(`/api/reviews/choices${scope ? `?scope=${scope}` : ""}`))) as DesignReviewChoices).decisions;
  const startWith = (scope: ObjectTarget, ...decisions: string[]) => ok(c.post("/api/reviews", { scope, list: false, notes: [], findings: [], rules: [], decisions }));

  it("can be chosen when it is accepted and about the scope or nothing", async () => {
    const whole = await decide("No loops");
    const apart = await decide("D stays apart", { affects: ["d"], compliance: "" });
    await decide("Not yet", { status: "proposed" });
    expect(await choices()).toEqual([
      { id: whole, title: "No loops", text: "Not followed: No loops", rules: [CYCLE] },
      { id: apart, title: "D stays apart", text: "Not followed: D stays apart", rules: [] },
    ]);
    expect((await choices("a")).map((d) => d.id)).toEqual([whole]);
    expect((await choices("d")).map((d) => d.id)).toEqual([whole, apart]);
  });

  it("says what to look for, links the decision, and has dp's word; it can be answered", async () => {
    const id = await decide("No loops", { affects: ["a", "a--b"], compliance: "- No part calls itself back.\n- Look at `structure/cycle`. A third sentence." });
    const made = await startWith(at("shop"), id, id);
    expect(made.rows).toHaveLength(1);
    const row = made.rows[0];
    expect(row).toMatchObject({
      source: "No loops",
      look: "The decision says how to check it: No part calls itself back. Look at `structure/cycle`.",
      decision: { id, title: "No loops" },
      dp: { state: "found", rules: [{ id: CYCLE, state: "on" }] },
      item: { text: "Not followed: No loops", review: { from: { type: "decision", id }, elements: ["a", "b"] } },
    });
    await patch(c, row!, { verdict: "present" });
    const read = await review(c, made.review.id);
    expect(read.review).toMatchObject({ answered: 1 });
    expect(read.rows[0]!.item.review?.from).toEqual({ type: "decision", id });
  });

  it.each(["aa-older", "zz-older"])("of two files with one number the accepted one is offered, starts a review and stands beside its row (the other file: %s)", async (slug) => {
    const id = await decide("No loops");
    const other = await decide("Not yet", { status: "proposed" });
    const folder = path.join(dir, "architecture", "decisions");
    const file = fs.readdirSync(folder).find((f) => f.startsWith(other))!;
    fs.renameSync(path.join(folder, file), path.join(folder, `${id}-${slug}.md`));
    expect(await choices()).toEqual([{ id, title: "No loops", text: "Not followed: No loops", rules: [CYCLE] }]);
    const made = await startWith(PROJECT, id);
    expect(made.rows).toHaveLength(1);
    expect(made.rows[0]).toMatchObject({ source: "No loops", decision: { id, title: "No loops", accepted: true }, dp: { state: "found" }, item: { text: "Not followed: No loops" } });
  });

  it("has a fixed sentence without a Compliance section, and no check of dp's", async () => {
    const made = await startWith(PROJECT, await decide("Plain", { compliance: "" }));
    expect(made.rows[0]).toMatchObject({ look: "Read the decision, and look whether the design still does what it says.", dp: { state: "none" } });
  });

  it("is not checked once the decision is superseded, and says that it is gone once it is deleted", async () => {
    const id = await decide("No loops");
    const made = await startWith(PROJECT, id);
    await ok(c.patch(`/api/decisions/${id}/status`, { status: "superseded" }));
    const [old] = (await review(c, made.review.id)).rows;
    expect(old).toMatchObject({ source: "No loops", decision: { id, accepted: false }, dp: { state: "not-checked", findings: [], rules: [] } });
    expect(old!.look).toContain('"superseded"');
    expect(old!.dp.reasons).toEqual(['This decision is not accepted (its status is "superseded"), so it is not in force and dp does not check the design against it.']);
    await ok(c.delete(`/api/decisions/${id}`));
    const [gone] = (await review(c, made.review.id)).rows;
    expect(gone).toMatchObject({ source: null, look: "", dp: { state: "none" }, item: { text: "Not followed: No loops" } });
    expect(gone).not.toHaveProperty("decision");
  });

  it("refuses a decision that is not there, not accepted or not about the scope, and writes nothing", async () => {
    const apart = await decide("D stays apart", { affects: ["d"] });
    const open = await decide("Not yet", { status: "proposed" });
    const before = filesIn(dir);
    const post = (scope: ObjectTarget, ...decisions: unknown[]) => c.post("/api/reviews", { scope, list: false, notes: [], findings: [], rules: [], decisions });
    await refused(post(PROJECT, "0099"), 409, /"0099" is not in this version/);
    await refused(post(PROJECT, apart, open), 409, /not accepted.*Not yet/);
    await refused(post(at("a"), apart), 422, "This decision is not about the part you want to review: D stays apart.");
    await refused(post(PROJECT, 7), 422, /decisions/);
    await refused(post(PROJECT, ...Array.from({ length: REVIEW_ROWS_MAX + 1 }, (_, i) => String(i))), 422, /at most 200 rows/);
    expect(filesIn(dir)).toEqual(before);
  });

  it("comes after the notes and before the findings and rules", async () => {
    const id = await decide("No loops");
    const made = await ok(c.post("/api/reviews", { scope: PROJECT, list: false, notes: [], findings: [], rules: ["descriptions"], decisions: [id] }));
    expect(made.rows.map((r: { item: { review: { from: { type: string } } } }) => r.item.review.from.type)).toEqual(["decision", "rule"]);
    expect((await start(c, { rules: [CYCLE] })).rows).toHaveLength(1);
  });
});

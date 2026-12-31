/** BMO's reviews, what dp computed: the findings the prompt tells of (open ones of the part only, rules the project has off, switched off and acknowledged ones) and dp's word beside BMO's, which is that of a review by hand and tells what is about something outside the part. */

import { describe, expect, it } from "vitest";
import { outsideTest, REVIEW_LIST, type CheckScope } from "../../src/core/designReview.js";
import { buildIndex } from "../../src/core/modelEdits.js";
import { reviewMarkdown } from "../../src/assistant/reviewRows.js";
import type { ReviewInput } from "../../src/assistant/tasks.js";
import type { DesignReviewCheck, DesignReviewResponse } from "../../src/shared/types.js";
import { model, PROBLEM } from "./detectorFixture.js";
import { API, CONTAINERS, SYSTEM, accepted, addNote, blocks, demo, env, run, shown, because } from "./bmoReviewFixture.js";
import { reviewAnswer } from "../../src/assistant/fakeBackend.js";
import { client, ok } from "./helpers.js";
import { LOOP, projectOf } from "./reviewFixture.js";

const findings = (dir: string, body: Record<string, unknown>) => blocks(shown(env(dir), body).pv.user).findings ?? "";
const loop = { task: "antipattern-review", element: "shop", entries: ["list:loop"] };
const said = (dir: string, body: Record<string, unknown>) => (shown(env(dir), body).plan.inputs as ReviewInput).asked.map((a) => a.dp);
const OFF_NOTE = "(this check is off in the project and ran only for this review)";

describe("the findings of the prompt", () => {
  it("of a rule the project has off, only when something asked about has it as its check, and saying so", () => {
    const dir = projectOf(LOOP);
    expect(findings(dir, loop)).toContain(OFF_NOTE);
    expect(findings(dir, { ...loop, entries: ["list:no-owner"] })).not.toContain("No loops of dependencies");
    expect(findings(dir, { task: "propose-ratings", element: "a" })).not.toContain("No loops of dependencies");
  });

  it("of a rule that is on, without that note", () => {
    const dir = projectOf(LOOP, { presets: { structure: true } });
    const text = findings(dir, loop);
    expect(text).toContain('found by the check "No loops of dependencies", about ');
    expect(text).not.toContain(OFF_NOTE);
  });

  it("of the part only", () => {
    const dir = projectOf(LOOP, { presets: { structure: true } });
    expect(findings(dir, { task: "antipattern-review", element: "bank", entries: ["list:loop"] })).not.toContain("No loops of dependencies");
    expect(findings(dir, { task: "antipattern-review", refs: ["d"], entries: ["list:loop"] })).not.toContain("No loops of dependencies");
    expect(findings(dir, { task: "antipattern-review", refs: ["a"], entries: ["list:loop"] })).toContain("No loops of dependencies");
  });

  it("not of a rule a person switched off, and dP's word says it is switched off", () => {
    const dir = projectOf(LOOP, { overrides: { "structure/cycle": { off: true } } });
    expect(findings(dir, loop)).not.toContain("No loops of dependencies");
    expect(said(dir, loop)[0]).toMatchObject({ state: "switched-off", findings: [] });
  });

  it("say that nothing is open, and not more, when there is nothing", () => {
    const text = findings(demo(), { task: "antipattern-review", element: API, entries: ["list:loop"] });
    expect(text).toContain("Nothing open. That says nothing about what dP has no check for.");
  });

  it("not of an acknowledged one, and dP's word says it is acknowledged, which BMO's verdict is measured against", async () => {
    const dir = projectOf(LOOP, { presets: { structure: true } });
    const c = client(dir);
    const all = (await ok(c.get("/api/findings"))).findings as { id: string; rule: string }[];
    for (const f of all.filter((x) => x.rule === "structure/cycle")) await ok(c.post("/api/findings/acknowledge", { finding: f.id, reason: "ZEBRA" }));
    expect(findings(dir, loop)).not.toContain("No loops of dependencies");
    const { result } = await run(env(dir), loop, reviewAnswer([{ entry: "list:loop", verdict: "not-found" }]));
    expect(result.review?.rows[0]).toMatchObject({ dp: { state: "acknowledged" }, disagreement: 'dP\'s own check found something here, which is acknowledged; BMO says "Not found".' });
  });

  it('is not "nothing" for a decision about another part, which a person can still ask about', async () => {
    const body = { task: "check-decisions", element: "session-cache", decisions: ["0005"] };
    const [dp] = said(demo(), body);
    expect(dp).toMatchObject({ state: "not-checked", findings: [], reasons: ["The decision is not about this part of the design, so dP did not check it here."] });
    const { result } = await run(env(), body, reviewAnswer([{ entry: "0005", verdict: "possibly-violated", statements: [because("It is here.", "session-cache")] }]));
    expect(result.review?.rows[0]?.disagreement).toBeUndefined();
    expect(said(demo(), { ...body, element: "database" })[0]).toMatchObject({ state: "clear", reasons: [] });
  });

  it("are beside BMO's word in words when the two do not agree", async () => {
    const dir = projectOf(LOOP);
    const { result } = await run(env(dir), loop, reviewAnswer([{ entry: "list:loop", verdict: "not-found" }]));
    expect(result.review?.rows[0]?.disagreement).toBe('dP\'s own check found something here; BMO says "Not found".');
    const clear = await run(env(dir), { ...loop, element: "bank" }, reviewAnswer([{ entry: "list:loop", verdict: "present", statements: [because("They call each other.", "bank")] }]));
    expect(clear.result.review?.rows[0]?.disagreement).toBe('dP\'s own check found nothing here; BMO says "Present".');
  });
});

/** What dp says, without the reasons that only a review by hand can give (it reads code and stores). */
const word = (d: DesignReviewCheck) => ({ state: d.state, rules: d.rules, ids: d.findings.map((f) => f.id), more: d.more });

/** dp's word of a review by hand of `element`, by the row's `type:id`, and that of BMO's prompts, side by side. */
async function both(dir: string, element: string, notes: string[], decisions: string[]) {
  const made = (await ok(client(dir).post("/api/reviews", { scope: { type: "element", id: element }, list: true, notes, findings: [], rules: [], decisions }))) as DesignReviewResponse;
  const hand = new Map(made.rows.map((r) => [`${r.item.review?.from.type}:${r.item.review?.from.id}`, word(r.dp)]));
  const bmo = new Map<string, ReturnType<typeof word>>();
  const add = (body: Record<string, unknown>) => {
    for (const a of (shown(env(dir), body).plan.inputs as ReviewInput).asked) bmo.set(`${a.from.type}:${a.from.id}`, word(a.dp));
  };
  add({ task: "antipattern-review", element, entries: REVIEW_LIST.map((p) => `list:${p.key}`) });
  for (let i = 0; i < notes.length; i += 20) add({ task: "antipattern-review", element, entries: notes.slice(i, i + 20).map((n) => `note:${n}`) });
  add({ task: "check-decisions", element, decisions });
  return { hand, bmo };
}

describe("dP's word beside BMO's", () => {
  it.each([
    ["the demo's system", SYSTEM, ["0002", "0005"]],
    ["the demo's API Application", API, ["0005"]],
  ])("is that of a review by hand of the same part: %s", async (_name, element, decisions) => {
    const dir = demo();
    const c = client(dir);
    await ok(c.patch("/api/rules-settings", { presets: { structure: true, data: true, microservices: true, "event-driven": true, "security-basics": true } }));
    const ruled = await accepted(c, { title: "Loops", compliance: "Keep `structure/cycle` and structure/god-component clean.", affects: [API] });
    const notes = ((await ok(c.get("/api/reference"))).entries as { slug: string; rules: string[] }[]).filter((e) => e.rules.length).map((e) => e.slug);
    const { hand, bmo } = await both(dir, element, notes, [...decisions, ruled]);
    expect(bmo.size).toBe(hand.size);
    expect(Object.fromEntries(bmo)).toEqual(Object.fromEntries(hand));
  });

  it("is that of a review by hand with the project's rules as a new project has them", async () => {
    const dir = demo();
    const { hand, bmo } = await both(dir, SYSTEM, ["entity-trap", "big-ball-of-mud"], ["0002"]);
    expect(Object.fromEntries(bmo)).toEqual(Object.fromEntries(hand));
  });

  it("is about what a note's and a decision's rules find", async () => {
    const dir = projectOf(LOOP);
    const c = client(dir);
    await addNote(c, "loops", { rules: ["structure/cycle"] });
    const id = await accepted(c, { compliance: "structure/cycle", affects: ["a"] });
    expect(said(dir, { task: "antipattern-review", element: "shop", entries: ["note:loops"] })[0]?.state).toBe("found");
    expect(said(dir, { task: "check-decisions", element: "shop", decisions: [id] })[0]?.state).toBe("found");
    expect(said(dir, { task: "check-decisions", element: "bank", decisions: [id] })[0]?.state).not.toBe("found");
  });
});

describe("a finding about something outside the part, which only names what is in it", () => {
  const reach = { task: "antipattern-review", diagram: CONTAINERS, entries: ["list:outside-reach"] };
  const ELSEWHERE = "(about something outside this part)";

  it("stands after those about the part, and its words say so, in the prompt too", async () => {
    const [dp] = said(demo(), reach);
    const about = dp!.findings.map((f) => f.target.type === "element" && f.target.id);
    // The ATM is not on the diagram. The person who uses it is.
    expect(about.at(-1)).toBe("atm");
    expect(about.length).toBeGreaterThan(3);
    expect(dp!.outside).toEqual([dp!.findings.at(-1)!.id]);
    expect(findings(demo(), reach)).toMatch(/"\\"ATM\\" faces the outside".* \(about something outside this part\)/);
    expect(findings(demo(), reach).split(ELSEWHERE)).toHaveLength(2);
    // What dp found on the diagram itself still counts against BMO's word.
    const { result } = await run(env(), reach, reviewAnswer([{ entry: "list:outside-reach", verdict: "not-found" }]));
    expect(result.review?.rows[0]?.disagreement).toBe('dP\'s own check found something here; BMO says "Not found".');
  });

  it("is no word on what a draft changes, so the two do not disagree", async () => {
    const dir = demo();
    const c = client(dir);
    const { id } = await ok(c.post("/api/drafts", { title: "Words only" }));
    await ok(c.at(`draft:${id}`).patch(`/api/elements/${API}`, { description: "The banking functions." }));
    const { result } = await run(env(dir, id), { task: "antipattern-review", changes: true, entries: ["list:single-point"] }, reviewAnswer([{ entry: "list:single-point", verdict: "not-found" }]));
    const [row] = result.review!.rows;
    // Four boxes have a line to the mainframe, and the API is one of them. The finding is acknowledged in the demo.
    expect(row!.dp).toMatchObject({ state: "acknowledged", findings: [{ title: expect.stringContaining("Mainframe Banking System") }], outside: [row!.dp.findings[0]!.id] });
    expect(row!.disagreement).toBeUndefined();
    expect(reviewMarkdown(result.review!, result.answer)).toContain(`found, and it is acknowledged: Many parts depend on "Mainframe Banking System" ${ELSEWHERE}`);
  });

  it("is not a loop that goes through the part and starts elsewhere", async () => {
    const dir = projectOf(LOOP);
    const { result } = await run(env(dir), { task: "antipattern-review", element: "b", entries: ["list:loop"] }, reviewAnswer([{ entry: "list:loop", verdict: "not-found" }]));
    expect(result.review?.rows[0]).toMatchObject({ dp: { state: "found", findings: [{ target: { id: "a" } }] }, disagreement: 'dP\'s own check found something here; BMO says "Not found".' });
    expect(result.review?.rows[0]?.dp.outside).toBeUndefined();
  });

  it("is not one about a database that the part shares, or data that it writes with others", async () => {
    const dir = projectOf(PROBLEM["data/shared-database"]);
    const [dp] = said(dir, { task: "antipattern-review", element: "api", entries: ["list:shared-store"] });
    expect(dp).toMatchObject({ state: "found", findings: [{ target: { id: "db" } }] });
    expect(dp!.outside).toBeUndefined();
    const { result } = await run(env(dir), { task: "antipattern-review", element: "api", entries: ["list:shared-store"] }, reviewAnswer([{ entry: "list:shared-store", verdict: "not-found" }]));
    expect(result.review?.rows[0]?.disagreement).toBe('dP\'s own check found something here; BMO says "Not found".');
    const idx = buildIndex(model(LOOP));
    const rules = ["structure/cycle", "runtime/event-loop", "data/shared-database", "data/several-writers", "data/sensitive-readers", "runtime/unread-topic"];
    expect(rules.map((rule) => outsideTest(idx, { type: "element", id: "a" })({ rule, target: { type: "element", id: "b" } }))).toEqual(rules.map(() => false));
  });

  it("is not one about what the part is in, what is in the part, an end of its line, a line or a diagram", () => {
    const idx = buildIndex(model(LOOP));
    const outside = (scope: CheckScope, id: string, type: "element" | "relationship" | "diagram" = "element") => outsideTest(idx, scope)({ rule: "structure/bottleneck", target: { type, id } });
    const parts = { type: "parts" as const, within: [], elements: [], relationships: [] };
    expect(["a", "a1", "shop", "b", "bank"].map((id) => outside({ type: "element", id: "a" }, id))).toEqual([false, false, false, true, true]);
    expect(["a", "a1", "shop", "b"].map((id) => outside({ ...parts, elements: ["a"] }, id))).toEqual([false, false, false, true]);
    expect(["a", "b", "c"].map((id) => outside({ ...parts, relationships: ["a--b"] }, id))).toEqual([false, false, true]);
    expect(outside({ type: "element", id: "a" }, "b--c", "relationship")).toBe(false);
    expect(outside({ type: "element", id: "a" }, "landscape", "diagram")).toBe(false);
    expect(outside({ type: "project" }, "b")).toBe(false);
  });
});

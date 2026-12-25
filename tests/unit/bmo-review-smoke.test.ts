/** BMO's reviews (Wave 11), a first look at each: antipattern-review, check-decisions and propose-ratings from the selectors to the rows, the scopes and what is refused, the same rows for a pasted answer, and names of sensitive items and people's stars kept out of the prompt. */

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { fakeBackend, ratingsAnswer, reviewAnswer } from "../../src/assistant/fakeBackend.js";
import { parseSelectors, planTask, previewOf, runBmo, type BmoEnv } from "../../src/assistant/runTask.js";
import { NO_ANSWER, NO_CITATION, ONLY_DECISIONS } from "../../src/assistant/reviewRows.js";
import { defaultSettings } from "../../src/assistant/settings.js";
import { DiskCode } from "../../src/core/codeFiles.js";
import { Drafts } from "../../src/core/drafts.js";
import { Project } from "../../src/core/project.js";
import { client, demoDir, ok } from "./helpers.js";

const DEST = { provider: "fake", model: null, host: null };
const SYSTEM = "internet-banking-system";
const CONTAINERS = `containers-${SYSTEM}`;

function env(dir = demoDir({ withSampleRecords: true })): BmoEnv {
  const project = new Project(dir);
  const disk = new DiskCode(project.codeRoot);
  return { project, drafts: new Drafts(project, null), disk, view: { src: project, ref: "main", code: disk } };
}
const shown = (e: BmoEnv, body: Record<string, unknown>) => {
  const plan = planTask(e, parseSelectors(body));
  return { plan, pv: previewOf(plan, defaultSettings(), DEST) };
};
async function run(e: BmoEnv, body: Record<string, unknown>, answer: string) {
  const { plan, pv } = shown(e, body);
  const dpDir = path.join(e.project.root, ".dp");
  fs.mkdirSync(dpDir, { recursive: true });
  const backend = fakeBackend({ [String(body.task)]: answer });
  const result = await runBmo({ env: e, settings: defaultSettings(), backend, dest: DEST, dpDir, who: null }, plan, pv.hash);
  if (result.output !== "text") throw new Error("not a text answer");
  return { pv, result, request: backend.calls[0]! };
}
const cite = (ref: string) => ({ kind: "model" as const, ref });

describe("antipattern-review", () => {
  const body = { task: "antipattern-review", element: "api-application", entries: ["list:loop", "list:no-clear-job", "note:entity-trap", "list:no-owner"] };

  it("gives a row for each problem: the verdict, whether its reasons hold, and dp's own word", async () => {
    const { pv, result, request } = await run(
      env(),
      body,
      reviewAnswer(
        [
          { entry: "list:loop", verdict: "present", statements: [{ text: "Both call each other.", cites: [cite("api-application")] }], remedy: { text: "Send an event instead." } },
          { entry: "list:no-clear-job", verdict: "possible", statements: [{ text: "The Billing Service does two jobs.", cites: [cite("billing-service")] }] },
          { entry: "note-1", verdict: "not-found" },
          { entry: "list:other", verdict: "present" },
        ],
        ["Who runs it?"],
      ),
    );
    expect(pv.review).toEqual({ name: "API Application", asked: 4 });
    expect(result.review?.scope).toEqual({ type: "element", name: "API Application", id: "api-application" });
    expect(result.review?.rows.map((r) => [r.from.id, r.verdict, r.ok, r.problem])).toEqual([
      ["loop", "present", true, undefined],
      ["no-clear-job", "possible", false, NO_CITATION],
      ["entity-trap", "not-found", true, undefined],
      ["no-owner", null, false, NO_ANSWER],
    ]);
    expect(result.review?.rows[0]).toMatchObject({ statements: [0], remedy: 1 });
    expect(result.review?.ignored).toEqual(['"list:other" was not asked about.']);
    expect(result.answer.unknowns).toEqual(["Who runs it?"]);
    expect(result.text).toContain("**Present**");
    // A provider that keeps to a schema can answer only about what was asked, in dp's own words.
    expect(JSON.stringify(request.schema)).toContain('"enum":["list:loop","list:no-clear-job","note-1","list:no-owner"]');
  });

  it("is about exactly one part of the design, and about problems dp knows", () => {
    const e = env();
    const entries = ["list:loop"];
    const refused = (b: Record<string, unknown>) => () => shown(e, { task: "antipattern-review", ...b });
    expect(refused({ entries })).toThrow(/one part at a time/);
    expect(refused({ entries, element: SYSTEM, diagram: CONTAINERS })).toThrow(/exactly one of/);
    expect(refused({ element: SYSTEM })).toThrow(/at least one problem/);
    expect(refused({ element: SYSTEM, entries: ["list:nothing"] })).toThrow(/no problem "nothing"/);
    expect(refused({ element: SYSTEM, entries: ["note:nothing"] })).toThrow(/no reference note "nothing"/);
    expect(refused({ element: "nothing", entries })).toThrow(/no element "nothing"/);
    expect(refused({ element: "personal-banking-customer", entries })).toThrow(/is a person/);
    expect(refused({ changes: true, entries })).toThrow(/Only a draft/);
    for (const scope of [{ diagram: CONTAINERS }, { diagram: "code-api-application" }, { refs: ["api-application", "event-stream--data-warehouse"] }])
      expect(shown(e, { task: "antipattern-review", ...scope, entries }).pv.pack.blocks.map((b) => b.name)).toContain("to-check");
  });

  it("asks about no more than the reply of a small model has room for", () => {
    const plan = (tokens: number) => () => planTask(env(), parseSelectors({ ...body, element: "sign-in-controller" }), { passBudgetTokens: 100_000, window: { tokens, source: "typed" } });
    expect(plan(1_600)).toThrow(
      "The model's context window of 1,600 tokens leaves room for about 2 answers, and this asks about 4. Ask about at most 2 at once, or use a model with a larger context window.",
    );
    expect(plan(32_000)).not.toThrow();
  });

  it("looks at what a draft changes, and says that what it removes was not checked by dp", async () => {
    const dir = demoDir();
    const c = client(dir);
    const { id } = await ok(c.post("/api/drafts", { title: "Two ledgers" }));
    const on = c.at(`draft:${id}`);
    await ok(on.post("/api/elements", { kind: "container", parentId: SYSTEM, name: "Ledger" }));
    await ok(on.delete("/api/elements/session-cache"));
    const e = env(dir);
    const draft: BmoEnv = { ...e, view: { src: e.drafts.get(id), ref: `draft:${id}`, code: e.drafts.code(id) } };
    const { pv, result } = await run(draft, { task: "antipattern-review", changes: true, entries: ["list:loop"] }, reviewAnswer([{ entry: "list:loop", verdict: "not-found" }]));
    expect(result.review?.scope).toEqual({ type: "changes", name: 'What the draft "Two ledgers" changes' });
    expect(result.review?.rows[0]?.dp.reasons.join(" ")).toMatch(/Session Cache.*was not checked/);
    expect(pv.user).toContain("Removed by the draft. This is how it was.");
  });
});

describe("check-decisions", () => {
  it("asks about the accepted decisions of the part, and gives a row for each", async () => {
    const e = env();
    const { result } = await run(
      e,
      { task: "check-decisions", diagram: CONTAINERS },
      reviewAnswer([
        { entry: "0002", verdict: "holds" },
        {
          entry: "Decision 0005",
          verdict: "possibly-violated",
          statements: [{ text: "Another service writes there.", cites: [cite("database")] }],
          suggestion: { status: "superseded", text: "Decision 0007 says otherwise.", cites: [{ kind: "decision", ref: "0007" }] },
        },
      ]),
    );
    const rows = result.review?.rows ?? [];
    expect(rows.map((r) => r.from.id)).toEqual(e.project.decisions.filter((d) => d.status === "accepted" && rows.some((r) => r.from.id === d.id)).map((d) => d.id));
    expect(rows.find((r) => r.from.id === "0002")).toMatchObject({ verdict: "holds", ok: true });
    expect(rows.find((r) => r.from.id === "0005")).toMatchObject({ verdict: "possibly-violated", ok: true, status: "superseded" });
    expect(rows.find((r) => r.from.id === "0007")).toMatchObject({ verdict: null, ok: false });
  });

  it("does not take a decision as the proof that it is not followed", async () => {
    const violated = (refs: { kind: "model" | "decision"; ref: string }[]) =>
      run(
        env(),
        { task: "check-decisions", diagram: CONTAINERS, decisions: ["0002"] },
        reviewAnswer([{ entry: "0002", verdict: "possibly-violated", statements: [{ text: "This goes against decision 0002.", cites: refs }] }]),
      );
    expect((await violated([{ kind: "decision", ref: "0002" }])).result.review?.rows[0]).toMatchObject({ ok: false, problem: ONLY_DECISIONS });
    expect((await violated([{ kind: "decision", ref: "0002" }, cite("database")])).result.review?.rows[0]).toMatchObject({ ok: true });
  });

  it("refuses a decision that is not there or not accepted", () => {
    const e = env();
    const ask = (decisions: string[]) => () => shown(e, { task: "check-decisions", element: SYSTEM, decisions });
    expect(ask(["9999"])).toThrow(/no decision 9999/);
    expect(ask(["1"])).toThrow(/0001 is not accepted/);
    expect(ask([])).toThrow(/at least one/);
  });
});

describe("propose-ratings", () => {
  it("gives stars for the project's characteristics, each row usable or not and why", async () => {
    const { pv, result } = await run(
      env(),
      { task: "propose-ratings", element: "api-application" },
      ratingsAnswer([
        { name: "scalability", current: 3.5, needed: 4, statements: [{ text: "It keeps no state.", cites: [cite("api-application")] }] },
        { name: "Security", current: 4.1, needed: null, statements: [{ text: "It checks who signs in.", cites: [cite("sign-in-controller")] }] },
        { name: "Testability", current: null, needed: null },
        { name: "Beauty", current: 5, needed: 5 },
      ]),
    );
    expect(result.ratings?.element).toBe("api-application");
    expect(result.ratings?.rows.map((r) => [r.name, r.ok])).toEqual([
      ["Scalability", true],
      ["Security", false],
      ["Testability", false],
    ]);
    expect(result.ratings?.rows[1]?.problem).toMatch(/4.1 is not on the scale/);
    expect(result.ratings?.ignored).toEqual(['"Beauty" is not in the project\'s list of characteristics.']);
    expect(pv.pack.blocks.map((b) => b.name)).toContain("coupling");
    expect(pv.pack.leftOut.map((l) => l.what).join("\n")).not.toContain("coupling figures");
  });

  it("is for one element that is not a person", () => {
    const e = env();
    expect(() => shown(e, { task: "propose-ratings" })).toThrow(/one element at a time/);
    expect(() => shown(e, { task: "propose-ratings", element: "personal-banking-customer" })).toThrow(/is a person/);
  });
});

describe("the ways out", () => {
  it("a pasted answer to a handoff gives the same rows, from a prompt that names the shape of its own answer", async () => {
    const dir = demoDir({ withSampleRecords: true });
    const c = client(dir);
    const body = { task: "antipattern-review", diagram: CONTAINERS, entries: ["list:loop"] };
    const pv = await ok(c.post("/api/bmo/preview", { ...body, route: "handoff" }));
    const offer = await ok(c.post("/api/bmo/handoff", { ...body, hash: pv.hash }));
    expect(offer.prompt).toContain('"results"');
    expect(offer.prompt).not.toContain("a list of statements");
    const schema = JSON.parse(fs.readFileSync(path.join(dir, "architecture", "import", "handoff", "bmo", "schema.json"), "utf-8"));
    expect(schema.properties.results.items.properties.entry.enum).toEqual(["list:loop"]);
    const res = await ok(c.post("/api/bmo/handoff/result", { ...body, reply: reviewAnswer([{ entry: "list:loop", verdict: "cannot-tell" }]) }));
    expect(res.review.rows).toMatchObject([{ from: { type: "list", id: "loop" }, verdict: "cannot-tell", ok: true }]);
  });

  it("no prompt has a sensitive item's name or who set the stars", async () => {
    const e = env();
    e.project.edit((ws) => {
      const el = ws.model.softwareSystems.flatMap((s) => s.containers ?? []).find((x) => x.id === "session-cache")!;
      el.properties = { ...el.properties, "dp.sensitive": JSON.stringify([{ item: "zebra passcodes", level: "restricted" }]) };
      const api = ws.model.softwareSystems.flatMap((s) => s.containers ?? []).find((x) => x.id === "api-application")!;
      api.properties = { ...api.properties, "dp.characteristics": JSON.stringify([{ name: "Scalability", rating: 3, by: "Quentin Rater", date: "2026-12-01" }]) };
    });
    for (const body of [
      { task: "antipattern-review", element: SYSTEM, entries: ["list:unencrypted"] },
      { task: "check-decisions", element: SYSTEM },
      { task: "propose-ratings", element: "api-application" },
    ]) {
      const { user } = shown(e, body).pv;
      expect(user).not.toContain("zebra");
      expect(user).not.toContain("Quentin");
    }
  });
});

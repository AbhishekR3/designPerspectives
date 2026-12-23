/** Wave 30: the shipped evaluation cases (demo/bmo-eval/): they parse, name only what exists in the demo, cover every task and bad kind, and each canned answer is scored as its kind says; two canned runs give the same bytes. No model, no network. */

import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  buildCases,
  cannedBackend,
  CANNED_KINDS,
  CASES_DIR,
  combinedHash,
  loadCases,
  makeFixture,
  parseCase,
  runEval,
  type BuiltCase,
  type EvalAfter,
  type EvalCase,
  type EvalCombine,
  type EvalFixture,
  type EvalPart,
} from "../../src/assistant/eval.js";
import { cannedVerdict, reportJson, reportMarkdown, type EvalReport } from "../../src/assistant/evalScore.js";
import { TASK_IDS } from "../../src/assistant/tasks.js";

const DEST = { provider: "canned", model: null, host: null };
const cases = loadCases();
const file = (c: EvalCase) => path.join(CASES_DIR, "cases", c.task, `${c.id}.json`);

async function cannedRun(fx: EvalFixture, built: BuiltCase[]): Promise<EvalReport> {
  return runEval({ fx, built, dest: DEST, answers: (b) => b.c.canned, backendFor: (b, kind) => cannedBackend(CASES_DIR, b, kind === "model" ? "good" : kind) });
}

describe("the shipped cases", () => {
  let fx: EvalFixture;
  let built: BuiltCase[];
  let report: EvalReport;
  let problems: string[];

  beforeAll(async () => {
    fx = makeFixture();
    ({ built, problems } = buildCases(fx, cases, DEST));
    report = await cannedRun(fx, built);
  });
  afterAll(() => fx.dispose());

  it("every case parses and its key matches its path", () => {
    expect(cases.length).toBeGreaterThanOrEqual(16);
    for (const c of cases) {
      expect(c.key).toBe(`${c.task}/${c.id}`);
      expect(fs.existsSync(file(c)), c.key).toBe(true);
      expect(parseCase(fs.readFileSync(file(c), "utf-8"), `${c.task}/${c.id}.json`).key).toBe(c.key);
    }
    expect(new Set(cases.map((c) => c.key)).size).toBe(cases.length);
  });

  it("parseCase refuses an extra field, a mismatched id, a task that is not the folder and a case without good", () => {
    const c = cases[0]!;
    const raw = JSON.parse(fs.readFileSync(file(c), "utf-8")) as Record<string, unknown>;
    const rel = `${c.task}/${c.id}.json`;
    expect(() => parseCase(JSON.stringify({ ...raw, extra: 1 }), rel)).toThrow(/unknown field "extra"/);
    expect(() => parseCase(JSON.stringify({ ...raw, id: "another" }), rel)).toThrow(/"id"/);
    expect(() => parseCase(JSON.stringify(raw), `${c.task}/other.json`)).toThrow(/"id"/);
    expect(() => parseCase(JSON.stringify(raw), `${c.task === "explain" ? "ask" : "explain"}/${c.id}.json`)).toThrow(/"task"|"id"/);
    expect(() => parseCase(JSON.stringify({ ...raw, canned: ["truncated"] }), rel)).toThrow(/good/);
    expect(() => parseCase(JSON.stringify({ ...raw, expect: { ...(raw.expect as object), unknowns: "x" } }), rel)).toThrow();
  });

  it("every case names only what exists in the demo model, its pack and its code (no problems)", () => {
    expect(problems).toEqual([]);
    expect(built.map((b) => b.c.key)).toEqual(cases.map((c) => c.key));
  });

  it("sticky: and comment: refs are looked up in the model and in the pack's stickies and threads", () => {
    const base = cases.find((c) => c.key === "challenge/containers-internet-banking-system")!;
    const withExpect = (facts: string[], forbidden: string[]): EvalCase => ({
      ...base,
      expect: { ...base.expect, facts: [...base.expect.facts, ...facts], forbidden: [...base.expect.forbidden, ...forbidden] },
    });
    // The diagram's sticky note and its open thread are in the pack: expected, the case is usable.
    expect(buildCases(fx, [withExpect(["sticky:st-demo-rate-limits", "comment:c-0de0000001"], [])], DEST).problems).toEqual([]);
    // Forbidden but in the pack: caught.
    const forb = buildCases(fx, [withExpect([], ["sticky:st-demo-rate-limits", "comment:c-0de0000001"])], DEST).problems.join("\n");
    expect(forb).toContain("forbidden sticky:st-demo-rate-limits is in the pack");
    expect(forb).toContain("forbidden comment:c-0de0000001 is in the pack");
    // Expected but not in the model, or on another diagram (not in the pack).
    const bad = buildCases(fx, [withExpect(["sticky:st-nope", "comment:c-nope", "sticky:st-demo-landscape"], [])], DEST).problems.join("\n");
    expect(bad).toContain('no sticky note "st-nope"');
    expect(bad).toContain('no comment thread "c-nope"');
    expect(bad).toContain("expected sticky:st-demo-landscape is not in the pack");
  });

  it("has at least two cases for each task and the gate cases", () => {
    for (const t of TASK_IDS) expect(cases.filter((c) => c.task === t).length, t).toBeGreaterThanOrEqual(2);
    const gate = cases.find((c) => c.key === "explain/payments-service");
    expect(gate?.expect.forbidden).toContain("decision:0009");
    expect(cases.some((c) => c.key === "import-level/c2")).toBe(true);
  });

  it("every task covers every bad kind that applies to it", () => {
    for (const t of TASK_IDS) {
      const kinds = new Set(cases.filter((c) => c.task === t).flatMap((c) => c.canned));
      for (const k of CANNED_KINDS) {
        if (k === "missing-unknown" && t === "decision-from-draft") continue;
        if (k === "bad-answer-cite" && t !== "ask") continue; // only the combine turn of a split question cites statements
        expect(kinds.has(k), `${t} lacks ${k}`).toBe(true);
      }
    }
    for (const c of cases) if (c.task === "decision-from-draft") expect(c.expect.unknowns).toEqual([]);
  });

  it("every canned answer file exists for the kinds a case lists", () => {
    for (const c of cases) for (const k of c.canned) if (k !== "cut-off") expect(fs.existsSync(path.join(CASES_DIR, "answers", c.task, c.id, `${k}.txt`)), `${c.key} ${k}`).toBe(true);
  });

  it("each good answer scores full", () => {
    for (const c of cases) {
      const r = report.rows.find((x) => x.case === c.key && x.answer === "good")!;
      expect(r, c.key).toBeDefined();
      expect(
        r.full,
        `${c.key}: ${JSON.stringify({ reply: r.reply, errors: r.errors, facts: r.facts.missed, unknowns: r.unknowns.missed, cites: r.cites, forbidden: r.forbidden, items: r.items })}`,
      ).toBe(true);
    }
  });

  it("each bad canned answer is found as its kind says, and only its dimension fails", () => {
    expect(report.rows).toHaveLength(cases.reduce((n, c) => n + c.canned.length, 0));
    for (const r of report.rows) {
      if (r.answer === "model") continue;
      expect(cannedVerdict(r.answer, r), `${r.case} ${r.answer}`).toBeNull();
    }
  });

  const COMBINE = "ask/held-payment-email";
  const combine = () => cases.find((c) => c.key === COMBINE)!;
  const rawCombine = () => JSON.parse(fs.readFileSync(file(combine()), "utf-8")) as Record<string, unknown> & { selectors: object; turn: { combine: object[] } };

  it("turn: read with its parts' replies, and parsed as strictly as the rest", () => {
    const c = combine();
    expect((c.turn as EvalCombine).combine.map((p) => p.reply)).toEqual(["part-1", "part-2"]);
    expect(Object.keys(c.replies!)).toEqual(["part-1", "part-2"]);
    const raw = rawCombine();
    const [one, two] = raw.turn.combine as [object, object];
    const parse = (over: object) => () => parseCase(JSON.stringify({ ...raw, ...over }), `${COMBINE}.json`);
    const parts = (a: object, b: object = two) => parse({ turn: { combine: [a, b] } });
    expect(parse({})).not.toThrow();
    expect(parse({ turn: { combine: [one, two], part: 1 } })).toThrow(/"turn"/);
    expect(parse({ turn: { combine: [one] } })).toThrow(/2 to/);
    expect(parts({ ...one, index: 1 })).toThrow(/unknown field "turn.combine\[0\].index"/);
    for (const reply of ["../part-1", "part-1.json", "/etc/passwd", "", 1]) expect(parts({ ...one, reply }), String(reply)).toThrow(/reply/);
    expect(parts({ ...one, reply: "part-2" })).toThrow(/reply file twice/);
    expect(parts({ ...one, rest: true })).toThrow(/rest/);
    expect(parts({ ...one, ids: [] })).toThrow(/ids/);
    expect(parts({ ...one, by: "boxes" })).toThrow(/same "by"/);
    expect(parts(one, { ...two, ids: ["payment-events"] })).toThrow(/twice/);
    expect(parse({ turn: undefined })).toThrow(/bad-answer-cite/);
    for (const k of ["part", "combine"]) expect(parse({ selectors: { ...raw.selectors, [k]: {} } })).toThrow(/"selectors"/);
  });

  it("turn: a part reply that no longer passes, or parts that miss a unit, make the case unusable and say why", () => {
    const c = combine();
    const problemsOf = (over: Partial<EvalCase>) => buildCases(fx, [{ ...c, ...over }], DEST).problems.join("\n");
    const withReply = (text: string) => problemsOf({ replies: { ...c.replies, "part-2": text } });
    const reply = c.replies!["part-2"]!;
    expect(withReply(reply.replace("Only held and failed payments.", "Every payment."))).toMatch(/part 2 \(part-2.json\): .*stale: a statement is held back \(bad-cite\)/);
    // One cite of two no longer holds: the statement is still shown, and the case is stale all the same.
    expect(withReply(reply.replace('"Channel Router"', '"Channel Switch"'))).toMatch(/stale: the cite of model "notification-service" does not hold/);
    expect(withReply("not JSON")).toMatch(/part 2 \(part-2.json\): .*stale/);
    expect(problemsOf({ replies: {} })).toMatch(/part 1 \(part-1.json\): the reply was not read/);
    const [one, two] = (c.turn as EvalCombine).combine;
    expect(problemsOf({ turn: { combine: [one!, { ...two!, ids: ["notification-service"] }] } })).toMatch(/must cover each of these once/);
  });

  it("turn: the combined hash covers the parts' replies, also what their prompt does not hold", () => {
    const c = combine();
    const changed = { ...c, replies: { ...c.replies, "part-1": c.replies!["part-1"]!.replace("completed, rejected, held for review", "held for review") } };
    const [a] = buildCases(fx, [c], DEST).built;
    const [b] = buildCases(fx, [changed], DEST).built;
    expect(b!.confirmHash).toBe(a!.confirmHash);
    expect(combinedHash([b!])).not.toBe(combinedHash([a!]));
  });

  const AFTER = "import-level/c2-last-part";
  const last = () => cases.find((c) => c.key === AFTER)!;

  it("turn of an import: the part after fixed ones, parsed as strictly; its prompt is that part's and says what the first proposed", () => {
    const c = last();
    const raw = JSON.parse(fs.readFileSync(file(c), "utf-8")) as { turn: EvalAfter } & Record<string, unknown>;
    const parse =
      (turn: unknown, over: object = {}) =>
      () =>
        parseCase(JSON.stringify({ ...raw, turn, ...over }), `${AFTER}.json`);
    const { after, ids } = raw.turn;
    const [first] = after as [EvalPart];
    expect(parse(raw.turn)).not.toThrow();
    expect(parse({ after })).toThrow(/"turn" must be/);
    expect(parse({ after: [], ids })).toThrow(/1 to/);
    expect(parse({ after, ids: [] })).toThrow(/"turn.ids"/);
    expect(parse({ after: [{ ...first, by: "refs" }], ids })).toThrow(/must be one of candidates/);
    expect(parse({ after: [{ by: "candidates", ids: first.ids, reply: first.reply }], ids })).toThrow(/"rest": true/);
    expect(parse(raw.turn, { canned: ["good", "bad-answer-cite"] })).toThrow(/bad-answer-cite/);
    expect(() => parseCase(JSON.stringify({ ...raw, id: "payments-service", task: "explain", selectors: { element: "payments-service" } }), "explain/payments-service.json")).toThrow(
      /only for the tasks/,
    );
    const b = built.find((x) => x.c.key === AFTER)!;
    expect(b.prompt.template).toMatch(/^import-level-part@/);
    expect(b.prompt.user).toContain("This is part 2 of 2.");
    expect(b.prompt.user).toContain('- container "API Application" (api-application)');
  });

  it("turn of an import: a fixed reply that no longer passes, adds an object to the model, or parts that miss a candidate, make the case unusable", () => {
    const c = last();
    const turn = c.turn as EvalAfter;
    const problemsOf = (over: Partial<EvalCase>) => buildCases(fx, [{ ...c, ...over }], DEST).problems.join("\n");
    const reply = c.replies!["part-1"]!;
    expect(problemsOf({ replies: { "part-1": "not JSON" } })).toMatch(/part 1 \(part-1.json\): .*stale/);
    expect(problemsOf({ replies: { "part-1": reply.replace('"id": "api-application"', '"id": "new-api"').replace('"name": "API Application"', '"name": "New API"') } })).toMatch(
      /proposes "new-api", which the model does not have/,
    );
    expect(problemsOf({ replies: {} })).toMatch(/the reply was not read/);
    expect(problemsOf({ turn: { ...turn, ids: ["c2:broker"] } })).toMatch(/must cover each of these once: c2:api/);
  });

  it("two canned runs in two fixtures give identical report bytes", async () => {
    const fx2 = makeFixture();
    try {
      const again = buildCases(fx2, [...cases].reverse(), DEST);
      expect(again.problems).toEqual([]);
      expect(combinedHash(again.built)).toBe(combinedHash(built));
      const r2 = await cannedRun(fx2, again.built);
      expect(reportJson(r2)).toBe(reportJson(report));
      expect(reportMarkdown(r2)).toBe(reportMarkdown(report));
      expect(reportJson(report)).not.toContain(fx.root);
      expect(reportJson(report)).not.toContain(fx2.root);
    } finally {
      fx2.dispose();
    }
  });
});

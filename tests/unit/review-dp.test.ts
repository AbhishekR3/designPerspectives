/** What dp says beside a row of a design review (Wave 31): found, nothing found, acknowledged, off and switched off, not checked and why, what a check could not tell, findings seen from any part they name, more findings than a page shows, things that are gone, and the project's own findings, which stay as they are. */

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { acknowledgeFinding } from "../../src/core/acknowledgements.js";
import { reviewable, reviewChecker, reviewRules, rulesOfRow, type ReviewNote } from "../../src/core/designReview.js";
import { SHARED_ID } from "../../src/core/findings.js";
import { buildIndex, deleteElement, type Index } from "../../src/core/modelEdits.js";
import type { Workspace } from "../../src/core/workspace.js";
import { RULE_IDS, type RuleId, type RulesChange, type RulesSettings } from "../../src/shared/rules.js";
import { FINDINGS_PER_RULE, REVIEW_FINDINGS_MAX, type DesignReviewCheck, type DesignReviewChoices, type Finding, type ObjectTarget } from "../../src/shared/types.js";
import { box, boxes, calls, flow, line, model, only, outside, queue, rulesAfter, run, store, times, way, type Obj, type Parts } from "./detectorFixture.js";
import { client, ok } from "./helpers.js";
import { at, filesIn, findingsOf, LOOP, PROJECT, projectOf, review, rowFrom, says, start } from "./reviewFixture.js";

// ------------------------------------------------------------------ asking without a project

type From = { type: string; id: string };
const ofRule = (id: RuleId): From => ({ type: "rule", id });
const ofFinding = (f: Finding): From => ({ type: "finding", id: f.id });
const note = (slug: string, ...rules: string[]): ReviewNote => ({ slug, title: slug, kind: "anti-pattern", rules, signs: "", scope: "project" });

interface Asked {
  scope?: ObjectTarget;
  /** The rules of the project: only the default ones unless said. */
  own?: RulesSettings;
  notes?: ReviewNote[];
}

/** What dp says beside rows made from these, in one review. */
function dpSays(what: Parts | Workspace, rows: readonly From[], { scope = PROJECT, own = only("c4-basics"), notes = [] }: Asked = {}): DesignReviewCheck[] {
  const workspace = "model" in what ? what : model(what);
  const noteOf = (slug: string) => notes.find((n) => n.slug === slug);
  const needed = rows.map((r) => rulesOfRow(r, noteOf));
  const check = reviewChecker({ workspace, index: buildIndex(workspace), run: run(workspace, reviewRules(own, needed.flat())), own }, scope);
  return rows.map((from, i) => check(from, needed[i] ?? []));
}
const dpSaysOf = (what: Parts | Workspace, from: From, asked: Asked = {}): DesignReviewCheck => dpSays(what, [from], asked)[0]!;

const changed = (ws: Workspace, change: (idx: Index, ws: Workspace) => void): Workspace => {
  const copy = structuredClone(ws);
  change(buildIndex(copy), copy);
  return copy;
};
/** The model with these findings acknowledged. */
const acknowledged = (ws: Workspace, findings: readonly Finding[]): Workspace =>
  changed(ws, (idx, copy) => {
    for (const f of findings) acknowledgeFinding(copy, idx, f.target, { finding: f.id, reason: "Known.", by: "Ann", date: "2026-12-24" });
  });

const CYCLE = "structure/cycle";
const targetsOf = (c: DesignReviewCheck): string[] => c.findings.map((f) => (f.target.type === "project" ? "project" : f.target.id));

// ------------------------------------------------------------------ the states

describe("what dp says about a rule", () => {
  it("found, with the finding; nothing found, where it looked at everything", () => {
    const found = dpSaysOf(LOOP, ofRule(CYCLE));
    expect(found).toMatchObject({ state: "found", more: 0, reasons: [] });
    expect(targetsOf(found)).toEqual(["a"]);
    expect(dpSaysOf({ ...LOOP, lines: [says("a", "b")] }, ofRule(CYCLE))).toMatchObject({ state: "clear", findings: [], more: 0, reasons: [] });
  });

  it("acknowledged when all it found is, and found while one is open, the open ones first", () => {
    const two = model({ ...LOOP, lines: [...(LOOP.lines ?? []), says("d", "vault"), says("vault", "d")] });
    const loops = dpSaysOf(two, ofRule(CYCLE)).findings;
    expect(loops).toHaveLength(2);
    const [first, second] = loops as [Finding, Finding];
    const some = dpSaysOf(acknowledged(two, [first]), ofRule(CYCLE));
    expect([some.state, some.findings.map((f) => f.id)]).toEqual(["found", [second.id, first.id]]);
    const all = dpSaysOf(acknowledged(two, loops), ofRule(CYCLE));
    expect([all.state, all.findings.map((f) => f.acknowledged?.reason)]).toEqual(["acknowledged", ["Known.", "Known."]]);
  });

  it("a rule that is on, one that runs for the review only, and one that is always on are told apart", () => {
    const rulesOf = (id: RuleId, own?: RulesSettings) => dpSaysOf(LOOP, ofRule(id), own ? { own } : {}).rules;
    expect(rulesOf("descriptions")).toEqual([{ id: "descriptions", state: "on" }]);
    expect(rulesOf(CYCLE)).toEqual([{ id: CYCLE, state: "review-only" }]);
    expect(rulesOf(CYCLE, only("structure"))).toEqual([{ id: CYCLE, state: "on" }]);
    expect(rulesOf("structure/bottleneck")).toEqual([{ id: "structure/bottleneck", state: "on" }]);
    expect(rulesOf("connection/missing-end")).toEqual([{ id: "connection/missing-end", state: "on" }]);
  });

  it("a rule the project switched off stays off: dp does not look, also where its preset is on", () => {
    const off: RulesChange = { overrides: { [CYCLE]: { off: true } } };
    for (const own of [rulesAfter(off), rulesAfter({ presets: { structure: true }, ...off })]) {
      expect(dpSaysOf(LOOP, ofRule(CYCLE), { own })).toEqual({ state: "switched-off", findings: [], more: 0, reasons: [], rules: [{ id: CYCLE, state: "switched-off" }] });
    }
  });

  it("a rule that follows another runs with it, and stays off with it", () => {
    const row = ofRule("data/check-skipped");
    expect(dpSaysOf(LOOP, row)).toMatchObject({ state: "clear", rules: [{ id: "data/check-skipped", state: "on" }] });
    const own = rulesAfter({ overrides: { "data/sensitive-delete": { off: true } } });
    expect(dpSaysOf(LOOP, row, { own })).toMatchObject({ state: "switched-off" });
  });

  it("only the rules the rows need run: nothing else of the project's, and none that is switched off", () => {
    const own = rulesAfter({ presets: { structure: true }, overrides: { "data/not-listed": { off: true } } });
    const settings = reviewRules(own, [CYCLE, "data/not-listed"]);
    const ws = model({ ...LOOP, containers: [...(LOOP.containers ?? []), box("order-manager")] });
    expect(new Set(run(ws, settings).items.map((i) => i.finding.rule))).toEqual(new Set([CYCLE]));
  });

  it("the limits, the lists and the severity a project chose count", () => {
    const chatty = "runtime/chatty-pair";
    const pair: Parts = { containers: boxes("a", "b"), lines: times(3, "a", "b") };
    expect(dpSaysOf(pair, ofRule(chatty)).state).toBe("clear"); // from 5 lines on, as dp has it
    const own = rulesAfter({ overrides: { [chatty]: { severity: "error", params: { from: 3 } } } });
    const found = dpSaysOf(pair, ofRule(chatty), { own });
    expect([found.state, found.findings[0]?.severity, found.rules]).toEqual(["found", "error", [{ id: chatty, state: "review-only" }]]);
  });

  it("not checked, with every reason, where dp could not look at everything; found is found, and says the same", () => {
    // A line with no technology that carries sensitive data: nobody can tell whether it is encrypted.
    const db = store("db", "database", [{ name: "cards", kind: "table", sensitive: true }]);
    const rule = ofRule("security/unencrypted-sensitive");
    const silent: Parts = { containers: [...boxes("api"), db], lines: [line("api", "db", { cards: "R" })] };
    const said = dpSaysOf(silent, rule);
    expect([said.state, said.findings, said.reasons]).toEqual(["not-checked", [], [expect.stringContaining("names no technology, so dp cannot tell whether it encrypts it")]]);
    const both = dpSaysOf({ ...silent, containers: [...boxes("api", "job"), db], lines: [...(silent.lines ?? []), line("job", "db", { cards: "R" }, { technology: "HTTP" })] }, rule);
    expect([both.state, both.findings.length, both.reasons]).toEqual(["found", 1, said.reasons]);
    // The reasons are those of the row's own rules, not of others in the same review.
    const [other] = dpSays(silent, [ofRule(CYCLE), rule]);
    expect(other).toMatchObject({ state: "clear", reasons: [] });
  });
});

describe("what dp says about a row with no rule, or with several", () => {
  it("has no check for a problem of the list without a rule, for a note that names none or is gone, and for a source it does not know", () => {
    const none = { state: "none", findings: [], more: 0, reasons: [], rules: [] };
    const rows: From[] = [
      { type: "list", id: "no-owner" },
      { type: "list", id: "a-key-of-a-newer-dp" },
      { type: "note", id: "silent" },
      { type: "note", id: "gone" },
      { type: "note", id: "odd" },
      { type: "rule", id: "a/rule-of-a-newer-dp" },
      { type: "bmo-proposal", id: "x" },
    ];
    for (const said of dpSays(LOOP, rows, { notes: [note("silent"), note("odd", "not/a-rule", "model-errors")] })) expect(said).toEqual(none);
  });

  it("a row of the list is looked at by its rule", () => {
    const said = dpSaysOf(LOOP, { type: "list", id: "loop" });
    expect([said.state, said.rules]).toEqual(["found", [{ id: CYCLE, state: "review-only" }]]);
  });

  it("a note with several rules has what all of them found; one that is switched off is said, and all of them off is off", () => {
    const notes = [note("mud", CYCLE, "structure/entity-trap", CYCLE)];
    const row = { type: "note", id: "mud" };
    const parts: Parts = { ...LOOP, containers: [...(LOOP.containers ?? []), box("m", {}, { name: "Order Manager" })] };
    const on = dpSaysOf(parts, row, { notes });
    expect([on.state, new Set(on.findings.map((f) => f.rule)), on.rules.map((r) => r.id)]).toEqual(["found", new Set([CYCLE, "structure/entity-trap"]), [CYCLE, "structure/entity-trap"]]);

    const oneOff = rulesAfter({ overrides: { "structure/entity-trap": { off: true } } });
    const why = 'Switched off in this project, so not checked: "Names that say what a box does".';
    const found = dpSaysOf(parts, row, { notes, own: oneOff });
    expect([found.state, found.findings.map((f) => f.rule), found.reasons]).toEqual(["found", [CYCLE], [why]]);
    // Nothing found by the one that ran: not "nothing found", because the other did not look.
    const rest = dpSaysOf({ containers: boxes("a") }, row, { notes, own: oneOff });
    expect([rest.state, rest.findings, rest.reasons]).toEqual(["not-checked", [], [why]]);

    const allOff = rulesAfter({ overrides: { [CYCLE]: { off: true }, "structure/entity-trap": { off: true } } });
    expect(dpSaysOf(parts, row, { notes, own: allOff })).toMatchObject({ state: "switched-off", findings: [], rules: [{ state: "switched-off" }, { state: "switched-off" }] });
  });
});

// ------------------------------------------------------------------ the scope

describe("in the scope of a review", () => {
  it("a loop is found from each of its members and from what holds one, not only from the first; not from elsewhere", () => {
    for (const id of ["a", "b", "c", "shop"]) {
      const said = dpSaysOf(LOOP, ofRule(CYCLE), { scope: at(id) });
      expect([id, said.state, targetsOf(said)]).toEqual([id, "found", ["a"]]);
    }
    for (const id of ["d", "bank", "vault"]) expect(dpSaysOf(LOOP, ofRule(CYCLE), { scope: at(id) }).state, id).toBe("clear");
  });

  it("a loop that goes through a component is found from the container it is in", () => {
    const parts: Parts = {
      containers: [box("a", {}, { components: boxes("a1") }), box("z", {}, { components: boxes("z1") }), ...boxes("d")],
      lines: [says("a1", "z1"), says("z1", "a1")],
    };
    expect(dpSaysOf(parts, ofRule(CYCLE), { scope: at("z") }).state).toBe("found");
    expect(dpSaysOf(parts, ofRule(CYCLE), { scope: at("d") }).state).toBe("clear");
  });

  it.each<[RuleId, "to" | "from" | "both"]>([
    ["structure/many-dependents", "to"],
    ["structure/many-dependencies", "from"],
    ["structure/god-component", "both"],
  ])("%s counts another system as one box, and is found from the container in it that has the line, not from the one beside it", (rule, way) => {
    const numbers = Array.from({ length: 10 }, (_, i) => i);
    const parts: Parts = {
      containers: boxes("hub"),
      systems: numbers.map((i) => box(`s${i}`, {}, { containers: [box(`near${i}`, {}, { components: boxes(`part${i}`) }), box(`beside${i}`)] })),
      // The last one has its line at a component.
      lines: numbers.flatMap((i) => {
        const end = i === 9 ? `part${i}` : `near${i}`;
        return [...(way === "from" ? [] : [says(end, "hub")]), ...(way === "to" ? [] : [says("hub", end)])];
      }),
    };
    for (const id of ["hub", "s0", "near0", "s9", "near9"]) expect([id, dpSaysOf(parts, ofRule(rule), { scope: at(id) }).state]).toEqual([id, "found"]);
    for (const id of ["beside0", "beside9"]) expect([id, dpSaysOf(parts, ofRule(rule), { scope: at(id) }).state]).toEqual([id, "clear"]);
  });

  it("what is about a line is found from both of its ends", () => {
    const parts: Parts = { containers: boxes("a", "b", "d"), lines: times(5, "a", "b") };
    const states = ["a", "b", "d"].map((id) => dpSaysOf(parts, ofRule("runtime/chatty-pair"), { scope: at(id) }).state);
    expect(states).toEqual(["found", "found", "clear"]);
  });

  /** 25 boxes, more than the evidence of a finding has room for: X24 is the last of them. */
  const N = 25;
  const ids = (prefix: string): string[] => Array.from({ length: N }, (_, i) => `${prefix}${i}`);
  const xs = ids("x");
  const LAST = "x24";
  const cards: Obj = store("db", "database", [{ name: "cards", kind: "table", sensitive: true }]);
  const nested = xs.map((x) => box(x, {}, { components: boxes(`${x}-part`) }));
  const toNested = xs.flatMap((x) => [says("far", x), says("far", `${x}-part`)]);
  /** Each person gets to the cards through a container of their own; FAR has nothing to do with them. */
  const readers: Parts = {
    people: boxes(...ids("p")),
    containers: [...boxes(...xs, "far"), cards],
    lines: [...ids("p").map((p, i) => says(p, `x${i}`)), ...xs.map((x) => line(x, "db", { cards: "CRD" }, { technology: "SQL" }))],
  };
  const LARGE: [RuleId, Parts][] = [
    [CYCLE, { containers: boxes(...xs), lines: calls(...xs, "x0") }],
    ["structure/bottleneck", { containers: boxes("hub", ...xs), lines: xs.map((x) => says(x, "hub")) }],
    ["structure/many-dependents", { containers: boxes("hub", ...xs), lines: xs.map((x) => says(x, "hub")) }],
    ["structure/many-dependencies", { containers: boxes("hub", ...xs), lines: xs.map((x) => says("hub", x)) }],
    ["structure/god-component", { containers: boxes("hub", ...xs), lines: xs.flatMap((x) => [says(x, "hub"), says("hub", x)]) }],
    ["structure/too-many-services", { containers: xs.map((x) => box(x, { archType: "service" })) }],
    ["data/several-writers", { containers: [...boxes(...xs), cards], lines: xs.map((x) => line(x, "db", { cards: "C" })) }],
    ["data/shared-database", { containers: [...boxes(...xs), cards], lines: xs.map((x) => line(x, "db", { cards: "C" })) }],
    ["data/nobody-creates", { containers: [...boxes(...xs), cards], lines: xs.map((x) => line(x, "db", { cards: "R" })) }],
    ["runtime/long-chain", { containers: boxes(...xs), lines: calls(...xs), flows: [flow("buy", way(...xs))] }],
    ["runtime/unread-topic", { containers: [...boxes(...xs), queue("bus", "t")], lines: xs.map((x) => line(x, "bus", { t: "C" })) }],
    ["runtime/event-loop", { containers: [...boxes(...xs), queue("bus", ...ids("t"))], lines: xs.map((x, i) => line(x, "bus", { [`t${i}`]: "R", [`t${(i + 1) % N}`]: "C" })) }],
    [
      "c4/mixed-levels",
      {
        containers: [...boxes("far"), ...nested],
        lines: toNested,
        flows: [
          flow(
            "buy",
            toNested.map((l) => `${String(l.sourceId)}--${String(l.destinationId)}`),
          ),
        ],
      },
    ],
  ];

  it.each(LARGE)("%s with more boxes than its evidence names is found from the last of them", (rule, parts) => {
    const whole = dpSaysOf(parts, ofRule(rule));
    expect([whole.state, whole.findings.length]).toEqual(["found", 1]);
    const said = dpSaysOf(parts, ofRule(rule), { scope: at(LAST) });
    expect([said.state, said.findings.map((f) => f.id)]).toEqual(["found", [whole.findings[0]?.id]]);
  });

  it.each<RuleId>(["data/sensitive-readers", "data/sensitive-delete"])("%s names a way for the first people only: found from a box on it, and never clear from another one", (rule) => {
    const ws = model(readers);
    const from = (id: string, what: Workspace = ws) => dpSaysOf(what, ofRule(rule), { scope: at(id) });
    const whole = dpSaysOf(ws, ofRule(rule));
    expect([whole.state, whole.findings.length, whole.reasons]).toEqual(["found", 1, []]);
    for (const id of ["db", "x0", "shop"]) expect([id, from(id).state, from(id).findings.length]).toEqual([id, "found", 1]);
    // The last person goes through X24, and nobody through FAR: dp cannot tell the two apart, and says so.
    for (const id of [LAST, "far"]) expect([id, from(id)]).toEqual([id, { state: "not-checked", findings: [], more: 0, reasons: ['dp could not tell for "DB".'], rules: whole.rules }]);
    // Also once somebody said why it is fine: a person still goes through X24.
    const known = acknowledged(ws, whole.findings);
    expect([from("x0", known).state, from(LAST, known).state, from(LAST, known).reasons]).toEqual(["acknowledged", "not-checked", ['dp could not tell for "DB".']]);
  });

  it("a finding about the project that names nothing is so for every part; one that names something, only for that", () => {
    // Nobody is in the model, and no flow says what happens.
    const parts: Parts = { containers: boxes("a", "b"), lines: [says("a", "b")] };
    for (const rule of ["people", "flows"] as const) {
      const whole = dpSaysOf(parts, ofRule(rule));
      expect([rule, whole.state, whole.findings.map((f) => [f.target.type, f.evidence.filter((e) => e.element)])]).toEqual([rule, "found", [["project", []]]]);
      for (const id of ["shop", "a", "b"]) expect([rule, id, dpSaysOf(parts, ofRule(rule), { scope: at(id) }).findings]).toEqual([rule, id, whole.findings]);
    }
    const many = "structure/too-many-services";
    const services: Parts = { containers: [...xs.map((x) => box(x, { archType: "service" }))], systems: [box("bank", {}, { containers: boxes("vault") })] };
    expect(dpSaysOf(services, ofRule(many), { scope: at(LAST) }).state).toBe("found");
    expect(dpSaysOf(services, ofRule(many), { scope: at("vault") }).state).toBe("clear");
  });

  it("a loop of systems is found from each container and system whose line makes it, not from one beside", () => {
    // SHOP and BANK call each other over containers that do not: WEB calls VAULT, and CORE calls API.
    const parts: Parts = {
      containers: [box("web", {}, { components: boxes("page") }), ...boxes("api", "aside")],
      systems: [box("bank", {}, { containers: boxes("vault", "core", "quiet") }), box("post", {}, { containers: boxes("van") })],
      lines: [says("page", "vault"), says("core", "api"), says("aside", "van")],
    };
    const [loop, ...more] = dpSaysOf(parts, ofRule(CYCLE)).findings;
    expect([more, loop?.target]).toEqual([[], at("shop")]);
    const state = (id: string) => dpSaysOf(parts, ofRule(CYCLE), { scope: at(id) }).state;
    for (const id of ["shop", "bank", "web", "api", "vault", "core"]) expect([id, state(id)]).toEqual([id, "found"]);
    for (const id of ["aside", "quiet", "post", "van"]) expect([id, state(id)]).toEqual([id, "clear"]);
  });

  it("what a check could not tell counts in the scope and beside it, not elsewhere", () => {
    // One container writes the data of a store outside: whether others do is not known, and no reason is given for the whole rule.
    const parts: Parts = {
      containers: boxes("api", "far"),
      systems: [outside("bank", { containers: [store("ledger", "database", ["entries"])] })],
      lines: [line("api", "ledger", { entries: "C" })],
    };
    const row = ofRule("data/several-writers");
    const unsure = 'dp could not tell for "LEDGER".';
    const says_ = (scope: ObjectTarget) => dpSaysOf(parts, row, { scope });
    expect(says_(PROJECT)).toMatchObject({ state: "not-checked", findings: [], reasons: [unsure] });
    for (const id of ["ledger", "bank"]) expect(says_(at(id)), `in the scope: ${id}`).toMatchObject({ state: "not-checked", reasons: [unsure] });
    for (const id of ["api", "shop"]) expect(says_(at(id)), `beside the scope: ${id}`).toMatchObject({ state: "not-checked", reasons: [unsure] });
    expect(says_(at("far")), "elsewhere").toMatchObject({ state: "clear", reasons: [] });
  });

  it("a scope that is gone, or of a kind a later dp reviews, is not checked and says why; what needs no scope is said as before", () => {
    const off = rulesAfter({ overrides: { labels: { off: true } } });
    const [finding] = dpSaysOf(LOOP, ofRule(CYCLE)).findings;
    const rows = [ofRule(CYCLE), ofFinding(finding!), { type: "list", id: "no-owner" }, ofRule("labels")];
    const gone = dpSays(LOOP, rows, { scope: at("old-api"), own: off });
    expect(gone.map((s) => s.state)).toEqual(["not-checked", "found", "none", "switched-off"]);
    expect(gone[0]).toMatchObject({ findings: [], reasons: ['"old-api", which this review is about, is not in the model any more, so there is nothing to check.'] });
    const [later] = dpSays(LOOP, rows, { scope: { type: "relationship", id: "a--b" } });
    expect([later?.state, later?.findings, later?.reasons]).toEqual(["not-checked", [], [expect.stringMatching(/the whole model, a software system or a container only/)]]);
  });
});

// ------------------------------------------------------------------ the row of a finding

describe("what dp says about a finding a row was made from", () => {
  const base = model(LOOP);
  const loop = dpSaysOf(base, ofRule(CYCLE)).findings[0]!;

  it("found while it is there, wherever the scope is, and with the scope gone; acknowledged once it is", () => {
    for (const scope of [PROJECT, at("b"), at("d"), at("gone")]) {
      expect(dpSaysOf(base, ofFinding(loop), { scope })).toMatchObject({ state: "found", findings: [{ id: loop.id }], more: 0, rules: [{ id: CYCLE, state: "review-only" }] });
    }
    expect(dpSaysOf(acknowledged(base, [loop]), ofFinding(loop))).toMatchObject({ state: "acknowledged", findings: [{ id: loop.id, acknowledged: { reason: "Known." } }] });
  });

  it("gone once it was mended, with its target or not, and not found under another finding of the rule", () => {
    const mended = changed(base, (idx) => {
      const b = idx.el("b");
      b.relationships = [];
    });
    expect(dpSaysOf(mended, ofFinding(loop))).toMatchObject({ state: "gone", findings: [], reasons: [] });
    const without = changed(base, (_idx, ws) => void deleteElement(ws, "a"));
    expect(dpSaysOf(without, ofFinding(loop)).state).toBe("gone");
    const another = model({ ...LOOP, lines: [says("d", "vault"), says("vault", "d")] });
    expect(dpSaysOf(another, ofRule(CYCLE)).state).toBe("found");
    expect(dpSaysOf(another, ofFinding(loop))).toMatchObject({ state: "gone", findings: [] });
  });

  it("switched off with its rule, whether it is there or not", () => {
    const own = rulesAfter({ overrides: { [CYCLE]: { off: true } } });
    expect(dpSaysOf(base, ofFinding(loop), { own })).toMatchObject({ state: "switched-off", findings: [] });
  });

  it("not checked, never gone, where dp cannot tell any more", () => {
    const db = store("db", "database", ["orders"]);
    const rule = "data/shared-database";
    const parts: Parts = { containers: [...boxes("api", "job"), db], lines: [line("api", "db", { orders: "C" }), line("job", "db", { orders: "U" })] };
    const shared = dpSaysOf(parts, ofRule(rule)).findings[0]!;
    // The second writer is a whole system now: which of its containers writes is not said.
    const later: Parts = { ...parts, systems: [box("crm", {}, { containers: boxes("core") })], lines: [line("api", "db", { orders: "C" }), line("crm", "db", { orders: "U" })] };
    const said = dpSaysOf(later, ofFinding(shared));
    expect([said.state, said.findings]).toEqual(["not-checked", []]);
    expect(said.reasons[0]).toBe('dp could not tell whether this is still so for "DB".');
  });
});

// ------------------------------------------------------------------ over the API

describe("many findings", () => {
  const many = 130;
  const names = Array.from({ length: many }, (_, i) => `n${String(i).padStart(3, "0")}`);
  const last = names.at(-1)!;

  it("a finding past what the Findings page holds whole is found from its own box, and a row holds twenty and says how many more", async () => {
    const dir = projectOf({ containers: boxes(...names) });
    const c = client(dir);
    const onPage = await findingsOf(c, "descriptions");
    expect(onPage).toHaveLength(FINDINGS_PER_RULE);
    expect(onPage.some((f) => f.target.type === "element" && f.target.id === last)).toBe(false);

    const own = rowFrom(await start(c, { scope: at(last), rules: ["descriptions"] }), "descriptions").dp;
    expect([own.state, own.more, targetsOf(own)]).toEqual(["found", 0, [last]]);
    const whole = rowFrom(await start(c, { rules: ["descriptions"] }), "descriptions").dp;
    // The containers and the system they are in.
    expect([whole.state, whole.findings.length, whole.more]).toEqual(["found", REVIEW_FINDINGS_MAX, many + 1 - REVIEW_FINDINGS_MAX]);
    expect(REVIEW_FINDINGS_MAX).toBe(20);
  });
});

describe("the project's own findings and rules", () => {
  it("are the same before a review was read and after it, on the page and on the disk", async () => {
    const dir = projectOf(LOOP, { overrides: { "structure/bottleneck": { off: true } } });
    const c = client(dir);
    const before = await ok(c.get("/api/findings"));
    const settings = (await ok(c.get("/api/state"))).rulesSettings;
    const made = await start(c, { list: true, rules: [CYCLE, "structure/bottleneck", "descriptions"] });
    expect(rowFrom(made, "loop").dp).toMatchObject({ state: "found", rules: [{ state: "review-only" }] });
    expect(rowFrom(made, "structure/bottleneck").dp.state).toBe("switched-off");
    const files = filesIn(dir);
    expect(await review(c, made.review.id)).toEqual(made);
    expect(await ok(c.get("/api/findings"))).toEqual(before);
    expect((await ok(c.get("/api/state"))).rulesSettings).toEqual(settings);
    expect(filesIn(dir)).toEqual(files);
    // What a rule that is off found for the review only is not there to acknowledge.
    const [loop] = rowFrom(made, "loop").dp.findings;
    expect((await c.post("/api/findings/acknowledge", { finding: loop!.id, reason: "Known." })).status).toBe(404);
    expect(filesIn(dir)).toEqual(files);
  });

  it("acknowledging a finding of a rule that is on shows beside the row, and leaves the person's verdict alone", async () => {
    const c = client(projectOf(LOOP, { presets: { structure: true } }));
    const [loop] = await findingsOf(c, CYCLE);
    const made = await start(c, { findings: [loop!.id], rules: [CYCLE] });
    const row = rowFrom(made, CYCLE);
    await ok(c.patch(`/api/checklist/${row.item.id}`, { verdict: "not-found", answer: "I do not see it" }));
    await ok(c.post("/api/findings/acknowledge", { finding: loop!.id, reason: "Known." }));
    const after = await review(c, made.review.id);
    for (const id of [loop!.id, CYCLE]) expect(rowFrom(after, id).dp).toMatchObject({ state: "acknowledged", findings: [{ id: loop!.id }] });
    expect(rowFrom(after, CYCLE).item).toMatchObject({ status: "done", verdict: "not-found", answer: "I do not see it" });
    expect(rowFrom(after, loop!.id).item).toMatchObject({ status: "open" });
  });
});

describe("a model that changed under a review", () => {
  it("marks a row whose object is gone and a scope that is gone, and says that nothing was checked", async () => {
    const dir = projectOf(LOOP, { presets: { structure: true } });
    const c = client(dir);
    const [loop] = await findingsOf(c, CYCLE);
    const whole = await start(c, { findings: [loop!.id] });
    const part = await start(c, { scope: at("a"), rules: [CYCLE] });
    expect([whole.rows[0]?.item.missing, part.review.name, part.review.missing]).toEqual([undefined, "A", undefined]);
    await ok(c.post("/api/elements/delete", { ids: ["a"] }));
    const [row] = (await review(c, whole.review.id)).rows;
    expect([row?.item.missing, row?.dp.state, row?.item.text]).toEqual([true, "gone", loop!.title]);
    const left = await review(c, part.review.id);
    expect(left.review).toMatchObject({ name: "a", missing: true, where: "here" });
    expect(left.rows[0]?.dp).toMatchObject({ state: "not-checked", reasons: [expect.stringContaining('"a", which this review is about, is not in the model any more')] });
    // It can still be answered, and deleted.
    await ok(c.patch(`/api/checklist/${left.rows[0]!.item.id}`, { verdict: "cannot-tell" }));
    await ok(c.delete(`/api/reviews/${part.review.id}`));
  });

  it("with two objects that share an ID a review is read and says that it was not checked, and none is started", async () => {
    const dir = projectOf(LOOP);
    const c = client(dir);
    const made = await start(c, { scope: at("b"), list: true });
    const file = path.join(dir, "architecture", "workspace.json");
    const ws = JSON.parse(fs.readFileSync(file, "utf-8")) as { model: { softwareSystems: { containers: Obj[] }[] } };
    const containers = ws.model.softwareSystems[0]!.containers;
    containers.push({ ...containers[1]!, name: "Twin", relationships: [] });
    fs.writeFileSync(file, JSON.stringify(ws));
    const c2 = client(dir);
    const read = await review(c2, made.review.id);
    expect(rowFrom(read, "loop").dp).toMatchObject({ state: "not-checked", findings: [], reasons: [SHARED_ID] });
    expect(rowFrom(read, "no-owner").dp.state).toBe("none");
    const before = filesIn(dir);
    for (const r of [await c2.get("/api/reviews/choices"), await c2.post("/api/reviews", { scope: PROJECT, list: true })]) {
      expect([r.status, r.json().detail]).toEqual([409, expect.stringContaining(SHARED_ID)]);
    }
    expect(filesIn(dir)).toEqual(before);
  });
});

describe("every rule that can be a row", () => {
  it("gives an answer in a small model and never says that nothing was found beside a reason", async () => {
    const c = client(projectOf(LOOP));
    const { rules } = (await ok(c.get("/api/reviews/choices"))) as DesignReviewChoices;
    expect(rules.map((r) => r.id)).toEqual(RULE_IDS.filter(reviewable));
    const made = await start(c, { rules: rules.map((r) => r.id) });
    expect(made.rows).toHaveLength(rules.length);
    for (const { dp, item } of made.rows) {
      const { id } = item.review!.from;
      expect(
        dp.rules.map((r) => r.id),
        id,
      ).toEqual([id]);
      expect(["none", "gone", "switched-off"], id).not.toContain(dp.state);
      if (dp.state === "clear") expect(dp.reasons, id).toEqual([]);
      if (dp.state === "not-checked") expect(dp.reasons.length, id).toBeGreaterThan(0);
      if (dp.state === "found") expect(dp.findings.length, id).toBeGreaterThan(0);
    }
  });
});

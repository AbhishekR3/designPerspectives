/** The rules of the preset "C4 basics" (Wave 8, MOD-16): what each one finds and leaves alone, its one line in `dp check`, a copy from the shared catalog, and that the checklist's items with the same rule fail for the same objects. */

import { describe, expect, it } from "vitest";
import { findingId } from "../../src/core/ackData.js";
import { emptySidecar } from "../../src/core/designPerspectivesFile.js";
import { checkLines, finish, statesOf, type FindingsRun } from "../../src/core/findings.js";
import { buildIndex, CATALOG_KEY } from "../../src/core/modelEdits.js";
import { checkRules } from "../../src/core/rules/checklist.js";
import { ruleContext } from "../../src/core/rules/context.js";
import { runRules } from "../../src/core/rules/index.js";
import { toWorkspace, type Workspace } from "../../src/core/workspace.js";
import { DEFAULT_RULES, type RuleId } from "../../src/shared/rules.js";
import type { Finding } from "../../src/shared/types.js";

type Obj = Record<string, unknown>;
/** An element with every field filled in, unless `more` says otherwise. */
const el = (id: string, more: Obj = {}): Obj => ({ id, name: id.toUpperCase(), description: "Does a thing.", technology: "TypeScript", ...more });
const line = (sourceId: string, destinationId: string, more: Obj = {}): Obj => ({ id: `${sourceId}--${destinationId}`, sourceId, destinationId, description: "Calls", technology: "HTTPS", ...more });
/** A flow over these lines, one step each. */
const flow = (key: string, title: string, ...ids: string[]): Obj => ({ key, title, elements: [], relationships: ids.map((id, i) => ({ id, order: String(i + 1) })) });

/** Software systems with their containers and components, and the lines: each at its source, as the file has them. */
function model(systems: Obj[], lines: Obj[] = [], over: { people?: Obj[]; flows?: Obj[] } = {}): Workspace {
  const withLines = (e: Obj): Obj => ({
    ...e,
    relationships: lines.filter((l) => l.sourceId === e.id),
    ...(e.containers ? { containers: (e.containers as Obj[]).map(withLines) } : {}),
    ...(e.components ? { components: (e.components as Obj[]).map(withLines) } : {}),
  });
  return toWorkspace({ name: "C4", model: { people: (over.people ?? []).map(withLines), softwareSystems: systems.map(withLines) }, views: { dynamicViews: over.flows ?? [] } });
}

function run(ws: Workspace, hidden?: ReadonlySet<string>): FindingsRun {
  const index = buildIndex(ws);
  const results = runRules(ruleContext({ workspace: ws, index, decisions: [], tagGroups: [], review: { problem: "Not here." }, state: statesOf(DEFAULT_RULES) }));
  return finish(results, { workspace: ws, index, hidden });
}
const of = (r: FindingsRun, rule: RuleId): Finding[] => r.items.map((i) => i.finding).filter((f) => f.rule === rule);
const targets = (r: FindingsRun, rule: RuleId): string[] => of(r, rule).map((f) => (f.target.type === "project" ? "project" : f.target.id));
const linesOf = (r: FindingsRun): string[] => checkLines(r.items, "warning");

/** Two containers with components in one system, a container in a second, and a system outside: every field filled in. */
const boxes = (over: Record<string, Obj> = {}): Obj[] => {
  const e = (id: string, more: Obj = {}): Obj => el(id, { ...more, ...over[id] });
  return [
    e("shop", { containers: [e("api", { components: [e("cart"), e("price")] }), e("db", { components: [e("rows")] })] }),
    e("bank", { containers: [e("gate")] }),
    e("mail", { location: "External" }),
  ];
};
/** Lines that reach each of those boxes, so that none is on its own (rules-c4-unconnected.test.ts has that rule). */
const JOINED = [line("cart", "gate"), line("price", "rows"), line("rows", "mail")];
const EMPTY = { description: "", technology: "" };

describe("empty fields of a box", () => {
  it("nothing is found where every field says something, TBD too", () => {
    const all = Object.fromEntries(["shop", "api", "cart", "price", "db", "rows", "bank", "gate", "mail"].map((id) => [id, { description: "TBD", technology: "tbd" }]));
    const r = run(model(boxes(all), [...JOINED, line("ana", "api")], { people: [el("ana", { technology: undefined })] }));
    expect(r).toEqual({ items: [], stale: [], notChecked: [], skipped: [] });
  });

  it("a description is asked of every kind, a technology of containers and components only; white space is empty", () => {
    const gone = Object.fromEntries(["shop", "api", "cart", "mail"].map((id) => [id, { description: " \n ", technology: "  " }]));
    const r = run(model(boxes(gone), [], { people: [el("ana", { description: undefined, technology: undefined })] }));
    expect(targets(r, "descriptions").sort()).toEqual(["ana", "api", "cart", "mail", "shop"]);
    expect(targets(r, "technology").sort()).toEqual(["api", "cart"]);
    const f = of(r, "technology").find((x) => x.target.type === "element" && x.target.id === "api")!;
    expect(f).toMatchObject({ id: findingId("technology", { type: "element", id: "api" }, []), severity: "warning", class: "computed", title: '"API" has no technology' });
    expect(f.evidence).toEqual([{ element: "api", fact: "no technology" }]);
  });

  it("a linked copy is told where its text comes from: the shared catalog, not here", () => {
    const linked = { ...EMPTY, properties: { [CATALOG_KEY]: "api" } };
    const r = run(model(boxes({ api: linked, db: EMPTY })));
    const detail = (id: string): string => of(r, "descriptions").find((f) => f.target.type === "element" && f.target.id === id)!.detail;
    expect(detail("api")).toContain("shared catalog");
    expect(detail("db")).not.toContain("catalog");
  });
});

describe("what a line says", () => {
  const labels: [string | undefined, boolean][] = [
    [undefined, true],
    ["", true],
    ["Uses", true],
    [" uses ", true],
    ["Uses 2", true],
    ["Uses 17", true],
    ["Uses the API", false],
    ["Reads", false],
    ["TBD", false],
  ];
  it.each(labels)("the label %j is found: %s", (description, found) => {
    expect(targets(run(model(boxes(), [line("api", "db", { description })])), "labels")).toEqual(found ? ["api--db"] : []);
  });

  it("names the line, what it says now, and both its ends", () => {
    const [f] = of(run(model(boxes(), [line("api", "db", { description: "Uses 2" })])), "labels");
    expect(f).toMatchObject({ id: findingId("labels", { type: "relationship", id: "api--db" }, []), title: 'The line "API → DB" says only "Uses 2"' });
    expect(f!.evidence).toEqual([{ fact: "Label: Uses 2" }, { element: "api" }, { element: "db" }]);
    expect(of(run(model(boxes(), [line("api", "db", { description: "" })])), "labels")[0]!.title).toBe('The line "API → DB" has no label');
  });
});

describe("the technology of a line", () => {
  const cases: [string, string, string, boolean][] = [
    ["two containers", "api", "db", true],
    ["a component and another container", "cart", "db", true],
    ["components of two containers", "cart", "rows", true],
    ["containers of two systems", "api", "gate", true],
    ["two components of one container", "cart", "price", false],
    ["a person and a container", "ana", "api", false],
    ["a container and a whole system", "api", "mail", false],
    ["two systems", "shop", "mail", false],
    ["a container and an end that is not in the model", "api", "nowhere", false],
  ];
  it.each(cases)("between %s (%s → %s) is asked for: %s", (_, from, to, asked) => {
    const ws = model(boxes(), [line(from, to, { technology: "" })], { people: [el("ana")] });
    expect(targets(run(ws), "c4/line-technology")).toEqual(asked ? [`${from}--${to}`] : []);
  });

  it("is not asked for once the line names one", () => {
    expect(targets(run(model(boxes(), [line("api", "db", { technology: "SQL" })])), "c4/line-technology")).toEqual([]);
  });
});

describe("a flow on two levels", () => {
  const LINES = [line("ana", "api"), line("cart", "rows"), line("api", "db"), line("ana", "shop"), ...JOINED];
  const people = [el("ana")];

  it("shows a box and something inside it", () => {
    const r = run(model(boxes(), LINES, { people, flows: [flow("flow-buy", "Buy", "ana--api", "cart--rows"), flow("flow-pay", "Pay", "ana--api", "api--db")] }));
    expect(of(r, "c4/mixed-levels")).toMatchObject([
      {
        id: findingId("c4/mixed-levels", { type: "diagram", id: "flow-buy" }, []),
        target: { type: "diagram", id: "flow-buy" },
        title: 'Flow "Buy" shows "API" and "CART", which is inside it',
        evidence: [
          { element: "api", fact: "in the flow" },
          { element: "cart", fact: "in the flow, and inside it" },
        ],
      },
    ]);
    expect(linesOf(r)).toEqual(['Flow "Buy" shows "API" and "CART", which is inside it: take its steps from one level.']);
  });

  it("is one finding, however many boxes it mixes", () => {
    const r = run(model(boxes(), LINES, { people, flows: [flow("flow-buy", "Buy", "ana--shop", "api--db", "cart--rows")] }));
    expect(of(r, "c4/mixed-levels")).toHaveLength(1);
    // The shop with api, cart, db and rows; api with cart; db with rows.
    expect(linesOf(r)).toEqual([expect.stringContaining(" (and 5 more pairs like that): take its steps from one level.")]);
  });
});

describe("in dp check", () => {
  it("each rule has one line: how many, the first three, and where the rest are", () => {
    const gone = Object.fromEntries(["shop", "api", "cart", "price", "db"].map((id) => [id, EMPTY]));
    const r = run(model(boxes(gone), [line("api", "db", { description: "Uses", technology: "" })]));
    const rest = "The Findings page and `dp check --json` list them all.";
    expect(linesOf(r)).toEqual([
      `5 elements have no description: SHOP, API, CART and 2 more. ${rest}`,
      `4 containers and components have no technology: API, CART, PRICE and 1 more. ${rest}`,
      '1 line has no label or only "Uses": API → DB.',
      "1 line between containers has no technology: API → DB.",
      `7 boxes have no line: SHOP, CART, PRICE and 4 more. ${rest}`,
    ]);
  });

  it("one is counted in the words for one, and several in those for several", () => {
    expect(linesOf(run(model(boxes({ api: EMPTY }), JOINED)))).toEqual(["1 element has no description: API.", "1 container or component has no technology: API."]);
    const two = run(model(boxes(), [line("api", "db", EMPTY), line("api", "gate", EMPTY), ...JOINED]));
    expect(linesOf(two)).toEqual(['2 lines have no label or only "Uses": API → DB, API → GATE.', "2 lines between containers have no technology: API → DB, API → GATE."]);
  });

  it("no finding is left that shows a name the reader may not see", () => {
    const flows = [flow("flow-buy", "Buy", "ana--api", "cart--db")];
    const ws = model(boxes({ api: EMPTY, cart: EMPTY }), [line("ana", "api", EMPTY), line("cart", "db", EMPTY), ...JOINED], { people: [el("ana")], flows });
    // Two boxes without two fields each, two labels, one technology of a line, and the flow.
    expect(run(ws).items).toHaveLength(8);
    expect(run(ws, new Set(["api"])).items).toEqual([]);
  });
});

describe("the checklist's items with the same rule", () => {
  it("fail for the same objects, and pass when nothing is found", () => {
    const rules = ["descriptions", "technology", "labels"] as const;
    const check = (ws: Workspace) => checkRules(rules, { workspace: ws, sidecar: emptySidecar(), decisions: [], root: "/nonexistent", modelDir: "/nonexistent", draftIds: [] });
    const bad = model(boxes({ api: EMPTY, mail: EMPTY }), [line("api", "db", { description: "Uses 2" }), line("api", "gate", { description: "Pays" })]);
    for (const rule of rules) {
      const { ids, passing, count } = check(bad)[rule]!;
      expect([passing, count], rule).toEqual([false, ids.length]);
      expect(ids, rule).toEqual(targets(run(bad), rule));
      expect(check(model(boxes()))[rule]!.passing, rule).toBe(true);
    }
  });
});

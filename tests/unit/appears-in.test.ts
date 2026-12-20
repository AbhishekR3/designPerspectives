/** "Appears in" (Wave 27, MOD-08): `appearsInIndex` (src/shared/appearsIn.ts) compared with what `compute()` and `diagram()` of src/core/diagrams.ts draw, in both directions, for every listed diagram and flow of the demo, its sample draft, the demo hub, a generated model and a hand-made edge model. */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { compute, diagram, diagramList, parseKey } from "../../src/core/diagrams.js";
import { flowDiagram, listFlows } from "../../src/core/flows.js";
import { buildIndex, elementSummary, relationshipSummary } from "../../src/core/modelEdits.js";
import { toWorkspace, type Workspace } from "../../src/core/workspace.js";
import { appearsInIndex } from "../../src/shared/appearsIn.js";
import { largeWorkspace, scaleFactor, SIZE_L, SIZE_M } from "./largeModel.js";

const ROOT = path.resolve(__dirname, "..", "..");
const readWs = (rel: string): Workspace => toWorkspace(JSON.parse(fs.readFileSync(path.join(ROOT, rel), "utf-8")));

function stateOf(ws: Workspace) {
  const idx = buildIndex(ws);
  return {
    idx,
    state: {
      elements: [...idx.elements.keys()].map((e) => elementSummary(idx, e)),
      relationships: [...idx.relationships.values()].map(relationshipSummary),
      diagrams: diagramList(ws),
      flows: listFlows(ws),
    },
  };
}

type Sig = string; // "box" | "own:<edgeId>" | "derived:<edgeId>" | "connector"
const LEVEL_ORDER: Record<string, number> = { landscape: 0, context: 1, container: 2, component: 3, connector: 4, flow: 5 };

/** Every difference between the index and what core draws; empty means they agree. */
function crossCheck(
  ws: Workspace,
  opts: { viaDiagram: boolean },
): { problems: string[]; counts: { diagrams: number; flows: number; boxes: number; lines: number }; state: ReturnType<typeof stateOf>["state"] } {
  const { idx, state } = stateOf(ws);
  const look = appearsInIndex(state);
  const problems: string[] = [];
  const expected = new Map<string, Map<string, Sig>>();
  const put = (id: string, key: string, sig: Sig) => {
    if (!expected.has(id)) expected.set(id, new Map());
    const inner = expected.get(id)!;
    if (inner.has(key) && inner.get(key) !== sig) problems.push(`${id} on ${key} twice in core: ${inner.get(key)} and ${sig}`);
    inner.set(key, sig);
  };
  const titles = new Map<string, { title: string; level: string }>();
  let diagrams = 0;
  let flows = 0;
  for (const info of state.diagrams) {
    if (info.level === "code") continue; // code diagrams are left out
    titles.set(info.key, { title: info.title, level: info.level });
    diagrams++;
    if (info.level === "connector") {
      const d = diagram(ws, info.key)!;
      for (const n of d.nodes) if (n.kind !== "stage") put(n.id, info.key, "box");
      for (const e of d.edges) {
        if (e.relationshipIds.length !== 1 || e.relationshipIds[0] !== info.scope) problems.push(`connector edge ${e.id} is not of ${info.scope}`);
        put(info.scope!, info.key, "connector");
      }
      continue;
    }
    const ref = parseKey(info.key)!;
    const [nodes, edges] = compute(idx, ref);
    for (const n of nodes) put(n, info.key, "box");
    for (const e of edges) {
      if (e.derived) for (const rid of e.relationshipIds) put(rid, info.key, `derived:${e.id}`);
      else put(e.id, info.key, `own:${e.id}`);
    }
    if (opts.viaDiagram) {
      // What the API serves for this key has the same nodes and lines as compute().
      const d = diagram(ws, info.key)!;
      const a = JSON.stringify([nodes, edges.map((e) => [e.id, e.relationshipIds])]);
      const b = JSON.stringify([d.nodes.map((n) => n.id), d.edges.map((e) => [e.id, e.relationshipIds])]);
      if (a !== b) problems.push(`compute() and diagram() differ on ${info.key}`);
    }
  }
  const seen = new Set<string>();
  for (const f of state.flows) {
    if (seen.has(f.key)) continue; // of two flows with one key only the first is drawn
    seen.add(f.key);
    if (diagram(ws, f.key)) continue; // a flow named like a static diagram is not drawn: the static diagram is
    const d = flowDiagram(ws, f.key)!;
    titles.set(f.key, { title: f.title, level: "flow" });
    flows++;
    for (const n of d.nodes) put(n.id, f.key, "box");
    for (const e of d.edges) put(e.id, f.key, `own:${e.id}`);
  }
  let boxes = 0;
  let lines = 0;
  for (const m of expected.values())
    for (const s of m.values()) {
      if (s === "box") boxes++;
      else lines++;
    }

  const got = new Map<string, Map<string, Sig>>();
  let indexBoxes = 0;
  let indexLines = 0;
  const collator = new Intl.Collator("en");
  const read = (id: string, isElement: boolean) => {
    const list = look(id);
    const inner = new Map<string, Sig>();
    for (const x of list) {
      if (inner.has(x.key)) problems.push(`${id} lists ${x.key} twice`);
      const sig = isElement ? (x.line ? "line-on-an-element" : "box") : x.line ? `${x.line.own ? "own" : "derived"}:${x.line.edgeId}` : "connector";
      if (!isElement && x.line?.own && x.line.edgeId !== id) problems.push(`own line of ${id} names ${x.line.edgeId}`);
      inner.set(x.key, sig);
      if (isElement) indexBoxes++;
      else indexLines++;
      const t = titles.get(x.key);
      if (!t || t.title !== x.title || t.level !== x.level) problems.push(`${id}: title or level of ${x.key} is wrong`);
    }
    for (let i = 1; i < list.length; i++) {
      const a = list[i - 1]!;
      const b = list[i]!;
      const c = LEVEL_ORDER[a.level]! - LEVEL_ORDER[b.level]! || collator.compare(a.title, b.title) || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0);
      if (c >= 0) problems.push(`${id}: ${a.key} is listed before ${b.key} but should not be`);
    }
    if (inner.size) got.set(id, inner);
  };
  for (const e of state.elements) read(e.id, true);
  for (const r of state.relationships) read(r.id, false);

  for (const id of new Set([...expected.keys(), ...got.keys()])) {
    const a = expected.get(id) ?? new Map<string, Sig>();
    const b = got.get(id) ?? new Map<string, Sig>();
    for (const [k, s] of a) if (b.get(k) !== s) problems.push(`core has ${id} on ${k} as ${s}, the index ${b.get(k) ?? "nothing"}`);
    for (const [k, s] of b) if (!a.has(k)) problems.push(`the index has ${id} on ${k} as ${s}, core nothing`);
  }
  if (boxes !== indexBoxes) problems.push(`boxes: core ${boxes}, index ${indexBoxes}`);
  if (lines !== indexLines) problems.push(`lines: core ${lines}, index ${indexLines}`);
  return { problems, counts: { diagrams, flows, boxes, lines }, state };
}

const HUB = ["catalog", "onboarding", "payments"].map((p) => `demo/hub/${p}/architecture/workspace.json`);
const DEMO = ["demo/workspace.json", "demo/drafts/tell-customers-when-a-payment-is-held/workspace.json", "demo/drafts/tell-customers-when-a-payment-is-held/base/workspace.json"];

describe("the index agrees with core, both directions", () => {
  it.each([...DEMO, ...HUB])("%s", (rel) => {
    const r = crossCheck(readWs(rel), { viaDiagram: true });
    expect(r.problems).toEqual([]);
    expect(r.counts.boxes).toBeGreaterThan(0);
  });

  it("the demo draws boxes, lines, connector diagrams and flows", () => {
    const r = crossCheck(readWs("demo/workspace.json"), { viaDiagram: true });
    expect(r.counts.diagrams).toBeGreaterThan(10);
    expect(r.counts.flows).toBeGreaterThan(0);
    expect(r.counts.lines).toBeGreaterThan(r.counts.flows);
    expect(r.state.diagrams.some((d) => d.level === "connector")).toBe(true);
  });

  it("the hand-made edge model: a merged line, a system-level line, a person, an external system, nested components, a connector diagram and a flow", () => {
    const ws = toWorkspace(JSON.parse(fs.readFileSync(path.join(ROOT, "tests", "fixtures", "appears-in-edge.json"), "utf-8")));
    const r = crossCheck(ws, { viaDiagram: true });
    expect(r.problems).toEqual([]);
    expect(r.counts.flows).toBeGreaterThanOrEqual(2);
    expect(r.state.diagrams.some((d) => d.level === "connector")).toBe(true);
    const look = appearsInIndex(r.state);
    // A person and an external system are boxes on the landscape.
    expect(look("p").map((a) => a.key)).toContain("landscape");
    expect(look("x").map((a) => a.key)).toContain("landscape");
    // A flow lists the relationships of its steps as lines of their own, once.
    const buy = look("k1--k3").filter((a) => a.key === "flow-buy");
    expect(buy).toHaveLength(1);
    expect(buy[0]!.line).toEqual({ edgeId: "k1--k3", own: true });
    // A line drawn only as part of a derived line says so.
    const derived = look("c1a--c1b")
      .concat(look("k1--k3"))
      .filter((a) => a.line && !a.line.own);
    expect(derived.length).toBeGreaterThan(0);
    for (const a of derived) expect(a.line!.edgeId).toMatch(/^derived:/);
    // A relationship with a connector diagram lists it with no line.
    const connector = look("k2b--k3").find((a) => a.level === "connector");
    expect(connector).toBeDefined();
    expect(connector!.line).toBeUndefined();
    // Nothing is listed for an unknown ID, and code diagrams are never listed.
    expect(look("no-such-id")).toEqual([]);
    for (const e of r.state.elements) for (const a of look(e.id)) expect(a.level).not.toBe("code");
  });

  it("SIZE_M, by compute() for every diagram", () => {
    const r = crossCheck(largeWorkspace(SIZE_M), { viaDiagram: false });
    expect(r.problems).toEqual([]);
    expect(r.counts.diagrams).toBeGreaterThan(100);
  });

  it("SIZE_L, by compute() for every diagram", () => {
    const r = crossCheck(largeWorkspace(SIZE_L), { viaDiagram: false });
    expect(r.problems).toEqual([]);
  }, 120_000);
});

describe("speed", () => {
  it("builds the index of SIZE_L within 200 ms × the scale factor", () => {
    const { state } = stateOf(largeWorkspace(SIZE_L));
    appearsInIndex(state); // warm-up
    const times: number[] = [];
    for (let i = 0; i < 5; i++) {
      const t = performance.now();
      const look = appearsInIndex(state);
      look(state.elements[0]!.id);
      times.push(performance.now() - t);
    }
    expect(Math.min(...times)).toBeLessThan(200 * scaleFactor);
  }, 60_000);
});

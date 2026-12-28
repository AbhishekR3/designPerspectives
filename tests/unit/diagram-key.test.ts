/** The key of a diagram and the heading of a downloaded picture (ui/src/common/diagramKey.ts): a row for what is drawn and none for what is not (MOD-15). */
import { describe, expect, test } from "vitest";
import { diagramKey, drawnParts, keyDots, linesDrawn, localDay, pictureHeading, type BoxDecor, type HeadingInput, type KeyInput } from "../../ui/src/common/diagramKey.js";
import type { KeyRow } from "../../ui/src/common/keyTypes.js";
import { CONNECTION_LOOK, KIND_HUE, pipelineColor } from "../../ui/src/lineColours.js";
import { ENUMS } from "../../src/core/modelEdits.js";
import type { AppState, Diagram, DiagramEdge, DiagramNode } from "../../src/shared/types.js";

const box = (id: string, over: Partial<DiagramNode> = {}) =>
  ({ id, name: id, kind: "container", archType: "", external: false, style: {}, technologies: [], tags: {}, characteristics: [], notes: "", sensitivityLevel: null, ...over }) as DiagramNode;
const edge = (id: string, over: Partial<DiagramEdge> = {}) =>
  ({
    id,
    source: "a",
    target: "b",
    kind: "",
    technologies: [],
    stageCount: 0,
    derived: false,
    relationshipIds: [id],
    sensitivityLevel: null,
    hasNotes: false,
    style: {},
    conditions: { chips: [], flags: [], plain: true },
    ...over,
  }) as DiagramEdge;
const diagram = (nodes: DiagramNode[], edges: DiagramEdge[] = [], over: Partial<Diagram> = {}) =>
  ({
    key: "containers-shop",
    level: "container",
    c4: "C2",
    title: "Shop — containers",
    breadcrumb: [],
    boundary: { id: "shop", name: "Shop", kind: "softwareSystem" },
    nodes,
    edges,
    ...over,
  }) as Diagram;
const state = (over: Partial<AppState> = {}) =>
  ({
    workspace: { name: "Web shop", description: "" },
    model: { ref: "main", title: "Main model" },
    compare: null,
    elements: [],
    relationships: [],
    tagGroups: [
      {
        name: "Tier",
        values: [
          { name: "Core", color: "#22c55e" },
          { name: "Edge", color: "#ef4444" },
        ],
      },
    ],
    enums: ENUMS,
    ...over,
  }) as unknown as AppState;

const PLAIN: BoxDecor = { hidden: false, outOfFocus: false, costLabel: null, overlay: null };
type More = Partial<Omit<KeyInput, "diagram" | "drawn">> & { decorate?: (n: DiagramNode) => Partial<BoxDecor>; lineFilter?: Parameters<typeof drawnParts>[2] };
function key(d: Diagram, { decorate = () => ({}), lineFilter = "all", ...more }: More = {}): KeyRow[] {
  const drawn = drawnParts(d, (n) => ({ ...PLAIN, ...decorate(n) }), lineFilter);
  return diagramKey({
    diagram: d,
    drawn,
    colourful: true,
    relKinds: new Map(),
    lens: { visibleSections: ["sensitive", "cost", "characteristics", "notes"] },
    overlay: null,
    state: state(),
    flowStep: null,
    onlyHereSteps: null,
    contracts: null,
    ...more,
  });
}
const ids = (rows: KeyRow[]) => rows.map((r) => r.id);
const row = (rows: KeyRow[], id: string) => rows.find((r) => r.id === id);
const two = [box("a"), box("b")];

describe("what is drawn", () => {
  test("boxes that no filter hides, and the lines between them that the line filter keeps", () => {
    const flag = { chips: ["x = on"], flags: ["x"], plain: false };
    const d = diagram([...two, box("c"), box("f", { kind: "file" })], [edge("1"), edge("2", { target: "c" }), edge("3", { conditions: flag })]);
    const drawn = drawnParts(d, (n) => ({ ...PLAIN, hidden: n.id === "c" || n.id === "f" }), "plain");
    expect(drawn.boxes.map((b) => b.node.id)).toEqual(["a", "b"]);
    expect(drawn.lines.map((e) => e.id)).toEqual(["1"]);
    expect(drawn).toMatchObject({ hiddenBoxes: 1, hiddenFiles: 1, hiddenLines: 1 });
    expect(linesDrawn(d.edges, new Set(["a", "b"]), "with")).toMatchObject({ lines: [d.edges[2]], filtered: 1 });
  });
  test("what is hidden adds no row", () => {
    const d = diagram([...two, box("c", { kind: "component", archType: "database" })], [edge("1", { target: "c", kind: "batch" })]);
    expect(ids(key(d))).toEqual(["kind-container", "kind-component", "symbol-database", "line-batch", "line-arrow"]);
    expect(ids(key(d, { decorate: (n) => ({ hidden: n.id === "c" }) }))).toEqual(["kind-container"]);
  });
});

describe("boxes", () => {
  test("a kind has its tint, and the plain card with the colours off or covered", () => {
    const tinted = row(key(diagram(two)), "kind-container")!.sample;
    expect(tinted).toMatchObject({ type: "box", icon: "container", iconColor: KIND_HUE.container });
    const covered = diagram([box("a", { style: { fill: "#123456" } })]);
    const plain = { fill: "#1c1f24", stroke: "#3a3f47" };
    expect(row(key(covered), "kind-container")!.sample).toMatchObject({ ...plain, iconColor: KIND_HUE.container });
    expect(row(key(diagram(two), { colourful: false }), "kind-container")!.sample).toMatchObject(plain);
    expect(tinted).not.toMatchObject(plain);
  });
  test("external, and outside the code shown", () => {
    expect(row(key(diagram([box("a", { kind: "softwareSystem", external: true })])), "external")!.sample).toMatchObject({ dash: "6 4" });
    expect(ids(key(diagram([box("a", { kind: "softwareSystem", external: true, style: { stroke: "#ff0000" } })])))).not.toContain("external");
    expect(ids(key(diagram([box("f", { kind: "file", archType: "document" }), box("a", { outside: true })], [], { level: "code" })))).toEqual(["kind-container", "kind-file", "outside"]);
  });
  test("a symbol by the name of its list; none for the plain box, a person, and what stages and files always are", () => {
    const rows = key(diagram([box("a", { archType: "queue" }), box("b", { archType: "box" }), box("p", { kind: "person", archType: "web" }), box("s", { kind: "stage", archType: "pipeline" })]));
    expect(rows.filter((r) => r.group === "symbols").map((r) => r.label)).toEqual(["Queue / stream"]);
  });
});

describe("lines", () => {
  test("each kind once with its count, its colour and its pattern; pipelines with the hues drawn", () => {
    const rows = key(diagram(two, [edge("1", { kind: "sync-api" }), edge("2", { technologies: ["HTTPS"] }), edge("3", { kind: "batch", stageCount: 2 }), edge("4"), edge("5", { kind: "stream" })]));
    expect(rows.filter((r) => r.group === "lines").map((r) => [r.id, r.n])).toEqual([
      ["line-sync-api", 2],
      ["line-stream", 1],
      ["line-pipeline", 1],
      ["line-plain", 1],
      ["line-arrow", undefined],
    ]);
    expect(row(rows, "line-stream")!.sample).toMatchObject({ colors: [CONNECTION_LOOK.stream!.color], dash: CONNECTION_LOOK.stream!.dash });
    expect(row(rows, "line-pipeline")!.sample).toMatchObject({ colors: [pipelineColor("3")], width: 2.2 });
    expect(keyDots(rows)).toEqual([CONNECTION_LOOK["sync-api"]!.color, CONNECTION_LOOK.stream!.color, pipelineColor("3")]);
  });
  test("a line that stands for others: the colour of their kind with its own pattern", () => {
    const relKinds = new Map([["r", "async-message"]]);
    const rows = key(diagram(two, [edge("d", { derived: true, relationshipIds: ["r"] })]), { relKinds });
    expect(row(rows, "line-async-message")!.sample).toMatchObject({ dash: "6 5" });
    expect(row(rows, "line-derived")).toMatchObject({ n: 1, sample: { dash: "6 5" } });
  });
  test("a line coloured by hand counts under no kind", () => {
    const rows = key(diagram(two, [edge("1", { kind: "batch", style: { stroke: "#ff0000" } })]));
    expect(ids(rows)).toEqual(["kind-container", "line-arrow"]);
  });
  test("with the colours off a line is a relationship", () => {
    expect(row(key(diagram(two, [edge("1", { kind: "batch" })]), { colourful: false }), "line-plain")!.label).toBe("Relationship");
  });
  test("a code diagram: imports, and ends that are guessed or not known", () => {
    const edges = [
      edge("i", { relationshipIds: [] }),
      edge("g", { codeEnd: "guessed", style: { strokeStyle: "dashed" } }),
      edge("u", { codeEnd: "unknown", style: { strokeStyle: "dotted" } }),
      edge("s", { codeEnd: "guessed", style: { strokeStyle: "solid" } }),
    ];
    const rows = key(diagram(two, edges, { level: "code" }));
    expect(ids(rows).filter((id) => id.startsWith("line-"))).toEqual(["line-import", "line-plain", "line-guessed", "line-unknown", "line-arrow"]);
    expect(row(rows, "line-guessed")!.n).toBe(1);
  });
  test("ends set by hand are named by their look; a line without an arrow says nothing of its direction", () => {
    expect(ids(key(diagram(two, [edge("1", { style: { arrowHead: "diamond" } })])))).toEqual(["kind-container", "line-plain", "head-diamond"]);
    expect(ids(key(diagram(two, [edge("1", { style: { arrow: "none" } })])))).toEqual(["kind-container", "line-plain"]);
  });
});

test("an overlay: a row for each value that a drawn box has, in the overlay's order, and one for no value", () => {
  const value = (n: DiagramNode) => ({ overlay: n.id === "c" ? { value: null, color: null } : { value: n.id === "a" ? "Edge" : "Core", color: "#22c55e" } });
  const rows = key(diagram([...two, box("c")]), { overlay: { kind: "tag", name: "Tier" }, decorate: value });
  expect(rows.filter((r) => r.group === "colours").map((r) => [r.label, r.n])).toEqual([
    ["Tier: Core", 1],
    ["Tier: Edge", 1],
    ["Tier: No value (faded)", 1],
  ]);
  expect(ids(key(diagram([box("a")]), { overlay: { kind: "tag", name: "Tier" }, decorate: value }))).toEqual(["kind-container", "overlay-Edge"]);
});

describe("a flow", () => {
  const steps = [
    { relationshipId: "1", description: "", response: false },
    { relationshipId: "2", description: "", response: true },
    { relationshipId: "3", description: "", response: false },
  ];
  const d = diagram([...two, box("c")], [edge("1", { steps: [1] }), edge("2", { steps: [2] }), edge("3", { target: "c", steps: [3] })], { level: "flow", flow: { steps } as Diagram["flow"] });
  const flow = (step: number | null, more: More = {}) => ids(key(d, { flowStep: step, ...more }).filter((r) => r.group === "flow"));
  test("the step shown, the ones before it, a reply and what is not in it yet", () => {
    expect(flow(null)).toEqual([]);
    expect(flow(0)).toEqual(["flow-current", "flow-faded"]);
    expect(flow(1)).toEqual(["flow-current", "flow-reply", "flow-past", "flow-faded"]);
  });
  test("after the last step every line is one already played, and nothing is faded", () => {
    expect(flow(3)).toEqual(["flow-past"]);
    expect(ids(key(d, { flowStep: 3 })).filter((id) => id.startsWith("line-"))).toEqual(["line-arrow"]);
  });
  test("a step only this variant has", () => {
    expect(flow(null, { onlyHereSteps: [2] })).toEqual(["flow-variant-only"]);
    expect(flow(null, { onlyHereSteps: [9] })).toEqual([]);
  });
});

test("changes: their colours with the overlay, and what was removed also without it", () => {
  const d = diagram([box("a", { change: "added" }), box("b"), box("g", { ghost: true, change: "removed" })], [edge("1", { change: "changed" })]);
  const changes = (n: DiagramNode) => ({ overlay: { value: n.change ?? null, color: n.change ? "#22c55e" : null } });
  expect(ids(key(d, { overlay: { kind: "changes" }, decorate: changes })).filter((id) => id.startsWith("change-"))).toEqual(["change-added", "change-changed", "change-removed", "change-none"]);
  const off = key(d).filter((r) => r.group === "changes");
  expect(off.map((r) => [r.id, r.label])).toEqual([["change-removed", "Removed"]]);
  expect(off[0]!.sample).toMatchObject({ struck: true, dash: "6 4" });
  expect(key(d, { state: state({ elements: [box("g")] }) }).at(-1)!.label).toBe("Removed or not on this diagram");
});

describe("marks", () => {
  const nodes = [box("a", { sensitivityLevel: "restricted", notes: "x", characteristics: [{ name: "Speed", driving: true }] as DiagramNode["characteristics"] }), box("b")];
  const d = diagram(nodes, [edge("1", { sensitivityLevel: "public", conditions: { chips: ["x = on"], flags: ["x"], plain: false } })]);
  const marks = (more: More = {}, of = d) => ids(key(of, more).filter((r) => r.group === "marks"));
  test("each under the condition that the diagram draws it", () => {
    const contracts = { edges: new Map([["1", { kind: "changed" as const, relationshipId: "1" }]]), nodes: new Map([["a", "breaking" as const]]) };
    expect(marks({ contracts, decorate: () => ({ costLabel: "€5/mo" }), state: state({ partial: { role: "Guest", elements: ["b"], flows: [] } }) })).toEqual([
      "mark-condition",
      "mark-contract-breaking",
      "mark-contract-changed",
      "mark-sens-public",
      "mark-sens-restricted",
      "mark-cost",
      "mark-driving",
      "mark-notes",
      "mark-hidden-links",
    ]);
  });
  test("a lens without those sections draws only what is on the lines, and an overlay takes the cost away", () => {
    expect(marks({ lens: { visibleSections: [] }, decorate: () => ({ costLabel: "€5/mo" }) })).toEqual(["mark-condition", "mark-sens-public"]);
    expect(marks({ decorate: () => ({ costLabel: "€5/mo", overlay: { value: "Core", color: "#22c55e" } }) })).not.toContain("mark-cost");
  });
  test("none on what is not drawn", () => {
    expect(marks({ lineFilter: "plain", decorate: (n) => ({ hidden: n.id === "a" }) })).toEqual([]);
  });
});

describe("the heading of a picture", () => {
  const heading = (d: Diagram, more: Partial<HeadingInput> = {}, decorate: (n: DiagramNode) => Partial<BoxDecor> = () => ({})) =>
    pictureHeading({
      diagram: d,
      drawn: drawnParts(d, (n) => ({ ...PLAIN, ...decorate(n) }), more.lineFilter ?? "all"),
      state: state(),
      filters: [],
      lineFilter: "all",
      flowStep: null,
      day: "2026-12-28",
      snapshot: null,
      ...more,
    });
  test("the kind of diagram, its subject, the level and the day", () => {
    expect(heading(diagram(two))).toEqual({ title: "Container diagram of Shop", lines: ["C4 level 2, containers · Downloaded on 2026-12-28"] });
    expect(heading(diagram(two, [], { level: "landscape", c4: "C1", boundary: null })).title).toBe("System landscape of Web shop");
    const flow = { title: "Pay", steps: [{ relationshipId: "1" }, { relationshipId: "2" }] } as Diagram["flow"];
    expect(heading(diagram(two, [], { level: "flow", c4: "", boundary: null, flow }), { flowStep: 1 })).toEqual({ title: "Flow diagram: Pay", lines: ["Downloaded on 2026-12-28", "Step 2 of 2"] });
  });
  test("the version, what it is compared with, and a snapshot", () => {
    const draft = state({ model: { ref: "draft:x", title: "Draft: Pay later" }, compare: { title: "Main model as it is now" } as AppState["compare"] });
    expect(heading(diagram(two), { state: draft }).lines[1]).toBe("Draft: Pay later, compared with the main model as it is now");
    expect(heading(diagram(two), { snapshot: { commit: "0123456789ab", date: "2026-12-01", role: "Guest" } }).lines[1]).toBe("From a read-only snapshot · commit 0123456 · 2026-12-01 · as Guest");
  });
  test("what is hidden, what is in focus and that a role sees less", () => {
    const flag = { chips: ["x = on"], flags: ["x"], plain: false };
    const d = diagram([...two, box("c")], [edge("1", { conditions: flag })]);
    const filters = [
      { spec: "Tier", key: "Core", label: "Tier = Core", mode: "hide" as const },
      { spec: "Tier", key: "Edge", label: "Tier = Edge", mode: "focus" as const },
    ];
    const partial = { role: "Guest", elements: [], flows: [] };
    expect(heading(d, { filters, lineFilter: "plain", state: state({ partial }) }, (n) => ({ hidden: n.id === "c", outOfFocus: n.id === "b" })).lines.slice(1)).toEqual([
      "1 box hidden by a filter (Tier = Core)",
      "1 line hidden by the line filter: only lines without a condition are shown",
      "Focus on Tier = Edge: the other boxes are faded",
      "Visible parts only",
    ]);
  });
  test("the day is the one on this computer's clock", () => {
    expect(localDay(new Date(2026, 0, 5, 23, 59))).toBe("2026-01-05");
  });
});

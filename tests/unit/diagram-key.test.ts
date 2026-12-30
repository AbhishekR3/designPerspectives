/** The key of a diagram and the heading of a downloaded picture (ui/src/common/diagramKey.ts): a row for what is drawn and none for what is not (MOD-15). */
import { describe, expect, test } from "vitest";
import { diagramKey, drawnParts, keyDots, linesDrawn, localDay, pictureHeading, type BoxDecor, type HeadingInput, type KeyInput } from "../../ui/src/common/diagramKey.js";
import { KEY_GROUPS, type KeyRow } from "../../ui/src/common/keyTypes.js";
import { CUSTOM_HEADS } from "../../ui/src/canvas/looks.js";
import { legendItems, overlayOf, type OverlaySpec } from "../../ui/src/colourOverlays.js";
import { COLOURS } from "../../ui/src/colours.js";
import { CONNECTION_LOOK, pipelineColor, relationshipKinds } from "../../ui/src/lineColours.js";
import { ENUMS, updateElement, updateRelationship } from "../../src/core/modelEdits.js";
import { presetRoles, saveRoles } from "../../src/core/roles.js";
import { PROJECT_PERMISSIONS } from "../../src/shared/permissions.js";
import type { AppState, Diagram, DiagramEdge, DiagramNode } from "../../src/shared/types.js";
import { client, ok } from "./helpers.js";
import { shop } from "./visibleFixture.js";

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

const { dark } = COLOURS;
const PLAIN: BoxDecor = { hidden: false, outOfFocus: false, costLabel: null, overlay: null };
type More = Partial<Omit<KeyInput, "diagram" | "drawn">> & { decorate?: (n: DiagramNode) => Partial<BoxDecor>; lineFilter?: Parameters<typeof drawnParts>[2] };
function key(d: Diagram, { decorate = () => ({}), lineFilter = "all", ...more }: More = {}): KeyRow[] {
  const drawn = drawnParts(d, (n) => ({ ...PLAIN, ...decorate(n) }), lineFilter);
  return diagramKey({
    diagram: d,
    drawn,
    colours: dark,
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
    expect(tinted).toMatchObject({ type: "box", icon: "container", iconColor: dark.kindHue.container });
    const covered = diagram([box("a", { style: { fill: "#123456" } })]);
    const plain = { fill: "#1c1f24", stroke: "#3a3f47" };
    expect(row(key(covered), "kind-container")!.sample).toMatchObject({ ...plain, iconColor: dark.kindHue.container });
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
    expect(row(rows, "line-stream")!.sample).toMatchObject({ colors: [dark.connection.stream], dash: CONNECTION_LOOK.stream!.dash });
    expect(row(rows, "line-pipeline")!.sample).toMatchObject({ colors: [pipelineColor("3", dark)], width: 2.2 });
    expect(keyDots(rows, dark)).toEqual([dark.connection["sync-api"], dark.connection.stream, pipelineColor("3", dark)]);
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

test("the overlay of the technologies: each that has a logo names it for the sample, and the words stay the same", () => {
  const boxes = [box("a", { technologies: ["PostgreSQL 16"] }), box("b", { technologies: ["Our own thing"] })];
  const rows = key(diagram(boxes), { overlay: { kind: "tech" }, decorate: (n) => ({ overlay: { value: n.technologies![0]!, color: "#22c55e" } }) }).filter((r) => r.group === "colours");
  expect(rows.map((r) => [r.label, (r.sample as { logo?: string }).logo])).toEqual([
    ["Technology: Our own thing", undefined],
    ["Technology: PostgreSQL 16", "PostgreSQL 16"],
  ]);
  // A tag or a name that is called like a technology gets none.
  const named = state({ tagGroups: [{ name: "Language", values: [{ name: "Python", color: "#22c55e" }] }] } as unknown as Partial<AppState>);
  const tagged = key(diagram(boxes), { overlay: { kind: "tag", name: "Language" }, state: named, decorate: () => ({ overlay: { value: "Python", color: "#22c55e" } }) });
  expect(row(tagged, "overlay-Python")!.sample).toEqual({ type: "dot", color: "#22c55e" });
});

test("a colour that is none: the key follows the drawing, where it counts as not set (canvas/looks.ts)", () => {
  const url = 'url("/api/state")';
  const plain = diagram([box("a", { external: true }), box("b")], [edge("1", { kind: "batch" })]);
  const styled = diagram([box("a", { external: true, style: { fill: url, stroke: url, text: url } }), box("b")], [edge("1", { kind: "batch", style: { stroke: url } })]);
  expect(key(styled)).toEqual(key(plain));
  // A tag value and a cost band: the box has the value and no colour, so it is faded like one without a value.
  const s = state({
    tagGroups: [
      {
        name: "Tier",
        values: [
          { name: "Core", color: url },
          { name: "Edge", color: "red" },
        ],
      },
    ],
    costSettings: { currency: "EUR", bands: [{ name: "Any", max: null, color: url }] },
  });
  const el = (tag: string) => ({ ...box("a"), tags: { Tier: tag }, cost: [{}], costRollup: 5 }) as unknown as Parameters<typeof overlayOf>[1];
  const shown = (overlay: OverlaySpec, tag = "Core") => overlayOf(overlay, el(tag), s, new Map(), dark);
  expect(shown({ kind: "tag", name: "Tier" })).toEqual({ key: "Core", chip: "Core", color: null });
  expect(shown({ kind: "tag", name: "Tier" }, "Edge").color).toBe("red");
  expect(shown({ kind: "cost" })).toMatchObject({ key: "Any", color: null });
  expect(legendItems({ kind: "tag", name: "Tier" }, s, plain, dark).map((i) => i.color)).toEqual(["", "red"]);
  expect(legendItems({ kind: "cost" }, s, plain, dark).map((i) => i.color)).toEqual([""]);
});

test("a focus: a row for the boxes that are faded, also with no overlay on, in the colours group", () => {
  const faded = (n: DiagramNode) => ({ outOfFocus: n.id === "b" });
  const one = row(key(diagram(two), { decorate: faded }), "out-of-focus");
  expect(one).toMatchObject({ group: "colours", label: "Faded: not in focus", sample: { type: "box", icon: "container", opacity: 0.4 } });
  const withOverlay = key(diagram(two), { overlay: { kind: "tag", name: "Tier" }, decorate: (n) => ({ ...faded(n), overlay: { value: "Core", color: "#22c55e" } }) });
  expect(ids(withOverlay.filter((r) => r.group === "colours"))).toEqual(["overlay-Core", "out-of-focus"]);
  // The box that a focus leaves out is not drawn, or every box is in it: nothing to explain.
  expect(ids(key(diagram(two), { decorate: (n) => ({ ...faded(n), hidden: n.id === "b" }) }))).not.toContain("out-of-focus");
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
  test("a reply has the end that the diagram draws on it, also on a line without an arrow", () => {
    const at = (arrowHead: "diamond" | "filled", arrow: "none" | "end", response: boolean, flowStep: number | null = 0) =>
      key(
        diagram(two, [edge("1", { style: { arrow, arrowHead } })], {
          level: "flow",
          flow: { steps: [{ relationshipId: "1", description: "", response }] } as Diagram["flow"],
        }),
        { flowStep },
      );
    const heads = (rows: KeyRow[]) => rows.filter((r) => r.id === "line-arrow" || r.id.startsWith("head-")).map((r) => r.id);
    const headOf = (rows: KeyRow[], id: string) => (row(rows, id)!.sample as { head?: string }).head;
    const reply = at("diamond", "none", true);
    expect(heads(reply)).toEqual(["head-diamond"]);
    expect([headOf(reply, "flow-current"), headOf(reply, "flow-reply")]).toEqual(["diamond", "diamond"]);
    // The same line when it is no reply, or not the step shown: it has no end.
    const there = at("diamond", "none", false);
    expect(heads(there)).toEqual([]);
    expect(headOf(there, "flow-current")).toBeUndefined();
    for (const step of [1, null]) expect(heads(at("diamond", "none", true, step))).toEqual([]);
    // A reply points against the direction of its label.
    expect(heads(at("filled", "none", true))).toEqual([]);
    expect(heads(at("filled", "end", true))).toEqual([]);
    expect(heads(at("filled", "end", false))).toEqual(["line-arrow"]);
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
  // An unchanged box that a person marked in the draft does not fade, so it is not among the faded ones; with no other left there is no such row.
  const marked = (lit: string[]) => (n: DiagramNode) => ({ overlay: { ...changes(n).overlay, lit: lit.includes(n.id) }, status: lit.includes(n.id) ? ("deprecated" as const) : null });
  const two = diagram([box("a"), box("b")], []);
  expect(row(key(two, { overlay: { kind: "changes" }, decorate: marked(["a"]) }), "change-none")).toMatchObject({ label: "Unchanged (faded)", n: 1 });
  expect(ids(key(two, { overlay: { kind: "changes" }, decorate: marked(["a", "b"]) }))).not.toContain("change-none");
  const off = key(d).filter((r) => r.group === "changes");
  expect(off.map((r) => [r.id, r.label])).toEqual([["change-removed", "Removed"]]);
  expect(off[0]!.sample).toMatchObject({ struck: true, dash: "6 4" });
  expect(key(d, { state: state({ elements: [box("g")] }) }).at(-1)!.label).toBe("Removed or not on this diagram");
});

test("changes: a removed file or stage has its row with the overlay on too, which does not reach it", () => {
  const overlay = { kind: "changes" as const };
  const changeRows = (nodes: DiagramNode[]) => key(diagram(nodes), { overlay }).filter((r) => r.group === "changes");
  for (const kind of ["file", "stage"] as const) {
    const [gone, ...more] = changeRows([box("a", { kind }), box("g", { kind, ghost: true, change: "removed" })]);
    expect(gone).toMatchObject({ id: "change-removed", label: "Removed", n: 1, sample: { struck: true, dash: "6 4", opacity: 0.5 } });
    // In the colours it is drawn with, not in the red of the overlay.
    expect(gone!.sample).not.toMatchObject({ stroke: "#ef4444" });
    expect(more).toEqual([]);
    // One that was added or changed is drawn like any other.
    expect(changeRows([box("a", { kind, change: "added" }), box("b", { kind, change: "changed" })])).toEqual([]);
  }
  // Beside a removed container, which the overlay does colour, the sample is that of the first and the count is of both.
  const both = key(diagram([box("c", { change: "removed", ghost: true }), box("g", { kind: "file", ghost: true, change: "removed" })]), {
    overlay,
    decorate: (n) => ({ overlay: n.kind === "file" ? null : { value: "removed", color: "#ef4444" } }),
  });
  expect(row(both, "change-removed")).toMatchObject({ n: 2, sample: { stroke: "#ef4444" } });
});

test("changes: the relationships of the model are gone through once, however many lines are gone", () => {
  let read = 0;
  const relationships = Array.from({ length: 500 }, (_, i) => ({
    get id() {
      read++;
      return `r${i}`;
    },
  })) as unknown as AppState["relationships"];
  const gone = Array.from({ length: 200 }, (_, i) => edge(`old${i}`, { ghost: true, change: "removed" }));
  const shown = (last: DiagramEdge) => row(key(diagram(two, [...gone, last]), { state: state({ relationships }) }), "change-removed")!.label;
  expect(shown(edge("old", { ghost: true }))).toBe("Removed");
  expect(shown(edge("r499", { ghost: true }))).toBe("Removed or not on this diagram");
  expect(read).toBe(500);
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
  test("a row for each status pill that is drawn", () => {
    const rows = key(d, { lens: { visibleSections: [] }, decorate: (n) => ({ status: n.id === "a" ? "deprecated" : "future" }) });
    expect(rows.filter((r) => r.id.startsWith("mark-status-")).map((r) => r.label)).toEqual(["Future: this draft adds it", "Deprecated: it stays for now, but is going away"]);
  });
  test("the status overlay has a row for each value on a box", () => {
    const rows = key(diagram(two), { overlay: { kind: "status" }, decorate: (n) => ({ overlay: { value: n.id === "a" ? "removed" : "live", color: "#888888" } }) });
    expect(rows.filter((r) => r.group === "colours").map((r) => r.label)).toEqual(["Status: Removed", "Status: Live"]);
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

describe("each row that a key can have, by its words, and not without what it explains", () => {
  /** A diagram and what is on, the row it has, and the nearest one that does not have it. */
  type Case = [id: string, label: string, there: () => KeyRow[], notThere: () => KeyRow[]];
  const lines = (over: Partial<DiagramEdge>, more: Partial<Diagram> = {}) => diagram(two, [edge("1", over)], more);
  const with1 = (over: Partial<DiagramNode>) => diagram([box("a", over), box("b")], [edge("1")]);
  const flag = { chips: ["x = on"], flags: ["x"], plain: false };
  const changes = (change: string | null): More => ({ overlay: { kind: "changes" }, decorate: () => ({ overlay: { value: change, color: change && "#22c55e" } }) });
  const flow = (response: boolean) =>
    diagram([...two, box("c")], [edge("1", { steps: [1] }), edge("2", { target: "c", steps: [2] })], {
      level: "flow",
      flow: { steps: ["1", "2"].map((relationshipId) => ({ relationshipId, description: "", response })) } as Diagram["flow"],
    });
  type Mark = "breaking" | "changed";
  const marked = (a: Mark, b?: Mark): More => ({ contracts: { edges: new Map(), nodes: new Map([["a", a], ...(b ? [["b", b] as const] : [])]) } });
  const ghostB = diagram([box("a"), box("b", { ghost: true })]);
  const partial = (elements: string[]) => state({ partial: { role: "Guest", elements, flows: [] } });

  const KINDS: [DiagramNode["kind"], string][] = [
    ["person", "Person"],
    ["softwareSystem", "Software system"],
    ["container", "Container"],
    ["component", "Component"],
    ["stage", "Stage"],
    ["file", "File"],
  ];
  const HEADS = { diamond: "Diamond end", "diamond-open": "Open diamond end", circle: "Circle end", bar: "Bar end" };
  const CASES: Case[] = [
    ...KINDS.map(([kind, label]): Case => [`kind-${kind}`, label, () => key(with1({ kind })), () => key(diagram(kind === "container" ? [box("a", { kind: "component" })] : two))]),
    ["external", "External: outside our organisation", () => key(with1({ external: true })), () => key(with1({}))],
    ["outside", "Outside the code shown here", () => key(with1({ outside: true })), () => key(with1({}))],
    ...ENUMS.archTypes
      .filter((a) => a.id !== "box" && a.id !== "person")
      .map((a): Case => [`symbol-${a.id}`, a.label, () => key(with1({ archType: a.id })), () => key(with1({ archType: a.id }), { decorate: (n) => ({ hidden: n.id === "a" }) })]),
    ...Object.entries(CONNECTION_LOOK).map(([kind, look]): Case => [`line-${kind}`, look.label, () => key(lines({ kind })), () => key(lines({ kind }), { colourful: false })]),
    ["line-pipeline", "Pipeline with stages", () => key(lines({ stageCount: 2 })), () => key(lines({ stageCount: 0 }))],
    ["line-import", "A file imports another file", () => key(lines({ relationshipIds: [] }, { level: "code" })), () => key(lines({}, { level: "code" }))],
    ["line-plain", "Of no known kind", () => key(lines({})), () => key(lines({ kind: "batch" }))],
    ["line-derived", "Stands for relationships of parts inside the boxes", () => key(lines({ derived: true })), () => key(lines({ derived: true, style: { strokeStyle: "dotted" } }))],
    [
      "line-guessed",
      "The file at its end is guessed from the imports",
      () => key(lines({ codeEnd: "guessed", style: { strokeStyle: "dashed" } })),
      () => key(lines({ style: { strokeStyle: "dashed" } })),
    ],
    ["line-unknown", "The file at its end is not known", () => key(lines({ codeEnd: "unknown", style: { strokeStyle: "dotted" } })), () => key(lines({ style: { strokeStyle: "dotted" } }))],
    ["line-arrow", "The label reads in the direction of the arrow", () => key(lines({})), () => key(lines({ style: { arrow: "start" } }))],
    ...CUSTOM_HEADS.map((arrowHead): Case => [
      `head-${arrowHead}`,
      HEADS[arrowHead],
      () => key(lines({ style: { arrowHead, arrow: "both" } })),
      () => key(lines({ style: { arrowHead, arrow: "none" } })),
    ]),
    ["flow-current", "The step shown", () => key(flow(false), { flowStep: 0 }), () => key(flow(false))],
    ["flow-reply", "A reply: it runs back along the line", () => key(flow(true), { flowStep: 0 }), () => key(flow(false), { flowStep: 0 })],
    ["flow-past", "Steps already played", () => key(flow(false), { flowStep: 1 }), () => key(flow(false), { flowStep: 0 })],
    ["flow-faded", "Faded: not in this step", () => key(flow(false), { flowStep: 0 }), () => key(flow(false), { flowStep: 2 })],
    ["flow-variant-only", "A step that only this variant has", () => key(flow(false), { onlyHereSteps: [2] }), () => key(flow(false), { onlyHereSteps: [] })],
    ["change-added", "Added", () => key(with1({ change: "added" }), changes("added")), () => key(with1({ change: "added" }))],
    ["change-changed", "Changed", () => key(with1({ change: "changed" }), changes("changed")), () => key(with1({ change: "changed" }))],
    ["change-inner", "Changed inside", () => key(with1({ change: "inner" }), changes("inner")), () => key(with1({ change: "inner" }))],
    ["change-removed", "Removed", () => key(with1({ change: "removed", ghost: true })), () => key(with1({}))],
    ["change-none", "Unchanged (faded)", () => key(with1({}), changes(null)), () => key(with1({}))],
    ["out-of-focus", "Faded: not in focus", () => key(with1({}), { decorate: (n) => ({ outOfFocus: n.id === "a" }) }), () => key(with1({}))],
    ["mark-condition", "The condition under which the line is used", () => key(lines({ conditions: flag })), () => key(lines({ conditions: flag }), { lineFilter: "plain" })],
    ["mark-contract-breaking", "Contract changed in a way that can break the one who uses it", () => key(with1({}), marked("breaking")), () => key(ghostB, marked("changed", "breaking"))],
    ["mark-contract-changed", "Contract changed, impact unknown", () => key(with1({}), marked("changed")), () => key(ghostB, marked("breaking", "changed"))],
    ...ENUMS.sensitivity.map((sensitivityLevel): Case => [
      `mark-sens-${sensitivityLevel}`,
      `Sensitive data: ${sensitivityLevel}`,
      () => key(with1({ sensitivityLevel })),
      () => key(with1({ sensitivityLevel }), { lens: { visibleSections: ["cost"] } }),
    ]),
    ["mark-cost", "Monthly cost, with everything inside it", () => key(with1({}), { decorate: () => ({ costLabel: "€5/mo" }) }), () => key(with1({}))],
    [
      "mark-driving",
      "Characteristics that drive its design",
      () => key(with1({ characteristics: [{ name: "Speed", rating: 2, driving: true, note: "" }] })),
      () => key(with1({ characteristics: [{ name: "Speed", rating: 2, driving: false, note: "" }] })),
    ],
    ["mark-notes", "The model has notes about it", () => key(lines({ hasNotes: true }), { lens: { visibleSections: [] } }), () => key(with1({ notes: "x" }), { lens: { visibleSections: [] } })],
    ["mark-hidden-links", "Connects to parts you cannot see", () => key(with1({}), { state: partial(["a"]) }), () => key(with1({ ghost: true }), { state: partial(["a", "elsewhere"]) })],
  ];

  test.each(CASES)("%s: %s", (id, label, there, notThere) => {
    const rows = there();
    expect(row(rows, id)?.label).toBe(label);
    expect(ids(notThere())).not.toContain(id);
    expect(new Set(ids(rows)).size).toBe(rows.length);
    const order = rows.map((r) => KEY_GROUPS.indexOf(r.group));
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });
  test("a kind of box, a symbol, a kind of line, an end and a level of sensitive data all have a case", () => {
    const has = (prefix: string) => CASES.flatMap(([id]) => (id.startsWith(prefix) ? [id.slice(prefix.length)] : []));
    expect(has("kind-").sort()).toEqual(Object.keys(dark.kindHue).sort());
    expect(has("symbol-").length).toBeGreaterThan(8);
    expect(has("line-")).toEqual(expect.arrayContaining(Object.keys(CONNECTION_LOOK)));
    expect(has("head-")).toEqual([...CUSTOM_HEADS]);
    expect(has("mark-sens-")).toEqual([...ENUMS.sensitivity]);
  });
  test("a diagram with nothing on it has no row", () => {
    expect(key(diagram([]))).toEqual([]);
  });
  test("a pipeline in the words of where it is: several, and the inside of one", () => {
    const several = diagram(
      two,
      ["1", "2", "3"].map((id) => edge(id, { stageCount: 2 })),
    );
    expect(row(key(several), "line-pipeline")!.label).toBe("Pipeline with stages (a colour for each)");
    const connector = { relationshipId: "1", name: "Orders" } as Diagram["connector"];
    const inside = (nodes: DiagramNode[]) => row(key(diagram(nodes, [edge("s", { relationshipIds: ["1"] })], { level: "connector", connector })), "line-pipeline")!.label;
    expect(inside(two)).toBe("This connection");
    expect(inside([box("a", { kind: "stage", archType: "pipeline" }), box("b")])).toBe("From stage to stage of this pipeline");
  });
  test("an overlay names what it colours by: a characteristic, the cost with its range, a figure with its name", () => {
    const labels = (overlay: OverlaySpec, value: string | null) =>
      key(diagram([box("a")]), {
        overlay,
        decorate: () => ({ overlay: { value, color: value && "#22c55e" } }),
        state: state({ costSettings: { currency: "EUR", bands: [{ name: "Low", max: 100, color: "#22c55e" }] } }),
      }).flatMap((r) => (r.group === "colours" ? [r.label] : []));
    expect(labels({ kind: "char", name: "Speed" }, "4")).toEqual(["Speed: 4/5"]);
    expect(labels({ kind: "cost" }, "Low")).toEqual([expect.stringMatching(/^Monthly cost: Low, up to .*100/)]);
    expect(labels({ kind: "metric", name: "ce" }, null)).toEqual(["It depends on (Ce): Not measured (faded)"]);
    expect(labels({ kind: "findings" }, null)).toEqual(["Findings: No finding (faded)"]);
  });
});

test("the title and the level of each kind of diagram", () => {
  const heading = (over: Partial<Diagram>) => {
    const d = diagram(two, [], over);
    const drawn = drawnParts(d, () => PLAIN, "all");
    const { title, lines } = pictureHeading({ diagram: d, drawn, state: state(), filters: [], lineFilter: "all", flowStep: null, day: "2026-12-28", snapshot: null });
    return [title, lines[0]];
  };
  const day = "Downloaded on 2026-12-28";
  const boundary = { id: "api", name: "API", kind: "container" as const };
  expect(heading({ level: "landscape", c4: "C1", boundary: null })).toEqual(["System landscape of Web shop", `C4 level 1, systems and people · ${day}`]);
  expect(heading({ level: "context", c4: "C1" })).toEqual(["Context diagram of Shop", `C4 level 1, system context · ${day}`]);
  expect(heading({ level: "component", c4: "C3", boundary })).toEqual(["Component diagram of API", `C4 level 3, components · ${day}`]);
  expect(heading({ level: "code", c4: "C4", code: { ownerName: "Orders" } as Diagram["code"] })).toEqual(["Code diagram of Orders", `C4 level 4, code · ${day}`]);
  expect(heading({ level: "connector", c4: "C2", connector: { name: "Orders to stock" } as Diagram["connector"] })).toEqual([
    "Connector diagram: Orders to stock",
    `C4 level 2, inside a connection · ${day}`,
  ]);
  const flow = { title: "Pay later", variant: "B", variantOf: "Pay", steps: [] } as unknown as Diagram["flow"];
  expect(heading({ level: "flow", c4: "", flow })).toEqual(["Flow diagram: Pay later", day]);
});

test("a role that cannot see a part gets no row and no word from it (SEC-04)", async () => {
  const { root } = shop((ws, sc) => {
    // Only the vault and its lines look like this.
    updateElement(ws, sc, "vault", { archType: "database", sensitive: [{ item: "Card numbers", level: "restricted" }], notes: "The vault's own words" });
    for (const id of ["orders--vault", "payments--keys"]) updateRelationship(ws, id, { kind: "db-connection" });
  });
  saveRoles(root, [...presetRoles(), { id: "guest", name: "Guest", permissions: [...PROJECT_PERMISSIONS], defaultLens: "architect", cannotSee: ["Access: Secret"] }], null);
  const c = client(root, {
    users: [
      { name: "ada", role: "architect" },
      { name: "gina", role: "guest" },
    ],
  });
  const access: OverlaySpec = { kind: "tag", name: "Access" };
  const seenBy = async (name: string) => {
    const me = await c.as(name);
    const [seen, d] = [(await ok(me.get("/api/state"))) as AppState, (await ok(me.get("/api/diagrams/containers-shop"))) as Diagram];
    const drawn = drawnParts(
      d,
      (n) => {
        const { key: value, color } = overlayOf(access, n, seen, new Map(), dark);
        return { ...PLAIN, overlay: { value, color } };
      },
      "all",
    );
    const rows = diagramKey({
      diagram: d,
      drawn,
      colours: dark,
      colourful: true,
      relKinds: relationshipKinds(seen.relationships),
      lens: { visibleSections: ["sensitive", "cost", "characteristics", "notes"] },
      overlay: access,
      state: seen,
      flowStep: null,
      onlyHereSteps: null,
      contracts: null,
    });
    const heading = pictureHeading({ diagram: d, drawn, state: seen, filters: [], lineFilter: "all", flowStep: null, day: "2026-12-28", snapshot: null });
    return { rows, heading };
  };
  const [all, part] = [await seenBy("ada"), await seenBy("gina")];
  const own = ["symbol-database", "overlay-Secret", "line-db-connection", "mark-sens-restricted", "mark-notes"];
  expect(ids(all.rows)).toEqual(expect.arrayContaining(own));
  expect(all.heading.lines).toHaveLength(1);
  expect(ids(part.rows).filter((id) => own.includes(id))).toEqual([]);
  expect(ids(part.rows)).toContain("mark-hidden-links");
  expect(part.heading).toEqual({ title: all.heading.title, lines: [...all.heading.lines, "Visible parts only"] });
  expect(JSON.stringify(part)).not.toMatch(/vault|keys|secret|restricted/i);
});

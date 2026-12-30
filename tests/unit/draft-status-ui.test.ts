/** Status in a draft as the page tells it (DRF-08): which box says what, where its pill is left out, and what an apply keeps of a marked element. */
import { describe, expect, test } from "vitest";
import { counts, decodeSpec, encodeSpec, legendItems, matchesFilter, specExists } from "../../ui/src/colourOverlays.js";
import { COLOURS } from "../../ui/src/colours.js";
import { followUpFor, followUpLines, followUpsToSend, mayOfferMark, pillOf, statusOf, type FollowUpChoice } from "../../ui/src/common/draftStatus.js";
import type { AppState, Diagram, DiagramNode } from "../../src/shared/types.js";

const node = (id: string, over: Partial<DiagramNode> = {}) => ({ id, kind: "container", tags: {}, technologies: [], cost: [], characteristics: [], ...over }) as unknown as DiagramNode;
const state = (against: string | null, over: Partial<AppState> = {}) =>
  ({
    model: { ref: "draft:next", title: "Next" },
    compare: against ? { against, title: against } : null,
    elements: [{ id: "kept" }, { id: "old" }, { id: "new" }, { id: "off" }],
    deprecated: [{ id: "old", at: "2026-01-01T00:00:00Z" }],
    ...over,
  }) as AppState;

const added = node("new", { change: "added" });
const gone = node("dropped", { ghost: true, change: "removed" });
/** The compared version draws it here; the draft still has the element. */
const offDiagram = node("off", { ghost: true, change: "removed" });
const boxes = [node("kept", { change: "changed" }), node("old"), added, gone, offDiagram];

describe("the status of a box", () => {
  test("Future and Removed only against the main model the draft started from; Deprecated whatever is compared", () => {
    const of = (against: string | null) => boxes.map((b) => statusOf(b, state(against)));
    expect(of("base")).toEqual(["live", "deprecated", "future", "removed", "live"]);
    // Main as it is now may have deleted what is "added" here, and added what is "gone" here.
    expect(of("main")).toEqual(["live", "deprecated", "live", null, "live"]);
    expect(of(null)).toEqual(["live", "deprecated", "live", null, "live"]);
  });
  test("none outside a draft, and none for what is no element", () => {
    expect(statusOf(node("old"), state(null, { model: { ref: "main", title: "Main model" } as AppState["model"] }))).toBeNull();
    expect(statusOf(node("old", { kind: "stage" }), state("base"))).toBeNull();
    expect(specExists({ kind: "status" }, state("base"), [])).toBe(true);
    expect(specExists({ kind: "status" }, state(null, { model: { ref: "main", title: "" } as AppState["model"] }), [])).toBe(false);
  });
  test("a pill says only what the box does not say already", () => {
    const pills = (overlay: string | null) => (["live", "future", "removed", "deprecated"] as const).map((s) => pillOf(s, overlay));
    expect(pills(null)).toEqual([null, "future", "removed", "deprecated"]);
    expect(pills("changes")).toEqual([null, null, null, "deprecated"]);
    expect(pills("status")).toEqual([null, null, null, null]);
    expect(pills("tag")).toEqual([null, "future", "removed", "deprecated"]);
  });
  test("the overlay counts every box once, and a filter goes by the same value", () => {
    expect(encodeSpec(decodeSpec("@status")!)).toBe("@status");
    const s = state("base");
    const diagram = { nodes: [...boxes, node("f", { kind: "file" })] } as unknown as Diagram;
    expect(counts({ kind: "status" }, diagram, s, new Map())).toEqual({
      byKey: new Map([
        ["live", 2],
        ["deprecated", 1],
        ["future", 1],
        ["removed", 1],
      ]),
      none: 0,
    });
    expect(legendItems({ kind: "status" }, s, diagram, COLOURS.dark).map((i) => i.label)).toEqual(["Future", "Deprecated", "Removed", "Live"]);
    const hide = { spec: "@status", key: "future", label: "Status = Future", mode: "hide" as const };
    expect(diagram.nodes.filter((n) => matchesFilter(hide, n, s, new Map())).map((n) => n.id)).toEqual(["new"]);
  });
  test("the mark is not offered for what the draft adds, where the page can tell", () => {
    expect(mayOfferMark(added, state("base"))).toBe(false);
    expect(mayOfferMark(added, state("main"))).toBe(true);
    expect(mayOfferMark(undefined, state("base"))).toBe(true);
  });
});

describe("what an apply keeps of a marked element", () => {
  const marked = [{ id: "a" }, { id: "b" }];
  const both = { checklist: true, decision: true };
  test("a checklist item is preselected, else a decision, else nothing", () => {
    expect([both, { checklist: false, decision: true }, { checklist: false, decision: false }, undefined].map((may) => followUpFor(may, undefined))).toEqual(["checklist", "decision", "none", "none"]);
  });
  test("what is sent: the choice where it is still offered, and nothing for Nothing", () => {
    const chosen = new Map<string, FollowUpChoice>([
      ["a", "decision"],
      ["b", "none"],
      ["gone", "checklist"],
    ]);
    expect(followUpsToSend(marked, both, chosen)).toEqual([{ id: "a", as: "decision" }]);
    expect(followUpsToSend(marked, { checklist: true, decision: false }, chosen)).toEqual([{ id: "a", as: "checklist" }]);
    expect(followUpsToSend(undefined, both, chosen)).toEqual([]);
  });
  test("the report names what was made and each failure with its reason", () => {
    expect(
      followUpLines([
        { id: "a", name: "Mail", as: "checklist", made: "i1" },
        { id: "b", name: "Queue", as: "checklist", made: "i2" },
        { id: "c", name: "Shop", as: "decision", made: "0007" },
        { id: "d", name: "Cache", as: "checklist", error: "The checklist is full." },
      ]),
    ).toEqual(["Added 2 checklist items: Retire Mail, Retire Queue.", "Proposed decision 0007: Retire Shop.", 'No checklist item "Retire Cache": The checklist is full.']);
  });
});

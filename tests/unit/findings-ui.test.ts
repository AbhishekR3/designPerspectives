/** The page's side of findings (Wave 6): the badge number, the grouping, the overlay's marks and filters, and the target's words. */

import { describe, expect, it } from "vitest";
import type { AppState, Diagram, ElementSummary, Finding, FindingSeverity, ObjectTarget } from "../../src/shared/types.js";
import { findingMarks, findingsSummary, groupFindings, targetName, toLookAt } from "../../ui/src/common/findingsText.js";
import { counts, decodeSpec, encodeSpec, legendItems, matchesFilter, NONE, overlayOf, specExists, specLabel, type Filter } from "../../ui/src/colourOverlays.js";

let n = 0;
const finding = (severity: FindingSeverity, target: ObjectTarget, acknowledged = false): Finding => ({
  id: `r:${++n}`,
  rule: "r",
  target,
  severity,
  class: "computed",
  outcome: "found",
  title: "t",
  detail: "d",
  evidence: [],
  ...(acknowledged ? { acknowledged: { reason: "fine", date: "2026-12-23" } } : {}),
});
const el = (id: string): ObjectTarget => ({ type: "element", id });
const project: ObjectTarget = { type: "project" };
const elements = [
  { id: "sys", parentId: null },
  { id: "con", parentId: "sys" },
  { id: "cmp", parentId: "con" },
  { id: "other", parentId: null },
] as ElementSummary[];

describe("the words and the order", () => {
  it("counts only the warnings nobody acknowledged", () => {
    expect(toLookAt([finding("warning", project), finding("warning", project, true), finding("error", project), finding("info", project)])).toBe(1);
  });

  it("groups open findings by severity and object, the project last, and the acknowledged apart", () => {
    const list = [finding("warning", project), finding("warning", el("a")), finding("info", el("a")), finding("warning", el("b")), finding("error", el("a")), finding("warning", el("a"))];
    const acked = finding("warning", el("a"), true);
    const { open, acknowledged } = groupFindings([...list, acked]);
    expect(open.map((g) => g.severity)).toEqual(["error", "warning", "info"]);
    expect(open[1]!.findings).toEqual([list[1], list[5], list[3], list[0]]);
    expect(acknowledged).toEqual([acked]);
    expect(findingsSummary([...list, acked])).toBe("1 problem, 4 warnings, 1 suggestion, 1 acknowledged");
    expect(findingsSummary([])).toBe("Nothing open");
  });

  it("names a target", () => {
    const model = {
      elements: [
        { id: "a", name: "A" },
        { id: "b", name: "B" },
      ] as ElementSummary[],
      relationships: [{ id: "r1", sourceId: "a", destinationId: "b", description: "calls" }] as AppState["relationships"],
      diagrams: [{ key: "containers-a", title: "Containers of A" }],
      flows: [{ key: "flow-pay", title: "Paying" }],
    };
    expect(targetName(el("a"), model)).toBe("A");
    expect(targetName({ type: "relationship", id: "r1" }, model)).toBe("A → B: calls");
    expect(targetName({ type: "diagram", id: "containers-a" }, model)).toBe("Containers of A");
    expect(targetName({ type: "diagram", id: "flow-pay" }, model)).toBe("Paying");
    expect(targetName({ type: "diagram", id: "flow-gone" }, model)).toBe("flow-gone");
    expect(targetName(project, model)).toBe("The project");
    expect(targetName(el("gone"), model)).toBe("gone");
  });
});

describe("the findings overlay", () => {
  it("marks an element with the worst open finding about it or inside it", () => {
    const marks = findingMarks([finding("info", el("sys")), finding("warning", el("cmp")), finding("error", el("other"), true), finding("error", el("gone")), finding("warning", project)], elements);
    expect(marks.get("cmp")).toEqual({ severity: "warning", inside: false });
    expect(marks.get("con")).toEqual({ severity: "warning", inside: true });
    expect(marks.get("sys")).toEqual({ severity: "warning", inside: true });
    expect(marks.has("other")).toBe(false);
    expect(marks.size).toBe(3);
    // Its own finding, as bad as what is inside: not "inside".
    expect(findingMarks([finding("warning", el("sys")), finding("warning", el("cmp"))], elements).get("sys")).toEqual({ severity: "warning", inside: false });
    expect(findingMarks([finding("error", el("con")), finding("warning", el("cmp"))], elements).get("sys")).toEqual({ severity: "error", inside: true });
  });

  const state = {} as AppState;
  const spec = { kind: "findings" } as const;
  const marks = findingMarks([finding("warning", el("cmp"))], elements);
  const none = new Map<string, string>();

  it("is an overlay like the others", () => {
    expect(decodeSpec("@findings")).toEqual(spec);
    expect(encodeSpec(spec)).toBe("@findings");
    expect(specLabel(spec)).toBe("Findings");
    expect(specExists(spec, state, [])).toBe(true);
    expect(specExists(spec, state, [], false)).toBe(false);
    expect(legendItems(spec, state, {} as Diagram).map((i) => i.label)).toEqual(["Problem", "Warning", "Suggestion"]);
    expect(overlayOf(spec, elements[2]!, state, none, marks).chip).toBe("Warning");
    expect(overlayOf(spec, elements[1]!, state, none, marks).chip).toBe("Warning inside");
    expect(overlayOf(spec, elements[3]!, state, none, marks)).toEqual({ key: null, chip: "No finding", color: null });
    const c = counts(spec, { nodes: elements } as unknown as Diagram, state, none, marks);
    expect([c.byKey.get("warning"), c.none]).toEqual([3, 1]);
  });

  it("filters nothing while the findings are not known", () => {
    const filter: Filter = { spec: "@findings", key: NONE, label: "", mode: "hide" };
    expect(matchesFilter(filter, elements[3]!, state, none, marks)).toBe(true);
    expect(matchesFilter(filter, elements[2]!, state, none, marks)).toBe(false);
    expect(matchesFilter(filter, elements[3]!, state, none, null)).toBe(false);
  });
});

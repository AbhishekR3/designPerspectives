/** The page's side of findings (Waves 6 and 8): the badge number, the grouping and the blocks of a rule, the overlay's marks and filters, and the target's words. */

import { describe, expect, it } from "vitest";
import type { AppState, Diagram, ElementSummary, Finding, FindingSeverity, ObjectTarget } from "../../src/shared/types.js";
import { emptyFields, fieldHints, findingMarks, findingsSummary, groupFindings, leftText, LOOSE_MAX, openFindings, targetNames, toLookAt, withKept } from "../../ui/src/common/findingsText.js";
import { COLOURS } from "../../ui/src/colours.js";
import { counts, decodeSpec, encodeSpec, legendItems, matchesFilter, NONE, overlayOf, specExists, specLabel, type Filter } from "../../ui/src/colourOverlays.js";

let n = 0;
const finding = (severity: FindingSeverity, target: ObjectTarget, acknowledged = false, rule = "code/path-missing"): Finding => ({
  id: `r:${++n}`,
  rule,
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
  it("counts the warnings nobody acknowledged and the problems a team made of a rule, and no problem of the model itself", () => {
    const modelError = finding("error", project, false, "connection/missing-end");
    expect(toLookAt({ findings: [finding("warning", project), finding("warning", project, true), modelError, finding("info", project)] })).toBe(1);
    expect(toLookAt({ findings: [finding("error", project), modelError] })).toBe(1);
    expect(toLookAt({ findings: [finding("error", project, false, "a/newer-rule")] })).toBe(0);
  });

  it("leaves empty fields out of the number until a team makes a problem of them", () => {
    const list = [finding("warning", el("a"), false, "descriptions"), finding("warning", el("a"), false, "c4/mixed-levels"), finding("warning", el("b"), true, "labels")];
    expect(toLookAt({ findings: list })).toBe(1);
    expect(emptyFields({ findings: list })).toBe(1);
    const raised = { findings: [finding("error", el("a"), false, "descriptions")] };
    expect([toLookAt(raised), emptyFields(raised)]).toEqual([1, 0]);
  });

  it("says what is left after a change, with what is not in the number, since the focus may go to one of those", () => {
    const [warning, gap, info] = [finding("warning", project), finding("warning", el("a"), false, "descriptions"), finding("info", project)];
    expect(leftText({ findings: [finding("warning", project, true)] })).toBe("No finding is left to look at.");
    expect(leftText({ findings: [warning] })).toBe("1 finding is left to look at.");
    expect(leftText({ findings: [warning, finding("warning", project), gap] })).toBe("2 findings are left to look at, 1 other is open.");
    expect(leftText({ findings: [gap, info] })).toBe("No finding is left to look at, 2 others are open.");
  });

  it("counts what the answer only names the target of", () => {
    const r = {
      findings: [finding("warning", el("a")), finding("warning", el("a"), false, "labels")],
      more: [
        { rule: "code/path-missing", severity: "warning" as const, targets: [el("b"), el("cmp")] },
        { rule: "labels", severity: "warning" as const, targets: [el("c")] },
      ],
    };
    expect(openFindings(r)).toHaveLength(5);
    expect([toLookAt(r), emptyFields(r)]).toEqual([3, 2]);
    expect(findingsSummary(r)).toBe("5 warnings");
    expect(findingMarks(r, elements).get("con")).toEqual({ severity: "warning", inside: true });
  });

  it("keeps the finding a reason is being written for whole when new ones push it out of the list, and the numbers with it", () => {
    const kept = finding("warning", el("z"), false, "labels");
    const more = { rule: "labels", severity: "warning" as const, targets: [el("y"), el("z"), el("z")] };
    const other = { rule: "technology", severity: "warning" as const, targets: [el("z")] };
    const pushed = { findings: [finding("warning", el("a"), false, "labels")], more: [more, other] };
    const r = withKept(pushed, kept);
    expect(r.findings.map((f) => f.id)).toEqual([pushed.findings[0]!.id, kept.id]);
    // One of two findings about the same thing: the other is still not listed.
    expect(r.more).toEqual([{ ...more, targets: [el("y"), el("z")] }, other]);
    expect(openFindings(r)).toHaveLength(openFindings(pushed).length);
    expect(withKept({ findings: [], more: [{ ...more, targets: [el("z")] }] }, kept)).toEqual({ findings: [kept], more: [] });

    // Listed, acknowledged by someone else, or gone: the answer as it is.
    for (const same of [{ findings: [kept] }, { findings: [{ ...kept, acknowledged: { reason: "r", date: "2026-12-24" } }], more: [more] }, { findings: [], more: [other] }, { findings: [] }])
      expect(withKept(same, kept)).toBe(same);
    expect(withKept(pushed, null)).toBe(pushed);
  });

  it("groups open findings by severity and object, the project last, and the acknowledged apart", () => {
    const list = [finding("warning", project), finding("warning", el("a")), finding("info", el("a")), finding("warning", el("b")), finding("error", el("a")), finding("warning", el("a"))];
    const acked = finding("warning", el("a"), true);
    const { open, acknowledged } = groupFindings({ findings: [...list, acked] });
    expect(open.map((g) => g.severity)).toEqual(["error", "warning", "info"]);
    expect(open[1]!.findings).toEqual([list[1], list[5], list[3], list[0]]);
    expect(acknowledged).toEqual([acked]);
    expect(open.flatMap((g) => g.blocks)).toEqual([]);
    expect(findingsSummary({ findings: [...list, acked] })).toBe("1 problem, 4 warnings, 1 suggestion, 1 acknowledged");
    expect(findingsSummary({ findings: [] })).toBe("Nothing open");
  });

  it("puts a rule with many findings in one block, the empty fields last and closed", () => {
    const many = (rule: string, k: number) => Array.from({ length: k }, (_, i) => finding("warning", el(`e${i}`), false, rule));
    const few = many("data/nobody-creates", LOOSE_MAX);
    const labels = many("labels", LOOSE_MAX + 1);
    const paths = many("code/path-missing", LOOSE_MAX + 1);
    const { open } = groupFindings({ findings: [...labels, ...paths, ...few], more: [{ rule: "labels", severity: "warning", targets: [el("x"), el("y")] }] });
    expect(open).toHaveLength(1);
    expect(open[0]!.count).toBe(19);
    expect(open[0]!.findings).toEqual(few);
    expect(open[0]!.blocks).toEqual([
      { rule: "code/path-missing", findings: paths, more: 0, count: 6, closed: false },
      { rule: "labels", findings: labels, more: 2, count: 8, closed: true },
    ]);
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
    const names = targetNames(model);
    expect(names.target(el("a"))).toBe("A");
    expect(names.target({ type: "relationship", id: "r1" })).toBe("A → B: calls");
    expect(names.target({ type: "diagram", id: "containers-a" })).toBe("Containers of A");
    expect(names.target({ type: "diagram", id: "flow-pay" })).toBe("Paying");
    expect(names.target({ type: "diagram", id: "flow-gone" })).toBe("flow-gone");
    expect(names.target(project)).toBe("The project");
    expect(names.target(el("gone"))).toBe("gone");
    expect([names.element("a"), names.element("r1"), names.element("gone")]).toEqual(["A", null, null]);
    expect(names.shows(el("a"))).toBe("object");
    expect(names.shows({ type: "relationship", id: "r1" })).toBe("object");
    expect(names.shows({ type: "diagram", id: "flow-pay" })).toBe("diagram");
    for (const t of [project, el("gone"), { type: "relationship", id: "gone" } as const, { type: "diagram", id: "flow-gone" } as const]) expect(names.shows(t)).toBeNull();
  });
});

describe("the findings overlay", () => {
  it("marks an element with the worst open finding about it or inside it", () => {
    const marks = findingMarks(
      { findings: [finding("info", el("sys")), finding("warning", el("cmp")), finding("error", el("other"), true), finding("error", el("gone")), finding("warning", project)] },
      elements,
    );
    expect(marks.get("cmp")).toEqual({ severity: "warning", inside: false });
    expect(marks.get("con")).toEqual({ severity: "warning", inside: true });
    expect(marks.get("sys")).toEqual({ severity: "warning", inside: true });
    expect(marks.has("other")).toBe(false);
    expect(marks.size).toBe(3);
    // Its own finding, as bad as what is inside: not "inside".
    expect(findingMarks({ findings: [finding("warning", el("sys")), finding("warning", el("cmp"))] }, elements).get("sys")).toEqual({ severity: "warning", inside: false });
    expect(findingMarks({ findings: [finding("error", el("con")), finding("warning", el("cmp"))] }, elements).get("sys")).toEqual({ severity: "error", inside: true });
  });

  const state = {} as AppState;
  const spec = { kind: "findings" } as const;
  const marks = findingMarks({ findings: [finding("warning", el("cmp"))] }, elements);
  const none = new Map<string, string>();

  it("is an overlay like the others", () => {
    expect(decodeSpec("@findings")).toEqual(spec);
    expect(encodeSpec(spec)).toBe("@findings");
    expect(specLabel(spec)).toBe("Findings");
    expect(specExists(spec, state, [])).toBe(true);
    expect(specExists(spec, state, [], false)).toBe(false);
    expect(legendItems(spec, state, {} as Diagram, COLOURS.dark).map((i) => i.label)).toEqual(["Problem", "Warning", "Suggestion"]);
    expect(overlayOf(spec, elements[2]!, state, none, COLOURS.dark, marks).chip).toBe("Warning");
    expect(overlayOf(spec, elements[1]!, state, none, COLOURS.dark, marks).chip).toBe("Warning inside");
    expect(overlayOf(spec, elements[3]!, state, none, COLOURS.dark, marks)).toEqual({ key: null, chip: "No finding", color: null });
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

describe("what to write in an empty field (MOD-16)", () => {
  const empty = (rule: string, target: ObjectTarget, detail: string, acknowledged = false): Finding => ({ ...finding("warning", target, acknowledged, rule), detail });
  const line = (id: string): ObjectTarget => ({ type: "relationship", id });

  it("is what the open finding about it says; an acknowledged one, another rule and another part say nothing", () => {
    const hint = fieldHints({
      findings: [
        empty("descriptions", el("con"), 'Say what it does. "TBD" counts as filled in.'),
        empty("technology", el("con"), "Say what it is built with.", true),
        empty("c4/line-technology", line("r1"), "Say how they talk."),
        empty("c4/unconnected", el("cmp"), "Draw the line."),
      ],
    });
    expect(hint("descriptions", "con")).toBe("Say what it does.");
    expect(hint("technology", "con")).toBeUndefined();
    expect(hint("descriptions", "cmp")).toBeUndefined();
    expect(hint("c4/line-technology", "r1")).toBe("Say how they talk.");
    expect(hint("labels", "r1")).toBeUndefined();
    expect(fieldHints(null)("descriptions", "con")).toBeUndefined();
  });

  it("is what the rule says for a finding past the first hundred, of which the answer names only the target", () => {
    const hint = fieldHints({ findings: [], more: [{ rule: "descriptions", severity: "warning", targets: [el("con")] }] });
    expect(hint("descriptions", "con")).toBe("A name alone leaves a reader guessing what a box does. One sentence is enough.");
  });
});

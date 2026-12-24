/** Where a relationship is shown when a comment thread or a cite of BMO names it (ui/src/common/lineToShow.ts): the open diagram first, else one that draws it, a line of its own before a derived one, a level of the lens before a hidden one. */

import { describe, expect, it } from "vitest";
import { appearsInIndex, type AppearsIn, type AppearsInLevel } from "../../src/shared/appearsIn.js";
import type { AppState, Diagram } from "../../src/shared/types.js";
import { lineToShow } from "../../ui/src/common/lineToShow.js";
import { client, demoDir, ok } from "./helpers.js";

const ATM = "atm--mainframe-banking-system";
const all = () => true;
const entry = (key: string, level: AppearsInLevel, own: boolean | null): AppearsIn => ({ key, title: key, level, ...(own === null ? {} : { line: { edgeId: own ? "r" : "derived:a->b", own } }) });
const open = (key: string, edges: Partial<Diagram["edges"][number]>[]) => ({ key, edges: edges.map((e) => ({ derived: false, relationshipIds: ["r"], ...e })) as Diagram["edges"] });

describe("lineToShow", () => {
  it("stays on the open diagram when it draws the line", () => {
    const entries = [entry("landscape", "landscape", true)];
    expect(lineToShow("r", open("containers-s", [{ id: "r" }]), entries, all)).toEqual({ key: "containers-s", edgeId: "r" });
    // A derived line is enough to see where it is, not to read its discussion.
    const derived = open("containers-s", [{ id: "derived:x->y", derived: true }]);
    expect(lineToShow("r", derived, entries, all)).toEqual({ key: "containers-s", edgeId: "derived:x->y" });
    expect(lineToShow("r", derived, entries, all, true)).toEqual({ key: "landscape", edgeId: "r" });
    expect(lineToShow("r", open("containers-s", [{ id: "r", ghost: true }]), entries, all, true)).toEqual({ key: "landscape", edgeId: "r" });
  });

  it("else takes a line of its own, then a level the lens shows, then the first", () => {
    const entries = [entry("landscape", "landscape", false), entry("context-s", "context", true), entry("containers-s", "container", true), entry("connector-r", "connector", null)];
    expect(lineToShow("r", null, entries, all)).toEqual({ key: "context-s", edgeId: "r" });
    expect(lineToShow("r", null, entries, (l) => l !== "context")).toEqual({ key: "containers-s", edgeId: "r" });
    expect(lineToShow("r", null, entries, () => false)).toEqual({ key: "context-s", edgeId: "r" });
    expect(lineToShow("r", null, entries.slice(0, 1), all)).toEqual({ key: "landscape", edgeId: "derived:a->b" });
    expect(lineToShow("r", null, entries.slice(0, 1), all, true)).toBeNull();
    expect(lineToShow("r", null, entries.slice(3), all)).toBeNull();
  });

  it("finds the demo's commented line, which the first diagram does not draw, on a diagram that does", async () => {
    const c = client(demoDir());
    const state = (await ok(c.get("/api/state"))) as AppState;
    const first = (await ok(c.get("/api/diagrams/containers-internet-banking-system"))) as Diagram;
    expect(first.edges.some((e) => e.relationshipIds.includes(ATM) && !e.derived)).toBe(false);
    const shown = lineToShow(ATM, first, appearsInIndex(state)(ATM), all, true)!;
    const there = (await ok(c.get(`/api/diagrams/${shown.key}`))) as Diagram;
    expect(there.edges.find((e) => e.id === shown.edgeId)).toMatchObject({ derived: false, relationshipIds: [ATM] });
  });
});

/** holderOf (src/core/targets.ts): which model object holds a target's data: project, element, relationship, flow, diagram, and the errors for targets the model does not have. */
import { describe, expect, test } from "vitest";
import { buildIndex, ModelError } from "../../src/core/modelEdits.js";
import { holderOf } from "../../src/core/targets.js";
import { findView } from "../../src/core/diagrams.js";
import { demoWs } from "./helpers.js";

const CONTEXT = "context-internet-banking-system";

describe("holderOf", () => {
  test("project, element, relationship, flow and stored diagram", () => {
    const ws = demoWs();
    const idx = buildIndex(ws);
    expect(holderOf(ws, idx, { type: "project" }, false)).toBe(ws);
    expect(holderOf(ws, idx, { type: "element", id: "web-application" }, false)).toBe(idx.elements.get("web-application"));
    const relId = [...idx.relationships.keys()][0]!;
    expect(holderOf(ws, idx, { type: "relationship", id: relId }, false)).toBe(idx.relationships.get(relId));
    const flow = ws.views.dynamicViews[0]!;
    expect(flow).toBeTruthy();
    expect(holderOf(ws, idx, { type: "diagram", id: flow.key }, false)).toBe(flow);
    const view = findView(ws, "landscape");
    expect(view).toBeTruthy();
    expect(holderOf(ws, idx, { type: "diagram", id: "landscape" }, false)).toBe(view);
  });

  test("a valid diagram with no stored view: null, or a new view with create", () => {
    const ws = demoWs();
    ws.views.systemContextViews = ws.views.systemContextViews.filter((v) => v.key !== CONTEXT);
    const idx = buildIndex(ws);
    expect(holderOf(ws, idx, { type: "diagram", id: CONTEXT }, false)).toBeNull();
    const made = holderOf(ws, idx, { type: "diagram", id: CONTEXT }, true);
    expect(made).toBeTruthy();
    expect(findView(ws, CONTEXT)).toBe(made);
  });

  test("unknown targets are ModelErrors", () => {
    const ws = demoWs();
    const idx = buildIndex(ws);
    expect(() => holderOf(ws, idx, { type: "element", id: "nope" }, false)).toThrow(ModelError);
    expect(() => holderOf(ws, idx, { type: "relationship", id: "nope" }, false)).toThrow(ModelError);
    expect(() => holderOf(ws, idx, { type: "diagram", id: "nope" }, false)).toThrow(/No diagram "nope"/);
    expect(() => holderOf(ws, idx, { type: "diagram", id: "context-nope" }, false)).toThrow(ModelError);
  });

  test("connector and code diagrams hold no data of their own", () => {
    const ws = demoWs();
    const idx = buildIndex(ws);
    const relId = [...idx.relationships.keys()][0]!;
    expect(() => holderOf(ws, idx, { type: "diagram", id: `connector-${relId}` }, true)).toThrow("A connector diagram cannot hold data of its own: use the relationship instead.");
    expect(() => holderOf(ws, idx, { type: "diagram", id: "code-web-application" }, true)).toThrow("A code diagram cannot hold data of its own: use the element or relationship instead.");
  });
});

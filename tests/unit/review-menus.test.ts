/** The right-click entries that open a review with BMO (Wave 11, ui/src/contextMenus.ts): on a diagram, a system, a container, a component and a selection, what each asks for, and where there is none. */

import { beforeAll, describe, expect, it } from "vitest";

interface MenuItem {
  label?: string;
  testId?: string;
  onSelect?: () => void;
}
let menuItems: (menu: unknown, context: unknown) => MenuItem[];

beforeAll(async () => {
  const menus = "../../ui/src/contextMenus.js";
  ({ menuItems } = await import(menus));
});

const elements = [
  { id: "sys", kind: "softwareSystem" },
  { id: "con", kind: "container" },
  { id: "cmp", kind: "component" },
  { id: "who", kind: "person" },
  { id: "gone", kind: "container" },
].map((e) => ({ ...e, name: e.id, parentId: null }));
const nodes = elements.map((e) => ({ ...e, style: {}, size: null, childCount: 0, ...(e.id === "gone" ? { ghost: true } : {}) }));
const edge = { id: "e1", relationshipIds: ["r1"], layout: {}, style: {}, drillTargets: [], derived: false };

type Asked = { pick?: string; scope?: string };

/** The entries of one right-click that open a review with BMO. `may`: the person may run BMO, so the app passes the callback. */
function entries(target: unknown, o: { may?: boolean; readOnly?: boolean; removed?: boolean; selected?: string[] } = {}) {
  const asked: Asked[] = [];
  const context = {
    state: { model: { ref: "main", title: "" }, readOnly: o.readOnly ?? false, elements, pinned: [], enums: { archTypes: [] } },
    diagram: { key: "k", level: "container", nodes, edges: [edge], breadcrumb: [], addable: [], ...(o.removed ? { compare: { removed: true } } : {}) },
    key: "k",
    selection: o.selected ? { type: "nodes", ids: o.selected } : null,
    clip: { clipboard: { current: null }, styleClip: { current: null } },
    canSticky: false,
    canComment: false,
    ...((o.may ?? true) ? { reviewWithBmo: (a: Asked) => asked.push(a) } : {}),
  };
  const items = menuItems({ x: 0, y: 0, seq: 1, target }, context).filter((i) => i.testId === "ctx-review-bmo");
  items.forEach((i) => i.onSelect?.());
  return { labels: items.map((i) => i.label), asked };
}

const node = (id: string) => ({ type: "node", id });
const PANE = { type: "pane", at: { x: 0, y: 0 } };

describe("the right-click entries for a review with BMO", () => {
  it("on a system, a container and a component: that part is chosen", () => {
    for (const id of ["sys", "con", "cmp"]) expect(entries(node(id)), id).toEqual({ labels: ["Review with BMO…"], asked: [{ scope: id }] });
  });

  it("on a diagram's background: that diagram", () => {
    expect(entries(PANE)).toEqual({ labels: ["Review this diagram with BMO…"], asked: [{ pick: "diagram" }] });
  });

  it("on several boxes: the selection, also with a person among them", () => {
    expect(entries(node("sys"), { selected: ["sys", "who"] })).toEqual({ labels: ["Review the selection with BMO…"], asked: [{ pick: "refs" }] });
  });

  it("is for a reader too: asking changes nothing in the model", () => {
    expect(entries(node("con"), { readOnly: true }).labels).toHaveLength(1);
    expect(entries(PANE, { readOnly: true }).labels).toHaveLength(1);
    expect(entries(node("con"), { readOnly: true, selected: ["con", "sys"] }).labels).toHaveLength(1);
  });

  it("is not on a person, a removed box, people or removed boxes alone, a line, or a removed diagram", () => {
    expect(entries(node("who")).labels).toEqual([]);
    expect(entries(node("gone")).labels).toEqual([]);
    expect(entries(node("who"), { selected: ["who", "gone"] }).labels).toEqual([]);
    expect(entries({ type: "edge", id: "e1" }).labels).toEqual([]);
    expect(entries(PANE, { removed: true }).labels).toEqual([]);
  });

  it("is nowhere for a person who may not run BMO", () => {
    expect(entries(node("sys"), { may: false }).labels).toEqual([]);
    expect(entries(PANE, { may: false }).labels).toEqual([]);
    expect(entries(node("sys"), { may: false, selected: ["sys", "con"] }).labels).toEqual([]);
  });
});

/** Which diagram an import draft opens at (COD-17, ui/src/drafts/draftDiagram.ts): the one that shows most of what the draft adds, so a new part is on screen at once. */

import { describe, expect, it } from "vitest";
import type { ObjectChange } from "../../src/shared/types.js";
import { draftDiagram } from "../../ui/src/drafts/draftDiagram.js";

const change = (id: string, kind: string, homeKey: string | null, c: ObjectChange["change"] = "added", type: ObjectChange["type"] = "element"): ObjectChange => ({
  id,
  type,
  kind,
  name: id,
  change: c,
  fields: [],
  homeKey,
});
const line = (id: string, homeKey: string | null, c: ObjectChange["change"] = "added") => change(id, "relationship", homeKey, c, "relationship");

describe("draftDiagram", () => {
  it("C1: the landscape, where people and systems are", () => {
    expect(draftDiagram({ elements: [change("shop", "softwareSystem", "landscape"), change("buyer", "person", "landscape")], relationships: [line("a", "context-shop")] })).toBe("landscape");
  });

  it("C2 and C3: the diagram of the parts it adds, also where it changes something above them", () => {
    const c2 = [
      change("shop", "softwareSystem", "landscape", "changed"),
      change("web", "container", "containers-shop"),
      change("db", "container", "containers-shop"),
      change("mail", "softwareSystem", "landscape"),
    ];
    expect(draftDiagram({ elements: c2, relationships: [] })).toBe("containers-shop");
    expect(draftDiagram({ elements: [change("orders", "component", "components-api")], relationships: [line("a", "components-api"), line("b", "containers-shop")] })).toBe("components-api");
  });

  it("a draft that adds no object: where its lines are, then where its changes are", () => {
    expect(draftDiagram({ elements: [change("web", "container", "containers-shop", "changed")], relationships: [line("a", "components-api")] })).toBe("components-api");
    expect(draftDiagram({ elements: [change("web", "container", "containers-shop", "changed")], relationships: [] })).toBe("containers-shop");
    expect(draftDiagram({ elements: [change("old", "container", "containers-shop", "removed")], relationships: [line("a", null)] })).toBeNull();
    expect(draftDiagram({ elements: [], relationships: [] })).toBeNull();
  });
});

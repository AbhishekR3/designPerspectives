/** Taking a change of a coding agent out of a draft never says that something was done when the draft stays as it is, and leaves no undo step that does nothing (Wave 36, DRF-03). */

import { beforeEach, describe, expect, it, vi } from "vitest";
import { agentChanges, takeOut } from "../../src/core/agentChanges.js";
import { parseBatch } from "../../src/core/batch.js";
import { editDraft } from "../../src/core/batchEdit.js";
import { Drafts, versionOf } from "../../src/core/drafts.js";
import { listFlows } from "../../src/core/flows.js";
import * as ops from "../../src/core/modelEdits.js";
import type { EditFn } from "../../src/core/project.js";
import type { Undo } from "../../src/core/takeOut.js";
import { change, filesOf, remove, type Ops } from "./agentDraftFixture.js";
import { tmpDir } from "./helpers.js";
import { shop } from "./visibleFixture.js";

/** What a test puts in place of an undo that was worked out: a mistake in there must not reach a person. */
const wrong = vi.hoisted(() => ({ undo: null as ((right: Undo) => Undo) | null }));
vi.mock("../../src/core/takeOut.js", async (original) => {
  const real = await original<typeof import("../../src/core/takeOut.js")>();
  return {
    ...real,
    undoOf: (...args: Parameters<typeof real.undoOf>): Undo => {
      const right = real.undoOf(...args);
      return wrong.undo?.(right) ?? right;
    },
  };
});

beforeEach(() => {
  vi.stubEnv("XDG_CONFIG_HOME", tmpDir());
  return () => {
    wrong.undo = null;
    vi.unstubAllEnvs();
  };
});

const ALONE = "Something that it needs was removed since, so it cannot go back to how it was.";
const SAME = "Taking it out would change nothing in the draft as it is now.";

/** The shop with a draft in which an agent did `list`, and then a person `since`. */
function place(list: Ops, since: EditFn<unknown> = () => {}) {
  const main = shop();
  const drafts = new Drafts(main);
  const id = drafts.create("Payments", "", "Ann");
  editDraft(drafts, id, { operations: parseBatch(list), sight: null, agent: "ann" });
  drafts.get(id).edit(since);
  const steps = (title: string): string[] =>
    listFlows(drafts.get(id).workspace)
      .find((f) => f.title === title)!
      .steps.map((s) => s.relationshipId);
  return {
    steps,
    look: (key: string) => agentChanges(drafts, id, { take: key }).take!,
    stateOf: (key: string) => agentChanges(drafts, id).rows.find((r) => r.key === key)!.state,
    take: (...keys: string[]) => takeOut(drafts, id, { run: 1, keys, version: versionOf(drafts.get(id)) }),
    /** Every file, and how many steps can be undone. */
    now: () => [filesOf(main.root), drafts.get(id).undoStack.length] as const,
    descriptionOf: (el: string) => ops.elementSummary(ops.buildIndex(drafts.get(id).workspace), el).description,
  };
}

const NOTHING = { gone: { lines: [], leftOut: 0, diagrams: 0, looks: 0 }, back: { lines: [], leftOut: 0, diagrams: 0, looks: 0 }, changed: [] };

describe("a flow whose line cannot come back, because a person removed what it needs", () => {
  it.each([
    ["the end of a line that the agent removed", [remove("payments--bank")], "bank", "Buy", "view:flow-buy"],
    ["what the ends of its lines stood in", [remove("api")], "shop", "Unlock", "view:flow-unlock"],
  ])("%s: nothing is taken, before and after", (_what, list, gone, title, key) => {
    const p = place(list, (ws) => ops.deleteElement(ws, gone));
    const [was, steps] = [p.now(), p.steps(title)];
    expect(p.look(key)).toEqual({ taken: [], left: [{ key, name: title, why: ALONE }], ...NOTHING });
    expect(() => p.take(key)).toThrow(`Nothing was changed. ${ALONE}`);
    expect([p.now(), p.steps(title)]).toEqual([was, steps]);
  });

  it("the step whose line can come back does, and the other one stays out", () => {
    const p = place([remove("payments--bank"), remove("orders--vault")], (ws) => ops.deleteElement(ws, "bank"));
    expect(p.steps("Buy")).toEqual(["customer--page", "page--orders", "payments--keys"]);
    expect(p.take("view:flow-buy").taken).toEqual(["view:flow-buy"]);
    expect(p.steps("Buy")).toEqual(["customer--page", "orders--vault", "page--orders", "payments--keys"]);
  });
});

describe("whatever was worked out", () => {
  it("a change that would stay as it is was not taken out: refused when it is the only one, with no step to undo", () => {
    const p = place([change("web", { description: "Nicer" })]);
    wrong.undo = (right) => ({ ...right, edit: () => {} });
    const was = p.now();
    expect(p.look("el:web")).toEqual({ taken: [], left: [{ key: "el:web", name: "The web", why: SAME }], ...NOTHING });
    expect(() => p.take("el:web")).toThrow(`Nothing was changed. ${SAME}`);
    expect(p.now()).toEqual(was);
  });

  it("of several, the one that stays as it is stands under those that are left", () => {
    const p = place([change("web", { description: "Nicer" }), change("bank", { description: "Bigger" })]);
    wrong.undo = (right) => ({
      ...right,
      edit: (ws, sc, decisions) => {
        right.edit(ws, sc, decisions);
        ops.updateElement(ws, sc, "bank", { description: "Bigger" });
      },
    });
    const r = p.take("el:web", "el:bank");
    expect([r.taken, r.left]).toEqual([["el:web"], [{ key: "el:bank", name: "The bank", why: SAME }]]);
    expect([p.descriptionOf("web"), p.descriptionOf("bank")]).toEqual(["", "Bigger"]);
  });

  it("a line that gets the rest of it back with the part it named was taken out, and nothing is said to be left", () => {
    const p = place([remove("page--orders"), remove("keys")]);
    expect(p.take("rel:page--orders").taken).toEqual(["rel:page--orders"]); // without the link of its stage to "keys", which is away
    const r = p.take("el:keys", "rel:page--orders");
    expect([r.taken, r.left]).toEqual([["el:keys", "rel:page--orders"], []]);
    expect(p.stateOf("rel:page--orders")).toBe("out");
  });
});

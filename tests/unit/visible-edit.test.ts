/** Writing for a person who does not see all of the model (Wave 19): an ordinary edit where nothing is hidden, the hidden parts untouched where something is, and one sentence for what is refused. */

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { DiskCode } from "../../src/core/codeFiles.js";
import { createDecision, deleteDecision, updateDecision } from "../../src/core/decisions.js";
import { setPositions, UnknownDiagram } from "../../src/core/diagrams.js";
import { Drafts } from "../../src/core/drafts.js";
import { deleteFlow, listFlows, updateFlow } from "../../src/core/flows.js";
import {
  buildIndex,
  createElement,
  createRelationship,
  deleteElement,
  deleteRelationship,
  getJson,
  ModelError,
  moveElement,
  renameTagGroupEverywhere,
  setJson,
  setStyle,
  updateElement,
  updateRelationship,
} from "../../src/core/modelEdits.js";
import { flatten, sameUnit, type Units } from "../../src/core/modelUnits.js";
import { Project, type EditFn, type StepWay } from "../../src/core/project.js";
import { needSeenStep } from "../../src/core/seenDrafts.js";
import { addSticky } from "../../src/core/stickies.js";
import { readStickies } from "../../src/core/stickyData.js";
import { editSeen, HiddenPart, sameHidden } from "../../src/core/visibleEdit.js";
import { sightOf, type Sight } from "../../src/core/visibleModel.js";
import { allViews, type Workspace } from "../../src/core/workspace.js";
import { PARTS_HIDDEN } from "../../src/shared/hidingWords.js";
import { demoDir, tmpDir } from "./helpers.js";
import { byHand, editOf, EDITS, modelFiles, ruleOf, SECRET, shop } from "./visibleFixture.js";

/** Whether a person may take the next step back, or again, with the code folder as it is. */
const mayStep = (sight: Sight, project: Project, way: StepWay): void => needSeenStep(sight, project, new DiskCode(project.root), way);

/** What an edit did: its answer, or its error. */
function outcome(run: () => unknown): { answer: unknown } | { error: string } {
  try {
    return { answer: run() };
  } catch (e) {
    if (!(e instanceof ModelError || e instanceof UnknownDiagram)) throw e;
    return { error: e.message };
  }
}

const copyOf = (dir: string): string => {
  const to = tmpDir();
  fs.cpSync(dir, to, { recursive: true });
  return to;
};

describe("with nothing hidden", () => {
  it.each([1, 2, 3])("leaves the files of an ordinary edit, byte for byte (seed %i)", (round) => {
    const one = demoDir({ withSampleNotes: true });
    const [plain, guarded] = [new Project(one), new Project(copyOf(one))];
    const see = sightOf(guarded, ruleOf("nobody has this tag"));
    let done = 0;
    for (const [i, kind] of [...Object.keys(EDITS), ...Object.keys(EDITS)].entries()) {
      const edit = editOf(kind, round * 1000 + i);
      const a = outcome(() => plain.edit(edit));
      const b = outcome(() => editSeen(guarded, see.see(guarded), edit));
      expect(b, kind).toEqual(a);
      expect(modelFiles(guarded.dir), kind).toEqual(modelFiles(plain.dir));
      if ("answer" in a) done++;
    }
    expect(done).toBeGreaterThan(50);
    expect(guarded.undoStack.length).toBe(plain.undoStack.length);
  });
});

/** An edit by a person who does not see the vault. */
const guest = <T>(p: Project, fn: EditFn<T>, record?: boolean): T => editSeen(p, sightOf(p, SECRET).see(p), fn, record);
const element = (p: Project, id: string): ReturnType<ReturnType<typeof buildIndex>["el"]> => buildIndex(p.workspace).el(id);
const line = (p: Project, id: string): ReturnType<ReturnType<typeof buildIndex>["rel"]> => buildIndex(p.workspace).rel(id);
const unitsOf = (p: Project): Units => flatten(p.workspace, p.sidecar, p.decisions);

/** The change is refused with the one sentence, and nothing is written. */
function refused(p: Project, fn: EditFn<unknown>, why?: string): void {
  const [files, revision, steps] = [modelFiles(p.dir), p.revision, p.undoStack.length];
  let thrown: unknown;
  try {
    guest(p, fn);
  } catch (e) {
    thrown = e;
  }
  expect(thrown, why).toBeInstanceOf(HiddenPart);
  expect((thrown as Error).message).toBe(PARTS_HIDDEN);
  expect([modelFiles(p.dir), p.revision, p.undoStack.length], why).toEqual([files, revision, steps]);
}

describe("random edits with something hidden", () => {
  it.each([
    ["the demo", "Hosting: Third party"],
    ["the demo", "Risk: High"],
    ["the demo", "Deprecated"],
    ["the demo", "Tier 3", "Planned"],
    ["the shop", "Secret"],
  ])("leave each hidden part as it was, and show what was made (%s, %s)", (which, ...tags) => {
    const p = which === "the shop" ? shop() : new Project(demoDir({ withSampleNotes: true }));
    const sight = sightOf(p, ruleOf(...tags));
    expect(sight.see(p).hidden.elements.size).toBeGreaterThan(0);
    const kinds = Object.keys(EDITS);
    const count = { made: 0, refused: 0, wrong: 0 };
    for (let i = 0; i < 3 * kinds.length; i++) {
      const view = sight.see(p);
      const { hidden } = view;
      const [files, was] = [modelFiles(p.dir), unitsOf(p)];
      const isHidden = (key: string): boolean => hidden.ids.has(key.slice(key.indexOf(":") + 1)) || hidden.decisions.has(key.slice(4));
      try {
        editSeen(p, view, editOf(kinds[i % kinds.length]!, i + 7));
      } catch (e) {
        if (!(e instanceof ModelError)) throw e;
        count[e instanceof HiddenPart ? "refused" : "wrong"]++;
        for (const secret of [...hidden.names, ...hidden.ids]) expect(e.message).not.toContain(`"${secret}"`);
        expect(modelFiles(p.dir)).toEqual(files);
        continue;
      }
      count.made++;
      const now = unitsOf(p);
      for (const [key, u] of was) if (/^(el|rel|dec):/.test(key) && isHidden(key)) expect(sameUnit(u, now.get(key)), key).toBe(true);
      // What the view kept is what a person who comes new to the project sees.
      const fresh = new Project(p.root);
      const again = sightOf(fresh, sight.rule).see(fresh);
      expect([...view.units.keys()]).toEqual([...again.units.keys()]);
      for (const [key, u] of again.units) expect(sameUnit(u, view.units.get(key)), key).toBe(true);
      expect(view.hidden.key).toBe(again.hidden.key);
      expect(view.loadErrors).toEqual(again.loadErrors);
    }
    // Most of what a person does has nothing to do with what is hidden.
    expect(count.made, JSON.stringify(count)).toBeGreaterThan(kinds.length * 2);
  });
});

describe("a change of what is seen", () => {
  it("goes into the real model, beside the hidden parts", () => {
    const p = shop();
    const made = guest(p, (ws, sc) => {
      updateElement(ws, sc, "orders", { name: "Order desk", description: "Takes orders" });
      const id = createElement(ws, { kind: "component", name: "Refunds", parentId: "api" });
      createRelationship(ws, { sourceId: "orders", destinationId: id, description: "gives back" });
      return id;
    });
    expect(made).toBe("refunds");
    expect(element(p, "orders")).toMatchObject({ name: "Order desk", description: "Takes orders" });
    expect(element(p, "orders").relationships.map((r) => r.id)).toEqual(["orders--vault", "orders--payments", "orders--refunds"]);
    expect(element(p, "vault").components!.map((c) => c.id)).toEqual(["keys"]);
    expect(p.undoStack.length).toBe(2);
    p.undo();
    expect(element(p, "orders").name).toBe("The orders");
  });

  it("is no step of the history without `record`, and `onWrite` is not told", () => {
    const p = shop();
    let told = 0;
    p.onWrite = () => void told++;
    guest(p, (ws) => setPositions(ws, "containers-shop", { web: { x: 5, y: 6 } }), false);
    expect([p.undoStack.length, told]).toEqual([1, 0]);
    expect(
      allViews(p.workspace)
        .find((v) => v.key === "containers-shop")!
        .elements.find((e) => e.id === "web"),
    ).toMatchObject({ x: 10, y: 12 });
    guest(p, (ws, sc) => void updateElement(ws, sc, "web", { description: "x" }));
    expect([p.undoStack.length, told]).toEqual([2, 1]);
  });

  it("leaves the places, sizes and notes of the hidden parts on the same diagram", () => {
    const p = shop((ws, sc) => {
      setPositions(ws, "containers-shop", { web: { x: 1, y: 1 }, vault: { x: 30, y: 40 } });
      sc.layouts["containers-shop"] = { sizes: { vault: { w: 200, h: 90 } }, edges: {}, positions: {} };
      addSticky(ws, "containers-shop", { text: "1234", x: 1, y: 2, on: "vault" }, { id: "st-vault" });
    });
    guest(p, (ws, sc) => {
      setPositions(ws, "containers-shop", { web: { x: 7, y: 8 } });
      sc.layouts["containers-shop"] = { sizes: { web: { w: 210, h: 90 } }, edges: {}, positions: {} };
      addSticky(ws, "containers-shop", { text: "Mine", x: 3, y: 4 }, { id: "st-mine" });
    });
    const v = allViews(p.workspace).find((x) => x.key === "containers-shop")!;
    expect(v.elements.find((e) => e.id === "vault")).toMatchObject({ x: 60, y: 80 });
    expect(v.elements.find((e) => e.id === "web")).toMatchObject({ x: 14, y: 16 });
    expect(p.sidecar.layouts["containers-shop"]!.sizes).toEqual({ vault: { w: 200, h: 90 }, web: { w: 210, h: 90 } });
    expect(readStickies(v).map((s) => s.id)).toEqual(["st-vault", "st-mine"]);
  });

  it("of an object that is not shown whole keeps what was not shown", () => {
    const p = shop((ws) => setJson(buildIndex(ws).el("api"), "dp.code.key", [{ path: "src/vault/keys.ts", name: "open" }, { path: "src/a.ts" }]));
    guest(p, (ws, sc) => {
      updateRelationship(ws, "page--orders", { description: "asks for", technology: ["HTTP"] });
      updateElement(ws, sc, "api", { notes: "Mind the queue" });
      updateFlow(ws, "flow-buy", { title: "Buying", description: "From the page to the bank" });
    });
    expect(line(p, "page--orders")).toMatchObject({ description: "asks for", technology: "HTTP" });
    expect(getJson(line(p, "page--orders"), "dp.stages")[0]).toMatchObject({ name: "Check", elementId: "keys" });
    expect(getJson(element(p, "api"), "dp.code.key")).toHaveLength(2);
    const flow = listFlows(p.workspace).find((f) => f.key === "flow-buy")!;
    expect([flow.title, flow.steps.length]).toEqual(["Buying", 5]);
  });

  it("of a decision keeps what is hidden of the chain it is in", () => {
    const p = shop();
    guest(p, (_ws, _sc, decisions) => {
      updateDecision(decisions, "0001", { context: "Because" });
      // The numbers that are taken come from the real model: the server gives them.
      return createDecision(decisions, { title: "Another", status: "accepted", supersedes: ["0004"] }, { taken: ["0005"] });
    });
    const by = Object.fromEntries(p.decisions.map((d) => [d.id, d]));
    expect(by["0001"]).toMatchObject({ context: "Because", supersededBy: ["0002"], status: "superseded" });
    expect(by["0002"]).toMatchObject({ supersedes: ["0001"], supersededBy: [], status: "accepted" });
    expect(by["0003"]!.supersedes).toEqual(["0005"]);
    expect(by["0004"]).toMatchObject({ status: "superseded", supersededBy: ["0006"] });
    expect(by["0005"]).toMatchObject({ status: "superseded", supersededBy: ["0003"] });
  });

  it("leaves alone what dP shows nobody", () => {
    const p = byHand(shop(), (ws, sc) => {
      ws.model.deploymentNodes = [{ id: "n1", name: "Server room" }];
      ws.views.configuration = { theme: "x" };
      ws.views.containerViews.push({ key: "Containers", softwareSystemId: "shop", elements: [{ id: "vault" }], relationships: [] });
      sc.later = [1];
    });
    guest(p, (ws, sc) => void updateElement(ws, sc, "page", { name: "Front page" }));
    const [ws, sc] = [JSON.parse(modelFiles(p.dir).find(([f]) => f === "workspace.json")![1]), JSON.parse(modelFiles(p.dir).find(([f]) => f === "designperspectives.json")![1])];
    expect(ws.model.deploymentNodes).toEqual([{ id: "n1", name: "Server room" }]);
    expect(ws.views.configuration).toEqual({ theme: "x" });
    expect(ws.views.containerViews.map((v: { key: string }) => v.key)).toContain("Containers");
    expect(sc.later).toEqual([1]);
  });

  it("is made in a model that already has a problem, but adds none", () => {
    const p = byHand(shop(), (ws) => ws.model.softwareSystems[0].containers[0].components.push({ id: "page-2", name: "The page", tags: "Element,Component", relationships: [] }));
    expect(p.loadErrors).toHaveLength(1);
    guest(p, (ws, sc) => void updateElement(ws, sc, "customer", { description: "Buys" }));
    expect(element(p, "customer").description).toBe("Buys");
  });

  it("is refused in the words of an ordinary edit where that would be refused as well", () => {
    const broken = (): Project => byHand(shop(), (ws) => void (ws.model.people[0].relationships[0].destinationId = "gone"));
    const edit: EditFn<unknown> = (ws, sc) => updateElement(ws, sc, "customer", { description: "Buys" });
    const ordinary = outcome(() => broken().edit(edit));
    expect(ordinary).toHaveProperty("error");
    expect(outcome(() => guest(broken(), edit))).toEqual(ordinary);
  });

  it("made at a stale look is made on the version as it is now", () => {
    const p = shop();
    const view = sightOf(p, SECRET).see(p);
    void view.workspace;
    const other = new Project(p.root);
    other.edit((ws, sc) => void updateElement(ws, sc, "page", { description: "From another program" }));
    editSeen(p, view, (ws, sc) => void updateElement(ws, sc, "page", { notes: "Mine" }));
    expect(element(p, "page").description).toBe("From another program");
    expect(element(p, "page").properties!["dp.notes"]).toBe("Mine");
  });
});

describe("a change that reaches a hidden part", () => {
  const cases: [string, EditFn<unknown>][] = [
    ["takes the ID of a hidden element", (ws) => createElement(ws, { kind: "container", id: "vault", name: "Mine", parentId: "shop" })],
    ["takes the ID of a hidden line", (ws) => ws.model.people[0]!.relationships.push({ id: "keys--bank", sourceId: "customer", destinationId: "bank", description: "Mine" })],
    ["takes the name of a hidden sibling", (ws) => createElement(ws, { kind: "container", id: "mine", name: "The vault", parentId: "shop" })],
    ["renames to it", (ws, sc) => updateElement(ws, sc, "web", { name: "The vault" })],
    ["deletes what a hidden element is inside", (ws) => deleteElement(ws, "shop")],
    ["deletes what a hidden line ends at", (ws) => deleteElement(ws, "bank")],
    ["deletes what a hidden line starts at", (ws) => deleteElement(ws, "payments")],
    ["deletes a line whose stage names one", (ws) => deleteRelationship(ws, "page--orders")],
    ["changes the stages of that line", (ws) => updateRelationship(ws, "page--orders", { stages: [{ name: "Check" }] })],
    ["deletes a flow with hidden steps", (ws) => deleteFlow(ws, "flow-buy")],
    ["changes the steps of that flow", (ws) => updateFlow(ws, "flow-buy", { steps: [{ relationshipId: "customer--page" }] })],
    ["hides something from the person who does it", (ws, sc) => updateElement(ws, sc, "web", { tags: { Access: "Secret" } })],
    [
      "makes something that is hidden from them",
      (ws, sc) => {
        createElement(ws, { kind: "person", id: "spy", name: "Spy" });
        updateElement(ws, sc, "spy", { tags: { Access: "Secret" } });
      },
    ],
    ["maps a closed folder", (ws, sc) => updateElement(ws, sc, "page", { codePaths: ["src/vault"] })],
    ["maps a closed file on a line", (ws) => updateRelationship(ws, "customer--page", { codePaths: ["lib/keys/a.ts"] })],
    ["pins a closed file", (ws, sc) => updateElement(ws, sc, "api", { keyCode: [{ path: "src/vault/keys.ts" }] })],
    ["names a closed file at an end of a line", (ws) => updateRelationship(ws, createRelationship(ws, { sourceId: "page", destinationId: "api", description: "x" }), { codeTo: "src/vault/keys.ts" })],
    ["files a decision about a hidden element", (_ws, _sc, decisions) => createDecision(decisions, { title: "Ask", affects: ["vault"] })],
    ["makes a decision about a hidden line", (_ws, _sc, decisions) => updateDecision(decisions, "0004", { affects: ["payments--keys"] })],
    ["deletes a decision that a hidden one replaced", (_ws, _sc, decisions) => deleteDecision(decisions, "0001")],
    ["deletes a decision that replaced a hidden one", (_ws, _sc, decisions) => deleteDecision(decisions, "0003")],
    ["changes what that decision replaces", (_ws, _sc, decisions) => updateDecision(decisions, "0003", { supersedes: ["0004"] })],
    ["files a decision under the number of a hidden one", (_ws, _sc, decisions) => createDecision(decisions, { title: "Next" })],
    ["takes the file of a hidden decision", (_ws, _sc, decisions) => void decisions.push({ ...structuredClone(decisions[2]!), id: "0002", file: "0002-lock-the-vault.md" })],
  ];
  it.each(cases)("is refused with one sentence when it %s", (_what, fn) => refused(shop(), fn));

  it("is refused when it moves something into a hidden element, which reads as one that is not there", () => {
    expect(outcome(() => guest(shop(), (ws) => moveElement(ws, "page", "vault")))).toEqual(rename(outcome(() => guest(shop(), (ws) => moveElement(ws, "page", "cellar")))));
  });

  it("is refused when it renames the value or the group that a hidden element has", () => {
    refused(shop(), (ws, sc) => {
      sc.tagGroups[0]!.name = "Reach";
      renameTagGroupEverywhere(ws, sc, "Access", "Reach");
    });
  });

  it("is refused when it deletes, or gives another ID to, what only a hidden part names", () => {
    const linked = (): Project =>
      shop((ws) => {
        createElement(ws, { kind: "person", id: "the-clerk", name: "The clerk" });
        updateRelationship(ws, "payments--keys", { stages: [{ name: "Sign", elementId: "the-clerk" }] });
      });
    refused(linked(), (ws) => deleteElement(ws, "the-clerk"));
    refused(linked(), (ws, sc) => updateElement(ws, sc, "the-clerk", { name: "Counter" }, { reslug: true }));
    const p = linked();
    guest(p, (ws, sc) => updateElement(ws, sc, "the-clerk", { name: "Counter" }));
    expect(element(p, "the-clerk").name).toBe("Counter");

    // A part that dp shows nobody names it: an ordinary edit would leave the ID alone.
    const deployed = byHand(shop(), (ws) => {
      ws.model.people.push({ id: "the-clerk", name: "The clerk", tags: "Element,Person", relationships: [] });
      ws.model.deploymentNodes = [{ id: "n1", name: "Desk", used: ["the-clerk"] }];
    });
    refused(deployed, (ws, sc) => updateElement(ws, sc, "the-clerk", { name: "Counter" }, { reslug: true }));
  });

  it("is refused when it brings back a decision that a hidden one replaced", () => {
    refused(shop(), (_ws, _sc, decisions) => updateDecision(decisions, "0001", { status: "accepted" }));
    refused(shop(), (_ws, _sc, decisions) => updateDecision(decisions, "0001", { status: "rejected" }));
  });

  it("is refused where the model itself cannot be taken apart", () => {
    const p = byHand(shop(), (ws) => void (ws.model.softwareSystems[1].id = "page"));
    refused(p, () => undefined);
  });

  it("does not run twice, and leaves nothing behind when it fails itself", () => {
    const p = shop();
    const files = modelFiles(p.dir);
    let runs = 0;
    expect(() =>
      guest(p, (ws) => {
        runs++;
        ws.model.people = [];
        throw new Error("the caller's own");
      }),
    ).toThrow("the caller's own");
    expect(runs).toBe(1);
    expect(modelFiles(p.dir)).toEqual(files);
    expect(p.workspace.model.people).toHaveLength(1);
  });
});

/** The outcome for an invented ID, read as if it were the hidden one. */
const rename = (o: ReturnType<typeof outcome>): ReturnType<typeof outcome> => ("error" in o ? { error: o.error.replaceAll("nobody--home", "payments--keys").replaceAll("cellar", "vault") } : o);

describe("a hidden ID and an invented one", () => {
  const cases: [string, (ws: Workspace, sc: Project["sidecar"], decisions: Project["decisions"], el: string, rel: string) => unknown][] = [
    ["a change of the element", (ws, sc, _d, el) => updateElement(ws, sc, el, { name: "X" })],
    ["a delete", (ws, _sc, _d, el) => deleteElement(ws, el)],
    ["something inside it", (ws, _sc, _d, el) => createElement(ws, { kind: "component", name: "X", parentId: el })],
    ["a line to it", (ws, _sc, _d, el) => createRelationship(ws, { sourceId: "page", destinationId: el, description: "x" })],
    ["a line from it", (ws, _sc, _d, el) => createRelationship(ws, { sourceId: el, destinationId: "page", description: "x" })],
    ["the turn of a line", (ws, _sc, _d, el) => updateRelationship(ws, "customer--page", { stages: [{ name: "One", elementId: el }] })],
    ["a change of the line", (ws, _sc, _d, _el, rel) => updateRelationship(ws, rel, { description: "x" })],
    ["a delete of the line", (ws, _sc, _d, _el, rel) => deleteRelationship(ws, rel)],
    ["a step of a flow", (ws, _sc, _d, _el, rel) => updateFlow(ws, "flow-buy", { steps: [{ relationshipId: rel }] })],
    ["a note on it", (ws, _sc, _d, el) => addSticky(ws, "containers-shop", { text: "x", x: 1, y: 1, on: el })],
    ["a note on its diagram", (ws, _sc, _d, el) => addSticky(ws, `components-${el}`, { text: "x", x: 1, y: 1 })],
    ["places on its diagram", (ws, _sc, _d, el) => setPositions(ws, `components-${el}`, { page: { x: 1, y: 1 } })],
    ["a style", (ws, sc, _d, el) => setStyle(ws, sc, el, { fill: "#112233" })],
    ["a decision about it", (_ws, _sc, d, el) => createDecision(d, { title: "X", affects: [el] })],
    ["a decision about the line", (_ws, _sc, d, _el, rel) => updateDecision(d, "0004", { affects: ["page", rel] })],
  ];
  it.each(cases)("give the same answer for %s", (_what, fn) => {
    const hidden = outcome(() => guest(shop(), (ws, sc, d) => fn(ws, sc, d, "vault", "payments--keys")));
    const invented = outcome(() => guest(shop(), (ws, sc, d) => fn(ws, sc, d, "cellar", "nobody--home")));
    expect(hidden).toEqual(rename(invented));
    expect(hidden).toHaveProperty("error");
  });

  it("are passed over alike where an edit passes over what is not there", () => {
    const at = { x: 1, y: 1 };
    const put = (id: string): [string, string][] => {
      const p = shop();
      guest(p, (ws, sc) => {
        setPositions(ws, "landscape", { shop: at, [id]: at });
        sc.layouts.landscape = { sizes: { [id]: { w: 200, h: 90 } }, edges: { [`derived:shop->${id}`]: { labelT: 0.2 } }, positions: {} };
        sc.styles[id] = { fill: "#112233" };
      });
      return modelFiles(p.dir);
    };
    expect(put("vault")).toEqual(put("cellar"));
  });

  it("give the same answer for a decision by its number", () => {
    const hidden = outcome(() => guest(shop(), (_ws, _sc, d) => updateDecision(d, "0002", { context: "x" })));
    const invented = outcome(() => guest(shop(), (_ws, _sc, d) => updateDecision(d, "0009", { context: "x" })));
    expect(hidden).toEqual({ error: "error" in invented ? invented.error.replace("0009", "0002") : "" });
  });
});

describe("a draft", () => {
  /** A shop with a code folder, and an empty draft of it. */
  const drafted = (): { main: Project; drafts: Drafts; id: string } => {
    const main = shop();
    fs.mkdirSync(path.join(main.root, "src", "vault"), { recursive: true });
    fs.writeFileSync(path.join(main.root, "src", "vault", "keys.ts"), "export const key = 1;\n");
    fs.writeFileSync(path.join(main.root, "src", "a.ts"), "export const a = 1;\n");
    const drafts = new Drafts(main);
    return { main, drafts, id: drafts.create("Mine") };
  };

  it("is written with what main hides, and with what its base hides", () => {
    const { main, drafts, id } = drafted();
    const [draft, sight] = [drafts.get(id), sightOf(main, SECRET)];
    // Someone who sees all of it takes the tag away in the draft: main still says that the vault is hidden.
    draft.edit((ws, sc) => void updateElement(ws, sc, "vault", { tags: { Access: null }, name: "Strong room" }));
    const view = sight.see(draft, drafts.base(id));
    editSeen(draft, view, (ws, sc) => void updateElement(ws, sc, "page", { description: "Drafted" }));
    expect(element(draft, "page").description).toBe("Drafted");
    expect(element(draft, "vault").name).toBe("Strong room");
    expect(element(main, "page").description).toBeFalsy();
    expect(() => editSeen(draft, view, (ws, sc) => void updateElement(ws, sc, "page", { codePaths: ["src/vault"] }))).toThrow(HiddenPart);
    expect(() => editSeen(draft, view, (ws) => void createElement(ws, { kind: "container", name: "Strong room", parentId: "shop" }))).toThrow(HiddenPart);
  });

  it("is applied, undone and redone only by a person who sees what it changes", () => {
    const { main, drafts, id } = drafted();
    const sight = sightOf(main, SECRET);
    editSeen(drafts.get(id), sight.see(drafts.get(id), drafts.base(id)), (ws, sc) => void updateElement(ws, sc, "page", { description: "Drafted" }));
    drafts.apply(id);
    mayStep(sight, main, "undo");
    main.undo();
    mayStep(sight, main, "redo");

    const second = drafts.create("Theirs");
    drafts.get(second).edit((ws, sc) => void updateElement(ws, sc, "keys", { description: "Three of them" }));
    drafts.apply(second);
    expect(() => mayStep(sight, main, "undo")).toThrow(HiddenPart);
    mayStep(sightOf(main, ruleOf("nobody")), main, "undo");
  });

  it.each([
    ["a closed file", "src/vault/keys.ts", true],
    ["another file", "src/a.ts", false],
  ])("with a planned change of %s: the step is judged by the file too", (_what, file, closed) => {
    const { main, drafts, id } = drafted();
    const sight = sightOf(main, SECRET);
    drafts.codePlan(id).write(file, "export const b = 2;\n", fs.readFileSync(path.join(main.root, file), "utf-8"));
    drafts.apply(id);
    expect(fs.readFileSync(path.join(main.root, file), "utf-8")).toContain("b = 2");
    if (closed) expect(() => mayStep(sight, main, "undo")).toThrow(HiddenPart);
    else mayStep(sight, main, "undo");
    main.undo();
    if (closed) expect(() => mayStep(sight, main, "redo")).toThrow(HiddenPart);
    else mayStep(sight, main, "redo");
  });
});

describe("an undo", () => {
  const both = (): Project => {
    const p = shop();
    p.edit((ws, sc) => void updateElement(ws, sc, "keys", { description: "Three of them" }));
    guest(p, (ws, sc) => void updateElement(ws, sc, "page", { description: "Mine" }));
    return p;
  };

  it("is allowed for a step that changes nothing hidden, and refused for one that does", () => {
    const p = both();
    const sight = sightOf(p, SECRET);
    mayStep(sight, p, "undo");
    p.undo();
    expect(() => mayStep(sight, p, "undo")).toThrow(HiddenPart);
    mayStep(sight, p, "redo");
    p.undo();
    expect(() => mayStep(sight, p, "redo")).toThrow(PARTS_HIDDEN);
    expect(element(p, "keys").description).toBeFalsy();
  });

  it("with nothing to undo is left to the undo itself", () => {
    const p = new Project(shop().root);
    mayStep(sightOf(p, SECRET), p, "undo");
    mayStep(sightOf(p, SECRET), p, "redo");
  });

  it("is refused when it would bring something out of hiding, or hide it", () => {
    const p = shop();
    p.edit((ws, sc) => void updateElement(ws, sc, "bank", { tags: { Access: "Secret" } }));
    const sight = sightOf(p, SECRET);
    expect(() => mayStep(sight, p, "undo")).toThrow(HiddenPart);
    p.undo();
    expect(() => mayStep(sight, p, "redo")).toThrow(HiddenPart);
  });
});

describe("two models with the same hidden parts", () => {
  const compare = (change: EditFn<unknown>): (() => void) => {
    const p = shop();
    const after = p.dryEdit(change);
    return () => sameHidden(sightOf(p, SECRET), p, after);
  };

  it("may take each other's place", () => {
    compare(() => undefined)();
    compare((ws, sc) => void updateElement(ws, sc, "page", { name: "X", codePaths: ["src/new"] }))();
    compare((ws) => void createRelationship(ws, { sourceId: "page", destinationId: "bank", description: "x" }))();
    compare((ws) => updateRelationship(ws, "page--orders", { description: "x" }))();
    compare((_ws, _sc, d) => updateDecision(d, "0001", { context: "x" }))();
    // 0002, which is hidden, replaces 0001 too: who else does is worked out by dp, and no change of 0002.
    compare((_ws, _sc, d) => updateDecision(d, "0004", { supersedes: ["0001"] }))();
    compare((ws) => setPositions(ws, "containers-shop", { web: { x: 1, y: 1 } }))();
    compare((ws) => updateFlow(ws, "flow-buy", { title: "x" }))();
  });

  it.each<[string, EditFn<unknown>]>([
    ["a hidden element", (ws, sc) => updateElement(ws, sc, "vault", { notes: "x" })],
    ["something in it", (ws) => createElement(ws, { kind: "component", name: "x", parentId: "vault" })],
    ["a hidden line", (ws) => updateRelationship(ws, "orders--vault", { description: "x" })],
    ["a new line to it", (ws) => createRelationship(ws, { sourceId: "page", destinationId: "vault", description: "x" })],
    ["its place", (ws) => setPositions(ws, "containers-shop", { vault: { x: 1, y: 1 } })],
    ["the places inside it", (ws) => setPositions(ws, "components-vault", { keys: { x: 1, y: 1 } })],
    ["its style", (ws, sc) => setStyle(ws, sc, "vault", { fill: "#112233" })],
    ["its decision", (_ws, _sc, d) => updateDecision(d, "0002", { context: "x" })],
    ["a hidden step of a flow", (ws) => updateFlow(ws, "flow-buy", { steps: listFlows(ws)[0]!.steps.slice(0, 2) })],
    ["the hidden half of a line", (ws) => updateRelationship(ws, "page--orders", { stages: [{ name: "Check", elementId: "vault" }, { name: "Queue", elementId: "bank" }, { name: "Send" }] })],
    ["its tag", (ws, sc) => updateElement(ws, sc, "vault", { tags: { Access: "Open" } })],
    ["the tag of something shown", (ws, sc) => updateElement(ws, sc, "web", { tags: { Access: "Secret" } })],
    ["that it is there", (ws) => deleteElement(ws, "vault")],
  ])("may not when the change is of %s", (_what, change) => {
    expect(compare(change)).toThrow(HiddenPart);
  });

  it("may not when one of them cannot be taken apart", () => {
    const p = shop();
    const twice = { workspace: structuredClone(p.workspace), sidecar: p.sidecar, decisions: p.decisions };
    twice.workspace.model.softwareSystems[1]!.id = "page";
    expect(() => sameHidden(sightOf(p, SECRET), p, twice)).toThrow(HiddenPart);
  });
});

it("refuses a view of another project", () => {
  const [p, q] = [shop(), shop()];
  expect(() => editSeen(p, sightOf(q, SECRET).see(q), () => undefined)).toThrow("not of this project");
});

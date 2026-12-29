/** What a person does with a coding agent's changes in a draft (Wave 36, DRF-03): sees them run by run and where each stands now, takes out single ones whatever people did since, and puts the draft back, each as one step that can be undone. */

import fs from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { agentChanges, putBack, takeOut } from "../../src/core/agentChanges.js";
import { parseBatch } from "../../src/core/batch.js";
import { editDraft, draftWith } from "../../src/core/batchEdit.js";
import { createDecision, updateDecision } from "../../src/core/decisions.js";
import { setPositions } from "../../src/core/diagrams.js";
import { Drafts, versionOf } from "../../src/core/drafts.js";
import { createFlow, listFlows, updateFlow } from "../../src/core/flows.js";
import * as ops from "../../src/core/modelEdits.js";
import { flatten, type Units } from "../../src/core/modelUnits.js";
import { NotFound, Project, type EditFn } from "../../src/core/project.js";
import { addSticky } from "../../src/core/stickies.js";
import { importToDraft } from "../../src/import/importer.js";
import { readReview, setDecision } from "../../src/import/review.js";
import { AGENT_NOT_LISTED } from "../../src/server/agentAuth.js";
import { NEEDS_WHOLE } from "../../src/shared/hidingWords.js";
import type { AgentChangeState, TakenOut } from "../../src/shared/types.js";
import { change, element, failAt, filesOf, line, mainOf, newDraft, place as served, remove, send, versionOf as versionIn, type Ops } from "./agentDraftFixture.js";
import { demoDir, ok, tmpDir, type Res } from "./helpers.js";
import { sampleImport, SAMPLE_NOTES, typeIntake } from "./importFixture.js";
import { shop } from "./visibleFixture.js";

beforeEach(() => {
  vi.stubEnv("XDG_CONFIG_HOME", tmpDir());
  return () => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  };
});

/** The shop with one draft, and what an agent and a person do in it. */
function place(inDraft?: EditFn<unknown>, inMain?: Parameters<typeof shop>[0]) {
  const main = shop(inMain);
  const drafts = new Drafts(main);
  const id = drafts.create("Payments", "", "Ann");
  if (inDraft) drafts.get(id).edit(inDraft);
  const now = (): Project => drafts.get(id);
  const version = (): string => versionOf(now());
  return {
    main,
    dir: main.root,
    drafts,
    id,
    now,
    version,
    folder: drafts.folder(id),
    agent: (...list: Ops) => editDraft(drafts, id, { operations: parseBatch(list), sight: null, agent: "ann" }),
    person: (fn: EditFn<unknown>) => void now().edit(fn),
    look: (more: { run?: number; take?: string } = {}) => agentChanges(drafts, id, more),
    take: (...keys: string[]) => takeOut(drafts, id, { run: agentChanges(drafts, id).run!, keys, version: version() }),
    back: (run = agentChanges(drafts, id).run!) => putBack(drafts, id, { run, version: version() }),
  };
}
type Place = ReturnType<typeof place>;

const unitsOf = (p: Project): Units => flatten(p.workspace, p.sidecar, p.decisions);
/** The model of a draft but for where its boxes stand: what is compared after an undo. */
const modelOf = (p: Pick<Place, "now">): [string, unknown][] => [...unitsOf(p.now())].filter(([k]) => !/^(?:vel|vrel|lay)/.test(k)).sort(([a], [b]) => (a < b ? -1 : 1));
const states = (p: Place): Record<string, AgentChangeState> => Object.fromEntries(p.look().rows.map((r) => [r.key, r.state]));
const has = (p: Place, id: string): boolean => ops.buildIndex(p.now().workspace).elements.has(id);
const el = (p: Place, id: string) => ops.elementSummary(ops.buildIndex(p.now().workspace), id);
const steps = (p: Place, title = "Buy"): string[] =>
  listFlows(p.now().workspace)
    .find((f) => f.title === title)!
    .steps.map((s) => s.relationshipId);
const words = (r: TakenOut["gone"]): string => r.lines.map((l) => l.line).join("\n");

describe("what an agent changed", () => {
  it("nothing yet: an empty list and no run", () => {
    const p = place();
    expect(p.look()).toEqual({ runs: [], run: null, changes: null, rows: [], version: p.version(), changedSince: false, updatedSince: false });
    expect(() => p.look({ run: 1 })).toThrow(NotFound);
    expect(() => p.look({ take: "el:web" })).toThrow(ops.ModelError);
  });

  it("is the change set from before the run to how the agent left it, with a key for every row", () => {
    const p = place((ws, sc) => ops.updateElement(ws, sc, "bank", { description: "By a person, before" }));
    p.agent(element("container", "Ledger", "shop", { ref: "$l" }), line("payments", "$l", "Books in"), change("web", { description: "Nicer", tags: { Access: "Open" } }), remove("payments--bank"));
    const r = p.look();
    expect(r).toMatchObject({ run: 1, runs: [{ run: 1, usable: true, by: "ann", made: false }], changedSince: false, updatedSince: false, version: p.version() });
    expect(r.changes!.elements.map((c) => [c.id, c.change])).toEqual(
      expect.arrayContaining([
        ["ledger", "added"],
        ["web", "changed"],
      ]),
    );
    expect(r.changes!.elements.some((c) => c.id === "bank")).toBe(false);
    expect(Object.fromEntries(r.rows.map((x) => [`${x.type} ${x.id}`, x.key]))).toMatchObject({
      "element ledger": "el:ledger",
      "element web": "el:web",
      "relationship payments--ledger": "rel:payments--ledger",
      "relationship payments--bank": "rel:payments--bank",
      "flow flow-buy": "view:flow-buy",
    });
    const { elements, relationships, flows, decisions, settings, stickies, acks, marks } = r.changes!;
    expect(r.rows.map((x) => `${x.type} ${x.id}`).sort()).toEqual(
      [...elements, ...relationships, ...flows, ...decisions, ...settings, ...stickies, ...acks, ...marks].map((c) => `${c.type} ${c.id}`).sort(),
    );
    expect(new Set(r.rows.map((x) => x.state))).toEqual(new Set(["there"]));
  });

  it("says for each where it stands now: there, taken out, or changed since", () => {
    const p = place();
    p.agent(change("web", { description: "Nicer" }), change("api", { description: "Better" }), change("bank", { description: "Bigger" }), element("container", "Ledger", "shop"));
    p.person((ws, sc) => {
      ops.updateElement(ws, sc, "api", { description: "" });
      ops.updateElement(ws, sc, "bank", { owner: "Bo" });
      ops.deleteElement(ws, "ledger");
    });
    expect(states(p)).toEqual({ "el:web": "there", "el:api": "out", "el:bank": "since", "el:ledger": "out" });
    expect(p.look().changedSince).toBe(true);
  });

  it("places that the page gives do not count as a change of anybody", () => {
    const p = place();
    p.agent(change("web", { description: "Nicer" }));
    p.now().edit((ws) => setPositions(ws, "containers-shop", { web: { x: 5, y: 5 } }), false);
    p.person((ws) => setPositions(ws, "containers-shop", { web: { x: 50, y: 5 } }));
    expect(p.look()).toMatchObject({ changedSince: false, rows: [{ key: "el:web", state: "there" }] });
  });

  it("shows any run that is kept, and by itself the newest that can be used", () => {
    const p = place();
    p.agent(change("web", { description: "One" }));
    p.person((ws, sc) => ops.updateElement(ws, sc, "api", { description: "Mine" }));
    p.agent(change("web", { description: "Two" }));
    expect(p.look({ run: 1 })).toMatchObject({ run: 1, changedSince: true, rows: [{ key: "el:web", state: "since" }] });
    fs.rmSync(path.join(p.dir, ".dp", "trash", "drafts", p.id, "2", "run.json"));
    const r = p.look();
    expect(r).toMatchObject({
      run: 1,
      runs: [
        { run: 2, usable: false, problem: expect.stringContaining("damaged") },
        { run: 1, usable: true },
      ],
    });
    expect(() => p.look({ run: 2 })).toThrow(/is damaged or not whole/);
    expect(() => p.look({ run: 7 })).toThrow("These changes of the agent are not kept on this computer, or not any more: dp keeps the last 5 runs of a draft, for 30 days (.dp/trash/drafts).");
  });

  it("in a draft that the agent made, all of it since main", () => {
    const p = place();
    const { id } = draftWith(p.drafts, { title: "By it", description: "", author: null }, { operations: parseBatch([change("web", { description: "Nicer" })]), sight: null, agent: "ann" });
    expect(agentChanges(p.drafts, id)).toMatchObject({ runs: [{ made: true }], rows: [{ key: "el:web", state: "there" }] });
    putBack(p.drafts, id, { run: 1, version: versionOf(p.drafts.get(id)) });
    expect(unitsOf(p.drafts.get(id))).toEqual(unitsOf(p.main));
  });
});

/** Take out `keys`, looked at first: what `take` says beforehand is what happens, it is one step, and undo and redo work. */
function takes(p: Place, ...keys: string[]): TakenOut {
  const before = [p.look(), modelOf(p), p.now().undoStack.length] as const;
  const said = keys.length === 1 ? p.look({ take: keys[0]! }).take : undefined;
  expect([p.look(), modelOf(p)]).toEqual(before.slice(0, 2)); // a look changes nothing
  const main = mainOf(p.dir);
  const { ok: done, version, ...r } = p.take(...keys);
  expect([done, version]).toEqual([true, p.version()]);
  if (said) expect(said).toEqual(r);
  expect(p.now().undoStack.length).toBe(before[2] + 1);
  const after = modelOf(p);
  p.now().undo();
  expect(modelOf(p)).toEqual(before[1]);
  p.now().redo();
  expect(modelOf(p)).toEqual(after);
  expect(new Project(p.dir).loadErrors).toEqual([]);
  expect(p.now().loadErrors).toEqual([]);
  expect(mainOf(p.dir)).toEqual(main);
  return r;
}

describe("taking out one change of an agent", () => {
  it("an addition goes, with what is in it and connects it, and the rest stays", () => {
    const p = place();
    p.agent(element("container", "Ledger", "shop", { ref: "$l" }), element("component", "Books", "$l", { ref: "$b" }), line("payments", "$b", "Books in"), change("web", { description: "Nicer" }));
    const r = takes(p, "el:ledger");
    expect(r).toMatchObject({ taken: ["el:ledger"], left: [], back: { lines: [] } });
    expect(words(r.gone)).toMatch(/Books/);
    expect([has(p, "ledger"), has(p, "books"), el(p, "web").description]).toEqual([false, false, "Nicer"]);
    expect(states(p)).toMatchObject({ "el:ledger": "out", "el:web": "there" });
  });

  it("an added element that a person has connected since: their line goes too, and is named", () => {
    const p = place();
    p.agent(element("container", "Ledger", "shop"));
    p.person((ws) => {
      ops.createRelationship(ws, { sourceId: "web", destinationId: "ledger", description: "Reads the balance of" });
      addSticky(ws, "containers-shop", { text: "Look here", x: 1, y: 1, on: "ledger" }, { id: "st-mine" });
    });
    const r = takes(p, "el:ledger");
    expect(words(r.gone)).toContain("Reads the balance of");
    expect(has(p, "ledger")).toBe(false);
    expect(JSON.stringify(p.now().workspace)).toContain("Look here"); // a note that was stuck to it stays
  });

  it("an added element that a person moved something into: that goes back to where it was", () => {
    const p = place();
    p.agent(element("container", "Ledger", "shop"));
    p.person((ws, sc) => {
      ops.updateElement(ws, sc, "payments", { description: "Mine" });
      ops.moveElement(ws, "payments", "ledger");
    });
    takes(p, "el:ledger");
    expect([has(p, "ledger"), el(p, "payments")]).toEqual([false, expect.objectContaining({ parentId: "api", description: "Mine" })]);
  });

  it("the same on two levels: what stood in something that goes back too goes back into it, and what a person moved into that stays there", () => {
    const p = place((ws) => ops.createElement(ws, { kind: "container", id: "jobs", name: "The jobs", parentId: "shop" }));
    p.agent(element("softwareSystem", "Desk", undefined, { ref: "$d" }), element("container", "Ledger", "$d"));
    p.person((ws) => {
      ops.moveElement(ws, "payments", "ledger"); // was in the api, which goes to the desk as well
      ops.moveElement(ws, "api", "desk");
      ops.moveElement(ws, "page", "jobs"); // was in the web
      ops.moveElement(ws, "jobs", "desk");
      // Its target was in the api, and it was moved to what goes, as a hand edit of the file can do.
      ops.buildIndex(ws).rel("page--orders").destinationId = "ledger";
    });
    const r = takes(p, "el:desk");
    expect(["desk", "ledger"].map((id) => has(p, id))).toEqual([false, false]);
    expect(Object.fromEntries(["payments", "orders", "api", "page", "jobs"].map((id) => [id, has(p, id) && el(p, id).parentId]))).toEqual({
      payments: "api",
      orders: "api",
      api: "shop",
      page: "jobs",
      jobs: "shop",
    });
    expect(ops.buildIndex(p.now().workspace).rel("page--orders")).toMatchObject({ sourceId: "page", destinationId: "orders" });
    expect(words(r.gone)).not.toMatch(/payments|page/);
  });

  it("a change goes back to how it was before the run, and what a person did in the same object stays", () => {
    const p = place((ws, sc) => ops.updateElement(ws, sc, "web", { description: "By a person", owner: "Ann" }));
    p.agent(change("web", { description: "By the agent", technology: ["Go"], tags: { Access: "Open" } }));
    p.person((ws, sc) => ops.updateElement(ws, sc, "web", { owner: "Bo", notes: "Mine" }));
    const r = takes(p, "el:web");
    expect(r).toMatchObject({ taken: ["el:web"], left: [], changed: [{ type: "element", id: "web", name: "The web" }] });
    expect(el(p, "web")).toMatchObject({ description: "By a person", technologies: [], tags: {}, owner: "Bo", notes: "Mine" });
  });

  it("a field that a person changed again stays as they left it, and is named", () => {
    const p = place();
    p.agent(change("web", { description: "By the agent", owner: "Agents" }));
    p.person((ws, sc) => ops.updateElement(ws, sc, "web", { description: "By a person" }));
    const r = takes(p, "el:web");
    expect(r).toMatchObject({ taken: ["el:web"], left: [{ key: "el:web", name: "The web", why: "Somebody changed the same since, so this stays as it is: Description." }] });
    expect(el(p, "web")).toMatchObject({ description: "By a person", owner: "" });
    // Nothing is left to take out of it then.
    expect(p.look({ take: "el:web" }).take).toMatchObject({ taken: [], left: [{ key: "el:web" }] });
    expect(() => p.take("el:web")).toThrow(/^Nothing was changed\. Somebody changed the same since/);
  });

  it("a removal comes back with everything that went with it, also in a flow, a note and a connector", () => {
    const p = place((ws) => addSticky(ws, "components-api", { text: "On it", x: 1, y: 1, on: "payments" }, { id: "st-on" }));
    const [before, buy] = [modelOf(p), steps(p)];
    p.agent(remove("payments"));
    expect(steps(p)).not.toEqual(buy);
    const r = takes(p, "el:payments");
    expect(r).toMatchObject({ taken: ["el:payments"], left: [], gone: { lines: [] } });
    expect(words(r.back)).toMatch(/Buy/);
    expect([modelOf(p), steps(p)]).toEqual([before, buy]);
  });

  it("a removal comes back beside what a person did meanwhile: other words for the flow, a system they removed", () => {
    const p = place();
    p.agent(remove("payments"));
    p.person((ws) => {
      const flow = listFlows(ws).find((f) => f.title === "Buy")!;
      updateFlow(ws, flow.key, { description: "How it is paid" });
      ops.deleteElement(ws, "bank"); // `payments` had a line to it
    });
    const r = takes(p, "el:payments");
    expect(has(p, "payments")).toBe(true);
    expect(ops.buildIndex(p.now().workspace).relationships.has("payments--bank")).toBe(false);
    expect(ops.buildIndex(p.now().workspace).relationships.has("payments--keys")).toBe(true);
    expect(steps(p)).toEqual(["customer--page", "orders--vault", "page--orders", "payments--keys"]);
    expect(listFlows(p.now().workspace)[0]!.description).toBe("How it is paid");
    expect([words(r.back).includes("payments to bank"), r.left]).toEqual([false, []]);
  });

  it("what would be a guess stays as the person left it, and is named: a flow whose steps they changed too", () => {
    const p = place();
    p.agent(remove("payments"));
    p.person((ws) => {
      const flow = listFlows(ws).find((f) => f.title === "Buy")!;
      updateFlow(ws, flow.key, { steps: [...flow.steps, { relationshipId: "customer--page", description: "Again" }] });
    });
    const r = takes(p, "el:payments");
    expect(r).toMatchObject({ taken: ["el:payments"], left: [{ key: "view:flow-buy", name: "Buy", why: "Somebody changed it since, so it does not get back what it lost with the removal." }] });
    expect(steps(p)).toEqual(["customer--page", "orders--vault", "page--orders", "customer--page"]);
  });

  it("a removal whose parent the agent removed too brings the parent back, without the rest that was in it", () => {
    const p = place();
    p.agent(remove("api"));
    p.look();
    const r = takes(p, "el:orders");
    expect([has(p, "api"), has(p, "orders"), has(p, "payments")]).toEqual([true, true, false]);
    expect(words(r.back)).toContain("The api");
    expect(el(p, "orders")).toMatchObject({ parentId: "api", codePaths: ["src/orders"] });
    // The rest is still there to bring back.
    const more = takes(p, "el:payments");
    expect([more.taken, has(p, "payments")]).toEqual([["el:payments"], true]);
  });

  it("a removal whose parent a person removed since cannot come back", () => {
    const p = place();
    p.agent(remove("payments"));
    p.person((ws) => ops.deleteElement(ws, "api"));
    const why = "Something that it needs was removed since, so it cannot go back to how it was.";
    expect(p.look({ take: "el:payments" }).take).toEqual({ taken: [], left: [{ key: "el:payments", name: "The payments", why }], gone: NONE, back: NONE, changed: [] });
    expect(() => p.take("el:payments")).toThrow(`Nothing was changed. ${why}`);
  });

  it("a removal whose ID or name somebody uses again does not write over it", () => {
    const p = place();
    p.agent(remove("bank"));
    p.person((ws) => ops.createElement(ws, { kind: "softwareSystem", id: "bank", name: "Another bank" }));
    expect(() => p.take("el:bank")).toThrow("Nothing was changed. There is something under the same ID again, so this one cannot come back.");
    const q = place();
    q.agent(remove("bank"));
    q.person((ws) => ops.createElement(ws, { kind: "softwareSystem", id: "other", name: "The bank" }));
    const before = filesOf(q.dir);
    expect(q.look({ take: "el:bank" }).take!.taken).toEqual([]);
    expect(() => q.take("el:bank")).toThrow(ops.ModelError);
    expect(filesOf(q.dir)).toEqual(before);
  });

  it("a change of something that a person removed since is left, and an addition that they removed is out already", () => {
    const p = place();
    p.agent(change("bank", { description: "Bigger" }), element("person", "Teller"), change("web", { description: "Nicer" }));
    p.person((ws) => {
      ops.deleteElement(ws, "bank");
      ops.deleteElement(ws, "teller");
    });
    const r = p.take("el:bank", "el:teller", "el:web", "el:web");
    expect(r).toMatchObject({
      taken: ["el:web"],
      left: [
        { key: "el:bank", name: "The bank", why: "Somebody removed it since." },
        { key: "el:teller", name: "Teller", why: "It is as it was before the agent's changes already." },
      ],
    });
  });

  it("a flow and a decision that a person made about an added element follow as with any delete", () => {
    const p = place();
    p.agent(element("container", "Ledger", "shop"), line("payments", "ledger", "Books in"));
    p.person((ws, _sc, decisions) => {
      const key = createFlow(ws, "Booking");
      updateFlow(ws, key, { steps: ["orders--payments", "payments--ledger"].map((relationshipId) => ({ relationshipId, description: "x" })) });
      createDecision(decisions, { title: "Books apart", affects: ["ledger", "api"], status: "accepted", date: "2026-12-29", context: "Why" });
    });
    const r = takes(p, "el:ledger");
    expect(words(r.gone)).toMatch(/Booking/);
    expect(steps(p, "Booking")).toEqual(["orders--payments"]);
    expect(p.now().decisions.find((d) => d.title === "Books apart")).toBeDefined();
    takes2(p);
  });

  it("only changes of the run, all or none of the keys", () => {
    const p = place((ws, sc) => ops.updateElement(ws, sc, "bank", { description: "Mine" }));
    p.agent(change("web", { description: "Nicer" }));
    const before = filesOf(p.dir);
    for (const keys of [["el:bank"], ["el:web", "el:nowhere"], ["x"]]) expect(() => p.take(...keys)).toThrow("The agent changed nothing of that name in these changes. Look at them again.");
    expect(() => p.look({ take: "el:bank" })).toThrow(ops.ModelError);
    expect(filesOf(p.dir)).toEqual(before);
  });

  it("an earlier run can be taken out of a draft that the agent went on with", () => {
    const p = place();
    p.agent(change("web", { description: "One" }), element("container", "Ledger", "shop"));
    p.person((ws, sc) => ops.updateElement(ws, sc, "api", { description: "Mine" }));
    p.agent(change("web", { owner: "Agents" }));
    const r = takeOut(p.drafts, p.id, { run: 1, keys: ["el:web", "el:ledger"], version: p.version() });
    expect(r.taken).toEqual(["el:web", "el:ledger"]);
    expect([el(p, "web"), el(p, "api").description]).toEqual([expect.objectContaining({ description: "", owner: "Agents" }), "Mine"]);
  });
});
const NONE = { lines: [], leftOut: 0, diagrams: 0, looks: 0 };
/** Whatever is left, all at once: nothing of it is in the way of the rest. */
function takes2(p: Place): void {
  const left = p.look().rows.filter((r) => r.state === "there" || r.state === "since");
  if (left.length) p.take(...left.map((r) => r.key));
}

describe("after an update from main", () => {
  const update = (p: Place, fn: EditFn<unknown>): void => {
    p.main.edit(fn);
    // Where both changed the same object, the changes of both.
    p.drafts.rebase(
      p.id,
      p.drafts.rebasePreview(p.id, []).rows.map(({ key, of }) => ({ key, of, take: "both" })),
    );
  };

  it("what is new from main is no change of the agent's, and stays when one is taken out", () => {
    const p = place();
    p.agent(change("web", { description: "Nicer" }), element("container", "Ledger", "shop"), remove("payments"));
    update(p, (ws, sc) => {
      ops.updateElement(ws, sc, "web", { owner: "Main" });
      ops.createElement(ws, { kind: "component", name: "Audit", parentId: "api" });
    });
    expect(p.look()).toMatchObject({ updatedSince: true, changedSince: false });
    expect(states(p)).toMatchObject({ "el:web": "there", "el:ledger": "there", "el:payments": "there" });
    takes(p, "el:web");
    expect(el(p, "web")).toMatchObject({ description: "", owner: "Main" });
    takes(p, "el:payments");
    takes(p, "el:ledger");
    expect([has(p, "payments"), has(p, "ledger"), has(p, "audit")]).toEqual([true, false, true]);
    expect(p.drafts.rebasePreview(p.id, []).rows).toEqual([]);
    expect(modelOf(p)).toEqual([...unitsOf(p.main)].filter(([k]) => !/^(?:vel|vrel|lay)/.test(k)).sort(([a], [b]) => (a < b ? -1 : 1)));
  });

  it("an ID that main has now is not the agent's: main's own object is not taken out", () => {
    const p = place();
    p.agent(element("container", "Ledger", "shop", { description: "The agent's" }));
    p.main.edit((ws) => ops.createElement(ws, { kind: "container", id: "ledger", name: "Main ledger", parentId: "shop" }));
    const { rows } = p.drafts.rebasePreview(p.id, []);
    p.drafts.rebase(
      p.id,
      rows.map(({ key, of, options }) => ({ key, of, take: options.find((o) => o.take === "both")?.take ?? options[0]!.take })),
    );
    const r = p.look();
    expect(el(p, "ledger").name).toBe("Main ledger");
    const row = r.rows.find((x) => x.key === "el:ledger")!;
    expect(row.state).toBe("main");
    const before = filesOf(p.dir);
    expect(() => p.take("el:ledger")).toThrow(/^Nothing was changed\. Since the draft was updated, the main model has the same change, or something of its own under this ID/);
    expect(filesOf(p.dir)).toEqual(before);
  });

  it("the same change made in main is main's now", () => {
    const p = place();
    p.agent(change("web", { description: "Nicer" }), change("api", { description: "Better" }));
    update(p, (ws, sc) => ops.updateElement(ws, sc, "web", { description: "Nicer" }));
    expect(states(p)).toEqual({ "el:web": "main", "el:api": "there" });
    takes(p, "el:api");
    expect(el(p, "web").description).toBe("Nicer");
  });

  it("a decision that got a new number is still the person's, and names what comes back", () => {
    const p = place((_ws, _sc, decisions) => void createDecision(decisions, { title: "Pay later", affects: ["payments"], status: "accepted", date: "2026-12-29", context: "Why" }));
    p.agent(remove("payments"));
    update(p, (_ws, _sc, decisions) => void createDecision(decisions, { title: "Pay now", affects: [], status: "accepted", date: "2026-12-29", context: "Why" }));
    const titles = (): string[] =>
      p
        .now()
        .decisions.slice(-2)
        .map((d) => `${d.id} ${d.title} ${d.affects.join()}`);
    const was = titles();
    expect(was).toEqual(["0006 Pay now ", "0007 Pay later payments"]);
    takes(p, "el:payments");
    expect(titles()).toEqual(was);
  });
});

describe("putting the draft back to before a run", () => {
  it("undoes all of it and what people did since, in one step with undo and redo, and gives the mark that was there", () => {
    const p = place((ws, sc) => ops.updateElement(ws, sc, "bank", { description: "Before" }));
    p.agent(change("web", { description: "One" }));
    p.person((ws, sc) => ops.updateElement(ws, sc, "api", { description: "Between" }));
    const [before, mark, between] = [draftFiles(p), markOf(p), modelOf(p)];
    p.agent(remove("payments"), element("container", "Ledger", "shop"));
    p.person((_ws, _sc, decisions) => updateDecision(decisions, "0001", { title: "Mine since" }));
    const [after, main] = [draftFiles(p), mainOf(p.dir)];
    const n = p.now().undoStack.length;
    expect(p.back()).toEqual({ ok: true, version: p.version() });
    expect(draftFiles(p)).toEqual(before);
    expect([markOf(p), modelOf(p), p.now().undoStack.length]).toEqual([mark, between, n + 1]);
    p.now().undo();
    expect(draftFiles(p)).toEqual(after);
    p.now().redo();
    expect(draftFiles(p)).toEqual(before);
    expect(mainOf(p.dir)).toEqual(main);
    expect(() => p.back(2)).toThrow("The draft is as it was before these changes already, so there is nothing to put back.");
    // And on to before the run before it, where there was no mark.
    p.back(1);
    expect([markOf(p), el(p, "web").description, el(p, "api").description, el(p, "bank").description]).toEqual([undefined, "", "", "Before"]);
  });

  it("goes back behind an update from main, with the copy of main that the draft had", () => {
    const p = place((ws, sc) => ops.updateElement(ws, sc, "bank", { description: "Mine" }));
    const before = draftFiles(p);
    p.agent(change("web", { description: "Nicer" }));
    p.main.edit((ws, sc, decisions) => {
      ops.updateElement(ws, sc, "api", { description: "New in main" });
      createDecision(decisions, { title: "Also new", affects: [], status: "accepted", date: "2026-12-29", context: "Why" });
    });
    p.drafts.rebase(p.id, []);
    const [updated, main] = [draftFiles(p), mainOf(p.dir)];
    p.back();
    expect(draftFiles(p)).toEqual(before);
    expect(p.drafts.info(p.id).behind).toBeGreaterThan(0);
    p.now().undo();
    expect(draftFiles(p)).toEqual(updated);
    expect(p.drafts.info(p.id).behind).toBe(0);
    p.now().redo();
    expect([draftFiles(p), mainOf(p.dir)]).toEqual([before, main]);
    // It can be updated and applied as ever.
    p.drafts.rebase(p.id, []);
    p.drafts.apply(p.id);
    expect(p.main.workspace.model.softwareSystems.find((s) => s.id === "bank")!.description).toBe("Mine");
  });

  it("leaves planned code edits and the details of the draft alone", () => {
    const p = place();
    fs.mkdirSync(path.join(p.dir, "src", "web"), { recursive: true });
    fs.writeFileSync(path.join(p.dir, "src", "web", "a.ts"), "old");
    p.agent(change("web", { description: "Nicer" }));
    p.drafts.codePlan(p.id).write("src/web/a.ts", "new", "old");
    p.drafts.update(p.id, { title: "Better", branch: "feat/x" });
    p.back();
    expect(p.drafts.codePlan(p.id).content("src/web/a.ts")).toBe("new");
    expect(JSON.parse(fs.readFileSync(path.join(p.folder, "draft.json"), "utf-8"))).toMatchObject({ title: "Better", branch: "feat/x" });
  });

  it("works in a process that did not make the changes", () => {
    const p = place();
    const before = modelOf(p);
    p.agent(change("web", { description: "Nicer" }));
    const other = new Drafts(new Project(p.dir));
    const version = versionOf(other.get(p.id));
    expect(version).toBe(p.version());
    putBack(other, p.id, { run: 1, version });
    p.now().reloadIfChanged();
    expect(modelOf(p)).toEqual(before);
    other.get(p.id).undo();
    p.now().reloadIfChanged();
    expect(el(p, "web").description).toBe("Nicer");
  });

  it("can put a draft back when all its changes were taken out: only the mark goes then", () => {
    const p = place();
    p.agent(change("web", { description: "Nicer" }));
    p.take("el:web");
    expect(markOf(p)).toBeDefined();
    p.back();
    expect(markOf(p)).toBeUndefined();
    expect(() => p.back()).toThrow(ops.ModelError);
  });

  it.each(["put back", "take out"])("when any write of it fails, all is as it was: %s", (what) => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const start = (): Place => {
      const p = place();
      p.agent(change("web", { description: "Nicer" }), remove("payments"));
      p.main.edit((ws, sc) => ops.updateElement(ws, sc, "api", { description: "New in main" }));
      p.drafts.rebase(p.id, []);
      return p;
    };
    const go = (p: Place): unknown => (what === "put back" ? p.back() : p.take("el:payments"));
    const whole = start();
    const { calls } = failAt(whole.dir, 0);
    go(whole);
    vi.restoreAllMocks();
    let refused = 0;
    for (const [i, failed] of calls.entries()) {
      const p = start();
      const [before, n] = [filesOf(p.dir), p.now().undoStack.length];
      vi.spyOn(console, "error").mockImplementation(() => {});
      failAt(p.dir, i + 1);
      let error: unknown = null;
      try {
        go(p);
      } catch (e) {
        error = e;
      }
      vi.restoreAllMocks();
      if (error === null) continue;
      refused++;
      expect(filesOf(p.dir), `${failed}: ${String(error)}`).toEqual(before);
      expect(p.now().undoStack.length).toBe(n);
      go(p);
    }
    expect(refused).toBeGreaterThan(0);
  });

  it("is refused, with nothing changed, when the draft is reached through a link or its details cannot be read", () => {
    const p = place();
    p.agent(change("web", { description: "Nicer" }));
    const file = path.join(p.folder, "draft.json");
    const text = fs.readFileSync(file);
    fs.writeFileSync(file, "{ broken");
    let before = filesOf(p.dir);
    expect(() => p.back()).toThrow(/^The details of this draft \(its draft\.json\) cannot be read/);
    expect(filesOf(p.dir)).toEqual(before);
    fs.writeFileSync(file, text);
    const outside = path.join(tmpDir(), "base");
    fs.renameSync(path.join(p.folder, "base"), outside);
    fs.symlinkSync(outside, path.join(p.folder, "base"));
    before = filesOf(p.dir);
    expect(() => p.back()).toThrow(/the draft is not put back/);
    expect(filesOf(p.dir)).toEqual(before);
  });
});
const draftFiles = (p: Place): Record<string, string> =>
  Object.fromEntries(Object.entries(filesOf(p.folder.replace(/\/architecture.*/, ""))).filter(([f]) => f.startsWith(`architecture/drafts/${p.id}/`) && !f.endsWith("draft.json")));
const markOf = (p: Place): unknown => JSON.parse(fs.readFileSync(path.join(p.folder, "draft.json"), "utf-8")).agent;

describe("in an import draft", () => {
  it("what is taken out or put back is the draft's; the review of its items goes on as it was", () => {
    const dir = demoDir();
    typeIntake(dir, ...SAMPLE_NOTES);
    const main = new Project(dir);
    const drafts = new Drafts(main);
    const id = importToDraft(drafts, sampleImport(), { title: "Import C2", author: "Importer", date: "2026-11-16", evidence: null }).draftId;
    setDecision(drafts, id, "object:ledger-events", "accepted", "Ann");
    const review = (): unknown => readReview(main.dir, id);
    const [was, imported, first] = [review(), modelOf({ now: () => drafts.get(id) }), mainOf(dir)];
    editDraft(drafts, id, { operations: parseBatch([remove("ledger-events"), change("ledger-service", { description: "Another" })]), sight: null, agent: "ann" });
    // Taken out: the item is in the draft again, with its lines and the steps of the flow, and still accepted.
    const seen = agentChanges(drafts, id);
    const taken = takeOut(drafts, id, { run: 1, keys: seen.rows.map((r) => r.key), version: seen.version });
    expect(taken.left).toEqual([]);
    expect([modelOf({ now: () => drafts.get(id) }), review()]).toEqual([imported, was]);
    drafts.get(id).undo();
    putBack(drafts, id, { run: 1, version: versionOf(drafts.get(id)) });
    expect([modelOf({ now: () => drafts.get(id) }), review(), mainOf(dir)]).toEqual([imported, was, first]);
    // And what nobody accepted stays in the draft when it is applied.
    drafts.apply(id);
    expect(ops.buildIndex(main.workspace).elements.has("ledger-events")).toBe(true);
    expect(ops.buildIndex(main.workspace).elements.has("ledger-service")).toBe(false);
    expect(drafts.ids()).toContain(id);
  });
});

describe("the routes", () => {
  const USERS = [
    { name: "ada", role: "architect" },
    { name: "wil", role: "writer" },
    { name: "lou", role: "looker" },
    { name: "gina", role: "guest" },
  ];
  const refusal = (r: Res): [number, string] => [r.status, r.json().detail as string];

  it("answer a person, on the version they were shown", async () => {
    const { person, agent } = served();
    const id = await newDraft(person);
    expect(await ok(person.get(`/api/drafts/${id}/agent-changes`))).toMatchObject({ runs: [], run: null, changes: null, rows: [] });
    await send(agent(), id, [change("web", { description: "Nicer" }), change("api", { description: "Better" })]);
    const seen = await ok(person.get(`/api/drafts/${id}/agent-changes?run=1&take=el:web`));
    expect(seen).toMatchObject({ run: 1, version: await versionIn(person, id), take: { taken: ["el:web"], changed: [{ id: "web" }] } });
    const stale = { detail: "This changed since it was shown to you, so nothing was changed. Look at it again, then try again.", stale: true };
    const taken = await ok(person.post(`/api/drafts/${id}/take-out`, { run: 1, keys: ["el:web"], version: seen.version }));
    expect(taken).toMatchObject({ ok: true, taken: ["el:web"], version: await versionIn(person, id) });
    for (const [route, more] of [
      ["take-out", { keys: ["el:api"] }],
      ["put-back", {}],
    ] as const) {
      const r = await person.post(`/api/drafts/${id}/${route}`, { run: 1, version: seen.version, ...more });
      expect([r.status, r.json()]).toEqual([409, stale]);
    }
    expect(await ok(person.post(`/api/drafts/${id}/put-back`, { run: 1, version: taken.version }))).toMatchObject({ ok: true });
    expect((await ok(person.get("/api/state"))).drafts[0].agent).toBeUndefined();
    await ok(person.at(`draft:${id}`).post("/api/undo"));
    expect((await ok(person.get("/api/state"))).drafts[0].agent).toMatchObject({ by: "The every" });
  });

  it("refuse what they cannot read, with a sentence", async () => {
    const { person, agent } = served();
    const id = await newDraft(person);
    await send(agent(), id, [change("web", { description: "Nicer" })]);
    const version = await versionIn(person, id);
    const at = `/api/drafts/${id}`;
    const RUN = '"run" must be the number that dp gave a run of the agent\'s changes.';
    for (const q of ["run=0", "run=x", "run=1.5", "run=-1", "run="]) expect(refusal(await person.get(`${at}/agent-changes?${q}`))).toEqual([422, RUN]);
    expect((await person.get(`${at}/agent-changes?run=9`)).status).toBe(404);
    expect((await person.get(`${at}/agent-changes?take=`)).status).toBe(422);
    expect((await person.get("/api/drafts/none/agent-changes")).status).toBe(404);
    const keys = ["el:web"];
    const bad: [string, object, string][] = [
      ["put-back", { version }, RUN],
      ["put-back", { run: "1", version }, RUN],
      ["put-back", { run: 1 }, 'Send the "version" of the draft that you were shown.'],
      ["put-back", { run: 1, version, keys }, 'The request body must be a JSON object with only "run", "version".'],
      ["take-out", { run: 1, version }, '"keys" must be a list of 1 to 5000 keys of changes.'],
      ["take-out", { run: 1, version, keys: [] }, '"keys" must be a list of 1 to 5000 keys of changes.'],
      ["take-out", { run: 1, version, keys: [5] }, '"keys" must be a list of 1 to 5000 keys of changes.'],
      ["take-out", { run: 1, version, keys: ["el:api"] }, "The agent changed nothing of that name in these changes. Look at them again."],
    ];
    for (const [route, b, detail] of bad) expect([route, ...refusal(await person.post(`${at}/${route}`, b))]).toEqual([route, 422, detail]);
    expect(await versionIn(person, id)).toBe(version);
  });

  it("are for people who may edit that draft and see the whole project, never for an agent", async () => {
    const { dir, person, agent } = served(undefined, USERS);
    const [ada, wil, lou, gina] = [await person.as("ada"), await person.as("wil"), await person.as("lou"), await person.as("gina")];
    const [mine, hers] = [await newDraft(wil, "Mine"), await newDraft(ada, "Hers")];
    for (const id of [mine, hers]) await send(agent(), id, [change("web", { description: "Nicer" })]);
    const go = async (who: typeof ada, id: string): Promise<Res[]> => {
      const version = await versionIn(ada, id);
      return [await who.post(`/api/drafts/${id}/take-out`, { run: 1, keys: ["el:web"], version }), await who.post(`/api/drafts/${id}/put-back`, { run: 1, version })];
    };
    const before = filesOf(dir);
    for (const r of [...(await go(wil, hers)), ...(await go(lou, mine))]) expect(r.status).toBe(403);
    expect((await ok(lou.get(`/api/drafts/${mine}/agent-changes`))).rows).toHaveLength(1); // who sees the draft may look
    for (const r of [await gina.get(`/api/drafts/${mine}/agent-changes`), ...(await go(gina, mine))]) expect(refusal(r)).toEqual([403, NEEDS_WHOLE]);
    for (const who of [agent(), agent({ user: "wil" })])
      for (const r of [await who.get(`/api/drafts/${mine}/agent-changes`), ...(await go(who, mine))]) expect(refusal(r)).toEqual([403, AGENT_NOT_LISTED]);
    expect(filesOf(dir)).toEqual(before);
    expect((await go(wil, mine))[0]!.status).toBe(200);
    expect((await go(ada, hers))[0]!.status).toBe(200);
  });

  it("the rule about a person's own drafts holds for every route below a draft, and changes no other one", async () => {
    const { person } = served(undefined, USERS);
    const [ada, wil] = [await person.as("ada"), await person.as("wil")];
    const [mine, hers] = [await newDraft(wil, "Mine"), await newDraft(ada, "Hers")];
    const codes = async (id: string): Promise<number[]> => [
      (await wil.patch(`/api/drafts/${id}`, { description: "x" })).status,
      (await wil.post(`/api/drafts/${id}/rebase-preview`)).status,
      (await wil.post(`/api/drafts/${id}/rebase`)).status,
      (await wil.post(`/api/drafts/${id}/apply`)).status,
      (await wil.get(`/api/drafts/${id}/plan`)).status,
      (await wil.delete(`/api/drafts/${id}`)).status,
    ];
    expect(await codes(hers)).toEqual([403, 403, 403, 403, 200, 403]);
    // (422: main has not changed.)
    expect(await codes(mine)).toEqual([200, 200, 422, 403, 200, 403]); // a writer may edit their own, and discard or apply none
  });
});

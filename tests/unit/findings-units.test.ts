/** Acknowledgements of findings as units of the model (Wave 6): split and put back byte for byte, compared, merged, reverted and carried through a draft. */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { changesText } from "../../src/assistant/modelText.js";
import { ACKS_KEY, acksText, findingId, readAcks, writeAcks, type StoredAck } from "../../src/core/ackData.js";
import { acknowledgeFinding, clearAcknowledgement } from "../../src/core/acknowledgements.js";
import { diffMarkdown } from "../../src/core/cliReports.js";
import { parseSidecar, type Sidecar } from "../../src/core/designPerspectivesFile.js";
import { prune, syncViews } from "../../src/core/diagrams.js";
import { diffModels, type Snapshot } from "../../src/core/diff.js";
import { Drafts } from "../../src/core/drafts.js";
import { createFlow, deleteFlow, syncFlows, updateFlow } from "../../src/core/flows.js";
import { merge3, revertClosure, revertUnits } from "../../src/core/merge.js";
import { buildIndex, createElement, createRelationship, deleteElement, deleteRelationship, updateElement, withoutProperties } from "../../src/core/modelEdits.js";
import { flatten, unflatten, unitLabel, type Units } from "../../src/core/modelUnits.js";
import { Project } from "../../src/core/project.js";
import { addSticky } from "../../src/core/stickies.js";
import { dumpWorkspace, parseWorkspace, type Workspace } from "../../src/core/workspace.js";
import type { ObjectTarget } from "../../src/shared/types.js";
import { demoDir, demoWs } from "./helpers.js";

const RULE = "code/path-missing";
const CONT = "containers-internet-banking-system";
const ATM_LINE = "atm--mainframe-banking-system";
const PROJECT: ObjectTarget = { type: "project" };
const element = (id: string): ObjectTarget => ({ type: "element", id });
const relationship = (id: string): ObjectTarget => ({ type: "relationship", id });
const diagram = (id: string): ObjectTarget => ({ type: "diagram", id });

const idOf = (t: ObjectTarget, fact = "src/a") => findingId(RULE, t, [fact]);

/** Acknowledge a made-up finding about `t`. */
function say(ws: Workspace, t: ObjectTarget, reason: string, o: { by?: string; date?: string; fact?: string } = {}): string {
  const finding = idOf(t, o.fact);
  acknowledgeFinding(ws, buildIndex(ws), t, { finding, reason, by: o.by ?? "Ann", date: o.date ?? "2026-12-23" });
  return finding;
}
const clear = (ws: Workspace, t: ObjectTarget) => clearAcknowledgement(ws, buildIndex(ws), idOf(t));

/** The demo without the acknowledgement it comes with. */
function demo(): Snapshot {
  const dir = demoDir();
  const workspace = demoWs(dir);
  withoutProperties(workspace, [ACKS_KEY]);
  return { workspace, sidecar: parseSidecar(fs.readFileSync(path.join(dir, "architecture", "designperspectives.json"), "utf-8")) };
}

/** A changed copy, synced as `Project.edit` would. */
function changed(s: Snapshot, fn: (ws: Workspace, sc: Sidecar) => void): Snapshot {
  const workspace = structuredClone(s.workspace);
  const sidecar = structuredClone(s.sidecar);
  fn(workspace, sidecar);
  syncViews(workspace);
  syncFlows(workspace);
  prune(workspace, sidecar);
  return { workspace, sidecar };
}

const units = (s: Snapshot): Units => flatten(s.workspace, s.sidecar);
/** The model of the units, synced as every edit does (the elements a view lists are worked out again). */
function back(u: Units): Workspace {
  const { ws } = unflatten(u);
  syncViews(ws);
  syncFlows(ws);
  return ws;
}

/** One acknowledgement on each kind of holder, and one more on the ATM. */
const everywhere = (ws: Workspace) => {
  say(ws, PROJECT, 'Two lines,\nwith "quotes" | a pipe.');
  say(ws, element("atm"), "Second by name, first in the list.", { fact: "src/z" });
  say(ws, element("atm"), "Known.");
  say(ws, element("security-component"), "Known.");
  say(ws, relationship(ATM_LINE), "Known.");
  say(ws, diagram(CONT), "Known.");
  say(ws, diagram("flow-sign-in"), "Known.");
};

describe("split into units and put back", () => {
  it("gives the same file, byte for byte, with one unit per acknowledgement", () => {
    // With sticky notes on the same views, stored before and after the acknowledgement.
    const s = changed(demo(), (ws) => {
      addSticky(ws, CONT, { text: "before", x: 1, y: 2 }, { id: "st-1" });
      everywhere(ws);
      addSticky(ws, "flow-sign-in", { text: "after", x: 1, y: 2 }, { id: "st-2" });
    });
    const u = units(s);
    const acks = [...u.keys()].filter((k) => k.startsWith("ack:"));
    expect(acks.sort()).toEqual(
      [
        `ack:project:${idOf(PROJECT)}`,
        `ack:el:atm:${idOf(element("atm"), "src/z")}`,
        `ack:el:atm:${idOf(element("atm"))}`,
        `ack:el:security-component:${idOf(element("security-component"))}`,
        `ack:rel:${ATM_LINE}:${idOf(relationship(ATM_LINE))}`,
        `ack:view:${CONT}:${idOf(diagram(CONT))}`,
        `ack:view:flow-sign-in:${idOf(diagram("flow-sign-in"))}`,
      ].sort(),
    );
    expect(JSON.stringify([...u].filter(([k]) => !k.startsWith("ack:")))).not.toContain(ACKS_KEY);
    const ws = back(u);
    expect(dumpWorkspace(ws)).toBe(dumpWorkspace(s.workspace));
    // The order of the list is the stored one, not the order of the IDs.
    expect(readAcks(buildIndex(ws).el("atm")).map((a) => a.reason)).toEqual(["Second by name, first in the list.", "Known."]);
    // And once more from the file as it is read again.
    expect(dumpWorkspace(back(flatten(parseWorkspace(dumpWorkspace(s.workspace)), s.sidecar)))).toBe(dumpWorkspace(s.workspace));
  });

  it("the project's own: alone in the workspace's properties, and beside others", () => {
    const s = changed(demo(), (ws) => say(ws, PROJECT, "Known."));
    expect(units(s).has("ws:properties")).toBe(false);
    expect(dumpWorkspace(back(units(s)))).toBe(dumpWorkspace(s.workspace));
    const more = changed(s, (ws) => (ws.properties = { ...ws.properties, "structurizr.x": "y" }));
    expect(units(more).get("ws:properties")).toEqual({ t: "ws", k: "properties", v: { "structurizr.x": "y" } });
    expect(dumpWorkspace(back(units(more)))).toBe(dumpWorkspace(more.workspace));
  });

  it("a file without acknowledgements is written as before, and dp.acks is always written in one place", () => {
    const s = demo();
    expect(dumpWorkspace(back(units(s)))).toBe(dumpWorkspace(s.workspace));
    expect(dumpWorkspace(s.workspace)).not.toContain(ACKS_KEY);
    // First in the properties of a file edited by hand: the last after the next save (on a view, only sticky notes come after).
    const holdersOf = (ws: Workspace) => {
      const idx = buildIndex(ws);
      return [ws, idx.el("atm"), idx.rel(ATM_LINE), ws.views.containerViews[0]!, ws.views.dynamicViews[0]!];
    };
    addSticky(s.workspace, CONT, { text: "note", x: 1, y: 2 }, { id: "st-1" });
    const text = acksText([{ finding: idOf(element("atm")), reason: "Known.", date: "2026-12-23" }]);
    for (const h of holdersOf(s.workspace)) h.properties = { [ACKS_KEY]: text, ...h.properties, "x.later": "1" };
    const again = parseWorkspace(dumpWorkspace(s.workspace));
    const last = holdersOf(again).map((h) => Object.keys(h.properties!).at(-1));
    expect(last).toEqual([ACKS_KEY, ACKS_KEY, ACKS_KEY, "dp.stickies", ACKS_KEY]);
    expect(Object.keys(again.views.containerViews[0]!.properties!).at(-2)).toBe(ACKS_KEY);
    expect(dumpWorkspace(back(units({ ...s, workspace: again })))).toBe(dumpWorkspace(s.workspace));
  });

  it("a value that is not as dp writes it stays whole on its object", () => {
    const s = demo();
    const el = buildIndex(s.workspace).el("atm");
    for (const raw of ["not json", `[ {"finding":"${idOf(element("atm"))}","reason":"Known.","date":"2026-12-23"} ]`]) {
      el.properties = { ...el.properties, [ACKS_KEY]: raw };
      const u = units(s);
      expect([...u.keys()].some((k) => k.startsWith("ack:"))).toBe(false);
      expect(buildIndex(back(u)).el("atm").properties![ACKS_KEY]).toBe(raw);
      expect(dumpWorkspace(back(u))).toBe(dumpWorkspace(s.workspace));
    }
  });

  it("one whose holder is not there is dropped without a word", () => {
    const u = units(changed(demo(), (ws) => say(ws, element("atm"), "Known.")));
    const key = [...u.keys()].find((k) => k.startsWith("ack:"))!;
    const unit = u.get(key)!;
    if (unit.t !== "ack") throw new Error("not an acknowledgement");
    for (const holder of ["el:gone", "rel:gone", "view:gone"]) u.set(`ack:${holder}:x`, { ...unit, holder });
    expect(dumpWorkspace(back(u)).split(ACKS_KEY)).toHaveLength(2);
    expect(unitLabel(unit)).toBe('Acknowledgement of code/path-missing on "atm"');
    expect(unitLabel({ ...unit, holder: "project" })).toBe("Acknowledgement of code/path-missing on the project");
  });
});

describe("compared", () => {
  it("each is a change of its own, with its reason, its diagram and a place in the counts; its object is not changed by it", () => {
    const a = demo();
    const b = changed(a, everywhere);
    const cs = diffModels(a, b, "base");
    expect(cs.elements).toEqual([]);
    expect(cs.relationships).toEqual([]);
    expect(cs.flows).toEqual([]);
    expect(cs.settings).toEqual([]);
    expect(cs.summary).toMatchObject({ added: 7, changed: 0, removed: 0 });
    // The diagram a change of the line itself points to.
    const line = changed(a, (ws) => (buildIndex(ws).rel(ATM_LINE).technology = "HTTPS"));
    const lineHome = diffModels(a, line, "base").relationships[0]!.homeKey;
    expect(lineHome).toBeTruthy();
    const by = new Map(cs.acks.map((c) => [c.name, c]));
    expect([...by.keys()]).toHaveLength(6); // two on the ATM have the same name
    expect(cs.acks.map((c) => [c.name, c.homeKey])).toEqual(
      expect.arrayContaining([
        ["Acknowledgement of code/path-missing on the project", null],
        ['Acknowledgement of code/path-missing on "ATM"', "landscape"],
        ['Acknowledgement of code/path-missing on "Security Component"', "components-api-application"],
        ['Acknowledgement of code/path-missing on "ATM → Mainframe Banking System: Checks balances and records withdrawals in"', lineHome],
        ["Acknowledgement of code/path-missing on Internet Banking System — containers", CONT],
        ['Acknowledgement of code/path-missing on flow "Sign in"', "flow-sign-in"],
      ]),
    );
    const project = by.get("Acknowledgement of code/path-missing on the project")!;
    expect(project).toMatchObject({ id: idOf(PROJECT), type: "acknowledgement", change: "added", fields: [{ field: "reason", before: null, after: 'Two lines,\nwith "quotes" | a pipe.' }] });
  });

  it("a new reason, name or date is a change with those fields; one taken back is removed with what it said", () => {
    const a = changed(demo(), (ws) => {
      say(ws, element("atm"), "Old words.");
      say(ws, PROJECT, "Known.");
    });
    const b = changed(a, (ws) => {
      say(ws, element("atm"), "New words.", { by: "Bob", date: "2027-01-02" });
      clear(ws, PROJECT);
    });
    const cs = diffModels(a, b, "base");
    expect(cs.acks.map((c) => c.change).sort()).toEqual(["changed", "removed"]);
    expect(cs.acks.find((c) => c.change === "changed")!.fields).toEqual([
      { field: "reason", label: "Reason", before: "Old words.", after: "New words." },
      { field: "by", label: "By", before: "Ann", after: "Bob" },
      { field: "date", label: "Date", before: "2026-12-23", after: "2027-01-02" },
    ]);
    expect(cs.acks.find((c) => c.change === "removed")!.fields).toEqual([{ field: "reason", label: "Reason", before: "Known.", after: null }]);
    expect(diffModels(a, a, "base").acks).toEqual([]);
  });

  it("one typed into the file by hand is shown as an acknowledgement; only what is put back is split by dp's own form", () => {
    const before = demo();
    const after = changed(before, (ws) => {
      say(ws, element("atm"), "Known.");
      const el = buildIndex(ws).el("atm");
      el.properties![ACKS_KEY] = JSON.stringify(JSON.parse(el.properties![ACKS_KEY]!), null, 2);
    });
    const cs = diffModels(before, after, "main");
    expect(cs.acks.map((a) => a.change)).toEqual(["added"]);
    expect(cs.elements).toEqual([]);
    expect([...units(after).keys()].filter((k) => k.startsWith("ack:"))).toEqual([]);
    expect(dumpWorkspace(unflatten(units(after)).ws)).toContain(ACKS_KEY);
  });

  it("the Markdown gives a long reason whole", () => {
    const before = demo();
    const long = `${"w ".repeat(490)}END`;
    const added = changed(before, (ws) => void say(ws, element("atm"), long));
    expect(diffMarkdown(diffModels(before, added, "main"), before, added, "main", "draft")).toContain(`${long} |`);
    const reworded = changed(added, (ws) => void say(ws, element("atm"), `${long}!`));
    expect(diffMarkdown(diffModels(added, reworded, "main"), added, reworded, "main", "draft")).toContain("END!");
  });

  it("the Markdown and the text BMO gets name the rule, the object and the reason, never who acknowledged", () => {
    const a = changed(demo(), (ws) => {
      say(ws, element("atm"), "Old words.", { by: "Ann Example" });
      say(ws, PROJECT, "Same words.", { by: "Ann Example" });
    });
    const b = changed(a, (ws) => {
      say(ws, element("atm"), "New words.", { by: "Bob Example" });
      say(ws, PROJECT, "Same words.", { by: "Bob Example" });
      say(ws, element("database"), "A | pipe\nand a line.", { by: "Bob Example" });
      // Line breaks only a file written by hand can hold.
      const { properties } = buildIndex(ws).el("database");
      properties![ACKS_KEY] = properties![ACKS_KEY]!.replace("and a line.", "and\\ra\\u2028line.");
    });
    const cs = diffModels(a, b, "base");
    const md = diffMarkdown(cs, a, b, "main", "draft");
    expect(md).toContain("### Acknowledgements\n\n| Change | Finding and object | Reason |");
    const text = changesText(cs);
    expect(text).toContain("Acknowledgements of findings:");
    for (const out of [md, text]) {
      expect(out).toContain('code/path-missing on "ATM"');
      expect(out).toMatch(/Old words\..*New words\./);
      expect(out).toContain('code/path-missing on "Database"');
      expect(out).not.toMatch(/Ann Example|Bob Example/);
    }
    // One row per acknowledgement, whatever its reason holds.
    const section = md.slice(md.indexOf("### Acknowledgements"));
    expect(section.split("\n").filter((l) => l.startsWith("| ")).length).toBe(4);
    expect(section).toContain("A \\| pipe and a line.");
    expect(section).not.toMatch(/[\r\u2028]/);
  });
});

describe("merged", () => {
  function merged(base: Snapshot, ours: Snapshot, theirs: Snapshot) {
    const r = merge3(units(base), units(ours), units(theirs));
    return { conflicts: r.conflicts, units: r.units, ws: back(r.units) };
  }
  const on = (ws: Workspace, id: string): StoredAck[] => readAcks(buildIndex(ws).elements.get(id));
  const ATM = element("atm");

  it("different findings of one object acknowledged on both sides are both kept, also when the object changed", () => {
    const base = demo();
    const ours = changed(base, (ws, sc) => {
      say(ws, ATM, "From main.", { fact: "src/main" });
      updateElement(ws, sc, "atm", { description: "Changed on main" });
    });
    const theirs = changed(base, (ws) => say(ws, ATM, "From the draft.", { fact: "src/draft" }));
    const r = merged(base, ours, theirs);
    expect(r.conflicts).toEqual([]);
    expect(
      on(r.ws, "atm")
        .map((a) => a.reason)
        .sort(),
    ).toEqual(["From main.", "From the draft."]);
    expect(buildIndex(r.ws).el("atm").description).toBe("Changed on main");
  });

  it("the same finding added on both sides, or changed on both, keeps main's words with no conflict", () => {
    const base = demo();
    for (const t of [ATM, PROJECT, relationship(ATM_LINE), diagram(CONT)]) {
      const start = changed(base, (ws) => say(ws, t, "At first."));
      for (const from of [base, start]) {
        const r = merged(
          from,
          changed(from, (ws) => say(ws, t, "Main's words.")),
          changed(from, (ws) => say(ws, t, "The draft's words.")),
        );
        expect(r.conflicts).toEqual([]);
        const text = dumpWorkspace(r.ws);
        expect(text).toContain("Main's words.");
        expect(text).not.toContain("The draft's words.");
        expect(text.split(ACKS_KEY)).toHaveLength(2);
      }
    }
  });

  it("a change on one side alone wins; removed on both is gone", () => {
    const base = changed(demo(), (ws) => say(ws, ATM, "At first."));
    const said = changed(base, (ws) => say(ws, ATM, "Changed."));
    const gone = changed(base, (ws) => clear(ws, ATM));
    for (const [o, t] of [
      [said, base],
      [base, said],
    ] as const)
      expect(on(merged(base, o, t).ws, "atm").map((a) => a.reason)).toEqual(["Changed."]);
    for (const [o, t] of [
      [gone, base],
      [base, gone],
      [gone, gone],
    ] as const) {
      const r = merged(base, o, t);
      expect(r.conflicts).toEqual([]);
      expect(dumpWorkspace(r.ws)).not.toContain(ACKS_KEY);
    }
  });

  it("removed on one side and changed on the other is a conflict that names it", () => {
    const base = changed(demo(), (ws) => {
      say(ws, ATM, "At first.");
      say(ws, PROJECT, "At first.");
    });
    const said = changed(base, (ws) => {
      say(ws, ATM, "Changed.");
      say(ws, PROJECT, "Changed.");
    });
    const gone = changed(base, (ws) => {
      clear(ws, ATM);
      clear(ws, PROJECT);
    });
    for (const [o, t] of [
      [said, gone],
      [gone, said],
    ] as const) {
      expect(
        merge3(units(base), units(o), units(t))
          .conflicts.map((c) => c.label)
          .sort(),
      ).toEqual(['Acknowledgement of code/path-missing on "atm"', "Acknowledgement of code/path-missing on the project"]);
    }
  });

  it("one whose object is gone after the merge goes with it, with no conflict, whatever happened to it", () => {
    const base = changed(demo(), (ws) => {
      say(ws, element("statement-job"), "At first.");
      say(ws, relationship(ATM_LINE), "At first.");
    });
    const drop = changed(base, (ws) => {
      deleteElement(ws, "statement-job");
      deleteRelationship(ws, ATM_LINE);
    });
    expect(dumpWorkspace(drop.workspace)).not.toContain(ACKS_KEY);
    const other = changed(base, (ws) => {
      say(ws, element("statement-job"), "Changed.");
      say(ws, element("statement-job"), "Another.", { fact: "src/other" });
      say(ws, relationship(ATM_LINE), "Changed.");
      say(ws, relationship(ATM_LINE), "Another.", { fact: "src/other" });
    });
    for (const [o, t] of [
      [drop, other],
      [other, drop],
    ] as const) {
      const r = merged(base, o, t);
      expect(r.conflicts).toEqual([]);
      expect(buildIndex(r.ws).elements.has("statement-job")).toBe(false);
      expect([...r.units.keys()].filter((k) => k.startsWith("ack:"))).toEqual([]);
      expect(dumpWorkspace(r.ws)).not.toContain(ACKS_KEY);
    }
  });
});

describe("reverted (an item rejected or held)", () => {
  /** What the closure takes along for `seeds`, and the model without them. */
  function revert(base: Snapshot, draft: Snapshot, seeds: string[]) {
    const [B, T] = [units(base), units(draft)];
    const set = revertClosure(B, T, seeds);
    return { acks: [...set.keys].filter((k) => k.startsWith("ack:")).sort(), ws: back(revertUnits(B, T, set.keys)), set };
  }

  it("goes with a new element, its relationships, its diagrams and a new flow", () => {
    const base = demo();
    let rel = "";
    let flow = "";
    const draft = changed(base, (ws) => {
      createElement(ws, { kind: "container", id: "cache", name: "Cache", parentId: "internet-banking-system" });
      createElement(ws, { kind: "component", id: "cache-client", name: "Cache Client", parentId: "cache" });
      rel = createRelationship(ws, { sourceId: "api-application", destinationId: "cache", description: "Reads from" });
      flow = createFlow(ws, "Cached read");
      updateFlow(ws, flow, { steps: [{ relationshipId: rel }] });
      for (const t of [element("cache"), element("cache-client"), relationship(rel), diagram("components-cache"), diagram(flow), element("atm"), PROJECT]) say(ws, t, "Fine.");
    });
    const r = revert(base, draft, ["el:cache"]);
    expect(r.acks).toEqual([element("cache"), element("cache-client"), relationship(rel), diagram("components-cache")].map((t) => ackKey(t)).sort());
    // The flow's own stays with the flow, and what is about something else is not touched.
    const left = dumpWorkspace(r.ws);
    for (const t of [diagram(flow), element("atm"), PROJECT]) expect(left).toContain(idOf(t));
    expect(left.split(ACKS_KEY)).toHaveLength(4);
    expect(revert(base, draft, [`view:${flow}`]).acks).toEqual([ackKey(diagram(flow))]);
    expect(revert(base, draft, [`rel:${rel}`]).acks).toEqual([ackKey(relationship(rel))]);
  });

  it("comes back with an object the draft removed, and brings back the object when it is the one asked for", () => {
    const base = changed(demo(), (ws) => {
      for (const t of [element("statement-job"), relationship(ATM_LINE), diagram("flow-sign-in"), element("database")]) say(ws, t, "Fine.");
    });
    const draft = changed(base, (ws) => {
      deleteElement(ws, "statement-job");
      deleteRelationship(ws, ATM_LINE);
      deleteFlow(ws, "flow-sign-in");
      clear(ws, element("database"));
    });
    for (const [t, key] of [
      [element("statement-job"), "el:statement-job"],
      [relationship(ATM_LINE), `rel:${ATM_LINE}`],
      [diagram("flow-sign-in"), "view:flow-sign-in"],
    ] as const) {
      const r = revert(base, draft, [key]);
      expect(r.acks, key).toEqual([ackKey(t)]);
      expect(dumpWorkspace(r.ws)).toContain(idOf(t));
      expect(r.set.because.get(ackKey(t))).toBe(key);
      expect([...revert(base, draft, [ackKey(t)]).set.keys]).toContain(key);
    }
    // Taken back in the draft on an object that is still there: a change of its own, which stays.
    expect(revert(base, draft, ["el:database"]).acks).toEqual([]);
    expect(revert(base, draft, [ackKey(element("database"))]).acks).toEqual([ackKey(element("database"))]);
  });
});

const ackKey = (t: ObjectTarget) => `ack:${t.type === "project" ? "project" : `${{ element: "el", relationship: "rel", diagram: "view" }[t.type]}:${t.id}`}:${idOf(t)}`;

describe("in a draft", () => {
  it("is listed, applied to main and undone; a rejected deletion keeps main's", () => {
    const main = new Project(demoDir());
    main.edit((ws) => say(ws, element("statement-job"), "Main's own."));
    const drafts = new Drafts(main);
    const id = drafts.create("Look at the findings");
    const draft = drafts.get(id);
    draft.edit((ws) => {
      say(ws, element("atm"), "One supplier, by contract.");
      say(ws, PROJECT, "Known.");
      deleteElement(ws, "statement-job");
    });
    expect(drafts.revertUnits(id, ["el:statement-job"])).toContain(ackKey(element("statement-job")));
    const preview = drafts.preview(id);
    expect(preview.conflicts).toEqual([]);
    expect(preview.changes.acks.map((c) => [c.change, c.name])).toEqual(
      expect.arrayContaining([
        ["added", 'Acknowledgement of code/path-missing on "ATM"'],
        ["added", "Acknowledgement of code/path-missing on the project"],
      ]),
    );
    expect(preview.changes.acks).toHaveLength(2);
    const before = dumpWorkspace(main.workspace);
    drafts.apply(id);
    expect(readAcks(main.workspace)).toMatchObject([{ reason: "Known.", by: "Ann" }]);
    expect(readAcks(buildIndex(main.workspace).el("atm"))).toMatchObject([{ reason: "One supplier, by contract." }]);
    expect(readAcks(buildIndex(main.workspace).el("statement-job"))).toMatchObject([{ reason: "Main's own." }]);
    main.undo();
    expect(dumpWorkspace(main.workspace)).toBe(before);
  });

  it("an edit that empties the last one leaves the file as it was", () => {
    const main = new Project(demoDir());
    const before = dumpWorkspace(main.workspace);
    main.edit((ws) => say(ws, PROJECT, "Known."));
    main.edit((ws) => writeAcks(ws, []));
    expect(dumpWorkspace(main.workspace)).toBe(before);
  });
});

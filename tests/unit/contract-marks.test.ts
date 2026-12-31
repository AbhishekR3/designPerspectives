/** A mark that a contract was checked, as a unit of the model (Wave 13): split and put back byte for byte, merged without a conflict, compared, left out of plans, copies and prompts, and hidden with the contract it is of. */

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { changesText, withoutMarks } from "../../src/assistant/modelText.js";
import { relationshipText } from "../../src/assistant/runTask.js";
import { acknowledgeFinding } from "../../src/core/acknowledgements.js";
import { ACKS_KEY, findingId, writeAcks } from "../../src/core/ackData.js";
import { diffMarkdown } from "../../src/core/cliReports.js";
import { buildPlanItems } from "../../src/core/codingPlan.js";
import { CONTRACT_KEY, CONTRACT_SEEN_KEY, contractKey, markKey, marksText, storedContracts, storedMarks, writeMarks, type StoredMark } from "../../src/core/contractData.js";
import { diffModels } from "../../src/core/diff.js";
import { DiskCode } from "../../src/core/codeFiles.js";
import { Drafts } from "../../src/core/drafts.js";
import { finish } from "../../src/core/findings.js";
import { keepBoth } from "../../src/core/keepBoth.js";
import { DRAFT_ON_MAIN, merge3, modelOf, revertClosure, revertUnits } from "../../src/core/merge.js";
import { buildIndex, createRelationship, deleteRelationship, ModelError, updateElement, updateRelationship } from "../../src/core/modelEdits.js";
import { flatten, sameUnit, unflatten, unitLabel, type Units } from "../../src/core/modelUnits.js";
import { Project, type EditFn } from "../../src/core/project.js";
import { needSeenStep, touchesHidden } from "../../src/core/seenDrafts.js";
import { closesPath } from "../../src/core/visibility.js";
import { editSeen, HiddenPart } from "../../src/core/visibleEdit.js";
import { sightOf, type VisibleModel } from "../../src/core/visibleModel.js";
import { dumpWorkspace, type Workspace } from "../../src/core/workspace.js";
import { EXISTS_NOW, removedProperties } from "../../src/export/options.js";
import { createHubApp } from "../../src/server/hub.js";
import { CONTRACT_MARKS_MAX, type ContractRef } from "../../src/shared/types.js";
import { demoDir, tmpDir } from "./helpers.js";
import { byHand, EDITS, editOf, SECRET, shop } from "./visibleFixture.js";

const API = { kind: "openapi", file: "api/shop.json" } as const;
const VAULT = { kind: "openapi", file: "api/vault.json" } as const;
const GET = "/paths/~1orders/get";
/** The visible line that the marks stand on. */
const ON = "orders--payments";

const mark = (over: Partial<StoredMark> = {}): StoredMark => ({ ...API, pointer: GET, hash: "1:aa", by: "Ann", date: "2026-12-20", ...over }) as StoredMark;
const line = (ws: Workspace, id = ON): ReturnType<ReturnType<typeof buildIndex>["rel"]> => buildIndex(ws).rel(id);
const marksOn = (ws: Workspace, id = ON): StoredMark[] => storedMarks(line(ws, id));
const check = (ws: Workspace, ...marks: StoredMark[]): void => {
  const named = new Set(marks.map(contractKey));
  writeMarks(line(ws), [...marksOn(ws).filter((m) => !named.has(contractKey(m))), ...marks]);
};

/** The shop with a contract on a line anyone sees, one on a line to the vault, and marks of both on a third line. */
const withContracts = (more?: EditFn<unknown>): Project =>
  shop((ws, sc, decisions) => {
    updateRelationship(ws, "page--orders", { contract: [API] });
    updateRelationship(ws, "orders--vault", { contract: [VAULT] });
    check(ws, mark(), mark({ ...VAULT, pointer: "/paths/~1keys/get" }));
    more?.(ws, sc, decisions);
  });
const SEEN = markKey(ON, mark());
const SECRET_MARK = markKey(ON, mark({ ...VAULT, pointer: "/paths/~1keys/get" }));

const unitsOf = (p: Pick<Project, "workspace" | "sidecar" | "decisions">): Units => flatten(p.workspace, p.sidecar, p.decisions);
/** The units of the model after an edit of a copy. */
function edited(p: Project, fn: (ws: Workspace) => void): Units {
  const ws = structuredClone(p.workspace);
  fn(ws);
  return flatten(ws, p.sidecar, p.decisions);
}

describe("a mark as a unit", () => {
  it("is taken out of its line and put back byte for byte", () => {
    const p = withContracts((ws) =>
      acknowledgeFinding(ws, buildIndex(ws), { type: "relationship", id: ON }, { finding: findingId("labels", { type: "relationship", id: ON }, []), reason: "Fine", date: "2026-12-20" }),
    );
    const units = unitsOf(p);
    expect([...units.keys()].filter((k) => k.startsWith("seen:")).sort()).toEqual([SEEN, SECRET_MARK].sort());
    const rel = units.get(`rel:${ON}`)!;
    expect(rel.t === "rel" && rel.v.properties).toBeFalsy();
    const back = modelOf(units).workspace;
    expect(line(back).properties).toEqual(line(p.workspace).properties);
    const text = dumpWorkspace(back);
    expect(text).toBe(dumpWorkspace(p.workspace));
    expect(text.indexOf(`"${CONTRACT_SEEN_KEY}"`)).toBeLessThan(text.indexOf(`"${ACKS_KEY}"`));
    expect(unitLabel(units.get(SEEN)!)).toBe(`Contract check of GET /orders on "${ON}"`);
  });

  it("stays in its line when it was typed by hand in another form", () => {
    const text = JSON.stringify([mark()], null, 1);
    const p = byHand(withContracts(), (ws) => {
      const r = ws.model.softwareSystems[0].containers
        .flatMap((c: any) => c.components ?? [])
        .flatMap((c: any) => c.relationships ?? [])
        .find((x: any) => x.id === ON);
      r.properties[CONTRACT_SEEN_KEY] = text;
    });
    expect([...unitsOf(p).keys()].some((k) => k.startsWith("seen:"))).toBe(false);
    p.edit((ws, sc) => updateElement(ws, sc, "page", { description: "x" }));
    expect(line(new Project(p.root).workspace).properties![CONTRACT_SEEN_KEY]).toBe(text);
  });

  it("leaves a model without contracts as it is", () => {
    const p = shop();
    expect([...unitsOf(p).keys()].some((k) => k.startsWith("seen:"))).toBe(false);
    expect(dumpWorkspace(p.workspace)).not.toContain("dp.contract");
  });
});

describe("a merge", () => {
  const p = withContracts();
  const base = unitsOf(p);
  const merged = (ours: Units, theirs: Units): { marks: StoredMark[]; conflicts: number; ws: Workspace } => {
    const { units, conflicts } = merge3(base, ours, theirs, DRAFT_ON_MAIN);
    const { ws } = unflatten(units);
    return { marks: buildIndex(ws).relationships.has(ON) ? marksOn(ws) : [], conflicts: conflicts.length, ws };
  };
  const hashes = (marks: StoredMark[]): string[] => marks.filter((m) => m.file === API.file).map((m) => m.hash);
  const ours = edited(p, (ws) => check(ws, mark({ hash: "1:main", date: "2026-12-22" })));
  const theirs = edited(p, (ws) => check(ws, mark({ hash: "1:draft", date: "2026-12-21" })));

  it("keeps the draft's of two that changed, whichever is newer, with no conflict", () => {
    expect(merged(ours, theirs)).toMatchObject({ conflicts: 0 });
    expect(hashes(merged(ours, theirs).marks)).toEqual(["1:draft"]);
    expect(hashes(merged(theirs, ours).marks)).toEqual(["1:main"]);
  });

  it("keeps one that both added, and one that one side changed and the other took away", () => {
    const added = (hash: string): Units => edited(p, (ws) => check(ws, mark({ pointer: "/paths/~1new/get", hash })));
    expect(merged(added("1:a"), added("1:b"))).toMatchObject({ conflicts: 0 });
    expect(merged(added("1:a"), added("1:b")).marks.find((m) => m.pointer === "/paths/~1new/get")!.hash).toBe("1:b");
    const without = edited(p, (ws) => writeMarks(line(ws), []));
    expect(hashes(merged(without, theirs).marks)).toEqual(["1:draft"]);
    expect(hashes(merged(ours, without).marks)).toEqual(["1:main"]);
    expect(merged(without, base).marks).toEqual([]);
  });

  it("lets it go with its line, without a conflict, whoever deleted that", () => {
    const deleted = edited(p, (ws) => deleteRelationship(ws, ON));
    for (const { ws, conflicts } of [merged(deleted, theirs), merged(ours, deleted)]) {
      expect(conflicts).toBe(0);
      expect(buildIndex(ws).relationships.has(ON)).toBe(false);
    }
  });

  it("never makes a line hold more than it may", () => {
    const many = (from: string, date: string): Units => edited(p, (ws) => check(ws, ...Array.from({ length: CONTRACT_MARKS_MAX - 2 }, (_, i) => mark({ pointer: `/paths/${from}${i}/get`, date }))));
    const { marks, conflicts } = merged(many("a", "2026-12-23"), many("b", "2026-12-24"));
    expect(conflicts).toBe(0);
    expect(marks).toHaveLength(CONTRACT_MARKS_MAX);
    expect(marks.filter((m) => m.date === "2026-12-24")).toHaveLength(CONTRACT_MARKS_MAX - 2);
  });

  it("brings back the marks of a line that comes back, and takes them away with a line that goes", () => {
    const deleted = edited(p, (ws) => deleteRelationship(ws, ON));
    const { keys } = revertClosure(base, deleted, [`rel:${ON}`]);
    expect(keys.has(SEEN)).toBe(true);
    expect(marksOn(unflatten(revertUnits(base, deleted, keys)).ws)).toHaveLength(2);
    const added = edited(p, (ws) => {
      const id = createRelationship(ws, { sourceId: "web", destinationId: "bank", description: "new" });
      writeMarks(line(ws, id), [mark()]);
    });
    const id = [...added.keys()].find((k) => k.startsWith("rel:") && !base.has(k))!.slice(4);
    expect(revertClosure(base, added, [`rel:${id}`]).keys.has(markKey(id, mark()))).toBe(true);
    // The mark alone does not take its line along.
    expect(revertClosure(base, theirs, [SEEN]).keys).toEqual(new Set([SEEN]));
  });
});

describe("a draft that is updated from main", () => {
  /** The shop, a draft with an edit, and main with an edit made meanwhile. */
  function both(inDraft: (ws: Workspace) => void, inMain: (ws: Workspace) => void): { p: Project; drafts: Drafts; id: string } {
    const p = withContracts();
    const drafts = new Drafts(p);
    const id = drafts.create("Mine");
    drafts.get(id).edit((ws) => inDraft(ws));
    p.edit((ws) => inMain(ws));
    return { p, drafts, id };
  }
  const hash = (ws: Workspace): string | undefined => marksOn(ws).find((m) => m.file === API.file && m.pointer === GET)?.hash;

  it("keeps its own mark, and asks and tells nothing", () => {
    const { p, drafts, id } = both(
      (ws) => check(ws, mark({ hash: "1:draft" })),
      (ws) => check(ws, mark({ hash: "1:main" }), mark({ pointer: "/paths/~1new/get" })),
    );
    expect(drafts.rebasePreview(id)).toMatchObject({ rows: [], open: 0, notes: [], mainChanged: true });
    drafts.rebase(id);
    expect(hash(drafts.get(id).workspace)).toBe("1:draft");
    expect(marksOn(drafts.get(id).workspace)).toHaveLength(3);
    expect(drafts.preview(id).changes.marks.map((c) => c.change)).toEqual(["changed"]);
    const before = dumpWorkspace(p.workspace);
    drafts.apply(id);
    expect(hash(p.workspace)).toBe("1:draft");
    p.undo();
    expect(dumpWorkspace(p.workspace)).toBe(before);
  });

  it("loses a mark with the line that main deleted, and takes none of main's for a line it deleted itself", () => {
    const [one, two] = [
      both(
        (ws) => check(ws, mark({ hash: "1:draft" })),
        (ws) => deleteRelationship(ws, ON),
      ),
      both(
        (ws) => deleteRelationship(ws, ON),
        (ws) => check(ws, mark({ hash: "1:main" })),
      ),
    ];
    for (const { drafts, id } of [one, two]) {
      expect(drafts.rebasePreview(id)).toMatchObject({ rows: [], open: 0, notes: [] });
      drafts.rebase(id);
      expect(buildIndex(drafts.get(id).workspace).relationships.has(ON)).toBe(false);
      expect(dumpWorkspace(drafts.get(id).workspace)).not.toContain("1:draft");
    }
  });

  it("puts the contracts of both together when that is what a person chooses", () => {
    const { drafts, id } = both(
      (ws) => updateRelationship(ws, "page--orders", { contract: [API, { kind: "sample" }] }),
      (ws) => updateRelationship(ws, "page--orders", { contract: [API, { kind: "openapi", file: "api/more.json" }] }),
    );
    const [row] = drafts.rebasePreview(id).rows;
    expect(row!.key).toBe("rel:page--orders");
    const choice = [{ key: row!.key, take: "both" as const, of: row!.of }];
    expect(drafts.rebasePreview(id, choice).open).toBe(0);
    drafts.rebase(id, choice);
    expect(storedContracts(line(drafts.get(id).workspace, "page--orders"))).toHaveLength(3);
  });
});

describe("the contracts themselves", () => {
  const p = withContracts();
  const rel = (contract: ContractRef[]): any => edited(p, (ws) => updateRelationship(ws, "page--orders", { contract })).get("rel:page--orders");
  const SCHEMA = { kind: "jsonschema", file: "schemas/a.json", direction: "message" } as const;

  it("of two sides that each added one are kept together", () => {
    const both = keepBoth(rel([API]), rel([API, SCHEMA]), rel([API, { kind: "sample" }])) as any;
    expect(storedContracts(both.v)).toHaveLength(3);
    expect(storedContracts(both.v)).toEqual(expect.arrayContaining([API, SCHEMA, { kind: "sample" }]));
    const removed = keepBoth(rel([API]), rel([SCHEMA]), rel([API, { kind: "sample" }])) as any;
    expect(storedContracts(removed.v)).toHaveLength(2);
    expect(storedContracts(removed.v)).toEqual(expect.arrayContaining([SCHEMA, { kind: "sample" }]));
  });

  it("are not put together when that is more than a line may hold", () => {
    const many = (from: string): ContractRef[] => [API, ...Array.from({ length: 7 }, (_, i) => ({ kind: "openapi" as const, file: `${from}/${i}.json` }))];
    expect(keepBoth(rel([API]), rel(many("a")), rel(many("b")))).toBeNull();
  });

  it("are one field of their line in a comparison, and a doc item of the coding plan with no JSON in it", () => {
    const after = structuredClone(p.workspace);
    updateRelationship(after, "page--orders", { contract: [API, SCHEMA] });
    const next = { workspace: after, sidecar: p.sidecar, decisions: p.decisions };
    const cs = diffModels(p, next, "base");
    expect(cs.relationships.map((c) => [c.id, c.fields.map((f) => f.label)])).toEqual([["page--orders", ["Contracts"]]]);
    expect(diffMarkdown(cs, p, next, "a", "b")).toContain("| OpenAPI file api/shop.json | OpenAPI file api/shop.json; JSON Schema file schemas/a.json, message |");
    expect(changesText(cs)).toContain('Contracts: "OpenAPI file api/shop.json" -> "OpenAPI file api/shop.json; JSON Schema file schemas/a.json, message"');
    const items = buildPlanItems(p, next, cs, null);
    expect(items.map((i) => [i.id, i.kind])).toEqual([["rel:page--orders:doc", "model"]]);
    expect(items[0]!.details.join()).not.toMatch(/[{}]/);
  });
});

describe("a comparison", () => {
  const p = withContracts();
  const next = { workspace: structuredClone(p.workspace), sidecar: p.sidecar, decisions: p.decisions };
  check(next.workspace, mark({ hash: "1:bb", by: "Bob", date: "2026-12-27" }), mark({ pointer: "/paths/~1new/post", date: "2026-12-27" }));
  writeMarks(
    line(next.workspace),
    marksOn(next.workspace).filter((m) => m.file !== VAULT.file),
  );
  const cs = diffModels(p, next, "base");

  it("lists marks on their own: their line, and no setting, is changed", () => {
    expect([cs.relationships, cs.settings, cs.elements]).toEqual([[], [], []]);
    expect(cs.marks.map((c) => [c.type, c.change, c.id]).sort()).toEqual(
      [
        ["mark", "changed", SEEN],
        ["mark", "added", markKey(ON, mark({ pointer: "/paths/~1new/post" }))],
        ["mark", "removed", SECRET_MARK],
      ].sort(),
    );
    expect(cs.summary).toMatchObject({ added: 1, changed: 1, removed: 1 });
    const changed = cs.marks.find((c) => c.change === "changed")!;
    expect(changed.name).toMatch(/^Contract check of GET \/orders on ".*"$/);
    expect(changed.homeKey).toBeTruthy();
    expect(changed.fields.map((f) => [f.field, f.before, f.after])).toEqual([
      ["content", null, null],
      ["by", "Ann", "Bob"],
      ["date", "2026-12-20", "2026-12-27"],
    ]);
  });

  it("says so in dp diff, without who checked", () => {
    const text = diffMarkdown(cs, p, next, "a", "b");
    expect(text).toContain("### Contracts marked as checked");
    expect(text).toMatch(/GET \/orders on ".*" \| Content, By, Date: 2026-12-20 → 2026-12-27/);
    expect(text).not.toMatch(/Ann|Bob/);
    expect(diffMarkdown(diffModels(p, p, "base"), p, p, "a", "b")).not.toContain("Contracts marked");
  });

  it("asks nothing of the coding plan, and tells BMO nothing", () => {
    expect(buildPlanItems(p, next, cs, null)).toEqual([]);
    const told = withoutMarks(cs);
    expect(told.marks).toEqual([]);
    expect(told.summary).toMatchObject({ added: 0, changed: 0, removed: 0 });
    expect(changesText(told)).toBe("Changes against base: 0 added, 0 changed, 0 removed.\n");
    const none = diffModels(p, p, "base");
    expect(withoutMarks(none)).toBe(none);
  });
});

describe("a prompt", () => {
  it("has a contract in one line of words, and never a mark", () => {
    const p = withContracts();
    expect(relationshipText(p, "page--orders")).toContain("\nContract: OpenAPI file api/shop.json");
    const text = relationshipText(p, ON);
    expect(text).not.toMatch(/Contract|Ann|1:aa/);
    expect(text).toBe(relationshipText(shop(), ON));
  });
});

it("a project started from a copy of another has its contracts and none of its marks", async () => {
  const hub = tmpDir();
  const from = withContracts();
  fs.cpSync(from.root, path.join(hub, "shop"), { recursive: true });
  fs.writeFileSync(path.join(hub, "hub.json"), JSON.stringify({ projects: [{ id: "shop", name: "Shop", path: "shop" }] }));
  const { app } = createHubApp(hub);
  const r = await app.request("/api/hub/projects", {
    method: "POST",
    headers: { "content-type": "application/json", host: "localhost" },
    body: JSON.stringify({ id: "copy", name: "Copy", template: "copy", from: "shop" }),
  });
  expect(r.status, await r.clone().text()).toBeLessThan(300);
  const at = (JSON.parse(fs.readFileSync(path.join(hub, "hub.json"), "utf-8")) as { projects: { id: string; path: string }[] }).projects.find((x) => x.id === "copy")!.path;
  const text = fs.readFileSync(path.join(hub, at, "architecture", "workspace.json"), "utf-8");
  expect(text).toContain(`"${CONTRACT_KEY}"`);
  expect(text).not.toContain(CONTRACT_SEEN_KEY);
});

it("an export without contracts has neither the contracts nor the marks", () => {
  expect(removedProperties({ without: new Set(["contracts"]), with: new Set() })).toEqual([CONTRACT_KEY, CONTRACT_SEEN_KEY]);
  expect(EXISTS_NOW).toContain("contracts");
});

// ------------------------------------------------------------------ what a role cannot see

const see = (p: Project): VisibleModel => sightOf(p, SECRET).see(p);
const guest = <T>(p: Project, fn: EditFn<T>): T => editSeen(p, see(p), fn);

describe("for a role that does not see the vault", () => {
  it("a mark goes with the contract it is of, and nothing of either is left", () => {
    const v = see(withContracts());
    expect(marksOn(v.workspace).map((m) => m.file)).toEqual([API.file]);
    expect(v.hidden.marks).toEqual(new Set([SECRET_MARK]));
    expect(JSON.stringify([v.workspace, [...v.units]])).not.toMatch(/api\/vault|keys\/get/);
  });

  it("so does one whose contract is on no line any more, or is of the example data of a hidden line", () => {
    const orphan = mark({ file: "api/old.json" });
    const samples = ["payments--keys", "page--orders", "payments--bank"].map((id) => mark({ kind: "sample", file: undefined, pointer: undefined, line: id }));
    const p = withContracts((ws) => {
      check(ws, orphan, ...samples);
      updateRelationship(ws, "payments--keys", { contract: [{ kind: "sample" }] });
      updateRelationship(ws, "page--orders", { contract: [API, { kind: "sample" }] });
    });
    expect(marksOn(see(p).workspace).map((m) => m.line ?? m.file)).toEqual([API.file, "page--orders"]);
  });

  it("the file of a hidden line's contract is closed, unless a line that is shown has it too", () => {
    const closed = closesPath(see(withContracts()).hidden);
    expect([closed(VAULT.file), closed(API.file), closed("api/other.json")]).toEqual([true, false, false]);
    const both = withContracts((ws) => updateRelationship(ws, "payments--bank", { contract: [VAULT] }));
    expect(closesPath(see(both).hidden)(VAULT.file)).toBe(false);
    expect(marksOn(see(both).workspace)).toHaveLength(2);
    expect(storedContracts(line(see(both).workspace, "payments--bank"))).toEqual([VAULT]);
  });

  it("an entry with the ID of something hidden in a field dP does not know goes, and a plain word stays", () => {
    const p = byHand(withContracts(), (ws) => {
      const all = ws.model.softwareSystems[0].containers.flatMap((c: any) => c.components ?? []).flatMap((c: any) => c.relationships ?? []);
      const r = all.find((x: any) => x.id === "page--orders");
      r.properties[CONTRACT_KEY] = JSON.stringify([
        { ...API, "x-owner": "vault" },
        { kind: "protobuf", file: "a.proto", of: "keys" },
        { kind: "sample", direction: "data" },
      ]);
    });
    expect(JSON.parse(line(see(p).workspace, "page--orders").properties![CONTRACT_KEY]!)).toEqual([{ kind: "sample", direction: "data" }]);
  });

  it("cannot name the file of a hidden line's contract", () => {
    const p = withContracts();
    expect(() => guest(p, (ws) => updateRelationship(ws, "payments--bank", { contract: [VAULT] }))).toThrow(HiddenPart);
    guest(p, (ws) => updateRelationship(ws, "payments--bank", { contract: [{ ...VAULT, file: "api/bank.json" }] }));
    expect(storedContracts(line(p.workspace, "payments--bank"))).toHaveLength(1);
  });

  it("marks something as checked in the real model, beside the marks they do not see", () => {
    const p = withContracts();
    guest(p, (ws) => check(ws, mark({ hash: "1:gg", by: "Gina" }), mark({ pointer: "/paths/~1orders/post", by: "Gina" })));
    expect(marksText(marksOn(p.workspace))).toBe(
      marksText([mark({ hash: "1:gg", by: "Gina" }), mark({ pointer: "/paths/~1orders/post", by: "Gina" }), mark({ ...VAULT, pointer: "/paths/~1keys/get" })]),
    );
    guest(p, (ws) => writeMarks(line(ws), []));
    expect(marksOn(p.workspace).map((m) => m.file)).toEqual([VAULT.file]);
  });

  it("cannot mark what they do not see, which says nothing about whether it is there", () => {
    const outcome = (m: StoredMark): string => {
      const p = withContracts();
      try {
        guest(p, (ws) => check(ws, m));
        return "made";
      } catch (e) {
        return (e as ModelError).message;
      }
    };
    const [there, invented] = [outcome(mark({ ...VAULT, pointer: "/paths/~1keys/get" })), outcome(mark({ file: "api/none.json" }))];
    expect(there).toBe(invented);
    expect(there).not.toBe("made");
  });

  it("can change, take away and bring back a contract that was checked, and undo each step", () => {
    const p = withContracts();
    const sight = sightOf(p, SECRET);
    const step = (contract: ContractRef[]): void => guest(p, (ws) => updateRelationship(ws, "page--orders", { contract }));
    const before = dumpWorkspace(p.workspace);
    step([]);
    expect(marksOn(see(p).workspace)).toEqual([]);
    expect(marksOn(p.workspace)).toHaveLength(2);
    step([API]);
    expect(marksOn(see(p).workspace)).toEqual([mark()]);
    step([{ ...API, file: "api/moved.json" }]);
    for (let i = 0; i < 3; i++) {
      needSeenStep(sight, p, new DiskCode(p.root), "undo");
      p.undo();
    }
    expect(dumpWorkspace(p.workspace)).toBe(before);
    needSeenStep(sight, p, new DiskCode(p.root), "redo");
  });

  it("can delete a line with a mark they do not see, or an acknowledgement about a contract, and undo that", () => {
    const finding = findingId("contract/changed", { type: "relationship", id: ON }, ["x"]);
    const p = withContracts((ws) => acknowledgeFinding(ws, buildIndex(ws), { type: "relationship", id: ON }, { finding, reason: "The vault said so", date: "2026-12-20" }));
    expect(JSON.stringify(see(p).workspace)).not.toContain("The vault said so");
    const before = dumpWorkspace(p.workspace);
    guest(p, (ws) => deleteRelationship(ws, ON));
    expect(buildIndex(p.workspace).relationships.has(ON)).toBe(false);
    needSeenStep(sightOf(p, SECRET), p, new DiskCode(p.root), "undo");
    p.undo();
    expect(dumpWorkspace(p.workspace)).toBe(before);
  });

  it("applies a draft that changes a contract and marks it, with the hidden marks as main has them", () => {
    const p = withContracts();
    const drafts = new Drafts(p);
    const sight = sightOf(p, SECRET);
    const id = drafts.create("Mine");
    const draft = drafts.get(id);
    editSeen(draft, sight.see(draft, drafts.base(id)), (ws) => {
      updateRelationship(ws, "page--orders", { contract: [{ ...API, file: "api/v2.json" }] });
      check(ws, mark({ file: "api/v2.json", hash: "1:v2" }));
    });
    expect(touchesHidden(sight, drafts.base(id), draft)).toBe(false);
    p.edit((ws) => check(ws, mark({ ...VAULT, pointer: "/paths/~1keys/get", hash: "1:later" })));
    const preview = drafts.preview(id, { sight });
    expect(preview.conflicts).toEqual([]);
    expect(JSON.stringify(preview)).not.toMatch(/api\/vault|keys\/get/);
    drafts.apply(id, { sight });
    expect(marksOn(p.workspace).map((m) => [m.file, m.hash])).toEqual([
      ["api/shop.json", "1:aa"], // its contract is gone from the model: nobody is told, and the next check of the line takes it away
      ["api/v2.json", "1:v2"],
      ["api/vault.json", "1:later"],
    ]);
  });

  it("is told of no acknowledgement about a contract, and of none that is out of date", () => {
    // Acknowledgements on another line than the one their finding is about are out of date, whatever dp checks.
    const elsewhere = { type: "relationship", id: "payments--bank" } as const;
    const ids = ["contract/changed", "contract/breaking", "labels"].map((rule) => findingId(rule, elsewhere, ["x"]));
    const p = withContracts((ws) =>
      writeAcks(
        line(ws),
        ids.map((finding) => ({ finding, reason: "Fine", date: "2026-12-20" })),
      ),
    );
    const stale = (hidden?: VisibleModel["hidden"]): string[] => finish([], { workspace: p.workspace, index: buildIndex(p.workspace), hidden }).stale.map((s) => s.finding);
    expect(stale().sort()).toEqual([...ids].sort());
    expect(stale(see(p).hidden)).toEqual([ids[2]]);
  });

  it("random edits leave what is hidden as it was, and show what was made", () => {
    for (const seed of [1, 2, 3]) {
      const p = withContracts();
      const sight = sightOf(p, SECRET);
      const hiddenLines = [...sight.see(p).hidden.relationships].map((id) => `rel:${id}`);
      const kinds = [...Object.keys(EDITS), "contracts", "mark as checked", "contracts", "mark as checked", "delete a line"];
      const count = { made: 0, refused: 0, wrong: 0 };
      for (let i = 0; i < 90; i++) {
        const kind = kinds[(i * 7 + seed) % kinds.length]!;
        const view = sight.see(p);
        const real = unitsOf(p);
        const secret = [...real].filter(([key]) => key.startsWith("seen:") && !view.units.has(key));
        try {
          editSeen(p, view, editOf(kind, seed * 1000 + i));
        } catch (e) {
          if (!(e instanceof ModelError)) throw e;
          count[e instanceof HiddenPart ? "refused" : "wrong"]++;
          expect(e.message).not.toMatch(/vault/i);
          continue;
        }
        count.made++;
        const now = unitsOf(p);
        for (const key of hiddenLines) expect(sameUnit(real.get(key), now.get(key)), `${kind} ${key}`).toBe(true);
        for (const [key, u] of secret) if (u.t === "seen" && now.has(`rel:${u.rel}`)) expect(now.get(key), `${kind} ${key}`).toEqual(u);
        const fresh = new Project(p.root);
        const again = sightOf(fresh, SECRET).see(fresh);
        expect([...view.units.keys()]).toEqual([...again.units.keys()]);
        expect(view.hidden.key).toBe(again.hidden.key);
        expect(JSON.stringify([...view.units])).not.toMatch(/api\/vault|keys\/get/);
        needSeenStep(sight, p, new DiskCode(p.root), "undo");
      }
      expect(count.made, JSON.stringify(count)).toBeGreaterThan(50);
    }
  });
});

it("the demo has no contract, so nothing of it is hidden with one", () => {
  const p = new Project(demoDir());
  expect(sightOf(p, SECRET).see(p).hidden.marks.size).toBe(0);
});

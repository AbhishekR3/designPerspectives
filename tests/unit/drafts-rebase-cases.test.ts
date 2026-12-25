/** Updating a draft from main, the cases a team meets: each kind of data changed on both sides, several drafts from one start, a second update and a partly applied import. */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { findingId } from "../../src/core/ackData.js";
import { acknowledgeFinding } from "../../src/core/acknowledgements.js";
import { ChecklistStore, checklistPath } from "../../src/core/checklist.js";
import { createDecision, updateDecision } from "../../src/core/decisions.js";
import { emptySidecar, makeLens, type Sidecar } from "../../src/core/designPerspectivesFile.js";
import { setPositions } from "../../src/core/diagrams.js";
import { Drafts, RebaseConflict, registerDraftHooks } from "../../src/core/drafts.js";
import { createFlow, listFlows, updateFlow } from "../../src/core/flows.js";
import {
  buildIndex,
  createElement,
  createRelationship,
  deleteElement,
  deleteRelationship,
  moveElement,
  removeTagGroupEverywhere,
  setAttachments,
  storedKeyCode,
  storedRatings,
  updateElement,
  updateRelationship,
  type AttachOptions,
} from "../../src/core/modelEdits.js";
import { initProject, Project } from "../../src/core/project.js";
import { changeRules } from "../../src/core/rules/settings.js";
import { errors } from "../../src/core/validate.js";
import type { Workspace } from "../../src/core/workspace.js";
import { importToDraft } from "../../src/import/importer.js";
import { reviewPath } from "../../src/import/lastImport.js";
import { readReview, reviewHooks, setDecision } from "../../src/import/review.js";
import type { Decision, RebaseSide } from "../../src/shared/types.js";
import { demoDir, tmpDir } from "./helpers.js";
import { sampleImport, SAMPLE_NOTES, typeIntake } from "./importFixture.js";

type Edit = (ws: Workspace, sc: Sidecar, decs: Decision[]) => unknown;

/** Shop (Web, Api, Store), Bank (Ledger), lines between them and a tag group; `seed` adds to main before the draft is made. */
function shop(seed?: Edit) {
  const dir = tmpDir();
  initProject(dir);
  const main = new Project(dir);
  main.edit((ws, sc, decs) => {
    for (const name of ["Shop", "Bank"]) createElement(ws, { kind: "softwareSystem", name });
    for (const name of ["Web", "Api", "Store"]) createElement(ws, { kind: "container", parentId: "shop", name });
    createElement(ws, { kind: "container", parentId: "bank", name: "Ledger" });
    createRelationship(ws, { sourceId: "web", destinationId: "api", description: "Calls" });
    createRelationship(ws, { sourceId: "api", destinationId: "store", description: "Reads" });
    sc.tagGroups.push({ name: "Team", values: [{ name: "Core", color: "#333333" }] });
    seed?.(ws, sc, decs);
  });
  const drafts = new Drafts(main);
  const id = drafts.create("Plan", "", "Ann");
  return { dir, main, drafts, id, draft: drafts.get(id), folder: path.join(drafts.dir, id) };
}
type Shop = ReturnType<typeof shop>;

function after(inMain: Edit, inDraft: Edit, seed?: Edit): Shop {
  const s = shop(seed);
  s.main.edit(inMain);
  s.draft.edit(inDraft);
  return s;
}

const rowsOf = (s: Shop) => s.drafts.rebasePreview(s.id).rows.map((r) => [r.key, r.options.map((o) => o.take)]);

/** Update with `take` for the rows it names; every row must be named. The draft then holds no error and an apply asks nothing. */
function update(s: Shop, take: Record<string, RebaseSide> = {}) {
  const rows = s.drafts.rebasePreview(s.id).rows;
  expect(rows.map((r) => r.key).sort()).toEqual(Object.keys(take).sort());
  const choices = rows.map((r) => ({ key: r.key, take: take[r.key]!, of: r.of }));
  const answer = s.drafts.rebase(s.id, choices);
  expect(errors(s.draft.workspace, s.draft.sidecar, s.draft.decisions)).toEqual([]);
  expect(s.drafts.info(s.id).behind).toBe(0);
  expect(s.drafts.preview(s.id, { code: false }).conflicts).toEqual([]);
  return { ...answer, idx: buildIndex(s.draft.workspace) };
}

const patch =
  (id: string, p: Record<string, unknown>): Edit =>
  (ws, sc) =>
    updateElement(ws, sc, id, p, { stamp: { by: "Ann", date: "2026-12-01" } });
const line =
  (id: string, p: Record<string, unknown>): Edit =>
  (ws) =>
    updateRelationship(ws, id, p);
const both = <T>(a: T, b: T, way: "as written" | "swapped"): [T, T] => (way === "swapped" ? [b, a] : [a, b]);
const WAYS = ["as written", "swapped"] as const;

describe("an element renamed on one side, a line to it changed on the other", () => {
  it.each(WAYS)("needs no choice while the ID stays: %s", (way) => {
    const s = after(...both(patch("api", { name: "Gateway" }), line("web--api", { description: "Asks" }), way));
    const { idx } = update(s);
    expect([idx.el("api").name, idx.rel("web--api").description]).toEqual(["Gateway", "Asks"]);
  });

  const reslug: Edit = (ws, sc) => updateElement(ws, sc, "api", { name: "Gateway" }, { reslug: true });
  const calls = (s: Shop) => [...buildIndex(s.draft.workspace).relationships.values()].filter((r) => r.sourceId === "web").map((r) => `${r.destinationId} ${r.description}`);

  it.each(["draft", "main"] as const)("asks at the old element when main gave it a new ID and the draft changed the line: %s", (take) => {
    const s = after(reslug, line("web--api", { description: "Asks" }));
    expect(rowsOf(s)).toEqual([["el:api", ["draft", "main"]]]);
    update(s, { "el:api": take });
    expect(calls(s).sort()).toEqual(take === "draft" ? ["api Asks", "gateway Calls"] : ["gateway Calls"]);
  });

  it.each(["draft", "main"] as const)("asks at the old element when the draft gave it a new ID and main changed the line: %s", (take) => {
    const s = after(line("web--api", { description: "Asks" }), reslug);
    expect(rowsOf(s)).toEqual([["el:api", ["draft", "main"]]]);
    update(s, { "el:api": take });
    expect(calls(s).sort()).toEqual(take === "draft" ? ["gateway Calls"] : ["api Asks", "gateway Calls"]);
  });
});

describe("an element moved on both sides", () => {
  it.each(["draft", "main"] as const)("is one row, and ends where %s put it", (take) => {
    const move =
      (to: string): Edit =>
      (ws) =>
        moveElement(ws, "store", to);
    const s = after(move("bank"), move("cellar"), (ws) => createElement(ws, { kind: "softwareSystem", name: "Cellar" }));
    expect(rowsOf(s)).toEqual([["el:store", ["draft", "main"]]]);
    const { idx } = update(s, { "el:store": take });
    expect(idx.parentOf("store")).toBe(take === "draft" ? "cellar" : "bank");
    expect(idx.rel("api--store").destinationId).toBe("store");
  });
});

describe("a line, a flow and a decision that both changed", () => {
  it.each(WAYS)("keeps both of a line whose ends' code one side set and whose description the other changed: %s", (way) => {
    const s = after(...both(line("web--api", { codeFrom: "src/web/call.ts" }), line("web--api", { description: "Asks" }), way), patch("web", { codePaths: ["src/web"] }));
    const { idx } = update(s, { "rel:web--api": "both" });
    expect(idx.rel("web--api")).toMatchObject({ description: "Asks", properties: { "dp.code.from": "src/web/call.ts" } });
  });

  it.each(["draft", "main"] as const)("takes the steps of %s for a flow both changed", (take) => {
    const steps =
      (...ids: string[]): Edit =>
      (ws) =>
        updateFlow(ws, "flow-buy", { steps: ids.map((relationshipId) => ({ relationshipId })) });
    const s = after(steps("web--api"), steps("api--store"), (ws) => updateFlow(ws, createFlow(ws, "Buy"), { steps: [{ relationshipId: "web--api" }, { relationshipId: "api--store" }] }));
    update(s, { "view:flow-buy": take });
    expect(listFlows(s.draft.workspace)[0]!.steps.map((x) => x.relationshipId)).toEqual([take === "draft" ? "api--store" : "web--api"]);
  });

  const DEC = "dec:0001-one-store.md";
  const decided: Edit = (_ws, _sc, decs) => createDecision(decs, { title: "One store", context: "Why", affects: ["store"] });
  const reword =
    (context: string): Edit =>
    (_ws, _sc, decs) =>
      updateDecision(decs, "0001", { context });

  it.each(["draft", "main"] as const)("takes one text of a decision both rewrote, never both: %s", (take) => {
    const s = after(reword("Main's why"), reword("The draft's why"), decided);
    expect(rowsOf(s)).toEqual([[DEC, ["draft", "main"]]]);
    update(s, { [DEC]: take });
    expect(s.draft.decisions[0]!.context).toBe(take === "draft" ? "The draft's why" : "Main's why");
  });

  const supersede: Edit = (_ws, _sc, decs) => void createDecision(decs, { title: "Two stores", status: "accepted", supersedes: ["0001"] });

  it.each(WAYS)("keeps a decision superseded that one side replaced and the other rewrote: %s", (way) => {
    const s = after(...both(supersede, reword("A newer why"), way), decided);
    const p = s.drafts.rebasePreview(s.id);
    const take = Object.fromEntries(p.rows.map((r) => [r.key, r.options.some((o) => o.take === "both") ? ("both" as const) : ("draft" as const)]));
    update(s, take);
    const one = s.draft.decisions.find((d) => d.id === "0001")!;
    const two = s.draft.decisions.find((d) => d.title === "Two stores")!;
    expect(two.supersedes).toEqual(["0001"]);
    expect([one.status, one.supersededBy, one.context]).toEqual(["superseded", [two.id], "A newer why"]);
  });
});

describe("settings that both sides changed", () => {
  it.each(["main", "the draft"])("stops with a rule when %s removed a tag group that the other side used, until the draft is put right", (remover) => {
    const removeGroup: Edit = (ws, sc) => {
      removeTagGroupEverywhere(ws, sc, "Team");
      sc.tagGroups = [];
    };
    const tag = patch("web", { tags: { Team: "Core" } });
    const s = remover === "main" ? after(removeGroup, tag) : after(tag, removeGroup);
    const [r] = s.drafts.rebasePreview(s.id).rows;
    expect(r).toMatchObject({ key: "", label: "Model rule", options: [], open: true });
    expect(r!.reasons[0]).toContain('tag group "Team"');
    expect(() => s.drafts.rebase(s.id)).toThrow(RebaseConflict);
    // The way out that the draft has: take the tag off, or bring the group back.
    s.draft.edit(remover === "main" ? patch("web", { tags: { Team: null } }) : (_ws, sc) => void sc.tagGroups.push({ name: "Team", values: [{ name: "Core", color: "#333333" }] }));
    update(s);
  });

  it("keeps a lens that each side added, and both lists of one lens that both changed", () => {
    const add =
      (id: string): Edit =>
      (_ws, sc) =>
        void sc.lenses.push(makeLens({ id, name: id }));
    const hide =
      (group: string): Edit =>
      (_ws, sc) =>
        void sc.lenses.find((l) => l.id === "audit")!.hiddenTagGroups.push(group);
    const s = after(
      (...a) => (add("main-lens")(...a), hide("Region")(...a)),
      (...a) => (add("draft-lens")(...a), hide("Risk")(...a)),
      add("audit"),
    );
    update(s, { "lens:audit": "both" });
    expect(s.draft.sidecar.lenses.map((l) => l.id)).toEqual(expect.arrayContaining(["main-lens", "draft-lens", "audit"]));
    expect([...s.draft.sidecar.lenses.find((l) => l.id === "audit")!.hiddenTagGroups].sort()).toEqual(["Region", "Risk"]);
  });

  const rules =
    (change: Record<string, unknown>): Edit =>
    (_ws, sc) =>
      changeRules(sc, change);

  it("keeps a preset that each side switched on, without asking", () => {
    const s = after(rules({ presets: { structure: true } }), rules({ presets: { data: true } }));
    update(s);
    expect(JSON.stringify(s.draft.sidecar.rules)).toContain("structure");
    expect(JSON.stringify(s.draft.sidecar.rules)).toContain("data");
  });

  it.each(["draft", "main"] as const)("asks about one rule that both changed differently: %s", (take) => {
    const severity = (severity: string) => rules({ overrides: { "structure/many-driving": { severity } } });
    const s = after(severity("error"), severity("info"));
    expect(s.drafts.rebasePreview(s.id).rows.map((r) => r.key)).toEqual(["rule:structure/many-driving"]);
    update(s, { "rule:structure/many-driving": take });
    expect(JSON.stringify(s.draft.sidecar.rules)).toContain(take === "draft" ? "info" : "error");
  });

  const rate = (name: string, rating: number, by = "Ann") => ((ws, sc) => updateElement(ws, sc, "api", { characteristic: { name, rating } }, { stamp: { by, date: "2026-12-01" } })) satisfies Edit;
  const stars = (s: Shop) => Object.fromEntries(storedRatings(buildIndex(s.draft.workspace).el("api")).map((r) => [r.name, r.rating]));
  const named = (s: Shop) => s.draft.sidecar.characteristics.map((c) => c.name);

  it("keeps both rating rows that the two sides set on one element", () => {
    const [a, b] = emptySidecar().characteristics.map((c) => c.name) as [string, string];
    const s = after(rate(a, 4), rate(b, 2));
    update(s, { "el:api": "both" });
    expect(stars(s)).toEqual({ [a]: 4, [b]: 2 });
    expect(named(s)).toContain(a);
  });

  it("asks nothing for the same stars set by two people, and keeps who set them in main", () => {
    const a = emptySidecar().characteristics[0]!.name;
    const s = after(rate(a, 4, "Bea"), rate(a, 4, "Cal"));
    update(s);
    expect(storedRatings(buildIndex(s.draft.workspace).el("api"))).toMatchObject([{ name: a, rating: 4, by: "Bea" }]);
  });

  it.each(["draft", "main"] as const)("asks about different stars of one row, never both: %s", (take) => {
    const a = emptySidecar().characteristics[0]!.name;
    const s = after(rate(a, 4), rate(a, 2));
    expect(rowsOf(s)).toEqual([["el:api", ["draft", "main"]]]);
    update(s, { "el:api": take });
    expect(stars(s)).toEqual({ [a]: take === "draft" ? 2 : 4 });
  });

  it("keeps the attached files, key code and costs that both sides added", () => {
    const stored: AttachOptions = { by: "Ann", at: "2026-12-01T10:00:00.000Z", lookup: () => ({ type: "png", size: 10 }) };
    const add =
      (c: string): Edit =>
      (ws, sc) => {
        const api = buildIndex(ws).el("api");
        setAttachments(api, { add: [{ hash: c.repeat(64), name: `${c}.png` }] }, stored);
        updateElement(ws, sc, "api", { cost: [{ item: c, monthly: 5 }] });
        updateElement(ws, sc, "api", { keyCode: [{ path: "src/api/main.ts" }, { path: `src/api/${c}.ts` }] });
      };
    const s = after(add("a"), add("b"), (ws, sc) => (updateElement(ws, sc, "api", { codePaths: ["src/api"] }), updateElement(ws, sc, "api", { keyCode: [{ path: "src/api/main.ts" }] })));
    const { idx } = update(s, { "el:api": "both" });
    const api = idx.el("api");
    expect(
      storedKeyCode(api)
        .map((k) => k.path)
        .sort(),
    ).toEqual(["src/api/a.ts", "src/api/b.ts", "src/api/main.ts"]);
    for (const key of ["dp.attachments", "dp.cost"]) for (const c of ["a", "b"]) expect(api.properties![key], key).toContain(`"${c}${key === "dp.cost" ? "" : ".png"}"`);
  });

  it("asks nothing about one finding acknowledged on both sides with different reasons, and keeps main's", () => {
    const target = { type: "element" as const, id: "api" };
    const finding = findingId("element/no-owner", target, ["x"]);
    const ack =
      (reason: string): Edit =>
      (ws) =>
        acknowledgeFinding(ws, buildIndex(ws), target, { finding, reason, date: "2026-12-01" });
    const s = after(ack("Main's reason"), ack("The draft's reason"));
    const { idx } = update(s);
    expect(idx.el("api").properties!["dp.acks"]).toContain("Main's reason");
    expect(idx.el("api").properties!["dp.acks"]).not.toContain("The draft's reason");
  });
});

describe("how a team meets it", () => {
  it("picks up a change that was made to main's files outside dp", () => {
    const s = shop();
    s.draft.edit(patch("web", { description: "The draft's words" }));
    const file = s.main.wsPath;
    // What a `git pull` does: the file changes under the running server.
    fs.writeFileSync(file, fs.readFileSync(file, "utf-8").replace('"name": "Store"', '"name": "Warehouse"'));
    const later = new Date(Date.now() + 5000);
    fs.utimesSync(file, later, later);
    expect(s.drafts.rebasePreview(s.id)).toMatchObject({ behind: 1, open: 0 });
    const { idx } = update(s);
    expect([idx.el("store").name, idx.el("web").description]).toEqual(["Warehouse", "The draft's words"]);
  });

  it("gives a draft without decisions those of main, and undo takes them away again", () => {
    const s = shop();
    s.draft.edit(patch("web", { description: "The draft's words" }));
    s.main.edit((_ws, _sc, decs) => createDecision(decs, { title: "Main's choice" }));
    expect(fs.existsSync(path.join(s.folder, "decisions"))).toBe(false);
    update(s);
    expect(s.draft.decisions.map((d) => d.title)).toEqual(["Main's choice"]);
    expect(s.draft.undo()).toBe(true);
    expect(s.draft.decisions).toEqual([]);
    // No record is left in either copy (the draft's own folder for them may stay, empty, as after any undone edit).
    const records = (...parts: string[]) => (fs.existsSync(path.join(s.folder, ...parts)) ? fs.readdirSync(path.join(s.folder, ...parts)) : []);
    expect([records("decisions"), records("base", "decisions")]).toEqual([[], []]);
  });

  it.each([
    ["no conflict", "web", "store"],
    ["a conflict", "web", "web"],
  ])("updates the second draft of one start after the first was applied: %s", (_name, first, second) => {
    const s = shop();
    s.draft.edit(patch(first, { description: "First" }));
    const other = s.drafts.create("Other");
    s.drafts.get(other).edit(patch(second, { description: "Second" }));
    s.drafts.apply(s.id);
    const at = { ...s, id: other, draft: s.drafts.get(other), folder: path.join(s.drafts.dir, other) };
    const { idx } = update(at, first === second ? { "el:web": "draft" } : {});
    expect(idx.el(second).description).toBe("Second");
    if (first !== second) expect(idx.el(first).description).toBe("First");
    s.drafts.apply(other);
    expect(buildIndex(s.main.workspace).el(second).description).toBe("Second");
  });

  it("updates a draft a second time, and undoes the two updates one at a time", () => {
    const s = shop();
    s.draft.edit(patch("web", { description: "The draft's words" }));
    s.main.edit(patch("store", { description: "One" }));
    update(s);
    const once = s.draft.workspace;
    // A choice made in the first update is not asked again: only what main changes after it.
    s.main.edit(patch("web", { technology: "Go" }));
    expect(s.drafts.rebasePreview(s.id).behind).toBe(1);
    update(s, { "el:web": "both" });
    expect(buildIndex(s.draft.workspace).el("web")).toMatchObject({ description: "The draft's words", technology: "Go" });
    s.main.edit(patch("web", { description: "Main's words" }));
    update(s, { "el:web": "draft" });
    for (let i = 0; i < 2; i++) expect(s.draft.undo()).toBe(true);
    expect(s.draft.workspace).toEqual(once);
    expect(s.drafts.info(s.id).behind).toBe(1);
  });

  it("asks again about nothing that an earlier update already settled", () => {
    const s = after(patch("web", { description: "Main's words" }), patch("web", { description: "The draft's words" }));
    update(s, { "el:web": "draft" });
    s.main.edit(patch("store", { description: "Later" }));
    update(s);
    expect(buildIndex(s.draft.workspace).el("web").description).toBe("The draft's words");
  });

  it("updates a partly applied import draft: accepted items stay in main, held ones stay in the draft and its review", () => {
    registerDraftHooks(reviewHooks);
    const dir = demoDir();
    typeIntake(dir, ...SAMPLE_NOTES);
    const main = new Project(dir);
    const drafts = new Drafts(main);
    const { draftId } = importToDraft(drafts, sampleImport(), { title: "Import C2", author: "Importer", date: "2026-11-16", evidence: null });
    for (const key of ["object:ledger-events", "relationship:ledger-events--database"]) setDecision(drafts, draftId, key, "accepted", "Ann");
    expect(drafts.apply(draftId).kept).toBe(true);
    const held = Object.entries(readReview(main.dir, draftId)!.items).filter(([, i]) => i.decision === "pending");
    expect(held.length).toBeGreaterThan(0);
    main.edit(patch("atm", { description: "Main's words" }));
    const review = fs.readFileSync(reviewPath(main.dir, draftId), "utf-8");
    drafts.rebase(draftId);
    const [m, d] = [buildIndex(main.workspace), buildIndex(drafts.get(draftId).workspace)];
    expect([m.elements.has("ledger-events"), d.elements.has("ledger-events"), m.relationships.has("ledger-events--database")]).toEqual([true, true, true]);
    expect([m.elements.has("ledger-service"), d.elements.has("ledger-service")]).toEqual([false, true]);
    expect(d.el("atm").description).toBe("Main's words");
    expect(fs.readFileSync(reviewPath(main.dir, draftId), "utf-8")).toBe(review);
    expect(drafts.preview(draftId).held!.nothingAccepted).toBe(true);
  });
});

describe("steps over a line that comes back", () => {
  const withFlow: Edit = (ws) =>
    updateFlow(ws, createFlow(ws, "Buy"), {
      steps: [
        { relationshipId: "web--api", example: "order 1" },
        { relationshipId: "api--store", example: "row 1" },
      ],
    });
  const steps = (s: Shop) => listFlows(s.draft.workspace)[0]!.steps.map((x) => [x.relationshipId, x.example]);
  const WHOLE = [
    ["web--api", "order 1"],
    ["api--store", "row 1"],
  ];

  it.each([
    ["box", (ws: Workspace) => deleteElement(ws, "api")],
    ["line", (ws: Workspace) => deleteRelationship(ws, "web--api")],
  ] as const)("gives the flow its steps and samples again when main removed a %s and the draft's is taken", (kind, remove) => {
    const key = kind === "box" ? "el:api" : "rel:web--api";
    const s = after(remove, kind === "box" ? patch("api", { description: "Changed" }) : line("web--api", { description: "Asks" }), withFlow);
    const p = s.drafts.rebasePreview(s.id);
    s.drafts.rebase(
      s.id,
      p.rows.map((r) => ({ key: r.key, take: "draft" as const, of: r.of })),
    );
    expect(p.rows.map((r) => r.key)).toEqual([key]);
    expect(steps(s)).toEqual(WHOLE);
  });

  it.each([
    ["box", (ws: Workspace) => deleteElement(ws, "api")],
    ["line", (ws: Workspace) => deleteRelationship(ws, "web--api")],
  ] as const)("gives the flow its steps and samples again when the draft removed a %s and main's is taken", (kind, remove) => {
    const s = after(kind === "box" ? patch("api", { description: "Changed" }) : line("web--api", { description: "Asks" }), remove, withFlow);
    const p = s.drafts.rebasePreview(s.id);
    s.drafts.rebase(
      s.id,
      p.rows.map((r) => ({ key: r.key, take: "main" as const, of: r.of })),
    );
    expect(steps(s)).toEqual(WHOLE);
  });

  it("names the steps that do not come back when the deleting side changed the flow itself", () => {
    const s = after(
      (ws) => {
        deleteElement(ws, "api");
        createRelationship(ws, { sourceId: "web", destinationId: "store", description: "Reads directly" });
        updateFlow(ws, "flow-buy", { steps: [{ relationshipId: "web--store" }] });
      },
      patch("api", { description: "Changed" }),
      withFlow,
    );
    const p = s.drafts.rebasePreview(s.id);
    const r = p.rows.find((x) => x.key === "el:api")!;
    const choices = p.rows.map((x) => ({ key: x.key, take: "draft" as const, of: x.of }));
    s.drafts.rebase(s.id, choices);
    const have = steps(s).map(([id]) => id);
    const missing = ["web--api", "api--store"].filter((id) => !have.includes(id));
    // Either the flow holds them, or the choice said that they go, or the flow was a row of its own.
    if (missing.length && !p.rows.some((x) => x.key === "view:flow-buy")) expect(r.options.find((o) => o.take === "draft")!.drops.join("; ")).toMatch(/step.*"Buy"/i);
  });
});

describe("what else follows an update", () => {
  it("brings main's repair of a decision file that could not be read into the draft's own file", () => {
    const s = shop();
    s.main.edit((_ws, _sc, decs) => createDecision(decs, { title: "One store", context: "Why" }));
    const file = path.join(s.main.dir, "decisions", "0001-one-store.md");
    const good = fs.readFileSync(file, "utf-8");
    fs.writeFileSync(file, "not a decision\n");
    const main = new Project(s.dir);
    const drafts = new Drafts(main);
    const id = drafts.create("Later", "", "Ann");
    fs.writeFileSync(file, good);
    const later = new Date(Date.now() + 5000);
    fs.utimesSync(file, later, later);
    const p = drafts.rebasePreview(id);
    drafts.rebase(
      id,
      p.rows.map((r) => ({ key: r.key, take: "main" as const, of: r.of })),
    );
    for (const at of [["decisions"], ["base", "decisions"]]) expect(fs.readFileSync(path.join(drafts.dir, id, ...at, "0001-one-store.md"), "utf-8"), at.join("/")).toBe(good);
    expect(drafts.get(id).decisions.map((d) => [d.title, d.error])).toEqual([["One store", undefined]]);
  });

  it("makes a review row of a finding, and a follow-up of a row, name the draft's object after both are kept", () => {
    const s = after(
      (ws) => createElement(ws, { kind: "container", parentId: "bank", name: "Cache" }),
      (ws) => createElement(ws, { kind: "container", parentId: "shop", name: "Cache" }),
    );
    const target = { type: "element" as const, id: "cache" };
    const about = (id: string) => findingId("element/no-owner", { type: "element", id }, ["x"]);
    const store = () => new ChecklistStore(checklistPath(s.dir));
    const [made] = store().addReview([{ text: "Who owns it?", from: { type: "finding", id: about("cache") }, target, elements: ["cache"] }], {
      scope: { type: "project" },
      draft: { id: s.id, title: "Plan" },
      author: "Ann",
    });
    const task = store().followUp(made!.id, "Ask the team", "Ann");
    const names = () => {
      const row = store().row(made!.id);
      return { from: row.review.from.id, target: row.target, elements: row.review.elements, task: store().get(task.id)!.target };
    };
    const before = names();
    const p = s.drafts.rebasePreview(s.id);
    s.drafts.rebase(s.id, [{ key: "el:cache", take: "both", of: p.rows[0]!.of }]);
    const now = { type: "element", id: "cache-2" };
    expect(names()).toEqual({ from: about("cache-2"), target: now, elements: ["cache-2"], task: now });
    s.draft.undo();
    expect(names()).toEqual(before);
  });

  it("says something about a connector stage that loses its link to an element main removed", () => {
    const s = after(
      (ws) => deleteElement(ws, "bank"),
      (ws) => updateRelationship(ws, "web--api", { stages: [{ name: "Fraud screening", elementId: "ledger" }] }),
    );
    const { changes: _changes, ...said } = s.drafts.rebasePreview(s.id);
    expect(JSON.stringify(said)).toContain("Fraud screening");
  });
});

describe("what comes with a choice, and what is only told", () => {
  // Main moves Web to Portal and removes Shop; the draft describes Web and arranges it on Shop's diagram. The draft's Web brings Shop
  // back only because it cannot be without it, and the place on Shop's diagram comes back too.
  it("keeps the place the draft gave a box when its system comes back with it", () => {
    const s = after(
      (ws) => {
        createElement(ws, { kind: "softwareSystem", name: "Portal" });
        moveElement(ws, "web", "portal");
        deleteElement(ws, "shop");
      },
      (ws, sc) => {
        updateElement(ws, sc, "web", { description: "The draft's words" });
        setPositions(ws, "containers-shop", { web: { x: 111, y: 222 } });
      },
    );
    const [r] = s.drafts.rebasePreview(s.id).rows;
    s.drafts.rebase(s.id, [{ key: "el:web", take: "draft", of: r!.of }]);
    const view = s.draft.workspace.views.containerViews.find((v) => v.key === "containers-shop")!;
    expect(view.elements.find((e) => e.id === "web")).toMatchObject({ x: 222, y: 444 });
  });

  // Nobody is asked about it, as after any delete: the decision keeps the name, and the preview says so.
  it("says that a decision of the draft still names an element main removed", () => {
    const s = after(
      (ws) => deleteElement(ws, "store"),
      (_ws, _sc, decs) => createDecision(decs, { title: "Cache reads", affects: ["store"] }),
    );
    const p = s.drafts.rebasePreview(s.id);
    expect(p.rows).toEqual([]);
    expect(p.notes).toEqual(['Decision 0001 "Cache reads" still names Container "Store", which main removed.']);
    s.drafts.rebase(s.id);
    expect(s.draft.decisions[0]!.affects).toEqual(["store"]);
  });
});

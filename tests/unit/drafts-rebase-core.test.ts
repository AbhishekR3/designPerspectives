/** Updating a draft from main (Drafts.rebase, core/rebase.ts): what there is to choose, what each choice does, one undo step with the base copy, and nothing half written. */
import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { acknowledgeFinding } from "../../src/core/acknowledgements.js";
import { findingId } from "../../src/core/ackData.js";
import { keptHashes, type RefSources } from "../../src/core/attachmentRefs.js";
import { ChecklistStore, checklistPath } from "../../src/core/checklist.js";
import { CommentStore, commentsPath } from "../../src/core/comments.js";
import { createDecision, deleteDecision, updateDecision } from "../../src/core/decisions.js";
import { setPositions, stickiesOf } from "../../src/core/diagrams.js";
import { Drafts, RebaseConflict, registerDraftHooks } from "../../src/core/drafts.js";
import { createFlow, listFlows, updateFlow } from "../../src/core/flows.js";
import {
  buildIndex,
  createElement,
  createRelationship,
  deleteElement,
  deleteRelationship,
  elementLinks,
  ModelError,
  moveElement,
  setAttachments,
  setStyle,
  updateElement,
  updateRelationship,
  type AttachOptions,
} from "../../src/core/modelEdits.js";
import { keepBoth } from "../../src/core/keepBoth.js";
import type { Unit } from "../../src/core/modelUnits.js";
import { initProject, Project } from "../../src/core/project.js";
import { referencePath, ReferenceStore } from "../../src/core/reference.js";
import { addSticky, updateSticky } from "../../src/core/stickies.js";
import { errors } from "../../src/core/validate.js";
import { importToDraft } from "../../src/import/importer.js";
import { importFilePath, pendingPath, reviewPath } from "../../src/import/lastImport.js";
import { reviewHooks } from "../../src/import/review.js";
import type { Conflict, Decision, RebaseChoice, RebasePreview, RebaseRow, RebaseSide } from "../../src/shared/types.js";
import type { Sidecar } from "../../src/core/designPerspectivesFile.js";
import type { Workspace } from "../../src/core/workspace.js";
import { demoDir, tmpDir } from "./helpers.js";
import { sampleImport, SAMPLE_NOTES, typeIntake } from "./importFixture.js";

afterEach(() => void vi.restoreAllMocks());

type Edit = (ws: Workspace, sc: Sidecar, decs: Decision[]) => unknown;

/**
 * A small project with a draft: Shop (Web, Api with Orders and Login, Store), Bank (Ledger), the person Customer, lines between
 * them, the flow Checkout and decision 0001 about Store.
 */
function shop() {
  const dir = tmpDir();
  initProject(dir);
  const main = new Project(dir);
  main.edit((ws, sc, decs) => {
    createElement(ws, { kind: "person", name: "Customer" });
    createElement(ws, { kind: "softwareSystem", name: "Shop" });
    createElement(ws, { kind: "softwareSystem", name: "Bank" });
    for (const name of ["Web", "Api", "Store"]) createElement(ws, { kind: "container", parentId: "shop", name });
    createElement(ws, { kind: "container", parentId: "bank", name: "Ledger" });
    for (const name of ["Orders", "Login"]) createElement(ws, { kind: "component", parentId: "api", name });
    const line = (sourceId: string, destinationId: string, description: string) => createRelationship(ws, { sourceId, destinationId, description });
    line("customer", "web", "Shops with");
    line("web", "api", "Calls");
    line("api", "store", "Reads");
    line("orders", "store", "Saves orders in");
    line("api", "ledger", "Books in");
    updateFlow(ws, createFlow(ws, "Checkout"), { steps: ["customer--web", "web--api", "api--store"].map((relationshipId) => ({ relationshipId })) });
    setPositions(ws, "containers-shop", { web: { x: 10, y: 10 }, api: { x: 300, y: 10 }, store: { x: 600, y: 10 } });
    setPositions(ws, "components-api", { orders: { x: 40, y: 50 }, login: { x: 40, y: 250 } });
    setStyle(ws, sc, "orders", { fill: "#112233" });
    sc.tagGroups.push({ name: "Team", values: [{ name: "Core", color: "#333333" }] });
    createDecision(decs, { title: "Keep one store", affects: ["store"] });
  });
  const drafts = new Drafts(main);
  const id = drafts.create("Plan", "", "Ann");
  return { dir, main, drafts, id, draft: drafts.get(id), folder: path.join(drafts.dir, id) };
}
type Shop = ReturnType<typeof shop>;

/** A shop after both sides were edited. */
function after(inMain: Edit | null, inDraft: Edit | null): Shop {
  const s = shop();
  if (inMain) s.main.edit(inMain);
  if (inDraft) s.draft.edit(inDraft);
  return s;
}

const row = (p: RebasePreview, key: string): RebaseRow => {
  const r = p.rows.find((x) => x.key === key);
  expect(r, `a row for ${key}; there are ${p.rows.map((x) => x.key).join(", ") || "none"}`).toBeDefined();
  return r!;
};
const sides = (r: RebaseRow) => r.options.map((o) => o.take);
const optionOf = (r: RebaseRow, take: RebaseSide) => r.options.find((o) => o.take === take)!;

/** Choices on the rows as they are shown, taking up the rows that a choice brings. */
function choose(s: Shop, take: Record<string, RebaseSide>): RebaseChoice[] {
  let choices: RebaseChoice[] = [];
  for (let i = 0; i < 4; i++) choices = s.drafts.rebasePreview(s.id, choices).rows.flatMap((r) => (r.key in take ? [{ key: r.key, take: take[r.key]!, of: r.of }] : []));
  expect(choices.map((c) => c.key).sort()).toEqual(Object.keys(take).sort());
  return choices;
}

/** Update the draft with these choices, and check what holds after every update. */
function update(s: Shop, take: Record<string, RebaseSide> = {}) {
  const choices = choose(s, take);
  const before = s.drafts.rebasePreview(s.id, choices);
  expect(before.rows.filter((r) => r.open)).toEqual([]);
  const answer = s.drafts.rebase(s.id, choices);
  expect(errors(s.draft.workspace, s.draft.sidecar, s.draft.decisions)).toEqual([]);
  expect(s.drafts.info(s.id).behind).toBe(0);
  expect(filesOf(path.join(s.folder, "base"))).toEqual(modelFiles(s.main.dir));
  // The draft would change main as the preview said, and an apply has nothing to ask.
  const apply = s.drafts.preview(s.id, { code: false });
  expect(apply.conflicts).toEqual([]);
  expect(apply.changes.summary).toEqual(before.changes!.summary);
  return { ...answer, preview: before, idx: buildIndex(s.draft.workspace) };
}

function filesOf(dir: string, prefix = ""): Record<string, string> {
  const out: Record<string, string> = {};
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory()) Object.assign(out, { [`${prefix}${e.name}/`]: "" }, filesOf(path.join(dir, e.name), `${prefix}${e.name}/`));
    else out[`${prefix}${e.name}`] = fs.readFileSync(path.join(dir, e.name), "utf-8");
  }
  return out;
}
const modelFiles = (dir: string) => Object.fromEntries(Object.entries(filesOf(dir)).filter(([k]) => /^(workspace|designperspectives)\.json$|^decisions\//.test(k)));

const describeAs = (id: string, description: string) => (ws: Workspace, sc: Sidecar) => void updateElement(ws, sc, id, { description });

describe("an update with nothing to choose", () => {
  it("brings what main changed into the draft, keeps the draft's own changes, and makes main the new base", () => {
    const s = after(
      (ws, sc, decs) => {
        describeAs("web", "Main's words")(ws, sc);
        createElement(ws, { kind: "container", parentId: "shop", name: "Cache" });
        createDecision(decs, { title: "Cache reads" });
      },
      (ws, sc) => {
        describeAs("store", "The draft's words")(ws, sc);
        createElement(ws, { kind: "container", parentId: "shop", name: "Search" });
      },
    );
    expect(s.drafts.rebasePreview(s.id)).toMatchObject({ rows: [], open: 0, unused: [], renumbered: [], renamed: [], changes: { summary: { added: 1, changed: 1, removed: 0 } } });
    const { idx } = update(s);
    expect([idx.el("web").description, idx.el("store").description]).toEqual(["Main's words", "The draft's words"]);
    expect([...idx.childrenOf("shop")].sort()).toEqual(["api", "cache", "search", "store", "web"]);
    expect(s.draft.decisions.map((d) => d.title)).toEqual(["Keep one store", "Cache reads"]);
  });

  it("asks nothing for boxes that both sides placed, and keeps the draft's places", () => {
    const place = (x: number) => (ws: Workspace) => setPositions(ws, "containers-shop", { web: { x, y: 5 } });
    const s = after(place(70), place(90));
    update(s);
    expect(s.draft.workspace.views.containerViews.find((v) => v.key === "containers-shop")!.elements.find((e) => e.id === "web")!.x).toBe(180);
  });

  it("says that there is nothing to do when main has not changed", () => {
    const s = after(null, describeAs("web", "Draft"));
    expect(s.drafts.rebasePreview(s.id)).toMatchObject({ behind: 0, rows: [], open: 0 });
    const before = filesOf(s.folder);
    expect(() => s.drafts.rebase(s.id)).toThrow(/Main has not changed/);
    expect(filesOf(s.folder)).toEqual(before);
    expect(s.draft.undoStack.length).toBe(1);
  });
});

describe("one object that both sides changed", () => {
  const s0 = () => after(describeAs("web", "Main's words"), describeAs("web", "The draft's words"));

  it("is one open row with both changes, and the update is refused with it", () => {
    const s = s0();
    const p = s.drafts.rebasePreview(s.id);
    expect(p).toMatchObject({ behind: 1, open: 1, changes: null });
    expect(p.rows).toHaveLength(1);
    expect(p.rows[0]).toMatchObject({ key: "el:web", label: 'Container "Web"', reasons: ["Changed in both main and the draft, differently."], taken: null, open: true });
    expect(p.rows[0]!.main!.fields[0]!.after).toBe("Main's words");
    expect(p.rows[0]!.draft!.fields[0]!.after).toBe("The draft's words");
    expect(sides(p.rows[0]!)).toEqual(["draft", "main"]); // one text or the other: "both" would be a guess
    const before = filesOf(s.folder);
    try {
      s.drafts.rebase(s.id);
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(RebaseConflict);
      const conflicts: Conflict[] = [{ label: 'Container "Web"', reason: "Changed in both main and the draft, differently.", key: "el:web" }];
      expect((e as RebaseConflict).conflicts).toEqual(conflicts);
      expect((e as RebaseConflict).preview).toEqual(p);
    }
    expect(filesOf(s.folder)).toEqual(before);
  });

  it.each(["draft", "main"] as const)("takes the version of %s", (take) => {
    const { idx, preview } = update(s0(), { "el:web": take });
    expect(idx.el("web").description).toBe(take === "draft" ? "The draft's words" : "Main's words");
    expect(preview.rows[0]).toMatchObject({ taken: take, open: false });
  });

  it("keeps both when the two changed different fields, or added to the same list", () => {
    const link = (label: string) => ({ label, url: `https://example.org/${label}` });
    const s = after(
      (ws, sc) => updateElement(ws, sc, "web", { description: "Main's words", links: [link("runbook")], technology: "Go" }),
      (ws, sc) => updateElement(ws, sc, "web", { owner: "Team A", links: [link("board")], technology: "Rust" }),
    );
    const { idx } = update(s, { "el:web": "both" });
    const web = idx.el("web");
    expect(web).toMatchObject({ description: "Main's words", properties: { "dp.owner": "Team A" } });
    expect(
      elementLinks(web)
        .map((l) => l.label)
        .sort(),
    ).toEqual(["board", "runbook"]);
    expect(web.technology!.split(", ").sort()).toEqual(["Go", "Rust"]);
  });

  it("keeps both of a line, a tag group and the list of characteristics, but not of the steps of a flow", () => {
    const s = after(
      (ws, sc) => {
        updateRelationship(ws, "web--api", { technology: "HTTP" });
        sc.tagGroups[0]!.values.push({ name: "Main's", color: "#111111" });
        sc.characteristics.push({ name: "Main's", description: "" });
        updateFlow(ws, listFlows(ws)[0]!.key, { steps: [{ relationshipId: "customer--web" }] });
      },
      (ws, sc) => {
        updateRelationship(ws, "web--api", { description: "Asks" });
        sc.tagGroups[0]!.values.push({ name: "The draft's", color: "#222222" });
        sc.characteristics.push({ name: "The draft's", description: "" });
        updateFlow(ws, listFlows(ws)[0]!.key, { steps: [{ relationshipId: "web--api" }] });
      },
    );
    const p = s.drafts.rebasePreview(s.id);
    expect(p.rows.map((r) => r.key)).toEqual(expect.arrayContaining(["rel:web--api", "tg:Team", "sc:characteristics", "view:flow-checkout"]));
    expect(sides(row(p, "view:flow-checkout"))).toEqual(["draft", "main"]);
    const { idx } = update(s, { "rel:web--api": "both", "tg:Team": "both", "sc:characteristics": "both", "view:flow-checkout": "main" });
    expect(idx.rel("web--api")).toMatchObject({ description: "Asks", technology: "HTTP" });
    const { tagGroups, characteristics } = s.draft.sidecar;
    for (const names of [tagGroups[0]!.values, characteristics].map((l) => l.map((x) => x.name))) expect(names.slice(-2).sort()).toEqual(["Main's", "The draft's"]);
  });
});

describe("keepBoth, field by field", () => {
  const unit = (properties: Record<string, string>, more: Record<string, unknown> = {}): Unit => ({
    t: "el",
    kind: "container",
    parent: "shop",
    v: { id: "web", name: "Web", ...more, ...(Object.keys(properties).length ? { properties } : {}) },
  });
  const both = (b: Unit, o: Unit, t: Unit) => keepBoth(b, o, t) as { v: { properties?: Record<string, string> } & Record<string, unknown> } | null;
  const HASH = (c: string) => ({ hash: c.repeat(64), name: `${c}.png`, type: "png", size: 1, by: "Ann", at: "2026-12-01T10:00:00.000Z" });

  /** For each list: four entries, and the first one changed in two ways (null: an entry is all there is to it). */
  const LISTS: [string, unknown[], [unknown, unknown] | null][] = [
    [
      "dp.links",
      ["a", "b", "c", "d"].map((x) => ({ label: x, url: `https://example.org/${x}` })),
      [
        { label: "1", url: "https://example.org/a" },
        { label: "2", url: "https://example.org/a" },
      ],
    ],
    ["dp.code.paths", ["src/a", "src/b", "src/c", "src/d"], null],
    [
      "dp.details",
      ["a", "b", "c", "d"].map((title) => ({ title, columns: ["x"], rows: [["1"]] })),
      [
        { title: "a", columns: ["y"], rows: [["1"]] },
        { title: "a", columns: ["z"], rows: [["1"]] },
      ],
    ],
    [
      "dp.tradeoffs",
      ["a", "b", "c", "d"].map((text) => ({ kind: "cost", text })),
      [
        { kind: "risk", text: "a" },
        { kind: "benefit", text: "a" },
      ],
    ],
    [
      "dp.usage",
      ["a", "b", "c", "d"].map((users) => ({ users, frequency: "daily" })),
      [
        { users: "a", frequency: "weekly" },
        { users: "a", frequency: "hourly" },
      ],
    ],
    [
      "dp.sensitive",
      ["a", "b", "c", "d"].map((item) => ({ item, level: "public" })),
      [
        { item: "a", level: "internal" },
        { item: "a", level: "restricted" },
      ],
    ],
    [
      "dp.data",
      ["a", "b", "c", "d"].map((name) => ({ name, kind: "table" })),
      [
        { name: "a", kind: "table", owner: "X" },
        { name: "a", kind: "table", owner: "Y" },
      ],
    ],
    [
      "dp.data.access",
      ["a", "b", "c", "d"].map((asset) => ({ asset, mode: "read", ops: "R" })),
      [
        { asset: "a", mode: "write", ops: "C" },
        { asset: "a", mode: "write", ops: "D" },
      ],
    ],
    [
      "dp.cost",
      ["a", "b", "c", "d"].map((item) => ({ item, monthly: 1 })),
      [
        { item: "a", monthly: 2 },
        { item: "a", monthly: 3 },
      ],
    ],
    [
      "dp.characteristics",
      ["a", "b", "c", "d"].map((name) => ({ name, rating: 3 })),
      [
        { name: "a", rating: 4 },
        { name: "a", rating: 5 },
      ],
    ],
    [
      "dp.attachments",
      ["a", "b", "c", "d"].map(HASH),
      [
        { ...HASH("a"), name: "1.png" },
        { ...HASH("a"), name: "2.png" },
      ],
    ],
    ["dp.endpoints", ["/a", "/b", "/c", "/d"].map((path) => ({ method: "GET", path })), null],
  ];

  it.each(LISTS)("%s: what both added, without what either took out; one entry changed differently is not offered", (key, [a, b, c, d], changed) => {
    const of = (...list: unknown[]) => unit({ [key]: JSON.stringify(list) });
    const texts = (list: unknown[]) => list.map((x) => JSON.stringify(x)).sort();
    const listed = (u: ReturnType<typeof both>) => texts(JSON.parse(u!.v.properties![key]!) as unknown[]);
    expect(listed(both(of(a, b), of(a, b, c), of(b, d)))).toEqual(texts([b, c, d]));
    expect(listed(both(unit({}), of(c), of(d))), "a list neither had").toEqual(texts([c, d]));
    expect(both(of(a), of(a, c), unit({ [key]: "not a list" })), "a value dp cannot read").toBeNull();
    if (changed) expect(both(of(a, b), of(changed[0], b), of(changed[1], b))).toBeNull();
    if (changed) expect(both(of(a, b), of(changed[0], b), of(b)), "changed here, taken out there").toBeNull();
  });

  it("keeps key code within its limit and within the code paths of the result", () => {
    const code = (paths: string[], files: string[]) => unit({ "dp.code.paths": JSON.stringify(paths), "dp.code.key": JSON.stringify(files.map((path) => ({ path }))) });
    const files = (from: number, n: number) => Array.from({ length: n }, (_, i) => `src/f${from + i}.ts`);
    const base = code(["src"], ["src/a.ts"]);
    expect(JSON.parse(both(base, code(["src"], ["src/a.ts", "src/b.ts"]), code(["src"], ["src/a.ts", "src/c.ts"]))!.v.properties!["dp.code.key"]!)).toHaveLength(3);
    expect(both(base, code(["src"], ["src/a.ts", ...files(0, 8)]), code(["src"], ["src/a.ts", ...files(20, 8)]))).toBeNull(); // 17 of at most 12
  });

  it("takes each tag, and each single value, from the side that changed it", () => {
    const b = unit({ "dp.tag.Team": "A" }, { description: "x" });
    const kept = both(b, unit({ "dp.tag.Team": "A", "dp.tag.Region": "EU" }, { description: "y" }), unit({ "dp.tag.Team": "B" }, { description: "x", url: "https://example.org" }));
    expect(kept!.v).toMatchObject({ description: "y", url: "https://example.org", properties: { "dp.tag.Team": "B", "dp.tag.Region": "EU" } });
    expect(both(b, unit({ "dp.tag.Team": "C" }), unit({ "dp.tag.Team": "B" }))).toBeNull();
  });
});

describe("two objects added under one ID", () => {
  const twins = () =>
    after(
      (ws, sc) => {
        createElement(ws, { kind: "container", parentId: "bank", name: "Cache" });
        createRelationship(ws, { sourceId: "ledger", destinationId: "cache", description: "Reads" });
        describeAs("cache", "Main's cache")(ws, sc);
      },
      (ws, sc, decs) => {
        createElement(ws, { kind: "container", parentId: "shop", name: "Cache" });
        describeAs("cache", "The draft's cache")(ws, sc);
        createElement(ws, { kind: "component", parentId: "cache", name: "Index" });
        createRelationship(ws, { sourceId: "api", destinationId: "cache", description: "Asks first" });
        setPositions(ws, "containers-shop", { cache: { x: 800, y: 400 } });
        setStyle(ws, sc, "cache", { fill: "#00ff00" });
        addSticky(ws, "components-cache", { text: "Size?", x: 1, y: 2 });
        createDecision(decs, { title: "Use a cache", affects: ["cache", "api--cache"] });
      },
    );

  it("keeps both: the draft's gets a new ID, and everything of the draft follows it", () => {
    const s = twins();
    const r = row(s.drafts.rebasePreview(s.id), "el:cache");
    expect(r.reasons).toEqual(["Added in both main and the draft, differently."]);
    // Each side says what it has where the two differ: "added" alone would be the same twice.
    const has = (c: typeof r.main) => ({ change: c!.change, fields: c!.fields.map((f) => [f.label, f.before, f.after]) });
    expect(has(r.main)).toEqual({
      change: "added",
      fields: expect.arrayContaining([
        ["Parent", null, "Bank"],
        ["Description", null, "Main's cache"],
      ]),
    });
    expect(has(r.draft)).toEqual({
      change: "added",
      fields: expect.arrayContaining([
        ["Parent", null, "Shop"],
        ["Description", null, "The draft's cache"],
      ]),
    });
    expect(optionOf(r, "both").newId).toBe("cache-2");
    const { idx, renamed } = update(s, { "el:cache": "both" });
    expect(renamed).toEqual([
      { from: "cache", to: "cache-2", label: 'Container "Cache"' },
      { from: "api--cache", to: "api--cache-2", label: 'Relationship "Asks first"' },
    ]);
    expect([idx.el("cache").description, idx.parentOf("cache")]).toEqual(["Main's cache", "bank"]);
    expect([idx.el("cache-2").description, idx.parentOf("cache-2")]).toEqual(["The draft's cache", "shop"]);
    expect(idx.childrenOf("cache-2")).toEqual(["index"]);
    expect(idx.rel("ledger--cache").destinationId).toBe("cache");
    expect(idx.rel("api--cache-2").destinationId).toBe("cache-2");
    expect(s.draft.sidecar.styles["cache-2"]).toEqual({ fill: "#00ff00" });
    const { containerViews, componentViews } = s.draft.workspace.views;
    expect(containerViews.find((v) => v.key === "containers-shop")!.elements.find((e) => e.id === "cache-2")).toMatchObject({ x: 1600, y: 800 });
    expect(componentViews.find((v) => v.key === "components-cache-2")!.properties!["dp.stickies"]).toContain("Size?");
    expect(s.draft.decisions.at(-1)!.affects).toEqual(["cache-2", "api--cache-2"]);
  });

  it("cannot keep both when the place of one of them goes", () => {
    const s = twins();
    s.draft.edit((ws) => deleteElement(ws, "bank")); // where main has its one
    const p = s.drafts.rebasePreview(s.id, choose(s, { "el:cache": "both", "el:bank": "draft" }));
    expect(row(p, "el:cache")).toMatchObject({ open: true, taken: null, problem: expect.stringContaining("Main's one is inside something that goes") });
    expect(row(p, "el:bank")).toMatchObject({ open: false, taken: "draft" });
  });

  it.each(["draft", "main"] as const)("takes only the one of %s", (take) => {
    const s = twins();
    const { idx, renamed } = update(s, { "el:cache": take });
    expect(renamed).toEqual([]);
    expect(idx.elements.has("cache-2")).toBe(false);
    expect(idx.parentOf("cache")).toBe(take === "draft" ? "shop" : "bank");
  });

  it("does not offer both where the two would have one name in one place", () => {
    const add = (description: string) => (ws: Workspace, sc: Sidecar) => {
      createElement(ws, { kind: "container", parentId: "shop", name: "Cache" });
      describeAs("cache", description)(ws, sc);
    };
    const s = after(add("Main's"), add("The draft's"));
    expect(sides(row(s.drafts.rebasePreview(s.id), "el:cache"))).toEqual(["draft", "main"]);
  });

  it("keeps two lines under one ID: the draft's decisions and steps follow the new one", () => {
    const s = after(
      (ws) => createRelationship(ws, { sourceId: "web", destinationId: "store", description: "Reads" }),
      (ws, _sc, decs) => {
        createRelationship(ws, { sourceId: "web", destinationId: "store", description: "Writes" });
        updateFlow(ws, createFlow(ws, "Save"), { steps: [{ relationshipId: "web--store" }] });
        createDecision(decs, { title: "Write directly", affects: ["web--store"] });
      },
    );
    const { idx, renamed } = update(s, { "rel:web--store": "both" });
    const { to } = renamed[0]!;
    expect([idx.rel("web--store").description, idx.rel(to).description]).toEqual(["Reads", "Writes"]);
    expect(
      listFlows(s.draft.workspace)
        .find((f) => f.title === "Save")!
        .steps.map((x) => x.relationshipId),
    ).toEqual([to]);
    expect(s.draft.decisions.at(-1)!.affects).toEqual([to]);
  });

  it("gives a decision of the draft the next free number, and the design reviews about the draft follow it", () => {
    const s = after(
      (_ws, _sc, decs) => createDecision(decs, { title: "Main's choice" }),
      (_ws, _sc, decs) => createDecision(decs, { title: "The draft's choice", affects: ["web"] }),
    );
    const store = () => new ChecklistStore(checklistPath(s.dir));
    const scope = { type: "element", id: "shop" } as const;
    const rowOf = (id: string) => ({ text: `Is decision ${id} followed?`, from: { type: "decision" as const, id } });
    store().addReview([rowOf("0002")], { scope, draft: { id: s.id, title: "Plan" }, author: "Ann" });
    store().addReview([rowOf("0002")], { scope, author: "Ann" }); // about main's decision
    const numbers = () =>
      store()
        .list()
        .map((i) => [i.review!.draft?.id ?? "main", i.review!.from.id])
        .sort();
    const { renumbered } = update(s);
    expect(renumbered).toEqual([{ from: "0002", to: "0003", title: "The draft's choice" }]);
    expect(s.draft.decisions.map((d) => `${d.id} ${d.title}`)).toEqual(["0001 Keep one store", "0002 Main's choice", "0003 The draft's choice"]);
    expect(numbers()).toEqual([
      ["main", "0002"],
      [s.id, "0003"],
    ]);
    expect(s.draft.undo()).toBe(true);
    expect(numbers()).toEqual([
      ["main", "0002"],
      [s.id, "0002"],
    ]);
    expect(s.draft.redo()).toBe(true);
    expect(numbers().at(-1)).toEqual([s.id, "0003"]);
  });

  it("asks about two decisions with one number and one title, and keeps both under two numbers", () => {
    const add = (context: string) => (_ws: Workspace, _sc: Sidecar, decs: Decision[]) => createDecision(decs, { title: "Pick a queue", context });
    const s = after(add("Main's reasons"), add("The draft's reasons"));
    const { renumbered } = update(s, { "dec:0002-pick-a-queue.md": "both" });
    expect(renumbered).toEqual([{ from: "0002", to: "0003", title: "Pick a queue" }]);
    expect(s.draft.decisions.map((d) => d.context)).toEqual(["", "Main's reasons", "The draft's reasons"]);
  });
});

describe("an object that one side removed", () => {
  it("is one row with everything of the draft that hangs on it", () => {
    const s = after(
      (ws) => deleteElement(ws, "api"),
      (ws, sc) => {
        describeAs("orders", "Changed")(ws, sc);
        createElement(ws, { kind: "component", parentId: "api", name: "Prices" });
        createRelationship(ws, { sourceId: "prices", destinationId: "store", description: "Looks up" });
        addSticky(ws, "components-api", { text: "Split this", x: 1, y: 2 });
      },
    );
    const p = s.drafts.rebasePreview(s.id);
    expect(p.rows.map((r) => r.key)).toEqual(["el:api"]);
    const [r] = p.rows;
    expect(r!.reasons).toEqual(
      expect.arrayContaining([
        'Component "Orders": Removed in main, changed in the draft.',
        expect.stringMatching(/^Component "Prices": It is inside "Api"/),
        'Sticky note "Split this" on "Api — components": The draft added it, and it goes with Container "Api", which main removed.',
      ]),
    );
    const lost = ['Component "Orders"', 'Component "Prices"', 'Relationship "Looks up"', 'Sticky note "Split this" on "Api — components"'];
    expect(optionOf(r!, "draft").brings).toEqual(expect.arrayContaining(lost));
    expect(optionOf(r!, "main").drops).toEqual(expect.arrayContaining([...lost, 'Component "Login"', 'Relationship "Calls"']));
    expect(optionOf(r!, "main").brings).toEqual([]);
  });

  it("comes back whole with the draft's version: children, lines, places, styles, notes and acknowledgements", () => {
    const finding = findingId("element/no-owner", { type: "element", id: "api" }, ["x"]);
    const s = after(
      (ws) => deleteElement(ws, "api"),
      (ws, sc) => {
        describeAs("api", "Changed")(ws, sc);
        addSticky(ws, "components-api", { text: "Split this", x: 1, y: 2 });
        acknowledgeFinding(ws, buildIndex(ws), { type: "element", id: "api" }, { finding, reason: "Known", date: "2026-12-01" });
      },
    );
    const was = structuredClone(s.draft.workspace);
    const { idx } = update(s, { "el:api": "draft" });
    expect(idx.childrenOf("api")).toEqual(["orders", "login"]);
    for (const id of ["web--api", "api--store", "orders--store", "api--ledger"]) expect(idx.relationships.has(id), id).toBe(true);
    const views = (ws: Workspace) => ["containers-shop", "components-api"].map((k) => [...ws.views.containerViews, ...ws.views.componentViews].find((v) => v.key === k)!);
    const places = (ws: Workspace) => views(ws).map((v) => [v.properties, [...v.elements].sort((a, b) => a.id.localeCompare(b.id))]);
    expect(places(s.draft.workspace)).toEqual(places(was));
    expect(s.draft.sidecar.styles.orders).toEqual({ fill: "#112233" });
    expect(idx.el("api").properties!["dp.acks"]).toContain(finding);
  });

  it("goes with what depends on it when the draft takes main's version", () => {
    const s = after(
      (ws) => deleteElement(ws, "api"),
      (ws, sc, decs) => {
        describeAs("api", "Changed")(ws, sc);
        updateDecision(decs, "0001", { affects: ["store", "api"] });
        updateFlow(ws, listFlows(ws)[0]!.key, { steps: ["customer--web", "api--store"].map((relationshipId) => ({ relationshipId })) });
      },
    );
    const choice = optionOf(row(s.drafts.rebasePreview(s.id), "el:api"), "main");
    expect(choice.drops).toEqual(expect.arrayContaining(['A step of Flow "Checkout"', 'Decision 0001 "Keep one store" no longer names Container "Api"']));
    // Main's flow lost two steps with Api, so the flow is a row of its own.
    const { idx } = update(s, { "el:api": "main", "view:flow-checkout": "draft" });
    expect(["api", "orders", "login"].some((id) => idx.elements.has(id))).toBe(false);
    expect(listFlows(s.draft.workspace)[0]!.steps.map((x) => x.relationshipId)).toEqual(["customer--web"]);
    expect(s.draft.decisions[0]!.affects).toEqual(["store"]);
  });

  it.each(["draft", "main"] as const)("asks the same when the draft removed it and main changed it: %s", (take) => {
    const s = after(
      (ws, sc) => {
        describeAs("api", "Main's words")(ws, sc);
        createElement(ws, { kind: "component", parentId: "api", name: "Prices" });
      },
      (ws) => deleteElement(ws, "api"),
    );
    const r = row(s.drafts.rebasePreview(s.id), "el:api");
    expect(r.reasons[0]).toBe("Changed in main, removed in the draft.");
    expect(optionOf(r, "draft").drops).toContain('Component "Prices"');
    const { idx } = update(s, { "el:api": take });
    expect(idx.elements.has("api")).toBe(take === "main");
    expect(idx.elements.has("prices")).toBe(take === "main");
    expect(idx.relationships.has("web--api")).toBe(take === "main");
  });

  it("asks about a sticky note that is the draft's only work on it, which an apply does not", () => {
    const s = after(
      (ws) => deleteElement(ws, "api"),
      (ws) => addSticky(ws, "components-api", { text: "Split this", x: 1, y: 2 }),
    );
    expect(s.drafts.preview(s.id).conflicts).toEqual([]);
    expect(s.drafts.rebasePreview(s.id).rows.map((r) => [r.key, r.open])).toEqual([["el:api", true]]);
    const { idx } = update(s, { "el:api": "draft" });
    expect(idx.childrenOf("api")).toEqual(["orders", "login"]);
  });

  it("does not ask about a sticky note that the draft only moved, nor about a diagram that it only opened", () => {
    const s = shop();
    s.main.edit((ws) => addSticky(ws, "components-api", { text: "Main's note", x: 1, y: 2 }, { id: "st-0000000001" }));
    const id = s.drafts.create("Later");
    s.main.edit((ws) => deleteElement(ws, "api"));
    s.drafts.get(id).edit((ws) => {
      updateSticky(ws, "components-api", "st-0000000001", { x: 77 });
      setPositions(ws, "components-api", { login: { x: 5, y: 5 } });
    });
    expect(s.drafts.rebasePreview(id).rows).toEqual([]);
  });

  it.each([
    ["main", "the draft"],
    ["the draft", "main"],
  ])("drops a diagram that only %s has drawn, of a system that %s removed", (drawer) => {
    const draw: Edit = (ws) => setPositions(ws, "context-bank", { bank: { x: 5, y: 5 } });
    const remove: Edit = (ws) => deleteElement(ws, "bank");
    const s = shop();
    s.main.edit((ws) => {
      deleteElement(ws, "bank");
      createElement(ws, { kind: "softwareSystem", name: "Bank" });
    });
    const id = s.drafts.create("Later");
    const at = { ...s, id, draft: s.drafts.get(id), folder: path.join(s.drafts.dir, id) };
    s.main.edit(drawer === "main" ? draw : remove);
    at.draft.edit(drawer === "main" ? remove : draw);
    expect(s.drafts.rebasePreview(id).rows).toEqual([]);
    const { idx } = update(at);
    expect(idx.elements.has("bank")).toBe(false);
    expect(at.draft.workspace.views.systemContextViews.map((v) => v.key)).not.toContain("context-bank");
  });

  it("asks when main attached work to such a diagram", () => {
    const s = shop();
    s.main.edit((ws) => {
      deleteElement(ws, "bank");
      createElement(ws, { kind: "softwareSystem", name: "Bank" });
    });
    const id = s.drafts.create("Later");
    const at = { ...s, id, draft: s.drafts.get(id), folder: path.join(s.drafts.dir, id) };
    s.main.edit((ws) => {
      setPositions(ws, "context-bank", { bank: { x: 5, y: 5 } });
      ws.views.systemContextViews.find((v) => v.key === "context-bank")!.title = "Who uses the bank";
    });
    at.draft.edit((ws) => deleteElement(ws, "bank"));
    const r = row(s.drafts.rebasePreview(id), "el:bank");
    expect(r.reasons).toEqual(['Diagram "Bank — context": Main added it, and it goes with Software system "Bank", which the draft removed.']);
    expect(optionOf(r, "draft").drops).toEqual(['Diagram "Bank — context"']);
    update(at, { "el:bank": "main" });
    expect(at.draft.workspace.views.systemContextViews.find((v) => v.key === "context-bank")?.title).toBe("Who uses the bank");
  });

  it("gives the notes of an element that comes back IDs of their own, when main has them under the new ID of the element", () => {
    const s = shop();
    s.main.edit((ws) => addSticky(ws, "components-api", { text: "Split this", x: 1, y: 2 }, { id: "st-0000000001" }));
    const id = s.drafts.create("Later");
    const at = { ...s, id, draft: s.drafts.get(id), folder: path.join(s.drafts.dir, id) };
    s.main.edit((ws, sc) => updateElement(ws, sc, "api", { name: "Gateway" }, { reslug: true }));
    at.draft.edit((ws, sc) => updateElement(ws, sc, "api", { description: "Takes the orders" }));
    update(at, { "el:api": "draft" });
    const notes = at.draft.workspace.views.componentViews.map((v) => [v.key, stickiesOf(v).map((n) => [n.text, n.id === "st-0000000001"])]);
    expect(notes).toEqual([
      ["components-api", [["Split this", false]]],
      ["components-gateway", [["Split this", true]]],
    ]);
  });

  it("leaves what main moved out of it as main has it, when the draft's version comes back", () => {
    const s = after(
      (ws, sc) => {
        createElement(ws, { kind: "container", parentId: "shop", name: "Backend" });
        moveElement(ws, "orders", "backend");
        describeAs("orders", "Main's words")(ws, sc);
        deleteElement(ws, "api");
      },
      describeAs("api", "Changed"),
    );
    const { idx } = update(s, { "el:api": "draft" });
    expect([idx.parentOf("orders"), idx.el("orders").description]).toEqual(["backend", "Main's words"]);
    expect(idx.childrenOf("api")).toEqual(["login"]);
  });

  it("puts an element that the draft moved into it back where main has it, with its other changes", () => {
    const s = after(
      (ws) => deleteElement(ws, "bank"),
      (ws, sc) => {
        moveElement(ws, "web", "bank");
        describeAs("web", "The draft's words")(ws, sc);
      },
    );
    const r = row(s.drafts.rebasePreview(s.id), "el:bank");
    expect(optionOf(r, "main").drops).toContain('Container "Web" goes back to Software system "Shop"');
    const { idx } = update(s, { "el:bank": "main" });
    expect([idx.parentOf("web"), idx.el("web").description]).toEqual(["shop", "The draft's words"]);
  });

  it("brings a line back with both of its ends only", () => {
    const s = after(
      (ws) => {
        deleteElement(ws, "web");
        deleteElement(ws, "bank");
      },
      (ws, sc) => {
        describeAs("web", "Changed")(ws, sc);
        createRelationship(ws, { sourceId: "web", destinationId: "ledger", description: "Pays with" });
      },
    );
    const p = s.drafts.rebasePreview(s.id);
    expect(p.rows.map((r) => r.key).sort()).toEqual(["el:bank", "el:web"]);
    expect(optionOf(row(p, "el:web"), "draft").brings).toContain('Relationship "Pays with" (only when Container "Ledger" comes back too)');
    const both = update(s, { "el:web": "draft", "el:bank": "draft" });
    expect(both.idx.relationships.has("web--ledger")).toBe(true);
    s.draft.undo();
    const one = update(s, { "el:web": "draft", "el:bank": "main" });
    expect(one.idx.elements.has("web")).toBe(true);
    expect(one.idx.relationships.has("web--ledger")).toBe(false);
  });

  it("asks at the line for a flow step over a line that main removed", () => {
    const s = after(
      (ws) => deleteRelationship(ws, "api--ledger"),
      (ws) => updateFlow(ws, listFlows(ws)[0]!.key, { steps: ["web--api", "api--ledger"].map((relationshipId) => ({ relationshipId })) }),
    );
    const r = row(s.drafts.rebasePreview(s.id), "rel:api--ledger");
    expect(r.reasons).toEqual(['Flow "Checkout": A step uses a relationship that main removed.']);
    const steps = () => listFlows(s.draft.workspace)[0]!.steps.map((x) => x.relationshipId);
    update(s, { "rel:api--ledger": "main" });
    expect(steps()).toEqual(["web--api"]);
    s.draft.undo();
    update(s, { "rel:api--ledger": "draft" });
    expect(steps()).toEqual(["web--api", "api--ledger"]);
  });

  it("asks at an element that main made another kind of element, when something of the draft no longer fits in it", () => {
    const s = after(
      (ws) => {
        deleteElement(ws, "ledger");
        createElement(ws, { kind: "component", parentId: "store", name: "Ledger" });
      },
      (ws, sc) => {
        moveElement(ws, "login", "ledger");
        describeAs("login", "The draft's words")(ws, sc);
      },
    );
    const r = row(s.drafts.rebasePreview(s.id), "el:ledger");
    expect(r.reasons).toEqual(['Component "Login": It is inside "Ledger", which main made a component.']);
    expect(optionOf(r, "main").drops).toEqual(['Component "Login" goes back to Container "Api"']);
    const { idx } = update(s, { "el:ledger": "main" });
    expect([idx.parentOf("login"), idx.el("login").description]).toEqual(["api", "The draft's words"]);
  });

  it("takes the link off a connector stage of main whose element goes with the draft's choice", () => {
    const s = after(
      (ws, sc) => {
        describeAs("web", "Main's words")(ws, sc);
        createRelationship(ws, { sourceId: "customer", destinationId: "ledger", description: "Pays" });
        updateRelationship(ws, "customer--ledger", { stages: [{ name: "Form", elementId: "web" }] });
      },
      (ws) => deleteElement(ws, "web"),
    );
    const { idx } = update(s, { "el:web": "draft" });
    expect(idx.rel("customer--ledger").properties!["dp.stages"]).toContain("Form");
    expect(idx.rel("customer--ledger").properties!["dp.stages"]).not.toContain("elementId");
  });

  it("asks about a decision that main removed and the draft changed", () => {
    const s = after(
      (_ws, _sc, decs) => deleteDecision(decs, "0001"),
      (_ws, _sc, decs) => updateDecision(decs, "0001", { context: "More reasons" }),
    );
    const key = `dec:${s.draft.decisions[0]!.file}`;
    update(s, { [key]: "main" });
    expect(s.draft.decisions).toEqual([]);
    s.draft.undo();
    update(s, { [key]: "draft" });
    expect(s.draft.decisions[0]!.context).toBe("More reasons");
  });
});

describe("choices", () => {
  /** Rows whose choices can contradict each other: main removed Bank, into which the draft moved Login, which main moved elsewhere. */
  const twoRows = () =>
    after(
      (ws, sc) => {
        moveElement(ws, "login", "store");
        deleteElement(ws, "bank");
        describeAs("web", "Main's words")(ws, sc);
      },
      (ws, sc) => {
        createElement(ws, { kind: "container", parentId: "bank", name: "Desk" });
        moveElement(ws, "login", "desk");
        describeAs("web", "The draft's words")(ws, sc);
      },
    );

  it("that contradict each other are open again and say why, and an own choice wins over what another one brings", () => {
    const s = twoRows();
    const p = s.drafts.rebasePreview(s.id);
    expect(p.rows.map((r) => r.key).sort()).toEqual(["el:bank", "el:login", "el:web"]);
    const take = (bank: RebaseSide, login: RebaseSide) => s.drafts.rebasePreview(s.id, choose(s, { "el:bank": bank, "el:login": login, "el:web": "main" }));
    const clash = take("main", "draft"); // into something that goes
    expect(row(clash, "el:login")).toMatchObject({ open: true, taken: null, problem: expect.stringContaining("does not go together with another choice") });
    expect(row(clash, "el:bank")).toMatchObject({ open: false, taken: "main" });
    expect(clash.changes).toBeNull();
    expect(take("draft", "draft").open).toBe(0);
    const { idx } = update(s, { "el:bank": "draft", "el:login": "main", "el:web": "main" });
    expect(idx.parentOf("login")).toBe("store");
    expect(idx.elements.has("desk")).toBe(true);
  });

  it("give the same result in any order", () => {
    const s = twoRows();
    const choices = choose(s, { "el:bank": "draft", "el:login": "draft", "el:web": "main" });
    const all = [
      [0, 1, 2],
      [2, 1, 0],
      [1, 2, 0],
    ].map((order) =>
      s.drafts.rebasePreview(
        s.id,
        order.map((i) => choices[i]!),
      ),
    );
    expect(all[0]!.open).toBe(0);
    expect(all[1]).toEqual(all[0]);
    expect(all[2]).toEqual(all[0]);
  });

  it("made before the object changed again are asked again; those on other rows stay", () => {
    const s = twoRows();
    const choices = choose(s, { "el:bank": "draft", "el:login": "draft", "el:web": "main" });
    s.main.edit((ws, sc) => {
      setPositions(ws, "containers-shop", { web: { x: 33, y: 33 } }); // opening a diagram: no reason to ask again
      describeAs("web", "Main's new words")(ws, sc);
    });
    const p = s.drafts.rebasePreview(s.id, choices);
    expect(row(p, "el:web")).toMatchObject({ open: true, taken: null, problem: expect.stringContaining("changed since you chose") });
    expect(row(p, "el:bank")).toMatchObject({ open: false, taken: "draft" });
    expect(() => s.drafts.rebase(s.id, choices)).toThrow(RebaseConflict);
    // A new child in what would come back is something the person has not seen.
    s.draft.edit((ws) => createElement(ws, { kind: "container", parentId: "bank", name: "Vault" }));
    expect(row(s.drafts.rebasePreview(s.id, choices), "el:bank").problem).toBeDefined();
  });

  it("about nothing, or twice about one thing, are refused", () => {
    const s = twoRows();
    const [c] = choose(s, { "el:web": "main" });
    const ask =
      (...choices: RebaseChoice[]) =>
      () =>
        s.drafts.rebasePreview(s.id, choices);
    expect(ask(c!, { ...c!, take: "draft" })).toThrow(ModelError);
    expect(ask({ key: "el:nowhere", take: "main", of: "x" })).toThrow(ModelError);
    expect(ask({ key: "el:customer", take: "main", of: "x" })).toThrow(ModelError);
  });

  it("on something that is no longer asked count for nothing, and the update says so", () => {
    const s = after(
      (ws, sc) => {
        describeAs("web", "Main's words")(ws, sc);
        describeAs("store", "Main's words")(ws, sc);
      },
      describeAs("web", "The draft's words"),
    );
    const choices: RebaseChoice[] = [...choose(s, { "el:web": "main" }), { key: "el:store", take: "main", of: "x" }];
    expect(s.drafts.rebasePreview(s.id, choices)).toMatchObject({ open: 0, unused: ["el:store"] });
    expect(() => s.drafts.rebase(s.id, choices)).toThrow(ModelError);
  });

  it("cannot be made about a broken model rule: its row says what to do in the draft", () => {
    const s = after(
      (ws) => createElement(ws, { kind: "container", parentId: "shop", name: "Search" }),
      (ws, sc) => updateElement(ws, sc, "web", { name: "Search" }),
    );
    const p = s.drafts.rebasePreview(s.id);
    expect(p).toMatchObject({ open: 1, changes: null });
    expect(p.rows).toEqual([expect.objectContaining({ key: "", label: "Model rule", options: [], open: true, advice: expect.stringContaining("Change it in the draft") })]);
    expect(p.rows[0]!.reasons[0]).toContain('"Search"');
    expect(() => s.drafts.rebase(s.id)).toThrow(RebaseConflict);
    s.draft.edit((ws, sc) => updateElement(ws, sc, "web", { name: "Search page" }));
    update(s);
  });
});

describe("the undo step of an update", () => {
  const edited = () => {
    const s = after(describeAs("web", "Main's words"), describeAs("store", "The draft's words"));
    s.main.edit((_ws, _sc, decs) => createDecision(decs, { title: "Main's choice" }));
    return s;
  };

  it("puts the draft and the old base back byte for byte, and again forward; the steps before it stay", () => {
    const s = edited();
    const [old, started] = [filesOf(s.folder), s.drafts.baseKey(s.id)];
    update(s);
    const now = filesOf(s.folder);
    expect(now).not.toEqual(old);
    expect(s.draft.undoStack.length).toBe(2);
    expect(s.draft.peek("undo")!.kind).toBe("update");

    expect(s.draft.undo()).toBe(true);
    expect(filesOf(s.folder)).toEqual(old);
    expect([s.drafts.info(s.id).behind, s.drafts.baseKey(s.id)]).toEqual([2, started]);
    expect(s.draft.undo()).toBe(true); // the edit before the update
    expect(buildIndex(s.draft.workspace).el("store").description ?? "").toBe("");
    expect(s.draft.redo()).toBe(true);
    expect(s.draft.redo()).toBe(true);
    expect(filesOf(s.folder)).toEqual(now);
    expect(s.drafts.info(s.id).behind).toBe(0);
  });

  it("is refused, with nothing changed, when the base was changed outside dp", () => {
    const s = edited();
    update(s);
    const file = path.join(s.folder, "base", "designperspectives.json");
    fs.writeFileSync(file, `${fs.readFileSync(file, "utf-8")}\n`);
    const before = filesOf(s.folder);
    expect(() => s.draft.undo()).toThrow(ModelError);
    expect(filesOf(s.folder)).toEqual(before);
    expect([s.draft.undoStack.length, s.draft.redoStack.length]).toEqual([2, 0]);
  });

  it("keeps the attached files that only the old base names from being removed", () => {
    const hash = "a".repeat(64);
    const s = shop();
    const stored: AttachOptions = { by: "Ann", at: "2026-12-01T10:00:00.000Z", lookup: () => ({ type: "png", size: 10 }) };
    s.main.edit((ws) => setAttachments(buildIndex(ws).el("web"), { add: [{ hash, name: "sketch.png" }] }, stored));
    const id = s.drafts.create("With a file");
    for (const p of [s.main, s.drafts.get(id)]) p.edit((ws) => void delete buildIndex(ws).el("web").properties!["dp.attachments"]);
    s.drafts.rebase(id);
    const draft = s.drafts.get(id);
    draft.undoStack.splice(0, 1); // the draft's own step before it, which holds the reference too
    s.main.undoStack.splice(0);
    const src: RefSources = { project: s.main, drafts: s.drafts, comments: new CommentStore(commentsPath(s.dir)), reference: new ReferenceStore(referencePath(s.dir), "project"), nameOf: () => "" };
    expect(keptHashes(src, { history: true }).has(hash)).toBe(true);
    expect(keptHashes(src).has(hash)).toBe(false);
  });

  it("notes who updated a draft of someone else", () => {
    const s = edited();
    const drafts = new Drafts(s.main, null, { changedBy: () => "Bob", now: () => Date.parse("2026-12-01T10:00:00Z") });
    drafts.rebase(s.id);
    expect(drafts.info(s.id).changed).toEqual({ by: "Bob", at: "2026-12-01T10:00:00.000Z" });
  });

  it("leaves the planned code edits of the draft alone", () => {
    const s = edited();
    fs.mkdirSync(path.join(s.dir, "src"));
    fs.writeFileSync(path.join(s.dir, "src", "a.ts"), "export const a = 1;\n");
    s.drafts.codePlan(s.id).write("src/a.ts", "export const a = 2;\n", "export const a = 1;\n");
    const code = () => Object.fromEntries(Object.entries(filesOf(s.folder)).filter(([k]) => k.startsWith("code")));
    const before = code();
    expect(Object.keys(before).length).toBeGreaterThan(1);
    update(s);
    expect(code()).toEqual(before);
  });
});

describe("an update that fails while writing", () => {
  /** Let the n-th rename onto a file under `dir` whose path ends with `file` fail. */
  function failAt(file: string) {
    const real = fs.renameSync;
    let once = true;
    vi.spyOn(fs, "renameSync").mockImplementation((from, to) => {
      if (once && String(to).endsWith(file)) {
        once = false;
        throw Object.assign(new Error(`no space left for ${file}`), { code: "ENOSPC" });
      }
      real(from, to);
    });
  }
  const prepared = () => {
    const s = after(
      (ws, sc, decs) => {
        describeAs("web", "Main's words")(ws, sc);
        sc.tagGroups.push({ name: "Region", values: [] });
        createDecision(decs, { title: "Main's choice" });
      },
      describeAs("store", "The draft's words"),
    );
    return { s, before: filesOf(s.folder) };
  };
  const LAST = path.join("plan", "base", "decisions", "0002-main-s-choice.md");
  const files = [
    path.join("plan", "workspace.json"),
    path.join("plan", "designperspectives.json"),
    path.join("plan", "decisions", "0002-main-s-choice.md"),
    path.join("plan", "base", "designperspectives.json"),
    LAST,
  ];

  it.each(files)("leaves the draft's folder byte for byte as it was, and the draft usable: %s", (file) => {
    const { s, before } = prepared();
    failAt(file);
    expect(() => s.drafts.rebase(s.id)).toThrow(/no space left/);
    expect(filesOf(s.folder)).toEqual(before);
    expect(s.draft.undoStack.length).toBe(1);
    expect(buildIndex(s.draft.workspace).el("web").description ?? "").toBe("");
    expect(s.drafts.info(s.id).behind).toBeGreaterThan(0);
    update(s); // nothing is in its way
    expect(s.draft.undoStack.length).toBe(2);
  });

  it.each([
    ["undo", path.join("plan", "workspace.json")],
    ["undo", path.join("plan", "base", "workspace.json")],
    ["redo", path.join("plan", "workspace.json")],
    ["redo", LAST],
  ] as const)("does the same for its %s: %s", (way, file) => {
    const { s } = prepared();
    update(s);
    if (way === "redo") s.draft.undo();
    const [before, stacks] = [filesOf(s.folder), [s.draft.undoStack.length, s.draft.redoStack.length]];
    failAt(file);
    expect(() => s.draft[way]()).toThrow(/no space left/);
    expect(filesOf(s.folder)).toEqual(before);
    expect([s.draft.undoStack.length, s.draft.redoStack.length]).toEqual(stacks);
    expect(s.draft[way]()).toBe(true);
  });

  it("leaves main as it was when an ordinary edit fails between its two files", () => {
    const { s } = prepared();
    const before = modelFiles(s.main.dir);
    const steps = s.main.undoStack.length;
    failAt(path.join("architecture", "designperspectives.json"));
    expect(() => s.main.edit(describeAs("web", "Half written"))).toThrow(/no space left/);
    expect(modelFiles(s.main.dir)).toEqual(before);
    expect(s.main.undoStack.length).toBe(steps);
    expect(s.main.undo()).toBe(true);
  });

  it("is refused before anything is written when a file of the draft is a link", () => {
    const { s } = prepared();
    const outside = path.join(s.dir, "outside.json");
    const file = path.join(s.folder, "base", "designperspectives.json");
    fs.renameSync(file, outside);
    fs.symlinkSync(outside, file);
    const before = filesOf(s.folder);
    expect(() => s.drafts.rebase(s.id)).toThrow(/architecture\/drafts\/plan\/base\/designperspectives\.json is a link/);
    expect(filesOf(s.folder)).toEqual(before);
    expect(fs.lstatSync(file).isSymbolicLink()).toBe(true);
  });
});

describe("an import draft", () => {
  it("is updated with its held items, its review stays, and no object of it gets a new ID", () => {
    registerDraftHooks(reviewHooks);
    const dir = demoDir();
    typeIntake(dir, ...SAMPLE_NOTES);
    const main = new Project(dir);
    const drafts = new Drafts(main);
    const { draftId } = importToDraft(drafts, sampleImport(), { title: "Import C2", author: "Importer", date: "2026-11-16", evidence: null });
    const draft = drafts.get(draftId);
    const [added] = [...buildIndex(draft.workspace).elements.keys()].filter((id) => !buildIndex(main.workspace).elements.has(id));
    const parentId = buildIndex(draft.workspace).parentOf(added!)!;
    main.edit((ws, sc) => {
      // Another container under the ID that the import gave to one of its own.
      const id = createElement(ws, { kind: "container", parentId: "analytics-platform", name: buildIndex(draft.workspace).el(added!).name });
      expect(id).toBe(added);
      updateElement(ws, sc, "atm", { description: "Main's words" });
    });
    const review = [importFilePath, pendingPath, reviewPath].map((at) => at(main.dir, draftId)).filter((f) => fs.existsSync(f));
    expect(review.length).toBeGreaterThan(0);
    const kept = review.map((f) => fs.readFileSync(f, "utf-8"));
    const p = drafts.rebasePreview(draftId);
    expect(p.rows.map((r) => [r.key, sides(r)])).toEqual([[`el:${added}`, ["draft", "main"]]]);
    drafts.rebase(draftId, [{ key: `el:${added}`, take: "draft", of: p.rows[0]!.of }]);
    const idx = buildIndex(draft.workspace);
    expect([idx.parentOf(added!), idx.el("atm").description]).toEqual([parentId, "Main's words"]);
    expect(review.map((f) => fs.readFileSync(f, "utf-8"))).toEqual(kept);
    expect(drafts.preview(draftId).held!.nothingAccepted).toBe(true); // it still waits for its review
  });
});

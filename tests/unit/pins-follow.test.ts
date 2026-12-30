/** A pin goes with its diagram and comes back with it (Wave 38b, HUB-03): deletes, undo, a new ID, code diagrams, and drafts: apply, undo of the apply, two drafts, a partial apply and Update from main with each choice. */

import { afterEach, describe, expect, it } from "vitest";
import { readPins } from "../../src/core/designPerspectivesFile.js";
import { keyIsValid, moveWithLayout } from "../../src/core/diagrams.js";
import { Drafts, registerDraftHooks } from "../../src/core/drafts.js";
import { deleteFlow, updateFlow } from "../../src/core/flows.js";
import { buildIndex, createElement, createRelationship, deleteElement, deleteRelationship, setPinned, updateElement, updateRelationship } from "../../src/core/modelEdits.js";
import { pinnedDiagrams } from "../../src/core/pins.js";
import { Project, type EditFn } from "../../src/core/project.js";
import { importToDraft } from "../../src/import/importer.js";
import { reviewHooks, setDecision } from "../../src/import/review.js";
import type { RebaseChoice, RebasePreview, RebaseSide } from "../../src/shared/types.js";
import { demoDir } from "./helpers.js";
import { sampleImport, SAMPLE_NOTES, typeIntake } from "./importFixture.js";
import { byHand, shop } from "./visibleFixture.js";

afterEach(() => registerDraftHooks(reviewHooks));

type Edit = EditFn<unknown>;
const pin =
  (...keys: string[]): Edit =>
  (_ws, sc) =>
    keys.forEach((key) => setPinned(sc, key, true));
const unpin =
  (...keys: string[]): Edit =>
  (_ws, sc) =>
    keys.forEach((key) => setPinned(sc, key, false));
const remove =
  (...ids: string[]): Edit =>
  (ws) => {
    for (const id of ids) if (buildIndex(ws).elements.has(id)) deleteElement(ws, id);
  };
const removeLine =
  (id: string): Edit =>
  (ws) =>
    void deleteRelationship(ws, id);
const describeAs =
  (id: string, description: string): Edit =>
  (ws, sc) =>
    void updateElement(ws, sc, id, { description });

/** The pins as stored, and as dp reads them from the files. Every one of them is of a diagram that is there. */
function pins(p: Project): string[] {
  const keys = readPins(new Project(p.root, null, p.dir).sidecar).keys;
  expect(readPins(p.sidecar).keys).toEqual(keys);
  const idx = buildIndex(p.workspace);
  for (const key of keys) expect(keyIsValid(p.workspace, idx, key), key).toBe(true);
  return keys;
}

/** Every kind of diagram, pinned: of the shop, its api, its lines and its flows. */
const ALL = [
  "code-orders",
  "code-payments--keys",
  "code-web",
  "components-api",
  "components-vault",
  "connector-page--orders",
  "containers-shop",
  "context-bank",
  "context-shop",
  "flow-buy",
  "flow-unlock",
  "landscape",
];
const without = (...gone: string[]): string[] => ALL.filter((key) => !gone.includes(key));

describe("a pin on main", () => {
  const cases: [string, Edit, string[]][] = [
    ["a component with a code diagram", remove("orders"), ["code-orders", "connector-page--orders"]],
    ["a container, with the diagrams of its lines", remove("vault"), ["components-vault", "code-payments--keys"]],
    ["a system with all that is inside", remove("shop"), without("landscape", "context-bank", "flow-buy", "flow-unlock")],
    ["a line with a connector diagram", removeLine("page--orders"), ["connector-page--orders"]],
    ["a line with a code diagram", removeLine("payments--keys"), ["code-payments--keys"]],
    ["a flow", (ws) => void deleteFlow(ws, "flow-buy"), ["flow-buy"]],
  ];
  it.each(cases)("goes with %s, comes back with the undo and goes again with the redo", (_what, edit, gone) => {
    const p = shop();
    p.edit(pin(...ALL));
    expect(pins(p)).toEqual(ALL);
    p.edit(edit);
    expect(pins(p)).toEqual(without(...gone));
    p.undo();
    expect(pins(p)).toEqual(ALL);
    p.redo();
    expect(pins(p)).toEqual(without(...gone));
  });

  it("follows an element that gets a new ID, with the diagrams of its lines and its code, and the undo", () => {
    const p = shop();
    p.edit((ws, sc) => {
      const depot = createElement(ws, { kind: "softwareSystem", name: "Depot" });
      const shelf = createElement(ws, { kind: "container", name: "Shelf", parentId: depot });
      const box = createElement(ws, { kind: "component", name: "Box", parentId: shelf });
      const line = createRelationship(ws, { sourceId: box, destinationId: "orders", description: "Fills" });
      updateElement(ws, sc, shelf, { codePaths: ["src/shelf"] });
      updateRelationship(ws, line, { codePaths: ["src/fill.ts"], stages: [{ name: "Count", elementId: box }] });
    });
    const before = ["code-box--orders", "code-shelf", "components-shelf", "connector-box--orders", "containers-depot", "context-depot", "landscape"];
    p.edit(pin(...before));
    const rename = (id: string, name: string): void => void p.edit((ws, sc) => updateElement(ws, sc, id, { name }, { reslug: true }));
    rename("box", "Crate");
    expect(pins(p)).toEqual([...before.slice(1, 3), "code-crate--orders", "connector-crate--orders", ...before.slice(4)].sort());
    rename("shelf", "Rack");
    rename("depot", "Store");
    const after = ["code-crate--orders", "code-rack", "components-rack", "connector-crate--orders", "containers-store", "context-store", "landscape"];
    expect(pins(p)).toEqual(after);
    expect(
      pinnedDiagrams(p.workspace, p.sidecar)
        .map((d) => d.key)
        .sort(),
    ).toEqual(after);
    for (let i = 0; i < 3; i++) p.undo();
    expect(pins(p)).toEqual(before);
  });

  it("stays with an element that is moved or renamed, and with a flow that gets another title", () => {
    const p = shop();
    p.edit(pin(...ALL));
    p.edit((ws, sc) => moveWithLayout(ws, sc, "orders", "web"));
    p.edit((ws, sc) => updateElement(ws, sc, "api", { name: "The back end" }));
    p.edit((ws) => updateFlow(ws, "flow-buy", { title: "Sell" }));
    expect(pins(p)).toEqual(ALL);
    expect(Object.fromEntries(pinnedDiagrams(p.workspace, p.sidecar).map((d) => [d.key, d.title]))).toMatchObject({ "flow-buy": "Sell", "components-api": expect.stringContaining("The back end") });
  });

  it("of a code diagram: is listed while its element or line names some code", () => {
    const p = shop();
    p.edit(pin("code-web", "code-payments--keys", "landscape"));
    const listed = (): string[] => pinnedDiagrams(p.workspace, p.sidecar).map((d) => d.key);
    expect(listed().sort()).toEqual(["code-payments--keys", "code-web", "landscape"]);
    p.edit((ws, sc) => updateElement(ws, sc, "web", { codePaths: [] }));
    p.edit((ws) => updateRelationship(ws, "payments--keys", { codePaths: [] }));
    expect(listed()).toEqual(["landscape"]);
    p.edit((ws, sc) => updateElement(ws, sc, "web", { codePaths: ["src/web"] }));
    expect(listed()).toEqual(["landscape", "code-web"]);
  });
});

/** The shop with these pins on main, a draft made from it, and edits in both. */
function drafted(first: string[], inDraft: Edit | null, inMain: Edit | null = null) {
  const main = shop();
  if (first.length) main.edit(pin(...first));
  const drafts = new Drafts(main);
  const id = drafts.create("Plan", "", "Ann");
  if (inDraft) drafts.get(id).edit(inDraft);
  if (inMain) main.edit(inMain);
  return { main, drafts, id, draft: () => drafts.get(id) };
}

describe("a pin in a draft", () => {
  it("is the draft's own until the apply; undoing the apply takes it off main and brings the draft back with it", () => {
    const { main, drafts, id, draft } = drafted(["landscape"], pin("components-api", "flow-buy"));
    expect(pins(main)).toEqual(["landscape"]);
    expect(pins(draft())).toEqual(["components-api", "flow-buy", "landscape"]);
    drafts.apply(id);
    expect(pins(main)).toEqual(["components-api", "flow-buy", "landscape"]);
    main.undo();
    expect(pins(main)).toEqual(["landscape"]);
    expect(pins(draft())).toEqual(["components-api", "flow-buy", "landscape"]);
    main.redo();
    expect(pins(main)).toEqual(["components-api", "flow-buy", "landscape"]);
  });

  it("two drafts with pins of their own are both applied, with no conflict, and a pin that one takes out goes", () => {
    const main = shop();
    main.edit(pin("landscape", "containers-shop"));
    const drafts = new Drafts(main);
    const [one, two] = [drafts.create("One"), drafts.create("Two")];
    drafts.get(one).edit(pin("flow-buy", "context-bank"));
    drafts.get(two).edit(pin("components-api", "context-bank"));
    drafts.get(two).edit(unpin("containers-shop"));
    for (const id of [one, two]) {
      expect(drafts.preview(id, { code: false }).conflicts).toEqual([]);
      drafts.apply(id);
    }
    expect(pins(main)).toEqual(["components-api", "context-bank", "flow-buy", "landscape"]);
  });

  it("an apply that removes an element takes the pin that main got since, and the other pins of main stay", () => {
    const { main, drafts, id } = drafted(["containers-shop"], remove("web", "vault"), pin("code-web", "components-vault", "components-api"));
    expect(drafts.preview(id, { code: false }).conflicts).toEqual([]);
    drafts.apply(id);
    expect(pins(main)).toEqual(["components-api", "containers-shop"]);
    main.undo();
    expect(pins(main)).toEqual(["code-web", "components-api", "components-vault", "containers-shop"]);
  });

  it("a pin of a diagram that main removed since does not hold up the apply, and is not written", () => {
    const { main, drafts, id } = drafted([], pin("components-vault", "code-payments--keys", "landscape"), remove("vault"));
    expect(drafts.preview(id, { code: false }).conflicts).toEqual([]);
    drafts.apply(id);
    expect(pins(main)).toEqual(["landscape"]);
  });

  it("taking single changes of a draft back takes the pin of what goes, and brings the pin of what comes back", () => {
    const { drafts, id, draft } = drafted(["code-web", "code-payments--keys", "landscape"], (ws, sc, decs) => {
      remove("web", "vault")(ws, sc, decs);
      pin("components-api")(ws, sc, decs);
    });
    expect(pins(draft())).toEqual(["components-api", "landscape"]);
    expect(drafts.revertUnits(id, ["el:web"])).toContain("pin:code-web");
    expect(pins(draft())).toEqual(["code-web", "components-api", "landscape"]);
    drafts.revertUnits(id, ["pin:code-payments--keys"]);
    // The pin cannot be there without its line, nor that without its ends.
    expect(pins(draft())).toEqual(["code-payments--keys", "code-web", "components-api", "landscape"]);
    drafts.revertUnits(id, ["pin:components-api"]);
    expect(pins(draft())).toEqual(["code-payments--keys", "code-web", "landscape"]);
  });

  const named =
    (id: string, name: string): Edit =>
    (ws, sc) =>
      void updateElement(ws, sc, id, { name }, { reslug: true });

  it("a new ID in the draft takes the pins of main along at the apply, and the undo gives them back", () => {
    const main = shop((ws) => void createElement(ws, { kind: "container", name: "Depot", parentId: "shop" }));
    main.edit(pin("components-depot", "landscape"));
    const drafts = new Drafts(main);
    const id = drafts.create("Plan");
    drafts.get(id).edit(named("depot", "Store"));
    expect(pins(drafts.get(id))).toEqual(["components-store", "landscape"]);
    drafts.apply(id);
    expect(pins(main)).toEqual(["components-store", "landscape"]);
    main.undo();
    expect(pins(main)).toEqual(["components-depot", "landscape"]);
  });

  it("a pin that main got since on what has another ID in the draft does not come along, and the apply and the update both say so", () => {
    const main = shop((ws) => void createElement(ws, { kind: "container", name: "Depot", parentId: "shop" }));
    const drafts = new Drafts(main);
    const id = drafts.create("Plan");
    drafts.get(id).edit(named("depot", "Store"));
    main.edit(pin("components-depot"));
    const { conflicts, changes } = drafts.preview(id, { code: false });
    expect(conflicts).toEqual([]);
    expect(changes.settings).toMatchObject([{ kind: "pin", name: "Pinned diagram: Depot — components", change: "removed" }]);
    expect(drafts.rebasePreview(id).notes).toEqual([expect.stringContaining('Pinned diagram: "Depot — components": Main added it')]);
    drafts.apply(id);
    expect(pins(main)).toEqual([]);
  });

  /**
   * A file from elsewhere: Structurizr lets a dynamic view have any key. Known limit: one that reads like the key of another diagram
   * (`code-review`) loses its pin here, because `pinnedOn` goes by the form of the key. dp itself makes `flow-...` keys only.
   */
  it.each(["sign-in", "flow-review"])("taking the removal of the flow %s back brings its pin back", (key) => {
    const main = byHand(shop(), (ws) => void (ws.views.dynamicViews!.find((v: { key: string }) => v.key === "flow-unlock").key = key));
    main.edit(pin(key, "landscape"));
    const drafts = new Drafts(main);
    const id = drafts.create("Plan");
    drafts.get(id).edit((ws) => void deleteFlow(ws, key));
    expect(pins(drafts.get(id))).toEqual(["landscape"]);
    drafts.revertUnits(id, [`view:${key}`]);
    expect(pins(drafts.get(id))).toEqual([key, "landscape"].sort());
  });
});

describe("an import that is applied in part", () => {
  it("the pin of what is held stays in the draft, and the others reach main", () => {
    registerDraftHooks(reviewHooks);
    const dir = demoDir();
    typeIntake(dir, ...SAMPLE_NOTES);
    const main = new Project(dir);
    // The demo has pins of its own: this test starts from one of its own.
    main.edit((_ws, sc) => void delete sc.pinned);
    main.edit(pin("landscape"));
    const drafts = new Drafts(main);
    const { draftId } = importToDraft(drafts, sampleImport(), { title: "Import C2", author: "Importer", date: "2026-11-16", evidence: null });
    const [held, accepted] = ["components-ledger-service", "components-ledger-events"];
    drafts.get(draftId).edit(pin(held, "code-ledger-service", accepted, "containers-internet-banking-system"));
    const before = pins(drafts.get(draftId));
    setDecision(drafts, draftId, "object:ledger-events", "accepted", "Ben");
    expect(drafts.applyAndReport(draftId).kept).toBe(true);
    expect(pins(main)).toEqual([accepted, "containers-internet-banking-system", "landscape"].sort());
    expect(pins(drafts.get(draftId))).toEqual(before);
    main.undo();
    expect(pins(main)).toEqual(["landscape"]);
    expect(pins(drafts.get(draftId))).toEqual(before);
    main.redo();
    // What is held comes with its pins once it is accepted.
    for (const key of ["object:ledger-service"]) setDecision(drafts, draftId, key, "accepted", "Ben");
    drafts.applyAndReport(draftId);
    expect(pins(main)).toEqual(before);
  });
});

describe("Update from main", () => {
  type Place = ReturnType<typeof drafted>;
  const preview = ({ drafts, id }: Place, take: Record<string, RebaseSide> = {}): { choices: RebaseChoice[]; preview: RebasePreview } => {
    let choices: RebaseChoice[] = [];
    for (let i = 0; i < 4; i++) choices = drafts.rebasePreview(id, choices).rows.flatMap((r) => (r.key in take ? [{ key: r.key, take: take[r.key]!, of: r.of }] : []));
    return { choices, preview: drafts.rebasePreview(id, choices) };
  };
  const update = (p: Place, take: Record<string, RebaseSide> = {}): string[] => {
    const { choices, preview: shown } = preview(p, take);
    expect(shown.rows.filter((r) => r.open).map((r) => r.key)).toEqual([]);
    p.drafts.rebase(p.id, choices);
    expect(p.drafts.preview(p.id, { code: false }).conflicts).toEqual([]);
    return pins(p.draft());
  };

  it("brings the pins of main, keeps the draft's own, and takes out what either side took out, with nothing to choose", () => {
    const start = ["landscape", "containers-shop", "context-bank"];
    const both =
      (mine: Edit, more: Edit): Edit =>
      (ws, sc, decs) => (mine(ws, sc, decs), more(ws, sc, decs));
    const p = drafted(start, both(pin("flow-buy", "code-web"), unpin("landscape")), both(pin("components-api", "code-web"), unpin("context-bank")));
    expect(preview(p).preview.rows).toEqual([]);
    expect(update(p)).toEqual(["code-web", "components-api", "containers-shop", "flow-buy"]);
    p.draft().undo();
    expect(pins(p.draft())).toEqual(["code-web", "containers-shop", "context-bank", "flow-buy"]);
  });

  /** One side removes an element that the other changed: with either choice the pin goes where the element goes. */
  const sides: ["draft" | "main", Edit, Edit][] = [
    ["draft", remove("web"), describeAs("web", "Nicer")],
    ["main", describeAs("web", "Nicer"), remove("web")],
  ];
  it.each(sides)("the %s removed an element with a pin that was there before: the pin goes, or comes back, with the choice", (who, inDraft, inMain) => {
    const make = (): Place => drafted(["code-web", "components-web", "landscape"], inDraft, inMain);
    const [gone, kept]: RebaseSide[] = who === "draft" ? ["draft", "main"] : ["main", "draft"];
    expect(update(make(), { "el:web": gone! })).toEqual(["landscape"]);
    expect(update(make(), { "el:web": kept! })).toEqual(["code-web", "components-web", "landscape"]);
  });

  it("the row says which pin comes back or goes, by the title of its diagram and after the rest", () => {
    const { preview: shown } = preview(drafted(["code-web", "components-web"], remove("web"), describeAs("web", "Nicer")));
    const row = shown.rows.find((r) => r.key === "el:web")!;
    const main = row.options.find((o) => o.take === "main")!;
    const said = main.brings.join("\n");
    expect(said).toContain('Pinned diagram: "The web — components"');
    expect(said).not.toMatch(/components-web|code-web/);
    const first = main.brings.findIndex((line) => line.startsWith("Pinned diagram"));
    expect(main.brings.slice(first).every((line) => line.startsWith("Pinned diagram"))).toBe(true);
  });

  it("a pin that one side gave to what the other removed goes with it: it is told and never asked about", () => {
    for (const [inDraft, inMain, by] of [
      [pin("components-web", "code-web"), remove("web"), "The draft added it"],
      [remove("web"), pin("components-web", "code-web"), "Main added it"],
    ] as const) {
      const p = drafted(["landscape"], inDraft, inMain);
      const { preview: shown } = preview(p);
      expect(shown.rows).toEqual([]);
      const told = JSON.stringify(shown);
      expect(told).toContain("Pinned diagram: ");
      expect(told).toContain(by);
      expect(told).not.toMatch(/Pinned diagram: \\?"?(?:components|code)-web/);
      expect(update(p)).toEqual(["landscape"]);
    }
  });

  it("the pin of the code diagram of a line, and of its connector diagram, follow the line with each choice", () => {
    const start = ["code-payments--keys", "connector-payments--keys", "connector-page--orders", "landscape"];
    const words: Edit = (ws) => void updateRelationship(ws, "payments--keys", { description: "Signs with" });
    const inDraft = (): Place => drafted(start, removeLine("payments--keys"), words);
    const inMain = (): Place => drafted(start, words, removeLine("payments--keys"));
    expect(update(inDraft(), { "rel:payments--keys": "draft" })).toEqual(["connector-page--orders", "landscape"]);
    expect(update(inDraft(), { "rel:payments--keys": "main" })).toEqual([...start].sort());
    expect(update(inMain(), { "rel:payments--keys": "main" })).toEqual(["connector-page--orders", "landscape"]);
    expect(update(inMain(), { "rel:payments--keys": "draft" })).toEqual([...start].sort());
  });

  it("the pin of a flow follows the flow with each choice", () => {
    const title: Edit = (ws) => void updateFlow(ws, "flow-buy", { title: "Sell" });
    const gone: Edit = (ws) => void deleteFlow(ws, "flow-buy");
    for (const [inDraft, inMain, stays, goes] of [
      [gone, title, "main", "draft"],
      [title, gone, "draft", "main"],
    ] as const) {
      expect(update(drafted(["flow-buy", "landscape"], inDraft, inMain), { "view:flow-buy": stays })).toEqual(["flow-buy", "landscape"]);
      expect(update(drafted(["flow-buy", "landscape"], inDraft, inMain), { "view:flow-buy": goes })).toEqual(["landscape"]);
    }
  });

  it("an element that comes back only because something else needs it has its pin again", () => {
    // Main removes the api with all in it; the draft changes what is inside, so taking the draft's needs the api.
    const p = drafted(["components-api", "code-orders", "landscape"], describeAs("orders", "Baskets"), remove("api"));
    const { preview: shown } = preview(p);
    const take = Object.fromEntries(shown.rows.map((r) => [r.key, "draft" as const]));
    expect(Object.keys(take).length).toBeGreaterThan(0);
    expect(update(p, take)).toEqual(["code-orders", "components-api", "landscape"]);
  });

  it("the pin of a flow is told by the title of the flow", () => {
    const title: Edit = (ws) => void updateFlow(ws, "flow-buy", { title: "Sell" });
    const gone: Edit = (ws) => void deleteFlow(ws, "flow-buy");
    expect(preview(drafted([], pin("flow-buy"), gone)).preview.notes).toEqual([expect.stringContaining('Pinned diagram: "Buy": The draft added it')]);
    const [row] = preview(drafted(["flow-buy"], title, gone)).preview.rows;
    expect(row!.options.find((o) => o.take === "draft")!.brings).toContain('Pinned diagram: "Sell"');
  });

  it("a pin that a person took out stays out when the element comes back", () => {
    const p = drafted(["components-web", "landscape"], remove("web"), (ws, sc, decs) => {
      describeAs("web", "Nicer")(ws, sc, decs);
      unpin("components-web")(ws, sc, decs);
    });
    expect(update(p, { "el:web": "main" })).toEqual(["landscape"]);
  });
});

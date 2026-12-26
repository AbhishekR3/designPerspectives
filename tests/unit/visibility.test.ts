/** What a role cannot see (Wave 19): matching a tag, what is hidden with it in a version, and which keys, targets and files are closed. */

import { describe, expect, it } from "vitest";
import { blankDecision } from "../../src/core/decisions.js";
import { createElement, createRelationship, deleteElement, setJson, updateElement, updateRelationship } from "../../src/core/modelEdits.js";
import { emptySidecar } from "../../src/core/designPerspectivesFile.js";
import {
  closesPath,
  closesPlace,
  hiddenIn,
  hidesDiagram,
  hidesKey,
  hidesObject,
  hidesTarget,
  matchesNothing,
  NOTHING_HIDDEN,
  ruleFor,
  tagTest,
  type HiddenSet,
  type VersionParts,
} from "../../src/core/visibility.js";
import { emptyWorkspace, type Element, type Workspace } from "../../src/core/workspace.js";
import { ruleOf, SECRET, shop } from "./visibleFixture.js";

const element = (tags: string, values: Record<string, string> = {}): Element => ({
  id: "x",
  name: "X",
  tags,
  relationships: [],
  properties: Object.fromEntries(Object.entries(values).map(([group, value]) => [`dp.tag.${group}`, value])),
});

const sorted = (set: Iterable<string>): string[] => [...set].sort();
const HIDDEN_DECISIONS = ["0002-lock-the-vault.md", "0005-lose-the-keys.md"];
const inMain = (main: VersionParts, ...cannotSee: string[]): HiddenSet => hiddenIn(main, ruleOf(...cannotSee), { main });

describe("a tag", () => {
  it("is a value of a tag group with the group's name, or a word: a plain tag or a value in any group", () => {
    const e = element("Element,Container,PCI, two  words ", { Access: "Secret", "Data class": "Top Secret" });
    for (const entry of ["Access: Secret", "Secret", "PCI", "two words", "Data class: Top Secret", "Top Secret"]) expect(tagTest([entry])(e), entry).toBe(true);
    for (const entry of ["Access: Open", "Data class: Secret", "Access", "Top", "PC", "two", "", " ", ":", "dp.tag.Access"]) expect(tagTest([entry])(e), entry).toBe(false);
    expect(tagTest([])(e)).toBe(false);
    expect(tagTest(["nothing", "pci"])(e)).toBe(true);
  });

  it("is compared without regard to case, spaces and the forms of a character", () => {
    const e = element("Straße,Ｐlan B", { Zugriff: "Café  Intern" });
    for (const entry of ["zugriff:café intern", " ZUGRIFF :  CAFE\u0301 INTERN ", "Zugriff : Café\u00a0Intern", "STRASSE", "plan b"]) expect(tagTest([entry])(e), entry).toBe(true);
  });

  it("with a colon in it also matches a plain tag with the whole text", () => {
    expect(tagTest(["zone: inner"])(element("Element,zone:inner"))).toBe(true);
    expect(tagTest(["inner"])(element("Element,zone:inner"))).toBe(false);
  });

  it("is never one that every element of a kind has, except as a value of a group", () => {
    const e = element("Element,Software System,Container");
    for (const entry of ["Element", "container", "Software System", "Component", "Person"]) expect(tagTest([entry])(e), entry).toBe(false);
    expect(tagTest(["Container"])(element("Element,Component", { Runs: "Container" }))).toBe(true);
  });

  it("that no element has is named, as it was written", () => {
    const { workspace } = shop();
    expect(matchesNothing(workspace, ["Access: Secret", " secret", "Access: Closed", "Element", "Open", "Relationship", ""])).toEqual(["Access: Closed", "Element", "Relationship", ""]);
  });

  it("of a role: no rule for an empty list", () => {
    expect(ruleFor({ id: "a", name: "A", cannotSee: [] })).toBeNull();
    expect(ruleFor({ id: "a", name: "A", cannotSee: ["x"] })).toEqual({ role: "a", name: "A", cannotSee: ["x"] });
  });
});

describe("what is hidden in a version", () => {
  it("is the element with the tag, all inside it, each line that ends there, and each decision about one of them", () => {
    const h = hiddenIn(shop(), SECRET, { main: shop() });
    expect(sorted(h.elements)).toEqual(["keys", "vault"]);
    expect(sorted(h.relationships)).toEqual(["keys--bank", "orders--vault", "payments--keys"]);
    expect(sorted(h.ids)).toEqual(sorted([...h.elements, ...h.relationships]));
    expect(sorted(h.names)).toEqual(["The keys", "The vault"]);
    expect(sorted(h.decisions)).toEqual(HIDDEN_DECISIONS);
    expect(h.everything).toBe(false);
  });

  it("is nothing for a tag that no element has, whatever the lines are tagged with", () => {
    const p = shop();
    const ws = structuredClone(p.workspace);
    ws.model.people[0]!.relationships[0]!.tags = "Relationship,Secret line";
    const h = inMain({ workspace: ws, decisions: p.decisions }, "Secret line");
    expect([h.ids.size, h.names.size, h.decisions.size, h.code.hidden, h.everything]).toEqual([0, 0, 0, [], false]);
  });

  it("reaches three levels down, and up to nothing", () => {
    const h = inMain(
      shop((ws, sc) => void updateElement(ws, sc, "shop", { tags: { Access: "Secret" } })),
      "secret",
    );
    expect(sorted(h.elements)).toEqual(["api", "keys", "orders", "page", "payments", "shop", "vault", "web"]);
    // Every line of the shop goes with it.
    expect(h.relationships.size).toBe(7);
    expect(sorted(inMain(shop(), "Access: Open").elements)).toEqual(["api", "orders", "payments"]);
  });

  it("counts what main hides now: in an old version without the tag, and in a draft that took it away", () => {
    const main = shop();
    const old = shop((ws, sc) => void updateElement(ws, sc, "vault", { tags: { Access: null }, codePaths: ["old/vault"] }));
    const h = hiddenIn(old, SECRET, { main });
    expect(sorted(h.elements)).toEqual(["keys", "vault"]);
    expect(sorted(h.decisions)).toEqual(HIDDEN_DECISIONS);
    // The files of both, since the code folder has one version of a file.
    expect(h.code.hidden).toEqual(["lib/keys", "old/vault", "src/sign.ts", "src/vault", "src/vault/keys.ts"]);
    expect(hiddenIn(old, SECRET, { main: old }).elements.size).toBe(0);
  });

  it("counts what is inside an element that main hides, although only this version has it", () => {
    const old = shop((ws, sc) => {
      updateElement(ws, sc, "vault", { tags: { Access: null } });
      createElement(ws, { kind: "component", id: "safe", name: "The safe", parentId: "vault" });
      createRelationship(ws, { sourceId: "safe", destinationId: "page", description: "opens" });
    });
    const h = hiddenIn(old, SECRET, { main: shop() });
    expect(h.elements.has("safe")).toBe(true);
    expect(h.relationships.has("safe--page")).toBe(true);
    expect(h.names.has("The safe")).toBe(true);
  });

  it("counts what the versions beside it hide, each with what main hides there", () => {
    const main = shop();
    const draft = shop((ws, sc) => void updateElement(ws, sc, "bank", { tags: { Access: "Secret" } }));
    const also = [hiddenIn(draft, SECRET, { main })];
    expect(also[0]!.elements.has("bank")).toBe(true);
    const h = hiddenIn(main, SECRET, { main, also });
    expect(sorted(h.elements)).toEqual(["bank", "keys", "vault"]);
    expect(h.relationships.has("payments--bank")).toBe(true);
    expect(hiddenIn(main, SECRET, { main }).elements.has("bank")).toBe(false);
  });

  it("keeps the ID of a hidden element that a version does not have", () => {
    const without = shop((ws) => void deleteElement(ws, "vault"));
    const h = hiddenIn(without, SECRET, { main: shop() });
    expect(h.elements.has("vault")).toBe(true);
    // A decision there still says what it is about.
    expect(sorted(h.decisions)).toEqual(HIDDEN_DECISIONS);
  });

  it("does not count the name of a hidden element that a shown one has too", () => {
    const h = inMain(
      shop((ws, sc) => void updateElement(ws, sc, "keys", { name: "The page" })),
      "secret",
    );
    expect(sorted(h.names)).toEqual(["The vault"]);
  });

  it("holds a decision that cannot be read, also with nothing else hidden", () => {
    const p = shop();
    const broken = { ...blankDecision("0009", "0009-broken.md", "Broken"), error: "no title", raw: "about the vault" };
    expect(sorted(inMain({ workspace: p.workspace, decisions: [...p.decisions, broken] }, "nobody").decisions)).toEqual(["0009-broken.md"]);
  });

  it("holds a decision about a hidden line", () => {
    const p = shop((_ws, _sc, decisions) => void (decisions[3]!.affects = ["customer--page", "payments--keys"]));
    expect(inMain(p, "secret").decisions.has("0004-keep-it-small.md")).toBe(true);
  });

  it("is everything when two objects have one ID, in this version or in one that counts here", () => {
    const main = shop();
    const twice = structuredClone(main.workspace);
    twice.model.softwareSystems[1]!.id = "page";
    const h = hiddenIn({ workspace: twice, decisions: main.decisions }, SECRET, { main });
    expect(h.everything).toBe(true);
    expect(h.elements.has("customer")).toBe(true);
    expect(h.relationships.has("customer--page")).toBe(true);
    expect(h.decisions.size).toBe(5);
    expect(closesPath(h)("anything")).toBe(true);
    expect(hidesObject(h, "nobody")).toBe(true);
    expect(hidesDiagram(h, "landscape")).toBe(true);
    expect(hiddenIn(main, SECRET, { main: { workspace: twice, decisions: [] } }).everything).toBe(true);
    expect(hiddenIn(main, SECRET, { main, also: [h] }).everything).toBe(true);

    const lines = structuredClone(main.workspace);
    lines.model.people[0]!.relationships[0]!.id = "page--orders";
    expect(inMain({ workspace: lines, decisions: [] }, "nobody").everything).toBe(true);
  });

  it("has a key that is the same for the same parts, and says nothing", () => {
    const [a, b] = [inMain(shop(), "Access: Secret"), inMain(shop(), "access:secret ")];
    expect(a.key).toBe(b.key);
    expect(a.key).toMatch(/^[0-9a-f]{40}$/);
    expect(inMain(shop(), "nobody").key).not.toBe(a.key);
    // Another change of the model leaves it, one of the hidden parts does not.
    expect(
      inMain(
        shop((ws, sc) => void updateElement(ws, sc, "page", { description: "New" })),
        "Access: Secret",
      ).key,
    ).toBe(a.key);
    expect(
      inMain(
        shop((ws) => void createElement(ws, { kind: "component", name: "Safe", parentId: "vault" })),
        "Access: Secret",
      ).key,
    ).not.toBe(a.key);
  });

  it("is read from a workspace of any program: no tags, no properties, empty lists", () => {
    const ws: Workspace = {
      ...emptyWorkspace(),
      model: { people: [], softwareSystems: [{ id: "1", name: "S", relationships: [], containers: [{ id: "2", name: "C", tags: "Hush", relationships: [] }] }] },
    } as unknown as Workspace;
    expect(sorted(inMain({ workspace: ws, decisions: [] }, "hush").elements)).toEqual(["2"]);
  });
});

describe("a key", () => {
  const h = inMain(shop(), "secret");

  it("of a box, a line, a style or a layout entry", () => {
    for (const key of [
      "vault",
      "keys",
      "payments--keys",
      "derived:api->vault",
      "derived:vault->bank",
      "stage:payments--keys:check",
      "conn:payments--keys:0",
      "file:src/vault/keys.ts",
      "file:src/a.ts->src/vault/b.ts",
      "file:lib/keys/x",
    ]) {
      expect(hidesObject(h, key), key).toBe(true);
      expect(hidesKey(h, key), key).toBe(true);
    }
    for (const key of [
      "api",
      "page--orders",
      "derived:web->api",
      "stage:page--orders:check",
      "conn:page--orders:0",
      "file:src/web/a.ts",
      "file:src/a.ts->src/web/b.ts",
      "vaults",
      "",
      "derived:",
      "nobody",
    ])
      expect(hidesKey(h, key), key).toBe(false);
  });

  it("of a diagram", () => {
    for (const key of ["components-vault", "code-keys", "code-vault", "connector-payments--keys", "context-vault"]) expect(hidesDiagram(h, key), key).toBe(true);
    for (const key of ["landscape", "context-shop", "containers-shop", "components-api", "connector-page--orders", "flow-buy", "flow-unlock", ""]) expect(hidesDiagram(h, key), key).toBe(false);
  });

  it("with an imported ID that has the marks of a key in it", () => {
    const odd: HiddenSet = { ...NOTHING_HIDDEN, elements: new Set(["a->b"]), relationships: new Set(["r:1"]), ids: new Set(["a->b", "r:1"]) };
    expect(hidesObject(odd, "derived:c->a->b")).toBe(true);
    expect(hidesObject(odd, "derived:a->b->c")).toBe(true);
    expect(hidesObject(odd, "stage:r:1:check")).toBe(true);
    expect(hidesObject(odd, "conn:r:2:0")).toBe(false);
  });

  it("whose kind is not known hides when either reading does", () => {
    const review: HiddenSet = { ...NOTHING_HIDDEN, elements: new Set(["review"]), ids: new Set(["review"]) };
    expect(hidesKey(review, "code-review")).toBe(true);
    expect(hidesObject(review, "code-review")).toBe(false);
  });

  it("of a target: never the project; a flow only when none of its steps is left", () => {
    expect(hidesTarget(h, { type: "project" })).toBe(false);
    expect(hidesTarget({ ...h, everything: true }, { type: "project" })).toBe(false);
    expect(hidesTarget(h, { type: "hidden" })).toBe(true);
    expect(hidesTarget(NOTHING_HIDDEN, { type: "hidden" })).toBe(true);
    expect(hidesTarget(h, { type: "element", id: "keys" })).toBe(true);
    expect(hidesTarget(h, { type: "element", id: "page" })).toBe(false);
    expect(hidesTarget(h, { type: "relationship", id: "orders--vault" })).toBe(true);
    expect(hidesTarget(h, { type: "diagram", id: "components-vault" })).toBe(true);
    expect(hidesTarget(h, { type: "diagram", id: "landscape" })).toBe(false);
    expect(hidesTarget(h, { type: "diagram", id: "flow-unlock" })).toBe(false);
    expect(hidesTarget(h, { type: "diagram", id: "flow-unlock" }, (key) => key === "flow-unlock")).toBe(true);
  });
});

describe("a file", () => {
  const set = (hidden: string[], open: string[]): ((p: string) => boolean) => closesPath({ ...NOTHING_HIDDEN, code: { hidden, open } });

  it("is closed when the longest path that covers it is held by hidden parts only", () => {
    const closed = closesPath(inMain(shop(), "secret"));
    for (const p of ["src/vault", "src/vault/", "src/vault/a.ts", "src/vault/deep/b.ts", "src/vault/keys.ts", "lib/keys", "lib/keys/x.ts", "src/sign.ts"]) expect(closed(p), p).toBe(true);
    for (const p of ["src", "src/a.ts", "src/web/a.ts", "src/vaults/a.ts", "src/orders", "lib", "lib/other.ts", "README.md", "."]) expect(closed(p), p).toBe(false);
  });

  it("that a visible part holds too, or holds further in, is open", () => {
    const closed = set(["src", "lib"], ["src/web", "lib"]);
    expect(closed("src/a.ts")).toBe(true);
    expect(closed("src/web/a.ts")).toBe(false);
    expect(closed("lib/a.ts")).toBe(false);
    // What else is in the folder on the way to it is a secret.
    expect(closed("src/webs")).toBe(true);
  });

  it("a folder with an open one inside is there to look at, and nobody can name it to hold all that is in it", () => {
    const hidden = { ...NOTHING_HIDDEN, code: { hidden: ["src", "."], open: ["src/web/ui", "lib"] } };
    for (const p of ["src", "src/web", "src/", "./src", "."]) expect([p, closesPath(hidden)(p), closesPlace(hidden)(p)]).toEqual([p, true, false]);
    for (const p of ["src/other", "docs"]) expect([p, closesPath(hidden)(p), closesPlace(hidden)(p)]).toEqual([p, true, true]);
    for (const p of ["src/web/ui", "src/web/ui/a.ts", "lib"]) expect([p, closesPath(hidden)(p), closesPlace(hidden)(p)]).toEqual([p, false, false]);
  });

  it("a key or a path of any length is judged at once", () => {
    const hidden = { ...NOTHING_HIDDEN, ids: new Set(["vault"]), code: { hidden: ["src/vault"], open: [] } };
    const start = performance.now();
    for (const key of [`derived:${"a->".repeat(200_000)}b`, `stage:${"a:".repeat(300_000)}`, `file:${"a/->".repeat(150_000)}b`, `file:${"a/".repeat(300_000)}`])
      expect(hidesObject(hidden, key), key.slice(0, 12)).toBe(true);
    expect(performance.now() - start).toBeLessThan(1500);
    // What dp makes itself is read as before.
    expect(hidesObject(hidden, "derived:web->api")).toBe(false);
    expect(hidesObject(hidden, "derived:a->b->vault")).toBe(true);
    expect(hidesObject(hidden, "file:src/a.ts->src/vault/k.ts")).toBe(true);
    expect(hidesObject(hidden, "file:src/a.ts->src/b.ts")).toBe(false);
  });

  it("is closed everywhere for a hidden part that holds the code folder", () => {
    const closed = set(["."], ["docs"]);
    expect([closed("a.ts"), closed("src/x/y.ts"), closed("docs/a.md"), closed(".")]).toEqual([true, true, false, true]);
    expect(set(["."], [])(".")).toBe(true);
    // A tie goes to what is visible.
    expect(set(["."], ["."])("a.ts")).toBe(false);
  });

  it("is the same file in other letters, and with a path that is not written plainly", () => {
    const closed = set(["src/Vault", "./lib/", "win\\keys", "caf\u00e9"], []);
    for (const p of ["src/vault/a.ts", "SRC/VAULT", "./src/Vault/a.ts", "src/x/../Vault/a.ts", "src//Vault/a.ts", "lib/a.ts", "win/keys/a.ts", "cafe\u0301/a.ts"]) expect(closed(p), p).toBe(true);
    // An open path in other letters opens nothing: on a disk that tells them apart it is another folder.
    expect(set(["src"], ["SRC/web"])("src/web/a.ts")).toBe(true);
  });

  it("is opened by what main maps now, not by what a draft or an old version maps", () => {
    const main = shop();
    const draft = shop((ws, sc) => void updateElement(ws, sc, "page", { codePaths: ["src/vault"] }));
    expect(closesPath(hiddenIn(draft, SECRET, { main }))("src/vault/a.ts")).toBe(true);
    expect(closesPath(hiddenIn(draft, SECRET, { main: draft }))("src/vault/a.ts")).toBe(false);
  });

  it("is open where nothing is hidden", () => {
    expect(closesPath(NOTHING_HIDDEN)("src/vault/a.ts")).toBe(false);
    expect(closesPath(inMain(shop(), "nobody"))("src/vault/a.ts")).toBe(false);
  });

  it("held by a line is closed with the line", () => {
    const p = shop((ws) => void updateRelationship(ws, "page--orders", { codePaths: ["src/sign.ts"] }));
    expect(closesPath(inMain(p, "secret"))("src/sign.ts")).toBe(false);
    expect(closesPath(inMain(shop(), "secret"))("src/sign.ts")).toBe(true);
  });

  it("is judged by paths that are text: a broken list closes nothing by accident", () => {
    const ws = structuredClone(shop().workspace);
    setJson(ws.model.people[0]!, "dp.code.paths", [7, null, "ok"]);
    expect(inMain({ workspace: ws, decisions: [] }, "nobody").code.open).toContain("ok");
  });
});

it("leaves the sidecar out of the question", () => {
  // A value that no group lists any more still hides: the list of groups is only what the forms offer.
  const p = shop();
  expect(emptySidecar().tagGroups).toEqual([]);
  expect(inMain({ workspace: p.workspace, decisions: [] }, "Access: Secret").elements.size).toBe(2);
});

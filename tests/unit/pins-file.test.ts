/** Pinned diagrams in designperspectives.json (Wave 38b, HUB-03): what is read and written, what a hand-edited file keeps, a pin as a unit of the model, and old files that stay byte for byte. */

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { emptySidecar, parseSidecar, pinsData, readPins, setPins, sidecarData } from "../../src/core/designPerspectivesFile.js";
import { Drafts } from "../../src/core/drafts.js";
import { setPinned, updateElement } from "../../src/core/modelEdits.js";
import { flatten, pinnedOn, sameUnit, unflatten, unitLabel, type Units } from "../../src/core/modelUnits.js";
import { merge3 } from "../../src/core/merge.js";
import { Project } from "../../src/core/project.js";
import { emptyWorkspace } from "../../src/core/workspace.js";
import { tmpDir } from "./helpers.js";
import { byHand, shop } from "./visibleFixture.js";

const FIXTURES = path.join(__dirname, "..", "fixtures", "compat");
const sidecarFile = (p: Pick<Project, "dir">): string => path.join(p.dir, "designperspectives.json");
const textOf = (p: Pick<Project, "dir">): string => fs.readFileSync(sidecarFile(p), "utf-8");
/** `pinned` as the file has it. */
const stored = (p: Pick<Project, "dir">): unknown => JSON.parse(textOf(p)).pinned;
const pinned = (value: unknown): Project => byHand(shop(), (_ws, sc) => (sc.pinned = value));
const describeWeb = (p: Project, description = "Nicer"): void => void p.edit((ws, sc) => updateElement(ws, sc, "web", { description }));

/** Every file below a folder with its text. */
function files(dir: string, prefix = ""): Record<string, string> {
  const out: Record<string, string> = {};
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory()) Object.assign(out, files(path.join(dir, e.name), `${prefix}${e.name}/`));
    else out[`${prefix}${e.name}`] = fs.readFileSync(path.join(dir, e.name), "latin1");
  }
  return out;
}

/** What people typed there that is no list of texts, and the pins that dp reads in it. */
const ODD: [string, unknown, string[]][] = [
  ["a number among the pins", ["landscape", 7], ["landscape"]],
  ["things that are no text", [{ key: "landscape" }, ["landscape"], true, null], []],
  ["pins between things that are no text", [{ why: "mine" }, "landscape", null, "flow-buy"], ["flow-buy", "landscape"]],
  ["an object", { landscape: true }, []],
  ["a number", 7, []],
  ["false", false, []],
  ["a text", "the landscape", ["the landscape"]],
  ["a text that is the key of a diagram", "landscape", ["landscape"]],
];
/** What an edit leaves of it: one text is a list of one, a pin of a diagram that is not there goes, and all the rest stays. */
function kept(value: unknown): unknown {
  if (typeof value !== "string" && !Array.isArray(value)) return value;
  const list = [value].flat();
  const left = [...readPins({ pinned: list }).keys.filter((key) => key !== "the landscape"), ...list.filter((x) => typeof x !== "string")];
  return left.length ? left : undefined;
}

describe("the list as it is read and written", () => {
  it("each key once, sorted by its characters, whatever order they were pinned in", () => {
    expect(readPins({ pinned: ["landscape", "flow-b", "flow-a", "landscape", "Zeta", "containers-shop"] })).toEqual({ keys: ["Zeta", "containers-shop", "flow-a", "flow-b", "landscape"] });
    expect(pinsData({ keys: ["b", "a", "b"] })).toEqual(["a", "b"]);
    const [one, two] = [emptySidecar(), emptySidecar()];
    for (const key of ["b", "a", "c"]) setPinned(one, key, true);
    for (const key of ["c", "b", "a", "a"]) setPinned(two, key, true);
    expect(one.pinned).toEqual(["a", "b", "c"]);
    expect(sidecarData(one)).toEqual(sidecarData(two));
  });

  it("no pin is no key in the file: never set, an empty list, and the last one taken out", () => {
    expect(readPins({})).toEqual({ keys: [] });
    expect(pinsData({ keys: [] })).toBeUndefined();
    const sc = emptySidecar();
    expect(Object.keys(sidecarData(sc))).not.toContain("pinned");
    setPinned(sc, "landscape", true);
    expect(sidecarData(sc)).toMatchObject({ pinned: ["landscape"] });
    setPinned(sc, "landscape", false);
    expect("pinned" in sc).toBe(false);
    expect(Object.keys(sidecarData({ ...sc, pinned: [] }))).not.toContain("pinned");
  });

  it("stands after dP's other parts and before what dP does not know", () => {
    const sc = parseSidecar(JSON.stringify({ xOther: 1, pinned: ["landscape"], version: 1, tagGroups: [], rules: { presets: ["structure"] } }));
    expect(Object.keys(sidecarData(sc)).slice(-3)).toEqual(["rules", "pinned", "xOther"]);
  });

  it.each(ODD)("%s: reading it never fails, and only texts are pins", (_what, value, keys) => {
    expect(readPins({ pinned: value }).keys).toEqual(keys);
    expect(() => parseSidecar(JSON.stringify({ pinned: value }))).not.toThrow();
  });

  it("setPins puts these pins in place of the others, and leaves the rest of the list", () => {
    const sc = { pinned: ["a", 7, "b"] as unknown };
    setPins(sc, ["c", "b"]);
    expect(sc.pinned).toEqual(["b", "c", 7]);
    setPins(sc, []);
    expect(sc.pinned).toEqual([7]);
  });
});

describe("an old file", () => {
  const folders = fs
    .readdirSync(FIXTURES)
    .flatMap((release) => fs.readdirSync(path.join(FIXTURES, release)).map((name) => `${release}/${name}`))
    .filter((folder) => fs.existsSync(path.join(FIXTURES, folder, "architecture", "workspace.json")));

  it.each(folders)("%s: no pin changes no byte, a pin adds its key alone, and taking it out gives the file back", (folder) => {
    const root = tmpDir();
    fs.cpSync(path.join(FIXTURES, folder), root, { recursive: true });
    const before = files(path.join(root, "architecture"));
    const p = new Project(root);
    p.edit(() => undefined);
    expect(files(path.join(root, "architecture"))).toEqual(before);
    p.edit((_ws, sc) => setPinned(sc, "landscape", true));
    const [was, is] = [JSON.parse(before["designperspectives.json"]!), JSON.parse(textOf(p))];
    expect(is).toEqual({ ...was, pinned: ["landscape"] });
    expect(files(path.join(root, "architecture"))["workspace.json"]).toBe(before["workspace.json"]);
    p.edit((_ws, sc) => setPinned(sc, "landscape", false));
    expect(files(path.join(root, "architecture"))).toEqual(before);
  });
});

describe("a file that somebody edited by hand", () => {
  it.each(ODD)("%s: another edit keeps it", (_what, value) => {
    const p = pinned(value);
    describeWeb(p);
    expect(stored(p)).toEqual(kept(value));
    expect(stored(new Project(p.root))).toEqual(kept(value));
  });

  it.each(ODD.filter(([, value]) => value !== "the landscape"))("%s: a pin beside it loses nothing, and neither does taking the pin out", (_what, value) => {
    const p = pinned(value);
    const said = (Array.isArray(value) ? value : [value]).map((x) => JSON.stringify(x));
    p.edit((_ws, sc) => setPinned(sc, "components-api", true));
    expect(readPins({ pinned: stored(p) }).keys).toContain("components-api");
    expect((stored(p) as unknown[]).map((x) => JSON.stringify(x))).toEqual(expect.arrayContaining(said));
    p.edit((_ws, sc) => setPinned(sc, "components-api", false));
    expect([stored(p)].flat().map((x) => JSON.stringify(x))).toEqual(expect.arrayContaining(said));
  });

  it("one text in place of the list is a list of one: a pin where there is such a diagram, and gone with the next edit where there is none", () => {
    for (const [text, left] of [
      ["flow-buy", ["components-api", "flow-buy"]],
      ["the landscape", ["components-api"]],
    ] as const) {
      const p = pinned(text);
      expect(readPins(p.sidecar)).toEqual({ keys: [text] });
      expect(stored(p)).toBe(text); // reading writes nothing
      p.edit((_ws, sc) => setPinned(sc, "components-api", true));
      expect(stored(p)).toEqual(left);
      p.edit((_ws, sc) => setPinned(sc, "components-api", false));
      p.edit((_ws, sc) => setPinned(sc, "flow-buy", false));
      expect(stored(p)).toBeUndefined();
    }
  });

  it.each(ODD.filter(([, value]) => value !== "the landscape"))("%s: a draft of it, its apply and the undo keep it", (_what, value) => {
    const p = pinned(value);
    const drafts = new Drafts(p);
    const id = drafts.create("Plan");
    drafts.get(id).edit((ws, sc) => updateElement(ws, sc, "web", { description: "Nicer" }));
    expect(drafts.preview(id, { code: false }).changes.settings).toEqual([]);
    drafts.apply(id);
    expect(stored(p)).toEqual(kept(value));
    p.undo();
    expect(stored(p)).toEqual(kept(value));
  });

  it("a pin of a diagram that is not there goes with the next edit, and the rest stays", () => {
    const p = pinned(["containers-nope", "landscape", { note: 1 }, "no diagram at all"]);
    describeWeb(p);
    expect(stored(p)).toEqual(["landscape", { note: 1 }]);
  });
});

describe("a pin as a unit of the model", () => {
  const unitsOf = (pins: unknown): Units => flatten(emptyWorkspace("Shop"), { ...emptySidecar(), ...(pins === undefined ? {} : { pinned: pins }) });
  const back = (units: Units): unknown => unflatten(units).sc.pinned;
  const keys = (units: Units): string[] => [...units.keys()].filter((k) => k.startsWith("pin:") || k === "sc:pinned");

  it("each pin is one, and what is no pin is one beside them", () => {
    expect(keys(unitsOf(["b", "a", "a"]))).toEqual(["pin:a", "pin:b"]);
    expect(unitsOf(["a"]).get("pin:a")).toEqual({ t: "pin", diagram: "a", v: true });
    expect(keys(unitsOf(["a", 7]))).toEqual(["pin:a", "sc:pinned"]);
    expect(keys(unitsOf({ a: 1 }))).toEqual(["sc:pinned"]);
    expect(keys(unitsOf([]))).toEqual([]);
    expect(keys(unitsOf(undefined))).toEqual([]);
  });

  it.each([undefined, ["a"], ["a", "b", 7, null], [7], { a: 1 }, 7, false])("%j comes back from its units as it was", (value) => {
    expect(back(unitsOf(value))).toEqual(value);
  });

  it("a pin beside what somebody typed in place of the list is one change, and no change of that", () => {
    for (const odd of [{ a: 1 }, 7, false]) {
      const [was, is] = [unitsOf(odd), unitsOf(pinsData({ keys: ["m"], other: odd }))].map((u) => u.get("sc:pinned"));
      expect(is, JSON.stringify(odd)).toBeDefined();
      expect(sameUnit(was, is), JSON.stringify(odd)).toBe(true);
    }
    expect(sameUnit(unitsOf({ a: 1 }).get("sc:pinned"), unitsOf({ a: 2 }).get("sc:pinned"))).toBe(false);
  });

  it("one text comes back as a list of one", () => {
    expect(keys(unitsOf("a"))).toEqual(["pin:a"]);
    expect(back(unitsOf("a"))).toEqual(["a"]);
  });

  it("the pins of two people, a pin taken out by one of them, and the same pin of both: never a conflict", () => {
    const [base, mine, theirs] = [
      ["a", "b"],
      ["a", "b", "c", "same"],
      ["b", "d", "same"],
    ].map(unitsOf) as [Units, Units, Units];
    const { units, conflicts } = merge3(base, mine, theirs);
    expect(conflicts).toEqual([]);
    expect(back(units)).toEqual(["b", "c", "d", "same"]);
  });

  it("what somebody typed there by hand stays when others pin on both sides", () => {
    for (const odd of [[7], { a: 1 }, 7]) {
      const beside = (key: string): Units => unitsOf(pinsData({ keys: [key], other: odd }));
      const { units, conflicts } = merge3(unitsOf(odd), beside("m"), beside("t"));
      expect(conflicts, JSON.stringify(odd)).toEqual([]);
      expect(readPins({ pinned: back(units) }).keys).toEqual(expect.arrayContaining(["m", "t"]));
      expect(JSON.stringify(back(units)), JSON.stringify(odd)).toContain(JSON.stringify(Array.isArray(odd) ? odd[0] : odd));
    }
  });

  it("says what a pin is about: its element, its line, its flow, or nothing for the landscape", () => {
    expect(["landscape", "context-shop", "containers-shop", "components-api", "connector-a--b", "code-web", "flow-buy", "own-view"].map(pinnedOn)).toEqual([
      [],
      ["el:shop"],
      ["el:shop"],
      ["el:api"],
      ["rel:a--b"],
      ["el:web", "rel:web"],
      ["view:flow-buy"],
      ["view:own-view"],
    ]);
  });

  it("is called a pinned diagram, and what stands beside the pins by the name of the list", () => {
    expect(unitLabel({ t: "pin", diagram: "containers-shop", v: true })).toBe("Pinned diagram: containers-shop");
    expect(unitLabel({ t: "sc", k: "pinned", v: [7] })).toBe("Pinned diagrams");
  });
});

/** The list of characteristics (MOD-14, Wave 9): PUT /api/characteristics keeps what it does not send, renames and removals reach ratings, lenses and decisions, and which list a new or an old project has. */

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { makeLens, parseSidecar, sidecarData } from "../../src/core/designPerspectivesFile.js";
import { buildIndex, CHARS_KEY } from "../../src/core/modelEdits.js";
import { initProject } from "../../src/core/project.js";
import { stableJson } from "../../src/core/util.js";
import { readWorkspace } from "../../src/core/workspace.js";
import { createHubApp, initHub } from "../../src/server/hub.js";
import type { CharacteristicDef, Rating } from "../../src/shared/types.js";
import { Client, client, demoDir, ok, tmpDir } from "./helpers.js";

const arch = (dir: string, ...p: string[]) => path.join(dir, "architecture", ...p);
const sidecarText = (dir: string) => fs.readFileSync(arch(dir, "designperspectives.json"), "utf-8");
const wsText = (dir: string) => fs.readFileSync(arch(dir, "workspace.json"), "utf-8");
const readSidecar = (dir: string) => parseSidecar(sidecarText(dir));
const listOf = async (c: Client): Promise<CharacteristicDef[]> => (await ok(c.get("/api/state"))).characteristics;

function storedRows(dir: string, id: string): Rating[] {
  const raw = buildIndex(readWorkspace(arch(dir, "workspace.json"))).el(id).properties?.[CHARS_KEY];
  return raw ? (JSON.parse(raw) as Rating[]) : [];
}

/** A new project with one software system `shop` and the list `defs` in place of its own. */
async function project(defs?: CharacteristicDef[]) {
  const dir = tmpDir();
  initProject(dir, { name: "Shop" });
  if (defs) fs.writeFileSync(arch(dir, "designperspectives.json"), stableJson(sidecarData({ ...readSidecar(dir), characteristics: defs })));
  const c = client(dir);
  const { id: sys } = await ok(c.post("/api/elements", { kind: "softwareSystem", name: "Shop" }));
  return { dir, c, sys: sys as string };
}

const def = (name: string, more: Partial<CharacteristicDef> = {}): CharacteristicDef => ({ name, description: `about ${name}`, ...more });

/** The list with one entry replaced by another name, as the settings dialog sends it. */
const renamed = (defs: CharacteristicDef[], renames: Record<string, string>) => defs.map((d) => (renames[d.name] ? { ...d, name: renames[d.name]!, previousName: d.name } : d));

describe("what an entry keeps", () => {
  const rich = def("Speed", { category: "quality", measure: "p95 under 200 ms", xOwner: "ops" } as Partial<CharacteristicDef>);

  it("keeps category, measure and keys dp does not know through an edit that does not send them, and through a rename", async () => {
    const { dir, c } = await project([rich, def("Cost")]);
    await ok(c.put("/api/characteristics", [{ name: "Speed", description: "how fast" }, { name: "Cost" }]));
    expect(readSidecar(dir).characteristics).toEqual([{ ...rich, description: "how fast" }, def("Cost")]);
    await ok(c.put("/api/characteristics", [{ name: "Latency", previousName: "Speed" }, { name: "Cost" }]));
    expect(readSidecar(dir).characteristics).toEqual([{ ...rich, name: "Latency", description: "how fast" }, def("Cost")]);
  });

  it("sends category and measure with the state", async () => {
    const { c } = await project([rich, def("Cost")]);
    expect(await listOf(c)).toEqual([{ name: "Speed", description: "about Speed", category: "quality", measure: "p95 under 200 ms" }, def("Cost")]);
  });

  it("clears category and measure that are sent empty", async () => {
    const { dir, c } = await project([rich]);
    await ok(c.put("/api/characteristics", [{ name: "Speed", category: "", measure: "" }]));
    const [stored] = readSidecar(dir).characteristics;
    expect(stored).not.toHaveProperty("category");
    expect(stored).not.toHaveProperty("measure");
    expect(stored).toHaveProperty("xOwner", "ops");
  });

  it.each([
    ["category", 40],
    ["measure", 500],
  ] as const)("refuses a %s longer than %i characters and takes one of that length", async (key, max) => {
    const { dir, c } = await project([def("Speed")]);
    await ok(c.put("/api/characteristics", [{ name: "Speed", [key]: "x".repeat(max) }]));
    const before = sidecarText(dir);
    const r = await c.put("/api/characteristics", [{ name: "Speed", [key]: "x".repeat(max + 1) }]);
    expect(r.status).toBe(422);
    expect(r.json().detail).toContain(`The ${key} of "Speed" is at most ${max} characters`);
    expect((await c.put("/api/characteristics", [{ name: "Speed", [key]: 7 }])).status).toBe(422);
    expect(sidecarText(dir)).toBe(before);
  });

  it("takes back a longer measure that was written into the file by hand", async () => {
    const long = "x".repeat(600);
    const { dir, c } = await project([def("Speed", { measure: long })]);
    await ok(c.put("/api/characteristics", [def("Speed", { measure: long, description: "new" })]));
    expect(readSidecar(dir).characteristics[0]).toMatchObject({ measure: long, description: "new" });
  });
});

describe("a rename", () => {
  /** A part rated on A and B, lenses starting on both, and decisions that expect changes to them. */
  async function setup() {
    const { dir, c, sys } = await project([def("Alpha"), def("Beta"), def("Gamma")]);
    await ok(c.patch(`/api/elements/${sys}`, { characteristic: { name: "Alpha", rating: 1, target: 2 } }));
    await ok(c.patch(`/api/elements/${sys}`, { characteristic: { name: "Beta", rating: 4 } }));
    const sc = readSidecar(dir);
    sc.lenses = [
      makeLens({ id: "a", name: "A", defaultOverlay: "@char:Alpha" }),
      makeLens({ id: "b", name: "B", defaultOverlay: "@gap:Beta" }),
      makeLens({ id: "t", name: "T", defaultOverlay: "@tech" }),
    ];
    fs.writeFileSync(arch(dir, "designperspectives.json"), stableJson(sidecarData(sc)));
    const { id } = await ok(c.post("/api/decisions", { title: "Faster", status: "accepted", affects: [sys], impacts: ["Alpha:+1", "Beta:-0.5"] }));
    const impacts = async (): Promise<string[]> => (await ok(c.get(`/api/decisions/${id}`))).impacts;
    const overlays = () => readSidecar(dir).lenses.map((l) => l.defaultOverlay ?? null);
    const decisionText = () => fs.readFileSync(arch(dir, "decisions", fs.readdirSync(arch(dir, "decisions"))[0]!), "utf-8");
    return { dir, c, sys, impacts, overlays, decisionText };
  }

  it("reaches ratings, lenses and the expected impact of decisions, in the files", async () => {
    const { dir, c, sys, overlays, decisionText } = await setup();
    await ok(c.put("/api/characteristics", renamed(await listOf(c), { Alpha: "Aleph", Beta: "Bet" })));
    expect(storedRows(dir, sys).map((r) => [r.name, r.rating, r.target])).toEqual([
      ["Aleph", 1, 2],
      ["Bet", 4, undefined],
    ]);
    expect(storedRows(dir, sys)[0]!.date).toBeTruthy();
    expect(overlays()).toEqual(["@char:Aleph", "@gap:Bet", "@tech"]);
    expect(decisionText()).toContain("impacts: [Aleph:+1, Bet:-0.5]");
  });

  it("swaps two names at once", async () => {
    const { dir, c, sys, impacts, overlays } = await setup();
    await ok(c.put("/api/characteristics", renamed(await listOf(c), { Alpha: "Beta", Beta: "Alpha" })));
    expect((await listOf(c)).map((d) => [d.name, d.description])).toEqual([
      ["Beta", "about Alpha"],
      ["Alpha", "about Beta"],
      ["Gamma", "about Gamma"],
    ]);
    expect(storedRows(dir, sys).map((r) => [r.name, r.rating])).toEqual([
      ["Beta", 1],
      ["Alpha", 4],
    ]);
    expect(overlays()).toEqual(["@char:Beta", "@gap:Alpha", "@tech"]);
    expect(await impacts()).toEqual(["Beta:+1", "Alpha:-0.5"]);
  });

  it("that only changes capital letters reaches everything too", async () => {
    const { dir, c, sys, impacts, overlays } = await setup();
    await ok(c.put("/api/characteristics", renamed(await listOf(c), { Alpha: "ALPHA" })));
    expect(storedRows(dir, sys)[0]!.name).toBe("ALPHA");
    expect(overlays()[0]).toBe("@char:ALPHA");
    expect(await impacts()).toEqual(["ALPHA:+1", "Beta:-0.5"]);
  });

  it("is refused when one characteristic gets two names", async () => {
    const { c, dir } = await setup();
    const before = sidecarText(dir);
    const r = await c.put(
      "/api/characteristics",
      [def("One", {}), def("Two")].map((d) => ({ ...d, previousName: "Alpha" })),
    );
    expect(r.status).toBe(422);
    expect(r.json().detail).toContain("cannot have two names");
    // Kept and renamed at once is two names as well: which one would have the stars?
    const both = await c.put("/api/characteristics", [
      { ...def("One"), previousName: "Alpha" },
      { ...def("Alpha"), previousName: "Alpha" },
    ]);
    expect(both.status).toBe(422);
    expect(both.json().detail).toContain("cannot have two names");
    expect(sidecarText(dir)).toBe(before);
  });

  it("onto a name that a decision uses for another characteristic is refused, in one save or in two", async () => {
    const { dir, c, impacts, decisionText } = await setup();
    const [before, decision] = [sidecarText(dir), decisionText()];
    // Beta goes and Alpha takes its name: "Beta:-0.5" would then be about Alpha.
    const once = await c.put("/api/characteristics", [{ ...def("Beta"), previousName: "Alpha" }, def("Gamma")]);
    expect(once.status).toBe(422);
    expect(once.json().detail).toMatch(/"Alpha" cannot be renamed to "Beta": decision \d{4} expects a change of another characteristic of that name/);
    // Also in other capitals, and by one that no decision names: a name is read without case where only one fits.
    for (const previousName of ["Alpha", "Gamma"]) {
      const kept = previousName === "Alpha" ? "Gamma" : "Alpha";
      const other = await c.put("/api/characteristics", [{ ...def("BETA"), previousName }, def(kept)]);
      expect(other.status).toBe(422);
      expect(other.json().detail).toContain(`"${previousName}" cannot be renamed to "BETA"`);
    }
    expect([sidecarText(dir), decisionText()]).toEqual([before, decision]);

    await ok(c.put("/api/characteristics", [def("Alpha"), def("Gamma")]));
    const twice = await c.put("/api/characteristics", [{ ...def("beta"), previousName: "Alpha" }, def("Gamma")]);
    expect(twice.status).toBe(422);
    expect(decisionText()).toBe(decision);
    // Gamma is in no decision, so with its new name it is what the decision names.
    await ok(c.put("/api/characteristics", [def("Alpha"), { ...def("Beta"), previousName: "Gamma" }]));
    expect(await impacts()).toEqual(["Alpha:+1", "Beta:-0.5"]);
  });

  it("can be undone in one step, files and all", async () => {
    const { c, dir, sys, decisionText } = await setup();
    const before = [sidecarText(dir), wsText(dir), decisionText()];
    await ok(c.put("/api/characteristics", renamed(await listOf(c), { Alpha: "Aleph" })));
    expect(storedRows(dir, sys)[0]!.name).toBe("Aleph");
    await ok(c.post("/api/undo"));
    expect([sidecarText(dir), wsText(dir), decisionText()]).toEqual(before);
  });

  it("is followed by a removal that deletes rows, sets the lens overlay to none and leaves what decisions say", async () => {
    const { dir, c, sys, impacts, overlays, decisionText } = await setup();
    const before = decisionText();
    await ok(
      c.put(
        "/api/characteristics",
        (await listOf(c)).filter((d) => d.name !== "Alpha"),
      ),
    );
    expect(storedRows(dir, sys).map((r) => r.name)).toEqual(["Beta"]);
    expect(overlays()).toEqual([null, "@gap:Beta", "@tech"]);
    expect(await impacts()).toEqual(["Alpha:+1", "Beta:-0.5"]);
    expect(decisionText()).toBe(before);
  });
});

describe("a name that is new", () => {
  it.each([
    ["a carriage return", "Al\rproposed-by: Somebody Else\rx", /one line/],
    ["a line feed inside", "Al\npha", /one line/],
    ["a character that turns the direction of text", "Al\u202epha", /one line/],
    ["81 characters", "x".repeat(81), /at most 80 characters/],
  ])("is refused with %s, as a rename and as an addition, and no decision is written", async (_what, name, why) => {
    const { dir, c, sys } = await project([def("Alpha")]);
    const { id } = await ok(c.post("/api/decisions", { title: "Faster", status: "accepted", affects: [sys], impacts: ["Alpha:+1"] }));
    const before = sidecarText(dir);
    for (const list of [[{ name, previousName: "Alpha" }], [def("Alpha"), { name }]]) {
      const r = await c.put("/api/characteristics", list);
      expect(r.status).toBe(422);
      expect(r.json().detail).toMatch(why);
    }
    expect(sidecarText(dir)).toBe(before);
    // A second look reads the files again.
    expect(await ok(client(dir).get(`/api/decisions/${id}`))).toMatchObject({ impacts: ["Alpha:+1"] });
  });

  it("does not stop an edit of a list that has such a name already", async () => {
    const long = "x".repeat(200);
    const { dir, c } = await project([def(long), def("Cost")]);
    await ok(c.put("/api/characteristics", [def(long, { description: "new" }), def("Cost")]));
    expect(readSidecar(dir).characteristics[0]).toMatchObject({ name: long, description: "new" });
  });

  it("is refused beyond 200 entries, and a list that is longer already can still be saved", async () => {
    const many = (n: number) => Array.from({ length: n }, (_x, i) => def(`C${i}`));
    const { c } = await project(many(200));
    const r = await c.put("/api/characteristics", many(201));
    expect(r.status).toBe(422);
    expect(r.json().detail).toContain("at most 200 characteristics (yours has 201)");
    const longer = await project(many(205));
    await ok(longer.c.put("/api/characteristics", many(205)));
  });
});

describe("names that differ only by capital letters", () => {
  it.each([
    ["a new one beside a stored one", [def("Speed"), def("speed")]],
    ["two new ones", [def("Speed"), def("Cost"), def("cost")]],
    ["a rename onto one", [def("Speed"), { ...def("speed"), previousName: "Other" }]],
  ])("refuses %s", async (_what, entries) => {
    const { dir, c } = await project([def("Speed"), def("Other")]);
    const before = sidecarText(dir);
    const r = await c.put("/api/characteristics", entries);
    expect(r.status).toBe(422);
    expect(r.json().detail).toContain("only by capital letters");
    expect(sidecarText(dir)).toBe(before);
  });

  it("lets a list that already has such a pair be saved", async () => {
    const { dir, c } = await project([def("Speed"), def("speed")]);
    await ok(c.put("/api/characteristics", [def("Speed"), def("speed", { description: "other" }), def("Cost")]));
    expect(readSidecar(dir).characteristics.map((d) => d.name)).toEqual(["Speed", "speed", "Cost"]);
  });
});

describe("which list a project has", () => {
  const TWELVE = 12;
  const extensibility = { name: "Extensibility", category: "quality" };

  it("is, for a new project, the twelve and Extensibility as a quality", async () => {
    const dir = tmpDir();
    initProject(dir);
    const defs = await listOf(client(dir));
    expect(defs).toHaveLength(TWELVE + 1);
    expect(defs.at(-1)).toMatchObject(extensibility);
    expect(defs.filter((d) => d.category !== undefined)).toHaveLength(1);
  });

  it("is the same for a project a hub makes", async () => {
    const dir = path.join(tmpDir(), "hub");
    initHub(dir, { name: "Test hub" });
    const { app } = createHubApp(dir);
    await ok(new Client("", {}, app).post("/api/hub/projects", { id: "fresh", name: "Fresh" }));
    const defs = await listOf(new Client("", {}, app, { "X-DP-Project": "fresh" }));
    expect(defs).toHaveLength(TWELVE + 1);
    expect(defs.at(-1)).toMatchObject(extensibility);
  });

  it("is still the twelve for a project with no stored list, also after its ratings are edited", async () => {
    const { dir, c, sys } = await project();
    const sc = JSON.parse(sidecarText(dir));
    delete sc.characteristics;
    fs.writeFileSync(arch(dir, "designperspectives.json"), stableJson(sc));
    const names = (await listOf(c)).map((d) => d.name);
    expect(names).toHaveLength(TWELVE);
    expect(names).not.toContain("Extensibility");
    await ok(c.patch(`/api/elements/${sys}`, { characteristic: { name: "Scalability", target: 3 } }));
    expect(JSON.parse(sidecarText(dir))).not.toHaveProperty("characteristics");
    expect(await listOf(c)).toHaveLength(TWELVE);
  });
});

describe("projects that exist", () => {
  const compat = path.join(__dirname, "..", "fixtures", "compat");
  const fixtures = fs
    .readdirSync(compat)
    .flatMap((release) => fs.readdirSync(path.join(compat, release)).map((name) => `${release}/${name}`))
    .filter((f) => fs.existsSync(path.join(compat, f, "architecture", "workspace.json")));

  function copyOf(folder: string): string {
    const dir = tmpDir();
    fs.cpSync(path.join(compat, folder), dir, { recursive: true });
    return dir;
  }

  /** Every file under architecture/, by name. */
  function files(dir: string): Record<string, string> {
    const out: Record<string, string> = {};
    for (const f of fs.readdirSync(arch(dir), { recursive: true, withFileTypes: true })) {
      if (f.isFile()) out[path.relative(dir, path.join(f.parentPath, f.name))] = fs.readFileSync(path.join(f.parentPath, f.name), "base64");
    }
    return out;
  }

  /** Save the list as the state gives it, and send one empty change for every rating row there is. */
  async function saveAsItIs(dir: string): Promise<number> {
    const c = client(dir);
    const state = await ok(c.get("/api/state"));
    await ok(c.put("/api/characteristics", state.characteristics));
    let rows = 0;
    for (const el of state.elements as { id: string; characteristics: Rating[] }[]) {
      for (const r of el.characteristics) {
        rows++;
        await ok(c.patch(`/api/elements/${el.id}`, { characteristic: { name: r.name } }));
      }
    }
    return rows;
  }

  it("leaves the demo's files byte for byte when the list and every row are saved as they are", async () => {
    const dir = demoDir({ withSampleRecords: true, withSampleNotes: true, withSampleAttachments: true });
    const before = files(dir);
    expect(await saveAsItIs(dir)).toBeGreaterThan(0);
    expect(files(dir)).toEqual(before);
  });

  it.each(fixtures)("leaves the files of the fixture %s byte for byte", async (folder) => {
    const dir = copyOf(folder);
    const before = files(dir);
    await saveAsItIs(dir);
    expect(files(dir)).toEqual(before);
  });
});

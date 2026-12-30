/** A diagram by its key where it is not on screen (Wave 38b, CAN-14, HUB-03, ui/src/common/diagramNames.ts): the page gives the same title and level as the server for every key a project can have, also after hundreds of edits, and null for the same ones; where a thing is, by the names of what it is inside, also when a file made by hand has a parent that is missing or goes in a circle. */

import path from "node:path";
import { describe, expect, it } from "vitest";
import { diagramNames, LEVEL_ICON, pathNames, TOP, type NamedDiagram } from "../../ui/src/common/diagramNames.js";
import { ModelError, updateElement } from "../../src/core/modelEdits.js";
import { diagramNamed } from "../../src/core/pins.js";
import { buildIndex } from "../../src/core/modelEdits.js";
import { readWorkspace } from "../../src/core/workspace.js";
import { copyDemoHub, createHubApp } from "../../src/server/hub.js";
import type { AppState, DiagramPicture, HomeDiagrams, HomeSummary } from "../../src/shared/types.js";
import { Client, client, demoDir, ok, tmpDir } from "./helpers.js";
import { byHand, editOf, EDITS, random, shop } from "./visibleFixture.js";

const PREFIXES = ["context-", "containers-", "components-", "code-", "connector-", "flow-"];
const stateOf = async (c: Client): Promise<AppState> => ok(c.get("/api/state"));

/** Every key that could name something in this version: each prefix before each ID, the flows, the landscape, and texts that name nothing. */
const keysOf = (state: AppState): string[] => [
  "landscape",
  ...[...state.elements, ...state.relationships].flatMap(({ id }) => PREFIXES.map((p) => p + id)),
  ...state.flows.map((f) => f.key),
  ...["", "Landscape", " landscape", "containers", "containers-", "connector-", "flow-", "code-", "nope", "containers-nope", "toString", "__proto__", "constructor"],
];

/** The page and the server say the same of every key: the same title and level, or nothing. Gives the levels that were met. */
function sameAsServer(state: AppState, dir: string): Set<string> {
  const ws = readWorkspace(path.join(dir, "architecture", "workspace.json"));
  const idx = buildIndex(ws);
  const named = diagramNames(state);
  const keys = keysOf(state);
  const plain = (d: Pick<NamedDiagram, "key" | "title" | "level"> | null) => d && { key: d.key, title: d.title, level: d.level };
  expect(keys.map((k) => [k, plain(named(k))])).toEqual(keys.map((k) => [k, plain(diagramNamed(ws, idx, k))]));
  return new Set(keys.flatMap((k) => named(k)?.level ?? []));
}

const LEVELS = ["code", "component", "connector", "container", "context", "flow", "landscape"];

describe("the title of a diagram", () => {
  it("is the server's for every key of the demo and of a shop, at every level", async () => {
    for (const dir of [demoDir({ withSampleRecords: true, withSampleNotes: true }), shop().root]) {
      expect([...sameAsServer(await stateOf(client(dir)), dir)].sort()).toEqual(LEVELS);
    }
  });

  it("is what the home page shows under the picture of the same diagram", async () => {
    const c = client(shop().root);
    const named = diagramNames(await stateOf(c));
    const keys = ["landscape", "context-bank", "containers-shop", "components-api", "code-web", "connector-page--orders", "flow-buy"];
    const { diagrams } = (await ok(c.get(`/api/home/diagrams?${keys.map((k) => `recent=main/${k}`).join("&")}`))) as HomeDiagrams;
    expect(diagrams.map((d) => d.key)).toEqual(keys);
    for (const d of diagrams) expect(named(d.key), d.key).toMatchObject({ title: d.title, level: d.level });
    for (const key of keys) await ok(c.put(`/api/diagrams/${key}/pin`, { pinned: true }));
    const [card] = ((await ok(c.get("/api/home"))) as HomeSummary).projects;
    expect([card!.pins.length, card!.morePins]).toEqual([3, 4]);
    for (const d of card!.pins as DiagramPicture[]) expect(named(d.key), d.key).toMatchObject({ title: d.title, level: d.level });
  });

  it("is the server's in every project of the demo hub", async () => {
    const dir = tmpDir();
    copyDemoHub(dir);
    const { app } = createHubApp(dir, {});
    for (const id of ["payments", "onboarding", "catalog"]) sameAsServer(await stateOf(new Client("", {}, app, { "X-DP-Project": id })), path.join(dir, id));
  });

  it("is the server's after edits of every kind, a few hundred of them one after another", async () => {
    for (const seed of [1, 2, 3]) {
      const p = shop();
      const next = random(seed);
      const kinds = Object.keys(EDITS);
      let done = 0;
      for (let i = 0; i < 90; i++) {
        try {
          p.edit(editOf(kinds[Math.floor(next() * kinds.length)]!, seed * 1000 + i));
          done++;
        } catch (e) {
          if (!(e instanceof ModelError)) throw e; // an edit that the model refuses
        }
        if (i % 30 === 29) sameAsServer(await stateOf(client(p.root)), p.root);
      }
      expect(done).toBeGreaterThan(40);
    }
  }, 60_000);
});

describe("where a diagram is", () => {
  it("what its element is inside, from the outside in; for a line that of the part it starts at; for a flow the part it starts at", async () => {
    const named = diagramNames(await stateOf(client(shop().root)));
    const where = (key: string) => [named(key)!.c4, named(key)!.where];
    expect(where("landscape")).toEqual([expect.any(String), "The whole model"]);
    expect(where("containers-shop")).toEqual(["C2", TOP]);
    expect(where("components-api")).toEqual(["C3", "The shop"]);
    expect(where("code-orders")[1]).toBe("The shop › The api");
    expect(where("connector-page--orders")[1]).toBe("The shop › The web");
    expect(where("flow-buy")).toEqual(["", "Starts at The customer"]);
  });

  it("a flow with no steps, or whose first line is gone, says that there are none to show", () => {
    const flow = (steps: object[]) => ({ key: "flow-x", title: "X", steps });
    const of = (steps: object[]) => diagramNames({ elements: [], relationships: [], diagrams: [], flows: [flow(steps)] } as unknown as AppState)("flow-x");
    expect(of([])).toMatchObject({ title: "X", where: "No steps to show" });
    expect(of([{ relationshipId: "gone" }])).toMatchObject({ title: "X", where: "No steps to show" });
  });

  it("an answer that comes first in a flow starts at the end it comes from", async () => {
    const c = client(shop().root);
    await ok(c.put("/api/flows/flow-buy", { steps: [{ relationshipId: "page--orders", description: "Answers", response: true }] }));
    expect(diagramNames(await stateOf(c))("flow-buy")!.where).toBe("Starts at The orders");
  });

  it("every level has an icon for a diagram with no picture", () => {
    expect(Object.keys(LEVEL_ICON).sort()).toEqual(LEVELS);
  });
});

describe("the path of an element", () => {
  type Elements = Parameters<typeof pathNames>[0];
  const of = (...parts: [id: string, parentId: string | null][]) => pathNames(parts.map(([id, parentId]) => ({ id, name: id.toUpperCase(), parentId })) as Elements);

  it("has the names from the outside in, and one that is in nothing is on the landscape", () => {
    const at = of(["a", null], ["b", "a"], ["c", "b"]);
    expect([at("a"), at("b"), at("c")]).toEqual(["System landscape", "A", "A › B"]);
    expect(at("nobody")).toBe("System landscape");
  });

  it("goes as far as the parents are there", () => {
    const at = of(["b", "gone"], ["c", "b"]);
    expect([at("b"), at("c")]).toEqual(["System landscape", "B"]);
  });

  it("ends when a part is inside itself, however far up", () => {
    expect(of(["a", "a"])("a")).toBe("System landscape");
    const at = of(["a", "c"], ["b", "a"], ["c", "b"], ["d", "c"]);
    expect([at("a"), at("d")]).toEqual(["B › C", "A › B › C"]);
  });

  it("follows a name that changed, and names two parts that are called the same by where each is", async () => {
    const p = shop((ws, sc) => {
      updateElement(ws, sc, "shop", { name: "Our — shop › one" });
      updateElement(ws, sc, "orders", { name: "Same" });
      updateElement(ws, sc, "page", { name: "Same" });
    });
    const at = pathNames((await stateOf(client(p.root))).elements);
    expect([at("orders"), at("page")]).toEqual(["Our — shop › one › The api", "Our — shop › one › The web"]);
  });
});

it("a pin typed by hand that names nothing here is not in the page's list at all", async () => {
  const p = byHand(shop(), (_ws, sc) => (sc.pinned = ["containers-shop", "containers-gone", "flow-buy", 7]));
  const state = await stateOf(client(p.root));
  const named = diagramNames(state);
  expect(state.pinned.map((k) => named(k)?.title)).toEqual(["The shop — containers", "Buy"]);
});

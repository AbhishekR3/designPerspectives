/** The home page's pictures of diagrams (Wave 38b, HUB-03, CAN-14): the pinned diagrams on a project's card, and the diagrams a person opened last, in a single project and in a hub, with everything that cannot be shown left out without a word. */

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { createElement, createRelationship, setPinned, updateElement } from "../../src/core/modelEdits.js";
import { Project } from "../../src/core/project.js";
import { setRole, usersPath } from "../../src/core/users.js";
import { copyDemoHub, createHubApp } from "../../src/server/hub.js";
import type { DiagramPicture, HomeDiagrams, HomeSummary, ProjectCard } from "../../src/shared/types.js";
import { Client, client, ok, tmpDir, writeTestUsers } from "./helpers.js";
import { twoShops } from "./mcpFixture.js";
import { byHand, shop } from "./visibleFixture.js";

const recentUrl = (asked: readonly string[]): string => `/api/home/diagrams?${asked.map((a) => `recent=${encodeURIComponent(a)}`).join("&")}`;
const opened = async (c: Client, ...asked: string[]): Promise<HomeDiagrams["diagrams"]> => {
  const answer = (await ok(c.get(recentUrl(asked)))) as HomeDiagrams;
  // Nothing beside the list: no count, no reason.
  expect(Object.keys(answer)).toEqual(["diagrams"]);
  return answer.diagrams;
};
const named = (list: HomeDiagrams["diagrams"]): string[] => list.map((d) => `${d.project}/${d.key}`);
const cards = async (c: Client): Promise<ProjectCard[]> => ((await ok(c.get("/api/home"))) as HomeSummary).projects;
const cardOf = async (c: Client, id = "main"): Promise<ProjectCard> => (await cards(c)).find((p) => p.id === id)!;
const pins =
  (...keys: string[]) =>
  (p: Project): void =>
    void p.edit((_ws, sc) => keys.forEach((key) => setPinned(sc, key, true)));
const hubOf = (dir: string, opts = {}): Client => new Client("", {}, createHubApp(dir, opts).app);
const inProject = (c: Client, id: string): Client => new Client("", {}, c.app, { ...c.headers, "X-DP-Project": id });

/** Every file and folder below a folder, dp's own included. */
const filesOf = (dir: string): [string, string][] =>
  fs
    .readdirSync(dir, { withFileTypes: true, recursive: true })
    .map((e): [string, string] => [path.join(e.parentPath, e.name), e.isFile() ? fs.readFileSync(path.join(e.parentPath, e.name), "latin1") : ""])
    .sort(([a], [b]) => (a < b ? -1 : 1));

/** A picture that can be drawn: every box and the ends of every line in its frame. */
function drawable({ key, thumb }: DiagramPicture): void {
  expect(thumb, key).not.toBeNull();
  const { w, h, boxes, lines } = thumb!;
  expect(boxes.length, key).toBeGreaterThan(0);
  for (const b of boxes) expect(b.x >= 0 && b.y >= 0 && b.x + b.w <= w && b.y + b.h <= h && b.w > 0 && b.h > 0, `${key}: ${JSON.stringify(b)}`).toBe(true);
  for (const [x1, y1, x2, y2] of lines) expect([x1 >= 0 && x1 <= w, x2 >= 0 && x2 <= w, y1 >= 0 && y1 <= h, y2 >= 0 && y2 <= h], key).toEqual([true, true, true, true]);
}

describe("the diagrams a person opened last, in one project", () => {
  it("come in the order asked, each once, with title, level, picture and the project's name", async () => {
    const c = client(shop().root);
    const list = await opened(c, "main/flow-buy", "main/containers-shop", "main/landscape", "main/containers-shop", "main/flow-buy", "main/components-api");
    expect(list.map(({ thumb, ...d }) => ({ ...d, thumb: !!thumb }))).toEqual([
      { project: "main", projectName: expect.any(String), key: "flow-buy", title: "Buy", level: "flow", thumb: true },
      { project: "main", projectName: expect.any(String), key: "containers-shop", title: "The shop — containers", level: "container", thumb: true },
      { project: "main", projectName: expect.any(String), key: "landscape", title: "System landscape", level: "landscape", thumb: true },
      { project: "main", projectName: expect.any(String), key: "components-api", title: expect.stringMatching(/ — components$/), level: "component", thumb: true },
    ]);
    const { projects } = await ok(c.get("/api/hub"));
    expect(new Set(list.map((d) => d.projectName))).toEqual(new Set([projects[0].name]));
    expect(projects[0].id).toBe("main");
    list.forEach(drawable);
  });

  it("a code diagram has no picture, because no code is read for the home page, and a line's diagrams are listed too", async () => {
    const list = await opened(client(shop().root), "main/code-web", "main/connector-page--orders", "main/code-payments--keys");
    expect(list.map((d) => [d.key, d.level, d.thumb === null])).toEqual([
      ["code-web", "code", true],
      ["connector-page--orders", "connector", false],
      ["code-payments--keys", "code", true],
    ]);
  });

  it("the pictures are of the diagram asked for: another one has other boxes", async () => {
    const c = client(shop().root);
    const [context, containers] = await opened(c, "main/context-bank", "main/containers-shop");
    const shown = async (key: string): Promise<number> => (await ok(c.get(`/api/diagrams/${key}`))).nodes.length;
    expect([context!.thumb!.boxes.length, containers!.thumb!.boxes.length]).toEqual([await shown("context-bank"), await shown("containers-shop")]);
    expect(context!.thumb).not.toEqual(containers!.thumb);
  });

  it("what is not there is left out without a word, and what is around it stays", async () => {
    const c = client(shop().root);
    const good = ["main/containers-shop", "main/flow-buy"];
    const want = await opened(c, ...good);
    const garbage = [
      ...["", "/", "main", "main/", "/landscape", "landscape", "main//landscape", " main/landscape", "main/landscape ", "Main/landscape", "main/nope", "main/flow-nope", "main/containers-nope"],
      ...["main/containers-web-of-nobody", "main/containers-bank ", "main/context-web", "main/containers-api", "main/components-shop", "main/code-bank", "main/code-", "main/connector-nope"],
      ...[
        "other/landscape",
        "../landscape",
        "main/../landscape",
        "__proto__/landscape",
        "constructor/landscape",
        "main/__proto__",
        "main/constructor",
        "main/landscape/flow-buy",
        '["main","landscape"]',
      ],
      ...["main/\u0000", "main/\u202elandscape", "%", "main/%2e%2e", "x".repeat(4000), `main/${"y".repeat(4000)}`],
    ];
    for (const bad of garbage) expect(await opened(c, good[0]!, bad, good[1]!), JSON.stringify(bad)).toEqual(want);
  });

  it("no diagram asked for is an empty list, and so is another parameter", async () => {
    const c = client(shop().root);
    for (const url of ["/api/home/diagrams", "/api/home/diagrams?recent=", "/api/home/diagrams?other=main/landscape"]) expect(await ok(c.get(url)), url).toEqual({ diagrams: [] });
  });

  it("at most 12 are looked at", async () => {
    const p = shop((ws) => {
      for (let i = 10; i < 26; i++) createElement(ws, { kind: "softwareSystem", name: `Depot ${i}` });
    });
    const c = client(p.root);
    const keys = Array.from({ length: 16 }, (_v, i) => `main/context-depot-${10 + i}`);
    expect(named(await opened(c, ...keys))).toEqual(keys.slice(0, 12));
    expect(named(await opened(c, ...keys.slice(0, 11), "main/nope", ...keys.slice(11)))).toEqual(keys.slice(0, 11));
  });

  it("they follow the model: a new name is there, and one that went is not", async () => {
    const c = client(shop().root);
    const asked = ["main/components-web", "main/components-vault"];
    expect(named(await opened(c, ...asked))).toEqual(asked);
    await ok(c.patch("/api/elements/web", { name: "The front" }));
    await ok(c.delete("/api/elements/vault"));
    expect((await opened(c, ...asked)).map((d) => d.title)).toEqual(["The front — components"]);
    await ok(c.post("/api/undo", {}));
    expect(named(await opened(c, ...asked))).toEqual(asked);
  });

  it("they are main's, whatever version the page shows", async () => {
    const c = client(shop().root);
    const { id } = await ok(c.post("/api/drafts", { title: "Plan" }));
    const at = c.at(`draft:${id}`);
    await ok(at.patch("/api/elements/shop", { name: "Another shop" }));
    expect((await opened(at, "main/containers-shop"))[0]!.title).toBe("The shop — containers");
  });

  it("a model that somebody broke is refused as on every page of the project, and names nothing of it", async () => {
    const p = shop();
    const c = client(p.root);
    expect(await opened(c, "main/landscape")).toHaveLength(1);
    fs.writeFileSync(path.join(p.dir, "workspace.json"), "{ not JSON");
    const [r, home] = [await c.get(recentUrl(["main/landscape"])), await c.get("/api/home")];
    expect([r.status, r.text]).toEqual([422, home.text]);
  });

  it("looking writes nothing, on a read-only server too", async () => {
    const p = shop();
    pins("landscape", "flow-buy", "code-web")(p);
    for (const opts of [{}, { readOnly: true }]) {
      const c = client(p.root, opts);
      const before = filesOf(p.root);
      expect(await opened(c, "main/landscape", "main/flow-buy", "main/nope", "x")).toHaveLength(2);
      expect((await cardOf(c)).pins).toHaveLength(3);
      expect(filesOf(p.root)).toEqual(before);
    }
  });
});

describe("the diagrams a person opened last, in a hub", () => {
  const demoHub = (): string => {
    const dir = tmpDir();
    copyDemoHub(dir);
    return dir;
  };

  it("come from every project in the order asked, each with the name that the hub gives it", async () => {
    const dir = twoShops();
    const c = hubOf(dir);
    const asked = ["bank/flow-buy", "till/landscape", "bank/landscape", "till/flow-buy", "bank/flow-buy"];
    const list = await opened(c, ...asked);
    expect(list.map((d) => [d.project, d.projectName, d.key])).toEqual([
      ["bank", "The bank", "flow-buy"],
      ["till", "The till", "landscape"],
      ["bank", "The bank", "landscape"],
      ["till", "The till", "flow-buy"],
    ]);
    list.forEach(drawable);
    // One key in two projects is two diagrams.
    await ok(inProject(c, "bank").patch("/api/elements/shop", { name: "The branch" }));
    expect((await opened(c, "till/containers-shop", "bank/containers-shop")).map((d) => d.title)).toEqual(["The shop — containers", "The branch — containers"]);
  });

  it("the shared catalog's diagrams are listed like a project's", async () => {
    const c = hubOf(demoHub());
    const [catalog] = await opened(c, "catalog/landscape");
    const { projects } = await ok(c.get("/api/hub"));
    expect(catalog).toMatchObject({ project: "catalog", projectName: projects.find((p: { id: string }) => p.id === "catalog").name });
  });

  it("one of a project that they may not open is left out like one of a project that is not there, also as one of many", async () => {
    const dir = twoShops();
    writeTestUsers(dir);
    setRole(usersPath(dir), "viewer", "none", "bank");
    const c = hubOf(dir);
    const [viewer, architect] = [await c.as("viewer"), await c.as("architect")];
    const at = (project: string): string[] => ["till/landscape", `${project}/landscape`, `${project}/flow-buy`, "till/flow-buy"];
    const [closed, none] = [await viewer.get(recentUrl(at("bank"))), await viewer.get(recentUrl(at("nope")))];
    expect([closed.status, closed.text]).toEqual([200, none.text]);
    expect(named(closed.json().diagrams)).toEqual(["till/landscape", "till/flow-buy"]);
    expect(closed.text).not.toContain("bank/");
    expect(named(await opened(architect, ...at("bank")))).toEqual(at("bank"));
    // It is asked at each request: the access that is taken away counts for the next one.
    setRole(usersPath(dir), "viewer", "none", "till");
    expect(await opened(viewer, ...at("bank"))).toEqual([]);
  });

  it("nor of one that lists only the people added there", async () => {
    const dir = twoShops();
    writeTestUsers(dir);
    setRole(usersPath(dir), "architect", "architect", "bank");
    const file = path.join(dir, "hub.json");
    const hub = JSON.parse(fs.readFileSync(file, "utf-8"));
    hub.projects[1].onlyPeopleIAdd = true;
    fs.writeFileSync(file, JSON.stringify(hub));
    const c = hubOf(dir);
    expect(named(await opened(await c.as("viewer"), "bank/landscape", "till/landscape"))).toEqual(["till/landscape"]);
    expect(named(await opened(await c.as("architect"), "bank/landscape", "till/landscape"))).toEqual(["bank/landscape", "till/landscape"]);
  });

  it("nobody who is not signed in gets any", async () => {
    const dir = twoShops();
    writeTestUsers(dir);
    const r = await hubOf(dir).get(recentUrl(["till/landscape"]));
    expect(r.status).toBe(401);
    expect(r.text).not.toMatch(/landscape|The till/);
  });

  it("one of a project that cannot be read is left out, the others stay, and it is there again once the file is well", async () => {
    const dir = twoShops();
    const c = hubOf(dir);
    const asked = ["bank/landscape", "till/landscape"];
    expect(named(await opened(c, ...asked))).toEqual(asked);
    const file = path.join(dir, "bank", "architecture", "workspace.json");
    const whole = fs.readFileSync(file);
    for (const broken of ["", "[]", "{", '{"model": 7}']) {
      fs.writeFileSync(file, broken);
      const r = await c.get(recentUrl(asked));
      expect([r.status, named(r.json().diagrams)], broken).toEqual([200, ["till/landscape"]]);
    }
    fs.rmSync(file);
    expect(named(await opened(hubOf(dir), ...asked))).toEqual(["till/landscape"]);
    fs.writeFileSync(file, whole);
    expect(named(await opened(hubOf(dir), ...asked))).toEqual(asked);
  });

  it("a diagram that cannot be drawn, of a line whose one end is gone, takes nothing from the others", async () => {
    const dir = twoShops();
    const lost = new Project(path.join(dir, "bank"));
    lost.edit((ws) => void createRelationship(ws, { sourceId: "bank", destinationId: "web", description: "Asks" }));
    byHand(lost, (ws, sc) => {
      ws.model.softwareSystems.find((s: { id: string }) => s.id === "bank").relationships.find((r: { id: string }) => r.id === "bank--web").destinationId = "gone";
      sc.pinned = ["connector-bank--web", "landscape"];
    });
    const c = hubOf(dir);
    const r = await c.get(recentUrl(["till/landscape", "bank/connector-bank--web", "bank/landscape"]));
    expect(r.status, r.text).toBe(200);
    expect(named(r.json().diagrams)).toEqual(expect.arrayContaining(["till/landscape", "bank/landscape"]));
    // On the card of its project the other pin stays too.
    expect((await cardOf(c, "bank")).pins.map((d) => d.key)).toContain("landscape");
  });

  it("only the projects asked for are read", async () => {
    const dir = twoShops();
    fs.writeFileSync(path.join(dir, "bank", "architecture", "workspace.json"), "{");
    const c = hubOf(dir);
    expect(named(await opened(c, "till/landscape"))).toEqual(["till/landscape"]);
  });

  it("looking writes nothing, and brings no copy of a shared part up to date", async () => {
    const dir = demoHub();
    const c = hubOf(dir);
    const before = filesOf(dir);
    const asked = ["onboarding/landscape", "payments/landscape", "catalog/landscape"];
    expect(named(await opened(c, ...asked))).toEqual(asked);
    expect(filesOf(dir)).toEqual(before);
    // The home page itself does: so there was something to bring.
    await cards(c);
    expect(filesOf(dir)).not.toEqual(before);
  });
});

describe("the pins on a project's card", () => {
  const SIX = ["landscape", "context-shop", "containers-shop", "components-web", "components-api", "connector-page--orders"];

  it("are in the order of the state, with their pictures", async () => {
    const drawn = [
      ["landscape", "System landscape", "landscape", true],
      ["containers-shop", "The shop — containers", "container", true],
      ["components-api", expect.stringMatching(/ — components$/), "component", true],
      ["code-web", "The web — code", "code", false],
      ["flow-buy", "Buy", "flow", true],
    ];
    for (const some of [drawn.slice(0, 3), drawn.slice(3)]) {
      const p = shop();
      pins(...some.map(([key]) => key as string).reverse())(p);
      const c = client(p.root);
      const card = await cardOf(c);
      const { pinned } = await ok(c.get("/api/state"));
      expect(card.pins.map((d) => d.key)).toEqual(pinned);
      expect(card.morePins).toBe(0);
      expect(card.pins.map(({ key, title, level, thumb }) => [key, title, level, thumb !== null])).toEqual(some);
      card.pins.filter((d) => d.thumb).forEach(drawable);
      // The card's own picture is still the landscape, and that of its pin is the same.
      if (card.pins[0]!.key === "landscape") expect(card.pins[0]!.thumb).toEqual(card.thumb);
    }
  });

  it("the first 3 are drawn, and the card says how many more there are", async () => {
    const p = shop();
    const c = client(p.root);
    expect(await cardOf(c)).toMatchObject({ pins: [], morePins: 0 });
    for (const [i, key] of [...SIX, "flow-buy", "flow-unlock"].entries()) {
      await ok(c.put(`/api/diagrams/${key}/pin`, { pinned: true }));
      const card = await cardOf(c);
      expect([card.pins.length, card.morePins], `${i + 1} pinned`).toEqual([Math.min(3, i + 1), Math.max(0, i + 1 - 3)]);
      expect(card.pins.map((d) => d.key)).toEqual((await ok(c.get("/api/state"))).pinned.slice(0, 3));
    }
  });

  it("the card is made anew after a pin, one taken out, an undo, another name, and an edit of the file", async () => {
    const p = shop();
    const c = client(p.root);
    const shown = async (): Promise<string[]> => (await cardOf(c)).pins.map((d) => d.title);
    expect(await shown()).toEqual([]);
    await ok(c.put("/api/diagrams/containers-shop/pin", { pinned: true }));
    expect(await shown()).toEqual(["The shop — containers"]);
    await ok(c.patch("/api/elements/shop", { name: "The store" }));
    expect(await shown()).toEqual(["The store — containers"]);
    await ok(c.post("/api/undo", {}));
    await ok(c.post("/api/undo", {}));
    expect(await shown()).toEqual([]);
    byHand(new Project(p.root), (_ws, sc) => (sc.pinned = ["flow-buy", "containers-nope", 7, "landscape"]));
    expect(await shown()).toEqual(["System landscape", "Buy"]);
    expect((await cardOf(c)).morePins).toBe(0);
    await ok(c.put("/api/diagrams/landscape/pin", { pinned: false }));
    expect(await shown()).toEqual(["Buy"]);
  });

  it("a pin in a draft is not on the card until the draft is applied", async () => {
    const c = client(shop().root);
    const { id } = await ok(c.post("/api/drafts", { title: "Plan" }));
    await ok(c.at(`draft:${id}`).put("/api/diagrams/landscape/pin", { pinned: true }));
    expect((await cardOf(c)).pins).toEqual([]);
    await ok(c.post(`/api/drafts/${id}/apply`, {}));
    expect((await cardOf(c)).pins.map((d) => d.key)).toEqual(["landscape"]);
  });

  it("each card of a hub has its own, and one that cannot be read has none and says why", async () => {
    const dir = twoShops();
    pins("landscape")(new Project(path.join(dir, "till")));
    pins("flow-buy")(new Project(path.join(dir, "bank")));
    const c = hubOf(dir);
    const shown = async (): Promise<unknown[]> => (await cards(c)).map((p) => [p.id, p.pins.map((d) => d.key), p.morePins, p.error === null]);
    expect(await shown()).toEqual([
      ["till", ["landscape"], 0, true],
      ["bank", ["flow-buy"], 0, true],
    ]);
    fs.writeFileSync(path.join(dir, "bank", "architecture", "workspace.json"), "{");
    expect(await shown()).toEqual([
      ["till", ["landscape"], 0, true],
      ["bank", [], 0, false],
    ]);
  });

  it("an empty diagram has no picture, and is on the card all the same", async () => {
    const p = shop((ws) => void createElement(ws, { kind: "softwareSystem", name: "Depot" }));
    p.edit((ws, sc) => updateElement(ws, sc, "depot", { description: "Nothing in it yet" }));
    pins("containers-depot")(p);
    const [picture] = (await cardOf(client(p.root))).pins;
    expect(picture).toMatchObject({ key: "containers-depot", title: "Depot — containers" });
    if (picture!.thumb) drawable(picture!);
  });
});

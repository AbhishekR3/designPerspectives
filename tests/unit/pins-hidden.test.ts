/** Pins and a person whose role has a "Cannot see" list (Wave 38b, HUB-03, SEC-04): no pin of a hidden diagram is told or hinted at, wherever pins are shown, and what the person does keeps the pins they cannot see. */

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { readPins } from "../../src/core/designPerspectivesFile.js";
import { Drafts } from "../../src/core/drafts.js";
import { GitModels } from "../../src/core/git.js";
import { commitForRole } from "../../src/core/history.js";
import { comesIntoView } from "../../src/core/intoView.js";
import { createElement, createRelationship, deleteElement, setPinned, updateElement } from "../../src/core/modelEdits.js";
import { flatten } from "../../src/core/modelUnits.js";
import { Project } from "../../src/core/project.js";
import { presetRoles, saveRoles } from "../../src/core/roles.js";
import { sightOf, visibleUnits } from "../../src/core/visibleModel.js";
import { PARTS_HIDDEN } from "../../src/shared/hidingWords.js";
import { PROJECT_PERMISSIONS, type RoleDef } from "../../src/shared/permissions.js";
import type { AppState, ProjectCard } from "../../src/shared/types.js";
import { git, head, initRepo, ownGitWorld } from "./commitFixture.js";
import { runExport, stateOf as stateOfExport } from "./exportFixture.js";
import { Client, client, ok, type Res } from "./helpers.js";
import { byHand, SECRET, shop } from "./visibleFixture.js";

ownGitWorld();

const role = (id: string, ...cannotSee: string[]): RoleDef => ({ id, name: `The ${id}`, permissions: [...PROJECT_PERMISSIONS], defaultLens: "architect", cannotSee });
const ROLES = [...presetRoles(), role("every"), role("part", "Access: Secret")];
const USERS = [
  { name: "ada", role: "every" },
  { name: "gina", role: "part" },
];

/** Diagrams of the shop that a person who does not see the vault has not either: its own, those of its lines, and the flow over its lines alone. */
const HIDDEN = ["code-payments--keys", "components-vault", "connector-orders--vault", "connector-payments--keys", "flow-unlock"];
const SEEN = ["components-api", "connector-page--orders", "containers-shop", "flow-buy", "landscape"];

type Shop = NonNullable<Parameters<typeof shop>[0]>;
const pinning =
  (...keys: string[]): Shop =>
  (_ws, sc) =>
    keys.forEach((key) => setPinned(sc, key, true));

/** The shop with sign-in on: ada sees everything, gina does not see the vault. */
async function place(change?: Shop, project = shop(change)) {
  const dir = project.root;
  saveRoles(dir, ROLES, null);
  const c = client(dir, { users: USERS });
  return { dir, ada: await c.as("ada"), gina: await c.as("gina"), stored: () => new Project(dir).sidecar.pinned };
}
const put = (c: Client, key: string, pinned: boolean): Promise<Res> => c.put(`/api/diagrams/${key}/pin`, { pinned });
const stateOf = (c: Client): Promise<AppState> => ok(c.get("/api/state"));
const cardOf = async (c: Client): Promise<ProjectCard> => (await ok(c.get("/api/home"))).projects[0];
function saysNothing(text: string): void {
  expect(text).not.toMatch(/vault|The keys|--keys|keys--|"keys"|Unlock/i);
}
/** What changes with the time and the folder only. */
const plain = (text: string, dir: string): string =>
  text
    .replaceAll(dir, "DIR")
    .replace(/\d{4}-\d\d-\d\dT[\d:.]+Z/g, "TIME")
    .replace(/"(noticeScope|version)":"[^"]*"/g, '"$1":""');

describe("what the person is told", () => {
  it("the state has the pins of what they see, and the whole list for who sees everything", async () => {
    const { ada, gina } = await place(pinning(...HIDDEN, ...SEEN));
    const [all, part] = [await stateOf(ada), await gina.get("/api/state")];
    expect([...all.pinned].sort()).toEqual([...HIDDEN, ...SEEN].sort());
    expect([...part.json().pinned].sort()).toEqual(SEEN);
    saysNothing(part.text);
  });

  it("every answer with pins is byte for byte the one of a project where nobody pinned a hidden diagram", async () => {
    // Four hidden pins would fill the card, and make a "more": neither may show.
    const [one, two] = [await place(pinning(...HIDDEN, ...SEEN)), await place(pinning(...SEEN))];
    const recent = [...HIDDEN, ...SEEN].map((key) => `recent=main/${key}`).join("&");
    for (const url of ["/api/state", "/api/home", `/api/home/diagrams?${recent}`, "/api/hub", "/api/diagrams/landscape", "/api/diagrams/containers-shop"]) {
      const [a, b] = [await one.gina.get(url), await two.gina.get(url)];
      expect([a.status, b.status], url).toEqual([200, 200]);
      expect(plain(a.text, one.dir), url).toBe(plain(b.text, two.dir));
    }
    const card = await cardOf(one.gina);
    expect(card.pins.map((d) => d.key).filter((key) => SEEN.includes(key))).toHaveLength(3);
    expect([card.pins.length, card.morePins]).toEqual([3, SEEN.length - 3]);
    expect((await cardOf(one.ada)).morePins).toBe(HIDDEN.length + SEEN.length - 3);
  });

  it("a card and a list of opened diagrams draw and name only what they see, whoever asked first", async () => {
    const { ada, gina } = await place(pinning("containers-shop", "components-vault"));
    const home = async (c: Client) => [await c.get("/api/home"), await c.get("/api/home/diagrams?recent=main/containers-shop&recent=main/components-vault&recent=main/flow-buy")];
    await home(ada);
    const texts = (await home(gina)).map((r) => r.text);
    texts.forEach(saysNothing);
    // The customer, the web, the api and the bank: not the vault, which ada's picture has.
    const boxes = async (c: Client): Promise<number> => (await cardOf(c)).pins.find((d) => d.key === "containers-shop")!.thumb!.boxes.length;
    expect([await boxes(ada), await boxes(gina)]).toEqual([5, 4]);
    expect(JSON.parse(texts[1]!).diagrams.map((d: { key: string }) => d.key)).toEqual(["containers-shop", "flow-buy"]);
    expect((await home(ada)).map((r) => r.text).join()).toContain("components-vault");
  });

  it("the pin of a code diagram whose code is closed to them is not there, though the element is", async () => {
    // In a draft the open payments get code of the vault, and nothing else.
    const { ada, gina, dir } = await place();
    const { id } = await ok(ada.post("/api/drafts", { title: "Code" }));
    const at = ada.at(`draft:${id}`);
    await ok(at.patch("/api/elements/payments", { codePaths: ["src/vault/pay.ts"] }));
    for (const key of ["code-payments", "code-orders"]) await ok(put(at, key, true));
    expect((await stateOf(at)).pinned).toEqual(expect.arrayContaining(["code-payments", "code-orders"]));
    const her = gina.at(`draft:${(await stateOf(gina)).drafts[0]!.id}`, "base");
    const [state, changes] = [await her.get("/api/state"), await her.get("/api/changes")];
    expect(state.json().pinned).toEqual(["code-orders"]);
    expect(state.text + changes.text).not.toMatch(/code-payments|payments — code/);
    const [there, none] = [await put(her, "code-payments", false), await put(her, "code-bank", false)];
    expect([there.status, there.text.replace("payments", "X")]).toEqual([404, none.text.replace("bank", "X")]);
    await ok(put(her, "flow-buy", true));
    expect(new Drafts(new Project(dir)).get(id).sidecar.pinned).toEqual(["code-orders", "code-payments", "flow-buy"]);
  });

  it("a hidden diagram is refused like one that is gone: the same status and the same words, pinned or not", async () => {
    const { gina, stored } = await place(pinning(...HIDDEN, "landscape"));
    const invented: Record<string, string> = {
      "code-payments--keys": "code-payments--nope",
      "components-vault": "components-nope",
      "connector-orders--vault": "connector-orders--nope",
      "connector-payments--keys": "connector-payments--nope",
      "flow-unlock": "flow-nope",
    };
    const before = stored();
    for (const key of HIDDEN)
      for (const pinned of [true, false]) {
        const [hidden, gone] = [await put(gina, key, pinned), await put(gina, invented[key]!, pinned)];
        expect([hidden.status, hidden.text]).toEqual([404, JSON.stringify({ detail: `No diagram ${key}` })]);
        expect(hidden.text.replace(key, "KEY")).toBe(gone.text.replace(invented[key]!, "KEY"));
        expect([...hidden.headers].filter(([k]) => k !== "date")).toEqual(
          [...gone.headers].filter(([k]) => k !== "date").map(([k, v]) => [k, k === "content-length" ? String(Number(v) + key.length - invented[key]!.length) : v]),
        );
      }
    expect(stored()).toEqual(before);
  });

  it("the change list, an apply preview and an update preview name no hidden pin", async () => {
    const { ada, gina } = await place(pinning("components-vault"));
    const { id } = await ok(ada.post("/api/drafts", { title: "Pins" }));
    const at = ada.at(`draft:${id}`);
    for (const key of ["containers-shop", "flow-unlock", "connector-orders--vault"]) await ok(put(at, key, true));
    await ok(put(at, "components-vault", false));
    await ok(put(ada, "code-payments--keys", true));
    const hers = (await stateOf(gina)).drafts.map((d) => d.id);
    expect(hers).toHaveLength(1);
    expect(hers[0]).not.toBe(id);
    const said = [
      await gina.at(`draft:${hers[0]}`, "base").get("/api/changes"),
      await gina.at(`draft:${hers[0]}`, "main").get("/api/changes"),
      await gina.at(`draft:${hers[0]}`).get("/api/state"),
      await gina.get(`/api/drafts/${hers[0]}/apply-preview`),
      await gina.post(`/api/drafts/${hers[0]}/rebase-preview`, {}),
    ];
    for (const r of said) {
      expect(r.status, r.text).toBe(200);
      saysNothing(r.text);
    }
    expect(said[0]!.json().settings.map((s: { name: string }) => s.name)).toEqual(["Pinned diagram: The shop — containers"]);
  });

  it("a change that shows people a hidden part is said to show the part and its lines, and not the pins that come into view with them", () => {
    const shows = (...keys: string[]): string[] => {
      const before = shop(pinning(...keys));
      const after = new Project(before.root);
      after.edit((ws, sc) => ["vault", "keys"].forEach((id) => updateElement(ws, sc, id, { tags: { Access: null } })));
      return comesIntoView([SECRET], before, after);
    };
    const without = shows();
    expect(without.join("\n")).toMatch(/vault/i);
    expect(shows(...HIDDEN)).toEqual(without);
  });

  it("no pin of theirs is among the units that they see, before anything else is made of those", () => {
    // Elsewhere a pin of what is not there is dropped as well, so only this shows that the rule itself hides it.
    const p = shop(pinning(...HIDDEN, ...SEEN));
    const { hidden } = sightOf(p, SECRET).see(p);
    const seen = [...visibleUnits(flatten(p.workspace, p.sidecar, p.decisions), hidden).keys()].filter((key) => key.startsWith("pin:"));
    expect(seen).toEqual([...SEEN].sort().map((key) => `pin:${key}`));
  });

  it("a commit that changes a hidden pin alone is one that touches a hidden part, and one of an open pin is not", () => {
    const p = shop();
    initRepo(p.root);
    const commit = (fn?: Shop): string => {
      if (fn) p.edit(fn);
      git(p.root, "add", "-A");
      git(p.root, "commit", "-qm", "A change");
      return head(p.root);
    };
    commit();
    const partial = (sha: string): boolean => commitForRole(new GitModels(p.dir), sha, sightOf(p, SECRET), null).partial;
    const [open, ...closed] = [commit(pinning("containers-shop")), ...HIDDEN.map((key) => commit(pinning(key)))];
    expect(partial(open!)).toBe(false);
    expect(closed.map(partial)).toEqual(HIDDEN.map(() => true));
  });

  it("an export for their role has the pins of what they see alone, and one of everything has them all", async () => {
    const { dir } = await place(pinning(...HIDDEN, ...SEEN));
    const [part, all] = [await runExport(dir, { as: "part" }), await runExport(dir, { as: "every" })];
    expect([...stateOfExport(part.files).pinned].sort()).toEqual(SEEN);
    expect([...stateOfExport(all.files).pinned].sort()).toEqual([...HIDDEN, ...SEEN].sort());
    for (const key of HIDDEN)
      expect(
        [...part.files].filter(([, b]) => b.toString("utf8").includes(key)).map(([name]) => name),
        key,
      ).toEqual([]);
  });
});

describe("what the person does", () => {
  it("their own pin, and taking it out, keeps the pins that they cannot see", async () => {
    const { ada, gina, stored } = await place(pinning(...HIDDEN));
    await ok(put(gina, "containers-shop", true));
    await ok(put(gina, "flow-buy", true));
    expect(stored()).toEqual([...HIDDEN, "containers-shop", "flow-buy"].sort());
    await ok(put(gina, "containers-shop", false));
    expect(stored()).toEqual([...HIDDEN, "flow-buy"].sort());
    await ok(gina.post("/api/undo"));
    expect([...(await stateOf(ada)).pinned].sort()).toEqual([...HIDDEN, "containers-shop", "flow-buy"].sort());
  });

  it("so does any other edit of theirs, one that takes a pinned diagram away with it too", async () => {
    const { gina, stored } = await place((ws, sc, decs) => {
      createElement(ws, { kind: "container", id: "depot", name: "Depot", parentId: "shop" });
      createRelationship(ws, { sourceId: "depot", destinationId: "bank", description: "Orders from" });
      updateElement(ws, sc, "depot", { codePaths: ["src/depot"] });
      pinning(...HIDDEN, "components-depot", "code-depot", "connector-depot--bank")(ws, sc, decs);
    });
    await ok(gina.patch("/api/elements/api", { description: "Nicer" }));
    expect(stored()).toHaveLength(HIDDEN.length + 3);
    await ok(gina.delete("/api/elements/depot"));
    expect(stored()).toEqual(HIDDEN);
    await ok(gina.post("/api/undo"));
    expect(stored()).toHaveLength(HIDDEN.length + 3);
  });

  it("their draft keeps them, and its apply", async () => {
    const { gina, stored } = await place(pinning(...HIDDEN));
    const { id } = await ok(gina.post("/api/drafts", { title: "Mine" }));
    await ok(put(gina.at(`draft:${id}`), "containers-shop", true));
    expect((await stateOf(gina.at(`draft:${id}`))).pinned).toEqual(["containers-shop"]);
    await ok(gina.post(`/api/drafts/${id}/apply`, {}));
    expect(stored()).toEqual([...HIDDEN, "containers-shop"].sort());
  });

  it("an undo, or the apply of a draft, that changes a pin they cannot see is refused without a word about it", async () => {
    const { dir, ada, gina, stored } = await place(pinning("components-vault"));
    await ok(put(ada, "components-vault", false));
    const refused = await gina.post("/api/undo");
    expect([refused.status, refused.json()]).toEqual([422, { detail: PARTS_HIDDEN }]);
    const { id } = await ok(ada.post("/api/drafts", { title: "Pins" }));
    await ok(put(ada.at(`draft:${id}`), "flow-unlock", true));
    const [her] = (await stateOf(gina)).drafts;
    const apply = await gina.post(`/api/drafts/${her!.id}/apply`, {});
    expect(apply.status).toBeGreaterThanOrEqual(400);
    saysNothing(apply.text);
    expect(stored()).toBeUndefined();
    expect(new Drafts(new Project(dir)).ids()).toEqual([id]);
  });

  it("the pins of a part that is hidden from now on are hidden too, and are there again when it is shown", async () => {
    const { ada, gina, stored } = await place(pinning("components-web", "code-web", "landscape"));
    expect((await stateOf(gina)).pinned).toEqual(["landscape", "components-web", "code-web"]);
    await ok(ada.patch("/api/elements/web", { tags: { Access: "Secret" } }));
    expect((await stateOf(gina)).pinned).toEqual(["landscape"]);
    await ok(put(gina, "context-shop", true));
    expect(stored()).toEqual(["code-web", "components-web", "context-shop", "landscape"]);
    await ok(ada.patch("/api/elements/web", { tags: { Access: "Open" } }));
    expect((await stateOf(gina)).pinned).toEqual(["landscape", "context-shop", "components-web", "code-web"]);
  });

  describe("what else somebody typed there by hand may name anything: it is not told, and stays", () => {
    const odd = (value: unknown) =>
      place(
        undefined,
        byHand(shop(), (_ws, sc) => (sc.pinned = value)),
      );

    it("beside pins, in the list", async () => {
      const { gina, stored } = await odd([{ why: "the vault" }, "landscape", 7]);
      const state = await gina.get("/api/state");
      expect(state.json().pinned).toEqual(["landscape"]);
      saysNothing(state.text);
      await ok(put(gina, "flow-buy", true));
      await ok(put(gina, "landscape", false));
      expect(stored()).toEqual(["flow-buy", { why: "the vault" }, 7]);
    });

    it("changed in a draft: who sees everything is told that the list changed, and they are told nothing", async () => {
      const { ada, gina, dir } = await odd([{ why: "the vault" }, "landscape"]);
      const { id } = await ok(ada.post("/api/drafts", { title: "Plan" }));
      const file = path.join(new Drafts(new Project(dir)).folder(id), "designperspectives.json");
      fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, "utf-8")), pinned: [{ why: "another vault" }, "flow-buy", "landscape"] }));
      const settings = async (c: Client): Promise<string[]> => (await ok(c.at(`draft:${(await stateOf(c)).drafts[0]!.id}`, "main").get("/api/changes"))).settings.map((s: { name: string }) => s.name);
      expect((await settings(ada)).sort()).toEqual(["Pinned diagram: Buy", "Pinned diagrams"]);
      expect(await settings(gina)).toEqual(["Pinned diagram: Buy"]);
    });

    it("in place of the list: they can pin beside it", async () => {
      const { gina, stored } = await odd({ why: "the vault" });
      const r = await put(gina, "landscape", true);
      expect([r.status, r.text]).toEqual([200, '{"ok":true}']);
      expect(readPins({ pinned: stored() }).keys).toEqual(["landscape"]);
      expect(JSON.stringify(stored())).toContain("the vault");
    });
  });
});

describe("what is kept beside the model", () => {
  it("no file of the project is written by a look at the pins", async () => {
    const { dir, gina } = await place(pinning(...HIDDEN, ...SEEN));
    const file = path.join(dir, "architecture", "designperspectives.json");
    const before = [fs.readFileSync(file, "utf-8"), fs.statSync(file).mtimeMs];
    await stateOf(gina);
    await cardOf(gina);
    expect([fs.readFileSync(file, "utf-8"), fs.statSync(file).mtimeMs]).toEqual(before);
  });

  it("a hidden part that goes takes its pins, and the person is told nothing", async () => {
    const { dir, gina, stored } = await place(pinning("code-payments--keys", "components-vault", "connector-orders--vault", "landscape"));
    const before = await stateOf(gina);
    new Project(dir).edit((ws) => void deleteElement(ws, "vault"));
    expect(stored()).toEqual(["landscape"]);
    expect((await stateOf(gina)).pinned).toEqual(before.pinned);
  });
});

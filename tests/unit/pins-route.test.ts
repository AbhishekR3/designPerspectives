/** PUT /api/diagrams/:key/pin and the pins of the state (Wave 38b, HUB-03): set, again, out, undo and redo, drafts, what is refused and to whom, the order of the state, and how a change of a pin is called in the change list, the previews and `dp diff`. */

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { program } from "../../src/cli.js";
import { Drafts } from "../../src/core/drafts.js";
import { createRelationship, setPinned, updateElement } from "../../src/core/modelEdits.js";
import { presetRoles, saveRoles } from "../../src/core/roles.js";
import { AGENT_NOT_LISTED } from "../../src/server/agentAuth.js";
import { PROJECT_PERMISSIONS, type ProjectPermission, type RoleDef } from "../../src/shared/permissions.js";
import type { AppState, ChangeSet, ObjectChange } from "../../src/shared/types.js";
import { git, initRepo, ownGitWorld } from "./commitFixture.js";
import { filesOf, mainOf, newDraft, place as withAgent, ROLES } from "./agentDraftFixture.js";
import { Client, client, ok, type Res } from "./helpers.js";
import { byHand, shop } from "./visibleFixture.js";

ownGitWorld();

const put = (c: Client, key: string, pinned: unknown): Promise<Res> => c.put(`/api/diagrams/${key}/pin`, { pinned });
const stateOf = (c: Client): Promise<AppState> => ok(c.get("/api/state"));
const pins = async (c: Client): Promise<string[]> => (await stateOf(c)).pinned;
const refusal = (r: Res): [number, string] => [r.status, r.json().detail];

const role = (id: string, permissions: readonly ProjectPermission[]): RoleDef => ({ id, name: `The ${id}`, permissions: [...permissions], defaultLens: "architect", cannotSee: [] });
/** The shop with sign-in on: one person may do everything, one everything but edit main, and one only edits. */
async function place() {
  const { root: dir } = shop();
  const roles = [
    ...presetRoles(),
    role("every", PROJECT_PERMISSIONS),
    role(
      "no-edit",
      PROJECT_PERMISSIONS.filter((p) => p !== "edit"),
    ),
    role("edits", ["open", "edit"]),
  ];
  saveRoles(dir, roles, null);
  const c = client(dir, {
    users: [
      { name: "ada", role: "every" },
      { name: "nora", role: "no-edit" },
      { name: "ed", role: "edits" },
    ],
  });
  return { dir, ada: await c.as("ada"), nora: await c.as("nora"), ed: await c.as("ed") };
}

describe("pinning a diagram", () => {
  it("pins it for everybody, takes it out again, and undo and redo give each step back", async () => {
    const { root } = shop();
    const [c, other] = [client(root), client(root)];
    expect(await pins(c)).toEqual([]);
    expect(await ok(put(c, "containers-shop", true))).toEqual({ ok: true });
    expect(await pins(c)).toEqual(["containers-shop"]);
    expect(await pins(other)).toEqual(["containers-shop"]);
    await ok(put(c, "landscape", true));
    await ok(put(c, "containers-shop", false));
    expect(await pins(c)).toEqual(["landscape"]);
    await ok(c.post("/api/undo"));
    expect(await pins(c)).toEqual(["landscape", "containers-shop"]);
    await ok(c.post("/api/undo"));
    expect(await pins(c)).toEqual(["containers-shop"]);
    await ok(c.post("/api/redo"));
    await ok(c.post("/api/redo"));
    expect(await pins(c)).toEqual(["landscape"]);
  });

  it("the same again is no change: no file is written, no new version, no undo step, and the redo stays", async () => {
    const { root } = shop();
    const c = client(root);
    await ok(put(c, "landscape", true));
    const [before, files] = [await stateOf(c), filesOf(root)];
    await ok(put(c, "landscape", true));
    await ok(put(c, "context-shop", false));
    expect(filesOf(root)).toEqual(files);
    const after = await stateOf(c);
    expect([after.version, after.canUndo, after.canRedo]).toEqual([before.version, true, false]);
    await ok(c.post("/api/undo"));
    expect(await stateOf(c)).toMatchObject({ pinned: [], canUndo: false, canRedo: true });
    await ok(put(c, "landscape", false));
    expect(await stateOf(c)).toMatchObject({ canUndo: false, canRedo: true });
  });

  it("takes every kind of diagram and a flow", async () => {
    const c = client(shop().root);
    const keys = ["landscape", "context-shop", "containers-shop", "components-api", "connector-page--orders", "code-web", "code-payments--keys", "flow-buy", "context-bank", "components-web"];
    for (const key of keys) await ok(put(c, key, true));
    expect([...(await pins(c))].sort()).toEqual([...keys].sort());
  });

  it("a diagram that is not there: 404 with the same words, whatever is wrong with the key, and nothing is written", async () => {
    const { root } = shop();
    const c = client(root);
    const files = filesOf(root);
    // No element, the wrong kind of element, no line, no flow, no diagram at all, and a code diagram of what names no code.
    for (const key of ["containers-nope", "containers-api", "context-customer", "components-shop", "connector-nope", "flow-nope", "nonsense", "code-nope", "code-bank", "pinned"])
      for (const pinned of [true, false]) expect(refusal(await put(c, key, pinned)), key).toEqual([404, `No diagram ${key}`]);
    expect(filesOf(root)).toEqual(files);
    expect((await stateOf(c)).canUndo).toBe(false);
  });

  it("a body that says neither yes nor no: 422, and nothing is written", async () => {
    const { root } = shop();
    const c = client(root);
    const files = filesOf(root);
    for (const body of [{}, { pinned: "true" }, { pinned: 1 }, { pinned: null }, { pinned: ["landscape"] }, { pin: true }]) {
      expect(refusal(await c.put("/api/diagrams/landscape/pin", body)), JSON.stringify(body)).toEqual([422, "pinned must be true or false."]);
    }
    for (const body of [[true], "true", null]) expect((await c.put("/api/diagrams/landscape/pin", body)).status, JSON.stringify(body)).toBe(422);
    expect(filesOf(root)).toEqual(files);
  });

  it("in a draft it is the draft's alone, until the draft is applied", async () => {
    const { root } = shop();
    const c = client(root);
    await ok(put(c, "landscape", true));
    const id = await newDraft(c);
    const draft = c.at(`draft:${id}`);
    const main = mainOf(root);
    await ok(put(draft, "flow-buy", true));
    await ok(put(draft, "landscape", false));
    expect(mainOf(root)).toEqual(main);
    expect([await pins(c), await pins(draft)]).toEqual([["landscape"], ["flow-buy"]]);
    await ok(draft.post("/api/undo"));
    expect(await pins(draft)).toEqual(["landscape", "flow-buy"]);
    await ok(c.post(`/api/drafts/${id}/apply`, {}));
    expect(await pins(c)).toEqual(["landscape", "flow-buy"]);
  });
});

describe("who may pin", () => {
  it("on main it needs `edit`, and nothing else; in a draft the permission for drafts", async () => {
    const { dir, ada, nora, ed } = await place();
    await ok(put(ed, "landscape", true));
    const main = mainOf(dir);
    for (const pinned of [true, false]) {
      const r = await put(nora, "landscape", pinned);
      expect(r.status).toBe(403);
      expect(r.json().detail).toContain("edit");
    }
    expect(mainOf(dir)).toEqual(main);
    const id = await newDraft(ada);
    await ok(put(nora.at(`draft:${id}`), "flow-buy", true));
    expect((await put(ed.at(`draft:${id}`), "context-shop", true)).status).toBe(403);
    expect(await pins(nora.at(`draft:${id}`))).toEqual(["landscape", "flow-buy"]);
    expect(mainOf(dir)).toEqual(main);
  });

  it("a person who is not signed in gets no answer about it", async () => {
    const { dir } = await place();
    expect((await put(client(dir), "landscape", true)).status).toBe(401);
  });

  it("a read-only server and an older version refuse it, for a diagram that is there and one that is not", async () => {
    const { root } = shop();
    initRepo(root);
    git(root, "add", "-A");
    git(root, "commit", "-qm", "All");
    const files = filesOf(root);
    for (const c of [client(root, { readOnly: true }), client(root).at("ref:main")])
      for (const key of ["landscape", "containers-nope"]) for (const pinned of [true, false]) expect((await put(c, key, pinned)).status, key).toBe(403);
    expect(filesOf(root)).toEqual(files);
  });

  it("an older version shows the pins it had, and no page of it changes them", async () => {
    const { root } = shop();
    const c = client(root);
    await ok(put(c, "flow-buy", true));
    initRepo(root);
    git(root, "add", "-A");
    git(root, "commit", "-qm", "Pinned");
    await ok(put(c, "flow-buy", false));
    await ok(put(c, "landscape", true));
    expect([await pins(c), await pins(c.at("ref:main"))]).toEqual([["landscape"], ["flow-buy"]]);
  });

  it("a coding agent does not pin, not in a draft of its own either, and sees nothing changed", async () => {
    // (With no role that has a "Cannot see" list: an agent that only reads is refused for that first.)
    const { dir, person, agent } = withAgent(
      undefined,
      [],
      ROLES.filter((r) => !r.cannotSee.length),
    );
    const id = await newDraft(person);
    const files = filesOf(dir);
    for (const who of [agent(), agent({ as: "writer" }), agent({ reader: true })])
      for (const at of [who, who.at(`draft:${id}`)]) expect(refusal(await put(at, "landscape", true))).toEqual([403, AGENT_NOT_LISTED]);
    expect(filesOf(dir)).toEqual(files);
  });

  it("no operation of a list of changes pins either", async () => {
    const { person } = withAgent();
    for (const op of [
      { op: "pin", id: "landscape" },
      { op: "pin", diagram: "landscape" },
      { op: "change", id: "web", set: { pinned: true } },
    ])
      expect((await person.post("/api/edits", { operations: [op] })).status, JSON.stringify(op)).toBe(422);
  });
});

describe("the pins of the state", () => {
  it("in the order of the list of diagrams, then those that it does not list, then the flows in their order", async () => {
    const c = client(shop().root);
    const keys = ["flow-unlock", "flow-buy", "code-web", "components-web", "connector-payments--bank", "connector-customer--page", "containers-shop", "context-bank", "landscape", "components-api"];
    for (const key of keys) await ok(put(c, key, true));
    const { pinned, diagrams, flows } = await stateOf(c);
    const listed = diagrams.map((d) => d.key);
    const beside = ["connector-customer--page", "connector-payments--bank"];
    expect(beside.filter((key) => listed.includes(key))).toEqual([]);
    expect(pinned).toEqual([...listed.filter((key) => keys.includes(key)), ...beside, ...flows.map((f) => f.key)]);
    expect(pinned).toHaveLength(keys.length);
  });

  it("holds only what this version has, whatever a hand-edited file says", async () => {
    const p = byHand(shop(), (_ws, sc) => (sc.pinned = ["nope", "containers-nope", 7, "landscape", { key: "flow-buy" }, "landscape", "code-bank", "components-shop"]));
    expect(await pins(client(p.root))).toEqual(["landscape"]);
    for (const [odd, want] of [
      ["landscape", ["landscape"]], // one text is a list of one
      ["the landscape", []],
      [{ landscape: true }, []],
      [7, []],
      [null, []],
    ] as const) {
      const q = byHand(shop(), (_ws, sc) => (sc.pinned = odd));
      expect(await pins(client(q.root)), JSON.stringify(odd)).toEqual(want);
    }
  });
});

describe("a line whose one end is gone, as a merge in git can leave it", () => {
  /** The shop with a line from the bank whose other end was taken out of the file. It has no steps and no code, so without a pin the project opens as ever. */
  const withLostLine = (...pinned: string[]) => {
    const p = shop((ws) => void createRelationship(ws, { sourceId: "bank", destinationId: "web", description: "Asks" }));
    return byHand(p, (ws, sc) => {
      ws.model.softwareSystems.find((s: { id: string }) => s.id === "bank").relationships.find((r: { id: string }) => r.id === "bank--web").destinationId = "gone";
      if (pinned.length) sc.pinned = pinned;
    });
  };

  it("the project opens without a pin of it", async () => {
    expect(await pins(client(withLostLine("landscape").root))).toEqual(["landscape"]);
  });

  it("a pin of its diagram does not keep the project from opening, and the other pins are there", async () => {
    const r = await client(withLostLine("connector-bank--web", "landscape").root).get("/api/state");
    expect(r.status, r.text).toBe(200);
    expect(r.json().pinned).toContain("landscape");
  });

  it("the changes of a draft that pins its diagram are listed, that pin among them", async () => {
    const p = withLostLine("landscape");
    const c = client(p.root);
    const id = await newDraft(c);
    const file = path.join(new Drafts(p).folder(id), "designperspectives.json");
    fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, "utf-8")), pinned: ["connector-bank--web", "flow-buy", "landscape"] }));
    for (const compare of ["base", "main"]) {
      const r = await c.at(`draft:${id}`, compare).get("/api/changes");
      expect(r.status, r.text).toBe(200);
      const added = (r.json() as ChangeSet).settings.map((s) => [s.change, s.id, s.name]);
      expect(added).toEqual(
        expect.arrayContaining([
          ["added", "pin:flow-buy", "Pinned diagram: Buy"],
          ["added", "pin:connector-bank--web", expect.stringMatching(/^Pinned diagram: The bank → .*connector detail$/)],
        ]),
      );
    }
  });

  it("pinning its diagram is refused like opening it, or done, and is no failure of the server", async () => {
    const c = client(withLostLine().root);
    expect((await c.get("/api/diagrams/connector-bank--web")).status).toBe(422);
    const r = await put(c, "connector-bank--web", true);
    expect(r.status, r.text).toBeLessThan(500);
  });
});

describe("a change of a pin in words", () => {
  const inWords = (c: ObjectChange) => [c.change, c.name, c.homeKey];
  /** Main with three pins; a draft that takes one out, pins two, and removes a container with a pinned diagram. */
  async function changed() {
    const p = shop((_ws, sc) => ["containers-shop", "components-vault", "landscape"].forEach((key) => setPinned(sc, key, true)));
    const c = client(p.root);
    const id = await newDraft(c);
    const draft = c.at(`draft:${id}`, "base");
    await ok(put(draft, "containers-shop", false));
    await ok(put(draft, "flow-buy", true));
    await ok(put(draft, "code-web", true));
    await ok(draft.delete("/api/elements/vault"));
    return { dir: p.root, c, draft, id };
  }

  it("the change list names the title of the diagram and opens it, and says of one that is gone what it was", async () => {
    const { draft } = await changed();
    const { settings } = (await ok(draft.get("/api/changes"))) as ChangeSet;
    expect(settings.map(inWords).sort()).toEqual([
      ["added", "Pinned diagram: Buy", "flow-buy"],
      ["added", "Pinned diagram: The web — code", "code-web"],
      ["removed", "Pinned diagram: The shop — containers", null],
      ["removed", "Pinned diagram: The vault — components", null],
    ]);
    expect(settings.map((s) => s.name).join()).not.toMatch(/containers-shop|components-vault|flow-buy|code-web/);
    expect(new Set(settings.map((s) => s.kind)).size).toBe(1);
  });

  it("so do the preview of the apply, and what main gives to a draft in the preview of an update", async () => {
    const { c, id } = await changed();
    const names = (set: ChangeSet): string[] => set.settings.map((s) => s.name).sort();
    const want = ["Pinned diagram: Buy", "Pinned diagram: The shop — containers", "Pinned diagram: The vault — components", "Pinned diagram: The web — code"];
    expect(names((await ok(c.get(`/api/drafts/${id}/apply-preview`))).changes)).toEqual(want);
    await ok(put(c, "context-bank", true));
    const update = await ok(c.post(`/api/drafts/${id}/rebase-preview`, {}));
    expect(names(update.changes)).toEqual(want);
    expect(JSON.stringify(update)).not.toMatch(/"(?:label|name|reason)":"[^"]*(?:containers-shop|components-vault|context-bank)/);
  });

  it("`dp diff` prints the title too", async () => {
    const { root } = shop();
    initRepo(root);
    git(root, "add", "-A");
    git(root, "commit", "-qm", "All");
    const c = client(root);
    await ok(put(c, "components-api", true));
    await ok(put(c, "flow-buy", true));
    const said: string[] = [];
    vi.spyOn(console, "log").mockImplementation((...a: unknown[]) => void said.push(a.join(" ")));
    vi.spyOn(process.stdout, "write").mockImplementation((text) => (said.push(String(text)), true));
    try {
      await program().parseAsync(["node", "dp", "diff", "--base", "main", root]);
    } finally {
      vi.restoreAllMocks();
    }
    expect(said.join("\n")).toContain("Pinned diagram: The api — components");
    expect(said.join("\n")).toContain("Pinned diagram: Buy");
    expect(said.join("\n")).not.toMatch(/components-api|flow-buy/);
  });

  it("a file that somebody typed something else into: a pin beside it is one change, and names nothing raw", async () => {
    const p = byHand(shop(), (_ws, sc) => (sc.pinned = [7, "landscape"]));
    p.edit((ws, sc) => updateElement(ws, sc, "web", { description: "Nicer" }));
    const c = client(p.root);
    const id = await newDraft(c);
    const draft = c.at(`draft:${id}`, "base");
    await ok(put(draft, "flow-buy", true));
    expect(((await ok(draft.get("/api/changes"))) as ChangeSet).settings.map(inWords)).toEqual([["added", "Pinned diagram: Buy", "flow-buy"]]);
  });
});

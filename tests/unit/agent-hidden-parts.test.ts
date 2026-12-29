/** What a role cannot see stays out of its sight whatever a coding agent changes in a draft (Wave 36): each list of changes is made by a person first, which shows that the guest really sees the part once the draft is applied, and then by the agent, which is refused. */

import fs from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { parseBatch } from "../../src/core/batch.js";
import { editDraft } from "../../src/core/batchEdit.js";
import { createDecision } from "../../src/core/decisions.js";
import { Drafts } from "../../src/core/drafts.js";
import { createFlow, updateFlow } from "../../src/core/flows.js";
import { createElement, createRelationship, updateElement } from "../../src/core/modelEdits.js";
import { Project } from "../../src/core/project.js";
import { addSticky } from "../../src/core/stickies.js";
import { PARTS_HIDDEN } from "../../src/shared/hidingWords.js";
import { change, element, filesOf, line, newDraft, place, remove, ROLES as SHOP_ROLES, send, versionOf, type Ops } from "./agentDraftFixture.js";
import { ok, tmpDir, type Client } from "./helpers.js";

beforeEach(() => {
  vi.stubEnv("XDG_CONFIG_HOME", tmpDir());
  return () => vi.unstubAllEnvs();
});

const USERS = [
  { name: "ada", role: "every" },
  { name: "gus", role: "guest" },
];
type Change = Parameters<typeof place>[0];

/** The shop with sign-in on: Ada sees everything and has the agent, Gus does not see what has the tag "Access: Secret". Beside the vault there is a box with that tag, of which nothing else in the model speaks but what `more` adds. */
async function world(more: Change = () => {}, roles = SHOP_ROLES) {
  const at = place(
    (ws, sc, decisions) => {
      createElement(ws, { kind: "container", name: "Box", parentId: "shop" });
      createElement(ws, { kind: "component", name: "Pin", parentId: "box" });
      updateElement(ws, sc, "box", { tags: { Access: "Secret" } });
      more(ws, sc, decisions);
    },
    USERS,
    roles,
  );
  for (const [file, text] of Object.entries({ "src/vault/door.ts": "open", "src/vault/api.yaml": "openapi: 3.0.0", "lib/keys/a.ts": "a", "src/box/lid.ts": "lid" })) {
    fs.mkdirSync(path.dirname(path.join(at.dir, file)), { recursive: true });
    fs.writeFileSync(path.join(at.dir, file), text);
  }
  const [ada, gus] = [await at.person.as("ada"), await at.person.as("gus")];
  return { ...at, ada, gus, theirs: at.agent({ user: "ada" }) };
}

const hasFile = async (c: Client, file: string): Promise<boolean> => (await c.get("/api/code/file", { path: file })).status === 200;
const says = (word: string) => async (c: Client) =>
  (await c.get("/api/state")).text.includes(word) || (await c.get("/api/decisions")).text.includes(word) || (await c.get("/api/notes")).text.includes(word);

interface Leak {
  /** What else the shop has. */
  shop?: Change;
  /** What Ada does in the draft first. */
  draft?: Ops;
  /** The lists, one after the other. The agent is refused the last one. */
  lists: Ops[];
  /** Whether somebody sees what must stay hidden. */
  sees: (c: Client) => Promise<boolean>;
  said: string;
}

const shows = (place: number, op: string, what: string): string =>
  `Operation ${place} (${op}) would show ${what} to people whose role cannot see it. Only a person does that, in the app. Leave it out, then send the list again.`;
const tagStays = (name: string): string =>
  `An agent does not take the tag "Access: Secret" off "${name}", or change it: only a person does that, in the app. It decides who can see that part. Leave that tag as it is, then send the list again.`;

const applied = async (c: Client, id: string): Promise<void> => void (await ok(c.post(`/api/drafts/${id}/apply`)));

async function onlyAPerson({ shop, draft = [], lists, sees, said }: Leak): Promise<void> {
  // Made by Ada and applied: Gus sees then what he did not see before.
  const one = await world(shop);
  const id = await newDraft(one.ada);
  if (draft.length) await send(one.ada, id, draft);
  expect(await sees(one.gus), "hidden before").toBe(false);
  for (const list of lists) await send(one.ada, id, list);
  await applied(one.ada, id);
  expect(await sees(one.gus), "seen after the apply").toBe(true);

  // Made by Ada's agent: refused, with nothing changed.
  const two = await world(shop);
  const same = await newDraft(two.ada);
  if (draft.length) await send(two.ada, same, draft);
  for (const list of lists.slice(0, -1)) await send(two.theirs, same, list);
  const before = filesOf(two.dir);
  const r = await two.theirs.at(`draft:${same}`).post("/api/edits", { operations: lists.at(-1), version: await versionOf(two.theirs, same) });
  expect([r.status, r.json().detail]).toEqual([422, said]);
  expect(filesOf(two.dir)).toEqual(before);
  await applied(two.ada, same);
  expect(await sees(two.gus)).toBe(false);
}

describe("an agent does not bring into view", () => {
  it("the code of a hidden part, by taking its code paths away", () =>
    onlyAPerson({ lists: [[change("vault", { codePaths: [] })]], sees: (c) => hasFile(c, "src/vault/door.ts"), said: shows(1, 'change "vault"', 'the code in "src/vault"') }));

  it("the code of a hidden part, by giving its path to an element that everybody sees", () =>
    onlyAPerson({
      lists: [[change("web", { codePaths: ["src/web", "src/vault/door.ts"] })]],
      sees: (c) => hasFile(c, "src/vault/door.ts"),
      said: shows(1, 'change "web"', 'the code in "src/vault/door.ts"'),
    }));

  it("the code of a hidden part, by giving its path to a new element", () =>
    onlyAPerson({
      lists: [[element("component", "Door", "api", { codePaths: ["src/vault/door.ts"] })]],
      sees: (c) => hasFile(c, "src/vault/door.ts"),
      said: shows(1, 'add_element "Door"', 'the code in "src/vault/door.ts"'),
    }));

  it("the code of a hidden part, by giving its path to a line", () =>
    onlyAPerson({
      lists: [[change("payments--bank", { codePaths: ["lib/keys/a.ts"] })]],
      sees: (c) => hasFile(c, "lib/keys/a.ts"),
      said: shows(1, 'change "payments--bank"', 'the code in "lib/keys/a.ts"'),
    }));

  it("the code of a hidden part, by naming its file as a contract", () =>
    onlyAPerson({
      lists: [[change("payments--bank", { contract: [{ kind: "openapi", file: "src/vault/api.yaml" }] })]],
      sees: (c) => hasFile(c, "src/vault/api.yaml"),
      said: shows(1, 'change "payments--bank"', 'the code in "src/vault/api.yaml"'),
    }));

  it("what is inside a hidden part, by adding it again somewhere else", () =>
    onlyAPerson({ lists: [[remove("pin"), element("component", "Pin", "api")]], sees: says('"pin"'), said: shows(2, 'add_element "Pin"', '"Pin"') }));

  it("a decision, by removing the hidden part that it is about", () =>
    onlyAPerson({
      shop: (_ws, _sc, decisions) => createDecision(decisions, { title: "Weld the box", affects: ["box"], status: "accepted", date: "2026-12-01" }),
      lists: [[change("web", { description: "Nicer" }), remove("box")]],
      sees: says("Weld the box"),
      said: shows(2, 'remove "box"', 'the decision "Weld the box"'),
    }));

  it("the code of a hidden part, by removing it", () =>
    onlyAPerson({
      shop: (ws, sc) => updateElement(ws, sc, "box", { codePaths: ["src/box"] }),
      lists: [[remove("box")]],
      sees: (c) => hasFile(c, "src/box/lid.ts"),
      said: shows(1, 'remove "box"', 'the code in "src/box"'),
    }));

  it("a flow, by removing the hidden lines that all its steps are over", () => {
    const shop: Change = (ws) => {
      createRelationship(ws, { sourceId: "orders", destinationId: "box", description: "Puts it in" });
      updateFlow(ws, createFlow(ws, "Empty the box"), { steps: [{ relationshipId: "orders--box", description: "Take it" }] });
    };
    return onlyAPerson({ shop, lists: [[remove("orders--box")]], sees: says("Empty the box"), said: shows(1, 'remove "orders--box"', 'the flow "Empty the box"') });
  });

  it("a sticky note, by removing the hidden part that it is stuck to", () =>
    onlyAPerson({
      shop: (ws) => addSticky(ws, "containers-shop", { text: "The box is full", x: 5, y: 5, on: "box" }),
      lists: [[remove("box")]],
      sees: says("The box is full"),
      said: shows(1, 'remove "box"', 'the sticky note "The box is full"'),
    }));

  it("an element that is in the draft alone, over two lists", () =>
    onlyAPerson({
      draft: [element("container", "Cash", "shop", { tags: { Access: "Secret" } })],
      lists: [[remove("cash")], [element("container", "Cash", "shop")]],
      sees: says('"cash"'),
      said: tagStays("Cash"),
    }));

  it("what is inside a hidden part of the draft alone, over two lists, also when somebody changed the draft in between", async () => {
    const [cash, coin] = [element("container", "Cash", "shop", { tags: { Access: "Secret" }, ref: "$cash" }), element("component", "Coin", "$cash")];
    await onlyAPerson({ draft: [cash, coin], lists: [[remove("coin")], [element("component", "Coin", "api")]], sees: says('"coin"'), said: shows(1, 'add_element "Coin"', '"Coin"') });

    const { ada, theirs } = await world();
    const id = await newDraft(ada);
    await send(ada, id, [cash, coin]);
    await send(theirs, id, [remove("coin")]);
    await send(ada, id, [change("web", { description: "Nicer" })]); // the next list of the agent begins a new run
    await send(theirs, id, [change("web", { technology: ["Go"] })]);
    expect(await said(theirs, id, [element("component", "Coin", "api")])).toBe(shows(1, 'add_element "Coin"', '"Coin"'));
  });

  it("something that is hidden since the draft was started, once it is applied", async () => {
    const { ada, gus, theirs } = await world((ws) => {
      createElement(ws, { kind: "container", name: "Till", parentId: "shop" });
      createElement(ws, { kind: "component", name: "Bell", parentId: "till" });
    });
    const id = await newDraft(ada);
    await ok(ada.patch("/api/elements/till", { tags: { Access: "Secret" } }));
    expect(await says('"bell"')(gus)).toBe(false);
    const list = [remove("bell"), element("component", "Bell", "api")];
    expect(await said(theirs, id, list)).toBe(shows(2, 'add_element "Bell"', '"Bell"'));
    // Also where the two cannot be put together as they are: the draft has things in a container, and lines from it, that is no longer there.
    await ok(ada.delete("/api/elements/web"));
    expect(await said(theirs, id, [...list, element("component", "Menu", "web"), line("web", "bank", "Asks")])).toBe(shows(2, 'add_element "Bell"', '"Bell"'));
    // Its own change of the part is no reason to refuse: an apply asks a person which of the two it is to be.
    await send(theirs, id, [change("till", { description: "Rings" }), change("bell", { description: "Rings too" })]);
  });

  it("the code that a hidden part got since the draft was started, once it is applied", async () => {
    const { ada, gus, theirs } = await world();
    const id = await newDraft(ada);
    await ok(ada.patch("/api/elements/box", { codePaths: ["src/box"] }));
    expect(await hasFile(gus, "src/box/lid.ts")).toBe(false);
    expect(await said(theirs, id, [change("web", { codePaths: ["src/web", "src/box/lid.ts"] })])).toBe(shows(1, 'change "web"', 'the code in "src/box/lid.ts"'));
    await send(ada, id, [change("web", { codePaths: ["src/web", "src/box/lid.ts"] })]);
    await applied(ada, id);
    expect(await hasFile(gus, "src/box/lid.ts")).toBe(true); // it would have been seen
  });
});

/** What an agent is told that sends this list. */
async function said(c: Client, id: string, operations: Ops): Promise<string> {
  const r = await c.at(`draft:${id}`).post("/api/edits", { operations, version: await versionOf(c, id) });
  expect(r.status, r.text).toBe(422);
  return r.json().detail;
}

describe("the check of what comes into view", () => {
  it("names the operation that does it, in a long list", async () => {
    const { ada, theirs } = await world();
    const id = await newDraft(ada);
    const nicer = (n: number): Ops => Array.from({ length: n }, (_, i) => change("web", { description: `Nicer ${i}` }));
    const list = [...nicer(7), change("web", { codePaths: ["src/web", "src/vault"] }), ...nicer(5)];
    expect(await said(theirs, id, list)).toBe(shows(8, 'change "web"', 'the code in "src/vault"'));
    expect(await said(theirs, id, [...nicer(12), change("vault", { codePaths: [] })])).toBe(shows(13, 'change "vault"', 'the code in "src/vault"'));
    expect(await said(theirs, id, [change("vault", { codePaths: [] }), ...nicer(12)])).toBe(shows(1, 'change "vault"', 'the code in "src/vault"'));
  });

  it("holds for a list that waits to be accepted, for each of several, and for a new draft", async () => {
    const other = { ...SHOP_ROLES.at(-1)!, id: "other", name: "The other", cannotSee: ["Money"] };
    const { dir, ada, theirs } = await world((ws, sc) => {
      createElement(ws, { kind: "container", name: "Purse", parentId: "shop" });
      updateElement(ws, sc, "purse", { codePaths: ["src/purse"] });
      ws.model.softwareSystems[0]!.containers!.find((c) => c.id === "purse")!.tags = "Element,Container,Money";
    });
    const list = [change("purse", { codePaths: [] })];
    await send(theirs, await newDraft(ada, "One"), list); // nobody has that list yet
    fs.writeFileSync(path.join(dir, "architecture", "roles.json"), JSON.stringify({ roles: [...SHOP_ROLES, other] }));
    const id = await newDraft(ada, "Two");
    expect(await said(theirs, id, list)).toBe(shows(1, 'change "purse"', 'the code in "src/purse"'));
    expect(await said(theirs, id, [change("vault", { codePaths: [] })])).toBe(shows(1, 'change "vault"', 'the code in "src/vault"'));
    const before = filesOf(dir);
    const r = await theirs.post("/api/drafts", { title: "Three", operations: list });
    expect([r.status, r.json().detail]).toEqual([422, shows(1, 'change "purse"', 'the code in "src/purse"')]);
    expect(filesOf(dir)).toEqual(before);
  });

  it("tells an agent that does not see everything which operation it is, and nothing of who sees what", async () => {
    const other = { ...SHOP_ROLES.at(-1)!, id: "other", name: "The other", cannotSee: ["Access: Open"] };
    const { person, agent } = place(
      (ws, sc) => {
        createElement(ws, { kind: "container", name: "Yard", parentId: "shop" });
        updateElement(ws, sc, "yard", { tags: { Access: "Open" }, codePaths: ["yard"] });
        // Hidden from the guest, and not from the other.
        createElement(ws, { kind: "container", name: "Nook", parentId: "shop" });
        updateElement(ws, sc, "nook", { tags: { Access: "Secret" } });
      },
      [],
      [...SHOP_ROLES, other],
    );
    const id = await newDraft(person);
    const guest = agent({ as: "guest" });
    expect(await said(guest, id, [change("web", { description: "Nicer" }), change("yard", { codePaths: [] })])).toBe(
      'Operation 2 (change "yard") is not for an agent to do: only a person does that, in the app. Leave it out, then send the list again.',
    );
    // An ID that something had which was hidden from this agent is as any other ID that it cannot have, also when that was in the draft alone.
    await send(person, id, [element("container", "Attic", "shop", { tags: { Access: "Secret" } })]);
    await send(agent(), id, [remove("nook"), remove("attic")]);
    const known = (await ok(guest.get("/api/state"))).drafts[0].id;
    for (const name of ["Nook", "Attic"]) expect(await said(guest, known, [element("container", name, "shop")]), name).toBe(PARTS_HIDDEN);
  });

  it("lets everything else be: also what only goes, what stays hidden, and what a person showed in the draft", async () => {
    const { ada, theirs } = await world();
    const id = await newDraft(ada);
    await send(theirs, id, [
      change("vault", { description: "Deeper", codePaths: ["src/vault", "src/deeper"] }),
      change("web", { codePaths: ["src/web", "src/shelf"] }),
      element("component", "Bolt", "vault", { codePaths: ["src/vault/bolt.ts"] }),
      remove("pin"),
      remove("keys--bank"),
    ]);
    await send(theirs, id, [remove("box")]);
    await send(ada, id, [change("vault", { tags: { Access: null }, codePaths: [] })]);
    await send(theirs, id, [change("vault", { description: "For everybody" }), change("web", { codePaths: ["src/vault"] })]);
  });

  it("goes by main as it is now, and by a draft as an edit leaves it that changes nothing", async () => {
    const { dir, ada, folder } = await world((ws) => {
      createElement(ws, { kind: "container", name: "Till", parentId: "shop" });
      createElement(ws, { kind: "component", name: "Bell", parentId: "till" });
    });
    const id = await newDraft(ada);
    const drafts = new Drafts(new Project(dir));
    const byAgent = (list: Ops) => () => editDraft(drafts, id, { operations: parseBatch(list), sight: null, agent: "ann" });
    // A note that somebody wrote into the file on a box that its diagram does not show: the first change of anybody sets it free.
    const file = path.join(folder(id), "workspace.json");
    const ws = JSON.parse(fs.readFileSync(file, "utf-8"));
    ws.views.containerViews[0].properties["dp.stickies"] = JSON.stringify([{ id: "st-1", text: "By hand", x: 1, y: 1, on: "pin" }]);
    fs.writeFileSync(file, JSON.stringify(ws));
    byAgent([change("web", { description: "Nicer" })])();
    // Another program changes main.
    new Project(dir).edit((w, sc) => updateElement(w, sc, "till", { tags: { Access: "Secret" } }));
    expect(byAgent([remove("bell"), element("component", "Bell", "api")])).toThrow(shows(2, 'add_element "Bell"', '"Bell"'));
  });

  it("keeps a tag that a list names where another part hides the element as well", async () => {
    const { ada, theirs } = await world((ws, sc) => updateElement(ws, sc, "pin", { tags: { Access: "Secret" } }));
    const id = await newDraft(ada);
    expect(await said(theirs, id, [change("pin", { tags: { Access: null } })])).toBe(tagStays("Pin"));
  });
});

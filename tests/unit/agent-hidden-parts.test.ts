/** What a role cannot see stays out of its sight whatever a coding agent changes in a draft (Wave 36): each list of changes is made by a person first, which shows that the guest really sees the part once the draft is applied, and then by the agent, which is refused. Also what the preview of an apply says when it would show something, and how large an agent may make a draft. */

import fs from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { findingId, writeAcks } from "../../src/core/ackData.js";
import { parseBatch } from "../../src/core/batch.js";
import { AGENT_DRAFT_BYTES, draftWith, editDraft } from "../../src/core/batchEdit.js";
import { writeMarks } from "../../src/core/contractData.js";
import { createDecision } from "../../src/core/decisions.js";
import { Drafts } from "../../src/core/drafts.js";
import { createFlow, updateFlow } from "../../src/core/flows.js";
import { comesIntoView } from "../../src/core/intoView.js";
import { buildIndex, createElement, createRelationship, updateElement, updateRelationship } from "../../src/core/modelEdits.js";
import { LOCK_FILE, LOCK_FOLDER } from "../../src/core/modelLock.js";
import { Project } from "../../src/core/project.js";
import { addSticky } from "../../src/core/stickies.js";
import { sightOf } from "../../src/core/visibleModel.js";
import { dumpWorkspace, parseWorkspace } from "../../src/core/workspace.js";
import { PARTS_HIDDEN } from "../../src/shared/hidingWords.js";
import type { ApplyPreviewResponse } from "../../src/shared/types.js";
import { presetRoles, saveRoles } from "../../src/core/roles.js";
import { change, element, filesOf, line, newDraft, place, remove, ROLES as SHOP_ROLES, send, versionOf, type Ops } from "./agentDraftFixture.js";
import { ok, tmpDir, type Client } from "./helpers.js";
import { SECRET, shop } from "./visibleFixture.js";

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
  for (const [file, text] of Object.entries({
    "src/vault/door.ts": "open",
    "src/vault/api.yaml": "openapi: 3.0.0",
    "lib/keys/a.ts": "a",
    "src/box/lid.ts": "lid",
    "src/box/api.yaml": "openapi: 3.0.0",
  })) {
    fs.mkdirSync(path.dirname(path.join(at.dir, file)), { recursive: true });
    fs.writeFileSync(path.join(at.dir, file), text);
  }
  const [ada, gus] = [await at.person.as("ada"), await at.person.as("gus")];
  return { ...at, ada, gus, theirs: at.agent({ user: "ada" }) };
}

const hasFile = async (c: Client, file: string): Promise<boolean> => (await c.get("/api/code/file", { path: file })).status === 200;
const says = (word: string) => async (c: Client) =>
  (await c.get("/api/state")).text.includes(word) || (await c.get("/api/decisions")).text.includes(word) || (await c.get("/api/notes")).text.includes(word);

/** Whether the model as Gus sees it holds this, also what no page of the app shows. */
const inModel =
  (word: string) =>
  async (_c: Client, dir: string): Promise<boolean> => {
    const main = new Project(dir);
    const { workspace, decisions } = sightOf(main, SECRET).see(main);
    return JSON.stringify([workspace, decisions]).includes(word);
  };

interface Leak {
  /** What else the shop has. */
  shop?: Change;
  /** What Ada does in the draft first. */
  draft?: Ops;
  /** What she does in the main model after that. */
  main?: (ada: Client) => Promise<unknown>;
  /** The lists, one after the other. The agent is refused the last one. */
  lists: Ops[];
  /** Whether somebody sees what must stay hidden. */
  sees: (c: Client, dir: string) => Promise<boolean>;
  said: string;
}

const shows = (place: number, op: string, what: string): string =>
  `Operation ${place} (${op}) would show ${what} to people whose role cannot see it. Only a person does that, in the app. Leave it out, then send the list again.`;
const tagStays = (name: string): string =>
  `An agent does not take the tag "Access: Secret" off "${name}", or change it: only a person does that, in the app. It decides who can see that part. Leave that tag as it is, then send the list again.`;

const MISFIT =
  "The main model changed so much since this draft was started that the two do not fit together, so nothing was changed. A person updates the draft from main first, in the app. Then read it again, and send what still fits.";

const applied = async (c: Client, id: string): Promise<void> => void (await ok(c.post(`/api/drafts/${id}/apply`)));

async function onlyAPerson({ shop, draft = [], main, lists, sees, said }: Leak): Promise<void> {
  // Made by Ada and applied: Gus sees then what he did not see before.
  const one = await world(shop);
  const id = await newDraft(one.ada);
  if (draft.length) await send(one.ada, id, draft);
  await main?.(one.ada);
  expect(await sees(one.gus, one.dir), "hidden before").toBe(false);
  for (const list of lists) await send(one.ada, id, list);
  await applied(one.ada, id);
  expect(await sees(one.gus, one.dir), "seen after the apply").toBe(true);

  // Made by Ada's agent: refused, with nothing changed.
  const two = await world(shop);
  const same = await newDraft(two.ada);
  if (draft.length) await send(two.ada, same, draft);
  await main?.(two.ada);
  for (const list of lists.slice(0, -1)) await send(two.theirs, same, list);
  const before = filesOf(two.dir);
  const r = await two.theirs.at(`draft:${same}`).post("/api/edits", { operations: lists.at(-1), version: await versionOf(two.theirs, same) });
  expect([r.status, r.json().detail]).toEqual([422, said]);
  expect(filesOf(two.dir)).toEqual(before);
  await applied(two.ada, same);
  expect(await sees(two.gus, two.dir)).toBe(false);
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

/** Two containers and a line that everybody sees hold a file of the hidden box as well, so everybody can read it. */
const heldTwice: Change = (ws, sc) => {
  updateElement(ws, sc, "box", { codePaths: ["src/box/api.yaml"] });
  createElement(ws, { kind: "container", name: "Till", parentId: "shop" });
};
const BOXED = "src/box/api.yaml";

describe("an agent does not bring into view what a person closed in the main model since the draft was started", () => {
  const tillHas: Change = (ws, sc, decisions) => {
    heldTwice(ws, sc, decisions);
    updateElement(ws, sc, "till", { codePaths: [BOXED] });
  };
  const lineHas =
    (patch: Record<string, unknown>): Change =>
    (ws, sc, decisions) => {
      heldTwice(ws, sc, decisions);
      updateRelationship(ws, "orders--payments", patch);
    };
  const contract = [{ kind: "openapi", file: BOXED }];
  it.each<[string, Change, (ada: Client) => Promise<unknown>]>([
    ["the code path of an element", tillHas, (ada) => ok(ada.patch("/api/elements/till", { codePaths: [] }))],
    ["an element with it", tillHas, (ada) => ok(ada.delete("/api/elements/till"))],
    ["the code path of a line", lineHas({ codePaths: [BOXED] }), (ada) => ok(ada.patch("/api/relationships/orders--payments", { codePaths: [] }))],
    ["a line with it", lineHas({ codePaths: [BOXED] }), (ada) => ok(ada.delete("/api/relationships/orders--payments"))],
    ["a contract", lineHas({ contract }), (ada) => ok(ada.patch("/api/relationships/orders--payments", { contract: [] }))],
  ])("by taking away %s that everybody saw", async (_what, shop, main) => {
    const leak = { shop, main, sees: (c: Client) => hasFile(c, BOXED) };
    await onlyAPerson({ ...leak, lists: [[change("box", { codePaths: [] })]], said: shows(1, 'change "box"', `the code in "${BOXED}"`) });
    await onlyAPerson({ ...leak, lists: [[change("web", { description: "Nicer" }), remove("box")]], said: shows(2, 'remove "box"', `the code in "${BOXED}"`) });
  });

  it("also when only the main model and the draft together close it", async () => {
    const { ada, gus, theirs } = await world((ws, sc, decisions) => {
      tillHas(ws, sc, decisions);
      updateElement(ws, sc, "web", { codePaths: [BOXED] });
    });
    const id = await newDraft(ada);
    await send(ada, id, [change("web", { codePaths: [] })]);
    await ok(ada.patch("/api/elements/till", { codePaths: [] }));
    expect(await said(theirs, id, [change("box", { codePaths: [] })])).toBe(shows(1, 'change "box"', `the code in "${BOXED}"`));
    await applied(ada, id);
    expect(await hasFile(gus, BOXED)).toBe(false);
  });

  it("nor changes a draft that does not fit the main model any more, where nobody can say what it would show", async () => {
    const { ada, theirs, dir } = await world((ws) => {
      createElement(ws, { kind: "container", name: "Till", parentId: "shop" });
      createElement(ws, { kind: "component", name: "Bell", parentId: "till" });
    });
    const id = await newDraft(ada);
    await ok(ada.patch("/api/elements/till", { tags: { Access: "Secret" } }));
    // The container is a system now, and holds no component.
    await ok(ada.delete("/api/elements/web"));
    await ok(ada.post("/api/elements", { kind: "softwareSystem", name: "Web", id: "web" }));
    await send(theirs, id, [change("bank", { description: "Nicer" })]);
    const before = filesOf(dir);
    const menu = element("component", "Menu", "web");
    expect(await said(theirs, id, [remove("bell"), element("component", "Bell", "api"), menu])).toBe(MISFIT);
    expect(await said(theirs, id, [menu])).toBe(MISFIT);
    expect(filesOf(dir)).toEqual(before);
    // Neither when it is a person who made it so.
    await send(ada, id, [menu]);
    expect(await said(theirs, id, [remove("bell"), element("component", "Bell", "api")])).toBe(MISFIT);
  });
});

describe("an agent does not bring into view, by removing the hidden part that it names,", () => {
  const box = "box";
  const HASH = "a".repeat(64);

  it("an acknowledgement about a file of that part", () =>
    onlyAPerson({
      shop: (ws) => {
        const part = ws.model.softwareSystems[0]!.containers!.find((c) => c.id === box)!;
        part.properties = { ...part.properties, "dp.attachments": JSON.stringify([{ hash: HASH, name: "plan.png", type: "png", size: 3, by: "Ada", at: "2026-12-26" }]) };
        writeAcks(ws, [{ finding: findingId("attachment/missing", { type: "project" }, [HASH]), reason: "Lost in the move", by: "Ada", date: "2026-12-26" }]);
      },
      lists: [[remove(box)]],
      sees: async (c) => (await c.get("/api/findings")).text.includes("Lost in the move"),
      said: shows(1, 'remove "box"', "an acknowledgement of a finding"),
    }));

  it("what a newer dp wrote about something else", () =>
    onlyAPerson({
      shop: (ws) => {
        const web = ws.model.softwareSystems[0]!.containers!.find((c) => c.id === "web")!;
        web.properties = { ...web.properties, "dp.next": JSON.stringify({ after: box, why: "Of a newer dp" }) };
      },
      lists: [[change("web", { description: "Nicer" }), remove(box)]],
      sees: inModel("Of a newer dp"),
      said: shows(2, 'remove "box"', 'something of "The web"'),
    }));

  it("a line that a person wrote at the top of a decision", () =>
    onlyAPerson({
      shop: (_ws, _sc, decisions) => void (decisions.find((d) => d.title === "Order first")!.extraMeta = [["asked-by", box]]),
      lists: [[remove(box)]],
      sees: inModel("asked-by"),
      said: shows(1, 'remove "box"', 'something of the decision "Order first"'),
    }));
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

  it("does not take for hidden what no role is about: the check of a contract that the line had once, and the numbers of a flow's steps", async () => {
    const { ada, theirs } = await world((ws) => {
      writeMarks(buildIndex(ws).rel("customer--page"), [{ kind: "openapi", file: "src/web/api.yaml", hash: "1:aa", by: "Ada", date: "2026-12-01" }]);
      const steps = ["orders--vault", "page--orders", "payments--bank", "page--orders"].map((relationshipId) => ({ relationshipId, description: "Go", example: relationshipId }));
      updateFlow(ws, createFlow(ws, "There and back"), { steps });
    });
    const id = await newDraft(ada);
    await send(theirs, id, [change("customer--page", { contract: [{ kind: "openapi", file: "src/web/api.yaml" }] })]);
    await send(theirs, id, [remove("payments--bank")]);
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

  it("lets go of the project before it looks for the operation, and goes by the versions of then whatever becomes of them", async () => {
    const { dir, ada, folder } = await world();
    const id = await newDraft(ada);
    const drafts = new Drafts(new Project(dir));
    const operations = parseBatch([
      ...Array.from({ length: 20 }, (_, i) => change("web", { description: `Nicer ${i}` })),
      change("vault", { codePaths: [] }),
      change("bank", { description: "Older" }),
    ]);
    const start = filesOf(dir);
    const looks: { locked: boolean; files: Record<string, string> }[] = [];
    let meanwhile = (): void => {};
    vi.spyOn(performance, "now").mockImplementation(() => {
      const from = new Error().stack?.split("\n").find((l) => l.includes("/src/core/")) ?? "";
      if (from.includes("batchEdit.ts")) {
        looks.push({ locked: fs.existsSync(path.join(dir, LOCK_FOLDER, LOCK_FILE)), files: filesOf(dir) });
        if (looks.length === 1) meanwhile();
      }
      return 0;
    });
    const ask = { operations, sight: null, agent: "ann" };
    const why = shows(21, 'change "vault"', 'the code in "src/vault"');
    try {
      // A new draft is gone again by then.
      expect(() => draftWith(drafts, { title: "New", description: "", author: null }, ask)).toThrow(why);
      expect(looks.length).toBeGreaterThan(3);
      for (const { locked, files } of looks) expect([locked, files]).toEqual([false, start]);
      looks.length = 0;
      // And somebody can discard the one that was there, and change main.
      meanwhile = () => {
        fs.rmSync(folder(id), { recursive: true });
        new Project(dir).edit((ws, sc) => updateElement(ws, sc, "vault", { codePaths: [] }));
      };
      expect(() => editDraft(drafts, id, ask)).toThrow(why);
      expect(looks.length).toBeGreaterThan(3);
      expect(looks.some((l) => l.locked)).toBe(false);
    } finally {
      vi.restoreAllMocks();
    }
  });

  it("keeps a tag that a list names where another part hides the element as well", async () => {
    const { ada, theirs } = await world((ws, sc) => updateElement(ws, sc, "pin", { tags: { Access: "Secret" } }));
    const id = await newDraft(ada);
    expect(await said(theirs, id, [change("pin", { tags: { Access: null } })])).toBe(tagStays("Pin"));
  });
});

describe("the preview of an apply", () => {
  /** What a person is told who is about to apply it. */
  const told = async (c: Client, id: string): Promise<string | undefined> => {
    const preview: ApplyPreviewResponse = await ok(c.get(`/api/drafts/${id}/apply-preview`));
    expect(preview.conflicts).toEqual([]);
    return preview.shows;
  };
  const tillHas: Change = (ws, sc, decisions) => {
    heldTwice(ws, sc, decisions);
    updateElement(ws, sc, "till", { codePaths: [BOXED] });
  };

  it("says what an agent's change shows since a person closed it in the main model, and does not refuse it", async () => {
    const { ada, gus, theirs } = await world(tillHas);
    const [byAgent, byAda] = [await newDraft(ada, "One"), await newDraft(ada, "Two")];
    await send(theirs, byAgent, [change("box", { codePaths: [] })]);
    await send(ada, byAda, [change("box", { codePaths: [] })]);
    expect(await told(ada, byAgent)).toBeUndefined(); // everybody can read that file now
    await ok(ada.patch("/api/elements/till", { codePaths: [] }));
    expect(await hasFile(gus, BOXED)).toBe(false);
    expect(await told(ada, byAgent)).toBe(`Applying this draft shows the code in "${BOXED}" to people whose role cannot see it now.`);
    expect(await told(ada, byAda)).toBeUndefined(); // what a person decided is theirs
    await applied(ada, byAgent);
    expect(await hasFile(gus, BOXED)).toBe(true);
  });

  it("says what somebody put on a role's list since an agent took its tag off, and to who sees only a part that there is something", async () => {
    const at = await world((_ws, _sc, decisions) => createDecision(decisions, { title: "Ship at night", affects: ["api"], status: "accepted", date: "2026-12-01" }));
    const id = await newDraft(at.ada);
    await send(at.theirs, id, [change("api", { tags: { Access: null } })]);
    expect(await told(at.ada, id)).toBeUndefined();
    expect(await says("Ship at night")(at.gus)).toBe(true);
    // Another role than that of Gus gets it on its list, so he sees the api and applies the draft himself.
    saveRoles(at.dir, [...SHOP_ROLES, { ...SHOP_ROLES.at(-1)!, id: "other", name: "The other", cannotSee: ["Access: Open"] }], null);
    // (Which they are is below; a decision came with this test, and there is no note.)
    expect(await told(at.ada, id)).toBe('Applying this draft shows "The api" and 18 more things to people whose role cannot see them now.');
    const known = (await ok(at.gus.get("/api/state"))).drafts[0].id;
    expect(await told(at.gus, known)).toBe("Applying this draft shows something to people whose role cannot see it now. Ask someone who can see the whole project to look at it first.");
  });

  it("counts each thing that comes into view once, and nothing of where it stands and how it looks", () => {
    const hide = { ...SECRET, cannotSee: ["Access: Open"] };
    const main = shop((ws, sc) => {
      addSticky(ws, "containers-shop", { text: "Slow", x: 5, y: 5, on: "api" });
      sc.styles.api = { fill: "#112233" };
    });
    const { workspace, sidecar, decisions } = main;
    main.edit((ws, sc) => updateElement(ws, sc, "api", { tags: { Access: null } }));
    expect(comesIntoView([hide, { ...hide, role: "another" }], { workspace, sidecar, decisions }, main)).toEqual([
      '"The api"',
      '"The orders"',
      '"The payments"',
      'the line from "The page" to "The orders"',
      'the line from "The orders" to "The vault"',
      'the line from "The orders" to "The payments"',
      'the line from "The payments" to "The keys"',
      'the line from "The payments" to "The bank"',
      'the sticky note "Slow"',
      'the diagram "components-api"',
      'the flow "Unlock"',
      'the decision "Use an API"',
      'the decision "Order first"',
      'the code in "src"',
      'the code in "src/orders"',
      'the code in "src/sign.ts"',
      // What was left out of them: the part that the flow is about, and the numbers of the two decisions above.
      'something of the flow "Buy"',
      'something of the decision "Lock the vault"',
      'something of the decision "Lose the keys"',
    ]);
    expect(comesIntoView([hide], main, { workspace, sidecar, decisions })).toEqual([]);
  });

  it("asks nothing where no role has a list", async () => {
    const { ada, theirs } = await world(tillHas, [...presetRoles(), ...SHOP_ROLES.filter((r) => r.id === "every" || r.id === "guest").map((r) => ({ ...r, cannotSee: [] }))]);
    const id = await newDraft(ada);
    await send(theirs, id, [change("box", { tags: { Access: null }, codePaths: [] })]);
    expect(await told(ada, id)).toBeUndefined();
  });
});

describe("a draft of an agent", () => {
  const TOO_LARGE =
    "This draft would grow larger than dp lets an agent make it, so nothing was changed. Ask the person to look through it and apply or discard it in the app, then go on in a new draft.";
  /** Give a draft, or main, a description of so many bytes. */
  const fill = (dir: string, id: string, bytes: number): void => {
    const file = path.join(dir, "architecture", ...(id ? ["drafts", id] : []), "workspace.json");
    const ws = parseWorkspace(fs.readFileSync(file, "utf-8"));
    ws.model.softwareSystems[0]!.description = "x".repeat(bytes);
    fs.writeFileSync(file, dumpWorkspace(ws));
  };
  const more = [element("container", "More", "shop")];

  it("grows only so far, and further where the main model is large", { timeout: 60_000 }, async () => {
    const { dir, ada } = await world();
    const id = await newDraft(ada);
    const drafts = new Drafts(new Project(dir));
    const by = (agent: string | null, list: Ops, draft = id) => editDraft(drafts, draft, { operations: parseBatch(list), sight: null, agent });
    fill(dir, id, AGENT_DRAFT_BYTES);
    const before = filesOf(dir);
    expect(() => by("ann", more)).toThrow(TOO_LARGE);
    expect(filesOf(dir)).toEqual(before);
    expect(by("ann", [remove("pin")]).removed).toEqual(["pin"]); // it can make it smaller
    expect(by(null, more).added).toHaveLength(1);

    fill(dir, "", AGENT_DRAFT_BYTES / 2);
    drafts.main.reloadIfChanged();
    const large = drafts.create("Large");
    fill(dir, large, AGENT_DRAFT_BYTES * 1.4);
    expect(by("ann", more, large).added).toHaveLength(1);
    fill(dir, large, AGENT_DRAFT_BYTES * 1.6);
    expect(() => by("ann", [element("container", "Another", "shop")], large)).toThrow(TOO_LARGE);
  });
});

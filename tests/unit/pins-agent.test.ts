/** Pins and what a coding agent changed in a draft (Wave 38b, Wave 36, HUB-03): Take out brings a pin back with its diagram and takes it out with what the agent added, Put back too, for every kind of diagram, whatever people did since. */

import { beforeEach, describe, expect, it, vi } from "vitest";
import { agentChanges, putBack, takeOut } from "../../src/core/agentChanges.js";
import { parseBatch } from "../../src/core/batch.js";
import { editDraft } from "../../src/core/batchEdit.js";
import { readPins } from "../../src/core/designPerspectivesFile.js";
import { keyIsValid } from "../../src/core/diagrams.js";
import { Drafts, versionOf } from "../../src/core/drafts.js";
import { createFlow, deleteFlow } from "../../src/core/flows.js";
import { buildIndex, deleteElement, setPinned, updateElement } from "../../src/core/modelEdits.js";
import { pinnedDiagrams } from "../../src/core/pins.js";
import { Project, type EditFn } from "../../src/core/project.js";
import { change, element, line, remove, type Ops } from "./agentDraftFixture.js";
import { tmpDir } from "./helpers.js";
import { shop } from "./visibleFixture.js";

beforeEach(() => {
  vi.stubEnv("XDG_CONFIG_HOME", tmpDir());
  return () => vi.unstubAllEnvs();
});

const pin =
  (...keys: string[]): EditFn<unknown> =>
  (_ws, sc) =>
    keys.forEach((key) => setPinned(sc, key, true));
const unpin =
  (...keys: string[]): EditFn<unknown> =>
  (_ws, sc) =>
    keys.forEach((key) => setPinned(sc, key, false));

/** The shop with these diagrams pinned in a draft, and what an agent and a person do there. */
function place(pinned: string[], first?: EditFn<unknown>) {
  const main = shop();
  const drafts = new Drafts(main);
  const id = drafts.create("Plan", "", "Ann");
  if (first) drafts.get(id).edit(first);
  if (pinned.length) drafts.get(id).edit(pin(...pinned));
  const now = (): Project => drafts.get(id);
  const run = (): number => agentChanges(drafts, id).run!;
  return {
    main,
    drafts,
    id,
    now,
    agent: (...list: Ops) => editDraft(drafts, id, { operations: parseBatch(list), sight: null, agent: "ann" }),
    person: (fn: EditFn<unknown>) => void now().edit(fn),
    keys: () => agentChanges(drafts, id).rows.map((r) => r.key),
    look: (key: string) => agentChanges(drafts, id, { take: key }),
    take: (...keys: string[]) => takeOut(drafts, id, { run: run(), keys, version: versionOf(now()) }),
    back: () => putBack(drafts, id, { run: run(), version: versionOf(now()) }),
    /** The pins as the draft's files have them. Each is of a diagram that is there. */
    pins: (): string[] => {
      const p = new Project(main.root, null, now().dir);
      const idx = buildIndex(p.workspace);
      const { keys } = readPins(p.sidecar);
      for (const key of keys) expect(keyIsValid(p.workspace, idx, key), key).toBe(true);
      expect(readPins(now().sidecar).keys).toEqual(keys);
      return keys;
    },
  };
}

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

describe("an agent removes something with pinned diagrams", () => {
  /** What it removes, the pins that go with it, and what a person takes out of the agent's changes to get each of them back. */
  const cases: [string, Ops, string[], string[]][] = [
    ["a container with a code diagram", [remove("web")], ["code-web", "connector-page--orders"], ["el:web", "el:page", "rel:page--orders"]],
    ["a component with a code diagram and a line with stages", [remove("orders")], ["code-orders", "connector-page--orders"], ["el:orders", "rel:page--orders"]],
    ["an outside system", [remove("bank")], ["context-bank"], ["el:bank"]],
    ["a line with a code diagram", [remove("payments--keys")], ["code-payments--keys"], ["rel:payments--keys"]],
    ["a line with a connector diagram", [remove("page--orders")], ["connector-page--orders"], ["rel:page--orders"]],
    ["a container, with what is in it and the lines to it", [remove("vault")], ["code-payments--keys", "components-vault"], ["el:vault", "el:keys", "rel:payments--keys"]],
  ];

  it.each(cases)("%s: the pins go, and come back with Take out, with its undo and with Put back", (_what, does, gone, rows) => {
    const p = place(ALL);
    p.agent(...does);
    expect(p.pins()).toEqual(without(...gone));
    expect(p.keys()).toEqual(expect.arrayContaining(rows));

    p.take(...rows);
    expect(p.pins()).toEqual(ALL);
    p.now().undo();
    expect(p.pins()).toEqual(without(...gone));
    p.now().redo();
    expect(p.pins()).toEqual(ALL);
    p.now().undo();

    p.back();
    expect(p.pins()).toEqual(ALL);
    p.now().undo();
    expect(p.pins()).toEqual(without(...gone));
  });

  it("the code diagram of a line comes back with the line, not already with the element at its end", () => {
    const p = place(["code-payments--keys", "components-vault"]);
    p.agent(remove("vault"));
    p.take("el:vault");
    expect(p.pins()).toEqual(expect.arrayContaining(["components-vault"]));
    const lineIsBack = "payments--keys" in Object.fromEntries([...buildIndex(p.now().workspace).relationships.keys()].map((id) => [id, true]));
    expect(p.pins().includes("code-payments--keys")).toBe(lineIsBack);
    if (!lineIsBack) p.take("rel:payments--keys");
    expect(p.pins()).toEqual(["code-payments--keys", "components-vault"]);
  });

  it("the pin that went is a row of its own, by its title; taken out alone it brings back what it needs, and no more", () => {
    const p = place(["code-web", "code-payments--keys", "landscape"]);
    p.agent(remove("web"), remove("payments--keys"), remove("bank"));
    const { rows, changes } = agentChanges(p.drafts, p.id);
    expect(rows.filter((r) => r.key.startsWith("pin:")).map((r) => [r.key, r.state])).toEqual([
      ["pin:code-payments--keys", "there"],
      ["pin:code-web", "there"],
    ]);
    expect(changes!.settings.map((s) => [s.change, s.name])).toEqual(expect.arrayContaining([["removed", "Pinned diagram: The web — code"]]));

    p.take("pin:code-web");
    expect(p.pins()).toEqual(["code-web", "landscape"]);
    p.take("pin:code-payments--keys");
    expect(p.pins()).toEqual(["code-payments--keys", "code-web", "landscape"]);
    const idx = buildIndex(p.now().workspace);
    expect([idx.elements.has("web"), idx.relationships.has("payments--keys"), idx.elements.has("bank")]).toEqual([true, true, false]);
  });

  it("the look before a Take out changes nothing", () => {
    const p = place(ALL);
    p.agent(remove("web"));
    p.look("el:web");
    expect(p.pins()).toEqual(without("code-web", "connector-page--orders"));
  });

  it("the pins that people set and took out since stay as they are", () => {
    const p = place(["code-web", "landscape", "context-bank"]);
    p.agent(remove("web"));
    p.person(pin("components-api", "flow-buy"));
    p.person(unpin("landscape"));
    p.take("el:web");
    expect(p.pins()).toEqual(["code-web", "components-api", "context-bank", "flow-buy"]);
  });

  it("Put back gives the pins from before the agent's run, and its undo the ones people set since", () => {
    const p = place(["code-web", "landscape"]);
    p.agent(remove("web"));
    p.person(pin("components-api"));
    p.person(unpin("landscape"));
    p.back();
    expect(p.pins()).toEqual(["code-web", "landscape"]);
    p.now().undo();
    expect(p.pins()).toEqual(["components-api"]);
  });

  it("a diagram that nobody had pinned does not come back pinned", () => {
    const p = place(["landscape"]);
    p.agent(remove("web"), remove("vault"));
    p.take("el:web", "el:vault");
    expect(p.pins()).toEqual(["landscape"]);
  });
});

describe("an agent adds or changes something", () => {
  it("a pin that a person set on what it added goes with it, and comes back with the undo", () => {
    const p = place(["landscape"]);
    p.agent(element("container", "Ledger", "shop", { ref: "$l", codePaths: ["src/ledger"] }), line("payments", "$l", "Books in"));
    p.person(pin("components-ledger", "code-ledger", "context-shop"));
    p.take("el:ledger");
    expect(p.pins()).toEqual(["context-shop", "landscape"]);
    p.now().undo();
    expect(p.pins()).toEqual(["code-ledger", "components-ledger", "context-shop", "landscape"]);
  });

  it("another description of a pinned element taken out leaves every pin, one taken out by a person since too", () => {
    const p = place(ALL);
    p.agent(change("web", { description: "Nicer" }));
    p.person(unpin("code-web"));
    p.take("el:web");
    expect(p.pins()).toEqual(without("code-web"));
  });

  it("code paths taken off and put on again: the pin of the code diagram stays in the file and is listed again", () => {
    const p = place(["code-web", "landscape"]);
    p.agent(change("web", { codePaths: [] }));
    const listed = (): string[] => pinnedDiagrams(p.now().workspace, p.now().sidecar).map((d) => d.key);
    expect(listed()).toEqual(["landscape"]);
    expect(p.pins()).toEqual(["code-web", "landscape"]);
    p.take("el:web");
    expect(listed()).toEqual(["landscape", "code-web"]);
  });
});

describe("a flow of a file from elsewhere, with a key that reads like the one of another diagram", () => {
  /** Its key is its own: Structurizr lets a dynamic view have any. */
  const named =
    (key: string): EditFn<unknown> =>
    (ws) => {
      createFlow(ws, "Review", "");
      const flow = ws.views.dynamicViews!.find((v) => v.title === "Review" || String(v.key).includes("review"))!;
      flow.key = key;
    };

  it.each(["code-review", "context-review", "connector-review", "landscape-review"])("%s: is pinned, goes with the flow and comes back with it", (key) => {
    const p = place([], named(key));
    p.person(pin(key, "landscape"));
    expect(p.pins()).toEqual([key, "landscape"].sort());
    expect(pinnedDiagrams(p.now().workspace, p.now().sidecar).map((d) => d.title)).toContain("Review");
    p.person((ws) => void deleteFlow(ws, key));
    expect(p.pins()).toEqual(["landscape"]);
    p.now().undo();
    expect(p.pins()).toEqual([key, "landscape"].sort());
  });
});

describe("a draft where an agent worked", () => {
  it("is applied with the pins that a Take out brought back", () => {
    const p = place([]);
    p.main.edit(pin("code-web", "components-vault", "landscape"));
    const id = p.drafts.create("Second", "", "Ann");
    editDraft(p.drafts, id, { operations: parseBatch([remove("web"), remove("vault")]), sight: null, agent: "ann" });
    const run = agentChanges(p.drafts, id).run!;
    takeOut(p.drafts, id, { run, keys: ["el:web"], version: versionOf(p.drafts.get(id)) });
    p.drafts.apply(id);
    expect(readPins(p.main.sidecar).keys).toEqual(["code-web", "landscape"]);
    p.main.undo();
    expect(readPins(p.main.sidecar).keys).toEqual(["code-web", "components-vault", "landscape"]);
  });

  it("the agent's changes name no pin of a person's as its own", () => {
    const p = place(["landscape"]);
    p.agent(change("web", { description: "Nicer" }));
    p.person(pin("code-web"));
    p.person((ws, sc) => updateElement(ws, sc, "api", { description: "By a person" }));
    const { changes } = agentChanges(p.drafts, p.id);
    expect(JSON.stringify(changes)).not.toMatch(/pin/i);
    p.person((ws) => void deleteElement(ws, "bank"));
    expect(p.keys()).toEqual(["el:web"]);
  });
});

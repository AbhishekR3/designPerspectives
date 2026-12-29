/** A project with a part that a role cannot see beside one that never had it (Wave 36, SEC-04): the agent and the person with that role get the same bytes from both, whatever they ask by, and a change that meets the hidden part gets one sentence that names nothing. */

import fs from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AgentIdentity } from "../../src/core/mcpAccept.js";
import { createDecision } from "../../src/core/decisions.js";
import { Drafts } from "../../src/core/drafts.js";
import { createFlow, updateFlow } from "../../src/core/flows.js";
import { createElement, createRelationship, updateElement, updateRelationship } from "../../src/core/modelEdits.js";
import { initProject, Project } from "../../src/core/project.js";
import { presetRoles, saveRoles } from "../../src/core/roles.js";
import { addSticky } from "../../src/core/stickies.js";
import * as texts from "../../src/mcp/texts.js";
import { reasonText } from "../../src/mcp/answers.js";
import { HIDDEN_DRAFT, PARTS_HIDDEN } from "../../src/shared/hidingWords.js";
import { change, element, filesOf, line, remove, type Ops } from "./agentDraftFixture.js";
import { Client, tmpDir, writeTestUsers } from "./helpers.js";
import { allow, connect, deskOf, GUEST, type ToolAnswer } from "./mcpFixture.js";

const servers: { close: () => Promise<void> }[] = [];
beforeEach(() => {
  vi.stubEnv("XDG_CONFIG_HOME", tmpDir());
  return async () => {
    vi.unstubAllEnvs();
    for (const s of servers.splice(0)) await s.close();
  };
});

/** How the hidden part stands in the model: with lines to what the role sees and inside a system of it, or all by itself. */
type Vault = "connected" | "by itself";
const SECRET = { tags: { Access: "Secret" } };

/** A shop, and with `vault` a vault in it that a guest cannot see, with something of everything that dp can say of a part (but a comment: those stay for everybody, REC-01). The user "Gail" is a guest. */
function shopWith(vault: Vault | null, signIn: boolean): string {
  const root = tmpDir();
  const code = (file: string, text: string): void => {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), text);
  };
  code("src/orders/order.ts", 'import { sign } from "../pay/sign.js";\nexport const order = () => sign("order");\n');
  code("src/pay/sign.ts", "export const sign = (x: string) => x;\n");
  if (vault) {
    code("src/vault/keys.ts", 'export const unlockGold = () => "gold";\n');
    code("src/vault/api.yaml", "openapi: 3.0.0\npaths:\n  /gold:\n    get: {}\n");
  }
  initProject(root, { name: "Shop" });
  const p = new Project(root);
  p.edit((ws, sc, decisions) => {
    sc.tagGroups.push({ name: "Access", values: ["Open", "Secret"].map((name) => ({ name, color: "#aabbcc" })) });
    const el = (kind: string, id: string, parentId?: string, more: object = {}): void => {
      createElement(ws, { kind, id, name: `The ${id}`, parentId });
      updateElement(ws, sc, id, { ...more });
    };
    const uses = (from: string, to: string, more: object = {}): void =>
      void updateRelationship(ws, createRelationship(ws, { sourceId: from, destinationId: to, description: `${from} to ${to}` }), { ...more });
    const flow = (title: string, ...lines: string[]): void =>
      void updateFlow(ws, createFlow(ws, title), { steps: lines.map((relationshipId, i) => ({ relationshipId, description: `${title}, step ${i + 1}` })) });
    const decide = (title: string, affects: string[], more: object = {}): void =>
      void createDecision(decisions, { title, affects, status: "accepted", date: "2026-12-01", context: `Why: ${title}`, ...more });
    el("person", "customer");
    el("softwareSystem", "shop");
    el("container", "web", "shop");
    el("container", "api", "shop", { tags: { Access: "Open" }, owner: "Team A" });
    el("component", "orders", "api", { codePaths: ["src/orders"], data: [{ name: "orders", kind: "table" }] });
    el("component", "payments", "api", { codePaths: ["src/pay"] });
    el("softwareSystem", "bank");
    uses("customer", "web");
    uses("web", "orders", { endpoints: ["POST /orders"], technology: ["HTTPS"] });
    uses("orders", "payments");
    uses("payments", "bank");
    flow("Buy", "customer--web", "web--orders", "payments--bank");
    decide("Use an API", ["api"]);
    decide("Order first", ["orders"]);
    if (!vault) return;
    const words = {
      ...SECRET,
      codePaths: ["src/vault"],
      description: "Holds gold bars",
      notes: "Guarded at night",
      owner: "Team Gold",
      technology: ["Steel"],
      data: [{ name: "bars", kind: "table" }],
    };
    if (vault === "connected") {
      el("container", "vault", "shop", words);
      el("component", "keys", "vault", { codePaths: ["src/vault/keys.ts"] });
      uses("orders", "vault", { endpoints: ["GET /gold"], contract: [{ kind: "openapi", file: "src/vault/api.yaml" }] });
      uses("payments", "keys");
      uses("keys", "bank");
    } else {
      const { technology: _steel, data: _bars, ...ofSystem } = words;
      el("softwareSystem", "vault", undefined, ofSystem);
      el("container", "keys", "vault", { codePaths: ["src/vault/keys.ts"] });
      el("person", "smith", undefined, SECRET);
      uses("smith", "keys");
    }
    flow("Unlock", vault === "connected" ? "orders--vault" : "smith--keys");
    decide("Lock the vault", ["vault"], { decision: "Use a gold lock" });
    addSticky(ws, vault === "connected" ? "containers-shop" : "landscape", { text: "Ask the smith about gold", x: 10, y: 10, on: "vault" });
  });
  saveRoles(root, [...presetRoles(), GUEST], null);
  const drafts = new Drafts(new Project(root));
  drafts.get(drafts.create("Nicer web", "It is old")).edit((ws, sc) => updateElement(ws, sc, "web", { description: "Nicer" }));
  if (signIn) writeTestUsers(root, [{ name: "Gail", role: "guest" }]);
  return root;
}

/** Everything that a hidden part, its decision, its flow, its code and the draft about it could be found by, and what stands around it. */
const NAMES = [
  "vault",
  "The vault",
  "keys",
  "smith",
  "orders--vault",
  "payments--keys",
  "keys--bank",
  "smith--keys",
  "Unlock",
  "flow-unlock",
  "containers-vault",
  "components-vault",
  "context-vault",
  "0003",
  "decision 0003",
  "Lock the vault",
  "bars",
  "rename-the-vault",
  "Access: Secret",
];
const AROUND = [
  "customer",
  "shop",
  "web",
  "api",
  "orders",
  "payments",
  "bank",
  "web--orders",
  "payments--bank",
  "0001",
  "decision 0002",
  "landscape",
  "context-shop",
  "containers-shop",
  "components-api",
  "flow-buy",
];
const WORDS = [
  "the",
  "gold",
  "gold bars",
  "guarded night",
  "Team Gold",
  "Lock the vault",
  "Unlock step",
  "smith",
  "ask the smith",
  "unlockGold",
  "src/vault/keys.ts",
  "openapi gold",
  "Steel",
  "Rename",
  "zebra",
];
const FILES = ["src/vault", "src/vault/keys.ts", "src/vault/api.yaml", "src/vault/none.ts", "src", "src/orders/order.ts", "src/none.ts"];
const DRAFT = "Nicer web";

const READING: [string, object][] = [
  ...WORDS.map((query): [string, object] => ["search", { query }]),
  ["search", { query: "gold vault keys", kinds: ["element", "relationship", "decision", "note", "comment"], limit: 50 }],
  ["search", { query: "gold vault keys", draft: DRAFT }],
  ["get_context", {}],
  ["get_context", { draft: DRAFT }],
  ...[...NAMES, ...AROUND].map((id): [string, object] => ["get_context", { id }]),
  ...["vault", "orders", "bank"].map((id): [string, object] => ["get_context", { id, draft: DRAFT }]),
  ...FILES.map((file): [string, object] => ["get_context", { file }]),
  ["check", {}],
  ["check", { draft: DRAFT }],
  ["get_plan", {}],
  ["get_plan", { draft: DRAFT }],
];

const WHO: [string, AgentIdentity][] = [
  ["an agent that acts as the role", { as: "guest" }],
  ["the agent of a person who has it", { user: "Gail" }],
];
/** The two projects with somebody's agent at each: the one with the vault first. */
async function both(vault: Vault, who: AgentIdentity) {
  const roots = [shopWith(vault, "user" in who), shopWith(null, "user" in who)] as const;
  const [has, never] = roots.map((root) => {
    const c = connect(allow(deskOf(root, who)));
    servers.push(c);
    return { root, call: c.call };
  }) as [{ root: string; call: (name: string, args?: object) => Promise<ToolAnswer> }, { root: string; call: (name: string, args?: object) => Promise<ToolAnswer> }];
  return { has, never };
}

describe.each(["connected", "by itself"] as const)("a hidden part, %s", (vault) => {
  it.each(vault === "connected" ? WHO : WHO.slice(0, 1))("is not there for %s, byte for byte, whatever it is asked for by", async (_who, who) => {
    const { has, never } = await both(vault, who);
    const before = [has, never].map(({ root }) => filesOf(root));
    let answers = 0;
    for (const [name, args] of READING) {
      const [mine, theirs] = [await has.call(name, args), await never.call(name, args)];
      expect(mine, `${name} ${JSON.stringify(args)}`).toEqual(theirs);
      if (!mine.isError) answers++;
    }
    expect(answers).toBeGreaterThan(30); // it is not all refusals that are alike
    expect([has, never].map(({ root }) => filesOf(root))).toEqual(before);
  });

  it("is not told by the draft that changes it: that is one that is there and has no name, and its own name is that of none", async () => {
    const { has, never } = await both(vault, { as: "guest" });
    const drafts = new Drafts(new Project(has.root));
    drafts.get(drafts.create("Rename the vault", "Gold is out")).edit((ws, sc) => updateElement(ws, sc, "vault", { name: "The safe" }));
    const { text } = await has.call("get_plan");
    const [standIn, ...more] = text.match(/^hidden-[0-9a-z]+ \(.*\)$/gm) ?? [];
    expect([standIn, more]).toEqual([expect.stringContaining(`(${HIDDEN_DRAFT})`), []]);
    expect(text).not.toMatch(/vault|gold|safe/i);

    const id = standIn!.split(" ")[0]!;
    const lines = (t: string): string[] => t.split("\n").filter((l) => !l.includes(HIDDEN_DRAFT));
    for (const draft of ["Rename the vault", "rename-the-vault", "The safe"]) {
      for (const [name, args] of [
        ["get_plan", {}],
        ["check", {}],
        ["get_context", { id: "vault" }],
        ["search", { query: "safe" }],
        ["propose_draft", { version: "0".repeat(16), operations: [change("web", { owner: "X" })] }],
      ] as const) {
        const [mine, theirs] = [await has.call(name, { ...args, draft }), await never.call(name, { ...args, draft })];
        expect([mine.isError, lines(mine.text)], `${name} in ${draft}`).toEqual([true, lines(theirs.text)]);
      }
    }
    // A title that the hidden draft has is free, as it is where there is none.
    for (const { root, call } of [has, never]) {
      const before = filesOf(root);
      const made = await call("propose_draft", { title: "Rename the vault", operations: [change("web", { owner: "X" })] });
      expect(made.isError, made.text).toBe(false);
      expect(Object.keys(filesOf(root)).length).toBeGreaterThan(Object.keys(before).length);
    }
    // By the ID that stands in for it, it can be asked for, and what it changes is not told.
    for (const [name, args] of [
      ["get_plan", {}],
      ["check", {}],
      ["get_context", { id: "vault" }],
      ["search", { query: "safe" }],
    ] as const) {
      expect((await has.call(name, { ...args, draft: id })).text, name).not.toMatch(/gold|the safe|rename/i);
    }
  });

  it("gets the same answer to a proposal as in the project without it, or one sentence that names nothing", async () => {
    const { has, never } = await both(vault, { as: "guest" });
    /** Each proposal, with whether it meets the vault where it is connected, and where it is by itself. */
    const proposals: [string, Ops, boolean, boolean][] = [
      ["its ID to remove", [remove("vault")], false, false],
      ["the ID of what is in it", [change("keys", { owner: "X" })], false, false],
      ["the ID of its line", [remove("orders--vault"), remove("smith--keys")], false, false],
      ["a line to it", [line("web", "vault", "Uses")], false, false],
      ["something in it", [element("component", "Lock", "vault")], false, false],
      ["an ID that is in no project", [remove("zebra")], false, false],
      ["the tag that hides it", [change("web", { tags: { Access: "Secret" } })], false, false],
      ["its ID for something new", [element("softwareSystem", "vault")], true, true],
      ["its name beside it", [element("container", "The vault", "shop")], true, false],
      ["its code", [change("web", { codePaths: ["src/vault"] })], true, true],
      ["one of its files as key code", [change("web", { keyCode: [{ path: "src/vault/keys.ts", name: "unlockGold" }] })], true, true],
      ["one of its files as a contract", [change("web--orders", { contract: [{ kind: "openapi", file: "src/vault/api.yaml" }] })], true, true],
      ["a part with a hidden line", [remove("orders")], true, false],
      ["a part that it is in", [remove("shop")], true, false],
      ["what has nothing to do with it", [element("container", "Ledger", "shop"), change("api", { description: "Fast" }), remove("web--orders")], false, false],
    ];
    const hidden: ToolAnswer = { isError: true, text: reasonText(texts.NOT_TAKEN, PARTS_HIDDEN) };
    // The ID of a draft ends in a random word for a role that does not see everything, so that no taken one is told.
    const plain = (a: ToolAnswer): ToolAnswer => ({ ...a, text: a.text.replace(/\bp-(\d+)-[0-9a-f]+\b/g, "p-$1") });
    for (const [i, [about, operations, connected, alone]] of proposals.entries()) {
      const before = filesOf(has.root);
      const [mine, theirs] = [await has.call("propose_draft", { title: `P ${i}`, operations }), await never.call("propose_draft", { title: `P ${i}`, operations })];
      const meets = vault === "connected" ? connected : alone;
      expect(plain(mine), about).toEqual(meets ? hidden : plain(theirs));
      if (mine.isError) expect(filesOf(has.root), about).toEqual(before);
    }
  });

  it("is not there for a person with the role either, in the answers that the wave gives to people", async () => {
    const [has, never] = [shopWith(vault, true), shopWith(null, true)];
    const [mine, theirs] = [await new Client(has).as("Gail"), await new Client(never).as("Gail")];
    const q = encodeURIComponent;
    const draft = "nicer-web";
    const about = (ids: readonly string[]): string[] => ids.map((id) => `/api/context?target=${q(id)}&for=agent`);
    const ofMain = [...WORDS.map((w) => `/api/find?q=${q(w)}`), ...about(NAMES), ...FILES.flatMap((f) => [`/api/context?file=${q(f)}`, `/api/context?format=json&file=${q(f)}`])];
    const ofBoth = [
      "/api/context",
      "/api/context?format=json",
      "/api/find?q=gold%20vault%20keys",
      ...about(["vault", ...AROUND]),
      "/api/findings",
      "/api/contracts",
      `/api/drafts/${draft}/plan`,
      `/api/drafts/${draft}/apply-preview`,
      `/api/drafts/${draft}/agent-changes`,
    ];
    for (const [at, urls] of [
      [undefined, [...ofMain, ...ofBoth]],
      [`draft:${draft}`, ofBoth],
    ] as const) {
      for (const url of urls) {
        const [a, b] = await Promise.all([mine, theirs].map((c) => (at ? c.at(at) : c).get(url)));
        expect([a!.status, a!.text], `${url} of ${at ?? "main"}`).toEqual([b!.status, b!.text]);
      }
    }
  });
});

/** BMO, search and context for a person whose role has a "Cannot see" list (Wave 19): what every task sends, the second look at a prompt, refusals, the check when an answer comes, stored conversations, and find, context and the fixed commands. No LLM and no network. */

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ConversationStore, NOT_SHOWN, NOT_SHOWN_TITLE } from "../../src/assistant/conversations.js";
import { citedAnswer, fakeBackend, type FakeAnswer, type FakeBackend } from "../../src/assistant/fakeBackend.js";
import { fileGate } from "../../src/assistant/fileGate.js";
import { BMO_HANDOFF_FOLDER } from "../../src/assistant/prompts.js";
import { planTask, previewOf, runBmo, type BmoEnv, type Planned, type Selectors } from "../../src/assistant/runTask.js";
import { defaultSettings, writeSettings } from "../../src/assistant/settings.js";
import { entriesSeen, envSeenBy, shownKey, viewIn, visibilityOf } from "../../src/assistant/sight.js";
import { preview, TASK_IDS } from "../../src/assistant/tasks.js";
import { DiskCode } from "../../src/core/codeFiles.js";
import { CommentStore, commentsPath } from "../../src/core/comments.js";
import { Drafts } from "../../src/core/drafts.js";
import { createRelationship, updateElement, updateRelationship } from "../../src/core/modelEdits.js";
import type { Project } from "../../src/core/project.js";
import { presetRoles, projectScopes, rolesPath, saveRoles } from "../../src/core/roles.js";
import { changeRules } from "../../src/core/rules/settings.js";
import { standIn } from "../../src/core/seenDrafts.js";
import { addSticky } from "../../src/core/stickies.js";
import { setHubPermissions, setRole, usersPath } from "../../src/core/users.js";
import { sightOf } from "../../src/core/visibleModel.js";
import { builtFor, HIDDEN_DRAFT, HIDDEN_NOT_CHECKED, HIDDEN_TARGET, NEEDS_WHOLE } from "../../src/shared/hidingWords.js";
import { intakePath, readIntake } from "../../src/import/intake.js";
import { scanRepo, writeEvidence } from "../../src/import/scan.js";
import { createHubApp, initHub, servedProjects } from "../../src/server/hub.js";
import { PROJECT_PERMISSIONS, type RoleDef } from "../../src/shared/permissions.js";
import { FIND_KINDS, type BmoConversation, type BmoPreview, type BmoTaskId, type FindResponse } from "../../src/shared/types.js";
import { Client, client, ok, tmpDir, writeAcceptedSettings, writeTestUsers, type Res } from "./helpers.js";
import { SECRET, shop } from "./visibleFixture.js";

/** Roles with every permission: what the guest lacks comes from their list alone. */
const role = (id: string, ...cannotSee: string[]): RoleDef => ({ id, name: id[0]!.toUpperCase() + id.slice(1), permissions: [...PROJECT_PERMISSIONS], defaultLens: "architect", cannotSee });
const ROLES = [...presetRoles(), role("guest", "Access: Secret"), role("full")];
const USERS = [
  { name: "ada", role: "architect" },
  { name: "gina", role: "guest" },
  { name: "fred", role: "full" },
];

const FILES: Record<string, string> = {
  "src/README.md": "# The API\n\nIt takes orders and hands them on.\n",
  "src/orders/order.py": "from common.masking import mask\n\n\ndef take(order):\n    return mask(order)\n",
  "src/pay.py": "def pay(order):\n    return order\n",
  "src/web/page.py": "def page():\n    return 'page'\n",
  "src/vault/README.md": "# The vault\n\nHow the vault is opened.\n",
  "src/vault/keys.ts": "export const openVault = (key: string) => key;\n",
  "src/vault/common/masking.py": "def mask(x):\n    return 'vault'\n",
  "lib/keys/find.ts": "export const findKey = () => 'vault key';\n",
  "src/sign.ts": "export const signWithVault = () => 1;\n",
  "a/common/masking.py": "def mask(x):\n    return x\n",
  "b/common/masking.py": "def mask(x):\n    return str(x)\n",
};

/** Give a person another role of the project, as `dp users role` does. */
const becomes = (dir: string, name: string, id: string) => setRole(usersPath(dir), name, id, null, projectScopes([{ id: null, root: dir }]));

interface Place {
  dir: string;
  /** Sign in again: a new role ends the sessions of before. */
  as: (name: string) => Promise<Client>;
  project: Project;
  backend: FakeBackend;
  ada: Client;
  fred: Client;
  gina: Client;
}

/**
 * The shop of visibleFixture.ts with code, notes and comments on both sides, and sign-in on: ada and fred see everything, gina does not see
 * the vault. BMO is answered by canned text.
 */
async function place(answers: Record<string, FakeAnswer> = {}, o: { real?: true } = {}): Promise<Place> {
  const project = shop((ws, sc) => {
    updateElement(ws, sc, "orders", { description: "Takes an order.", notes: "Asks for a signature.", characteristics: [{ name: "Security", rating: 3 }] });
    updateElement(ws, sc, "shop", { characteristics: [{ name: "Security", rating: 2, target: 4 }] });
    updateElement(ws, sc, "vault", { description: "Where the vault holds what is worth it.", characteristics: [{ name: "Security", rating: 5 }] });
    addSticky(ws, "containers-shop", { text: "Is the vault big enough?", x: 10, y: 10, on: "vault" }, { id: "st-hidden" });
    addSticky(ws, "containers-shop", { text: "Draw the page first", x: 50, y: 50, on: "web" }, { id: "st-shown" });
  });
  const dir = project.root;
  for (const [rel, text] of Object.entries(FILES)) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), text);
  }
  const comments = new CommentStore(commentsPath(dir));
  const thread = (id: string, text: string) => comments.add({ kind: "question", target: { type: "element", id }, text, author: "ada" });
  thread("orders", "Who answers for an order?");
  thread("shop", "Is this one shop?");
  thread("keys", "How many are there?");
  saveRoles(dir, ROLES, null);
  const backend = fakeBackend(answers);
  writeSettings(dir, { enabled: true, backend: "direct", provider: "ollama", model: "m" });
  const c = client(dir, { users: USERS, ...(o.real ? {} : { bmoBackend: backend }) });
  return { dir, as: (name) => c.as(name), project, backend, ada: await c.as("ada"), fred: await c.as("fred"), gina: await c.as("gina") };
}

/** Every word of the vault: its ID, name, parts, files, notes, code, what is decided about it, its flow, its note and its lines. */
const HIDDEN = /vault|The keys|--keys|keys--|"keys"|lib\/keys|src\/sign|Unlock|Lose the|big enough|worth it|findKey|st-hidden/i;
const saysNothing = (text: string, what = ""): void => expect(text, what).not.toMatch(HIDDEN);
/** The prompt itself, without the roles: they name a permission for signing in, not a thing of the model. */
const promptOf = (p: BmoPreview): string => `${p.system}\n${p.user}`;

const refused = (r: Res, status: number, detail: string): void => {
  expect(r.status, r.text).toBe(status);
  expect(r.json()).toEqual({ detail });
};

/** A draft of ada's that changes hidden and visible parts, and what deletes one. */
async function draftOf(ada: Client, title = "Rework the vault"): Promise<string> {
  const { id } = await ok(ada.post("/api/drafts", { title, description: "The vault needs work." }));
  const at = ada.at(`draft:${id}`);
  await ok(at.patch("/api/elements/orders", { description: "Takes an order, and says so." }));
  await ok(at.patch("/api/elements/vault", { description: "A bigger vault." }));
  await ok(at.delete("/api/elements/keys"));
  return id as string;
}

/** The same draft as gina's lists give it: the ID says what it is called. */
const herDraft = (dir: string, id: string): string => `draft:${standIn(path.join(dir, "architecture"), id)}`;

/** The tasks that need the whole project: the imports, and the summary of a digest, which goes into files that everybody has. */
const WHOLE = ["import-level", "describe-to-model", "suggest-labels", "digest-summary"] as const;
/** What each other task is asked with; `draft`: in the draft of `draftOf`. */
const ASKED: Record<Exclude<BmoTaskId, (typeof WHOLE)[number]>, { body: object; draft?: true }[]> = {
  explain: [
    { body: { element: "api", lens: "architect" } },
    { body: { element: "shop", lens: "architect" } },
    { body: { element: "payments", lens: "architect" } },
    { body: { relationship: "page--orders", lens: "architect" } },
    { body: { diagram: "containers-shop", lens: "architect" } },
    { body: { diagram: "components-api", lens: "architect" } },
    { body: { diagram: "flow-buy", lens: "architect" } },
  ],
  challenge: [{ body: { diagram: "containers-shop" } }, { body: { diagram: "components-api" } }],
  "draft-summary": [{ body: {}, draft: true }],
  "decision-from-draft": [{ body: {}, draft: true }],
  ask: [
    { body: { text: "What does an order need?", refs: ["api", "orders"], lens: "architect" } },
    { body: { text: "What is in the shop?", diagram: "containers-shop", lens: "architect" } },
    { body: { text: "What is this system for?" } },
  ],
  help: [{ body: { text: "How do I make a draft?" } }],
  "propose-key-code": [{ body: { element: "api" } }],
  "resolve-imports": [{ body: { element: "orders" } }],
  "antipattern-review": [
    { body: { element: "shop", entries: ["list:loop"] } },
    { body: { diagram: "components-api", entries: ["list:loop"] } },
    { body: { changes: true, entries: ["list:loop"] }, draft: true },
  ],
  "check-decisions": [{ body: { element: "shop" } }],
  "propose-ratings": [{ body: { element: "shop" } }],
  talk: [{ body: { element: "shop" } }, { body: { element: "api" } }, { body: { element: "orders" } }],
};
const ROWS = Object.entries(ASKED).flatMap(([task, list]) => list.map((x): [string, object, boolean] => [task, { task, ...x.body }, !!x.draft]));

describe("what a task sends", () => {
  it("covers every task that does not need the whole project", () => {
    expect(Object.keys(ASKED).sort()).toEqual(TASK_IDS.filter((t) => !(WHOLE as readonly string[]).includes(t)).sort());
  });

  it.each(ROWS)("%s %o", async (task, body, inDraft) => {
    const { dir, ada, gina, fred } = await place();
    const id = inDraft ? await draftOf(ada) : null;
    const at = (who: Client): string => (id === null ? "main" : who === gina ? herDraft(dir, id) : `draft:${id}`);
    const preview = async (who: Client): Promise<BmoPreview> => ok(who.at(at(who)).post("/api/bmo/preview", body));
    const [all, part, same] = [await preview(ada), await preview(gina), await preview(fred)];

    saysNothing(JSON.stringify(part), "the whole answer, its lists of what was left out too");
    expect(promptOf(part), "no number of a decision they do not see").not.toMatch(/\b000[25]\b/);
    expect(part.builtFor).toBe("Guest");
    expect(promptOf(part)).toContain("Some items are not shown to you and were not sent.");
    // Help is built from dp's own docs alone, so there is nothing else to leave out.
    if (task !== "help") expect(promptOf(all)).toMatch(HIDDEN);
    expect(all).not.toHaveProperty("builtFor");
    expect(same, "a role with no list gets what everybody got").toEqual(all);
  });

  it.each([{ task: "import-level", level: "c1" }, { task: "describe-to-model", text: "A shop with a till." }, { task: "suggest-labels" }, { task: "digest-summary", element: "api" }])(
    "the task $task needs the whole project, and is refused for every route",
    async (body) => {
      const { gina, backend } = await place();
      const turns = body.task === "import-level" || body.task === "suggest-labels";
      refused(await gina.post("/api/bmo/preview", body), 403, NEEDS_WHOLE);
      refused(await gina.post("/api/bmo/preview", { ...body, route: "handoff" }), 403, NEEDS_WHOLE);
      refused(await gina.post("/api/bmo/run", { ...body, hash: "0" }), 403, NEEDS_WHOLE);
      refused(
        await gina.post("/api/bmo/conversations", { ...body, ...("level" in body ? { level: "c2" } : {}) }),
        turns ? 403 : 422,
        !turns ? 'Only a question can be split into turns, and an import into parts: "task" must be "ask", "import-level" or "suggest-labels".' : NEEDS_WHOLE,
      );
      expect(backend.calls).toEqual([]);
    },
  );

  it("a draft's title and what it removed of a hidden part are not told, and what it changed in a part they see is", async () => {
    const { dir, ada, gina } = await place();
    const id = await draftOf(ada);
    const [all, part] = [await ok(ada.at(`draft:${id}`).post("/api/bmo/preview", { task: "draft-summary" })), await ok(gina.at(herDraft(dir, id)).post("/api/bmo/preview", { task: "draft-summary" }))];
    expect(all.user).toContain("Rework the vault");
    expect(all.user).toContain("The keys");
    expect(part.user).toContain(HIDDEN_DRAFT);
    expect(part.user).toContain("Takes an order, and says so.");
  });

  it("what dP's own checks found is told as to everybody, without the checks that read files and without the names of what is sensitive", async () => {
    const { project, ada, gina } = await place();
    project.edit((ws, sc) => {
      updateElement(ws, sc, "orders", { codePaths: ["src/orders", "src/nowhere"], sensitive: [{ item: "ZEBRA", level: "restricted" }] });
      updateRelationship(ws, "page--orders", { technology: "HTTP", sensitive: [{ item: "ZEBRA", level: "restricted" }] });
      updateRelationship(ws, "orders--payments", { technology: "HTTP" });
      createRelationship(ws, { sourceId: "payments", destinationId: "orders", description: "payments to orders" });
      changeRules(sc, { presets: { structure: true, "security-basics": true } });
    });
    const lints = async (who: Client): Promise<string[]> => {
      const { user } = (await ok(who.post("/api/bmo/preview", { task: "challenge", diagram: "components-api" }))) as BmoPreview;
      const from = user.indexOf('name="lint"');
      return user.slice(from, user.indexOf("<<<END", from)).split("\n").slice(1);
    };
    const [all, part] = [await lints(ada), await lints(gina)];
    const loop = (l: string) => l.startsWith("- Warning:") && /loop/i.test(l);
    expect(part.filter(loop)).toEqual(all.filter(loop));
    expect(part.filter(loop)).toHaveLength(1);
    expect(all.join()).toContain("src/nowhere");
    expect(part.join()).not.toContain("src/nowhere");
    for (const list of [all, part]) expect(list.join()).not.toContain("ZEBRA");
    expect(part.filter((l) => /has no (description|technology)/.test(l) && l.startsWith("- Warning:"))).toEqual([]);
    expect(part.filter((l) => all.includes(l))).toEqual(part);
  });

  it("no fact of the scan is told, which read the whole code folder; a closed file is named without the pattern that closes it", async () => {
    const { dir, ada, gina } = await place();
    writeEvidence(dir, scanRepo(new DiskCode(dir), readIntake(dir).intake));
    const body = { ...EXPLAIN, element: "api" };
    const [all, part] = [await ok(ada.post("/api/bmo/preview", body)), await ok(gina.post("/api/bmo/preview", body))];
    expect(all.user).toContain('<<<DATA name="facts"');
    expect(part.user).not.toContain('<<<DATA name="facts"');

    fs.writeFileSync(intakePath(dir), JSON.stringify({ schemaVersion: 1, mustNotOpen: ["src/orders/*.py"] }));
    const reason = async (who: Client) => (await ok(who.post("/api/bmo/preview", EXPLAIN))).pack.leftOut.find((l: { what: string }) => l.what === "the file src/orders/order.py").reason as string;
    expect(await reason(ada)).toContain("src/orders/*.py");
    expect(await reason(gina)).toMatch(/^not opened/);
    expect(await reason(gina)).not.toContain("*");
  });

  it("a comment placed beside a hidden box is told as one on the diagram", async () => {
    const { dir, ada, gina } = await place();
    new CommentStore(commentsPath(dir)).add({
      kind: "question",
      target: { type: "diagram", id: "containers-shop" },
      position: { x: 1, y: 1 },
      anchor: { id: "vault", dx: 1, dy: 1 },
      text: "Too much on one page?",
      author: "ada",
    });
    for (const who of [ada, gina]) expect((await ok(who.post("/api/bmo/preview", { task: "challenge", diagram: "containers-shop" }))).user).toContain("Too much on one page?");
  });

  it("a part that is not there any more is not named in dP's word beside a decision: it can have been hidden", async () => {
    const rows = JSON.stringify({
      results: [{ entry: "0003", verdict: "holds", statements: [{ text: "Order comes first.", cites: [{ kind: "decision", ref: "0003", quote: "Order first" }] }] }],
      unknowns: [],
    });
    const { project, ada, gina } = await place({ "check-decisions": rows });
    project.edit(
      (_ws, _sc, decisions) =>
        void Object.assign(
          decisions.find((d) => d.id === "0003")!,
          { affects: ["orders", "gone-part"], compliance: "dP checks `structure/cycle`." },
        ),
    );
    const body = { task: "check-decisions", element: "shop", decisions: ["0003"] };
    const said = async (who: Client): Promise<string> => {
      const { hash } = await ok(who.post("/api/bmo/preview", body));
      const r = await ok(who.post("/api/bmo/run", { ...body, hash }));
      return JSON.stringify(r.review.rows[0].dp);
    };
    expect(await said(ada)).toContain("gone-part");
    expect(await said(gina)).not.toContain("gone-part");
    expect(await said(gina)).toContain(HIDDEN_NOT_CHECKED);
  });

  it("dP's word beside a row of a review comes from the whole model, without what tells of the hidden part", async () => {
    const rows = JSON.stringify({
      results: [{ entry: "0003", verdict: "holds", statements: [{ text: "Order comes first.", cites: [{ kind: "decision", ref: "0003", quote: "Order first" }] }] }],
      unknowns: [],
    });
    const { gina, ada } = await place({ "check-decisions": rows });
    const body = { task: "check-decisions", element: "shop", decisions: ["0003"] };
    for (const who of [ada, gina]) {
      const { hash } = await ok(who.post("/api/bmo/preview", body));
      const r = await who.post("/api/bmo/run", { ...body, hash });
      expect(r.status, r.text).toBe(200);
      if (who === gina) saysNothing(r.text);
    }
  });
});

describe("a subject that is not there", () => {
  const SUBJECTS: [string, object, object, string][] = [
    ["an element", { task: "explain", element: "vault" }, { task: "explain", element: "other" }, "vault"],
    ["a line", { task: "explain", relationship: "orders--vault" }, { task: "explain", relationship: "orders--other" }, "vault"],
    ["a diagram", { task: "explain", diagram: "components-vault" }, { task: "explain", diagram: "components-other" }, "vault"],
    ["a flow", { task: "explain", diagram: "flow-unlock" }, { task: "explain", diagram: "flow-other" }, "unlock"],
    ["a challenge", { task: "challenge", diagram: "components-vault" }, { task: "challenge", diagram: "components-other" }, "vault"],
    ["a question", { task: "ask", text: "Why?", refs: ["vault"] }, { task: "ask", text: "Why?", refs: ["other"] }, "vault"],
    ["key code", { task: "propose-key-code", element: "vault" }, { task: "propose-key-code", element: "other" }, "vault"],
    ["imports", { task: "resolve-imports", element: "keys" }, { task: "resolve-imports", element: "other" }, "keys"],
    ["a review", { task: "antipattern-review", element: "vault" }, { task: "antipattern-review", element: "other" }, "vault"],
    ["stars", { task: "propose-ratings", element: "vault" }, { task: "propose-ratings", element: "other" }, "vault"],
    ["a decision", { task: "check-decisions", element: "shop", decisions: ["0002"] }, { task: "check-decisions", element: "shop", decisions: ["0099"] }, "0002"],
    ["a decision of the keys", { task: "check-decisions", element: "shop", decisions: ["0005"] }, { task: "check-decisions", element: "shop", decisions: ["0099"] }, "0005"],
    ["a comment", { task: "explain", element: "orders", threads: ["THREAD"] }, { task: "explain", element: "orders", threads: ["c-other"] }, "THREAD"],
  ];
  it.each(SUBJECTS)("%s: hidden and made up read alike", async (what, hidden, invented, word) => {
    const { gina, dir } = await place();
    const thread = new CommentStore(commentsPath(dir)).list().find((t) => t.target.id === "keys")!.id;
    const send = async (b: object, w: string) => {
      const r = await gina.post("/api/bmo/preview", JSON.parse(JSON.stringify(b).replaceAll("THREAD", thread)));
      expect(r.status, what).toBeGreaterThanOrEqual(400);
      return `${r.status} ${r.text.replaceAll(w === "THREAD" ? thread : w, "X")}`;
    };
    expect(await send(hidden, word)).toBe(await send(invented, word === "0002" || word === "0005" ? "0099" : word === "THREAD" ? "c-other" : "other"));
  });
});

/** An environment over the whole project, as the CLI has one. */
const wholeEnv = (project: Project): BmoEnv => {
  const code = new DiskCode(project.root);
  return { project, drafts: new Drafts(project, null), disk: code, view: { src: project, ref: "main", code } };
};
const DEST = { provider: "fake", model: null, host: null };

describe("the environment of a run", () => {
  it("a person with no rule gets the environment itself; a version and a sight that do not belong together build nothing", async () => {
    const { project } = await place();
    const env = wholeEnv(project);
    const sight = sightOf(project, SECRET);
    expect(envSeenBy(env, null)).toBe(env);
    const seen = envSeenBy(env, sight);
    expect(viewIn(seen)).toBe(seen.view.src);
    expect(() => planTask({ ...env, sight }, { task: "explain", element: "api" })).toThrow(/not the one that the role sees/);
    expect(() => planTask({ ...seen, sight: null }, { task: "explain", element: "api" })).toThrow(/not the one that the role sees/);
    // The routes say no before that; `dp bmo run --as ROLE` comes here.
    for (const task of WHOLE) expect(() => planTask(seen, { task }), task).toThrow(NEEDS_WHOLE);
  });

  it("the second look takes out a line that names a hidden part, not one with a word that the person can read anyway", async () => {
    const { project } = await place();
    const { view } = envSeenBy(wholeEnv(project), sightOf(project, SECRET));
    const rule = visibilityOf(view.src);
    expect(rule.ids.has("vault")).toBe(true);
    expect(rule.role!.names).toEqual(["The keys", "The vault"]);
    expect(rule.role!.closes("src/vault/keys.ts")).toBe(true);
    expect(rule.role!.closes("src/pay.py")).toBe(false);
    expect(rule.role!.saysWord("vault")).toBe(false);
    expect(rule.role!.saysName("The vault")).toBe(false);
    // Somebody writes the word into a part that the person sees: a line with it tells nothing then, and one that went missing would.
    project.edit((ws, sc) => updateElement(ws, sc, "orders", { description: "Ask the vault." }));
    expect(visibilityOf(view.src).role!.saysWord("vault")).toBe(true);
    // A longer word that begins with the name is another name.
    const says = (description: string): boolean => {
      project.edit((ws, sc) => updateElement(ws, sc, "orders", { description }));
      return visibilityOf(view.src).role!.saysName("The vault");
    };
    expect(says("The vaults of others, and NotThe vault.")).toBe(false);
    expect(says('The vaults of others, and "The vault".')).toBe(true);
    expect(says("The vault")).toBe(true);
  });

  it.each([
    { task: "explain", element: "api", lens: "architect" },
    { task: "explain", diagram: "containers-shop", lens: "architect" },
    { task: "explain", diagram: "components-vault", lens: "architect" },
    { task: "explain", relationship: "orders--vault", lens: "architect" },
    { task: "challenge", diagram: "containers-shop" },
    { task: "antipattern-review", element: "shop", entries: ["list:loop"] },
    { task: "check-decisions", element: "shop" },
  ] satisfies Selectors[])("the second look alone holds a prompt made of the whole version: %o", async (sel) => {
    const { project } = await place();
    const whole = planTask(wholeEnv(project), sel);
    const text = (context: Planned["context"]): string => preview(whole.task, whole.inputs, context).user;
    expect(text(whole.context)).toMatch(HIDDEN);
    saysNothing(text({ ...whole.context, hidden: visibilityOf(sightOf(project, SECRET).see(project)) }));
  });

  it("a file that only hidden parts hold reads as one that never was, by its name, through a link and in the reason of the gate", async () => {
    const { project, dir } = await place();
    fs.symlinkSync(path.join(dir, "src", "vault", "keys.ts"), path.join(dir, "src", "orders", "linked.ts"));
    const { view } = envSeenBy(wholeEnv(project), sightOf(project, SECRET));
    const whole = new DiskCode(dir);
    for (const rel of ["src/vault/keys.ts", "src/orders/linked.ts", "lib/keys/find.ts"]) {
      expect(whole.read(rel), rel).not.toBeNull();
      expect(view.code.read(rel), rel).toBeNull();
    }
    expect(view.code.read("src/orders/order.py")).not.toBeNull();
    const files = fileGate({ project, view });
    if ("problem" in files) throw new Error(files.problem);
    expect(files.gate.refused("src/vault/keys.ts")).toBe(files.gate.refused("src/zebra/keys.ts"));
  });

  it("the preview and a run refuse a program that can read the whole folder, whoever calls them", async () => {
    const { project } = await place();
    const env = envSeenBy(wholeEnv(project), sightOf(project, SECRET));
    const plan = planTask(env, { task: "explain", element: "api", lens: "architect" });
    const dest = { ...DEST, provider: "command", command: { argv: ["agent"], timeoutSeconds: 1 } } as unknown as Parameters<typeof previewOf>[2];
    expect(() => previewOf(plan, defaultSettings(), dest)).toThrow(NEEDS_WHOLE);
    const run = runBmo({ env, settings: defaultSettings(), backend: fakeBackend({ explain: "" }), dest, dpDir: project.root, who: null }, plan, "x");
    await expect(run).rejects.toThrow(NEEDS_WHOLE);
  });

  it("the key of what a role sees changes with its list, with what it hides and with nothing else", async () => {
    const { project } = await place();
    const env = wholeEnv(project);
    const key = (...list: string[]) => shownKey(sightOf(project, { ...SECRET, cannotSee: list }), env);
    const was = key("Access: Secret");
    expect(was).toMatch(/^[0-9a-f]{64}$/);
    expect(shownKey(null, env)).toBe("");
    expect(key("Access: Secret", "Other")).not.toBe(was);
    project.edit((ws, sc) => updateElement(ws, sc, "web", { description: "Another page", codePaths: ["src/web", "src/site"] }));
    expect(key("Access: Secret")).toBe(was);
    project.edit((ws, sc) => updateElement(ws, sc, "bank", { tags: { Access: "Secret" } }));
    expect(key("Access: Secret")).not.toBe(was);
  });
});

const ORDERS = citedAnswer([{ text: "Orders takes an order.", cites: [{ kind: "model", ref: "orders" }] }]);
const EXPLAIN = { task: "explain", element: "orders", lens: "architect" };

describe("when the answer comes", () => {
  /** gina asks; `meanwhile` happens while BMO answers. */
  async function while_(meanwhile: (p: Place) => unknown, who: "gina" | "fred" = "gina"): Promise<Res> {
    const p: Place = await place({
      explain: () => {
        meanwhile(p);
        return ORDERS;
      },
    });
    const { hash } = await ok(p[who].post("/api/bmo/preview", EXPLAIN));
    return p[who].post("/api/bmo/run", { ...EXPLAIN, hash });
  }
  const CHANGED = "What you can see in this project changed while BMO answered, so the answer is not shown. Ask again.";

  it("it is shown when nothing changed, or something that hides nothing", async () => {
    expect((await while_(() => {})).status).toBe(200);
    expect((await while_(({ project }) => project.edit((ws, sc) => updateElement(ws, sc, "orders", { description: "Another." })))).status).toBe(200);
  });

  it.each([
    ["another part is hidden now", ({ project }: Place) => project.edit((ws, sc) => updateElement(ws, sc, "orders", { tags: { Access: "Secret" } }))],
    ["the list of the role is another one", ({ dir }: Place) => saveRoles(dir, [...ROLES.filter((r) => r.id !== "guest"), role("guest", "Access: Secret", "Access: Open")], null)],
    ["the person has a role without a list", ({ dir }: Place) => becomes(dir, "gina", "full")],
  ])("it is not shown when %s", async (_what, meanwhile) => {
    refused(await while_(meanwhile), 422, CHANGED);
  });

  it("nor when a person who saw everything got a rule meanwhile", async () => {
    refused(await while_(({ dir }) => becomes(dir, "fred", "guest"), "fred"), 422, CHANGED);
  });

  it("the check is of the version alone: one compared with it does not count as a change", async () => {
    const { dir, ada, gina } = await place({ explain: ORDERS });
    const id = await draftOf(ada);
    await ok(ada.at(`draft:${id}`).patch("/api/elements/web", { tags: { Access: "Secret" } }));
    const at = gina.at("main", herDraft(dir, id));
    const { hash } = await ok(at.post("/api/bmo/preview", EXPLAIN));
    await ok(at.post("/api/bmo/run", { ...EXPLAIN, hash }));
  });

  it("a decision goes into the draft without a word of the hidden ones, which stay", async () => {
    const answer = JSON.stringify({ title: "Say so", context: "Orders were silent.", decision: "Orders says so.", affects: ["orders"] });
    const { dir, ada, gina } = await place({ "decision-from-draft": answer });
    const id = await draftOf(ada);
    const at = gina.at(herDraft(dir, id));
    const { hash } = await ok(at.post("/api/bmo/preview", { task: "decision-from-draft" }));
    const r = await at.post("/api/bmo/run", { task: "decision-from-draft", hash });
    expect(r.status, r.text).toBe(200);
    saysNothing(r.text);
    const titles = (await ok(ada.at(`draft:${id}`).get("/api/state"))).decisions.map((d: { title: string }) => d.title);
    expect(titles).toEqual(["Use an API", "Lock the vault", "Order first", "Keep it small", "Lose the keys", "Say so"]);
  });

  it("an answer that names a hidden part is refused in words about one that is not there", async () => {
    const to = (id: string) => JSON.stringify({ title: "Say so", context: "Why.", decision: "Do.", affects: [id] });
    const ask = async (id: string) => {
      const { dir, ada, gina } = await place({ "decision-from-draft": to(id) });
      const at = gina.at(herDraft(dir, await draftOf(ada)));
      const { hash } = await ok(at.post("/api/bmo/preview", { task: "decision-from-draft" }));
      return at.post("/api/bmo/run", { task: "decision-from-draft", hash });
    };
    const [hidden, invented] = [await ask("vault"), await ask("other")];
    expect(hidden.status).toBe(422);
    expect(hidden.text.replaceAll("vault", "other")).toBe(invented.text);
  });
});

describe("a word that somebody tries out", () => {
  /** A prompt without what is worked out from its bytes, and without when and as what a comment was made. */
  const still = (text: string): string =>
    text
      .replace(/fence="?\w+"?/g, "fence")
      .replace(/\bc-[0-9a-f]{10}\b/g, "thread")
      .replace(/\d{4}-\d\d-\d\dT[\d:.]+Z/g, "then");
  /** What gina's prompt is with a guess in it, with the guess taken out: the same for a hidden word and one that nothing has. */
  const both = async (send: (p: Place, word: string) => Promise<Res>, [hidden, invented]: [string, string]): Promise<string> => {
    const texts: string[] = [];
    for (const word of [hidden, invented]) {
      const r = await send(await place(), word);
      expect(r.status, r.text).toBe(200);
      const p: BmoPreview = r.json();
      texts.push(still(`${promptOf(p)}\n${(p.pack?.leftOut ?? []).map((l) => `${l.what}: ${l.reason}`).join("\n")}`).replaceAll(word, "(the word)"));
    }
    expect(texts[0]).toBe(texts[1]);
    expect(texts[0]).toContain("(the word)");
    return texts[0]!;
  };

  it.each([
    ["src/vault/README.md", "src/zebra/README.md"],
    ["src/vault/deep/plan.md", "src/zebra/deep/plan.md"],
    ["./src/vault/none.md", "./src/zebra/none.md"],
  ])("as a doc to read: %s is left out in the words for one that is not there", async (hidden, invented) => {
    await both(({ gina }, word) => gina.post("/api/bmo/preview", { task: "ask", text: "What does it say?", refs: ["orders"], docs: [word] }), [hidden.replace("./", ""), invented.replace("./", "")]);
  });

  it.each([
    ["vault", "zebra"],
    ["The vault", "The zebra"],
    ["The  vault", "The  zebra"],
    ["orders--vault", "orders--zebra"],
  ])("as the name of an attached file: %s is listed like any other", async (hidden, invented) => {
    const file = (word: string) => ({ add: [{ local: `/Users/gina/${word}` }] });
    const ask = (who: Client) => who.post("/api/bmo/preview", { task: "ask", text: "What is attached?", refs: ["orders"] });
    await both(
      async ({ gina }, word) => {
        await ok(gina.post("/api/elements/orders/attachments", file(word)));
        return ask(gina);
      },
      [hidden, invented],
    );
    await both(
      async ({ gina }, word) => {
        await ok(gina.post("/api/comments", { kind: "comment", target: { type: "element", id: "orders" }, text: "See the file.", attachments: file(word) }));
        return ask(gina);
      },
      [hidden, invented],
    );
  });

  it.each([
    ["vault", "zebra"],
    ['Ask "The vault"', 'Ask "The zebra"'],
  ])("as the title of their own draft: %s stays", async (hidden, invented) => {
    const inDraft = async ({ gina }: Place, word: string, body: object): Promise<Res> => {
      const { id } = await ok(gina.post("/api/drafts", { title: word, description: `About ${word}` }));
      await ok(gina.at(`draft:${id}`).patch("/api/elements/orders", { description: "Takes an order, and says so." }));
      return gina.at(`draft:${id}`).post("/api/bmo/preview", body);
    };
    const plain = (s: string) => s.replace(/"/g, "");
    for (const body of [{ task: "draft-summary" }, { task: "decision-from-draft" }, { task: "antipattern-review", changes: true, entries: ["list:loop"] }]) {
      const texts: string[] = [];
      for (const word of [hidden, invented]) {
        const r = await inDraft(await place(), word, body);
        expect(r.status, r.text).toBe(200);
        texts.push(still(plain(promptOf(r.json()))).replaceAll(plain(word), "(the word)"));
      }
      expect(texts[0]).toBe(texts[1]);
      if (body.task !== "antipattern-review") expect(texts[0]).toContain("(the word)");
    }
  });
});

describe("the routes a prompt can take", () => {
  it("a command is no route: not in the status, the preview, a run, a planned question or the test", async () => {
    const { dir, as, gina, ada } = await place({}, { real: true });
    const ran = path.join(dir, "ran");
    writeAcceptedSettings(dir, { enabled: true, backend: "command", command: { argv: [process.execPath, "-e", `require("fs").writeFileSync(${JSON.stringify(ran)}, "")`], timeoutSeconds: 20 } });
    expect(await ok(ada.get("/api/bmo"))).toMatchObject({ route: "command", routeReady: { ok: true }, canRun: { ok: true }, canAdmin: true });
    const s = await ok(gina.get("/api/bmo"));
    expect(s).toMatchObject({ route: "none", routeReady: { ok: false, reason: NEEDS_WHOLE }, canRun: { ok: false, reason: NEEDS_WHOLE }, canAdmin: false, settings: null });
    refused(await gina.post("/api/bmo/preview", EXPLAIN), 403, NEEDS_WHOLE);
    refused(await gina.post("/api/bmo/run", { ...EXPLAIN, hash: "0" }), 403, NEEDS_WHOLE);
    refused(await gina.post("/api/bmo/conversations", { task: "ask", text: "Why?" }), 403, NEEDS_WHOLE);
    // The Test needs a permission of the hub, which a guest can hold too.
    setHubPermissions(usersPath(dir), "gina", ["bmo.settings"], projectScopes([{ id: null, root: dir }]));
    const tester = await as("gina");
    expect(await ok(tester.post("/api/bmo/test", { route: "command" }))).toEqual({ route: "command", result: "refused", reason: NEEDS_WHOLE });
    // The status says that it is not the permission that is missing.
    expect(await ok(tester.get("/api/bmo"))).toMatchObject({ canAdmin: false, partial: true, settings: null });
    expect(await ok(ada.get("/api/bmo"))).not.toHaveProperty("partial");
    refused(await tester.put("/api/bmo/settings", { enabled: false }), 403, NEEDS_WHOLE);
    expect(fs.existsSync(ran)).toBe(false);
  });

  it("a handoff can be written, and says for whom; the reply is pasted, never read from the folder", async () => {
    const { dir, ada, gina } = await place();
    const pv: BmoPreview = await ok(gina.post("/api/bmo/preview", { ...EXPLAIN, route: "handoff" }));
    saysNothing(JSON.stringify(pv));
    const offer = await ok(gina.post("/api/bmo/handoff", { ...EXPLAIN, hash: pv.hash }));
    const folder = path.join(dir, BMO_HANDOFF_FOLDER);
    const written = fs.readFileSync(path.join(folder, "prompt.md"), "utf-8");
    saysNothing(written);
    expect(written).toContain(builtFor("Guest"));
    expect(offer.prompt).toBe(written);
    fs.writeFileSync(path.join(folder, "result.json"), ORDERS);
    const r = await gina.post("/api/bmo/handoff/result", EXPLAIN);
    expect(r.status).toBe(403);
    expect(r.json().detail).toContain("paste the reply");
    expect((await ok(gina.post("/api/bmo/handoff/result", { ...EXPLAIN, reply: ORDERS }))).text).toContain("Orders takes an order.");

    // Somebody who sees everything: no such line, and the folder is read as before.
    const own = await ok(ada.post("/api/bmo/preview", { ...EXPLAIN, route: "handoff" }));
    const theirs = await ok(ada.post("/api/bmo/handoff", { ...EXPLAIN, hash: own.hash }));
    expect(theirs.prompt).not.toContain("Built for");
    fs.writeFileSync(path.join(folder, "result.json"), ORDERS);
    await ok(ada.post("/api/bmo/handoff/result", EXPLAIN));
  });

  it("no file on this computer is read for them, and the settings and the not-a-secret list are not theirs to change", async () => {
    const { dir, gina } = await place();
    refused(await gina.post("/api/bmo/preview", { ...EXPLAIN, localFile: path.join(dir, "architecture", "workspace.json") }), 403, NEEDS_WHOLE);
    refused(await gina.put("/api/bmo/settings", { enabled: false }), 403, NEEDS_WHOLE);
    refused(await gina.put("/api/bmo/not-secret", { entries: [] }), 403, NEEDS_WHOLE);
  });

  it("a backup brings no other BMO settings in for them, since those say where everybody's prompts go; for somebody without a rule it does", async () => {
    const { dir, as, ada } = await place();
    const backup = path.join(tmpDir(), "all.dpbackup");
    const pass = "a long enough passphrase";
    await ok(ada.post("/api/credentials", { name: "key", provider: "anthropic", value: "sk-ant-0123456789" }));
    await ok(ada.post("/api/credentials/backup", { to: backup, passphrase: pass }));
    const now = { enabled: true, backend: "direct", provider: "ollama", model: "another" };
    writeSettings(dir, now);
    setHubPermissions(usersPath(dir), "gina", ["credentials", "bmo.settings"], projectScopes([{ id: null, root: dir }]));
    const gina = await as("gina");
    const settings = () => fs.readFileSync(path.join(dir, ".dp", "bmo.json"), "utf-8");
    const before = settings();
    const restore = (who: Client, more = {}) => who.post("/api/credentials/restore", { from: backup, passphrase: pass, ...more });
    const no = await restore(gina);
    refused(no, 403, `This backup replaces the BMO settings. ${NEEDS_WHOLE}`);
    fs.rmSync(path.join(dir, ".dp", "bmo.json"));
    refused(await restore(gina), 403, `This backup adds the BMO settings. ${NEEDS_WHOLE}`);
    fs.writeFileSync(path.join(dir, ".dp", "bmo.json"), before);
    const asked = await restore(ada);
    expect(asked.status, asked.text).toBe(409);
    await ok(restore(ada, { confirm: asked.json().confirm }));
    expect(settings()).toContain('"m"');
    // The same settings are no change of them.
    await ok(restore(gina));
  });

  it("the not-a-secret list leaves out the files and objects that they do not see", async () => {
    const { ada, gina, project } = await place();
    const shown = [{ path: "src/pay.py", key: "TOKEN" }, { path: "object:orders", key: "KEY" }, { pattern: "*_EXAMPLE" }];
    const hidden = [
      { path: "src/vault/keys.ts", key: "TOKEN" },
      { path: "lib/keys/find.ts", key: "K" },
      { path: "object:vault", key: "KEY" },
      { path: "decision:0002", key: "KEY" },
    ];
    const entries = [...shown, ...hidden];
    const all = await ok(ada.put("/api/bmo/not-secret", { entries }));
    expect(all.entries).toHaveLength(entries.length);
    const part = await gina.get("/api/bmo/not-secret");
    saysNothing(part.text);
    expect(new Set(part.json().entries.map((e: object) => JSON.stringify(e)))).toEqual(new Set(shown.map((e) => JSON.stringify(e))));
    const { hidden: set } = sightOf(project, SECRET).see(project);
    expect(entriesSeen(hidden, set)).toEqual([]);
  });
});

describe("in a hub", () => {
  it("the settings are not for a person with a rule in one of the projects; a prompt in that project is of what they see", async () => {
    const { dir: shopDir } = await place();
    const dir = tmpDir();
    initHub(dir, { name: "Hub" });
    fs.cpSync(shopDir, path.join(dir, "shop"), { recursive: true });
    const file = path.join(dir, "hub.json");
    fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, "utf-8")), projects: [{ id: "shop", path: "shop" }] }));
    // Both are architects, who hold the hub's permissions too; gina is a guest in the shop.
    writeTestUsers(dir, [
      { name: "ada", role: "architect" },
      { name: "gina", role: "architect" },
    ]);
    setRole(usersPath(dir), "gina", "guest", "shop", projectScopes(servedProjects(dir)));
    writeSettings(dir, { enabled: true, backend: "direct", provider: "ollama", model: "m" });
    const c = new Client("", {}, createHubApp(dir, { bmoBackend: fakeBackend({}) }).app);
    const [ada, gina] = [await c.as("ada"), await c.as("gina")];

    const whole = await ok(ada.get("/api/bmo"));
    expect(whole).toMatchObject({ canAdmin: true, settings: { model: "m" } });
    expect(whole).not.toHaveProperty("partial");
    expect(await ok(gina.get("/api/bmo"))).toMatchObject({ canAdmin: false, partial: true, settings: null });
    refused(await gina.put("/api/bmo/settings", { enabled: false }), 403, NEEDS_WHOLE);
    expect(await ok(gina.post("/api/bmo/test", { route: "command" }))).toMatchObject({ result: "refused", reason: NEEDS_WHOLE });
    expect((await ok(ada.post("/api/bmo/test", { route: "command" }))).reason).not.toBe(NEEDS_WHOLE);
    const settings = fs.readFileSync(path.join(dir, ".dp", "bmo.json"), "utf-8");
    refused(await gina.header("X-DP-Project", "shop").put("/api/bmo/settings", { enabled: false }), 403, NEEDS_WHOLE);
    expect(fs.readFileSync(path.join(dir, ".dp", "bmo.json"), "utf-8")).toBe(settings);

    const part = await gina.header("X-DP-Project", "shop").post("/api/bmo/preview", { task: "explain", element: "api", lens: "architect" });
    expect(part.status, part.text).toBe(200);
    saysNothing(part.text);
    expect(part.json().builtFor).toBe("Guest");

    // While the roles of a project cannot be read, nobody can tell who has a rule there: it counts as one.
    fs.writeFileSync(path.join(dir, "shop", ".dp", "roles-accepted.json"), "{");
    // It says nothing about these two people, though, so neither is told that they see a part only.
    for (const who of [gina, ada]) {
      const status = await ok(who.get("/api/bmo"));
      expect(status).toMatchObject({ canAdmin: false, settings: null });
      expect(status).not.toHaveProperty("partial");
    }
    refused(await gina.put("/api/bmo/settings", { enabled: false }), 403, NEEDS_WHOLE);
    expect(fs.readFileSync(path.join(dir, ".dp", "bmo.json"), "utf-8")).toBe(settings);
  });
});

describe("in a hub, from a project where the person sees everything", () => {
  /** The shop, where gina is a guest, and another project; the program of the command backend writes the file `ran`. */
  async function hub() {
    const { dir: shopDir } = await place();
    const dir = tmpDir();
    initHub(dir, { name: "Hub" });
    fs.cpSync(shopDir, path.join(dir, "shop"), { recursive: true });
    fs.cpSync(shopDir, path.join(dir, "other"), { recursive: true });
    fs.rmSync(rolesPath(path.join(dir, "other"))); // the same shop, where no role has a list
    const file = path.join(dir, "hub.json");
    const projects = ["shop", "other"].map((id) => ({ id, path: id }));
    fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, "utf-8")), projects }));
    writeTestUsers(dir, [
      { name: "ada", role: "architect" },
      { name: "gina", role: "architect" },
    ]);
    setRole(usersPath(dir), "gina", "guest", "shop", projectScopes(servedProjects(dir)));
    const ran = path.join(dir, "ran");
    writeAcceptedSettings(dir, { enabled: true, backend: "command", command: { argv: [process.execPath, "-e", `require("fs").writeFileSync(${JSON.stringify(ran)}, "")`], timeoutSeconds: 20 } });
    const c = new Client("", {}, createHubApp(dir).app);
    const [ada, gina] = (await Promise.all([c.as("ada"), c.as("gina")])).map((who) => who.header("X-DP-Project", "other")) as [Client, Client];
    return { dir, ran, ada, gina };
  }

  it("no program is started for them there, which could read the other project from its folder", async () => {
    const { ran, ada, gina } = await hub();
    const ask = { task: "explain", element: "web", lens: "architect" };
    expect((await ok(gina.get("/api/state"))).partial).toBeUndefined();
    expect(await ok(ada.get("/api/bmo"))).toMatchObject({ route: "command", canRun: { ok: true }, canAdmin: true });
    expect(await ok(gina.get("/api/bmo"))).toMatchObject({
      route: "none",
      routeReady: { ok: false, reason: NEEDS_WHOLE },
      canRun: { ok: false, reason: NEEDS_WHOLE },
      canAdmin: false,
      partial: true,
      settings: null,
    });
    expect((await ada.post("/api/bmo/preview", ask)).status).toBe(200);
    refused(await gina.post("/api/bmo/preview", ask), 403, NEEDS_WHOLE);
    refused(await gina.post("/api/bmo/run", { ...ask, hash: "0" }), 403, NEEDS_WHOLE);
    expect(await ok(gina.post("/api/bmo/test", { route: "command" }))).toEqual({ route: "command", result: "refused", reason: NEEDS_WHOLE });
    expect(fs.existsSync(ran)).toBe(false);
    // Their own agent gets the prompt of the project that they see, as before.
    await ok(gina.post("/api/bmo/preview", { ...ask, route: "handoff" }));
  });

  it("the settings, which every project shares, are not theirs to change or to accept there", async () => {
    const { dir, ada, gina } = await hub();
    const settings = () => fs.readFileSync(path.join(dir, ".dp", "bmo.json"), "utf-8");
    const before = settings();
    refused(await gina.put("/api/bmo/settings", { enabled: true, backend: "direct", provider: "ollama", model: "mine" }), 403, NEEDS_WHOLE);
    refused(await gina.post("/api/bmo/command/accept", { hash: "0" }), 403, NEEDS_WHOLE);
    expect(settings()).toBe(before);
    await ok(ada.put("/api/bmo/settings", { enabled: false }));
  });
});

describe("stored conversations", () => {
  const LIST = "/api/bmo/conversations";
  const ask = async (who: Client, text: string, conversation = "new"): Promise<string> => {
    const body = { task: "ask", text, refs: ["orders"], conversation };
    const { hash } = await ok(who.post("/api/bmo/preview", body));
    const r = await ok(who.post("/api/bmo/run", { ...body, hash }));
    expect(r.conversation, JSON.stringify(r)).toMatchObject({ stored: true });
    return r.conversation.conversation as string;
  };
  const open = (who: Client, id: string): Promise<BmoConversation> => ok(who.get(`${LIST}/${id}`));
  const change = (dir: string, ...list: string[]) => saveRoles(dir, [...ROLES.filter((r) => r.id !== "guest"), role("guest", ...list)], null);

  it("a turn is there while the role sees what it saw then, and gone, with its title and from the next prompt, when not", async () => {
    const { dir, gina, backend } = await place({ ask: ORDERS });
    const id = await ask(gina, "What did we say of Alpha?");
    const again = await open(gina, id);
    expect(again.title).toBe("What did we say of Alpha?");
    expect(again.turns[0]).toMatchObject({ question: "What did we say of Alpha?", state: "answered" });
    await ask(gina, "And of Beta?", id);
    expect(backend.calls.at(-1)!.user).toContain("Alpha");

    change(dir, "Access: Secret", "Other");
    const r = await gina.get(`${LIST}/${id}`);
    expect(r.text).not.toMatch(/Alpha|Beta|takes an order/);
    expect(r.json()).toMatchObject({
      title: NOT_SHOWN_TITLE,
      next: null,
      turns: [
        { n: 1, question: NOT_SHOWN, notShown: true },
        { n: 2, notShown: true },
      ],
    });
    const list = await gina.get(LIST);
    expect(list.text).not.toMatch(/Alpha|Beta/);
    expect(list.json().conversations).toMatchObject([{ id, title: NOT_SHOWN_TITLE, turns: 2 }]);
    refused(await gina.post("/api/bmo/preview", { conversation: id, turn: 1, again: true }), 409, NOT_SHOWN);

    // A new question in it is asked without what came before, and is there itself.
    await ask(gina, "And of Gamma?", id);
    expect(backend.calls.at(-1)!.user).not.toMatch(/Alpha|Beta/);
    expect((await open(gina, id)).turns).toMatchObject([{ notShown: true }, { notShown: true }, { n: 3, question: "And of Gamma?" }]);

    // With the first list again the first two are back; with none, all of them.
    change(dir, "Access: Secret");
    expect((await open(gina, id)).turns).toMatchObject([{ n: 1, question: "What did we say of Alpha?" }, { n: 2 }, { n: 3, notShown: true }]);
    change(dir);
    const all = await open(gina, id);
    expect(all.title).toBe("What did we say of Alpha?");
    expect(all.turns.map((t) => t.question)).toEqual(["What did we say of Alpha?", "And of Beta?", "And of Gamma?"]);
    await ok(gina.delete(`${LIST}/${id}`));
  });

  it("what was asked with no rule is not shown with one; the file has no word of a rule for a person without one", async () => {
    const { dir, as, fred } = await place({ ask: ORDERS });
    const again = (role: string) => (becomes(dir, "fred", role), as("fred"));
    const id = await ask(fred, "What is in the vault?");
    const folder = path.join(dir, ".dp", "bmo", "conversations");
    const stored = fs.readdirSync(folder, { recursive: true, encoding: "utf-8" }).find((f) => f.endsWith(".json"))!;
    expect(JSON.parse(fs.readFileSync(path.join(folder, stored), "utf-8")).conversation.turns[0]).not.toHaveProperty("sight");
    const less = await again("guest");
    const r = await less.get(`${LIST}/${id}`);
    saysNothing(r.text);
    expect(r.json().turns).toEqual([{ n: 1, kind: "ask", state: "answered", question: NOT_SHOWN, notShown: true }]);
    saysNothing((await less.get(LIST)).text);
    expect((await open(await again("full"), id)).turns).toMatchObject([{ question: "What is in the vault?", state: "answered" }]);
    expect((await (await again("guest")).delete(`${LIST}/${id}`)).status, "they can delete it").toBe(200);
  });

  it("a part that is hidden later takes the turns of its version with it", async () => {
    const { project, gina } = await place({ ask: ORDERS });
    const id = await ask(gina, "What does an order need?");
    project.edit((ws, sc) => updateElement(ws, sc, "orders", { tags: { Access: "Secret" } }));
    expect((await gina.get(`${LIST}/${id}`)).text).not.toMatch(/orders|takes an order/i);
  });

  it("a turn of a draft that is gone is not shown, and the others are", async () => {
    const { ada, gina } = await place({ ask: ORDERS });
    const { id: draft } = await ok(ada.post("/api/drafts", { title: "Small" }));
    const id = await ask(gina.at(`draft:${draft}`), "What is new?");
    expect((await open(gina, id)).turns).toMatchObject([{ question: "What is new?" }]);
    await ok(ada.delete(`/api/drafts/${draft}`));
    expect((await open(gina, id)).turns).toMatchObject([{ notShown: true }]);
  });

  it("the turns of a split question are planned, kept and planned again for the role that sees them", async () => {
    const { dir, project, gina } = await place({ ask: ORDERS });
    const parts = ["api", "web", "orders", "payments", "page"];
    project.edit((ws, sc) => parts.forEach((id) => updateElement(ws, sc, id, { description: `What ${id} is for. `.repeat(200) })));
    writeSettings(dir, { enabled: true, backend: "direct", provider: "ollama", model: "m", contextWindows: { "ollama/m": 8192 } });
    const r = await gina.post(LIST, { task: "ask", text: "How does it all fit?", refs: parts, lens: "architect" });
    expect(r.status, r.text).toBe(201);
    saysNothing(r.text);
    const conv = r.json() as BmoConversation;
    expect(conv.next).toBe(1);
    const n = conv.turns.length;
    change(dir, "Access: Secret", "Other");
    const shown = await open(gina, conv.id);
    // One line for all the turns of the question.
    expect(shown).toMatchObject({ next: null, turns: [{ n: 1, notShown: true }] });
    expect(shown.turns).toHaveLength(1);
    expect((await ok(gina.get(LIST))).conversations).toMatchObject([{ turns: n, waiting: 0 }]);
    refused(await gina.post(`${LIST}/${conv.id}/plan`, {}), 409, NOT_SHOWN);
    refused(await gina.post("/api/bmo/preview", { conversation: conv.id, turn: 1 }), 409, NOT_SHOWN);
  });

  it("a file from before Wave 19 opens, and its fields are those it had", async () => {
    const { dir } = await place();
    const store = new ConversationStore({ projectRoot: dir, owner: "local" });
    const { id } = store.create({ task: "ask", title: "Old", version: "main", turns: [{ n: 1, kind: "ask", state: "waiting", selectors: { task: "ask", text: "Old?" }, version: "main" }] });
    expect(store.get(id)!.turns[0]).not.toHaveProperty("sight");
    expect(() => store.create({ task: "ask", title: "Odd", version: "main", turns: [{ n: 1, kind: "ask", state: "waiting", selectors: { task: "ask", text: "Odd?" }, sight: "vault" }] })).toThrow(
      /does not keep/,
    );
  });
});

describe("find, context and the fixed commands", () => {
  const line = (who: Client, text: string): Promise<Res> => who.get("/api/bmo/command", { line: text });

  it("find has no hidden object, note, decision or comment target", async () => {
    const { ada, gina } = await place();
    const [all, part] = [await ada.get("/api/find", { q: "vault keys big enough many", limit: "50" }), await gina.get("/api/find", { q: "vault keys big enough many", limit: "50" })];
    expect(all.text).toMatch(HIDDEN);
    // The query is the person's own word, and the help docs are dp's.
    const hits = part.json().hits.filter((h: { kind: string }) => h.kind !== "doc");
    saysNothing(JSON.stringify(hits));
    expect(hits).toMatchObject([{ kind: "comment", title: `question by ada about ${HIDDEN_TARGET}`, snippet: "How many are there?" }]);
  });

  it("find counts only what the person sees, of the model and of the files, however much is asked for", async () => {
    const { ada, gina } = await place();
    const ask = async (who: Client, q: string, more: Record<string, string> = {}): Promise<FindResponse> => ok(who.get("/api/find", { q, files: "all", ...more }));
    // All that has these words is hidden, but for one comment whose target is.
    const words = "vault keys big enough many";
    const [all, part] = [await ask(ada, words), await ask(gina, words)];
    const { doc: _, ...counts } = part.counts;
    expect(counts).toEqual({ comment: 1 });
    expect(Object.values(all.counts).reduce((n, x) => n + x, 0)).toBeGreaterThan(Object.values(part.counts).reduce((n, x) => n + x, 0));
    for (const kind of FIND_KINDS) {
      const one = await ask(gina, words, { kinds: kind, limit: "1000" });
      expect(one.hits.length, kind).toBe(part.counts[kind] ?? 0);
    }
    // A file of a hidden part is neither listed nor counted.
    const [seen, closed] = [(await ask(ada, "openVault")).files, (await ask(gina, "openVault")).files];
    expect(seen.files.map((f) => f.name)).toContain("src/vault/keys.ts");
    expect(closed.files.filter((f) => f.path)).toEqual([]);
    saysNothing(JSON.stringify(closed));
  });

  it("notes: a thread about something hidden, or gone, says neither which", async () => {
    const { ada, gina, dir, project } = await place();
    expect((await line(ada, "notes")).text).toContain("about keys");
    const part = await line(gina, "notes");
    saysNothing(part.text);
    expect(part.text).toContain(`about ${HIDDEN_TARGET}`);
    expect(part.text).toContain("about orders");
    new CommentStore(commentsPath(dir)).add({ kind: "comment", target: { type: "element", id: "customer" }, text: "Gone soon", author: "ada" });
    await ok(ada.delete("/api/elements/customer"));
    project.reloadIfChanged();
    const gone = (await line(gina, "notes")).json().lines.filter((l: { text: string }) => l.text.includes(HIDDEN_TARGET));
    expect(gone).toHaveLength(2);
    expect((await line(ada, "notes")).text).toContain("about customer");
  });

  it.each([
    ["show NAME", "show"],
    ["notes NAME", "notes"],
    ["decisions about NAME", "decisions"],
  ])("%s: hidden and made up read alike", async (command) => {
    const { gina } = await place();
    for (const name of ["vault", "The vault", "orders--vault", "components-vault"]) {
      const [hidden, invented] = [await line(gina, command.replace("NAME", name)), await line(gina, command.replace("NAME", "zebra"))];
      expect(hidden.text.replaceAll(name, "zebra")).toBe(invented.text);
    }
  });

  it("where finds nothing in a closed file, and names none", async () => {
    const { ada, gina } = await place();
    expect((await line(ada, "where openVault")).text).toContain("src/vault/keys.ts");
    const [hidden, invented] = [await line(gina, "where openVault"), await line(gina, "where openZebra")];
    expect(hidden.text.replaceAll("openVault", "openZebra")).toBe(invented.text);
    const mask = await line(gina, "where mask");
    expect(mask.text).toContain("a/common/masking.py");
    saysNothing(mask.text);
  });

  it("the context pack is the prompt's, says for whom, and answers a hidden target as one that is not there", async () => {
    const { ada, gina } = await place();
    // What a full pack has of the vault, where it has something: the lens of an explanation shows no code, and a line holds little.
    const full: Record<string, string[]> = { api: ["review", "code"], "containers-shop": ["explain", "review", "code"], "page--orders": [], shop: ["explain", "review", "code"] };
    for (const [target, says] of Object.entries(full))
      for (const kind of ["explain", "review", "code"]) {
        const q = { target, for: kind };
        const [all, part, json] = [await ada.get("/api/context", q), await gina.get("/api/context", q), await gina.get("/api/context", { ...q, format: "json" })];
        if (says.includes(kind)) expect(all.text, `${target} ${kind}`).toMatch(HIDDEN);
        expect(all.text).not.toContain("Built for");
        saysNothing(part.text, `${target} ${kind}`);
        expect(part.text).toContain(builtFor("Guest"));
        saysNothing(json.text);
        expect(json.json().builtFor).toBe("Guest");
      }
    for (const target of ["vault", "orders--vault", "components-vault", "flow-unlock", "The keys"]) {
      const [hidden, invented] = [await gina.get("/api/context", { target }), await gina.get("/api/context", { target: "zebra" })];
      expect([hidden.status, hidden.text.replaceAll(target, "zebra")]).toEqual([invented.status, invented.text]);
    }
  });

  it("a person whose role has no list gets byte for byte what the architect gets", async () => {
    const { ada, fred } = await place();
    for (const url of ["find?q=vault+order", "context?target=api&for=code", "context?target=containers-shop&for=review", "bmo/command?line=notes", "bmo/command?line=show+vault", "bmo/not-secret"]) {
      const [a, b] = [await fred.get(`/api/${url}`), await ada.get(`/api/${url}`)];
      expect([a.status, a.text], url).toEqual([b.status, b.text]);
    }
    expect({ ...(await ok(fred.get("/api/bmo"))), canAdmin: true, settings: null }).toEqual({ ...(await ok(ada.get("/api/bmo"))), settings: null });
  });
});

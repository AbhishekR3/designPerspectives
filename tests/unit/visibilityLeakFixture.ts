/** A project whose hidden parts carry words that stand nowhere else, with a git history, drafts, code, comments, reviews, files and stored BMO chats, and a request for every route, for the tests that look for one of those words in what a restricted person gets (Wave 19). */

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { citedAnswer, fakeBackend } from "../../src/assistant/fakeBackend.js";
import { writeNotSecret } from "../../src/assistant/notSecret.js";
import { writeSettings } from "../../src/assistant/settings.js";
import { createDecision } from "../../src/core/decisions.js";
import { createFlow, updateFlow } from "../../src/core/flows.js";
import * as ops from "../../src/core/modelEdits.js";
import { initProject, Project } from "../../src/core/project.js";
import { presetRoles, saveRoles } from "../../src/core/roles.js";
import type { Obj } from "../../src/core/util.js";
import type { Workspace } from "../../src/core/workspace.js";
import type { ServerOptions } from "../../src/server/app.js";
import type { ContractsResponse } from "../../src/shared/types.js";
import { PROJECT_PERMISSIONS, type RoleDef } from "../../src/shared/permissions.js";
import { Client, writeTestUsers, type Res } from "./helpers.js";

/** Every word of a hidden part begins with it, and nothing else in the project has it. */
export const WORD = /zqx/i;

/** What `nina` cannot see: a value of a tag group, and a plain tag. */
export const CANNOT_SEE = ["Data class: Restricted", "confidential"];

/** A role with every permission that a role can have: what it lacks comes from its list alone. */
export const everything = (id: string, cannotSee: string[] = []): RoleDef => ({ id, name: `Role ${id}`, permissions: [...PROJECT_PERMISSIONS], defaultLens: "architect", cannotSee });

export const ROLES: RoleDef[] = [...presetRoles(), everything("partner", CANNOT_SEE), everything("full")];
export const USERS = [
  { name: "arch", role: "architect" },
  { name: "nina", role: "partner" },
  { name: "fred", role: "full" },
];

const DAY = "2026-12-20";

/** A folder that stays until `drop` is called: helpers.ts takes away what `tmpDir` made after each test. */
export function keptDir(): { dir: string; drop: () => void } {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "dp-leak-")));
  return { dir, drop: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

export const copyOf = (from: string, to: string): string => {
  fs.cpSync(from, to, { recursive: true, preserveTimestamps: true, verbatimSymlinks: true });
  return to;
};

const GIT = ["-c", "user.name=Arch", "-c", "user.email=arch@example.com", "-c", "commit.gpgsign=false", "-c", "core.hooksPath=/dev/null"];
const monthAgo = Date.now() - 30 * 86_400_000;
let minute = 0;
/** git in the project, each call a minute later than the one before, so a log has one order; within the days that backtracking looks at. */
export function git(dir: string, ...args: string[]): string {
  const at = new Date(monthAgo + minute++ * 60_000).toISOString();
  const env = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_AUTHOR_DATE: at, GIT_COMMITTER_DATE: at };
  return execFileSync("git", [...GIT, ...args], { cwd: dir, encoding: "utf-8", stdio: ["ignore", "pipe", "pipe"], env });
}

export function write(root: string, files: Record<string, string>): void {
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), text);
  }
}

// ------------------------------------------------------------------ the project

/** An OpenAPI file with one operation that answers with one field. */
const apiFile = (path: string, method: string, field: string): string =>
  JSON.stringify({
    openapi: "3.0.0",
    paths: { [path]: { [method]: { responses: { 200: { content: { "application/json": { schema: { type: "object", properties: { [field]: { type: "number" } } } } } } } } } },
  });
const OPEN_FILES: Record<string, string> = {
  "README.md": "# The shop\n\nIt sells things.\n",
  "src/web/page.ts": 'import { take } from "../api/orders/take";\nexport const page = () => take();\n',
  "src/api/orders/take.ts": 'import { pay } from "../payments/pay";\nexport function take() {\n  return pay();\n}\n',
  "src/api/payments/pay.ts": 'import { zqxOpenDoor } from "../../zqxvault/zqxfile";\nexport function pay() {\n  return 1;\n}\n'.replace(/^.*zqx.*\n/, ""),
  "src/loose/loose.ts": "export const loose = 1;\n",
  "package.json": '{ "name": "shop", "dependencies": { "left": "1.0.0" } }\n',
  "src/api/api.json": apiFile("/orders", "get", "total"),
};
/** What a hidden part writes and a visible one reads (contracts, Wave 13): its schema is in a hidden folder. */
const orderSchema = (...fields: string[]): string => JSON.stringify({ type: "object", properties: Object.fromEntries(fields.map((f) => [f, { type: "string" }])) });
const ORDER_SCHEMA = "src/zqxvault/zqxorder.json";
/** Only the hidden parts hold these. */
const CLOSED_FILES: Record<string, string> = {
  [ORDER_SCHEMA]: orderSchema("zqxfield", "zqxgonefield"),
  "src/zqxvault/zqxapi.json": apiFile("/zqxendpoint", "post", "zqxanswerfield"),
  "src/zqxvault/zqxfile.ts": 'import { take } from "../api/orders/take";\nexport function zqxOpenDoor() {\n  return "zqxinsidetext" + take();\n}\n',
  "src/zqxvault/zqxkeysfile.ts": 'import { zqxOpenDoor } from "./zqxfile";\nexport class ZqxKeyRing {}\nexport const ring = zqxOpenDoor();\n',
  "src/zqxsign.ts": "export const zqxSignature = 1;\n",
  "src/zqxlate/zqxlatefile.ts": "export const zqxLateThing = 1;\n",
  "src/zqxvault/package.json": '{ "name": "zqxpackage", "dependencies": { "zqxdependency": "1.0.0" } }\n',
};

const tagged = (ws: Workspace, id: string, tag: string): void => {
  const el = ops.buildIndex(ws).el(id);
  el.tags = [el.tags, tag].filter(Boolean).join(",");
};

/** The pinned diagrams, more than a card of the home page has room for: open ones, and one of each kind that is hidden. */
const PINNED = [
  ...["landscape", "containers-shop", "components-api", "code-orders", "connector-page--orders", "flow-buy"],
  ...["containers-zqxledgerid", "components-zqxvaultid", "components-zqxlateid", "code-zqxkeysid", "connector-payments--zqxkeysid", "flow-zqxflowtitle"],
];

/** The first version: `zqxlateid` has no hidden tag yet, and words that it lost since. */
function firstModel(p: Project): void {
  p.edit((ws, sc, decisions) => {
    sc.tagGroups.push({ name: "Data class", values: ["Open", "Restricted"].map((name) => ({ name, color: "#aabbcc" })) });
    sc.characteristics = ["Security", "Scalability"].map((name) => ({ name, description: `How ${name.toLowerCase()} it is` }));
    const el = (kind: string, id: string, name: string, parentId?: string, patch: Obj = {}): void => {
      ops.createElement(ws, { kind, id, name, parentId });
      ops.updateElement(ws, sc, id, patch);
    };
    el("person", "customer", "Customer", undefined, { description: "Buys things" });
    el("softwareSystem", "shop", "Shop", undefined, { description: "Sells things", owner: "Team Shop" });
    el("container", "web", "Web site", "shop", { technology: ["React"], codePaths: ["src/web"], tags: { "Data class": "Open" }, characteristics: [{ name: "Security", rating: 3, target: 4 }] });
    el("component", "page", "Page", "web");
    el("container", "api", "API", "shop", { technology: ["Node"], codePaths: ["src/api"], cost: [{ item: "Server", monthly: 20 }], data: [{ name: "orders", kind: "table" }] });
    el("component", "orders", "Orders", "api", { codePaths: ["src/api/orders"], keyCode: [{ path: "src/api/orders/take.ts", name: "take" }], notes: "Takes an order" });
    el("component", "payments", "Payments", "api", { codePaths: ["src/api/payments"] });
    el("softwareSystem", "bank", "Bank", undefined, { external: true });

    el("container", "zqxvaultid", "ZQXvaultname", "shop", {
      description: "ZQXvaultdescription",
      technology: ["ZQXvaulttech"],
      owner: "ZQXvaultowner",
      notes: "ZQXvaultnotes",
      details: [{ title: "ZQXdetailtitle", columns: ["ZQXdetailcolumn"], rows: [["ZQXdetailvalue"]] }],
      usage: [{ users: "ZQXusers", frequency: "daily" }],
      tradeoffs: [{ kind: "risk", text: "ZQXtradeoff" }],
      links: [{ label: "ZQXlinklabel", url: "https://example.com/zqxlinkurl" }],
      runUrl: "http://zqxrunhost.example:9000",
      otelService: "zqxotelservice",
      url: "https://example.com/zqxvaulturl",
      codePaths: ["src/zqxvault"],
      keyCode: [{ path: "src/zqxvault/zqxfile.ts", name: "zqxOpenDoor", note: "ZQXpinnote" }],
      characteristics: [{ name: "Security", rating: 2, target: 5, note: "ZQXratingnote" }],
      cost: [{ item: "ZQXcostitem", monthly: 1234 }],
      data: [{ name: "zqxtable", kind: "table", description: "ZQXtabledescription", owner: "ZQXtableowner" }],
      sensitive: [{ item: "zqxsensitivefield", level: "restricted" }],
      tags: { "Data class": "Restricted" },
    });
    el("component", "zqxkeysid", "ZQXkeysname", "zqxvaultid", { description: "ZQXkeysdescription", codePaths: ["src/zqxvault/zqxkeysfile.ts"] });
    el("container", "zqxlateid", "ZQXlatename", "shop", { description: "ZQXlateoldwords", codePaths: ["src/zqxlate"] });
    el("softwareSystem", "zqxledgerid", "ZQXledgername", undefined, { description: "ZQXledgerdescription" });
    tagged(ws, "zqxledgerid", "confidential");
    tagged(ws, "zqxledgerid", "ZQXplaintag");
    el("container", "zqxbooksid", "ZQXbooksname", "zqxledgerid");
    el("component", "zqxpagesid", "ZQXpagesname", "zqxbooksid");

    const line = (sourceId: string, destinationId: string, description: string, patch: Obj = {}): string => {
      const id = ops.createRelationship(ws, { sourceId, destinationId, description });
      ops.updateRelationship(ws, id, patch);
      return id;
    };
    const opens = line("customer", "page", "Opens");
    // A visible line whose second stage is a hidden part: the stage's own name is the line's.
    const asks = line("page", "orders", "Asks", {
      technology: ["HTTPS"],
      endpoints: [{ method: "GET", path: "/orders" }],
      contract: [{ kind: "openapi", file: "src/api/api.json", direction: "response" }],
      stages: [{ name: "Check" }, { name: "Look up", elementId: "zqxkeysid" }, { name: "Send", elementId: "bank" }],
    });
    line("orders", "payments", "Hands over", { dataAccess: [{ asset: "orders", ops: "CR" }] });
    const pays = line("payments", "bank", "Pays", { technology: ["HTTPS"], example: '{"visible": true}' });
    const locks = line("payments", "zqxkeysid", "ZQXlinedescription", {
      technology: ["ZQXlinetech"],
      notes: "ZQXlinenotes",
      example: '{"zqxsample": 1}',
      format: "zqxformat",
      endpoints: [{ method: "POST", path: "/zqxendpoint" }],
      contract: [{ kind: "openapi", file: "src/zqxvault/zqxapi.json" }],
      codePaths: ["src/zqxsign.ts"],
      condition: { flag: "zqxflag", text: "ZQXconditiontext" },
      stages: [{ name: "ZQXstagename", description: "ZQXstagedescription" }],
      sensitive: [{ item: "zqxlinefield", level: "restricted" }],
    });
    line("orders", "zqxvaultid", "ZQXwrites", { dataAccess: [{ asset: "zqxtable", ops: "CRU" }] });
    line("zqxkeysid", "bank", "ZQXtells");
    // A visible relationship ("Hands over") reads what this one writes: what is said of its contract is said on that one.
    line("zqxkeysid", "payments", "ZQXfills", { dataAccess: [{ asset: "orders", ops: "U" }], contract: [{ kind: "jsonschema", file: ORDER_SCHEMA, direction: "data" }] });
    line("web", "zqxlateid", "ZQXreads");
    line("api", "zqxledgerid", "ZQXbooks");
    line("zqxpagesid", "zqxkeysid", "ZQXbetween");

    updateFlow(ws, createFlow(ws, "Buy", "How a thing is bought"), {
      steps: [
        { relationshipId: opens, description: "Opens the page" },
        { relationshipId: locks, description: "ZQXstepdescription", example: '{"zqxstepsample": 2}' },
        { relationshipId: asks, description: "Asks for it", example: '{"third": 3}' },
        { relationshipId: pays, description: "Pays for it", example: '{"fourth": 4}' },
      ],
    });
    updateFlow(ws, createFlow(ws, "ZQXflowtitle", "ZQXflowdescription"), { steps: [{ relationshipId: locks, description: "ZQXlonelystep" }] });

    const decide = (title: string, affects: string[], more: Obj = {}): string =>
      createDecision(decisions, { title, affects, status: "accepted", date: DAY, context: `Why: ${title}`, decision: `We do: ${title}`, ...more }, { characteristics: ["Security", "Scalability"] });
    decide("Use an API", ["api"], { compliance: "Checked by `structure/cycle`." });
    decide("ZQXdecisiontitle", ["zqxvaultid"], {
      supersedes: ["0001"],
      context: "ZQXdecisioncontext",
      consequences: "ZQXdecisionconsequences",
      compliance: "ZQXcompliance: `structure/cycle`",
      tags: ["zqxdecisiontag"],
      deciders: ["ZQXdecider"],
      alternatives: [{ name: "ZQXalternative", whyNot: "ZQXwhynot" }],
      triggers: [{ text: "ZQXtrigger" }],
      impacts: ["Security:+1"],
    });
    decide("ZQXsecondtitle", ["zqxkeysid"], { links: [{ kind: "web", title: "ZQXdeclinktitle", target: "https://example.com/zqxdeclink" }] });
    // Visible, and it takes the place of a hidden one, and points into a hidden folder.
    decide("Pay with cards", ["payments"], {
      supersedes: ["0003"],
      links: [
        { kind: "code", title: "The code", target: "src/zqxvault/zqxfile.ts" },
        { kind: "code", title: "The other code", target: "src/api/payments/pay.ts" },
      ],
    });
    decide("Keep it small", []);
    for (const key of PINNED) ops.setPinned(sc, key, true);
  });
}

/** The ID of a draft as `nina`'s lists give it, beside the one on disk. */
export interface DraftIds {
  /** From before the hidden tag of `zqxlateid`; it changes that part and plans a closed file. */
  before: string;
  /** Takes the hidden tag off. */
  untags: string;
  /** Changes and plans only what everybody sees. */
  plain: string;
  /** Nina's own. */
  hers: string;
}

export interface LeakPlace {
  dir: string;
  /** Sees everything; so does `fred`, whose role has every permission and an empty list. */
  arch: Client;
  fred: Client;
  nina: Client;
  ids: LeakIds;
  /** Signed out, on the same server. */
  base: Client;
}

/** What the requests name. */
export interface LeakIds {
  drafts: DraftIds;
  /** Commits, the oldest first; `first` is tagged v1. */
  commits: { first: string; tag: string; plain: string };
  files: { closed: string; open: string };
  threads: { closed: string; open: string; reply: string };
  items: { closed: string; open: string };
  reviews: { closed: string; mixed: string };
  stickies: { closed: string; open: string };
  findings: { closed: string[]; open: string[] };
  /** What each relationship uses of a contract; `isHidden`: the contract is on a hidden one, also where the one that uses it is not. */
  contracts: { id: string; hash: string | null; line: string; isHidden: boolean }[];
  /** The stored chat that a person had before their role got its list. */
  conversations: Record<"arch" | "nina", string>;
}

async function good(p: Promise<Res>): Promise<any> {
  const r = await p;
  if (r.status < 200 || r.status > 299) throw new Error(`The fixture was refused: ${r.status} ${r.text}`);
  return r.json();
}

/** What BMO says to everything that is asked with a direct run. */
export const backend = () => fakeBackend({ ask: citedAnswer([{ text: "Orders takes an order.", cites: [{ kind: "model", ref: "orders" }] }]) });

export const serve = (dir: string, opts: ServerOptions = {}): Client => new Client(dir, { bmoBackend: backend(), fetch: () => Promise.reject(new Error("There is no network here.")), ...opts });

/** Make the project in `dir`, with sign-in on: what `arch` and `nina` did is done through the API. */
export async function leakProject(dir: string): Promise<LeakIds> {
  initProject(dir, { name: "The shop" });
  firstModel(new Project(dir));
  write(dir, { ...OPEN_FILES, ...CLOSED_FILES, ".gitignore": ".dp/\n" });
  // Nobody has a list yet: the first chat of nina is from then.
  saveRoles(dir, [...presetRoles(), everything("partner"), everything("full")], null);
  writeTestUsers(dir, USERS);
  writeSettings(dir, { enabled: true, backend: "direct", provider: "ollama", model: "m" });
  git(dir, "init", "-q", "-b", "main", "--template=");
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", "ZQXsubjectone and the rest");
  git(dir, "tag", "v1");
  const first = git(dir, "rev-parse", "HEAD").trim();

  const base = serve(dir);
  const [arch, nina] = [await base.as("arch"), await base.as("nina")];

  const chat = async (who: Client): Promise<string> => {
    const body = { task: "ask", text: "What is a ZQXoldquestion?", refs: ["orders"], conversation: "new" };
    const { hash } = await good(who.post("/api/bmo/preview", body));
    return (await good(who.post("/api/bmo/run", { ...body, hash }))).conversation.conversation as string;
  };
  const conversations = { arch: await chat(arch), nina: await chat(nina) };

  // A draft from before the tag.
  const draft = async (who: Client, title: string, description: string, change: (at: Client) => Promise<unknown>): Promise<string> => {
    const { id } = await good(who.post("/api/drafts", { title, description }));
    await change(who.at(`draft:${id}`));
    return id as string;
  };
  const before = await draft(arch, "ZQXdrafttitle", "ZQXdraftdescription", async (at) => {
    await good(at.patch("/api/elements/zqxlateid", { description: "ZQXdraftwords" }));
    await good(at.patch("/api/elements/web", { description: "The page people open" }));
    await good(at.post("/api/code/file", { path: "src/zqxvault/zqxplanned.ts", content: "export const zqxPlannedText = 1;\n" }));
    await good(at.post("/api/code/file", { path: "src/api/orders/more.ts", content: "export const more = 1;\n" }));
  });
  await good(arch.patch(`/api/drafts/${before}`, { branch: "zqxdraftbranch", link: "https://example.com/zqxdraftlink" }));

  // The tag, and other words than before.
  new Project(dir).edit((ws, sc) => {
    ops.updateElement(ws, sc, "zqxlateid", { description: "ZQXlatenewwords" });
    tagged(ws, "zqxlateid", "Confidential");
  });
  git(dir, "add", "-A", "--", "architecture/workspace.json", "architecture/designperspectives.json", "architecture/decisions");
  git(dir, "commit", "-q", "-m", "ZQXsubjecttwo gets its tag");
  const tag = git(dir, "rev-parse", "HEAD").trim();
  await good(arch.patch("/api/elements/web", { description: "The page people see" }));
  git(dir, "commit", "-q", "-a", "-m", "Describe the web site");
  const plain = git(dir, "rev-parse", "HEAD").trim();

  // The list of the partner, from now on.
  saveRoles(dir, ROLES, null);

  const untags = await draft(arch, "ZQXuntagtitle", "", (at) => good(at.patch("/api/elements/zqxvaultid", { tags: { "Data class": "Open" } })));
  const plainDraft = await draft(arch, "Search box", "A box to search in", async (at) => {
    await good(at.post("/api/elements", { kind: "component", name: "Search", parentId: "web" }));
    await good(at.post("/api/code/file", { path: "src/web/search.ts", content: "export const search = 1;\n" }));
  });
  const hers = await draft(nina, "Nina tries", "Her own", (at) => good(at.patch("/api/elements/orders", { description: "Takes each order" })));

  const sticky = async (key: string, on: string | undefined, text: string): Promise<string> =>
    (await good(arch.post(`/api/diagrams/${key}/stickies`, { text, x: 40, y: 40, ...(on ? { on } : {}) }))).id as string;
  const stickies = { closed: await sticky("containers-shop", "zqxvaultid", "ZQXstickytext"), open: await sticky("containers-shop", "web", "Look at the page") };
  await sticky("components-zqxvaultid", undefined, "ZQXstickyinside");

  const upload = async (text: string, name: string): Promise<string> => (await good(arch.upload(text, name))).hash as string;
  const files = { closed: await upload("ZQXfiletext", "zqxfilename.txt"), open: await upload("What is open", "open.txt") };
  await good(arch.post("/api/elements/zqxvaultid/attachments", { add: [{ hash: files.closed, name: "zqxfilename.txt" }, { local: "/tmp/zqxlocalfile.txt" }] }));
  await good(arch.post("/api/elements/web/attachments", { add: [{ hash: files.open, name: "open.txt" }] }));

  // The words of a comment are never hidden; what it is about is.
  const thread = async (target: Obj, text: string, more: Obj = {}): Promise<string> => (await good(arch.post("/api/comments", { kind: "question", target, text, ...more }))).id as string;
  const threads = {
    closed: await thread({ type: "element", id: "zqxvaultid" }, "Who looks after this one?"),
    open: await thread({ type: "element", id: "web" }, "Is the page fast?"),
    reply: "",
  };
  threads.reply = ((await good(arch.post(`/api/comments/${threads.open}/replies`, { text: "It is." }))).replies as { id: string }[])[0]!.id;
  await thread({ type: "diagram", id: "components-zqxvaultid" }, "Is this all?");
  await thread({ type: "relationship", id: "payments--zqxkeysid" }, "How often?");
  await thread({ type: "diagram", id: "containers-shop" }, "Too many boxes?", { position: { x: 5, y: 5 }, anchor: { id: "zqxvaultid", dx: 1, dy: 1 } });

  const item = async (id: string | null, text: string): Promise<string> =>
    (await good(arch.post("/api/checklist", { kind: "task", text, ...(id ? { target: { type: "element", id } } : {}) }))).id as string;
  const items = { closed: await item("zqxvaultid", "ZQXitemtext"), open: await item("web", "Look at the page") };
  await good(arch.patch(`/api/checklist/${items.closed}`, { answer: "ZQXitemanswer" }));

  const review = async (scope: Obj, more: Obj): Promise<any> => good(arch.post("/api/reviews", { scope, list: false, ...more }));
  const ofVault = await review({ type: "element", id: "zqxvaultid" }, { list: true });
  await good(arch.patch(`/api/checklist/${ofVault.rows[0].item.id}`, { verdict: "present", answer: "ZQXreviewnote" }));
  const mixed = await review({ type: "project" }, { decisions: ["0002", "0004", "0005"] });
  const reviews = { closed: ofVault.review.id as string, mixed: mixed.review.id as string };

  // Every contract is checked, and then the hidden one that a visible relationship uses changes.
  const uses = async (): Promise<LeakIds["contracts"]> =>
    ((await good(arch.get("/api/contracts"))) as ContractsResponse).contracts.flatMap((c) =>
      c.items.map((i) => ({ id: i.id, hash: i.hash, line: i.consumer.relationshipId, isHidden: WORD.test(c.ref.file ?? "") })),
    );
  for (const { line, id, hash } of await uses()) await good(arch.post("/api/contracts/checked", { relationshipId: line, items: [{ id, hash }] }));
  write(dir, { [ORDER_SCHEMA]: orderSchema("zqxfield", "zqxnewfield") });
  const contracts = await uses();

  // Acknowledge a finding of a hidden part, and one of a visible part.
  const found = (await good(arch.get("/api/findings"))).findings as { id: string }[];
  const inHidden = (f: (typeof found)[number]): boolean => WORD.test(JSON.stringify(f));
  const findings = { closed: found.filter(inHidden).map((f) => f.id), open: found.filter((f) => !inHidden(f)).map((f) => f.id) };
  await good(arch.post("/api/findings/acknowledge", { finding: findings.closed[0], reason: "ZQXackreason" }));

  await good(arch.post("/api/import/scan", {}));
  writeNotSecret(dir, [
    { path: "src/zqxvault/zqxfile.ts", key: "zqxsecretkey" },
    { path: "src/web/page.ts", key: "pageKey" },
  ]);
  const kv = (key: string, stringValue: string) => ({ key, value: { stringValue } });
  const span = {
    traceId: "4bf92f3577b34da6a3ce929d0e0e4736",
    spanId: "00f067aa0ba902b7",
    name: "GET /zqxspan",
    startTimeUnixNano: "1700000000000000000",
    endTimeUnixNano: "1700000001000000000",
    attributes: [],
  };
  write(dir, { "traces/t.json": JSON.stringify({ resourceSpans: [{ resource: { attributes: [kv("service.name", "zqxtraceservice")] }, scopeSpans: [{ spans: [span] }] }] }) });

  return { drafts: { before, untags, plain: plainDraft, hers }, commits: { first, tag, plain }, files, threads, items, reviews, stickies, findings, contracts, conversations };
}

export async function signIn(dir: string, ids: LeakIds, base = serve(dir)): Promise<LeakPlace> {
  return { dir, ids, base, arch: await base.as("arch"), fred: await base.as("fred"), nina: await base.as("nina") };
}

// ------------------------------------------------------------------ the requests

/** One request of the walk: `what` says it in a failure, `write` is a request that changes something. */
export interface Ask {
  method: string;
  url: string;
  body?: unknown;
}

/** What the paths and parameters name: `seen` what everybody sees, `hidden` only what `nina` cannot see, `invented` nothing at all. */
export interface Names {
  element: string[];
  line: string[];
  diagram: string[];
  decision: string[];
  draft: string[];
  file: string[];
  folder: string[];
  hash: string[];
  review: string[];
  conversation: string[];
  words: string[];
  stage: [line: string, stage: string][];
  step: [flow: string, step: string][];
}

export const seenNames = (ids: LeakIds): Names => ({
  element: ["customer", "shop", "web", "api", "orders", "payments", "page", "bank"],
  line: ["customer--page", "page--orders", "orders--payments", "payments--bank"],
  diagram: ["landscape", "context-shop", "containers-shop", "components-web", "components-api", "code-orders", "code-payments", "connector-page--orders", "connector-payments--bank", "flow-buy"],
  decision: ["0001", "0004", "0005"],
  draft: [ids.drafts.plain, ids.drafts.hers],
  file: ["README.md", "package.json", "src/web/page.ts", "src/api/orders/take.ts", "src/api/payments/pay.ts", "src/loose/loose.ts", "src/web/search.ts"],
  folder: ["", "src", "src/api", "src/web"],
  hash: [ids.files.open],
  review: [ids.reviews.mixed],
  conversation: [ids.conversations.nina],
  words: ["vault", "take", "orders", "secret", "0002", "What is"],
  stage: ["0", "1", "2"].map((n): [string, string] => ["page--orders", n]),
  step: ["0", "1", "2", "3"].map((n): [string, string] => ["flow-buy", n]),
});

export const hiddenNames = (ids: LeakIds): Names => ({
  element: ["zqxvaultid", "zqxkeysid", "zqxlateid", "zqxledgerid", "zqxbooksid", "zqxpagesid"],
  line: ["payments--zqxkeysid", "orders--zqxvaultid", "zqxkeysid--bank", "zqxkeysid--payments", "web--zqxlateid", "api--zqxledgerid", "zqxpagesid--zqxkeysid"],
  diagram: ["context-zqxledgerid", "containers-zqxledgerid", "components-zqxvaultid", "components-zqxlateid", "code-zqxkeysid", "connector-payments--zqxkeysid", "flow-zqxflowtitle"],
  decision: ["0002", "0003"],
  draft: [ids.drafts.before, ids.drafts.untags],
  file: [
    "src/zqxvault/zqxfile.ts",
    "src/zqxvault/zqxkeysfile.ts",
    "src/zqxsign.ts",
    "src/zqxlate/zqxlatefile.ts",
    "src/zqxvault/package.json",
    "src/zqxvault/zqxplanned.ts",
    "src/zqxvault/zqxorder.json",
  ],
  folder: ["src/zqxvault", "src/zqxlate"],
  hash: [ids.files.closed],
  review: [ids.reviews.closed],
  conversation: [ids.conversations.arch],
  words: ["ZQXvaultname", "zqxOpenDoor", "ZQXdecisiontitle", "zqxinsidetext", "zqxvaultid"],
  stage: [["payments--zqxkeysid", "0"]],
  step: [["flow-zqxflowtitle", "1"]],
});

/** The same text with what is hidden in it replaced by something of the same shape that nothing is called. */
export const invent = (text: string): string => text.replaceAll("zqx", "qqq").replaceAll("ZQX", "QQQ").replaceAll("Zqx", "Qqq");
const turned = (hex: string): string => (hex.startsWith("0") ? `1${hex.slice(1)}` : `0${hex.slice(1)}`);
const inventId = (id: string): string => {
  const cut = id.indexOf("-") + 1;
  return id.slice(0, cut) + turned(id.slice(cut));
};

/** An invented name for a hidden one: the same shape, and nothing has it. A name that is no word of a hidden part and no such ID stays. */
export function inventName(name: string): string {
  if (/^000[23]$/.test(name)) return `09${name.slice(2)}`;
  if (/^(c|k|r|st)-[0-9a-f]{10}$/.test(name)) return inventId(name);
  if (/^([0-9a-f]{16}|[0-9a-f]{32}|[0-9a-f]{64})$/.test(name)) return turned(name);
  if (/^[a-z0-9/-]+:[0-9a-f]{10}(-[0-9a-f]{10})?$/.test(name)) return name.replace(/:./, (m) => (m === ":0" ? ":1" : ":0"));
  return invent(name);
}

/** An invented name for each hidden one, in the same place of its list. */
export function inventedNames(hidden: Names): Names {
  const one = (x: string | [string, string]): unknown => (typeof x === "string" ? inventName(x) : [inventName(x[0]), x[1]]);
  return Object.fromEntries(Object.entries(hidden).map(([kind, list]) => [kind, (list as (string | [string, string])[]).map(one)])) as unknown as Names;
}

const q = encodeURIComponent;
const get = (url: string): Ask => ({ method: "GET", url });
const post = (url: string, body: unknown = {}): Ask => ({ method: "POST", url, body });
/** Reads that have nothing to choose. */
const plain =
  (...urls: string[]) =>
  (): Ask[] =>
    urls.map(get);

/** Tasks of BMO about a part of the model, and those about nothing that is named. */
const bmoAsks = (n: Names): object[] => [
  ...n.element.flatMap((element) => [
    { task: "explain", element, lens: "architect" },
    { task: "propose-key-code", element },
    { task: "resolve-imports", element },
    { task: "antipattern-review", element, entries: ["list:loop"] },
    { task: "check-decisions", element },
    { task: "propose-ratings", element },
    { task: "digest-summary", element },
    { task: "ask", text: "What is it?", refs: [element], lens: "architect" },
  ]),
  ...n.line.flatMap((relationship) => [
    { task: "explain", relationship, lens: "architect" },
    { task: "ask", text: "What is it?", refs: [relationship] },
  ]),
  ...n.diagram.flatMap((diagram) => [
    { task: "explain", diagram, lens: "architect" },
    { task: "challenge", diagram },
    { task: "ask", text: "What is it?", diagram },
  ]),
  ...n.decision.map((id) => ({ task: "check-decisions", element: "shop", decisions: [id] })),
];

/**
 * The requests of each route that only reads, by the key of the route. The coverage test in visibility-leaks.test.ts fails when a route is
 * neither here, nor in WRITES of visibility-edits.test.ts, nor said to be left out with the reason.
 */
export const READS: Record<string, (n: Names) => Ask[]> = {
  "GET /api/attachments": plain("/api/attachments"),
  "GET /api/attachments/:hash": (n) => n.hash.map((h) => get(`/api/attachments/${h}`)),
  "GET /api/attachments/open-types": plain("/api/attachments/open-types"),
  "GET /api/backtrack": (n) => [
    ...n.stage.flatMap(([line, stage]) => [get(`/api/backtrack?connector=${q(line)}&stage=${q(stage)}`), get(`/api/backtrack?connector=${q(line)}&stage=${q(stage)}&days=365`)]),
    ...n.step.flatMap(([flow, step]) => [get(`/api/backtrack?flow=${q(flow)}&step=${q(step)}`), get(`/api/backtrack?flow=${q(flow)}&step=${q(step)}&days=365`)]),
  ],
  "GET /api/bmo": plain("/api/bmo"),
  "GET /api/bmo/command": (n) => [
    ...[...n.element, ...n.line, ...n.diagram, ...n.decision].map((x) => get(`/api/bmo/command?line=${q(`show ${x}`)}`)),
    ...[...n.element.slice(0, 3), ...n.line.slice(0, 1)].map((x) => get(`/api/bmo/command?line=${q(`decisions about ${x}`)}`)),
    ...n.words.slice(0, 3).flatMap((x) => [`find ${x}`, `where ${x}`].map((line) => get(`/api/bmo/command?line=${q(line)}`))),
    ...["notes", "help", "help draft"].map((line) => get(`/api/bmo/command?line=${q(line)}`)),
  ],
  "GET /api/bmo/conversations": plain("/api/bmo/conversations"),
  "GET /api/bmo/conversations/:id": (n) => n.conversation.map((id) => get(`/api/bmo/conversations/${id}`)),
  "GET /api/bmo/not-secret": plain("/api/bmo/not-secret"),
  "GET /api/bmo/talk": plain("/api/bmo/talk"),
  "GET /api/catalog": plain("/api/catalog"),
  "GET /api/catalog/usage": plain("/api/catalog/usage"),
  "GET /api/changes": plain("/api/changes"),
  "GET /api/characteristics": plain("/api/characteristics"),
  "GET /api/checklist": plain("/api/checklist"),
  "GET /api/code/dot-paths": plain("/api/code/dot-paths"),
  "GET /api/code/file": (n) => n.file.map((f) => get(`/api/code/file?path=${q(f)}`)),
  "GET /api/code/files": (n) => n.element.map((id) => get(`/api/code/files?owner=${q(id)}`)),
  "GET /api/code/key": (n) => n.element.flatMap((id) => [get(`/api/code/key?owner=${q(id)}`), get(`/api/code/key?owner=${q(id)}&hints=1`)]),
  "GET /api/code/search": (n) => [...n.words.map((w) => get(`/api/code/search?q=${q(w)}`)), ...n.element.map((id) => get(`/api/code/search?q=take&scope=${q(id)}`))],
  "GET /api/code/tree": (n) => n.folder.map((f) => get(`/api/code/tree?path=${q(f)}`)),
  "GET /api/comments": plain("/api/comments"),
  "GET /api/commit": plain("/api/commit"),
  "GET /api/context": (n) => [...n.element, ...n.line, ...n.diagram].flatMap((t) => ["explain&code=1", "review&code=1", "code&format=json"].map((f) => get(`/api/context?target=${q(t)}&for=${f}`))),
  "GET /api/credentials": plain("/api/credentials"),
  "GET /api/decisions": plain("/api/decisions"),
  "GET /api/decisions/compliance": plain("/api/decisions/compliance"),
  "GET /api/decisions/:id": (n) => n.decision.map((id) => get(`/api/decisions/${id}`)),
  "GET /api/decisions/:id/history": (n) => n.decision.map((id) => get(`/api/decisions/${id}/history`)),
  "GET /api/decisions/:id/markdown": (n) => n.decision.map((id) => get(`/api/decisions/${id}/markdown`)),
  "GET /api/diagrams/:key": (n) => n.diagram.map((key) => get(`/api/diagrams/${q(key)}`)),
  "GET /api/digests": plain("/api/digests"),
  "GET /api/digests/:id": (n) => n.element.map((id) => get(`/api/digests/${q(id)}`)),
  "GET /api/drafts/:id/agent-changes": (n) => n.draft.flatMap((id) => [get(`/api/drafts/${id}/agent-changes`), get(`/api/drafts/${id}/agent-changes?run=1&take=${q("el:shop")}`)]),
  "GET /api/drafts/:id/apply-preview": (n) => n.draft.flatMap((id) => [get(`/api/drafts/${id}/apply-preview`), get(`/api/drafts/${id}/apply-preview?code=1`)]),
  "GET /api/drafts/:id/plan": (n) => n.draft.flatMap((id) => [get(`/api/drafts/${id}/plan`), get(`/api/drafts/${id}/plan?against=disk`), get(`/api/drafts/${id}/plan?against=${q("ref:v1")}`)]),
  "POST /api/drafts/:id/rebase-preview": (n) => n.draft.map((id) => post(`/api/drafts/${id}/rebase-preview`)),
  "GET /api/find": (n) => [...n.words, ...n.element.slice(0, 2)].map((w) => get(`/api/find?q=${q(w)}`)),
  "GET /api/findings": plain("/api/findings"),
  "GET /api/contracts": plain("/api/contracts"),
  "GET /api/health": plain("/api/health"),
  "GET /api/help/news": plain("/api/help/news"),
  "GET /api/help/search": (n) => n.words.slice(0, 2).map((w) => get(`/api/help/search?q=${q(w)}`)),
  "GET /api/history": plain("/api/history", "/api/history?limit=2", "/api/history?project=shop"),
  "GET /api/home": plain("/api/home"),
  "GET /api/home/diagrams": (n) => n.diagram.map((key) => get(`/api/home/diagrams?${["main", "shop"].map((project) => `recent=${project}/${q(key)}`).join("&")}`)),
  "GET /api/home/notices": plain("/api/home/notices", "/api/home/notices?since=2020-01-01T00:00:00.000Z"),
  "GET /api/hub": plain("/api/hub"),
  "GET /api/import": plain("/api/import"),
  "GET /api/import/example": plain("/api/import/example"),
  "GET /api/import/interview": plain("/api/import/interview"),
  "GET /api/import/interview/files": plain("/api/import/interview/files?card=c1"),
  "GET /api/import/interview/search": (n) => n.words.map((w) => get(`/api/import/interview/search?q=${q(w)}`)),
  "GET /api/import/review": plain("/api/import/review"),
  "GET /api/me": plain("/api/me"),
  "GET /api/metrics": plain("/api/metrics"),
  "GET /api/metrics/scan": plain("/api/metrics/scan"),
  "GET /api/notes": plain("/api/notes"),
  "GET /api/notices": plain("/api/notices", "/api/notices?since=2020-01-01T00:00:00.000Z"),
  "GET /api/people": plain("/api/people"),
  "GET /api/push": plain("/api/push"),
  "GET /api/reference": plain("/api/reference", "/api/reference?scope=project"),
  "GET /api/reference/:slug": plain("/api/reference/no-such-note"),
  "GET /api/reviews/:id": (n) => n.review.map((id) => get(`/api/reviews/${id}`)),
  "GET /api/reviews/choices": (n) => [get("/api/reviews/choices"), ...n.element.map((id) => get(`/api/reviews/choices?scope=${q(id)}`))],
  "GET /api/roles": plain("/api/roles"),
  "GET /api/roles/pending": plain("/api/roles/pending"),
  "GET /api/state": plain("/api/state"),
  "GET /api/testing": plain("/api/testing"),
  "GET /api/testing/calls/:id": plain("/api/testing/calls/1"),
  "GET /api/testing/events": plain("/api/testing/events?wait=0"),
  "GET /api/traces": plain("/api/traces"),
  "GET /api/traces/:id": plain("/api/traces/4bf92f3577b34da6a3ce929d0e0e4736"),
  "POST /api/bmo/preview": (n) => [
    ...bmoAsks(n).map((body) => post("/api/bmo/preview", body)),
    ...[
      { task: "ask", text: "What is this system for?" },
      { task: "help", text: "How do I make a draft?" },
      { task: "draft-summary" },
      { task: "decision-from-draft" },
      { task: "antipattern-review", changes: true, entries: ["list:loop"] },
      { task: "import-level", level: "c1" },
      { task: "suggest-labels" },
    ].map((body) => post("/api/bmo/preview", body)),
  ],
  "POST /api/bmo/conversations": (n) => n.element.map((id) => post("/api/bmo/conversations", { task: "ask", text: "What is each part for?", refs: [id] })),
  "POST /api/bmo/conversations/:id/plan": (n) => n.conversation.map((id) => post(`/api/bmo/conversations/${id}/plan`)),
};

/** The reads whose answer is made from the version that the headers choose; the others are asked once. */
export const BY_VERSION: ReadonlySet<string> = new Set([
  "GET /api/backtrack",
  "GET /api/changes",
  "GET /api/characteristics",
  "GET /api/checklist",
  "GET /api/code/file",
  "GET /api/code/files",
  "GET /api/code/key",
  "GET /api/code/search",
  "GET /api/code/tree",
  "GET /api/comments",
  "GET /api/context",
  "GET /api/contracts",
  "GET /api/decisions",
  "GET /api/decisions/compliance",
  "GET /api/decisions/:id",
  "GET /api/decisions/:id/history",
  "GET /api/decisions/:id/markdown",
  "GET /api/diagrams/:key",
  "GET /api/find",
  "GET /api/findings",
  "GET /api/metrics",
  "GET /api/notes",
  "GET /api/notices",
  "GET /api/reviews/:id",
  "GET /api/reviews/choices",
  "GET /api/state",
  "POST /api/bmo/preview",
]);

export interface Said {
  key: string;
  ask: Ask;
  /** The version and what it is compared with, as asked. */
  at: string;
  status: number;
  /** The headers as text, then the body. */
  headers: string;
  text: string;
}

/** Ask every read, in the version `model` (compared with `compare`), and give every answer: refusals and their headers too. */
export async function walk(who: Client, names: Names, versions: readonly (readonly [model: string, compare?: string])[] = [["main"]], keys: readonly string[] = Object.keys(READS)): Promise<Said[]> {
  const out: Said[] = [];
  for (const [n, [model, compare]] of versions.entries()) {
    const at = who.at(model, compare);
    // "at" keeps the sign-in only: the project of a hub is asked for again.
    const asker = who.headers["X-DP-Project"] ? at.header("X-DP-Project", who.headers["X-DP-Project"]) : at;
    for (const key of keys) {
      if (n > 0 && !BY_VERSION.has(key)) continue; // the same answer in every version
      for (const ask of READS[key]!(names)) {
        const r = await asker.req(ask.method, ask.url, ask.body);
        out.push({ key, ask, at: compare ? `${model} against ${compare}` : model, status: r.status, headers: [...r.headers].map(([k, v]) => `${k}: ${v}`).join("\n"), text: r.text });
      }
    }
  }
  return out;
}

/** Where a word of a hidden part stands in the answers: a request, and what stands around the word. */
export function leaks(said: readonly Said[], word: RegExp = WORD): string[] {
  const out: string[] = [];
  for (const s of said) {
    for (const text of [s.headers, s.text]) {
      const m = word.exec(text);
      if (m) out.push(`${s.ask.method} ${s.ask.url} ${s.ask.body ? JSON.stringify(s.ask.body) : ""} [${s.at}] ${s.status}: ...${text.slice(Math.max(0, m.index - 80), m.index + 80)}...`);
    }
  }
  return out;
}

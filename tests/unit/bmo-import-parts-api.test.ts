/** Wave 33b: an import in parts over the API: planned, sent part by part, and put together into one draft; a part asked again, a draft of some parts, planning again after a new scan, labels, the rights, what is never stored, and the handoff of a part. */

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { Backend, BmoRequest } from "../../src/assistant/backend.js";
import { fakeBackend, type FakeAnswer, type FakeBackend } from "../../src/assistant/fakeBackend.js";
import { createElement, createRelationship, deleteElement, updateRelationship } from "../../src/core/modelEdits.js";
import { removePermission } from "../../src/core/roles.js";
import { usersPath, writeUsers } from "../../src/core/users.js";
import type { AppOptions } from "../../src/server/app.js";
import type { BmoConversation, BmoConversationTurn, BmoPreview, ImportDraftResult, ImportFile } from "../../src/shared/types.js";
import { client, ok, type Client, type Res, type TestUser } from "./helpers.js";
import { candidateOf, componentOf, envOf, FOLDERS, folderObject, folderOf, importFile, scanShop, serviceObject, SERVICES, shopDir, writeAll, type ShopOptions } from "./importPartsFixture.js";

const LIST = "/api/bmo/conversations";
const C2 = { task: "import-level", level: "c2" };
const C3 = { task: "import-level", level: "c3", container: "orders" };
const LABELS = { task: "suggest-labels" };
const WINDOW = 20_300;
const GONE = { detail: "There is no such conversation." };

const block = (user: string, name: string): string => new RegExp(`<<<DATA name="${name}" fence="([0-9a-f]{16})">>>\\n([\\s\\S]*?)\\n<<<END DATA fence="\\1">>>`).exec(user)?.[2] ?? "";
const nextOf = <T>(list: readonly T[], x: T): T => list[(list.indexOf(x) + 1) % list.length]!;

/** The candidates the `part` block names. */
const namesIn = (req: BmoRequest): string[] => [...block(req.user, "part").matchAll(/^- "([^"]+)" \(/gm)].map((m) => m[1]!);

/**
 * What a model that keeps to its blocks answers for C2: a container for each service of the part, and every line of the compose file
 * that touches one, from both sides. An end is the object when one is there (in this answer or in a part before), else the candidate.
 */
function services(req: BmoRequest): ImportFile {
  const mine = SERVICES.filter((s) => namesIn(req).includes(s));
  const others = block(req.user, "other-parts");
  const end = (s: string) => (s === "orders" ? "orders" : mine.some((m) => m === s) || others.includes(`(${s}-service)`) ? `${s}-service` : candidateOf(s));
  return importFile(
    "c2",
    mine.filter((s) => s !== "orders").map((s) => serviceObject(s)),
    SERVICES.filter((s) => mine.includes(s) || mine.includes(nextOf(SERVICES, s))).map((s) => ({ source: end(s), target: end(nextOf(SERVICES, s)), description: "Asks for data from" })),
  );
}
/** The same for the component folders of the orders service. */
function components(req: BmoRequest): ImportFile {
  const mine = FOLDERS.filter((f) => namesIn(req).includes(folderOf(f)));
  const others = block(req.user, "other-parts");
  const end = (f: string) => (mine.some((m) => m === f) || others.includes(`(${f}-component)`) ? `${f}-component` : componentOf(f));
  return importFile(
    "c3",
    mine.map((f) => folderObject(f)),
    FOLDERS.filter((f) => mine.includes(f) || mine.includes(nextOf(FOLDERS, f))).map((f) => ({ source: end(f), target: end(nextOf(FOLDERS, f)), description: "Hands the order to" })),
  );
}
const answering = (req: BmoRequest): string => JSON.stringify(namesIn(req).some((n) => n.startsWith(folderOf(""))) ? components(req) : services(req));

/** Every relationship the prompt lists, labelled. */
const labelling = (req: BmoRequest): string =>
  JSON.stringify(
    importFile(
      "c2",
      [],
      [...req.user.matchAll(/^- id: (\S+)\n {2}source: \w+ (\S+) .*\n {2}target: \w+ (\S+) /gm)].map(([, id, source, target]) => ({
        id: id!,
        source: source!,
        target: target!,
        description: `Posts the totals of ${source!} to`,
      })),
    ),
  );

/** A value a file of the first part holds. */
const SECRET = "hunter2-part-value";
const FILE = "services/accounts/src/server.ts";
const withSecret = () => ({ files: { [FILE]: `export const DB_PASSWORD = "${SECRET}";\n` } });
const item = { file: FILE, line: 1, key: "DB_PASSWORD" };

interface Started {
  dir: string;
  c: Client;
  backend: FakeBackend;
}
function start(o: AppOptions & { users?: true | TestUser[]; answer?: FakeAnswer; shop?: ShopOptions; dir?: string; window?: number } = {}): Started {
  const { answer = answering, users, shop, dir = shopDir(shop), window = WINDOW, ...opts } = o;
  const backend = fakeBackend({ "import-level": answer, "suggest-labels": labelling });
  writeAll(dir, {
    ".dp/bmo.json": JSON.stringify({ enabled: true, backend: "direct", provider: "ollama", model: "m", ...(window ? { contextWindows: { "ollama/m": window, handoff: window } } : {}) }),
  });
  return { dir, backend, c: client(dir, { bmoBackend: backend, ...opts, ...(users ? { users } : {}) }) };
}

const refused = async (r: Promise<Res>, status: number, detail: RegExp | string, extra: object = {}) => {
  const res = await r;
  expect(res.status, res.text).toBe(status);
  if (typeof detail === "string") expect(res.json().detail).toBe(detail);
  else expect(res.json().detail).toMatch(detail);
  expect(res.json()).toMatchObject(extra);
};
const preview = (c: Client, body: object): Promise<BmoPreview> => ok(c.post("/api/bmo/preview", body));
async function send(c: Client, body: object): Promise<any> {
  const { hash } = await preview(c, body);
  return ok(c.post("/api/bmo/run", { ...body, hash }));
}
async function split(c: Client, body: object = C2): Promise<BmoConversation> {
  const r = await c.post(LIST, body);
  expect(r.status, r.text).toBe(201);
  expect(r.headers.get("cache-control")).toBe("no-store");
  return r.json();
}
const open = (c: Client, id: string): Promise<BmoConversation> => ok(c.get(`${LIST}/${id}`));
const draft = (c: Client, id: string): Promise<ImportDraftResult> => ok(c.post(`${LIST}/${id}/draft`, {}));
const plan = (c: Client, id: string): Promise<BmoConversation> => ok(c.post(`${LIST}/${id}/plan`, {}));
const drafts = async (c: Client): Promise<any[]> => (await ok(c.get("/api/state"))).drafts;
/** The elements and relationships of a draft. */
async function drawn(c: Client, id: string): Promise<{ names: string[]; lines: string[] }> {
  const s = await ok(c.at(`draft:${id}`).get("/api/state"));
  const names = new Map<string, string>(s.elements.map((e: any) => [e.id, e.name]));
  return {
    names: s.elements
      .filter((e: any) => e.parentId)
      .map((e: any) => e.name)
      .sort(),
    lines: s.relationships.map((r: any) => `${names.get(r.sourceId)} > ${names.get(r.destinationId)}: ${r.description}`).sort(),
  };
}
const answered = (conv: BmoConversation): number[] => conv.turns.filter((t) => t.state === "answered").map((t) => t.n);
const coveredIds = (turns: BmoConversationTurn[]): string[] => turns.flatMap((t) => (t.split?.covers ?? []).map((u) => u.id));
const title = (s: string): string => s[0]!.toUpperCase() + s.slice(1);
/** Send every part that waits, in order. */
async function sendAll(c: Client, id: string): Promise<BmoConversation> {
  for (let conv = await open(c, id); conv.next !== null; conv = await open(c, id)) await send(c, { conversation: id, turn: conv.next });
  return open(c, id);
}
function textUnder(dir: string, ...rel: string[]): string {
  const root = path.join(dir, ...rel);
  if (!fs.existsSync(root)) return "";
  return (fs.readdirSync(root, { recursive: true, withFileTypes: true }) as fs.Dirent[])
    .filter((e) => e.isFile())
    .map((e) => fs.readFileSync(path.join(e.parentPath, e.name), "utf-8"))
    .join("\n");
}

describe("a level in parts", () => {
  it("C2: part by part to one draft, with every line between two parts in it once", async () => {
    const { c, backend } = start();
    const conv = await split(c);
    expect(conv).toMatchObject({ title: "Import C2", task: "import-level", version: "main", about: { level: "c2" }, next: 1 });
    expect(conv).not.toHaveProperty("draft");
    expect(conv.turns.length).toBeGreaterThanOrEqual(3);
    expect(conv.turns.every((t, i) => t.kind === "part" && t.state === "waiting" && t.split!.index === i + 1 && t.split!.of === conv.turns.length)).toBe(true);
    expect(backend.calls).toEqual([]);

    const first = await send(c, { conversation: conv.id, turn: 1 });
    expect(first).toMatchObject({
      output: "import-part",
      conversation: { stored: true, conversation: conv.id, turn: 1 },
      proposal: { objects: expect.arrayContaining([{ id: "accounts-service", name: "Accounts", type: "container" }]) },
    });
    expect(first).not.toHaveProperty("draftId");
    const done = await sendAll(c, conv.id);
    expect(backend.calls).toHaveLength(conv.turns.length);
    expect(done.turns.map((t) => [t.state, t.outdated, t.template])).toEqual(conv.turns.map(() => ["answered", undefined, "import-level-part@2"]));
    expect(done.turns[0]!.proposal).toEqual(first.proposal);
    // The lines out of the first part name candidates; those into it from the last name its object.
    expect(first.proposal.relationships.map((r: any) => r.target).some((t: string) => t.startsWith("c2:"))).toBe(true);
    expect(done.turns.at(-1)!.proposal!.relationships.map((r) => r.target)).toContain("accounts-service");
    expect(await drafts(c)).toEqual([]);

    const made = await draft(c, conv.id);
    expect(made.warnings).toEqual([]);
    expect((await drafts(c)).map((d) => [d.id, d.title])).toEqual([[made.draftId, "BMO: import C2"]]);
    expect((await drafts(c))[0].description).toContain(`in ${conv.turns.length} parts`);
    const now = await drawn(c, made.draftId);
    expect(now.names).toEqual(SERVICES.map(title).sort());
    expect(now.lines).toEqual(SERVICES.map((s) => `${title(s)} > ${title(nextOf(SERVICES, s))}: Asks for data from`).sort());
    expect((await open(c, conv.id)).draft).toEqual({ id: made.draftId, at: expect.any(String), parts: conv.turns.map((t) => t.n) });
    expect((await ok(c.get(LIST))).conversations).toMatchObject([{ id: conv.id, about: { level: "c2" }, draft: { id: made.draftId }, waiting: 0 }]);
    expect(backend.calls).toHaveLength(conv.turns.length); // no LLM for the draft
    // No main model was changed.
    expect((await ok(c.get("/api/state"))).elements.map((e: any) => e.name).sort()).toEqual(["Customer", "Orders", "Shop"]);
  });

  it("C3: the import lines between the folders of two parts come together too; the title names the container", async () => {
    const { c } = start();
    const conv = await split(c, C3);
    expect(conv).toMatchObject({ title: "Import C3: Orders", about: { level: "c3", container: "orders" } });
    await sendAll(c, conv.id);
    const made = await draft(c, conv.id);
    expect(made.warnings).toEqual([]);
    const now = await drawn(c, made.draftId);
    expect(now.lines).toEqual(FOLDERS.map((f) => `${title(f)} > ${title(nextOf(FOLDERS, f))}: Hands the order to`).sort());
  });

  it("the parts can be sent in any order, and still make the same draft", async () => {
    const dir = shopDir();
    const lines: string[][] = [];
    for (const back of [false, true]) {
      const { c } = start({ dir });
      const conv = await split(c);
      const order = conv.turns.map((t) => t.n);
      for (const n of back ? order.reverse() : order) await send(c, { conversation: conv.id, turn: n });
      lines.push((await drawn(c, (await draft(c, conv.id)).draftId)).lines);
    }
    expect(lines[1]).toEqual(lines[0]);
  });

  it("two parts that say different things: the first counts, and the draft's warnings name both", async () => {
    const answer = (req: BmoRequest) => {
      const file = services(req);
      // Every part has an opinion about one shared cache.
      const first = block(req.user, "part").includes("part 1 of");
      return JSON.stringify({
        ...file,
        objects: [
          ...file.objects,
          ...(block(req.user, "other-parts").includes("(cache-service)") ? [] : [serviceObject("cache", { codePaths: [], evidence: [], owner: first ? "Team A" : "Team B" })]),
        ],
      });
    };
    const { c } = start({ answer });
    const conv = await split(c);
    // The second before the first, so it cannot know of the first's cache.
    for (const n of [2, 1]) await send(c, { conversation: conv.id, turn: n });
    const made = await draft(c, conv.id);
    expect(made.warnings.map((w) => w.message)).toContainEqual('Parts 1 and 2 give different values for "owner" of "cache-service": "Team A" of part 1 is kept, "Team B" of part 2 is left out.');
  });

  it("a level asked in one request makes its draft as before", async () => {
    const { c } = start({ window: 0, answer: JSON.stringify(importFile("c2", [serviceObject("accounts")])) });
    const pv = await preview(c, C2);
    expect(pv).not.toHaveProperty("split");
    expect(await ok(c.post("/api/bmo/run", { ...C2, hash: pv.hash }))).toMatchObject({ output: "import-file", draftId: expect.any(String) });
    await refused(c.post(LIST, C2), 422, "This level fits in one request, so there is nothing to split.");
    expect((await ok(c.get(LIST))).conversations).toEqual([]);
  });

  it("the preview of the whole level offers the parts, and a part's preview says what it is", async () => {
    const { c } = start();
    expect((await preview(c, C2)).split).toMatchObject({ level: "offered", units: SERVICES.length * 2 });
    const conv = await split(c);
    const pv = await preview(c, { conversation: conv.id, turn: 2 });
    expect(pv.turn).toMatchObject({ n: 2, kind: "part", part: { index: 2, of: conv.turns.length } });
    expect(pv).not.toHaveProperty("split");
  });
});

describe("what a request may say", () => {
  it("only the level, the container and the route; a part is asked by its number, and nothing of it comes from the client", async () => {
    const { c } = start();
    for (const [body, why] of [
      [{ task: "import-level", level: "c1" }, /Only C2 and C3 are asked in parts/],
      [{ task: "import-level" }, /level/],
      [{ ...C2, container: "orders" }, /only for c3/],
      [{ ...C2, text: "x" }, /"text" is not taken/],
      [{ ...C2, sendAsIs: "all" }, /"sendAsIs" is not taken/],
      [{ ...LABELS, level: "c2" }, /"level" is not taken/],
      [{ task: "describe-to-model", text: "x" }, /Only a question can be split into turns, and an import into parts/],
    ] as const)
      await refused(c.post(LIST, body), 422, why);
    const { id } = await split(c);
    for (const key of ["part", "earlier", "level", "container"]) await refused(c.post("/api/bmo/preview", { conversation: id, turn: 1, [key]: "c2" }), 422, new RegExp(key));
    for (const key of ["part", "earlier"]) await refused(c.post("/api/bmo/preview", { ...C2, [key]: [] }), 422, new RegExp(key));
    await refused(c.post("/api/bmo/preview", { ...C2, conversation: id }), 422, /asked with "conversation" and "turn"/);
    await refused(c.post("/api/bmo/preview", { ...C2, conversation: "new" }), 422, /asked with "conversation" and "turn"/);
    await refused(c.post("/api/bmo/preview", { task: "ask", text: "And now?", conversation: id }), 422, /holds the parts of an import, so it takes no question/);
    await refused(c.post(LIST, { task: "ask", text: "And now?", refs: ["orders", "customer"], conversation: id }), 422, /takes no question/);
    await refused(c.post(`${LIST}/${id}/draft`, { only: [1] }), 422, /Unknown field "only"/);
    await refused(c.post(`${LIST}/${id}/draft`, {}), 409, /No part of this import has an answer yet/);
    await refused(c.post(`${LIST}/no-such-one/draft`, {}), 404, GONE.detail);
  });

  it("a conversation that holds a question makes no draft", async () => {
    const { c } = start({ bmoBackend: fakeBackend({ ask: JSON.stringify({ statements: [], unknowns: ["Nothing."] }) }) });
    const { conversation } = await send(c, { task: "ask", text: "What is this?", refs: ["orders"], conversation: "new" });
    await refused(c.post(`${LIST}/${conversation.conversation}/draft`, {}), 409, /This conversation holds a question/);
  });
});

describe("a part asked again", () => {
  /** Two answers for the first part: the second calls its first service otherwise. */
  const changing = () => {
    let asked = 0;
    return (req: BmoRequest) => {
      const file = services(req);
      if (!block(req.user, "part").includes("part 1 of") || ++asked === 1) return JSON.stringify(file);
      const gone = (id: string) => id === "accounts-service";
      return JSON.stringify({ ...file, objects: file.objects.filter((o) => !gone(o.id)), relationships: file.relationships.filter((r) => !gone(r.source) && !gone(r.target)) });
    };
  };

  it("marks the parts made with its old answer; they still count, and what names something that is gone is left out and named", async () => {
    const { c, backend } = start({ answer: changing() });
    const { id } = await split(c);
    const all = await sendAll(c, id);
    expect(all.next).toBeNull();
    await refused(c.post("/api/bmo/preview", { conversation: id, turn: 1 }), 409, /has its answer already/);
    const again = await send(c, { conversation: id, turn: 1, again: true });
    expect(again.conversation).toEqual({ stored: true, conversation: id, turn: 1 });
    const conv = await open(c, id);
    expect(conv.turns.map((t) => t.outdated === true)).toEqual(conv.turns.map((t) => t.n > 1));
    expect(answered(conv)).toEqual(conv.turns.map((t) => t.n));
    const made = await draft(c, id);
    // "stock" asks for data from "accounts", which the first part no longer proposes.
    expect(made.warnings.map((w) => w.message)).toEqual([expect.stringMatching(/^The relationship "Asks for data from" from "stock-service" to "accounts-service" \(part \d\) is left out/)]);
    expect((await drawn(c, made.draftId)).names).toEqual(
      SERVICES.filter((s) => s !== "accounts")
        .map(title)
        .sort(),
    );

    // Asked again too, a later part is up to date with the first; the ones after it now rest on its old answer.
    await send(c, { conversation: id, turn: 2, again: true });
    expect((await open(c, id)).turns.map((t) => t.outdated === true)).toEqual(conv.turns.map((t) => t.n > 2));
    expect(backend.calls).toHaveLength(conv.turns.length + 2);
  });

  it("an answer dp cannot use changes nothing of the part that had one, and says so", async () => {
    let bad = false;
    const { c } = start({ answer: (req) => (bad ? "I could not do it." : answering(req)) });
    const { id } = await split(c);
    await send(c, { conversation: id, turn: 1 });
    const before = (await open(c, id)).turns[0]!;
    bad = true;
    const body = { conversation: id, turn: 1, again: true };
    const { hash } = await preview(c, body);
    await refused(c.post("/api/bmo/run", { ...body, hash }), 422, /could not be used/, { pasteBack: expect.any(String) });
    expect((await open(c, id)).turns[0]).toMatchObject({ state: "answered", proposal: before.proposal, at: before.at });
  });

  it("an answer that comes while an earlier part got another one is stored as outdated", async () => {
    const waiting: { req: BmoRequest; give: (text: string) => void }[] = [];
    let holding = false;
    const slow: Backend = {
      id: "slow",
      run: (req) => (holding ? new Promise((done) => waiting.push({ req, give: (text) => done({ text }) })) : Promise.resolve({ text: answering(req) })),
    };
    const { c } = start({ bmoBackend: slow });
    const { id } = await split(c);
    await send(c, { conversation: id, turn: 1 });
    holding = true;
    const { hash } = await preview(c, { conversation: id, turn: 2 });
    const second = c.post("/api/bmo/run", { conversation: id, turn: 2, hash });
    await expect.poll(() => waiting.length).toBe(1);
    // While a part is on its way there is no draft and no new plan.
    await refused(c.post(`${LIST}/${id}/draft`, {}), 409, /being sent/);
    await refused(c.post(`${LIST}/${id}/plan`, {}), 409, /being sent/);
    holding = false;
    await send(c, { conversation: id, turn: 1, again: true });
    waiting[0]!.give(answering(waiting[0]!.req));
    expect((await ok(second)).conversation).toMatchObject({ stored: true, turn: 2 });
    expect((await open(c, id)).turns.slice(0, 2).map((t) => [t.state, t.outdated])).toEqual([
      ["answered", undefined],
      ["answered", true],
    ]);
  });
});

describe("the draft of some of the parts", () => {
  it("has what those propose; what waits for another part is left out with a warning, and a later draft has it", async () => {
    const { c } = start();
    const { id, turns } = await split(c);
    await send(c, { conversation: id, turn: 1 });
    const part = await draft(c, id);
    expect(part.warnings.length).toBeGreaterThan(0);
    for (const w of part.warnings) expect(w.message).toMatch(/dp finds no object for the candidate "c2:/);
    expect((await open(c, id)).draft).toMatchObject({ id: part.draftId, parts: [1] });
    expect((await drafts(c))[0].description).toContain(`from 1 part of ${turns.length} (1)`);
    await sendAll(c, id);
    const whole = await draft(c, id);
    expect(whole.warnings).toEqual([]);
    expect((await drafts(c)).map((d) => d.title).sort()).toEqual(["BMO: import C2", "BMO: import C2 (2)"]);
    expect((await open(c, id)).draft).toMatchObject({ id: whole.draftId });
  });

  it("an object the model got since is what the candidate is: the line to it is in the draft", async () => {
    const { c, dir } = start();
    const { id, turns } = await split(c);
    await send(c, { conversation: id, turn: 1 });
    const last = SERVICES.filter((s) => coveredIds([turns[0]!]).includes(candidateOf(s))).at(-1)!;
    const after = nextOf(SERVICES, last);
    envOf(dir).project.edit((ws) => createElement(ws, { kind: "container", parentId: "shop", name: title(after) }));
    const made = await draft(c, id);
    expect((await drawn(c, made.draftId)).lines).toContain(`${title(last)} > ${title(after)}: Asks for data from`);
  });

  it("answers that no longer fit the model are refused with the pointers, and nothing is made", async () => {
    const { c, dir } = start();
    const { id } = await split(c);
    await send(c, { conversation: id, turn: 1 });
    envOf(dir).project.edit((ws) => {
      deleteElement(ws, "shop");
      createElement(ws, { kind: "person", name: "Accounts", id: "accounts-service" });
      createElement(ws, { kind: "softwareSystem", name: "Shop" });
    });
    const r = await c.post(`${LIST}/${id}/draft`, {});
    expect(r.status, r.text).toBe(422);
    expect(r.json()).toMatchObject({
      detail: expect.any(String),
      errors: expect.arrayContaining([expect.objectContaining({ pointer: expect.stringMatching(/^\/objects\/0/) })]),
      warnings: expect.any(Array),
    });
    expect(await drafts(c)).toEqual([]);
    expect(await open(c, id)).not.toHaveProperty("draft");
  });

  it("a folder that is gone since is left out of what names it, with a warning; the draft is made", async () => {
    const { c, dir } = start();
    const { id } = await split(c);
    await sendAll(c, id);
    fs.renameSync(path.join(dir, "services", "accounts"), path.join(dir, "services", "customers"));
    const made = await draft(c, id);
    expect(made.warnings.map((w) => w.message)).toContain('The code path "services/accounts" of "accounts-service" is left out: it is no longer in the code folder.');
    expect((await drawn(c, made.draftId)).names).toEqual(SERVICES.map(title).sort());
  });

  it("without the scan it is still made: only the candidates cannot be looked up, and that is said", async () => {
    const { c, dir } = start();
    const { id } = await split(c);
    await sendAll(c, id);
    fs.rmSync(path.join(dir, "architecture", "import", "evidence.json"));
    const made = await draft(c, id);
    expect(made.warnings[0]!.message).toMatch(/^dp could not look up the candidates of the scan/);
    expect((await drawn(c, made.draftId)).names).toEqual(SERVICES.map(title).sort());
  });
});

describe("a draft with nothing in it", () => {
  it("is not made when nothing the parts propose fits any more: refused, with why", async () => {
    const { c, dir } = start();
    const { id } = await split(c, C3);
    await sendAll(c, id);
    envOf(dir).project.edit((ws) => deleteElement(ws, "orders"));
    const r = await c.post(`${LIST}/${id}/draft`, {});
    expect([r.status, r.json().errors]).toEqual([422, [{ pointer: "", message: expect.stringMatching(/^Nothing that the parts propose fits the model as it is now/) }]]);
    expect(r.json().warnings.length).toBeGreaterThan(FOLDERS.length);
    expect(await drafts(c)).toEqual([]);
  });

  it("is made for the questions of parts that propose nothing else, and not for parts that say nothing", async () => {
    let more: Partial<ImportFile> = {};
    const { c } = start({ answer: () => JSON.stringify(importFile("c2", [], [], more)) });
    const { id } = await split(c);
    await send(c, { conversation: id, turn: 1 });
    await refused(c.post(`${LIST}/${id}/draft`, {}), 409, "The answers of the parts propose nothing, so there is nothing to make a draft of.");
    expect(await drafts(c)).toEqual([]);
    more = { questions: ["Who runs the stock service?"] };
    await send(c, { conversation: id, turn: 2 });
    expect((await draft(c, id)).checklistAdded).toBe(1);
  });
});

describe("planning again", () => {
  it("what belongs to no candidate gets a part of its own when the candidates of its part all left before it was sent", async () => {
    const { c, dir, backend } = start({ answer: (req) => (namesIn(req).length ? answering(req) : JSON.stringify(importFile("c3", [], []))) });
    const { id, turns } = await split(c, C3);
    for (const t of turns.slice(1)) await send(c, { conversation: id, turn: t.n });
    writeAll(dir, { "architecture/import/ignore.json": JSON.stringify({ ignore: coveredIds([turns[0]!]) }) });
    const now = await plan(c, id);
    expect(now.turns.map((t) => [t.state, t.split!.covers!.length > 0])).toEqual([...turns.slice(1).map(() => ["answered", true]), ["waiting", false]]);
    await send(c, { conversation: id, turn: now.next! });
    const { user } = backend.calls.at(-1)!;
    expect(user).toContain("services/orders/src/server.ts");
    expect(block(user, "part")).toContain("(none)");
    await refused(c.post(`${LIST}/${id}/plan`, {}), 409, /nothing to plan again/);
  });

  it("after a new scan: the answers stay, a new service gets a part, and one that is gone is no longer covered", async () => {
    const { c, dir } = start();
    const first = await split(c);
    await send(c, { conversation: first.id, turn: 1 });
    writeAll(dir, { "services/vouchers/Dockerfile": "FROM node:22-alpine\n", "services/vouchers/package.json": '{"name":"vouchers","main":"index.js"}\n' });
    fs.rmSync(path.join(dir, "services", "accounts"), { recursive: true });
    writeAll(dir, { "docker-compose.yml": fs.readFileSync(path.join(dir, "docker-compose.yml"), "utf-8").replace(/ {2}accounts:\n(?: {4}.*\n)+/, "") });
    scanShop(dir);
    await refused(c.post("/api/bmo/preview", { conversation: first.id, turn: 2 }), 422, /which is new.*plan the turns again/);
    const now = await plan(c, first.id);
    expect([now.id, now.next]).toEqual([first.id, 2]);
    expect(answered(now)).toEqual([1]);
    expect(now.turns.map((t) => [t.n, t.split!.index, t.split!.of])).toEqual(now.turns.map((_, i) => [i + 1, i + 1, now.turns.length]));
    const names = now.turns.flatMap((t) => t.split!.covers!.map((u) => u.name));
    expect(names).toEqual(expect.arrayContaining(["vouchers", "services/vouchers"]));
    expect(names.filter((n) => n.includes("accounts"))).toEqual([]);
    expect(new Set(names).size).toBe(names.length);
    expect((await sendAll(c, first.id)).next).toBeNull();
    // Everything has its answer and nothing is new.
    await refused(c.post(`${LIST}/${first.id}/plan`, {}), 409, /nothing to plan again/);
  });

  it("a part in the middle that has its answer keeps it, its number follows, and what rests on it stays right", async () => {
    const { c, dir } = start();
    const { id } = await split(c);
    for (const turn of [2, 3]) await send(c, { conversation: id, turn });
    const before = await open(c, id);
    writeAll(dir, { "services/vouchers/Dockerfile": "FROM node:22-alpine\n" });
    scanShop(dir);
    const now = await plan(c, id);
    expect(now.turns.slice(0, 2).map((t) => [t.state, t.proposal, t.outdated])).toEqual(before.turns.slice(1, 3).map((t) => ["answered", t.proposal, undefined]));
    // The first two have their answers; the candidates of what was the first part come after them.
    await sendAll(c, id);
    await send(c, { conversation: id, turn: 1, again: true });
    expect((await open(c, id)).turns.map((t) => t.outdated === true)).toEqual(now.turns.map((t) => t.n > 1));
    expect((await draft(c, id)).warnings).toEqual([]);
  });

  it("nothing new and parts that wait: planned anew; a part whose candidates all left keeps its answer and cannot be asked again", async () => {
    const { c, dir } = start();
    const { id, turns } = await split(c);
    for (const turn of [1, 2]) await send(c, { conversation: id, turn });
    const again = await plan(c, id);
    expect(coveredIds(again.turns).sort()).toEqual(coveredIds(turns).sort());
    writeAll(dir, { "architecture/import/ignore.json": JSON.stringify({ ignore: coveredIds(again.turns.slice(0, 2)) }) });
    const now = await plan(c, id);
    expect(now.turns.slice(0, 2).map((t) => [t.state, t.split!.covers])).toEqual([
      ["answered", []],
      ["answered", []],
    ]);
    // The first one still has what belongs to no candidate; the second has nothing to ask about.
    expect((await preview(c, { conversation: id, turn: 1, again: true })).turn).toMatchObject({ n: 1 });
    await refused(c.post("/api/bmo/preview", { conversation: id, turn: 2, again: true }), 422, /has left the scan or the list since, so there is nothing to ask again\. Its answer still counts/);
    expect((await open(c, id)).turns[1]!.proposal!.objects.length).toBeGreaterThan(0);
  });
});

describe("relationship labels in parts", () => {
  /** The shop with this many jobs, each with a relationship that says nothing. */
  function jobs(n: number): string {
    const dir = shopDir({ scan: false });
    envOf(dir).project.edit((ws) => {
      for (let i = 0; i < n; i++)
        createRelationship(ws, {
          sourceId: createElement(ws, { kind: "container", parentId: "shop", name: `Job ${String(i).padStart(3, "0")}` }),
          destinationId: "orders",
          description: i % 2 ? "Uses" : "",
        });
    });
    return dir;
  }

  it("a long list: every label in one draft, also in the place of a label that said nothing; it needs no scan", async () => {
    const { c, backend } = start({ dir: jobs(130), window: 16_384 });
    const conv = await split(c, LABELS);
    expect(conv).toMatchObject({ title: "Relationship labels", task: "suggest-labels", about: {} });
    expect(conv.turns.length).toBeGreaterThan(1);
    expect(new Set(coveredIds(conv.turns)).size).toBe(130);
    await sendAll(c, conv.id);
    expect(backend.calls).toHaveLength(conv.turns.length);
    const made = await draft(c, conv.id);
    expect(made.warnings).toEqual([]);
    const { lines } = await drawn(c, made.draftId);
    expect(lines).toHaveLength(130);
    expect(lines.every((l, i) => l === `Job ${String(i).padStart(3, "0")} > Orders: Posts the totals of job-${String(i).padStart(3, "0")} to`)).toBe(true);
    // One part's labels do not rest on another's.
    await send(c, { conversation: conv.id, turn: 1, again: true });
    expect((await open(c, conv.id)).turns.some((t) => t.outdated)).toBe(false);
  });

  it("a relationship that got its label meanwhile leaves its part once the turns are planned again", async () => {
    const dir = jobs(130);
    const { c } = start({ dir, window: 16_384 });
    const { id, turns } = await split(c, LABELS);
    const labelled = turns[1]!.split!.covers![0]!.id;
    await ok(c.patch(`/api/relationships/${encodeURIComponent(labelled)}`, { description: "Books totals in" }));
    await refused(c.post("/api/bmo/preview", { conversation: id, turn: 2 }), 422, /plan the turns again/);
    expect(coveredIds((await plan(c, id)).turns)).toHaveLength(129);
  });

  it("a label a person wrote after its part was answered stays, and a relationship that is gone is not made again", async () => {
    const dir = jobs(130);
    const { c } = start({ dir, window: 16_384 });
    const { id, turns } = await split(c, LABELS);
    await sendAll(c, id);
    const [mine, gone] = turns[0]!.split!.covers!.map((u) => u.id);
    await ok(c.patch(`/api/relationships/${encodeURIComponent(mine!)}`, { description: "Books totals in" }));
    await ok(c.delete(`/api/relationships/${encodeURIComponent(gone!)}`));
    const made = await draft(c, id);
    expect(made.warnings.map((w) => w.message)).toEqual([
      expect.stringMatching(/ has a label now, "Books totals in", so the suggested one, "Posts the totals of .* to", is left out\.$/),
      expect.stringMatching(/ is no longer in the model, so its label is left out\.$/),
    ]);
    const { lines } = await drawn(c, made.draftId);
    expect(lines).toHaveLength(129);
    expect(lines.filter((l) => l.endsWith(": Books totals in"))).toHaveLength(1);
    expect(lines.filter((l) => l.includes(": Posts the totals of"))).toHaveLength(128);
  });

  it("a suggested label that another relationship of the two has by now is left out alone: the other parts and the draft go on", async () => {
    const dir = jobs(130);
    const { c } = start({ dir, window: 16_384 });
    const { id, turns } = await split(c, LABELS);
    await send(c, { conversation: id, turn: 1 });
    const wanted = turns[0]!.split!.covers![0]!.id;
    const mine = await ok(c.post("/api/relationships", { sourceId: "job-000", destinationId: "orders", description: "Posts the totals of job-000 to" }));
    await sendAll(c, id);
    const made = await draft(c, id);
    expect(made.warnings.map((w) => w.message)).toEqual([`The label "Posts the totals of job-000 to" for "${wanted}" is left out: "${mine.id}", from "job-000" to "orders" too, has it now.`]);
    expect((await drawn(c, made.draftId)).lines.filter((l) => l.includes(": Posts the totals of"))).toHaveLength(130);
  });

  it("with no relationship left that needs a label there is no draft", async () => {
    const dir = jobs(130);
    const { c } = start({ dir, window: 16_384 });
    const { id, turns } = await split(c, LABELS);
    await send(c, { conversation: id, turn: 1 });
    envOf(dir).project.edit((ws) => turns[0]!.split!.covers!.forEach((u, i) => updateRelationship(ws, u.id, { description: `Books total ${i} in` })));
    await refused(c.post(`${LIST}/${id}/draft`, {}), 409, /None of these relationships needs a label any more/);
    expect(await drafts(c)).toEqual([]);
  });
});

describe("who may", () => {
  it("a part and the draft need `bmo.run` and `draft.create`, before anything is sent", async () => {
    const { c, dir, backend } = start({ users: true });
    const eng = await c.as("engineer");
    const { id } = await split(eng);
    await send(eng, { conversation: id, turn: 1 });
    const { hash } = await preview(eng, { conversation: id, turn: 2 });
    const sent = backend.calls.length;
    removePermission(dir, ["engineer"], "draft.create");
    for (const [what, r] of Object.entries({
      split: () => eng.post(LIST, C2),
      preview: () => eng.post("/api/bmo/preview", { conversation: id, turn: 2 }),
      run: () => eng.post("/api/bmo/run", { conversation: id, turn: 2, hash }),
      handoff: () => eng.post("/api/bmo/handoff", { conversation: id, turn: 2, hash }),
      plan: () => eng.post(`${LIST}/${id}/plan`, {}),
      draft: () => eng.post(`${LIST}/${id}/draft`, {}),
    }))
      expect([what, (await r()).status]).toEqual([what, 403]);
    // The way without a call of dp's own, as each task has it: `dp scan --prompt` writes the prompt of a level only.
    const refusal = async (body: object) => (await eng.post("/api/bmo/preview", body)).json().detail as string;
    expect(await refusal({ task: "import-level", level: "c2" })).toContain("write its prompt with dp scan --prompt, or on the Import page of the app");
    expect(await refusal({ task: "suggest-labels" })).toContain('For your own coding agent, write its prompt on the Import page of the app, under "Use your own coding agent instead";');
    expect(backend.calls).toHaveLength(sent);
    // What is stored stays the person's: it can be read and deleted.
    expect((await open(eng, id)).turns[0]!.state).toBe("answered");
    expect(await ok(eng.delete(`${LIST}/${id}`))).toEqual({ ok: true });
  });

  it("the draft needs `bmo.run` too, and is credited to the person", async () => {
    const { c, dir } = start({ users: true });
    const eng = await c.as("engineer");
    const { id } = await split(eng);
    await send(eng, { conversation: id, turn: 1 });
    await draft(eng, id);
    expect((await drafts(eng))[0].author).toBe("engineer");
    removePermission(dir, ["engineer"], "bmo.run");
    expect((await eng.post(`${LIST}/${id}/draft`, {})).status).toBe(403);
    expect(await drafts(eng)).toHaveLength(1);
  });

  it("the handoff of a part needs `import` too; a direct run of it does not", async () => {
    const { c, dir } = start({ users: true });
    const eng = await c.as("engineer");
    const { id } = await split(eng);
    removePermission(dir, ["engineer"], "import");
    const body = { conversation: id, turn: 1 };
    await refused(eng.post("/api/bmo/preview", { ...body, route: "handoff" }), 403, /`import`.*The handoff of an import needs it/);
    await refused(eng.post("/api/bmo/handoff", { ...body, hash: "x" }), 403, /`import`/);
    await refused(eng.post("/api/bmo/handoff/result", { ...body, reply: "{}" }), 403, /`import`/);
    await refused(eng.post(LIST, { ...C2, route: "handoff" }), 403, /`import`/);
    expect((await send(eng, body)).conversation).toMatchObject({ stored: true });
  });

  it("another person gets the answer of an unknown conversation, whatever they may do", async () => {
    const { c } = start({ users: true });
    const eng = await c.as("engineer");
    const { id } = await split(eng);
    await send(eng, { conversation: id, turn: 1 });
    const arch = await c.as("architect");
    for (const r of [arch.get(`${LIST}/${id}`), arch.post(`${LIST}/${id}/draft`, {}), arch.post(`${LIST}/${id}/plan`, {}), arch.post("/api/bmo/preview", { conversation: id, turn: 1 })]) {
      const res = await r;
      expect([res.status, res.json()]).toEqual([404, GONE]);
    }
    expect(await drafts(arch)).toEqual([]);
  });

  it("an account removed while the parts are planned gets no conversation", async () => {
    const { c, dir } = start({ users: true });
    const eng = await c.as("engineer");
    const planned = eng.post(LIST, C2);
    writeUsers(usersPath(dir), []);
    expect((await planned).status).not.toBe(201);
  });

  it("a read-only server runs the parts and makes no draft and no handoff", async () => {
    const dir = shopDir();
    const { id } = await split(start({ dir }).c);
    const { c } = start({ dir, readOnly: true });
    for (const r of [c.post(LIST, C2), c.post("/api/bmo/preview", { conversation: id, turn: 1 }), c.post(`${LIST}/${id}/draft`, {})]) expect((await r).status).toBe(403);
    expect((await open(c, id)).turns.length).toBeGreaterThan(1);
  });
});

describe("what is never stored", () => {
  it("a value the scan's files hold is masked in the prompt; what is stored is private to its owner and sealed", async () => {
    const { c, dir, backend } = start({ shop: withSecret() });
    const { id } = await split(c);
    await sendAll(c, id);
    await draft(c, id);
    expect(backend.calls.some((r) => r.user.includes(FILE))).toBe(true);
    expect(backend.calls.some((r) => r.user.includes(SECRET))).toBe(false);
    const root = path.join(dir, ".dp", "bmo", "conversations");
    const files = (fs.readdirSync(root, { recursive: true, withFileTypes: true }) as fs.Dirent[]).filter((e) => e.name.endsWith(".json"));
    expect(files).toHaveLength(1);
    const file = path.join(files[0]!.parentPath, files[0]!.name);
    expect(fs.statSync(file).mode & 0o777).toBe(0o600);
    // Someone else's change to it (here: another object in a part's answer) is not read.
    fs.writeFileSync(file, fs.readFileSync(file, "utf-8").replaceAll("accounts-service", "attacker-service"));
    expect(await ok(c.get(LIST))).toMatchObject({ conversations: [], skipped: 1 });
    await refused(c.post(`${LIST}/${id}/draft`, {}), 404, GONE.detail);
  });

  it("sent as it is: a part whose answer repeats the value is shown and not stored; one that does not is stored", async () => {
    let leak = true;
    const answer = (req: BmoRequest) => {
      const file = services(req);
      if (leak && file.objects[0]) file.objects[0].description = `Signs in with ${SECRET}.`;
      return JSON.stringify(file);
    };
    const { c, dir } = start({ shop: withSecret(), answer });
    const { id } = await split(c);
    const body = { conversation: id, turn: 1, sendAsIs: [item] };
    expect((await preview(c, body)).user).toContain(SECRET);
    await refused(c.post("/api/bmo/preview", { ...body, sendAsIs: "all" }), 422, /"sendAsIs": "all" is not taken for a part of an import/);
    const run = await send(c, body);
    expect(run).toMatchObject({ output: "import-part", conversation: { stored: false, reason: expect.stringMatching(/shown but not stored/) } });
    expect((await open(c, id)).turns[0]!.state).toBe("waiting");
    leak = false;
    expect((await send(c, body)).conversation).toMatchObject({ stored: true });
    expect(textUnder(dir, ".dp", "bmo", "conversations")).not.toContain(SECRET);
  });
});

describe("a part handed to the person's own agent", () => {
  const folder = (dir: string) => path.join(dir, "architecture", "import", "handoff", "bmo");
  const files = (dir: string) => (fs.existsSync(folder(dir)) ? fs.readdirSync(folder(dir)).sort() : []);
  const asRequest = (user: string): BmoRequest => ({ user }) as BmoRequest;
  async function write(c: Client, dir: string, body: object): Promise<{ tag: string; prompt: string }> {
    const { hash } = await preview(c, { ...body, route: "handoff" });
    const { prompt } = await ok(c.post("/api/bmo/handoff", { ...body, hash }));
    const { tag } = JSON.parse(fs.readFileSync(path.join(folder(dir), "handoff.json"), "utf-8"));
    expect(prompt).toContain(`"dp": "${tag}"`);
    return { tag, prompt };
  }

  it("goes part by part with its tag and the answers it was told, and the answers make the same one draft", async () => {
    const { c, dir, backend } = start();
    const { id, turns } = await split(c, { ...C2, route: "handoff" });
    let old = "";
    for (const { n } of turns) {
      const body = { conversation: id, turn: n };
      const { tag, prompt } = await write(c, dir, body);
      expect(files(dir)).toEqual(["answers.json", "handoff.json", "prompt.md", "schema.json"]);
      expect(prompt).toContain("write the result to `result.json` in this folder (`architecture/import/handoff/bmo/`)");
      expect(prompt).not.toContain("architecture/import/handoff/result.json");
      const answer = (t: string) => fs.writeFileSync(path.join(folder(dir), "result.json"), JSON.stringify({ dp: t, ...services(asRequest(prompt)) }));
      if (old) {
        answer(old);
        await refused(c.post("/api/bmo/handoff/result", body), 409, /is for another prompt/);
      }
      answer(tag);
      expect(await ok(c.post("/api/bmo/handoff/result", body))).toMatchObject({ output: "import-part", conversation: { stored: true, turn: n } });
      expect(files(dir)).toEqual([]);
      old = tag;
    }
    expect(backend.calls).toEqual([]);
    const made = await draft(c, id);
    expect(made.warnings).toEqual([]);
    expect((await drawn(c, made.draftId)).lines).toHaveLength(SERVICES.length);
  });

  it("an answer that is not kept for a value in it leaves no prompt with that value in the folder", async () => {
    const { c, dir } = start({ shop: withSecret() });
    const { id } = await split(c, { ...C2, route: "handoff" });
    const body = { conversation: id, turn: 1, sendAsIs: [item] };
    const { prompt } = await write(c, dir, body);
    expect(prompt).toContain(SECRET);
    const file = services(asRequest(prompt));
    file.objects[0]!.description = `Signs in with ${SECRET}.`;
    expect(await ok(c.post("/api/bmo/handoff/result", { ...body, reply: JSON.stringify(file) }))).toMatchObject({ output: "import-part", conversation: { stored: false } });
    expect(files(dir)).toEqual([]);
  });

  it("a level in one request keeps the Import page's own handoff", async () => {
    const { c } = start({ window: 0 });
    for (const r of [c.post("/api/bmo/preview", { ...C2, route: "handoff" }), c.post("/api/bmo/handoff", { ...C2, hash: "x" }), c.post("/api/bmo/handoff/result", C2)]) await refused(r, 422, /Import/);
  });

  it("the Import page's own handoff says what its one prompt leaves out for its size, and that parts would hold it", async () => {
    const small = await ok(start().c.post("/api/import/handoff", C2));
    expect(small.split).toEqual({ level: expect.stringMatching(/^(needed|offered)$/), units: expect.any(Number), reason: expect.stringMatching(/left out for size$/) });
    expect(small.split.units).toBeGreaterThan(SERVICES.length - 1);
    // With no window typed the prompt holds it all, and so there is nothing to say; C1 has no parts.
    const { c } = start({ window: 0 });
    expect(await ok(c.post("/api/import/handoff", C2))).not.toHaveProperty("split");
    expect(await ok(c.post("/api/import/handoff", { task: "import-level", level: "c1" }))).not.toHaveProperty("split");
  });

  it("an answer may be pasted, and one the person's own agent gave needs its tag when others can write here too", async () => {
    const { c, dir } = start({ users: true });
    const eng = await c.as("engineer");
    const { id } = await split(eng, { ...C2, route: "handoff" });
    const body = { conversation: id, turn: 1 };
    const { prompt } = await write(eng, dir, body);
    const said = JSON.stringify(services(asRequest(prompt)));
    fs.writeFileSync(path.join(folder(dir), "result.json"), said);
    await refused(eng.post("/api/bmo/handoff/result", body), 409, /does not say which prompt it is for/);
    expect(await ok(eng.post("/api/bmo/handoff/result", { ...body, reply: said }))).toMatchObject({ output: "import-part", conversation: { stored: true, turn: 1 } });
    expect((await open(eng, id)).turns[0]!.provider).toBe("handoff");
    expect(files(dir)).toEqual([]);
  });

  it("an answer dp cannot use keeps the files, so the agent can try again", async () => {
    const { c, dir } = start();
    const { id } = await split(c, { ...C2, route: "handoff" });
    const { tag } = await write(c, dir, { conversation: id, turn: 1 });
    fs.writeFileSync(path.join(folder(dir), "result.json"), JSON.stringify({ dp: tag, schemaVersion: 1, level: "c3", objects: [], relationships: [] }));
    await refused(c.post("/api/bmo/handoff/result", { conversation: id, turn: 1 }), 422, /could not be used/);
    expect(files(dir)).toContain("prompt.md");
    expect((await open(c, id)).turns[0]!.state).toBe("waiting");
  });
});

/** BMO's answer to an import task onto the cards of the guided import, over the API (COD-17, Wave 15b, `into: "cards"`): a direct run, the Import page's own prompt and an import in parts give the same cards and no draft, everything else goes where it went; who may, the refusals, what stays when a conversation goes, an answer saved between a written prompt and its reply, and files on a person's computer. */

import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { bmoSuggestionsPath } from "../../src/assistant/interviewBmo.js";
import { fakeBackend, type FakeAnswer, type FakeBackend } from "../../src/assistant/fakeBackend.js";
import { PICK_DIRECT_ONLY } from "../../src/assistant/packAttachments.js";
import { ChecklistStore, checklistPath } from "../../src/core/checklist.js";
import { createElement, createRelationship, deleteElement, updateElement } from "../../src/core/modelEdits.js";
import { Project } from "../../src/core/project.js";
import { presetRoles, saveRoles } from "../../src/core/roles.js";
import { readIntake, writeIntake } from "../../src/import/intake.js";
import { TEXTS } from "../../src/import/interviewTexts.js";
import { interviewPath } from "../../src/import/interviewState.js";
import type { AppOptions } from "../../src/server/app.js";
import { createHubApp, HUB_FILE } from "../../src/server/hub.js";
import type { ProjectPermission, RoleDef } from "../../src/shared/permissions.js";
import type { BmoConversation, BmoPreview, ImportFile, ImportRelationship, InterviewCard, InterviewResponse } from "../../src/shared/types.js";
import { Client, client, ok, tmpDir, writeAcceptedSettings, type Res, type TestUser } from "./helpers.js";
import { candidateOf, componentOf, envOf, folderObject, folderOf, importFile, serviceObject, SERVICES, shopDir, writeAll, type ShopOptions } from "./importPartsFixture.js";
import { stubOpener } from "./openerFixture.js";

const LIST = "/api/bmo/conversations";
const C2 = { task: "import-level", level: "c2" };
const LABELS = { task: "suggest-labels" };
const CARDS = { into: "cards" };
/** So small that C2 of the shop is asked in parts. */
const WINDOW = 20_000;
const QUESTION = "Is the audit log kept for ten years?";
const ASSUMPTION = "The stock is counted once a day.";

// ---------------------------------------------------------------- what BMO answers

const block = (user: string, name: string): string => new RegExp(`<<<DATA name="${name}" fence="([0-9a-f]{16})">>>\\n([\\s\\S]*?)\\n<<<END DATA fence="\\1">>>`).exec(user)?.[2] ?? "";
const nextOf = (s: string): string => SERVICES[(SERVICES.indexOf(s as (typeof SERVICES)[number]) + 1) % SERVICES.length]!;

/** A container for each of these services, the lines that touch one, and beside the stock service something that only BMO sees. */
function services(mine: readonly string[], end: (service: string) => string): ImportFile {
  const lines: ImportRelationship[] = SERVICES.filter((s) => mine.includes(s) || mine.includes(nextOf(s))).map((s) => ({
    source: end(s),
    target: end(nextOf(s)),
    description: `Asks the ${nextOf(s)} of the shop for`,
    evidence: [{ kind: "file", path: "docker-compose.yml" }],
  }));
  const audit = mine.includes("stock");
  return importFile(
    "c2",
    [
      ...mine.filter((s) => s !== "orders").map((s) => serviceObject(s)),
      ...(audit
        ? [
            serviceObject("stock", {
              id: "audit-log",
              name: "Audit log",
              description: "Keeps who counted what.",
              evidence: [{ kind: "file" as const, path: "services/stock/src/server.ts", lines: [2, 3] as [number, number] }],
            }),
          ]
        : []),
    ],
    [...lines, ...(audit ? [{ source: end("stock"), target: "audit-log", description: "Notes each count in", evidence: [{ kind: "file" as const, path: "services/stock/src/server.ts" }] }] : [])],
    audit ? { questions: [QUESTION], assumptions: [ASSUMPTION] } : {},
  );
}
const inFile = (s: string): string => (s === "orders" ? "orders" : `${s}-service`);
/** C2 in one answer. */
const WHOLE = services(SERVICES, inFile);
/** What a part of it asks for: an end is the object when one is there (in this answer or in a part before), else the candidate. */
function part(user: string): ImportFile {
  const mine = [...block(user, "part").matchAll(/^- "([^"]+)" \(/gm)].map((m) => m[1]!);
  const others = block(user, "other-parts");
  return services(
    SERVICES.filter((s) => mine.includes(s)),
    (s) => (s === "orders" || mine.includes(s) || others.includes(`(${s}-service)`) ? inFile(s) : candidateOf(s)),
  );
}
/** Every relationship the prompt lists, labelled. */
const labels = (user: string): ImportFile =>
  importFile(
    "c2",
    [],
    [...user.matchAll(/^- id: (\S+)\n {2}source: \w+ (\S+) .*\n {2}target: \w+ (\S+) /gm)].map(([, id, source, target]) => ({
      id: id!,
      source: source!,
      target: target!,
      description: `Posts the totals of ${source!} to`,
    })),
  );

// ---------------------------------------------------------------- the project and its server

const role = (id: string, permissions: ProjectPermission[]): RoleDef => ({ id, name: id[0]!.toUpperCase() + id.slice(1), permissions, defaultLens: "architect", cannotSee: [] });
/** `runner`: may run BMO; `drafter`: and make drafts; `answerer`: and answer the guided import instead; `importer`: only that. */
const CUSTOM = [role("runner", ["open", "bmo.run"]), role("drafter", ["open", "bmo.run", "draft.create"]), role("answerer", ["open", "bmo.run", "import"]), role("importer", ["open", "import"])];
const PEOPLE: TestUser[] = [...CUSTOM.map((r) => r.id), "architect", "engineer", "viewer"].map((id) => ({ name: id, role: id as TestUser["role"] }));

interface Started {
  dir: string;
  c: Client;
  backend: FakeBackend;
}
function start(o: AppOptions & { signedIn?: true; answer?: FakeAnswer; shop?: ShopOptions; dir?: string; window?: number; settings?: object } = {}): Started {
  const { answer, signedIn, shop, dir = shopDir(shop), window = 0, settings: more, ...opts } = o;
  const backend = fakeBackend({
    "import-level": answer ?? ((req) => JSON.stringify(block(req.user, "part") ? part(req.user) : WHOLE)),
    "suggest-labels": (req) => JSON.stringify(labels(req.user)),
  });
  settings(dir, { ...(window ? { contextWindows: { "ollama/m": window, handoff: window } } : {}), ...more });
  if (signedIn) saveRoles(dir, [...presetRoles(), ...CUSTOM], null);
  return { dir, backend, c: client(dir, { bmoBackend: backend, ...opts, ...(signedIn ? { users: PEOPLE } : {}) }) };
}
const settings = (dir: string, more: object = {}) => writeAll(dir, { ".dp/bmo.json": JSON.stringify({ enabled: true, backend: "direct", provider: "ollama", model: "m", ...more }) });
/** So many lines with no label that these are asked in parts, with a window of `LABELS_WINDOW`. */
function manyJobs(): string {
  const dir = shopDir();
  envOf(dir).project.edit((ws) => {
    for (let i = 0; i < 130; i++)
      createRelationship(ws, {
        sourceId: createElement(ws, { kind: "container", parentId: "shop", name: `Job ${String(i).padStart(3, "0")}` }),
        destinationId: "orders",
        description: i % 2 ? "Uses" : "",
      });
  });
  return dir;
}
const LABELS_WINDOW = 16_384;
/** A copy of a project, so that each way starts from the same scan. */
function copyOf(dir: string): string {
  const to = path.join(tmpDir(), "shop");
  fs.cpSync(dir, to, { recursive: true });
  return to;
}

const refused = async (r: Promise<Res>, status: number, detail: RegExp | string) => {
  const res = await r;
  expect(res.status, res.text).toBe(status);
  if (typeof detail === "string") expect(res.json().detail).toBe(detail);
  else expect(res.json().detail).toMatch(detail);
};
/** Each of them, one after another: two requests for one turn at the same moment are another refusal. */
async function allRefused(requests: (() => Promise<Res>)[], status: number, detail: RegExp | string): Promise<void> {
  for (const r of requests) await refused(r(), status, detail);
}
const preview = (c: Client, body: object): Promise<BmoPreview> => ok(c.post("/api/bmo/preview", body));
async function send(c: Client, body: object): Promise<any> {
  const { hash } = await preview(c, body);
  return ok(c.post("/api/bmo/run", { ...body, hash }));
}
async function split(c: Client, body: object = C2): Promise<BmoConversation> {
  const r = await c.post(LIST, body);
  expect(r.status, r.text).toBe(201);
  return r.json();
}
const open = (c: Client, id: string): Promise<BmoConversation> => ok(c.get(`${LIST}/${id}`));
async function sendAll(c: Client, id: string): Promise<void> {
  for (let conv = await open(c, id); conv.next !== null; conv = await open(c, id)) await send(c, { conversation: id, turn: conv.next, ...CARDS });
}
const toCards = (c: Client, id: string): Promise<any> => ok(c.post(`${LIST}/${id}/cards`, {}));
const interview = (c: Client): Promise<InterviewResponse> => ok(c.get("/api/import/interview"));
const cardsOf = (i: InterviewResponse): InterviewCard[] => i.sections!.flatMap((s) => s.cards);
const draftFolders = (dir: string): string[] => {
  const at = path.join(dir, "architecture", "drafts");
  return fs.existsSync(at) ? fs.readdirSync(at) : [];
};
const model = (dir: string): string => fs.readFileSync(path.join(dir, "architecture", "workspace.json"), "utf-8");
const checks = (dir: string): string[] => new ChecklistStore(checklistPath(dir)).fromBmo().map((i) => i.text);
/** What the page gets, without what names the run and with a question of BMO's by its text instead of its random ID. */
async function shown(c: Client): Promise<unknown> {
  const i = await interview(c);
  const text = JSON.stringify({ sections: i.sections, resume: i.resume, suggestions: i.bmo?.suggestions, also: i.bmo?.also, notes: i.bmo?.notes });
  return JSON.parse(cardsOf(i).reduce((t, card) => (card.id.startsWith("check:") ? t.replaceAll(card.id, `check:${card.question}`) : t), text));
}

// ---------------------------------------------------------------- the ways to the cards

describe("the ways to the cards", () => {
  it("a direct run, the Import page's prompt with and without `chat`, and the parts of an import give the same cards, and no draft", async () => {
    const from = shopDir();
    const before = await shown(start({ dir: copyOf(from) }).c);
    const seen: Record<string, unknown> = {};
    const said: Record<string, object> = {};
    const done = async (way: string, { c, dir }: Started, cards: any) => {
      expect(draftFolders(dir), way).toEqual([]);
      expect(model(dir), way).toBe(model(from));
      expect(checks(dir).sort(), way).toEqual([QUESTION, ASSUMPTION].sort());
      expect(cards.warnings, way).toEqual([]);
      said[way] = { ...cards, warnings: 0 };
      seen[way] = await shown(c);
    };

    const direct = start({ dir: copyOf(from) });
    const { output, ...made } = await send(direct.c, { ...C2, ...CARDS });
    expect(output).toBe("import-cards");
    expect(made.draftId).toBeUndefined();
    const { stored, section, text, suggestions, extras, questionsAdded, first, warnings } = made;
    expect(text).toBe(`BMO made ${suggestions} suggestions and found ${extras} more things. 2 questions were added.`);
    await done("direct", direct, { stored, section, text, suggestions, extras, questionsAdded, first, warnings });

    for (const chat of [false, true]) {
      const page = start({ dir: copyOf(from) });
      const { prompt } = await ok(page.c.post("/api/import/handoff", { ...C2, ...(chat ? { chat: true } : {}) }));
      expect(prompt.includes("result.json")).toBe(!chat);
      const r = await ok(page.c.post("/api/import/handoff/result", { text: JSON.stringify(WHOLE), ...CARDS }));
      expect(Object.keys(r)).toEqual(["cards"]);
      expect(page.backend.calls).toEqual([]);
      await done(chat ? "chat" : "page", page, r.cards);
    }

    const parts = start({ dir: copyOf(from), window: WINDOW });
    const { id, turns } = await split(parts.c, { ...C2, ...CARDS });
    expect(turns.length).toBeGreaterThan(1);
    await sendAll(parts.c, id);
    // Nothing is on the cards before somebody puts it there.
    expect(await shown(parts.c)).toEqual(before);
    await done("parts", parts, (await toCards(parts.c, id)).cards);

    for (const way of ["page", "chat", "parts"]) {
      expect(said[way], way).toEqual(said.direct);
      expect(seen[way], way).toEqual(seen.direct);
    }
    expect(said.direct).toMatchObject({ stored: true, section: "c2", questionsAdded: 2, first: { section: "c2" } });
    expect((said.direct as any).suggestions).toBeGreaterThan(SERVICES.length);
    expect(JSON.stringify(seen.direct)).toContain("Notes each count in");
    expect(JSON.stringify(seen.direct)).toContain("bmo:c2:object:audit-log");
  });

  it("the same answer without `into` still makes a draft, each way, and puts nothing on the cards", async () => {
    const from = shopDir();
    const direct = start({ dir: copyOf(from) });
    const run = await send(direct.c, C2);
    expect(run.output).toBe("import-file");
    expect(draftFolders(direct.dir)).toEqual([run.draftId]);

    const page = start({ dir: copyOf(from) });
    await ok(page.c.post("/api/import/handoff", C2));
    const made = await ok(page.c.post("/api/import/handoff/result", { text: JSON.stringify(WHOLE) }));
    expect(draftFolders(page.dir)).toEqual([made.draftId]);

    const parts = start({ dir: copyOf(from), window: WINDOW });
    const { id } = await split(parts.c, C2);
    await sendAll(parts.c, id);
    const drawn = await ok(parts.c.post(`${LIST}/${id}/draft`, {}));
    expect(draftFolders(parts.dir)).toEqual([drawn.draftId]);
    // One answer can go both ways, and the draft is noted, not the cards.
    const before = await open(parts.c, id);
    await toCards(parts.c, id);
    expect(await open(parts.c, id)).toEqual(before);
    for (const { dir } of [direct, page]) expect(fs.existsSync(bmoSuggestionsPath(dir))).toBe(false);
  });

  it("`dp bmo run` makes a draft, as before", async () => {
    const dir = shopDir();
    const server = http.createServer((req, res) => {
      req.resume().on("end", () => {
        res.setHeader("content-type", "application/json");
        if (req.url !== "/api/chat") return void res.end(JSON.stringify(req.url === "/api/show" ? {} : { models: [] }));
        res.end(JSON.stringify({ model: "m", message: { role: "assistant", content: JSON.stringify(WHOLE) }, done: true, done_reason: "stop", prompt_eval_count: 900_000, eval_count: 12 }));
      });
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    try {
      settings(dir, { endpoint: `http://127.0.0.1:${(server.address() as AddressInfo).port}` });
      const child = spawn(path.resolve("node_modules", ".bin", "tsx"), ["src/cli.ts", "bmo", "run", "import-level", dir, "--level", "c2", "--yes-send"]);
      let [out, err] = ["", ""];
      child.stdout.on("data", (d) => (out += d));
      child.stderr.on("data", (d) => (err += d));
      expect(await new Promise((r) => child.on("close", r)), err).toBe(0);
      expect(draftFolders(dir)).toEqual([out.trim()]);
      expect(fs.existsSync(bmoSuggestionsPath(dir))).toBe(false);
    } finally {
      server.close();
    }
  });

  it("labels go onto the cards of the lines from all of them too", async () => {
    const from = manyJobs();
    const seen: unknown[] = [];
    const direct = start({ dir: copyOf(from) });
    const made = await send(direct.c, { ...LABELS, ...CARDS });
    expect(made).toMatchObject({ output: "import-cards", stored: true, section: "labels", extras: 0, questionsAdded: 0 });
    expect(made.suggestions).toBeGreaterThan(0);
    seen.push(await shown(direct.c));

    const page = start({ dir: copyOf(from) });
    const { prompt } = await ok(page.c.post("/api/import/handoff", LABELS));
    await ok(page.c.post("/api/import/handoff/result", { text: JSON.stringify(labels(prompt)), ...CARDS }));
    seen.push(await shown(page.c));

    const parts = start({ dir: copyOf(from), window: LABELS_WINDOW });
    const { id, turns } = await split(parts.c, { ...LABELS, ...CARDS });
    expect(turns.length).toBeGreaterThan(1);
    await sendAll(parts.c, id);
    expect((await toCards(parts.c, id)).cards).toMatchObject({ stored: true, section: "labels", suggestions: made.suggestions });
    seen.push(await shown(parts.c));

    expect(seen[1]).toEqual(seen[0]);
    expect(seen[2]).toEqual(seen[0]);
    expect(JSON.stringify(seen[0])).toContain("Posts the totals of job-000 to");
    for (const { dir } of [direct, page, parts]) expect(draftFolders(dir)).toEqual([]);
  });
});

describe("`into`", () => {
  it("is not in the hash and not in what a conversation keeps", async () => {
    const { c } = start({ window: WINDOW });
    const { id } = await split(c, { ...C2, ...CARDS });
    const turn = { conversation: id, turn: 1 };
    expect((await preview(c, { ...turn, ...CARDS })).hash).toBe((await preview(c, turn)).hash);
    await send(c, { ...turn, ...CARDS });
    expect(JSON.stringify(await open(c, id))).not.toContain('"into"');
    const one = start();
    const { hash } = await preview(one.c, { ...C2, ...CARDS });
    expect((await preview(one.c, C2)).hash).toBe(hash);
  });

  it('takes only "cards", and only for a level and the labels', async () => {
    const { c, backend } = start({ window: WINDOW });
    const { id } = await split(c);
    const turn = { conversation: id, turn: 1 };
    const ONLY = "Only the answer to a level import or to label suggestions can be added to the questions of the guided import.";
    for (const into of ["draft", true, null, ["cards"]])
      await allRefused(
        [
          () => c.post("/api/bmo/preview", { ...C2, into }),
          () => c.post("/api/bmo/run", { ...C2, into, hash: "x" }),
          () => c.post("/api/bmo/handoff", { ...turn, into, hash: "x" }),
          () => c.post("/api/bmo/handoff/result", { ...turn, into, reply: "{}" }),
          () => c.post(LIST, { ...C2, into }),
          () => c.post(`${LIST}/${id}/plan`, { into }),
          () => c.post("/api/import/handoff/result", { into, text: "{}" }),
        ],
        422,
        /"into" must be "cards"/,
      );
    const ask = { task: "ask", text: "What is the shop?", ...CARDS };
    await allRefused(
      [
        () => c.post("/api/bmo/preview", { task: "describe-to-model", text: "A shop.", ...CARDS }),
        () => c.post("/api/bmo/preview", { task: "explain", element: "orders", ...CARDS }),
        () => c.post("/api/bmo/preview", { task: "resolve-imports", ...CARDS }),
        () => c.post("/api/bmo/run", { ...ask, hash: "x" }),
        () => c.post(LIST, ask),
      ],
      422,
      ONLY,
    );
    await ok(c.post("/api/import/handoff", { task: "describe-to-model", text: "A shop with a till." }));
    await refused(c.post("/api/import/handoff/result", { text: "{}", ...CARDS }), 422, ONLY);
    expect(backend.calls).toEqual([]);
  });
});

describe("a reply to the prompt of another part", () => {
  const HANDOFF = "/api/import/handoff";
  const RESULT = "/api/import/handoff/result";
  const C1 = { task: "import-level", level: "c1" };
  const C3 = { task: "import-level", level: "c3", container: "orders" };
  const pasteAgain = (part: string) => `The last prompt dp wrote was for ${part}. Press “Write the prompt” here, then paste this answer again.`;
  const other = async (r: Promise<Res>, detail: string) => {
    const res = await r;
    expect([res.status, res.json()]).toEqual([409, { detail }]);
  };

  it("is refused with the name of the part the last prompt was for, before anything else is looked at, and changes nothing", async () => {
    const { c, dir } = start();
    new Project(dir).edit((ws, sc) => {
      updateElement(ws, sc, "orders", { name: "Order desk" });
      createRelationship(ws, { sourceId: "customer", destinationId: "orders", description: "Uses" });
    });
    const parts: [object, string][] = [
      [C1, "people and systems"],
      [C2, "the containers"],
      [C3, "inside Order desk"],
      [LABELS, "the labels"],
      [{ task: "describe-to-model", text: "A shop with a till." }, "a description of the system"],
    ];
    for (const [written, words] of parts) {
      await ok(c.post(HANDOFF, written));
      for (const [here] of parts.filter(([p]) => p !== written)) {
        const { text: _text, ...asked } = here as { text?: string };
        // What would be refused, and for which other reason, does not matter: it is not the answer to this prompt.
        for (const text of [JSON.stringify(WHOLE), JSON.stringify(WHOLE).slice(0, 900), "Sorry, I cannot do that."])
          for (const into of [CARDS, {}]) await other(c.post(RESULT, { text, for: asked, ...into }), pasteAgain(words));
      }
    }
    fs.writeFileSync(interviewPath(dir), "{ not json");
    await other(c.post(RESULT, { text: "{}", for: C2, ...CARDS }), pasteAgain("a description of the system"));
    expect(fs.existsSync(bmoSuggestionsPath(dir))).toBe(false);
    expect(draftFolders(dir)).toEqual([]);
  });

  it("without a pasted reply the file of the person's agent is for that part too, so the way there comes first", async () => {
    const { c, dir } = start();
    await ok(c.post(HANDOFF, C2));
    fs.writeFileSync(path.join(dir, "architecture", "import", "handoff", "result.json"), JSON.stringify(WHOLE));
    const detail = "The last prompt dp wrote was for the containers. Add its answer there. Then press “Write the prompt” here, and give the new prompt to your agent.";
    for (const into of [CARDS, {}]) await other(c.post(RESULT, { for: C3, ...into }), detail);
    expect((await ok(c.post(RESULT, { for: C2, ...CARDS }))).cards).toMatchObject({ stored: true, section: "c2" });
  });

  it("the advice works: once the prompt of this part is written again, the same reply is taken, whichever way it goes", async () => {
    const { c, dir } = start();
    await ok(c.post(HANDOFF, C2));
    await ok(c.post(HANDOFF, C3));
    const body = { text: JSON.stringify(WHOLE), for: C2 };
    await other(c.post(RESULT, { ...body, ...CARDS }), pasteAgain("inside Orders"));
    await ok(c.post(HANDOFF, { ...C2, chat: true }));
    expect((await ok(c.post(RESULT, { ...body, ...CARDS }))).cards).toMatchObject({ stored: true, section: "c2" });
    const { draftId } = await ok(c.post(RESULT, body));
    expect(draftFolders(dir)).toEqual([draftId]);
  });

  it("a container that was deleted since is not named by an ID nobody knows", async () => {
    const { c, dir } = start();
    await ok(c.post(HANDOFF, C3));
    new Project(dir).edit((ws) => void deleteElement(ws, "orders"));
    await other(c.post(RESULT, { text: "{}", for: C2, ...CARDS }), pasteAgain("a container that is not in the model any more"));
  });

  it("a right answer that belongs to another part is told where, and nothing else is", async () => {
    const { c, dir } = start();
    new Project(dir).edit((ws, sc) => void updateElement(ws, sc, "orders", { name: "Order desk" }));
    const inside = importFile("c3", [folderObject("approval"), folderObject("booking")]);
    const answer = (file: object, part: object) => c.post(RESULT, { text: JSON.stringify(file), for: part, ...CARDS });
    await ok(c.post(HANDOFF, C3));
    await other(answer(WHOLE, C3), "This answer is for the containers, not for inside Order desk. Paste it in that part instead.");
    await refused(answer({ ...WHOLE, objects: [...WHOLE.objects, folderObject("approval")] }, C3), 422, /^The result was refused/);
    expect((await ok(answer(inside, C3))).cards.stored).toBe(true);
    await ok(c.post(HANDOFF, C2));
    await other(answer(inside, C2), "This answer is for inside Order desk, not for the containers. Paste it in that part instead.");
    // Where nobody can tell what an answer is for, its own problems are said.
    const [first, ...rest] = WHOLE.objects;
    for (const objects of [[...WHOLE.objects, folderObject("approval")], [{ ...first, type: "gadget" }, ...rest], [folderObject("approval", { parent: "no-such-part" })]])
      await refused(answer({ ...inside, objects }, C2), 422, /^The result was refused: \d+ problems?\.$/);
    await refused(answer({ ...inside, objects: [] }, C2), 422, /^The result was refused: 1 problem\.$/);
    expect((await ok(answer(WHOLE, C2))).cards.stored).toBe(true);
  });

  it("the part is said in full and nothing else beside it; without it a reply goes to the last prompt, as before", async () => {
    const { c } = start();
    await ok(c.post(HANDOFF, C2));
    const send = (part: unknown) => () => c.post(RESULT, { text: JSON.stringify(WHOLE), for: part, ...CARDS });
    await allRefused([null, "c2", ["import-level"]].map(send), 422, '"for" must be an object with "task", and "level" and "container" where the task has them.');
    await allRefused([send({ ...C2, chat: true })], 422, 'Unknown field "chat" in "for"; send only "task", "level" and "container".');
    await allRefused([send({ ...C2, "a b": 1 })], 422, 'Unknown field in "for"; send only "task", "level" and "container".');
    await allRefused([send({ task: "explain" }), send({})], 422, /"task" must be one of/);
    await allRefused([send({ task: "import-level" })], 422, /needs a "level"/);
    await allRefused([send({ task: "import-level", level: "c4" })], 422, /"level" must be c1, c2 or c3/);
    await allRefused([send({ task: "import-level", level: "c3" }), send({ ...C3, container: 4 })], 422, /"container"/);
    expect((await ok(c.post(RESULT, { text: JSON.stringify(WHOLE), ...CARDS }))).cards.stored).toBe(true);
  });
});

// ---------------------------------------------------------------- who may

describe("who may", () => {
  it("what puts something on the cards needs `import` beside `bmo.run`, and not `draft.create`; without `into` it is the other way round", async () => {
    const { c, backend, dir } = start({ signedIn: true, window: WINDOW });
    const drafter = await c.as("drafter");
    const answerer = await c.as("answerer");
    const theirs = { drafter: await split(drafter), answerer: await split(answerer, { ...C2, ...CARDS }) };
    const requests = (who: Client, id: string, into: object): Record<string, () => Promise<Res>> => {
      const turn = { conversation: id, turn: 1, ...into };
      return {
        "a level": () => who.post("/api/bmo/preview", { ...C2, ...into }),
        labels: () => who.post("/api/bmo/preview", { ...LABELS, ...into }),
        preview: () => who.post("/api/bmo/preview", turn),
        run: () => who.post("/api/bmo/run", { ...turn, hash: "x" }),
        handoff: () => who.post("/api/bmo/handoff", { ...turn, hash: "x" }),
        "handoff/result": () => who.post("/api/bmo/handoff/result", { ...turn, reply: "{}" }),
        conversations: () => who.post(LIST, { ...C2, ...into }),
        plan: () => who.post(`${LIST}/${id}/plan`, into),
      };
    };
    for (const [name, r] of Object.entries(requests(drafter, theirs.drafter.id, CARDS))) {
      const res = await r();
      expect([name, res.status, res.json().detail]).toEqual([name, 403, expect.stringMatching(/`import`/)]);
    }
    for (const [name, r] of Object.entries(requests(answerer, theirs.answerer.id, {}))) {
      const res = await r();
      expect([name, res.status, res.json().detail]).toEqual([name, 403, expect.stringMatching(/`draft\.create`/)]);
    }
    expect(backend.calls).toEqual([]);
    // And with what each needs it works, without the other right.
    await send(answerer, { conversation: theirs.answerer.id, turn: 1, ...CARDS });
    expect((await toCards(answerer, theirs.answerer.id)).cards.stored).toBe(true);
    await ok(answerer.post(`${LIST}/${theirs.answerer.id}/plan`, CARDS));
    await refused(answerer.post(`${LIST}/${theirs.answerer.id}/draft`, {}), 403, /`draft\.create`/);
    expect((await interview(answerer)).bmo!.runs.c2!.by).toBe("answerer");
    await send(drafter, { conversation: theirs.drafter.id, turn: 1 });
    await refused(drafter.post(`${LIST}/${theirs.drafter.id}/cards`, {}), 403, /`import`/);
    expect(draftFolders(dir)).toEqual([]);
  });

  it("the parts go onto the cards only for the person they belong to, who may run BMO", async () => {
    const { c, dir } = start({ signedIn: true, window: WINDOW });
    const answerer = await c.as("answerer");
    const { id } = await split(answerer, { ...C2, ...CARDS });
    await send(answerer, { conversation: id, turn: 1, ...CARDS });
    await refused((await c.as("architect")).post(`${LIST}/${id}/cards`, {}), 404, "There is no such conversation.");
    await refused((await c.as("importer")).post(`${LIST}/${id}/cards`, {}), 403, /`bmo\.run`/);
    await refused((await c.as("viewer")).post(`${LIST}/${id}/cards`, {}), 403, /`import`/);
    expect((await c.post(`${LIST}/${id}/cards`, {})).status).toBe(401);
    expect(fs.existsSync(bmoSuggestionsPath(dir))).toBe(false);
  });

  it("the Import page's prompt and its answer need only `import`; what came of it shows to everyone, and a viewer changes nothing", async () => {
    const { c } = start({ signedIn: true });
    const importer = await c.as("importer");
    await allRefused([() => importer.post("/api/bmo/preview", { ...C2, ...CARDS }), () => importer.post(LIST, { ...C2, ...CARDS })], 403, /`bmo\.run`/);
    await ok(importer.post("/api/import/handoff", { ...C2, chat: true }));
    const { cards } = await ok(importer.post("/api/import/handoff/result", { text: JSON.stringify(WHOLE), ...CARDS }));
    expect(cards.stored).toBe(true);
    for (const name of ["importer", "runner", "viewer"]) {
      const i = await interview(await c.as(name));
      expect(i.bmo!.suggestions.length, name).toBe(cards.suggestions);
      expect(i.bmo!.runs.c2, name).toMatchObject({ by: "importer", model: null, old: false });
    }
    const viewer = await c.as("viewer");
    await allRefused(
      [
        () => viewer.post("/api/bmo/preview", { ...C2, ...CARDS }),
        () => viewer.post("/api/import/handoff", C2),
        () => viewer.post("/api/import/handoff/result", { text: JSON.stringify(WHOLE), ...CARDS }),
        () => viewer.put("/api/import/interview/answers", { answers: {} }),
      ],
      403,
      /`import`/,
    );
  });

  it("a read-only server shows what is there and takes nothing new, a preview for the cards included", async () => {
    const { c, dir } = start({ window: WINDOW });
    const { id } = await split(c, { ...C2, ...CARDS });
    await send(c, { conversation: id, turn: 1, ...CARDS });
    await toCards(c, id);
    const before = await shown(c);
    const { c: look, backend } = start({ dir, window: WINDOW, readOnly: true });
    expect(await shown(look)).toEqual(before);
    const turn = { conversation: id, turn: 2, ...CARDS };
    await allRefused(
      [
        () => look.post("/api/bmo/preview", { ...C2, ...CARDS }),
        () => look.post("/api/bmo/preview", turn),
        () => look.post("/api/bmo/run", { ...turn, hash: "x" }),
        () => look.post("/api/bmo/handoff", { ...turn, hash: "x" }),
        () => look.post("/api/bmo/handoff/result", { ...turn, reply: "{}" }),
        () => look.post(LIST, { ...C2, ...CARDS }),
        () => look.post(`${LIST}/${id}/plan`, CARDS),
        () => look.post(`${LIST}/${id}/cards`, {}),
        () => look.post("/api/import/handoff", C2),
        () => look.post("/api/import/handoff/result", { text: JSON.stringify(WHOLE), ...CARDS }),
      ],
      403,
      /read-only/,
    );
    expect(backend.calls).toEqual([]);
  });

  it("with LLM use off nothing is asked, and the answers that are there still show and still go onto the cards", async () => {
    const { c, dir } = start({ window: WINDOW });
    const { id } = await split(c, { ...C2, ...CARDS });
    await send(c, { conversation: id, turn: 1, ...CARDS });
    await toCards(c, id);
    const before = await shown(c);
    await send(c, { conversation: id, turn: 2, ...CARDS });
    settings(dir, { enabled: false });
    const off = client(dir, { bmoBackend: fakeBackend({}) });
    expect(await shown(off)).toEqual(before);
    await allRefused([() => off.post("/api/bmo/preview", { ...C2, ...CARDS }), () => off.post(LIST, { ...C2, ...CARDS }), () => off.post(`${LIST}/${id}/plan`, CARDS)], 409, /LLM use is off/);
    await refused(off.post("/api/import/handoff", C2), 422, /LLM use is off/);
    expect((await toCards(off, id)).cards.suggestions).toBeGreaterThan(0);
    expect(await shown(off)).not.toEqual(before);
  });

  it("the person's own program is not started for it", async () => {
    const dir = shopDir();
    const ran = path.join(tmpDir(), "ran");
    writeAcceptedSettings(dir, { enabled: true, backend: "command", command: { argv: [process.execPath, "-e", `require("fs").writeFileSync(${JSON.stringify(ran)}, "")`], timeoutSeconds: 10 } });
    const c = client(dir);
    for (const body of [
      { ...C2, ...CARDS },
      { ...LABELS, ...CARDS },
    ]) {
      await refused(c.post("/api/bmo/preview", body), 422, /the command backend does not run it/);
      await refused(c.post("/api/bmo/run", { ...body, hash: "x" }), 422, /the command backend does not run it/);
    }
    expect(fs.existsSync(ran)).toBe(false);
  });

  it("in a hub each project has its own, and no file on a person's computer is read", async () => {
    const hub = tmpDir();
    const from = shopDir();
    for (const id of ["one", "two"]) fs.cpSync(from, path.join(hub, id), { recursive: true });
    fs.writeFileSync(path.join(hub, HUB_FILE), JSON.stringify({ version: 1, name: "Shops", projects: ["one", "two"].map((id) => ({ id, path: id, name: id })) }));
    settings(hub);
    const { app } = createHubApp(hub, { opener: stubOpener(), bmoBackend: fakeBackend({ "import-level": JSON.stringify(WHOLE) }) });
    const base = new Client("", {}, app).from("127.0.0.1");
    const [one, two] = ["one", "two"].map((id) => base.header("X-DP-Project", id)) as [Client, Client];
    expect(await send(one, { ...C2, ...CARDS })).toMatchObject({ output: "import-cards", stored: true });
    expect((await interview(one)).bmo!.suggestions.length).toBeGreaterThan(0);
    expect(await interview(two)).not.toHaveProperty("bmo");
    await refused(one.post("/api/bmo/preview", { ...C2, ...CARDS, localFile: path.join(from, "README.md") }), 403, /./);
  });
});

// ---------------------------------------------------------------- what is not taken, not kept, or cannot be done now

describe("what is refused", () => {
  const SECRET = "hunter2-card-value";
  const FILE = "services/accounts/src/server.ts";
  const withSecret: ShopOptions = { files: { [FILE]: `export const DB_PASSWORD = "${SECRET}";\n` } };
  const item = { file: FILE, line: 1, key: "DB_PASSWORD" };

  it("everything sent as it is; one item is taken, and an answer that repeats it is shown once and not kept", async () => {
    let leak = true;
    const said = () => {
      const file = structuredClone(WHOLE);
      if (leak) file.objects[0]!.description = `Signs in with ${SECRET}.`;
      return JSON.stringify(file);
    };
    const { c, dir, backend } = start({ shop: withSecret, answer: said });
    await refused(c.post("/api/bmo/preview", { ...C2, ...CARDS, sendAsIs: "all" }), 422, /"sendAsIs": "all" is not taken for an answer that is added to the questions of the guided import/);
    expect((await preview(c, { ...C2, sendAsIs: "all" })).user).toContain(SECRET);
    const body = { ...C2, ...CARDS, sendAsIs: [item] };
    const run = await send(c, body);
    expect(backend.calls[0]!.user).toContain(SECRET);
    expect(run).toMatchObject({ output: "import-cards", stored: false, section: "c2", reason: expect.stringMatching(/dp does not keep it/) });
    expect(run.proposal.objects.length).toBeGreaterThan(0);
    expect(fs.existsSync(bmoSuggestionsPath(dir))).toBe(false);
    expect(checks(dir)).toEqual([]);
    expect(draftFolders(dir)).toEqual([]);
    leak = false;
    expect(await send(c, body)).toMatchObject({ stored: true });
    expect(fs.readFileSync(bmoSuggestionsPath(dir), "utf-8")).not.toContain(SECRET);
  });

  it("the cards while the answers of the guided import cannot be read; everything else goes on", async () => {
    const { c, dir, backend } = start({ window: WINDOW });
    const { id } = await split(c, { ...C2, ...CARDS });
    await send(c, { conversation: id, turn: 1, ...CARDS });
    await ok(c.post("/api/import/handoff", C2));
    const [written, calls] = [fs.readFileSync(path.join(dir, "architecture", "import", "handoff", "prompt.md"), "utf-8"), backend.calls.length];
    fs.writeFileSync(interviewPath(dir), "{ not json");
    const { problem } = await interview(c);
    expect(problem).toBeTruthy();
    const turn = { conversation: id, turn: 2 };
    await allRefused(
      [
        () => c.post("/api/bmo/preview", { ...C2, ...CARDS }),
        () => c.post("/api/bmo/preview", { ...LABELS, ...CARDS }),
        () => c.post("/api/bmo/preview", { ...turn, ...CARDS }),
        () => c.post("/api/bmo/run", { ...turn, ...CARDS, hash: "x" }),
        () => c.post(LIST, { ...C2, ...CARDS }),
        () => c.post(`${LIST}/${id}/plan`, CARDS),
        () => c.post(`${LIST}/${id}/cards`, {}),
        () => c.post("/api/import/handoff/result", { text: JSON.stringify(WHOLE), ...CARDS }),
      ],
      422,
      problem!,
    );
    expect(backend.calls).toHaveLength(calls);
    expect(fs.readFileSync(interviewPath(dir), "utf-8")).toBe("{ not json");
    expect(fs.existsSync(bmoSuggestionsPath(dir))).toBe(false);
    expect(written).toContain("services/accounts");
    // Without `into` a request goes on, told nothing of it.
    expect((await send(c, turn)).output).toBe("import-part");
    await ok(c.post(`${LIST}/${id}/draft`, {}));
    await ok(c.post("/api/import/handoff/result", { text: JSON.stringify(WHOLE) }));
    expect(draftFolders(dir)).toHaveLength(2);
  });

  it("the cards before the first scan", async () => {
    const { c } = start({ shop: { scan: false } });
    await allRefused([() => c.post("/api/bmo/preview", { ...C2, ...CARDS }), () => c.post("/api/bmo/preview", { ...LABELS, ...CARDS })], 422, TEXTS.noScan);
  });

  it("the parts: a body, a question, and an import with no answer yet", async () => {
    const { c, backend, dir } = start({ window: WINDOW });
    const { id } = await split(c, { ...C2, ...CARDS });
    await refused(c.post(`${LIST}/${id}/cards`, { parts: [1] }), 422, /Unknown field "parts"; send an empty object/);
    await refused(c.post(`${LIST}/${id}/cards`, {}), 409, "No part of this import has an answer yet, so there is nothing to add to the questions.");
    await refused(c.post(`${LIST}/no-such-id/cards`, {}), 404, "There is no such conversation.");
    expect(backend.calls).toEqual([]);
    expect(fs.existsSync(bmoSuggestionsPath(dir))).toBe(false);
  });

  it("a reply that was cut off says to ask in parts, to a person who can, and only where there is more than one", async () => {
    const cut = JSON.stringify(WHOLE).slice(0, 900);
    const advised: unknown[] = [];
    for (const [what, window, dir] of [
      [C2, 0, shopDir()],
      [C2, WINDOW, shopDir()],
      [LABELS, 0, manyJobs()],
      [LABELS, LABELS_WINDOW, manyJobs()],
    ] as const) {
      const { c } = start({ signedIn: true, dir, window });
      for (const name of ["answerer", "importer"]) {
        const who = await c.as(name);
        await ok(who.post("/api/import/handoff", { ...what, chat: true }));
        const r = await who.post("/api/import/handoff/result", { text: cut, for: what, ...CARDS });
        const { problem, detail, split } = r.json();
        expect([r.status, problem]).toEqual([422, "cut-off"]);
        // The advice can be followed: the same person gets the plan of the parts.
        const planned = await who.post(LIST, { ...what, route: "handoff", ...CARDS });
        expect([/in parts/.test(detail), split], `${name}, ${what.task}, ${window}`).toEqual(planned.status === 201 ? [true, true] : [false, undefined]);
        if (split) advised.push([name, what.task, window]);
      }
    }
    expect(advised).toEqual([
      ["answerer", "import-level", WINDOW],
      ["answerer", "suggest-labels", LABELS_WINDOW],
    ]);
  });

  it("a count of hidden values has those in the files too", async () => {
    const { c } = start({ shop: withSecret });
    const p = await preview(c, { ...C2, ...CARDS });
    expect(p.masked).toEqual([expect.objectContaining(item)]);
    expect(p.redactions).toBe(1);
  });

  it("an answer with no evidence is no warning about an accept: on the cards a person says yes to each thing", async () => {
    const bare = structuredClone(WHOLE);
    for (const x of [...bare.objects, ...bare.relationships]) delete x.evidence;
    const { c } = start({ answer: JSON.stringify(bare) });
    expect(await send(c, { ...C2, ...CARDS })).toMatchObject({ stored: true, warnings: [] });
    await ok(c.post("/api/import/handoff", C2));
    expect((await ok(c.post("/api/import/handoff/result", { text: JSON.stringify(bare), for: C2, ...CARDS }))).cards.warnings).toEqual([]);
  });

  it("key code that BMO made up is left out with words for something that never was there", async () => {
    const { c } = start();
    const [file, none] = ["index.ts", "nofile.ts"].map((f) => `${folderOf("approval")}/${f}`);
    const answer = importFile("c3", [folderObject("approval", { keyCode: [{ path: file!, name: "Handle" }, { path: none! }] })]);
    const C3 = { task: "import-level", level: "c3", container: "orders" };
    await ok(c.post("/api/import/handoff", C3));
    const { warnings } = (await ok(c.post("/api/import/handoff/result", { text: JSON.stringify(answer), for: C3, ...CARDS }))).cards;
    expect(warnings.map((w: { message: string }) => w.message)).toEqual([
      expect.stringMatching(/^Left out of the key code: .*index\.ts.* dp did not find "Handle" in the file\.$/),
      expect.stringMatching(/^Left out of the key code: .*nofile\.ts.* There is no such file\.$/),
    ]);
  });
});

describe("what the next prompt is told", () => {
  it("an answered question of BMO's, with what looks like a secret in either masked, also behind a quote that is never closed", async () => {
    const { c, dir } = start();
    new ChecklistStore(checklistPath(dir)).addFromImport(null, ['Is the login password="tea and scones still used?'], []);
    const [item] = (await ok(c.get("/api/checklist"))).items;
    await ok(c.patch(`/api/checklist/${item.id}`, { answer: "Yes, by the till." }));
    const { user } = await preview(c, { ...C2, ...CARDS });
    const said = block(user, "feedback");
    expect(said).toContain("Yes, by the till.");
    expect(user).not.toMatch(/scones/);
  });
});

// ---------------------------------------------------------------- the parts of an import

describe("the parts of an import on the cards", () => {
  it("may be some of them: again after another part puts more there, and removing the conversation removes nothing", async () => {
    const { c, dir } = start({ window: WINDOW });
    const { id, turns } = await split(c, { ...C2, ...CARDS });
    await send(c, { conversation: id, turn: 1, ...CARDS });
    const first = (await toCards(c, id)).cards;
    const was = await interview(c);
    const at = was.bmo!.runs.c2!.at;
    for (const t of turns.slice(1)) await send(c, { conversation: id, turn: t.n, ...CARDS });
    const all = (await toCards(c, id)).cards;
    expect(first.suggestions).toBeGreaterThan(0);
    expect(all.suggestions).toBeGreaterThan(first.suggestions);
    // The questions of a part are asked once, however often it is put there.
    expect(first.questionsAdded + all.questionsAdded).toBe(2);
    expect((await toCards(c, id)).cards.questionsAdded).toBe(0);
    const now = await interview(c);
    expect(Object.keys(now.bmo!.runs)).toEqual(["c2"]);
    expect(now.bmo!.runs.c2!.at > at).toBe(true);

    const before = await shown(c);
    expect(await ok(c.delete(`${LIST}/${id}`))).toEqual({ ok: true });
    expect(await shown(c)).toEqual(before);
    expect(checks(dir).sort()).toEqual([QUESTION, ASSUMPTION].sort());
    await refused(c.post(`${LIST}/${id}/cards`, {}), 404, "There is no such conversation.");
  });

  const told = (dir: string) => path.join(dir, "architecture", "import", "handoff", "bmo", "answers.json");
  /** Write the prompt of a part for the person's own agent. */
  async function written(c: Client, body: object): Promise<string> {
    const { hash } = await preview(c, { ...body, route: "handoff" });
    return (await ok(c.post("/api/bmo/handoff", { ...body, hash }))).prompt;
  }
  const answer = async (c: Client, id: string, a: object) => {
    const card = cardsOf(await interview(c)).find((x) => x.id === id)!;
    return ok(c.put("/api/import/interview/answers", { answers: { [id]: { ...a, of: card.of } } }));
  };
  const reply = (prompt: string) => JSON.stringify(part(prompt));

  it("go through the person's own agent too, who goes on with the cards meanwhile: each prompt is told more, and each reply is read against its own", async () => {
    const { c, dir, backend } = start({ window: WINDOW });
    const { id, turns } = await split(c, { ...C2, ...CARDS, route: "handoff" });
    for (const [n, t] of turns.entries()) {
      const body = { conversation: id, turn: t.n, ...CARDS };
      const prompt = await written(c, body);
      for (let i = 0; i < turns.length; i++) expect(prompt.includes(`Note ${i} of mine.`)).toBe(i < n);
      await answer(c, `c2:${SERVICES.filter((s) => s !== "orders")[n]!}`, { choice: "rename", values: { name: `Part ${n}` }, note: `Note ${n} of mine.` });
      if (n === 0) {
        // Without what this prompt was told, the answer that came since makes it another one.
        const kept = fs.readFileSync(told(dir), "utf-8");
        fs.rmSync(told(dir));
        await refused(c.post("/api/bmo/handoff/result", { ...body, reply: reply(prompt) }), 409, "The answer was written for another prompt: write the files again.");
        fs.writeFileSync(told(dir), kept);
      }
      expect(await ok(c.post("/api/bmo/handoff/result", { ...body, reply: reply(prompt) }))).toMatchObject({ output: "import-part", conversation: { stored: true, turn: t.n } });
      expect(fs.existsSync(told(dir))).toBe(false);
    }
    expect(backend.calls).toEqual([]);
    expect((await toCards(c, id)).cards).toMatchObject({ stored: true, section: "c2" });
    expect((await interview(c)).bmo!.runs.c2).toMatchObject({ model: null });
    expect(draftFolders(dir)).toEqual([]);
  });

  it('a reply is still read after a "no" to a part it is about, or an answer to one of the questions BMO asked', async () => {
    const from = shopDir();
    new ChecklistStore(checklistPath(from)).addFromImport(null, [QUESTION], [ASSUMPTION]);
    const first = new RegExp(`^c2:(${SERVICES.join("|")})$`);
    const saves: Record<string, (c: Client, own: string, other: string) => Promise<unknown>> = {
      "a no to one of its own": (c, own) => answer(c, own, { choice: "library" }),
      "a no to one of another part": (c, _own, other) => answer(c, other, { choice: "library" }),
      "an answer to a question of BMO's": (c) => check(c, QUESTION, { answer: "Yes, by law." }),
      "an assumption confirmed": (c) => check(c, ASSUMPTION, { status: "done" }),
    };
    const check = async (c: Client, text: string, patch: object) => {
      const item = (await ok(c.get("/api/checklist"))).items.find((i: any) => i.text === text);
      return ok(c.patch(`/api/checklist/${item.id}`, patch));
    };
    for (const [what, save] of Object.entries(saves)) {
      const { c, dir } = start({ dir: copyOf(from), window: WINDOW });
      const { id, turns } = await split(c, { ...C2, ...CARDS, route: "handoff" });
      const [own, other] = turns.slice(0, 2).map((t) => t.split!.covers!.find((u) => first.test(u.id))!.id) as [string, string];
      const body = { conversation: id, turn: 1, ...CARDS };
      const prompt = await written(c, body);
      await save(c, own, other);
      const r = await c.post("/api/bmo/handoff/result", { ...body, reply: reply(prompt) });
      expect([what, r.status, r.json().conversation], r.text).toEqual([what, 200, expect.objectContaining({ stored: true })]);
      expect((await toCards(c, id)).cards.stored, what).toBe(true);
      expect(draftFolders(dir)).toEqual([]);
    }
  });

  it("an answer to a question of BMO's that names a closed file is counted in the prompt of a part, and its reply is still read when another one is answered meanwhile", async () => {
    const { c, dir } = start({ window: WINDOW });
    const { intake } = readIntake(dir);
    writeIntake(dir, { ...intake, mustNotOpen: [...intake.mustNotOpen, "keys/"] });
    new ChecklistStore(checklistPath(dir)).addFromImport(null, ["Is keys/till.pem still used?", "Is keys/old.pem still used?"], []);
    const [till, old] = (await ok(c.get("/api/checklist"))).items;
    await ok(c.patch(`/api/checklist/${till.id}`, { answer: "Yes, by the till." }));
    const { id } = await split(c, { ...C2, ...CARDS, route: "handoff" });
    const body = { conversation: id, turn: 1, ...CARDS };
    const prompt = await written(c, body);
    expect(block(prompt, "feedback")).toBe("1 more answer is not listed.");
    expect(fs.readFileSync(told(dir), "utf-8")).not.toContain("till");
    await ok(c.patch(`/api/checklist/${old.id}`, { status: "skipped" }));
    expect(await ok(c.post("/api/bmo/handoff/result", { ...body, reply: reply(prompt) }))).toMatchObject({ output: "import-part", conversation: { stored: true, turn: 1 } });
    // The next one is told of neither, and says how many.
    expect(block(await written(c, { ...body, turn: 2 }), "feedback")).toBe("2 more answers are not listed.");
  });
});

// ---------------------------------------------------------------- files

describe("files on a person's computer", () => {
  it("are in no prompt that dp writes to disk, and in a direct run only when picked, without a word of where they are", async () => {
    const files = tmpDir();
    const notes = path.join(files, "on-call.md");
    fs.writeFileSync(notes, "Page the stock lead after 15 minutes.\n");
    const { c, dir, backend } = start({ window: WINDOW, opener: stubOpener() });
    const here = c.from("127.0.0.1");
    await ok(here.put("/api/import/interview/answers", { context: { about: { text: "See the notes.", files: [{ local: notes, name: "on-call.md" }] } } }));
    const { id } = await split(here, { ...C2, ...CARDS });
    const turn = { conversation: id, turn: 1, ...CARDS };
    // Each prompt that is written.
    await refused(here.post("/api/import/handoff", { ...C2, localFile: notes }), 422, PICK_DIRECT_ONLY);
    await refused(here.post("/api/import/handoff", { ...C2, chat: true, localFile: notes }), 422, PICK_DIRECT_ONLY);
    await refused(here.post("/api/bmo/preview", { ...turn, route: "handoff", localFile: notes }), 422, PICK_DIRECT_ONLY);
    await refused(here.post("/api/bmo/handoff", { ...turn, hash: "x", localFile: notes }), 422, PICK_DIRECT_ONLY);
    await refused(here.post("/api/bmo/handoff/result", { ...turn, reply: "{}", localFile: notes }), 422, PICK_DIRECT_ONLY);
    await ok(here.post("/api/import/handoff", C2));
    const written = fs.readFileSync(path.join(dir, "architecture", "import", "handoff", "prompt.md"), "utf-8");
    expect(written).toContain("See the notes.");
    for (const t of ["Page the stock lead", files]) expect(written).not.toContain(t);
    // A direct run of a part, for that run.
    await send(here, { ...turn, localFile: notes });
    expect(backend.calls[0]!.user).toContain("Page the stock lead after 15 minutes.");
    expect(backend.calls[0]!.user).not.toContain(files);
    expect(JSON.stringify(await open(here, id))).not.toContain("on-call.md");
    await send(here, { conversation: id, turn: 2, ...CARDS });
    expect(backend.calls[1]!.user).not.toContain("Page the stock lead");
    await refused(c.from("10.0.0.5").post("/api/bmo/preview", { ...turn, again: true, localFile: notes }), 403, /./);
  });

  it("the files dp offers for a card are the same with and without what BMO says of it, and a card of BMO's has none", async () => {
    const booking = [{ path: `${folderOf("booking")}/index.ts`, name: "run" }];
    const said = importFile("c3", [
      folderObject("booking", { keyCode: booking }),
      folderObject("history", { id: "price-check", name: "Price check", codePaths: ["services/orders/src/server.ts"], evidence: [{ kind: "file", path: "services/orders/src/server.ts" }] }),
    ]);
    const { c } = start({ answer: JSON.stringify(said) });
    const card = `${componentOf("booking")}~files`;
    const ask = async (id: string) =>
      [await c.get("/api/import/interview/files", { card: id }), await c.get("/api/import/interview/search", { card: id, q: "bookingStep1" })].map((r) => [r.status, r.text]);
    const before = await ask(card);
    expect(before).toEqual([
      [200, expect.stringContaining("booking/index.ts")],
      [200, expect.stringContaining("bookingStep1")],
    ]);
    expect(await send(c, { task: "import-level", level: "c3", container: "orders", ...CARDS })).toMatchObject({ stored: true, section: "c3:orders" });
    const i = await interview(c);
    expect(i.bmo!.suggestions.filter((s) => s.card === card)).toEqual([expect.objectContaining({ value: expect.arrayContaining([expect.objectContaining(booking[0]!)]) })]);
    expect(await ask(card)).toEqual(before);
    const found = cardsOf(i).find((x) => x.id.startsWith("bmo:"))!;
    for (const [status] of await ask(found.id)) expect(status).toBe(404);
  });
});

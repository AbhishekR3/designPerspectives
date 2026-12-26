/** The ID of a draft whose title a person may not know (Wave 19): it is made from the title, so every answer has a stand-in for it, a request may use that wherever it names a draft, and the real one is answered like one that was made up. */

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { citedAnswer, fakeBackend } from "../../src/assistant/fakeBackend.js";
import { defaultSettings, writeSettings } from "../../src/assistant/settings.js";
import { checklistPath } from "../../src/core/checklist.js";
import { Drafts } from "../../src/core/drafts.js";
import { updateElement } from "../../src/core/modelEdits.js";
import { presetRoles, projectScopes, saveRoles } from "../../src/core/roles.js";
import { standIn } from "../../src/core/seenDrafts.js";
import { setRole, usersPath } from "../../src/core/users.js";
import { sightOf } from "../../src/core/visibleModel.js";
import { createHubApp, initHub, servedProjects } from "../../src/server/hub.js";
import { READ_FILTERS } from "../../src/server/readFilters.js";
import { HIDDEN_DRAFT, PARTS_HIDDEN } from "../../src/shared/hidingWords.js";
import { PROJECT_PERMISSIONS, type RoleDef } from "../../src/shared/permissions.js";
import type { DraftInfo } from "../../src/shared/types.js";
import { Client, client, ok, tmpDir, writeTestUsers, type Res } from "./helpers.js";
import { SECRET, shop } from "./visibleFixture.js";

/** Roles with every permission: what the guest lacks comes from their list alone. */
const role = (id: string, ...cannotSee: string[]): RoleDef => ({ id, name: id, permissions: [...PROJECT_PERMISSIONS], defaultLens: "architect", cannotSee });
/** The same without the right to change or discard the drafts of others, so that dp looks up whose a draft is. */
const HELPER: RoleDef = { ...role("helper", "Access: Secret"), permissions: PROJECT_PERMISSIONS.filter((p) => !p.endsWith(".any")) };
const ROLES = [...presetRoles(), role("guest", "Access: Secret"), HELPER];
const USERS = [
  { name: "ada", role: "architect" },
  { name: "gina", role: "guest" },
  { name: "hal", role: "helper" },
];
const ANSWER = citedAnswer([{ text: "Orders takes an order.", cites: [{ kind: "model", ref: "orders" }] }]);

/** The title of the draft that changes the vault, and what of it no answer may hold. */
const TITLE = "Zebra crossing";
const REAL = "zebra-crossing";
const untold = (r: Res, what = ""): Res => {
  expect(r.text, what).not.toMatch(/zebra|crossing/i);
  return r;
};

/** The shop with sign-in on, and a draft of ada's that changes the vault, which gina does not see, and the page, which she does. */
async function place() {
  const project = shop();
  const dir = project.root;
  saveRoles(dir, ROLES, null);
  writeSettings(dir, { ...defaultSettings(), enabled: true, backend: "direct", provider: "ollama", model: "m" });
  const c = client(dir, { users: USERS, bmoBackend: fakeBackend({ ask: ANSWER }) });
  const [ada, gina] = [await c.as("ada"), await c.as("gina")];
  const { id } = await ok(ada.post("/api/drafts", { title: TITLE, description: "About the zebra", branch: "zebra" }));
  expect(id).toBe(REAL);
  const inDraft = ada.at(`draft:${REAL}`);
  await ok(inDraft.patch("/api/elements/web", { description: "Nicer" }));
  await ok(inDraft.patch("/api/elements/vault", { description: "Better" }));
  const main = path.join(dir, "architecture");
  /** The one draft that gina's list has, by what the state says. */
  const [hers] = (await ok(gina.get("/api/state"))).drafts as DraftInfo[];
  return { dir, main, project, c, ada, gina, inDraft, known: hers!.id };
}

describe("the stand-in for a draft's ID", () => {
  it("is what a list gives, the same at each look, and other for another draft or project", async () => {
    const { ada, gina, known, main } = await place();
    expect(known).toMatch(/^hidden-[0-9a-f]{16}$/);
    expect(known).toBe(standIn(main, REAL));
    const others: string[] = [];
    for (const title of ["Lion", "Ape", "Yak", "Emu"]) {
      const { id } = await ok(ada.post("/api/drafts", { title }));
      await ok(ada.at(`draft:${id}`).delete("/api/elements/keys"));
      others.push(id);
    }
    const drafts = async (): Promise<DraftInfo[]> => (await ok(gina.get("/api/state"))).drafts;
    const ids = (await drafts()).map((d) => d.id);
    expect(ids).toEqual((await drafts()).map((d) => d.id));
    // In no order that says how the real ones sort.
    expect(ids).toEqual([known, ...others.map((id) => standIn(main, id))].sort((a, b) => a.localeCompare(b)));
    expect(standIn(path.join(tmpDir(), "architecture"), REAL)).not.toBe(known);
  });

  it("opens the draft wherever a request names one, and the answer calls it by the stand-in", async () => {
    const { ada, gina, known } = await place();
    const one = untold(await gina.at(`draft:${known}`, "base").get("/api/state"));
    expect(one.json()).toMatchObject({ model: { ref: `draft:${known}`, title: `Draft: ${HIDDEN_DRAFT}` }, compare: { against: "base" }, drafts: [{ id: known, partial: true }] });
    expect(one.json().elements.find((e: { id: string }) => e.id === "web").description).toBe("Nicer");
    const two = untold(await gina.at("main", `draft:${known}`).get("/api/state"));
    expect(two.json()).toMatchObject({ model: { ref: "main" }, compare: { against: `draft:${known}`, title: `Draft: ${HIDDEN_DRAFT}` } });
    expect(untold(await gina.at("main", `draft:${known}`).get("/api/changes")).json().against).toBe(`draft:${known}`);
    expect(untold(await gina.get(`/api/drafts/${known}/plan`)).json()).toMatchObject({ draftId: known, title: HIDDEN_DRAFT });
    for (const r of [await gina.get(`/api/drafts/${known}/apply-preview`), await gina.post(`/api/drafts/${known}/rebase-preview`)]) expect(untold(r).status, r.text).toBe(200);
    for (const r of [
      await gina.post(`/api/drafts/${known}/apply`),
      await gina.post(`/api/drafts/${known}/rebase`),
      await gina.patch(`/api/drafts/${known}`, { title: "Mine" }),
      await gina.delete(`/api/drafts/${known}`),
    ])
      expect([r.status, r.json()]).toEqual([422, { detail: PARTS_HIDDEN }]);
    // A change of a part that she sees goes into that draft.
    await ok(gina.at(`draft:${known}`).patch("/api/elements/web", { description: "Nicer still" }));
    expect((await ok(ada.at(`draft:${REAL}`).get("/api/state"))).elements.find((e: { id: string }) => e.id === "web").description).toBe("Nicer still");
  });

  it("the real ID is answered like one that was made up, everywhere, also where nobody has to be signed in", async () => {
    const { c, gina } = await place();
    const ROUTES: [string, string, unknown?][] = [
      ["PATCH", "/api/drafts/ID", { title: "Mine" }],
      ["DELETE", "/api/drafts/ID"],
      ["GET", "/api/drafts/ID/plan"],
      ["GET", "/api/drafts/ID/plan?against=nowhere"],
      ["GET", "/api/drafts/ID/apply-preview"],
      ["POST", "/api/drafts/ID/rebase-preview"],
      ["POST", "/api/drafts/ID/rebase"],
      ["POST", "/api/drafts/ID/apply"],
    ];
    const said = (r: Res, id: string): unknown => [r.status, r.text.replaceAll(id, "ID")];
    for (const [method, url, body] of ROUTES) {
      const [real, invented] = [await gina.req(method, url.replace("ID", REAL), body), await gina.req(method, url.replace("ID", "no-such"), body)];
      expect(said(real, REAL), url).toEqual(said(invented, "no-such"));
      expect(real.status, url).toBe(404);
    }
    for (const who of [gina, c])
      for (const url of ["/api/state", "/api/diagrams/landscape", "/api/me", "/api/health"])
        for (const at of [(id: string) => who.at(`draft:${id}`), (id: string) => who.at("main", `draft:${id}`)]) {
          const [real, invented] = [await at(REAL).get(url), await at("no-such").get(url)];
          expect(said(real, REAL), url).toEqual(said(invented, "no-such"));
        }
    expect((await gina.at(`draft:${REAL}`).get("/api/state")).status).toBe(404);
  });

  it("somebody who may change only their own drafts is told whose it is by the stand-in, and nothing by the real ID", async () => {
    const { c, known } = await place();
    const hal = await c.as("hal");
    for (const [method, what, body] of [
      ["DELETE", ""],
      ["PATCH", "", { title: "Mine" }],
      ["POST", "/rebase"],
    ] as const) {
      const [byStandIn, real, invented] = [
        await hal.req(method, `/api/drafts/${known}${what}`, body),
        await hal.req(method, `/api/drafts/${REAL}${what}`, body),
        await hal.req(method, `/api/drafts/no-such${what}`, body),
      ];
      expect([untold(byStandIn).status, byStandIn.json().detail], what).toEqual([403, expect.stringContaining("This draft belongs to ada")]);
      expect([real.status, real.text], what).toEqual([404, invented.text.replace("no-such", REAL)]);
      expect(invented.status, what).toBe(404);
    }
    const edit = untold(await hal.at(`draft:${known}`).patch("/api/elements/web", { description: "Mine" }));
    expect([edit.status, edit.json().detail]).toEqual([403, expect.stringContaining("This draft belongs to ada")]);
  });

  it("somebody who sees everything has the real one, and no other", async () => {
    const { ada, known } = await place();
    const all = await ada.get("/api/state");
    expect(all.json().drafts).toMatchObject([{ id: REAL, title: TITLE }]);
    expect(all.text).not.toMatch(/hidden-[0-9a-f]/);
    expect((await ok(ada.at(`draft:${REAL}`, `draft:${REAL}`).get("/api/state"))).model).toEqual({ ref: `draft:${REAL}`, title: `Draft: ${TITLE}` });
    expect((await ada.at(`draft:${known}`).get("/api/state")).status).toBe(404);
    expect((await ada.get(`/api/drafts/${known}/plan`)).json()).toEqual({ detail: `No draft "${known}".` });
  });

  it("a draft with visible changes only keeps its ID; when it changes a hidden part it has a stand-in, which stays good when it no longer does", async () => {
    const { ada, gina, main } = await place();
    const { id } = await ok(ada.post("/api/drafts", { title: "Quiet" }));
    const has = async (given: string): Promise<number> => (await gina.at(`draft:${given}`).get("/api/state")).status;
    expect([await has("quiet"), await has(standIn(main, id))]).toEqual([200, 200]);
    await ok(ada.at(`draft:${id}`).patch("/api/elements/vault", { description: "Loud" }));
    expect([await has("quiet"), await has(standIn(main, id))]).toEqual([404, 200]);
    await ok(ada.at(`draft:${id}`).post("/api/undo"));
    expect([await has("quiet"), await has(standIn(main, id))]).toEqual([200, 200]);
    expect((await ok(gina.at(`draft:${standIn(main, id)}`).get("/api/state"))).model.ref).toBe("draft:quiet");
  });

  it("a title that reads like a stand-in gives an ID that does not, and a draft with such an ID is found by it", async () => {
    const { ada, gina, known, main } = await place();
    const { id } = await ok(ada.post("/api/drafts", { title: known.replace("-", " ") }));
    expect(id).toBe(`draft-${known}`);
    expect((await ok(gina.post("/api/drafts", { title: "Hidden 0123456789abcdef, again" }))).id).toMatch(/^draft-hidden-0123456789abcdef-again-[0-9a-f]{6}$/);
    // One that somebody made by hand, with an ID that only looks like one.
    const byName = "hidden-0123456789abcdef";
    fs.cpSync(path.join(main, "drafts", id), path.join(main, "drafts", byName), { recursive: true });
    expect((await ok(gina.at(`draft:${byName}`).get("/api/state"))).model.ref).toBe(`draft:${byName}`);
    expect((await ok(gina.at(`draft:${known}`).get("/api/state"))).model.ref).toBe(`draft:${known}`);
  });
});

describe("a draft of their own", () => {
  it("keeps the title and the ID that they gave it, also when somebody changed a hidden part in it", async () => {
    const { ada, gina } = await place();
    const { id } = await ok(gina.post("/api/drafts", { title: "My lion", description: "Mine" }));
    await ok(ada.at(`draft:${id}`).patch("/api/elements/vault", { description: "Roars" }));
    await ok(ada.at(`draft:${id}`).patch("/api/elements/web", { description: "Roars" }));
    const state = await ok(gina.at(`draft:${id}`).get("/api/state"));
    expect(state.model).toEqual({ ref: `draft:${id}`, title: "Draft: My lion" });
    // What else is written there can be somebody else's by now, and it is still not theirs to apply.
    expect(state.drafts.find((d: DraftInfo) => d.id === id)).toMatchObject({ title: "My lion", description: "", author: "gina", partial: true, canDiscard: false, plannedFiles: 0 });
    const apply = await gina.post(`/api/drafts/${id}/apply`);
    expect([apply.status, apply.json()]).toEqual([422, { detail: PARTS_HIDDEN }]);
    expect(state.drafts).toHaveLength(2);
  });

  it("not a title that somebody else gave it since; the ID stays theirs", async () => {
    const { ada, gina } = await place();
    const { id } = await ok(gina.post("/api/drafts", { title: "My lion" }));
    await ok(ada.at(`draft:${id}`).patch("/api/elements/vault", { description: "Roars" }));
    await ok(ada.patch(`/api/drafts/${id}`, { title: TITLE.replace("crossing", "lion") }));
    const seen = untold(await gina.at(`draft:${id}`).get("/api/state"));
    expect(seen.json().drafts).toContainEqual(expect.objectContaining({ id, title: HIDDEN_DRAFT }));
    // Nor one with letters that an ID does not hold, whatever the others make.
    for (const title of ["My löwe", "My lion ζέβρα"]) {
      await ok(ada.patch(`/api/drafts/${id}`, { title }));
      expect((await ok(gina.get("/api/state"))).drafts, title).toContainEqual(expect.objectContaining({ id, title: HIDDEN_DRAFT }));
    }
  });

  it("the author is the person who asks, whatever the case of the name, and nobody is one while nobody asks", () => {
    const main = shop();
    const drafts = new Drafts(main);
    const id = drafts.create(TITLE, "", "Gina");
    drafts.get(id).edit((ws, sc) => updateElement(ws, sc, "vault", { description: "Better" }));
    const sight = sightOf(main, SECRET);
    const as = (person: string | null) => drafts.info(id, sight, person).title;
    expect([as("gina"), as("GINA"), as("ada"), as(null), drafts.info(id, sight).title]).toEqual([TITLE, TITLE, HIDDEN_DRAFT, HIDDEN_DRAFT, HIDDEN_DRAFT]);
    expect(drafts.named(id, sight, "gina")).toBe(id);
    for (const person of ["ada", null]) expect(() => drafts.named(id, sight, person)).toThrow(`No draft "${id}".`);
  });
});

describe("no answer holds the title or the ID made from it", () => {
  it("every route that reads, in main, in the draft and beside it", async () => {
    const { ada, gina, known, dir, inDraft } = await place();
    // A finding of main that names the draft: a file that the draft attaches to the page, and that is gone from the store.
    const { hash } = await ok(inDraft.upload(new TextEncoder().encode("Some words\n"), "words.txt"));
    await ok(inDraft.post("/api/elements/web/attachments", { add: [{ hash, name: "words.txt" }] }));
    fs.rmSync(path.join(dir, "architecture", "attachments", `${hash}.txt`));
    // Main moves, a review of the draft is there, and a comment on something that only the draft has.
    await ok(ada.patch("/api/elements/bank", { description: "Money" }));
    const { review } = await ok(inDraft.post("/api/reviews", { scope: { type: "element", id: "shop" }, list: true }));
    const { id: soon } = await ok(inDraft.post("/api/elements", { kind: "softwareSystem", name: "Soon" }));
    await ok(inDraft.post("/api/comments", { kind: "comment", target: { type: "element", id: soon }, text: "When?" }));
    // One of a draft that is gone by now.
    const { id: gone } = await ok(ada.post("/api/drafts", { title: "Old zebra" }));
    const { review: old } = await ok(ada.at(`draft:${gone}`).post("/api/reviews", { scope: { type: "project" }, list: true }));
    await ok(ada.delete(`/api/drafts/${gone}`));

    const URLS = Object.keys(READ_FILTERS)
      .filter((r) => r.startsWith("GET "))
      .map((r) => r.slice("GET ".length))
      .flatMap((r) => (r.startsWith("/api/drafts/") ? [r.replace(":id", known), r.replace(":id", "web")] : [r]))
      .map((r) => r.replace(":key", "containers-shop").replace("/reviews/:id", `/reviews/${review.id}`).replace("/decisions/:id", "/decisions/0001").replace(/:\w+/, "web"));
    const ASKED = [`/api/reviews/${old.id}`, "/api/find?q=page", "/api/context?target=web", "/api/reviews/choices?scope=shop", "/api/bmo/command?line=notes"];
    for (const url of ASKED) expect((await gina.at(`draft:${known}`).get(url)).status, url).toBe(200);
    const whole: string[] = [];
    for (const url of [...URLS, ...ASKED]) {
      for (const at of [gina, gina.at(`draft:${known}`), gina.at(`draft:${known}`, "base"), gina.at("main", `draft:${known}`)]) untold(await at.get(url), url);
      for (const at of [ada, inDraft]) if (/zebra/i.test((await at.get(url)).text)) whole.push(url);
    }
    // The answers in which somebody who sees everything reads it: each was looked at above.
    expect(whole).toEqual(
      expect.arrayContaining(["/api/state", "/api/home", "/api/home/notices", "/api/notices", "/api/checklist", `/api/reviews/${review.id}`, `/api/reviews/${old.id}`, "/api/findings"]),
    );
    expect((await ada.get("/api/findings")).text).toContain(`Draft \\"${TITLE}\\": `);
    // She is told of it in the draft itself, where it is the draft's own.
    const missing = async (at: Client): Promise<string[]> =>
      (await ok(at.get("/api/findings"))).findings.filter((f: { rule: string }) => f.rule === "attachment/missing").map((f: { title: string }) => f.title);
    expect(await missing(gina)).toEqual([]);
    expect(await missing(gina.at(`draft:${known}`))).toHaveLength(1);
    const home = await ok(gina.get("/api/home"));
    expect(home.attention.filter((a: { kind: string }) => a.kind === "draft-behind")).toMatchObject([
      { text: `Draft "${HIDDEN_DRAFT}" is 1 change behind main`, target: { type: "draft", id: known } },
    ]);
  });

  it("a design review of the draft is hers to answer there; the file keeps the real ID", async () => {
    const { ada, gina, known, dir, inDraft, main } = await place();
    const at = gina.at(`draft:${known}`);
    const started = untold(await at.post("/api/reviews", { scope: { type: "element", id: "shop" }, list: true }));
    expect(started.status, started.text).toBe(200);
    const { review, rows } = started.json();
    expect(review).toMatchObject({ where: "here", draft: { id: known, title: HIDDEN_DRAFT } });
    const files = (): string => {
      const folder = checklistPath(dir);
      return fs
        .readdirSync(folder)
        .map((f) => fs.readFileSync(path.join(folder, f), "utf-8"))
        .join("\n");
    };
    expect(files()).toContain(`"${REAL}"`);
    expect(files()).not.toContain(known);
    const row = rows[0].item.id as string;
    expect(untold(await at.patch(`/api/checklist/${row}`, { verdict: "present" })).status).toBe(200);
    // In main it is there to read, and says that it is about a draft.
    const list = untold(await gina.get("/api/checklist"));
    expect(list.json().reviews).toMatchObject([{ id: review.id, where: "draft", draft: { id: known, title: HIDDEN_DRAFT } }]);
    const no = await gina.patch(`/api/checklist/${row}`, { verdict: "not-found" });
    expect([no.status, no.json().detail]).toEqual([409, `This design review is about the draft "${HIDDEN_DRAFT}". Open that draft to change it.`]);
    // Ada has the same one, by its name.
    expect((await ok(inDraft.get(`/api/reviews/${review.id}`))).review).toMatchObject({ where: "here", draft: { id: REAL, title: TITLE } });
    await ok(ada.delete(`/api/drafts/${REAL}`));
    const gone = untold(await gina.patch(`/api/checklist/${row}`, { verdict: "not-found" }));
    expect([gone.status, gone.json().detail]).toEqual([409, `This design review was about the draft "${HIDDEN_DRAFT}", which was applied or discarded. It is a record now, and cannot be changed.`]);
    expect(untold(await gina.get("/api/checklist")).json().reviews).toMatchObject([{ where: "gone", draft: { id: standIn(main, REAL) } }]);
  });

  it("a stored conversation about the draft, also one from before it changed a hidden part", async () => {
    const LIST = "/api/bmo/conversations";
    const { ada, gina, dir } = await place();
    const { id } = await ok(ada.post("/api/drafts", { title: "Quiet zebra" }));
    const ask = { task: "ask", text: "What is an order?", refs: ["orders"], conversation: "new" };
    const at = gina.at(`draft:${id}`);
    const { hash } = await ok(at.post("/api/bmo/preview", ask));
    const { conversation } = await ok(at.post("/api/bmo/run", { ...ask, hash }));
    expect((await ok(gina.get(LIST))).conversations).toMatchObject([{ version: "draft:quiet-zebra" }]);
    await ok(ada.at(`draft:${id}`).patch("/api/elements/vault", { description: "Better" }));

    const known = standIn(path.join(dir, "architecture"), id);
    expect(untold(await gina.get(LIST)).json().conversations).toMatchObject([{ version: `draft:${known}` }]);
    const one = untold(await gina.get(`${LIST}/${conversation.conversation}`));
    expect(one.json()).toMatchObject({ version: `draft:${known}`, turns: [{ question: "What is an order?", version: `draft:${known}` }] });
    // Another question in that draft is stored there too.
    const next = { ...ask, conversation: conversation.conversation };
    const inDraft = gina.at(`draft:${known}`);
    const more = await ok(inDraft.post("/api/bmo/preview", next));
    untold(await inDraft.post("/api/bmo/run", { ...next, hash: more.hash }));
    expect(untold(await gina.get(`${LIST}/${conversation.conversation}`)).json().turns).toMatchObject([{ version: `draft:${known}` }, { version: `draft:${known}` }]);
    await ok(ada.delete(`/api/drafts/${id}`));
    untold(await gina.get(LIST));
    untold(await gina.get(`${LIST}/${conversation.conversation}`));
  });

  it("the turns of a question that was split are for that draft alone, and the refusal calls it by the stand-in", async () => {
    const LIST = "/api/bmo/conversations";
    const { project, ada, gina, dir } = await place();
    const parts = ["api", "web", "orders", "payments", "page"];
    project.edit((ws, sc) => parts.forEach((id) => updateElement(ws, sc, id, { description: `What ${id} is for. `.repeat(200) })));
    writeSettings(dir, { ...defaultSettings(), enabled: true, backend: "direct", provider: "ollama", model: "m", contextWindows: { "ollama/m": 8192 } });
    const { id } = await ok(ada.post("/api/drafts", { title: "Quiet zebra" }));
    await ok(ada.at(`draft:${id}`).patch("/api/elements/vault", { description: "Better" }));
    const known = standIn(path.join(dir, "architecture"), id);
    const made = untold(await gina.at(`draft:${known}`).post(LIST, { task: "ask", text: "How does it all fit?", refs: parts, lens: "architect" }));
    expect(made.status, made.text).toBe(201);
    const conv = made.json();
    expect(conv).toMatchObject({ version: `draft:${known}`, next: 1 });
    expect(new Set(conv.turns.map((t: { version: string }) => t.version))).toEqual(new Set([`draft:${known}`]));
    for (const r of [await gina.post("/api/bmo/preview", { conversation: conv.id, turn: 1 }), await gina.post(`${LIST}/${conv.id}/plan`, {})])
      expect([r.status, r.json().detail]).toEqual([409, `This turn was planned on the draft ${known}. Switch to it, or ask the question again.`]);
    untold(await gina.at(`draft:${known}`).post("/api/bmo/preview", { conversation: conv.id, turn: 1 }));
    const next = untold(await gina.at(`draft:${known}`).post(`${LIST}/${conv.id}/plan`, {}));
    expect(next.json()).toMatchObject({ version: `draft:${known}` });
  });

  it("the errors of a draft that cannot be read, and of one that goes while it is asked for", async () => {
    const { gina, known, main } = await place();
    const file = path.join(main, "drafts", REAL, "workspace.json");
    const was = fs.readFileSync(file, "utf-8");
    for (const text of ["{ not json", JSON.stringify({ model: { softwareSystems: 7 } }), "[]"]) {
      fs.writeFileSync(file, text);
      untold(await gina.at(`draft:${known}`).get("/api/state"), text);
      untold(await gina.at("main", `draft:${known}`).get("/api/state"), text);
      for (const what of ["plan", "apply-preview"]) untold(await gina.get(`/api/drafts/${known}/${what}`), text);
      for (const what of ["apply", "rebase", "rebase-preview"]) untold(await gina.post(`/api/drafts/${known}/${what}`), text);
      expect((await ok(gina.get("/api/state"))).drafts).toMatchObject([{ id: known, title: HIDDEN_DRAFT, partial: true }]);
      untold(await gina.get("/api/home"), text);
    }
    fs.writeFileSync(file, was);
    const drafts = new Drafts(shop(), null, { inPart: () => true });
    expect(() => drafts.get(REAL)).toThrow("This draft is not there any more.");
  });

  it("the home page and the notices of a hub, where her own draft keeps its name", async () => {
    const { project, ada: alone } = await place();
    await ok(alone.post("/api/drafts", { title: "By ada" }));
    const dir = tmpDir();
    initHub(dir, { name: "Hub" });
    fs.cpSync(project.root, path.join(dir, "shop"), { recursive: true });
    const file = path.join(dir, "hub.json");
    fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, "utf-8")), projects: [{ id: "shop", path: "shop" }] }));
    writeTestUsers(dir, [
      { name: "ada", role: "architect" },
      { name: "gina", role: "architect" },
    ]);
    setRole(usersPath(dir), "gina", "guest", "shop", projectScopes(servedProjects(dir)));
    const c = new Client("", {}, createHubApp(dir).app);
    const [ada, gina] = [await c.as("ada"), await c.as("gina")];
    const [adas, ginas] = [ada, gina].map((x) => x.header("X-DP-Project", "shop")) as [Client, Client];
    const { id: own } = await ok(ginas.post("/api/drafts", { title: "My lion" }));
    await ok(adas.header("X-DP-Model", `draft:${own}`).patch("/api/elements/vault", { description: "Roars" }));
    await ok(adas.patch("/api/elements/bank", { description: "Money" }));

    const known = standIn(path.join(dir, "shop", "architecture"), REAL);
    const behind = (home: { attention: { kind: string; text: string; target: { id: string } }[] }) =>
      home.attention.filter((a) => a.kind === "draft-behind").map((a) => [a.text.split('"')[1], a.target.id]);
    const home = untold(await gina.get("/api/home"));
    expect(new Map(behind(home.json()) as [string, string][])).toEqual(
      new Map([
        [HIDDEN_DRAFT, known],
        ["My lion", own],
        ["By ada", "by-ada"],
      ]),
    );
    expect(JSON.stringify(await ok(ada.get("/api/home")))).toContain(TITLE);
    // Her notices are about her own draft, and the home page counts the same ones.
    const mine = untold(await ginas.get("/api/notices")).json().notices as { subject: string; text: string }[];
    const about = mine.filter((n) => n.subject.startsWith("draft-"));
    expect(about.map((n) => n.text).sort()).toEqual(['Your draft "My lion" is 1 change behind the main model.', 'ada changed your draft "My lion".']);
    const counted = untold(await gina.get("/api/home/notices")).json().projects[0].notices as { subject: string }[];
    expect(counted.map((n) => n.subject)).toEqual(mine.map((n) => n.subject));
  });

  it("two people with one rule do not get each other's names on the home page", async () => {
    const { dir, c } = await place();
    writeTestUsers(dir, [...USERS, { name: "gus", role: "guest" }]);
    const [ada, gina, gus] = [await c.as("ada"), await c.as("gina"), await c.as("gus")];
    const { id } = await ok(gina.post("/api/drafts", { title: "My lion" }));
    await ok(ada.at(`draft:${id}`).patch("/api/elements/vault", { description: "Roars" }));
    await ok(ada.patch("/api/elements/bank", { description: "Money" }));
    for (let i = 0; i < 2; i++) {
      expect((await gina.get("/api/home")).text).toContain("My lion");
      expect((await gus.get("/api/home")).text).not.toMatch(/lion/i);
    }
  });
});

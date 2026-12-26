/** "How do you want to start?" (HUB-01, ui/src/startChoice.ts): the seven choices and where each opens, what is said when there is no LLM, the folders a choice offers, the name and ID that follow a folder, the request a form becomes, the two questions the server can ask back (the model in the folder, the settings it brings) against the real server, and which card an empty landscape shows. */

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { initProject } from "../../src/core/project.js";
import { acceptedPath, presetRoles, serializeRoles } from "../../src/core/roles.js";
import { readUsers, usersPath, writeUsers } from "../../src/core/users.js";
import { createHubApp, initHub, readHubFile } from "../../src/server/hub.js";
import type { HubFoldersAnswer, NewProjectAnswer } from "../../src/shared/types.js";
import {
  BROUGHT_REFUSED,
  broughtQuestion,
  createProject,
  emptyCard,
  EXISTING_REFUSED,
  existingQuestion,
  foldersFor,
  folderText,
  idOf,
  insideHub,
  llmState,
  llmText,
  missingText,
  moreFoldersText,
  nameOf,
  newProjectBody,
  noFoldersText,
  pickedFolder,
  startChoice,
  startChoices,
  startPage,
  startWith,
  takeStart,
  type EmptyPlace,
  type HubFolder,
  type NewProjectBody,
  type StartForm,
  type StartId,
  type StartQuestion,
} from "../../ui/src/startChoice.js";
import { Client, ok, tmpDir, writeTestUsers } from "./helpers.js";

const ALL: StartId[] = ["code-llm", "code", "empty", "hand-llm", "demo", "adopt", "copy"];
const folder = (path: string, model: string | null = null, code = true): HubFolder => ({ path, model, code });
const form = (o: Partial<StartForm> = {}): StartForm => ({ start: "empty", name: null, id: null, folder: null, from: "", onlyPeopleIAdd: false, ownHistory: false, codeRoot: "", ...o });

describe("the choices", () => {
  it("are seven, in order; a copy only where there is a project to copy", () => {
    expect(startChoices(true).map((c) => c.id)).toEqual(ALL);
    expect(startChoices(false).map((c) => c.id)).toEqual(ALL.filter((x) => x !== "copy"));
    expect(startChoices(true).filter((c) => c.recommended)).toEqual([startChoice("code-llm")]);
    for (const c of startChoices(true)) expect(`${c.label}${c.hint}`, c.id).not.toMatch(/[`*_]/);
  });

  it("the start with an LLM says that BMO's part is optional and that a person decides", () => {
    expect(startChoice("code-llm").hint).toBe("dp scans the code and asks you questions. BMO can add suggestions to them. You decide on each one.");
  });

  it("the code choices open the guided import; every other start opens its landscape", () => {
    expect(ALL.map((x) => [x, startPage(x)])).toEqual([
      ["code-llm", "import/interview"],
      ["code", "import/interview"],
      ["empty", null],
      ["hand-llm", null],
      ["demo", null],
      ["adopt", null],
      ["copy", null],
    ]);
  });

  it("a choice with an LLM names the one that starts the same way without: the same folder and the same page", () => {
    const withLlm = startChoices(true).filter((c) => c.without);
    expect(withLlm.map((c) => [c.id, c.without!.start])).toEqual([
      ["code-llm", "code"],
      ["hand-llm", "empty"],
    ]);
    for (const c of withLlm) {
      const other = startChoice(c.without!.start);
      expect([other.folder, other.without, startPage(other.id)]).toEqual([c.folder, undefined, startPage(c.id)]);
    }
  });

  it("no LLM: it says so and that starting works all the same; off names the setting; ready, or not known yet, says nothing", () => {
    expect(llmState(null, true)).toBeNull();
    expect(llmState({ enabled: false }, true)).toBe("off");
    expect(llmState({ enabled: true }, true)).toBe("ready");
    expect(llmState({ enabled: true }, false)).toBe("none");
    expect(llmText("none")).toBe("This needs an LLM: connect one. You can also start now and connect one later.");
    expect(llmText("off")).toBe("LLM use is off in the BMO settings. You can start all the same.");
    expect([llmText("ready"), llmText(null)]).toEqual([null, null]);
  });
});

describe("the folders of the hub", () => {
  const FOLDERS = [folder("shop"), folder("bank", "Bank model", false), folder("teams/cards", "Cards"), folder("new", null, false)];
  const answer = (more = 0): HubFoldersAnswer => ({ dir: "/srv/hub", folders: FOLDERS, repository: null, more });

  it("the code choices offer folders that hold something, Adopt those that hold a model", () => {
    expect(foldersFor("code", answer()).map((f) => folderText("code", f))).toEqual(["shop", "teams/cards (it holds the model “Cards”)"]);
    expect(foldersFor("model", answer()).map((f) => folderText("model", f))).toEqual(["Bank model (bank)", "Cards (teams/cards)"]);
    expect(foldersFor("code", null)).toEqual([]);
  });

  it("the picked one counts while it is offered; the only one there is needs no pick; several need one", () => {
    expect(pickedFolder(FOLDERS, "bank")).toBe(FOLDERS[1]);
    expect(pickedFolder(FOLDERS, "gone")).toBeNull();
    expect(pickedFolder(FOLDERS, "")).toBeNull();
    expect(pickedFolder([FOLDERS[0]!], "gone")).toBe(FOLDERS[0]);
    expect(pickedFolder([], "shop")).toBeNull();
  });

  it("an empty list says where to put the folder; a cut list says how many are missing", () => {
    expect(noFoldersText("code", "/srv/hub")).toContain("put or clone the code into a folder inside /srv/hub, then look again.");
    expect(noFoldersText("model", "/srv/hub")).toContain("the folder with architecture/ in it inside /srv/hub");
    expect(moreFoldersText(answer())).toBeNull();
    expect(moreFoldersText(answer(1))).toContain("Only the first 4 folders of the hub are listed, 1 more is not.");
    expect(moreFoldersText(answer(12))).toContain("12 more are not.");
  });

  it("which removed project the New project dialog can offer again: one inside the hub", () => {
    for (const x of ["bank", "teams/cards", "a..b"]) expect(insideHub(x), x).toBe(true);
    for (const x of ["../bank", "teams/../../x", "/srv/other", "C:\\other", "\\\\host\\share"]) expect(insideHub(x), x).toBe(false);
  });
});

describe("the form", () => {
  it("the name follows the model or the folder until one is typed; the ID follows the folder, else the name", () => {
    const own = folder("teams/Old_Bank", "Bank model");
    expect([nameOf(form()), idOf(form())]).toEqual(["", ""]);
    expect([nameOf(form({ name: "My Cards!" })), idOf(form({ name: "My Cards!" }))]).toEqual(["My Cards!", "my-cards"]);
    expect([nameOf(form({ folder: folder("shop") })), idOf(form({ folder: folder("shop") }))]).toEqual(["shop", "shop"]);
    // People's roles belong to the ID: a project that is added back finds them under its folder, not under the model's name.
    expect([nameOf(form({ folder: own })), idOf(form({ folder: own }))]).toEqual(["Bank model", "old-bank"]);
    expect([nameOf(form({ folder: own, name: "" })), idOf(form({ folder: own, id: "x" }))]).toEqual(["", "x"]);
  });

  it("says what is missing: the folder first, for it gives the other two", () => {
    expect(missingText(form())).toBe("Give the project a name.");
    expect(missingText(form({ name: "  " }))).toBe("Give the project a name.");
    expect(missingText(form({ name: "Cards" }))).toBeNull();
    expect(missingText(form({ name: "Cards", id: " " }))).toBe("Give the project an ID.");
    expect(missingText(form({ name: "支払い" }))).toBe("Give the project an ID.");
    for (const start of ["code", "code-llm"] as const) {
      expect(missingText(form({ start, name: "Cards" }))).toBe("Choose the folder that holds the code.");
      expect(missingText(form({ start, folder: folder("shop") }))).toBeNull();
    }
    expect(missingText(form({ start: "adopt", name: "Cards" }))).toBe("Choose the folder that holds the model.");
  });

  it("becomes the request: a path only for a folder that is there, expectModel only for Adopt, the source only for a copy", () => {
    const f = { name: " Cards ", folder: folder("teams/cards", "Cards"), from: "bank" };
    const base = { id: "cards", name: "Cards" };
    const body = (start: StartId) => newProjectBody(form({ ...f, start }));
    expect(body("empty")).toEqual({ ...base, template: "empty" });
    expect(body("hand-llm")).toEqual({ ...base, template: "empty" });
    expect(body("demo")).toEqual({ ...base, template: "demo" });
    expect(body("copy")).toEqual({ ...base, template: "copy", from: "bank" });
    expect(body("code")).toEqual({ ...base, template: "empty", path: "teams/cards" });
    expect(body("code-llm")).toEqual(body("code"));
    expect(body("adopt")).toEqual({ ...base, template: "empty", path: "teams/cards", expectModel: true });
    expect(newProjectBody(form({ name: "Cards", onlyPeopleIAdd: true }))).toEqual({ ...base, template: "empty", onlyPeopleIAdd: true });
  });
});

describe("what the server asks back", () => {
  it("the model in the folder: what becomes of it, by the start that was picked", () => {
    const a = { folder: "bank", workspaceName: "Bank model" };
    const said = Object.fromEntries(ALL.map((x) => [x, existingQuestion(x, a).message]));
    for (const x of ALL) expect(said[x], x).toMatch(/“bank”.*\(“Bank model”\).*kept as it is/);
    expect(said.code).toContain("your answers about the code go into a draft of it.");
    expect(said.demo).toContain("the demo bank is not used.");
    expect(said.empty).toContain("so the landscape is not empty.");
    expect(existingQuestion("adopt", a).title).toBe("Use this model?");
    expect(existingQuestion("empty", { folder: "bank", workspaceName: "" }).message).toContain("The folder “bank” already holds a model. Use it");
  });

  it("the folder's own settings: each list only when there is one, as plain text, and the question starts on Cancel", () => {
    const q = broughtQuestion({ folder: "bank", roles: ["Viewer gains `edit`, `people.manage`."], notSecret: ["TOKEN_LIMIT", "KEY_NAME (src/a.ts)"] });
    expect(q.lists).toEqual([
      { title: "What its accepted roles change", items: ["Viewer gains edit, people.manage."] },
      { title: "Names on its “not a secret” list: BMO sends their values as they are", items: ["TOKEN_LIMIT", "KEY_NAME (src/a.ts)"] },
    ]);
    expect(q.startOnCancel).toBe(true);
    expect(broughtQuestion({ folder: "bank", roles: [], notSecret: ["A"] }).lists).toHaveLength(1);
    // A setting that came alone is named too: a question that lists nothing says nothing.
    expect(broughtQuestion({ folder: "bank", roles: [], notSecret: [], also: ["dp would commit each time a draft is applied."] }).lists).toEqual([
      { title: "What dp would do by itself", items: ["dp would commit each time a draft is applied."] },
    ]);
  });

  /** A hub with the demo and a folder "bank" that holds a model and, with `roles`, accepted roles of its own. */
  function hub(roles: boolean) {
    const dir = path.join(tmpDir(), "hub");
    initHub(dir, { name: "Test hub" });
    const root = path.join(dir, "bank");
    initProject(root, { name: "Bank model" });
    const bring = (extra: string[]) => {
      fs.mkdirSync(path.dirname(acceptedPath(root)), { recursive: true });
      const own = presetRoles().map((r) => (r.id === "viewer" ? { ...r, permissions: [...r.permissions, "edit" as const, ...(extra as ["draft.apply"])] } : r));
      fs.writeFileSync(acceptedPath(root), serializeRoles(own));
    };
    if (roles) bring([]);
    const c = new Client("", {}, createHubApp(dir).app);
    const sent: NewProjectBody[] = [];
    /** As api.ts sends it: a refusal is an error with the status and the answer. */
    const send = async (body: NewProjectBody): Promise<NewProjectAnswer> => {
      sent.push(body);
      const r = await c.post("/api/hub/projects", body);
      if (r.status !== 200) throw Object.assign(new Error(r.json().detail), { status: r.status, data: r.json() });
      return r.json();
    };
    return { dir, root, c, sent, send, bring, listed: () => readHubFile(dir).projects.map((p) => p.id) };
  }
  /** Answers in turn, and what was asked. */
  function answers(...say: boolean[]) {
    const asked: StartQuestion[] = [];
    return { asked, ask: (q: StartQuestion) => (asked.push(q), Promise.resolve(say[asked.length - 1] ?? false)) };
  }
  const body = (start: StartId) => newProjectBody(form({ start, folder: folder("bank", "Bank model") }));

  it("Adopt asks about the model, then about the settings; the last request carries both yeses", async () => {
    const h = hub(true);
    const a = answers(true, true);
    expect(await createProject("adopt", body("adopt"), h.send, a.ask)).toEqual({ id: "bank", onlyPeopleIAdd: null });
    expect(a.asked.map((q) => q.title)).toEqual(["Use this model?", "This folder brings its own settings"]);
    expect(a.asked[1]!.lists![0]!.items).toEqual(["Viewer gains edit."]);
    expect(h.sent.map(({ adopt, brought }) => [adopt, typeof brought])).toEqual([
      [undefined, "undefined"],
      [true, "undefined"],
      [true, "string"],
    ]);
    expect(h.sent.every((b) => b.expectModel === true && b.path === "bank")).toBe(true);
    expect(h.listed()).toContain("bank");
  });

  it("a no at either question makes nothing and says so", async () => {
    const h = hub(true);
    await expect(createProject("empty", newProjectBody(form({ name: "Bank" })), h.send, answers(false).ask)).rejects.toThrow(EXISTING_REFUSED);
    await expect(createProject("code", body("code"), h.send, answers(true, false).ask)).rejects.toThrow(BROUGHT_REFUSED);
    expect(h.listed()).toEqual(["demo"]);
  });

  it("settings that changed after the person looked are asked about again, with what they are now", async () => {
    const h = hub(true);
    const asked: string[][] = [];
    const ask = (q: StartQuestion) => {
      if (q.lists) asked.push(q.lists[0]!.items);
      if (asked.length === 1) h.bring(["draft.apply"]);
      return Promise.resolve(true);
    };
    await createProject("adopt", body("adopt"), h.send, ask);
    expect(asked).toEqual([["Viewer gains edit."], ["Viewer gains edit, draft.apply."]]);
    expect(h.listed()).toContain("bank");
  });

  it("a folder without a model is refused for Adopt, and any other refusal is passed on; neither asks anything", async () => {
    const h = hub(false);
    fs.mkdirSync(path.join(h.dir, "code"));
    const a = answers(true);
    await expect(createProject("adopt", newProjectBody(form({ start: "adopt", folder: folder("code", "x") })), h.send, a.ask)).rejects.toThrow("holds no model to use");
    await expect(createProject("empty", newProjectBody(form({ name: "demo" })), h.send, a.ask)).rejects.toThrow('already a project "demo"');
    // The same answer to a request that said yes already: passed on, not asked for ever.
    const same = Object.assign(new Error("still there"), { status: 409, data: { existing: true } });
    await expect(createProject("empty", { ...newProjectBody(form({ name: "x" })), adopt: true }, () => Promise.reject(same), a.ask)).rejects.toBe(same);
    expect(a.asked).toEqual([]);
  });

  it("a folder with code becomes the project it is in: the scan reads that folder, and the list no longer offers it", async () => {
    const h = hub(false);
    fs.mkdirSync(path.join(h.dir, "teams", "shop"), { recursive: true });
    fs.writeFileSync(path.join(h.dir, "teams", "shop", "main.py"), "print(1)\n");
    const list = async () => foldersFor("code", (await ok(h.c.get("/api/hub/folders"))) as HubFoldersAnswer);
    const shop = pickedFolder(await list(), "teams/shop")!;
    const a = answers();
    expect(await createProject("code", newProjectBody(form({ start: "code", folder: shop })), h.send, a.ask)).toMatchObject({ id: "shop" });
    expect(a.asked).toEqual([]);
    expect(readHubFile(h.dir).projects.find((p) => p.id === "shop")).toMatchObject({ path: "teams/shop" });
    const state = await ok(new Client("", {}, h.c.app, { "X-DP-Project": "shop" }).get("/api/state"));
    expect(fs.realpathSync(state.codeRoot)).toBe(fs.realpathSync(path.join(h.dir, "teams", "shop")));
    expect((await list()).map((f) => f.path)).not.toContain("teams/shop");
  });
});

it("a creator whose role cannot import: the project is made, and the page it opens at can be read, with no questions yet", async () => {
  const dir = path.join(tmpDir(), "hub");
  initHub(dir, { name: "Test hub" });
  fs.mkdirSync(path.join(dir, "shop"));
  fs.writeFileSync(path.join(dir, "shop", "main.py"), "print(1)\n");
  writeTestUsers(dir);
  const users = readUsers(usersPath(dir))!;
  users.find((u) => u.name === "viewer")!.hub = ["hub.admin"];
  writeUsers(usersPath(dir), users);
  const c = await new Client("", {}, createHubApp(dir).app).as("viewer");
  const body = newProjectBody(form({ start: "code", folder: folder("shop") }));
  await createProject(
    "code",
    body,
    async (b) => ok(c.post("/api/hub/projects", b)),
    () => Promise.resolve(false),
  );
  const shop = new Client("", {}, c.app, { ...c.headers, "X-DP-Project": "shop" });
  // What the read-only view says "Someone with the import permission can scan and answer" by (ImportInterview.tsx).
  expect((await ok(shop.get("/api/state"))).can).toMatchObject({ import: false });
  expect(await ok(shop.get("/api/import/interview"))).toMatchObject({ sections: null, problem: null });
  expect((await shop.post("/api/import/scan", {})).status).toBe(403);
});

describe("from the dialog to the project", () => {
  it("the project that was just made knows its start, once; another project never gets it", () => {
    startWith("cards", "hand-llm");
    expect(takeStart("cards")).toBe("hand-llm");
    expect(takeStart("cards")).toBeNull();
    startWith("cards", "hand-llm");
    expect(takeStart("bank")).toBeNull();
    expect(takeStart("cards")).toBeNull();
    startWith("cards", "hand-llm");
    expect(takeStart(null)).toBeNull();
  });
});

describe("the card on an empty landscape", () => {
  const all: EmptyPlace = { main: true, catalog: false, mayEdit: true, mayImport: true, mayDraft: true, mayBmo: true };

  it("the main model: every choice the person may use", () => {
    expect(emptyCard(all)).toEqual({ ask: true, code: true, hand: true, chat: true, note: null });
    expect(emptyCard({ ...all, mayBmo: false })).toMatchObject({ code: true, hand: true, chat: false });
  });

  it("who may import but not draw gets the code choices and is told where drawing works; who may draw but not import is told whom to ask", () => {
    const engineer = { ...all, mayEdit: false };
    expect(emptyCard(engineer)).toMatchObject({ ask: true, code: true, hand: false, chat: false });
    expect(emptyCard(engineer)!.note).toBe("Your role cannot draw on the main model. Import makes a draft; you can also create a draft and draw there.");
    expect(emptyCard({ ...engineer, mayDraft: false })!.note).toBe("Your role cannot draw on the main model. Import makes a draft.");
    expect(emptyCard({ ...all, mayImport: false })).toMatchObject({ code: false, hand: true, note: "To start from existing code, ask someone with the import permission." });
  });

  it("a draft and the shared catalog: only how to draw, for the scan is about the main model of a project", () => {
    for (const p of [{ main: false }, { catalog: true }]) expect(emptyCard({ ...all, ...p })).toEqual({ ask: false, code: false, hand: true, chat: false, note: null });
  });

  it("nothing to offer: no card, only the hint", () => {
    const viewer = { ...all, mayEdit: false, mayImport: false, mayDraft: false };
    expect(emptyCard(viewer)).toBeNull();
    // A git version or somebody else's draft, for a person who may import.
    expect(emptyCard({ ...all, main: false, mayEdit: false })).toBeNull();
    expect(emptyCard({ ...all, catalog: true, mayEdit: false })).toBeNull();
  });
});

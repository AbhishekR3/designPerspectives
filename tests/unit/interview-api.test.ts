/** The routes of the guided import interview (COD-17, Wave 15a): who may ask, answer and build, what the file and search routes of a card may name, the refusals, and the cards a rejection in the review opens again. The first part sets the plan by hand; the second uses the real one. */

import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CodeSource } from "../../src/core/codeFiles.js";
import { initProject } from "../../src/core/project.js";
import { presetRoles, saveRoles } from "../../src/core/roles.js";
import { ImportRejected } from "../../src/import/importer.js";
import { InterviewRefused, type LoadedInterview, type SaveOptions } from "../../src/import/importStatus.js";
import { InterviewBuildRefused, type InterviewBuildOptions } from "../../src/import/interviewBuild.js";
import { emptyInterview, interviewPath } from "../../src/import/interviewState.js";
import { reviewPath } from "../../src/import/lastImport.js";
import { createApp } from "../../src/server/app.js";
import { copyDemoHub, createHubApp } from "../../src/server/hub.js";
import type { ProjectPermission, RoleDef } from "../../src/shared/permissions.js";
import type { ImportFile, InterviewCard, InterviewField, InterviewResponse, InterviewSection, ReviewState } from "../../src/shared/types.js";
import { Client, client, demoDir, ok, ROLE_USERS, tmpDir, type TestUser } from "./helpers.js";
import { typeIntake } from "./importFixture.js";

/** What the routes call, set by a test; null: the real function. */
const hand = vi.hoisted(() => ({
  load: null as null | (() => unknown),
  save: null as null | ((...a: any[]) => unknown),
  reopen: null as null | ((...a: any[]) => void),
  build: null as null | ((...a: any[]) => unknown),
}));
vi.mock("../../src/import/importStatus.js", async (original) => {
  const real = await original<typeof import("../../src/import/importStatus.js")>();
  return {
    ...real,
    loadInterview: (...a: Parameters<typeof real.loadInterview>) => (hand.load ? hand.load() : real.loadInterview(...a)),
    saveInterview: (...a: Parameters<typeof real.saveInterview>) => (hand.save ? hand.save(...a) : real.saveInterview(...a)),
    reopenCards: (...a: Parameters<typeof real.reopenCards>) => (hand.reopen ? hand.reopen(...a) : real.reopenCards(...a)),
  };
});
vi.mock("../../src/import/interviewBuild.js", async (original) => {
  const real = await original<typeof import("../../src/import/interviewBuild.js")>();
  return { ...real, buildInterviewDraft: (...a: Parameters<typeof real.buildInterviewDraft>) => (hand.build ? hand.build(...a) : real.buildInterviewDraft(...a)) };
});
afterEach(() => {
  hand.load = hand.save = hand.reopen = hand.build = null;
});

const importDir = (dir: string) => path.join(dir, "architecture", "import");
const write = (file: string, text: string) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
};
/** Every file below `dir` with its text, to show that nothing was written. */
const tree = (dir: string): string[] =>
  fs
    .readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile())
    .map((e) => path.join(e.parentPath, e.name))
    .sort()
    .map((p) => `${p}\n${fs.readFileSync(p, "utf-8")}`);

const role = (id: string, permissions: ProjectPermission[]): RoleDef => ({ id, name: id[0]!.toUpperCase() + id.slice(1), permissions, defaultLens: "architect", cannotSee: [] });
/** The demo with sign-in on, the preset roles and `custom`. */
function signedIn(custom: RoleDef[] = [], users: TestUser[] = []): { dir: string; c: Client } {
  const dir = demoDir();
  if (custom.length) saveRoles(dir, [...presetRoles(), ...custom], null);
  return { dir, c: client(dir, { users: [...ROLE_USERS, ...users] }) };
}

// ---------------------------------------------------------------- a plan set by hand

const keyCode = (paths: string[], name = "Api"): InterviewField => ({ key: "code", label: "Files", kind: "keyCode", name, paths, max: 3 });
const cardOf = (id: string, more: Partial<InterviewCard>): InterviewCard => ({
  id,
  step: 3,
  group: "files",
  question: "Where does it start?",
  why: "Why.",
  saw: [],
  basis: "standing",
  choices: [],
  fields: [],
  backed: false,
  of: "-",
  state: "open",
  ...more,
});
const planOf = (...cards: InterviewCard[]): LoadedInterview => {
  const section = { id: "c3:api", level: "c3", title: "Api", state: "open", groups: [], pages: [], cards, ready: 0 } as unknown as InterviewSection;
  const plan = { sections: [section], rescan: null, resume: null, dropped: [], own: { id: null, name: "", sure: true }, proposals: new Map(), listedAs: new Map() };
  return { problem: null, file: emptyInterview(), inputs: null, plan };
};

/** A project with code in `api/` and `web/`, of which the intake closes `api/private/`. */
function codeProject(): string {
  const dir = tmpDir();
  initProject(dir, { name: "Shop" });
  write(path.join(dir, "api", "main.ts"), "export function startShop() {}\n");
  write(path.join(dir, "api", "orders.ts"), "import './main.js';\nexport const orderTotal = 1;\n");
  write(path.join(dir, "api", "private", "startShop.ts"), "export function startShop() {}\nexport const orderTotal = 2;\n");
  write(path.join(dir, "api", ".env"), "startShop=1\n");
  write(path.join(dir, "web", "page.ts"), "startShop();\n");
  write(path.join(importDir(dir), "intake.json"), JSON.stringify({ schemaVersion: 1, mustNotOpen: ["api/private/**"] }));
  return dir;
}
const FILES = "/api/import/interview/files";
const SEARCH = "/api/import/interview/search";

describe("the files of a card (a plan set by hand)", () => {
  it("lists and searches the folders the plan gives the card, and nothing else; no parameter widens it", async () => {
    const c = client(codeProject());
    hand.load = () => planOf(cardOf("start", { fields: [keyCode(["api"])] }), cardOf("chosen", { choices: [{ key: "set", label: "These", fields: [keyCode(["web"])] }] }));
    const files = await ok(c.get(FILES, { card: "start" }));
    expect(files).toMatchObject({ files: ["api/main.ts", "api/orders.ts"], more: 0, cut: null });
    expect(files.hints.map((h: any) => h.path)).toEqual(["api/orders.ts"]); // the longest of the two
    // The field of a choice counts as well.
    expect((await ok(c.get(FILES, { card: "chosen" }))).files).toEqual(["web/page.ts"]);
    const found = await ok(c.get(SEARCH, { card: "start", q: "startShop" }));
    expect(found).toMatchObject({ query: "startShop", scope: "start", searched: 2, total: 2 });
    expect(found.files.map((f: any) => f.path)).toEqual(["api/main.ts"]);

    for (const [name, value] of Object.entries({ paths: "web", path: "web/page.ts", under: ".", scope: "web", codePaths: ".", limit: "100" })) {
      expect(await ok(c.get(FILES, { card: "start", [name]: value }))).toEqual(files);
      expect(await ok(c.get(SEARCH, { card: "start", q: "startShop", [name]: value }))).toEqual(found);
    }
  });

  it("a closed file is neither named nor counted, and answers as one that is not there", async () => {
    const dir = codeProject();
    const c = client(dir);
    hand.load = () => planOf(cardOf("start", { fields: [keyCode(["api"])] }));
    for (const r of [await c.get(FILES, { card: "start" }), await c.get(SEARCH, { card: "start", q: "orderTotal" })]) {
      expect(r.status).toBe(200);
      expect(r.text).not.toContain("private");
      expect(r.text).not.toContain(".env");
    }
    const answers = async (p: string) => {
      hand.load = () => planOf(cardOf("start", { fields: [keyCode([p])] }));
      return [(await c.get(FILES, { card: "start" })).text, (await c.get(SEARCH, { card: "start", q: "startShop" })).text];
    };
    const missing = await answers("api/nothing-here.ts");
    expect(JSON.parse(missing[0]!)).toEqual({ hints: [], cut: null, files: [], more: 0 });
    for (const closed of ["api/private/startShop.ts", "api/private", "api/.env", "architecture", "architecture/workspace.json", ".dp", "../outside", "/etc/passwd"])
      expect(await answers(closed), closed).toEqual(missing);
  });

  it("the whole code folder leaves out the project's own folders; a field with no folder has no files and no search", async () => {
    const c = client(codeProject());
    hand.load = () => planOf(cardOf("all", { fields: [keyCode(["."])] }), cardOf("none", { fields: [keyCode([])] }));
    expect((await ok(c.get(FILES, { card: "all" }))).files).toEqual(["api/main.ts", "api/orders.ts", "web/page.ts"]);
    expect(await ok(c.get(FILES, { card: "none" }))).toEqual({ hints: [], cut: null, files: [], more: 0 });
    const r = await c.get(SEARCH, { card: "none", q: "startShop" });
    expect(r.status).toBe(422);
    expect(r.json().detail).toContain('"Api" has no code paths');
  });

  it("at most 500 files, and the rest counted without the closed ones", async () => {
    const dir = codeProject();
    for (let i = 0; i < 505; i++) write(path.join(dir, "many", `f${String(i).padStart(3, "0")}.ts`), "x\n");
    write(path.join(dir, "many", "secrets.env"), "x\n");
    write(path.join(importDir(dir), "intake.json"), JSON.stringify({ schemaVersion: 1, mustNotOpen: ["many/f00?.ts"] }));
    hand.load = () => planOf(cardOf("start", { fields: [keyCode(["many"])] }));
    const got = await ok(client(dir).get(FILES, { card: "start" }));
    expect(got.files).toHaveLength(495);
    expect([got.files[0], got.more]).toEqual(["many/f010.ts", 0]);
    write(path.join(importDir(dir), "intake.json"), JSON.stringify({ schemaVersion: 1, mustNotOpen: ["many/f000.ts"] }));
    const more = await ok(client(dir).get(FILES, { card: "start" }));
    expect([more.files.length, more.files[0], more.more]).toEqual([500, "many/f001.ts", 4]);
  });

  it("404 for no card, a card that is not in the plan, one that asks for no files, and before the first scan; 422 for a search without a word", async () => {
    const c = client(codeProject());
    hand.load = () => planOf(cardOf("start", { fields: [keyCode(["api"])] }), cardOf("plain", { fields: [{ key: "name", label: "Name", kind: "text", max: 200 }] }));
    for (const url of [FILES, SEARCH]) {
      for (const [query, detail] of [
        [{ q: "startShop" }, "This question is not in the interview any more. Reload the page."],
        [{ card: "nope", q: "startShop" }, "This question is not in the interview any more. Reload the page."],
        [{ card: "__proto__", q: "startShop" }, "This question is not in the interview any more. Reload the page."],
        [{ card: "plain", q: "startShop" }, "This question does not ask for files."],
      ] as const) {
        const r = await c.get(url, query as Record<string, string>);
        expect(r.status, `${url} ${JSON.stringify(query)}`).toBe(404);
        expect(r.json().detail).toBe(detail);
      }
    }
    for (const q of ["", "  ", "x".repeat(201)]) expect((await c.get(SEARCH, { card: "start", q })).status).toBe(422);
    expect((await c.get(SEARCH, { card: "start" })).status).toBe(422);
    hand.load = () => ({ problem: null, file: emptyInterview(), inputs: null, plan: null });
    for (const url of [FILES, SEARCH]) {
      const r = await c.get(url, { card: "start", q: "startShop" });
      expect(r.status).toBe(404);
      expect(r.json().detail).toBe("Scan the code first: the questions come from the scan.");
    }
  });

  it("when dp cannot tell which files are closed, it names none", async () => {
    const dir = codeProject();
    hand.load = () => planOf(cardOf("start", { fields: [keyCode(["api"])] }));
    write(path.join(importDir(dir), "intake.json"), "{ not json");
    for (const url of [FILES, SEARCH]) {
      const r = await client(dir).get(url, { card: "start", q: "startShop" });
      expect(r.status).toBe(422);
      expect(r.json().detail).toContain("The code cannot be searched: ");
      expect(r.text).not.toContain("main.ts");
    }
  });

  it("everyone who may open the project may look, on a read-only server too, and a look writes nothing", async () => {
    const { dir, c } = signedIn();
    hand.load = () => planOf(cardOf("start", { fields: [keyCode(["sample_code"])] }));
    for (const url of [FILES, SEARCH, "/api/import/interview"]) expect((await c.get(url, { card: "start", q: "x" })).status, url).toBe(401);
    const viewer = await c.as("viewer");
    const before = tree(dir);
    expect((await ok(viewer.get(FILES, { card: "start" }))).files.length).toBeGreaterThan(3);
    await ok(viewer.get(SEARCH, { card: "start", q: "payment" }));
    expect(tree(dir)).toEqual(before);
    await ok(new Client("", {}, createApp(demoDir(), { readOnly: true })).get(FILES, { card: "start" }));
  });
});

describe("answers and build (the functions set by hand)", () => {
  const RESULT = { sections: null, problem: null, rescan: null, resume: null, context: {}, dropped: [], skipped: [], notes: [] };

  it("answers: `import`, the whole body, who and when from the server, and whether the person may loosen the intake", async () => {
    const { c } = signedIn();
    const seen: { body: unknown; o: SaveOptions }[] = [];
    hand.save = (_p, _d, body, o) => {
      seen.push({ body, o });
      return RESULT;
    };
    const body = { answers: { "about:name": { choice: "set", values: { name: "Shop" }, of: "-" } }, by: "someone else" };
    expect((await (await c.as("viewer")).put("/api/import/interview/answers", body)).status).toBe(403);
    expect(seen).toEqual([]);
    expect(await ok((await c.as("engineer")).put("/api/import/interview/answers", body))).toEqual(RESULT);
    await ok((await c.as("architect")).put("/api/import/interview/answers", body));
    expect(seen.map((s) => [s.o.who, s.o.mayLoosen])).toEqual([
      ["engineer", false],
      ["architect", true],
    ]);
    // What the body holds is judged in one place, `saveInterview`: the route takes nothing out of it.
    expect(seen[0]!.body).toEqual(body);
    expect(seen[0]!.o.now).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/);
    // No sign-in: whoever sits at this computer may loosen, as in PUT /api/import/intake.
    await ok(client().put("/api/import/interview/answers", {}));
    expect(seen.at(-1)!.o.mayLoosen).toBe(true);
    for (const bad of [[], "x", null]) expect((await client().put("/api/import/interview/answers", bad)).status).toBe(422);
    expect(seen).toHaveLength(3);
  });

  it("answers: a refusal keeps its status and says which fields", async () => {
    const c = client();
    const errors = [{ pointer: "/answers/c1:x/values/name", message: "is required" }];
    for (const status of [422, 403] as const) {
      hand.save = () => {
        throw new InterviewRefused("Not saved.", status, errors);
      };
      const r = await c.put("/api/import/interview/answers", {});
      expect([r.status, r.json()]).toEqual([status, { detail: "Not saved.", errors }]);
    }
  });

  it("build: `import`, `draft.create` and `draft.edit`, each asked for before anything is read", async () => {
    const some = (...permissions: ProjectPermission[]) => permissions;
    const { c } = signedIn(
      [
        role("answers-only", some("open", "import")),
        role("no-edit", some("open", "import", "draft.create")),
        role("no-create", some("open", "import", "draft.edit")),
        role("no-import", some("open", "draft.create", "draft.edit")),
        role("builder", some("open", "import", "draft.create", "draft.edit")),
      ],
      ["answers-only", "no-edit", "no-create", "no-import", "builder"].map((name) => ({ name, role: name })),
    );
    const seen: InterviewBuildOptions[] = [];
    hand.build = (_p, _d, _code, o) => {
      seen.push(o);
      return { section: o.section };
    };
    for (const [name, permission] of [
      ["viewer", "import"],
      ["answers-only", "draft.create"],
      ["no-edit", "draft.edit"],
      ["no-create", "draft.create"],
      ["no-import", "import"],
    ] as const) {
      const r = await (await c.as(name)).post("/api/import/interview/build", { section: "c1", nonsense: 1 });
      expect(r.status, name).toBe(403);
      expect(r.json().detail, name).toContain(`\`${permission}\``);
    }
    expect(seen).toEqual([]);
    for (const name of ["builder", "engineer", "architect"]) expect(await ok((await c.as(name)).post("/api/import/interview/build", { section: "c1" }))).toEqual({ section: "c1" });
    expect(seen.map((o) => [o.section, o.by, o.author])).toEqual(["builder", "engineer", "architect"].map((n) => ["c1", n, n]));
    // Without sign-in the draft gets the author every draft gets; only the accepts name the git user.
    await ok(client().post("/api/import/interview/build", { section: "c1" }));
    expect(seen.at(-1)).not.toHaveProperty("author");
  });

  it("build: one key, a refusal's own fields beside the sentence, and code without the project's own folders", async () => {
    const c = client();
    hand.build = () => expect.unreachable();
    for (const bad of [{}, { section: 3 }, { section: "c1", title: "Mine" }, { section: "c1", by: "Ann" }, [], null]) {
      const r = await c.post("/api/import/interview/build", bad);
      expect(r.status, JSON.stringify(bad)).toBe(422);
    }
    expect((await c.post("/api/import/interview/build", { section: "c1", title: "Mine" })).json().detail).toBe('"title" is not part of a build: send "section" only.');

    const fail = (e: Error) => {
      hand.build = () => {
        throw e;
      };
      return c.post("/api/import/interview/build", { section: "c1" });
    };
    const open = await fail(new InterviewBuildRefused("Still open.", 409, { draftId: "import-c1", title: "Import C1", detail: "not this one" }));
    expect([open.status, open.json()]).toEqual([409, { draftId: "import-c1", title: "Import C1", detail: "Still open." }]);
    const errors = [{ pointer: "/objects/0/name", message: "is taken" }];
    expect((await fail(new InterviewBuildRefused("No.", 422, { errors, warnings: [] }))).json()).toEqual({ detail: "No.", errors, warnings: [] });
    const rejected = await fail(new ImportRejected(errors, []));
    expect([rejected.status, rejected.json().errors]).toEqual([422, errors]);

    let source: CodeSource | null = null;
    hand.build = (_p, _d, code) => {
      source = code;
      return {};
    };
    await ok(c.post("/api/import/interview/build", { section: "c1" }));
    expect(source!.kind("sample_code")).toBe("dir");
    expect(source!.read("architecture/workspace.json")).toBeNull();
  });

  it("a read-only server and a version that cannot be changed refuse both", async () => {
    hand.save = hand.build = () => expect.unreachable();
    const app = new Client("", {}, createApp(demoDir(), { readOnly: true }));
    expect((await app.put("/api/import/interview/answers", {})).status).toBe(403);
    expect((await app.post("/api/import/interview/build", { section: "c1" })).status).toBe(403);
  });
});

describe("a rejection in the review opens the cards again", () => {
  const file: ImportFile = {
    schemaVersion: 1,
    level: "c2",
    source: { kind: "hand" },
    objects: [
      { id: "ledger", type: "container", name: "Ledger", parent: "internet-banking-system", technologies: ["TypeScript"], evidence: [{ kind: "user", note: "The team said so." }] },
      { id: "events", type: "container", name: "Events", parent: "internet-banking-system", technologies: ["Kafka"], evidence: [{ kind: "user", note: "The team said so." }] },
    ],
    relationships: [{ source: "ledger", target: "events", description: "Publishes entries to", evidence: [{ kind: "user", note: "The team said so." }] }],
  };
  const CARDS: Record<string, string[]> = { "object:ledger": ["c2:ledger~about", "c2:ledger"], "relationship:ledger--events": ["c2:line:ledger>events"], "object:events": ["c2:events"] };

  /** An import draft of the engineer, with the cards its items come from (as the build writes them). */
  async function draft(cards: Record<string, string[]>) {
    const reviewer = role("reviewer", ["open", "draft.edit", "draft.edit.any"]);
    const { dir, c } = signedIn([reviewer], [{ name: "reviewer", role: "reviewer" }]);
    typeIntake(dir, "The team said so.");
    const { draftId } = await ok((await c.as("engineer")).post("/api/import/file", { text: JSON.stringify(file) }));
    const stored = reviewPath(path.join(dir, "architecture"), draftId);
    const review = JSON.parse(fs.readFileSync(stored, "utf-8")) as ReviewState;
    for (const [key, ids] of Object.entries(cards)) review.items[key]!.cards = ids;
    fs.writeFileSync(stored, JSON.stringify(review));
    const calls: unknown[][] = [];
    hand.reopen = (_p, ...rest) => void calls.push(rest);
    return { dir, c, calls, at: async (name: string) => (await c.as(name)).at(`draft:${draftId}`), stored };
  }
  const item = (key: string) => `/api/import/review/items/${key}`;

  it("those of the item and of what goes with it, each once, whoever rejects; no other action does", async () => {
    const { calls, at } = await draft(CARDS);
    // Someone who reviews and may not import: asking for `import` would let the next build bring the item back, accepted.
    const reviewer = await at("reviewer");
    for (const action of ["accept", "pending", "verify"]) await ok(reviewer.post(item("object:ledger"), { action }));
    expect(calls).toEqual([]);
    const r = await ok(reviewer.post(item("object:ledger"), { action: "reject" }));
    expect(r.alsoRejected).toEqual(["relationship:ledger--events"]);
    expect(calls).toEqual([[["c2:ledger", "c2:ledger~about", "c2:line:ledger>events"], "reviewer", expect.stringMatching(/^\d{4}-.*Z$/)]]);
  });

  it("an item no card made opens nothing, and does not need interview.json", async () => {
    const { dir, calls, at } = await draft({});
    write(interviewPath(dir), "{ not json");
    await ok((await at("engineer")).post(item("object:ledger"), { action: "reject" }));
    expect(calls).toEqual([]);
  });

  it("with an interview.json that cannot be read, nothing is rejected", async () => {
    const { dir, calls, at, stored } = await draft(CARDS);
    write(interviewPath(dir), "{ not json");
    const before = tree(dir);
    const eng = await at("engineer");
    const r = await eng.post(item("object:events"), { action: "reject" });
    expect(r.status).toBe(422);
    expect(r.json().detail).toContain("architecture/import/interview.json cannot be read");
    expect(calls).toEqual([]);
    expect(tree(dir)).toEqual(before);
    expect(fs.readFileSync(interviewPath(dir), "utf-8")).toBe("{ not json");
    // Everything else of the review goes on.
    await ok(eng.post(item("object:events"), { action: "accept" }));
    expect(JSON.parse(fs.readFileSync(stored, "utf-8")).items["object:events"].decision).toBe("accepted");
  });
});

// ---------------------------------------------------------------- the intake is never written over when dp cannot tell what it closes

describe("saving the intake over one dp cannot read", () => {
  it("something that is no readable file is refused for everyone, and stays", async () => {
    const dir = demoDir();
    fs.mkdirSync(path.join(importDir(dir), "intake.json"), { recursive: true });
    const r = await client(dir).put("/api/import/intake", { depth: "c3" });
    expect(r.status).toBe(422);
    expect(r.json().detail).toContain("architecture/import/intake.json cannot be read, so dp does not write over it: it is not a file.");
    expect(fs.statSync(path.join(importDir(dir), "intake.json")).isDirectory()).toBe(true);
  });

  it("one with problems is mended only by someone who may loosen it: what it closed is not known", async () => {
    const { dir, c } = signedIn();
    const file = path.join(importDir(dir), "intake.json");
    for (const text of ['{"schemaVersion": 1, "mustNotOpen": ["clients/**"], }', JSON.stringify({ schemaVersion: 1, mustNotOpen: "clients/**" })]) {
      write(file, text);
      const r = await (await c.as("engineer")).put("/api/import/intake", { depth: "c3" });
      expect(r.status).toBe(403);
      expect(r.json().detail).toContain("`import.final`");
      expect(fs.readFileSync(file, "utf-8")).toBe(text);
    }
    await ok((await c.as("architect")).put("/api/import/intake", { depth: "c3" }));
    await ok((await c.as("engineer")).put("/api/import/intake", { depth: "c2" }));
  });
});

// ---------------------------------------------------------------- the real interview

describe("the interview over the API", () => {
  const PAGE = "/api/import/interview";
  const cards = (r: InterviewResponse, section: string) => r.sections!.find((s) => s.id === section)!.cards;
  const card = (r: InterviewResponse, id: string) => r.sections!.flatMap((s) => s.cards).find((x) => x.id === id)!;
  /** The first choice of a card with the values the page shows: what Enter sends. */
  const proposal = (x: InterviewCard) => ({ choice: x.choices[0]!.key, of: x.of });
  const save = (c: Client, answers: Record<string, unknown>) => c.put(`${PAGE}/answers`, { answers });
  /** The backed cards for outside systems, open. */
  const systems = (r: InterviewResponse) => cards(r, "c1").filter((x) => x.id.startsWith("c1:system:") && x.backed && x.state === "open" && x.after === undefined);

  /** A project whose code uses two services dp knows, scanned, with step 1 answered. */
  async function shop(users: TestUser[] = ROLE_USERS): Promise<{ dir: string; c: Client }> {
    const dir = tmpDir();
    initProject(dir, { name: "Shop" });
    write(path.join(dir, "package.json"), JSON.stringify({ name: "shop", dependencies: { stripe: "1.0.0", "@sendgrid/mail": "1.0.0" } }));
    write(path.join(dir, "src", "main.ts"), 'import Stripe from "stripe";\nexport function startShop() {}\n');
    const c = client(dir, { users });
    const arch = await c.as("architect");
    await ok(arch.put("/api/import/intake", { system: { name: "Shop", purpose: "Sells things." } }));
    await ok(arch.post("/api/import/scan"));
    return { dir, c };
  }

  it("before the first scan there are no questions, and asking writes nothing", async () => {
    const { dir, c } = signedIn();
    const viewer = await c.as("viewer");
    const before = tree(dir);
    expect(await ok(viewer.get(PAGE))).toMatchObject({ sections: null, problem: null });
    expect(tree(dir)).toEqual(before);
    const r = await (await c.as("engineer")).post(`${PAGE}/build`, { section: "c1" });
    expect(r.status).toBe(422);
    expect(r.json().detail).toBe("Scan the code first: the questions come from the scan.");
  });

  it("answer, build, reject in the review: the card is asked again, and a second build waits for the first draft", async () => {
    const { dir, c } = await shop();
    const eng = await c.as("engineer");
    const before = tree(dir);
    const page: InterviewResponse = await ok((await c.as("viewer")).get(PAGE));
    expect(await ok(eng.get(PAGE))).toEqual(page);
    expect(tree(dir)).toEqual(before);
    const [first] = systems(page);
    expect(first).toBeDefined();

    const saved = await ok(save(eng, { [first!.id]: proposal(first!) }));
    expect(saved).toMatchObject({ skipped: [], problem: null });
    expect(card(saved, first!.id)).toMatchObject({ state: "answered", answer: { by: "engineer" } });

    const made = await ok(eng.post(`${PAGE}/build`, { section: "c1" }));
    expect(made).toMatchObject({ section: "c1", title: "Import C1 (interview)" });
    expect(made.accepted).toBeGreaterThan(0);
    const again = await eng.post(`${PAGE}/build`, { section: "c1" });
    expect(again.status).toBe(409);
    expect(again.json()).toMatchObject({ draftId: made.draftId, title: made.title });
    expect(again.json().detail).toContain("is still open");

    const own = eng.at(`draft:${made.draftId}`);
    const { review } = (await ok(own.get("/api/import/review"))) as { review: ReviewState };
    const [key] = Object.entries(review.items).find(([k, i]) => k.startsWith("object:") && i.cards?.includes(first!.id))!;
    expect(review.items[key]).toMatchObject({ decision: "accepted", by: "engineer" });
    await ok(own.post(`/api/import/review/items/${key}`, { action: "reject" }));
    expect(card(await ok(eng.get(PAGE)), first!.id)).toMatchObject({ state: "changed", note: "You rejected this in the review of a draft. Answer it again to bring it back." });
  });

  it("always about main: a request that shows a draft gets the same questions", async () => {
    const { c } = await shop();
    const arch = await c.as("architect");
    const { id } = await ok(arch.post("/api/drafts", { title: "Elsewhere" }));
    const other = arch.at(`draft:${id}`);
    await ok(other.post("/api/elements", { kind: "softwareSystem", name: "Stripe" }));
    expect(await ok(other.get(PAGE))).toEqual(await ok(arch.get(PAGE)));
  });

  it("refuses an unknown key, a question that is not there, a stale one, and one person's name for another's; nothing is saved", async () => {
    const { dir, c } = await shop();
    const eng = await c.as("engineer");
    const [first] = systems(await ok(eng.get(PAGE)));
    const good = proposal(first!);
    const before = tree(dir);
    for (const body of [
      { answer: {} },
      { answers: { "c1:system:Nothing": good } },
      { answers: { [first!.id]: { ...good, of: "000000000000" } } },
      { answers: { [first!.id]: { ...good, by: "architect" } } },
      { answers: { [first!.id]: { ...good, taken: { description: "scan" } } } },
      { answers: { [first!.id]: { ...good, choice: "nonsense" } } },
      { answers: { [first!.id]: good, "c1:system:Nothing": good } },
    ]) {
      const r = await eng.put(`${PAGE}/answers`, body);
      expect(r.status, JSON.stringify(body)).toBe(422);
      expect(typeof r.json().detail).toBe("string");
    }
    expect(tree(dir)).toEqual(before);
  });

  it("an interview.json or intake.json dp cannot read: the page says so, and no answer or build writes over it", async () => {
    for (const name of ["interview.json", "intake.json"]) {
      const { dir, c } = await shop();
      const arch = await c.as("architect");
      const [first] = systems(await ok(arch.get(PAGE)));
      const file = path.join(importDir(dir), name);
      fs.rmSync(file, { force: true });
      fs.mkdirSync(file);
      const before = tree(path.join(dir, "architecture"));
      expect((await ok(arch.get(PAGE))).problem, name).toContain(`architecture/import/${name} cannot be read`);
      for (const r of [await save(arch, { [first!.id]: proposal(first!) }), await arch.post(`${PAGE}/build`, { section: "c1" })]) {
        expect(r.status, name).toBe(422);
        expect(r.json().detail).toContain(`architecture/import/${name} cannot be read`);
      }
      expect(tree(path.join(dir, "architecture"))).toEqual(before);
    }
  });

  it("each project of a hub has its own", async () => {
    const dir = tmpDir();
    copyDemoHub(dir);
    const { app } = createHubApp(dir, {});
    const projects = (await ok(new Client("", {}, app).get("/api/hub"))).projects as { id: string }[];
    const [a, b] = projects.map((p) => new Client("", {}, app, { "X-DP-Project": p.id }));
    await ok(a!.post("/api/import/scan"));
    expect((await ok(a!.get(PAGE))).sections).not.toBeNull();
    expect((await ok(b!.get(PAGE))).sections).toBeNull();
  });
});

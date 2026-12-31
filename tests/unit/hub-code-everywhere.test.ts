/** A hub project whose code folder is outside it (Wave 17b, HUB-04): every reader and writer of code uses that folder, and says why without writing when the folder has disappeared. */

import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fakeBackend } from "../../src/assistant/fakeBackend.js";
import { acceptHubCode, createHubApp, HUB_FILE } from "../../src/server/hub.js";
import { createApp } from "../../src/server/app.js";
import type { BacktrackResult, Finding, FindingsResponse, KeyCodeResponse } from "../../src/shared/types.js";
import { git, initRepo, ownGitWorld, put } from "./commitFixture.js";
import { Client, demoDir, ok, tmpDir } from "./helpers.js";

ownGitWorld();
const cleanup: (() => unknown)[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const f of cleanup.splice(0).reverse()) await f();
});

const OUTSIDE = "sample_code/statements/only_outside.ts";
const FETCH = "sample_code/statements/fetch_batch.ts";
const BACKTRACK = "/api/backtrack?connector=mainframe-banking-system--statement-store&stage=1";
const EXPLAIN = { task: "explain", element: "batch-fetcher", lens: "engineer" };
const FOR_OTHERS = "The code folder of this project cannot be used. Someone who runs the hub can fix it in the project's settings.";
const NEW = { path: "sample_code/new.ts", content: "export const fresh = 1;\n" };

/** The demo project, with its sample code moved into a repository of its own outside it: whatever finds code found it there. */
function moved() {
  const project = demoDir();
  const repo = path.join(tmpDir(), "repo");
  fs.cpSync(path.join(project, "sample_code"), path.join(repo, "sample_code"), { recursive: true });
  fs.rmSync(path.join(project, "sample_code"), { recursive: true });
  put(repo, OUTSIDE, "export function zebraOutside() {}\n");
  initRepo(repo);
  git(repo, "add", "-A");
  git(repo, "commit", "-q", "-m", "outside code");
  git(repo, "tag", "v1");
  return { project, repo };
}
const bmo = () => ({ bmoBackend: fakeBackend({}) });
const away = (repo: string) => fs.renameSync(repo, `${repo}-away`);
const evidenceFile = (project: string) => path.join(project, "architecture", "import", "evidence.json");

function inHub() {
  const { project, repo } = moved();
  const dir = path.join(tmpDir(), "hub");
  const shop = path.join(dir, "shop");
  fs.cpSync(project, shop, { recursive: true });
  initRepo(shop);
  git(shop, "add", "-A");
  git(shop, "commit", "-q", "-m", "model");
  git(shop, "tag", "v1");
  fs.writeFileSync(path.join(dir, HUB_FILE), JSON.stringify({ version: 1, projects: [{ id: "shop", path: "shop", codeRoot: repo }] }));
  acceptHubCode(dir);
  const built = createHubApp(dir, { localAdmin: true, ...bmo() });
  cleanup.push(() => built.hub.close());
  const here = new Client("", {}, built.app).from("127.0.0.1").header("X-DP-Local", "1");
  const c = here.header("X-DP-Project", "shop");
  /** A look at the settings finds out how the code folder is now. */
  const notice = () => ok(here.get("/api/hub/projects/shop/settings"));
  return { c, project: shop, repo, notice };
}
/** The same project served alone, with `--code-root`. */
function alone() {
  const { project, repo } = moved();
  const app = createApp(project, { codeRoot: repo, ...bmo() });
  return { c: new Client("", {}, app), project, repo };
}

const findings = (c: Client): Promise<FindingsResponse> => ok(c.get("/api/findings"));
const draftOf = (c: Client, id: string) => c.header("X-DP-Model", `draft:${id}`);
async function planned(c: Client): Promise<string> {
  const { id } = await ok(c.post("/api/drafts", { title: "Plan" }));
  await ok(draftOf(c, id).post("/api/code/file", NEW));
  return id;
}
const isFetcher = (f: Finding) => "id" in f.target && f.target.id === "batch-fetcher";
/** An acknowledged finding about a code path and one about key code; their IDs. */
async function acknowledged(c: Client): Promise<string[]> {
  await ok(c.patch("/api/elements/batch-fetcher", { codePaths: [FETCH, "sample_code/nope.ts"], keyCode: [{ path: FETCH, name: "noSuchName" }] }));
  const mine = (await findings(c)).findings.filter((f) => isFetcher(f) && (f.rule === "code/path-missing" || f.rule === "key-code/name-missing"));
  expect(mine).toHaveLength(2);
  for (const f of mine) await ok(c.post("/api/findings/acknowledge", { finding: f.id, reason: "Known." }));
  return mine.map((f) => f.id);
}

describe("a code folder outside the project is the one that is read", () => {
  it("the tree, a file, the searches and a code diagram", async () => {
    const { c } = inHub();
    const listed = (await ok(c.get("/api/code/tree", { path: "sample_code/statements" }))).entries.map((e: { path: string }) => e.path);
    expect(listed).toContain(OUTSIDE);
    expect((await ok(c.get("/api/code/file", { path: OUTSIDE }))).content).toContain("zebraOutside");
    expect((await ok(c.get("/api/code/search", { q: "zebraOutside" }))).files.map((f: { path: string }) => f.path)).toEqual([OUTSIDE]);
    expect((await ok(c.get("/api/find", { q: "zebraOutside" }))).files.files[0]).toMatchObject({ path: OUTSIDE, line: 1 });
    await ok(c.patch("/api/elements/batch-fetcher", { codePaths: [OUTSIDE] }));
    const diagram = await ok(c.get("/api/diagrams/code-batch-fetcher"));
    expect(diagram.code.missing).toEqual([]);
    expect(diagram.nodes.map((n: { filePath: string }) => n.filePath)).toEqual([OUTSIDE]);
  });

  it("key code checks and the findings about code paths", async () => {
    const { c } = inHub();
    await ok(c.patch("/api/elements/batch-fetcher", { codePaths: [OUTSIDE, "sample_code/nope.ts"], keyCode: [{ path: OUTSIDE, name: "zebraOutside" }] }));
    const key: KeyCodeResponse = await ok(c.get("/api/code/key", { owner: "batch-fetcher" }));
    expect(key.entries.map((e) => [e.status, e.line])).toEqual([["ok", 1]]);
    const about = (await findings(c)).findings.filter((f) => isFetcher(f) && /^(code|key-code)\//.test(f.rule));
    expect(about.map((f) => [f.rule, f.evidence?.[0]?.path])).toEqual([["code/path-missing", "sample_code/nope.ts"]]);
  });

  it("the scan and its evidence", async () => {
    const { c, project, repo } = inHub();
    put(repo, "sample_code/zebra/package.json", '{"name": "zebra-service", "dependencies": {"stripe": "1.0.0"}}\n');
    await ok(c.post("/api/import/scan", {}));
    expect(fs.readFileSync(evidenceFile(project), "utf-8")).toContain("sample_code/zebra/package.json");
  });

  it("BMO's explain reads its code", async () => {
    const { c, repo } = inHub();
    put(repo, FETCH, "export function zebraFetch() {}\n");
    const preview = await ok(c.post("/api/bmo/preview", EXPLAIN));
    expect(preview.files.map((f: { path: string }) => f.path)).toContain(FETCH);
    expect(JSON.stringify(preview)).toContain("zebraFetch");
  });

  it("backtracking, on main and at a git version, asks the code folder's own repository", async () => {
    const { c, repo } = inHub();
    fs.appendFileSync(path.join(repo, FETCH), "export function zebraLater() {}\n");
    git(repo, "commit", "-q", "-am", "a later change");
    const fetchFile = async (x: Client) => {
      const r: BacktrackResult = await ok(x.get(BACKTRACK));
      expect(r.codeHistory).toBe(true);
      return r.steps[1]!.files.find((f) => f.path === FETCH)!;
    };
    const now = await fetchFile(c);
    expect(now.functions.map((f) => f.name)).toContain("zebraLater");
    expect(now.commits.map((x) => x.subject)).toEqual(["a later change", "outside code"]);
    const then = await fetchFile(c.header("X-DP-Model", "ref:v1"));
    expect(then.functions.map((f) => f.name)).not.toContain("zebraLater");
    expect(then.commits.map((x) => x.subject)).toEqual(["outside code"]);
  });

  it("the coding plan checks its progress in that folder and in its repository", async () => {
    const { c, repo } = inHub();
    const id = await planned(c);
    const status = async (against: string) => (await ok(c.get(`/api/drafts/${id}/plan`, { against }))).items.map((i: { status: string }) => i.status);
    expect(await status("disk")).toEqual(["open"]);
    put(repo, NEW.path, NEW.content);
    expect(await status("disk")).toEqual(["done"]);
    expect(await status("ref:v1")).toEqual(["open"]);
  });

  it("applying a draft writes there, undo takes the file away and redo writes it again", async () => {
    const { c, project, repo } = inHub();
    const file = path.join(repo, NEW.path);
    const id = await planned(c);
    await ok(c.post(`/api/drafts/${id}/apply`, {}));
    expect(fs.readFileSync(file, "utf-8")).toBe(NEW.content);
    await ok(c.post("/api/undo"));
    expect(fs.existsSync(file)).toBe(false);
    await ok(c.post("/api/redo"));
    expect(fs.readFileSync(file, "utf-8")).toBe(NEW.content);
    expect(fs.existsSync(path.join(project, NEW.path))).toBe(false);
  });
});

describe("a code folder that disappeared", () => {
  it.each([
    ["in a hub", inHub],
    ["for one project with --code-root", alone],
  ])("%s: undo and redo of an apply name each file they leave, and make no folder", async (_name, open) => {
    const { c, repo } = open();
    const id = await planned(c);
    await ok(c.post(`/api/drafts/${id}/apply`, {}));
    away(repo);
    for (const way of ["undo", "redo"]) {
      const r = await ok(c.post(`/api/${way}`));
      expect(r.applied.codeLeft, way).toEqual([{ path: NEW.path, reason: "The code folder is not there any more." }]);
      expect(fs.existsSync(repo), way).toBe(false);
    }
  });

  it("for one project with --code-root: applying is refused before anything is written", async () => {
    const { c, project, repo } = alone();
    const id = await planned(c);
    const model = fs.readFileSync(path.join(project, "architecture", "workspace.json"), "utf-8");
    away(repo);
    const r = await c.post(`/api/drafts/${id}/apply`, {});
    expect(r.status, r.text).toBe(409);
    expect(r.json().conflicts).toEqual([{ label: `File ${NEW.path}`, reason: "The code folder is not there any more." }]);
    expect(fs.existsSync(repo)).toBe(false);
    expect(fs.readFileSync(path.join(project, "architecture", "workspace.json"), "utf-8")).toBe(model);
  });

  it("an acknowledged finding about code is not stale, before dP has noticed and after", async () => {
    const { c, repo, notice } = inHub();
    const ids = await acknowledged(c);
    away(repo);
    expect((await findings(c)).stale).toEqual([]);
    await notice();
    const now = await findings(c);
    expect(now.stale).toEqual([]);
    expect(now.findings.filter((f) => ids.includes(f.id))).toEqual([]);
    expect(now.notChecked.find((n) => n.rules.includes("code/path-missing"))?.reason).toBe(FOR_OTHERS);
    expect(fs.existsSync(repo)).toBe(false);
  });

  it("once dP has noticed, reads and the preview of an apply say why, and the last scan stays", async () => {
    const { c, project, repo, notice } = inHub();
    await ok(c.post("/api/import/scan", {}));
    const scanned = fs.readFileSync(evidenceFile(project), "utf-8");
    const id = await planned(c);
    away(repo);
    await notice();
    for (const r of [await c.get("/api/code/tree", { path: "" }), await c.get("/api/code/file", { path: FETCH }), await c.get("/api/code/search", { q: "main" }), await c.post("/api/import/scan", {})])
      expect([r.status, r.json().detail]).toEqual([422, FOR_OTHERS]);
    expect((await ok(c.get("/api/find", { q: "zebraOutside" }))).files).toEqual({ files: [], cut: null, problem: `The code was not searched: ${FOR_OTHERS}` });
    expect((await ok(c.get(`/api/drafts/${id}/apply-preview`))).conflicts).toEqual([{ label: `File ${NEW.path}`, reason: FOR_OTHERS }]);
    expect((await ok(c.get("/api/code/key", { owner: "batch-fetcher" }))).entries.every((e: { status: string }) => e.status === "not-checked")).toBe(true);
    expect((await ok(c.get("/api/diagrams/code-batch-fetcher"))).code).toMatchObject({ hasRoot: false, off: FOR_OTHERS, missing: [] });
    const preview = await ok(c.post("/api/bmo/preview", EXPLAIN));
    expect(preview.files).toEqual([]);
    expect(preview.pack.leftOut).toContainEqual({ what: "code excerpts", reason: `not opened: ${FOR_OTHERS.slice(0, -1)}` });
    expect((await ok(c.get(BACKTRACK))).steps[1].files).toEqual([]);
    expect(fs.readFileSync(evidenceFile(project), "utf-8")).toBe(scanned);
    expect(fs.existsSync(repo)).toBe(false);
  });

  it.each([
    ["in a hub, before dP has noticed", inHub],
    ["for one project with --code-root", alone],
  ])("%s: a scan is refused and the last one stays", async (_name, open) => {
    const { c, project, repo } = open();
    await ok(c.post("/api/import/scan", {}));
    const scanned = fs.readFileSync(evidenceFile(project), "utf-8");
    away(repo);
    const r = await c.post("/api/import/scan", {});
    expect.soft(r.status).not.toBe(200);
    expect.soft(fs.readFileSync(evidenceFile(project), "utf-8") === scanned, "the last scan is unchanged").toBe(true);
    expect(fs.existsSync(repo)).toBe(false);
  });

  it("before dP has noticed, a search and a BMO preview say that the folder is not there", async () => {
    const { c, repo } = inHub();
    await ok(c.get("/api/code/search", { q: "zebraOutside" }));
    expect((await ok(c.get("/api/find", { q: "zebraOutside" }))).files.files.length).toBeGreaterThan(0);
    away(repo);
    const search = await c.get("/api/code/search", { q: "zebraOutside" });
    expect.soft(search.text).toMatch(/not there|does not exist|cannot be used/);
    // The words of its files are still in memory.
    expect.soft((await ok(c.get("/api/find", { q: "zebraOutside" }))).files).toMatchObject({ files: [], problem: expect.stringMatching(/not there|cannot be used/) });
    const preview = await c.post("/api/bmo/preview", EXPLAIN);
    expect.soft(preview.text).toMatch(/not opened:|not there any more|cannot be used/);
  });
});

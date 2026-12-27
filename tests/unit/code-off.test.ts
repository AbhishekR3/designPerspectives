/** Why a version has no code (Wave 17b, HUB-04): one reason in every place that would show, check or send code, whether the folder is gone or the version's code is in another repository, and what a draft can still do without a code folder. */

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fakeBackend } from "../../src/assistant/fakeBackend.js";
import { buildApp, createApp } from "../../src/server/app.js";
import type { CodingPlan, FindingsResponse, KeyCodeResponse } from "../../src/shared/types.js";
import { git, initRepo, ownGitWorld } from "./commitFixture.js";
import { Client, demoDir, ok, tmpDir } from "./helpers.js";

ownGitWorld();
afterEach(() => vi.restoreAllMocks());

const GONE = "The code folder is not there any more.";
const FETCH = "sample_code/statements/fetch_batch.ts";
const BACKTRACK = "/api/backtrack?connector=mainframe-banking-system--statement-store&stage=1";
const EXPLAIN = { task: "explain", element: "batch-fetcher", lens: "engineer" };
const NEW = { path: "sample_code/new.ts", content: "export const fresh = 1;\n" };

/** The demo project with its code in a folder beside it, which one server reads with --code-root; `model` and `code`: each in a repository, with that tag. */
function apart(o: { model?: string; code?: string } = {}) {
  const project = demoDir();
  const repo = path.join(tmpDir(), "repo");
  fs.cpSync(path.join(project, "sample_code"), path.join(repo, "sample_code"), { recursive: true });
  fs.rmSync(path.join(project, "sample_code"), { recursive: true });
  for (const [dir, tag] of [
    [project, o.model],
    [repo, o.code],
  ] as const) {
    if (tag === undefined) continue;
    initRepo(dir);
    git(dir, "add", "-A");
    git(dir, "commit", "-q", "-m", "first");
    git(dir, "tag", tag);
  }
  const c = new Client("", {}, createApp(project, { codeRoot: repo, bmoBackend: fakeBackend({}) }));
  return { project, repo, c };
}

/** What every place says of a version whose code cannot be read, for its reason `why`. `x`: the client of that version. */
async function saysEverywhere(x: Client, why: string): Promise<void> {
  for (const r of [await x.get("/api/code/tree", { path: "" }), await x.get("/api/code/file", { path: FETCH }), await x.get("/api/code/search", { q: "main" })])
    expect([r.status, r.json().detail]).toEqual([422, why]);
  const bare = why.slice(0, -1);
  const key: KeyCodeResponse = await ok(x.get("/api/code/key", { owner: "batch-fetcher" }));
  expect(key.entries.map((e) => e.text)).toEqual([`Not checked: ${bare}.`]);
  expect((await ok(x.get("/api/diagrams/code-batch-fetcher"))).code).toMatchObject({ hasRoot: false, off: why, missing: [], paths: [FETCH] });
  expect((await ok(x.post("/api/bmo/preview", EXPLAIN))).pack.leftOut).toContainEqual({ what: "code excerpts", reason: `not opened: ${bare}` });
  expect(await ok(x.get(BACKTRACK))).toMatchObject({ codeOff: why, codeHistory: false });
  const found: FindingsResponse = await ok(x.get("/api/findings"));
  expect(found.findings.filter((f) => /^(code|key-code)\//.test(f.rule))).toEqual([]);
  expect(found.notChecked.find((n) => n.rules.includes("code/path-missing"))?.reason).toBe(why);
}

const pinned = (c: Client) => ok(c.patch("/api/elements/batch-fetcher", { codePaths: [FETCH], keyCode: [{ path: FETCH, name: "main" }] }));

describe("a code folder that is gone", () => {
  it("is the reason everywhere, on main and in a draft, and no path in it is called missing", async () => {
    const { c, repo } = apart();
    await pinned(c);
    const { id } = await ok(c.post("/api/drafts", { title: "Plan" }));
    const draft = c.header("X-DP-Model", `draft:${id}`);
    await ok(draft.post("/api/code/file", NEW));
    expect((await ok(c.get(BACKTRACK))).codeOff).toBeUndefined();
    fs.renameSync(repo, `${repo}-away`);
    await saysEverywhere(c, GONE);
    expect(await ok(c.get("/api/state"))).toMatchObject({ codeRoot: null, codeOff: GONE });
    expect((await ok(draft.get("/api/diagrams/code-batch-fetcher"))).code).toMatchObject({ hasRoot: false, off: GONE });
    const plan: CodingPlan = await ok(c.get(`/api/drafts/${id}/plan`, { against: "disk" }));
    expect(plan.items.map((i) => [i.status, i.evidence])).toEqual([["unchecked", GONE.slice(0, -1)]]);
  });

  it("does not stop a draft from showing what it plans, which is in the draft; another file says why it cannot be shown", async () => {
    const { c, repo } = apart();
    const { id } = await ok(c.post("/api/drafts", { title: "Plan" }));
    const draft = c.header("X-DP-Model", `draft:${id}`);
    const file = async (at: string) => {
      const r = await draft.get("/api/code/file", { path: at });
      return r.status === 200 ? { status: 200, ...r.json() } : { status: r.status, detail: r.json().detail };
    };
    await ok(draft.post("/api/code/file", NEW));
    const { mtime } = await ok(draft.get("/api/code/file", { path: FETCH }));
    await ok(draft.put("/api/code/file", { path: FETCH, content: "changed\n", mtime }));
    fs.renameSync(repo, `${repo}-away`);
    expect(await file(NEW.path)).toMatchObject({ status: 200, content: NEW.content, planned: "added", readOnly: false, original: null });
    expect(await file(FETCH)).toMatchObject({ status: 200, content: "changed\n", planned: "changed", original: null });
    expect(await file("sample_code/other.ts")).toEqual({ status: 422, detail: GONE });
    expect(await file("../x")).toMatchObject({ status: 422 });
    // On main the same path is a file of the folder, which is gone.
    expect((await c.get("/api/code/file", { path: FETCH })).status).toBe(422);
    fs.renameSync(`${repo}-away`, repo);
    expect((await file(FETCH)).original).toMatchObject({ content: expect.any(String) });
  });

  it("does not stop a draft from dropping a planned edit, which touches only the draft", async () => {
    const { c, repo } = apart();
    const { id } = await ok(c.post("/api/drafts", { title: "Plan" }));
    const draft = c.header("X-DP-Model", `draft:${id}`);
    await ok(draft.post("/api/code/file", NEW));
    fs.renameSync(repo, `${repo}-away`);
    expect((await draft.post("/api/code/file", { ...NEW, path: "b.ts" })).status).toBe(422);
    expect((await draft.post("/api/code/revert", { path: "../x" })).status).toBe(422);
    await ok(draft.post("/api/code/revert", { path: NEW.path }));
    expect((await ok(c.get(`/api/drafts/${id}/apply-preview`))).code).toEqual([]);
    expect(fs.existsSync(repo)).toBe(false);
  });

  it("dp scan and dp check with a --code-root that is not there say so: the last scan stays, and no path is called missing", () => {
    const { project, repo } = apart();
    const cli = (...args: string[]) => spawnSync(process.execPath, ["--import", "tsx", "src/cli.ts", ...args], { encoding: "utf-8", env: process.env });
    expect(cli("scan", project, "--code-root", repo).status).toBe(0);
    const evidence = path.join(project, "architecture", "import", "evidence.json");
    const scanned = fs.readFileSync(evidence, "utf-8");
    fs.renameSync(repo, `${repo}-away`);
    const scan = cli("scan", project, "--code-root", repo);
    expect([scan.status, scan.stdout, scan.stderr]).toEqual([1, "", `No code: There is no folder ${repo}.\n`]);
    expect(fs.readFileSync(evidence, "utf-8")).toBe(scanned);
    const check = cli("check", project, "--code-root", repo);
    expect([check.status, check.stderr]).toEqual([0, `No code: There is no folder ${repo}.\n`]);
    expect(check.stdout).toContain(`! No code: ${GONE}`);
    expect(check.stdout).not.toContain("sample_code/");
    expect(cli("check", project, "--code-root", repo, "--strict").status).toBe(1);
  }, 60_000);
});

describe("a git version whose code cannot be shown", () => {
  it("because the code is in another repository that does not have the version", async () => {
    const { c } = apart({ model: "v1", code: "other" });
    await pinned(c);
    const v = c.header("X-DP-Model", "ref:v1");
    const why = 'The repository of the code folder has no "v1", so this version has no code to show.';
    expect((await ok(v.get("/api/diagrams/code-batch-fetcher"))).code).toMatchObject({ hasRoot: false, off: why, missing: [] });
    expect((await v.get("/api/code/search", { q: "main" })).json().detail).toBe(why);
    expect(await ok(v.get(BACKTRACK))).toMatchObject({ codeOff: why, codeHistory: false });
  });

  it("because the code folder is in no repository", async () => {
    const { c } = apart({ model: "v1" });
    const v = c.header("X-DP-Model", "ref:v1");
    expect((await ok(v.get("/api/diagrams/code-batch-fetcher"))).code.off).toBe("The code folder is not in a git repository, so this version has no code to show.");
  });
});

it("a static export gives no reason and lists the paths as before", async () => {
  const c = new Client("", {}, buildApp(demoDir(), { readOnly: true, noCode: true }).app);
  const { code } = await ok(c.get("/api/diagrams/code-batch-fetcher"));
  expect(code).toEqual({ ownerName: code.ownerName, paths: code.paths, missing: code.paths, hasRoot: false, truncated: false });
  expect(code.paths.length).toBeGreaterThan(0);
});

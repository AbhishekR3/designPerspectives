/** GET /api/code/search (Wave 5a): query, scope and limit checks (422, 404), the result shape, a Viewer with sign-in, read-only, a hub project, a draft and a git ref, and the gate's problem in words. */

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { createHubApp } from "../../src/server/hub.js";
import { initProject } from "../../src/core/project.js";
import { atomicWrite } from "../../src/core/util.js";
import { dumpWorkspace, readWorkspace } from "../../src/core/workspace.js";
import { CODE_SEARCH_LIMIT_MAX, CODE_SEARCH_QUERY_MAX, type CodeSearchResult } from "../../src/shared/types.js";
import { Client, client, demoDir, ok, tmpDir } from "./helpers.js";

const hasGit = (() => {
  try {
    execFileSync("git", ["--version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();
const git = (dir: string, ...args: string[]) =>
  execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false", ...args], { cwd: dir, encoding: "utf-8", stdio: ["ignore", "pipe", "pipe"] }).trim();

const search = (c: Client, q: Record<string, string>) => c.get("/api/code/search", q);
const paths = (r: CodeSearchResult) => r.files.map((f) => f.path);

/** The demo with `def zebra_marker` in a file, and the API Application's code paths set to that file. */
function project(): string {
  const dir = demoDir();
  fs.writeFileSync(path.join(dir, "sample_code/api/zebra.py"), "def zebra_marker():\n    return 1\n");
  const file = path.join(dir, "architecture", "workspace.json");
  const ws = readWorkspace(file);
  const els = ws.model.softwareSystems.flatMap((s) => s.containers ?? []);
  const api = els.find((c) => c.id === "api-application")!;
  api.properties = { ...(api.properties ?? {}), "dp.code.paths": JSON.stringify(["sample_code/api/zebra.py"]) };
  atomicWrite(file, dumpWorkspace(ws));
  return dir;
}

describe("the checks", () => {
  it("an empty or too long query is 422, a bad limit is 422, an unknown scope is 404", async () => {
    const c = client(project());
    for (const q of ["", "   "]) expect((await search(c, { q })).status, q).toBe(422);
    expect((await c.get("/api/code/search")).status).toBe(422);
    const long = await search(c, { q: "a".repeat(CODE_SEARCH_QUERY_MAX + 1) });
    expect([long.status, long.json().detail]).toEqual([422, `A code search can be at most ${CODE_SEARCH_QUERY_MAX} characters.`]);
    for (const limit of ["0", "-1", "1.5", "abc", String(CODE_SEARCH_LIMIT_MAX + 1), "1e2"]) {
      const r = await search(c, { q: "zebra", limit });
      expect([limit, r.status, r.json().detail]).toEqual([limit, 422, `"limit" must be a whole number from 1 to ${CODE_SEARCH_LIMIT_MAX}.`]);
    }
    expect((await search(c, { q: "zebra", limit: String(CODE_SEARCH_LIMIT_MAX) })).status).toBe(200);
    const scope = await search(c, { q: "zebra", scope: "no-such-element" });
    expect([scope.status, scope.json().detail]).toEqual([404, "No element no-such-element"]);
  });

  it("answers the search result, byte for byte the same twice, and the limit cuts the files", async () => {
    const c = client(project());
    const a = await search(c, { q: "zebraMarker" });
    expect(a.status).toBe(200);
    const r = a.json() as CodeSearchResult;
    expect(r).toMatchObject({ query: "zebraMarker", scope: null, more: false, cut: null });
    expect(paths(r)).toEqual(["sample_code/api/zebra.py"]);
    expect(r.files[0]).toMatchObject({ match: "style", matched: "zebra_marker", hits: 1 });
    expect((await search(c, { q: "zebraMarker" })).text).toBe(a.text);
    const two = await ok(search(c, { q: "def", limit: "1" }));
    expect(two.files).toHaveLength(1);
    expect(two.more).toBe(true);
  });
});

describe("definitions", () => {
  it("a marked line stays masked, through BMO's gate", async () => {
    const dir = project();
    const token = "ghp_abcdefghijklmnopqrstuvwxyz0123456789";
    fs.writeFileSync(path.join(dir, "sample_code/api/vault.ts"), `export function openVault(token = "${token}") {}\n`);
    const r = (await ok(search(client(dir), { q: "openVault" }))) as CodeSearchResult;
    expect(r.files[0]).toMatchObject({ path: "sample_code/api/vault.ts", def: true, lines: [{ line: 1, def: true }] });
    expect(r.files[0]!.lines[0]!.text).not.toContain(token);
  });
});

describe("the scope", () => {
  it("an element's code paths bound the search; an element with none is refused with the reason, not searched as the whole folder", async () => {
    const c = client(project());
    const inScope = await ok(search(c, { q: "def", scope: "api-application" }));
    expect(inScope.scope).toBe("api-application");
    expect(paths(inScope)).toEqual(["sample_code/api/zebra.py"]);
    const state = await ok(c.get("/api/state"));
    const bare = state.elements.find((e: { id: string; codePaths?: string[] }) => e.id !== "api-application" && !(e.codePaths ?? []).length);
    expect(bare).toBeTruthy();
    // Nothing would be searched, and "no file holds it" would mislead: the refusal says why.
    const none = await search(c, { q: "def", scope: bare.id });
    expect([none.status, none.json().detail]).toEqual([422, `"${bare.name}" has no code paths, so it has no code to search: map its code first.`]);
  });
});

describe("who and where", () => {
  it("a Viewer with sign-in can search, and so can anyone on a read-only server", async () => {
    const dir = project();
    const viewer = await client(dir, { users: true }).as("viewer");
    expect(paths(await ok(search(viewer, { q: "zebraMarker" })))).toEqual(["sample_code/api/zebra.py"]);
    const ro = client(project(), { readOnly: true });
    expect(paths(await ok(search(ro, { q: "zebraMarker" })))).toEqual(["sample_code/api/zebra.py"]);
  });

  it("a project of a hub answers it, with the project's code folder", async () => {
    const dir = tmpDir();
    fs.writeFileSync(path.join(dir, "hub.json"), JSON.stringify({ version: 1, name: "Hub", projects: [{ id: "alpha", path: "alpha" }] }));
    initProject(path.join(dir, "alpha"), { name: "alpha" });
    fs.mkdirSync(path.join(dir, "alpha", "src"));
    fs.writeFileSync(path.join(dir, "alpha", "src", "thing.ts"), "export function zebraMarker() {}\n");
    const { app } = createHubApp(dir, {});
    const c = new Client("", {}, app, { "X-DP-Project": "alpha" });
    expect(paths(await ok(search(c, { q: "zebraMarker" })))).toEqual(["src/thing.ts"]);
  });

  it("a draft searches the draft's planned code too, and a planned deletion is gone", async () => {
    const c = client(project());
    const { id } = await ok(c.post("/api/drafts", { title: "S" }));
    const d = c.at(`draft:${id}`);
    await ok(d.post("/api/code/file", { path: "sample_code/api/planned.py", content: "def planned_zebra_marker():\n    pass\n" }));
    expect(paths(await ok(search(d, { q: "zebra_marker" }))).sort()).toEqual(["sample_code/api/planned.py", "sample_code/api/zebra.py"]);
    await ok(d.delete("/api/code/file?path=sample_code/api/zebra.py"));
    expect(paths(await ok(search(d, { q: "zebra_marker" })))).toEqual(["sample_code/api/planned.py"]);
    // Main is as it was.
    expect(paths(await ok(search(c, { q: "zebra_marker" })))).toEqual(["sample_code/api/zebra.py"]);
  });

  it.skipIf(!hasGit)("a git ref searches the commit's files, not the folder as it is now", async () => {
    const dir = project();
    git(dir, "init", "-q", "-b", "main");
    git(dir, "add", "-A");
    git(dir, "commit", "-q", "-m", "first");
    const sha = git(dir, "rev-parse", "HEAD");
    fs.writeFileSync(path.join(dir, "sample_code/api/zebra.py"), "def other():\n    pass\n");
    const c = client(dir);
    expect(paths(await ok(search(c.at(`ref:${sha}`), { q: "zebra_marker" })))).toEqual(["sample_code/api/zebra.py"]);
    expect(paths(await ok(search(c, { q: "zebra_marker" })))).toEqual([]);
  });
});

describe("the gate", () => {
  it("a broken import intake is a 422 that says why, and the search finds nothing of a closed file", async () => {
    const dir = project();
    fs.writeFileSync(path.join(dir, "sample_code/api/.env"), "ZEBRA_MARKER=1\n");
    expect(paths(await ok(search(client(dir), { q: "zebraMarker" })))).toEqual(["sample_code/api/zebra.py"]);
    fs.mkdirSync(path.join(dir, "architecture/import"), { recursive: true });
    fs.writeFileSync(path.join(dir, "architecture/import/intake.json"), "{ not json");
    const r = await search(client(dir), { q: "zebraMarker" });
    expect(r.status).toBe(422);
    expect(r.json().detail).toMatch(/^The code cannot be searched: the import intake or ignore list has problems/);
  });
});

/** A hub project with a history of its own over its whole life (Wave 17b, DRF-07, HUB-05): History before the first commit, commits from dp and `dp commit`, and a removal with files that says which state of it was shown. */

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { initProject } from "../../src/core/project.js";
import { createHubApp, HUB_FILE, readHubFile } from "../../src/server/hub.js";
import type { CommitState, HistoryList, ProjectRemovalPreview } from "../../src/shared/types.js";
import { filesIn, git, head, ownGitWorld, put } from "./commitFixture.js";
import { Client, ok, tmpDir } from "./helpers.js";

ownGitWorld();
const cleanup: (() => unknown)[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const f of cleanup.splice(0).reverse()) await f();
});

function serve() {
  const dir = path.join(tmpDir(), "hub");
  initProject(path.join(dir, "shop"), { name: "Shop" });
  fs.writeFileSync(path.join(dir, HUB_FILE), JSON.stringify({ version: 1, name: "Team", catalog: null, projects: [{ id: "shop", path: "shop" }] }));
  const built = createHubApp(dir, { localAdmin: true });
  cleanup.push(() => built.hub.close());
  vi.spyOn(console, "error").mockImplementation(() => {});
  const c = new Client("", {}, built.app).from("127.0.0.1").header("X-DP-Local", "1");
  return { dir, c };
}

/** A new project "mine" with its own history. `kept`: in a folder that holds a file of somebody's own, so a removal leaves the folder. */
async function mine(c: Client, dir: string, kept: boolean): Promise<string> {
  const folder = path.join(dir, "mine");
  if (kept) put(folder, "notes.txt", "mine\n");
  await ok(c.post("/api/hub/projects", { id: "mine", path: "mine", ownHistory: true }));
  return folder;
}
const inMine = (c: Client) => c.header("X-DP-Project", "mine");
const history = async (c: Client): Promise<HistoryList> => ok(c.get("/api/history", { project: "mine" }));
async function commitFromDp(c: Client, system: string, title: string) {
  await ok(inMine(c).post("/api/elements", { kind: "softwareSystem", name: system }));
  const state: CommitState = await ok(inMine(c).get("/api/commit"));
  return ok(inMine(c).post("/api/commit", { of: state.of, title, why: "" }));
}
const preview = async (c: Client): Promise<ProjectRemovalPreview> => ok(c.get("/api/hub/projects/mine/removal"));
const remove = (c: Client, body: Record<string, unknown>) => c.req("DELETE", "/api/hub/projects/mine", { deleteFiles: true, ...body });
const listed = (dir: string) => readHubFile(dir).projects.map((p) => p.id);
/** What stands for a history that holds something. */
const STATE = expect.stringMatching(/^[0-9a-f]{64}$/);

describe("a hub project with its own history", () => {
  it("has a History with no commit, then holds the commits made from dp and by dp commit", async () => {
    const { dir, c } = serve();
    const folder = await mine(c, dir, false);
    const before = await history(c);
    expect(before.commits).toEqual([]);
    expect(before.projects).toEqual([expect.objectContaining({ project: "mine", git: true, noCommitYet: true, mayCommit: true })]);

    await commitFromDp(c, "Payments", "Payments");
    expect((await history(c)).projects).toEqual([expect.objectContaining({ project: "mine", noCommitYet: false })]);
    expect((await history(c)).commits).toHaveLength(1);
    expect(filesIn(folder).every((f) => f.startsWith("architecture/") || f === ".gitignore")).toBe(true);

    await ok(inMine(c).post("/api/elements", { kind: "softwareSystem", name: "Orders" }));
    const cli = spawnSync(process.execPath, ["--import", "tsx", "src/cli.ts", "commit", folder, "-m", "Orders"], { encoding: "utf-8", env: process.env });
    expect(cli.status, cli.stderr).toBe(0);
    expect((await history(c)).commits).toHaveLength(2);
    expect((await preview(c)).history).toEqual({ commits: 2, notPushed: 2, goes: true, state: STATE });
  }, 30_000);

  it("is removed with its files only with the state of it the person saw", async () => {
    const { dir, c } = serve();
    const folder = await mine(c, dir, true);
    await commitFromDp(c, "Payments", "one");
    const seen = await preview(c);
    expect(seen).toMatchObject({ whole: false, paths: ["mine/architecture", "mine/.dp", "mine/.git"], history: { commits: 1, goes: true, state: STATE } });

    for (const [body, status] of [
      [{ paths: seen.paths }, 422],
      [{ paths: seen.paths, historyState: null }, 409],
      [{ paths: seen.paths, historyState: "0".repeat(64) }, 409],
      [{ paths: seen.paths, historyState: 7 }, 422],
    ] as const) {
      const r = await remove(c, body);
      expect(r.status, `${JSON.stringify(body)} ${r.text}`).toBe(status);
      expect(fs.existsSync(path.join(folder, ".git"))).toBe(true);
      expect(fs.existsSync(path.join(folder, "architecture"))).toBe(true);
      expect(listed(dir)).toContain("mine");
    }
    // A commit since the list was shown.
    await commitFromDp(c, "Orders", "two");
    expect((await remove(c, { paths: seen.paths, historyState: seen.history?.state })).status).toBe(409);

    await ok(remove(c, { paths: seen.paths, historyState: (await preview(c)).history?.state }));
    expect(fs.readdirSync(folder).sort()).toEqual([".gitignore", "notes.txt"]);
    expect(listed(dir)).toEqual(["shop"]);
  });

  it("goes whole with a folder that dp made, after the same question", async () => {
    const { dir, c } = serve();
    const folder = await mine(c, dir, false);
    await commitFromDp(c, "Payments", "one");
    const seen = await preview(c);
    expect(seen).toMatchObject({ whole: true, paths: ["mine"], history: { commits: 1, goes: true, state: STATE } });
    expect((await remove(c, { paths: seen.paths })).status).toBe(422);
    expect(fs.existsSync(folder)).toBe(true);
    await ok(remove(c, { paths: seen.paths, historyState: seen.history?.state }));
    expect(fs.existsSync(folder)).toBe(false);
  });

  it("stays when a commit made with git holds another file, and its state is not asked for", async () => {
    const { dir, c } = serve();
    const folder = await mine(c, dir, true);
    await commitFromDp(c, "Payments", "one");
    git(folder, "add", "notes.txt");
    git(folder, "commit", "-q", "-m", "my notes");
    const seen = await preview(c);
    expect(seen.paths).toEqual(["mine/architecture", "mine/.dp"]);
    expect(seen.history).toMatchObject({ commits: 2, goes: false, why: expect.stringContaining("other files than the project's model"), state: STATE });
    const newest = head(folder);
    await ok(remove(c, { paths: seen.paths }));
    expect(head(folder)).toBe(newest);
    expect(git(folder, "show", "HEAD:notes.txt")).toBe("mine\n");
  });

  it("is left alone by a removal that keeps the files", async () => {
    const { dir, c } = serve();
    const folder = await mine(c, dir, false);
    await commitFromDp(c, "Payments", "one");
    const newest = head(folder);
    await ok(c.req("DELETE", "/api/hub/projects/mine", {}));
    expect(head(folder)).toBe(newest);
    expect(listed(dir)).toEqual(["shop"]);
  });
});

describe("a project without its own history or a code folder", () => {
  it("gets no new field in hub.json, and a removal says it has no history", async () => {
    const { dir, c } = serve();
    await ok(c.post("/api/hub/projects", { id: "mine", ownHistory: false, codeRoot: null }));
    const entries = JSON.parse(fs.readFileSync(path.join(dir, HUB_FILE), "utf-8")).projects;
    expect(entries).toEqual([
      { id: "shop", path: "shop" },
      { id: "mine", path: "mine", madeByDp: true },
    ]);
    expect(fs.existsSync(path.join(dir, "mine", ".git"))).toBe(false);
    expect(fs.existsSync(path.join(dir, "mine", ".gitignore"))).toBe(false);
    expect((await preview(c)).history).toBeNull();
    await ok(remove(c, { paths: (await preview(c)).paths }));
  });
});

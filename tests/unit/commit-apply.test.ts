/** The commit after an apply (Wave 17a), through the API: exactly what the apply wrote, a refusal that leaves the apply standing, and what undo and redo say of commits. */

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { gitJob } from "../../src/core/gitWriteRun.js";
import { gitPlace, isRefused } from "../../src/core/gitPlace.js";
import { initProject } from "../../src/core/project.js";
import type { CommitState } from "../../src/shared/types.js";
import { filesIn, git, head, hook, message, ownGitWorld, put, shopRepo } from "./commitFixture.js";
import { Client, client, ok, tmpDir } from "./helpers.js";

ownGitWorld();

const local = (dir: string, opts: { users?: true } = {}): Client => client(dir, { localAdmin: true, ...opts }).from("127.0.0.1");
const stateOf = async (c: Client): Promise<CommitState> => await ok(c.get("/api/commit"));
/** What is not committed, without the files of drafts and the model (those are the apply's). */
const othersOf = async (c: Client) => (await listOf(c)).filter((f) => !f.includes(" drafts/") && !f.endsWith(" workspace.json"));
const listOf = async (c: Client): Promise<string[]> => ((await stateOf(c)).files?.list ?? []).map((f) => `${f.change} ${f.path}`);
const element = (c: Client, name: string) => ok(c.post("/api/elements", { kind: "softwareSystem", name }));
const names = async (c: Client): Promise<string[]> => (await ok(c.get("/api/state"))).elements.map((e: { name: string }) => e.name);
const onApply = (c: Client, on = true) => ok(c.put("/api/commit/on-apply", { on }));
/** A draft with one new system. */
async function draft(c: Client, name = "Payments", title = `Add ${name}`): Promise<string> {
  const { id } = await ok(c.post("/api/drafts", { title }));
  await element(c.at(`draft:${id}`), name);
  return id;
}
const apply = (c: Client, id: string, body: object = {}) => ok(c.post(`/api/drafts/${id}/apply`, body));
/** Commit what is shown now, by hand. */
const byHand = async (c: Client) => ok(c.post("/api/commit", { of: (await stateOf(c)).of ?? "none", title: "By hand", why: "" }));
const commitAll = (dir: string) => {
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", "by git");
};
/** A repository whose .gitignore keeps `.dp/` out, so that `git add -A` does not take dp's own files. */
function repo(): string {
  const dir = shopRepo();
  put(dir, ".gitignore", ".dp/\n");
  commitAll(dir);
  return dir;
}

describe("exactly the files of the apply", () => {
  it("leaves every other uncommitted file of main alone", async () => {
    const dir = repo();
    const c = local(dir);
    await onApply(c);
    const id = await draft(c);
    await element(c, "Stock");
    await ok(c.post("/api/comments", { kind: "comment", target: { type: "element", id: "stock" }, text: "Later" }));
    await ok(c.post("/api/decisions", { title: "Keep me out" }));
    put(dir, "architecture/note.txt", "mine\n");
    const before = await othersOf(c);
    expect(before).toHaveLength(3);
    const r = await apply(c, id);
    expect(r.commit).toMatchObject({ ok: true, commit: { files: 1, besideTotal: 0 } });
    expect(filesIn(dir)).toEqual(["architecture/workspace.json"]);
    expect(await othersOf(c)).toEqual(before);
    expect(message(dir)).not.toContain("Keep me out");
  });

  it("commits a decision under the number the apply gave it, and not the one main has that is not committed", async () => {
    const dir = repo();
    const c = local(dir);
    await onApply(c);
    const { id } = await ok(c.post("/api/drafts", { title: "Plan" }));
    await ok(c.at(`draft:${id}`).post("/api/decisions", { title: "Use a queue" }));
    // Main gets a decision with the same number, as a pull would bring it, and it is not committed.
    const [file] = fs.readdirSync(path.join(dir, "architecture/drafts", id, "decisions"));
    const text = fs.readFileSync(path.join(dir, "architecture/drafts", id, "decisions", file!), "utf-8");
    put(dir, "architecture/decisions/0001-use-a-table.md", text.replaceAll("Use a queue", "Use a table"));
    const r = await apply(c, id);
    expect(r.renumbered).toHaveLength(1);
    expect(r.commit).toMatchObject({ ok: true, commit: { besideTotal: 0 } });
    expect(filesIn(dir).filter((f) => f.includes("/decisions/"))).toEqual(["architecture/decisions/0002-use-a-queue.md"]);
    expect(await othersOf(c)).toEqual(["added decisions/0001-use-a-table.md"]);
    expect(message(dir)).toMatch(/\+ decision .*Use a queue/);
    expect(message(dir)).not.toContain("Use a table");
  });

  it("takes a stored file that main's own uncommitted edit names, since the committed model names it", async () => {
    const dir = repo();
    const c = local(dir);
    await onApply(c);
    await element(c, "Stock");
    commitAll(dir);
    const id = await draft(c);
    const file = await ok(c.upload("runbook\n", "runbook.txt"));
    await ok(c.post("/api/elements/stock/attachments", { add: [{ hash: file.hash, name: "runbook.txt" }] }));
    expect((await apply(c, id)).commit).toMatchObject({ ok: true });
    expect(filesIn(dir)).toEqual([`architecture/attachments/${file.hash}.txt`, "architecture/workspace.json"]);
    const committed = git(dir, "show", "HEAD:architecture/workspace.json");
    for (const m of committed.matchAll(/[0-9a-f]{64}/g)) expect(git(dir, "ls-tree", "HEAD", `architecture/attachments/${m[0]}.txt`)).not.toBe("");
  });

  it("commits the removal of a comment thread that the apply deleted", async () => {
    const dir = repo();
    const c = local(dir);
    await onApply(c);
    await element(c, "Old");
    await ok(c.post("/api/comments", { kind: "comment", target: { type: "element", id: "old" }, text: "Why?" }));
    commitAll(dir);
    const [thread] = (await ok(c.get("/api/comments"))).threads;
    const { id } = await ok(c.post("/api/drafts", { title: "Drop" }));
    await ok(c.at(`draft:${id}`).delete("/api/elements/old"));
    const r = await apply(c, id, { deleteThreads: [thread.id] });
    expect(r.threadsDeleted).toEqual([thread.id]);
    expect(r.commit).toMatchObject({ ok: true, commit: { besideTotal: 0 } });
    expect(filesIn(dir)).toEqual([`architecture/comments/${thread.id}.json`, "architecture/workspace.json"]);
    expect(await listOf(c)).toEqual([]);
    expect(message(dir)).toContain("1 comment");
  });

  it("a draft that git never knew leaves nothing of itself; one that git had is removed in the commit", async () => {
    const dir = repo();
    const c = local(dir);
    await onApply(c);
    const fresh = await draft(c, "One");
    expect((await apply(c, fresh)).commit).toMatchObject({ ok: true, commit: { files: 1 } });
    expect(filesIn(dir)).toEqual(["architecture/workspace.json"]);
    expect(git(dir, "log", "--all", "--format=%H", "--", "architecture/drafts").trim()).toBe("");

    const known = await draft(c, "Two");
    commitAll(dir);
    const other = await draft(c, "Three");
    expect((await apply(c, known)).commit).toMatchObject({ ok: true, commit: { besideTotal: 0 } });
    const files = filesIn(dir);
    expect(files).toContain(`architecture/drafts/${known}/draft.json`);
    expect(files.filter((f) => f.includes(`/drafts/${other}/`))).toEqual([]);
    expect(git(dir, "ls-tree", "-r", "--name-only", "HEAD", `architecture/drafts/${known}`)).toBe("");
  });
});

describe("who applies", () => {
  it("a person without commit still causes the commit, and it names them", async () => {
    const dir = repo();
    const c = local(dir, { users: true });
    const architect = await c.as("architect");
    await onApply(architect);
    const roles = (await ok(architect.get("/api/roles"))).roles as { id: string; permissions: string[] }[];
    await ok(architect.put("/api/roles", { roles: roles.map((x) => (x.id === "engineer" ? { ...x, permissions: [...x.permissions, "draft.apply", "draft.edit.any", "edit"] } : x)) }));
    const engineer = await c.as("engineer");
    expect((await stateOf(engineer)).can).toBe(false);
    const id = await draft(architect);
    const r = await apply(engineer, id);
    expect(r.commit).toMatchObject({ ok: true, commit: { sha: head(dir) } });
    expect(git(dir, "log", "-1", "--format=%(trailers:only)").trim()).toBe(`Draft: ${id}\nApplied-by: engineer`);
  });

  it("from another computer, a hook accepted for this one only does not start, and the apply stands", async () => {
    const dir = repo();
    const c = local(dir);
    await onApply(c);
    const ran = path.join(tmpDir(), "ran");
    hook(dir, "pre-commit", `touch '${ran}'`);
    const hash = (await stateOf(c)).programs!.hash;
    await ok(c.header("X-DP-Local", "1").post("/api/commit/programs", { hash }));
    const away = c.from("192.168.1.5");
    const r = await apply(away, await draft(c));
    expect(r.commit).toMatchObject({ ok: false, code: "programs" });
    expect(fs.existsSync(ran)).toBe(false);
    expect(await names(c)).toContain("Payments");
  });
});

describe("a commit that is refused after an apply", () => {
  const cases: [string, string, (dir: string) => void][] = [
    ["a merge that goes on", "in-progress", (d) => put(d, ".git/MERGE_HEAD", head(d))],
    ["no branch", "detached", (d) => git(d, "checkout", "-q", "--detach")],
    ["another git command", "locked", (d) => put(d, ".git/index.lock", "")],
    ["programs nobody accepted", "programs", (d) => void hook(d, "pre-commit", "exit 0")],
    ["a model folder that git ignores", "ignored", (d) => (put(d, ".gitignore", ".dp/\narchitecture/\n"), git(d, "rm", "-rq", "--cached", "architecture"), void git(d, "commit", "-qam", "x"))],
    ["a repository set to have no files", "outside", (d) => void git(d, "config", "core.bare", "true")],
  ];
  it.each(cases)("%s: 200, the apply stands, git is as it was", async (_what, code, prepare) => {
    const dir = repo();
    const c = local(dir);
    await onApply(c);
    const id = await draft(c);
    prepare(dir);
    const [at, index] = [head(dir), fs.readFileSync(path.join(dir, ".git/index"))];
    const res = await c.post(`/api/drafts/${id}/apply`, {});
    expect(res.status).toBe(200);
    expect(res.json()).toMatchObject({ ok: true, commit: { ok: false, code, reason: expect.any(String) } });
    expect(res.text).not.toContain(path.dirname(fs.realpathSync(dir)));
    expect(await names(c)).toContain("Payments");
    expect(head(dir)).toBe(at);
    expect(fs.readFileSync(path.join(dir, ".git/index")).equals(index)).toBe(true);
  });

  it("dp already running git there: busy, and the apply stands", async () => {
    const dir = repo();
    const c = local(dir);
    await onApply(c);
    const id = await draft(c);
    const place = gitPlace(dir);
    if (isRefused(place)) expect.fail(place.reason);
    let end = (): void => {};
    const job = gitJob(place.common, () => new Promise<void>((resolve) => (end = resolve)));
    try {
      expect((await apply(c, id)).commit).toMatchObject({ ok: false, code: "busy" });
    } finally {
      end();
      await job;
    }
    expect(await names(c)).toContain("Payments");
  });

  it("the setting file damaged: no commit at all, and the apply stands", async () => {
    const dir = repo();
    const c = local(dir);
    await onApply(c);
    const id = await draft(c);
    put(dir, ".dp/commit.json", "{ half");
    const at = head(dir);
    expect(await apply(c, id)).not.toHaveProperty("commit");
    expect(head(dir)).toBe(at);
  });
});

describe("the setting, undo and redo", () => {
  it("switched off again, an apply makes no commit", async () => {
    const dir = repo();
    const c = local(dir);
    await onApply(c);
    await apply(c, await draft(c, "One"));
    await onApply(c, false);
    const at = head(dir);
    const id = await draft(c, "Two");
    expect(await ok(c.get(`/api/drafts/${id}/apply-preview`))).not.toHaveProperty("commit");
    expect(await apply(c, id)).not.toHaveProperty("commit");
    expect(head(dir)).toBe(at);
    expect((await ok(c.post("/api/undo"))).applied).not.toHaveProperty("commit");
    expect((await ok(c.post("/api/undo"))).applied).toMatchObject({ commit: at.slice(0, 7) });
  });

  it("two applies, then one commit by hand: undo and redo of both name it", async () => {
    const dir = repo();
    const c = local(dir);
    await apply(c, await draft(c, "One"));
    await apply(c, await draft(c, "Two"));
    await byHand(c);
    const short = head(dir).slice(0, 7);
    for (const step of ["undo", "undo", "redo", "redo"]) expect((await ok(c.post(`/api/${step}`))).applied, step).toMatchObject({ commit: short });
  });

  it("an apply that was undone before the commit is not said to be in it", async () => {
    const dir = repo();
    const c = local(dir);
    await apply(c, await draft(c, "One"));
    await apply(c, await draft(c, "Two"));
    await ok(c.post("/api/undo"));
    await byHand(c);
    expect((await ok(c.post("/api/redo"))).applied).not.toHaveProperty("commit");
  });

  it("a commit that holds no file of the apply does not mark it", async () => {
    const dir = repo();
    const c = local(dir);
    await apply(c, await draft(c));
    commitAll(dir); // by git itself
    put(dir, "architecture/note.txt", "x\n");
    await byHand(c);
    expect((await ok(c.post("/api/undo"))).applied).not.toHaveProperty("commit");
  });

  it("an apply without a repository says so, and so does its preview", async () => {
    const dir = path.join(tmpDir(), "plain");
    initProject(dir);
    const c = local(dir);
    await onApply(c);
    const id = await draft(c);
    expect((await ok(c.get(`/api/drafts/${id}/apply-preview`))).commit).toEqual({ branch: null, refused: expect.stringContaining("git init") });
    expect((await apply(c, id)).commit).toMatchObject({ ok: false, code: "no-repository" });
  });
});

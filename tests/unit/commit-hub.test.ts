/** Committing in a hub on disk with sign-in (Wave 17a): two projects in one repository or in two of their own, and a person who may commit in one of them only. */

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { setRole, usersPath } from "../../src/core/users.js";
import { createHubApp, initHub } from "../../src/server/hub.js";
import type { CommitState, HistoryList } from "../../src/shared/types.js";
import { filesIn, git, head, hook, initRepo, ownGitWorld, put } from "./commitFixture.js";
import { Client, ok, tmpDir, writeTestUsers } from "./helpers.js";

ownGitWorld();

const HERE = "127.0.0.1";
const appOf = (hub: string): Client => new Client("", {}, createHubApp(hub, { localAdmin: true }).app).from(HERE);
const stateOf = async (c: Client): Promise<CommitState> => await ok(c.get("/api/commit"));
const commit = async (c: Client, over: object = {}) => c.post("/api/commit", { of: (await stateOf(c)).of ?? "none", title: "A change", why: "", ...over });
const element = (c: Client, name: string) => ok(c.post("/api/elements", { kind: "softwareSystem", name }));
const accept = async (c: Client) => c.header("X-DP-Local", "1").post("/api/commit/programs", { hash: (await stateOf(c)).programs?.hash ?? "" });

/** A hub with the projects "till" and "bank". `one`: they and the hub are one repository; else each project has its own. */
async function hubWith(one: boolean): Promise<{ hub: string; till: string; bank: string }> {
  const hub = path.join(tmpDir(), "hub");
  initHub(hub, { name: "Hub" });
  const [till, bank] = [path.join(hub, "till"), path.join(hub, "bank")];
  const c = appOf(hub);
  for (const id of ["till", "bank"]) await ok(c.post("/api/hub/projects", { id, name: id, folder: id }));
  for (const repo of one ? [hub] : [till, bank]) {
    initRepo(repo);
    put(repo, ".gitignore", ".dp/\n");
    git(repo, "add", "-A");
    git(repo, "commit", "-q", "-m", "first");
  }
  return { hub, till, bank };
}

/** "boss" holds everything; "tina" commits in till only; both sign in to one app. */
async function people(hub: string): Promise<{ boss: (p: string) => Client; tina: (p: string) => Client }> {
  writeTestUsers(hub, [
    { name: "boss", role: "architect" },
    { name: "tina", role: "viewer" },
  ]);
  setRole(usersPath(hub), "tina", "architect", "till");
  const c = appOf(hub);
  const [boss, tina] = [await c.as("boss"), await c.as("tina")];
  return { boss: (p) => boss.header("X-DP-Project", p), tina: (p) => tina.header("X-DP-Project", p) };
}

describe("two projects of a hub in one repository", () => {
  it("who sees and may do what, the trailers, and each commit holds its own folder only", async () => {
    const { hub } = await hubWith(true);
    const { boss, tina } = await people(hub);
    await element(boss("till"), "Till things");
    await element(boss("bank"), "Bank things");

    expect(await stateOf(tina("till"))).toMatchObject({ can: true, prefix: "arch(till): ", files: { total: 1 } });
    const bankSeen = await stateOf(tina("bank"));
    expect(bankSeen).toEqual({ can: false, refused: null, branch: "main", repository: expect.any(Object), summary: expect.objectContaining({ added: 1 }) });
    const at = head(hub);
    expect((await tina("bank").post("/api/commit", { of: "x", title: "x", why: "" })).status).toBe(403);
    expect((await tina("bank").put("/api/commit/on-apply", { on: true })).status).toBe(403);
    expect(head(hub)).toBe(at);
    expect(fs.existsSync(path.join(hub, "bank/.dp/commit.json"))).toBe(false);

    await ok(commit(tina("till")));
    expect(filesIn(hub)).toEqual(["till/architecture/workspace.json"]);
    expect(git(hub, "log", "-1", "--format=%(trailers:only)").trim()).toBe("Committed-by: tina");
    await ok(commit(boss("bank")));
    expect(filesIn(hub)).toEqual(["bank/architecture/workspace.json"]);
    expect(git(hub, "log", "-1", "--format=%(trailers:only)").trim()).toBe("Committed-by: boss");
    expect(git(hub, "log", "-1", "--format=%s").trim()).toBe("arch(bank): A change");
  });

  it("the history says in which projects this person may commit: by their role in each, and in none on a read-only server", async () => {
    const { hub } = await hubWith(true);
    const may = async (c: Client, query = {}): Promise<Record<string, boolean>> => {
      const h: HistoryList = await ok(c.get("/api/history", query));
      return Object.fromEntries(h.projects.map((p) => [p.project, p.mayCommit]));
    };
    expect(await may(appOf(hub)), "sign-in off").toMatchObject({ till: true, bank: true });
    expect(await may(new Client("", {}, createHubApp(hub, { readOnly: true }).app)), "read-only").toMatchObject({ till: false, bank: false });
    const { boss, tina } = await people(hub);
    expect(await may(boss("till"))).toMatchObject({ till: true, bank: true });
    // The project that the page is on makes no difference.
    for (const p of ["till", "bank"]) expect(await may(tina(p))).toMatchObject({ till: true, bank: false });
    expect(await may(tina("till"), { project: "bank" })).toEqual({ bank: false });
    const readOnly = await new Client("", {}, createHubApp(hub, { readOnly: true }).app).as("boss");
    expect(await may(readOnly)).toMatchObject({ till: false, bank: false });
  });

  it("the programs of the shared repository take hub.admin; committing in one project is not enough", async () => {
    const { hub } = await hubWith(true);
    const { boss, tina } = await people(hub);
    hook(hub, "pre-commit", "exit 0");
    await element(boss("till"), "Till things");
    expect((await stateOf(tina("till"))).programs).toMatchObject({ accepted: false, canAccept: false });
    expect((await accept(tina("till"))).status).toBe(403);
    expect((await commit(tina("till"))).json().code).toBe("programs");
    expect((await accept(boss("till"))).status).toBe(200);
    // The OK is the repository's: it holds in the other project of it, and for others who may commit there once that was said.
    const { programs } = await stateOf(boss("bank"));
    expect(programs).toMatchObject({ accepted: true });
    expect((await commit(tina("till"))).json()).toMatchObject({
      code: "programs",
      detail: expect.stringContaining("only for commits and pushes made on the computer that runs dP by someone with the permission `hub.admin`"),
    });
    await ok(boss("bank").header("X-DP-Local", "1").post("/api/commit/programs", { hash: programs?.hash, elsewhere: true }));
    await ok(commit(tina("till")));
  });

  it("one commit at a time: the other project is told that dP is busy there", async () => {
    const { hub } = await hubWith(true);
    const { boss } = await people(hub);
    await element(boss("till"), "Till things");
    await element(boss("bank"), "Bank things");
    const ofs = await Promise.all(["till", "bank"].map(async (p) => (await stateOf(boss(p))).of));
    const both = await Promise.all(["till", "bank"].map((p, i) => boss(p).post("/api/commit", { of: ofs[i], title: "x", why: "" })));
    expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(both.find((r) => r.status === 409)?.json().code).toBe("busy");
  });

  it("an apply of one project is not marked by a commit of the other", async () => {
    const { hub } = await hubWith(true);
    const c = appOf(hub);
    const [till, bank] = [c.header("X-DP-Project", "till"), c.header("X-DP-Project", "bank")];
    const { id } = await ok(till.post("/api/drafts", { title: "Plan" }));
    await element(till.at(`draft:${id}`).header("X-DP-Project", "till"), "Till things");
    await ok(till.post(`/api/drafts/${id}/apply`, {}));
    await element(bank, "Bank things");
    await ok(commit(bank));
    expect((await ok(till.post("/api/undo"))).applied).not.toHaveProperty("commit");
  });
});

describe("two projects of a hub in repositories of their own", () => {
  it("each commit goes to its project's repository, with the trailers of who asked", async () => {
    const { hub, till, bank } = await hubWith(false);
    const { boss, tina } = await people(hub);
    await element(boss("till"), "Till things");
    await element(boss("bank"), "Bank things");
    expect(await stateOf(tina("till"))).toMatchObject({ repository: { name: "till", own: true } });
    const bankAt = head(bank);
    await ok(commit(tina("till")));
    expect(head(bank)).toBe(bankAt);
    expect(filesIn(till)).toEqual(["architecture/workspace.json"]);
    expect((await commit(tina("bank"))).status).toBe(403);
    await ok(commit(boss("bank")));
    expect(git(bank, "log", "-1", "--format=%(trailers:only)").trim()).toBe("Committed-by: boss");
    expect(fs.existsSync(path.join(hub, ".git"))).toBe(false);
  });

  it("an OK for one repository's programs says nothing of the other's", async () => {
    const { hub, till, bank } = await hubWith(false);
    const { boss } = await people(hub);
    for (const d of [till, bank]) hook(d, "pre-commit", "exit 0");
    for (const p of ["till", "bank"]) await element(boss(p), `${p} things`);
    await accept(boss("till"));
    expect((await stateOf(boss("till"))).programs).toMatchObject({ accepted: true });
    expect((await stateOf(boss("bank"))).programs).toMatchObject({ accepted: false });
  });
});

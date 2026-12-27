/** The commit routes (Wave 17a): who sees what, what each refusal answers, the OK that only this computer can give, and the commit after an apply. */

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { initProject } from "../../src/core/project.js";
import type { AppOptions } from "../../src/server/app.js";
import { createHubApp, initHub } from "../../src/server/hub.js";
import type { CommitState } from "../../src/shared/types.js";
import { filesIn, git, head, hook, initRepo, message, ownGitWorld, put, shopRepo } from "./commitFixture.js";
import { gitPlace, isRefused } from "../../src/core/gitPlace.js";
import { gitJob } from "../../src/core/gitWriteRun.js";
import { Client, client, ok, tmpDir } from "./helpers.js";

ownGitWorld();

const HERE = "127.0.0.1";
/** A person at a browser on the computer that runs dp, as `dp serve` starts it. */
const local = (dir: string, opts: AppOptions & { users?: true } = {}): Client => client(dir, { localAdmin: true, ...opts }).from(HERE);
const stateOf = async (c: Client): Promise<CommitState> => await ok(c.get("/api/commit"));
/** Commit what is shown now. */
const commit = async (c: Client, over: object = {}) => c.post("/api/commit", { of: (await stateOf(c)).of ?? "none", title: "A change", why: "", ...over });
const element = (c: Client, name: string) => ok(c.post("/api/elements", { kind: "softwareSystem", name }));
const accept = async (c: Client, elsewhere?: boolean) =>
  c.header("X-DP-Local", "1").post("/api/commit/programs", { hash: (await stateOf(c)).programs?.hash ?? "", ...(elsewhere === undefined ? {} : { elsewhere }) });

describe("GET and POST /api/commit", () => {
  it("shows what a commit holds, and commits exactly that", async () => {
    const dir = shopRepo();
    const c = local(dir);
    await element(c, "Payments");
    const state = await stateOf(c);
    expect(state).toMatchObject({
      can: true,
      refused: null,
      branch: "main",
      summary: { added: 1 },
      prefix: "arch(shop): ",
      suggested: { title: "add system Payments", why: "" },
      onApply: false,
      programs: null,
    });
    expect(state.rest).toBe("Changes: 1 added, 0 changed, 0 removed\n+ system Payments");
    expect(JSON.stringify(state)).not.toContain(path.dirname(fs.realpathSync(dir)));
    const r = await ok(commit(c, { title: "Payments", why: "Asked for." }));
    expect(r).toMatchObject({ ok: true, commit: { sha: head(dir), subject: "arch(shop): Payments", files: 1 } });
    expect(message(dir)).toBe(`arch(shop): Payments\n\nWhy: Asked for.\n\n${state.rest}`);
    expect((await stateOf(c)).refused?.code).toBe("nothing");
  });

  it("a request it does not understand, and each kind of refusal by its status", async () => {
    const dir = shopRepo();
    const c = local(dir);
    for (const body of [{}, { of: "x", title: " ", why: "" }, { of: "x", title: "t" }, { of: "x", title: "t", why: "x".repeat(5001) }, { of: "x", title: "t", why: "", files: ["README.md"] }]) {
      expect((await c.post("/api/commit", body)).status, JSON.stringify(body).slice(0, 60)).toBe(422);
    }
    expect((await commit(c)).json()).toMatchObject({ code: "nothing", detail: expect.stringContaining("Nothing in architecture/") });
    await element(c, "Payments");
    const changed = await commit(c, { of: "0".repeat(64) });
    expect([changed.status, changed.json().code]).toEqual([409, "changed"]);
    hook(dir, "pre-commit", "echo no >&2; exit 1");
    const programs = await commit(c);
    expect([programs.status, programs.json().code]).toEqual([409, "programs"]);
    await ok(accept(c));
    const refusedByHook = await commit(c);
    expect([refusedByHook.status, refusedByHook.json()]).toEqual([200, { ok: false, code: "hook", reason: expect.stringContaining("Nothing was committed"), output: "no" }]);
    put(dir, ".git/MERGE_HEAD", head(dir));
    const merging = await commit(c);
    expect([merging.status, merging.json().code]).toEqual([422, "in-progress"]);
  });

  it("two at the same time: the second is busy", async () => {
    const dir = shopRepo();
    const c = local(dir);
    await element(c, "Payments");
    const { of } = await stateOf(c);
    const both = await Promise.all([1, 2].map(() => c.post("/api/commit", { of, title: "x", why: "" })));
    expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(both.find((r) => r.status === 409)?.json().code).toBe("busy");
    expect(git(dir, "rev-list", "--count", "HEAD").trim()).toBe("2");
  });

  it("a person without commit sees where and how much, no more; the person who commits is named", async () => {
    const dir = shopRepo();
    const c = local(dir, { users: true });
    put(dir, "architecture/note.txt", "x\n");
    const engineer = await c.as("engineer");
    expect(await stateOf(engineer)).toEqual({ can: false, refused: null, branch: "main", repository: { name: "shop", own: true }, summary: expect.objectContaining({ added: 0 }) });
    for (const r of [await engineer.post("/api/commit", { of: "x", title: "x", why: "" }), await engineer.put("/api/commit/on-apply", { on: true }), await accept(engineer)])
      expect(r.status).toBe(403);
    expect((await commit(engineer)).json().detail).toContain("You need `commit` here");
    const architect = await c.as("architect");
    expect((await stateOf(architect)).rest).toMatch(/\n\nCommitted-by: architect$/);
    await ok(commit(architect));
    expect(git(dir, "log", "-1", "--format=%(trailers)").trim()).toBe("Committed-by: architect");
  });

  it("a read-only server commits nothing, and a git version is not what would be committed", async () => {
    const dir = shopRepo();
    put(dir, "architecture/note.txt", "x\n");
    const readOnly = client(dir, { readOnly: true, localAdmin: true }).from(HERE);
    expect(await stateOf(readOnly)).toMatchObject({ can: false, refused: null, branch: "main" });
    expect((await commit(readOnly)).status).toBe(403);
    const old = local(dir).at("ref:HEAD");
    expect(await stateOf(old)).toMatchObject({ can: true, refused: { code: "git-version" } });
    expect((await old.post("/api/commit", { of: "x", title: "x", why: "" })).json().code).toBe("git-version");
    // A draft on screen is no hindrance: main's folder is committed.
    const { id } = await ok(local(dir).post("/api/drafts", { title: "Plan" }));
    await ok(commit(local(dir).at(`draft:${id}`)));
  });
});

describe("accepting the programs of a repository", () => {
  function withHook(): string {
    const dir = shopRepo();
    hook(dir, "pre-commit", "exit 0");
    put(dir, "architecture/note.txt", "x\n");
    return dir;
  }

  it("takes a browser on this computer, a server for this computer alone, and the header", async () => {
    const dir = withHook();
    const c = local(dir);
    const { hash } = (await stateOf(c)).programs!;
    const ask = (from: Client) => from.post("/api/commit/programs", { hash });
    const other = client(dir, { localAdmin: true });
    const refusedOnes: [string, Client][] = [
      ["no header", c],
      ["another computer", other.from("192.168.1.5").header("X-DP-Local", "1")],
      ["no address", other.header("X-DP-Local", "1")],
      ["through a proxy", c.header("X-DP-Local", "1").header("X-Forwarded-For", "1.2.3.4")],
      ["a server that others can reach", client(dir).from(HERE).header("X-DP-Local", "1")],
    ];
    for (const [what, from] of refusedOnes) expect((await ask(from)).status, what).toBe(403);
    expect((await stateOf(refusedOnes[1]![1])).programs).toMatchObject({ accepted: false, canAccept: false });
    const stale = await c.header("X-DP-Local", "1").post("/api/commit/programs", { hash: "0".repeat(64) });
    expect([stale.status, stale.json().code]).toEqual([409, "changed"]);
    expect(await ok(accept(c))).toMatchObject({ hash, accepted: true, elsewhere: false, canAccept: true });
    await ok(commit(c));
  });

  it("counts for commits asked for from another computer only when that was said", async () => {
    const dir = withHook();
    const [c, away] = [local(dir), client(dir, { localAdmin: true }).from("192.168.1.5")];
    await ok(accept(c));
    expect((await stateOf(c)).refused).toBeNull();
    expect((await stateOf(away)).refused).toMatchObject({ code: "programs", reason: expect.stringContaining("only for commits and pushes made on the computer that runs dp") });
    const r = await commit(away);
    expect([r.status, r.json()]).toEqual([409, { code: "programs", detail: expect.stringContaining("only for commits and pushes made on the computer that runs dp") }]);
    expect(await ok(accept(c, true))).toMatchObject({ elsewhere: true });
    await ok(commit(away));
  });

  it("on this computer counts for people with hub.admin only: a connection from here can be anybody's", async () => {
    const dir = withHook();
    git(dir, "config", "commit.gpgsign", "true");
    git(dir, "config", "gpg.program", "false"); // a program that cannot sign
    const c = local(dir, { users: true });
    const roles = (await ok((await c.as("architect")).get("/api/roles"))).roles as { id: string; permissions: string[] }[];
    await ok((await c.as("architect")).put("/api/roles", { roles: roles.map((x) => (x.id === "engineer" ? { ...x, permissions: [...x.permissions, "commit"] } : x)) }));
    const [owner, other] = [await c.as("architect"), await c.as("engineer")];
    await ok(accept(owner));
    expect((await stateOf(owner)).refused).toBeNull();
    expect((await stateOf(other)).refused).toMatchObject({ code: "programs", reason: expect.stringContaining("by someone with the permission `hub.admin`") });
    expect((await commit(other)).status).toBe(409);
    await ok(accept(owner, true));
    expect((await ok(commit(other))).ok, "the owner's key signs nothing for somebody else").toBe(true);
    put(dir, "architecture/note.txt", "y\n");
    expect((await ok(commit(owner))).ok).toBe(false);
  });

  it("no answer holds a sign-in that is in the name of a setting", async () => {
    const dir = withHook();
    for (const key of ["url.https://ann:s3cr3t@example.com/.insteadOf", "http.https://ann:s3cr3t@example.com/.proxy", "remote.https://ann:s3cr3t@example.com/.uploadpack"])
      git(dir, "config", key, "x");
    const c = local(dir);
    const state = await c.get("/api/commit");
    expect((state.json() as CommitState).programs?.list.map((p) => p.name)).toEqual(expect.arrayContaining(["url.….insteadof", "http.….proxy", "remote.….uploadpack"]));
    const accepted = await accept(c);
    const made = await commit(c);
    for (const r of [state, accepted, made]) expect([r.status, r.text.includes("s3cr3t")]).toEqual([200, false]);
  });
});

describe("committing when a draft is applied", () => {
  /** A draft with one new system, in a project that commits on apply. */
  async function withDraft(c: Client, title = "Add payments", system = "Payments"): Promise<string> {
    await ok(c.put("/api/commit/on-apply", { on: true }));
    const { id } = await ok(c.post("/api/drafts", { title, description: "Asked for." }));
    await element(c.at(`draft:${id}`), system);
    return id;
  }

  it("is off by default; on, it commits what the apply wrote, and undo names the commit", async () => {
    const dir = shopRepo();
    const c = local(dir);
    const first = await ok(c.post("/api/drafts", { title: "First" }));
    await element(c.at(`draft:${first.id}`), "Stock");
    expect(await ok(c.get(`/api/drafts/${first.id}/apply-preview`))).not.toHaveProperty("commit");
    expect(await ok(c.post(`/api/drafts/${first.id}/apply`, {}))).not.toHaveProperty("commit");

    const id = await withDraft(c);
    put(dir, "architecture/note.txt", "somebody else's\n");
    expect((await ok(c.get(`/api/drafts/${id}/apply-preview`))).commit).toEqual({ branch: "main", refused: null });
    const { commit: made } = await ok(c.post(`/api/drafts/${id}/apply`, {}));
    expect(made).toMatchObject({ ok: true, commit: { subject: "arch(shop): Add payments", files: 1 } });
    expect(filesIn(dir)).toEqual(["architecture/workspace.json"]);
    // The message says what the commit holds: main had another change that was not committed yet.
    expect(message(dir)).toBe(`arch(shop): Add payments\n\nWhy: Asked for.\n\nChanges: 2 added, 0 changed, 0 removed\n+ system Payments\n+ system Stock\n\nDraft: ${id}`);
    expect((await stateOf(c)).files?.list).toEqual([{ path: "note.txt", change: "added" }]);
    expect((await ok(c.post("/api/undo"))).applied).toMatchObject({ commit: head(dir).slice(0, 7), draft: "restored" });
    expect((await ok(c.post("/api/redo"))).applied).toMatchObject({ commit: head(dir).slice(0, 7) });
  });

  it("a commit that is refused leaves the apply standing; who may not commit is told why, not what was printed", async () => {
    const dir = shopRepo();
    const c = local(dir, { users: true });
    const architect = await c.as("architect");
    hook(dir, "pre-commit", "echo no; exit 1");
    const id = await withDraft(architect);
    expect((await ok(architect.get(`/api/drafts/${id}/apply-preview`))).commit).toEqual({ branch: "main", refused: expect.stringContaining("nobody has accepted them") });
    await ok(accept(architect));
    const before = head(dir);
    const r = await ok(architect.post(`/api/drafts/${id}/apply`, {}));
    expect(r).toMatchObject({ ok: true, commit: { ok: false, code: "hook", output: "no" } });
    expect(head(dir)).toBe(before);
    expect((await ok(architect.get("/api/state"))).elements.map((e: { name: string }) => e.name)).toContain("Payments");
    expect((await ok(architect.post("/api/undo"))).applied).not.toHaveProperty("commit");

    // Someone whose role applies drafts and does not commit.
    const roles = (await ok(architect.get("/api/roles"))).roles as { id: string; permissions: string[] }[];
    await ok(architect.put("/api/roles", { roles: roles.map((x) => (x.id === "engineer" ? { ...x, permissions: [...x.permissions, "draft.apply", "draft.edit.any", "edit"] } : x)) }));
    await ok(accept(architect, true)); // this person may not accept programs, so the OK has to be for others too
    const answer = await ok((await c.as("engineer")).post(`/api/drafts/${id}/apply`, {}));
    expect(answer.commit).toEqual({ ok: false, code: "hook", reason: expect.any(String) });
    fs.rmSync(path.join(dir, ".git/hooks"), { recursive: true });
    await ok(commit(architect));
    expect((await ok(architect.post("/api/undo"))).applied).toMatchObject({ commit: head(dir).slice(0, 7) }); // committed by hand, and known all the same
  });

  it("takes the stored files that the applied model refers to", async () => {
    const dir = shopRepo();
    const c = local(dir);
    const id = await withDraft(c);
    const draft = c.at(`draft:${id}`);
    const [used, unused] = [await ok(c.upload("used\n", "used.txt")), await ok(c.upload("unused\n", "unused.txt"))];
    await ok(draft.post("/api/elements/payments/attachments", { add: [{ hash: used.hash, name: "used.txt" }] }));
    expect((await ok(c.post(`/api/drafts/${id}/apply`, {}))).commit.ok).toBe(true);
    expect(filesIn(dir)).toEqual([`architecture/attachments/${used.hash}.txt`, "architecture/workspace.json"]);
    expect((await stateOf(c)).files?.list.map((f) => f.path)).toEqual([`attachments/${unused.hash}.txt`]);
  });

  it("an apply that was undone, taken again and committed again names the new commit", async () => {
    const dir = shopRepo();
    const c = local(dir);
    const id = await withDraft(c);
    await ok(c.post(`/api/drafts/${id}/apply`, {}));
    const first = head(dir);
    await ok(c.post("/api/undo"));
    await ok(commit(c)); // without it
    expect((await ok(c.post("/api/redo"))).applied, "no commit on the branch holds it now").not.toHaveProperty("commit");
    await ok(commit(c));
    expect(head(dir)).not.toBe(first);
    expect((await ok(c.post("/api/undo"))).applied).toMatchObject({ commit: head(dir).slice(0, 7) });
    // And with no commit in between: a later one that holds it.
    await ok(c.post("/api/redo"));
    await element(c, "Stock");
    await ok(commit(c));
    await ok(c.post("/api/undo"));
    expect((await ok(c.post("/api/undo"))).applied).toMatchObject({ commit: head(dir).slice(0, 7) });
  });

  it("says what it left to git, with names only for people who may commit; the same apply again says nothing", async () => {
    const dir = shopRepo();
    vi.stubEnv("GIT_CONFIG_GLOBAL", put(tmpDir(), "gitconfig", '[filter "same"]\n\tclean = cat\n'));
    put(dir, ".gitattributes", "architecture/decisions/* filter=same\n");
    const c = local(dir, { users: true });
    const architect = await c.as("architect");
    await ok(architect.post("/api/decisions", { title: "Use a queue" }));
    git(dir, "add", "-A", "architecture");
    git(dir, "commit", "-q", "-m", "a decision");
    const [decision] = (await ok(architect.get("/api/decisions"))) as { id: string }[];
    const id = await withDraft(architect);
    await ok(architect.at(`draft:${id}`).put(`/api/decisions/${decision!.id}`, { context: "Orders come in bursts." }));
    const { commit: made } = await ok(architect.post(`/api/drafts/${id}/apply`, {}));
    expect(made).toMatchObject({ ok: true, commit: { files: 1, unsure: 1, unsureFiles: [{ path: expect.stringMatching(/^decisions\//), why: "other-form" }] } });
    // Undone and applied again, everything but that file is in git already.
    await ok(architect.post("/api/undo"));
    const again = await ok(architect.post(`/api/drafts/${id}/apply`, {}));
    expect(again.commit).toEqual({
      ok: false,
      code: "nothing",
      reason: "What the apply wrote is in files that dp leaves to git: git keeps them in another form (Git LFS or a filter), or was told to leave them as they are. Commit them with git.",
    });

    const plain = shopRepo();
    const p = local(plain);
    const one = await withDraft(p);
    expect((await ok(p.post(`/api/drafts/${one}/apply`, {}))).commit.ok).toBe(true);
    await ok(p.post("/api/undo"));
    expect(await ok(p.post(`/api/drafts/${one}/apply`, {}))).not.toHaveProperty("commit");
  });

  it("tells a person without commit how many files are not as they should be, and names none", async () => {
    const dir = shopRepo();
    hook(dir, "pre-commit", "echo x > hooked.txt; git add hooked.txt; git reset -q -- architecture/decisions");
    const c = local(dir, { users: true });
    const architect = await c.as("architect");
    const roles = (await ok(architect.get("/api/roles"))).roles as { id: string; permissions: string[] }[];
    await ok(architect.put("/api/roles", { roles: roles.map((x) => (x.id === "engineer" ? { ...x, permissions: [...x.permissions, "draft.apply", "draft.edit.any", "edit"] } : x)) }));
    await ok(accept(architect, true));
    vi.stubEnv("GIT_COMMITTER_NAME", "Robot");
    const applied = async (as: string) => {
      fs.rmSync(path.join(dir, "hooked.txt"), { force: true });
      const id = await withDraft(architect, `Plan of ${as}`, `System of ${as}`);
      await ok(architect.at(`draft:${id}`).post("/api/decisions", { title: `Decision of ${as}` }));
      const r = await (await c.as(as)).post(`/api/drafts/${id}/apply`, {});
      git(dir, "commit", "-q", "--no-verify", "-m", "without it");
      return r;
    };
    expect((await ok(Promise.resolve(await applied("architect")))).commit.commit).toMatchObject({
      beside: ["hooked.txt"],
      besideTotal: 1,
      missing: [expect.stringMatching(/^architecture\/decisions\//)],
      missingTotal: 1,
      committer: { name: "Robot" },
    });
    const seen = await applied("engineer");
    const { commit: said } = seen.json() as { commit: { ok: boolean; commit: object } };
    expect(said.commit).toMatchObject({ beside: [], besideTotal: 1, missingTotal: 1 });
    expect(Object.keys(said.commit).sort()).toEqual(["beside", "besideTotal", "branch", "files", "missingTotal", "sha", "subject"]);
    expect(JSON.stringify(said)).not.toMatch(/hooked|decisions|Robot/);
  });

  it("the history of one project says whether this person may commit", async () => {
    const dir = shopRepo();
    const may = async (c: Client): Promise<unknown> => (await ok(c.get("/api/history"))).projects;
    expect(await may(local(dir))).toMatchObject([{ mayCommit: true }]);
    expect(await may(client(dir, { readOnly: true }))).toMatchObject([{ mayCommit: false }]);
    const c = local(dir, { users: true });
    expect(await may(await c.as("architect"))).toMatchObject([{ mayCommit: true }]);
    expect(await may(await c.as("engineer"))).toMatchObject([{ mayCommit: false }]);
    expect(await may(await client(dir, { users: true, readOnly: true }).as("architect"))).toMatchObject([{ mayCommit: false }]);
  });

  it("a setting that came with the folder does not count, and is said", async () => {
    const dir = shopRepo();
    put(dir, ".dp/commit.json", '{"onApply": true}');
    const c = local(dir);
    expect(await stateOf(c)).toMatchObject({ onApply: false, onApplyIgnored: true });
    const { id } = await ok(c.post("/api/drafts", { title: "Plan" }));
    await element(c.at(`draft:${id}`), "Payments");
    const at = head(dir);
    expect(await ok(c.get(`/api/drafts/${id}/apply-preview`))).not.toHaveProperty("commit");
    expect(await ok(c.post(`/api/drafts/${id}/apply`, {}))).not.toHaveProperty("commit");
    expect(head(dir)).toBe(at);
    await ok(c.put("/api/commit/on-apply", { on: true }));
    const on = await stateOf(c);
    expect(on.onApply).toBe(true);
    expect(on).not.toHaveProperty("onApplyIgnored");
  });

  it("a draft that writes code: the preview says that a hook or a filter may start it, and it is not applied while dp runs git there", async () => {
    const dir = shopRepo();
    const c = local(dir);
    const id = await withDraft(c);
    await ok(c.at(`draft:${id}`).post("/api/code/file", { path: "src/run.ts", content: "export {};\n" }));
    const preview = async (code = "1") => (await ok(c.get(`/api/drafts/${id}/apply-preview?code=${code}`))).commit;
    expect(await preview(), "no hooks").toEqual({ branch: "main", refused: null });
    hook(dir, "pre-commit", "exit 0");
    expect(await preview(), "refused anyway").toEqual({ branch: "main", refused: expect.stringContaining("nobody has accepted them") });
    await ok(accept(c));
    expect(await preview()).toEqual({ branch: "main", refused: null, runsCode: true });
    expect(await preview("0")).toEqual({ branch: "main", refused: null });
    // A filter is started for a commit too. A setting that starts nothing is no reason to warn.
    fs.rmSync(path.join(dir, ".git/hooks/pre-commit"));
    git(dir, "config", "commit.gpgsign", "false");
    await ok(accept(c));
    expect(await preview()).toEqual({ branch: "main", refused: null });
    git(dir, "config", "filter.style.clean", "./tools/style.sh");
    await ok(accept(c));
    expect(await preview()).toEqual({ branch: "main", refused: null, runsCode: true });

    const place = gitPlace(dir);
    if (isRefused(place)) expect.fail(place.reason);
    let end = (): void => {};
    const job = gitJob(place.common, () => new Promise<void>((resolve) => (end = resolve)));
    try {
      const r = await c.post(`/api/drafts/${id}/apply`, {});
      expect([r.status, r.json().detail]).toEqual([
        409,
        "dp is running git in this repository at the moment, and this draft writes code files that a hook may be using. Nothing was applied. Try again when that has ended.",
      ]);
      expect(fs.existsSync(path.join(dir, "src/run.ts"))).toBe(false);
      expect((await ok(c.get("/api/state"))).drafts.map((d: { id: string }) => d.id)).toContain(id);
    } finally {
      end();
      await job;
    }
    expect((await ok(c.post(`/api/drafts/${id}/apply`, {}))).commit).toMatchObject({ ok: true, commit: { besideTotal: 0 } });
    expect(fs.existsSync(path.join(dir, "src/run.ts"))).toBe(true);

    // Undoing it, and taking it again, writes the code folder too.
    for (const way of ["undo", "redo"] as const) {
      const busy = gitJob(place.common, () => new Promise<void>((resolve) => (end = resolve)));
      try {
        const r = await c.post(`/api/${way}`);
        expect([r.status, r.json().detail]).toEqual([
          409,
          `dp is running git in this repository at the moment, and this ${way} writes code files that a hook may be using. Nothing was changed. Try again when that has ended.`,
        ]);
        expect(fs.existsSync(path.join(dir, "src/run.ts"))).toBe(way === "undo");
      } finally {
        end();
        await busy;
      }
      expect((await ok(c.post(`/api/${way}`))).applied).toMatchObject({ title: expect.any(String) });
      expect(fs.existsSync(path.join(dir, "src/run.ts"))).toBe(way === "redo");
    }
  });

  it("without a repository the apply goes ahead and says so", async () => {
    const dir = path.join(tmpDir(), "plain");
    initProject(dir);
    const c = local(dir);
    const id = await withDraft(c);
    expect((await ok(c.post(`/api/drafts/${id}/apply`, {}))).commit).toMatchObject({ ok: false, code: "no-repository" });
  });
});

describe("in a hub", () => {
  it("each project commits its own folder under its ID, and accepting works there too", async () => {
    const hub = path.join(tmpDir(), "hub");
    initHub(hub, { name: "Hub" });
    initRepo(hub);
    git(hub, "add", "-A");
    git(hub, "commit", "-q", "-m", "first");
    hook(hub, "pre-commit", "exit 0");
    const c = new Client("", {}, createHubApp(hub, { localAdmin: true }).app).from(HERE);
    await ok(c.post("/api/hub/projects", { id: "till", name: "Till", folder: "shops/till-app" }));
    const till = c.header("X-DP-Project", "till");
    expect(await stateOf(till)).toMatchObject({ repository: { own: false }, prefix: "arch(till): ", programs: { canAccept: true } });
    await ok(accept(till));
    await element(c.header("X-DP-Project", "demo"), "Other");
    expect((await ok(commit(till))).commit.subject).toBe("arch(till): A change");
    expect(filesIn(hub).every((f) => /^[^/]+(?:\/[^/]+)*\/architecture\//.test(f) && !f.startsWith("demo/"))).toBe(true);
  });
});

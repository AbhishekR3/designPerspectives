/** Wave 3: `decision.propose` (file, change and withdraw one's own proposed decision on main without a draft; nothing else), `proposedBy` set by the server, and assumptions marked wrong on the decisions that cite them. */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { presetRoles, saveRoles } from "../../src/core/roles.js";
import { decisionFlags, decisionNeedsLook } from "../../src/shared/decisionAlerts.js";
import { PROJECT_PERMISSIONS, type ProjectPermission, type RoleDef } from "../../src/shared/permissions.js";
import { client, demoDir, ok, type Client, type TestUser } from "./helpers.js";

const role = (id: string, perms: readonly ProjectPermission[]): RoleDef => ({ id, name: id[0]!.toUpperCase() + id.slice(1), permissions: [...perms], defaultLens: "architect", cannotSee: [] });

const hasGit = (() => {
  try {
    execFileSync("git", ["--version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();

/** Every file of the model folder (workspace, sidecar, decisions) with its text, to see that nothing else changed. */
function modelFiles(dir: string): Record<string, string> {
  const arch = path.join(dir, "architecture");
  const out: Record<string, string> = {};
  for (const f of ["workspace.json", "designperspectives.json"]) out[f] = fs.readFileSync(path.join(arch, f), "utf-8");
  const decs = path.join(arch, "decisions");
  if (fs.existsSync(decs)) for (const f of fs.readdirSync(decs).sort()) out[`decisions/${f}`] = fs.readFileSync(path.join(decs, f), "utf-8");
  return out;
}
const decisionFile = (dir: string, id: string) => {
  const f = fs.readdirSync(path.join(dir, "architecture", "decisions")).find((x) => x.startsWith(`${id}-`))!;
  return fs.readFileSync(path.join(dir, "architecture", "decisions", f), "utf-8");
};

/**
 * Sign-in on: `pat` and `sam` hold `decision.propose` without `edit` (and can start drafts); `none` holds neither;
 * `editor` holds `edit` but not `decision.propose`; `admin` holds everything.
 */
async function setup(opts: { readOnly?: boolean; dir?: string } = {}) {
  const dir = opts.dir ?? demoDir();
  const proposer: ProjectPermission[] = ["open", "comment", "decision.propose", "draft.create", "draft.edit", "draft.discard", "checklist"];
  saveRoles(
    dir,
    [
      ...presetRoles(),
      role("proposer", proposer),
      role("neither", ["open", "comment", "draft.create", "draft.edit"]),
      role(
        "editor",
        PROJECT_PERMISSIONS.filter((p) => p !== "decision.propose"),
      ),
    ],
    null,
  );
  const users = [
    { name: "admin", role: "architect" },
    { name: "pat", role: "proposer" },
    { name: "sam", role: "proposer" },
    { name: "none", role: "neither" },
    { name: "editor", role: "editor" },
  ] as unknown as TestUser[];
  const c = client(dir, { users, readOnly: opts.readOnly });
  const as = async (n: string): Promise<Client> => c.as(n);
  return { dir, c, admin: await as("admin"), pat: await as("pat"), sam: await as("sam"), none: await as("none"), editor: await as("editor") };
}

describe("decision.propose on main", () => {
  it("files a proposal (proposedBy from the sign-in, never the body), changes it and withdraws it", async () => {
    const { dir, pat } = await setup();
    const before = modelFiles(dir);
    const { id } = await ok(pat.post("/api/decisions", { title: "Use a queue", proposedBy: "Someone Else", context: "Bursts." }));
    const d = await ok(pat.get(`/api/decisions/${id}`));
    expect(d).toMatchObject({ status: "proposed", proposedBy: "pat", context: "Bursts.", assumptionsWrong: [] });
    expect(decisionFile(dir, id)).toMatch(/^proposed-by: pat$/m);
    // Only the one new file: the workspace, the sidecar and every other decision are as they were.
    const after = modelFiles(dir);
    expect(Object.keys(after).filter((k) => !(k in before))).toEqual([expect.stringMatching(new RegExp(`^decisions/${id}-`))]);
    for (const k of Object.keys(before)) expect(after[k], k).toBe(before[k]);

    await ok(pat.put(`/api/decisions/${id}`, { title: "Use a message queue", status: "proposed", proposedBy: "sam" }));
    expect(await ok(pat.get(`/api/decisions/${id}`))).toMatchObject({ title: "Use a message queue", status: "proposed", proposedBy: "pat" });
    await ok(pat.delete(`/api/decisions/${id}`));
    expect((await pat.get(`/api/decisions/${id}`)).status).toBe(404);
    expect(modelFiles(dir)).toEqual(before);
  });

  it("the state says so: propose on main, not in a draft", async () => {
    const { pat, none } = await setup();
    expect((await ok(pat.get("/api/state"))).can).toMatchObject({ editThis: false, propose: true });
    expect((await ok(none.get("/api/state"))).can).toMatchObject({ editThis: false, propose: false });
    const { id } = await ok(pat.post("/api/drafts", { title: "Mine" }));
    expect((await ok(pat.at(`draft:${id}`).get("/api/state"))).can).toMatchObject({ propose: false });
  });

  it("refuses everything else: another person's proposal, an accepted decision, a status change, filing or changing to another status", async () => {
    const { dir, admin, pat, sam } = await setup();
    const { id: sams } = await ok(sam.post("/api/decisions", { title: "Sam's idea" }));
    const { id: accepted } = await ok(admin.post("/api/decisions", { title: "Settled", status: "accepted" }));
    const { id: mine } = await ok(pat.post("/api/decisions", { title: "Pat's idea" }));
    const before = modelFiles(dir);
    const refused = async (r: Promise<{ status: number; text: string }>, why: RegExp) => {
      const res = await r;
      expect(res.status, res.text).toBe(403);
      expect(res.text).toMatch(why);
    };
    await refused(pat.put(`/api/decisions/${sams}`, { title: "Mine now" }), /only your own proposed decisions/);
    await refused(pat.delete(`/api/decisions/${sams}`), /only your own proposed decisions/);
    await refused(pat.put(`/api/decisions/${accepted}`, { title: "Changed" }), /only your own proposed decisions/);
    await refused(pat.delete(`/api/decisions/${accepted}`), /only your own proposed decisions/);
    await refused(pat.patch(`/api/decisions/${mine}/status`, { status: "accepted" }), /You need `edit` here/);
    await refused(pat.post("/api/decisions", { title: "Decided", status: "accepted" }), /only as proposed/);
    await refused(pat.put(`/api/decisions/${mine}`, { status: "accepted" }), /only as proposed/);
    await refused(pat.post("/api/undo"), /You need `edit` here/);
    expect(modelFiles(dir)).toEqual(before);
    // The admin (who holds `edit`) can accept it; then it is no longer Pat's to change.
    await ok(admin.patch(`/api/decisions/${mine}/status`, { status: "accepted" }));
    await refused(pat.put(`/api/decisions/${mine}`, { title: "Again" }), /only your own proposed decisions/);
  });

  it("withdrawing is refused when another decision refers to the proposal (that would change another file)", async () => {
    const { dir, admin, pat } = await setup();
    const { id: mine } = await ok(pat.post("/api/decisions", { title: "Pat's idea" }));
    await ok(admin.post("/api/decisions", { title: "Replaces it", status: "proposed", supersedes: [mine] }));
    const before = modelFiles(dir);
    const res = await pat.delete(`/api/decisions/${mine}`);
    expect(res.status, res.text).toBe(403);
    expect(res.text).toMatch(/only its own decision file/);
    expect(modelFiles(dir)).toEqual(before);
  });

  it("gives nothing inside a draft, at a git ref or on a read-only server", async () => {
    const { pat, admin } = await setup();
    const { id: draft } = await ok(admin.post("/api/drafts", { title: "Admin's" }));
    const inDraft = await pat.at(`draft:${draft}`).post("/api/decisions", { title: "In someone's draft" });
    expect(inDraft.status, inDraft.text).toBe(403);
    // In their own draft they use the draft rights, as before.
    const { id: own } = await ok(pat.post("/api/drafts", { title: "Pat's" }));
    await ok(pat.at(`draft:${own}`).post("/api/decisions", { title: "In my draft", status: "accepted" }));

    const ro = await setup({ readOnly: true });
    const r = await ro.pat.post("/api/decisions", { title: "No" });
    expect(r.status).toBe(403);
    expect(r.text).toMatch(/read-only/);
  });

  it.runIf(hasGit)("gives nothing at a git ref", async () => {
    const dir = demoDir();
    const git = (...a: string[]) => execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...a], { cwd: dir, stdio: "ignore" });
    git("init", "-q", "-b", "main");
    git("add", "-A");
    git("commit", "-q", "-m", "first");
    const { pat } = await setup({ dir });
    const r = await pat.at("ref:main").post("/api/decisions", { title: "At a ref" });
    expect(r.status, r.text).toBe(403);
    expect(r.text).toMatch(/read-only/);
  });

  it("a person with neither permission is refused; a person with `edit` keeps every right", async () => {
    const { none, editor, pat } = await setup();
    const r = await none.post("/api/decisions", { title: "No" });
    expect(r.status).toBe(403);
    expect(r.text).toMatch(/You need `edit` here/);
    const { id: pats } = await ok(pat.post("/api/decisions", { title: "Pat's" }));
    const { id } = await ok(editor.post("/api/decisions", { title: "Decided", status: "accepted" }));
    expect((await ok(editor.get(`/api/decisions/${id}`))).proposedBy).toBe("");
    await ok(editor.put(`/api/decisions/${pats}`, { title: "Edited by an editor" }));
    await ok(editor.patch(`/api/decisions/${pats}/status`, { status: "rejected" }));
    await ok(editor.delete(`/api/decisions/${pats}`));
    const { id: prop } = await ok(editor.post("/api/decisions", { title: "Editor's proposal" }));
    expect((await ok(editor.get(`/api/decisions/${prop}`))).proposedBy).toBe("editor");
  });

  it("with sign-in off, a new proposal records git's user name or Anonymous", async () => {
    const c = client(demoDir());
    const { id } = await ok(c.post("/api/decisions", { title: "Local", proposedBy: "Spoofed" }));
    const d = await ok(c.get(`/api/decisions/${id}`));
    expect(d.proposedBy).not.toBe("Spoofed");
    expect(d.proposedBy.length).toBeGreaterThan(0);
  });
});

describe("assumptions marked wrong", () => {
  it("only an assumption can be wrong; the citing decision then needs a look everywhere, and the item lists who cites it", async () => {
    const dir = demoDir();
    const c = client(dir);
    const task = await ok(c.post("/api/checklist", { text: "Write the runbook" }));
    const bad = await c.patch(`/api/checklist/${task.id}`, { status: "wrong" });
    expect(bad.status).toBe(422);
    expect(bad.text).toMatch(/Only an assumption/);

    const a = await ok(c.post("/api/checklist", { text: "Traffic stays under 100 requests a second", kind: "assumption" }));
    const { id } = await ok(c.post("/api/decisions", { title: "One database", status: "accepted", assumptions: [a.id] }));
    const { id: old } = await ok(c.post("/api/decisions", { title: "Old one", status: "deprecated", assumptions: [a.id] }));
    let list = await ok(c.get("/api/checklist"));
    expect(list.items.find((i: any) => i.id === a.id).citedBy).toEqual([id, old].sort());
    expect(list.items.find((i: any) => i.id === task.id).citedBy).toBeUndefined();
    let st = await ok(c.get("/api/state"));
    expect(st.decisions.find((d: any) => d.id === id).assumptionsWrong).toEqual([]);
    expect(
      decisionNeedsLook(
        st.decisions.find((d: any) => d.id === id),
        st.today,
      ),
    ).toBe(false);

    await ok(c.patch(`/api/checklist/${a.id}`, { status: "wrong" }));
    list = await ok(c.get("/api/checklist"));
    expect(list.summary).toMatchObject({ wrong: 1, done: 0 });
    // A wrong assumption cannot become a task while it is wrong.
    expect((await c.patch(`/api/checklist/${a.id}`, { kind: "task" })).status).toBe(422);

    st = await ok(c.get("/api/state"));
    const s = st.decisions.find((d: any) => d.id === id);
    expect(s.assumptionsWrong).toEqual([a.id]);
    expect(decisionFlags(s, st.today)).toContainEqual({ kind: "assumption", text: "An assumption it rests on was marked wrong", tone: "warn" });
    // A deprecated decision does not need a look for it.
    expect(
      decisionNeedsLook(
        st.decisions.find((d: any) => d.id === old),
        st.today,
      ),
    ).toBe(false);
    expect((await ok(c.get(`/api/decisions/${id}`))).assumptionsWrong).toEqual([a.id]);
    expect((await ok(c.get("/api/decisions"))).find((d: any) => d.id === id).assumptionsWrong).toEqual([a.id]);
    // The home page (the bell's rule) says it too.
    const home = await ok(c.get("/api/home"));
    expect(home.attention.find((x: any) => x.kind === "decision" && x.target.id === id)?.text).toMatch(/assumption it rests on was marked wrong/);
    // Never stored: the decision file has no such field.
    expect(decisionFile(dir, id)).not.toMatch(/wrong/i);
  });

  it("two wrong assumptions are counted in the flag", () => {
    const base = { status: "proposed", kind: "choice", reviewBy: "", decideBy: "", expires: "", triggers: { met: 0, open: 0 } } as const;
    expect(decisionFlags({ ...base, assumptionsWrong: ["k-0000000001", "k-0000000002"] }, "2026-01-01")[0]).toEqual({
      kind: "assumption",
      text: "2 assumptions it rests on were marked wrong",
      tone: "warn",
    });
    expect(decisionFlags({ ...base, status: "rejected", assumptionsWrong: ["k-0000000001"] }, "2026-01-01")).toEqual([]);
  });
});

describe("names dp keeps for proposals nobody filed", () => {
  it("no account can be named Anonymous or BMO (any case), so nobody can claim those proposals", async () => {
    const { addUser, initUsers, UsersError } = await import("../../src/core/users.js");
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dp-reserved-"));
    const file = path.join(dir, "users.json");
    initUsers(file);
    for (const n of ["Anonymous", "anonymous", "BMO", "bmo"]) expect(() => addUser(file, n, "engineer", null), n).toThrow(UsersError);
    expect(() => addUser(file, "bmo-fan", "engineer", null)).not.toThrow();
    fs.rmSync(dir, { recursive: true, force: true });
  });
});

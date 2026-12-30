/** Drafts, their apply and update, and the history, for a person whose role has a "Cannot see" list (Wave 19): nothing hidden is named, and nothing hidden changes. */

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { setCommitsOnApply } from "../../src/core/commitSetting.js";
import { createDecision } from "../../src/core/decisions.js";
import { diffModels } from "../../src/core/diff.js";
import { Drafts, registerDraftHooks } from "../../src/core/drafts.js";
import { GitModels } from "../../src/core/git.js";
import { gitPlace, isRefused } from "../../src/core/gitPlace.js";
import { acceptPrograms, programsOf } from "../../src/core/gitPrograms.js";
import { commitForRole } from "../../src/core/history.js";
import { updateElement } from "../../src/core/modelEdits.js";
import { Project } from "../../src/core/project.js";
import { presetRoles, projectScopes, saveRoles } from "../../src/core/roles.js";
import { standIn } from "../../src/core/seenDrafts.js";
import { setRole, usersPath } from "../../src/core/users.js";
import { sightOf } from "../../src/core/visibleModel.js";
import { allViews } from "../../src/core/workspace.js";
import { reviewHooks } from "../../src/import/review.js";
import { createHubApp, initHub, servedProjects } from "../../src/server/hub.js";
import { HIDDEN_COMMIT, HIDDEN_DRAFT, NEEDS_WHOLE, PARTS_HIDDEN } from "../../src/shared/hidingWords.js";
import { PROJECT_PERMISSIONS, type RoleDef } from "../../src/shared/permissions.js";
import type { DraftInfo } from "../../src/shared/types.js";
import { git, head, hook, initRepo, message, ownGitWorld } from "./commitFixture.js";
import { Client, client, ok, tmpDir, writeTestUsers, type Res } from "./helpers.js";
import { byHand, modelFiles, SECRET, shop } from "./visibleFixture.js";

ownGitWorld();

const role = (id: string, permissions: readonly RoleDef["permissions"][number][], ...cannotSee: string[]): RoleDef => ({
  id,
  name: id,
  permissions: [...permissions],
  defaultLens: "architect",
  cannotSee,
});
/** A guest and a reader do not see the vault of the shop; the reader may change drafts and main, and apply nothing. An outsider sees the vault, and not its api. */
const ROLES = [
  ...presetRoles(),
  role("guest", PROJECT_PERMISSIONS, "Access: Secret"),
  role(
    "reader",
    PROJECT_PERMISSIONS.filter((p) => p !== "draft.apply"),
    "Access: Secret",
  ),
  role("outsider", PROJECT_PERMISSIONS, "Access: Open"),
];
const USERS = [
  { name: "ada", role: "architect" },
  { name: "gina", role: "guest" },
  { name: "rita", role: "reader" },
  { name: "olga", role: "outsider" },
];

/** The shop with sign-in on: ada sees everything, gina does not see the vault. */
async function place(change?: Parameters<typeof shop>[0]) {
  const project = shop(change);
  const dir = project.root;
  saveRoles(dir, ROLES, null);
  const c = client(dir, { users: USERS });
  const [ada, gina, rita, olga] = [await c.as("ada"), await c.as("gina"), await c.as("rita"), await c.as("olga")];
  const draft = async (who: Client, title: string, more: object = {}): Promise<{ id: string; ada: Client; gina: Client }> => {
    const { id } = await ok(who.post("/api/drafts", { title, ...more }));
    return { id, ada: ada.at(`draft:${id}`), gina: gina.at(`draft:${id}`) };
  };
  const main = path.join(dir, "architecture");
  /** What gina calls a draft that touches a hidden part. */
  const known = (id: string): string => standIn(main, id);
  const listed = async (who: Client, id: string): Promise<DraftInfo> => (await ok(who.get("/api/state"))).drafts.find((d: DraftInfo) => [id, known(id)].includes(d.id));
  /** Every file of the model folder, to see that nothing was written. */
  const files = (): Record<string, string> => Object.fromEntries(everyFile(main));
  return { dir, main, ada, gina, rita, olga, draft, known, listed, files };
}

function* everyFile(dir: string, prefix = ""): Generator<[string, string]> {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory()) yield* everyFile(path.join(dir, e.name), `${prefix}${e.name}/`);
    else yield [`${prefix}${e.name}`, fs.readFileSync(path.join(dir, e.name), "base64")];
  }
}

/** No word of the vault: its ID, its name, its parts, its files, its notes, what is decided about it, and the flow that only it has. */
function saysNothing(text: string, what = ""): void {
  expect(text, what).not.toMatch(/vault|The keys|--keys|keys--|"keys"|lib\/keys|src\/sign|Unlock|Lose the/i);
}
function refused(r: Res, status = 422, sentence = PARTS_HIDDEN): void {
  expect(r.status, r.text).toBe(status);
  expect(r.json()).toEqual({ detail: sentence });
}
/** The hidden part of main, as the files have it: the vault and its keys with their lines, and what is decided about them. */
function vaultOf(dir: string): string {
  const files = new Map(modelFiles(path.join(dir, "architecture")));
  const shopUnits = JSON.parse(files.get("workspace.json")!).model.softwareSystems[0].containers as { id: string; components?: { relationships?: { destinationId: string }[] }[] }[];
  const lines = shopUnits.flatMap((c) => (c.components ?? []).flatMap((x) => (x.relationships ?? []).filter((r) => ["vault", "keys"].includes(r.destinationId))));
  return JSON.stringify([shopUnits.find((c) => c.id === "vault"), lines, [...files].filter(([, text]) => /^affects: .*(vault|keys)/m.test(text))]);
}

/** A git repository in a folder; `commit` commits everything there and gives the hash. */
function repository(root: string): { git: (...args: string[]) => string; commit: (subject: string) => string } {
  const git = (...args: string[]): string => execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...args], { cwd: root, encoding: "utf-8" });
  git("init", "-q", "-b", "main");
  return {
    git,
    commit: (subject) => {
      git("add", "-A");
      git("commit", "-q", "--allow-empty", "-m", subject);
      return git("rev-parse", "HEAD").trim();
    },
  };
}

const writes = (root: string, rel: string, text: string): void => {
  fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
  fs.writeFileSync(path.join(root, rel), text);
};

describe("which commits touch a part that a person cannot see (commitForRole)", () => {
  const place = () => {
    const project = shop();
    const { root } = project;
    const { commit, git } = repository(root);
    const first = commit("Everything");
    const models = new GitModels(project.dir);
    const partial = (sha: string, p: Project = project, codeDir: string | null = null) => commitForRole(models, sha, sightOf(p, SECRET), codeDir).partial;
    return { project, root, commit, git, first, partial, models };
  };

  it("by the model: a hidden part, a line to one, a flow over one, a decision about one, and nothing else", () => {
    const { project, commit, partial, first } = place();
    expect(partial(first)).toBe(true);
    const make = (subject: string, fn: Parameters<Project["edit"]>[0]): string => {
      project.edit(fn);
      return commit(subject);
    };
    const el = (ws: any, id: string) => ws.model.softwareSystems[0].containers.find((c: any) => c.id === id);
    const page = make("page", (ws) => (el(ws, "web").description = "The page"));
    const decided = make("decided", (_ws, _sc, d) => (d.find((x) => x.id === "0004")!.context = "Smaller"));
    const vault = make("vault", (ws) => (el(ws, "vault").description = "Locks"));
    const both = make("both", (ws) => ((el(ws, "vault").description = "More locks"), (el(ws, "web").description = "A page")));
    const line = make("line", (ws) => (el(ws, "api").components[0].relationships.find((r: any) => r.destinationId === "vault").description = "Opens"));
    const about = make("about", (_ws, _sc, d) => (d.find((x) => x.id === "0002")!.context = "It must"));
    const opened = make("opened", (ws) => delete el(ws, "vault").properties["dp.tag.Access"]);
    const loose = make("loose", (ws) => (el(ws, "vault").description = "Now without the tag"));
    const again = make("again", (ws) => (el(ws, "vault").properties["dp.tag.Access"] = "Secret"));
    // `loose` changed it while it had no tag: main hides it now, so it counts.
    expect([page, decided, vault, both, line, about, opened, loose, again].map((sha) => partial(sha))).toEqual([false, false, true, true, true, true, true, true, true]);
  });

  it("the answer follows main: what main hides later, it hides in the old commits too", () => {
    const { project, commit, partial } = place();
    project.edit((ws) => (ws.model.softwareSystems[1]!.description = "Money"));
    const bank = commit("bank");
    expect(partial(bank)).toBe(false);
    project.edit((ws) => (ws.model.softwareSystems[1]!.properties = { "dp.tag.Access": "Secret" }));
    expect(partial(bank)).toBe(true);
  });

  it("by what is beside the model: a draft, a comment, a checklist item, the lists of the roles, and what dp cannot judge", async () => {
    const { root, commit, partial } = place();
    const c = client(root);
    const after = async (subject: string, work: () => Promise<unknown>): Promise<boolean> => {
      await work();
      return partial(commit(subject));
    };
    const { id } = await ok(c.post("/api/drafts", { title: "Open" }));
    expect(partial(commit("a draft of the visible"))).toBe(false);
    expect(await after("web", () => ok(c.at(`draft:${id}`).patch("/api/elements/web", { description: "x" })))).toBe(false);
    expect(await after("vault", () => ok(c.at(`draft:${id}`).patch("/api/elements/vault", { description: "x" })))).toBe(true);
    // The draft goes: what it had changed counts still.
    expect(await after("gone", () => ok(c.delete(`/api/drafts/${id}`)))).toBe(true);
    const say = (target: object) => ok(c.post("/api/comments", { target, text: "Look", kind: "comment" }));
    expect(await after("about web", () => say({ type: "element", id: "web" }))).toBe(false);
    expect(await after("about the vault", () => say({ type: "element", id: "vault" }))).toBe(true);
    expect(await after("about its diagram", () => say({ type: "diagram", id: "components-vault" }))).toBe(true);
    expect(await after("about its flow", () => say({ type: "diagram", id: "flow-unlock" }))).toBe(true);
    expect(await after("about a flow", () => say({ type: "diagram", id: "flow-buy" }))).toBe(false);
    expect(await after("a task", () => ok(c.post("/api/checklist", { kind: "task", text: "Look", target: { type: "element", id: "keys" } })))).toBe(true);
    expect(await after("another", () => ok(c.post("/api/checklist", { kind: "task", text: "Look", target: { type: "element", id: "web" } })))).toBe(false);
    const alone = (rel: string, text: string): boolean => (writes(root, rel, text), partial(commit(rel)));
    expect(alone("architecture/roles.json", JSON.stringify({ roles: [{ id: "a", name: "A", permissions: ["open", "people.manage"], defaultLens: "architect", cannotSee: [] }] }))).toBe(false);
    expect(alone("architecture/roles.json", JSON.stringify({ roles: [{ id: "a", name: "A", permissions: ["open"], defaultLens: "architect", cannotSee: ["Access: Secret"] }] }))).toBe(true);
    expect(alone("architecture/reference/note.md", "# Note\n")).toBe(false);
    expect(alone("architecture/import/evidence.json", "{}")).toBe(true);
    expect(alone("architecture/attachments/" + "a".repeat(64) + ".txt", "x")).toBe(true);
    expect(alone("docs/other.md", "x")).toBe(false);
  });

  it("by the code: a file that only hidden parts hold, in the project's repository or in one of the code's own", () => {
    const { root, commit, partial, project } = place();
    const at = (rel: string): string => (writes(root, rel, "x"), commit(rel));
    const [open, closed, free] = [at("src/web/page.ts"), at("src/vault/keys.ts"), at("other/x.ts")];
    expect([open, closed, free].map((sha) => partial(sha, project, root))).toEqual([false, true, false]);
    const code = path.join(root, "code");
    fs.mkdirSync(code);
    const own = repository(code);
    const inCode = (rel: string): string => (writes(code, rel, "y"), own.commit(rel));
    const [a, b] = [inCode("src/web/page.ts"), inCode("src/vault/keys.ts")];
    expect([a, b].map((sha) => partial(sha, project, code))).toEqual([false, true]);
    // A commit that is in neither, or whose repository nobody named, says nothing: so it counts.
    expect(partial(a)).toBe(true);
    expect(partial("f".repeat(40), project, code)).toBe(true);
  });

  it("a commit that cannot be read, or whose model cannot be taken apart, counts", () => {
    const { project, commit, partial } = place();
    byHand(project, (ws) => ws.model.people.push({ ...ws.model.people[0] }));
    const twice = commit("twice");
    fs.writeFileSync(project.wsPath, "not a model");
    const broken = commit("broken");
    expect([twice, broken].map((sha) => partial(sha))).toEqual([true, true]);
  });
});

describe("the lists of drafts", () => {
  it("one that touches a hidden part has a fixed text and nothing a person wrote; any other is as it is, with counts of what the person sees", async () => {
    const { ada, draft, known, listed, gina } = await place();
    const details = { description: "Unlock it", branch: "vault-2", link: "https://example.com/vault" };
    const [locks, page] = [await draft(ada, "Turn the locks", { description: "Unlock it" }), await draft(ada, "The page", { description: "Nicer" })];
    await ok(ada.patch(`/api/drafts/${locks.id}`, details));
    expect(await listed(gina, locks.id)).toMatchObject({ title: "Turn the locks" }); // it touches nothing yet
    await ok(locks.ada.patch("/api/elements/vault", { description: "Better" }));
    await ok(page.ada.patch("/api/elements/web", { description: "Nicer" }));
    const all = await listed(ada, locks.id);
    expect(all).toMatchObject({ title: "Turn the locks", ...details, author: "ada", behind: 0, canDiscard: true });
    expect(all).not.toHaveProperty("partial");
    expect(await listed(gina, locks.id)).toEqual({ ...all, id: known(locks.id), title: HIDDEN_DRAFT, description: "", branch: "", link: "", partial: true, canDiscard: false });
    expect(await listed(gina, page.id)).toEqual(await listed(ada, page.id));

    // How far main moved from it: of what each of them sees.
    const behind = async (): Promise<number[]> => [(await listed(ada, page.id)).behind, (await listed(gina, page.id)).behind];
    await ok(ada.patch("/api/elements/vault", { description: "In main" }));
    expect(await behind()).toEqual([1, 0]);
    await ok(ada.patch("/api/elements/bank", { description: "In main" }));
    expect(await behind()).toEqual([2, 1]);
  });

  it("who asked first makes no difference, and what main hides later is hidden in an older draft", async () => {
    const { ada, gina, draft, listed } = await place();
    const { id, ada: inDraft } = await draft(ada, "The bank");
    await ok(inDraft.patch("/api/elements/bank", { description: "Ours" }));
    for (const who of [ada, gina, ada, gina]) expect((await listed(who, id)).title).toBe("The bank");
    await ok(ada.patch("/api/elements/bank", { tags: { Access: "Secret" } }));
    for (const [who, title] of [
      [ada, "The bank"],
      [gina, HIDDEN_DRAFT],
      [ada, "The bank"],
      [gina, HIDDEN_DRAFT],
    ] as const)
      expect((await listed(who, id)).title).toBe(title);
    await ok(ada.post("/api/undo"));
    expect((await listed(gina, id)).title).toBe("The bank");
  });

  it("two people with other rules each get their own answer", async () => {
    const { ada, gina, olga, draft, listed } = await place();
    const [locks, api] = [await draft(ada, "Turn the locks"), await draft(ada, "Another way in")];
    await ok(locks.ada.patch("/api/elements/vault", { description: "Better" }));
    await ok(api.ada.patch("/api/elements/api", { description: "Better" }));
    for (const who of [gina, olga, gina]) {
      const titles = [(await listed(who, locks.id)).title, (await listed(who, api.id)).title];
      expect(titles).toEqual(who === olga ? ["Turn the locks", HIDDEN_DRAFT] : [HIDDEN_DRAFT, "Another way in"]);
    }
  });

  it("a note on a flow of which nothing is left to see counts, as does a planned file of a hidden part, by its name or through a link", async () => {
    const { ada, gina, draft, listed, dir } = await place();
    const [note, plan, page, link] = [await draft(ada, "A note"), await draft(ada, "Code one"), await draft(ada, "Code two"), await draft(ada, "Code three")];
    await ok(note.ada.post("/api/diagrams/flow-unlock/stickies", { text: "Turn left", x: 1, y: 2 }));
    writes(dir, "src/vault/keys.ts", "old");
    writes(dir, "src/web/page.ts", "old");
    fs.symlinkSync("../vault/keys.ts", path.join(dir, "src/web/other.ts"));
    await ok(plan.ada.put("/api/code/file", { path: "src/vault/keys.ts", content: "new" }));
    await ok(plan.ada.put("/api/code/file", { path: "src/web/page.ts", content: "new" }));
    await ok(page.ada.put("/api/code/file", { path: "src/web/page.ts", content: "new" }));
    expect(await listed(gina, note.id)).toMatchObject({ title: HIDDEN_DRAFT, partial: true });
    expect(await listed(ada, plan.id)).toMatchObject({ title: "Code one", plannedFiles: 2 });
    expect(await listed(gina, plan.id)).toMatchObject({ title: HIDDEN_DRAFT, plannedFiles: 1 });
    expect(await listed(gina, page.id)).toMatchObject({ title: "Code two", plannedFiles: 1 });
    // A plan for a path that is a link is a plan for the file it leads to.
    fs.mkdirSync(path.join(dir, "architecture/drafts", link.id, "code"), { recursive: true });
    writes(dir, `architecture/drafts/${link.id}/code.json`, fs.readFileSync(path.join(dir, `architecture/drafts/${page.id}/code.json`), "utf-8").replaceAll("page.ts", "other.ts"));
    writes(dir, `architecture/drafts/${link.id}/code/src/web/other.ts`, "new");
    expect(await listed(ada, link.id)).toMatchObject({ title: "Code three", plannedFiles: 1 });
    expect(await listed(gina, link.id)).toMatchObject({ title: HIDDEN_DRAFT, plannedFiles: 0 });
  });

  it("a draft that cannot be compared is as one that touches a hidden part", async () => {
    const { ada, gina, draft, listed, main } = await place();
    const { id } = await draft(ada, "No base");
    fs.rmSync(path.join(main, "drafts", id, "base"), { recursive: true });
    expect(await listed(gina, id)).toMatchObject({ title: HIDDEN_DRAFT, behind: 0, partial: true });
    expect(await listed(ada, id)).toMatchObject({ title: "No base" });
  });
});

/** Another program writes a decision about the vault into main, with a number that a draft gave to one of its own. */
function hiddenDecision(main: string, number: string): void {
  const text = fs.readFileSync(path.join(main, "decisions", "0002-lock-the-vault.md"), "utf-8");
  fs.writeFileSync(path.join(main, "decisions", `${number}-lock-it-twice.md`), text.replace("Lock the vault", "Lock it twice").replace(/^supersedes:.*\n/m, ""));
}

/** A new part of the shop. */
const container = { kind: "container", parentId: "shop" };

describe("the coding plan of a draft", () => {
  it("has the visible items and the open planned files only, checked against the open files only", async () => {
    const { ada, gina, draft, known, dir } = await place();
    writes(dir, "src/vault/keys.ts", "old");
    writes(dir, "src/web/page.ts", "old");
    writes(dir, "lib/new.ts", "x");
    const { id, ada: inDraft } = await draft(ada, "Two parts");
    await ok(inDraft.patch("/api/elements/vault", { description: "Better" }));
    await ok(inDraft.patch("/api/elements/web", { description: "Nicer", codePaths: ["src/web", "lib/new.ts", "lib/keys"] }));
    for (const file of ["src/vault/keys.ts", "src/web/page.ts"]) await ok(inDraft.put("/api/code/file", { path: file, content: "new" }));
    const plan = (who: Client, against = "disk"): Promise<Res> => who.get(`/api/drafts/${who === ada ? id : known(id)}/plan?against=${against}`);
    const [all, seen] = [await plan(ada), await plan(gina)];
    expect(all.text).toContain("src/vault/keys.ts");
    expect(seen.status, seen.text).toBe(200);
    saysNothing(seen.text.replaceAll('"lib/keys"', "")); // web says itself that it has this folder
    expect(seen.json()).toMatchObject({ draftId: known(id), title: HIDDEN_DRAFT, description: "", author: "ada" });
    expect(seen.json().markdown).toContain(HIDDEN_DRAFT);
    expect(seen.json().markdown).toContain("The web");
    expect(seen.text).toContain("src/web/page.ts");
    expect(seen.text).toContain("Nicer");
    // A path of the page that is a link to a closed file: whether that is there is not told.
    fs.symlinkSync("../vault/keys.ts", path.join(dir, "src/web/other.ts"));
    await ok(inDraft.patch("/api/elements/web", { codePaths: ["src/web/other.ts"] }));
    const status = (r: Res): string[] => r.json().items.flatMap((i: any) => (JSON.stringify(i).includes("other.ts") ? [i.status] : []));
    expect([status(await plan(ada)), status(await plan(gina))]).toEqual([["done"], ["open"]]);
    refused(await plan(gina, "nowhere"), 422, 'Check against "disk" or "ref:<branch>".');
  });

  it("of a draft that touches nothing hidden is the same for everybody", async () => {
    const { ada, gina, draft } = await place();
    const { id, ada: inDraft } = await draft(ada, "The page");
    await ok(inDraft.patch("/api/elements/web", { description: "Nicer" }));
    // But for the version, which is a hash of all that each of them sees of the draft (edits-route.test.ts).
    const plan = async (who: Client, query: string) => {
      const { version, ...rest } = await ok(who.get(`/api/drafts/${id}/plan${query}`));
      expect(version).toMatch(/^[0-9a-f]{16}$/);
      return rest;
    };
    for (const query of ["", "?against=disk"]) expect(await plan(gina, query)).toEqual(await plan(ada, query));
  });
});

describe("applying a draft", () => {
  it("one with visible changes only is applied, and main keeps every hidden part", async () => {
    const { ada, gina, draft, main, dir } = await place();
    const { id, gina: inDraft } = await draft(gina, "The page");
    await ok(inDraft.patch("/api/elements/web", { description: "Nicer" }));
    await ok(inDraft.post("/api/elements", { ...container, name: "Search" }));
    const decided = await ok(inDraft.post("/api/decisions", { title: "Search it", affects: ["web"] }));
    await ok(ada.patch("/api/elements/vault", { description: "Changed since" }));
    hiddenDecision(main, decided.id);
    const before = vaultOf(dir);
    const preview = await gina.get(`/api/drafts/${id}/apply-preview`);
    saysNothing(preview.text);
    expect(preview.json()).toMatchObject({ conflicts: [], threads: [], changes: { summary: { changed: 1 } } });
    // They are not told what has the number by now, only that theirs gets another.
    expect(preview.json().renumbered).toEqual([{ from: decided.id, to: "0007", title: "Search it" }]);
    const done = await gina.post(`/api/drafts/${id}/apply`);
    saysNothing(done.text);
    expect(done.json()).toMatchObject({ ok: true, kept: false, held: 0, notes: [], renumbered: [{ to: "0007" }] });
    expect(vaultOf(dir)).toBe(before);
    const files = new Map(modelFiles(main));
    expect(files.get("workspace.json")).toContain("Nicer");
    expect(files.get("workspace.json")).toContain("Search");
    expect(fs.existsSync(path.join(main, "drafts", id))).toBe(false);
  });

  it("their own with a new flow and a new diagram is theirs to apply and to update, whatever numbers the diagrams get", async () => {
    for (const moves of [false, true]) {
      const { ada, gina, draft, dir } = await place();
      const { id, gina: hers } = await draft(gina, "Plan");
      await ok(hers.post("/api/flows", { title: "Return" }));
      await ok(hers.post("/api/elements", { kind: "container", parentId: "bank", name: "Desk" })); // the bank's own diagram comes with it
      if (moves) await ok(ada.post("/api/flows", { title: "Refund" }));
      if (moves) await ok(gina.post(`/api/drafts/${id}/rebase`, { choices: [] }));
      await ok(gina.post(`/api/drafts/${id}/apply`, {}));
      const { workspace } = new Project(dir);
      const keys = allViews(workspace).map((v) => v.key);
      expect(keys).toEqual(expect.arrayContaining(["flow-return", "containers-bank", ...(moves ? ["flow-refund"] : [])]));
    }
  });

  it("a decision in their own draft is theirs to apply, also where a hidden one stands between two that everybody sees", async () => {
    // 0006 replaces the hidden 0002, which replaced 0001: dp works out what replaced 0001 again at the next change of a decision.
    const { gina, draft, listed } = await place((_ws, _sc, d) => createDecision(d, { title: "Move the vault", affects: ["web"], supersedes: ["0002"], status: "accepted" }));
    const { id, gina: hers } = await draft(gina, "Plan");
    await ok(hers.post("/api/decisions", { title: "Write it down", affects: ["web"] }));
    expect(await listed(gina, id)).toMatchObject({ id, title: "Plan" });
    await ok(gina.post(`/api/drafts/${id}/apply`, {}));
    expect((await ok(gina.get("/api/decisions"))).map((d: { title: string }) => d.title)).toContain("Write it down");
  });

  it("one that changes a hidden part is refused with one sentence, whether or not something else conflicts, and writes nothing", async () => {
    const { ada, gina, draft, known, files } = await place();
    const { id: real, ada: inDraft } = await draft(ada, "Turn the locks");
    const id = known(real);
    await ok(inDraft.patch("/api/elements/vault", { description: "Better" }));
    await ok(inDraft.patch("/api/elements/web", { description: "Nicer" }));
    const look = async (): Promise<any> => {
      const r = await gina.get(`/api/drafts/${id}/apply-preview`);
      expect(r.status, r.text).toBe(200);
      saysNothing(r.text);
      return r.json();
    };
    expect(await look()).toMatchObject({ conflicts: [{ label: "Draft", reason: PARTS_HIDDEN }], threads: [], changes: { summary: { changed: 1 } } });
    const before = files();
    refused(await gina.post(`/api/drafts/${id}/apply`));
    expect(files()).toEqual(before);
    await ok(ada.patch("/api/elements/web", { description: "Main's own" }));
    expect((await look()).conflicts).toEqual([expect.objectContaining({ label: 'Container "The web"' }), { label: "Draft", reason: PARTS_HIDDEN }]);
    const then = files();
    refused(await gina.post(`/api/drafts/${id}/apply`));
    expect(files()).toEqual(then);
  });

  /** Each leaves a draft that touches a part which one of its versions hides, though not every one of them does. */
  const HIDDEN_SOMEWHERE: Record<string, (ada: Client, inDraft: Client) => Promise<unknown>> = {
    "takes the tag off a hidden part": (_ada, d) => ok(d.patch("/api/elements/vault", { tags: { Access: "Open" } })),
    "takes a part out of the hidden one": (_ada, d) => ok(d.post("/api/elements/keys/move", { parentId: "web" })),
    "changes a part that main hides since": async (ada, d) => {
      await ok(d.patch("/api/elements/bank", { description: "Money" }));
      await ok(ada.patch("/api/elements/bank", { tags: { Access: "Secret" } }));
    },
    "changes a hidden part that main opened since": async (ada, d) => {
      await ok(d.patch("/api/elements/vault", { description: "Better" }));
      await ok(ada.patch("/api/elements/vault", { tags: { Access: "Open" } }));
    },
  };
  it.each(Object.keys(HIDDEN_SOMEWHERE))("one that %s is theirs to look at only", async (what) => {
    const { ada, gina, draft, known, files, listed } = await place();
    const { id: real, ada: inDraft } = await draft(ada, "Turn the locks");
    const id = known(real);
    await HIDDEN_SOMEWHERE[what]!(ada, inDraft);
    expect(await listed(gina, real)).toMatchObject({ id, title: HIDDEN_DRAFT, partial: true });
    const before = files();
    const answers = [await gina.get(`/api/drafts/${id}/apply-preview`), await gina.post(`/api/drafts/${id}/rebase-preview`), await gina.get(`/api/drafts/${id}/plan`)];
    for (const r of answers) {
      expect(r.status, r.text).toBe(200);
      if (!what.endsWith("since")) saysNothing(r.text);
      expect(r.text).not.toMatch(/locks|Better|Money/);
    }
    for (const r of [await gina.post(`/api/drafts/${id}/apply`), await gina.post(`/api/drafts/${id}/rebase`), await gina.delete(`/api/drafts/${id}`)]) refused(r);
    expect(files()).toEqual(before);
  });

  it("a conflict about something they see is told, with nothing of the rest; a person who sees all gets what they always got", async () => {
    const { ada, gina, draft, files } = await place();
    const { id, gina: inDraft } = await draft(gina, "The page");
    await ok(inDraft.patch("/api/elements/web", { description: "Nicer" }));
    await ok(ada.patch("/api/elements/web", { description: "Main's own" }));
    await ok(ada.patch("/api/elements/vault", { description: "Main's too" }));
    const before = files();
    const r = await gina.post(`/api/drafts/${id}/apply`);
    expect(r.status, r.text).toBe(409);
    saysNothing(r.text);
    expect(r.json().conflicts).toEqual([expect.objectContaining({ label: 'Container "The web"' })]);
    expect((await ada.post(`/api/drafts/${id}/apply`)).json()).toEqual(r.json());
    expect(files()).toEqual(before);
  });

  it("what main can only become by touching a hidden part is refused without naming it", async () => {
    // Main has a hidden line to what the draft takes out.
    const one = await place();
    await ok(one.ada.post("/api/elements", { kind: "softwareSystem", name: "Post", id: "post" }));
    const post = await one.draft(one.gina, "No post");
    await ok(post.gina.delete("/api/elements/post"));
    await ok(one.ada.post("/api/relationships", { sourceId: "keys", destinationId: "post", description: "Sends" }));
    const before = one.files();
    const look = await one.gina.get(`/api/drafts/${post.id}/apply-preview`);
    saysNothing(look.text);
    expect(look.json().conflicts).toEqual([{ label: "Draft", reason: PARTS_HIDDEN }]);
    refused(await one.gina.post(`/api/drafts/${post.id}/apply`));
    expect(one.files()).toEqual(before);
    expect((await one.ada.post(`/api/drafts/${post.id}/apply`)).status).toBe(409);

    // A name that something hidden in main has by now.
    const two = await place();
    const safe = await two.draft(two.gina, "A safe");
    await ok(safe.gina.post("/api/elements", { ...container, name: "Safe" }));
    const { id: deep } = await ok(two.ada.post("/api/elements", { ...container, name: "Safe" }));
    await ok(two.ada.patch(`/api/elements/${deep}`, { tags: { Access: "Secret" } }));
    const then = two.files();
    refused(await two.gina.post(`/api/drafts/${safe.id}/apply`));
    expect(two.files()).toEqual(then);
  });

  it("the open code files are written; a closed one refuses the apply, with the code and without it, by its path or through a link", async () => {
    const { ada, gina, draft, known, files, dir } = await place();
    writes(dir, "src/vault/keys.ts", "old");
    writes(dir, "src/web/page.ts", "old");
    const code = (rel: string): string => fs.readFileSync(path.join(dir, rel), "utf-8");
    const open = await draft(gina, "The page");
    await ok(open.gina.put("/api/code/file", { path: "src/web/page.ts", content: "new" }));
    expect((await ok(gina.get(`/api/drafts/${open.id}/apply-preview`))).code).toEqual([{ path: "src/web/page.ts", change: "changed" }]);
    await ok(gina.post(`/api/drafts/${open.id}/apply`));
    expect(code("src/web/page.ts")).toBe("new");

    fs.symlinkSync("../vault/keys.ts", path.join(dir, "src/web/other.ts"));
    for (const rel of ["src/vault/keys.ts", "src/web/other.ts"]) {
      const closed = await draft(ada, `Code of ${rel}`);
      await ok(closed.ada.patch("/api/elements/web", { description: "Nicer" }));
      await ok(closed.ada.put("/api/code/file", { path: "src/web/page.ts", content: "newer" }));
      const plan = path.join(dir, "architecture/drafts", closed.id);
      writes(plan, "code.json", fs.readFileSync(path.join(plan, "code.json"), "utf-8").replaceAll("src/web/page.ts", rel));
      writes(plan, `code/${rel}`, "newer");
      const before = files();
      for (const query of ["", "?code=0"]) {
        const look = await gina.get(`/api/drafts/${known(closed.id)}/apply-preview${query}`);
        saysNothing(look.text, rel);
        expect(look.text).not.toContain(rel);
        expect(look.json()).toMatchObject({ code: [], conflicts: [{ label: "Draft", reason: PARTS_HIDDEN }] });
      }
      for (const how of [{}, { code: false }]) refused(await gina.post(`/api/drafts/${known(closed.id)}/apply`, how));
      expect(files()).toEqual(before);
      expect([code("src/vault/keys.ts"), code("src/web/page.ts")]).toEqual(["old", "new"]);
    }
  });

  it("the comments it offers to delete are those about what they see; naming another says no more than an invented one", async () => {
    const { ada, gina, draft, dir } = await place();
    await ok(ada.post("/api/elements", { kind: "softwareSystem", name: "Post" }));
    const say = async (who: Client, type: string, id: string): Promise<string> => (await ok(who.post("/api/comments", { target: { type, id }, text: `About ${id}`, kind: "comment" }))).id;
    const [mine, theirs, hidden] = [await say(gina, "element", "post"), await say(ada, "element", "post"), await say(ada, "element", "vault")];
    const { id, gina: inDraft } = await draft(gina, "No post");
    await ok(inDraft.delete("/api/elements/post"));
    const look = await gina.get(`/api/drafts/${id}/apply-preview`);
    saysNothing(look.text);
    expect(
      look
        .json()
        .threads.map((t: any) => t.id)
        .sort(),
    ).toEqual([mine, theirs].sort());
    const done = await gina.post(`/api/drafts/${id}/apply`, { deleteThreads: [mine, hidden, "no-such-comment"] });
    saysNothing(done.text);
    expect(done.json().threadsDeleted).toEqual([mine]);
    const why = new Map(done.json().threadsKept.map((t: any) => [t.id, t.reason]));
    expect(why.get(hidden)).toBe(why.get("no-such-comment"));
    expect(fs.existsSync(path.join(dir, "architecture/comments", `${hidden}.json`))).toBe(true);
  });

  it("what other parts of dp say about an apply is told to those who see everything", () => {
    for (const rule of [null, SECRET]) {
      const main = shop();
      const drafts = new Drafts(main);
      drafts.afterApply.push(({ changes }) => `The vault is as it was; ${changes.summary.changed} changed.`);
      const id = drafts.create("The page");
      drafts.get(id).edit((ws, sc) => updateElement(ws, sc, "web", { description: "Nicer" }));
      expect(drafts.applyAndReport(id, { sight: rule && sightOf(main, rule) }).notes).toEqual(rule ? [] : ["The vault is as it was; 1 changed."]);
    }
  });

  it("an import with items that wait in its review is not for them to apply", async () => {
    const { ada, gina, draft, files } = await place();
    const { id, ada: inDraft } = await draft(ada, "An import");
    await ok(inDraft.patch("/api/elements/web", { description: "Nicer" }));
    await ok(inDraft.patch("/api/elements/bank", { description: "Money" }));
    try {
      registerDraftHooks({ applyGuard: () => ({ items: new Map([["bank", ["el:bank"]]]), accepted: ["el:web"] }) });
      expect((await ok(gina.get(`/api/drafts/${id}/apply-preview`))).conflicts).toEqual([{ label: "Draft", reason: NEEDS_WHOLE }]);
      const before = files();
      const r = await gina.post(`/api/drafts/${id}/apply`);
      expect([r.status, r.json().conflicts]).toEqual([409, [{ label: "Draft", reason: NEEDS_WHOLE }]]);
      expect(files()).toEqual(before);
      expect(await ok(ada.post(`/api/drafts/${id}/apply`))).toMatchObject({ kept: true, held: 1 });
    } finally {
      registerDraftHooks(reviewHooks);
    }
  });
});

describe("updating a draft from main", () => {
  it("takes over what is new in main, the hidden parts too, and tells of the visible ones only", async () => {
    const { ada, gina, draft, main, dir } = await place();
    const { id, gina: inDraft } = await draft(gina, "The page");
    await ok(inDraft.patch("/api/elements/web", { description: "Nicer" }));
    await ok(ada.patch("/api/elements/vault", { description: "Changed since" }));
    await ok(ada.patch("/api/elements/bank", { description: "Money" }));
    const look = await gina.post(`/api/drafts/${id}/rebase-preview`);
    saysNothing(look.text);
    expect(look.json()).toMatchObject({ behind: 1, mainChanged: true, open: 0, changes: { summary: { changed: 1 } } });
    const before = vaultOf(dir);
    const done = await gina.post(`/api/drafts/${id}/rebase`);
    saysNothing(done.text);
    expect(done.json()).toMatchObject({ ok: true });
    expect(vaultOf(dir)).toBe(before);
    const stored = fs.readFileSync(path.join(main, "drafts", id, "workspace.json"), "utf-8");
    for (const word of ["Changed since", "Money", "Nicer"]) expect(stored).toContain(word);
    expect(fs.readFileSync(path.join(main, "drafts", id, "base", "workspace.json"), "utf-8")).toBe(fs.readFileSync(path.join(main, "workspace.json"), "utf-8"));
  });

  it("a decision of theirs whose number a hidden one has by now gets another", async () => {
    const { ada, gina, draft, main } = await place();
    const { id, gina: inDraft } = await draft(gina, "The page");
    const decided = await ok(inDraft.post("/api/decisions", { title: "Search it", affects: ["web"] }));
    await ok(ada.patch("/api/elements/bank", { description: "Money" }));
    hiddenDecision(main, decided.id);
    for (const what of ["rebase-preview", "rebase"]) {
      const r = await gina.post(`/api/drafts/${id}/${what}`);
      saysNothing(r.text, what);
      expect(r.json().renumbered, what).toEqual([{ from: decided.id, to: "0007", title: "Search it" }]);
    }
    expect(fs.readdirSync(path.join(main, "drafts", id, "decisions")).filter((f) => /^000[67]/.test(f))).toEqual([`${decided.id}-lock-it-twice.md`, "0007-search-it.md"]);
  });

  it.each([
    ["sees everything", null],
    ["does not", SECRET],
  ])("what another program writes to main meanwhile is not taken for a change of the draft, for a person who %s", (_who, rule) => {
    const p = shop();
    const drafts = new Drafts(p);
    const id = drafts.create("Mine");
    drafts.get(id).edit((ws, sc) => void updateElement(ws, sc, "web", { notes: "mine" }));
    p.edit((ws, sc) => void updateElement(ws, sc, "page", { description: "Main moved" }));
    // The plan of the update asks for the numbers of the decisions between its two looks at main.
    const numbers = drafts.decisionNumbers.bind(drafts);
    const asked = vi.spyOn(drafts, "decisionNumbers").mockImplementationOnce((...args) => {
      new Project(p.root).edit((ws, sc) => void updateElement(ws, sc, "customer", { description: "Meanwhile" }));
      return numbers(...args);
    });
    drafts.rebase(id, [], rule && sightOf(p, rule));
    expect(asked).toHaveBeenCalled();
    expect(diffModels(drafts.base(id), drafts.get(id), "base").elements.map((e) => e.id)).toEqual(["web"]);
  });

  it("when only hidden parts changed there is nothing to update", async () => {
    const { ada, gina, draft, files } = await place();
    const { id } = await draft(gina, "The page");
    await ok(ada.patch("/api/elements/vault", { description: "Changed since" }));
    expect(await ok(gina.post(`/api/drafts/${id}/rebase-preview`))).toMatchObject({ behind: 0, mainChanged: false, rows: [], open: 0 });
    const before = files();
    const r = await gina.post(`/api/drafts/${id}/rebase`);
    expect(r.status).toBe(422);
    expect(r.text).toContain("nothing to update");
    expect(files()).toEqual(before);
  });

  it("an open row is told with its two sides; the answer of the update says it again, and takes the choice", async () => {
    const { ada, gina, draft, files } = await place();
    const { id, gina: inDraft } = await draft(gina, "The page");
    await ok(inDraft.patch("/api/elements/web", { description: "Nicer" }));
    await ok(ada.patch("/api/elements/web", { description: "Main's own" }));
    await ok(ada.patch("/api/elements/vault", { description: "Changed since" }));
    const before = files();
    const r = await gina.post(`/api/drafts/${id}/rebase`);
    expect(r.status, r.text).toBe(409);
    saysNothing(r.text);
    const [row, ...more] = r.json().rebase.rows;
    expect(more).toEqual([]);
    expect(row).toMatchObject({ label: 'Container "The web"', open: true });
    expect(files()).toEqual(before);
    // A key of something hidden and one that is made up are the same: choices that nothing asks for.
    for (const key of ["el:vault", "el:made-up"]) {
      const choices = [
        { key: row.key, take: "main", of: row.of },
        { key, take: "main", of: "x" },
      ];
      for (const what of ["rebase-preview", "rebase"]) {
        const no = await gina.post(`/api/drafts/${id}/${what}`, { choices });
        expect([no.status, no.json().detail]).toEqual([422, `There is nothing to choose for "${key}": neither main nor the draft changed it.`]);
      }
    }
    expect(files()).toEqual(before);
    await ok(gina.post(`/api/drafts/${id}/rebase`, { choices: [{ key: row.key, take: "main", of: row.of }] }));
  });

  it("of a draft that changes a hidden part is refused whole", async () => {
    const { ada, gina, draft, known, files } = await place();
    const { id, ada: inDraft } = await draft(ada, "Turn the locks");
    await ok(inDraft.patch("/api/elements/vault", { description: "Better" }));
    await ok(ada.patch("/api/elements/bank", { description: "Money" }));
    const look = await gina.post(`/api/drafts/${known(id)}/rebase-preview`);
    saysNothing(look.text);
    expect(look.json()).toMatchObject({ open: 1, changes: null, notes: [], rows: [{ key: "", label: "Draft", reasons: [PARTS_HIDDEN], main: null, draft: null, options: [] }] });
    const before = files();
    refused(await gina.post(`/api/drafts/${known(id)}/rebase`));
    expect(files()).toEqual(before);
    await ok(ada.post(`/api/drafts/${id}/rebase`));
  });

  it("a file in the draft that is a link is not named", async () => {
    const { ada, gina, draft, main } = await place();
    const { id } = await draft(gina, "The page");
    await ok(ada.patch("/api/elements/bank", { description: "Money" }));
    fs.symlinkSync(path.join(main, "elsewhere.txt"), path.join(main, "drafts", id, "decisions", "more-on-the-vault.txt"));
    const [all, seen] = [await ada.post(`/api/drafts/${id}/rebase`), await gina.post(`/api/drafts/${id}/rebase`)];
    expect([all.status, all.text]).toEqual([422, expect.stringContaining("more-on-the-vault.txt")]);
    refused(seen, 422, NEEDS_WHOLE);
  });
});

describe("making, renaming and discarding a draft", () => {
  it("a new draft is a whole copy of main, whoever makes it", async () => {
    const { gina, draft, main, listed } = await place();
    const { id } = await draft(gina, "Mine");
    const copy = (rel: string): string => fs.readFileSync(path.join(main, rel), "utf-8");
    for (const at of [`drafts/${id}`, `drafts/${id}/base`])
      for (const [file, text] of modelFiles(main).filter(([f]) => !f.startsWith("drafts/") && f !== "roles.json")) expect(copy(`${at}/${file}`), `${at}/${file}`).toBe(text);
    expect(await listed(gina, id)).toMatchObject({ title: "Mine", author: "gina", behind: 0 });
  });

  it("one that touches a hidden part is not theirs to rename or discard, and that it has a title is not told when they want it", async () => {
    const { ada, gina, draft, known, listed, files } = await place();
    const { id, ada: inDraft } = await draft(ada, "Turn the locks");
    const other = await draft(ada, "The page");
    await ok(inDraft.patch("/api/elements/vault", { description: "Better" }));
    const before = files();
    refused(await gina.delete(`/api/drafts/${known(id)}`));
    refused(await gina.patch(`/api/drafts/${known(id)}`, { description: "Mine now" }));
    const taken = await gina.post("/api/drafts", { title: "The page" });
    expect([taken.status, taken.json().detail]).toEqual([422, 'A draft named "The page" already exists.']);
    expect(files()).toEqual(before);
    for (const unknown of [await gina.delete("/api/drafts/no-such"), await gina.patch("/api/drafts/no-such", {})])
      expect([unknown.status, unknown.json()]).toEqual([404, { detail: 'No draft "no-such".' }]);
    // A title they are not told of is free, as one that nobody has, and the ID of theirs does not say that another one was there first.
    for (const title of ["Turn the locks", "Turn the page"]) {
      const { id: theirs } = await ok(gina.post("/api/drafts", { title }));
      expect(theirs).toMatch(new RegExp(`^${title.toLowerCase().replaceAll(" ", "-")}-[0-9a-f]{6}$`));
      expect(await listed(gina, theirs)).toMatchObject({ id: theirs, title, author: "gina" });
      await ok(gina.delete(`/api/drafts/${theirs}`));
      await ok(gina.patch(`/api/drafts/${other.id}`, { title }));
    }
    await ok(gina.patch(`/api/drafts/${other.id}`, { title: "A page" }));
    await ok(gina.delete(`/api/drafts/${other.id}`));
    await ok(ada.delete(`/api/drafts/${id}`));
  });
});

describe("undo and redo of an apply", () => {
  const all = ({ gina, ada, rita }: Awaited<ReturnType<typeof place>>) => ({ gina, ada, rita });
  /** Take away the copies of the drafts that were applied, as a person does who clears `.dp/`. */
  const noCopies = (dir: string): void => fs.rmSync(path.join(dir, ".dp/trash"), { recursive: true, force: true });

  it("one that touches nothing hidden is theirs to undo and to do again, with the draft by its name", async () => {
    const p = await place();
    const { gina, ada } = all(p);
    for (const [who, title] of [
      [gina, "Mine"],
      [ada, "Hers"],
    ] as const) {
      const { id, ada: inDraft } = await p.draft(who, title);
      await ok(inDraft.patch("/api/elements/web", { description: title }));
      await ok(who.post(`/api/drafts/${id}/apply`));
      const before = vaultOf(p.dir);
      const undone = await gina.post("/api/undo");
      saysNothing(undone.text);
      expect(undone.json()).toMatchObject({ ok: true, applied: { title, draft: "restored" } });
      expect(await p.listed(gina, id)).toMatchObject({ title });
      expect(await ok(gina.post("/api/redo"))).toMatchObject({ ok: true, applied: { title, draft: "removed" } });
      expect(await p.listed(gina, id)).toBeUndefined();
      expect(vaultOf(p.dir)).toBe(before);
    }
  });

  /** What a draft changes beside the page; none of it may be undone by one who does not see the vault. */
  const HIDDEN_CHANGES: Record<string, (inDraft: Client) => Promise<unknown>> = {
    "a hidden part": (d) => ok(d.patch("/api/elements/vault", { description: "Better" })),
    "a note on a flow of hidden steps only": (d) => ok(d.post("/api/diagrams/flow-unlock/stickies", { text: "Turn left", x: 1, y: 2 })),
    "a closed file": (d) => ok(d.put("/api/code/file", { path: "src/vault/keys.ts", content: "new" })),
    "a path that is a link to a closed file": (d) => ok(d.put("/api/code/file", { path: "src/web/other.ts", content: "new" })),
  };
  it.each(Object.keys(HIDDEN_CHANGES))("one that changes %s is refused in one sentence, and nothing changes", async (what) => {
    const { ada, gina, draft, files, dir } = await place();
    writes(dir, "src/vault/keys.ts", "old");
    fs.mkdirSync(path.join(dir, "src/web"));
    fs.symlinkSync("../vault/keys.ts", path.join(dir, "src/web/other.ts"));
    const now = (): unknown => [files(), fs.readFileSync(path.join(dir, "src/vault/keys.ts"), "utf-8")];
    const { id, ada: inDraft } = await draft(ada, "Turn the locks");
    await ok(inDraft.patch("/api/elements/web", { description: "Nicer" }));
    await HIDDEN_CHANGES[what]!(inDraft);
    await ok(ada.post(`/api/drafts/${id}/apply`));
    for (const way of ["undo", "redo"]) {
      const before = now();
      refused(await gina.post(`/api/${way}`));
      expect(now(), way).toEqual(before);
      await ok(ada.post(`/api/${way}`));
    }
  });

  it("when the draft does not come back, its name is not told, nor where its copy was, to one who does not see everything", async () => {
    const p = await place();
    const { gina, ada } = all(p);
    const { id, ada: inDraft } = await p.draft(ada, "Turn the locks");
    await ok(inDraft.patch("/api/elements/web", { description: "Nicer" }));
    await ok(ada.post(`/api/drafts/${id}/apply`));
    noCopies(p.dir);
    const undone = await gina.post("/api/undo");
    expect(undone.json()).toMatchObject({ ok: true, applied: { title: HIDDEN_DRAFT, draft: "missing" } });
    expect(undone.text).not.toContain("locks");
    expect(undone.json().applied.note).toContain("Someone who can see the whole project");
    const again = await gina.post("/api/redo");
    expect(again.text).not.toContain("locks");
    noCopies(p.dir);
    expect(await ok(ada.post("/api/undo"))).toMatchObject({ applied: { title: "Turn the locks" } });
  });

  it("whoever may not apply drafts is told that it is an apply, and the name only when they see everything", async () => {
    const p = await place();
    const { ada, rita } = all(p);
    const { id, ada: inDraft } = await p.draft(ada, "Turn the locks");
    await ok(inDraft.patch("/api/elements/web", { description: "Nicer" }));
    await ok(ada.post(`/api/drafts/${id}/apply`));
    const r = await rita.post("/api/undo");
    expect(r.status, r.text).toBe(403);
    expect(r.text).toContain("The last change on main is the apply of a draft.");
    expect(r.text).not.toContain("locks");
  });
});

describe("the commit after an apply", () => {
  async function committed() {
    const p = await place();
    initRepo(p.dir);
    git(p.dir, "add", "-A");
    git(p.dir, "commit", "-q", "-m", "first");
    setCommitsOnApply(p.dir, true);
    /** A draft about the page, made by one of them and ready to apply. */
    const ready = async (who: Client, title: string): Promise<string> => {
      const { id, ada } = await p.draft(who, title);
      await ok(ada.patch("/api/elements/web", { description: title }));
      return id;
    };
    return { ...p, ready };
  }

  it("holds the whole folder, and says to one with a rule that it was made, and no more", async () => {
    const { ada, gina, ready, dir } = await committed();
    await ok(ada.patch("/api/elements/vault", { description: "Not committed yet" }));
    const id = await ready(gina, "The page");
    const look = await gina.get(`/api/drafts/${id}/apply-preview`);
    expect(look.json().commit).toEqual({ branch: "main", refused: null });
    const done = await gina.post(`/api/drafts/${id}/apply`);
    saysNothing(done.text);
    expect(message(dir)).toContain("The page");
    expect(git(dir, "show", "HEAD:architecture/workspace.json")).toContain("Not committed yet");
    expect(done.json().commit).toEqual({ ok: true, commit: { sha: expect.any(String), subject: "", branch: "main", files: null, beside: [], besideTotal: 0, partial: true } });
    expect(head(dir).startsWith(done.json().commit.commit.sha)).toBe(true);
    const all = await ok(ada.post(`/api/drafts/${await ready(ada, "Again")}/apply`));
    expect(all.commit.commit).toMatchObject({ subject: expect.stringContaining("Again") });
    expect(all.commit.commit).not.toHaveProperty("partial");
    expect(all.commit.commit.files).toBeGreaterThan(0);
  });

  it("what stops it, before the apply and after it, is told to those who see everything", async () => {
    const { ada, gina, ready, dir } = await committed();
    git(dir, "checkout", "-q", "--detach");
    const id = await ready(gina, "The page");
    const ahead = async (who: Client) => (await ok(who.get(`/api/drafts/${id}/apply-preview`))).commit.refused;
    expect(await ahead(gina)).toBe("the project cannot be committed now. Someone who can see the whole project can find out why.");
    expect(await ahead(ada)).not.toContain("Someone who");
    const done = await ok(gina.post(`/api/drafts/${id}/apply`));
    expect(done.commit).toEqual({ ok: false, code: "detached", reason: "Someone who can see the whole project can find out why." });
    const all = await ok(ada.post(`/api/drafts/${await ready(ada, "Again")}/apply`));
    expect(all.commit).toMatchObject({ ok: false, code: "detached" });
    expect(all.commit.reason).not.toContain("Someone who");

    // And what a hook of the repository prints.
    git(dir, "checkout", "-q", "main");
    hook(dir, "pre-commit", "echo the vault is open; exit 1");
    // Accepted for whoever applies, not only for commits that are made on this computer.
    const place = gitPlace(dir);
    if (isRefused(place)) expect.fail(place.reason);
    const named = programsOf(place, (t) => t);
    if (!named || isRefused(named)) expect.fail("no programs");
    acceptPrograms(place, named.hash, true);
    const stopped = await gina.post(`/api/drafts/${await ready(gina, "Once more")}/apply`);
    saysNothing(stopped.text);
    expect(stopped.json().commit).toEqual({ ok: false, code: "hook", reason: "Someone who can see the whole project can find out why." });
    expect((await ada.post(`/api/drafts/${await ready(ada, "The last")}/apply`)).text).toContain("the vault is open");
  });
});

describe("the history", () => {
  /** Commit everything, each time a minute later: the list is by date. */
  const commits = (dir: string): ((subject: string) => void) => {
    let minute = 10;
    return (subject) => {
      git(dir, "add", "-A");
      git(dir, "commit", "-q", "-m", subject, "--date", `2026-12-01T12:${minute++}:00Z`);
    };
  };
  const subjects = (h: any): string[] => h.commits.map((c: any) => c.subject);

  it("each commit with what they see of it, and a fixed text for one that touches a hidden part", async () => {
    const { ada, gina, dir } = await place();
    initRepo(dir);
    const commit = commits(dir);
    commit("Everything, the vault too");
    await ok(ada.patch("/api/elements/web", { description: "Nicer" }));
    commit("The page is nicer");
    await ok(ada.patch("/api/elements/vault", { description: "Better" }));
    commit("Better locks");
    await ok(ada.patch("/api/elements/bank", { description: "Money" }));
    await ok(ada.patch("/api/elements/keys", { description: "Iron" }));
    commit("The bank and the keys");
    await ok(ada.patch("/api/elements/vault", { description: "Not committed" }));
    const look = async (who: Client): Promise<Res> => {
      const r = await who.get("/api/history");
      expect(r.status, r.text).toBe(200);
      return r;
    };
    // Whoever asks first, each gets their own.
    for (let i = 0; i < 2; i++) {
      const [seen, all] = [await look(gina), await look(ada)];
      saysNothing(seen.text);
      expect(seen.text).not.toMatch(/locks|Better|Iron/);
      expect(subjects(seen.json())).toEqual([HIDDEN_COMMIT, HIDDEN_COMMIT, "The page is nicer", HIDDEN_COMMIT]);
      expect(seen.json().commits.map((c: any) => c.partial ?? false)).toEqual([true, true, false, true]);
      expect(seen.json().commits[0].changes[0].items).toEqual([
        { id: "bank", type: "element", kind: "softwareSystem", name: "The bank", change: "changed", fields: ["Description"], homeKey: "landscape" },
      ]);
      expect(seen.json().commits[1].changes).toMatchObject([{ summary: { added: 0, changed: 0, removed: 0, layout: 0, code: 0 }, items: [] }]);
      expect(seen.json().commits[2].changes).toEqual(all.json().commits[2].changes);
      expect(seen.json().projects[0]).toMatchObject({ partial: true, uncommitted: { added: 0, changed: 0, removed: 0 } });
      expect(subjects(all.json())).toEqual(["The bank and the keys", "Better locks", "The page is nicer", "Everything, the vault too"]);
      expect(all.json().projects[0]).toMatchObject({ uncommitted: { changed: 1 } });
      expect(all.text).not.toContain("partial");
      expect(seen.json().commits.map((c: any) => [c.sha, c.date, c.author])).toEqual(all.json().commits.map((c: any) => [c.sha, c.date, c.author]));
    }
  });

  it("in a hub, by the rule of each project, asked for one or for all", async () => {
    const dir = tmpDir();
    initHub(dir, { name: "Hub" });
    const whole = shop();
    for (const id of ["shop", "open"]) fs.cpSync(whole.root, path.join(dir, id), { recursive: true });
    const file = path.join(dir, "hub.json");
    fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, "utf-8")), projects: ["shop", "open"].map((id) => ({ id, path: id })) }));
    saveRoles(path.join(dir, "shop"), ROLES, null);
    writeTestUsers(dir, [
      { name: "ada", role: "architect" },
      { name: "gina", role: "architect" },
    ]);
    setRole(usersPath(dir), "gina", "guest", "shop", projectScopes(servedProjects(dir)));
    initRepo(dir);
    const commit = commits(dir);
    commit("Both");
    const app = new Client("", {}, createHubApp(dir).app);
    const [ada, gina] = [await app.as("ada"), await app.as("gina")];
    for (const [id, part] of [
      ["shop", "vault"],
      ["open", "vault"],
      ["shop", "web"],
    ] as const) {
      await ok(ada.header("X-DP-Project", id).patch(`/api/elements/${part}`, { description: "Changed" }));
      commit(`The ${part} of ${id}`);
    }
    const look = async (query: string) => {
      const r = await gina.get(`/api/history${query}`);
      expect(r.status, r.text).toBe(200);
      return r.json();
    };
    const [every, inShop, inOpen] = [await look(""), await look("?project=shop"), await look("?project=open")];
    expect(subjects(every)).toEqual(["The web of shop", "The vault of open", HIDDEN_COMMIT, HIDDEN_COMMIT]);
    expect(subjects(inShop)).toEqual(["The web of shop", HIDDEN_COMMIT, HIDDEN_COMMIT]);
    saysNothing(JSON.stringify(inShop));
    // A commit that is of both keeps its text to itself, whichever project is asked for.
    expect(subjects(inOpen)).toEqual(["The vault of open", HIDDEN_COMMIT]);
    expect(every.projects.map((p: any) => [p.project, p.partial ?? false])).toEqual([["shop", true], ["open", false], ...every.projects.slice(2).map((p: any) => [p.project, false])]);
  });
});

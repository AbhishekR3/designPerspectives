/** Removing a project from a hub (Wave 24, HUB-05): the "made by dp" flag in hub.json, what the delete step may take (whole folder or only architecture/ and .dp/), links never followed, refusals, unlisting before deleting, and a copy of a project with the attached files its model refers to. */
import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { copyDemoHub, createHubApp, HUB_FILE, initHub, readHubFile, RemovalChanged, writeHubFile, checkHub } from "../../src/server/hub.js";
import { deletePaths, removalPlan } from "../../src/core/projectRemoval.js";
import { initProject, NotFound, Project } from "../../src/core/project.js";
import { ModelError } from "../../src/core/modelEdits.js";
import { AttachmentStore, attachmentsPath, COPY_OVER_CAP, MAX_PROJECT_BYTES } from "../../src/core/attachments.js";
import { checkProject } from "../../src/core/cliReports.js";
import { caseInsensitiveDisk } from "../../src/core/util.js";
import { JPEG, PDF, PNG } from "./attachmentFiles.js";
import { git } from "./commitFixture.js";
import { Client, ok, tmpDir } from "./helpers.js";

afterEach(() => {
  vi.restoreAllMocks();
});

/** A new hub (`dp init --hub`): the demo project, made by dp, and an empty catalog. */
function newHub(): string {
  const dir = path.join(tmpDir(), "hub");
  initHub(dir, { name: "Test hub" });
  return dir;
}

const hubText = (dir: string) => fs.readFileSync(path.join(dir, HUB_FILE), "utf-8");
const listed = (dir: string) => readHubFile(dir).projects.map((p) => p.id);
const quiet = () => vi.spyOn(console, "error").mockImplementation(() => {});

/** List a folder in hub.json by hand (as a person editing the file would), with or without the flag. */
function listByHand(dir: string, id: string, folder: string, madeByDp = false): void {
  const f = readHubFile(dir);
  writeHubFile(dir, { ...f, projects: [...f.projects, { id, path: folder, ...(madeByDp ? { madeByDp: true as const } : {}) }] });
}

describe("the made-by-dp flag in hub.json", () => {
  it("dp init --hub marks the demo; a new folder is marked, an existing folder or an adopted one is not", () => {
    const dir = newHub();
    expect(readHubFile(dir).projects).toEqual([{ id: "demo", path: "demo", name: "Demo bank", madeByDp: true }]);
    const { hub } = createHubApp(dir);
    hub.addProject("fresh", "Fresh", null, "empty");
    fs.mkdirSync(path.join(dir, "repo", "src"), { recursive: true });
    fs.writeFileSync(path.join(dir, "repo", "src", "main.ts"), "export {};\n");
    hub.addProject("repo", "Repo", "repo", "empty");
    initProject(path.join(dir, "old"), { name: "Old" });
    hub.addProject("old", "Old", "old", "empty", true);
    const flags = Object.fromEntries(readHubFile(dir).projects.map((p) => [p.id, p.madeByDp ?? false]));
    expect(flags).toEqual({ demo: true, fresh: true, repo: false, old: false });
  });

  it("dp init --hub on a folder whose demo folder already exists does not mark it", () => {
    const dir = path.join(tmpDir(), "hub");
    fs.mkdirSync(path.join(dir, "demo"), { recursive: true });
    fs.writeFileSync(path.join(dir, "demo", "mine.txt"), "mine\n");
    initHub(dir);
    expect(readHubFile(dir).projects[0]!.madeByDp).toBeUndefined();
  });

  it("the demo hub copy marks only the project folders it created; the shipped demo/hub/hub.json has no flag", () => {
    const dir = tmpDir();
    fs.mkdirSync(path.join(dir, "payments"));
    copyDemoHub(dir);
    const flags = Object.fromEntries(readHubFile(dir).projects.map((p) => [p.id, p.madeByDp ?? false]));
    expect(flags).toEqual({ onboarding: true, payments: false });
    expect(fs.readFileSync(path.join(__dirname, "..", "..", "demo", "hub", HUB_FILE), "utf-8")).not.toContain("madeByDp");
  });

  it("an old hub.json without the flag is read as not made by dP and written back byte for byte; a value that is not true or false is refused", () => {
    const dir = tmpDir();
    const original =
      JSON.stringify(
        {
          version: 1,
          name: "Old",
          catalog: null,
          projects: [
            { id: "a", path: "a", name: "A", onlyPeopleIAdd: true, note: "kept" },
            { id: "b", path: "b" },
          ],
        },
        null,
        2,
      ) + "\n";
    fs.writeFileSync(path.join(dir, HUB_FILE), original);
    const f = readHubFile(dir);
    expect(f.projects.map((p) => p.madeByDp)).toEqual([undefined, undefined]);
    writeHubFile(dir, f);
    expect(hubText(dir)).toBe(original);
    expect(() => checkHub(dir, { projects: [{ id: "a", path: "a", madeByDp: "yes" }] })).toThrow(/"madeByDp" must be true or false/);
    // false is read as not made by dp and not written back; true goes after onlyPeopleIAdd, before unknown fields.
    expect(checkHub(dir, { projects: [{ id: "a", path: "a", madeByDp: false }] }).projects[0]).toEqual({ id: "a", path: "a" });
    writeHubFile(dir, { ...f, projects: [{ ...f.projects[0]!, madeByDp: true }] });
    expect(Object.keys(JSON.parse(hubText(dir)).projects[0])).toEqual(["id", "path", "name", "onlyPeopleIAdd", "madeByDp", "note"]);
  });
});

describe("what the delete step may take", () => {
  it("made by dP, inside the hub: the whole folder goes; the project is unlisted; one line on standard error", async () => {
    const dir = newHub();
    const { hub } = createHubApp(dir);
    const demo = path.join(dir, "demo");
    // The demo has a made-up git history, which goes with its folder: whoever deletes it says which state of it they were shown.
    const commits = Number(git(demo, "rev-list", "--count", "HEAD"));
    const plan = hub.removalPlan("demo");
    expect(plan).toEqual({
      folder: demo,
      madeByDp: true,
      whole: true,
      codeInside: null,
      repositoryInside: null,
      paths: [demo],
      history: { commits, notPushed: commits, goes: true, state: expect.any(String) },
      refused: null,
    });
    const log = quiet();
    expect(await hub.removeProject("demo", { deleteFiles: true, expected: [demo], historyState: plan.history?.state, who: "sam" })).toEqual({ deleted: [demo], failed: [] });
    expect(fs.existsSync(demo)).toBe(false);
    expect(listed(dir)).toEqual([]);
    expect(fs.existsSync(path.join(dir, "catalog", "architecture"))).toBe(true);
    expect(log).toHaveBeenCalledTimes(1);
    expect(log.mock.calls[0]![0]).toBe(`Removed project "demo" from the hub ${dir} (by sam); deleted: ${demo}`);
  });

  it("not made by dP: only architecture/ and .dp/ go; the code and the folder stay", async () => {
    const dir = newHub();
    const repo = path.join(dir, "repo");
    fs.mkdirSync(path.join(repo, "src"), { recursive: true });
    fs.writeFileSync(path.join(repo, "src", "main.ts"), "export {};\n");
    const { hub } = createHubApp(dir);
    hub.addProject("repo", "Repo", "repo", "empty");
    fs.mkdirSync(path.join(repo, ".dp"));
    fs.writeFileSync(path.join(repo, ".dp", "testing.json"), "{}\n");
    const plan = hub.removalPlan("repo");
    expect(plan).toMatchObject({ madeByDp: false, whole: false, refused: null, paths: [path.join(repo, "architecture"), path.join(repo, ".dp")] });
    quiet();
    await hub.removeProject("repo", { deleteFiles: true, expected: plan.paths });
    expect(fs.readdirSync(repo)).toEqual(["src"]);
    expect(fs.readFileSync(path.join(repo, "src", "main.ts"), "utf-8")).toBe("export {};\n");
    expect(listed(dir)).toEqual(["demo"]);
  });

  it("a folder outside the hub is never deleted whole, even when hub.json says made by dP", () => {
    const dir = newHub();
    const outside = path.join(tmpDir(), "elsewhere");
    initProject(outside, { name: "Elsewhere" });
    listByHand(dir, "elsewhere", outside, true);
    const plan = createHubApp(dir).hub.removalPlan("elsewhere");
    expect(plan).toMatchObject({ madeByDp: true, whole: false, refused: null, paths: [path.join(outside, "architecture")] });
  });

  it("a link inside the folder is removed as a link: what it points to survives", async () => {
    const dir = newHub();
    const target = path.join(tmpDir(), "precious");
    fs.mkdirSync(target);
    fs.writeFileSync(path.join(target, "keep.txt"), "keep\n");
    fs.symlinkSync(target, path.join(dir, "demo", "link-to-precious"));
    fs.symlinkSync(target, path.join(dir, "demo", "architecture", "link-in-model"));
    const { hub } = createHubApp(dir);
    quiet();
    await hub.removeProject("demo", { deleteFiles: true });
    expect(fs.existsSync(path.join(dir, "demo"))).toBe(false);
    expect(fs.readFileSync(path.join(target, "keep.txt"), "utf-8")).toBe("keep\n");
    // The same for deletePaths on its own, with a link inside a limited delete's architecture/.
    const repo = tmpDir();
    initProject(repo);
    fs.symlinkSync(target, path.join(repo, "architecture", "link"));
    expect(deletePaths([path.join(repo, "architecture")]).failed).toEqual([]);
    expect(fs.readdirSync(target)).toEqual(["keep.txt"]);
  });

  it("refused, nothing deleted: the folder is a link, architecture/ is a link, .dp is a link, no architecture/, a missing folder", async () => {
    const dir = newHub();
    const real = path.join(tmpDir(), "real");
    initProject(real);
    fs.symlinkSync(real, path.join(dir, "lnk"));
    listByHand(dir, "lnk", "lnk", true);

    const archLink = path.join(dir, "arch-link");
    fs.mkdirSync(archLink);
    fs.symlinkSync(path.join(real, "architecture"), path.join(archLink, "architecture"));
    listByHand(dir, "arch-link", "arch-link", true);

    const dpLink = path.join(dir, "dp-link");
    initProject(dpLink);
    fs.mkdirSync(path.join(real, "dp-target"));
    fs.symlinkSync(path.join(real, "dp-target"), path.join(dpLink, ".dp"));
    listByHand(dir, "dp-link", "dp-link", true);

    const bare = path.join(dir, "bare");
    fs.mkdirSync(bare);
    fs.writeFileSync(path.join(bare, "notes.txt"), "mine\n");
    listByHand(dir, "bare", "bare", true);

    listByHand(dir, "gone", "gone", true);

    const { hub } = createHubApp(dir);
    const reasons = {
      lnk: /is a link/,
      "arch-link": /architecture is a link/,
      "dp-link": /\.dp is a link/,
      bare: /has no architecture\/ folder/,
      gone: /does not exist/,
    };
    for (const [id, why] of Object.entries(reasons)) {
      const plan = hub.removalPlan(id);
      expect(plan.refused, id).toMatch(why);
      expect(plan.paths, id).toEqual([]);
      await expect(hub.removeProject(id, { deleteFiles: true }), id).rejects.toThrow(ModelError);
    }
    expect(listed(dir)).toEqual(["demo", "lnk", "arch-link", "dp-link", "bare", "gone"]);
    expect(fs.existsSync(path.join(real, "architecture", "workspace.json"))).toBe(true);
    expect(fs.existsSync(path.join(real, "dp-target"))).toBe(true);
    expect(fs.readFileSync(path.join(bare, "notes.txt"), "utf-8")).toBe("mine\n");
    // Unlisting without the delete step still works, and keeps the files.
    quiet();
    expect(await hub.removeProject("lnk")).toEqual({ deleted: [], failed: [] });
    expect(listed(dir)).not.toContain("lnk");
    expect(fs.lstatSync(path.join(dir, "lnk")).isSymbolicLink()).toBe(true);
  });

  it("refused when the folder is the hub folder or holds another project", () => {
    const dir = tmpDir();
    initProject(dir);
    expect(removalPlan(dir, { path: ".", madeByDp: true }, []).refused).toMatch(/is or holds the hub folder/);
    const hub = newHub();
    const parent = path.join(hub, "parent");
    initProject(parent);
    expect(removalPlan(hub, { path: "parent", madeByDp: true }, [path.join(parent, "child")]).refused).toMatch(/holds .*child/);
  });

  it("the hub's reference folder is never a project's: not added, not listed, never deleted", () => {
    const dir = newHub();
    const { hub } = createHubApp(dir);
    // On a disk that ignores letter case, "Reference" is the same folder.
    for (const folder of ["reference", "reference/notes", ...(caseInsensitiveDisk(dir) ? ["Reference/x"] : [])]) {
      expect(() => hub.addProject(`p-${folder.length}`, "P", folder, "empty"), folder).toThrow(/the folder "reference", which holds the hub's reference notes/);
    }
    // An entry already in hub.json still loads (the hub's reference notes are off then, see the next test).
    expect(checkHub(dir, { projects: [{ id: "r", path: "reference" }] }).projects).toHaveLength(1);
    expect(checkHub(dir, { projects: [{ id: "r", path: "references" }] }).projects).toHaveLength(1);
    // Once the folder holds hub notes, the delete step refuses it.
    initProject(path.join(dir, "reference", "inner"));
    fs.writeFileSync(path.join(dir, "reference", "note.md"), "# Note\n");
    expect(removalPlan(dir, { path: "reference/inner", madeByDp: true }, []).refused).toMatch(/holds the hub's reference notes/);
    expect(removalPlan(dir, { path: ".", madeByDp: true }, []).refused).toMatch(/is or holds the hub folder/);
  });
});

describe("a hub.json that already lists a project at reference", () => {
  it("opens, the project opens, the hub's reference notes are off, and the project can be removed as before", async () => {
    const dir = newHub();
    initProject(path.join(dir, "reference"));
    listByHand(dir, "old", "reference");
    const { app, hub } = createHubApp(dir);
    expect(hub.referenceOff()).toMatch(/The hub's reference notes are off: the folder "reference" holds a project/);
    const c = new Client("", {}, app);
    expect((await c.get("/api/hub")).status).toBe(200);
    const list = await (await c.get("/api/hub/reference")).json();
    expect(list.entries).toEqual([]);
    expect(list.off).toMatch(/reference notes are off/);
    for (const r of [c.post("/api/hub/reference", { title: "X" }), c.get("/api/hub/reference/x")]) expect((await r).status).toBe(409);
    const proj = new Client("", {}, app, { "X-DP-Project": "old" });
    expect((await proj.get("/api/state")).status).toBe(200);
    expect((await (await proj.get("/api/reference")).json()).inHub).toBe(false);
    // Adding a project there is still refused, and a project there is removed as it was before.
    expect(() => hub.addProject("n", "N", "reference/x", "empty")).toThrow(/holds the hub's reference notes/);
    expect(removalPlan(dir, { path: "reference" }, []).refused).toBeNull();
  });
});

describe("removeProject", () => {
  it("refuses the catalog and an unknown ID, and changes nothing", async () => {
    const dir = newHub();
    const { hub } = createHubApp(dir);
    const before = hubText(dir);
    await expect(hub.removeProject("catalog", { deleteFiles: true })).rejects.toThrow("The shared catalog cannot be removed.");
    await expect(hub.removeProject("nope")).rejects.toThrow(NotFound);
    expect(() => hub.removalPlan("catalog")).toThrow(ModelError);
    expect(hubText(dir)).toBe(before);
  });

  it("paths that differ from the plan: RemovalChanged, nothing unlisted or deleted", async () => {
    const dir = newHub();
    const { hub } = createHubApp(dir);
    const before = hubText(dir);
    // The person was shown the limited list, but the plan now takes the whole folder.
    const shown = [path.join(dir, "demo", "architecture")];
    await expect(hub.removeProject("demo", { deleteFiles: true, expected: shown })).rejects.toThrow(RemovalChanged);
    expect(hubText(dir)).toBe(before);
    expect(fs.existsSync(path.join(dir, "demo", "architecture", "workspace.json"))).toBe(true);
  });

  it("unlists before deleting: a delete that fails leaves the project unlisted and says what was not deleted", async () => {
    if (process.getuid?.() === 0) return; // root can delete in a read-only folder
    const dir = newHub();
    const repo = path.join(dir, "repo");
    fs.mkdirSync(repo);
    const { hub } = createHubApp(dir);
    hub.addProject("repo", "Repo", "repo", "empty");
    fs.chmodSync(repo, 0o555);
    try {
      const log = quiet();
      const done = await hub.removeProject("repo", { deleteFiles: true });
      expect(done.deleted).toEqual([]);
      expect(done.failed.map((f) => f.path)).toEqual([path.join(repo, "architecture")]);
      expect(listed(dir)).toEqual(["demo"]);
      expect(log.mock.calls[0]![0]).toMatch(/\(by sign-in off\); deleted: nothing; not deleted: .*architecture/);
    } finally {
      fs.chmodSync(repo, 0o755);
    }
  });

  it("a removed project's app is dropped: a request for it is refused", async () => {
    const dir = newHub();
    const { app, hub } = createHubApp(dir);
    const c = new Client("", {}, app, { "X-DP-Project": "demo" });
    expect((await c.get("/api/state")).status).toBe(200);
    quiet();
    await hub.removeProject("demo");
    expect((await c.get("/api/state")).status).toBe(404);
    expect(fs.existsSync(path.join(dir, "demo", "architecture"))).toBe(true);
  });
});

describe("the routes", () => {
  it("preview paths are relative to the hub; DELETE takes them back, 409 when they changed, 422 on a bad body", async () => {
    const dir = newHub();
    const { app } = createHubApp(dir);
    const c = new Client("", {}, app);
    const preview = (await c.get("/api/hub/projects/demo/removal")).json();
    expect(preview).toEqual({
      id: "demo",
      name: "Demo bank",
      folder: "demo",
      madeByDp: true,
      whole: true,
      codeInside: null,
      repositoryInside: null,
      onlyPeopleIAdd: false,
      paths: ["demo"],
      refused: null,
      history: { commits: expect.any(Number), notPushed: expect.any(Number), goes: true, state: expect.any(String) },
    });
    expect((await c.get("/api/hub/projects/catalog/removal")).status).toBe(422);
    expect((await c.get("/api/hub/projects/nope/removal")).status).toBe(404);
    expect((await c.req("DELETE", "/api/hub/projects/demo", { deleteFiles: "yes" })).status).toBe(422);
    expect((await c.req("DELETE", "/api/hub/projects/demo", { paths: [1] })).status).toBe(422);
    const changed = await c.req("DELETE", "/api/hub/projects/demo", { deleteFiles: true, paths: ["demo/architecture"] });
    expect(changed.status).toBe(409);
    expect(changed.json().detail).toBe("The files to delete changed since the list was shown. Look again.");
    // Its git history goes too, so the request also says which state of it the preview gave: left out 422, another one 409.
    const all = { deleteFiles: true, paths: preview.paths };
    expect((await c.req("DELETE", "/api/hub/projects/demo", all)).status).toBe(422);
    expect((await c.req("DELETE", "/api/hub/projects/demo", { ...all, historyState: 7 })).status).toBe(422);
    for (const historyState of [null, "0".repeat(64)]) expect((await c.req("DELETE", "/api/hub/projects/demo", { ...all, historyState })).status, String(historyState)).toBe(409);
    expect(fs.existsSync(path.join(dir, "demo", ".git"))).toBe(true);
    quiet();
    const done = await c.req("DELETE", "/api/hub/projects/demo", { ...all, historyState: preview.history.state });
    expect(done.json()).toEqual({ removed: "demo", deleted: ["demo"], failed: [] });
    expect(fs.existsSync(path.join(dir, "demo"))).toBe(false);
    // With no body: unlisted, files kept (here: nothing left to list).
    expect((await c.req("DELETE", "/api/hub/projects/demo")).status).toBe(404);
  });
});

describe("start from a copy of a project", () => {
  it("copies the workspace, sidecar, decisions and the files they refer to into a new folder made by dP, and nothing else", async () => {
    const dir = newHub();
    const { app } = createHubApp(dir);
    const c = new Client("", {}, app);
    const demo = path.join(dir, "demo");
    fs.mkdirSync(path.join(demo, ".dp"), { recursive: true });
    fs.writeFileSync(path.join(demo, ".dp", "testing.json"), "{}\n");
    const r = await c.post("/api/hub/projects", { id: "copy", name: "Copy", template: "copy", from: "demo" });
    expect(r.status, r.text).toBe(200);
    const src = new Project(demo);
    const dst = new Project(path.join(dir, "copy"));
    // The same model, named for the new project rather than after its source, with no finding acknowledged (MOD-19).
    const expected = structuredClone(src.workspace);
    const acked = expected.model.softwareSystems.filter((x) => x.properties?.["dp.acks"]);
    expect(acked.map((x) => x.id).sort()).toEqual(["internet-banking-system", "mainframe-banking-system"]);
    for (const x of acked) delete x.properties!["dp.acks"];
    // Nor with anybody named on a rating (MOD-14): the demo has one such row, on the Payments Service.
    const rated = expected.model.softwareSystems.flatMap((x) => x.containers ?? []).filter((x) => x.properties?.["dp.characteristics"]?.includes('"by"'));
    expect(rated.map((x) => x.id)).toEqual(["payments-service"]);
    for (const x of rated) x.properties!["dp.characteristics"] = x.properties!["dp.characteristics"]!.replace(', "by": "Ana Lima", "date": "2026-11-10"', "");
    // Nor with what somebody checked of a contract (Wave 13): the demo has it on two relationships.
    let marked = 0;
    const unmark = (node: unknown): void => {
      if (!node || typeof node !== "object") return;
      const { properties } = node as { properties?: Record<string, string> };
      if (properties?.["dp.contract.seen"]) {
        delete properties["dp.contract.seen"];
        marked++;
      }
      Object.values(node).forEach(unmark);
    };
    unmark(expected.model);
    expect(marked).toBe(2);
    expect(dst.workspace).toEqual({ ...expected, name: "Copy" });
    expect(dst.sidecar).toEqual(src.sidecar);
    expect(src.decisions.length).toBeGreaterThan(0);
    expect(dst.decisions).toEqual(src.decisions);
    expect(fs.readdirSync(path.join(dir, "copy")).sort()).toEqual([".dp", "architecture"]);
    expect(fs.readdirSync(path.join(dir, "copy", ".dp"))).toEqual(["lock"]); // its own: every save takes the lock
    expect(fs.readdirSync(path.join(dir, "copy", "architecture")).sort()).toEqual(["attachments", "decisions", "designperspectives.json", "workspace.json"]);
    // The runbook on the Payments Service is there and opens; the sketch, which only a comment uses, stays behind.
    const runbook = src.workspace.model.softwareSystems.flatMap((s) => s.containers ?? []).find((x) => x.id === "payments-service")!.properties!["dp.attachments"]!;
    const { hash } = JSON.parse(runbook)[0] as { hash: string };
    expect(storedIn(demo)).toHaveLength(2);
    expect(storedIn(path.join(dir, "copy"))).toEqual([`${hash}.txt`]);
    const opened = await new Client("", {}, app, { "X-DP-Project": "copy" }).get(`/api/attachments/${hash}`);
    expect(opened.status).toBe(200);
    expect(opened.text).toBe(fs.readFileSync(path.join(attachmentsPath(demo), `${hash}.txt`), "utf-8"));
    expect(attachmentWarnings(path.join(dir, "copy"))).toEqual([]);
    expect(readHubFile(dir).projects.find((p) => p.id === "copy")).toEqual({ id: "copy", path: "copy", name: "Copy", madeByDp: true });
    // The catalog, an unknown project and a folder that already holds a model are refused.
    expect((await c.post("/api/hub/projects", { id: "x", template: "copy", from: "catalog" })).status).toBe(422);
    expect((await c.post("/api/hub/projects", { id: "x", template: "copy", from: "nope" })).status).toBe(422);
    expect((await c.post("/api/hub/projects", { id: "x", template: "copy" })).status).toBe(422);
    initProject(path.join(dir, "taken"));
    expect((await c.post("/api/hub/projects", { id: "taken", template: "copy", from: "demo", adopt: true })).status).toBe(422);
    expect(listed(dir)).toEqual(["demo", "copy"]);
  });
});

/** The names of the stored files of the project at `root`. */
const storedIn = (root: string): string[] => (fs.existsSync(attachmentsPath(root)) ? fs.readdirSync(attachmentsPath(root)).sort() : []);
/** What dp check says about the attached files of the project at `root`. */
const attachmentWarnings = (root: string) => checkProject(new Project(root)).warnings.filter((w) => w.includes("attach"));

/** A hub with the project `src`: a note that shows a PNG, a decision with a JPEG, and a PDF that nothing refers to. */
async function hubWithFiles() {
  const dir = newHub();
  const { app, hub } = createHubApp(dir);
  hub.addProject("src", "Source", null, "empty");
  const src = path.join(dir, "src");
  const store = new AttachmentStore(attachmentsPath(src));
  const [png, jpeg, pdf] = [await store.put(PNG, "a.png"), await store.put(JPEG, "b.jpg"), await store.put(PDF, "c.pdf")].map((r) => r.hash) as [string, string, string];
  const c = new Client("", {}, app, { "X-DP-Project": "src" });
  const { id } = await ok(c.post("/api/elements", { kind: "softwareSystem", name: "Shop" }));
  await ok(c.patch(`/api/elements/${id}`, { notes: `![The shop](attachment:${png})` }));
  await ok(c.post("/api/decisions", { title: "Use a queue", attachments: { add: [{ hash: jpeg, name: "queue.jpg" }] } }));
  return { dir, hub, src, png, jpeg, pdf, copy: (body: object = {}) => c.post("/api/hub/projects", { id: "copy", template: "copy", from: "src", ...body }) };
}

describe("the attached files of a copied project", () => {
  it("come along when the copied model refers to them (a note's text, a decision), and only those", async () => {
    const { dir, src, png, jpeg, copy } = await hubWithFiles();
    expect((await copy()).status).toBe(200);
    expect(storedIn(path.join(dir, "copy"))).toEqual([`${jpeg}.jpg`, `${png}.png`].sort());
    expect(attachmentWarnings(path.join(dir, "copy"))).toEqual([]);
    expect(storedIn(src)).toHaveLength(3);
  });

  it("a file that is missing, or that is not what its name says, is left out and the copy is made: dp check says so in both", async () => {
    const { dir, src, png, jpeg, copy } = await hubWithFiles();
    fs.rmSync(path.join(attachmentsPath(src), `${png}.png`));
    fs.writeFileSync(path.join(attachmentsPath(src), `${jpeg}.jpg`), Buffer.concat([JPEG, Buffer.from("changed")]));
    expect((await copy()).status).toBe(200);
    expect(fs.existsSync(attachmentsPath(path.join(dir, "copy")))).toBe(false); // nothing to store, so no folder
    expect(attachmentWarnings(path.join(dir, "copy")).filter((w) => w.includes("is not in architecture/attachments/"))).toHaveLength(2);
  });

  it("nothing is read through a link: neither a stored file that is one, nor an attachments folder that is one", async () => {
    const { dir, src, png, jpeg, copy } = await hubWithFiles();
    const outside = path.join(tmpDir(), "outside");
    fs.renameSync(path.join(attachmentsPath(src), `${png}.png`), outside);
    fs.symlinkSync(outside, path.join(attachmentsPath(src), `${png}.png`));
    expect((await copy()).status).toBe(200);
    expect(storedIn(path.join(dir, "copy"))).toEqual([`${jpeg}.jpg`]);
    const moved = path.join(tmpDir(), "attachments");
    fs.renameSync(attachmentsPath(src), moved);
    fs.symlinkSync(moved, attachmentsPath(src));
    expect((await copy({ id: "copy2" })).status).toBe(200);
    expect(storedIn(path.join(dir, "copy2"))).toEqual([]);
  });

  it("files that pass the project's cap refuse the copy, and the one stored before the cap was met is taken away again", async () => {
    const { dir, copy } = await hubWithFiles();
    const before = hubText(dir);
    // A folder with stored files and no model, with room for either file but not for both.
    const own = `${"0".repeat(64)}.png`;
    const there = attachmentsPath(path.join(dir, "copy"));
    fs.mkdirSync(there, { recursive: true });
    fs.writeFileSync(path.join(there, own), "");
    fs.truncateSync(path.join(there, own), MAX_PROJECT_BYTES - Math.max(PNG.length, JPEG.length));
    const r = await copy();
    expect([r.status, r.json().detail]).toEqual([413, COPY_OVER_CAP]);
    expect(fs.readdirSync(path.join(dir, "copy", "architecture"))).toEqual(["attachments"]);
    expect(storedIn(path.join(dir, "copy"))).toEqual([own]);
    expect(hubText(dir)).toBe(before);
  });

  it("a copy that fails after its files were stored takes them away again, and leaves the files that were there", async () => {
    const { dir, hub, copy } = await hubWithFiles();
    const own = `${"0".repeat(64)}.png`;
    const there = attachmentsPath(path.join(dir, "copy"));
    fs.mkdirSync(there, { recursive: true });
    fs.writeFileSync(path.join(there, own), "mine");
    const failed = (id: string, stored: number) => {
      const fail = () => {
        expect(storedIn(path.join(dir, id))).toHaveLength(stored);
        throw new ModelError("No room for people.");
      };
      expect(() => hub.addProject(id, "Copy", null, "copy", false, fail, { copyFrom: hub.sourceModel("src") })).toThrow("No room for people.");
    };
    failed("fresh", 2);
    expect(fs.existsSync(path.join(dir, "fresh"))).toBe(false);
    failed("copy", 3);
    expect(fs.readdirSync(path.join(dir, "copy", "architecture"))).toEqual(["attachments"]);
    expect(storedIn(path.join(dir, "copy"))).toEqual([own]);
    // The same request can be sent again.
    expect((await copy()).status).toBe(200);
    expect(storedIn(path.join(dir, "copy"))).toHaveLength(3);
  });
});

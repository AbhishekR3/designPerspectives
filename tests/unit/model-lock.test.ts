/** One save at a time in a project (Wave 36): two real processes that change main and a draft lose nothing, a lock that was left stops nobody, main with its writes off, and an apply of only what was shown. */

import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApplyStale, Drafts } from "../../src/core/drafts.js";
import { createElement, ModelError, updateElement } from "../../src/core/modelEdits.js";
import { canLock, LOCK_FILE, LOCK_FOLDER, LOCK_LEFT_MS, LOCK_WAIT_MS, lockEnv, NoLock, ProjectBusy, renewLock, withModelLock } from "../../src/core/modelLock.js";
import { initProject, NotFound, Project } from "../../src/core/project.js";
import { sightOf } from "../../src/core/visibleModel.js";
import { importToDraft } from "../../src/import/importer.js";
import type { ApplyPreviewResponse } from "../../src/shared/types.js";
import { client, demoDir, ok, tmpDir } from "./helpers.js";
import { sampleImport } from "./importFixture.js";
import { SECRET, shop } from "./visibleFixture.js";

const children: ChildProcess[] = [];
afterEach(() => {
  for (const c of children.splice(0)) c.kill("SIGKILL");
  vi.restoreAllMocks();
});

/** An empty project in a folder of its own. */
function empty(): string {
  const root = tmpDir();
  initProject(root, { name: "Shop" });
  return root;
}
const people = (p: Project): string[] => p.workspace.model.people.map((x) => x.name).sort();
const addTo = (p: Project, name: string): string => p.edit((ws) => createElement(ws, { kind: "person", name }));
/** The files of a folder with what they hold. */
const filesIn = (dir: string): Record<string, string> =>
  Object.fromEntries(
    fs
      .readdirSync(dir, { recursive: true, withFileTypes: true })
      .filter((e) => e.isFile())
      .map((e) => path.join(e.parentPath, e.name))
      .sort()
      .map((f) => [path.relative(dir, f), fs.readFileSync(f, "utf-8")]),
  );
const locksIn = (root: string): string[] => fs.readdirSync(path.join(root, LOCK_FOLDER)).filter((n) => n !== ".gitignore");

/** Another process with a job of modelLockWorker.ts. `ended`: what it said on standard error, when it is over. */
function other(root: string, job: string, name: string, count = 0): { child: ChildProcess; ended: Promise<string> } {
  const child = spawn(process.execPath, ["--import", "tsx", "tests/unit/modelLockWorker.ts", job, root, name, String(count)], { stdio: ["ignore", "ignore", "pipe"], env: process.env });
  children.push(child);
  let said = "";
  child.stderr!.on("data", (d: Buffer) => (said += d.toString()));
  return { child, ended: new Promise((resolve) => child.on("close", (code, signal) => resolve(code === 0 ? said : `${said}\nended with ${code ?? signal}`))) };
}
const waitFor = (file: string): Promise<void> => vi.waitFor(() => expect(fs.existsSync(file)).toBe(true), { timeout: 30_000, interval: 5 });

/** Start one process for each name, let them begin together, and wait until all are over. */
async function together(root: string, job: string, names: readonly string[], count: number): Promise<void> {
  const all = names.map((name) => other(root, job, name, count));
  for (const name of names) await waitFor(path.join(root, `${name}.ready`));
  fs.writeFileSync(path.join(root, "go"), "");
  expect(await Promise.all(all.map((o) => o.ended))).toEqual(names.map(() => ""));
}

/** Put a lock there as another process makes it. */
function plant(root: string, file: string, id: string, { pid = 2_000_000_000, host = lockEnv.host(), age = 0 } = {}): string {
  const at = path.join(root, LOCK_FOLDER, file);
  fs.mkdirSync(path.dirname(at), { recursive: true });
  fs.writeFileSync(at, JSON.stringify({ id, pid, host }));
  const then = new Date(Date.now() - age);
  fs.utimesSync(at, then, then);
  return at;
}
const ID = "00000000000000aa";
/** Time that nobody waits for: each look at the clock is 1 s after the one before. */
function hurry(): void {
  let now = 0;
  vi.spyOn(performance, "now").mockImplementation(() => (now += 1000));
}

describe("two processes on one project", () => {
  it("lose no edit of main or of a draft", { timeout: 180_000 }, async () => {
    const root = empty();
    const main = new Project(root);
    const drafts = new Drafts(main);
    const id = drafts.create("Shared");
    await together(root, "edits", ["Ann", "Bo"], 200);
    const all = ["Ann", "Bo"].flatMap((n) => Array.from({ length: 200 }, (_, i) => `${n} ${i}`)).sort();
    main.reloadIfChanged();
    const draft = drafts.get(id);
    draft.reloadIfChanged();
    expect(people(main)).toEqual(all);
    expect(people(draft)).toEqual(all);
    expect(locksIn(root)).toEqual([]);
  });

  it("make a draft each when the titles give one ID", { timeout: 60_000 }, async () => {
    const root = empty();
    await together(root, "drafts", ["!", "?"], 25);
    const list = new Drafts(new Project(root)).list();
    const titles = ["!", "?"].flatMap((n) => Array.from({ length: 25 }, (_, i) => `Plan ${i}${n}`));
    expect(list.map((d) => d.title).sort()).toEqual(titles.sort());
    expect(new Set(list.map((d) => d.id)).size).toBe(50);
  });

  it("never have the lock at the same time, whoever takes over one that was left", { timeout: 120_000 }, async () => {
    const root = empty();
    withModelLock(root, () => {}); // makes the folder
    fs.writeFileSync(path.join(root, "count"), "0");
    await together(root, "turns", ["a", "b", "c", "d"], 200);
    expect(fs.readFileSync(path.join(root, "count"), "utf-8")).toBe("800");
    withModelLock(root, () => {});
    expect(locksIn(root)).toEqual([]);
  });

  it("one that is killed while it saves holds nobody up, and one that is slow is waited for only so long", { timeout: 60_000 }, async () => {
    const root = empty();
    const main = new Project(root);
    const { child, ended } = other(root, "hold", "slow");
    fs.writeFileSync(path.join(root, "go"), "");
    await waitFor(path.join(root, "held"));

    const before = filesIn(main.dir);
    let began = performance.now();
    expect(() => addTo(main, "Ann")).toThrow(new ModelError("Another dp is saving this project at the moment, so this was not saved. Try again."));
    const waited = performance.now() - began;
    expect(waited).toBeGreaterThan(LOCK_WAIT_MS - 100);
    expect(waited).toBeLessThan(LOCK_WAIT_MS + 3_000);
    expect(filesIn(main.dir)).toEqual(before);

    child.kill("SIGKILL");
    await ended;
    began = performance.now();
    addTo(main, "Ann");
    expect(performance.now() - began).toBeLessThan(2_000);
    expect(people(new Project(root))).toEqual(["Ann"]);
    expect(locksIn(root)).toEqual([]);
  });
});

describe("a lock", () => {
  it("counts as left when its process is gone here, and otherwise only by its age", () => {
    const root = empty();
    const tries = (file: string, id: string, o: Parameters<typeof plant>[3], text?: string): boolean => {
      const at = plant(root, file, id, o);
      if (text !== undefined) {
        const { mtime } = fs.statSync(at);
        fs.writeFileSync(at, text);
        fs.utimesSync(at, mtime, mtime);
      }
      try {
        return withModelLock(root, () => true);
      } catch (e) {
        expect(e).toBeInstanceOf(ProjectBusy);
        fs.rmSync(at);
        return false;
      }
    };
    hurry();
    const [young, old] = [LOCK_LEFT_MS - 5_000, LOCK_LEFT_MS + 1_000];
    expect(tries(LOCK_FILE, ID, {})).toBe(true); // its process is gone
    expect(tries(LOCK_FILE, ID, { pid: process.pid, age: young })).toBe(false);
    expect(tries(LOCK_FILE, ID, { pid: process.pid, age: old })).toBe(true); // the number of a gone process was given to another one
    expect(tries(LOCK_FILE, ID, { host: "elsewhere", age: young })).toBe(false); // nobody here can ask about that process
    expect(tries(LOCK_FILE, ID, { host: "elsewhere", age: old })).toBe(true);
    for (const text of ["", "{", '{"id": "../../x", "pid": 1, "host": ""}']) {
      expect(tries(LOCK_FILE, ID, { age: young }, text)).toBe(false);
      expect(tries(LOCK_FILE, ID, { age: old }, text)).toBe(true);
    }
    expect(tries(LOCK_FILE, ID, { age: -old })).toBe(true); // the clock was set back
    expect(locksIn(root)).toEqual([]);
  });

  it("that follows one that was left is itself followed only when it was left too", () => {
    const root = empty();
    hurry();
    const next = `after-${ID}.lock`;
    plant(root, LOCK_FILE, ID);
    plant(root, next, "00000000000000bb", { pid: process.pid });
    expect(() => withModelLock(root, () => {})).toThrow(ProjectBusy);
    expect(locksIn(root).sort()).toEqual([next, LOCK_FILE]); // nobody's lock was removed
    plant(root, next, "00000000000000bb");
    withModelLock(root, () => {
      expect(locksIn(root)).toHaveLength(3);
    });
    expect(locksIn(root)).toEqual([]);
  });

  it("is refused at once, with what to do, where a long row of locks came with the project", () => {
    const root = empty();
    const p = new Project(root);
    const id = (n: number): string => n.toString(16).padStart(16, "0");
    const row = (length: number): void => {
      for (let n = 1; n <= length; n++) plant(root, n === 1 ? LOCK_FILE : `after-${id(n - 1)}.lock`, id(n), { age: LOCK_LEFT_MS * 2 });
    };
    row(150);
    const [before, locks] = [filesIn(p.dir), locksIn(root)];
    const wait = vi.spyOn(Atomics, "wait");
    const why = "The folder .dp/lock of this project holds lock files that dp did not make, so nothing can be saved. Stop every dp that has this project open, remove that folder, then try again.";
    let ran = false;
    for (const needed of [false, true]) expect(() => withModelLock(root, () => (ran = true), { needed })).toThrow(new ModelError(why));
    expect(() => addTo(p, "Ann")).toThrow(new ModelError(why));
    expect(wait).not.toHaveBeenCalled();
    expect(ran).toBe(false);
    expect([filesIn(p.dir), locksIn(root)]).toEqual([before, locks]); // what a person has to look at stays

    fs.rmSync(path.join(root, LOCK_FOLDER), { recursive: true });
    addTo(p, "Ann");
    // A shorter one is cleared by the next save, as after so many processes that died.
    row(99);
    addTo(p, "Bo");
    expect(people(new Project(root))).toEqual(["Ann", "Bo"]);
    expect(locksIn(root)).toEqual([]);
  });

  it("that somebody took over meanwhile stops the save before its first write", () => {
    const root = empty();
    const p = new Project(root);
    const drafts = new Drafts(p);
    const id = drafts.create("Plan");
    const before = filesIn(p.dir);
    const taken = "a file that follows this process's lock";
    withModelLock(root, () => {
      const said = JSON.parse(fs.readFileSync(path.join(root, LOCK_FOLDER, LOCK_FILE), "utf-8")) as { id: string };
      const theirs = plant(root, `after-${said.id}.lock`, "00000000000000bb", { pid: process.pid });
      const why = /took so long that another dp began/;
      expect(() => renewLock(root), taken).toThrow(why);
      expect(() => addTo(p, "Ann"), taken).toThrow(why);
      expect(() => addTo(drafts.get(id), "Ann"), taken).toThrow(why);
      expect(() => drafts.create("Another"), taken).toThrow(why);
      expect(() => drafts.codePlan(id).write("a.ts", "1", null), taken).toThrow(why);
      expect(fs.existsSync(theirs)).toBe(true);
    });
    expect(locksIn(root)).toHaveLength(2); // the one who follows removes both
    expect(filesIn(p.dir)).toEqual(before);
    expect(people(p)).toEqual([]);
  });

  it("is one for a call inside another, only for work that is done when it returns, and is given back after an error", () => {
    const root = empty();
    withModelLock(root, () => {
      withModelLock(path.join(root, "architecture", ".."), () => expect(locksIn(root)).toEqual([LOCK_FILE]));
      expect(locksIn(root)).toEqual([LOCK_FILE]);
    });
    expect(() => withModelLock(root, () => Promise.resolve(1))).toThrow("not a promise");
    expect(() =>
      withModelLock(root, () => {
        throw new ModelError("No.");
      }),
    ).toThrow("No.");
    expect(locksIn(root)).toEqual([]);
  });

  it("adds nothing that git lists", () => {
    const root = empty();
    const git = (...args: string[]): string => {
      const r = spawnSync("git", ["-c", "user.name=T", "-c", "user.email=t@example.com", "-C", root, ...args], { encoding: "utf-8" });
      expect(r.status, r.stderr).toBe(0);
      return r.stdout;
    };
    git("init", "-q");
    git("add", ".");
    git("commit", "-q", "-m", "one");
    const p = new Project(root);
    addTo(p, "Ann");
    withModelLock(root, () => expect(git("status", "--porcelain", "-uall")).toBe(" M architecture/workspace.json\n"));
    p.undo();
    expect(git("status", "--porcelain", "-uall")).toBe("");
    expect(fs.statSync(path.join(root, LOCK_FOLDER)).mode & 0o777).toBe(0o700);
  });

  it.each([
    ["a file", (dp: string) => fs.writeFileSync(dp, "mine")],
    ["a link", (dp: string) => fs.symlinkSync(tmpDir(), dp)],
  ])("cannot be made where .dp is %s: a save then goes without, unless one is needed", (_what, make) => {
    const root = empty();
    expect(canLock(root)).toBe(true);
    fs.rmSync(path.join(root, ".dp"), { recursive: true });
    make(path.join(root, ".dp"));
    const p = new Project(root);
    addTo(p, "Ann");
    p.undo();
    addTo(p, "Bo");
    expect(people(new Project(root))).toEqual(["Bo"]);
    expect(canLock(root)).toBe(false);
    let ran = false;
    expect(() => withModelLock(root, () => (ran = true), { needed: true })).toThrow(NoLock);
    expect(() => withModelLock(root, () => withModelLock(root, () => (ran = true), { needed: true }))).toThrow(NoLock);
    expect(ran).toBe(false);
    expect(fs.readdirSync(root).sort()).toEqual([".dp", "architecture"]);
  });

  it("is not taken by who only reads", async () => {
    const root = empty();
    const c = client(root, { readOnly: true });
    await ok(c.get("/api/state"));
    new Project(root).dryEdit((ws) => createElement(ws, { kind: "person", name: "Ann" }));
    new Drafts(new Project(root)).list();
    expect(fs.existsSync(path.join(root, LOCK_FOLDER))).toBe(false);
  });
});

describe("a draft that another process deleted", () => {
  it("does not come back with a change, also of a planned file", () => {
    const root = empty();
    const [mine, theirs] = [new Drafts(new Project(root)), new Drafts(new Project(root))];
    const id = mine.create("Plan");
    const draft = mine.get(id);
    const plan = mine.codePlan(id);
    addTo(draft, "Ann");
    theirs.remove(id);
    const gone = path.join(mine.dir, id);
    expect(fs.existsSync(gone)).toBe(false);
    for (const change of [
      () => addTo(draft, "Bo"),
      () => draft.undo(),
      () => draft.write(draft.workspace, draft.sidecar, draft.decisions),
      () => plan.write("a.ts", "1", null),
      () => plan.remove("a.ts", "1"),
      () => mine.update(id, { title: "Other" }),
      () => mine.apply(id),
    ]) {
      expect(change).toThrow(NotFound);
      expect(fs.existsSync(gone)).toBe(false);
    }
  });
});

describe("a project with its writes off", () => {
  const WHY = "Main is not changed from here.";

  it("changes nothing in main, whatever asks, and its drafts change as ever", () => {
    const root = empty();
    const main = new Project(root);
    const drafts = new Drafts(main);
    addTo(main, "Ann");
    const applied = drafts.create("One");
    addTo(drafts.get(applied), "Bo");
    drafts.apply(applied);
    addTo(main, "Cy");
    main.undo();
    main.writesOff = WHY;
    const id = drafts.create("Plan");
    addTo(drafts.get(id), "Di");
    const files = filesIn(main.dir);
    const parts = (): Parameters<Project["commit"]>[0] => ({ workspace: main.workspace, sidecar: main.sidecar, decisions: main.decisions });
    for (const change of [
      () => addTo(main, "Eve"),
      () => main.undo(),
      () => main.redo(),
      () => main.put(parts()),
      () => main.commit(parts(), { kind: "apply" }),
      () => main.write(main.workspace, main.sidecar, main.decisions),
      () => drafts.apply(id),
    ]) {
      expect(change).toThrow(new ModelError(WHY));
      expect(filesIn(main.dir)).toEqual(files);
    }
    expect(people(main)).toEqual(["Ann", "Bo"]);

    const draft = drafts.get(id);
    draft.undo();
    draft.redo();
    drafts.update(id, { title: "Better plan" });
    drafts.codePlan(id).write("a.ts", "1", null);
    expect(drafts.revertUnits(id, ["el:di"])).toEqual(["el:di"]);
    drafts.remove(drafts.create("Another"));
    importToDraft(drafts, { ...sampleImport(), level: "c1", objects: [{ id: "bank", type: "system", name: "Bank" }], relationships: [], flows: [], decisions: [] }, { title: "Import" });
    expect(drafts.list().map((d) => d.title)).toEqual(expect.arrayContaining(["Better plan", "Import"]));
    delete main.writesOff;
    addTo(main, "Eve");
    expect(people(main)).toEqual(["Ann", "Bo", "Eve"]);
  });
});

describe("an apply of only what was shown", () => {
  const preview = async (c: ReturnType<typeof client>, id: string): Promise<ApplyPreviewResponse> => ok(c.get(`/api/drafts/${id}/apply-preview`));

  it("is refused with 409 when main, the draft or a planned file changed since, by another process too", async () => {
    const root = demoDir();
    const c = client(root);
    const { id } = await ok(c.post("/api/drafts", { title: "Plan" }));
    const mine = new Drafts(new Project(root)); // another dp
    addTo(mine.get(id), "Ann");
    let seen = await preview(c, id);
    expect(seen.of).toMatch(/^[0-9a-f]{32}$/);
    expect((await preview(c, id)).of).toBe(seen.of);
    expect((await ok(c.get(`/api/drafts/${id}/apply-preview?code=0`))).of).toBe(seen.of);

    const changes: Record<string, () => unknown> = {
      main: () => addTo(mine.main, "In main"),
      "the draft": () => addTo(mine.get(id), "In the draft"),
      "a planned file": () => mine.codePlan(id).write("new.ts", "one", null),
      "what a planned file holds": () => mine.codePlan(id).write("new.ts", "two", null),
    };
    for (const [what, change] of Object.entries(changes)) {
      change();
      const r = await c.post(`/api/drafts/${id}/apply`, { of: seen.of });
      expect(r.status, what).toBe(409);
      expect(r.json(), what).toEqual({ detail: "The draft or the main model changed since this was shown to you, so nothing was applied. Look at the changes again, then apply.", stale: true });
      const now = await preview(c, id);
      expect(now.of, what).not.toBe(seen.of);
      seen = now;
    }
    expect(people(new Project(root))).not.toContain("Ann");

    const done = await ok(c.post(`/api/drafts/${id}/apply`, { of: seen.of }));
    expect(done.ok).toBe(true);
    expect(people(new Project(root))).toEqual(expect.arrayContaining(["Ann", "In main", "In the draft"]));
    expect(fs.readFileSync(path.join(root, "new.ts"), "utf-8")).toBe("two");
  });

  it("is not refused for places and styles, and is a choice: without `of` it goes as before, with conflicts told apart", async () => {
    const root = demoDir();
    const c = client(root);
    const { id } = await ok(c.post("/api/drafts", { title: "Plan" }));
    const draft = c.at(`draft:${id}`);
    await ok(draft.patch("/api/elements/atm", { description: "In the draft" }));
    const seen = await preview(c, id);
    await ok(c.put("/api/diagrams/landscape/positions", { positions: { atm: { x: 900, y: 900 } } }));
    expect((await preview(c, id)).of).toBe(seen.of);

    for (const of of ["", "x".repeat(65), 1, null]) expect((await c.post(`/api/drafts/${id}/apply`, { of })).status).toBe(422);

    await ok(c.patch("/api/elements/atm", { description: "In main" }));
    expect((await c.post(`/api/drafts/${id}/apply`, { of: seen.of })).json()).toMatchObject({ stale: true });
    const { of } = await preview(c, id);
    for (const body of [{}, { of }]) {
      const r = await c.post(`/api/drafts/${id}/apply`, body);
      expect(r.status).toBe(409);
      expect(r.json().conflicts).toHaveLength(1);
      expect(r.json()).not.toHaveProperty("stale");
    }
    await ok(c.patch("/api/elements/atm", { description: "In the draft" }));
    await ok(c.post(`/api/drafts/${id}/apply`, {}));
  });

  it("tells a person nothing of a change they cannot see", () => {
    const main = shop();
    const drafts = new Drafts(main);
    const sight = sightOf(main, SECRET);
    const id = drafts.create("Plan", "", null, undefined, sight);
    drafts.get(id).edit((ws, sc) => updateElement(ws, sc, "customer", { description: "Buys" }));
    const { of } = drafts.preview(id, { sight });
    const whole = drafts.preview(id).of;
    main.edit((ws, sc) => updateElement(ws, sc, "vault", { description: "Thicker walls" }));
    expect(drafts.preview(id, { sight }).of).toBe(of);
    expect(drafts.preview(id).of).not.toBe(whole);
    main.edit((ws, sc) => updateElement(ws, sc, "bank", { description: "Moved" }));
    expect(drafts.preview(id, { sight }).of).not.toBe(of);
    expect(() => drafts.apply(id, { sight, of })).toThrow(ApplyStale);
    drafts.apply(id, { sight, of: drafts.preview(id, { sight }).of });
    expect(main.workspace.model.people[0]!.description).toBe("Buys");
    expect(main.workspace.model.softwareSystems[0]!.containers!.find((x) => x.id === "vault")!.description).toBe("Thicker walls");
  });
});

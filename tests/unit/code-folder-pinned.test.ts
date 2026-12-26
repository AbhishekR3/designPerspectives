/** A code folder counts only while it is the folder that was checked (Wave 17b, HUB-04): a link put in its place, or in the place of a folder above it, gives no code, takes no write, and names its reason, until the folder is back. */

import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fakeBackend } from "../../src/assistant/fakeBackend.js";
import { DiskCode, OUTSIDE_MESSAGE, safePath } from "../../src/core/codeFiles.js";
import { Drafts } from "../../src/core/drafts.js";
import { GitCodes } from "../../src/core/git.js";
import { initProject, Project } from "../../src/core/project.js";
import { scanProject } from "../../src/import/importStatus.js";
import { createApp } from "../../src/server/app.js";
import { acceptHubCode, codeFromHub, codeGiven, createHubApp, HUB_FILE } from "../../src/server/hub.js";
import { git, initRepo, ownGitWorld, put } from "./commitFixture.js";
import { Client, ok, tmpDir } from "./helpers.js";

ownGitWorld();
const cleanup: (() => unknown)[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const f of cleanup.splice(0).reverse()) await f();
});

const MOVED = "The code folder leads to another place now.";
const real = (p: string): string => fs.realpathSync.native(p);

/** A folder with code in a repository of its own, whose commit has the tag v1. `word`: the function in it. */
function codeIn(dir: string, word: string): string {
  put(dir, "src/main.ts", `export function ${word}() {}\n`);
  initRepo(dir);
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", word);
  git(dir, "tag", "v1");
  return dir;
}

type Place = "in the hub" | "outside the hub";
type Way = "through the hub" | "through a command on the project";
type Swap = "the folder itself" | "a folder above it";

/** A hub whose project "shop" has its code in `code/web`, in the hub or outside it, and "bank", whose model is not for shop's people. */
function world(place: Place) {
  const top = real(tmpDir());
  const hub = path.join(top, "hub");
  const [shop, bank] = [path.join(hub, "shop"), path.join(hub, "bank")];
  for (const dir of [shop, bank]) initProject(dir, { name: path.basename(dir) });
  codeIn(bank, "bankOnly");
  initRepo(shop);
  git(shop, "add", "-A");
  git(shop, "commit", "-q", "-m", "model");
  git(shop, "tag", "v1");
  const above = path.join(place === "in the hub" ? hub : top, "code");
  const folder = codeIn(path.join(above, "web"), "shopOnly");
  fs.writeFileSync(
    path.join(hub, HUB_FILE),
    JSON.stringify({
      version: 1,
      projects: [
        { id: "shop", path: "shop", codeRoot: place === "in the hub" ? "code/web" : folder },
        { id: "bank", path: "bank" },
      ],
    }),
  );
  acceptHubCode(hub);
  return { top, hub, shop, bank, above, folder };
}
type World = ReturnType<typeof world>;

function open(w: World, way: Way): Client {
  const bmo = { bmoBackend: fakeBackend({}) };
  if (way === "through a command on the project") return new Client("", {}, createApp(w.shop, { codeRoot: codeGiven(codeFromHub(w.shop).code), ...bmo }));
  const built = createHubApp(w.hub, { localAdmin: true, ...bmo });
  cleanup.push(() => built.hub.close());
  return new Client("", {}, built.app).header("X-DP-Project", "shop");
}

/** Put a link to another place where the folder, or the one above it, was. The answer puts it back. */
function swap(w: World, what: Swap): { back: () => void; elsewhere: string } {
  const at = what === "the folder itself" ? w.folder : w.above;
  let [to, elsewhere] = [w.bank, w.bank];
  if (what === "a folder above it") {
    to = path.join(w.top, "other");
    elsewhere = codeIn(path.join(to, "web"), "bankOnly");
    fs.cpSync(path.join(w.bank, "architecture"), path.join(elsewhere, "architecture"), { recursive: true });
  }
  fs.renameSync(at, `${at}-was`);
  fs.symlinkSync(to, at);
  return {
    elsewhere,
    back: () => {
      fs.unlinkSync(at);
      fs.renameSync(`${at}-was`, at);
    },
  };
}

const everyFile = (dir: string): string[] =>
  fs
    .readdirSync(dir, { recursive: true })
    .map(String)
    .filter((f) => !f.startsWith(".git"))
    .sort();

const cases = (["in the hub", "outside the hub"] as const).flatMap((place) =>
  (["through the hub", "through a command on the project"] as const).flatMap((way) => (["the folder itself", "a folder above it"] as const).map((what): [Place, Way, Swap] => [place, way, what])),
);

describe("a link in the place of a code folder", () => {
  it.each(cases)("%s, %s, %s: nothing is read from where it leads, on main, in a draft and at a git version", async (place, way, what) => {
    const w = world(place);
    const c = open(w, way);
    await ok(c.post("/api/elements", { kind: "softwareSystem", name: "Web" }));
    await ok(c.patch("/api/elements/web", { codePaths: ["src/main.ts"], keyCode: [{ path: "src/main.ts", name: "shopOnly" }] }));
    const { id } = await ok(c.post("/api/drafts", { title: "Plan" }));
    const versions = [c, c.header("X-DP-Model", `draft:${id}`), c.header("X-DP-Model", "ref:v1")];
    for (const v of versions) expect((await ok(v.get("/api/code/file", { path: "src/main.ts" }))).content).toContain("shopOnly");
    await ok(c.post("/api/import/scan", {}));

    const { back } = swap(w, what);
    for (const [i, v] of versions.entries()) {
      const answers = [
        await v.get("/api/code/file", { path: "architecture/workspace.json" }),
        await v.get("/api/code/file", { path: "src/main.ts" }),
        await v.get("/api/code/tree", { path: "" }),
        await v.get("/api/code/tree", { path: "src" }),
        await v.get("/api/code/search", { q: "bankOnly" }),
      ];
      expect(
        answers.map((r) => [r.status, r.json().detail]),
        `version ${i}`,
      ).toEqual(answers.map(() => [422, MOVED]));
    }
    const more = [
      await c.get("/api/code/key", { owner: "web" }),
      await c.get("/api/findings"),
      await c.get("/api/state"),
      await c.post("/api/bmo/preview", { task: "explain", element: "web", lens: "engineer" }),
    ];
    for (const r of more) {
      expect(r.status, r.text).toBe(200);
      expect(r.text).toContain(MOVED.slice(0, -1)); // it can end another sentence
      expect(r.text).not.toContain("bankOnly");
    }
    const scan = await c.post("/api/import/scan", {});
    expect([scan.status, scan.json().detail]).toEqual([422, MOVED]);

    back();
    for (const v of versions) expect((await ok(v.get("/api/code/file", { path: "src/main.ts" }))).content).toContain("shopOnly");
    expect((await ok(c.get("/api/state"))).codeOff).toBeUndefined();
  });

  it.each(cases)("%s, %s, %s: an apply, an undo and a redo write nothing there", async (place, way, what) => {
    const w = world(place);
    const c = open(w, way);
    const plan = async (title: string, file: string) => {
      const { id } = await ok(c.post("/api/drafts", { title }));
      await ok(c.header("X-DP-Model", `draft:${id}`).post("/api/code/file", { path: file, content: "x\n" }));
      return id as string;
    };
    await ok(c.post(`/api/drafts/${await plan("One", "one.ts")}/apply`, {}));
    const two = await plan("Two", "two.ts");
    expect(fs.existsSync(path.join(w.folder, "one.ts"))).toBe(true);

    const { back, elsewhere } = swap(w, what);
    put(elsewhere, "one.ts", "x\n"); // what the undo would take away
    const before = everyFile(elsewhere);
    const refused = await c.post(`/api/drafts/${two}/apply`, {});
    expect([refused.status, refused.json().conflicts]).toEqual([409, [{ label: "File two.ts", reason: MOVED }]]);
    for (const go of ["undo", "redo"]) expect((await ok(c.post(`/api/${go}`))).applied.codeLeft, go).toEqual([{ path: "one.ts", reason: MOVED }]);
    expect(everyFile(elsewhere)).toEqual(before);

    back();
    await ok(c.post(`/api/drafts/${two}/apply`, {}));
    expect(fs.existsSync(path.join(w.folder, "two.ts"))).toBe(true);
  });
});

describe("--code-root", () => {
  /** A project whose --code-root is the link `to`, which leads to the folder "one". */
  function linked() {
    const top = real(tmpDir());
    const root = path.join(top, "shop");
    initProject(root, { name: "Shop" });
    const [one, two, to] = [codeIn(path.join(top, "one"), "inOne"), codeIn(path.join(top, "two"), "inTwo"), path.join(top, "to")];
    fs.symlinkSync(one, to);
    return { root, one, two, to };
  }

  it("may be a link, and what it leads to is the code folder until dp ends", async () => {
    const { root, one, two, to } = linked();
    const c = new Client("", {}, createApp(root, { codeRoot: to }));
    expect((await ok(c.get("/api/code/file", { path: "src/main.ts" }))).content).toContain("inOne");
    fs.unlinkSync(to);
    fs.symlinkSync(two, to);
    const r = await c.get("/api/code/file", { path: "src/main.ts" });
    expect([r.status, r.json().detail]).toEqual([422, MOVED]);
    fs.unlinkSync(to);
    fs.symlinkSync(one, to);
    expect((await ok(c.get("/api/code/file", { path: "src/main.ts" }))).content).toContain("inOne");
  });

  it("lists nothing and scans nothing when it changes under a walk", () => {
    const { root, one, two, to } = linked();
    const project = new Project(root, to);
    const disk = new DiskCode(project);
    const lead = (folder: string) => {
      fs.unlinkSync(to);
      fs.symlinkSync(folder, to);
    };
    const during = (work: () => void) => () => {
      work();
      return false;
    };
    expect(disk.files({ skip: during(() => lead(one)) })).toEqual(["src/main.ts"]);
    expect(disk.files({ skip: during(() => lead(two)) })).toEqual([]);
    lead(one);
    expect(() =>
      scanProject(
        project,
        new Drafts(project),
        disk,
        during(() => lead(two)),
      ),
    ).toThrow(MOVED);
    expect(fs.existsSync(path.join(root, "architecture", "import", "evidence.json"))).toBe(false);
  });

  it("is held by every reader of the core too", () => {
    const { root, two, to } = linked();
    const project = new Project(root, to);
    const [disk, codes] = [new DiskCode(project), new GitCodes(project)];
    expect([disk.hasRoot, disk.files(), codes.at("v1").files?.()]).toEqual([true, ["src/main.ts"], ["src/main.ts"]]);
    fs.unlinkSync(to);
    fs.symlinkSync(two, to);
    expect([disk.hasRoot, disk.off, disk.kind("src"), disk.list(""), disk.files(), disk.read("src/main.ts"), disk.sizeOf("src/main.ts"), [...disk.readMany(["src/main.ts"])]]).toEqual([
      false,
      MOVED,
      null,
      [],
      [],
      null,
      null,
      [["src/main.ts", null]],
    ]);
    expect([codes.at("v1").hasRoot, codes.at("v1").off, codes.commitOf("v1")]).toEqual([false, MOVED, null]);
    expect(() => safePath(project, "src/main.ts")).toThrow(MOVED);
  });
});

it("everything in src that looks up a path of the code gives the project's place, not only the folder's name: the place holds the real path", () => {
  const looksUp = /\b(?:safePath|readPath|readCodeFile|writeCodeFile|inProtectedFolder|DiskCode|GitCodes|asSource|listTree)\([^()]*\bcodeRoot\b/;
  const files = fs.readdirSync("src", { recursive: true, encoding: "utf-8" }).filter((f) => f.endsWith(".ts"));
  expect(files.length).toBeGreaterThan(100);
  expect(files.filter((f) => looksUp.test(fs.readFileSync(path.join("src", f), "utf-8")))).toEqual([]);
});

describe("the project's own folder", () => {
  it("is read where it leads, as before: a folder that was moved and left a link works on", async () => {
    const top = real(tmpDir());
    const root = path.join(top, "shop");
    initProject(root, { name: "Shop" });
    put(root, "src/main.ts", "export const here = 1;\n");
    const c = new Client("", {}, createApp(root));
    fs.renameSync(root, path.join(top, "moved"));
    fs.symlinkSync(path.join(top, "moved"), root);
    expect((await ok(c.get("/api/code/file", { path: "src/main.ts" }))).content).toContain("here");
    expect(() => safePath(root, "../x")).toThrow(OUTSIDE_MESSAGE);
  });
});

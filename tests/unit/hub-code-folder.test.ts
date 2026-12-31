/** Code folders and own histories in a hub (Wave 17b, HUB-04, HUB-05, DRF-07): the settings routes and who may choose what from where, a clone's hub.json, a folder that comes and goes while dp runs, new projects and what is taken back when one fails, removals that must keep a history, and the command line. */

import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { confirmedFolder } from "../../src/core/codeFolderRecord.js";
import { keyDir } from "../../src/core/credentials.js";
import { gitJob } from "../../src/core/gitWriteRun.js";
import { BANK_DIR, initProject } from "../../src/core/project.js";
import { removalPlan } from "../../src/core/projectRemoval.js";
import { acceptHubCode, codeFromHub, createHubApp, HUB_FILE, HubError, readHubFile, writeHubFile } from "../../src/server/hub.js";
import type { ServerOptions } from "../../src/server/app.js";
import { ONLY_INSIDE_HUB } from "../../src/shared/codeFolderWords.js";
import type { HubInfo, HubProjectSettings, ProjectRemovalPreview } from "../../src/shared/types.js";
import { accept, git, hook, initRepo, ownGitWorld, put } from "./commitFixture.js";
import { Client, ok, ROLE_USERS, tmpDir, writeTestUsers } from "./helpers.js";
import { startStandIn } from "./standInService.js";

ownGitWorld();
const cleanup: (() => unknown)[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const f of cleanup.splice(0).reverse()) await f();
});

const real = (p: string): string => fs.realpathSync.native(p);
const hubText = (dir: string): string => fs.readFileSync(path.join(dir, HUB_FILE), "utf-8");
const quiet = () => vi.spyOn(console, "error").mockImplementation(() => {});

/** A hub with the projects "shop" and "bank" and a catalog, written by hand, with fields dp does not know. */
function hubDir(shop: Record<string, unknown> = {}, bank: Record<string, unknown> = {}): string {
  const dir = path.join(tmpDir(), "hub");
  for (const id of ["shop", "bank", "catalog"]) initProject(path.join(dir, id), { name: id === "shop" ? "Shop model" : id });
  put(dir, "shop/src/own.ts", "export const own = 1;\n");
  put(dir, "code/web/page.ts", "export const page = 1;\n");
  const file = {
    version: 1,
    name: "Team",
    catalog: "catalog",
    projects: [
      { id: "shop", path: "shop", ...shop, note: "kept" },
      { id: "bank", path: "bank", ...bank },
    ],
    theme: { kept: true },
  };
  fs.writeFileSync(path.join(dir, HUB_FILE), JSON.stringify(file, null, 2) + "\n");
  return dir;
}
/** Code outside the hub, by its real path: one through a link is asked about first. */
function repoDir(): string {
  const dir = path.join(real(tmpDir()), "repo");
  put(dir, "src/main.ts", "export const main = 1;\n");
  return dir;
}

function serveHub(dir: string, opts: ServerOptions = {}) {
  const built = createHubApp(dir, { localAdmin: true, ...opts });
  cleanup.push(() => built.hub.close());
  const c = new Client("", {}, built.app).from("127.0.0.1");
  return { hub: built.hub, c, here: c.header("X-DP-Local", "1"), far: c.from("192.0.2.7").header("X-DP-Local", "1") };
}
const on = (c: Client, project: string): Client => c.header("X-DP-Project", project);
const SETTINGS = "/api/hub/projects/shop/settings";
const SHOP = "/api/hub/projects/shop";
const settings = async (c: Client): Promise<HubProjectSettings> => ok(c.get(SETTINGS));
const files = async (c: Client, at = ""): Promise<string[]> => (await ok(on(c, "shop").get("/api/code/tree", { path: at }))).entries.map((e: { path: string }) => e.path);
const problemOf = async (c: Client): Promise<string | undefined> => ((await ok(c.get("/api/hub"))) as HubInfo).projects.find((p) => p.id === "shop")?.codeProblem;
const ONLY_INSIDE = ONLY_INSIDE_HUB;
const FOR_OTHERS = "The code folder of this project cannot be used. Someone who runs the hub can fix it in the project's settings.";

describe("hub.json", () => {
  it("an old one opens and stays as it is, byte for byte, and a project without a code folder reads its own", async () => {
    const dir = hubDir();
    const before = hubText(dir);
    const { c, here } = serveHub(dir);
    expect(await settings(here)).toEqual({ id: "shop", name: "Shop model", folder: "shop", codeRoot: null, codeFolder: "shop", problem: null, sharedWith: [], anywhere: true, plannedCode: 0 });
    expect(await files(c, "src")).toEqual(["src/own.ts"]);
    expect(await problemOf(c)).toBeUndefined();
    expect((await ok(on(c, "shop").get("/api/state"))).codeRoot).toBe(path.join(dir, "shop"));
    await ok(here.patch(SHOP, { codeRoot: null }));
    await ok(here.patch(SHOP, { codeRoot: "shop" }));
    expect(hubText(dir)).toBe(before);
    writeHubFile(dir, readHubFile(dir));
    expect(hubText(dir)).toBe(before);
  });

  it("refuses a code folder or a history ID of the wrong kind, as it does its other fields", () => {
    for (const codeRoot of ["", "  ", 7, null, ["a"]]) expect(() => readHubFile(hubDir({ codeRoot })), JSON.stringify(codeRoot)).toThrow(/"codeRoot" must be the path of a folder/);
    for (const gitByDp of ["", "abc", "G".repeat(32), 1, null]) expect(() => readHubFile(hubDir({ gitByDp })), JSON.stringify(gitByDp)).toThrow(HubError);
    const dir = hubDir({ codeRoot: "code", gitByDp: "0123456789abcdef".repeat(2) });
    const before = hubText(dir);
    writeHubFile(dir, readHubFile(dir));
    expect(hubText(dir)).toBe(before);
  });
});

describe("choosing the code folder", () => {
  it("in the hub from anywhere: hub.json gets it, everything else in it stays, and the project reads the new folder at once", async () => {
    const dir = hubDir();
    const { c, far } = serveHub(dir);
    expect(await files(c)).toContain("src");
    const said = quiet();
    expect(await ok(far.patch(SHOP, { codeRoot: "code/web" }))).toMatchObject({ codeRoot: "code/web", codeFolder: "code/web", problem: null, anywhere: false });
    expect(said.mock.calls.flat().join()).toContain('The code folder of project "shop"');
    const now = JSON.parse(hubText(dir));
    expect(now.projects[0]).toEqual({ id: "shop", path: "shop", codeRoot: "code/web", note: "kept" });
    expect(now.theme).toEqual({ kept: true });
    expect(await files(c)).toEqual(["page.ts"]);
    expect(confirmedFolder(dir, "shop")).toBeNull();
    // Back to the project's own folder: the field goes.
    await ok(far.patch(SHOP, { codeRoot: null }));
    expect(JSON.parse(hubText(dir)).projects[0]).toEqual({ id: "shop", path: "shop", note: "kept" });
    expect(await files(c, "src")).toEqual(["src/own.ts"]);
  });

  it("outside the hub only at this computer, and then this computer remembers it", async () => {
    const dir = hubDir();
    const repo = repoDir();
    const before = hubText(dir);
    const { c, here, far } = serveHub(dir);
    // Another computer, no header, a proxy in front, another name for the server: the same words, whether the folder is there or not.
    const elsewhere = { far, "no header": c, proxied: here.header("X-Forwarded-For", "192.0.2.7") };
    for (const [name, x] of Object.entries(elsewhere)) {
      for (const codeRoot of [repo, path.join(repo, "gone"), path.relative(dir, repo)]) {
        const r = await x.patch(SHOP, { codeRoot });
        expect([r.status, r.json().detail], `${name} ${codeRoot}`).toEqual([403, ONLY_INSIDE]);
      }
      expect((await settings(x)).anywhere, name).toBe(false);
    }
    const tunnel = serveHub(dir, { localAdmin: false }).here;
    expect((await tunnel.patch(SHOP, { codeRoot: repo })).status).toBe(403);
    expect([hubText(dir), confirmedFolder(dir, "shop")]).toEqual([before, null]);

    quiet();
    expect(await ok(here.patch(SHOP, { codeRoot: repo }))).toMatchObject({ codeRoot: repo, codeFolder: real(repo), problem: null, anywhere: true });
    expect(confirmedFolder(dir, "shop")).toBe(real(repo));
    expect(await files(c, "src")).toEqual(["src/main.ts"]);
    // Another folder: the record of the first one goes.
    await ok(far.patch(SHOP, { codeRoot: "code" }));
    expect(confirmedFolder(dir, "shop")).toBeNull();
  });

  it("refuses with a reason what is no code folder, a wrong body, the catalog and an unknown project, and writes nothing", async () => {
    const dir = hubDir();
    const before = hubText(dir);
    const { here } = serveHub(dir);
    for (const [codeRoot, said] of [
      ["bank", /project "bank"/],
      [".", /holds the hub folder/],
      ["gone", /does not exist/],
      ["", /Name the code folder/],
      [7, /"codeRoot" must be/],
      [undefined, /Say which code folder/],
    ] as const) {
      const r = await here.patch(SHOP, { codeRoot });
      expect(r.status, r.text).toBe(422);
      expect(r.json().detail).toMatch(said);
    }
    expect((await here.patch(SHOP, { codeRoot: "code", shared: "yes" })).status).toBe(422);
    for (const r of [await here.get("/api/hub/projects/catalog/settings"), await here.patch("/api/hub/projects/catalog", { codeRoot: "code" })])
      expect([r.status, r.json().detail]).toEqual([422, "The shared catalog has no code folder."]);
    expect((await here.get("/api/hub/projects/nope/settings")).status).toBe(404);
    expect(hubText(dir)).toBe(before);
  });

  it("needs hub.admin, and a server that may write", async () => {
    const dir = hubDir();
    writeTestUsers(dir, ROLE_USERS);
    const { here } = serveHub(dir);
    const engineer = (await here.as("engineer")).header("X-DP-Local", "1");
    expect((await engineer.get(SETTINGS)).status).toBe(403);
    expect((await engineer.patch(SHOP, { codeRoot: "code" })).status).toBe(403);
    expect((await here.patch(SHOP, { codeRoot: "code" })).status).toBe(401);
    const reading = serveHub(hubDir(), { readOnly: true }).here;
    expect((await reading.patch(SHOP, { codeRoot: "code" })).status).toBe(403);
  });

  it("asks before two projects share code, and names the other one", async () => {
    const dir = hubDir({ name: "The shop", codeRoot: "code" });
    const { here } = serveHub(dir);
    const before = hubText(dir);
    const r = await here.patch("/api/hub/projects/bank", { codeRoot: "code/web" });
    expect(r.status).toBe(409);
    expect(r.json()).toEqual({ detail: expect.stringContaining('The project "The shop" uses this code folder too'), sharedWith: ["The shop"] });
    expect(hubText(dir)).toBe(before);
    quiet();
    expect((await ok(here.patch("/api/hub/projects/bank", { codeRoot: "code/web", shared: true }))).sharedWith).toEqual(["The shop"]);
    expect((await settings(here)).sharedWith).toEqual(["bank"]);
  });

  it("outside the hub, says first where a link leads: 409 until the request names that folder, for a new project too", async () => {
    const dir = hubDir();
    const repo = repoDir();
    const [link, other] = [path.join(real(tmpDir()), "link"), repoDir()];
    fs.symlinkSync(repo, link);
    fs.symlinkSync(repo, path.join(dir, "way-out"));
    const before = [hubText(dir), fs.readdirSync(dir).sort()];
    const { here, far, c } = serveHub(dir);
    const send = { patch: (x: Client, b: Record<string, unknown>) => x.patch(SHOP, b), post: (x: Client, b: Record<string, unknown>) => x.post("/api/hub/projects", { id: "new", ...b }) };
    for (const [name, ask] of Object.entries(send)) {
      for (const codeRoot of [link, "way-out"]) {
        for (const leadsTo of [undefined, "", link, other]) {
          const r = await ask(here, { codeRoot, leadsTo, shared: true });
          expect([r.status, r.json()], `${name} ${codeRoot} ${leadsTo}`).toEqual([409, { detail: expect.stringContaining(`leads to another folder: ${repo}.`), leadsTo: repo }]);
        }
        // From elsewhere it is refused as before, whatever the request says it knows.
        for (const x of [far, c]) {
          const r = await ask(x, { codeRoot, leadsTo: repo });
          expect([r.status, r.json()], `${name} ${codeRoot}`).toEqual([403, { detail: ONLY_INSIDE }]);
        }
      }
      const r = await ask(here, { codeRoot: link, leadsTo: 7 });
      expect([r.status, r.json().detail], name).toEqual([422, '"leadsTo" must be the folder that the answer about the path gave.']);
    }
    expect([hubText(dir), fs.readdirSync(dir).sort(), confirmedFolder(dir, "shop"), confirmedFolder(dir, "new")]).toEqual([...before, null, null]);
    quiet();
    expect(await ok(here.patch(SHOP, { codeRoot: link, leadsTo: repo }))).toMatchObject({ codeRoot: link, codeFolder: repo, problem: null });
    expect(confirmedFolder(dir, "shop")).toBe(repo);
    // Then who else reads it is asked, about that folder.
    const shared = await here.post("/api/hub/projects", { id: "new", codeRoot: "way-out", leadsTo: repo });
    expect([shared.status, shared.json().sharedWith]).toEqual([409, ["shop"]]);
    await ok(here.post("/api/hub/projects", { id: "new", codeRoot: "way-out", leadsTo: repo, shared: true }));
    expect(confirmedFolder(dir, "new")).toBe(repo);
  });

  it("writes one line for each folder that somebody confirms, also when hub.json has it already", async () => {
    const repo = repoDir();
    const dir = hubDir({ codeRoot: repo });
    const { here, far } = serveHub(dir);
    const log = quiet();
    const lines = (): string[] => log.mock.calls.splice(0).map((a) => String(a[0]));
    const confirmed = (id: string) => `The folder ${repo} was confirmed on this computer as the code folder of project "${id}" in the hub ${dir} (by sign-in off)`;
    for (let i = 0; i < 2; i++) {
      await ok(here.patch(SHOP, { codeRoot: repo }));
      expect(lines()).toEqual([confirmed("shop")]);
    }
    await ok(here.post("/api/hub/projects", { id: "new", codeRoot: repo, shared: true }));
    expect(lines()).toEqual([confirmed("new")]);
    await ok(far.patch(SHOP, { codeRoot: "code" }));
    expect(lines()).toEqual([`The code folder of project "shop" in the hub ${dir} is now ${real(path.join(dir, "code"))} (by sign-in off)`]);
    await ok(far.patch(SHOP, { codeRoot: "code" }));
    expect(lines()).toEqual([]);
  });

  it("waits for git: refused while dP runs it in the project's repository, or in the one of the code", async () => {
    const dir = hubDir();
    const { here } = serveHub(dir);
    const before = hubText(dir);
    for (const repo of [path.join(dir, "shop"), path.join(dir, "code")]) {
      initRepo(repo);
      let end = (): void => undefined;
      const job = gitJob(real(path.join(repo, ".git")), () => new Promise<void>((resolve) => (end = resolve)));
      const r = await here.patch(SHOP, { codeRoot: "code" });
      expect([r.status, r.json().detail], repo).toEqual([409, "dP is running git in this repository at the moment. The code folder was not changed. Try again when that has ended."]);
      if (repo.endsWith("shop")) expect((await here.delete(SHOP)).status).toBe(409);
      end();
      await job;
    }
    expect(hubText(dir)).toBe(before);
    quiet();
    await ok(here.patch(SHOP, { codeRoot: "code" }));
  });

  it("puts the record back when hub.json cannot be written", async () => {
    if (process.getuid?.() === 0) return; // root can write there
    const dir = hubDir();
    const { hub } = serveHub(dir);
    fs.chmodSync(dir, 0o555);
    try {
      await expect(hub.setCodeFolder("shop", repoDir(), { here: true })).rejects.toThrow();
    } finally {
      fs.chmodSync(dir, 0o755);
    }
    expect(confirmedFolder(dir, "shop")).toBeNull();
    expect(readHubFile(dir).projects[0]?.codeRoot).toBeUndefined();
  });

  it("closes the testing session of the old app first, so its intercept points answer no more", async () => {
    const target = await startStandIn();
    cleanup.push(() => target.close());
    const dir = path.join(tmpDir(), "hub");
    initProject(path.join(dir, "shop"), { demo: true, from: BANK_DIR });
    fs.mkdirSync(path.join(dir, "code"));
    fs.writeFileSync(path.join(dir, HUB_FILE), JSON.stringify({ version: 1, projects: [{ id: "shop", path: "shop" }] }));
    const { c, here } = serveHub(dir);
    const shop = on(c, "shop");
    const [rel] = (await ok(shop.get("/api/state"))).relationships;
    await ok(shop.patch(`/api/elements/${rel.destinationId}`, { runUrl: target.url }));
    const point = await ok(shop.post("/api/testing/points", { relationshipId: rel.id }));
    expect((await fetch(`${point.url}/ping`)).status).toBeLessThan(600);
    quiet();
    await ok(here.patch(SHOP, { codeRoot: "code" }));
    await expect(fetch(`${point.url}/ping`)).rejects.toThrow();
  });
});

describe("a hub.json that came with a clone", () => {
  it("shows no code of the folder it names until somebody confirms it here, and tells only people who run the hub which folder that is", async () => {
    const repo = repoDir();
    const dir = hubDir({ codeRoot: repo });
    writeTestUsers(dir, ROLE_USERS);
    const before = hubText(dir);
    const { c, here, far } = serveHub(dir);
    const [admin, engineer] = [await c.as("architect"), await c.as("engineer")];
    const tree = await on(engineer, "shop").get("/api/code/tree", { path: "" });
    expect([tree.status, tree.json().detail]).toEqual([422, "The code folder of this project cannot be used. Nobody has confirmed this folder on the computer that runs dP."]);
    const state = await on(engineer, "shop").get("/api/state");
    expect(state.json()).toMatchObject({ codeRoot: null, codeOff: tree.json().detail });
    expect(await problemOf(admin)).toBe(`Nobody has confirmed the folder ${repo} on the computer that runs dP.`);
    expect(await problemOf(engineer)).toBe(FOR_OTHERS);
    for (const r of [state, await engineer.get("/api/hub"), await engineer.get("/api/home")]) expect(r.text).not.toContain(path.basename(path.dirname(repo)));

    // From another computer the same folder cannot be confirmed; here it can, by choosing it again.
    const farAdmin = await far.as("architect");
    expect((await farAdmin.patch(SHOP, { codeRoot: repo })).status).toBe(403);
    const mine = await here.as("architect");
    expect(await settings(mine)).toMatchObject({ codeRoot: repo, codeFolder: repo, problem: "Nobody has confirmed this folder on the computer that runs dP.", toConfirm: true, anywhere: true });
    const after = await ok(mine.patch(SHOP, { codeRoot: repo }));
    expect(after.problem).toBeNull();
    expect(after).not.toHaveProperty("toConfirm");
    expect(hubText(dir)).toBe(before);
    expect(await files(engineer, "src")).toEqual(["src/main.ts"]);
    // Whoever does not run the hub gets the folder's name, not where it is.
    expect((await ok(on(engineer, "shop").get("/api/state"))).codeRoot).toBe("repo");
    expect((await ok(on(admin, "shop").get("/api/state"))).codeRoot).toBe(real(repo));
    expect(await problemOf(admin)).toBeUndefined();
  });

  it("no answer to somebody without hub.admin says where the code folder is, also when it is gone", async () => {
    const repo = repoDir();
    const mark = path.basename(path.dirname(repo));
    const dir = hubDir({ codeRoot: repo });
    writeTestUsers(dir, ROLE_USERS);
    acceptHubCode(dir);
    const { hub, c } = serveHub(dir);
    const engineer = on(await c.as("engineer"), "shop");
    const { app } = hub.load("shop", path.join(dir, "shop"));
    const routes = [...new Set(app.routes.filter((r) => r.method === "GET" && r.path.startsWith("/api/") && !/[:*]/.test(r.path)).map((r) => r.path))];
    expect(routes.length).toBeGreaterThan(40);
    quiet();
    await ok(engineer.post("/api/import/scan", {}));
    const { id } = await ok(engineer.post("/api/drafts", { title: "Plan" }));
    await ok(engineer.header("X-DP-Model", `draft:${id}`).post("/api/code/file", { path: "src/new.ts", content: "x\n" }));
    const more = [
      "/api/code/file?path=src/main.ts",
      "/api/code/file?path=src/gone.ts",
      "/api/code/file?path=/etc/hosts",
      "/api/code/tree?path=src",
      "/api/code/tree?path=gone",
      "/api/code/search?q=main",
      `/api/drafts/${id}/plan?against=disk`,
      `/api/drafts/${id}/plan?against=ref:x`,
      `/api/drafts/${id}/apply-preview`,
    ];
    const look = async (when: string): Promise<void> => {
      for (const url of [...routes, ...more]) expect((await engineer.get(url)).text, `${url} ${when}`).not.toContain(mark);
    };
    await look("as it is");
    fs.renameSync(repo, `${repo}-away`);
    await look("gone");
    for (const r of [await engineer.post("/api/import/scan", {}), await engineer.post(`/api/drafts/${id}/apply`, {})]) expect(r.text).not.toContain(mark);
  });

  it("a name that no disk takes is a problem of that project alone", async () => {
    for (const codeRoot of ["a\u0000b", "x".repeat(5000), `/${"y/".repeat(3000)}`]) {
      const { c } = serveHub(hubDir({ codeRoot }));
      expect((await on(c, "shop").get("/api/state")).status, codeRoot.slice(0, 10)).toBe(200);
      expect(await problemOf(c), codeRoot.slice(0, 10)).toBeTruthy();
    }
  });

  it("nothing reads or plans code there meanwhile, and each says why", async () => {
    const dir = hubDir({ codeRoot: repoDir() });
    const { c } = serveHub(dir);
    const shop = on(c, "shop");
    quiet();
    const { id } = await ok(shop.post("/api/drafts", { title: "Plan" }));
    const draft = shop.header("X-DP-Model", `draft:${id}`);
    const why = "The code folder of this project cannot be used. Nobody has confirmed this folder on the computer that runs dP.";
    for (const [name, r] of Object.entries({
      read: await shop.get("/api/code/file", { path: "src/main.ts" }),
      plan: await draft.post("/api/code/file", { path: "src/new.ts", content: "x\n" }),
      search: await shop.get("/api/code/search", { q: "main" }),
      scan: await shop.post("/api/import/scan", {}),
    }))
      expect([r.status, r.json().detail], name).toEqual([422, why]);
    // The model itself is there as before: a draft without planned code can be applied.
    await ok(draft.post("/api/elements", { kind: "person", name: "Guest" }));
    await ok(shop.post(`/api/drafts/${id}/apply`, {}));
  });

  it("never stops the hub: a project whose folder is refused opens without code, and the others as before", async () => {
    const dir = hubDir({ codeRoot: "bank" });
    const { c } = serveHub(dir);
    expect((await on(c, "shop").get("/api/state")).status).toBe(200);
    expect((await ok(on(c, "bank").get("/api/state"))).codeRoot).toBe(path.join(dir, "bank"));
    expect(await problemOf(c)).toBe(`${real(path.join(dir, "bank"))} is, holds or is in the folder of the project "bank".`);
  });
});

describe("while dP runs", () => {
  /** A draft of "shop" that plans a new code file. */
  async function plannedDraft(c: Client): Promise<{ id: string; apply: () => ReturnType<Client["post"]> }> {
    const shop = on(c, "shop");
    const { id } = await ok(shop.post("/api/drafts", { title: "Plan" }));
    await ok(shop.header("X-DP-Model", `draft:${id}`).post("/api/code/file", { path: "src/new.ts", content: "export {};\n" }));
    return { id, apply: () => shop.post(`/api/drafts/${id}/apply`, {}) };
  }

  it("applying a draft writes its planned code to the code folder, and the settings count such drafts", async () => {
    const dir = hubDir();
    const repo = repoDir();
    const { c, here } = serveHub(dir);
    quiet();
    await ok(here.patch(SHOP, { codeRoot: repo }));
    const draft = await plannedDraft(c);
    expect((await settings(here)).plannedCode).toBe(1);
    await ok(draft.apply());
    expect(fs.readFileSync(path.join(repo, "src", "new.ts"), "utf-8")).toBe("export {};\n");
    expect(fs.existsSync(path.join(dir, "shop", "src", "new.ts"))).toBe(false);
  });

  it("a code folder that disappears is never made again: the apply is refused before anything is written", async () => {
    const dir = hubDir();
    const repo = repoDir();
    let time = 1_800_000_000_000;
    const { c, here } = serveHub(dir, { now: () => time });
    quiet();
    await ok(here.patch(SHOP, { codeRoot: repo }));
    const draft = await plannedDraft(c);
    fs.renameSync(repo, `${repo}-away`);
    const model = fs.readFileSync(path.join(dir, "shop", "architecture", "workspace.json"), "utf-8");
    const r = await draft.apply();
    expect([r.status, fs.existsSync(repo)], r.text).toEqual([409, false]);
    expect(r.json().conflicts).toEqual([{ label: "File src/new.ts", reason: "The code folder is not there any more." }]);
    expect(fs.readFileSync(path.join(dir, "shop", "architecture", "workspace.json"), "utf-8")).toBe(model);

    // A look at the settings finds it gone; from then on the project has no code, and says so.
    expect((await settings(here)).problem).toBe(`The folder ${real(path.dirname(repo))}/repo does not exist.`);
    expect((await on(c, "shop").get("/api/code/tree", { path: "" })).json().detail).toBe(FOR_OTHERS);
    const again = await draft.apply();
    expect(again.json().conflicts).toEqual([{ label: "File src/new.ts", reason: FOR_OTHERS }]);
    expect(fs.existsSync(repo)).toBe(false);
    // Put back, it is found again without a restart, though not looked for on every request.
    fs.renameSync(`${repo}-away`, repo);
    expect((await on(c, "shop").get("/api/code/tree", { path: "" })).status).toBe(422);
    time += 2001;
    expect(await files(c, "src")).toEqual(["src/main.ts"]);
    await ok(draft.apply());
    expect(fs.existsSync(path.join(repo, "src", "new.ts"))).toBe(true);
  });

  it("a change of hub.json by hand counts from the next request", async () => {
    const dir = hubDir();
    const { c } = serveHub(dir);
    expect(await files(c, "src")).toEqual(["src/own.ts"]);
    const f = readHubFile(dir);
    writeHubFile(dir, { ...f, projects: f.projects.map((p) => (p.id === "shop" ? { ...p, codeRoot: "code/web" } : p)) });
    expect(await files(c)).toEqual(["page.ts"]);
  });
});

describe("a new project", () => {
  const add = (c: Client, body: Record<string, unknown>) => c.post("/api/hub/projects", { id: "new", ...body });

  it("can have its own history and a code folder", async () => {
    const dir = hubDir();
    const repo = repoDir();
    const { c, here } = serveHub(dir);
    await ok(add(here, { ownHistory: true, codeRoot: repo }));
    const entry = readHubFile(dir).projects.find((p) => p.id === "new");
    expect(entry).toEqual({ id: "new", path: "new", codeRoot: repo, madeByDp: true, gitByDp: fs.readFileSync(path.join(dir, "new", ".git", "dp-made"), "utf-8").trim() });
    expect(Object.keys(JSON.parse(hubText(dir)).projects[2])).toEqual(["id", "path", "codeRoot", "madeByDp", "gitByDp"]);
    expect((await ok(on(c, "new").get("/api/code/tree", { path: "src" }))).entries).toHaveLength(1);
    expect(await ok(on(c, "new").get("/api/commit"))).toMatchObject({ can: true, refused: null });
    // Without either, the entry has neither field.
    await ok(c.post("/api/hub/projects", { id: "plain" }));
    expect(readHubFile(dir).projects.at(-1)).toEqual({ id: "plain", path: "plain", madeByDp: true });
    expect(fs.existsSync(path.join(dir, "plain", ".git"))).toBe(false);
  });

  it("takes a folder with a model when it is in no repository", async () => {
    const dir = hubDir();
    const { c } = serveHub(dir);
    initProject(path.join(dir, "old"), { name: "Old" });
    await ok(add(c, { path: "old", adopt: true, ownHistory: true }));
    expect(readHubFile(dir).projects.at(-1)).toMatchObject({ id: "new", path: "old", gitByDp: expect.stringMatching(/^[0-9a-f]{32}$/) });
  });

  it("is refused before anything is written", async () => {
    const dir = hubDir({ codeRoot: "code" });
    fs.mkdirSync(path.join(dir, "cloned", ".git"), { recursive: true });
    const before = [hubText(dir), fs.readdirSync(dir).sort()];
    const { c, here, far } = serveHub(dir);
    const repo = repoDir();
    for (const [x, body, status, said] of [
      [here, { template: "demo", ownHistory: true }, 422, /The demo bank is a sample/],
      [here, { path: "cloned", ownHistory: true }, 422, /has a \.git already/],
      [here, { ownHistory: "yes" }, 422, /"ownHistory" must be/],
      [here, { path: "code" }, 422, /is in, or holds, the code folder of the project "shop"/],
      [here, { path: "code/inner" }, 422, /is in, or holds, the code folder of the project "shop"/],
      [here, { codeRoot: "bank" }, 422, /project "bank"/],
      [here, { codeRoot: "code/web" }, 409, /uses this code folder too/],
      [far, { codeRoot: repo }, 403, /^Only a folder inside the hub can be chosen here\./],
      [c, { codeRoot: repo }, 403, /^Only a folder inside the hub can be chosen here\./],
    ] as const) {
      const r = await add(x, body);
      expect(r.status, `${JSON.stringify(body)} ${r.text}`).toBe(status);
      expect(r.json().detail).toMatch(said);
      expect([hubText(dir), fs.readdirSync(dir).sort()], JSON.stringify(body)).toEqual(before);
    }
    expect(fs.readdirSync(path.join(dir, "cloned"))).toEqual([".git"]);
    expect(confirmedFolder(dir, "new")).toBeNull();
    // What lies beside the code of a project is offered, as what lies beside a project is.
    for (const name of ["a", "b", "c"]) fs.mkdirSync(path.join(dir, "repos", name), { recursive: true });
    quiet();
    await ok(here.patch(SHOP, { codeRoot: "repos/a" }));
    expect((await ok(here.get("/api/hub/folders"))).folders.map((f: { path: string }) => f.path)).toEqual(["cloned", "code", "code/web", "repos/b", "repos/c"]);
    fs.rmSync(path.join(dir, "repos"), { recursive: true });
    await ok(here.patch(SHOP, { codeRoot: "code" }));
    // The dialog can say beforehand where a history of its own is not possible.
    const folders = await ok(here.get("/api/hub/folders"));
    expect(folders.repository).toBeNull();
    expect(folders.folders).toEqual([{ path: "cloned", model: null, code: false, git: true }]);
    initRepo(dir);
    expect((await ok(here.get("/api/hub/folders"))).repository).toBe("hub");
    expect((await add(here, { ownHistory: true })).json().detail).toBe('This folder is already inside the repository "hub"; its history is kept there.');
    expect(fs.existsSync(path.join(dir, "new"))).toBe(false);
  });

  it("that fails later takes back exactly what it made: the repository, .gitignore, the model and the record", () => {
    const dir = hubDir();
    const { hub } = serveHub(dir);
    const before = hubText(dir);
    const folder = path.join(dir, "mine");
    put(folder, "notes.txt", "mine\n");
    put(folder, ".gitignore", "*.log\n");
    const fail = (): never => {
      expect(fs.existsSync(path.join(folder, ".git", "dp-made"))).toBe(true);
      expect(confirmedFolder(dir, "new")).not.toBeNull();
      throw new Error("no room");
    };
    expect(() => hub.addProject("new", "", "mine", "empty", false, fail, { ownHistory: true, code: { typed: repoDir(), here: true } })).toThrow("no room");
    expect(fs.readdirSync(folder).sort()).toEqual([".gitignore", "notes.txt"]);
    expect(fs.readFileSync(path.join(folder, ".gitignore"), "utf-8")).toBe("*.log\n");
    expect([hubText(dir), confirmedFolder(dir, "new")]).toEqual([before, null]);
  });
});

describe("a hub.json that names the hub's own folder, or one above it, as somebody's code folder", () => {
  it("keeps nobody else from a new project, a folder to start from or a code folder of their own", async () => {
    for (const codeRoot of [".", "..", "/"]) {
      const dir = hubDir({}, { codeRoot });
      put(dir, "legacy/src/a.ts", "a\n");
      const { here } = serveHub(dir);
      quiet();
      expect(
        (await ok(here.get("/api/hub/folders"))).folders.map((f: { path: string }) => f.path),
        codeRoot,
      ).toContain("legacy");
      await ok(here.post("/api/hub/projects", { id: "cards" }));
      expect((await ok(here.patch(SHOP, { codeRoot: "legacy" }))).sharedWith, codeRoot).toEqual([]);
    }
  });
});

describe("removing a project", () => {
  const preview = async (c: Client, id: string): Promise<ProjectRemovalPreview> => ok(c.get(`/api/hub/projects/${id}/removal`));
  const remove = (c: Client, id: string, body: Record<string, unknown>) => c.req("DELETE", `/api/hub/projects/${id}`, { deleteFiles: true, ...body });

  /** A project in a folder with a file of somebody's own, so that the folder stays; its history is dp's. */
  async function owned(c: Client, dir: string): Promise<string> {
    const folder = path.join(dir, "mine");
    put(folder, "notes.txt", "mine\n");
    await ok(c.post("/api/hub/projects", { id: "mine", path: "mine", ownHistory: true }));
    return folder;
  }

  it("takes a history that dP made and that holds nothing else, after the person said which one", async () => {
    const dir = hubDir();
    const { c } = serveHub(dir);
    const folder = await owned(c, dir);
    const first = await preview(c, "mine");
    expect(first).toMatchObject({ whole: false, paths: ["mine/architecture", "mine/.git"], history: { commits: 0, goes: true, state: null } });
    const without = await remove(c, "mine", { paths: first.paths });
    expect([without.status, without.json().detail]).toEqual([
      422,
      'The project\'s git history would be deleted too. Look at the list again, and send "historyState": the "state" of the history in it.',
    ]);
    git(folder, "add", "architecture", ".gitignore");
    git(folder, "commit", "-q", "-m", "first");
    // A commit since: the null that was given is not how it is any more.
    const changed = await remove(c, "mine", { paths: first.paths, historyState: null });
    expect([changed.status, changed.json().detail]).toEqual([409, "The files to delete changed since the list was shown. Look again."]);
    hook(folder, "pre-commit", "exit 0");
    accept(folder);
    const programs = (): string => fs.readFileSync(path.join(keyDir(), "git-programs-accepted.json"), "utf-8");
    expect(programs()).toContain(real(folder));
    const now = await preview(c, "mine");
    expect(now.history).toEqual({ commits: 1, notPushed: 1, goes: true, state: expect.any(String) });
    // Not only the current branch: what is on another one goes too.
    git(folder, "branch", "side");
    expect((await remove(c, "mine", { paths: now.paths, historyState: now.history?.state })).status).toBe(409);
    git(folder, "branch", "-D", "side");
    quiet();
    expect(await ok(remove(c, "mine", { paths: now.paths, historyState: now.history?.state }))).toMatchObject({ deleted: ["mine/architecture", "mine/.git"], failed: [] });
    expect(fs.readdirSync(folder).sort()).toEqual([".gitignore", "notes.txt"]);
    // The OK for the programs of a repository that is gone would count for the next one at that place.
    expect(programs()).not.toContain(path.basename(folder));
  });

  it("a history made since the list was shown, where there was none, asks to look again", async () => {
    const dir = hubDir();
    const { c } = serveHub(dir);
    await ok(c.post("/api/hub/projects", { id: "mine" }));
    const seen = await preview(c, "mine");
    expect(seen).toMatchObject({ whole: true, paths: ["mine"], history: null });
    const folder = path.join(dir, "mine");
    initRepo(folder);
    git(folder, "add", "architecture");
    git(folder, "commit", "-q", "-m", "mine");
    expect((await remove(c, "mine", { paths: seen.paths, historyState: null })).status).toBe(409);
    expect((await preview(c, "mine")).history).toMatchObject({ commits: 1, goes: true });
    expect(fs.existsSync(path.join(folder, ".git"))).toBe(true);
  });

  it("with no commit yet, null is its state", async () => {
    const dir = hubDir();
    const { c } = serveHub(dir);
    const folder = await owned(c, dir);
    quiet();
    await ok(remove(c, "mine", { paths: (await preview(c, "mine")).paths, historyState: null }));
    expect(fs.existsSync(path.join(folder, ".git"))).toBe(false);
  });

  it("keeps a history with somebody's own work in it, and says why; its state is not asked for then", async () => {
    const dir = hubDir();
    const { c } = serveHub(dir);
    const folder = await owned(c, dir);
    git(folder, "add", "notes.txt");
    git(folder, "commit", "-q", "-m", "mine");
    const p = await preview(c, "mine");
    expect(p).toMatchObject({ paths: ["mine/architecture"], history: { goes: false, why: expect.stringContaining("other files than the project's model") } });
    quiet();
    await ok(remove(c, "mine", { paths: p.paths }));
    expect(git(folder, "show", "HEAD:notes.txt")).toBe("mine\n");
  });

  it("looks again right before it deletes: what changed while the testing session was closed keeps every file", async () => {
    type Change = (dir: string, folder: string) => unknown;
    const jobs: (() => void)[] = [];
    const changes: Record<string, { made?: true; change: Change }> = {
      "a commit": { change: (_, folder) => (git(folder, "add", "architecture"), git(folder, "commit", "-q", "-m", "late")) },
      "somebody's own work": { change: (_, folder) => git(folder, "add", "notes.txt") },
      "another project's code folder in it": {
        made: true,
        change: (dir, folder) => {
          fs.mkdirSync(path.join(folder, "lib"));
          const f = readHubFile(dir);
          writeHubFile(dir, { ...f, projects: f.projects.map((p) => (p.id === "bank" ? { ...p, codeRoot: "mine/lib" } : p)) });
        },
      },
      "the project itself, added again": {
        change: (dir) => {
          const f = readHubFile(dir);
          writeHubFile(dir, { ...f, projects: [...f.projects, { id: "mine", path: "mine" }] });
        },
      },
      "git that dP runs there": { change: (_, folder) => void gitJob(real(path.join(folder, ".git")), () => new Promise<void>((resolve) => jobs.push(resolve))) },
    };
    for (const [what, { made, change }] of Object.entries(changes)) {
      const dir = hubDir();
      const { hub, c } = serveHub(dir);
      const folder = made ? path.join(dir, "mine") : await owned(c, dir);
      if (made) await ok(c.post("/api/hub/projects", { id: "mine", path: "mine", ownHistory: true }));
      const seen = await preview(c, "mine");
      expect(seen.whole, what).toBe(made === true);
      const { testing } = hub.load("mine", folder).ctx;
      const close = testing.close.bind(testing);
      vi.spyOn(testing, "close").mockImplementation(async () => {
        await close();
        change(dir, folder);
      });
      const log = quiet();
      const done = await ok(remove(c, "mine", { paths: seen.paths, historyState: null }));
      for (const end of jobs.splice(0)) end();
      const error = "something changed here while the project was being removed from the hub, so nothing was deleted";
      expect(done, what).toEqual({ removed: "mine", deleted: [], failed: seen.paths.map((p) => ({ path: p, error })) });
      expect(fs.existsSync(path.join(folder, "architecture", "workspace.json")), what).toBe(true);
      expect(fs.existsSync(path.join(folder, ".git", "dp-made")), what).toBe(true);
      expect(log.mock.calls.flat().join("\n"), what).toContain("deleted: nothing; not deleted: ");
    }
  }, 30_000);

  it("never deletes the code folder of another project, keeps this one's, and forgets its record", async () => {
    const dir = hubDir();
    const repo = repoDir();
    const { hub, here } = serveHub(dir);
    quiet();
    await ok(here.patch(SHOP, { codeRoot: repo }));
    const p = await preview(here, "shop");
    expect(p.paths).toEqual(["shop/architecture"]);
    await ok(remove(here, "shop", { paths: p.paths }));
    expect(fs.existsSync(path.join(repo, "src", "main.ts"))).toBe(true);
    expect(confirmedFolder(dir, "shop")).toBeNull();
    // By hand, a project can be listed whose folder holds another one's code.
    initProject(path.join(dir, "big"));
    put(dir, "big/lib/x.ts", "x\n");
    const f = readHubFile(dir);
    writeHubFile(dir, {
      ...f,
      projects: [
        { id: "big", path: "big", madeByDp: true },
        { id: "bank", path: "bank", codeRoot: "big/lib" },
      ],
    });
    expect(hub.removalPlan("big").refused).toMatch(/holds .*big\/lib, which belongs to another project/);
  });
});

describe("removing a project that has its code folder in its own folder", () => {
  /** A project that dp made whole, with a clone of its code in it. */
  async function withCode(codeRoot: string) {
    const dir = hubDir();
    const { c } = serveHub(dir);
    quiet();
    await ok(c.post("/api/hub/projects", { id: "mine" }));
    put(dir, "mine/code/main.ts", "export const a = 1;\n");
    const folder = path.join(dir, "mine");
    if (codeRoot) await ok(c.patch("/api/hub/projects/mine", { codeRoot }));
    const shown = (await ok(c.get("/api/hub/projects/mine/removal"))) as ProjectRemovalPreview;
    return { dir, c, folder, shown, remove: () => ok(c.req("DELETE", "/api/hub/projects/mine", { deleteFiles: true, paths: shown.paths })) };
  }

  it("keeps the folder and the code, though dP made the folder, and says which code folder it is", async () => {
    const { folder, shown, remove } = await withCode("mine/code");
    expect(shown).toMatchObject({ madeByDp: true, whole: false, codeInside: "mine/code", paths: ["mine/architecture"], refused: null });
    expect(await remove()).toMatchObject({ deleted: ["mine/architecture"], failed: [] });
    expect(fs.readFileSync(path.join(folder, "code", "main.ts"), "utf-8")).toBe("export const a = 1;\n");
  });

  it("keeps the folder when hub.json names it as the code folder itself", async () => {
    // Written by hand: the page stores nothing for the project's own folder.
    const { dir, c, folder } = await withCode("mine");
    const f = readHubFile(dir);
    writeHubFile(dir, { ...f, projects: f.projects.map((p) => (p.id === "mine" ? { ...p, codeRoot: "mine" } : p)) });
    const shown = (await ok(c.get("/api/hub/projects/mine/removal"))) as ProjectRemovalPreview;
    expect(shown).toMatchObject({ madeByDp: true, whole: false, codeInside: "mine", paths: ["mine/architecture"], refused: null });
    expect(await ok(c.req("DELETE", "/api/hub/projects/mine", { deleteFiles: true, paths: shown.paths }))).toMatchObject({ deleted: ["mine/architecture"], failed: [] });
    expect(fs.existsSync(path.join(folder, "code", "main.ts"))).toBe(true);
  });

  it.each([
    ["a repository", "code/deep/.git/HEAD", "mine/code/deep"],
    ["a work tree or a submodule, whose .git is a file", "code/.git", "mine/code"],
  ])("keeps the folder when %s is in it, and says where", async (_what, file, where) => {
    const { dir, c, folder } = await withCode("");
    put(dir, `mine/${file}`, "ref: refs/heads/main\n");
    const shown = (await ok(c.get("/api/hub/projects/mine/removal"))) as ProjectRemovalPreview;
    expect(shown).toMatchObject({ madeByDp: true, whole: false, codeInside: null, repositoryInside: { folder: where, found: true }, paths: ["mine/architecture"], refused: null });
    // The list of a page that was opened before the repository was there does not count any more.
    expect((await c.req("DELETE", "/api/hub/projects/mine", { deleteFiles: true, paths: ["mine"] })).status).toBe(409);
    expect(await ok(c.req("DELETE", "/api/hub/projects/mine", { deleteFiles: true, paths: shown.paths }))).toMatchObject({ deleted: ["mine/architecture"], failed: [] });
    expect(fs.readFileSync(path.join(folder, file), "utf-8")).toBe("ref: refs/heads/main\n");
    expect(fs.existsSync(path.join(folder, "code", "main.ts"))).toBe(true);
  });

  it("keeps a bare repository, does not follow a link to one, and keeps a folder it cannot look through", async () => {
    const { dir, c, folder } = await withCode("");
    const plan = (most?: number) => removalPlan(dir, { path: "mine", madeByDp: true }, [], null, most);
    const outside = tmpDir();
    fs.mkdirSync(path.join(outside, ".git"));
    fs.symlinkSync(outside, path.join(folder, "link"));
    expect(plan()).toMatchObject({ whole: true, repositoryInside: null });
    expect(plan(3)).toMatchObject({ whole: false, repositoryInside: { found: false }, paths: [path.join(folder, "architecture")] });
    for (const name of ["HEAD", "objects/x", "refs/x"]) put(dir, `mine/shared.git/${name}`, "x\n");
    expect((await ok(c.get("/api/hub/projects/mine/removal"))) as ProjectRemovalPreview).toMatchObject({ whole: false, repositoryInside: { folder: "mine/shared.git", found: true } });
  });

  it("deletes nothing when hub.json names a code folder inside architecture/", async () => {
    const { dir, c, folder } = await withCode("");
    put(dir, "mine/architecture/code/main.ts", "export const b = 2;\n");
    const f = readHubFile(dir);
    writeHubFile(dir, { ...f, projects: f.projects.map((p) => (p.id === "mine" ? { ...p, codeRoot: "mine/architecture/code" } : p)) });
    const shown = (await ok(c.get("/api/hub/projects/mine/removal"))) as ProjectRemovalPreview;
    expect(shown).toMatchObject({ whole: false, paths: [], refused: expect.stringMatching(/The project's code folder .*code is in .*architecture, and dP does not delete code\./) });
    expect((await c.req("DELETE", "/api/hub/projects/mine", { deleteFiles: true, paths: ["mine/architecture"] })).status).not.toBe(200);
    expect(fs.existsSync(path.join(folder, "architecture", "code", "main.ts"))).toBe(true);
  });

  it("goes whole as before when nobody named a code folder, or it is in another place", async () => {
    const own = await withCode("");
    expect(own.shown).toMatchObject({ madeByDp: true, whole: true, codeInside: null, paths: ["mine"] });
    const beside = hubDir();
    put(beside, "lib/x.ts", "x\n");
    const { c } = serveHub(beside);
    await ok(c.post("/api/hub/projects", { id: "mine", codeRoot: "lib" }));
    const shown = await ok(c.get("/api/hub/projects/mine/removal"));
    expect(shown).toMatchObject({ whole: true, codeInside: null, paths: ["mine"] });
    await ok(c.req("DELETE", "/api/hub/projects/mine", { deleteFiles: true, paths: shown.paths }));
    expect(fs.existsSync(path.join(beside, "lib", "x.ts"))).toBe(true);
    expect(fs.existsSync(path.join(beside, "mine"))).toBe(false);
  });
});

describe("a code folder in the hub that hub.json names by another way to the hub", () => {
  /** The hub's folder under a second name: a link beside it. */
  function twoNames(inHub: string, more: Record<string, unknown> = {}) {
    const dir = hubDir();
    const second = path.join(real(tmpDir()), "second");
    fs.symlinkSync(dir, second);
    const f = readHubFile(dir);
    writeHubFile(dir, { ...f, projects: f.projects.map((p) => (p.id === "shop" ? { ...p, ...more, codeRoot: path.join(second, inHub) } : p)) });
    return dir;
  }

  it("is not deleted with its project, nor with another one, though nobody confirmed it", async () => {
    const own = twoNames("shop/src", { madeByDp: true });
    const { hub } = serveHub(own);
    expect(hub.removalPlan("shop")).toMatchObject({ whole: false, paths: [path.join(own, "shop", "architecture")], codeInside: real(path.join(own, "shop", "src")) });
    const other = twoNames("bank/lib");
    put(other, "bank/lib/x.ts", "x\n");
    const f = readHubFile(other);
    writeHubFile(other, { ...f, projects: f.projects.map((p) => (p.id === "bank" ? { ...p, madeByDp: true } : p)) });
    expect(serveHub(other).hub.removalPlan("bank").refused).toMatch(/holds .*bank\/lib, which belongs to another project/);
  });

  it("counts once it is accepted on the command line", async () => {
    const dir = twoNames("code");
    const { c } = serveHub(dir);
    expect(await problemOf(c)).toContain("Nobody has confirmed");
    const said = acceptHubCode(dir);
    expect(said).toEqual({ lines: [expect.stringMatching(/^shop: .*\/hub\/code \(hub\.json names .*\/second\/code, which leads there; new\)$/)], refused: false });
    const again = serveHub(dir);
    expect(await problemOf(again.c)).toBeUndefined();
    expect(await files(again.c, "web")).toEqual(["web/page.ts"]);
  });
});

describe("the command line", () => {
  const tsx = path.resolve("node_modules/.bin/tsx");
  const dp = (...args: string[]) => spawnSync(tsx, ["src/cli.ts", ...args], { encoding: "utf-8", env: process.env });
  /** Map a code path that only the repository outside has. */
  function mapped(dir: string): void {
    const file = path.join(dir, "shop", "architecture", "workspace.json");
    const ws = JSON.parse(fs.readFileSync(file, "utf-8"));
    ws.model.softwareSystems = [{ id: "web", name: "Web", description: "d", properties: { "dp.code": "src/main.ts" }, relationships: [] }];
    fs.writeFileSync(file, JSON.stringify(ws));
  }

  it("finds the code folder that a hub above names: confirmed, not confirmed, listed without one, in no hub, and in a hub.json it cannot use", () => {
    const repo = repoDir();
    const dir = hubDir({ codeRoot: repo });
    const shop = path.join(dir, "shop");
    expect(codeFromHub(shop)).toMatchObject({ code: { kind: "off" }, note: `No code: Nobody has confirmed the folder ${repo} on the computer that runs dP.` });
    expect(acceptHubCode(dir)).toEqual({ lines: [`shop: ${repo} (new)`], refused: false });
    expect(codeFromHub(shop)).toEqual({ code: { kind: "folder", real: repo }, note: `Code: ${repo}, as ${path.join(real(dir), HUB_FILE)} says.` });
    // Its own folder needs no word, also when it is named.
    writeHubFile(dir, { ...readHubFile(dir), projects: [{ id: "shop", path: "shop", codeRoot: "shop" }] });
    expect(codeFromHub(shop)).toEqual({ code: { kind: "own" }, note: null });
    writeHubFile(dir, { ...readHubFile(dir), projects: [{ id: "shop", path: "shop", codeRoot: repo }] });
    expect(codeFromHub(path.join(dir, "bank"))).toEqual({ code: { kind: "own" }, note: null });
    expect(codeFromHub(repo)).toEqual({ code: { kind: "own" }, note: null });
    // Listed with a code folder in a hub.json that is not valid: no guess.
    const f = JSON.parse(hubText(dir));
    fs.writeFileSync(path.join(dir, HUB_FILE), JSON.stringify({ ...f, projects: [...f.projects, { id: "Bad ID", path: "x" }] }));
    expect(codeFromHub(shop)).toMatchObject({ code: { kind: "off", problem: { text: expect.stringContaining('Project ID "Bad ID"') } } });
    fs.writeFileSync(path.join(dir, HUB_FILE), "{ not json");
    expect(codeFromHub(shop)).toMatchObject({ code: { kind: "own" }, note: expect.stringMatching(/^dP cannot read .*hub\.json, so it does not know/) });
    // A hub.json of some other program says nothing.
    fs.writeFileSync(path.join(dir, HUB_FILE), '{"port": 1}');
    expect(codeFromHub(shop)).toEqual({ code: { kind: "own" }, note: null });
  });

  it("dp check uses it and says which folder it is, for one project and for the hub; a problem is said, and a warning of that project in the hub", () => {
    const dir = hubDir({ codeRoot: "code" });
    put(dir, "code/src/main.ts", "export {};\n");
    mapped(dir);
    const one = dp("check", path.join(dir, "shop"));
    expect([one.status, one.stderr], one.stdout).toEqual([0, `Code: ${path.join(real(dir), "code")}, as ${path.join(real(dir), HUB_FILE)} says.\n`]);
    expect(one.stdout).not.toContain("src/main.ts");
    expect(dp("check", "--hub", dir).stdout).not.toContain("src/main.ts");

    fs.renameSync(path.join(dir, "code"), path.join(dir, "moved"));
    const gone = `No code: The folder ${path.join(real(dir), "code")} does not exist.`;
    const now = dp("check", path.join(dir, "shop"), "--json");
    expect(now.stderr).toBe(`${gone}\n`);
    expect(JSON.parse(now.stdout).errors).toEqual([]);
    expect(dp("check", "--hub", dir).stdout).toContain(`! [shop] ${gone}`);
    // As text it is among the warnings, and said once.
    const said = dp("check", path.join(dir, "shop"));
    expect([said.status, said.stdout.split(gone).length - 1, said.stderr]).toEqual([0, 1, ""]);
    // --code-root still wins, and a command that reads no code says nothing about it.
    expect(dp("check", path.join(dir, "shop"), "--code-root", path.join(dir, "moved")).stderr).toBe("");
    expect(dp("metrics", path.join(dir, "shop")).stderr).toBe("");
    const plan = dp("find", "main", "--code", "--path", path.join(dir, "shop"));
    expect(plan.stdout).not.toContain("own.ts");
  }, 60_000);

  it("dp serve --accept-code-folders is for a hub that may write", () => {
    const dir = hubDir({ codeRoot: repoDir() });
    for (const [args, said] of [
      [[path.join(dir, "shop")], /use it with --hub/],
      [[dir, "--hub", "--read-only"], /does not go with --read-only/],
    ] as const) {
      const r = dp("serve", ...args, "--accept-code-folders", "--no-open");
      expect(r.status, r.stderr).toBe(1);
      expect(r.stderr).toMatch(said);
    }
    expect(confirmedFolder(dir, "shop")).toBeNull();
  }, 60_000);

  it("dp serve <project> says which folder it shows the code of, when a hub above names one, and that a --code-root is not there", async () => {
    const dir = hubDir({ codeRoot: "code" });
    const serve = async (...more: string[]): Promise<string> => {
      const child = spawn(process.execPath, ["--import", "tsx", "src/cli.ts", "serve", path.join(dir, "shop"), "--no-open", "--port", "0", ...more], {
        stdio: ["ignore", "pipe", "pipe"],
        env: process.env,
      });
      cleanup.push(() => child.kill("SIGKILL"));
      const said = { out: "", err: "" };
      child.stdout.on("data", (b: Buffer) => (said.out += b.toString("utf-8")));
      child.stderr.on("data", (b: Buffer) => (said.err += b.toString("utf-8")));
      await vi.waitUntil(() => said.out.includes("Ctrl+C to stop"), { timeout: 20_000, interval: 50 }).catch(() => expect.fail(JSON.stringify(said)));
      const ended = new Promise((resolve) => child.on("close", resolve));
      child.kill("SIGTERM");
      await ended;
      return said.err;
    };
    const gone = path.join(dir, "gone");
    const [listed, given] = await Promise.all([serve(), serve("--code-root", gone)]);
    expect(listed).toBe(`Code: ${path.join(real(dir), "code")}, as ${path.join(real(dir), HUB_FILE)} says.\n`);
    expect(given).toBe(`No code: There is no folder ${gone}.\n`);
  }, 60_000);

  it("dp serve --hub --accept-code-folders accepts, says what is new and ends: it serves nothing", () => {
    const [repo, other] = [repoDir(), repoDir()];
    const dir = hubDir({ codeRoot: repo }, { codeRoot: path.join(other, "later") });
    const accept = () => dp("serve", dir, "--hub", "--accept-code-folders", "--no-open", "--port", "0");
    const again = "Start dp serve again without --accept-code-folders.";
    const refused = `  bank: not accepted. The folder ${path.join(other, "later")} does not exist.`;
    // One that cannot be accepted: the others count all the same, and the exit code says it.
    const first = accept();
    expect([first.status, first.stderr, first.stdout.trim().split("\n")]).toEqual([1, "", ["Code folders that hub.json names:", `  shop: ${repo} (new)`, refused, again]]);
    expect([confirmedFolder(dir, "shop"), confirmedFolder(dir, "bank")]).toEqual([repo, null]);
    fs.mkdirSync(path.join(other, "later"));
    const second = accept();
    expect([second.status, second.stderr, second.stdout.trim().split("\n")]).toEqual([
      0,
      "",
      ["Code folders that hub.json names:", `  shop: ${repo} (accepted before)`, `  bank: ${path.join(other, "later")} (new)`, again],
    ]);
    // No hub: none is made for it.
    const none = tmpDir();
    const r = dp("serve", none, "--hub", "--accept-code-folders", "--no-open");
    expect([r.status, r.stdout, fs.readdirSync(none)], r.stderr).toEqual([1, "", []]);
    expect(r.stderr).toContain("There is no hub.json in");
  }, 60_000);
});

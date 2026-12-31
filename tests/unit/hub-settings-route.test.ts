/** A hub project's settings over HTTP (Wave 17b, HUB-04): who may read and choose a code folder and from where, what each refusal answers and leaves untouched, and the count of drafts with planned code. */

import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { confirmedFolder } from "../../src/core/codeFolderRecord.js";
import { keyDir } from "../../src/core/credentials.js";
import { gitJob } from "../../src/core/gitWriteRun.js";
import { initProject } from "../../src/core/project.js";
import { hashPassword, usersPath, writeUsers } from "../../src/core/users.js";
import { createHubApp, HUB_FILE, readHubFile } from "../../src/server/hub.js";
import type { ServerOptions } from "../../src/server/app.js";
import { ONLY_INSIDE_HUB } from "../../src/shared/codeFolderWords.js";
import type { HubProjectSettings } from "../../src/shared/types.js";
import { initRepo, ownGitWorld, put } from "./commitFixture.js";
import { Client, ok, TEST_HASH, testPassword, tmpDir } from "./helpers.js";

ownGitWorld();
const cleanup: (() => unknown)[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const f of cleanup.splice(0).reverse()) await f();
});

const real = (p: string): string => fs.realpathSync.native(p);
const SHOP = "/api/hub/projects/shop";
const SETTINGS = `${SHOP}/settings`;
const ONLY_INSIDE = ONLY_INSIDE_HUB;

/** A hub with "shop", "bank" and a catalog, and code folders in it. */
function hubDir(shop: Record<string, unknown> = {}): string {
  const dir = path.join(tmpDir(), "hub");
  for (const id of ["shop", "bank", "catalog"]) initProject(path.join(dir, id), { name: id });
  put(dir, "code/web/page.ts", "export const page = 1;\n");
  const projects = [
    { id: "shop", path: "shop", ...shop },
    { id: "bank", path: "bank" },
  ];
  fs.writeFileSync(path.join(dir, HUB_FILE), JSON.stringify({ version: 1, name: "Team", catalog: "catalog", projects }, null, 2) + "\n");
  return dir;
}
/** Code outside the hub, by its real path: one through a link is asked about first. */
function repoDir(name = "repo"): string {
  const dir = path.join(real(tmpDir()), name);
  put(dir, "src/main.ts", "export const main = 1;\n");
  return dir;
}
/** architect with and without `hub.admin`, and a viewer. */
function accounts(dir: string): void {
  const entry = (name: string, role: string, hub?: ["hub.admin"] | []) => ({ name, role, password: hashPassword(testPassword(name), TEST_HASH), ...(hub ? { hub } : {}) });
  writeUsers(usersPath(dir), [entry("admin", "architect", ["hub.admin"]), entry("lead", "architect", []), entry("viewer", "viewer")]);
}

function serve(dir: string, opts: ServerOptions = {}) {
  const built = createHubApp(dir, { localAdmin: true, ...opts });
  cleanup.push(() => built.hub.close());
  const c = new Client("", {}, built.app).from("127.0.0.1");
  return { c, here: c.header("X-DP-Local", "1"), far: c.from("192.0.2.7").header("X-DP-Local", "1") };
}
const quiet = () => vi.spyOn(console, "error").mockImplementation(() => {});

/** hub.json and the record of this computer, byte for byte. */
const written = (dir: string): (string | null)[] => [path.join(dir, HUB_FILE), path.join(keyDir(), "code-folders-accepted.json")].map((f) => (fs.existsSync(f) ? fs.readFileSync(f, "latin1") : null));

describe("who may read and change the settings", () => {
  it("only hub.admin: an Architect without it, a viewer and nobody signed in are refused, even from this computer", async () => {
    const dir = hubDir();
    accounts(dir);
    const { here } = serve(dir);
    const before = written(dir);
    const add = { id: "new", codeRoot: "code" };
    for (const [who, status, x] of [
      ["lead", 403, await here.as("lead")],
      ["viewer", 403, await here.as("viewer")],
      ["nobody", 401, here],
    ] as const) {
      const all = [await x.get(SETTINGS), await x.patch(SHOP, { codeRoot: "code" }), await x.patch(SHOP, { codeRoot: null }), await x.post("/api/hub/projects", add), await x.get("/api/hub/folders")];
      expect(
        all.map((r) => r.status),
        who,
      ).toEqual(all.map(() => status));
    }
    expect(written(dir)).toEqual(before);
    expect(fs.existsSync(path.join(dir, "new"))).toBe(false);
    quiet();
    expect((await ok((await here.as("admin")).patch(SHOP, { codeRoot: "code" }))).codeRoot).toBe("code");
  });

  it("no refusal to somebody without hub.admin names a folder outside the hub, also with a confirmed one there", async () => {
    const repo = repoDir("elsewhere");
    const mark = path.basename(path.dirname(repo));
    const dir = hubDir();
    accounts(dir);
    const { here } = serve(dir);
    quiet();
    const admin = await here.as("admin");
    await ok(admin.patch(SHOP, { codeRoot: repo }));
    for (const name of ["lead", "viewer"]) {
      const x = (await here.as(name)).header("X-DP-Project", "shop");
      const answers = [
        await x.get(SETTINGS),
        await x.patch(SHOP, { codeRoot: repo }),
        await x.patch("/api/hub/projects/bank", { codeRoot: repo }),
        await x.post("/api/hub/projects", { id: "new", codeRoot: repo }),
        await x.get("/api/hub/folders"),
        await x.get(`${SHOP}/removal`),
        await x.req("DELETE", SHOP),
        await x.get("/api/hub"),
        await x.get("/api/home"),
        await x.get("/api/code/dot-paths"),
        await x.get("/api/commit"),
        await x.get("/api/findings"),
      ];
      for (const r of answers) expect(r.text, name).not.toContain(mark);
    }
  });

  it("a read-only server changes nothing", async () => {
    const dir = hubDir();
    const { here } = serve(dir, { readOnly: true });
    const before = written(dir);
    expect((await here.patch(SHOP, { codeRoot: "code" })).status).toBe(403);
    expect((await here.post("/api/hub/projects", { id: "new", codeRoot: "code" })).status).toBe(403);
    expect(written(dir)).toEqual(before);
    expect(fs.existsSync(path.join(dir, "new"))).toBe(false);
  });
});

describe("from this computer or not", () => {
  it("says whether a folder outside the hub can be chosen: the address, the header and the server all count", async () => {
    const dir = hubDir();
    const { c, here, far } = serve(dir);
    const anywhere = async (x: Client) => ((await ok(x.get(SETTINGS))) as HubProjectSettings).anywhere;
    expect(await anywhere(here)).toBe(true);
    expect(await anywhere(here.from("::1"))).toBe(true);
    expect(await anywhere(far)).toBe(false);
    expect(await anywhere(c)).toBe(false);
    expect(await anywhere(c.header("X-DP-Local", "0"))).toBe(false);
    expect(await anywhere(serve(dir, { localAdmin: false }).here)).toBe(false);
  });

  it("refuses a link in the hub that leads out, from another computer, in the same words whether the target is there", async () => {
    const dir = hubDir();
    const repo = repoDir();
    fs.symlinkSync(repo, path.join(dir, "link"));
    const { here, far } = serve(dir);
    const before = written(dir);
    for (const codeRoot of ["link", "link/src", "link/gone"]) {
      for (const r of [await far.patch(SHOP, { codeRoot }), await far.post("/api/hub/projects", { id: "new", codeRoot })]) expect([r.status, r.json().detail], codeRoot).toEqual([403, ONLY_INSIDE]);
    }
    expect(written(dir)).toEqual(before);
    quiet();
    // At this computer it is a folder outside the hub like any other: it needs the record, and the person has to know which folder it is.
    const asks = await here.patch(SHOP, { codeRoot: "link" });
    expect([asks.status, asks.json().leadsTo]).toEqual([409, real(repo)]);
    expect(written(dir)).toEqual(before);
    await ok(here.patch(SHOP, { codeRoot: "link", leadsTo: real(repo) }));
    expect(confirmedFolder(dir, "shop")).toBe(real(repo));
  });

  it("a new project from another computer can use a folder inside the hub, and records nothing", async () => {
    const dir = hubDir();
    const { far } = serve(dir);
    await ok(far.post("/api/hub/projects", { id: "new", codeRoot: "code/web" }));
    expect(readHubFile(dir).projects.at(-1)?.codeRoot).toBe("code/web");
    expect(written(dir)[1]).toBeNull();
  });
});

describe("what a refused request leaves", () => {
  it("hub.json and the record of this computer are as before, byte for byte", async () => {
    const dir = hubDir();
    const [mine, other] = [repoDir("mine"), repoDir("other")];
    const { here, far } = serve(dir);
    quiet();
    await ok(here.patch(SHOP, { codeRoot: mine }));
    const before = written(dir);
    expect(before[1]).toContain(real(mine));
    const bodies: [string, unknown, number][] = [
      [SHOP, { codeRoot: path.join(other, "gone") }, 422],
      [SHOP, { codeRoot: path.join(other, "src", "main.ts") }, 422],
      [SHOP, { codeRoot: keyDir() }, 422],
      [SHOP, { codeRoot: "~/code" }, 422],
      [SHOP, { codeRoot: "catalog" }, 422],
      [SHOP, { codeRoot: ["code"] }, 422],
      [SHOP, { codeRoot: true }, 422],
      [SHOP, { codeRoot: { path: "code" } }, 422],
      [SHOP, { codeRoot: other, shared: 1 }, 422],
      [SHOP, {}, 422],
      [SHOP, [], 422],
      ["/api/hub/projects/nope", { codeRoot: other }, 404],
      ["/api/hub/projects/catalog", { codeRoot: null }, 422],
      ["/api/hub/projects/bank", { codeRoot: mine }, 409],
      ["/api/hub/projects/bank", { codeRoot: path.join(mine, "src") }, 409],
    ];
    for (const [url, body, status] of bodies) {
      const r = await here.patch(url, body);
      expect(r.status, `${url} ${JSON.stringify(body)} ${r.text}`).toBe(status);
      expect(written(dir), `${url} ${JSON.stringify(body)}`).toEqual(before);
    }
    expect((await far.patch(SHOP, { codeRoot: other })).status).toBe(403);
    expect((await here.post("/api/hub/projects", { id: "new", codeRoot: mine })).status).toBe(409);
    expect((await here.post("/api/hub/projects", { id: "new", codeRoot: 3 })).status).toBe(422);
    expect(written(dir)).toEqual(before);
    expect(fs.existsSync(path.join(dir, "new"))).toBe(false);
  });

  it("a new project that shares code is made once the request says so", async () => {
    const dir = hubDir();
    const repo = repoDir();
    const { here } = serve(dir);
    quiet();
    await ok(here.patch(SHOP, { codeRoot: repo }));
    const first = await here.post("/api/hub/projects", { id: "new", codeRoot: repo });
    expect([first.status, first.json().sharedWith]).toEqual([409, ["shop"]]);
    expect(confirmedFolder(dir, "new")).toBeNull();
    await ok(here.post("/api/hub/projects", { id: "new", codeRoot: repo, shared: true }));
    expect(confirmedFolder(dir, "new")).toBe(real(repo));
  });
});

describe("going back and confirming again", () => {
  it("the same folder again writes the record that is missing and leaves hub.json as it is", async () => {
    const repo = repoDir();
    const dir = hubDir({ codeRoot: repo });
    const { here } = serve(dir);
    const [before] = written(dir);
    quiet();
    await ok(here.patch(SHOP, { codeRoot: repo }));
    expect(written(dir)[0]).toBe(before);
    expect(confirmedFolder(dir, "shop")).toBe(real(repo));
  });

  it("back to the project's own folder, also from another computer: the field and the record go", async () => {
    const dir = hubDir();
    const { here, far } = serve(dir);
    quiet();
    await ok(here.patch(SHOP, { codeRoot: repoDir() }));
    expect(await ok(far.patch(SHOP, { codeRoot: null }))).toMatchObject({ codeRoot: null, codeFolder: "shop", problem: null, sharedWith: [] });
    expect(readHubFile(dir).projects[0]).toEqual({ id: "shop", path: "shop" });
    expect(confirmedFolder(dir, "shop")).toBeNull();
  });

  it("a folder in the hub that is gone is a problem in the settings, with the folder as hub.json has it", async () => {
    const dir = hubDir({ codeRoot: "code/web" });
    fs.rmSync(path.join(dir, "code"), { recursive: true });
    const { here } = serve(dir);
    const s = (await ok(here.get(SETTINGS))) as HubProjectSettings;
    expect(s).toMatchObject({ codeRoot: "code/web", codeFolder: "code/web", problem: expect.stringContaining("does not exist"), sharedWith: [] });
    expect(s).not.toHaveProperty("toConfirm");
  });
});

describe("while git runs", () => {
  it("is refused while dP runs it in the repository of the folder the project is leaving", async () => {
    const dir = hubDir();
    const repo = initRepo(repoDir());
    const { here } = serve(dir);
    quiet();
    await ok(here.patch(SHOP, { codeRoot: repo }));
    const before = written(dir);
    let end = (): void => undefined;
    const job = gitJob(real(path.join(repo, ".git")), () => new Promise<void>((resolve) => (end = resolve)));
    for (const codeRoot of [null, "code"]) expect((await here.patch(SHOP, { codeRoot })).status, String(codeRoot)).toBe(409);
    expect(written(dir)).toEqual(before);
    end();
    await job;
    await ok(here.patch(SHOP, { codeRoot: null }));
  });
});

describe("drafts with planned code", () => {
  it("counts the open drafts that hold planned code edits, and no others", async () => {
    const dir = hubDir();
    const { c, here } = serve(dir);
    const shop = c.header("X-DP-Project", "shop");
    const count = async () => ((await ok(here.get(SETTINGS))) as HubProjectSettings).plannedCode;
    const draft = async (title: string) => (await ok(shop.post("/api/drafts", { title }))).id as string;
    const plan = (id: string, file: string) => ok(shop.header("X-DP-Model", `draft:${id}`).post("/api/code/file", { path: file, content: "x\n" }));
    expect(await count()).toBe(0);
    const [one, two, model] = [await draft("One"), await draft("Two"), await draft("Model only")];
    await ok(shop.header("X-DP-Model", `draft:${model}`).post("/api/elements", { kind: "person", name: "Guest" }));
    expect(await count()).toBe(0);
    await plan(one, "a.ts");
    await plan(one, "b.ts");
    expect(await count()).toBe(1);
    await plan(two, "c.ts");
    expect(await count()).toBe(2);
    await ok(shop.delete(`/api/drafts/${two}`));
    expect(await count()).toBe(1);
    await ok(shop.header("X-DP-Model", `draft:${one}`).post("/api/code/revert", { path: "a.ts" }));
    await ok(shop.header("X-DP-Model", `draft:${one}`).post("/api/code/revert", { path: "b.ts" }));
    expect(await count()).toBe(0);
  });
});

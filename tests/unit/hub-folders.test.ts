/** Starting a hub project from a folder that is there (Wave 15a, HUB-01): the folder list (names inside the hub only, for hub.admin), Adopt on a folder with no model, links that lead out of a folder, and the confirm for a folder that brings its own accepted roles or "not a secret" list. */

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { notSecretPath, notSecretText, readNotSecret } from "../../src/assistant/notSecret.js";
import { onApplySetting, setCommitsOnApply } from "../../src/core/commitSetting.js";
import { broughtSettings, HUB_FOLDERS_MAX, hubFolders } from "../../src/core/hubFolders.js";
import { initProject } from "../../src/core/project.js";
import { acceptedPath, presetRoles, rolesFor, serializeRoles, type RoleDef } from "../../src/core/roles.js";
import { usersPath } from "../../src/core/users.js";
import { createHubApp, HUB_FILE, initHub, readHubFile } from "../../src/server/hub.js";
import type { HubFoldersAnswer } from "../../src/shared/types.js";
import { Client, client, demoDir, ok, tmpDir, writeTestUsers } from "./helpers.js";

/** A hub with the demo project and the catalog. */
function newHub(): string {
  const dir = path.join(tmpDir(), "hub");
  initHub(dir, { name: "Test hub" });
  return dir;
}
const hubClient = (dir: string, opts = {}) => new Client("", {}, createHubApp(dir, opts).app);
const write = (file: string, text = "x\n") => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
};
const folder = (...parts: string[]) => fs.mkdirSync(path.join(...parts), { recursive: true });
/** Accepted roles of a folder, as a clone could bring them. */
const bringRoles = (root: string, change: (r: RoleDef) => RoleDef) => write(acceptedPath(root), serializeRoles(presetRoles().map(change)));
const viewerEdits = (r: RoleDef): RoleDef => (r.id === "viewer" ? { ...r, permissions: [...r.permissions, "edit", "people.manage"] } : r);
const VIEWER_LINE = "Viewer gains `edit`, `people.manage`.";
/** Every file and folder below `dir`, with the files' text: nothing may change on a refusal. */
const tree = (dir: string): string[] =>
  fs
    .readdirSync(dir, { recursive: true, withFileTypes: true })
    .map((e) => path.join(e.parentPath, e.name))
    .sort()
    .map((p) => (fs.lstatSync(p).isFile() ? `${p}\n${fs.readFileSync(p, "utf-8")}` : p));

const paths = (a: HubFoldersAnswer) => a.folders.map((f) => f.path);

describe("the folders a project can start from", () => {
  it("lists the folders of the hub, and one level deeper where a folder holds no files, with the model's name and whether there is code", () => {
    const dir = newHub();
    write(path.join(dir, "shop", "package.json"));
    write(path.join(dir, "shop", "src", "main.ts"));
    initProject(path.join(dir, "bank"), { name: "Bank model" });
    initProject(path.join(dir, "mixed"), { name: "Mixed" });
    write(path.join(dir, "mixed", "main.py"));
    write(path.join(dir, "teams", "cards", "main.go"));
    write(path.join(dir, "teams", "loans", "deep", "main.go"));
    write(path.join(dir, "teams", ".DS_Store"));
    write(path.join(dir, "cloned", ".git", "config"));
    folder(dir, "cloned", "api");
    folder(dir, "new");
    write(path.join(dir, "broken", "architecture", "workspace.json"), "{ not json");
    const got = hubFolders(dir, () => null, ["demo", "catalog"]);
    expect(got).toEqual({
      dir,
      folders: [
        { path: "bank", model: "Bank model", code: false },
        // A model that cannot be read is a model all the same: it is named after its folder.
        { path: "broken", model: "broken", code: false },
        // A repository is one project: its folders are not listed.
        { path: "cloned", model: null, code: true, git: true },
        { path: "mixed", model: "Mixed", code: true },
        { path: "new", model: null, code: false },
        { path: "shop", model: null, code: true },
        { path: "teams", model: null, code: true },
        { path: "teams/cards", model: null, code: true },
        { path: "teams/loans", model: null, code: true },
      ],
      repository: null,
      more: 0,
    });
    expect(hubFolders(dir, () => null, ["demo", "catalog"])).toEqual(got);
  });

  it("leaves out projects, what is in them, and a folder that holds one, but not what lies beside a project", async () => {
    const dir = newHub();
    const c = hubClient(dir);
    write(path.join(dir, "teams", "cards", "main.go"));
    write(path.join(dir, "teams", "loans", "main.go"));
    expect(paths(await ok(c.get("/api/hub/folders")))).toEqual(["teams", "teams/cards", "teams/loans"]);
    await ok(c.post("/api/hub/projects", { id: "cards", path: "teams/cards" }));
    expect(paths(await ok(c.get("/api/hub/folders")))).toEqual(["teams/loans"]);
  });

  it("leaves out hidden folders, links, the reference folder and names a request could not carry; no path outside the hub is read or named", async () => {
    const dir = newHub();
    const outside = tmpDir();
    initProject(path.join(outside, "secret-model"), { name: "Secret model" });
    fs.symlinkSync(path.join(outside, "secret-model"), path.join(dir, "link-out"));
    fs.symlinkSync(path.join(dir, "demo"), path.join(dir, "link-in"));
    fs.symlinkSync(path.join(dir, ".dp"), path.join(dir, "link-dp"));
    folder(dir, ".dp");
    folder(dir, ".git");
    write(path.join(dir, "reference", "note", "x.md"));
    folder(dir, "ends with a space ");
    folder(dir, "back\\slash");
    folder(dir, "teams", ".hidden");
    folder(dir, "teams", "node_modules", "x");
    fs.symlinkSync(outside, path.join(dir, "teams", "link-out"));
    // The folder is inside the hub, its model is not: starting from it would make that model the project's.
    write(path.join(dir, "sly", "main.ts"));
    fs.symlinkSync(path.join(outside, "secret-model", "architecture"), path.join(dir, "sly", "architecture"));
    write(path.join(dir, "sly2", "main.ts"));
    folder(dir, "sly2", "architecture");
    fs.symlinkSync(path.join(outside, "secret-model", "architecture", "workspace.json"), path.join(dir, "sly2", "architecture", "workspace.json"));
    const c = hubClient(dir);
    const r = await c.get("/api/hub/folders");
    expect((await ok(Promise.resolve(r))).folders).toEqual([{ path: "teams", model: null, code: true }]);
    expect(r.text).not.toContain("Secret model");
    expect(r.text).not.toContain(outside);
  });

  it("lists at most 200 and counts the rest", () => {
    const dir = tmpDir();
    for (let i = 0; i < HUB_FOLDERS_MAX + 7; i++) folder(dir, `p${String(i).padStart(3, "0")}`);
    const got = hubFolders(dir, () => null, []);
    expect(got.folders).toHaveLength(HUB_FOLDERS_MAX);
    expect(got.folders[0]!.path).toBe("p000");
    expect(got.more).toBe(7);
  });

  it("needs hub.admin, asked before the disk is read; a read-only hub refuses it; a single project has no such route", async () => {
    const dir = newHub();
    writeTestUsers(dir);
    folder(dir, "shop");
    const c = hubClient(dir);
    expect((await c.get("/api/hub/folders")).status).toBe(401);
    for (const name of ["engineer", "viewer"]) {
      const who = await c.as(name);
      const spy = vi.spyOn(fs, "readdirSync");
      const r = await who.get("/api/hub/folders");
      expect(r.status, name).toBe(403);
      expect(r.json().detail).toContain("`hub.admin`");
      expect(spy).not.toHaveBeenCalled();
      spy.mockRestore();
    }
    expect(paths(await ok((await c.as("architect")).get("/api/hub/folders")))).toEqual(["shop"]);
    expect((await hubClient(newHub(), { readOnly: true }).get("/api/hub/folders")).status).toBe(403);
    expect((await client(demoDir()).get("/api/hub/folders")).status).toBe(404);
  });
});

describe("what a new project may start with", () => {
  it("a template dP does not know is refused; a missing one is an empty model; expectModel and brought have to be of their type", async () => {
    const dir = newHub();
    const c = hubClient(dir);
    const before = tree(dir);
    for (const bad of [{ template: "adopt" }, { template: 3 }, { expectModel: "yes" }, { brought: true }]) {
      const r = await c.post("/api/hub/projects", { id: "x", ...bad });
      expect(r.status, JSON.stringify(bad)).toBe(422);
    }
    expect((await c.post("/api/hub/projects", { id: "x", template: "adopt" })).json().detail).toBe('"template" must be one of empty, demo, copy.');
    expect(tree(dir)).toEqual(before);
    await ok(c.post("/api/hub/projects", { id: "x" }));
    expect(JSON.parse(fs.readFileSync(path.join(dir, "x", "architecture", "workspace.json"), "utf-8")).model.softwareSystems ?? []).toEqual([]);
  });

  it("Adopt (expectModel) on a folder with no model, or on no folder, is refused and makes nothing; on one with a model the 409 stays", async () => {
    const dir = newHub();
    write(path.join(dir, "code", "main.ts"));
    initProject(path.join(dir, "old"), { name: "Old model" });
    const c = hubClient(dir);
    const before = tree(dir);
    for (const [id, where] of [
      ["a", "code"],
      ["b", "nowhere"],
      ["c", undefined],
    ] as const) {
      const r = await c.post("/api/hub/projects", { id, path: where, expectModel: true, adopt: true });
      expect(r.status).toBe(422);
      expect(r.json().detail).toBe(`The folder “${where ?? id}” holds no model to use. Choose a folder that has architecture/workspace.json, or another way to start.`);
    }
    const asked = await c.post("/api/hub/projects", { id: "old", expectModel: true });
    expect(asked.status).toBe(409);
    expect(asked.json()).toMatchObject({ existing: true, folder: "old", workspaceName: "Old model" });
    expect(tree(dir)).toEqual(before);
    await ok(c.post("/api/hub/projects", { id: "old", expectModel: true, adopt: true }));
    expect(readHubFile(dir).projects.at(-1)).toEqual({ id: "old", path: "old" });
  });

  it("a folder whose architecture or .dp is a link that leads out of it is refused, whatever the start, and nothing is written through the link", async () => {
    const dir = newHub();
    const outside = tmpDir();
    write(path.join(dir, "a", "main.ts"));
    fs.symlinkSync(outside, path.join(dir, "a", "architecture"));
    write(path.join(dir, "b", "main.ts"));
    // Inside the hub, but another project's: its model would be this project's too.
    fs.symlinkSync(path.join(dir, "demo", "architecture"), path.join(dir, "b", "architecture"));
    write(path.join(dir, "c", "main.ts"));
    folder(dir, ".dp");
    fs.symlinkSync(path.join(dir, ".dp"), path.join(dir, "c", ".dp"));
    const c = hubClient(dir);
    const before = tree(dir);
    for (const id of ["a", "b", "c"]) {
      for (const body of [{}, { template: "demo" }, { adopt: true, expectModel: true }]) {
        const r = await c.post("/api/hub/projects", { id, ...body });
        expect(r.status, `${id} ${JSON.stringify(body)}`).toBe(422);
        expect(r.json().detail).toContain("as a link that leads out of the folder");
      }
    }
    expect(paths(await ok(c.get("/api/hub/folders")))).toEqual([]);
    expect(tree(dir)).toEqual(before);
    expect(fs.readdirSync(outside)).toEqual([]);
  });
});

describe("a folder that brings its own .dp settings", () => {
  const LIST = [{ path: "config/app.yml", key: "DB_PASSWORD" }, { pattern: "*_EXAMPLE" }];
  const LISTED = ["DB_PASSWORD (config/app.yml)", "*_EXAMPLE"];

  it("broughtSettings: nothing for no .dp, for the presets and for an empty list; else what they change, with a hash of exactly that", () => {
    const root = tmpDir();
    const brought = () => broughtSettings(root, readNotSecret(root).entries);
    expect(brought()).toBeNull();
    write(notSecretPath(root), notSecretText([]));
    write(acceptedPath(root), serializeRoles(presetRoles()));
    expect(brought()).toBeNull();
    // Other files of .dp/ count for nothing here: the hub has its own.
    write(usersPath(root), "{}");
    expect(brought()).toBeNull();

    write(notSecretPath(root), notSecretText(LIST));
    const list = brought()!;
    expect(list).toMatchObject({ roles: [], notSecret: LISTED });
    bringRoles(root, viewerEdits);
    const both = brought()!;
    expect(both).toMatchObject({ roles: [VIEWER_LINE], notSecret: LISTED });
    expect(brought()).toEqual(both);
    expect(both.hash).toMatch(/^[0-9a-f]{16}$/);
    expect(both.hash).not.toBe(list.hash);

    // A new role that cannot see something: the words say it, and it is in the hash.
    const hidden = (cannotSee: string[]) => {
      write(acceptedPath(root), serializeRoles([...presetRoles(), { id: "guest", name: "Guest", permissions: ["open"], defaultLens: "architect", cannotSee }]));
      return brought()!;
    };
    const [seesAll, seesLess] = [hidden([]), hidden(["secret"])];
    expect(seesLess.roles).toEqual([...seesAll.roles, "Guest cannot see secret."]);
    expect(seesLess.hash).not.toBe(seesAll.hash);
  });

  it("a folder in which dP would commit when a draft is applied says so, and is confirmed as the rest (Wave 17a)", async () => {
    const dir = newHub();
    const root = path.join(dir, "cloned");
    write(path.join(root, "main.ts"));
    setCommitsOnApply(root, false);
    expect(broughtSettings(root, [])).toBeNull();
    setCommitsOnApply(root, true);
    expect(broughtSettings(root, [])).toMatchObject({ roles: [], notSecret: [], also: ["dP would commit each time a draft is applied."] });
    const c = hubClient(dir);
    const asked = await c.post("/api/hub/projects", { id: "cloned" });
    expect(asked.status).toBe(409);
    expect(asked.json()).toMatchObject({ detail: expect.stringContaining("commits when a draft is applied"), also: [expect.stringContaining("dP would commit")] });
    await ok(c.post("/api/hub/projects", { id: "cloned", brought: asked.json().hash }));
    expect(onApplySetting(root)).toBe("on");
  });

  it("an address proposed for the remote in a folder that came along is named, with who is said to want it (DRF-07)", async () => {
    const dir = newHub();
    const root = path.join(dir, "cloned");
    write(path.join(root, "main.ts"));
    const proposed = (doc: unknown) => write(path.join(root, ".dp", "push.json"), JSON.stringify({ proposed: doc }));
    const at = "2026-12-25T10:00:00.000Z";
    const address = "https://git.example.org/team/shop.git";
    proposed({ address, by: "boss\u001b[31m\nyes", at });
    expect(broughtSettings(root, [])).toMatchObject({ roles: [], notSecret: [], also: [`dP would ask to accept ${address} for the remote, as proposed by boss [31m yes.`] });
    const c = hubClient(dir);
    const asked = await c.post("/api/hub/projects", { id: "cloned" });
    expect(asked.status).toBe(409);
    expect(asked.json().detail).toMatch(/in \.dp\/: an address proposed for the remote\./);
    // Another one is another question.
    proposed({ address: "https://git.example.org/team/other.git", by: null, at });
    expect((await c.post("/api/hub/projects", { id: "cloned", brought: asked.json().hash })).status).toBe(409);
    const again = broughtSettings(root, []);
    expect(again?.also).toEqual(["dP would ask to accept https://git.example.org/team/other.git for the remote."]);
    await ok(c.post("/api/hub/projects", { id: "cloned", brought: again?.hash }));
    expect(fs.existsSync(path.join(root, ".dp", "push.json")), "nothing is deleted").toBe(true);
    expect(onApplySetting(root), "a yes to this is no yes to commits").toBe("off");
    // One that dp would not take is none.
    proposed({ address: "file:///x", by: "boss", at });
    expect(broughtSettings(root, [])).toBeNull();
  });

  it("the same setting in a folder that came from another computer counts once the hub's question was answered with yes, and not before", async () => {
    const dir = newHub();
    const root = path.join(dir, "cloned");
    write(path.join(root, "main.ts"));
    write(path.join(root, ".dp", "commit.json"), '{"onApply": true}');
    expect(onApplySetting(root)).toBe("ignored");
    expect(broughtSettings(root, [])?.also).toEqual(["dP would commit each time a draft is applied."]);
    const c = hubClient(dir);
    const asked = await c.post("/api/hub/projects", { id: "cloned" });
    expect(asked.status).toBe(409);
    expect(onApplySetting(root)).toBe("ignored");
    await ok(c.post("/api/hub/projects", { id: "cloned", brought: asked.json().hash }));
    expect(onApplySetting(root)).toBe("on");
  });

  it("broken files: a list that cannot be read is not applied, so it brings nothing; broken accepted roles lock everyone out, so they are said", () => {
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    const root = tmpDir();
    write(notSecretPath(root), "{ not json");
    expect(broughtSettings(root, readNotSecret(root).entries)).toBeNull();
    write(acceptedPath(root), "{ not json");
    expect(broughtSettings(root, readNotSecret(root).entries)?.roles).toEqual([
      ".dp/roles-accepted.json cannot be read, so nobody could open the project until its roles are accepted again on the server.",
    ]);
    quiet.mockRestore();
  });

  it("every start needs the confirm, and nothing is written before it: a plain empty start, the demo, a copy, and an adopted model", async () => {
    for (const [body, model] of [
      [{}, false],
      [{ template: "empty" }, false],
      [{ template: "demo" }, false],
      [{ template: "copy", from: "demo" }, false],
      [{ adopt: true }, true],
      [{ adopt: true, expectModel: true }, true],
    ] as const) {
      const dir = newHub();
      const root = path.join(dir, "cloned");
      if (model) initProject(root, { name: "Cloned" });
      write(path.join(root, "src", "main.ts"));
      bringRoles(root, viewerEdits);
      write(notSecretPath(root), notSecretText(LIST));
      const c = hubClient(dir);
      const before = tree(dir);
      const why = JSON.stringify(body);
      const asked = await c.post("/api/hub/projects", { id: "cloned", ...body });
      expect(asked.status, `${why} ${asked.text}`).toBe(409);
      const answer = asked.json();
      expect(answer).toEqual({
        detail: expect.stringContaining('accepted roles and a "not a secret" list'),
        brought: true,
        hash: expect.any(String),
        folder: "cloned",
        roles: [VIEWER_LINE],
        notSecret: LISTED,
      });
      // Another hash (what was there when the person looked is not what is there now) asks again.
      expect((await c.post("/api/hub/projects", { id: "cloned", ...body, brought: "0000000000000000" })).status, why).toBe(409);
      expect(tree(dir), why).toEqual(before);
      await ok(c.post("/api/hub/projects", { id: "cloned", ...body, brought: answer.hash }));
      expect(readHubFile(dir).projects.map((p) => p.id)).toContain("cloned");
      expect(rolesFor(root).find((r) => r.id === "viewer")!.permissions, why).toContain("people.manage");
    }
  });

  it("the hash is of what is there when the project is added: roles changed after the person looked are asked about again", async () => {
    const dir = newHub();
    const root = path.join(dir, "cloned");
    write(path.join(root, "main.ts"));
    bringRoles(root, viewerEdits);
    const c = hubClient(dir);
    const first = (await c.post("/api/hub/projects", { id: "cloned" })).json();
    bringRoles(root, (r) => ({ ...viewerEdits(r), permissions: r.id === "viewer" ? [...r.permissions, "edit", "people.manage", "draft.apply"] : r.permissions }));
    const second = await c.post("/api/hub/projects", { id: "cloned", brought: first.hash });
    expect(second.status).toBe(409);
    expect(second.json().roles).toEqual(["Viewer gains `edit`, `draft.apply`, `people.manage`."]);
    expect(readHubFile(dir).projects.map((p) => p.id)).toEqual(["demo"]);
  });

  it("the model in the way is asked about first, then the settings; a viewer never sees either", async () => {
    const dir = newHub();
    writeTestUsers(dir);
    const root = path.join(dir, "cloned");
    initProject(root, { name: "Cloned" });
    bringRoles(root, viewerEdits);
    const c = hubClient(dir);
    const hubText = fs.readFileSync(path.join(dir, HUB_FILE), "utf-8");
    const refused = await (await c.as("viewer")).post("/api/hub/projects", { id: "cloned", adopt: true });
    expect(refused.status).toBe(403);
    expect(refused.text).not.toContain("gains");
    const arch = await c.as("architect");
    expect((await arch.post("/api/hub/projects", { id: "cloned" })).json()).toMatchObject({ existing: true });
    expect((await arch.post("/api/hub/projects", { id: "cloned", adopt: true })).json()).toMatchObject({ brought: true });
    expect(fs.readFileSync(path.join(dir, HUB_FILE), "utf-8")).toBe(hubText);
  });

  it("a folder with nothing of its own in .dp/, and a new folder, need no confirm", async () => {
    const dir = newHub();
    write(path.join(dir, "shop", "main.ts"));
    write(path.join(dir, "shop", ".dp", "testing.json"), "{}");
    const c = hubClient(dir);
    await ok(c.post("/api/hub/projects", { id: "shop" }));
    await ok(c.post("/api/hub/projects", { id: "fresh" }));
  });
});

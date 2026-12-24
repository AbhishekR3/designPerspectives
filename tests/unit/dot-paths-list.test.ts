/** The dot paths a project adds for this computer (Wave 5b, SEC-02): GET and PUT /api/code/dot-paths, .dp/dot-paths.json and the record of what dp saved for which code folder (next to its key file); what never counts (a list dp did not save here, a changed file, a copied folder, another code folder, a list that opens accounts or dp's own folders); the live read; who may save, in a single project and in a hub; and which reads and commands use the added entries. */

import { execFileSync, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DotPathList, DOTS_NOT_SET_HERE } from "../../src/core/dotPathList.js";
import { ADDED_DOTS_MAX, BUILT_IN_DOTS, BUILT_IN_ENTRIES, NEVER_DOTS, neverDot } from "../../src/core/dotPaths.js";
import { HIDDEN_MESSAGE } from "../../src/core/codeFiles.js";
import { DEMO_DIR } from "../../src/core/project.js";
import { presetRoles, saveRoles } from "../../src/core/roles.js";
import { caseInsensitiveDisk } from "../../src/core/util.js";
import { usersPath } from "../../src/core/users.js";
import { readDemoHistory, writeDemoHistory } from "../../src/demo/demoHistory.js";
import { createHubApp, DEMO_PROJECT_ID, initHub } from "../../src/server/hub.js";
import type { ProjectPermission } from "../../src/shared/permissions.js";
import { MASK } from "../../src/shared/secretFields.js";
import { Client, client, demoDir, ok, type Res, tmpDir, writeTestUsers } from "./helpers.js";

// Each test has its own key folder, so the records of one never reach another.
const savedConfig = process.env.XDG_CONFIG_HOME;
let config = "";
beforeEach(() => {
  config = tmpDir();
  process.env.XDG_CONFIG_HOME = config;
});
afterEach(() => {
  process.env.XDG_CONFIG_HOME = savedConfig;
});

const hasGit = (() => {
  try {
    execFileSync("git", ["--version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();
const git = (dir: string, args: string[], env = process.env) =>
  execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false", ...args], {
    cwd: dir,
    env,
    encoding: "utf-8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();

const URL = "/api/code/dot-paths";
const recordFile = () => path.join(config, "dp", "dot-paths-accepted.json");
const listFile = (dir: string) => path.join(dir, ".dp", "dot-paths.json");
const listText = (added: unknown[]) => JSON.stringify({ added }, null, 2) + "\n";
const mode = (p: string) => fs.statSync(p).mode & 0o777;
const DEFAULT = { builtIn: [...BUILT_IN_ENTRIES], never: [...NEVER_DOTS], added: [], accepted: true, problem: null, canSave: true };

function put(dir: string, rel: string, text: string): string {
  const file = path.join(dir, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
  return file;
}

const CONFIG = ".circleci/config.yml";
/** A demo project whose code folder holds `.circleci/` and `.tools/`. */
function project(): string {
  const dir = demoDir();
  put(dir, CONFIG, "version: 2\nzebra_build:\n  API_TOKEN: tok-4eC39HqLyjWDarjtT1zdp7dc\n");
  put(dir, ".tools/zebra.md", "zebra_build notes\n");
  return dir;
}
const save = (c: Client, added: unknown) => c.put(URL, { added });
/** Whether a file shows, by its status (200: shown). */
const shows = async (c: Client, rel = CONFIG) => (await c.get("/api/code/file", { path: rel })).status === 200;
/** An answer's refusal; it never holds a path of this computer (a browser shows it). */
const detail = async (r: Promise<Res>, status: number): Promise<string> => {
  const res = await r;
  expect(res.status, res.text).toBe(status);
  for (const at of [config, fs.realpathSync(config), path.dirname(fs.realpathSync(config))]) expect(res.text).not.toContain(at);
  return res.json().detail as string;
};
/** What GET answers, with the same check on its text. */
const state = async (c: Client): Promise<any> => {
  const r = await c.get(URL);
  expect(r.status, r.text).toBe(200);
  for (const at of [config, fs.realpathSync(config), path.dirname(fs.realpathSync(config))]) expect(r.text).not.toContain(at);
  return r.json();
};

// ------------------------------------------------------------------ saving

describe("PUT /api/code/dot-paths", () => {
  it("saves the whole list (built-in entries and repeats dropped, sorted) and records it for this folder and this code folder; the entries then open", async () => {
    const dir = project();
    const c = client(dir);
    expect(await state(c)).toEqual(DEFAULT);
    expect(await shows(c)).toBe(false);
    expect(fs.existsSync(path.join(dir, ".dp"))).toBe(false);
    const saved = await ok(save(c, [".tools/", ".circleci/", ".github/", ".env.example", ".tools/"]));
    expect(saved).toEqual({ ...DEFAULT, added: [".circleci/", ".tools/"] });
    expect(await state(c)).toEqual(saved);
    expect(await ok(c.get("/api/code/file", { path: CONFIG }))).toEqual({
      path: CONFIG,
      content: `version: 2\nzebra_build:\n  API_TOKEN: ${MASK}\n`,
      mtime: 0,
      planned: null,
      readOnly: true,
      masked: true,
    });
    // The list: as dp writes it, 0600 in a .dp folder made 0700.
    const text = fs.readFileSync(listFile(dir), "utf-8");
    expect(text).toBe(listText([".circleci/", ".tools/"]));
    expect([mode(listFile(dir)), mode(path.join(dir, ".dp"))]).toEqual([0o600, 0o700]);
    // The record, outside every project: a sha256 of the code folder's real path and the file's bytes.
    const real = fs.realpathSync(dir);
    const hash = crypto
      .createHash("sha256")
      .update(`${JSON.stringify(real)}\n${text}`)
      .digest("hex");
    expect(JSON.parse(fs.readFileSync(recordFile(), "utf-8"))).toEqual({ version: 1, accepted: { [real]: { hash, at: expect.any(String) } } });
    expect([mode(recordFile()), mode(path.dirname(recordFile()))]).toEqual([0o600, 0o700]);
    // An empty list closes them again.
    expect(await ok(save(c, []))).toEqual(DEFAULT);
    expect(await shows(c)).toBe(false);
  });

  it("refuses what is not an entry, a name of the never-list, more than the most, and any other field; nothing is written", async () => {
    const dir = project();
    const c = client(dir);
    expect(await detail(save(c, [".circleci/", ".git/"]), 422)).toBe(neverDot(".git"));
    expect(await detail(save(c, [".x/.ENV"]), 422)).toBe(neverDot(".ENV"));
    expect(await detail(save(c, ["src/"]), 422)).toMatch(/is not a dot path/);
    expect(await detail(save(c, [path.join(dir, ".circleci/")]), 422)).toMatch(/is not a dot path/);
    expect(await detail(save(c, [".circleci/*"]), 422)).toMatch(/holds a wildcard/);
    expect(await detail(save(c, [".g\u200cit/"]), 422)).toMatch(/printable ASCII/);
    expect(await detail(save(c, [""]), 422)).toMatch(/cannot be empty/);
    expect(await detail(save(c, [7]), 422)).toBe("Every entry must be a path (text).");
    for (const x of [".circleci/", null, { 0: ".circleci/" }, undefined]) expect(await detail(save(c, x), 422)).toMatch(/^"added" must be a list of dot paths/);
    const many = Array.from({ length: ADDED_DOTS_MAX + 1 }, (_, i) => `.t${i}/`);
    expect(await detail(save(c, many), 422)).toBe(`A project can add at most ${ADDED_DOTS_MAX} dot paths.`);
    expect(await detail(c.put(URL, { added: [".circleci/"], builtIn: [".env"] }), 422)).toBe('"builtIn" is not part of the dot paths: send "added", the whole list of added entries.');
    expect((await c.put(URL, [".circleci/"])).status).toBe(422);
    expect([fs.existsSync(listFile(dir)), fs.existsSync(recordFile()), await shows(c)]).toEqual([false, false, false]);
    expect((await ok(save(c, many.slice(1)))).added).toHaveLength(ADDED_DOTS_MAX);
  });
});

// ------------------------------------------------------------------ what counts here

describe("a folder written as a file", () => {
  it("is refused with the way to write it, a link to a folder too; nothing is written, and a file or a name that is not there is saved", async () => {
    const dir = project();
    fs.symlinkSync(path.join(dir, ".tools"), path.join(dir, ".linked"));
    const c = client(dir);
    for (const e of [".circleci", ".tools", ".linked"]) expect(await detail(save(c, [CONFIG, e]), 422)).toBe(`"${e}" is a folder: write it with "/" at the end ("${e}/").`);
    expect([fs.existsSync(listFile(dir)), fs.existsSync(recordFile())]).toEqual([false, false]);
    const added = [".circleci/", ".later", ".later/", ".tools/zebra.md", ".tools/zebra.md/x"];
    expect((await ok(save(c, added))).added).toEqual(added);
    // A folder made after the save opens nothing, and the next save says so.
    fs.mkdirSync(path.join(dir, ".later"));
    expect(await state(c)).toMatchObject({ accepted: true, problem: null });
    expect(await detail(save(c, [".later"]), 422)).toMatch(/^"\.later" is a folder/);
  });
});

describe("what counts on this computer", () => {
  it("a list dp did not save here is ignored, and says so; saving it here makes it count; a change by hand undoes that at once", async () => {
    const dir = project();
    const c = client(dir);
    put(dir, ".dp/dot-paths.json", listText([".circleci/"]));
    expect(await state(c)).toEqual({ ...DEFAULT, added: [".circleci/"], accepted: false, problem: DOTS_NOT_SET_HERE });
    expect(DOTS_NOT_SET_HERE).toBe("The added dot paths in .dp/dot-paths.json were not set on this computer for this code folder, so dp ignores them. Save the list here to use them.");
    expect(await shows(c)).toBe(false);
    await ok(save(c, [".circleci/"]));
    expect([await shows(c), await shows(c, ".tools/zebra.md")]).toEqual([true, false]);
    fs.writeFileSync(listFile(dir), listText([".circleci/", ".tools/"]));
    expect(await state(c)).toMatchObject({ added: [".circleci/", ".tools/"], accepted: false, problem: DOTS_NOT_SET_HERE });
    expect([await shows(c), await shows(c, ".tools/zebra.md")]).toEqual([false, false]);
    // The saved bytes put back count again; so does nothing once the file is gone.
    fs.writeFileSync(listFile(dir), listText([".circleci/"]));
    expect(await shows(c)).toBe(true);
    fs.rmSync(listFile(dir));
    expect([await state(c), await shows(c)]).toEqual([DEFAULT, false]);
  });

  it("a list copied with its project does not count in the copy, nor on another computer; each folder keeps its own record", async () => {
    const a = project();
    await ok(save(client(a), [".circleci/"]));
    const b = path.join(tmpDir(), "copy");
    fs.cpSync(a, b, { recursive: true });
    const cb = client(b);
    expect(await state(cb)).toMatchObject({ added: [".circleci/"], accepted: false, problem: DOTS_NOT_SET_HERE });
    expect(await shows(cb)).toBe(false);
    await ok(save(cb, [".tools/"]));
    expect(Object.keys(JSON.parse(fs.readFileSync(recordFile(), "utf-8")).accepted)).toEqual([fs.realpathSync(a), fs.realpathSync(b)].sort());
    expect([await shows(client(a)), await shows(cb, ".tools/zebra.md"), await shows(cb)]).toEqual([true, true, false]);
    process.env.XDG_CONFIG_HOME = tmpDir(); // the same project seen by another computer (or account)
    expect(await state(client(a))).toMatchObject({ accepted: false, problem: DOTS_NOT_SET_HERE });
  });

  it("a list saved for one code folder does not count for another", async () => {
    const dir = project();
    const other = tmpDir();
    put(other, CONFIG, "other: 1\n");
    await ok(save(client(dir), [".circleci/"]));
    const wide = client(dir, { codeRoot: other });
    expect(await state(wide)).toMatchObject({ added: [".circleci/"], accepted: false, problem: DOTS_NOT_SET_HERE });
    expect(await shows(wide)).toBe(false);
    await ok(save(wide, [".circleci/"]));
    expect([await shows(wide), await shows(client(dir))]).toEqual([true, false]);
    // The code folder's real path counts, so a link to it is the same folder.
    const link = path.join(tmpDir(), "link");
    fs.symlinkSync(other, link);
    expect(await shows(client(dir, { codeRoot: link }))).toBe(true);
    // A link that is turned to another folder while dp runs is another code folder.
    const c = client(dir, { codeRoot: link });
    expect(await shows(c)).toBe(true);
    const third = tmpDir();
    put(third, CONFIG, "third: 1\n");
    fs.rmSync(link);
    fs.symlinkSync(third, link);
    expect(await shows(c)).toBe(false);
  });

  it("a record that cannot be used accepts nothing and is never written over; the answer names no path of this computer", async () => {
    const dir = project();
    const c = client(dir);
    await ok(save(c, [".circleci/"]));
    const before = fs.readFileSync(listFile(dir), "utf-8");
    const closed = async (why: RegExp) => {
      const s = await state(c);
      expect(s).toMatchObject({ added: [".circleci/"], accepted: false, problem: expect.stringMatching(/^dp ignores the added dot paths: dot-paths-accepted\.json \(next to dp's key file\) /) });
      expect(s.problem).toMatch(why);
      expect(await shows(c)).toBe(false);
      expect(await detail(save(c, [".tools/"]), 422)).toMatch(why);
      expect(fs.readFileSync(listFile(dir), "utf-8")).toBe(before);
    };
    fs.chmodSync(recordFile(), 0o644);
    await closed(/can be read or written by other accounts; dp will not use it\. Run `chmod 600` on it\.$/);
    fs.chmodSync(recordFile(), 0o600);
    expect(await shows(c)).toBe(true);
    fs.renameSync(recordFile(), `${recordFile()}.real`);
    fs.symlinkSync(`${recordFile()}.real`, recordFile());
    await closed(/is a symbolic link; dp only uses a plain file it made\.$/);
    fs.rmSync(recordFile());
    for (const text of ["not json", '{"version": 2}', JSON.stringify({ version: 1, accepted: { [fs.realpathSync(dir)]: { hash: "x", at: "" } } })]) {
      fs.writeFileSync(recordFile(), text, { mode: 0o600 });
      await closed(/is damaged/);
      expect(fs.readFileSync(recordFile(), "utf-8")).toBe(text);
    }
  });

  it("a list file that is a link, not JSON, another shape or holds what is not an entry is not used; a link is never written through", async () => {
    const dir = project();
    const c = client(dir);
    const target = put(tmpDir(), "elsewhere.json", listText([".circleci/"]));
    fs.mkdirSync(path.join(dir, ".dp"));
    fs.symlinkSync(target, listFile(dir));
    const unusable = (why: string) => ({ ...DEFAULT, accepted: false, problem: `.dp/dot-paths.json cannot be used (${why}), so dp ignores it. Save the list here to replace it.` });
    expect(await state(c)).toEqual(unusable("it is not a plain file: a link or a folder"));
    expect(await detail(save(c, [".circleci/"]), 422)).toBe(".dp/dot-paths.json is a link or a folder; dp does not write through it.");
    expect(fs.readFileSync(target, "utf-8")).toBe(listText([".circleci/"]));
    fs.rmSync(listFile(dir));
    for (const [text, why] of [
      ["not json", "it is not valid JSON"],
      ['{"added": [".circleci/"], "never": []}', 'it must be {"added": [...]}'],
      ['{"added": ".circleci/"}', 'it must be {"added": [...]}'],
      ['{"added": [1]}', "Every entry must be a path (text)"],
      ['{"added": [".circleci/", ".ssh/"]}', neverDot(".ssh")!.replace(/\.$/, "")],
      [listText(Array.from({ length: ADDED_DOTS_MAX + 1 }, (_, i) => `.t${i}/`)), `A project can add at most ${ADDED_DOTS_MAX} dot paths`],
      [`{"added": [${" ".repeat(70_000)}]}`, "it is too large"],
    ] as const) {
      fs.writeFileSync(listFile(dir), text);
      expect(await state(c), text.slice(0, 80)).toEqual(unusable(why));
      expect(await shows(c)).toBe(false);
    }
    expect(await ok(save(c, [".circleci/"]))).toMatchObject({ added: [".circleci/"], accepted: true, problem: null }); // a save replaces it
  });

  it("is read live: what another server saves for the project counts on the next request, for every reader", async () => {
    const dir = project();
    const [one, two] = [client(dir), client(dir)];
    const found = async () => (await ok(one.get("/api/code/search", { q: "zebra_build" }))).files.map((f: any) => f.path);
    const top = async () => (await ok(one.get("/api/code/tree"))).entries.map((e: any) => e.name).filter((n: string) => n.startsWith("."));
    expect([await found(), await top()]).toEqual([[], []]);
    await ok(save(two, [".circleci/config.yml"]));
    expect([await found(), await top()]).toEqual([[CONFIG], [".circleci"]]);
    await ok(save(two, [".tools/"]));
    expect([await found(), await top()]).toEqual([[".tools/zebra.md"], [".tools"]]);
  });
});

// ------------------------------------------------------------------ accounts and dp's own folders

describe("no list opens the accounts, the keys or dp's settings", () => {
  const USERS_WHY = (entry: string) => `"${entry}" would open the users file (accounts and password hashes) as code.`;

  it("a users file in a dot folder of the code: every entry that reaches it is refused, by its real path; a list saved before is ignored", async () => {
    const dir = project();
    const file = writeTestUsers(dir, undefined, path.join(dir, ".private/team/users.json"));
    const other = path.join(tmpDir(), "users.json");
    fs.symlinkSync(file, other); // dp is given a link: the real file counts
    for (const usersFile of [file, other]) {
      const c = await client(dir, { usersFile }).as("architect");
      for (const e of [".private/", ".private/team/", ".private/team/users.json", ".PRIVATE/"]) expect([e, await detail(save(c, [".circleci/", e]), 422)]).toEqual([e, USERS_WHY(e)]);
      expect(fs.existsSync(listFile(dir))).toBe(false);
    }
    // Saved while accounts were elsewhere, then dp starts with the file inside: the list is ignored as a whole.
    await ok(save(client(dir), [".circleci/", ".private/"]));
    const c = await client(dir, { usersFile: file }).as("architect");
    expect(await state(c)).toMatchObject({ added: [".circleci/", ".private/"], accepted: false, problem: `dp ignores the added dot paths: ${USERS_WHY(".private/")}` });
    expect([await shows(c, ".private/team/users.json"), await shows(c)]).toEqual([false, false]);
    // Another folder beside it is no problem.
    expect(await ok(save(c, [".circleci/", ".private/other/"]))).toMatchObject({ accepted: true });
    expect([await shows(c, ".private/team/users.json"), await shows(c)]).toEqual([false, true]);
  });

  it("dp's key folder inside the code folder, and a code folder inside the key folder", async () => {
    const dir = project();
    process.env.XDG_CONFIG_HOME = path.join(dir, ".settings");
    const c = client(dir);
    const why = (e: string) => `"${e}" would open dp's key folder (its key and its records on this computer) as code.`;
    for (const e of [".settings/", ".settings/dp/", ".settings/dp/key", ".settings/dp/.x/", ".Settings/"]) expect([e, (await save(c, [e])).json().detail]).toEqual([e, why(e)]);
    // Letter case is ignored on both sides: another spelling of a folder that is not there yet is the same folder on some disks.
    process.env.XDG_CONFIG_HOME = path.join(dir, ".Settings");
    expect((await save(c, [".settings/"])).json().detail).toBe(why(".settings/"));
    process.env.XDG_CONFIG_HOME = path.join(dir, ".settings");
    expect(fs.existsSync(path.join(dir, ".settings"))).toBe(false);
    expect((await ok(save(c, [".settings/other/"]))).accepted).toBe(true);
    // Saved while the key folder was elsewhere: ignored once it is inside.
    process.env.XDG_CONFIG_HOME = config;
    await ok(save(client(dir), [".settings/"]));
    fs.mkdirSync(path.join(dir, ".settings", "dp"), { recursive: true });
    fs.copyFileSync(recordFile(), path.join(dir, ".settings", "dp", "dot-paths-accepted.json"));
    process.env.XDG_CONFIG_HOME = path.join(dir, ".settings");
    expect((await ok(client(dir).get(URL))).problem).toBe(`dp ignores the added dot paths: ${why(".settings/")}`);
    process.env.XDG_CONFIG_HOME = config;
    const inside = path.join(config, "dp", "code");
    fs.mkdirSync(inside, { recursive: true });
    expect(await detail(save(client(dir, { codeRoot: inside }), [".circleci/"]), 422)).toBe("The code folder is inside dp's key folder, so no dot path can be added.");
  });

  it("a .dp folder that is a link into a dot folder", async () => {
    const dir = project();
    await ok(save(client(dir), [".circleci/", ".tools/"]));
    fs.renameSync(path.join(dir, ".dp"), path.join(dir, ".tools", "settings"));
    fs.symlinkSync(path.join(".tools", "settings"), path.join(dir, ".dp"));
    const c = client(dir);
    // The project's own users file would be in it, whether or not there is one.
    expect(await state(c)).toMatchObject({ added: [".circleci/", ".tools/"], accepted: false, problem: `dp ignores the added dot paths: ${USERS_WHY(".tools/")}` });
    expect([await shows(c, ".tools/settings/dot-paths.json"), await shows(c, ".tools/zebra.md")]).toEqual([false, false]);
    expect(await detail(save(c, [".tools/"]), 422)).toBe(USERS_WHY(".tools/"));
    for (const e of [".tools/settings/bmo.json", ".tools/settings/.x/"])
      expect(await detail(save(c, [e]), 422)).toBe(`"${e}" would open the project's .dp/ folder (its accounts and settings) as code.`);
    expect(await detail(save(c, [".circleci/"]), 422)).toBe(".dp must be a plain folder (not a link or a file).");
  });

  it("on a disk that ignores letter case an entry opens only its own spelling", async (t) => {
    const dir = project();
    if (!caseInsensitiveDisk(dir)) return t.skip();
    const c = client(dir);
    await ok(save(c, [".circleci/"]));
    expect([await shows(c), await shows(c, ".CircleCI/config.yml"), await shows(c, ".CIRCLECI/config.yml")]).toEqual([true, false, false]);
  });
});

// ------------------------------------------------------------------ who may save, and where

describe("who may save", () => {
  /** A project with sign-in on and two people: one whose role holds `people.manage` and one whose role holds everything else. */
  async function people(opts: { readOnly?: boolean } = {}) {
    const dir = project();
    const role = (id: string, permissions: ProjectPermission[]) => ({ id, name: id, permissions, defaultLens: "architect", cannotSee: [] });
    const all = presetRoles().flatMap((r) => r.permissions);
    saveRoles(
      dir,
      [
        ...presetRoles(),
        role("manages", ["open", "people.manage"]),
        role(
          "others",
          [...new Set(all)].filter((p) => p !== "people.manage"),
        ),
      ],
      null,
    );
    const c = client(dir, { users: ["manages", "others"].map((name) => ({ name, role: name })), ...opts });
    return { dir, manages: await c.as("manages"), others: await c.as("others"), signedOut: c };
  }

  it("needs people.manage; anyone who may open the project reads the list, and is told whether they may change it", async () => {
    const s = await people();
    expect(await detail(save(s.others, [".circleci/"]), 403)).toMatch(/people\.manage/);
    expect((await save(s.signedOut, [".circleci/"])).status).toBe(401);
    expect((await s.signedOut.get(URL)).status).toBe(401);
    expect(fs.existsSync(listFile(s.dir))).toBe(false);
    expect(await ok(save(s.manages, [".circleci/"]))).toMatchObject({ added: [".circleci/"], accepted: true, canSave: true });
    expect(await state(s.others)).toEqual({ ...DEFAULT, added: [".circleci/"], canSave: false });
    expect(await state(s.manages)).toMatchObject({ canSave: true });
    expect([await shows(s.others), await shows(s.manages)]).toEqual([true, true]);
  });

  it("nobody saves on a read-only server; what counts is still read, a git version included", async () => {
    const dir = project();
    await ok(save(client(dir), [".circleci/"]));
    const ro = client(dir, { readOnly: true });
    expect((await save(ro, [])).status).toBe(403);
    expect(await state(ro)).toEqual({ ...DEFAULT, added: [".circleci/"], canSave: false });
    expect(await shows(ro)).toBe(true);
    if (!hasGit) return;
    git(dir, ["init", "-q", "-b", "main"]);
    git(dir, ["add", "-A"]);
    git(dir, ["commit", "-q", "-m", "first"]);
    expect(await shows(ro.at("ref:HEAD"))).toBe(true);
  });

  it("works in a hub, for each project on its own; the hub's users file stays closed too", async () => {
    const hub = tmpDir();
    initHub(hub);
    const home = path.join(hub, DEMO_PROJECT_ID);
    put(home, CONFIG, "zebra_build: 1\n");
    const usersFile = writeTestUsers(hub, undefined, path.join(home, ".private/users.json"));
    const { app } = createHubApp(hub, { usersFile });
    const c = await new Client("", {}, app, { "X-DP-Project": DEMO_PROJECT_ID }).as("architect");
    expect(await state(c)).toEqual(DEFAULT);
    expect(await detail(save(c, [".private/"]), 422)).toBe(USERS_WHY);
    expect(await ok(save(c, [".circleci/"]))).toMatchObject({ added: [".circleci/"], accepted: true, canSave: true });
    expect([await shows(c), await shows(c, ".private/users.json")]).toEqual([true, false]);
    // Another project of the hub has its own list.
    await ok(c.post("/api/hub/projects", { id: "second", path: "second" }));
    put(path.join(hub, "second"), CONFIG, "zebra_build: 1\n");
    const second = c.header("X-DP-Project", "second");
    expect([await state(second), await shows(second)]).toEqual([DEFAULT, false]);
    expect((await (await new Client("", {}, app, { "X-DP-Project": DEMO_PROJECT_ID }).as("viewer")).put(URL, { added: [] })).status).toBe(403);
  });
  const USERS_WHY = '".private/" would open the users file (accounts and password hashes) as code.';
});

// ------------------------------------------------------------------ who uses the added entries

describe("the added entries are for what a person sees here", () => {
  /** The project with `.circleci/` in a model file by hand (dp itself never maps it), accepted here. */
  async function accepted() {
    const dir = project();
    const file = path.join(dir, "architecture/workspace.json");
    const ws = JSON.parse(fs.readFileSync(file, "utf-8"));
    const api = ws.model.softwareSystems.flatMap((s: any) => s.containers ?? []).find((c: any) => c.id === "api-application");
    api.properties = { ...api.properties, "dp.code.paths": JSON.stringify([".circleci"]), "dp.code.key": JSON.stringify([{ path: CONFIG, name: "zebra_build" }]) };
    fs.writeFileSync(file, JSON.stringify(ws));
    const c = client(dir);
    await ok(save(c, [".circleci/"]));
    return { dir, c };
  }

  it("every version shown has them, on both sides of a comparison: files, tree, search, key code, the code diagram and the pack", async () => {
    const { dir, c } = await accepted();
    const { id } = await ok(c.post("/api/drafts", { title: "D" }));
    const versions: Client[] = [c, c.at(`draft:${id}`), c.at(`draft:${id}`, "base"), c.at(`draft:${id}`, "main")];
    if (hasGit) {
      git(dir, ["init", "-q", "-b", "main"]);
      git(dir, ["add", "-A"]);
      git(dir, ["commit", "-q", "-m", "first"]);
      versions.push(c.at("ref:HEAD"), c.at("main", "ref:HEAD"));
    }
    for (const v of versions) {
      expect(await shows(v)).toBe(true);
      expect((await ok(v.get("/api/code/tree", { path: ".circleci" }))).entries.map((e: any) => e.name)).toEqual(["config.yml"]);
      expect((await ok(v.get("/api/code/search", { q: "zebra_build" }))).files.map((f: any) => f.path)).toEqual([CONFIG]);
      expect((await ok(v.get("/api/code/key", { owner: "api-application" }))).entries.map((e: any) => e.status)).toEqual(["ok"]);
      const d = await ok(v.get("/api/diagrams/code-api-application"));
      expect(d.nodes.filter((n: any) => n.kind === "file").map((n: any) => [n.filePath, n.change ?? null])).toEqual([[CONFIG, null]]);
      const pack = await ok(v.get("/api/context", { target: "api-application", for: "code", format: "json" }));
      expect(JSON.stringify(pack)).toContain(`API_TOKEN: ${MASK}`);
    }
    await ok(save(c, []));
    for (const v of versions) expect([await shows(v), (await ok(v.get("/api/code/key", { owner: "api-application" }))).entries.map((e: any) => e.status)]).toEqual([false, ["not-checked"]]);
  });

  it("the model still means the same everywhere: dp maps, links and plans nothing at an added entry", async () => {
    const { dir, c } = await accepted();
    expect(await detail(c.patch("/api/elements/database", { codePaths: [".circleci"] }), 422)).toMatch(/cannot be mapped/);
    expect(await detail(c.patch("/api/elements/database", { keyCode: [{ path: CONFIG }] }), 422)).toMatch(/cannot be mapped/);
    const { id } = await ok(c.post("/api/drafts", { title: "Write" }));
    const d = c.at(`draft:${id}`);
    for (const r of [d.put("/api/code/file", { path: CONFIG, content: "x\n" }), d.post("/api/code/file", { path: ".circleci/new.yml", content: "x\n" })])
      expect(await detail(r, 422)).toBe(HIDDEN_MESSAGE);
    expect(await detail(d.delete(`/api/code/file?path=${encodeURIComponent(CONFIG)}`), 422)).toBe(HIDDEN_MESSAGE);
    expect(await detail(d.post("/api/code/revert", { path: CONFIG }), 422)).toBe(HIDDEN_MESSAGE);
    expect(fs.existsSync(path.join(dir, ".circleci/new.yml"))).toBe(false);
  });

  it("the server's scan and import checks answer the same with and without them", async () => {
    const { dir, c } = await accepted();
    put(dir, ".build.py", "import requests\n"); // a source file the scan would list if it read it
    const text = JSON.stringify({
      ...JSON.parse(fs.readFileSync(path.join(DEMO_DIR, "import-example.json"), "utf-8")),
      relationships: [],
      flows: [],
      decisions: [],
      objects: [{ id: "pipeline", type: "container", name: "Pipeline", parent: "internet-banking-system", codePaths: [".circleci"], evidence: [{ kind: "file", path: CONFIG }] }],
    });
    /** A server started with the list as it is now: what its scan writes and what its import check says. */
    const answers = async () => {
      const server = client(dir);
      await ok(server.post("/api/import/scan"));
      return [fs.readFileSync(path.join(dir, "architecture/import/evidence.json"), "utf-8"), await ok(server.post("/api/import/check", { text }))];
    };
    await ok(save(c, []));
    const without = await answers();
    await ok(save(c, [".build.py", ".circleci/"]));
    expect([await shows(c, ".build.py"), await shows(c)]).toEqual([true, true]);
    expect(await answers()).toEqual(without);
    expect(without[0]).not.toMatch(/\.build\.py|\.circleci/);
    expect(JSON.stringify(without[1])).toMatch(/hidden path.*outside the code folder or hidden/);
  });

  it.skipIf(!hasGit)("backtracking in a draft compares an added file with the code folder's own: it is not all new", async () => {
    const dir = demoDir();
    expect(writeDemoHistory(dir, readDemoHistory(DEMO_DIR)!)).toBe(5);
    const rel = ".tools/convert.ts";
    put(dir, rel, "export function convert() {\n  return 1;\n}\n\nexport function round() {\n  return 2;\n}\n");
    const file = path.join(dir, "architecture/workspace.json");
    const ws = JSON.parse(fs.readFileSync(file, "utf-8"));
    const find = (o: any): any => (o && typeof o === "object" ? (o.id === "currency-converter" ? o : Object.values(o).map(find).find(Boolean)) : undefined);
    find(ws).properties["dp.code.paths"] = JSON.stringify([rel]);
    fs.writeFileSync(file, JSON.stringify(ws));
    const old = new Date(Date.now() - 60 * 86_400_000).toISOString();
    git(dir, ["add", "-A", "-f"]);
    git(dir, ["commit", "-q", "-m", "An old change"], { ...process.env, GIT_AUTHOR_DATE: old, GIT_COMMITTER_DATE: old });
    const c = client(dir);
    await ok(save(c, [".tools/"]));
    const { id } = await ok(c.post("/api/drafts", { title: "Look" }));
    const seen = async (v: Client) => {
      const r = await ok(v.get("/api/backtrack?connector=mainframe-banking-system--statement-store&stage=8"));
      const f = r.steps.flatMap((s: any) => s.files).find((x: any) => x.path === rel);
      return [f.exists, f.uncommitted, f.functions.map((x: any) => [x.name, x.changed])];
    };
    const changed = (round: boolean) => ["convert", "round"].map((name) => [name, name === "round" && round]);
    const quiet = [true, false, changed(false)];
    expect(await seen(c)).toEqual(quiet);
    expect(await seen(c.at(`draft:${id}`))).toEqual(quiet);
    fs.writeFileSync(path.join(dir, rel), "export function convert() {\n  return 1;\n}\n\nexport function round() {\n  return 3;\n}\n");
    const edited = [true, true, changed(true)];
    expect(await seen(c)).toEqual(edited);
    expect(await seen(c.at(`draft:${id}`))).toEqual(edited);
  });

  it("dp find --code, dp context and dp bmo run (a draft too) use them; dp check, dp scan and dp import answer the same bytes with and without", async () => {
    const tsx = path.resolve("node_modules", ".bin", "tsx");
    const dp = (...args: string[]) => spawnSync(tsx, ["src/cli.ts", ...args], { encoding: "utf-8" });
    const dir = project();
    const file = path.join(dir, "architecture/workspace.json");
    const ws = JSON.parse(fs.readFileSync(file, "utf-8"));
    ws.model.softwareSystems.flatMap((s: any) => s.containers ?? []).find((c: any) => c.id === "api-application").properties["dp.code.paths"] = JSON.stringify([
      ".circleci",
      "sample_code/api/store.py",
    ]);
    fs.writeFileSync(file, JSON.stringify(ws));
    const { id } = await ok(client(dir).post("/api/drafts", { title: "Look" }));
    const importFile = put(
      tmpDir(),
      "import.json",
      JSON.stringify({
        ...JSON.parse(fs.readFileSync(path.join(DEMO_DIR, "import-example.json"), "utf-8")),
        relationships: [],
        flows: [],
        decisions: [],
        objects: [
          {
            id: "pipeline",
            type: "container",
            name: "Pipeline",
            parent: "internet-banking-system",
            codePaths: [".circleci"],
            evidence: [{ kind: "file", path: CONFIG, lines: [1, 1], text: "version: 2" }],
          },
        ],
      }),
    );
    const seen = () => {
      const found = dp("find", "zebra_build", "--code", "--path", dir);
      const context = dp("context", "api-application", dir, "--code");
      const runs = [[], ["--draft", id]].map((more) => dp("bmo", "run", "explain", dir, "--element", "api-application", "--show-prompt", ...more));
      return [found.stdout.includes(CONFIG), context.stdout.includes(`### ${CONFIG}`), ...runs.map((r) => r.stderr.includes(`### ${CONFIG}`))];
    };
    const same = () => {
      // The scan first: without one, `dp check` also says that unmapped code was not checked.
      const scan = dp("scan", dir);
      expect(scan.status, scan.stderr).toBe(0);
      const check = dp("check", dir, "--json");
      const evidence = fs.readFileSync(path.join(dir, "architecture/import/evidence.json"), "utf-8");
      const imported = dp("import", importFile, dir, "--check");
      return { check: check.stdout, evidence, imported: imported.stdout + imported.stderr };
    };
    expect(seen()).toEqual([false, false, false, false]);
    const before = same();
    expect(before.check).toContain('points to \\".circleci\\", a hidden path');
    expect(before.imported).toMatch(/hidden path/);
    new DotPathList({ projectRoot: dir, codeRoot: dir, usersFiles: [usersPath(dir)] }).save([".circleci/", ".tools/"]);
    expect(seen()).toEqual([true, true, true, true]);
    const after = same();
    expect(after.check).toBe(before.check);
    expect(after.evidence).toBe(before.evidence);
    expect(after.imported).toBe(before.imported);
    expect(after.evidence).not.toMatch(/\.circleci|\.tools/);
  }, 120_000);
});

describe("DotPathList", () => {
  it("gives the built-in rule itself while nothing is added or counted, and the same rule object until a file changes", () => {
    const dir = project();
    const list = new DotPathList({ projectRoot: dir, codeRoot: dir, usersFiles: [] });
    expect(list.rule()).toBe(BUILT_IN_DOTS);
    list.save([".circleci/"]);
    const rule = list.rule();
    expect([rule.file(CONFIG), rule.folder(".circleci"), rule.file(".tools/zebra.md")]).toEqual([true, true, false]);
    expect(list.rule()).toBe(rule);
    // The same bytes written again (another inode) are read again, and mean the same rule.
    const text = fs.readFileSync(listFile(dir));
    fs.rmSync(listFile(dir));
    expect(list.rule()).toBe(BUILT_IN_DOTS);
    fs.writeFileSync(listFile(dir), text);
    expect(list.rule().key).toBe(rule.key);
    fs.writeFileSync(listFile(dir), "{}");
    expect(list.rule()).toBe(BUILT_IN_DOTS);
  });
});

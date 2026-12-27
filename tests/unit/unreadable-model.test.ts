/** A model file that dp cannot read (git conflicts, broken JSON): which file and where, in words that quote nothing of it, and the page works again once it is repaired. */

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { parseJson } from "../../src/core/jsonText.js";
import { setRole, usersPath } from "../../src/core/users.js";
import { copyDemoHub, createHubApp } from "../../src/server/hub.js";
import { CANNOT_FILTER } from "../../src/shared/hidingWords.js";
import { client, Client, demoDir, ok, tmpDir, writeTestUsers } from "./helpers.js";

const fileOf = (dir: string, name = "workspace.json"): string => path.join(dir, "architecture", name);
/** The file as a merge leaves it: the third line has two versions. Returns what it held. */
function conflict(file: string): string {
  const good = fs.readFileSync(file, "utf-8");
  const lines = good.split("\n");
  fs.writeFileSync(file, [...lines.slice(0, 2), "<<<<<<< HEAD", lines[2], "=======", '  "name": "The vault",', ">>>>>>> feature/vault", ...lines.slice(3)].join("\n"));
  return good;
}
const RIGHT = "Put this right in a text editor or with git first.";
const CONFLICTS = `dp cannot read architecture/workspace.json: it has git conflicts, the first at line 3 (a line that starts with <<<<<<<). ${RIGHT}`;
const answer = async (c: Client, url: string) => {
  const r = await c.get(url);
  return [r.status, r.json().detail];
};

describe("a model file with git conflicts while dp serves it", () => {
  it("is named with the line, sign-in off; repaired, the page works again without a restart", async () => {
    const dir = demoDir();
    const c = client(dir);
    await ok(c.get("/api/state"));
    const good = conflict(fileOf(dir));
    // Who is there does not depend on the model.
    await ok(c.get("/api/me"));
    for (const url of ["/api/hub", "/api/state", "/api/health"]) expect(await answer(c, url), url).toEqual([422, CONFLICTS]);
    const edit = await c.patch("/api/workspace", { name: "X" });
    expect([edit.status, edit.json().detail]).toEqual([422, CONFLICTS]);
    fs.writeFileSync(fileOf(dir), good);
    await ok(c.get("/api/state"));
  });

  /** The file is JSON, and what dp says of it names an object. */
  const wrongShape = (file: string): void => fs.writeFileSync(file, JSON.stringify({ name: "x", model: { softwareSystems: [{ id: "vault", name: "V", containers: [{ id: "keys" }] }] }, views: {} }));
  const NAMED = `dp cannot read architecture/workspace.json: Software system "vault": "name" must be text. ${RIGHT}`;

  it.each([
    ["git conflicts", conflict, CONFLICTS],
    ["a wrong shape", wrongShape, NAMED],
  ] as const)("sign-in on, %s: who is not signed in may sign in and is told nothing of the file; who sees all of it is", async (_, spoil, said) => {
    const dir = demoDir();
    const c = client(dir, { users: true });
    spoil(fileOf(dir));
    const wrong = await c.post("/api/login", { name: "viewer", password: "no" });
    const out = await Promise.all(["/api/me", "/api/health", "/api/state", "/api/hub", "/api/home"].map((url) => c.get(url)));
    expect([wrong, ...out].map((r) => r.status)).toEqual([401, 200, 422, 401, 401, 401]);
    expect(out[0]!.json()).toMatchObject({ loginRequired: true, user: null });
    expect(out[1]!.json()).toEqual({ detail: CANNOT_FILTER });
    for (const r of [wrong, ...out]) expect(r.text).not.toMatch(/vault|workspace\.json|line/);
    const viewer = await c.as("viewer");
    expect(await answer(viewer, "/api/state")).toEqual([422, said]);
    expect((await answer(viewer, "/api/health"))[1]).toBe(CANNOT_FILTER); // the route looks up nobody's role
  });

  it.each([
    ["git conflicts", conflict, CONFLICTS],
    ["a wrong shape", wrongShape, NAMED],
  ] as const)("in a hub, %s: a person with no role in the project is told nothing of the file, whether the hub has read it before or not", async (_, spoil, said) => {
    const dir = tmpDir();
    copyDemoHub(dir);
    writeTestUsers(dir);
    setRole(usersPath(dir), "viewer", "none", "payments");
    for (const before of [true, false]) {
      const c = new Client("", {}, createHubApp(dir).app);
      const on = (who: Client) => who.header("X-DP-Project", "payments");
      const [architect, viewer] = [await c.as("architect"), await c.as("viewer")];
      const good = fs.readFileSync(path.join(dir, "payments", "architecture", "workspace.json"), "utf-8");
      if (before) await ok(on(architect).get("/api/state"));
      spoil(fileOf(path.join(dir, "payments")));
      const refused = await Promise.all([c, on(c), viewer, on(viewer)].flatMap((who) => ["/api/health", "/api/state", "/api/hub", "/api/home"].map((url) => who.get(url))));
      for (const r of refused) expect(r.text).not.toMatch(/vault|architecture\/workspace\.json|git conflicts|cannot be loaded/);
      expect((await on(viewer).get("/api/state")).status).toBe(403);
      expect(await answer(on(architect), "/api/state")).toEqual([422, said]);
      fs.writeFileSync(fileOf(path.join(dir, "payments")), good);
      await ok(on(architect).get("/api/state"));
      expect((await on(viewer).get("/api/state")).status).toBe(403);
    }
  });

  it("the settings beside the model, and a draft, are named too", async () => {
    const dir = demoDir();
    const c = client(dir);
    const { id } = await ok(c.post("/api/drafts", { title: "Plan" }));
    const draft = fileOf(dir, `drafts/${id}/workspace.json`);
    fs.writeFileSync(draft, "{");
    expect((await answer(c.at(`draft:${id}`), "/api/state"))[1]).toBe(`dp cannot read architecture/drafts/${id}/workspace.json: it is not valid JSON (line 1, column 2). ${RIGHT}`);
    await ok(c.get("/api/me"));
    conflict(fileOf(dir, "designperspectives.json"));
    expect((await answer(c, "/api/state"))[1]).toMatch(/^dp cannot read architecture\/designperspectives\.json: it has git conflicts, the first at line 3 /);
  });

  it.each([
    ["a folder in its place", (file: string) => (fs.rmSync(file), fs.mkdirSync(file)), "it does not open (EISDIR)."],
    ...(process.getuid?.() === 0 ? [] : [["one that dp may not open", (file: string) => fs.chmodSync(file, 0o000), "the person dp runs as may not open it."] as const]),
  ] as const)("%s is named too", (_, spoil, said) => {
    const dir = demoDir();
    spoil(fileOf(dir));
    expect(() => client(dir)).toThrow(new Error(`dp cannot read architecture/workspace.json: ${said}`));
  });

  it("dp commit and dp serve say it before anything else", () => {
    const dir = demoDir();
    conflict(fileOf(dir));
    const dp = (...args: string[]) => spawnSync(path.resolve("node_modules", ".bin", "tsx"), ["src/cli.ts", ...args], { encoding: "utf-8", env: process.env });
    expect(dp("commit", dir)).toMatchObject({ status: 1, stderr: `Could not read the model: ${CONFLICTS}\n` });
    expect(dp("serve", dir, "--no-open", "--port", "0")).toMatchObject({ status: 1, stderr: `Cannot start: ${CONFLICTS}\n` });
  });
});

describe("where a text stops being JSON", () => {
  it.each([
    ['{\n  "a": 1,\n  "b": \n}', "it is not valid JSON (line 4, column 1)."],
    ['{\n  "a": [1,]\n}', "it is not valid JSON (line 2, column 11)."],
    ['{"the vault" 1}', "it is not valid JSON (line 1, column 14)."],
    ["", "it is not valid JSON (line 1, column 1)."],
    ['{\r\n"a": 1,\r\n=======\r\n', "it has git conflicts, the first at line 3 (a line that starts with =======)."],
    ['{"a": "<<<<<<< HEAD"', "it is not valid JSON (line 1, column 21)."],
    ['{"a": "x\u2028=======",}', "it is not valid JSON (line 1, column 19)."],
    ['\uFEFF{"a": 1,}', "it is not valid JSON (line 1, column 9)."],
  ])("%j", (text, said) => {
    expect(() => parseJson(text)).toThrow(new Error(said));
  });

  it("a byte order mark at the start is no part of it", () => {
    expect(parseJson('\uFEFF{"a": 1}')).toEqual({ a: 1 });
  });

  it("a text nested deeper than dp can follow is not valid JSON, without a line", () => {
    expect(() => parseJson("[".repeat(1_000_000))).toThrow(new Error("it is not valid JSON."));
  });
});

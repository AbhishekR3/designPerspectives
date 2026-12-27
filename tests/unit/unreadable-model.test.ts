/** A model file that dp cannot read (git conflicts, broken JSON): which file and where, in words that quote nothing of it, and the page works again once it is repaired. */

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { parseJson } from "../../src/core/jsonText.js";
import { client, Client, demoDir, ok } from "./helpers.js";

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

  it("someone who is not signed in may sign in, and is told nothing of the file", async () => {
    const dir = demoDir();
    const c = client(dir, { users: true });
    conflict(fileOf(dir));
    expect(await ok(c.get("/api/me"))).toMatchObject({ loginRequired: true, user: null });
    expect((await answer(c, "/api/state"))[0]).toBe(401);
    const health = await c.get("/api/health");
    expect(health.status).toBe(422);
    expect(health.text).not.toContain("line");
    expect(await answer(await c.as("viewer"), "/api/state")).toEqual([422, CONFLICTS]);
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
  ])("%j", (text, said) => {
    expect(() => parseJson(text)).toThrow(new Error(said));
  });
});

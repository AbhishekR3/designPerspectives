/** What BMO writes under `.dp/` never shows up for git (SEC-06, COD-08): the first run and the "not a secret" list add the ignore line themselves, with no `dp bmo set` before them. */

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { citedAnswer } from "../../src/assistant/fakeBackend.js";
import { writeNotSecret } from "../../src/assistant/notSecret.js";
import { logRun, runsDir, type RunLogEntry } from "../../src/assistant/providerBackend.js";
import { client, demoDir, ok, tmpDir } from "./helpers.js";

const git = (dir: string, ...args: string[]): string => execFileSync("git", args, { cwd: dir, encoding: "utf-8" });
/** The files git would add. */
const untracked = (dir: string): string[] =>
  git(dir, "status", "--porcelain", "--untracked-files=all")
    .split("\n")
    .filter(Boolean)
    .map((l) => l.slice(3));
const runs = (dir: string): string[] => fs.readdirSync(runsDir(path.join(dir, ".dp")));

const ENTRY: RunLogEntry = { task: "explain", promptHash: "0".repeat(40), provider: "handoff", model: null, host: null, who: null, when: "2026-12-23T10:00:00.000Z", outcome: "ok", attachments: [] };

/** The demo project in a git repository, all of it committed, with no `.gitignore` and no `.dp/`. */
let dir: string;
beforeEach(() => {
  dir = demoDir();
  for (const name of [".gitignore", ".dp"]) fs.rmSync(path.join(dir, name), { recursive: true, force: true });
  git(dir, "init", "-q");
  git(dir, "add", "-A");
  git(dir, "-c", "user.name=T", "-c", "user.email=t@example.com", "commit", "-q", "-m", "all");
  expect(untracked(dir)).toEqual([]);
});

describe("nothing of .dp/ is left for git", () => {
  it("after a run through the person's own agent, in a project with no BMO settings", async () => {
    const c = client(dir);
    const body = { task: "explain", element: "api-application", lens: "architect" };
    const pv = await ok(c.post("/api/bmo/preview", { ...body, route: "handoff" }));
    await ok(c.post("/api/bmo/handoff", { ...body, hash: pv.hash }));
    const reply = citedAnswer([{ text: "It serves the banking data.", cites: [{ kind: "model", ref: "api-application" }] }]);
    await ok(c.post("/api/bmo/handoff/result", { ...body, reply }));
    expect(runs(dir)).toEqual(["1.json"]);
    expect(fs.existsSync(path.join(dir, ".dp", "bmo.json"))).toBe(false);
    expect(untracked(dir).filter((f) => f.includes(".dp"))).toEqual([]);
    expect(fs.readFileSync(path.join(dir, ".gitignore"), "utf-8")).toBe(".dp/\n");
  });

  it('after the first entry of the "not a secret" list', () => {
    writeNotSecret(dir, []);
    expect(fs.existsSync(path.join(dir, ".dp", "bmo-not-secret.json"))).toBe(true);
    expect(untracked(dir)).toEqual([".gitignore"]);
  });

  it("a .gitignore that is there keeps its lines, and the line is added once", () => {
    fs.writeFileSync(path.join(dir, ".gitignore"), "node_modules/");
    for (let i = 0; i < 3; i++) logRun(path.join(dir, ".dp"), ENTRY);
    expect(fs.readFileSync(path.join(dir, ".gitignore"), "utf-8")).toBe("node_modules/\n.dp/\n");
    expect(runs(dir)).toHaveLength(3);
  });
});

describe("the record of a run is not lost", () => {
  it("where .gitignore cannot be written, or is a link, which is not written through", () => {
    const outside = path.join(tmpDir(), "ignore");
    fs.writeFileSync(outside, "mine\n");
    fs.symlinkSync(outside, path.join(dir, ".gitignore"));
    logRun(path.join(dir, ".dp"), ENTRY);
    expect(fs.readFileSync(outside, "utf-8")).toBe("mine\n");
    fs.rmSync(path.join(dir, ".gitignore"));
    fs.writeFileSync(path.join(dir, ".gitignore"), "mine\n", { mode: 0o444 });
    logRun(path.join(dir, ".dp"), ENTRY);
    expect(runs(dir)).toHaveLength(2);
  });

  it("outside git no .gitignore is made", () => {
    const plain = tmpDir();
    logRun(path.join(plain, ".dp"), ENTRY);
    expect(fs.existsSync(path.join(plain, ".gitignore"))).toBe(false);
    expect(runs(plain)).toEqual(["1.json"]);
  });
});

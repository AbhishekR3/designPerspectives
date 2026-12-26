/** The command line of Wave 17b (DRF-07, HUB-04): where `dp init --own-history` makes nothing and leaves nothing, the exit codes of `dp check --hub` with a code folder that cannot be used, and `dp check`, `find --code` and `scan` on a hub's project that names one. */

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { keyDir } from "../../src/core/credentials.js";
import { initProject } from "../../src/core/project.js";
import { acceptHubCode, HUB_FILE } from "../../src/server/hub.js";
import { git, initRepo, ownGitWorld, put } from "./commitFixture.js";
import { tmpDir } from "./helpers.js";

ownGitWorld();

const tsx = import.meta.resolve("tsx");
const cli = path.resolve("src", "cli.ts");
const dp = (args: string[], env: Record<string, string> = {}) => spawnSync(process.execPath, ["--import", tsx, cli, ...args], { encoding: "utf-8", env: { ...process.env, ...env }, timeout: 30_000 });
const listed = (dir: string): string[] => fs.readdirSync(dir, { recursive: true }).map(String).sort();
const real = (p: string): string => fs.realpathSync.native(p);

describe("dp init --own-history", () => {
  it("makes the model and the repository, also in folders that are not there yet", () => {
    const dir = path.join(tmpDir(), "a", "shop");
    const r = dp(["init", dir, "--own-history"]);
    expect([r.status, r.stderr]).toEqual([0, ""]);
    expect(r.stdout).toContain("It has no commit yet");
    expect(fs.readFileSync(path.join(dir, ".git", "dp-made"), "utf-8")).toMatch(/^[0-9a-f]{32}\n$/);
    expect(fs.readFileSync(path.join(dir, ".gitignore"), "utf-8")).toContain(".dp/");
    expect(git(dir, "for-each-ref")).toBe("");
  });

  it("without git on the PATH: exit code 1 and nothing is made", () => {
    const top = tmpDir();
    const r = dp(["init", path.join(top, "a", "shop"), "--own-history"], { PATH: tmpDir() });
    expect([r.status, r.stdout]).toEqual([1, ""]);
    expect(r.stderr).toMatch(/Git is not installed/);
    expect(listed(top)).toEqual([]);
  });

  it("every refusal leaves a folder with a person's files as it was, and one that was not there is not made", () => {
    const top = tmpDir();
    fs.mkdirSync(path.join(top, "outer"));
    const outer = initRepo(path.join(top, "outer"));
    put(top, "mine/notes.txt", "mine\n");
    put(top, "mine/.git", "gitdir: /nowhere\n");
    const before = listed(top);
    for (const args of [[path.join(outer, "deep", "shop")], [path.join(top, "mine")], [path.join(top, "new"), "--hub"], [path.join(top, "new"), "--demo"]]) {
      const r = dp(["init", ...args, "--own-history"]);
      expect([r.status, r.stdout], args.join(" ")).toEqual([1, ""]);
      expect(r.stderr.trim().split("\n"), args.join(" ")).toHaveLength(1);
      expect(listed(top), args.join(" ")).toEqual(before);
    }
  });
});

/** What a command on one project says when it reads the folder that the hub above names. */
const saysCode = (dir: string, repo: string): string => `Code: ${real(repo)}, as ${path.join(real(dir), HUB_FILE)} says.\n`;

/** A hub with the projects "shop" (with `codeRoot`) and "bank", each with an empty model, and a catalog. */
function hubDir(codeRoot: string): string {
  const dir = path.join(tmpDir(), "hub");
  for (const id of ["shop", "bank", "catalog"]) initProject(path.join(dir, id), { name: id });
  put(dir, "shop/src/own.ts", "export function ownOnly() {}\n");
  const projects = [
    { id: "shop", path: "shop", codeRoot },
    { id: "bank", path: "bank" },
  ];
  fs.writeFileSync(path.join(dir, HUB_FILE), JSON.stringify({ version: 1, name: "Team", catalog: "catalog", projects }));
  return dir;
}
function repoDir(): string {
  const dir = path.join(tmpDir(), "repo");
  put(dir, "src/main.ts", "export function outsideOnly() {}\n");
  put(dir, "web/package.json", '{"name": "zebra-web", "dependencies": {"stripe": "1.0.0"}}\n');
  return dir;
}

describe("dp check --hub with a code folder that cannot be used", () => {
  it("is a warning of that project: exit code 0, and 1 with --strict", () => {
    const repo = repoDir();
    const dir = hubDir(repo);
    const unconfirmed = dp(["check", "--hub", dir]);
    expect(unconfirmed.status, unconfirmed.stdout + unconfirmed.stderr).toBe(0);
    expect(unconfirmed.stdout).toContain(`! [shop] No code: Nobody has confirmed the folder ${repo}`);
    expect(unconfirmed.stdout).not.toContain("! [bank] No code");
    expect(dp(["check", "--hub", dir, "--strict"]).status).toBe(1);
    // Confirmed, there is nothing to warn about.
    acceptHubCode(dir);
    const good = dp(["check", "--hub", dir, "--strict"]);
    expect(good.status, good.stdout + good.stderr).toBe(0);
    fs.rmSync(repo, { recursive: true });
    expect(dp(["check", "--hub", dir]).status).toBe(0);
    expect(dp(["check", "--hub", dir, "--strict"]).status).toBe(1);
  }, 60_000);
});

describe("one project of a hub that names a code folder", () => {
  it("find --code and scan read that folder", () => {
    const repo = repoDir();
    const dir = hubDir(repo);
    acceptHubCode(dir);
    const shop = path.join(dir, "shop");
    const found = dp(["find", "outsideOnly", "--code", "--path", shop]);
    expect([found.status, found.stderr], found.stdout).toEqual([0, saysCode(dir, repo)]);
    expect(found.stdout).toContain("src/main.ts");
    expect(dp(["find", "ownOnly", "--code", "--path", shop]).status).toBe(1);
    const scan = dp(["scan", shop]);
    expect([scan.status, scan.stderr], scan.stdout).toEqual([0, saysCode(dir, repo)]);
    const evidence = fs.readFileSync(path.join(shop, "architecture", "import", "evidence.json"), "utf-8");
    expect(evidence).toContain("web/package.json");
    expect(evidence).not.toContain("own.ts");
  }, 60_000);

  it("check reads it: a mapped path that only it holds is not missing", () => {
    const repo = repoDir();
    const dir = hubDir(repo);
    acceptHubCode(dir);
    const file = path.join(dir, "shop", "architecture", "workspace.json");
    const ws = JSON.parse(fs.readFileSync(file, "utf-8"));
    ws.model.softwareSystems = [{ id: "web", name: "Web", description: "d", properties: { "dp.code": "src/main.ts" }, relationships: [] }];
    fs.writeFileSync(file, JSON.stringify(ws));
    const r = dp(["check", path.join(dir, "shop")]);
    expect([r.status, r.stderr], r.stdout).toEqual([0, saysCode(dir, repo)]);
    expect(r.stdout).not.toContain("src/main.ts");
  });

  it("that nobody confirmed: find --code and scan say why, read neither folder, and write no scan", () => {
    const repo = repoDir();
    const dir = hubDir(repo);
    const shop = path.join(dir, "shop");
    for (const args of [
      ["find", "outsideOnly", "--code", "--path", shop],
      ["find", "ownOnly", "--code", "--path", shop],
      ["scan", shop],
    ]) {
      const r = dp(args);
      expect(r.status, `${args.join(" ")} ${r.stdout}`).not.toBe(0);
      expect(r.stderr, args.join(" ")).toContain(`No code: Nobody has confirmed the folder ${repo} on the computer that runs dp.`);
      expect(r.stdout, args.join(" ")).not.toMatch(/main\.ts|own\.ts/);
    }
    expect(fs.existsSync(path.join(shop, "architecture", "import", "evidence.json"))).toBe(false);
  }, 60_000);
});

describe("dp serve --accept-code-folders", () => {
  it("accepts nothing when it is refused", () => {
    const dir = hubDir(repoDir());
    for (const args of [[dir], [dir, "--hub", "--read-only"]]) {
      const r = dp(["serve", ...args, "--accept-code-folders", "--no-open", "--port", "0"]);
      expect([r.status, r.stdout], `${args.join(" ")} ${r.stderr}`).toEqual([1, ""]);
    }
    expect(fs.existsSync(path.join(keyDir(), "code-folders-accepted.json"))).toBe(false);
    expect(fs.existsSync(path.join(dir, "architecture"))).toBe(false);
  }, 60_000);

  it("says which folder it does not accept, and why", () => {
    const dir = hubDir(path.join(real(tmpDir()), "gone"));
    expect(acceptHubCode(dir)).toEqual({ lines: [expect.stringMatching(/^shop: not accepted\. The folder .*gone does not exist\.$/)], refused: true });
    expect(fs.existsSync(path.join(keyDir(), "code-folders-accepted.json"))).toBe(false);
  });
});

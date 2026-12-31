/** The process that makes an export for the app (Wave 38b, SEC-07): what it gets of dp's environment, that nothing of the project is in its arguments, its private folder and the rights on it, and how long it may take. Looked at in the process itself, not only in what dp asks for. */

import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SECRET_NAME, type ChildCall, type ChildOutcome, type SpawnFn } from "../../src/core/childRun.js";
import { presetRoles, saveRoles } from "../../src/core/roles.js";
import { MAKE_MS } from "../../src/export/exportRun.js";
import { gitCommit, smallProject } from "./exportFixture.js";
import { fetched, made, ownTmp, served } from "./exportPageFixture.js";
import { tmpDir } from "./helpers.js";
import { GUEST } from "./mcpFixture.js";

/** Each start of the process: `before` and `after` it runs; `spawn`: how it is started. */
const run = vi.hoisted(() => ({
  calls: [] as ChildCall[],
  spawn: undefined as SpawnFn | undefined,
  before: null as null | ((call: ChildCall) => void),
  after: null as null | ((call: ChildCall) => void),
}));
vi.mock("../../src/core/childRun.js", async (original) => {
  const real = await original<typeof import("../../src/core/childRun.js")>();
  const runChild = async (call: ChildCall): Promise<ChildOutcome> => {
    run.calls.push(call);
    run.before?.(call);
    const out = await real.runChild(run.spawn ? { ...call, spawn: run.spawn } : call);
    run.after?.(call);
    return out;
  };
  return { ...real, runChild };
});

afterEach(() => {
  Object.assign(run, { calls: [], spawn: undefined, before: null, after: null });
  vi.unstubAllEnvs();
});

/** Start the process through a shell that writes down what it was given, and then becomes the process. */
function written(): () => { env: Record<string, string>; args: string[] } {
  const dir = tmpDir();
  const script = 'env -0 > "$0/env"; printf "%s\\0" "$@" > "$0/args"; exec "$@"';
  run.spawn = (command, args, options) => spawn("/bin/sh", ["-c", script, dir, command, ...args], options);
  const read = (name: string): string[] => fs.readFileSync(path.join(dir, name), "utf-8").split("\0").slice(0, -1);
  return () => ({ env: Object.fromEntries(read("env").map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)])), args: read("args") });
}

const mode = (file: string): string => (fs.statSync(file).mode & 0o777).toString(8);

describe("the process that makes the page", () => {
  it("gets nothing of dP's environment that looks like a secret, points git elsewhere or changes how node starts", async () => {
    const planted = {
      DP_SECRET_KEY: "planted-1",
      GITHUB_TOKEN: "planted-2",
      AWS_SECRET_ACCESS_KEY: "planted-3",
      MY_PASSWORD: "planted-4",
      SOME_CREDENTIALS: "planted-5",
      npm_config_token: "planted-6",
      GIT_WORK_TREE: "/planted-7",
      GIT_INDEX_FILE: "/planted-8",
      GIT_CONFIG_COUNT: "0",
      GIT_CONFIG_PARAMETERS: "'planted.nine=9'",
      NODE_OPTIONS: "--no-warnings",
      NODE_EXTRA_CA_CERTS: "/planted-10",
      LD_PRELOAD: "/planted-11",
      DP_CHROME: "planted-12",
      UNKNOWN: "planted-13",
      TZ: "Europe/Berlin",
      LC_ALL: "C",
    };
    for (const [name, value] of Object.entries(planted)) vi.stubEnv(name, value);
    const { dir } = await smallProject();
    const seen = written();
    await made(served(dir));
    const { env } = seen();
    // The shell adds the first four, and macOS the last.
    const own = ["PWD", "OLDPWD", "SHLVL", "_", "__CF_USER_TEXT_ENCODING"];
    const allowed = ["PATH", "HOME", "XDG_CONFIG_HOME", "TMPDIR", "LANG", "LANGUAGE", "LC_ALL", "LC_COLLATE", "LC_CTYPE", "LC_MESSAGES", "TZ"];
    const git = ["GIT_CONFIG_GLOBAL", "GIT_CONFIG_SYSTEM", "GIT_CONFIG_NOSYSTEM", "GIT_EXEC_PATH", "DEVELOPER_DIR"];
    for (const name of Object.keys(env)) {
      expect([...own, ...allowed, ...git], name).toContain(name);
      expect(name).not.toMatch(SECRET_NAME);
    }
    expect(JSON.stringify(env)).not.toContain("planted");
    // What it needs is there: where programs and dp's key folder are, and the time zone and the order of words of dp itself.
    expect(env).toMatchObject({ PATH: process.env.PATH, HOME: process.env.HOME, XDG_CONFIG_HOME: process.env.XDG_CONFIG_HOME, TZ: "Europe/Berlin", LC_ALL: "C" });
  });

  it("does not get GIT_DIR: it reads the project's own repository, and dP takes no page of another one", async () => {
    const [{ dir }, { dir: other }] = [await smallProject(), await smallProject()];
    const commit = gitCommit(dir, "One", "2026-11-05T10:00:00Z");
    gitCommit(other, "Another repository", "2026-11-07T10:00:00Z");
    const seen = written();
    await made(served(dir), { version: `ref:${commit}` });
    expect(seen().env.GIT_DIR).toBeUndefined();

    vi.stubEnv("GIT_DIR", path.join(other, ".git"));
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    // dp itself reads the version where GIT_DIR points, so the page would be of a commit that nobody asked for.
    expect((await served(dir).post("/api/export", { version: "ref:HEAD" })).status).toBe(422);
    expect(seen().env.GIT_DIR).toBeUndefined();
    expect(log.mock.calls.join()).toContain(commit);
    log.mockRestore();
  });

  it("has nothing of the request or the project in its arguments: they are node, how to load dP's own code, and one file of dP's", async () => {
    const { dir } = await smallProject();
    saveRoles(dir, [...presetRoles(), GUEST], null);
    const commit = gitCommit(dir, "One", "2026-11-05T10:00:00Z");
    const seen = written();
    await made(served(dir), { version: `ref:${commit}`, role: GUEST.id, without: ["costs"], date: "2026-12-17" });
    const { args } = seen();
    expect(args[0]).toBe(process.execPath);
    expect(args.slice(1)).toEqual(["--import", expect.stringMatching(/^file:\/\/.*tsx/), path.resolve("src", "export", "exportProcess.ts")]);
    for (const word of [dir, fs.realpathSync(dir), path.basename(dir), commit, GUEST.id, "costs", "2026-12-17"]) expect(args.join(" ")).not.toContain(word);
  });

  it("works in a folder that only this account can open, and so is the page in it, whatever dP's own files get", async () => {
    const tmp = ownTmp();
    const { dir } = await smallProject();
    const was = process.umask(0);
    const modes: string[][] = [];
    run.before = ({ cwd, env }) => modes.push([mode(cwd), mode(env.TMPDIR!)]);
    // At its end the page is there, and nothing else but the temporary folder.
    run.after = ({ cwd }) => modes.push([mode(cwd), mode(path.join(cwd, "page.html")), fs.readdirSync(cwd).sort().join()]);
    try {
      const c = served(dir);
      const { hash } = await made(c);
      expect(modes).toEqual([
        ["700", "700"],
        ["700", "600", "page.html,tmp"],
      ]);
      const [call] = run.calls;
      expect(call!.cwd).toBe(path.join(tmp.dir, tmp.left()[0]!));
      expect(call!.env.TMPDIR).toBe(path.join(call!.cwd, "tmp"));
      expect((await fetched(c, hash)).status).toBe(200);
    } finally {
      process.umask(was);
    }
  });

  it("has ten minutes, and the second try only what the first left of them", async () => {
    const { dir } = await smallProject();
    const file = path.join(dir, "architecture", "workspace.json");
    run.after = () => run.calls.length === 1 && fs.appendFileSync(file, "\n");
    await made(served(dir));
    expect(MAKE_MS).toBe(600_000);
    const [first, second] = run.calls.map((c) => c.timeoutMs);
    expect(first).toBeLessThanOrEqual(MAKE_MS);
    expect(first).toBeGreaterThan(MAKE_MS - 60_000);
    // Starting node alone takes longer than this.
    expect(second).toBeLessThan(first! - 20);
    expect(second).toBeGreaterThan(MAKE_MS - 120_000);
    expect(run.calls[0]!.ending).toBe("kill");
  });
});

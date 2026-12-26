/** What a repository itself names for git to start (Wave 17a): what is listed, what the hash holds, and the one OK on this computer. */

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { redactText } from "../../src/assistant/redact.js";
import { gitPlace, isRefused, type GitPlace, type Refused } from "../../src/core/gitPlace.js";
import { acceptPrograms, HOOK_FILES_MAX, programsOf, programsRefusal, withOk, type NamedPrograms } from "../../src/core/gitPrograms.js";
import { git, hook, ownGitWorld, put, shopRepo } from "./commitFixture.js";
import { tmpDir } from "./helpers.js";

ownGitWorld();

const placeOf = (dir: string): GitPlace => {
  const p = gitPlace(dir);
  if (isRefused(p)) expect.fail(p.reason);
  return p;
};
const mask = (text: string): string | null => {
  const r = redactText(text);
  return r.failed ? null : r.text;
};
const found = (dir: string): NamedPrograms | Refused | null => programsOf(placeOf(dir), mask);
const programs = (dir: string): NamedPrograms => {
  const p = found(dir);
  if (p === null || isRefused(p)) expect.fail("no programs");
  return p;
};
const names = (dir: string): string[] => programs(dir).list.map((p) => `${p.kind} ${p.name}`);

describe("what a repository names", () => {
  it("nothing: a plain one, sample hooks, a hook that is not executable, and harmless settings", () => {
    const dir = shopRepo();
    expect(found(dir)).toBeNull();
    hook(dir, "pre-commit.sample", "exit 1");
    put(dir, ".git/hooks/pre-push", "#!/bin/sh\n", 0o644);
    git(dir, "remote", "add", "origin", "https://example.com/shop.git");
    for (const [key, value] of [
      ["branch.main.remote", "origin"],
      ["user.email", "ann@example.com"],
      ["core.autocrlf", "input"],
      ["color.status.added", "green"],
      ["pull.rebase", "true"],
      ["core.protectHFS", "true"],
      ["gc.auto", "0"],
    ] as const) {
      git(dir, "config", key, value);
    }
    expect(found(dir)).toBeNull();
  });

  it("each hook, and each setting that is not known to be harmless", () => {
    const dir = shopRepo();
    hook(dir, "pre-commit", "exit 0");
    hook(dir, "post-commit", "exit 0");
    const settings: [string, string][] = [
      ["core.fsmonitor", "run.sh"],
      ["core.protectNTFS", "false"],
      ["filter.lfs.clean", "git-lfs clean -- %f"],
      ["gpg.program", "run.sh"],
      ["alias.commit", "!run.sh"],
      ["commit.gpgsign", "true"],
      ["some.newthing", "1"],
    ];
    for (const [key, value] of settings) git(dir, "config", key, value);
    expect(names(dir).sort()).toEqual(["hook post-commit", "hook pre-commit", ...settings.map(([key]) => `setting ${key.toLowerCase()}`)].sort());
    expect(programs(dir).list.find((p) => p.name === "gpg.program")).toEqual({ kind: "setting", name: "gpg.program", from: ".git/config", value: "run.sh" });
    expect(programs(dir).list.find((p) => p.name === "pre-commit")).toEqual({ kind: "hook", name: "pre-commit", from: ".git/hooks/pre-commit" });
  });

  it("a hooks folder that the repository's settings name, in the work tree or outside it", () => {
    const dir = shopRepo();
    hook(dir, "pre-commit", "exit 0"); // git does not look there any more
    put(dir, ".husky/commit-msg", "#!/bin/sh\n", 0o755);
    git(dir, "config", "core.hooksPath", ".husky");
    expect(programs(dir).list).toEqual([
      { kind: "hook", name: "commit-msg", from: ".husky/commit-msg" },
      { kind: "setting", name: "core.hookspath", from: ".git/config", value: ".husky" },
    ]);
    const outside = tmpDir();
    put(outside, "pre-commit", "#!/bin/sh\n", 0o755);
    git(dir, "config", "core.hooksPath", outside);
    expect(programs(dir).list[0]).toEqual({ kind: "hook", name: "pre-commit", from: "pre-commit, a file outside the repository" });
  });

  it("not the person's own: their global settings, and a hooks folder of theirs", () => {
    const dir = shopRepo();
    const own = tmpDir();
    put(own, "hooks/pre-commit", "#!/bin/sh\n", 0o755);
    vi.stubEnv("GIT_CONFIG_GLOBAL", put(own, "gitconfig", `[core]\n\thooksPath = ${own}/hooks\n[gpg]\n\tprogram = mine\n[filter "lfs"]\n\tclean = git-lfs clean -- %f\n`));
    expect(found(dir)).toBeNull();
    // ... unless that folder is one of this repository.
    put(dir, "hooks/pre-commit", "#!/bin/sh\n", 0o755);
    vi.stubEnv("GIT_CONFIG_GLOBAL", put(own, "gitconfig2", "[core]\n\thooksPath = hooks\n"));
    expect(names(dir)).toEqual(["hook pre-commit"]);
  });

  it("no value that can hold a sign-in, none of a file outside the repository, and no secret in the others", () => {
    const dir = shopRepo();
    const outside = put(tmpDir(), "extra", "[gpg]\n\tprogram = from-outside\n");
    for (const [key, value] of [
      ["http.https://example.com/.extraheader", "AUTHORIZATION: basic c2VjcmV0"],
      ["credential.helper", "!echo password=hunter2hunter2"],
      ["url.https://token@example.com/.insteadOf", "https://example.com/"],
      ["core.sshCommand", "API_KEY=sk-ant-api03-abcdefghijklmnopqrstuvwxyz ssh"],
      ["core.editor", "x".repeat(500)],
      ["include.path", outside],
    ] as const) {
      git(dir, "config", key, value);
    }
    const { list } = programs(dir);
    const values = Object.fromEntries(list.map((p) => [p.name, p.value]));
    expect(values["http.https://example.com/.extraheader"]).toBeUndefined();
    expect(values["credential.helper"]).toBeUndefined();
    expect(values["core.sshcommand"]).not.toContain("abcdefghijklmnop");
    expect(values["core.editor"]).toHaveLength(200);
    const included = list.find((p) => p.name === "gpg.program");
    expect(included).toEqual({ kind: "setting", name: "gpg.program", from: "extra, a file outside the repository" });
    expect(JSON.stringify(list)).not.toMatch(/c2VjcmV0|hunter2|from-outside/);
  });

  it("too much to show whole is refused", () => {
    const dir = shopRepo();
    for (let i = 0; i <= HOOK_FILES_MAX; i++) put(dir, `.git/hooks/h${i}`, "x");
    expect(found(dir)).toMatchObject({ code: "outside", reason: expect.stringContaining(`more than ${HOOK_FILES_MAX} files`) });
  });
});

describe("the OK", () => {
  const accepted = (dir: string): boolean => withOk(placeOf(dir), programs(dir), false).accepted;

  it("holds for exactly what was shown: a hook, a file it calls, a mode or a value that changes asks again", () => {
    const dir = shopRepo();
    hook(dir, "pre-commit", ". .git/hooks/lib/common.sh");
    put(dir, ".git/hooks/lib/common.sh", "exit 0\n");
    git(dir, "config", "gpg.program", "one");
    const changes: [string, () => void][] = [
      ["the hook", () => hook(dir, "pre-commit", "exit 1")],
      ["a helper", () => put(dir, ".git/hooks/lib/common.sh", "exit 1\n")],
      ["a mode", () => fs.chmodSync(path.join(dir, ".git/hooks/lib/common.sh"), 0o755)],
      ["a new hook", () => hook(dir, "post-commit", "exit 0")],
      ["a value past what is shown", () => git(dir, "config", "gpg.program", `one${" ".repeat(300)}two`)],
    ];
    for (const [what, change] of changes) {
      acceptPrograms(placeOf(dir), programs(dir).hash, false);
      expect(accepted(dir), what).toBe(true);
      change();
      expect(accepted(dir), what).toBe(false);
    }
  });

  it("is of this repository only, and shared by its work trees", () => {
    const [dir, other] = [shopRepo(), shopRepo()];
    for (const d of [dir, other]) hook(d, "pre-commit", "exit 0");
    expect(programs(other).hash).not.toBe(programs(dir).hash);
    acceptPrograms(placeOf(dir), programs(dir).hash, false);
    expect(accepted(other)).toBe(false);
    const tree = path.join(tmpDir(), "tree");
    git(dir, "worktree", "add", "-q", "-b", "side", tree);
    expect(accepted(tree)).toBe(true);
  });

  it("counts for a request from this computer, and for others only when that was said", () => {
    const dir = shopRepo();
    hook(dir, "pre-commit", "exit 0");
    const [place, named] = [placeOf(dir), programs(dir)];
    const now = () => withOk(place, named, false);
    expect(programsRefusal(now(), true)?.code).toBe("programs");
    acceptPrograms(place, named.hash, false);
    expect(programsRefusal(now(), true)).toBeNull();
    expect(programsRefusal(now(), false)).toMatchObject({ code: "programs", reason: expect.stringContaining("only for commits made on the computer that runs dp") });
    acceptPrograms(place, named.hash, true);
    expect(now()).toMatchObject({ accepted: true, elsewhere: true });
    expect(programsRefusal(now(), false)).toBeNull();
    expect(programsRefusal(null, false)).toBeNull();
  });

  it("is kept outside the project, for this account alone; a record that others can write accepts nothing", () => {
    const dir = shopRepo();
    hook(dir, "pre-commit", "exit 0");
    acceptPrograms(placeOf(dir), programs(dir).hash, false);
    const [file] = fs.readdirSync(process.env.XDG_CONFIG_HOME!, { recursive: true, encoding: "utf-8" }).filter((f) => f.endsWith("git-programs-accepted.json"));
    const at = path.join(process.env.XDG_CONFIG_HOME!, file!);
    expect(fs.statSync(at).mode & 0o777).toBe(0o600);
    expect(Object.keys(JSON.parse(fs.readFileSync(at, "utf-8")).accepted)).toEqual([path.join(fs.realpathSync(dir), ".git")]);
    fs.chmodSync(at, 0o666);
    expect(accepted(dir)).toBe(false);
    expect(() => acceptPrograms(placeOf(dir), programs(dir).hash, false)).toThrow(/other accounts/);
  });
});

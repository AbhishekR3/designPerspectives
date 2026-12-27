/** What a repository itself names for git to start (Wave 17a): what is listed, what the hash holds, and the one OK on this computer. */

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { redactText } from "../../src/assistant/redact.js";
import { gitPlace, isRefused, type GitPlace, type Refused } from "../../src/core/gitPlace.js";
import { acceptPrograms, HOOK_FILES_MAX, mayStart, programsOf, programsRefusal, withOk, type NamedPrograms } from "../../src/core/gitPrograms.js";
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
      ["gc.refs/remotes/*.reflogExpire", "never"],
      ["status.showUntrackedFiles", "all"],
      ["core.sparseCheckout", "true"],
      ["index.sparse", "true"],
      // What an editor and other programs note in passing, one for each new branch: asking again for those would stop every commit.
      ["branch.feature/pay.vscode-merge-base", "origin/main"],
      ["branch.autoSetupMerge", "always"],
      ["remote.origin.gh-resolved", "base"],
      ["gui.geometry", "887x427+52+52 171 192"],
      ["lfs.https://example.com/shop.git/info/lfs.locksverify", "true"],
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
      // In sections of which most names are harmless: these start a program.
      ["gc.recentObjectsHook", "run.sh"],
      ["status.submoduleSummary", "true"],
      ["pull.twohead", "mine"],
      ["guitool.make.cmd", "run.sh"],
    ];
    for (const [key, value] of settings) git(dir, "config", key, value);
    expect(names(dir).sort()).toEqual(["hook post-commit", "hook pre-commit", ...settings.map(([key]) => `setting ${key.toLowerCase()}`)].sort());
    expect(programs(dir).list.find((p) => p.name === "gpg.program")).toEqual({ kind: "setting", name: "gpg.program", from: ".git/config", value: "run.sh" });
    expect(programs(dir).list.find((p) => p.name === "pre-commit")).toEqual({ kind: "hook", name: "pre-commit", from: ".git/hooks/pre-commit" });
  });

  it("which of them git may start for a commit: every hook, and every setting that is not known to start nothing then", () => {
    const starts = (name: string): boolean => mayStart({ kind: "setting", name, from: ".git/config" });
    expect(mayStart({ kind: "hook", name: "pre-commit", from: ".git/hooks/pre-commit" })).toBe(true);
    for (const name of ["filter.style.clean", "filter.x.process", "gpg.program", "gpg.ssh.defaultkeycommand", "hook.lint.command", "core.hookspath", "diff.x.textconv", "some.newthing"])
      expect(starts(name), name).toBe(true);
    for (const name of [
      "commit.gpgsign",
      "user.signingkey",
      "http.….extraheader",
      "url.….insteadof",
      "credential.helper",
      "remote.origin.pushurl",
      "push.default",
      "include.path",
      "core.fsmonitor",
      "core.editor",
      "alias.commit",
    ])
      expect(starts(name), name).toBe(false);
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

  it("the repository's own hooks beside a hooks folder of the person's: those often start them", () => {
    const dir = shopRepo();
    const own = tmpDir();
    put(own, "hooks/pre-commit", '#!/bin/sh\nexec "$(git rev-parse --git-common-dir)/hooks/pre-commit"\n', 0o755);
    vi.stubEnv("GIT_CONFIG_GLOBAL", put(own, "gitconfig", `[core]\n\thooksPath = ${own}/hooks\n`));
    expect(found(dir)).toBeNull();
    hook(dir, "pre-commit", "exit 0");
    const { hash, list } = programs(dir);
    expect(list).toEqual([{ kind: "hook", name: "pre-commit", from: ".git/hooks/pre-commit" }]);
    put(own, "hooks/post-commit", "#!/bin/sh\n", 0o755);
    expect(programs(dir).hash, "the person's own are theirs to change").toBe(hash);
    hook(dir, "pre-commit", "exit 1");
    expect(programs(dir).hash).not.toBe(hash);
    // Both folders when the one the person's settings name is one of this repository.
    put(dir, ".githooks/commit-msg", "#!/bin/sh\n", 0o755);
    vi.stubEnv("GIT_CONFIG_GLOBAL", put(own, "gitconfig2", "[core]\n\thooksPath = .githooks\n"));
    expect(programs(dir).list.map((p) => p.from)).toEqual([".githooks/commit-msg", ".git/hooks/pre-commit"]);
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
    expect(values).toMatchObject({ "http.….extraheader": undefined, "url.….insteadof": undefined, "credential.helper": undefined });
    expect(values["core.sshcommand"]).not.toContain("abcdefghijklmnop");
    expect(values["core.editor"]).toBe(`${"x".repeat(200)}… (300 more characters)`);
    const included = list.find((p) => p.name === "gpg.program");
    expect(included).toEqual({ kind: "setting", name: "gpg.program", from: "extra, a file outside the repository" });
    expect(JSON.stringify(list)).not.toMatch(/c2VjcmV0|hunter2|from-outside|token/);
  });

  it("no sign-in in the name of a setting: what stands for an address is left out, and secrets are taken out of the rest", () => {
    const dir = shopRepo();
    const at = "https://ann:s3cr3t-w0rd@example.com/";
    const key = "sk-ant-api03-abcdefghijklmnopqrstuvwxyz";
    for (const [name, value] of [
      [`url.${at}.insteadOf`, "https://example.com/"],
      [`http.${at}.sslVerify`, "false"],
      [`credential.${at}.helper`, "run.sh"],
      [`remote.${at}.uploadpack`, "run.sh"],
      ["remote.origin.pushurl", at],
      [`includeIf.gitdir:${at}.path`, "/nowhere"],
      [`thing.${at}.other`, "1"],
      [`filter.${key}.clean`, "run.sh"],
      ["sendemail.smtpPass", "s3cr3t-w0rd"],
      [`filter.${"n".repeat(300)}.clean`, "run.sh"],
    ] as const) {
      git(dir, "config", name, value);
    }
    const { list } = programs(dir);
    expect(list.map((p) => p.name)).toEqual(
      expect.arrayContaining(["url.….insteadof", "http.….sslverify", "credential.….helper", "remote.….uploadpack", "remote.….pushurl", "includeif.….path", "thing.….other", "sendemail.smtppass"]),
    );
    expect(list.map((p) => p.name)).toContain(`filter.${"n".repeat(193)}… (113 more characters)`);
    expect(JSON.stringify(list)).not.toMatch(/s3cr3t|example\.com|abcdefghijklm/);
    // Nothing can be said of a name that could not be looked through.
    const unread = programsOf(placeOf(dir), () => null);
    expect(unread && !isRefused(unread) && unread.list.every((p) => p.value === undefined && /^[a-z]+\.…$/.test(p.name))).toBe(true);
  });

  it("spaces cannot push the rest of a value out of sight, and what is cut off is counted", () => {
    const dir = shopRepo();
    git(dir, "config", "gpg.program", `gpg${" ".repeat(300)}; run.sh`);
    git(dir, "config", "core.editor", "x".repeat(201));
    const values = Object.fromEntries(programs(dir).list.map((p) => [p.name, p.value]));
    expect(values).toEqual({ "gpg.program": "gpg ; run.sh", "core.editor": `${"x".repeat(200)}… (1 more character)` });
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
    expect(programsRefusal(now(), false)).toMatchObject({ code: "programs", reason: expect.stringContaining("only for commits and pushes made on the computer that runs dp") });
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

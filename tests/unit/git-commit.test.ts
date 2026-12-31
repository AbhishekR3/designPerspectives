/** Committing architecture/ (Wave 17a) in real repositories: what goes in and what does not, a commit that is refused, and what looking never starts. */

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { redactText } from "../../src/assistant/redact.js";
import { commitsOnApply, setCommitsOnApply } from "../../src/core/commitSetting.js";
import { commitModel, commitOutlook, commitOverview, commitState } from "../../src/core/gitCommit.js";
import { gitPlace, isRefused } from "../../src/core/gitPlace.js";
import { acceptPrograms, programsOf } from "../../src/core/gitPrograms.js";
import { GIT_JOBS_MAX, GitBusy, gitJob, gitWriteEnv, runGitWrite } from "../../src/core/gitWriteRun.js";
import { initProject, Project } from "../../src/core/project.js";
import { createElement } from "../../src/core/modelEdits.js";
import { askFor, commit, done, filesIn, git, head, hook, initRepo, message, ownGitWorld, put, refused, shopRepo, WHO } from "./commitFixture.js";
import { tmpDir } from "./helpers.js";

ownGitWorld();

const status = (dir: string): string[] => git(dir, "status", "--porcelain", "-uall").split("\n").filter(Boolean);
/** Give the OK for what the repository names now. */
function accept(dir: string, elsewhere = false): void {
  const place = gitPlace(dir);
  if (isRefused(place)) expect.fail(place.reason);
  const named = programsOf(place, (t) => t);
  if (!named || isRefused(named)) expect.fail("no programs");
  acceptPrograms(place, named.hash, elsewhere);
}
const system = (dir: string, name: string): void => void new Project(dir).edit((ws) => createElement(ws, { kind: "softwareSystem", name }));

describe("what goes into a commit", () => {
  it("new, changed and removed files of architecture/, and nothing else: a staged file stays staged", async () => {
    const dir = shopRepo();
    put(dir, "architecture/old name.txt", "old\n");
    git(dir, "add", "-A");
    git(dir, "commit", "-q", "-m", "second");
    const before = head(dir);
    system(dir, "Payments");
    put(dir, "architecture/comments/*.json", "{}\n");
    put(dir, "architecture/:(top)x", "odd\n");
    fs.rmSync(path.join(dir, "architecture/old name.txt"));
    put(dir, "README.md", "staged\n");
    git(dir, "add", "README.md");
    put(dir, "README.md", "staged, and then changed\n");
    put(dir, "new.txt", "not for git yet\n");

    const state = commitState(askFor(dir));
    expect(state).toMatchObject({ can: true, refused: null, branch: "main", repository: { name: "shop", own: true }, summary: { added: 1 }, programs: null, onApply: false, author: WHO });
    expect(state.files).toEqual({
      total: 4,
      list: [
        { path: ":(top)x", change: "added" },
        { path: "comments/*.json", change: "added" },
        { path: "old name.txt", change: "removed" },
        { path: "workspace.json", change: "changed" },
      ],
    });
    const c = done(await commit(dir, { text: { title: "Add payments", why: "" } }));
    expect(c).toEqual({ sha: head(dir), subject: "arch(shop): Add payments", branch: "main", files: 4, beside: [], besideTotal: 0 });
    expect(git(dir, "rev-parse", "HEAD^").trim()).toBe(before);
    expect(filesIn(dir)).toEqual(["architecture/:(top)x", "architecture/comments/*.json", "architecture/old name.txt", "architecture/workspace.json"]);
    expect(status(dir)).toEqual(["MM README.md", "?? new.txt"]);
    expect(git(dir, "show", ":README.md")).toBe("staged\n");
    expect(message(dir)).toBe(`arch(shop): Add payments\n\n${state.rest}`);
    const after = commitState(askFor(dir));
    expect(after.refused?.code).toBe("nothing");
    expect(after).not.toHaveProperty("of");
    expect(refused(await commit(dir)).code).toBe("nothing");
  });

  it("the first commit of a repository", async () => {
    const dir = path.join(tmpDir(), "shop");
    initProject(dir, { name: "Shop" });
    initRepo(dir);
    put(dir, "other.txt", "x\n");
    git(dir, "add", "other.txt");
    const c = done(await commit(dir));
    expect(git(dir, "rev-list", "--count", "HEAD").trim()).toBe("1");
    expect(filesIn(dir)).toEqual(["architecture/designperspectives.json", "architecture/workspace.json"]);
    expect(c.besideTotal).toBe(0);
    expect(status(dir)).toEqual(["A  other.txt"]);
  });

  it("a project in a folder of the repository, and two projects of one hub: each commits its own", async () => {
    const hub = initRepo(tmpDir());
    const [a, b] = ["shop", "bank"].map((id) => path.join(hub, id)) as [string, string]; // two IDs, two folders
    for (const d of [a, b]) initProject(d);
    git(hub, "add", "-A");
    git(hub, "commit", "-q", "-m", "first");
    for (const d of [a, b]) system(d, "Payments");
    expect(commitState(askFor(a))).toMatchObject({ repository: { own: false }, files: { total: 1 } });
    done(await commit(a));
    expect(filesIn(hub)).toEqual(["shop/architecture/workspace.json"]);
    expect(status(hub)).toEqual([" M bank/architecture/workspace.json"]);
    // At the same time in one repository: one of them waits its turn by being asked again.
    system(a, "Stock");
    const [first, second] = await Promise.all([commit(a), commit(b)]);
    expect(refused(second)).toMatchObject({ code: "busy", reason: expect.stringContaining("already running git") });
    done(first);
    done(await commit(b));
    expect(filesIn(hub)).toEqual(["bank/architecture/workspace.json"]);
    expect(status(hub)).toEqual([]);
  });

  it("not what dP keeps to itself, is just writing, or git ignores; and not a repository inside", () => {
    const dir = shopRepo();
    put(dir, ".gitignore", "*.log\n");
    for (const f of [
      ".dp/x.json",
      ".workspace.json.123.0123456789ab.tmp",
      "attachments/tmp-0123456789abcdef.part",
      "drafts/.plan.0123456789ab.gone/draft.json",
      "drafts/.plan.0123456789ab.new/workspace.json",
      "run.log",
      "note.txt",
    ])
      put(dir, `architecture/${f}`, "x\n");
    fs.mkdirSync(path.join(dir, "architecture", "inner"));
    initRepo(path.join(dir, "architecture", "inner"));
    put(dir, "architecture/inner/a.txt", "x\n");
    expect(commitState(askFor(dir)).files?.list).toEqual([{ path: "note.txt", change: "added" }]);
  });

  it("a link as a link; a folder that became one is for git", async () => {
    const dir = shopRepo();
    fs.symlinkSync("/etc/hosts", path.join(dir, "architecture", "link"));
    done(await commit(dir));
    expect(git(dir, "ls-tree", "HEAD", "architecture/link")).toMatch(/^120000 /);
    expect(git(dir, "show", "HEAD:architecture/link")).toBe("/etc/hosts");
    put(dir, "architecture/comments/a.json", "{}\n");
    done(await commit(dir));
    const elsewhere = tmpDir();
    put(elsewhere, "a.json", "not mine\n");
    fs.rmSync(path.join(dir, "architecture/comments"), { recursive: true });
    fs.symlinkSync(elsewhere, path.join(dir, "architecture/comments"));
    expect(refused(await commit(dir))).toMatchObject({ code: "outside", reason: expect.stringContaining("comments/") });
  });

  it("a folder that became a file, and a file that became a folder", async () => {
    const dir = shopRepo();
    for (const f of ["one/a.txt", "one/b/c.txt", "two"]) put(dir, `architecture/${f}`, "x\n");
    done(await commit(dir));
    for (const f of ["one", "two"]) fs.rmSync(path.join(dir, "architecture", f), { recursive: true });
    put(dir, "architecture/one", "y\n");
    put(dir, "architecture/two/a.txt", "y\n");
    expect(commitState(askFor(dir)).files?.list).toEqual([
      { path: "one", change: "added" },
      { path: "one/a.txt", change: "removed" },
      { path: "one/b/c.txt", change: "removed" },
      { path: "two", change: "removed" },
      { path: "two/a.txt", change: "added" },
    ]);
    // Git takes the old entries out when it is told of the new ones: a refused commit brings them back.
    const index = path.join(dir, ".git/index");
    const before = fs.readFileSync(index);
    const pre = hook(dir, "pre-commit", "exit 1");
    accept(dir);
    expect(refused(await commit(dir)).code).toBe("hook");
    expect(fs.readFileSync(index).equals(before)).toBe(true);
    // The same when the hook changed the index itself, so that its bytes are not dp's to put back.
    const rows = git(dir, "ls-files", "--stage", "architecture");
    hook(dir, "pre-commit", "unset GIT_INDEX_FILE; echo x > late.txt; rm -f .git/index.lock; git add late.txt; exit 1");
    accept(dir);
    expect(refused(await commit(dir)).code).toBe("hook");
    expect(git(dir, "ls-files", "--stage", "architecture")).toBe(rows);
    expect(git(dir, "ls-files", "late.txt").trim()).toBe("late.txt");
    fs.rmSync(pre);
    expect(done(await commit(dir))).toMatchObject({ files: 5, besideTotal: 0 });
    expect(status(dir)).toEqual(["A  late.txt"]);
    // A folder with nothing for git in it: git would not take the path.
    fs.rmSync(path.join(dir, "architecture/one"));
    fs.mkdirSync(path.join(dir, "architecture/one"));
    expect(commitState(askFor(dir)).refused).toMatchObject({ code: "outside", reason: expect.stringContaining("one in architecture/ is a folder now") });
  });

  it("line ends alone are no change, and a file that git keeps in another form is counted only when it is new", async () => {
    const dir = shopRepo();
    put(dir, ".gitattributes", "architecture/big/* filter=lfs\n");
    git(dir, "config", "filter.lfs.clean", "tr a-z A-Z");
    accept(dir);
    const file = path.join(dir, "architecture/workspace.json");
    fs.writeFileSync(file, fs.readFileSync(file, "utf-8").replace(/\n/g, "\r\n"));
    put(dir, "architecture/big/a.bin", "content\n");
    expect(commitState(askFor(dir)).files?.list).toEqual([{ path: "big/a.bin", change: "added" }]);
    expect(done(await commit(dir)).besideTotal).toBe(0);
    expect(git(dir, "show", "HEAD:architecture/big/a.bin")).toBe("CONTENT\n");
    put(dir, "architecture/big/a.bin", "changed\n");
    expect(commitState(askFor(dir)).refused).toMatchObject({ code: "nothing", reason: expect.stringContaining("1 file may have changed and is left out. dP cannot tell whether it changed") });
  });

  it("what a sparse checkout left out is not removed", async () => {
    const dir = shopRepo();
    put(dir, "architecture/comments/a.json", "{}\n");
    done(await commit(dir));
    git(dir, "update-index", "--skip-worktree", "architecture/comments/a.json");
    fs.rmSync(path.join(dir, "architecture/comments"), { recursive: true });
    expect(commitState(askFor(dir)).refused?.code).toBe("nothing");
  });

  it("a repository with SHA-256", async () => {
    const dir = path.join(tmpDir(), "shop");
    initProject(dir);
    git(dir, "init", "-q", "-b", "main", "--template=", "--object-format=sha256");
    git(dir, "add", "-A");
    git(dir, "commit", "-q", "-m", "first");
    expect(commitState(askFor(dir)).refused?.code).toBe("nothing");
    system(dir, "Payments");
    expect(done(await commit(dir))).toMatchObject({ files: 1, besideTotal: 0 });
  });
});

describe("why there is no commit", () => {
  const reasons: [string, string, (dir: string) => void][] = [
    ["a merge that goes on", "in-progress", (d) => put(d, ".git/MERGE_HEAD", head(d))],
    ["a rebase", "in-progress", (d) => put(d, ".git/rebase-merge/head-name", "x")],
    ["a bisect", "in-progress", (d) => put(d, ".git/BISECT_LOG", "x")],
    ["no branch", "detached", (d) => git(d, "checkout", "-q", "--detach")],
    ["another git command", "locked", (d) => put(d, ".git/index.lock", "")],
    ["a model folder that git ignores", "ignored", (d) => (put(d, ".gitignore", "architecture/\n"), git(d, "rm", "-rq", "--cached", "architecture"), git(d, "commit", "-qam", "x"))],
    ["a model that cannot be read", "failed", (d) => put(d, "architecture/workspace.json", "{ half")],
  ];
  it.each(reasons)("%s", async (_what, code, prepare) => {
    const dir = shopRepo();
    const ask = askFor(dir);
    put(dir, "architecture/note.txt", "x\n");
    prepare(dir);
    const before = head(dir);
    expect(commitState(ask).refused?.code).toBe(code);
    expect(refused(await commitModel(ask, { text: { title: "x", why: "" } })).code).toBe(code);
    expect(head(dir)).toBe(before);
  });

  it("nobody to name: git would make somebody up", async () => {
    const dir = shopRepo();
    put(dir, "architecture/note.txt", "x\n");
    vi.stubEnv("GIT_AUTHOR_EMAIL", "");
    expect(commitState(askFor(dir))).toMatchObject({ refused: { code: "identity" }, author: undefined });
    expect(commitOutlook(askFor(dir))).toMatchObject({ branch: "main", refused: expect.stringContaining("git config") });
    git(dir, "config", "user.name", "Config");
    git(dir, "config", "user.email", "config@example.com");
    expect(commitState(askFor(dir))).toMatchObject({ refused: null, author: { name: WHO.name, email: "config@example.com" } });
    done(await commit(dir));
    expect(git(dir, "log", "-1", "--format=%ae %ce").trim()).toBe(`config@example.com ${WHO.email}`);
  });

  it("something else than what was shown: another file, another content, another commit, another branch", async () => {
    const changes: ((dir: string) => void)[] = [
      (d) => put(d, "architecture/more.txt", "x\n"),
      (d) => put(d, "architecture/note.txt", "y\n"),
      (d) => git(d, "commit", "-q", "--allow-empty", "-m", "x"),
      (d) => git(d, "checkout", "-q", "-b", "side"),
    ];
    for (const change of changes) {
      const dir = shopRepo();
      put(dir, "architecture/note.txt", "x\n");
      const ask = askFor(dir);
      const { of } = commitState(ask);
      change(dir);
      expect(refused(await commitModel(ask, { text: { title: "x", why: "" }, of })).code).toBe("changed");
    }
  });

  it("the overview for someone who may only read says where, and how much", () => {
    const dir = shopRepo();
    expect(commitOverview(dir)).toEqual({ branch: "main", repository: { name: "shop", own: true }, summary: null });
    system(dir, "Payments");
    expect(commitOverview(dir).summary).toMatchObject({ added: 1, removed: 0 });
    expect(commitOverview(tmpDir())).toEqual({ branch: null, repository: null, summary: null });
  });
});

describe("a commit that a hook refuses", () => {
  it("leaves the index byte for byte as it was, and says what the hook printed without paths and secrets", async () => {
    const dir = shopRepo();
    vi.stubEnv("HOME", path.dirname(dir));
    hook(dir, "pre-commit", `echo "old line"; for i in $(seq 1 30); do echo "line $i"; done\necho "$PWD/architecture and $HOME/x: password=hunter2hunter2" >&2\nexit 1`);
    accept(dir);
    put(dir, "README.md", "staged\n");
    git(dir, "add", "README.md");
    put(dir, "architecture/new.txt", "x\n");
    system(dir, "Payments");
    const index = path.join(dir, ".git", "index");
    const [rows, before] = [status(dir), head(dir)];
    const bytes = fs.readFileSync(index); // after git status, which writes it
    const mask = (t: string): string => redactText(t).text;
    const a = refused(await commit(dir, {}, { mask }));
    expect(a.code).toBe("hook");
    expect(fs.readFileSync(index).equals(bytes)).toBe(true);
    expect(fs.existsSync(`${index}.lock`)).toBe(false);
    expect(head(dir)).toBe(before);
    expect(status(dir)).toEqual(rows);
    const lines = a.output!.split("\n");
    expect(lines).toHaveLength(20);
    expect(lines).not.toContain("old line");
    expect(lines.at(-1)).toMatch(/^\.\/architecture and ~\/x: password=/);
    expect(a.output).not.toMatch(/hunter2/);
    expect(a.output).not.toContain(path.dirname(fs.realpathSync(dir)));
    // Nothing is shown that could not be looked through for secrets.
    expect(refused(await commit(dir, {}, { mask: () => null })).output).toBeUndefined();
  });

  it("before the first commit there is no index, and none is left", async () => {
    const dir = path.join(tmpDir(), "shop");
    initProject(dir);
    initRepo(dir);
    hook(dir, "pre-commit", "exit 1");
    accept(dir);
    expect(refused(await commit(dir)).code).toBe("hook");
    expect(fs.readdirSync(path.join(dir, ".git")).filter((f) => f.startsWith("index"))).toEqual([]);
  });

  it("takes out only its own entries when somebody staged something meanwhile", async () => {
    const dir = shopRepo();
    hook(dir, "pre-commit", "unset GIT_INDEX_FILE; echo x > late.txt; rm -f .git/index.lock; git add late.txt; exit 1");
    accept(dir);
    put(dir, "architecture/new.txt", "x\n");
    expect(refused(await commit(dir)).code).toBe("hook");
    expect(status(dir).sort()).toEqual(["?? architecture/new.txt", "A  late.txt"]);
  });

  it("what a hook added is in the commit, and is said", async () => {
    const dir = shopRepo();
    hook(dir, "pre-commit", "echo y >> architecture/note.txt; echo x > made.txt; git add -A");
    accept(dir);
    put(dir, "architecture/note.txt", "x\n");
    expect(done(await commit(dir))).toMatchObject({ files: 2, beside: ["architecture/note.txt", "made.txt"], besideTotal: 2 });
  });

  it("a hook after the commit that fails changes nothing: the commit is there", async () => {
    const dir = shopRepo();
    hook(dir, "post-commit", "git commit -q --allow-empty --no-verify -m again; exit 1");
    put(dir, ".git/hooks/post-commit", `#!/bin/sh\n[ -e .git/once ] && exit 0\ntouch .git/once\ngit commit -q --allow-empty -m again\nexit 1\n`, 0o755);
    accept(dir);
    put(dir, "architecture/note.txt", "x\n");
    const c = done(await commit(dir));
    expect(c.subject).toBe("arch(shop): A change");
    expect(git(dir, "log", "--format=%s").trim().split("\n")).toEqual(["again", "arch(shop): A change", "first"]);
  });
});

describe("the programs a repository names", () => {
  /** A repository in which nearly everything git can start leaves its name in a file. */
  function hostile(): { dir: string; ran: () => string[] } {
    const dir = shopRepo();
    const base = tmpDir();
    const marker = path.join(tmpDir(), "ran");
    const run = put(base, "run.sh", `#!/bin/sh\necho "$1" >> '${marker}'\n[ "$1" = clean ] && cat\nexit 0\n`, 0o755);
    put(dir, ".gitattributes", "*.txt filter=evil diff=evil\n");
    put(base, "pre-commit", `#!/bin/sh\n'${run}' hook\n`, 0o755);
    put(
      base,
      "included",
      `[core]\n\tfsmonitor = '${run}' fsmonitor\n\thooksPath = ${base}\n\tpager = '${run}' pager\n[filter "evil"]\n\tclean = '${run}' clean\n[diff "evil"]\n\ttextconv = '${run}' textconv\n[alias]\n\tcommit = !'${run}' alias\n\tadd = !'${run}' alias\n[gpg]\n\tprogram = ${run}\n[log]\n\tshowSignature = true\n`,
    );
    git(dir, "config", "include.path", path.join(base, "included"));
    system(dir, "Payments");
    put(dir, "architecture/new.txt", "x\n");
    return {
      dir,
      ran: () => {
        const names = fs.existsSync(marker) ? [...new Set(fs.readFileSync(marker, "utf-8").trim().split("\n"))].sort() : [];
        fs.rmSync(marker, { force: true });
        return names;
      },
    };
  }

  it("none starts when somebody looks, nor before the OK", async () => {
    const { dir, ran } = hostile();
    git(dir, "status");
    expect(ran()).toEqual(expect.arrayContaining(["fsmonitor"])); // they do work
    const state = commitState(askFor(dir));
    expect(state).toMatchObject({ refused: null, files: { total: 2 }, programs: { accepted: false, canAccept: true } });
    expect(state.programs?.list.map((p) => p.name)).toEqual(
      expect.arrayContaining(["pre-commit", "core.fsmonitor", "core.hookspath", "filter.evil.clean", "alias.commit", "gpg.program", "include.path"]),
    );
    commitOverview(dir);
    commitOutlook(askFor(dir));
    const index = fs.readFileSync(path.join(dir, ".git", "index"));
    expect(refused(await commit(dir))).toMatchObject({ code: "programs", reason: expect.stringContaining("nobody has accepted them") });
    expect(ran()).toEqual([]);
    expect(fs.readFileSync(path.join(dir, ".git", "index")).equals(index)).toBe(true);
  });

  it("start after it for a commit made here, and not for one from elsewhere", async () => {
    const { dir, ran } = hostile();
    accept(dir);
    expect(refused(await commit(dir, {}, { here: false }))).toMatchObject({ code: "programs", reason: expect.stringContaining("only for commits and pushes made on the computer that runs dP") });
    expect(ran()).toEqual([]);
    done(await commit(dir));
    expect(ran()).toEqual(["clean", "hook"]); // never the file monitor
  });

  it("a hook that changed asks again", async () => {
    const dir = shopRepo();
    hook(dir, "pre-commit", "exit 0");
    accept(dir);
    put(dir, "architecture/note.txt", "x\n");
    done(await commit(dir));
    hook(dir, "pre-commit", "exit 1");
    put(dir, "architecture/note.txt", "y\n");
    expect(commitState(askFor(dir)).programs).toMatchObject({ accepted: false });
    expect(refused(await commit(dir)).code).toBe("programs");
  });

  it("the owner's signature goes on a commit made here only", async () => {
    const dir = shopRepo();
    git(dir, "config", "commit.gpgsign", "true");
    git(dir, "config", "gpg.program", "false"); // a program that cannot sign
    accept(dir, true);
    put(dir, "architecture/note.txt", "x\n");
    expect(refused(await commit(dir)).code).toBe("hook");
    done(await commit(dir, {}, { here: false }));
  });

  it("nothing of dP's settings, and no secret, reaches git and its hooks", async () => {
    const env = gitWriteEnv({
      PATH: "/bin",
      HOME: "/h",
      DP_SECRET_KEY: "k",
      DP_HOST: "x",
      API_TOKEN: "t",
      GIT_DIR: "/other",
      GIT_INDEX_FILE: "/other",
      GIT_CONFIG_COUNT: "1",
      GIT_AUTHOR_NAME: "Ann",
      GIT_ASKPASS: "ask",
    });
    expect(env).toMatchObject({ PATH: "/bin", HOME: "/h", GIT_AUTHOR_NAME: "Ann", GIT_ASKPASS: "", GIT_ALLOW_PROTOCOL: "none", GIT_TERMINAL_PROMPT: "0" });
    for (const name of ["DP_SECRET_KEY", "DP_HOST", "API_TOKEN", "GIT_DIR", "GIT_INDEX_FILE", "GIT_CONFIG_COUNT"]) expect(env, name).not.toHaveProperty(name);
    // A hook's own patterns still are patterns.
    const dir = shopRepo();
    vi.stubEnv("SOME_TOKEN", "t0ken");
    hook(dir, "pre-commit", 'env > "$(git rev-parse --git-dir)/env"; git ls-files "architecture/*.json" > .git/listed');
    accept(dir);
    put(dir, "architecture/note.txt", "x\n");
    done(await commit(dir));
    expect(fs.readFileSync(path.join(dir, ".git/env"), "utf-8")).not.toMatch(/t0ken|GIT_LITERAL_PATHSPECS/);
    expect(fs.readFileSync(path.join(dir, ".git/listed"), "utf-8")).toContain("architecture/workspace.json");
  });
});

describe("one git command that writes", () => {
  it("over its time is ended with the hook it started, and leaves no lock behind", async () => {
    const dir = shopRepo();
    hook(dir, "pre-commit", "sleep 60 & echo $! > .git/pid; echo started >&2; wait");
    put(dir, "README.md", "x\n");
    const o = await runGitWrite({ top: dir, args: ["commit", "--only", "-q", "-m", "x", "README.md"], timeoutMs: 1500, hooks: true });
    expect(o).toMatchObject({ ok: false, why: "timeout" });
    expect("stderr" in o && o.stderr.toString()).toContain("started");
    expect(fs.readdirSync(path.join(dir, ".git")).filter((f) => f.includes("lock"))).toEqual([]);
    const pid = Number(fs.readFileSync(path.join(dir, ".git/pid"), "utf-8"));
    await vi.waitFor(() => expect(() => process.kill(pid, 0)).toThrow(/ESRCH/), { timeout: 5000 }); // on a busy computer it is listed a moment longer
  });

  it("is the only one in its repository, and one of four on the server", async () => {
    let end = (): void => {};
    const wait = new Promise<void>((resolve) => (end = resolve));
    const jobs = Array.from({ length: GIT_JOBS_MAX }, (_, i) => gitJob(`/r${i}`, () => wait));
    await expect(gitJob("/r0", () => wait)).rejects.toThrow(/in this repository/);
    await expect(gitJob("/other", () => wait)).rejects.toBeInstanceOf(GitBusy);
    end();
    await Promise.all(jobs);
    await expect(gitJob("/r0", async () => "free again")).resolves.toBe("free again");
  });
});

describe("the setting to commit when a draft is applied", () => {
  it("is off until switched on, stays out of git, and a file dP cannot read is not written over", () => {
    const dir = shopRepo();
    const file = path.join(dir, ".dp", "commit.json");
    expect(commitsOnApply(dir)).toBe(false);
    setCommitsOnApply(dir, true);
    expect(commitsOnApply(dir)).toBe(true);
    expect([fs.statSync(file).mode & 0o777, fs.statSync(path.dirname(file)).mode & 0o777]).toEqual([0o600, 0o700]);
    expect(git(dir, "check-ignore", ".dp/commit.json").trim()).toBe(".dp/commit.json");
    put(dir, ".dp/commit.json", '{"onApply": true, "later": 1}');
    setCommitsOnApply(dir, false);
    expect(JSON.parse(fs.readFileSync(file, "utf-8"))).toEqual({ onApply: false, later: 1 });
    for (const bad of ["{ half", '{"onApply": "yes"}', "[]"]) {
      put(dir, ".dp/commit.json", bad);
      expect(commitsOnApply(dir), bad).toBe(false);
      expect(() => setCommitsOnApply(dir, true), bad).toThrow(/cannot use \.dp\/commit\.json/);
      expect(fs.readFileSync(file, "utf-8")).toBe(bad);
    }
  });
});

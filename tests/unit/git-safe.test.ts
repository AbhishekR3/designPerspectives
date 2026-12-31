/** Reading a repository starts no program its settings name, downloads nothing, says so when a file's content is not in the clone, and is left alone for a while after git took too long (SEC-02, DRF-05). */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { readFiles } from "../../src/core/codeFiles.js";
import { GitCodes } from "../../src/core/git.js";
import { blobsNamed, GIT_PAUSE_MS, gitText, GitTimeout } from "../../src/core/gitRun.js";
import { DEMO_DIR } from "../../src/core/project.js";
import { readDemoHistory, writeDemoHistory } from "../../src/demo/demoHistory.js";
import type { DecisionCommit } from "../../src/shared/types.js";
import { client, demoDir, ok, tmpDir } from "./helpers.js";

/** What dp's own git commands do: how many were started, and whether each reaches its time limit (`late`), without waiting for it. */
const runs = vi.hoisted(() => ({ started: 0, late: false, lateFor: null as string | null, limit: null as number | null }));
vi.mock("node:child_process", async (importOriginal) => {
  const real = await importOriginal<typeof import("node:child_process")>();
  return {
    ...real,
    execFileSync: (file: string, args: any, opts: any) => {
      if (opts?.timeout === undefined || !args.includes("--literal-pathspecs")) return real.execFileSync(file, args, opts); // not gitRun.ts
      runs.started++;
      if (runs.late || (runs.lateFor !== null && args.join(" ").includes(runs.lateFor))) throw Object.assign(new Error("spawnSync git ETIMEDOUT"), { code: "ETIMEDOUT" });
      return real.execFileSync(file, args, { ...opts, timeout: runs.limit ?? opts.timeout });
    },
  };
});

const JOB = "mainframe-banking-system--statement-store";
const CONVERT = "sample_code/statements/convert_currency.ts";
const DECISION = "architecture/decisions/0002-publish-payment-events-on-kafka-instead-of-calling.md";
const HERE = path.resolve(import.meta.dirname, "../..");

const git = (dir: string, args: string[], input?: string, env: NodeJS.ProcessEnv = {}): string =>
  // Nothing tidies up in the background after a commit: it would pack the file of an object that a test takes away, and write into a folder that is being removed.
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", "-c", "maintenance.auto=false", "-c", "gc.auto=0", ...args], {
    cwd: dir,
    encoding: "utf-8",
    input,
    stdio: [input === undefined ? "ignore" : "pipe", "pipe", "pipe"],
    env: { ...process.env, ...env },
  });
const commit = (dir: string, message: string): string => {
  git(dir, ["add", "-A"]);
  git(dir, ["commit", "-q", "-m", message]);
  return git(dir, ["rev-parse", "HEAD"]).trim();
};
/** The folder's days of history end now, so the default window holds the newest commits. */
const demoRepo = (): string => {
  const dir = demoDir();
  expect(writeDemoHistory(dir, readDemoHistory(DEMO_DIR)!)).toBe(5);
  return dir;
};

describe("a repository whose settings name programs", () => {
  /** The demo's repository with settings that start a program for whatever git lets them. Each program writes its name to `ran`. */
  function hostile(): { dir: string; ran: () => string[]; drop: (name: string) => void } {
    const dir = demoRepo();
    const base = tmpDir();
    const marker = path.join(base, "ran.txt");
    const program = path.join(base, "run.sh");
    // The signature check passes options, every other program the name given here.
    fs.writeFileSync(program, `#!/bin/sh\ncase "$1" in -*) name=signature ;; *) name=$1 ;; esac\necho "$name" >> '${marker}'\ncat 2>/dev/null\nexit 0\n`, { mode: 0o755 });
    fs.writeFileSync(path.join(dir, ".gitattributes"), "* filter=evil diff=evil\n");
    // It changes a decision too, so that the history of that decision holds a signed commit.
    fs.appendFileSync(path.join(dir, DECISION), "\n## Checked\n\nYes\n");
    git(dir, ["add", ".gitattributes", DECISION]);
    git(dir, ["commit", "-q", "-m", "attributes"]);
    // The newest commit says it is signed: checking the signature would start the program `gpg.program` names.
    const body = git(dir, ["cat-file", "commit", "HEAD"]);
    const end = body.indexOf("\n\n");
    const signed = `${body.slice(0, end)}\ngpgsig -----BEGIN PGP SIGNATURE-----\n \n abc\n -----END PGP SIGNATURE-----${body.slice(end)}`;
    git(dir, ["update-ref", "HEAD", git(dir, ["hash-object", "-t", "commit", "-w", "--stdin"], signed).trim()]);
    fs.appendFileSync(path.join(dir, CONVERT), "\nexport const EDITED = 1;\n");
    // A file with another time and the same size: git must read it, through the filter, to tell whether it changed.
    fs.utimesSync(path.join(dir, "sample_code/statements/types.ts"), new Date(0), new Date(0));
    const run = (name: string) => `"${program} ${name}"`;
    fs.appendFileSync(
      path.join(dir, ".git", "config"),
      [
        "[core]",
        `fsmonitor = ${run("fsmonitor")}`,
        `pager = ${run("pager")}`,
        `sshCommand = ${run("ssh")}`,
        `hooksPath = "${base}"`,
        "[log]",
        "showSignature = true",
        "[gpg]",
        `program = "${program}"`,
        '[filter "evil"]',
        `clean = ${run("clean")}`,
        `smudge = ${run("smudge")}`,
        "[diff]",
        `external = ${run("external-diff")}`,
        '[diff "evil"]',
        `textconv = ${run("textconv")}`,
        '[protocol "ext"]',
        "allow = always",
        '[remote "origin"]',
        `url = "ext::${program} fetch %S"`,
        "promisor = true",
        "[extensions]",
        "partialClone = origin",
        "",
      ].join("\n"),
    );
    // A content the repository says it can fetch: reading it would start the remote helper.
    const drop = (name: string): void => {
      const old = git(dir, ["rev-parse", name]).trim();
      fs.rmSync(path.join(dir, ".git", "objects", old.slice(0, 2), old.slice(2)));
    };
    drop(`HEAD~5:${CONVERT}`);
    const ran = (): string[] => {
      const names = fs.existsSync(marker) ? [...new Set(fs.readFileSync(marker, "utf-8").trim().split("\n"))].sort() : [];
      fs.rmSync(marker, { force: true });
      return names;
    };
    return { dir, ran, drop };
  }

  it("no dP request starts one", async () => {
    const { dir, ran, drop } = hostile();
    // The settings do work: git itself starts them.
    git(dir, ["status"]);
    git(dir, ["log", "-1"]);
    expect(ran()).toEqual(expect.arrayContaining(["clean", "fsmonitor", "signature"]));

    const c = client(dir);
    /** The two commits of a decision; `first`: the status in the one that added it, null when git does not have that content here. */
    const decisionHistory = async (first: string | null): Promise<void> => {
      const { commits } = await ok(c.get("/api/decisions/0002/history"));
      expect(commits.map((x: DecisionCommit) => [x.status ?? null, !!x.added])).toEqual([
        ["accepted", false],
        [first, true],
      ]);
    };
    const steps: [string, () => Promise<unknown>][] = [
      ["state", () => ok(c.get("/api/state"))],
      ["backtrack", () => ok(c.get(`/api/backtrack?connector=${JOB}&stage=8`))],
      ["backtrack at a git version", () => ok(c.at("ref:HEAD~2").get(`/api/backtrack?connector=${JOB}&stage=8`))],
      ["history", () => ok(c.get("/api/history"))],
      ["a decision's history", () => decisionHistory("accepted")],
      ["a decision's history at a git version", () => ok(c.at("ref:HEAD~2").get("/api/decisions/0002/history"))],
      ["home", () => ok(c.get("/api/home"))],
      ["a git version", () => ok(c.at("ref:HEAD~1").get("/api/state"))],
      ["compare with a git version", () => ok(c.at("main", "ref:HEAD~3").get("/api/changes"))],
      ["a code file at a git version", () => ok(c.at("ref:HEAD~1").get(`/api/code/file?path=${CONVERT}`))],
      ["a code file whose content is not here", () => c.at("ref:HEAD~5").get(`/api/code/file?path=${CONVERT}`)],
      ["code search at a git version", () => ok(c.at("ref:HEAD~1").get("/api/code/search?q=roundCents"))],
      ["a code diagram at a git version", () => ok(c.at("ref:HEAD~1", "ref:HEAD~5").get("/api/diagrams/code-currency-converter"))],
      ["a decision's history with a content that is not here", () => (drop(`HEAD~1:${DECISION}`), decisionHistory(null))],
    ];
    for (const [what, run] of steps) {
      await run();
      expect(ran(), what).toEqual([]);
    }
  });

  it("a name with a line break is not a second question: it is not there, and the files after it are their own", () => {
    const dir = demoRepo();
    for (const [name, text] of Object.entries({ one: "1\n", two: "2\n", kept: "kept" })) fs.writeFileSync(path.join(dir, name), text);
    commit(dir, "three files");
    const read = (...names: string[]) => blobsNamed(dir, names).map((b) => b && b.toString("utf-8"));
    expect(read("HEAD:./one", "HEAD:./x\nHEAD:./kept", "HEAD:./two")).toEqual(["1\n", null, "2\n"]);
    expect(read("HEAD:./none\n", "HEAD:./two", "HEAD:./gone", "HEAD:./sample_code", "HEAD:./one")).toEqual([null, "2\n", null, null, "1\n"]);
    expect(read("HEAD:./one\nHEAD:./two")).toEqual([null]);
  });

  it("git is started in one place only, and never to compare the working folder", () => {
    const files = (d: string): string[] =>
      fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(path.join(d, e.name)) : e.name.endsWith(".ts") ? [path.join(d, e.name)] : []));
    const starts = files(path.join(HERE, "src")).filter((f) => /(?:exec|spawn)\w*\(\s*["'`]git["'`]/.test(fs.readFileSync(f, "utf-8")));
    // Every read, and `git init` for a project's own repository, which dp waits for (Wave 17b). The demo's writer commits into a
    // repository it has just made (demoHistory.ts).
    expect(starts.map((f) => path.relative(HERE, f)).sort()).toEqual(["src/core/gitRun.ts", "src/core/gitWriteRun.ts", "src/demo/demoHistory.ts"]);
    // Only one place gives git to the runner of programs: the one that changes a repository (Wave 17a).
    const writes = files(path.join(HERE, "src")).filter((f) => /\bargv: \[\s*["'`]git["'`]/.test(fs.readFileSync(f, "utf-8")));
    expect(writes.map((f) => path.relative(HERE, f))).toEqual(["src/core/gitWriteRun.ts"]);
    const compares = /\bgit(?:Text|Bytes)?\(\s*[\w.]+,\s*\[\s*"(?:status|diff|checkout|fetch|pull|clone)"/;
    expect(files(path.join(HERE, "src")).filter((f) => compares.test(fs.readFileSync(f, "utf-8")))).toEqual([]);
  });
});

describe("a clone that does not hold every file's content (a partial clone)", () => {
  /** A repository with three commits of the demo's model, and a clone that holds only the newest version's contents. */
  function partialClone(): { dir: string; old: string; held: (file: string) => boolean } {
    const from = demoDir({ withSampleNotes: true });
    git(from, ["init", "-q", "-b", "main"]);
    const ws = path.join(from, "architecture", "workspace.json");
    const decision = path.join(from, "architecture", "decisions", fs.readdirSync(path.join(from, "architecture", "decisions"))[0]!);
    const old = commit(from, "one");
    fs.writeFileSync(decision, fs.readFileSync(decision, "utf-8").replace("## Context", "## Context\n\nMore."));
    commit(from, "two");
    fs.writeFileSync(ws, fs.readFileSync(ws, "utf-8").replace('"Database"', '"Ledger database"'));
    commit(from, "three");
    git(from, ["config", "uploadpack.allowFilter", "true"]);
    git(from, ["config", "uploadpack.allowAnySHA1InWant", "true"]);
    const dir = path.join(tmpDir(), "clone");
    git(path.dirname(dir), ["clone", "-q", "--filter=blob:none", `file://${from}`, dir]);
    return {
      dir,
      old,
      held: (file) => {
        try {
          git(dir, ["cat-file", "-e", `${old}:${file}`], undefined, { GIT_NO_LAZY_FETCH: "1", GIT_ALLOW_PROTOCOL: "none" });
          return true;
        } catch {
          return false;
        }
      },
    };
  }

  it("an older version is refused with what to do, never shown as a version with no model or fewer decisions, and nothing is downloaded", async () => {
    const { dir, old, held } = partialClone();
    const c = client(dir);
    expect(held("architecture/workspace.json")).toBe(false);
    for (const shown of [c.at(`ref:${old}`), c.at("main", `ref:${old}`)]) {
      const r = await shown.get("/api/state");
      expect(r.status).toBe(422);
      expect(r.json().detail).toBe(
        `The model folder in commit ${old.slice(0, 7)} cannot be read: the repository was cloned without all its content, and dP downloads nothing. ` +
          "To see this version, clone the repository again in full from its original address.",
      );
    }
    // The commit before the last has the newest decisions and an older workspace.
    expect((await c.at("ref:HEAD~1").get("/api/state")).json().detail).toMatch(/^The model folder in commit [0-9a-f]{7} cannot be read/);
    await ok(c.at("ref:HEAD").get("/api/state"));
    expect(held("architecture/workspace.json")).toBe(false);

    // What the message says to do is enough.
    const full = path.join(tmpDir(), "full");
    git(path.dirname(full), ["clone", "-q", git(dir, ["remote", "get-url", "origin"]).trim(), full]);
    expect((await ok(client(full).at(`ref:${old}`).get("/api/state"))).elements.some((e: any) => e.name === "Database")).toBe(true);
  });

  it("history lists the commits without their changes, and backtracking still answers", async () => {
    const { dir } = partialClone();
    const c = client(dir);
    const h = await ok(c.get("/api/history"));
    expect(h.commits.map((x: any) => [x.subject, x.changes.length])).toEqual([
      ["three", 0],
      ["two", 0],
      ["one", 0],
    ]);
    const r = await ok(c.get(`/api/backtrack?connector=${JOB}&stage=5`));
    expect(r.modelHistory).toBe(true);
    expect(r.steps.every((s: any) => s.modelChanges.length === 0)).toBe(true);
  });
});

describe("a repository git takes too long to read", () => {
  const MESSAGE = "Git took more than 20 seconds to answer in this repository, so dP does not ask it again for 60 seconds. Try again after that.";
  /** Runs `ask` and gives how many git commands it started. */
  const started = (ask: () => unknown): number => {
    const before = runs.started;
    ask();
    return runs.started - before;
  };
  const late = (dir: string) => expect(() => gitText(dir, ["rev-parse", "HEAD"])).toThrow(new GitTimeout());
  /** Time passes for the pause only. */
  const clock = () => vi.useFakeTimers({ toFake: ["performance"] });
  afterEach(() => {
    Object.assign(runs, { late: false, lateFor: null, limit: null });
    vi.useRealTimers();
  });

  it("a command that reaches its limit ends, and every command in that repository then fails at once for a minute, from any of its folders", () => {
    clock();
    const [dir, other] = [demoRepo(), demoRepo()];
    // A git that never answers, ended after 300 ms here.
    const bin = tmpDir();
    fs.writeFileSync(path.join(bin, "git"), "#!/bin/sh\nexec sleep 60\n", { mode: 0o755 });
    const PATH = process.env.PATH;
    process.env.PATH = `${bin}:${PATH}`;
    runs.limit = 300;
    try {
      expect(started(() => late(dir))).toBe(1);
    } finally {
      process.env.PATH = PATH;
      runs.limit = null;
    }
    expect(new GitTimeout().message).toBe(MESSAGE);
    const link = path.join(tmpDir(), "link");
    fs.symlinkSync(dir, link);
    for (const at of [dir, path.join(dir, "architecture"), path.join(dir, "sample_code/statements"), link]) expect(started(() => late(at))).toBe(0);
    // Another repository is asked as before.
    expect(gitText(other, ["rev-parse", "--is-inside-work-tree"]).trim()).toBe("true");
    vi.advanceTimersByTime(GIT_PAUSE_MS - 1);
    expect(started(() => late(dir))).toBe(0);
    vi.advanceTimersByTime(1);
    expect(gitText(dir, ["rev-parse", "--is-inside-work-tree"]).trim()).toBe("true");
  });

  it("another failure of git pauses nothing", () => {
    const dir = demoRepo();
    expect(() => gitText(dir, ["rev-parse", "--verify", "--quiet", "nope"])).toThrow();
    expect(gitText(dir, ["rev-parse", "--is-inside-work-tree"]).trim()).toBe("true");
  });

  it("a request says so instead of calling the version unknown or the folder no repository; the model on disk still opens", async () => {
    clock();
    const dir = demoRepo();
    const c = client(dir);
    await ok(c.at("ref:HEAD~1").get("/api/state")); // the repository is found
    const unasked = client(dir);
    runs.late = true;
    const before = runs.started;
    for (const who of [c, unasked])
      for (const ref of ["HEAD", "HEAD~1"]) {
        const r = await who.at(`ref:${ref}`).get("/api/state");
        expect([ref, r.status, r.json().detail]).toEqual([ref, 422, MESSAGE]);
      }
    await ok(c.get("/api/state"));
    // Backtracking on the files on disk goes on without history, says why, and marks no line as changed.
    const slow = await ok(c.get(`/api/backtrack?connector=${JOB}&stage=8`));
    expect(slow.historyProblem).toBe(MESSAGE);
    expect(slow.steps.flatMap((s: any) => s.files.flatMap((f: any) => f.highlights.filter((h: any) => h.kind === "changed")))).toEqual([]);
    expect(runs.started - before).toBe(1);
    runs.late = false;
    vi.advanceTimersByTime(GIT_PAUSE_MS);
    await ok(unasked.at("ref:HEAD").get("/api/state"));
    expect((await ok(c.get(`/api/backtrack?connector=${JOB}&stage=8`))).historyProblem).toBeNull();
  });

  it("no line is marked as changed in a file whose earlier text git had no time to give", async () => {
    clock();
    const dir = demoRepo();
    const c = client(dir);
    const url = `/api/backtrack?connector=${JOB}&stage=8`;
    const changed = async () => {
      const r = await ok(c.get(url));
      return [r.historyProblem, r.steps.flatMap((s: any) => s.files.flatMap((f: any) => f.highlights.filter((h: any) => h.kind === "changed"))).length];
    };
    const [problem, marks] = await changed();
    expect([problem, marks > 0]).toEqual([null, true]);
    // The history of the files is given; the question for the commit before is the one that takes too long.
    runs.lateFor = "rev-parse --verify -q";
    expect(await changed()).toEqual([MESSAGE, 0]);
  });

  it("code in another repository that is too slow is not shown as a version without code", async () => {
    clock();
    const dir = demoRepo();
    const code = demoRepo();
    const c = client(dir, { codeRoot: code });
    await ok(c.at("ref:HEAD").get("/api/state"));
    runs.late = true;
    late(code);
    runs.late = false;
    const version = await c.at("ref:HEAD").get("/api/state");
    expect([version.status, version.json().detail]).toEqual([422, MESSAGE]);
    const compared = await c.at("main", "ref:HEAD").get("/api/changes");
    expect([compared.status, compared.json().detail]).toEqual([422, MESSAGE]);
    vi.advanceTimersByTime(GIT_PAUSE_MS);
    await ok(c.at("ref:HEAD").get("/api/state"));
  });

  it("what git could not say in time is not remembered as missing, and not said to be", () => {
    clock();
    const dir = demoRepo();
    const code = new GitCodes(dir).at("HEAD");
    expect(code.kind(CONVERT)).toBe("file"); // the list of files is read
    runs.late = true;
    const asks = [() => code.read(CONVERT), () => code.sizeOf!(CONVERT), () => new Map(readFiles(code, [CONVERT])).get(CONVERT)];
    const answers = () => asks.map((ask) => ask());
    for (const ask of asks) expect(ask).toThrow(new GitTimeout());
    runs.late = false;
    vi.advanceTimersByTime(GIT_PAUSE_MS);
    const text = fs.readFileSync(path.join(dir, CONVERT), "utf-8");
    expect(answers()).toEqual([text, Buffer.byteLength(text), text]);
  });

  it("remembers at most 50 repositories, the newest", () => {
    clock();
    const dirs = Array.from({ length: 51 }, () => tmpDir());
    runs.late = true;
    for (const d of dirs) expect(started(() => late(d))).toBe(1);
    expect(started(() => late(dirs[50]!))).toBe(0);
    expect(started(() => late(dirs[1]!))).toBe(0);
    expect(started(() => late(dirs[0]!))).toBe(1);
  });
});

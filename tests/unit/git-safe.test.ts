/** Reading a repository starts no program its settings name, downloads nothing, and says so when a file's content is not in the clone (SEC-02, DRF-05). */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { DEMO_DIR } from "../../src/core/project.js";
import { readDemoHistory, writeDemoHistory } from "../../src/demo/demoHistory.js";
import { client, demoDir, ok, tmpDir } from "./helpers.js";

const JOB = "mainframe-banking-system--statement-store";
const CONVERT = "sample_code/statements/convert_currency.ts";
const HERE = path.resolve(import.meta.dirname, "../..");

const git = (dir: string, args: string[], input?: string, env: NodeJS.ProcessEnv = {}): string =>
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...args], {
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
  function hostile(): { dir: string; ran: () => string[] } {
    const dir = demoRepo();
    const base = tmpDir();
    const marker = path.join(base, "ran.txt");
    const program = path.join(base, "run.sh");
    // The signature check passes options, every other program the name given here.
    fs.writeFileSync(program, `#!/bin/sh\ncase "$1" in -*) name=signature ;; *) name=$1 ;; esac\necho "$name" >> '${marker}'\ncat 2>/dev/null\nexit 0\n`, { mode: 0o755 });
    fs.writeFileSync(path.join(dir, ".gitattributes"), "* filter=evil diff=evil\n");
    git(dir, ["add", ".gitattributes"]);
    git(dir, ["commit", "-q", "-m", "attributes"]);
    // The newest commit says it is signed: checking the signature would start the program `gpg.program` names.
    const body = git(dir, ["cat-file", "commit", "HEAD"]);
    const end = body.indexOf("\n\n");
    const signed = `${body.slice(0, end)}\ngpgsig -----BEGIN PGP SIGNATURE-----\n \n abc\n -----END PGP SIGNATURE-----${body.slice(end)}`;
    git(dir, ["update-ref", "HEAD", git(dir, ["hash-object", "-t", "commit", "-w", "--stdin"], signed).trim()]);
    fs.appendFileSync(path.join(dir, CONVERT), "\nexport const EDITED = 1;\n");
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
    const old = git(dir, ["rev-parse", `HEAD~5:${CONVERT}`]).trim();
    fs.rmSync(path.join(dir, ".git", "objects", old.slice(0, 2), old.slice(2)));
    const ran = (): string[] => {
      const names = fs.existsSync(marker) ? [...new Set(fs.readFileSync(marker, "utf-8").trim().split("\n"))].sort() : [];
      fs.rmSync(marker, { force: true });
      return names;
    };
    return { dir, ran };
  }

  it("no dp request starts one", async () => {
    const { dir, ran } = hostile();
    // The settings do work: git itself starts them.
    git(dir, ["status"]);
    git(dir, ["log", "-1"]);
    expect(ran()).toEqual(expect.arrayContaining(["clean", "fsmonitor", "signature"]));

    const c = client(dir);
    const steps: [string, () => Promise<unknown>][] = [
      ["state", () => ok(c.get("/api/state"))],
      ["backtrack", () => ok(c.get(`/api/backtrack?connector=${JOB}&stage=8`))],
      ["backtrack at a git version", () => ok(c.at("ref:HEAD~2").get(`/api/backtrack?connector=${JOB}&stage=8`))],
      ["history", () => ok(c.get("/api/history"))],
      ["home", () => ok(c.get("/api/home"))],
      ["a git version", () => ok(c.at("ref:HEAD~1").get("/api/state"))],
      ["compare with a git version", () => ok(c.at("main", "ref:HEAD~3").get("/api/changes"))],
      ["a code file at a git version", () => ok(c.at("ref:HEAD~1").get(`/api/code/file?path=${CONVERT}`))],
      ["a code file whose content is not here", () => c.at("ref:HEAD~5").get(`/api/code/file?path=${CONVERT}`)],
      ["code search at a git version", () => ok(c.at("ref:HEAD~1").get("/api/code/search?q=roundCents"))],
      ["a code diagram at a git version", () => ok(c.at("ref:HEAD~1", "ref:HEAD~5").get("/api/diagrams/code-currency-converter"))],
    ];
    for (const [what, run] of steps) {
      await run();
      expect(ran(), what).toEqual([]);
    }
  });

  it("git is started in one place only, and never to compare the working folder", () => {
    const files = (d: string): string[] =>
      fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(path.join(d, e.name)) : e.name.endsWith(".ts") ? [path.join(d, e.name)] : []));
    const starts = files(path.join(HERE, "src")).filter((f) => /(?:exec|spawn)\w*\(\s*["'`]git["'`]/.test(fs.readFileSync(f, "utf-8")));
    // The demo's writer commits into a repository it has just made (demoHistory.ts).
    expect(starts.map((f) => path.relative(HERE, f)).sort()).toEqual(["src/core/gitRun.ts", "src/demo/demoHistory.ts"]);
    const compares = /\bgit(?:Text|Bytes)?\(\s*[\w.]+,\s*\[\s*"(?:status|diff|checkout|fetch|pull|clone)"/;
    expect(files(path.join(HERE, "src")).filter((f) => compares.test(fs.readFileSync(f, "utf-8")))).toEqual([]);
  });
});

describe("a clone that does not hold every file's content (a partial clone)", () => {
  /** A repository with three commits of the demo's model, and a clone that holds only the newest version's contents. */
  function partialClone(): { dir: string; old: string; decision: string; held: (file: string) => boolean } {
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
      decision: `decisions/${path.basename(decision)}`,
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

  it("an older version is refused with what to run, never shown as a version with no model or fewer decisions, and nothing is downloaded", async () => {
    const { dir, old, decision, held } = partialClone();
    const c = client(dir);
    expect(held("architecture/workspace.json")).toBe(false);
    for (const shown of [c.at(`ref:${old}`), c.at("main", `ref:${old}`)]) {
      const r = await shown.get("/api/state");
      expect(r.status).toBe(422);
      expect(r.json().detail).toBe(
        `${decision} in commit ${old.slice(0, 7)} cannot be read: git does not hold its content on this computer, and dp downloads nothing. ` +
          `In a partial clone, run "git archive ${old.slice(0, 7)} . > /dev/null" in the folder architecture/ once (git then downloads what is missing), and try again.`,
      );
    }
    // The commit before the last has the newest decisions and an older workspace.
    expect((await c.at("ref:HEAD~1").get("/api/state")).json().detail).toMatch(/^workspace\.json in commit [0-9a-f]{7} cannot be read/);
    await ok(c.at("ref:HEAD").get("/api/state"));
    expect(held("architecture/workspace.json")).toBe(false);

    // What the message says to run is enough.
    execFileSync("sh", ["-c", `git archive ${old.slice(0, 7)} . > /dev/null`], { cwd: path.join(dir, "architecture"), stdio: "ignore" });
    expect((await ok(c.at(`ref:${old}`).get("/api/state"))).elements.some((e: any) => e.name === "Database")).toBe(true);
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

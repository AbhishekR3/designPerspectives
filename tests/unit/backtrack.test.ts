/** Backtracking: steps up to a stage or flow step, the code behind them, and their git history (demo history). */

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, test } from "vitest";
import { insideRepo, readDemoHistory, writeDemoHistory } from "../../src/demo/demoHistory.js";
import { backtrack, IMPORTED_MAX, ODD_NAMES_MAX } from "../../src/core/backtrack.js";
import { DiskCode, type CodeSource } from "../../src/core/codeFiles.js";
import { findFunctions } from "../../src/core/codeMap.js";
import { writeIntake } from "../../src/import/intake.js";
import { DEMO_DIR } from "../../src/core/project.js";
import { client, demoDir, demoWs, ok, tmpDir } from "./helpers.js";
import { scaleFactor } from "./largeModel.js";

const JOB = "mainframe-banking-system--statement-store";
const NOW = Date.parse("2026-11-15T12:00:00Z");

/** A demo project with the demo's made-up git history, dated from NOW. */
function demoWithHistory(): string {
  const dir = demoDir();
  expect(writeDemoHistory(dir, readDemoHistory(DEMO_DIR)!, NOW)).toBe(5);
  return dir;
}

describe("findFunctions", () => {
  test("TypeScript functions, arrow functions, classes and methods", () => {
    const src = [
      "export function a(x: number) {",
      "  return x;",
      "}",
      "const b = async (y: string): Promise<void> => {};",
      "export class C {",
      "  private d(z: number): number {",
      "    if (z) {",
      "      return 1;",
      "    }",
      "  }",
      "}",
    ].join("\n");
    expect(findFunctions("x.ts", src).map((f) => [f.name, f.kind, f.line, f.end])).toEqual([
      ["a", "function", 1, 3],
      ["b", "function", 4, 4],
      ["C", "class", 5, 11],
      ["d", "method", 6, 10],
    ]);
  });

  test("Python functions, classes and methods; other files have none", () => {
    expect(findFunctions("m.py", "def f():\n    pass\n\nclass K:\n    async def g(self):\n        pass\n").map((f) => [f.name, f.kind])).toEqual([
      ["f", "function"],
      ["K", "class"],
      ["g", "method"],
    ]);
    expect(findFunctions("notes.md", "function x() {}")).toEqual([]);
  });
});

describe("demo history", () => {
  test("is written as dated commits and leaves the shipped files", () => {
    const dir = demoWithHistory();
    const log = execFileSync("git", ["log", "--format=%ad|%an|%s", "--date=short"], { cwd: dir, encoding: "utf-8" }).trim().split("\n");
    expect(log).toEqual([
      "2026-11-14|Ana Lima|Comments: a question on the e-mail notices and an idea for the mainframe link",
      "2026-11-13|Tom Becker|Convert currency: round each converted amount to cents",
      "2026-11-09|Ana Lima|Add the fees and interest stage to the statement job",
      "2026-10-25|Tom Becker|Validate: reject records dated outside the statement period",
      "2026-10-06|Priya Shah|Statement job: first version of the month-end pipeline",
    ]);
    expect(execFileSync("git", ["status", "--porcelain"], { cwd: dir, encoding: "utf-8" })).toBe("");
    const shipped = fs.readFileSync(path.join(DEMO_DIR, "sample_code", "statements", "convert_currency.ts"), "utf-8");
    expect(fs.readFileSync(path.join(dir, "sample_code", "statements", "convert_currency.ts"), "utf-8")).toBe(shipped);
    expect(fs.readFileSync(path.join(dir, ".gitignore"), "utf-8")).toContain("traces/");
  });

  test("is not written inside an existing repository", () => {
    const outer = tmpDir();
    execFileSync("git", ["init", "-q"], { cwd: outer });
    const inner = path.join(outer, "project");
    fs.mkdirSync(inner);
    expect(insideRepo(inner)).toBe(true);
    expect(writeDemoHistory(inner, readDemoHistory(DEMO_DIR)!, NOW)).toBe(0);
    expect(fs.existsSync(path.join(inner, ".gitignore"))).toBe(false);
  });

  test("is not written beside a .git of any form: a repository whose work tree is elsewhere, a file, a link, a broken link", () => {
    const history = readDemoHistory(DEMO_DIR)!;
    const repo = tmpDir();
    execFileSync("git", ["init", "-q"], { cwd: repo });
    execFileSync("git", ["config", "core.worktree", tmpDir()], { cwd: repo });
    const dotGit = path.join(repo, ".git");
    const seen = (): string[] => (fs.readdirSync(dotGit, { recursive: true }) as string[]).sort();
    const before = seen();
    const make: Record<string, (at: string) => void> = {
      "a file": (at) => fs.writeFileSync(at, `gitdir: ${dotGit}\n`),
      "a link": (at) => fs.symlinkSync(dotGit, at),
      "a broken link": (at) => fs.symlinkSync(path.join(repo, "gone"), at),
    };
    const dirs = [["a folder", repo]];
    for (const [what, put] of Object.entries(make)) {
      const dir = tmpDir();
      put(path.join(dir, ".git"));
      dirs.push([what, dir]);
    }
    for (const [what, dir] of dirs as [string, string][]) {
      expect([what, insideRepo(dir), writeDemoHistory(dir, history, NOW), fs.readdirSync(dir)]).toEqual([what, false, 0, [".git"]]);
    }
    expect(seen()).toEqual(before);
    expect(fs.existsSync(path.join(repo, "gone"))).toBe(false);
  });
});

describe("GET /api/backtrack", () => {
  test("from stage 8 of the statement job: steps, recent changes, changed functions, model history", async () => {
    const dir = demoWithHistory();
    const c = client(dir);
    // The real clock decides what is recent; the history is dated from NOW, so ask for a window that reaches it.
    const days = Math.ceil((Date.now() - NOW) / 86_400_000) + 14;
    const r = await ok(c.get(`/api/backtrack?connector=${JOB}&stage=8&days=${days}`));
    expect(r.target).toBe(8);
    expect(r.codeHistory && r.modelHistory).toBe(true);
    expect(r.steps.map((s: any) => s.index)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8]);
    expect(r.steps[8].name).toBe("Render PDF statements");
    expect(r.steps[0].example).toContain("COFFEE ROASTERS");
    // Only the steps changed in the window (plus slack for the real clock) are recent.
    expect(r.steps.filter((s: any) => s.recent).map((s: any) => s.name)).toEqual(["Convert currency", "Apply fees and interest"]);
    const convert = r.steps[5].files.find((f: any) => f.path.endsWith("convert_currency.ts"));
    expect(convert.commits[0].subject).toBe("Convert currency: round each converted amount to cents");
    expect(convert.functions.filter((f: any) => f.changed).map((f: any) => f.name)).toEqual(["convert", "roundCents"]);
    expect(r.steps[5].elementId).toBe("currency-converter");
    // The fees stage was added to the model six days before NOW, with its component.
    expect(r.steps[7].modelChanges.map((m: any) => [m.change, m.what, m.date.slice(0, 10)])).toEqual([
      ["added", 'Stage "Apply fees and interest" added', "2026-11-09"],
      ["added", '"Fee Calculator" added to the model', "2026-11-09"],
    ]);
    // An edit not yet committed marks the step too.
    fs.appendFileSync(path.join(dir, "sample_code", "statements", "render_pdf.ts"), "\nexport const X = 1;\n");
    const again = await ok(c.get(`/api/backtrack?connector=${JOB}&stage=8&days=${days}`));
    const render = again.steps[8].files.find((f: any) => f.path.endsWith("render_pdf.ts"));
    expect(render.uncommitted).toBe(true);
    expect(again.steps[8].recent).toBe(true);
  });

  test("the window is 7 days by default: a file lists at most its 3 newest commits inside it", async () => {
    const dir = demoDir();
    expect(writeDemoHistory(dir, readDemoHistory(DEMO_DIR)!)).toBe(5);
    const file = "sample_code/statements/convert_currency.ts";
    const commitAt = (n: number, daysAgo: number) => {
      fs.appendFileSync(path.join(dir, file), `\n// edit ${n}\n`);
      const date = new Date(Date.now() - daysAgo * 86_400_000).toISOString();
      const env = { ...process.env, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date };
      execFileSync("git", ["add", file], { cwd: dir, env });
      execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@example.com", "commit", "-q", "-m", `edit ${n}`], { cwd: dir, env });
    };
    commitAt(1, 5);
    commitAt(2, 4);
    commitAt(3, 3);
    commitAt(4, 0.5);
    const c = client(dir);
    const commitsOf = (r: any) => r.steps[5].files.find((f: any) => f.path.endsWith("convert_currency.ts")).commits.map((x: any) => x.subject);
    const r = await ok(c.get(`/api/backtrack?connector=${JOB}&stage=8`));
    expect(r.recentDays).toBe(7);
    // Five commits are inside the 7 days (the demo's own one, two days ago, and these four): the newest three.
    expect(commitsOf(r)).toEqual(["edit 4", "edit 3", expect.any(String)]);
    expect(commitsOf(r)).toHaveLength(3);
    expect(r.steps[5].files.find((f: any) => f.path.endsWith("convert_currency.ts")).commitsInWindow).toBe(5);
    // Commits older than the window are not returned (the demo's first one is 40 days old; a 1-day window keeps only the newest).
    const wide = await ok(c.get(`/api/backtrack?connector=${JOB}&stage=8&days=1`));
    expect(commitsOf(wide)).toEqual(["edit 4"]);
    expect((await ok(c.get(`/api/backtrack?connector=${JOB}&stage=8&days=365`))).recentDays).toBe(365);
  });

  test("a commit with an old committer date between two recent ones does not hide the recent ones", async () => {
    const dir = demoDir();
    expect(writeDemoHistory(dir, readDemoHistory(DEMO_DIR)!)).toBe(5);
    const file = "sample_code/statements/convert_currency.ts";
    const commitAt = (n: number, authorDaysAgo: number, committerDaysAgo: number) => {
      fs.appendFileSync(path.join(dir, file), `\n// edit ${n}\n`);
      const day = (d: number) => new Date(Date.now() - d * 86_400_000).toISOString();
      const env = { ...process.env, GIT_AUTHOR_DATE: day(authorDaysAgo), GIT_COMMITTER_DATE: day(committerDaysAgo) };
      execFileSync("git", ["add", file], { cwd: dir, env });
      execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@example.com", "commit", "-q", "-m", `edit ${n}`], { cwd: dir, env });
    };
    commitAt(1, 3, 3);
    commitAt(2, 2, 90);
    commitAt(3, 1, 1);
    const r = await ok(client(dir).get(`/api/backtrack?connector=${JOB}&stage=8`));
    const f = r.steps[5].files.find((x: any) => x.path.endsWith("convert_currency.ts"));
    expect(f.commits.map((x: any) => x.subject).slice(0, 3)).toEqual(["edit 3", "edit 2", "edit 1"]);
    expect(f.commitsInWindow).toBe(4);
  });

  test("days must be a whole number from 1 to 365", async () => {
    const c = client();
    for (const days of ["0", "366", "2.5", "x", "-3"]) {
      const res = await c.get(`/api/backtrack?connector=${JOB}&stage=5&days=${days}`);
      expect(res.status, days).toBe(422);
      expect((await res.json()).detail).toContain("1 to 365");
    }
    expect((await c.get(`/api/backtrack?connector=${JOB}&stage=5&days=365`)).status).toBe(200);
    expect((await c.get(`/api/backtrack?connector=${JOB}&stage=5&days=1`)).status).toBe(200);
  });

  test("works without git: data, files and functions, no history", async () => {
    const c = client();
    const r = await ok(c.get(`/api/backtrack?connector=${JOB}&stage=5`));
    expect(r.codeHistory).toBe(false);
    expect(r.steps).toHaveLength(6);
    expect(r.steps.every((s: any) => !s.recent && s.modelChanges.length === 0)).toBe(true);
    expect(r.steps[5].files[0].functions.map((f: any) => f.name)).toEqual(["convert", "convertAll", "roundCents"]);
  });

  test("from a flow step, and refuses steps that do not exist", async () => {
    const c = client();
    const r = await ok(c.get("/api/backtrack?flow=flow-make-a-payment&step=3"));
    expect(r.steps.map((s: any) => s.index)).toEqual([1, 2, 3]);
    expect(r.title).toMatch(/^Make a payment: step 3 of/);
    expect(r.steps[0].files.length).toBeGreaterThan(0);
    expect((await c.get(`/api/backtrack?connector=${JOB}&stage=11`)).status).toBe(422);
    expect((await c.get("/api/backtrack?flow=flow-make-a-payment&step=0")).status).toBe(422);
    expect((await c.get("/api/backtrack")).status).toBe(422);
    expect((await c.get(`/api/backtrack?connector=${JOB}&stage=x`)).status).toBe(422);
  });

  test("a commit whose model cannot be read is skipped; the steps, files and other commits stay", async () => {
    const dir = demoWithHistory();
    const file = path.join(dir, "architecture", "workspace.json");
    const good = fs.readFileSync(file, "utf-8");
    const save = (text: string, message: string) => {
      fs.writeFileSync(file, text);
      execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@example.com", "commit", "-q", "-am", message], { cwd: dir });
    };
    save("{ broken", "Broken by hand");
    save(good.replace('"Fee Calculator"', '"Fees Calculator"'), "Repaired, with a new name");
    save(good, "The name back");
    const r = await ok(client(dir).get(`/api/backtrack?connector=${JOB}&stage=8&days=365`));
    const fees = r.steps[7].modelChanges.map((m: any) => m.subject);
    expect(fees).toContain("The name back"); // compared with the version before it, which can be read
    expect(fees).not.toContain("Repaired, with a new name"); // the version before it cannot be read
    expect(fees).not.toContain("Broken by hand");
    expect(fees).toContain("Add the fees and interest stage to the statement job");
  });
});

describe("what is not committed yet", () => {
  const git = (cwd: string, ...args: string[]) =>
    execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@example.com", "-c", "protocol.file.allow=always", ...args], { cwd, encoding: "utf-8", stdio: ["ignore", "pipe", "pipe"] });

  test("is what git status says, file by file, but for line endings and what dp cannot compare", async () => {
    const dir = demoDir();
    const sub = tmpDir();
    git(sub, "init", "-q", "-b", "main");
    fs.writeFileSync(path.join(sub, "in_module.ts"), "export const s = 1;\n");
    git(sub, "add", "-A");
    git(sub, "commit", "-q", "-m", "module");

    const work = path.join(dir, "work");
    fs.mkdirSync(path.join(work, "ign"), { recursive: true });
    const put = (name: string, text: string) => fs.writeFileSync(path.join(work, name), text);
    const BIG = `${"export const x = 1;\n".repeat(60_000)}`; // over 1 MB
    fs.writeFileSync(path.join(dir, ".gitignore"), "*.gen.ts\nign/\n");
    fs.writeFileSync(path.join(dir, ".gitattributes"), "*.lfs.ts filter=lfs\nident.ts ident\n");
    for (const f of ["same.ts", "edited.ts", "endings.ts", "a name with spaces.ts", "stored.lfs.ts", "ident.ts"]) put(f, "one\ntwo\n");
    put("big.ts", BIG);
    fs.symlinkSync("same.ts", path.join(work, "link.ts"));
    git(dir, "init", "-q", "-b", "main");
    git(dir, "submodule", "add", "-q", sub, "work/module");
    git(dir, "add", "-A");
    git(dir, "commit", "-q", "-m", "one");
    put("edited.ts", "one\nTWO\n");
    put("endings.ts", "one\r\ntwo\r\n");
    put("a name with spaces.ts", "one\ntwo\nthree\n");
    put("stored.lfs.ts", "the real content\n");
    put("ident.ts", "one\ntwo\nthree\n");
    put("big.ts", `${BIG}more\n`);
    put("staged.ts", "new\n");
    git(dir, "add", "work/staged.ts");
    put("new.ts", "new\n");
    put("ignored.gen.ts", "log\n");
    put("ign/ignored.ts", "x\n");
    fs.mkdirSync(path.join(work, "nested"));
    git(path.join(work, "nested"), "init", "-q");
    put("nested/other_repo.ts", "x\n");

    const c = client(dir);
    await ok(c.patch("/api/elements/currency-converter", { codePaths: ["work"] }));
    const files = (await ok(c.get(`/api/backtrack?connector=${JOB}&stage=5&days=1`))).steps[5].files as { path: string; uncommitted: boolean }[];
    const dp = Object.fromEntries(files.map((f) => [f.path.slice("work/".length), f.uncommitted]));
    const status = Object.fromEntries(
      files.map((f) => {
        // The big and the filtered files are left out: dp cannot compare them, so it does not mark them.
        const name = f.path.slice("work/".length);
        const dirty = git(dir, "-c", "filter.lfs.clean=cat", "status", "--porcelain", "--", f.path).trim() !== "";
        return [name, ["big.ts", "stored.lfs.ts", "ident.ts", "endings.ts"].includes(name) ? false : dirty];
      }),
    );
    expect(Object.keys(dp).sort()).toEqual([
      "a name with spaces.ts",
      "big.ts",
      "edited.ts",
      "endings.ts",
      "ident.ts",
      "ign/ignored.ts",
      "ignored.gen.ts",
      "link.ts",
      "module/in_module.ts",
      "nested/other_repo.ts",
      "new.ts",
      "same.ts",
      "staged.ts",
      "stored.lfs.ts",
    ]);
    expect(dp).toEqual(status);
    expect(
      Object.keys(dp)
        .filter((k) => dp[k])
        .sort(),
    ).toEqual(["a name with spaces.ts", "edited.ts", "new.ts", "staged.ts"]);
  });

  test("before the first commit every file git would add is new, whole", async () => {
    const dir = demoDir();
    git(dir, "init", "-q");
    const r = await ok(client(dir).get(`/api/backtrack?connector=${JOB}&stage=5`));
    const f = r.steps[5].files[0];
    expect(f.uncommitted).toBe(true);
    const lines = fs.readFileSync(path.join(dir, f.path), "utf-8").trimEnd().split("\n").length;
    // The demo pins two functions of the file.
    expect(f.highlights).toEqual([
      { kind: "changed", from: 1, to: lines },
      { kind: "pinned", from: 7, to: 13, name: "convert" },
      { kind: "pinned", from: 19, to: 21, name: "roundCents" },
    ]);
  });
});

describe("the version shown", () => {
  const PDF = "sample_code/statements/render_pdf.ts";
  const CONVERT = "sample_code/statements/convert_currency.ts";
  const fileOf = (r: any, step: number, file: string) => r.steps[step].files.find((f: any) => f.path === file);

  test("a draft's planned edit and a planned new file are marked in the draft only, and are not called uncommitted", async () => {
    const dir = demoDir();
    expect(writeDemoHistory(dir, readDemoHistory(DEMO_DIR)!)).toBe(5);
    const c = client(dir);
    const id = (await ok(c.post("/api/drafts", { title: "Pages" }))).id;
    const d = c.at(`draft:${id}`);
    const url = `/api/backtrack?connector=${JOB}&stage=8`;
    const renderer = (await ok(c.get(url))).steps[8].elementId;
    const rows = fs.readFileSync(path.join(dir, PDF), "utf-8").split("\n");
    const at = rows.findIndex((l) => /return/.test(l));
    rows[at] = `${rows[at]} // planned`;
    await ok(d.put("/api/code/file", { path: PDF, content: rows.join("\n") }));
    await ok(d.post("/api/code/file", { path: "sample_code/statements/page_count.ts", content: "\nexport function pages(): number {\n  return 1;\n}\n", mapTo: renderer }));
    const inDraft = await ok(d.get(url));
    expect(fileOf(inDraft, 8, PDF).highlights).toEqual([{ kind: "changed", from: at + 1, to: at + 1 }]);
    expect(fileOf(inDraft, 8, PDF)).toMatchObject({ uncommitted: false, commitsInWindow: 0 });
    expect(fileOf(inDraft, 8, PDF).functions.filter((f: any) => f.changed)).toHaveLength(1);
    expect(fileOf(inDraft, 8, "sample_code/statements/page_count.ts")).toMatchObject({ uncommitted: false, highlights: [{ kind: "changed", from: 2, to: 4 }] });
    expect(fileOf(await ok(c.get(url)), 8, PDF).highlights).toEqual([]);
    // Without git too: the planned text is compared with the code folder's.
    fs.rmSync(path.join(dir, ".git"), { recursive: true, force: true });
    expect(fileOf(await ok(client(dir).at(`draft:${id}`).get(url)), 8, PDF).highlights).toEqual([{ kind: "changed", from: at + 1, to: at + 1 }]);
  });

  test("a git version: its history ends at that commit, the window counts back from it, and today's files are not asked", async () => {
    const dir = demoWithHistory();
    fs.appendFileSync(path.join(dir, CONVERT), "\nexport const TODAY = 1;\n");
    const subjects = execFileSync("git", ["log", "--format=%s"], { cwd: dir, encoding: "utf-8" }).trim().split("\n");
    const fees = subjects.indexOf("Add the fees and interest stage to the statement job");
    const r = await ok(client(dir).at(`ref:HEAD~${fees}`).get(`/api/backtrack?connector=${JOB}&stage=8`));
    // The window ends at that commit (six days before NOW), whatever the day is now.
    expect(r.until.slice(0, 10)).toBe("2026-11-09");
    expect(Date.parse(r.until) - Date.parse(r.since)).toBe(7 * 86_400_000);
    // The rounding change came four days later: it is not in this version's history, and the edit made today is not told.
    const convert = fileOf(r, 5, CONVERT);
    expect(convert.commits.map((x: any) => x.subject)).toEqual([]);
    expect(convert).toMatchObject({ uncommitted: false, highlights: [{ kind: "pinned", from: 7, to: 12, name: "convert" }] });
    expect(r.steps.filter((s: any) => s.recent).map((s: any) => s.name)).toEqual(["Apply fees and interest"]);
    expect(r.steps[7].files.flatMap((f: any) => f.commits.map((x: any) => x.subject))).toEqual(["Add the fees and interest stage to the statement job"]);
    expect((await ok(client(dir).get(`/api/backtrack?connector=${JOB}&stage=8`))).until).toBeNull();
  });

  test("changed lines are ranges of the text shown, and a function is marked when one of them is in it", async () => {
    const dir = demoWithHistory();
    const days = Math.ceil((Date.now() - NOW) / 86_400_000) + 14;
    const f = fileOf(await ok(client(dir).get(`/api/backtrack?connector=${JOB}&stage=8&days=${days}`)), 5, CONVERT);
    const rows = fs.readFileSync(path.join(dir, CONVERT), "utf-8").split("\n");
    const changed = f.highlights.filter((h: any) => h.kind === "changed");
    expect(changed.length).toBeGreaterThan(0);
    for (const h of changed) {
      expect(rows[h.from - 1]!.trim()).not.toBe("");
      expect(rows[h.to - 1]!.trim()).not.toBe("");
    }
    const text = changed.map((h: any) => rows.slice(h.from - 1, h.to).join("\n")).join("\n");
    expect(text).toContain("roundCents");
    expect(text).not.toContain("export function convertAll");
  });
});

describe("what key code pins", () => {
  const CONVERT = "sample_code/statements/convert_currency.ts";
  const TYPES = "sample_code/statements/types.ts";
  const url = `/api/backtrack?connector=${JOB}&stage=8`;
  const fileOf = (r: any, step: number, file: string) => r.steps[step].files.find((f: any) => f.path === file);
  const pinsOf = (r: any, step: number, file: string) => fileOf(r, step, file).highlights.filter((h: any) => h.kind === "pinned");
  const pin = (c: ReturnType<typeof client>, keyCode: unknown[]) => ok(c.patch("/api/elements/currency-converter", { keyCode }));

  test("a pin highlights its definition, or else the line its name is on, and leaves when it is removed", async () => {
    const c = client();
    await pin(c, [{ path: CONVERT, name: "convertAll" }, { path: CONVERT, name: "fxRate", line: 12 }, { path: CONVERT, name: "nowhere" }, { path: CONVERT }, { path: TYPES, name: "Transaction" }]);
    const r = await ok(c.get(url));
    expect(pinsOf(r, 5, CONVERT)).toEqual([
      { kind: "pinned", from: 12, to: 12, name: "fxRate" },
      { kind: "pinned", from: 15, to: 17, name: "convertAll" },
    ]);
    expect(pinsOf(r, 5, TYPES).map((h: any) => h.name)).toEqual(["Transaction"]);
    expect(fileOf(r, 5, CONVERT).pinOwner).toBe("currency-converter");
    await pin(c, []);
    expect(pinsOf(await ok(c.get(url)), 5, CONVERT)).toEqual([]);
  });

  test("a pin is the step's element's own: another element that shows the file does not have it", async () => {
    const c = client();
    const before = await ok(c.get(url));
    const fees = before.steps[7].elementId;
    const paths = (await ok(c.get("/api/state"))).elements.find((e: any) => e.id === fees).codePaths;
    await ok(c.patch(`/api/elements/${fees}`, { codePaths: [...paths, CONVERT] }));
    const r = await ok(c.get(url));
    expect(pinsOf(r, 5, CONVERT)).toHaveLength(2);
    expect(pinsOf(r, 7, CONVERT)).toEqual([]);
    expect(fileOf(r, 7, CONVERT).pinOwner).toBe(fees);
    // A file behind a flow step's relationship only is nobody's to pin there.
    const flow = "/api/backtrack?flow=flow-make-a-payment&step=1";
    const rel = (await ok(c.get(flow))).steps[0].relationshipId;
    await ok(c.patch(`/api/relationships/${rel}`, { codePaths: [CONVERT] }));
    expect(fileOf(await ok(c.get(flow)), 0, CONVERT)).toMatchObject({ pinOwner: null, highlights: [] });
  });

  test("a draft shows the pins it adds, main does not; a git version uses the pins of that version", async () => {
    const dir = demoWithHistory();
    const c = client(dir);
    const id = (await ok(c.post("/api/drafts", { title: "Pins" }))).id;
    const names = (r: any) => pinsOf(r, 5, CONVERT).map((h: any) => h.name);
    await pin(c.at(`draft:${id}`), [{ path: CONVERT, name: "convertAll" }]);
    expect(names(await ok(c.at(`draft:${id}`).get(url)))).toEqual(["convertAll"]);
    expect(names(await ok(c.get(url)))).toEqual(["convert", "roundCents"]);
    await pin(c, []);
    expect(names(await ok(c.get(url)))).toEqual([]);
    expect(names(await ok(c.at("ref:HEAD").get(url)))).toEqual(["convert", "roundCents"]);
  });
});

describe("what a file is asked by name tells no more than the file viewer shows (SEC-02)", () => {
  const url = `/api/backtrack?connector=${JOB}&stage=8`;
  const RIGHT = "Zx9quartzpepper41"; // the masked value, as a name
  const WRONG = "Zx9quartzpepper42";
  const DOT = ".github/scripts/deploy.ts";
  const ORDINARY = "sample_code/statements/deploy.ts";
  const text = ["export function deploy() {", "  return send();", "}", `export const API_KEY = "${RIGHT}";`, ""].join("\n");
  const git = (dir: string, ...args: string[]) =>
    execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...args], { cwd: dir, encoding: "utf-8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  const commit = (dir: string) => {
    git(dir, "add", "-A", "-f");
    git(dir, "commit", "-q", "-m", "work");
    return git(dir, "rev-parse", "HEAD");
  };
  const put = (dir: string, rel: string, body: string) => {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), body);
  };
  const fileOf = (r: any, file: string) => r.steps[5].files.find((f: any) => f.path === file);
  const kinds = (f: any) => f.highlights.map((h: any) => [h.kind, h.name ?? null, h.from, h.to]);

  /** The demo in a repository, with the two files as the code of the Currency converter (step 5). */
  function project(extra: Record<string, string> = {}): string {
    const dir = demoDir();
    git(dir, "init", "-q", "-b", "main");
    for (const [rel, body] of Object.entries({ [DOT]: text, [ORDINARY]: text, ...extra })) put(dir, rel, body);
    return dir;
  }
  const pins = (c: ReturnType<typeof client>, name: string, files = [DOT, ORDINARY]) =>
    ok(
      c.patch("/api/elements/currency-converter", {
        codePaths: files,
        keyCode: files.flatMap((p) => [
          { path: p, name },
          { path: p, name: "deploy" },
        ]),
      }),
    );
  /** Main, a draft and a git version, each with a pin by that name. The files are committed, so that all three have the same history. */
  async function versions(name: string, make = project): Promise<[string, ReturnType<typeof client>][]> {
    const dir = make();
    const c = client(dir);
    await pins(c, name);
    const sha = commit(dir);
    const { id } = await ok(c.post("/api/drafts", { title: "Pins" }));
    return [
      ["main", c],
      ["a draft", c.at(`draft:${id}`)],
      ["a git version", c.at(`ref:${sha}`)],
    ];
  }
  /** A file's answer without what differs between two repositories (the hashes and times of commits). */
  const told = async (c: ReturnType<typeof client>, file: string) => {
    const { commits, ...rest } = fileOf(await ok(c.get(url)), file);
    return { ...rest, commits: commits.length };
  };

  test("a right guess of a masked value and a wrong one give the same answer, at a dot path and in an ordinary file", async () => {
    const [right, wrong] = [await versions(RIGHT), await versions(WRONG)];
    for (const [i, [version, c]] of right.entries())
      for (const file of [DOT, ORDINARY]) {
        const answer = await told(c, file);
        expect([version, file, answer]).toEqual([version, file, await told(wrong[i]![1], file)]);
        // What the masked text does hold is still shown.
        expect(kinds(answer)).toEqual(expect.arrayContaining([["pinned", "deploy", 1, 3]]));
        expect(answer.functions).toMatchObject([{ name: "deploy", line: 1, changed: true }]);
        expect(answer.highlights.some((h: any) => h.kind === "changed")).toBe(true);
        // The highlight agrees with the key code check.
        const { entries } = await ok(c.get("/api/code/key?owner=currency-converter"));
        expect(entries.filter((e: any) => e.entry.path === file).map((e: any) => e.status)).toEqual(["name-missing", "ok"]);
      }
  });

  test("the functions of a file at a dot path come from its masked text", async () => {
    const token = `ghp_${"a1B2".repeat(9)}`; // masked by its shape, wherever it is
    for (const [version, c] of await versions(token, () => project({ [DOT]: `function ${token}() {}\nexport function deploy() {}\n` }))) {
      const r = await ok(c.get(url));
      expect([version, fileOf(r, DOT).functions.map((f: any) => f.name)]).toEqual([version, expect.arrayContaining(["deploy"])]);
      expect([version, JSON.stringify(r).includes(token)]).toEqual([version, false]);
    }
  });

  test("a dot file the gate does not open is listed with its commits, and with no function, line or pin; an ordinary one keeps its functions and changed lines", async () => {
    const closed: [string, (dir: string) => void][] = [
      ["must not open", (dir) => writeIntake(dir, { mustNotOpen: ["**/deploy.ts"] })],
      ["out of scope", (dir) => writeIntake(dir, { scope: { exclude: [DOT, ORDINARY] } })],
      ["an intake dp cannot read", (dir) => put(dir, "architecture/import/intake.json", "{ not json")],
    ];
    for (const [why, close] of closed) {
      const make = () => {
        const dir = project();
        close(dir);
        return dir;
      };
      for (const [version, c] of await versions("API_KEY", make)) {
        const r = await ok(c.get(url));
        const at = [why, version];
        const dot = fileOf(r, DOT);
        expect([...at, dot]).toEqual([...at, expect.objectContaining({ exists: true, functions: [], highlights: [], commitsInWindow: 1, uncommitted: false })]);
        const ordinary = fileOf(r, ORDINARY);
        expect([...at, ordinary.functions.length, [...new Set(ordinary.highlights.map((h: any) => h.kind))]]).toEqual([...at, 1, ["changed"]]);
      }
    }
  });

  test("a dot file with a name on the deny-list, or that is binary, is the same: nothing about its text", async () => {
    const files = [".github/scripts/secrets.ts", ".github/scripts/binary.ts"];
    const dir = project({ [files[0]!]: text, [files[1]!]: `${text}\u0000` });
    const c = client(dir);
    await pins(c, "API_KEY", files);
    // Not committed: a changed file would have every line marked.
    commit(dir);
    for (const f of files) put(dir, f, `${fs.readFileSync(path.join(dir, f), "utf-8")}export function more() {}\n`);
    const r = await ok(c.get(url));
    for (const f of files) expect(fileOf(r, f)).toMatchObject({ exists: true, functions: [], highlights: [], uncommitted: true });
  });
});

describe("what another step imports and uses", () => {
  const url = `/api/backtrack?connector=${JOB}&stage=8`;
  const CONVERT = "sample_code/statements/convert_currency.ts";
  const BALANCES = "sample_code/statements/balances.ts";
  const git = (dir: string, ...args: string[]) =>
    execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...args], { cwd: dir, encoding: "utf-8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  const put = (dir: string, rel: string, lines: string[]) => {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), [...lines, ""].join("\n"));
  };
  /** The imported highlights of each file of a step that has any: [name, from, to, steps]. */
  const used = (r: any, step: number): Record<string, unknown[]> =>
    Object.fromEntries(
      r.steps[step].files
        .map((f: any) => [f.path, f.highlights.filter((h: any) => h.kind === "imported").map((h: any) => [h.name, h.from, h.to, h.steps])])
        .filter(([, hs]: [string, unknown[]]) => hs.length),
    );
  /** Makes these files the code of the elements behind the steps (step number → files). */
  async function give(c: ReturnType<typeof client>, files: Record<number, string[]>): Promise<void> {
    const { steps } = await ok(c.get(url));
    for (const [step, codePaths] of Object.entries(files)) await ok(c.patch(`/api/elements/${steps[Number(step)].elementId}`, { codePaths }));
  }

  const LIB = [
    "export function convert() {", // 1
    "  return 1;",
    "}",
    "export class Rates {", // 4
    "  today() {",
    "    return 2;",
    "  }",
    "}",
    "export interface Rate {", // 9
    "  value: number;",
    "}",
    "export function unused() {}", // 12
  ];
  const USE = ['import { convert, Rates, type Rate } from "./lib";', "export const run = (r: Rate) => [convert(), new Rates().today(), r];"];

  test("reads the steps' files in one batch: only one with no text to give is read alone, and no size is asked for a text under the limit", async () => {
    const dir = demoDir();
    const big = "sample_code/statements/big.ts";
    fs.writeFileSync(path.join(dir, big), `${"x".repeat(1_000_000)}\n`);
    const c = client(dir);
    await give(c, { 5: [CONVERT, big] });
    const disk = new DiskCode(dir);
    const alone: string[] = [];
    const sized: string[] = [];
    const code = Object.assign(Object.create(disk) as CodeSource, {
      read: (rel: string) => {
        alone.push(rel);
        return disk.read(rel);
      },
      sizeOf: (rel: string) => {
        sized.push(rel);
        return disk.sizeOf(rel);
      },
    });
    const gate = { allows: () => true, closed: () => null, mask: (_rel: string, text: string) => text };
    const history = { codeDir: null, codeSha: null, working: disk, modelDir: null, modelSha: null, modelAt: null };
    const r = backtrack(demoWs(dir), code, gate, history, { connector: JOB, stage: 8 });
    expect(r.steps.flatMap((s) => s.files.map((x) => x.path))).toEqual(expect.arrayContaining([CONVERT, BALANCES, big]));
    expect([...new Set(alone)]).toEqual([big]);
    expect([...new Set(sized)]).toEqual([big]);
  });

  test("the demo's stages import only types from each other, so step 5 shows its pins and changes alone", async () => {
    const dir = demoWithHistory();
    const days = Math.ceil((Date.now() - NOW) / 86_400_000) + 14;
    const r = await ok(client(dir).get(`${url}&days=${days}`));
    expect(r.steps[5].files.find((f: any) => f.path === CONVERT).highlights.map((h: any) => [h.kind, h.from, h.to])).toEqual([
      ["pinned", 7, 13],
      ["changed", 10, 11],
      ["pinned", 19, 21],
      ["changed", 19, 21],
    ]);
    expect(r.steps.flatMap((_: unknown, i: number) => Object.keys(used(r, i)))).toEqual([]);
  });

  test("marks a function's lines and a class's first line, with the steps that use them; not a method, a type or an unnamed function", async () => {
    const dir = demoDir();
    fs.appendFileSync(path.join(dir, BALANCES), 'import { convertAll } from "./convert_currency";\nexport const all = convertAll;\n');
    const c = client(dir);
    // The demo's own files: step 6 now imports from step 5.
    expect(used(await ok(c.get(url)), 5)).toEqual({ [CONVERT]: [["convertAll", 15, 17, [6]]] });

    put(dir, "work/lib.ts", LIB);
    put(dir, "work/use.ts", USE);
    put(dir, "work/more.ts", ['import { convert } from "./lib";', "convert();"]);
    put(dir, "work/idle.ts", ['import "./lib";']);
    await give(c, { 5: ["work/lib.ts"], 6: ["work/use.ts"], 7: ["work/more.ts"], 8: ["work/idle.ts"] });
    const r = await ok(c.get(url));
    expect(used(r, 5)).toEqual({
      "work/lib.ts": [
        ["convert", 1, 3, [6, 7]],
        ["Rates", 4, 4, [6]],
      ],
    });
    expect(used(r, 6)).toEqual({});
  });

  test("a use inside the same step, a file's import of itself and an unclear import mark nothing", async () => {
    const dir = demoDir();
    put(dir, "work/lib.ts", LIB);
    put(dir, "work/use.ts", USE);
    put(dir, "work/self.py", ["from work.self import go", "def go():", "    pass"]);
    put(dir, "work/a/pkg/util.py", ["def helper():", "    pass"]);
    put(dir, "work/b/pkg/util.py", ["def helper():", "    pass"]);
    put(dir, "work/main.py", ["from pkg.util import helper", "helper()"]);
    const c = client(dir);
    await give(c, { 5: ["work/lib.ts", "work/use.ts", "work/self.py", "work/a/pkg/util.py"], 6: ["work/self.py", "work/main.py"] });
    const r = await ok(c.get(url));
    for (const i of [5, 6]) expect(used(r, i)).toEqual({});
    // With one file that the import can mean, it counts.
    fs.rmSync(path.join(dir, "work/b"), { recursive: true });
    expect(used(await ok(c.get(url)), 5)).toEqual({ "work/a/pkg/util.py": [["helper", 1, 2, [6]]] });
  });

  test("a file the gate closes marks nothing, as the imported or the importing one; with no gate nothing is marked", async () => {
    const closed: [string, (dir: string) => void][] = [
      ["the imported file", (dir) => writeIntake(dir, { mustNotOpen: ["work/lib.ts"] })],
      ["the importing file", (dir) => writeIntake(dir, { mustNotOpen: ["work/use.ts"] })],
      ["an intake dp cannot read", (dir) => put(dir, "architecture/import/intake.json", ["{ not json"])],
    ];
    for (const [why, close] of closed) {
      const dir = demoDir();
      put(dir, "work/lib.ts", LIB);
      put(dir, "work/use.ts", USE);
      const c = client(dir);
      await give(c, { 5: ["work/lib.ts"], 6: ["work/use.ts"] });
      expect([why, Object.keys(used(await ok(c.get(url)), 5))]).toEqual([why, ["work/lib.ts"]]);
      close(dir);
      expect([why, used(await ok(client(dir).get(url)), 5)]).toEqual([why, {}]);
    }
  });

  test("a masked value is not a use: a function named like it and one named otherwise give the same answer; a dot path has no marks", async () => {
    const RIGHT = "Zx9quartzpepper41";
    for (const folder of ["work", ".github/scripts"]) {
      const answers = [];
      for (const name of [RIGHT, "Zx9quartzpepper42"]) {
        const dir = demoDir();
        put(dir, `${folder}/lib.ts`, [`export function ${name}() {}`, "export function deploy() {}"]);
        put(dir, `${folder}/use.ts`, ['import * as lib from "./lib";', `export const API_KEY = "${RIGHT}";`, "lib.deploy();"]);
        const c = client(dir);
        await give(c, { 5: [`${folder}/lib.ts`], 6: [`${folder}/use.ts`] });
        answers.push(used(await ok(c.get(url)), 5));
      }
      // Imports of and into dot paths are not followed at all (importReader.ts).
      const marked: Record<string, unknown[]> = folder === "work" ? { "work/lib.ts": [["deploy", 2, 2, [6]]] } : {};
      expect([folder, answers]).toEqual([folder, [marked, marked]]);
    }
  });

  test("a draft and a git version use their own imports", async () => {
    const dir = demoDir();
    git(dir, "init", "-q", "-b", "main");
    put(dir, "work/lib.ts", LIB);
    put(dir, "work/use.ts", USE);
    const c = client(dir);
    await give(c, { 5: ["work/lib.ts"], 6: ["work/use.ts"] });
    git(dir, "add", "-A");
    git(dir, "commit", "-q", "-m", "work");
    const sha = git(dir, "rev-parse", "HEAD");
    const { id } = await ok(c.post("/api/drafts", { title: "Imports" }));
    const draft = c.at(`draft:${id}`);
    await ok(draft.put("/api/code/file", { path: "work/use.ts", content: 'import { unused } from "./lib";\nunused();\n' }));
    const names = async (at: ReturnType<typeof client>) => ((used(await ok(at.get(url)), 5)["work/lib.ts"] ?? []) as unknown[][]).map((h) => h[0]);
    expect(await names(draft)).toEqual(["unused"]);
    expect(await names(c)).toEqual(["convert", "Rates"]);
    put(dir, "work/use.ts", ["export const nothing = 1;"]);
    expect(await names(c)).toEqual([]);
    expect(await names(c.at(`ref:${sha}`))).toEqual(["convert", "Rates"]);
  });

  test("at most IMPORTED_MAX of a file, the first by line", async () => {
    const dir = demoDir();
    const names = Array.from({ length: IMPORTED_MAX + 5 }, (_, i) => `f${i}`);
    put(
      dir,
      "work/lib.ts",
      names.map((n) => `export function ${n}() {}`),
    );
    put(dir, "work/use.ts", ['import * as lib from "./lib";', ...names.map((n) => `lib.${n}();`)]);
    const c = client(dir);
    await give(c, { 5: ["work/lib.ts"], 6: ["work/use.ts"] });
    const got = used(await ok(c.get(url)), 5)["work/lib.ts"] as unknown[][];
    expect(got.map((h) => h[0])).toEqual(names.slice(0, IMPORTED_MAX));
  });

  test("a name with ? or ! behind it is marked where the importing file has just that; a setter is named without its =", async () => {
    const dir = demoDir();
    put(dir, "work/lib.rb", ["def valid?", "end", "def save!", "end", "def title=", "end", "def stale?", "end"]);
    put(dir, "work/use.rb", ['require_relative "lib"', "valid?(1) && save!", "title= 2", "stale?x", "stale"]);
    const c = client(dir);
    await give(c, { 5: ["work/lib.rb"], 6: ["work/use.rb"] });
    expect((used(await ok(c.get(url)), 5)["work/lib.rb"] as unknown[][]).map((h) => h[0])).toEqual(["valid?", "save!", "title"]);
  });

  test("of the names that are not one word, the first ODD_NAMES_MAX are looked for in an importing file", async () => {
    const dir = demoDir();
    const names = Array.from({ length: ODD_NAMES_MAX + 3 }, (_, i) => `does thing ${i}`);
    put(dir, "work/Lib.kt", ["package work", ...names.map((n) => `fun \`${n}\`() {}`), "fun plain() {}"]);
    put(dir, "work/Use.kt", ["package other", "import work.*", ...names.map((n) => `val x = \`${n}\`()`), "val y = plain()"]);
    const c = client(dir);
    await give(c, { 5: ["work/Lib.kt"], 6: ["work/Use.kt"] });
    const got = used(await ok(c.get(url)), 5)["work/Lib.kt"] as unknown[][];
    expect(got.map((h) => h[0])).toEqual([...names.slice(0, ODD_NAMES_MAX), "plain"]);
  });

  test("many names that the importing file does not have take no time that grows with both files", { timeout: 60_000 }, async () => {
    const dir = demoDir();
    put(
      dir,
      "work/lib.rb",
      Array.from({ length: 20_000 }, (_, i) => `def a${i}?\nend`),
    );
    put(dir, "work/use.rb", ['require_relative "lib"', ...Array.from({ length: 40_000 }, () => "other = other + 1")]);
    const c = client(dir);
    await give(c, { 5: ["work/lib.rb"], 6: ["work/use.rb"] });
    const from = performance.now();
    expect(used(await ok(c.get(url)), 5)).toEqual({});
    expect(performance.now() - from).toBeLessThan(3_000 * scaleFactor);
  });
});

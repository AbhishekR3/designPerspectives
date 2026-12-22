/** Backtracking: steps up to a stage or flow step, the code behind them, and their git history (demo history). */

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, test } from "vitest";
import { insideRepo, readDemoHistory, writeDemoHistory } from "../../src/demo/demoHistory.js";
import { findFunctions } from "../../src/core/codeMap.js";
import { DEMO_DIR } from "../../src/core/project.js";
import { client, demoDir, ok, tmpDir } from "./helpers.js";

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
      ["C", "class", 5, 5],
      ["d", "method", 6, 11],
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
      { kind: "pinned", from: 7, to: 14, name: "convert" },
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
    expect(convert).toMatchObject({ uncommitted: false, highlights: [{ kind: "pinned", from: 7, to: 13, name: "convert" }] });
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
      { kind: "pinned", from: 15, to: 18, name: "convertAll" },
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

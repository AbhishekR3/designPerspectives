/** The command line of the rules and the checklist (Wave 8): `dp check --preset` and `--fail-on` with their exit codes, alone, with `--json` and with `--hub`, and `dp checklist` as text and as JSON, which writes nothing. */

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { createElement } from "../../src/core/modelEdits.js";
import { initProject, Project } from "../../src/core/project.js";
import { changeRules } from "../../src/core/rules/settings.js";
import type { RulesChange } from "../../src/shared/rules.js";
import { copyDemoHub } from "../../src/server/hub.js";
import { FINDINGS_PER_RULE, type ChecklistResponse } from "../../src/shared/types.js";
import { client, demoDir, ok, tmpDir } from "./helpers.js";

const tsx = path.resolve("node_modules", ".bin", "tsx");
const dp = (...args: string[]) => spawnSync(tsx, ["src/cli.ts", ...args], { encoding: "utf-8", maxBuffer: 64 * 1024 * 1024 });
const rules = (dir: string, change: RulesChange): void => new Project(dir).edit((_ws, sc) => changeRules(sc, change));

/** A project with one system and `n` containers that have no description. */
function bare(n: number): string {
  const dir = tmpDir();
  initProject(dir, { name: "Bare" });
  new Project(dir).edit((ws) => {
    createElement(ws, { kind: "softwareSystem", name: "Shop", description: "Sells things." });
    for (let i = 1; i <= n; i++) createElement(ws, { kind: "container", parentId: "shop", name: `Box ${i}`, technology: "Node.js" });
  });
  return dir;
}

/** Every file of a folder with a hash of what it holds. */
function files(dir: string): Record<string, string> {
  const all = fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile());
  return Object.fromEntries(all.map((e) => path.join(e.parentPath, e.name)).map((f) => [f, createHash("sha1").update(fs.readFileSync(f)).digest("hex")]));
}

describe("dp check --fail-on", () => {
  it("warn fails on a warning as --strict does, and the last line says so with the counts; error, and no option, do not", () => {
    const dir = bare(1);
    const run = (...options: string[]): [number | null, string] => {
      const r = dp("check", dir, ...options);
      return [r.status, r.stdout];
    };
    const line = "! 1 element has no description: Box 1.\n";
    for (const options of [[], ["--fail-on", "error"]]) expect(run(...options), options.join(" ")).toEqual([0, `${line}OK (1 warning)\n`]);
    const failed = (option: string): string => `${line}Failed (1 warning): with ${option} a warning fails the check\n`;
    expect(run("--strict")).toEqual([1, failed("--strict")]);
    for (const options of [
      ["--fail-on", "warn"],
      ["--strict", "--fail-on", "warn"],
    ])
      expect(run(...options), options.join(" ")).toEqual([1, failed("--fail-on warn")]);
  });

  it("a rule made a problem fails the check with no option, as a problem of the model does", () => {
    const dir = bare(1);
    rules(dir, { overrides: { descriptions: { severity: "error" } } });
    const text = dp("check", dir);
    expect([text.status, text.stdout]).toEqual([1, "- 1 element has no description: Box 1.\nFailed (1 problem)\n"]);
    const json = dp("check", dir, "--json", "--fail-on", "error");
    expect(json.status).toBe(1);
    expect(JSON.parse(json.stdout)).toMatchObject({ errors: ["1 element has no description: Box 1."], warnings: [] });
    expect(JSON.parse(json.stdout)).not.toHaveProperty("modelErrors");
  });

  it("--strict with --fail-on error is refused, whatever else is asked for, and so is a level or a preset there is none of", () => {
    const dir = bare(1);
    const refused: [string[], RegExp][] = [
      [["--strict", "--fail-on", "error"], /'--strict' cannot be used with option '--fail-on error'/],
      [["--fail-on", "error", "--strict", "--json"], /'--strict' cannot be used with option '--fail-on error'/],
      [["--strict", "--fail-on", "error", "--hub"], /'--strict' cannot be used with option '--fail-on error'/],
      [["--fail-on", "info"], /Allowed choices are warn, error/],
      [["--preset", "nope"], /Allowed choices are c4-basics/],
    ];
    for (const [options, says] of refused) {
      const r = dp("check", dir, ...options);
      expect([r.status, r.stdout], options.join(" ")).toEqual([1, ""]);
      expect(r.stderr, options.join(" ")).toMatch(says);
    }
  });

  it("with --hub fails on a warning of any project, and --json still answers", () => {
    const hub = tmpDir();
    copyDemoHub(hub);
    const project = path.join(hub, "payments");
    new Project(project).edit((ws) => void createElement(ws, { kind: "softwareSystem", name: "Bare One" }));
    const plain = dp("check", hub, "--hub");
    expect(plain.status, plain.stdout).toBe(0);
    expect(plain.stdout).toMatch(/^! \[payments\] \d+ elements? ha(s|ve) no description: .*Bare One/m);
    const strict = dp("check", hub, "--hub", "--fail-on", "warn");
    expect([strict.status, strict.stdout.trim().split("\n").at(-1)]).toEqual([
      1,
      expect.stringMatching(/^Failed \(\d+ warnings?(, \d+ acknowledged)?\): with --fail-on warn a warning fails the check$/),
    ]);
    const json = dp("check", hub, "--hub", "--json", "--fail-on", "warn");
    expect(json.status).toBe(1);
    expect(JSON.parse(json.stdout).warnings.length).toBeGreaterThan(0);
  });
});

describe("dp check --preset", () => {
  it("runs a preset the project switched off, twice named or once, and changes no file", () => {
    const dir = bare(2);
    rules(dir, { presets: { "c4-basics": false } });
    const before = files(dir);
    expect(dp("check", dir, "--strict").stdout).toBe('i Switched off in this project: "C4 basics".\nOK\n');
    const with1 = dp("check", dir, "--strict", "--preset", "c4-basics");
    expect([with1.status, with1.stdout]).toEqual([1, "! 2 elements have no description: Box 1, Box 2.\nFailed (1 warning): with --strict a warning fails the check\n"]);
    expect(dp("check", dir, "--preset", "c4-basics", "--preset", "c4-basics").stdout).toBe("! 2 elements have no description: Box 1, Box 2.\nOK (1 warning)\n");
    expect(files(dir)).toEqual(before);
  });

  it("says as a note what a preset asked for could not judge, and nothing of dp's own checks", () => {
    const dir = demoDir({ withSampleRecords: true });
    const notes = (...options: string[]): string[] => {
      const r = dp("check", dir, "--strict", ...options);
      expect(r.status, r.stdout).toBe(0);
      return r.stdout.split("\n").filter((l) => l.startsWith("i Not checked"));
    };
    // The demo has two lines at its queue that say nothing about data. That its code was never scanned is no note here: the Findings page has it.
    expect(notes("--preset", "event-driven")).toEqual([
      expect.stringMatching(
        /^i Not checked, "Events do not go round in a loop": 2 lines between a container and a queue have no data letters, .*: API Application → Event Stream, Event Stream → Data Warehouse\. /,
      ),
    ]);
    expect(notes()).toEqual([]);
  });

  it("--json lists every finding, also past what one answer of the server holds", () => {
    const n = FINDINGS_PER_RULE + 20;
    const r = JSON.parse(dp("check", bare(n), "--json").stdout);
    expect(r.findings).toHaveLength(n);
    expect(r).not.toHaveProperty("more");
  });
});

describe("dp checklist", () => {
  it("prints each item under its section with its state, its answer and dp's own result, then the counts, and writes nothing", async () => {
    const dir = demoDir();
    const c = client(dir);
    await ok(c.post("/api/checklist", { text: "Ask Ana about the queue", section: "People" }));
    const q = await ok(c.post("/api/checklist", { text: "Who pays?", kind: "question", section: "People" }));
    await ok(c.patch(`/api/checklist/${q.id}`, { status: "done", answer: "The bank." }));
    await ok(c.post("/api/checklist/starters/start"));
    const before = files(dir);
    const r = dp("checklist", dir);
    expect([r.status, r.stderr]).toEqual([0, ""]);
    const lines = r.stdout.split("\n");
    expect(lines[0]).toBe("People");
    expect(lines).toContain("  open     Ask Ana about the queue");
    expect(lines).toContain("  done     Question: Who pays?");
    expect(lines.some((l) => /^ {11}Answer( \(.+\))?: The bank\.$/.test(l))).toBe(true);
    expect(lines).toContain("           dp: Every line says what flows.");
    const shown = await ok(c.get("/api/checklist"));
    const { open, done, skipped, wrong, total } = (shown as ChecklistResponse).summary;
    expect(lines.at(-2)).toBe(`${open} open, ${done} done, ${skipped} skipped, ${wrong} wrong; ${total} in all.`);
    expect(JSON.parse(dp("checklist", dir, "--json").stdout)).toEqual(shown);
    expect(files(dir)).toEqual(before);
  });

  it("exits 0 with open items, with none, and with a file it cannot read, and 2 where there is no model", () => {
    const dir = demoDir();
    expect(dp("checklist", dir).stdout).toMatch(/^The checklist has no item\. /);
    fs.mkdirSync(path.join(dir, "architecture", "checklist"));
    fs.writeFileSync(path.join(dir, "architecture", "checklist", "k-0123456789.json"), "{ nope");
    const r = dp("checklist", dir);
    expect(r.status).toBe(0);
    expect(r.stdout).toMatch(/^Cannot be read: .*k-0123456789\.json \(/m);
    const none = dp("checklist", tmpDir());
    expect([none.status, none.stdout]).toEqual([2, ""]);
  });

  it("reads the single file of an earlier dp and leaves it as it is, and prints no control character of an item", () => {
    const dir = demoDir();
    const file = path.join(dir, "architecture", "checklist.json");
    const item = { id: "k-0123456789", text: "Ring\u001b[31m the\nbell", kind: "task", section: "Old", status: "open", source: "person", at: "2026-01-01T10:00:00.000Z" };
    fs.writeFileSync(file, JSON.stringify({ version: 1, items: [item] }));
    const before = files(dir);
    const r = dp("checklist", dir);
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout.split("\n").slice(0, 2)).toEqual(["Old", expect.stringMatching(/^ {2}open {5}Ring .*the bell$/)]);
    expect(r.stdout).not.toContain("\u001b");
    expect(files(dir)).toEqual(before);
  });
});

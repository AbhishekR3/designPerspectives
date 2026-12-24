/** `dp metrics` (Wave 7): the text, JSON and CSV of the model's figures, and its exit codes. */

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { METRICS_EXIT } from "../../src/cli.js";
import { initProject } from "../../src/core/project.js";
import { demoDir, tmpDir } from "./helpers.js";

const tsx = path.resolve("node_modules", ".bin", "tsx");
const dp = (...args: string[]) => spawnSync(tsx, ["src/cli.ts", "metrics", ...args], { encoding: "utf-8" });

describe("dp metrics", () => {
  it("prints the level asked for as a table, JSON or CSV", () => {
    const dir = demoDir();
    const text = dp(dir, "--level", "system");
    expect(text.status, text.stderr).toBe(METRICS_EXIT.ok);
    expect(text.stdout).toMatch(/^Systems\n\nName +Ca +Ce +I +Lines +Cycle\n/);
    expect(text.stdout).toContain("Cycle on System landscape: ");
    expect(text.stdout).not.toContain("Containers");
    expect(Object.keys(JSON.parse(dp(dir, "--level", "container", "--json").stdout).levels)).toEqual(["container"]);
    expect(dp(dir, "--csv").stdout).toMatch(/^ID,Name,Level,Parent ID,Parent,Ca,Ce,Instability,Lines,Cycle\r\n/);
  });

  it("refuses --json with --csv and a folder with no model", () => {
    expect(dp(demoDir(), "--json", "--csv").status).toBe(METRICS_EXIT.notMeasured);
    expect(dp(tmpDir()).status).toBe(METRICS_EXIT.noModel);
  });
});

const EVIL = "Bad\u001b[31mred\u202eName\nTwo";
/** A project with the names a spreadsheet or a terminal could be hurt by: a system "=HYPERLINK(1)", a comma and quotes, control characters. */
function hostile(): string {
  const dir = tmpDir();
  initProject(dir);
  const system = (id: string, name: string, to: string[], containers: object[] = []) => ({
    id,
    name,
    containers,
    relationships: to.map((d) => ({ id: `${id}--${d}`, sourceId: id, destinationId: d, description: "Uses" })),
  });
  const softwareSystems = [
    system("formula", "=HYPERLINK(1)", ["comma"]),
    system("comma", 'Shop, the "big" one', ["evil"]),
    system("evil", EVIL, ["formula"], [{ id: "inner", name: "+Inner", relationships: [] }]),
  ];
  fs.writeFileSync(path.join(dir, "architecture", "workspace.json"), JSON.stringify({ name: "Hostile", model: { people: [], softwareSystems }, views: {} }));
  return dir;
}

describe("dp metrics output", () => {
  it("prints the three levels in order, each with its coverage and where it is counted", () => {
    const out = dp(demoDir());
    expect(out.status, out.stderr).toBe(METRICS_EXIT.ok);
    const at = ["Systems\n\n", "Containers\n\n", "Components\n\n"].map((h) => out.stdout.indexOf(h));
    expect(at.every((i) => i >= 0)).toBe(true);
    expect(at).toEqual([...at].sort((a, b) => a - b));
    expect(out.stdout).toMatch(/Name +System +Ca +Ce +I +Lines +Cycle/);
    expect(out.stdout).toMatch(/Name +Container +Ca +Ce +I +Lines +Cycle/);
    expect(out.stdout.match(/From \d+ modelled lines?\. A dependency that is not drawn is not counted\./g)).toHaveLength(3);
    expect(out.stdout).toContain("Counted on the system landscape.");
  });

  it("prints every level and its examples as JSON, with names not changed", () => {
    const r = dp(hostile(), "--json");
    expect(r.status, r.stderr).toBe(METRICS_EXIT.ok);
    const json = JSON.parse(r.stdout);
    expect(Object.keys(json)).toEqual(["levels", "examples"]);
    expect(Object.keys(json.levels)).toEqual(["system", "container", "component"]);
    expect(json.levels.system.rows.map((x: { id: string }) => x.id)).toEqual(["formula", "comma", "evil"]);
    expect(json.examples.system.dependents).toEqual(["evil"]);
  });

  it("guards a CSV cell that starts like a formula, and quotes a comma and quotes", () => {
    const r = dp(hostile(), "--csv");
    expect(r.status, r.stderr).toBe(METRICS_EXIT.ok);
    const lines = r.stdout.split("\r\n");
    expect(lines).toHaveLength(6);
    expect(lines[1]).toMatch(/^formula,'=HYPERLINK\(1\),system,,,1,1,0\.50,2,"/);
    expect(lines[2]).toContain('comma,"Shop, the ""big"" one",system,,,1,1,0.50,2,');
    // The child is listed where the model has it, with its parent's cleaned name and a guarded name.
    expect(lines[4]).toMatch(/^inner,'\+Inner,container,evil,/);
    expect(lines[4]).toMatch(/,0,0,,0,$/);
    expect(r.stdout.startsWith("\uFEFF")).toBe(false);
  });

  it.each([[[]], [["--csv"]]])("lets no control or direction character of a name reach the output (%s)", (args) => {
    const out = dp(hostile(), ...args).stdout;
    expect(out).toContain("red");
    expect(out).not.toContain("\u001b");
    expect(out).not.toContain("\u202e");
    expect(out).not.toContain("red\nName");
    expect(out).not.toContain("Name\nTwo");
  });

  it("refuses a level that does not exist with exit 1 and prints nothing", () => {
    const r = dp(demoDir(), "--level", "code");
    expect(r.status).toBe(METRICS_EXIT.notMeasured);
    expect(r.stdout).toBe("");
    expect(r.stderr).toContain("component");
  });

  it("exits 1 for a model with a problem, with the sentence on stderr and nothing on stdout", () => {
    const dir = hostile();
    const file = path.join(dir, "architecture", "workspace.json");
    const ws = JSON.parse(fs.readFileSync(file, "utf-8"));
    ws.model.softwareSystems.push({ id: "comma", name: "Twice", relationships: [] });
    fs.writeFileSync(file, JSON.stringify(ws));
    const r = dp(dir);
    expect(r.status).toBe(METRICS_EXIT.notMeasured);
    expect(r.stdout).toBe("");
    expect(r.stderr).toContain('share the ID "comma"');
  });
});

const LONG = "L".repeat(100);
/** 25 systems that depend on each other in a ring (their IDs hold a control character), one with a long name and no line. */
function ringProject(): string {
  const dir = tmpDir();
  initProject(dir);
  const id = (i: number) => `s\u001b${String(i).padStart(2, "0")}`;
  const softwareSystems = [
    ...Array.from({ length: 25 }, (_, i) => ({
      id: id(i),
      name: `N${String(i).padStart(2, "0")}`,
      relationships: [{ id: `r${i}`, sourceId: id(i), destinationId: id((i + 1) % 25), description: "Uses" }],
    })),
    { id: "lone", name: LONG, relationships: [] },
  ];
  fs.writeFileSync(path.join(dir, "architecture", "workspace.json"), JSON.stringify({ name: "Ring", model: { people: [], softwareSystems }, views: {} }));
  return dir;
}

describe("dp metrics of a long cycle and a long name", () => {
  const dir = ringProject();
  // The project is removed after each test, so both outputs are read at once.
  const text = dp(dir, "--level", "system").stdout;
  const csv = dp(dir, "--level", "system", "--csv").stdout;

  it("prints 0 for Ca and Ce of an element with no lines, and a dash only for instability", () => {
    expect(text).toMatch(new RegExp(`^${LONG} +0 +0 +— +0$`, "m"));
    expect(csv).toContain(`lone,${LONG},system,,,0,0,,0,\r\n`);
  });

  it("does not let a name longer than 60 characters widen the column", () => {
    const header = text.split("\n").find((l) => l.startsWith("Name "))!;
    expect(header.indexOf("Ca")).toBe(62);
    expect(text).toMatch(/^N00 {60}1 /m);
  });

  it("cleans IDs in the CSV, and names 20 members of a cycle and then how many more", () => {
    expect(csv).not.toContain("\u001b");
    const members = Array.from({ length: 20 }, (_, i) => `N${String(i).padStart(2, "0")}`).join(", ");
    const first = csv.split("\r\n")[1]!;
    expect(first.endsWith(`"${members} and 5 more"`)).toBe(true);
  });
});

/** `dp metrics` (Wave 7): the text, JSON and CSV of the model's figures, and its exit codes. */

import { spawnSync } from "node:child_process";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { METRICS_EXIT } from "../../src/cli.js";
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

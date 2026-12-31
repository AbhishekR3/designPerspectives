/** The package contents check: it passes on a realistic file list and on the real package, and fails on private, stray or missing files. */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { checkPackageFiles } from "../../scripts/check-package.js";
import { tmpDir } from "./helpers.js";

const ROOT = path.resolve(__dirname, "../..");
const good = [
  "package.json",
  "README.md",
  "LICENSE",
  "dist/cli.js",
  "dist/export/exportProcess.js",
  "dist/help/corpus.json",
  "static/index.html",
  "static/assets/app.js",
  "static/assets/licences.txt",
  "static/assets/logos.json",
  "static-export/assets/app.js",
  "static-export/assets/licences.txt",
  "demo/workspace.json",
  "demo/sample_code/config.example.env",
];

describe("the command", () => {
  it("has one name in the package: with a second one that differs only in capitals npm cannot install it on a Mac", () => {
    const { bin } = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8")) as { bin: Record<string, string> };
    expect(bin).toEqual({ dp: "dist/cli.js" });
  });

  it.skipIf(!fs.existsSync(path.join(ROOT, "dist/cli.js")))("starts under each spelling of its name", () => {
    const { version } = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8")) as { version: string };
    for (const name of ["dp", "dP", "DP", "Dp"]) {
      const link = path.join(tmpDir(), name);
      fs.symlinkSync(path.join(ROOT, "dist/cli.js"), link);
      expect(execFileSync(process.execPath, [link, "--version"], { encoding: "utf8" }).trim(), name).toBe(`designPerspectives ${version}`);
    }
  });
});

describe("checkPackageFiles", () => {
  it("passes on a realistic list", () => {
    expect(checkPackageFiles(good)).toEqual([]);
  });

  it.each([
    ["local/notes.md", "local/"],
    ["demo/.dp/bmo.json", ".dp/"],
    ["docs/x.pdf", "PDF"],
    ["dist/foo.pdf", "PDF"],
    ["dist/cli.js.map", "sourcemaps"],
    ["src/cli.ts", "outside"],
    ["tests/x.ts", "outside"],
    ["demo/.env", "env file"],
    ["demo/credentials.key", "credentials.key"],
  ])("fails on %s", (planted, text) => {
    const problems = checkPackageFiles([...good, planted]);
    expect(problems.some((p) => p.startsWith(planted) && p.includes(text))).toBe(true);
  });

  it("fails when static/index.html or dist/cli.js is missing", () => {
    expect(checkPackageFiles(good.filter((p) => p !== "static/index.html"))).toEqual(["static/index.html: required file is missing"]);
    expect(checkPackageFiles(good.filter((p) => p !== "dist/cli.js"))).toEqual(["dist/cli.js: required file is missing"]);
  });

  it("fails when no demo file ships", () => {
    expect(checkPackageFiles(good.filter((p) => !p.startsWith("demo/")))).toEqual(["demo/: no demo file in the package"]);
  });

  it.skipIf(!fs.existsSync(path.join(ROOT, "dist/cli.js")))(
    "passes on the real npm pack list",
    () => {
      const out = execFileSync("npm", ["pack", "--dry-run", "--ignore-scripts", "--json"], { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], maxBuffer: 64 * 1024 * 1024 });
      const paths = (JSON.parse(out) as { files: { path: string }[] }[])[0]?.files.map((f) => f.path) ?? [];
      expect(checkPackageFiles(paths)).toEqual([]);
    },
    60000,
  );
});

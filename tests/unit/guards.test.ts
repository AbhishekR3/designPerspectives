/** Each guard rail of Wave 28a fails when it should: a planted route, flag, exit code, permission or dp.* key; a planted package path; a changed fixture byte or format. */

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { checkPackageFiles } from "../../scripts/check-package.js";
import { buildSurface, diffSurface, SURFACE_CHANGED, SURFACE_FILE, surfaceReport, type Surface } from "../../scripts/surface.js";
import { program } from "../../src/cli.js";
import { Project } from "../../src/core/project.js";
import { tmpDir } from "./helpers.js";

const ROOT = path.resolve(__dirname, "../..");
const stored = () => JSON.parse(fs.readFileSync(SURFACE_FILE, "utf8")) as Surface;

describe("surface guard fails when the surface changes", () => {
  it("a route planted in the real app is reported, with the fix message", async () => {
    const live = await buildSurface({
      extendApp: (app) => {
        app.post("/api/planted", (c) => c.json({}));
      },
    });
    const d = diffSurface(stored(), live);
    expect(d.added).toEqual(["route POST /api/planted -> unlisted"]);
    expect(d.removed).toEqual([]);
    expect(surfaceReport(d)).toContain(SURFACE_CHANGED);
  });

  it("a flag added to a real command is reported", async () => {
    const p = program();
    p.commands.find((c) => c.name() === "check")!.option("--planted-flag <x>", "planted");
    const d = diffSurface(stored(), await buildSurface({ program: p }));
    expect(d.removed).toEqual([]);
    expect(d.added).toHaveLength(1);
    expect(d.added[0]).toContain("command dp check: option");
    expect(d.added[0]).toContain("--planted-flag <x>");
  });

  it("a changed exit code, a changed permission and a planted dp.* key are reported", () => {
    const base = stored();
    const exit = structuredClone(base);
    exit.exitCodes.check!.problems = 3;
    expect(diffSurface(base, exit)).toEqual({ added: ["exit code dp check: problems = 3"], removed: ["exit code dp check: problems = 1"] });

    const perm = structuredClone(base);
    const r = perm.routes.find((x) => x.permission !== "open")!;
    const was = r.permission;
    r.permission = "admin-planted";
    expect(diffSurface(base, perm)).toEqual({ added: [`route ${r.method} ${r.path} -> admin-planted`], removed: [`route ${r.method} ${r.path} -> ${was}`] });

    const key = structuredClone(base);
    key.dpPropertyKeys.push("dp.planted");
    expect(diffSurface(base, key)).toEqual({ added: ["dP property dp.planted"], removed: [] });
  });

  it("npm run surface:check exits 0 on the clean tree", () => {
    const r = spawnSync("npx", ["tsx", "scripts/surface.ts", "--check"], { cwd: ROOT, encoding: "utf8" });
    expect(r.status, r.stderr).toBe(0);
  }, 120000);
});

describe("package guard fails on bad lists", () => {
  const good = [
    "package.json",
    "README.md",
    "LICENSE",
    "dist/cli.js",
    "dist/export/exportProcess.js",
    "dist/help/corpus.json",
    "static/index.html",
    "static/assets/licences.txt",
    "static/assets/logos.json",
    "static-export/assets/app.js",
    "static-export/assets/licences.txt",
    "demo/workspace.json",
  ];
  it("names the planted or missing path", () => {
    expect(checkPackageFiles(good)).toEqual([]);
    expect(checkPackageFiles([...good, "local/ideas.md"]).join("\n")).toContain('local/ideas.md: private or generated folder "local/"');
    expect(checkPackageFiles(good.filter((p) => p !== "static/index.html"))).toEqual(["static/index.html: required file is missing"]);
    expect(checkPackageFiles([...good, "demo/hub/.dp/credentials.json"]).join("\n")).toContain("demo/hub/.dp/credentials.json");
    expect(checkPackageFiles([...good, "docs/decisions.pdf"]).join("\n")).toContain("docs/decisions.pdf");
  });
});

describe("compat guard fails when bytes change", () => {
  const small = path.join(ROOT, "tests", "fixtures", "compat", "0.6.0", "small");
  const copy = () => {
    const root = tmpDir();
    fs.cpSync(small, root, { recursive: true });
    return root;
  };
  const file = (root: string) => path.join(root, "architecture", "workspace.json");
  const noopSave = (root: string) => {
    const p = new Project(root);
    p.write(p.workspace, p.sidecar);
    return fs.readFileSync(file(root));
  };

  it("a semantic byte change is kept by a no-op save (compared with the input) and differs from the original fixture", () => {
    const root = copy();
    const original = fs.readFileSync(file(root), "utf8");
    const changed = original.replace(/"description": "/, '"description": "Changed ');
    expect(changed).not.toBe(original);
    fs.writeFileSync(file(root), changed);
    const saved = noopSave(root);
    expect(saved.equals(Buffer.from(changed))).toBe(true);
    expect(saved.equals(Buffer.from(original))).toBe(false);
    expect(saved.equals(fs.readFileSync(path.join(small, "architecture", "workspace.json")))).toBe(false);
  });

  it("a formatting-only change (no trailing newline, extra indentation) makes the no-op save differ", () => {
    const root = copy();
    const original = fs.readFileSync(file(root), "utf8");
    expect(original.endsWith("\n")).toBe(true);
    const noNewline = original.replace(/\n$/, "");
    fs.writeFileSync(file(root), noNewline);
    expect(noopSave(root).equals(Buffer.from(noNewline))).toBe(false);

    const root2 = copy();
    const compact = JSON.stringify(JSON.parse(original));
    fs.writeFileSync(file(root2), compact);
    expect(noopSave(root2).equals(Buffer.from(compact))).toBe(false);
  });
});

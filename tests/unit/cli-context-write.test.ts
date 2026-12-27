/** `dp context --write` as a command (Wave 22): what it prints, its exit codes, how a project folder in the wrong place is answered, what does not go with it, and `--as`. */

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { CONTEXT_EXIT } from "../../src/cli.js";
import * as ops from "../../src/core/modelEdits.js";
import { Project } from "../../src/core/project.js";
import { presetRoles, saveRoles } from "../../src/core/roles.js";
import { writeIntake } from "../../src/import/intake.js";
import { client, demoDir, ok, tmpDir } from "./helpers.js";
import { shop } from "./visibleFixture.js";

const tsx = path.resolve("node_modules", ".bin", "tsx");
const dpIn = (cwd: string, ...args: string[]) => spawnSync(tsx, [path.resolve("src", "cli.ts"), "context", ...args], { encoding: "utf-8", cwd });
const dp = (...args: string[]) => dpIn(process.cwd(), ...args);

const fileOf = (dir: string): string => path.join(dir, "architecture", "CONTEXT.md");
const read = (file: string): string => fs.readFileSync(file, "utf-8");

describe("dp context --write", { timeout: 90_000 }, () => {
  it("writes architecture/CONTEXT.md, says so in one line, and does nothing the second time", () => {
    const dir = demoDir();
    const first = dp(dir, "--write");
    expect([first.status, first.stderr]).toEqual([CONTEXT_EXIT.ok, ""]);
    const size = `${(fs.statSync(fileOf(dir)).size / 1024).toFixed(1)} KB`;
    expect(first.stdout).toBe(`Wrote ${fileOf(dir)} (${size}).\n`);
    expect(read(fileOf(dir))).toMatch(/^<!-- dp:context v1 sha256:[0-9a-f]{64} -->\n# The architecture of this project\n/);
    const before = fs.statSync(fileOf(dir)).mtimeMs;
    const again = dp(dir, "--write");
    expect([again.status, again.stdout, again.stderr]).toEqual([CONTEXT_EXIT.ok, `${fileOf(dir)} already holds exactly this (${size}): nothing was written.\n`, ""]);
    expect(fs.statSync(fileOf(dir)).mtimeMs).toBe(before);
    fs.appendFileSync(fileOf(dir), "Ours.\n");
    const changed = dp(dir, "--write");
    expect([changed.status, changed.stdout]).toEqual([CONTEXT_EXIT.refused, ""]);
    expect(changed.stderr).toContain("somebody changed the file since dp wrote it");
    expect(read(fileOf(dir))).toMatch(/Ours\.\n$/);
  });

  it("takes the project from the folder it runs in, and a file from there too, with the project before or after it", () => {
    const { root } = shop();
    expect(dpIn(root, "--write").stdout).toMatch(/^Wrote architecture\/CONTEXT\.md \(\d+\.\d KB\)\.\n$/);
    expect(dpIn(root, "--write", "AGENTS.md").stdout).toMatch(/^Wrote AGENTS\.md /);
    const beside = tmpDir();
    expect(dpIn(beside, root, "--write", "one.md").stdout).toMatch(/^Wrote one\.md /);
    expect(dpIn(beside, "--write", "two.md", root).stdout).toMatch(/^Wrote two\.md /);
    for (const file of [path.join(root, "AGENTS.md"), path.join(beside, "one.md"), path.join(beside, "two.md")]) expect(read(file)).toBe(read(fileOf(root)));
  });

  it("answers a project folder in the place of the file with the way to write it", () => {
    const { root } = shop();
    const r = dpIn(path.dirname(root), "--write", `./${path.basename(root)}`);
    // The folder it runs in has no model, which is what a person sees first.
    expect(r.status).toBe(CONTEXT_EXIT.noModel);
    const inside = dpIn(root, "--write", root);
    expect([inside.status, inside.stdout]).toEqual([CONTEXT_EXIT.refused, ""]);
    expect(inside.stderr).toBe(`${root}: that is a folder, and --write takes a file. When it is the project folder, it goes before --write: dp context ${root} --write. Nothing was written.\n`);
    expect(fs.existsSync(fileOf(root))).toBe(false);
    expect(dp("--help").stdout.replace(/\s+/g, " ")).toContain("the project folder goes first: dp context ./my-project --write");
  });

  it("refuses what is about the pack of one target, and a target", () => {
    const { root } = shop();
    for (const more of [["--for", "code"], ["--for", "explain"], ["--code"], ["--json"]]) {
      const r = dp(root, "--write", path.join(root, "a.md"), ...more);
      expect([r.status, r.stdout]).toEqual([CONTEXT_EXIT.refused, ""]);
      expect(r.stderr).toBe("--for, --code and --json are about the pack of one target, and --write writes the whole model. Write it as: dp context [path] --write [file]. Nothing was written.\n");
    }
    const two = dp("web", root, "--write");
    expect(two.status).toBe(CONTEXT_EXIT.refused);
    expect(two.stderr).toContain("--write takes no target, only the project folder.");
    expect([fs.existsSync(fileOf(root)), fs.existsSync(path.join(root, "a.md"))]).toEqual([false, false]);
  });

  it("ends with 2 without a model, and says that a part cannot be named", () => {
    const empty = tmpDir();
    const r = dp(empty, "--write");
    expect([r.status, r.stdout]).toEqual([CONTEXT_EXIT.noModel, ""]);
    const part = dpIn(shop().root, "web", "--write");
    expect(part.status).toBe(CONTEXT_EXIT.noModel);
    expect(part.stderr).toContain("There is no folder web. With --write no part of the model is named: the first word is the project folder.");
    expect(fs.readdirSync(empty)).toEqual([]);
  });

  it("without --write a missing target is an error as before, and a target prints its pack", () => {
    const none = dp();
    expect([none.status, none.stdout]).toEqual([1, ""]);
    expect(none.stderr).toMatch(/^error: missing required argument 'target'\n/);
    const { root } = shop();
    const pack = dp("web", root);
    expect([pack.status, pack.stderr]).toEqual([CONTEXT_EXIT.ok, ""]);
    expect(pack.stdout).toContain("# Context for");
    expect(fs.existsSync(fileOf(root))).toBe(false);
  });

  it("--as leaves out what the role cannot see and says for whom the file is; a project that hides something needs it", () => {
    const { root } = shop();
    saveRoles(root, [...presetRoles(), { id: "guest", name: "Outside guest", permissions: ["open"], defaultLens: "architect", cannotSee: ["Access: Secret"] }], null);
    const unsaid = dp(root, "--write");
    expect([unsaid.status, unsaid.stdout]).toEqual([CONTEXT_EXIT.refused, ""]);
    expect(unsaid.stderr).toContain("say which role this is for: --as ROLE");
    const everything = dp(root, "--write", "--as", "architect");
    expect(everything.status).toBe(CONTEXT_EXIT.refused);
    expect(everything.stderr).toContain("the role Architect sees parts that Outside guest cannot see");
    expect(fs.existsSync(fileOf(root))).toBe(false);
    const guest = dp(root, "--write", "--as", "guest");
    expect([guest.status, guest.stderr]).toEqual([CONTEXT_EXIT.ok, ""]);
    expect(guest.stdout).toMatch(/^Wrote .*CONTEXT\.md \(\d+\.\d KB\), as the role Outside guest sees it\.\n$/);
    expect(read(fileOf(root))).toContain("The web");
    expect(read(fileOf(root))).not.toMatch(/vault|keys/i);
    const apart = path.join(tmpDir(), "all.md");
    expect(dp(root, "--write", apart, "--as", "architect").status).toBe(CONTEXT_EXIT.ok);
    expect(read(apart)).toContain("The vault");
  });

  it("judges code paths by the folder of --code-root, and by dp's own list of dot paths, which is the same on every computer", async () => {
    const p = shop((ws, sc) => ops.updateElement(ws, sc, "web", { codePaths: ["pages"] }));
    const code = tmpDir();
    // There the pages are a link into a folder that the intake closes.
    writeIntake(p.root, { mustNotOpen: ["closed/**"] });
    fs.mkdirSync(path.join(code, "closed"));
    fs.symlinkSync("closed", path.join(code, "pages"));
    expect(dp(p.root, "--write").status).toBe(CONTEXT_EXIT.ok);
    expect(read(fileOf(p.root))).toContain("(code pages)");
    const other = path.join(tmpDir(), "a.md");
    expect(dp(p.root, "--write", other, "--code-root", code).status).toBe(CONTEXT_EXIT.ok);
    expect(read(other)).not.toContain("(code pages)");

    // A dot path this computer added for itself.
    await ok(client(p.root).put("/api/code/dot-paths", { added: [".build"] }));
    const file = path.join(p.dir, "workspace.json");
    fs.writeFileSync(file, read(file).replaceAll('\\"src/orders\\"', '\\"src/orders\\", \\".build\\"'));
    expect(ops.storedCodePaths(ops.buildIndex(new Project(p.root).workspace).el("orders"))).toEqual(["src/orders", ".build"]);
    expect(dp(p.root, "--write").status).toBe(CONTEXT_EXIT.ok);
    expect(read(fileOf(p.root))).toContain('"The orders" (code src/orders)');
  });

  it("prints no control character of a name that was typed", () => {
    const { root } = shop();
    const r = dp(root, "--write", path.join(root, "a\u001b[2J.md"));
    expect(r.status).toBe(CONTEXT_EXIT.refused);
    expect(r.stderr).not.toContain("\u001b");
  });
});

/** `dp export html` on the command line: nothing is written without --yes, the --out rules, the option errors, --as, hiding rules, exit codes and replacing an earlier export. */

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { presetRoles, rolesPath, serializeRoles } from "../../src/core/roles.js";
import { demoDir, tmpDir } from "./helpers.js";
import { dp, gitCommit, readFolder, smallProject, snapshotOfFolder } from "./exportFixture.js";

const out = () => path.join(tmpDir(), "site");
const exp = (dir: string, o: string, ...rest: string[]) => dp("export", "html", dir, "--out", o, "--date", "2026-12-01", ...rest);
const stray = (parent: string) => fs.readdirSync(parent).filter((n) => /^\..*\.dp-export-/.test(n));

describe("without --yes", () => {
  it("prints the report and writes nothing", () => {
    const dir = demoDir();
    const o = out();
    const r = exp(dir, o);
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain("In the export");
    expect(r.stdout).toContain("content hash");
    expect(r.stdout).toContain("Nothing was written");
    expect(fs.existsSync(o)).toBe(false);
    expect(stray(path.dirname(o))).toEqual([]);
  });

  it("with --yes writes the folder", () => {
    const o = out();
    const r = exp(demoDir(), o, "--yes");
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain("Wrote");
    expect([...readFolder(o).keys()]).toEqual(expect.arrayContaining(["index.html", "data/index.js", "assets/app.js"]));
  });
});

describe("the --out rules", () => {
  const refused = (dir: string, o: string, ...rest: string[]) => {
    const r = exp(dir, o, "--yes", ...rest);
    expect(r.status, r.stdout + r.stderr).toBe(1);
    return r.stderr;
  };

  it("refuses architecture/, .dp/, the project, the code folder and a parent of either", () => {
    const dir = demoDir();
    const before = snapshotOfFolder(dir);
    expect(refused(dir, path.join(dir, "architecture"))).toContain("architecture");
    expect(refused(dir, path.join(dir, "architecture", "site"))).toContain("architecture");
    expect(refused(dir, path.join(dir, ".dp"))).toContain(".dp");
    expect(refused(dir, path.join(dir, ".dp", "site"))).toContain(".dp");
    expect(refused(dir, dir)).toContain("project folder");
    expect(refused(dir, path.dirname(dir))).toContain("holds the project folder");
    const code = path.join(dir, "src-code");
    fs.mkdirSync(code);
    expect(refused(dir, code, "--code-root", code)).toContain("code folder");
    const elsewhere = tmpDir();
    const sub = path.join(elsewhere, "code");
    fs.mkdirSync(sub);
    expect(refused(dir, elsewhere, "--code-root", sub)).toContain("holds the code folder");
    expect(snapshotOfFolder(dir)).toEqual(before);
  });

  it("accepts a new subfolder of the project", () => {
    const dir = demoDir();
    const r = exp(dir, path.join(dir, "public"), "--yes");
    expect(r.status, r.stderr).toBe(0);
    expect(fs.existsSync(path.join(dir, "public", "index.html"))).toBe(true);
  });

  it("refuses a non-empty folder that is not an earlier export, and leaves it alone", () => {
    const o = tmpDir();
    fs.writeFileSync(path.join(o, "mine.txt"), "keep");
    expect(refused(demoDir(), o)).toContain("not empty");
    expect(fs.readdirSync(o)).toEqual(["mine.txt"]);
    // an index.html without the marker is not an export either
    const p = tmpDir();
    fs.writeFileSync(path.join(p, "index.html"), "<html></html>");
    expect(refused(demoDir(), p)).toContain("not empty");
  });

  it("treats a folder with only a .DS_Store as empty", () => {
    const o = tmpDir();
    fs.writeFileSync(path.join(o, ".DS_Store"), "x");
    const r = exp(demoDir(), o, "--yes");
    expect(r.status, r.stderr).toBe(0);
    expect(fs.existsSync(path.join(o, "index.html"))).toBe(true);
  });

  it("refuses an earlier export with an extra file in it", () => {
    const o = out();
    expect(exp(demoDir(), o, "--yes").status).toBe(0);
    fs.writeFileSync(path.join(o, "extra.txt"), "x");
    expect(refused(demoDir(), o)).toContain("not empty");
    expect(fs.existsSync(path.join(o, "extra.txt"))).toBe(true);
  });

  it("refuses a link and a file", () => {
    const base = tmpDir();
    const real = path.join(base, "real");
    fs.mkdirSync(real);
    const link = path.join(base, "link");
    fs.symlinkSync(real, link);
    expect(refused(demoDir(), link)).toContain("link");
    expect(fs.readdirSync(real)).toEqual([]);
    const file = path.join(base, "file");
    fs.writeFileSync(file, "x");
    expect(refused(demoDir(), file)).toContain("file");
  });

  it("replaces an earlier export whole and leaves no temporary folder", () => {
    const dir = demoDir();
    const o = out();
    expect(exp(dir, o, "--yes").status).toBe(0);
    const first = snapshotOfFolder(o);
    const r = dp("export", "html", dir, "--out", o, "--date", "2027-01-02", "--yes");
    expect(r.status, r.stderr).toBe(0);
    const second = snapshotOfFolder(o);
    expect(second).not.toEqual(first);
    expect(fs.readFileSync(path.join(o, "data", "index.js"), "utf8")).toContain("2027-01-02");
    expect(fs.readFileSync(path.join(o, "data", "index.js"), "utf8")).not.toContain("2026-12-01");
    expect(stray(path.dirname(o))).toEqual([]);
  });
});

describe("options", () => {
  it("--without with an unknown name is an error", () => {
    const o = out();
    const r = exp(demoDir(), o, "--without", "nonsense", "--yes");
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("nonsense");
    expect(r.stderr).toContain("comments");
    expect(fs.existsSync(o)).toBe(false);
  });

  it("--with code, attachments, import-review and bmo-runs exit 1: not available yet", () => {
    for (const name of ["code", "attachments", "import-review", "bmo-runs"]) {
      const o = out();
      const r = exp(demoDir(), o, "--with", name, "--yes");
      expect(r.status, name).toBe(1);
      expect(r.stderr).toContain("not available yet");
      expect(fs.existsSync(o)).toBe(false);
    }
  });

  it("--with and --without take a comma list and repeats", () => {
    const o = out();
    const r = exp(demoDir(), o, "--without", "comments,costs", "--without", "links", "--with", "checklist", "--yes");
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain("--without comments");
    expect(r.stdout).toContain("--without links");
    expect(r.stdout).toContain("Checklist items");
  });

  it("a bad --date is an error", () => {
    const o = out();
    const r = dp("export", "html", demoDir(), "--out", o, "--date", "2026-13-40", "--yes");
    expect(r.status).toBe(1);
    expect(fs.existsSync(o)).toBe(false);
  });

  it("--model draft:x is refused", () => {
    const o = out();
    const r = exp(demoDir(), o, "--model", "draft:x", "--yes");
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("draft");
    expect(fs.existsSync(o)).toBe(false);
  });

  it("--out is required", () => {
    const r = dp("export", "html", demoDir());
    expect(r.status).not.toBe(0);
    expect(r.stderr).toContain("--out");
  });
});

describe("--as", () => {
  it("an unknown role is an error", () => {
    const o = out();
    const r = exp(demoDir(), o, "--as", "nosuchrole", "--yes");
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("nosuchrole");
    expect(fs.existsSync(o)).toBe(false);
  });

  it("a role of a project without hiding rules works, and the page and the report name it", () => {
    const dir = demoDir();
    const o = out();
    const r = exp(dir, o, "--as", "viewer", "--yes");
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain("Exported as Viewer (viewer)");
    const index = fs.readFileSync(path.join(o, "data", "index.js"), "utf8");
    expect(index).toContain('"role":"Viewer"');
  });
});

describe("hiding rules", () => {
  it("a role that cannot see a tag, in roles nobody accepted here, refuses the export and writes nothing, with or without --as", () => {
    const dir = demoDir();
    const roles = presetRoles();
    roles.push({ id: "outsider", name: "Outsider", permissions: ["open"], defaultLens: roles[0]!.defaultLens, cannotSee: ["Internal"] });
    fs.writeFileSync(rolesPath(dir), serializeRoles(roles)); // pending: written, not accepted
    for (const extra of [[], ["--as", "outsider"]]) {
      const o = out();
      const r = exp(dir, o, "--yes", ...extra);
      expect(r.status, r.stdout + r.stderr).toBe(1);
      expect(r.stderr).toContain("hiding rules");
      expect(fs.existsSync(o)).toBe(false);
      expect(stray(path.dirname(o))).toEqual([]);
    }
  });

  it("a hiding rule in the exported commit refuses it without --as, even when the roles on disk are clean", () => {
    const dir = demoDir();
    const roles = presetRoles();
    roles.push({ id: "outsider", name: "Outsider", permissions: ["open"], defaultLens: roles[0]!.defaultLens, cannotSee: ["Internal"] });
    fs.writeFileSync(rolesPath(dir), serializeRoles(roles));
    const sha = gitCommit(dir, "With a hiding rule", "2025-03-14T10:00:00Z");
    fs.rmSync(rolesPath(dir));
    const o = out();
    const r = exp(dir, o, "--model", `ref:${sha}`, "--yes");
    expect(r.status, r.stdout + r.stderr).toBe(1);
    expect(r.stderr).toContain("hiding rules");
    expect(fs.existsSync(o)).toBe(false);
  });
});

describe("secret-looking values", () => {
  it("refuses with exit 1, writes nothing, never prints the value; --allow-secret-looking goes ahead", async () => {
    const { dir, c, ids } = await smallProject();
    const token = "ghp_" + "a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8";
    expect((await c.patch(`/api/elements/${ids.web}`, { notes: `use ${token}` })).status).toBe(200);
    const o = out();
    const r = exp(dir, o, "--yes");
    expect(r.status).toBe(1);
    expect(r.stdout).toContain("element:web.dp.notes");
    expect(r.stdout + r.stderr).not.toContain(token);
    expect(fs.existsSync(o)).toBe(false);
    const ok = exp(dir, o, "--yes", "--allow-secret-looking", "element:web.dp.notes");
    expect(ok.status, ok.stdout + ok.stderr).toBe(0);
    expect(ok.stdout).toContain("allowed by you");
    expect(ok.stdout + ok.stderr).not.toContain(token);
  });
});

describe("exit 2", () => {
  it("a folder with no model", () => {
    const o = out();
    const r = exp(tmpDir(), o, "--yes");
    expect(r.status, r.stderr).toBe(2);
    expect(fs.existsSync(o)).toBe(false);
  });

  it("a ref that cannot be read", () => {
    const dir = demoDir();
    gitCommit(dir, "Start", "2025-03-14T10:00:00Z");
    const o = out();
    const r = exp(dir, o, "--model", "ref:no-such-ref", "--yes");
    expect(r.status, r.stderr).toBe(2);
    expect(fs.existsSync(o)).toBe(false);
  });

  it("a ref in a folder that is not a git repository", () => {
    const o = out();
    const r = exp(demoDir(), o, "--model", "ref:HEAD", "--yes");
    expect(r.status, r.stderr).toBe(2);
    expect(fs.existsSync(o)).toBe(false);
  });
});

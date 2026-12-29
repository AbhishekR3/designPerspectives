/** `dp export html` on the command line: nothing is written without --yes, the --out rules, the option errors, --as, hiding rules, exit codes and replacing an earlier export; --single-file and --with attachments, with a secret in an attached file. */

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { presetRoles, rolesPath, serializeRoles } from "../../src/core/roles.js";
import { demoDir, tmpDir } from "./helpers.js";
import { dp, filesProject, gitCommit, readFolder, smallProject, snapshotOfFolder } from "./exportFixture.js";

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

  it("--with code, import-review and bmo-runs exit 1: not available yet", () => {
    for (const name of ["code", "import-review", "bmo-runs"]) {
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

// Each of them starts dp several times.
describe("--single-file and --with attachments", { timeout: 60_000 }, () => {
  const one = (dir: string, file: string, ...rest: string[]) => exp(dir, file, "--single-file", "--with", "attachments", ...rest);

  it("prints the report and writes nothing; with --yes it writes the one file, whose SHA-256 the report gives, and a second run replaces it", async () => {
    const { dir, c, ids } = await filesProject();
    const file = path.join(tmpDir(), "to", "snapshot.html");
    const preview = one(dir, file);
    expect(preview.status, preview.stderr).toBe(0);
    expect(preview.stdout).toContain("Attached files: 4 (4 files in the export, ");
    expect(preview.stdout).toMatch(/Nothing was written\. Run again with --yes to write .*snapshot\.html\.\n$/);
    expect(fs.existsSync(path.dirname(file))).toBe(false);

    const hashOf = () => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
    const written = one(dir, file, "--yes");
    expect(written.status, written.stderr).toBe(0);
    const said = /^One file \(\d\.\d MB\); SHA-256 of the file, as `shasum -a 256` gives it: ([0-9a-f]{64})$/m;
    const first = hashOf();
    expect([said.exec(preview.stdout)?.[1], said.exec(written.stdout)?.[1]]).toEqual([first, first]);
    expect(written.stdout).toContain(`Wrote one file to ${fs.realpathSync(file)} (hash ${first.slice(0, 12)}).`);
    expect(fs.readdirSync(path.dirname(file))).toEqual(["snapshot.html"]);

    expect((await c.patch(`/api/elements/${ids.web}`, { notes: "A later word." })).status).toBe(200);
    expect(one(dir, file, "--yes").status).toBe(0);
    expect(hashOf()).not.toBe(first);
    expect(fs.readdirSync(path.dirname(file))).toEqual(["snapshot.html"]);
  });

  it("the wrong kind of --out exits 1 and changes nothing: the hint names the flag, and a page of somebody else stays", async () => {
    const { dir } = await smallProject();
    const to = tmpDir();
    fs.writeFileSync(path.join(to, "mine.html"), "mine");
    for (const [r, says] of [
      [exp(dir, path.join(to, "new.html"), "--yes"), "Add --single-file to write one file"],
      [exp(dir, path.join(to, "new"), "--single-file", "--yes"), "has to be a file name that ends in .html"],
      [exp(dir, path.join(to, "mine.html"), "--single-file", "--yes"), "is not an earlier export as one file"],
    ] as const) {
      expect([r.status, r.stdout]).toEqual([1, ""]);
      expect(r.stderr).toContain(says);
    }
    expect(snapshotOfFolder(to)).toEqual({ "mine.html": Buffer.from("mine").toString("base64") });
    expect(exp(tmpDir(), path.join(to, "new.html"), "--single-file", "--yes").status).toBe(2); // no model there
  });

  it("a key in an attached text file exits 1 in both forms, writes nothing and is not printed; its name in the report lets it through", async () => {
    const { dir, c, ids } = await smallProject();
    const key = "sk_live_" + "9aB3dE5fG7hJ2kL4mN6pQ8rS"; // in two pieces: whole, a push of this file would be refused
    const { hash } = (await c.upload(`payments: ${key}\n`, "settings.txt")).json() as { hash: string };
    expect((await c.post(`/api/elements/${ids.web}/attachments`, { add: [{ hash, name: "settings.txt" }] })).status).toBe(200);
    const to = tmpDir();
    const file = path.join(to, "snapshot.html");
    const field = `attachment:${hash.slice(0, 12)}`;
    for (const r of [one(dir, file, "--yes"), exp(dir, path.join(to, "site"), "--with", "attachments", "--yes")]) {
      expect(r.status).toBe(1);
      expect(r.stdout).toContain(`- ${field}: the attached file settings.txt looks like it holds a secret value`);
      expect(r.stdout + r.stderr).not.toContain(key);
    }
    expect(fs.readdirSync(to)).toEqual([]);
    const allowed = one(dir, file, "--yes", "--allow-secret-looking", field);
    expect(allowed.status, allowed.stdout + allowed.stderr).toBe(0);
    expect(allowed.stdout).toContain(`- ${field}: the attached file settings.txt looks like it holds a secret value (a password, key, token or connection string) (allowed by you)`);
    expect(allowed.stdout + allowed.stderr).not.toContain(key);
    expect(fs.readdirSync(to)).toEqual(["snapshot.html"]);
  });

  it("a character that a terminal acts on, in the name of a folder, is printed as a space: in the report, in what was written and in a refusal", async () => {
    const { dir } = await smallProject();
    const odd = path.join(tmpDir(), "a\u001b[31mred\u0007");
    const shown = "a [31mred ";
    // eslint-disable-next-line no-control-regex -- control characters are exactly what this looks for
    const control = /[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/;
    for (const [out, ...rest] of [[path.join(odd, "snapshot.html"), "--single-file"], [path.join(odd, "site")]] as const) {
      for (const yes of [[], ["--yes"]]) {
        const r = exp(dir, out, ...rest, ...yes);
        expect(r.status, r.stderr).toBe(0);
        expect(r.stdout).toContain(`Into: ${fs.realpathSync(path.dirname(path.dirname(out)))}${path.sep}${shown}${path.sep}`);
        expect(r.stdout.trimEnd().split("\n").at(-1)).toContain(shown);
        expect(r.stdout + r.stderr).not.toMatch(control);
      }
      expect(fs.existsSync(out)).toBe(true);
    }
    for (const r of [exp(dir, path.join(odd, "site.html")), exp(path.join(odd, "nothing"), path.join(odd, "x.html"), "--single-file"), exp(dir, path.join(odd, "site", "assets"), "--yes")]) {
      expect(r.status).toBeGreaterThan(0);
      expect(r.stderr).toContain(shown);
      expect(r.stdout + r.stderr).not.toMatch(control);
    }
  });
});

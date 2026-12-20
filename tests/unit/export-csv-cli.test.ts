/** `dp export csv` (Wave 27, PRO-24): the file written with --out and standard output, a git version, a draft and a bad ref, the --out rules, hiding rules, exit codes, and the same bytes as the page's download. */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { acceptRoles, presetRoles, rolesPath, serializeRoles } from "../../src/core/roles.js";
import { initProject } from "../../src/core/project.js";
import { elementsCsv } from "../../src/shared/elementsCsv.js";
import { client, demoDir, ok, tmpDir } from "./helpers.js";
import { gitCommit, readFolder, smallProject } from "./exportFixture.js";

const tsx = path.resolve("node_modules", ".bin", "tsx");
/** Run `dp export csv` with the output as bytes. */
const csv = (...args: string[]) => {
  const r = spawnSync(tsx, ["src/cli.ts", "export", "csv", ...args]);
  return { status: r.status, out: r.stdout, text: r.stdout.toString("utf-8"), err: r.stderr.toString("utf-8") };
};
const outFile = () => path.join(tmpDir(), "elements.csv");
const BOM = Buffer.from([0xef, 0xbb, 0xbf]);
const snapshot = (dir: string) => JSON.stringify([...readFolder(dir)].map(([k, v]) => [k, v.toString("base64")]));

describe("standard output", () => {
  it("writes the header and a row per element, with no byte order mark, and changes nothing on disk", async () => {
    const dir = demoDir();
    const before = snapshot(dir);
    const r = csv(dir);
    expect(r.status, r.err).toBe(0);
    expect(r.out.subarray(0, 3).equals(BOM)).toBe(false);
    expect(r.text.startsWith("ID,Name,Type,Parent ID,Parent,Technology,Owner,Owner inherited from,Tag: ")).toBe(true);
    const count = (await ok(client(dir).get("/api/state"))).elements.length;
    expect(r.text.split("\r\n")).toHaveLength(count + 2); // the header, one row per element, and the empty piece after the last CRLF
    expect(snapshot(dir)).toBe(before);
  });

  it("gives the same bytes twice", () => {
    const dir = demoDir();
    expect(csv(dir).out.equals(csv(dir).out)).toBe(true);
  });

  it("an empty model gives the header line alone", () => {
    const dir = tmpDir();
    initProject(dir);
    const r = csv(dir);
    expect(r.status, r.err).toBe(0);
    expect(r.text).toMatch(/^ID,Name,Type,Parent ID,Parent,Technology,Owner,Owner inherited from[^\r\n]*\r\n$/);
  });

  it("--model main is the default", () => {
    const dir = demoDir();
    expect(csv(dir, "--model", "main").out.equals(csv(dir).out)).toBe(true);
  });
});

describe("--out", () => {
  it("writes the file with a byte order mark and then exactly the standard output bytes, and says so", () => {
    const dir = demoDir();
    const file = outFile();
    const stdout = csv(dir);
    const r = csv(dir, "--out", file);
    expect(r.status, r.err).toBe(0);
    expect(r.text).toMatch(/^Wrote \d+ elements to /);
    expect(r.text).toContain(file);
    const bytes = fs.readFileSync(file);
    expect(bytes.subarray(0, 3).equals(BOM)).toBe(true);
    expect(bytes.subarray(3).equals(stdout.out)).toBe(true);
  });

  it("is the bytes of elementsCsv with bom: true over GET /api/state", async () => {
    const dir = demoDir();
    const file = outFile();
    expect(csv(dir, "--out", file).status).toBe(0);
    const st = await ok(client(dir).get("/api/state"));
    expect(fs.readFileSync(file).equals(Buffer.from(elementsCsv(st.elements, st.tagGroups, { bom: true }), "utf-8"))).toBe(true);
  });

  it("replaces an existing file, and leaves no half-written file beside it", () => {
    const dir = demoDir();
    const file = outFile();
    fs.writeFileSync(file, "old");
    expect(csv(dir, "--out", file).status).toBe(0);
    expect(fs.readFileSync(file, "utf-8").startsWith("﻿ID,Name")).toBe(true);
    expect(fs.readdirSync(path.dirname(file))).toEqual(["elements.csv"]);
  });

  it("refuses a file inside architecture/ or .dp/ with exit 1 and writes nothing", () => {
    const dir = demoDir();
    const before = snapshot(dir);
    for (const sub of ["architecture", ".dp", path.join("architecture", "decisions")]) {
      fs.mkdirSync(path.join(dir, sub), { recursive: true });
      const target = path.join(dir, sub, "x.csv");
      const r = csv(dir, "--out", target);
      expect(r.status, sub).toBe(1);
      expect(r.err).toContain("Nothing was written");
      expect(fs.existsSync(target)).toBe(false);
    }
    expect(snapshot(dir)).toBe(before); // only files are compared: the empty .dp/ folder is the test's own
  });

  it("refuses a folder with exit 1", () => {
    const dir = demoDir();
    const folder = tmpDir();
    const r = csv(dir, "--out", folder);
    expect(r.status).toBe(1);
    expect(r.err).toContain("folder");
    expect(fs.readdirSync(folder)).toEqual([]);
  });

  it("refuses a file in a folder that does not exist with exit 1", () => {
    const r = csv(demoDir(), "--out", path.join(tmpDir(), "no", "such", "x.csv"));
    expect(r.status).toBe(1);
  });

  it("a file in the project folder itself, outside architecture/ and .dp/, is written", () => {
    const dir = demoDir();
    const file = path.join(dir, "elements.csv");
    expect(csv(dir, "--out", file).status).toBe(0);
    expect(fs.existsSync(file)).toBe(true);
  });
});

describe("a git version", () => {
  it("--model ref:HEAD reads the commit, not the files on disk", async () => {
    const { dir, c, ids } = await smallProject();
    const sha = gitCommit(dir, "Small", "2025-03-14T10:00:00Z");
    await ok(c.post("/api/elements", { kind: "container", parentId: ids.shop, name: "Added later" }));
    const head = csv(dir, "--model", "ref:HEAD");
    const bySha = csv(dir, "--model", `ref:${sha}`);
    expect(head.status, head.err).toBe(0);
    expect(head.out.equals(bySha.out)).toBe(true);
    expect(head.text).not.toContain("Added later");
    expect(csv(dir).text).toContain("Added later");
    expect(head.text.split("\r\n")).toHaveLength(9); // header, 7 elements, closing piece
    // The file written for a commit has the byte order mark too.
    const file = outFile();
    expect(csv(dir, "--model", `ref:${sha}`, "--out", file).status).toBe(0);
    expect(fs.readFileSync(file).subarray(3).equals(head.out)).toBe(true);
  });
});

describe("exit codes", () => {
  it("a draft is refused with 1", () => {
    const r = csv(demoDir(), "--model", "draft:something");
    expect(r.status).toBe(1);
    expect(r.err).toContain("A draft is never exported");
    expect(r.out.length).toBe(0);
  });

  it("anything else that is not main or ref: is refused with 1", () => {
    expect(csv(demoDir(), "--model", "yesterday").status).toBe(1);
    expect(csv(demoDir(), "--model", "ref:").status).toBe(1);
  });

  it("a ref that does not exist is 2", () => {
    const { dir } = { dir: demoDir() };
    gitCommit(dir, "Demo", "2025-03-14T10:00:00Z");
    const r = csv(dir, "--model", "ref:no-such-branch");
    expect(r.status).toBe(2);
    expect(r.out.length).toBe(0);
  });

  it("a ref in a folder that is not a git repository is 2", () => {
    expect(csv(demoDir(), "--model", "ref:HEAD").status).toBe(2);
  });

  it("no model is 2", () => {
    const empty = tmpDir();
    const r = csv(empty);
    expect(r.status).toBe(2);
    expect(r.err).toContain("architecture/workspace.json");
  });

  it("a commit without a model is 2", () => {
    const dir = tmpDir();
    fs.writeFileSync(path.join(dir, "README.md"), "hi");
    gitCommit(dir, "No model", "2025-03-14T10:00:00Z");
    fs.mkdirSync(path.join(dir, "architecture"), { recursive: true });
    expect(csv(dir, "--model", "ref:HEAD").status).toBe(2);
  });

  it("is 0 on success", () => {
    expect(csv(demoDir()).status).toBe(0);
  });
});

describe("hiding rules", () => {
  const withHidingRole = (dir: string, accept: boolean) => {
    const roles = presetRoles();
    roles.push({ id: "outsider", name: "Outsider", permissions: ["open"], defaultLens: roles[0]!.defaultLens, cannotSee: ["Internal"] });
    fs.writeFileSync(rolesPath(dir), serializeRoles(roles));
    if (accept) acceptRoles(dir, null);
  };

  it.each([[false], [true]])("a role that cannot see something refuses with 1 and writes nothing (accepted: %s)", (accept) => {
    const dir = demoDir();
    withHidingRole(dir, accept);
    const file = outFile();
    const r = csv(dir, "--out", file);
    expect(r.status, r.err).toBe(1);
    expect(r.err).toContain("hiding rules");
    expect(fs.existsSync(file)).toBe(false);
    const std = csv(dir);
    expect(std.status).toBe(1);
    expect(std.out.length).toBe(0);
  });

  it("a hiding rule in the commit refuses it, even when the roles on disk are clean", () => {
    const dir = demoDir();
    withHidingRole(dir, false);
    const sha = gitCommit(dir, "With a hiding rule", "2025-03-14T10:00:00Z");
    fs.rmSync(rolesPath(dir));
    expect(csv(dir).status).toBe(0);
    const r = csv(dir, "--model", `ref:${sha}`);
    expect(r.status, r.err).toBe(1);
    expect(r.err).toContain("hiding rules");
  });

  it("roles with nothing hidden do not refuse", () => {
    const dir = demoDir();
    fs.writeFileSync(rolesPath(dir), serializeRoles(presetRoles()));
    expect(csv(dir).status).toBe(0);
  });
});

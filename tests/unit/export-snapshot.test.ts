/** The bytes of a static export: the same input gives the same folder, a one-word change touches only the files that carry it, no local path leaks, /state is read-only, a git ref exports the commit, and the project is left as it was. */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { BANK_DIR, initProject } from "../../src/core/project.js";
import { readAnswers } from "../../src/export/exportReport.js";
import { client, demoDir, ok, tmpDir } from "./helpers.js";
import { filesWith, gitCommit, readFolder, runExport, smallProject, snapshotOfFolder, stateOf, writeOut } from "./exportFixture.js";

const treeOf = (dir: string): Record<string, string> => {
  const out: Record<string, string> = {};
  const walk = (d: string) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) {
        out[path.relative(dir, p) + "/"] = "";
        walk(p);
      } else out[path.relative(dir, p)] = fs.readFileSync(p).toString("base64");
    }
  };
  walk(dir);
  return out;
};

describe("the demo export", () => {
  it("is byte for byte the same twice", async () => {
    const dir = demoDir();
    const a = await writeOut(dir);
    const b = await writeOut(dir);
    expect(snapshotOfFolder(a.out)).toEqual(snapshotOfFolder(b.out));
    expect(a.result.report.hash).toBe(b.result.report.hash);
    // a copy of the project in another folder gives the same bytes (no path in them)
    const other = tmpDir();
    fs.cpSync(dir, other, { recursive: true });
    const c = await writeOut(other);
    expect(snapshotOfFolder(c.out)).toEqual(snapshotOfFolder(a.out));
  });

  it("has the fixed shape: page, three assets, the index and one file per diagram", async () => {
    const { out, result } = await writeOut(demoDir());
    const files = [...readFolder(out).keys()];
    expect(files).toEqual([...result.files.keys()]);
    expect(files).toEqual(expect.arrayContaining(["index.html", "assets/app.js", "assets/app.css", "assets/diagram-layout.js", "data/index.js"]));
    for (const f of files) expect(f).toMatch(/^(index\.html|assets\/(app\.js|app\.css|diagram-layout\.js)|data\/(index|d-[0-9a-f]{16})\.js)$/);
    const html = fs.readFileSync(path.join(out, "index.html"), "utf8");
    expect(html).toContain("Content-Security-Policy");
    expect(html).toContain('name="generator"');
  });

  it("holds no project path, temporary path or home folder path", async () => {
    const dir = demoDir();
    const { out } = await writeOut(dir);
    const needles = [dir, fs.realpathSync(dir), path.dirname(dir), os.homedir(), os.tmpdir() + path.sep + "dp-"];
    for (const [rel, data] of readFolder(out)) {
      if (rel.startsWith("assets/")) continue; // the UI build: not data of the project
      const text = data.toString("utf8");
      for (const n of needles) expect(text.includes(n), `${rel} holds ${n}`).toBe(false);
    }
    const all = [...readFolder(out)].filter(([r]) => r.startsWith("data/") || r === "index.html");
    expect(all.length).toBeGreaterThan(5);
  });

  it("has a /state that is read-only and holds no server data", async () => {
    const { result } = await writeOut(demoDir());
    const state = stateOf(result.files) as any;
    expect(state.readOnly).toBe(true);
    expect(state.permissions).toEqual(["open"]);
    expect(state.drafts).toEqual([]);
    expect(state.git).toBeNull();
    expect(state.root).toBe("");
    expect(state.codeRoot).toBe("");
    expect(Object.keys(state.can).length).toBeGreaterThan(0);
    for (const [k, v] of Object.entries(state.can)) expect(v, `can.${k}`).toBe(false);
    const { answers } = readAnswers(result.files);
    expect((answers.get("/me") as any).user).toBeNull();
  });

  it("is left alone: the project folder is the same before and after", async () => {
    const dir = demoDir();
    const before = treeOf(dir);
    await writeOut(dir);
    await runExport(dir, { with: ["checklist"] });
    expect(treeOf(dir)).toEqual(before);
    expect(fs.existsSync(path.join(dir, ".dp"))).toBe(false);
  });
});

describe("the local-path guard", () => {
  it("refuses the project folder as a path in a note, but not a longer name that starts the same", async () => {
    const { dir, c, ids } = await smallProject();
    await ok(c.patch(`/api/elements/${ids.web}`, { notes: `see ${dir}x/y for more` }));
    await expect(runExport(dir)).resolves.toBeDefined(); // same prefix, no boundary
    await ok(c.patch(`/api/elements/${ids.web}`, { notes: `see ${dir}/architecture for more` }));
    await expect(runExport(dir)).rejects.toThrow(/local path/);
  });
});

describe("a one-word change", () => {
  it("changes only the files that carry the element", async () => {
    const dir = demoDir();
    const first = await writeOut(dir);
    const state = stateOf(first.result.files);
    // an element that is on some diagrams but not on all of them
    const el = state.elements.find((e) => e.kind === "container")!;
    const r1 = await ok(client(dir).patch(`/api/elements/${el.id}`, { notes: "first wording" }));
    expect(r1).toBeTruthy();
    const a = await writeOut(dir);
    await ok(client(dir).patch(`/api/elements/${el.id}`, { notes: "second wording" }));
    const b = await writeOut(dir);
    const changed = [...b.result.files].filter(([rel, buf]) => !a.result.files.get(rel)?.equals(buf)).map(([rel]) => rel);
    expect(changed).toContain("data/index.js");
    expect(changed.filter((f) => f.startsWith("assets/") || f === "index.html")).toEqual([]);
    const carrying = filesWith(a.result.files, "first wording").filter((f) => f.startsWith("data/"));
    expect(carrying).toContain("data/index.js");
    // every changed file carried the old word, and no file that did not carry it changed
    expect(changed.sort()).toEqual(carrying.sort());
    const lazyTotal = [...a.result.files.keys()].filter((f) => f !== "data/index.js" && f.startsWith("data/")).length;
    const lazyChanged = changed.filter((f) => f !== "data/index.js").length;
    expect(lazyChanged).toBeLessThan(lazyTotal);
  });
});

describe("--model ref:", () => {
  it("exports the committed model, not a later working-tree edit, dated by the commit", async () => {
    const dir = tmpDir();
    initProject(dir, { demo: true, from: BANK_DIR });
    fs.rmSync(path.join(dir, "architecture", "drafts"), { recursive: true, force: true });
    const c = client(dir);
    const el = (await ok(c.get("/api/state"))).elements.find((e: any) => e.kind === "container");
    await ok(c.patch(`/api/elements/${el.id}`, { notes: "committed wording" }));
    const sha = gitCommit(dir, "Commit one", "2025-03-14T10:00:00Z");
    expect(sha).toMatch(/^[0-9a-f]{40}$/);
    await ok(c.patch(`/api/elements/${el.id}`, { notes: "later wording" }));

    const main = await runExport(dir);
    expect(filesWith(main.files, "later wording")).not.toEqual([]);
    const { out, result } = await writeOut(dir, { version: `ref:${sha}`, date: undefined } as never);
    expect(filesWith(result.files, "committed wording")).not.toEqual([]);
    expect(filesWith(result.files, "later wording")).toEqual([]);
    expect(result.report.date).toBe("2025-03-14");
    expect(result.report.commit).toBe(sha);
    const { meta } = readAnswers(readFolder(out));
    expect(meta.date).toBe("2025-03-14");
    expect(meta.commit).toBe(sha);
    expect(meta.ref).toBe(`ref:${sha}`);
    // the working tree is untouched
    expect(fs.readFileSync(path.join(dir, "architecture", "workspace.json"), "utf8")).toContain("later wording");
  });
});

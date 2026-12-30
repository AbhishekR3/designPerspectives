/** The reference notes and the decisions' local links in a static export: in by default, `--without library` and `--without local-paths`, a git ref, and the local-path guard that lets only the stored link targets through. */

import os from "node:os";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { formatReport, leftOutLines, noteOf, readAnswers } from "../../src/export/exportReport.js";
import { exemptLocalTargets, nameOnly } from "../../src/export/snapshot.js";
import type { Decision, ReferenceEntry, ReferenceListResponse } from "../../src/shared/types.js";
import { demoDir, ok } from "./helpers.js";
import { filesWith, gitCommit, runExport, smallProject } from "./exportFixture.js";

const heading = (r: Awaited<ReturnType<typeof runExport>>["report"], h: string) => r.mayNotLeave.find((m) => m.heading === h)!;
const answersOf = (files: Awaited<ReturnType<typeof runExport>>["files"]) => readAnswers(files).answers;
const lazyOf = (files: Awaited<ReturnType<typeof runExport>>["files"]): Record<string, string> => {
  const m = /^window\.__DP_EXPORT__ = ([\s\S]*);\n$/.exec(files.get("data/index.js")!.toString("utf8"))!;
  return JSON.parse(m[1]!).lazy;
};

describe("the library (reference notes)", () => {
  it("is in by default, read-only, one data file per note; --without library leaves it out and the report says so", async () => {
    const dir = demoDir({ withSampleRecords: true });
    const { files, report } = await runExport(dir);
    const answers = answersOf(files);
    const list = answers.get("/reference") as ReferenceListResponse;
    expect(list.entries.length).toBe(15);
    expect(list).toMatchObject({ canEdit: false, canEditHub: false, inHub: false });
    expect(list.hubUnreadable).toBeUndefined();
    const lazy = lazyOf(files);
    for (const e of list.entries) {
      expect(lazy[`/reference/${e.slug}`], e.slug).toMatch(/^data\/d-[0-9a-f]{16}\.js$/);
      expect((answers.get(`/reference/${e.slug}`) as ReferenceEntry).title).toBe(e.title);
    }
    expect((answers.get("/reference/entity-trap") as ReferenceEntry).summary).not.toBe("");
    expect(report.counts.referenceNotes).toBe(15);
    expect(formatReport(report)).toContain("Reference notes: 15");

    const without = await runExport(dir, { without: ["library"] });
    const after = answersOf(without.files);
    expect(after.has("/reference")).toBe(false);
    expect([...after.keys()].filter((k) => k.startsWith("/reference"))).toEqual([]);
    expect(filesWith(without.files, "Entity Trap")).toEqual([]);
    expect(without.report.counts.referenceNotes).toBe(0);
    expect(leftOutLines(without.report.leftOut).byChoice.join("\n")).toContain("--without library: the library (the reference notes) left out");
  });

  it("a project with no reference notes has no /reference answer (the page shows no Reference notes button)", async () => {
    const { dir } = await smallProject();
    const { files, report } = await runExport(dir);
    expect(answersOf(files).has("/reference")).toBe(false);
    expect(report.counts.referenceNotes).toBe(0);
  });

  it("a reference folder that is a link copies nothing, so notes from outside the project never reach the export", async () => {
    const { dir } = await smallProject();
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), "dp-outside-"));
    fs.writeFileSync(path.join(outside, "secret-note.md"), "---\nkind: note\n---\n\n# Outside note\n\n## Summary\nFrom outside the project.\n");
    fs.symlinkSync(outside, path.join(dir, "architecture", "reference"));
    const { files, report } = await runExport(dir);
    expect(answersOf(files).has("/reference")).toBe(false);
    expect(filesWith(files, "Outside note")).toEqual([]);
    expect(report.counts.referenceNotes).toBe(0);
    fs.rmSync(outside, { recursive: true, force: true });
  });

  it("a git ref exports the reference notes of that commit", async () => {
    const { dir, c } = await smallProject();
    await ok(c.post("/api/reference", { slug: "our-note", title: "Our note", summary: "Committed text" }));
    gitCommit(dir, "With a note", "2025-03-14T10:00:00Z");
    await ok(c.put("/api/reference/our-note", { summary: "Later text" }));
    const { files } = await runExport(dir, { version: "ref:HEAD" });
    const entry = answersOf(files).get("/reference/our-note") as ReferenceEntry;
    expect(entry.summary).toBe("Committed text");
    expect(filesWith(files, "Later text")).toEqual([]);
  });
});

describe("the decisions' local links", () => {
  const home = os.homedir();
  const absolute = path.join(home, "specs", "plan.pdf");
  const links = [
    { title: "Workshop notes", kind: "local", target: "~/specs/workshop.pdf", note: "From the March workshop" },
    { title: "The plan", kind: "local", target: absolute },
    { title: "Standard", kind: "web", target: "https://www.example.org/standard" },
  ];

  it("keep the path text by default, also an absolute path in the home folder, and the report lists them", async () => {
    const { dir, c } = await smallProject();
    const { id } = await ok(c.post("/api/decisions", { title: "Linked", links }));
    const { files, report } = await runExport(dir);
    expect(filesWith(files, "~/specs/workshop.pdf")).toEqual(["data/index.js"]);
    expect(filesWith(files, absolute)).toEqual(["data/index.js"]);
    const d = (answersOf(files).get("/decisions") as Decision[]).find((x) => x.id === id)!;
    expect(d.links.map((l) => l.target)).toEqual(["~/specs/workshop.pdf", absolute, "https://www.example.org/standard"]);
    expect(d.links.some((l) => l.pathRemoved)).toBe(false);
    const local = heading(report, "Local paths");
    expect(local.count).toBe(2);
    expect(local.examples.join("\n")).toContain("~/specs/workshop.pdf");
    expect(noteOf(local)).toContain("--without local-paths");
  });

  it("--without local-paths keeps only the file name, marked, and the report says so", async () => {
    const { dir, c } = await smallProject();
    const { id } = await ok(c.post("/api/decisions", { title: "Linked", links }));
    const { files, report } = await runExport(dir, { without: ["local-paths"] });
    // The UI build (assets/) has "~/specs/design.pdf" as a placeholder; the data files hold no path.
    expect(filesWith(files, "~/specs/workshop")).toEqual([]);
    expect(filesWith(files, path.join(home, "specs"))).toEqual([]);
    expect(filesWith(files, "~/specs").filter((f) => !f.startsWith("assets/"))).toEqual([]);
    const d = (answersOf(files).get("/decisions") as Decision[]).find((x) => x.id === id)!;
    expect(d.links).toEqual([
      { title: "Workshop notes", kind: "local", target: "workshop.pdf", note: "From the March workshop", pathRemoved: true },
      { title: "The plan", kind: "local", target: "plan.pdf", note: "", pathRemoved: true },
      { title: "Standard", kind: "web", target: "https://www.example.org/standard", note: "" },
    ]);
    expect(heading(report, "Local paths").count).toBe(0);
    expect(leftOutLines(report.leftOut).byChoice.join("\n")).toContain("--without local-paths: the folders in the path text of local file links (only the file names stay) left out");
    // Same input, same bytes.
    expect((await runExport(dir, { without: ["local-paths"] })).report.hash).toBe(report.hash);
  });

  it("--without local-paths also takes the path out of a link's own title and note", () => {
    const link = (title: string, target: string, note = "") => nameOnly({ title, kind: "local", target, note });
    expect(link("~/specs/other.pdf", "~/specs/other.pdf")).toEqual({ title: "other.pdf", kind: "local", target: "other.pdf", note: "", pathRemoved: true });
    expect(link("Old (~/specs/other.pdf)", "~/specs/other.pdf", "copied from ~/specs/other.pdf")).toMatchObject({ title: "Old (other.pdf)", note: "copied from other.pdf" });
    expect(link("notes.txt", "notes.txt")).toMatchObject({ title: "notes.txt", target: "notes.txt" });
  });

  it("the guard still refuses the same path anywhere else, the project folder and the temporary folder", async () => {
    const { dir, c } = await smallProject();
    const { id } = await ok(c.post("/api/decisions", { title: "Linked", links }));
    await expect(runExport(dir)).resolves.toBeDefined();
    // The stored target, but in the context text: refused.
    await ok(c.put(`/api/decisions/${id}`, { context: `See ${absolute} for the plan.` }));
    await expect(runExport(dir)).rejects.toThrow(/local path \(the home folder\)/);
    // In a link's note: refused.
    await ok(c.put(`/api/decisions/${id}`, { context: "", links: [{ ...links[1], note: `copied from ${absolute}` }] }));
    await expect(runExport(dir)).rejects.toThrow(/local path/);
    // The project folder in the context text, beside an allowed link: refused.
    await ok(c.put(`/api/decisions/${id}`, { links, context: `Kept in ${dir}/notes` }));
    await expect(runExport(dir)).rejects.toThrow(/local path/);
    // Without the paths, the context text is still checked.
    await expect(runExport(dir, { without: ["local-paths"] })).rejects.toThrow(/local path/);
  });

  it("a local path in an unparsed section is listed by default and cut to the file name with --without local-paths", async () => {
    const { dir, c } = await smallProject();
    const { id } = await ok(c.post("/api/decisions", { title: "Extra" }));
    const decDir = path.join(dir, "architecture", "decisions");
    const file = path.join(
      decDir,
      fs.readdirSync(decDir).find((f) => f.startsWith(id))!,
    );
    fs.writeFileSync(file, `${fs.readFileSync(file, "utf-8").trimEnd()}\n\n## Background\nSee [the plan](local:~/specs/plan.pdf) and local:/srv/shared/other.txt too.\n`);
    const kept = await runExport(dir);
    const list = heading(kept.report, "Local paths");
    expect(list.count).toBe(2);
    expect(list.examples.join("\n")).toContain("~/specs/plan.pdf");
    expect(filesWith(kept.files, "local:~/specs/plan.pdf").filter((f) => !f.startsWith("assets/")).length).toBeGreaterThan(0);
    const cut = await runExport(dir, { without: ["local-paths"] });
    expect(heading(cut.report, "Local paths").count).toBe(0);
    expect(filesWith(cut.files, "~/specs").filter((f) => !f.startsWith("assets/"))).toEqual([]);
    expect(filesWith(cut.files, "/srv/shared")).toEqual([]);
    const d = (answersOf(cut.files).get("/decisions") as Decision[]).find((x) => x.id === id)!;
    expect(d.extra[0]!.body).toContain("local:plan.pdf (file name only)");
    expect(d.extra[0]!.body).toContain("local:other.txt (file name only)");
  });

  it("nameOnly and exemptLocalTargets change only local links", () => {
    expect(nameOnly({ title: "a", kind: "local", target: "~/x/y.pdf", note: "" })).toEqual({ title: "a", kind: "local", target: "y.pdf", note: "", pathRemoved: true });
    expect(nameOnly({ title: "a", kind: "local", target: "~/", note: "" }).target).toBe("(file)");
    const web = { title: "w", kind: "web" as const, target: "https://example.org/", note: "" };
    expect(nameOnly(web)).toBe(web);
    const d = { id: "0001", links: [web, { title: "a", kind: "local", target: "/home/x/y.pdf", note: "n" }] } as unknown as Decision;
    expect(exemptLocalTargets([d])[0]!.links.map((l) => l.target)).toEqual(["https://example.org/", ""]);
    expect(d.links[1]!.target).toBe("/home/x/y.pdf"); // the answer itself is not changed
  });
});

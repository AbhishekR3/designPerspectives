/** The help corpus: sections from each chosen source only, unique slugs, built file equals the in-memory corpus, search with no BMO settings. */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { buildCorpus, buildRepoCorpus, loadCorpus, searchHelp, securityModelSlice, slugify } from "../../src/assistant/help.js";
import { writeCorpus } from "../../src/helpBuild.js";

const corpus = buildRepoCorpus();

describe("help corpus", () => {
  it("has sections from every source and ids with the documented scheme", () => {
    const files = new Set(corpus.map((s) => s.file));
    for (const f of ["README.md", "docs/user-guide.md", "docs/planned-change.md", "docs/CONTRIBUTING.md", "docs/CHANGELOG.md", "docs/decisions.md", "cli", "ui"]) expect(files.has(f), f).toBe(true);
    expect(corpus.some((s) => s.id === "docs/decisions.md#rec---03---sticky-notes-are-model-data-and-bmo-reads-notes-and-comments")).toBe(true);
    expect(corpus.some((s) => s.id === "cli#dp-init")).toBe(true);
    expect(corpus.some((s) => s.id.startsWith("ui#hint-"))).toBe(true);
  });
  it("leaves out planned features, open questions, reviews and notes", () => {
    for (const s of corpus) expect(s.file).not.toMatch(/planned_features|open_questions|waves|notes/);
  });
  it("takes only the security model from CONTRIBUTING", () => {
    const md = "# Contributing\nx\n# Security model\nkeep\n## Sub\nalso\n# After\ngone\n";
    expect(securityModelSlice(md)).toBe("# Security model\nkeep\n## Sub\nalso");
    const c = corpus.filter((s) => s.file === "docs/CONTRIBUTING.md");
    expect(c.length).toBeGreaterThan(0);
    expect(c[0]!.heading).toBe("Security model");
  });
  it("has unique ids and github-style slugs, duplicates numbered", () => {
    expect(new Set(corpus.map((s) => s.id)).size).toBe(corpus.length);
    expect(slugify("REC - 03 - Sticky, notes!")).toBe("rec---03---sticky-notes");
    const out = buildCorpus((f) => (f === "README.md" ? "# A\none\n# A\ntwo\n" : null), []);
    expect(out.filter((s) => s.file === "README.md").map((s) => s.id)).toEqual(["README.md#a", "README.md#a-2"]);
  });
  it("is the same as a fresh build file, byte for byte", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dp-help-"));
    const file = writeCorpus(dir);
    const text = fs.readFileSync(file, "utf8");
    expect(text.endsWith("\n")).toBe(true);
    expect(text).toBe(`${JSON.stringify({ version: 1, sections: loadCorpus() }, null, 2)}\n`);
    expect(JSON.parse(text).sections).toEqual(corpus);
  });
  it("searches with no BMO settings", () => {
    const hits = searchHelp(corpus, "sticky notes", 5);
    expect(hits.length).toBeGreaterThan(0);
    expect(searchHelp(corpus, "sticky notes", 5)).toEqual(hits);
    expect(searchHelp(corpus, "", 5)).toEqual([]);
  });
});

/** Scale: a generated project of about 2,000 elements and 200 diagrams exports within a time budget, as a folder and as one file; the time and the output size are printed. */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { exportHtml, writeExport } from "../../src/export/exportHtml.js";
import { singleFileHtml } from "../../src/export/singleFile.js";
import { Project } from "../../src/core/project.js";
import { scaleFactor, writeLargeProject, type LargeModelOptions } from "./largeModel.js";

/** 5 people, 5 systems, 200 containers, 1,800 components (2,010 elements), 4,000 lines, 211 diagrams. */
const SIZE_EXPORT: LargeModelOptions = { people: 5, systems: 5, containersPerSystem: 40, componentsPerContainer: 9, relationships: 4000 };

/**
 * Time budget in milliseconds: three times the first measurement on the reference machine (arm64, Apple M6,
 * 2026-12-18, the export of the generated project, `dp export html --yes` without the Node start), times DP_SCALE_FACTOR.
 */
const BASE_BUDGET = {
  export: 81_000, // measured 27,000 ms (211 diagrams, 15.6 MB, 221 files)
  oneFile: 250, // measured 10 ms on 2026-12-28 (the page, 17.0 MB, from the files that are there already); the 250 ms floor of scale.test.ts
};
const BUDGET = BASE_BUDGET.export * scaleFactor;
const ONE_FILE_BUDGET = BASE_BUDGET.oneFile * scaleFactor;
/** It takes about half a minute; set DP_SCALE_EXPORT=0 to skip it. */
const RUN = process.env.DP_SCALE_EXPORT !== "0";

const made: string[] = [];
afterAll(() => {
  for (const d of made) fs.rmSync(d, { recursive: true, force: true });
});

describe.skipIf(!RUN)("export of a generated project: about 2,000 elements, 200 diagrams", () => {
  it("is made within the budget", { timeout: 300_000 }, async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "dp-scale-export-"));
    made.push(root);
    writeLargeProject(root, SIZE_EXPORT);
    const p = new Project(root);
    expect(p.loadErrors).toEqual([]);

    const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "dp-scale-out-")), "site");
    made.push(path.dirname(out));
    const t0 = performance.now();
    const result = await exportHtml({ root, out, date: "2026-12-18" });
    const ms = performance.now() - t0;
    writeExport(result.outDir, result.files);
    const t1 = performance.now();

    const bytes = result.report.bytes;
    const diagrams = result.report.counts.diagrams;
    const elements = result.report.counts.elements.reduce((n, e) => n + e.count, 0);
    console.info(
      `SCALE export: ${Math.round(ms)} ms to build, ${Math.round(t1 - t0 - ms)} ms to write; ${result.report.files} files, ${(bytes / 1024 / 1024).toFixed(1)} MB (${bytes} bytes); ` +
        `${elements} elements, ${result.report.counts.relationships} lines, ${diagrams} diagrams (budget ${Math.round(BUDGET)} ms)`,
    );
    expect(elements).toBeGreaterThanOrEqual(2000);
    expect(diagrams).toBeGreaterThanOrEqual(200);
    expect(fs.existsSync(path.join(out, "index.html"))).toBe(true);
    expect(ms, `the export took ${Math.round(ms)} ms, budget ${Math.round(BUDGET)} ms`).toBeLessThan(BUDGET);

    // The same files as one page: what `--single-file` adds to the time above.
    const t2 = performance.now();
    const page = singleFileHtml(result.files, "Scale", { files: false });
    const pageMs = performance.now() - t2;
    console.info(`SCALE export as one file: ${Math.round(pageMs)} ms more; ${(page.length / 1024 / 1024).toFixed(1)} MB (${page.length} bytes) (budget ${Math.round(ONE_FILE_BUDGET)} ms)`);
    // Every file is in it once, and little else: the page is about as large as the folder.
    expect(page.length / bytes).toBeGreaterThan(0.95);
    expect(page.length / bytes).toBeLessThan(1.05);
    expect(pageMs, `the page took ${Math.round(pageMs)} ms, budget ${Math.round(ONE_FILE_BUDGET)} ms`).toBeLessThan(ONE_FILE_BUDGET);
  });
});

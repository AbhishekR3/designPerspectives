/** The figures of the code scan (Wave 7): files per root and folder, who imports whom, and nothing of what the intake closes. */

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { DiskCode } from "../../src/core/codeFiles.js";
import { defaultIntake } from "../../src/import/intake.js";
import { openOnly } from "../../src/import/openOnly.js";
import { scanRepo } from "../../src/import/scan.js";
import { scanMetrics } from "../../src/import/scanMetrics.js";
import { tmpDir } from "./helpers.js";

function code(): string {
  const dir = tmpDir();
  const put = (rel: string, text: string) => {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), text);
  };
  put("app/package.json", '{"name":"app","main":"index.js"}');
  put("app/index.ts", "export const top = 1;\n");
  for (const n of [1, 2, 3]) put(`app/a/f${n}.ts`, 'import { b } from "../b/f1.js";\nexport const a = b;\n');
  for (const n of [1, 2, 3]) put(`app/b/f${n}.ts`, 'import { a } from "../a/f1.js";\nexport const b = a;\n');
  put("app/a/tests/x.test.ts", "export const x = 1;\n");
  return dir;
}

describe("scanMetrics", () => {
  const evidence = scanRepo(new DiskCode(code()), defaultIntake());

  it("counts each file once, in a folder or elsewhere, and finds the cycle", () => {
    const [app] = scanMetrics(evidence).containers;
    expect(app).toMatchObject({ root: "app", names: [], files: 8, ca: 0, ce: 0, instability: null, cycle: [] });
    expect(app!.folders.map((f) => [f.path, f.files, f.ca, f.ce, f.instability, f.cycle])).toEqual([
      ["app/a", 3, 1, 1, 0.5, ["app/a", "app/b"]],
      ["app/b", 3, 1, 1, 0.5, ["app/a", "app/b"]],
    ]);
    const sum = (k: "files" | "bytes") => app!.folders.reduce((n, f) => n + f[k], app!.elsewhere[k]);
    expect([sum("files"), sum("bytes")]).toEqual([app!.files, app!.bytes]);
    expect(app!.languages).toEqual([{ language: "TypeScript", files: 8 }]);
  });

  it("shows nothing of a path closed after the scan", () => {
    const intake = { ...defaultIntake(), mustNotOpen: ["app/b/**", "app/b"] };
    const out = scanMetrics(openOnly(evidence, intake));
    expect(JSON.stringify(out)).not.toContain("app/b");
    expect(out.containers[0]!.files).toBe(5);
  });

  it("does not crash on a scan without the later lists", () => {
    const old = { ...evidence, inputs: undefined, composeParts: undefined };
    expect(scanMetrics(old).containers).toEqual([]);
  });
});

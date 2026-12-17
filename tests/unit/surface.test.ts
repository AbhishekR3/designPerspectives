/** The public surface snapshot: the live commands, routes, permissions, roles, exit codes and dp.* keys match tests/fixtures/surface.json. */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { DP_PROPERTY_KEYS } from "../../src/core/modelEdits.js";
import { TRACE_ELEMENT_ATTRIBUTE } from "../../src/core/traces.js";
import { buildSurface, diffSurface, SURFACE_FILE, surfaceReport, surfaceText, type Surface } from "../../scripts/surface.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

/** "dp." strings in src/ that are not model properties (trace attributes are checked against their own list). */
const NOT_PROPERTIES: Record<string, string> = {
  "dp.work": "the property of linked work, removed in C-9: only cleared when an element is copied, never written",
};

function tsFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? tsFiles(p) : e.name.endsWith(".ts") ? [p] : [];
  });
}

/** String literals (and the fixed start of template literals) in a file that start with "dp.": comments are not read. */
function dpLiterals(file: string): string[] {
  const src = ts.createSourceFile(file, fs.readFileSync(file, "utf8"), ts.ScriptTarget.Latest, false);
  const found: string[] = [];
  const visit = (n: ts.Node): void => {
    if ((ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n) || ts.isTemplateHead(n)) && n.text.startsWith("dp.")) found.push(n.text);
    n.forEachChild(visit);
  };
  visit(src);
  return found;
}

const known = (literal: string) => literal === TRACE_ELEMENT_ATTRIBUTE || DP_PROPERTY_KEYS.some((k) => (k.endsWith(".*") ? literal.startsWith(k.slice(0, -1)) : literal === k));

describe("the public surface", () => {
  it("matches tests/fixtures/surface.json", async () => {
    const live = await buildSurface();
    const text = fs.readFileSync(SURFACE_FILE, "utf8");
    const stored = JSON.parse(text) as Surface;
    if (text !== (await surfaceText(live))) expect.fail(surfaceReport(diffSurface(stored, live)));
  });

  it("lists every dp.* property key used in src/ (DP_PROPERTY_KEYS, the header of modelEdits.ts)", () => {
    const unknown: string[] = [];
    const used = new Set<string>();
    for (const file of tsFiles(path.join(ROOT, "src"))) {
      for (const lit of dpLiterals(file)) {
        used.add(lit);
        if (!known(lit) && !(lit in NOT_PROPERTIES)) unknown.push(`${path.relative(ROOT, file)}: "${lit}"`);
      }
    }
    expect(unknown, "add these keys to DP_PROPERTY_KEYS and the header comment of src/core/modelEdits.ts").toEqual([]);
    // The ignore list stays honest: each entry is still in the code.
    for (const k of Object.keys(NOT_PROPERTIES)) expect(used, `"${k}" is no longer in src/: remove it from NOT_PROPERTIES`).toContain(k);
    expect([...DP_PROPERTY_KEYS], "DP_PROPERTY_KEYS is sorted").toEqual([...DP_PROPERTY_KEYS].sort());
  });

  it("names each added and removed entry in the report", async () => {
    const live = await buildSurface();
    const changed: Surface = structuredClone(live);
    changed.routes.push({ method: "POST", path: "/api/planted", permission: "edit" });
    changed.exitCodes.check!.problems = 3;
    const d = diffSurface(live, changed);
    expect(d.added).toEqual(["route POST /api/planted -> edit", "exit code dp check: problems = 3"]);
    expect(d.removed).toEqual(["exit code dp check: problems = 1"]);
    expect(surfaceReport(d)).toMatch(/^The public surface changed: run `npm run surface:update`/);
    expect(diffSurface(live, live)).toEqual({ added: [], removed: [] });
  });
});

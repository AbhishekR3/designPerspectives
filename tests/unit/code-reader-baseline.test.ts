/** What the pattern reader finds beside what was recorded before it (Wave 5b, COD-06): the imports, the lines between files and the functions of the demo's source files and of small fixtures. Every difference stands in accepted.json under its reason; one that is not listed fails, and so does an entry that no longer happens. */
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import type { CodeSource } from "../../src/core/codeFiles.js";
import { findFunctions, scanImports } from "../../src/core/codeMap.js";
import { importsIn } from "../../src/core/codeReader.js";

interface Case {
  id: string;
  files: Record<string, string>;
  edges: [string, string][];
  /** A text, or a module's name with how many dots stood before it. */
  specs: Record<string, (string | [string, number])[]>;
  functions: Record<string, [name: string, kind: string, line: number, end: number][]>;
}
/** `was` and `is`: what was recorded and what is found; null when there is none. */
interface Difference {
  what: "import" | "line" | "function";
  where: string;
  was: string | null;
  is: string | null;
}

/** A file of tests/fixtures/code-reader/, whose shape this test and accepted.json's own check below rely on. */
const fixture = (name: string): unknown => JSON.parse(fs.readFileSync(fileURLToPath(new URL(`../fixtures/code-reader/${name}`, import.meta.url)), "utf8"));
const { cases } = fixture("baseline.json") as { cases: Case[] };
const accepted = fixture("accepted.json") as { about: string; reasons: { reason: string; differences: Difference[] }[] };

const memory = (files: Record<string, string>): CodeSource => ({
  hasRoot: true,
  label: "memory",
  kind: (rel) => (Object.hasOwn(files, rel) ? "file" : null),
  list: () => [],
  files: () => Object.keys(files),
  read: (rel) => files[rel] ?? null,
});

/** What only one of two lists has, each as often as it has it more. */
function only(a: readonly string[], b: readonly string[]): string[] {
  const left = [...b];
  return a.filter((x) => {
    const at = left.indexOf(x);
    if (at >= 0) left.splice(at, 1);
    return at < 0;
  });
}

/** The differences of two lists of texts; when each has one of its own, the one became the other. */
function differences(what: Difference["what"], where: string, was: readonly string[], is: readonly string[]): Difference[] {
  const lost = only(was, is);
  const added = only(is, was);
  if (lost.length === 1 && added.length === 1) return [{ what, where, was: lost[0] ?? null, is: added[0] ?? null }];
  return [...lost.map((x) => ({ what, where, was: x, is: null })), ...added.map((x) => ({ what, where, was: null, is: x }))];
}

function compare(c: Case): Difference[] {
  const out = differences(
    "line",
    c.id,
    c.edges.map((e) => e.join(" -> ")),
    scanImports(memory(c.files), Object.keys(c.files)).map((e) => e.join(" -> ")),
  );
  for (const [file, specs] of Object.entries(c.specs)) {
    const read = importsIn(file, c.files[file] ?? "");
    const was = specs.map((s) => (typeof s === "string" ? s : `${".".repeat(s[1])}${s[0]}`));
    out.push(...differences("import", `${c.id}: ${file}`, was, "imports" in read ? read.imports.map((i) => i.spec) : []));
  }
  for (const [file, functions] of Object.entries(c.functions)) {
    const now = findFunctions(file, c.files[file] ?? "").map((f) => [f.name, f.kind, f.line, f.end] as const);
    // One name on one line is one function: its kind and its end are compared.
    const at = (f: readonly [string, string, number, number]): string => `${f[0]}, line ${f[2]}`;
    const text = (f: readonly [string, string, number, number]): string => `${f[1]} ${f[0]}, lines ${f[2]} to ${f[3]}`;
    for (const place of new Set([...functions, ...now].map(at)))
      out.push(...differences("function", `${c.id}: ${file}`, functions.filter((f) => at(f) === place).map(text), now.filter((f) => at(f) === place).map(text)));
  }
  return out;
}

const text = (d: Difference): string => `${d.what} | ${d.where} | ${JSON.stringify(d.was)} -> ${JSON.stringify(d.is)}`;

describe("the pattern reader beside the recorded results", () => {
  it("differs only where a reason is given, and everywhere one is", () => {
    const listed = accepted.reasons.flatMap((r) => r.differences.map(text));
    expect(cases.flatMap(compare).map(text).sort()).toEqual(listed.sort());
  });

  it("each reason stands once, and has a difference", () => {
    const reasons = accepted.reasons.map((r) => r.reason);
    expect(reasons).toEqual([...new Set(reasons)]);
    expect(accepted.reasons.filter((r) => !r.reason || !r.differences.length)).toEqual([]);
  });

  it("the recorded results are not empty: the demo has its files, lines and functions", () => {
    const demo = cases.find((c) => c.id === "demo");
    expect([Object.keys(demo?.files ?? {}).length, demo?.edges.length, Object.values(demo?.functions ?? {}).flat().length]).toEqual([37, 34, 57]);
  });
});

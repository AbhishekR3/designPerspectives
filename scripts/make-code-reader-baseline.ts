/**
 * Writes tests/fixtures/code-reader/baseline.json: what the readers of before Wave 5b (pyModules, jsSpecifiers,
 * scanImports, findFunctions in src/core/codeMap.ts) find in the demo's source files and in the fixtures of their
 * tests, so that the pattern reader can be compared with them. Removed in the same branch once the old readers go.
 *
 *   npx tsx scripts/make-code-reader-baseline.ts
 */

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { findFunctions, jsSpecifiers, pyModules, scanImports } from "../src/core/codeMap.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const BASELINE_FILE = path.join(ROOT, "tests", "fixtures", "code-reader", "baseline.json");
const ABOUT =
  "What dp's readers of before Wave 5b found (import specifiers, import edges, functions) in the demo's source files and the fixtures of their tests. " +
  "Never regenerate it: the old readers are gone; tests/unit/code-reader-baseline.test.ts compares the current reader with it.";

/** The extensions scanImports reads, and the files findFunctions reads. */
const IMPORT_EXT = /\.(py|js|jsx|ts|tsx|mjs)$/;
const FUNCTION_EXT = /\.(py|m?[jt]sx?|cjs|mts|cts)$/i;

type Files = Record<string, string>;

/** The strings of one list as numbered files: 001.py, 002.py, ... */
const numbered = (ext: string, texts: string[]): Files => Object.fromEntries(texts.map((t, i) => [`${String(i + 1).padStart(3, "0")}.${ext}`, t]));

function demoFiles(): Files {
  const demo = path.join(ROOT, "demo");
  const tracked = execFileSync("git", ["ls-files", "-z"], { cwd: demo, encoding: "utf8" })
    .split("\0")
    .filter((f) => IMPORT_EXT.test(f));
  return Object.fromEntries(tracked.map((f) => [f, fs.readFileSync(path.join(demo, f), "utf8")]));
}

/** A TypeScript function line of 5,000 characters, as whitespace-rewrites.test.ts builds it. */
const longLine = "export function foo(".padEnd(5000 - ") {".length) + ") {";

const CASES: [string, Files][] = [
  ["demo", demoFiles()],
  [
    "features: scanner resolves JS and relative imports",
    {
      "a.ts": "import { b } from './b';\nconst c = require('./lib/c');\nimport x from 'react';",
      "b.ts": "export const b = 1;",
      "lib/c.js": "module.exports = 1",
      "p.py": "from . import q\nimport q2",
      "q.py": "",
      "q2.py": "",
    },
  ],
  [
    "features: Python import scanner skips comments and strings",
    {
      "m.py": [
        '"""Docstring mentioning\nimport fake\n"""',
        "# import commented",
        "import os, pkg.mod as m",
        "from ..up import (a,",
        "    b as c)",
        "s = 'import notreal'",
        "def f():",
        "    from pkg import sub; import lazy",
      ].join("\n"),
    },
  ],
  [
    "features: Python import scanner handles packages",
    {
      "main.py": "from pkg import sub",
      "pkg/__init__.py": "",
      "pkg/sub.py": "from . import helper",
      "pkg/helper.py": "",
    },
  ],
  [
    "backtrack: findFunctions",
    {
      "x.ts": [
        "export function a(x: number) {",
        "  return x;",
        "}",
        "const b = async (y: string): Promise<void> => {};",
        "export class C {",
        "  private d(z: number): number {",
        "    if (z) {",
        "      return 1;",
        "    }",
        "  }",
        "}",
      ].join("\n"),
      "m.py": "def f():\n    pass\n\nclass K:\n    async def g(self):\n        pass\n",
      "notes.md": "function x() {}",
    },
  ],
  [
    "whitespace-rewrites: on the shapes of real statements",
    numbered("py", [
      "import os",
      "import os, sys",
      "import os as o, sys as s",
      "import a.b.c",
      "import  a   as   b",
      "from . import x",
      "from .. import x, y",
      "from .a import b",
      "from ..a.b import c as d, e",
      "from a import (b, c)",
      "from a import *",
      "from . import (x as y)",
      "from  .  a  import  b",
      "from a.b import c",
      "from import x",
      "from a import",
      "import",
      "from  import  import",
      "from import import",
      "from . import import",
      "import import",
      "from a import b as",
      "from a\u00a0import\u00a0b",
    ]),
  ],
  [
    "whitespace-rewrites: on the shapes of real imports",
    numbered("ts", [
      `import a from "./a";`,
      `import { b, c } from './b'`,
      `import "./side";`,
      `import './side'`,
      `const x = require('./x');`,
      `const y = require( "./y" )`,
      `export * from "./z";`,
      `export { q } from './q'`,
      `import type { T } from "./t"`,
      `import * as ns from "./ns"; export const k = 1; import z from "./z"`,
      `import\n  a\n  from\n  './multi'`,
      `import x from './a' import y from './b'`,
      `export const a = 'import from "x"'`,
      `import from "x"`,
      `import  from  'x'`,
      `import''`,
      `import"x"`,
      `importfrom"x"`,
      `export  from "x"`,
      `exportfrom "x"`,
      `import {a} fromm "x"`,
      `import a from 'x' from 'y'`,
      `require(`,
      `require("")`,
      `require('a"b')`,
    ]),
  ],
  [
    "whitespace-rewrites: the JavaScript patterns find what the earlier patterns found",
    numbered("ts", [
      "function foo() {",
      "function* gen() {",
      "function *gen() {",
      "function * gen<T>(a: T) {",
      "export default async function   foo  (",
      "const f = (a: number): string => a",
      "const f = (a) :   string   => a",
      "let g = async (x) => x",
      "const h: Handler = async function () {",
      "  public static async run(a: string): Promise<void> {",
      "  get name():   string {",
      "  if (x) {",
      "  foo(a) : T ;",
    ]),
  ],
  ["whitespace-rewrites: a long line does not hide the lines around it", { "x.ts": ["function a() {", "}", longLine, "function b() {", "}"].join("\n") }],
];

const byText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** The edges scanImports finds among a case's files, written to a temporary folder for it to read. */
function edgesOf(files: Files): [string, string][] {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dp-baseline-"));
  try {
    for (const [rel, text] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
      fs.writeFileSync(path.join(dir, rel), text);
    }
    return scanImports(dir, Object.keys(files).sort(byText)).sort((a, b) => byText(a[0], b[0]) || byText(a[1], b[1]));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function baselineCase(id: string, files: Files) {
  // The entries are built in key order, so the written JSON has its keys sorted.
  const sorted = Object.entries(files).sort(([a], [b]) => byText(a, b));
  return {
    edges: edgesOf(files),
    files: Object.fromEntries(sorted),
    functions: Object.fromEntries(sorted.filter(([f]) => FUNCTION_EXT.test(f)).map(([f, text]) => [f, findFunctions(f, text).map((x) => [x.name, x.kind, x.line, x.end])])),
    id,
    specs: Object.fromEntries(sorted.filter(([f]) => IMPORT_EXT.test(f)).map(([f, text]) => [f, f.endsWith(".py") ? pyModules(text) : jsSpecifiers(text)])),
  };
}

const cases = CASES.map(([id, files]) => baselineCase(id, files));
fs.mkdirSync(path.dirname(BASELINE_FILE), { recursive: true });
fs.writeFileSync(BASELINE_FILE, `${JSON.stringify({ about: ABOUT, cases }, null, 1)}\n`);

const total = (count: (c: (typeof cases)[number]) => number) => cases.reduce((n, c) => n + count(c), 0);
console.log(
  `Wrote ${path.relative(ROOT, BASELINE_FILE)}: ${cases.length} cases, ${total((c) => Object.keys(c.files).length)} files, ` +
    `${total((c) => Object.values(c.specs).flat().length)} specs, ${total((c) => c.edges.length)} edges, ` +
    `${total((c) => Object.values(c.functions).flat().length)} functions; demo: ${Object.keys(cases[0]?.files ?? {}).length} files, ${cases[0]?.edges.length} edges.`,
);

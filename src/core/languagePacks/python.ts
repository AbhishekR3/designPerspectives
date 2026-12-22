/** Python, as data (the format: codePatterns.ts). */

import type { LanguagePack } from "../codePatterns.js";

export const PYTHON = {
  languages: [{ id: "python", name: "Python", extensions: [".py"] }],
  mask: {
    lineComments: ["#"],
    quotes: [
      { kind: "string", open: '"""', close: '"""', escape: "\\", lines: true },
      { kind: "string", open: "'''", close: "'''", escape: "\\", lines: true },
      { kind: "string", open: '"', close: '"', escape: "\\" },
      { kind: "string", open: "'", close: "'", escape: "\\" },
    ],
    joinsLines: "\\",
  },
  separators: ";:",
  imports: [
    // import a.b, c as d
    { start: /import +/, reads: /[\w.\u00c0-\uffff]+/, rule: "module" },
    // from a.b import c, d as e; from ..a import (b, c); from a import *
    {
      start: /from *(?<base>(?:\.{1,50} *)?[\w\u00c0-\uffff][\w.\u00c0-\uffff]*(?= )) *import(?![\w\u00c0-\uffff])/,
      reads: /[\w\u00c0-\uffff]+|\*/,
      rule: "module",
    },
    // from . import a; from .. import a, b
    { start: /from *(?<base>\.{1,50}) *import(?![\w\u00c0-\uffff])/, reads: /[\w\u00c0-\uffff]+|\*/, rule: "package" },
  ],
  definitions: {
    patterns: [
      { kind: "function", start: /(?:async +)?def +(?<name>[\w\u00c0-\uffff]+)/ },
      { kind: "class", start: /class +(?<name>[\w\u00c0-\uffff]+)/ },
    ],
  },
  resolve: {
    module: { separator: ".", relative: "dots", endings: [".py", "/__init__.py"], wildcards: ["*"], usualFolders: ["src"] },
    // What is imported may also be a name in the package's own file, which the text does not name.
    package: { separator: ".", relative: "dots", endings: [".py", "/__init__.py"], wildcards: ["*"], member: true },
  },
  entryPoints: [
    // if __name__ == "__main__": (eight characters in quotes: the text itself is masked)
    { pattern: /if +__name__ *== *["']·{8}["'] *:/, reason: "runs as a script" },
    { pattern: /(?:[\w.]+ *= *)?(?:uvicorn\.run|app\.run|[\w.]+\.serve_forever) *\(/, reason: "starts a web server" },
  ],
  testFolders: ["tests", "test"],
  testFiles: ["test_*", "*_test"],
} satisfies LanguagePack;

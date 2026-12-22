/** Scala, as data (the format: codePatterns.ts). */

import type { LanguagePack } from "../codePatterns.js";

export const SCALA = {
  languages: [{ id: "scala", name: "Scala", extensions: [".scala"] }],
  mask: {
    lineComments: ["//"],
    blockComments: [{ open: "/*", close: "*/", nested: true }],
    quotes: [
      { kind: "string", open: '"""', close: '"""', lines: true, hole: ["${", "}"] },
      { kind: "string", open: '"', close: '"', escape: "\\", hole: ["${", "}"] },
      // A whole literal only: 'name is a symbol, not a string.
      { kind: "whole", pattern: /'(?:\\u[\da-fA-F]{4}|\\[^u\n]|[^'\\\n])'/ },
    ],
  },
  separators: ";{}",
  imports: [
    // import a.b.C; import a.b.{C, D => E}; import a.b._; import a.b.C, d.e.F
    { start: /import +(?=[\w`\u00c0-\uffff])/, reads: /[\w$.`*\u00c0-\uffff]+/, rule: "name" },
  ],
  definitions: {
    modifier: /(?:private|protected|override|final|implicit|lazy|sealed|abstract|case|inline|transparent|open|infix|opaque)(?![\w$\u00c0-\uffff])|@[\w$.\u00c0-\uffff]+/,
    patterns: [
      // class A; object A; trait A; enum A; package object a
      { kind: "class", start: /(?:package +)?(?:class|object|trait|enum) +(?<name>[\w$\u00c0-\uffff]+)/ },
      // def a_=(b): a setter
      { kind: "function", start: /def +(?<name>[\w$\u00c0-\uffff]+_=) *(?=[[(])/ },
      // def a(; def a[T](; def a: T; def a = b
      { kind: "function", start: /def +(?<name>[\w$\u00c0-\uffff]+) *(?=[[(:=])/ },
      { kind: "function", start: /def +`(?<name>[^`\n]{1,200})` *(?=[[(:=])/ },
      // type A = B; type A[T] = B; type A <: B; an abstract type A
      { kind: "type", start: /type +(?<name>[\w$\u00c0-\uffff]+) *(?=[=[<>;}\n])/ },
    ],
  },
  resolve: {
    name: {
      separator: ".",
      drops: ["_root_.", "`"],
      endings: [".scala", ".java"],
      wildcards: ["_", "*", "given"],
      member: "folder",
      outside: /(?:java|javax|scala)\./,
      usualFolders: ["src/main/scala", "src/main/java", "src"],
    },
  },
  testFolders: ["src/test", "src/it", "src/integrationTest"],
  testFiles: ["*Spec", "*Test", "*Tests", "*Suite"],
} satisfies LanguagePack;

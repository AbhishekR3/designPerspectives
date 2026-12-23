/** Kotlin, as data (the format: codePatterns.ts). */

import type { LanguagePack } from "../codePatterns.js";

export const KOTLIN = {
  languages: [{ id: "kotlin", name: "Kotlin", extensions: [".kt", ".kts"] }],
  mask: {
    lineComments: ["//"],
    blockComments: [{ open: "/*", close: "*/", nested: true }],
    quotes: [
      { kind: "string", open: '"""', close: '"""', lines: true, hole: ["${", "}"] },
      { kind: "string", open: '"', close: '"', escape: "\\", hole: ["${", "}"] },
      // One character only: a name in backticks may hold an apostrophe.
      { kind: "whole", pattern: /'(?:\\u[\da-fA-F]{4}|\\[^u\n]|[^'\\\n])'/ },
    ],
  },
  separators: ";{}",
  imports: [
    // import a.b.C; import a.b.C as D; import a.b.*; a segment in backticks
    { start: /import +(?=[\w`\u00c0-\uffff])/, reads: /[\w.`*\u00c0-\uffff]+/, rule: "name" },
  ],
  definitions: {
    // `fun` is skipped only before `interface`
    modifier:
      /(?:public|private|protected|internal|open|abstract|final|sealed|override|suspend|inline|tailrec|operator|infix|external|data|enum|annotation|inner|value|companion|const|lateinit|expect|actual|fun(?= +interface(?![\w\u00c0-\uffff])))(?![\w\u00c0-\uffff])|@[\w.:\u00c0-\uffff]+/,
    patterns: [
      // class A; interface A; object A; also behind data, sealed, enum, annotation, value, fun and companion
      { kind: "class", start: /(?:class|interface|object) +(?<name>[\w\u00c0-\uffff]+)/ },
      { kind: "class", start: /(?:class|interface|object) +`(?<name>[^`\n]{1,200})`/ },
      // fun a(; fun <T> a(; fun <T : Any> List<T>.a(; the name is the last one before the bracket
      { kind: "function", start: /fun (?:[^\n(){}=;`]{0,200}[. >])?(?<name>[\w\u00c0-\uffff]+) *(?=\()/ },
      // fun `a name with blanks`(
      { kind: "function", start: /fun (?:[^\n(){}=;`]{0,200}[. >])?`(?<name>[^`\n]{1,200})` *(?=\()/ },
      // typealias A = B; typealias A<T> = B
      { kind: "type", start: /typealias +(?<name>[\w\u00c0-\uffff]+) *(?=[<=])/ },
    ],
    // The head of a class may have its constructor on a line of its own.
    goesOn: /(?:(?:public|private|protected|internal) +)?(?:(?:actual|expect) +)?constructor(?![\w\u00c0-\uffff])|where(?![\w\u00c0-\uffff])/,
  },
  resolve: {
    name: {
      separator: ".",
      // A .kts file is a script: no import names one.
      drops: ["`"],
      endings: [".kt", ".java"],
      wildcards: ["*"],
      member: "folder",
      outside: /(?:java|javax|kotlin)\./,
      usualFolders: ["src/main/kotlin", "src/main/java", "src"],
    },
  },
  entryPoints: [
    { pattern: /@SpringBootApplication(?!\w)/, reason: "is a Spring Boot application class" },
    { pattern: /(?:suspend +)?fun +main *\(/, reason: "has a main function" },
  ],
  testFolders: ["src/test", "src/it", "src/integrationTest"],
  testFiles: ["*Test", "*Tests", "*IT"],
} satisfies LanguagePack;

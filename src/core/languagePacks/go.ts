/** Go, as data (the format: codePatterns.ts). */

import type { LanguagePack } from "../codePatterns.js";

export const GO = {
  languages: [{ id: "go", name: "Go", extensions: [".go"] }],
  mask: {
    lineComments: ["//"],
    blockComments: [{ open: "/*", close: "*/" }],
    quotes: [
      { kind: "string", open: "`", close: "`", lines: true },
      { kind: "string", open: '"', close: '"', escape: "\\" },
      { kind: "string", open: "'", close: "'", escape: "\\" },
    ],
  },
  separators: ";{}",
  imports: [
    // import "a/b"; import x "a/b"; import . "a/b"; import _ "a/b"; import ( … ): every string in the bracket
    { start: /import(?![\w\u00c0-\uffff]) *(?:[\w.\u00c0-\uffff]+ +)?/, reads: "string", rule: "package" },
  ],
  definitions: {
    patterns: [
      // func a(; func a[T any](
      { kind: "function", start: /func +(?<name>[\w\u00c0-\uffff]+) *(?=[([])/ },
      // func (r *T) a(; a function with no name is written without the blank
      { kind: "method", start: /func +(?=\()/, afterBracket: /\) *(?<name>[\w\u00c0-\uffff]+) *(?=[([])/ },
      // type A struct {; type A interface {
      { kind: "class", start: /type +(?<name>[\w\u00c0-\uffff]+) +(?:struct|interface)(?![\w\u00c0-\uffff])/ },
      // type A[T any] struct {
      { kind: "class", start: /type +(?<name>[\w\u00c0-\uffff]+)(?=\[)/, afterBracket: /\] *(?:struct|interface)(?![\w\u00c0-\uffff])/ },
      // type A int; type A = b; type A[T any] []T
      { kind: "type", start: /type +(?<name>[\w\u00c0-\uffff]+)/ },
    ],
  },
  resolve: {
    package: {
      separator: "/",
      endings: [""],
      folder: true,
      projectFiles: [{ file: "go.mod", pattern: /^module[ \t]+"?(?<prefix>[^ \t\r\n"]{1,200})/ }],
      projectsOnly: true,
    },
  },
  testFiles: ["*_test"],
} satisfies LanguagePack;

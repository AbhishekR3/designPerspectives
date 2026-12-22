/** JavaScript and TypeScript, as data (the format: codePatterns.ts). */

import type { LanguagePack } from "../codePatterns.js";

export const JAVASCRIPT = {
  languages: [
    { id: "javascript", name: "JavaScript", extensions: [".js", ".jsx", ".mjs", ".cjs"] },
    { id: "typescript", name: "TypeScript", extensions: [".ts", ".tsx", ".mts", ".cts"] },
  ],
  mask: {
    lineComments: ["//"],
    blockComments: [{ open: "/*", close: "*/" }],
    quotes: [
      { kind: "string", open: '"', close: '"', escape: "\\" },
      { kind: "string", open: "'", close: "'", escape: "\\" },
      { kind: "string", open: "`", close: "`", escape: "\\", lines: true, hole: ["${", "}"] },
      {
        kind: "regex",
        mark: "/",
        escape: "\\",
        follows: {
          // Not `}`: in markup, <a b={c} /> has a slash there.
          characters: "(,=:[!&|?{;+-*%~^>",
          words: ["return", "typeof", "case", "in", "of", "delete", "void", "throw", "do", "else", "instanceof", "yield", "await", "new"],
        },
      },
    ],
  },
  separators: ";{}",
  imports: [
    // import "x"
    { start: /import[ \n]{0,200}(?=["'])/, reads: "string", rule: "file" },
    // import a from "x"; import * as a from "x"; export * from "x"
    { start: /(?:import|export)(?![\w$])[\w$*, \n\u00c0-\uffff]{1,400}?from[ \n]{0,200}(?=["'])/, reads: "string", rule: "file" },
    // import a, { b, c as d } from "x"; export { a } from "x"
    { start: /(?:import|export)(?![\w$])[\w$*, \n\u00c0-\uffff]{0,400}(?=\{)/, afterBracket: /\}[ \n]{0,200}from[ \n]{0,200}(?=["'])/, reads: "string", rule: "file" },
    // require("x"); await import("x"); import a = require("x")
    { start: /(?:require|import) *\([ \n]{0,200}(?=["'`])/, reads: "string", rule: "file", anywhere: true },
  ],
  definitions: {
    modifier: /(?:export|default|declare|abstract|async|public|private|protected|static|readonly|override|get|set)(?![\w$\u00c0-\uffff])|@[\w$.\u00c0-\uffff]+/,
    notNames: ["if", "for", "while", "switch", "catch", "return", "function", "constructor", "else", "do", "try", "with", "case", "extends", "implements"],
    patterns: [
      // function a(b) {; function* a() {
      { kind: "function", start: /function(?![\w$]) *(?:\* *)?(?<name>[A-Za-z_$\u00c0-\uffff][\w$\u00c0-\uffff]*) *[<(]/ },
      // const a = function; const a = b => c; const a: T = async b => c; the function may start on the next line
      {
        kind: "function",
        start: /(?:const|let|var) +(?<name>[A-Za-z_$\u00c0-\uffff][\w$\u00c0-\uffff]*) *(?::[^\n;]{0,400}?)?=[ \n]{0,200}(?:async *)?(?:function(?![\w$])|[\w$\u00c0-\uffff]+ *=>)/,
      },
      // const a = (b, c) => d; const a: T = (b) => c; const a = async <T>(b: T): Promise<T> => c
      {
        kind: "function",
        start: /(?:const|let|var) +(?<name>[A-Za-z_$\u00c0-\uffff][\w$\u00c0-\uffff]*) *(?::[^\n;]{0,400}?=[ \n]{0,200}(?:async *)?|=[ \n]{0,200}(?:async *)?(?:<[^\n(){}]{0,200}> *)?)(?=\()/,
        afterBracket: /\) *(?::[^\n]{0,400}?)?=>/,
      },
      // class A {; class A<T> extends B {
      { kind: "class", start: /class +(?<name>[A-Za-z_$\u00c0-\uffff][\w$\u00c0-\uffff]*) *(?=[<{\n]|extends |implements )/ },
      // interface A {; interface A<T> extends B {; const enum A {; type A = b; type A<T> = b
      { kind: "type", start: /(?:interface|(?:const +)?enum) +(?<name>[A-Za-z_$\u00c0-\uffff][\w$\u00c0-\uffff]*) *(?=[<{\n]|extends )/ },
      { kind: "type", start: /type +(?<name>[A-Za-z_$\u00c0-\uffff][\w$\u00c0-\uffff]*) *(?=[=<])/ },
      // a(b) {; #a<T>(b: T): c {; *a() {; a() {}; a() { return b; }. What ends in `=> {` is an arrow function, and text in
      // markup may look the same but for what is in the brackets: Total (a) {b}.
      {
        kind: "method",
        start: /(?:\* *)?#?(?<name>[A-Za-z_$\u00c0-\uffff][\w$\u00c0-\uffff]*) *(?:<[^\n(){}]{0,200}> *)?(?=\()/,
        afterBracket: /\) *(?::[^\n]{0,400}?(?:[^=\n]>|[^> \n]) *)?\{ *(?=\n|$|\}|[\w$\u00c0-\uffff]+[ (=;.])/,
        indented: true,
      },
    ],
  },
  resolve: {
    file: {
      separator: "/",
      relative: "path",
      endings: ["", ".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".mts", ".cts", "/index.ts", "/index.tsx", "/index.js", "/index.jsx", "/index.mjs", "/index.cjs", "/index.mts", "/index.cts"],
      swaps: { ".js": [".ts", ".tsx"], ".jsx": [".tsx"], ".mjs": [".mts"], ".cjs": [".cts"] },
      outside: /[^.]/,
    },
  },
  entryPoints: [
    { pattern: /(?:(?:const|let|var) +[\w$]+ *= *)?(?:await +)?[\w$.]+\.listen *\(/, reason: "starts a web server" },
    { pattern: /(?:(?:const|let|var) +[\w$]+ *= *)?(?:https?\.)?createServer *\(/, reason: "starts a web server" },
  ],
  testFolders: ["tests", "test", "__tests__", "spec"],
  testFiles: ["*.test", "*.spec"],
} satisfies LanguagePack;

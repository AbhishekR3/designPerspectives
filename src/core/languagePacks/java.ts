/** Java, as data (the format: codePatterns.ts). */

import type { LanguagePack } from "../codePatterns.js";

export const JAVA = {
  languages: [{ id: "java", name: "Java", extensions: [".java"] }],
  mask: {
    lineComments: ["//"],
    blockComments: [{ open: "/*", close: "*/" }],
    quotes: [
      { kind: "string", open: '"""', close: '"""', escape: "\\", lines: true },
      { kind: "string", open: '"', close: '"', escape: "\\" },
      { kind: "string", open: "'", close: "'", escape: "\\" },
    ],
  },
  separators: ";{}",
  imports: [
    // import a.b.C; import a.b.*; import static a.b.C.d
    { start: /import +(?:static +)?/, reads: /[\w$.*\u00c0-\uffff]+/, rule: "class" },
  ],
  definitions: {
    // Also the type parameters of a method: <T extends A<T>> T b()
    modifier:
      /(?:public|protected|private|static|final|abstract|default|synchronized|native|strictfp|sealed|non-sealed|transient|volatile)(?![\w$\u00c0-\uffff])|@(?!interface(?![\w$]))[\w$.\u00c0-\uffff]+|<[^()\n;={}]{1,200}?>(?= +[\w$@\u00c0-\uffff])/,
    notNames: ["if", "for", "while", "switch", "catch", "return", "else", "do", "try", "synchronized", "new", "throw", "super", "this", "assert", "yield", "case"],
    patterns: [
      // class A<T> {; interface A {; enum A {; record A(int b) {; @interface A {
      { kind: "class", start: /(?:class|enum|@?interface|record(?= +[\w$\u00c0-\uffff]+ *[<(])) +(?<name>[\w$\u00c0-\uffff]+)/ },
      // List<A> b(int c) throws D {; int[] b(); the name may be on the next line
      {
        kind: "method",
        start: /(?!(?:return|new|else|throw|case|assert|yield|do|goto|package|import)(?![\w$]))[\w$.\u00c0-\uffff]+(?:<[^()\n;={}]{1,200}>)?[[\] \n]{1,100}(?<name>[\w$\u00c0-\uffff]+) *(?=\()/,
        afterBracket: /\)[^(){};=]{0,400}[{;]/,
      },
      // A(int b) throws C {: a constructor
      { kind: "method", start: /(?<name>[A-Z\u00c0-\uffff][\w$\u00c0-\uffff]*) *(?=\()/, afterBracket: /\)[^(){};=]{0,400}\{/ },
    ],
    goesOn: /(?:extends|implements|permits)(?![\w$\u00c0-\uffff])/,
  },
  resolve: {
    class: { separator: ".", endings: [".java", ".kt"], wildcards: ["*"], member: true, outside: /javax?\./, usualFolders: ["src/main/java", "src"] },
  },
  entryPoints: [
    { pattern: /@SpringBootApplication(?!\w)/, reason: "is a Spring Boot application class" },
    { pattern: /(?:public +static|static +public) +(?:final +)?void +main *\(/, reason: "has a main method" },
  ],
  testFolders: ["src/test", "src/it", "src/integrationTest"],
  testFiles: ["*Test", "*Tests", "*IT"],
} satisfies LanguagePack;

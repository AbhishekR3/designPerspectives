/** C#, as data (the format: codePatterns.ts). */

import type { LanguagePack } from "../codePatterns.js";

export const CSHARP = {
  languages: [{ id: "csharp", name: "C#", extensions: [".cs"] }],
  mask: {
    // The directives are followed by free text, which may hold an apostrophe or a quote.
    lineComments: ["//", "#region", "#endregion", "#pragma", "#error", "#warning"],
    blockComments: [{ open: "/*", close: "*/" }],
    quotes: [
      // """ ... """, with as many quotes at the end as at the start; also $""" ... """
      { kind: "raw", open: /"(?<id>"""{0,20})/, close: '"$id' },
      { kind: "raw", open: /\$(?<id>""""{0,20})/, close: "$id" },
      // @"a ""b"" c"
      { kind: "string", open: '@"', close: '"', escape: '"', lines: true },
      { kind: "string", open: '$@"', close: '"', escape: '"', lines: true, hole: ["{", "}"], doubled: true },
      { kind: "string", open: '@$"', close: '"', escape: '"', lines: true, hole: ["{", "}"], doubled: true },
      { kind: "string", open: '$"', close: '"', escape: "\\", hole: ["{", "}"], doubled: true },
      { kind: "string", open: '"', close: '"', escape: "\\" },
      { kind: "whole", pattern: /'(?:\\[ux][\da-fA-F]{1,4}|\\[^ux\n]|[^'\\\n])'/ },
    ],
  },
  separators: ";{}",
  imports: [
    // using static A.B.C; global using static A.B.C;
    { start: /(?:global +)?using +static +(?:global::)?/, reads: /[\w.\u00c0-\uffff]+/, rule: "type" },
    // using X = A.B.C;
    { start: /(?:global +)?using +(?:unsafe +)?[\w\u00c0-\uffff]+ *= *(?:global::)?(?=[\w.\u00c0-\uffff]+ *[;<])/, reads: /[\w.\u00c0-\uffff]+/, rule: "type" },
    // using A.B; the `;` right behind the name keeps out `using var x = y;`
    { start: /(?:global +)?using +(?:global::)?(?=[\w.\u00c0-\uffff]+ *;)/, reads: /[\w.\u00c0-\uffff]+/, rule: "namespace" },
  ],
  definitions: {
    // `new` hides a member only when a type and a name follow; `new A() {` creates an object.
    modifier:
      /(?:public|private|protected|internal|static|readonly|virtual|override|abstract|sealed|async|partial|extern|unsafe|const|volatile|ref|required|file)(?![\w\u00c0-\uffff])|new(?= +(?:public|private|protected|internal|unsafe|static|virtual|abstract|readonly|async|class|struct|interface|record|enum|delegate)(?![\w\u00c0-\uffff])| +[\w.\u00c0-\uffff]+(?:<[^\n(){};=]{1,100}>)?[[\]?]{0,4} +[\w.\u00c0-\uffff]+ *[<(])|(?=\[)/,
    notNames: [
      "if",
      "for",
      "foreach",
      "while",
      "switch",
      "catch",
      "return",
      "else",
      "do",
      "new",
      "throw",
      "await",
      "yield",
      "using",
      "lock",
      "fixed",
      "when",
      "is",
      "as",
      "and",
      "or",
      "not",
      "with",
      "in",
      "operator",
      "nameof",
      "typeof",
      "sizeof",
      "default",
      "stackalloc",
    ],
    patterns: [
      // record A(int B); record A {
      { kind: "class", start: /record +(?:(?:class|struct) +)?(?<name>[\w\u00c0-\uffff]+) *(?=[<({:;\n])/ },
      { kind: "class", start: /(?:class|struct|interface|enum) +(?<name>[\w\u00c0-\uffff]+)/ },
      // delegate void A(int b);
      {
        kind: "type",
        start: /delegate +[\w.\u00c0-\uffff]+(?:<[^\n={};]{1,200}>)?[[\]?* ]{1,50}(?<name>[\w\u00c0-\uffff]+) *(?:<[^\n(){};=<>]{1,100}> *)?(?=\()/,
      },
      // public (int, string) A(: a tuple as the type, behind the last modifier
      {
        kind: "method",
        start: /(?:public|private|protected|internal|static|async|virtual|override|abstract|sealed|new|unsafe|extern|partial|readonly) +(?=\()/,
        afterBracket: /\)[[\]?]{0,4} +(?<name>[\w\u00c0-\uffff]+) *(?:<[^\n(){};=<>]{1,100}> *)?(?=\()/,
      },
      // T A<T>(T b) where T : new() {; int[] B() => c; void I.D();
      {
        kind: "method",
        start:
          /(?!(?:return|new|else|throw|await|yield|using|case|var|goto|lock|fixed|select|where|orderby|group|join|let|from|in|is|and|or|not|if|while|switch|typeof|sizeof|delegate)(?![\w\u00c0-\uffff]))[\w.:\u00c0-\uffff]+(?:<[^\n={};]{1,200}>)?[[\]?* ]{1,100}(?:[\w.\u00c0-\uffff]+(?:<[^\n(){};=<>]{1,100}>)?\.)?(?<name>[\w\u00c0-\uffff]+) *(?:<[^\n(){};=<>]{1,100}> *)?(?=\()/,
        afterBracket: /\)[ \n]{0,200}(?:where [^{};=]{0,300})?(?:\{|=>|;)/,
      },
      // A(int b) : base(b) {: a constructor. A(int b) => c = b;: an arm of a switch looks the same, but ends in a comma or before a }
      {
        kind: "method",
        start: /(?<name>[A-Z\u00c0-\uffff][\w\u00c0-\uffff]*) *(?=\()/,
        afterBracket: /\)[ \n]{0,200}(?:\{|=>(?=[^\n;}]{0,400};| {0,200}\n[^\n;}]{0,400};|[^;{},]{0,400};)|:[ \n]{0,50}(?:base|this) *\()/,
      },
    ],
  },
  resolve: {
    namespace: {
      separator: ".",
      endings: [""],
      folder: true,
      projectFiles: [{ file: "*.csproj", pattern: /<RootNamespace>(?<prefix>[^<\n]{1,200})<\/RootNamespace>/ }, { file: "*.csproj" }],
    },
    type: {
      separator: ".",
      endings: [".cs"],
      member: "folder",
      projectFiles: [{ file: "*.csproj", pattern: /<RootNamespace>(?<prefix>[^<\n]{1,200})<\/RootNamespace>/ }, { file: "*.csproj" }],
    },
  },
  testFolders: ["test", "tests"],
  testFiles: ["*Test", "*Tests"],
} satisfies LanguagePack;

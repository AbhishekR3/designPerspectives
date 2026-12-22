/** C and C++, as data (the format: codePatterns.ts). */

import type { LanguagePack } from "../codePatterns.js";

export const C = {
  languages: [
    { id: "c", name: "C", extensions: [".c", ".h"] },
    { id: "cpp", name: "C++", extensions: [".cc", ".cpp", ".cxx", ".hh", ".hpp", ".hxx"] },
  ],
  mask: {
    lineComments: ["//"],
    blockComments: [{ open: "/*", close: "*/" }],
    quotes: [
      // R"x(…)x"
      { kind: "raw", open: /R"(?<id>[^ ()\\\n"]{0,16})\(/, close: ')$id"' },
      { kind: "string", open: '"', close: '"', escape: "\\" },
      // One character or one escape: 1'000 has a single mark and opens nothing.
      { kind: "whole", pattern: /'(?:\\[^\n][^'\n]{0,10}|[^'\\\n])'/ },
    ],
    joinsLines: "\\",
  },
  separators: ";{}",
  imports: [
    // #include "a/b.h"
    { start: /# *(?:include|import) *(?=")/, reads: "string", rule: "quoted" },
    // #include <a/b.h>
    { start: /# *(?:include|import) *</, reads: /[\w.+/-]{1,200}/, rule: "angle" },
  ],
  definitions: {
    // Also template<…> on the same line, and [[…]] before its bracket.
    modifier:
      /(?:static|inline|__inline__|virtual|explicit|constexpr|consteval|friend|typedef|export|__extension__|__attribute__|__declspec|alignas)(?![\w\u00c0-\uffff])|extern(?![\w\u00c0-\uffff])(?: *"·{0,10}")?|template *<[^<>;{}\n]{0,200}>|(?=\[\[)/,
    notNames: [
      "if",
      "for",
      "while",
      "switch",
      "catch",
      "return",
      "sizeof",
      "else",
      "do",
      "constexpr",
      "defined",
      "alignof",
      "decltype",
      "static_assert",
      "_Static_assert",
      "asm",
      "__asm__",
      "noexcept",
      "throw",
      "new",
      "delete",
      "case",
      "operator",
    ],
    patterns: [
      // class A {; class A : public B {; struct A {; union A {; enum class A : int {: only where a body follows
      {
        kind: "class",
        start: /(?:class|struct|union|enum(?: +(?:class|struct))?) +(?:[A-Z][A-Z0-9_]{1,40} +)?(?:[\w<>,]{0,100}::)?(?<name>[A-Za-z_][\w]*)(?: +final)?[ \n]{0,100}(?=\{|:(?!:)[^;{}=()]{0,300}\{)/,
      },
      // A::A(…) : b(c): a long list of members may hide the brace
      {
        kind: "function",
        start: /[A-Za-z_][\w<>,:]{0,200}::(?<name>[A-Z]\w*) *(?=\()/,
        afterBracket: /\)[ \n]{0,100}(?:noexcept[ \n]{0,100})?:(?!:)/,
        indented: false,
      },
      // static int *a(…) {; std::vector<int> A::b(…) const {: a head and the name on one line
      {
        kind: "function",
        start: /(?!(?:case|return|else|new|throw|delete|goto)(?![\w]))[A-Za-z_][\w *&:<>,]{0,200}[ *&:>](?<name>~?[A-Za-z_][\w]*) *(?=\()/,
        afterBracket: /\)[ &\n]{0,100}(?:(?:const|noexcept|override|final|volatile|mutable|try|->|:(?!:)|[A-Z][A-Z_]{3,60}\()[^;{}=#]{0,400}?)?\{/,
      },
      // a(…) {: the return type is on the line above
      {
        kind: "function",
        start: /(?<name>~?[A-Z0-9_]{0,60}[a-z][\w]*) *(?=\()/,
        afterBracket: /\)[ &\n]{0,100}(?:(?:const|noexcept|override|final|volatile|mutable|try|->|:(?!:)|[A-Z][A-Z_]{3,60}\()[^;{}=#]{0,400}?)?\{/,
        indented: false,
      },
      // A(…) : b(c) {, ~A() {: inside a class body. A name in capitals alone is a macro.
      {
        kind: "function",
        start: /(?<name>~[A-Za-z_][\w]*|[A-Z][A-Z0-9_]{0,60}[a-z][\w]*) *(?=\()/,
        afterBracket: /\)[ &\n]{0,100}(?:(?:const|noexcept|override|final|try|:(?!:)|[A-Z][A-Z_]{3,60}\()[^;{}=#]{0,400}?)?\{/,
        indented: true,
      },
    ],
  },
  resolve: {
    quoted: { separator: "/", relative: "first", endings: [""], usualFolders: ["include", "src"], shortestTail: 1 },
    angle: { separator: "/", endings: [""], usualOnly: true, usualFolders: ["include", "src"], shortestTail: 2 },
  },
} satisfies LanguagePack;

/** PHP, as data (the format: codePatterns.ts). */

import type { LanguagePack } from "../codePatterns.js";

export const PHP = {
  languages: [{ id: "php", name: "PHP", extensions: [".php"] }],
  mask: {
    codeBetween: { open: /<\?(?:php(?!\w)|=)/, close: "?>" },
    // #[…] is an attribute.
    lineComments: ["//", { mark: "#", not: "[" }],
    blockComments: [{ open: "/*", close: "*/" }],
    quotes: [
      { kind: "heredoc", open: /<<< {0,20}(?<id>[A-Za-z_]\w*)/ },
      { kind: "heredoc", open: /<<< {0,20}'(?<id>[A-Za-z_]\w*)'/ },
      { kind: "heredoc", open: /<<< {0,20}"(?<id>[A-Za-z_]\w*)"/ },
      { kind: "string", open: '"', close: '"', escape: "\\", lines: true },
      { kind: "string", open: "'", close: "'", escape: "\\", lines: true },
    ],
  },
  separators: ";{}",
  imports: [
    // use function A\b; use const A\B;
    { start: /use +(?:function|const) +\\?/, reads: /[\w\\\u00c0-\uffff]+/, rule: "member", indented: false },
    // use A\B; use A\B as C; use A\B, C\D; use A\{B, C as D}. An indented `use` adds a trait to a class.
    { start: /use +\\?(?=[A-Za-z_\u00c0-\uffff])/, reads: /(?!(?:function|const) )[\w\\\u00c0-\uffff]+/, rule: "class", indented: false },
    // require 'a.php'; require_once(__DIR__ . '/a.php'); return require 'a'; $a = include 'b'
    {
      start: /(?:(?:return|\$\w+(?:\[[^\n\]]{0,100}\])? *[.?]?=) *)?(?:require|include)(?:_once)?(?!\w) *(?:\( *)?(?:__DIR__ *\. *)?(?=["'])/,
      reads: "string",
      rule: "file",
    },
  ],
  definitions: {
    modifier: /(?:public|protected|private|static|abstract|final|readonly)(?![\w\u00c0-\uffff])|#(?=\[)/,
    notNames: ["extends", "implements"],
    patterns: [
      // function a(; function &a(
      { kind: "function", start: /function +(?:& *)?(?<name>[A-Za-z_\u00c0-\uffff][\w\u00c0-\uffff]*) *(?=\()/ },
      { kind: "class", start: /(?:class|interface|trait|enum) +(?<name>[A-Za-z_\u00c0-\uffff][\w\u00c0-\uffff]*)/ },
    ],
  },
  resolve: {
    class: {
      separator: "\\",
      endings: [".php"],
      member: true,
      projectsOnly: true,
      projectFiles: [{ file: "composer.json", pattern: /"(?<prefix>[A-Za-z_][\w\\]{0,150}\\\\)"\s{0,20}:\s{0,20}(?:\[\s{0,20})?"(?<dir>[^"\n]{0,200})"/ }],
    },
    member: {
      separator: "\\",
      endings: [".php"],
      member: "folder",
      projectsOnly: true,
      projectFiles: [{ file: "composer.json", pattern: /"(?<prefix>[A-Za-z_][\w\\]{0,150}\\\\)"\s{0,20}:\s{0,20}(?:\[\s{0,20})?"(?<dir>[^"\n]{0,200})"/ }],
    },
    file: { separator: "/", relative: "first", endings: [""] },
  },
} satisfies LanguagePack;

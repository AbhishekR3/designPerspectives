/** Rust, as data (the format: codePatterns.ts). */

import type { LanguagePack } from "../codePatterns.js";

export const RUST = {
  languages: [{ id: "rust", name: "Rust", extensions: [".rs"] }],
  mask: {
    lineComments: ["//"],
    blockComments: [{ open: "/*", close: "*/", nested: true }],
    quotes: [
      // r"…", r#"…"#, br"…"
      { kind: "raw", open: /r(?<id>#{0,16})"/, close: '"$id' },
      { kind: "string", open: '"', close: '"', escape: "\\", lines: true },
      // One character or one escape: 'a without a second mark is a lifetime.
      { kind: "whole", pattern: /'(?:\\[^\n][^'\n]{0,10}|[^'\\\n])'/ },
    ],
  },
  separators: ";{}",
  imports: [
    // use a::b; use a::{b, c::{d, e as f}}; use {a::b, c}; use a::*; pub(crate) use ::a::b
    { start: /(?:pub(?: *\([^()\n]{0,40}\))? +)?use(?: +(?!(?:::)?super(?![\w\u00c0-\uffff]))(?:::)?| *(?=\{))/, reads: /[\w:\u00c0-\uffff]+\*?|\*/, rule: "path" },
    // use super::a: only with no indent. An indented one is in a module inside the same file.
    { start: /(?:pub(?: *\([^()\n]{0,40}\))? +)?use +(?:::)?/, reads: /[\w:\u00c0-\uffff]+\*?|\*/, rule: "path", indented: false },
    // extern crate a;
    { start: /(?:pub +)?extern +crate +(?!self(?![\w\u00c0-\uffff]))/, reads: /[\w\u00c0-\uffff]+/, rule: "path" },
    // mod a; but not mod a { … }
    { start: /(?:pub(?: *\([^()\n]{0,40}\))? +)?mod +(?=[\w\u00c0-\uffff]+ *;)/, reads: /[\w\u00c0-\uffff]+/, rule: "module" },
  ],
  definitions: {
    // Also an attribute on the same line: #[…]
    modifier: /(?:pub|async|unsafe|const|default)(?![\w\u00c0-\uffff])|extern(?![\w\u00c0-\uffff])(?: *"·{0,20}")?|#/,
    patterns: [
      // fn a(; fn a<T>(
      { kind: "function", start: /fn +(?:r#)?(?<name>[\w\u00c0-\uffff]+) *(?=[<(])/ },
      { kind: "function", start: /macro_rules! *(?<name>[\w\u00c0-\uffff]+)/ },
      // struct A {; struct A(u8); struct A; trait A: B {; enum A<T> where
      { kind: "class", start: /(?:struct|enum|trait|union) +(?<name>[\w\u00c0-\uffff]+) *(?=[<({;:\n]|where(?![\w\u00c0-\uffff]))/ },
      // type A = b; type A<T> = b
      { kind: "type", start: /type +(?<name>[\w\u00c0-\uffff]+) *(?=[=<])/ },
      // impl A {; impl<T> A for B<T> {: its functions are methods
      { kind: "scope", start: /impl(?![\w\u00c0-\uffff])/ },
    ],
    // `where` stands on a line of its own between the head and the body.
    goesOn: /where(?![\w\u00c0-\uffff])/,
  },
  resolve: {
    path: {
      separator: "::",
      relative: { here: "self", up: "super", root: "crate" },
      folderFiles: ["mod", "lib", "main"],
      endings: [".rs", "/mod.rs", "/lib.rs", "/main.rs"],
      wildcards: ["*", "self"],
      member: true,
      projectFiles: [{ file: "Cargo.toml", pattern: /^name *= *"(?<prefix>[\w-]+)"/, dir: "src" }],
      projectsOnly: true,
    },
    module: { separator: "::", relative: "always", folderFiles: ["mod", "lib", "main"], endings: [".rs", "/mod.rs", "/lib.rs", "/main.rs"] },
  },
} satisfies LanguagePack;

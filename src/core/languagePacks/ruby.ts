/** Ruby, as data (the format: codePatterns.ts). */

import type { LanguagePack } from "../codePatterns.js";

export const RUBY = {
  languages: [{ id: "ruby", name: "Ruby", extensions: [".rb"] }],
  mask: {
    lineComments: ["#"],
    blockComments: [{ open: "\n=begin", close: "\n=end" }],
    quotes: [
      // <<~A, <<-A, <<A, <<~'A': IDs in capitals
      { kind: "heredoc", open: /<<[~-]?["'`]?(?<id>[A-Z_][A-Z0-9_]*)(?![a-z])["'`]?/ },
      // <<-a and <<~a are no append, so these IDs may be small
      { kind: "heredoc", open: /<<[~-]["'`]?(?<id>[A-Za-z_]\w*)["'`]?/ },
      // ?" is one character, and $' one variable: neither opens a string
      { kind: "whole", pattern: /\?["'`#/](?![\w"'])/ },
      { kind: "whole", pattern: /\$["'`/]/ },
      // %w[ ], %i[ ], %q( ), %Q{ }, %r{ } and the other brackets: a letter and a bracket
      { kind: "raw", open: /%(?<id>)[iIqsx]\[/, close: "]" },
      { kind: "raw", open: /%(?<id>)[wiIqsx]\(/, close: ")" },
      { kind: "raw", open: /%(?<id>)[wiIqsx]\{/, close: "}" },
      { kind: "raw", open: /%(?<id>)[wiIqsx]</, close: ">" },
      { kind: "string", open: "%Q(", close: ")", escape: "\\", lines: true, hole: ["#{", "}"] },
      { kind: "string", open: "%Q{", close: "}", escape: "\\", lines: true, hole: ["#{", "}"] },
      { kind: "string", open: "%Q[", close: "]", escape: "\\", lines: true, hole: ["#{", "}"] },
      { kind: "string", open: "%w[", close: "]", escape: "\\", lines: true, hole: ["[", "]"] },
      { kind: "string", open: "%W[", close: "]", escape: "\\", lines: true, hole: ["[", "]"] },
      { kind: "string", open: "%r|", close: "|", escape: "\\", lines: true, hole: ["#{", "}"] },
      // Where the hole is the pair of brackets itself, they may nest inside: %r{a{2}}, %W[#{a[0]}].
      { kind: "string", open: "%r%", close: "%", escape: "\\", lines: true },
      { kind: "string", open: '%r"', close: '"', escape: "\\", lines: true },
      { kind: "string", open: "%r{", close: "}", escape: "\\", lines: true, hole: ["{", "}"] },
      { kind: "string", open: "%r[", close: "]", escape: "\\", lines: true, hole: ["#{", "}"] },
      { kind: "string", open: "%r(", close: ")", escape: "\\", lines: true, hole: ["#{", "}"] },
      // A regular expression over lines starts with a slash at the end of its line.
      { kind: "string", open: "= /\n", close: "/", escape: "\\", lines: true },
      { kind: "string", open: "'", close: "'", escape: "\\", lines: true },
      { kind: "string", open: '"', close: '"', escape: "\\", lines: true, hole: ["#{", "}"] },
      { kind: "string", open: "`", close: "`", escape: "\\", lines: true, hole: ["#{", "}"] },
      {
        kind: "regex",
        mark: "/",
        escape: "\\",
        hole: ["#{", "}"],
        follows: {
          characters: "(,=:[!&|?{};+-*%~^<>",
          words: ["return", "if", "unless", "while", "until", "and", "or", "not", "when", "then", "else", "elsif", "in", "do", "puts", "case"],
        },
      },
    ],
  },
  separators: ";",
  imports: [
    // require "a/b"; require("a"); load "a.rb"
    { start: /(?:require|load)(?: +|\( *)(?=["'])/, reads: "string", rule: "library" },
    // autoload :A, "a/b"
    { start: /autoload(?: +|\( *):[\w\u00c0-\uffff]+ *, *(?=["'])/, reads: "string", rule: "library" },
    // require_relative "a"
    { start: /require_relative(?: +|\( *)(?=["'])/, reads: "string", rule: "beside" },
  ],
  definitions: {
    modifier: /(?:private|protected|public|module_function|private_class_method|memoize|ruby2_keywords)(?![\w\u00c0-\uffff])/,
    patterns: [
      // def a; def a?; def a!; def a=(v); def self.a. An operator is no name.
      {
        kind: "function",
        start: /def +(?:[\w@\u00c0-\uffff]+(?:\.|::))?(?<name>[A-Za-z_\u00c0-\uffff][\w\u00c0-\uffff]*(?:[?!]|=(?=[( ]))?)(?![\w#.\u00c0-\uffff])/,
      },
      // class A; class A < B; class A::B; module A
      { kind: "class", start: /(?:class|module) +(?:[\w:\u00c0-\uffff]{0,200}::)?(?<name>[A-Z][\w\u00c0-\uffff]*)(?![\w#\u00c0-\uffff])/ },
    ],
    closing: /end(?![\w?!:\u00c0-\uffff])/,
    // `private` and the like may stand at the indent of their class.
    goesOn: /(?:rescue|ensure|else|private|protected|public|module_function)(?![\w?!:\u00c0-\uffff])/,
  },
  resolve: {
    library: { separator: "/", endings: [".rb", ""], usualOnly: true, usualFolders: ["lib"] },
    beside: { separator: "/", relative: "always", endings: [".rb", ""] },
  },
} satisfies LanguagePack;

/** Swift, as data (the format: codePatterns.ts). Definitions only: its imports name modules, not files. */

import type { LanguagePack } from "../codePatterns.js";

export const SWIFT = {
  languages: [{ id: "swift", name: "Swift", extensions: [".swift"] }],
  mask: {
    lineComments: ["//"],
    blockComments: [{ open: "/*", close: "*/", nested: true }],
    quotes: [
      // #"a "b" c"#
      { kind: "raw", open: /#(?<id>#{0,10})"/, close: '"#$id' },
      { kind: "string", open: '"""', close: '"""', escape: "\\", lines: true, hole: ["\\(", ")"] },
      { kind: "string", open: '"', close: '"', escape: "\\", hole: ["\\(", ")"] },
    ],
  },
  separators: ";{}",
  definitions: {
    // `class func a` is a function: `class` is a modifier only there
    modifier:
      /(?:public|private|fileprivate|internal|open|package|static|final|override|mutating|nonmutating|lazy|weak|unowned|convenience|required|indirect|dynamic|nonisolated|consuming|borrowing|distributed|class(?= +(?:func|override|final|public|private|internal|open)(?![\w\u00c0-\uffff])))(?![\w\u00c0-\uffff])|@[\w.\u00c0-\uffff]+/,
    patterns: [
      // func a(; func a<T>(
      { kind: "function", start: /func +(?<name>[\w\u00c0-\uffff]+) *(?=[(<])/ },
      { kind: "function", start: /func +`(?<name>[^`\n]{1,200})` *(?=[(<])/ },
      // class A; struct A; enum A; protocol A; actor A
      { kind: "class", start: /(?:class|struct|enum|protocol|actor) +(?<name>[\w\u00c0-\uffff]+)/ },
      // extension A; extension A.B
      { kind: "class", start: /extension +(?:[\w.\u00c0-\uffff]{1,200}\.)?(?<name>[\w\u00c0-\uffff]+)/ },
      { kind: "type", start: /typealias +(?<name>[\w\u00c0-\uffff]+) *(?=[<=])/ },
    ],
    goesOn: /where(?![\w\u00c0-\uffff])/,
  },
} satisfies LanguagePack;

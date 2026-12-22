/** The language packs (Wave 5b, COD-06): each passes the pack check, holds only data, and shares no extension with another; the check refuses every kind of pattern that could be slow on hostile code, wherever it stands in a pack, with a reason that names the pack and the place; and the engine holds no name, extension or word of any language. */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { patternsOf, validatePack, type LanguagePack } from "../../src/core/codePatterns.js";
import { LANGUAGE_PACKS } from "../../src/core/languagePacks/index.js";

const CORE = fileURLToPath(new URL("../../src/core/", import.meta.url));
const PACK_FILES = fs.readdirSync(path.join(CORE, "languagePacks")).filter((f) => f !== "index.ts");
const nameOf = (pack: LanguagePack): string => pack.languages.map((l) => l.name).join(" and ");

const parse = (file: string): ts.SourceFile => ts.createSourceFile(file, fs.readFileSync(path.join(CORE, file), "utf8"), ts.ScriptTarget.Latest, true);
function eachNode(node: ts.Node, visit: (node: ts.Node) => void): void {
  visit(node);
  node.forEachChild((child) => eachNode(child, visit));
}

describe("every language pack", () => {
  it.each(LANGUAGE_PACKS.map((p) => [nameOf(p), p] as const))("%s: its patterns are safe to run on code nobody has looked at", (_, pack) => {
    expect(validatePack(pack)).toEqual([]);
  });

  it("has a file of its own, and no two share a language or an extension", () => {
    expect(PACK_FILES.length).toBe(LANGUAGE_PACKS.length);
    const languages = LANGUAGE_PACKS.flatMap((p) => p.languages);
    for (const all of [languages.map((l) => l.id), languages.map((l) => l.name), languages.flatMap((l) => l.extensions)]) expect(all).toEqual([...new Set(all)]);
  });

  // What data is made of. A function, a class, a call, `new`, a name used as a value, or an import of one, is not among it.
  const DATA = new Set([
    ts.SyntaxKind.EndOfFileToken,
    ts.SyntaxKind.ImportClause,
    ts.SyntaxKind.NamedImports,
    ts.SyntaxKind.ImportSpecifier,
    ts.SyntaxKind.VariableStatement,
    ts.SyntaxKind.ExportKeyword,
    ts.SyntaxKind.VariableDeclarationList,
    ts.SyntaxKind.VariableDeclaration,
    ts.SyntaxKind.SatisfiesExpression,
    ts.SyntaxKind.TypeReference,
    ts.SyntaxKind.ObjectLiteralExpression,
    ts.SyntaxKind.PropertyAssignment,
    ts.SyntaxKind.ArrayLiteralExpression,
    ts.SyntaxKind.StringLiteral,
    ts.SyntaxKind.RegularExpressionLiteral,
    ts.SyntaxKind.NumericLiteral,
    ts.SyntaxKind.TrueKeyword,
    ts.SyntaxKind.FalseKeyword,
  ]);
  it.each(PACK_FILES)("%s holds only data", (file) => {
    const wrong: string[] = [];
    const source = parse(path.join("languagePacks", file));
    eachNode(source, (node) => {
      const name = ts.isIdentifier(node) && !ts.isArrayLiteralExpression(node.parent) && !(ts.isPropertyAssignment(node.parent) && node.parent.initializer === node);
      const types = ts.isImportDeclaration(node) && node.getText().startsWith("import type ");
      if (!DATA.has(node.kind) && !name && !types && node !== source) wrong.push(`${ts.SyntaxKind[node.kind]}: ${node.getText().slice(0, 60)}`);
    });
    expect(wrong).toEqual([]);
  });
});

describe("the pack check", () => {
  const LANGUAGES = [{ id: "x", name: "X", extensions: [".x"] }];
  const base = { languages: LANGUAGES, mask: {}, separators: ";" };
  const resolve = { r: { separator: ".", endings: [""] } };
  /** What it says of one pattern, as the start of an import. */
  const problems = (start: RegExp, more: { anywhere?: true } = {}): string[] => {
    const all = validatePack({ ...base, imports: [{ start, reads: "string", rule: "r", ...more }], resolve });
    for (const p of all) expect(p.startsWith(`X, imports[0].start /${start.source}/: `), p).toBe(true);
    return all.map((p) => p.slice(`X, imports[0].start /${start.source}/: `.length));
  };

  it.each<[string, RegExp, string[]]>([
    ["a flag", /a/i, ["it has flags (i); the engine sets its own"]],
    ["a reference back", /(a)\1/, ["it refers back to a group (\\1)"]],
    ["a reference back by name", /(?<x>a)\k<x>/, ["it refers back to a group (\\k<x>)"]],
    ["looking behind", /(?<=a)b/, ["it looks behind ((?<=)"]],
    ["looking behind for what is not there", /(?<!a)b/, ["it looks behind ((?<!)"]],
    ["a repeated group that holds a run", /(?:a+)+b/, ["a group may be optional, but not repeated: (?:a+)+"]],
    ["a repeated group whose branches overlap", /(?:a|ab){2,9}c/, ["a group may be optional, but not repeated: (?:a|ab){2,9}"]],
    ["two runs side by side", /\w+\w+x/, ["\\w+ and the \\w+ behind it can match the same text"]],
    ["two classes that share a character", /[\w.]+[.-]{1,9}x/, ["[\\w.]+ and the [.-]{1,9} behind it can match the same text"]],
    ["two runs with only an optional group between them", / *(?:async +)? *x/, [" * and the  * behind it can match the same text", " + and the  * behind it can match the same text"]],
    ["two runs with only text of both between them", /\w+as\w*x/, ["\\w+ and the \\w* behind it can match the same text"]],
    ["two runs with an optional start of a group between them", /\w+(?:-?\w+)x/, ["\\w+ and the \\w+ behind it can match the same text"]],
    ["two runs in branches that follow each other", /(?:a|\w+)(?:b|\d+)x/, ["\\w+ and the \\d+ behind it can match the same text"]],
    ["a run and a look ahead", /\w+(?=\w+x)/, ["\\w+ and the \\w+ behind it can match the same text"]],
    ["a long run over line ends", /a[^;\u00b7]+b/, ["[^;\\u00b7]+ can match a line end, so it needs a limit of at most 400"]],
    ["a run of 401 over line ends", /a[ \n]{0,401}b/, ["[ \\n]{0,401} can match a line end, so it needs a limit of at most 400"]],
    ["a long run over strings", /a[^\n;]*b/, ["[^\\n;]* can match the content of a string, so it needs a limit of at most 400"]],
    ["a long run over a separator", /a[^\n\u00b7]*b/, ["[^\\n\\u00b7]* can match the separator ;, so it needs a limit of at most 400"]],
    ["nothing at all", /a*(?:b|c?)/, ["it can match nothing"]],
  ])("refuses %s", (_, pattern, expected) => {
    expect(problems(pattern)).toEqual(expected);
  });

  it.each<[string, RegExp]>([
    ["runs with something between them that only one can match", /[\w.]+\.\w+ +\w+(?:<[^\n<>;]{0,200}> *)?x/],
    ["a run that may stand anywhere, up to 400", /a[^;]{0,400}?b *c/],
    ["runs in two branches of one group", /(?:\w+|\d+)x/],
    ["a run behind a look ahead", /(?!no)\w+/],
    ["a fixed count", /\d{4}\d+|·{8}/],
    ["an optional group in an optional group", /a(?: *b(?: *c)?)?/],
  ])("accepts %s", (_, pattern) => {
    expect(problems(pattern)).toEqual([]);
  });

  it("a pattern that is searched for has no long run that could start again inside itself", () => {
    expect(problems(/\w+\.load/)).toEqual([]);
    expect(problems(/\w+\.load/, { anywhere: true })).toEqual(["\\w+ can start again inside itself, so it needs a limit of at most 50"]);
    expect(problems(/\w{1,50}\.load|load *\(/, { anywhere: true })).toEqual([]);
  });

  it("every place that holds a pattern is checked", () => {
    const pack: LanguagePack = {
      ...base,
      mask: {
        codeBetween: { open: /<a{1,9}a{1,9}/, close: ">" },
        quotes: [
          { kind: "raw", open: /R(?<id>a{1,9}a{1,9})/, close: "$id" },
          { kind: "heredoc", open: /<(?<id>a{1,9}a{1,9})/ },
          { kind: "whole", pattern: /'a{1,9}a{1,9}'/ },
        ],
      },
      imports: [{ start: /a{1,9}a{1,9}/, afterBracket: /\)a{1,9}a{1,9}/, reads: /a{1,9}a{1,9}/, rule: "r" }],
      definitions: { modifier: /a{1,9}a{1,9}/, patterns: [{ kind: "class", start: /(?<name>a{1,9}a{1,9})/, afterBracket: /\)a{1,9}a{1,9}/ }], closing: /a{1,9}a{1,9}/, goesOn: /a{1,9}a{1,9}/ },
      entryPoints: [{ pattern: /a{1,9}a{1,9}/, reason: "is one" }],
      resolve: { r: { ...resolve.r, outside: /a{1,9}a{1,9}/, projectFiles: [{ file: "x", pattern: /(?<prefix>a{1,9}a{1,9})/ }] } },
    };
    const places = patternsOf(pack).map((p) => p.where);
    expect(places).toEqual([
      "mask.codeBetween.open",
      "mask.quotes[0].open",
      "mask.quotes[1].open",
      "mask.quotes[2].pattern",
      "imports[0].start",
      "imports[0].afterBracket",
      "imports[0].reads",
      "definitions.modifier",
      "definitions.patterns[0].start",
      "definitions.patterns[0].afterBracket",
      "definitions.closing",
      "definitions.goesOn",
      "entryPoints[0].pattern",
      "resolve.r.outside",
      "resolve.r.projectFiles[0].pattern",
    ]);
    expect(validatePack(pack).map((p) => p.replace(/ \/.*/, ""))).toEqual(places.map((p) => `X, ${p}`));
  });

  it("says what the engine would silently miss: a group, a first character, a bracket, a rule, a mask", () => {
    const imports = [{ start: /a/, reads: "string", rule: "r" }] as const;
    const of = (pack: Partial<LanguagePack>): string[] => validatePack({ ...base, ...pack }).map((p) => p.replace(/ \/.*\/:/, ":"));
    expect(of({ definitions: { patterns: [{ kind: "class", start: /a/ }] } })).toEqual(["X, definitions.patterns[0].start: it needs a group name"]);
    expect(of({ definitions: { patterns: [{ kind: "class", start: /a/, afterBracket: /\)(?<name>b)/ }] } })).toEqual([]);
    expect(of({ definitions: { patterns: [{ kind: "scope", start: /a/ }] } })).toEqual([]);
    expect(of({ mask: { quotes: [{ kind: "raw", open: /(?:R|r)"/, close: '"$id' }] } })).toEqual([
      "X, mask.quotes[0].open: it needs a group id",
      "X, mask.quotes[0].open: it must start with one plain character",
    ]);
    expect(of({ imports: [{ ...imports[0], afterBracket: / *from/ }], resolve })).toEqual(["X, imports[0].afterBracket: it must start with the closing bracket"]);
    expect(of({ imports: [{ ...imports[0], rule: "other" }], resolve })).toEqual(["X, imports[0].rule: the pack has no resolve rule other", "X, resolve.r: no import uses it"]);
    expect(of({ imports: [{ ...imports[0], anywhere: true, indented: true }], resolve })).toEqual(["X, imports[0].indented: a call is looked for anywhere in a line"]);
    expect(of({ imports, resolve: { r: { ...resolve.r, separator: "" } } })).toEqual(["X, resolve.r.separator: it is empty"]);
    expect(of({ imports, resolve: { r: { ...resolve.r, drops: ["a", ""] } } })).toEqual(["X, resolve.r.drops: it holds an empty text"]);
    expect(of({ imports, resolve, mask: undefined })).toEqual(["X, mask: patterns need it"]);
    expect(of({ languages: [{ id: "x", name: "X", extensions: [".X", "x"] }] })).toEqual([
      "X, languages: .X is no extension (a dot and lower case letters)",
      "X, languages: x is no extension (a dot and lower case letters)",
    ]);
  });
});

describe("the engine", () => {
  const ENGINE = ["codePatterns.ts", "codeMask.ts", "codeReader.ts", "codeResolve.ts", "importReader.ts"].filter((f) => fs.existsSync(path.join(CORE, f)));
  const languages = LANGUAGE_PACKS.flatMap((p) => p.languages);
  const rules = LANGUAGE_PACKS.flatMap((p) => Object.values(p.resolve ?? {}));
  const letters = (text: string): string[] => text.match(/[A-Za-z_]{3,}/g) ?? [];
  /** The words of a pattern, without the names of its groups and its escapes. */
  const wordsOf = (re: RegExp): string[] => letters(re.source.replace(/\(\?<\w+>|\\u[\da-fA-F]{4}|\\./g, " "));
  /** The words the packs use, but for those that the engine's own types declare, such as a kind of definition or of mark. */
  const words = new Set([
    ...LANGUAGE_PACKS.flatMap((p) => [...patternsOf(p).flatMap((x) => wordsOf(x.pattern)), ...(p.definitions?.notNames ?? []), ...(p.testFolders ?? []), ...(p.testFiles ?? []).flatMap(letters)]),
    ...rules.flatMap((r) => [...(r.usualFolders ?? []), ...(r.folderFiles ?? []), ...(typeof r.relative === "object" ? Object.values(r.relative) : []), ...r.endings.flatMap(letters)]),
    ...rules.flatMap((r) => (r.projectFiles ?? []).flatMap((f) => letters(f.file))),
  ]);
  // Words of TypeScript itself, which the engine needs for its own checks (`typeof x === "object"`): no language is told by them.
  for (const word of ["object"]) words.delete(word);
  for (const file of ENGINE) eachNode(parse(file), (node) => void (ts.isLiteralTypeNode(node) && ts.isStringLiteral(node.literal) && words.delete(node.literal.text)));
  const extension = new RegExp(`\\.(?:${languages.flatMap((l) => l.extensions.map((e) => e.slice(1))).join("|")})(?![A-Za-z])`);

  it.each(ENGINE)("%s names no language", (file) => {
    const text = fs.readFileSync(path.join(CORE, file), "utf8");
    // As written: a short ID such as "c" is any variable.
    const names = languages.flatMap((l) => [l.name, ...(l.id.length > 2 ? [l.id] : [])]);
    expect(names.filter((name) => new RegExp(`(?<![\\w-])${name.replace(/[+#]/g, "\\$&")}(?![\\w+#-])`).test(text))).toEqual([]);
  });

  it.each(ENGINE)("%s holds no extension, keyword or resolver word of a language in a string or a pattern", (file) => {
    const found: string[] = [];
    eachNode(parse(file), (node) => {
      if (ts.isImportDeclaration(node.parent ?? node)) return;
      if (ts.isStringLiteralLike(node) || ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node)) {
        if (words.has(node.text) || extension.test(node.text)) found.push(node.text);
      } else if (ts.isRegularExpressionLiteral(node)) {
        if (letters(node.text.replace(/\\./g, " ")).some((w) => words.has(w)) || extension.test(node.text)) found.push(node.text);
      }
    });
    expect(found).toEqual([]);
    expect(words.size).toBeGreaterThan(50);
  });
});

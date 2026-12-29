/** No text dp shows calls System Testing "debug" (Wave 29): the literals of the page and the help, of the testing server code, and of the built page. */

import fs from "node:fs";
import path from "node:path";
import ts from "typescript";
import { describe, expect, test } from "vitest";

const ROOT = path.resolve(import.meta.dirname, "../..");

/** Every string, template part and JSX text of a source file; comments and names in the code are none of them. */
function texts(file: string, kind: ts.ScriptKind): string[] {
  const out: string[] = [];
  const visit = (n: ts.Node): void => {
    if (ts.isStringLiteralLike(n) || ts.isTemplateHead(n) || ts.isTemplateMiddleOrTemplateTail(n) || ts.isJsxText(n)) out.push(n.text);
    ts.forEachChild(n, visit);
  };
  visit(ts.createSourceFile(file, fs.readFileSync(path.join(ROOT, file), "utf-8"), ts.ScriptTarget.Latest, false, kind));
  return out;
}

const sources = (dir: string): string[] =>
  fs
    .readdirSync(path.join(ROOT, dir), { recursive: true, encoding: "utf-8" })
    .filter((f) => /\.tsx?$/.test(f))
    .map((f) => path.join(dir, f));

const saysDebug = (file: string): string[] =>
  texts(file, file.endsWith(".tsx") ? ts.ScriptKind.TSX : file.endsWith(".js") ? ts.ScriptKind.JS : ts.ScriptKind.TS)
    .filter((t) => /debug/i.test(t))
    .map((t) => `${file}: ${t}`);

describe('no text says "debug"', () => {
  test("in the page's sources, the help hints and the testing code of the server", () => {
    const files = [
      ...sources("ui/src"),
      "src/shared/helpHints.ts",
      "src/core/testing.ts",
      "src/server/testSession.ts",
      "src/server/testingLog.ts",
      "src/server/interceptProxy.ts",
      "src/server/routes/testing.ts",
    ];
    expect(files.length).toBeGreaterThan(100);
    expect(files.flatMap(saysDebug)).toEqual([]);
  });

  // The libraries in the bundle say "debug" in names of the code (useDebugValue, the `debug` setting of the diagram library), which are
  // no literals, and in one literal: that setting's name in a list of property names, exactly "debug" in lower case, once. A text of dp's
  // in the built page is any other literal with the word, also a label "Debug", or a second "debug".
  test.skipIf(!fs.existsSync(path.join(ROOT, "static/assets/app.js")))("in the built page, apart from the one name the diagram library uses", () => {
    expect(texts("static/assets/app.js", ts.ScriptKind.JS).filter((t) => /debug/i.test(t))).toEqual(["debug"]);
  });
});

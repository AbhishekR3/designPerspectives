/** The pattern reader (Wave 5b, COD-06): every import and definition form of Python, JavaScript, TypeScript and Java is found on its line, and none in a comment, a string or the middle of a line; the masking keeps length and lines for every kind of string; small packs show that the format holds the forms of the other languages; ranges, limits, hints and file types; no file of dp's own code ends inside a string. */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { bracketPairs, maskCode } from "../../src/core/codeMask.js";
import type { DefinitionRules, ImportPattern, LanguagePack, MaskRules, ResolveRule } from "../../src/core/codePatterns.js";
import { validatePack } from "../../src/core/codePatterns.js";
import { definitionsIn, entryPointIn, IMPORT_CHARS_MAX, IMPORTS_MAX, importsIn, isTestFile, LINE_MAX, readDefinitions, readImports } from "../../src/core/codeReader.js";
import { isCodeFile, languageName, languageOf, packOf, SHOWN_EXT } from "../../src/core/fileTypes.js";
import { JAVA } from "../../src/core/languagePacks/java.js";
import { JAVASCRIPT } from "../../src/core/languagePacks/javascript.js";
import { PYTHON } from "../../src/core/languagePacks/python.js";

const REPO = fileURLToPath(new URL("../..", import.meta.url));

// ---------------------------------------------------------------------------------------------------------------- helpers

/** A fixture as it stands in a file: only a backtick and a `${` need a backslash here, and it is taken off. */
const code = (s: TemplateStringsArray): string => (s.raw[0] ?? "").replaceAll("\\`", "`").replaceAll("$\\{", "${").replace(/^\n/, "");

/**
 * What a fixture says must be found in it, as "line what": a comment holds `@i text | text` for imports and `@d kind name` for
 * definitions, on its own line, or n lines below it with `+n`. A line without one must give nothing.
 */
function wanted(text: string, mark: "i" | "d"): string[] {
  const marks = /@([id])(?:\+(\d))? (.+?)(?= *(?:@[id]|\*\/|$))/g;
  return text.split("\n").flatMap((l, i) => [...l.matchAll(marks)].flatMap((m) => (m[1] === mark ? (m[3] ?? "").split(" | ").map((x) => `${i + 1 + Number(m[2] ?? 0)} ${x}`) : [])));
}

function imports(file: string, text: string): string[] {
  const r = importsIn(file, text);
  return "notRead" in r ? [r.notRead] : r.imports.map((x) => `${x.line} ${x.spec}`);
}
const definitions = (file: string, text: string): string[] => definitionsIn(file, text).map((d) => `${d.line} ${d.kind} ${d.name}`);

/** The same for a small pack that is made for one test: it must be a valid one. */
function withPack(parts: Omit<LanguagePack, "languages">) {
  const pack: LanguagePack = { languages: [{ id: "small", name: "Small", extensions: [".small"] }], ...parts };
  expect(validatePack(pack)).toEqual([]);
  return {
    imports: (text: string): string[] => readImports(pack, text)?.imports.map((x) => `${x.line} ${x.spec}`) ?? ["given up"],
    definitions: (text: string): string[] => readDefinitions(pack, text).map((d) => `${d.line} ${d.kind} ${d.name}`),
  };
}

// ------------------------------------------------------------------------------------------------- the forms per language

const PYTHON_CODE = code`
"""A text over several lines:
import no
from no import no
def no(): pass
"""
import os                                     # @i os
import a.b as c, d                            # @i a.b | d
import q.r                                    # @i q.r @i+1 one @i+2 two
import one, \
    two
from pkg.mod import x, y as z                 # @i pkg.mod | pkg.mod.x | pkg.mod.y
from pkg import (                             # @i pkg
    first,  # import no                         @i pkg.first
    second as s,                              # @i pkg.second

    third)                                    # @i pkg.third
from . import near                            # @i .near
from .. import up                             # @i ..up
from .side import q                           # @i .side | .side.q
from . side import r                          # @i .side | .side.r
from ...far.away import t                     # @i ...far.away | ...far.away.t
from pkg.all import *                         # @i pkg.all
from . import *                               # @i .*
import late; import later                     # @i late | later
if True: import inline                        # @i inline
try:
    import deep.er                            # @i deep.er
except ImportError: from lost import found    # @i lost | lost.found
import größe.é                                # @i größe.é
# import no
s = "import no"; t = 'from no import no'
r = r"\"; import no "
multi = '''
import no
from no import no
'''
importable = 1; from_x = 2
import_module("no")
raise Error("import no") from no
from no
import
yield from no.imports
x = important if a else important
it's an apostrophe; import after              # @i after

def f(a, b=")", c=(1, 2)):                    # @d function f
    def inner(): pass                         # @d function inner
    async def g(x): return 1                  # @d function g
class K(Base, metaclass=M):                   # @d class K
    @property
    def size(self): return "def no(): pass"   # @d method size
    async def run(self,                       # @d method run
                  y=1):
        def local(): pass                     # @d function local
class Empty: pass                             # @d class Empty
def größe(): pass                             # @d function größe
@decorate(lambda: 1)
def decorated(): pass                         # @d function decorated
if a: pass
else:
    def other(): pass                         # @d function other
# def no(): pass
define = 1; classes = 2; class_ = 3
undef no
print("class No:", defs)
`;

const JS_CODE = code`
#!/usr/bin/env node
import a from "./a";                                             // @i ./a
import * as b from './b'                                         // @i ./b
import c, { d as e } from "./c";                                 // @i ./c
import {
  f, // from "no"
  g as h,
} from "./f";                                                    // @i ./f
import "./side";                                                 // @i ./side
import data from "./data.json" with { type: "json" };            // @i ./data.json
export * from "./all";                                           // @i ./all
export * as ns from "./ns";                                      // @i ./ns
export { i, j as default } from "./ij";                          // @i ./ij
const k = require("./k"), l = require( './l' );                  // @i ./k | ./l
const { m } = require("m").n;                                    // @i m
const o = await import(\`./o\`);                                   // @i ./o
const lazy = () => import(/* a name */ "./lazy");                // @i ./lazy @d function lazy
fn(...require("./spread"));                                      // @i ./spread
import{p}from"./p";import q from"./q";                           // @i ./p | ./q
if (x) { require("./inside") }                                   // @i ./inside
const half = a / b; const re = /["'\`/]/g, on = require("./on");  // @i ./on
const t = \`text $\{ require("./hole") } text $\{ \`$\{ require("./deep") }\` } require("no")\`;  // @i ./hole | ./deep
// import no from "no"
/* import no from "no"; require("no")
import no from "no" */
const s1 = 'import no from "no"', s2 = "require('no')", s3 = "it\"s; require('no')";
const s4 = \`
import no from "no";
const no = require("no");
function no() {}
\`;
const built = require("./" + name), other = import(\`./$\{name}\`), long = require("a" . b);
object.require("no"); object?.require("no"); __require("no"); $require("no"); requires("no"); importNow("no");
const inText = /require\("no"\)/, isDivision = a / require("./division") / 2;  // @i ./division
const from = "no"; const exported = "from 'no'";
import.meta.url; import
export const value = "no";
don't; require("./after");                                       // @i ./after

function one(a, b = ")") {                                       // @d function one
  function inner() {}                                            // @d function inner
}
async function two() {}                                          // @d function two
function* three() {}                                             // @d function three
export default async function four({ a } = {}) {                 // @d function four
}
/* a comment */ function five() {}                               // @d function five
const six = (a, b) => a + b;                                     // @d function six
export const seven = async (                                     // @d function seven
  a,
  b = (c) => c,
) => {
};
const eight = x => x, no = 1;                                    // @d function eight
let nine = function () {};                                       // @d function nine
var ten = async function* named() {};                            // @d function ten
const eleven =                                                   // @d function eleven
  (a) =>
  (b) => a + b;
class Twelve extends Base {                                      // @d class Twelve
  constructor() {
  }
  thirteen(a) {                                                  // @d method thirteen
    if (a) {
    }
    while (a) {
    }
    for (const b of a) {
    }
    switch (a) {
    }
    call(function () {
    });
    call(a, () => {
    });
  }
  #secret() {                                                    // @d method secret
  }
  static async fourteen(a,                                       // @d method fourteen
    b) {
  }
  get fifteen() {                                                // @d method fifteen
  }
  get(x) {                                                       // @d method get
  }
  async() {                                                      // @d method async
  }
  async *sixteen() {                                             // @d method sixteen
  }
}
class
  No {}
const Brackets = (a, b);
const madeInPlace = (() => {
})();
const cast = (a || b).c;
return function () {
};
const words = "function no() {}", more = 'class No {';
// function no() {}
/*
function no() {}
class No {
*/
functions(1); classes = 2; class_ = 3;
`;

const TS_CODE = code`
import type { A } from "./types";                                // @i ./types
import { type B, C } from "./b.js";                              // @i ./b.js
import fs = require("fs");                                       // @i fs
export type { D } from "./d";                                    // @i ./d
let inline: import("./inline").T;                                // @i ./inline
declare module "no" {
}
export interface Shape<T> extends Base { a: string }             // @d type Shape
interface Long                                                   // @d type Long
  extends Base {}
type Alias = string | number;                                    // @d type Alias
export type Generic<T> = T[];                                    // @d type Generic
export const enum Colour { Red }                                 // @d type Colour
declare enum Plain { A }                                         // @d type Plain
export abstract class Store<T> implements Shape<T> {             // @d class Store
  private constructor(private readonly a: string) {
  }
  protected abstract missing(): void;
  public async load<K extends keyof T>(key: K): Promise<{ a: string; b: T[K] }> {  // @d method load
  }
  @Input({ name: "x" }) set value(v: string) {                   // @d method value
  }
  on(event: string): () => void {                                // @d method on
  }
  get<T>(key: string): T {                                       // @d method get
  }
  read<T>(                                                       // @d method read
    a: T,
  ): T {
  }
}
const typed: (a: string) => void = (a) => {};                    // @d function typed
const generic = <T,>(a: T): T => a;                              // @d function generic
const returns = (a: string): { b: string; c: number } => ({ b: a, c: 1 });  // @d function returns
export async function over(a: string): Promise<void>;            // @d function over
@Injectable()
export class Service {}                                          // @d class Service
const made: Map<string, number> = (() => new Map())();
const cast = (window as unknown as { a: () => void }).a;
  async (id: string): Promise<boolean> => {
  }
type.of(1); interfaces = 1; type = "type No = 1";
`;

const TSX_CODE = code`
export function Panel({ a }: Props) {                            // @d function Panel
  return (
    <div title="function no() {}">
      Don't import no from "no", it isn't one
      <Icon name={a} /> <span>{\`x $\{a}\`}</span> <Icon name={require("./icon")} />{/* @i ./icon */}
      class of its own, type of thing (in brackets) {a}
      {a.map((x) => <Row key={x} />)}
    </div>
  );
}
const Row = memo(({ a }) => <b>{a}</b>);
const Last = () => <i />;                                        // @d function Last
`;

const JAVA_CODE = code`
package a.b;
import java.util.List;                                           // @i java.util.List
import static a.b.C.d;                                           // @i a.b.C.d
import a.b.*;                                                    // @i a.b.*
import static a.b.C.*;                                           // @i a.b.C.*
import x.Y; import x.Z;                                          // @i x.Y | x.Z
/* import no.No; */ // import no.No;
/** Text.
 * import no.No;
 * class No { }
 */
@SpringBootApplication
public class Main<T extends Comparable<T>> extends Base<T> implements Runnable {  // @d class Main
  private static final char QUOTE = '"', APOSTROPHE = '\'';
  private final String text = "import no.No; class No {";
  private final String block = """
      import no.No;
      class No { void no() { } }
      """;
  static { init(); }
  public Main(int a) throws IOException {                        // @d method Main
    return compute(a);
  }
  Main() { super(); }                                            // @d method Main
  @Override public List<Map<String, T>> all(String a, int... b) {  // @d method all
    new Thread(1) { @Override public void run() { } };           // @d method run
    call(a); other.call(b); new Foo(c); var x = new Foo(d) { };
    int y = call(1); throw new Error("x");
  }
  public static <K, V extends Comparable<V>> Map<K, V> sort(     // @d method sort
      Map<K, V> in) throws IllegalStateException,
      IOException {
    if (in) {
    } else if (x) {
    }
    for (int i = 0; i < 3; i++) {
    }
    synchronized (this) {
    }
    try (var z = open()) {
    } catch (Exception e) {
    }
    switch (x) {
    }
  }
  private CompletableFuture<Map<String, T>>
      sendAsync(@Nullable String a) {                            // @d method sendAsync
  }
  int[] numbers() { return null; }                               // @d method numbers
  <U> List<U> listOf(U a) { return null; }                       // @d method listOf
  protected abstract void missing();                             // @d method missing
  interface Inner { void act(int a); }                           // @d class Inner | method act
  @interface Mark { String value() default ""; }                 // @d class Mark | method value
  enum Kind { ONE, TWO(2); Kind(int... x) { } }                  // @d class Kind | method Kind
  record Point(int x, int y) { }                                 // @d class Point
}
`;

describe("the imports and the definitions of a file", () => {
  it.each([
    ["Python", "a/b.py", PYTHON_CODE],
    ["JavaScript", "a/b.mjs", JS_CODE],
    ["TypeScript", "a/b.ts", TS_CODE],
    ["TypeScript with markup", "a/b.tsx", TSX_CODE],
    ["Java", "a/B.java", JAVA_CODE],
  ])("%s: every form is found on its line, and nothing in a comment, a string or the middle of a line", (_, file, text) => {
    expect(imports(file, text)).toEqual(wanted(text, "i"));
    expect(definitions(file, text)).toEqual(wanted(text, "d"));
  });

  it.each([
    ["b.py", PYTHON_CODE, "# "],
    ["b.ts", JS_CODE + TS_CODE, "// "],
    ["B.java", JAVA_CODE, "// "],
  ])("%s: nothing is found when every line is a comment", (file, text, mark) => {
    const all = text.replace(/^/gm, mark);
    expect(imports(file, all)).toEqual([]);
    expect(definitions(file, all)).toEqual([]);
  });

  it("a byte order mark is no indent", () => {
    // Both have a form that counts only on a line without an indent, or only on one with it.
    const forms: [string, string][] = [
      ["a.rs", "use super::a;"],
      ["a.ts", "a() {\n  b();\n}\nfunction c() {\n}"],
      ["a.rb", "=begin\ndef no\nend\n=end\ndef a\nend"],
      ["a.py", "class A:\n  def b(self):\n    pass\nc = 1"],
    ];
    for (const [file, text] of forms) {
      expect(importsIn(file, `\ufeff${text}`), file).toEqual(importsIn(file, text));
      expect(definitionsIn(file, `\ufeff${text}`), file).toEqual(definitionsIn(file, text));
    }
    expect(imports("a.rs", "\ufeffuse super::a;")).toEqual(["1 super::a"]);
  });

  it("a statement can start right behind the separator that ends what was found before it", () => {
    expect(definitions("A.java", "interface A { void b(); void c(); int d(int e); }")).toEqual(["1 class A", "1 method b", "1 method c", "1 method d"]);
    expect(definitions("a.cs", "interface A { void B(); void C(); }")).toEqual(["1 class A", "1 method B", "1 method C"]);
    expect(definitions("A.java", "class A { void b(\n) { } void c() { if (d) { e(); } } }")).toEqual(["1 class A", "1 method b", "2 method c"]);
  });

  it("carriage returns, tabs and a byte order mark change nothing", () => {
    for (const [file, text] of [["b.ts", TS_CODE] as const, ["b.py", PYTHON_CODE] as const, ["B.java", JAVA_CODE] as const]) {
      const windows = "\ufeff" + text.replaceAll("\n", "\r\n").replaceAll("  ", "\t");
      expect(imports(file, windows)).toEqual(imports(file, text));
      expect(definitions(file, windows)).toEqual(definitions(file, text));
    }
  });

  it("an import carries the name of its resolve rule", () => {
    const r = importsIn("a.py", "import a");
    expect(r).toEqual({ imports: [{ line: 1, spec: "a", rule: "module" }], cut: false });
  });
});

// ------------------------------------------------------------------------------------------------ where a definition ends

describe("the range of a definition", () => {
  /** "name from-to", and the kind where it is no plain function. */
  const ranges = (file: string, text: string): string[] => definitionsIn(file, text).map((d) => `${d.kind === "function" ? "" : `${d.kind} `}${d.name} ${d.line}-${d.end}`);

  it("ends with its block: what stands between two definitions belongs to neither", () => {
    const text = code`
function one() {
  return { a: 1 };
}

// What follows is about two.
const LIMIT = 3;
module.exports = {
  inside(a) {
    return a;
  },
  short() {},
  async other(a,
    b) {
    return b;
  },
};
run(() => {
  one();
});
/** The last one. */
@decorated
export class Two extends one() {
  a = 1;
  get b() { return this.a; }
}
two();
`;
    expect(ranges("a.ts", text)).toEqual(["one 1-3", "method inside 8-10", "method short 11-11", "method other 12-15", "class Two 22-25", "method b 24-24"]);
  });

  it("the block is the last one of its statement: a type in brackets comes before it, and what is behind an arrow too", () => {
    const text = code`
function a(b: { c: string }): { b: string } {
  return b;
}
function b(): Promise<{
  a: string;
}> {
  return a;
}
const c = (a: string): { b: string; c: number } => ({
  b: a,
  c: 1,
});
const d = (): { b: string } =>
  a(
    1,
  );
const e = (a) => a.map((b) => {
  return b;
}).join();
const f = (a) =>
  a.map((b) => {
    return b;
  })
const g = [];
class H<
  T,
> extends G<T> {
  h() {
  }
}
i();
`;
    expect(ranges("a.ts", text)).toEqual(["a 1-3", "b 4-8", "c 9-12", "d 13-16", "e 17-19", "f 20-23", "class H 25-30", "method h 28-29"]);
  });

  it("a line behind a block can still belong to the statement: more of a value, a call on it, or the body", () => {
    // Values in braces before the body, with the comma last, first, and at the margin.
    for (const inits of ["    : b_{x},\n      c_{x}", "    : b_{x}\n    , c_{x}", "    : b_{x},\n      c_(x)", ": b_{x}\n, c_{x}", ": B<int>{x},\nc_{x}"]) {
      expect(ranges("a.cpp", `A::A(int x)\n${inits}\n{\n    run();\n}\nint z;\nvoid A::b() {\n}\n`), inits).toEqual(["A 1-6", "b 8-9"]);
    }
    expect(ranges("a.kt", "fun f(xs: List<Int>) = xs.map { it + 1 }\n    .filter { it > 2 }\n\n    .sum()\n\nfun g() = xs.find { it > 1 }\n    ?: 0\nval z = 1")).toEqual(["f 1-4", "g 6-7"]);
    expect(ranges("a.scala", "def f(xs: List[Int]) = xs.map { _ + 1 }\n  .filter { _ > 2 }\ndef g = 1")).toEqual(["f 1-2", "g 3-3"]);
    expect(ranges("a.ts", "const a = (b) => b ? { c: 1 }\n  : { c: 2 }\ntype D = { a: 1 }\n  | { b: 2 };\nconst z = 1;")).toEqual(["a 1-2", "type D 3-4"]);
    expect(ranges("a.ts", 'function a(): B<\n  { c: 1 },\n  D["e"]\n>;\nfunction a() {\n}')).toEqual(["a 1-4", "a 5-6"]);
    // A line end in a string is none of the statement's.
    expect(ranges("a.ts", ["const a = (b) => `${b}", "  c${b}", "`;", "d();"].join("\n"))).toEqual(["a 1-3"]);
  });

  it("a line behind a body does not: another member, a block on its own, the next element of a list", () => {
    expect(ranges("A.java", "class A {\n  void a() { b(); }\n  {\n    c();\n  }\n  void d() { }\n    int e;\n}")).toEqual(["class A 1-8", "method a 2-2", "method d 6-6"]);
    expect(ranges("a.ts", "const o = {\n  a() {\n  },\n  b: 2,\n  c() {},\n  d: 3,\n};")).toEqual(["method a 2-3", "method c 5-5"]);
    expect(ranges("a.ts", "const o = {\n    a() {\n    }\n  , b: 2\n  , c: 3\n};\nfunction d() {}\n[1].map(e)")).toEqual(["method a 2-3", "d 7-7"]);
    expect(ranges("a.kt", "class A {\n    fun a() { b() }\n    private val c = 1\n}\nfun d() { }\n.e()")).toEqual(["class A 1-4", "method a 2-2", "d 5-5"]);
  });

  it("the brace may be on the next line, or below more lines of the head", () => {
    expect(ranges("a.php", "<?php\nfunction a(): array\n{\n    return [];\n}\n\nclass B extends C\n    implements D\n{\n    function e() {}\n}\n$f = 1;")).toEqual([
      "a 2-5",
      "class B 7-11",
      "method e 10-10",
    ]);
    expect(ranges("A.java", "class A\n    extends B\n    implements C\n{\n  void a()\n      throws D\n  {\n  }\n  int b;\n}\nclass E\nextends F {\n  void e() { }\n}\nint g;")).toEqual([
      "class A 1-10",
      "method a 5-8",
      "class E 11-14",
      "method e 13-13",
    ]);
    expect(
      ranges("a.rs", "impl<T> A for B<T>\nwhere\n    T: C,\n{\n    fn a<U>(u: U) -> [u8; 2]\n    where\n        U: C,\n    {\n        1\n    }\n\n    #[inline]\n    fn b();\n}\n\nfn c() {}"),
    ).toEqual(["method a 5-10", "method b 13-13", "c 16-16"]);
  });

  it("a block with no name of its own is no parent, and ends what is before it", () => {
    const text = code`
class A {
  fun a() {
  }

  companion object {
    fun b() {
    }
    fun c() = 1
  }

  abstract fun d()
}
val e = 1
fun f() = g {
  h()
}
fun i() =
  g {
    h()
  }
    .j()
val k = 1
`;
    expect(ranges("a.kt", text)).toEqual(["class A 1-12", "method a 2-3", "method b 6-7", "method c 8-8", "method d 11-11", "f 14-16", "i 17-21"]);
  });

  it("without a block it ends by its indent; blank lines, comments and decorators behind it are not in it", () => {
    const text = code`
class A:
    """Text
at the start of a line
"""
    x = 1

    def one(self):
        def helper(): pass
        return """
def no(): pass
"""

    # About two.
    @property
    def two(
        self,
b=1,
    ):
        y = [
1,
]

        return y
    # The end.

LIMIT = 3

@decorated(
    1)
def after():
    if a:
        pass

    return 1


if __name__ == "__main__":
    after()
`;
    expect(ranges("a.py", text)).toEqual(["class A 1-23", "method one 7-11", "helper 8-8", "method two 15-23", "after 30-34"]);
    // A joined line is one line.
    expect(ranges("a.py", "def a():\n  b = 1 + \\\n2\n  return b\nc = 1")).toEqual(["a 1-4"]);
  });

  it("where a word ends the body, it is the last line, whatever the brackets say", () => {
    const text = code`
module A
  class B < C
    def a
      { b: 1 }
    rescue D
      <<~E
Text
      E
    ensure
      f
    end

    attr_reader :g
  private

    def h(i) = i
    def j; end
    def k
      l(/ [(] #{m} /
        .n)
      o(
    end

    def p
    end
  end
end
q = 1
`;
    expect(ranges("a.rb", text)).toEqual(["class A 1-27", "class B 2-26", "method a 3-11", "method h 16-16", "method j 17-17", "method k 18-22", "method p 24-25"]);
  });

  it("the last one ends with its code, with and without a line end behind it", () => {
    for (const end of ["", "\n", "\n\n\n", "\r\n\t\r\n", "\n// the end\n"]) expect(ranges("a.ts", `const a = 1;\nfunction b() {\n}${end}`), JSON.stringify(end)).toEqual(["b 2-3"]);
    for (const end of ["", "\n", "\n\n", "\n# the end\n"]) expect(ranges("a.py", `def a():\n    return 1${end}`), JSON.stringify(end)).toEqual(["a 1-2"]);
  });

  it("several on a line: one ends before the next, at its brace or a semicolon", () => {
    expect(ranges("a.kt", "interface A { fun a(); fun b() { }; fun c() } fun d() {}")).toEqual(["class A 1-1", "method a 1-1", "method b 1-1", "method c 1-1", "d 1-1"]);
    // A name below its type: the range still has the line of the name.
    expect(ranges("A.java", "          int\none() { } int two() { }")).toEqual(["method one 2-2", "method two 2-2"]);
    expect(ranges("a.ts", "function a(): void; function b() {\n}\nfunction c() { function d() {} } function e() {}")).toEqual(["a 1-1", "b 1-2", "c 3-3", "d 3-3", "e 3-3"]);
  });

  it("when a bracket has no partner the indent says where it ends, and nothing runs on behind the bracket around it", () => {
    expect(ranges("a.ts", "function a() {\n  if (b) {\n    c();\n\n}\nfunction d() {\n}")).toEqual(["a 1-5", "d 6-7"]);
    expect(ranges("a.ts", "function a() {\n  if (b {\n  }\n}\nc();\nfunction d() {\n}")).toEqual(["a 1-4", "d 6-7"]);
    expect(ranges("a.ts", "f(function () {\n  const a = (b) =>\n    b\n}, function () {\n  c();\n});")).toEqual(["a 2-3"]);
  });
});

// ------------------------------------------------------------------------------------------------ the masking pass

describe("the masking pass", () => {
  /** The masked text, which has the length and the lines of the text. */
  const mask = (rules: MaskRules, text: string): string => {
    const r = maskCode(rules, text);
    if (!r) return "given up";
    expect(r.text.length).toBe(text.length);
    expect(r.text.replace(/[^\n]/g, "")).toBe(text.replace(/[^\n]/g, ""));
    return r.text;
  };
  const string = { kind: "string", open: '"', close: '"', escape: "\\" } as const;
  const apostrophe = { kind: "string", open: "'", close: "'", escape: "\\" } as const;
  const template = { kind: "string", open: "`", close: "`", escape: "\\", lines: true, hole: ["${", "}"] } as const;

  it("a comment becomes blanks, the content of a string `·`, every other blank a plain space; marks and line ends stay", () => {
    const rules: MaskRules = { lineComments: ["//"], blockComments: [{ open: "/*", close: "*/" }], quotes: [string] };
    expect(mask(rules, 'a\t= "b//c"; // d "\n/* e\n" */ f\u00a0"/*" g')).toBe('a = "····";       \n    \n     f "··" g');
    expect(mask(rules, '"\\"" x "\\\\" y ""')).toBe('"··" x "··" y ""');
    expect(mask(rules, '"a\\\r\nb" /* c /* d */ e */')).toBe('"···\n·"              e */');
  });

  it("an unclosed string or comment is undone: its mark is an ordinary character, and what follows is code", () => {
    const rules: MaskRules = { blockComments: [{ open: "/*", close: "*/" }], quotes: [string, apostrophe, template] };
    expect(mask(rules, "it's a \"b\"\n'c'")).toBe("it's a \"·\"\n'·'");
    expect(mask(rules, '"a\n"b" "c')).toBe('"a\n"·" "c');
    expect(maskCode(rules, "a ` b\n'c'")).toEqual({ text: "a ` b\n'·'", strings: [], open: "`" });
    expect(maskCode(rules, "a /* b\n'c'")).toEqual({ text: "a /* b\n'·'", strings: [], open: "/*" });
    expect(maskCode(rules, "'c' /* b */")).toEqual({ text: "'·'        ", strings: [], open: null });
  });

  it("the longer mark is tried first; a string over several lines; a doubled mark as the escape", () => {
    const three = { kind: "string", open: '"""', close: '"""', escape: "\\", lines: true } as const;
    const doubled = { kind: "string", open: '@"', close: '"', escape: '"', lines: true } as const;
    const rules: MaskRules = { quotes: [string, three, doubled] };
    expect(mask(rules, 'a = """b\n"c" """ d')).toBe('a = """·\n····""" d');
    expect(mask(rules, 'a = @"b""c\n\\" d')).toBe('a = @"····\n·" d');
  });

  it("a hole is code again, with strings, brackets and holes of its own; an unclosed one is told", () => {
    const rules: MaskRules = { quotes: [string, template] };
    expect(mask(rules, '`a${ {b: "}"} }c${`d${e}`}` f')).toBe('`·${ {b: "·"} }·${`·${e}`}` f');
    expect(mask(rules, "`\\${a}` b")).toBe("`·····` b");
    expect(maskCode(rules, "`a${b")).toEqual({ text: "`·${b", strings: [], open: "`" });
    // The mark of the 51st hole inside the others is part of its string.
    const nested = (n: number): string => mask(rules, "`${".repeat(n) + "x" + "}`".repeat(n));
    expect(nested(50)).toBe("`${".repeat(50) + "x" + "}`".repeat(50));
    expect(nested(51)).toBe("`${".repeat(50) + "`····`" + "}`".repeat(50));
  });

  it("a regular expression literal starts only where a value can stand, and its mark is text between [ and ]", () => {
    const rules: MaskRules = { lineComments: ["//"], quotes: [string, { kind: "regex", mark: "/", escape: "\\", follows: { characters: "(,=", words: ["return"] } }] };
    expect(mask(rules, 'x = /["/]\\//g; y')).toBe("x = /······/g; y");
    expect(mask(rules, 'a / "b" / c')).toBe('a / "·" / c');
    expect(mask(rules, "return /'/; o.return /'/ 2; myreturn /'/ 2")).toBe("return /·/; o.return /'/ 2; myreturn /'/ 2");
    expect(mask(rules, "f(\n  // a comment\n  /b/)")).toBe("f(\n              \n  /·/)");
    expect(mask(rules, "/a/ b")).toBe("/·/ b");
  });

  it("a raw string ends with a mark built from the opening one", () => {
    const rules: MaskRules = {
      quotes: [string, { kind: "raw", open: /R"(?<id>[^ ()\\\n]{0,16})\(/, close: ')$id"' }, { kind: "raw", open: /r(?<id>#{0,32})"/, close: '"$id' }],
    };
    expect(mask(rules, 'R"x(a)" "b)x" c')).toBe('R"x(······)x" c');
    expect(mask(rules, 'r##"a"# b"## c r"\\" d')).toBe('r##"·····"## c r"·" d');
    // Without its closing mark it is none, and the quotes in it are those of a plain string.
    expect(maskCode(rules, 'R"y(a" b')).toEqual({ text: 'R"···" b', strings: [], open: 'R"y(' });
  });

  it("a heredoc ends before the line that starts with its name, and several on a line follow each other", () => {
    const rules: MaskRules = { quotes: [string, { kind: "heredoc", open: /<<[~-]?['"]?(?<id>[A-Za-z_]\w{0,60})['"]?/ }] };
    expect(mask(rules, 'f(<<~A, <<B)\n  a "\n  A\nb\nB\n"c"')).toBe('f(<<~A, <<B)\n·····\n  A\n·\nB\n"·"');
    expect(mask(rules, "x <<A\nAB\n A\ny")).toBe("x <<A\n··\n A\ny");
    // A shift: no line starts with the name, so nothing is text.
    expect(mask(rules, 'a <<b\nc "d"')).toBe('a <<b\nc "·"');
  });

  it("says which strings run over a line end: a line that starts in one is no line of code", () => {
    const rules: MaskRules = { lineComments: ["//"], quotes: [template, { kind: "heredoc", open: /<<(?<id>[A-Z]+)/ }] };
    const text = "a `b\nc${d}\n` // `\n`e` <<F\ng\nF\n";
    const { strings } = maskCode(rules, text) ?? { strings: [] };
    expect(strings.map(({ from, to }) => text.slice(from, to))).toEqual(["b\nc", "\n", "g\n"]);
  });

  it("a comment mark that is none before another mark, and a hole whose doubled mark is text", () => {
    expect(mask({ lineComments: [{ mark: "#", not: "[" }, "//"] }, "a # b\n#[c] d // #[\n#")).toBe("a    \n#[c] d      \n ");
    const doubled = { kind: "string", open: '$"', close: '"', escape: "\\", hole: ["{", "}"], doubled: true } as const;
    expect(mask({ quotes: [doubled] }, '$"{{" + $"{{{a}}}" + $"{b}{{c}}{"')).toBe('$"··" + $"··{a}··" + $"{b}·····{"');
  });

  it("a short literal is matched as a whole, so the same mark can have other uses", () => {
    const rules: MaskRules = { quotes: [{ kind: "whole", pattern: /'(?:\\.[^'\n]{0,8}|[^'\\\n])'/ }] };
    expect(mask(rules, "a<'x> 'b' '\\n' '\\'' '\"' '\\u00e9' 'y")).toBe("a<'x> '·' '··' '··' '·' '······' 'y");
  });

  it("comments that nest, and comments whose marks count only at the start of a line", () => {
    expect(mask({ blockComments: [{ open: "/*", close: "*/", nested: true }] }, "a/*b/*c*/d*/e/*f")).toBe("a           e/*f");
    const atLineStart: MaskRules = { blockComments: [{ open: "\n=begin", close: "\n=end" }] };
    expect(mask(atLineStart, "=begin\na\n=end\nb =begin\n=begin c\n=end")).toBe("      \n \n    \nb =begin\n        \n    ");
  });

  it("a joined line is one line, and what is not between the code marks is blanks", () => {
    expect(maskCode({ joinsLines: "\\" }, "a \\\nb \\ c\\\r\nd")?.text).toBe("a   b \\ c   d");
    const rules: MaskRules = { lineComments: ["//"], quotes: [string], codeBetween: { open: /<\?(?:code(?!\w)|=)/, close: "?>" } };
    // A comment to the end of the line ends before the mark that ends the code.
    expect(mask(rules, '<a "b">\n<?code c("d"); // e ?> "f" <?= g ?> h')).toBe(`       \n       c("·");${" ".repeat(16)} g ${" ".repeat(4)}`);
  });

  it("marks that never close are ordinary text however many there are, and the file is still read", () => {
    const rules: MaskRules = {
      blockComments: [{ open: "/*", close: "*/", nested: true }],
      quotes: [
        { kind: "raw", open: /R"(?<id>[^ ()\\\n]{0,16})\(/, close: ')$id"' },
        { kind: "heredoc", open: /<<(?<id>[A-Za-z_]\w{0,60})/ },
      ],
    };
    for (const mark of ['R"x( ', "<<A\n", "/* "]) expect(mask(rules, mark.repeat(5000)), mark).toBe(mark.repeat(5000));
  });

  it("a text that needs too many steps is given up, and nothing is read in it", () => {
    const rules: MaskRules = { quotes: [{ kind: "heredoc", open: /<<(?<id>[A-Za-z_]\w{0,60})/ }] };
    const hostile = Array.from({ length: 4000 }, (_, i) => `<<A${i}`).join("\n");
    expect(maskCode(rules, hostile)).toBe(null);
    const { imports, definitions } = withPack({
      mask: rules,
      imports: [{ start: /use +/, reads: /\w+/, rule: "r" }],
      definitions: { patterns: [{ kind: "class", start: /class +(?<name>\w+)/ }] },
      resolve: { r: { separator: ".", endings: [""] } },
    });
    expect(imports(`use a\n${hostile}`)).toEqual(["given up"]);
    expect(definitions(`class A\n${hostile}`)).toEqual([]);
  });

  it("each kind of bracket is paired on its own, so one that is missing costs only itself", () => {
    //                              ( { ) } [ ( ] ) { (
    expect([...bracketPairs("({)}[(]){(")]).toEqual([2, 3, 0, 0, 6, 7, 0, 0, 0, 0]);
  });

  it("no file of dp's own code ends inside a string, a comment or a hole", () => {
    const files: string[] = [];
    const walk = (dir: string): void => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) walk(p);
        else if (/\.tsx?$/.test(e.name)) files.push(p);
      }
    };
    for (const dir of ["src", "ui/src", "scripts"]) walk(path.join(REPO, dir));
    expect(files.length).toBeGreaterThan(200);
    const open = files.filter((f) => maskCode(JAVASCRIPT.mask, fs.readFileSync(f, "utf8"))?.open !== null);
    expect(open.map((f) => path.relative(REPO, f))).toEqual([]);
  });
});

// -------------------------------------------------------------------------------------- what the format can say

const DOUBLE: MaskRules = {
  lineComments: ["//"],
  quotes: [
    { kind: "string", open: '"', close: '"', escape: "\\" },
    { kind: "string", open: "'", close: "'", escape: "\\" },
  ],
};
const rule = (separator: string, more: Partial<ResolveRule> = {}): ResolveRule => ({ separator, endings: [""], ...more });
const reading = (patterns: readonly ImportPattern[], r: ResolveRule, more: Partial<LanguagePack> = {}) => withPack({ mask: DOUBLE, separators: ";{}", imports: patterns, resolve: { r }, ...more });

describe("import patterns", () => {
  it("a tree of names: common starts, other names, everything, over several lines", () => {
    const { imports } = reading([{ start: /(?:pub(?:\([\w: ]{1,60}\))? +)?use +/, reads: /[\w:#*]+/, rule: "r" }], rule("::", { wildcards: ["*"] }));
    expect(imports("use a;\npub(crate) use a::b as c;\nuse a::{b::{c, d as x}, e, f::*};\nuse a::{self, // b\n  b,\n};\nuse {a, b::c};")).toEqual(
      ["1 a", "2 a::b", "3 a::b::c", "3 a::b::d", "3 a::e", "3 a::f::*", "4 a::self", "5 a::b", "7 a", "7 b::c"], //
    );
    expect(imports('let use = 1; use::b(); x use a; used a; // use a\n"use a"')).toEqual([]);
  });

  it("names with a list in brackets behind a dot, other names behind an arrow, and several with commas", () => {
    const { imports } = reading([{ start: /import +/, reads: /[\w.$*]+/, rule: "r" }], rule(".", { wildcards: ["*", "_"] }));
    expect(imports("import a.B\nimport a.b.{C, D => E, _}\nimport a.B, c.d.*\nimport a.b.C as D\n  import e.{\n  F, // G\n  H\n  }")).toEqual(
      ["1 a.B", "2 a.b.C", "2 a.b.D", "2 a.b._", "3 a.B", "3 c.d.*", "4 a.b.C", "6 e.F", "7 e.H"], //
    );
    // What is dropped may hold brackets, with commas in them.
    expect(imports("import a.{given B[C, D], E}")).toEqual(["1 a.given", "1 a.E"]);
  });

  it("a name that must be followed by something, so a statement that only looks the same is none", () => {
    const { imports } = reading(
      [
        { start: /(?:global +)?using +static +/, reads: /[\w.]+(?= *;)/, rule: "r" },
        { start: /(?:global +)?using +(?:\w+ *= *)?/, reads: /[\w.]+(?= *;)/, rule: "r" },
      ],
      rule("."),
    );
    expect(imports("using A.B;\nglobal using C;\nusing static D.E;\nusing X = F.G;\nusing (var x = y.z()) {\nusing var x = y;\nusing var x = y.z();")).toEqual(["1 A.B", "2 C", "3 D.E", "4 F.G"]);
  });

  it("a list of strings in brackets, each with what stands before it", () => {
    const { imports } = reading([{ start: /import +(?:[\w.]+ +)?(?=["(])/, reads: "string", rule: "r" }], rule("/"));
    expect(imports('import "a"\nimport x "a/b"\nimport (\n\t"c" // "no"\n\n\t_ "d/e"; . "f"\n)\nimport ("g")\nvar x = "import"')).toEqual(["1 a", "2 a/b", "4 c", "6 d/e", "6 f", "8 g"]);
  });

  it("two forms with a rule of their own, and a text that is no string", () => {
    const pack: Omit<LanguagePack, "languages"> = {
      mask: DOUBLE,
      imports: [
        { start: /# *include *(?=")/, reads: "string", rule: "quoted" },
        { start: /# *include *</, reads: /[^>\n]{1,200}(?=>)/, rule: "angled" },
      ],
      resolve: { quoted: rule("/", { relative: "first", shortestTail: 1 }), angled: rule("/", { usualFolders: ["include"], usualOnly: true }) },
    };
    const languages = [{ id: "small", name: "Small", extensions: [".small"] }];
    expect(validatePack({ languages, ...pack })).toEqual([]);
    expect(readImports({ languages, ...pack }, '#include "a.h"\n#  include <b/c.h>\n#include MACRO\n#include "a')?.imports).toEqual([
      { line: 1, spec: "a.h", rule: "quoted" },
      { line: 2, spec: "b/c.h", rule: "angled" },
    ]);
  });

  it("calls in the middle of a line, with and without brackets, one behind a name, one behind a constant", () => {
    const { imports } = reading(
      [
        { start: /require(?:_once)?(?: +| *\( *)(?=["'])/, reads: "string", rule: "r", anywhere: true },
        { start: /require(?:_once)?(?: +| *\( *)__DIR__ *\. *(?=["'])/, reads: "string", rule: "r", anywhere: true },
        { start: /autoload(?: +| *\( *):\w+ *, *(?=["'])/, reads: "string", rule: "r", anywhere: true },
      ],
      rule("/"),
    );
    expect(imports("require 'a'\nx = require(\"b\") if y; autoload :C, 'c'\nrequire_once __DIR__ . '/d.php';\nfoo(require 'e')")).toEqual(["1 a", "2 b", "2 c", "3 /d.php", "4 e"]);
    // Built from parts, part of a longer name, a member, or a text.
    expect(imports("require 'a' + b\nrequire 'a' . $b\nrequire 'a%s' % b\nrequire_relative 'a'\nx.require 'a'\n\"require 'a'\"\nrequire ''")).toEqual([]);
  });

  it("a pattern that goes on behind a bracket, and one for a line with or without indent", () => {
    const { imports } = reading(
      [
        { start: /load *(?=\()/, afterBracket: /\) *from +(?=")/, reads: "string", rule: "r" },
        { start: /use +/, reads: /[\w:]+/, rule: "r", indented: false },
        { start: /need +/, reads: /\w+/, rule: "r", indented: true },
      ],
      rule("::"),
    );
    expect(imports('load (a, b(")"),\n c) from "x"\nload (a) "y"\nload (a from "z"')).toEqual(["2 x"]);
    expect(imports("use a\n  use b\nmod { use c }\nneed d\n  need e\n  x; need f")).toEqual(["1 a", "5 e"]);
  });

  it("the deepest lists are not read, a list must start with a name, and a bracket with no partner ends the attempt", () => {
    const { imports } = reading([{ start: /use +/, reads: /[\w:]+/, rule: "r" }], rule("::"));
    expect(imports("use a::{b::{c::{d::{e, f::{g}}, h}}};\nuse i")).toEqual(["1 a::b::c::d::e", "1 a::b::c::h", "2 i"]);
    expect(imports("use =, a\nuse , b\nuse c, =, d")).toEqual(["3 c", "3 d"]);
    expect(imports("use {a, b;\nuse c")).toEqual(["2 c"]);
    expect(imports("use a::{b, c;\nuse d")).toEqual(["2 d"]);
  });
});

describe("definition patterns", () => {
  const reading = (definitions: DefinitionRules, separators = ";{}") => withPack({ mask: DOUBLE, separators, definitions });

  it("modifiers: words, a word with a bracket, a mark with a bracket, a bracket alone; the same word as a name", () => {
    const { definitions } = reading({
      modifier: /(?:pub|async|inline)(?!\w)|#(?=\[)|@\w+|(?=\[)/,
      patterns: [
        { kind: "function", start: /fn +(?<name>\w+)/ },
        { kind: "method", start: /(?<name>\w+) *(?=\()/, afterBracket: /\) *\{/ },
      ],
    });
    expect(definitions('pub(crate) async fn a\n#[test(")")] fn b\n[Http("x")] [Y] inline fn c\n@D(1) @E fn d\npub (x) {\nasync(x) {\n@F\nfn e')).toEqual([
      "1 function a",
      "2 function b",
      "3 function c",
      "4 function d",
      "5 method pub",
      "6 method async",
      "8 function e",
    ]);
    // At most eight are skipped.
    expect(definitions("pub ".repeat(8) + "fn a")).toEqual(["1 function a"]);
    expect(definitions("pub ".repeat(9) + "fn a")).toEqual([]);
  });

  it("a name behind the bracket, a name below its type, and words that are never names", () => {
    const { definitions } = reading({
      notNames: ["if", "while"],
      patterns: [
        { kind: "method", start: /func *(?=\()/, afterBracket: /\) *(?<name>\w+) *[([]/ },
        { kind: "function", start: /\w+[ \n*]{1,20}(?<name>\w+) *(?=\()/, afterBracket: /\)[ \n]{0,40}\{/, indented: false },
        { kind: "function", start: /(?<name>\w+) *(?=\()/, afterBracket: /\)[ \n]{0,40}\{/, indented: false },
      ],
    });
    expect(definitions("func (r *T) Name(a int) {\nint\nmain(void)\n{\n  if (x) {\n  each(x, y) {\n}\nwhile (x) {\nstatic_name(a)\n{\nint f(void);")).toEqual([
      "1 method Name",
      "3 function main",
      "9 function static_name",
    ]);
  });

  it("a scope is not given, and a function directly inside it is a method", () => {
    const { definitions } = reading({
      patterns: [
        { kind: "function", start: /fn +(?<name>\w+)/ },
        { kind: "scope", start: /impl(?!\w)/ },
      ],
    });
    expect(definitions("impl A {\n  fn a() {\n    fn b() {}\n  }\n  fn c() {}\n}\nfn d() {}\nfn impl() {}")).toEqual(["2 method a", "3 function b", "5 method c", "7 function d", "8 function impl"]);
  });

  it("an attribute is no comment, and stands before a definition", () => {
    const text = "<?php\nclass A {\n  #[Test] public function a() {}\n  #[B(\n    1)] #[C] public function __construct(#[D] private E $e) {}\n  # public function no() {}\n}";
    expect(definitions("a.php", text)).toEqual(["2 class A", "3 method a", "5 method __construct"]);
  });

  it("a method on one line is told from text in markup by what is in its braces", () => {
    const yes = ["noop() {}", "get id() { return this.x; }", "a(b) { b.c(); }", "a<T>(b: T): T { this.b = b; }", "a() { b(); }", "async a() { x = 1 },"];
    for (const line of yes) expect(definitions("a.ts", `const x = {\n  ${line}\n};`), line).toEqual([expect.stringMatching(/^2 method (?:noop|id|a)$/)]);
    for (const line of ["Total (USD) {total}", 'Total (USD) {"text"}', "if (a) { b(); }", "a(b) { b.c();", "a(b, {c})"])
      expect(definitions("a.tsx", `const x = <p>\n  ${line}\n</p>;`), line).toEqual(line.endsWith("c();") ? ["2 method a"] : []);
  });

  it("when what was found ends at the start of a line, that line still has its first anchor", () => {
    const { definitions } = reading({ patterns: [{ kind: "function", start: /def +(?<name>\w+)[ \n]{0,20}/ }] });
    expect(definitions("def a\ndef b\n\n  def c\ndef d")).toEqual(["1 function a", "2 function b", "4 function c", "5 function d"]);
  });
});

// ------------------------------------------------------------------------------------------- limits, hints, file types

describe("limits", () => {
  it(`a line of more than ${LINE_MAX} characters is not read, and the lines around it are`, () => {
    const line = (n: number) => `import "a"; ${"x".repeat(n - 12)}`;
    expect(imports("a.js", `${line(LINE_MAX)}\n${line(LINE_MAX + 1)}\nimport "b"; require("c")`)).toEqual(["1 a", "3 b", "3 c"]);
    expect(imports("a.js", `require("a"); ${"x".repeat(LINE_MAX)}\nrequire("b")`)).toEqual(["2 b"]);
    // A statement that ends on such a line is read, and nothing behind it.
    expect(imports("a.js", `import {\na } from "a"; import "no"; ${"x".repeat(LINE_MAX)}\nimport "b"`)).toEqual(["2 a", "3 b"]);
    expect(definitions("a.js", `function a() {} ${"x".repeat(LINE_MAX)}\nfunction b() {}`)).toEqual(["2 function b"]);
  });

  it('a file with code on such a line may have more imports, and "cut" says so; one with a long comment has not', () => {
    const cut = (file: string, text: string): unknown => {
      const read = importsIn(file, text);
      return "imports" in read && read.cut;
    };
    const long = "x".repeat(LINE_MAX);
    expect(cut("a.js", `import "a";\n${long}`)).toBe(false);
    expect(cut("a.js", `import "a";\n${long};`)).toBe(true);
    expect(cut("a.js", `import "a"; ${long}\nimport "b"`)).toBe(true);
    expect(cut("a.js", `import "a";\n//# ${long}`)).toBe(false);
    expect(cut("a.py", `import a\n${" ".repeat(LINE_MAX)}# ${long}\n`)).toBe(false);
    expect(cut("a.js", `/* ${long}\n${long}; */\nimport "a";`)).toBe(false);
    expect(cut("a.js", `/* ${long}\n${long}; */ import "a";`)).toBe(true);
  });

  it("a line that only joining made too long is read where it starts, and hides nothing", () => {
    const names = Array.from({ length: 400 }, (_, i) => `n${i}`);
    const joined = importsIn("a.py", `from a import ${names.join(", \\\n  ")}\nimport z`);
    if (!("imports" in joined)) throw new Error("not read");
    expect(joined.imports.map((x) => x.spec)).toEqual(["a", ...names.map((n) => `a.${n}`), "z"]);
    expect([joined.cut, joined.imports.at(-1)?.line]).toEqual([false, 401]);
    expect(importsIn("a.c", `#include "b.h"\n#define X ${"a(); \\\n".repeat(LINE_MAX)}\n#include "c.h"`)).toMatchObject({ imports: [{ spec: "b.h" }, { spec: "c.h" }], cut: false });
    // One of the joined lines is too long itself.
    expect(importsIn("a.py", `x = 1 + \\\n${"1 + ".repeat(LINE_MAX)}1\nimport z`)).toMatchObject({ imports: [{ spec: "z" }], cut: true });
  });

  it(`at most ${IMPORTS_MAX} imports of a file are given, in the order of the text, and "cut" says so`, () => {
    const many = (n: number) => importsIn("a.js", Array.from({ length: n }, (_, i) => (i % 2 ? `import "./m${i}";` : `require("./m${i}");`)).join("\n"));
    const all = many(IMPORTS_MAX);
    expect(all).toMatchObject({ cut: false });
    const cut = many(IMPORTS_MAX + 1);
    if (!("imports" in cut) || !("imports" in all)) throw new Error("not read");
    expect([all.imports.length, cut.imports.length, cut.cut]).toEqual([IMPORTS_MAX, IMPORTS_MAX, true]);
    expect(cut.imports).toEqual(all.imports);
    expect(cut.imports.map((x) => x.line)).toEqual(Array.from({ length: IMPORTS_MAX }, (_, i) => i + 1));
  });

  it(`a text of more than ${IMPORT_CHARS_MAX} characters is no import`, () => {
    const spec = (n: number) => "./" + "a".repeat(n - 2);
    expect(imports("a.js", `import "${spec(IMPORT_CHARS_MAX)}";\nimport "${spec(IMPORT_CHARS_MAX + 1)}";`)).toEqual([`1 ${spec(IMPORT_CHARS_MAX)}`]);
    expect(imports("a.py", `import ${"a".repeat(IMPORT_CHARS_MAX)}\nimport ${"a".repeat(IMPORT_CHARS_MAX + 1)}`)).toEqual([`1 ${"a".repeat(IMPORT_CHARS_MAX)}`]);
  });

  it("a list whose names would all be too long is jumped, with no word about it, and the reading goes on behind it", () => {
    const long = "n".repeat(IMPORT_CHARS_MAX - 2);
    expect(importsIn("a.rs", `use a::{${long}::{b, c::{d}}, e::{f}};\nuse g::h;`)).toEqual({ imports: ["a::e::f", "g::h"].map((spec, i) => ({ line: i + 1, spec, rule: "path" })), cut: false });
    // The start is not too long itself: each name is judged.
    const start = "n".repeat(IMPORT_CHARS_MAX - 6);
    expect(imports("a.rs", `use ${start}::{b, ccccc, dddd, e};`)).toEqual(["b", "dddd", "e"].map((x) => `1 ${start}::${x}`));
  });

  it("a file with no patterns says so in words", () => {
    expect(importsIn("notes.md", "import a")).toEqual({ notRead: "dp has no import patterns for Markdown" });
    expect(importsIn("a.xyz", "import a")).toEqual({ notRead: "dp has no import patterns for this kind of file" });
    expect(definitionsIn("notes.md", "class A {}")).toEqual([]);
    expect([importsIn("a.py", ""), definitionsIn("a.py", "")]).toEqual([{ imports: [], cut: false }, []]);
  });
});

describe("hints", () => {
  it("say why a file looks like an entry point", () => {
    expect(entryPointIn("a.py", 'x = 1\nif __name__ == "__main__":\n    main()')).toBe("runs as a script");
    expect(entryPointIn("a.py", "app = Flask(__name__)\nuvicorn.run(app)")).toBe("starts a web server");
    expect(entryPointIn("a.ts", "const server = app.listen(3000);")).toBe("starts a web server");
    expect(entryPointIn("a.js", "http.createServer(handler).listen(80)")).toBe("starts a web server");
    expect(entryPointIn("A.java", "class A {\n  public static void main(String[] a) {\n  }\n}")).toBe("has a main method");
    expect(entryPointIn("A.java", "@SpringBootApplication\npublic class A {\n  public static void main(String[] a) {\n  }\n}")).toBe("is a Spring Boot application class");
    for (const [file, text] of [
      ["a.py", '# if __name__ == "__main__":'],
      ["a.ts", '"app.listen(1)"; listen(2)'],
      ["A.java", "void main() {}"],
      ["a.md", "app.listen(1)"],
    ] as const) {
      expect(entryPointIn(file, text)).toBe(null);
    }
  });

  it("tell a test file by its folder or its name", () => {
    for (const yes of ["tests/a.py", "x/test/a.py", "a/test_b.py", "a/b_test.py", "a/b.test.ts", "b.spec.tsx", "a/__tests__/b.js", "spec/b.js", "m/src/test/java/A.java", "a/ATest.java", "AIT.java"])
      expect(isTestFile(yes), yes).toBe(true);
    for (const no of ["a/b.py", "a/tested.py", "a/latest/b.py", "a/b.ts", "a/test.md", "a/contest.ts", "src/main/A.java", "a/Testing.java", "test"]) expect(isTestFile(no), no).toBe(false);
  });
});

describe("file types", () => {
  it("tell the language by the extension, letter case ignored", () => {
    expect(["a/b.py", "A.PY", "a.tsx", "a.mjs", "A.java", "a.kts", "a.h", "a.hpp", "a.cs", "a.yml", "a.scss"].map(languageOf)).toEqual(
      ["python", "python", "typescript", "javascript", "java", "kotlin", "c", "cpp", "csharp", "yaml", "css"], //
    );
    expect(["a", ".py", "a.xyz", "Makefile", "a.py/b"].map(languageOf)).toEqual([null, null, null, null, null]);
    expect(["python", "typescript", "csharp", "cpp", "sql", "other"].map(languageName)).toEqual(["Python", "TypeScript", "C#", "C++", "SQL", "other"]);
  });

  it("know which files are code, and which ones a code diagram shows", () => {
    expect(["a.py", "a.rb", "a.cc", "a.sql", "a.json", "a.sh", "a"].map(isCodeFile)).toEqual([true, true, true, false, false, false, false]);
    expect([packOf("a.ts"), packOf("a.py"), packOf("A.java"), packOf("a.md")]).toEqual([JAVASCRIPT, PYTHON, JAVA, null]);
    for (const ext of [".py", ".js", ".jsx", ".ts", ".tsx", ".mjs", ".java", ".kt", ".go", ".rs", ".cs", ".php", ".sql", ".yaml", ".yml", ".json", ".md"]) expect(SHOWN_EXT.has(ext), ext).toBe(true);
    for (const ext of [".html", ".css", ".sh", ".txt", ".toml", ""]) expect(SHOWN_EXT.has(ext), ext).toBe(false);
  });
});

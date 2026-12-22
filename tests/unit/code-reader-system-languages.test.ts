/** The language packs of Go, Rust, C and C++, and Ruby (Wave 5b, COD-06): every import and definition form is found on its line with its rule and kind, none in a comment, a string or the middle of a line, and an import leads to the right file, to several, or nowhere. */
import { describe, expect, it } from "vitest";
import { definitionsIn, importsIn, isTestFile } from "../../src/core/codeReader.js";
import { Resolver } from "../../src/core/codeResolve.js";
import { packOf } from "../../src/core/fileTypes.js";

/** A fixture: its lines, joined, so that each can be written with any quote mark. */
const lines = (...all: string[]): string => `${all.join("\n")}\n`;

function imports(file: string, text: string): [number, string, string][] {
  const r = importsIn(file, text);
  return "notRead" in r ? [] : r.imports.map((x) => [x.line, x.spec, x.rule]);
}
const definitions = (file: string, text: string): [number, string, string][] => definitionsIn(file, text).map((d) => [d.line, d.kind, d.name]);

const GO = lines(
  "package a", // 1
  'import "a/b"',
  'import x "c/d"',
  'import . "e/f"',
  'import _ "g/h"',
  "import (", // 6
  '\t"fmt"',
  "\t// a comment",
  '\talias "i/j" // and another',
  '\t_ "k/l"',
  ")",
  '// import "no"',
  '/* func no() {} import "no" */',
  'var s = "import \\"no\\""',
  "var raw = `",
  'import "no"', // 16
  "func no() {}",
  "`",
  "var c = '\"'",
  "func a() {}",
  "func b[T any](v T) {}",
  "func (r *T) c() {}",
  "func (r T[K]) d() (int, error) { return 0, nil }",
  "type A struct {", // 24
  "\tf func(int) string",
  "}",
  "type B interface{ C() }",
  "type D[T any] struct {",
  "}",
  "type E int",
  "type F = map[string][]int",
  "type G[T any] []T",
  "type H func(x int) error", // 33
  "var f = func(x int) {}",
  "x := 1; func() {}()",
);

const RUST = lines(
  "use a::b;", // 1
  "use a::{b, c::{d, e as f}};",
  "use {g::h, i};",
  "pub use j::*;",
  "pub(crate) use k::{self, l};",
  "use ::m::n;",
  "extern crate o;",
  "use super::p;",
  "mod q;",
  "pub mod r;",
  "pub(crate) mod s;", // 11
  "mod tests {",
  "    use super::*;",
  "    use super::{x, y};",
  "    use std::io;",
  "}",
  "// use no::no;",
  "/* outer /* use no::no; */ fn no() {} */",
  'const S: &str = "', // 19
  "use no::no;",
  "fn no() {}",
  '";',
  'const R: &str = r#"a " fn no() {} "#;',
  "const C: char = '\"';",
  "fn a<'a>(x: &'a str) {}",
  "pub fn b<T>() {}", // 26
  "pub(crate) async unsafe fn c() {}",
  'pub const unsafe extern "C" fn d() {}',
  "#[inline] pub fn e() {}",
  "#[derive(Debug)]",
  "pub struct F(u8);",
  "struct G<T> where T: Copy {",
  "    f: T,",
  "}",
  "enum H {", // 35
  "}",
  "pub trait I: J {",
  "    fn f(&self);",
  "}",
  "union K {",
  "}",
  "type L<T> = Vec<T>;",
  "macro_rules! m {",
  "    () => {};",
  "}",
  "let x = 1; // fn no() {}", // 46
);

const CPP = lines(
  '#include "a/b.h"', // 1
  "#include <c/d.h>",
  "#  include <e>",
  '#import "f.h"',
  '// #include "no.h"',
  '/* #include "no.h" */',
  'const char *s = "#include <no>";',
  'const char *r = R"x(',
  '#include "no.h"', // 9
  "int no(void) {",
  ')x";',
  "int big = 1'000'000; char q = '\"';",
  "#define LONG(x) \\",
  "  x",
  "static int *a(int x) {",
  "  if (x) {", // 16
  "  } else if (x) {",
  "  }",
  "  for (;;) {",
  "  }",
  "  while (x) {",
  "  }",
  "  switch (x) {",
  "  case FOO(x): {",
  "  }", // 25
  "  }",
  "  list_for_each(p, q) {",
  "  }",
  "  return sizeof(x);",
  "}",
  "int b(void)", // 31
  "{",
  "}",
  "static int",
  "c(int x, // why",
  "  int y)",
  "{",
  "}",
  "int declared(void);", // 39
  "TEST(x, y) {",
  "}",
  "std::vector<int> A::d(const std::string& s) const noexcept {",
  "}",
  "A::A(int x) : y_(x), z_(0) {",
  "}",
  "A::~A() {",
  "}",
  "auto A::e() -> int {", // 48
  "}",
  "class Bb {",
  " public:",
  "  Bb(int x)",
  "      : x_(x) {}",
  "  ~Bb() override = default;",
  "  virtual ~Bb() {}",
  "  int f() const override { return 0; }",
  "  void g() LOCKS_EXCLUDED(mu_) {", // 57
  "  }",
  "};",
  "class API C : public B {",
  "};",
  "struct D::E {",
  "};",
  "typedef struct F {",
  "} F_t;",
  "enum class G : int {", // 66
  "};",
  "union H {",
  "};",
  "typedef int I;",
  "struct J j = {0};",
  "class K;",
  "namespace n {",
  "template <typename T> struct L {", // 74
  "};",
  "}",
  "Foo::Bar::Bar(int x)",
  "    : a_(x),",
  "      b_(x) {",
  "}",
);

const RUBY = lines(
  'require "a/b"', // 1
  'require("c")',
  "load 'd.rb'",
  'autoload :E, "e/f"',
  'require_relative "g"',
  "require_relative('h')",
  '# require "no"',
  "=begin",
  'require "no"',
  "def no",
  "=end",
  'x = "', // 12
  'require "no"',
  "def no",
  '"',
  "y = <<~SQL",
  "  def no",
  "SQL",
  "z = <<-'end_of'",
  '  require "no"',
  "end_of",
  "w = %w[", // 22
  "  def [ ] no",
  "]",
  're = %r{a{2}"}',
  'if x =~ /"/',
  "end",
  'v = ?"',
  'require "#{x}/no"',
  'require File.join("no")',
  "def a", // 31
  "end",
  "def b?; end",
  "def c!(x)",
  "end",
  "def d=(v)",
  "end",
  "def self.e",
  "end",
  "private def f = 1",
  "private_class_method def self.g", // 41
  "end",
  "class A < B",
  "  def h",
  "  end",
  "  class << self",
  "  end",
  "  def +(o)",
  "  end",
  "end",
  "class C::D", // 51
  "end",
  "module E; def i; end; end",
);

describe("Go", () => {
  it("imports: single, aliased and grouped", () => {
    const specs: [number, string][] = [
      [2, "a/b"],
      [3, "c/d"],
      [4, "e/f"],
      [5, "g/h"],
      [7, "fmt"],
      [9, "i/j"],
      [10, "k/l"],
    ];
    expect(imports("a.go", GO)).toEqual(specs.map(([line, spec]) => [line, spec, "package"]));
  });

  it("definitions: functions, methods, classes and types", () => {
    expect(definitions("a.go", GO)).toEqual([
      [20, "function", "a"],
      [21, "function", "b"],
      [22, "method", "c"],
      [23, "method", "d"],
      [24, "class", "A"],
      [27, "class", "B"],
      [28, "class", "D"],
      [30, "type", "E"],
      [31, "type", "F"],
      [32, "type", "G"],
      [33, "type", "H"],
    ]);
    expect(isTestFile("a/b_test.go")).toBe(true);
  });
});

describe("Rust", () => {
  it("imports: paths, lists and modules; an indented use of the parent is left out", () => {
    const paths = (line: number, ...specs: string[]): [number, string, string][] => specs.map((spec) => [line, spec, "path"]);
    expect(imports("a.rs", RUST)).toEqual([
      ...paths(1, "a::b"),
      ...paths(2, "a::b", "a::c::d", "a::c::e"),
      ...paths(3, "g::h", "i"),
      ...paths(4, "j::*"),
      ...paths(5, "k::self", "k::l"),
      ...paths(6, "m::n"),
      ...paths(7, "o"),
      ...paths(8, "super::p"),
      [9, "q", "module"],
      [10, "r", "module"],
      [11, "s", "module"],
      ...paths(15, "std::io"),
    ]);
  });

  it("definitions", () => {
    expect(definitions("a.rs", RUST)).toEqual([
      [25, "function", "a"],
      [26, "function", "b"],
      [27, "function", "c"],
      [28, "function", "d"],
      [29, "function", "e"],
      [31, "class", "F"],
      [32, "class", "G"],
      [35, "class", "H"],
      [37, "class", "I"],
      [38, "method", "f"],
      [40, "class", "K"],
      [42, "type", "L"],
      [43, "function", "m"],
    ]);
  });
});

describe("C and C++", () => {
  it("imports: quoted and angle", () => {
    expect(imports("a.cc", CPP)).toEqual([
      [1, "a/b.h", "quoted"],
      [2, "c/d.h", "angle"],
      [3, "e", "angle"],
      [4, "f.h", "quoted"],
    ]);
  });

  it("definitions: functions and types with a body, and no statement, call or declaration", () => {
    expect(definitions("a.cc", CPP)).toEqual([
      [15, "function", "a"],
      [31, "function", "b"],
      [35, "function", "c"],
      [42, "function", "d"],
      [44, "function", "A"],
      [46, "function", "~A"],
      [48, "function", "e"],
      [50, "class", "Bb"],
      [52, "method", "Bb"],
      [55, "method", "~Bb"],
      [56, "method", "f"],
      [57, "method", "g"],
      [60, "class", "C"],
      [62, "class", "E"],
      [64, "class", "F"],
      [66, "class", "G"],
      [68, "class", "H"],
      [74, "class", "L"],
      [77, "function", "Bar"],
    ]);
  });
});

describe("Ruby", () => {
  it("imports: library and beside", () => {
    expect(imports("a.rb", RUBY)).toEqual([
      [1, "a/b", "library"],
      [2, "c", "library"],
      [3, "d.rb", "library"],
      [4, "e/f", "library"],
      [5, "g", "beside"],
      [6, "h", "beside"],
    ]);
  });

  it("definitions", () => {
    expect(definitions("a.rb", RUBY)).toEqual([
      [31, "function", "a"],
      [33, "function", "b?"],
      [34, "function", "c!"],
      [36, "function", "d="],
      [38, "function", "e"],
      [40, "function", "f"],
      [41, "function", "g"],
      [43, "class", "A"],
      [44, "method", "h"],
      [51, "class", "D"],
      [53, "class", "E"],
      [53, "method", "i"],
    ]);
  });
});

/** Where one import of `from` leads by the pack of its language: a file, the files that match, or null. */
function lead(files: Record<string, string>, from: string, spec: string, rule: string): string | string[] | null {
  const resolver = new Resolver(Object.keys(files), { texts: (asked) => asked.map((f) => [f, files[f] ?? null] as const), names: () => ({ own: [], methods: [] }) });
  const pack = packOf(from);
  const target = pack ? resolver.from(from, pack)(spec, rule) : null;
  if (!target) return null;
  if (target.kind === "several") return target.lists.flat().sort();
  if (target.kind === "unknown") return "unknown";
  return target.kind === "one" ? target.file : `${target.folder}/`;
}
const empty = (...files: string[]): Record<string, string> => Object.fromEntries(files.map((f) => [f, ""]));

describe("where an import leads", () => {
  it("a header name that two folders hold is told as both, and the one beside the file wins", () => {
    const files = empty("x/util.h", "y/util.h", "x/a.c", "m/a.c", "x/lib/io.h", "y/lib/io.h");
    expect(lead(files, "m/a.c", "util.h", "quoted")).toEqual(["x/util.h", "y/util.h"]);
    expect(lead(files, "x/a.c", "util.h", "quoted")).toBe("x/util.h");
    expect(lead(files, "m/a.c", "lib/io.h", "angle")).toEqual(["x/lib/io.h", "y/lib/io.h"]);
    // One name in angle brackets is looked for in the usual folders only, never at the end of every path.
    expect(lead(files, "m/a.c", "util.h", "angle")).toBeNull();
    expect(lead({ ...files, ...empty("include/util.h") }, "m/a.c", "util.h", "angle")).toBe("include/util.h");
  });

  it("Go: only a path of a module of the project is followed", () => {
    const files = { "go.mod": "module host/me/app\n", ...empty("a.go", "log/log.go", "errors/e.go") };
    expect(lead(files, "a.go", "host/me/app/log", "package")).toBe("log/");
    expect(lead(files, "a.go", "host/me/log", "package")).toBeNull();
    expect(lead(files, "a.go", "errors", "package")).toBeNull();
  });

  it("Rust: a test file's module is beside it, another crate is found by its name, and a type of the file is no import", () => {
    const files = {
      "a/Cargo.toml": '[package]\nname = "my-a"\n',
      "b/Cargo.toml": '[package]\nname = "b"\n',
      ...empty("a/src/lib.rs", "a/src/x.rs", "a/tests/t.rs", "a/tests/util.rs", "b/src/lib.rs", "b/src/x.rs"),
    };
    expect(lead(files, "a/tests/t.rs", "util", "module")).toBe("a/tests/util.rs");
    expect(lead(files, "b/src/lib.rs", "my_a::x::Thing", "path")).toBe("a/src/x.rs");
    expect(lead(files, "b/src/lib.rs", "crate::x::Thing", "path")).toBe("b/src/x.rs");
    expect(lead(files, "a/src/x.rs", "super::Thing", "path")).toBe("a/src/lib.rs");
    expect(lead(files, "a/src/x.rs", "self::Kind::*", "path")).toBeNull();
    expect(lead(files, "b/src/lib.rs", "std::io", "path")).toBeNull();
  });

  it("Ruby: a library of one name is not led to a file of that name deeper in the project", () => {
    const files = empty("a.rb", "x/json.rb", "lib/me/b.rb", "me/c.rb");
    expect(lead(files, "a.rb", "json", "library")).toBeNull();
    expect(lead(files, "a.rb", "me/b", "library")).toBe("lib/me/b.rb");
    expect(lead(files, "lib/me/b.rb", "../../me/c", "beside")).toBe("me/c.rb");
  });
});

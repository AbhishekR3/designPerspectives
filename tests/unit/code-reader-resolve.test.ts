/** Where an import leads (Wave 5b, COD-06): the places a text is tried in and their order, what each entry of a resolve rule does, a small project in every language that has one, several matches and folders, what the reader lists, reads and never names, the three answers of `between`, and the limits on hostile project files, import lists and paths. */
import { describe, expect, it } from "vitest";
import type { CodeSource } from "../../src/core/codeFiles.js";
import type { LanguagePack, ResolveRule } from "../../src/core/codePatterns.js";
import { canBeNamed, FOLDER_FILES_MAX, PREFIXES_MAX, PROJECT_FILES_MAX, Resolver, TAIL_FOLDERS_MAX } from "../../src/core/codeResolve.js";
import { IMPORTS_MAX, LINE_MAX } from "../../src/core/codeReader.js";
import { packOf } from "../../src/core/fileTypes.js";
import { ImportReader, readsImports, type ImportScan } from "../../src/core/importReader.js";
import { AMBIGUOUS_CANDIDATES_MAX } from "../../src/shared/types.js";
import { scaleFactor } from "./largeModel.js";

type Texts = Record<string, string>;

/** Files in memory, with a count of what is asked of them. */
function memory(texts: Texts, more: Partial<CodeSource> = {}): CodeSource & { listed: number; reads: string[] } {
  const source = {
    hasRoot: true,
    label: "memory",
    listed: 0,
    reads: [] as string[],
    kind: (rel: string) => (Object.hasOwn(texts, rel) ? ("file" as const) : null),
    list: () => [],
    files: () => {
      source.listed++;
      return Object.keys(texts);
    },
    read: (rel: string) => {
      source.reads.push(rel);
      return texts[rel] ?? null;
    },
    ...more,
  };
  return source;
}
const code = (texts: Texts): string[] => Object.keys(texts).filter((f) => packOf(f));
const scan = (texts: Texts, importers = code(texts)): ImportScan => new ImportReader(memory(texts)).scan(importers);
/** The lines of a scan in words: `from:line to`, and the folder that an import names. */
const words = ({ edges }: ImportScan): string[] => edges.map((e) => `${e.from}:${e.line} ${e.to}${e.folder === undefined ? "" : ` (${e.folder || "."}/)`}`);
const links = (texts: Texts, importers?: string[]): string[] => words(scan(texts, importers));
const empty = (files: readonly string[]): Texts => Object.fromEntries(files.map((f) => [f, ""]));
const isList = (files: Texts | readonly string[]): files is readonly string[] => Array.isArray(files);

/** Where a text leads by a rule made for the test: a file, a folder with its files, the files that match, or null. The files are .go: only those of a language dp has count in a folder. */
function lead(rule: Omit<ResolveRule, "separator"> & { separator?: string }, files: Texts | readonly string[], from: string, spec: string, names: Record<string, string[]> = {}): unknown {
  const texts = isList(files) ? empty(files) : files;
  const pack: LanguagePack = { languages: [{ id: "x", name: "X", extensions: [".go"] }], resolve: { r: { separator: ".", ...rule } } };
  const resolver = new Resolver(Object.keys(texts), { texts: (asked) => asked.map((f) => [f, texts[f] ?? null] as const), names: (f) => ({ own: names[f] ?? [], methods: [] }) });
  const target = resolver.from(from, pack)(spec, "r");
  if (!target) return null;
  switch (target.kind) {
    case "one":
      return target.file;
    case "folder":
      return { folder: target.folder, files: target.files };
    case "several":
      return { several: target.lists.flat().filter((f) => f !== from), matches: target.matches };
    case "unknown":
      return "unknown";
    default: {
      const never: never = target;
      return never;
    }
  }
}

describe("the order of the places: JavaScript and TypeScript", () => {
  const from = (text: string, files: readonly string[], file = "src/a.ts"): string[] => links({ [file]: text, ...empty(files) }, [file]).map((l) => l.split(" ").slice(1).join(" "));

  it("a path starts at the importing file: as it is, then with an ending, then a folder's own file", () => {
    expect(from('import "./b";', ["src/b.ts", "src/b.js", "src/b/index.ts"])).toEqual(["src/b.ts"]);
    expect(from('import "./b";', ["src/b.js", "src/b/index.ts"])).toEqual(["src/b.js"]);
    expect(from('import "./b";', ["src/b/index.ts"])).toEqual(["src/b/index.ts"]);
    expect(from('import data from "./data.json";', ["src/data.json", "src/data.json.ts"])).toEqual(["src/data.json"]);
    expect(from('import "../lib/b";', ["lib/b.ts", "src/lib/b.ts"])).toEqual(["lib/b.ts"]);
  });

  it("a file is imported by the name it is compiled to", () => {
    expect(from('import "./b.js";', ["src/b.ts"])).toEqual(["src/b.ts"]);
    expect(from('import "./b.js";', ["src/b.tsx"])).toEqual(["src/b.tsx"]);
    expect(from('import "./b.mjs";', ["src/b.mts"])).toEqual(["src/b.mts"]);
    expect(from('import "./b.js";', ["src/b.ts", "src/b.js"])).toEqual(["src/b.js"]);
  });

  it("a path that ends in a slash, or goes only up, names a folder", () => {
    expect(from('require("../");', ["index.js", "src/index.js"])).toEqual(["index.js"]);
    expect(from('require("..");', ["index.js", "src/index.js"])).toEqual(["index.js"]);
    expect(from('require(".");', ["index.js", "src/index.js"])).toEqual(["src/index.js"]);
    expect(from('require("./b/");', ["src/b.js", "src/b/index.js"])).toEqual(["src/b/index.js"]);
    expect(from('require("./b/");', ["src/b.js"])).toEqual([]);
  });

  it("any other text is a library, whatever the files are called", () => {
    expect(from('import "b"; import "src/b"; import "@x/b"; import "/src/b"; import "#b";', ["src/b.ts", "b.ts", "x/src/b.ts", "node_modules/b/index.js"])).toEqual([]);
  });
});

describe("the order of the places: Python", () => {
  const from = (text: string, files: readonly string[], file = "app/web/a.py"): string[] => links({ [file]: text, ...empty(files) }, [file]).map((l) => l.split(" ").slice(1).join(" "));

  it("dots start at the importing file, and nowhere else", () => {
    expect(from("from . import b", ["app/web/b.py", "app/b.py", "b.py"])).toEqual(["app/web/b.py"]);
    expect(from("from .. import b", ["app/web/b.py", "app/b.py", "b.py"])).toEqual(["app/b.py"]);
    expect(from("from ..b import c", ["app/b.py", "app/b/c.py"])).toEqual(["app/b.py", "app/b/c.py"]);
    expect(from("from .b import c", ["b.py", "src/b.py", "x/y/b.py"])).toEqual([]);
    expect(from("from .... import b", ["b.py"])).toEqual([]);
  });

  it("a name in the package's own file leads there", () => {
    expect(from("from . import NAME", ["app/web/__init__.py"])).toEqual(["app/web/__init__.py"]);
    expect(from("from . import *", ["app/web/__init__.py"])).toEqual(["app/web/__init__.py"]);
    expect(from("from . import NAME", ["app/web/__init__.py"], "app/web/__init__.py")).toEqual([]);
  });

  it("a module comes before the package of the same name", () => {
    expect(from("import b", ["b.py", "b/__init__.py"])).toEqual(["b.py"]);
    expect(from("import b", ["b/__init__.py"])).toEqual(["b/__init__.py"]);
  });

  it("then the code folder, the file's own folder, the folders above it, the usual folders, and the end of every path", () => {
    const places = ["m/n.py", "app/web/m/n.py", "app/m/n.py", "src/m/n.py", "app/web/src/m/n.py", "app/src/m/n.py", "lib/x/m/n.py"];
    for (let i = 0; i < places.length; i++) expect(from("import m.n", places.slice(i))).toEqual(places.slice(i, i + 1));
    expect(from("import m.n", ["lib/xm/n.py", "lib/m/n.py.txt"])).toEqual([]);
  });

  it("one name is looked for in the places, never at the end of every path", () => {
    expect(from("import m", ["lib/x/m.py"])).toEqual([]);
    expect(from("import m", ["app/m.py"])).toEqual(["app/m.py"]);
  });
});

describe("the order of the places: Java", () => {
  const from = (text: string, files: readonly string[], file = "app/src/main/java/a/A.java"): ImportScan => scan({ [file]: text, ...empty(files) }, [file]);
  const to = (...args: Parameters<typeof from>): string[] => words(from(...args)).map((l) => l.split(" ").slice(1).join(" "));

  it("a class in the code folder, beside the file, in a usual folder, and at the end of a path", () => {
    const places = ["b/B.java", "app/src/main/java/a/b/B.java", "app/src/main/java/b/B.java", "src/main/java/b/B.java", "lib/x/b/B.java"];
    for (let i = 0; i < places.length; i++) expect(to("import b.B;", places.slice(i))).toEqual(places.slice(i, i + 1));
  });

  it("something inside a class leads to the class, also from a class inside it", () => {
    expect(to("import b.B.Inner;", ["b/B.java"])).toEqual(["b/B.java"]);
    expect(to("import static b.B.CONSTANT;", ["b/B.java"])).toEqual(["b/B.java"]);
    expect(to("import static b.B.*;", ["b/B.java"])).toEqual(["b/B.java"]);
    expect(to("import static b.B.Inner.CONSTANT;", ["b/B.java"])).toEqual(["b/B.java"]);
    expect(to("import b.B.One.Two.Three;", ["b/B.java"])).toEqual([]);
  });

  it("a whole package is a folder, and what its language comes with is a library", () => {
    expect(to("import b.*;", ["b/B.java", "b/C.java", "b/c/D.java", "b/readme.md"])).toEqual(["b/B.java (b/)", "b/C.java (b/)"]);
    expect(to("import java.util.List;", ["java/util/List.java"])).toEqual([]);
  });
});

describe("a small project in every other language with a rule", () => {
  it("C and C++: a quoted name starts beside the file, one in angle brackets does not", () => {
    const files = { "src/b.h": "", "src/util/b.h": "", "include/lib/c.h": "", "third/lib/d.h": "", "third/e.h": "" };
    expect(links({ ...files, "src/util/a.c": '#include "b.h"\n#include "../b.h"\n#include "lib/c.h"\n#include <lib/c.h>\n#include <b.h>\n#include <stdio.h>' })).toEqual([
      "src/util/a.c:1 src/util/b.h",
      "src/util/a.c:2 src/b.h",
      "src/util/a.c:3 include/lib/c.h",
    ]);
    expect(links({ ...files, "a.cpp": '#include "lib/d.h"\n#include "e.h"\n#include <e.h>' })).toEqual(["a.cpp:1 third/lib/d.h", "a.cpp:2 third/e.h"]);
  });

  it("C#: a namespace is a folder of the project whose name it starts with, also when folder names hold dots", () => {
    const texts = {
      "src/Shop.Core/Shop.Core.csproj": "<Project/>",
      "src/Shop.Core/Orders/Order.cs": "namespace Shop.Core.Orders;",
      "src/Shop.Core/Orders/Line.cs": "namespace Shop.Core.Orders;",
      "src/Shop.Core/Root.cs": "",
      "src/Site/Site.csproj": "<Project><PropertyGroup>\n<RootNamespace>Shop.Web</RootNamespace>\n</PropertyGroup></Project>",
      "src/Site/Pages/Home.cs": "using System.Text;\nusing Shop.Core.Orders;\nusing Shop.Core;\nusing Shop.Web.Parts;\n",
      "src/Site/Parts/Menu.cs": "",
    };
    expect(links(texts)).toEqual([
      "src/Site/Pages/Home.cs:2 src/Shop.Core/Orders/Line.cs (src/Shop.Core/Orders/)",
      "src/Site/Pages/Home.cs:2 src/Shop.Core/Orders/Order.cs (src/Shop.Core/Orders/)",
      "src/Site/Pages/Home.cs:3 src/Shop.Core/Root.cs (src/Shop.Core/)",
      "src/Site/Pages/Home.cs:4 src/Site/Parts/Menu.cs (src/Site/Parts/)",
    ]);
  });

  it("Go: a package is a folder of the module, without its tests; any other path is a library", () => {
    const texts = {
      "go.mod": "module example.org/shop\n\ngo 1.22\n",
      "main.go": 'package main\n\nimport (\n\t"net/http"\n\n\t"example.org/shop/store"\n\t"example.org/other/store"\n)\n',
      "store/a.go": "package store",
      "store/b.go": "package store",
      "store/a_test.go": 'package store\n\nimport "example.org/shop/store"\n',
      "net/http/x.go": "package http",
    };
    expect(links(texts)).toEqual(["main.go:6 store/a.go (store/)", "main.go:6 store/b.go (store/)", "store/a_test.go:3 store/a.go (store/)", "store/a_test.go:3 store/b.go (store/)"]);
  });

  it("Kotlin: a file, or whatever file of the package defines the name", () => {
    const texts = {
      "src/main/kotlin/a/Main.kt": "import b.Order\nimport b.total\nimport b.Order.Companion.empty\nimport b.lost\nimport kotlin.math.max\nimport b.c.lost",
      "src/main/kotlin/b/Order.kt": "class Order {\n  companion object {\n    fun empty() = Order()\n  }\n}",
      "src/main/kotlin/b/Sums.kt": "fun total(x: Int): Int = x",
      "src/main/kotlin/b/c/One.kt": "",
    };
    expect(links(texts)).toEqual([
      "src/main/kotlin/a/Main.kt:1 src/main/kotlin/b/Order.kt",
      "src/main/kotlin/a/Main.kt:2 src/main/kotlin/b/Sums.kt",
      "src/main/kotlin/a/Main.kt:6 src/main/kotlin/b/c/One.kt (src/main/kotlin/b/c/)",
    ]);
  });

  it("PHP: a class by the prefixes of the project file, a file from the importing one", () => {
    const texts = {
      "composer.json": '{\n  "autoload": { "psr-4": { "Shop\\\\": "src/", "Shop\\\\Tools\\\\": ["tools/"] } }\n}',
      "src/Order.php": "<?php\nnamespace Shop;\n\nuse Shop\\Store\\Shelf;\nuse Shop\\Tools\\Clock;\nuse Other\\Store\\Shelf;\nrequire_once __DIR__ . '/setup.php';\n",
      "src/Store/Shelf.php": "<?php",
      "tools/Clock.php": "<?php",
      "src/setup.php": "<?php",
      "setup.php": "<?php",
    };
    expect(links(texts)).toEqual(["src/Order.php:4 src/Store/Shelf.php", "src/Order.php:5 tools/Clock.php", "src/Order.php:7 src/setup.php"]);
  });

  it("Ruby: from the usual folder, or beside the file", () => {
    const texts = {
      "lib/shop.rb": 'require "json"\nrequire "shop/order"\nrequire_relative "shop/line"',
      "lib/shop/order.rb": 'require_relative "line"\nrequire "line"',
      "lib/shop/line.rb": "",
    };
    expect(links(texts)).toEqual(["lib/shop.rb:2 lib/shop/order.rb", "lib/shop.rb:3 lib/shop/line.rb", "lib/shop/order.rb:1 lib/shop/line.rb"]);
  });

  it("Rust: from the crate, the module itself, the one above, and another crate of the project", () => {
    const texts = {
      "core/Cargo.toml": '[package]\nname = "shop-core"\n',
      "core/src/lib.rs": "pub mod store;\nmod util;\n",
      "core/src/util.rs": "",
      "core/src/store/mod.rs": "mod shelf;\nuse self::shelf::Shelf;\nuse super::util;\nuse crate::Error;\n",
      "core/src/store/shelf.rs": "use super::Store;\nuse crate::util::max;\nuse std::fmt;\n",
      "app/Cargo.toml": '[package]\nname = "app"\n',
      "app/src/main.rs": "use shop_core::store::shelf::Shelf;\nuse shop_core::Error;\nuse serde::Deserialize;\n",
    };
    expect(links(texts)).toEqual([
      "core/src/lib.rs:1 core/src/store/mod.rs",
      "core/src/lib.rs:2 core/src/util.rs",
      "core/src/store/mod.rs:1 core/src/store/shelf.rs",
      "core/src/store/mod.rs:3 core/src/util.rs",
      "core/src/store/mod.rs:4 core/src/lib.rs",
      "core/src/store/shelf.rs:1 core/src/store/mod.rs",
      "core/src/store/shelf.rs:2 core/src/util.rs",
      "app/src/main.rs:1 core/src/store/shelf.rs",
      "app/src/main.rs:2 core/src/lib.rs",
    ]);
  });

  it("Scala: a file, whatever file of the package defines the name, and all of a package", () => {
    const texts = {
      "src/main/scala/a/Main.scala": "import b.Order\nimport b.{Line, Total => T}\nimport c._\nimport scala.util.Try",
      "src/main/scala/b/Order.scala": "class Order",
      "src/main/scala/b/parts.scala": "class Line\nclass Total",
      "src/main/scala/c/One.scala": "",
      "src/main/scala/c/Two.scala": "",
    };
    expect(links(texts)).toEqual([
      "src/main/scala/a/Main.scala:1 src/main/scala/b/Order.scala",
      "src/main/scala/a/Main.scala:2 src/main/scala/b/parts.scala",
      "src/main/scala/a/Main.scala:3 src/main/scala/c/One.scala (src/main/scala/c/)",
      "src/main/scala/a/Main.scala:3 src/main/scala/c/Two.scala (src/main/scala/c/)",
    ]);
  });

  it("a language with no imports to follow is told as such, and a file that is no code is not", () => {
    expect(readsImports("a.py")).toBe(true);
    expect(readsImports("a.swift")).toBe(false);
    expect(readsImports("a.md")).toBe(false);
    const s = scan({ "a.swift": "import Foundation", "a.md": "import a" }, ["a.swift", "a.md"]);
    expect(s.notRead).toEqual([{ file: "a.swift", why: "dp has no import patterns for Swift" }]);
    expect([...s.read]).toEqual([]);
  });
});

describe("the entries of a rule", () => {
  const endings = [".go"];

  it("texts are dropped wherever they stand, before anything else", () => {
    expect(lead({ endings, drops: ["_top_.", "`"] }, ["a/b.go"], "m.go", "_top_.a.`b`")).toBe("a/b.go");
    expect(lead({ endings }, ["a/b.go"], "m.go", "a.`b`")).toBe(null);
  });

  it("from the importing file, a text loses a separator it starts with, and then leads nowhere else", () => {
    for (const relative of ["always", "first"] as const) {
      expect(lead({ separator: "/", endings, relative }, ["d/a.go", "a.go"], "d/m.go", "/a")).toBe("d/a.go");
      expect(lead({ separator: "/", endings, relative }, ["a.go", "k/etc/a.go"], "d/m.go", "/etc/a")).toBe(null);
    }
    expect(lead({ separator: "/", endings }, ["etc/a.go"], "m.go", "/etc/a")).toBe(null);
  });

  it('"always" stays at the importing file, "first" goes on, but not for a text that goes up', () => {
    expect(lead({ separator: "/", endings, relative: "always" }, ["a.go"], "d/m.go", "a")).toBe(null);
    expect(lead({ separator: "/", endings, relative: "first" }, ["a.go"], "d/m.go", "a")).toBe("a.go");
    expect(lead({ separator: "/", endings, relative: "first" }, ["k/p/a.go"], "d/e/m.go", "../p/a")).toBe(null);
  });

  it("a prefix stands for several folders: the longest prefix first, the nearest project file first, then the file's order", () => {
    const project = { file: "p.txt", pattern: /^(?<prefix>[\w.]+) = (?<dir>\S*)/ };
    const rule = { endings, projectFiles: [project] };
    const texts = { "p.txt": "a = one\na = two\na.b = three\n", "n/p.txt": "a = four\n", "one/b/c.go": "", "two/b/c.go": "", "three/c.go": "", "n/four/b/c.go": "", "two/d.go": "" };
    const without = (...gone: string[]): Texts => Object.fromEntries(Object.entries(texts).filter(([f]) => !gone.includes(f)));
    expect(lead(rule, texts, "m.go", "a.b.c")).toBe("three/c.go");
    expect(lead(rule, without("three/c.go"), "m.go", "a.b.c")).toBe("one/b/c.go");
    expect(lead(rule, without("three/c.go", "one/b/c.go"), "m.go", "a.b.c")).toBe("two/b/c.go");
    expect(lead(rule, without("three/c.go"), "n/m.go", "a.b.c")).toBe("n/four/b/c.go");
    expect(lead(rule, texts, "m.go", "a.d")).toBe("two/d.go");
  });

  it("a prefix loses its last separator, a dash is also an underscore, two backslashes are one, and a folder above the code folder is none", () => {
    const rule = { endings, projectFiles: [{ file: "p.txt", pattern: /^(?<prefix>\S+) = (?<dir>\S*)/ }] };
    expect(lead(rule, { "p.txt": "a. = one", "one/b.go": "" }, "m.go", "a.b")).toBe("one/b.go");
    expect(lead(rule, { "p.txt": "a-b = one", "one/c.go": "" }, "m.go", "a_b.c")).toBe("one/c.go");
    expect(lead({ ...rule, separator: "\\" }, { "p.txt": "A\\\\B\\\\ = one", "one/c.go": "" }, "m.go", "A\\B\\c")).toBe("one/c.go");
    expect(lead(rule, { "p.txt": "a = ../..", "b.go": "" }, "m.go", "a.b")).toBe(null);
    expect(lead(rule, { "k/p.txt": "a = ..", "b.go": "" }, "m.go", "a.b")).toBe("b.go");
  });

  it("without a pattern, the project file's own name is the prefix, and folder names can hold the separator", () => {
    const rule = { endings, projectFiles: [{ file: "*.proj" }] };
    expect(lead(rule, ["src/A.B/A.B.proj", "src/A.B/c/d.go"], "m.go", "A.B.c.d")).toBe("src/A.B/c/d.go");
    expect(lead({ ...rule, projectFiles: [{ file: "*.proj", dir: "code" }] }, ["A.B.proj", "code/c.go"], "m.go", "A.B.c")).toBe("code/c.go");
  });

  it("where prefixes decide, a text with none is a library, but only below a project file", () => {
    const rule = { endings, projectsOnly: true as const, projectFiles: [{ file: "p.txt", pattern: /^(?<prefix>\w+)/ }] };
    expect(lead(rule, { "k/p.txt": "a", "k/b/c.go": "" }, "k/m.go", "b.c")).toBe(null);
    expect(lead(rule, { "k/p.txt": "a", "k/b/c.go": "" }, "m.go", "b.c")).toBe("k/b/c.go");
    expect(lead({ ...rule, projectsOnly: undefined }, { "k/p.txt": "a", "k/b/c.go": "" }, "k/m.go", "b.c")).toBe("k/b/c.go");
  });

  it("words start at the importing file, and files that stand for their folder shift where that is", () => {
    const rule = {
      endings: [".go", "/own.go", "/top.go"],
      relative: { here: "me", up: "over", root: "all" },
      folderFiles: ["own", "top"],
      member: true as const,
      projectFiles: [{ file: "p.txt", pattern: /^(?<prefix>\w+)/, dir: "src" }],
    };
    const files = ["p.txt", "src/top.go", "src/a.go", "src/a/b.go", "src/a/c/own.go", "src/a/c/d.go"];
    const at = (from: string, spec: string): unknown => lead(rule, files, from, spec);
    // src/a.go is the module a: what is below it is in src/a/, and one up is src/.
    expect(at("src/a.go", "me.b")).toBe("src/a/b.go");
    expect(at("src/a.go", "over.Name")).toBe("src/top.go");
    // src/a/c/own.go is the module c.
    expect(at("src/a/c/own.go", "me.d")).toBe("src/a/c/d.go");
    expect(at("src/a/c/own.go", "over.b")).toBe("src/a/b.go");
    expect(at("src/a/c/own.go", "over.over.a")).toBe("src/a.go");
    expect(at("src/a/c/d.go", "over.Name")).toBe("src/a/c/own.go");
    expect(at("src/a/b.go", "over.Name")).toBe("src/a.go");
    expect(at("src/a/c/d.go", "all.a.b")).toBe("src/a/b.go");
    expect(at("src/a/c/d.go", "all.Name")).toBe("src/top.go");
    expect(at("src/top.go", "all.Name")).toBe(null);
    expect(at("src/a.go", "over.over.over.over.a")).toBe(null);
  });

  it("the root of code outside the project's folder is the topmost folder with a file of its own, or the one directly in the project's", () => {
    const rule = {
      endings: [".go", "/top.go"],
      relative: { here: "me", up: "over", root: "all" },
      folderFiles: ["top"],
      member: true as const,
      projectFiles: [{ file: "p.txt", pattern: /^(?<prefix>\w+)/, dir: "src" }],
    };
    const files = ["p.txt", "src/util.go", "parts/one/top.go", "parts/one/deep/a.go", "parts/one/util.go", "checks/util.go", "checks/it/b.go"];
    expect(lead(rule, files, "parts/one/deep/a.go", "all.util.max")).toBe("parts/one/util.go");
    expect(lead(rule, files, "parts/one/deep/a.go", "all.Name")).toBe("parts/one/top.go");
    expect(lead(rule, files, "checks/it/b.go", "all.util.max")).toBe("checks/util.go");
    expect(lead(rule, files, "src/util.go", "all.Name")).toBe(null);
    // The higher of the two first.
    const both = ["p.txt", "checks/util.go", "checks/it/top.go", "checks/it/util.go", "checks/it/b.go"];
    expect(lead(rule, both, "checks/it/b.go", "all.util.max")).toBe("checks/util.go");
    expect(lead(rule, both, "checks/it/b.go", "all.Name")).toBe("checks/it/top.go");
  });

  describe("something that any file of a folder defines", () => {
    const rule = { endings, member: "folder" as const };
    const files = ["p/a.go", "p/b.go", "p/c_test.go", "q/p/a.go"];

    it("the one file that does is the import, several are ambiguous, and with none it is the folder", () => {
      expect(lead(rule, files, "m.go", "p.One", { "p/b.go": ["One"] })).toBe("p/b.go");
      expect(lead(rule, files, "m.go", "p.One", { "p/a.go": ["One"], "p/b.go": ["One"] })).toEqual({ several: ["p/a.go", "p/b.go"], matches: 2 });
      expect(lead(rule, ["k/p/a.go", "k/p/b.go"], "k/m.go", "k.p.One")).toEqual({ folder: "k/p", files: ["k/p/a.go", "k/p/b.go"] });
    });

    it("a folder that is found only by a common name is not enough without a definition", () => {
      expect(lead(rule, files, "m.go", "p.One")).toBe(null);
      expect(lead(rule, ["k/l/p/a.go"], "m.go", "p.One", { "k/l/p/a.go": ["One"] })).toBe("k/l/p/a.go");
    });

    it("the files of a test count only for a test", () => {
      expect(lead(rule, files, "m.go", "p.One", { "p/c_test.go": ["One"], "q/p/a.go": ["One"] })).toBe("q/p/a.go");
      expect(lead(rule, files, "m_test.go", "p.One", { "p/c_test.go": ["One"], "q/p/a.go": ["One"] })).toBe("p/c_test.go");
    });

    it("the importing file defines it itself: no import, and no other place is tried", () => {
      expect(lead(rule, files, "p/a.go", "p.One", { "p/a.go": ["One"] })).toBe(null);
      expect(lead(rule, files, "p/a.go", "p.One", { "p/a.go": ["One"], "q/p/a.go": ["One"] })).toBe(null);
      expect(lead(rule, files, "p/a.go", "p.One", { "p/a.go": ["One"], "p/b.go": ["One"] })).toBe("p/b.go");
    });

    it("something inside what a file defines leads there too", () => {
      expect(lead(rule, files, "m.go", "p.One.Two", { "p/b.go": ["One"] })).toBe("p/b.go");
    });

    it("a method counts only when nothing else of the folder has the name", () => {
      const texts = { "a/M.kt": "import p.q.size", "p/q/A.kt": "class A {\n  fun size() = 1\n}", "p/q/B.kt": "fun size() = 2" };
      expect(links(texts)).toEqual(["a/M.kt:1 p/q/B.kt"]);
      expect(links({ ...texts, "p/q/B.kt": "" })).toEqual(["a/M.kt:1 p/q/A.kt"]);
    });
  });

  it("only the usual folders, not the importing file's own", () => {
    const rule = { separator: "/", endings, usualFolders: ["lib"] };
    expect(lead({ ...rule, usualOnly: true }, ["d/a.go"], "d/m.go", "a")).toBe(null);
    expect(lead({ ...rule, usualOnly: true }, ["d/a.go", "d/lib/a.go"], "d/m.go", "a")).toBe("d/lib/a.go");
    expect(lead({ ...rule, usualOnly: true }, ["a.go"], "d/m.go", "a")).toBe("a.go");
    expect(lead(rule, ["d/a.go"], "d/m.go", "a")).toBe("d/a.go");
  });

  it("the fewest segments that are looked for at the end of every path", () => {
    expect(lead({ endings }, ["k/l/a.go"], "m.go", "a")).toBe(null);
    expect(lead({ endings, shortestTail: 1 }, ["k/l/a.go"], "m.go", "a")).toBe("k/l/a.go");
    expect(lead({ endings, shortestTail: 3 }, ["k/l/a/b.go"], "m.go", "a.b")).toBe(null);
  });

  it("a file never imports itself, in every place", () => {
    expect(lead({ separator: "/", endings, relative: "path" }, ["a.go", "a/own.go"], "a.go", "./a")).toBe(null);
    expect(lead({ endings }, ["a.go", "d/a.go"], "a.go", "a")).toBe(null);
    expect(lead({ endings }, ["d/a.go", "a.go"], "d/a.go", "a")).toBe("a.go");
    // The only match of the end of a path is the file itself: nothing is tried after it.
    expect(lead({ endings, member: true }, ["k/a/b.go", "a.go"], "k/a/b.go", "a.b")).toBe(null);
    expect(lead({ endings }, ["k/a/b.go", "l/a/b.go"], "k/a/b.go", "a.b")).toBe("l/a/b.go");
    expect(lead({ endings }, ["k/a/b.go", "l/a/b.go", "o/a/b.go"], "k/a/b.go", "a.b")).toEqual({ several: ["l/a/b.go", "o/a/b.go"], matches: 2 });
  });

  it("a text that is no clean path leads nowhere", () => {
    const files = ["a.go", "a/b.go", "b.go", "d/a/b.go", "k/d/a.go"];
    const rule = { separator: "/", endings: [".go", "/b.go"], relative: "path" as const };
    for (const spec of ["", "/", "a//b", "./a//b", "a/./b", "a/../b", "./a/../b", "a/..", "a\0", "a\\b", "../../a", "../..", "../../d/a"])
      expect([spec, lead(rule, files, "d/m.go", spec)]).toEqual([spec, null]);
    expect(lead(rule, files, "d/m.go", "a/")).toBe("a/b.go");
    expect(lead(rule, files, "d/m.go", "..")).toBe("b.go");
    expect(lead(rule, files, "d/m.go", "./../a")).toBe("a.go");
  });
});

describe("which paths count", () => {
  it("clean ones inside the code folder, of a length and depth that a project has, with no dot segment", () => {
    expect(["a.py", "a/b.py", "a b/c.py"].filter((f) => !canBeNamed(f))).toEqual([]);
    expect(["", "/a.py", "../a.py", "a/../b.py", "a//b.py", "./a.py", "a/", ".a.py", ".git/a.py", "a/.b/c.py", `${"a/".repeat(64)}a.py`, `${"a".repeat(1000)}.py`].filter(canBeNamed)).toEqual([]);
  });

  it("a file in a dot folder is no importer, no match and no project file", () => {
    const texts = { "a.py": "import b.c\nimport d.e", ".x/a.py": "import b.c", ".x/b/c.py": "", "b/c.py": "", ".y/d/e.py": "" };
    expect(links(texts)).toEqual(["a.py:1 b/c.py"]);
    expect(links({ ".hidden/go.mod": "module m", "go.mod": "module n", "a.go": 'package a\nimport "m/p"\nimport "n/p"', ".hidden/p/x.go": "", "p/x.go": "" })).toEqual(["a.go:3 p/x.go (p/)"]);
  });

  it("names are compared by case", () => {
    expect(links({ "a.py": "import B\nimport b", "b.py": "" })).toEqual(["a.py:2 b.py"]);
  });
});

describe("the scan", () => {
  it("gives each pair once, at its first line, in the order of the importers and then of the text", () => {
    const texts = { "b.py": "import a", "a.py": "import c\nimport b\nimport c\nfrom c import x", "c.py": "" };
    expect(links(texts, ["a.py", "b.py", "a.py"])).toEqual(["a.py:1 c.py", "a.py:2 b.py", "b.py:1 a.py"]);
  });

  it("an import that several files match gives no line, and is told with the first files and the full number", () => {
    const many = Array.from({ length: 30 }, (_, i) => `k${String(i).padStart(2, "0")}/a/b.py`);
    const s = scan({ ...empty(many), "m.py": "import x\nimport a.b\nfrom a.b import c\nimport a.b" }, ["m.py", "k03/a/b.py"]);
    expect(s.edges).toEqual([]);
    expect(s.ambiguous).toEqual([{ file: "m.py", line: 2, spec: "a.b", candidates: many.slice(0, AMBIGUOUS_CANDIDATES_MAX), matches: 30 }]);
  });

  it("the importing file is not among the matches, nor in their number", () => {
    const s = scan({ "k/a/b.py": "import a.b", "l/a/b.py": "", "o/a/b.py": "" }, ["k/a/b.py"]);
    expect(s.ambiguous).toEqual([{ file: "k/a/b.py", line: 1, spec: "a.b", candidates: ["l/a/b.py", "o/a/b.py"], matches: 2 }]);
  });

  it("a folder gives its first files in path order, without the importing file and, unless that is a test, without tests", () => {
    const names = Array.from({ length: 30 }, (_, i) => `p/f${String(i).padStart(2, "0")}.go`);
    const texts = {
      "go.mod": "module m",
      ...empty([...names].reverse()),
      "p/a_test.go": "",
      "m.go": 'package m\nimport "m/p"',
      "p/f03.go": 'package p\nimport "m/p"',
      "m_test.go": 'package m\nimport "m/p"',
    };
    const to = (file: string): string[] => scan(texts, [file]).edges.map((e) => e.to);
    expect(to("m.go")).toEqual(names.slice(0, FOLDER_FILES_MAX));
    expect(to("p/f03.go")).toEqual(names.filter((f) => f !== "p/f03.go").slice(0, FOLDER_FILES_MAX));
    expect(to("m_test.go")).toEqual(["p/a_test.go", ...names].slice(0, FOLDER_FILES_MAX));
  });

  it("says why a file could not be read, and goes on with the others", () => {
    const texts: Texts = { "a.py": "import b", "b.py": "x\0", "big.py": "", "gone.py": "" };
    const source = memory(texts, { read: (rel) => (rel === "gone.py" || rel === "big.py" ? null : (texts[rel] ?? null)), sizeOf: (rel) => (rel === "big.py" ? 2_000_000 : 10) });
    const s = new ImportReader(source).scan(["gone.py", "big.py", "b.py", "a.py"]);
    expect(words(s)).toEqual(["a.py:1 b.py"]);
    expect(s.notRead).toEqual([
      { file: "gone.py", why: "it could not be read" },
      { file: "big.py", why: "it is over 1 MB" },
      { file: "b.py", why: "it is a binary file" },
    ]);
    expect([...s.read]).toEqual(["a.py"]);
  });
});

describe("what the reader asks of the source", () => {
  const texts: Texts = { "a.py": "import b", "b.py": "import c", "c.py": "", "k/M.kt": "import k.l.one", "k/l/A.kt": "fun one() = 1", "k/l/B.kt": "" };

  it("one listing, and one read of each file, however often it is asked", () => {
    const source = memory(texts);
    const reader = new ImportReader(source);
    expect(source.listed).toBe(0);
    const first = reader.scan(["a.py", "k/M.kt"]);
    expect(words(first)).toEqual(["a.py:1 b.py", "k/M.kt:1 k/l/A.kt"]);
    expect(source.reads.sort()).toEqual(["a.py", "k/M.kt", "k/l/A.kt", "k/l/B.kt"]);
    expect(reader.scan(["a.py", "k/M.kt"])).toEqual(first);
    expect(words(reader.scan(["b.py", "a.py", "k/l/A.kt"]))).toEqual(["b.py:1 c.py", "a.py:1 b.py"]);
    expect(reader.between(["a.py"], ["b.py"])).toEqual({ from: "a.py", to: "b.py", line: 1 });
    expect(source.listed).toBe(1);
    expect(source.reads.sort()).toEqual(["a.py", "b.py", "k/M.kt", "k/l/A.kt", "k/l/B.kt"]);
  });

  it("no listing when the files are given, and none but those can be meant", () => {
    const source = memory(texts);
    expect(words(new ImportReader(source, { files: ["a.py", "b.py"] }).scan(["a.py", "b.py"]))).toEqual(["a.py:1 b.py"]);
    expect(source.listed).toBe(0);
  });

  it("an importing file that the listing does not have can be imported by the others", () => {
    const reader = new ImportReader(memory(texts), { files: ["a.py"] });
    expect(words(reader.scan(["a.py"]))).toEqual([]);
    expect(words(reader.scan(["a.py", "b.py"]))).toEqual(["a.py:1 b.py"]);
  });

  it("reads on when a source gives fewer files at once than it was asked for", () => {
    const asked: number[] = [];
    const source = memory(texts, {
      *readMany(rels): Generator<[string, string | null], void, undefined> {
        asked.push(rels.length);
        for (const rel of rels.slice(0, 2)) yield [rel, texts[rel] ?? null];
      },
    });
    expect(words(new ImportReader(source).scan(["a.py", "b.py", "c.py"]))).toEqual(["a.py:1 b.py", "b.py:1 c.py"]);
    expect(asked).toEqual([3, 1]);
  });
});

describe("files the reader must not open", () => {
  const texts = {
    "a.py": "import secret.keys\nimport open.keys\nimport both.x",
    "secret/keys.py": "import a",
    "open/keys.py": "",
    "k/both/x.py": "",
    "secret/both/x.py": "",
    "M.kt": "import secret.q.one",
    "secret/q/A.kt": "fun one() = 1",
    "p/go.mod": "module m",
    "p/a.go": 'package a\nimport "m/q"',
    "p/q/x.go": "",
  };
  const closed = (file: string): boolean => !file.startsWith("secret/") && file !== "p/go.mod";

  it("are never read, matched or named, not even as one of several", () => {
    const source = memory(texts);
    const s = new ImportReader(source, { allows: closed }).scan(code(texts));
    expect(words(s)).toEqual(["a.py:2 open/keys.py", "a.py:3 k/both/x.py"]);
    expect(s.ambiguous).toEqual([]);
    expect(s.notRead).toEqual([]);
    expect(JSON.stringify([s, [...s.read]])).not.toContain("secret/");
    expect(source.reads.filter((f) => !closed(f))).toEqual([]);
    expect(scan(texts, ["a.py"]).ambiguous).toHaveLength(1);
  });
});

describe("between two sets of files", () => {
  const texts: Texts = {
    "a/one.py": "import x\nimport b.two\nimport c.three",
    "b/two.py": "",
    "c/three.py": "import k.m",
    "p/k/m.py": "",
    "q/k/m.py": "",
    "d/four.py": "",
    "e/five.swift": "",
    "f/bad.py": "\0",
  };
  const between = (from: string[], to: string[], opts?: ConstructorParameters<typeof ImportReader>[1]): unknown => new ImportReader(memory(texts), opts).between(from, to);

  it("the first import from one to the other", () => {
    expect(between(["d/four.py", "a/one.py"], ["c/three.py", "b/two.py"])).toEqual({ from: "a/one.py", to: "b/two.py", line: 2 });
  });

  it("null when everything could be read and there is none", () => {
    expect(between(["b/two.py", "a/one.py"], ["d/four.py"])).toBe(null);
    expect(between(["c/three.py"], ["d/four.py"])).toBe(null);
  });

  it("undefined when dp cannot know: several matches, a file it cannot read, or a language it has no patterns for", () => {
    expect(between(["c/three.py"], ["q/k/m.py"])).toBe(undefined);
    expect(between(["f/bad.py", "b/two.py"], ["d/four.py"])).toBe(undefined);
    expect(between(["e/five.swift"], ["d/four.py"])).toBe(undefined);
    expect(between(["b/two.py"], ["d/four.py"], { allows: (f) => f !== "d/four.py" })).toBe(undefined);
    expect(between([], ["d/four.py"])).toBe(undefined);
  });

  it("undefined when a file has more imports than are read, but not when one was found", () => {
    const long: Texts = { "a.py": Array.from({ length: IMPORTS_MAX + 1 }, (_, i) => `import n${i}`).join("\n"), "n0.py": "", "b.py": "" };
    expect(new ImportReader(memory(long)).between(["a.py"], ["b.py"])).toBe(undefined);
    expect(new ImportReader(memory(long)).between(["a.py"], ["n0.py"])).toEqual({ from: "a.py", to: "n0.py", line: 1 });
  });

  it("undefined when a file has code on a line that is not read, but not when one was found", () => {
    const long: Texts = { "a.js": `import "./b"; import "./c"; ${"x".repeat(LINE_MAX)}\nimport "./d"`, "b.js": "", "c.js": "", "d.js": "" };
    expect(new ImportReader(memory(long)).between(["a.js"], ["b.js"])).toBe(undefined);
    expect(new ImportReader(memory(long)).between(["a.js"], ["b.js", "d.js"])).toEqual({ from: "a.js", to: "d.js", line: 2 });
    const comment = { ...long, "a.js": `import "./d"\n// ${"x".repeat(LINE_MAX)}` };
    expect(new ImportReader(memory(comment)).between(["a.js"], ["b.js"])).toBe(null);
  });

  it("a file on both sides counts for both when it is asked so", () => {
    expect(between(["a/one.py"], ["a/one.py", "b/two.py"])).toBe(undefined);
    const shared = (from: string[], to: string[]): unknown => new ImportReader(memory(texts)).between(from, to, true);
    expect(shared(["a/one.py"], ["a/one.py", "b/two.py"])).toEqual({ from: "a/one.py", to: "b/two.py", line: 2 });
    expect(shared(["b/two.py"], ["a/one.py", "b/two.py"])).toBe(null);
  });

  it("a file on both sides counts for neither", () => {
    expect(between(["a/one.py", "b/two.py"], ["b/two.py", "d/four.py"])).toBe(null);
    expect(between(["a/one.py"], ["a/one.py"])).toBe(undefined);
  });
});

describe("what a limit leaves out is never told as none", () => {
  const between = (texts: Texts, from: string[], to: string[], shared?: boolean): unknown => new ImportReader(memory(texts)).between(from, to, shared);
  const pad = (i: number): string => String(i).padStart(3, "0");

  it(`the files of an imported folder behind the first ${FOLDER_FILES_MAX}`, () => {
    const texts: Texts = { "go.mod": "module m", "a.go": 'package a\nimport "fmt"\nimport "m/b"', "b/x_test.go": "", "b/in/c.go": "", "c/d.go": "" };
    for (let i = 0; i < FOLDER_FILES_MAX + 5; i++) texts[`b/f${pad(i)}.go`] = 'package b\nimport "m/b"';
    const last = `b/f${pad(FOLDER_FILES_MAX + 4)}.go`;
    expect(scan(texts, ["a.go"]).edges).toHaveLength(FOLDER_FILES_MAX);
    expect(between(texts, ["a.go"], ["c/d.go", last])).toEqual({ from: "a.go", to: last, line: 3, folder: "b" });
    // What the folder import does not mean is still none: another folder, a folder in it, a test file.
    for (const none of ["c/d.go", "b/in/c.go", "b/x_test.go"]) expect(between(texts, ["a.go"], [none])).toBe(null);
    // The importing file is in the folder: it does not import itself.
    expect(between(texts, [last], [last], true)).toBe(null);
    expect(between(texts, [last], [last, `b/f${pad(FOLDER_FILES_MAX + 3)}.go`], true)).toMatchObject({ from: last, folder: "b" });
  });

  it("a project file that was not read, and a folder that was not looked in", () => {
    const projects = (n: number): Texts =>
      Object.fromEntries([
        ["a.go", `package a\nimport "m${n - 1}/x"`],
        ...Array.from({ length: n }, (_, i) => [`k${pad(i)}/go.mod`, `module m${i}`]),
        ...Array.from({ length: n }, (_, i) => [`k${pad(i)}/x/x.go`, ""]),
      ]);
    expect(between(projects(PROJECT_FILES_MAX), ["a.go"], [`k${pad(PROJECT_FILES_MAX - 1)}/x/x.go`])).toMatchObject({ from: "a.go", line: 2 });
    expect(between(projects(PROJECT_FILES_MAX), ["a.go"], ["k000/x/x.go"])).toBe(null);
    const many = projects(PROJECT_FILES_MAX + 1);
    expect(between(many, ["a.go"], [`k${pad(PROJECT_FILES_MAX)}/x/x.go`])).toBe(undefined);
    expect(scan(many, ["a.go"])).toMatchObject({ edges: [], ambiguous: [], partly: [{ file: "a.go", why: "the import in line 2 could lead to more places than dp looks in" }] });

    const folders = (n: number): Texts => Object.fromEntries([["a.kt", "import u.v.One"], ...Array.from({ length: n }, (_, i) => [`k${pad(i)}/u/v/f.kt`, i === n - 1 ? "class One" : ""])]);
    expect(between(folders(TAIL_FOLDERS_MAX), ["a.kt"], [`k${pad(TAIL_FOLDERS_MAX - 1)}/u/v/f.kt`])).toMatchObject({ from: "a.kt", line: 1 });
    expect(between(folders(TAIL_FOLDERS_MAX), ["a.kt"], ["k000/u/v/f.kt"])).toBe(null);
    const more = folders(TAIL_FOLDERS_MAX + 1);
    expect(between(more, ["a.kt"], [`k${pad(TAIL_FOLDERS_MAX)}/u/v/f.kt`])).toBe(undefined);
    expect(scan(more, ["a.kt"]).ambiguous).toMatchObject([{ file: "a.kt", spec: "u.v.One" }]);
  });

  it("an import that starts at the importing file is settled whatever the project files say", () => {
    const texts: Texts = {
      "r/src/main.rs": "use super::x::y;",
      ...Object.fromEntries(Array.from({ length: PROJECT_FILES_MAX + 1 }, (_, i) => [`k${pad(i)}/Cargo.toml`, `name = "p${i}"`])),
      "z.rs": "",
    };
    expect(scan(texts, ["r/src/main.rs"]).partly).toEqual([]);
    expect(between(texts, ["r/src/main.rs"], ["z.rs"])).toBe(null);
  });
});

describe("limits on hostile input", () => {
  const lines = (n: number, line: (i: number) => string): string => Array.from({ length: n }, (_, i) => line(i)).join("\n");
  /** The time of a scan in milliseconds, within its budget. */
  function timed(texts: Texts, importers: string[], budget: number): ImportScan {
    const started = performance.now();
    const s = scan(texts, importers);
    const ms = performance.now() - started;
    expect(ms, `${ms.toFixed(0)} ms`).toBeLessThan(budget * scaleFactor);
    return s;
  }

  it("a full list of imports, each the end of thousands of paths", () => {
    const deep = "t/".repeat(40);
    const texts: Texts = Object.fromEntries(Array.from({ length: 5000 }, (_, i) => [`a${i}/${deep}x.py`, ""]));
    const text = lines(IMPORTS_MAX, (i) => `import ${"t.".repeat(1 + (i % 40))}x`);
    const importers = Array.from({ length: 20 }, (_, i) => `a${i}/${deep}x.py`);
    for (const f of importers) texts[f] = text;
    const s = timed(texts, importers, 3000);
    expect(s.ambiguous).toHaveLength(20 * 40);
    expect(new Set(s.ambiguous.map((a) => a.matches))).toEqual(new Set([4999]));
  });

  it("a project file of prefixes inside prefixes, each for many folders", () => {
    const texts: Texts = { "composer.json": `{${lines(2000, (i) => `"${"a\\\\".repeat(1 + (i % 40))}": "d${i}",`)}}`, "x.php": `<?php\n${lines(IMPORTS_MAX, (i) => `use ${"a\\".repeat(80)}x${i};`)}` };
    expect(timed(texts, ["x.php"], 3000).edges).toEqual([]);
  });

  it("no more project files, and no more prefixes, than their limits", () => {
    const rule = { endings: [".go"], projectFiles: [{ file: "p.txt", pattern: /^(?<prefix>\w+) = (?<dir>\S*)/ }] };
    const read: string[] = [];
    const texts: Texts = Object.fromEntries(Array.from({ length: PROJECT_FILES_MAX + 50 }, (_, i) => [`k${String(i).padStart(3, "0")}/p.txt`, `q${i} = .\n`]));
    texts["p.txt"] = lines(PREFIXES_MAX + 10, (i) => `n${i} = d`);
    texts["d/a.go"] = "";
    const pack: LanguagePack = { languages: [{ id: "x", name: "X", extensions: [".go"] }], resolve: { r: { separator: ".", ...rule } } };
    const resolver = new Resolver(Object.keys(texts), {
      texts: (asked) => {
        read.push(...asked);
        return asked.map((f) => [f, texts[f] ?? null] as const);
      },
      names: () => undefined,
    });
    const to = resolver.from("m.go", pack);
    expect(to("n0.a", "r")).toEqual({ kind: "one", file: "d/a.go" });
    expect(to(`n${PREFIXES_MAX - 1}.a`, "r")).toEqual({ kind: "one", file: "d/a.go" });
    // It may be one of the prefixes that were not taken, so it is not told as a library.
    expect(to(`n${PREFIXES_MAX}.a`, "r")).toEqual({ kind: "unknown" });
    // The nearest to the code folder first, each once.
    expect(read[0]).toBe("p.txt");
    expect(read).toHaveLength(PROJECT_FILES_MAX);
  });

  it("names that many folders of one name could define: a definition in one of too many says nothing", () => {
    const rule = { endings: [".go"], member: "folder" as const };
    const folders = (n: number): string[] => Array.from({ length: n }, (_, i) => `k${String(i).padStart(3, "0")}/u/f.go`);
    const names = { "k000/u/f.go": ["One"] };
    expect(lead(rule, folders(TAIL_FOLDERS_MAX), "m.go", "u.One", names)).toBe("k000/u/f.go");
    expect(lead(rule, folders(TAIL_FOLDERS_MAX + 1), "m.go", "u.One", names)).toBe("unknown");
    expect(lead(rule, folders(TAIL_FOLDERS_MAX), "m.go", "u.Two", names)).toBe(null);
    const texts: Texts = Object.fromEntries(Array.from({ length: 4000 }, (_, i) => [`a${i % TAIL_FOLDERS_MAX}/u/f${i}.kt`, `class N${i}`]));
    texts["m.kt"] = lines(IMPORTS_MAX, (i) => `import u.N${i}`);
    expect(timed(texts, ["m.kt"], 3000).edges).toHaveLength(IMPORTS_MAX);
  });

  it("a file that leads to more files than it may have imports is cut there", () => {
    const texts: Texts = { "go.mod": "module m", "a.go": `package a\nimport (\n${lines(150, (i) => `"m/p${i}"`)}\n)` };
    for (let i = 0; i < 150; i++) for (let k = 0; k < FOLDER_FILES_MAX; k++) texts[`p${i}/f${k}.go`] = "";
    const reader = new ImportReader(memory(texts));
    expect(reader.scan(["a.go"]).edges).toHaveLength(IMPORTS_MAX);
    expect(reader.between(["a.go"], ["p149/f0.go"])).toBe(undefined);
  });
});

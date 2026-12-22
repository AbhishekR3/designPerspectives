/** The language packs of Kotlin, Scala, C#, PHP and Swift (Wave 5b, COD-06): every import and definition form is found on its line with its rule or kind, and none in a comment, a string or the middle of a line.; backticks and _root_ are taken out before a text is looked for, and no Kotlin import leads to a script. */
import { describe, expect, it } from "vitest";
import { maskCode } from "../../src/core/codeMask.js";
import type { LanguagePack } from "../../src/core/codePatterns.js";
import { entryPointIn, isTestFile, readDefinitions, readImports } from "../../src/core/codeReader.js";
import { Resolver } from "../../src/core/codeResolve.js";
import { CSHARP } from "../../src/core/languagePacks/csharp.js";
import { KOTLIN } from "../../src/core/languagePacks/kotlin.js";
import { PHP } from "../../src/core/languagePacks/php.js";
import { SCALA } from "../../src/core/languagePacks/scala.js";
import { SWIFT } from "../../src/core/languagePacks/swift.js";

/** A fixture as it stands in a file: only a backtick and a `${` need a backslash here, and it is taken off. */
const code = (s: TemplateStringsArray): string => (s.raw[0] ?? "").replaceAll("\\`", "`").replaceAll("$\\{", "${").replace(/^\n/, "");

/** What a fixture says must be found, as "line what": `@i rule spec` or `@d kind name` in a comment of the line, `|` between several, `+n` for n lines below. */
function wanted(text: string, mark: "i" | "d"): string[] {
  const marks = /@([id])(?:\+(\d))? (.+?)(?= *(?:@[id] |\*\/|$))/g;
  return text.split("\n").flatMap((l, i) => [...l.matchAll(marks)].flatMap((m) => (m[1] === mark ? (m[3] ?? "").split(" | ").map((x) => `${i + 1 + Number(m[2] ?? 0)} ${x}`) : [])));
}

const imports = (pack: LanguagePack, text: string): string[] => readImports(pack, text)?.imports.map((x) => `${x.line} ${x.rule} ${x.spec}`) ?? ["given up"];
const definitions = (pack: LanguagePack, text: string): string[] => readDefinitions(pack, text).map((d) => `${d.line} ${d.kind} ${d.name}`);

const KOTLIN_CODE = code`
@file:JvmName("Things")
package a.b
import a.b.C                                  // @i name a.b.C
import a.b.C as D                             // @i name a.b.C
import a.b.*                                  // @i name a.b.*
import a.\`is\`.E                             // @i name a.\`is\`.E
import a.F; import a.G                        // @i name a.F | name a.G
// import no.Comment
/* import no.Block /* nested */ fun no() {} */
val s = "import no.Text; fun no()"; val q = '"'
val t = """
import no.Raw
fun no() {}
\${ "}" } class No
"""
val u = "\${ x("class No {") } fun no("

fun a(x: Int) = x                             // @d function a
private inline fun <reified T> b() {}         // @d function b
fun <T : Any> List<T>.c(x: T) {}              // @d function c
suspend fun Foo.Companion.d() = 1             // @d function d
fun String?.e(): Int = 0                      // @d function e
fun <T : Comparable<T>> f(x: T) {}            // @d function f
internal operator fun plus(o: A): A = o       // @d function plus
@Test fun \`adds two, doesn't fail\`() {}     // @d function adds two, doesn't fail
class A(val x: Int) {                         // @d class A
    companion object {
        @JvmStatic fun make() = A(1)          // @d method make
    }
    fun inside() {}                           // @d method inside
    companion object Named                    // @d class Named
}
data class B(val y: Int)                      // @d class B
sealed interface C                            // @d class C
enum class D { ONE, TWO }                     // @d class D
annotation class E                            // @d class E
@JvmInline value class F(val v: Int)          // @d class F
fun interface G { fun run() }                 // @d class G | method run
object H : Runnable {                         // @d class H
    override fun run() {}                     // @d method run
}
object \`-Old\`                               // @d class -Old
typealias I = List<String>                    // @d type I
val k = object : Runnable {
    override fun run() {}                     // @d function run
}
public expect class J<T>                      // @d class J
val l = fun(x: Int) = x
val m = { x: Int -> x }
val n = x.class.java
`;

const SCALA_CODE = code`
package a.b
import a.b.C                                  // @i name a.b.C
import a.b.{C, D => E, F as G}                // @i name a.b.C | name a.b.D | name a.b.F
import a.b._                                  // @i name a.b._
import a.b.*                                  // @i name a.b.*
import a.b.C, d.e.F                           // @i name a.b.C | name d.e.F
import a.b.{
  One,                                        // @i name a.b.One
  Two                                         // @i name a.b.Two
}
// import no.Comment
/* def no() /* nested */ class No */
val s = "import no; def no()"
val c = '"'; val sym = 'name; def seen() = 1  // @d function seen
val t = """
import no.Raw
class No
"""
val u = s"\${ f("object No {") } def no("

@deprecated("x", "1")
private[b] final def a(x: Int): Int = x       // @d function a
def b: Int = 1                                // @d function b
def c[T](x: T) = x                            // @d function c
def d = 2                                     // @d function d
def value_=(x: Int): Unit = ()                // @d function value_=
def \`type\`(x: Int) = x                      // @d function type
class A(x: Int) {                             // @d class A
  import inner.Thing                          // @i name inner.Thing
  def inside() = 1                            // @d method inside
}
case class B(x: Int)                          // @d class B
object C                                      // @d class C
case object D                                 // @d class D
package object e {                            // @d class e
}
sealed trait F                                // @d class F
enum G:                                       // @d class G
  case H, I
implicit class J(val s: String) extends AnyVal // @d class J
type K = List[Int]                            // @d type K
type L[A] = List[A]                           // @d type L
type M                                        // @d type M
val x = y match { case z => z }
`;

const CSHARP_CODE = code`
#region Imports that aren't
using System;                                 // @i namespace System
global using A.B;                             // @i namespace A.B
using global::C.D;                            // @i namespace C.D
using static A.B.C;                           // @i type A.B.C
global using static A.B.E;                    // @i type A.B.E
using X = A.B.F;                              // @i type A.B.F
using Y = A.G<int>;                           // @i type A.G
#endregion
namespace N
{
    // using No.Comment;
    /* class No { } */
    [Serializable]
    public partial class A : B<int>           // @d class A
    {
        private const string S = "class No { void No() {} }";
        private string v = @"a ""class No"" \\";
        private string w = $"{x} {{y}} {F("class No")}";
        private string r = """
            using No.Raw;
            class No { }
            """;
        private string i = $"""
            void No() {
            """;
        private char q = '"';

        public A(int x) : base(x) { }         // @d method A
        public A() : this(1)                  // @d method A
        {
        }
        public A(string s) => _s = s;         // @d method A
        static A() { }                        // @d method A
        public void B() { }                   // @d method B
        public int[] C() => null;             // @d method C
        protected override string? D(int x)   // @d method D
        {
            using (var y = Open()) { }
            using var z = Open();
            await using var t = Open();
            return new Foo() {
                Bar(1),
            };
            var o = new Other(2) { P = 1 };
            new Another()
            {
            };
            Call(1);
            await Call(2);
            throw new Exception();
            if (a) { } else if (b(c)) { }
            foreach (var n in Items()) { }
            x = y is Foo(1) or Bar(2);
        }
        public T E<T>(T t) where T : new() => t;              // @d method E
        public async Task<List<int>> F(                       // @d method F
            int x,
            int y)
        {
        }
        public (int, string) G() => (1, "a");                 // @d method G
        public static (int A, int B) H(int x) => (x, x);      // @d method H
        Task<(int, string)> I();                              // @d method I
        void IFoo<int>.J() { }                                // @d method J
        new public void K() { }                               // @d method K
        public new static int L() => 1;                       // @d method L
        [Fact] public void M() { }                            // @d method M
        public static implicit operator int(A a) => 1;
        public static A operator +(A a, A b) => a;
        public int P { get; set; }
    }
    public struct St { }                      // @d class St
    interface IThing { void Do(); int Undo(); }  // @d class IThing | method Do | method Undo
    sealed class Arms                         // @d class Arms
    {
        double Area(Shape s) => s switch      // @d method Area
        {
            Circle(var r) => r * r,
            Square(var a) =>
                a * a,
            Oblong(var a, var b) => a
                * b,
            Other(var o) => o
        };
        double Short(Shape s) => s switch {   // @d method Short
            Circle(var r) => r, Other(var o) => o };
        Arms(int x) => (_x, _y) = (x, 1);     // @d method Arms
        Arms(int x, int y) =>                 // @d method Arms
            (_x, _y) = (x, y);
        public Arms(Id id) =>                 // @d method Arms
            Query
                .Where(a => a.Id == id);
    }
    public enum En : byte { One }             // @d class En
    public record R1(int X);                  // @d class R1
    public record struct R2(int X);           // @d class R2
    public record class R3                    // @d class R3
    {
    }
    public delegate Task Handler(int x);      // @d type Handler
    public readonly record struct R4(int X);  // @d class R4
}
`;

const PHP_CODE = code`
<p>use No\Html; function no()</p>
<?php
namespace App;

use App\Models\User;                          // @i class App\Models\User
use \App\Models\Post as P;                    // @i class App\Models\Post
use A\B, C\D;                                 // @i class A\B | class C\D
use A\{E, F as G, H\I};                       // @i class A\E | class A\F | class A\H\I
use function A\b;                             // @i member A\b
use const A\C;                                // @i member A\C
require 'a.php';                              // @i file a.php
require_once('b.php');                        // @i file b.php
include __DIR__ . '/c.php';                   // @i file /c.php
return require __DIR__.'/d.php';              // @i file /d.php
$config = include_once 'e.php';               // @i file e.php
require $path;
require 'no' . $x;
$this->require('no');
# use No\Hash;
// use No\Line; function no() {}
/* use No\Block; class No {} */
$s = "use No\\Text; function no()";
$h = <<<EOT
use No\Heredoc;
function no() {}
EOT;
$n = <<<'EOT'
class No
EOT;
$q = <<<"SQL"
trait No
SQL;

#[Attribute]
final class A extends B                       // @d class A
{
    use SomeTrait;
    public function a($x) {}                  // @d method a
    protected static function &b(): array {}  // @d method b
    abstract private function c();            // @d method c
}
interface I {}                                // @d class I
trait T {}                                    // @d class T
enum E: string {}                             // @d class E
readonly class R {}                           // @d class R
function top() {                              // @d function top
    $f = function () use ($x) {};
    $g = function ()
    use ($y) {};
    $o = new class extends Base {};
}
?>
<div>class No</div>
<?= $x ?>
`;

const SWIFT_CODE = code`
import Foundation
// func no()
/* class No /* nested */ struct No */
let s = "func no() \(x) class No"
let r = #"a "class No" b"#
let t = """
func no() {}
\( f("struct No") )
"""

public func a() {}                            // @d function a
func b<T>(_ x: T) {}                          // @d function b
func \`default\`() {}                         // @d function default
@MainActor public final class A {             // @d class A
    private(set) var x = 0
    public override func c() {}               // @d method c
    class func d() {}                         // @d method d
    static func e() {}                        // @d method e
    consuming func f() {}                     // @d method f
    init(x: Int) {}
    static func == (a: A, b: A) -> Bool { true }
    @available(*, deprecated) func g() {}     // @d method g
}
struct B {}                                   // @d class B
indirect enum C {}                            // @d class C
protocol D { func h() }                       // @d class D | method h
extension Array where Element == Int {}       // @d class Array
extension Outer.Inner: D {}                   // @d class Inner
actor E {}                                    // @d class E
typealias F = [Int]                           // @d type F
let y = x.class
`;

describe.each([
  ["Kotlin", KOTLIN, KOTLIN_CODE],
  ["Scala", SCALA, SCALA_CODE],
  ["C#", CSHARP, CSHARP_CODE],
  ["PHP", PHP, PHP_CODE],
])("%s", (_, pack: LanguagePack, text) => {
  it("finds every import, with its rule and its line", () => {
    expect(wanted(text, "i").length).toBeGreaterThan(0);
    expect(imports(pack, text)).toEqual(wanted(text, "i"));
  });

  it("finds every definition, with its kind and its line", () => {
    expect(definitions(pack, text)).toEqual(wanted(text, "d"));
  });

  it("closes every string and comment of the fixture", () => {
    expect(maskCode(pack.mask ?? {}, text)?.open).toBeNull();
  });
});

describe("Swift", () => {
  it("finds every definition, with its kind and its line, and reads no imports", () => {
    expect(definitions(SWIFT, SWIFT_CODE)).toEqual(wanted(SWIFT_CODE, "d"));
    expect(maskCode(SWIFT.mask, SWIFT_CODE)?.open).toBeNull();
    expect("imports" in SWIFT).toBe(false);
  });
});

describe("Kotlin's hints", () => {
  it("says which files start a program and which are tests", () => {
    expect(entryPointIn("src/main/kotlin/Main.kt", "fun main() {}\n")).toBe("has a main function");
    expect(entryPointIn("src/main/kotlin/App.kt", "@SpringBootApplication\nclass App\n\nfun main() {}\n")).toBe("is a Spring Boot application class");
    expect(entryPointIn("src/main/kotlin/A.kt", "// fun main()\nclass A\n")).toBeNull();
    expect(["src/test/kotlin/A.kt", "src/main/kotlin/ATest.kt", "src/main/kotlin/A.kt"].map(isTestFile)).toEqual([true, true, false]);
  });
});

describe("where an import leads", () => {
  const to = (pack: LanguagePack, files: string[], from: string, spec: string): string | null => {
    const resolver = new Resolver(files, { texts: (asked) => asked.map((f) => [f, ""] as const), names: () => ({ own: [], methods: [] }) });
    const target = resolver.from(from, pack)(spec, "name");
    return target?.kind === "one" ? target.file : null;
  };

  it("Kotlin: reads a segment in backticks as its name, and never leads to a script", () => {
    const files = ["src/main/kotlin/a/is/B.kt", "src/main/kotlin/a/Main.kt", "a/build.kts"];
    expect(to(KOTLIN, files, "src/main/kotlin/a/Main.kt", "a.`is`.B")).toBe("src/main/kotlin/a/is/B.kt");
    expect(to(KOTLIN, files, "src/main/kotlin/a/Main.kt", "a.build")).toBeNull();
  });

  it("Scala: takes _root_ and backticks out of the text", () => {
    const files = ["src/main/scala/a/type/B.scala", "src/main/scala/a/Main.scala"];
    for (const spec of ["_root_.a.`type`.B", "a.type.B"]) expect(to(SCALA, files, "src/main/scala/a/Main.scala", spec)).toBe("src/main/scala/a/type/B.scala");
  });
});

/** Imports that dp cannot settle (Wave 5b, COD-06): what the code diagram, the comparison of two versions, the coding plan, the import check and the review say when several files match an import, when a file could not be read in full, or when a limit left files out. */
import { describe, expect, it } from "vitest";
import { MAX_BYTES, type CodeSource } from "../../src/core/codeFiles.js";
import { codeDiagram, END_FILES_MAX, MAX_FILES } from "../../src/core/codeMap.js";
import { LINE_MAX } from "../../src/core/codeReader.js";
import { FOLDER_FILES_MAX, PROJECT_FILES_MAX } from "../../src/core/codeResolve.js";
import { buildPlanItems, codingPlan, planMarkdown } from "../../src/core/codingPlan.js";
import { emptySidecar } from "../../src/core/designPerspectivesFile.js";
import { parseKey } from "../../src/core/diagrams.js";
import { compareDiagram, diffModels, type Snapshot } from "../../src/core/diff.js";
import { buildIndex } from "../../src/core/modelEdits.js";
import { toWorkspace } from "../../src/core/workspace.js";
import { checkImport } from "../../src/import/checks.js";
import { reviewLevel } from "../../src/import/review.js";
import { AMBIGUOUS_MAX, CODE_COVERAGE, type DraftInfo, type ImportFile } from "../../src/shared/types.js";

type Texts = Record<string, string>;

/** Files in memory, with a count of how often they were listed. */
function memory(texts: Texts): CodeSource & { listed: number } {
  const under = (dir: string) => Object.keys(texts).filter((f) => dir === "" || f.startsWith(`${dir}/`));
  const source = {
    hasRoot: true,
    label: "memory",
    listed: 0,
    kind: (rel: string) => (Object.hasOwn(texts, rel) ? ("file" as const) : under(rel).length ? ("dir" as const) : null),
    list: (rel: string) => {
      const rest = under(rel).map((f) => (rel === "" ? f : f.slice(rel.length + 1)));
      return [...new Set(rest.map((f) => f.split("/")[0] ?? f))].sort().map((name) => ({ name, type: rest.includes(name) ? ("file" as const) : ("dir" as const) }));
    },
    files: () => {
      source.listed++;
      return Object.keys(texts).sort();
    },
    read: (rel: string) => texts[rel] ?? null,
  };
  return source;
}

/** Components, by ID, with their code paths, and the relationships between them. */
function model(components: Record<string, string[]>, relationships: [string, string][] = []): Snapshot {
  const component = ([id, paths]: [string, string[]]) => ({
    id,
    name: id.toUpperCase(),
    tags: "Element,Component",
    properties: { "dp.code.paths": JSON.stringify(paths) },
    relationships: relationships.filter(([from]) => from === id).map(([from, to]) => ({ id: `${from}--${to}`, sourceId: from, destinationId: to, description: "Uses", tags: "Relationship" })),
  });
  const container = { id: "app", name: "App", tags: "Element,Container", relationships: [], components: Object.entries(components).map(component) };
  const system = { id: "shop", name: "Shop", tags: "Element,Software System", relationships: [], containers: [container] };
  return { workspace: toWorkspace({ name: "Shop", model: { people: [], softwareSystems: [system] }, views: {} }), sidecar: emptySidecar() };
}

/** `a` imports a module that both `b` and `c` have. */
const SEVERAL: Texts = { "a/main.py": "import k.m\n", "b/k/m.py": "", "c/k/m.py": "" };
/** `a` imports the module that only `b` has. */
const ONE: Texts = { "a/main.py": "import k.m\n", "b/k/m.py": "", "c/other.py": "" };
/** `a` imports nothing. */
const NONE: Texts = { "a/main.py": "\n", "b/k/m.py": "", "c/k/m.py": "" };
/** `a` has code on a line that is not read. */
const LONG: Texts = { "a/main.py": `x = [${"1, ".repeat(LINE_MAX / 2)}]\n`, "b/k/m.py": "", "c/k/m.py": "" };
const PATHS = { a: ["a"], b: ["b"], c: ["c"] };

/** `a` imports the folder `b`, which has the files `names` and more files than an import of a folder gives lines. */
const folder = (...names: string[]): Texts => ({
  "go.mod": "module m\n",
  "a/main.go": 'package a\nimport "m/b"\n',
  ...Object.fromEntries([...Array.from({ length: FOLDER_FILES_MAX }, (_, i) => `f${i + 10}.go`), ...names].map((name) => [`b/${name}`, "package b\n"])),
});

describe("the code diagram", () => {
  const draw = (s: Snapshot, id: string, code: CodeSource) => {
    const ref = parseKey(`code-${id}`);
    if (!ref) throw new Error("not a key");
    return codeDiagram(buildIndex(s.workspace), ref, code);
  };

  it("draws no line for an import that several files match, and lists it", () => {
    const d = draw(model({ a: ["a", "b"] }), "a", memory(SEVERAL));
    expect(d.edges).toEqual([]);
    expect(d.code).toMatchObject({ ambiguous: [{ file: "a/main.py", line: 1, spec: "k.m", candidates: ["b/k/m.py", "c/k/m.py"], matches: 2 }] });
    expect(d.code).not.toHaveProperty("ambiguousMore");
    const clear = draw(model({ a: ["a", "b"] }), "a", memory(ONE));
    expect(clear.edges.map((e) => e.id)).toEqual(["file:a/main.py->b/k/m.py"]);
    expect(clear.code).not.toHaveProperty("ambiguous");
  });

  it("lists only the imports of the files it shows, not those of its neighbours", () => {
    const d = draw(model(PATHS, [["a", "b"]]), "b", memory(SEVERAL));
    expect(d.edges).toHaveLength(1);
    expect(d.code).not.toHaveProperty("ambiguous");
  });

  it("lists the first ones and counts the rest", () => {
    const n = AMBIGUOUS_MAX + 3;
    const texts: Texts = { "a/main.py": Array.from({ length: n }, (_, i) => `import k.m${i}`).join("\n") };
    for (let i = 0; i < n; i++) for (const top of ["b", "c"]) texts[`${top}/k/m${i}.py`] = "";
    const d = draw(model({ a: ["a"] }), "a", memory(texts));
    expect(d.code?.ambiguous?.map((x) => x.line)).toEqual(Array.from({ length: AMBIGUOUS_MAX }, (_, i) => i + 1));
    expect(d.code?.ambiguousMore).toBe(3);
  });

  it("lists the code folder once, and not at all when there is nothing to show", () => {
    const code = memory(ONE);
    const around = draw(
      model(PATHS, [
        ["a", "b"],
        ["c", "a"],
      ]),
      "a",
      code,
    );
    expect(around.edges.map((e) => [e.source, e.target])).toEqual([
      ["file:a/main.py", "b"],
      ["c", "a"],
    ]);
    expect(code.listed).toBe(1);
    const empty = memory(ONE);
    expect(draw(model({ a: ["gone"] }), "a", empty).code).toMatchObject({ missing: ["gone"], hasRoot: true });
    const none = { ...memory(ONE), hasRoot: false };
    expect(draw(model({ a: ["a"] }), "a", none).code).toMatchObject({ hasRoot: false });
    expect([empty.listed, none.listed]).toEqual([0, 0]);
  });
});

describe("the comparison of two versions", () => {
  const s = model({ a: ["a", "b"] });
  const imports = (before: Texts, after: Texts) =>
    diffModels(s, s, "main", { before: memory(before), after: memory(after) }).code.flatMap((c) => c.imports.map((i) => `${i.change} ${i.from} ${i.to}`));
  const lines = (before: Texts, after: Texts) => {
    const code = { before: memory(before), after: memory(after) };
    const d = compareDiagram(s, s, "code-a", diffModels(s, s, "main", code), code.after, code.before);
    if (!d) throw new Error("no diagram");
    return d.edges.map((e) => `${e.id}${e.change ? ` ${e.change}` : ""}${e.ghost ? " (ghost)" : ""}`);
  };

  it("an import that came or went is reported", () => {
    expect(imports(NONE, ONE)).toEqual(["added a/main.py b/k/m.py"]);
    expect(lines(NONE, ONE)).toEqual(["file:a/main.py->b/k/m.py added"]);
    expect(imports(ONE, NONE)).toEqual(["removed a/main.py b/k/m.py"]);
    expect(lines(ONE, NONE)).toEqual(["file:a/main.py->b/k/m.py removed (ghost)"]);
  });

  it("an import that is unclear on one side is neither added nor removed", () => {
    // In the last one the import may stand in the line that is not read: its text does.
    for (const unclear of [SEVERAL, { ...LONG, "a/main.py": `k.m ${LONG["a/main.py"]}` }]) {
      expect(imports(unclear, ONE)).toEqual([]);
      expect(lines(unclear, ONE)).toEqual(["file:a/main.py->b/k/m.py"]);
      expect(imports(ONE, unclear)).toEqual([]);
      expect(lines(ONE, unclear)).toEqual([]);
    }
  });

  it("a limit that left other imports of the file open does not hide one that came or went", () => {
    // A long line that does not hold the import.
    expect(imports(LONG, ONE)).toEqual(["added a/main.py b/k/m.py"]);
    expect(imports(ONE, LONG)).toEqual(["removed a/main.py b/k/m.py"]);
    // More project files than dp reads: any import that matches nothing could lead to one of them, a library too.
    const net = (...uses: string[]): Texts => ({
      ...Object.fromEntries(Array.from({ length: PROJECT_FILES_MAX + 1 }, (_, i) => [`p${1000 + i}/P${1000 + i}.csproj`, "<Project/>"])),
      "a/Main.cs": `${["System", ...uses].map((u) => `using ${u};`).join("\n")}\nclass Main { }\n`,
      "b/Bank/Rates/Rates.cs": "namespace Bank.Rates;\nclass Rates { }\n",
    });
    const line = "file:a/Main.cs->b/Bank/Rates/Rates.cs";
    expect(imports(net(), net("Bank.Rates"))).toEqual(["added a/Main.cs b/Bank/Rates/Rates.cs"]);
    expect(lines(net(), net("Bank.Rates"))).toEqual([`${line} added`]);
    expect(imports(net("Bank.Rates"), net())).toEqual(["removed a/Main.cs b/Bank/Rates/Rates.cs"]);
    expect(lines(net("Bank.Rates"), net())).toEqual([`${line} removed (ghost)`]);
    // The same import in both, where one version cannot say where it leads: no difference.
    const without = net("Bank.Rates");
    delete without["b/Bank/Rates/Rates.cs"];
    expect(imports({ ...without, "b/other.cs": "" }, net("Bank.Rates"))).toEqual([]);
  });

  it("an import of a folder that a new file pushed out of the drawn ones is no difference", () => {
    // `b/z.go` has a line in the first version. In the second, `b/a.go` takes its place.
    const before = folder("z.go");
    delete before["b/f10.go"];
    const after = { ...before, "b/a.go": "package b\n" };
    expect(imports(before, after)).toEqual(["added a/main.go b/a.go"]);
    expect(imports(after, before)).toEqual(["removed a/main.go b/a.go"]);
    expect(lines(before, after).filter((l) => / /.test(l))).toEqual(["file:a/main.go->b/a.go added"]);
    expect(lines(after, before).filter((l) => / /.test(l))).toEqual(["file:a/main.go->b/a.go removed (ghost)"]);
  });

  it("the imports of a file that only one version has are reported with the file", () => {
    const without: Texts = { "b/k/m.py": "", "c/other.py": "" };
    expect(imports(without, ONE)).toEqual(["added a/main.py b/k/m.py"]);
    expect(lines(without, ONE)).toEqual(["file:a/main.py->b/k/m.py added"]);
    expect(imports(ONE, without)).toEqual(["removed a/main.py b/k/m.py"]);
    expect(lines(ONE, without)).toEqual(["file:a/main.py->b/k/m.py removed (ghost)"]);
  });
});

describe("how the comparison reads the files both versions have", () => {
  it("in one batch each, and alone only a file over the limit, whose first part still counts", () => {
    const big = (last: string) => `${"x".repeat(MAX_BYTES - 1)}${last}and more`;
    const before: Texts = { "a/same.py": "1", "a/other.py": "1", "a/big.py": big("1"), "a/big-same.py": big("1") };
    const after: Texts = { ...before, "a/other.py": "2", "a/big.py": big("2") };
    /** A source with a batch read, counting the files read alone. */
    const batched = (texts: Texts) => {
      const inner = memory(texts);
      const alone: string[] = [];
      return Object.assign(inner, {
        alone,
        read: (rel: string) => {
          alone.push(rel);
          return texts[rel]?.slice(0, MAX_BYTES) ?? null;
        },
        readMany: (rels: readonly string[]) => rels.map((rel): [string, string | null] => [rel, (texts[rel]?.length ?? 0) > MAX_BYTES ? null : (texts[rel] ?? null)]),
      });
    };
    const s = model({ a: ["a"] });
    const code = { before: batched(before), after: batched(after) };
    expect(diffModels(s, s, "main", code).code.map((c) => c.files)).toEqual([
      [
        { path: "a/big.py", change: "changed" },
        { path: "a/other.py", change: "changed" },
      ],
    ]);
    for (const version of [code.before, code.after]) expect([...new Set(version.alone)].sort()).toEqual(["a/big-same.py", "a/big.py"]);
  });
});

describe("the coding plan", () => {
  const info: DraftInfo = { id: "d", title: "Draft", description: "", created: "2026-12-22", behind: 0, branch: "", link: "", plannedFiles: 0 };
  const linked = model(PATHS, [["a", "b"]]);
  const apart = model(PATHS);
  const plan = (before: Snapshot, after: Snapshot, code: CodeSource) => codingPlan(info, buildPlanItems(before, after, diffModels(before, after, "base"), null), code);
  const connection = (before: Snapshot, after: Snapshot, texts: Texts) => {
    const item = plan(before, after, memory(texts)).items.find((i) => i.kind === "connect" || i.kind === "disconnect");
    return item && [item.status, item.evidence];
  };
  const byHand = (why: string) => ["manual", `Check by hand: dp cannot tell whether the source's files import the destination's files (${why}).`];

  it("a connection to make: done, open, or to check by hand with the reason", () => {
    expect(connection(apart, linked, ONE)).toEqual(["done", "a/main.py imports b/k/m.py"]);
    expect(connection(apart, linked, NONE)).toEqual(["open", "No import from the source's files to the destination's files yet"]);
    expect(connection(apart, linked, SEVERAL)).toEqual(byHand("an import in a/main.py, line 1, matches 2 files"));
    expect(connection(apart, linked, LONG)).toEqual(byHand("a/main.py: it has more imports than dp reads, or code on a very long line"));
    expect(connection(apart, linked, { "a/main.swift": "import B", "b/k/m.py": "" })?.[0]).toBe("manual");
    // No code at one end yet: there is nothing that could be unclear.
    expect(connection(apart, linked, { "a/main.py": "import k.m" })?.[0]).toBe("open");
  });

  it("a connection to take away: never done when dp cannot tell", () => {
    expect(connection(linked, apart, NONE)).toEqual(["done", "No imports left"]);
    expect(connection(linked, apart, ONE)).toEqual(["open", "Still imported: a/main.py → b/k/m.py"]);
    expect(connection(linked, apart, SEVERAL)).toEqual(byHand("an import in a/main.py, line 1, matches 2 files"));
    expect(connection(linked, apart, LONG)).toEqual(byHand("a/main.py: it has more imports than dp reads, or code on a very long line"));
    expect(connection(linked, apart, { "b/k/m.py": "" })?.[0]).toBe("done");
  });

  it("an import of a folder counts for each of its files, whatever number it has", () => {
    const ends = { a: ["a"], b: ["b/z.go"], c: ["c"] };
    const texts = folder("z.go");
    expect(connection(model(ends), model(ends, [["a", "b"]]), texts)).toEqual(["done", "a/main.go imports b/z.go"]);
    expect(connection(model(ends, [["a", "b"]]), model(ends), texts)).toEqual(["open", "Still imported: a/main.go → b/z.go"]);
    expect(connection(model(ends, [["a", "c"]]), model(ends), { ...texts, "c/one.go": "package c\n" })).toEqual(["done", "No imports left"]);
  });

  it("looks at every file of an end, not only at those a diagram shows", () => {
    const pad: Texts = {};
    for (let i = 100; i < 200; i++) for (const top of ["a", "b"]) pad[`${top}/f${i}.py`] = "";
    const texts: Texts = { ...pad, "a/z.py": "import b.z\n", "b/z.py": "" };
    expect(connection(apart, linked, texts)).toEqual(["done", "a/z.py imports b/z.py"]);
    expect(connection(linked, apart, texts)).toEqual(["open", "Still imported: a/z.py → b/z.py"]);
    expect(connection(linked, apart, { ...texts, "a/z.py": "" })).toEqual(["done", "No imports left"]);
  });

  it("says so when an end has more files than are looked at and none was found", () => {
    const many = (top: string, n = 5000): Texts => Object.fromEntries(Array.from({ length: n }, (_, i) => [`${top}/f${10_000 + i}.py`, ""]));
    const ends: [string, Texts][] = [
      ["source", { ...many("a"), "a/z.py": "import b.z\n", "b/z.py": "" }],
      ["destination", { "a/z.py": "import b.z\n", ...many("b"), "b/z.py": "" }],
    ];
    for (const [end, texts] of ends) {
      const why = `only the first 5,000 files of the ${end} were looked at`;
      expect(connection(apart, linked, texts)).toEqual(byHand(why));
      expect(connection(linked, apart, texts)).toEqual(byHand(why));
      // An import that was found settles it.
      expect(connection(apart, linked, { ...texts, "a/a.py": "import b.b\n", "b/b.py": "" })).toEqual(["done", "a/a.py imports b/b.py"]);
    }
    expect(connection(linked, apart, { ...many("a"), "b/z.py": "" })).toEqual(["done", "No imports left"]);
  });

  it("the code of the source can be inside the code of the destination", () => {
    const inside = { a: ["b/in"], b: ["b"], c: ["c"] };
    const to = (text: string): Texts => ({ "b/in/main.py": text, "b/k.py": "", "c/k.py": "" });
    const made = (text: string) => connection(model(inside), model(inside, [["a", "b"]]), to(text));
    const removed = (text: string) => connection(model(inside, [["a", "b"]]), model(inside), to(text));
    expect(made("import b.k\n")).toEqual(["done", "b/in/main.py imports b/k.py"]);
    expect(removed("import b.k\n")).toEqual(["open", "Still imported: b/in/main.py → b/k.py"]);
    expect(made("import c.k\n")).toEqual(["open", "No import from the source's files to the destination's files yet"]);
    expect(removed("import c.k\n")).toEqual(["done", "No imports left"]);
  });

  it("says once how imports are found, prints the reason, and lists the code once", () => {
    const code = memory(SEVERAL);
    const p = plan(
      model(PATHS, [["b", "c"]]),
      model(PATHS, [
        ["a", "b"],
        ["a", "c"],
      ]),
      code,
    );
    expect(p.items.filter((i) => i.auto).map((i) => i.status)).toEqual(["manual", "manual", "done"]);
    const text = planMarkdown(p);
    expect(text.split(CODE_COVERAGE)).toHaveLength(2);
    expect(text.split("  - _Check by hand: dp cannot tell")).toHaveLength(3);
    expect(code.listed).toBe(1);
    // No connection that dp checks: nothing to say about imports.
    expect(planMarkdown(plan(apart, model({ ...PATHS, d: ["d"] }), memory(SEVERAL)))).not.toContain(CODE_COVERAGE);
  });
});

describe("the check of an import file", () => {
  const file = (relationships: [string, string][], ids = Object.keys(PATHS)): ImportFile => ({
    schemaVersion: 1,
    level: "c3",
    objects: ids.map((id) => ({ id: `new-${id}`, type: "component" as const, name: `New ${id}`, parent: "app", codePaths: [id] })),
    relationships: relationships.map(([a, b]) => ({ source: `new-${a}`, target: `new-${b}`, description: "Calls" })),
  });
  const warnings = (f: ImportFile, code: CodeSource) => checkImport(f, model({}), code).warnings.map((w) => w.message);

  it("no warning about a relationship whose import dp cannot tell", () => {
    expect(warnings(file([["a", "b"]]), memory(NONE))).toEqual(['No import from the code of "New a" to the code of "New b" was found; check the relationship and its direction.']);
    for (const unclear of [SEVERAL, LONG]) expect(warnings(file([["a", "b"]]), memory(unclear))).toEqual([]);
  });

  it("a component of more than 60 files is looked at whole", () => {
    // The import stands in the file that comes last.
    const many = (text: string): Texts => ({ ...Object.fromEntries(Array.from({ length: MAX_FILES + 5 }, (_, i) => [`a/f${i + 100}.py`, ""])), "a/z.py": text, "b/k/m.py": "" });
    expect(warnings(file([["a", "b"]], ["a", "b"]), memory(many("import k.m\n")))).toEqual([]);
    expect(warnings(file([["a", "b"]], ["a", "b"]), memory(many("\n")))).toHaveLength(1);
  });

  it("an import of a folder counts for a file of it that has no line", () => {
    const f = file([["a", "b"]], ["a", "b"]);
    f.objects = f.objects?.map((o) => (o.id === "new-b" ? { ...o, codePaths: ["b/z.go"] } : o));
    expect(warnings(f, memory(folder("z.go")))).toEqual([]);
  });

  it("an import that names a folder is one import, whatever number of files the folder has", () => {
    const code = memory({ "go.mod": "module m\n", "a/main.go": 'package a\nimport "m/b"\n', "b/one.go": "package b\n", "b/two.go": "package b\n", "b/three.go": "package b\n" });
    expect(warnings(file([], ["a", "b"]), code)).toEqual(['The code of "New a" imports the code of "New b" (1 import), but there is no relationship from "New a" to "New b".']);
    expect(code.listed).toBe(1);
  });
});

describe("the review level", () => {
  it("makes no check of an import that dp cannot tell", () => {
    const edge = { source: "a", target: "b", sourcePaths: ["a"], targetPaths: ["b"] };
    const checks = (texts: Texts) =>
      reviewLevel({ kind: "relationship", name: "Uses", evidence: [], codePaths: [], edge }, null, memory(texts))
        .checks.filter((c) => c.rule === "import-edge")
        .map((c) => c.ok);
    expect(checks(ONE)).toEqual([true]);
    expect(checks(NONE)).toEqual([false]);
    for (const unclear of [SEVERAL, LONG]) expect(checks(unclear)).toEqual([]);
  });

  it("looks at every file of a component up to 5,000; past that, no import found is no check", () => {
    const edge = { source: "a", target: "b", sourcePaths: ["a"], targetPaths: ["b"] };
    const checks = (n: number, text: string) => {
      const texts: Texts = { ...Object.fromEntries(Array.from({ length: n - 1 }, (_, i) => [`a/f${i + 10_000}.py`, ""])), "a/z.py": text, "b/k/m.py": "" };
      return reviewLevel({ kind: "relationship", name: "Uses", evidence: [], codePaths: [], edge }, null, memory(texts)).checks.flatMap((c) => (c.rule === "import-edge" ? [c.ok] : []));
    };
    expect(checks(MAX_FILES + 5, "import k.m\n")).toEqual([true]);
    expect(checks(END_FILES_MAX, "\n")).toEqual([false]);
    expect(checks(END_FILES_MAX + 1, "\n")).toEqual([]);
  });

  it("counts an import of a folder for a file of it that has no line", () => {
    const edge = { source: "a", target: "b", sourcePaths: ["a"], targetPaths: ["b/z.go"] };
    const { checks } = reviewLevel({ kind: "relationship", name: "Uses", evidence: [], codePaths: [], edge }, null, memory(folder("z.go")));
    expect(checks.find((c) => c.rule === "import-edge")?.ok).toBe(true);
  });
});

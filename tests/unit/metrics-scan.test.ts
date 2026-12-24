/** The figures of the code scan (Wave 7): files per root and folder, who imports whom, and nothing of what the intake closes. */

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { DiskCode } from "../../src/core/codeFiles.js";
import { defaultIntake } from "../../src/import/intake.js";
import { openOnly } from "../../src/import/openOnly.js";
import { scanRepo, type Evidence } from "../../src/import/scan.js";
import { scanMetrics, TooManyFolders } from "../../src/import/scanMetrics.js";
import { tmpDir } from "./helpers.js";
import { scaleFactor } from "./largeModel.js";

function code(): string {
  const dir = tmpDir();
  const put = (rel: string, text: string) => {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), text);
  };
  put("app/package.json", '{"name":"app","main":"index.js"}');
  put("app/index.ts", "export const top = 1;\n");
  for (const n of [1, 2, 3]) put(`app/a/f${n}.ts`, 'import { b } from "../b/f1.js";\nexport const a = b;\n');
  for (const n of [1, 2, 3]) put(`app/b/f${n}.ts`, 'import { a } from "../a/f1.js";\nexport const b = a;\n');
  put("app/a/tests/x.test.ts", "export const x = 1;\n");
  return dir;
}

describe("scanMetrics", () => {
  const evidence = scanRepo(new DiskCode(code()), defaultIntake());

  it("counts each file once, in a folder or elsewhere, and finds the cycle", () => {
    const [app] = scanMetrics(evidence).containers;
    expect(app).toMatchObject({ root: "app", names: [], files: 8, ca: 0, ce: 0, instability: null, cycle: [] });
    expect(app!.folders.map((f) => [f.path, f.files, f.ca, f.ce, f.instability, f.cycle])).toEqual([
      ["app/a", 3, 1, 1, 0.5, ["app/a", "app/b"]],
      ["app/b", 3, 1, 1, 0.5, ["app/a", "app/b"]],
    ]);
    const sum = (k: "files" | "bytes") => app!.folders.reduce((n, f) => n + f[k], app!.elsewhere[k]);
    expect([sum("files"), sum("bytes")]).toEqual([app!.files, app!.bytes]);
    expect(app!.languages).toEqual([{ language: "TypeScript", files: 8 }]);
  });

  it("shows nothing of a path closed after the scan", () => {
    const intake = { ...defaultIntake(), mustNotOpen: ["app/b/**", "app/b"] };
    const out = scanMetrics(openOnly(evidence, intake));
    expect(JSON.stringify(out)).not.toContain("app/b");
    expect(out.containers[0]!.files).toBe(5);
  });

  it("does not crash on a scan without the later lists", () => {
    const old = { ...evidence, inputs: undefined, composeParts: undefined };
    expect(scanMetrics(old).containers).toEqual([]);
  });
});

/** Two roots that import each other, a root inside a root, Swift (whose imports dp does not read), a tests folder, a compose file and files outside every root. */
function shop(): string {
  const dir = tmpDir();
  const put = (rel: string, text: string) => {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), text);
  };
  put("docker-compose.yml", "services:\n  backend:\n    build: ./api\n  db:\n    image: postgres:16\n");
  put("api/package.json", '{"name":"api","main":"index.js"}');
  put("web/package.json", '{"name":"web","main":"index.js"}');
  for (const n of [1, 2]) put(`api/routes/r${n}.ts`, 'import { p } from "../../web/pages/p1.js";\nexport const r = p;\n');
  for (const n of [1, 2]) put(`web/pages/p${n}.ts`, 'import { r } from "../../api/routes/r1.js";\nexport const p = r;\n');
  put("api/routes/tests/a.test.ts", "export const t = 1;\n");
  put("api/routes/tests/b.test.ts", "export const t = 2;\n");
  put("api/plugin/package.json", '{"name":"plugin","main":"index.js"}');
  for (const n of [1, 2]) put(`api/plugin/core/c${n}.ts`, "export const c = 1;\n");
  put("ios/package.json", '{"name":"ios","main":"index.js"}');
  for (const n of [1, 2]) put(`ios/views/V${n}.swift`, "import Foundation\nstruct V {}\n");
  put("scripts/seed.ts", "export const seed = 1;\n");
  put("top.ts", "export const top = 1;\n");
  return dir;
}

describe("scanMetrics of several containers", () => {
  const code = new DiskCode(shop());
  const evidence = scanRepo(code, defaultIntake());
  const out = scanMetrics(evidence);
  const roots = new Map(out.containers.map((c) => [c.root, c]));
  const folder = (root: string, p: string) => roots.get(root)!.folders.find((f) => f.path === p)!;
  const sources = evidence.facts.filter((f) => f.kind === "source-file");

  it("counts the coupling of two roots that import each other, and of their folders", () => {
    for (const r of ["api", "web"]) expect(roots.get(r)).toMatchObject({ ca: 1, ce: 1, instability: 0.5, cycle: ["api", "web"] });
    expect(folder("api", "api/routes")).toMatchObject({ ca: 1, ce: 1, instability: 0.5, cycle: ["api/routes", "web/pages"] });
    expect(folder("web", "web/pages")).toMatchObject({ ca: 1, ce: 1, cycle: ["api/routes", "web/pages"] });
  });

  it("adds up: folders and elsewhere to the root, roots and outside to every source file", () => {
    for (const c of out.containers) {
      for (const k of ["files", "bytes"] as const)
        expect(
          c.folders.reduce((n, f) => n + f[k], c.elsewhere[k]),
          `${c.root} ${k}`,
        ).toBe(c[k]);
    }
    const bytes = sources.reduce((n, f) => n + Number(/^(\d+) bytes/.exec(f.detail!)![1]), 0);
    expect(out.containers.reduce((n, c) => n + c.files, out.outside.files)).toBe(sources.length);
    expect(out.containers.reduce((n, c) => n + c.bytes, out.outside.bytes)).toBe(bytes);
    expect(bytes).toBeGreaterThan(0);
  });

  it("counts a file for the nearest root, and one outside every root in none", () => {
    expect(roots.get("api/plugin")).toMatchObject({ files: 2 });
    expect(roots.get("api/plugin")!.folders.map((f) => f.path)).toEqual(["api/plugin/core"]);
    expect(roots.get("api")!.folders.map((f) => f.path)).toEqual(["api/routes"]);
    expect(roots.get("api")!.files).toBe(4);
    expect(out.outside.files).toBe(2);
  });

  it("counts a tests folder inside a component folder elsewhere", () => {
    expect(folder("api", "api/routes").files).toBe(2);
    expect(roots.get("api")!.elsewhere.files).toBe(2);
  });

  it("gives null, not 0, where dp reads the imports of no file", () => {
    expect(roots.get("ios")).toMatchObject({ files: 2, ca: null, ce: null, instability: null, cycle: [] });
    expect(folder("ios", "ios/views")).toMatchObject({ ca: null, ce: null, instability: null });
    expect(roots.get("api/plugin")).toMatchObject({ ca: 0, ce: 0, instability: null });
    expect(out.importsNotRead).toEqual({ Swift: 2 });
  });

  it("gives null, not 0, where every file was too large to read, or its imports could not be read", () => {
    const pages = ["web/pages/p1.ts", "web/pages/p2.ts"];
    const web = { ca: null, ce: null, instability: null };
    for (const ev of [
      { ...evidence, imports: [], limits: pages.map((path) => ({ kind: "file-too-large", path, detail: "over the limit" })) },
      { ...evidence, imports: [], notParsed: pages.map((path) => ({ path, reason: "imports not read: too large" })) },
      // Past the listed limits only the size tells.
      { ...evidence, imports: [], facts: evidence.facts.map((f) => (pages.includes(f.path) ? { ...f, detail: "900000 bytes; typescript" } : f)) },
    ]) {
      const r = scanMetrics(ev, 512_000);
      const root = r.containers.find((c) => c.root === "web")!;
      expect(root).toMatchObject(web);
      expect(root.folders[0]).toMatchObject(web);
      expect(r.importsNotRead).toEqual({ Swift: 2, TypeScript: 2 });
    }
  });

  it("gives null to a root with no listed folder, because an import is recorded between listed folders only", () => {
    const flat = { ...evidence, facts: evidence.facts.filter((f) => f.path !== "web/pages"), imports: [] };
    expect(scanMetrics(flat).containers.find((c) => c.root === "web")).toMatchObject({ files: 2, folders: [], ca: null, ce: null, instability: null });
  });

  it("counts the files whose imports are not read from the open files, so none of a closed folder", () => {
    const closed = scanMetrics(openOnly(evidence, { ...defaultIntake(), mustNotOpen: ["ios"] }));
    expect(closed.importsNotRead).toEqual({});
    expect(JSON.stringify(closed)).not.toContain("ios");
  });

  it("counts a file whose imports could not be read, once, and not other notes about a file", () => {
    const noted = (reason: string) => ({ ...evidence, notParsed: [...evidence.notParsed, { path: "web/pages/p1.ts", reason }] });
    expect(scanMetrics(noted("imports not read: too large")).importsNotRead).toEqual({ Swift: 2, TypeScript: 1 });
    expect(scanMetrics(noted("too large to read")).importsNotRead).toEqual({ Swift: 2 });
    const closed = { ...defaultIntake(), mustNotOpen: ["web"] };
    expect(scanMetrics(openOnly(noted("imports not read: too large"), closed)).importsNotRead).toEqual({ Swift: 2 });
  });

  it("does not say that a candidate has no source files when they are only outside the scan's roots, or can be anywhere", () => {
    const dir = tmpDir();
    const put = (rel: string, text: string) => {
      fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
      fs.writeFileSync(path.join(dir, rel), text);
    };
    for (const name of ["a", "b"]) {
      put(`${name}/Dockerfile`, "FROM node:22\n");
      for (const n of [1, 2]) put(`${name}/src/f${n}.ts`, "export const x = 1;\n");
    }
    put("empty/Dockerfile", "FROM nginx\n");
    put(
      "k8s/orders.yaml",
      "apiVersion: apps/v1\nkind: Deployment\nmetadata:\n  name: orders-api\nspec:\n  template:\n    spec:\n      containers:\n        - name: o\n          image: acme/orders:1\n",
    );
    // Once `a` is in the model with its code path, the roots are the model's code paths alone.
    const of = scanRepo(new DiskCode(dir), defaultIntake(), { containerRoots: ["a"] });
    expect(of.facts.filter((f) => f.level === "c2").map((f) => f.name)).toEqual(expect.arrayContaining(["a", "b", "empty", "orders-api"]));
    const out = scanMetrics(of);
    expect(out.outside.files).toBe(2);
    expect(out.withoutCode).toEqual(["empty"]);
  });

  it("names a database image as without code, and not a service that is built from a folder", () => {
    expect(out.withoutCode).toEqual(["db"]);
    expect(roots.get("api")!.names).toContain("backend");
    // A candidate named after its folder is not repeated beside it.
    expect(roots.get("api")!.names).not.toContain("api");
  });
});

/** Evidence by hand: one root "app" with `n` component folders that import each other in a ring, a source file in each. */
function ring(n: number): Evidence {
  const name = (i: number) => `app/d${String(i).padStart(5, "0")}`;
  const facts = Array.from({ length: n }, (_, i) => [
    { id: `component-dir:${name(i)}`, level: "c3" as const, kind: "component-dir", name: name(i), path: name(i) },
    { id: `source-file:${name(i)}/f.ts`, level: "c4" as const, kind: "source-file", name: "f.ts", path: `${name(i)}/f.ts`, detail: "10 bytes; typescript" },
  ]).flat();
  const base = scanRepo(new DiskCode(tmpDir()), defaultIntake());
  return { ...base, facts, imports: Array.from({ length: n }, (_, i): [string, string, number] => [name(i), name((i + 1) % n), 1]), inputs: { base: "", roots: ["app"], addBack: [] } };
}

describe("a long cycle of folders", () => {
  it("names the first 20 members, sorted, and says how many there are", () => {
    const folders = scanMetrics(ring(50)).containers[0]!.folders;
    const first = Array.from({ length: 20 }, (_, i) => `app/d${String(i).padStart(5, "0")}`);
    expect(folders).toHaveLength(50);
    for (const f of folders) expect([f.cycleSize, f.cycle]).toEqual([50, first]);
  });

  it("says size 0 for a folder in no cycle", () => {
    const open = ring(3);
    open.imports.pop();
    for (const f of scanMetrics(open).containers[0]!.folders) expect([f.cycleSize, f.cycle]).toEqual([0, []]);
  });

  it("stays small and quick for a ring of 5,000 folders", () => {
    const big = ring(5_000);
    const t = performance.now();
    const text = JSON.stringify(scanMetrics(big));
    expect(performance.now() - t).toBeLessThan(2_000 * scaleFactor);
    expect(text.length).toBeLessThan(3_000_000);
  }, 60_000);
});

describe("evidence from a file nobody checked", () => {
  const deep = (n: number) => Array.from({ length: n }, () => "a").join("/");
  const file = (p: string) => ({ id: `source-file:${p}`, level: "c4" as const, kind: "source-file", name: "x.ts", path: p, detail: "5 bytes; typescript" });
  const folder = (p: string) => ({ id: `component-dir:${p}`, level: "c3" as const, kind: "component-dir", name: p, path: p });
  const tooLong = `app/${deep(3_000)}/x.ts`;
  const odd = [
    file("/etc/x.ts"),
    file("../../x.ts"),
    file("../.."),
    file("//x.ts"),
    file(`app/${deep(2_000)}/x.ts`),
    folder(`app/${deep(1_999)}`),
    folder("/etc"),
    file(tooLong),
    folder(`app/${deep(3_000)}`),
  ];

  it.each([
    ["nothing closed", defaultIntake()],
    ["a folder closed", { ...defaultIntake(), mustNotOpen: ["secret/**"] }],
  ])("neither throws nor hangs, with %s, and leaves out a path longer than 4,096 characters", (_name, intake) => {
    expect(tooLong.length).toBeGreaterThan(4_096);
    const base = ring(2);
    const crafted: Evidence = {
      ...base,
      facts: [...base.facts, ...odd],
      imports: [...base.imports, ["/etc", "app/d00000", 1], ["..", "/", 1]],
      inputs: { base: "", roots: ["app", "/", "..", deep(3_000)], addBack: ["/", "..", "", deep(3_000)] },
    };
    const t = performance.now();
    const out = scanMetrics(openOnly(crafted, intake));
    expect(performance.now() - t).toBeLessThan(2_000 * scaleFactor);
    const counted = out.containers.reduce((n, c) => n + c.files, out.outside.files);
    // The two files of the ring and the five odd ones of a path that dp can read; the one that is too long is not there.
    expect(counted).toBe(7);
    expect(JSON.stringify(out)).not.toContain(deep(3_000));
  });

  it("gives up on thousands of paths that are thousands of folders deep, and not on a large scan", () => {
    const at = (facts: Evidence["facts"]): Evidence => ({ ...ring(2), facts, imports: [], inputs: { base: "", roots: ["."], addBack: [] } });
    const t = performance.now();
    expect(() => scanMetrics(at(Array.from({ length: 3_000 }, (_, i) => file(`${i}/${deep(2_000)}/x.ts`))))).toThrow(TooManyFolders);
    expect(performance.now() - t).toBeLessThan(3_000 * scaleFactor);
    // 100,000 files in as many folders, eight deep, with the names of a real codebase.
    const large = Array.from({ length: 100_000 }, (_, i) => file(`services/region-${i % 10}/team-${i % 100}/service-${i % 1_000}/src/main/feature-${i % 10_000}/part-${i}/x.ts`));
    expect(scanMetrics(at(large)).containers[0]!.files).toBe(100_000);
  });
});

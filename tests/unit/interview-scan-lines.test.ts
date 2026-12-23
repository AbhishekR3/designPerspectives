/** Wave 15a, after the reviews: what the scan keeps of single imports and of Kubernetes files: the text of an import as it stands in its line, the imports of files in no component folder, the image of a workload, more names of left-out folders, and a base that other repositories do not change. */

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { DiskCode } from "../../src/core/codeFiles.js";
import { defaultIntake } from "../../src/import/intake.js";
import { openOnly } from "../../src/import/openOnly.js";
import { additionsOf, readEvidence, scanInputs, scanRepo, skippedName, writeEvidence, type Evidence, type ScanOptions } from "../../src/import/scan.js";
import { tmpDir } from "./helpers.js";
import { scaleFactor } from "./largeModel.js";

function repo(files: Record<string, string>): string {
  const dir = tmpDir();
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), text);
  }
  return dir;
}
const scan = (files: Record<string, string>, options: ScanOptions = {}): Evidence => scanRepo(new DiskCode(repo(files)), defaultIntake(), options);
const more = (files: Record<string, string>, options?: ScanOptions) => additionsOf(scan(files, options));
/** Two source files in each folder. */
const two = (...dirs: string[]) => Object.fromEntries(dirs.flatMap((d) => ["a", "b"].map((n) => [`${d}/${n}.py`, "x = 1\n"])));

/** Built from parts, so that no secret scanner stops at this file. */
const TOKEN = ["ghp", "Ab3dEf6hIj9kLm2nOp5qRs8tUv1wXy4zAb7d"].join("_");

describe("the text of an import", () => {
  /** The quote of the first import from `src/a` to `src/b`, and the line it is said to stand in. */
  const quoted = (ext: string, line: string, files: Record<string, string> = {}) => {
    const all = { [`src/a/one.${ext}`]: line, [`src/a/two.${ext}`]: "", [`src/b/one.${ext}`]: "", [`src/b/two.${ext}`]: "", ...files };
    const at = more(all, { containerRoots: ["src"] }).importExamples.find(([from, to]) => from === "src/a" && to === "src/b");
    return at && { spec: at[4], line: all[at[2]]!.split("\n")[at[3] - 1]! };
  };
  it.each([
    ["ts", 'import { x } from "../b/one.js";', "../b/one.js"],
    ["ts", 'import type { X } from "../b/one";\n', "../b/one"],
    ["js", "const x = require('../b/one');", "../b/one"],
    ["ts", 'const x = await import("../b/one.js");', "../b/one.js"],
    ["py", "from ..b.one import x", "..b.one"],
    // A name of a list stands in its line without the start it shares.
    ["py", "from ..b import one", "one"],
    ["py", "from ..b import (\n    two,\n)", "two"],
    ["py", "from .. import b", "b"],
    ["rb", 'require_relative "../b/one"', "../b/one"],
  ])("%s: %s", (ext, line, spec) => {
    const found = quoted(ext, line, spec === "b" ? { "src/b/__init__.py": "" } : {});
    expect(found?.spec).toBe(spec);
    expect(found?.line).toContain(spec);
  });
  it("is left out when it looks like a secret or an address, and the line stays", () => {
    const at = scan({ ...two("a", "b"), "a/x.ts": `import x from "../b/${TOKEN}.js";\n`, [`b/${TOKEN}.ts`]: "" });
    expect(additionsOf(at).importExamples).toEqual([["a", "b", "a/x.ts", 1]]);
  });
  it("is that of the folder an import leads up to", () => {
    // "src" does not stand in the line, so it could never be found there again.
    const at = more({ "src/cli.ts": "", "src/run.ts": "", "src/help/a.ts": "\nimport { program } from '../cli.js';\n", "src/help/b.ts": "" });
    expect(at.importExamples).toEqual([["src/help", "src", "src/help/a.ts", 2, "../cli.js"]]);
  });
});

describe("imports of files in no component folder", () => {
  const imports = (files: Record<string, string>, options?: ScanOptions) => more(files, options).fileImports;
  it("tell which file leads to which, once for each pair, at the first line", () => {
    expect(
      imports({
        "main.py": "import os\nimport rates\nfrom orders import a\nfrom orders import b\n",
        "rates.py": "from orders import a\n",
        ...two("orders", "billing"),
        "orders/a.py": "import rates\nfrom billing import a\n",
        "orders/b.py": "import rates\n",
      }),
    ).toEqual([
      ["main.py", "orders", "main.py", 3, "a"],
      ["main.py", "rates.py", "main.py", 2, "rates"],
      ["orders", "rates.py", "orders/a.py", 1, "rates"],
      ["rates.py", "orders", "rates.py", 1, "a"],
    ]);
  });
  it("say nothing of tests, and nothing of what the walk left out", () => {
    const ev = scan({ "main.py": "import rates\n", "rates.py": "", "test_main.py": "import main\n", "tests/test_x.py": "import rates\n", "vendor/x.py": "import rates\n" });
    expect(additionsOf(ev).fileImports).toEqual([["main.py", "rates.py", "main.py", 1, "rates"]]);
  });
  it("stay inside one container: its root, or all the code paths of one that is on main", () => {
    const files = { "api/main.py": "import shared.db\nimport web.page\n", "web/page.py": "", "shared/db.py": "", "top.py": "import web.page\n" };
    const ends = (options: ScanOptions) => imports(files, options).map(([from, to]) => `${from} ${to}`);
    expect(ends({ containerRoots: ["api", "web", "shared"] })).toEqual([]);
    expect(ends({ containerRoots: ["api", "shared", "web"], containers: [["api", "shared"], ["web"]] })).toEqual(["api/main.py shared/db.py"]);
    // A code path can be a file, and the longest one above a file decides.
    expect(ends({ containerRoots: ["", "web", "top.py"], containers: [[""], ["web", "top.py"]] })).toEqual(["api/main.py shared/db.py", "top.py web/page.py"]);
    expect(ends({})).toEqual(["api/main.py shared/db.py", "api/main.py web/page.py", "top.py web/page.py"]);
  });
  it("leave the edges between component folders, and what is told of their imports, as they were", () => {
    const files = { ...two("orders", "billing"), "orders/a.py": "from billing import a\nimport thing\n", "main.py": "import thing\n", "p/thing.py": "", "q/thing.py": "" };
    const ev = scan(files);
    expect(ev.imports).toEqual([["orders", "billing", 1]]);
    expect(ev.ambiguous.imports.every((x) => x.file === "orders/a.py")).toBe(true);
    expect(ev.notParsed).toEqual([]);
  });
  it("are cut at 5,000 with a note, in little time", () => {
    const n = 80;
    const files = Object.fromEntries(Array.from({ length: n }, (_, i) => [`m${i}.py`, Array.from({ length: n }, (_, j) => `import m${j}\n`).join("")]));
    const t = performance.now();
    const ev = scan(files);
    expect(performance.now() - t).toBeLessThan(5000 * scaleFactor);
    expect(additionsOf(ev).fileImports).toHaveLength(5000);
    expect(ev.limits).toEqual([{ kind: "fileImports", detail: `imports of files in no component folder: ${n * (n - 1) - 5000} more are not listed` }]);
  });
});

describe("Kubernetes workloads", () => {
  const deployment = (name: string, containers: string, kind = "Deployment") =>
    `apiVersion: apps/v1\nkind: ${kind}\nmetadata:\n  name: ${name}\nspec:\n  template:\n    spec:\n      initContainers:\n        - name: wait\n          image: busybox\n      containers:\n${containers}`;
  const image = (yaml: string) => more({ "k8s/x.yaml": yaml }).workloads.map((w) => [w.name, w.image]);
  it("keep the image without its tag, and give the same fact as before", () => {
    const ev = scan({ "k8s/db.yaml": deployment("postgres", '        - name: db\n          image: "docker.io/library/Postgres:16" # the database\n', "StatefulSet") });
    expect(additionsOf(ev).workloads).toEqual([{ path: "k8s/db.yaml", line: 2, name: "postgres", kind: "StatefulSet", image: "docker.io/library/postgres" }]);
    expect(ev.facts.filter((f) => f.level === "c2")).toEqual([
      { id: "k8s-workload:k8s/db.yaml:postgres", level: "c2", kind: "k8s-workload", name: "postgres", path: "k8s/db.yaml", line: 2, detail: "kind=StatefulSet" },
    ]);
  });
  it("read each workload of a file, and lists that are not indented", () => {
    const job =
      "apiVersion: batch/v1\nkind: CronJob\nmetadata:\n  name: nightly\nspec:\n  jobTemplate:\n    spec:\n      template:\n        spec:\n          containers:\n          -\n            image: acme/booking:1\n            name: run\n          restartPolicy: Never\n";
    expect(image(`${deployment("booking", "      - image: acme/booking:1\n        env:\n          - name: image\n            value: no\n")}---\n${job}`)).toEqual([
      ["booking", "acme/booking"],
      ["nightly", "acme/booking"],
    ]);
  });
  it("take the container with the workload's name, else the first one", () => {
    const list = "        - name: proxy\n          image: envoy:1\n        - name: api\n          image: acme/api:2\n";
    expect(image(deployment("api", list))).toEqual([["api", "acme/api"]]);
    expect(image(deployment("shop", list))).toEqual([["shop", "envoy"]]);
  });
  it("keep no image that a template fills in, that looks like a secret, or that is not there", () => {
    for (const value of ['"{{ .Values.image }}"', "{{.Values.image}}:1", "*shared", "&x acme/api", `acme/api-${TOKEN}`, ""]) {
      const ev = scan({ "k8s/x.yaml": deployment("api", `        - name: api\n          image: ${value}\n`) });
      expect(additionsOf(ev).workloads, value).toEqual([{ path: "k8s/x.yaml", line: 2, name: "api", kind: "Deployment" }]);
      expect(JSON.stringify(ev)).not.toContain(TOKEN);
    }
    expect(image("apiVersion: apps/v1\nkind: Deployment\nmetadata:\n  name: api\n")).toEqual([["api", undefined]]);
  });
});

describe("folders left out by name", () => {
  it("are those of tests, examples, scripts, migrations, fixtures and other people's code, in each common spelling", () => {
    for (const name of ["third_party", "third-party", "thirdparty", "ThirdParty", "script", "scripts", "migration", "migrations", "fixture", "fixtures", "__fixtures__"])
      expect(skippedName(`api/${name}`), name).toBe(name);
    expect(["api/scripting", "api/orders", "api/migrator"].map(skippedName)).toEqual([null, null, null]);
    const ev = scan(two("api/third-party", "api/orders", "api/third-party/lib"), { containerRoots: ["api"] });
    expect(ev.facts.filter((f) => f.level === "c3").map((f) => f.path)).toEqual(["api/orders"]);
    expect(additionsOf(ev).skippedComponents.map((s) => s.path)).toEqual(["api/third-party", "api/third-party/lib"]);
  });
});

describe("the evidence with these lists", () => {
  const files = { "main.py": "import rates\nfrom orders import a\n", "rates.py": "", ...two("orders"), "k8s/api.yaml": "apiVersion: apps/v1\nkind: Deployment\nmetadata:\n  name: api\n" };
  it("is read back as it was written, and evidence without them has none", () => {
    const dir = repo(files);
    const ev = scanRepo(new DiskCode(dir), defaultIntake());
    writeEvidence(dir, ev);
    expect(readEvidence(dir)).toEqual(ev);
    const { fileImports: _f, workloads: _w, ...old } = ev;
    writeEvidence(dir, { ...old, importExamples: [["orders", "x", "orders/a.py", 1]] });
    expect(additionsOf(readEvidence(dir)!)).toMatchObject({ fileImports: [], workloads: [], importExamples: [["orders", "x", "orders/a.py", 1]] });
  });
  it("is refused with an entry no scan writes", () => {
    const dir = repo(files);
    const ev = scanRepo(new DiskCode(dir), defaultIntake());
    for (const wrong of [
      { fileImports: [["a.py", "b.py", "a.py", "1"]] },
      { fileImports: [["a.py", "b.py", "a.py", 1, 2]] },
      { fileImports: [["a.py", "b.py", "a.py", 1, "b", "c"]] },
      { importExamples: [["a", "b", "a.py", 1, null]] },
      { workloads: [{ path: "x.yaml", line: 1, kind: "Deployment" }] },
      { workloads: [{ path: "x.yaml", line: 1, kind: "Deployment", name: "api", image: 1 }] },
    ]) {
      writeEvidence(dir, { ...ev, ...(wrong as unknown as Partial<Evidence>) });
      expect(readEvidence(dir), JSON.stringify(wrong)).toBeNull();
    }
  });
  it("goes with the paths that are closed", () => {
    const ev = scan(files);
    const open = (...mustNotOpen: string[]) => additionsOf(openOnly(ev, { ...defaultIntake(), mustNotOpen }));
    expect(additionsOf(ev).fileImports.map(([from, to]) => [from, to])).toEqual([
      ["main.py", "orders"],
      ["main.py", "rates.py"],
    ]);
    expect(open("rates.py").fileImports.map(([, to]) => to)).toEqual(["orders"]);
    expect(open("orders").fileImports.map(([, to]) => to)).toEqual(["rates.py"]);
    expect(open("main.py").fileImports).toEqual([]);
    expect([open("k8s").workloads.length, open("orders").workloads.length]).toEqual([0, 1]);
  });
});

describe("the base of a scan", () => {
  it("does not change with the names of other repositories, which close and open nothing", () => {
    const [a, b] = [defaultIntake(), defaultIntake()];
    b.scope.otherRepos = ["ferries-mobile: the phone app"];
    expect(scanInputs(b, [], [])).toEqual(scanInputs(a, [], []));
    b.scope.exclude = ["old"];
    expect(scanInputs(b, [], []).base).not.toBe(scanInputs(a, [], []).base);
  });
});

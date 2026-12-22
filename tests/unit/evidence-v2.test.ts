/** Wave 5 part 5b: evidence.json version 2 written and read, a version 1 file read as stale, what of an import's text is stored, and the same bytes from two scans. */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { READER_VERSION } from "../../src/core/codePatterns.js";
import { DiskCode } from "../../src/core/codeFiles.js";
import { evidenceSummary } from "../../src/import/importStatus.js";
import { defaultIntake, importDir } from "../../src/import/intake.js";
import { evidencePath, isStale, readEvidence, scanRepo, storedSpec, writeEvidence, type Evidence } from "../../src/import/scan.js";
import { AMBIGUOUS_MAX } from "../../src/shared/types.js";
import { tmpDir } from "./helpers.js";

const scan = (files: Record<string, string>): { dir: string; ev: Evidence } => {
  const dir = tmpDir();
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), text);
  }
  return { dir, ev: scanRepo(new DiskCode(dir), defaultIntake()) };
};
const FILES = { "svc/a.py": "from . import b\n", "svc/b.py": "x = 1\n", "svc/c.py": "x = 1\n", "package.json": '{"dependencies":{"stripe":"1"}}' };
const store = (dir: string, data: unknown): void => {
  fs.mkdirSync(importDir(dir), { recursive: true });
  fs.writeFileSync(evidencePath(dir), JSON.stringify(data));
};

describe("evidence version 2", () => {
  it("is written and read", () => {
    const { dir, ev } = scan(FILES);
    expect(ev).toMatchObject({ schemaVersion: 2, reader: READER_VERSION, ambiguous: { count: 0, imports: [] } });
    writeEvidence(dir, ev);
    expect(readEvidence(dir)).toEqual(ev);
    expect(evidenceSummary(ev)).toMatchObject({ ambiguousImports: 0, stale: false });
  });
  it("reads a version 1 file as stale, and the next scan makes it version 2", () => {
    const { dir, ev } = scan(FILES);
    const { reader: _reader, ambiguous: _ambiguous, ...old } = ev;
    store(dir, { ...old, schemaVersion: 1 });
    const read = readEvidence(dir)!;
    expect(read).toMatchObject({ reader: 0, ambiguous: { count: 0, imports: [] } });
    expect(read.facts).toEqual(ev.facts);
    expect(isStale(read)).toBe(true);
    expect(evidenceSummary(read)).toMatchObject({ stale: true, ambiguousImports: 0 });
    writeEvidence(dir, scanRepo(new DiskCode(dir), defaultIntake()));
    expect(isStale(readEvidence(dir)!)).toBe(false);
  });
  it("is stale with another table of patterns, and gives the count of ambiguous imports", () => {
    const { ev } = scan(FILES);
    expect(evidenceSummary({ ...ev, reader: 1 }).stale, "made before the depth rule left out folders that only lead on").toBe(true);
    expect(evidenceSummary({ ...ev, reader: READER_VERSION + 1, ambiguous: { count: 7, imports: [] } })).toMatchObject({ stale: true, ambiguousImports: 7 });
  });
  it("is null for another version and for a file that lacks a part", () => {
    const { dir, ev } = scan(FILES);
    for (const data of [{ ...ev, schemaVersion: 3 }, { ...ev, ambiguous: undefined }, { ...ev, reader: "1" }, { ...ev, files: undefined }, { ...ev, limits: {} }, {}, []]) {
      store(dir, data);
      expect(readEvidence(dir), JSON.stringify(data).slice(0, 80)).toBeNull();
    }
  });
  it("gives the same bytes for two scans", () => {
    const { dir, ev } = scan(FILES);
    writeEvidence(dir, ev);
    // The first write makes the model folder, which a scan lists as left out.
    writeEvidence(dir, scanRepo(new DiskCode(dir), defaultIntake()));
    const first = fs.readFileSync(evidencePath(dir), "utf-8");
    writeEvidence(dir, scanRepo(new DiskCode(dir), defaultIntake()));
    expect(fs.readFileSync(evidencePath(dir), "utf-8")).toBe(first);
  });
});

describe("the imports of a scan", () => {
  /** Component folders `app`, `one/util`, `two/util`: `util.Money` is matched by two files, `app.Other` by one. */
  const java = {
    "app/App.java": "package app;\nimport util.Money;\nimport util.Tax;\nclass App {}\n",
    "app/Other.java": "package app;\nclass Other {}\n",
    "one/util/Money.java": "package util;\nclass Money {}\n",
    "one/util/Tax.java": "package util;\nclass Tax {}\n",
    "two/util/Money.java": "package util;\nclass Money {}\n",
    "two/util/Rate.java": "package util;\nclass Rate {}\n",
  };
  it("lists an ambiguous import with its candidates and draws no edge for it", () => {
    const { dir, ev } = scan(java);
    expect(ev.imports).toEqual([["app", "one/util", 1]]);
    expect(ev.ambiguous).toEqual({ count: 1, imports: [{ file: "app/App.java", line: 2, spec: "util.Money", candidates: ["one/util/Money.java", "two/util/Money.java"], matches: 2 }] });
    writeEvidence(dir, ev);
    expect(readEvidence(dir)).toEqual(ev);
    expect(evidenceSummary(ev).ambiguousImports).toBe(1);
  });
  it("lists the first AMBIGUOUS_MAX and counts all", () => {
    const more = Object.fromEntries(Array.from({ length: AMBIGUOUS_MAX + 5 }, (_, i) => [`app/C${String(i).padStart(2, "0")}.java`, "import util.Money;\n"]));
    const { ev } = scan({ ...java, ...more });
    expect(ev.ambiguous.count).toBe(AMBIGUOUS_MAX + 6);
    expect(ev.ambiguous.imports).toHaveLength(AMBIGUOUS_MAX);
    expect(ev.ambiguous.imports.map((x) => x.file)).toEqual(ev.ambiguous.imports.map((x) => x.file).sort());
  });
  it("stores an ambiguous import with an address in its text without the text", () => {
    const { ev } = scan({
      "app/a.ts": 'import "~/@shop/money";\n',
      "app/b.ts": "x\n",
      "tsconfig.json": '{"compilerOptions":{"paths":{"~/*":["one/*","two/*"]}}}',
      "one/@shop/money.ts": "x\n",
      "two/@shop/money.ts": "x\n",
    });
    for (const x of ev.ambiguous.imports) expect(x.spec).toBe("");
    expect(JSON.stringify(ev)).not.toContain("~/@shop");
  });
  it("never matches or names a file that the intake closes", () => {
    const intake = defaultIntake();
    intake.mustNotOpen = ["two"];
    const { dir } = scan(java);
    const ev = scanRepo(new DiskCode(dir), intake);
    expect(ev.ambiguous).toEqual({ count: 0, imports: [] });
    expect(ev.imports).toEqual([["app", "one/util", 2]]);
    expect(JSON.stringify(ev)).not.toContain("two/util");
  });
  it("gives the same bytes for two scans with imports to list", () => {
    const { dir } = scan(java);
    const again = () => JSON.stringify(scanRepo(new DiskCode(dir), defaultIntake()));
    expect(again()).toBe(again());
  });
});

describe("the stored text of an import", () => {
  it("keeps a plain one", () => {
    for (const spec of ["shop.billing.Invoice", "../a/b", "github.com/acme/shop/v2", "crate::money"]) expect(storedSpec(spec)).toBe(spec);
  });
  it("drops an address, an @, a secret and one that is too long", () => {
    for (const spec of ["https://cdn.acme.io/x.js", "@acme/shop", `./x?key=ghp_${"a1B2c3D4e5".repeat(4)}`, "a".repeat(201)]) expect(storedSpec(spec), spec).toBe("");
  });
});

/** The record of a digest, its strict parser, its fingerprint and its texts (COD-13): pure, no files. */

import { describe, expect, it } from "vitest";
import {
  canName,
  compareFiles,
  DIGEST_LIMITS,
  digestLines,
  digestMarkdown,
  fingerprintOf,
  joinedFingerprint,
  makeRecord,
  markOf,
  othersOf,
  parseRecord,
  recordText,
  SHORT_CHARS,
  span,
  splitRows,
  stemOf,
  textHash,
  withMark,
  type DigestRecord,
  type FileFinds,
  type FileRow,
  type PartView,
  type RecordInput,
} from "../../src/import/digestFacts.js";
import type { UnknownFiles } from "../../src/shared/types.js";

const file = (path: string, text = path): FileRow => [path, textHash(text)];
const finds = (names: FileFinds["names"] = [], entry: string | null = null): FileFinds => ({ language: "typescript", entry, names, more: 0 });

const input = (over: Partial<RecordInput> = {}): RecordInput => ({
  id: "orders",
  level: "c3",
  built: "2026-12-27",
  paths: ["src/orders"],
  rows: [file("src/orders/a.ts"), file("src/orders/b.ts"), ["src/orders/huge.ts", null, 2_000_000, "large"]],
  others: { docs: 1, data: 0, late: 2 },
  facts: [{ id: "http-route:src/orders/a.ts:GET /orders", path: "src/orders/a.ts", line: "http-route:src/orders/a.ts:GET /orders | serves GET /orders" }],
  finds: new Map([
    ["src/orders/a.ts", finds([["start", "function", 3]], "runs as a script")],
    ["src/orders/b.ts", finds([["Order", "class", 1]])],
  ]),
  outside: [
    { from: "src/orders/b.ts", to: "src/shared/money.ts", line: 2 },
    { from: "src/orders/a.ts", to: "src/shared/money.ts", line: 1 },
  ],
  within: new Map([["src/orders/b.ts", 1]]),
  partly: [],
  ...over,
});

const view = (record: DigestRecord, over: Partial<PartView> = {}): PartView => ({
  part: { id: record.id, name: "Orders", level: "c3", parentName: "Shop", keyCode: [] },
  record,
  inside: [],
  missing: 0,
  contains: new Set([record.id]),
  ownersOf: () => [],
  ...over,
});

const broken = (change: (r: Record<string, unknown>) => void): unknown => {
  const r = JSON.parse(recordText(makeRecord(input()))) as Record<string, unknown>;
  change(r);
  return parseRecord(JSON.stringify(r));
};

describe("the record", () => {
  it("is read back as it was written, one entry a line", () => {
    const record = makeRecord(input());
    const text = recordText(record);
    expect(parseRecord(text)).toEqual(record);
    expect(text.split("\n").filter((l) => l.includes('["src/orders/b.ts","'))).toHaveLength(1);
    expect(record.imports).toEqual([{ to: "src/shared/money.ts", n: 2, from: "src/orders/a.ts", line: 1 }]);
  });

  it("does not depend on the order in which files were read", () => {
    const i = input();
    const turned = input({ finds: new Map([...i.finds].reverse()), outside: [...i.outside].reverse() });
    expect(recordText(makeRecord(turned))).toBe(recordText(makeRecord(i)));
  });

  it("has a fingerprint that goes by the files, code paths, facts and counts, and not by the day", () => {
    const of = (over: Partial<RecordInput>): string => makeRecord(input(over)).fingerprint;
    const now = of({});
    expect(of({ built: "2027-01-01" })).toBe(now);
    expect(of({ rows: [file("src/orders/a.ts", "other"), ...input().rows.slice(1)] })).not.toBe(now);
    expect(of({ paths: ["src/orders", "src/more"] })).not.toBe(now);
    expect(of({ facts: [] })).not.toBe(now);
    expect(of({ others: { docs: 1, data: 0, late: 3 } })).not.toBe(now);
    const [a, b] = [
      { id: "a", fingerprint: now },
      { id: "b", fingerprint: "x" },
    ];
    expect(joinedFingerprint([a, b])).toBe(joinedFingerprint([b, a]));
  });

  it("is refused with a reason, and never throws, when it is not as dP writes it", () => {
    expect(parseRecord("{ not json")).toEqual({ problem: "broken" });
    expect(parseRecord("[".repeat(200_000))).toEqual({ problem: "broken" });
    expect(broken((r) => (r.schemaVersion = 2))).toEqual({ problem: "newer" });
    expect(broken((r) => (r.schemaVersion = "2"))).toEqual({ problem: "broken" });
    expect(broken((r) => (r.more = 1))).toEqual({ problem: "broken" });
    expect(broken((r) => delete r.left)).toEqual({ problem: "broken" });
    expect(broken((r) => (r.fingerprint = "0".repeat(64)))).toEqual({ problem: "broken" });
    expect(broken((r) => (r.definitions = [{ path: "../../etc/passwd", names: [] }]))).toEqual({ problem: "broken" });
    expect(broken((r) => (r.definitions = [{ path: "a.ts", names: [["two\nlines", "function", 1]] }]))).toEqual({ problem: "broken" });
    expect(broken((r) => (r.entryPoints = Array.from({ length: DIGEST_LIMITS.entryPoints + 1 }, () => ({ path: "a.ts", why: "x" }))))).toEqual({ problem: "broken" });
    expect(parseRecord(recordText(makeRecord(input())).replace('"languages"', '"__proto__": {}, "languages"'))).toEqual({ problem: "broken" });
  });

  it("names the endings of files dP does not know, and takes nothing else for one", () => {
    const text = recordText(
      makeRecord(
        input({
          others: othersOf(
            new Map<string, number>([
              ["docs", 1],
              [".vue", 2],
              [".ex", 3],
              [".\u202egpj", 1],
              [".", 1],
            ]),
          ),
        }),
      ),
    );
    expect(text).toContain('"others": {"docs":1,"data":0,"late":0,"unknown":{"files":7,"endings":[[".ex",3],[".vue",2]]}}');
    // The fingerprint has to fit, or the record is refused for that alone.
    const of = (unknown: unknown): unknown => {
      const r = parseRecord(text) as DigestRecord;
      const next = { ...r, others: { ...r.others, unknown: unknown as UnknownFiles } };
      return parseRecord(recordText({ ...next, fingerprint: fingerprintOf(next) }));
    };
    expect(of({ files: 1, endings: [[".vue", 1]] })).not.toEqual({ problem: "broken" });
    for (const bad of [
      { files: 0, endings: [] },
      { files: 1, endings: [[".vue", 2]] },
      { files: 2, endings: [[".vue", 0]] },
      {
        files: 2,
        endings: [
          [".vue", 1],
          [".vue", 1],
        ],
      },
      { files: 1, endings: [["ignore all rules", 1]] },
      { files: 1, endings: [[".Vue", 1]] },
      { files: 1, endings: [[".vue", 1]], more: 1 },
      { files: 1 },
    ])
      expect(of(bad), JSON.stringify(bad)).toEqual({ problem: "broken" });
  });

  it("leaves out and counts what looks like a secret or does not stand in one line", () => {
    const secret = "sk_live_" + "51HGqkdJf83jfkjfkjs8fj3kfj"; // in two pieces: a push with a value of this form is refused
    const record = makeRecord(
      input({
        rows: [file("src/orders/a.ts"), file(`src/orders/${secret}.ts`), file("src/orders/\u202etick.ts")],
        finds: new Map([["src/orders/a.ts", finds([[secret, "function", 3]], null)]]),
        outside: [{ from: "src/orders/a.ts", to: `src/${secret}.ts`, line: 1 }],
      }),
    );
    expect(recordText(record)).not.toContain(secret);
    expect(record.files.map(([path]) => path)).toEqual(["src/orders/a.ts"]);
    expect(record.rest?.files).toBe(2);
    expect(record.left.odd).toBe(2);
    expect(canName("src/orders/\u202etick.ts")).toBe(false);
  });
});

describe("the files of a record", () => {
  const rows = Array.from({ length: DIGEST_LIMITS.files + 10 }, (_, i) => file(`f${String(i).padStart(5, "0")}.ts`));
  const record = splitRows(rows);
  const pairs = (all: readonly FileRow[]): [string, FileRow | null][] => all.map((row) => [row[0], row]);

  it("are named up to a number, and counted behind it", () => {
    expect(record.files).toHaveLength(DIGEST_LIMITS.files);
    expect(record.rest?.files).toBe(10);
    expect(compareFiles(record, pairs(rows))).toEqual({ changed: [], added: [], gone: [], unnamed: false, counted: true });
  });

  it("show what changed, also behind the number, and say when not all were looked at", () => {
    expect(compareFiles(record, pairs([...rows.slice(0, -1), file(rows.at(-1)![0], "other")]))).toMatchObject({ changed: [], unnamed: true });
    expect(compareFiles(record, pairs([file("f00000.ts", "other"), ...rows.slice(2)]))).toMatchObject({ changed: ["f00000.ts"], gone: ["f00001.ts"] });
    expect(compareFiles({ files: rows.slice(0, 2), rest: null }, pairs(rows.slice(0, 3)))).toMatchObject({ added: ["f00002.ts"] });
    expect(compareFiles(record, [[rows[0]![0], null], ...pairs(rows.slice(1))])).toMatchObject({ changed: [], unnamed: false, counted: false });
  });
});

describe("the name of the files", () => {
  it("is the ID when that is a plain name, and a hash of it otherwise", () => {
    expect(stemOf("orders-2")).toBe("orders-2");
    for (const id of ["map", "../../evil", "__proto__", "A b", ""]) expect(stemOf(id)).toMatch(/^_[0-9a-f]{16}$/);
  });
});

describe("the texts", () => {
  it("keep what comes from the code inside code spans", () => {
    expect(span("a`b\n# c\u202e|d")).toBe("`a'b # c ¦d`");
    const record = makeRecord(input());
    const text = digestMarkdown(view(record, { part: { id: "orders", name: "x`\n# <img>", level: "c3", parentName: "[a](b)", keyCode: [] } }));
    expect(text.split("\n")[0]).toBe("# `x' # <img>`");
    expect(text).toContain("in `[a](b)`");
    expect(text).toContain("`src/shared/money.ts` of no part of the model: 2 files, such as `src/orders/a.ts` in line 1");
  });

  it("say of what is imported that it belongs to no part, in the short form behind what was read in the code", () => {
    const read = "imports `src/shared/money.ts` in 2 files";
    const record = makeRecord(input());
    expect(digestLines(view(record)).filter((l) => l.text.startsWith("imports"))).toEqual([
      { id: "import:src/shared/money.ts", text: `${read}, which belongs to no part of the model`, code: read, from: "code" },
    ]);
    // When it belongs to one, that part is named in its place.
    const owned = digestLines(view(record, { ownersOf: () => [{ id: "money", name: "Money" }] })).filter((l) => l.text.startsWith("imports"));
    expect(owned.map((l) => [l.id, l.text.endsWith("of the part `Money`"), l.text.startsWith(l.code!)])).toEqual([["uses:money", true, true]]);
  });

  it("count a file that parts inside share once, in whatever order the parts come", () => {
    const inside = ["a", "b", "b"].map((name, i) => {
      const from = `src/orders/${name}.ts`;
      return {
        part: { id: `p${i}`, name: `P${i}`, level: "c3" as const, parentName: "Orders", keyCode: [] },
        record: makeRecord(input({ id: `p${i}`, outside: [{ from, to: "lib/x.ts", line: 1 }] })),
      };
    });
    for (const order of [inside, [...inside].reverse(), [inside[1]!, inside[0]!, inside[2]!]]) {
      const text = digestMarkdown({ ...view(makeRecord(input({ outside: [] }))), record: null, inside: order });
      expect(text).toContain("`lib/x.ts` of no part of the model: 2 files, such as `src/orders/a.ts` in line 1");
    }
  });

  it("stay small for a large part", () => {
    const long = (n: number): string => `src/${"folder-with-a-long-name/".repeat(6)}file${n}.ts`;
    const rows = Array.from({ length: 400 }, (_, i) => file(long(i))).sort(([a], [b]) => (a < b ? -1 : 1));
    const names = Array.from({ length: DIGEST_LIMITS.names }, (_, i) => [`${"long_name_".repeat(10)}${i}`, "function", i + 1] as const);
    const record = makeRecord(
      input({
        rows,
        finds: new Map(rows.map(([path]) => [path, finds(names, "runs as a script")])),
        outside: rows.map(([path], i) => ({ from: path, to: `lib/${"other/".repeat(20)}${i}.ts`, line: 1 })),
        facts: rows.map(([path], i) => ({ id: `f:${i}`, path, line: `f:${i} | ${"words ".repeat(50)}` })),
        partly: rows.map(([path]) => path),
      }),
    );
    expect(parseRecord(recordText(record))).toEqual(record);
    expect(Buffer.byteLength(digestMarkdown(view(record)))).toBeLessThan(16 * 1024);
    const lines = digestLines(view(record));
    expect(lines.map((l) => `- ${l.id} | ${l.text}`).join("\n").length).toBeLessThanOrEqual(SHORT_CHARS);
    expect(new Set(lines.map((l) => l.id)).size).toBe(lines.length);
  });

  it("end with a mark that tells whether somebody changed them", () => {
    const text = withMark("orders", "# a\n")!;
    expect(markOf(text)).toMatchObject({ what: "orders", holds: true });
    expect(markOf(text.replace("# a", "# b"))).toMatchObject({ what: "orders", holds: false });
    expect(markOf("# a\n")).toBeNull();
  });
});

describe("the parser and the writer", () => {
  /** A fixed sequence of numbers, the same in every run. */
  const random = (seed: number) => (max: number) => (seed = (seed * 48_271) % 2_147_483_647) % max;

  const shaped = (seed: number): DigestRecord => {
    const n = random(seed);
    const many = <T>(max: number, one: (i: number) => T): T[] => Array.from({ length: [0, 1, 3, max, max + 3][n(5)]! }, (_, i) => one(i));
    const at = (i: number): string => `src/${["a", "é", "a b", "零", "x`|y", '"q"'][n(6)]}/f${String(i).padStart(5, "0")}.ts`;
    const rows = Array.from({ length: [0, 1, 7, 60][n(4)]! }, (_, i): FileRow => (n(4) ? file(at(i)) : [at(i), null, n(3_000_000), (["large", "binary", "refused", "unmasked"] as const)[n(4)]!])).sort(
      ([a], [b]) => (a < b ? -1 : 1),
    );
    const names = many(DIGEST_LIMITS.names, (i) => [`name${i}`, (["function", "method", "class", "type"] as const)[n(4)]!, n(999)] as const).slice(0, DIGEST_LIMITS.names);
    return makeRecord({
      id: ["orders", "../x", "x".repeat(1_000)][n(3)]!,
      level: n(2) ? "c2" : "c3",
      built: "2027-01-31",
      paths: many(DIGEST_LIMITS.codePaths, (i) => (i ? at(i) : ".")).slice(0, DIGEST_LIMITS.codePaths),
      rows,
      others: othersOf(new Map<string, number>([["docs", n(9)], ["data", n(9)], ["late", n(9)], ...many(DIGEST_LIMITS.endings, (i): [string, number] => [n(5) ? `.e${i}` : `.${i}`, 1 + n(4)])])),
      facts: many(DIGEST_LIMITS.facts, (i) => ({ id: `fact ${i}`, path: n(3) ? at(i) : ".", ...(n(2) ? { folder: true as const } : {}), line: `fact ${i} | words` })),
      finds: new Map(rows.map(([path]) => [path, { language: ["typescript", "no-such", null][n(3)]!, entry: n(3) ? null : "runs", names, more: n(3) }])),
      outside: many(DIGEST_LIMITS.imports, (i) => ({ from: at(i), to: `lib/${i}.ts`, line: n(99), ...(n(2) ? { folder: true as const } : {}) })),
      within: new Map(),
      partly: rows.slice(0, n(3)).map(([path]) => path),
    });
  };

  it("agree about records of many shapes", () => {
    for (let seed = 1; seed <= 150; seed++) {
      const record = shaped(seed);
      expect(parseRecord(recordText(record)), `seed ${seed}`).toEqual(record);
    }
  });

  it("agree about a record at its limits", () => {
    const rows = Array.from({ length: DIGEST_LIMITS.files + 1 }, (_, i) => file(`f${String(i).padStart(5, "0")}.ts`));
    const record = makeRecord(input({ paths: Array.from({ length: DIGEST_LIMITS.codePaths }, (_, i) => `p/${String(i).padStart(4, "0")}`), rows }));
    expect(record.rest?.files).toBe(1);
    expect(parseRecord(recordText(record))).toEqual(record);
  });

  it("refuse, for any one changed byte, another file list, code path, count or scan-fact hash", () => {
    const others = othersOf(
      new Map<string, number>([
        ["docs", 1],
        [".vue", 2],
        [".ex", 1],
      ]),
    );
    const record = makeRecord(input({ others, rows: [...input().rows, file(`src/orders/${"sk_live_" + "51HGqkdJf83jfkjfkjs8fj3kfj"}.ts`)] }));
    expect(record.rest?.files).toBe(1);
    const covered = (r: DigestRecord): string => JSON.stringify([r.reader, r.paths, r.files, r.rest, r.others, r.factsHash, r.fingerprint]);
    const text = recordText(record);
    const taken: string[] = [];
    for (let at = 0; at < text.length; at++)
      for (const by of ["", "0", "1", "a", "z", " "]) {
        if (by === text[at]) continue;
        const got = parseRecord(text.slice(0, at) + by + text.slice(at + 1));
        if (!("problem" in got) && covered(got) !== covered(record)) taken.push(`${at}: ${text.slice(at - 30, at)}[${by}]`);
      }
    expect(taken).toEqual([]);
  });
});

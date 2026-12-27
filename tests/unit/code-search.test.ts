/** Code search (Wave 5a, COD-06): whole, other-style and part-of-a-name hits are labelled and ordered the same way every time; the masked text decides every number; binary and over-1-MB files are skipped; caps and the time budget cut a search with "searched N of M"; a draft's planned code and a git version are searched, the git one with a fixed number of git processes. */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { CodePlan, DiskCode, GitCode, MAX_BYTES, OverlayCode, READ_MANY_MAX_BYTES, type CodeEntry, type CodeGate, type CodeSource } from "../../src/core/codeFiles.js";
import { nameWords, searchCode, SEARCH_FILES_MAX, styleVariants } from "../../src/core/codeSearch.js";
import { GitCodes } from "../../src/core/git.js";
import { ModelError } from "../../src/core/modelEdits.js";
import { tmpDir } from "./helpers.js";

// Every git process the code starts goes through execFileSync: count them.
const spawned = vi.hoisted(() => ({ git: 0 }));
vi.mock("node:child_process", async (importOriginal) => {
  const real = await importOriginal<typeof import("node:child_process")>();
  return {
    ...real,
    execFileSync: (file: string, ...rest: any[]) => {
      if (file === "git") spawned.git++;
      return (real.execFileSync as any)(file, ...rest);
    },
  };
});

const git = (dir: string, ...args: string[]) =>
  execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false", ...args], { cwd: dir, encoding: "utf-8", stdio: ["ignore", "pipe", "pipe"] }).trim();

/** A folder with the given files. */
function folder(files: Record<string, string>, dir = tmpDir()): string {
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), text);
  }
  return dir;
}

/** A folder with the given files, committed to a new git repository; returns the folder and the commit. */
function committed(files: Record<string, string>, dir = tmpDir()): { dir: string; sha: string } {
  folder(files, dir);
  git(dir, "init", "-q", "-b", "main");
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", "fixture");
  return { dir, sha: git(dir, "rev-parse", "HEAD") };
}

/** A gate that opens every file and masks nothing: these tests are about matching, order and caps (code-search-gate.test.ts tests the real gate). */
const OPEN: CodeGate = { allows: () => true, closed: () => null, mask: (_rel, text) => text };

/** A code source held in memory with no listing or batch read of its own: the search walks it through `list` and reads it through `read`. */
function memory(files: Record<string, string>): CodeSource {
  const dirs = new Map<string, Map<string, CodeEntry["type"]>>();
  for (const rel of Object.keys(files)) {
    const parts = rel.split("/");
    parts.forEach((name, i) => {
      const dir = parts.slice(0, i).join("/");
      const kids = dirs.get(dir) ?? new Map<string, CodeEntry["type"]>();
      dirs.set(dir, kids);
      kids.set(name, i === parts.length - 1 ? "file" : "dir");
    });
  }
  return {
    hasRoot: true,
    label: "memory",
    kind: (rel) => (Object.hasOwn(files, rel) ? "file" : dirs.has(rel) ? "dir" : null),
    list: (rel) => [...(dirs.get(rel) ?? [])].map(([name, type]) => ({ name, type })),
    read: (rel) => (Object.hasOwn(files, rel) ? (files[rel] ?? null) : null),
  };
}

/** One name in four naming styles, in a longer name, and in no form at all. */
const STYLES: Record<string, string> = {
  "src/orders/parseOrder.ts": "export function parseOrder(text: string) {\n  return text;\n}\nparseOrder('a');\n",
  "src/orders/parse_order.py": "def parse_order(text):\n    return text\n",
  "src/orders/ParseOrder.java": "public class ParseOrder {\n  void run() {}\n}\n",
  "src/web/parse-order.css": ".parse-order { color: red; }\n",
  "src/api/handler.ts": "import { parseOrder } from '../orders/parseOrder';\nconst x = reparseOrders(1);\n",
  "src/api/legacy.js": "const PARSE_ORDER = 1;\n",
  "src/api/other.ts": "export const unrelated = 1;\n",
  "docs/notes.md": "Run parseorders nightly.\n",
};

/** The order and labels the STYLES fixture gives for "parseOrder": the files with a definition first, then the name in the path, then whole, other style and part, then more hits, then the shorter path. */
const STYLES_ORDER = [
  ["src/orders/parseOrder.ts", "whole", "parseOrder"],
  ["src/orders/parse_order.py", "style", "parse_order"],
  ["src/orders/ParseOrder.java", "style", "ParseOrder"],
  ["src/web/parse-order.css", "style", "parse-order"],
  ["src/api/handler.ts", "whole", "parseOrder"],
  ["src/api/legacy.js", "style", "PARSE_ORDER"],
  ["docs/notes.md", "part", "parseorder"],
];

const summary = (r: ReturnType<typeof searchCode>) => r.files.map((f) => [f.path, f.match, f.matched]);

describe("the words of a name", () => {
  it("splits at separators and where the letter case turns; digits stay with their word", () => {
    for (const name of ["parseOrder", "parse_order", "ParseOrder", "parse-order", "PARSE_ORDER", "parse order"]) expect(nameWords(name), name).toEqual(["parse", "order"]);
    expect(nameWords("HTTPServer2Config")).toEqual(["http", "server2", "config"]);
    expect(nameWords("v2Api")).toEqual(["v2", "api"]);
    expect(nameWords("src/orders/ParseOrder.java")).toEqual(["src", "orders", "parse", "order", "java"]);
    expect(nameWords("->")).toEqual([]);
  });

  it("a name that ends in capitals and an s is split as ever (Wave 14b gave plurals to the word index alone)", () => {
    const table: Record<string, string> = { cacheTTLMs: "cache ttl ms", APIs: "ap is", userIDs: "user i ds", URLAsString: "url as string", HTMLIsValid: "html is valid", APIsList: "ap is list" };
    for (const [name, words] of Object.entries(table)) expect(nameWords(name).join(" "), name).toBe(words);
    const code = folder({ "a.py": "CACHE_TTL_MS = 5\n", "b.ts": "const cacheTtlMs = 5;\n", "c.ts": "const cacheTTLMs = 5;\n", "d.ts": "const cacheTtl = 5;\n" });
    const files = searchCode(new DiskCode(code), OPEN, "cacheTTLMs").files.map((f) => [f.path, f.match]);
    expect(files).toEqual([
      ["c.ts", "whole"],
      ["a.py", "style"],
      ["b.ts", "style"],
    ]);
  });

  it("builds the four naming styles from the words", () => {
    expect(styleVariants(["parse", "order"])).toEqual(["parseOrder", "parse_order", "ParseOrder", "parse-order"]);
    expect(styleVariants(["order"])).toEqual(["order", "order", "Order", "order"]);
    expect(styleVariants([])).toEqual([]);
  });
});

describe("matching", () => {
  it("finds the name whole, in another naming style and inside a longer name, each labelled, in the fixed order", () => {
    const r = searchCode(new DiskCode(folder(STYLES)), OPEN, "parseOrder");
    expect(summary(r)).toEqual(STYLES_ORDER);
    expect(r).toMatchObject({ query: "parseOrder", scope: null, more: false, searched: 8, total: 8, cut: null });
    expect(r.files.filter((f) => f.inPath).map((f) => f.path)).toEqual(STYLES_ORDER.slice(0, 4).map(([p]) => p));
    // A file with a whole hit and a part hit: its tier is the best line's; both lines are shown, in line order, with the match in each.
    const h = r.files.find((f) => f.path === "src/api/handler.ts")!;
    expect(h.hits).toBe(2);
    expect(h.lines.map((l) => [l.line, l.text.slice(...l.at)])).toEqual([
      [1, "parseOrder"],
      [2, "parseOrder"],
    ]);
    expect(h.lines[1]!.text).toBe("const x = reparseOrders(1);");
    expect(r.files[0]!.lines.map((l) => l.line)).toEqual([1, 4]);
  });

  it("a search for another style of the name finds the same files, the typed style labelled whole", () => {
    const r = searchCode(new DiskCode(folder(STYLES)), OPEN, "parse_order");
    expect(r.files.find((f) => f.path === "src/orders/parse_order.py")).toMatchObject({ match: "whole", matched: "parse_order" });
    expect(r.files.find((f) => f.path === "src/orders/parseOrder.ts")).toMatchObject({ match: "style", matched: "parseOrder" });
    expect(r.files.find((f) => f.path === "src/api/legacy.js")).toMatchObject({ match: "style", matched: "PARSE_ORDER" });
  });

  it("one word: another letter case is the other style; part of a longer name needs three characters", () => {
    const dir = folder({ "a.ts": "const order = 1;\n", "b.ts": "class Order {}\n", "c.ts": "placeOrder(); reorder();\n", "d.ts": "or der\n", "e.ts": "const ORDER_ID = 1;\n" });
    const r = searchCode(new DiskCode(dir), OPEN, "order");
    expect(summary(r)).toEqual([
      ["b.ts", "style", "Order"],
      ["a.ts", "whole", "order"],
      ["c.ts", "part", "Order"],
      ["e.ts", "part", "ORDER"],
    ]);
    expect(r.files.find((f) => f.path === "c.ts")!.hits).toBe(1); // two matches on one line are one hit
    // "or" is two characters: no part-of-a-name hits, only the whole token.
    expect(summary(searchCode(new DiskCode(dir), OPEN, "or"))).toEqual([["d.ts", "whole", "or"]]);
  });

  it("query syntax is never a pattern, and a query that is not a name has no other naming style", () => {
    const dir = folder({ "a.ts": "x = a.b(c);\n", "b.ts": "x = aXb(c);\n", "c.ts": "price $ 10 [x]\n", "d.ts": "a_b_c = aBC;\n" });
    expect(summary(searchCode(new DiskCode(dir), OPEN, "a.b(c)"))).toEqual([["a.ts", "whole", "a.b(c)"]]);
    expect(searchCode(new DiskCode(dir), OPEN, "[x]").files.map((f) => f.path)).toEqual(["c.ts"]);
    expect(searchCode(new DiskCode(dir), OPEN, ".*").files).toEqual([]);
    // Words with spaces are a name: its naming styles are found.
    expect(summary(searchCode(new DiskCode(dir), OPEN, "a b c"))).toEqual([["d.ts", "style", "a_b_c"]]);
  });

  it("the same input gives the same bytes", () => {
    const dir = folder(STYLES);
    const a = JSON.stringify(searchCode(new DiskCode(dir), OPEN, "parseOrder"));
    expect(JSON.stringify(searchCode(new DiskCode(dir), OPEN, "parseOrder"))).toBe(a);
    // The same files written in another order give the same result.
    const reversed = folder(Object.fromEntries(Object.entries(STYLES).reverse()));
    expect(JSON.stringify(searchCode(new DiskCode(reversed), OPEN, "parseOrder"))).toBe(a);
    // And so does a source with no listing or batch read of its own.
    expect(JSON.stringify(searchCode(memory(STYLES), OPEN, "parseOrder"))).toBe(a);
  });

  it("a long line is cut to 200 characters around the match, with the match's place in what is kept", () => {
    const line = `${"a ".repeat(1500)}parseOrder${" b".repeat(1500)}`;
    const r = searchCode(memory({ "long.ts": `${line}\n`, "start.ts": `parseOrder ${"c".repeat(400)}\n`, "crlf.ts": "x\r\nparseOrder();\r\n" }), OPEN, "parseOrder");
    for (const f of r.files) for (const l of f.lines) expect(l.text.length, f.path).toBeLessThanOrEqual(200);
    const long = r.files.find((f) => f.path === "long.ts")!.lines[0]!;
    expect(long.text.slice(...long.at)).toBe("parseOrder");
    expect(long.at[0]).toBeGreaterThan(80); // in the middle
    const start = r.files.find((f) => f.path === "start.ts")!.lines[0]!;
    expect(start.at).toEqual([0, 10]);
    expect(r.files.find((f) => f.path === "crlf.ts")!.lines).toEqual([{ line: 2, text: "parseOrder();", at: [0, 10] }]);
  });

  it("refuses an empty or too long query; trims the rest", () => {
    const code = memory(STYLES);
    for (const q of ["", "   "]) expect(() => searchCode(code, OPEN, q)).toThrow(new ModelError("Type a name to search the code for."));
    expect(() => searchCode(code, OPEN, "x".repeat(201))).toThrow(new ModelError("A code search can be at most 200 characters."));
    expect(searchCode(code, OPEN, ` ${"x".repeat(200)} `).query).toBe("x".repeat(200));
    expect(searchCode(code, OPEN, "  parseOrder  ").query).toBe("parseOrder");
  });

  it("gives at most the limit, says when more matched, and keeps the limit between 1 and 100", () => {
    const code = memory(STYLES);
    const two = searchCode(code, OPEN, "parseOrder", { limit: 2 });
    expect(two.files.map((f) => f.path)).toEqual(STYLES_ORDER.slice(0, 2).map(([p]) => p));
    expect(two.more).toBe(true);
    expect(searchCode(code, OPEN, "parseOrder", { limit: 0 }).files).toHaveLength(1);
    expect(searchCode(code, OPEN, "parseOrder", { limit: 500 }).files).toHaveLength(7);
  });

  it("a scope: only the files under the element's code paths are counted and read", () => {
    const code = new DiskCode(folder(STYLES));
    const r = searchCode(code, OPEN, "parseOrder", { scope: { id: "orders", paths: ["src/orders/", "src/web/parse-order.css", "src/orders/parse_order.py", "../outside"] } });
    expect(r.scope).toBe("orders");
    expect(summary(r)).toEqual(STYLES_ORDER.slice(0, 4));
    expect(r).toMatchObject({ searched: 4, total: 4, cut: null });
    expect(searchCode(code, OPEN, "parseOrder", { scope: { id: "none", paths: [] } })).toMatchObject({ files: [], searched: 0, total: 0 });
  });
});

describe("masking decides", () => {
  it("every number comes from the masked text; a file that cannot be masked is left out silently", () => {
    const files = {
      "a.ts": "const k = 'parseOrder-token-123';\nconst x = 1;\nconst v = 'longsecretvalue'; parseOrder(v);\n",
      "only-secret.ts": "token = 'parseOrder99'\n",
      "drop.ts": "parseOrder();\n",
    };
    const gate: CodeGate = {
      allows: () => true,
      closed: () => null,
      mask: (rel, text) => (rel === "drop.ts" ? null : text.replace("'parseOrder-token-123'", "'•••'").replace("'longsecretvalue'", "'•••'").replace("'parseOrder99'", "'•••'")),
    };
    const r = searchCode(memory(files), gate, "parseOrder");
    expect(r.files).toEqual([{ path: "a.ts", match: "whole", matched: "parseOrder", inPath: false, hits: 1, lines: [{ line: 3, text: "const v = '•••'; parseOrder(v);", at: [17, 27] }] }]);
    expect(r).toMatchObject({ searched: 3, total: 3, cut: null });
    // The raw text had "parseOrder99"; masking removed it, so nothing holds it.
    expect(searchCode(memory(files), gate, "parseOrder99").files).toEqual([]);
  });
});

describe("what is skipped", () => {
  it("a binary file and a file over 1 MB are skipped; exactly 1 MB, and a NUL byte after the first 8 KB, are read", () => {
    const head = "parseOrder\n";
    const dir = folder({
      "big.ts": head + "a".repeat(MAX_BYTES - head.length) + "\n", // 1,000,001 bytes
      "exact.ts": head + "a".repeat(MAX_BYTES - head.length - 1) + "\n", // 1,000,000 bytes
      "bin.dat": "parseOrder\u0000\n",
      "late-nul.ts": `${head}${"x".repeat(9000)}\u0000\n`,
    });
    expect(fs.statSync(path.join(dir, "big.ts")).size).toBe(MAX_BYTES + 1);
    expect(fs.statSync(path.join(dir, "exact.ts")).size).toBe(MAX_BYTES);
    const texts: Record<string, string> = Object.fromEntries(["big.ts", "exact.ts", "bin.dat", "late-nul.ts"].map((f) => [f, fs.readFileSync(path.join(dir, f), "utf-8")]));
    // A source that knows its sizes, with no batch read of its own, goes by the same rule.
    const sized: CodeSource = { ...memory(texts), sizeOf: (rel) => (Object.hasOwn(texts, rel) ? Buffer.byteLength(texts[rel] ?? "", "utf-8") : null) };
    for (const code of [new DiskCode(dir), sized]) {
      const r = searchCode(code, OPEN, "parseOrder");
      expect(r.files.map((f) => f.path).sort(), code.label).toEqual(["exact.ts", "late-nul.ts"]);
      expect(r).toMatchObject({ searched: 4, total: 4, cut: null });
    }
  });

  it("a source that cannot give sizes: the text's own bytes decide, and a text as long as the read limit may have been cut, so it is skipped", () => {
    const head = "parseOrder\n";
    const r = searchCode(
      memory({
        "exact.ts": head + "a".repeat(MAX_BYTES - head.length), // as long as a read gives: maybe cut
        "under.ts": head + "a".repeat(MAX_BYTES - head.length - 1),
        "wide.ts": head + "é".repeat(MAX_BYTES / 2), // fewer characters than the limit, more bytes
        "narrow.ts": head + "é".repeat(MAX_BYTES / 4),
      }),
      OPEN,
      "parseOrder",
    );
    expect(r.files.map((f) => f.path).sort()).toEqual(["narrow.ts", "under.ts"]);
    expect(r).toMatchObject({ searched: 4, total: 4, cut: null });
  });

  it("hidden names and skipped folders are never listed", () => {
    const dir = folder({ "src/a.ts": "parseOrder\n", ".hidden/b.ts": "parseOrder\n", "src/.env": "parseOrder\n", "node_modules/c/index.js": "parseOrder\n", "src/build/d.ts": "parseOrder\n" });
    const r = searchCode(new DiskCode(dir), OPEN, "parseOrder");
    expect(r.files.map((f) => f.path)).toEqual(["src/a.ts"]);
    expect(r.total).toBe(1);
    // A scope that names a skipped folder itself is searched.
    expect(searchCode(new DiskCode(dir), OPEN, "parseOrder", { scope: { id: "b", paths: ["src/build"] } }).files.map((f) => f.path)).toEqual(["src/build/d.ts"]);
  });

  it("a folder link is walked once, by its real path when the walk meets the folder itself", () => {
    const dir = folder({ "src/a.ts": "parseOrder\n" });
    fs.symlinkSync("src", path.join(dir, "alias"));
    fs.symlinkSync("..", path.join(dir, "src", "loop"));
    const r = searchCode(new DiskCode(dir), OPEN, "parseOrder");
    expect(r.files.map((f) => f.path)).toEqual(["src/a.ts"]);
    expect(r.total).toBe(1);
  });
});

describe("caps and the time budget", () => {
  it("the time budget cuts a search: it says so, and searched N of M files", () => {
    const dir = folder(STYLES);
    const run = () => {
      let t = 0;
      return searchCode(new DiskCode(dir), OPEN, "parseOrder", { now: () => t++, budgetMs: 10 });
    };
    const r = run();
    // One tick per look at the clock: the first round gates 5 of the 8 files (half of the budget), and the time runs out
    // after the fourth is read.
    expect(r).toMatchObject({ searched: 4, total: 5, cut: "Searched 4 of at least 5 files: the search stopped at its time limit of 0.01 seconds." });
    // Only files that were searched are in the result: the first ones in path order.
    const searchedPaths = Object.keys(STYLES).sort().slice(0, r.searched);
    for (const f of r.files) expect(searchedPaths).toContain(f.path);
    expect(JSON.stringify(run())).toBe(JSON.stringify(r));
  });

  it("when the time runs out before a file is read (a slow listing), it says no file was searched, never 0 of 0", () => {
    const dir = folder(STYLES);
    let t = 0;
    // The listing takes the whole budget: the first look at the clock is already past it.
    const r = searchCode(new DiskCode(dir), OPEN, "parseOrder", { now: () => (t += 100), budgetMs: 10 });
    expect(r).toMatchObject({ files: [], searched: 0, total: 0, cut: "No file was searched: the search stopped at its time limit of 0.01 seconds." });
  });

  it("a slow gate still leaves time to read: files are gated and read in rounds, each gating for at most half of the time left", () => {
    const dir = folder(STYLES);
    let t = 0;
    // Each file the gate looks at takes 30 ms of a 100 ms budget: gating every file before reading one would read none.
    const slow: CodeGate = {
      ...OPEN,
      allows: () => {
        t += 30;
        return true;
      },
    };
    const r = searchCode(new DiskCode(dir), slow, "parseOrder", { now: () => t, budgetMs: 100 });
    // Round one gates 2 files (to 60 ms) and reads them, round two 1 (to 90 ms); round three's file takes it to 120 ms.
    expect(r).toMatchObject({ searched: 3, total: 4, cut: "Searched 3 of at least 4 files: the search stopped at its time limit of 0.1 seconds." });
    // The three read are the first in path order, and each holds the name in some form.
    expect(r.files.map((f) => f.path).sort()).toEqual(Object.keys(STYLES).sort().slice(0, 3));
  });

  it("when the time runs out before every file is counted, the total is a lower bound and the cut says so", () => {
    const files: Record<string, string> = {};
    for (let i = 0; i < SEARCH_FILES_MAX + 5; i++) files[`src/d${String(i % 40).padStart(2, "0")}/f${String(i).padStart(5, "0")}.ts`] = "parseOrder\n";
    let t = 0;
    // One tick per look at the clock: the first round gates 10,000 files (within half of the budget) and reads them all,
    // then the time runs out after 2 more are counted; the last 3 never are.
    const r = searchCode(memory(files), OPEN, "parseOrder", { now: () => t++, budgetMs: 2 * SEARCH_FILES_MAX + 2 });
    expect(r).toMatchObject({
      searched: SEARCH_FILES_MAX,
      total: SEARCH_FILES_MAX + 2,
      cut: "Searched 10,000 of at least 10,002 files: a search reads at most 10,000 files; the search stopped at its time limit of 20.002 seconds.",
    });
  });

  it("a search reads at most 10,000 files and counts the rest", () => {
    const files: Record<string, string> = {};
    for (let i = 0; i < SEARCH_FILES_MAX + 5; i++) files[`src/d${String(i % 40).padStart(2, "0")}/f${String(i).padStart(5, "0")}.ts`] = i % 1000 ? "x\n" : "parseOrder\n";
    const r = searchCode(memory(files), OPEN, "parseOrder", { budgetMs: 60_000 });
    expect(r).toMatchObject({ searched: SEARCH_FILES_MAX, total: SEARCH_FILES_MAX + 5, cut: "Searched 10,000 of 10,005 files: a search reads at most 10,000 files." });
  });

  it("a search lists at most 50,000 files", () => {
    const files: Record<string, string> = {};
    for (let i = 0; i < 50_001; i++) files[`src/d${String(i % 100).padStart(3, "0")}/f${String(i).padStart(5, "0")}.ts`] = "x\n";
    const r = searchCode(memory(files), OPEN, "parseOrder", { budgetMs: 60_000 });
    expect(r).toMatchObject({ searched: SEARCH_FILES_MAX, total: 50_000 });
    expect(r.cut).toBe("Searched 10,000 of 50,000 files: the code has more than 50,000 files, and only the first 50,000 were listed; a search reads at most 10,000 files.");
  });

  it("a search reads at most 64 MB of text", () => {
    const text = "a".repeat(MAX_BYTES - 1);
    const files: Record<string, string> = {};
    for (let i = 0; i < 70; i++) files[`f${String(i).padStart(2, "0")}.txt`] = text;
    const r = searchCode(memory(files), OPEN, "parseOrder", { budgetMs: 60_000 });
    // 67 files of 999,999 bytes fit in 64 MB (67,108,864 bytes); the 68th would not.
    expect(r).toMatchObject({ searched: 67, total: 70, cut: "Searched 67 of 70 files: a search reads at most 64 MB of text." });
  });

  it("the 64 MB counts over every round: a later round reads only what is left of it", () => {
    const text = "a".repeat(MAX_BYTES - 1);
    const files: Record<string, string> = {};
    for (let i = 0; i < 70; i++) files[`f${String(i).padStart(2, "0")}.txt`] = text;
    const base = memory(files);
    const budgets: number[] = [];
    // The same files with a batch read of their own, which notes the byte budget each round gives it.
    const batched: CodeSource = {
      ...base,
      *readMany(rels, maxBytes = READ_MANY_MAX_BYTES) {
        budgets.push(maxBytes);
        let used = 0;
        for (const rel of rels) {
          const got = base.read(rel) ?? "";
          if (used + got.length > maxBytes) return;
          used += got.length;
          yield [rel, got];
        }
      },
    };
    for (const source of [base, batched]) {
      let t = 0;
      // Each file the gate looks at takes 1 ms of 120: round one gates 61 files (past half of the budget), round two the other 9.
      const gate: CodeGate = {
        ...OPEN,
        allows: () => {
          t++;
          return true;
        },
      };
      const r = searchCode(source, gate, "parseOrder", { now: () => t, budgetMs: 120 });
      expect(r).toMatchObject({ searched: 67, total: 70, cut: "Searched 67 of 70 files: a search reads at most 64 MB of text." });
    }
    expect(budgets).toEqual([READ_MANY_MAX_BYTES, READ_MANY_MAX_BYTES - 61 * (MAX_BYTES - 1)]);
  });

  it("a batch read stops before the file that would take it past the byte budget it is given: on disk, at a git commit, in a draft", () => {
    const rels = ["a.ts", "b.ts", "c.ts"];
    const { dir, sha } = committed({ "a.ts": "1234\n", "b.ts": "5678\n", "c.ts": "9abc\n" });
    const disk = new DiskCode(dir);
    expect([...disk.readMany(rels, 10)]).toEqual([
      ["a.ts", "1234\n"],
      ["b.ts", "5678\n"],
    ]);
    expect([...new GitCode(dir, "", sha, "HEAD").readMany(rels, 10)]).toEqual([
      ["a.ts", "1234\n"],
      ["b.ts", "5678\n"],
    ]);
    // In a draft a planned text counts too: 5 + 8 bytes is past 10.
    const plan = new CodePlan(tmpDir());
    plan.write("b.ts", "planned\n", null);
    expect([...new OverlayCode(disk, plan).readMany(rels, 10)]).toEqual([["a.ts", "1234\n"]]);
    // With no budget given, the 64 MB cap.
    expect([...disk.readMany(rels)]).toHaveLength(3);
  });
});

describe("versions", () => {
  it("a draft: its planned code is searched, its planned removals are gone, main is unchanged", () => {
    const dir = folder(STYLES);
    const disk = new DiskCode(dir);
    const plan = new CodePlan(tmpDir());
    plan.write("src/new/fresh.ts", "export const parseOrder = 2;\n", null);
    plan.write("src/orders/parse_order.py", "def other():\n    pass\n", disk.read("src/orders/parse_order.py"));
    plan.remove("src/api/legacy.js", disk.read("src/api/legacy.js"));
    const draft = searchCode(new OverlayCode(disk, plan), OPEN, "parseOrder");
    const paths = draft.files.map((f) => f.path);
    expect(paths).toContain("src/new/fresh.ts");
    expect(paths).not.toContain("src/orders/parse_order.py");
    expect(paths).not.toContain("src/api/legacy.js");
    expect(draft).toMatchObject({ searched: 8, total: 8, cut: null });
    expect(summary(searchCode(disk, OPEN, "parseOrder"))).toEqual(STYLES_ORDER);
  });

  it("a git version: the committed files, whatever the folder holds now", () => {
    const { dir, sha } = committed(STYLES);
    const atCommit = JSON.stringify(searchCode(new DiskCode(dir), OPEN, "parseOrder"));
    fs.writeFileSync(path.join(dir, "src/api/legacy.js"), "nothing\n");
    fs.rmSync(path.join(dir, "src/orders/parse_order.py"));
    const code = new GitCode(dir, "", sha, "HEAD");
    expect(JSON.stringify(searchCode(code, OPEN, "parseOrder"))).toBe(atCommit);
    expect(code.list("src").map((e) => e.name)).toEqual(["api", "orders", "web"]);
    expect(code.list("src/orders/parseOrder.ts")).toEqual([]);
    expect(code.files({ under: "src/orders" })).toEqual(["src/orders/ParseOrder.java", "src/orders/parseOrder.ts", "src/orders/parse_order.py"]);
  });

  it("a git version starts the same few git processes whatever the number of files", () => {
    const processes = (n: number) => {
      const files: Record<string, string> = {};
      for (let i = 0; i < n; i++) files[`src/f${i}.ts`] = `export const ${i % 2 ? "parseOrder" : "other"} = ${i};\n`;
      const { dir, sha } = committed(files);
      const code = new GitCode(dir, "", sha, "HEAD");
      spawned.git = 0;
      const r = searchCode(code, OPEN, "parseOrder", { limit: 100 });
      const first = spawned.git;
      spawned.git = 0;
      searchCode(code, OPEN, "parseOrder");
      return { first, again: spawned.git, total: r.total, found: r.files.length };
    };
    const small = processes(4);
    const large = processes(120);
    expect(small).toMatchObject({ total: 4, found: 2 });
    expect(large).toMatchObject({ total: 120, found: 60 });
    // One ls-tree, one cat-file --batch-check and one cat-file --batch; a second search needs only the --batch.
    expect(small.first).toBe(3);
    expect(large.first).toBe(small.first);
    expect(large.again).toBe(1);
  });

  it("a git version of a code folder inside the repository lists and reads its files", () => {
    const { dir } = committed({ "code/src/a.ts": "export const parseOrder = 1;\n", "other/b.ts": "parseOrder\n" });
    const code = new GitCodes(path.join(dir, "code")).at("HEAD");
    expect(code.kind("src/a.ts")).toBe("file");
    expect(code.kind("src")).toBe("dir");
    expect(code.list("")).toEqual([{ name: "src", type: "dir" }]);
    expect(code.read("src/a.ts")).toBe("export const parseOrder = 1;\n");
    expect(searchCode(code, OPEN, "parseOrder").files.map((f) => f.path)).toEqual(["src/a.ts"]);
  });
});

describe("definitions", () => {
  const marks = (r: ReturnType<typeof searchCode>) => r.files.map((f) => [f.path, f.def ?? false, f.lines.filter((l) => l.def).map((l) => l.line)]);

  it("marks the definition's line, shows it among the three lines and puts its file first", () => {
    const code = memory({
      "src/run.ts": "run();\nrun();\n",
      "src/b.ts": "run();\nrun();\nrun();\nrun();\n\nexport function run() {}\n",
    });
    const r = searchCode(code, OPEN, "run");
    expect(marks(r)).toEqual([
      ["src/b.ts", true, [6]],
      ["src/run.ts", false, []],
    ]);
    // Three lines, the marked one among them, printed in line order.
    expect(r.files[0]!.lines.map((l) => l.line)).toEqual([1, 2, 6]);
    expect(r.files[0]!.lines[0]).not.toHaveProperty("def");
    expect(r.files[1]).not.toHaveProperty("def");
    expect(JSON.stringify(searchCode(code, OPEN, "run"))).toBe(JSON.stringify(r));
  });

  it("marks a definition in another naming style, never a part of a longer name, a comment or a language without patterns", () => {
    const code = memory({
      "a.py": "def parse_order(x):\n    return x\n",
      "b.ts": "// function parseOrder() {}\n/*\nfunction parseOrder() {}\n*/\nparseOrder();\n",
      "c.ts": "function parseOrders() {}\n",
      "d.md": "function parseOrder() {}\n",
      "e.sql": "function parseOrder() {}\n",
    });
    const r = searchCode(code, OPEN, "parseOrder");
    expect(marks(r).filter(([, def]) => def)).toEqual([["a.py", true, [1]]]);
    expect(r.files.find((f) => f.path === "c.ts")?.match).toBe("part");
    expect(r.files).toHaveLength(5);
  });

  it("gives no marks for a query that names a member", () => {
    const code = memory({ "a.ts": "function run() {} // x\nconst a = Job.run;\nJob#run;\nJob::run;\n" });
    expect(searchCode(code, OPEN, "run").files[0]?.def).toBe(true);
    for (const q of ["Job.run", "Job::run", "Job#run"]) expect(searchCode(code, OPEN, q).files[0]).not.toHaveProperty("def");
  });
});

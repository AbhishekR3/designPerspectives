/** The order in which pieces of files are found (Wave 14b): the same twice and whatever order the files come in, ties by path and then by place, rarer words and names first, a short piece no better than one of the usual length, the definition before the rest of a long function, tests lower unless they are asked for, the options of `rank`, and what `enoughFor` lets through; going through the files says how many there are and what cut it, its time counts only what is made, and when it is up, or memory is full, the search goes on for a second at what is there, one search makes entries at a time and gives its turn on after each batch, and four are at work at once. */

import { describe, expect, it, vi } from "vitest";
import { queryWords } from "../../src/assistant/retrieval/query.js";
import { bringUpToDate, BUSY, enoughFor, GO_ON_MS, INDEX_BYTES_MAX, INDEX_FILES_MAX, rank, using, type UpToDate } from "../../src/assistant/retrieval/search.js";
import { dropIndexOf, SEARCH_MAX_BYTES, storeOf, trimMemory, WordStore } from "../../src/assistant/retrieval/store.js";
import { tmpDir } from "./helpers.js";
import { findOnDisk, goThrough, memoryCode, newStore, openGate, projectDir, randomTexts, rankedIn, write, type Files } from "./retrievalFixture.js";

const at = async (...a: Parameters<typeof rankedIn>): Promise<string[]> => (await rankedIn(...a)).map((r) => r.at);
/** A function long enough to be a piece of its own, with `words` in it. */
const fn = (name: string, words: string): string => `function ${name}() {\n${Array.from({ length: 12 }, (_, i) => `  use(step${i}, value${i}, more${i}, rest${i});\n`).join("")}  // ${words}\n}\n`;

describe("the order", () => {
  /** Files with words at random, the same for each run. */
  const files = ((): Files => {
    const texts = randomTexts(["order ", "import ", "payment ", "stock ", "\n", "\n\n", "function run() {\n", "}\n", "value ", "x1 "], 120, 60);
    const kinds = ["src/a%.ts", "docs/a%.md", "tests/a%.ts", "data/a%.yaml"];
    return Object.fromEntries(texts.map((t, i) => [kinds[i % 4]!.replace("%", String(i)), t]));
  })();
  const question = "how are order imports and payments stored";

  it("is the same twice, in another process, and whatever order the files come in", async () => {
    const first = await rankedIn(files, question);
    expect(first.length).toBeGreaterThan(50);
    expect(await rankedIn(files, question)).toEqual(first);
    const backwards = Object.fromEntries(Object.entries(files).reverse());
    expect(await rankedIn(backwards, question)).toEqual(first);
  });

  it("does not depend on what else the store holds, or on what was searched before", async () => {
    const first = await rankedIn(files, question);
    const store = newStore();
    await rankedIn({ "old/b.ts": "order order import payment stock\n", "src/a0.ts": "order\n" }, "stock value", {}, store);
    expect(await rankedIn(files, question, {}, store)).toEqual(first);
  });

  it("the score counts first, then the path, then the place in the file", async () => {
    const same = fn("sameName", "zebra");
    const files = { "b.ts": same, "a.ts": `${same}\n${same}`, "a/z.ts": same };
    const rows = await rankedIn(files, "zebra");
    expect(rows.map((r) => r.at)).toEqual(["a.ts:1", "a.ts:17", "a/z.ts:1", "b.ts:1"]);
    expect(new Set(rows.map((r) => r.score)).size).toBe(1);
  });

  it("a rare word counts more than a common one, and more of the words more than one of them", async () => {
    const files: Files = { "rare.ts": "const zebra = 1;\n", "both.ts": "const zebraOrder = 1;\n" };
    for (let i = 0; i < 20; i++) files[`common${i}.ts`] = `const order${i} = order;\n`;
    const found = await at(files, "zebra order");
    expect(found.slice(0, 2)).toEqual(["both.ts:1", "rare.ts:1"]);
  });

  it("a word in the name of a definition or in the path counts more than one in the text", async () => {
    const files = { "a.ts": fn("other", "zebra"), "b.ts": fn("zebra", "other"), "c.ts": fn("other", "nothing"), "zebra/d.ts": fn("other", "nothing") };
    const found = await at(files, "zebra");
    expect(found).toHaveLength(3);
    expect(found[found.length - 1]).toBe("a.ts:1");
    expect(found).toContain("zebra/d.ts:1");
  });

  describe("a piece that is", () => {
    /** One piece of `n` words, one of them a zebra. */
    const text = (n: number): string => `zebra${" xx".repeat(n - 1)}\n`;
    const files = {
      "short.txt": text(2),
      "usual.txt": text(100),
      "long.txt": text(150),
      "longer.txt": text(300),
      "longest.txt": text(900),
      ...Object.fromEntries([1, 2, 3, 4, 5, 6, 7, 8].map((i) => [`other${i}.txt`, "yy ".repeat(100)])),
    };
    const scores = async (): Promise<Record<string, number>> => Object.fromEntries((await rankedIn(files, "zebra")).map((r) => [r.at.split(".")[0], r.score]));
    // The average piece has about 180 words.
    it("shorter than the average is not better for it", async () => {
      const s = await scores();
      expect([s.short, s.long]).toEqual([s.usual, s.usual]);
    });
    it("longer than the average counts less, up to twice the average", async () => {
      const s = await scores();
      expect(s.longer!).toBeLessThan(s.usual!);
      expect(s.longest!).toBeLessThan(s.longer!);
      const more = Object.fromEntries((await rankedIn({ ...files, "longest.txt": text(990) }, "zebra")).map((r) => [r.at.split(".")[0], r.score]));
      expect(more.longest).toBe(s.longest);
    });
  });

  it("nothing is found for a question with no words, in no files, or with words that are nowhere", async () => {
    expect(await at({ "a.ts": "order\n" }, "how does it work")).toEqual([]);
    expect(await at({}, "order")).toEqual([]);
    expect(await at({ "a.ts": "order\n" }, "zebra")).toEqual([]);
  });

  describe("a function longer than a piece, in a file that is named like it", () => {
    /** `close_account.py` of `n` lines, among other files of the usual kind. */
    const folder = (n: number): Files => ({
      "src/close_account.py": `def close_account(amount):\n${Array.from({ length: n - 2 }, (_, i) => `    total = total + rate_${i % 7} * amount  # step ${i}\n`).join("")}    return total\n`,
      ...Object.fromEntries(["orders", "payments", "refunds", "stock", "users"].map((name) => [`src/${name}.ts`, `${fn(`load${name}`, "account")}\n${fn(`save${name}`, name)}`])),
    });
    it.each([45, 60, 90, 130])("of %i lines: the piece with its first line comes first", async (n) => {
      for (const q of ["close_account", "close account"]) expect((await at(folder(n), q))[0], q).toBe("src/close_account.py:1");
    });
    it("in a file with another name, all of its pieces are found by its name", async () => {
      const files = { "src/ledger.py": folder(90)["src/close_account.py"]! };
      for (const q of ["close_account", "close account"]) expect((await at(files, q)).sort(), q).toEqual(["src/ledger.py:1", "src/ledger.py:41", "src/ledger.py:81"]);
    });
  });

  it("two words that code has as one name count less than a word as it was typed", async () => {
    const files = { "a.ts": "const parseorder = 1;\n", "b.ts": "const zebra = 1;\n" };
    expect(await at(files, "parse order zebra")).toEqual(["b.ts:1", "a.ts:1"]);
    expect(await at(files, "parseorder zebra")).toEqual(["a.ts:1", "b.ts:1"]);
  });

  it("the words a piece has are told as the question says them", async () => {
    const [first] = await rankedIn({ "a.ts": "function parseOrder() {}\n" }, "Where do we Parse Order?");
    expect(first!.said).toEqual(["parse", "order", "parse order"]);
  });
});

describe("tests and samples", () => {
  const files = { "tests/orders.ts": "zebra order\n", "z/orders.ts": "zebra order\n" };
  it("count less than the code they are about, though their path comes first", async () => {
    expect(await at(files, "zebra order")).toEqual(["z/orders.ts:1", "tests/orders.ts:1"]);
  });
  it("count the same when the question asks for them", async () => {
    for (const q of ["zebra order tests", "test zebra order", "zebra order example"]) {
      const rows = await rankedIn(files, q);
      expect(
        rows.map((r) => r.at),
        q,
      ).toEqual(["tests/orders.ts:1", "z/orders.ts:1"]);
      expect(rows[0]!.score, q).toBeGreaterThanOrEqual(rows[1]!.score);
    }
  });
  it("count less even where they say more of the word", async () => {
    expect(await at({ "tests/a.ts": "zebra\nzebra\nzebra\n", "z.ts": "zebra\n" }, "zebra")).toEqual(["z.ts:1", "tests/a.ts:1"]);
  });
});

describe("the options", () => {
  const files = {
    "src/a.ts": [1, 2, 3, 4].map((i) => fn(`zebra${"abcd"[i - 1]}`, "zebra")).join("\n"),
    "src/b.ts": fn("b", "zebra"),
    "docs/c.md": "zebra\n",
    "conf/d.yaml": "zebra: 1\n",
  };

  it("limit and perFile leave out what is lower, and change no order", async () => {
    const all = await at(files, "zebra");
    expect(all).toHaveLength(7);
    expect(await at(files, "zebra", { limit: 3 })).toEqual(all.slice(0, 3));
    const two = await at(files, "zebra", { perFile: 2 });
    expect(two).toEqual(all.filter((a) => !a.startsWith("src/a.ts") || all.filter((b) => b.startsWith("src/a.ts")).indexOf(a) < 2));
    expect(await at(files, "zebra", { perFile: 1, limit: 2 })).toEqual((await at(files, "zebra", { perFile: 1 })).slice(0, 2));
    expect(await at(files, "zebra", { limit: 0 })).toEqual([]);
  });

  it("classes: only those compete, and the figures are of them alone", async () => {
    const only = await rankedIn(files, "zebra", { classes: new Set(["code"]) });
    expect(only.map((r) => r.at.split(":")[0]).sort()).toEqual(["src/a.ts", "src/a.ts", "src/a.ts", "src/a.ts", "src/b.ts"]);
    const { "docs/c.md": _doc, "conf/d.yaml": _data, ...code } = files;
    expect(only).toEqual(await rankedIn(code, "zebra"));
  });

  it("enough: what a piece must have to count, after the figures are made", async () => {
    const q = "zebra order";
    const both = { "a.ts": "zebra\n", "b.ts": "zebra order\n", "c.ts": "order\n" };
    const some = await rankedIn(both, q, { enough: (found) => found.length >= 2 });
    expect(some).toEqual((await rankedIn(both, q)).filter((r) => r.at === "b.ts:1"));
  });
});

describe("enoughFor: what may be sent without anyone having asked for the file", () => {
  const enough = async (text: string, question: string): Promise<boolean> => {
    const words = queryWords(question);
    return (await at({ "a.ts": text }, question, { enough: enoughFor(words) })).length > 0;
  };
  it("a name as it was typed, or two different words that say something", async () => {
    expect(await enough("function parseOrder() {}\n", "where is parseOrder")).toBe(true);
    expect(await enough("parse the order\n", "parse and order")).toBe(true);
    expect(await enough("payment for an order\n", "orders of a payment")).toBe(true);
  });
  it("not one word of several, twice either, nor words of dp or of any code, nor two words that are one pair", async () => {
    expect(await enough("order order orders\n", "which orders are paid")).toBe(false);
    expect(await enough("the container file and the component\n", "which container file has the component")).toBe(false);
    expect(await enough("container component\n", "order container component")).toBe(false);
    expect(await enough("const parseorder = 1;\n", "parse order")).toBe(false);
  });
  it("a question with one word that says something is about that word", async () => {
    expect(await enough("retry(3);\n", "where do we retry?")).toBe(true);
    expect(await enough("order\n", "which container has the orders")).toBe(true);
    expect(await enough("the container\n", "which container has the orders")).toBe(false);
  });
});

describe("going through the files", () => {
  it("counts what the gate allows, and is not cut when it reads all of it", async () => {
    const files = { "a.ts": "order\n", "b.ts": "order\n", "closed.ts": "order\n", "c.lock": "order\n", "gone.ts": "order\n" };
    const code = memoryCode(files);
    const r = await goThrough(newStore(), { ...code, read: (p) => (p === "gone.ts" ? null : code.read(p)) }, openGate({ allows: (p) => p !== "closed.ts" }));
    expect([r.searched, r.total, r.counted, [...r.cuts]]).toEqual([3, 3, true, []]);
    expect(r.docs.map((d) => d.id)).toEqual(["a.ts", "b.ts"]);
  });

  it("a path that is not clean, or leads out of the folder, is never read", async () => {
    const asked: string[] = [];
    const paths = ["../a.ts", "/etc/a.ts", "./a.ts", "a/../b.ts", "a\\b.ts", "ok.ts"];
    const code = { ...memoryCode({}), read: (p: string) => (asked.push(p), "order\n") };
    const r = await goThrough(newStore(), code, openGate(), {}, paths);
    expect([asked, r.total]).toEqual([["ok.ts"], 1]);
  });

  it("stops at the number of files a search reads, code first, and says how many there are", async () => {
    const files = new Map([["README.md", "order\n"]]);
    for (let i = 0; i < INDEX_FILES_MAX; i++) files.set(`src/f${i}.ts`, "x\n");
    const r = await goThrough(newStore(), memoryCode(files));
    expect([r.searched, r.total, r.counted, [...r.cuts]]).toEqual([INDEX_FILES_MAX, INDEX_FILES_MAX + 1, true, ["files"]]);
    expect(r.docs.some((d) => d.id === "README.md")).toBe(false);
    files.delete("README.md");
    expect([...(await goThrough(newStore(), memoryCode(files))).cuts]).toEqual([]);
  });

  it("stops at the amount of text a search reads, and says how many there are", async () => {
    const mb = "x ".repeat(400_000);
    const files = new Map(Array.from({ length: 90 }, (_, i) => [`f${i}.ts`, mb]));
    const r = await goThrough(newStore(), memoryCode(files));
    expect([...r.cuts]).toEqual(["bytes"]);
    expect(r.searched).toBe(Math.floor(INDEX_BYTES_MAX / mb.length));
    expect([r.total, r.counted]).toEqual([90, true]);
  });

  it("a limit that left nothing out is no cut: every file behind it is closed", async () => {
    const open = (p: string): boolean => !p.startsWith("z");
    const many = new Map([...Array.from({ length: INDEX_FILES_MAX }, (_, i) => `src/f${i}.ts`), "z1.ts", "z2.ts"].map((p) => [p, "x\n"]));
    const r = await goThrough(newStore(), memoryCode(many), openGate({ allows: open }));
    expect([r.searched, r.total, r.counted, [...r.cuts]]).toEqual([INDEX_FILES_MAX, INDEX_FILES_MAX, true, []]);
    const mb = "x ".repeat(400_000);
    const fit = Math.floor(INDEX_BYTES_MAX / mb.length);
    const large = new Map([...Array.from({ length: fit }, (_, i) => `f${i}.ts`), "z1.ts", "z2.ts"].map((p) => [p, mb]));
    const l = await goThrough(newStore(), memoryCode(large), openGate({ allows: open }));
    expect([l.searched, l.total, l.counted, [...l.cuts]]).toEqual([fit, fit, true, []]);
  });

  it("stops where the words of the files would take too much memory, and says how many files there are", async () => {
    const files = new Map(Array.from({ length: 10 }, (_, i) => [`f${i}.ts`, `order ${i}\n`]));
    const each = vi.spyOn(WordStore.prototype, "cost").mockReturnValue(SEARCH_MAX_BYTES / 3);
    const store = newStore();
    const r = await goThrough(store, memoryCode(files));
    expect([r.searched, r.total, r.counted, [...r.cuts], r.docs.map((d) => d.id)]).toEqual([3, 10, true, ["words"], ["f0.ts", "f1.ts", "f2.ts"]]);
    each.mockRestore();
    expect((await goThrough(store, memoryCode(files))).cuts.size).toBe(0);
  });

  it("other files that were not listed: not everything was searched, and nobody knows how many there are", async () => {
    const files = memoryCode({ "a.ts": "order\n" });
    const r = await bringUpToDate(newStore(), files, openGate(), files.files(), { budgetMs: null, more: true });
    expect([r.searched, r.total, r.counted, [...r.cuts]]).toEqual([1, 1, false, ["list"]]);
  });

  describe("its time counts only the making of entries", () => {
    /** 100 files (or `files`) on a disk that takes `read` milliseconds for each, and `make` for the entry of each, by the clock of the search. */
    function slow(o: { read: number; make: number; judge?: number; files?: number }) {
      let t = 0;
      const code = memoryCode(new Map(Array.from({ length: o.files ?? 100 }, (_, i) => [`f${String(i).padStart(4, "0")}.ts`, `order ${i}\n`])));
      const read: string[] = [];
      const source = { ...code, read: (p: string) => ((t += o.read), read.push(p), code.read(p)) };
      const gate = openGate({ allows: () => ((t += o.judge ?? 0), true), mask: (_p, text) => ((t += o.make), text) });
      const store = newStore();
      const search = (budgetMs: number, paths = code.files()): Promise<UpToDate> => goThrough(store, source, gate, { budgetMs, now: () => t }, paths);
      /** Puts a text of no file of these into the index. */
      const hold = (text: string): unknown => store.add(store.keyOf("x.ts", text), "x.ts", text, (x) => x);
      return { gate, files: code.files(), read, search, hold, now: () => t, pass: (ms: number) => void (t += ms) };
    }

    /** Someone else's search that has the turn until it is told to end. */
    async function turnTaken(): Promise<() => Promise<void>> {
      let free = (): void => {};
      const held = using(newStore(), { budgetMs: null }, async (work) => {
        await work.entry("k", "a.ts", "order\n", (t) => t);
        await new Promise<void>((r) => (free = r));
      });
      await new Promise((r) => setTimeout(r, 0));
      return async () => (free(), void (await held));
    }

    it("a disk however slow: each search makes as much as its time allows, until all is there", async () => {
      for (const read of [0, 1_000, 60_000]) {
        const s = slow({ read, make: 100 });
        const came: number[] = [];
        for (let i = 0; i < 6; i++) came.push((await s.search(2_000)).searched);
        expect(came, `${read} ms a file`).toEqual([20, 40, 60, 80, 100, 100]);
      }
    });

    it("an entry that takes longer than all of the time: one for each search", async () => {
      const s = slow({ read: 0, make: 5_000 });
      expect([(await s.search(2_000)).searched, (await s.search(2_000)).searched, (await s.search(2_000)).searched]).toEqual([1, 2, 3]);
    });

    it("a folder that is all there is never cut, however slow its disk and its gate, and however short the time", async () => {
      const s = slow({ read: 60_000, make: 100, judge: 500 });
      await s.search(Infinity);
      for (const budget of [2_000, 1]) {
        const r = await s.search(budget);
        expect([r.searched, r.total, r.counted, [...r.cuts]], `${budget} ms`).toEqual([100, 100, true, []]);
      }
      expect(s.gate.masked).toHaveLength(100);
    });

    it("what is there already is found when the time is up, also behind the files that are missing", async () => {
      const s = slow({ read: 0, make: 100 });
      await s.search(Infinity, s.files.slice(90));
      const r = await s.search(2_000);
      expect([r.searched, r.total, [...r.cuts]]).toEqual([30, 100, ["time"]]);
      expect(r.docs.map((d) => d.id)).toEqual([...s.files.slice(0, 20), ...s.files.slice(90)]);
    });

    it("waiting for the turn counts too, but no turn is needed for what is there", async () => {
      const s = slow({ read: 0, make: 0 });
      await s.search(Infinity);
      const free = await turnTaken();
      expect((await s.search(20)).cuts.size).toBe(0);
      const other = slow({ read: 0, make: 0 });
      expect([...(await other.search(20)).cuts]).toEqual(["time"]);
      await free();
      expect((await other.search(20)).searched).toBe(100);
    });

    it("waiting for the turn has a time of its own: a search that got it late makes as much as any other", async () => {
      const s = slow({ read: 0, make: 100 });
      const free = await turnTaken();
      const waits = s.search(2_000);
      s.pass(1_500);
      await free();
      expect((await waits).searched).toBe(20);
    });

    it("that time is one for the whole search: what the first wait took is gone for the next", async () => {
      const s = slow({ read: 0, make: 1, files: 300 });
      const free = await turnTaken();
      const start = performance.now();
      const waits = s.search(20_000);
      s.pass(19_980);
      const next = turnTaken(); // it is behind, and gets the turn after the first batch
      await free();
      const r = await waits;
      expect([r.searched, r.total, [...r.cuts]]).toEqual([256, 300, ["time"]]);
      expect(performance.now() - start).toBeLessThan(10_000);
      await (
        await next
      )();
    });

    it("when it is up, the search looks for a second more at the files that are there already, in later batches too", async () => {
      const there = (s: ReturnType<typeof slow>): string[] => s.files.slice(1_500, 1_600);
      const quick = slow({ read: 0, make: 100, files: 2_000 });
      await quick.search(Infinity, there(quick));
      const all = await quick.search(2_000);
      expect([all.searched, all.total, [...all.cuts]]).toEqual([120, 2_000, ["time"]]);
      expect(all.docs.map((d) => d.id)).toEqual([...quick.files.slice(0, 20), ...there(quick)]);
      expect((await quick.search(2_000)).searched).toBe(140); // the next twenty
      // The same on a slow disk: it is not there yet when the second is over.
      const slower = slow({ read: 1, make: 100, files: 2_000 });
      await slower.search(Infinity, there(slower));
      const start = slower.now();
      const some = await slower.search(2_000);
      expect([some.searched, some.total, [...some.cuts]]).toEqual([20, 2_000, ["time"]]);
      const more = slower.now() - start - 2_000;
      expect(more).toBeGreaterThanOrEqual(GO_ON_MS);
      expect(more).toBeLessThanOrEqual(GO_ON_MS + 2 * 256); // the batch it is at when the time is up, and the one when the second is
    });

    it("when there is no memory for more entries it goes on for that second too", async () => {
      const [quick, slower] = [slow({ read: 0, make: 100, files: 2_000 }), slow({ read: 1, make: 100, files: 2_000 })];
      const there = quick.files.slice(1_500, 1_600);
      for (const s of [quick, slower]) await s.search(Infinity, there);
      // A search of another project has all of it.
      const other = storeOf({ root: tmpDir(), codeRoot: null });
      other.users++;
      const size = vi.spyOn(WordStore.prototype, "bytes", "get").mockReturnValue(1024 ** 3);
      try {
        const [all, none] = [await quick.search(2_000), await slower.search(2_000)];
        expect([all.docs.map((d) => d.id), all.total, [...all.cuts]]).toEqual([there, 2_000, ["room"]]);
        expect([none.docs, none.total, [...none.cuts]]).toEqual([[], 2_000, ["room"]]);
      } finally {
        size.mockRestore();
        other.users--;
      }
    });

    it("how far it comes tells nothing of what else the index holds", async () => {
      const [plain, other] = [slow({ read: 1, make: 100, files: 2_000 }), slow({ read: 1, make: 100, files: 2_000 })];
      for (let i = 0; i < 30; i++) other.hold(`hidden ${i}\n`);
      const [a, b] = [await plain.search(2_000), await other.search(2_000)];
      const told = (r: UpToDate): unknown => [r.searched, r.total, r.counted, [...r.cuts], r.docs.map((d) => d.id)];
      expect(told(b)).toEqual(told(a));
      expect([other.read, other.now()]).toEqual([plain.read, plain.now()]);
    });
  });

  describe("four searches at once in the whole process", () => {
    /** Searches that stay at work until they are let go. */
    function holdAll(n: number) {
      const go: (() => void)[] = [];
      const done = Array.from({ length: n }, (_, i) => using(newStore(), { budgetMs: null }, () => new Promise<number>((r) => go.push(() => r(i)))));
      return { go, done };
    }
    const tick = (): Promise<void> => new Promise((r) => setTimeout(r, 5));

    it("one more waits for a place until its time is up, and one without a limit until it has one", async () => {
      const { go, done } = holdAll(4);
      await tick();
      expect(go).toHaveLength(4);
      let ran = 0;
      const store = newStore();
      expect(await using(store, { budgetMs: 20 }, async () => ran++)).toBe(BUSY);
      expect([ran, store.users]).toEqual([0, 0]);
      const [patient, next] = [using(store, { budgetMs: null }, async () => ++ran), using(store, { budgetMs: null }, async () => ++ran)];
      await tick();
      expect(ran).toBe(0);
      go[2]!();
      expect([await done[2], await patient, await next]).toEqual([2, 1, 2]); // in the order they came
      expect(store.users).toBe(0);
      for (const i of [0, 1, 3]) go[i]!();
      expect(await Promise.all(done)).toEqual([0, 1, 2, 3]);
    });

    it("a search that fails, is stopped, or whose project goes while it waits gives its place back", async () => {
      for (let i = 0; i < 6; i++) await expect(using(newStore(), { budgetMs: null }, () => Promise.reject(new Error("broken")))).rejects.toThrow("broken");
      for (let i = 0; i < 6; i++) expect(await using(newStore(), { budgetMs: null, signal: AbortSignal.abort() }, async () => 1)).toBeNull();
      const { go, done } = holdAll(4);
      await tick();
      const removed = newStore();
      let ran = false;
      const waits = using(removed, { budgetMs: null }, async () => (ran = true));
      removed.close();
      go[0]!();
      expect([await waits, ran, removed.users]).toEqual([null, false, 0]);
      for (const g of go.slice(1)) g();
      await Promise.all(done);
      const after = holdAll(4);
      await tick();
      expect(after.go).toHaveLength(4);
      for (const g of after.go) g();
      await Promise.all(after.done);
    });

    it("the index of a project whose search waits is not dropped for others, and the search stops when the project goes", async () => {
      const root = projectDir();
      const { go, done } = holdAll(4);
      await tick();
      const store = storeOf({ root, codeRoot: root });
      store.add(store.keyOf("a.ts", "order\n"), "a.ts", "order\n", (text) => text);
      let ran = false;
      const waits = using(store, { budgetMs: null }, async () => (ran = true));
      await tick();
      trimMemory(storeOf({ root: tmpDir(), codeRoot: null }), 0);
      const kept = storeOf({ root, codeRoot: root }) === store;
      dropIndexOf(root);
      for (const g of go) g();
      expect([kept, await waits, ran, store.users]).toEqual([true, null, false, 0]);
      await Promise.all(done);
    });

    it("find says that it did not look, and finds everything once there is a place", async () => {
      const root = projectDir();
      const file = { "a.ts": "const order = 1;\n" };
      write(root, file);
      const { go, done } = holdAll(4);
      await tick();
      expect(await findOnDisk(root, "order", { budgetMs: 20 })).toEqual({ files: [], cut: "The files were not searched: other searches are still at work. Search again in a moment." });
      for (const g of go) g();
      await Promise.all(done);
      expect(await findOnDisk(root, "order", { budgetMs: 20 })).toMatchObject({ files: [{ path: "a.ts" }], cut: null });
    });
  });

  it("makes entries for one search at a time, and each gets all of its files", async () => {
    const store = newStore();
    const files = new Map(Array.from({ length: 300 }, (_, i) => [`f${i}.ts`, `order ${i}\n`]));
    const gate = openGate();
    const all = await Promise.all([1, 2, 3].map(() => goThrough(store, memoryCode(files), gate)));
    for (const r of all) expect([r.searched, r.docs.length, r.cuts.size]).toEqual([300, 300, 0]);
    expect(gate.masked).toHaveLength(300); // none of them was made twice
  });

  describe("searches of several projects", () => {
    /** Goes through `n` files that nobody has read yet and notes each in `log`. The clock runs fast, so that the search gives way to others after each file. */
    const start = (log: string[], name: string, n: number, budgetMs: number | null = null, hold = 0, store = newStore()): Promise<UpToDate> => {
      const files = memoryCode(new Map(Array.from({ length: n }, (_, i) => [`f${i}.ts`, `order ${i}\n`])));
      const gate = openGate({
        mask: (_p, text) => {
          log.push(name);
          for (const end = performance.now() + hold; performance.now() < end;);
          return text;
        },
      });
      return bringUpToDate(store, files, gate, files.files(), { budgetMs, ...(budgetMs === null ? { now: () => performance.now() * 1_000 } : {}) });
    };

    it("make their entries one after the other, in the order they came", async () => {
      const log: string[] = [];
      const all = await Promise.all(["a", "b", "c"].map((name) => start(log, name, 20)));
      expect(log.join("")).toBe("a".repeat(20) + "b".repeat(20) + "c".repeat(20));
      expect(all.map((r) => r.docs.length)).toEqual([20, 20, 20]);
    });

    it("a long one gives its turn to the others after each batch, and gets it back", async () => {
      const log: string[] = [];
      const all = await Promise.all([start(log, "a", 600), start(log, "b", 300), start(log, "c", 3)]);
      const runs = log
        .join("")
        .match(/(.)\1*/g)!
        .map((r) => `${r[0]}${r.length}`);
      expect(runs).toEqual(["a256", "b256", "c3", "a256", "b44", "a88"]);
      expect(all.map((r) => r.docs.length)).toEqual([600, 300, 3]);
    });

    it("one whose project is removed while it waits reads nothing more, and gives its turn to the next", async () => {
      const log: string[] = [];
      const removed = newStore();
      const all = [start(log, "a", 20), start(log, "b", 20, null, 0, removed), start(log, "c", 20)];
      removed.close();
      const [a, b, c] = await Promise.allSettled(all);
      expect([a!.status, b!.status, c!.status]).toEqual(["fulfilled", "rejected", "fulfilled"]);
      expect(log.join("")).toBe("a".repeat(20) + "c".repeat(20));
    });

    it("one whose time is up before its turn came says so, and the one behind it still gets its turn", async () => {
      const log: string[] = [];
      let first = true;
      const long = start(log, "a", 60, null, 5).finally(() => (first = false));
      const short = await start(log, "b", 3, 40);
      expect([short.searched, short.total, [...short.cuts], first]).toEqual([0, 3, ["time"], true]);
      const last = start(log, "c", 3);
      expect((await long).docs).toHaveLength(60);
      expect((await last).docs).toHaveLength(3);
      expect(log).toEqual([...Array<string>(60).fill("a"), "c", "c", "c"]);
    });
  });

  it("a search of someone who is gone stops, and the next one gets its turn", async () => {
    const files = memoryCode(new Map(Array.from({ length: 50 }, (_, i) => [`f${i}.ts`, `order ${i}\n`])));
    const store = newStore();
    const gone = new AbortController();
    const gate = openGate({
      mask: (_p, t) => {
        gone.abort();
        return t;
      },
    });
    await expect(bringUpToDate(store, files, gate, files.files(), { budgetMs: null, signal: gone.signal })).rejects.toThrow();
    expect(gate.masked).toHaveLength(1);
    const next = await goThrough(store, files);
    expect(next.docs).toHaveLength(50);
    expect(rank(store, next.docs, queryWords("order"), { limit: 100 })).toHaveLength(50);
  });
});

/** The words of the word index and of a question (Wave 14b): a name is found whole and by its parts in every naming style, words that JavaScript objects have too are plain words, endings, asking words, weak words and pairs, the limit of a question, and `tokenize` gives what it gave before its trim was made linear. */

import { describe, expect, it } from "vitest";
import { formsOf, QUERY_WORDS_MAX, queryWords } from "../../src/assistant/retrieval/query.js";
import { nameWords as fromSearch, styleVariants as stylesFromSearch } from "../../src/core/codeSearch.js";
import { CodeWords, foldAccents, IDENTIFIER_MAX, identifierWords, nameWords, styleVariants } from "../../src/core/nameWords.js";
import { STOPWORDS, tokenize } from "../../src/core/wordIndex.js";
import { randomTexts, rankedIn } from "./retrievalFixture.js";

const wordsOf = (text: string, words = new CodeWords()): string[] => {
  const out: string[] = [];
  words.each(text, (w) => out.push(w));
  return out;
};
/** The words of a question that carry it, without the pairs of neighbours. */
const said = (question: string): string[] =>
  queryWords(question)
    .filter((w) => w.kind !== "pair")
    .map((w) => w.said);
const kinds = (question: string): Record<string, string> => Object.fromEntries(queryWords(question).map((w) => [w.said, w.kind]));

/** Words that every JavaScript object answers to. */
const OBJECT_WORDS = ["constructor", "__proto__", "prototype", "toString", "valueOf", "hasOwnProperty", "isPrototypeOf", "__defineGetter__"];

describe("the words of code", () => {
  it("a name of several words gives the whole of it and its words, the same whole in every naming style", () => {
    for (const name of ["parseOrder", "ParseOrder", "parse_order", "PARSE_ORDER", "_parse_order_", "$parseOrder"]) expect(wordsOf(name), name).toEqual(["parseorder", "parse", "order"]);
    // A hyphen is no part of an identifier: two words, side by side.
    expect(wordsOf("parse-order")).toEqual(["parse", "order"]);
    expect(wordsOf("HTTPServer v2Api sha256")).toEqual(["httpserver", "http", "server", "v2api", "v2", "api", "sha256"]);
    expect(wordsOf("orders")).toEqual(["orders"]);
  });

  it("says words in order with repeats, without stopwords, single letters, and names that are too long to be typed", () => {
    expect(wordsOf("x = the order of an order")).toEqual(["order", "order"]);
    expect(wordsOf("isPaid")).toEqual(["ispaid", "paid"]); // the whole keeps its stopword, the parts do not
    const long = "a".repeat(IDENTIFIER_MAX);
    expect(wordsOf(`${long} ${long}a z9`)).toEqual([long, "z9"]);
    expect(wordsOf("")).toEqual([]);
  });

  it("words that JavaScript objects have too are plain words", () => {
    expect(wordsOf(OBJECT_WORDS.join(" "))).toEqual([
      ...["constructor", "proto", "prototype", "tostring", "string", "valueof", "value", "hasownproperty", "own", "property"],
      ...["isprototypeof", "prototype", "definegetter", "define", "getter"],
    ]);
  });

  it("one splitter gives the same for a name each time, and as a new one", () => {
    const one = new CodeWords();
    const text = "parseOrder order constructor parseOrder";
    expect(wordsOf(text, one)).toEqual(wordsOf(text));
    expect(wordsOf(text, one)).toEqual(wordsOf(text));
  });

  it("accents fold, however they are written, and letters of other alphabets stay", () => {
    expect(wordsOf("Café caf\u00e9 cafe\u0301 CAFÉ")).toEqual(["cafe", "cafe", "cafe", "cafe"]);
    expect(wordsOf("prüfeZahlung")).toEqual(["prufezahlung", "prufe", "zahlung"]);
    expect(wordsOf("注文 Заказ")).toEqual(["注文", "заказ"]);
    expect(foldAccents("ParseCafé")).toBe("ParseCafe"); // the letter case says where a name is split
  });

  it("identifierWords tells a name of one word from one of several", () => {
    expect(identifierWords("order")).toEqual({ whole: null, parts: ["order"] });
    expect(identifierWords("the")).toEqual({ whole: null, parts: [] });
    expect(identifierWords("Order")).toEqual({ whole: null, parts: ["order"] });
    expect(identifierWords("orderId")).toEqual({ whole: "orderid", parts: ["order", "id"] });
  });

  it("nameWords and styleVariants are still given by the code search, and say what they said", () => {
    expect(fromSearch).toBe(nameWords);
    expect(stylesFromSearch).toBe(styleVariants);
    expect(nameWords("parseOrder/v2Api.HTTPServer-x_y")).toEqual(["parse", "order", "v2", "api", "http", "server", "x", "y"]);
    expect(styleVariants(["parse", "order"])).toEqual(["parseOrder", "parse_order", "ParseOrder", "parse-order"]);
    expect(styleVariants([])).toEqual([]);
  });
});

describe("tokenize, the words of dp's own find", () => {
  const STOP = new Set(STOPWORDS);
  /** As it was before its trim was made linear. */
  function old(text: string): string[] {
    const folded = text
      .normalize("NFKD")
      .replace(/\p{M}+/gu, "")
      .toLowerCase();
    const out: string[] = [];
    for (const raw of folded.split(/[^\p{L}\p{N}_-]+/u)) {
      const word = raw.replace(/^[-_]+|[-_]+$/g, "");
      if (!word) continue;
      const parts = word.split(/[-_]+/).filter(Boolean);
      if (parts.length > 1 && !STOP.has(word)) out.push(word);
      for (const p of parts) if (!STOP.has(p)) out.push(p);
    }
    return out;
  }

  it("gives the same words as before, on 20,000 texts at random", () => {
    const parts = ["-", "_", "-", "a", "the", "Order", "é", "e\u0301", "9", " ", ".", "\n", "dp-bmo", "decision_log", "注"];
    for (const text of randomTexts(parts, 20_000, 14)) expect(tokenize(text), JSON.stringify(text)).toEqual(old(text));
  });

  it("trims joins from both ends, keeps those inside, and finds nothing in joins alone", () => {
    expect(tokenize("--dp-bmo__ _x_ ---")).toEqual(["dp-bmo", "dp", "bmo", "x"]);
    expect(tokenize("-_-")).toEqual([]);
  });
});

describe("the words of a question", () => {
  it("leaves out what only asks, stopwords and single letters", () => {
    expect(said("How does the order import work, and where is it done?")).toEqual(["order", "import"]);
    expect(said("What happens after somebody signs in?")).toEqual(["signs"]);
    expect(queryWords("How does it work?")).toEqual([]);
    expect(queryWords("")).toEqual([]);
    expect(queryWords("- ? ! x")).toEqual([]);
  });

  it("a name typed as code does is looked for whole and by its parts, a word that only asks included", () => {
    expect(kinds("Where is parseOrder?")).toEqual({ parseOrder: "whole", parse: "word", order: "word" });
    expect(queryWords("PARSE_ORDER")[0]).toEqual({ said: "PARSE_ORDER", forms: ["parseorder"], kind: "whole" });
    expect(said("showAll")).toEqual(["showAll", "show", "all"]);
  });

  it("two words side by side are looked for as one name too, but not across a comma, an asking word or a line", () => {
    const pairs = (q: string): string[] => queryWords(q).flatMap((w) => (w.kind === "pair" ? [`${w.said}=${w.forms.join()}`] : []));
    expect(pairs("parse order")).toEqual(["parse order=parseorder"]);
    expect(pairs("parse-order lines")).toEqual(["parse order=parseorder", "order lines=orderlines"]);
    for (const q of ["parse, order", "parse the order", "parse\norder", "parse parseOrder"]) expect(pairs(q), q).toEqual([]);
  });

  it("words of dp itself and of any code are weak", () => {
    expect(kinds("orders container file")).toMatchObject({ orders: "word", container: "weak", file: "weak" });
  });

  it("words that JavaScript objects have too are words", () => {
    expect(kinds("constructor prototype")).toMatchObject({ constructor: "word", prototype: "word" });
    expect(queryWords("__proto__")).toEqual([expect.objectContaining({ said: "proto", kind: "word" })]);
  });

  it("each word once, and a name that was typed whole wins over the same letters", () => {
    expect(said("order Order ORDER")).toEqual(["order"]);
    expect(kinds("parseorder parseOrder")).toMatchObject({ parseOrder: "whole" });
  });

  describe("a pasted text gives at most QUERY_WORDS_MAX words", () => {
    const letters = [..."abcdefghijklmnopqrstuvwxyz"];
    const plain = letters.flatMap((a) => ["ka", "lo", "mi"].map((b) => `${b}${a}${a}`));

    it("a list of words", () => {
      expect(queryWords(plain.join(", ")).length).toBe(QUERY_WORDS_MAX);
    });
    it("words side by side, which are looked for as pairs too", () => {
      expect(queryWords(plain.join(" ")).length).toBeLessThanOrEqual(QUERY_WORDS_MAX);
    });
    it("a name of many parts as the last one", () => {
      const name = letters.map((a) => `Q${a}`).join("");
      expect(queryWords(`${plain.slice(0, QUERY_WORDS_MAX - 1).join(", ")}, ${name}`).length).toBeLessThanOrEqual(QUERY_WORDS_MAX);
    });
  });
});

describe("the endings of a word", () => {
  it.each([
    ["orders", "order"],
    ["order", "orders"],
    ["queries", "query"],
    ["query", "queries"],
    ["boxes", "box"],
    ["matches", "match"],
    ["parsing", "parse"],
    ["parsed", "parse"],
    ["parse", "parsing"],
    ["stopped", "stop"],
    ["retried", "retry"],
    ["indexing", "index"],
    ["calls", "called"],
  ])("%s finds %s", (asked, there) => {
    expect(formsOf(asked)).toContain(there);
    expect(formsOf(asked)[0]).toBe(asked);
  });

  it("does not cut a word that only ends like one, and leaves short words, digits and other alphabets as they are", () => {
    expect(formsOf("status")).not.toContain("statu");
    expect(formsOf("class")).not.toContain("clas");
    expect(formsOf("thing")).not.toContain("th");
    for (const w of ["id", "v2", "sha256", "注文"]) expect(formsOf(w)).toEqual([w]);
  });
});

describe("found in a file", () => {
  const FILES = {
    "camel.ts": "function parseOrder() {}\n",
    "snake.py": "def parse_order():\n    pass\n",
    "upper.go": "const PARSE_ORDER = 1\n",
    "words.md": "Here we parse each order.\n",
    "part.ts": "const orders = 1;\n",
    "none.ts": "const invoice = 1;\n",
  };
  const found = async (q: string): Promise<string[]> => (await rankedIn(FILES, q)).map((r) => r.at.split(":")[0]!).sort();

  it("parseOrder in any naming style, asked for in any naming style, and by one of its parts", async () => {
    for (const q of ["parseOrder", "parse_order", "PARSE_ORDER", "ParseOrder", "parse order", "parsing orders"])
      expect(await found(q), q).toEqual(["camel.ts", "part.ts", "snake.py", "upper.go", "words.md"]);
    expect(await found("parse")).toEqual(["camel.ts", "snake.py", "upper.go", "words.md"]);
    expect(await found("order")).toEqual(["camel.ts", "part.ts", "snake.py", "upper.go", "words.md"]);
  });

  it("the files with the whole name come before those with its parts", async () => {
    const all = (await rankedIn(FILES, "parseOrder")).map((r) => r.at.split(":")[0]);
    expect(new Set(all.slice(0, 3))).toEqual(new Set(["camel.ts", "snake.py", "upper.go"]));
  });

  it("constructor, __proto__ and toString find the files that hold them, and no others", async () => {
    const files = { "a.ts": "class Order { constructor() {} }\n", "b.ts": "x.__proto__ = null;\n", "c.ts": "y.toString();\n", "d.ts": "const z = 1;\n" };
    const at = async (q: string): Promise<string[]> => (await rankedIn(files, q)).map((r) => r.at);
    expect(await at("constructor")).toEqual(["a.ts:1"]);
    expect(await at("__proto__")).toEqual(["b.ts:1"]);
    expect(await at("toString")).toEqual(["c.ts:1"]);
    expect(await at("hasOwnProperty")).toEqual([]);
  });

  it("a word with an accent is found without it, and the other way round", async () => {
    const files = { "a.md": "Das Café nebenan\n", "b.md": "Das Cafe nebenan\n" };
    for (const q of ["café", "cafe", "cafe\u0301"])
      expect(
        (await rankedIn(files, q)).map((r) => r.at),
        q,
      ).toEqual(["a.md:1", "b.md:1"]);
  });
});

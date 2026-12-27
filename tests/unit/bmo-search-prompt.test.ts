/** Code that a search finds for a BMO prompt (Wave 14b): when it searches at all, where it looks, which pieces go in and how many, that no line is sent twice and every line has its number, masked values, small context windows, what each task is searched by, and the same bytes for the same input. */

import { describe, expect, it } from "vitest";
import { PIECES } from "../../src/assistant/retrieval/forPrompt.js";
import type { BmoEnv } from "../../src/assistant/runTask.js";
import { Project } from "../../src/core/project.js";
import { updateElement, updateRelationship } from "../../src/core/modelEdits.js";
import { ARCHITECT, lensesOf } from "../../src/core/designPerspectivesFile.js";
import type { CodeSource } from "../../src/core/codeFiles.js";
import { MASK } from "../../src/shared/secretFields.js";
import type { BmoPreview } from "../../src/shared/types.js";
import {
  ask,
  CODE,
  envOf,
  excerptsOf,
  filler,
  fn,
  foundIn,
  foundPaths,
  hasIndex,
  linesAreRight,
  LONG,
  LONG_LINES,
  PASSWORD,
  place,
  QUESTION,
  searched,
  TAIL,
  TAIL_AT,
  unsearched,
  windowOf,
} from "./bmoSearchFixture.js";
import { memoryCode, type Files } from "./retrievalFixture.js";

const ORDERS = { refs: ["orders"] };

describe("a prompt that a search adds nothing to keeps its bytes", () => {
  const SMALL: Files = { "src/orders/a.ts": "export const wombat = quokka;\n", "lib/other.ts": CODE["lib/other.ts"]! };

  it.each([
    ["a question about an object", ask(QUESTION, ORDERS)],
    ["an explanation", { task: "explain", element: "orders", lens: "architect" }],
    ["a review", { task: "antipattern-review", element: "orders", entries: ["list:no-failure-behaviour"] }],
  ])("%s whose code all goes in: nothing is searched, and nothing is said of a search", async (_what, body) => {
    const env = envOf(place(SMALL));
    const [now, before] = [await searched(env, body), unsearched(env, body)];
    expect(now.pv).toEqual(before.pv);
    expect(now.pv).not.toHaveProperty("search");
    expect(now.pv.files.map((f) => f.path)).toEqual(["src/orders/a.ts"]);
  });

  it("a cut file whose start already shows what is found, and one where nothing fits the words", async () => {
    const env = envOf(place());
    for (const text of ["What does fillStep1 do?", "Where is the platypus?", "What is this?"]) {
      const [now, before] = [await searched(env, ask(text, ORDERS)), unsearched(env, ask(text, ORDERS))];
      expect(
        before.pv.pack.leftOut.map((l) => l.what),
        text,
      ).toContain(`${LONG}, lines ${before.pv.files.at(-1)!.lines + 1}-${LONG_LINES}`);
      expect(now.pv, text).toEqual(before.pv);
      expect(now.pv, text).not.toHaveProperty("search");
    }
  });
});

describe("where it looks", () => {
  it("a question that names an object: under its code paths only, though the words fit better elsewhere", async () => {
    const env = envOf(place());
    const { pv } = await searched(env, ask(QUESTION, ORDERS));
    expect(foundIn(pv)).toEqual([`${LONG}:${TAIL_AT}`]);
    expect(pv.search).toEqual({ pieces: 1, words: ["wombat", "quokka"] });
    expect(pv.user).not.toContain("lib/other.ts");
    expect(pv.user).toContain(`${TAIL_AT}: export function wombatQuokka(times: number) {`);
    // Without the search those lines are what is missing.
    expect(unsearched(env, ask(QUESTION, ORDERS)).pv.user).not.toContain("wombatQuokka(");
  });

  it.each([
    ["no diagram", {}],
    ["a diagram open", { diagram: "containers-shop" }],
  ])("a question that names no object, with %s: the whole code folder", async (_what, more) => {
    const env = envOf(place());
    const { pv } = await searched(env, ask(QUESTION, more));
    expect(foundPaths(pv)).toEqual(["lib/other.ts", LONG]);
    expect(pv.search).toEqual({ pieces: 2, words: ["wombat", "quokka"] });
    expect(unsearched(env, ask(QUESTION, more)).pv.files).toEqual([]);
  });

  it("an object with no code of its own, or with the whole folder as its code path, gets none", async () => {
    const env = envOf(place(CODE, (ws, sc) => updateElement(ws, sc, "payments", { codePaths: ["."] })));
    for (const id of ["bank", "payments"]) {
      const { pv } = await searched(env, ask(QUESTION, { refs: [id] }));
      expect(pv, id).toEqual(unsearched(env, ask(QUESTION, { refs: [id] })).pv);
      expect(pv.files, id).toEqual([]);
    }
  });

  it("a lens that shows no code gets none, whether an object is named or not", async () => {
    const project = place(CODE);
    const env = envOf(project);
    const lens = lensesOf(project.sidecar).find((l) => !l.visibleSections.includes("code"))!;
    expect(ARCHITECT.visibleSections).toContain("code");
    for (const more of [{}, ORDERS]) {
      const body = ask(QUESTION, { ...more, lens: lens.id });
      const { pv } = await searched(env, body);
      expect(pv).toEqual(unsearched(env, body).pv);
      expect([pv.files, pv.search]).toEqual([[], undefined]);
    }
  });

  it("a project with no code folder: nothing is said of a search", async () => {
    const project = new Project(place().root, { codeRoot: null, codeOff: "The code folder is not there." });
    const { pv } = await searched(envOf(project), ask());
    expect(pv).not.toHaveProperty("search");
    expect(pv.files).toEqual([]);
  });

  it("a question that names no object and has no word to search for says so; one that finds nothing says that", async () => {
    const env = envOf(place());
    expect((await searched(env, ask("What is this?"))).pv.search).toEqual({ pieces: 0, words: [], note: "The code was not searched: the request has no word to search for." });
    expect((await searched(env, ask("Where is the platypus?"))).pv.search).toEqual({ pieces: 0, words: [] });
  });
});

describe("a question that only asks", () => {
  it.each(["How does it work?", "Show me how this works", "What does it do with the data?", "Which component is it, and why?", "Can you explain that?"])(
    "%s has no word to search for: the preview says so, and nothing is read",
    async (text) => {
      const read: string[] = [];
      const files = memoryCode({ "src/web/work.ts": "export function work(data) {\n  return show(component, data);\n}\n" });
      const code: CodeSource = { ...files, read: (rel) => (read.push(rel), files.read(rel)), files: () => (read.push("(the list)"), files.files()) };
      const project = place({});
      const env = envOf(project, { code });
      const { pv } = await searched(env, ask(text), { how: { save: true } });
      expect(pv.search).toEqual({ pieces: 0, words: [], note: "The code was not searched: the request has no word to search for." });
      expect([pv.files, read, hasIndex(project.root)]).toEqual([[], [], false]);
      // One word that says something, and the same code is read.
      await searched(env, ask(`${text} wombat`));
      expect(read).toContain("src/web/work.ts");
    },
  );
});

describe("which pieces", () => {
  /** `count` files in `folder`, each with these functions about the wombat. */
  const many = (folder: string, count: number, each: number, ext = "ts"): Files =>
    Object.fromEntries(
      Array.from({ length: count }, (_, i) => [`${folder}/f${String(i).padStart(2, "0")}.${ext}`, Array.from({ length: each }, (_, n) => fn(`f${i}n${n}`, "wombat quokka")).join("\n")]),
    );
  const doc = (i: number): string => `# Page ${i}\n\nThe wombat and its quokka.\n`;

  it("at most 12, and at most 3 of one file", async () => {
    const files = many("src", 6, 5);
    const { pv } = await searched(envOf(place(files)), ask());
    expect(PIECES).toBe(12);
    expect(pv.search!.pieces).toBe(12);
    const each = [0, 1, 2, 3].map((i) => `src/f0${i}.ts`);
    expect(foundPaths(pv)).toEqual(each);
    for (const p of each)
      expect(
        foundIn(pv).filter((x) => x.startsWith(`${p}:`)),
        p,
      ).toHaveLength(3);
    linesAreRight(pv, files);
  });

  it("two of code to one of the docs, and what there is of one kind when the other has no more", async () => {
    const docs = (n: number): Files => Object.fromEntries(Array.from({ length: n }, (_, i) => [`docs/d${String(i).padStart(2, "0")}.md`, doc(i)]));
    const kinds = async (files: Files): Promise<string> => {
      const { pv } = await searched(envOf(place(files)), ask());
      const found = pv.files.filter((f) => f.found).sort((a, b) => a.found!.rank - b.found!.rank);
      expect(found.map((f) => f.found!.rank)).toEqual(found.map((_, i) => i + 1));
      return found.map((f) => (f.path.endsWith(".md") ? "d" : "c")).join("");
    };
    expect(await kinds({ ...many("src", 15, 1), ...docs(15) })).toBe("ccdccdccdccd");
    expect(await kinds({ ...many("src", 3, 1), ...docs(5) })).toBe("ccdcdddd");
    expect(await kinds({ ...many("src", 15, 1), ...docs(1) })).toBe("ccdccccccccc");
    expect(await kinds(docs(3))).toBe("ddd");
  });

  it("they stand file by file, by the best piece of each, and in a file from top to bottom; the rank says which fits best", async () => {
    const files = {
      // The best piece is the last one of its file, and the second best is in another file.
      "src/a.ts": [fn("one", "wombat"), fn("two", "nothing"), fn("wombatQuokka", "wombat quokka wombat quokka")].join("\n"),
      "src/b.ts": fn("three", "wombat quokka"),
    };
    // One word of the question is a name as it is typed, so a piece with that alone is enough.
    const { pv } = await searched(envOf(place(files)), ask("Where is wombatQuokka, the wombat or the quokka?"));
    const found = pv.files.filter((f) => f.found).map((f) => [f.path, f.first, f.found!.rank] as const);
    const inA = found.filter(([p]) => p === "src/a.ts");
    expect(found.map(([p]) => p)).toEqual([...inA.map(() => "src/a.ts"), "src/b.ts"]);
    expect(inA.map(([, first]) => first)).toEqual(inA.map(([, first]) => first).sort((a, b) => a! - b!));
    expect(inA.find(([, first]) => first === 33)?.[2]).toBe(1);
    expect(excerptsOf(pv.user).map((e) => [e.path, e.lines[0]!.n])).toEqual(found.map(([p, first]) => [p, first]));
  });

  it("a piece that the start of its file shows is not sent twice: only the lines behind the cut are", async () => {
    const files = { [LONG]: `${filler("fill", 141)}\n${fn("wombatQuokka", "wombat quokka")}\n${filler("more", 100)}` };
    const { pv } = await searched(envOf(place(files)), ask(QUESTION, ORDERS));
    linesAreRight(pv, files);
    const [start, ...rest] = excerptsOf(pv.user);
    expect([start!.path, start!.lines[0]!.n]).toEqual([LONG, 1]);
    expect(rest.every((e) => e.lines[0]!.n > start!.lines.at(-1)!.n)).toBe(true);
  });

  it("a piece that reaches over the place where the file is cut: its other half follows the start, line on line", async () => {
    // The function starts a little before the cut and ends behind it.
    let head = "";
    for (let n = 100; Buffer.byteLength(head) < 15_700; n++) head = `${filler("fill", n)}\n`;
    const files = { [LONG]: `${head}function some() {\n${Array.from({ length: 36 }, (_, i) => `  wombat(quokka, ${i});\n`).join("")}}\n\n${filler("more", 60)}` };
    const env = envOf(place(files));
    const start = unsearched(env, ask(QUESTION, ORDERS)).pv.files[0]!;
    const first = head.split("\n").length;
    expect([start.path, start.lines > first, start.lines < first + 30]).toEqual([LONG, true, true]);
    const { pv } = await searched(env, ask(QUESTION, ORDERS));
    linesAreRight(pv, files);
    // The two excerpts touch.
    expect(pv.files.filter((f) => f.path === LONG).map((f) => [f.first ?? 1, !!f.found])).toEqual(
      expect.arrayContaining([
        [1, false],
        [start.lines + 1, true],
      ]),
    );
    expect(pv.user).toContain(`${start.lines}: ${files[LONG]!.split("\n")[start.lines - 1]}`);
    expect(pv.user).toContain(`${start.lines + 1}: ${files[LONG]!.split("\n")[start.lines]}`);
  });

  it("what is still missing of a cut file is named without the lines that were found", async () => {
    const { pv } = await searched(envOf(place()), ask(QUESTION, ORDERS));
    const [start] = pv.files.filter((f) => f.path === LONG && !f.found);
    expect(pv.pack.leftOut.find((l) => l.what.startsWith(LONG))!.what).toBe(`${LONG}, lines ${start!.lines + 1}-${TAIL_AT - 1}`);
    linesAreRight(pv, CODE);
  });
});

describe("masked values", () => {
  it("a secret in a found piece is hidden and listed, and is sent as it is when the person says so", async () => {
    const env = envOf(place());
    const { pv } = await searched(env, ask());
    expect(pv.user).toContain(`  const password = "${MASK}";`);
    expect(`${pv.user}${JSON.stringify(pv)}`).not.toContain(PASSWORD);
    expect(pv.masked).toEqual([expect.objectContaining({ file: LONG, line: TAIL_AT + 2, key: "password" })]);
    expect(pv.files.find((f) => f.path === LONG)).toMatchObject({ first: TAIL_AT, redactions: 1 });

    const { file, line, key } = pv.masked[0]!;
    const open = (await searched(env, ask(QUESTION, { sendAsIs: [{ file, line, key }] }))).pv;
    expect(open.user).toContain(`  const password = "${PASSWORD}";`);
    expect(open.masked).toEqual([]);
    expect(open.hash).not.toBe(pv.hash);
    expect(foundIn(open)).toEqual(foundIn(pv));
  });

  it("a secret is no word that is searched by", async () => {
    const { pv } = await searched(envOf(place()), ask(`Where is ${PASSWORD.slice(0, -1)}?`));
    expect(pv.search).toEqual({ pieces: 0, words: [] });
  });

  it("one that is behind the cut of a file is not counted for its start, which does not show it", async () => {
    const { pv } = await searched(envOf(place()), ask(QUESTION, ORDERS));
    expect(pv.files.filter((f) => f.path === LONG).map((f) => [f.first ?? 1, f.redactions])).toEqual(
      expect.arrayContaining([
        [TAIL_AT, 1],
        [1, 0],
      ]),
    );
  });
});

describe("how many values are hidden", () => {
  const KEY = `-----BEGIN RSA PRIVATE KEY-----\n${Array.from({ length: 6 }, (_, i) => `MIIabcdefghijk${i}lmnop`).join("\n")}\n-----END RSA PRIVATE KEY-----`;

  it("a private key of many lines in a found piece is one: in its title, in its row and in the total", async () => {
    const files = { "src/web/key.ts": `// The wombat has a quokka.\nconst pem = \`${KEY}\`;\n` };
    const { pv } = await searched(envOf(place(files)), ask());
    expect(pv.user).not.toContain("MIIabc");
    expect(pv.user.split(MASK).length).toBeGreaterThan(4);
    const [e] = excerptsOf(pv.user);
    expect(e!.note).toMatch(/^lines \d+-\d+ of \d+; 1 value hidden; found by search$/);
    expect([pv.files.map((f) => f.redactions), pv.masked.length]).toEqual([[1], 1]);
  });

  it("and one in a piece behind the cut of its file, whose start shows none", async () => {
    // The key is behind the cut, in the piece that is sent from there on.
    const files = { [LONG]: `${filler("fill", 200)}\n// The wombat has a quokka.\nconst pem = \`${KEY}\`;\n` };
    const { pv } = await searched(envOf(place(files)), ask(QUESTION, ORDERS));
    expect(pv.files.filter((f) => f.path === LONG).map((f) => [!!f.found, f.redactions])).toEqual([
      [true, 1],
      [false, 0],
    ]);
  });

  it("it is still one when the file hides another value that the piece does not show", async () => {
    const files = { "src/web/key.ts": `const password = "${PASSWORD}";\n${filler("fill", 60)}\n// The wombat has a quokka.\nconst pem = \`${KEY}\`;\n` };
    const { pv } = await searched(envOf(place(files)), ask());
    const [f] = pv.files;
    expect([pv.files.length, f!.first! > 1]).toEqual([1, true]);
    expect(f!.redactions).toBe(1);
  });

  it("the mask itself, written in a source file, is no hidden value", async () => {
    const files = { "src/web/mask.ts": `// The wombat has a quokka.\nexport const MASK = "${MASK}";\nexport const two = "${MASK}${MASK}";\n` };
    const { pv } = await searched(envOf(place(files)), ask());
    expect(excerptsOf(pv.user)[0]!.note).toBe("lines 1-3 of 3; found by search");
    expect([pv.files[0]!.redactions, pv.masked]).toEqual([0, []]);
    linesAreRight(pv, files);
  });
});

describe("a small context window", () => {
  const LONG_FN = `export function some() {\n${Array.from({ length: 55 }, (_, i) => `  use(step${i}, value${i}, more${i}, rest${i}, some${i}, other${i}, left${i});${i === 40 ? " // the wombat has a quokka" : ""}\n`).join("")}}\n`;

  it("the best piece is cut around the line that fits best, with at least five lines, and the prompt still fits", async () => {
    const files = { "src/web/page.ts": LONG_FN };
    const env = envOf(place(files));
    const whole = (await searched(env, ask())).pv.files[0]!;
    const cut: number[] = [];
    for (const tokens of [5120, 5632, 6144, 7168, 8192]) {
      const { pv } = await searched(env, ask(), { settings: windowOf(tokens) });
      expect(pv.tooLarge, `${tokens}`).toBeNull();
      const [f] = pv.files;
      if (!f) continue;
      linesAreRight(pv, files);
      expect(f.lines, `${tokens}`).toBeGreaterThanOrEqual(5);
      if (f.lines < whole.lines) {
        cut.push(tokens);
        expect(pv.user, `${tokens}`).toContain("// the wombat has a quokka");
      }
    }
    expect(cut.length).toBeGreaterThan(0);
  });
});

describe("what each request is searched by", () => {
  /** The words stand at the end of the long file, behind where it is cut. The name of its folder has the word "orders". */
  const tail = (words: string): Files => ({ [LONG]: `${filler("fill", 200)}\nexport function last() {\n  // ${words}\n}\n` });
  /** The words of the request that the end of the long file was found by; none: it was not found. */
  const lastBy = (pv: BmoPreview): string[] => (pv.user.includes(": export function last() {") ? (pv.files.find((f) => f.path === LONG && f.found)?.found!.words ?? []) : []);
  const ELEMENT = { task: "explain", element: "orders", lens: "architect" };
  const LINE = { task: "explain", relationship: "orders--payments", lens: "architect" };

  it.each([
    ["its name", { name: "Zebra lion" }],
    ["its description", { description: "Has the zebra and the lion." }],
    ["its technology", { technology: ["Zebra", "Lion"] }],
  ])("explain an element: %s", async (_what, patch) => {
    const env = envOf(place(tail("zebra lion"), (ws, sc) => updateElement(ws, sc, "orders", patch)));
    expect(lastBy((await searched(env, ELEMENT)).pv).sort()).toEqual(["lion", "orders", "zebra"]);
    // The name of its folder has the word "orders", but the piece itself says none of the words.
    expect(lastBy((await searched(envOf(place(tail("zebra lion"))), ELEMENT)).pv)).toEqual([]);
  });

  it("explain an element: its ID, which a new name leaves as it is", async () => {
    const files = { "src/web/x.ts": `${filler("fill", 200)}\n// front page\n` };
    const env = envOf(place(files, (ws, sc) => updateElement(ws, sc, "page", { name: "Front", codePaths: ["src/web/x.ts"] })));
    const { pv } = await searched(env, { task: "explain", element: "page", lens: "architect" });
    expect(pv.files.find((f) => f.found)?.found!.words).toEqual(["front", "page"]);
  });

  it.each([
    ["its description", { description: "Sends the zebra lion" }],
    ["its technology", { description: "Sends", technology: ["Zebra", "Lion"] }],
  ])("explain a line: %s", async (_what, patch) => {
    const env = envOf(place(tail("zebra lion"), (ws) => updateRelationship(ws, "orders--payments", { ...patch, codePaths: ["src/orders"] })));
    expect(lastBy((await searched(env, LINE)).pv).sort()).toEqual(["lion", "orders", "zebra"]);
  });

  it("explain a line: the names of its ends", async () => {
    const env = envOf(place(tail("payments"), (ws) => updateRelationship(ws, "orders--payments", { description: "Sends", codePaths: ["src/orders"] })));
    expect(lastBy((await searched(env, LINE)).pv)).toEqual(["orders", "payments"]);
  });

  it("a review: what the prompt says of each problem, and never a Markdown file", async () => {
    const words = "say how long to wait when the external system is slow or down, and whether the call is tried again";
    const env = envOf(place({ ...tail(words), "src/orders/more.md": `# Slow\n\n${words}\n` }));
    const { pv } = await searched(env, { task: "antipattern-review", element: "orders", entries: ["list:no-failure-behaviour"] });
    expect(lastBy(pv)).toEqual(expect.arrayContaining(["external", "slow", "wait"]));
    expect(foundPaths(pv)).toEqual([LONG]);
    const other = await searched(env, { task: "antipattern-review", element: "orders", entries: ["list:no-owner"] });
    expect(lastBy(other.pv)).not.toContain("slow");
  });

  it("a review of several problems takes the best piece of each in turn", async () => {
    const body = { task: "antipattern-review", element: "orders", entries: ["list:no-failure-behaviour", "list:unencrypted"] };
    const files: Files = {
      [LONG]: `${filler("fill", 200)}\n${[0, 1, 2, 3, 4, 5].map((n) => fn(`f${n}`, "external system slow down wait answer call again")).join("\n")}\n${fn("last", "sensitive data encryption sent kept without")}`,
    };
    const { pv } = await searched(envOf(place(files)), body);
    const words = pv.files.filter((f) => f.found && f.found.rank <= 2).map((f) => f.found!.words.join(" "));
    expect(words.join(" | ")).toMatch(/sensitive|encryption/);
    expect(words.join(" | ")).toMatch(/slow|external/);
  });
});

describe("a review of many problems", () => {
  it("that all fit one long file sends at most 3 pieces of it", async () => {
    // For each of the problems other functions fit best, all of one file.
    const OF = {
      "no-failure-behaviour": "external system slow down wait answer call again",
      unencrypted: "sensitive data encryption sent kept",
      "single-point": "much stops working part down",
      "outside-reach": "people systems outside reach something",
    };
    const entries = Object.keys(OF).map((k) => `list:${k}`);
    const files: Files = {
      [LONG]: `${filler("fill", 200)}\n${Object.values(OF)
        .flatMap((words, i) => [0, 1, 2].map((n) => fn(`about${i}x${n}`, words)))
        .join("\n")}`,
    };
    const { pv, plan } = await searched(envOf(place(files)), { task: "antipattern-review", element: "orders", entries });
    expect(foundIn(pv)).toHaveLength(3);
    expect(plan.found!.pieces).toHaveLength(3);
    // The best one of each of the first three problems, in turn.
    expect(new Set(pv.files.filter((f) => f.found).map((f) => f.found!.words.join(" "))).size).toBe(3);
    linesAreRight(pv, files);
  });
});

describe("a name that is no name of one line", () => {
  it.each(["\n", "\r", "\t", "\u2028", "\u202e", "\u0085"])("with %j in it: the file is never found for a prompt", async (sign) => {
    const [odd, plain] = [`src/web/a${sign}b.ts`, "src/web/ab.ts"];
    const SAYS = "export const wombat = quokka;\n";
    // As a draft can plan it, and where the disk takes such a name.
    const code = memoryCode({ [odd]: SAYS, [plain]: SAYS });
    const env = envOf(place({}), { ref: "draft:d", code });
    const { pv } = await searched(env, ask());
    expect(foundPaths(pv)).toEqual([plain]);
    expect((await searched(envOf(place({}), { ref: "draft:d", code: memoryCode({ [odd]: SAYS }) }), ask())).pv.search).toEqual({ pieces: 0, words: [] });
  });
});

describe("the same input gives the same bytes", () => {
  const FILES: Files = {
    ...CODE,
    ...Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`${["src", "docs", "tests", "lib"][i % 4]}/m${i}.${i % 4 === 1 ? "md" : "ts"}`, fn(`m${i}`, i % 3 ? "wombat quokka" : "quokka")])),
  };
  /** The same folder, whose files and folders are listed the other way round. */
  const backwards = (code: CodeSource): CodeSource => ({
    ...code,
    hasRoot: code.hasRoot,
    label: code.label,
    kind: (p) => code.kind(p),
    read: (p) => code.read(p),
    list: (p) => [...code.list(p)].reverse(),
    ...(code.files ? { files: (o) => [...code.files!(o)].reverse() } : {}),
    ...(code.readMany ? { readMany: (...a: Parameters<NonNullable<CodeSource["readMany"]>>) => code.readMany!(...a) } : {}),
  });
  const bytes = async (env: BmoEnv, body: object): Promise<string> => JSON.stringify((await searched(env, body)).pv);

  it.each([
    ["no object", ask()],
    ["an object", ask(QUESTION, ORDERS)],
    ["an explanation", { task: "explain", element: "api", lens: "architect" }],
  ])("twice, in a new project with the same files, and whatever order the disk lists them in: %s", async (_what, body) => {
    const env = envOf(place(FILES));
    const first = await bytes(env, body);
    expect(await bytes(env, body)).toBe(first);
    expect(await bytes(envOf(place(Object.fromEntries(Object.entries(FILES).reverse()))), body)).toBe(first);
    const turned = envOf(place(FILES));
    expect(await bytes({ ...turned, view: { ...turned.view, code: backwards(turned.view.code) } }, body)).toBe(first);
  });

  it("the tail that a search finds is the tail that is there", () => {
    expect(
      CODE[LONG]!.split("\n")
        .slice(TAIL_AT - 1)
        .join("\n"),
    ).toBe(TAIL);
  });
});

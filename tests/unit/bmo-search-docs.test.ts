/** A Markdown file that a search finds something in, while sections of it go into the same BMO prompt because they name what the question is about (Wave 14b): no line is sent twice, no empty block is left, each title and row says which lines are there, and no line that is sent is named as left out. */

import { describe, expect, it } from "vitest";
import type { Planned } from "../../src/assistant/runTask.js";
import { searchText } from "../../src/shared/foundWords.js";
import type { BmoPreview } from "../../src/shared/types.js";
import { blocks } from "./bmoReviewFixture.js";
import { ask, docsOf, envOf, excerptsOf, linesAreRight, linesNamed, linesSent, place, QUESTION, searched, unsearched, windowOf } from "./bmoSearchFixture.js";
import type { Files } from "./retrievalFixture.js";
import { random } from "./visibleFixture.js";

const DOC = "docs/guide.md";
/** On this diagram a section that says "The api" is about one of its boxes. */
const ON_DIAGRAM = ask(QUESTION, { diagram: "containers-shop" });
const FOUND = "The wombat gets a quokka here.";
const some = (n: number, word: string): string[] => Array.from({ length: n }, (_, i) => `${word} ${i} is a line with some more words to give it a length.`);
const doc = (...lines: string[]): string => `${lines.join("\n")}\n`;
const lineOf = (text: string, line: string): number => text.split("\n").indexOf(line) + 1;

async function asked(files: Files): Promise<{ pv: BmoPreview; plan: Planned; before: BmoPreview }> {
  const env = envOf(place(files));
  const { pv, plan } = await searched(env, ON_DIAGRAM);
  linesAreRight(pv, files);
  // Whatever the search found is there, in one of the two blocks.
  const { sent } = linesSent(pv.user);
  for (const p of plan.found?.pieces ?? []) for (let n = p.first; n <= p.last; n++) expect(sent, "found, and not sent").toContain(`${p.path}:${n}`);
  // The search takes nothing away that was sent without it.
  const before = unsearched(env, ON_DIAGRAM).pv;
  for (const l of linesSent(before.user).sent) expect(sent, "sent before").toContain(l);
  // What is said of the search is what the rows say.
  expect(pv.search?.pieces ?? 0).toBe(pv.files.filter((f) => f.found).length);
  return { pv, plan, before };
}
const rows = (pv: BmoPreview): [string, boolean][] => pv.files.map((f) => [`${f.path}:${f.first ?? 1}-${(f.first ?? 1) + f.lines - 1}`, !!f.found]);

describe("one found part and one section", () => {
  it("a part inside a section is sent with it, once: no block of code is left over, and the section says that it was found", async () => {
    const text = doc("## The api", "", ...some(30, "Before"), FOUND, ...some(30, "After"));
    const { pv, plan } = await asked({ [DOC]: text });
    const [p] = plan.found!.pieces;
    expect(plan.found!.pieces).toHaveLength(1);
    expect(p!.first > 1 || p!.last < 63, "the part is less than the section").toBe(true);
    expect(rows(pv)).toEqual([[`${DOC}:1-63`, true]]);
    expect(blocks(pv.user)).not.toHaveProperty("code");
    expect(pv.user.split(FOUND)).toHaveLength(2);
    expect(searchText(pv.search!)).toBe("dp searched the code for the words of the request and added 1 part of a file.");
  });

  it("a part that holds a whole section is sent alone: the section is not sent beside it", async () => {
    const text = doc("# Guide", "", "## The api", "", FOUND, "", "## Next", "", ...some(3, "More"));
    const { pv, before } = await asked({ [DOC]: text });
    expect(rows(before)).toEqual([[`${DOC}:3-6`, false]]);
    expect(rows(pv)).toEqual([[`${DOC}:1-11`, true]]);
    expect(blocks(pv.user)).not.toHaveProperty("docs");
    expect(excerptsOf(pv.user)[0]!.note).toBe("lines 1-11 of 11; found by search");
  });

  it("a section that is cut for its size, and a part across the cut: the part goes on where the section ends", async () => {
    const text = doc("## The api", "", ...some(92, "Before"), FOUND, ...some(60, "After"));
    const { pv, plan, before } = await asked({ [DOC]: text });
    const [section] = docsOf(before.user);
    const cut = section!.lines.at(-1)!.n;
    const p = plan.found!.pieces.find((x) => x.first <= cut && x.last > cut)!;
    expect(p, "a part across the cut").toBeTruthy();
    expect(cut).toBeLessThan(155);
    const [e] = excerptsOf(pv.user).filter((x) => x.lines[0]!.n === cut + 1);
    expect(e!.note).toBe(`lines ${cut + 1}-${p.last} of 155; found by search`);
    expect(e!.lines[0]!.text).toBe(text.split("\n")[cut]);
    expect(docsOf(pv.user)[0]!.lines.at(-1)!.n).toBe(cut);
    // Before, everything behind the cut was named as left out.
    const named = (x: BmoPreview): number[] => linesNamed(x).map((l) => Number(l.split(":")[1]));
    expect(named(before)).toEqual(Array.from({ length: 155 - cut }, (_, i) => cut + 1 + i));
    const { sent } = linesSent(pv.user);
    expect(named(pv)).toEqual(named(before).filter((n) => !sent.has(`${DOC}:${n}`)));
  });

  it("a part behind the cut: the lines between the two, and behind both, are the ones that are named", async () => {
    const text = doc("## The api", "", ...some(150, "Before"), FOUND, ...some(100, "After"));
    const { pv, plan } = await asked({ [DOC]: text });
    const [p] = plan.found!.pieces;
    const cut = docsOf(pv.user)[0]!.lines.at(-1)!.n;
    expect(p!.first).toBeGreaterThan(cut + 1);
    expect(p!.first <= lineOf(text, FOUND) && lineOf(text, FOUND) <= p!.last).toBe(true);
    expect(pv.pack.leftOut.map((l) => l.what)).toContain(`${DOC} § The api, lines ${cut + 1}-${p!.first - 1}, ${p!.last + 1}-253`);
  });

  it("a section that is cut, all of whose rest was found: nothing of it is named as left out", async () => {
    const text = doc("## The api", "", ...some(105, "Before"), FOUND, "The end.");
    const { pv, before } = await asked({ [DOC]: text });
    expect(before.pack.leftOut.map((l) => l.what)).toContainEqual(expect.stringMatching(new RegExp(`^${DOC} § The api, lines \\d+-109$`)));
    expect(pv.pack.leftOut.map((l) => l.what)).not.toContainEqual(expect.stringContaining(DOC));
    expect(linesSent(pv.user).sent.size).toBe(109);
  });

  it("a part over the end of one section and the start of the next", async () => {
    const text = doc("## The api", "", ...some(20, "One"), "", "## The api again", "", FOUND, ...some(40, "Two"));
    const { pv } = await asked({ [DOC]: text });
    expect(linesSent(pv.user).sent.size).toBe(text.split("\n").length - 1);
  });
});

describe("a small context window", () => {
  // The section with the found part is longer than what a small window leaves for the docs; the part alone is not.
  const INSIDE = { [DOC]: doc("## The api", "", ...some(60, "Before"), FOUND, ...some(30, "After")) };

  it("every line is right, and what is missing is named, whatever goes in", async () => {
    const LONG_DOC = { [DOC]: doc("## The api", "", ...some(150, "Before"), FOUND, ...some(100, "After")) };
    let checked = 0;
    for (const files of [INSIDE, LONG_DOC])
      for (const tokens of [5120, 6144, 8192, 12_000, 20_000]) {
        const { pv } = await searched(envOf(place(files)), ON_DIAGRAM, { settings: windowOf(tokens) });
        expect(pv.tooLarge, `${tokens}`).toBeNull();
        if (!pv.files.length) continue;
        linesAreRight(pv, files);
        checked++;
      }
    expect(checked).toBeGreaterThan(3);
  });

  it("a part is not given up for a section that has no room itself", async () => {
    const { pv } = await searched(envOf(place(INSIDE)), ON_DIAGRAM, { settings: windowOf(8192) });
    expect(pv.pack.leftOut.map((l) => l.what)).toContain(`the doc section ${DOC} § The api`);
    expect(pv.search!.pieces).toBe(1);
    expect(pv.user).toContain(FOUND);
  });
});

describe("what a person asked for by name", () => {
  const API = ["# Guide", "", "## The api", ""];
  /** The preview offers a section that had no room: asking for it is no mistake, whatever the search does with its lines then. */
  it("a section that the preview offers can be asked for, in a window of any size", async () => {
    const files = { "docs/a.md": doc(...API, ...some(60, "Before"), FOUND, ...some(30, "After")), "docs/b.md": doc("## The api", "", ...some(80, "Other"), FOUND) };
    const env = envOf(place(files));
    let offered = 0;
    for (const tokens of [8192, 12_000, 20_000]) {
      const settings = windowOf(tokens);
      const { pv } = await searched(env, ON_DIAGRAM, { settings });
      for (const key of pv.pack.leftOut.flatMap((l) => (l.include?.startsWith("doc:") ? [l.include] : []))) {
        offered++;
        const again = await searched(env, ask(QUESTION, { diagram: "containers-shop", include: [key] }), { settings });
        linesAreRight(again.pv, files);
        // It goes in from its first line on, as an excerpt of the docs or with the part that was found in it.
        const [, p, first] = /^doc:(.+):(\d+)$/.exec(key)!;
        const { sent } = linesSent(again.pv.user);
        expect(sent, `${tokens} ${key}`).toContain(`${p}:${first}`);
        expect(sent, `${tokens} ${key}`).toContain(`${p}:${Number(first) + 20}`);
      }
    }
    expect(offered).toBeGreaterThan(0);
  });

  it("a section that a found part holds whole can be asked for too: it goes in, and the part without its lines", async () => {
    const files = { [DOC]: doc("# Guide", "", "## The api", "", FOUND, "", "## Next", "", ...some(3, "More")) };
    const { pv } = await searched(envOf(place(files)), ask(QUESTION, { diagram: "containers-shop", include: [`doc:${DOC}:3`] }));
    linesAreRight(pv, files);
    expect(docsOf(pv.user).map((e) => e.lines[0]!.n)).toEqual([3]);
    expect(linesSent(pv.user).sent).toContain(`${DOC}:5`);
  });

  it("a key that nothing reads is still refused", async () => {
    const env = envOf(place({ [DOC]: doc(...API, FOUND) }));
    await expect(searched(env, ask(QUESTION, { diagram: "containers-shop", include: ["doc:docs/none.md:1"] }))).rejects.toThrow(/is not something this question reads/);
  });

  const PICKED = ask(QUESTION, { diagram: "containers-shop", docs: ["docs/a.md"] });
  /** `docs/a.md` is picked. What the search does with `docs/b.md` must cost nothing of it. */
  async function keepsPicked(files: Files, windows: readonly number[]): Promise<void> {
    const env = envOf(place(files));
    for (const tokens of windows) {
      const settings = windowOf(tokens);
      const before = [...linesSent(unsearched(env, PICKED, settings).pv.user).sent].filter((l) => l.startsWith("docs/a.md:"));
      expect(before.length, `${tokens}`).toBeGreaterThan(0);
      const { pv } = await searched(env, PICKED, { settings });
      expect(pv.search!.pieces, `${tokens}`).toBeGreaterThan(0);
      linesAreRight(pv, files);
      const { sent } = linesSent(pv.user);
      expect(
        before.filter((l) => !sent.has(l)),
        `${tokens}`,
      ).toEqual([]);
    }
  }

  it("a doc that was picked stays whole beside another one whose section has no room", async () => {
    const files = { "docs/a.md": doc("## The api", "", ...some(30, "Before"), FOUND, ...some(30, "After")), "docs/b.md": doc("## The api", "", ...some(40, "Other"), FOUND, ...some(300, "Last")) };
    await keepsPicked(files, [20_000, 24_000, 28_000]);
  });

  it("and one that has none of the words, beside a section that something was found in", async () => {
    const files = { "docs/a.md": doc("## Plain", "", ...some(60, "Picked")), "docs/b.md": doc("## The api", "", ...some(40, "Other"), FOUND, ...some(40, "Last")) };
    await keepsPicked(files, [24_000, 28_000]);
  });
});

it("the line that was found is in the prompt wherever a part is said to be, also when the section it starts in has no room", async () => {
  const files = { "docs/a.md": doc("## The api", "", ...some(85, "Before"), FOUND, ...some(30, "After")) };
  const env = envOf(place(files));
  for (const tokens of [8192, 12_000, 16_000, 24_000]) {
    const { pv, plan } = await searched(env, ON_DIAGRAM, { settings: windowOf(tokens) });
    linesAreRight(pv, files);
    expect(pv.search!.pieces, `${tokens}`).toBe(1);
    expect(plan.found!.pieces[0]!.line).toBe(88);
    expect(linesSent(pv.user).sent, `${tokens}`).toContain("docs/a.md:88");
  }
});

it("files of many sections, of every size and in any order: each line once, and only what is missing is named", async () => {
  for (let seed = 1; seed <= 25; seed++) {
    const next = random(seed);
    const upTo = (n: number): number => Math.floor(next() * n);
    const files: Files = {};
    for (let f = 0; f < 3; f++) {
      const lines: string[] = next() < 0.5 ? ["# Guide", ""] : [];
      for (let s = 0; s < 1 + upTo(4); s++) {
        lines.push(`## ${next() < 0.6 ? "The api" : "Something else"} ${s}`, "", ...some(upTo(130), `Section${s}`));
        for (let k = upTo(3); k > 0; k--) lines.splice(lines.length - upTo(lines.length - 2), 0, next() < 0.5 ? FOUND : "Where the quokka and the wombat are.");
      }
      files[`docs/d${f}.md`] = doc(...lines);
    }
    try {
      await asked(files);
    } catch (e) {
      throw new Error(`seed ${seed}: ${(e as Error).message}`, { cause: e });
    }
  }
}, 60_000);

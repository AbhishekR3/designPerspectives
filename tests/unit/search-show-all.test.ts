/** The button "Show all 34" beside a kind of the page's search, and the list behind it (Wave 38b, CAN-14, `showAll` and `oneKind` in ui/src/common/searchRows.ts), with the real answers of GET /api/find: when there is a button and what it says, that the list has all of the kind and what is said where even that is cut, notes and other elements, files with their places, and what a screen reader hears. */

import { beforeAll, describe, expect, it } from "vitest";
import { updateElement } from "../../src/core/modelEdits.js";
import { FIND_KIND_MAX, type AppState, type BmoFindHit, type FindFile, type FindKind, type FindResponse, type FindResponseNoFiles } from "../../src/shared/types.js";
import {
  answersFor,
  askedFor,
  exactFirst,
  idleGroups,
  instantGroups,
  joined,
  laterGroups,
  noneOf,
  oneKind,
  saidOfGroups,
  searchIndex,
  showAll,
  tooFew,
  withMore,
  type LaterAnswer,
  type OneKind,
  type SearchGroup,
  type SearchIndex,
} from "../../ui/src/common/searchRows.js";
import { client, demoDir, ok, type Client } from "./helpers.js";
import { write } from "./retrievalFixture.js";
import { shop } from "./visibleFixture.js";

const EVERY = { roles: true, reference: true };
const NONE: LaterAnswer = { hits: [], counts: {}, files: [] };

interface Place {
  c: Client;
  index: SearchIndex;
}
const placeOf = async (c: Client): Promise<Place> => ({ c, index: searchIndex({ ...((await ok(c.get("/api/state"))) as AppState), pinned: [] }, () => "x") });
const hitsOf = async ({ c }: Place, q: string, kinds: readonly FindKind[] | null): Promise<Pick<LaterAnswer, "hits" | "counts">> => {
  const { hits, counts } = (await ok(
    c.get("/api/find", { q, files: "0", docs: "use", limit: kinds?.length === 1 ? String(FIND_KIND_MAX) : "50", ...(kinds ? { kinds: kinds.join(",") } : {}) }),
  )) as FindResponseNoFiles;
  return { hits, counts };
};
const filesOf = async ({ c }: Place, q: string, all: boolean): Promise<Pick<LaterAnswer, "files" | "allFiles">> => {
  const { files } = (await ok(c.get("/api/find", { q, limit: "1", files: all ? "all" : "1" }))) as FindResponse;
  return { files: files.files, allFiles: files.total };
};
/** What the page has of all kinds, asked for as it does. */
async function wholeOf(place: Place, q: string): Promise<LaterAnswer> {
  const found = await hitsOf(place, q, null);
  const few = tooFew(found);
  return { ...(few.length ? withMore(found, await hitsOf(place, q, few)) : found), ...(await filesOf(place, q, false)) };
}
/** The list of all kinds, and the one behind the button of a group, asked for as the page does. */
const listOf = ({ index }: Place, q: string, answer: LaterAnswer): SearchGroup[] => {
  const { groups, found } = instantGroups(index, q, []);
  return exactFirst([...groups, ...laterGroups(index, q, answer, found, EVERY)], q);
};
async function allOf(place: Place, q: string, id: string): Promise<OneKind> {
  const asked = askedFor(id);
  const answer = asked === "files" ? { ...NONE, ...(await filesOf(place, q, true)) } : asked ? { ...NONE, ...joined(await Promise.all(asked.map((k) => hitsOf(place, q, [k])))) } : NONE;
  return oneKind(place.index, q, id, answer, true, EVERY, []);
}
const hit = (kind: FindKind, i: number): BmoFindHit => ({ kind, id: `${kind}${i}`, title: `Zebra ${kind} ${i}`, snippet: "zebra", score: 100 - i });
const hits = (kind: FindKind, n: number): BmoFindHit[] => Array.from({ length: n }, (_, i) => hit(kind, i));
const group = (over: Partial<SearchGroup>): SearchGroup => ({ id: "help", title: "Help", rows: [], more: 0, total: 5, most: 1_000, ...over });

describe("the button", () => {
  it("is there only when something is not on screen, and says how many there are when that is known", () => {
    expect(showAll(group({ more: 0 }))).toBeNull();
    expect(showAll(group({ more: 29, total: 34 }))).toBe("Show all 34");
    expect(showAll(group({ more: 1_229, total: 1_234, most: 5_000 }))).toBe("Show all 1,234");
    expect(showAll(group({ more: null, total: null }))).toBe("Show all");
    // Some files have more places than are shown, though each file is there.
    expect(showAll(group({ id: "files", more: null, total: 3, most: 200 }))).toBe("Show all");
  });

  it("does not say “all” of a kind that has more than can be shown", () => {
    expect(showAll(group({ more: 1_229, total: 1_234, most: 1_000 }))).toBe("Show 1,000 of 1,234");
    expect(showAll(group({ id: "files", more: 470, total: 480, most: 200 }))).toBe("Show 200 of 480");
  });

  it("is on no group before anything is typed, although the elements there are the first few", async () => {
    const { index } = await placeOf(client());
    expect(idleGroups(index, [], null).map((g) => showAll(g))).toEqual([null]);
  });
});

describe("the list behind it", () => {
  const QUESTIONS = ["payment", "payments", "draft", "internet banking", "in", "session", "e-mail"];
  let place: Place;
  const whole = new Map<string, LaterAnswer>();
  const alone = new Map<string, OneKind>();
  // All of it is asked for here: the project goes with the first test that ends.
  beforeAll(async () => {
    const dir = demoDir({ withSampleRecords: true, withSampleNotes: true });
    place = await placeOf(client(dir));
    for (const q of QUESTIONS) {
      whole.set(q, await wholeOf(place, q));
      for (const g of listOf(place, q, whole.get(q)!)) if (g.id !== "exact") alone.set(`${q}/${g.id}`, await allOf(place, q, g.id));
    }
  });
  const each = (see: (q: string, g: SearchGroup, all: OneKind) => void): void => {
    for (const q of QUESTIONS) for (const g of listOf(place, q, whole.get(q)!)) if (g.id !== "exact") see(q, g, alone.get(`${q}/${g.id}`)!);
  };

  it("has as many as the button said, each once, and says so in its heading", () => {
    const seen = new Map<string, number>();
    each((q, g, all) => {
      const at = `${q}/${g.id}`;
      expect(new Set(all.rows.map((r) => r.id)).size, at).toBe(all.rows.length);
      const button = showAll(g);
      if (button === null || g.total === null) return;
      const n = g.id === "files" ? new Set(all.rows.map((r) => JSON.stringify({ ...r.target, lines: null }))).size : all.rows.length;
      expect([n, all.cut], at).toEqual([g.total, false]);
      expect(all.heading, at).toBe(`${g.title}, ${g.total.toLocaleString("en-US")}`);
      expect([`Show all ${g.total.toLocaleString("en-US")}`, "Show all"], at).toContain(button);
      seen.set(g.id, (seen.get(g.id) ?? 0) + 1);
    });
    // Each of these had a button for at least one of the texts.
    for (const id of ["elements", "lines", "diagrams", "notes", "help", "files"]) expect(seen.get(id), id).toBeGreaterThan(0);
  });

  it("has every row that was in the group, also those that stood at the top because they are called just that", () => {
    each((q, g, all) => {
      if (g.id === "files") return;
      const rows = new Set(all.rows.map((r) => r.id));
      expect(
        g.rows.filter((r) => !rows.has(r.id)).map((r) => r.id),
        `${q}/${g.id}`,
      ).toEqual([]);
    });
    const [exact] = listOf(place, "payments", whole.get("payments")!);
    const names = exact!.id === "exact" ? exact!.rows.map((r) => r.id) : [];
    for (const id of names)
      expect(
        [...alone].some(([at, k]) => at.startsWith("payments/") && k.rows.some((r) => r.id === id)),
        id,
      ).toBe(true);
  });

  it("starts with the rows that the group shows, in the same order", () => {
    each((q, g, all) => {
      if (["elements", "lines", "diagrams", "flows", "decisions", "help"].includes(g.id)) {
        const [exact] = listOf(place, q, whole.get(q)!);
        const moved = new Set(exact!.id === "exact" ? exact!.rows.map((r) => r.id) : []);
        expect(all.rows.filter((r) => !moved.has(r.id)).slice(0, g.rows.length), `${q}/${g.id}`).toEqual(g.rows);
      }
    });
  });

  it("of what the page knows itself needs no answer of the server", () => {
    for (const id of ["pages", "elements", "lines", "diagrams", "flows"]) expect(askedFor(id), id).toBeNull();
    const { rows, heading, cut } = oneKind(place.index, "payment", "elements", NONE, true, EVERY, []);
    expect(rows.length).toBeGreaterThan(10);
    expect([heading, cut]).toEqual([`Elements, ${rows.length}`, false]);
  });

  it("follows what is typed, within the kind", () => {
    const rows = (typed: string) => oneKind(place.index, typed, "elements", NONE, true, EVERY, []).rows.map((r) => r.id);
    const [some, fewer] = [rows("payment"), rows("payment gateway")];
    expect(fewer.length).toBeLessThan(some.length);
    expect(rows("nothing like it anywhere")).toEqual([]);
  });
});

describe("a kind that is cut", () => {
  let place: Place;
  beforeAll(async () => {
    place = await placeOf(client(shop().root));
  });
  const help = (n: number, total: number, done = true): OneKind => oneKind(place.index, "zebra", "help", { ...NONE, hits: hits("doc", n), counts: { doc: total } }, done, EVERY, []);

  it("says so in its heading, with the number when it is known", () => {
    expect(help(12, 12)).toMatchObject({ heading: "Help, 12", cut: false });
    expect(help(1_000, 1_480)).toMatchObject({ heading: "Help, the first 1,000 of 1,480", cut: true });
    const files = Array.from({ length: 200 }, (_, i): FindFile => ({ kind: "code", path: `f${i}.ts`, name: `f${i}.ts`, from: 1, to: 2, title: "", line: 1, text: "zebra", words: ["zebra"] }));
    expect(oneKind(place.index, "zebra", "files", { ...NONE, files, allFiles: 480 }, true, EVERY, [])).toMatchObject({ heading: "Files, the first 200 of 480", cut: true });
    // Which of the elements that match have no other row is known only for those that the server sent.
    const { elements } = place.index.state;
    const some = elements.slice(0, 3).map((e): BmoFindHit => ({ kind: "element", id: e.id, title: e.name, snippet: "", score: 1 }));
    expect(oneKind(place.index, "zebra", "others", { ...NONE, hits: some, counts: { element: 2_000 } }, true, EVERY, [])).toMatchObject({
      heading: "Other elements and lines, the first 3",
      cut: true,
    });
  });

  it("says no number while the answer is still to come", () => {
    expect(help(5, 34, false).heading).toBe("Help");
  });

  it("without a row says as far as it looked", () => {
    const none = (over: Partial<OneKind>, partial = false) => noneOf({ title: "Files", rows: [], heading: "Files", cut: false, ...over }, " zebra ", partial);
    expect(none({})).toBe("Nothing under “Files” matches “zebra”.");
    expect(none({}, true)).toBe("Nothing that you can see under “Files” matches “zebra”.");
    expect(none({ title: "Other elements and lines", cut: true })).toBe("Nothing under “Other elements and lines” matches “zebra”, as far as the best 1,000 matches go.");
  });
});

describe("notes, and elements that match only as whole words", () => {
  /** Ten parts with a note about a zebra, two of them called so too. */
  async function zoo(): Promise<Place> {
    const p = shop((ws, sc) => {
      const ids = ["customer", "web", "page", "api", "orders", "payments", "vault", "keys", "bank", "shop"];
      ids.forEach((id, i) => updateElement(ws, sc, id, { notes: `Line one\nThe zebra number ${i}`, ...(i < 2 ? { name: `Zebra ${i}` } : {}) }));
    });
    return placeOf(client(p.root));
  }

  it("a note is in the list of notes also when the part it is on has a row of its own", async () => {
    const place = await zoo();
    const groups = listOf(place, "zebra", await wholeOf(place, "zebra"));
    const notes = groups.find((g) => g.id === "notes")!;
    // The two that are called zebra are among the elements, and their notes are no rows here, but they are counted.
    expect(notes.rows.map((r) => r.target)).not.toContainEqual({ to: "note", id: "web" });
    expect([notes.rows.length, notes.total, showAll(notes)]).toEqual([5, 10, "Show all 10"]);
    const all = await allOf(place, "zebra", "notes");
    expect([all.heading, all.rows.length]).toEqual(["Notes, 10", 10]);
    expect(all.rows.map((r) => r.target)).toContainEqual({ to: "note", id: "web" });
    expect(all.rows.every((r) => r.label.startsWith("The zebra number"))).toBe(true);
  });

  it("the notes are all there even when the server sends only its best", async () => {
    const place = await zoo();
    const { hits, counts } = await hitsOf(place, "zebra", ["element"]);
    const all = oneKind(place.index, "zebra", "notes", { ...NONE, hits: hits.slice(0, 2), counts }, true, EVERY, []);
    expect([all.heading, all.rows.length]).toEqual(["Notes, 10", 10]);
  });

  it("other elements: the button has no number while the server's answer is cut, and is not there when the page can account for all", async () => {
    const place = await zoo();
    const { elements } = place.index.state;
    const found = elements.slice(0, 2).map((e): BmoFindHit => ({ kind: "element", id: e.id, title: e.name, snippet: "", score: 1 }));
    const others = (counts: LaterAnswer["counts"]) =>
      laterGroups(place.index, "zzz", { ...NONE, hits: found, counts }, instantGroups(place.index, "zzz", []).found, EVERY).find((g) => g.id === "others");
    expect(showAll(others({ element: 2 })!)).toBeNull();
    expect(showAll(others({ element: 9 })!)).toBe("Show all");
    // As many as the page found by itself: nothing says that there is another.
    const known = instantGroups(place.index, "the", []).found;
    expect(laterGroups(place.index, "the", { ...NONE, counts: { element: known.size } }, known, EVERY)).toEqual([]);
  });
});

describe("files", () => {
  let place: Place;
  let whole: LaterAnswer;
  let all: OneKind;
  const part = (i: number): string => `function part${i}() {\n  return zebra(${i});\n}\n${`// line ${i}\n`.repeat(60)}`;
  beforeAll(async () => {
    const p = shop();
    write(p.root, {
      "src/web/many.ts": Array.from({ length: 8 }, (_, i) => part(i)).join("\n"),
      "src/web/two.ts": `${part(1)}\n${part(2)}`,
      ...Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`src/web/f${i}.ts`, `// ${i}\nconst zebra = ${i};\n`])),
    });
    place = await placeOf(client(p.root, { codeRoot: p.root }));
    whole = { ...NONE, ...(await filesOf(place, "zebra", false)) };
    all = await allOf(place, "zebra", "files");
  });

  it("the button counts files, not places", () => {
    const [files] = laterGroups(place.index, "zebra", whole, new Map(), EVERY);
    expect([files!.id, files!.total, showAll(files!)]).toEqual(["files", 14, "Show all 14"]);
    expect(all.heading).toBe("Files, 14");
  });

  it("each file is named once, with its places below it in the order of the file", () => {
    const at = all.rows.findIndex((r) => r.label === "two.ts");
    const [first, second, next] = all.rows.slice(at);
    expect([first!.under, first!.kind]).toEqual([undefined, "Code"]);
    expect(first!.where).toMatch(/^src\/web\/two\.ts:2 · return zebra\(1\);$/);
    expect(second).toMatchObject({ under: true, label: "two.ts" });
    expect(second!.where).toMatch(/^Line \d+ · return zebra\(2\);$/);
    // It leads to its own line.
    const line = Number(/^Line (\d+)/.exec(second!.where)![1]);
    expect(second!.target).toEqual({ to: "file", path: "src/web/two.ts", lines: { from: line, to: line } });
    expect(next?.label).not.toBe("two.ts");
  });

  it("a file with more places than are listed says so where it is named", () => {
    const many = all.rows.filter((r) => r.label === "many.ts");
    expect(many.map((r) => [r.kind, !!r.under])).toEqual([["Code · 5 of 8 places", false], ...Array(4).fill(["Code", true])]);
  });

  it("two places of one file are one file, so there is no button when both are on screen", () => {
    const [one] = whole.files;
    const [files] = laterGroups(place.index, "zebra", { ...NONE, files: [one!, { ...one!, line: 90 }] }, new Map(), EVERY);
    expect([files!.rows.length, files!.total, showAll(files!)]).toEqual([2, 1, null]);
  });

  it("the button is there for a file that has more places, when every file is on screen", () => {
    const [one] = whole.files;
    const group = (f: FindFile) => laterGroups(place.index, "zebra", { ...NONE, files: [f] }, new Map(), EVERY)[0]!;
    expect(showAll(group({ ...one!, places: 8 }))).toBe("Show all");
    expect(showAll(group(one!))).toBeNull();
  });
});

describe("a kind that others left no room for", () => {
  let place: Place;
  beforeAll(async () => {
    place = await placeOf(client(shop().root));
  });
  const cut = { hits: [...hits("doc", 48), hit("decision", 0), hit("decision", 1)], counts: { doc: 90, decision: 12, comment: 3 } };

  it("is asked for once more, and its hits take the place of the few that there were", () => {
    expect(tooFew(cut)).toEqual(["decision", "comment"]);
    expect(tooFew({ hits: hits("doc", 5), counts: { doc: 90 } })).toEqual([]);
    expect(tooFew({ hits: hits("comment", 3), counts: { comment: 3 } })).toEqual([]);
    const more = { hits: [...hits("decision", 12), ...hits("comment", 3)], counts: { decision: 12, comment: 3 } };
    const both = withMore(cut, more);
    expect(both.counts).toEqual(cut.counts);
    expect(new Set(both.hits.map((h) => `${h.kind} ${h.id}`)).size).toBe(both.hits.length);
    expect(both.hits).toHaveLength(48 + 12 + 3);
    expect(tooFew(both)).toEqual([]);
    const groups = laterGroups(place.index, "zebra", { ...NONE, ...both }, new Map(), EVERY);
    expect(groups.map((g) => [g.id, g.rows.length, showAll(g)])).toEqual([
      ["decisions", 5, "Show all 12"],
      ["comments", 3, null],
      ["help", 5, "Show all 90"],
    ]);
  });

  it("the answer over all kinds is enough for a list when it has all of that kind", () => {
    const answer: LaterAnswer = { ...NONE, hits: [...hits("doc", 5), ...hits("comment", 3)], counts: { doc: 90, comment: 3 } };
    expect([answersFor("comments", answer), answersFor("help", answer), answersFor("elements", answer)]).toEqual([true, false, true]);
    expect(answersFor("files", { ...answer, allFiles: 30 })).toBe(false);
    expect(answersFor("files", answer)).toBe(true);
  });
});

describe("what a screen reader hears", () => {
  it("is how many results there are, and that buttons lead to more, which are no rows of the list", () => {
    const row = { id: "x", testId: "x", icon: "x", label: "X", where: "", kind: "Help", target: { to: "page", page: "x" } } as const;
    expect(saidOfGroups([group({ rows: [row] })])).toBe("1 result");
    expect(saidOfGroups([group({ rows: [row, row] }), group({ more: 3 })])).toBe("2 results. The Tab key leads to buttons that show all of a kind");
  });
});

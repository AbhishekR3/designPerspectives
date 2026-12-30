/** What is called exactly what was typed stands above all other rows of the search (Wave 38b, CAN-14, `exactFirst` in ui/src/common/searchRows.ts), with the real answers of GET /api/find: every kind that has a name, also what the server finds later; never a note, a comment or a line without a label; no row twice, lost or cut off by the limit of its group, and how many more match stays with that group. */

import fs from "node:fs";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { createFlow, updateFlow } from "../../src/core/flows.js";
import { createElement, createRelationship, updateElement } from "../../src/core/modelEdits.js";
import { presetRoles, saveRoles } from "../../src/core/roles.js";
import type { AppState, BmoFindHit, FindResponse, FindResponseNoFiles } from "../../src/shared/types.js";
import { exactFirst, instantGroups, laterGroups, searchIndex, type LaterAnswer, type SearchGroup, type SearchIndex, type SearchRow } from "../../ui/src/common/searchRows.js";
import { client, demoDir, ok, type Client } from "./helpers.js";
import { shop } from "./visibleFixture.js";

const LIMIT = 50;
const rowsOf = (groups: readonly SearchGroup[]): SearchRow[] => groups.flatMap((g) => g.rows);
const idsOf = (groups: readonly SearchGroup[]): string[] => rowsOf(groups).map((r) => r.id);
const exactIds = (groups: readonly SearchGroup[]): string[] => idsOf(groups.filter((g) => g.id === "exact"));
/** All that the list says there is: its rows, and how many more match. */
const total = (groups: readonly SearchGroup[]): number => groups.reduce((n, g) => n + g.rows.length + (g.more ?? 0), 0);

interface Place {
  c: Client;
  index: SearchIndex;
}
const placeOf = async (c: Client): Promise<Place> => ({ c, index: searchIndex({ ...((await ok(c.get("/api/state"))) as AppState), pinned: [] }, () => "x") });
/** The two answers of the server, asked for as the page does. */
async function answerOf({ c }: Place, q: string): Promise<LaterAnswer> {
  const { hits, counts } = (await ok(c.get("/api/find", { q, files: "0", docs: "use", limit: String(LIMIT) }))) as FindResponseNoFiles;
  const { files } = (await ok(c.get("/api/find", { q, limit: "1" }))) as FindResponse;
  return { hits, counts, files: files.files, allFiles: files.total };
}
/** The groups before the exact names are put first. Null: the server has not answered yet. */
function plain({ index }: Place, typed: string, answer: LaterAnswer | null): SearchGroup[] {
  const { groups, found } = instantGroups(index, typed, []);
  return answer ? [...groups, ...laterGroups(index, typed, answer, found, { roles: true, reference: true })] : groups;
}

/** A shop in which one thing of each kind is called "zebra", and three texts say nothing but that. */
async function zebras(): Promise<Place> {
  const p = shop((ws, sc) => {
    createElement(ws, { kind: "softwareSystem", id: "zebra", name: "Zebra" });
    createRelationship(ws, { sourceId: "customer", destinationId: "zebra", description: "zebra" });
    updateFlow(ws, createFlow(ws, "ZEBRA"), { steps: [{ relationshipId: "customer--page", description: "Asks" }] });
    updateElement(ws, sc, "web", { notes: "zebra" });
  });
  fs.mkdirSync(path.join(p.root, "src", "web"), { recursive: true });
  fs.writeFileSync(path.join(p.root, "src", "web", "zebra.py"), "def feed(animal):\n    return zebra\n");
  saveRoles(p.root, [...presetRoles(), { ...presetRoles()[0]!, id: "keeper", name: "Zebra" }], null);
  const c = client(p.root, { codeRoot: p.root });
  await ok(c.post("/api/diagrams/containers-shop/stickies", { text: "zebra", x: 10, y: 10 }));
  await ok(c.post("/api/comments", { kind: "question", target: { type: "element", id: "api" }, text: "zebra", author: "Ana" }));
  await ok(c.post("/api/decisions", { title: "Zebra", status: "accepted", context: "We need one." }));
  await ok(c.post("/api/reference", { title: "Zebra", kind: "pattern", summary: "Stop before it." }));
  return placeOf(c);
}

describe("what is called exactly what was typed", () => {
  const OTHERS = ["data access", "the shop — containers", "zebra.py", "apply a draft", "zebr", "zebras", "the", "payments", "use an api"];
  let place: Place;
  let zebra: LaterAnswer;
  /** What the server found for each of `OTHERS`, and for the heading of a section of dp's help. */
  const answers = new Map<string, LaterAnswer>();
  let help: SearchRow;
  // All of it is asked for here: the project goes with the first test that ends.
  beforeAll(async () => {
    place = await zebras();
    zebra = await answerOf(place, "zebra");
    for (const typed of OTHERS) answers.set(typed, await answerOf(place, typed));
    help = rowsOf(plain(place, "apply a draft", answers.get("apply a draft")!)).find((r) => r.kind === "Help")!;
    answers.set(help.label, await answerOf(place, help.label));
  });
  /** The rows at the top for a text, once the server has answered. */
  const exactFor = (typed: string): SearchRow[] => {
    const [first] = exactFirst(plain(place, typed, answers.get(typed)!), typed);
    return first?.id === "exact" ? first.rows : [];
  };

  it("is one group above all others, in the order of the groups, whatever its kind; upper and lower case and spaces around the text do not count", () => {
    for (const typed of ["zebra", "Zebra", "  ZEBRA "]) {
      const [first, ...others] = exactFirst(plain(place, typed, zebra), typed);
      expect([first!.id, first!.title], typed).toEqual(["exact", "Exactly this name"]);
      expect(first!.rows.map((r) => [r.kind, r.label])).toEqual([
        ["Software System", "Zebra"],
        ["Line", "zebra"],
        ["Flow", "ZEBRA"],
        ["Decision", "Zebra"],
        ["Reference note", "Zebra"],
        ["Role", "Zebra"],
      ]);
      expect(others.map((g) => g.id)).not.toContain("exact");
    }
  });

  it("also a page, a diagram, a file and a section of dp's help, by the whole of their name", () => {
    expect(exactFor("data access").map((r) => r.id)).toContain("page:access");
    expect(exactFor("the shop — containers").map((r) => r.id)).toEqual(["diagram:containers-shop"]);
    expect(exactFor("zebra.py").map((r) => r.kind)).toEqual(["Code"]);
    expect(exactFor(help.label).map((r) => r.id)).toContain(help.id);
  });

  it("never a note, a sticky note or a comment that says just that, because it is a text and no name", () => {
    const groups = exactFirst(plain(place, "zebra", zebra), "zebra");
    const texts = rowsOf(groups).filter((r) => ["Note", "Sticky note", "Comment"].includes(r.kind));
    // All three say nothing but the word, and stay where they were.
    expect(texts.map((r) => [r.kind, r.label])).toEqual([
      ["Note", "zebra"],
      ["Sticky note", "zebra"],
      ["Comment", "zebra"],
    ]);
    expect(groups.filter((g) => g.rows.some((r) => texts.includes(r))).map((g) => g.id)).toEqual(["notes", "comments"]);
  });

  it("never a line without a label, when somebody types the words that stand in place of one", () => {
    // The search finds it by its end, which has the words too. dp gives a line a label, and a file that another program wrote can lack it.
    const { elements, relationships } = place.index.state;
    const line = { ...relationships.find((r) => r.sourceId === "customer")!, description: "" };
    const state: AppState = { ...place.index.state, elements: elements.map((e) => (e.id === "customer" ? { ...e, name: "The no label printer" } : e)), relationships: [line] };
    const index = searchIndex(state, () => "x");
    const groups = exactFirst(plain({ ...place, index }, "no label", null), "no label");
    expect(rowsOf(groups).map((r) => [r.id, r.label])).toContainEqual([`line:${line.id}`, "No label"]);
    expect(exactIds(groups)).toEqual([]);
  });

  it("not what only begins with it or has more words, and with no such name the list is as it was", () => {
    for (const typed of ["zebr", "zebras", "the", "payments"]) {
      const groups = plain(place, typed, answers.get(typed)!);
      expect(exactFirst(groups, typed), typed).toEqual(groups);
    }
  });

  it("what comes later stands there too, below what was there; the rows below the group keep their order", () => {
    const [now, then] = [exactFirst(plain(place, "zebra", null), "zebra"), exactFirst(plain(place, "zebra", zebra), "zebra")];
    expect(exactIds(now)).toEqual(["element:zebra", "line:customer--zebra", expect.stringMatching(/^diagram:flow-/)]);
    expect(exactIds(then).slice(0, 3)).toEqual(exactIds(now));
    expect(exactIds(then).length).toBeGreaterThan(3);
    const below = (groups: SearchGroup[]) => idsOf(groups.filter((g) => g.id !== "exact"));
    expect(below(then).slice(0, below(now).length)).toEqual(below(now));
  });

  it("is never cut off by the limit of five, however far down the server has it; a comment that says just that keeps its rank", () => {
    const hits = (kind: "decision" | "reference" | "comment", titles: string[]): BmoFindHit[] =>
      titles.map((title, i) => ({
        kind,
        id: `${kind}-${i}`,
        title,
        snippet: kind === "comment" ? title : "",
        score: 9 - i,
        target: kind === "comment" ? { to: "comment", id: `${kind}-${i}` } : undefined,
      }));
    const longer = ["Caching of sessions", "Caching of pages", "Caching in the browser", "No caching of prices", "Caching of images"];
    for (const [kind, group] of [
      ["decision", "decisions"],
      ["reference", "reference"],
    ] as const) {
      const answer: LaterAnswer = { hits: hits(kind, [...longer, "Caching", "Caching of files"]), counts: { [kind]: 7 }, files: [] };
      const [first, ...others] = exactFirst(plain(place, "caching", answer), "caching");
      expect([first!.id, first!.rows.map((r) => r.label), first!.more], kind).toEqual(["exact", ["Caching"], 0]);
      // The others stay the best first, and none is lost from the count.
      expect(others.map((g) => [g.id, g.rows.map((r) => r.label), g.more])).toEqual([[group, longer.slice(0, 4), 2]]);
    }
    const comments = plain(place, "caching", { hits: hits("comment", [...longer, "Caching"]), counts: { comment: 6 }, files: [] });
    expect(exactFirst(comments, "caching")).toEqual(comments);
    expect(comments.map((g) => [g.rows.map((r) => r.label), g.more])).toEqual([[longer, 1]]);
  });

  it("a decision that only the server finds brings the group with it", () => {
    expect(exactIds(exactFirst(plain(place, "use an api", null), "use an api"))).toEqual([]);
    expect(exactFor("use an api").map((r) => [r.id, r.label])).toEqual([["decision:0001", "Use an API"]]);
  });
});

/** Names and words of the demo, and texts that name nothing. */
const TYPED = [
  "payments",
  "api",
  "events",
  "decisions",
  "notes",
  "e-mail",
  "customer",
  "statement job",
  "internet banking system",
  "make a payment",
  "landscape",
  "of the",
  "sign in",
  "sends e-mail using",
  "zzqqzz",
];

describe("the rest of the list", () => {
  let place: Place;
  const answers = new Map<string, LaterAnswer>();
  beforeAll(async () => {
    const dir = demoDir({ withSampleRecords: true, withSampleNotes: true });
    place = await placeOf(client(dir, { codeRoot: path.join(dir, "sample_code") }));
    for (const t of TYPED) answers.set(t, await answerOf(place, t));
  }, 60_000);

  it("no row stands there twice, none is lost, no group is there for nothing, and as many more match as before", () => {
    let moved = 0;
    const labels = [...place.index.state.elements.map((e) => e.name), ...place.index.state.relationships.map((r) => r.description), ...place.index.state.diagrams.map((d) => d.title)];
    for (const typed of [...TYPED, ...new Set(labels.filter(Boolean))])
      for (const answer of [null, answers.get(typed)]) {
        if (answer === undefined) continue;
        const before = plain(place, typed, answer);
        const after = exactFirst(before, typed);
        const ids = idsOf(after);
        expect(new Set(ids).size, typed).toBe(ids.length);
        expect([...ids].sort(), typed).toEqual(idsOf(before).sort());
        expect(
          after.filter((g) => !g.rows.length && g.more === 0).map((g) => g.id),
          typed,
        ).toEqual([]);
        expect(total(after), typed).toBe(total(before));
        moved += exactIds(after).length ? 1 : 0;
      }
    expect(moved).toBeGreaterThan(40);
  });

  it("each group says itself how many more match, also one whose rows all moved up; the exact names never do", () => {
    const group = (id: string, names: string[], more: number | null): SearchGroup => ({
      id,
      title: id,
      total: more === null ? null : names.length + more,
      most: Infinity,
      rows: names.map((label, i) => ({ id: `${id}:${i}`, testId: "", icon: "", label, where: "", kind: "", target: { to: "page", page: "" } })),
      more,
    });
    const seen = (groups: SearchGroup[]) => groups.map((g) => [g.id, g.rows.length, g.more]);
    expect(seen(exactFirst([group("elements", ["Pays", "Pays back"], 13), group("lines", ["pays", "PAYS"], 3), group("roles", ["Pays"], 0), group("help", ["Pays"], 4)], "pays"))).toEqual([
      ["exact", 5, 0],
      ["elements", 1, 13],
      ["lines", 0, 3],
      ["help", 0, 4],
    ]);
    expect(seen(exactFirst([group("elements", ["Pays", "Pays back"], 13), group("lines", ["Repays"], 3)], "pays"))).toEqual([
      ["exact", 1, 0],
      ["elements", 1, 13],
      ["lines", 1, 3],
    ]);
  });

  it("more lines with one label than there is room for: five of them at the top, and the lines say how many more match", async () => {
    const p = shop((ws) => {
      for (const from of ["customer", "web", "api", "vault", "shop", "page", "orders"]) createRelationship(ws, { sourceId: from, destinationId: "bank", description: "Pays" });
    });
    const here = await placeOf(client(p.root));
    const groups = exactFirst(plain(here, "pays", null), "pays");
    expect(groups.map((g) => [g.id, g.rows.length, g.more])).toEqual([
      ["exact", 5, 0],
      ["lines", 0, 2],
    ]);
  });
});

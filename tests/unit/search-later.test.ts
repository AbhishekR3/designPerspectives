/** What the server's answers add to the search of the page (Wave 38b, CAN-14, `laterGroups` in ui/src/common/searchRows.ts), with the real answers of GET /api/find: a row for each kind and where it leads, nothing listed twice or lost, no row that moves when an answer comes, roles and reference notes only for who can open them, and how many more there are only where that is known. */

import fs from "node:fs";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { createRelationship, updateElement, updateRelationship } from "../../src/core/modelEdits.js";
import { presetRoles, saveRoles } from "../../src/core/roles.js";
import type { AppState, BmoFindHit, FindFile, FindResponse, FindResponseNoFiles } from "../../src/shared/types.js";
import { tokenize } from "../../src/shared/words.js";
import { instantGroups, laterGroups, searchIndex, type LaterAnswer, type SearchGroup, type SearchIndex, type SearchRow } from "../../ui/src/common/searchRows.js";
import { client, demoDir, ok, type Client } from "./helpers.js";
import { shop } from "./visibleFixture.js";

const EVERY = { roles: true, reference: true };
const LIMIT = 50;

interface Place {
  c: Client;
  index: SearchIndex;
}
const placeOf = async (c: Client): Promise<Place> => {
  const state = (await ok(c.get("/api/state"))) as AppState;
  return { c, index: searchIndex({ ...state, pinned: [] }, (kind) => `icon-${kind}`) };
};
/** The two requests of the page, one after the other. */
async function askedFor({ c }: Place, q: string): Promise<{ first: LaterAnswer; whole: LaterAnswer }> {
  const { hits, counts } = (await ok(c.get("/api/find", { q, files: "0", limit: String(LIMIT) }))) as FindResponseNoFiles;
  const { files } = (await ok(c.get("/api/find", { q, limit: "1" }))) as FindResponse;
  const first: LaterAnswer = { hits, counts, files: [] };
  return { first, whole: { ...first, files: files.files, allFiles: files.total } };
}
const later = (index: SearchIndex, typed: string, answer: LaterAnswer, shows = EVERY): SearchGroup[] => laterGroups(index, typed, answer, instantGroups(index, typed, []).found, shows);
/** The whole list of the search box. */
const list = (index: SearchIndex, typed: string, answer: LaterAnswer | null, shows = EVERY): SearchGroup[] => [
  ...instantGroups(index, typed, []).groups,
  ...(answer ? later(index, typed, answer, shows) : []),
];
const rowsOf = (groups: readonly SearchGroup[]): SearchRow[] => groups.flatMap((g) => g.rows);
const said = (groups: readonly SearchGroup[]): string[] => groups.flatMap((g) => g.rows.map((r) => [g.title, r.label, r.where, r.kind].join(" | ")));
const hit = (over: Partial<BmoFindHit> & Pick<BmoFindHit, "kind" | "id">): BmoFindHit => ({ title: "", snippet: "", score: 1, ...over });
/** An answer with these hits, which are all there are unless `over` counts more. */
const answer = (hits: BmoFindHit[], over: Partial<LaterAnswer> = {}): LaterAnswer => {
  const counts: LaterAnswer["counts"] = {};
  for (const { kind } of hits) counts[kind] = (counts[kind] ?? 0) + 1;
  return { hits, counts, files: [], ...over };
};

/** The shop with the word "zebra" in one thing of each kind that only the server looks through. */
async function zebras(): Promise<Place> {
  const p = shop((ws, sc) => {
    updateElement(ws, sc, "web", { notes: "# Setup\n\n- Runs on **two** hosts\n- Fed by a [zebra](https://example.com) at night" });
    updateRelationship(ws, "orders--payments", { notes: "The zebra waits here." });
  });
  fs.mkdirSync(path.join(p.root, "src", "web"), { recursive: true });
  fs.writeFileSync(path.join(p.root, "src", "web", "stable.py"), "# The page\n\n\ndef feed_zebra(animal):\n    return animal\n");
  saveRoles(p.root, [...presetRoles(), { ...presetRoles()[0]!, id: "keeper", name: "Zebra keeper" }], null);
  const c = client(p.root, { codeRoot: p.root });
  await ok(c.post("/api/diagrams/containers-shop/stickies", { text: "Ask the **zebra** first", x: 10, y: 10 }));
  await ok(c.post("/api/comments", { kind: "question", target: { type: "element", id: "api" }, text: "Where does the zebra sleep?", author: "Ana" }));
  await ok(c.post("/api/decisions", { title: "Buy a zebra", status: "accepted", context: "We need one." }));
  await ok(c.post("/api/reference", { title: "Zebra crossing", kind: "pattern", summary: "Stop before it." }));
  await ok(c.upload("Zebra feeding times\nAt noon.\n", "feeding.txt").then((r) => (expect(r.status).toBe(200), r)));
  return placeOf(c);
}

describe("a row for each kind of thing", () => {
  let place: Place;
  let whole: LaterAnswer;
  let help: LaterAnswer;
  beforeAll(async () => {
    place = await zebras();
    ({ whole } = await askedFor(place, "zebra"));
    ({ first: help } = await askedFor(place, "apply a draft"));
  });

  it("says what it is and where, in groups in one order, and a note by the line that has the word, without its Markdown", () => {
    const groups = later(place.index, "zebra", whole);
    expect(groups.map((g) => g.id)).toEqual(["notes", "decisions", "comments", "reference", "roles", "files"]);
    const text = said(groups);
    expect(text).toContain("Notes | Fed by a zebra at night | On The web | Note");
    expect(text).toContain("Notes | The zebra waits here. | On The orders → The payments | Note");
    expect(text).toContain("Notes | Ask the zebra first | On The shop — containers | Sticky note");
    expect(text).toContain("Decisions | Buy a zebra | Decision 0006, accepted | Decision");
    expect(text).toContain("Comments | Where does the zebra sleep? | Question by Ana about The api | Comment");
    expect(text).toContain("Reference notes | Zebra crossing | Stop before it. | Reference note");
    expect(text).toContain("Roles | Zebra keeper | People and permissions | Role");
    expect(text).toContain("Files | stable.py | src/web/stable.py:4 · def feed_zebra(animal): | Code");
  });

  it("leads to the thing itself", () => {
    const targets = rowsOf(later(place.index, "zebra", whole)).map((r) => r.target);
    const has = (target: object) => expect(targets).toContainEqual(target);
    has({ to: "note", id: "web" });
    has({ to: "note", id: "orders--payments" });
    has({ to: "sticky", diagram: "containers-shop", id: expect.stringMatching(/^st-/) });
    has({ to: "decision", id: "0006" });
    has({ to: "comment", id: expect.any(String) });
    has({ to: "reference", slug: "zebra-crossing" });
    has({ to: "role", id: "keeper" });
    has({ to: "file", path: "src/web/stable.py", lines: { from: 4, to: 4 } });
  });

  it("dP's help by the heading of its section, which the help card is opened with", () => {
    const { rows } = later(place.index, "apply a draft", help).find((g) => g.id === "help")!;
    expect(rows.length).toBeGreaterThan(0);
    for (const r of rows) {
      const h = help.hits.find((x) => `help:${x.id}` === r.id)!;
      expect(r.target).toEqual({ to: "help", id: h.id, heading: h.title });
      expect(r.kind).toBe("Help");
      expect(r.label).not.toMatch(/`|\*\*/);
      expect(r.where).not.toBe("");
    }
  });

  it("roles and reference notes only for a person who can open their place, and everything else stays", () => {
    const all = rowsOf(later(place.index, "zebra", whole)).map((r) => r.id);
    const none = later(place.index, "zebra", whole, { roles: false, reference: false });
    expect(none.map((g) => g.id)).toEqual(["notes", "decisions", "comments", "files"]);
    expect(rowsOf(none).map((r) => r.id)).toEqual(all.filter((id) => !/^(role|reference):/.test(id)));
    expect(later(place.index, "zebra", whole, { roles: false, reference: true }).map((g) => g.id)).not.toContain("roles");
    expect(later(place.index, "zebra", whole, { roles: true, reference: false }).map((g) => g.id)).not.toContain("reference");
  });

  it("an attached file by its name and the line, and one that was found by its name alone by what it is", () => {
    const file = (over: Partial<FindFile>): FindFile => ({ kind: "attachment", hash: "a".repeat(64), name: "notes/plan.md", title: "Text", text: "", words: [], ...over });
    const [byLine, byName] = rowsOf(later(place.index, "plan", answer([], { files: [file({ line: 7, text: "The plan" }), file({ hash: "b".repeat(64) })] })));
    expect([byLine!.label, byLine!.where, byLine!.kind, byLine!.target]).toEqual(["plan.md", "Line 7 · The plan", "Attached file", { to: "attachment", hash: "a".repeat(64), name: "notes/plan.md" }]);
    expect([byName!.label, byName!.where]).toEqual(["plan.md", "Text"]);
  });
});

/** The demo with its notes, comments, reference notes and files, and words of every kind to look for in it. */
const WORDS = [
  "payments",
  "api",
  "mainframe",
  "banking",
  "session",
  "e-mail",
  "customer",
  "spring",
  "events",
  "decision",
  "the payments",
  "draft",
  "authenticate",
  "java",
  "cache",
  "limit",
  "runbook",
  "sign in",
];

describe("the list as a whole", () => {
  let place: Place;
  const answers = new Map<string, { first: LaterAnswer; whole: LaterAnswer }>();
  beforeAll(async () => {
    const dir = demoDir({ withSampleRecords: true, withSampleNotes: true, withSampleAttachments: true });
    place = await placeOf(client(dir, { codeRoot: path.join(dir, "sample_code") }));
    for (const w of WORDS) answers.set(w, await askedFor(place, w));
  }, 60_000);

  it("rows that are on screen keep their place when the notes come, and again when the files come", () => {
    let grew = 0;
    for (const [w, { first, whole }] of answers) {
      const [now, then, last] = [list(place.index, w, null), list(place.index, w, first), list(place.index, w, whole)].map((g) => rowsOf(g).map((r) => r.id));
      expect(then!.slice(0, now!.length), w).toEqual(now);
      expect(last!.slice(0, then!.length), w).toEqual(then);
      grew += last!.length > then!.length && then!.length > now!.length ? 1 : 0;
      // The groups that were there say the same: their heading and how many more match.
      const heads = (g: SearchGroup[]) => g.map((x) => [x.id, x.title, x.more]);
      expect(heads(list(place.index, w, first)).slice(0, heads(list(place.index, w, null)).length), w).toEqual(heads(list(place.index, w, null)));
    }
    expect(grew).toBeGreaterThan(3);
  });

  it("an element or a line that is there already is not listed once more, and no two rows have one name", () => {
    let others = 0;
    for (const [w, { whole }] of answers) {
      const { found, groups } = instantGroups(place.index, w, []);
      const add = later(place.index, w, whole);
      for (const r of add.find((g) => g.id === "others")?.rows ?? []) {
        others++;
        expect(found.has((r.target as { id: string }).id), `${w}: ${r.id}`).toBe(false);
      }
      const ids = rowsOf([...groups, ...add]).map((r) => r.id);
      expect(new Set(ids).size, w).toBe(ids.length);
    }
    expect(others).toBeGreaterThan(0);
  });

  it("everything that the server found is there, or is counted, also what it did not send", () => {
    let cut = 0;
    // Each answer as it came, and as a server would send it that has room for the best ten.
    for (const [w, whole] of [...answers].flatMap(([word, { whole: a }]) => [[word, a] as const, [word, { ...a, hits: a.hits.slice(0, 10) }] as const])) {
      const { found } = instantGroups(place.index, w, []);
      const add = later(place.index, w, whole);
      const all = (id: string): number | null => {
        const g = add.find((x) => x.id === id);
        if (g) expect(g.more === null ? null : g.rows.length + g.more, `${w}: ${id}`).toBe(g.total);
        return g ? g.total : 0;
      };
      const { counts } = whole;
      for (const [id, kind] of [
        ["decisions", "decision"],
        ["comments", "comment"],
        ["reference", "reference"],
        ["roles", "role"],
        ["help", "doc"],
      ] as const)
        expect(all(id), `${w}: ${id}`).toBe(counts[kind] ?? 0);
      // A note counts also when the thing it is on is a row, but a group of notes is there only for one that is on nothing that has a row.
      const looked = new Set(tokenize(w));
      const { elements, relationships } = place.index.state;
      const noted = new Set([...elements, ...relationships].filter((x) => tokenize(x.notes).some((n) => looked.has(n))).map((x) => x.id));
      const notes = [...noted].some((id) => !found.get(id)) || counts.sticky ? noted.size + (counts.sticky ?? 0) : 0;
      expect(all("notes"), w).toBe(notes);
      // What else the words are in is known only when the server sent all of it.
      const things = whole.hits.filter((h) => h.kind === "element" || h.kind === "relationship");
      const others = things.filter((h) => !found.has(h.id) && !noted.has(h.id)).length;
      const every = things.length === (counts.element ?? 0) + (counts.relationship ?? 0);
      if (every) expect(all("others"), w).toBe(others);
      else if (others) expect(all("others"), w).toBeNull();
      if (!every && others) cut++;
    }
    expect(cut).toBeGreaterThan(0);
  });

  it("before the first answer there is what the page knows, and an answer with nothing in it adds nothing", () => {
    expect(later(place.index, "payments", answer([]))).toEqual([]);
    expect(list(place.index, "payments", answer([]))).toEqual(list(place.index, "payments", null));
  });
});

describe("what does not fit", () => {
  let place: Place;
  beforeAll(async () => {
    place = await placeOf(client(shop().root));
  });
  const comments = (n: number) => Array.from({ length: n }, (_, i) => hit({ kind: "comment", id: `c${i}`, title: "question about The api", snippet: `Question ${i}` }));

  it("five rows of a group, the best first, and how many more match, with those that the server did not send", () => {
    const [group] = later(place.index, "question", answer(comments(8)));
    expect(group!.rows.map((r) => r.label)).toEqual(["Question 0", "Question 1", "Question 2", "Question 3", "Question 4"]);
    expect(group!.more).toBe(3);
    expect(later(place.index, "question", answer(comments(8), { counts: { comment: 80 } }))[0]).toMatchObject({ rows: { length: 5 }, more: 75, total: 80 });
  });

  it("a thing that this page does not have, because it shows an older state, is no row", () => {
    const gone = [
      hit({ kind: "element", id: "gone", title: "Gone", target: { to: "object", id: "gone", name: "Gone", kind: "container" } }),
      hit({ kind: "relationship", id: "gone--bank", title: "Gone" }),
      hit({ kind: "sticky", id: "st-x", title: "Sticky note" }),
    ];
    expect(later(place.index, "gone", answer(gone))).toEqual([]);
    // A decision that is new is there all the same, by the title of the answer.
    expect(said(later(place.index, "gone", answer([hit({ kind: "decision", id: "0099", title: "Decision 0099: New" })])))).toEqual(["Decisions | Decision 0099: New | Decision 0099 | Decision"]);
  });

  it("a long line of a note begins near the word", () => {
    const { index } = place;
    const long = `${"before ".repeat(40)}zebra ${"after ".repeat(80)}`;
    const state: AppState = { ...index.state, elements: index.state.elements.map((e) => (e.id === "web" ? { ...e, notes: `First line\n${long}` } : e)) };
    const [row] = rowsOf(
      later(
        searchIndex(state, () => "x"),
        "zebra",
        answer([hit({ kind: "element", id: "web" })]),
      ),
    );
    expect(row!.label).toMatch(/^….{30,45}zebra after/);
    expect(row!.label.length).toBeLessThanOrEqual(300);
  });
});

describe("a note that the server found", () => {
  /** The rows of the notes for a text, asked of a shop that was changed. */
  async function notesFor(typed: string, change: NonNullable<Parameters<typeof shop>[0]>): Promise<{ groups: SearchGroup[]; hits: readonly BmoFindHit[] }> {
    const place = await placeOf(client(shop(change).root));
    const { first } = await askedFor(place, typed);
    return { groups: list(place.index, typed, first), hits: first.hits };
  }

  it("is listed also when what it is on matches by itself and there is no room for that", async () => {
    // Seven lines go to the bank, five of them with a note about it, and the search has room for five lines.
    const { groups, hits } = await notesFor("bank", (ws) => {
      for (const from of ["customer", "web", "api", "vault", "shop"]) {
        const id = createRelationship(ws, { sourceId: from, destinationId: "bank", description: `Asks ${from}` });
        updateRelationship(ws, id, { notes: `The bank says to ${from}: closed on holidays` });
      }
    });
    const found = hits.filter((h) => h.kind === "relationship").map((h) => h.id);
    expect(found).toHaveLength(7);
    const there = rowsOf(groups).flatMap((r) => ("id" in r.target ? [r.target.id] : []));
    expect(found.filter((id) => !there.includes(id))).toEqual([]);
  });

  it("is not said to match by a small word such as “the”, which the server does not look for", async () => {
    // Only the description has the word that is looked for.
    const { groups } = await notesFor("refund for the guests", (ws, sc) => updateElement(ws, sc, "web", { description: "Pays a refund", notes: "Restart it in the morning" }));
    expect(said(groups).filter((s) => s.includes("Restart it"))).toEqual([]);
    expect(said(groups).filter((s) => s.includes("The web |"))).not.toEqual([]);
  });

  it("is shown by its line also when it is typed without the accents that the server does not need", async () => {
    const { groups, hits } = await notesFor("cafe", (ws, sc) => updateElement(ws, sc, "web", { notes: "Opens at nine\nNext to the café" }));
    expect(hits.map((h) => h.id)).toContain("web");
    expect(said(groups)).toContain("Notes | Next to the café | On The web | Note");
  });
});

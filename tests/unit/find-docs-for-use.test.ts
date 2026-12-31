/** The search of the page looks only in the docs for a person who uses dp (Wave 38b, CAN-14): `GET /api/find?docs=use` has the README, the user guide, the how-to for drafts, the commands and the help card and nothing else of dp's docs, takes room for no other hit, and lets the page count what does not fit; without it, and for every other reader, the search is what it was. */

import { describe, expect, it } from "vitest";
import { buildRepoCorpus, helpForUse, searchHelp } from "../../src/assistant/help.js";
import type { AppState, BmoFindHit, FindResponse } from "../../src/shared/types.js";
import { exactFirst, instantGroups, laterGroups, searchIndex } from "../../ui/src/common/searchRows.js";
import { client, demoDir, ok, type Client, type Res } from "./helpers.js";

const FOR_USE = ["README.md", "cli", "docs/planned-change.md", "docs/user-guide.md", "ui"];
/** The rest of what `dp help` knows: it is about how dp is made. */
const NOT_FOR_USE = ["docs/CHANGELOG.md", "docs/CONTRIBUTING.md", "docs/decisions.md"];
/** The most that `GET /api/find` gives, and what the page asks for. */
const LIMIT = "50";

const find = (c: Client, q: string, more: Record<string, string> = {}): Promise<Res> => c.get("/api/find", { q, files: "0", limit: LIMIT, ...more });
const hitsFor = async (c: Client, q: string, more: Record<string, string> = {}): Promise<BmoFindHit[]> => ((await ok(find(c, q, more))) as FindResponse).hits;
/** How many sections of the five have a word of the text, however many hits there is room for. */
const sectionsWith = (q: string): number => searchHelp(helpForUse(buildRepoCorpus()), q, 100_000).length;
const isDoc = (h: BmoFindHit): boolean => h.kind === "doc";
/** The source of a section: what stands before the "#" of its ID. */
const sources = (hits: readonly BmoFindHit[]): string[] => [...new Set(hits.filter(isDoc).map((h) => h.id.split("#")[0]!))].sort();
/** Words that dp's own docs are full of, those about how dp is made too. */
const QUESTIONS = ["draft", "changelog version added", "decision stored in the model", "security problem", "wave", "payments", "keyboard search", "apply a draft"];

describe("the docs for a person who uses dP", () => {
  it("are every section of the README, the user guide, the how-to for drafts, the commands and the help card, in their order, and no other", () => {
    const corpus = buildRepoCorpus();
    const kept = helpForUse(corpus);
    expect([...new Set(kept.map((s) => s.file))].sort()).toEqual(FOR_USE);
    expect(kept).toEqual(corpus.filter((s) => FOR_USE.includes(s.file)));
    // There was something to leave out: the decisions, the changelog and the security model.
    expect([...new Set(corpus.filter((s) => !kept.includes(s)).map((s) => s.file))].sort()).toEqual(NOT_FOR_USE);
  });
});

describe("GET /api/find?docs=use", () => {
  it("has sections of those five and of no other, where the whole search has the others too", async () => {
    const c = client();
    const [all, use] = [[] as BmoFindHit[], [] as BmoFindHit[]];
    for (const q of QUESTIONS) {
      all.push(...(await hitsFor(c, q)));
      const hits = await hitsFor(c, q, { docs: "use" });
      expect(FOR_USE, q).toEqual(expect.arrayContaining(sources(hits)));
      use.push(...hits);
    }
    expect(sources(use)).toEqual(FOR_USE);
    expect(sources(all)).toEqual([...FOR_USE, ...NOT_FOR_USE].sort());
  });

  it("the name of a section of the how-to for drafts leads to it, above everything else", async () => {
    const c = client();
    const index = searchIndex({ ...((await ok(c.get("/api/state"))) as AppState), pinned: [] }, () => "x");
    for (const q of ["undo an apply", "Undo an apply"]) {
      const { groups, found } = instantGroups(index, q, []);
      const { hits, counts } = (await ok(find(c, q, { docs: "use" }))) as FindResponse;
      const answer = { hits, counts, files: [] };
      const [first] = exactFirst([...groups, ...laterGroups(index, q, answer, found, { roles: true, reference: true })], q);
      expect([first!.title, first!.rows.map((r) => [r.kind, r.label, r.target])]).toEqual([
        "Exactly this name",
        [["Help", "Undo an apply", { to: "help", id: "docs/planned-change.md#undo-an-apply", heading: "Undo an apply" }]],
      ]);
    }
  });

  it("finds the same of the project as the whole search, each hit with the same words", async () => {
    const c = client(demoDir({ withSampleRecords: true, withSampleNotes: true }));
    const kinds = "element,relationship,sticky,decision,comment,role,reference";
    const said = (hits: BmoFindHit[]) => hits.map(({ score: _, ...h }) => h).sort((a, b) => (`${a.kind} ${a.id}` < `${b.kind} ${b.id}` ? -1 : 1));
    let n = 0;
    for (const q of ["payments", "mainframe", "session", "e-mail", "spring"]) {
      const whole = await hitsFor(c, q, { kinds });
      expect(whole.length, q).toBeLessThan(Number(LIMIT));
      expect(said(await hitsFor(c, q, { kinds, docs: "use" })), q).toEqual(said(whole));
      n += whole.length;
    }
    expect(n).toBeGreaterThan(20);
  });

  it("what is left out takes no room: there are as many hits as were asked for, or all there are", async () => {
    const c = client();
    for (const q of ["draft", "decision"]) {
      // The best of the whole search are to a large part about how dp is made.
      const whole = await hitsFor(c, q, { kinds: "doc" });
      expect(whole.filter((h) => !FOR_USE.includes(h.id.split("#")[0]!)).length, q).toBeGreaterThan(5);
      expect(sectionsWith(q), q).toBeGreaterThan(20);
      for (const limit of [1, 20, 50]) expect(await hitsFor(c, q, { docs: "use", kinds: "doc", limit: String(limit) }), `${q} ${limit}`).toHaveLength(Math.min(limit, sectionsWith(q)));
    }
  });

  it("the page counts the sections that it has no room for, and only those a person who uses dP reads", async () => {
    const c = client();
    const index = searchIndex({ ...((await ok(c.get("/api/state"))) as AppState), pinned: [] }, () => "x");
    let counted = 0;
    for (const q of ["keyboard", "stickies", "screenshot", "checklist item", "zoom", "undo", "draft"]) {
      const { hits, counts } = (await ok(find(c, q, { docs: "use" }))) as FindResponse;
      const docs = sectionsWith(q);
      if (docs <= 5) continue;
      const help = laterGroups(index, q, { hits, counts, files: [] }, instantGroups(index, q, []).found, { roles: true, reference: true }).find((g) => g.id === "help")!;
      expect([help.rows.length, help.more, help.total], q).toEqual([5, docs - 5, docs]);
      // The answer has no room for all of them, and says how many there are all the same.
      if (docs > hits.filter(isDoc).length) counted++;
    }
    expect(counted).toBeGreaterThan(0);
  });

  it("goes with `kinds` and with a search of the files", async () => {
    const c = client();
    const kinds = async (q: Record<string, string>) => [...new Set((await hitsFor(c, "payments", { docs: "use", ...q })).map((h) => h.kind))].sort();
    expect((await kinds({})).length).toBeGreaterThan(2);
    expect(await kinds({ kinds: "element,doc" })).toEqual(["doc", "element"]);
    const whole = (await ok(c.get("/api/find", { q: "payments", docs: "use" }))) as FindResponse;
    expect(whole.files).not.toBeNull();
    expect(FOR_USE).toEqual(expect.arrayContaining(sources(whole.hits)));
  });

  it("every other value is refused, and says which one there is", async () => {
    const c = client();
    for (const docs of ["", "all", "USE", "use ", "0", "use,cli"]) {
      const r = await find(c, "draft", { docs });
      expect([r.status, r.json().detail], JSON.stringify(docs)).toEqual([422, '"docs" must be "use" when it is there.']);
    }
  });
});

describe("without `docs`", () => {
  it("the answer is what the chat's `find` has, which looks in all of dP's docs", async () => {
    const c = client();
    for (const q of QUESTIONS) {
      const { hits } = (await ok(c.get("/api/find", { q, files: "0" }))) as FindResponse;
      expect(hits, q).toEqual((await ok(c.get("/api/bmo/command", { line: `find ${q}` }))).hits);
      expect(hits.length, q).toBeGreaterThan(0);
    }
  });

  it("and it is so also after somebody asked with it", async () => {
    const c = client();
    const before = (await find(c, "decision")).text;
    await ok(find(c, "decision", { docs: "use" }));
    expect((await find(c, "decision")).text).toBe(before);
    expect(sources(JSON.parse(before).hits)).toContain("docs/decisions.md");
  });
});

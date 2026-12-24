/** The routes of design reviews (Wave 31): what a review can be made of, starting one from picks with texts of the server, everything that is refused and writes nothing then, one file for each press, follow-ups, and reads that write nothing. */

import fs from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { REVIEW_LIST } from "../../src/core/designReview.js";
import { RULE_IDS, RULES, ruleDef, type RuleId } from "../../src/shared/rules.js";
import { REVIEW_ROWS_MAX, type ChecklistItem, type DesignReviewChoices, type FindingsResponse, type ReferenceEntryInput } from "../../src/shared/types.js";
import { boxes, line, store, type Parts } from "./detectorFixture.js";
import { client, ok, type Client } from "./helpers.js";
import { at, filesIn, findingsOf, froms, isWhole, itemFile, LOOP, patch, PROJECT, projectOf, readItem, refused, review, rowFrom, start, watched, written, type Picks } from "./reviewFixture.js";

const CYCLE = "structure/cycle";
const ID = /^architecture\/checklist\/k-[0-9a-f]{10}\.json$/;

let dir: string;
let c: Client;
/** The shop, with the preset that looks for loops on. */
beforeEach(() => {
  dir = projectOf(LOOP, { presets: { structure: true } });
  c = client(dir);
});

const choices = (scope?: string, by = c): Promise<DesignReviewChoices> => ok(by.get(`/api/reviews/choices${scope === undefined ? "" : `?scope=${encodeURIComponent(scope)}`}`));
const addNote = (note: ReferenceEntryInput, by = c) => ok(by.post("/api/reference", note));
const loopId = async (): Promise<string> => (await findingsOf(c, CYCLE))[0]!.id;
const acknowledge = (finding: string) => ok(c.post("/api/findings/acknowledge", { finding, reason: "Known." }));

// ------------------------------------------------------------------ the choices

describe("what a review can be made of", () => {
  it("dp's list, the notes of the library, the open findings and the rules, and nothing is written", async () => {
    await addNote({ title: "Entity Trap", kind: "anti-pattern", check: true, summary: "Tables as services.", signs: "- One service per table" });
    await addNote({ title: "House words" });
    const { answer, files } = await watched(dir, () => choices());
    expect(files).toEqual([]);
    expect([answer.scope, answer.name]).toEqual([PROJECT, "The whole model"]);
    expect(answer.list).toEqual(REVIEW_LIST.map(({ key, topic, text }) => ({ key, topic, text })));
    expect(answer.notes).toEqual(
      expect.arrayContaining([
        { slug: "entity-trap", title: "Entity Trap", kind: "anti-pattern", check: true, summary: "Tables as services.", scope: "project" },
        expect.objectContaining({ slug: "house-words", check: false }),
      ]),
    );
    expect(answer.notes).toHaveLength(2);
    const open = await findingsOf(c);
    expect(open.length).toBeGreaterThan(3);
    expect(answer.findings).toEqual(open.map(({ id, rule, title, severity }) => ({ id, rule, title, severity })));
    expect(answer.moreFindings).toBe(0);
  });

  it("every rule but those only the checklist has, each with its words and how it stands in the project", async () => {
    await ok(c.patch("/api/rules-settings", { overrides: { descriptions: { off: true } } }));
    const { rules } = await choices();
    expect(rules.map((r) => r.id)).toEqual(RULE_IDS.filter((id) => !ruleDef(id).checklistOnly));
    expect(rules.length).toBeLessThan(RULE_IDS.length);
    for (const r of rules) expect([r.id, r.title, r.text]).toEqual([r.id, ruleDef(r.id as RuleId).title, ruleDef(r.id as RuleId).means]);
    const state = (id: RuleId) => rules.find((r) => r.id === id)?.state;
    expect([state("descriptions"), state(CYCLE), state("runtime/chatty-pair")]).toEqual(["switched-off", "on", "review-only"]);
  });

  it("for a part only the findings about it or that name it, also from a member a loop is not stored on", async () => {
    const loop = await loopId();
    const of = async (id: string) => (await choices(id)).findings;
    for (const id of ["a", "b", "c", "shop"]) expect((await of(id)).map((f) => f.id)).toContain(loop);
    for (const id of ["d", "bank", "vault"]) expect((await of(id)).map((f) => f.id)).not.toContain(loop);
    const { scope, name, findings, list, rules } = await choices("vault");
    expect([scope, name]).toEqual([at("vault"), "VAULT"]);
    expect(findings.length).toBeGreaterThan(0);
    expect(findings.length).toBeLessThan((await choices()).findings.length);
    // What else can be asked is the same everywhere.
    expect([list.length, rules.length]).toEqual([12, (await choices()).rules.length]);
  });

  it("no finding that is acknowledged", async () => {
    const loop = await loopId();
    const before = (await choices()).findings.map((f) => f.id);
    await acknowledge(loop);
    expect((await choices()).findings.map((f) => f.id)).toEqual(before.filter((id) => id !== loop));
  });

  it("the first 200 findings, and how many more there are", async () => {
    const names = Array.from({ length: REVIEW_ROWS_MAX + 30 }, (_, i) => `n${i}`);
    const big = client(projectOf({ containers: boxes(...names) }));
    const { findings, moreFindings } = await choices(undefined, big);
    expect(findings).toHaveLength(REVIEW_ROWS_MAX);
    expect(new Set(findings.map((f) => f.id)).size).toBe(REVIEW_ROWS_MAX);
    const page = (await ok(big.get("/api/findings"))) as FindingsResponse;
    const open = page.findings.length + (page.more ?? []).reduce((n, m) => n + m.targets.length, 0);
    expect(open).toBeGreaterThan(names.length);
    expect(findings.length + moreFindings).toBe(open);
    // From one box all of its own are there.
    const last = await choices(names.at(-1), big);
    expect([last.moreFindings, last.findings.some((f) => f.rule === "descriptions")]).toEqual([0, true]);
  });

  it.each([
    ["a person", "ana"],
    ["a component", "a1"],
  ])("not for %s, and no review of one is started", async (_what, id) => {
    const says = "A design review is about the whole model, a software system or a container.";
    await refused(c.get(`/api/reviews/choices?scope=${id}`), 422, says);
    const { files } = await watched(dir, () => refused(c.post("/api/reviews", { scope: at(id), list: true }), 422, says));
    expect(files).toEqual([]);
  });

  it.each([
    ["a line", "a--b"],
    ["something that is not there", "nobody"],
    ["a name of every object", "constructor"],
    ["nothing", ""],
  ])("not for %s", async (_what, id) => {
    const says = `There is no element "${id}" in this version of the model.`;
    await refused(c.get(`/api/reviews/choices?scope=${id}`), 422, says);
    const { files } = await watched(dir, () => refused(c.post("/api/reviews", { scope: at(id), list: true }), 422, says));
    expect(files).toEqual([]);
  });
});

// ------------------------------------------------------------------ starting one

describe("starting a review", () => {
  it("makes one row for each pick, in the order list, notes, findings, rules, and answers with the review", async () => {
    await addNote({ title: "Entity Trap", kind: "anti-pattern" });
    const loop = await loopId();
    const { answer, files } = await watched(dir, () => start(c, { scope: at("shop"), rules: ["descriptions", CYCLE], findings: [loop], notes: ["entity-trap"], list: true }));
    expect(froms(answer)).toEqual([...REVIEW_LIST.map((p) => `list:${p.key}`), "note:entity-trap", `finding:${loop}`, "rule:descriptions", `rule:${CYCLE}`]);
    expect(answer.review).toMatchObject({
      scope: at("shop"),
      name: "SHOP",
      where: "here",
      total: 16,
      answered: 0,
      skipped: 0,
      verdicts: { present: 0, possible: 0, "not-found": 0, "cannot-tell": 0 },
    });
    expect(answer.review).not.toHaveProperty("draft");
    for (const { item, followUps, thread } of answer.rows) {
      expect(item).toMatchObject({ status: "open", section: "Design reviews", review: { id: answer.review.id, scope: at("shop") } });
      expect([item.verdict, followUps, thread]).toEqual([undefined, [], undefined]);
    }
    // One new file for each row, and nothing else.
    expect(files).toHaveLength(16);
    expect(files.every((f) => f.startsWith("+ ") && ID.test(f.slice(2)))).toBe(true);
    // Read again, also by a server started later, it is the same.
    expect(await review(c, answer.review.id)).toEqual(answer);
    expect(await review(client(dir), answer.review.id)).toEqual(answer);
  });

  it("takes each text from dp: a finding's title, a rule's meaning, and a note's title as a problem to look for", async () => {
    const kinds = { "anti-pattern": "Entity Trap", pattern: "Circuit Breaker", principle: "One job each", checklist: "Before a release", note: "House words" } as const;
    for (const [kind, title] of Object.entries(kinds)) await addNote({ title, kind: kind as keyof typeof kinds });
    const [loop] = await findingsOf(c, CYCLE);
    const slugs = ["entity-trap", "circuit-breaker", "one-job-each", "before-a-release", "house-words"];
    const made = await start(c, { notes: slugs, findings: [loop!.id], rules: [CYCLE] });
    expect(made.rows.map((r) => r.item.text)).toEqual([
      "Entity Trap",
      "Missing where it would help: Circuit Breaker",
      "Not followed: One job each",
      "Before a release",
      "House words",
      loop!.title,
      RULES[CYCLE].means,
    ]);
  });

  it("says beside each row where it comes from and what to look for, with the note to read", async () => {
    await addNote({ title: "Entity Trap", kind: "anti-pattern", signs: "- One service per table" });
    const loop = await loopId();
    const made = await start(c, { list: true, notes: ["entity-trap"], findings: [loop], rules: [CYCLE] });
    const about = (id: string) => {
      const { source, look, note } = rowFrom(made, id);
      return { source, look, note };
    };
    expect(about("entity-trap")).toEqual({ source: "Entity Trap", look: "- One service per table", note: { slug: "entity-trap", scope: "project" } });
    for (const id of [loop, CYCLE]) expect(about(id)).toMatchObject({ source: RULES[CYCLE].title, look: RULES[CYCLE].explain });
    expect(about("loop")).toMatchObject({ source: "Structure", look: RULES[CYCLE].explain });
    expect(about("no-owner").source).toBe("Structure");
    expect(about("no-owner").look).toMatch(/Open the container and read \*\*Owner\*\*/);
    // A note that was deleted leaves its row, which says nothing of it any more.
    await ok(c.delete("/api/reference/entity-trap"));
    const left = rowFrom(await review(c, made.review.id), "entity-trap");
    expect([left.item.text, left.source, left.look, left.note]).toEqual(["Entity Trap", null, "", undefined]);
  });

  it("a row of a finding is about what the finding is about, and keeps the elements it names; the others are about nothing", async () => {
    const loop = await loopId();
    const made = await start(c, { list: true, findings: [loop], rules: [CYCLE] });
    const { item } = rowFrom(made, loop);
    expect(item.target).toEqual(at("a"));
    expect([...(item.review?.elements ?? [])].sort()).toEqual(["a", "b", "c"]);
    for (const { item: other } of made.rows) if (other.id !== item.id) expect([other.target, other.review?.elements]).toEqual([undefined, undefined]);
  });

  it("the same pick twice is one row", async () => {
    await addNote({ title: "Entity Trap" });
    const loop = await loopId();
    const made = await start(c, { notes: ["entity-trap", "entity-trap"], findings: [loop, loop], rules: [CYCLE, "descriptions", CYCLE] });
    expect(froms(made)).toEqual(["note:entity-trap", `finding:${loop}`, `rule:${CYCLE}`, "rule:descriptions"]);
  });

  it("a second one of the same scope and the same list gets rows of its own", async () => {
    const [first, second] = [await start(c, { list: true }), await start(c, { list: true })];
    expect(second.review.id).not.toBe(first.review.id);
    expect([first.review.total, second.review.total, (await review(c, first.review.id)).review.total]).toEqual([12, 12, 12]);
  });

  it("a rule the project switched off can be picked: its row says so", async () => {
    await ok(c.patch("/api/rules-settings", { overrides: { [CYCLE]: { off: true } } }));
    const made = await start(c, { rules: [CYCLE] });
    expect(rowFrom(made, CYCLE).dp).toMatchObject({ state: "switched-off", findings: [], rules: [{ id: CYCLE, state: "switched-off" }] });
  });

  it("a finding with a very long title fits a row, and no character is cut in two", async () => {
    // Names of characters that take two places each, so that a cut can fall inside one.
    for (const pad of ["", "x"]) {
      const name = `${pad}${"\u{1F600}".repeat(300)}`;
      const long = client(projectOf({ containers: [{ ...boxes("long")[0]!, name }] }));
      const [f] = (await findingsOf(long, "descriptions")).filter((x) => x.target.type === "element" && x.target.id === "long");
      expect(f!.title.length).toBeGreaterThan(500);
      const { item } = rowFrom(await start(long, { findings: [f!.id] }), f!.id);
      expect(item.text.length).toBeLessThanOrEqual(500);
      expect(item.text.endsWith("…")).toBe(true);
      expect(isWhole(item.text)).toBe(true);
    }
  });
});

// ------------------------------------------------------------------ what is refused

describe("a review that cannot be started", () => {
  const SCOPE = 'The scope must be {"type": "project"} or {"type": "element", "id": "..."}.';
  it.each<[string, object, number, string | RegExp]>([
    ["nothing picked", { scope: PROJECT }, 422, "Choose at least one thing to look for."],
    ["empty lists", { scope: PROJECT, list: false, notes: [], findings: [], rules: [] }, 422, "Choose at least one thing to look for."],
    ["a text of its own", { scope: PROJECT, list: true, text: "Look here" }, 422, '"text" is not a field of this request.'],
    ["a draft in the body", { scope: PROJECT, list: true, draft: "one" }, 422, '"draft" is not a field of this request.'],
    ["an author in the body", { scope: PROJECT, list: true, author: "Ann" }, 422, '"author" is not a field of this request.'],
    ["no scope", { list: true }, 422, SCOPE],
    ["a scope that is a text", { scope: "shop", list: true }, 422, SCOPE],
    ["a line as the scope", { scope: { type: "relationship", id: "a--b" }, list: true }, 422, SCOPE],
    ["a diagram as the scope", { scope: { type: "diagram", id: "landscape" }, list: true }, 422, SCOPE],
    ["a scope with a field too many", { scope: { type: "project", id: "shop" }, list: true }, 422, SCOPE],
    ["an element with a field too many", { scope: { type: "element", id: "shop", name: "SHOP" }, list: true }, 422, SCOPE],
    ["a scope without an ID", { scope: { type: "element" }, list: true }, 422, SCOPE],
    ["a scope whose ID is a number", { scope: { type: "element", id: 4 }, list: true }, 422, SCOPE],
    ["a list that is a word", { scope: PROJECT, list: "yes" }, 422, '"list" must be true or false.'],
    ["rules that are one word", { scope: PROJECT, rules: CYCLE }, 422, /"rules"/],
    ["rules that are numbers", { scope: PROJECT, rules: [4] }, 422, /"rules"/],
    ["an unknown rule", { scope: PROJECT, rules: [CYCLE, "structure/nothing"] }, 422, '"structure/nothing" is not a rule a design review can ask about.'],
    ["a name of every object as a rule", { scope: PROJECT, rules: ["constructor"] }, 422, '"constructor" is not a rule a design review can ask about.'],
    ["a check only the checklist has", { scope: PROJECT, rules: ["unmapped"] }, 422, '"unmapped" is not a rule a design review can ask about.'],
    ["an unknown note", { scope: PROJECT, list: true, notes: ["nothing"] }, 409, 'The reference note "nothing" is not in the library any more. Load the choices again.'],
    ["a finding that was never there", { scope: PROJECT, findings: [`${CYCLE}:0000000000-0000000000`] }, 409, /^One of the findings is gone: /],
    ["a finding of a rule nobody knows", { scope: PROJECT, findings: ["nothing"] }, 409, /^One of the findings is gone: /],
  ])("%s: refused, and nothing is written", async (_what, body, status, says) => {
    const { files } = await watched(dir, () => refused(c.post("/api/reviews", body), status, says));
    expect(files).toEqual([]);
    expect((await ok(c.get("/api/checklist"))).reviews).toEqual([]);
  });

  /** A finding ID that was open when the choices were loaded, and what happened to it since. */
  const stale = async (picks: Picks, status: number, says: RegExp) => {
    const { files } = await watched(dir, () => refused(c.post("/api/reviews", { scope: PROJECT, list: true, ...picks }), status, says));
    expect(files).toEqual([]);
  };

  it("a finding that was mended, acknowledged or switched off since, or that is not about the scope", async () => {
    const loop = await loopId();
    await stale({ scope: at("d"), findings: [loop] }, 422, /^This finding is not about the part you want to review: .*\.$/);
    await acknowledge(loop);
    await stale({ findings: [loop] }, 409, /^This finding is acknowledged: .*\. Load the choices again\.$/);
    const descriptions = (await findingsOf(c, "descriptions"))[0]!.id;
    await ok(c.patch("/api/rules-settings", { overrides: { descriptions: { off: true } } }));
    await stale({ findings: [descriptions] }, 409, /^One of the findings is gone: /);
    const noOwner = (await findingsOf(c)).find((f) => f.target.type === "element" && f.target.id === "d");
    expect(noOwner).toBeDefined();
    await ok(c.post("/api/elements/delete", { ids: ["d"] }));
    await stale({ findings: [noOwner!.id] }, 409, /^One of the findings is gone: /);
  });

  it("a finding dp could not look at again is not called gone", async () => {
    // The line names no technology, so nobody can tell whether it is encrypted.
    const parts: Parts = { containers: [...boxes("api"), store("db", "database", [{ name: "cards", kind: "table", sensitive: true }])], lines: [line("api", "db", { cards: "R" })] };
    dir = projectOf(parts, { presets: { "security-basics": true } });
    c = client(dir);
    await stale({ findings: ["security/unencrypted-sensitive:0000000000-0000000000"] }, 409, /^dp could not look at one of the findings again, so the review was not started\. .*names no technology/);
  });

  it("at most 200 rows: as many are taken, and one more is refused whole", async () => {
    const names = Array.from({ length: 230 }, (_, i) => `n${i}`);
    dir = projectOf({ containers: boxes(...names) });
    c = client(dir);
    const { findings } = await choices();
    const ids = findings.map((f) => f.id);
    const over = { list: true, findings: ids.slice(0, REVIEW_ROWS_MAX - 11) };
    const says = `A design review can have at most ${REVIEW_ROWS_MAX} rows, and this one would have ${REVIEW_ROWS_MAX + 1}. Choose fewer, or review one part at a time.`;
    const { files } = await watched(dir, () => refused(c.post("/api/reviews", { scope: PROJECT, ...over }), 422, says));
    expect(files).toEqual([]);
    // Each finding counts once, also when it is sent twice.
    const most = await start(c, { list: true, findings: [...ids.slice(0, REVIEW_ROWS_MAX - 12), ids[0]!] });
    expect(most.review.total).toBe(REVIEW_ROWS_MAX);
  });
});

// ------------------------------------------------------------------ one press, one file

describe("each press writes one thing", () => {
  it("a verdict, a note, a skip and taking one back write the row's own file", async () => {
    const { rows } = await start(c, { list: true });
    const { item } = rows[3]!;
    const file = `~ architecture/checklist/${item.id}.json`;
    for (const change of [{ verdict: "present" }, { answer: "Seen in **A**" }, { verdict: null }, { status: "skipped" }, { status: "open" }, { verdict: "possible", answer: "" }]) {
      const { answer, files } = await watched(dir, () => patch(c, item, change));
      expect([change, files]).toEqual([change, [file]]);
      expect(answer.id).toBe(item.id);
    }
    expect((await review(c, item.review!.id)).review).toMatchObject({ answered: 1, skipped: 0, verdicts: { present: 0, possible: 1 } });
  });

  it("a follow-up is one new file, and its row is not touched", async () => {
    const { review: of, rows } = await start(c, { list: true });
    const { item } = rows[0]!;
    await patch(c, item, { verdict: "present" });
    const { answer, files } = await watched<ChecklistItem>(dir, () => ok(c.post(`/api/checklist/${item.id}/follow-up`, { text: "Split A in two" })));
    expect(files).toEqual([`+ architecture/checklist/${answer.id}.json`]);
    expect(answer).toMatchObject({ text: "Split A in two", status: "open", section: "Follow-ups from design reviews", followUpOf: item.id });
    const { rows: after } = await review(c, of.id);
    expect(after[0]?.followUps.map((f) => f.id)).toEqual([answer.id]);
    expect(after.slice(1).every((r) => r.followUps.length === 0)).toBe(true);
  });

  it("a comment is one thread and its ID on the row, and nothing else of the row", async () => {
    const { rows } = await start(c, { list: true });
    const { item } = rows[0]!;
    await patch(c, item, { verdict: "present", answer: "A does three jobs" });
    const before = readItem(dir, item.id);
    const { answer, files } = await watched(dir, () => ok(c.post(`/api/checklist/${item.id}/comment`, { text: "What do we do about A?", kind: "question" })));
    expect(files).toEqual([`+ architecture/comments/${answer.thread.id}.json`, `~ architecture/checklist/${item.id}.json`]);
    expect(readItem(dir, item.id)).toEqual({ ...before, comment: answer.thread.id });
  });

  it("acknowledging the finding of a row writes the model only, and the row stays as it is", async () => {
    const loop = await loopId();
    const made = await start(c, { findings: [loop] });
    const { files } = await watched(dir, () => acknowledge(loop));
    expect(files.filter((f) => f.startsWith("~ architecture/checklist"))).toEqual([]);
    expect(files).toEqual(["~ architecture/workspace.json"]);
    expect(rowFrom(await review(c, made.review.id), loop).item).toEqual(made.rows[0]!.item);
  });

  it("deleting a review takes its rows' files, and no comment and no follow-up made from them", async () => {
    const other = await start(c, { rules: [CYCLE] });
    const { review: of, rows } = await start(c, { list: true });
    const { item } = rows[0]!;
    await patch(c, item, { verdict: "present" });
    const task = await ok(c.post(`/api/checklist/${item.id}/follow-up`, { text: "Split A" }));
    const { thread } = await ok(c.post(`/api/checklist/${item.id}/comment`, { text: "Why?", kind: "question" }));
    const { files } = await watched(dir, () => ok(c.delete(`/api/reviews/${of.id}`)));
    expect(files).toEqual(rows.map((r) => `- architecture/checklist/${r.item.id}.json`).sort());
    const list = await ok(c.get("/api/checklist"));
    expect([list.items.map((i: ChecklistItem) => i.id), list.reviews.map((r: { id: string }) => r.id)]).toEqual([expect.arrayContaining([task.id]), [other.review.id]]);
    expect((await ok(c.get("/api/comments"))).threads.map((t: { id: string }) => t.id)).toEqual([thread.id]);
    const gone = "That design review no longer exists. It may have been deleted by someone else.";
    for (const again of [c.delete(`/api/reviews/${of.id}`), c.get(`/api/reviews/${of.id}`)]) await refused(again, 404, gone);
  });
});

describe("a refused change", () => {
  it("of a row, a follow-up or a comment writes nothing", async () => {
    const { rows } = await start(c, { list: true });
    const [open, denied, answered] = rows.map((r) => r.item) as [ChecklistItem, ChecklistItem, ChecklistItem];
    await patch(c, denied, { verdict: "not-found" });
    await patch(c, answered, { verdict: "cannot-tell" });
    const task = await ok(c.post("/api/checklist", { text: "Buy milk", kind: "task", section: "" }));
    const act = (id: string, what: string, body: object = { text: "Do it", ...(what === "comment" ? { kind: "comment" } : {}) }) => c.post(`/api/checklist/${id}/${what}`, body);
    const { files } = await watched(dir, async () => {
      for (const [what, words] of [
        ["follow-up", "followed up"],
        ["comment", "turned into a comment"],
      ] as const) {
        await refused(act(open.id, what), 422, `Give the row a verdict first: only an answered row can be ${words}.`);
        await refused(act(denied.id, what), 422, `A row with the verdict "Not found" cannot be ${words}: there is nothing to act on.`);
        await refused(act(task.id, what), 422, "Only a row of a design review can be followed up or turned into a comment.");
        await refused(act("k-0000000000", what), 404, /no longer exists/);
        await refused(
          act(answered.id, what, { text: "Do it", kind: "comment", verdict: "present" }),
          422,
          what === "comment" ? '"verdict" is not a field of this request.' : /is not a field of this request\.$/,
        );
        await refused(act(answered.id, what, { text: "  ", ...(what === "comment" ? { kind: "comment" } : {}) }), 422, /./);
        await refused(act(answered.id, what, what === "comment" ? { kind: "comment" } : {}), 422, /./);
      }
      await refused(act(answered.id, "comment", { text: "Why?", kind: "shout" }), 422, /./);
      await refused(c.patch(`/api/checklist/${open.id}`, { text: "Mine now" }), 422, /./);
      await refused(c.patch(`/api/checklist/${open.id}`, { verdict: "maybe" }), 422, /./);
      await refused(c.patch(`/api/checklist/${open.id}`, { verdict: "present", status: "skipped" }), 422, /./);
      await refused(c.patch(`/api/checklist/${task.id}`, { verdict: "present" }), 422, /./);
      await refused(c.delete(`/api/checklist/${open.id}`), 422, /./);
    });
    expect(files).toEqual([]);
  });

  it("a row that cannot be told, or is possible, can be followed up and turned into a comment", async () => {
    const { rows } = await start(c, { list: true });
    for (const [i, verdict] of (["possible", "cannot-tell"] as const).entries()) {
      const { item } = rows[i]!;
      await patch(c, item, { verdict });
      expect((await ok(c.post(`/api/checklist/${item.id}/follow-up`, { text: `Ask about ${i}` }))).followUpOf).toBe(item.id);
      expect((await ok(c.post(`/api/checklist/${item.id}/comment`, { text: `Who knows ${i}?`, kind: "question" }))).item.comment).toMatch(/^c-/);
    }
  });
});

// ------------------------------------------------------------------ reads

describe("reading", () => {
  it("a review, the choices and the checklist writes nothing, also with the single file of an earlier dp", async () => {
    const made = await start(c, { list: true });
    const [first] = made.rows;
    // As the file was before it was split: one list of all items.
    const all = made.rows.map((r) => readItem(dir, r.item.id));
    fs.rmSync(path.join(dir, "architecture", "checklist"), { recursive: true });
    fs.writeFileSync(path.join(dir, "architecture", "checklist.json"), `${JSON.stringify({ items: all }, null, 2)}\n`);
    c = client(dir);
    const before = filesIn(dir);
    expect((await review(c, made.review.id)).review.total).toBe(12);
    await choices();
    await choices("shop");
    expect((await ok(c.get("/api/checklist"))).reviews).toHaveLength(1);
    await refused(c.get("/api/reviews/r-0000000000"), 404, /^That design review no longer exists\./);
    expect(written(before, filesIn(dir))).toEqual([]);
    // The first answer splits it, and the review stays whole.
    await patch(c, first!, { verdict: "present" });
    expect(fs.existsSync(itemFile(dir, first!.item.id))).toBe(true);
    expect((await review(c, made.review.id)).review).toMatchObject({ total: 12, answered: 1 });
  });

  it("the rows of a review do not count on the checklist, its follow-ups do, and its line says how far it is", async () => {
    const task = await ok(c.post("/api/checklist", { text: "Buy milk", kind: "task", section: "" }));
    const before = await ok(c.get("/api/checklist"));
    const made = await start(c, { scope: at("shop"), list: true });
    await patch(c, made.rows[0]!, { verdict: "present" });
    await patch(c, made.rows[1]!, { verdict: "not-found" });
    await patch(c, made.rows[2]!, { status: "skipped" });
    const after = await ok(c.get("/api/checklist"));
    expect(after.summary).toEqual(before.summary);
    expect(after.reviews).toEqual([
      expect.objectContaining({ id: made.review.id, name: "SHOP", total: 12, answered: 2, skipped: 1, verdicts: { present: 1, possible: 0, "not-found": 1, "cannot-tell": 0 } }),
    ]);
    // A follow-up is an ordinary task, and it counts.
    await ok(c.post(`/api/checklist/${made.rows[0]!.item.id}/follow-up`, { text: "Split A" }));
    const now = await ok(c.get("/api/checklist"));
    expect(now.summary.open).toBe(before.summary.open + 1);
    expect(now.items.filter((i: ChecklistItem) => !i.review).map((i: ChecklistItem) => i.text)).toEqual(expect.arrayContaining([task.text, "Split A"]));
  });
});

/** BMO's reviews, the answers: cites that hold and forged ones, entries written in other ways, wrong shapes, held-back reasons, the decision that is no proof of itself, stars off the scale, and text of BMO that is shown as text. */

import { describe, expect, it } from "vitest";
import { ratingsAnswer, reviewAnswer } from "../../src/assistant/fakeBackend.js";
import { NO_ANSWER, NO_CITATION, NO_STARS, ONLY_DECISIONS } from "../../src/assistant/reviewRows.js";
import { BmoInvalid } from "../../src/assistant/runTask.js";
import { API, CONTAINERS, addNote, because, cite, demo, env, run } from "./bmoReviewFixture.js";
import { client, ok } from "./helpers.js";

const problems = { task: "antipattern-review", element: API, entries: ["list:loop", "note:entity-trap", "list:no-owner"] };
const checks = { task: "check-decisions", diagram: CONTAINERS, decisions: ["0002", "0005"] };

const rowsOf = async (answer: string, body: Record<string, unknown> = problems, dir = demo()) => (await run(env(dir), body, answer)).result;
const one = (entry: unknown, verdict: unknown = "not-found", more: object = {}) => JSON.stringify({ results: [{ entry, verdict, statements: [], ...more }], unknowns: [] });
const invalid = async (answer: string, body: Record<string, unknown> = problems) => {
  const e = await run(env(), body, answer).then(
    () => null,
    (x: unknown) => x,
  );
  expect(e, answer).toBeInstanceOf(BmoInvalid);
  return (e as BmoInvalid).errors.map((x) => `${x.pointer} ${x.message}`).join("\n");
};

describe("cites", () => {
  it("a valid one holds, a forged one does not, and every row points at statements that are there", async () => {
    const r = await rowsOf(
      reviewAnswer([
        { entry: "list:loop", verdict: "present", statements: [because("It calls itself.", API)], remedy: { text: "Cut it." } },
        { entry: "note-1", verdict: "present", statements: [because("The billing one does it.", "billing-nowhere")] },
        { entry: "list:no-owner", verdict: "possible", statements: [{ text: "Somebody said so.", cites: [] }] },
      ]),
    );
    const rows = r.review!.rows;
    expect(rows.map((x) => [x.ok, x.problem])).toEqual([
      [true, undefined],
      [false, NO_CITATION],
      [false, NO_CITATION],
    ]);
    const known = new Set([...r.answer.shown, ...r.answer.heldBack].map((s) => s.index));
    for (const row of rows) for (const i of [...row.statements, ...(row.remedy === undefined ? [] : [row.remedy])]) expect(known.has(i)).toBe(true);
    expect(r.answer.heldBack.map((s) => s.index)).toContain(rows[1]!.statements[0]);
    expect(r.text).not.toContain("billing one");
  });

  it("an object that is in the model but not in the prompt is no cite", async () => {
    const r = await rowsOf(reviewAnswer([{ entry: "list:loop", verdict: "present", statements: [because("Elsewhere.", "pipeline-worker")] }]));
    expect(r.review!.rows[0]).toMatchObject({ ok: false, problem: NO_CITATION });
  });

  it("a remedy that is held back is not shown, and does not count as a reason", async () => {
    const r = await rowsOf(reviewAnswer([{ entry: "list:loop", verdict: "present", statements: [], remedy: because("Remove the billing-nowhere service.", "billing-nowhere") }]));
    const row = r.review!.rows[0]!;
    expect(row).toMatchObject({ ok: false, problem: NO_CITATION });
    expect(r.answer.heldBack.map((s) => s.index)).toContain(row.remedy);
    expect(r.text).not.toContain("Remove the billing");
  });

  it('"superseded" whose reason is held back gives no status; with a reason that holds it does', async () => {
    const suggestion = (cites: ReturnType<typeof cite>[]) => reviewAnswer([{ entry: "0002", verdict: "holds", suggestion: { status: "superseded", text: "Decision 0007 replaced it.", cites } }]);
    const held = await rowsOf(suggestion([cite("9999", "decision")]), checks);
    expect(held.review!.rows[0]!.status).toBeUndefined();
    const stands = await rowsOf(suggestion([cite("0007", "decision")]), checks);
    expect(stands.review!.rows[0]).toMatchObject({ status: "superseded" });
  });

  it("the decision is no proof of itself, however it is written; beside an object it counts", async () => {
    for (const ref of ["0002", "Decision 0002", "adr-2"]) {
      const r = await rowsOf(reviewAnswer([{ entry: "0002", verdict: "possibly-violated", statements: [{ text: "Against it.", cites: [cite(ref, "decision")] }] }]), checks);
      expect(r.review!.rows[0]).toMatchObject({ ok: false, problem: ONLY_DECISIONS });
    }
  });

  it("another decision alone is nothing of the design either", async () => {
    const r = await rowsOf(reviewAnswer([{ entry: "0002", verdict: "possibly-violated", statements: [{ text: "Another decision says otherwise.", cites: [cite("0007", "decision")] }] }]), checks);
    expect(r.review!.rows[0]).toMatchObject({ ok: false });
  });

  it("for what a draft changes, the decision alone counts: what was removed has no cite", async () => {
    const dir = demo();
    const c = client(dir);
    const { id } = await ok(c.post("/api/drafts", { title: "Without the cache" }));
    await ok(c.at(`draft:${id}`).delete("/api/elements/session-cache"));
    const at = env(dir, id);
    const r = await run(
      at,
      { task: "check-decisions", changes: true, decisions: ["0007"] },
      reviewAnswer([{ entry: "0007", verdict: "possibly-violated", statements: [{ text: "The cache is removed.", cites: [cite("0007", "decision")] }] }]),
    );
    expect(r.result.review!.rows[0]).toMatchObject({ ok: true });
  });
});

describe("the entry as BMO writes it", () => {
  it.each(["list:loop", "### list:loop", "`list:loop`", "loop", "Parts depend on each other in a loop.", "list:loop: Parts depend on each other", "LIST:LOOP"])("%s is the loop", async (entry) => {
    const r = await rowsOf(one(entry));
    expect(r.review!.rows.map((x) => x.verdict)).toEqual(["not-found", null, null]);
  });

  it.each(["note-1", "note:entity-trap", "entity-trap", "Entity Trap", "### note-1"])("%s is the note", async (entry) => {
    const r = await rowsOf(one(entry));
    expect(r.review!.rows.map((x) => x.verdict)).toEqual([null, "not-found", null]);
  });

  it.each([2, "2", "0002", "Decision 0002: Publish payment events", "Decision 0002", "### Decision 0002", "Publish payment events on Kafka instead of calling services directly"])(
    "%s is decision 0002",
    async (entry) => {
      const r = await rowsOf(one(entry, "holds"), checks);
      expect(r.review!.rows.map((x) => x.verdict)).toEqual(["holds", null]);
    },
  );

  it("a title that two notes have means neither", async () => {
    const dir = demo();
    const c = client(dir);
    await addNote(c, "twin-a", { title: "Same name" });
    await addNote(c, "twin-b", { title: "Same name" });
    const body = { ...problems, entries: ["note:twin-a", "note:twin-b"] };
    const r = await rowsOf(one("Same name"), body, dir);
    expect(r.review!.rows.map((x) => x.verdict)).toEqual([null, null]);
    expect(r.review!.ignored).toEqual(['"Same name" was not asked about.']);
    expect((await rowsOf(one("note-2"), body, dir)).review!.rows.map((x) => x.verdict)).toEqual([null, "not-found"]);
  });

  it("a title that two notes have is not taken for the problem that its first word names", async () => {
    const dir = demo();
    const c = client(dir);
    await addNote(c, "twin-a", { title: "Loop handling" });
    await addNote(c, "twin-b", { title: "Loop handling" });
    const r = await rowsOf(one("Loop handling", "not-found"), { ...problems, entries: ["list:loop", "note:twin-a", "note:twin-b"] }, dir);
    expect(r.review!.rows.map((x) => x.verdict)).toEqual([null, null, null]);
  });

  it("unknown, doubled and missing results: said, and nothing is guessed", async () => {
    const r = await rowsOf(
      JSON.stringify({
        results: [
          { entry: "list:loop", verdict: "not-found" },
          { entry: "list:loop", verdict: "present" },
          { entry: "list:nothing", verdict: "present" },
        ],
      }),
    );
    expect(r.review!.rows.map((x) => [x.verdict, x.problem])).toEqual([
      ["not-found", undefined],
      [null, NO_ANSWER],
      [null, NO_ANSWER],
    ]);
    expect(r.review!.ignored).toEqual(['A second answer about "Parts depend on each other in a loop.": Present.', '"list:nothing" was not asked about.']);
    expect(r.answer.unknowns).toEqual([]);
  });

  it("what was not asked is cut to one line, without control or direction characters", async () => {
    const bad = `a\u001b[31m\u202e\u2066\u0007b\r\nc\u2028d ${"z".repeat(400)}`;
    const [said] = (await rowsOf(one(bad))).review!.ignored;
    // eslint-disable-next-line no-control-regex
    expect(said).not.toMatch(/[\u0000-\u001f\u007f-\u009f\u200e\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069]/);
    expect(said!.length).toBeLessThan(140);
    expect(said).toContain("…");
  });
});

describe("shapes", () => {
  it.each(["Can't tell", "cannot tell", "CANNOT-TELL", "cant tell"])("%s is cannot-tell", async (v) => {
    expect((await rowsOf(one("list:loop", v))).review!.rows[0]).toMatchObject({ verdict: "cannot-tell", ok: true });
  });
  it.each([
    ["possibly violated", "possibly-violated"],
    ["Holds", "holds"],
  ])("%s is %s", async (written, verdict) => {
    expect((await rowsOf(one("0002", written), checks)).review!.rows[0]!.verdict).toBe(verdict);
  });

  it.each([
    ["a word of the other task", one("list:loop", "holds"), "/results/0/verdict"],
    ["a sentence", one("list:loop", "present in two places"), "/results/0/verdict"],
    ["a number as verdict", one("list:loop", 1), "/results/0/verdict"],
    ["no entry", JSON.stringify({ results: [{ verdict: "present" }] }), "/results/0/entry"],
    ["a list as entry", one(["list:loop"]), "/results/0/entry"],
    ["statements as text", one("list:loop", "present", { statements: "It is." }), "/results/0/statements"],
    ["a remedy as text", one("list:loop", "present", { remedy: "Fix it." }), "/results/0/remedy"],
    ["a suggestion for a problem", one("list:loop", "present", { suggestion: { status: "superseded", text: "x", cites: [] } }), "/results/0/suggestion"],
    ["an unknown field", one("list:loop", "present", { confidence: 1 }), "/results/0/confidence"],
    ["an unknown field beside the results", JSON.stringify({ results: [], unknowns: ["x"], note: 1 }), "/note"],
    ["no list of results", JSON.stringify({ unknowns: ["x"] }), "/results"],
    ["a list instead of an object", "[]", "Must be one JSON object"],
    ["61 results", JSON.stringify({ results: Array.from({ length: 61 }, () => ({ entry: "list:loop", verdict: "present" })) }), "At most 60"],
  ])("%s is refused", async (_name, answer, at) => {
    expect(await invalid(answer)).toContain(at);
  });

  it("a status that dp does not know is refused", async () => {
    expect(await invalid(one("0002", "holds", { suggestion: { status: "accepted", text: "x", cites: [] } }), checks)).toContain("/suggestion/status");
  });

  it("empty reasons, remedies and suggestions are none", async () => {
    const r = await rowsOf(one("list:loop", "not-found", { statements: [null, { text: "  ", cites: [] }], remedy: { text: "", cites: [] } }));
    expect(r.review!.rows[0]).toMatchObject({ statements: [], ok: true });
    expect(r.review!.rows[0]!.remedy).toBeUndefined();
    expect((await rowsOf(one("0002", "holds", { suggestion: null }), checks)).review!.rows[0]!.status).toBeUndefined();
  });

  it('an empty answer is refused; only unknowns, or only "can\'t tell" without a reason, is an answer', async () => {
    expect(await invalid(JSON.stringify({ results: [], unknowns: [] }))).toContain("empty");
    expect(await invalid(JSON.stringify({ results: [], unknowns: ["   "] }))).toContain("empty");
    expect(await invalid("")).toContain("empty");
    const asked = await rowsOf(JSON.stringify({ results: [], unknowns: ["Who runs it?"] }));
    expect(asked.review!.rows.map((x) => x.problem)).toEqual([NO_ANSWER, NO_ANSWER, NO_ANSWER]);
    const unsure = await rowsOf(reviewAnswer(problems.entries.map((entry) => ({ entry, verdict: "cannot-tell" as const }))));
    expect(unsure.review!.rows.map((x) => [x.verdict, x.ok])).toEqual([
      ["cannot-tell", true],
      ["cannot-tell", true],
      ["cannot-tell", true],
    ]);
    expect(unsure.answer.shown).toEqual([]);
  });
});

describe("stars", () => {
  const stars = { task: "propose-ratings", element: API };
  const rate = (name: string, current: number | null, needed: number | null) => ({ name, current, needed, statements: [because("It is so.", API)] });

  it.each([0, 0.75, 4.1, 5.25, 6, -1])("%s stars are not on the scale", async (n) => {
    const r = await rowsOf(ratingsAnswer([rate("Scalability", n, 3)]), stars);
    expect(r.ratings!.rows[0]).toMatchObject({ ok: false });
    expect(r.ratings!.rows[0]!.problem).toContain(`${n} is not on the scale`);
  });

  it.each([1, 1.25, 5])("%s stars are", async (n) => {
    expect((await rowsOf(ratingsAnswer([rate("Scalability", n, null)]), stars)).ratings!.rows[0]).toMatchObject({ ok: true });
  });

  it.each(['"3"', '"NaN"', "true", "1e999", "[3]"])("%s is no number of stars", async (n) => {
    expect(await invalid(`{"ratings": [{"name": "Scalability", "current": ${n}, "needed": null, "statements": []}]}`, stars)).toContain("/ratings/0/current");
  });

  it("a name that is not listed, one given twice, and no stars at all", async () => {
    const r = await rowsOf(ratingsAnswer([rate("Scalability", 3, 4), rate("scalability", 2, 2), rate("Scaling", 3, 3), rate("Security", null, null)]), stars);
    expect(r.ratings!.rows.map((x) => [x.name, x.current, x.ok, x.problem])).toEqual([
      ["Scalability", 3, true, undefined],
      ["Security", null, false, NO_STARS],
    ]);
    expect(r.ratings!.ignored).toEqual(['A second answer about "Scalability".', '"Scaling" is not in the project\'s list of characteristics.']);
  });

  it("a characteristic renamed after the preview makes another prompt, and the old name is not taken", async () => {
    const dir = demo();
    await ok(client(dir).put("/api/characteristics", [{ name: "Elasticity", previousName: "Scalability" }]));
    const r = await rowsOf(ratingsAnswer([rate("Scalability", 3, 4), rate("Elasticity", 3, 4)]), stars, dir);
    expect(r.ratings!.rows.map((x) => x.name)).toEqual(["Elasticity"]);
  });

  it("stars without a reason that holds cannot be used", async () => {
    const r = await rowsOf(ratingsAnswer([{ name: "Scalability", current: 3, needed: 4 }]), stars);
    expect(r.ratings!.rows[0]).toMatchObject({ ok: false, problem: NO_CITATION });
  });
});

/** Design reviews and the versions of the model (Wave 31): a review belongs to main or to one draft, is answered there only, and can be read and deleted from anywhere; a draft that was applied or discarded leaves a record, which never becomes a review of a new draft; a git version is not reviewed. */

import { beforeEach, describe, expect, it } from "vitest";
import type { ChecklistItem, DesignReviewResponse, DesignReviewWhere } from "../../src/shared/types.js";
import { gitCommit } from "./exportFixture.js";
import { client, ok, type Client } from "./helpers.js";
import { at, filesIn, findingsOf, LOOP, patch, projectOf, refused, review, rowFrom, start, watched } from "./reviewFixture.js";

const CYCLE = "structure/cycle";
const MAIN = "This design review is about the main model. Open the main model to change it.";
const DRAFT = 'This design review is about the draft "Split A". Open that draft to change it.';
const RECORD = 'This design review was about the draft "Split A", which was applied or discarded. It is a record now, and cannot be changed.';

let dir: string;
let c: Client;
beforeEach(() => {
  dir = projectOf(LOOP);
  c = client(dir);
});

const newDraft = async (title = "Split A"): Promise<{ id: string; d: Client }> => {
  const { id } = (await ok(c.post("/api/drafts", { title }))) as { id: string };
  return { id, d: c.at(`draft:${id}`) };
};
const discard = (id: string) => ok(c.delete(`/api/drafts/${id}`));

/** Everything that changes a review, seen from `by`: refused with these words, and nothing is written. */
async function unchangeable(by: Client, made: DesignReviewResponse, says: string): Promise<void> {
  const [answered, open] = made.rows.map((r) => r.item) as [ChecklistItem, ChecklistItem];
  const { files } = await watched(dir, async () => {
    for (const change of [{ verdict: "present" }, { answer: "A note" }, { status: "skipped" }, { verdict: null }]) {
      for (const item of [answered, open]) await refused(by.patch(`/api/checklist/${item.id}`, change), 409, says);
    }
    await refused(by.post(`/api/checklist/${answered.id}/follow-up`, { text: "Do it" }), 409, says);
    await refused(by.post(`/api/checklist/${answered.id}/comment`, { text: "Why?", kind: "question" }), 409, says);
  });
  expect(files).toEqual([]);
}

/** What `by` reads: the answers of the people, and one sentence instead of what dp says. */
async function readElsewhere(by: Client, made: DesignReviewResponse, where: DesignReviewWhere, reason: string): Promise<void> {
  const { answer, files } = await watched(dir, () => review(by, made.review.id));
  expect(files).toEqual([]);
  expect(answer.review).toMatchObject({ where, total: made.review.total, answered: 1 });
  for (const row of answer.rows) expect(row.dp).toEqual({ state: "not-checked", findings: [], more: 0, reasons: [reason], rules: [] });
  expect(answer.rows[0]?.item).toMatchObject({ verdict: "present", answer: "Seen" });
  expect((await ok(by.get("/api/checklist"))).reviews).toEqual([expect.objectContaining({ id: made.review.id, where })]);
}

/** A review of the version `by` shows, with its first row answered. */
async function answeredIn(by: Client, picks: Parameters<typeof start>[1] = { rules: [CYCLE, "descriptions"] }): Promise<DesignReviewResponse> {
  const made = await start(by, picks);
  await patch(by, made.rows[0]!, { verdict: "present", answer: "Seen" });
  return review(by, made.review.id);
}

describe("a review of the main model", () => {
  it("is read from a draft, and answered in the main model only", async () => {
    const made = await answeredIn(c);
    expect(made.review).toMatchObject({ where: "here", answered: 1 });
    expect(made.review).not.toHaveProperty("draft");
    const { d } = await newDraft();
    await readElsewhere(d, made, "main", "This review is about the main model: open the main model to see what dp says.");
    await unchangeable(d, made, MAIN);
    await patch(c, made.rows[1]!, { verdict: "not-found" });
  });

  it("keeps its name in a draft that does not have its scope, and says it is missing only when main does not", async () => {
    const made = await answeredIn(c, { scope: at("a"), rules: [CYCLE] });
    const { d } = await newDraft();
    await ok(d.post("/api/elements/delete", { ids: ["a"] }));
    expect((await review(d, made.review.id)).review).toMatchObject({ name: "A", where: "main" });
    expect((await review(d, made.review.id)).review.missing).toBeUndefined();
    await ok(c.post("/api/elements/delete", { ids: ["a"] }));
    expect((await review(d, made.review.id)).review).toMatchObject({ name: "a", missing: true });
  });
});

describe("a review of a draft", () => {
  it("looks at the draft, says so, and is answered there only", async () => {
    const { id, d } = await newDraft();
    // The loop is mended in the draft.
    await ok(d.delete("/api/relationships/c--a"));
    const made = await answeredIn(d);
    expect(made.review).toMatchObject({ draft: { id, title: "Split A" }, where: "here" });
    for (const { item } of made.rows) expect(item.review?.draft).toEqual({ id, title: "Split A" });
    expect(rowFrom(made, CYCLE).dp.state).toBe("clear");
    expect(rowFrom(await start(c, { rules: [CYCLE] }), CYCLE).dp.state).toBe("found");
    await ok(c.delete(`/api/reviews/${(await ok(c.get("/api/checklist"))).reviews.find((r: { draft?: unknown }) => !r.draft).id}`));

    const reason = 'This review is about the draft "Split A": open it to see what dp says.';
    await readElsewhere(c, made, "draft", reason);
    await unchangeable(c, made, DRAFT);
    const other = await newDraft("Another");
    await readElsewhere(other.d, made, "draft", reason);
    await unchangeable(other.d, made, DRAFT);
    await patch(d, made.rows[1]!, { verdict: "possible" });
  });

  it("names the draft as it is called now, and as it was called once the draft is gone", async () => {
    const { id, d } = await newDraft();
    const made = await answeredIn(d);
    await ok(c.patch(`/api/drafts/${id}`, { title: "Split B" }));
    for (const by of [c, d]) expect((await ok(by.get("/api/checklist"))).reviews[0].draft).toEqual({ id, title: "Split B" });
    await readElsewhere(c, made, "draft", 'This review is about the draft "Split B": open it to see what dp says.');
    await unchangeable(c, made, 'This design review is about the draft "Split B". Open that draft to change it.');
    await discard(id);
    expect((await ok(c.get("/api/checklist"))).reviews[0]).toMatchObject({ draft: { id, title: "Split A" }, where: "gone" });
  });

  it("its rows are written beside main, and the draft's folder is not touched", async () => {
    const { d } = await newDraft();
    const { files } = await watched(dir, () => start(d, { list: true }));
    expect(files).toHaveLength(12);
    expect(files.every((f) => f.startsWith("+ architecture/checklist/k-"))).toBe(true);
  });

  it("is about things only the draft has: named there, also from main, and a comment on one is made in the draft", async () => {
    const { d } = await newDraft();
    const { id: made } = (await ok(d.post("/api/elements", { kind: "container", name: "Ledger", parentId: "shop" }))) as { id: string };
    await refused(c.get(`/api/reviews/choices?scope=${made}`), 422, /^There is no element /);
    const r = await answeredIn(d, { scope: at(made), rules: [CYCLE] });
    expect(r.review.name).toBe("Ledger");
    expect((await review(c, r.review.id)).review).toMatchObject({ name: "Ledger", where: "draft" });
    const { thread } = await ok(d.post(`/api/checklist/${r.rows[0]!.item.id}/comment`, { text: "Who owns it?", kind: "question" }));
    expect(thread.target).toEqual(at(made));
  });

  it.each(["discarded", "applied"])("once the draft was %s it is a record: read and deleted, never changed", async (how) => {
    const { id, d } = await newDraft();
    await ok(d.delete("/api/relationships/c--a"));
    const made = await answeredIn(d);
    if (how === "applied") await ok(c.post(`/api/drafts/${id}/apply`, {}));
    else await discard(id);
    const reason = 'This review is about the draft "Split A", which was applied or discarded, so dp has nothing to check.';
    await readElsewhere(c, made, "gone", reason);
    await unchangeable(c, made, RECORD);
    const { d: other } = await newDraft("Another");
    await readElsewhere(other, made, "gone", reason);
    await unchangeable(other, made, RECORD);
    const { files } = await watched(dir, () => ok(c.delete(`/api/reviews/${made.review.id}`)));
    expect(files).toEqual(made.rows.map((r) => `- architecture/checklist/${r.item.id}.json`).sort());
  });

  it("never becomes one of a new draft with the same title, however often that is made and discarded", async () => {
    const first = await newDraft();
    const made = await answeredIn(first.d);
    await discard(first.id);
    const second = await newDraft();
    expect(second.id).not.toBe(first.id);
    expect((await review(second.d, made.review.id)).review.where).toBe("gone");
    const again = await answeredIn(second.d);
    expect(again.review.where).toBe("here");
    await discard(second.id);
    const third = await newDraft();
    expect(new Set([first.id, second.id, third.id]).size).toBe(3);
    expect((await ok(third.d.get("/api/checklist"))).reviews.map((r: { where: string }) => r.where)).toEqual(["gone", "gone"]);
    // Without its reviews an ID is free again.
    await discard(third.id);
    for (const r of [made, again]) await ok(c.delete(`/api/reviews/${r.review.id}`));
    expect((await newDraft()).id).toBe(first.id);
  });

  it("a follow-up and a comment made from it stay, and can be changed anywhere, when the draft is gone", async () => {
    const { id, d } = await newDraft();
    const made = await answeredIn(d);
    const row = made.rows[0]!.item;
    const task = (await ok(d.post(`/api/checklist/${row.id}/follow-up`, { text: "Split it" }))) as ChecklistItem;
    const { thread } = await ok(d.post(`/api/checklist/${row.id}/comment`, { text: "Why?", kind: "question" }));
    await discard(id);
    expect(await patch(c, task, { status: "done" })).toMatchObject({ status: "done", followUpOf: row.id });
    await ok(c.post(`/api/comments/${thread.id}/replies`, { text: "Because." }));
    expect((await review(c, made.review.id)).rows[0]).toMatchObject({ followUps: [{ id: task.id, status: "done" }], thread: { id: thread.id, status: "open" } });
  });
});

describe("a deletion of a review", () => {
  it("works from any version it can be read in", async () => {
    const { d } = await newDraft();
    const [ofMain, ofDraft] = [await start(c, { rules: [CYCLE] }), await start(d, { rules: [CYCLE] })];
    await ok(d.delete(`/api/reviews/${ofMain.review.id}`));
    await ok(c.delete(`/api/reviews/${ofDraft.review.id}`));
    expect((await ok(c.get("/api/checklist"))).reviews).toEqual([]);
  });
});

describe("a git version", () => {
  it("is not reviewed, and shows the reviews of main without what dp says", async () => {
    gitCommit(dir, "The shop", "2026-12-01T10:00:00Z");
    const made = await answeredIn(c);
    const old = c.at("ref:HEAD");
    const { files } = await watched(dir, () => refused(old.post("/api/reviews", { scope: { type: "project" }, list: true }), 409, "A git version cannot be reviewed. Open the main model or a draft."));
    expect(files).toEqual([]);
    await readElsewhere(old, made, "main", "This review is about the main model: open the main model to see what dp says.");
    await unchangeable(old, made, MAIN);
  });
});

describe("an ordinary item", () => {
  it("is changed from every version, as before", async () => {
    const item = (await ok(c.post("/api/checklist", { text: "Buy milk" }))) as ChecklistItem;
    const { d } = await newDraft();
    expect(await patch(d, item, { status: "done" })).toMatchObject({ status: "done" });
    expect(await patch(c, item, { status: "open" })).toMatchObject({ status: "open" });
  });
});

describe("the findings a row was made from", () => {
  it("are those of the version it is about: one of main is not picked for a draft that mended it", async () => {
    await ok(c.patch("/api/rules-settings", { presets: { structure: true } }));
    const [loop] = await findingsOf(c, CYCLE);
    const { d } = await newDraft();
    await ok(d.delete("/api/relationships/c--a"));
    const before = filesIn(dir);
    await refused(d.post("/api/reviews", { scope: { type: "project" }, findings: [loop!.id] }), 409, /^One of the findings is gone: /);
    expect(filesIn(dir)).toEqual(before);
    expect(rowFrom(await start(c, { findings: [loop!.id] }), loop!.id).dp.state).toBe("found");
  });
});

/** Design reviews on the checklist (Wave 31, REC-05): the rows as stored, verdicts, notes and skips, what "Clear done" and a delete leave, item files byte for byte, fields of a newer dp, a write that fails, and the separate limits. */

import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { checklistPath, FOLLOW_UP_SECTION, MAX_ITEMS, MAX_REVIEW_ROWS, REVIEW_SECTION, TEXT_MAX, typedAnswers } from "../../src/core/checklist.js";
import { listRows, REVIEW_LIST } from "../../src/core/designReview.js";
import { ModelError } from "../../src/core/modelEdits.js";
import { NotFound } from "../../src/core/project.js";
import { stableJson } from "../../src/core/util.js";
import type { ChecklistItem, DesignReviewVerdict, ObjectTarget } from "../../src/shared/types.js";
import type { Obj } from "./detectorFixture.js";
import { client, ok, tmpDir } from "./helpers.js";
import { at, filesIn, itemFile, LOOP, patch, PROJECT, projectOf, putItem, readItem, review, ruleRows, start, storeOf, written } from "./reviewFixture.js";

afterEach(() => void vi.restoreAllMocks());

const NOW = Date.parse("2026-12-24T10:00:00.000Z");
const AT = new Date(NOW).toISOString();
const bytes = (dir: string, id: string): string => fs.readFileSync(itemFile(dir, id), "utf-8");
/** The fields of a verdict or a tick that an item has. */
const answeredFields = (i: ChecklistItem): string[] => ["verdict", "verdictBy", "verdictAt", "doneBy", "doneAt"].filter((k) => k in i);

// ------------------------------------------------------------------ dp's own list

describe("the Design review list", () => {
  /** The table a person approved: topic, wording and rule, in its order. */
  const APPROVED: [topic: string, text: string, rule?: string][] = [
    ["Structure", "A container has no clear job: it does several unrelated things.", "structure/god-component"],
    ["Structure", "A container has no owner."],
    ["Structure", "Parts depend on each other in a loop.", "structure/cycle"],
    ["Coupling", "Two containers talk so much that one cannot change without the other.", "runtime/chatty-pair"],
    ["Data", "Several containers write to one data store, and no reason is written down.", "data/shared-database"],
    ["Data", "It is not clear which copy of a piece of data is the right one."],
    ["Failure", "A call to an external system does not say what happens when that system is slow or down."],
    ["Failure", "Much stops working when one part is down.", "structure/bottleneck"],
    ["Security", "People or systems outside can reach something they should not.", "security/external-facing"],
    ["Security", "Sensitive data is sent or kept without encryption.", "security/unencrypted-sensitive"],
    ["Decisions", "An important choice has no decision record.", "structure/no-decision"],
    ["Decisions", "A decision does not say which options were rejected, and why."],
  ];

  it("has the twelve approved rows, with their topics, wording and rules, in that order", () => {
    expect(REVIEW_LIST.map((p) => (p.rule === undefined ? [p.topic, p.text] : [p.topic, p.text, p.rule]))).toEqual(APPROVED);
  });

  it("names each row by a key of its own, and says where to look for each one dP has no check for", () => {
    expect(new Set(REVIEW_LIST.map((p) => p.key)).size).toBe(12);
    for (const p of REVIEW_LIST) if (p.rule === undefined) expect(p.look, p.key).toBeTruthy();
    expect(listRows()).toEqual(REVIEW_LIST.map(({ key, text }) => ({ text, from: { type: "list", id: key } })));
  });

  it("keeps the keys that are in people's files", () => {
    // Never change this line: a row of a review names its problem by the key.
    const KEYS = "no-clear-job no-owner loop chatty-pair shared-store unclear-copy no-failure-behaviour single-point outside-reach unencrypted no-decision no-rejected-options";
    expect(REVIEW_LIST.map((p) => p.key)).toEqual(KEYS.split(" "));
  });
});

// ------------------------------------------------------------------ starting one

describe("starting a review", () => {
  it("adds one open row per pick, in their order, also read again and also when two reviews start at the same moment", () => {
    const dir = tmpDir();
    const store = storeOf(dir, { now: () => NOW });
    const names = Array.from({ length: 30 }, (_, n) => `rule-${n}`);
    const first = store.addReview(ruleRows(...names), { scope: PROJECT, author: "Ann" });
    const second = store.addReview(ruleRows("x", "y"), { scope: at("a"), author: "Ben" });
    expect(first.map((i) => i.review?.from.id)).toEqual(names);
    const again = storeOf(dir).list();
    expect(again.map((i) => i.review?.from.id)).toEqual([...names, "x", "y"]);
    expect(new Set([...first, ...second].map((i) => i.review?.id)).size).toBe(2);
    for (const i of first) {
      expect(i).toMatchObject({ kind: "task", section: "Design reviews", status: "open", source: "starter", author: "Ann", at: AT, review: { id: first[0]?.review?.id, scope: PROJECT } });
      expect(answeredFields(i)).toEqual([]);
      expect(i).not.toHaveProperty("rule");
    }
    expect(first[0]?.review?.id).toMatch(/^r-[0-9a-f]{10}$/);
    expect(first[0]?.review).not.toHaveProperty("draft");
  });

  it("gives a second review of another scope its own rows, those of the list too", () => {
    const store = storeOf(tmpDir());
    store.addReview(listRows(), { scope: PROJECT, author: "Ann" });
    const again = store.addReview(listRows(), { scope: at("a"), author: "Ann" });
    expect(again).toHaveLength(12);
    expect(store.list()).toHaveLength(24);
    expect(again.every((i) => i.review?.scope.type === "element")).toBe(true);
    // The list is no starter list: those are added once only, by a key on each item.
    expect(store.list().some((i) => i.starter !== undefined)).toBe(false);
  });

  it("writes one file per row, with the review's fields in a fixed order and no field that says nothing", () => {
    const dir = tmpDir();
    const store = storeOf(dir, { now: () => NOW });
    const plain = store.addReview(ruleRows("structure/cycle"), { scope: PROJECT, author: "Ann" })[0]!;
    const found = { text: "It loops", from: { type: "finding", id: "f" }, target: { type: "relationship", id: "a--b" }, elements: ["a", "b"] } as const;
    const full = store.addReview([found], { scope: at("a"), draft: { id: "plan", title: "The plan" }, author: "Ann" })[0]!;
    const head = { kind: "task", section: "Design reviews" };
    const tail = { author: "Ann", at: AT };
    expect(bytes(dir, plain.id)).toBe(
      stableJson({
        id: plain.id,
        ...head,
        text: "Problem structure/cycle",
        status: "open",
        source: "starter",
        review: { id: plain.review?.id, scope: { type: "project" }, from: { type: "rule", id: "structure/cycle" } },
        ...tail,
      }),
    );
    expect(bytes(dir, full.id)).toBe(
      stableJson({
        id: full.id,
        ...head,
        text: "It loops",
        status: "open",
        source: "starter",
        target: { type: "relationship", id: "a--b" },
        review: { id: full.review?.id, scope: { type: "element", id: "a" }, draft: { id: "plan", title: "The plan" }, from: { type: "finding", id: "f" }, elements: ["a", "b"] },
        ...tail,
      }),
    );
  });

  it("keeps the type and the ID of the scope, and no other field it is given", () => {
    const dir = tmpDir();
    const more = { name: "Shop", note: "SECRET" };
    for (const [given, kept] of [
      [{ type: "project", id: "shop", ...more }, PROJECT],
      [{ ...at("shop"), ...more }, at("shop")],
    ] as [ObjectTarget, ObjectTarget][]) {
      const [row] = storeOf(dir).addReview(ruleRows("one"), { scope: given, author: "Ann" });
      expect(row?.review?.scope).toEqual(kept);
      expect((readItem(dir, row!.id).review as Obj).scope).toEqual(kept);
    }
  });

  it("refuses a review with no row", () => {
    const dir = tmpDir();
    expect(() => storeOf(dir).addReview([], { scope: PROJECT, author: "Ann" })).toThrow(/at least one row/);
    expect(filesIn(dir)).toEqual({});
  });
});

// ------------------------------------------------------------------ answering

describe("answering a row", () => {
  const one = () => {
    const dir = tmpDir();
    const store = storeOf(dir, { now: () => NOW });
    const row = store.addReview(ruleRows("a"), { scope: PROJECT, author: "Ann" })[0]!;
    return { dir, store, row };
  };

  it("a verdict ticks it, another one replaces it, and taking it back opens it", () => {
    const { dir, store, row } = one();
    for (const verdict of ["present", "possible", "not-found", "cannot-tell"] satisfies DesignReviewVerdict[]) {
      expect(store.update(row.id, { verdict }, "Ben")).toMatchObject({ status: "done", verdict, verdictBy: "Ben", verdictAt: AT });
      expect(storeOf(dir).get(row.id)).toMatchObject({ status: "done", verdict });
    }
    const open = store.update(row.id, { verdict: null }, "Ben");
    expect([open.status, answeredFields(open)]).toEqual(["open", []]);
    expect(readItem(dir, row.id)).not.toHaveProperty("verdict");
  });

  it("the same verdict again keeps who gave it and when, and a note with it is still taken", () => {
    let now = NOW;
    const store = storeOf(tmpDir(), { now: () => now });
    const row = store.addReview(ruleRows("a"), { scope: PROJECT, author: "Ann" })[0]!;
    store.update(row.id, { verdict: "present" }, "Ann");
    now += 60_000;
    const again = store.update(row.id, { verdict: "present", answer: "Seen in the queue" }, "Ben");
    expect(again).toMatchObject({ verdictBy: "Ann", verdictAt: AT, answer: "Seen in the queue", answeredBy: "Ben", answeredAt: new Date(now).toISOString() });
  });

  it("a skip takes the verdict away, a verdict takes the skip away, and a note stays through both", () => {
    const { store, row } = one();
    store.update(row.id, { verdict: "possible", answer: "Maybe the queue" }, "Ben");
    const skipped = store.update(row.id, { status: "skipped" }, "Ben");
    expect([skipped.status, answeredFields(skipped), skipped.answer]).toEqual(["skipped", [], "Maybe the queue"]);
    // There is no verdict to take back: it stays skipped.
    expect(store.update(row.id, { verdict: null }, "Ben").status).toBe("skipped");
    expect(store.update(row.id, { verdict: "present" }, "Ben")).toMatchObject({ status: "done", verdict: "present", answer: "Maybe the queue" });
    const open = store.update(row.id, { status: "open" }, "Ben");
    expect([open.status, answeredFields(open), open.answer]).toEqual(["open", [], "Maybe the queue"]);
  });

  it("a note alone answers nothing, and an empty one takes it away", () => {
    const { store, row } = one();
    const noted = store.update(row.id, { answer: "  Ask Ana \n" }, "Ben");
    expect(noted).toMatchObject({ status: "open", answer: "Ask Ana", answeredBy: "Ben" });
    expect(noted).not.toHaveProperty("verdict");
    const empty = store.update(row.id, { answer: " " }, "Ben");
    for (const k of ["answer", "answeredBy", "answeredAt"]) expect(empty).not.toHaveProperty(k);
  });

  it("refuses a change of what it says or is about, a word that is no verdict, a tick by hand and a verdict with a status, and writes nothing then", () => {
    const { dir, store, row } = one();
    const before = filesIn(dir);
    const wrong: [object, RegExp][] = [
      [{ text: "Another text" }, /are fixed/],
      [{ kind: "question" }, /are fixed/],
      [{ section: "Mine" }, /are fixed/],
      [{ target: at("a") }, /are fixed/],
      [{ target: null }, /are fixed/],
      [{ verdict: "present", text: "Another text" }, /are fixed/],
      [{ verdict: "yes" }, /must be one of: present, possible, not-found, cannot-tell/],
      [{ verdict: 1 }, /must be one of/],
      [{ verdict: "" }, /must be one of/],
      [{ verdict: "present", status: "done" }, /send no status/],
      [{ verdict: "present", status: "skipped" }, /send no status/],
      [{ status: "done" }, /with a verdict/],
      [{ status: "wrong" }, /Only an assumption/],
      [{ status: "maybe" }, /status/i],
      [{ answer: "A note", status: "done" }, /with a verdict/],
    ];
    for (const [change, says] of wrong) expect(() => store.update(row.id, change, "Ben"), JSON.stringify(change)).toThrow(says);
    expect(filesIn(dir)).toEqual(before);
    expect(store.get(row.id)).toEqual(row);
  });

  it("an ordinary item has no verdict", () => {
    const store = storeOf(tmpDir());
    const item = store.add({ text: "Ask Ana", author: "Ann" });
    for (const verdict of ["present", null]) expect(() => store.update(item.id, { verdict }, "Ann")).toThrow(/Only a row of a design review has a verdict/);
  });
});

// ------------------------------------------------------------------ what goes and what stays

describe("clearing and deleting", () => {
  it("clearing the done or the skipped items leaves every row alone, and the reviews with them", async () => {
    const dir = projectOf(LOOP);
    const c = client(dir);
    const { review: r, rows } = await start(c, { rules: ["structure/cycle", "structure/bottleneck"] });
    await patch(c, rows[0]!, { verdict: "present" });
    await patch(c, rows[1]!, { status: "skipped" });
    const task = await ok(c.post("/api/checklist", { text: "Mine" }));
    await ok(c.patch(`/api/checklist/${task.id}`, { status: "done" }));
    for (const status of ["done", "skipped"]) {
      const after = await ok(c.post("/api/checklist/clear", { status }));
      expect(after.items.map((i: ChecklistItem) => i.id)).toEqual(rows.map((x) => x.item.id));
      expect(after.reviews).toMatchObject([{ id: r.id, total: 2, answered: 1, skipped: 1 }]);
    }
  });

  it("Clear done leaves an item whose review dP cannot read; by itself it can be deleted, as an ordinary item", async () => {
    const dir = projectOf(LOOP);
    const c = client(dir);
    const base = { id: "k-0000000001", kind: "task", section: "Design reviews", text: "Of a newer dP", status: "done", source: "starter", author: "A", at: AT };
    putItem(dir, { ...base, review: { id: "r-new-kind", scope: { type: "team", id: "x" } } });
    putItem(dir, { ...base, id: "k-0000000002", text: "Plain" });
    const after = await ok(c.post("/api/checklist/clear", { status: "done" }));
    expect(after.items.map((i: ChecklistItem) => i.text)).toEqual(["Of a newer dP"]);
    await ok(c.delete("/api/checklist/k-0000000001"));
    expect((await ok(c.get("/api/checklist"))).items).toEqual([]);
  });

  it("a row is not deleted by itself; its review goes whole, and leaves other reviews, follow-ups and items", () => {
    const store = storeOf(tmpDir());
    const mine = store.add({ text: "Mine", author: "Ann" });
    const [a, b] = store.addReview(ruleRows("a", "b"), { scope: PROJECT, author: "Ann" });
    const other = store.addReview(ruleRows("a"), { scope: at("a"), author: "Ann" });
    expect(() => store.remove(a!.id)).toThrow(/deleted with its review/);
    expect(store.get(a!.id)).toBeDefined();
    store.update(a!.id, { verdict: "present" }, "Ann");
    const task = store.followUp(a!.id, "Split it", "Ann");
    expect(store.removeReview(a!.review!.id)).toBe(2);
    expect(new Set(store.list().map((i) => i.id))).toEqual(new Set([mine.id, other[0]!.id, task.id]));
    expect(store.get(b!.id)).toBeUndefined();
    // Without its row the follow-up stays the open task it was.
    expect(store.get(task.id)).toMatchObject({ status: "open", text: "Split it", followUpOf: a!.id });
    expect(() => store.removeReview(a!.review!.id)).toThrow(NotFound);
    expect(() => store.removeReview("nothing")).toThrow(NotFound);
  });
});

// ------------------------------------------------------------------ follow-ups

describe("a follow-up", () => {
  const answered = (rows = ruleRows("a"), scope = PROJECT) => {
    const store = storeOf(tmpDir());
    const row = store.addReview(rows, { scope, author: "Ann" })[0]!;
    store.update(row.id, { verdict: "present" }, "Ann");
    return { store, row };
  };

  it("is an ordinary open task: it can be changed, answered, ticked and deleted", () => {
    const { store, row } = answered();
    const task = store.followUp(row.id, "  Split the API  ", "Ben");
    expect(task).toMatchObject({ kind: "task", section: "Follow-ups from design reviews", text: "Split the API", status: "open", author: "Ben", followUpOf: row.id });
    expect(FOLLOW_UP_SECTION).toBe("Follow-ups from design reviews");
    for (const k of ["review", "verdict", "target"]) expect(task).not.toHaveProperty(k);
    const changed = store.update(task.id, { text: "Split it in two", section: "Next week", target: at("a"), answer: "Ana does it", status: "done" }, "Ben");
    expect(changed).toMatchObject({ text: "Split it in two", section: "Next week", status: "done", doneBy: "Ben", followUpOf: row.id });
    store.remove(task.id);
    expect(store.get(task.id)).toBeUndefined();
    expect(store.get(row.id)).toMatchObject({ verdict: "present" });
  });

  it("is about what its row is about, else about the scope of the review, else about nothing", () => {
    const own = answered([{ text: "T", from: { type: "finding", id: "f" }, target: { type: "relationship", id: "a--b" } }], at("a"));
    expect(own.store.followUp(own.row.id, "Do it", "Ann").target).toEqual({ type: "relationship", id: "a--b" });
    const scoped = answered(ruleRows("a"), at("a"));
    expect(scoped.store.followUp(scoped.row.id, "Do it", "Ann").target).toEqual(at("a"));
    const whole = answered();
    expect(whole.store.followUp(whole.row.id, "Do it", "Ann")).not.toHaveProperty("target");
  });

  it("is refused while one is open for the row, and not once that is ticked or deleted; another row has its own", () => {
    const store = storeOf(tmpDir());
    const [a, b] = store.addReview(ruleRows("a", "b"), { scope: PROJECT, author: "Ann" });
    const first = store.followUp(a!.id, "Do it", "Ann");
    expect(() => store.followUp(a!.id, "Do it again", "Ann")).toThrow('This row has a follow-up that is still open: "Do it"');
    store.followUp(b!.id, "Do the other", "Ann");
    store.update(first.id, { status: "done" }, "Ann");
    const second = store.followUp(a!.id, "Do it again", "Ann");
    store.remove(second.id);
    expect(store.followUp(a!.id, "And again", "Ann").followUpOf).toBe(a!.id);
  });

  it("needs a text of an item's length, and a row", () => {
    const { store, row } = answered();
    for (const text of ["", "  ", "x".repeat(TEXT_MAX + 1), 5, undefined]) expect(() => store.followUp(row.id, text, "Ann"), String(text)).toThrow(ModelError);
    const plain = store.add({ text: "Mine", author: "Ann" });
    expect(() => store.followUp(plain.id, "Do it", "Ann")).toThrow(/Only a row of a design review/);
    expect(() => store.followUp("k-ffffffffff", "Do it", "Ann")).toThrow(NotFound);
    expect(store.list()).toHaveLength(2);
  });
});

// ------------------------------------------------------------------ the files

describe("item files", () => {
  /** Files as 0.10.0 wrote them, key by key. */
  const OLD: Obj[] = [
    { id: "k-0000000001", kind: "task", section: "My items", text: "Ask Ana", status: "open", source: "person", author: "Ann", at: AT },
    {
      id: "k-0000000002",
      kind: "question",
      section: "Questions from BMO",
      text: "Who owns it?",
      status: "done",
      source: "bmo",
      draft: "import-1",
      target: { type: "element", id: "a" },
      answer: "Team A\nand B",
      answeredBy: "Ben",
      answeredAt: AT,
      author: "BMO",
      at: AT,
      doneBy: "Ben",
      doneAt: AT,
    },
    { id: "k-0000000003", kind: "task", section: "Basics", text: "Name the people", status: "skipped", source: "starter", rule: "people", starter: "people", author: "Ann", at: AT },
    { id: "k-0000000004", kind: "assumption", section: "My items", text: "It is public", status: "wrong", source: "person", target: { type: "diagram", id: "landscape" }, author: "Ann", at: AT },
  ];

  /** Save an item with no change of what it says. */
  const saveAgain = (dir: string, id: string): void => {
    const store = storeOf(dir);
    const item = store.get(id)!;
    store.update(id, item.review ? { answer: item.answer ?? "" } : { section: item.section }, "Zoe");
  };

  it("those of an older dP load and are saved byte for byte, the ones dP ships too", () => {
    const root = path.join(__dirname, "..", "..");
    const shipped = [path.join(root, "demo"), path.join(root, "tests", "fixtures", "compat")].flatMap((folder) =>
      fs
        .readdirSync(folder, { recursive: true, withFileTypes: true })
        .filter((e) => e.isFile() && /^k-[0-9a-f]{10}\.json$/.test(e.name))
        .map((e) => fs.readFileSync(path.join(e.parentPath, e.name), "utf-8")),
    );
    expect(shipped.length).toBeGreaterThan(0);
    for (const text of [...OLD.map(stableJson), ...shipped]) {
      const dir = tmpDir();
      const item = JSON.parse(text) as Obj & { id: string };
      putItem(dir, item);
      fs.writeFileSync(itemFile(dir, item.id), text);
      saveAgain(dir, item.id);
      expect(bytes(dir, item.id)).toBe(text);
      // The demo has a design review too, so only what the file does not have must not appear.
      for (const k of ["review", "verdict", "comment", "followUpOf"].filter((k) => !(k in item))) expect(storeOf(dir).get(item.id)).not.toHaveProperty(k);
    }
  });

  it("a row, answered and turned into a comment, and a follow-up are saved byte for byte", () => {
    const dir = tmpDir();
    const store = storeOf(dir, { now: () => NOW });
    const [row] = store.addReview([{ text: "T", from: { type: "finding", id: "f" }, target: at("a") as { type: "element"; id: string }, elements: ["a"] }], {
      scope: at("a"),
      draft: { id: "p", title: "P" },
      author: "Ann",
    });
    store.update(row!.id, { verdict: "present", answer: "Yes" }, "Ben");
    store.linkComment(row!.id, "c-0123456789");
    const task = store.followUp(row!.id, "Do it", "Ben");
    const keys = "id kind section text status source target review verdict verdictBy verdictAt comment answer answeredBy answeredAt author at";
    expect(Object.keys(readItem(dir, row!.id)).join(" ")).toBe(keys);
    expect(Object.keys(readItem(dir, task.id)).join(" ")).toBe("id kind section text status source target followUpOf author at");
    for (const { id } of [row!, task]) {
      const before = bytes(dir, id);
      saveAgain(dir, id);
      expect(bytes(dir, id)).toBe(before);
    }
  });

  const NEWER: Obj & { id: string } = {
    id: "k-00000000aa",
    kind: "task",
    section: "Design reviews",
    text: "A row of a newer dP",
    status: "done",
    source: "starter",
    review: {
      id: "r-0123456789",
      scope: { type: "element", id: "a", parts: ["a1"] },
      draft: { id: "split", title: "Split", base: "abc" },
      from: { type: "bmo-proposal", id: "p1", hash: "9f" },
      elements: ["a"],
      proposed: { verdict: "present", why: ["x"] },
      model: null,
    },
    verdict: "needs-a-second-look",
    verdictBy: "Ben",
    verdictAt: AT,
    author: "Ann",
    at: AT,
    confidence: 0.5,
    links: [{ b: 1, a: 2 }],
  };

  it("fields, sources and verdicts of a newer dP are kept through a save, and a word it does not know shows as it is", () => {
    const dir = tmpDir();
    putItem(dir, NEWER);
    const before = bytes(dir, NEWER.id);
    saveAgain(dir, NEWER.id);
    expect(bytes(dir, NEWER.id)).toBe(before);
    expect(storeOf(dir).get(NEWER.id)).toMatchObject({ status: "done", verdict: "needs-a-second-look", review: { from: { type: "bmo-proposal", id: "p1" } } });
    // Another change keeps them too, a new verdict in place of the old one.
    storeOf(dir).update(NEWER.id, { verdict: "possible", answer: "Hm" }, "Zoe");
    expect(readItem(dir, NEWER.id)).toMatchObject({
      verdict: "possible",
      confidence: 0.5,
      links: [{ b: 1, a: 2 }],
      review: { scope: { parts: ["a1"] }, draft: { base: "abc" }, from: { hash: "9f" }, proposed: { verdict: "present", why: ["x"] }, model: null },
    });

    const plain = { ...OLD[0], id: "k-0000000001", priority: "high", nested: { deep: [1] } };
    putItem(dir, plain);
    const old = bytes(dir, plain.id);
    saveAgain(dir, plain.id);
    expect(bytes(dir, plain.id)).toBe(old);
  });

  it("the API sends none of the fields dP does not know", async () => {
    const dir = projectOf(LOOP);
    putItem(dir, { ...NEWER, review: { ...(NEWER.review as Obj), draft: undefined } }); // of the main model, so it can be changed here
    putItem(dir, { ...OLD[0], priority: "high" });
    putItem(dir, { ...OLD[0], id: "k-0000000009", review: { id: "r-from-the-future", secretPlan: 1 } });
    const c = client(dir);
    const answers: unknown[] = [await ok(c.get("/api/checklist")), await review(c, "r-0123456789")];
    for (const [id, change] of [
      [NEWER.id, { answer: "Hm" }],
      ["k-0000000001", { status: "done" }],
      ["k-0000000009", { status: "done" }],
    ] as const)
      answers.push(await ok(c.patch(`/api/checklist/${id}`, change)));
    answers.push(await ok(c.post(`/api/checklist/${NEWER.id}/follow-up`, { text: "Do it" })));
    const text = JSON.stringify(answers);
    for (const word of ["confidence", "links", "proposed", "parts", "hash", "priority", "secretPlan", "reviewExtra", '"extra"']) expect(text, word).not.toContain(word);
  });

  it("an item whose review dP cannot read is an ordinary one: no review shows, no verdict counts, and the file keeps both", () => {
    const from = { type: "rule", id: "x" };
    const damaged: unknown[] = [
      "r-0123456789",
      null,
      [],
      { scope: PROJECT, from },
      { id: "r-xyz", scope: PROJECT, from },
      { id: "r-0123456789", from },
      { id: "r-0123456789", scope: { type: "team", id: "x" }, from },
      { id: "r-0123456789", scope: PROJECT },
      { id: "r-0123456789", scope: PROJECT, from: { type: "rule" } },
      // A draft dp cannot name: such a review must not pass for one of the main model.
      { id: "r-0123456789", scope: PROJECT, draft: {}, from },
      { id: "r-0123456789", scope: PROJECT, draft: "plan", from },
    ];
    for (const review of damaged) {
      const dir = tmpDir();
      putItem(dir, { ...NEWER, status: "open", review });
      const store = storeOf(dir);
      const item = store.get(NEWER.id)!;
      expect([item.review, item.verdict, item.status], JSON.stringify(review)).toEqual([undefined, undefined, "open"]);
      expect(() => store.row(item.id)).toThrow(/Only a row/);
      store.update(item.id, { status: "done", section: "Mine", answer: "Typed here" }, "Ann");
      expect(readItem(dir, item.id), JSON.stringify(review)).toMatchObject({ status: "done", section: "Mine", review, verdict: "needs-a-second-look", confidence: 0.5 });
    }
  });

  it("a row is done exactly while it has a verdict, whatever its file says, and never has a rule or a tick", () => {
    const read = (more: Obj): ChecklistItem => {
      const dir = tmpDir();
      const { verdict: _v, verdictBy: _b, verdictAt: _a, ...row } = NEWER;
      putItem(dir, { ...row, ...more, id: NEWER.id });
      return storeOf(dir).get(NEWER.id)!;
    };
    const ticked = read({ status: "done", doneBy: "Ann", doneAt: AT });
    expect([ticked.status, answeredFields(ticked)]).toEqual(["open", []]);
    expect(read({ status: "skipped" }).status).toBe("skipped");
    expect(read({ status: "skipped", verdict: "present" }).status).toBe("done");
    expect(read({ status: "wrong", kind: "assumption", section: "Else" })).toMatchObject({ status: "open", kind: "task", section: REVIEW_SECTION });
    expect(read({ rule: "people" })).not.toHaveProperty("rule");
    // A row is no follow-up, and a follow-up of something that is no item is none.
    expect(read({ followUpOf: "k-0000000001" })).not.toHaveProperty("followUpOf");
    expect(read({ review: undefined, followUpOf: "../x" })).not.toHaveProperty("followUpOf");
  });
});

// ------------------------------------------------------------------ a write that fails

describe("a write that fails", () => {
  /** From the `n`th item file on, none gets its name: the disk is full. */
  const failAt = (n: number): void => {
    const real = fs.renameSync.bind(fs);
    let done = 0;
    vi.spyOn(fs, "renameSync").mockImplementation((from, to) => {
      if (String(to).includes(`${path.sep}checklist${path.sep}`) && ++done >= n) {
        throw Object.assign(new Error(`ENOSPC: no space left on device, rename '${String(from)}' -> '${String(to)}'`), { code: "ENOSPC" });
      }
      real(from, to);
    });
  };

  it("in the middle of a new review leaves nothing of it, and the message names no folder of this computer", async () => {
    for (const n of [1, 5, 12]) {
      const dir = projectOf(LOOP);
      const c = client(dir);
      await ok(c.post("/api/checklist", { text: "Mine" }));
      const before = filesIn(dir);
      failAt(n);
      const r = await c.post("/api/reviews", { scope: PROJECT, list: true });
      vi.restoreAllMocks();
      expect([r.status, r.json().detail]).toEqual([422, "The checklist items could not be added to architecture/checklist/: a file could not be written (ENOSPC). Nothing was added."]);
      expect(r.text).not.toContain(path.basename(dir));
      expect(filesIn(dir), `at file ${n}`).toEqual(before);
      expect((await ok(c.get("/api/checklist"))).reviews).toEqual([]);
      // The next try works, with all of its rows.
      expect((await start(c, { list: true })).rows).toHaveLength(12);
    }
  });

  it.skipIf(process.getuid?.() === 0)("on a folder nobody may write to is refused, and leaves nothing", async () => {
    const dir = projectOf(LOOP);
    const c = client(dir);
    await ok(c.post("/api/checklist", { text: "Mine" }));
    const before = filesIn(dir);
    fs.chmodSync(checklistPath(dir), 0o500);
    try {
      const r = await c.post("/api/reviews", { scope: PROJECT, list: true });
      expect([r.status, r.json().detail]).toEqual([422, expect.stringContaining("(EACCES). Nothing was added.")]);
      expect(r.text).not.toContain(path.basename(dir));
      expect(filesIn(dir)).toEqual(before);
    } finally {
      fs.chmodSync(checklistPath(dir), 0o700);
    }
  });

  it("an earlier dP's checklist that cannot be read stops a review before anything is written", async () => {
    const dir = projectOf(LOOP);
    fs.writeFileSync(`${checklistPath(dir)}.json`, "not json");
    const before = filesIn(dir);
    const r = await client(dir).post("/api/reviews", { scope: PROJECT, list: true });
    expect([r.status, r.json().detail]).toEqual([422, expect.stringMatching(/could not be read \(it is not valid JSON\)/)]);
    expect(filesIn(dir)).toEqual(before);
  });
});

// ------------------------------------------------------------------ the limits

describe("the limits", () => {
  /** `n` items in the single file of an earlier dp, which is quicker to write than `n` files. */
  const many = (dir: string, n: number, more: Obj = {}): void => {
    fs.mkdirSync(path.dirname(checklistPath(dir)), { recursive: true });
    const items = Array.from({ length: n }, (_, i) => ({ id: `k-${i.toString(16).padStart(10, "0")}`, text: `Item ${i}`, at: AT, ...more }));
    fs.writeFileSync(`${checklistPath(dir)}.json`, JSON.stringify({ items }));
  };
  const ROW: Obj = { source: "starter", review: { id: "r-0000000001", scope: PROJECT, from: { type: "rule", id: "x" } } };

  it("rows up to their limit take no room of the items a person adds, of BMO's questions or of follow-ups, and stop another review", () => {
    const dir = tmpDir();
    many(dir, MAX_REVIEW_ROWS, ROW);
    const store = storeOf(dir);
    expect(() => store.addReview(ruleRows("a"), { scope: PROJECT, author: "Ann" })).toThrow(/at most 2000 rows: there are 2000, and this one has 1/);
    expect(store.add({ text: "Mine", author: "Ann" }).text).toBe("Mine");
    expect(store.addFromImport(null, ["Who owns it?"], ["It is public."])).toBe(2);
    expect(store.followUp("k-0000000000", "Do it", "Ann").text).toBe("Do it");
    expect(store.list()).toHaveLength(MAX_REVIEW_ROWS + 4);
  });

  it("the last rows that fit are taken, and with one more than fits none is", () => {
    const dir = tmpDir();
    many(dir, MAX_REVIEW_ROWS - 2, ROW);
    const store = storeOf(dir);
    const before = filesIn(dir);
    expect(() => store.addReview(ruleRows("a", "b", "c"), { scope: PROJECT, author: "Ann" })).toThrow(/there are 1998, and this one has 3/);
    expect(filesIn(dir)).toEqual(before);
    expect(store.addReview(ruleRows("a", "b"), { scope: PROJECT, author: "Ann" })).toHaveLength(2);
  });

  it("a full checklist takes no room of a review, and refuses another item and a follow-up", () => {
    const dir = tmpDir();
    many(dir, MAX_ITEMS);
    const store = storeOf(dir);
    const [row] = store.addReview(ruleRows("a"), { scope: PROJECT, author: "Ann" });
    expect(store.list()).toHaveLength(MAX_ITEMS + 1);
    expect(() => store.add({ text: "One more", author: "Ann" })).toThrow(/at most 2000 items/);
    expect(() => store.followUp(row!.id, "Do it", "Ann")).toThrow(/at most 2000 items/);
    expect(store.addFromImport(null, ["Who owns it?"], [])).toBe(0);
  });
});

// ------------------------------------------------------------------ the earlier single file

describe("the single file of an earlier dP", () => {
  it("is split by the first review, and its items stay as they were", () => {
    const dir = tmpDir();
    fs.mkdirSync(path.join(dir, "architecture"));
    fs.writeFileSync(`${checklistPath(dir)}.json`, JSON.stringify({ items: [{ id: "k-0000000001", kind: "question", text: "Who owns it?", source: "bmo", at: AT, answer: "Team A" }] }));
    const store = storeOf(dir);
    const before = filesIn(dir);
    const rows = store.addReview(ruleRows("a", "b"), { scope: PROJECT, author: "Ann" });
    const made = ["k-0000000001", ...rows.map((i) => i.id)].map((id) => `+ architecture/checklist/${id}.json`);
    expect(written(before, filesIn(dir))).toEqual(["+ architecture/checklist.json.migrated", ...made, "- architecture/checklist.json"].sort());
    expect(typedAnswers(dir)).toEqual(["Team A"]);
  });
});

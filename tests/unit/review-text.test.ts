/** The Review page's side of a design review (Wave 31, ui/src/common/reviewText.ts): its addresses, how far a review is, what dp says in one sentence, which version to open, the groups of rows, where a comment goes, and what a new review asks of the server. */

import { describe, expect, it } from "vitest";
import { TEXT_MAX } from "../../src/core/checklist.js";
import { RULE_CATEGORY_LABEL, RULE_IDS, ruleDef } from "../../src/shared/rules.js";
import {
  REVIEW_VERDICTS,
  type ChecklistItem,
  type DesignReviewCheck,
  type DesignReviewChoices,
  type DesignReviewRow,
  type ElementSummary,
  type Finding,
  type ObjectTarget,
} from "../../src/shared/types.js";
import {
  commentPlaces,
  commentStart,
  countRows,
  dpText,
  outsideText,
  firstPicks,
  FOLLOW_UP_MAX,
  followUpStart,
  groupRows,
  newReviewPage,
  progressPercent,
  progressText,
  reviewLock,
  reviewName,
  reviewOfPage,
  reviewPage,
  reviewRequest,
  reviewStamp,
  rowsLeft,
  rowsOf,
  rowState,
  ruleChoiceNote,
  ruleGroups,
  ruleNote,
  scopeGroups,
  scopeTarget,
  sourceText,
  verdictsText,
  whereText,
  type Picked,
} from "../../ui/src/common/reviewText.js";
import { client, ok } from "./helpers.js";
import { at, isWhole, LOOP, patch, PROJECT, projectOf, review, rowFrom, start } from "./reviewFixture.js";

const NONE = { present: 0, possible: 0, "not-found": 0, "cannot-tell": 0 };

const item = (id: string, more: Partial<ChecklistItem> = {}): ChecklistItem => ({
  id,
  kind: "task",
  section: "Design reviews",
  text: `Text of ${id}`,
  status: "open",
  source: "starter",
  author: "Ann",
  at: "2026-12-24T09:00:00.000Z",
  review: { id: "r-0123456789", scope: PROJECT, from: { type: "list", id: "loop" } },
  ...more,
});
const nothing: DesignReviewCheck = { state: "clear", findings: [], more: 0, reasons: [], rules: [] };
const row = (id: string, type: string, source: string | null, more: Partial<ChecklistItem> = {}, dp: Partial<DesignReviewCheck> = {}): DesignReviewRow => ({
  item: item(id, { review: { id: "r-0123456789", scope: PROJECT, from: { type, id: "x" } }, ...more }),
  source,
  look: "",
  dp: { ...nothing, ...dp },
  followUps: [],
});
const finding = (id: string, target: ObjectTarget, acknowledged = false): Finding =>
  ({
    id,
    rule: "descriptions",
    title: id,
    target,
    severity: "warning",
    evidence: [],
    ...(acknowledged ? { acknowledged: { reason: "Known.", by: "Ann", date: "2026-12-24" } } : {}),
  }) as unknown as Finding;

// ------------------------------------------------------------------ the address

describe("the address of the page", () => {
  it("shows the reviews, the form with or without a scope, or one review", () => {
    expect(reviewOfPage("review")).toEqual({ view: "list" });
    expect(reviewOfPage("review/")).toEqual({ view: "list" });
    expect(reviewOfPage("review/new")).toEqual({ view: "new", scope: null });
    expect(reviewOfPage("review/new/")).toEqual({ view: "new", scope: null });
    expect(reviewOfPage("review/new/payments-service")).toEqual({ view: "new", scope: "payments-service" });
    expect(reviewOfPage("review/r-0123456789")).toEqual({ view: "one", id: "r-0123456789" });
  });

  it("is no other page's, also not one that starts with the same letters", () => {
    for (const page of [null, "", "reviews", "reviewer/new", "rules", "import/review", "Review"]) expect(reviewOfPage(page)).toBeUndefined();
  });

  it("is read back as it was made, for an element named like a word of the page too", () => {
    expect(reviewOfPage(reviewPage())).toEqual({ view: "list" });
    expect(reviewOfPage(reviewPage("r-0123456789"))).toEqual({ view: "one", id: "r-0123456789" });
    expect(reviewOfPage(newReviewPage())).toEqual({ view: "new", scope: null });
    for (const scope of ["shop", "new", "review", "a/b", "news"]) expect(reviewOfPage(newReviewPage(scope))).toEqual({ view: "new", scope });
  });
});

// ------------------------------------------------------------------ how far it is

describe("how far a review is", () => {
  it("a row is answered while it has a verdict, else skipped or open; a verdict of a newer dP is an answer", () => {
    expect(rowState({ status: "open" })).toBe("open");
    expect(rowState({ status: "skipped" })).toBe("skipped");
    expect(rowState({ status: "done", verdict: "not-found" })).toBe("answered");
    expect(rowState({ status: "done", verdict: "likely" })).toBe("answered");
    expect(rowState({ status: "skipped", verdict: "present" })).toBe("answered");
  });

  it("counts rows as the server does", async () => {
    const c = client(projectOf(LOOP));
    const made = await start(c, { list: true });
    const changes = [{ verdict: "present" }, { verdict: "present" }, { verdict: "possible" }, { verdict: "not-found" }, { verdict: "cannot-tell" }, { status: "skipped" }, { answer: "Only a note" }];
    for (const [i, change] of changes.entries()) await patch(c, made.rows[i]!, change);
    const now = await review(c, made.review.id);
    const { total, answered, skipped, verdicts } = now.review;
    expect(countRows(now.rows.map((r) => r.item))).toEqual({ total, answered, skipped, verdicts });
    expect([total, answered, skipped, verdicts]).toEqual([12, 5, 1, { present: 2, possible: 1, "not-found": 1, "cannot-tell": 1 }]);
  });

  it("no rows are no answers; a word that is no verdict is answered and is in no count of its own", () => {
    expect(countRows([])).toEqual({ total: 0, answered: 0, skipped: 0, verdicts: NONE });
    for (const verdict of ["likely", "constructor"]) expect(countRows([{ status: "done", verdict }])).toEqual({ total: 1, answered: 1, skipped: 0, verdicts: NONE });
  });

  it("in words, with the rows that do not apply only when there are some", () => {
    expect(progressText({ total: 12, answered: 0, skipped: 0 })).toBe("0 of 12 answered");
    expect(progressText({ total: 12, answered: 5, skipped: 1 })).toBe("5 of 12 answered, 1 does not apply");
    expect(progressText({ total: 12, answered: 5, skipped: 2 })).toBe("5 of 12 answered, 2 do not apply");
  });

  it("what is left and how full the bar is: a row that does not apply needs nothing more", () => {
    const c = (total: number, answered: number, skipped: number) => ({ total, answered, skipped });
    expect([c(12, 0, 0), c(12, 5, 1), c(12, 10, 2), c(0, 0, 0)].map(rowsLeft)).toEqual([12, 6, 0, 0]);
    expect([c(12, 0, 0), c(12, 5, 1), c(12, 10, 2), c(3, 1, 0), c(0, 0, 0)].map(progressPercent)).toEqual([0, 50, 100, 33, 0]);
    expect(rowsLeft(c(2, 3, 0))).toBe(0);
  });

  it("the verdicts in words, in their order, without those nobody gave", () => {
    expect(verdictsText(NONE)).toBe("");
    expect(verdictsText({ "cannot-tell": 4, "not-found": 3, possible: 1, present: 2 })).toBe("2 present, 1 possible, 3 not found, 4 can't tell");
    expect(verdictsText({ ...NONE, "not-found": 1 })).toBe("1 not found");
  });
});

// ------------------------------------------------------------------ which version

describe("which version a review is about", () => {
  const draft = { id: "split-a", title: "Split A" };

  it("its name says the draft", () => {
    expect(reviewName({ name: "Shop" })).toBe("Shop");
    expect(reviewName({ name: "Shop", draft })).toBe("Shop, in the draft “Split A”");
  });

  it("elsewhere it says so and what to open; nothing to open once the draft is gone", () => {
    expect(whereText({ where: "here", draft })).toBeNull();
    expect(whereText({ where: "main" })).toEqual({ text: "This review is about the main model.", open: { model: "main", label: "Open the main model" } });
    expect(whereText({ where: "draft", draft })).toEqual({ text: "This review is about the draft “Split A”.", open: { model: "draft:split-a", label: "Open the draft" } });
    const gone = whereText({ where: "gone", draft });
    expect(gone?.open).toBeNull();
    expect(gone?.text).toBe("This review is about the draft “Split A”. Its draft was applied or discarded. The answers stay as a record.");
  });

  it("the version it opens is the one the server answers it in", async () => {
    const c = client(projectOf(LOOP));
    const { id } = await ok(c.post("/api/drafts", { title: "Split A" }));
    const made = await start(c.at(`draft:${id}`), { rules: ["descriptions"] });
    const open = whereText((await review(c, made.review.id)).review)?.open;
    expect((await review(c.at(open!.model), made.review.id)).review.where).toBe("here");
  });

  it("why nothing can be changed: a git version, a server that only shows, or a missing permission", () => {
    const at = (ref: string, readOnlyServer: boolean, can: boolean) => reviewLock({ ref, readOnlyServer, can, me: null });
    expect([at("main", false, true), at("draft:a", false, true)]).toEqual([null, null]);
    expect(at("ref:v1", false, true)).toMatch(/earlier version from git/);
    expect(at("ref:v1", true, false)).toMatch(/earlier version from git/);
    expect(at("main", true, false)).toMatch(/server is read-only/);
    expect(at("main", false, false)).toBe("Your role cannot start or answer reviews.");
  });
});

// ------------------------------------------------------------------ the rows

describe("the rows in words", () => {
  it("where a text comes from, also when that is gone, and from a source of a newer dP", () => {
    const of = (type: string, source: string | null) => sourceText(row("k-1", type, source));
    expect([of("list", "Structure"), of("list", null)]).toEqual(["Design review list, Structure", "Design review list"]);
    expect([of("note", "Entity Trap"), of("note", null)]).toEqual(["Reference note “Entity Trap”", "A reference note that is no longer in the library"]);
    expect([of("finding", "Loop"), of("finding", null)]).toEqual(["A finding of the rule “Loop”", "A finding of dP"]);
    expect([of("rule", "Loop"), of("rule", null)]).toEqual(["Rule “Loop”", "A rule of dP"]);
    expect([of("bmo", null), of("bmo", "BMO")]).toEqual(["bmo", "BMO"]);
    expect(sourceText({ source: null, item: {} })).toBe("");
  });

  it("in groups: the list by its topics, then notes, findings and rules, each in the order it has; an unknown source last, by its own word", () => {
    const rows = [
      row("k-1", "rule", "Loop"),
      row("k-2", "bmo", null),
      row("k-3", "list", "Structure"),
      row("k-4", "list", "Data"),
      row("k-5", "finding", "Loop"),
      row("k-6", "list", "Structure"),
      row("k-7", "note", "Entity Trap"),
      row("k-8", "constructor", null),
      row("k-9", "note", "Big ball"),
    ];
    expect(groupRows(rows).map((g) => [g.key, g.title, g.parts.map((p) => [p.title, p.rows.map((r) => r.item.id)])])).toEqual([
      [
        "list",
        "Design review list",
        [
          ["Structure", ["k-3", "k-6"]],
          ["Data", ["k-4"]],
        ],
      ],
      ["note", "Reference notes", [[null, ["k-7", "k-9"]]]],
      ["finding", "Findings", [[null, ["k-5"]]]],
      ["rule", "Rules", [[null, ["k-1"]]]],
      ["bmo", "bmo", [[null, ["k-2"]]]],
      ["constructor", "constructor", [[null, ["k-8"]]]],
    ]);
    expect(groupRows([])).toEqual([]);
  });

  it("no row of a real review is lost in the groups, and they keep its order", async () => {
    const made = await start(client(projectOf(LOOP)), { list: true, rules: ["structure/cycle", "descriptions"] });
    expect(groupRows(made.rows).flatMap((g) => g.parts.flatMap((p) => p.rows))).toEqual(made.rows);
  });
});

describe("what dP says, in one sentence", () => {
  const open = finding("a", at("a"));
  const known = finding("b", at("b"), true);

  it("say which finding is about something outside the part under review", () => {
    const findings = ["A", "B", "C", "D", "E"].map((title) => ({ ...open, id: title, title }));
    expect(outsideText({ findings })).toBeNull();
    expect(outsideText({ findings, outside: ["gone"] })).toBeNull();
    expect(outsideText({ findings, outside: ["B"] })).toBe("“B” is about something outside this part, and only names what is in it.");
    expect(outsideText({ findings, outside: ["B", "C", "D", "E"] })).toBe("“B”, “C”, “D”, and 1 more are about something outside this part, and only name what is in it.");
  });

  it("how many it found, those it does not show included, and how many of them are acknowledged", () => {
    expect(dpText({ state: "found", findings: [open], more: 0 })).toBe("dP found something: 1 finding.");
    expect(dpText({ state: "found", findings: [open, known], more: 0 })).toBe("dP found something: 2 findings, 1 of them acknowledged.");
    expect(dpText({ state: "found", findings: Array.from({ length: 20 }, () => open), more: 111 })).toBe("dP found something: 131 findings.");
  });

  it("each state has a sentence of its own", () => {
    const said = (["found", "acknowledged", "clear", "gone", "not-checked", "switched-off", "none"] as const).map((state) =>
      dpText({ state, findings: state === "acknowledged" ? [known] : [], more: 0 }),
    );
    expect(new Set(said).size).toBe(7);
    expect(said.every((s) => s.endsWith("."))).toBe(true);
    expect(dpText({ state: "none", findings: [], more: 0 })).toBe("dP has no check for this.");
    expect(dpText({ state: "clear", findings: [], more: 0 })).toBe("dP looked and found nothing.");
    expect(dpText({ state: "switched-off", findings: [], more: 0 })).toMatch(/did not look: the rule is switched off/);
  });

  it("never says that nothing was found where dP did not look: the part that is reviewed is gone", async () => {
    const c = client(projectOf(LOOP));
    const made = await start(c, { scope: at("d"), rules: ["structure/cycle"] });
    await ok(c.post("/api/elements/delete", { ids: ["d"] }));
    const { dp } = rowFrom(await review(c, made.review.id), "structure/cycle");
    expect([dp.state, dp.reasons]).toEqual(["not-checked", [expect.stringMatching(/so there is nothing to check\.$/)]]);
    expect(dpText(dp)).not.toMatch(/found nothing/);
  });

  it("a rule the project has not on is said, and that what it found cannot be acknowledged", () => {
    expect(ruleNote("Loop", "on", true)).toBeNull();
    expect(ruleNote("Loop", "review-only", false)).toBe("“Loop” is off in this project. It ran for this review only.");
    expect(ruleNote("Loop", "review-only", true)).toBe("“Loop” is off in this project. It ran for this review only, so what it found cannot be acknowledged.");
    expect(ruleNote("Loop", "switched-off", false)).toBe("“Loop” is switched off in this project, so it did not run.");
  });
});

// ------------------------------------------------------------------ a comment and a follow-up

describe("where a comment can go", () => {
  const LANDSCAPE = { type: "diagram", id: "landscape" };
  const places = (more: Partial<ChecklistItem>, scope: ObjectTarget | null, ...findings: Finding[]) => commentPlaces(row("k-1", "rule", null, more, { findings }), scope);

  it("what the row is about first, else what is reviewed, else the landscape; then what dP's findings are about, each once", () => {
    expect(places({ target: at("a") }, at("shop"))).toEqual([at("a")]);
    expect(places({}, at("shop"))).toEqual([at("shop")]);
    expect(places({}, PROJECT)).toEqual([LANDSCAPE]);
    expect(places({ target: at("a"), missing: true }, at("shop"))).toEqual([at("shop")]);
    expect(places({ target: at("a"), missing: true }, null)).toEqual([LANDSCAPE]);
    const line: ObjectTarget = { type: "relationship", id: "a--b" };
    expect(places({ target: at("a") }, PROJECT, finding("1", at("a")), finding("2", line), finding("3", at("b")), finding("4", line), finding("5", PROJECT))).toEqual([
      at("a"),
      line,
      at("b"),
      LANDSCAPE,
    ]);
    // An element and a line may have the same ID.
    expect(places({ target: at("x") }, PROJECT, finding("1", { type: "relationship", id: "x" }))).toHaveLength(2);
  });

  it("the first one is where the server puts it when nobody chooses", async () => {
    const c = client(projectOf(LOOP, { presets: { structure: true } }));
    const [loop] = (await ok(c.get("/api/findings"))).findings.filter((f: Finding) => f.rule === "structure/cycle");
    for (const picks of [{ findings: [loop.id] }, { scope: at("b"), findings: [loop.id] }, { scope: at("b"), rules: ["structure/cycle"] }, { rules: ["structure/cycle"] }]) {
      const made = await start(c, picks);
      await patch(c, made.rows[0]!, { verdict: "present" });
      const { thread } = await ok(c.post(`/api/checklist/${made.rows[0]!.item.id}/comment`, { text: "Why?", kind: "question" }));
      expect(thread.target).toEqual(commentPlaces(made.rows[0]!, made.review.scope)[0]);
    }
  });
});

describe("the text to start with", () => {
  it("of a comment: the row, then the note on its own", () => {
    expect(commentStart({ text: "A loop." })).toBe("A loop.");
    expect(commentStart({ text: "A loop.", answer: "A calls B\nB calls A" })).toBe("A loop.\n\nA calls B\nB calls A");
  });

  it("of a follow-up: both in one line, never longer than an item may be", () => {
    expect(FOLLOW_UP_MAX).toBe(TEXT_MAX);
    expect(followUpStart({ text: "A loop." })).toBe("A loop.");
    expect(followUpStart({ text: "A loop.", answer: "A calls B\r\n\n\tB calls A" })).toBe("A loop. A calls B B calls A");
    expect(followUpStart({ text: "x".repeat(400), answer: "y".repeat(4000) })).toHaveLength(FOLLOW_UP_MAX);
  });

  it("of a follow-up that is cut: no character is cut in two", () => {
    // "A " leaves an even number of places, "AB " an odd one: one of the two cuts falls inside a character.
    for (const text of ["A", "AB"]) expect(isWhole(followUpStart({ text, answer: "\u{1F600}".repeat(400) }))).toBe(true);
  });
});

describe("the mark of a review's items", () => {
  const ID = "r-0123456789";
  const items = [item("k-1", { verdict: "present", status: "done" }), item("k-2"), item("k-3", { review: undefined, followUpOf: "k-1" }), item("k-4", { review: undefined })];
  const stamp = reviewStamp(items, ID);
  const withItem = (id: string, more: Partial<ChecklistItem>) =>
    reviewStamp(
      items.map((i) => (i.id === id ? { ...i, ...more } : i)),
      ID,
    );

  it("is the same in any order, and whatever happens to other items", () => {
    expect(reviewStamp([...items].reverse(), ID)).toBe(stamp);
    expect(withItem("k-4", { text: "Buy bread", status: "done" })).toBe(stamp);
    expect(reviewStamp([...items, item("k-5", { review: { id: "r-ffffffffff", scope: PROJECT, from: { type: "list", id: "loop" } } })], ID)).toBe(stamp);
  });

  it("is another one after a change of a row or of a task made from one, and when one is gone or new", () => {
    const changed = [
      withItem("k-1", { verdict: "possible" }),
      withItem("k-1", { verdictAt: "2026-12-24T10:00:00.000Z" }),
      withItem("k-2", { status: "skipped" }),
      withItem("k-2", { answer: "A note" }),
      withItem("k-1", { comment: "c-0123456789" }),
      withItem("k-3", { status: "done" }),
      withItem("k-3", { text: "Reworded" }),
      reviewStamp(items.slice(1), ID),
      reviewStamp(
        items.filter((i) => i.id !== "k-3"),
        ID,
      ),
      reviewStamp([...items, item("k-6", { review: undefined, followUpOf: "k-2" })], ID),
    ];
    expect(new Set([stamp, ...changed]).size).toBe(changed.length + 1);
  });
});

// ------------------------------------------------------------------ a new review

describe("the form that starts one", () => {
  const choices: DesignReviewChoices = {
    scope: at("shop"),
    name: "SHOP",
    list: [{ key: "loop", topic: "Structure", text: "A loop." }],
    notes: [
      { slug: "one", title: "One", kind: "anti-pattern", check: true, summary: "", scope: "project" },
      { slug: "two", title: "Two", kind: "pattern", check: false, summary: "", scope: "hub" },
    ],
    findings: [
      { id: "f-1", rule: "descriptions", title: "First", severity: "warning" },
      { id: "f-2", rule: "descriptions", title: "Second", severity: "warning" },
    ],
    moreFindings: 0,
    rules: [
      { id: "descriptions", title: "Descriptions", text: "", state: "on" },
      { id: "structure/cycle", title: "Loop", text: "", state: "review-only" },
    ],
    decisions: [],
  };
  const picked = (more: Partial<Record<"notes" | "findings" | "rules", string[]>> & { list?: boolean }): Picked => ({
    list: more.list ?? false,
    notes: new Set(more.notes),
    findings: new Set(more.findings),
    rules: new Set(more.rules),
    decisions: new Set<string>(),
  });

  it("offers the systems, and the containers under theirs; no group without one", () => {
    const el = (id: string, kind: string, parentId: string | null = null) => ({ id, name: id.toUpperCase(), kind, parentId }) as Pick<ElementSummary, "id" | "name" | "kind" | "parentId">;
    const groups = scopeGroups([
      el("ana", "person"),
      el("web", "container", "shop"),
      el("shop", "softwareSystem"),
      el("bank", "softwareSystem"),
      el("db", "container", "shop"),
      el("a1", "component", "web"),
    ]);
    expect(groups).toEqual([
      {
        label: "Software systems",
        options: [
          { id: "shop", name: "SHOP" },
          { id: "bank", name: "BANK" },
        ],
      },
      {
        label: "Containers of SHOP",
        options: [
          { id: "web", name: "WEB" },
          { id: "db", name: "DB" },
        ],
      },
    ]);
    expect(scopeGroups([])).toEqual([]);
  });

  it("the whole model is no element", () => {
    expect([scopeTarget(null), scopeTarget("shop")]).toEqual([PROJECT, at("shop")]);
  });

  it("starts with the list and the notes marked for it, and with no finding and no rule", () => {
    const first = firstPicks(choices);
    expect([first.list, [...first.notes], [...first.findings], [...first.rules]]).toEqual([true, ["one"], [], []]);
    expect(rowsOf(choices, reviewRequest(choices, first))).toBe(2);
  });

  it("asks for what is ticked and still there, in the order of the choices, and counts exactly that", () => {
    const r = reviewRequest(choices, picked({ list: true, notes: ["two", "gone", "one"], findings: ["f-2", "f-9"], rules: ["structure/cycle", "x"] }));
    expect(r).toEqual({ scope: at("shop"), list: true, notes: ["one", "two"], findings: ["f-2"], rules: ["structure/cycle"] });
    expect(rowsOf(choices, r)).toBe(5);
    expect(rowsOf(choices, reviewRequest(choices, picked({ notes: ["gone"] })))).toBe(0);
    expect(reviewRequest({ ...choices, list: [] }, picked({ list: true })).list).toBe(false);
  });

  it("the count is the number of rows the server makes", async () => {
    const c = client(projectOf(LOOP));
    const real: DesignReviewChoices = await ok(c.get("/api/reviews/choices?scope=a"));
    const all = picked({ list: true, findings: real.findings.map((f) => f.id), rules: ["descriptions", "structure/cycle"] });
    const request = reviewRequest(real, all);
    expect(request.findings.length).toBeGreaterThan(0);
    expect((await start(c, request)).review.total).toBe(rowsOf(real, request));
  });

  it("a rule that is off says what that means before the review is started", () => {
    expect(ruleChoiceNote("on")).toBeNull();
    expect(ruleChoiceNote("review-only")).toBe("off in this project: runs for this review only");
    expect(ruleChoiceNote("switched-off")).toBe("switched off in this project: it will not run");
  });

  it("the rules are under their categories, none twice and none lost, one dP does not know under Others", () => {
    const rules = RULE_IDS.map((id) => ({ id, title: ruleDef(id).title, text: "", state: "on" as const }));
    const groups = ruleGroups([...rules, { id: "future/rule", title: "Future", text: "", state: "on" }] as DesignReviewChoices["rules"]);
    expect(groups.flatMap((g) => g.rules.map((r) => r.id)).sort()).toEqual([...RULE_IDS, "future/rule"].sort());
    const labels = Object.values(RULE_CATEGORY_LABEL) as string[];
    expect(groups.map((g) => g.label)).toEqual([...labels.filter((l) => groups.some((g) => g.label === l)), "Others"]);
    for (const g of groups.slice(0, -1)) for (const r of g.rules) expect(RULE_CATEGORY_LABEL[ruleDef(r.id as (typeof RULE_IDS)[number]).category]).toBe(g.label);
    expect(ruleGroups([])).toEqual([]);
  });

  it("the verdicts a person can give are four", () => {
    expect(REVIEW_VERDICTS).toEqual(["present", "possible", "not-found", "cannot-tell"]);
  });
});

// ------------------------------------------------------------------ decisions in a review (Wave 11)

describe("the rows of accepted decisions", () => {
  it("says which decision; gone from the version shown it says so, and in another version it gives the number", () => {
    const of = (source: string | null, here?: boolean, accepted?: boolean) =>
      sourceText({ ...row("k-1", "decision", source), ...(accepted === undefined ? {} : { decision: { id: "0001", title: source ?? "", accepted } }) }, here);
    expect(of("One database each", true, true)).toBe("Accepted decision “One database each”");
    // It was superseded after the review was started.
    expect(of("One database each", true, false)).toBe("Decision “One database each”");
    expect(of(null)).toBe("A decision that is not in this version any more");
    expect(of(null, false)).toBe("Decision x");
  });

  it("have their group after the reference notes and before the findings", () => {
    const rows = [row("k-1", "finding", "F"), row("k-2", "decision", "D"), row("k-3", "note", "N")];
    expect(groupRows(rows).map((g) => g.title)).toEqual(["Reference notes", "Decisions", "Findings"]);
  });

  const choices = {
    scope: PROJECT,
    list: [{}, {}],
    notes: [{ slug: "trap", check: true }],
    findings: [],
    rules: [],
    decisions: [{ id: "0001" }, { id: "0002" }],
  } as unknown as DesignReviewChoices;

  it("none is ticked at first; a form opened to check some ticks those and nothing else", () => {
    const usual = firstPicks(choices);
    expect([usual.list, [...usual.notes], [...usual.decisions]]).toEqual([true, ["trap"], []]);
    const check = firstPicks(choices, ["0002"]);
    expect([check.list, [...check.notes], [...check.decisions]]).toEqual([false, [], ["0002"]]);
  });

  it("are asked for and counted as rows, and only those the choices still have", () => {
    const request = reviewRequest(choices, firstPicks(choices, ["0002", "0009"]));
    expect(request.decisions).toEqual(["0002"]);
    expect(rowsOf(choices, request)).toBe(1);
    expect(reviewRequest(choices, firstPicks(choices))).not.toHaveProperty("decisions");
  });
});

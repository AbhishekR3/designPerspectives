/** BMO's reviews in words and counts (Wave 11, ui/src/common/bmoReviewText.ts and src/shared/bmoReview.ts): what a row and the line of counts say, what goes on the checklist, into a comment or into an own answer, which stars Accept saves, which parts and rows can be asked, and which answers stay. */

import { describe, expect, it } from "vitest";
import { asRowVerdict, disagreement, entryKey, reviewRowTitle } from "../../src/shared/bmoReview.js";
import {
  ANSWER_MAX,
  type BmoReviewRow,
  type BmoReviewScope,
  type BmoStatement,
  type ChecklistItem,
  type DecisionStatus,
  type DesignReviewRow,
  type DiagramInfo,
  type ElementSummary,
  type Finding,
  type NodeKind,
} from "../../src/shared/types.js";
import {
  askBlocked,
  askDecisionsLabel,
  askGroups,
  askKind,
  askProblemsLabel,
  canKeep,
  commentTargetOf,
  commentText,
  countsText,
  askedText,
  dpOwn,
  leaveQuestion,
  fromOf,
  keepAnswers,
  NO_WHOLE_MODEL,
  NOTHING_TO_ASK,
  noteFromBmo,
  partKey,
  problemWords,
  ratingPatch,
  reasonsOf,
  remedyOf,
  reviewAsk,
  reviewAskText,
  selectionLabel,
  starsLine,
  starsOf,
  taskText,
  TOO_MANY,
  verdictWords,
  type KeptAnswer,
} from "../../ui/src/common/bmoReviewText.js";
import { FOLLOW_UP_MAX } from "../../ui/src/common/reviewText.js";

const bmoRow = (more: Partial<BmoReviewRow> = {}): BmoReviewRow => ({
  from: { type: "list", id: "loop" },
  text: "Parts depend on each other in a loop",
  verdict: "present",
  statements: [],
  ok: true,
  dp: { state: "none", findings: [], more: 0, reasons: [], rules: [] },
  ...more,
});
const statement = (index: number, text: string, cites: BmoStatement["cites"] = []): BmoStatement => ({ index, text, status: "cited", cites, refersTo: [] });
const cite = (id: string, ok = true) => ({ ok, target: { to: "object" as const, id, name: id, kind: "x" } }) as unknown as BmoStatement["cites"][number];
/** What dp held back is not in `shown`. */
const shown = (...s: BmoStatement[]) => ({ shown: s });

// ------------------------------------------------------------------ one row

describe("what a row says", () => {
  it("a verdict, or that there is no answer; why a verdict may not be used only when there is one", () => {
    expect(verdictWords(bmoRow({ verdict: "possibly-violated" }))).toBe("Possibly violated");
    expect(verdictWords(bmoRow({ verdict: null }))).toBe("No answer");
    expect(problemWords(bmoRow({ verdict: null, ok: false, problem: "No answer." }))).toBeNull();
    expect(problemWords(bmoRow({ ok: false, problem: "No citation dP could check." }))).toBe("No citation dP could check.");
    expect(problemWords(bmoRow())).toBeNull();
  });

  it("names three findings of dP and counts the rest; where dP has no rule it says only that", () => {
    const found = (n: number) => Array.from({ length: n }, (_, i) => ({ title: `F${i + 1}` }) as Finding);
    expect(dpOwn(bmoRow().dp)).toEqual({ text: "dP has no check for this.", titles: [], reasons: [] });
    const five = dpOwn({ state: "found", findings: found(4), more: 1, reasons: [], rules: [] });
    expect(five.text).toBe("dP's own check: dP found something: 5 findings.");
    expect(five.titles).toEqual(["F1", "F2", "F3", "and 2 more"]);
    expect(dpOwn({ state: "found", findings: found(3), more: 0, reasons: [], rules: [] }).titles).toEqual(["F1", "F2", "F3"]);
  });

  it("says which finding is about something outside the part", () => {
    const findings = ["here", "there"].map((id) => ({ id, title: `F ${id}` }) as Finding);
    expect(dpOwn({ state: "found", findings, outside: ["there"], more: 0, reasons: [], rules: [] }).titles).toEqual(["F here", "F there (about something outside this part)"]);
  });

  it("says why dP could not look at everything", () => {
    const own = dpOwn({ state: "not-checked", findings: [], more: 0, reasons: ["The code is not read here."], rules: [] });
    expect(own).toEqual({ text: "dP's own check: dP could not check everything here.", titles: [], reasons: ["The code is not read here."] });
  });

  it("counts by what was said; a verdict without a citation is not counted under its verdict", () => {
    const rows = [
      bmoRow(),
      bmoRow({ verdict: "possible" }),
      bmoRow({ verdict: "possibly-violated" }),
      bmoRow({ verdict: "not-found" }),
      bmoRow({ verdict: "holds" }),
      bmoRow({ verdict: "cannot-tell" }),
      bmoRow({ verdict: "present", ok: false }),
      bmoRow({ verdict: null, ok: false }),
    ];
    expect(countsText(rows)).toBe("2 present or possible, 1 possibly violated, 1 not found, 1 holds, 1 can't tell, 1 without a citation dP could check, 1 no answer");
    expect(countsText([bmoRow({ verdict: "holds" }), bmoRow({ verdict: "holds" })])).toBe("2 hold");
    expect(countsText([])).toBe("");
  });

  it("shows no reason and no remedy that dP held back", () => {
    const row = bmoRow({ statements: [2, 0, 1], remedy: 1 });
    const answer = shown(statement(0, "A calls B."), statement(2, "B calls A."));
    expect(reasonsOf(row, answer).map((s) => s.text)).toEqual(["B calls A.", "A calls B."]);
    expect(remedyOf(row, answer)).toBeUndefined();
    expect(remedyOf(bmoRow({ remedy: 0 }), answer)?.text).toBe("A calls B.");
    expect(remedyOf(bmoRow(), answer)).toBeUndefined();
  });

  it("can be kept only when it names a problem that holds", () => {
    expect(["present", "possible", "possibly-violated"].map((v) => canKeep(bmoRow({ verdict: v as BmoReviewRow["verdict"] })))).toEqual([true, true, true]);
    expect(["not-found", "holds", "cannot-tell", null].map((v) => canKeep(bmoRow({ verdict: v as BmoReviewRow["verdict"] })))).toEqual([false, false, false, false]);
    expect(canKeep(bmoRow({ ok: false }))).toBe(false);
  });

  it("of a decision is headed by the decision, not by the problem; a list row loses its full stop", () => {
    expect(reviewRowTitle({ from: { type: "decision", id: "0002" }, text: "Not followed: One database each" })).toBe("Decision 0002: One database each");
    expect(reviewRowTitle({ from: { type: "list", id: "loop" }, text: "A loop." })).toBe("A loop");
  });
});

describe("Use this answer", () => {
  it("turns BMO's word about a decision into the verdict on its row, which names the problem that it is not followed", () => {
    expect([asRowVerdict("holds"), asRowVerdict("possibly-violated")]).toEqual(["not-found", "possible"]);
    expect([asRowVerdict("present"), asRowVerdict("cannot-tell")]).toEqual(["present", "cannot-tell"]);
  });
});

describe("dP and BMO side by side", () => {
  it("says nothing where they agree or where one of them does not know", () => {
    expect(disagreement("found", "present")).toBeNull();
    expect(disagreement("clear", "holds")).toBeNull();
    expect(disagreement("found", "cannot-tell")).toBeNull();
    expect(disagreement("not-checked", "not-found")).toBeNull();
    expect(disagreement("none", "possible")).toBeNull();
    expect(disagreement("clear", "possibly-violated")).toBe('dP\'s own check found nothing here; BMO says "Possibly violated".');
    expect(disagreement("found", "holds")).toBe('dP\'s own check found something here; BMO says "Holds".');
  });
});

// ------------------------------------------------------------------ keeping a row

describe("what goes on the checklist, into a comment and into an own answer", () => {
  const row = bmoRow({ text: "Not followed: One database each", from: { type: "decision", id: "0002" }, statements: [0], remedy: 1 });
  const answer = shown(statement(0, "Web writes\n  to the store of API."), statement(1, "Give it one owner"));

  it("a task is one line: the problem and what BMO would do, never longer than an item may be", () => {
    expect(taskText(row, answer)).toBe("Not followed: One database each. What BMO would do: Give it one owner");
    expect(taskText({ ...row, remedy: undefined }, answer)).toBe("Not followed: One database each");
    const long = taskText(row, shown(statement(1, "\u{1F600}".repeat(FOLLOW_UP_MAX))));
    expect(long.length).toBeLessThanOrEqual(FOLLOW_UP_MAX);
    expect(Buffer.from(long, "utf-8").toString("utf-8")).toBe(long);
  });

  it("one full stop between the problem and what BMO would do, also where the text of the row has its own", () => {
    expect(taskText({ ...row, text: "Parts depend on each other in a loop." }, answer)).toBe("Parts depend on each other in a loop. What BMO would do: Give it one owner");
    expect(taskText({ ...row, text: "Is it needed?" }, answer)).toBe("Is it needed? What BMO would do: Give it one owner");
    expect(taskText({ ...row, text: "Parts depend on each other in a loop.", remedy: undefined }, answer)).toBe("Parts depend on each other in a loop.");
  });

  it("a suggested status is a question, with BMO's reason when dP shows it", () => {
    const suggests = { ...row, status: "superseded" as const };
    expect(taskText(suggests, answer)).toBe("Not followed: One database each. BMO suggests: superseded? Give it one owner");
    expect(taskText(suggests, shown())).toBe("Not followed: One database each. BMO suggests: superseded?");
  });

  it("a comment says that BMO suggested it", () => {
    expect(commentText(row, answer)).toBe("BMO suggested: Not followed: One database each\n\nWhat BMO would do: Give it one owner");
    expect(commentText({ ...row, remedy: undefined }, answer)).toBe("BMO suggested: Not followed: One database each");
  });

  it("the note of an own answer is BMO's reasons, after the part's name for the whole model, within the limit", () => {
    expect(noteFromBmo(row, answer, null)).toBe("Web writes to the store of API.");
    expect(noteFromBmo(row, answer, "Order service")).toBe("Order service: Web writes to the store of API.");
    expect(noteFromBmo(row, shown(statement(0, "x".repeat(ANSWER_MAX))), "Order service")).toHaveLength(ANSWER_MAX);
    // No reason that dp shows: nothing to start with, not the name of the part alone.
    expect(noteFromBmo({ ...row, statements: [] }, answer, "Order service")).toBe("");
  });

  it("a comment goes on the part asked about, else on the first thing a shown reason cites, else on the landscape", () => {
    const isElement = (id: string) => ["web", "api"].includes(id);
    const isLine = (id: string) => id === "web--api";
    const at = (scope: Omit<BmoReviewScope, "name">, ...cites: BmoStatement["cites"]) =>
      commentTargetOf({ name: "n", ...scope }, bmoRow({ statements: [0] }), shown(statement(0, "s", cites)), isElement, isLine);
    expect(at({ type: "element", id: "api" }, cite("web"))).toEqual({ type: "element", id: "api" });
    expect(at({ type: "diagram", id: "containers-shop" }, cite("web"))).toEqual({ type: "diagram", id: "containers-shop" });
    expect(at({ type: "element", id: "gone" }, cite("web"))).toEqual({ type: "element", id: "web" });
    expect(at({ type: "refs" }, cite("web", false), cite("web--api"), cite("api"))).toEqual({ type: "relationship", id: "web--api" });
    expect(at({ type: "changes" }, cite("gone"))).toEqual({ type: "diagram", id: "landscape" });
  });
});

// ------------------------------------------------------------------ proposed stars

describe("accepting proposed stars", () => {
  const part = (kind: NodeKind, characteristics: unknown[]) => ({ kind, characteristics }) as unknown as Pick<ElementSummary, "kind" | "characteristics">;
  const system = part("softwareSystem", [{ name: "Security", target: 4 }]);

  it("a container without needed stars has those of its system; a component does not", () => {
    expect(starsOf(part("container", [{ name: "Security", rating: 2 }]), system, "Security")).toEqual({ rating: 2, target: 4, inherited: true });
    expect(starsOf(part("container", [{ name: "Security", target: 3 }]), system, "Security")).toEqual({ target: 3, inherited: false });
    expect(starsOf(part("component", []), system, "Security")).toEqual({ inherited: false });
  });

  it("says what counts now, and what BMO proposes; a value changed since the answer says so", () => {
    expect(starsLine("Current", 2.5, 2.5, 3)).toBe("Current: 2.5 → BMO proposes 3");
    expect(starsLine("Current", 2.5, 3, 4)).toBe("Current: now 3 → BMO proposes 4");
    expect(starsLine("Current", undefined, undefined, null)).toBe("Current: not set. BMO proposes none.");
    expect(starsLine("Needed", 4, 4, 4.5, true)).toBe("Needed: 4 (from the system) → BMO proposes 4.5");
  });

  it("saves only the ticked values that differ from what counts, so an inherited value stays inherited", () => {
    const now = { rating: 2, target: 4, inherited: true };
    expect(ratingPatch({ current: 3, needed: 5 }, { current: true, needed: true }, now)).toEqual({ rating: 3, target: 5 });
    expect(ratingPatch({ current: 3, needed: 5 }, { current: false, needed: true }, now)).toEqual({ target: 5 });
    expect(ratingPatch({ current: 2, needed: 4 }, { current: true, needed: true }, now)).toEqual({});
    expect(ratingPatch({ current: null, needed: null }, { current: true, needed: true }, now)).toEqual({});
  });
});

// ------------------------------------------------------------------ asking

describe("the parts of a review of the whole model", () => {
  const el = (id: string, kind: NodeKind, parentId: string | null = null) => ({ id, name: id.toUpperCase(), kind, parentId });
  const elements = [el("ana", "person"), el("shop", "softwareSystem"), el("web", "container", "shop"), el("cart", "component", "web"), el("bank", "softwareSystem")];
  const diagram = (key: string, level: DiagramInfo["level"], scope: string | null = null) => ({ key, level, scope, title: `T ${key}` });
  const diagrams = [
    diagram("landscape", "landscape"),
    diagram("context-shop", "context", "shop"),
    diagram("containers-shop", "container", "shop"),
    diagram("containers-bank", "container", "bank"),
    diagram("components-web", "component", "web"),
    diagram("code-cart", "code", "cart"),
    diagram("flow-pay", "flow"),
    diagram("connector-r", "connector"),
  ];

  it("offers the systems, the containers of each, then the diagrams of the design that have something on them", () => {
    const groups = askGroups(elements, diagrams);
    expect(groups.map((g) => [g.label, g.options.map((o) => `${o.type}:${o.id}:${o.name}`)])).toEqual([
      ["Software systems", ["element:shop:SHOP", "element:bank:BANK"]],
      ["Containers of SHOP", ["element:web:WEB"]],
      ["Diagrams", ["diagram:landscape:T landscape", "diagram:context-shop:T context-shop", "diagram:containers-shop:T containers-shop", "diagram:components-web:T components-web"]],
    ]);
    const keys = groups.flatMap((g) => g.options.map(partKey));
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("counts which parts were asked", () => {
    expect(askedText(0, 1)).toBe("Asked: 0 parts. Not asked: 1 system or container.");
    expect(askedText(1, 0)).toBe("Asked: 1 part. Not asked: 0 systems and containers.");
    expect(askedText(3, 12)).toBe("Asked: 3 parts. Not asked: 12 systems and containers.");
  });

  it("has no empty group, and an element and a diagram with one ID are two parts", () => {
    expect(askGroups([], [])).toEqual([]);
    expect(partKey({ type: "element", id: "landscape" })).not.toBe(partKey({ type: "diagram", id: "landscape" }));
  });
});

describe("what the form says before BMO is asked", () => {
  it("waits for something to ask, then for a part, then for 20 or fewer", () => {
    expect(askBlocked(false, 0)).toBe(NOTHING_TO_ASK);
    expect(askBlocked(false, 3)).toBe(NO_WHOLE_MODEL);
    expect(askBlocked(true, 20)).toBeNull();
    expect(askBlocked(true, 21)).toBe(TOO_MANY);
    expect(TOO_MANY).toBe("BMO answers at most 20 at a time: take some ticks away.");
    expect(askBlocked(true, 3, 50)).toBeNull();
    expect(askBlocked(true, 3, 51)).toBe("BMO looks at up to 50 selected boxes and lines at a time: select fewer on the diagram.");
  });

  it("counts on its buttons and names the selection, one or many", () => {
    expect([askProblemsLabel(1), askProblemsLabel(14), askDecisionsLabel(1), askDecisionsLabel(3)]).toEqual([
      "Ask BMO about 1 problem",
      "Ask BMO about 14 problems",
      "Ask BMO about 1 decision",
      "Ask BMO about 3 decisions",
    ]);
    const isElement = (id: string) => id.startsWith("e");
    expect(selectionLabel(["e1"], isElement)).toBe("The selected box");
    expect(selectionLabel(["e1", "e2"], isElement)).toBe("The 2 selected boxes");
    expect(selectionLabel(["l1", "l2"], isElement)).toBe("The 2 selected lines");
    expect(selectionLabel(["e1", "e2", "e3", "l1"], isElement)).toBe("What is selected: 3 boxes and 1 line");
  });
});

describe("leaving an answer that nothing keeps", () => {
  it("says that it is gone and where the chip goes, and offers to stay", () => {
    expect(leaveQuestion("API Application")).toEqual({
      title: "Leave BMO's answer?",
      message: "BMO's answer is not saved anywhere: it is gone when you go to API Application. Copy it first to keep it.",
      confirmLabel: "Go",
      cancelLabel: "Stay",
    });
  });
});

describe("the rows a started review asks about", () => {
  const row = (type: string, id: string, more: { source?: string | null; status?: ChecklistItem["status"]; decision?: string } = {}): DesignReviewRow =>
    ({
      item: { id: `k-${id}`, status: more.status ?? "open", review: { id: "r-0123456789", scope: { type: "project" }, from: { type, id } } },
      source: more.source === undefined ? "S" : more.source,
      ...(more.decision ? { decision: { id: more.decision, title: "D", accepted: true } } : {}),
    }) as unknown as DesignReviewRow;
  const statusOf = (id: string): DecisionStatus | undefined => (({ "0001": "accepted", "0002": "superseded" }) as Record<string, DecisionStatus>)[id];
  const list = (n: number) => Array.from({ length: n }, (_, i) => row("list", `p${i + 1}`));

  it("can be dP's list, a note that is there and an accepted decision that is there, and nothing else", () => {
    expect(askKind(row("list", "loop"), statusOf)).toBe("problems");
    expect(askKind(row("note", "trap"), statusOf)).toBe("problems");
    expect(askKind(row("note", "trap", { source: null }), statusOf)).toBeNull();
    expect(askKind(row("decision", "0001", { decision: "0001" }), statusOf)).toBe("decisions");
    expect(askKind(row("decision", "0002", { decision: "0002" }), statusOf)).toBeNull();
    expect(askKind(row("decision", "0001"), statusOf)).toBeNull();
    expect(askKind(row("finding", "f"), statusOf)).toBeNull();
    expect(askKind(row("rule", "people"), statusOf)).toBeNull();
  });

  it("names them as a request does: list and note with their kind, a decision by its number", () => {
    const rows = [row("list", "loop"), row("note", "trap"), row("decision", "0001", { decision: "0001" })];
    expect(reviewAsk(rows, "problems", new Set(), statusOf).ids).toEqual(["list:loop", "note:trap"]);
    expect(reviewAsk(rows, "decisions", new Set(), statusOf).ids).toEqual(["0001"]);
    expect(rows.map((r) => entryKey(fromOf(r)))).toEqual(["list:loop", "note:trap", "0001"]);
  });

  it("takes the first 20 that are not answered for the part, then the rest", () => {
    const rows = list(34);
    const first = reviewAsk(rows, "problems", new Set(), statusOf);
    expect([first.ids.length, first.unanswered, first.total]).toEqual([20, 34, 34]);
    expect(reviewAskText(first)).toBe("Asks about the first 20 of 34 that BMO has not answered for this part. Ask again for the rest.");
    const next = reviewAsk(rows, "problems", new Set(first.ids), statusOf);
    expect([next.ids[0], next.ids.length]).toEqual(["list:p21", 14]);
    expect(reviewAskText(next)).toBe("Asks about 14 rows that BMO has not answered for this part.");
  });

  it("asks the first ones once more when all are answered", () => {
    const all = (n: number) => reviewAskText(reviewAsk(list(n), "problems", new Set(list(n).map((r) => entryKey(fromOf(r)))), statusOf));
    expect(all(1)).toBe("BMO has answered it for this part. Asking again asks about the same once more.");
    expect(all(3)).toBe("BMO has answered all of them for this part. Asking again asks about the same once more.");
    expect(all(21)).toBe("BMO has answered all of them for this part. Asking again asks about the first 20 once more.");
  });

  it("leaves out rows marked “Does not apply”, and says so when that is all of them", () => {
    const some = reviewAsk([row("list", "a", { status: "skipped" }), row("list", "b")], "problems", new Set(), statusOf);
    expect([some.ids, some.total, some.skipped]).toEqual([["list:b"], 1, 1]);
    expect(reviewAskText(some)).toBe("Asks about 1 row that BMO has not answered for this part.");
    const none = reviewAsk([row("list", "a", { status: "skipped" })], "problems", new Set(), statusOf);
    expect([none.ids, reviewAskText(none)]).toEqual([[], "Every one of these rows is marked “Does not apply”."]);
  });
});

// ------------------------------------------------------------------ the answers kept

describe("the answers a started review holds", () => {
  const kept = (
    version: string,
    verdict: BmoReviewRow["verdict"] = "present",
    more: { part?: string; id?: string; review?: string; ref?: string; type?: "list" | "note"; project?: string } = {},
  ): KeptAnswer => ({
    project: more.project ?? null,
    review: more.review ?? "r-1",
    ref: more.ref ?? "main",
    version,
    part: { type: "element", id: more.part ?? "web", name: "Web" },
    row: bmoRow({ verdict, from: { type: more.type ?? "list", id: more.id ?? "loop" } }),
    answer: { template: "t", shown: [], heldBack: [], unknowns: [], counts: { total: 0, cited: 0, partly: 0, general: 0, heldBack: 0 } },
  });
  const versions = (a: KeptAnswer[]) => a.map((x) => x.version);

  it("an answer asked again replaces the older one, also after the model changed", () => {
    expect(versions(keepAnswers([kept("1")], [kept("2", "not-found")]))).toEqual(["2"]);
  });

  it("keeps the answers of another part, row, kind of row, review, version shown and project", () => {
    const others = [
      kept("2", "present", { part: "api" }),
      kept("3", "present", { id: "x" }),
      kept("4", "present", { type: "note" }),
      kept("5", "present", { review: "r-2" }),
      kept("6", "present", { ref: "draft:a" }),
      kept("7", "present", { project: "copy" }),
    ];
    expect(versions(keepAnswers([kept("1")], others))).toEqual(["1", "2", "3", "4", "5", "6", "7"]);
  });

  it("keeps what BMO said before about a row it now says nothing about, and takes a first “no answer”", () => {
    expect(versions(keepAnswers([kept("1")], [kept("2", null)]))).toEqual(["1"]);
    expect(versions(keepAnswers([], [kept("2", null)]))).toEqual(["2"]);
  });
});

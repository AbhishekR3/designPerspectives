/** Wave 33a: the rules of the chat's turns: which turn comes next, when a part is asked again, and which left-out items a question of BMO's names. */

import { describe, expect, it } from "vitest";
import type { BmoConversationTurn } from "../../src/shared/types.js";
import {
  blocksOf,
  canAskAgain,
  canPlanRest,
  namedLeftOut,
  nextOfSplit,
  planRestPressing,
  planTitle,
  stateWords,
  tooManyRefs,
  turnTitle,
  type SplitBlockData,
} from "../../ui/src/common/bmoTurnsText.js";

const turn = (n: number, kind: BmoConversationTurn["kind"], state: BmoConversationTurn["state"], more: Partial<BmoConversationTurn> = {}): BmoConversationTurn => ({
  n,
  kind,
  state,
  question: "How?",
  ...(kind === "ask" ? {} : { split: { group: 2, of: 2, ...(kind === "part" ? { index: n - 1 } : {}) } }),
  ...more,
});
const splitOf = (turns: BmoConversationTurn[]) => blocksOf({ turns }).find((b): b is SplitBlockData => b.kind === "split")!;

describe("the turns of a conversation", () => {
  const turns = [turn(1, "ask", "answered"), turn(2, "part", "answered"), turn(3, "part", "waiting"), turn(4, "combine", "waiting")];

  it("are read as questions and splits, and a split waits for its parts before the answers are put together", () => {
    expect(blocksOf({ turns }).map((b) => b.kind)).toEqual(["ask", "split"]);
    const b = splitOf(turns);
    expect(nextOfSplit(b)!.n).toBe(3);
    expect(canAskAgain({ turns }, b, b.parts[0]!)).toBe(true);
    expect(planTitle(b)).toBe("This needs 2 turns, and one turn that combines the answers");
    expect(stateWords(b, b.combine!)).toBe("waiting until every part has its answer");
    expect(turnTitle(b.parts[1]!)).toBe("Part 2 of 2");
    const answered = turns.map((t) => ({ ...t, state: "answered" as const }));
    const done = splitOf(answered);
    expect(nextOfSplit(done)).toBeNull();
    expect(canAskAgain({ turns: answered }, done, done.parts[0]!)).toBe(false);
  });

  it("ask the combined answer again only while no turn follows it", () => {
    const answered = turns.map((t) => ({ ...t, state: "answered" as const }));
    const done = splitOf(answered);
    expect(canAskAgain({ turns: answered }, done, done.combine!)).toBe(true);
    expect(canAskAgain({ turns: [...answered, turn(5, "ask", "answered")] }, done, done.combine!)).toBe(false);
    expect(canAskAgain({ turns }, splitOf(turns), splitOf(turns).combine!)).toBe(false);
  });

  it("offer to plan the rest again while a part of the last split waits, and press it only after a failure", () => {
    const long = turns.map((t) => (t.n === 3 ? { ...t, problem: { kind: "too-large", at: "" } } : t));
    expect(canPlanRest({ turns }, splitOf(turns))).toBe(true);
    expect(canPlanRest({ turns: [...turns, turn(5, "ask", "answered")] }, splitOf(turns))).toBe(false);
    const parts = turns.map((t) => (t.kind === "part" ? { ...t, state: "answered" as const } : t));
    expect(canPlanRest({ turns: parts }, splitOf(parts))).toBe(false);
    expect(planRestPressing(splitOf(turns), false)).toBe(false);
    expect(planRestPressing(splitOf(turns), true)).toBe(true);
    expect(planRestPressing(splitOf(long), false)).toBe(true);
  });

  it("call a split of one part by no number", () => {
    const one = [turn(2, "part", "waiting", { split: { group: 2, index: 1, of: 1 } })];
    expect(turnTitle(one[0]!)).toBe("The question");
    expect(planTitle(splitOf(one))).toBe("This needs 1 turn");
  });
});

describe("what a question of BMO's names", () => {
  const leftOut = [
    { what: "src/pay/ledger.ts, lines 1-40", reason: "size", include: "file:src/pay/ledger.ts" },
    { what: "the notes of an object", reason: "size", include: "object:api" },
    { what: "src/pay/card.ts", reason: "not opened" },
  ];
  const names = (unknown: string) => namedLeftOut(unknown, leftOut, (id) => (id === "api" ? "API Application" : undefined)).map((l) => l.include);

  it("is found by a file name or an object name, as whole words, and only when it can be asked for", () => {
    expect(names("What does Ledger.ts do?")).toEqual(["file:src/pay/ledger.ts"]);
    expect(names("Who calls the api application?")).toEqual(["object:api"]);
    expect(names("What is in myledger.tsx or card.ts?")).toEqual([]);
  });

  it("is offered once for items asked for by the same key", () => {
    const twice = [...leftOut, { what: "the comments of an object", reason: "size", include: "object:api" }];
    expect(namedLeftOut("Who calls the api application?", twice, () => "API Application").map((l) => l.include)).toEqual(["object:api"]);
  });
});

it("says how many objects are too many", () => {
  expect(tooManyRefs(50, 50)).toBeNull();
  expect(tooManyRefs(51, 50)).toBe("A question can name at most 50 objects; this one names 51. Remove some.");
});

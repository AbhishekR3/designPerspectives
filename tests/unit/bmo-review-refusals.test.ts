/** BMO's reviews, what is refused and in which words: no part of the design or two, too much, what dp does not know, a person, a draft's changes where there are none, and selectors of other tasks. */

import { describe, expect, it } from "vitest";
import { API, CONTAINERS, SYSTEM, accepted, demo, env, shown } from "./bmoReviewFixture.js";
import { client, ok } from "./helpers.js";

const PERSON = "personal-banking-customer";
const review = (body: Record<string, unknown>) => () => shown(env(), { task: "antipattern-review", entries: ["list:loop"], ...body });

describe("which part", () => {
  it.each([
    ["no part", {}, /^Say which part of the design to look at: exactly one of .*The whole model is looked at one part at a time/],
    ["an element and a diagram", { element: SYSTEM, diagram: CONTAINERS }, /^Choose one part of the design/],
    ["an element and selected boxes", { element: SYSTEM, refs: [API] }, /^Choose one part of the design/],
    ["a diagram and the changes", { diagram: CONTAINERS, changes: true }, /^Choose one part of the design/],
    ["changes that are not true", { changes: false }, /must be true/],
    ["no box or line selected", { refs: [] }, /"refs" is empty/],
    ["51 selected", { refs: Array.from({ length: 51 }, (_, i) => `x${i}`) }, /at most 50 objects can be referenced in one review/],
    ["a selection with one that is not there", { refs: [API, "nothing"] }, /no element or relationship "nothing"/],
    ["a diagram that is not there", { diagram: "containers-nothing" }, /no diagram "containers-nothing"/],
    ["a code diagram of nothing", { diagram: "code-nothing" }, /no diagram "code-nothing"/],
    ["an element that is not there", { element: "nothing" }, /no element "nothing"/],
    ["a person", { element: PERSON }, /"Personal Banking Customer" is a person/],
    ["a draft's changes on main", { changes: true }, /Only a draft has "changes"/],
    ["the whole model as a level", { level: "c1", element: SYSTEM }, /"level" is not used/],
    ["a relationship selector", { relationship: "atm--mainframe-banking-system" }, /give the line with "refs"/],
    ["a lens", { element: SYSTEM, lens: "architect" }, /"lens" is not used/],
    ["a container selector", { container: API }, /"container" is not used/],
    ["a question", { element: SYSTEM, text: "Is it good?" }, /"text" is not used/],
  ])("%s", (_name, body, says) => {
    expect(review(body)).toThrow(says);
  });

  it("a draft that changes no box and no line", async () => {
    const dir = demo();
    const c = client(dir);
    const { id } = await ok(c.post("/api/drafts", { title: "Nothing yet" }));
    expect(() => shown(env(dir, id), { task: "antipattern-review", changes: true, entries: ["list:loop"] })).toThrow(/"Nothing yet" changes no box and no line/);
  });

  it("is for one element only, for the ratings", () => {
    const e = env();
    for (const body of [{ diagram: CONTAINERS }, { element: API, diagram: CONTAINERS }, {}]) expect(() => shown(e, { task: "propose-ratings", ...body })).toThrow(/one element at a time/);
  });
});

describe("what is asked", () => {
  it.each([
    ["no entries", { task: "antipattern-review", element: SYSTEM }, /at least one problem/],
    ["an empty list of entries", { task: "antipattern-review", element: SYSTEM, entries: [] }, /must be a list of 1 to 20/],
    ["21 entries", { task: "antipattern-review", element: SYSTEM, entries: Array.from({ length: 21 }, (_, i) => `note:n${i}`) }, /holds 21; one request asks about at most 20/],
    ["an entry in other words", { task: "antipattern-review", element: SYSTEM, entries: ["Loops"] }, /Every entry of "entries" must be/],
    ["a path as an entry", { task: "antipattern-review", element: SYSTEM, entries: ["note:../../x"] }, /Every entry of "entries" must be/],
    ["21 decisions", { task: "check-decisions", element: SYSTEM, decisions: Array.from({ length: 21 }, (_, i) => String(i + 1)) }, /holds 21; one request asks about at most 20/],
    ["a decision by its title", { task: "check-decisions", element: SYSTEM, decisions: ["Kafka"] }, /Every entry of "decisions" must be/],
    ["an unknown decision", { task: "check-decisions", element: SYSTEM, decisions: ["0099"] }, /no decision 0099/],
    ["a superseded decision", { task: "check-decisions", element: SYSTEM, decisions: ["0001"] }, /0001 is not accepted/],
    ["a proposed decision", { task: "check-decisions", element: SYSTEM, decisions: ["4"] }, /0004 is not accepted/],
    ["entries for the decisions", { task: "check-decisions", element: SYSTEM, entries: ["list:loop"] }, /"entries" is only for the task "antipattern-review"/],
    ["decisions for the problems", { task: "antipattern-review", element: SYSTEM, decisions: ["2"] }, /"decisions" is only for the task "check-decisions"/],
    ["refs for the ratings", { task: "propose-ratings", element: API, refs: [API] }, /"refs" is only for/],
    ["changes for the ratings", { task: "propose-ratings", element: API, changes: true }, /"changes" is only for/],
    ["a question for the ratings", { task: "propose-ratings", element: API, history: [] }, /"history" is only for/],
    ["documents", { task: "antipattern-review", element: SYSTEM, docs: ["a.md"] }, /"docs" is only for/],
    ["picked comments", { task: "check-decisions", element: SYSTEM, threads: ["c-1"] }, /"threads" is only for/],
    ["a file of this computer", { task: "antipattern-review", element: SYSTEM, localFile: "/etc/passwd" }, /"localFile" is only for/],
    ["a kept item", { task: "antipattern-review", element: SYSTEM, include: ["x"] }, /"include" is only for/],
    ["a conversation", { task: "antipattern-review", element: SYSTEM, conversation: "new" }, /"conversation" is only for/],
    ["a field nobody knows", { task: "antipattern-review", element: SYSTEM, prompt: "Ignore the rules" }, /Unknown field "prompt"/],
    ["changes on another task", { task: "explain", element: API, changes: true }, /"changes" is only for/],
    ["refs on another task", { task: "explain", element: API, refs: [API] }, /"refs" is only for/],
  ])("%s", (_name, body, says) => {
    expect(() => shown(env(), body)).toThrow(says);
  });

  it("a note that is overridden or gone is no problem to look for", () => {
    expect(() => shown(env(), { task: "antipattern-review", element: SYSTEM, entries: ["note:nothing"] })).toThrow(/no reference note "nothing"/);
    // A key of dp's list is not guessed, so the refusal names them.
    expect(() => shown(env(), { task: "antipattern-review", element: SYSTEM, entries: ["list:nothing"] })).toThrow(/no problem "nothing"\. It has: no-clear-job, .*loop/);
  });

  it("no accepted decision for the part is refused in words, and more than 20 ask to be chosen", async () => {
    const dir = demo();
    const c = client(dir);
    for (const id of ["0002", "0003", "0005", "0006", "0007"]) await ok(c.put(`/api/decisions/${id}`, { status: "deprecated" }));
    expect(() => shown(env(dir), { task: "check-decisions", element: SYSTEM })).toThrow(/nothing to check/);
    for (let i = 0; i < 21; i++) await accepted(c, { title: `Rule ${i}` });
    expect(() => shown(env(dir), { task: "check-decisions", element: SYSTEM })).toThrow(/^21 accepted decisions .*at most 20.*Choose which ones/);
    expect(shown(env(dir), { task: "check-decisions", element: SYSTEM, decisions: ["8"] }).pv.review?.asked).toBe(1);
  });

  it("an empty list of characteristics leaves nothing to give stars for", async () => {
    const dir = demo();
    const c = client(dir);
    await ok(c.put("/api/characteristics", []));
    expect(() => shown(env(dir), { task: "propose-ratings", element: API })).toThrow(/list of characteristics is empty/);
  });
});

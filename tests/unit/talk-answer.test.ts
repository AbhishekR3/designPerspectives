/** The answer of a round of "Talk it through" (Wave 20): what dp takes, which questions a person gets, what is left out or held back, and the round as Markdown. No LLM. */

import { describe, expect, it } from "vitest";
import type { CiteIndex } from "../../src/assistant/citations.js";
import { askedOf, MAX_QUESTIONS, readTalk, sameWords, talkLeftOut, talkMarkdown, type AnswerQuestion } from "../../src/assistant/talkAnswer.js";
import { because, env, run, shown } from "./bmoReviewFixture.js";

const why = (text = "A line says so.", ...refs: string[]) => because(text, ...refs);
const ask = (text: string, more: Record<string, unknown> = {}) => ({ text, kind: "text", options: [], why: why(), ...more });
const read = (questions: unknown[], statements: unknown[] = []) => readTalk({ statements, questions });

describe("reading the answer", () => {
  it("takes the shape of the schema, and forgives what costs nobody anything", () => {
    const a = read([
      ask("Why two queues?", { kind: "choice", options: [" One is old ", "Both are used"] }),
      { text: "Who runs it?" },
      ask("When?", { kind: undefined, options: null, why: null, about: null }),
    ]);
    expect(a.errors).toEqual([]);
    expect(a.questions.map((q) => [q.text, q.kind, q.options, q.about])).toEqual([
      ["Why two queues?", "choice", ["One is old", "Both are used"], ""],
      ["Who runs it?", "text", [], ""],
      ["When?", "text", [], ""],
    ]);
    expect(a.questions[1]!.why).toEqual({ text: "", cites: [] });
  });

  it("leaves out an option that is there twice, an empty one and one that the page always has; one option alone is no choice", () => {
    const options = ["Yes", "yes.", "", "Other", "I don't know", "I do not know", "No"];
    expect(read([ask("Is it?", { kind: "choice", options })]).questions[0]).toMatchObject({ kind: "choice", options: ["Yes", "No"] });
    expect(read([ask("Is it?", { kind: "choice", options: ["Yes", "Other"] })]).questions[0]).toMatchObject({ kind: "text", options: [] });
    // Options that differ in their signs only are not the same.
    expect(read([ask("How many?", { kind: "choice", options: ["< 5", "> 5"] })]).questions[0]!.options).toEqual(["< 5", "> 5"]);
    // Options of a question that takes text are no error, and not shown.
    expect(read([ask("Is it?", { options: ["Yes", "No"] })]).questions[0]).toMatchObject({ kind: "text", options: [] });
  });

  it("takes more questions than were asked for, up to 40", () => {
    const many = (n: number) => Array.from({ length: n }, (_, i) => ask(`Question ${i}?`));
    expect(read(many(MAX_QUESTIONS)).errors).toEqual([]);
    expect(read(many(MAX_QUESTIONS + 1)).errors).toHaveLength(1);
  });

  it("says where a wrong answer is wrong: a missing list, an unknown field, a wrong type, a text that is too long, a kind of cite that is none", () => {
    const at = (v: unknown) => readTalk(v).errors.map((e) => e.pointer);
    expect(at([])).toEqual([""]);
    expect(at({ statements: [] })).toEqual(["/questions"]);
    expect(at({ statements: [], questions: [], unknowns: [] })).toEqual(["/unknowns"]);
    expect(at({ statements: [], questions: [ask("Q?", { kind: "number" })] })).toEqual(["/questions/0/kind"]);
    expect(at({ statements: [], questions: [ask("x".repeat(501))] })).toEqual(["/questions/0/text"]);
    expect(at({ statements: [], questions: [ask("")] })).toEqual(["/questions/0/text"]);
    expect(at({ statements: [], questions: [ask("Q?", { kind: "choice", options: ["x".repeat(201), "y"] })] })).toEqual(["/questions/0/options/0"]);
    expect(at({ statements: [], questions: [ask("Q?", { why: { text: "Because.", cites: [{ kind: "told", ref: "1" }] } })] })).toEqual(["/questions/0/why/cites/0/kind"]);
  });
});

describe("the questions a person gets", () => {
  const index: CiteIndex = {
    objects: new Map([["api", { name: "API", kind: "container", text: 'container api "API"' }]]),
    notes: new Map(),
    files: [],
    decisions: new Map(),
    facts: new Map(),
    names: [{ text: "API", ref: "model:api", exactCase: true }],
    numbers: new Set(),
  };
  const q = (text: string, reason: AnswerQuestion["why"] = { text: "", cites: [] }, about = ""): AnswerQuestion => ({ text, kind: "text", options: [], why: reason, about });
  const asked = (questions: AnswerQuestion[], cap = 3, before: string[] = []) => askedOf(questions, index, { cap, before, template: "talk-container@1" });

  it("numbers them, and says of each whether what prompted it is in the material", () => {
    const a = asked([q("Cited?", why("The API says so.", "api"), "api"), q("No reason?"), q("General?", why("It is often so."), "nowhere")]);
    expect(a.questions.map((x) => [x.n, x.text, x.evidence])).toEqual([
      [1, "Cited?", "cited"],
      [2, "No reason?", "none"],
      [3, "General?", "none"],
    ]);
    expect(a.questions[0]!.about).toEqual({ id: "api", name: "API" });
    // An ID that is not in the material is dropped, and the question stays.
    expect(a.questions[2]).not.toHaveProperty("about");
    expect(a.leftOut).toEqual({ over: 0, repeated: 0 });
  });

  it("knows which file a question or an option names, by its base name alone too", () => {
    const file = "src/payments/PaymentClient.java";
    const names = [
      { text: file, ref: `file:${file}`, exactCase: true },
      { text: "PaymentClient.java", ref: `file:${file}`, exactCase: true },
      { text: "API", ref: "model:api", exactCase: true },
    ];
    const list = [q("Why does PaymentClient.java retry?"), { ...q("What retries?"), kind: "choice" as const, options: ["The API", "PaymentClient.java"] }, q("Who runs the API?")];
    expect(askedOf(list, { ...index, names }, { cap: 3, before: [], template: "talk-container@1" }).questions.map((x) => x.names)).toEqual([[file], [file], undefined]);
  });

  it("holds back a question whose reason cites what was not sent; it takes no place and comes after the others", () => {
    const a = asked([q("Forged?", why("The vault says so.", "vault")), q("One?"), q("Two?")], 2);
    expect(a.questions.map((x) => [x.n, x.text])).toEqual([
      [1, "One?"],
      [2, "Two?"],
    ]);
    expect(a.heldBack.map((x) => [x.n, x.text, x.why?.status])).toEqual([[3, "Forged?", "bad-cite"]]);
    expect(talkLeftOut(a)).toEqual(["1 question is held back: the reason that BMO gives for it is not in what dp sent."]);
  });

  it("never asks again what was asked before, whatever its signs and capitals; what is over the number is left out and counted, and one that stands twice in the answer is one question", () => {
    const a = asked([q("Who runs the API?"), q("who runs the API"), q("Why two queues?"), q("One?"), q("Two?"), q("Three?")], 2, ["Why two queues"]);
    expect(a.questions.map((x) => x.text)).toEqual(["Who runs the API?", "One?"]);
    expect(a.leftOut).toEqual({ over: 2, repeated: 1 });
    expect(talkLeftOut(a)).toEqual(["1 question was asked before and left out.", "2 questions were over the number asked for and left out."]);
    expect(asked([q("One?"), q("one"), q("Two?"), q("Two?")], 1).leftOut).toEqual({ over: 1, repeated: 0 });
    expect(sameWords("Écrit-il  à 9h ?")).toBe(sameWords("ÉCRIT IL à 9H"));
    expect(sameWords("？！")).toBe("");
  });

  it("tells two questions apart by their numbers, and takes a good question whose twin it held back", () => {
    const differ: [string, string][] = [
      ["Is it version 1.5?", "Is it version 15?"],
      ["Does it take 1-2 days?", "Does it take 12 days?"],
      ["Is it 10:30?", "Is it 1030?"],
      ["Is 1,000 the limit?", "Is 1000 the limit?"],
    ];
    for (const [a, b] of differ) expect(sameWords(a), a).not.toBe(sameWords(b));
    expect(sameWords("Isn't it paid?")).toBe(sameWords("isnt it paid"));
    const a = asked([q("Is it paid?", why("The vault says so.", "vault")), q("Is it paid?", why("The API says so.", "api"))]);
    expect([a.questions.map((x) => x.text), a.heldBack.map((x) => x.text), a.leftOut.repeated]).toEqual([["Is it paid?"], ["Is it paid?"], 0]);
  });
});

describe("a round, from the prompt to the answer", () => {
  const PAY = "payments-service";
  const answer = (questions: unknown[], statements: unknown[] = [because("The Payments Service publishes what became of a payment.", PAY)]) => JSON.stringify({ statements, questions });

  it("gives cited statements and questions, asks for the number dp planned, and stores nothing", async () => {
    const e = env();
    const { pv } = shown(e, { task: "talk", element: PAY });
    expect(pv.template).toBe("talk-container@1");
    expect(pv.user).toContain("Ask at most 3 questions.");
    const many = ["Why?", "Who?", "When?", "Where?"].map((text) => ask(text, { why: why("It is not said.") }));
    const { result } = await run(e, { task: "talk", element: PAY }, answer(many));
    expect(result.answer.shown.map((s) => s.status)).toEqual(["cited"]);
    expect(result.asked?.questions).toHaveLength(3);
    expect(result.asked?.leftOut).toEqual({ over: 1, repeated: 0 });
    expect(result.answer.unknowns).toEqual([]);
  });

  it("writes the round as Markdown, one line for each thing, with the marks it is given", async () => {
    const { result } = await run(
      env(),
      { task: "talk", element: PAY },
      answer([
        ask("Which one\nis right?", { kind: "choice", options: ["The first", "The second"], why: why("The Payments Service has both.", PAY) }),
        ask("Who asks?", { why: { text: "", cites: [] } }),
      ]),
    );
    expect(talkMarkdown(result.asked!, result.answer, (s) => (s.cites.length ? " [mark]" : ""))).toBe(
      [
        "- The Payments Service publishes what became of a payment. [mark]",
        "",
        "Questions:",
        "",
        "1. Which one is right?",
        "   - The first",
        "   - The second",
        "   Why: The Payments Service has both. [mark]",
        "2. Who asks?",
        "   Why: BMO does not say. (no evidence given)",
      ].join("\n"),
    );
  });

  it("refuses an answer that says nothing, and one that is no JSON", async () => {
    await expect(run(env(), { task: "talk", element: PAY }, answer([], []))).rejects.toMatchObject({ errors: [{ message: "The answer is empty." }] });
    await expect(run(env(), { task: "talk", element: PAY }, "Here is what I see.")).rejects.toMatchObject({ errors: [{ message: expect.stringMatching(/"questions"/) }] });
  });
});

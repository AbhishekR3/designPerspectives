/** The demo's example replies (demo/bmo-example/) still match the demo prompts and are checked as good answers: every statement cited, none held back. The two rounds of the talk go the way of the page, with the steps and the words that the example's README gives the reader. */

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { REVIEW_LIST } from "../../src/core/designReview.js";
import type { BmoReviewRow, BmoStatement, BmoTalk, BmoTalkQuestion, BmoTalkRound } from "../../src/shared/types.js";
import { client, demoDir, ok, type Client } from "./helpers.js";
import type { Step } from "./talkFixture.js";

const EXAMPLE = path.resolve(import.meta.dirname, "../../demo/bmo-example");
const read = (f: string) => fs.readFileSync(path.join(EXAMPLE, f), "utf-8");
const BODY = { task: "explain", element: "session-cache", lens: "architect" };

describe("demo/bmo-example", () => {
  it("its prompt is the one dp writes for Explain on the Session Cache, and its reply is read back with every statement cited", async () => {
    // The demo as `dp serve --demo` copies it, sample notes included (they are part of the pack).
    const c = client(demoDir({ withSampleNotes: true }));
    const pv = await ok(c.post("/api/bmo/preview", { ...BODY, route: "handoff" }));
    const offer = await ok(c.post("/api/bmo/handoff", { ...BODY, hash: pv.hash }));
    expect(offer.prompt).toBe(read("prompt.md"));
    expect(read("README.md")).toContain(offer.hash);

    const reply = read("reply.json");
    const result = await ok(c.post("/api/bmo/handoff/result", { ...BODY, reply }));
    expect(result.output).toBe("text");
    const a = result.answer;
    expect(a.heldBack).toEqual([]);
    expect(a.counts.heldBack).toBe(0);
    expect(a.shown.length).toBe(JSON.parse(reply).statements.length);
    for (const s of a.shown) {
      expect(s.status).toBe("cited");
      expect(s.cites.every((x: { ok: boolean }) => x.ok)).toBe(true);
    }
  });

  it("its review prompt is the one dp writes for dp's list on the API Application, and its reply gives every row, two of them against dp's own check", async () => {
    const c = client(demoDir({ withSampleNotes: true }));
    const body = { task: "antipattern-review", element: "api-application", entries: REVIEW_LIST.map((p) => `list:${p.key}`) };
    const pv = await ok(c.post("/api/bmo/preview", { ...body, route: "handoff" }));
    const offer = await ok(c.post("/api/bmo/handoff", { ...body, hash: pv.hash }));
    expect(offer.prompt).toBe(read("review-prompt.md"));
    expect(read("README.md")).toContain(offer.hash);

    const result = await ok(c.post("/api/bmo/handoff/result", { ...body, reply: read("review-reply.json") }));
    const { answer, review } = result;
    expect(answer.heldBack).toEqual([]);
    for (const s of answer.shown) expect(s.cites.every((x: { ok: boolean }) => x.ok)).toBe(true);
    expect(review.ignored).toEqual([]);
    const rows = review.rows as BmoReviewRow[];
    expect(rows).toHaveLength(REVIEW_LIST.length);
    expect(rows.filter((r) => !r.ok)).toEqual([]);
    expect(new Set(rows.map((r) => r.verdict))).toEqual(new Set(["present", "possible", "not-found", "cannot-tell"]));
    expect(rows.some((r) => r.remedy !== undefined)).toBe(true);
    expect(rows.flatMap((r) => (r.disagreement ? [r.from.id] : []))).toEqual(["loop", "outside-reach"]);
  });

  describe("the talk", () => {
    const [SYSTEM, SERVICE] = ["internet-banking-system", "payments-service"];
    const does = async (c: Client, step: Step): Promise<BmoTalk> => {
      const { rev } = await ok(c.get("/api/bmo/talk"));
      return ok(c.patch("/api/bmo/talk", { ...step, rev }));
    };
    const roundIn = (t: BmoTalk, id: string): BmoTalkRound => t.rounds.find((r) => r.id === id)!;
    /** Press "Ask BMO about this part" and "Write the files" in the round of a part: what the person's own agent gets, and what reads its reply. */
    async function write(c: Client, id: string) {
      const t = await does(c, { do: "open", round: id });
      const body = { task: "talk", conversation: t.conversation, turn: roundIn(t, id).turns.at(-1)!.n };
      const pv = await ok(c.post("/api/bmo/preview", { ...body, route: "handoff" }));
      const offer = await ok(c.post("/api/bmo/handoff", { ...body, hash: pv.hash }));
      const paste = async (reply: string): Promise<BmoTalkRound> => {
        const r = await ok(c.post("/api/bmo/handoff/result", { ...body, reply }));
        expect(r.conversation).toEqual({ stored: true, conversation: body.conversation, turn: body.turn });
        return roundIn(await ok(c.get("/api/bmo/talk")), id);
      };
      return { cap: roundIn(t, id).cap, offer, paste };
    }
    const holds = (s: BmoStatement): boolean => s.status === "cited" && s.cites.every((x) => x.ok);
    const kinds = (list: BmoTalkQuestion[]) => list.map((q) => [q.kind, q.evidence, q.about?.id]);
    /** A step of the README, from its number to the next one: what a reader has in front of them. */
    const step = (n: number): string => {
      const [, talk] = read("README.md").split("\n## Talk it through\n");
      return new RegExp(`^${n}\\. [\\s\\S]*?(?=^(?:${n + 1}\\. |\\S(?!\\. )))`, "m").exec(talk!)![0];
    };
    /** Go through the first round as step 4 says, and take the words from there. */
    async function first(c: Client): Promise<{ round: BmoTalkRound; typed: string; picked: string }> {
      const round = await (await write(c, SYSTEM)).paste(read("talk-1-reply.json"));
      const typed = /```text\n([\s\S]*?)\n\s*```/.exec(step(4))![1]!.trim();
      const picked = /choose \*\*(.+?)\*\*/.exec(step(4))![1]!;
      await does(c, { do: "keep", turn: 1, statement: 0, keep: true });
      await does(c, { do: "reply", turn: 1, question: 1, reply: { text: typed } });
      await does(c, { do: "reply", turn: 1, question: 2, reply: { choice: picked } });
      await does(c, { do: "reply", turn: 1, question: 3, reply: { unknown: true } });
      await does(c, { do: "reply", turn: 1, question: 4, reply: { skip: true } });
      return { round, typed, picked };
    }

    it("its first round is the prompt dp writes, and the reply asks four questions, one of them with no evidence, and one that dp holds back", async () => {
      const c = client(demoDir({ withSampleNotes: true }));
      const { offer, paste, cap } = await write(c, SYSTEM);
      expect(offer.prompt).toBe(read("talk-1-prompt.md"));
      expect(read("README.md")).toContain(offer.hash);

      const turn = (await paste(read("talk-1-reply.json"))).turns[0]!;
      const { answer, asked } = turn;
      expect(answer!.heldBack).toEqual([]);
      expect(answer!.shown).toHaveLength(7);
      expect(answer!.shown.filter((s) => !holds(s))).toEqual([]);
      expect(kinds(asked!.questions)).toEqual([
        ["text", "cited", SERVICE],
        ["choice", "cited", "session-cache"],
        ["text", "cited", "statement-job"],
        ["text", "none", "statement-store"],
      ]);
      expect(asked!.questions.filter((q) => q.evidence === "cited" && !holds(q.why!))).toEqual([]);
      expect(asked!.heldBack.map((q) => q.text)).toEqual(["The API Gateway runs as one instance. What do customers see when it stops?"]);
      expect(asked!.leftOut).toEqual({ over: 0, repeated: 0 });
      expect(asked!.questions.length + asked!.heldBack.length).toBeLessThanOrEqual(cap);
    });

    it("its second round is the prompt of who follows the README, and the reply builds on what they typed and asks nothing twice", async () => {
      const c = client(demoDir({ withSampleNotes: true }));
      const { round, typed, picked } = await first(c);
      const { offer, paste, cap } = await write(c, SERVICE);
      expect(offer.prompt).toBe(read("talk-2-prompt.md"));
      expect(read("README.md")).toContain(offer.hash);
      expect(offer.prompt).toContain(`The person said: ${JSON.stringify(typed)}`);
      expect(offer.prompt).toContain(`The person chose: ${JSON.stringify(picked)}`);

      const { answer, asked } = (await paste(read("talk-2-reply.json"))).turns[0]!;
      expect(answer!.heldBack).toEqual([]);
      expect(answer!.shown).toHaveLength(6);
      expect(answer!.shown.filter((s) => !holds(s))).toEqual([]);
      expect(kinds(asked!.questions)).toEqual([
        ["choice", "cited", SERVICE],
        ["text", "cited", "payment-orchestrator"],
        ["choice", "cited", "fraud-check-client"],
      ]);
      expect(asked!.questions.filter((q) => !holds(q.why!))).toEqual([]);
      expect(asked).toMatchObject({ heldBack: [], leftOut: { over: 0, repeated: 0 } });
      expect(asked!.questions.length).toBeLessThanOrEqual(cap);
      expect(asked!.questions[0]!.text).toMatch(/^You said that operations enters the payments/);
      expect(typed).toContain("operations team enters the payment by hand");
      const before = round.turns[0]!.asked!.questions.map((q) => q.text);
      expect(asked!.questions.filter((q) => before.includes(q.text))).toEqual([]);
    });

    it("its second reply is read also when the reader answered in another way, which makes another prompt", async () => {
      const c = client(demoDir({ withSampleNotes: true }));
      await (await write(c, SYSTEM)).paste(read("talk-1-reply.json"));
      await does(c, { do: "reply", turn: 1, question: 1, reply: { text: "They wait until the morning." } });
      const { offer, paste } = await write(c, SERVICE);
      expect(offer.prompt).not.toBe(read("talk-2-prompt.md"));
      expect((await paste(read("talk-2-reply.json"))).turns[0]!.asked!.questions).toHaveLength(3);
    });
  });
});

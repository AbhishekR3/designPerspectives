/** System Testing's page words and rules (Wave 29): who did what, which rows the run log draws, and what the BMO sheet says of a call. */
import { describe, expect, test } from "vitest";
import { actLines, callNews, lastActText, noBodyText, testButtonTitle, type FollowedCalls } from "../../ui/src/testing/callText.js";
import { newerState } from "../../ui/src/testing/newerState.js";
import { runRows } from "../../ui/src/testing/runRows.js";
import { answerHeading, answersAtRisk, callOffers, folderWarning, isCallRefusal, loseAnswers, partKey } from "../../ui/src/common/bmoCallText.js";
import { CALL_GONE, CALL_LINE_GONE, CALL_MAIN_ONLY, CALL_NOT_HERE } from "../../src/assistant/observedCall.js";
import { chipLabel } from "../../ui/src/common/bmoChatText.js";
import type { BmoCheckedCite, TestCall, TestCallAct, TestingState } from "../../src/shared/types.js";

const act = (does: TestCallAct["do"], over: Partial<TestCallAct> = {}): TestCallAct => ({ do: does, at: 0, ...over });

describe("who did what with a call", () => {
  test("names the person for each act, and who set the breakpoint", () => {
    const acts = [act("paused", { by: "Anna", breakpoint: true }), act("changed", { by: "Ben" }), act("released", { by: "Ben" })];
    expect(actLines({ acts, edited: true })).toEqual(["Paused by a breakpoint Anna set", "Changed by Ben", "Released by Ben"]);
    expect(actLines({ acts: [act("paused", { by: "Anna" }), act("answered", { by: "Ben" }), act("dropped", { by: "Ben" }), act("resent", { by: "Ben" })], edited: true })).toEqual([
      "Paused by Anna",
      "Answered by hand by Ben",
      "Dropped by Ben",
      "Sent again by Ben",
    ]);
  });

  test("with sign-in off says only what the state does not", () => {
    expect(actLines({ acts: [act("paused"), act("released")], edited: false })).toEqual([]);
    expect(actLines({ acts: [act("paused", { breakpoint: true }), act("released")], edited: true })).toEqual(["Paused by a breakpoint", "Changed"]);
    expect(lastActText({ acts: [act("changed"), act("released")] })).toBeNull();
  });

  test("a call answered by hand is not called changed as well", () => {
    expect(actLines({ acts: [act("paused"), act("answered")], edited: true })).toEqual([]);
    expect(actLines({ acts: [act("answered", { by: "Ben" })], edited: true })).toEqual(["Answered by hand by Ben"]);
  });

  test("the row of the run log takes the last act with a name", () => {
    expect(lastActText({ acts: [act("paused", { by: "Anna" }), act("released", { by: "Ben" })] })).toBe("Released by Ben");
  });
});

describe("a message with no body to show", () => {
  const PASSED = "The body was passed through, so dP does not have it.";

  test("says which of the two was passed through, by the notes of the server (testSession.ts)", () => {
    for (const [note, request, reply] of [
      [undefined, "No body.", "No body."],
      ["request body over 1 MB: passed through without pausing", PASSED, "No body."],
      ["not paused: a compressed request body is passed through", PASSED, "No body."],
      ["reply body over 1 MB: passed through without pausing", "No body.", PASSED],
      ["the reply was not paused: an event stream is passed through", "No body.", PASSED],
      ["not paused: a browser's preflight request is passed through", "No body.", "No body."],
      ["not paused: paused-call limit reached (1)", "No body.", "No body."],
    ] as const) {
      expect(noBodyText("request", note)).toBe(request);
      expect(noBodyText("reply", note)).toBe(reply);
    }
  });
});

describe("what a screen reader is told of the run log", () => {
  const call = (seq: number, state: TestCall["state"], status: number | null = null) => ({ id: `c${seq}`, seq, state, status, method: "POST", path: "/api/pay?card=4242" }) as TestCall;
  /** One look after the other, as the page takes them. */
  const looks = (...all: TestCall[][]) => {
    let followed: FollowedCalls = new Map();
    return all.map((calls) => {
      const news = callNews(followed, calls);
      followed = news.followed;
      return news.said;
    });
  };

  test("says each change of a paused call once, without its query", () => {
    expect(looks([call(1, "held-request")], [call(1, "held-request")], [call(1, "forwarded")], [call(1, "held-response")], [call(1, "done", 200)], [call(1, "done", 200)])).toEqual([
      "Call #1 is paused: POST /api/pay.",
      "",
      "Call #1 goes on.",
      "Call #1 is paused at reply: POST /api/pay.",
      "Call #1: done, 200.",
      "",
    ]);
    expect(looks([call(1, "held-request")], [call(1, "dropped")])[1]).toBe("Call #1: dropped.");
    expect(looks([call(1, "held-request")], [call(1, "replied", 503)])[1]).toBe("Call #1: answered by hand, 503.");
  });

  test("says nothing of a call that nobody paused, and only a count when many change at once", () => {
    expect(looks([call(1, "forwarded")], [call(1, "done", 200), call(2, "failed")])).toEqual(["", ""]);
    const many = [1, 2, 3, 4].map((n) => call(n, "held-request"));
    expect(looks(many, [...many.slice(1), call(1, "done", 200)])).toEqual(["4 calls changed. Paused now: 4.", "Call #1: done, 200."]);
  });
});

describe("which state the page keeps", () => {
  const at = (version: number) => ({ version }) as TestingState;

  test("the newer one, whichever answer comes last", () => {
    expect(newerState(null, at(3), -1)).toEqual(at(3));
    const now = at(8);
    // Asked at 5, and while its answer was on its way the poll brought 8.
    expect(newerState(now, at(6), 5)).toBe(now);
    expect(newerState(now, at(8), 5)).toBe(now);
    expect(newerState(now, at(9), 8)).toEqual(at(9));
  });

  test("the lower one when the server counts again from the start", () => {
    expect(newerState(at(40), at(2), 40)).toEqual(at(2));
    // Asked of the old server at 40, and both answers are of the new one: the newer of the two again.
    const now = at(3);
    expect(newerState(now, at(2), 40)).toBe(now);
  });
});

describe("the rows of the run log", () => {
  const calls = Array.from({ length: 250 }, (_, i) => ({ id: `c${i}`, seq: i, state: i === 3 ? "held-request" : "done" }) as TestCall);

  test("draws the paused ones first and the newest 100 of the others", () => {
    const { rows, older } = runRows(calls, 100, null);
    expect(rows.map((c) => c.id).slice(0, 3)).toEqual(["c3", "c249", "c248"]);
    expect(rows).toHaveLength(101);
    expect(older).toBe(149);
  });

  test("draws a selected older call too, once", () => {
    const { rows, older } = runRows(calls, 100, "c0");
    expect(rows.at(-1)!.id).toBe("c0");
    expect(older).toBe(148);
    expect(runRows(calls, 100, "c249").rows).toHaveLength(101);
  });
});

describe("what is said of System Testing and of a call sent to BMO", () => {
  test("the Test button says what a person without the permission gets", () => {
    expect(testButtonTitle({ available: true, canPause: false, readOnly: false })).toBe(
      "System testing: show a trace on the diagram. Your role cannot pause calls. That needs the permission “Open intercept points; pause, change, answer or resend calls”.",
    );
    expect(testButtonTitle({ available: true, canPause: false, readOnly: true })).toContain("read-only server");
  });

  test("offers pieces or no bodies only for a prompt that is too large, and not what was asked already", () => {
    const call = { part: null, pieces: 3, cut: "0123456789ab", withoutBodies: true, folder: null };
    expect(callOffers(call, undefined, false)).toEqual({ first: null, withoutBodies: false });
    expect(callOffers(call, undefined, true)).toEqual({ first: { n: 1, of: 3, cut: "0123456789ab" }, withoutBodies: true });
    expect(callOffers(call, { n: 1, of: 3 }, true).first).toBeNull();
    expect(callOffers(call, "no-bodies", true).withoutBodies).toBe(false);
  });

  test("warns of the file in words for each route", () => {
    expect(folderWarning(false).after).toContain("when the answer is read");
    expect(folderWarning(true).after).toContain("when the run ends");
  });

  test("a cite of a call reads as its message and lines", () => {
    const cite = (ref: string, lines?: string) => chipLabel({ kind: "call" as BmoCheckedCite["kind"], ref, lines, ok: true });
    expect(cite("request")).toBe("[Request]");
    expect(cite("reply", "3-5")).toBe("[Reply, lines 3-5]");
    expect(cite("request", "2")).toBe("[Request, line 2]");
  });
});

describe("answers about a call", () => {
  test("are filed and named by what was asked for", () => {
    expect([partKey(undefined), partKey("no-bodies"), partKey({ n: 2, of: 3 })]).toEqual(["whole", "no-bodies", "2/3"]);
    // The same number in another cutting is another piece.
    expect(partKey({ n: 2, of: 3, cut: "aaaaaaaaaaaa" })).not.toBe(partKey({ n: 2, of: 3, cut: "bbbbbbbbbbbb" }));
    expect([answerHeading(undefined), answerHeading("no-bodies"), answerHeading({ n: 2, of: 3 })]).toEqual(["Answer about the whole call", "Answer without the bodies", "Answer to piece 2 of 3"]);
  });

  test("are asked about before they go, when more than the one being read would be lost", () => {
    expect(answersAtRisk([])).toBe(false);
    expect(answersAtRisk([undefined])).toBe(false);
    expect(answersAtRisk(["no-bodies"])).toBe(false);
    expect(answersAtRisk([{ n: 1, of: 2 }])).toBe(true);
    expect(answersAtRisk([undefined, "no-bodies"])).toBe(true);
    expect(loseAnswers().title).toBe("Close and lose the answers?");
    expect(loseAnswers("src/a.ts").message).toContain("when you go to src/a.ts");
  });

  test("a refusal about the call itself is known from the server's words, and a refusal about the settings is not", () => {
    for (const text of [CALL_NOT_HERE, CALL_GONE, CALL_MAIN_ONLY, CALL_LINE_GONE]) expect(isCallRefusal(text), text).toBe(true);
    expect(isCallRefusal("LLM use is off in the BMO settings.")).toBe(false);
  });
});

/** System Testing's page words and rules (Wave 29): who did what, which rows the run log draws, and what the BMO sheet says of a call. */
import { describe, expect, test } from "vitest";
import { actLines, lastActText, testButtonTitle } from "../../ui/src/testing/callText.js";
import { newerState } from "../../ui/src/testing/newerState.js";
import { runRows } from "../../ui/src/testing/runRows.js";
import { callOffers, folderWarning } from "../../ui/src/common/bmoCallText.js";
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
    expect(testButtonTitle({ available: true, canPause: false, readOnly: false })).toBe("System testing: show a trace on the diagram. Pausing calls needs the permission testing.");
    expect(testButtonTitle({ available: true, canPause: false, readOnly: true })).toContain("read-only server");
  });

  test("offers pieces or no bodies only for a prompt that is too large, and not what was asked already", () => {
    const call = { part: null, pieces: 3, withoutBodies: true, folder: null };
    expect(callOffers(call, undefined, false)).toEqual({ pieces: null, withoutBodies: false });
    expect(callOffers(call, undefined, true)).toEqual({ pieces: 3, withoutBodies: true });
    expect(callOffers(call, { n: 1, of: 3 }, true).pieces).toBeNull();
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

/** What the guided import does after a save (COD-17, ui/src/pages/interviewSave.ts): it goes on only from the view that saved, a move pressed meanwhile waits and wins, and a refused save keeps the person where they are. */

import { describe, expect, it } from "vitest";
import { heldMoves, runSave, type SaveSteps } from "../../ui/src/pages/interviewSave.js";

/** A save that ends when the test says so, and what it did, in order. */
function setup(over: Partial<SaveSteps<string, string>> = {}) {
  const moves = heldMoves();
  const log: string[] = [];
  let end!: (r: { ok: true; value: string } | { ok: false; failed: string }) => void;
  const answer = new Promise<Parameters<typeof end>[0]>((resolve) => (end = resolve));
  const steps: SaveSteps<string, string> = {
    send: () => answer,
    stored: (v) => log.push(`stored ${v}`),
    here: () => true,
    settle: () => (log.push("settle"), true),
    next: (v) => log.push(`next ${v}`),
    refused: (f) => log.push(`refused ${f}`),
    asking: () => false,
    ...over,
  };
  return { moves, log, end, done: runSave(moves, steps) };
}

describe("after a save", () => {
  it("the view takes it in first, then it goes on", async () => {
    const t = setup();
    t.end({ ok: true, value: "A" });
    expect(await t.done).toBe(true);
    expect(t.log).toEqual(["stored A", "settle", "next A"]);
  });

  it("does not go on from a view that is gone, but what was stored is told", async () => {
    const t = setup({ here: () => false });
    t.end({ ok: true, value: "A" });
    expect(await t.done).toBe(true);
    expect(t.log).toEqual(["stored A"]);
  });

  it("does not go on while the view holds text typed after the press, or over an open dialog", async () => {
    const typed = setup({ settle: () => false });
    typed.end({ ok: true, value: "A" });
    await typed.done;
    expect(typed.log).toEqual(["stored A"]);
    const asked = setup({ asking: () => true });
    asked.end({ ok: true, value: "A" });
    await asked.done;
    expect(asked.log).toEqual(["stored A", "settle"]);
  });

  it("a move pressed meanwhile waits until the view has taken the save in, and is made instead of going on; the last one wins", async () => {
    const t = setup();
    expect(
      t.moves.hold(
        () => t.log.push("first"),
        () => t.log.push("first dropped"),
      ),
    ).toBe(true);
    t.moves.hold(() => t.log.push("second"));
    expect(t.log).toEqual(["first dropped"]);
    t.end({ ok: true, value: "A" });
    await t.done;
    expect(t.log).toEqual(["first dropped", "stored A", "settle", "second"]);
  });

  it("a held move is made in the view on screen, whichever that is", async () => {
    const t = setup({ here: () => false });
    t.moves.hold(() => t.log.push("held"));
    t.end({ ok: true, value: "A" });
    await t.done;
    expect(t.log).toEqual(["stored A", "held"]);
  });

  it("a refused save makes no move, and says why only where it was pressed", async () => {
    const t = setup();
    t.moves.hold(
      () => t.log.push("held"),
      () => t.log.push("dropped"),
    );
    t.end({ ok: false, failed: "no" });
    expect(await t.done).toBe(false);
    expect(t.log).toEqual(["dropped", "refused no"]);
    const gone = setup({ here: () => false });
    gone.end({ ok: false, failed: "no" });
    await gone.done;
    expect(gone.log).toEqual([]);
  });

  it("holds nothing without a save, and runs one save at a time", async () => {
    const moves = heldMoves();
    expect(moves.hold(() => undefined)).toBe(false);
    const t = setup();
    let sent = 0;
    const again = await runSave(t.moves, {
      send: () => (sent++, Promise.resolve({ ok: true as const, value: "B" })),
      stored: () => undefined,
      here: () => true,
      settle: () => true,
      next: () => undefined,
      refused: () => undefined,
      asking: () => false,
    });
    expect([again, sent]).toEqual([false, 0]);
    t.end({ ok: true, value: "A" });
    await t.done;
    // The next move is made at once again.
    expect(t.moves.hold(() => undefined)).toBe(false);
  });
});

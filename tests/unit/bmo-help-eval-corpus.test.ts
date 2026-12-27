/** The help evaluation cases are built from the frozen demo/bmo-eval/help-corpus.json, never from the live docs: with the live corpus unreadable they build and score the same. */

import fs from "node:fs";
import path from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";

const live = vi.hoisted(() => ({ calls: 0 }));
vi.mock("../../src/assistant/help.js", async (orig) => ({
  ...(await orig<typeof import("../../src/assistant/help.js")>()),
  loadCorpus: () => {
    live.calls++;
    throw new Error("the evaluation must not read the live docs");
  },
  buildRepoCorpus: () => {
    live.calls++;
    throw new Error("the evaluation must not read the live docs");
  },
}));

import { buildCases, CASES_DIR, HELP_CORPUS_FILE, helpCorpusJson, loadCases, loadEvalHelpCorpus, makeFixture } from "../../src/assistant/eval.js";

const DEST = { provider: null, model: null, host: null };

describe("the frozen help corpus of the evaluation", () => {
  const fx = makeFixture();
  afterAll(() => fx.dispose());

  it("is stable JSON that round-trips, and the help cases build from it without touching the live docs", async () => {
    const text = fs.readFileSync(path.join(CASES_DIR, HELP_CORPUS_FILE), "utf-8");
    expect(helpCorpusJson(loadEvalHelpCorpus())).toBe(text);
    const { built, problems } = await buildCases(fx, loadCases(CASES_DIR, { task: "help" }), DEST);
    expect(problems).toEqual([]);
    expect(built.length).toBeGreaterThanOrEqual(3);
    expect(live.calls).toBe(0);
  });

  it("a replaced corpus changes the prompt (the cases read the corpus they are given, not the live docs)", async () => {
    const cases = loadCases(CASES_DIR, { task: "help", case: "help/llm-off" });
    const same = (await buildCases(fx, cases, DEST)).built[0]!.confirmHash;
    const frozen = loadEvalHelpCorpus();
    const other = (
      await buildCases(
        fx,
        cases,
        DEST,
        frozen.map((s) => (s.id === "README.md#bmo-the-optional-assistant" ? { ...s, text: s.text + "\nAn added line." } : s)),
      )
    ).built[0]!.confirmHash;
    expect(other).not.toBe(same);
    expect((await buildCases(fx, cases, DEST)).built[0]!.confirmHash).toBe(same);
    expect(live.calls).toBe(0);
  });
});

/** BMO's reviews at size: a prompt for a system of a model with 500 components, what 200 decisions of the large model say, and hostile text of 100,000 characters in a Compliance section, a note and an answer, each within a budget. */

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { complianceRules } from "../../src/shared/compliance.js";
import { reviewAnswer } from "../../src/assistant/fakeBackend.js";
import { REVIEW_LIST } from "../../src/core/designReview.js";
import { API, addNote, demo, env, run, shown } from "./bmoReviewFixture.js";
import { client, ok, tmpDir } from "./helpers.js";
import { SIZE_M, scaleFactor, writeLargeProject } from "./largeModel.js";

/** `ms`: many times what it takes, so that a busy machine passes and a cost that grows with the square of the size does not. */
async function within<T>(ms: number, what: string, step: () => T | Promise<T>): Promise<T> {
  const from = performance.now();
  const out = await step();
  const took = performance.now() - from;
  console.log(`TIMING ${what} ${Math.round(took)} ms`);
  expect(took, what).toBeLessThan(ms * scaleFactor);
  return out;
}

const decisionFile = (n: number, compliance: string): string =>
  [
    "---",
    "status: accepted",
    "kind: choice",
    "date: 2026-01-02",
    "---",
    "",
    `# Decision ${n}`,
    "",
    "## Context",
    "",
    "Why.",
    "",
    "## Decision",
    "",
    "So.",
    "",
    "## Compliance",
    "",
    compliance,
    "",
  ].join("\n");

function writeDecisions(dir: string, count: number, compliance: string): void {
  const folder = path.join(dir, "architecture", "decisions");
  fs.mkdirSync(folder, { recursive: true });
  for (let n = 1; n <= count; n++) fs.writeFileSync(path.join(folder, `${String(n).padStart(4, "0")}-d.md`), decisionFile(n, compliance));
}

/** Five systems of ten containers with ten components each: half a system of `SIZE_M`. */
const HALF = { people: 5, systems: 5, containersPerSystem: 10, componentsPerContainer: 10, relationships: 1000 };

function large(options = HALF) {
  const dir = tmpDir();
  writeLargeProject(dir, options);
  const e = env(dir);
  return { e, system: e.project.workspace.model.softwareSystems[0]!.id };
}

describe("a large model", () => {
  // Measured: about 350 ms each.
  it("plans a review of one of its systems", async () => {
    const { e, system } = large();
    for (const body of [
      { task: "antipattern-review", element: system, entries: ["list:loop", "list:no-clear-job"] },
      { task: "propose-ratings", element: system },
    ]) {
      const { pv } = await within(5_000, `${body.task} of a system`, () => shown(e, body));
      expect(pv.user).toContain('name="manifest"');
    }
  });

  // A review puts a whole system in one item of the pack, so nothing may cost the number of its IDs times its length: with that,
  // this one ran out of memory. Measured: about 600 ms.
  it("plans a review of a system with 5,000 lines", async () => {
    const { e, system } = large(SIZE_M);
    await within(6_000, "propose-ratings of a system with 5,000 lines", () => shown(e, { task: "propose-ratings", element: system }));
  });

  // Measured: about 150 ms.
  it("says what 200 decisions that name rules come to", async () => {
    const dir = tmpDir();
    writeLargeProject(dir, SIZE_M);
    writeDecisions(dir, 200, "Keep `structure/cycle`, `structure/god-component` and `structure/no-decision`.");
    const c = client(dir);
    const r = await within(3_000, "200 decisions against the large model", () => ok(c.get("/api/decisions/compliance")));
    expect(r.decisions).toHaveLength(200);
  });
});

const HOSTILE: [string, string][] = [
  ["spaces", " ".repeat(99_000) + "x"],
  ["slashes", "a/".repeat(49_000)],
  ["backticks", "`".repeat(99_000)],
  ["marks of headings", "#".repeat(99_000)],
  ["one long word", "a".repeat(99_000)],
  ["dashes and zeros", `adr${"-".repeat(50_000)}${"0".repeat(49_000)}x`],
  ["stops and spaces", ". ".repeat(49_000)],
  ["one run with a stop after each letter", "a.".repeat(49_000)],
  ["short lines", "- #\n".repeat(20_000)],
];

describe("hostile text", () => {
  it.each(HOSTILE)("of %s in a Compliance section is read in a short time", async (_name, text) => {
    await within(1_000, "complianceRules", () => complianceRules(text));
    const dir = demo();
    writeDecisions(dir, 1, text);
    const c = client(dir);
    await within(3_000, "GET /api/decisions/compliance", () => ok(c.get("/api/decisions/compliance")));
    await within(3_000, "a check-decisions prompt", () => shown(env(dir), { task: "check-decisions", element: API, decisions: ["0001"] }));
  });

  it.each(HOSTILE)("of %s in a reference note is read in a short time", async (_name, text) => {
    const dir = demo();
    await addNote(client(dir), "hostile", { signs: text.slice(0, 90_000), summary: "s" });
    await within(3_000, "a prompt with the note", () => shown(env(dir), { task: "antipattern-review", element: API, entries: ["note:hostile"] }));
  });

  it.each(HOSTILE)("of %s as an entry of an answer is read in a short time", async (_name, text) => {
    const e = env();
    const answer = reviewAnswer([{ entry: `e ${text.slice(0, 498)}`, verdict: "not-found" }]);
    await within(3_000, "a run with the entry", () => run(e, { task: "antipattern-review", element: API, entries: ["list:loop"] }, answer));
    const long = JSON.stringify({ results: [{ entry: text, verdict: "not-found" }], unknowns: [] });
    await within(3_000, "a run with a far too long entry", () => expect(run(e, { task: "antipattern-review", element: API, entries: ["list:loop"] }, long)).rejects.toThrow(/At most 500 characters/));
  });
});

describe("an answer with as many cites as it may have", () => {
  it("each with a quote that is not in the text of a large system, is checked in a short time", async () => {
    const { e, system } = large(SIZE_M);
    const wrong = { text: "The part has a loop.", cites: Array.from({ length: 8 }, (_, i) => ({ kind: "model", ref: system, quote: `not there ${i}` })) };
    const entries = REVIEW_LIST.map((p) => `list:${p.key}`);
    const answer = JSON.stringify({
      results: Array.from({ length: 20 }, (_, i) => ({ entry: entries[i] ?? "another", verdict: "present", statements: [wrong, wrong, wrong], remedy: wrong })),
      unknowns: [],
    });
    const body = { task: "antipattern-review", element: system, entries };
    const { result } = await within(6_000, "640 cites of one large text", () => run(e, body, answer));
    expect(result.review!.rows.every((row) => !row.ok)).toBe(true);
  });
});

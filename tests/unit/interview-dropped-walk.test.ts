/** Answers without a question in the import interview (COD-17), on repositories that change at random: an answer whose card is gone is listed, or an answer can bring it back; nothing is listed that one can bring back. */

import fs from "node:fs";
import { expect, it } from "vitest";
import { tmpDir } from "./helpers.js";
import { stroll } from "./interviewDroppedFixture.js";

/** Each took part in finding a fault of the list, so these stay as they are. */
const SEEDS = [1001, 1004, 1007, 1010, 4002, 4005];

it.each(SEEDS)("seed %i: twelve changes of the code, each answer looked for after each", { timeout: 120_000 }, (seed) => {
  const parent = tmpDir();
  const { steps, lost, early } = stroll(parent, seed, 12, { early: true });
  expect(steps).toBe(12);
  expect({ lost, early }).toEqual({ lost: [], early: [] });
  fs.rmSync(parent, { recursive: true, force: true });
});

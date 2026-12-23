/** The import interview answered at random (COD-17, Wave 15a): whatever a person picks and types, and whatever happens to main and the code between two drafts, every question can be answered, none is asked about nothing, and it ends in drafts that apply with no error in dp check. The walks are seeded: a failure is found again by its number. */

import { describe, expect, it } from "vitest";
import { tmpDir } from "./helpers.js";
import { modelFiles, REPOS, Walk, wander } from "./interviewWalkFixture.js";

const NAMES = Object.keys(REPOS);
/** `life`: how many edits of main by hand, changes of the code, rejected items and thrown away drafts happen on the way. */
function walk(name: string, seed: number, life: number): { problems: string[]; builds: number; answers: number; files: Record<string, string> } {
  const repo = { ...REPOS[name]! };
  const w = new Walk(tmpDir(), repo);
  const r = wander(w, repo, seed, { life });
  // An item of the checklist has an ID and a time of its own.
  const files = Object.fromEntries(Object.entries(modelFiles(w.dir)).filter(([file]) => !file.startsWith("checklist/")));
  return { ...r, files };
}

/** Two seeds for each repository, and others for the next one: with the same numbers all of them would be answered alike. */
const seedsOf = (name: string, from: number): number[] => [from, from + NAMES.length].map((n) => n + NAMES.indexOf(name));

describe("a person who answers at random", () => {
  it.each(NAMES)("reaches the end in %s", (name) => {
    for (const seed of seedsOf(name, 1)) {
      const r = walk(name, seed, 0);
      expect(r.problems, `seed ${seed}`).toEqual([]);
      expect(r.builds, `seed ${seed}`).toBeGreaterThan(0);
      // Six questions a level, and what there is to say about the project before.
      expect(r.answers, `seed ${seed}`).toBeGreaterThan(12);
    }
  });

  it.each(NAMES)("reaches it while main and the code change under them in %s", (name) => {
    for (const seed of seedsOf(name, 101)) expect(walk(name, seed, 8).problems, `seed ${seed}`).toEqual([]);
  });

  it("picks in a later list what was typed in an earlier answer", () => {
    // Without these the walks would say nothing about typed parts.
    const picks = NAMES.slice(0, 4).flatMap((name) => walk(name, seedsOf(name, 1)[0]!, 0).files["import/interview.json"]!.match(/"card:[^"#]+#[^"]+"/g) ?? []);
    expect(picks.length).toBeGreaterThan(10);
  });

  it("takes the same way twice, to the same files", () => {
    const [a, b, other] = [walk("services from one build", 5, 6), walk("services from one build", 5, 6), walk("services from one build", 6, 6)];
    expect(b).toEqual(a);
    expect(other.files).not.toEqual(a.files);
  });
});

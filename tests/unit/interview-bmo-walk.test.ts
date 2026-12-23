/** The import interview answered at random while BMO finds things and lines in every section (COD-17, Wave 15b): each draft is made, nothing is asked twice or waits for ever, and dp's own questions stay as they are. The seeds are fixed, so a failure repeats. */

import { describe, expect, it } from "vitest";
import type { BmoFound, InterviewPlan } from "../../src/import/interview.js";
import type { ImportObjectType, InterviewEnd, InterviewSection } from "../../src/shared/types.js";
import { tmpDir } from "./helpers.js";
import { between, BmoWalk, thing } from "./interviewBmoFixture.js";
import { Chance, placesOf, randomFrom, REPOS, wander, type Repo } from "./interviewWalkFixture.js";

const NAMES = ["Warehouse", "Night shift", "支払い 2", 'The "new" one', "a > b # c", "Ledger: v2", "__proto__", "toString", "~about"];
const LABELS = ["Sends parcels to", "Fragt nach", "Reads the \"list\" of"]; // prettier-ignore

/** BMO finds the same in a section each time it is looked at, as its stored answer would. */
class Busy extends BmoWalk {
  readonly #once = new Map<string, BmoFound[]>();
  constructor(
    parent: string,
    readonly repo: Repo,
    private readonly c: Chance,
  ) {
    super(parent, repo);
  }

  protected override look(base: InterviewPlan): void {
    for (const s of base.sections) if (s.state === "open" && s.level && s.id !== "c3" && !this.#once.has(s.id)) this.#once.set(s.id, this.#in(s));
    this.found = Object.fromEntries(this.#once);
  }

  #in(s: InterviewSection): BmoFound[] {
    const { c } = this;
    const { files, folders } = placesOf(this.repo);
    const things = c.some(NAMES, 1).map((name): BmoFound => {
      const type: ImportObjectType = s.id === "c1" ? c.one(["person", "system", "system"] as const) : s.id === "c2" ? "container" : "component";
      return thing(s.id, type, name, {
        ...(type === "system" && c.is(0.7) ? { external: true } : {}),
        ...(c.is(0.5) ? { description: "It does what nobody wrote down." } : {}),
        ...(c.is(0.5) ? { technology: "Go, HTTPS" } : {}),
        ...(s.id !== "c1" && c.is(0.6) ? { codePaths: c.some([...folders, ...files], 1).slice(0, 3) } : {}),
        ...(c.is(0.6) ? { cites: [{ kind: "file", path: c.one(files), lines: [1, 1] }] } : {}),
      });
    });
    // From and to anything the page has a name for, also what cannot be: two outside systems, a thing and itself.
    const ends: InterviewEnd[] = [
      "own",
      ...things.map((t) => `card:${t.id}` as const),
      ...Object.values(s.lists).flatMap((l) => l.flatMap((o) => (/^(el|card):/.test(o.id) ? [o.id as InterviewEnd] : []))),
    ];
    const lines = Array.from({ length: 5 }, () => between(s.id, c.one(ends), c.one(ends), c.one(LABELS), c.is(0.5) ? { technology: "gRPC" } : {}));
    return [...things, ...lines];
  }
}

/**
 * A line of BMO's can wait for good: its end is not wanted, was deleted, or left with its code. The draft says so each time, and the
 * person takes the answer away. dp's own lines go with their ends, which is what the walk looks for.
 */
const waits = (problem: string): boolean => /^bmo:\S+:line:.* waits for nothing: /.test(problem);

describe("answered at random, with BMO", () => {
  // Another seed for each repository: with the same one all of them would be answered alike.
  it.each(Object.keys(REPOS).map((name, n) => [name, 201 + n] as const))("%s", (name, seed) => {
    const repo = REPOS[name]!;
    const w = new Busy(tmpDir(), repo, new Chance(randomFrom(seed * 31)));
    const log: string[] = [];
    const r = wander(w, repo, seed, { life: 3, log: (l) => log.push(l) });
    expect(
      r.problems.filter((x) => !waits(x)),
      `seed ${seed}\n${log.slice(-6).join("\n")}`,
    ).toEqual([]);
    expect(Object.keys(w.file.answers).some((id) => id.startsWith("bmo:"))).toBe(true);
  });
});

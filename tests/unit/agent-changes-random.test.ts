/** Seeded random changes of an agent and of people in a draft: what taking the agent's changes out again keeps, brings back and never breaks, whatever came in between (Wave 36). */

import { describe, expect, it } from "vitest";
import { diffModels, type Snapshot } from "../../src/core/diff.js";
import { changedKeys, endsOf } from "../../src/core/merge.js";
import { buildIndex, ModelError, moveElement } from "../../src/core/modelEdits.js";
import { flatten, isLayoutUnit, sameUnit, type Unit, type Units } from "../../src/core/modelUnits.js";
import { tryEdit, type EditFn, type ModelParts } from "../../src/core/project.js";
import { runUnits, stateOf, undoOf, type RunUnits } from "../../src/core/takeOut.js";
import { errors } from "../../src/core/validate.js";
import { unitsInStep } from "../../src/core/visibleModel.js";
import { editOf, random, shop } from "./visibleFixture.js";

/** A normal run; DP_TAKE_SEEDS and DP_TAKE_FROM ask for other and more cases. */
const SEEDS = Number(process.env.DP_TAKE_SEEDS ?? 60);
const FROM = Number(process.env.DP_TAKE_FROM ?? 1);

/** What a list of an agent's can do (batch.ts), and what people do in the app. */
const AGENTS = ["new system", "new inside", "describe", "rename", "tag", "code paths", "delete an element", "new line", "change a line", "delete a line", "contracts"];
const PEOPLE = [
  ...AGENTS,
  ...[
    "move",
    "copy",
    "new connected",
    "rename with its ID",
    "stages",
    "turn a line",
    "new flow",
    "change a flow",
    "copy a flow",
    "delete a flow",
    "positions",
    "style",
    "line layout",
    "new note",
    "note on something",
    "change a note",
  ],
  ...["delete a note", "new decision", "change a decision", "decide again", "tag group", "tag group renamed", "acknowledge", "cost", "mark as checked", "rules", "pin", "pin", "take a pin out"],
];

/** The model after an edit, as a save leaves it. Refused, as the page would be: as it was. */
function saved(from: ModelParts, edit: EditFn<unknown>): ModelParts {
  try {
    return partsOf(tryEdit({ ...from, loadErrors: [] }, edit));
  } catch (e) {
    if (!(e instanceof ModelError)) throw e;
    return from;
  }
}

/** The model after `count` edits of these kinds. */
function edited(from: ModelParts, kinds: readonly string[], seed: number, count: number): ModelParts {
  const next = random(seed);
  let model = from;
  for (let i = 0; i < count; i++) model = saved(model, editOf(kinds[Math.floor(next() * kinds.length)]!, seed * 100 + i));
  return model;
}

/** The model after people moved `count` containers and components, most of them into something that is not in `before`. */
function movedAbout(from: ModelParts, before: ModelParts, seed: number, count: number): ModelParts {
  const next = random(seed);
  const old = buildIndex(before.workspace).elements;
  let model = from;
  for (let i = 0; i < count; i++) {
    model = saved(model, (ws) => {
      const idx = buildIndex(ws);
      const one = (ids: string[]): string => ids[Math.floor(next() * ids.length)] ?? "";
      const ofKind = (kind: string): string[] => [...idx.elements.keys()].filter((id) => idx.kindOf(id) === kind);
      const kind = one(["container", "component"]);
      const into = ofKind(kind === "container" ? "softwareSystem" : "container");
      const added = into.filter((id) => !old.has(id));
      moveElement(ws, one(ofKind(kind)), one(next() < 0.75 && added.length ? added : into));
    });
  }
  return model;
}
const partsOf = ({ workspace, sidecar, decisions }: ModelParts): ModelParts => ({ workspace, sidecar, decisions });
/** What a version says, without where its boxes stand and how they look, and without the records of its diagrams: any delete leaves that of a diagram which is empty now. */
const said = (units: Units): Map<string, unknown> =>
  new Map([...units].filter(([, u]) => !isLayoutUnit(u) && u.t !== "vel" && u.t !== "vrel" && !(u.t === "view" && u.mode === "diagram")).sort(([a], [b]) => (a < b ? -1 : 1)));

/** A draft, what an agent did to it, and what people did after that. */
function story(seed: number, people: number): { run: RunUnits; now: ModelParts; keys: string[]; before: ModelParts } {
  const start = edited(partsOf(shop()), PEOPLE, seed, seed % 4);
  const left = edited(start, AGENTS, seed + 1000, 1 + (seed % 6));
  const now = edited(left, PEOPLE, seed + 2000, people);
  const [b, a, n] = [start, left, now].map((m) => unitsInStep(m)) as [Units, Units, Units];
  const run = runUnits(b, a, n, null);
  const keys = [...said(new Map([...b, ...a])).keys()].filter((k) => changedKeys(b, a).has(k));
  return { run, now, keys, before: start };
}

const cases = Array.from({ length: SEEDS }, (_v, i) => FROM + i);

describe("taking out what an agent changed", () => {
  it("all of it, when nobody changed anything since, gives the draft before it", () => {
    for (const seed of cases) {
      const { run, now, keys, before } = story(seed, 0);
      if (!keys.length) continue;
      const undo = undoOf(run, keys);
      expect([seed, undo.left, [...undo.stays]]).toEqual([seed, [], []]);
      const { workspace, sidecar, decisions } = tryEdit({ ...now, loadErrors: [] }, undo.edit);
      const after = flatten(workspace, sidecar, decisions);
      expect([...changedKeys(said(after) as Units, said(unitsInStep(before)) as Units)], `seed ${seed}`).toEqual([]);
    }
  });

  it("one by one, in any order, gives it too", () => {
    for (const seed of cases) {
      const { run, now, before } = story(seed, 0);
      let model = now;
      for (let i = 0; i < 60; i++) {
        const at: RunUnits = { ...run, now: unitsInStep(model) };
        const open = [...changedKeys(run.before, run.after)].filter((k) => said(new Map([...run.before, ...run.after])).has(k) && stateOf(at, k) !== "out");
        if (!open.length) break;
        const undo = undoOf(at, [open[(seed + i) % open.length]!]);
        model = partsOf(tryEdit({ ...model, loadErrors: [] }, undo.edit));
      }
      // (But for a note that was stuck to something its diagram did not draw yet when the note came back.)
      const differ = [...changedKeys(said(unitsInStep(model)) as Units, said(unitsInStep(before)) as Units)];
      expect(
        differ.filter((k) => !k.startsWith("stk:")),
        `seed ${seed}`,
      ).toEqual([]);
    }
  });

  it("each one, whatever people did since: it is out, or dP says why not, and nothing of theirs is lost but what hangs on it", () => {
    let [done, refused] = [0, 0];
    for (const seed of cases) {
      const { run, now, keys } = story(seed, 1 + (seed % 7));
      const theirs = changedKeys(run.after, run.now);
      const problems = new Set(errors(now.workspace, now.sidecar, now.decisions));
      for (const key of keys) {
        const what = `seed ${seed}, ${key} (${stateOf(run, key)})`;
        const undo = undoOf(run, [key]);
        let made: Snapshot;
        try {
          made = partsOf(tryEdit({ ...now, loadErrors: [] }, undo.edit));
        } catch (e) {
          if (!(e instanceof ModelError)) throw new Error(what, { cause: e });
          refused++;
          expect(e.message, what).toMatch(/\S/);
          continue;
        }
        const after = flatten(made.workspace, made.sidecar, made.decisions);
        expect(
          errors(made.workspace, made.sidecar, made.decisions ?? []).filter((e) => !problems.has(e)),
          what,
        ).toEqual([]);
        if (!undo.taken.includes(key)) {
          expect(undo.left.length + undo.stays.size, what).toBeGreaterThan(0);
          expect([...changedKeys(said(after) as Units, said(run.now) as Units)], what).toEqual([]);
          continue;
        }
        done++;
        if (!run.before.has(key)) expect(after.has(key), what).toBe(false);
        else expect(after.has(key), what).toBe(true);
        // What people changed and the agent did not is as they left it, or gone with what it was in or connected.
        for (const k of theirs) {
          const [was, is] = [run.now.get(k), after.get(k)];
          if (keys.includes(k) || !was || !is || (was.t !== "el" && was.t !== "rel" && was.t !== "tg")) continue;
          if (was.t === "el" && is.t === "el") expect({ ...is.v, parent: 0 }, `${what}: ${k}`).toEqual({ ...was.v, parent: 0 });
          else if (was.t === "tg") expect(sameUnit(was, is), `${what}: ${k}`).toBe(true);
        }
        for (const [k, u] of run.now) {
          if (after.has(k) || (u.t !== "el" && u.t !== "rel")) continue;
          // It went: it is the one that was taken out, or stood in it, or was a line to it.
          const goes = (id: string): boolean => {
            for (let at: string | null = `el:${id}`; at !== null;) {
              if (at === key) return true;
              const e = run.now.get(at);
              at = e?.t === "el" && e.parent !== null ? `el:${e.parent}` : null;
            }
            return false;
          };
          expect(k === key || (u.t === "el" ? goes(String(u.v.id)) : endsOf(u).some(goes)), `${what} took ${k}`).toBe(true);
        }
        expect(() => diffModels(now, made, "now"), what).not.toThrow();
      }
    }
    expect(done).toBeGreaterThan(SEEDS);
    expect(refused).toBeLessThan(done / 4);
  });

  it("each part that people moved about in what it added, on two levels: what was there before stays, where they put it if that stays, else where it was", () => {
    let [back, inside] = [0, 0];
    const parentIn = (units: Units, k: string): string | null => {
      const u: Unit | undefined = units.get(k);
      return u?.t === "el" && u.parent !== null ? `el:${u.parent}` : null;
    };
    for (const seed of cases) {
      const start = edited(partsOf(shop()), PEOPLE, seed, seed % 4);
      const left = edited(edited(start, ["new system"], seed + 4000, 1), ["new inside", "new inside", "new system", ...AGENTS], seed + 5000, 5);
      const now = edited(movedAbout(left, start, seed + 6000, 7), PEOPLE, seed + 7000, seed % 3);
      const run = runUnits(unitsInStep(start), unitsInStep(left), unitsInStep(now), null);
      const added = [...run.after.keys()].filter((k) => k.startsWith("el:") && !run.before.has(k) && run.now.has(k));
      for (const keys of [...added.map((k) => [k]), added]) {
        const what = `seed ${seed}, ${keys.join(" and ")}`;
        const made = saved(now, undoOf(run, keys).edit);
        if (made === now) continue; // refused: two of one name in one place, say
        const after = unitsInStep(made);
        for (const [k, u] of run.now) {
          if (!run.before.has(k) || (u.t !== "el" && u.t !== "rel")) continue;
          const there = (id: string): boolean => after.has(`el:${id}`);
          if (u.t === "rel") {
            if (!after.has(k)) expect(endsOf(u).every(there), `${what}: the line ${k}`).toBe(false);
            continue;
          }
          const [put, was] = [parentIn(run.now, k), parentIn(run.before, k)];
          if (after.has(k)) expect(parentIn(after, k), `${what}: where ${k} is`).toBe(put === null || after.has(put) ? put : was);
          else
            expect(
              [put, was].map((p) => p === null || after.has(p)),
              `${what}: ${k} went`,
            ).toEqual([false, false]);
          if (after.has(k) && put !== parentIn(after, k)) back++;
          if (after.has(k) && was !== put && was && run.now.has(was) && parentIn(run.now, was) !== parentIn(after, was)) inside++;
        }
      }
    }
    // It did go back, also out of something and into something that went back itself.
    expect(back).toBeGreaterThan(SEEDS);
    expect(inside).toBeGreaterThan(SEEDS / 6);
  });
});

/**
 * What removing something changed elsewhere (`rebase.ts`). A delete does more than take the object away: the steps over a deleted
 * line leave their flow with their samples, a connector stage loses its link, a sticky note is freed, the values of a deleted tag
 * group leave the elements. That side then "changed" all of these, though nobody touched them, and when a person brings the object
 * back they would stay as the delete left them.
 *
 * So the base is taken once more through what the side removed, with the functions an edit uses. Where the side's version of a unit is
 * the one this gives, the side did not change it; where it is not, the rest of the difference is the side's own work. `withBack`
 * gives the side's version as it would be had it not removed what comes back, and leaves a unit alone when that would be a guess
 * (`keepBoth`): the steps of a flow whose steps the side also changed itself.
 */

import { keepBoth } from "./keepBoth.js";
import { deleteDecision } from "./decisions.js";
import { syncFlows } from "./flows.js";
import { buildIndex, endsIn, followCharacteristics, letGo, ModelError, removeTagGroupEverywhere, rewriteCharacteristics, rewriteTagValues } from "./modelEdits.js";
import { flatten, sameUnit, type Unit, type Units } from "./modelUnits.js";
import { isObj } from "./util.js";
import type { Version } from "./rebase.js";

export const CHARACTERISTICS = "sc:characteristics";

/** The names of a tag group's values, or of the entries of the list of characteristics. */
export function namesIn(u: Unit | undefined): string[] {
  const list: unknown = u?.t === "tg" ? u.v.values : u?.t === "sc" ? u.v : undefined;
  return Array.isArray(list) ? list.flatMap((x) => (isObj(x) && typeof x.name === "string" ? [x.name] : [])) : [];
}

/** Whether something that the base has and `side` removed is in `units`. */
export function comesBack(base: Units, side: Units, units: Units): boolean {
  for (const [key, u] of base) {
    if (!units.has(key)) continue;
    if (!side.has(key)) {
      if (u.t === "el" || u.t === "rel" || u.t === "tg" || u.t === "dec") return true;
    } else if (u.t === "tg" || key === CHARACTERISTICS) {
      const [has, now] = [new Set(namesIn(side.get(key))), new Set(namesIn(units.get(key)))];
      if (namesIn(u).some((n) => !has.has(n) && now.has(n))) return true;
    }
  }
  return false;
}

/**
 * The units of `base` after all that is in none of `kept` was removed from it. The removed elements themselves are still there: what
 * another version has inside them must keep its lines. Null when the base cannot be read as a model.
 */
export function afterRemovals({ workspace, sidecar, decisions }: Version, base: Units, kept: readonly Units[]): Units | null {
  const ws = structuredClone(workspace);
  const sc = structuredClone(sidecar);
  const decs = structuredClone(decisions);
  const gone = (key: string): boolean => !kept.some((units) => units.has(key));
  const [elements, lines] = [new Set<string>(), new Set<string>()];
  for (const [key, u] of base) if ((u.t === "el" || u.t === "rel") && gone(key)) (u.t === "el" ? elements : lines).add(String(u.v.id));
  try {
    letGo(ws, elements, lines, endsIn(buildIndex(workspace)));
    for (const [key, u] of base) {
      if (u.t === "tg") {
        const name = String(u.v.name);
        const still = new Set(kept.flatMap((units) => namesIn(units.get(key))));
        if (gone(key)) removeTagGroupEverywhere(ws, sc, name);
        else if (namesIn(u).some((v) => !still.has(v))) rewriteTagValues(ws, name, new Map(), still);
      } else if (u.t === "dec" && gone(key) && decs.some((d) => d.id === u.v.id)) deleteDecision(decs, u.v.id);
    }
    const names = namesIn(base.get(CHARACTERISTICS));
    const listed = new Set(kept.flatMap((units) => namesIn(units.get(CHARACTERISTICS))));
    if (names.some((n) => !listed.has(n))) {
      rewriteCharacteristics(ws, new Map(), listed);
      followCharacteristics(sc, decs, names, new Map(), listed);
    }
    syncFlows(ws);
  } catch (e) {
    if (e instanceof ModelError) return null;
    throw e;
  }
  return flatten(ws, sc, decs);
}

/** The kinds of units that a removal of something else changes. */
const CHANGED_BY_REMOVALS: ReadonlySet<Unit["t"]> = new Set(["el", "rel", "view", "stk", "lens", "rule", "dec"]);

/**
 * `side` with the units that a removal changed as they are without that removal. `was` and `now`: the base after all that the side removed,
 * and after only what stays removed. `left` is told the keys of those that stay as the side has them.
 */
export function withBack(side: Units, was: Units, now: Units, left?: (key: string) => void): Units {
  const out = new Map(side);
  for (const [key, u] of side) {
    if (!CHANGED_BY_REMOVALS.has(u.t)) continue;
    const [before, after] = [was.get(key), now.get(key)];
    if (!before || !after || sameUnit(before, after)) continue;
    const back = sameUnit(u, before) ? after : ownWorkOn(u, before, after);
    if (back) out.set(key, back);
    else left?.(key);
  }
  return out;
}

/** What the side did to the unit `before`, done to `after`; null when that would be a guess. */
function ownWorkOn(u: Unit, before: Unit, after: Unit): Unit | null {
  if (u.t === "el" && before.t === "el" && after.t === "el") {
    const here = { kind: u.kind, parent: u.parent };
    return keepBoth({ ...before, ...here }, u, { ...after, ...here });
  }
  if (u.t === "stk" && before.t === "stk" && after.t === "stk") {
    // A note that somebody moved since stays where it was put.
    if (u.v.x !== before.v.x || u.v.y !== before.v.y || u.v.on !== before.v.on) return null;
    const { x, y, on } = after.v;
    return { ...u, v: { ...u.v, x, y, ...(on === undefined ? {} : { on }) } };
  }
  return keepBoth(before, u, after);
}

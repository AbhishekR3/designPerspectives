/**
 * What a change would show to people whose role cannot see it now (Wave 36, SEC-04). Asked of every list of changes that a coding agent makes
 * in a draft (`watchView`, batchEdit.ts), because only a person decides who sees a part, and once more of the whole draft before it is applied
 * (`comesIntoView`, drafts.ts). Pure: versions in, words out. What is hidden in a version says visibility.ts alone, and what of a thing
 * that is not hidden is left out because it names a hidden one, visibleModel.ts.
 *
 * The question is what those people see once the draft is applied. So the versions before and after the change are each looked at as if they
 * were main, with nothing else beside them: a draft also hides what main and its copy of main hide, and with those beside it nothing would
 * show until it is too late. When main moved since the draft was started, both are looked at a second time as an apply would leave main
 * (`onMain`): whatever it was that moved, since a part that everybody sees can have kept something open until then.
 *
 * - A thing comes into view when it was hidden before and is not after: an element, a line, a decision, a flow, a sticky note, an
 *   acknowledgement. One that the version before does not have is looked up in the newest older version of the draft that has it (`earlier`):
 *   what was removed and is added again under its ID is the same thing, in one list or in two. A stored file needs no look of its own: people
 *   get to it through what refers to it.
 * - Code comes into view when a path that was closed is open. Asked for are the paths that hidden parts held before and those that visible
 *   parts hold after, and that is enough for any file: its closest holder decides (`closesPath`), so a file that opens either lost its closest
 *   hidden holder, whose path is open then too, or got a closer visible one, whose path was closed.
 * - Something of a thing that they see comes into view when it was left out before because it names a hidden one, and is there after
 *   (`showsMore`): a property of a newer dp, a line at the top of a decision, a pinned file.
 * - A mark that a contract was checked is left out: it comes and goes with the contract on its line, and what it says is from a file whose
 *   path is asked for.
 *
 * What is not asked: what is kept beside the model (comments, the checklist, stored files), which follows the model that is there; and an
 * acknowledgement that another program wrote with other spaces than dp's own, which is no unit (modelUnits.ts), although the findings read it.
 */

import { shown } from "./batch.js";
import { endsOf, merge3, modelOf } from "./merge.js";
import { STEP_DATA_PROPERTY } from "./flows.js";
import { isLayoutUnit, isWork, UnitError, type Unit, type Units } from "./modelUnits.js";
import type { ModelParts } from "./project.js";
import { isObj } from "./util.js";
import { closesPath, hiddenBeside, type HiddenSet, type HideRule } from "./visibility.js";
import { alike, unitsAsStored, unitsInStep, visibleUnits } from "./visibleModel.js";

export interface Versions {
  /** The draft before the change. */
  before: ModelParts;
  /** The draft's copy of main; null when it has none, and then it cannot be applied either. */
  base: ModelParts | null;
  main: ModelParts;
  /** Older versions of the draft, the newest first. Asked for only when the change adds something. */
  earlier: () => readonly ModelParts[];
}

/** What comes into view, in words; or that nobody can say, because the draft and main do not fit together as they are. */
export type IntoView = { kind: "shows"; what: string } | { kind: "misfit" };

/** One version as people with a rule see it. `seen`: its units without what is hidden, each the same object as in `units` when nothing of it was left out. */
interface Look {
  hidden: HiddenSet;
  units: Units;
  seen: Units;
}

function look(version: ModelParts, rule: HideRule): Look {
  const hidden = hiddenBeside(version, rule, null);
  const units = unitsAsStored(version);
  return { hidden, units, seen: visibleUnits(units, hidden) };
}

/** A thing of a version in words; `part`: only something of it. */
function called(u: Unit, units: Units, part: boolean): string {
  const name = (id: unknown): string => {
    const e = units.get(`el:${String(id)}`);
    return `"${shown(String(e?.t === "el" ? e.v.name : id))}"`;
  };
  const whole = ((): string | null => {
    switch (u.t) {
      case "el":
        return name(u.v.id);
      case "rel":
        return `the line from ${name(u.v.sourceId)} to ${name(u.v.destinationId)}`;
      case "dec":
        return `the decision "${shown(u.v.title)}"`;
      case "view":
        return u.mode === "flow" ? `the flow "${shown(String(u.v.title ?? u.v.key))}"` : `the diagram "${shown(String(u.v.key))}"`;
      case "stk":
        return `the sticky note "${shown(u.v.text)}"`;
      case "ack":
        return "an acknowledgement of a finding";
      case "pin":
        return `the pin of the diagram "${shown(u.diagram)}"`;
      case "ws":
      case "model":
      case "vel":
      case "vrel":
      case "seen":
      case "views":
      case "sc":
      case "preset":
      case "rule":
      case "tg":
      case "lens":
      case "style":
      case "lay":
      case "laymeta":
      case "role":
        return null;
      default: {
        const never: never = u;
        return never;
      }
    }
  })();
  return whole === null ? "something in the settings of the project" : part ? `something of ${whole}` : whole;
}

/**
 * What a thing says, piece by piece: each value with the fields that lead to it; which entry of a list it is in does not count. A list or an object in the
 * text of a property is taken apart too. Not the samples of a flow's steps: they are kept by the number of the step, which is another one when a step
 * is left out or goes, and a step comes into view with its line.
 */
function* pieces(v: unknown, at = ""): Generator<string> {
  let said = v;
  if (typeof v === "string" && /^[[{]/.test(v)) {
    try {
      said = JSON.parse(v);
    } catch {
      /* words */
    }
  }
  if (Array.isArray(said)) for (const x of said) yield* pieces(x, `${at}[]`);
  else if (isObj(said)) {
    for (const [k, x] of Object.entries(said)) if (k !== STEP_DATA_PROPERTY) yield* pieces(x, `${at}.${k}`);
  } else yield `${at}=${JSON.stringify(said)}`;
}

/** Whether people see something of a thing now that it said before (`was`) and that was left out for them (`seen`). */
function showsMore(now: Unit, seen: Unit, was: Unit): boolean {
  const left = new Set(pieces(was));
  for (const p of pieces(seen)) left.delete(p);
  return left.size > 0 && [...pieces(now)].some((p) => left.has(p));
}

/** What people with one rule see after a change and did not see before it, in words. `last`: the newest version that has a thing which `before` does not have. */
function* between(before: Look, after: Look, last: (key: string) => Look | undefined): Generator<string> {
  const parts: string[] = [];
  for (const [key, u] of after.seen) {
    // A pin comes into view with its diagram, and what that is about is told.
    if (isLayoutUnit(u) || u.t === "seen" || u.t === "pin") continue;
    const at = before.units.has(key) ? before : last(key);
    const [was, seen] = [at?.units.get(key), at?.seen.get(key)];
    if (!was || seen === was) continue; // new, or nothing of it was left out
    if (!seen) yield called(u, after.units, false);
    else if (showsMore(u, seen, was)) parts.push(called(u, after.units, true));
  }
  const [closed, still] = [closesPath(before.hidden), closesPath(after.hidden)];
  for (const p of new Set([...before.hidden.code.hidden, ...after.hidden.code.open])) if (closed(p) && !still(p)) yield `the code in "${shown(p)}"`;
  yield* parts;
}

/** Whether main says anything else than the draft's copy of it. How things look does not count, nor that somebody opened a diagram. */
function hasMoved(base: ModelParts, main: ModelParts): boolean {
  const [was, is] = [unitsAsStored(base), unitsAsStored(main)];
  const differs = (key: string): boolean => {
    const [b, m] = [was.get(key), is.get(key)];
    return !alike(b, m) && [b, m].some((u) => u && isWork(u));
  };
  return [...was.keys()].some(differs) || [...is.keys()].some((key) => !was.has(key) && differs(key));
}

/**
 * Main as an apply of this version of the draft would leave it. Where main and the draft changed the same, it is main's: an apply asks a person
 * there, who sees what they choose. What needs something that is gone is left out. Null: the two cannot be put together at all.
 */
function onMain(base: ModelParts, main: ModelParts, version: ModelParts): ModelParts | null {
  const { units } = merge3(unitsInStep(base), unitsInStep(main), unitsInStep(version));
  const lost = (u: Unit): boolean => (u.t === "el" && u.parent !== null && !units.has(`el:${u.parent}`)) || (u.t === "rel" && endsOf(u).some((id) => !units.has(`el:${id}`)));
  for (let more = true; more;) {
    more = false;
    for (const [key, u] of units) if (lost(u)) more = units.delete(key);
  }
  try {
    return modelOf(units);
  } catch (e) {
    if (e instanceof UnitError) return null; // an element is of another kind on one side: only an update by a person puts that right
    throw e;
  }
}

/** Asks a version after the change what comes into view for people with one of the rules: the first such thing, or null. Null instead of the function: there is no rule. */
export function watchView(rules: readonly HideRule[], { before, base, main, earlier }: Versions): ((after: ModelParts) => IntoView | null) | null {
  if (!rules.length) return null;
  const looks = new Map<HideRule, Map<ModelParts, Look>>(rules.map((rule) => [rule, new Map()]));
  /** (Kept, since the versions before the change are asked for again while its caller looks for the operation that shows something.) */
  const kept = (version: ModelParts, rule: HideRule): Look => {
    const known = looks.get(rule);
    const had = known?.get(version) ?? look(version, rule);
    known?.set(version, had);
    return had;
  };
  const ways: ((version: ModelParts) => ModelParts | null)[] = [(version) => version];
  if (base && hasMoved(base, main)) ways.push((version) => onMain(base, main, version));
  const starts = ways.map((way) => ({ way, was: way(before) }));
  let older: readonly ModelParts[] | null = null;
  return (after) => {
    for (const { way, was } of starts) {
      const is = way(after);
      if (!was || !is) return { kind: "misfit" };
      for (const rule of rules) {
        const last = (key: string): Look | undefined => {
          const version = (older ??= earlier()).find((v) => unitsAsStored(v).has(key));
          return version && kept(version, rule);
        };
        for (const what of between(kept(was, rule), look(is, rule), last)) return { kind: "shows", what };
      }
    }
    return null;
  };
}

/** Everything that people with one of the rules see in `after` and do not see in `before`, each thing once, in words. */
export const comesIntoView = (rules: readonly HideRule[], before: ModelParts, after: ModelParts): string[] => [
  ...new Set(rules.flatMap((rule) => [...between(look(before, rule), look(after, rule), () => undefined)])),
];

/**
 * What a change would show to people whose role cannot see it now (Wave 36, SEC-04): asked of every list of changes that a coding agent makes
 * in a draft (batchEdit.ts), because only a person decides who sees a part. Pure: versions in, the first thing that comes into view out. What
 * is hidden in a version says visibility.ts alone.
 *
 * The question is what those people see once the draft is applied. So the versions before and after the change are each looked at as if they
 * were main, with nothing else beside them: a draft also hides what main and its copy of main hide, and with those beside it nothing would
 * show until it is too late. When main moved since the draft was started, both are looked at a second time as an apply would leave main
 * (`onMain`): a tag that somebody set there since counts too.
 *
 * - An element, a line, a decision, a flow or a sticky note comes into view when it was hidden before and is not after. One that the version
 *   before does not have is looked up in the newest older version of the draft that has it (`earlier`): what was removed and is added again
 *   under its ID is the same thing, in one list or in two. A stored file needs no look of its own: people get to it through what refers to it.
 * - Code comes into view when a path that was closed is open. Asked for are the paths that hidden parts held before and those that visible
 *   parts hold after, and that is enough for any file: its closest holder decides (`closesPath`), so a file that opens either lost its closest
 *   hidden holder, whose path is open then too, or got a closer visible one, whose path was closed.
 * - A mark that a contract was checked is left out: it comes and goes with the contract on its line, and what it says is from a file whose
 *   path is asked for.
 */

import { shown } from "./batch.js";
import { endsOf, merge3, modelOf } from "./merge.js";
import { buildIndex } from "./modelEdits.js";
import { isLayoutUnit, UnitError, type Unit } from "./modelUnits.js";
import type { ModelParts } from "./project.js";
import { readStickies } from "./stickyData.js";
import { closesPath, hiddenBeside, type HiddenSet, type HideRule } from "./visibility.js";
import { alike, unitsAsStored, unitsInStep } from "./visibleModel.js";
import { allViews } from "./workspace.js";

export interface Versions {
  /** The draft before the change. */
  before: ModelParts;
  /** The draft's copy of main; null when it has none, and then it cannot be applied either. */
  base: ModelParts | null;
  main: ModelParts;
  /** Older versions of the draft, the newest first. Asked for only when the change adds something. */
  earlier: () => readonly ModelParts[];
}

/** One version as people with a rule see it: each thing by the key of its unit (modelUnits.ts), with what it is called and whether it is hidden from them. */
interface Look {
  hidden: HiddenSet;
  things: Map<string, { called: string; hidden: boolean }>;
}

function look(version: ModelParts, rule: HideRule): Look {
  const hidden = hiddenBeside(version, rule, null);
  const things: Look["things"] = new Map();
  const { elements, relationships } = buildIndex(version.workspace);
  const name = (id: string): string => `"${shown(elements.get(id)?.name ?? id)}"`;
  for (const id of elements.keys()) things.set(`el:${id}`, { called: name(id), hidden: hidden.elements.has(id) });
  for (const [id, r] of relationships) things.set(`rel:${id}`, { called: `the line from ${name(r.sourceId)} to ${name(r.destinationId)}`, hidden: hidden.relationships.has(id) });
  for (const d of version.decisions) things.set(`dec:${d.file}`, { called: `the decision "${shown(d.title)}"`, hidden: hidden.decisions.has(d.file) });
  for (const v of version.workspace.views.dynamicViews) things.set(`view:${v.key}`, { called: `the flow "${shown(v.title ?? v.key)}"`, hidden: hidden.flows.has(v.key) });
  for (const v of allViews(version.workspace)) {
    for (const note of readStickies(v)) things.set(`stk:${v.key}:${note.id}`, { called: `the sticky note "${shown(note.text)}"`, hidden: hidden.notes.has(note.id) });
  }
  return { hidden, things };
}

/** What people with one rule see after a change and did not see before it, in words; null: nothing. */
function between(before: Look, after: Look, earlier: () => readonly Look[]): string | null {
  const last = (key: string) => before.things.get(key) ?? earlier().flatMap((v) => v.things.get(key) ?? [])[0];
  for (const [key, { called, hidden }] of after.things) if (!hidden && last(key)?.hidden) return called;
  const [closed, still] = [closesPath(before.hidden), closesPath(after.hidden)];
  const path = [...before.hidden.code.hidden, ...after.hidden.code.open].find((p) => closed(p) && !still(p));
  return path === undefined ? null : `the code in "${shown(path)}"`;
}

/** The keys of what main says in another way than the draft's copy of it. How things look does not count. */
function movedIn(base: ModelParts, main: ModelParts): string[] {
  const [was, is] = [unitsAsStored(base), unitsAsStored(main)];
  return [...new Set([...was.keys(), ...is.keys()])].filter((key) => {
    const [b, m] = [was.get(key), is.get(key)];
    return !alike(b, m) && ![b, m].some((u) => u && isLayoutUnit(u));
  });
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

/** Asks a version after the change what comes into view for people with one of the rules: the first such thing in words, or null. Null instead of the function: there is no rule. */
export function watchView(rules: readonly HideRule[], { before, base, main, earlier }: Versions): ((after: ModelParts) => string | null) | null {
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
  // Only when something that is hidden in main is new or another one there: mostly it is not, and to put main and the draft together is by far the longest part.
  const moved = base ? movedIn(base, main) : [];
  if (base && moved.length && rules.some((rule) => moved.some((key) => kept(main, rule).things.get(key)?.hidden))) ways.push((version) => onMain(base, main, version));
  const starts = ways.map((way) => ({ way, was: way(before) }));
  let older: readonly ModelParts[] | null = null;
  return (after) => {
    for (const { way, was } of starts) {
      const is = way(after);
      if (!was || !is) continue;
      for (const rule of rules) {
        const found = between(kept(was, rule), look(is, rule), () => (older ??= earlier()).map((v) => kept(v, rule)));
        if (found !== null) return found;
      }
    }
    return null;
  };
}

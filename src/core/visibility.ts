/**
 * What a role cannot see (Wave 19, SEC-04): the one home of the question "is this hidden?". Pure: no server, no disk.
 *
 * A role's "Cannot see" list names tags. An element that carries one is hidden, with everything inside it, every line that ends there and
 * every diagram about them. `hiddenIn` works that out for one version of the model, once, on the real model; everything else in dp asks the
 * `HiddenSet` it returns:
 *
 * - `visibleModel.ts` builds the version without those parts, which is what almost every reader gets (`sel().src`).
 * - What says that something is wrong, missing or unused (findings, checklist rules, notices, comment targets) reads the real model with the
 *   set beside it, because on the version without those parts it would say untrue things.
 * - `visibleEdit.ts` writes.
 *
 * Hidden in a version is what its own tags hide, and what `also` hides: main as it is now, the version it is compared with, a draft's base. So
 * an old commit, or a draft from before the tag was set, shows no more than main does.
 *
 * The tags Structurizr gives every element of a kind ("Element", "Person", "Software System", "Container", "Component") match nothing: an
 * entry with one of these words would hide the whole model, which nobody means. The Roles tab then says that the entry matches nothing. A
 * value of a tag group may have such a name and does match. Tags of lines hide nothing: a line is hidden through its ends.
 */

import { elementTags, normpath, storedCodePaths } from "./modelEdits.js";
import { parseKey } from "./diagrams.js";
import { sha1, str } from "./util.js";
import { DEFAULT_TAGS, type Element, type Relationship, type Workspace } from "./workspace.js";
import type { Decision, ObjectTarget, ShownTarget, TagGroup } from "../shared/types.js";
import { asTag } from "../shared/text.js";

/** A role with a "Cannot see" list, as the accepted definitions of the project have it. */
export interface HideRule {
  /** The role's ID. */
  role: string;
  /** Its name, for people. */
  name: string;
  /** Never empty: a role with an empty list has no rule (`ruleFor`). */
  cannotSee: readonly string[];
}

/** What is hidden in one version. IDs that the version does not hold may be in it (from `also`). */
export interface HiddenSet {
  /** Two sets with the same key hide the same things for the same rule. A hash: never the text of a tag, nor an ID. */
  key: string;
  /** The model cannot be taken apart (two objects share an ID), so nothing of it is shown. The sets then hold everything there is. */
  everything: boolean;
  /** Elements: each one that a tag hides, and all that is inside it. */
  elements: ReadonlySet<string>;
  /** Relationships with an end in `elements`. */
  relationships: ReadonlySet<string>;
  /** Both: what the `hidden` inputs of the checks, the notices and the packs take. */
  ids: ReadonlySet<string>;
  /** Names of the hidden elements, for the second net of the context packs (contextPack.ts `VisibilityRule`). A name that a visible element of the version has too is not in it: it says nothing. */
  names: ReadonlySet<string>;
  /** Decision files that are hidden: about something hidden, or not readable. */
  decisions: ReadonlySet<string>;
  /** Code paths (`dp.code.paths` of elements and lines): those hidden parts hold, and those that visible parts hold in main as it is now. */
  code: { hidden: readonly string[]; open: readonly string[] };
}

export const NOTHING_HIDDEN: HiddenSet = {
  key: "",
  everything: false,
  elements: new Set(),
  relationships: new Set(),
  ids: new Set(),
  names: new Set(),
  decisions: new Set(),
  code: { hidden: [], open: [] },
};

/** The parts of a version that decide what is hidden in it. */
export interface VersionParts {
  readonly workspace: Workspace;
  readonly decisions: readonly Decision[];
}

/** The rule of a role, or null when its list is empty. */
export function ruleFor(role: { id: string; name: string; cannotSee: readonly string[] }): HideRule | null {
  return role.cannotSee.length ? { role: role.id, name: role.name, cannotSee: role.cannotSee } : null;
}

// ------------------------------------------------------------------ matching a tag

const OF_A_KIND: ReadonlySet<string> = new Set(Object.values(DEFAULT_TAGS).flat().map(asTag));

/** What an entry of a list can match on an element: its plain tags, its values, and each value with its group. */
function* marksOf(e: Element): Generator<string> {
  for (const tag of str(e.tags).split(",")) {
    const mark = asTag(tag);
    if (mark && !OF_A_KIND.has(mark)) yield mark;
  }
  for (const [group, value] of Object.entries(elementTags(e))) {
    const mark = asTag(str(value));
    if (!mark) continue;
    yield mark;
    yield asTag(`${group}: ${mark}`);
  }
}

/**
 * Whether an element carries an entry of the list. An entry is `Group: Value` (the element's value in that tag group), or a word: a plain
 * tag of the element, or its value in any group. `A: B` also matches a plain tag with that whole text. Compared without regard to case,
 * outer and repeated inner spaces, and the forms Unicode has for one character (NFKC).
 */
export function tagTest(cannotSee: readonly string[]): (e: Element) => boolean {
  const entries = new Set(cannotSee.map(asTag).filter(Boolean));
  return (e) => {
    for (const mark of marksOf(e)) if (entries.has(mark)) return true;
    return false;
  };
}

/** The entries of the list that match no element of this version ("matches nothing now", the Roles tab and `dp roles list`). */
export function matchesNothing(ws: Workspace, cannotSee: readonly string[]): string[] {
  const marks = new Set<string>();
  for (const { el } of elementsOf(ws)) for (const mark of marksOf(el)) marks.add(mark);
  return cannotSee.filter((entry) => !marks.has(asTag(entry)));
}

/**
 * What an entry of a list can be about in this version (`RolesInfo.tags`). `offered`: each value of the tag groups, used or not, then the plain
 * tags of the elements as they are written. `carried`: all that elements carry, as entries are compared.
 */
export function tagsIn(ws: Workspace, groups: readonly TagGroup[]): { offered: string[]; carried: string[] } {
  const offered = new Map<string, string>();
  const offer = (text: string): void => {
    const mark = asTag(text);
    if (mark && !offered.has(mark)) offered.set(mark, text.trim());
  };
  for (const g of groups) for (const v of g.values) offer(`${g.name}: ${v.name}`);
  const carried = new Set<string>();
  const plain = new Set<string>();
  for (const { el } of elementsOf(ws)) {
    for (const mark of marksOf(el)) carried.add(mark);
    for (const tag of str(el.tags).split(",")) if (!OF_A_KIND.has(asTag(tag))) plain.add(tag);
  }
  [...plain].sort().forEach(offer);
  return { offered: [...offered.values()], carried: [...carried].sort() };
}

// ------------------------------------------------------------------ what is hidden in a version

/** Every element with the one it is inside, an outer one before what is inside it. Needs no index, so a model with an ID twice can be walked too. */
function* elementsOf(ws: Workspace): Generator<{ el: Element; inside: Element | null }> {
  for (const el of ws.model.people) yield { el, inside: null };
  for (const s of ws.model.softwareSystems) {
    yield { el: s, inside: null };
    for (const c of s.containers ?? []) {
      yield { el: c, inside: s };
      for (const k of c.components ?? []) yield { el: k, inside: c };
    }
  }
}

/** What is hidden in `version`. `also`: sets of other versions that count here too. `main`: main as it is now (its visible parts say which code paths are open). What main hides always counts. */
export function hiddenIn(version: VersionParts, rule: HideRule, o: { also?: readonly HiddenSet[]; main: VersionParts }): HiddenSet {
  const also = o.also ?? [];
  if (o.main.workspace === version.workspace && !also.length) return hiddenBeside(version, rule, null);
  return hiddenBeside(version, rule, hiddenBeside(o.main, rule, null), also);
}

/** As `hiddenIn`, for a caller that keeps what main hides by itself. `main`: null when `version` is main. */
export function hiddenBeside(version: VersionParts, rule: HideRule, main: HiddenSet | null, also: readonly HiddenSet[] = []): HiddenSet {
  const others = main ? [main, ...also] : also;
  const fromOthers = (pick: (h: HiddenSet) => Iterable<string>): Set<string> => new Set(others.flatMap((h) => [...pick(h)]));
  const carries = tagTest(rule.cannotSee);
  const elements = fromOthers((h) => h.elements);
  const [hidden, seen]: [{ el: Element }[], { el: Element }[]] = [[], []];
  const known = new Set<string>();
  let everything = others.some((h) => h.everything);
  for (const x of elementsOf(version.workspace)) {
    if (known.has(x.el.id)) everything = true;
    known.add(x.el.id);
    // An outer element comes first, so what is inside a hidden one, at any depth, is found through the one it is directly in.
    if (elements.has(x.el.id) || (x.inside && elements.has(x.inside.id)) || carries(x.el)) {
      elements.add(x.el.id);
      hidden.push(x);
    } else seen.push(x);
  }
  const relationships = fromOthers((h) => h.relationships);
  const lines: { r: Relationship; owner: string }[] = [];
  const knownLines = new Set<string>();
  for (const { el } of [...hidden, ...seen]) {
    for (const r of el.relationships) {
      if (knownLines.has(r.id)) everything = true;
      knownLines.add(r.id);
      lines.push({ r, owner: el.id });
      if (elements.has(el.id) || elements.has(r.sourceId) || elements.has(r.destinationId)) relationships.add(r.id);
    }
  }
  if (everything) {
    for (const id of known) elements.add(id);
    for (const id of knownLines) relationships.add(id);
    hidden.push(...seen.splice(0));
  }
  const ids = new Set([...elements, ...relationships]);
  const names = fromOthers((h) => h.names);
  for (const { el } of hidden) names.add(el.name);
  for (const { el } of seen) names.delete(el.name);
  const decisions = fromOthers((h) => h.decisions);
  for (const d of version.decisions) if (everything || d.error !== undefined || d.affects.some((id) => ids.has(id))) decisions.add(d.file);

  const closed = fromOthers((h) => h.code.hidden);
  const open = new Set<string>();
  const holds = (into: Set<string>, o: Element | Relationship): void => storedCodePaths(o).forEach((p) => into.add(p));
  for (const { el } of hidden) holds(closed, el);
  for (const { el } of seen) holds(open, el);
  for (const { r } of lines) holds(relationships.has(r.id) ? closed : open, r);
  const code = everything ? { hidden: ["."], open: [] } : { hidden: [...closed].sort(), open: main ? main.code.open : [...open].sort() };

  const said = [[...new Set(rule.cannotSee.map(asTag))], elements, relationships, names, decisions].map((x) => [...x].sort());
  return { key: sha1(JSON.stringify([everything, said, code])), everything, elements, relationships, ids, names, decisions, code };
}

// ------------------------------------------------------------------ asking

/**
 * Whether something on a diagram is hidden, by the key of its box or line, its style or its layout entry: an element, a relationship, a
 * line of a higher level (`derived:a->b`), a box or a line inside a relationship (`stage:`, `conn:`), a file or an import (`file:`).
 */
export function hidesObject(hidden: HiddenSet, key: string): boolean {
  if (hidden.everything || hidden.ids.has(key)) return true;
  const at = key.indexOf(":");
  if (at < 0) return false;
  const rest = key.slice(at + 1);
  switch (key.slice(0, at)) {
    // An imported ID can hold "->" or ":" itself. Each reading is tried, and one that names something hidden is enough.
    case "derived":
      return splits(rest, "->").some(([a, b]) => hidden.ids.has(a) || hidden.ids.has(b));
    case "stage":
    case "conn":
      return splits(rest, ":").some(([rel]) => hidden.ids.has(rel));
    case "file": {
      const closed = closesPath(hidden);
      return closed(rest) || splits(rest, "->").some(([a, b]) => closed(a) || closed(b));
    }
    default:
      return false;
  }
}

/** The text cut in two at each place where `mark` stands. */
function splits(text: string, mark: string): [string, string][] {
  const out: [string, string][] = [];
  for (let i = text.indexOf(mark); i >= 0; i = text.indexOf(mark, i + 1)) out.push([text.slice(0, i), text.slice(i + mark.length)]);
  return out;
}

/** Whether a diagram is about something hidden, by its key. A flow is about nothing by itself: which of its steps are left says the version without the hidden parts. */
export function hidesDiagram(hidden: HiddenSet, key: string): boolean {
  if (hidden.everything) return true;
  const scope = parseKey(key)?.scope;
  return scope !== undefined && scope !== null && hidden.ids.has(scope);
}

/**
 * Whether a key names something hidden, on its own or inside it: an element or relationship ID, a diagram key, `derived:a->b`, `stage:`/`conn:` boxes, a style target, a layout entry.
 * For a key whose kind is not known. An element called "code-review" reads like the code diagram of "review" here; who knows the kind asks `hidesObject` or `hidesDiagram`.
 */
export const hidesKey = (hidden: HiddenSet, key: string): boolean => hidesObject(hidden, key) || hidesDiagram(hidden, key);

/** Whether a target (of a comment, a finding, a checklist item) is hidden. The project never is; a flow is not (it is shown without its hidden steps) unless none of its steps is left (`flowGone`). */
export function hidesTarget(hidden: HiddenSet, target: ObjectTarget | ShownTarget, flowGone?: (key: string) => boolean): boolean {
  if (target.type === "project") return false;
  if (target.type === "hidden" || hidden.everything) return true;
  if (target.type !== "diagram") return hidden.ids.has(target.id);
  return hidesDiagram(hidden, target.id) || (flowGone?.(target.id) ?? false);
}

// ------------------------------------------------------------------ code

/** A name as a disk may compare it: one form for each character, no case (upper case first, so that a long s and a sharp s count as well). */
export const sameFile = (p: string): string => p.normalize("NFC").toUpperCase().toLowerCase();

/** The rest of a path without its last part; "." for the code folder itself, null above it. */
function above(p: string): string | null {
  if (p === ".") return null;
  const i = p.lastIndexOf("/");
  return i > 0 ? p.slice(0, i) : ".";
}

const tests = new WeakMap<HiddenSet, (rel: string) => boolean>();

/**
 * Whether a path of the code folder is closed: the longest code path that covers it is held by hidden parts only. A path that visible parts
 * hold counts only when main has it, so nobody opens a file by mapping it in a draft. For a folder the answer is about the folder itself:
 * one with an open path inside is not closed.
 *
 * What covers a path is as `pathsCover` has it ("." is the whole code folder). A hidden path also covers the path in other letters (case,
 * Unicode form), since on some disks that is the same file, and a hidden path typed by hand is read as it was meant ("./src/", "src\\pay").
 */
export function closesPath(hidden: HiddenSet): (rel: string) => boolean {
  if (hidden.everything) return () => true;
  if (!hidden.code.hidden.length) return () => false;
  const known = tests.get(hidden);
  if (known) return known;
  const clean = (p: string): string => normpath(p.trim().replace(/\\/g, "/"));
  const closed = new Set(hidden.code.hidden.map((p) => sameFile(clean(p))));
  const open = new Set(hidden.code.open.map((p) => (p.length > 1 && p.endsWith("/") ? p.slice(0, -1) : p)));
  /** The folders with an open path somewhere inside. */
  const leads = new Set<string>();
  for (const p of open) for (let f = above(p); f !== null && !leads.has(f); f = above(f)) leads.add(f);
  const test = (rel: string): boolean => {
    const path = clean(rel);
    if (leads.has(path)) return false;
    // From the path itself outwards: the first that is held is the longest.
    for (let p: string | null = path; p !== null; p = above(p)) {
      if (open.has(p)) return false;
      if (closed.has(sameFile(p))) return true;
    }
    return false;
  };
  tests.set(hidden, test);
  return test;
}

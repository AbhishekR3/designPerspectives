/**
 * What a role cannot see (Wave 19, SEC-04): the one home of the question "is this hidden?". Pure: no Node, no server, no disk.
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
 */

import type { Element, Workspace } from "./workspace.js";
import type { Decision, ObjectTarget, ShownTarget } from "../shared/types.js";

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
  /** The model cannot be taken apart (two objects share an ID), so nothing of it is shown. */
  everything: boolean;
  /** Elements: each one that a tag hides, and all that is inside it. */
  elements: ReadonlySet<string>;
  /** Relationships with an end in `elements`. */
  relationships: ReadonlySet<string>;
  /** Both: what the `hidden` inputs of the checks, the notices and the packs take. */
  ids: ReadonlySet<string>;
  /** Names of the hidden elements, for the second net of the context packs (contextPack.ts `VisibilityRule`). */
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

/**
 * Whether an element carries an entry of the list. An entry is `Group: Value` (the element's value in that tag group), or a word: a plain
 * tag of the element, or its value in any group. `A: B` also matches a plain tag with that whole text. Compared without regard to case,
 * outer and repeated inner spaces, and the forms Unicode has for one character (NFKC).
 */
export function tagTest(_cannotSee: readonly string[]): (e: Element) => boolean {
  throw new Error("not built");
}

/** The entries of the list that match no element of this version ("matches nothing now", the Roles tab and `dp roles list`). */
export function matchesNothing(_ws: Workspace, _cannotSee: readonly string[]): string[] {
  throw new Error("not built");
}

/** What is hidden in `version`. `also`: sets of other versions that count here too. `main`: main as it is now (its visible parts say which code paths are open). */
export function hiddenIn(_version: VersionParts, _rule: HideRule, _o: { also?: readonly HiddenSet[]; main: VersionParts }): HiddenSet {
  throw new Error("not built");
}

/** Whether a key names something hidden, on its own or inside it: an element or relationship ID, a diagram key, `derived:a->b`, `stage:`/`conn:` boxes, a style target, a layout entry. */
export function hidesKey(_hidden: HiddenSet, _key: string): boolean {
  throw new Error("not built");
}

/** Whether a target (of a comment, a finding, a checklist item) is hidden. The project never is; a flow is not (it is shown without its hidden steps) unless none of its steps is left (`flowGone`). */
export function hidesTarget(_hidden: HiddenSet, _target: ObjectTarget | ShownTarget, _flowGone?: (key: string) => boolean): boolean {
  throw new Error("not built");
}

/**
 * Whether a path of the code folder is closed: the longest code path that covers it is held by hidden parts only. A path that visible parts
 * hold counts only when main has it, so nobody opens a file by mapping it in a draft. For a folder the answer is about the folder itself:
 * one with an open path inside is not closed.
 */
export function closesPath(_hidden: HiddenSet): (rel: string) => boolean {
  throw new Error("not built");
}

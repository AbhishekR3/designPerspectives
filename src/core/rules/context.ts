/** What the rules of src/core/rules/ get to look at, and the words they share (MOD-20, Wave 8). Imports core and shared code only. */

import { lineName, type LineGroup, type StateOf } from "../findings.js";
import type { Index } from "../modelEdits.js";
import type { Workspace } from "../workspace.js";
import type { Decision } from "../../shared/types.js";

/** Something to look at, or why it is not looked at: a sentence for people, with no absolute path. */
export type OrProblem<T> = T | { problem: string };

/** The files of the code import (`architecture/import/`), which belong to the main model: for the rules about its form, scan, levels and review. */
export interface ReviewFiles {
  /** The project folder (the one that holds `architecture/`). */
  root: string;
  /** The model folder of main (`architecture/`), where the import reviews are kept. */
  modelDir: string;
  /** The IDs of the drafts there are. */
  draftIds: string[];
}

export interface RuleContext {
  /** The version of the model that is checked. */
  workspace: Workspace;
  /** Its index; null when two of its objects share an ID: a rule that needs one then says so. */
  index: Index | null;
  decisions: readonly Decision[];
  /** The folder on disk the decisions were read from (none for a git version), to know a folder dp cannot list from an empty one. */
  decisionsDir?: string;
  /** Why an empty list of decisions says nothing here (an export can leave them out). */
  noDecisions?: string;
  review: OrProblem<ReviewFiles>;
  /** Whether a rule is on, and its limits. */
  state: StateOf;
}

/** Names a text shows before it counts the rest. */
const SHOWN = 3;

/** "1 line", "3 lines". */
export const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;

/** "A, B, C and 9 more". */
export const firstNames = (names: readonly string[]): string => `${names.slice(0, SHOWN).join(", ")}${names.length > SHOWN ? ` and ${names.length - SHOWN} more` : ""}`;

/** `firstNames` of elements and relationships, by their IDs. */
export function namesOf(idx: Index, ids: readonly string[]): string {
  const name = (id: string): string => {
    const r = idx.relationships.get(id);
    return idx.elements.get(id)?.name ?? (r ? lineName(idx, r) : id);
  };
  return firstNames([...ids.slice(0, SHOWN).map(name), ...ids.slice(SHOWN)]);
}

/** One line of `dp check` for all findings of a rule, each given by its name: how many, the first ones, and where the rest are. */
export const oneLine = (says: (n: number) => string): LineGroup<string> => ({
  lines: (open) => [`${says(open.length)}: ${firstNames(open)}.${open.length > SHOWN ? " The Findings page and `dp check --json` list them all." : ""}`],
});

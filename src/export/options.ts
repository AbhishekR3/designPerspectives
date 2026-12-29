/**
 * The fixed names of `dp export html --with` and `--without` (PRO-18, Wave 21). Two lists with no overlap:
 * - `EXPORT_WITHOUT`: in an export by default, each removable by name.
 * - `EXPORT_WITH`: left out by default, each added by name. `attachments`, `checklist` and `metrics` can be added; the others
 *   are accepted names that are refused with "not available yet" (`NOT_AVAILABLE_YET`).
 *
 * A `--without` name whose data does not exist yet (`EXISTS_NOW` leaves it out) changes nothing, and the report says so.
 * `WITHOUT_PROPERTIES` maps the names that are `dp.*` properties to their keys (removed from the exported copy with
 * `withoutProperties` in modelEdits.ts); `decisions`, `comments` and `library` (the reference notes) are folders that are simply not copied; `local-paths` is
 * applied to the decisions answer of the snapshot (snapshot.ts: each `local:` link keeps only its file name). `findings` also
 * leaves the `/findings` answer out of the snapshot. `--with metrics` (Wave 7) adds the `/metrics` answer: the figures of the model,
 * never those of the code scan. `--with attachments` (Wave 21b) adds the stored files that the export names, which are listed by name and
 * size without it: materialise.ts copies them, snapshot.ts puts them in. What a `--without` choice removes names no file any more, so its
 * files stay out too.
 */

import { ACKS_KEY } from "../core/ackData.js";
import { CONTRACT_KEY, CONTRACT_SEEN_KEY } from "../core/contractData.js";
import { COST_KEY, KEY_CODE_KEY, LINKS_KEY, NOTES_KEY, OWNER_KEY, RUN_URL_KEY, UI_URL_KEY } from "../core/modelEdits.js";
import { STICKIES_KEY } from "../core/stickyData.js";

export const EXPORT_WITHOUT = ["notes", "decisions", "comments", "costs", "links", "owners", "addresses", "local-paths", "library", "keycode", "findings", "contracts"] as const;
export type WithoutName = (typeof EXPORT_WITHOUT)[number];

export const EXPORT_WITH = ["attachments", "code", "checklist", "import-review", "bmo-runs", "metrics"] as const;
export type WithName = (typeof EXPORT_WITH)[number];

/** `--with` names that are accepted but refused for now (the data or its export comes in a later wave). */
export const NOT_AVAILABLE_YET: readonly WithName[] = ["code", "import-review", "bmo-runs"];

/** `--without` names whose data exists today: all of them since Wave 13. One that is added before its data is not in it, and changes nothing until then. */
export const EXISTS_NOW: readonly WithoutName[] = ["notes", "decisions", "comments", "costs", "links", "owners", "addresses", "local-paths", "library", "keycode", "findings", "contracts"];

/** The `dp.*` property keys each `--without` name removes from elements, relationships and views. */
export const WITHOUT_PROPERTIES: Partial<Record<WithoutName, readonly string[]>> = {
  notes: [NOTES_KEY, STICKIES_KEY],
  costs: [COST_KEY],
  links: [LINKS_KEY],
  owners: [OWNER_KEY],
  keycode: [KEY_CODE_KEY],
  findings: [ACKS_KEY],
  contracts: [CONTRACT_KEY, CONTRACT_SEEN_KEY],
  addresses: [RUN_URL_KEY, UI_URL_KEY],
};

export interface ExportChoices {
  without: Set<WithoutName>;
  with: Set<WithName>;
}

/** The property keys the choices remove, sorted, no repeats. */
export function removedProperties(choices: ExportChoices): string[] {
  return [...new Set([...choices.without].flatMap((n) => WITHOUT_PROPERTIES[n] ?? []))].sort();
}

export const isWithoutName = (s: string): s is WithoutName => (EXPORT_WITHOUT as readonly string[]).includes(s);
export const isWithName = (s: string): s is WithName => (EXPORT_WITH as readonly string[]).includes(s);

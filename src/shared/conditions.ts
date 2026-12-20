/**
 * Conditions on relationships (`dp.condition`, Wave 4): the limits of one, and the words dp shows for one wherever it
 * shows one, so the server, BMO, `dp diff` and the UI say the same thing. Pure: no Node or DOM imports.
 *
 * - `conditionText`: the condition in full, on one line: `checkout-v2 = on; 10% of users`.
 * - `conditionChip`: the short form on a diagram line (`checkout-v2 = on`), at most CONDITION_CHIP_MAX characters.
 * - `edgeConditions`: what a diagram line carries for the relationships it stands for (`DiagramEdge.conditions`).
 *
 * Cleaning and reading the stored value is in src/core/modelEdits.ts (`cleanCondition`, `conditionOf`).
 */

import type { Condition, EdgeConditions } from "./types.js";

/** The longest flag, value and text of a condition, in characters (after trimming). */
export const CONDITION_FLAG_MAX = 60;
export const CONDITION_VALUE_MAX = 60;
export const CONDITION_TEXT_MAX = 200;
/** The longest chip, its "…" included: what one row of a line label holds (ui/src/canvas/labelSize.ts). */
export const CONDITION_CHIP_MAX = 28;

/** "flag = value", or the flag alone; "" when there is no flag (a value without a flag is not shown). */
function flagPart(c: Condition): string {
  const flag = c.flag?.trim() ?? "";
  if (!flag) return "";
  const value = c.value?.trim() ?? "";
  return value ? `${flag} = ${value}` : flag;
}

/**
 * The condition in full words, unquoted and not cut: `flag = value` or `flag`, then `; text` when there are words too, or the
 * words alone. "" for no condition.
 */
export function conditionText(c: Condition | null | undefined): string {
  if (!c) return "";
  const head = flagPart(c);
  const text = c.text?.trim() ?? "";
  return head && text ? `${head}; ${text}` : head || text;
}

/**
 * The chip on a diagram line: `flag = value`, or `flag`, or the words, cut to CONDITION_CHIP_MAX characters with the "…"
 * included (the first 27, then "…"; a character made of two UTF-16 units is never split). "" for no condition.
 */
export function conditionChip(c: Condition | null | undefined): string {
  if (!c) return "";
  const full = flagPart(c) || (c.text?.trim() ?? "");
  if (full.length <= CONDITION_CHIP_MAX) return full;
  let head = full.slice(0, CONDITION_CHIP_MAX - 1);
  const last = head.charCodeAt(head.length - 1);
  if (last >= 0xd800 && last <= 0xdbff) head = head.slice(0, -1);
  return `${head}…`;
}

/**
 * What a diagram line carries for the conditions of its relationships, given in the order of its sorted relationshipIds
 * (null for one with no condition): the chips and the flags, each once in that order, and whether some relationship has
 * no condition. A line that stands for no relationship (an import between two files) is plain. Linear in the number of
 * relationships (a derived line can stand for thousands): each chip and flag is kept once through a set, in first-seen order.
 */
export function edgeConditions(conditions: readonly (Condition | null | undefined)[]): EdgeConditions {
  const chips = new Set<string>();
  const flags = new Set<string>();
  let plain = conditions.length === 0;
  for (const c of conditions) {
    const chip = conditionChip(c);
    if (!chip) {
      plain = true;
      continue;
    }
    chips.add(chip);
    const flag = c?.flag?.trim() ?? "";
    if (flag) flags.add(flag);
  }
  return { chips: [...chips], flags: [...flags], plain };
}

/**
 * The line filter of a diagram (the "Show lines" choice, not saved): `all`, `plain` (lines without a condition), `with`
 * (lines with a condition) or `flag:<flag>` (lines that name the flag).
 */
export type LineFilter = "all" | "plain" | "with" | `flag:${string}`;

/** Whether the filter keeps a line with these conditions. A derived line is judged by the union of its relationships'. */
export function lineFilterKeeps(filter: LineFilter, c: EdgeConditions | undefined): boolean {
  if (filter === "all") return true;
  const plain = c?.plain ?? true;
  const chips = c?.chips ?? [];
  if (filter === "plain") return plain;
  if (filter === "with") return chips.length > 0;
  return (c?.flags ?? []).includes(filter.slice("flag:".length));
}

/** The flags named by the lines of a diagram, sorted: what the "Only flag" choices offer. */
export function lineFilterFlags(edges: readonly { conditions?: EdgeConditions }[]): string[] {
  return [...new Set(edges.flatMap((e) => e.conditions?.flags ?? []))].sort((a, b) => a.localeCompare(b));
}

/** The words on a line label for its conditions: the one chip, or "N conditions" for several; "" for none. */
export function conditionChipText(c: EdgeConditions | undefined): string {
  const chips = c?.chips ?? [];
  return chips.length === 0 ? "" : chips.length === 1 ? (chips[0] ?? "") : `${chips.length} conditions`;
}

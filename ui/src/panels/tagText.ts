/** How the technology field tells a pick from its list apart from typing, and what its list offers (pure). */
import { LOGO_NAMES, nameKey, technologyKey } from "../../../src/shared/logos.js";

/**
 * Whether the change of a field with a datalist was a pick from the list, by the native event's `inputType`: a pick has none, or
 * "insertReplacementText". Typing, deleting, composing and pasting each have a type of their own.
 */
export const isPickedFromList = (inputType: string | undefined): boolean => !inputType || inputType === "insertReplacementText";

/** The names that hold what is typed, those that begin with it first. All of them while nothing is typed. */
export function matching(names: readonly string[], typed: string): string[] {
  const part = typed.trim().toLowerCase();
  const begins = (n: string) => n.toLowerCase().startsWith(part);
  return [...names.filter(begins), ...names.filter((n) => !begins(n) && n.toLowerCase().includes(part))];
}

/** No more names than this come from the logos: what is left out shows when more is typed. */
const MOST_WITH_LOGO = 150;

/** The start of a name as `nameKey` writes it, so that "aws ec" finds "Amazon EC2". The letter behind it makes "aws" the first word of a name. */
const startKey = (typed: string): string => nameKey(`${typed.trim()} x`).slice(0, -1);

/** The names that hold what is typed, and behind them those that begin with it in another spelling: "nodejs" finds "Node.js". */
function found(names: readonly string[], typed: string): string[] {
  const key = startKey(typed);
  return [...new Set([...matching(names, typed), ...(key ? names.filter((n) => nameKey(n).startsWith(key)) : [])])];
}

/**
 * What the technology field offers: the names it knows, and behind them the technologies that have a logo, so that a name is there to pick although
 * nobody used it yet. None that is chosen already, also in another spelling or in short: with "Kafka" there is no "Apache Kafka". While nothing is
 * typed, only the names it knows.
 */
export function offered(known: readonly string[], chosen: readonly string[], typed: string): string[] {
  const has = new Set(chosen.map(technologyKey));
  const left = known.filter((n) => !has.has(technologyKey(n)));
  if (!typed.trim()) return left;
  for (const n of known) has.add(technologyKey(n));
  return [
    ...found(left, typed),
    ...found(
      LOGO_NAMES.filter((n) => !has.has(technologyKey(n))),
      typed,
    ).slice(0, MOST_WITH_LOGO),
  ];
}

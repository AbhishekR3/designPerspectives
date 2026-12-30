/** How the technology field tells a pick from its list apart from typing, and what its list offers (pure). */
import { LOGO_NAMES, nameKey } from "../../../src/shared/logos.js";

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
const MOST_WITH_LOGO = 100;

/** The start of a name as `nameKey` writes it, so that "aws ec" finds "Amazon EC2". The letter behind it makes "aws" the first word of a name. */
const startKey = (typed: string): string => nameKey(`${typed.trim()} x`).slice(0, -1);

/**
 * What the technology field offers: the names it knows, and behind them the technologies that have a logo, so that a name is there to pick although
 * nobody used it yet. Never one that is chosen already, or the same technology in another spelling. While nothing is typed, only the names it knows.
 */
export function offered(known: readonly string[], chosen: readonly string[], typed: string): string[] {
  const left = known.filter((n) => !chosen.includes(n));
  if (!typed.trim()) return left;
  const there = new Set([...known, ...chosen].map(nameKey));
  const key = startKey(typed);
  const others = LOGO_NAMES.filter((n) => !there.has(nameKey(n)));
  const begins = key ? others.filter((n) => nameKey(n).startsWith(key)) : [];
  const more = [...new Set([...begins, ...matching(others, typed)])].slice(0, MOST_WITH_LOGO);
  return [...matching(left, typed), ...more];
}

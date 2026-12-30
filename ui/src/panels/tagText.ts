/** How the technology field tells a pick from its list apart from typing, and what its list offers (pure). */
import { nameKey } from "../../../src/shared/logos.js";
import { knownAs, OFFERED, technologyKey, type Offered } from "../../../src/shared/technologyNames.js";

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

/**
 * The technology that is typed by one of its other names ("golang" finds Go), then the names that hold what is typed, then those that begin with it in
 * another spelling: "nodejs" finds "Node.js", and "amazon sq" the "SQS" of the model.
 */
function found(all: readonly Offered[], typed: string): string[] {
  const [whole, start] = [technologyKey(typed), startKey(typed)];
  const same = all.filter((n) => n.key === whole);
  const others = start ? knownAs(start) : null;
  const begins = others ? all.filter((n) => n.key.startsWith(start) || nameKey(n.name).startsWith(start) || others.has(n.key)) : [];
  const names = (some: readonly Offered[]) => some.map((n) => n.name);
  return [...new Set([...names(same), ...matching(names(all), typed), ...names(begins)])];
}

/**
 * What the technology field offers: the names it knows, and behind them the technologies that have a logo, so that a name is there to pick although
 * nobody used it yet. None that is chosen already, and no technology twice: with "Kafka" there is no "Apache Kafka", and what the model calls
 * "Golang" is not offered as "Go" too. The first of the names it knows counts, and those of the model come first. While nothing is typed, only the
 * names it knows.
 */
export function offered(known: readonly string[], chosen: readonly string[], typed: string): string[] {
  const seen = new Set(chosen.map(technologyKey));
  const once = (all: readonly Offered[]) => all.filter((n) => !seen.has(n.key) && seen.add(n.key));
  const left = once(known.map((name) => ({ name, key: technologyKey(name) })));
  if (!typed.trim()) return left.map((n) => n.name);
  return [...found(left, typed), ...found(once(OFFERED), typed).slice(0, MOST_WITH_LOGO)];
}

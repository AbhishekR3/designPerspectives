/** How the technology field tells a pick from its list apart from typing, and what its list offers (pure). */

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

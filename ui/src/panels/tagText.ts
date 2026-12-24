/** How a technology field tells a pick from its list apart from typing (pure). */

/**
 * Whether the change of a field with a datalist was a pick from the list, by the native event's `inputType`: a pick has none, or
 * "insertReplacementText". Typing, deleting, composing and pasting each have a type of their own.
 */
export const isPickedFromList = (inputType: string | undefined): boolean => !inputType || inputType === "insertReplacementText";

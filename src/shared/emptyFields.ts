/**
 * When a field of the model is empty, and which parts need a technology or code: the one place that says so, for the rules of C4 basics
 * (src/core/rules/c4.ts), the checklist's (checklist.ts there) and the page Model. Pure: no Node, no DOM.
 */

/** Any text counts as filled in, "TBD" too. A file edited by hand can hold something else than text, whatever the type says: that counts as filled in. */
export const isEmpty = (field: unknown): boolean => (typeof field === "string" ? !field.trim() : field === undefined || field === null);

/** The kinds that are built with something. A person is not, and a software system stands for all that is inside it. */
export const needsTechnology = (kind: string): boolean => kind === "container" || kind === "component";

/** The parts whose code dp can point to: those built with something, but for what others build. */
export const needsCode = (kind: string, external: boolean): boolean => needsTechnology(kind) && !external;

/** An element by its kind and the one it is directly inside. */
export interface PartAt {
  kind: string;
  parentId: string | null;
}

/** The container an end of a line stands for: itself, or the one a component is in; null for a person, a software system and an end that is not in the model. */
function containerAt(id: string, partAt: (id: string) => PartAt | undefined): string | null {
  const part = partAt(id);
  return part?.kind === "container" ? id : part?.kind === "component" ? part.parentId : null;
}

/**
 * Whether a line needs a technology: it goes from one container, or a part of it, to another. Not a line inside one container (mostly a
 * plain function call), nor one with a person or a whole software system at an end.
 */
export function lineNeedsTechnology(line: { sourceId: string; destinationId: string }, partAt: (id: string) => PartAt | undefined): boolean {
  const [from, to] = [containerAt(line.sourceId, partAt), containerAt(line.destinationId, partAt)];
  return from !== null && to !== null && from !== to;
}

/** The pure rules and words of "Update from main…" (`MergeEditor.tsx`): counts, what each choice is called, and which choices are sent. */
import type { Conflict, RebaseChoice, RebaseOption, RebasePreview, RebaseResponse, RebaseRow, RebaseSide } from "../../../src/shared/types.js";

/** The choices made so far, by the row's key. */
export type Choices = Readonly<Record<string, RebaseChoice>>;

export const choose = (choices: Choices, row: RebaseRow, take: RebaseSide): Choices => ({ ...choices, [row.key]: { key: row.key, take, of: row.of } });

/** The same side for every open row that offers it. Nothing else changes. */
export function chooseAllOpen(choices: Choices, rows: readonly RebaseRow[], take: RebaseSide): Choices {
  return openRows(rows).reduce((all, row) => (row.options.some((o) => o.take === take) ? choose(all, row, take) : all), choices);
}

/** Without the choices whose row is gone: the server counts them for nothing, and an update refuses them. */
export function withoutUnused(choices: Choices, unused: readonly string[]): Choices {
  if (!unused.some((k) => Object.hasOwn(choices, k))) return choices;
  return Object.fromEntries(Object.entries(choices).filter(([k]) => !unused.includes(k)));
}

export const sentChoices = (choices: Choices): RebaseChoice[] => Object.values(choices);

/** The same for the same choices, in whatever order they were made: a preview belongs to the choices with its key. */
export const choicesKey = (choices: Choices): string =>
  JSON.stringify(
    sentChoices(choices)
      .map((c) => [c.key, c.take, c.of])
      .sort(([a], [b]) => (a! < b! ? -1 : a! > b! ? 1 : 0)),
  );

/**
 * The radio button that is on: the choice made on the row as it is now, else the one the server uses. A choice made before main or
 * the draft changed the row is not shown as made, so that the person can make it again.
 */
export function checkedSide(row: RebaseRow, choices: Choices): RebaseSide | null {
  const mine = row.key && Object.hasOwn(choices, row.key) ? choices[row.key] : undefined;
  return mine && mine.of === row.of ? mine.take : row.taken;
}

/** The rows that still wait for a choice. */
export const openRows = (rows: readonly RebaseRow[]): RebaseRow[] => rows.filter((r) => r.open && r.options.length > 0);

export interface RowCounts {
  /** Rows with something to choose. */
  total: number;
  decided: number;
  open: number;
  /** Rows nothing can be chosen on: something to change in the draft first. */
  blocked: number;
}

export function countRows(rows: readonly RebaseRow[]): RowCounts {
  const total = rows.filter((r) => r.options.length > 0).length;
  const open = openRows(rows).length;
  return { total, open, decided: total - open, blocked: rows.filter((r) => r.open && r.options.length === 0).length };
}

const things = (n: number): string => `${n} thing${n === 1 ? "" : "s"}`;

/** The head line of the dialog, which is also what is announced after a choice. */
export function headline(rows: readonly RebaseRow[]): string {
  if (!rows.length) return "Nothing is in conflict.";
  const c = countRows(rows);
  const parts = [...(c.total ? [`${c.decided} of ${c.total} decided`] : []), ...(c.blocked ? [`${things(c.blocked)} to change in the draft first`] : [])];
  return `${parts.join(". ")}.`;
}

/** Beside the button, while it cannot be used; null when nothing is open. */
export function leftWords(rows: readonly RebaseRow[]): string | null {
  const c = countRows(rows);
  const parts = [...(c.open ? [`${c.open} still to decide`] : []), ...(c.blocked ? [`${things(c.blocked)} to change in the draft first`] : [])];
  return parts.length ? parts.join(", ") : null;
}

/** What main did since. `behind` counts objects: with none, main can still have moved places or changed styles (`mainChanged`). */
export const behindWords = ({ behind, mainChanged }: Pick<RebasePreview, "behind" | "mainChanged">): string =>
  behind > 0
    ? `Main has changed ${behind} object${behind === 1 ? "" : "s"} since this draft was started or last updated.`
    : mainChanged
      ? "Only places or styles changed in main since this draft was started or last updated."
      : "Main has not changed since this draft was started or last updated.";

/** What a choice is called. Where one side removed the object, the words say what happens to it. */
export function choiceWords(row: Pick<RebaseRow, "main" | "draft">, take: RebaseSide): string {
  const mainGone = row.main?.change === "removed";
  const draftGone = row.draft?.change === "removed";
  if (take === "both") return "Keep both";
  if (mainGone && !draftGone) return take === "draft" ? "Bring it back, as the draft has it" : "Leave it removed, as in main";
  if (draftGone && !mainGone) return take === "draft" ? "Keep it removed, as the draft has it" : "Keep it, as main has it";
  return take === "draft" ? "Keep the draft's" : "Take main's";
}

const listed = (names: readonly string[], more: number): string => (more > 0 ? `${names.join(", ")} and ${more} more` : names.join(", "));

/** What a choice does beside the object itself, a sentence each. */
export function effectLines(key: string, option: RebaseOption): string[] {
  const lines: string[] = [];
  if (option.newId !== undefined) lines.push(key.startsWith("dec:") ? `The draft's gets the new number ${option.newId}.` : `The draft's gets the new ID ${option.newId}.`);
  // A thread names an object by its ID, and that stays with main's.
  if (option.newId !== undefined && (key.startsWith("el:") || key.startsWith("rel:"))) lines.push("Comments stay with main's one.");
  if (option.brings.length) lines.push(`Also comes back: ${listed(option.brings, option.bringsMore)}`);
  if (option.drops.length) lines.push(`Also goes: ${listed(option.drops, option.dropsMore)}`);
  return lines;
}

/** Where a row stands, in words (the colour of its edge says no more than this). */
export function rowState(row: RebaseRow): string {
  if (row.options.length === 0) return "Change in the draft";
  if (row.open) return "Not decided";
  return row.taken === null ? "Settled by another choice" : "Decided";
}

export const renumberWords = (r: RebaseResponse["renumbered"][number]): string => `Decision ${r.from} "${r.title}" gets the new number ${r.to}.`;
/** `label` names the kind and the object ('Container "Cache"'), so it goes on in lower case. */
export const renameWords = (r: RebaseResponse["renamed"][number]): string => `The draft's ${r.label.charAt(0).toLowerCase()}${r.label.slice(1)} gets the new ID ${r.to}.`;

/** The notice after an update; `notes`: what nobody was asked about. */
export function updatedNotice(r: Pick<RebaseResponse, "renumbered" | "renamed">, notes: readonly string[] = []): string {
  return ["The draft has main's changes now. Undo puts it back.", ...r.renumbered.map(renumberWords), ...r.renamed.map(renameWords), ...(notes.length ? ["Also:", ...notes] : [])].join(" ");
}

/** A conflict about a file of the code folder: it stays a conflict of the apply, whatever the draft has of main. */
export const aboutCodeFile = (c: Conflict): boolean => c.label.startsWith("File ");

/** Whether the Apply dialog sends a person to the update: at least one conflict is not about a code file. */
export const updateHelps = (conflicts: readonly Conflict[]): boolean => conflicts.some((c) => !aboutCodeFile(c));

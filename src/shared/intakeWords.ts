/**
 * The words of the form "About this system" (COD-02), for the page and for the checklist (REC-05): what it calls each field of the
 * intake, and a problem of intake.json in these words. `dp scan` prints the names of the fields in the file. Pure, no Node and no DOM.
 */

import type { IntakeError } from "./types.js";

/** The form's name of each field of the intake it shows, by the path the server uses. */
export const INTAKE_LABELS = {
  "system.name": "System name",
  "system.purpose": "What is it for?",
  audience: "Who are the diagrams for?",
  depth: "How deep should the model go?",
  "scope.include": "Folders to include",
  "scope.exclude": "Folders to leave out",
  "scope.otherRepos": "Other repositories of this system",
  ownership: "Who owns what",
  runtime: "Where it runs",
  glossary: "Your words for things (glossary)",
  mustNotOpen: "Files and folders BMO and the scan must not open",
} as const;
export type IntakeField = keyof typeof INTAKE_LABELS;
const isField = (path: string): path is IntakeField => Object.hasOwn(INTAKE_LABELS, path);

/** The columns of the glossary. */
export const GLOSSARY_LABELS = { term: "Term", means: "Means" } as const;
const isColumn = (key: string): key is keyof typeof GLOSSARY_LABELS => Object.hasOwn(GLOSSARY_LABELS, key);

/** The questions with no answer yet, as the form asks them. */
export const unansweredText = (paths: readonly string[]): string => paths.map((p) => `“${isField(p) ? INTAKE_LABELS[p] : p}”`).join(", ");

/** The field of the form that a problem's path is in, or null for what the form does not show. */
export const fieldOf = (path: string): IntakeField | null => {
  const field = path.replace(/\[.*$/s, "");
  return isField(field) ? field : null;
};

/** The row on the form, from 1, of each entry that is sent. */
export type IntakeRows = Readonly<Partial<Record<IntakeField, readonly number[]>>>;

/** What stands between a name and the problem behind it: a sentence of its own follows a colon. */
const before = (message: string): string => (/^\p{Lu}/u.test(message) ? ": " : " ");

/**
 * A problem as the line under its field: "Row 2: Means is required". `rows`: null for the stored file, whose rows are not those of
 * the form, because one with a problem is left out there.
 */
export function problemText(e: IntakeError, rows: IntakeRows | null): string {
  const field = fieldOf(e.path);
  const [, index, column] = /^\[(\d+)\](?:\.(.+))?$/.exec(field ? e.path.slice(field.length) : "") ?? [];
  if (!field || index === undefined) return e.message;
  const n = Number(index);
  const row = rows ? `Row ${rows[field]?.[n] ?? n + 1}` : `Row ${n + 1} of the file`;
  const name = column === undefined ? "" : isColumn(column) ? GLOSSARY_LABELS[column] : `“${column}”`;
  return `${row}: ${name}${name && before(e.message)}${e.message}`;
}

/** A problem of the stored file where no field stands beside it. What the form does not show has the path in the file as its one name. */
export function storedProblemText(e: IntakeError): string {
  const field = fieldOf(e.path);
  if (!field) return e.path ? `${e.path}${before(e.message)}${e.message}` : e.message;
  const text = problemText(e, null);
  const name = `“${INTAKE_LABELS[field]}”`;
  return text === e.message ? `${name}${before(text)}${text}` : `${name}, ${text.charAt(0).toLowerCase()}${text.slice(1)}`;
}

/**
 * The form "About this system" (COD-02) without its fields: what it calls each field of the intake, what it sends for what was
 * typed, and the server's problems in the form's own words. Pure.
 */

import type { Intake, IntakeDepth, IntakeError } from "../../../src/shared/types.js";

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

// ---------------------------------------------------------------- what was typed

export interface IntakeForm {
  name: string;
  purpose: string;
  audience: string;
  include: string;
  exclude: string;
  otherRepos: string;
  depth: IntakeDepth;
  ownership: string;
  runtime: string;
  glossary: { term: string; means: string }[];
  mustNotOpen: string;
}

const text = (xs: readonly string[]) => xs.join("\n");
const lines = (t: string) =>
  t
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
const filled = (g: { term: string; means: string }): boolean => g.term.trim() !== "" || g.means.trim() !== "";

export const toForm = (i: Intake): IntakeForm => ({
  name: i.system.name,
  purpose: i.system.purpose,
  audience: i.audience,
  include: text(i.scope.include),
  exclude: text(i.scope.exclude),
  otherRepos: text(i.scope.otherRepos),
  depth: i.depth,
  ownership: i.ownership,
  runtime: i.runtime,
  glossary: i.glossary.map((g) => ({ ...g })),
  mustNotOpen: text(i.mustNotOpen),
});

/** What is sent. Empty lines and empty rows are left out: `formRows` says where the others stand. */
export const toIntake = (base: Intake, f: IntakeForm): Intake => ({
  ...base,
  system: { name: f.name.trim(), purpose: f.purpose.trim() },
  audience: f.audience.trim(),
  scope: { include: lines(f.include), exclude: lines(f.exclude), otherRepos: lines(f.otherRepos) },
  depth: f.depth,
  ownership: f.ownership.trim(),
  runtime: f.runtime.trim(),
  glossary: f.glossary.filter(filled).map((g) => ({ term: g.term.trim(), means: g.means.trim() })),
  mustNotOpen: lines(f.mustNotOpen),
});

/** The row on the form, from 1, of each entry that is sent. */
export type IntakeRows = Readonly<Partial<Record<IntakeField, readonly number[]>>>;
const places = (kept: readonly boolean[]): number[] => kept.flatMap((k, i) => (k ? [i + 1] : []));
const lineRows = (t: string) => places(t.split("\n").map((l) => l.trim() !== ""));
export const formRows = (f: IntakeForm): IntakeRows => ({
  "scope.include": lineRows(f.include),
  "scope.exclude": lineRows(f.exclude),
  "scope.otherRepos": lineRows(f.otherRepos),
  glossary: places(f.glossary.map(filled)),
  mustNotOpen: lineRows(f.mustNotOpen),
});

// ---------------------------------------------------------------- what is wrong

const fieldOf = (path: string): IntakeField | null => {
  const field = path.replace(/\[.*$/s, "");
  return isField(field) ? field : null;
};
/** The problems of one field: its own, and those of its rows. */
export const problemsAt = (errors: readonly IntakeError[], field: IntakeField): IntakeError[] => errors.filter((e) => fieldOf(e.path) === field);
/** The problems of what the form does not show (a file edited by hand): the path in the file is the one name there is. */
export const problemsElsewhere = (errors: readonly IntakeError[]): IntakeError[] => errors.filter((e) => fieldOf(e.path) === null);

/**
 * A problem as the line under its field: "Row 2: Means is required". A sentence of its own follows a colon. `rows`: null for the
 * stored file, whose rows are not those of the form, because one with a problem is left out there.
 */
export function problemText(e: IntakeError, rows: IntakeRows | null): string {
  const field = fieldOf(e.path);
  const [, index, column] = /^\[(\d+)\](?:\.(.+))?$/.exec(field ? e.path.slice(field.length) : "") ?? [];
  if (!field || index === undefined) return e.message;
  const n = Number(index);
  const row = rows ? `Row ${rows[field]?.[n] ?? n + 1}` : `Row ${n + 1} of the file`;
  const name = column === undefined ? "" : isColumn(column) ? GLOSSARY_LABELS[column] : `“${column}”`;
  return `${row}: ${name}${name && (/^\p{Lu}/u.test(e.message) ? ": " : " ")}${e.message}`;
}

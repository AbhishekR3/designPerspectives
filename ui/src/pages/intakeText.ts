/**
 * The form "About this system" (COD-02) without its fields: what it sends for what was typed, and which of the server's problems
 * stand at which field. Its words are in src/shared/intakeWords.ts. Pure.
 */

import { fieldOf, type IntakeField, type IntakeRows } from "../../../src/shared/intakeWords.js";
import type { Intake, IntakeDepth, IntakeError } from "../../../src/shared/types.js";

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

const places = (kept: readonly boolean[]): number[] => kept.flatMap((k, i) => (k ? [i + 1] : []));
const lineRows = (t: string) => places(t.split("\n").map((l) => l.trim() !== ""));
/** The row on the form, from 1, of each entry that is sent. */
export const formRows = (f: IntakeForm): IntakeRows => ({
  "scope.include": lineRows(f.include),
  "scope.exclude": lineRows(f.exclude),
  "scope.otherRepos": lineRows(f.otherRepos),
  glossary: places(f.glossary.map(filled)),
  mustNotOpen: lineRows(f.mustNotOpen),
});

// ---------------------------------------------------------------- what is wrong

/** The problems of one field: its own, and those of its rows. */
export const problemsAt = (errors: readonly IntakeError[], field: IntakeField): IntakeError[] => errors.filter((e) => fieldOf(e.path) === field);
/** The problems of what the form does not show (a file edited by hand): the path in the file is the one name there is. */
export const problemsElsewhere = (errors: readonly IntakeError[]): IntakeError[] => errors.filter((e) => fieldOf(e.path) === null);

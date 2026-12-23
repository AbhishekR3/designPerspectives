/**
 * The stored answers of the interview, `architecture/import/interview.json` (COD-17): committed, in a fixed key order, merged by
 * card ID, and never written over when it cannot be read. `parseInterview`, `interviewData` and `mergeInterview` are pure.
 */

import path from "node:path";
import type { CommentTarget, FieldError, InterviewAnswer, InterviewContext, InterviewSave } from "../shared/types.js";
import { importDir, type Intake } from "./intake.js";
import type { InterviewPlan } from "./interview.js";

export interface InterviewFile {
  schemaVersion: 1;
  /** By card ID. */
  answers: Record<string, InterviewAnswer>;
  /** By section ID. */
  context: Record<string, InterviewContext>;
  /** The last draft made from each section. */
  drafts: Record<string, { draftId: string; at: string }>;
  /** Card ID to the model ID its answer became, written by the build. */
  made: Record<string, string>;
}

export const INTERVIEW_LIMITS = { answers: 10_000, cardId: 1_000, note: 2_000, context: 5_000, rows: 50, files: 10, path: 1_000, bytes: 4 * 1024 * 1024 } as const;

export const emptyInterview = (): InterviewFile => ({ schemaVersion: 1, answers: {}, context: {}, drafts: {}, made: {} });

export const interviewPath = (projectDir: string): string => path.join(importDir(projectDir), "interview.json");

/** Shapes and limits only: any card ID, choice key and field key passes, so a later dp's answers stay readable. */
export function parseInterview(_data: unknown): { file: InterviewFile; errors: { path: string; message: string }[] } {
  throw new Error("not built yet");
}

/** The object to write, in the fixed key order. */
export function interviewData(_file: InterviewFile): Record<string, unknown> {
  throw new Error("not built yet");
}

/** The stored answers (empty when there is no file). `problem`: the file is there and cannot be read; then nothing may be written. */
export function readInterview(_projectDir: string): { file: InterviewFile; problem: string | null } {
  throw new Error("not built yet");
}

/** Atomic. Refused with a ModelError when the file on disk cannot be read. */
export function writeInterview(_projectDir: string, _file: InterviewFile): void {
  throw new Error("not built yet");
}

export interface MergeInput {
  plan: InterviewPlan;
  intake: Intake;
  /** Who answers (signed-in name, else the git name). */
  who: string | null;
  /** ISO time. */
  now: string;
}

export interface MergeResult {
  /** Not empty: nothing may be saved. Pointers into the body, such as `/answers/c1:system:Stripe/values/name`. */
  errors: FieldError[];
  file: InterviewFile;
  intake: Intake;
  skipped: { id: string; why: string }[];
  notes: string[];
  /** For `ChecklistStore.syncInterview`. */
  checklist: { add: { key: string; text: string; target?: CommentTarget }[]; gone: string[] };
}

/** One save on top of the stored answers. Checks every value against the card's field, sets `of`, `taken`, `all`, `by` and `at`. */
export function mergeInterview(_file: InterviewFile, _save: InterviewSave, _m: MergeInput): MergeResult {
  throw new Error("not built yet");
}

/** The intake fields (`system.purpose`) whose text dp or the repository wrote (`taken`): they are no typed text for the review. */
export function takenIntake(_file: InterviewFile): ReadonlySet<string> {
  throw new Error("not built yet");
}

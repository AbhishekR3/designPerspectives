/**
 * BMO's answers for the cards of the guided import, as they are kept (COD-17, Wave 15b): `architecture/import/bmo-suggestions.json`,
 * the checked import file of the newest answer for each section, sealed with this computer's key, never in git. Storage only: it
 * must not import importStatus.ts, which reads this file.
 */

import type { ImportFile } from "../shared/types.js";

/** One answer that is kept. */
export interface BmoRunKept {
  at: string;
  /** Who asked. */
  by: string | null;
  task: "import-level" | "suggest-labels";
  /** The template that built the prompt, `id@version`. */
  template: string;
  backend: string | null;
  model: string | null;
  /** sha1 of the bytes of evidence.json when BMO answered. */
  scan: string;
  file: ImportFile;
}

export interface BmoKept {
  /** By `runSection`: "c1", "c2", "c3:<container ID>" and "labels". */
  runs: Record<string, BmoRunKept>;
  /** Why none are shown although a file is there, one sentence, or null. */
  problem: string | null;
}

/** What is kept. No file is no problem. It writes nothing: a missing key is not made. */
export function readKept(_root: string): BmoKept {
  throw new Error("not built yet");
}

/** Puts the newest answer of a section in the place of the one before. Throws a ModelError when it cannot be kept (too large, no key, a link out of the project). */
export function writeRun(_root: string, _section: string, _run: BmoRunKept): void {
  throw new Error("not built yet");
}

/** The key of `BmoKept.runs` for a task: "labels", a level, or `c3:<container ID>`. */
export function runSection(_task: string, _level?: string, _container?: string): string {
  throw new Error("not built yet");
}

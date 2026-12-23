/**
 * The block of a prompt with what a person wrote in general, and the files they pointed to (Wave 15b). It takes texts and files and
 * knows nothing of the interview, so another task can use it.
 */

import type { LeftOut, PackItem } from "./contextPack.js";
import type { PickedFile } from "./packAttachments.js";
import type { FileSelector } from "./redact.js";

export interface PersonContextInput {
  contexts: readonly { head: string; text: string }[];
  /** Paths in the code folder, each read through `gate`. */
  files: readonly string[];
  /** Files on a person's computer: named as left out, by name only, unless one was picked for this run. */
  local: readonly { path: string; name: string }[];
  gate: FileSelector;
  /** The files the digest holds whole: they are not read again. */
  inDigest: ReadonlySet<string>;
  /** The one file of a person's computer they picked for this run, with its text already masked. */
  picked?: PickedFile & { text: string };
}

export function personContext(_i: PersonContextInput): { items: PackItem[]; leftOut: LeftOut[] } {
  throw new Error("not built yet");
}

/**
 * The names of stored files (Wave 16a, REC-07): whether a name fits a stored file's type, and the name a download is saved
 * under. A stored file's name ends in one of its type's extensions (ATTACHMENT_TYPE_INFO `names`), as at the upload:
 * modelEdits.ts `applyAttachmentChange` refuses any other name for a file it attaches, and the page saves a download under
 * `savedAttachmentName`, from the type the server sent. So a text file is never saved as a script or a shortcut, whatever
 * name a file edited by hand, a note's link text or an image's alt text gives it.
 *
 * Pure: no Node and no DOM imports (the server and the page share it).
 */

import { ATTACHMENT_TYPE_INFO, ATTACHMENT_TYPES, type AttachmentType } from "./types.js";

/** The extension of a file name, in lower case ("" when it has none). */
export function nameExtension(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot < 0 ? "" : name.slice(dot + 1).toLowerCase();
}

/** True when `name` ends in one of the extensions of `type` (compared without case). */
export function nameFitsType(name: string, type: AttachmentType): boolean {
  return ATTACHMENT_TYPE_INFO[type].names.includes(nameExtension(name));
}

/** Why `name` cannot name a stored file of `type`, or null when it fits. */
export function nameTypeProblem(name: string, type: AttachmentType): string | null {
  if (nameFitsType(name, type)) return null;
  const names = ATTACHMENT_TYPE_INFO[type].names.map((n) => `.${n}`);
  const ends = names.length === 1 ? names[0] : `${names.slice(0, -1).join(", ")} or ${names[names.length - 1]}`;
  return `The name "${name}" does not fit the file: it is ${ATTACHMENT_TYPE_INFO[type].label}, so its name must end in ${ends}.`;
}

/** The stored type a Content-Type stands for (the part before ";", compared without case), or undefined. */
export function attachmentTypeOfMime(mime: string): AttachmentType | undefined {
  const essence = (s: string) => s.split(";")[0]!.trim().toLowerCase();
  const m = essence(mime);
  return m ? ATTACHMENT_TYPES.find((t) => essence(ATTACHMENT_TYPE_INFO[t].mime) === m) : undefined;
}

/**
 * The name to save a stored file of `type` under: `name` when it fits the type, else `name` with the type's extension added
 * (a text file named "fix.bat" is saved as "fix.bat.txt"). "file" stands for an empty name; with no type known, ".bin" is
 * added.
 */
export function savedAttachmentName(name: string, type: AttachmentType | undefined): string {
  const n = name.trim() || "file";
  if (!type) return `${n}.bin`;
  return nameFitsType(n, type) ? n : `${n}.${ATTACHMENT_TYPE_INFO[type].ext}`;
}

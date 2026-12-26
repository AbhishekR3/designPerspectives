/**
 * Whether dp commits the model folder each time a draft is applied (DRF-07): `.dp/commit.json`, `{"onApply": true}`. Off until someone
 * switches it on. A file dp cannot read counts as off, and is never written over.
 *
 * It counts on this computer only, as the lists of acceptedHere.ts do: `.dp/` is not committed, but it can still arrive with a clone, a
 * copy or a zip. So dp keeps the hash of the file it wrote in `commit-on-apply-accepted.json` next to its key file, under the project's
 * real folder, and a file that is not that one switches nothing on. The entry goes when dp deletes the project's files and when it makes a
 * new project in that folder: the file is the same in every project, so one that comes along there later would count at once.
 */

import fs from "node:fs";
import path from "node:path";
import { sha256 } from "./acceptedHere.js";
import { folderKey, readAccepted, recordFile, writeAccepted, type AcceptRecord } from "./acceptRecord.js";
import { ModelError } from "./modelEdits.js";
import { ensureGitignored, USERS_DIR } from "./users.js";
import { atomicWrite, isObj, present, readPlainFile, realFolder, type Obj } from "./util.js";

export const COMMIT_SETTING_REL = `${USERS_DIR}/commit.json`;
const RECORD: AcceptRecord = { file: "commit-on-apply-accepted.json", again: "switch committing on apply on again", showPath: false };

/** The file and what it holds: {} when there is none. Null when dp cannot use it. */
function read(root: string): { doc: Obj; data: Buffer | null } | null {
  const [dir, file] = [path.join(root, USERS_DIR), path.join(root, COMMIT_SETTING_REL)];
  if (present(dir) && !realFolder(dir)) return null;
  const data = readPlainFile(file);
  if (data === null) return present(file) ? null : { doc: {}, data };
  try {
    const doc: unknown = JSON.parse(data.toString("utf-8"));
    return isObj(doc) && (doc.onApply === undefined || typeof doc.onApply === "boolean") ? { doc, data } : null;
  } catch {
    return null;
  }
}

/** The bytes of a file that says to commit on apply, whoever wrote it; null: there is none that says so. */
function saysSo(root: string): Buffer | null {
  const was = read(root);
  return was?.doc.onApply === true ? was.data : null;
}
/** Whether the project's folder says to commit on apply, also where that does not count. */
export const saysOnApply = (root: string): boolean => saysSo(root) !== null;

/** "ignored": the file says so, and nobody switched it on on this computer. */
export function onApplySetting(root: string): "on" | "off" | "ignored" {
  const data = saysSo(root);
  if (data === null) return "off";
  try {
    return readAccepted(RECORD, recordFile(RECORD))[folderKey(root)]?.hash === sha256(data) ? "on" : "ignored";
  } catch {
    return "ignored"; // a record that cannot be used accepts nothing
  }
}

export const commitsOnApply = (root: string): boolean => onApplySetting(root) === "on";

/** Say that the setting in the project's folder counts here, as it is. Nothing happens when it does not say to commit. A ModelError when the record cannot be used. */
export function acceptOnApply(root: string): void {
  const data = saysSo(root);
  if (data === null) return;
  const file = recordFile(RECORD);
  writeAccepted(RECORD, file, { ...readAccepted(RECORD, file), [folderKey(root)]: { hash: sha256(data), at: new Date().toISOString() } });
}

/** Take the entry out again: the same file, should it come back, is not what somebody switched on. Never throws. The folder must still be there. */
export function forgetOnApply(root: string): void {
  try {
    const file = recordFile(RECORD);
    const { [folderKey(root)]: entry, ...others } = readAccepted(RECORD, file);
    if (entry) writeAccepted(RECORD, file, others);
  } catch {
    // A record that cannot be used switches nothing on either.
  }
}

/** Switch it, on this computer. Fields dp does not know stay. A ModelError when the file there cannot be used, or the record to switch it on. */
export function setCommitsOnApply(root: string, on: boolean): void {
  const was = read(root);
  if (was === null) throw new ModelError(`dp cannot use ${COMMIT_SETTING_REL}: it is damaged, or a link. Until that is repaired dp commits nothing by itself. Remove the file, then set it again.`);
  if (on) readAccepted(RECORD, recordFile(RECORD)); // refused before anything is written
  const dir = path.join(root, USERS_DIR);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  fs.chmodSync(dir, 0o700);
  ensureGitignored(root);
  atomicWrite(path.join(root, COMMIT_SETTING_REL), `${JSON.stringify({ ...was.doc, onApply: on }, null, 2)}\n`, 0o600);
  if (on) acceptOnApply(root);
  else forgetOnApply(root);
}

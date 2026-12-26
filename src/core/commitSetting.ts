/**
 * Whether dp commits the model folder each time a draft is applied (DRF-07): `.dp/commit.json`, `{"onApply": true}`. Off until someone
 * switches it on, and only on this computer: `.dp/` is not committed. A file dp cannot read counts as off, and is never written over.
 */

import fs from "node:fs";
import path from "node:path";
import { ModelError } from "./modelEdits.js";
import { ensureGitignored, USERS_DIR } from "./users.js";
import { atomicWrite, isObj, present, readPlainFile, realFolder, type Obj } from "./util.js";

export const COMMIT_SETTING_REL = `${USERS_DIR}/commit.json`;

/** What the file holds; {} when there is none, null when dp cannot use it. */
function read(root: string): Obj | null {
  const [dir, file] = [path.join(root, USERS_DIR), path.join(root, COMMIT_SETTING_REL)];
  if (present(dir) && !realFolder(dir)) return null;
  const data = readPlainFile(file);
  if (data === null) return present(file) ? null : {};
  try {
    const doc: unknown = JSON.parse(data.toString("utf-8"));
    return isObj(doc) && (doc.onApply === undefined || typeof doc.onApply === "boolean") ? doc : null;
  } catch {
    return null;
  }
}

export const commitsOnApply = (root: string): boolean => read(root)?.onApply === true;

/** Switch it. Fields dp does not know stay. A ModelError when the file there cannot be used. */
export function setCommitsOnApply(root: string, on: boolean): void {
  const was = read(root);
  if (was === null) throw new ModelError(`dp cannot use ${COMMIT_SETTING_REL}: it is damaged, or a link. Until that is repaired dp commits nothing by itself. Remove the file, then set it again.`);
  const dir = path.join(root, USERS_DIR);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  fs.chmodSync(dir, 0o700);
  ensureGitignored(root);
  atomicWrite(path.join(root, COMMIT_SETTING_REL), `${JSON.stringify({ ...was, onApply: on }, null, 2)}\n`, 0o600);
}

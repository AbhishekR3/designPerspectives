/**
 * What making a project adds to the disk, so that one which fails later takes back exactly that, and never something that was there
 * before (HUB-01): a new project of a hub (server/hub.ts), and `dp init --own-history`.
 */

import fs from "node:fs";
import path from "node:path";
import { ATTACHMENTS_DIR } from "./attachments.js";
import { DECISIONS_DIR } from "./decisions.js";
import { logError } from "./logContext.js";
import { ModelError } from "./modelEdits.js";
import { LOCK_FOLDER } from "./modelLock.js";
import { makeOwnRepository, ownRepositoryProblem } from "./ownRepository.js";
import { ARCH_DIR, initProject, SIDECAR_FILE, WORKSPACE_FILE } from "./project.js";
import { present } from "./util.js";

/**
 * What making the model in `root` may add that is not there now: the first folder on the way from `above` (a folder that is there and
 * holds `root`, such as the hub's) to `root` that does not exist (everything in it will be new), or, when `root` exists, the parts of
 * a model that do not exist in it yet (`architecture/` or its files and folders, the demo's `sample_code/` and
 * `traces/sample.jsonl`), the folder of the lock that every save takes (`.dp/`, or what is new in it), and `files` (the attached files
 * of a copy, listed one by one: their folder may be there with other files in it). Never anything that exists now.
 */
export function newPaths(above: string, root: string, files: readonly string[] = []): string[] {
  const rel = path.relative(above, root);
  if (rel && !rel.startsWith("..") && !path.isAbsolute(rel)) {
    let at = above;
    for (const part of rel.split(path.sep)) {
      at = path.join(at, part);
      if (!present(at)) return [at];
    }
  } else if (!present(root)) return [];
  const arch = path.join(root, ARCH_DIR);
  const own = path.join(root, path.dirname(LOCK_FOLDER));
  const traces = path.join(root, "traces");
  const demoParts = [path.join(root, "sample_code"), present(traces) ? path.join(traces, "sample.jsonl") : traces];
  const model = present(arch) ? [WORKSPACE_FILE, SIDECAR_FILE, DECISIONS_DIR, "drafts", ATTACHMENTS_DIR].map((f) => path.join(arch, f)) : [arch];
  return [...model, present(own) ? path.join(root, LOCK_FOLDER) : own, ...demoParts, ...files].filter((p) => !present(p));
}

/** Remove what `newPaths` listed (each was not there before; a failure is logged, not thrown). */
export function removePaths(paths: readonly string[]): void {
  for (const p of paths) {
    try {
      fs.rmSync(p, { recursive: true, force: true });
    } catch (e) {
      logError(`Could not remove ${p} after a failed new project: ${(e as Error).message}`);
    }
  }
}

/** `dp init --own-history`: an empty model in `dir` and a git repository of its own around it, or neither. Returns the model's file. */
export function initWithHistory(dir: string, name?: string): string {
  const root = path.resolve(dir);
  const why = ownRepositoryProblem(root);
  if (why !== null) throw new ModelError(why);
  let above = path.dirname(root);
  while (!present(above)) above = path.dirname(above);
  const made = newPaths(above, root);
  const file = initProject(dir, { name });
  try {
    makeOwnRepository(root);
  } catch (e) {
    removePaths(made);
    throw e;
  }
  return file;
}

/** Remember these files as they are. The answer puts each back: its bytes and its mode, or nothing where nothing was (a failure is logged, not thrown). */
export function keepFiles(files: readonly string[]): () => void {
  const kept = [...new Set(files)].map((f) => ({ file: f, text: fs.existsSync(f) ? fs.readFileSync(f) : null, mode: fs.existsSync(f) ? fs.statSync(f).mode & 0o777 : 0 }));
  return () => {
    for (const k of kept) {
      try {
        if (k.text === null) fs.rmSync(k.file, { force: true });
        else if (!fs.existsSync(k.file) || !fs.readFileSync(k.file).equals(k.text)) restoreFile(k.file, k.text, k.mode);
      } catch (u) {
        logError(`Could not put ${k.file} back after a failed new project: ${(u as Error).message}`);
      }
    }
  };
}

/** Write `bytes` back to `file` (atomically, with its old mode). */
function restoreFile(file: string, bytes: Buffer, mode: number): void {
  const tmp = path.join(path.dirname(file), `.${path.basename(file)}.${process.pid}.${Date.now()}.restore`);
  try {
    fs.writeFileSync(tmp, bytes, { mode });
    fs.chmodSync(tmp, mode);
    fs.renameSync(tmp, file);
  } catch (e) {
    fs.rmSync(tmp, { force: true });
    throw e;
  }
}

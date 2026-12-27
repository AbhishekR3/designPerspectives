/**
 * Which code files may be opened, and how their text may be shown, for BMO and for code search (Wave 5a).
 *
 * - `fileGate`: BMO's gate for code excerpts and doc sections: `selectFiles` (redact.ts) over the code of the version shown,
 *   with the project's import intake and ignore list, and the project's own folders (`ownFolderTest`). When either file
 *   cannot be read (it has problems, or it is there but cannot be read at all: no read permission, a folder by that name,
 *   which the readers take for no file), no file is opened: dp cannot tell which files are closed.
 * - `searchGate`: the same rules as a `CodeGate` (codeFiles.ts) for code search (`src/core/codeSearch.ts`) and the key-code
 *   checks, which core cannot build itself because it never imports the assistant. A file is allowed only when BMO's gate
 *   would open it (not a dot path the source's rule closes, not closed by the intake or the ignore list, no deny-listed name,
 *   inside the code root, not in the project's own folders; links checked on the path they lead to). Its text is masked by `redactText`, which is strict:
 *   no "send as it is", no "not a secret" list. A text that cannot be masked is not shown at all.
 * - `ownFolderTest`: the project's own folders (`ownFolders`: its model folder, the handoff folder and `.dp/`), tested on a path as
 *   given and on its real path, with the project folder and the code root resolved first, so two names for one folder (links)
 *   still find them. One rule for every reader of code. For a source that already hides them (`hideFolders`, which dp uses for
 *   these folders only), the test it hides by: a link into them then reads as in the project's own folders everywhere, as
 *   it does for `dp check`, not as a missing file.
 */

import fs from "node:fs";
import path from "node:path";
import { diskCodeOf, type CodeGate, type CodeSource } from "../core/codeFiles.js";
import { ownFolderTest, type ProjectFolders } from "../core/codeView.js";
import type { ModelSource } from "../core/project.js";
import { isVisibleModel } from "../core/visibleModel.js";
import { readIgnore } from "../import/analysis.js";
import { importDir, intakePath, readIntake, type Intake } from "../import/intake.js";
import { redactText, selectFiles, type FileSelector } from "./redact.js";

/** What a gate is built from: the project's folders and the code of the version shown. A `BmoEnv` is one. */
export interface GateEnv {
  project: ProjectFolders;
  /** `src`: the version whose code it is, when the caller has it: for a person whose role has a rule (Wave 19) a file that hidden parts hold then reads as one that is not there. */
  view: { readonly code: CodeSource; readonly src?: ModelSource };
}

// The rule is in core, as the import needs it too; kept here for its importers.
export { ownFolderTest };

const PROBLEM = "the import intake or ignore list has problems, so dp cannot tell which files are closed. Fix them on the Import page.";

const errorCode = (e: unknown): unknown => (typeof e === "object" && e !== null && "code" in e ? e.code : undefined);

/** True when something is at `file` but it cannot be read as a file. Nothing there (the defaults hold) is false. */
function cannotRead(file: string): boolean {
  try {
    fs.lstatSync(file);
  } catch (e) {
    const code = errorCode(e);
    return code !== "ENOENT" && code !== "ENOTDIR";
  }
  try {
    if (!fs.statSync(file).isFile()) return true;
    fs.accessSync(file, fs.constants.R_OK);
    return false;
  } catch {
    return true;
  }
}

/** The file gate of a project (the same as the import digest's), or why there is none. `own`: the gate's own-folder test, for the excerpt builders. */
export function fileGate(env: GateEnv): { gate: FileSelector; intake: Intake; ignore: string[]; own: (rel: string) => boolean } | { problem: string } {
  const root = env.project.root;
  if (cannotRead(intakePath(root)) || cannotRead(path.join(importDir(root), "ignore.json"))) return { problem: PROBLEM };
  const { intake, errors } = readIntake(root);
  // The ignore list alone: `levels.json` beside it says which levels are done, not which files are closed, so a broken one
  // does not close the gate.
  let ignore: string[] | null;
  try {
    ignore = readIgnore(root);
  } catch {
    ignore = null;
  }
  if (errors.length || ignore === null) return { problem: PROBLEM };
  if (env.view.src && isVisibleModel(env.view.src)) {
    // Its code does not hold the files at all, and the own-folder test of its source answers for them too: a reason that named the project's own folders would tell them from a file that never was.
    const own = () => false;
    return { gate: withoutGlobs(selectFiles(env.view.code, intake, ignore, own)), intake, ignore, own };
  }
  const own = ownFolderTest(env.project, env.view.code);
  return { gate: selectFiles(env.view.code, intake, ignore, own), intake, ignore, own };
}

/** A gate's reason without the pattern that closes the file: for a person with a rule, since a pattern can name what they cannot see. */
export function withoutGlob(reason: string): string {
  const at = reason.indexOf(' ("');
  return at >= 0 && reason.endsWith('")') ? reason.slice(0, at) : reason;
}

function withoutGlobs(gate: FileSelector): FileSelector {
  const plain = (why: string | null): string | null => why && withoutGlob(why);
  return {
    mustNotOpen: [],
    refused: (rel) => plain(gate.refused(rel)),
    closedBy: (rel) => plain(gate.closedBy(rel)),
    read: (rel) => {
      const r = gate.read(rel);
      return "refused" in r ? { refused: withoutGlob(r.refused) } : r;
    },
  };
}

/** The gate of code search and the key-code checks (see the top of this file), or why every file is refused. */
export function searchGate(env: GateEnv): CodeGate | { problem: string } {
  const files = fileGate(env);
  return "problem" in files ? files : codeGateOf(files.gate);
}

/** The rules of a file gate as a `CodeGate`, for a caller that needs what the gate was made from too (`fileGate`). */
export const codeGateOf = (files: FileSelector): CodeGate => ({
  allows: (rel) => files.refused(rel) === null,
  closed: (rel) => files.closedBy(rel),
  mask: (_rel, text) => {
    const r = redactText(text);
    return r.failed ? null : r.text;
  },
});

/**
 * The gate of `dp check` for a project: its code folder (or `code`, for a test) and the file gate over it, or why there is
 * none. The result is `CheckOptions.keyCode` (src/core/cliReports.ts).
 */
export function projectCodeGate(project: GateEnv["project"], code: CodeSource = diskCodeOf(project)): { source: CodeSource; gate: CodeGate } | { problem: string } {
  const gate = searchGate({ project, view: { code } });
  return "problem" in gate ? gate : { source: code, gate };
}

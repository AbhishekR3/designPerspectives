/**
 * What may be named to BMO now (SEC-02, COD-17): a path in an answer of BMO's is judged as a file dp opens for it, by the rules at the
 * moment it is stored or sent. A path can be closed after a question that names it came onto the checklist.
 */

import { cleanRel, type CodeSource } from "../core/codeFiles.js";
import { isHidden } from "../core/util.js";
import type { Intake } from "../import/intake.js";
import { openPaths } from "../import/openOnly.js";
import type { withoutClosedPaths } from "./importParts.js";
import { selectFiles } from "./redact.js";

/** The rules of the file gate (`fileGate`). */
export interface Gate {
  intake: Intake;
  ignore: string[];
  own: (rel: string) => boolean;
}
type OpenNow = Parameters<typeof withoutClosedPaths>[1];

/** What may be named: as for any file dp opens for BMO, with a folder open when something in it can be. */
export function openNow(code: CodeSource, g: Gate): OpenNow {
  const paths = openPaths(g.intake);
  const file = selectFiles(code, g.intake, g.ignore, g.own);
  // A folder above the ones in the scope is in it: `openPaths` judges that, so the gate is asked about the rest.
  const folder = selectFiles(code, { ...g.intake, scope: { ...g.intake.scope, include: [] } }, g.ignore, g.own);
  return {
    file: (rel) => file.closedBy(rel) === null,
    folder: (rel) => {
      if (rel === "" || rel === ".") return true;
      if (!paths.folder(rel)) return false;
      // The rules are for files, by name too: a folder is judged by a file in it, so that `src/credentials` can be a part.
      return folder.closedBy(code.kind(rel) === "dir" ? `${rel}/_` : rel) === null;
    },
  };
}

/** What stands around a path in a text: quotes, a list, a line number, a setting, the marks of Markdown. */
const AROUND = /[\s"'`“”‘’«»,;:!?|=#<>{}*]+/;
/** What can stand around a path, and in the name of a file or folder too: brackets and the long dashes. */
const IN_NAMES = [/[()[\]]+/, /[–—]+/, /[()[\]–—]+/];

/** What is closed now, for a text and for the path of a file. */
export interface ClosedNow {
  text: (text: string) => boolean;
  file: (rel: string) => boolean;
}

export function closedNow(code: CodeSource, g: Gate): ClosedNow {
  const open = openNow(code, g);
  return { text: namesClosed(code, g, open), file: (rel) => !open.file(rel) };
}

/**
 * Whether a text names a path that is closed now. A word with a slash is a path when it starts in a folder of the code, and one with a
 * dot when it is a file at the top; both are when a glob of the intake or of the ignore list closes them. So "and/or" and "Node.js" are none.
 * A dot path that is closed (one that was taken back, say) is not there for a code source, so the source is asked for the name alone: that
 * tells `.circleci/config.yml` from "a .NET service" and "the .parquet files".
 */
export function namesClosed(code: CodeSource, g: Gate, open: OpenNow = openNow(code, g)): (text: string) => boolean {
  const { mustNotOpen, scope } = g.intake;
  const globs = openPaths({ mustNotOpen, scope: { ...scope, include: [] } }, g.ignore);
  const closed = (written: string): boolean => {
    let [from, to] = [0, written.length];
    while (to > 0 && written[to - 1] === ".") to--;
    while (from < to && written[from] === "/") from++;
    const rel = cleanRel(written.slice(from, to));
    if (!rel || !/[/\\.]/.test(written.slice(0, to))) return false;
    if (!globs.folder(rel)) return true;
    const parts = rel.split("/");
    const top = parts[0]!;
    if (top.startsWith(".") ? code.dotName?.(top) : isHidden(rel) && code.kind(top) === "dir") return !open.file(rel) && !open.folder(rel);
    if (code.kind(top) !== "dir") return rel === top && code.kind(rel) === "file" && !open.file(rel);
    // Where nothing has this name it can be an address ("api/credentials"): the folder it would be in says whether it is closed.
    let at = rel;
    while (at !== top && code.kind(at) === null) at = at.slice(0, at.lastIndexOf("/"));
    return code.kind(at) === "file" ? !open.file(at) : !open.folder(at);
  };
  return (text) => text.split(AROUND).some((word) => [word, ...IN_NAMES.flatMap((cut) => word.split(cut))].some(closed));
}

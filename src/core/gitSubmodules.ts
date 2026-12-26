/**
 * Submodules, for a commit (DRF-07). When git finds nothing to commit it prints its status, and for that it starts `git status` in every
 * submodule that is checked out, with that repository's own filters and file monitor. Nobody was shown those: the OK is for the
 * repository the project is in (gitPrograms.ts). The general setting (`diff.ignoreSubmodules`) does not stop it, since `.gitmodules`
 * can say otherwise for one submodule by its name, and only a setting for that name counts more. dp gives one for each name. The summary
 * of what changed in a submodule (`status.submoduleSummary`) asks none of these, so it is off for every command (gitWriteRun.ts).
 */

import path from "node:path";
import { isRefused, refuse, type GitPlace, type Refused } from "./gitPlace.js";
import { gitText, lsTree } from "./gitRun.js";
import { present, readPlainFile } from "./util.js";

const FILE = ".gitmodules";
/** The names go on git's command line, which systems limit. */
const NAMES_CHARS_MAX = 100_000;

/** The names in one `.gitmodules`. Throws when git cannot read it. */
function namesIn(top: string, from: readonly string[], input?: string): string[] {
  const keys = gitText(top, ["config", ...from, "--name-only", "-z", "--list"], input === undefined ? {} : { input }).split("\0");
  return keys.flatMap((k) => {
    const [first, last] = [k.indexOf("."), k.lastIndexOf(".")];
    return k.startsWith("submodule.") && last > first + 1 ? [k.slice(first + 1, last)] : [];
  });
}

/** Every name git may look for: it reads the file in the work tree, else the one in the index, else the one in the last commit. */
function submoduleNames(place: GitPlace): Set<string> | Refused {
  const unread = refuse("outside", "dp cannot read this repository's .gitmodules, so it cannot keep git from starting the programs of a submodule. Commit with git.");
  const found: string[] = [];
  const file = path.join(place.top, FILE);
  try {
    if (present(file)) {
      const text = readPlainFile(file);
      if (text === null) return unread; // a link, or no file
      found.push(...namesIn(place.top, ["--file", "-"], text.toString("utf-8")));
    }
    const inIndex = gitText(place.top, ["ls-files", "-z", "--stage", "--", FILE]).split("\0").filter(Boolean);
    const inHead = headEntry(place.top);
    for (const id of new Set([...inIndex.map((row) => row.split(" ")[1] ?? ""), ...inHead])) found.push(...namesIn(place.top, ["--blob", id]));
  } catch {
    return unread;
  }
  return new Set(found);
}

/** The ID of the file in the last commit; none before the first one. */
function headEntry(top: string): string[] {
  try {
    return lsTree(top, ["HEAD", "--", FILE]).map((e) => e.id);
  } catch {
    return [];
  }
}

/** The settings for a commit that keep git out of every submodule (`GitWriteCall.settings`), or why dp cannot do that. */
export function outOfSubmodules(place: GitPlace): string[] | Refused {
  const names = submoduleNames(place);
  if (isRefused(names)) return names;
  // On a command line the first "=" ends the name of a setting, so git would take these for something else.
  if ([...names].some((n) => /[=\n\uFFFD]/.test(n))) {
    return refuse(
      "outside",
      "A submodule of this repository has a name that dp cannot hand to git (with = or a line break in it), so dp cannot keep git from starting that submodule's programs. Commit with git.",
    );
  }
  const settings = [...names].map((n) => `submodule.${n}.ignore=all`);
  if (settings.join("").length > NAMES_CHARS_MAX) return refuse("too-large", "This repository has too many submodules for a commit from dp. Commit with git.");
  return settings;
}

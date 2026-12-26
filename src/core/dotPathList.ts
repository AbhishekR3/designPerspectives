/**
 * The dot paths a project adds for this computer (SEC-02): `.dp/dot-paths.json`, which counts only while this computer's
 * record says dp saved it here (acceptedHere.ts). What an entry is, and what no entry opens: dotPaths.ts.
 *
 * The record is a sha256 of the file's bytes and the code folder's real path, so a list saved for one code folder does not
 * count for another: with `--code-root ~` nothing opens that was added for the project's own folder.
 *
 * A list never opens the accounts, the keys or dp's settings. One that would make a users file, or anything in dp's key folder
 * or the project's `.dp/` (which can be a link into another dot folder), readable as code is refused when it is saved, and
 * ignored when it is found on disk. Real paths are compared, with letter case ignored.
 *
 * The list is read live: each ask looks at the two files and reads them again only when one of them changed, so a change by
 * hand or by another server counts on the next request. No message here holds a path outside the project: a browser shows them.
 */

import fs from "node:fs";
import path from "node:path";
import { cannotUse, filesOfList, listText, readListFile, recordedHash, saveHere, sha256, type HereList } from "./acceptedHere.js";
import { codeFolderNow, NO_CODE_FOLDER, realCodeRoot, type CodePlace } from "./codeFiles.js";
import { keyDir } from "./credentials.js";
import { ADDED_DOTS_MAX, BUILT_IN_DOTS, BUILT_IN_ENTRIES, dotRule, entryProblem, NEVER_DOTS, usefulEntries, type DotRule } from "./dotPaths.js";
import { ModelError } from "./modelEdits.js";
import { realLoose } from "./util.js";
import type { DotPaths } from "../shared/types.js";

const LIST: HereList = { file: "dot-paths.json", record: "dot-paths-accepted.json", what: "the added dot paths", showPath: false };

/** What the answer says when the added entries in the file were not set on this computer for this code folder. */
export const DOTS_NOT_SET_HERE = `The added dot paths in .dp/${LIST.file} were not set on this computer for this code folder, so dp ignores them. Save the list here to use them.`;

/** The answer without what depends on the request (`canSave`). */
export type DotPathsState = Omit<DotPaths, "canSave">;

/** The code folder is the one the entries are relative to: while there is none, no list counts and none is saved. */
export interface DotPathPlaces extends CodePlace {
  /** The project folder: its `.dp/` holds the list. */
  projectRoot: string;
  /** The files that hold accounts: the users file in use (in a hub, the hub's) and the project's own. */
  usersFiles: readonly string[];
}

/** The entries as they are kept (the built-in ones and repeats left out, sorted), or what is wrong with them (a sentence). */
function checked(given: readonly unknown[]): { added: string[] } | { wrong: string } {
  const texts: string[] = [];
  for (const x of given) {
    if (typeof x !== "string") return { wrong: "Every entry must be a path (text)." };
    const wrong = entryProblem(x);
    if (wrong) return { wrong };
    texts.push(x);
  }
  const added = usefulEntries(texts);
  return added.length > ADDED_DOTS_MAX ? { wrong: `A project can add at most ${ADDED_DOTS_MAX} dot paths.` } : { added };
}

/** The entries a request sends (PUT /api/code/dot-paths `added`), checked; a ModelError says what is wrong with one. */
export function parseAddedDots(v: unknown): string[] {
  if (!Array.isArray(v)) throw new ModelError('"added" must be a list of dot paths, such as [".vscode/", ".circleci/config.yml"].');
  const r = checked(v);
  if ("wrong" in r) throw new ModelError(r.wrong);
  return r.added;
}

/** The real paths a list is judged by. */
interface RealPlaces {
  /** Null: there is no code folder now, and `off` says why. */
  code: string | null;
  off: string | null;
  users: string[];
  /** dp's own folders, each with the words a refusal names it by. */
  own: { dir: string; name: string; holds: string }[];
}

/** What the record holds for a list of these bytes, for the code folder at `code` (its real path). */
const hashOf = (bytes: Buffer, code: string): string => sha256(Buffer.concat([Buffer.from(`${JSON.stringify(code)}\n`), bytes]));

/** `file` relative to the folder `dir` with letter case ignored (in lower case), or null when it is not in it. */
function relIn(dir: string, file: string): string | null {
  const rel = path.relative(dir.toLowerCase(), file.toLowerCase()).split(path.sep).join("/");
  return rel === ".." || rel.startsWith("../") || path.isAbsolute(rel) ? null : rel;
}

/** Which entry would open a users file or one of dp's own folders as code (a sentence), or null. */
function opensPrivate(added: readonly string[], code: string, at: RealPlaces): string | null {
  if (!added.length) return null;
  /** The entry that opens the file `rel`, unless it is open without the list. */
  const opener = (rel: string): string | undefined => (BUILT_IN_DOTS.file(rel) ? undefined : added.find((e) => dotRule([e.toLowerCase()]).file(rel)));
  for (const file of at.users) {
    const rel = relIn(code, file);
    const entry = rel === null ? undefined : opener(rel);
    if (entry !== undefined) return `"${entry}" would open the users file (accounts and password hashes) as code.`;
  }
  for (const { dir, name, holds } of at.own) {
    if (relIn(dir, code) !== null) return `The code folder is inside ${name}, so no dot path can be added.`;
    const rel = relIn(code, dir);
    if (rel === null) continue;
    // Any name in the folder stands for all of them; an entry can also name a dot path inside it.
    const entry = opener(`${rel}/x`) ?? added.find((e) => e.toLowerCase().startsWith(`${rel}/`));
    if (entry !== undefined) return `"${entry}" would open ${name} (${holds}) as code.`;
  }
  return null;
}

/** What tells one state of a file from another ("-": nothing is there). A link is looked at itself, not followed. */
function stampOf(file: string): string {
  try {
    const s = fs.lstatSync(file, { bigint: true });
    return `${s.mtimeNs}:${s.ctimeNs}:${s.size}:${s.ino}`;
  } catch {
    return "-";
  }
}

/** The refusal of an entry that names a folder of the code folder as a file (it would open nothing), or null. */
function folderAsFile(added: readonly string[], codeRoot: string): string | null {
  const isFolder = (e: string): boolean => {
    try {
      return fs.statSync(path.join(codeRoot, e)).isDirectory();
    } catch {
      return false; // not there, or not known
    }
  };
  const entry = added.find((e) => !e.endsWith("/") && isFolder(e));
  return entry === undefined ? null : `"${entry}" is a folder: write it with "/" at the end ("${entry}/").`;
}

/** The added dot paths of one project, for one code folder. */
export class DotPathList {
  private kept: { stamp: string; state: DotPathsState; rule: DotRule } | null = null;

  constructor(private readonly places: DotPathPlaces) {}

  private real(): RealPlaces {
    const { projectRoot, usersFiles } = this.places;
    const off = codeFolderNow(this.places);
    return {
      code: off === null ? realCodeRoot(this.places) : null,
      off,
      users: usersFiles.map(realLoose),
      own: [
        { dir: realLoose(keyDir()), name: "dp's key folder", holds: "its key and its records on this computer" },
        { dir: realLoose(path.join(projectRoot, ".dp")), name: "the project's .dp/ folder", holds: "its accounts and settings" },
      ],
    };
  }

  /** The answer for the two files as they are now: the kept one while neither they nor a real path changed. */
  private latest(): { state: DotPathsState; rule: DotRule } {
    const real = this.real();
    const stamp = JSON.stringify([...filesOfList(this.places.projectRoot, LIST).map((f) => [f, stampOf(f)]), real]);
    if (this.kept?.stamp === stamp) return this.kept;
    const state = this.look(real);
    this.kept = { stamp, state, rule: state.accepted ? dotRule(state.added) : BUILT_IN_DOTS };
    return this.kept;
  }

  /** The two lists, the added entries and whether they count here (GET /api/code/dot-paths). */
  state(): DotPathsState {
    return this.latest().state;
  }

  /** The rule in use now: the built-in list, with the added entries when they count here. */
  rule(): DotRule {
    return this.latest().rule;
  }

  private look(real: RealPlaces): DotPathsState {
    const { projectRoot } = this.places;
    const answer = (added: string[], problem: string | null): DotPathsState => ({ builtIn: [...BUILT_IN_ENTRIES], never: [...NEVER_DOTS], added, accepted: problem === null, problem });
    const file = readListFile(projectRoot, LIST);
    if (file === null) return answer([], null);
    if ("problem" in file) return answer([], file.problem);
    const list = checked(file.added);
    if ("wrong" in list) return answer([], cannotUse(LIST, list.wrong.replace(/\.$/, "")));
    if (!list.added.length) return answer([], null); // nothing is added, so there is nothing to accept
    const { code } = real;
    if (code === null) return answer(list.added, real.off);
    try {
      if (recordedHash(projectRoot, LIST) !== hashOf(file.bytes, code)) return answer(list.added, DOTS_NOT_SET_HERE);
    } catch (e) {
      return answer(list.added, `dp ignores the added dot paths: ${e instanceof ModelError ? e.message : "this computer's record of them cannot be read."}`);
    }
    const why = opensPrivate(list.added, code, real);
    return answer(list.added, why && `dp ignores the added dot paths: ${why}`);
  }

  /**
   * Save the added entries (checked with `parseAddedDots` by the caller) for this computer and this code folder. A list that
   * would open a users file or one of dp's own folders is refused, and so are a folder written as a file and a save when the
   * record cannot be used; nothing is written then.
   */
  save(added: readonly string[]): DotPathsState {
    const real = this.real();
    const { code } = real;
    if (code === null) throw new ModelError(real.off ?? NO_CODE_FOLDER);
    const why = opensPrivate(added, code, real) ?? folderAsFile(added, code);
    if (why) throw new ModelError(why);
    const text = listText(added);
    saveHere(this.places.projectRoot, LIST, text, hashOf(Buffer.from(text), code));
    return this.state();
  }
}

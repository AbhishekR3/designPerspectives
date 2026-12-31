/**
 * What git would start for a commit or a push because the repository itself says so: its hooks, and its settings (DRF-07). `git clone` brings
 * neither along, but a folder that came as an archive or a copy can, and hooks are also how a team checks its commits. So dp shows
 * them and runs them only after one OK on the computer that runs dp, and asks again when they change.
 *
 * - Hooks: every file git could start in the folder it takes them from, when the repository names that folder (its own `hooks/`, or
 *   `core.hooksPath` in its settings) or holds it. A hooks folder of the person's own, from their global settings, is not asked about,
 *   but the repository's own `hooks/` is then all the same: such hooks often start the ones there.
 * - Settings: every one of the repository's that is not on the list of harmless ones below. A list of the bad ones would age: each
 *   version of git brings new names that start something.
 *
 * The hash covers the settings with their whole names and values and every file in the hooks folder, helpers included, so an OK holds
 * for exactly what was shown and what it calls there. What is shown can be less than that, and says so: a name or a value that can hold
 * a sign-in. Not covered: files of the work tree that a hook runs. People who plan code edits in drafts can change those, so an OK counts
 * only for commits and pushes that a person with `hub.admin` asks for on this computer, unless that person says otherwise (`elsewhere`).
 *
 * The OK is kept in `git-programs-accepted.json` next to dp's key file (acceptRecord.ts), under the repository's real folder.
 * Everything here is synchronous: who starts git asks just before, with nothing in between. Nothing here starts a program.
 */

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { GitProgram, GitPrograms } from "../shared/types.js";
import { folderKey, readAccepted, recordFile, writeAccepted, type AcceptRecord } from "./acceptRecord.js";
import { SECRET_NAME } from "./childRun.js";
import { gitText } from "./gitRun.js";
import { isTrue, ofRepository, refuse, type EitherRefusal, type GitPlace, type GitSetting, type Refused } from "./gitPlace.js";
import { terminalLine } from "./util.js";

const RECORD: AcceptRecord = { file: "git-programs-accepted.json", again: "accept the programs again", showPath: false, elsewhere: true };

/** The most a hooks folder may hold for dp to read all of it. */
export const HOOK_FILES_MAX = 200;
export const HOOK_BYTES_MAX = 5 * 1024 * 1024;
/** How much of a name or a value is shown. */
const SHOWN_MAX = 200;

// ------------------------------------------------------------------ the settings

/** Names of settings that start nothing and send nothing anywhere, by their section; "*": every name in it. */
const HARMLESS: Readonly<Record<string, readonly string[] | "*">> = {
  core: [
    "repositoryformatversion",
    "filemode",
    "bare",
    "logallrefupdates",
    "ignorecase",
    "precomposeunicode",
    "symlinks",
    "autocrlf",
    "eol",
    "safecrlf",
    "quotepath",
    "abbrev",
    "longpaths",
    "untrackedcache",
    "compression",
    "sparsecheckout",
    "sparsecheckoutcone",
    "worktree", // git writes it for a submodule; gitPlace refuses one that leads anywhere but here
  ],
  extensions: ["objectformat", "refstorage", "worktreeconfig"],
  user: ["name", "email", "useconfigonly"],
  author: ["name", "email"],
  committer: ["name", "email"],
  pull: ["ff", "rebase", "autostash"], // the others name a merge program
  fetch: ["prune"],
  merge: ["ff", "conflictstyle"],
  rebase: ["autosquash", "autostash"],
  rerere: ["enabled"],
  color: "*",
  column: "*",
  branch: "*", // where a branch is pulled from and pushed to, and what editors note beside it for each new branch
  gui: "*", // the windows of `git gui`; its tools are `guitool`
  log: ["date"],
  diff: ["algorithm", "renames"],
  // Not "submodulesummary": it starts `git log` in each submodule, with that repository's own settings.
  status: ["aheadbehind", "branch", "comparebranches", "displaycommentprefix", "relativepaths", "renamelimit", "renames", "short", "showstash", "showuntrackedfiles"],
  advice: "*",
  init: ["defaultbranch"],
  // Not "recentobjectshook": a command.
  gc: [
    "aggressivedepth",
    "aggressivewindow",
    "auto",
    "autodetach",
    "autopacklimit",
    "bigpackthreshold",
    "cruftpacks",
    "logexpiry",
    "maxcruftsize",
    "packrefs",
    "pruneexpire",
    "reflogexpire",
    "reflogexpireunreachable",
    "rerereresolved",
    "rerereunresolved",
    "worktreepruneexpire",
    "writecommitgraph",
  ],
  index: ["version", "sparse"],
  sparse: ["expectfilesoutsideofpatterns"],
  lfs: ["repositoryformatversion"],
};
/** The same for settings of one thing: a remote, a branch, a submodule, an address. */
const HARMLESS_OF_ONE: Readonly<Record<string, readonly string[]>> = {
  remote: ["url", "fetch", "tagopt", "prune", "gh-resolved"],
  submodule: ["url", "active"],
  gc: ["reflogexpire", "reflogexpireunreachable"],
  lfs: ["access", "locksverify"],
};
/** Harmless only while they are on: turned off, a file name can reach into `.git`. */
const HARMLESS_ON: ReadonlySet<string> = new Set(["core.protecthfs", "core.protectntfs"]);

function harmless({ key, value }: GitSetting): boolean {
  if (HARMLESS_ON.has(key)) return isTrue(value);
  const [first, last] = [key.indexOf("."), key.lastIndexOf(".")];
  const [section, name] = [key.slice(0, first), key.slice(last + 1)];
  // `color` and the like may be of one thing too ("color.status.added"): what is between is a name all the same.
  const plain = Object.hasOwn(HARMLESS, section) ? HARMLESS[section] : undefined;
  if (plain === "*") return true;
  if (first === last) return plain?.includes(name) ?? false;
  return Object.hasOwn(HARMLESS_OF_ONE, section) && (HARMLESS_OF_ONE[section]?.includes(name) ?? false);
}

/**
 * Settings that people are asked about and that start no program of the project's in a commit, by their section: they say who signs, what
 * the message is like, or how to connect, and a commit from dp makes no connection. The file monitor, the editor and the pager are off in
 * dp's own commands (gitWriteRun.ts), and an alias never stands for `git commit` itself. A name that is not here may start a program, as
 * all that later versions of git bring.
 */
const NO_PROGRAM: Readonly<Record<string, readonly string[] | "*">> = {
  user: ["signingkey"],
  commit: ["gpgsign", "template", "cleanup", "status", "verbose"],
  tag: ["gpgsign", "forcesignannotated", "sort"],
  core: ["attributesfile", "excludesfile", "protecthfs", "protectntfs", "sharedrepository", "sshcommand", "askpass", "fsmonitor", "editor", "pager"],
  alias: "*",
  push: "*",
  http: "*",
  url: "*",
  credential: "*",
  remote: "*",
  include: ["path"], // what is in the file it names is listed on its own
  includeif: "*",
};

/** Whether git may start it for a commit: every hook, and every setting that is not known to start nothing there. By the name as it is shown: its section and its last part always are. */
export function mayStart({ kind, name }: GitProgram): boolean {
  if (kind === "hook") return true;
  const section = name.slice(0, name.indexOf("."));
  const plain = Object.hasOwn(NO_PROGRAM, section) ? NO_PROGRAM[section] : undefined;
  return plain !== "*" && !plain?.includes(name.slice(name.lastIndexOf(".") + 1));
}

/** Settings that can hold a sign-in: their value is never shown. */
const maySignIn = (key: string): boolean => /^(?:http|credential|url)\.|\.(?:extraheader|proxy|pushurl)$/.test(key) || SECRET_NAME.test(key.slice(key.lastIndexOf(".") + 1));

/** Sections whose settings are of an address, which can hold a sign-in as well. */
const OF_ADDRESS: ReadonlySet<string> = new Set(["url", "http", "credential", "remote", "includeif"]);
/** The name of a setting as it may be shown: "url.….insteadof" for one of an address. */
function nameShown(key: string): string {
  const [first, last] = [key.indexOf("."), key.lastIndexOf(".")];
  const middle = key.slice(first + 1, Math.max(first + 1, last));
  return middle && (OF_ADDRESS.has(key.slice(0, first)) || /:\/\/|@/.test(middle)) ? `${key.slice(0, first)}.….${key.slice(last + 1)}` : key;
}

// ------------------------------------------------------------------ the hooks

/** A file in the hooks folder; `runs`: git could start it as a hook. */
interface HookFile {
  /** Its path in the hooks folder, with "/". */
  rel: string;
  mode: number;
  hash: string;
  runs: boolean;
}

/** The hooks folder cannot be read whole; the message is the reason, as a sentence. */
class HooksProblem extends Error {}

const inside = (dir: string, p: string): string | null => {
  const rel = path.relative(dir, p);
  return rel === ".." || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel) ? null : rel.split(path.sep).join("/");
};

/** The folders whose hooks a commit can start: the one git takes them from, when the repository names it or holds it, and the repository's own when the person's settings name another. */
function hooksFolders(place: GitPlace): string[] {
  const own = path.join(place.common, "hooks");
  const named = place.settings.findLast((s) => s.key === "core.hookspath");
  if (!named || named.value === null) return [own];
  // Git reads the value ("~/", a path from the top folder); it is given again because dp's own commands turn hooks off.
  const said = gitText(place.top, ["-c", `core.hooksPath=${named.value}`, "rev-parse", "--git-path", "hooks"]).replace(/\n$/, "");
  const dir = path.resolve(place.top, said);
  if (ofRepository(named)) return [dir];
  const at = fs.existsSync(dir) ? fs.realpathSync.native(dir) : dir;
  return at !== own && (inside(place.top, at) !== null || inside(place.common, at) !== null) ? [dir, own] : [own];
}

/** Every file of the hooks folder, sub-folders and what links lead to included, sorted. Throws a HooksProblem when that is too much, or something cannot be read. */
function hookFiles(dir: string): HookFile[] {
  const out: HookFile[] = [];
  let entries = 0;
  let bytes = 0;
  const look = (at: string, rel: string): void => {
    for (const name of fs.readdirSync(at).sort()) {
      const [file, relName] = [path.join(at, name), rel ? `${rel}/${name}` : name];
      if (++entries > HOOK_FILES_MAX) throw new HooksProblem(`The repository's hooks folder holds more than ${HOOK_FILES_MAX} files`);
      const st = fs.statSync(file, { throwIfNoEntry: false }); // a link counts as what it leads to
      if (st?.isDirectory()) {
        look(file, relName);
        continue;
      }
      if (!st?.isFile()) {
        // A link to nowhere, or something that is no file: git cannot start it, but it is part of what was shown.
        out.push({ rel: relName, mode: 0, hash: "", runs: false });
        continue;
      }
      bytes += st.size;
      if (bytes > HOOK_BYTES_MAX) throw new HooksProblem(`The files in the repository's hooks folder are larger than ${HOOK_BYTES_MAX / 1024 / 1024} MB together`);
      const mode = st.mode & 0o777;
      out.push({ rel: relName, mode, hash: crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex"), runs: rel === "" && (mode & 0o111) !== 0 && !name.endsWith(".sample") });
    }
  };
  try {
    if (fs.statSync(dir, { throwIfNoEntry: false })?.isDirectory()) look(dir, "");
  } catch (e) {
    if (e instanceof HooksProblem) throw e;
    throw new HooksProblem("A file in the repository's hooks folder cannot be read");
  }
  return out;
}

// ------------------------------------------------------------------ what the repository names

/** What the repository names, before anyone was asked. */
export interface NamedPrograms {
  hash: string;
  list: GitProgram[];
}

/**
 * The programs of the repository; null: it names none. A `Refused` when dp cannot read them all, so nobody could be shown what would
 * run. `mask`: takes secrets out of a text that is shown (null: it could not, and the text is left out).
 */
export function programsOf(place: GitPlace, mask: (text: string) => string | null): NamedPrograms | Refused<EitherRefusal> | null {
  const settings = place.settings.filter((s) => ofRepository(s) && !harmless(s));
  let hooks: { dir: string; files: HookFile[] }[];
  try {
    hooks = hooksFolders(place).map((dir) => ({ dir, files: hookFiles(dir) }));
  } catch (e) {
    if (!(e instanceof HooksProblem)) throw e;
    return refuse("outside", `${e.message}, so dP cannot show you all that git would start. Use git itself for this repository.`);
  }
  const runs = hooks.flatMap(({ dir, files }) => files.filter((f) => f.runs).map((f) => ({ rel: f.rel, file: path.join(dir, ...f.rel.split("/")) })));
  if (!settings.length && !runs.length) return null;

  /** A file as a person finds it from the repository's folder. Another place is not named: an answer holds no absolute path. */
  const shown = (file: string | null): string => {
    if (file === null) return "the repository's settings";
    const git = inside(place.common, file) ?? inside(place.gitDir, file);
    if (git !== null) return `.git/${git}`;
    return inside(place.top, file) ?? `${path.basename(file)}, a file outside the repository`;
  };
  /** Without secrets, on one line, each run of spaces as one (many of them could push the rest out of sight), and what is cut off is counted. */
  const clean = (text: string): string | undefined => {
    const masked = mask(text);
    if (masked === null) return undefined;
    const line = [...terminalLine(masked).replace(/\s+/g, " ").trim()];
    const over = line.length - SHOWN_MAX;
    return over > 0 ? `${line.slice(0, SHOWN_MAX).join("")}… (${over} more character${over === 1 ? "" : "s"})` : line.join("");
  };
  const valueOf = (s: GitSetting): string | undefined => {
    const own = s.file !== null && [place.common, place.gitDir, place.top].some((dir) => inside(dir, s.file!) !== null); // not null: checked just before
    return s.value === null || maySignIn(s.key) || !own ? undefined : clean(s.value);
  };
  const list: GitProgram[] = [
    ...runs.map(({ rel, file }): GitProgram => ({ kind: "hook", name: clean(rel) ?? "…", from: clean(shown(file)) ?? "…" })),
    ...settings.map((s): GitProgram => {
      const value = valueOf(s);
      return { kind: "setting", name: clean(nameShown(s.key)) ?? `${s.key.slice(0, s.key.indexOf("."))}.…`, from: clean(shown(s.file)) ?? "…", ...(value === undefined ? {} : { value }) };
    }),
  ];
  const all = { hooks: hooks.map(({ dir, files }) => [dir, files.map((f) => [f.rel, f.mode, f.hash])]), settings: settings.map((s) => [s.scope, s.key, s.value]) };
  return { hash: crypto.createHash("sha256").update(JSON.stringify(all)).digest("hex"), list };
}

// ------------------------------------------------------------------ the OK

/** The OK given here for this repository, or null: none, or the record of them cannot be used. */
function acceptedFor(place: GitPlace, dir?: string): { hash: string; elsewhere: boolean } | null {
  try {
    const entry = readAccepted(RECORD, recordFile(RECORD, dir))[folderKey(place.common)];
    return entry ? { hash: entry.hash, elsewhere: entry.elsewhere === true } : null;
  } catch {
    return null;
  }
}

/** The programs with the OK that was given for exactly these. `canAccept`: the person who asks may give one. */
export function withOk(place: GitPlace, named: NamedPrograms, canAccept: boolean): GitPrograms {
  const ok = acceptedFor(place);
  const accepted = ok?.hash === named.hash;
  return { ...named, accepted, elsewhere: accepted && ok.elsewhere, canAccept };
}

/** Record that somebody on this computer accepted the programs with this hash. A ModelError when the record cannot be used. */
export function acceptPrograms(place: GitPlace, hash: string, elsewhere: boolean, now: () => Date = () => new Date()): void {
  const file = recordFile(RECORD);
  const entries = readAccepted(RECORD, file);
  entries[folderKey(place.common)] = { hash, at: now().toISOString(), ...(elsewhere ? { elsewhere: true } : {}) };
  writeAccepted(RECORD, file, entries);
}

/**
 * Forget the OK for the repository at `common` (the real path of its folder), whether it is there or not: another repository at that place,
 * with the same programs in it, is not the one somebody accepted. Never throws: a record that cannot be used accepts nothing either.
 */
export function forgetPrograms(common: string): void {
  try {
    const file = recordFile(RECORD);
    const { [common]: entry, ...others } = readAccepted(RECORD, file);
    if (entry) writeAccepted(RECORD, file, others);
  } catch {
    // nothing is accepted then
  }
}

/** What a terminal says of an OK it was just given, before the list. One OK holds for commits and pushes: it is for what the repository names, whatever starts it. */
export const acceptedText = (elsewhere: boolean): string =>
  elsewhere ? "Accepted for every commit and push from dP, whoever asks for it and on whichever computer:" : "Accepted for commits and pushes made on this computer:";

export const NOT_ACCEPTED_YET = "This repository starts programs of its own when dP commits, and nobody has accepted them on the computer that runs dP yet.";
export const NOT_FROM_ELSEWHERE =
  "This repository starts programs of its own. They are accepted only for commits and pushes made on the computer that runs dP by someone with the permission `hub.admin`. Such a person can allow the others too: there, under Commit… on the History page, or with `dp commit --accept-programs --also-elsewhere`.";

/** The same two for a push. */
export const NOT_ACCEPTED_FOR_PUSH = "This repository starts programs of its own when dP asks its remote or pushes, and nobody has accepted them on the computer that runs dP yet.";
const NOT_FROM_ELSEWHERE_FOR_PUSH =
  "This repository starts programs of its own. They are accepted only for commits and pushes made on the computer that runs dP by someone with the permission `hub.admin`. Such a person can allow the others too: there, under Push… on the History page, or with `dp push --accept-programs --also-elsewhere`.";

/** Why these programs must not start for this request, or null. `here`: a person with `hub.admin` made it on the computer that runs dp. */
export function programsRefusal(programs: GitPrograms | null, here: boolean, by: "commit" | "push" = "commit"): Refused<EitherRefusal> | null {
  if (programs === null) return null;
  if (!programs.accepted) return refuse("programs", by === "push" ? NOT_ACCEPTED_FOR_PUSH : NOT_ACCEPTED_YET);
  return here || programs.elsewhere ? null : refuse("programs", by === "push" ? NOT_FROM_ELSEWHERE_FOR_PUSH : NOT_FROM_ELSEWHERE);
}

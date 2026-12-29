/**
 * Which files of the model folder are not as in the last commit (DRF-07). dp works it out itself: `git status` and `git diff` can
 * start the programs that a repository's settings name (gitRun.ts), and a person looks at this before they were asked about any.
 *
 * The IDs in HEAD's tree are compared with the ones git would give the files on disk, for the files that git lists there: what it
 * tracks, and what is new and not ignored. Only the content counts, and whether a file is a link: a link is its target's name, and is
 * never followed.
 *
 * A change that git would not see must not be listed: the commit would hold less than was shown, or nothing.
 *
 * - Line ends: a file with CRLF that is the committed one with LF counts as unchanged, whatever the settings say.
 * - Links on a disk without them (`core.symlinks` off) are plain files that hold the target's name, and count as links.
 * - Left to git, and said (`unsure`): a file that git keeps as something else than its bytes (Git LFS, a filter, an encoding) and that
 *   HEAD has, because dp cannot tell whether it changed; a changed file that git was told to leave as it is (skip-worktree); and one that
 *   git has although dp keeps it out of git (`import/`: excerpts of the code, and what people typed). That such a file is gone is
 *   committed like any other.
 * - Left out: what is in a `.dp` folder or in a repository of its own, files that dp is just writing, and what dp keeps out of git and git
 *   does not have, also when the `.gitignore` in `import/` is gone.
 */

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { keptOutOfGit } from "../import/keptOut.js";
import { nameInLine } from "../shared/commitWords.js";
import type { CommitFile, LeftToGit } from "../shared/types.js";
import { keptInAnotherForm } from "./git.js";
import { isTrue, refuse, settingOf, type GitPlace, type Refused } from "./gitPlace.js";
import { gitText, lsTree, type TreeEntry } from "./gitRun.js";
import { WORKSPACE_FILE } from "./project.js";
import { entryAt } from "./util.js";

/** More than this is not for dp to go through at each look. */
export const FILES_MAX = 20_000;
export const HASH_BYTES_MAX = 1024 ** 3;

export interface ChangedFile extends CommitFile {
  /** The IDs a commit of it as it is may have: its bytes, and the same with LF for CRLF when that differs. Empty for a file that is gone. */
  ids: string[];
  /** Git does not know it yet, so it must be told of it before it can commit it. */
  unknown: boolean;
  /** Git keeps it in another form, so its ID in a commit says nothing. */
  otherForm: boolean;
  /** It is gone, and a folder has its name now. For git the path would mean all that is in there; the new files in it take its place. */
  folderNow: boolean;
}

/** The model folder against the last commit. */
export interface FolderChanges {
  /** Sorted by path. */
  files: ChangedFile[];
  /** Files that changed, or may have, and that a commit from dp would not hold. Sorted by path. */
  unsure: LeftToGit[];
}

// ------------------------------------------------------------------ the ID of a file

type Algo = "sha1" | "sha256";

/** A larger file is read piece by piece. */
const WHOLE_BYTES_MAX = 32 * 1024 * 1024;
const PIECE = 4 * 1024 * 1024;

const idOf = (algo: Algo, data: Buffer): string => crypto.createHash(algo).update(`blob ${data.length}\0`).update(data).digest("hex");

/** The content with each CRLF as LF; null when it has none. */
function withLf(data: Buffer): Buffer | null {
  if (!data.includes("\r\n")) return null;
  const out = Buffer.allocUnsafe(data.length);
  let [n, from] = [0, 0];
  for (let at = data.indexOf("\r\n"); at >= 0; at = data.indexOf("\r\n", from)) {
    n += data.copy(out, n, from, at);
    from = at + 1; // the LF stays
  }
  n += data.copy(out, n, from);
  return out.subarray(0, n);
}

/** What git would call this content: `ids` of a ChangedFile. */
export function contentIds(algo: Algo, data: Buffer): string[] {
  const lf = withLf(data);
  return [idOf(algo, data), ...(lf ? [idOf(algo, lf)] : [])];
}

/** The bytes of an open file from its start, piece by piece; a piece holds until the next one. */
function* piecesOf(fd: number): Generator<Buffer> {
  const piece = Buffer.allocUnsafe(PIECE);
  let at = 0;
  for (let n = fs.readSync(fd, piece, 0, PIECE, at); n > 0; n = fs.readSync(fd, piece, 0, PIECE, at)) {
    at += n;
    yield piece.subarray(0, n);
  }
}

const [LF, CR] = [10, 13];

/** `contentIds` of a file too large to hold at once. The ID starts with the size, so what is dropped is counted before it is hashed. */
function largeIds(algo: Algo, fd: number, size: number): string[] {
  const raw = crypto.createHash(algo).update(`blob ${size}\0`);
  let [pairs, last] = [0, 0];
  for (const piece of piecesOf(fd)) {
    raw.update(piece);
    for (let at = piece.indexOf(LF); at >= 0; at = piece.indexOf(LF, at + 1)) if ((at ? piece[at - 1] : last) === CR) pairs++;
    last = piece.at(-1) ?? last;
  }
  if (!pairs) return [raw.digest("hex")];
  const lf = crypto.createHash(algo).update(`blob ${size - pairs}\0`);
  let held = false; // the CR at the end of a piece: what follows it is in the next one
  for (const piece of piecesOf(fd)) {
    if (held && piece[0] !== LF) lf.update("\r");
    held = piece.at(-1) === CR;
    const body = held ? piece.subarray(0, -1) : piece;
    lf.update(withLf(body) ?? body);
  }
  if (held) lf.update("\r");
  return [raw.digest("hex"), lf.digest("hex")];
}

/** The same for a plain file on disk. Throws when it cannot be read, or is no plain file any more. */
function fileIds(algo: Algo, file: string): string[] {
  const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
  try {
    const st = fs.fstatSync(fd);
    if (!st.isFile()) throw new Error("not a plain file");
    return st.size <= WHOLE_BYTES_MAX ? contentIds(algo, fs.readFileSync(fd)) : largeIds(algo, fd, st.size);
  } finally {
    fs.closeSync(fd);
  }
}

/** IDs of files that were read before, by path, for the stamp they had then. The oldest go first. */
const known = new Map<string, { stamp: string; ids: string[] }>();
const KNOWN_MAX = 50_000;
/** A file that changed this short a time ago can change again without its stamp showing it. */
const SETTLED_MS = 2000;

// ------------------------------------------------------------------ the folder

/** Files that dp writes beside the real one and renames (util.ts, attachments.ts), and a draft that is not there yet or on its way out (`hiddenName`, draftFiles.ts). */
const HALF_WRITTEN = [/^\..+\.\d+\.[0-9a-f]{12}\.tmp$/, /^\..+\.\d+\.\d+\.[0-9a-z]+\.tmp$/, /^tmp-[0-9a-f]+\.part$/, /^\..+\.[0-9a-f]{12}\.(?:new|gone)$/];

/** Whether dp leaves this path alone: a private folder, a half-written file, or a name that is no text. */
const leftOut = (rel: string): boolean => rel.includes("\uFFFD") || rel.split("/").some((part) => part.toLowerCase() === ".dp" || HALF_WRITTEN.some((re) => re.test(part)));

/** What git lists in the folder: the first letter of each path's state in `ls-files -t`. A repository of its own ends in "/" and is left out. */
function listed(place: GitPlace): Map<string, string> {
  const out = new Map<string, string>();
  for (const row of gitText(place.top, ["ls-files", "-z", "-t", "--cached", "--others", "--exclude-standard", "--", place.prefix]).split("\0")) {
    if (row && !row.endsWith("/")) out.set(row.slice(2), row.slice(0, 1));
  }
  return out;
}

/** The files of the model folder in a commit, by their path from the top folder. Links and submodules included; none before the first commit. */
export const treeOf = (place: GitPlace, sha: string | null): Map<string, TreeEntry> =>
  new Map(sha === null ? [] : lsTree(place.top, ["-r", "--full-tree", sha, "--", place.prefix]).map((e) => [e.path, e]));

const byUnit = (a: { path: string }, b: { path: string }): number => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
const LINK_MODE = "120000";

/** Compare the model folder with the commit `head` (null: there is none yet). Throws what the git reader throws. */
export function folderChanges(place: GitPlace, head: string | null): FolderChanges | Refused {
  const algo: Algo = settingOf(place.settings, "extensions.objectformat")?.toLowerCase() === "sha256" ? "sha256" : "sha1";
  const tree = treeOf(place, head);
  const list = listed(place);
  const main = `${place.prefix}${WORKSPACE_FILE}`;
  if (!tree.has(main) && !list.has(main) && fs.existsSync(path.join(place.top, main))) {
    return refuse("ignored", "Git ignores the model folder here (a .gitignore says so), so there is nothing dp could commit. Take architecture/ out of the .gitignore first.");
  }
  if ([...list.values()].includes("M")) return refuse("in-progress", "Some files in architecture/ still have conflicts from a merge. Solve them with git, then commit.");
  const paths = new Set([...tree.keys(), ...list.keys()]);
  if (paths.size > FILES_MAX) return refuse("too-large", `The model folder holds more than ${FILES_MAX.toLocaleString("en")} files. Commit with git.`);

  /** The folders on the way to a file, each looked at once: the first that is a link; null: none is. */
  const links = new Map<string, string | null>([[place.prefix.slice(0, -1), null]]);
  const linkAbove = (file: string): string | null => {
    const dir = path.posix.dirname(file);
    let link = links.get(dir);
    if (link === undefined) {
      link = linkAbove(dir) ?? (entryAt(path.join(place.top, dir))?.isSymbolicLink() ? dir : null);
      links.set(dir, link);
    }
    return link;
  };

  const symlinks = settingOf(place.settings, "core.symlinks");
  const noLinks = symlinks !== undefined && !isTrue(symlinks);
  const files: ChangedFile[] = [];
  const unsure: LeftToGit[] = [];
  let bytes = 0;
  for (const file of paths) {
    const rel = file.slice(place.prefix.length);
    const was = tree.get(file);
    const state = list.get(file);
    const keptOut = keptOutOfGit(rel);
    if (leftOut(rel) || was?.type === "commit" || (keptOut && !was && (state === "?" || state === undefined))) continue;
    const link = linkAbove(file);
    // Git would write to, or read from, where the link leads.
    if (link !== null) return refuse("outside", `The folder ${nameInLine(link.slice(place.prefix.length))}/ in architecture/ is a link now, and git has files in it. Commit with git.`);
    const at = path.join(place.top, file);
    const st = entryAt(at);
    if (!st || !(st.isFile() || st.isSymbolicLink())) {
      // Gone, unless git itself left it out of this work tree ("S", a sparse checkout).
      if (was && state !== "S") files.push({ path: rel, change: "removed", ids: [], unknown: false, otherForm: false, folderNow: st?.isDirectory() ?? false });
      continue;
    }
    // A person took it out of git and kept it; now git ignores it.
    if (state === undefined) continue;
    let ids: string[];
    if (st.isSymbolicLink()) ids = [idOf(algo, fs.readlinkSync(at, { encoding: "buffer" }))];
    else {
      const stamp = [algo, st.size, st.mtimeNs, st.ctimeNs, st.ino].join(" ");
      const hit = known.get(at);
      if (hit?.stamp === stamp) ids = hit.ids;
      else {
        bytes += Number(st.size);
        if (bytes > HASH_BYTES_MAX) return refuse("too-large", "The model folder holds more than 1 GB of files that dp has not looked at yet. Commit with git.");
        ids = fileIds(algo, at);
        known.delete(at);
        if (Date.now() - Number(st.ctimeMs) > SETTLED_MS) known.set(at, { stamp, ids });
        if (known.size > KNOWN_MAX) known.delete(known.keys().next().value!); // it holds more than one
      }
    }
    const sameKind = was !== undefined && ((was.mode === LINK_MODE) === st.isSymbolicLink() || (noLinks && st.isFile()));
    if (sameKind && ids.includes(was.id)) continue;
    if (keptOut) unsure.push({ path: rel, why: "kept-out" });
    // "S" and here all the same: git commits it by no name.
    else if (state === "S") unsure.push({ path: rel, why: "skip-worktree" });
    else files.push({ path: rel, change: was ? "changed" : "added", ids, unknown: state === "?", otherForm: false, folderNow: false });
  }
  /** Every folder on the way to one of the files. */
  const folders = new Set<string>();
  for (const f of files) for (let dir = path.posix.dirname(f.path); dir !== "." && !folders.has(dir); dir = path.posix.dirname(dir)) folders.add(dir);
  const empty = files.find((f) => f.folderNow && !folders.has(f.path));
  if (empty) return refuse("outside", `The file ${nameInLine(empty.path)} in architecture/ is a folder now, and git would take nothing in it. Commit with git.`);

  const other = keptInAnotherForm(
    place.top,
    files.filter((f) => f.change !== "removed").map((f) => place.prefix + f.path),
  );
  for (const f of files) f.otherForm = other.has(place.prefix + f.path);
  const cannotTell = (f: ChangedFile): boolean => f.change === "changed" && f.otherForm;
  unsure.push(...files.filter(cannotTell).map((f): LeftToGit => ({ path: f.path, why: "other-form" })));
  return { files: files.filter((f) => !cannotTell(f)).sort(byUnit), unsure: unsure.sort(byUnit) };
}

/**
 * Where the code level reads source files from: the code folder on disk, a draft's planned code
 * edits laid over it, or a git commit. Code diagrams, code compare and the coding plan all read
 * through a `CodeSource`, so they work the same for every model version.
 *
 * Paths are relative to the code root, with "/" separators. Disk access stays confined to the
 * code root (symlinks resolved). A hidden path (a segment that starts with ".", such as .git, .env
 * or .ssh) is never written, planned or opened. It is read and listed only where the source's rule
 * covers it (`CodeSource.dots`, dotPaths.ts), and only under its own name: no link leads to or from
 * a hidden path.
 */

import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { BUILT_IN_DOTS, neverDot, NO_DOTS, type DotRule } from "./dotPaths.js";
import { gitBytes, gitText as git } from "./gitRun.js";
import { atomicWrite, isHidden, isObj, keptAnswer, realFresh, realLoose, realpathsKept, stableJson } from "./util.js";
import { ModelError, normpath } from "./modelEdits.js";

export const MAX_BYTES = 1_000_000;

/** Folders no code reader walks into (by name, below where the walk starts): dependencies, tool output and caches, not the system's own code. */
export const SKIP_DIRS = new Set(["__pycache__", "node_modules", ".git", ".venv", "venv", "dist", "build", ".idea"]);

/** A file listing (`files`, `filesOf`) gives at most this many paths unless asked for another number: no walk is uncapped (Wave 5a). */
export const FILES_MAX = 50_000;

/** One `readMany` (or `readFiles`) reads at most this many bytes of text in all (64 MB): it ends before the file that would pass it. */
export const READ_MANY_MAX_BYTES = 64 * 1024 * 1024;

/** What a file listing (`files`, `filesOf`) gives. */
export interface FileListOptions {
  /** Only the files at or under this path (a folder, or one file), relative to the root; default: the whole root. */
  under?: string;
  /** At most this many paths (default FILES_MAX); a walk stops once it has them. Ask for one more to learn whether there are more. */
  max?: number;
  /**
   * Paths left out, with everything below them: a folder it names is not walked, and a file it names is not listed or
   * counted towards `max`. It is asked of `under` too (the listing is then empty). `hideFolders` (codeView.ts) passes its test.
   */
  skip?: (rel: string) => boolean;
}

export interface CodeEntry {
  name: string;
  type: "dir" | "file";
}

export interface CodeSource {
  /** False when there is no code to read (no code folder, or not available in that version). */
  readonly hasRoot: boolean;
  /** Shown in messages, e.g. "the code folder", "git main (a1b2c3d)". */
  readonly label: string;
  /**
   * Which dot paths the source reads and lists (dotPaths.ts); absent: every dot path is closed. Whatever reads through the
   * source, or judges a path of it (the file gate, a walk, a route), asks this rule, so they always agree about a path.
   */
  readonly dots?: DotRule;
  kind(rel: string): "file" | "dir" | null;
  /** Direct children of a folder ("" is the root). A dot name is given only when `dots` covers it. */
  list(rel: string): CodeEntry[];
  /** Text of a file (at most MAX_BYTES), or null if it does not exist. */
  read(rel: string): string | null;
  /**
   * The size of a file in bytes, found without reading its text (null: no such file). The code viewer refuses a file over
   * MAX_BYTES with `tooLargeMessage` rather than show it cut; the code level and BMO's excerpts read its first MAX_BYTES (SEC-02).
   */
  sizeOf?(rel: string): number | null;
  /**
   * Where `rel` really is, relative to the code root, after symlinks are resolved (null: not readable). Only
   * sources that can hold links have it; a rule that closes a path (must-not-open, deny-list) must hold for this
   * path too, or a link would open what the rule closes.
   */
  resolved?(rel: string): string | null;
  /**
   * The files of the source, relative to the root, sorted (plain string order), in one listing (Wave 5a: code search and the
   * key-code checks): files only, no dot path that `dots` does not cover, nothing inside a SKIP_DIRS folder below `under`, at
   * most `max` (default FILES_MAX). Optional: `filesOf` walks a source without it through `list`. The code folder walks each real folder once
   * (by device and inode; a folder reached only through a link is walked after every real one, and only when the link
   * stays inside the code root); a git version answers from the one `ls-tree` it loads and lists no links or submodules.
   */
  files?(opts?: FileListOptions): string[];
  /**
   * The texts of several files, in the order given (Wave 5a): null for a file that is not there, cannot be read, or is over
   * MAX_BYTES bytes (never read in part; `read` gives the first MAX_BYTES of one). The listing ends early, before the file
   * that would take the texts past `maxBytes` (default READ_MANY_MAX_BYTES), so a caller sees from the paths not given that
   * the cap cut it (a caller that reads in rounds passes what is left of the cap).
   * Optional: `readFiles` reads a source without it through `read` by the same rules. A git version reads them with one
   * `git cat-file --batch` (and one `--batch-check` for the sizes it does not know yet) and keeps the texts out of its
   * cache, so a search starts a fixed number of processes whatever the number of files.
   */
  readMany?(rels: readonly string[], maxBytes?: number): Iterable<[string, string | null]>;
}

/**
 * What a code reader may open and how its text may be shown (Wave 5a): code search and the key-code checks read only through
 * it. The caller gives it (BMO's file gate, `src/assistant/fileGate.ts`), because core never imports from the assistant.
 */
export interface CodeGate {
  /** True when the file may be read: not a dot path the source's rule closes, closed by the intake, denied by name or outside the code root (links checked). */
  allows(rel: string): boolean;
  /**
   * Why the gate's rules close the path whether or not a file is there (a closed dot path, closed by the intake or the ignore list, a
   * deny-listed name, the project's own folders, outside the code root; for a link, its real path held to the same rules), or
   * null when they do not. The answer never depends on whether the file exists (a link whose target is not there is judged by
   * where it points, `realFresh`), and never names a link's real path.
   */
  closed(rel: string): string | null;
  /** The text as it may be shown, with secret values masked; null when it cannot be masked (then it is left out, never shown raw). */
  mask(rel: string, text: string): string | null;
}

export const sha1 = (text: string): string => createHash("sha1").update(text, "utf-8").digest("hex");

/** A clean relative path, or null for anything that leaves the root. */
export function cleanRel(rel: string): string | null {
  const p = normpath(rel.replace(/\\/g, "/").trim());
  if (p === "." || p === "") return "";
  if (p.startsWith("/") || p === ".." || p.startsWith("../") || /^[A-Za-z]:/.test(p)) return null;
  return p;
}

export const HIDDEN_MESSAGE = "Hidden files and folders (names starting with a dot) cannot be opened here.";
export const OUTSIDE_MESSAGE = "That path is outside the code folder.";

/** The refusal of a code file over MAX_BYTES, to open or to save (SEC-02): its real size in bytes, and what to do instead. */
export function tooLargeMessage(bytes: number): string {
  return `The file is ${bytes.toLocaleString("en-US")} bytes; dp opens and saves code files of up to ${MAX_BYTES.toLocaleString("en-US")} bytes (1 MB). Edit it outside dp.`;
}

// The hidden-path rule lives in util.ts so the model rules (modelEdits.ts) share it without an import cycle.
export { isHidden };

/** A clean relative path that stays inside the code root and is not hidden; ModelError otherwise. For a path that is written, planned or opened. */
export const codeRel = (rel: string): string => shownRel(rel, {});

/** `codeRel` for a path that is only read or listed through `source`: a dot path its rule covers, as a file or as a folder, passes too. */
export function shownRel(rel: string, source: Pick<CodeSource, "dots">): string {
  const p = cleanRel(rel);
  if (p === null) throw new ModelError(OUTSIDE_MESSAGE);
  if (closedDot(source.dots ?? NO_DOTS, p)) throw new ModelError(HIDDEN_MESSAGE);
  return p;
}

export const PROTECTED_MESSAGE =
  "That path is inside the project's architecture/ or .dp/ folder, which hold the model, its review state and the settings. A code edit cannot change them: they change through dp.";

/**
 * Whether `rel` (under `codeRoot`, symlinks resolved) is, or is inside, one of `folders` (absolute paths of
 * the project's own folders: its `architecture/` folder and `.dp/`). The code folder is often the project folder
 * itself, so a code edit could otherwise rewrite the review state of a draft, or the model.
 */
export function inProtectedFolder(codeRoot: string | null, rel: string, folders: string[]): boolean {
  if (codeRoot === null) return false;
  const target = realFresh(path.resolve(realFresh(codeRoot), rel));
  return folders.some((f) => {
    const dir = realFresh(f);
    return target === dir || target.startsWith(dir + path.sep);
  });
}

/**
 * A test of whether a path (relative to the code root) lies in one of `folders` (relative to the code root; "" is all of
 * it), such as the project's own folders (`ownFolders` in project.ts), which code search and BMO's doc walk never read.
 * It holds on the path as given and on the path it really is once links are resolved (`source.resolved`), so a link into
 * one of the folders is caught too; a folder that is itself a link counts by its real path as well. The folders are
 * resolved once, when the test is made.
 */
export function inFolders(source: Pick<CodeSource, "resolved">, folders: readonly string[]): (rel: string) => boolean {
  const all = new Set<string>();
  for (const f of folders) {
    const p = cleanRel(f);
    if (p === null) continue; // outside the code root: no code path lies in it
    const real = source.resolved?.(p);
    if (p === "" || real === "") return () => true;
    all.add(p);
    if (real !== undefined && real !== null) all.add(real);
  }
  if (!all.size) return () => false;
  const within = (p: string): boolean => {
    for (const f of all) if (p === f || p.startsWith(`${f}/`)) return true;
    return false;
  };
  return (rel) => {
    const p = cleanRel(rel);
    // A path that leaves the code root, or is absolute, is never shown as code: no other spelling gets past the test.
    if (p === null) return true;
    if (within(p)) return true;
    const real = source.resolved?.(p);
    return real !== undefined && real !== null && real !== p && within(real);
  };
}

/** Refuse content that could not be opened again (reads stop at MAX_BYTES). */
export function checkSize(content: string): void {
  const bytes = Buffer.byteLength(content, "utf-8");
  if (bytes > MAX_BYTES) throw new ModelError(tooLargeMessage(bytes));
}

// ------------------------------------------------------------------ many files at once (Wave 5a)

const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** Whether `rel` is `start` or lies under it ("" holds everything). */
function isUnder(rel: string, start: string): boolean {
  return start === "" || rel === start || rel.startsWith(`${start}/`);
}

/** Whether a folder of `rel` below `start` is a SKIP_DIRS folder (the file's own name never counts, nor the folders of `start`). */
function skippedBelow(rel: string, start: string): boolean {
  const folders = (start === "" ? rel : rel.slice(start.length + 1)).split("/");
  folders.pop();
  return folders.some((name) => SKIP_DIRS.has(name));
}

/** Whether `dots` closes `rel` both as a file and as a folder. */
const closedDot = (dots: DotRule, rel: string): boolean => !dots.file(rel) && !dots.folder(rel);

/** Where a listing starts and how much it gives, or null when it gives nothing (a path outside the root, a dot path `dots` closes, or no room). */
function listStart(opts: FileListOptions, dots: DotRule): { start: string; max: number; skip: (rel: string) => boolean } | null {
  const max = opts.max ?? FILES_MAX;
  const start = cleanRel(opts.under ?? "");
  const skip = opts.skip ?? (() => false);
  return start === null || closedDot(dots, start) || max <= 0 || skip(start) ? null : { start, max, skip };
}

/** The files of a source (see `CodeSource.files`): its own listing when it has one, else a walk through `list` by the same rules. */
export function filesOf(source: CodeSource, opts: FileListOptions = {}): string[] {
  return source.files ? source.files(opts) : walkList(source, opts);
}

/** A walk through `list` goes no deeper than this many folders (a link loop in a source that cannot say where its links lead ends here). */
const WALK_DEPTH_MAX = 64;

/** `filesOf` for a source with no listing of its own: depth first, by name; a folder whose real path (`resolved`) was walked already is not walked again. */
function walkList(source: CodeSource, opts: FileListOptions): string[] {
  const dots = source.dots ?? NO_DOTS;
  const at = listStart(opts, dots);
  if (!at || !source.hasRoot) return [];
  const kind = source.kind(at.start);
  if (kind === "file") return at.start ? [at.start] : [];
  if (kind !== "dir") return [];
  const out: string[] = [];
  const seen = new Set<string>();
  const stack = [at.start];
  for (let dir = stack.pop(); dir !== undefined; dir = stack.pop()) {
    const real = source.resolved ? source.resolved(dir) : dir;
    if (real === null || seen.has(real)) continue;
    seen.add(real);
    const folders: string[] = [];
    for (const e of [...source.list(dir)].sort((a, b) => cmp(a.name, b.name))) {
      const rel = dir ? `${dir}/${e.name}` : e.name;
      if (!(e.type === "file" ? dots.file(rel) : dots.folder(rel)) || at.skip(rel)) continue;
      if (e.type === "file") {
        out.push(rel);
        if (out.length >= at.max) return out.sort(cmp);
      } else if (!SKIP_DIRS.has(e.name) && rel.split("/").length <= WALK_DEPTH_MAX) folders.push(rel);
    }
    for (const f of folders.reverse()) stack.push(f);
  }
  return out.sort(cmp);
}

/**
 * The texts of several files (see `CodeSource.readMany`): the source's own batch read when it has one, else `read` file by
 * file by the same rules (null for a file over MAX_BYTES; the listing ends before the file that would pass READ_MANY_MAX_BYTES).
 */
export function readFiles(source: CodeSource, rels: readonly string[], maxBytes = READ_MANY_MAX_BYTES): Iterable<[string, string | null]> {
  return source.readMany ? source.readMany(rels, maxBytes) : readEach(source, rels, maxBytes);
}

function* readEach(source: CodeSource, rels: readonly string[], maxBytes: number): Generator<[string, string | null], void, undefined> {
  let total = 0;
  for (const rel of rels) {
    const size = source.sizeOf ? source.sizeOf(rel) : undefined;
    let text = size === null || (size !== undefined && size > MAX_BYTES) ? null : source.read(rel);
    const bytes = text === null ? 0 : (size ?? Buffer.byteLength(text, "utf-8"));
    // With no size to go by, the text's own bytes decide, and a text as long as the read limit may have been cut: both count as over the limit.
    if (text !== null && size === undefined && (bytes > MAX_BYTES || text.length >= MAX_BYTES)) text = null;
    if (text !== null) {
      if (total + bytes > maxBytes) return;
      total += bytes;
    }
    yield [rel, text];
  }
}

// ------------------------------------------------------------------ disk

function inside(root: string, target: string): boolean {
  const rel = path.relative(root, target);
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

/** Folders that hold dp's own private files (users, credentials) or git's (whose config can run commands). */
const PRIVATE_DIRS = new Set([".dp", ".git"]);

/** True if the absolute path `abs` is, or is inside, a `.dp` or `.git` folder. */
export function inPrivateFolder(abs: string): boolean {
  return abs.split(/[\\/]/).some((part) => PRIVATE_DIRS.has(part.toLowerCase()));
}

export const PRIVATE_ROOT_MESSAGE = "The code folder is inside a .dp or .git folder, so its files cannot be opened here.";

/** Resolve `rel` under the code root, refusing anything that escapes it or is hidden (checked
 *  on the path given and after symlinks are resolved, so a link to .git/config is refused too). A code
 *  root that is, or is inside, a .dp or .git folder is refused as a whole (defence in depth: no setting
 *  should lead there). Every write and every open of a code file uses this one: no dot path passes it. */
export function safePath(codeRoot: string | null, rel: string): string {
  return safeTarget(codeRoot, rel, NO_DOTS, true).target;
}

/** `safePath` for a read: a dot path that `dots` covers passes too, under its own name only (see `checkTarget`). Never for a write or an open. */
export function readPath(codeRoot: string | null, rel: string, dots: DotRule): string {
  return safeTarget(codeRoot, rel, dots, true).target;
}

/** What `safeTarget` found: the code root's real path, the target's, and the target's relative to the root (with "/"). */
interface SafeTarget {
  root: string;
  target: string;
  rel: string;
}

/**
 * `readPath` with the code root's real path it checked against, so a caller that needs both resolves the root once.
 * `fresh`: the target's real path is asked of the disk now (`realFresh`), for a read of its bytes or names, a write or an
 * open. Without it, inside `withRealpathMemo`, the whole check of `rel` is made once per rule and its answer (or refusal)
 * kept there (`keptAnswer`): a search asks it of every file several times.
 */
function safeTarget(codeRoot: string | null, rel: string, dots: DotRule, fresh = false): SafeTarget {
  if (fresh) return checkTarget(codeRoot, rel, dots, true);
  const kept = keptAnswer(`safe\u0000${codeRoot}\u0000${dots.key}\u0000${rel}`, (): { ok: SafeTarget } | { refused: unknown } => {
    try {
      return { ok: checkTarget(codeRoot, rel, dots, false) };
    } catch (e) {
      return { refused: e };
    }
  });
  if ("refused" in kept) throw kept.refused;
  return kept.ok;
}

/**
 * A dot path is checked under its own name only: when the path given or its real path has a dot segment, both must be the same
 * path, and `dots` must cover it. So nothing outside a dot folder leads into it (`ci -> .github`), nothing in it leads out or to
 * another dot name (`.env.example -> .env`), and on a disk that ignores letter case `.GitHub/x` is not `.github/x`.
 */
function checkTarget(codeRoot: string | null, rel: string, dots: DotRule, fresh: boolean): SafeTarget {
  if (codeRoot === null) throw new ModelError("No code folder is set. Start the app with --code-root <folder>.");
  const root = realLoose(codeRoot);
  if (inPrivateFolder(root)) throw new ModelError(PRIVATE_ROOT_MESSAGE);
  const given = path.resolve(root, rel);
  const target = (fresh ? realFresh : realLoose)(given);
  if (!inside(root, target)) throw new ModelError(OUTSIDE_MESSAGE);
  const relReal = relativeTo(root, target);
  if ((isHidden(relReal) || isHidden(relativeTo(root, given))) && !(target === given && coversAsIs(dots, relReal, target))) throw new ModelError(HIDDEN_MESSAGE);
  return { root, target, rel: relReal };
}

/** `abs` relative to `root`, with "/" separators. */
function relativeTo(root: string, abs: string): string {
  const rel = path.relative(root, abs);
  return path.sep === "/" ? rel : rel.split(path.sep).join("/");
}

/** Whether `dots` covers `rel` as what is there: a folder as a folder, a file as a file (nothing there: as either). */
function coversAsIs(dots: DotRule, rel: string, target: string): boolean {
  const asFile = dots.file(rel);
  if (asFile === dots.folder(rel)) return asFile;
  const kind = statKind(target);
  return kind === null || (kind === "file") === asFile;
}

function statKind(p: string): "file" | "dir" | null {
  try {
    const s = fs.statSync(p);
    return s.isFile() ? "file" : s.isDirectory() ? "dir" : null;
  } catch {
    return null;
  }
}

export class DiskCode implements CodeSource {
  readonly label = "the code folder";
  readonly hasRoot: boolean;
  constructor(
    readonly root: string | null,
    readonly dots: DotRule = BUILT_IN_DOTS,
  ) {
    this.hasRoot = root !== null;
  }
  /**
   * `rel`'s real path, or null when `readPath` refuses it. `fresh`, for a read of its bytes or names: asked of the disk now
   * (see `safeTarget`), and inside `withRealpathMemo` it must still be the real path the call's checks were made on (the
   * gate, the project's own folders), or nothing is read: a path swapped for a link during a search opens nothing.
   */
  private abs(rel: string, fresh = false): string | null {
    try {
      if (!fresh) return safeTarget(this.root, rel, this.dots).target;
      const now = safeTarget(this.root, rel, this.dots, true).target;
      return !realpathsKept() || safeTarget(this.root, rel, this.dots).target === now ? now : null;
    } catch {
      return null;
    }
  }
  kind(rel: string) {
    const a = this.abs(rel);
    return a ? statKind(a) : null;
  }
  resolved(rel: string): string | null {
    try {
      return safeTarget(this.root, rel, this.dots).rel; // the root resolved once (the gate asks this of every file)
    } catch {
      return null;
    }
  }
  list(rel: string): CodeEntry[] {
    const a = this.abs(rel, true);
    if (!a || statKind(a) !== "dir") return [];
    const out: CodeEntry[] = [];
    const dir = cleanRel(rel) ?? "";
    for (const name of fs.readdirSync(a)) {
      const child = dir ? `${dir}/${name}` : name;
      const k = isHidden(child) ? this.kind(child) : statKind(path.join(a, name)); // `kind` holds a dot name to the rule
      if (k) out.push({ name, type: k });
    }
    return out;
  }
  read(rel: string): string | null {
    const a = this.abs(rel, true);
    if (!a || statKind(a) !== "file") return null;
    try {
      return fs.readFileSync(a, "utf-8").slice(0, MAX_BYTES);
    } catch {
      return null;
    }
  }
  sizeOf(rel: string): number | null {
    const a = this.abs(rel);
    return a ? fileSize(a) : null;
  }
  /**
   * The code folder's files (see `CodeSource.files`): depth first, by name. A real folder is walked once (by device and
   * inode); a link is followed only where `readPath` lets it (inside the code root, not hidden once resolved), and a folder
   * reached through a link is walked after every real folder, so a file is listed by its real path when the walk meets it.
   */
  files(opts: FileListOptions = {}): string[] {
    const at = listStart(opts, this.dots);
    const startAbs = at ? this.abs(at.start, true) : null;
    const top = startAbs ? statOf(startAbs) : null;
    if (!at || !startAbs || !top) return [];
    if (top.isFile()) return at.start ? [at.start] : [];
    if (!top.isDirectory()) return [];
    const out: string[] = [];
    const seen = new Set<string>();
    const stack: { rel: string; abs: string }[] = [{ rel: at.start, abs: startAbs }];
    const viaLinks: { rel: string; abs: string }[] = [];
    for (let dir = stack.pop() ?? viaLinks.shift(); dir !== undefined; dir = stack.pop() ?? viaLinks.shift()) {
      const s = statOf(dir.abs);
      if (!s?.isDirectory() || seen.has(`${s.dev}:${s.ino}`)) continue;
      seen.add(`${s.dev}:${s.ino}`);
      let entries: fs.Dirent[];
      try {
        entries = fs.readdirSync(dir.abs, { withFileTypes: true });
      } catch {
        continue; // a folder that cannot be read lists nothing
      }
      const folders: { rel: string; abs: string }[] = [];
      const inDot = isHidden(dir.rel);
      for (const e of entries.sort((a, b) => cmp(a.name, b.name))) {
        const rel = dir.rel ? `${dir.rel}/${e.name}` : e.name;
        // A dot path: only what the rule covers, under its own name (so never a link, nor a folder reached through one).
        if ((inDot || e.name.startsWith(".")) && (closedDot(this.dots, rel) || this.abs(rel, true) === null)) continue;
        if (at.skip(rel)) continue;
        if (e.isFile()) out.push(rel);
        else if (e.isDirectory()) {
          if (!SKIP_DIRS.has(e.name)) folders.push({ rel, abs: path.join(dir.abs, e.name) });
        } else if (e.isSymbolicLink()) {
          const real = this.abs(rel, true);
          const kind = real ? statKind(real) : null;
          if (kind === "file") out.push(rel);
          else if (real && kind === "dir" && !SKIP_DIRS.has(e.name)) viaLinks.push({ rel, abs: real });
        }
        if (out.length >= at.max) return out.sort(cmp);
      }
      for (const f of folders.reverse()) stack.push(f);
    }
    return out.sort(cmp);
  }
  /** Several files' texts (see `CodeSource.readMany`), one at a time as they are asked for: a caller that stops early reads no more. */
  *readMany(rels: readonly string[], maxBytes = READ_MANY_MAX_BYTES): Generator<[string, string | null], void, undefined> {
    let total = 0;
    for (const rel of rels) {
      const a = this.abs(rel, true);
      const size = a ? fileSize(a) : null;
      let text: string | null = null;
      if (a && size !== null && size <= MAX_BYTES) {
        if (total + size > maxBytes) return;
        try {
          text = fs.readFileSync(a, "utf-8").slice(0, MAX_BYTES);
          total += size;
        } catch {
          text = null;
        }
      }
      yield [rel, text];
    }
  }
}

/** The stat of a path (links followed), or null. */
function statOf(p: string): fs.Stats | null {
  try {
    return fs.statSync(p);
  } catch {
    return null;
  }
}

/** The size of a plain file in bytes (links followed), or null. */
function fileSize(p: string): number | null {
  try {
    const s = fs.statSync(p);
    return s.isFile() ? s.size : null;
  } catch {
    return null;
  }
}

// ------------------------------------------------------------------ a draft's planned code edits

/** One planned file edit: `base` is the hash of the file on disk when it was first planned (null: new file). */
export interface PlannedFile {
  change: "added" | "changed" | "deleted";
  base: string | null;
}

/**
 * Planned code edits of a draft:
 *   <draft>/code.json        {"files": {"<path>": {"change", "base"}}}
 *   <draft>/code/<path>      the planned content (added and changed files)
 */
export class CodePlan {
  readonly manifest: string;
  readonly dir: string;
  /** `onSave`: called after the manifest is written or removed (only `Drafts.codePlan` passes it, to note who changed the draft). It must not throw. */
  constructor(
    draftDir: string,
    private readonly onSave?: () => void,
  ) {
    this.manifest = path.join(draftDir, "code.json");
    this.dir = path.join(draftDir, "code");
  }

  files(): Map<string, PlannedFile> {
    const m = new Map<string, PlannedFile>();
    try {
      const data = JSON.parse(fs.readFileSync(this.manifest, "utf-8"));
      const files = isObj(data) && isObj(data.files) ? data.files : {};
      for (const [rel, v] of Object.entries(files)) {
        const p = cleanRel(rel);
        if (!p || isHidden(p) || !isObj(v)) continue;
        const change = v.change === "added" || v.change === "deleted" ? v.change : "changed";
        m.set(p, { change, base: typeof v.base === "string" ? v.base : null });
      }
    } catch {
      /* no planned edits */
    }
    return m;
  }

  private save(files: Map<string, PlannedFile>): void {
    if (!files.size) {
      fs.rmSync(this.manifest, { force: true });
      fs.rmSync(this.dir, { recursive: true, force: true });
      this.onSave?.();
      return;
    }
    const sorted = [...files.entries()].sort(([a], [b]) => (a < b ? -1 : 1));
    atomicWrite(this.manifest, stableJson({ files: Object.fromEntries(sorted.map(([k, v]) => [k, { change: v.change, base: v.base }])) }));
    this.onSave?.();
  }

  /**
   * Where the planned content of `rel` is kept; refuses paths that leave the plan or are hidden. Links are resolved, as
   * `safePath` resolves them for the code folder: a link inside the draft's `code/` folder (committed with the draft, or
   * made by hand), or `code/` itself as a link, that leads out of that folder or to a hidden name is refused, so no read,
   * size, write or removal of a planned file reaches a file outside the plan.
   */
  private contentPath(rel: string): string {
    const p = codeRel(rel);
    if (!p) throw new ModelError(OUTSIDE_MESSAGE);
    const target = path.join(this.dir, ...p.split("/"));
    const root = path.join(realLoose(path.dirname(this.dir)), path.basename(this.dir));
    const real = realFresh(target); // asked now: the path is read, written or removed next
    if (!inside(root, real)) throw new ModelError(OUTSIDE_MESSAGE);
    if (isHidden(path.relative(root, real))) throw new ModelError(HIDDEN_MESSAGE);
    return target;
  }

  content(rel: string): string | null {
    try {
      const p = this.contentPath(rel);
      return statKind(p) === "file" ? fs.readFileSync(p, "utf-8") : null; // a plain file only, as DiskCode reads
    } catch {
      return null;
    }
  }

  mtime(rel: string): number | null {
    try {
      return fs.statSync(this.contentPath(rel)).mtimeMs / 1000;
    } catch {
      return null;
    }
  }

  /** The byte length of the planned content of `rel` (null: none kept). */
  size(rel: string): number | null {
    try {
      return fileSize(this.contentPath(rel));
    } catch {
      return null;
    }
  }

  /** Plan new content for a file; `current` is the file as it is in the code folder (null: none). */
  write(rel: string, content: string, current: string | null): void {
    checkSize(content);
    const files = this.files();
    const prev = files.get(rel);
    const base = prev ? prev.base : current === null ? null : sha1(current);
    if (current !== null && content === current && prev?.change !== "added") {
      // Back to the file as it is: nothing planned any more.
      this.revert(rel);
      return;
    }
    files.set(rel, { change: base === null ? "added" : "changed", base });
    atomicWrite(this.contentPath(rel), content);
    this.save(files);
  }

  /** Plan the removal of a file. */
  remove(rel: string, current: string | null): void {
    const files = this.files();
    const prev = files.get(rel);
    fs.rmSync(this.contentPath(rel), { force: true });
    if (prev?.change === "added") files.delete(rel);
    else files.set(rel, { change: "deleted", base: prev ? prev.base : current === null ? null : sha1(current) });
    this.save(files);
  }

  /** Drop the planned edit of one file. */
  revert(rel: string): void {
    const files = this.files();
    files.delete(rel);
    fs.rmSync(this.contentPath(rel), { force: true });
    this.save(files);
  }
}

/** The code folder with a draft's planned edits on top. A plan never holds a dot path, so the base answers for one, by its rule. */
export class OverlayCode implements CodeSource {
  readonly hasRoot: boolean;
  readonly label = "the draft's planned code";
  readonly dots: DotRule;
  private planned: Map<string, PlannedFile>;
  constructor(
    readonly base: CodeSource,
    readonly plan: CodePlan,
  ) {
    this.hasRoot = base.hasRoot;
    this.dots = base.dots ?? NO_DOTS;
    this.planned = plan.files();
  }
  resolved(rel: string): string | null {
    if (this.planned.has(rel)) return rel;
    return this.base.resolved ? this.base.resolved(rel) : rel;
  }
  kind(rel: string) {
    if (isHidden(rel)) return closedDot(this.dots, rel) ? null : this.base.kind(rel);
    const p = this.planned.get(rel);
    if (p) return p.change === "deleted" ? null : "file";
    const k = this.base.kind(rel);
    if (k) return k;
    const prefix = rel ? `${rel}/` : "";
    for (const [f, v] of this.planned) if (v.change !== "deleted" && f.startsWith(prefix)) return "dir";
    return null;
  }
  list(rel: string): CodeEntry[] {
    if (!this.dots.folder(rel)) return [];
    const out = new Map(this.base.list(rel).map((e) => [e.name, e]));
    const prefix = rel ? `${rel}/` : "";
    for (const [f, v] of this.planned) {
      if (!f.startsWith(prefix)) continue;
      const rest = f.slice(prefix.length);
      const [name, ...more] = rest.split("/");
      if (!name) continue;
      if (v.change === "deleted" && !more.length) out.delete(name);
      else if (v.change !== "deleted") out.set(name, { name, type: more.length ? "dir" : "file" });
    }
    return [...out.values()];
  }
  read(rel: string): string | null {
    if (!this.dots.file(rel)) return null;
    const p = this.planned.get(rel);
    if (!p) return this.base.read(rel);
    return p.change === "deleted" ? null : (this.plan.content(rel) ?? "").slice(0, MAX_BYTES);
  }
  sizeOf(rel: string): number | null {
    if (!this.dots.file(rel)) return null;
    const p = this.planned.get(rel);
    if (!p) return this.base.sizeOf ? this.base.sizeOf(rel) : null;
    return p.change === "deleted" ? null : (this.plan.size(rel) ?? 0); // no content kept reads as ""
  }
  /** The base's files with the planned ones added and the planned removals taken out (see `CodeSource.files`). */
  files(opts: FileListOptions = {}): string[] {
    const at = listStart(opts, this.dots);
    if (!at) return [];
    const planned = [...this.planned].filter(([f]) => isUnder(f, at.start) && !skippedBelow(f, at.start) && !at.skip(f));
    const removed = planned.filter(([, v]) => v.change === "deleted").length;
    // Ask the base for as many more as could be taken out again, so a full listing is still full.
    const out = new Set(filesOf(this.base, { under: at.start, max: at.max + removed, skip: at.skip }));
    for (const [f, v] of planned) {
      if (v.change === "deleted") out.delete(f);
      else out.add(f);
    }
    const all = [...out].sort(cmp);
    return all.length > at.max ? all.slice(0, at.max) : all;
  }
  /** Several files' texts through the plan (see `CodeSource.readMany`): planned content from the draft, the rest from the base in one batch. */
  *readMany(rels: readonly string[], maxBytes = READ_MANY_MAX_BYTES): Generator<[string, string | null], void, undefined> {
    const base = readFiles(
      this.base,
      rels.filter((r) => this.dots.file(r) && !this.planned.has(r)),
      maxBytes,
    )[Symbol.iterator]();
    let total = 0;
    try {
      for (const rel of rels) {
        let text: string | null = null;
        const p = this.planned.get(rel);
        if (p) {
          const size = p.change === "deleted" ? null : (this.plan.size(rel) ?? 0);
          if (size !== null && size <= MAX_BYTES) text = (this.plan.content(rel) ?? "").slice(0, MAX_BYTES);
        } else if (this.dots.file(rel)) {
          const next = base.next();
          if (next.done || next.value[0] !== rel) return; // the base stopped at its cap
          text = next.value[1];
        }
        if (text !== null) {
          const bytes = Buffer.byteLength(text, "utf-8");
          if (total + bytes > maxBytes) return;
          total += bytes;
        }
        yield [rel, text];
      }
    } finally {
      base.return?.();
    }
  }
}

// ------------------------------------------------------------------ git

/** Paths of a commit's tree under the code root. */
interface GitIndex {
  /** Every path that is not a folder (files, links, submodules): what `kind` calls a file. */
  files: Set<string>;
  dirs: Set<string>;
  /** Each folder's entries, in `ls-tree` order, so `list` does not look at every file for one folder. */
  children: Map<string, Map<string, CodeEntry["type"]>>;
  /** The plain files (no links, no submodules) and their blob IDs: what `files` lists and `readMany` reads. */
  blobs: Map<string, string>;
}

const newIndex = (): GitIndex => ({ files: new Set(), dirs: new Set(), children: new Map(), blobs: new Map() });

/** Adds a path and the folders it lies in. `blob`: its ID when it is a plain file. */
function addPath(ix: GitIndex, rel: string, blob: string | null): void {
  ix.files.add(rel);
  if (blob !== null) ix.blobs.set(rel, blob);
  const parts = rel.split("/");
  let dir = "";
  parts.forEach((name, i) => {
    const kids = ix.children.get(dir) ?? new Map<string, CodeEntry["type"]>();
    ix.children.set(dir, kids);
    const last = i === parts.length - 1;
    kids.set(name, last ? "file" : "dir");
    dir = dir ? `${dir}/${name}` : name;
    if (!last) ix.dirs.add(dir);
  });
}

/** What the sources of one commit share, whatever their rule: one `ls-tree`, and the texts and sizes read so far. */
interface GitCommit {
  /** The ordinary paths. */
  index: GitIndex | null;
  /** The plain files at a dot path with no name of the never-list in it, and their blob IDs. Which of them a source has is for its rule to say. */
  dotFiles: Map<string, string>;
  texts: Map<string, string | null>;
  sizes: Map<string, number | null>;
  /** Blob sizes `readMany` asked git for, by blob ID (the texts are never kept). */
  blobSize: Map<string, number | null>;
  /** The source of each other rule asked for, by the rule's key. */
  byRule: Map<string, GitCode>;
}

/** At most this many rules keep a source of one commit (each save of the added dot paths makes one). */
const RULES_KEPT = 8;

/** The mode git gives a symbolic link. */
const LINK_MODE = "120000";

/** `git cat-file` with one object ID per line on its input, as bytes (null when git fails). */
function catFile(cwd: string, mode: "--batch" | "--batch-check", ids: readonly string[], maxBuffer: number): Buffer | null {
  try {
    return gitBytes(cwd, ["cat-file", mode], { input: ids.map((id) => `${id}\n`).join(""), maxBuffer });
  } catch {
    return null;
  }
}

/** The sizes of blobs, from one `git cat-file --batch-check` (`<id> blob <size>` per line; a missing one is left out). */
function blobSizes(cwd: string, ids: readonly string[]): Map<string, number> {
  const out = new Map<string, number>();
  const text = catFile(cwd, "--batch-check", ids, ids.length * 128 + 4096)?.toString("utf-8") ?? "";
  for (const line of text.split("\n")) {
    const [id, type, size] = line.split(" ");
    const n = Number(size);
    if (id && type === "blob" && Number.isSafeInteger(n) && n >= 0) out.set(id, n);
  }
  return out;
}

/**
 * The texts of blobs, from one `git cat-file --batch`: each answer is `<id> <type> <size>\n<bytes>\n` (`<id> missing\n` for
 * one that is not there), in the order asked. An answer out of step with the question ends the reading: nothing after it is
 * trusted. `bytes`: the blobs' total size, which bounds the output.
 */
function blobTexts(cwd: string, ids: readonly string[], bytes: number): Map<string, string> {
  const texts = new Map<string, string>();
  const out = catFile(cwd, "--batch", ids, bytes + ids.length * 128 + 4096);
  if (!out) return texts;
  let at = 0;
  for (const id of ids) {
    const nl = out.indexOf(10, at);
    if (nl < 0) break;
    const [got, type, size] = out.subarray(at, nl).toString("utf-8").split(" ");
    at = nl + 1;
    if (got !== id) break;
    if (type === "missing") continue;
    const n = Number(size);
    if (type !== "blob" || !Number.isSafeInteger(n) || n < 0 || at + n > out.length) break;
    texts.set(id, out.subarray(at, at + n).toString("utf-8"));
    at += n + 1;
  }
  return texts;
}

/**
 * The code folder as it is in one commit. `prefix`: the code root relative to the repository root. `dots`: which dot paths it
 * has; only a plain file counts at one (a link or a submodule there is closed). `withDots` gives the same commit under another
 * rule: git is asked once for both, and a source never answers for a path its own rule closes.
 */
export class GitCode implements CodeSource {
  readonly hasRoot = true;
  /** The commit's ordinary paths, and the dot files this source's rule covers. */
  private trees: readonly GitIndex[] | null = null;
  constructor(
    readonly cwd: string,
    readonly prefix: string,
    readonly sha: string,
    readonly label: string,
    readonly dots: DotRule = BUILT_IN_DOTS,
    private readonly commit: GitCommit = { index: null, dotFiles: new Map(), texts: new Map(), sizes: new Map(), blobSize: new Map(), byRule: new Map() },
  ) {}

  /** This commit under `dots`: the same source for the same rule. */
  withDots(dots: DotRule): GitCode {
    if (dots.key === this.dots.key) return this;
    const { byRule } = this.commit;
    let other = byRule.get(dots.key);
    if (!other) {
      if (byRule.size >= RULES_KEPT) byRule.clear();
      other = new GitCode(this.cwd, this.prefix, this.sha, this.label, dots, this.commit);
      byRule.set(dots.key, other);
    }
    return other;
  }

  /** The commit's ordinary paths, from one `ls-tree` (paths named from the repository root, as `prefix` is: `--full-tree`); its dot files are kept beside them. */
  private indexOf(): GitIndex {
    if (this.commit.index) return this.commit.index;
    const out = git(this.cwd, ["ls-tree", "-r", "-z", "--full-tree", this.sha, "--", this.prefix || "."]);
    const ix = newIndex();
    ix.dirs.add("");
    for (const entry of out.split("\0")) {
      // "<mode> <type> <id>\t<path>"
      const tab = entry.indexOf("\t");
      const full = tab < 0 ? "" : entry.slice(tab + 1);
      if (!full.startsWith(this.prefix)) continue;
      const rel = full.slice(this.prefix.length);
      if (!rel) continue;
      const [mode, type, id] = entry.slice(0, tab).split(" ");
      const blob = type === "blob" && mode !== LINK_MODE && id ? id : null;
      if (!isHidden(rel)) addPath(ix, rel, blob);
      else if (blob !== null && !rel.split("/").some((name) => neverDot(name) !== null)) this.commit.dotFiles.set(rel, blob);
    }
    this.commit.index = ix;
    return ix;
  }
  private load(): readonly GitIndex[] {
    if (this.trees) return this.trees;
    const ordinary = this.indexOf();
    const dotted = newIndex();
    for (const [rel, id] of this.commit.dotFiles) if (this.dots.file(rel)) addPath(dotted, rel, id);
    this.trees = [ordinary, dotted];
    return this.trees;
  }
  kind(rel: string) {
    const trees = this.load();
    return trees.some((t) => t.files.has(rel)) ? "file" : trees.some((t) => t.dirs.has(rel)) ? "dir" : null;
  }
  list(rel: string): CodeEntry[] {
    const names = new Map(this.load().flatMap((t) => [...(t.children.get(rel) ?? [])]));
    return [...names].map(([name, type]) => ({ name, type }));
  }
  /** The commit's plain files (see `CodeSource.files`), from the index `load` keeps: no git process. */
  files(opts: FileListOptions = {}): string[] {
    const at = listStart(opts, this.dots);
    if (!at) return [];
    const out: string[] = [];
    for (const t of this.load()) for (const rel of t.blobs.keys()) if (isUnder(rel, at.start) && !skippedBelow(rel, at.start) && !at.skip(rel)) out.push(rel);
    out.sort(cmp);
    return out.length > at.max ? out.slice(0, at.max) : out;
  }
  /**
   * Several files' texts (see `CodeSource.readMany`) with at most two git processes whatever their number: one
   * `--batch-check` for the sizes not known yet, one `--batch` for the texts. The texts are not kept in the cache.
   */
  readMany(rels: readonly string[], maxBytes = READ_MANY_MAX_BYTES): [string, string | null][] {
    const trees = this.load();
    const { blobSize } = this.commit;
    const asked = rels.map((rel) => ({ rel, id: trees.find((t) => t.blobs.has(rel))?.blobs.get(rel) ?? null }));
    const unknown = [...new Set(asked.flatMap((a) => (a.id !== null && !blobSize.has(a.id) ? [a.id] : [])))];
    if (unknown.length) {
      const got = blobSizes(this.cwd, unknown);
      for (const id of unknown) blobSize.set(id, got.get(id) ?? null);
    }
    // In order: each blob of at most MAX_BYTES, until the next one would pass the cap (a blob two paths share counts once).
    let total = 0;
    let end = asked.length;
    const wanted = new Set<string>();
    for (const [i, a] of asked.entries()) {
      const size = a.id === null ? null : (blobSize.get(a.id) ?? null);
      if (a.id === null || size === null || size > MAX_BYTES || wanted.has(a.id)) continue;
      if (total + size > maxBytes) {
        end = i;
        break;
      }
      total += size;
      wanted.add(a.id);
    }
    const texts = wanted.size ? blobTexts(this.cwd, [...wanted], total) : new Map<string, string>();
    return asked.slice(0, end).map((a): [string, string | null] => [a.rel, a.id === null ? null : (texts.get(a.id) ?? null)]);
  }
  read(rel: string): string | null {
    if (this.kind(rel) !== "file") return null; // before the shared texts: another rule may have read a file this one closes
    const { texts } = this.commit;
    let text = texts.get(rel);
    if (text === undefined) {
      try {
        text = git(this.cwd, ["show", `${this.sha}:${this.prefix}${rel}`]).slice(0, MAX_BYTES);
      } catch {
        text = null;
      }
      texts.set(rel, text);
    }
    return text;
  }
  /** The blob's size from `git cat-file -s`, so a large file is never read to be measured. */
  sizeOf(rel: string): number | null {
    if (this.kind(rel) !== "file") return null; // as in `read`
    const { sizes } = this.commit;
    let size = sizes.get(rel);
    if (size === undefined) {
      try {
        const n = Number(git(this.cwd, ["cat-file", "-s", `${this.sha}:${this.prefix}${rel}`]).trim());
        size = Number.isSafeInteger(n) && n >= 0 ? n : null;
      } catch {
        size = null;
      }
      sizes.set(rel, size);
    }
    return size;
  }
}

/** No code available (no code folder, or the code folder is not in the repository). */
export const NO_CODE: CodeSource = {
  hasRoot: false,
  label: "no code",
  kind: () => null,
  list: () => [],
  read: () => null,
  sizeOf: () => null,
};

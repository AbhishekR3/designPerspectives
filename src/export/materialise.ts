/**
 * The model version a static export shows, copied into a temporary project folder (PRO-18, Wave 21).
 *
 * The copy is the export's input: the `--without` choices are applied to it (as model edits, so the written model
 * keeps the canonical format), and then the real app answers every read from it (snapshot.ts). Nothing of the
 * project is ever written.
 *
 * Only a fixed list is copied, into `<tmp>/architecture/`:
 *   workspace.json, designperspectives.json      the model
 *   decisions/NNNN-*.md                         unless `--without decisions` (byte for byte)
 *   comments/*.json (and an earlier comments.json)  unless `--without comments`
 *   checklist/*.json (and an earlier checklist.json) only with `--with checklist`, without the rows of design reviews that repeat
 *                                                what is not exported, and without the follow-ups made from them (`withoutRows`)
 *   reference/<slug>.md                          the reference notes (the library), unless `--without library`
 *   attachments/<sha256>.<ext>                   only with `--with attachments`: the stored files whose hash stands in one of the files above,
 *                                                as they are after the choices and without what the role cannot see
 * Never drafts/, import/, roles.json, .dp/ or anything else. In the record folders only plain files are copied
 * (a link could point at any file on the machine). An earlier dp's single `comments.json` / `checklist.json` is
 * copied as it is (but for those rows): the read-only store of the temporary project reads it the way `dp serve --read-only` does, never splitting it.
 *
 * The stored files are copied last and only named ones are looked at (`copyStored`). Their sizes are added up before a byte is read: more than
 * MAX_ATTACHED_BYTES refuses the export. One that is larger than the store takes is not read either: an empty file stands in for it, of which
 * the app says what it says of any file that is not what its name says. One that is not there is left out. Git may keep a file in another form
 * than it was attached in (Git LFS, line endings), and dp starts no program of a repository to turn it back: the copy on disk is taken then,
 * when its bytes are those of its name. snapshot.ts takes the files from the app, which checks the bytes of each against its name, so a wrong
 * copy cannot get into an export.
 *
 * `main` is read from the project's `architecture/` on disk; `ref:<git ref>` from that commit, through git.ts.
 * The temporary project has no code folder of its own: the snapshot is built with `noCode`, so no code is read.
 *
 * For a role with a "Cannot see" list (`--as`, Wave 19) there are two such folders. `dir`, which everything of the export is made from, holds
 * the model and the decisions without the hidden parts. `seen.whole` is the copy as it was: what says that something is wrong, missing or
 * unused is worked out there with the hidden set beside it (snapshot.ts), since it would be untrue of the parts that are left. The comments
 * and the checklist are the same in both: what they are about is filtered in the answers. Stored files go into `dir` only: those of a hidden part
 * are not there. A file that a hidden checklist item names can be; no answer for the role names it, so snapshot.ts does not ask for it.
 */

import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { hashesIn } from "../core/attachmentRefs.js";
import { AttachmentError, ATTACHMENTS_DIR, attachmentsPath, AttachmentStore, MAX_FILE_BYTES, storedFileName } from "../core/attachments.js";
import { CHECKLIST_DIR, takenFromBmo } from "../core/checklist.js";
import { COMMENTS_DIR } from "../core/comments.js";
import { DECISION_FILE_RE, DECISIONS_DIR } from "../core/decisions.js";
import { isReferenceFile, REFERENCE_DIR } from "../core/reference.js";
import { commitDay, findRepo, GitError, GitSnapshot, recordFilesAt, resolveRef, storedBytesAt, storedFilesAt, type Repo } from "../core/git.js";
import { CONTRACT_SEEN_KEY } from "../core/contractData.js";
import { withoutProperties } from "../core/modelEdits.js";
import { isObj, stableJson, type Obj } from "../core/util.js";
import { modelFilesFor } from "../core/draftFiles.js";
import { ARCH_DIR, NotFound, Project, SIDECAR_FILE, WORKSPACE_FILE } from "../core/project.js";
import type { HideRule } from "../core/visibility.js";
import type { Sight, VisibleModel } from "../core/visibleModel.js";
import { BMO_SUGGESTED } from "../shared/bmoReview.js";
import type { RoleDef } from "../shared/permissions.js";
import type { ChecklistItem } from "../shared/types.js";
import { ExportRefused, sightFrom, versionFor } from "./asRole.js";
import { MAX_ATTACHED_BYTES, sizeWords } from "./limits.js";
import { NOT_AVAILABLE_YET, removedProperties, type ExportChoices, type WithoutName } from "./options.js";

export interface MaterialiseOptions {
  version: "main" | `ref:${string}`;
  choices: ExportChoices;
  /** What the role of the export cannot see (`AsRole.rule`); null: all of it is exported. Never left out: a forgotten rule would export everything. */
  rule: HideRule | null;
}

/** The version as a role with a "Cannot see" list sees it. */
export interface SeenVersion {
  sight: Sight;
  view: VisibleModel;
  /** The temporary project folder with the whole version; only what `sight` lets through may leave it. */
  whole: string;
}

export interface Materialised {
  /** The temporary project folder (holds `architecture/`), without what the role cannot see. */
  dir: string;
  /** Null without a rule. */
  seen: SeenVersion | null;
  source: {
    /** "main" or the git ref as given (without "ref:"). */
    ref: string;
    /** The commit for a git ref; null for main. */
    sha: string | null;
    /** The commit's date, YYYY-MM-DD; null for main. */
    commitDate: string | null;
    /** For a git ref, `architecture/roles.json` at that commit: null when there is none, undefined when it is not
     *  valid (git.ts `GitSnapshot.roles`). Always null for main (the export reads the roles on disk itself). */
    roles: RoleDef[] | null | undefined;
  };
  /** What of the design reviews was not copied. */
  leftOutRows: LeftOutRows;
  /** Remove what was made in the temporary folder. */
  cleanup(): void;
}

/** One file to copy: its path inside `architecture/` (with "/"), and its bytes. */
interface Copied {
  rel: string;
  data: Buffer;
}

/** The plain files directly in `dir` whose names pass `keep`, sorted; none when it does not exist or is itself a link. Links are left out. */
function plainFiles(dir: string, keep: (name: string) => boolean): { name: string; data: Buffer }[] {
  let names: string[];
  try {
    // A folder that is a link (a cloned repository can commit one) could point outside the project: copy nothing from it.
    if (!fs.lstatSync(dir).isDirectory()) return [];
    names = fs.readdirSync(dir);
  } catch {
    return [];
  }
  const out: { name: string; data: Buffer }[] = [];
  for (const name of names.sort()) {
    if (name.startsWith(".") || !keep(name)) continue;
    const file = path.join(dir, name);
    if (!fs.lstatSync(file).isFile()) continue;
    out.push({ name, data: fs.readFileSync(file) });
  }
  return out;
}

/** Which folders and earlier single files are read for these choices. */
function folders(choices: ExportChoices): { dir: string; keep: (name: string) => boolean; legacy: string | null }[] {
  const out: { dir: string; keep: (name: string) => boolean; legacy: string | null }[] = [];
  if (!choices.without.has("decisions")) out.push({ dir: DECISIONS_DIR, keep: (n) => DECISION_FILE_RE.test(n), legacy: null });
  if (!choices.without.has("comments")) out.push({ dir: COMMENTS_DIR, keep: () => true, legacy: `${COMMENTS_DIR}.json` });
  // Always read: which comments were made from a row that is left out stands there (`withoutRows`, which leaves it out unless it was asked for).
  out.push({ dir: CHECKLIST_DIR, keep: () => true, legacy: `${CHECKLIST_DIR}.json` });
  if (!choices.without.has("library")) out.push({ dir: REFERENCE_DIR, keep: isReferenceFile, legacy: null });
  return out;
}

/** What of the design reviews on the checklist is left out of an export. */
export interface LeftOutRows {
  /** The reviews of drafts: drafts are never exported. */
  draftReviews: number;
  /** The rows of other reviews whose text repeats something the export leaves out: a finding, or the title of a reference note or a decision. */
  rows: number;
  /** The tasks made from any of these rows: they start with the text of the row and its note. */
  followUps: number;
  /** The comments made from any of these rows that are in the export: they stay with the comments. */
  comments: number;
  /** With something left out by choice: the tasks and comments in the export that were made from BMO's answers. Nothing says what they are about. */
  bmoWords: number;
}

/** The findings whose title names something of what a choice leaves out, by the start of their rule's ID. */
const FINDINGS_ABOUT: Partial<Record<WithoutName, readonly string[]>> = {
  findings: [""],
  keycode: ["key-code/"],
  decisions: ["decision/", "attachment/"],
  comments: ["attachment/"],
  library: ["attachment/"],
  contracts: ["contract/"],
};

/** The file of an item as the checklist names it (recordFiles.ts); any other name in the folder is no item. */
const ITEM_FILE = /^k-[0-9a-f]{10}\.json$/;

/** Whether a comment was made from an answer of BMO ("Add as a comment"). */
const saysBmo = (thread: unknown): boolean => isObj(thread) && typeof thread.text === "string" && thread.text.startsWith(BMO_SUGGESTED);

/**
 * The files without the rows of design reviews that repeat what is not exported, and without the follow-ups made from them. The text of
 * a row is a copy, so leaving out what it was made from does not leave out the row. Left out: every row of a review of a draft; a row
 * made from a finding that a `--without` choice is about; one made from a reference note that is not among the files (the
 * library is left out, or it is a note of the hub, which is never exported); and one made from a decision when the decisions are left
 * out. A file that is no JSON is kept: its store says so.
 * Without `--with checklist` nothing of the checklist stays, and only the comments made from such rows are counted.
 */
function withoutRows(files: readonly Copied[], choices: ExportChoices): { files: Copied[]; leftOut: LeftOutRows } {
  const about = [...choices.without].flatMap((n) => FINDINGS_ABOUT[n] ?? []);
  const has = new Set(files.map((f) => f.rel));
  const parsed = (f: Copied): unknown => {
    try {
      return JSON.parse(f.data.toString("utf-8"));
    } catch {
      return null;
    }
  };
  const isItem = (f: Copied): boolean => f.rel.startsWith(`${CHECKLIST_DIR}/`) && ITEM_FILE.test(f.rel.slice(CHECKLIST_DIR.length + 1));
  const old = files.find((f) => f.rel === `${CHECKLIST_DIR}.json`);
  const oldData = old && parsed(old);
  const oldItems: unknown[] = isObj(oldData) && Array.isArray(oldData.items) ? oldData.items : [];
  const items = new Map(files.filter(isItem).map((f) => [f, parsed(f)] as const));

  const reviews = new Set<string>();
  const rowIds = new Set<string>();
  const threads = new Set<string>();
  let rows = 0;
  for (const item of [...items.values(), ...oldItems]) {
    if (!isObj(item) || !isObj(item.review)) continue;
    const { id, draft } = item.review;
    const source: Obj = isObj(item.review.from) ? item.review.from : {};
    const of = typeof source.id === "string" ? source.id : "";
    const ofDraft = draft !== undefined && draft !== null;
    const repeats =
      (source.type === "finding" && about.some((start) => of.startsWith(start))) ||
      (source.type === "note" && !has.has(`${REFERENCE_DIR}/${of}.md`)) ||
      (source.type === "decision" && choices.without.has("decisions"));
    if (!ofDraft && !repeats) continue;
    if (ofDraft) reviews.add(typeof id === "string" ? id : "");
    else rows++;
    if (typeof item.id === "string") rowIds.add(item.id);
    if (typeof item.comment === "string" && has.has(`${COMMENTS_DIR}/${item.comment}.json`)) threads.add(item.comment);
  }
  const some = choices.without.size > 0;
  const bmoComments = some ? files.filter((f) => f.rel.startsWith(`${COMMENTS_DIR}/`) && saysBmo(parsed(f))).length : 0;
  if (!choices.with.has("checklist")) {
    const others = files.filter((f) => f !== old && !f.rel.startsWith(`${CHECKLIST_DIR}/`));
    return { files: others, leftOut: { draftReviews: 0, rows: 0, followUps: 0, comments: threads.size, bmoWords: bmoComments } };
  }
  const isLeftOut = (item: unknown): boolean => isObj(item) && [item.id, item.followUpOf].some((id) => typeof id === "string" && rowIds.has(id));
  const followUps = [...items.values(), ...oldItems].filter((item) => isObj(item) && isLeftOut(item) && !isObj(item.review)).length;

  const kept = files.filter((f) => !isLeftOut(items.get(f)));
  const bmoTasks = some ? [...items.values()].filter((i) => isObj(i) && !isLeftOut(i) && takenFromBmo(i as Pick<ChecklistItem, "source" | "kind" | "author">)).length : 0;
  // An earlier dp's single file counts only while there is no item file. Without the last of those it must not count again.
  const noItemLeft = items.size > 0 && !kept.some(isItem);
  const out = kept.flatMap((f): Copied[] => {
    if (f !== old) return [f];
    if (noItemLeft) return [];
    const rest = oldItems.filter((i) => !isLeftOut(i));
    return isObj(oldData) && rest.length < oldItems.length ? [{ rel: f.rel, data: Buffer.from(stableJson({ ...oldData, items: rest }), "utf-8") }] : [f];
  });
  return { files: out, leftOut: { draftReviews: reviews.size, rows, followUps, comments: threads.size, bmoWords: bmoTasks + bmoComments } };
}

function fromDisk(root: string, choices: ExportChoices): Copied[] {
  const arch = path.join(root, ARCH_DIR);
  const ws = path.join(arch, WORKSPACE_FILE);
  if (!fs.existsSync(ws)) throw new NotFound(`No ${ARCH_DIR}/${WORKSPACE_FILE} in ${root}`);
  const out: Copied[] = [{ rel: WORKSPACE_FILE, data: fs.readFileSync(ws) }];
  const sc = path.join(arch, SIDECAR_FILE);
  if (fs.existsSync(sc)) out.push({ rel: SIDECAR_FILE, data: fs.readFileSync(sc) });
  for (const f of folders(choices)) {
    for (const { name, data } of plainFiles(path.join(arch, f.dir), f.keep)) out.push({ rel: `${f.dir}/${name}`, data });
    if (f.legacy) {
      const file = path.join(arch, f.legacy);
      if (fs.existsSync(file) && fs.lstatSync(file).isFile()) out.push({ rel: f.legacy, data: fs.readFileSync(file) });
    }
  }
  return out;
}

/** A commit, and the repository to read it from. */
interface Commit {
  repo: Repo;
  sha: string;
}

function fromGit(root: string, ref: string, choices: ExportChoices): { files: Copied[]; commit: Commit; date: string | null; roles: RoleDef[] | null | undefined } {
  const found = findRepo(root);
  if (!found) throw new GitError(`${path.basename(root)}/ is not in a git repository (or git is not installed).`);
  const repo: Repo = { cwd: found.cwd, prefix: `${found.prefix}${ARCH_DIR}/` };
  const sha = resolveRef(repo, ref);
  // Reads and checks the model at that commit (a GitError when it cannot be read).
  const snap = new GitSnapshot(repo, sha);
  if (!snap.present) throw new NotFound(`There is no model (${ARCH_DIR}/${WORKSPACE_FILE}) in commit ${sha.slice(0, 7)}.`);
  const top = new Map(recordFilesAt(repo, sha, "").map((f) => [f.name, f.data]));
  const files: Copied[] = [];
  for (const name of [WORKSPACE_FILE, SIDECAR_FILE]) {
    const data = top.get(name);
    if (data) files.push({ rel: name, data });
  }
  for (const f of folders(choices)) {
    for (const { name, data } of recordFilesAt(repo, sha, f.dir)) if (f.keep(name)) files.push({ rel: `${f.dir}/${name}`, data });
    const legacy = f.legacy ? top.get(f.legacy) : undefined;
    if (f.legacy && legacy) files.push({ rel: f.legacy, data: legacy });
  }
  return { files, commit: { repo, sha }, date: commitDay(repo, sha), roles: snap.roles };
}

/** The stored files that a folder of `materialise` names: every hash in a file of its `architecture/`. */
function storedNamed(dir: string): Set<string> {
  const hashes = new Set<string>();
  const arch = path.join(dir, ARCH_DIR);
  for (const name of fs.readdirSync(arch, { encoding: "utf8", recursive: true })) {
    const file = path.join(arch, name);
    // A hash is plain letters and digits in all of these files, and latin1 reads any bytes.
    if (fs.lstatSync(file).isFile()) for (const hash of hashesIn(fs.readFileSync(file, "latin1"))) hashes.add(hash);
  }
  return hashes;
}

/** Refuse stored files that take more than an export holds. */
function refuseOver(bytes: number): void {
  if (bytes > MAX_ATTACHED_BYTES)
    throw new ExportRefused(
      `The attached files take ${sizeWords(bytes)} together, and an export holds at most ${sizeWords(MAX_ATTACHED_BYTES)} of them. Leave out --with attachments, or attach less. Nothing was written.`,
      "attached-too-large",
    );
}

/** Those of `found` whose bytes are copied into the new folder `to`; each one too large to be a stored file gets its stand-in there. Refused: more than MAX_ATTACHED_BYTES. */
function toCopy<F extends { name: string; size: number }>(found: readonly F[], to: string): F[] {
  const files = found.filter((f) => f.size <= MAX_FILE_BYTES);
  refuseOver(files.reduce((n, f) => n + f.size, 0));
  fs.mkdirSync(to);
  for (const f of found) if (f.size > MAX_FILE_BYTES) fs.writeFileSync(path.join(to, f.name), "", { flag: "wx" });
  return files;
}

/** The bytes of a stored file, or null when the store has none whose bytes are those of its name. */
function readWhole(store: AttachmentStore, hash: string): Buffer | null {
  try {
    return store.read(hash)?.bytes ?? null;
  } catch (e) {
    if (e instanceof AttachmentError) return null;
    throw e;
  }
}

/** Copy the stored files that `dir` names into its `architecture/attachments/` (see the header): from the commit, or for main from the project on disk. */
function copyStored(root: string, commit: Commit | null, dir: string): void {
  const hashes = storedNamed(dir);
  const to = path.join(dir, ARCH_DIR, ATTACHMENTS_DIR);
  // The store lists the plain files of a real folder only, by their names and sizes.
  const store = new AttachmentStore(attachmentsPath(root), { readOnly: true });
  if (commit) {
    const { repo, sha } = commit;
    /** Those the commit holds in another form than they were attached in: name → hash. */
    const otherForm = new Map<string, string>();
    let bytes = 0;
    for (const { name, data } of storedBytesAt(repo, sha, toCopy(storedFilesAt(repo, sha, hashes), to))) {
      fs.writeFileSync(path.join(to, name), data, { flag: "wx" });
      const { hash } = storedFileName(name)!;
      if (crypto.createHash("sha256").update(data).digest("hex") === hash) bytes += data.length;
      else otherForm.set(name, hash);
    }
    // Added up again: what stands in for a file in the commit can be much smaller than the file. One that is too large to be a stored file is never read.
    const onDisk = [...otherForm.values()].map((hash) => store.info(hash)?.size ?? 0);
    refuseOver(onDisk.reduce((n, size) => n + (size > MAX_FILE_BYTES ? 0 : size), bytes));
    for (const [name, hash] of otherForm) {
      const whole = readWhole(store, hash);
      if (whole) fs.writeFileSync(path.join(to, name), whole);
    }
    return;
  }
  const found = [...hashes].sort().flatMap((hash) => store.info(hash) ?? []);
  for (const { name } of toCopy(
    found.map(({ hash, ext, size }) => ({ name: `${hash}.${ext}`, size })),
    to,
  )) {
    const from = path.join(store.dir, name);
    // Looked at once more, because a copy follows a link.
    if (fs.lstatSync(from, { throwIfNoEntry: false })?.isFile()) fs.copyFileSync(from, path.join(to, name), fs.constants.COPYFILE_EXCL | fs.constants.COPYFILE_FICLONE);
  }
}

/** Whether a copied file is of the model: the workspace, the sidecar or a decision. */
const isOfModel = (rel: string): boolean => rel === WORKSPACE_FILE || rel === SIDECAR_FILE || rel.startsWith(`${DECISIONS_DIR}/`);

/** Copy the chosen version of the project at `projectRoot` into a new temporary project, with the `--without` choices applied. */
export function materialise(projectRoot: string, opts: MaterialiseOptions): Materialised {
  const root = path.resolve(projectRoot);
  const asked = [...opts.choices.with].filter((n) => NOT_AVAILABLE_YET.includes(n));
  if (asked.length) throw new Error(`--with ${asked.join(", ")}: not available yet.`);
  const isRef = opts.version.startsWith("ref:");
  const ref = isRef ? opts.version.slice("ref:".length) : "main";
  if (isRef && !ref.trim()) throw new GitError('"ref:" needs a git ref, e.g. ref:HEAD.');
  // Read first: a version that cannot be read leaves nothing behind.
  const read = isRef ? fromGit(root, ref, opts.choices) : { files: fromDisk(root, opts.choices), commit: null, date: null, roles: null };

  const { files, leftOut } = withoutRows(read.files, opts.choices);

  const made: string[] = [];
  const cleanup = () => made.forEach((dir) => fs.rmSync(dir, { recursive: true, force: true }));
  /** A new temporary project folder with these files in its `architecture/`. */
  const folder = (copied: readonly Copied[]): string => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dp-export-"));
    made.push(tmp);
    for (const f of copied) {
      const to = path.join(tmp, ARCH_DIR, ...f.rel.split("/"));
      fs.mkdirSync(path.dirname(to), { recursive: true });
      fs.writeFileSync(to, f.data);
    }
    return tmp;
  };
  let dir: string;
  let seen: SeenVersion | null = null;
  try {
    dir = folder(files);
    // A mark says who checked a contract and when, which is about people: it is never exported, whatever is chosen.
    const keys = [...new Set([...removedProperties(opts.choices), CONTRACT_SEEN_KEY])];
    const urls = opts.choices.without.has("links");
    if (keys.length || urls) {
      const project = new Project(dir);
      // Only when something is removed: a choice that finds nothing leaves the copy as it was, byte for byte.
      const probe = structuredClone(project.workspace);
      withoutProperties(probe, keys, { urls });
      if (JSON.stringify(probe) !== JSON.stringify(project.workspace)) project.edit((ws) => withoutProperties(ws, keys, { urls }), false);
    }
    if (opts.rule) {
      const sight = sightFrom(root, opts.rule);
      const view = versionFor(sight, new Project(dir));
      seen = { sight, view, whole: dir };
      const model = [...modelFilesFor(view)].map(([rel, data]): Copied => ({ rel: rel.split(path.sep).join("/"), data }));
      dir = folder([...model, ...files.filter((f) => !isOfModel(f.rel))]);
    }
    if (opts.choices.with.has("attachments")) copyStored(root, read.commit, dir);
  } catch (e) {
    cleanup();
    throw e;
  }
  return { dir, seen, source: { ref, sha: read.commit?.sha ?? null, commitDate: read.date, roles: read.roles }, leftOutRows: leftOut, cleanup };
}

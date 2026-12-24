/**
 * The model version a static export shows, copied into a temporary project folder (PRO-18, Wave 21a).
 *
 * The copy is the export's input: the `--without` choices are applied to it (as model edits, so the written model
 * keeps the canonical format), and then the real app answers every read from it (snapshot.ts). Nothing of the
 * project is ever written.
 *
 * Only a fixed list is copied, into `<tmp>/architecture/`:
 *   workspace.json, designperspectives.json      the model
 *   decisions/NNNN-*.md                         unless `--without decisions` (byte for byte)
 *   comments/*.json (and an earlier comments.json)  unless `--without comments`
 *   checklist/*.json (and an earlier checklist.json) only with `--with checklist`, without the design reviews of drafts and, with
 *                                                `--without findings`, without the rows made from a finding (they hold its title)
 *   reference/<slug>.md                          the reference notes (the library), unless `--without library`
 * Never drafts/, import/, roles.json, .dp/ or anything else. In the record folders only plain files are copied
 * (a link could point at any file on the machine). An earlier dp's single `comments.json` / `checklist.json` is
 * copied as it is (but for those rows): the read-only store of the temporary project reads it the way `dp serve --read-only` does, never splitting it.
 *
 * `main` is read from the project's `architecture/` on disk; `ref:<git ref>` from that commit, through git.ts.
 * The temporary project has no code folder of its own: the snapshot is built with `noCode`, so no code is read.
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { CHECKLIST_DIR } from "../core/checklist.js";
import { COMMENTS_DIR } from "../core/comments.js";
import { DECISION_FILE_RE, DECISIONS_DIR } from "../core/decisions.js";
import { isReferenceFile, REFERENCE_DIR } from "../core/reference.js";
import { commitDay, findRepo, GitError, GitSnapshot, recordFilesAt, resolveRef, type Repo } from "../core/git.js";
import { withoutProperties } from "../core/modelEdits.js";
import { isObj, stableJson } from "../core/util.js";
import { ARCH_DIR, NotFound, Project, SIDECAR_FILE, WORKSPACE_FILE } from "../core/project.js";
import type { RoleDef } from "../shared/permissions.js";
import { NOT_AVAILABLE_YET, removedProperties, type ExportChoices } from "./options.js";

export interface MaterialiseOptions {
  version: "main" | `ref:${string}`;
  choices: ExportChoices;
}

export interface Materialised {
  /** The temporary project folder (holds `architecture/`). */
  dir: string;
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
  /** The design reviews of drafts that were not copied: drafts are never exported. */
  draftReviews: number;
  /** Remove the temporary folder. */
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

/** Which folders and earlier single files the choices copy. */
function folders(choices: ExportChoices): { dir: string; keep: (name: string) => boolean; legacy: string | null }[] {
  const out: { dir: string; keep: (name: string) => boolean; legacy: string | null }[] = [];
  if (!choices.without.has("decisions")) out.push({ dir: DECISIONS_DIR, keep: (n) => DECISION_FILE_RE.test(n), legacy: null });
  if (!choices.without.has("comments")) out.push({ dir: COMMENTS_DIR, keep: () => true, legacy: `${COMMENTS_DIR}.json` });
  if (choices.with.has("checklist")) out.push({ dir: CHECKLIST_DIR, keep: () => true, legacy: `${CHECKLIST_DIR}.json` });
  if (!choices.without.has("library")) out.push({ dir: REFERENCE_DIR, keep: isReferenceFile, legacy: null });
  return out;
}

/** The ID of the design review of a draft that an item of the checklist, as it is in its file, is a row of; null for any other item. */
function draftReviewOf(item: unknown): string | null {
  if (!isObj(item) || !isObj(item.review) || item.review.draft === undefined || item.review.draft === null) return null;
  return typeof item.review.id === "string" ? item.review.id : "";
}

/** Whether an item of the checklist, as it is in its file, is a row of a design review that was made from a finding. */
const isFindingRow = (item: unknown): boolean => isObj(item) && isObj(item.review) && isObj(item.review.from) && item.review.from.type === "finding";

/**
 * The files without the rows of design reviews that are not exported: those of drafts, and with `--without findings` those made from
 * a finding. `reviews`: how many reviews of drafts there were. A file that is no JSON is kept: its store says so.
 */
function withoutRows(files: readonly Copied[], choices: ExportChoices): { files: Copied[]; reviews: number } {
  const reviews = new Set<string>();
  const noFindings = choices.without.has("findings");
  const parsed = (f: Copied): unknown => {
    try {
      return JSON.parse(f.data.toString("utf-8"));
    } catch {
      return null;
    }
  };
  const isRow = (item: unknown): boolean => {
    const id = draftReviewOf(item);
    if (id !== null) reviews.add(id);
    return id !== null || (noFindings && isFindingRow(item));
  };
  const isRecord = (f: Copied): boolean => f.rel.startsWith(`${CHECKLIST_DIR}/`);
  const kept = files.filter((f) => !isRecord(f) || !isRow(parsed(f)));
  // An earlier dp's single file counts only while there is no item file. Without the last of those it must not count again.
  const noRecordLeft = files.some(isRecord) && !kept.some(isRecord);
  const out = kept.flatMap((f): Copied[] => {
    if (f.rel !== `${CHECKLIST_DIR}.json`) return [f];
    if (noRecordLeft) return [];
    const data = parsed(f);
    if (!isObj(data) || !Array.isArray(data.items)) return [f];
    const items = data.items.filter((i) => !isRow(i));
    return items.length === data.items.length ? [f] : [{ rel: f.rel, data: Buffer.from(stableJson({ ...data, items }), "utf-8") }];
  });
  return { files: out, reviews: reviews.size };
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

function fromGit(root: string, ref: string, choices: ExportChoices): { files: Copied[]; sha: string; date: string | null; roles: RoleDef[] | null | undefined } {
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
  return { files, sha, date: commitDay(repo, sha), roles: snap.roles };
}

/** Copy the chosen version of the project at `projectRoot` into a new temporary project, with the `--without` choices applied. */
export function materialise(projectRoot: string, opts: MaterialiseOptions): Materialised {
  const root = path.resolve(projectRoot);
  const asked = [...opts.choices.with].filter((n) => NOT_AVAILABLE_YET.includes(n));
  if (asked.length) throw new Error(`--with ${asked.join(", ")}: not available yet.`);
  const isRef = opts.version.startsWith("ref:");
  const ref = isRef ? opts.version.slice("ref:".length) : "main";
  if (isRef && !ref.trim()) throw new GitError('"ref:" needs a git ref, e.g. ref:HEAD.');
  // Read first: a version that cannot be read leaves nothing behind.
  const read = isRef ? fromGit(root, ref, opts.choices) : { files: fromDisk(root, opts.choices), sha: null, date: null, roles: null };

  const { files, reviews } = withoutRows(read.files, opts.choices);

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dp-export-"));
  const cleanup = () => fs.rmSync(tmp, { recursive: true, force: true });
  try {
    const arch = path.join(tmp, ARCH_DIR);
    for (const f of files) {
      const to = path.join(arch, ...f.rel.split("/"));
      fs.mkdirSync(path.dirname(to), { recursive: true });
      fs.writeFileSync(to, f.data);
    }
    const keys = removedProperties(opts.choices);
    const urls = opts.choices.without.has("links");
    if (keys.length || urls) {
      const project = new Project(tmp);
      // Only when something is removed: a choice that finds nothing leaves the copy as it was, byte for byte.
      const probe = structuredClone(project.workspace);
      withoutProperties(probe, keys, { urls });
      if (JSON.stringify(probe) !== JSON.stringify(project.workspace)) project.edit((ws) => withoutProperties(ws, keys, { urls }), false);
    }
  } catch (e) {
    cleanup();
    throw e;
  }
  return { dir: tmp, source: { ref, sha: read.sha, commitDate: read.date, roles: read.roles }, draftReviews: reviews, cleanup };
}

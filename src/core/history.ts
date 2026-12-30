/**
 * History (DRF-06): the git commits that changed a project's model, each with what changed, and what
 * is not committed yet. Read-only: git is only read (DRF-05). A commit's model is compared with its
 * parent's; results are cached by commit, which never changes.
 *
 * For a person whose role has a "Cannot see" list (Wave 19, SEC-04) both versions are taken without what is hidden in either of them or in
 * main as it is now, and a commit that touches a hidden part has a fixed text for its subject (`commitForRole`).
 */

import path from "node:path";
import { hashesIn, refsInVersion } from "./attachmentRefs.js";
import { ATTACHMENTS_DIR } from "./attachments.js";
import { CHECKLIST_DIR } from "./checklist.js";
import { codeFolderNow } from "./codeFiles.js";
import { COMMENTS_DIR } from "./comments.js";
import { DRAFTS_DIR } from "./drafts.js";
import { BASE_DIR, DRAFT_FILE } from "./draftFiles.js";
import { readMarks } from "./draftStatus.js";
import { REFERENCE_DIR } from "./reference.js";
import { diffModels, type Snapshot } from "./diff.js";
import { type GitSnapshot, isModelFile, logWithParents, modelFilesAt, modelFrom, parentOf, resolveRef, textsAt, type GitModels, type Repo } from "./git.js";
import { repositoryOf } from "./gitPlace.js";
import { gitText, GitTimeout } from "./gitRun.js";
import { emptySidecar } from "./designPerspectivesFile.js";
import { rolesOnDisk } from "./roles.js";
import { NotFound, type ModelSource, type Project } from "./project.js";
import { touchesHidden } from "./seenDrafts.js";
import { closesPath, hidesKey, hidesObject, type HiddenSet } from "./visibility.js";
import type { Sight } from "./visibleModel.js";
import { isObj } from "./util.js";
import { emptyWorkspace } from "./workspace.js";
import { HIDDEN_COMMIT } from "../shared/hidingWords.js";
import type { RoleDef } from "../shared/permissions.js";
import { HISTORY_ITEMS_MAX, type ChangeSummary, type DecisionStatus, type HistoryChange, type HistoryEntry, type HistoryItem, type ObjectChange } from "../shared/types.js";

/** The commits whose changes are remembered, the ones asked for last. */
const CHANGES_KEPT = 500;
const cache = new Map<string, HistoryChange>();
const empty = (): Snapshot => ({ workspace: emptyWorkspace("(none)"), sidecar: emptySidecar(), decisions: [], roles: null });

/** What one commit changed in the model under `models` (a project's model folder); with `sight`, of what that person sees. `first`: its first parent, for who knows it. */
export function commitChange(project: string, models: GitModels, sha: string, sight: Sight | null = null, first?: string | null): HistoryChange {
  const kept = sight ? (seenChanges.get(sight) ?? new Map<string, HistoryChange>()) : cache;
  if (sight) seenChanges.set(sight, kept);
  const key = `${models.modelDir}|${sha}${sight ? `|${hiddenNow(sight).key}` : ""}`;
  const hit = kept.get(key);
  if (hit) {
    kept.delete(key);
    kept.set(key, hit);
    return { ...hit, project };
  }
  const repo = models.need();
  const parent = first === undefined ? parentOf(repo.cwd, sha) : first;
  const at = models.at(sha);
  const was = parent ? models.at(parent) : null;
  const [before, after]: Snapshot[] = [was ?? empty(), at.present ? at : empty()];
  const cs = diffModels(sight ? seenSnapshot(sight, before!, at) : before!, sight ? seenSnapshot(sight, after!, was) : after!, parent ?? "empty");
  // The design first, then what is set for it and what is beside it; in each group what was added, changed, removed.
  const items = [cs.elements, cs.relationships, cs.flows, cs.decisions, cs.settings, cs.stickies, cs.acks, cs.marks]
    .flatMap((group) => (["added", "changed", "removed"] as const).flatMap((change) => group.filter((c) => c.change === change)))
    .slice(0, HISTORY_ITEMS_MAX)
    .map(itemOf);
  const out: HistoryChange = { project, parent, summary: cs.summary, items };
  kept.set(key, out);
  if (kept.size > CHANGES_KEPT) kept.delete(kept.keys().next().value!);
  return out;
}

/** A change as the history tells it: which fields differ, and never what is in them, but for a decision's status and whether a rule is on. */
function itemOf(c: ObjectChange): HistoryItem {
  const after = (field: string) => c.fields.find((f) => f.field === field);
  const [status, off] = [c.type === "decision" ? after("status") : undefined, c.kind === "rules" ? after("off") : undefined];
  // "On, whatever the presets say" and "On" are the same place of the switch.
  const word = (v: unknown) => (String(v).startsWith("Off") ? ("off" as const) : String(v).startsWith("On") ? ("on" as const) : null);
  const now = off && word(off.after);
  return {
    id: c.id,
    type: c.type,
    kind: c.kind,
    name: c.name,
    change: c.change,
    // A limit of a rule has a label for the form it is set in ("Boxes that depend on it, from"), which says nothing in a sentence.
    fields: c.change === "changed" ? [...new Set(c.fields.map((f) => (c.kind === "rules" && f.field.startsWith("param:") ? "Its limits" : f.label)))] : [],
    homeKey: c.homeKey,
    ...(status ? { status: status.after as DecisionStatus } : {}),
    ...(now && now !== word(off.before) ? { switched: now } : {}),
  };
}

/** The same for a person with a rule, by what was hidden then. */
const seenChanges = new WeakMap<Sight, Map<string, HistoryChange>>();

/** A version as a person with a rule sees it beside `other`. What the roles cannot see is not told: a list says which tags hide something. */
export function seenSnapshot(sight: Sight, version: Snapshot, other: ModelSource | null): Snapshot {
  const { workspace, sidecar, decisions } = sight.filter({ workspace: version.workspace, sidecar: version.sidecar, decisions: version.decisions ?? [] }, other);
  return { workspace, sidecar, decisions, roles: version.roles && version.roles.map((r) => ({ ...r, cannotSee: [] })) };
}

// ------------------------------------------------------------------ a commit, for a person with a rule

/** What `commitForRole` found, by the project, the commit and what was hidden then: a commit never changes, what is hidden does. */
const touched = new WeakMap<Sight, Map<string, boolean>>();
const TOUCHED_KEPT = 4000;

/** What main hides now, for this sight. Its key is the same as long as main hides the same things. */
export const hiddenNow = (sight: Sight): HiddenSet => sight.hiddenIn({ workspace: emptyWorkspace(), decisions: [] });

/**
 * Whether a commit touches a part that a person with a rule cannot see. If so (`partial`), show HIDDEN_COMMIT (shared/hidingWords.ts) in
 * place of its subject: a subject is free text, and whoever changed something hidden may have named it. Author, date and hash can stay.
 *
 * - `repo`: the project's git reader (`ctx.gitModels`, or `new GitModels(project.dir)`), also where the commit is one of the code folder's.
 * - `sha`: the commit, in the repository of the model folder, in the code folder's, or in both when that is one.
 * - `sight`: what the person sees (`sel().sight`, or `sightFor(who)`). With no sight there is nothing to ask: the subject stays.
 * - `codeDir`: the code folder, null without one; pass it only while `codeFolderNow(project)` is null, since git is asked in it.
 *
 * It does if it changes anything hidden in the version it made, in the one before it or in main as it is now: in the model; in a draft;
 * in a comment or a checklist item about something hidden; in what a role cannot see; in a file of the code that is closed. A commit that
 * cannot be read, or that changes a file of the model folder that dp cannot judge (the code import's), counts as one that does.
 *
 * Main is taken as it was last read (every request reads it again first; a caller without a selection calls `project.reloadIfChanged()`).
 * The answer is remembered, so asking for each commit of a list is fine.
 */
export function commitForRole(repo: GitModels, sha: string, sight: Sight, codeDir: string | null = null): { partial: boolean } {
  const known = touched.get(sight) ?? new Map<string, boolean>();
  touched.set(sight, known);
  const key = JSON.stringify([repo.modelDir, codeDir, sha, hiddenNow(sight).key]);
  const had = known.get(key);
  if (had !== undefined) return { partial: had };
  let partial: boolean;
  try {
    partial = touchesPart(repo, sha, sight, codeDir);
  } catch (e) {
    if (e instanceof GitTimeout) return { partial: true }; // git may say it the next time
    partial = true;
  }
  known.set(key, partial);
  if (known.size > TOUCHED_KEPT) known.delete(known.keys().next().value!);
  return { partial };
}

function touchesPart(models: GitModels, sha: string, sight: Sight, codeDir: string | null): boolean {
  const here = (cwd: string): boolean => {
    try {
      return resolveRef({ prefix: "", cwd }, sha) !== "";
    } catch (e) {
      if (e instanceof NotFound) return false;
      throw e;
    }
  };
  const repo = models.get();
  const [inModel, inCode] = [repo !== null && here(repo.cwd), codeDir !== null && here(codeDir)];
  if (!inModel && !inCode) return true;
  const hidden = [hiddenNow(sight)];
  if (repo && inModel) {
    const parent = parentOf(repo.cwd, sha);
    const [before, after] = [parent === null ? null : models.at(parent), models.at(sha)];
    hidden.push(sight.hiddenIn(after, before), ...(before ? [sight.hiddenIn(before, after)] : []));
    if (hidden.some((h) => h.everything) || modelFolderTouched(repo, { before, after }, sight, hidden)) return true;
  }
  if (codeDir === null || !inCode) return false;
  const closed = hidden.map(closesPath);
  const own = `${path.relative(codeDir, models.modelDir).split(path.sep).join("/")}/`;
  return changedFiles(codeDir, sha, parentOf(codeDir, sha)).some((rel) => !rel.startsWith(own) && closed.some((test) => test(rel)));
}

/** The files a commit changed in the folder `cwd`, relative to it; of a merge those that differ from its first parent. */
const changedFiles = (cwd: string, sha: string, parent: string | null): string[] =>
  gitText(cwd, ["diff-tree", "-r", "-z", "--name-only", "--no-renames", "--no-ext-diff", "--no-commit-id", "--relative", ...(parent === null ? ["--root", sha] : [parent, sha])])
    .split("\0")
    .filter(Boolean);

/** The versions of the model that a commit is between; no `before`: it has no parent. */
interface Between {
  before: GitSnapshot | null;
  after: GitSnapshot;
}

/** The files of the model folder in which git's own settings are, about no part of the model. */
const GIT_FILES: ReadonlySet<string> = new Set([".gitignore", ".gitattributes"]);

/** The part of `touchesPart` about the model folder. `hidden`: what main hides now, and what the two versions hide. */
function modelFolderTouched(repo: Repo, { before, after }: Between, sight: Sight, hidden: readonly HiddenSet[]): boolean {
  if (touchesHidden(sight, before ?? { workspace: emptyWorkspace(), sidecar: emptySidecar(), decisions: [] }, after)) return true;
  if (listsOf(before?.roles ?? null) !== listsOf(after.roles)) return true;
  const drafts = new Set<string>();
  const [records, notes, stored]: [string[], string[], string[]] = [[], [], []];
  for (const rel of changedFiles(repo.cwd, after.sha, before?.sha ?? null)) {
    if (isModelFile(rel) || GIT_FILES.has(rel)) continue;
    const [folder, name, ...rest] = rel.split("/") as [string, ...string[]];
    if (name === undefined) return true;
    if (folder === DRAFTS_DIR && rest.length) drafts.add(name);
    else if (folder === COMMENTS_DIR || folder === CHECKLIST_DIR) records.push(rel);
    else if (folder === REFERENCE_DIR) notes.push(rel);
    else if (folder === ATTACHMENTS_DIR) stored.push(name);
    else return true;
  }
  const versions = before ? [before, after] : [after];
  if ([...drafts].some((id) => versions.some(({ sha }) => draftTouched(repo, id, sha, sight, hidden)))) return true;
  if (!records.length && !stored.length) return false;

  const seen = versions.map((v) => ({ v, as: sight.filter(v, before, after) }));
  // Records name things by their IDs. A flow that lost all its steps, and a hidden decision, are in no list of hidden IDs.
  const gone = new Set<string>();
  for (const { v, as } of seen) {
    const flows = new Set(as.workspace.views.dynamicViews.map((f) => f.key));
    for (const f of v.workspace.views.dynamicViews) if (!flows.has(f.key)) gone.add(f.key);
    for (const file of as.hidden.decisions) gone.add(file).add(file.slice(0, 4));
  }
  const isHidden = (text: string): boolean => gone.has(text) || hidden.some((h) => hidesKey(h, text));
  // What was in a file before the commit counts as well as what is in it now. Null: it cannot be read.
  const texts = (files: readonly string[]): (string | null)[] =>
    versions.flatMap(({ sha }) => {
      const read = files.length ? textsAt(repo.cwd, sha, files) : new Map<string, string | null>();
      return files.map((f) => (read.has(f) ? (read.get(f) ?? "") : null));
    });
  const said = texts(records);
  if (said.some((text) => text === null || (text !== "" && names(text, isHidden)))) return true;
  // A stored file has its hash for a name. It is a hidden part's unless something the person sees refers to it.
  const known = new Set([...said, ...texts(notes)].flatMap((text) => [...hashesIn(text ?? "")]));
  for (const { as } of seen) for (const { hash } of refsInVersion(as.workspace, as.decisions)) known.add(hash);
  return stored.some((name) => !known.has(name.slice(0, 64)));
}

/** Which roles cannot see what, in a version: the same text for the same lists. A roles file that cannot be read is like no other. */
const listsOf = (roles: readonly RoleDef[] | null | undefined): string =>
  roles === undefined ? "unreadable" : JSON.stringify((roles ?? []).flatMap((r) => (r.cannotSee.length ? [[r.id, ...r.cannotSee]] : [])).sort((a, b) => (a[0]! < b[0]! ? -1 : 1)));

/** Whether a JSON text holds the ID of something hidden as one of its values; true for one that is no JSON. */
function names(text: string, isHidden: (value: string) => boolean): boolean {
  const inside = (v: unknown): boolean => (typeof v === "string" ? isHidden(v) : Array.isArray(v) ? v.some(inside) : isObj(v) && Object.values(v).some(inside));
  try {
    return inside(JSON.parse(text));
  } catch {
    return true;
  }
}

/** Whether a draft, as it is in a commit, changes something hidden: against its own copy of main, or in the code files it plans. */
function draftTouched(repo: Repo, id: string, sha: string, sight: Sight, hidden: readonly HiddenSet[]): boolean {
  const at = (folder: string) => modelFrom(modelFilesAt({ cwd: repo.cwd, prefix: `${repo.prefix}${folder}/` }, sha), "in this commit");
  const draft = at(`${DRAFTS_DIR}/${id}`);
  if (!draft.present) return false; // not there at this side of the commit
  const base = at(`${DRAFTS_DIR}/${id}/${BASE_DIR}`);
  if (!base.present || touchesHidden(sight, base, draft)) return true;
  // A Deprecated mark on a hidden part is in the draft's own file only, and the commit's words may be about it.
  const meta = `${DRAFTS_DIR}/${id}/${DRAFT_FILE}`;
  const about = textsAt(repo.cwd, sha, [meta]);
  if (!about.has(meta)) return true;
  const marks = readMarks(JSON.parse(about.get(meta) || "null"));
  const seenBase = sight.hiddenIn(base);
  if (marks.some((m) => [...hidden, seenBase].some((h) => hidesObject(h, m.id)))) return true;
  const file = `${DRAFTS_DIR}/${id}/code.json`;
  const plan = textsAt(repo.cwd, sha, [file]);
  if (!plan.has(file)) return true;
  const text = plan.get(file);
  if (!text) return false;
  const planned: unknown = JSON.parse(text);
  const files = isObj(planned) && isObj(planned.files) ? Object.keys(planned.files) : [];
  return hidden.map(closesPath).some((closed) => files.some(closed));
}

/** The main model now compared with HEAD: what is not committed yet (null: no repository or no commit); with `sight`, of what that person sees. */
export function uncommitted(project: Project, models: GitModels, sight: Sight | null = null): ChangeSummary | null {
  if (!models.get()) return null;
  try {
    project.reloadIfChanged();
    // The roles file on disk too, so a role change not committed yet counts (roles are never part of a draft).
    const now: Snapshot = { workspace: project.workspace, sidecar: project.sidecar, decisions: project.decisions, roles: rolesOnDisk(project.root) };
    const head = models.at("HEAD");
    return (sight ? diffModels(seenSnapshot(sight, head, project), seenSnapshot(sight, now, head), "HEAD") : diffModels(head, now, "HEAD")).summary;
  } catch {
    return null; // no commit yet
  }
}

/** Whether the model is in a repository in which nothing was committed yet. */
export function noCommitYet(models: GitModels): boolean {
  const repo = models.get();
  if (!repo) return false;
  try {
    resolveRef(repo, "HEAD");
    return false;
  } catch (e) {
    return e instanceof NotFound; // git that did not answer in time says nothing
  }
}

/** What a person cannot see of one project, for the subjects of the commits: a commit can be of several projects of a hub. */
export interface HiddenOf {
  /** The repositories that the project's model and code are in (`repositoryOf`). */
  repositories: readonly (string | null)[];
  /** Whether a commit of one of them touches a part that is hidden. */
  partial(sha: string): boolean;
}

export function hiddenOf(project: Project, models: GitModels, sight: Sight): HiddenOf {
  project.reloadIfChanged();
  const codeDir = codeFolderNow(project) === null ? project.codeRoot : null;
  return { repositories: [project.dir, codeDir].map((dir) => dir && repositoryOf(dir)), partial: (sha) => commitForRole(models, sha, sight, codeDir).partial };
}

/** The same for a project that cannot be loaded: nothing tells what a commit of its repository touches. */
export const allHiddenOf = (modelDir: string): HiddenOf => ({ repositories: [repositoryOf(modelDir)], partial: () => true });

/**
 * Commits that touched any of the projects' model folders, newest first, each with what it changed per project. `sight`: what the person
 * sees of the project, null for all of it. `hidden`: every project of which they see a part, also one that is not in the list: a commit
 * that touches a hidden part of any has a fixed text for its subject.
 */
export function history(projects: { id: string; project: Project; models: GitModels; sight?: Sight | null }[], limit = 20, hidden: readonly HiddenOf[] = []): HistoryEntry[] {
  const bySha = new Map<string, HistoryEntry>();
  const logs: string[][] = [];
  for (const p of projects) {
    if (!p.models.get()) continue;
    const log = logWithParents(p.project.dir, ["."], limit);
    logs.push(log.map(({ entry }) => entry.sha));
    const common = hidden.length ? repositoryOf(p.project.dir) : null;
    const here = hidden.filter((h) => common === null || h.repositories.includes(common));
    for (const { entry: e, parent } of log) {
      let entry = bySha.get(e.sha);
      if (!entry) {
        const partial = here.some((h) => h.partial(e.sha));
        entry = { sha: e.sha, date: e.date, author: e.author, subject: partial ? HIDDEN_COMMIT : e.subject, changes: [], ...(partial ? { partial } : {}) };
        bySha.set(e.sha, entry);
      }
      try {
        entry.changes.push(commitChange(p.id, p.models, e.sha, p.sight, parent));
      } catch {
        /* a commit whose model cannot be read: listed without its changes */
      }
    }
  }
  return mergeLogs(logs, bySha).slice(0, limit);
}

/**
 * The projects' logs (each newest first, in git's order) as one list, newest first. Dates have a
 * second's resolution, so on equal dates git's own order decides: a commit that still comes later in
 * another project's log is not taken before what precedes it there.
 */
function mergeLogs(logs: string[][], bySha: Map<string, HistoryEntry>): HistoryEntry[] {
  const out: HistoryEntry[] = [];
  const done = new Set<string>();
  const heads = logs.map(() => 0);
  const date = (sha: string) => bySha.get(sha)!.date;
  for (;;) {
    for (let i = 0; i < logs.length; i++) while (heads[i]! < logs[i]!.length && done.has(logs[i]![heads[i]!]!)) heads[i]!++;
    const live = logs.map((l, i) => (heads[i]! < l.length ? l[heads[i]!]! : null)).filter((x): x is string => x !== null);
    if (!live.length) return out;
    const newest = live.reduce((a, b) => (date(b) > date(a) ? b : a));
    const ties = live.filter((s) => date(s) === date(newest));
    const laterElsewhere = (s: string) => logs.some((l, i) => l.indexOf(s, heads[i]! + 1) > heads[i]!);
    const pick = ties.find((s) => !laterElsewhere(s)) ?? ties[0]!;
    out.push(bySha.get(pick)!);
    done.add(pick);
  }
}

/**
 * Reports for the command line and CI (Stage C3): `dp check` (problems in the model, its drafts
 * and its code mapping) and `dp diff` (what changed between two versions, as Markdown for a pull
 * request comment, or JSON).
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { checklistPath, ChecklistStore } from "./checklist.js";
import { expandPaths } from "./codeMap.js";
import { cleanRel, DiskCode, type CodeGate, type CodeSource } from "./codeFiles.js";
import { ownFolderTest } from "./codeView.js";
import { checkKeyCode, keyCodeEntriesOf, keyCodeListText } from "./keyCode.js";
import { decisionWarnings } from "./decisions.js";
import { closedInModel } from "./dotPaths.js";
import { Drafts } from "./drafts.js";
import type { Snapshot } from "./diff.js";
import { stepSamples } from "./flows.js";
import { ACCESS_KEY, accessOf, buildIndex, CODE_KEY, elementSummary, EXAMPLE_KEY, getJson, relationshipSummary, STAGES_KEY, type Index } from "./modelEdits.js";
import { isObj, str } from "./util.js";
import type { Workspace } from "./workspace.js";
import { unmappedCodeWarnings } from "../import/unmappedCode.js";
import { AttachmentStore, attachmentsPath, MAX_PROJECT_BYTES, nearCap } from "./attachments.js";
import { keptHashes, projectRefs, type RefSources, type RefUse } from "./attachmentRefs.js";
import { CommentStore, commentsPath, targetNamesIn, targetsIn } from "./comments.js";
import { ReferenceStore, referencePath } from "./reference.js";
import { usedRoles } from "./roles.js";
import type { Project } from "./project.js";
import { conditionText } from "../shared/conditions.js";
import { accessCheck, accessListText, type AccessColumn, type AccessEntry } from "../shared/dataAccess.js";
import { SAMPLE_MAX } from "../shared/samples.js";
import { trimNewlines, trimSample } from "../shared/text.js";
import type { AttachmentRef, ChangeSet, CommentCounts, CommentDiffCounts, CommentThread, Condition, DataAccess, FieldChange, ObjectChange } from "../shared/types.js";

export interface CheckResult {
  errors: string[];
  warnings: string[];
  /** Notes that never fail `dp check` (not even with `--strict`): things only this computer can tell. */
  infos: string[];
  /** Comment counts (information only); set only when `CheckOptions.comments` asked for them. */
  comments?: CommentCounts;
}

export interface CheckOptions {
  /**
   * Look on this computer for the files of decisions' `local:` links (an info line for each one that is not there). Only
   * the CLI asks for it: a server never looks at paths outside the project for a request.
   */
  localLinks?: boolean;
  /** Count the comment threads (`CheckResult.comments`, and an info line when there are any or some could not be read). Only `dp check` asks. */
  comments?: boolean;
  /**
   * Check the key code of every element (`dp.code.key`, COD-15) against this code, through this gate (the caller builds it:
   * `projectCodeGate` in src/assistant/fileGate.ts; core never imports the assistant). Absent: no key-code lines at all (the
   * home page card and the import status call `checkProject` without one). `{problem}`: why there is no gate; one info line
   * says key code was not checked (only when some element has key code).
   */
  keyCode?: { source: CodeSource; gate: CodeGate } | { problem: string };
}

/** `~/x` with the home folder; an absolute path as it is. */
const expandHome = (p: string): string => (p.startsWith("~/") ? path.join(os.homedir(), p.slice(2)) : p);

const OWN_FOLDERS = "one of the project's own folders (architecture/ or .dp/): dp never reads code there";

/**
 * Whether a code path lies in the project's own folders (`ownFolders`). It may well exist, but no reader of code opens it, so
 * neither "does not exist" nor silence would be true. A path that leaves the code folder is not one of them.
 */
function ownPathTest(main: Project): (p: string) => boolean {
  const own = ownFolderTest(main, new DiskCode(main.codeRoot));
  return (p) => cleanRel(p) !== null && own(p);
}

/** Model rule errors in the main model and every draft; warnings for code paths that do not exist, are hidden or lie in the
 *  project's own folders, for decisions about objects no longer in the model, decisions' `code:` links to files not in the code folder or in those folders,
 *  decisions citing assumptions the checklist does not have, (once an import was started) for source files under a
 *  container that no component maps, for the main model's data access (`dataAccessChecks`), for the main model's samples
 *  over the cap (`longSampleWarnings`), and for attachments (stored files nothing uses, a store near its cap, references
 *  to files the store does not hold). An info when no role of an accepted roles file holds `attach`, and when the model
 *  is too large for the check of sensitive data people can delete. With `localLinks`, infos for `local:` links whose file
 *  is not on this computer. */
export function checkProject(main: Project, opts: CheckOptions = {}): CheckResult {
  const errors = [...main.loadErrors];
  const warnings: string[] = [];
  const infos: string[] = [];
  const drafts = new Drafts(main);
  for (const d of drafts.list()) {
    try {
      for (const e of drafts.get(d.id).loadErrors) errors.push(`Draft "${d.title}": ${e}`);
    } catch (e) {
      errors.push(`Draft "${d.title}" cannot be read: ${(e as Error).message}`);
    }
  }
  let idx: Index | null = null;
  try {
    idx = buildIndex(main.workspace);
  } catch {
    /* duplicate IDs: already an error */
  }
  if (idx) {
    const isOwn = ownPathTest(main);
    /** Warns about code paths that are hidden, in the project's own folders or missing; gives those paths back. */
    const check = (label: string, all: string[]): string[] => {
      // A hidden path is closed unless dp's built-in list covers it (SEC-02): say so, rather than calling it missing. What this
      // computer adds to that list does not count, so the answer is the same everywhere.
      const hidden = all.filter((p) => closedInModel(cleanRel(String(p)) ?? String(p)));
      for (const h of hidden) warnings.push(`${label} points to "${h}", a hidden path (a name starting with a dot) that cannot be mapped, so it maps nothing.`);
      const shown = all.filter((p) => !hidden.includes(p));
      const own = shown.filter(isOwn);
      for (const o of own) warnings.push(`${label} points to "${o}", which is in ${OWN_FOLDERS}, so it maps nothing.`);
      const paths = shown.filter((p) => !own.includes(p));
      if (!paths.length) return [...hidden, ...own];
      const [, missing] = expandPaths(main.codeRoot, paths);
      for (const m of missing) warnings.push(`${label} points to "${m}", which does not exist in ${main.codeRoot}.`);
      return [...hidden, ...own, ...missing];
    };
    const unchecked: string[] = [];
    const keyed = opts.keyCode;
    for (const el of idx.elements.values()) {
      const gone = check(`"${el.name}"`, getJson<string>(el, CODE_KEY));
      const entries = keyed ? keyCodeEntriesOf(el) : [];
      if (!keyed || !entries.length) continue;
      if ("problem" in keyed) {
        unchecked.push(keyed.problem);
        continue;
      }
      const found = checkKeyCode(keyed.source, keyed.gate, { codePaths: getJson<string>(el, CODE_KEY), keyCode: entries }, { missingPaths: gone });
      for (const c of found) {
        const who = `"${el.name}"`;
        const what = c.entry.name === undefined || c.entry.name === "" ? `key code "${c.entry.path}"` : `key code "${c.entry.name}" in "${c.entry.path}"`;
        if (c.status === "file-missing") warnings.push(`${who} has key code "${c.entry.path}", which is not in ${keyed.source.label}.`);
        else if (c.status === "name-missing") warnings.push(`${who} has ${what}, which is not in the file any more.`);
        else if (c.status === "outside-paths") warnings.push(`${who} has key code "${c.entry.path}", which is not under its code paths any more.`);
        else if (c.status === "moved") infos.push(`${who} ${what} moved from line ${c.entry.line ?? "?"} to line ${c.line ?? "?"}.`);
      }
    }
    if (unchecked[0] !== undefined) infos.push(`Key code was not checked: ${unchecked[0]}`);
    for (const r of idx.relationships.values()) check(`Relationship "${lineName(idx, r)}"`, getJson<string>(r, CODE_KEY));
    const i = idx;
    warnings.push(...decisionWarnings(main.decisions, (id) => i.elements.has(id) || i.relationships.has(id)));
    warnings.push(...unmappedCodeWarnings(main.root, main.workspace));
    const access = dataAccessChecks(idx);
    warnings.push(...access.warnings);
    infos.push(...access.infos);
    warnings.push(...longSampleWarnings(idx, main.workspace));
  }
  warnings.push(...decisionLinkWarnings(main));
  let comments: CommentStore | null = null;
  try {
    comments = new CommentStore(commentsPath(main.root), { readOnly: true });
  } catch {
    /* comments that cannot be read: their own checks report them */
  }
  const files = attachmentChecks(main, drafts, comments);
  warnings.push(...files.warnings);
  infos.push(...files.infos);
  if (opts.localLinks) infos.push(...localLinkInfos(main));
  if (!opts.comments) return { errors, warnings, infos };
  const counts = commentCounts(main, drafts, comments);
  const line = commentsLine(counts);
  if (line) infos.push(line);
  return { errors, warnings, infos, comments: counts };
}

/** The comment counts of `dp check`: threads by status, those about objects the main model does not have (and which of them a draft has), and thread files that could not be read. */
function commentCounts(main: Project, drafts: Drafts, store: CommentStore | null): CommentCounts {
  const counts: CommentCounts = { open: 0, resolved: 0, notInMain: 0, inDraftOnly: 0, unreadable: 0 };
  if (!store) return counts;
  counts.unreadable = store.problems().length;
  const threads = store.list();
  let inMain: (t: CommentThread["target"]) => boolean = () => true;
  try {
    inMain = targetsIn(main.workspace);
  } catch {
    /* duplicate IDs in the main model: already an error; every thread is then counted as present */
  }
  const draftHas = new Map<string, (t: CommentThread["target"]) => boolean>();
  let draftIds: string[] | null = null;
  const inSomeDraft = (t: CommentThread["target"]): boolean => {
    draftIds ??= drafts.ids();
    for (const id of draftIds) {
      let has = draftHas.get(id);
      if (!has) {
        try {
          has = targetsIn(drafts.get(id).workspace);
        } catch {
          has = () => false; // a draft that cannot be read is already reported
        }
        draftHas.set(id, has);
      }
      if (has(t)) return true;
    }
    return false;
  };
  for (const t of threads) {
    if (t.status === "resolved") counts.resolved++;
    else counts.open++;
    if (!inMain(t.target)) {
      counts.notInMain++;
      if (inSomeDraft(t.target)) counts.inDraftOnly++;
    }
  }
  return counts;
}

const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

/** The info line of `dp check` for comments, or null when there are no threads and no unreadable files. */
export function commentsLine(c: CommentCounts): string | null {
  if (c.open + c.resolved + c.unreadable === 0) return null;
  let line = `Comments: ${plural(c.open, "open thread", "open threads")}, ${c.resolved} resolved`;
  if (c.notInMain > 0) {
    line += `; ${c.notInMain === 1 ? "1 about an object" : `${c.notInMain} about objects`} not in the main model`;
    if (c.inDraftOnly > 0) line += ` (${c.inDraftOnly} still in a draft)`;
  }
  if (c.unreadable > 0) line += `; ${plural(c.unreadable, "comment file", "comment files")} could not be read`;
  return `${line}.`;
}

/** What `dp diff` counts between the threads of two versions: new threads, and new replies (every reply of a new thread counts). */
export function commentDiffCounts(before: CommentThread[], after: CommentThread[]): CommentDiffCounts {
  const was = new Map(before.map((t) => [t.id, new Set(t.replies.map((r) => r.id))]));
  let newThreads = 0;
  let newReplies = 0;
  for (const t of after) {
    const old = was.get(t.id);
    if (!old) newThreads++;
    for (const r of t.replies) if (!old?.has(r.id)) newReplies++;
  }
  return { newThreads, newReplies };
}

/** The Markdown line of `dp diff` for comments, or null when nothing is new. `c` null: git could not read the comments. */
function commentDiffLine(c: CommentDiffCounts | null, baseLabel: string): string | null {
  if (c === null) return "Comments: not counted (git could not read the comment files).";
  const parts = [c.newThreads > 0 ? plural(c.newThreads, "new thread", "new threads") : "", c.newReplies > 0 ? plural(c.newReplies, "new reply", "new replies") : ""].filter(Boolean);
  return parts.length ? `Comments: ${parts.join(", ")} since ${baseLabel}.` : null;
}

/** A relationship as `dp check` names it: "Source → Destination" (an ID for an end that is not in the model). */
function lineName(idx: Index, r: { sourceId: string; destinationId: string }): string {
  return `${idx.elements.get(r.sourceId)?.name ?? r.sourceId} → ${idx.elements.get(r.destinationId)?.name ?? r.destinationId}`;
}

/**
 * One warning per stored sample over SAMPLE_MAX (RUN-01): a relationship's own, a stage's and a flow step's, in that order,
 * each measured as an edit measures it (cleaned: `trimSample`, a flow step's `trimNewlines`). An edit refuses only a new or
 * changed sample, so these were stored by an older dp or by hand; they are kept, and nothing is changed on disk. Run on the
 * main model only, as the other model warnings are.
 */
export function longSampleWarnings(idx: Index, ws: Workspace): string[] {
  const out: string[] = [];
  const warn = (holder: string, n: number) =>
    out.push(`${holder}: its sample is ${n.toLocaleString("en-US")} characters; dp takes ${SAMPLE_MAX.toLocaleString("en-US")} at most. Nothing was changed.`);
  for (const r of idx.relationships.values()) {
    const own = trimSample(r.properties?.[EXAMPLE_KEY] ?? "");
    if (own.length > SAMPLE_MAX) warn(`Relationship "${lineName(idx, r)}"`, own.length);
    for (const st of getJson(r, STAGES_KEY)) {
      if (!isObj(st) || typeof st.example !== "string") continue;
      const text = trimSample(st.example);
      if (text.length > SAMPLE_MAX) warn(`Relationship "${lineName(idx, r)}", stage "${str(st.name) || str(st.id)}"`, text.length);
    }
  }
  for (const s of stepSamples(ws)) {
    const text = trimNewlines(s.example);
    if (text.length > SAMPLE_MAX) warn(`Flow "${s.flow}", step ${s.step}`, text.length);
  }
  return out;
}

const byName = (a: string, b: string): number => a.localeCompare(b, "en");
const byId = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
/** Holder name, then data name (IDs break ties): the order of the data access warnings within each check. */
const byHolderAndData = (a: Pick<AccessColumn, "holderName" | "holderId" | "asset">, b: Pick<AccessColumn, "holderName" | "holderId" | "asset">): number =>
  byName(a.holderName, b.holderName) || byId(a.holderId, b.holderId) || byName(a.asset, b.asset) || byId(a.asset, b.asset);

/** The data access warnings of `dp check` (`dataAccessChecks`). */
export function dataAccessWarnings(idx: Index, opts: { maxSteps?: number } = {}): string[] {
  return dataAccessChecks(idx, opts).warnings;
}

/**
 * The data access checks of `dp check` (Wave 4), on the main model only, as the Data access page's matrix has it
 * (src/shared/dataAccess.ts `accessCheck`, which reads the same rules without building the whole matrix) and without the
 * hub's catalog, which `dp check` cannot see. Warnings in this order, each by holder name, then data name:
 * 1. sensitive data that people can delete, on their own line or through what they can reach: one warning per data item,
 *    naming the first ACCESS_CHECK_NAMED (5) people in name order, each with their own line or the path, then how many more;
 * 2. data that lines read, update or delete but none creates; not when an entry for it is an old write (its letters were
 *    never chosen), nor when its holder is external or a linked catalog copy (its creators may be outside this model);
 * 3. data a line names that neither end lists (then by the line's name); not when an end is a linked catalog copy (its
 *    shared data is in the hub's catalog).
 * The first check walks the lines from every person, within a budget of steps (ACCESS_CHECK_STEPS, or `maxSteps`): on a
 * model too large for it, it is skipped and a warning says so, with the counts and where to look (a skipped check must not pass as a clean one). The other two read only the entries.
 * Nothing is built when no line names any data, so a large model without data access stays fast.
 */
export function dataAccessChecks(idx: Index, opts: { maxSteps?: number } = {}): { warnings: string[]; infos: string[] } {
  const lines = [...idx.relationships.values()];
  if (!lines.some((r) => r.properties?.[ACCESS_KEY] !== undefined && accessOf(r).length)) return { warnings: [], infos: [] };
  const elements = [...idx.elements.keys()].map((id) => elementSummary(idx, id));
  const m = accessCheck(elements, lines.map(relationshipSummary), null, { maxSteps: opts.maxSteps });
  const nameOf = (id: string): string => m.names.get(id) ?? id;
  const columns = [...m.columns].sort(byHolderAndData);
  const out: string[] = [];
  const infos: string[] = [];

  const deletes = new Map(m.deletes.map((d) => [d.columnKey, d] as const));
  for (const c of columns) {
    const d = deletes.get(c.key);
    if (!d) continue;
    // The surest way first: letters someone chose (the person's own line, then a path), then an old write.
    const who = d.people.map((x) => {
      const where = x.own ? "on their own line" : `can reach, through ${x.example.through.map(nameOf).join(" → ")}`;
      return `${x.name} (${where}${x.legacy ? ", an old write: choose its letters" : ""})`;
    });
    const more = d.count > who.length ? `; and ${d.count - who.length} more` : "";
    out.push(`Sensitive data "${c.asset}" in ${c.holderName} can be deleted by ${d.count === 1 ? "1 person" : `${d.count} people`}: ${who.join("; ")}${more}.`);
  }
  if (m.skipped) {
    const n = (x: number): string => x.toLocaleString("en-US");
    const s = m.skipped;
    out.push(
      `The check for sensitive data that people can delete was skipped: the model is too large for it (${n(s.people)} people, ${n(s.elements)} elements and ${n(s.lines)} lines; following the lines from the people takes more than ${n(s.maxSteps)} steps). Nothing was checked for deletes. The Data access page still shows every letter: look there for who can reach which data.`,
    );
  }

  const used = new Map<string, AccessEntry[]>();
  for (const e of m.entries) {
    const list = used.get(e.columnKey);
    if (list) list.push(e);
    else used.set(e.columnKey, [e]);
  }
  for (const c of columns) {
    // Data neither end lists is the third check's; a linked copy's creators may be in other projects.
    if (c.group !== "listed" || c.holderExternal || c.holderLinked) continue;
    const list = used.get(c.key);
    if (!list || list.some((e) => e.legacy || e.ops.includes("C"))) continue;
    out.push(`Nobody creates "${c.asset}" of ${c.holderName}: lines read, update or delete it, but none creates it.`);
  }

  const group = new Map(m.columns.map((c) => [c.key, c.group] as [string, AccessColumn["group"]]));
  const linked = new Set(elements.filter((e) => e.catalogId).map((e) => e.id));
  const unlisted = m.entries
    .filter((e) => group.get(e.columnKey) === "not-listed" && !linked.has(e.holderId) && !linked.has(e.actingId))
    .map((e) => {
      const r = idx.relationships.get(e.relationshipId);
      return { ...e, holderName: nameOf(e.holderId), line: r ? lineName(idx, r) : e.relationshipId };
    })
    .sort((a, b) => byHolderAndData(a, b) || byName(a.line, b.line) || byId(a.relationshipId, b.relationshipId));
  for (const x of unlisted) out.push(`Relationship "${x.line}" names the data "${x.asset}", which neither end lists.`);
  return { warnings: out, infos };
}

/** Unused stored files named in full, then counted. */
const UNUSED_SHOWN = 3;
/** Missing files given a line each, then counted; places named per missing file. */
const MISSING_SHOWN = 10;
const PLACES_SHOWN = 3;

const mb = (bytes: number): string => `${(bytes / (1024 * 1024)).toFixed(1)} MB`;

/** The attachment warnings of `dp check` (Wave 16a), and the info when no role can attach. Read only: nothing is written. */
function attachmentChecks(main: Project, drafts: Drafts, comments: CommentStore | null): { warnings: string[]; infos: string[] } {
  const warnings: string[] = [];
  const infos: string[] = [];
  const store = new AttachmentStore(attachmentsPath(main.root), { readOnly: true });
  const files = store.list();
  let src: RefSources | null = null;
  try {
    if (!comments) throw new Error("comments cannot be read");
    src = {
      project: main,
      drafts,
      comments,
      reference: new ReferenceStore(referencePath(main.root), "project", { readOnly: true }),
      nameOf: targetNamesIn(main.workspace),
    };
  } catch {
    /* comments or reference notes that cannot be read: their own checks report them */
  }
  if (src && files.length) {
    // Unused: nothing refers to it and it is past its grace (a file uploaded in the last day may be waiting for a save).
    const gone = new Set(store.unused(keptHashes(src)));
    const unused = files.filter((f) => gone.has(f.hash));
    if (unused.length) {
      const shown = unused.slice(0, UNUSED_SHOWN).map((f) => `${f.hash} (${f.type}, ${f.size} bytes)`);
      const more = unused.length > UNUSED_SHOWN ? `, and ${unused.length - UNUSED_SHOWN} more` : "";
      const n = unused.length === 1 ? "1 stored attachment is" : `${unused.length} stored attachments are`;
      warnings.push(
        `${n} not used by anything (the main model, a draft, a comment or a reference note): ${shown.join(", ")}${more}. Someone who holds \`edit\` can remove ${unused.length === 1 ? "it" : "them"} (POST /api/attachments/remove-unused removes every file nothing uses), or delete ${unused.length === 1 ? "it" : "them"} from architecture/attachments/.`,
      );
    }
  }
  const total = store.totalBytes();
  if (nearCap(total)) {
    warnings.push(
      `The stored attachments take ${mb(total)}, at or above 80% of the ${mb(MAX_PROJECT_BYTES)} a project may hold. They are kept in the git repository, which makes it heavy to clone and pull: remove files nothing uses, or files no longer needed.`,
    );
  }
  if (src) warnings.push(...missingWarnings(projectRefs(src), new Set(files.map((f) => f.hash))));
  const roles = usedRoles(main.root);
  if (roles.source === "accepted" && !roles.problem && !roles.roles.some((r) => r.permissions.includes("attach"))) {
    infos.push("No role in this project holds `attach`, so nobody can attach files. A person with `people.manage` can add it to a role on the People and permissions page.");
  }
  return { warnings, infos };
}

/** One warning per stored file that is referred to but not stored, naming where it is referred to. */
function missingWarnings(refs: RefUse[], held: ReadonlySet<string>): string[] {
  const byHash = new Map<string, RefUse[]>();
  for (const r of refs) if (!held.has(r.hash)) byHash.set(r.hash, [...(byHash.get(r.hash) ?? []), r]);
  const out: string[] = [];
  for (const [hash, uses] of byHash) {
    if (out.length === MISSING_SHOWN - 1 && byHash.size > MISSING_SHOWN) {
      out.push(`${byHash.size - out.length} more attached files are not in architecture/attachments/ either.`);
      break;
    }
    const places = [...new Set(uses.map((u) => u.where))];
    const name = uses.find((u) => u.name)?.name;
    const more = places.length > PLACES_SHOWN ? ` and ${places.length - PLACES_SHOWN} more` : "";
    out.push(
      `The attached file ${name ? `"${name}" (${hash})` : hash} is not in architecture/attachments/ (not pulled yet, or removed by hand), but ${places.slice(0, PLACES_SHOWN).join("; ")}${more} ${places.length === 1 ? "refers" : "refer"} to it. Attach the file again, or take it off there.`,
    );
  }
  return out;
}

/** Decisions' `code:` links whose file is not in the code folder, and cited assumptions that are not in the checklist. */
function decisionLinkWarnings(main: Project): string[] {
  const out: string[] = [];
  const readable = main.decisions.filter((d) => d.error === undefined);
  const isOwn = ownPathTest(main);
  for (const d of readable) {
    const code = [...new Set(d.links.filter((l) => l.kind === "code").map((l) => l.target))];
    // The same reading as the code paths of elements: through the code folder's source, confined to it.
    const own = code.filter(isOwn);
    for (const o of own) out.push(`Decision ${d.id} links to "${o}", which is in ${OWN_FOLDERS}, so the link opens nothing.`);
    const rest = code.filter((c) => !own.includes(c));
    if (rest.length) for (const m of expandPaths(main.codeRoot, rest)[1]) out.push(`Decision ${d.id} links to "${m}", which does not exist in ${main.codeRoot}.`);
  }
  const cited = readable.filter((d) => d.assumptions.length);
  if (cited.length) {
    let ids: Set<string>;
    try {
      ids = new Set(new ChecklistStore(checklistPath(main.root), { readOnly: true }).list().map((i) => i.id));
    } catch {
      return out; // a checklist that cannot be read is not this check's business
    }
    for (const d of cited) for (const a of d.assumptions) if (!ids.has(a)) out.push(`Decision ${d.id} cites an assumption that is not in the checklist (${a}).`);
  }
  return out;
}

/** Decisions' `local:` links whose file is not on this computer (CLI only: it looks at paths outside the project). */
function localLinkInfos(main: Project): string[] {
  const out: string[] = [];
  for (const d of main.decisions) {
    if (d.error !== undefined) continue;
    for (const t of new Set(d.links.filter((l) => l.kind === "local").map((l) => l.target))) {
      if (!fs.existsSync(expandHome(t))) out.push(`Decision ${d.id} links to ${t}, which is not on this computer.`);
    }
  }
  return out;
}

// ------------------------------------------------------------------ dp diff

const SIGN: Record<string, string> = { added: "Added", changed: "Changed", removed: "Removed" };
const KIND: Record<string, string> = { person: "Person", softwareSystem: "Software system", container: "Container", component: "Component" };

/** Text for one Markdown table cell. */
function cell(v: unknown): string {
  const s = v === null || v === undefined ? "" : typeof v === "string" ? v : JSON.stringify(v);
  return s.replace(/\\/g, "\\\\").replace(/\|/g, "\\|").replace(/\r?\n/g, " ").replace(/</g, "&lt;").slice(0, 300);
}

function fields(c: ObjectChange): string {
  return c.fields.map((f) => f.label).join(", ");
}

/** A field's value for a table cell: attachments by their names. */
function fieldValue(f: FieldChange, v: unknown): unknown {
  if (f.field === "condition") return v ? conditionText(v as Condition) : "none";
  if (f.field === "keyCode") return Array.isArray(v) && v.length ? keyCodeListText(v) : "none";
  if (f.field === "dataAccess") return Array.isArray(v) && v.length ? accessListText(v as DataAccess[]) : "none";
  if (f.field !== "attachments" || !Array.isArray(v)) return v;
  return v.length ? (v as AttachmentRef[]).map((a) => a.name).join(", ") : "none";
}

/** A sticky note's changed fields; "Stuck to" with its before and after (a note freed from a deleted box: "Stuck to: Payments → the diagram"). */
function fieldText(c: ObjectChange): string {
  return c.fields.map((f) => (f.field === "on" ? `${f.label}: ${String(f.before)} → ${String(f.after)}` : f.label)).join(", ");
}

/** An acknowledgement's reason for a table cell: before and after when it changed; the other fields that changed when it did not. */
function ackReason(c: ObjectChange): string {
  const f = c.fields.find((x) => x.field === "reason");
  if (!f) return `(the same reason; changed: ${fields(c)})`;
  return c.change === "changed" ? `${String(f.before)} → ${String(f.after)}` : String(f.after ?? f.before);
}

/**
 * The change set as Markdown, for a pull request comment. `comments`: what `dp diff` counted of the comment threads (a line
 * after the summary when something is new), null when git could not read them (a line that says so); left out: no line.
 */
export function diffMarkdown(cs: ChangeSet, before: Snapshot, after: Snapshot, baseLabel: string, headLabel: string, comments?: CommentDiffCounts | null): string {
  const ia = buildIndex(before.workspace);
  const ib = buildIndex(after.workspace);
  const s = cs.summary;
  const out: string[] = ["## Architecture changes", "", `Compared ${baseLabel} with ${headLabel}.`, ""];
  const commentLine = comments === undefined ? null : commentDiffLine(comments, baseLabel);
  if (s.added + s.changed + s.removed === 0 && !cs.code.length) {
    out.push(s.layout ? `No model changes (${s.layout} layout change${s.layout === 1 ? "" : "s"} only).` : "No architecture changes.");
    if (commentLine) out.push("", commentLine);
    return out.join("\n") + "\n";
  }
  out.push(
    `**${s.added} added · ${s.changed} changed · ${s.removed} removed**${s.code ? ` · ${s.code} code file${s.code === 1 ? "" : "s"}` : ""}${s.layout ? ` (and ${s.layout} layout changes)` : ""}`,
    "",
  );
  if (commentLine) out.push(commentLine, "");

  const where = (id: string, removed: boolean) => {
    const idx = removed ? ia : ib;
    const p = idx.parentOf(id);
    return p ? (idx.elements.get(p)?.name ?? p) : "";
  };
  if (cs.elements.length) {
    out.push("### Elements", "", "| Change | Type | Name | In | What changed |", "|---|---|---|---|---|");
    for (const c of cs.elements) {
      out.push(`| ${SIGN[c.change]} | ${cell(KIND[c.kind] ?? c.kind)} | ${cell(c.name)} | ${cell(where(c.id, c.change === "removed"))} | ${cell(fields(c))} |`);
    }
    out.push("");
  }
  if (cs.relationships.length) {
    out.push("### Relationships", "", "| Change | Relationship | What changed |", "|---|---|---|");
    for (const c of cs.relationships) out.push(`| ${SIGN[c.change]} | ${cell(c.name)} | ${cell(fields(c))} |`);
    out.push("");
  }
  if (cs.flows.length) {
    out.push("### Flows", "", "| Change | Flow | What changed |", "|---|---|---|");
    for (const c of cs.flows) out.push(`| ${SIGN[c.change]} | ${cell(c.name)} | ${cell(fields(c))} |`);
    out.push("");
  }
  if (cs.decisions.length) {
    out.push("### Decisions", "", "| Change | Decision | What changed |", "|---|---|---|");
    for (const c of cs.decisions) out.push(`| ${SIGN[c.change]} | ${cell(c.name)} | ${cell(fields(c))} |`);
    out.push("");
  }
  const roles = cs.settings.filter((c) => c.kind === "role");
  const diagrams = cs.settings.filter((c) => c.kind === "diagram");
  const settings = cs.settings.filter((c) => c.kind !== "role" && c.kind !== "diagram");
  if (roles.length) {
    out.push("### Roles", "", "Role definitions (`architecture/roles.json`): a changed file takes effect only once it is accepted.", "", "| Change | Role |", "|---|---|");
    for (const c of roles) out.push(`| ${SIGN[c.change]} | ${cell(c.name)} |`);
    out.push("");
  }
  if (diagrams.length) {
    out.push("### Diagrams", "", "| Change | Diagram | What changed |", "|---|---|---|");
    for (const c of diagrams) out.push(`| ${SIGN[c.change]} | ${cell(c.name)} | ${cell(fields(c))} |`);
    out.push("");
  }
  if (cs.stickies.length) {
    out.push("### Sticky notes", "", "| Change | Sticky note | What changed |", "|---|---|---|");
    for (const c of cs.stickies) out.push(`| ${SIGN[c.change]} | ${cell(c.name)} | ${cell(fieldText(c))} |`);
    out.push("");
  }
  if (cs.acks.length) {
    // Who acknowledged is not in the text: it also goes to BMO (the task that sums up a draft).
    out.push("### Acknowledgements", "", "| Change | Finding and object | Reason |", "|---|---|---|");
    for (const c of cs.acks) out.push(`| ${SIGN[c.change]} | ${cell(c.name.replace(/^Acknowledgement of /, ""))} | ${cell(ackReason(c))} |`);
    out.push("");
  }
  if (settings.length) {
    out.push("### Settings", "", "| Change | Setting | What changed |", "|---|---|---|");
    for (const c of settings) out.push(`| ${SIGN[c.change]} | ${cell(c.name)} | ${cell(fields(c))} |`);
    out.push("");
  }
  if (cs.code.length) {
    out.push("### Code", "", "Files behind objects mapped to code (`dp.code.paths`).", "", "| Object | File | Change |", "|---|---|---|");
    for (const c of cs.code) for (const f of c.files) out.push(`| ${cell(c.ownerName)} | \`${cell(f.path)}\` | ${SIGN[f.change]} |`);
    const imports = cs.code.flatMap((c) => c.imports.map((i) => ({ ...i, owner: c.ownerName })));
    if (imports.length) {
      out.push("", "| Object | Import | Change |", "|---|---|---|");
      for (const i of imports) out.push(`| ${cell(i.owner)} | \`${cell(i.from)}\` → \`${cell(i.to)}\` | ${SIGN[i.change]} |`);
    }
    out.push("");
  }
  // Field details for changed elements and relationships, collapsed.
  const detailed = [...cs.elements, ...cs.relationships].filter((c) => c.change === "changed" && c.fields.some((f) => f.field !== "other"));
  if (detailed.length) {
    out.push("<details><summary>Before and after</summary>", "", "| Object | Field | Before | After |", "|---|---|---|---|");
    for (const c of detailed) {
      for (const f of c.fields) if (f.field !== "other") out.push(`| ${cell(c.name)} | ${cell(f.label)} | ${cell(fieldValue(f, f.before))} | ${cell(fieldValue(f, f.after))} |`);
    }
    out.push("", "</details>", "");
  }
  return out.join("\n");
}

/**
 * Where the project's stored attachments are referred to (Wave 16a), and changing the files attached to an object.
 *
 * A stored file (attachments.ts) is referred to by its hash from:
 * - `dp.attachments` on an element, a relationship or a view (a diagram or a flow; modelEdits.ts `setAttachments`);
 * - a decision's `## Attachments` section (decisions.ts);
 * - Markdown text, `![alt](attachment:<hash>)` or `[text](attachment:<hash>)` (shared/markdown.ts `attachmentRefsIn`): object
 *   notes (`dp.notes`), sticky notes, a decision's prose, comment and reply texts, and reference notes;
 * - the attachments of a comment thread or a reply (comments.ts).
 *
 * `keptHashes` is the set no removal may touch: every reference in the main model, in each open draft and in its base copy,
 * in the comments and in the project's reference notes, and, on a running server, in the undo and redo steps of the main
 * model and of each draft, with what such a step holds beside the model: the old copy of main of an updated draft, and of an
 * applied one the draft and the comment threads that the apply deleted (so an undo never brings back a reference to a file
 * removed meanwhile); and in the copies of a draft from before an agent changed it (draftCopies.ts), which a person can put back. Something
 * dp cannot read keeps every hash it holds: an unreadable `dp.attachments` or `dp.stickies` value,
 * a draft's workspace file or a decision, comment or reference file that does not parse, a decision's Attachments section and a
 * comment's or reply's attachments that are kept as written are searched for any 64 hex digits.
 *
 * `versionRefs` lists the references of one version with the comments and reference notes, each with where it is, in words
 * (GET /api/attachments `missing`, `dp check`).
 *
 * Files on the reader's own computer (Wave 16b) are referred to by their path, as stored: a `{local}` attachment of an
 * element, a relationship, a view, a decision, a comment thread or a reply, and a decision's `local:` link.
 * `localPathsInVersion` and `localPathsInThreads` list them: POST /api/open-local opens only a path one of them holds.
 */

import fs from "node:fs";
import path from "node:path";
import { attachmentRefsIn } from "../shared/markdown.js";
import { ATTACHMENTS_KEY, attachmentProblems, buildIndex, cleanAttachmentRefs, NOTES_KEY, setAttachments, type AttachOptions, type Index } from "./modelEdits.js";
import { elementsOfTarget, holderOf, type Holder } from "./targets.js";
import { parseKey, titleOf, validRef } from "./diagrams.js";
import { readStickies, STICKIES_KEY, stickyProblems } from "./stickyData.js";
import { allViews, type View, type Workspace } from "./workspace.js";
import type { CommentStore } from "./comments.js";
import type { Drafts } from "./drafts.js";
import { WORKSPACE_FILE, type ModelSource, type Project } from "./project.js";
import type { ReferenceStore } from "./reference.js";
import type { AttachmentChange, AttachmentRef, AttachmentType, CommentTarget, CommentThread, Decision, ReferenceEntry, UnreadableFile } from "../shared/types.js";

/** What files can be attached to through the attach routes: an element, a relationship, or a diagram or flow (its view). */
export type AttachTarget = { type: "element" | "relationship" | "diagram"; id: string };

/**
 * Change the files attached to `target` in `ws` as one edit (modelEdits.ts `setAttachments`), and return its list after
 * the change. A diagram that has no view yet gets one only when something is attached; connector and code diagrams are
 * refused (they have no view to hold them).
 */
export function attachTo(ws: Workspace, target: AttachTarget, change: AttachmentChange, opts: AttachOptions): AttachmentRef[] {
  const holder = holderOf(ws, buildIndex(ws), target, !!change.add?.length);
  if (!holder) return []; // a diagram never laid out, and nothing to attach: it holds none
  return setAttachments(holder, change, opts);
}

/** Said where a reference file or a comment that cannot be read leaves that open. */
export const REFS_UNREADABLE = "The comments or the reference notes cannot be read, so dP does not know which stored files they use.";

/** One reference to a stored file: its hash, where it is (in words), and what it is attached under (none for Markdown). */
export interface RefUse {
  hash: string;
  where: string;
  /** The IDs of the elements `where` names: the element, the ends of a relationship, what a diagram or a comment is about. */
  elements: string[];
  /** What else `where` tells of: the file of the decision, the key of the diagram or flow, the ID of the relationship or of the sticky note. */
  decision?: string;
  view?: string;
  line?: string;
  note?: string;
  name?: string;
  type?: AttachmentType;
  /** Bytes. */
  size?: number;
}

/** Any 64 hex digits: what something dp cannot read may hold as a hash. */
const ANY_HASH = /(?<![0-9a-f])[0-9a-f]{64}(?![0-9a-f])/g;
/** Every hash that a text may hold. */
export function* hashesIn(text: string): Iterable<string> {
  for (const m of text.matchAll(ANY_HASH)) yield m[0];
}
/** Largest file searched when dp cannot read it (larger: no store caps let dp write one, so it is not dp's). */
const LOOSE_MAX_BYTES = 20 * 1024 * 1024;

/** What `where` names (`RefUse`). */
type About = Pick<RefUse, "elements" | "decision" | "view" | "line" | "note">;
const NOBODY: About = { elements: [] };

/** Collects references; `loose` adds every hash that a text dp cannot read may hold. */
class Refs {
  readonly out: RefUse[] = [];
  constructor(private readonly prefix = "") {}

  file(a: AttachmentRef, where: string, about: About = NOBODY): void {
    if ("hash" in a) this.out.push({ hash: a.hash, where: this.prefix + where, ...about, name: a.name, type: a.type, size: a.size });
  }

  text(text: string | null | undefined, where: string, about: About = NOBODY): void {
    if (text) for (const hash of attachmentRefsIn(text)) this.out.push({ hash, where: this.prefix + where, ...about });
  }

  loose(text: string | null | undefined, where: string, about: About = NOBODY): void {
    if (text) for (const hash of hashesIn(text)) this.out.push({ hash, where: this.prefix + where, ...about });
  }
}

/** How a view is named in a reference: "The diagram "…"" or "The flow "…"". */
function viewName(idx: Index, v: View, flow: boolean): string {
  if (flow) return `The flow "${v.title || v.key}"`;
  const r = parseKey(v.key);
  return `The diagram "${r && validRef(idx, r) ? titleOf(idx, r) : v.title || v.key}"`;
}

/** The references of one model version: its objects, views and decisions. `unreadable`: also search what dp cannot read. */
export function refsInVersion(ws: Workspace, decisions: readonly Decision[], opts: { unreadable?: boolean; prefix?: string } = {}): RefUse[] {
  const refs = new Refs(opts.prefix);
  let idx: Index;
  try {
    idx = buildIndex(ws);
  } catch {
    return refsInRaw(ws, decisions, opts); // duplicate IDs: an error of its own; search the whole workspace instead
  }
  const fromHolder = (h: Holder, where: string, notesWhere: string | null, about: About) => {
    const raw = h.properties?.[ATTACHMENTS_KEY];
    if (raw !== undefined) {
      for (const a of cleanAttachmentRefs(raw)) refs.file(a, where, about);
      if (opts.unreadable && attachmentProblems(raw).length) refs.loose(raw, where, about);
    }
    if (notesWhere) refs.text(h.properties?.[NOTES_KEY], notesWhere, about);
  };
  for (const el of idx.elements.values()) fromHolder(el, `"${el.name}"`, `The notes of "${el.name}"`, { elements: [el.id] });
  for (const r of idx.relationships.values()) {
    const name = `${idx.elements.get(r.sourceId)?.name ?? r.sourceId} → ${idx.elements.get(r.destinationId)?.name ?? r.destinationId}`;
    fromHolder(r, `Relationship "${name}"`, `The notes of relationship "${name}"`, { elements: [r.sourceId, r.destinationId], line: r.id });
  }
  const flows = new Set(ws.views.dynamicViews);
  for (const v of allViews(ws)) {
    const name = viewName(idx, v, flows.has(v));
    const about = { elements: elementsOfTarget(ws, idx, { type: "diagram", id: v.key }), view: v.key };
    fromHolder(v, name, null, about);
    const raw = v.properties?.[STICKIES_KEY];
    if (raw === undefined) continue;
    for (const st of readStickies(v)) refs.text(st.text, `A sticky note on ${name.charAt(0).toLowerCase()}${name.slice(1)}`, { ...about, note: st.id });
    if (opts.unreadable && stickyProblems(raw).length) refs.loose(raw, `The sticky notes of ${name.charAt(0).toLowerCase()}${name.slice(1)}`, about);
  }
  refsInDecisions(refs, decisions, !!opts.unreadable);
  return refs.out;
}

/** A workspace whose IDs cannot be indexed: every property value of every object, searched as text dp cannot read. */
function refsInRaw(ws: Workspace, decisions: readonly Decision[], opts: { unreadable?: boolean; prefix?: string }): RefUse[] {
  const refs = new Refs(opts.prefix);
  if (opts.unreadable) refs.loose(JSON.stringify(ws), "The workspace (it has duplicate IDs)");
  refsInDecisions(refs, decisions, !!opts.unreadable);
  return refs.out;
}

function refsInDecisions(refs: Refs, decisions: readonly Decision[], unreadable: boolean): void {
  for (const d of decisions) {
    const about = { elements: [], decision: d.file };
    if (d.error !== undefined) {
      if (unreadable) refs.loose(d.raw, `The decision file "${d.file}" (it cannot be read)`, about);
      continue;
    }
    for (const a of d.attachments ?? []) refs.file(a, `Decision ${d.id}`, about);
    const where = `The text of decision ${d.id}`;
    const texts = [d.context, d.decision, d.consequences, d.compliance, ...d.alternatives.flatMap((a) => [a.notes, a.whyNot, ...a.wouldChooseIf]), ...d.triggers.map((t) => t.text)];
    for (const t of texts) refs.text(t, where, about);
    for (const s of d.extra) {
      refs.text(s.body, where, about);
      // An Attachments section dp did not read (a line it does not know): it keeps what it may refer to.
      if (unreadable && s.heading.trim().toLowerCase() === "attachments") refs.loose(s.body, `Decision ${d.id}`, about);
    }
  }
}

/** The references in comment threads and their replies. `nameOf`: what a thread is about, in words; `elementsOf`: the elements that names. */
export function refsInThreads(threads: readonly CommentThread[], nameOf: (t: CommentTarget) => string, elementsOf: (t: CommentTarget) => string[]): RefUse[] {
  const refs = new Refs();
  for (const t of threads) {
    const name = nameOf(t.target);
    const about: About = { elements: elementsOf(t.target), ...(t.target.type === "diagram" && { view: t.target.id }), ...(t.target.type === "relationship" && { line: t.target.id }) };
    const where = `A comment about "${name}"`;
    for (const a of t.attachments ?? []) refs.file(a, where, about);
    refs.text(t.text, where, about);
    for (const r of t.replies) {
      const rw = `A reply in a comment about "${name}"`;
      for (const a of r.attachments ?? []) refs.file(a, rw, about);
      refs.text(r.text, rw, about);
    }
  }
  return refs.out;
}

/** The references in reference notes (their Markdown text). */
export function refsInReference(entries: readonly ReferenceEntry[]): RefUse[] {
  const refs = new Refs();
  for (const e of entries) {
    const where = `The reference note "${e.slug}"`;
    for (const t of [e.intro, e.summary, e.signs, e.why, e.instead, e.example, e.notes, ...e.extra.map((s) => s.body)]) refs.text(t, where);
  }
  return refs.out;
}

/** Every hash the files dp could not read (comment threads, reference notes) may hold. A path outside `root`, a link, a
 *  folder or a very large file is not read. */
export function refsInUnreadable(root: string, files: readonly UnreadableFile[]): RefUse[] {
  const refs = new Refs();
  const base = path.resolve(root);
  for (const f of files) {
    const abs = path.resolve(base, f.file);
    if (!abs.startsWith(base + path.sep)) continue;
    let text: string;
    try {
      const st = fs.lstatSync(abs);
      if (!st.isFile() || st.size > LOOSE_MAX_BYTES) continue;
      text = fs.readFileSync(abs, "utf-8");
    } catch {
      continue;
    }
    refs.loose(text, `The file ${f.file} (it cannot be read)`);
  }
  return refs.out;
}

/**
 * The paths of the files on the reader's computer that one version refers to, exactly as stored (Wave 16b): the `{local}`
 * attachments of its elements, relationships and views (diagrams and flows) and of its decisions, and its decisions'
 * `local:` links. A model whose IDs cannot be indexed (duplicate IDs) gives its views' and decisions' paths only.
 */
export function localPathsInVersion(ws: Workspace, decisions: readonly Decision[]): Set<string> {
  const out = new Set<string>();
  const add = (refs: readonly AttachmentRef[]) => {
    for (const a of refs) if ("local" in a) out.add(a.local);
  };
  try {
    const idx = buildIndex(ws);
    for (const el of idx.elements.values()) add(cleanAttachmentRefs(el.properties?.[ATTACHMENTS_KEY]));
    for (const r of idx.relationships.values()) add(cleanAttachmentRefs(r.properties?.[ATTACHMENTS_KEY]));
  } catch {
    /* duplicate IDs: an error of its own (dp check); the objects' paths are not offered */
  }
  for (const v of allViews(ws)) add(cleanAttachmentRefs(v.properties?.[ATTACHMENTS_KEY]));
  for (const d of decisions) {
    if (d.error !== undefined) continue;
    add(d.attachments ?? []);
    for (const l of d.links) if (l.kind === "local") out.add(l.target);
  }
  return out;
}

/** The paths of the files on the reader's computer that comment threads and their replies refer to, as stored (Wave 16b). */
export function localPathsInThreads(threads: readonly CommentThread[]): Set<string> {
  const out = new Set<string>();
  for (const t of threads) {
    for (const a of t.attachments ?? []) if ("local" in a) out.add(a.local);
    for (const r of t.replies) for (const a of r.attachments ?? []) if ("local" in a) out.add(a.local);
  }
  return out;
}

/** What the references of a project are read from. */
export interface RefSources {
  project: Project;
  drafts: Drafts;
  comments: CommentStore;
  reference: ReferenceStore;
  /** What a comment is about, in words (comments.ts `targetNamesIn` on the main model). */
  nameOf: (t: CommentTarget) => string;
}

/** Every hash the attachments of comments and replies that dp cannot read may hold (comments.ts keeps them as written). */
function refsInKeptComments(kept: readonly { id: string; text: string }[]): RefUse[] {
  const refs = new Refs();
  for (const k of kept) refs.loose(k.text, `The attachments of comment ${k.id} (they cannot be read)`);
  return refs.out;
}

/** The comments' and reference notes' references, with what dp could not read in them. */
function recordRefs(src: RefSources, unreadable: boolean): RefUse[] {
  const ws = src.project.workspace;
  let idx: Index | undefined; // made only for a thread about more than an element
  const elementsOf = (t: CommentTarget): string[] => {
    if (t.type === "element") return [t.id];
    try {
      return elementsOfTarget(ws, (idx ??= buildIndex(ws)), t);
    } catch {
      return []; // duplicate IDs: an error of its own
    }
  };
  const out = [...refsInThreads(src.comments.list(), src.nameOf, elementsOf), ...refsInReference(src.reference.list())];
  if (unreadable) {
    out.push(...refsInUnreadable(src.project.root, [...src.comments.problems(), ...src.reference.problems()]));
    out.push(...refsInKeptComments(src.comments.keptAttachments()));
  }
  return out;
}

/** The title of a draft as a reference names it. */
function draftTitle(drafts: Drafts, id: string): string {
  try {
    return drafts.info(id).title;
  } catch {
    return id;
  }
}

/**
 * The references of the main model and of each open draft (named "Draft "…": "), with the comments and the reference
 * notes: what `dp check` looks for missing files in. A draft that cannot be read is left out (dp check reports it).
 * For a person who sees a part of the project the drafts are left out (`versionRefs` of main): what main hides says nothing of a draft.
 */
export function projectRefs(src: RefSources): RefUse[] {
  const out = refsInVersion(src.project.workspace, src.project.decisions);
  for (const id of src.drafts.ids()) {
    try {
      const d = src.drafts.get(id);
      d.reloadIfChanged();
      out.push(...refsInVersion(d.workspace, d.decisions, { prefix: `Draft "${draftTitle(src.drafts, id)}": ` }));
    } catch {
      /* a draft that cannot be read */
    }
  }
  out.push(...recordRefs(src, false));
  return out;
}

/** The hashes that a version refers to as a person with a rule sees it, by its workspace: a view makes a new one when anything of it changes. */
const seenIn = new WeakMap<Workspace, ReadonlySet<string>>();

/**
 * Whether something a person with a rule sees refers to a stored file (Wave 19): one of the `versions` as they see them, a comment or a
 * reply (none is hidden), a reference note, or one of `texts` (the checklist items they see). To them any other file is not there.
 */
export function filesSeen(versions: Iterable<ModelSource>, { comments, reference }: Pick<RefSources, "comments" | "reference">, texts: () => Iterable<string>): (hash: string) => boolean {
  const hashes = (refs: readonly RefUse[]): ReadonlySet<string> => new Set(refs.map((r) => r.hash));
  /** Each place, read only when the ones before do not have the file. */
  const places = (function* (): Generator<ReadonlySet<string>> {
    for (const { workspace, decisions } of versions) {
      const known = seenIn.get(workspace) ?? hashes(refsInVersion(workspace, decisions));
      seenIn.set(workspace, known);
      yield known;
    }
    yield hashes(
      refsInThreads(
        comments.list(),
        () => "",
        () => [],
      ),
    );
    yield hashes(refsInReference(reference.list()));
    yield new Set([...texts()].flatMap(attachmentRefsIn));
  })();
  const read: ReadonlySet<string>[] = [];
  return (hash) => {
    if (read.some((s) => s.has(hash))) return true;
    for (let next = places.next(); !next.done; next = places.next()) {
      read.push(next.value);
      if (next.value.has(hash)) return true;
    }
    return false;
  };
}

/** The references of one version (the one a request shows) with the comments and the reference notes. */
export function versionRefs(version: ModelSource, src: RefSources): RefUse[] {
  return [...refsInVersion(version.workspace, version.decisions), ...recordRefs(src, false)];
}

/**
 * The hashes that no removal may touch (see the header): main, each open draft and its base copy, the comments and the
 * reference notes, with what dp cannot read in any of them; `history` (a running server): also the undo and redo steps
 * of main and of the drafts open in this process.
 */
export function keptHashes(src: RefSources, opts: { history?: boolean } = {}): Set<string> {
  const keep = new Set<string>();
  const add = (refs: RefUse[]) => {
    for (const r of refs) keep.add(r.hash);
  };
  const version = (m: { workspace: Workspace; decisions: Decision[] }) => add(refsInVersion(m.workspace, m.decisions, { unreadable: true }));
  const steps = (p: Project) => {
    if (!opts.history) return;
    for (const [ws, , decs, effect] of [...p.undoStack, ...p.redoStack]) {
      add(refsInVersion(ws, decs, { unreadable: true }));
      for (const hash of effect?.hashes?.() ?? []) keep.add(hash);
    }
  };
  src.project.reloadIfChanged();
  version(src.project);
  steps(src.project);
  for (const id of src.drafts.ids()) {
    try {
      const d = src.drafts.get(id);
      d.reloadIfChanged();
      version(d);
      steps(d);
    } catch {
      // A draft whose model cannot be read keeps every hash its workspace file holds.
      add(refsInUnreadable(src.project.root, [{ file: path.relative(src.project.root, path.join(src.drafts.dir, id, WORKSPACE_FILE)), reason: "" }]));
    }
    try {
      version(src.drafts.base(id));
    } catch {
      /* no readable base copy (an older or hand-made draft) */
    }
  }
  for (const text of src.drafts.copies.texts()) for (const hash of hashesIn(text)) keep.add(hash);
  add(recordRefs(src, true));
  return keep;
}

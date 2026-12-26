/**
 * Comments, ideas and questions on the model (`architecture/comments/<threadId>.json`, REC-01).
 *
 * A thread is anchored to an element, a relationship or a diagram by ID and holds replies. Each thread is its
 * own file beside the model (recordFiles.ts), so two people who add threads on different branches do not
 * conflict in git. The files are separate from the model: a comment is a conversation about the model, not part
 * of it, so it has no undo step of its own (only the threads that the apply of a draft deleted come back when that
 * apply is undone), is not diffed or merged with drafts, and anyone allowed to comment can write to it. Each file
 * is plain JSON with a stable layout, so it reads well in `git diff`; threads are listed in the order they were
 * started (by time, then ID: a new ID sorts after one made at the same moment).
 *
 * A thread file dp cannot read is listed by `problems()` and never written over. The single `comments.json` of
 * an earlier dp is read as it is until the first change, which splits it into thread files (recordFiles.ts).
 *
 * A thread about a diagram may also carry `position: {x, y}`: where its note sits on that diagram. These are
 * canvas units (the flow coordinates the UI draws in, the same as `x`/`y` of a box on screen), not Structurizr
 * units (which are twice as large). A position is a place to show the note, nothing more: moving it is not an
 * edit of the comment, so it keeps its author and time, and anyone who may comment may move a note. A placed
 * note may also carry `anchor: {id, dx, dy}` (REC-02): the box or line it follows and its offset from it, in the
 * same canvas units. `position` stays the last point the note was placed or moved to, the place to show it when
 * that object is not on the diagram shown; an anchor without a position is never kept.
 *
 * A thread and each reply may carry `attachments` (Wave 16a): at most ATTACHMENTS_PER_COMMENT files each, stored files of
 * the project's store (by hash) or files on the reader's computer (by path), as in `dp.attachments` (modelEdits.ts). They
 * are written only when there are some, so a file without attachments reads and writes as before. A reply's attachments are
 * set when it is written; a thread's can be changed later (`update`). An `attachments` value dp cannot read (an entry it
 * cannot use, a file twice, not a list) is kept as written, as `dp.attachments` is in the model: the entries it can read
 * are shown, the value is written back unchanged whenever the thread is saved for another change, a change of that
 * comment's files is refused, and every hash it may hold is kept from removal (attachmentRefs.ts `keptHashes`).
 *
 * Files changed on disk (by `git checkout`, a merge, another process) are picked up on the next read.
 */

import crypto from "node:crypto";
import path from "node:path";
import {
  ATTACHMENTS_PER_COMMENT,
  AUTHOR_MAX,
  COMMENT_KINDS,
  COMMENT_MAX,
  type AttachmentChange,
  type AttachmentRef,
  type CommentAnchor,
  type CommentKind,
  type CommentReply,
  type CommentTarget,
  type CommentThread,
  type Pt,
  type ShownThread,
  type UnreadableFile,
} from "../shared/types.js";
import { isObj, type Obj } from "./util.js";
import { applyAttachmentChange, attachmentEntry, buildIndex, cleanAttachmentRefs, idStillValid, ModelError, publicRef, refKey, type AttachOptions } from "./modelEdits.js";
import { keyIsValid, parseKey, relLabel, titleOf, validRef } from "./diagrams.js";
import { hidesObject, type HiddenSet } from "./visibility.js";
import type { Workspace } from "./workspace.js";
import { NotFound } from "./project.js";
import { readRecordData, RecordFiles, type RecordCopy, type RecordFilesOptions } from "./recordFiles.js";

/** The folder of thread files in `architecture/`; an earlier dp kept one `comments.json` instead. */
export const COMMENTS_DIR = "comments";
/** The caps that keep the files small. */
export const MAX_THREADS = 5000;
export const MAX_REPLIES = 200;
/** Furthest a note may sit from the origin of a diagram, in canvas units (either direction). */
export const POSITION_MAX = 1e6;
/** Largest size of all thread files together that a change may leave (10 MB): the per-item caps alone would
 *  allow gigabytes. Threads already larger (written by hand) can still shrink: deleting a thread or a reply is
 *  always allowed, and other changes are refused only when they make the threads larger than they were. */
export const MAX_FILE_BYTES = 10 * 1024 * 1024;

const GONE = "That comment no longer exists. It may have been deleted by someone else.";
const newId = (prefix: string) => `${prefix}-${crypto.randomBytes(5).toString("hex")}`;
const isTime = (v: unknown): v is string => typeof v === "string" && !Number.isNaN(Date.parse(v));
const isTargetType = (v: unknown): v is CommentTarget["type"] => v === "element" || v === "relationship" || v === "diagram";

/** The comment text, trimmed; refused when empty or too long. */
export function cleanText(v: unknown): string {
  const text = typeof v === "string" ? v.replace(/\r\n?/g, "\n").trim() : "";
  if (!text) throw new ModelError("Write something first: the comment is empty.");
  if (text.length > COMMENT_MAX) throw new ModelError(`A comment can be at most ${COMMENT_MAX} characters (this one has ${text.length}).`);
  return text;
}

export function cleanKind(v: unknown): CommentKind {
  if (!COMMENT_KINDS.includes(v as CommentKind)) throw new ModelError(`The kind must be one of: ${COMMENT_KINDS.join(", ")}.`);
  return v as CommentKind;
}

export function cleanTarget(v: unknown): CommentTarget {
  if (!isObj(v) || !isTargetType(v.type) || typeof v.id !== "string" || !v.id.trim() || v.id.length > 300) {
    throw new ModelError('A comment needs a target: {"type": "element" | "relationship" | "diagram", "id": ...}.');
  }
  return { type: v.type, id: v.id };
}

/** A note position from a request: `{x, y}` of finite numbers within ±POSITION_MAX (rounded to 0.01), or null for "no position". */
export function cleanPosition(v: unknown): Pt | null {
  if (v === null) return null;
  if (!isObj(v) || typeof v.x !== "number" || typeof v.y !== "number" || !Number.isFinite(v.x) || !Number.isFinite(v.y) || Math.abs(v.x) > POSITION_MAX || Math.abs(v.y) > POSITION_MAX) {
    throw new ModelError(`A position needs numbers x and y, each within ±${POSITION_MAX}.`);
  }
  return { x: Math.round(v.x * 100) / 100 + 0, y: Math.round(v.y * 100) / 100 + 0 };
}

/** The same, read from a file: a bad one is dropped instead of refused. */
function parsePosition(v: unknown): Pt | null {
  try {
    return cleanPosition(v);
  } catch {
    return null;
  }
}

/** A note's anchor from a request: `{id, dx, dy}`, the ID of a box or line (any text up to 300 characters) and an
 *  offset of finite numbers within ±POSITION_MAX (rounded to 0.01), or null for "not anchored". */
export function cleanAnchor(v: unknown): CommentAnchor | null {
  if (v === null) return null;
  if (!isObj(v) || typeof v.id !== "string" || !v.id.trim() || v.id.length > 300) throw new ModelError('An anchor needs the ID of a box or line: {"id": ..., "dx": ..., "dy": ...}.');
  const { dx, dy } = v;
  if (typeof dx !== "number" || typeof dy !== "number" || !Number.isFinite(dx) || !Number.isFinite(dy) || Math.abs(dx) > POSITION_MAX || Math.abs(dy) > POSITION_MAX) {
    throw new ModelError(`An anchor needs numbers dx and dy, each within ±${POSITION_MAX}.`);
  }
  return { id: v.id, dx: Math.round(dx * 100) / 100 + 0, dy: Math.round(dy * 100) / 100 + 0 };
}

/** The same, read from a file: a bad one is dropped instead of refused. */
function parseAnchor(v: unknown): CommentAnchor | null {
  try {
    return v === undefined ? null : cleanAnchor(v);
  } catch {
    return null;
  }
}

const UNPLACED_ANCHOR = "Only a note placed on its diagram can be anchored to a box: place it first.";

export function cleanAuthor(v: unknown): string {
  const a = typeof v === "string" ? v.replace(/\s+/g, " ").trim() : "";
  if (a.length > AUTHOR_MAX) throw new ModelError(`The author name can be at most ${AUTHOR_MAX} characters.`);
  return a || "Anonymous";
}

/** A comment's or reply's attachments from a file: the usable entries, known fields only (a bad one is not shown). */
const parseAttachments = (v: unknown): AttachmentRef[] => cleanAttachmentRefs(v).map(publicRef);

/** True when a stored `attachments` value is one dp writes as it reads it: absent, or a list of usable entries with no
 *  file twice. Any other value is kept as written (`kept`). */
function readableAttachments(v: unknown): boolean {
  if (v === undefined) return true;
  if (!Array.isArray(v)) return false;
  const seen = new Set<string>();
  for (const x of v) {
    const e = attachmentEntry(x);
    if (!e || seen.has(refKey(e))) return false;
    seen.add(refKey(e));
  }
  return true;
}

/** A reply as the store keeps it: `kept` is its `attachments` value as written when dp cannot read it (see the header).
 *  It is written back as it is and never sent by the API. */
type StoredReply = CommentReply & { kept?: unknown };
/** A thread as the store keeps it, with `kept` as for a reply; `shown` makes the copy the API sends. */
export type StoredThread = Omit<CommentThread, "replies"> & { replies: StoredReply[]; kept?: unknown };

/** A copy of a stored thread without what the API never sends (each `kept` value); the other keys keep their order. */
function shown(t: StoredThread): CommentThread {
  const c = structuredClone(t);
  delete c.kept;
  for (const r of c.replies) delete r.kept;
  return c;
}

/** The `attachments` of a thread or reply as written: the value kept as dp found it, else the entries (none: left out). */
const attachmentsData = (x: { attachments?: AttachmentRef[]; kept?: unknown }): Obj =>
  x.kept !== undefined ? { attachments: x.kept } : x.attachments?.length ? { attachments: x.attachments.map(publicRef) } : {};

/** `files` after `change`, within a comment's cap; `what` names the holder in a refusal ("A comment", "A reply"). */
function attach(files: readonly AttachmentRef[], change: AttachmentChange, opts: AttachOptions | undefined, what: string): AttachmentRef[] {
  if (!opts) throw new ModelError("Files are attached to a comment only through its attachments.");
  return applyAttachmentChange(files, change, opts, { max: ATTACHMENTS_PER_COMMENT, what }).map(publicRef);
}

function parseReply(v: unknown): StoredReply | null {
  if (!isObj(v) || typeof v.id !== "string" || typeof v.text !== "string" || !v.text.trim() || !isTime(v.at)) return null;
  const r: StoredReply = { id: v.id, author: typeof v.author === "string" && v.author.trim() ? v.author.slice(0, AUTHOR_MAX) : "Anonymous", at: v.at, text: v.text.slice(0, COMMENT_MAX) };
  const files = parseAttachments(v.attachments);
  if (files.length) r.attachments = files;
  if (!readableAttachments(v.attachments)) r.kept = v.attachments;
  return r;
}

/** One thread from a file; null when it is not a valid thread. Replies that are not valid, and a bad position, are dropped;
 *  an `attachments` value dp cannot read is kept as written (`kept`). */
export function parseThread(v: unknown): StoredThread | null {
  if (!isObj(v) || typeof v.id !== "string" || !v.id || typeof v.text !== "string" || !v.text.trim() || !isTime(v.at)) return null;
  if (!COMMENT_KINDS.includes(v.kind as CommentKind) || !isObj(v.target) || !isTargetType(v.target.type) || typeof v.target.id !== "string") return null;
  const t: StoredThread = {
    id: v.id,
    kind: v.kind as CommentKind,
    target: { type: v.target.type, id: v.target.id },
    diagram: typeof v.diagram === "string" ? v.diagram : null,
    author: typeof v.author === "string" && v.author.trim() ? v.author.slice(0, AUTHOR_MAX) : "Anonymous",
    at: v.at,
    text: v.text.slice(0, COMMENT_MAX),
    status: v.status === "resolved" ? "resolved" : "open",
    replies: (Array.isArray(v.replies) ? v.replies : []).map(parseReply).filter((r): r is StoredReply => r !== null),
  };
  const files = parseAttachments(v.attachments);
  if (files.length) t.attachments = files;
  if (!readableAttachments(v.attachments)) t.kept = v.attachments;
  if (t.target.type === "diagram") {
    const position = parsePosition(v.position);
    if (position) {
      t.position = position;
      const anchor = parseAnchor(v.anchor);
      if (anchor) t.anchor = anchor;
    }
  }
  if (t.status === "resolved") {
    if (typeof v.resolvedBy === "string") t.resolvedBy = v.resolvedBy.slice(0, AUTHOR_MAX);
    if (isTime(v.resolvedAt)) t.resolvedAt = v.resolvedAt;
  }
  return t;
}

/** Keys in a fixed order, optional fields left out when empty; an `attachments` value kept as written goes back as it was. */
function threadData(t: StoredThread): Obj {
  const o: Obj = { id: t.id, kind: t.kind, target: { type: t.target.type, id: t.target.id } };
  if (t.position) o.position = { x: t.position.x, y: t.position.y };
  if (t.position && t.anchor) o.anchor = { id: t.anchor.id, dx: t.anchor.dx, dy: t.anchor.dy };
  if (t.diagram) o.diagram = t.diagram;
  Object.assign(o, { author: t.author, at: t.at, text: t.text }, attachmentsData(t));
  o.status = t.status;
  if (t.status === "resolved") {
    if (t.resolvedBy) o.resolvedBy = t.resolvedBy;
    if (t.resolvedAt) o.resolvedAt = t.resolvedAt;
  }
  if (t.replies.length) o.replies = t.replies.map((r) => ({ id: r.id, author: r.author, at: r.at, text: r.text, ...attachmentsData(r) }));
  return o;
}

/** Threads in the order they were started: by time, then by ID. */
const byStart = (a: StoredThread, b: StoredThread): number => Date.parse(a.at) - Date.parse(b.at) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/** What reads a thread file: the same rules for the folder on disk and for files read at a git commit. */
const THREAD_RULES = {
  prefix: "c",
  legacyKey: "threads",
  noun: "comments",
  unit: "thread",
  parse: parseThread,
  data: threadData,
  idOf: (t: StoredThread) => t.id,
  atOf: (t: StoredThread) => t.at,
} satisfies Omit<RecordFilesOptions<StoredThread>, "dir" | "readOnly">;

/**
 * The threads in thread files held in memory (the files of a git commit, for example) and the files that could not be
 * read, by the rules of the folder on disk. `legacy`: the bytes of an earlier dp's `comments.json`, used only when
 * there are no thread files. Threads are in the order they were started.
 */
export function threadsFromFiles(files: { name: string; data: Buffer }[], legacy: Buffer | null): { threads: CommentThread[]; problems: UnreadableFile[] } {
  const { records, problems } = readRecordData<StoredThread>({ ...THREAD_RULES, dir: path.join("architecture", COMMENTS_DIR) }, files, legacy);
  return { threads: records.sort(byStart).map(shown), problems };
}

export class CommentStore {
  private readonly files: RecordFiles<StoredThread>;
  private readonly now: () => number;

  /** `dir`: the folder of thread files (`commentsPath`). `readOnly`: never write, and read an earlier dp's single file as it is. */
  constructor(
    readonly dir: string,
    opts: { now?: () => number; readOnly?: boolean } = {},
  ) {
    this.now = opts.now ?? Date.now;
    this.files = new RecordFiles<StoredThread>({ ...THREAD_RULES, dir, readOnly: opts.readOnly });
    this.files.load();
  }

  /** Write one thread. A change that would take the threads over MAX_FILE_BYTES (and make them larger than they
   *  were) is refused, and nothing is kept. `deleting`: removing a reply, always allowed. */
  private save(t: StoredThread, deleting = false): void {
    const total = this.files.totalBytes();
    const next = total - this.files.sizeOnDisk(t.id) + this.files.sizeOf(t);
    if (!deleting && next > MAX_FILE_BYTES && next > total) {
      throw new ModelError(`The comments file would grow past ${MAX_FILE_BYTES / (1024 * 1024)} MB. Delete resolved threads first.`);
    }
    this.files.put(t);
  }

  private time(): string {
    return new Date(this.now()).toISOString();
  }

  list(): CommentThread[] {
    this.files.load();
    return this.files.records().sort(byStart).map(shown);
  }

  /** `list()` with when each thread's file last changed (ms, or null), from one look at the folder (the notices, Wave 34). */
  listWithTimes(): { thread: CommentThread; modifiedAt: number | null }[] {
    this.files.load();
    return this.files
      .records()
      .sort(byStart)
      .map((t) => ({ thread: shown(t), modifiedAt: this.files.modifiedAt(t.id) }));
  }

  /** Each `attachments` value of a thread or reply that dp cannot read (kept as written), as JSON text with the ID of its
   *  thread: attachmentRefs.ts `keptHashes` keeps every hash it may hold from removal. */
  keptAttachments(): { id: string; text: string }[] {
    this.files.load();
    const out: { id: string; text: string }[] = [];
    for (const t of this.files.records()) {
      for (const x of [t, ...t.replies]) if (x.kept !== undefined) out.push({ id: t.id, text: JSON.stringify(x.kept) });
    }
    return out;
  }

  /** The thread files that could not be read (shown by the API; dp does not write over them). */
  problems(): UnreadableFile[] {
    this.files.load();
    return this.files.problems();
  }

  get(id: string): CommentThread | undefined {
    this.files.load();
    const t = this.files.find(id);
    return t ? shown(t) : undefined;
  }

  /**
   * A copy of thread `id` to change and `save()`, from one read of the folder. Refused (by the file's name) when
   * the thread may not be written: its file could not be read, or an earlier dp's file blocks every write; else a
   * "not found" error when there is no such thread.
   */
  private need(id: string): StoredThread {
    this.files.load();
    this.files.refuse(id);
    const t = this.files.find(id);
    if (!t) throw new NotFound(GONE);
    return structuredClone(t);
  }

  /** Start a thread. `attachments`: the files to attach (checked by the caller with `attachmentChange`), with `attach`: who
   *  attaches them and when, and the store's files (set by the server). */
  add(
    p: { kind: unknown; target: unknown; diagram?: unknown; position?: unknown; anchor?: unknown; text: unknown; author: string; attachments?: AttachmentChange },
    attachOpts?: AttachOptions,
  ): CommentThread {
    this.files.load();
    this.files.refuse();
    if (this.files.count() >= MAX_THREADS) throw new ModelError(`This project already has ${MAX_THREADS} comment threads. Resolve and delete some first.`);
    const at = this.time();
    const t: StoredThread = {
      id: "",
      kind: cleanKind(p.kind),
      target: cleanTarget(p.target),
      diagram: typeof p.diagram === "string" && p.diagram && p.diagram.length <= 300 ? p.diagram : null,
      author: p.author,
      at,
      text: cleanText(p.text),
      status: "open",
      replies: [],
    };
    const position = p.position === undefined ? null : cleanPosition(p.position);
    if (position) {
      if (t.target.type !== "diagram") throw new ModelError("Only a comment about a diagram can be placed on it.");
      t.position = position;
    }
    const anchor = p.anchor === undefined ? null : cleanAnchor(p.anchor);
    if (anchor) {
      if (!t.position) throw new ModelError(UNPLACED_ANCHOR);
      t.anchor = anchor;
    }
    if (p.attachments) {
      const files = attach([], p.attachments, attachOpts, "A comment");
      if (files.length) t.attachments = files;
    }
    t.id = this.files.freshIds(1, at)[0]!;
    this.save(t);
    return shown(t);
  }

  /** Add a reply; `attachments` and `attachOpts` as in `add`. */
  reply(id: string, p: { text: unknown; author: string; attachments?: AttachmentChange }, attachOpts?: AttachOptions): CommentThread {
    const t = this.need(id);
    if (t.replies.length >= MAX_REPLIES) throw new ModelError(`A thread can have at most ${MAX_REPLIES} replies. Start a new thread instead.`);
    const r: CommentReply = { id: newId("r"), author: p.author, at: this.time(), text: cleanText(p.text) };
    if (p.attachments) {
      const files = attach([], p.attachments, attachOpts, "A reply");
      if (files.length) r.attachments = files;
    }
    t.replies.push(r);
    this.save(t);
    return shown(t);
  }

  /**
   * Change a thread in one step: the wording or kind (`text`, `kind`), where its note sits (`position`, null takes
   * it off the diagram and drops its anchor; author and time stay), the box or line it follows (`anchor`, null:
   * none; needs a position), resolve or reopen it (`status`, `by` is the person doing it), and change the files attached
   * to the thread itself (`attachments`, with `attachOpts` as in `add`).
   * `allow` sees the thread before anything changes and throws to refuse (callers check who may change what).
   */
  update(
    id: string,
    p: { text?: unknown; kind?: unknown; position?: unknown; anchor?: unknown; status?: "open" | "resolved"; by?: string; attachments?: AttachmentChange },
    allow?: (t: CommentThread) => void,
    attachOpts?: AttachOptions,
  ): CommentThread {
    const t = this.need(id);
    allow?.(t);
    if (p.text !== undefined) t.text = cleanText(p.text);
    if (p.kind !== undefined) t.kind = cleanKind(p.kind);
    if (p.attachments) {
      if (t.kept !== undefined)
        throw new ModelError(`This comment has an attached file dp cannot read, so dp will not change its files. Fix "attachments" in architecture/${COMMENTS_DIR}/${t.id}.json first.`);
      const files = attach(t.attachments ?? [], p.attachments, attachOpts, "A comment");
      if (files.length) t.attachments = files;
      else delete t.attachments;
    }
    if (p.position !== undefined) {
      const pos = cleanPosition(p.position);
      if (pos && t.target.type !== "diagram") throw new ModelError("Only a comment about a diagram can be placed on it.");
      if (pos) t.position = pos;
      else {
        delete t.position;
        delete t.anchor;
      }
    }
    if (p.anchor !== undefined) {
      const anchor = cleanAnchor(p.anchor);
      if (anchor && !t.position) throw new ModelError(UNPLACED_ANCHOR);
      if (anchor) t.anchor = anchor;
      else delete t.anchor;
    }
    if (p.status !== undefined) {
      t.status = p.status;
      if (p.status === "resolved") {
        t.resolvedBy = p.by ?? "Anonymous";
        t.resolvedAt = this.time();
      } else {
        delete t.resolvedBy;
        delete t.resolvedAt;
      }
    }
    this.save(t);
    return shown(t);
  }

  /** Resolve or reopen. `by` is the person doing it. */
  setStatus(id: string, status: "open" | "resolved", by: string): CommentThread {
    return this.update(id, { status, by });
  }

  /** Change the wording or the kind (callers check who may). */
  edit(id: string, p: { text?: unknown; kind?: unknown }): CommentThread {
    return this.update(id, { text: p.text, kind: p.kind });
  }

  /** Place the note of a diagram thread (or take it off the diagram with null). Author and time stay. */
  setPosition(id: string, position: unknown): CommentThread {
    return this.update(id, { position });
  }

  /** Delete a thread. `allow` sees it first and throws to refuse. */
  remove(id: string, allow?: (t: CommentThread) => void): void {
    allow?.(this.need(id));
    this.files.delete(id);
  }

  /** Thread `id` as it is on disk, for `putBack` after it is deleted (an apply that is undone brings back the threads it deleted). Undefined when there is none. */
  copyOf(id: string): RecordCopy | undefined {
    this.files.loadOne(id);
    return this.files.copyOf(id);
  }

  /** Bring back a deleted thread as it was. False when a thread with its ID is there again: that one stays. No limit applies: it was there before. */
  putBack(copy: RecordCopy): boolean {
    this.files.loadOne(copy.id);
    return this.files.putBack(copy);
  }

  /** Delete a reply. `allow` sees the thread and the reply first and throws to refuse. */
  removeReply(id: string, replyId: string, allow?: (t: CommentThread, r: CommentReply) => void): CommentThread {
    const t = this.need(id);
    const i = t.replies.findIndex((r) => r.id === replyId);
    if (i < 0) throw new NotFound("That reply no longer exists. It may have been deleted by someone else.");
    allow?.(t, t.replies[i]!);
    t.replies.splice(i, 1);
    this.save(t, true);
    return shown(t);
  }
}

/** Whether a model has what a thread is about: an element or relationship by ID, or a diagram whose key resolves
 *  (`keyIsValid`: a diagram of an element or relationship the model has, the landscape, or a flow). One index per call. */
export function targetsIn(ws: Workspace): (t: CommentTarget) => boolean {
  const idx = buildIndex(ws);
  return (t) => (t.type === "element" ? idx.elements.has(t.id) : t.type === "relationship" ? idx.relationships.has(t.id) : keyIsValid(ws, idx, t.id));
}

/** The name of what a thread is about, in `ws` (an element's name, "A → B: description", a diagram's title); the ID when `ws` does not have it. */
export function targetNamesIn(ws: Workspace): (t: CommentTarget) => string {
  const idx = buildIndex(ws);
  return (t) => {
    if (t.type === "element") return idx.elements.get(t.id)?.name ?? t.id;
    if (t.type === "relationship") {
      const rel = idx.relationships.get(t.id);
      if (!rel || !idx.elements.has(rel.sourceId) || !idx.elements.has(rel.destinationId)) return t.id;
      return rel.description ? `${relLabel(idx, t.id)}: ${rel.description}` : relLabel(idx, t.id);
    }
    const r = parseKey(t.id);
    if (r && validRef(idx, r)) return titleOf(idx, r);
    const flow = ws.views.dynamicViews.find((v) => v.key === t.id);
    return flow ? flow.title || flow.description || flow.key : t.id;
  };
}

/** Whether a note may be stuck to a box or line (its ID on a diagram) in a version as a person with a rule sees it: the version has it, and it is no file that is closed to them. */
export function anchorsIn(ws: Workspace, hidden: HiddenSet): (id: string) => boolean {
  const idx = buildIndex(ws);
  return (id) => idStillValid(idx, id) && !hidesObject(hidden, id);
}

/**
 * A thread as a person with a rule gets it (Wave 19). `ws`: the version shown, as they see it. A comment is never hidden, but what it is
 * about is told only when that version has it: hidden, deleted and only in a draft read alike, with nothing beside it that would tell.
 */
export function seenThreadsIn(ws: Workspace, hidden: HiddenSet): (t: CommentThread) => ShownThread {
  const has = targetsIn(ws);
  const holds = anchorsIn(ws, hidden);
  return (t) => {
    const { anchor, ...about } = t;
    if (!has(t.target)) {
      const { position: _position, ...words } = about;
      return { ...words, target: { type: "hidden" }, diagram: null };
    }
    const seen: CommentThread = { ...about, diagram: t.diagram !== null && has({ type: "diagram", id: t.diagram }) ? t.diagram : null };
    return anchor && holds(anchor.id) ? { ...seen, anchor } : seen;
  };
}

/** The threads about something `before` has and `after` does not: what removing those objects leaves behind (REC-01). */
export function threadsAboutRemoved(threads: CommentThread[], before: Workspace, after: Workspace): CommentThread[] {
  const was = targetsIn(before);
  const is = targetsIn(after);
  return threads.filter((t) => was(t.target) && !is(t.target));
}

/** Where a project keeps its comment threads (a folder, one file per thread). */
export const commentsPath = (root: string): string => path.join(root, "architecture", COMMENTS_DIR);

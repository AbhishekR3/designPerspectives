/**
 * Comments, ideas and questions (REC-01): the server state (`useComments`), the discussion block shown in
 * the details panel for one object (`Discussion`), and the list for the diagram on screen (`DiagramComments`).
 *
 * Comments are kept next to the model, not in it: anyone who holds `comment` can write them, they have no undo
 * step, and they are reloaded when the model changes and when the window regains focus.
 */

import { plural } from "./plural";
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { api } from "../api";
import { confirmDialog } from "./dialogs";
import { useChanged, useUnsavedGuard } from "./useUnsavedGuard";
import type { GuardScope } from "./unsavedRegistry";
import { dialogOpen, isTyping, typingNow } from "../panels/formParts";
import { HIDDEN_TARGET } from "../../../src/shared/hidingWords";
import { addEntry, AttachButton, attachmentMarkdown, localAsUploaded, AttachmentStrip, pastedImages, uploadedAsRef, useUploader, type Uploaded } from "./Attachments";
import { Icon } from "./icons";
import { ReferenceLocalButton } from "./LocalFiles";
import { Visibility } from "./Visibility";
import { SEEN_BY_ANYONE } from "./visibilityText";
import { useStickyUi } from "../canvas/stickyState";
import { notify, run } from "./notify";
import { AUTHOR_KEY, storage } from "../preferences";
import {
  AUTHOR_MAX,
  COMMENT_HINT_LEFT,
  COMMENT_KIND_LABEL,
  COMMENT_KINDS,
  COMMENT_MAX,
  type AppState,
  type AttachmentChange,
  type CommentKind,
  type CommentAnchor,
  type CommentTarget,
  type Diagram,
  type Pt,
  type Selection,
  type ShownTarget,
  type ShownThread,
  type UnreadableFile,
} from "../types";

export interface CommentCount {
  open: number;
  total: number;
  /** Open threads per kind. */
  kinds: Record<CommentKind, number>;
}

/** The kind a pin takes its colour from: the one that most needs a look (a question, then an idea, then a plain comment). */
export function pinKind(c: CommentCount): CommentKind {
  return c.kinds.question > 0 ? "question" : c.kinds.idea > 0 ? "idea" : "comment";
}

/** "2 comments, 1 idea, 1 question" (open ones only; kinds that are absent are left out). */
export function pinSummary(c: CommentCount): string {
  const noun: Record<CommentKind, [string, string]> = { comment: ["comment", "comments"], idea: ["idea", "ideas"], question: ["question", "questions"] };
  return COMMENT_KINDS.filter((k) => c.kinds[k] > 0)
    .map((k) => `${c.kinds[k]} ${noun[k][c.kinds[k] === 1 ? 0 : 1]}`)
    .join(", ");
}

/** The thread target of a line on a diagram: its relationship (not for derived lines, imports or ghosts). */
export function edgeCommentTarget(e: { id: string; derived: boolean; ghost?: boolean; relationshipIds: string[] }): CommentTarget | null {
  if (e.derived || e.ghost || e.id.startsWith("file:") || !e.relationshipIds[0]) return null;
  return { type: "relationship", id: e.relationshipIds[0] };
}

export const targetKey = (t: CommentTarget) => `${t.type}:${t.id}`;
const sameTarget = (a: ShownTarget, b: CommentTarget) => a.type === b.type && a.id === b.id;

/** What the comment tools need: the threads, who may do what, and the actions (each reloads the threads). */
export interface CommentsApi {
  threads: ShownThread[];
  /** Thread files the server could not read (it does not write over them); empty when there are none. */
  unreadable: UnreadableFile[];
  /** The server takes comments (not a --read-only server). */
  can: boolean;
  /** Files may be attached to a comment (`attach` as well as `comment`). */
  canAttach: boolean;
  /** Signed-in name, or null when sign-in is off. */
  me: string | null;
  canModerate: boolean;
  /** Counts of the threads of each element and relationship, for the badges. */
  counts: { element: Record<string, CommentCount>; relationship: Record<string, CommentCount> };
  openTotal: number;
  /** Ask the server for the threads again: one was made elsewhere (a row of a design review turned into a comment). */
  reload(): Promise<void>;
  /** Ask the details panel to open the composer for this target. */
  askFor(t: CommentTarget): void;
  request: { seq: number; key: string } | null;
  claimed: { current: number };
  /** Bring this thread into sight in the discussion of its object or diagram, a resolved one too (from the bell, a cite of BMO).
   *  `inList`: in the list of the diagram on screen, for a thread whose object has no panel here. `focus`: the thread takes the
   *  focus, for a page that closes with the button that asked for it. */
  show(id: string, inList?: boolean, focus?: boolean): void;
  shown: { seq: number; id: string; inList: boolean; focus: boolean } | null;
  shownDone: { current: number };
  add(kind: CommentKind, target: CommentTarget, diagram: string | null, text: string, author: string, position?: Pt, anchor?: CommentAnchor, files?: Uploaded[]): Promise<boolean>;
  /** Place the note of a diagram thread at a point of that diagram (canvas units), or take it off the diagram (null).
   *  `anchor`: the box or line it follows (REC-02); null removes it; left out keeps what it has. */
  place(id: string, position: Pt | null, anchor?: CommentAnchor | null): Promise<boolean>;
  /** Set by the notes layer of the diagram on screen: its key and the point that is the centre of the view for a new note. */
  viewCentre: { current: { key: string; centre(): Pt } | null };
  reply(id: string, text: string, author: string, files?: Uploaded[]): Promise<boolean>;
  setStatus(id: string, status: "open" | "resolved", author: string): Promise<boolean>;
  edit(id: string, patch: { text?: string; kind?: CommentKind; attachments?: AttachmentChange }): Promise<boolean>;
  remove(id: string): Promise<boolean>;
  removeReply(id: string, replyId: string): Promise<boolean>;
}

export const CommentsContext = createContext<CommentsApi | null>(null);
export const useCommentsApi = (): CommentsApi | null => useContext(CommentsContext);

/** The `attachments` part of a request for files just uploaded; nothing when there are none. */
const addOf = (files?: Uploaded[]): { attachments?: AttachmentChange } => (files?.length ? { attachments: { add: files.map(addEntry) } } : {});

const EMPTY: ShownThread[] = [];
const NONE: UnreadableFile[] = [];

export function useComments(state: AppState | null): CommentsApi {
  const [threads, setThreads] = useState<ShownThread[]>(EMPTY);
  const [unreadable, setUnreadable] = useState<UnreadableFile[]>(NONE);
  const [request, setRequest] = useState<{ seq: number; key: string } | null>(null);
  const claimed = useRef(0);
  const [shown, setShown] = useState<CommentsApi["shown"]>(null);
  const shownDone = useRef(0);
  const viewCentre = useRef<{ key: string; centre(): Pt } | null>(null);
  const seq = useRef(0);
  const loaded = !!state;
  const version = state?.version;
  const ref = state?.model.ref;

  const reload = useCallback(async () => {
    const my = ++seq.current;
    try {
      const r = await api.comments();
      if (my === seq.current) {
        setThreads(r.threads);
        setUnreadable(r.unreadable ?? NONE);
      }
    } catch {
      /* keep what is shown: a failed refresh is not worth an error of its own */
    }
  }, []);
  useEffect(() => {
    if (loaded) void reload();
  }, [loaded, version, ref, reload]);
  useEffect(() => {
    // Like the model: not while someone is typing or a dialog is open (a comment being written must not be disturbed).
    const onFocus = () => !typingNow() && !dialogOpen() && void reload();
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [reload]);

  const act = useCallback(
    async (fn: () => Promise<unknown>) => {
      const done = await run(fn);
      await reload();
      return done !== undefined;
    },
    [reload],
  );

  const counts = useMemo(() => {
    const out: CommentsApi["counts"] = { element: {}, relationship: {} };
    for (const t of threads) {
      if (t.target.type === "diagram" || t.target.type === "hidden") continue;
      const m = out[t.target.type];
      const c = (m[t.target.id] ??= { open: 0, total: 0, kinds: { comment: 0, idea: 0, question: 0 } });
      c.total++;
      if (t.status === "open") {
        c.open++;
        c.kinds[t.kind]++;
      }
    }
    return out;
  }, [threads]);

  const can = state?.can.comment ?? false;
  return {
    threads,
    unreadable,
    can,
    canAttach: can && !!state?.can.attach,
    me: state?.me?.name ?? null,
    canModerate: !!state?.permissions.includes("comment.moderate"),
    counts,
    openTotal: threads.filter((t) => t.status === "open" && !t.missing).length,
    reload,
    request,
    claimed,
    viewCentre,
    askFor: (t) => setRequest((r) => ({ seq: (r?.seq ?? 0) + 1, key: targetKey(t) })),
    show: (id, inList = false, focus = false) => setShown((s) => ({ seq: (s?.seq ?? 0) + 1, id, inList, focus })),
    shown,
    shownDone,
    add: (kind, target, diagram, text, author, position, anchor, files) =>
      act(() => api.addComment({ kind, target, diagram, text, ...(position ? { position } : {}), ...(anchor ? { anchor } : {}), ...(author ? { author } : {}), ...addOf(files) })),
    place: (id, position, anchor) => act(() => api.updateComment(id, { position, ...(anchor !== undefined ? { anchor } : {}) })),
    reply: (id, text, author, files) => act(() => api.replyToComment(id, text, author || undefined, addOf(files)?.attachments)),
    setStatus: (id, status, author) => act(() => api.updateComment(id, { status, ...(author ? { author } : {}) })),
    edit: (id, patch) => act(() => api.updateComment(id, patch)),
    remove: (id) => act(() => api.deleteComment(id)),
    removeReply: (id, replyId) => act(() => api.deleteReply(id, replyId)),
  };
}

// ---------------------------------------------------------------- small helpers

export function timeAgo(iso: string, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  if (s < 86400 * 14) return `${plural(Math.floor(s / 86400), "day")} ago`;
  return new Date(iso).toLocaleDateString();
}

const KIND_HINT: Record<CommentKind, string> = {
  comment: "A remark about this",
  idea: "A suggestion for a change",
  question: "Something that needs an answer",
};
const PLACEHOLDER: Record<CommentKind, string> = {
  comment: "Write a comment…",
  idea: "Suggest an improvement…",
  question: "Ask a question…",
};

function KindChip({ kind }: { kind: CommentKind }) {
  return <span className={`ck ck-${kind}`}>{COMMENT_KIND_LABEL[kind]}</span>;
}

/** The name a person writes under when sign-in is off: remembered in this browser, optional. */
export function useAuthor(me: string | null): [string, (v: string) => void] {
  const [name, setName] = useState(() => storage.get(AUTHOR_KEY) ?? "");
  const set = (v: string) => {
    setName(v);
    storage.set(AUTHOR_KEY, v);
  };
  return [me ?? name, set];
}

// ---------------------------------------------------------------- composer

/** Where files go in the composer's "insert" mode: the text and the selection when the person put them there (pasted
 *  images, or left the field to press the attach button). */
interface Spot {
  text: string;
  at: number;
  end: number;
}

/**
 * Where `from` is in the text `now`, which the person may have typed in while the files uploaded: the selection itself
 * when nothing changed (the files replace it, as a paste would); else the same place when nothing before it changed, the
 * same distance from the end when nothing after it changed, or the end. Only a selection in unchanged text is replaced,
 * so nothing the person typed is written over.
 */
function placeIn(now: string, from: Spot | null): { at: number; end: number } {
  if (!from) return { at: now.length, end: now.length };
  if (now === from.text) return { at: from.at, end: from.end };
  if (now.startsWith(from.text.slice(0, from.at))) return { at: from.at, end: from.at };
  const tail = from.text.slice(from.end);
  const at = now.endsWith(tail) ? now.length - tail.length : now.length;
  return { at, end: at };
}

export function Composer({
  placeholder,
  submitLabel,
  initial = "",
  kinds,
  autoFocus,
  askName,
  onSubmit,
  onCancel,
  guard = false,
  guardScope = "selection",
  testId,
  attach = false,
  local = false,
}: {
  placeholder?: string;
  submitLabel: string;
  initial?: string;
  /** Offer the three kinds, starting with this one; none: a reply or an edit. */
  kinds?: CommentKind;
  autoFocus?: boolean;
  /** Offer a name field (sign-in is off). */
  askName?: { value: string; onChange(v: string): void };
  onSubmit(text: string, kind: CommentKind, files: Uploaded[]): Promise<boolean>;
  onCancel?(): void;
  /** Guard the text against being lost (an edit of a stored note, which has a Save button; a new note or a reply is a draft, not a form). */
  guard?: boolean;
  /** Where the guarded form lives, when that is not a panel of the selected object. */
  guardScope?: GuardScope;
  testId: string;
  /** Offer to attach files (an attach button; pasted images are taken too). "insert": the file is put in the text as a Markdown
   *  image or link (a sticky note) instead of being kept as an attachment of the comment: where it was pasted, or where the
   *  cursor was when the attach button was pressed, in the text as it is once uploaded (what was typed meanwhile stays). */
  attach?: boolean | "insert";
  /** Offer "Reference a file on this computer": the path is kept with the comment (needs only the right to comment). */
  local?: boolean;
}) {
  const [text, setText] = useState(initial);
  const [files, setFiles] = useState<Uploaded[]>([]);
  const { upload } = useUploader();
  // The text as it is now (files arrive after their upload, when the person may have typed more), where the next files
  // picked with the attach button go (the selection when the person left the field), and the cursor to set once the text
  // with the files is shown.
  const textRef = useRef(text);
  textRef.current = text;
  const spot = useRef<Spot | null>(null);
  const caret = useRef<{ at: number; focus: boolean } | null>(null);
  const here = (): Spot | null => (el.current ? { text: textRef.current, at: el.current.selectionStart, end: el.current.selectionEnd } : null);
  /** Files uploaded: kept for the comment, or ("insert") put in the text where they were put (`from`), into the text as it
   *  is now, so what the person typed meanwhile stays. */
  const insertFiles = (done: Uploaded[], from: Spot | null) => {
    if (!done.length) return;
    if (attach !== "insert") return setFiles((f) => [...f, ...done]);
    const md = done.map(attachmentMarkdown).join("\n");
    const cur = textRef.current;
    const { at, end } = placeIn(cur, from);
    const next = `${cur.slice(0, at)}${md}${cur.slice(end)}`;
    if (next.length > COMMENT_MAX) {
      notify.error(`There is no room for ${done.length === 1 ? done[0]!.name : plural(done.length, "file")} in the text: it can be at most ${COMMENT_MAX.toLocaleString("en-US")} characters.`);
      return;
    }
    const t = el.current;
    const focused = !!t && document.activeElement === t;
    // Typing meanwhile: the cursor stays in what the person types. Else it goes after the files, and the field takes the
    // focus back (from the attach button), unless the person is typing in another field.
    let c = at + md.length;
    if (t && focused && cur !== from?.text) c = t.selectionStart >= at ? t.selectionStart + md.length : t.selectionStart;
    caret.current = { at: c, focus: focused || !isTyping(document.activeElement) };
    textRef.current = next;
    setText(next);
  };
  const [kind, setKind] = useState<CommentKind>(kinds ?? "comment");
  const [busy, setBusy] = useState(false);
  const [cut, setCut] = useState(false);
  // A changed kind is an unsaved change too. Discarding to move elsewhere ends the edit.
  const changed = useChanged([text, kind]);
  const confirmLeave = useUnsavedGuard(guard && changed, { scope: guardScope, message: "This note has changes that are not saved.", onDiscard: onCancel });
  const cancel = async () => {
    if (await confirmLeave()) onCancel?.();
  };
  const pasted = useRef(false);
  const el = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (autoFocus) el.current?.focus();
  }, [autoFocus]);
  // Before the browser draws the text with the inserted files: setting a field's value moves its cursor to the end.
  useLayoutEffect(() => {
    const c = caret.current;
    const t = el.current;
    if (!c || !t) return;
    caret.current = null;
    if (c.focus) t.focus();
    if (document.activeElement === t) t.setSelectionRange(c.at, c.at);
  }, [text]);
  const left = COMMENT_MAX - text.length;
  const point = [0, 10, 50, 100].find((n) => left <= n);
  const submit = async () => {
    if (!text.trim() || busy) return;
    setBusy(true);
    const done = await onSubmit(text, kind, files);
    setBusy(false);
    if (done) {
      setText("");
      setFiles([]);
      onCancel?.();
    }
  };
  return (
    <div className="composer" data-testid={testId}>
      {kinds && (
        <div className="kind-pick" role="radiogroup" aria-label="Kind of note">
          {COMMENT_KINDS.map((k) => (
            <button
              key={k}
              type="button"
              role="radio"
              aria-checked={kind === k}
              className={`ck-btn ck-${k}${kind === k ? " on" : ""}`}
              title={KIND_HINT[k]}
              onClick={() => setKind(k)}
              data-testid={`${testId}-kind-${k}`}
            >
              {COMMENT_KIND_LABEL[k]}
            </button>
          ))}
        </div>
      )}
      <textarea
        ref={el}
        value={text}
        rows={3}
        maxLength={COMMENT_MAX}
        placeholder={placeholder ?? PLACEHOLDER[kind]}
        aria-label={placeholder ?? PLACEHOLDER[kind]}
        onChange={(e) => {
          // The change that follows a paste keeps the notice; any other edit clears it.
          if (!pasted.current) setCut(false);
          pasted.current = false;
          textRef.current = e.target.value;
          setText(e.target.value);
        }}
        onBlur={() => {
          spot.current = here();
        }}
        onPaste={(e) => {
          if (attach) {
            const images = pastedImages(e);
            if (images.length) {
              e.preventDefault();
              const from = here();
              void upload(images).then((done) => insertFiles(done, from));
              return;
            }
          }
          const t = e.currentTarget;
          const kept = text.length - (t.selectionEnd - t.selectionStart);
          pasted.current = true;
          setCut(kept + e.clipboardData.getData("text").length > COMMENT_MAX);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
            e.preventDefault();
            void submit();
          } else if (e.key === "Escape" && onCancel) {
            e.preventDefault();
            e.stopPropagation();
            void cancel();
          }
        }}
        data-testid={`${testId}-text`}
      />
      <div className="composer-left muted" data-testid={`${testId}-left`}>
        {left < COMMENT_HINT_LEFT ? `${plural(left, "character")} left` : ""}
      </div>
      {/* Read out only at 100, 50, 10 and 0 left, not on every key. */}
      <div className="visually-hidden" aria-live="polite">
        {point === undefined ? "" : `${plural(point, "character")} left`}
      </div>
      {cut && (
        <div className="composer-left muted" role="status" data-testid={`${testId}-cut`}>
          Only the first {COMMENT_MAX.toLocaleString("en-US")} characters were kept.
        </div>
      )}
      {askName && (
        <input
          className="composer-name"
          value={askName.value}
          maxLength={AUTHOR_MAX}
          placeholder="Your name (optional)"
          aria-label="Your name"
          onChange={(e) => askName.onChange(e.target.value)}
          data-testid={`${testId}-name`}
        />
      )}
      {(attach === true || local) && files.length > 0 && (
        <AttachmentStrip
          items={files.map(uploadedAsRef)}
          onRemove={(a) => setFiles((f) => f.filter((x) => (x.local ? x.local !== ("local" in a ? a.local : "") : x.hash !== ("hash" in a ? a.hash : ""))))}
          testId="attachment-strip"
          noOpen
        />
      )}
      <div className="composer-actions">
        {attach && <AttachButton onUploaded={(done) => insertFiles(done, spot.current)} />}
        {local && <ReferenceLocalButton onAdd={(l) => void setFiles((f) => [...f, localAsUploaded(l)])} />}
        <button className="primary small" disabled={!text.trim() || busy} onClick={() => void submit()} data-testid={`${testId}-submit`} title="Ctrl/Cmd+Enter">
          {submitLabel}
        </button>
        {onCancel && (
          <button className="ghost small" onClick={() => void cancel()} data-testid={`${testId}-cancel`}>
            Cancel
          </button>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- one thread

function ThreadView({
  t,
  api: c,
  about,
  placeable,
}: {
  t: ShownThread;
  api: CommentsApi;
  about?: ReactNode;
  /** A diagram thread on its own diagram: it can be put on the canvas as a note. */ placeable?: boolean;
}) {
  const [replying, setReplying] = useState(false);
  const [editing, setEditing] = useState(false);
  const stickies = useStickyUi();
  const [name, setName] = useAuthor(c.me);
  const mine = (author: string) => c.canModerate || (!!c.me && c.me.toLowerCase() === author.toLowerCase());
  const askName = c.me ? undefined : { value: name, onChange: setName };
  return (
    <li className={`thread ${t.status}`} data-testid={`thread-${t.id}`} data-kind={t.kind}>
      <div className="thread-head">
        <KindChip kind={t.kind} />
        <strong>{t.author}</strong>
        <span className="muted" title={new Date(t.at).toLocaleString()}>
          {timeAgo(t.at)}
        </span>
        {c.me && <Visibility seen={SEEN_BY_ANYONE} testId={`thread-seen-${t.id}`} />}
        {t.status === "resolved" && (
          <span className="resolved-tag" title={t.resolvedAt ? new Date(t.resolvedAt).toLocaleString() : undefined}>
            <Icon name="check" size={11} /> Resolved{t.resolvedBy ? ` by ${t.resolvedBy}` : ""}
          </span>
        )}
      </div>
      {about}
      {editing ? (
        <Composer
          initial={t.text}
          submitLabel="Save"
          guard
          kinds={t.kind}
          autoFocus
          testId={`edit-${t.id}`}
          attach={c.canAttach}
          local
          onSubmit={(text, kind, files) => c.edit(t.id, { text, kind, ...addOf(files) })}
          onCancel={() => setEditing(false)}
        />
      ) : (
        <p className="thread-text">{t.text}</p>
      )}
      {!editing && (
        <AttachmentStrip
          items={t.attachments}
          onRemove={c.can && mine(t.author) ? (a) => ("hash" in a ? c.edit(t.id, { attachments: { remove: [a.hash] } }) : c.edit(t.id, { attachments: { remove: [a.local] } })) : undefined}
        />
      )}
      {t.replies.length > 0 && (
        <ul className="replies">
          {t.replies.map((r) => (
            <li key={r.id} data-testid={`reply-${r.id}`}>
              <div className="thread-head">
                <strong>{r.author}</strong>
                <span className="muted" title={new Date(r.at).toLocaleString()}>
                  {timeAgo(r.at)}
                </span>
                {mine(r.author) && (
                  <button
                    className="link small reply-del"
                    onClick={() =>
                      void confirmDialog({ title: "Delete this reply?", message: "It is removed for everyone.", confirmLabel: "Delete", danger: true }).then((yes) => yes && c.removeReply(t.id, r.id))
                    }
                    aria-label="Delete this reply"
                    data-testid={`reply-delete-${r.id}`}
                  >
                    Delete
                  </button>
                )}
              </div>
              <p className="thread-text">{r.text}</p>
              <AttachmentStrip items={r.attachments} />
            </li>
          ))}
        </ul>
      )}
      {replying && (
        <Composer
          placeholder="Write a reply…"
          submitLabel="Reply"
          autoFocus
          askName={askName}
          testId={`reply-box-${t.id}`}
          attach={c.canAttach}
          local
          onSubmit={(text, _kind, files) => c.reply(t.id, text, c.me ? "" : name, files)}
          onCancel={() => setReplying(false)}
        />
      )}
      {!replying && !editing && c.can && (
        <div className="thread-actions">
          <button className="link small" onClick={() => setReplying(true)} data-testid={`reply-${t.id}`}>
            Reply
          </button>
          <button className="link small" onClick={() => void c.setStatus(t.id, t.status === "open" ? "resolved" : "open", c.me ? "" : name)} data-testid={`resolve-${t.id}`}>
            {t.status === "open" ? (t.kind === "question" ? "Mark answered" : "Resolve") : "Reopen"}
          </button>
          {placeable && !t.position && t.status === "open" && (
            <button
              className="link small"
              onClick={() => {
                const here = c.viewCentre.current;
                if (here && t.target.type === "diagram" && here.key === t.target.id) void c.place(t.id, here.centre());
              }}
              data-testid={`place-${t.id}`}
            >
              Place on the diagram
            </button>
          )}
          {placeable && t.position && (
            <button className="link small" onClick={() => void c.place(t.id, null)} data-testid={`unplace-${t.id}`}>
              Remove from the diagram
            </button>
          )}
          {placeable && t.position && stickies.can && (
            <button className="link small" onClick={() => void stickies.fromComment(t)} data-testid={`make-sticky-${t.id}`} title="Keep this text as a sticky note in the model; the comment stays">
              Make a sticky note
            </button>
          )}
          {mine(t.author) && (
            <>
              <button className="link small" onClick={() => setEditing(true)} data-testid={`edit-${t.id}`}>
                Edit
              </button>
              <button
                className="link small danger-link"
                onClick={() =>
                  void confirmDialog({
                    title: "Delete this comment?",
                    message: t.replies.length ? `It is removed for everyone, with its ${t.replies.length} ${t.replies.length === 1 ? "reply" : "replies"}.` : "It is removed for everyone.",
                    confirmLabel: "Delete",
                    danger: true,
                  }).then((yes) => yes && c.remove(t.id))
                }
                data-testid={`delete-${t.id}`}
              >
                Delete
              </button>
            </>
          )}
        </div>
      )}
    </li>
  );
}

/**
 * "2 comment files could not be read", opening to the list of files and why: the server lists the files it cannot
 * read (git conflict markers, bad JSON) and never writes over them, so the threads in them are not shown.
 */
export function UnreadableFiles({ files, noun, testId }: { files: readonly UnreadableFile[]; noun: string; testId: string }) {
  if (!files.length) return null;
  return (
    <details className="warning unreadable-files" data-testid={testId}>
      <summary>{plural(files.length, `${noun} file`)} could not be read</summary>
      <ul>
        {files.map((f) => (
          <li key={f.file}>
            <code>{f.file}</code>: {f.reason}
          </li>
        ))}
      </ul>
      <p className="muted small">dp does not change these files. Fix or remove each one; it is read again on the next refresh.</p>
    </details>
  );
}

// ---------------------------------------------------------------- the block in a details panel

/** How long a thread that was asked for is kept in sight while the panel fills in. */
const SETTLE_MS = 4000;

/**
 * Scrolls to a thread, and again each time what stands around it in the panel changes its size: figures that come from the server
 * after the panel is shown would push it out of sight. Only for a moment, and not once the person does something. Returns the end of it.
 */
function keepInSight(thread: HTMLElement): () => void {
  const show = () => thread.scrollIntoView({ block: "nearest" });
  show();
  const sizes = new ResizeObserver(show);
  for (const part of thread.closest(".panel")?.querySelectorAll(".panel-body") ?? []) sizes.observe(part);
  const acts = ["wheel", "touchmove", "pointerdown", "keydown"];
  const stop = () => {
    sizes.disconnect();
    window.clearTimeout(timer);
    for (const a of acts) window.removeEventListener(a, stop, true);
  };
  const timer = window.setTimeout(stop, SETTLE_MS);
  for (const a of acts) window.addEventListener(a, stop, true);
  return stop;
}

/**
 * The thread asked for with `CommentsApi.show`, once a list that holds it (`among`) is on screen: `bring` makes the list show it
 * (`listed` says whether it does), then it is scrolled to and marked, once. The answer is the ref of the element around the list.
 */
function useShownThread<E extends HTMLElement>(c: CommentsApi | null, inList: boolean, among: ShownThread[], listed: (t: ShownThread) => boolean, bring: (t: ShownThread) => void) {
  const root = useRef<E>(null);
  const asked = c?.shown?.inList === inList ? c.shown : null;
  const thread = asked ? among.find((t) => t.id === asked.id) : undefined;
  const there = !!thread && listed(thread);
  useEffect(() => {
    if (!c || !asked || !thread || c.shownDone.current === asked.seq) return;
    if (!there) return bring(thread);
    c.shownDone.current = asked.seq;
    const el = root.current?.querySelector<HTMLElement>(`[data-testid="thread-${thread.id}"]`);
    if (!el) return;
    if (asked.focus) {
      el.tabIndex = -1;
      el.focus({ preventScroll: true });
    }
    el.classList.add("flash");
    window.setTimeout(() => el.classList.remove("flash"), 1600);
    return keepInSight(el);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per request, as soon as the thread is in the list
  }, [asked?.seq, thread?.id, there]);
  return root;
}

/** Comments about one object (or one diagram), with a place to write a new one. */
export function Discussion({ target, diagramKey, title = "Discussion" }: { target: CommentTarget; diagramKey: string; title?: string }) {
  const c = useCommentsApi();
  const [composing, setComposing] = useState(false);
  const [showResolved, setShowResolved] = useState(false);
  const [name, setName] = useAuthor(c?.me ?? null);
  const key = targetKey(target);
  const placeable = target.type === "diagram" && target.id === diagramKey;
  // A request from a menu or a badge ("Add comment…") opens the composer, once.
  useEffect(() => {
    if (c?.request && c.request.key === key && c.request.seq !== c.claimed.current) {
      c.claimed.current = c.request.seq;
      setComposing(true);
    }
  }, [c, c?.request, key]);
  const mine = (c?.threads ?? EMPTY).filter((t) => sameTarget(t.target, target));
  const root = useShownThread<HTMLElement>(
    c,
    false,
    mine,
    (t) => t.status === "open" || showResolved,
    () => setShowResolved(true),
  );
  if (!c) return null;
  const open = mine.filter((t) => t.status === "open");
  const resolved = mine.filter((t) => t.status === "resolved");
  if (!c.can && mine.length === 0) return null;
  return (
    <section className="discussion" data-testid="discussion" aria-label={title} ref={root}>
      <h4>
        <Icon name="comment" size={13} /> {title}
        {open.length > 0 && <span className="count">{open.length}</span>}
      </h4>
      {open.length > 0 && (
        <ul className="threads">
          {open.map((t) => (
            <ThreadView key={t.id} t={t} api={c} placeable={placeable} />
          ))}
        </ul>
      )}
      {resolved.length > 0 && (
        <>
          <button className="link small" onClick={() => setShowResolved(!showResolved)} aria-expanded={showResolved} data-testid="toggle-resolved">
            {showResolved ? "Hide" : "Show"} {resolved.length} resolved
          </button>
          {showResolved && (
            <ul className="threads">
              {resolved.map((t) => (
                <ThreadView key={t.id} t={t} api={c} placeable={placeable} />
              ))}
            </ul>
          )}
        </>
      )}
      {c.can &&
        (composing ? (
          <Composer
            kinds="comment"
            autoFocus
            submitLabel="Post"
            askName={c.me ? undefined : { value: name, onChange: setName }}
            testId="new-comment"
            attach={c.canAttach}
            local
            onSubmit={(text, kind, files) => c.add(kind, target, diagramKey, text, c.me ? "" : name, undefined, undefined, files)}
            onCancel={() => setComposing(false)}
          />
        ) : (
          <button className="small add-comment" onClick={() => setComposing(true)} data-testid="add-comment">
            <Icon name="plus" size={12} /> Comment, suggest or ask
          </button>
        ))}
    </section>
  );
}

// ---------------------------------------------------------------- the list for the diagram on screen

type Filter = "open" | "question" | "idea" | "resolved" | "all";
const FILTERS: [Filter, string][] = [
  ["open", "Open"],
  ["question", "Questions"],
  ["idea", "Ideas"],
  ["resolved", "Resolved"],
  ["all", "All"],
];
const passes = (t: ShownThread, f: Filter) => (f === "all" ? true : f === "resolved" ? t.status === "resolved" : t.status === "open" && (f === "open" || t.kind === f));

/** Discussion of the diagram itself, and every thread about what it shows, with a way to jump to each. */
export function DiagramComments({
  state,
  diagram,
  onSelect,
  onReveal,
  onOpen,
  onShowThread,
}: {
  state: AppState;
  diagram: Diagram;
  onSelect(s: Selection): void;
  onReveal(elementId: string): void;
  onOpen(key: string): void;
  /** Show a thread where its line is drawn, on another diagram if need be. */
  onShowThread(threadId: string): void;
}) {
  const c = useCommentsApi();
  const [filter, setFilter] = useState<Filter>("open");
  const others = (c?.threads ?? EMPTY).filter((t) => t.target.type !== "diagram" || t.target.id !== diagram.key);
  const root = useShownThread<HTMLDivElement>(
    c,
    true,
    others,
    (t) => passes(t, filter),
    (t) => setFilter(t.status),
  );
  if (!c) return null;
  const elName = (id: string) => state.elements.find((e) => e.id === id)?.name ?? id;
  const relLabel = (id: string) => {
    const r = state.relationships.find((x) => x.id === id);
    return r ? `${elName(r.sourceId)} → ${elName(r.destinationId)}` : id;
  };
  const nodeIds = new Set(diagram.nodes.map((n) => n.id));
  const edgeOf = (relId: string) => diagram.edges.find((e) => !e.derived && e.relationshipIds.includes(relId));
  const here = (t: ShownThread) => (t.target.type === "element" ? nodeIds.has(t.target.id) : t.target.type === "relationship" ? !!edgeOf(t.target.id) : false);
  const onThis = others.filter(here).filter((t) => passes(t, filter));
  // About a part the person's role does not show, or one that is gone: the server says no more than that (SEC-04), so it is no line to follow
  // and counts as nobody's "deleted object".
  const unseen = others.filter((t) => t.target.type === "hidden").filter((t) => passes(t, filter));
  const elsewhere = others.filter((t) => !here(t) && !t.missing && t.target.type !== "hidden").filter((t) => passes(t, filter));
  const gone = others.filter((t) => !here(t) && t.missing).filter((t) => passes(t, filter));
  // Without a reason (an older answer), a missing object counts as deleted.
  const goneDeleted = gone.filter((t) => t.missingIn !== "draft");
  const goneDraft = gone.filter((t) => t.missingIn === "draft");
  const mayDelete = (t: ShownThread) => c.canModerate || (!!c.me && c.me.toLowerCase() === t.author.toLowerCase());
  const deletable = goneDeleted.filter(mayDelete);
  const deleteAllDeleted = async () => {
    const yes = await confirmDialog({
      title: `Delete ${plural(deletable.length, "thread")}?`,
      message: `${plural(deletable.length, "comment thread")} about deleted objects will be removed for everyone.`,
      confirmLabel: "Delete",
      danger: true,
    });
    if (!yes) return;
    let done = 0;
    for (const t of deletable) if (await c.remove(t.id)) done++;
    const kept = goneDeleted.length - done;
    notify.success(`Deleted ${done}; ${kept} kept${kept ? " (written by others or not deleted)" : ""}`);
  };

  const aboutLink = (t: ShownThread): ReactNode => {
    if (t.target.type === "hidden") return null;
    const { type, id } = t.target;
    if (type === "element") {
      const label = elName(id);
      return (
        <p className="about">
          About{" "}
          <button className="link" onClick={() => (nodeIds.has(id) ? onSelect({ type: "node", id }) : onReveal(id))} data-testid={`about-${t.id}`}>
            {label}
          </button>
        </p>
      );
    }
    if (type === "relationship") {
      const e = edgeOf(id);
      return (
        <p className="about">
          About the connection{" "}
          <button className="link" onClick={() => (e ? onSelect({ type: "edge", id: e.id }) : onShowThread(t.id))} data-testid={`about-${t.id}`}>
            {relLabel(id)}
          </button>
        </p>
      );
    }
    const d = state.diagrams.find((x) => x.key === id);
    return (
      <p className="about">
        About the diagram{" "}
        <button className="link" onClick={() => onOpen(id)} data-testid={`about-${t.id}`}>
          {d?.title ?? id}
        </button>
      </p>
    );
  };
  const list = (items: ShownThread[], withAbout: boolean) => (
    <ul className="threads">
      {items.map((t) => (
        <ThreadView key={t.id} t={t} api={c} about={withAbout ? aboutLink(t) : undefined} />
      ))}
    </ul>
  );

  return (
    <div className="diagram-comments" data-testid="diagram-comments" ref={root}>
      <UnreadableFiles files={c.unreadable} noun="comment" testId="comments-unreadable" />
      <Discussion target={{ type: "diagram", id: diagram.key }} diagramKey={diagram.key} title="About this diagram" />
      <section className="discussion" aria-label="Comments on what this diagram shows">
        <h4>
          <Icon name="comment" size={13} /> On what it shows
        </h4>
        <div className="filters" role="group" aria-label="Show">
          {FILTERS.map(([f, label]) => (
            <button
              key={f}
              className={`chip${f === "idea" || f === "question" ? ` ck-${f}` : ""}${filter === f ? " on" : ""}`}
              aria-pressed={filter === f}
              onClick={() => setFilter(f)}
              data-testid={`comments-filter-${f}`}
            >
              {label}
            </button>
          ))}
        </div>
        {onThis.length > 0 ? (
          list(onThis, true)
        ) : (
          <p className="muted small">{filter === "open" ? "No open comments on the objects in this diagram. Right-click a box or a line and choose Comment…" : "Nothing here with this filter."}</p>
        )}
      </section>
      {elsewhere.length > 0 && (
        <section className="discussion" aria-label="Comments elsewhere in the model">
          <h4>Elsewhere in the model</h4>
          {list(elsewhere, true)}
        </section>
      )}
      {unseen.length > 0 && (
        <section className="discussion" aria-label={`Comments about ${HIDDEN_TARGET}`} data-testid="comments-unseen">
          <h4>Not shown to you</h4>
          <p className="muted small">Each of these is about {HIDDEN_TARGET}.</p>
          {list(unseen, false)}
        </section>
      )}
      {gone.length > 0 && (
        <section className="discussion" aria-label="Comments about things not in this version">
          <h4>Not in this version</h4>
          {goneDeleted.length > 0 && (
            <div data-testid="missing-deleted">
              <h5>Deleted ({goneDeleted.length})</h5>
              <p className="muted small">These are about objects that are deleted.</p>
              {deletable.length > 0 && (
                <button className="danger" onClick={() => void deleteAllDeleted()} data-testid="delete-missing-threads">
                  Delete all threads about deleted objects
                </button>
              )}
              {list(goneDeleted, false)}
            </div>
          )}
          {goneDraft.length > 0 && (
            <div data-testid="missing-draft">
              <h5>Still in main or a draft ({goneDraft.length})</h5>
              <p className="muted small">These are about objects that are not in the version shown, but are still in the main model or in an open draft.</p>
              {list(goneDraft, false)}
            </div>
          )}
        </section>
      )}
    </div>
  );
}

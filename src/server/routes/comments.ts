/**
 * Comment routes: comments, ideas and questions on elements, relationships and diagrams (REC-01).
 *
 * POST /api/comments, POST /api/comments/:id/replies and PATCH /api/comments/:id take `attachments` as an AttachmentChange
 * (`{add?, remove?}`, Wave 16a): on a new comment or reply only `add` does anything; PATCH changes the thread's own files,
 * which, like its wording, only its author or a holder of `comment.moderate` may do. Attaching a stored file also needs
 * `attach`; who attaches is the comment's author as the request names it (the signed-in person, else the name typed, else git's
 * user name), cleaned as every name on an attachment is (util.ts `cleanAttacher`: the author keeps the name as typed), and
 * when is set by the server (`ctx.attachOptions`).
 */

import type { Context, Hono } from "hono";
import { cleanAuthor, targetsIn } from "../../core/comments.js";
import { addsStoredFile, attachmentChange, ModelError } from "../../core/modelEdits.js";
import { cleanAttacher } from "../../core/util.js";
import type { CommentList, CommentTarget, CommentThread } from "../../shared/types.js";
import { decide, type Who } from "../auth.js";
import { HttpError, objBody, optStr, type Ctx } from "../routeContext.js";

/** May this person change or delete what `author` wrote? Their own, or anyone's with `comment.moderate` (sign-in off:
 *  everyone holds it). The caller checks `comment` itself (the route rule, or `decide` in the apply route). */
export function mayChangeComment(w: Who, author: string): boolean {
  return (!!w.user && w.user.name.toLowerCase() === author.toLowerCase()) || decide("comment.moderate", w, "main") === null;
}

/** Refuse (403) unless `mayChangeComment`; `what` words the refusal ("delete this comment"). */
export function needCommentOwner(w: Who, author: string, what: string): void {
  if (!mayChangeComment(w, author)) throw new HttpError(403, `Only ${author}, or someone who holds \`comment.moderate\`, can ${what}.`);
}

/** Whose name goes on a new comment: the signed-in user (a sent name is ignored), else the sent name, else git's. */
export function commentAuthor(ctx: Ctx, c: Context, sent: string | null): string {
  const { user } = ctx.who(c);
  return user ? user.name : cleanAuthor(sent ?? ctx.gitName());
}

/** Whether a target is in the main model or any open draft: one check per version, built on first use and kept for the request. */
export function inAnyVersion(ctx: Ctx): (t: CommentTarget) => boolean {
  let checks: ((t: CommentTarget) => boolean)[] | null = null;
  const versions = () => {
    ctx.project.reloadIfChanged();
    const out = [targetsIn(ctx.project.workspace)];
    for (const id of ctx.drafts.ids()) {
      try {
        const d = ctx.drafts.get(id);
        d.reloadIfChanged();
        out.push(targetsIn(d.workspace));
      } catch {
        /* a draft that cannot be read counts as not having it */
      }
    }
    return out;
  };
  return (t) => (checks ??= versions()).some((has) => has(t));
}

export function registerComments(app: Hono, ctx: Ctx): void {
  const { comments, ok, sel, who } = ctx;
  const authorOf = (c: Context, sent: string | null): string => commentAuthor(ctx, c, sent);

  /** The route rule has checked `comment`; this checks authorship or `comment.moderate`. */
  const needOwner = (c: Context, author: string, what: string) => needCommentOwner(who(c), author, what);

  /** A request's `attachments` (an AttachmentChange), checked; `attach` too when it adds a stored file. Who attached a file to
   *  a comment is the comment's author as this request names it (`authorOf`: with sign-in off, the name typed), cleaned by
   *  `cleanAttacher`: a typed name may hold a character the read check of an entry refuses, which would drop the entry. */
  const filesOf = (c: Context, v: unknown, author: string) => {
    if (v === undefined) return { change: undefined, opts: undefined };
    const change = attachmentChange(v);
    if (addsStoredFile(change)) ctx.needAttach(c);
    return { change, opts: { ...ctx.attachOptions(c), by: cleanAttacher(author) } };
  };

  /** The threads with `missing` set for the version shown (is what each one is about in it?), and with it `missingIn`:
   *  "draft" when the main model or an open draft has it, "deleted" when none does. The other versions are read only
   *  when some thread is missing. */
  const annotate = (threads: CommentThread[]): CommentThread[] => {
    const here = targetsIn(sel().src.workspace);
    const elsewhere = inAnyVersion(ctx);
    return threads.map((t) => (here(t.target) ? t : { ...t, missing: true, missingIn: elsewhere(t.target) ? "draft" : "deleted" }));
  };
  const one = (t: CommentThread) => annotate([t])[0]!;

  /** The threads, and (only when there are some) the thread files that could not be read. */
  app.get("/api/comments", (c) => {
    const out: CommentList = { threads: annotate(comments.list()) };
    const unreadable = comments.problems();
    if (unreadable.length) out.unreadable = unreadable;
    return c.json(out);
  });

  app.post("/api/comments", async (c) => {
    const b = await objBody(c);
    const author = authorOf(c, optStr(b, "author"));
    const files = filesOf(c, b.attachments, author);
    const thread = comments.add({ kind: b.kind, target: b.target, diagram: b.diagram, position: b.position, anchor: b.anchor, text: b.text, author, attachments: files.change }, files.opts);
    return c.json(one(thread));
  });

  app.post("/api/comments/:id/replies", async (c) => {
    const b = await objBody(c);
    const author = authorOf(c, optStr(b, "author"));
    const files = filesOf(c, b.attachments, author);
    return c.json(one(comments.reply(c.req.param("id"), { text: b.text, author, attachments: files.change }, files.opts)));
  });

  /** Resolve or reopen, or place or anchor a diagram note (anyone who can comment), or change the wording, kind or attached
   *  files (its author, or a holder of `comment.moderate`). */
  app.patch("/api/comments/:id", async (c) => {
    const b = await objBody(c);
    const files = filesOf(c, b.attachments, authorOf(c, optStr(b, "author")));
    const wording = b.text !== undefined || b.kind !== undefined || files.change !== undefined;
    if (b.status === undefined && !wording && b.position === undefined && b.anchor === undefined) throw new ModelError("Nothing to change: send status, text, kind, attachments, position or anchor.");
    if (b.status !== undefined && b.status !== "open" && b.status !== "resolved") throw new ModelError('The status must be "open" or "resolved".');
    const by = b.status !== undefined ? authorOf(c, optStr(b, "author")) : undefined;
    // Moving or anchoring a note is not an edit of its wording: anyone who may comment may place it.
    const t = comments.update(
      c.req.param("id"),
      { text: b.text, kind: b.kind, position: b.position, anchor: b.anchor, status: b.status, by, attachments: files.change },
      (t) => {
        if (wording) needOwner(c, t.author, "change this comment");
      },
      files.opts,
    );
    return c.json(one(t));
  });

  app.delete("/api/comments/:id", (c) => {
    comments.remove(c.req.param("id"), (t) => needOwner(c, t.author, "delete this comment"));
    return ok(c);
  });

  app.delete("/api/comments/:id/replies/:rid", (c) => {
    return c.json(one(comments.removeReply(c.req.param("id"), c.req.param("rid"), (_t, r) => needOwner(c, r.author, "delete this reply"))));
  });
}

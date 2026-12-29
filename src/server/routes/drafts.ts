/** Draft routes: create, edit, discard, the coding plan, update from main, and apply (with the offer to delete comment
 *  threads about objects the apply removes, REC-01, and the commit after it when the project is set to that, DRF-07).
 *
 *  A person whose role has a "Cannot see" list gets all of it as the version without the hidden parts has it (Wave 19, SEC-04). What they
 *  do is refused with PARTS_HIDDEN when it would touch one of those, and the messages about files on disk are kept from them (`forPerson`).
 *  An `:id` is the one their lists give (`draftIn`), which for a draft whose title they are not told is a stand-in. */

import type { Context, Hono } from "hono";
import { isObj } from "../../core/util.js";
import type { CodeSource } from "../../core/codeFiles.js";
import { closedCode, hideFolders } from "../../core/codeView.js";
import { ownFolderTest } from "../../assistant/fileGate.js";
import { MAX_THREADS, targetNamesIn, threadsAboutRemoved } from "../../core/comments.js";
import { ApplyConflict, ApplyStale, DraftLinked, RebaseConflict, type ApplyRecord, type BetweenTwo } from "../../core/drafts.js";
import { ModelError } from "../../core/modelEdits.js";
import type { Workspace } from "../../core/workspace.js";
import { NEEDS_WHOLE } from "../../shared/hidingWords.js";
import type { ApplyPreviewResponse, ApplyResponse, ApplyStaleFailure, ApplyThread, CommentThread, RebaseChoice, RebasePreview, RebaseSide, WhoToTell } from "../../shared/types.js";
import { decide, personOf } from "../auth.js";
import { body, HttpError, markSeen, needStr, objBody, optStr, strList, type Ctx } from "../routeContext.js";
import { mayChangeComment } from "./comments.js";
import { commitAhead, commitApplied, noCodeDuringGit } from "./commit.js";
import { consumersSeen } from "./contracts.js";

/** How much of a thread's text the apply offer shows. */
const OFFER_TEXT = 120;

/** The most choices one update from main takes, and the longest a choice's parts may be (`of` is a SHA-1 in hex). */
const MAX_CHOICES = 5000;
const MAX_CHOICE_KEY = 2000;
const MAX_CHOICE_OF = 40;
/** The longest `of` of a preview that an apply takes. */
const MAX_OF = 64;
const SIDES = ["draft", "main", "both"] as const satisfies readonly RebaseSide[];

const shortText = (v: unknown, max: number): v is string => typeof v === "string" && v !== "" && v.length <= max;

function choiceOf(v: unknown, i: number): RebaseChoice {
  const what = `choices[${i}]`;
  if (!isObj(v) || Object.keys(v).some((k) => k !== "key" && k !== "take" && k !== "of")) throw new HttpError(422, `${what} must be an object with only "key", "take" and "of".`);
  const { key, of } = v;
  const take = SIDES.find((s) => s === v.take);
  if (!shortText(key, MAX_CHOICE_KEY)) throw new HttpError(422, `${what}.key must be text of 1 to ${MAX_CHOICE_KEY} characters.`);
  if (!take) throw new HttpError(422, `${what}.take must be "draft", "main" or "both".`);
  if (!shortText(of, MAX_CHOICE_OF)) throw new HttpError(422, `${what}.of must be text of 1 to ${MAX_CHOICE_OF} characters.`);
  return { key, take, of };
}

/** The choices of an update from main: `{choices?}`, or no body at all. That no key is chosen twice is checked by rebase.ts. */
async function rebaseChoices(c: Context): Promise<RebaseChoice[]> {
  const b = (await body(c)) ?? {};
  if (!isObj(b) || Object.keys(b).some((k) => k !== "choices")) throw new HttpError(422, 'The request body must be a JSON object with only "choices".');
  const list = b.choices === undefined ? [] : b.choices;
  if (!Array.isArray(list) || list.length > MAX_CHOICES) throw new HttpError(422, `"choices" must be a list of at most ${MAX_CHOICES} choices: {key, take, of}.`);
  return list.map(choiceOf);
}

export function registerDrafts(app: Hono, ctx: Ctx): void {
  const { drafts, draftIn, disk, gitCodes, ok, comments } = ctx;

  /** What the last apply did, until it is taken. An apply is synchronous, so the route that made it takes its own. */
  let applied: ApplyRecord | null = null;
  drafts.afterApply.push((record) => {
    applied = record;
  });
  const takeApplied = (): ApplyRecord | null => {
    const record = applied;
    applied = null;
    return record;
  };

  /** What the request's person sees of the project; null: everything. */
  const sight = () => ctx.sel().sight;

  /** Who should hear of what a preview shows, as fields of its answer. */
  const told = (shown: BetweenTwo | null): WhoToTell => (shown ? consumersSeen(ctx, shown.before, shown.after, () => shown.code) : {});

  /**
   * Run a change of a draft for the request's person. The conflicts of one with a rule were worked out on what they see, so they may go to
   * them (`markSeen`); a message about a link in the draft's folder names a file there, which can be that of a hidden decision.
   */
  const forPerson = <T>(work: () => T): T => {
    try {
      return work();
    } catch (e) {
      if (!sight()) throw e;
      if (e instanceof ApplyConflict || e instanceof RebaseConflict) throw markSeen(e);
      throw e instanceof DraftLinked ? new ModelError(NEEDS_WHOLE) : e;
    }
  };

  /** Deleting a thread needs `comment` (the apply route's own rule is `draft.apply`), then authorship or `comment.moderate`.
   *  Null when this person may delete it, else why not. */
  const whyNotDelete = (c: Context, t: CommentThread): string | null => {
    const w = ctx.who(c);
    const refused = decide("comment", w, "main");
    if (refused) return refused;
    return mayChangeComment(w, t.author) ? null : `Only ${t.author}, or someone who holds \`comment.moderate\`, can delete this comment.`;
  };
  /** The threads about objects main has (`before`) and the apply's result (`after`) does not. */
  const offerFor = (before: Workspace, after: Workspace): CommentThread[] => threadsAboutRemoved(comments.list(), before, after);

  app.post("/api/drafts", async (c) => {
    const b = await objBody(c);
    // With sign-in, a draft is always credited to the signed-in user; a sent author is ignored, and so is one that an agent sends.
    const w = ctx.who(c);
    const author = personOf(w) ?? (w.agent ? null : (optStr(b, "author")?.trim() ?? null));
    if (author !== null && author.length > 80) throw new HttpError(422, '"author" can be at most 80 characters.');
    return c.json({ id: drafts.create(needStr(b, "title"), optStr(b, "description") ?? "", author, undefined, sight()) });
  });

  app.patch("/api/drafts/:id", async (c) => {
    const b = await objBody(c);
    drafts.update(
      draftIn(c.req.param("id")),
      {
        title: optStr(b, "title") ?? undefined,
        description: optStr(b, "description") ?? undefined,
        branch: optStr(b, "branch") ?? undefined,
        link: optStr(b, "link") ?? undefined,
      },
      sight(),
    );
    return ok(c);
  });

  app.delete("/api/drafts/:id", (c) => {
    drafts.remove(draftIn(c.req.param("id")), sight());
    return ok(c);
  });

  /**
   * The draft's coding plan. ?against=disk (the code folder) or ref:<branch> checks progress, in the code as every reader of
   * code sees it: without the project's own folders (`hideFolders`), so a code path into them reads as missing, and for a person with a
   * rule without the files that are closed to them (`closedCode`).
   */
  const planTarget = (id: string, against: string | undefined): CodeSource | null => {
    if (!against || against === "none") return null;
    let code: CodeSource;
    if (against === "disk") code = disk;
    else if (against.startsWith("ref:")) code = gitCodes.at(against.slice(4));
    else throw new HttpError(422, 'Check against "disk" or "ref:<branch>".');
    if (sight()) return closedCode(ctx.project, code, () => ctx.viewOf(drafts.get(id), drafts.base(id))!.hidden);
    return hideFolders(code, ownFolderTest(ctx.project, code));
  };
  app.get("/api/drafts/:id/plan", (c) => {
    const id = draftIn(c.req.param("id"));
    return c.json(drafts.plan(id, planTarget(id, c.req.query("against")), sight()));
  });

  // Update the draft from main. The preview only computes; an update with something still open is a 409 with the rows (app.ts).
  app.post("/api/drafts/:id/rebase-preview", async (c) => {
    const { preview, shown } = drafts.rebasePreviewWithResult(draftIn(c.req.param("id")), await rebaseChoices(c), sight());
    return c.json({ ...preview, ...told(shown) } satisfies RebasePreview);
  });
  app.post("/api/drafts/:id/rebase", async (c) => {
    const choices = await rebaseChoices(c);
    return c.json(forPerson(() => drafts.rebase(draftIn(c.req.param("id")), choices, sight())));
  });

  // ?code=0 / {"code": false}: apply the model changes only, not the planned code edits.
  const codeFlag = (v: unknown) => !(v === false || v === "0" || v === "false");
  app.get("/api/drafts/:id/apply-preview", (c) => {
    const code = codeFlag(c.req.query("code"));
    const { preview, before, after, shown } = drafts.previewWithResult(draftIn(c.req.param("id")), { code, sight: sight() });
    // A merge with conflicts is not applied, so it removes nothing yet.
    const offered = after ? offerFor(before.workspace, after.workspace) : [];
    const nameOf = targetNamesIn(before.workspace);
    const threads: ApplyThread[] = offered.map((t) => ({
      id: t.id,
      kind: t.kind,
      target: { type: t.target.type, id: t.target.id },
      targetName: nameOf(t.target),
      author: t.author,
      text: t.text.slice(0, OFFER_TEXT),
      mayDelete: whyNotDelete(c, t) === null,
    }));
    const commit = commitAhead(ctx, c, code && preview.code.length > 0);
    return c.json({ ...preview, ...told(shown), threads, ...(commit ? { commit } : {}) } satisfies ApplyPreviewResponse);
  });

  /**
   * Apply. `deleteThreads`: threads to delete with it. Each is deleted only when it is about an object main had before
   * this apply and does not have after it (the offer, computed again against the result), and the person may delete it
   * (`whyNotDelete`). Anything else, and a delete that fails, is listed in `threadsKept` with why; it never undoes the
   * apply. Undoing the apply brings the deleted ones back (DRF-01).
   * One that writes code files is refused (409) while dp runs git there.
   * `of`: the preview's. When the draft or main changed since that preview, whoever changed them, nothing is applied (409 with `stale`).
   * `commit`: with "commit when a draft is applied" on, what became of the commit of exactly what the apply wrote (DRF-07).
   */
  app.post("/api/drafts/:id/apply", async (c) => {
    const b = await body(c);
    const sent = isObj(b) && b.deleteThreads !== undefined ? strList(b.deleteThreads, '"deleteThreads"') : [];
    if (sent.length > MAX_THREADS) throw new HttpError(422, `"deleteThreads" can name at most ${MAX_THREADS} threads.`);
    const of = isObj(b) ? b.of : undefined;
    if (of !== undefined && !shortText(of, MAX_OF)) throw new HttpError(422, `"of" must be the text of 1 to ${MAX_OF} characters that the preview gave.`);
    const id = draftIn(c.req.param("id"));
    const code = codeFlag(isObj(b) ? b.code : undefined);
    if (code && (sight() ? drafts.info(id, sight()).plannedFiles : drafts.codePlan(id).files().size)) noCodeDuringGit(ctx, "apply");
    takeApplied();
    let outcome: Omit<ApplyResponse, "ok">;
    try {
      outcome = forPerson(() =>
        drafts.applyAndReport(id, {
          code,
          sight: sight(),
          of,
          threads: {
            store: comments,
            wanted: [...new Set(sent)],
            whyNot: (before, after) => {
              const all = new Map(comments.list().map((t) => [t.id, t]));
              const offered = new Set(offerFor(before, after).map((t) => t.id));
              return (id) => {
                const t = all.get(id);
                // One about something they cannot see reads as one that was never there.
                if (!t && !sight()) return "That comment no longer exists.";
                return t && offered.has(id) ? whyNotDelete(c, t) : "It is not about an object this apply removed.";
              };
            },
          },
        }),
      );
    } catch (e) {
      if (e instanceof ApplyStale) return c.json({ detail: e.message, stale: true } satisfies ApplyStaleFailure, 409);
      throw e;
    }
    const record = takeApplied();
    // The apply is done and stands, whatever becomes of its commit.
    const commit = record ? await commitApplied(ctx, c, record) : undefined;
    // `kept` and `held`: an import draft with items not accepted stays, with those items (COD-02).
    return c.json({ ok: true, ...outcome, ...(commit ? { commit } : {}) } satisfies ApplyResponse);
  });
}

/** Draft routes: create, edit, discard, the coding plan, update from main, and apply (with the offer to delete comment
 *  threads about objects the apply removes, REC-01, and the commit after it when the project is set to that, DRF-07). */

import type { Context, Hono } from "hono";
import { isObj } from "../../core/util.js";
import type { CodeSource } from "../../core/codeFiles.js";
import { hideFolders } from "../../core/codeView.js";
import { ownFolderTest } from "../../assistant/fileGate.js";
import { MAX_THREADS, targetNamesIn, threadsAboutRemoved } from "../../core/comments.js";
import type { ApplyRecord } from "../../core/drafts.js";
import type { Workspace } from "../../core/workspace.js";
import type { ApplyPreviewResponse, ApplyResponse, ApplyThread, CommentThread, RebaseChoice, RebaseSide } from "../../shared/types.js";
import { decide } from "../auth.js";
import { body, HttpError, needStr, objBody, optStr, strList, type Ctx } from "../routeContext.js";
import { mayChangeComment } from "./comments.js";
import { commitAhead, commitApplied, noCodeDuringGit } from "./commit.js";

/** How much of a thread's text the apply offer shows. */
const OFFER_TEXT = 120;

/** The most choices one update from main takes, and the longest a choice's parts may be (`of` is a SHA-1 in hex). */
const MAX_CHOICES = 5000;
const MAX_CHOICE_KEY = 2000;
const MAX_CHOICE_OF = 40;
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
  const { drafts, disk, gitCodes, ok, comments } = ctx;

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
    // With sign-in, a draft is always credited to the signed-in user; a sent author is ignored.
    const user = ctx.who(c).user;
    const author = user ? user.name : (optStr(b, "author")?.trim() ?? null);
    if (author !== null && author.length > 80) throw new HttpError(422, '"author" can be at most 80 characters.');
    return c.json({ id: drafts.create(needStr(b, "title"), optStr(b, "description") ?? "", author) });
  });

  app.patch("/api/drafts/:id", async (c) => {
    const b = await objBody(c);
    drafts.update(c.req.param("id"), {
      title: optStr(b, "title") ?? undefined,
      description: optStr(b, "description") ?? undefined,
      branch: optStr(b, "branch") ?? undefined,
      link: optStr(b, "link") ?? undefined,
    });
    return ok(c);
  });

  app.delete("/api/drafts/:id", (c) => {
    drafts.remove(c.req.param("id"));
    return ok(c);
  });

  /**
   * The draft's coding plan. ?against=disk (the code folder) or ref:<branch> checks progress, in the code as every reader of
   * code sees it: without the project's own folders (`hideFolders`), so a code path into them reads as missing.
   */
  const planTarget = (against: string | undefined): CodeSource | null => {
    if (!against || against === "none") return null;
    let code: CodeSource;
    if (against === "disk") code = disk;
    else if (against.startsWith("ref:")) code = gitCodes.at(against.slice(4));
    else throw new HttpError(422, 'Check against "disk" or "ref:<branch>".');
    return hideFolders(code, ownFolderTest(ctx.project, code));
  };
  app.get("/api/drafts/:id/plan", (c) => c.json(drafts.plan(c.req.param("id"), planTarget(c.req.query("against")))));

  // Update the draft from main. The preview only computes; an update with something still open is a 409 with the rows (app.ts).
  app.post("/api/drafts/:id/rebase-preview", async (c) => c.json(drafts.rebasePreview(c.req.param("id"), await rebaseChoices(c))));
  app.post("/api/drafts/:id/rebase", async (c) => c.json(drafts.rebase(c.req.param("id"), await rebaseChoices(c))));

  // ?code=0 / {"code": false}: apply the model changes only, not the planned code edits.
  const codeFlag = (v: unknown) => !(v === false || v === "0" || v === "false");
  app.get("/api/drafts/:id/apply-preview", (c) => {
    const code = codeFlag(c.req.query("code"));
    const { preview, merged } = drafts.previewWithResult(c.req.param("id"), { code });
    // A merge with conflicts is not applied, so it removes nothing yet.
    const offered = merged ? offerFor(ctx.project.workspace, merged.workspace) : [];
    const nameOf = targetNamesIn(ctx.project.workspace);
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
    return c.json({ ...preview, threads, ...(commit ? { commit } : {}) } satisfies ApplyPreviewResponse);
  });

  /**
   * Apply. `deleteThreads`: threads to delete with it. Each is deleted only when it is about an object main had before
   * this apply and does not have after it (the offer, computed again against the result), and the person may delete it
   * (`whyNotDelete`). Anything else, and a delete that fails, is listed in `threadsKept` with why; it never undoes the
   * apply. Undoing the apply brings the deleted ones back (DRF-01).
   * One that writes code files is refused (409) while dp runs git there.
   * `commit`: with "commit when a draft is applied" on, what became of the commit of exactly what the apply wrote (DRF-07).
   */
  app.post("/api/drafts/:id/apply", async (c) => {
    const b = await body(c);
    const sent = isObj(b) && b.deleteThreads !== undefined ? strList(b.deleteThreads, '"deleteThreads"') : [];
    if (sent.length > MAX_THREADS) throw new HttpError(422, `"deleteThreads" can name at most ${MAX_THREADS} threads.`);
    const id = c.req.param("id");
    const code = codeFlag(isObj(b) ? b.code : undefined);
    if (code && drafts.codePlan(id).files().size) noCodeDuringGit(ctx, "apply");
    takeApplied();
    const outcome = drafts.applyAndReport(id, {
      code,
      threads: {
        store: comments,
        wanted: [...new Set(sent)],
        whyNot: (before, after) => {
          const all = new Map(comments.list().map((t) => [t.id, t]));
          const offered = new Set(offerFor(before, after).map((t) => t.id));
          return (id) => {
            const t = all.get(id);
            return !t ? "That comment no longer exists." : !offered.has(id) ? "It is not about an object this apply removed." : whyNotDelete(c, t);
          };
        },
      },
    });
    const record = takeApplied();
    // The apply is done and stands, whatever becomes of its commit.
    const commit = record ? await commitApplied(ctx, c, record) : undefined;
    // `kept` and `held`: an import draft with items not accepted stays, with those items (COD-02).
    return c.json({ ok: true, ...outcome, ...(commit ? { commit } : {}) } satisfies ApplyResponse);
  });
}

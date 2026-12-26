/**
 * Committing the project's model folder (DRF-07, Wave 17a), over core/gitCommit.ts.
 *
 *   GET  /api/commit                                 CommitState: what a commit would hold now, or why there can be none
 *   POST /api/commit            {of, title, why}     CommitAnswer
 *   PUT  /api/commit/on-apply   {on}                 commit each time a draft is applied (`.dp/commit.json`)
 *   POST /api/commit/programs   {hash, elsewhere?}   GitPrograms: accept the programs that the repository names
 *
 * It is main's folder that is committed, so a request that shows a draft may commit too. One that shows a git version may not: nobody
 * should commit what they do not see.
 *
 * The last route says that programs may run on this computer. It takes a person with `hub.admin` in a browser on the computer that runs
 * dp, on a server that answers this computer alone (AppOptions `localAdmin`), and a header that a page on another site cannot send.
 */

import path from "node:path";
import type { Context, Hono } from "hono";
import type { ApplyRecord } from "../../core/drafts.js";
import { WHY_MAX } from "../../core/commitMessage.js";
import { commitsOnApply, setCommitsOnApply } from "../../core/commitSetting.js";
import { commitModel, commitOutlook, commitOverview, commitState, type CommitAsk } from "../../core/gitCommit.js";
import { gitPlace, isRefused, refuse } from "../../core/gitPlace.js";
import { acceptPrograms, programsOf, withOk } from "../../core/gitPrograms.js";
import { logError } from "../../core/logContext.js";
import { redactText } from "../../assistant/redact.js";
import type { ApplyPreviewResponse, CommitAnswer, CommitRefusal, CommitState, GitPrograms } from "../../shared/types.js";
import { decide } from "../auth.js";
import { fromThisMachine } from "../openLocal.js";
import { HttpError, needStr, objBody, type Ctx } from "../routeContext.js";

/** The header the accept request must carry with the value "1": a page on another site cannot send it (as X-DP-Open, openLocal.ts). */
export const LOCAL_HEADER = "X-DP-Local";
const NOT_HERE = "The programs of a repository are accepted in a browser on the computer that runs dp, while dp serve answers that computer alone, or there with `dp commit --accept-programs`.";

/** A title longer than this is no title. The message cuts it to one line of 72 characters. */
const TITLE_MAX = 500;

const GIT_VERSION = refuse("git-version", "You are looking at a version from git. Go back to the main model, then commit.");

/** Refused before git was started, by what the person can do about it: look again (409), or something else first (422). A commit that git or a hook refused is an answer (200). */
const STATUS: Readonly<Record<CommitRefusal, 200 | 409 | 422>> = {
  "no-git": 422,
  "no-repository": 422,
  outside: 422,
  "in-progress": 422,
  detached: 422,
  locked: 422,
  identity: 422,
  "read-only": 422,
  "git-version": 422,
  ignored: 422,
  "too-large": 422,
  nothing: 422,
  programs: 409,
  busy: 409,
  changed: 409,
  hook: 200,
  timeout: 200,
  failed: 200,
};

/** Whether the request was made on the computer that runs dp, to a server that answers no other. */
const madeHere = (ctx: Ctx, c: Context): boolean => ctx.localAdmin && fromThisMachine(c);
const mayCommit = (ctx: Ctx, c: Context): boolean => decide("commit", ctx.who(c), "main") === null;

function askOf(ctx: Ctx, c: Context): CommitAsk {
  const who = ctx.who(c);
  const here = madeHere(ctx, c);
  return {
    main: ctx.project,
    name: ctx.projectId ?? path.basename(ctx.project.root),
    person: who.user?.name ?? null,
    here,
    canAccept: here && decide("hub.admin", who, "main") === null,
    mask: (text) => {
      const r = redactText(text);
      return r.failed ? null : r.text;
    },
  };
}

/** For the apply preview: what the commit after the apply would do. Undefined: dp makes none. */
export function commitAhead(ctx: Ctx, c: Context): ApplyPreviewResponse["commit"] {
  return !ctx.readOnly && commitsOnApply(ctx.project.root) ? commitOutlook(askOf(ctx, c)) : undefined;
}

/** Commit what an apply wrote, when the project is set to that. Never throws: the apply is done. Undefined: no commit was to be made, or nothing was left to commit. */
export async function commitApplied(ctx: Ctx, c: Context, { draft, files }: ApplyRecord): Promise<CommitAnswer | undefined> {
  try {
    if (!commitsOnApply(ctx.project.root)) return undefined;
    const answer = await commitModel(askOf(ctx, c), { text: { title: draft.title, why: draft.description }, apply: { draft: draft.id, files } });
    if (answer.ok) return answer;
    if (answer.code === "nothing") return undefined;
    // What a hook printed is for people who may commit. The setting is the project's, so anyone who applies causes the commit.
    return mayCommit(ctx, c) ? answer : { ok: false, code: answer.code, reason: answer.reason };
  } catch (e) {
    logError("The commit after an apply failed; the apply itself is done:", e);
    return { ok: false, code: "failed", reason: "dp could not commit. Its log says why." };
  }
}

export function registerCommit(app: Hono, ctx: Ctx): void {
  const { root } = ctx.project;

  app.get("/api/commit", (c) => {
    const reduced = (): CommitState => ({ can: false, refused: null, ...commitOverview(root) });
    if (!mayCommit(ctx, c)) return c.json(reduced());
    if (ctx.sel().ref.startsWith("ref:")) return c.json({ ...reduced(), can: true, refused: GIT_VERSION, onApply: commitsOnApply(root) } satisfies CommitState);
    return c.json(commitState(askOf(ctx, c)));
  });

  app.post("/api/commit", async (c) => {
    const b = await objBody(c);
    for (const k of Object.keys(b)) if (k !== "of" && k !== "title" && k !== "why") throw new HttpError(422, `"${k}" is not a field of this request.`);
    const [of, title, why] = [needStr(b, "of"), needStr(b, "title"), needStr(b, "why")];
    if (!title.trim()) throw new HttpError(422, "Write a title for the commit.");
    if ([...title].length > TITLE_MAX) throw new HttpError(422, `The title can be at most ${TITLE_MAX} characters.`);
    if ([...why].length > WHY_MAX) throw new HttpError(422, `The text after "Why" can be at most ${WHY_MAX.toLocaleString("en")} characters.`);
    if (ctx.sel().ref.startsWith("ref:")) return c.json({ detail: GIT_VERSION.reason, code: GIT_VERSION.code }, 422);
    const answer = await commitModel(askOf(ctx, c), { text: { title, why }, of });
    const status = answer.ok ? 200 : STATUS[answer.code];
    return !answer.ok && status !== 200 ? c.json({ detail: answer.reason, code: answer.code }, status) : c.json(answer satisfies CommitAnswer);
  });

  app.put("/api/commit/on-apply", async (c) => {
    const { on } = await objBody(c);
    if (typeof on !== "boolean") throw new HttpError(422, '"on" must be true or false.');
    setCommitsOnApply(root, on);
    return ctx.ok(c);
  });

  app.post("/api/commit/programs", async (c) => {
    if (!madeHere(ctx, c)) throw new HttpError(403, NOT_HERE);
    if (c.req.header(LOCAL_HEADER) !== "1") throw new HttpError(403, `Accepting programs needs the header ${LOCAL_HEADER}: 1, which a page on another site cannot send.`);
    const b = await objBody(c);
    const hash = needStr(b, "hash");
    if (b.elsewhere !== undefined && typeof b.elsewhere !== "boolean") throw new HttpError(422, '"elsewhere" must be true or false.');
    const ask = askOf(ctx, c);
    const place = gitPlace(root);
    if (isRefused(place)) return c.json({ detail: place.reason, code: place.code }, 422);
    const now = programsOf(place, ask.mask);
    if (now && isRefused(now)) return c.json({ detail: now.reason, code: now.code }, 422);
    if (now?.hash !== hash) return c.json({ detail: "The programs of this repository are not the ones you were shown any more. Look at them again.", code: "changed" }, 409);
    acceptPrograms(place, hash, b.elsewhere === true);
    return c.json(withOk(place, now, ask.canAccept) satisfies GitPrograms);
  });
}

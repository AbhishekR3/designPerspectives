/**
 * Committing the project's model folder (DRF-07, Wave 17a), over core/gitCommit.ts.
 *
 *   GET  /api/commit                                 CommitState: what a commit would hold now, or why there can be none
 *   POST /api/commit            {of, title, why}     CommitAnswer
 *   PUT  /api/commit/on-apply   {on}                 commit each time a draft is applied (`.dp/commit.json`, counted on this computer only)
 *   POST /api/commit/programs   {hash, elsewhere?}   GitPrograms: accept the programs that the repository names
 *
 * It is main's folder that is committed, so a request that shows a draft may commit too. One that shows a git version may not: nobody
 * should commit what they do not see.
 *
 * The last route says that programs may run on this computer. It takes a person with `hub.admin` in a browser on the computer that runs
 * dp, on a server that answers this computer alone (AppOptions `localAdmin`), and a header that a page on another site cannot send. An
 * OK given for commits made here only counts for the same people: a connection from this computer alone can be anybody's, through a
 * tunnel or another account.
 *
 * What an apply says of its commit goes to whoever applied. A person without `commit` gets numbers and reasons, and no name of a file
 * outside `architecture/` and `.git`: a reason may name one in there, and they may read `architecture/` anyway. A person whose role has a
 * "Cannot see" list may not: the commit holds the whole model folder, so they get to know that it was made or not, and no more (Wave 19).
 */

import path from "node:path";
import type { Context, Hono } from "hono";
import type { ApplyRecord } from "../../core/drafts.js";
import { WHY_MAX } from "../../core/commitMessage.js";
import { commitsOnApply, setCommitsOnApply } from "../../core/commitSetting.js";
import { commitModel, commitOutlook, commitOverview, commitState, commitUnlessDone, settingSaid, type CommitAsk } from "../../core/gitCommit.js";
import { gitPlace, isRefused, refuse, repositoryOf } from "../../core/gitPlace.js";
import { acceptPrograms, programsOf, withOk } from "../../core/gitPrograms.js";
import { gitRunsIn } from "../../core/gitWriteRun.js";
import { logError } from "../../core/logContext.js";
import type { StepWay } from "../../core/project.js";
import { redactText } from "../../assistant/redact.js";
import type { ApplyPreviewResponse, CommitAnswer, CommitRefusal, CommitState, GitPrograms } from "../../shared/types.js";
import { decide } from "../auth.js";
import { fromThisMachine } from "../openLocal.js";
import { HttpError, needStr, objBody, type Ctx } from "../routeContext.js";

/** The header the accept request must carry with the value "1": a page on another site cannot send it (as X-DP-Open, openLocal.ts). */
export const LOCAL_HEADER = "X-DP-Local";
const NOT_HERE = "The programs of a repository are accepted in a browser on the computer that runs dP, while dp serve answers that computer alone, or there with `dp commit --accept-programs`.";

/** A title longer than this is no title. The message cuts it to one line of 72 characters. */
const TITLE_MAX = 500;

/** What a person who does not see the whole project is told of a commit that is not made, before an apply and after it. */
const NO_COMMIT_AHEAD = "the project cannot be committed now. Someone who can see the whole project can find out why.";
const NO_COMMIT = "Someone who can see the whole project can find out why.";
const COMMIT_UNCLEAR = "dP cannot tell whether it is committed. Someone who can see the whole project can find out.";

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
  unclear: 200,
  failed: 200,
};

/** Whether the request was made on the computer that runs dp, to a server that answers no other. */
const madeHere = (ctx: Ctx, c: Context): boolean => ctx.localAdmin && fromThisMachine(c);
const mayCommit = (ctx: Ctx, c: Context): boolean => decide("commit", ctx.who(c), "main") === null;

function askOf(ctx: Ctx, c: Context): CommitAsk {
  const who = ctx.who(c);
  const here = madeHere(ctx, c) && decide("hub.admin", who, "main") === null;
  return {
    main: ctx.project,
    name: ctx.projectId ?? path.basename(ctx.project.root),
    person: who.user?.name ?? null,
    here,
    canAccept: here,
    mask: (text) => {
      const r = redactText(text);
      return r.failed ? null : r.text;
    },
  };
}

/** For the apply preview: what the commit after the apply would do. `writesCode`: the apply writes code files. Undefined: dp makes none. */
export function commitAhead(ctx: Ctx, c: Context, writesCode: boolean): ApplyPreviewResponse["commit"] {
  if (ctx.readOnly || !commitsOnApply(ctx.project.root)) return undefined;
  const { branch, refused: why, starts } = commitOutlook(askOf(ctx, c));
  const refused = why !== null && ctx.sel().sight ? NO_COMMIT_AHEAD : why;
  return { branch, refused, ...(starts && writesCode ? { runsCode: true } : {}) };
}

/** Refuse to write code files (an apply, or undoing or redoing one) while dp runs git there: a hook that somebody accepted could start a file that was just written. */
export function noCodeDuringGit(ctx: Ctx, by: "apply" | StepWay): void {
  if ([ctx.project.root, ctx.project.codeRoot].some((dir) => dir !== null && gitRunsIn(repositoryOf(dir)))) {
    const [what, not] = by === "apply" ? ["draft", "applied"] : [by, "changed"];
    throw new HttpError(409, `dP is running git in this repository at the moment, and this ${what} writes code files that a hook may be using. Nothing was ${not}. Try again when that has ended.`);
  }
}

/** The same answer without the lists of files, which can name any file of the repository, and without what a hook printed. */
function withoutNames(answer: CommitAnswer): CommitAnswer {
  if (!answer.ok) return { ok: false, code: answer.code, reason: answer.reason };
  const { sha, subject, branch, files, besideTotal, missingTotal, unsure, problem } = answer.commit;
  return {
    ok: true,
    commit: { sha, subject, branch, files, beside: [], besideTotal, ...(missingTotal ? { missingTotal } : {}), ...(unsure ? { unsure } : {}), ...(problem ? { problem } : {}) },
  };
}

/** The same for a person who does not see the whole project: whether the commit was made, and where. How many files are in it, and what went wrong, can be about a part they cannot see. */
function onlyWhether(answer: CommitAnswer): CommitAnswer {
  if (!answer.ok) return { ok: false, code: answer.code, reason: answer.code === "unclear" ? COMMIT_UNCLEAR : NO_COMMIT };
  const { sha, branch } = answer.commit;
  return { ok: true, commit: { sha, subject: "", branch, files: null, beside: [], besideTotal: 0, partial: true } };
}

/** Commit what an apply wrote, when the project is set to that. Never throws: the apply is done. Undefined: no commit was to be made, or git has it all already. */
export async function commitApplied(ctx: Ctx, c: Context, { draft, files }: ApplyRecord): Promise<CommitAnswer | undefined> {
  try {
    if (!commitsOnApply(ctx.project.root)) return undefined;
    const answer = await commitUnlessDone(askOf(ctx, c), { text: { title: draft.title, why: draft.description }, apply: { draft: draft.id, files } });
    if (answer === null) return undefined;
    if (ctx.sel().sight) return onlyWhether(answer);
    // The setting is the project's, so anyone who applies causes the commit.
    return mayCommit(ctx, c) ? answer : withoutNames(answer);
  } catch (e) {
    logError("The commit after an apply failed; the apply itself is done:", e);
    return { ok: false, code: "failed", reason: "dP could not commit. Its log says why." };
  }
}

export function registerCommit(app: Hono, ctx: Ctx): void {
  const { root } = ctx.project;

  app.get("/api/commit", (c) => {
    const reduced = (): CommitState => ({ can: false, refused: null, ...commitOverview(root) });
    if (!mayCommit(ctx, c)) return c.json(reduced());
    if (ctx.sel().ref.startsWith("ref:")) return c.json({ ...reduced(), can: true, refused: GIT_VERSION, ...settingSaid(root) } satisfies CommitState);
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

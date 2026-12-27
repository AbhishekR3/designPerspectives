/**
 * The notices route (REC-01, CAN-11, Wave 34): `GET /api/notices`, what changed for the request's person in this project
 * (core/notices.ts). It reads the main model and the project's stores, whatever version the request selects, and writes
 * nothing: the browser keeps what it has seen, and the server never records who read what. The home page's
 * `GET /api/home/notices` (routes/hub.ts) reads its query and its names with the same two helpers.
 *
 *   ?since=<time>  leave out the events at or before it: UTC, as the server writes it (2026-12-21T09:30:00.000Z)
 *   ?me=<name>     with sign-in off, the name the person types on comments; ignored with sign-in on
 *
 * A GET, so it has no ROUTE_RULES entry; the request log names the route's pattern, never a query value (`me` is a name).
 *
 * A person whose role has a "Cannot see" list gets the notices, and their number, of what they see of the project (`noticeStores`, Wave 19).
 */

import type { Context, Hono } from "hono";
import { projectCodeGate } from "../../assistant/fileGate.js";
import { cleanAuthor } from "../../core/comments.js";
import { wrongIds } from "../../core/checklist.js";
import { contractNews } from "../../core/contractNews.js";
import { projectNotices, type ProjectNoticeOptions } from "../../core/notices.js";
import { SeenPlaces } from "../../core/seenPlaces.js";
import type { Sight } from "../../core/visibleModel.js";
import type { NoticeList } from "../../shared/types.js";
import { itemsFor } from "../checklistRequest.js";
import { HttpError, type Ctx } from "../routeContext.js";

/** The longest `since` taken, in characters. */
const SINCE_MAX = 40;
/** A UTC time: date, time to the second, at most nine digits of a second, and the Z. */
const SINCE_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,9})?Z$/;
const SINCE_EXPECTED = '"since" must be a UTC date and time such as 2026-12-21T09:30:00.000Z.';

/** The query of both notices routes, checked. */
export interface NoticeQuery {
  /** Leave out the events at or before this time (ms); null: keep them all. */
  since: number | null;
  /** The typed comment name (`cleanAuthor`), or null when none was sent or it is only white space. */
  me: string | null;
}

/**
 * Read `since` and `me`. `since` must be a real UTC time written as the server writes times: 422 otherwise, also for a date
 * that does not exist (2026-02-30), which `Date.parse` would move to another day. `me` is cleaned as a comment's author name
 * is (`cleanAuthor`: 422 over AUTHOR_MAX characters); one that is empty after trimming counts as not sent. `signedIn`: the
 * person's name is the signed-in one, so `me` is not read at all (not even checked).
 */
export function noticeQuery(c: Context, signedIn: boolean): NoticeQuery {
  const s = c.req.query("since");
  let since: number | null = null;
  if (s !== undefined) {
    const ms = s.length <= SINCE_MAX && SINCE_RE.test(s) ? Date.parse(s) : Number.NaN;
    // The date and the time read back as written: no day or hour moved over into the next.
    if (!Number.isFinite(ms) || new Date(ms).toISOString().slice(0, 19) !== s.slice(0, 19)) throw new HttpError(422, SINCE_EXPECTED);
    since = ms;
  }
  const m = signedIn ? undefined : c.req.query("me");
  return { since, me: m === undefined || !m.trim() ? null : cleanAuthor(m) };
}

/**
 * The names a person signed out writes comments under, whose own comments are not news to them: the name they type (`me`)
 * and git's user name in the project's folder, or "Anonymous" when there is neither. That is how a new comment is credited
 * with sign-in off (routes/comments.ts `authorOf`: the name sent, else git's, cleaned by `cleanAuthor`). Each name once,
 * whatever its case. With sign-in on the names are the signed-in name alone (the callers' part).
 */
export function signedOutNames(me: string | null, gitName: string | null): string[] {
  const out: string[] = [];
  let git: string | null = null;
  try {
    git = gitName === null ? null : cleanAuthor(gitName);
  } catch {
    /* git's name is longer than a comment's author can be: no comment was written under it */
  }
  for (const n of [me, git]) {
    if (n !== null && !out.some((x) => x.toLowerCase() === n.toLowerCase())) out.push(n);
  }
  return out.length ? out : ["Anonymous"];
}

/** What the notices of a project are made from: its stores or, for a person with a rule there, what they see of them. `person`: the signed-in name. */
export function noticeStores(x: Ctx, sight: Sight | null, person: string | null): Omit<ProjectNoticeOptions, "me" | "signedIn" | "since" | "now"> {
  const { project, drafts, comments } = x;
  const all = x.checklist.list();
  const code = () => projectCodeGate(project);
  if (!sight) return { project, drafts, comments, checklist: all, contracts: () => contractNews(project, code) };
  const places = new SeenPlaces(sight, project, drafts);
  const contracts = () => contractNews(project, code, { sight, hidden: () => places.main.hidden });
  return { project, drafts, comments, places, contracts, checklist: itemsFor(x, places, all, person), wrong: wrongIds(all) };
}

export function registerNotices(app: Hono, ctx: Ctx): void {
  app.get("/api/notices", (c) => {
    const user = ctx.who(c).user;
    const q = noticeQuery(c, !!user);
    const now = ctx.now();
    // Main, whatever version the request selects (a draft's decisions and checklist never count).
    ctx.project.reloadIfChanged();
    const r = projectNotices({
      ...noticeStores(ctx, ctx.sel().sight, user?.name ?? null),
      me: user ? [user.name] : signedOutNames(q.me, ctx.gitName()),
      signedIn: !!user,
      since: q.since,
      now,
    });
    return c.json({ now: new Date(now).toISOString(), scope: ctx.noticeScope, notices: r.notices, total: r.total } satisfies NoticeList);
  });
}

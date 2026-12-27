/**
 * Pushing the project's commits to its remote (DRF-07, Wave 17c), over core/gitPush.ts and core/gitRemote.ts.
 *
 *   GET  /api/push                                PushState: where the commits go and how many are not there; asks nobody
 *   POST /api/push/look                           PushLook: asks the remote what a push would send now (also "Test connection")
 *   POST /api/push          {of}                  PushAnswer
 *   PUT  /api/push/remote   {address}             PushState: propose an address for the remote
 *   POST /api/push/accept   {address, credential} PushState: this address may be pushed to from here, with this saved token
 *
 * The programs that the repository names are accepted with `POST /api/commit/programs` (routes/commit.ts): one OK holds for both.
 *
 * It is the repository of main's folder that is pushed, so a request that shows a draft may push too, and one that shows a git version may
 * not, as with a commit. A push sends everything that the repository holds: in a hub that can be more projects, and the hub's own folder.
 * Then this person needs the right for all of them. A reason names no project that they may not open.
 *
 * Whoever may read the project sees the branch and how many commits wait. The address, and what else says where the commits go, is for
 * people who may push or accept.
 */

import type { Context, Hono } from "hono";
import { refuse } from "../../core/gitPlace.js";
import { lookAtRemote, pushCommits, pushState, type Around, type PushAsk } from "../../core/gitPush.js";
import { CREDENTIALS_NOT_READ } from "../../core/credentials.js";
import { acceptRemote, proposeRemote } from "../../core/gitRemote.js";
import { logError } from "../../core/logContext.js";
import { redactText } from "../../assistant/redact.js";
import type { PushAnswer, PushLook, PushRefusal, PushState } from "../../shared/types.js";
import { decide } from "../auth.js";
import { fromThisMachine } from "../openLocal.js";
import { HttpError, needStr, objBody, optStr, type Ctx } from "../routeContext.js";

const GIT_VERSION = refuse("git-version", "You are looking at a version from git. Go back to the main model, then push.");

/** As for a commit: refused before git was started, by what the person can do about it (409, 422). What git, a hook or the remote refused is an answer (200). */
const STATUS: Readonly<Record<PushRefusal, 200 | 403 | 409 | 422>> = {
  "no-git": 422,
  "no-repository": 422,
  outside: 422,
  "too-large": 422,
  detached: 422,
  "no-commit": 422,
  "read-only": 422,
  "git-version": 422,
  "no-remote": 422,
  remote: 422,
  several: 403,
  programs: 409,
  "not-accepted": 409,
  busy: 409,
  changed: 409,
  ahead: 200,
  "up-to-date": 200,
  refused: 200,
  unreachable: 200,
  locked: 200,
  hook: 200,
  timeout: 200,
  unclear: 200,
  failed: 200,
};

const listed = (what: readonly string[]): string => (what.length > 1 ? `${what.slice(0, -1).join(", ")} and ${what.at(-1)}` : (what[0] ?? ""));

/** What the repository holds besides this project, for the person who asks; undefined: this server has no hub. */
function aroundOf(ctx: Ctx, c: Context): PushAsk["around"] {
  const { inRepository } = ctx;
  if (!inRepository) return undefined;
  const who = ctx.who(c);
  return (common): Around => {
    const { projects, hub } = inRepository(common);
    // With sign-in off everybody may do everything.
    const mine = projects.map((p) => ({ ...p, rights: who.user ? (ctx.auth.access(who.user.name, p.id, p.root)?.permissions ?? null) : ["push"] }));
    // Who may not push in this project itself is told that elsewhere.
    const lacks = mine.filter((p) => p.root !== ctx.project.root && !p.rights?.includes("push"));
    const hidden = lacks.filter((p) => p.rights === null).length;
    const needs = [...lacks.flatMap((p) => (p.rights === null ? [] : [p.name])), ...(hidden ? [hidden === 1 ? "another project" : "other projects"] : [])];
    const all = [...(needs.length ? [`\`push\` in ${listed(needs)}`] : []), ...(hub && decide("hub.admin", who, "main") !== null ? ["`hub.admin` for the hub itself"] : [])];
    return {
      roots: projects.map((p) => p.root),
      projects: mine.filter((p) => p.rights !== null).map((p) => p.id),
      mayNot: all.length
        ? `A push sends everything in this repository, and it holds more than this project: you also need the permission ${all.join(", and ")}. Someone who has that can push, or anybody with \`dp push\` on the computer that runs dp.`
        : null,
    };
  };
}

export function registerPush(app: Hono, ctx: Ctx): void {
  const { root } = ctx.project;
  const projectsIn = (common: string): string[] => ctx.inRepository?.(common).projects.map((p) => p.root) ?? [];
  const may = (c: Context, action: "push" | "push.accept" | "hub.admin"): boolean => decide(action, ctx.who(c), "main") === null;
  const ofGit = (): boolean => ctx.sel().ref.startsWith("ref:");
  const refused = (c: Context, r: { code: PushRefusal; reason: string }): Response => c.json({ detail: r.reason, code: r.code }, STATUS[r.code]);

  /** Ask the store of the saved credentials. `failed`: what is done when it cannot be read: its error names the file. */
  const fromStore = <T>(ask: () => T, failed: () => T): T => {
    try {
      return ask();
    } catch (e) {
      logError("dp could not read its saved credentials:", e);
      return failed();
    }
  };

  const askOf = (c: Context): PushAsk => {
    const here = ctx.localAdmin && fromThisMachine(c) && may(c, "hub.admin");
    return {
      root,
      here,
      canAccept: here,
      mask: (text) => {
        const r = redactText(text);
        return r.failed ? null : r.text;
      },
      around: aroundOf(ctx, c),
      tokens: ctx.credentials,
    };
  };

  const stateFor = (c: Context): PushState => {
    const rights = { push: may(c, "push"), accept: may(c, "push.accept") };
    const state = pushState(askOf(c), rights);
    if (ofGit() && rights.push) state.refused = GIT_VERSION;
    // Only names and hosts: whoever accepts an address chooses the token that goes with it.
    if (rights.accept)
      state.tokens = fromStore(
        () => ctx.credentials.list().credentials.flatMap(({ name, host, locked }) => (host === undefined ? [] : [{ name, host, locked }])),
        () => [],
      );
    return state;
  };

  app.get("/api/push", (c) => c.json(stateFor(c)));

  app.post("/api/push/look", async (c) => {
    if (ofGit()) return refused(c, GIT_VERSION);
    // Who closes the page needs no answer any more, and git is stopped. A push goes on.
    return c.json((await lookAtRemote({ ...askOf(c), signal: c.req.raw.signal })) satisfies PushLook);
  });

  app.post("/api/push", async (c) => {
    const of = needStr(await objBody(c), "of");
    if (ofGit()) return refused(c, GIT_VERSION);
    const answer = await pushCommits(askOf(c), of);
    return !answer.ok && STATUS[answer.code] !== 200 ? refused(c, answer) : c.json(answer satisfies PushAnswer);
  });

  app.put("/api/push/remote", async (c) => {
    const no = proposeRemote(root, needStr(await objBody(c), "address"), ctx.who(c).user?.name ?? null, undefined, projectsIn);
    return no ? refused(c, no) : c.json(stateFor(c));
  });

  app.post("/api/push/accept", async (c) => {
    const b = await objBody(c);
    if (b.credential === undefined) throw new HttpError(422, '"credential" is required: the name of a saved token, or null.');
    const no = await acceptRemote(root, {
      address: needStr(b, "address"),
      credential: optStr(b, "credential"),
      hostOf: (name) =>
        fromStore(
          () => ctx.credentials.forGit(name)?.host ?? null,
          () => {
            throw new HttpError(422, CREDENTIALS_NOT_READ);
          },
        ),
      projectsIn,
      terminal: false,
      who: ctx.who(c).user?.name ?? "sign-in off",
    });
    if (!no) return c.json(stateFor(c));
    const status = STATUS[no.code];
    return c.json({ detail: no.reason, code: no.code }, status === 200 ? 422 : status); // nothing was accepted, whatever the reason
  });
}

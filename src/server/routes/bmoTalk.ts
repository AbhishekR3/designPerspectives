/**
 * "Talk it through" over the API (Wave 20, COD-13): BMO goes through the main model with one person, one part at a time.
 *
 *   GET   /api/bmo/talk   the plan of the rounds as the main model is now, with what the caller's own talk holds; a BmoTalk. Writes nothing
 *   PATCH /api/bmo/talk   one BmoTalkChange, made on the `rev` that the caller saw; the BmoTalk after it. The first one makes the talk
 *
 * - **A run** is not asked here. `{do: "open"}` gives a round its waiting turn, with all that BMO is told; the page then previews and runs it
 *   as any stored turn (`conversation` and `turn` on /api/bmo/preview, /run, /handoff, /handoff/result; bmo.ts and bmoConversations.ts).
 *   "Start again" is `DELETE /api/bmo/conversations/:id`.
 * - **Whose.** As for every stored conversation: only the caller's own store is ever looked at, and no request names an owner.
 * - **One change at a time.** Everything after the body is read happens in one go, so of two first changes that come together one makes
 *   the talk and the other is refused (409). A turn that is being sent is not opened anew under it (`reserveTurn`).
 * - **About main.** With another version shown both are refused: the plan is the main model's, and the page asks for main whatever it shows.
 * - **What a person does not see** is as if it were not there, in the plan and in a change (talkStore.ts, talkPlan.ts).
 */

import type { Context, Hono } from "hono";
import { BmoError } from "../../assistant/backend.js";
import { isSending, noRoomFor, reserveTurn, type ConversationStore, type StoredConversation } from "../../assistant/conversations.js";
import { talkFacts } from "../../assistant/talkPlan.js";
import { changeTalk, parseTalkChange, shownTalk, TALK_CHANGED, withoutWaiting, type TalkHeld, type TalkNow } from "../../assistant/talkStore.js";
import { TALK_ONLY_MAIN } from "../../shared/talkWords.js";
import type { BmoTalk, BmoTalkChange } from "../../shared/types.js";
import type { Chats, Planning } from "./bmoConversations.js";
import { HttpError, objBody, type Ctx } from "../routeContext.js";

const PATH = "/api/bmo/talk";

/** What a stored conversation holds of the talk. */
const heldBy = (conv: StoredConversation | null): TalkHeld | null => (conv?.talk ? { talk: conv.talk, turns: conv.turns } : null);

export function registerBmoTalk(app: Hono, ctx: Ctx, chats: Chats, p: Planning): void {
  /** A route's handler: private to the person, so no browser or proxy keeps its answer, a refusal included. */
  const own =
    (answer: (c: Context) => BmoTalk | Promise<BmoTalk>) =>
    async (c: Context): Promise<Response> => {
      c.header("Cache-Control", "no-store");
      try {
        return c.json(await answer(c));
      } catch (e) {
        return p.fail(c, e);
      }
    };
  /** The main model as the caller sees it; 409 with another version shown. */
  const factsFor = (c: Context): TalkNow["facts"] => {
    if (ctx.sel().ref !== "main") throw new HttpError(409, TALK_ONLY_MAIN);
    return talkFacts(p.env(c));
  };

  app.get(
    PATH,
    own((c) => {
      const facts = factsFor(c);
      const { store } = chats.storeFor(c);
      const conv = store.talk();
      return shownTalk(heldBy(conv), { id: conv?.id ?? null, facts, mayRead: chats.mayRead(), problem: store.problem(), notRead: conv === null && store.talkNotRead() });
    }),
  );

  app.patch(
    PATH,
    own(async (c) => {
      const change = parseTalkChange(await objBody(c));
      // From here on nothing waits.
      const facts = factsFor(c);
      const { store, owner } = chats.storeFor(c);
      const why = store.problem();
      if (why) throw new BmoError("refused", why);
      const now: TalkNow = { facts, mayRead: chats.mayRead(), saw: chats.sees("main"), at: new Date() };
      const next = write(store, owner, change, now);
      return shownTalk(heldBy(next), { id: next.id, facts, mayRead: now.mayRead, problem: null });
    }),
  );

  /** Make the change on what is stored now, and store it. */
  function write(store: ConversationStore, owner: string, change: BmoTalkChange, now: TalkNow): StoredConversation {
    const conv = store.talk();
    const changed = (was: StoredConversation | null): TalkHeld => {
      const held = changeTalk(heldBy(was), change, now);
      if (change.do === "open") {
        const turn = held.turns.find((t) => t.state === "waiting" && t.selectors.element === change.round)!;
        // Taken and given back at once: refused when the turn is being sent, whose answer is for what it was told before.
        if (was) reserveTurn(ctx.project.root, owner, was.id, turn.n)();
        if (was && noRoomFor({ ...was, ...held }, turn)) {
          const less = withoutWaiting(held, change.round, (n) => isSending(ctx.project.root, owner, was.id, n));
          const full = noRoomFor({ ...was, ...less }, turn);
          if (full) throw new HttpError(422, full);
          return less;
        }
      }
      return held;
    };
    const next = conv ? store.update(conv.id, (was) => ({ ...was, ...changed(was) })) : store.createTalk(changed(null));
    // Deleted by another dp on the same folder: it is not made again under a change to it.
    if (!next) throw new HttpError(409, TALK_CHANGED);
    return next;
  }
}

/** Fixtures of the tests of a stored talk (Wave 20): facts of a small shop, an answer of BMO's with its questions, and a talk that is changed one step after the other. */

import type { MayRead, StoredTurn } from "../../src/assistant/conversations.js";
import type { TalkFacts, TalkPart } from "../../src/assistant/talkPlan.js";
import { changeTalk, selectorsAnswered, talkAnswered, type TalkHeld } from "../../src/assistant/talkStore.js";
import type { BmoCitedAnswer, BmoTalkAsked, BmoTalkChange, BmoTalkQuestion } from "../../src/shared/types.js";

const part = (id: string, kind: TalkPart["kind"], parent?: string, more: Partial<TalkPart> = {}): TalkPart => ({
  ...{ id, name: `The ${id}`, kind, children: 0, lines: 1, files: null, code: 0, loop: 0, unlabelled: 0, tangles: [] },
  ...(parent ? { parent } : {}),
  ...more,
});

/** A shop with two containers that have a round of their own by the plan, one that has none, and a component. */
export const facts = (change: (parts: TalkPart[]) => TalkPart[] = (p) => p): TalkFacts => ({
  parts: change([
    part("shop", "system", undefined, { children: 3 }),
    part("web", "container", "shop", { code: 1 }),
    part("api", "container", "shop", { children: 1, code: 1 }),
    part("orders", "component", "api"),
    part("mail", "container", "shop"),
  ]),
  unread: null,
  scan: "none",
});

export const cited = (text: string, ref = "shop"): BmoCitedAnswer["shown"][number] => ({
  index: 0,
  text,
  status: "cited",
  cites: [{ kind: "model", ref, ok: true, target: { to: "object", id: ref, name: `The ${ref}`, kind: "Container" } }],
  refersTo: [],
});
export const answerOf = (...texts: string[]): BmoCitedAnswer => ({
  template: "talk-system@1",
  shown: texts.map((t, index) => ({ ...cited(t), index })),
  heldBack: [],
  unknowns: [],
  counts: { total: texts.length, cited: texts.length, partly: 0, general: 0, heldBack: 0 },
});
/** A question for each text; one with " >> a|b" after it is a choice of a and b. */
export const askedOf = (...texts: string[]): BmoTalkAsked => ({
  questions: texts.map((t, i): BmoTalkQuestion => {
    const [text, options] = t.split(" >> ") as [string, string?];
    return { n: i + 1, text, kind: options ? "choice" : "text", ...(options ? { options: options.split("|") } : {}), why: cited("The model says no word of it."), evidence: "cited" };
  }),
  heldBack: [],
  leftOut: { over: 0, repeated: 0 },
});

export type Step = BmoTalkChange extends infer T ? (T extends unknown ? Omit<T, "rev"> : never) : never;

/** A talk in memory: `do` makes a change on the last `rev`, `answer` gives a waiting turn its answer as the server stores one. */
export class Talk {
  held: TalkHeld | null = null;
  facts = facts();
  mayRead: MayRead = null;
  saw: Pick<StoredTurn, "sight"> = {};
  #at = Date.UTC(2026, 11, 27);

  do(step: Step, rev = this.held?.talk.rev ?? 0): TalkHeld {
    this.held = changeTalk(this.held, { ...step, rev } as BmoTalkChange, { facts: this.facts, mayRead: this.mayRead, saw: this.saw, at: new Date((this.#at += 1000)) });
    return this.held;
  }
  answer(n: number, asked: BmoTalkAsked, answer = answerOf(`Said in ${n}.`)): TalkHeld {
    const { talk, turns } = this.held!;
    const turn = turns.find((t) => t.n === n)!;
    const done: StoredTurn = { ...turn, state: "answered", selectors: selectorsAnswered(turn.selectors), answer, asked, at: new Date((this.#at += 1000)).toISOString() };
    this.held = { talk: talkAnswered(talk, turn.selectors.element!), turns: turns.map((t) => (t === turn ? done : t)) };
    return this.held;
  }
  /** Open the round of a part and answer it; the number of its turn. */
  round(id: string, ...questions: string[]): number {
    this.do({ do: "open", round: id, more: true });
    const { n } = this.held!.turns.find((t) => t.state === "waiting" && t.selectors.element === id)!;
    this.answer(n, askedOf(...questions));
    return n;
  }
  /** What the waiting turn of a part is told. */
  told(id: string) {
    return this.held!.turns.find((t) => t.state === "waiting" && t.selectors.element === id)!.selectors.talk!;
  }
}

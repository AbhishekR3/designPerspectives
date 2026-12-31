/**
 * "Talk it through" as it is kept (Wave 20, COD-13): what one change does to a person's talk, what a round is told when it is opened, and
 * the talk as its owner gets it. Pure: `conversations.ts` reads and writes the file, `talkPlan.ts` makes the plan of the rounds,
 * `routes/bmoTalk.ts` puts the three together.
 *
 * - **Numbers stay.** A turn gets its number when it is made and keeps it, a round is known by the ID of its element, and an answered
 *   turn is never asked again. So a reply can never end up at another question or another round.
 * - **Fixed at the open.** A waiting turn holds all that its prompt is told besides the material (`TalkSelector`). What the person says
 *   after that changes no prompt, only the next open does.
 * - **Whose words.** Of what was said, only what the person typed is theirs (`TalkSaid.typed`). The questions, the options and the kept
 *   statements are BMO's. A question that waits or was skipped is only told as one that was asked.
 * - **A turn that the person may not read now** (`MayRead`, Wave 19) has its place alone: it is not shown, not told, and not counted. A
 *   part that they do not see now is as one that is not there.
 */

import { ModelError } from "../core/modelEdits.js";
import { NotFound } from "../core/project.js";
import { isObj, type Obj } from "../core/util.js";
import { BMO_TALK_LIMITS, type BmoStatement, type BmoTalk, type BmoTalkChange, type BmoTalkReply, type BmoTalkRound, type BmoTalkTurn } from "../shared/types.js";
import { MASK } from "../shared/secretFields.js";
import { BmoError } from "./backend.js";
import { textToStore, type MayRead, type StoredReply, type StoredTalk, type StoredTurn } from "./conversations.js";
import { DIGEST_REF } from "./contextPack.js";
import { secretIn } from "./redact.js";
import type { Selectors, TalkSaid, TalkSelector } from "./runTask.js";
import { TALK_SAID_MAX, TALK_TEXT_MAX } from "./storedSelectors.js";
import { filesNamed } from "./talkAnswer.js";
import { nextCap, planTalk, type PlannedRound, type TalkFacts } from "./talkPlan.js";

const LIMITS = BMO_TALK_LIMITS;

/** What the file holds of a talk. */
export interface TalkHeld {
  talk: StoredTalk;
  turns: StoredTurn[];
}

export const NO_ROUND = "There is no such part in the main model.";
/** The page has read the talk again when it shows this, and keeps what was typed, also when its question is gone. */
export const TALK_CHANGED =
  "This was not saved: your talk changed meanwhile, in another window or with an answer of BMO's. You see it as it is now, and what you typed stays in its box. Try once more if what this is about is still there.";
export const NOT_SHOWN_ROUND = "This is not shown: what you can see in this project is not what it was when BMO was asked. Ask about the part again.";

// ------------------------------------------------------------------ a change, as a request brings it

const shape = (message: string): ModelError => new ModelError(message);

/** The fields that each change takes besides `rev` and `do`. */
const FIELDS: { readonly [K in BmoTalkChange["do"]]: readonly string[] } = {
  open: ["round", "more"],
  reply: ["turn", "question", "reply"],
  keep: ["turn", "statement", "keep"],
  add: ["round"],
  skip: ["round", "skip"],
  done: ["round", "done"],
  enough: ["enough"],
};
const CHANGES = Object.keys(FIELDS) as BmoTalkChange["do"][];
/** Longer than any ID of a part or any option of BMO's. */
const ID_MAX = 500;
const CHOICE_MAX = 2000;
// eslint-disable-next-line no-control-regex -- a typed answer has none of these
const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;

/** The body of `PATCH /api/bmo/talk`, checked strictly: one change. ModelError (422) says what is wrong, and never repeats what was typed. */
export function parseTalkChange(b: Obj): BmoTalkChange {
  const what = CHANGES.find((k) => k === b.do);
  if (!what) throw shape(`"do" must be one of ${CHANGES.join(", ")}.`);
  for (const k of Object.keys(b))
    if (k !== "rev" && k !== "do" && !FIELDS[what].includes(k)) throw shape(`"${k.slice(0, 80)}" is not taken with "${what}". Send only: ${["rev", "do", ...FIELDS[what]].join(", ")}.`);
  const { rev } = b;
  const whole = (v: unknown, least: number): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= least;
  if (!whole(rev, 0)) throw shape('"rev" must be the number that the talk had when you saw it (0: no talk yet).');
  const round = (): string => {
    if (typeof b.round !== "string" || !b.round || b.round.length > ID_MAX) throw shape('"round" must be the ID of a part of the main model.');
    return b.round;
  };
  const flag = (k: "skip" | "done" | "enough" | "keep"): boolean => {
    const v = b[k];
    if (typeof v !== "boolean") throw shape(`"${k}" must be true or false.`);
    return v;
  };
  const number = (k: "turn" | "question" | "statement", least: number): number => {
    const v = b[k];
    if (!whole(v, least)) throw shape(`"${k}" must be a whole number, ${least} or more.`);
    return v;
  };
  switch (what) {
    case "open":
      if (b.more !== undefined && b.more !== true) throw shape('"more" is true, or left out.');
      return { rev, do: what, round: round(), ...(b.more ? { more: true as const } : {}) };
    case "reply":
      return { rev, do: what, turn: number("turn", 1), question: number("question", 1), reply: b.reply === null ? null : parseReply(b.reply) };
    case "keep":
      return { rev, do: what, turn: number("turn", 1), statement: number("statement", 0), keep: flag("keep") };
    case "add":
      return { rev, do: what, round: round() };
    case "skip":
      return { rev, do: what, round: round(), skip: flag("skip") };
    case "done":
      return { rev, do: what, round: round(), done: flag("done") };
    case "enough":
      return { rev, do: what, enough: flag("enough") };
  }
}

const REPLY_SHAPE = '"reply" must be one of {"choice", "text"} (one of them or both), {"skip": true}, {"unknown": true}, or null to take it back.';

function parseReply(v: unknown): BmoTalkReply {
  if (!isObj(v)) throw shape(REPLY_SHAPE);
  const keys = Object.keys(v);
  if (keys.length === 1 && v.skip === true) return { skip: true };
  if (keys.length === 1 && v.unknown === true) return { unknown: true };
  if (!keys.length || keys.some((k) => k !== "choice" && k !== "text") || keys.some((k) => typeof v[k] !== "string")) throw shape(REPLY_SHAPE);
  const { choice, text } = v as { choice?: string; text?: string };
  if (choice !== undefined && choice.length > CHOICE_MAX) throw shape(NO_OPTION);
  if (text === undefined) return { choice: choice! };
  // The length first: nothing else looks at a text that is too long.
  if (text.length > LIMITS.answerChars)
    throw shape(`An answer can have at most ${LIMITS.answerChars.toLocaleString("en-US")} characters; this one has ${text.length.toLocaleString("en-US")}. Nothing was saved.`);
  const typed = text.replace(/\r\n?/g, "\n").trim();
  if (CONTROL.test(typed)) throw shape("Your answer holds a control character. Nothing was saved.");
  const why = typed ? secretIn(typed) : null;
  if (why) throw shape(`Your answer ${why}, so nothing was saved. Take the value out and save it again. ${NO_VALUE_IN_IT}`);
  if (!typed && choice === undefined) throw shape("Your answer is empty. Write something, choose an answer, or skip the question.");
  return { ...(choice === undefined ? {} : { choice }), ...(typed ? { text: typed } : {}) };
}
const NO_VALUE_IN_IT = 'If there is none in it, other words help: dP takes what stands after a word like "password:" for a value.';
const NO_OPTION = "This is not one of the answers that BMO offered. Choose one of those, or write your own.";

// ------------------------------------------------------------------ what a change does

/** What the change is made on: the main model as the person sees it now, and what they may read of the talk. */
export interface TalkNow {
  facts: TalkFacts;
  mayRead: MayRead;
  /** What their role sees of main now, for a turn made now. */
  saw: Pick<StoredTurn, "sight">;
  at: Date;
}

const isAnswered = (t: StoredTurn): boolean => t.state === "answered";
const elementOf = (t: StoredTurn): string => t.selectors.element!;
const capsOf = (turns: readonly StoredTurn[]): number[] => turns.map((t) => t.selectors.talk!.cap);
const without = (ids: readonly string[], id: string): string[] => ids.filter((x) => x !== id);
/** With `id` last, or without it; the first ones go when a list has grown over many models. */
const withFlag = (ids: readonly string[], id: string, on: boolean): string[] => (on ? [...without(ids, id), id] : without(ids, id)).slice(-IDS_KEPT);
const IDS_KEPT = 500;

/** The rounds of a talk now: what dp plans, what the person added, and what BMO was asked about. */
export const roundsOf = (held: TalkHeld | null, facts: TalkFacts): ReturnType<typeof planTalk> =>
  planTalk(facts, { added: held?.talk.added ?? [], skipped: held?.talk.skipped ?? [], asked: [...new Set(held?.turns.map(elementOf))] });

/**
 * The talk after one change to it; `was` null: the first one, which makes it. Throws, with nothing changed, `BmoError` "off" (409: another
 * `rev`, or a turn that the person may not read now), `NotFound` (404: no such part, turn or question) or `ModelError` (422).
 */
export function changeTalk(was: TalkHeld | null, change: BmoTalkChange, now: TalkNow): TalkHeld {
  if (change.rev !== (was?.talk.rev ?? 0)) throw new BmoError("off", TALK_CHANGED);
  const talk: StoredTalk = was ? { ...was.talk, rev: was.talk.rev + 1 } : { rev: Math.max(1, now.at.getTime()), added: [], skipped: [], done: [] };
  const turns = was?.turns ?? [];
  const next = (t: Partial<StoredTalk>, changed: StoredTurn[] = turns): TalkHeld => ({ talk: { ...talk, ...t }, turns: changed });
  /** 404 unless the round is there: a part of the model that they see, or one that is gone and has something they may read. */
  const needRound = (id: string): void => {
    if (!now.facts.parts.some((p) => p.id === id) && !readable(turns, id, now.mayRead).length) throw new NotFound(NO_ROUND);
  };
  switch (change.do) {
    case "open":
      // A part that is done stays done until BMO's answer is there (`talkAnswered`): what is prepared may only be looked at.
      return next({ skipped: without(talk.skipped, change.round) }, opened(was, turns, change, now));
    case "reply":
      return next(
        {},
        withAnswered(turns, change.turn, now.mayRead, (t) => replied(t, change.question, change.reply, now.at)),
      );
    case "keep":
      return next(
        {},
        withAnswered(turns, change.turn, now.mayRead, (t) => keeping(t, change.statement, change.keep)),
      );
    case "add": {
      if (!now.facts.parts.some((p) => p.id === change.round)) throw new NotFound(NO_ROUND);
      // Asked for twice, or planned by now: it has its round, and that was the wish.
      if (roundsOf(was, now.facts).rounds.some((r) => r.id === change.round)) return next({});
      const there = new Set(now.facts.parts.map((p) => p.id));
      const full = talk.added.length >= LIMITS.added;
      const added = full ? talk.added.filter((id) => there.has(id)) : talk.added;
      if (added.length >= LIMITS.added) throw new ModelError(`You added ${LIMITS.added} parts already, the most there can be.`);
      return next({ added: [...added, change.round] });
    }
    case "skip":
      needRound(change.round);
      return next({ skipped: withFlag(talk.skipped, change.round, change.skip) });
    case "done":
      needRound(change.round);
      return next({ done: withFlag(talk.done, change.round, change.done) });
    case "enough": {
      const { enough: _was, ...rest } = talk;
      return { talk: change.enough ? { ...rest, enough: true } : rest, turns };
    }
  }
}

/**
 * The talk without the rounds that were opened and have no answer, but for the one of `round` and those that are `busy` (being sent): each
 * holds a copy of what was said before, so they are the first to go when the file is full. Their parts can be asked about as before.
 */
export const withoutWaiting = (held: TalkHeld, round: string, busy: (n: number) => boolean): TalkHeld => ({
  ...held,
  turns: held.turns.filter((t) => isAnswered(t) || elementOf(t) === round || busy(t.n)),
});

/** The turns about one part that the person may read now. */
const readable = (turns: readonly StoredTurn[], id: string, mayRead: MayRead): StoredTurn[] => turns.filter((t) => elementOf(t) === id && (!mayRead || mayRead(t)));

/** The turns with the round's waiting one made or made anew: a round has at most one. Its number stays when it was there. */
function opened(was: TalkHeld | null, turns: StoredTurn[], { round, more }: Extract<BmoTalkChange, { do: "open" }>, now: TalkNow): StoredTurn[] {
  const part = now.facts.parts.find((p) => p.id === round);
  if (!part || !roundsOf(was, now.facts).rounds.some((r) => r.id === round)) {
    throw new NotFound(part ? "There is no round for this part yet. Add one first." : NO_ROUND);
  }
  const answered = readable(turns, round, now.mayRead).filter(isAnswered);
  const waiting = turns.find((t) => elementOf(t) === round && !isAnswered(t));
  if (!waiting && answered.length && !more) throw new ModelError("BMO has asked about this part already. Ask for more questions instead.");
  const cap = nextCap(part, capsOf(answered));
  if (!cap) throw new ModelError(`This part has had the ${LIMITS.questionsRound} questions that one part can have. Talk about a part inside it, or go on with the next one.`);
  const names = new Map(now.facts.parts.map((p) => [p.id, p.name]));
  const talk: TalkSelector = { cap, ...(answered.length ? { more: true as const } : {}), ...saidSoFar(turns, now.mayRead, (id) => names.get(id)) };
  const selectors: Selectors = { task: "talk", element: round, talk };
  const turn: StoredTurn = {
    n: waiting?.n ?? (turns.at(-1)?.n ?? 0) + 1,
    kind: "round",
    state: "waiting",
    selectors,
    about: { name: nameToStore(part.name), kind: part.kind },
    version: "main",
    ...now.saw,
  };
  return waiting ? turns.map((t) => (t === waiting ? turn : t)) : [...turns, turn];
}

/** Characters of a part's name in a talk. */
const NAME_MAX = 200;
/** A name as it is stored, and as a later round is told it: masked before it is cut. */
const nameToStore = (name: string): string => {
  const clean = textToStore(name).trim() || "(no name)";
  return clean.length > NAME_MAX ? `${clean.slice(0, NAME_MAX - 1)}…` : clean;
};

/** What was closed when BMO got a digest, or which file a text is about, is not known: no hash is this, so the text is not sent again. */
const UNKNOWN = "unknown";

/**
 * What a round opened now is told of the ones before it, in the order it was asked: what the person said, the statements they keep, and
 * every question that they got from BMO (one that dp held back was not asked). A turn that they may not read now gives nothing. `nameNow`: what a part is called now, when it is there.
 */
export function saidSoFar(turns: readonly StoredTurn[], mayRead: MayRead, nameNow: (id: string) => string | undefined): Omit<TalkSelector, "cap" | "more"> {
  const [told, kept, asked]: [TalkSaid[], TalkSelector["kept"], string[]] = [[], [], []];
  /** By the text, so that one that was said twice has the files of both, and is not sent again when either was made from a digest that dp cannot judge. */
  const from = new Map<string, { files: Set<string>; closes?: string }>();
  const cites = (text: string, why: BmoStatement | undefined, t: StoredTurn, names: readonly string[] = []): string => {
    const at = from.get(text) ?? { files: new Set<string>() };
    const all = why?.cites ?? [];
    const files = all.flatMap((c) => [...(c.kind === "file" ? [c.ref] : []), ...(c.target?.to === "file" ? [c.target.path] : [])]);
    // A name alone ("PaymentClient.java") says nothing to `namesClosed`: which file it was is known from then.
    const named = [...files, ...names, ...filesNamed(why?.refersTo ?? [])].filter((f) => f.trim());
    // With a value masked in its path, or cut, nobody can tell which file it was.
    const whole = named.filter((f) => f.length <= TALK_TEXT_MAX.file && !f.includes(MASK));
    for (const f of whole) at.files.add(f);
    if (whole.length < named.length) at.closes = UNKNOWN;
    // One that says nothing of where it comes from can come from a digest too, when the prompt had any.
    const digest = all.some((c) => c.kind === "fact" && c.ref.startsWith(DIGEST_REF)) || (!all.length && t.closes !== undefined);
    if (digest) at.closes = at.closes === undefined || at.closes === t.closes ? (t.closes ?? UNKNOWN) : UNKNOWN;
    if (at.files.size || at.closes !== undefined) from.set(text, at);
    return text;
  };
  // By the time of the answer: a round that was opened early can have been asked last.
  const inTime = turns.filter((t) => t.asked && t.answer && (!mayRead || mayRead(t))).sort((a, b) => ((a.at ?? "") < (b.at ?? "") ? -1 : (a.at ?? "") > (b.at ?? "") ? 1 : 0));
  for (const t of inTime) {
    if (!t.asked || !t.answer) continue;
    const now = nameNow(elementOf(t));
    const round = now === undefined ? t.about!.name : nameToStore(now);
    for (const q of t.asked.questions) {
      asked.push(cites(q.text, q.why, t, q.names));
      const said = saidTo(t.replies?.[q.n]);
      if (said) told.push({ round, question: q.text, ...said });
    }
    for (const s of t.answer.shown) if (t.kept?.includes(s.index)) kept.push({ round, text: cites(s.text, s, t) });
  }
  // Far more than any prompt has room for, so the oldest ones only go here where they would go anyway.
  const last = <T>(list: T[]): T[] => list.slice(-TALK_SAID_MAX);
  const said = { told: last(told), kept: last(kept), asked: last(asked) };
  const there = new Set([...said.told.map((x) => x.question), ...said.kept.map((x) => x.text), ...said.asked]);
  const cited = [...from].flatMap(([text, { files, closes }]) => (there.has(text) ? [{ text, files: [...files], ...(closes === undefined ? {} : { closes }) }] : []));
  return { ...said, ...(cited.length ? { cited } : {}) };
}

/** What a reply tells BMO; null: nothing (none yet, or skipped). */
function saidTo(r: StoredReply | undefined): Pick<TalkSaid, "picked" | "typed" | "unknown"> | null {
  if (!r || "skip" in r) return null;
  if ("unknown" in r) return { unknown: true };
  return { ...(r.choice === undefined ? {} : { picked: r.choice }), ...(r.text === undefined ? {} : { typed: r.text }) };
}

/** The turns with an answered one changed by `fn`. */
function withAnswered(turns: StoredTurn[], n: number, mayRead: MayRead, fn: (t: StoredTurn) => StoredTurn): StoredTurn[] {
  const turn = turns.find((t) => t.n === n);
  if (!turn) throw new NotFound(`There is no answer ${n} of BMO's in your talk.`);
  if (mayRead && !mayRead(turn)) throw new BmoError("off", NOT_SHOWN_ROUND);
  if (!isAnswered(turn)) throw new ModelError("BMO has not answered this yet.");
  return turns.map((t) => (t === turn ? fn(turn) : t));
}

function replied(t: StoredTurn, n: number, reply: BmoTalkReply | null, at: Date): StoredTurn {
  const q = t.asked!.questions.find((x) => x.n === n);
  if (!q) {
    if (t.asked!.heldBack.some((x) => x.n === n)) throw new ModelError("dP held this question back, because its reason points at something that is not there. It takes no answer.");
    throw new NotFound(`There is no question ${n} in this answer of BMO's.`);
  }
  if (reply && "choice" in reply && reply.choice !== undefined && !q.options?.includes(reply.choice)) throw new ModelError(NO_OPTION);
  const { [String(n)]: _was, ...others } = t.replies ?? {};
  const replies = reply ? { ...others, [String(n)]: { ...reply, at: at.toISOString() } } : others;
  const { replies: _all, ...rest } = t;
  return Object.keys(replies).length ? { ...rest, replies } : rest;
}

function keeping(t: StoredTurn, index: number, keep: boolean): StoredTurn {
  const statement = t.answer!.shown.find((s) => s.index === index);
  if (!statement) throw new NotFound(`There is no statement ${index} in this answer of BMO's that can be kept.`);
  if (keep && statement.text.length > TALK_TEXT_MAX.kept) throw new ModelError("This statement is too long to be told to BMO again. Write what matters of it as an answer.");
  const kept = (t.kept ?? []).filter((i) => i !== index);
  if (keep) kept.push(index);
  const { kept: _was, ...rest } = t;
  return kept.length ? { ...rest, kept: kept.sort((a, b) => a - b) } : rest;
}

// ------------------------------------------------------------------ an answer that came back

/** What of an answered round's selectors stays: how many questions it was asked for. What it was told stands in the turns before it. */
export const selectorsAnswered = ({ task, element, talk }: Selectors): Selectors => ({
  task,
  element,
  talk: { cap: talk!.cap, ...(talk!.more ? { more: true as const } : {}), told: [], kept: [], asked: [] },
});

/** The talk once the turn of a round has its answer: whoever ran it wants to see its questions, so the round is neither skipped nor called done. */
export const talkAnswered = (talk: StoredTalk, round: string): StoredTalk => ({ ...talk, rev: talk.rev + 1, skipped: without(talk.skipped, round), done: without(talk.done, round) });

// ------------------------------------------------------------------ what is shown

/** One run of a round, field by field; of one that the person may not read now there is its place alone. */
function shownTurn(t: StoredTurn, mayRead: MayRead): BmoTalkTurn {
  if (mayRead && !mayRead(t)) return { n: t.n, state: "answered", cap: 0, notShown: true };
  const { cap, more } = t.selectors.talk!;
  return {
    n: t.n,
    state: t.state,
    ...(more ? { more } : {}),
    cap,
    ...(t.written ? { written: true as const } : {}),
    ...(t.answer ? { answer: t.answer } : {}),
    ...(t.asked ? { asked: t.asked } : {}),
    ...(t.replies ? { replies: t.replies } : {}),
    ...(t.kept ? { kept: t.kept } : {}),
    ...(t.at !== undefined ? { at: t.at } : {}),
    ...(t.model !== undefined ? { model: t.model } : {}),
    ...(t.provider !== undefined ? { provider: t.provider } : {}),
    ...(t.template !== undefined ? { template: t.template } : {}),
    ...(t.leftOut ? { leftOut: t.leftOut } : {}),
    ...(t.problem ? { problem: t.problem } : {}),
  };
}

/** Where a round stands, from the turns of it that the person may read. One with an answer goes by its questions: more that were prepared and have no answer change nothing yet. */
function stateOf(id: string, talk: StoredTalk | undefined, read: readonly StoredTurn[]): BmoTalkRound["state"] {
  if (talk?.skipped.includes(id)) return "skipped";
  if (talk?.done.includes(id)) return "done";
  const answered = read.filter(isAnswered);
  if (!answered.length) return read.length ? "waiting" : "open";
  return answered.some((t) => t.asked!.questions.some((q) => !t.replies?.[q.n])) ? "asked" : "done";
}

const GONE = "It is not in the main model any more.";

/** The talk as its owner gets it: the plan as it is now, with what was said in each round. `id`: of the stored conversation. */
export function shownTalk(held: TalkHeld | null, o: { id: string | null; facts: TalkFacts; mayRead: MayRead; problem: string | null; notRead?: boolean }): BmoTalk {
  const { facts, mayRead } = o;
  const { rounds: planned, listed } = roundsOf(held, facts);
  const turns = held?.turns ?? [];
  const partOf = new Map(facts.parts.map((p) => [p.id, p]));
  const rest = (id: string): Pick<BmoTalkRound, "state" | "turns"> & { read: StoredTurn[] } => {
    const read = readable(turns, id, mayRead);
    return { read, state: stateOf(id, held?.talk, read), turns: turns.filter((t) => elementOf(t) === id).map((t) => shownTurn(t, mayRead)) };
  };
  const there = planned.map(({ skipped: _skipped, ...r }: PlannedRound): BmoTalkRound => {
    const { read, state, turns } = rest(r.id);
    return { ...r, state, cap: nextCap(partOf.get(r.id)!, capsOf(read.filter(isAnswered))), turns };
  });
  // A part that is gone: what was said stays, under the name it had. One of which nothing may be read is not there at all: its ID can say what it was.
  const has = new Set(planned.map((r) => r.id));
  const gone = [...new Set(turns.map(elementOf))].flatMap((id): BmoTalkRound[] => {
    if (has.has(id)) return [];
    const { read, state } = rest(id);
    const { name, kind } = read.at(-1)?.about ?? {};
    if (name === undefined || kind === undefined) return [];
    const by = held!.talk.added.includes(id) ? "person" : "plan";
    const counts = { children: 0, lines: 0, files: null };
    return [{ id, name, kind, why: GONE, by, state, gone: true, counts, tangles: [], cap: 0, turns: read.map((t) => shownTurn(t, null)), deeper: [] }];
  });
  const rounds = [...there, ...gone];
  return {
    conversation: o.id,
    rev: held?.talk.rev ?? 0,
    rounds,
    listed,
    finished: rounds.filter((r) => r.state === "done" || r.state === "skipped").length,
    enough: held?.talk.enough === true,
    unread: facts.unread,
    scan: facts.scan,
    problem: o.problem,
    ...(o.notRead ? { notRead: true as const } : {}),
  };
}

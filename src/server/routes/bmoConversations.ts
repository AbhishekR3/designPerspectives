/**
 * Stored conversations with BMO over the API (Wave 33, COD-08, COD-09, COD-16): the person's own list, a question split into turns,
 * an import split into parts, and what `/api/bmo/preview`, `/run`, `/handoff` and `/handoff/result` (bmo.ts) do with the fields `conversation` and `turn`.
 *
 *   GET    /api/bmo/conversations           the caller's own, newest first; a BmoConversationList
 *   GET    /api/bmo/conversations/:id       one of them; a BmoConversation, or 404
 *   POST   /api/bmo/conversations           {task: "ask", ...selectors, conversation?, route?}: plans the turns of a question and
 *                                           stores them, in a new conversation or at the end of one; 201 with the BmoConversation
 *                                           {task: "import-level", level: "c2" | "c3", container?, route?, into?} or {task:
 *                                           "suggest-labels", route?, into?}: plans the parts of an import, always in a new conversation
 *   POST   /api/bmo/conversations/:id/plan  {route?, into?}: plans again what no answered part of the last split covers (another context
 *                                           window, or objects that came or went); the parts that have an answer keep it, and
 *                                           with nothing left they are all there is; a BmoConversation
 *   POST   /api/bmo/conversations/:id/draft {}: puts the answers the parts of an import have together (`mergeParts`, no LLM) and
 *                                           makes one draft of them; an ImportDraftResult, or 422 when they do not fit the model
 *   POST   /api/bmo/conversations/:id/cards {}: puts the same answers onto the cards of the guided import instead (Wave 15b,
 *                                           bmoCards.ts); an ImportCardsResult. Again after another part: in place of the ones before
 *   DELETE /api/bmo/conversations/:id       {ok: true}, with `left` when a prompt of it still waits in BMO's handoff folder
 *                                           (a read-only server changes no file of the project); or 404
 *
 * - **Whose.** Every read and write goes through a store made for the caller's own account (`ownerOf`), in the project's own
 *   `.dp/`. No request names an owner: an ID that is not the caller's is answered as one that does not exist.
 * - **A question** (`conversation` without `turn`): the selectors are the request's, the earlier turns are the stored ones (a
 *   request that brings its own is refused). It is stored with its answer, after the run; a preview stores nothing.
 * - **A turn** (`conversation` with `turn`): the selectors are the stored ones. The request may add what is for one run only: a
 *   "send as it is" choice and a file on the person's computer. Everything after that (the rights, the prompt, the hash) is as
 *   for any other request, on the selectors found here. `again: true` asks a turn of a split once more that has an answer the
 *   person cannot use, while nothing rests on it (`canAskAgain`): the new answer takes the old one's place.
 * - **One sender.** A turn is taken before anything is read for its run and given back at the end (`reserve`), so a second tab
 *   is refused before a second prompt goes out. A plan takes the turns it replaces in the same way.
 * - **An import in parts** is always about the main model, whatever version is shown. A part makes no draft: its checked file is kept
 *   in its turn. It can be asked again at any time; later parts that were made with its old answer are then `outdated`, and still
 *   count. There is no turn that combines them. A part needs what an import in one request needs (`bmo.run` and `draft.create`,
 *   through BMO's handoff `import` too), before anything is sent. With `into: "cards"` that is `bmo.run` and `import`: the person
 *   means to put the answers onto the cards. It is not stored, and the answers can go either way: each has its own right.
 * - **On the cards** the answers are everyone's in the project; the conversation stays its owner's. Deleting it leaves them there.
 * - **A round of a talk** (Wave 20; bmoTalk.ts has the routes that plan and open it) is asked by `conversation` and `turn` too. Its selectors
 *   were fixed when it was opened, and it is about the main model whatever is shown: with another version the request is refused. Its
 *   answer is kept with its questions. The other routes here take no talk: it is in no list, and only DELETE knows its ID.
 * - **A person whose role has a "Cannot see" list** (Wave 19): each turn keeps what their role saw of its version (`shownKey`). When that is
 *   not what it sees now, or a turn has none, the turn is not shown, not sent on, not asked again and not planned again; the conversation
 *   can be deleted. A person without a list keeps and reads all of theirs, as before.
 * - **After the run** the answer is always given to the person; `conversation` in the result says where it was stored, or why not.
 *   What a "send as it is" choice let through is taken out before anything is written (`answerToStore`).
 */

import type { Context, Hono } from "hono";
import { BmoError } from "../../assistant/backend.js";
import {
  answerToStore,
  askedToStore,
  ConversationStore,
  earlierTurns,
  fullProblem,
  importToStore,
  IS_TALK,
  kindOf,
  leftOutToStore,
  noRoomFor,
  NOT_SHOWN,
  NOT_STORED_AS_IS,
  ownerOf,
  publicConversation,
  reserveTurn,
  textToStore,
  type MayRead,
  type StoredConversation,
  type StoredTurn,
  type TurnAt,
} from "../../assistant/conversations.js";
import { readBmoManifest } from "../../assistant/handoffBackend.js";
import { labelsStillWanted, mergedImport, withoutGonePaths } from "../../assistant/importParts.js";
import { levelSetup } from "../../assistant/importTasks.js";
import { BMO_HANDOFF_FOLDER, templateRef } from "../../assistant/prompts.js";
import { BmoInvalid, makeImportDraft, parseSelectors, questionTooLong, StalePreview, type BmoEnv, type Planned, type PlanOptions, type RunDeps, type Selectors } from "../../assistant/runTask.js";
import { shownKey } from "../../assistant/sight.js";
import { NOT_SHOWN_ROUND, selectorsAnswered, talkAnswered } from "../../assistant/talkStore.js";
import type { ImportLevelInput } from "../../assistant/tasks.js";
import { readForSplit } from "../../assistant/retrieval/forPrompt.js";
import { planSplitInSteps, type SplitOptions, type SplitPlan } from "../../assistant/turns.js";
import { withoutOwnFolders } from "../../core/codeView.js";
import { logError } from "../../core/logContext.js";
import { ModelError } from "../../core/modelEdits.js";
import type { Obj } from "../../core/util.js";
import { ImportRejected } from "../../import/importer.js";
import {
  BMO_ASK_LIMITS,
  type BmoConversation,
  type BmoConversationDeleted,
  type BmoConversationList,
  type BmoDestination,
  type BmoLeftOut,
  type BmoRunResult,
  type BmoStoredTurn,
  type BmoTurnProblem,
  type BmoTurnRef,
  type FieldError,
  type ImportCardsResult,
  type ImportDraftResult,
  type ImportFile,
} from "../../shared/types.js";
import { SIGN_IN, type Who } from "../auth.js";
import { HttpError, objBody, type Ctx } from "../routeContext.js";
import { intoCards, needCards, needCardsTask, putOnCards } from "./bmoCards.js";

const PATH = "/api/bmo/conversations";
const NO_CONVERSATION = "There is no such conversation.";
const DELETED = "The conversation was deleted meanwhile.";
const ACCOUNT_CHANGED = "Your account changed while BMO answered, so the answer is not stored.";
const CHANGED = "The conversation changed meanwhile. Open it again.";
/** Whether it is still the same round, with the same prompt: one that is opened anew keeps its number and is told something else. */
const sameRound = (now: StoredTurn, was: StoredTurn): boolean => now.n === was.n && JSON.stringify(now.selectors) === JSON.stringify(was.selectors);
/** The value of `conversation` for a question that starts one. */
const NEW = "new";
/** How long the turns of a question are planned at most. */
const PLAN_MS = 10_000;
/** The same for the parts of an import: its files are all read and masked about twice (seconds for a few thousand of them). */
const PLAN_IMPORT_MS = 30_000;
/** How long after planning a request is looked at once more, to see whether the person gave it up meanwhile. */
const GIVEN_UP_MS = 20;

/** The conversation a request belongs to, in the caller's own store. */
interface Chat {
  store: ConversationStore;
  owner: string;
  /** Null: a new one, made when its first answer is stored. */
  id: string | null;
  /** The stored turn asked for; null: a new question. */
  turn: StoredTurn | null;
  /** What the run of that turn rests on (`restsOn`), as it was when the run began. */
  rests: string;
  /** A part of an import: the earlier parts its prompt was made with. They may change while it runs; it is outdated then. */
  madeWith?: TurnAt[];
  /** The model version of the request (`X-DP-Model`). */
  version: string;
  /** What the person's role saw of that version when the request came; empty for a person who sees everything. */
  saw: Pick<StoredTurn, "sight">;
}

/** The selectors a request comes down to, whether it brought them or named a stored turn. */
export interface Asked {
  selectors: Selectors;
  chat: Chat | null;
}

/** What the routes of bmo.ts and those below share. */
export interface Chats {
  /** The caller's own store in this project (in a hub too: never the hub's `.dp/`). */
  storeFor(c: Context): { store: ConversationStore; owner: string };
  /** Which stored turns the caller may read now; null: every one. */
  mayRead(): MayRead;
  /** A version that a stored turn names, as the caller's lists name it (`Drafts.refFor`): stored is the ID that a draft has on disk. */
  refFor(ref: string): string;
  /** What the caller's role sees of the version `ref` now, as a stored turn keeps it. */
  sees(ref: string): Pick<StoredTurn, "sight">;
  /** Take the turn a run is for, before anything of it is read (nothing to take without a stored conversation). Gives the release; `BmoError` "busy" when it is taken. */
  reserve(c: Context, b: Obj): () => void;
  /** The selectors of a request body; `extra`: fields the route reads itself. */
  asked(c: Context, b: Obj, extra: readonly string[]): Asked;
  /** Refuse to write a prompt whose conversation was deleted while it was made, or whose person's account was: nobody would take it out of the folder again. And one of a round that was opened anew or answered meanwhile, whose answer could not be read. */
  stillThere(c: Context, asked: Asked): void;
  /** Note at a round of a talk that waits whether its prompt is in files now, so that its person finds the way to the answer in every browser. */
  inFiles(asked: Asked, written: boolean): void;
  /** Run a request; when it belongs to a conversation, store its answer, or what went wrong with a stored turn. `run` is given what takes the file of a part of an import. */
  storing(
    c: Context,
    asked: Asked,
    plan: Planned,
    made: { hash: string; dest: BmoDestination },
    run: (onImportPart: NonNullable<RunDeps["onImportPart"]>) => Promise<BmoRunResult>,
  ): Promise<BmoRunResult>;
}

/** The stored turn a preview is about, for its answer. */
export function turnRef({ chat }: Asked): { turn?: BmoTurnRef } {
  if (!chat?.turn || chat.id === null) return {};
  const { n, kind, split } = chat.turn;
  return { turn: { conversation: chat.id, n, kind, ...(split?.index !== undefined ? { part: { index: split.index, of: split.of } } : {}) } };
}

// ------------------------------------------------------------------ the turns of a split

/** A model version as a sentence names it, from its ref as the person knows it (`Chats.refFor`). */
const versionWords = (ref: string): string => (ref === "main" ? "the main model" : ref.startsWith("draft:") ? `the draft ${ref.slice(6)}` : `the git version ${ref.replace(/^ref:/, "")}`);

const onVersion = (turn: StoredTurn, version: string, { refFor }: Pick<Chats, "refFor">): void => {
  if (kindOf(turn) !== "ask") return; // about the main model, whatever is shown
  if (turn.version !== undefined && turn.version !== version) throw new HttpError(409, `This turn was planned on ${versionWords(refFor(turn.version))}. Switch to it, or ask the question again.`);
};

/** 409 for a turn that the person may not read now: it was made of parts of the project that they may not see any more. */
function needRead(turns: readonly StoredTurn[], mayRead: MayRead): void {
  if (mayRead && !turns.every(mayRead)) throw new HttpError(409, turns.some((t) => kindOf(t) === "talk") ? NOT_SHOWN_ROUND : NOT_SHOWN);
}

/** The turns of a turn's split. */
const splitOf = (conv: StoredConversation, turn: StoredTurn): StoredTurn[] => conv.turns.filter((t) => t.split && t.split.group === turn.split?.group);

/**
 * A turn of a split that has its answer can be asked again while nothing rests on that answer: a part until the answers were put
 * together, the turn that combines them until another question follows. A part of an import always can, and a round of a talk never: the
 * person has answered its questions, and there is "More questions".
 */
const canAskAgain = (conv: StoredConversation, turn: StoredTurn): boolean =>
  kindOf(turn) === "import" || (turn.kind === "combine" ? conv.turns.at(-1)!.n === turn.n : turn.kind === "part" && splitOf(conv, turn).some((t) => t.kind === "combine" && t.state === "waiting"));

/**
 * The other turns of a split that a run of this one rests on, each with the time of its answer: the parts for the turn that
 * combines them, that turn for a part asked again. When this changed while the run went on, its answer is for something else.
 */
const restsOn = (conv: StoredConversation, turn: StoredTurn): string =>
  turn.kind === "combine" || turn.state === "answered"
    ? splitOf(conv, turn)
        .filter((t) => t.kind !== turn.kind)
        .map((t) => `${t.n} ${t.at ?? ""}`)
        .join()
    : "";

/** What there is to plan again of a conversation's last split. */
interface Split {
  group: number;
  /** What the parts were made of: the question without a part. */
  question: Selectors;
  /** The parts that have their answer, and those that wait for one. */
  answered: StoredTurn[];
  waiting: StoredTurn[];
  draft?: StoredConversation["draft"];
  /** Every turn of it: the ones that wait are replaced, the others get new numbers. */
  turns: StoredTurn[];
}

/** The last split of a conversation, when what waits of it can be planned again; 409 says why it cannot. */
function splitToPlan(conv: StoredConversation, version: string, mayRead: MayRead, refs: Pick<Chats, "refFor">): Split {
  if (kindOf(conv) === "talk") throw new HttpError(409, `${IS_TALK}: its rounds are planned there, one part of the model after the other.`);
  const group = conv.turns.findLast((t) => t.split)?.split!.group;
  const turns = conv.turns.filter((t) => group !== undefined && t.split?.group === group);
  needRead(turns, mayRead);
  const parts = turns.filter((t) => t.kind === "part");
  const waiting = parts.filter((t) => t.state === "waiting");
  // What the parts of an import no longer cover is only known once its candidates are looked at (a scan since, a changed ignore list).
  const imports = parts.length > 0 && kindOf(parts[0]!) === "import";
  if (group === undefined || (!waiting.length && !imports)) throw new HttpError(409, "No part of a question waits for an answer in this conversation, so there is nothing to plan again.");
  if (conv.turns.at(-1)!.n !== turns.at(-1)!.n) throw new HttpError(409, "Another question follows the parts that wait, so they are not planned again. Ask their question again instead.");
  const first = waiting[0] ?? parts[0]!;
  onVersion(first, version, refs);
  const { part: _part, ...question } = first.selectors;
  return { group, question, answered: parts.filter((t) => t.state === "answered"), waiting, turns, ...(conv.draft ? { draft: conv.draft } : {}) };
}

/** Whether an import file changes anything of a model. */
const proposes = (f: ImportFile): boolean => [f.objects, f.relationships, f.flows, f.decisions].some((list) => !!list?.length);

/** What a part covers: the IDs `planSplit` takes. The object itself (`rest`) is the question's one object. */
const unitsOf = ({ selectors: { part, refs } }: StoredTurn): string[] => [...(part!.rest ? (refs ?? []) : []), ...part!.ids];

/**
 * The turns of a split, from number `group` on: the parts that have an answer (`kept`, numbered again), the parts planned now,
 * and the turn that combines them when there are two or more.
 */
function turnsOf(plan: SplitPlan, o: { group: number; kept?: StoredTurn[]; version: string; saw: Pick<StoredTurn, "sight"> }): StoredTurn[] {
  const kept = o.kept ?? [];
  const of = kept.length + plan.parts.length;
  // What the parts cover together is what a kept one is told about the others when it is asked again.
  const all = [...kept.flatMap(unitsOf), ...plan.parts.flatMap((p) => p.covers.map((u) => u.id))];
  const place = (index: number) => ({ n: o.group + index - 1, split: { group: o.group, index, of } });
  const turns: StoredTurn[] = [
    ...kept.map((t, i): StoredTurn => {
      const { n, split } = place(i + 1);
      const own = new Set(unitsOf(t));
      return { ...t, n, split: { ...t.split, ...split }, selectors: { ...t.selectors, part: { ...t.selectors.part!, others: all.filter((id) => !own.has(id)), index: split.index, of } } };
    }),
    ...plan.parts.map((p, i): StoredTurn => {
      const { n, split } = place(kept.length + i + 1);
      const covers = p.covers.map((u) => ({ id: u.id, name: textToStore(u.name) }));
      return {
        n,
        kind: "part",
        state: "waiting",
        selectors: p.selectors,
        split: { ...split, covers, ...(p.short ? { short: true as const } : {}) },
        estTokens: p.estTokens,
        version: o.version,
        ...o.saw,
      };
    }),
  ];
  if (of > 1) turns.push({ n: o.group + of, kind: "combine", state: "waiting", selectors: plan.question, split: { group: o.group, of }, version: o.version, ...o.saw });
  return turns;
}

/**
 * The turns of an import: the parts that have an answer (numbered again, without what left the scan or the list since), then the
 * parts planned now. What the other parts cover is not stored with each of them, as a long list would be there twenty times.
 */
function importTurns(plan: SplitPlan, was: { answered: StoredTurn[]; draft?: StoredConversation["draft"] }): Pick<StoredConversation, "turns" | "draft"> {
  const of = was.answered.length + plan.parts.length;
  const place = (n: number) => ({ group: 1, index: n, of });
  const left = new Set(plan.units?.map((u) => u.id));
  const now = new Map(was.answered.map((t, i) => [t.n, i + 1]));
  const kept = was.answered.map((t, i): StoredTurn => {
    const { part, ...rest } = t.selectors;
    return {
      ...t,
      n: i + 1,
      split: { ...t.split, ...place(i + 1), covers: (t.split?.covers ?? []).filter((u) => left.has(u.id)) },
      selectors: { ...rest, part: { ...part!, ids: part!.ids.filter((id) => left.has(id)), others: [], index: i + 1, of } },
      // An answer rests on earlier parts that have one, and all of these are kept.
      ...(t.rests ? { rests: t.rests.flatMap((r) => (now.has(r.n) ? [{ n: now.get(r.n)!, at: r.at }] : [])) } : {}),
    };
  });
  const planned = plan.parts.map((p, i): StoredTurn => {
    const n = kept.length + i + 1;
    const { part, ...rest } = p.selectors;
    return {
      n,
      kind: "part",
      state: "waiting",
      selectors: { ...rest, part: { ...part!, others: [] } },
      split: { ...place(n), covers: p.covers.map((u) => ({ id: u.id, name: textToStore(u.name) })), ...(p.short ? { short: true as const } : {}) },
      estTokens: p.estTokens,
      version: "main",
    };
  });
  return {
    turns: [...kept, ...planned],
    ...(was.draft ? { draft: { ...was.draft, parts: was.draft.parts.flatMap((n) => now.get(n) ?? []) } } : {}),
  };
}

/** What a digest left out for its size, or did not open, as a turn keeps it. */
const digestLeftOut = (plan: Planned): BmoLeftOut[] => ((plan.inputs as Partial<ImportLevelInput>).digest?.leftOut ?? []).map((l) => ({ what: l.path, reason: l.reason }));

const nextN = (conv: StoredConversation): number => (conv.turns.at(-1)?.n ?? 0) + 1;

// ------------------------------------------------------------------ a request's conversation

export function chatsOf(ctx: Ctx): Chats {
  const ownerNow = (w: Who): string | null => ownerOf({ loginRequired: w.loginRequired, user: w.user ? ctx.auth.entryOf(w.user.name) : null, usersFile: ctx.auth.file });

  const storeFor: Chats["storeFor"] = (c) => {
    const owner = ownerNow(ctx.who(c));
    if (owner === null) throw new HttpError(401, SIGN_IN);
    return { store: new ConversationStore({ projectRoot: ctx.project.root, owner, readOnly: ctx.readOnly }), owner };
  };

  /** The key of the version `ref` for this request; "" for one that is gone, or that dp cannot read: no stored turn has that. */
  const keyOf = (ref: string): string => {
    const { sight, src, ref: shown } = ctx.sel();
    const { project, drafts } = ctx;
    try {
      const version = ref === shown ? src : ref === "main" ? project : ref.startsWith("draft:") ? drafts.get(ctx.draftId(ref)) : ref.startsWith("ref:") ? ctx.gitModels.at(ref.slice(4)) : null;
      version?.reloadIfChanged();
      return version ? shownKey(sight, { drafts, view: { src: version, ref } }) : "";
    } catch {
      return "";
    }
  };
  const mayRead: Chats["mayRead"] = () => {
    if (!ctx.sel().sight) return null;
    const keys = new Map<string, string>();
    return ({ version, sight }) => {
      if (version === undefined || sight === undefined) return false;
      const now = keys.get(version) ?? keyOf(version);
      keys.set(version, now);
      return now === sight;
    };
  };
  const refFor: Chats["refFor"] = (ref) => ctx.drafts.refFor(ref, ctx.sel().sight);
  const sees: Chats["sees"] = (ref) => (ctx.sel().sight ? { sight: keyOf(ref) } : {});

  const conversationOf = (store: ConversationStore, id: string): StoredConversation => {
    const conv = store.get(id);
    if (!conv) throw new HttpError(404, NO_CONVERSATION);
    return conv;
  };

  /** A new question: the request's own selectors and, in a stored conversation, its earlier turns. */
  const newQuestion = (c: Context, b: Obj, extra: readonly string[]): Asked => {
    if (b.conversation === undefined) return { selectors: parseSelectors(b, extra), chat: null };
    if (b.task === "import-level" || b.task === "suggest-labels") throw new HttpError(422, 'A part of an import is asked with "conversation" and "turn": the number of the stored part.');
    if (b.task === "talk") throw new HttpError(422, 'A round of a talk is asked with "conversation" and "turn": open it first, then give the number of its turn.');
    if (typeof b.conversation !== "string") throw new HttpError(422, `"conversation" must be "${NEW}" or the ID of one of your conversations.`);
    // The ID is looked up and never judged by its form: a wrong one is answered like one that is not there.
    const { conversation: _new, ...selectors } = parseSelectors({ ...b, conversation: NEW }, extra);
    if (selectors.history) throw new HttpError(422, '"history" is not taken with "conversation": the earlier turns are the stored ones.');
    const version = ctx.sel().ref;
    const chat = { ...storeFor(c), turn: null, rests: "", version, saw: sees(version) };
    if (b.conversation === NEW) return { selectors, chat: { ...chat, id: null } };
    const conv = conversationOf(chat.store, b.conversation);
    const full = fullProblem(conv);
    if (full) throw new HttpError(422, full);
    const history = earlierTurns(conv, undefined, mayRead());
    return { selectors: { ...selectors, conversation: conv.id, ...(history.length ? { history } : {}) }, chat: { ...chat, id: conv.id } };
  };

  /** Adds to the selectors of a part of an import what the other parts cover and the answers the earlier ones have; gives the earlier ones. */
  const importPartOf = (conv: StoredConversation, turn: StoredTurn, selectors: Selectors): TurnAt[] => {
    const full = noRoomFor(conv, turn);
    if (full) throw new HttpError(422, full);
    const parts = splitOf(conv, turn).filter((t) => t.kind === "part");
    selectors.part = { ...selectors.part!, others: parts.filter((t) => t.n !== turn.n).flatMap((t) => t.selectors.part!.ids) };
    const earlier = parts.filter((t) => t.split!.index! < turn.split!.index! && t.file);
    if (earlier.length) selectors.earlier = earlier.map((t) => ({ index: t.split!.index!, file: t.file! }));
    // The labels of one part say nothing of another's: only a level is asked with what the parts before it proposed.
    return turn.selectors.task === "import-level" ? earlier.map((t) => ({ n: t.n, at: t.at! })) : [];
  };

  /** The selectors of a round of a talk: the element and what it was told when it was opened, with the masked items that this one run sends as they are. */
  const roundOf = (conv: StoredConversation, turn: StoredTurn, b: Obj): Selectors => {
    if (turn.state === "answered") throw new HttpError(409, "BMO has answered this already. Open your talk again to see it, or ask for more questions about the part.");
    if (b.localFile !== undefined) throw new HttpError(422, '"localFile" is not taken here: a round of a talk reads no file of your computer.');
    const { talk, ...kept } = turn.selectors;
    const selectors = parseSelectors({ ...kept, sendAsIs: b.sendAsIs });
    if (selectors.sendAsIs === "all")
      throw new HttpError(422, '"sendAsIs": "all" is not taken for a round of a talk: its answer has to be stored for the rounds after it. Choose the masked items one by one.');
    const full = noRoomFor(conv, turn);
    if (full) throw new HttpError(422, full);
    return { ...selectors, talk, conversation: conv.id };
  };

  /** A stored turn: its own selectors, with what the request may add for this one run. */
  const storedTurn = (c: Context, b: Obj, extra: readonly string[]): Asked => {
    const allowed = ["conversation", "turn", "again", "task", "sendAsIs", "localFile", ...extra];
    for (const k of Object.keys(b)) {
      if (!allowed.includes(k)) throw new HttpError(422, `"${k}" is not taken with "turn": the question and what it is about are the stored turn's. Send only: ${allowed.join(", ")}.`);
    }
    if (typeof b.conversation !== "string" || b.conversation === NEW) throw new HttpError(422, '"turn" is a turn of a stored conversation: send its ID as "conversation".');
    if (typeof b.turn !== "number" || !Number.isInteger(b.turn) || b.turn < 1) throw new HttpError(422, '"turn" must be the number of a turn of the conversation.');
    if (b.again !== undefined && b.again !== true) throw new HttpError(422, '"again" is true, or left out.');
    const { store, owner } = storeFor(c);
    const conv = conversationOf(store, b.conversation);
    const turn = conv.turns.find((t) => t.n === b.turn);
    if (!turn) throw new HttpError(404, `There is no turn ${b.turn} in this conversation. Open it again: its turns may have been planned anew.`);
    const readable = mayRead();
    needRead(turn.split ? splitOf(conv, turn) : [turn], readable);
    if (b.task !== undefined && b.task !== turn.selectors.task) throw new HttpError(422, `"task" is the stored turn's, "${turn.selectors.task}" (it may be left out).`);
    const kind = kindOf(turn);
    if (kind === "talk") return { selectors: roundOf(conv, turn, b), chat: { store, owner, id: conv.id, turn, rests: "", version: "main", saw: sees("main") } };
    const imports = kind === "import";
    const { part, ...kept } = turn.selectors;
    const selectors: Selectors = { ...parseSelectors({ ...kept, sendAsIs: b.sendAsIs, localFile: b.localFile }), ...(part ? { part } : {}), conversation: conv.id };
    if (turn.kind !== "ask" && selectors.sendAsIs === "all")
      throw new HttpError(
        422,
        `"sendAsIs": "all" is not taken for a part of ${imports ? "an import: its answer has to be stored for the draft" : "a question: its answer has to be stored for the turns after it"}. Choose the masked items one by one.`,
      );
    if (turn.kind === "combine" && selectors.localFile !== undefined) throw new HttpError(422, '"localFile" is not taken here: this turn puts the answers of the parts together and reads no file.');
    if (turn.state === "answered") {
      if (!b.again) throw new HttpError(409, "This turn has its answer already. Open the conversation again to see it.");
      if (!canAskAgain(conv, turn))
        throw new HttpError(409, "A part can be asked again until the answers of the parts are put together, and the combined answer until another question follows. Ask the question again instead.");
    }
    if (imports) return { selectors, chat: { store, owner, id: conv.id, turn, rests: "", version: "main", saw: {}, madeWith: importPartOf(conv, turn, selectors) } };
    const version = ctx.sel().ref;
    onVersion(turn, version, { refFor });
    if (turn.kind === "combine") {
      const parts = splitOf(conv, turn).filter((t) => t.kind === "part");
      if (!parts.length || parts.some((p) => !p.answer)) throw new HttpError(409, "This turn puts the answers of the parts together, and not every part has its answer yet.");
      selectors.combine = { parts: parts.map((p) => ({ index: p.split!.index!, covers: p.split!.covers ?? [], answer: p.answer! })) };
    } else {
      const history = earlierTurns(conv, turn.n, readable);
      if (history.length) selectors.history = history;
    }
    return { selectors, chat: { store, owner, id: conv.id, turn, rests: restsOn(conv, turn), version, saw: sees(version) } };
  };

  /** Store the answer of a run. It never throws: the answer is there, and paid for. */
  const keep = (
    c: Context,
    chat: Chat,
    asked: Selectors,
    plan: Planned,
    made: { hash: string; dest: BmoDestination },
    result: BmoRunResult & { output: "text" | "import-part" },
    part: Parameters<NonNullable<RunDeps["onImportPart"]>> | null,
  ): BmoStoredTurn => {
    const no = (reason: string): BmoStoredTurn => ({ stored: false, reason });
    try {
      const sent = plan.context.redaction?.sentValues() ?? { values: [], complete: true };
      const round = chat.turn && kindOf(chat.turn) === "talk" ? chat.turn : null;
      let given: Pick<StoredTurn, "answer" | "asked" | "closes" | "file" | "warnings" | "rests"> & Partial<Pick<StoredTurn, "selectors">>;
      if (result.output === "text") {
        const answer = answerToStore(result.answer, sent);
        const questions = round && askedToStore(result.asked ?? { questions: [], heldBack: [], leftOut: { over: 0, repeated: 0 } }, sent);
        if (!answer || (round && !questions)) return no(NOT_STORED_AS_IS);
        // What the round was told stands in the turns before it, so it is not kept twice.
        const closes = plan.digests?.closes;
        given = { answer, ...(round && questions ? { asked: questions, selectors: selectorsAnswered(round.selectors), ...(closes ? { closes } : {}) } : {}) };
      } else {
        const file = importToStore(part![0], part![1], sent);
        if ("why" in file) return no(file.why);
        given = { ...file, rests: chat.madeWith ?? [] };
      }
      // The account may have been removed, with its conversations, while the model wrote.
      if (ownerNow(ctx.who(c)) !== chat.owner) return no(ACCOUNT_CHANGED);
      const clean = (s: string) => textToStore(s, sent);
      const how = {
        state: "answered" as const,
        ...given,
        at: new Date().toISOString(),
        hash: made.hash,
        template: templateRef(plan.template),
        provider: made.dest.provider,
        model: result.model,
        version: chat.version,
        ...chat.saw,
        limits: plan.context.limits ?? null,
        // A key with such a value in it names nothing once it is masked, so that item cannot be asked for again.
        leftOut: leftOutToStore(plan.pack?.info.leftOut ?? digestLeftOut(plan)).map((l) => ({
          what: clean(l.what),
          reason: clean(l.reason),
          ...(l.include !== undefined && clean(l.include) === l.include ? { include: l.include } : {}),
        })),
      };
      const text = clean(asked.text ?? "");
      const question = (n: number): StoredTurn => ({ n, kind: "ask", selectors: { ...asked, text }, ...how });
      if (chat.id === null) {
        const { id } = chat.store.create({ task: asked.task, title: text, version: chat.version, turns: [question(1)] });
        return { stored: true, conversation: id, turn: 1 };
      }
      const { turn } = chat;
      let n = turn?.n ?? 0;
      const next = chat.store.update(chat.id, (conv) => {
        if (!turn) {
          n = nextN(conv);
          return { ...conv, version: chat.version, turns: [...conv.turns, question(n)] };
        }
        const was = conv.turns.find((t) => t.n === n);
        // In this dp the turn itself is taken (`reserve`): another dp on the same folder can have changed it, or a turn it rests on was answered.
        if (
          was?.state !== turn.state ||
          was.at !== turn.at ||
          was.kind !== turn.kind ||
          was.split?.of !== turn.split?.of ||
          // A round is asked with what it was told when it was opened: another dp can have opened it anew.
          (round && !sameRound(was, round)) ||
          restsOn(conv, turn) !== chat.rests ||
          (was.state === "answered" && !canAskAgain(conv, was))
        )
          throw new BmoError("refused", CHANGED);
        // What the old answer of a turn asked again had is written over by `how`. What was hidden from the person when the turn was made is
        // no word on what this answer was made from: `how` says that, and says nothing for a person who sees the whole project.
        const { problem: _problem, sight: _sight, written: _written, split, ...rest } = was;
        const covers = split?.covers?.map((u) => ({ id: u.id, name: clean(u.name) }));
        const answered: StoredTurn = { ...rest, ...(split ? { split: { ...split, ...(covers ? { covers } : {}) } } : {}), ...how };
        const talk = round && conv.talk ? { talk: talkAnswered(conv.talk, round.selectors.element!) } : {};
        return { ...conv, ...talk, version: chat.version, turns: conv.turns.map((t) => (t === was ? answered : t)) };
      });
      return next ? { stored: true, conversation: chat.id, turn: n } : no(DELETED);
    } catch (e) {
      if (e instanceof BmoError) return no(e.message);
      logError("designPerspectives: the answer of a BMO conversation could not be stored:", e);
      return no("dP could not store the answer. See the server log.");
    }
  };

  /** Note on a stored turn that its last try gave no answer: the kind of the error and the window to try, never its text. */
  const noteProblem = ({ store, id, turn }: Chat, e: unknown): void => {
    const kind = e instanceof BmoInvalid ? "invalid" : e instanceof BmoError ? e.kind : null;
    // A prompt that is not the one shown, or another run in the way: nothing was tried.
    if (!turn || id === null || kind === null || kind === "busy" || e instanceof StalePreview) return;
    const suggestedWindow = e instanceof BmoError ? e.tooLarge?.suggestedWindow : undefined;
    const problem: BmoTurnProblem = { kind, at: new Date().toISOString(), ...(suggestedWindow !== undefined ? { suggestedWindow } : {}) };
    try {
      store.update(id, (conv) => ({ ...conv, turns: conv.turns.map((t) => (t.n === turn.n && t.state === "waiting" ? { ...t, problem } : t)) }));
    } catch {
      // The person sees the error itself; the note is for the next time the conversation is opened.
    }
  };

  return {
    storeFor,
    mayRead,
    refFor,
    sees,
    reserve(c, b) {
      if (typeof b.conversation !== "string" || b.conversation === NEW) return () => {};
      return reserveTurn(ctx.project.root, storeFor(c).owner, b.conversation, typeof b.turn === "number" ? b.turn : "next");
    },
    asked: (c, b, extra) => (b.turn === undefined ? newQuestion(c, b, extra) : storedTurn(c, b, extra)),
    stillThere(c, { chat }) {
      if (!chat) return;
      if (ownerNow(ctx.who(c)) !== chat.owner) throw new HttpError(401, SIGN_IN);
      if (chat.id === null) return;
      const conv = conversationOf(chat.store, chat.id);
      if (chat.turn?.kind === "round" && !conv.turns.some((t) => t.state === "waiting" && sameRound(t, chat.turn!))) throw new HttpError(409, CHANGED);
    },
    inFiles({ chat }, written) {
      const turn = chat?.turn;
      if (!chat || chat.id === null || turn?.kind !== "round") return;
      const { store, id } = chat;
      try {
        const now = store.get(id)?.turns.find((t) => t.state === "waiting" && sameRound(t, turn));
        if (!now || !!now.written === written) return;
        const { written: _written, ...rest } = now;
        store.update(id, (conv) => ({ ...conv, turns: conv.turns.map((t) => (t.n === now.n ? { ...rest, ...(written ? { written } : {}) } : t)) }));
      } catch (e) {
        // What became of the files is what was asked for.
        logError("designPerspectives: whether the files of a round are written could not be noted in its talk:", e);
      }
    },
    async storing(c, { selectors, chat }, plan, made, run) {
      let part: Parameters<NonNullable<RunDeps["onImportPart"]>> | null = null;
      const take: NonNullable<RunDeps["onImportPart"]> = (...given) => (part = given);
      if (!chat) return run(take);
      let result: BmoRunResult;
      try {
        result = await run(take);
      } catch (e) {
        // The person's own Cancel (or a closed tab) says nothing about the model.
        if (!c.req.raw.signal.aborted) noteProblem(chat, e);
        throw e;
      }
      return result.output === "text" || result.output === "import-part" ? { ...result, conversation: keep(c, chat, selectors, plan, made, result, part) } : result;
    },
  };
}

// ------------------------------------------------------------------ the routes

/** What bmo.ts gives the routes below: the same checks, options and errors as for a preview. */
export interface Planning {
  /** The settings gate, the rights and the refusals of a route for these selectors, then the options a prompt is planned with. `parts`: they are planned as parts now. `cards`: for the cards of the guided import. */
  ready(c: Context, selectors: Selectors, handoff?: { write: boolean; parts?: boolean }, cards?: boolean): Promise<{ options: PlanOptions }>;
  /** 403 unless the person may run BMO here and do this with the answers that are there; no LLM is called, so "Use an LLM" does not count. */
  mayUse(c: Context, right: "draft.create" | "import"): void;
  env(c: Context): BmoEnv;
  /** For what is made with `from` and takes a while: call it before, and what it gives after. That refuses when the person's rights, or what they see, changed. */
  rightsAgain(c: Context, from: BmoEnv): () => void;
  routeOf(b: Obj): "handoff" | undefined;
  /** An error as the answer of a BMO route; one that is none of BMO's is thrown again. */
  fail(c: Context, e: unknown): Response;
}

export function registerBmoConversations(app: Hono, ctx: Ctx, chats: Chats, p: Planning): void {
  /** A route's handler: private to the person, so no browser or proxy keeps its answer, a refusal included. */
  const own =
    (status: 200 | 201, answer: (c: Context) => BmoConversation | BmoConversationList | BmoConversationDeleted | Promise<BmoConversation | ImportDraftResult | ImportCardsResult>) =>
    async (c: Context): Promise<Response> => {
      c.header("Cache-Control", "no-store");
      try {
        return c.json(await answer(c), status);
      } catch (e) {
        if (e instanceof ImportRejected) return c.json({ detail: e.message, errors: e.errors, warnings: e.warnings }, 422);
        return p.fail(c, e);
      }
    };
  const idOf = (c: Context): string => c.req.param("id") ?? "";

  /** A conversation as the caller gets it. */
  const shown = (conv: StoredConversation): BmoConversation => {
    const told = publicConversation(conv, chats.mayRead());
    return { ...told, version: chats.refFor(told.version), turns: told.turns.map((t) => (t.version === undefined ? t : { ...t, version: chats.refFor(t.version) })) };
  };

  /** A plan is being made: every part is built, some of them more than once, so one at a time in a project. */
  let planning = false;

  /**
   * Plan the turns of a question (`handoff`: for the person's own agent). Others are answered between two prompts, and a request
   * that was given up meanwhile stops there: nothing of it is stored. `cards`: for the cards of the guided import.
   */
  const plan = async (c: Context, selectors: Selectors, how: { handoff: boolean; cards: boolean }, o: Omit<SplitOptions, "deadline"> = {}): Promise<SplitPlan> => {
    const { signal } = c.req.raw; // read before the planning: the server watches the connection from then on
    const { options } = await p.ready(c, selectors, how.handoff ? { write: true, parts: true } : undefined, how.cards);
    const pause = async (ms: number) => {
      await new Promise((r) => setTimeout(r, ms));
      if (signal.aborted) throw new BmoError("refused", "The planning was cancelled, so nothing was stored.");
    };
    const notBusy = (): void => {
      if (planning) throw new BmoError("busy", "The turns of another question or import are being planned in this project. Try again in a few seconds.");
    };
    notBusy();
    const env = p.env(c);
    const again = p.rightsAgain(c, env);
    // The search has its own limit of how many go on at a time: nobody waits for its index to plan something else.
    const read = await readForSplit(env, selectors, options, { save: !ctx.readOnly, again, signal });
    notBusy();
    planning = true;
    try {
      const made = await planSplitInSteps(env, selectors, { ...options, ...read }, { ...o, deadline: Date.now() + (selectors.task === "ask" ? PLAN_MS : PLAN_IMPORT_MS) }, () => pause(0));
      // A connection closed during the last prompt is only noticed a moment later.
      await pause(GIVEN_UP_MS);
      again();
      return made;
    } finally {
      planning = false;
    }
  };

  /** Refuse before the turns are planned, which takes a while, what could not be stored after it. */
  const canStore = (store: ConversationStore): void => {
    const why = store.problem();
    if (why) throw new BmoError("refused", why);
  };

  app.get(
    PATH,
    own(200, (c) => {
      const { store } = chats.storeFor(c);
      const { conversations, skipped } = store.list(chats.mayRead());
      return { conversations: conversations.map((s) => ({ ...s, version: chats.refFor(s.version) })), skipped, problem: store.problem() };
    }),
  );

  app.get(
    `${PATH}/:id`,
    own(200, (c) => {
      const conv = chats.storeFor(c).store.get(idOf(c));
      if (!conv) throw new HttpError(404, NO_CONVERSATION);
      if (kindOf(conv) === "talk") throw new HttpError(409, `${IS_TALK}: it is under "Talk it through".`);
      return shown(conv);
    }),
  );

  app.delete(
    `${PATH}/:id`,
    own(200, (c) => {
      const id = idOf(c);
      const { store } = chats.storeFor(c);
      if (!store.delete(id)) throw new HttpError(404, NO_CONVERSATION);
      return { ok: true, ...(readBmoManifest(ctx.project.root)?.conversation === id ? { left: `${BMO_HANDOFF_FOLDER}/` } : {}) };
    }),
  );

  /** Plan an import in parts and store it as a conversation of its own. */
  const newImport = async (c: Context, b: Obj, how: { handoff: boolean; cards: boolean }): Promise<BmoConversation> => {
    const { task } = b;
    const allowed = ["task", "route", "into", ...(task === "import-level" ? ["level", "container"] : [])];
    for (const k of Object.keys(b)) if (!allowed.includes(k)) throw new HttpError(422, `"${k}" is not taken for "${String(task)}" in parts. Send only: ${allowed.join(", ")}.`);
    const { route: _route, into: _into, ...given } = b;
    const selectors = parseSelectors(given);
    if (task === "import-level" && selectors.level !== "c2" && selectors.level !== "c3")
      throw new HttpError(422, 'Only C2 and C3 are asked in parts: "level" must be c2, or c3 with the "container". C1 is asked in one request.');
    if (selectors.level === "c2" && selectors.container !== undefined) throw new HttpError(422, '"container" is only for c3.');
    const { store, owner } = chats.storeFor(c);
    canStore(store);
    const made = await plan(c, selectors, how);
    if (chats.storeFor(c).owner !== owner) throw new HttpError(401, SIGN_IN);
    const name = ctx.project.workspace.model.softwareSystems.flatMap((s) => s.containers ?? []).find((x) => x.id === selectors.container)?.name;
    const title = selectors.level === undefined ? "Relationship labels" : `Import ${selectors.level.toUpperCase()}${selectors.container === undefined ? "" : `: ${name ?? selectors.container}`}`;
    return publicConversation(store.create({ task: selectors.task, title, version: "main", ...importTurns(made, { answered: [] }) }));
  };

  app.post(
    PATH,
    own(201, async (c) => {
      const b = await objBody(c);
      const how = { handoff: p.routeOf(b) === "handoff", cards: intoCards(b) };
      if (how.cards) needCardsTask(b.task);
      if (b.task === "import-level" || b.task === "suggest-labels") return newImport(c, b, how);
      if (b.task !== "ask") throw new HttpError(422, 'Only a question can be split into turns, and an import into parts: "task" must be "ask", "import-level" or "suggest-labels".');
      if (b.turn !== undefined) throw new HttpError(422, 'Unknown field "turn": turns are planned for a question, not for a stored turn.');
      for (const k of ["sendAsIs", "localFile"]) if (b[k] !== undefined) throw new HttpError(422, `"${k}" is for one run and is not kept: give it with the preview of the turn it is for.`);
      const release = chats.reserve(c, b);
      try {
        const asked = chats.asked(c, { ...b, conversation: b.conversation ?? NEW }, ["route"]);
        const { store, owner, id, version, saw } = asked.chat!;
        canStore(store);
        // What is planned is what is stored: the question is masked before, not after.
        const typed = asked.selectors.text ?? "";
        if (typed.length > BMO_ASK_LIMITS.questionChars) throw new HttpError(422, questionTooLong(typed.length)); // before the work of masking it
        const text = textToStore(typed);
        const question: Selectors = { ...asked.selectors, text };
        const made = await plan(c, question, how);
        // The account may have been removed, with its conversations, while the turns were planned.
        if (chats.storeFor(c).owner !== owner) throw new HttpError(401, SIGN_IN);
        const conv =
          id === null
            ? store.create({ task: "ask", title: text, version, turns: turnsOf(made, { group: 1, version, saw }) })
            : store.update(id, (was) => ({ ...was, version, turns: [...was.turns, ...turnsOf(made, { group: nextN(was), version, saw })] }));
        if (!conv) throw new HttpError(404, NO_CONVERSATION);
        return shown(conv);
      } finally {
        release();
      }
    }),
  );

  app.post(
    `${PATH}/:id/plan`,
    own(200, async (c) => {
      const b = await objBody(c);
      for (const k of Object.keys(b))
        if (k !== "route" && k !== "into") throw new HttpError(422, `Unknown field "${k}"; send only "route" ("handoff", or left out for a direct run) and "into" ("cards", or left out).`);
      const how = { handoff: p.routeOf(b) === "handoff", cards: intoCards(b) };
      const { store, owner } = chats.storeFor(c);
      const id = idOf(c);
      const version = ctx.sel().ref;
      const conv = store.get(id);
      if (!conv) throw new HttpError(404, NO_CONVERSATION);
      const mayRead = chats.mayRead();
      const saw = chats.sees(version);
      const split = splitToPlan(conv, version, mayRead, chats);
      if (how.cards) needCardsTask(split.question.task);
      const held: (() => void)[] = [];
      try {
        // No turn of the split is being sent (a part may be asked again), nor a question after it, and none can be until this is done.
        for (const n of [...split.turns.map((t) => t.n), "next" as const]) held.push(reserveTurn(ctx.project.root, owner, id, n));
        const history = earlierTurns(conv, split.group, mayRead);
        const imports = split.question.task !== "ask";
        const kept = split.answered;
        const made = await plan(c, { ...split.question, ...(history.length ? { history } : {}) }, how, {
          // An import with no answer yet is planned as a new one: it may fit in one request by now.
          ...(imports && !kept.length ? {} : { answered: kept.flatMap(unitsOf), restAnswered: kept.some((t) => t.selectors.part!.rest) }),
          first: kept.length + 1,
        });
        if (!made.parts.length && !kept.length) throw new BmoError("refused", "Nothing of this question is left to ask about.");
        if (!made.parts.length && !split.waiting.length) throw new HttpError(409, "Every part has its answer and nothing new has come, so there is nothing to plan again.");
        const next = store.update(id, (was) => {
          const now = splitToPlan(was, version, mayRead, chats);
          if (JSON.stringify(now.waiting) !== JSON.stringify(split.waiting) || (imports && JSON.stringify(now.answered) !== JSON.stringify(kept))) throw new HttpError(409, CHANGED);
          if (imports) return { ...was, ...importTurns(made, now) };
          return { ...was, version, turns: [...was.turns.filter((t) => t.n < now.group), ...turnsOf(made, { group: now.group, kept: now.answered, version, saw })] };
        });
        if (!next) throw new HttpError(404, NO_CONVERSATION);
        return shown(next);
      } finally {
        for (const release of held) release();
      }
    }),
  );

  /** What dp makes of the answers an import in parts has: `use` is given the conversation while none of its parts can be sent. */
  const ofParts =
    <T>(what: "draft" | "cards", use: (c: Context, store: ConversationStore, conv: StoredConversation) => T) =>
    async (c: Context): Promise<T> => {
      const words = what === "draft" ? "the draft is made from the answers of the conversation" : "the answers of the conversation are added to the questions of the guided import";
      for (const k of Object.keys(await objBody(c))) throw new HttpError(422, `Unknown field "${k}"; send an empty object: ${words}.`);
      p.mayUse(c, what === "draft" ? "draft.create" : "import");
      const { store, owner } = chats.storeFor(c);
      const id = idOf(c);
      const conv = store.get(id);
      if (!conv) throw new HttpError(404, NO_CONVERSATION);
      if (!conv.turns.some((t) => kindOf(t) === "import"))
        throw new HttpError(
          409,
          `${kindOf(conv) === "talk" ? IS_TALK : "This conversation holds a question"}: ${what === "draft" ? "a draft is made from the parts of an import" : "only the parts of an import are added to the questions of the guided import"}.`,
        );
      const held: (() => void)[] = [];
      try {
        // A part whose answer is on its way would be missing from the result without a word.
        for (const t of conv.turns) held.push(reserveTurn(ctx.project.root, owner, id, t.n));
        return use(c, store, conv);
      } finally {
        for (const release of held) release();
      }
    };

  /**
   * The answers the parts have, as one import file (no LLM), with what cannot be used of them said in warnings; refused when nothing is
   * left of it. The paths in it are not looked at: a draft and the cards each have their own rule.
   */
  const mergedAnswer = (conv: StoredConversation, what: "draft" | "cards") => {
    const nothing = `so there is nothing to ${what === "draft" ? "make a draft of" : "add to the questions"}.`;
    const answered = conv.turns.filter((t) => t.file);
    if (!answered.length) throw new HttpError(409, `No part of this import has an answer yet, ${nothing}`);
    const { task, level, container } = answered[0]!.selectors;
    const { project, disk } = ctx;
    const notes: FieldError[] = [];
    let setup = null;
    if (task === "import-level") {
      try {
        setup = levelSetup(project, disk, { level: level!, ...(container === undefined ? {} : { container }) });
      } catch (e) {
        // The draft can be made without the scan: only an end that is still a candidate cannot be looked up. The cards are the scan's.
        if (!(e instanceof ModelError) || what === "cards") throw e;
        notes.push({ pointer: "", message: `dP could not look up the candidates of the scan: ${e.message}` });
      }
    }
    project.reloadIfChanged();
    const merged = mergedImport(
      answered.map((t) => ({ index: t.split!.index!, file: t.file! })),
      project.workspace,
      setup,
    );
    let { file } = merged;
    const warnings = [...notes, ...merged.warnings];
    if (task === "suggest-labels") {
      const labels = labelsStillWanted(file, project.workspace);
      if (!labels.file.relationships.length) throw new HttpError(409, `None of these relationships needs a label any more, ${nothing}`);
      ({ file } = labels);
      warnings.push(...labels.warnings);
    } else if (!proposes(file)) {
      // An answer may hold only questions, which the checklist gets. A draft with no change in it is not one to report as ready.
      if (answered.some((t) => proposes(t.file!)))
        throw new ImportRejected([{ pointer: "", message: `Nothing that the parts propose fits the model as it is now, ${nothing} The warnings say why.` }], warnings);
      if (!file.questions?.length && !file.assumptions?.length) throw new HttpError(409, `The answers of the parts propose nothing, ${nothing}`);
    }
    /** What all of the answers have in common, or null. */
    const same = (of: (t: StoredTurn) => string | null | undefined): string | null => {
      const all = new Set(answered.map((t) => of(t) ?? null));
      return all.size === 1 ? [...all][0]! : null;
    };
    return {
      ...{ task, level, container, answered, file, warnings },
      template: [...new Set(answered.flatMap((t) => t.template ?? []))].join(", "),
      backend: same((t) => t.provider),
      model: same((t) => t.model),
    };
  };

  /** One draft of the answers the parts have (no LLM), and a note of it in the conversation. */
  const draftOf = (c: Context, store: ConversationStore, conv: StoredConversation): ImportDraftResult => {
    const { project, drafts, disk } = ctx;
    const { task, level, answered, backend, model, ...merged } = mergedAnswer(conv, "draft");
    const there = withoutGonePaths(merged.file, withoutOwnFolders(project, disk));
    const warnings = [...merged.warnings, ...there.warnings];
    const used = answered.map((t) => t.split!.index!);
    let made: ImportDraftResult;
    try {
      made = makeImportDraft({ project, drafts, disk }, there.file, {
        task,
        level,
        parts: { of: conv.turns.length, used },
        backend,
        model,
        author: ctx.who(c).user?.name,
      });
    } catch (e) {
      throw e instanceof ImportRejected ? new ImportRejected(e.errors, [...warnings, ...e.warnings]) : e;
    }
    try {
      store.update(conv.id, (was) => ({ ...was, draft: { id: made.draftId, at: new Date().toISOString(), parts: used } }));
    } catch (e) {
      // The draft is made; a conversation that cannot be written must not hide it.
      logError("designPerspectives: the draft of a BMO conversation could not be noted in it:", e);
    }
    return { ...made, warnings: [...warnings, ...made.warnings] };
  };

  /** The same answers on the cards of the guided import. Nothing of it is noted in the conversation, which stays as it is, and private. */
  const cardsOf = (c: Context, _store: ConversationStore, conv: StoredConversation): ImportCardsResult => {
    needCards(ctx);
    const { task, level, container, file, warnings, template, backend, model } = mergedAnswer(conv, "cards");
    needCardsTask(task); // a level or the labels, as `kindOf` says
    // Each part was looked through for what may not be stored when its answer was kept.
    return { cards: putOnCards(ctx, c, { task, ...(level ? { level } : {}), ...(container ? { container } : {}), template, backend, model }, file, warnings) };
  };

  app.post(`${PATH}/:id/draft`, own(200, ofParts("draft", draftOf)));
  app.post(`${PATH}/:id/cards`, own(200, ofParts("cards", cardsOf)));
}

/**
 * BMO in the guided import (COD-17), pure: where each suggestion stands on a card, what its button says and does, which pages hold
 * one, how BMO is asked from here, and what an answer to one of BMO's questions changes on the checklist. Nothing of BMO is an
 * answer: a button fills a field, and the person saves it. Everything says that it is BMO's, and what dp did not check says so.
 */

import {
  DONT_KNOW,
  type BmoStatus,
  type ChecklistStatus,
  type FieldError,
  type FilledCard,
  type FilledField,
  type InterviewAnswerInput,
  type InterviewBmo,
  type InterviewCard,
  type InterviewChoice,
  type InterviewOption,
  type InterviewPage,
  type InterviewSection,
  type InterviewSuggestion,
  type InterviewTicks,
  type InterviewValue,
  type KeyCodeEntry,
} from "../../../src/shared/types.js";
import { readBmoId } from "../../../src/shared/interviewIds.js";
import type { PartsOf } from "../common/importPartsText.js";
import { sameEntry } from "../panels/keyCodeText.js";
import { choiceOf, fieldValue, isLeft, keyCodeText, sameText, withField, withPending, type CardDraft } from "./interviewText.js";

export const FILLED_TEXT = "Filled in. Not saved yet.";
/** The two ways to say that dp stands behind none of it. */
export const POINTS_TITLE = "What BMO points to";
export const NOT_CHECKED = "dp did not check what is written there.";
export const ALSO_HOW = "To link them, use the element panel after you apply the draft.";
export const NEEDS_CHECKLIST = "Answering these needs the checklist permission.";
export const SHOWN_TO_ALL = "Everyone who can open this project sees them.";
/** How many files are in view; the others are folded below them. */
export const PATHS_SHOWN = 8;

// ---------------------------------------------------------------- what stands on a card

/** What BMO says about one of dp's cards. */
export interface CardHints {
  list: readonly InterviewSuggestion[];
  /** Files BMO counts to it beyond the card's own: shown, never written. */
  also: readonly string[];
}
export const NO_HINTS: CardHints = { list: [], also: [] };

export function hintsByCard(bmo: InterviewBmo | undefined): ReadonlyMap<string, CardHints> {
  const out = new Map<string, { list: InterviewSuggestion[]; also: string[] }>();
  const of = (card: string) => {
    let there = out.get(card);
    if (!there) out.set(card, (there = { list: [], also: [] }));
    return there;
  };
  for (const s of bmo?.suggestions ?? []) of(s.card).list.push(s);
  for (const a of bmo?.also ?? []) of(a.card).also.push(...a.paths);
  return out;
}

/** A suggestion with the answer and the field it is for. */
export interface PlacedSuggestion {
  s: InterviewSuggestion;
  /** The other answer it belongs to ("Yes, under another name"); null: a field of the card as it stands. */
  choice: InterviewChoice<InterviewOption[]> | null;
  /** Null: the answer itself is what BMO suggests ("Yes, but the other way round"). */
  field: FilledField | null;
  /** The field is one of the card, also where `choice` is set: the words for a line that goes the other way round. */
  own: boolean;
  /** The option to tick or to pick. */
  option: InterviewOption | null;
}

/** The suggestions the card has a place for: one for an answer, a field or an option that is not there says nothing. */
export function placed(card: Pick<FilledCard, "choices" | "fields">, hints: CardHints): PlacedSuggestion[] {
  return hints.list.flatMap((s): PlacedSuggestion[] => {
    const choice = s.choice === undefined ? null : choiceOf(card, s.choice);
    if (s.choice !== undefined && !choice) return [];
    if (s.field === undefined) return choice ? [{ s, choice, field: null, own: false, option: null }] : [];
    const named = (f: FilledField) => f.key === s.field;
    const theirs = choice?.fields?.find(named);
    const field = theirs ?? card.fields.find(named);
    const v = s.value;
    if (!field || v === undefined) return [];
    const at = { s, choice, field, own: !theirs };
    if (typeof v === "string") return field.kind === "text" ? [{ ...at, option: null }] : [];
    if (Array.isArray(v)) return field.kind === "keyCode" ? [{ ...at, option: null }] : [];
    const option = field.kind === "ticks" || field.kind === "pick" ? field.options.find((o) => o.id === v.tick) : undefined;
    return option ? [{ ...at, option }] : [];
  });
}

/** The places of a card's suggestions while `choice` is picked: below their field where it is on the screen, else below the answer they belong to. */
export function hintPlaces(all: readonly PlacedSuggestion[], choice: string | null) {
  // Where BMO suggests an answer itself, what it says for that answer's fields comes once it is picked: one step at a time.
  const steps = new Set(all.flatMap((p) => (p.choice && !p.field ? [p.choice.key] : [])));
  const below = all.filter((p) => p.choice && (!p.field || (p.choice.key !== choice && !steps.has(p.choice.key))));
  return {
    /** `of`: the answer whose fields these are; null: the card's own. */
    field: (key: string, of: string | null) => all.filter((p) => p.field?.key === key && (of === null ? p.own && (!p.choice || p.choice.key === choice) : !p.own && p.choice?.key === of)),
    /** Below an answer that is not picked, or that has no field for it. */
    answer: (key: string) => below.filter((p) => p.choice!.key === key),
    /** The same for all answers together, on a page of rows. */
    answers: below,
  };
}

/** What it says of its field, piece by piece (a file is one): whether a value of the field has it. */
function piecesOf(p: PlacedSuggestion): ((now: InterviewValue) => boolean)[] {
  const { value } = p.s;
  const id = p.option?.id;
  if (id !== undefined) return [(now) => (typeof now === "string" ? now === id : (now as InterviewTicks).yes.includes(id))];
  if (typeof value === "string") return [(now) => sameText(now as string, value)];
  return (value as KeyCodeEntry[]).map((e) => (now) => (now as KeyCodeEntry[]).some((x) => sameEntry(x, e)));
}

/** The answer on screen says it already, so its line goes. */
export function heldBy(draft: Pick<CardDraft, "choice" | "values">, p: PlacedSuggestion): boolean {
  if (p.choice && draft.choice !== p.choice.key) return false;
  if (!p.field) return true;
  const now = fieldValue(p.field, draft.values);
  return piecesOf(p).every((has) => has(now));
}

/**
 * Something a button of BMO's put here stands on the screen and is not stored, so a move asks before it takes the place of the
 * answer. `used`: what the buttons were pressed for. A text the person wrote over it is theirs.
 */
export function holdsBmo(draft: CardDraft, base: CardDraft, used: readonly PlacedSuggestion[]): boolean {
  return used.some((p) => {
    const picked = p.choice !== null && draft.choice === p.choice.key;
    if (picked && base.choice !== draft.choice) return true;
    // A field of another answer is not on the screen, and no save sends it.
    if (!p.field || (!p.own && !picked)) return false;
    const [now, was] = [fieldValue(p.field, draft.values), fieldValue(p.field, base.values)];
    return piecesOf(p).some((has) => has(now) && !has(was));
  });
}

type FileList = Extract<FilledField, { kind: "keyCode" }>;
/** The files of a list, with the one that is picked and not added yet: the person has it. */
const filesIn = (f: FileList, draft: CardDraft): KeyCodeEntry[] => fieldValue(f, withPending({ choices: [], fields: [f] }, draft).values) as KeyCodeEntry[];
/** A press on its button puts something in: files join a list that can be full. */
export const hasRoom = (draft: CardDraft, p: PlacedSuggestion): boolean => p.field?.kind !== "keyCode" || filesIn(p.field, draft).length < p.field.max;

/**
 * The card's draft after a press on the button: the answer the suggestion belongs to is picked, the field holds BMO's value, and
 * nothing is saved. A tick and files join what is there, and such a list is BMO's (`filled`) only where there was none. `row`: on a
 * page of rows what is filled in is an answer, as what is typed there is: the first one.
 */
export function takeHint(card: Pick<FilledCard, "choices" | "fields">, draft: CardDraft, p: PlacedSuggestion, row = false): CardDraft {
  const none = draft.choice === null || draft.choice === DONT_KNOW;
  const choice = p.choice ? p.choice.key : none ? (row ? (card.choices[0]?.key ?? null) : null) : draft.choice;
  // A name is seen as unsaved by itself; an answer or a tick is not.
  const next: CardDraft = { ...draft, choice, ...(p.choice && (!p.field || p.option) ? { picked: p.choice.key } : {}) };
  if (!p.field) return next;
  const put = (v: InterviewValue): CardDraft => ({ ...next, values: { ...draft.values, [p.field!.key]: v } });
  if (p.option) {
    if (p.field.kind === "pick") return put(p.option.id);
    const { yes, no } = fieldValue(p.field, draft.values) as InterviewTicks;
    const id = p.option.id;
    return put({ yes: yes.includes(id) ? yes : [...yes, id], no: no.filter((x) => x !== id) });
  }
  const { key } = p.field;
  const asBmo = (d: CardDraft): CardDraft => ({ ...d, filled: { ...draft.filled, [key]: d.values[key]! } });
  if (p.field.kind !== "keyCode") return asBmo(put(p.s.value as string));
  const has = filesIn(p.field, draft);
  const more = (p.s.value as KeyCodeEntry[]).filter((e) => !has.some((x) => sameEntry(x, e)));
  const joined = withField(next, key, [...has, ...more.slice(0, Math.max(0, p.field.max - has.length))], "");
  return has.length === 0 ? asBmo(joined) : joined;
}

/** The line: `BMO suggests “Payments”`. */
export function hintLine(p: PlacedSuggestion): string {
  if (p.option) return `BMO suggests “${p.option.label}”`;
  if (!p.field) return `BMO suggests the answer “${p.choice!.label}”`;
  return typeof p.s.value === "string" ? `BMO suggests “${p.s.value}”` : `BMO suggests ${(p.s.value as KeyCodeEntry[]).map(keyCodeText).join(", ")}`;
}
/** The same where it does not stand below its field: with the field it is for. `below`: it stands below the answer it belongs to, which need not be said again. */
export const hintRead = (p: PlacedSuggestion, below = false): string => (p.field ? `${p.field.label}${p.own && p.choice && !below ? ` (“${p.choice.label}”)` : ""}: ${hintLine(p)}` : hintLine(p));

export function hintButton(p: PlacedSuggestion): string {
  if (p.option) return `${p.field!.kind === "ticks" ? "Tick" : "Pick"} ${p.option.label}`;
  if (!p.field) return "Use this direction";
  if (p.field.kind === "keyCode") return "Use these files";
  return p.choice && p.field.key === "name" ? "Use this name" : "Use this";
}
/** The button's name for a screen reader: what it says, then the field and the card, as the field itself is named. */
export const hintName = (p: PlacedSuggestion, card: string): string => `${hintButton(p)}: what BMO suggests for ${p.field ? `${p.field.label}, ` : ""}${card}`;

/** What to call a card in a sentence. */
export const cardLabel = (c: Pick<FilledCard, "name" | "question">): string => c.name ?? c.question;

// ---------------------------------------------------------------- cards that are BMO's own

/** A thing or a line only BMO found, or one of BMO's questions. */
export const isBmoCard = (c: Pick<InterviewCard, "basis">): boolean => c.basis === "bmo";
/** One of BMO's questions: an item of the checklist. */
export const isCheckCard = (id: string): boolean => readBmoId(id)?.kind === "check";
/** The words on a card of BMO's, or null for one of dp's. */
export const bmoPill = (c: Pick<InterviewCard, "basis" | "id">): string | null => (!isBmoCard(c) ? null : isCheckCard(c.id) ? "BMO asks" : "BMO suggests");

/** Whose text a field starts with: dp's, BMO's, or what a person wrote at the question on the checklist before. */
export const proposedBy = (c: Pick<InterviewCard, "basis" | "id">): keyof typeof PROPOSED => (isCheckCard(c.id) ? "before" : isBmoCard(c) ? "bmo" : "dp");
/** `read`: above the text where nothing can be changed; `line`: beside it, once the field says something else; `name`: of the button that brings it back. */
export const PROPOSED = {
  dp: { read: "dp would write this:", line: "dp proposes", button: "Use it", name: "Use it: what dp proposes for" },
  bmo: { read: "BMO suggests this:", line: "BMO suggests", button: "Use this", name: "Use this: what BMO suggests for" },
  before: { read: "Written before:", line: "Written before:", button: "Use this", name: "Use this: what was written before for" },
} as const;

/** A page with something of BMO's on it, in the words of its cards; null: nothing. */
export function pageMark(section: Pick<InterviewSection, "cards">, page: InterviewPage, hints: ReadonlyMap<string, CardHints>): string | null {
  const here = new Set(page.cards);
  const own = section.cards.find((c) => here.has(c.id) && isBmoCard(c));
  if (own) return bmoPill(own);
  return page.cards.some((id) => (hints.get(id)?.list.length ?? 0) > 0) ? "BMO suggests" : null;
}

/** What the page says of BMO's answers about a part: sentences of the server. */
export const notesOf = (bmo: InterviewBmo | undefined, section: string): string[] => (bmo?.notes ?? []).flatMap((n) => (n.section === section || n.section === "" ? [n.text] : []));

/** The checklist change that an answer to one of BMO's questions is; null: the answer is taken away. An empty `answer` clears an older one. */
export function checklistChange(a: InterviewAnswerInput | null): { status: ChecklistStatus; answer: string } {
  if (!a) return { status: "open", answer: "" };
  const text = Object.values(a.values ?? {}).find((v): v is string => typeof v === "string") ?? "";
  if (a.choice === DONT_KNOW) return { status: "skipped", answer: "" };
  // "That is right" agrees with what BMO assumed: a correction given before it does not go to BMO any more.
  if (a.choice === "yes") return { status: "done", answer: "" };
  return { status: a.choice === "no" ? "wrong" : "done", answer: text };
}

// ---------------------------------------------------------------- asking

/** BMO can be asked about this part: a level, and at C3 one container ("which containers to look inside" is no level of its own). */
export const askable = (s: Pick<InterviewSection, "level" | "container" | "state">): boolean => s.state === "open" && s.level !== null && (s.level !== "c3" || !!s.container);
/** A line of the model still waits for a label here. */
export const asksLabels = (s: Pick<InterviewSection, "cards" | "state">): boolean => s.state === "open" && s.cards.some((c) => isLeft(c) && /^rel:.*~label$/s.test(c.id));

/** What BMO is asked from a part of the interview. */
export type AskWhat = { task: "import-level"; level: "c1" | "c2" | "c3"; container?: string } | { task: "suggest-labels" };
export const askOf = (s: Pick<InterviewSection, "level" | "container">): AskWhat => ({
  task: "import-level",
  level: s.level as "c1" | "c2" | "c3",
  ...(s.container ? { container: s.container.id } : {}),
});
/** The same as what can be asked in parts; null: persons and systems have none. */
export const partsOf = (w: AskWhat): PartsOf | null =>
  w.task === "suggest-labels" ? { task: w.task } : w.level === "c1" ? null : { task: w.task, level: w.level, ...(w.container ? { container: w.container } : {}) };

/** `sheet`: dp asks the LLM. `own`: the person's own agent or chat app; `why` stands above the steps, `connect` with the way to an LLM. */
export type AskMode = { how: "off" } | { how: "sheet" } | { how: "own"; why: string | null; connect: boolean };

export const NO_LLM = "No LLM is connected. Use your own coding agent or chat app here";
export const COMMAND_CANNOT = "Your command cannot do an import. Use your own coding agent or chat app here.";
/** `mode`: `llmMode(status)` of common/bmoConnect.ts, which needs a browser. `mayRun`: the person holds `bmo.run`; without it only the way through their own agent is theirs. */
export function askMode(status: Pick<BmoStatus, "enabled" | "route" | "fake" | "canRun">, mode: "off" | "connect" | "handoff" | "direct" | "blocked", mayRun: boolean): AskMode {
  if (!status.enabled) return { how: "off" };
  const own = (why: string | null = null, connect = false): AskMode => ({ how: "own", why, connect });
  if (!mayRun) return own();
  if (mode === "handoff") return own();
  if (status.route === "command" && !status.fake) return own(COMMAND_CANNOT);
  if (mode === "direct") return { how: "sheet" };
  return mode === "connect" ? own(NO_LLM, true) : own(status.canRun.reason ?? null);
}

/** "BMO's last answer: 1/2/2026, 10:00 (model-x), asked by anna." */
export const runText = (run: InterviewBmo["runs"][string], when: string): string => `BMO's last answer: ${when}${run.model ? ` (${run.model})` : ""}${run.by ? `, asked by ${run.by}` : ""}.`;

/**
 * The problems of a reply for a person who does not see where they stand: the name of the field (null: the reply as a whole), and one
 * line for the same problem in several places. The full places are in the text to copy.
 */
export function problemLines(items: readonly FieldError[]): { field: string | null; message: string; times: number }[] {
  const out = new Map<string, { field: string | null; message: string; times: number }>();
  for (const { pointer, message } of items) {
    // "/objects/3/technologies/0" is about "technologies", "/objects/3" about "objects".
    const names = pointer.split("/").filter((x) => x && !/^\d+$/.test(x));
    const field = names.at(-1) ?? null;
    const key = JSON.stringify([field, message]);
    const seen = out.get(key);
    if (seen) seen.times++;
    else out.set(key, { field, message, times: 1 });
  }
  return [...out.values()];
}

/** The end of BMO's own part: nothing is built from it. */
export const CHECK_END = "Your answers go onto the checklist. BMO reads them when you ask it again.";

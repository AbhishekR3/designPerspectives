/**
 * The guided import's words and rules (COD-17), pure: where an address leads, what is next, the counts in words, what an answer
 * holds, and what a key does. The page draws every card from its data alone: nothing here knows a kind of card.
 *
 * A **draft** (`CardDraft`) is what a person has done to one card and not saved. It keeps only the values they touched or that are
 * stored; every other field shows dp's own value (`fieldValue`), so a proposal that changes is seen at once.
 */

import {
  DONT_KNOW,
  type FieldError,
  type FilledCard,
  type FilledField,
  type InterviewAnswerInput,
  type InterviewCard,
  type InterviewChoice,
  type InterviewColumn,
  type InterviewDropped,
  type InterviewFileRef,
  type InterviewOption,
  type InterviewPage,
  type InterviewRejected,
  type InterviewResponse,
  type InterviewSave,
  type InterviewSection,
  type InterviewSummary,
  type InterviewTicks,
  type InterviewValue,
  type KeyCodeEntry,
  type LevelAnalysis,
} from "../../../src/shared/types.js";
import { readBmoId } from "../../../src/shared/interviewIds.js";
import { filledCard } from "../../../src/shared/interviewOptions.js";
import { keyCodeLabel, sameEntry } from "../panels/keyCodeText.js";

/** The label of the answer every card takes too (the server's `DONT_KNOW_LABEL`; a test keeps them the same). */
export const DONT_KNOW_LABEL = "I don't know";
/** The part about the system as a whole: no level, so BMO is not asked about it. */
export const ABOUT_SECTION = "about";
/** The part with BMO's questions: they are items of the checklist, and no draft is made of it. */
export const BMO_SECTION = "bmo";
/** Limits of the server (`INTERVIEW_LIMITS`; a test keeps them the same). */
export const NOTE_MAX = 2_000;
export const CONTEXT_MAX = 5_000;
export const FILES_MAX = 10;
/** An option a person typed: `new:<text>`. */
export const TYPED = "new:";

const plural = (n: number, word: string, many = `${word}s`): string => `${n} ${n === 1 ? word : many}`;

// ---------------------------------------------------------------- where an address leads

export interface InterviewPlace {
  section: InterviewSection;
  /** Its place in `section.pages`; null: the part's own page. */
  at: number | null;
  /** The row a card's own address names, on a page with a row per card. */
  row: string | null;
  /** The address names a question that is not there. */
  gone: boolean;
}

/** The part and the question an address names, or null when the part is not there. */
export function placeIn(sections: readonly InterviewSection[], section: string, page: string | null): InterviewPlace | null {
  const s = sections.find((x) => x.id === section);
  if (!s) return null;
  if (page === null) return { section: s, at: null, row: null, gone: false };
  const own = s.pages.findIndex((p) => p.id === page);
  if (own >= 0) return { section: s, at: own, row: null, gone: false };
  const holds = s.pages.findIndex((p) => p.cards.includes(page));
  return holds >= 0 ? { section: s, at: holds, row: page, gone: false } : { section: s, at: null, row: null, gone: true };
}

/** The level an answer without a question belongs to. The ID of a thing main had does not say: only a part has an owner, only a component files to open first, and C1 stands for the rest. */
function levelOf({ id, also = [] }: Pick<InterviewDropped, "id" | "also">): string {
  const bmo = readBmoId(id);
  if (bmo && bmo.kind !== "check") return bmo.section.slice(0, 2);
  if (!/^(el|rel):/.test(id)) return id.split(":")[0]!; // split gives one piece at least
  const has = (suffix: string): boolean => [id, ...also].some((x) => x.endsWith(suffix));
  return has("~files") ? "c3" : has("~owner") ? "c2" : "c1";
}
/** The answers without a question that a part lists: those of its level. The containers share theirs, so the first part of the level has them, and each stands in one place. */
export const droppedIn = (sections: readonly Pick<InterviewSection, "id">[], section: string, dropped: readonly InterviewDropped[]): InterviewDropped[] =>
  dropped.filter((d) => (sections.find((s) => s.id.split(":")[0] === levelOf(d)) ?? sections[0])?.id === section);

/** Where the guided import opens: where the person left off, else a part whose draft can be made, else the first part. */
export function startOf(data: Pick<InterviewResponse, "sections" | "resume">): { section: string; page: string | null } | null {
  if (data.resume) return data.resume;
  const all = data.sections ?? [];
  const s = all.find((x) => x.ready > 0 && !x.draft) ?? all.find((x) => x.state === "open") ?? all[0];
  return s ? { section: s.id, page: null } : null;
}

export const isLeft = (c: Pick<FilledCard, "state">): boolean => c.state === "open" || c.state === "changed";

const byId = (s: Pick<InterviewSection, "cards">): Map<string, InterviewCard> => new Map(s.cards.map((c) => [c.id, c]));

/** Made once per card, so that a card is the same object for as long as the server's answer is. */
const filled = new WeakMap<InterviewCard, FilledCard>();
/** A card with the options its fields only name (`InterviewSection.lists`). */
export function cardIn(section: Pick<InterviewSection, "lists">, card: InterviewCard): FilledCard {
  let there = filled.get(card);
  if (!there) filled.set(card, (there = filledCard(card, section.lists)));
  return there;
}

/** The cards of a page, in its order. */
export function cardsOf(section: Pick<InterviewSection, "cards" | "lists">, page: InterviewPage): FilledCard[] {
  const all = byId(section);
  return page.cards.flatMap((id) => {
    const c = all.get(id);
    return c ? [cardIn(section, c)] : [];
  });
}

export type PageState = "left" | "unknown" | "answered";
export function pageState(cards: readonly Pick<FilledCard, "state">[]): PageState {
  return cards.some(isLeft) ? "left" : cards.some((c) => c.state === "unknown") ? "unknown" : "answered";
}

/**
 * The page to go on with after `page` (null: from the start): the next one with something left, wrapping round. Null when
 * nothing is left but, perhaps, `page` itself.
 */
export function nextOpen(section: Pick<InterviewSection, "pages" | "cards">, page: string | null): string | null {
  const all = byId(section);
  const from = page === null ? -1 : section.pages.findIndex((p) => p.id === page || p.cards.includes(page));
  const n = section.pages.length;
  for (let k = 1; k <= n; k++) {
    const p = section.pages[(from + k + n) % n]!;
    if (p.id !== page && p.cards.some((id) => all.has(id) && isLeft(all.get(id)!))) return p.id;
  }
  return null;
}

/**
 * The part to go on with after a part's draft reached the main model: the next open one with something left, else one before it,
 * else the same one again (its draft can bring new questions, but they never hold back the next level). BMO's questions come last.
 */
export function nextSection(sections: readonly InterviewSection[], after: string): InterviewSection | null {
  const i = sections.findIndex((s) => s.id === after);
  if (i < 0) return null;
  const open = [...sections.slice(i + 1), ...sections.slice(0, i + 1)].filter((s) => s.state === "open" && s.counts.left > 0);
  return open.find((s) => s.id !== BMO_SECTION) ?? open[0] ?? null;
}

/** "Go on with the containers (C2)": the words of the link after a draft is applied. */
export function goOnText(s: Pick<InterviewSection, "level" | "container" | "title"> & { id?: string }): string {
  if (s.id === BMO_SECTION) return "Go on with BMO's questions";
  if (s.container) return `Go on with the parts of ${s.container.name} (C3)`;
  return s.level === "c2" ? "Go on with the containers (C2)" : s.level === "c3" ? "Go on with the components (C3)" : `Go on with ${s.title}`;
}

/**
 * Where the page of BMO's questions leads, and the words of the link: to answers that wait for their draft first, where the person
 * can make one (`may`), else to the next part with something left.
 */
export function afterBmo(sections: readonly InterviewSection[], may: boolean): { to: InterviewSection; text: string } | null {
  const waits = may ? sections.find(canBuild) : undefined;
  const to = waits ?? nextSection(sections, BMO_SECTION);
  if (!to || to.id === BMO_SECTION) return null;
  const { container, title, ready, counts } = to;
  return { to, text: waits && counts.left === 0 ? `Build the draft of ${container ? `the parts of ${container.name}` : title} (${plural(ready, "answer")} ready)` : goOnText(to) };
}

// ---------------------------------------------------------------- counts in words

export const positionText = (at: number, total: number): string => `Question ${at + 1} of ${total}`;

/** The second line, where a page holds several decisions; null where it would only say the first line again. `alone`: no line about the questions stands above it. */
export const cardsText = (c: InterviewSection["counts"], alone = false): string | null =>
  c.cards.total === c.total ? null : `${alone ? "The questions" : "They"} hold ${plural(c.cards.total, "single answer")}, ${c.cards.left === 0 ? "none" : c.cards.left} left.`;

/** Something is still open, and an answer that may be given adds questions. */
export const canGrow = (s: Pick<InterviewSection, "cards">): boolean => s.cards.some(isLeft) && s.cards.some((c) => c.state !== "inModel" && c.choices.some((x) => x.opens));

export const growText = (total: number): string => `${plural(total, "question")} so far; some answers add more.`;

/** Null when the floor added none. */
export const standingText = (n: number): string | null => (n === 0 ? null : `${plural(n, "general question")} added, because the scan found little to ask about.`);

export const doneOf = (c: InterviewSection["counts"]): number => c.answered + c.unknown;

/** How a part of the interview stands, for the list of parts. */
export function sectionWords(s: Pick<InterviewSection, "state" | "counts">): string {
  if (s.state === "waiting") return "waits";
  if (s.state === "off") return "not asked";
  if (s.state === "final") return "final";
  return `${doneOf(s.counts)} of ${s.counts.total}`;
}

/** A draft can be made of this part now: About has none of its own (it goes into C1), and "look inside" has one per container. */
export const canBuild = (s: Pick<InterviewSection, "level" | "container" | "blocked" | "draft" | "ready">): boolean =>
  s.level !== null && (s.level !== "c3" || !!s.container) && !s.blocked && !s.draft && s.ready > 0;

/** The end of a part: what is open, and that building need not wait for it. `may`: the person can build, and has something to build. */
export function endText(c: InterviewSection["counts"], may: boolean): string {
  if (c.total === 0) return "There is nothing to ask here.";
  if (c.left === 0) return c.total === 1 ? "The question is answered." : `All ${c.total} questions are answered.`;
  return `${plural(c.left, "question")} ${c.left === 1 ? "is" : "are"} still open.${may ? " You can build now; what is open stays “left”." : ""}`;
}

/** What a build does. `sections`: the containers come next only where they are asked at all. */
export const buildText = (s: Pick<InterviewSection, "level">, sections: readonly Pick<InterviewSection, "level" | "state">[]): string =>
  `dp makes a draft from your approved answers. Nothing reaches the main model until you review and apply it.${
    s.level === "c1" && sections.some((x) => x.level === "c2" && x.state !== "off") ? " After that, dp asks about the containers (C2)." : ""
  }`;

const SUMMARY_NAMES = { about: "About", c1: "C1", c2: "C2", c3: "C3" } as const;
/**
 * "23 questions waiting: About 4, C1 12, C2 7" on the Import page; "7 questions waiting in C3" where only one level has any. What
 * is in no level are BMO's own questions.
 */
export function waitingText(s: InterviewSummary): string {
  if (s.questions === 0) return "Every question dp has now is answered.";
  const left = (Object.keys(SUMMARY_NAMES) as (keyof typeof SUMMARY_NAMES)[]).flatMap((k) => (s.levels[k].left > 0 ? [{ name: SUMMARY_NAMES[k] as string, n: s.levels[k].left }] : []));
  const bmo = s.questions - left.reduce((n, l) => n + l.n, 0);
  if (bmo > 0 && left.length === 0) return `${plural(bmo, "question")} from BMO waiting`;
  if (bmo > 0) left.push({ name: "BMO", n: bmo });
  const where = left.length === 0 ? "" : left.length === 1 ? ` in ${left[0]!.name}` : `: ${left.map((l) => `${l.name} ${l.n}`).join(", ")}`;
  return `${plural(s.questions, "question")} waiting${where}`;
}

/** The candidates of the readiness table's levels: not the source files (C4), and not the questions about the system, which have a line of their own. */
export function levelsLeft(levels: readonly Pick<LevelAnalysis, "level" | "inScope" | "candidates" | "undecided">[]): { candidates: number; undecided: number } {
  const all = levels.filter((l) => l.inScope && l.level !== "c4");
  return { candidates: all.reduce((n, l) => n + l.candidates, 0), undecided: all.reduce((n, l) => n + l.undecided, 0) };
}
export function leftText({ candidates, undecided }: { candidates: number; undecided: number }): string {
  if (candidates === 0) return "No candidates to decide";
  if (undecided > 0) return `${candidates - undecided} of ${plural(candidates, "candidate")} decided`;
  return candidates === 1 ? "The one candidate is decided" : `All ${candidates} candidates decided`;
}

/** What the page says after a save. `before`, `now`: how many questions the part had and has. */
export function savedText(answers: number, before: number, now: number): string {
  const more = now - before;
  return `${answers === 1 ? "Saved." : `${answers} answers saved.`}${more > 0 ? ` ${plural(more, "question")} added.` : ""}`;
}

/** "6 found, 4 not answered" beside a group's title; "6 questions" where they are not about something the scan found. */
export function groupText(cards: readonly Pick<FilledCard, "state" | "basis">[]): string {
  const left = cards.filter(isLeft).length;
  const found = cards.some((c) => c.basis !== "standing" && c.basis !== "person" && c.basis !== "bmo");
  return `${found ? `${cards.length} found` : plural(cards.length, "question")}, ${left === 0 ? "all answered" : `${left} not answered`}`;
}

/** The same for a page with a row per card, which is one question. */
export function rowsText(cards: readonly Pick<FilledCard, "state">[]): string {
  const left = cards.filter(isLeft).length;
  return `${plural(cards.length, "row")}, ${left === 0 ? "all answered" : `${left} not answered`}`;
}

/** Why "Approve all of these" leaves some out, or null. */
export const ownAnswerText = (n: number): string | null =>
  n === 0 ? null : n === 1 ? "1 more needs its own answer: dp could not back it with the code." : `${n} more need their own answer: dp could not back them with the code.`;

// ---------------------------------------------------------------- fields and values

/** The same words, whatever the spaces between them. */
export const sameText = (a: string, b: string): boolean => a.replace(/\s+/g, " ").trim() === b.replace(/\s+/g, " ").trim();
const isTicks = (v: InterviewValue | undefined): v is InterviewTicks => !!v && typeof v === "object" && !Array.isArray(v) && Array.isArray((v as InterviewTicks).yes);

/** dp's own value of a field, in the shape an answer keeps. */
export function prefillOf(f: FilledField): InterviewValue {
  switch (f.kind) {
    case "text":
    case "pick":
      return f.value ?? "";
    case "ticks": {
      const yes = f.value ?? [];
      const on = new Set(yes);
      return { yes: [...yes], no: f.options.map((o) => o.id).filter((id) => !on.has(id)) };
    }
    case "each":
      return Object.fromEntries(f.items.map((i) => [i.id, f.value]));
    case "rows":
    case "keyCode":
      return [];
  }
}

export type RowValue = Record<string, string>;

/** The value has the shape the field needs. A stored answer of an earlier dp can hold another one: then the field starts afresh. */
function fits(f: FilledField, v: InterviewValue | undefined): v is InterviewValue {
  if (v === undefined) return false;
  if (f.kind === "text" || f.kind === "pick") return typeof v === "string";
  if (f.kind === "ticks") return isTicks(v);
  if (f.kind === "each") return typeof v === "object" && !Array.isArray(v) && !isTicks(v);
  return Array.isArray(v);
}

const known = (options: readonly { id: string }[], id: string): boolean => id.startsWith(TYPED) || options.some((o) => o.id === id);

/**
 * What a field shows: what the person touched or stored, else dp's value. An option that is not in the list any more counts as
 * not picked, and an item of an `each` field with no decision yet gets dp's value.
 */
export function fieldValue(f: FilledField, values: Readonly<Record<string, InterviewValue>>): InterviewValue {
  const v = Object.hasOwn(values, f.key) ? values[f.key] : undefined;
  if (!fits(f, v)) return prefillOf(f);
  if (f.kind === "pick") return !v || known(f.options, v as string) ? v : prefillOf(f);
  if (f.kind === "ticks" && isTicks(v)) return v.yes.every((id) => known(f.options, id)) ? v : { ...v, yes: v.yes.filter((id) => known(f.options, id)) };
  if (f.kind === "each") return { ...(prefillOf(f) as RowValue), ...(v as RowValue) };
  if (f.kind === "rows") {
    const picks = f.columns.filter((c) => c.options);
    const gone = (r: RowValue) => picks.filter((c) => r[c.key] && !known(c.options!, r[c.key]!));
    return (v as RowValue[]).map((r) => (gone(r).length ? { ...r, ...Object.fromEntries(gone(r).map((c) => [c.key, ""])) } : r));
  }
  return v;
}

export const blankRow = (r: RowValue): boolean => Object.values(r).every((x) => !x.trim() || x === TYPED);

/** The value as it is sent: spaces at the ends cut, rows with nothing in them left out, and for ticks every option a person saw and left. */
export function cleanValue(f: FilledField, v: InterviewValue): InterviewValue {
  if (typeof v === "string") return cleanText(v);
  if (f.kind === "ticks" && isTicks(v)) {
    const on = new Set(v.yes);
    return { yes: v.yes, no: f.options.map((o) => o.id).filter((id) => !on.has(id)) };
  }
  if (f.kind === "each") {
    const known = new Set(f.items.map((i) => i.id));
    return Object.fromEntries(Object.entries(v as RowValue).filter(([id]) => known.has(id)));
  }
  if (f.kind === "rows") return (v as RowValue[]).filter((r) => !blankRow(r)).map((r) => Object.fromEntries(Object.entries(r).flatMap(([k, x]) => (cleanText(x) ? [[k, cleanText(x)]] : []))));
  return v;
}
/** A typed option with nothing typed is no value. */
const cleanText = (s: string): string => {
  const t = s.startsWith(TYPED) ? TYPED + s.slice(TYPED.length).trim() : s.trim();
  return t === TYPED ? "" : t;
};

export function isEmptyValue(f: FilledField, v: InterviewValue): boolean {
  const c = cleanValue(f, v);
  if (typeof c === "string") return !c;
  if (isTicks(c)) return c.yes.length === 0;
  return Array.isArray(c) ? c.length === 0 : false;
}

/** Items of a ticks field the stored answer says nothing about: they came with a later scan. */
export function newOptions(f: Extract<FilledField, { kind: "ticks" }>, stored: InterviewValue | undefined): ReadonlySet<string> {
  if (!isTicks(stored)) return new Set();
  const seen = new Set([...stored.yes, ...stored.no]);
  return new Set(f.options.map((o) => o.id).filter((id) => !seen.has(id)));
}

const optionLabel = (options: readonly { id: string; label: string }[] | undefined, id: string): string =>
  options?.find((o) => o.id === id)?.label ?? (id.startsWith(TYPED) ? id.slice(TYPED.length) : id);

/** A value in words, one line per entry: for a stored answer, and for the list of a group. */
export function valueLines(f: FilledField, v: InterviewValue): string[] {
  const c = cleanValue(f, v);
  if (typeof c === "string") return c ? [f.kind === "pick" ? optionLabel(f.options, c) : c] : [];
  if (isTicks(c)) return c.yes.map((id) => optionLabel(f.kind === "ticks" ? f.options : undefined, id));
  if (f.kind === "each") return f.items.map((i) => `${i.label}: ${optionLabel(f.options, (c as RowValue)[i.id] ?? f.value)}`);
  if (f.kind === "rows") return (c as RowValue[]).map((r) => f.columns.flatMap((k) => (r[k.key] ? [columnText(k, r[k.key]!)] : [])).join(", "));
  return (c as KeyCodeEntry[]).map(keyCodeText);
}
/** A file to open first, with the note that is stored with it. */
export const keyCodeText = (e: KeyCodeEntry): string => `${keyCodeLabel(e)}${e.note ? `, “${e.note}”` : ""}`;
const columnText = (c: InterviewColumn<InterviewOption[]>, v: string): string => (c.options ? optionLabel(c.options, v) : v);
/** The same in short, for a list of questions: a row is what it names, or the two ends of a line. */
function shortLines(f: FilledField, v: InterviewValue): string[] {
  if (f.kind !== "rows" || !Array.isArray(v)) return valueLines(f, v);
  const [a, b] = f.columns;
  const shown = a?.options && b?.options ? [a, b] : f.columns.slice(0, 1);
  return (cleanValue(f, v) as RowValue[]).map((r) => shown.map((c) => columnText(c, r[c.key] ?? "")).join(" → "));
}

// ---------------------------------------------------------------- a card's draft

export interface CardDraft {
  /** The answer picked: a choice's key, `DONT_KNOW`, or null. */
  choice: string | null;
  values: Readonly<Record<string, InterviewValue>>;
  note: string;
  files: readonly InterviewFileRef[];
  /** Typed or picked for a field and not added to it yet ("add your own", "One of its files"), by field. It counts as part of the answer. */
  pending?: Readonly<Record<string, string>>;
  /** What a "Use this" of BMO's put into a field, by field. The answer names the field (`InterviewAnswerInput.filled`) while the person leaves it so. */
  filled?: Readonly<Record<string, InterviewValue>>;
  /** The answer a button of BMO's picked ("Use this direction"). Nothing is saved by that button, so the choice alone is unsaved work here. */
  picked?: string;
}

/**
 * What a card starts with: the stored answer. One that has to be given again has no choice, and a value that was dp's own text
 * (`taken`) gives way to what dp proposes now. What the person typed stays, and so do the words of BMO's they approved: BMO
 * does not suggest again what is stored.
 */
export function draftOf(card: Pick<FilledCard, "answer" | "state">): CardDraft {
  const a = card.answer;
  if (!a) return { choice: null, values: {}, note: "", files: [] };
  const again = card.state === "changed";
  const values = Object.fromEntries(Object.entries(a.values ?? {}).filter(([k]) => !again || a.taken?.[k] !== "scan"));
  return { choice: again ? null : a.choice, values, note: a.note ?? "", files: a.files ?? [] };
}

export const choiceOf = (card: Pick<FilledCard, "choices">, key: string | null): InterviewChoice<InterviewOption[]> | null => card.choices.find((c) => c.key === key) ?? null;
export const hasFields = (c: InterviewChoice<InterviewOption[]> | null): boolean => (c?.fields?.length ?? 0) > 0;

/** The fields an answer with this choice shows: the card's own, then the choice's. */
export const fieldsWith = (card: Pick<FilledCard, "choices" | "fields">, choice: string | null): FilledField[] => [...card.fields, ...(choiceOf(card, choice)?.fields ?? [])];

const allFields = (card: Pick<FilledCard, "choices" | "fields">): Map<string, FilledField> => {
  const out = new Map<string, FilledField>();
  // The first field with a key: two choices may ask for the same thing ("Name").
  for (const f of [...card.fields, ...card.choices.flatMap((c) => c.fields ?? [])]) if (!out.has(f.key)) out.set(f.key, f);
  return out;
};

/** The draft after a change of one field: its value, what stands in its "add" box, or both. */
export function withField(draft: CardDraft, key: string, value: InterviewValue | undefined, pending?: string): CardDraft {
  const next = value === undefined ? draft : { ...draft, values: { ...draft.values, [key]: value } };
  if (pending === undefined) return next;
  const { [key]: _, ...others } = draft.pending ?? {};
  const all = pending ? { ...others, [key]: pending } : others;
  return { ...next, pending: Object.keys(all).length > 0 ? all : undefined };
}

/** The draft with what was typed or picked and not added yet, in its field: what is asked about, checked and saved. */
export function withPending<T extends CardDraft>(card: Pick<FilledCard, "choices" | "fields">, draft: T): T {
  if (!draft.pending) return draft;
  const fields = allFields(card);
  const values: Record<string, InterviewValue> = { ...draft.values };
  for (const [key, x] of Object.entries(draft.pending)) {
    const f = fields.get(key);
    const text = x.trim();
    if (!f || !text) continue;
    const v = fieldValue(f, values);
    if (f.kind === "ticks" && isTicks(v) && !v.yes.includes(TYPED + text)) values[key] = { ...v, yes: [...v.yes, TYPED + text] };
    else if (f.kind === "keyCode") {
      const has = v as KeyCodeEntry[];
      if (has.length < f.max && !has.some((e) => sameEntry(e, { path: text }))) values[key] = [...has, { path: text }];
    }
  }
  return { ...draft, values, pending: undefined };
}

/** Two values say the same. The order in which boxes were ticked says nothing. */
export function sameValue(f: FilledField, a: InterviewValue, b: InterviewValue): boolean {
  const flat = (v: InterviewValue): string => {
    const c = cleanValue(f, v);
    return JSON.stringify(isTicks(c) ? [...c.yes].sort() : c);
  };
  return flat(a) === flat(b);
}

/** Text, ticks, a note or a file that differ from `base`: what a move would lose. A choice alone is no text, unless BMO's button picked it. */
export function hasUnsaved(card: Pick<FilledCard, "choices" | "fields">, draft: CardDraft, base: CardDraft): boolean {
  if (draft.picked !== undefined && draft.choice === draft.picked && draft.choice !== base.choice) return true;
  if (draft.note.trim() !== base.note.trim() || JSON.stringify(draft.files) !== JSON.stringify(base.files)) return true;
  const fields = allFields(card);
  const { values } = withPending(card, draft);
  return Object.keys(values).some((k) => {
    const f = fields.get(k);
    return !!f && !sameValue(f, fieldValue(f, values), fieldValue(f, base.values));
  });
}

/** What is left of a draft once the stored answer (`base`) is taken away: what was not saved, and no answer. */
export function withoutAnswer(card: Pick<FilledCard, "choices" | "fields">, draft: CardDraft, base: CardDraft): CardDraft {
  const fields = allFields(card);
  const mine = Object.entries(draft.values).filter(([k]) => {
    const f = fields.get(k);
    return !!f && !sameValue(f, fieldValue(f, draft.values), fieldValue(f, base.values));
  });
  return {
    ...draft,
    choice: null,
    picked: undefined,
    values: Object.fromEntries(mine),
    note: draft.note.trim() === base.note.trim() ? "" : draft.note,
    files: JSON.stringify(draft.files) === JSON.stringify(base.files) ? [] : draft.files,
  };
}

/** Another answer, or text that is not saved: what a save of this card would change. */
export function changedBy(card: Pick<FilledCard, "choices" | "fields" | "answer" | "state">, draft: CardDraft): boolean {
  const base = draftOf(card);
  return draft.choice !== base.choice || hasUnsaved(card, draft, base);
}

/**
 * The first field that has to be filled and is not. The card's own fields count for its first answer only: that is dp's proposal,
 * and the one that surely writes them. For another answer ("No line") the server decides.
 */
export function missing(card: Pick<FilledCard, "choices" | "fields">, draft: CardDraft): FilledField | null {
  const choice = choiceOf(card, draft.choice);
  if (!choice) return null;
  const asked = [...(choice === card.choices[0] ? card.fields : []), ...(choice.fields ?? [])];
  const { values } = withPending(card, draft);
  return asked.find((f) => f.required && isEmptyValue(f, fieldValue(f, values))) ?? null;
}

/** The field still holds what a button of BMO's put there. */
export const isFilled = (f: FilledField, draft: Pick<CardDraft, "values" | "filled">): boolean =>
  !!draft.filled && Object.hasOwn(draft.filled, f.key) && sameValue(f, fieldValue(f, draft.values), draft.filled[f.key]!);
/** The answer on screen holds something a button of BMO's put there, and is not saved. */
export const fromBmo = (card: Pick<FilledCard, "choices" | "fields">, draft: CardDraft): boolean =>
  (draft.picked !== undefined && draft.picked === draft.choice) || fieldsWith(card, draft.choice).some((f) => isFilled(f, draft));

/** Whose words a field holds, where they are BMO's: put there by a button and not saved, or stored and left as they are. */
export function bmoWords(card: Pick<FilledCard, "answer">, f: FilledField, draft: Pick<CardDraft, "values" | "filled">): "filled" | "stored" | null {
  if (isFilled(f, draft)) return "filled";
  const was = card.answer?.taken?.[f.key] === "bmo" ? card.answer.values?.[f.key] : undefined;
  return was !== undefined && sameValue(f, was, fieldValue(f, draft.values)) ? "stored" : null;
}

/** The body for one card. "I don't know" takes no values; every other answer sends each value the page shows, dp's own too. */
export function answerOf(card: FilledCard, draft: CardDraft & { choice: string }): InterviewAnswerInput {
  const all = withPending(card, draft).values;
  const fields = draft.choice === DONT_KNOW ? [] : fieldsWith(card, draft.choice);
  const values = fields.map((f) => [f.key, cleanValue(f, fieldValue(f, all))] as const);
  // Only texts and files can be somebody's own words; a tick is a tick. The server marks what is left here as BMO's.
  const filled = [...new Set(fields.flatMap((f) => ((f.kind === "text" || f.kind === "keyCode") && isFilled(f, { values: all, filled: draft.filled }) ? [f.key] : [])))];
  return {
    choice: draft.choice,
    ...(values.length ? { values: Object.fromEntries(values) } : {}),
    ...(draft.note.trim() ? { note: draft.note.trim() } : {}),
    ...(draft.files.length ? { files: [...draft.files] } : {}),
    of: card.of,
    ...(filled.length ? { filled } : {}),
  };
}

/** The cards "Approve all of these" takes, and how many of the open ones it leaves. Never one of BMO's. */
export function approvable(cards: readonly FilledCard[]): { take: FilledCard[]; own: number } {
  const take = cards.filter((c) => c.state === "open" && c.backed && c.basis !== "bmo" && c.choices.length > 0 && !missing(c, { choice: c.choices[0]!.key, values: {}, note: "", files: [] }));
  return { take, own: cards.filter(isLeft).length - take.length };
}

/** The sentence the server has for a field that has to be filled (`TEXTS.empty`). */
export const emptyText = (label: string): string => `“${label}” is still empty.`;

export interface PageBody {
  body: InterviewSave;
  /** How many answers it holds. */
  count: number;
  /** Open ones it does not answer. */
  own: number;
  /** What a person has to look at first; while there is any, nothing is sent. `field`: the empty one. */
  wrong: { card: string; field: string | null; message: string }[];
}

/**
 * One save for several cards: what a person changed (`drafts`, by card) and, with `all`, dp's own proposals as they stand. A
 * stored answer set back to "Not answered" is taken away.
 */
export function pageBody(cards: readonly FilledCard[], drafts: Readonly<Record<string, CardDraft>>, all: boolean): PageBody {
  const answers: Record<string, InterviewAnswerInput | null> = {};
  const approve: Record<string, string> = {};
  const wrong: PageBody["wrong"] = [];
  let own = 0;
  for (const c of cards) {
    const d = drafts[c.id];
    if (d && changedBy(c, d)) {
      const empty = missing(c, d);
      if (d.choice === null && draftOf(c).choice !== null) answers[c.id] = null;
      else if (d.choice === null) wrong.push({ card: c.id, field: null, message: "Pick an answer for this one." });
      else if (empty) wrong.push({ card: c.id, field: empty.key, message: emptyText(empty.label) });
      else answers[c.id] = answerOf(c, { ...d, choice: d.choice });
    } else if (all && approvable([c]).take.length > 0) approve[c.id] = c.of;
    else if (isLeft(c)) own++;
  }
  const given = Object.keys(answers).length;
  const taken = Object.keys(approve).length;
  return { body: { ...(given ? { answers } : {}), ...(taken ? { approve } : {}) }, count: given + taken, own, wrong };
}

/**
 * What "Approve all of these" does with the card on screen: what stands there is the answer. dp's first answer is filled in only
 * where dp backs the card; a note on another one is no answer, so it is left out. Null: nothing there that counts.
 */
export function groupDraft(card: FilledCard, draft: CardDraft): CardDraft | null {
  if (!changedBy(card, draft)) return null;
  if (draft.choice !== null) return draft;
  const first = card.choices[0];
  return card.state === "open" && card.backed && first ? { ...draft, choice: first.key } : null;
}

/** The name dp would give what it adds, where the card is not called that already: a folder becomes a part with a name of its own. */
function proposedName(c: Pick<FilledCard, "fields" | "choices" | "name">): string | null {
  if (c.fields.some((f) => f.key === "name")) return null;
  const f = c.choices.flatMap((x) => x.fields ?? []).find((x) => x.key === "name" && x.kind === "text");
  const name = f?.kind === "text" ? (f.value ?? "").trim() : "";
  return name && name !== c.name ? name : null;
}

const LINE_MAX = 60;
/** The first few lines of a value, cut: "SAP, Mail, Old files and 2 more". */
function shortText(lines: readonly string[], max = 3): string {
  const cut = lines.slice(0, max).map((l) => (l.length > LINE_MAX ? `${l.slice(0, LINE_MAX - 1)}…` : l));
  return cut.join(", ") + (lines.length > max ? ` and ${lines.length - max} more` : "");
}

/** An answer in words: which one, and what was typed, picked or ticked with it. */
function answerWords(c: Pick<FilledCard, "answer" | "choices" | "fields" | "name">): string {
  if (!c.answer) return "";
  const choice = choiceOf(c, c.answer.choice);
  const values = c.answer.values ?? {};
  const label = answerLabel(c, c.answer.choice);
  const lines = [...(label === null ? c.fields : []), ...(choice?.fields ?? [])].flatMap((f) => shortLines(f, fieldValue(f, values)));
  const what = lines.length > 0 ? shortText(lines) : choice === c.choices[0] && label !== null ? (proposedName(c) ?? "") : "";
  // "The ticked ones; the others are libraries": what is named after it are the ticked ones.
  return [what ? label?.split(";")[0] : label, what].filter(Boolean).join(": ");
}

/** How a card stands, for the lists. */
export function stateWords(c: Pick<FilledCard, "state" | "answer" | "choices" | "fields" | "name">): string {
  if (c.state === "answered") return answerWords(c) || "answered";
  return c.state === "open" ? "not answered" : c.state === "changed" ? "look at it again" : c.state === "unknown" ? DONT_KNOW_LABEL : "in the model";
}
/** How a page stands: its card, or how many of its rows are answered. */
export const pageWords = (cards: readonly FilledCard[], rows: boolean): string =>
  !rows && cards.length === 1 ? stateWords(cards[0]!) : `${cards.filter((c) => !isLeft(c)).length} of ${cards.length} answered`;

/** What dp would write for a card, in short: for the list beside "Approve all of these". A field with a choice per item is a list of its own. */
export const proposalText = (card: Pick<FilledCard, "fields">): string => card.fields.flatMap((f) => (f.kind === "each" ? [] : valueLines(f, prefillOf(f)))).join(" · ");

/** Whether what stands in the card's own fields is still dp's proposal: not on an answered question, and not above words of BMO's. */
export const dpWould = (card: Pick<FilledCard, "answer" | "fields" | "state">, draft: Pick<CardDraft, "values" | "filled">): boolean =>
  isLeft(card) && proposalText(card) !== "" && !card.fields.some((f) => bmoWords(card, f, draft));

/** The same for a list of open cards, where one that dp would leave out, or has nothing to write for, says which answer it would take. */
export const wouldText = (card: Pick<FilledCard, "fields" | "backed" | "choices" | "name">): string =>
  [proposedName(card), proposalText(card)].filter(Boolean).join(" · ") || (card.backed ? (card.choices[0]?.label ?? "") : "");

/** The first options of an answer that asks to tick some: what they are is needed to pick the answer at all. Null where there are none. */
export function optionsText(c: InterviewChoice<InterviewOption[]>, max = 8): string | null {
  const options = (c.fields ?? []).flatMap((f) => (f.kind === "ticks" ? f.options : []));
  if (options.length === 0) return null;
  return (
    options
      .slice(0, max)
      .map((o) => o.label)
      .join(", ") + (options.length > max ? `, and ${options.length - max} more` : "")
  );
}

/** The label of an answer, or null when the card does not offer it (any more): a card that is in the model has no choices. */
export const choiceLabel = (card: Pick<FilledCard, "choices">, key: string): string | null => (key === DONT_KNOW ? DONT_KNOW_LABEL : (choiceOf(card, key)?.label ?? null));

/**
 * What the label says of an answer that was given, or null where it says nothing and the values are the answer: a button that only
 * keeps what stands in the card's own fields ("Save"), and the only choice there is, where something was filled in with it.
 */
export function answerLabel(card: Pick<FilledCard, "choices" | "fields">, key: string): string | null {
  const keeps = card.choices.length === 1 ? fieldsWith(card, key).length > 0 : key === "set" && card.fields.length > 0;
  return keeps && key !== DONT_KNOW ? null : choiceLabel(card, key);
}

/** One of the general questions of a level. Inside a container it is named after the container, which says nothing in a list. */
const isGeneral = (id: string): boolean => /^c\d:ask:/.test(id);
/** What to call each card in a list: the name it is about, or its question where it has none or shares it ("api", six times). */
export function cardNames(cards: readonly Pick<FilledCard, "id" | "name" | "question">[]): ReadonlyMap<string, string> {
  const times = new Map<string, number>();
  for (const c of cards) if (c.name) times.set(c.name, (times.get(c.name) ?? 0) + 1);
  return new Map(cards.map((c) => [c.id, c.name && !isGeneral(c.id) && times.get(c.name) === 1 ? c.name : c.question]));
}

/**
 * What becomes of the path of a file outside the code: the answers are committed, so a home folder would put a user name in git.
 * dp can shorten it only where the page and the server are on the same computer (`canOpen`).
 */
export const homePathText = (canOpen: boolean): string =>
  canOpen
    ? "The path is saved in the project and committed with it. dp writes your home folder as ~/, so your user name stays out of it."
    : "The path is saved in the project as you type it, and committed with it. Start it with ~/ instead of your home folder to leave your user name out.";

/** "Answered by anna, 1/2/2026"; without a name where nobody is signed in. */
export const byWhom = (what: string, by: string | null, when: string): string => (by ? `${what} by ${by}, ${when}` : `${what} ${when}`);

/** The question about the folders left out of the components. The Import page has a shortcut to one row of it ("Add back"). */
export const FOLDERS_CARD = "about:folders";
/** That question's answer with one more folder added back and every other row as it stands, or null when the folder is not in it. */
export function addBackAnswer(card: FilledCard | undefined, path: string): InterviewAnswerInput | null {
  const f = card?.fields.find((x) => x.kind === "each");
  const choice = card?.choices[0]?.key;
  if (!card || !choice || f?.kind !== "each") return null;
  const item = f.items.find((i) => i.id === path) ?? f.items.find((i) => i.label === path);
  if (!item || !f.options.some((o) => o.id === "back")) return null;
  const d = draftOf(card);
  return answerOf(card, { ...d, choice, values: { ...d.values, [f.key]: { ...(fieldValue(f, d.values) as RowValue), [item.id]: "back" } } });
}

/** "C2: Old job (Ann), Mail relay (Ben); C3: helpers": the rejected ones and who rejected them, for the line about finalizing. At most `max` names. */
export function rejectedText(items: readonly Pick<InterviewRejected, "level" | "name" | "by">[], max = 20): string {
  const shown = items.slice(0, max);
  const levels = [...new Set(shown.map((r) => r.level))].map((l) => `${l.toUpperCase()}: ${shown.flatMap((r) => (r.level === l ? [r.by ? `${r.name} (${r.by})` : r.name] : [])).join(", ")}`);
  return levels.join("; ") + (items.length > max ? `, and ${items.length - max} more` : "");
}

// ---------------------------------------------------------------- refusals

const unescaped = (s: string): string => s.replace(/~1/g, "/").replace(/~0/g, "~");
/**
 * The problems of one card by the place they stand at: `<field>`, `<field>/<row>/<column>` or `<field>/<item>`. The pointers are
 * `/answers/<card>/values/<field>...`; an ID may hold a `/`, written as it is or escaped (`~1`).
 */
export function fieldProblems(errors: readonly FieldError[], card: string): Record<string, string> {
  const out: Record<string, string> = {};
  const heads = [card, card.replace(/~/g, "~0").replace(/\//g, "~1")].map((id) => `/answers/${id}/values/`);
  for (const e of errors) {
    const head = heads.find((h) => e.pointer.startsWith(h));
    if (head) out[unescaped(e.pointer.slice(head.length))] ??= e.message;
  }
  return out;
}

/** The first problem at a place or anywhere below it. */
export function problemUnder(problems: Readonly<Record<string, string>>, at: string): string | undefined {
  const key = Object.hasOwn(problems, at) ? at : Object.keys(problems).find((k) => k.startsWith(`${at}/`));
  return key === undefined ? undefined : problems[key];
}

/** The problems that name this card. */
export const ofCard = (errors: readonly FieldError[], card: string): FieldError[] => {
  const ids = [card, card.replace(/~/g, "~0").replace(/\//g, "~1")];
  return errors.filter((e) => ids.some((id) => e.pointer === `/answers/${id}` || e.pointer.startsWith(`/answers/${id}/`)));
};

/** The first card, in the order of the page, that a refusal names, and the field; no field: the answer, the note or a file. */
export function firstProblem(errors: readonly FieldError[], cards: readonly string[]): { card: string; field: string | null } | null {
  const card = cards.find((c) => ofCard(errors, c).length > 0);
  return card === undefined ? null : { card, field: Object.keys(fieldProblems(errors, card))[0]?.split("/")[0] ?? null };
}

/** A refusal card by card, each sentence once, and what names no card of the page. */
export function problemsByCard(errors: readonly FieldError[], cards: readonly string[]): { cards: { card: string; message: string }[]; rest: string[] } {
  const mine = cards.map((card) => ({ card, errors: ofCard(errors, card) }));
  const named = new Set(mine.flatMap((c) => c.errors));
  return {
    cards: mine.flatMap(({ card, errors: e }) => [...new Set(e.map((x) => x.message))].map((message) => ({ card, message }))),
    rest: [...new Set(errors.filter((e) => !named.has(e)).map((e) => e.message))],
  };
}

/** A refusal once a person changed one of its cards: what it says of the others stays. Null: it is over. */
export function withoutCard<T extends { message: string; errors: readonly FieldError[] }>(failed: T, card: string): T | null {
  const gone = new Set(ofCard(failed.errors, card));
  if (gone.size === 0 && failed.errors.length > 0) return failed;
  const errors = failed.errors.filter((e) => !gone.has(e));
  // The server's own sentence joins the problems the same way.
  return errors.length === 0 ? null : { ...failed, errors, message: [...new Set(errors.map((e) => e.message))].slice(0, 5).join(" ") };
}

// ---------------------------------------------------------------- keys

/**
 * What the focus is on. `question`: its heading, where every move puts the focus. `answer`: one of its answers. `tick`: a check
 * box. `button`: any other button, a link or a summary. `page`: nothing of these.
 */
export type KeyTarget = "question" | "answer" | "tick" | "radio" | "input" | "area" | "select" | "button" | "page";
/** A control that holds a value. */
const FIELDS: ReadonlySet<KeyTarget> = new Set(["tick", "radio", "input", "area", "select"]);

export interface KeyPress {
  key: string;
  /** Ctrl or Cmd. */
  mod: boolean;
  alt: boolean;
  shift: boolean;
  /** The key is held down. */
  repeat: boolean;
  /** Someone handled it already, or it belongs to text being composed. */
  skip: boolean;
  target: KeyTarget;
}

/** What Enter does on a card: take the first answer, save the open one, or go on. Null: nothing, so a stray Enter never answers. */
export type EnterDoes = "first" | "save" | "next" | null;

export interface KeyState {
  view: "card" | "rows" | "section";
  /** A request runs. */
  busy: boolean;
  /** A dialog is open: the keys are its own. */
  dialog: boolean;
  /** Nothing can be answered here. */
  locked: boolean;
  choices: number;
  enter: EnterDoes;
}

export type KeyAction = { do: "choose"; index: number } | { do: "dont-know" } | { do: "save" } | { do: "previous" } | { do: "next" };

export interface KeyResult {
  action: KeyAction | null;
  /** The browser must not act on it. */
  prevent: boolean;
  /** The diagram below the page must not get it (`useShortcuts` listens on the window). */
  keep: boolean;
}

/** Keys that would change the hidden diagram, or open the checklist over the question. */
const KEPT = new Set(["Delete", "Backspace", "F2", "l", "L", "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"]);
const KEPT_WITH_MOD = new Set(["z", "y", "d", "v"]);

export function enterDoes(card: FilledCard, draft: CardDraft, unsaved: boolean, locked: boolean): EnterDoes {
  if (locked || card.state === "inModel") return "next";
  const settled = !isLeft(card);
  // An answered question that nobody touched: Enter goes on, it never turns a "no" into the first answer.
  if (settled && !unsaved && draft.choice === card.answer?.choice) return "next";
  // One that is picked is the answer, also where its save failed: Enter never takes another one instead.
  if (draft.choice !== null) return "save";
  // Asked again, because the model says something else than the answer: only what the person picks now answers it. Where "Save" is
  // the one answer there is, a text typed now is the pick.
  if (card.state === "changed" && !(unsaved && card.choices.length === 1)) return null;
  return card.backed || card.choices.length === 1 ? "first" : null;
}

export function interviewKey(e: KeyPress, s: KeyState): KeyResult {
  if (s.dialog) return { action: null, prevent: false, keep: false };
  const keep = e.mod ? KEPT_WITH_MOD.has(e.key.toLowerCase()) : KEPT.has(e.key);
  const pass: KeyResult = { action: null, prevent: false, keep };
  const act = (action: KeyAction | null): KeyResult => ({ action, prevent: true, keep: true });
  if (e.skip) return pass;
  const typing = e.target === "input" || e.target === "area" || e.target === "select";
  if (e.key === "Enter") {
    // A held Enter answers once: not the next question too, and not through a button it holds down.
    if (e.repeat || s.busy) return e.target === "area" || e.target === "select" ? pass : act(null);
    if (e.alt) return pass;
    if (e.mod) {
      // On a page of rows the answers are selects, so it saves from everywhere there.
      if (!FIELDS.has(e.target) && s.view !== "rows") return pass;
      const saves = s.view === "rows" || (s.view === "card" && s.enter !== null && s.enter !== "next");
      return s.locked || !saves ? act(null) : act(s.view === "card" && s.enter === "first" ? { do: "choose", index: 0 } : { do: "save" });
    }
    // On the question itself, and in a one-line text as in any form. Never on another control: a stray Enter answers nothing.
    if ((e.target !== "question" && e.target !== "input") || s.view !== "card" || s.enter === null) return pass;
    if (s.enter === "first") return act({ do: "choose", index: 0 });
    return act({ do: s.enter });
  }
  if (e.mod || e.alt || e.repeat || s.busy) return pass;
  if ((e.key === "ArrowLeft" || e.key === "ArrowRight") && !e.shift && !typing && e.target !== "radio" && s.view !== "section") return act({ do: e.key === "ArrowLeft" ? "previous" : "next" });
  // Only on the question or one of its answers (WCAG 2.1.4). `key`, not `code`, and with Shift too: the digits of a French
  // keyboard are typed with Shift.
  if (/^[0-9]$/.test(e.key) && (e.target === "question" || e.target === "answer") && s.view === "card" && !s.locked) {
    const n = Number(e.key);
    if (n === 0) return act({ do: "dont-know" });
    if (n <= Math.min(s.choices, 4)) return act({ do: "choose", index: n - 1 });
  }
  return pass;
}

/** Where the arrows go to another question: a text, a list and a radio button have them for themselves. */
const arrowsAt = (at: KeyTarget): boolean => at === "tick" || !FIELDS.has(at);
const ARROWS_TEXT = "← →: other questions";

/**
 * The line under the answers: only what works where the focus is (`at`), as `interviewKey` has it. Enter is left out where it does
 * nothing. `fields`: one is open where Enter alone does not save (`enterKept`).
 */
export function keysText(enter: EnterDoes, choices: number, fields = false, at: KeyTarget = "question"): string {
  const saves = enter === "first" || enter === "save";
  const n = Math.min(choices, 4);
  return [
    ...(at !== "question" && at !== "input" ? [] : enter === "first" ? ["Enter: first answer"] : enter === "save" ? ["Enter: save"] : enter === "next" ? ["Enter: go on"] : []),
    ...(!saves
      ? []
      : at === "question" || at === "input"
        ? fields
          ? ["Ctrl/Cmd+Enter: save from any field"]
          : []
        : FIELDS.has(at)
          ? [`Ctrl/Cmd+Enter: save${enter === "first" ? " as the first answer" : ""}`]
          : []),
    ...(n > 0 && (at === "question" || at === "answer") ? [`${n === 1 ? "1" : `1 to ${n}`}: pick`, `0: ${DONT_KNOW_LABEL}`] : []),
    ...(arrowsAt(at) ? [ARROWS_TEXT] : []),
  ].join(" · ");
}
/** The same line of a page of rows, which saves from everywhere. */
export const rowsKeysText = (canAnswer: boolean, at: KeyTarget = "question"): string => [...(canAnswer ? ["Ctrl/Cmd+Enter: save"] : []), ...(arrowsAt(at) ? [ARROWS_TEXT] : [])].join(" · ");
/** Enter belongs to the field itself: a list, a check box, a text of several lines. */
export const enterKept = (f: FilledField): boolean => f.kind !== "text" || (f.lines ?? 1) > 1;

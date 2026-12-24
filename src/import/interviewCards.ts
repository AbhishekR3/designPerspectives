/**
 * The cards of one section of the interview, from interviewFamilies.ts and interviewBank.ts (COD-17). Pure. It makes each card
 * with its fields, prefills, options and proposal, and says which are on main already; interview.ts adds the state, the pages, the
 * floor and the counts. What the scan and the model say is looked up in interviewGround.ts.
 *
 * Two rules hold for every level:
 * - **A thing has one name in every line and list**: its card (`card:c2:api`), also once it is on main, else `el:<ID>`. So an
 *   answer that names it stands when its draft is applied. What a person typed in a row or ticked as a file is such a thing from
 *   the answer on, under the key of its row (`card:c3:ask:shop:missing#server`), so every list below offers it. One that went into
 *   another thing is that one (`SectionBuild.listedAs`).
 * - **What dp itself would leave out is no end of a line yet**: a local test tool, a part that looks like the same as another, a
 *   store you may run yourself. Its lines are asked once a person said that it stays, so no question rests on an open one.
 */

import { pathsCover, slugify, splitTech } from "../core/modelEdits.js";
import {
  DONT_KNOW,
  REJECTED_IN_REVIEW,
  type ImportEvidence,
  type InterviewAnswer,
  type InterviewCard,
  type InterviewColumn,
  type InterviewField,
  type InterviewLevel,
  type InterviewOffer,
  type InterviewOption,
  type InterviewOptions,
  type InterviewTicks,
  type InterviewValue,
  type ScanPackage,
  type UnknownDependency,
} from "../shared/types.js";
import { optionsOf } from "../shared/interviewOptions.js";
import { saysNothing as labelSaysNothing } from "../shared/text.js";
import type { CardProposal, EndRef, InterviewInputs, InterviewObject, InterviewRel, OwnSystem } from "./interview.js";
import { rowsOf, shownAt, STANDING, type Met, type Need, type StandingQuestion } from "./interviewBank.js";
import {
  ADDRESS_ENDINGS,
  BACKED_START_KINDS,
  CALLS_LABEL,
  cardIds,
  categoryWords,
  choiceOf,
  counted,
  EMPTY_NAMES,
  familyOf,
  fileKey,
  FILES_SHOWN,
  fill,
  GROUPS,
  languagesOf,
  LAYER_NAMES,
  MANIFESTS_MAX,
  nameSlug,
  OTHER_CATEGORY,
  OTHER_SYSTEMS,
  OWN_ADDRESS_NAMES,
  PACKAGES_SHOWN,
  PEOPLE,
  readsBack,
  rowCard,
  SKIPPED_SHOWN,
  STORE_NAME_STARTS,
  typedThings,
  WEBHOOK_LABEL,
  writesDraft,
  type CategoryWords,
  type ChoiceSpec,
  type ColumnSpec,
  type FamilyKey,
  type FieldSpec,
  type OptionSource,
} from "./interviewFamilies.js";
import {
  cleanPath,
  cmp,
  dirOf,
  fileTitles,
  fingerprint,
  groundOf,
  isInfra,
  isNamed,
  isReadable,
  isTraceOf,
  lastName,
  offersOf,
  partKey,
  partsByFolder,
  pathIndex,
  serviceRef,
  settledTraces,
  sharedMark,
  TOP,
  upward,
  type Ground,
  type Inside,
  type ScannedPart,
  type SharedCode,
} from "./interviewGround.js";
import { ASIDE, OUTSIDE_GROUP, SAW, SKIPPED, TEXTS } from "./interviewTexts.js";
import { archTypeOf, STORE_TYPES } from "./knownServices.js";
import { skippedName, type Fact } from "./scan.js";

export interface PlannedCard {
  card: Omit<InterviewCard, "of" | "state" | "note" | "answer" | "modelId">;
  /** null: no answer to it writes to a draft. */
  proposal: CardProposal | null;
  /** Sorted IDs of what the card lists: what a stored decision has to cover (families compared by `items`), and the services of a `c2:shared` card. Part of `of`. */
  items?: string[];
  /** How many of `items` no stored answer decided (families compared by `items`). */
  fresh?: number;
  /** It is on main, so the card is `inModel`. `id` and `name` are left out where there is only a value, or nothing dp can name. `note`: why there is nothing to answer, where that is not it. */
  onMain?: { id?: string; name?: string; note?: string };
  /** Step 1: what intake.json holds for it. Not empty: it counts as answered. */
  intake?: string[];
  /** Where it stands in its group: by rank, then file and line, then ID. */
  place?: Place;
}

export interface Place {
  rank?: number;
  path?: string;
  line?: number;
}

/**
 * Which answers of the section count:
 * - `stored`: the ones in interview.json; this is what the page shows.
 * - `none`: as if nobody had answered anything in the section; the floor is decided on these.
 * - `widest`: as `none`, but every `c2:shared` card is taken as "each", every `c3:layers` card as "apart", every `c2:folder` card
 *   as "own" and `c2:ask:root` as "one"; whether a group is one page of rows is decided on these, so a page never changes its
 *   shape while a person answers.
 */
export type AnswersUsed = "stored" | "none" | "widest";

/** The options that the plan fills in, by source: each list is made once, and the fields of the cards only name it. */
export interface SectionLists {
  all(source: OptionSource): InterviewOption[];
  /** What a field says of it. `card`: the card that asks, which never offers itself. */
  named(source: OptionSource, card: string): InterviewOptions;
}

/** What one look at a section gives. */
export interface SectionBuild {
  /** Without the standing questions, in no order yet. */
  cards: PlannedCard[];
  lists: SectionLists;
  /** What a stored answer picked in this list is still there, also while the list leaves it out because it waits for an answer of its own. */
  offers(ref: string, list?: string): boolean;
  /** The name the lists have for a picked thing today: another one when it went into something else since. Itself where dp knows of none. */
  listedAs(ref: string): string;
  /** For the standing questions. */
  needs: ReadonlySet<Need>;
  met: ReadonlySet<Met>;
}

// ---------------------------------------------------------------- small helpers

const own = <T>(map: Readonly<Record<string, T>>, key: string): T | undefined => (Object.hasOwn(map, key) ? map[key] : undefined);
const textIn = (v: InterviewValue | undefined): string | undefined => (typeof v === "string" ? v : undefined);
/** What is ticked; nothing for a value of another kind. */
export const ticksIn = (v: InterviewValue | undefined): InterviewTicks | null => {
  const t = v as Partial<InterviewTicks> | undefined;
  return typeof t === "object" && !Array.isArray(t) && Array.isArray(t.yes) && Array.isArray(t.no) ? (t as InterviewTicks) : null;
};
/**
 * The parts a person ticked on a card that asks which ones a person or a system has to do with, or null: it is done once main has a
 * line of each of these, not with a line of any part. One that is asked again (rejected in a review, or its line left main) has them still.
 */
const partsTicked = (a: InterviewAnswer | undefined): string[] | null => {
  const yes = ticksIn(a?.values?.parts)?.yes ?? [];
  return a?.choice === "parts" || (a?.choice === REJECTED_IN_REVIEW && yes.length) ? yes : null;
};
const byName = (a: InterviewOption, b: InterviewOption): number => cmp(a.label.toLowerCase(), b.label.toLowerCase()) || cmp(a.id, b.id);
const words = (text: string): string => `-${slugify(text)}-`;
/** `needle` stands in `text` as whole words. */
const says = (text: string, needle: string): boolean => words(text).includes(words(needle));

/** "api, scheduler and worker". */
function listed(names: readonly string[]): string {
  const shown = names.length > 8 ? [...names.slice(0, 7), fill(SAW.more, { n: names.length - 7 })] : names;
  return shown.length < 2 ? (shown[0] ?? "") : `${shown.slice(0, -1).join(", ")} and ${shown[shown.length - 1]}`;
}

/** A line of the model says something: not empty and not "Uses" or "Uses 2", which `analyse` counts as a line without a label. */
export const saysWhat = (description: string): boolean => !labelSaysNothing(description) && !/^use$/i.test(description.trim());

const factText = (f: Fact, name = f.name): string => fill(own(SAW, f.kind) ?? "{name}", { name });
/** What dp saw, at most 8. */
export const sawFacts = (facts: readonly Fact[], rootName = ""): InterviewCard["saw"] =>
  facts
    .slice(0, 8)
    .map((f) => ({ text: f.name === TOP && f.kind !== "dockerfile" ? fill(SAW.rootName, { name: rootName }) : factText(f), path: f.path, ...(f.line === undefined ? {} : { line: f.line }) }));

const EVIDENCE_MAX = 15;
const scanEvidence = (facts: readonly Fact[]): ImportEvidence[] => facts.slice(0, EVIDENCE_MAX).map((f) => ({ kind: "scan", fact: f.id }));
const fileEvidence = (at: { path: string; line?: number }, text: string): ImportEvidence => ({ kind: "file", path: at.path, ...(at.line === undefined ? {} : { lines: [at.line, at.line] }), text });

/** Whom step 1 names as users: the ticks of `about:users`. */
export function usersOf(i: Pick<InterviewInputs, "file">): string[] {
  const a = own(i.file.answers, "about:users");
  return a?.choice === "set" ? (ticksIn(a.values?.who)?.yes ?? []) : [];
}

// ---------------------------------------------------------------- making a card

/** What the plan puts into a field. */
interface Filled {
  value?: string | string[];
  offers?: InterviewOffer[];
  options?: InterviewOption[];
  /** `keyCode`. */
  name?: string;
  paths?: readonly string[];
  required?: true;
}

export interface Make {
  id: string;
  /** `only` when left out. */
  variant?: string;
  /** The family's when left out. */
  group?: string;
  words?: Record<string, string>;
  name?: string;
  saw?: InterviewCard["saw"];
  backed?: boolean;
  after?: string;
  /** By field key, `<choice>.<field>` for a field of a choice. null: the field is left out. */
  fields?: Record<string, Filled | null>;
  lists?: SectionLists;
  proposal?: CardProposal | null;
  items?: string[];
  fresh?: number;
  onMain?: PlannedCard["onMain"] | null;
  intake?: string[];
  place?: Place;
  /** A standing question has its wording and its choices in the bank. */
  standing?: { question: string; why: string; q: StandingQuestion };
}

const groupKey = (section: string): keyof typeof GROUPS => (section === "c3" ? "choose" : section.startsWith("c3:") ? "c3" : (section as "about" | "c1" | "c2" | "bmo"));
export const groupsOf = (section: string): (typeof GROUPS)["c1"] => GROUPS[groupKey(section)];

function columnOf(c: ColumnSpec, options: (source: OptionSource) => InterviewOptions): InterviewColumn {
  const { fill: source, options: fixed, ...rest } = c;
  const from = source ? options(source) : (fixed as InterviewOption[] | undefined);
  return from ? { ...rest, options: from } : rest;
}

function fieldOf(spec: FieldSpec, f: Filled, options: (source: OptionSource) => InterviewOptions, all: (source: OptionSource) => InterviewOption[]): InterviewField {
  const base = { key: spec.key, label: spec.label, ...(spec.required || f.required ? { required: true as const } : {}), ...(spec.hint ? { hint: spec.hint } : {}) };
  const typed = "typed" in spec && spec.typed !== undefined ? { typed: spec.typed, ...(spec.max === undefined ? {} : { max: spec.max }) } : {};
  const from = (): InterviewOptions => f.options ?? ("fill" in spec && spec.fill ? options(spec.fill) : (((spec as { options?: readonly InterviewOption[] }).options ?? []) as InterviewOption[]));
  switch (spec.kind) {
    case "text":
      return {
        ...base,
        kind: "text",
        max: spec.max,
        ...(spec.lines ? { lines: spec.lines } : {}),
        ...(f.value ? { value: f.value as string } : {}),
        ...(f.offers?.length ? { offers: f.offers } : {}),
      };
    case "pick":
      return { ...base, kind: "pick", options: from(), ...(f.value ? { value: f.value as string } : {}), ...typed };
    case "ticks":
      return { ...base, kind: "ticks", options: from(), ...(f.value?.length ? { value: f.value as string[] } : {}), ...typed };
    case "each":
      return { ...base, kind: "each", items: all(spec.fill), options: spec.options as InterviewOption[], value: spec.value };
    case "rows":
      return { ...base, kind: "rows", columns: spec.columns.map((c) => columnOf(c, options)), max: spec.max };
    case "keyCode":
      return { ...base, kind: "keyCode", name: f.name ?? "", paths: [...(f.paths ?? [])], max: spec.max };
  }
}

export function make(section: string, m: Make): PlannedCard {
  const family = familyOf(m.id)!.family;
  const wording = m.standing ? null : family.variants[m.variant ?? "only"]!;
  const specs: readonly ChoiceSpec[] = m.standing ? m.standing.q.choices : wording!.choices.map((key) => family.choices.find((c) => c.key === key)!);
  const options = (source: OptionSource): InterviewOptions => m.lists?.named(source, m.id) ?? [];
  const all = (source: OptionSource): InterviewOption[] => m.lists?.all(source) ?? [];
  const fieldsOf = (list: readonly FieldSpec[], choice = ""): InterviewField[] =>
    list.flatMap((spec) => {
      const f = m.fields?.[choice + spec.key];
      return f === null ? [] : [fieldOf(spec, f ?? {}, options, all)];
    });
  // "Part of another one", where there is no other one: nobody could fill it in.
  const optionsIn = (o: InterviewOptions): InterviewOption[] => (Array.isArray(o) ? o : optionsOf(o, { [o.list]: all(o.list as OptionSource) }));
  const canBe = (f: InterviewField): boolean => !((f.kind === "pick" || f.kind === "ticks") && f.required && f.typed === undefined) || optionsIn(f.options).length > 0;
  const filled = m.words ?? {};
  const group = m.group ?? family.group;
  return {
    card: {
      id: m.id,
      step: groupsOf(section).find((g) => g.id === group)!.step,
      group,
      question: m.standing ? m.standing.question : fill(wording!.question, filled),
      why: m.standing ? m.standing.why : fill(wording!.why, filled),
      ...(m.name ? { name: m.name } : {}),
      saw: m.saw ?? [],
      basis: m.standing ? "standing" : family.basis,
      choices: specs.flatMap((c) => {
        const fields = [...(c.key === wording?.fieldsOn ? fieldsOf(family.fields) : []), ...fieldsOf(c.fields ?? [], `${c.key}.`)];
        if (!fields.every(canBe)) return [];
        return {
          key: c.key,
          label: fill(wording?.labels?.[c.key] ?? c.label, filled),
          ...(c.hint ? { hint: c.hint } : {}),
          ...(fields.length ? { fields } : {}),
          ...(c.opens?.length ? { opens: true as const } : {}),
        };
      }),
      fields: wording?.fieldsOn ? [] : fieldsOf(family.fields),
      backed: m.backed ?? family.backed === "always",
      ...(m.after ? { after: m.after } : {}),
    },
    proposal: m.proposal ?? null,
    ...(m.items ? { items: m.items } : {}),
    ...(m.fresh ? { fresh: m.fresh } : {}),
    ...(m.onMain ? { onMain: m.onMain } : {}),
    ...(m.intake ? { intake: m.intake } : {}),
    ...(m.place ? { place: m.place } : {}),
  };
}

/** The prefill of every field that has one: `<field>`, or `<choice>.<field>`. */
export function prefillsOf(card: PlannedCard["card"]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const add = (fields: readonly InterviewField[], choice: string) => {
    for (const f of fields) if ("value" in f && f.value !== undefined) out[choice + f.key] = f.value;
  };
  add(card.fields, "");
  for (const c of card.choices) add(c.fields ?? [], `${c.key}.`);
  return out;
}

export const markOf = (p: PlannedCard): string => fingerprint(p.proposal, prefillsOf(p.card), p.items, p.intake);

// ---------------------------------------------------------------- the answers and the model

/** One look at a section: the ground, and which answers count. */
interface Scope {
  g: Ground;
  section: string;
  used: AnswersUsed;
  /** Whatever is in the file, also when the answers of the section do not count: such a card never leaves in silence. */
  stored(id: string): InterviewAnswer | undefined;
  /** The answer that counts. */
  given(id: string): InterviewAnswer | undefined;
  /** What it says: null for no answer, "I don't know", a rejection in the review, and a choice dp does not know. */
  choice(id: string): string | null;
  /** A value of the answer that counts, else the prefill it had. "" when a person emptied it. */
  text(id: string, field: string, prefill?: string): string;
}

/** The choice of a stored answer, or null when it says nothing a plan can rest on. */
export const choiceIn = (id: string, a: InterviewAnswer | undefined): string | null => (a && choiceOf(id, a.choice) ? a.choice : null);

/** The answers that open the most cards (`AnswersUsed`, "widest"). */
const WIDEST: Partial<Record<FamilyKey, string>> = { "c2:shared": "each", "c2:root": "one", "c2:folder": "own", "c3:layers": "apart" };

function scopeOf(g: Ground, section: string, used: AnswersUsed): Scope {
  const stored = (id: string) => own(g.i.file.answers, id);
  const given = (id: string) => (used === "stored" ? stored(id) : undefined);
  const widest = (id: string): string | null => {
    const key = familyOf(id)?.family.key;
    return key !== undefined && Object.hasOwn(WIDEST, key) ? WIDEST[key]! : null;
  };
  return {
    g,
    section,
    used,
    stored,
    given,
    choice: (id) => (used === "widest" ? widest(id) : choiceIn(id, given(id))),
    text: (id, field, prefill = "") => textIn(given(id)?.values?.[field]) ?? prefill,
  };
}

/**
 * The element of main a card is about: the one its answer became, else the one the analysis matched. Our own system is what no
 * card asks about: one called "Stripe sync" is not Stripe.
 */
export function elementFor(g: Ground, card: string, ...kinds: InterviewObject["kind"][]): InterviewObject | null {
  const c = g.candidates.get(card);
  for (const id of [own(g.i.file.made, card), c?.status === "accepted" ? c.matchedBy : undefined]) {
    const e = id === undefined ? undefined : g.model.byId.get(id);
    if (e && kinds.includes(e.kind) && e.id !== g.own.id) return e;
  }
  return null;
}

/** Of several cards with one element, the lowest has it, and of two alike the first by ID: the one that made it, else one with its name. */
export const claimRank = (g: Ground, card: string, name: string, e: InterviewObject): number => (own(g.i.file.made, card) === e.id ? 0 : isNamed(e, name) ? 1 : 2);

export const isIgnored = (g: Ground, id: string): boolean => g.candidates.get(id)?.status === "ignored" || !g.candidates.has(id);

/** Something a line, a list or a card about a value can name. */
interface Thing {
  ref: EndRef;
  /** What stands in front of `~owner` or `~about`: its card, else `el:<ID>`. */
  card: string;
  name: string;
  el: InterviewObject | null;
  /** Its card was answered, so a build adds it. */
  added: boolean;
  /** Where its code is, for its owner and what the folder says of itself. */
  folder: string | null;
  paths: readonly string[];
  /** It has these, on main or in what a build would write. */
  description: string;
  technology: string;
  /** Of a part whose product dp knows. */
  category?: CategoryWords;
  archType?: string;
  place?: Place;
  /** Of a thing a person typed or ticked, which has no card: the one with that answer. */
  by?: string;
  /** What stands for it in the ID of a line, when that is not its card. */
  line?: string;
  /** The description dp proposes when it has none: that of the kind of service a person picked. */
  says?: string;
  /** Nobody is asked what a system is built with. */
  system?: true;
}

const onMain = (e: InterviewObject): PlannedCard["onMain"] => ({ id: e.id, name: e.name });

/** The first of its code paths that is a folder with code. */
export const codeFolder = (g: Pick<Ground, "ev">, e: Pick<InterviewObject, "codePaths">): string | null => e.codePaths.find((p) => g.ev.sources.count(p) > 0) ?? null;

/** A thing on main. `card`: the card it keeps. */
function mainThing(g: Ground, e: InterviewObject, card: string | null, folder: string | null, more: Partial<Thing> = {}): Thing {
  return {
    ref: card === null ? `el:${e.id}` : `card:${card}`,
    card: card ?? cardIds.element(e.id),
    name: e.name,
    el: e,
    added: false,
    folder,
    paths: e.codePaths,
    description: e.description,
    technology: e.technologies.join(", "),
    archType: e.archType || (e.kind === "container" ? g.storeType(e.technologies) : undefined),
    ...(e.kind === "softwareSystem" ? { system: true } : {}),
    ...more,
  };
}

// ---------------------------------------------------------------- what a person typed

/** A thing a person typed or ticked in the answer of the card `by`. `key`: its key in `InterviewFile.made`. */
function typedThing(g: Ground, by: string, key: string, t: Pick<Thing, "name"> & Partial<Thing>): Thing {
  const paths = t.paths ?? [];
  return {
    ref: `card:${key}`,
    card: key,
    by,
    el: null,
    added: true,
    folder: codeFolder(g, { codePaths: paths.map(cleanPath) }),
    description: "",
    technology: "",
    ...(paths.length ? { place: { path: paths[0]! } } : {}),
    ...t,
    paths,
  };
}

/**
 * What the rows of an answer name, people aside: nothing of a deeper level can name those. Nor can anything have a line to our own
 * system: a row with its name makes nothing, and the build says why.
 */
function typedIn(s: Scope, card: string): Thing[] {
  const a = s.given(card);
  if (!a || s.choice(card) === null) return [];
  const ours = nameSlug(s.g.own.name);
  return typedThings(card, a)
    .filter((t) => t.type !== "person" && !t.clash && !(t.type === "system" && nameSlug(t.name) === ours))
    .map((t) =>
      typedThing(s.g, card, t.key, {
        name: t.name,
        description: t.description,
        technology: t.technologies.join(", "),
        ...(t.archType ? { archType: t.archType } : {}),
        ...(t.type === "system" ? { system: true } : {}),
        paths: t.codePaths,
      }),
    );
}

/** What the answers to the standing questions of a level name, in the order of the page. An answered question is always asked. */
const typedStanding = (s: Scope, level: InterviewLevel, container?: string): Thing[] =>
  [...STANDING[level]].sort((a, b) => shownAt(level, a) - shownAt(level, b)).flatMap((q) => typedIn(s, cardIds.standing(level, q.key, container)));

/** Rows of two questions can name one thing: the one something was said of already keeps its name, else the first one does. */
function saidFirst(s: Scope, typed: readonly Thing[]): Thing[] {
  const said = (t: Thing): boolean => [cardIds.about, cardIds.owner, cardIds.files].some((id) => s.stored(id(t.card)) !== undefined);
  return [...typed.filter(said), ...typed.filter((t) => !said(t))];
}

/**
 * The typed things an earlier build put on main: there they keep the name of their row, also when somebody renamed the element or
 * the row since. Only an element that answers are about by its own ID stays `el:<ID>`. Gives back the ones that are not on main.
 */
function typedOnMain(s: Scope, typed: readonly Thing[], things: Map<EndRef, Thing>, joined: Map<EndRef, string>, ...kinds: InterviewObject["kind"][]): Thing[] {
  const { g } = s;
  return saidFirst(s, typed).filter((t) => {
    // The row can be another kind of thing by now than the one it made: then that one is not it.
    const el = elementFor(g, t.card, ...kinds.filter((k) => (k === "softwareSystem") === (t.system === true)));
    if (!el) return true;
    const there = [...things.values()].find((x) => x.el?.id === el.id);
    if (there || g.byOwnId.has(el.id)) {
      const ref = there?.ref ?? `el:${el.id}`;
      if (ref !== t.ref) joined.set(t.ref, ref);
    } else things.set(t.ref, mainThing(g, el, t.card, codeFolder(g, el), { by: t.by!, ...(t.line === undefined ? {} : { line: t.line }), ...(t.place ? { place: t.place } : {}) }));
    return false;
  });
}

/**
 * The name an element of main goes on under although a folder or a service has its code (`card`): that of the row or the ticked file
 * that made it, or of what that card's own answer put its code into (`which`). Else everything answered about the thing before its
 * draft would be asked again after it, as of another one. undefined: the card's own.
 */
function otherName(s: Scope, typed: readonly Thing[], ...kinds: InterviewObject["kind"][]): (card: string, e: InterviewObject, which: string) => string | undefined {
  const { g } = s;
  const rows = new Map<string, EndRef>();
  for (const t of saidFirst(s, typed)) {
    const el = elementFor(g, t.card, ...kinds);
    if (el && !rows.has(el.id)) rows.set(el.id, t.ref);
  }
  return (card, e, which) => (own(g.i.file.made, card) === e.id ? undefined : (rows.get(e.id) ?? (which && onMainId(g, which) === e.id ? which : undefined)));
}

/** The other typed things. One name is one thing, as in the build: a name that is there already goes to that thing, and brings what it has not. */
function typedBeside(typed: readonly Thing[], things: Map<EndRef, Thing>, joined: Map<EndRef, string>): void {
  const key = (t: Thing): string => `${t.system ? "system" : ""}\u0000${nameSlug(t.name)}`;
  const named = new Map<string, Thing>();
  for (const t of things.values()) if (t.el?.kind !== "person" && !named.has(key(t))) named.set(key(t), t);
  for (const t of typed) {
    const there = named.get(key(t));
    if (!there) {
      things.set(t.ref, t);
      named.set(key(t), t);
      continue;
    }
    if (there.ref !== t.ref) joined.set(t.ref, there.ref);
    if (!there.el) there.added = true;
    if (!there.description.trim()) there.description = t.description;
    if (!there.technology.trim()) there.technology = t.technology;
    if (!there.archType && t.archType) there.archType = t.archType;
    if (!there.el || !there.paths.length) there.paths = [...new Set([...there.paths, ...t.paths])];
  }
}

const optionOf = (t: Thing): InterviewOption => ({ id: t.ref, label: t.name, ...(t.technology ? { detail: t.technology } : {}) });

// ---------------------------------------------------------------- cards of every level

/** `X~about`: only the fields that are empty. `around`: what the thing around it is built with, to offer for one without code of its own. */
function aboutCard(s: Scope, t: Thing, around = ""): PlannedCard[] {
  if (t.el?.linked || (!t.el && !t.added)) return [];
  const id = cardIds.about(t.card);
  const noDescription = !t.description.trim();
  // A file or a folder has none.
  const noTechnology = !t.system && t.archType !== "storage" && !t.technology.trim();
  const base = { id, words: { name: t.name }, name: t.name, ...(t.place ? { place: t.place } : {}) };
  if (!noDescription && !noTechnology) return t.el && s.stored(id) ? [make(s.section, { ...base, onMain: onMain(t.el) })] : [];
  const language = t.folder === null ? around : s.g.ev.sources.language(t.folder);
  return [
    make(s.section, {
      ...base,
      ...(noDescription ? {} : { variant: "technology" }),
      ...(t.el ? {} : { after: t.by ?? t.card }),
      fields: {
        description: noDescription ? { required: true, ...(t.says ? { value: t.says } : {}), offers: offersOf(s.g.ev, t.folder) } : null,
        technology: noTechnology ? { ...(noDescription ? {} : { required: true as const }), offers: language ? [{ text: language }] : [] } : null,
      },
      // An empty field is all this card can write, so main has nothing there: once it has, the field is gone, and so is this mark.
      proposal: { base: "", on: t.ref, now: { ...(noDescription ? { description: "" } : {}), ...(noTechnology ? { technologies: "" } : {}) }, evidence: [] },
    }),
  ];
}

/**
 * Two cards can name one thing, as an address and a setting of the same service do. What it does and what passes along its line is
 * asked once: on the card that has the answer already, else on the one of main, else on the first. `id`: of the card that would ask.
 */
function onceEach<T>(s: Scope, all: Iterable<T>, thingOf: (x: T) => Thing, id: (card: string) => string): T[] {
  const list = [...all];
  const has = (x: T): boolean => s.stored(id(thingOf(x).card)) !== undefined;
  const rank = (x: T): number => (has(x) ? 2 : thingOf(x).el ? 1 : 0);
  const first = new Map<string, T>();
  for (const x of list) {
    const name = nameSlug(thingOf(x).name);
    const there = first.get(name);
    if (there === undefined || rank(x) > rank(there)) first.set(name, x);
  }
  return list.filter((x) => has(x) || first.get(nameSlug(thingOf(x).name)) === x);
}

/** `X~owner`: the CODEOWNERS file gives the folder to someone else than the model shows. `shown`: what a new thing would inherit. */
function ownerCard(s: Scope, t: Thing, shown: string): PlannedCard[] {
  if (t.folder === null) return [];
  const rule = s.g.owner(t.folder);
  const owner = rule?.owners[0];
  if (!rule || owner === undefined) return [];
  const id = cardIds.owner(t.card);
  const now = t.el ? t.el.shownOwner : shown;
  const a = s.stored(id);
  const want = a?.choice === "yes" ? owner : a?.choice === "other" ? textIn(a.values?.owner) : undefined;
  const same = now.trim() === owner.trim();
  // The answer is on main, or main says the same by now, by whatever hand.
  const done = t.el && a && (same || (want !== undefined && t.el.owner.trim() === want.trim()));
  if (same && !done) return [];
  return [
    make(s.section, {
      id,
      words: { name: t.name, owner, pattern: rule.pattern, file: rule.path },
      name: t.name,
      saw: [{ text: fill(SAW.owner, { pattern: rule.pattern, owner }), path: rule.path, line: rule.line }],
      ...(done ? { onMain: { id: t.el!.id } } : {}),
      proposal: { base: "", on: t.ref, owner, now: { owner: now }, evidence: [{ kind: "file", path: rule.path, text: owner }] },
      ...(t.place ? { place: t.place } : {}),
    }),
  ];
}

/** `rel:R~label`: a line of this level that says nothing. */
function labelCard(s: Scope, r: InterviewRel): PlannedCard[] {
  const id = cardIds.label(r.id);
  const said = saysWhat(r.description);
  if (said && !s.stored(id)) return [];
  const [a, b] = [s.g.model.byId.get(r.source)?.name ?? r.source, s.g.model.byId.get(r.target)?.name ?? r.target];
  return [make(s.section, { id, words: { a, b }, ...(said ? { onMain: { id: r.id } } : {}), proposal: { base: "", on: `rel:${r.id}`, now: { description: r.description }, evidence: [] } })];
}

/** The lines of main that belong to a level (the deeper of their two ends) and pass `here`. */
const linesAt = (g: Ground, kinds: readonly string[], here: (a: InterviewObject, b: InterviewObject) => boolean): InterviewRel[] =>
  g.i.model.relationships.filter((r) => {
    const [a, b] = [g.model.byId.get(r.source), g.model.byId.get(r.target)];
    return a !== undefined && b !== undefined && (kinds.includes(a.kind) || kinds.includes(b.kind)) && here(a, b);
  });

/** A sign that people open it in a browser or call it from outside (`Need` "web"). */
function hasWeb(g: Ground): boolean {
  return (
    g.ev.more.composeParts.some((p) => p.ports && !p.devOnly) ||
    g.ev.webhooks.size > 0 ||
    [...g.ev.parts.values()].some((p) => p.facts.some((f) => f.kind === "k8s-workload" || f.kind === "serverless-function")) ||
    usersOf(g.i).includes("customers")
  );
}

/** The kinds of service the scan found, in packages, addresses and compose files. */
function categoriesFound(g: Ground): Set<string> {
  const found = [...[...g.ev.systems.keys()].map(g.service), ...[...g.ev.parts.values()].map((p) => (p.devOnly ? null : g.product(p)))];
  return new Set(found.flatMap((s) => (s ? [s.category] : [])));
}

const isStore = (t: Pick<Thing, "archType">): boolean => STORE_TYPES.has(t.archType ?? "");
/** What a level's things offer in a list: by name, the databases and queues after the parts that do something. */
const thingOptions = (things: Iterable<Thing>): InterviewOption[] => {
  const all = [...things];
  return [false, true].flatMap((store) =>
    all
      .filter((t) => isStore(t) === store)
      .map(optionOf)
      .sort(byName),
  );
};
function listsOf(source: (name: OptionSource) => InterviewOption[]): SectionLists {
  /** `askers`: the cards whose rows are in it. */
  const made = new Map<OptionSource, { list: InterviewOption[]; ids: ReadonlySet<string>; askers: ReadonlySet<string> }>();
  const get = (name: OptionSource) => {
    let there = made.get(name);
    if (!there) {
      const list = source(name);
      made.set(name, (there = { list, ids: new Set(list.map((o) => o.id)), askers: new Set(list.flatMap((o) => rowCard(o.id.replace(/^card:/, "")) ?? [])) }));
    }
    return there;
  };
  return {
    all: (name) => get(name).list,
    named: (name, card) => ({
      list: name,
      ...(get(name).ids.has(`card:${card}`) ? { but: `card:${card}` } : {}),
      ...(get(name).askers.has(card) ? { rowsOf: `card:${card}` } : {}),
    }),
  };
}

// ---------------------------------------------------------------- step 1

/** The runtime text of the intake is one the interview wrote: which choice, and the text behind it. */
const RUNTIMES: readonly [choice: string, text: string][] = [
  ["cloud", "In a cloud"],
  ["own", "On our own servers"],
  ["laptop", "Only on a laptop or desktop"],
];

/** The folder whose name keeps one out of the components: the highest of these below the container root above it, as the scan has it. */
function namedOut(folder: string, roots: ReadonlySet<string>): string | null {
  let found: string | null = null;
  for (const at of upward(folder)) {
    if (at === TOP || roots.has(at)) break;
    if (skippedName(at) !== null) found = at;
  }
  return found;
}

/**
 * The folders `about:folders` is about: the ones the scan left out by name, the ones that were added back, and the ones a person
 * said to keep out while the containers were others, so that the last scan does not list them. Such a decision stays in sight as
 * long as the folder has source files and is no component by now. `kept`: the places nobody is asked about as a part, because of
 * the name of a folder here.
 */
export function foldersOut(g: Ground): { listed: Map<string, { files: number; segment: string }>; kept: Set<string>; isBack(rel: string): boolean } {
  const { ev } = g;
  const { skippedComponents, inputs } = ev.more;
  const said = Object.entries((own(g.i.file.answers, "about:folders")?.values?.folders ?? {}) as Record<string, string>);
  const roots = new Set(inputs.roots);
  const scanned = new Set(inputs.addBack);
  const isBack = (rel: string): boolean => scanned.size > 0 && [...upward(rel)].some((at) => scanned.has(at));
  const listed = new Map(skippedComponents.map((f) => [f.path, { files: f.files, segment: f.segment }]));
  const kept = new Set(skippedComponents.map((f) => namedOut(f.path, new Set([...roots, f.root])) ?? f.path));
  const add = (folder: string, segment: string): boolean => {
    const files = listed.has(folder) ? 0 : ev.sources.direct(folder);
    if (files > 0) listed.set(folder, { files, segment });
    return files > 0;
  };
  // The ones the last scan added back are no left-out folders now: without them here, saving the card again would drop them.
  for (const folder of [...scanned, ...said.flatMap(([f, v]) => (v === "back" ? [f] : []))]) add(folder, lastName(folder));
  for (const [folder, v] of said) {
    if (v !== "keep" || ev.folders.has(folder) || roots.has(folder) || isBack(folder)) continue;
    const at = namedOut(folder, roots);
    if (at !== null && add(folder, lastName(at))) kept.add(folder);
  }
  return { listed, kept, isBack };
}

function aboutSection(s: Scope): SectionBuild {
  const { g } = s;
  const { ev, i } = g;
  const { intake } = i;
  const text = (v: string): string[] => (v.trim() ? [v.trim()] : []);
  const already = (list: readonly string[]): InterviewCard["saw"] => {
    const shown = list.length > 8 ? list.slice(0, 7) : list;
    return [...shown.map((t) => ({ text: t })), ...(shown.length < list.length ? [{ text: fill(SAW.more, { n: list.length - shown.length }) }] : [])];
  };
  const topPackage = ev.packages.get(TOP)?.find((p) => p.name);
  // The name a person gave the project says more than that of a package, which is offered beside it.
  const namedByPackage = i.projectName && topPackage && topPackage.name !== i.projectName ? [{ text: topPackage.name!, path: topPackage.path }] : [];
  const owner = g.owner(TOP);
  const [how, where] = RUNTIMES.flatMap(([choice, t]) => (intake.runtime === t ? [[choice, ""]] : intake.runtime.startsWith(`${t}: `) ? [[choice, intake.runtime.slice(t.length + 2)]] : []))[0] ?? [];

  const said = (s.stored("about:folders")?.values?.folders ?? {}) as Record<string, string>;
  const folders = [...foldersOut(g).listed]
    .sort((a, b) => cmp(a[0], b[0]))
    .slice(0, SKIPPED_SHOWN)
    .map(([path, f]) => ({ id: path, label: path, detail: fill(SKIPPED, { files: counted(f.files, "source file"), segment: f.segment }) }));

  const lists = listsOf((source) =>
    source === "skipped"
      ? folders
      : i.model.elements
          .filter((e) => e.kind === "softwareSystem" && !e.external)
          .map((e) => ({ id: `el:${e.id}`, label: e.name }))
          .sort(byName),
  );
  const card = (id: string, m: Omit<Make, "id"> = {}): PlannedCard => make("about", { id, lists, ...m });
  const cards = [
    card("about:name", {
      fields: { name: { value: intake.system.name.trim() || i.projectName || topPackage?.name || i.rootName, ...(namedByPackage.length && { offers: namedByPackage }) } },
      intake: text(intake.system.name),
    }),
    card("about:purpose", { fields: { purpose: { value: intake.system.purpose.trim(), offers: offersOf(ev, TOP) } }, intake: text(intake.system.purpose) }),
    card("about:users"),
    card("about:repos", { fields: { "several.repos": { value: intake.scope.otherRepos.join("\n") } }, intake: intake.scope.otherRepos }),
    ...(!g.own.sure || s.stored("about:own-system") ? [card("about:own-system")] : []),
    card("about:runtime", { fields: how && where ? { [`${how}.where`]: { value: where } } : {}, intake: text(intake.runtime), saw: how ? [] : already(text(intake.runtime)) }),
    card("about:depth"),
    card("about:owner", {
      fields: { owner: { value: intake.ownership.trim(), offers: owner?.owners[0] ? [{ text: owner.owners[0], path: owner.path, line: owner.line }] : [] } },
      intake: text(intake.ownership),
    }),
    card("about:glossary", { intake: intake.glossary.map((t) => `${t.term}: ${t.means}`), saw: already(intake.glossary.map((t) => fill(SAW.term, { term: t.term, means: t.means }))) }),
    card("about:audience", { fields: { audience: { value: intake.audience.trim() } }, intake: text(intake.audience) }),
    card("about:material"),
    card("about:closed", { intake: intake.mustNotOpen, saw: already(intake.mustNotOpen.map((name) => fill(SAW.closed, { name }))) }),
    ...(folders.length ? [card("about:folders", { items: folders.map((f) => f.id), fresh: folders.filter((f) => own(said, f.id) === undefined).length })] : []),
    card("about:exclude", { intake: intake.scope.exclude, saw: already(intake.scope.exclude.map((name) => fill(SAW.leftOut, { name }))) }),
  ];
  cards.forEach((c, rank) => (c.place = { rank }));
  return { cards, lists, offers: (ref) => lists.all("own-systems").some((o) => o.id === ref), listedAs: (ref) => ref, needs: new Set(), met: new Set() };
}

// ---------------------------------------------------------------- C1

/** The system of main that a picked or typed caller of a webhook stands for: itself, what its card became, or the one with its name. */
export function callerOf(file: InterviewInputs["file"], byId: ReadonlyMap<string, InterviewObject>, webhook: string, who: string): InterviewObject | null {
  const card = who.startsWith("card:") ? who.slice(5) : webhook;
  const e = byId.get(who.startsWith("el:") ? who.slice(3) : (own(file.made, card) ?? ""));
  if (e?.kind === "softwareSystem") return e;
  const name = who.startsWith("new:") ? who.slice(4) : (familyOf(card)?.parts.system ?? "");
  return (name && [...byId.values()].find((x) => x.kind === "softwareSystem" && isNamed(x, name))) || null;
}

const FIRST_WORDS = new Set(["sdk", "client", "api", "driver", "connector"]);
/** Names that sound like a service first, then the others; what is only for development, or comes with another package, last. */
const packageOrder = (d: UnknownDependency): number =>
  d.aside === "indirect"
    ? 3
    : d.aside
      ? 2
      : slugify(d.name)
            .split("-")
            .some((w) => FIRST_WORDS.has(w))
        ? 0
        : 1;
const packageId = (d: Pick<UnknownDependency, "ecosystem" | "name">): string => `${d.ecosystem}:${d.name}`;

/** What every `c1:deps:` answer decided, by package; a later one wins. `but`: without the answer of this card. */
function packageDecisions(s: Scope, but = ""): Map<string, boolean> {
  const out = new Map<string, boolean>();
  if (s.used !== "stored") return out;
  const answers = Object.entries(s.g.i.file.answers).filter(([id, a]) => id.startsWith("c1:deps:") && id !== but && choiceIn(id, a) !== null);
  for (const [, a] of answers.sort((x, y) => cmp(x[1].at, y[1].at) || cmp(x[0], y[0]))) {
    const items = ticksIn(a.values?.items);
    for (const p of items?.no ?? []) out.set(p, false);
    for (const p of items?.yes ?? []) out.set(p, true);
  }
  return out;
}

/** The names of a setting that dp can place itself: a service it found (`SENTRY_DSN`), or a part (`API_URL`). */
function settingsKnown(g: Ground): (name: string) => boolean {
  const systems = [...g.ev.systems.keys()].map((n) => slugify(n));
  const known = new Set(systems);
  const parts = new Set([...g.ev.parts.values()].map((p) => p.key));
  return (name) => {
    const w = name.split("-").slice(0, 12);
    if (parts.has(w.slice(0, -1).join("-"))) return true;
    for (let a = 0; a < w.length; a++) for (let b = a + 1; b <= w.length; b++) if (known.has(w.slice(a, b).join("-"))) return true;
    return false;
  };
}

/** Settings that hold an address of something dp cannot name (`c1:var`). */
export function addressSettings(g: Ground): [name: string, facts: Fact[]][] {
  const { ev } = g;
  const known = settingsKnown(g);
  const linked = new Set(ev.more.composeLinks.map((l) => l.variable));
  const placed = new Set([...ev.systems.values(), ...ev.hosts.values()].flat().map((f) => `${f.path}\u0000${f.line ?? 0}`));
  return [...ev.variables]
    .filter(([name, facts]) => {
      // `apiUrl` is `api-url` too.
      const slug = slugify(name.replace(/([a-z0-9])([A-Z])/g, "$1_$2"));
      const upper = slug.toUpperCase().split("-");
      return (
        ADDRESS_ENDINGS.includes(upper[upper.length - 1]!) &&
        !OWN_ADDRESS_NAMES.has(upper.join("_")) &&
        !STORE_NAME_STARTS.has(upper[0]!) &&
        !linked.has(name) &&
        !facts.some((f) => placed.has(`${f.path}\u0000${f.line ?? 0}`)) &&
        !known(slug)
      );
    })
    .sort((a, b) => cmp(a[0], b[0]));
}

/** The unknown packages by the card that asks about them: one per container root, or one for the repository. */
export function packageCards(ev: Ground["ev"]): Map<string, UnknownDependency[]> {
  const out = new Map<string, UnknownDependency[]>();
  const list = ev.more.unknownDependencies.filter((d) => readsBack(cardIds.package(d.ecosystem, d.name), "c1:dep"));
  const whole = new Set(list.map((d) => d.path)).size > MANIFESTS_MAX;
  const root = pathIndex(ev.more.inputs.roots, (r) => [r]);
  for (const d of list) {
    const at = cardIds.packages(whole ? "*" : (root(d.path)[0] ?? TOP));
    const id = readsBack(at, "c1:deps") ? at : cardIds.packages("*");
    const there = out.get(id);
    if (there) there.push(d);
    else out.set(id, [d]);
  }
  for (const deps of out.values()) deps.sort((a, b) => packageOrder(a) - packageOrder(b) || cmp(a.name, b.name) || cmp(a.ecosystem, b.ecosystem));
  return new Map([...out].sort((a, b) => cmp(a[0], b[0])));
}

function c1Section(s: Scope): SectionBuild {
  const { g } = s;
  const { ev, i, model } = g;
  const cards: PlannedCard[] = [];
  const things = new Map<EndRef, Thing>();
  /** A typed thing, and the one of that name that was there. */
  const joined = new Map<EndRef, string>();
  const claimed = new Set<string>();
  const main = (card: string) => elementFor(g, card, "softwareSystem", "person");
  const users = usersOf(i);
  const ownName = g.own.name || i.rootName;

  /** What stands on the other side of a line, its card made. */
  interface Side {
    thing: Thing;
    known?: CategoryWords;
    /** Its card says that another team owns it. */
    team: boolean;
    evidence: ImportEvidence[];
  }
  const sides: Side[] = [];
  const put = (side: Side): void => {
    things.set(side.thing.ref, side.thing);
    if (side.thing.el) claimed.add(side.thing.el.id);
    sides.push(side);
  };
  const thing = (card: string, el: InterviewObject | null, name: string, description: string, place: Place): Thing =>
    el
      ? mainThing(g, el, card, null, { place })
      : { ref: `card:${card}`, card, name, el: null, added: s.choice(card) !== null, folder: null, paths: [], description, technology: "", system: true, place };

  for (const [system, facts] of [...ev.systems].sort((a, b) => cmp(a[0], b[0]))) {
    const id = cardIds.system(system);
    if (isIgnored(g, id)) continue;
    const service = g.service(system);
    const known = categoryWords(service?.category ?? /^([^;]+); /.exec(facts.find((f) => f.kind === "service-dependency")?.detail ?? "")?.[1] ?? "");
    const infra = isInfra(service) || [...ev.parts.values()].some((p) => !isIgnored(g, p.id) && g.product(p)?.system === system);
    const el = main(id);
    const place = facts[0]!;
    // One a person described has a kind, and no shape of its own.
    const shape = service?.archType ?? (service && i.intake.services.includes(service) ? archTypeOf(service.category) : undefined);
    cards.push(
      make("c1", {
        id,
        variant: infra ? "infra" : "known",
        words: { name: system, word: known.word },
        name: system,
        saw: sawFacts(facts),
        backed: !infra,
        fields: { description: { value: known.description } },
        proposal: {
          base: system,
          object: { type: "system", name: system, external: true, ...(shape ? { archType: shape } : {}), technologies: [], codePaths: [] },
          now: {},
          evidence: scanEvidence(facts),
        },
        ...(el ? { onMain: onMain(el) } : {}),
        place,
      }),
    );
    const choice = s.choice(id);
    if (!el && (choice === "no" || choice === "part" || (infra && choice === null))) continue;
    const name = choice === "rename" ? s.text(id, "name", system) : system;
    put({ thing: thing(id, el, name, s.text(id, "description", known.description), place), ...(infra ? {} : { known }), team: false, evidence: scanEvidence(facts) });
  }

  /** A host, a setting or a package: only a person can say what is behind it. */
  const asked = (id: string, m: Omit<Make, "id">, at: { path: string; line?: number }, name: string): void => {
    const el = main(id);
    const evidence = [fileEvidence(at, name)];
    cards.push(
      make("c1", {
        id,
        words: { name, file: at.path },
        name,
        place: at,
        ...m,
        proposal: { base: "", object: { type: "system", name: "", external: true, technologies: [], codePaths: [] }, now: {}, evidence },
        ...(el ? { onMain: onMain(el) } : {}),
      }),
    );
    const choice = s.choice(id);
    if (!el && choice !== "system" && choice !== "team") return;
    // The kind of service a person picked for a package says as much as that of one dp knows.
    const category = choice === "system" ? s.text(id, "category") : "";
    const known = category && category !== OTHER_CATEGORY ? categoryWords(category) : null;
    const t = thing(id, el, s.text(id, "name", name), "", at);
    put({ thing: known ? { ...t, says: known.description } : t, ...(known ? { known } : {}), team: choice === "team", evidence });
  };
  for (const [host, facts] of [...ev.hosts].sort((a, b) => cmp(a[0], b[0]))) if (!isIgnored(g, cardIds.host(host))) asked(cardIds.host(host), { saw: sawFacts(facts) }, facts[0]!, host);
  for (const [name, facts] of addressSettings(g)) asked(cardIds.variable(name), { saw: sawFacts(facts) }, facts[0]!, name);

  const packages = packageCards(ev);
  const decided = packageDecisions(s);
  for (const [id, deps] of packages) {
    const root = id.slice("c1:deps:".length);
    const shown = deps.slice(0, PACKAGES_SHOWN);
    const before = packageDecisions(s, id);
    const value = shown.map(packageId).filter((p) => before.get(p));
    const several = new Set(deps.map((d) => d.path)).size > 1;
    cards.push(
      make("c1", {
        id,
        variant: root === "*" || root === TOP ? "repository" : "folder",
        words: { name: root, packages: counted(deps.length, "package"), more: deps.length > shown.length ? ` Not shown: ${deps.length - shown.length} more.` : "" },
        saw: [...new Map(deps.map((d) => [d.path, { text: fill("{packages}", { packages: counted(deps.filter((x) => x.path === d.path).length, "package") }), path: d.path }])).values()].slice(0, 8),
        fields: {
          "some.items": {
            options: shown.map((d) => ({ id: packageId(d), label: d.name, ...(several ? { detail: d.path } : {}), ...(d.aside ? { group: ASIDE[d.aside] } : {}) })),
            value,
          },
        },
        items: shown.map(packageId).sort(cmp),
        fresh: shown.filter((d) => !decided.has(packageId(d))).length,
        place: { path: deps[0]!.path },
      }),
    );
    for (const d of deps)
      if (decided.get(packageId(d)))
        asked(cardIds.package(d.ecosystem, d.name), { after: id, saw: [{ text: fill(SAW["service-dependency"], { name: d.name }), path: d.path, ...(d.line ? { line: d.line } : {}) }] }, d, d.name);
  }

  // ---- people
  const people = new Map<string, { name: string; words: string }>();
  for (const [key, p] of Object.entries(PEOPLE)) if (users.includes(key)) people.set(key, p);
  for (const u of users) {
    const typed = u.startsWith("new:") ? u.slice(4).trim() : "";
    // The key stands in a card ID, where "~" begins what a card about it is called.
    const key = nameSlug(typed).replaceAll("~", "-");
    if (typed && !people.has(key)) people.set(key, { name: typed, words: typed });
  }
  for (const [key, p] of people) {
    const id = cardIds.person(key);
    // The scan finds no people, so nothing but their name can tell that main has them.
    const el = elementFor(g, id, "person") ?? model.people.find((e) => isNamed(e, p.name)) ?? null;
    if (el) claimed.add(el.id);
    cards.push(
      make("c1", {
        id,
        words: { words: p.words },
        name: p.words,
        after: "about:users",
        fields: { name: { value: p.name } },
        proposal: { base: p.name, object: { type: "person", name: p.name, technologies: [], codePaths: [] }, line: { from: `card:${id}`, to: "own", technologies: [] }, now: {}, evidence: [] },
        ...(el ? { onMain: onMain(el) } : {}),
      }),
    );
  }

  // ---- what every other card of the level can name
  const webhooks = [...ev.webhooks].sort((a, b) => cmp(a[0], b[0])).filter(([route]) => !isIgnored(g, cardIds.webhook(route)));
  /** The caller a person typed on the card of an address. */
  const callers = webhooks.flatMap(([route]) => {
    const id = cardIds.webhook(route);
    const who = s.choice(id) === "system" ? s.text(id, "who") : "";
    return who.startsWith("new:") && who.slice(4).trim() ? [typedThing(g, id, id, { name: who.slice(4).trim(), system: true })] : [];
  });
  const typed = [...typedStanding(s, "c1"), ...(users.includes(OTHER_SYSTEMS) ? typedIn(s, "c1:callers") : []), ...callers];
  const notThere = typedOnMain(s, typed, things, joined, "softwareSystem");
  for (const t of things.values()) if (t.el) claimed.add(t.el.id);
  for (const e of i.model.elements) if (e.kind === "softwareSystem" && e.id !== g.own.id && !claimed.has(e.id)) things.set(`el:${e.id}`, mainThing(g, e, null, null));
  typedBeside(notThere, things, joined);
  const end = endOf(g, things, joined);
  const lists = listsOf((source) => (source === "systems" ? thingOptions([...things.values()].filter((t) => t.el?.kind !== "person")) : []));
  /** What dp takes for the caller by the name of the address. Never one a person only typed so far: a proposal does not rest on an answer beside it. */
  const known = lists.all("systems").filter((o) => slugify(o.label) !== "element" && ((t) => t !== null && (t.el !== null || t.by === undefined))(end(o.id)));

  // ---- calls
  for (const [route, facts] of webhooks) {
    const id = cardIds.webhook(route);
    // Its caller can be on main without the line, so an answer that names one waits for the line.
    const a = s.stored(id);
    const caller = a?.choice === "system" ? callerOf(g.i.file, model.byId, id, textIn(a.values?.who) ?? "") : null;
    const line = caller && g.own.id !== null ? model.lines(caller.id, g.own.id)[0] : undefined;
    const named = a?.choice !== "system" && g.candidates.get(id)?.status === "accepted";
    const el = named ? main(id) : null;
    const who = known.filter((o) => o.id !== `card:${id}` && says(route, o.label)).sort((a, b) => b.label.length - a.label.length || cmp(a.id, b.id))[0]?.id;
    cards.push(
      make("c1", {
        id,
        words: { name: route },
        name: route,
        saw: sawFacts(facts),
        fields: { "system.who": who ? { value: who } : {}, "system.label": { value: WEBHOOK_LABEL } },
        lists,
        // Who calls is picked or typed on this card.
        proposal: { base: "", line: { from: `card:${id}`, to: "own", technologies: [] }, now: {}, evidence: [fileEvidence(facts[0]!, route)] },
        ...(line ? { onMain: { id: line.id } } : named ? { onMain: el ? onMain(el) : {} } : {}),
        place: facts[0]!,
      }),
    );
  }
  if (users.includes(OTHER_SYSTEMS)) cards.push(make("c1", { id: "c1:callers", after: "about:users", proposal: { base: "", now: {}, evidence: [] } }));

  // ---- what passes between the system and each of them
  for (const { thing: t, known, team, evidence } of onceEach(s, sides, (x) => x.thing, cardIds.line)) {
    const id = cardIds.line(t.card);
    const a = s.stored(id);
    const way = a?.choice === "yes" ? textIn(a.values?.way) : undefined;
    const [out, back] = g.own.id !== null && t.el ? [model.lines(g.own.id, t.el.id)[0], model.lines(t.el.id, g.own.id)[0]] : [];
    const there = way === "both" ? out && back && out : (out ?? (way === "in" ? back : undefined));
    cards.push(
      make("c1", {
        id,
        words: { own: ownName, name: t.name },
        name: t.name,
        backed: known !== undefined && known.label !== null,
        ...(t.el ? {} : { after: t.card }),
        fields: {
          label: { ...(known?.label ? { value: known.label } : {}), ...(known?.offers ? { offers: known.offers.map((text) => ({ text })) } : {}) },
          way: { value: "out" },
          // Who owns it is written only on a system this build makes: on main, dp would ask for nothing.
          owner: t.el ? null : team ? { value: "team" } : {},
        },
        proposal: { base: "", line: { from: "own", to: t.ref, technologies: [] }, now: {}, evidence },
        ...(there ? { onMain: { id: there.id } } : {}),
        ...(t.place ? { place: t.place } : {}),
      }),
    );
  }

  // ---- descriptions and labels
  const ours = g.own.id === null ? undefined : model.byId.get(g.own.id);
  // Step 1 asked what it is for, and a build writes that where main says nothing.
  const purpose = ours && s.stored("about:purpose")?.choice === "set" && !s.stored(cardIds.about(cardIds.element(ours.id))) ? i.intake.system.purpose : "";
  const outside = [...things.values()].filter((t) => t.el?.kind !== "person");
  const itself = ours ? [mainThing(g, ours, null, TOP, { description: ours.description.trim() || purpose })] : [];
  // A person may leave "who they are" empty. Once on main they are asked about like the rest: C1 cannot be finalized without it.
  const peopleOnMain = model.people.map((e) => mainThing(g, e, null, null, { system: true }));
  for (const t of [...itself, ...onceEach(s, outside, (x) => x, cardIds.about), ...peopleOnMain]) cards.push(...aboutCard(s, t));
  for (const r of linesAt(g, ["person", "softwareSystem"], (a, b) => [a, b].every((e) => e.kind === "person" || e.kind === "softwareSystem"))) cards.push(...labelCard(s, r));

  const found = categoriesFound(g);
  const needs = new Set<Need>(hasWeb(g) ? ["web"] : []);
  const met = new Set<Met>();
  if (users.includes("staff")) met.add("staff");
  if (users.includes(OTHER_SYSTEMS) || webhooks.length) met.add("callers");
  if (found.has("identity")) met.add("identity-found");
  if (found.has("email") || found.has("sms")) met.add("messages-found");
  return { cards, lists, offers: stillThere(g, null, [...things.keys(), ...joined.keys()], []), listedAs: listedIn(end, []), needs, met };
}

// ---------------------------------------------------------------- C2

const isContainer = (e: InterviewObject): boolean => e.kind === "container";
/** `c2:api` as `api`, a ticked file as its path, an element with no card as `el:<ID>`: what stands for it in the ID of a line. */
const inLine = (t: Thing, level: "c2" | "c3"): string => t.line ?? (t.card.startsWith(`${level}:`) ? t.card.slice(3) : t.card);
/** What a picked `el:` or `card:` is on main: the element, or what the card's answer became. Never our own system, which no list has. */
export function onMainId(g: Ground, ref: string): string | undefined {
  const id = ref.startsWith("el:") ? ref.slice(3) : own(g.i.file.made, ref.replace(/^card:/, ""));
  return id !== undefined && g.model.byId.has(id) ? id : undefined;
}

/**
 * Whether something an answer picked is still there. `gone`: the ones answered as part of another, so that no two name each other.
 * `home`: whose parts the section is about, null at C1. One that was moved to another home is a part there, and none here.
 */
function stillThere(g: Ground, home: string | null, there: readonly EndRef[], gone: readonly EndRef[]): (ref: string) => boolean {
  const [yes, no] = [new Set<string>(there), new Set<string>(gone)];
  const kind = home === g.own.id ? "container" : "component";
  const moved = (ref: string): boolean => home !== null && ref.startsWith("el:") && ((e) => e?.kind === kind && e.parent !== home)(g.model.byId.get(ref.slice(3)));
  return (ref) => !no.has(ref) && (yes.has(ref) || (onMainId(g, ref) !== undefined && !moved(ref)));
}

/** Where a thing went, through every "is the same as", and an element of main by whatever name it is picked. null: it is not (yet) an end of a line. */
function endOf(g: Ground, things: ReadonlyMap<EndRef, Thing>, joined: ReadonlyMap<EndRef, string>): (ref: string) => Thing | null {
  const byElement = new Map([...things.values()].flatMap((t) => (t.el ? [[t.el.id, t] as const] : [])));
  return (ref) => {
    let at = ref;
    // A shared card, a twin and an answer can follow each other; more is a circle.
    for (let n = 0; n < 10; n++) {
      const next = joined.get(at as EndRef);
      if (next === undefined) return things.get(at as EndRef) ?? byElement.get(onMainId(g, at) ?? "") ?? null;
      at = next;
    }
    return null;
  };
}

/** "worker is the same as api", with api put into worker since: the answer would lead back to itself. */
function comesBack(joined: ReadonlyMap<EndRef, string>, which: string, ref: EndRef): boolean {
  let at: string | undefined = which;
  for (let n = 0; n < 10 && at !== undefined; n++) {
    if (at === ref) return true;
    at = joined.get(at as EndRef);
  }
  return false;
}

/** `SectionBuild.listedAs`. `gone`: the ones a person said are part of another, or dp takes for that. A pick of one of these is asked again, or waits. */
function listedIn(end: (ref: string) => Thing | null, gone: readonly EndRef[]): (ref: string) => string {
  const stay = new Set<string>(gone);
  return (ref) => (stay.has(ref) ? ref : (end(ref)?.ref ?? ref));
}

/** Its code is not here. A compose service without a folder says so; the image of a Kubernetes workload only when dp knows the product. */
export const isReadyMade = (g: Ground, p: ScannedPart): boolean => p.folder === null && (p.service || p.devOnly || g.product(p) !== null);

/** A part starts below the top of the code: then one that starts at the top has only the files that start it. */
export const startsBelow = (parts: readonly ScannedPart[]): boolean => parts.some((p) => p.folder !== null && p.folder !== TOP);

/** The code paths of a part. `below`: `startsBelow` of the parts it is one of. */
export function partPaths(p: ScannedPart, below: boolean): string[] {
  if (p.folder === null) return [];
  // The whole code folder only for the one that has it to itself; else the files that start it.
  if (p.folder !== TOP) return [p.folder];
  return below ? [...new Set(p.facts.filter((f) => f.kind !== "compose-service" && f.kind !== "k8s-workload").map((f) => f.path))].sort(cmp) : [TOP];
}

/** Whether a part has a file, one that the ignore list leaves out too. No folder is asked about for such a file, whatever the answers are. */
export function startedIn(parts: Iterable<ScannedPart>, below: boolean): (file: string) => boolean {
  const at = pathIndex([...parts], (p) => partPaths(p, below));
  return (file) => at(file).length > 0;
}

/** The source files in each of these folders, without those of what starts further down (`taken`). */
export function filesIn(folders: readonly string[], files: readonly string[], taken: (folder: string) => boolean): ReadonlyMap<string, readonly string[]> {
  const out = new Map<string, string[]>(folders.map((dir) => [dir, []]));
  if (out.size)
    for (const f of files)
      for (const dir of upward(f)) {
        out.get(dir)?.push(f);
        if (taken(dir)) break;
      }
  return out;
}

/** The other part with the same folder that a Dockerfile or a package most likely belongs to, or null. */
function twinsIn(parts: readonly ScannedPart[]): (p: ScannedPart, there: (id: string) => boolean) => ScannedPart | null {
  const at = partsByFolder(parts);
  return (p, there) => {
    const first = p.weak && p.folder !== null ? at.get(p.folder)?.find((x) => x.id === p.id || there(x.id)) : undefined;
    return first && first.id !== p.id ? first : null;
  };
}

function c2Section(s: Scope): SectionBuild {
  const { g } = s;
  const { ev, i, model } = g;
  const cards: PlannedCard[] = [];
  const things = new Map<EndRef, Thing>();
  /** A card, and what it is part of: an answer, or what dp takes it for while its card is open. */
  const joined = new Map<EndRef, string>();
  const inOwn = (e: InterviewObject): boolean => isContainer(e) && e.parent === g.own.id;
  /** Of parts with one folder that are containers of their own, the one that is on main has the folder of the others too: it is none of them. */
  const main = (card: string) => {
    const e = elementFor(g, card, "container");
    const group = sharedBy.get(card);
    if (!e || !group || s.choice(cardIds.shared(group.what)) !== "each") return e;
    const is = (p: ScannedPart): boolean => own(i.file.made, p.id) === e.id || isNamed(e, p.key);
    return is(ev.parts.get(card)!) || !group.parts.some(is) ? e : null;
  };
  const parts = [...ev.parts.values()].filter((p) => !isIgnored(g, p.id));
  const nameOf = (p: ScannedPart): string => {
    const name = g.candidates.get(p.id)?.name ?? p.key;
    return name === TOP ? i.rootName : name;
  };

  // ---- parts with the same code
  const readyMade = (p: ScannedPart): boolean => isReadyMade(g, p);
  const sharedBy = new Map<string, SharedCode>();
  /** Parts whose card waits for the answer to that question. */
  const hidden = new Set<string>();
  /** Parts that are gone into the one that stays. */
  const merged = new Set<string>();
  let sharedCards = 0;
  for (const group of ev.shared) {
    const id = cardIds.shared(group.what);
    const here = group.parts.filter((p) => !isIgnored(g, p.id));
    if (!readsBack(id, "c2:shared") || here.length < 2 || (!s.stored(id) && here.every((p) => main(p.id)))) continue;
    sharedCards++;
    const image = group.what.startsWith("image:");
    cards.push(
      make("c2", {
        id,
        variant: image ? "image" : group.what === TOP ? "top" : "folder",
        words: { list: listed(here.map(nameOf)), name: image ? group.what.slice(6) : group.what },
        saw: sawFacts(here.flatMap((p) => p.facts.filter((f) => f.kind === "compose-service" || f.kind === "k8s-workload"))),
        fields: { "one.keep": { options: group.parts.map((p) => ({ id: serviceRef(p), label: nameOf(p) })), value: serviceRef(group.parts[0]!) } },
        items: group.parts.map((p) => p.id),
        place: { path: group.what },
      }),
    );
    for (const p of here) sharedBy.set(p.id, group);
    const choice = s.choice(id);
    const keep = choice === "one" && s.given(id)?.of === sharedMark(group) ? s.text(id, "keep") : "";
    const kept = here.find((p) => serviceRef(p) === keep);
    // "I don't know" opens the parts as well: each can still be answered for itself.
    if (choice === "each" || s.given(id)?.choice === DONT_KNOW) continue;
    for (const p of here) {
      if (main(p.id) || p === kept) continue;
      if (!kept) hidden.add(p.id);
      else {
        merged.add(p.id);
        joined.set(serviceRef(p), serviceRef(kept));
      }
    }
  }

  /** Parts that are out with the one they are a second trace of. */
  const settled = s.used === "stored" ? settledTraces(ev.parts.values(), i.file, (x) => merged.has(x)) : new Map<string, ScannedPart>();
  for (const id of settled.keys()) merged.add(id);

  // ---- what each part would be
  const below = startsBelow(parts);
  const writtenBy = (p: ScannedPart) => {
    const product = g.product(p);
    const infra = isInfra(product);
    const offers = offersOf(ev, p.folder);
    // Two parts from one folder do not do the same: what the folder says of itself is only offered.
    const several = (sharedBy.get(p.id)?.parts.filter((x) => !merged.has(x.id) && !isIgnored(g, x.id)).length ?? 0) > 1;
    return {
      product,
      infra,
      offers,
      technology: product?.system ?? (p.folder === null ? "" : ev.sources.language(p.folder)),
      description: (several ? "" : offers[0]?.text) ?? (infra ? categoryWords(product!.category).description : ""),
      codePaths: partPaths(p, below),
    };
  };
  const written = new Map(parts.map((p) => [p.id, writtenBy(p)]));

  /** Two candidates can be one element (a Dockerfile and a package of the same folder): the first claims it. */
  const claimed = new Map<string, string>();
  const root = cardIds.root;
  const goesBy = otherName(s, [...typedIn(s, root), ...typedStanding(s, "c2")], "container");
  const claim = (e: InterviewObject, card: string, folder: string | null, more: Partial<Thing>): void => {
    const other = goesBy(card, e, s.choice(card) === "same" ? s.text(card, "which") : "");
    if (other !== undefined) return void joined.set(`card:${card}`, other);
    const first = claimed.get(e.id);
    if (first !== undefined) return void joined.set(`card:${card}`, `card:${first}`);
    claimed.set(e.id, card);
    things.set(`card:${card}`, mainThing(g, e, card, folder, more));
  };
  const onMainNow = parts.flatMap((p) => {
    const e = main(p.id);
    return e ? [{ p, e, first: claimRank(g, p.id, p.key, e) }] : [];
  });
  for (const { p, e } of onMainNow.sort((a, b) => a.first - b.first || cmp(a.p.id, b.p.id))) {
    const w = written.get(p.id)!;
    claim(e, p.id, p.folder, { place: p.facts[0]!, paths: [...e.codePaths, ...(p.folder === null ? [] : [p.folder])], ...(w.product ? { category: categoryWords(w.product.category) } : {}) });
  }
  const isMain = new Set(onMainNow.map(({ p }) => p.id));
  const addPart = (p: ScannedPart, added: boolean): void => {
    const w = written.get(p.id)!;
    things.set(serviceRef(p), {
      ref: serviceRef(p),
      card: p.id,
      name: s.choice(p.id) === "rename" ? s.text(p.id, "name", nameOf(p)) : nameOf(p),
      el: null,
      added,
      folder: p.folder,
      paths: [...w.codePaths, ...(p.folder === null ? [] : [p.folder])],
      description: s.text(p.id, "description", w.description),
      technology: s.text(p.id, "technology", w.technology),
      ...(w.product ? { category: categoryWords(w.product.category) } : {}),
      archType: w.product?.archType ?? g.storeType(splitTech(s.text(p.id, "technology", w.technology))),
      place: p.facts[0]!,
    });
  };
  const same: { p: ScannedPart; which: string }[] = [];
  const open: ScannedPart[] = [];
  for (const p of parts) {
    if (isMain.has(p.id) || hidden.has(p.id) || merged.has(p.id)) continue;
    const choice = s.choice(p.id);
    if (choice === "same") same.push({ p, which: s.text(p.id, "which") });
    else if (choice === "yes" || choice === "rename") addPart(p, true);
    else if (choice === null) open.push(p);
  }

  // ---- code that no file starts
  /** Cards that offer the parts: made when all of them are known. */
  const later: (() => PlannedCard)[] = [];
  const files = ev.sources.files;
  const byMain = pathIndex(
    model.containers.filter((c) => c.parent === g.own.id),
    (c) => c.codePaths,
  );
  const codeOnMain = files.some((f) => byMain(f).length > 0);
  const rejected = (p: ScannedPart): boolean => ["no", "library", "same"].includes(s.choice(p.id) ?? "");
  /** A person made a part of a folder already, so that question is behind them: asked now, it would take their answer away. Not of one that is gone. */
  const hasFiles = (dir: string): boolean => (dir === TOP ? ev.sources.direct(dir) : ev.sources.count(dir)) > 0;
  const folderAnswered =
    !s.stored(root) &&
    Object.keys(i.file.answers).some((id) => {
      const { family, parts } = familyOf(id) ?? {};
      return family?.key === "c2:folder" && s.given(id)?.choice === "own" && hasFiles(parts!.folder!); // the ID of this family has a folder
    });
  /** Every part that may stay is a ready-made image: nothing says how the code here is run. */
  const bare = files.length > 0 && !folderAnswered && parts.every((p) => merged.has(p.id) || rejected(p) || readyMade(p));
  const rootMain = main(root);
  const rootAsked = bare && !codeOnMain && !rootMain;
  const rootShown = rootAsked || (bare && s.stored(root) !== undefined);
  /** A draft can still make what its answer says. Once other code is on main, the card is done. */
  const rootOpen = rootShown && !codeOnMain && !rootMain;
  /** The programs a person typed there: the ones on main, and the ones to come. */
  const programs = typedIn(s, root).filter((t) => rootOpen || main(t.card));
  if (rootShown) {
    const done = rootMain || codeOnMain || (programs.length > 0 && programs.every((t) => main(t.card)));
    const technology = ev.sources.language(TOP);
    const filled = { value: g.own.name || i.rootName };
    const about = { offers: offersOf(ev, TOP) };
    cards.push(
      make("c2", {
        id: root,
        words: { files: counted(files.length, "source file") },
        saw: files.slice(0, 8).map((f) => ({ text: lastName(f), path: f })),
        fields: Object.fromEntries(
          ["one.", "library."].flatMap(
            (c) =>
              [
                [`${c}name`, filled],
                [`${c}technology`, { value: technology }],
                [`${c}description`, about],
              ] as [string, Filled][],
          ),
        ),
        proposal: {
          base: i.rootName,
          object: { type: "container", name: g.own.name || i.rootName, parent: "own", technologies: technology ? [technology] : [], codePaths: [TOP] },
          now: {},
          evidence: [],
        },
        ...(done ? { onMain: rootMain ? onMain(rootMain) : {} } : {}),
        place: { path: TOP },
      }),
    );
    const choice = s.choice(root);
    if (rootMain) claim(rootMain, root, TOP, {});
    else if (rootOpen && (choice === "one" || choice === "library"))
      things.set(`card:${root}`, {
        ref: `card:${root}`,
        card: root,
        name: s.text(root, "name", g.own.name || i.rootName),
        el: null,
        added: true,
        folder: TOP,
        paths: [TOP],
        description: s.text(root, "description"),
        technology: s.text(root, "technology", technology),
      });
  }

  /** The folders with a card of their own (`c2:folder`), the top one aside. */
  const askedFolders = new Set<string>();
  /**
   * The card of a folder. `name`: of the container it would be. `open`: its source files that no container of main has; none: main
   * has it by now. `inside`: the part a package lies in, `ref` null for one that is no part of the system.
   */
  const askFolder = (dir: string, name: string, open: readonly string[], all: number, inside?: { ref: EndRef | null; after?: string; packages: readonly ScanPackage[] }): void => {
    const id = cardIds.folder(dir);
    const el = main(id);
    const shown = dir === TOP ? i.rootName : dir;
    const technology = ev.sources.language(dir);
    const offers = offersOf(ev, dir);
    const codePaths = dir === TOP ? open.slice(0, 200) : [dir];
    if (dir !== TOP) askedFolders.add(dir);
    later.push(() => {
      // A part that starts at the top of the code most likely runs what lies below it.
      const atTop = parts.filter((p) => p.folder === TOP && things.has(serviceRef(p)));
      const around = inside?.ref ? end(inside.ref) : null;
      const builds = (inside?.packages ?? []).map((p) => ({ text: p.name ? fill(SAW.buildFile, { name: p.name }) : SAW.buildFileOnly, path: p.path }));
      return make("c2", {
        id,
        variant: dir === TOP ? "top" : around ? "package" : "only",
        words: { name: shown, files: counted(all, "source file"), ...(around ? { other: around.name, file: builds[0]!.path } : {}) },
        ...(dir === TOP ? {} : { name: shown }),
        saw: [...builds, ...open.map((f) => ({ text: lastName(f), path: f }))].slice(0, 8),
        ...(inside?.after && !el ? { after: inside.after } : {}),
        fields: {
          "own.name": { value: name },
          "own.technology": { value: technology },
          "own.description": { value: offers[0]?.text ?? "", offers },
          "part.which": around ? null : atTop.length === 1 ? { value: serviceRef(atTop[0]!) } : {},
        },
        lists,
        proposal: {
          base: name,
          object: { type: "container", name, parent: "own", technologies: technology ? [technology] : [], codePaths },
          // "A piece of …" has no field that names the part.
          ...(around ? { on: around.ref } : {}),
          now: {},
          evidence: builds.slice(0, EVIDENCE_MAX).map((b) => ({ kind: "file", path: b.path })),
        },
        ...(el || !open.length ? { onMain: el ? onMain(el) : {} } : {}),
        place: { path: dir },
      });
    });
    if (el) claim(el, id, dir, {});
    // Once containers of main have all its files the card is done, and no draft makes the part.
    else if (open.length && s.choice(id) === "own")
      things.set(`card:${id}`, {
        ref: `card:${id}`,
        card: id,
        name: s.text(id, "name", name),
        el: null,
        added: true,
        folder: dir,
        paths: codePaths,
        description: s.text(id, "description", offers[0]?.text),
        technology: s.text(id, "technology", technology),
        place: { path: dir },
      });
  };
  if (!rootAsked) {
    const started = startedIn(ev.parts.values(), below);
    // "What is it?" of a folder left out by its name was asked in step 1. Where a person answered it here, it stays here.
    const { kept, isBack } = foldersOut(g);
    const heldBack = pathIndex([[...kept]], (l) => l);
    const loose = new Map<string, { open: string[]; held: string[]; onMain: number }>();
    for (const f of files) {
      if (started(f)) continue;
      const slash = f.indexOf("/");
      const top = slash < 0 ? TOP : f.slice(0, slash);
      const held = heldBack(f).length > 0 && !isBack(f);
      if (held && !s.stored(cardIds.folder(top))) continue;
      let at = loose.get(top);
      if (!at) loose.set(top, (at = { open: [], held: [], onMain: 0 }));
      if (byMain(f).length) at.onMain++;
      else (held ? at.held : at.open).push(f);
    }
    for (const [dir, at] of [...loose].sort((a, b) => cmp(a[0], b[0]))) {
      const id = cardIds.folder(dir);
      if (!readsBack(id, "c2:folder")) continue;
      // A package that containers of main have by now is asked about as such, below.
      const isPackage = dir !== TOP && ev.packages.has(dir);
      // The question names the same files before and after its answer: those kept out by a name only where there are no others.
      const open = at.open.length ? at.open : at.held;
      if (open.length || (!isPackage && (main(id) || s.stored(id)))) askFolder(dir, dir === TOP ? i.rootName : dir, open, open.length || at.onMain);
    }
  }

  // Once other code is on main, what is left at the top is asked as a folder: what ended at the first question ends at what that became.
  const top: EndRef = `card:${cardIds.folder(TOP)}`;
  if (!rootShown && !rootMain && (things.has(top) || joined.has(top))) joined.set(`card:${root}`, top);

  // ---- a package inside another part: that part has the whole folder, so nothing above asks about it
  const ownNow = model.containers.filter((c) => c.parent === g.own.id);
  const mainAt = new Map<string, InterviewObject>();
  for (const c of [...ownNow].sort((a, b) => cmp(b.id, a.id))) for (const path of c.codePaths) mainAt.set(cleanPath(path), c);
  const partsAt = new Map<string, ScannedPart[]>();
  for (const p of [...ev.parts.values()].sort((a, b) => cmp(a.id, b.id))) if (p.folder !== null) partsAt.set(p.folder, [...(partsAt.get(p.folder) ?? []), p]);
  const programAt = new Map(programs.flatMap((t) => (t.paths[0] && !main(t.card) ? [[cleanPath(t.paths[0]), t.ref] as const] : [])));
  /**
   * What has the code of a folder: a part, by its ref, `after` the card that made it one; `ref` null where a person said it is no part
   * of the system; "waits" while that is open, `folder` when the open question is about the folder itself. undefined: nothing starts
   * there, the folder above decides.
   */
  const standsAt = (dir: string): { ref: EndRef | null; after?: string; folder?: true } | "waits" | undefined => {
    const home = mainAt.get(dir);
    if (home) return { ref: `el:${home.id}` };
    if (askedFolders.has(dir)) {
      const id = cardIds.folder(dir);
      return s.choice(id) === "own" ? { ref: `card:${id}`, after: id } : { ref: null, folder: true };
    }
    const program = programAt.get(dir);
    if (program) return { ref: program, after: root };
    const there = (partsAt.get(dir) ?? []).filter((p) => !p.devOnly);
    const live = there.filter((p) => !isIgnored(g, p.id));
    if (live.some((p) => hidden.has(p.id))) return "waits";
    const part = live.find((p) => !settled.has(p.id) && !["no", "library"].includes(s.choice(p.id) ?? ""));
    if (part) {
      const shared = s.used === "stored" ? sharedBy.get(part.id) : undefined;
      return { ref: serviceRef(part), ...(shared ? { after: cardIds.shared(shared.what) } : {}) };
    }
    // With no part left, the first question is what the code as a whole is.
    if (dir === TOP && rootAsked) return ["one", "library"].includes(s.choice(root) ?? "") ? { ref: `card:${root}`, after: root } : "waits";
    if (live.length) return rootAsked ? undefined : { ref: null };
    return there.length ? "waits" : undefined;
  };
  const nested = [...ev.packages.keys()].filter((dir) => dir !== TOP && !askedFolders.has(dir) && !partsAt.has(dir) && readsBack(cardIds.folder(dir), "c2:folder")).sort(cmp);
  /** The source files of each, without those of a part or a container further down. */
  const filesOf = filesIn(nested, files, (dir) => partsAt.has(dir) || mainAt.has(dir));
  /** How many could have a name: of two packages called "ui", each is proposed under its whole path, and so is one called "app". */
  const named = new Map<string, number>();
  for (const name of [...parts.map(nameOf), ...askedFolders, ...nested.map(lastName)]) named.set(nameSlug(name), (named.get(nameSlug(name)) ?? 0) + 1);
  const back = new Set(i.inputs.addBack);
  for (const dir of nested) {
    const id = cardIds.folder(dir);
    const el = main(id);
    const there = filesOf.get(dir)!;
    // Containers of main have this very folder by now, or all there is in it: then only a stored answer keeps the card.
    const settled = el !== null || (s.stored(id) !== undefined && (mainAt.has(dir) || (!there.length && [...mainAt.keys()].some((p) => p.startsWith(`${dir}/`)))));
    if (!settled && (mainAt.has(dir) || !there.length)) continue;
    let [inside, left]: [ReturnType<typeof standsAt>, boolean] = [undefined, false];
    for (let at = dir; at !== TOP && !inside; at = dirOf(at)) {
      left ||= skippedName(at) !== null && ![...upward(at)].some((d) => back.has(d));
      inside = standsAt(dirOf(at));
    }
    // A part a person made of it stays one when what was around it left the scan.
    if (!settled && (!inside || inside === "waits" || left || (inside.folder && s.given(id)?.choice !== "own"))) continue;
    const short = lastName(dir);
    const free = !saysNothing(dir) && named.get(nameSlug(short)) === 1 && !ownNow.some((c) => c.id !== el?.id && nameSlug(c.name) === nameSlug(short));
    askFolder(dir, free ? short : dir, mainAt.has(dir) ? [] : there, there.length, { ...(typeof inside === "object" ? inside : { ref: null }), packages: ev.packages.get(dir)! });
  }

  // ---- "part of our system" at C1
  for (const [system, facts] of [...ev.systems].sort((a, b) => cmp(a[0], b[0]))) {
    if (choiceIn(cardIds.system(system), s.stored(cardIds.system(system))) !== "part" || parts.some((p) => g.product(p)?.system === system)) continue;
    const id = cardIds.from(system);
    if (!readsBack(id, "c2:from")) continue;
    const service = g.service(system);
    // No candidate stands for it, so only its name or its technology can tell that main has it.
    const el = main(id) ?? model.containers.find((c) => c.parent === g.own.id && (isNamed(c, system) || c.technologies.some((t) => slugify(t) === slugify(system)))) ?? null;
    cards.push(
      make("c2", {
        id,
        words: { name: system },
        name: system,
        saw: sawFacts(facts),
        after: cardIds.system(system),
        fields: { name: { value: system }, technology: { value: system } },
        proposal: {
          base: system,
          object: { type: "container", name: system, parent: "own", ...(service?.archType ? { archType: service.archType } : {}), technologies: [system], codePaths: [] },
          now: {},
          evidence: scanEvidence(facts),
        },
        ...(el ? { onMain: onMain(el) } : {}),
        place: facts[0]!,
      }),
    );
    if (el) claim(el, id, null, {});
    else if (s.choice(id) === "yes")
      things.set(`card:${id}`, {
        ref: `card:${id}`,
        card: id,
        name: s.text(id, "name", system),
        el: null,
        added: true,
        folder: null,
        paths: [],
        description: "",
        technology: s.text(id, "technology", system),
        ...(service ? { category: categoryWords(service.category), archType: service.archType } : {}),
        place: facts[0]!,
      });
  }
  // ---- what a person typed, then the rest of main
  const notThere = typedOnMain(s, [...programs, ...typedStanding(s, "c2")], things, joined, "container");
  const taken = new Set([...things.values()].flatMap((t) => t.el?.id ?? []));
  for (const c of model.containers) if (c.parent === g.own.id && !taken.has(c.id)) things.set(`el:${c.id}`, mainThing(g, c, null, codeFolder(g, c)));

  // ---- the parts nobody answered: a test tool and a second trace of the same part are no parts of the picture yet
  const kept = (id: string): boolean => things.has(`card:${id}`) || hidden.has(id) || open.some((p) => p.id === id);
  const twin = twinsIn(parts);
  const twins = new Map(parts.flatMap((p) => ((t) => (t ? [[p.id, t] as const] : []))(isMain.has(p.id) ? null : twin(p, kept))));
  for (const p of open) {
    const t = twins.get(p.id);
    if (t) joined.set(serviceRef(p), serviceRef(t));
    else if (!p.devOnly) addPart(p, false);
  }
  // An answer that names a part that is gone, or one that is itself the same as another, holds for neither: the part is open again.
  const names = stillThere(
    g,
    g.own.id,
    [...things.keys(), ...joined.keys(), ...notThere.map((t) => t.ref), ...parts.filter((p) => hidden.has(p.id) || open.includes(p)).map(serviceRef)],
    same.map(({ p }) => serviceRef(p)),
  );
  for (const { p, which } of same)
    if (names(which) && !comesBack(joined, which, serviceRef(p))) joined.set(serviceRef(p), which);
    else addPart(p, false);
  typedBeside(notThere, things, joined);
  const end = endOf(g, things, joined);
  const lists = listsOf((source) => {
    if (source !== "containers" && source !== "ends") return [];
    const parts = thingOptions(things.values());
    return source === "containers" ? parts : [...parts, ...outsideOf(g).map((e) => ({ id: `el:${e.id}`, label: e.name, group: OUTSIDE_GROUP }))];
  });
  for (const card of later) cards.push(card());

  for (const p of parts) {
    if (hidden.has(p.id) || merged.has(p.id)) continue;
    const w = written.get(p.id)!;
    const el = isMain.has(p.id) ? main(p.id) : null;
    const t = twins.get(p.id);
    // Whose code the package is can be said once it is known whether those parts are one.
    if (t && hidden.has(t.id)) continue;
    const first = p.facts.find((f) => f.kind === g.candidates.get(p.id)?.kind) ?? p.facts[0]!;
    const name = nameOf(p);
    const variant = p.devOnly ? "dev" : t ? "twin" : readyMade(p) && p.image ? "image" : "plain";
    const shared = sharedBy.get(p.id) ?? (t && sharedBy.get(t.id));
    cards.push(
      make("c2", {
        id: p.id,
        variant,
        ...(p.devOnly ? { group: "test-tools" } : {}),
        words: { name, file: first.path, other: t ? nameOf(t) : "", image: p.image ?? "", what: p.image && slugify(p.image) !== slugify(name) ? `${name} (${p.image})` : name },
        name,
        saw: sawFacts(p.facts, i.rootName),
        backed: variant !== "twin" || isTraceOf(p, t!),
        ...(shared && s.used === "stored" && !el ? { after: cardIds.shared(shared.what) } : {}),
        fields: {
          technology: { value: w.technology },
          description: { value: w.description, offers: w.offers },
          provider: w.infra ? {} : null,
          "same.which": t ? { value: serviceRef(t) } : {},
        },
        lists,
        proposal: {
          base: p.key === "root" && name === i.rootName ? i.rootName : p.key,
          object: {
            type: "container",
            name,
            parent: "own",
            ...(w.product?.archType ? { archType: w.product.archType } : {}),
            technologies: w.technology ? [w.technology] : [],
            codePaths: w.codePaths,
          },
          now: {},
          evidence: scanEvidence(p.facts),
        },
        ...(el ? { onMain: onMain(el) } : {}),
        // First the parts, then whether a second trace of one is the same.
        place: { ...first, rank: t ? 1 : 0 },
      }),
    );
  }

  const places = placesOf(
    g,
    things,
    end,
    parts.filter((p) => hidden.has(p.id) || p.devOnly || joined.has(serviceRef(p))),
    parts.filter((p) => hidden.has(p.id)),
  );
  const lines = c2Lines(s, places);
  cards.push(...lines);

  // ---- owners
  const ours = g.own.id === null ? undefined : model.byId.get(g.own.id);
  const shown = ours?.shownOwner ?? i.intake.ownership;
  for (const t of things.values()) cards.push(...ownerCard(s, t, shown));

  // ---- which part a person uses
  for (const p of model.people) {
    const uses = g.own.id === null ? [] : model.lines(p.id, g.own.id);
    if (!uses.length || !things.size) continue;
    const id = cardIds.uses(p.id);
    const a = s.stored(id);
    const picked = partsTicked(a);
    const line = (e: InterviewObject | null | undefined) => (e ? model.lines(p.id, e.id)[0] : undefined);
    const lines = picked ? picked.map((ref) => line(end(ref)?.el)) : [[...things.values()].map((t) => line(t.el)).find(Boolean)];
    const label = uses.map((r) => r.description).find(saysWhat);
    cards.push(
      make("c2", {
        id,
        words: { name: p.name },
        name: p.name,
        fields: { "parts.label": label ? { value: label } : {} },
        lists,
        // The parts are picked on this card.
        proposal: { base: "", line: { from: `el:${p.id}`, to: `card:${id}`, technologies: [] }, now: {}, evidence: [] },
        ...(lines.length && lines.flat().every(Boolean) ? { onMain: { id: (lines.flat()[0] as InterviewRel).id } } : {}),
      }),
    );
  }

  /** The system of main a line ends at, or null for a part. */
  const systemAt = (ref: string): string | null => (ref.startsWith("el:") && model.byId.get(ref.slice(3))?.kind === "softwareSystem" ? ref.slice(3) : null);
  /** What each line above goes to. */
  const goesTo = lines.map((c) => systemAt(c.proposal!.line!.to));
  if (things.size) {
    const calls = cardIds.standing("c2", "calls");
    const said = s.choice(calls) === "some" ? rowsOf(s.given(calls)?.values) : [];
    // A line card asks about the way to the system, whatever the answer. Only one that was turned round says something of the way back.
    const turned = lines.flatMap((c, n) => (s.choice(c.card.id) === "turn" ? [goesTo[n]!] : []));
    const asked = { out: new Set([...goesTo, ...said.map((r) => systemAt(r.to ?? ""))]), back: new Set([...turned, ...said.map((r) => systemAt(r.from ?? ""))]) };
    cards.push(...c2Touch(s, end, places, lists, asked));
  }

  // ---- descriptions and labels
  for (const t of onceEach(s, things.values(), (x) => x, cardIds.about)) cards.push(...aboutCard(s, t));
  for (const r of linesAt(g, ["container"], (a, b) => ![a, b].some((e) => e.kind === "component") && [a, b].some(inOwn))) cards.push(...labelCard(s, r));

  const needs = new Set<Need>(hasWeb(g) ? ["web"] : []);
  const acting = [...things.values()].filter((t) => !isStore(t)).length + hidden.size;
  const between = i.model.relationships.map((r) => [partOf(g, r.source), partOf(g, r.target)] as const).filter(([a, b]) => a !== null && b !== null && a !== b);
  const typed = STANDING.c2.map((q) => cardIds.standing("c2", q.key)).flatMap((id) => (s.choice(id) === null ? [] : typedThings(id, s.given(id)!)));
  // A store does nothing itself, but one that no line reaches stands alone: a Kubernetes file does not say who uses it. A typed
  // row has a cell for that.
  const reached = new Set([...lines.flatMap(({ proposal }) => [proposal!.line!.from, proposal!.line!.to]), ...between.flat().map((id) => `el:${id}`), ...typed.map((t) => `card:${t.key}`)].map(end));
  if (acting > 1 || (acting && [...things.values()].some((t) => isStore(t) && !reached.has(t)))) {
    needs.add("containers");
    /** The part a typed row is used by has a line with it. */
    if (!hidden.size && !goesTo.includes(null) && !between.length && !typed.some((t) => t.row.by)) needs.add("unlinked");
  }
  if (i.intake.scope.otherRepos.length) needs.add("other-repos");
  const met = new Set<Met>();
  if (sharedCards) met.add("shared-card");
  if (categoriesFound(g).has("object-storage")) met.add("storage-found");
  if (parts.some((p) => p.facts.some((f) => f.kind === "k8s-workload" && /\bkind=CronJob\b/.test(f.detail ?? "")))) met.add("schedule-found");
  if (s.stored("about:repos")?.choice === "whole") met.add("whole-system");
  const gone = [...same.map(({ p }) => p), ...open.filter((p) => twins.has(p.id))].map(serviceRef);
  return { cards, lists, offers: names, listedAs: listedIn(end, gone), needs, met };
}

/** The container of our own system that an element of main is, or lies in. */
function partOf(g: Ground, id: string): string | null {
  const e = g.model.byId.get(id);
  const c = e?.kind === "component" ? g.model.byId.get(e.parent ?? "") : e;
  return c?.kind === "container" && c.parent === g.own.id ? c.id : null;
}

/** A line dp would draw between two parts, or from a part to a system. */
interface Found {
  a: Thing;
  b: Thing;
  id: string;
  /** A setting beats a start order, and either beats a package; then the first by file and line. */
  signs: { variant: "setting" | "package" | "starts"; at: { path: string; line?: number }; text: string; words: Record<string, string>; evidence: ImportEvidence; backed: boolean }[];
  http: boolean;
}

const SIGN_ORDER = ["setting", "package", "starts"];

/** Whose a line of the code or of a compose file is. */
interface Places {
  called(service: string): Thing | null;
  /** In a compose file, a setting belongs to the service it stands under, not to the folder the file is in. */
  setting(at: { path: string; line?: number }): { variable: string; service: string } | undefined;
  parts(at: { path: string; line?: number }): Thing[];
  /** It is that of a part whose own question is open. */
  waits(at: { path: string; line?: number }): boolean;
}

/** `Places.setting` of a scan. */
export function settingsIn(ev: Ground["ev"]): Places["setting"] {
  const at = new Map<string, { variable: string; service: string }>();
  for (const [variable, facts] of ev.variables)
    for (const f of facts) {
      const service = /^compose service ([^;]+)/.exec(f.detail ?? "")?.[1];
      if (service) at.set(`${f.path}\u0000${f.line ?? 0}`, { variable, service: service.trim() });
    }
  return (f) => at.get(`${f.path}\u0000${f.line ?? 0}`);
}

/** `others`: parts that are no ends, whose code is still theirs. `waiting`: those of them that may be one with another. */
function placesOf(g: Ground, things: ReadonlyMap<EndRef, Thing>, end: (ref: string) => Thing | null, others: readonly ScannedPart[], waiting: readonly ScannedPart[]): Places {
  const { ev } = g;
  const called = (name: string): Thing | null => end(`card:c2:${partKey(name)}`);

  // Whose code a file is: that of the part with the longest path above it. null: of a part that is no end of a line (yet).
  const owners = pathIndex<Thing | null>(
    [null, ...things.values()],
    ((paths) => (t: Thing | null) => (t ? t.paths : paths))(others.flatMap((p) => (p.folder !== null && !end(serviceRef(p)) ? [p.folder] : []))),
  );
  const joinedAt = pathIndex<{ t: Thing; folder: string }>(
    others.flatMap((p) => ((t) => (t && p.folder !== null ? [{ t, folder: p.folder }] : []))(end(serviceRef(p)))),
    (x) => [x.folder],
  );
  const codeOf = (rel: string): Thing[] => {
    const here = owners(rel);
    const more = joinedAt(rel);
    // A part that went into another brings its folder along; the longer path wins.
    const depth = (l: readonly { length: number }[]) => Math.max(-1, ...l.map((p) => p.length));
    const mine = here.length
      ? depth(
          pathsAbove(
            rel,
            here.flatMap((t) => (t ? t.paths : others.map((p) => p.folder ?? ""))),
          ),
        )
      : -1;
    const theirs = more.length
      ? depth(
          pathsAbove(
            rel,
            more.map((x) => x.folder),
          ),
        )
      : -1;
    return [...new Set([...(mine >= theirs ? here.filter((t): t is Thing => t !== null) : []), ...(theirs >= mine ? more.map((x) => x.t) : [])])];
  };
  const setting = settingsIn(ev);
  const waitsFor = new Set(waiting.map((p) => p.id));
  const waitsAt = pathIndex(
    waiting.filter((p) => p.folder !== null),
    (p) => [p.folder!],
  );
  return {
    called,
    setting,
    parts: (f) => ((of) => (of ? [called(of.service)].filter((t): t is Thing => t !== null) : codeOf(f.path)))(setting(f)),
    waits: (f) => ((of) => (of ? waitsFor.has(cardIds.part(partKey(of.service))) : !codeOf(f.path).length && waitsAt(f.path).length > 0))(setting(f)),
  };
}

/** `c2:line`: the links of the compose files, and the packages and addresses of a system in the folder of a part. */
function c2Lines(s: Scope, places: Places): PlannedCard[] {
  const { g } = s;
  const { ev, model } = g;
  const found = new Map<string, Found>();
  const add = (a: Thing, b: Thing, to: string, sign: Found["signs"][number], http = false): void => {
    const from = inLine(a, "c2");
    const id = cardIds.partLine(from, to);
    // ">" stands between the two in the ID.
    if (from.includes(">") || !readsBack(id, "c2:line")) return;
    let there = found.get(id);
    if (!there) found.set(id, (there = { a, b, id, signs: [], http: false }));
    there.signs.push(sign);
    there.http ||= http;
  };

  for (const l of ev.more.composeLinks) {
    const [a, b] = [places.called(l.from), places.called(l.to)];
    if (!a || !b || a === b) continue;
    const starts = l.by === "depends_on";
    const named = { a: a.name, b: b.name, file: l.path, variable: l.variable ?? "a setting" };
    add(
      a,
      b,
      inLine(b, "c2"),
      {
        variant: starts ? "starts" : "setting",
        at: l,
        text: fill(starts ? SAW.starts : SAW.setting, named),
        words: named,
        evidence: fileEvidence(l, l.to),
        backed: !starts || BACKED_START_KINDS.has(b.archType ?? ""),
      },
      /^https?$/i.test(l.scheme ?? ""),
    );
  }

  /** The services that are one system on main, since a person gave them one name. */
  const oneOf = new Map<string, string[]>();
  for (const system of [...ev.systems.keys()].sort(cmp)) {
    const el = elementFor(g, cardIds.system(system), "softwareSystem");
    if (el) oneOf.set(el.id, [...(oneOf.get(el.id) ?? []), system]);
  }
  /** Their line is asked about once: on the card that has the answer already, else on the first. */
  const asksFor = (a: Thing, system: string, el: InterviewObject): string => {
    const has = (x: string): boolean => s.stored(cardIds.partLine(inLine(a, "c2"), `system:${x}`)) !== undefined;
    const all = oneOf.get(el.id)!;
    return `system:${has(system) ? system : (all.find(has) ?? all[0]!)}`;
  };
  for (const [system, facts] of ev.systems) {
    const el = elementFor(g, cardIds.system(system), "softwareSystem");
    if (!el) continue;
    const b = mainThing(g, el, null, null);
    for (const f of facts) {
      const setting = places.setting(f);
      const ends = places.parts(f);
      for (const a of ends) {
        const named = { a: a.name, b: b.name, file: f.path, variable: setting?.variable ?? "" };
        add(a, b, asksFor(a, system, el), {
          variant: setting ? "setting" : "package",
          at: f,
          text: setting ? fill(SAW.setting, named) : factText(f),
          words: named,
          evidence: { kind: "scan", fact: f.id },
          backed: setting !== undefined || ends.length === 1,
        });
      }
    }
  }

  return [...found.values()].map(({ a, b, id, signs, http }) => {
    const sorted = signs.sort((x, y) => SIGN_ORDER.indexOf(x.variant) - SIGN_ORDER.indexOf(y.variant) || cmp(x.at.path, y.at.path) || (x.at.line ?? 0) - (y.at.line ?? 0));
    const first = sorted[0]!;
    const system = id.includes(">system:");
    const known = system ? categoryWords(g.service(id.slice(id.indexOf(">system:") + 8))?.category ?? "") : b.category;
    const said =
      system && g.own.id !== null
        ? model
            .lines(g.own.id, b.el!.id)
            .map((r) => r.description)
            .find(saysWhat)
        : undefined;
    const label = said ?? known?.label ?? (http ? CALLS_LABEL : undefined);
    return make("c2", {
      id,
      variant: first.variant,
      words: first.words,
      saw: sorted.slice(0, 8).map((x) => ({ text: x.text, path: x.at.path, ...(x.at.line === undefined ? {} : { line: x.at.line }) })),
      // A line has to say something, so without a label there is nothing to approve yet.
      backed: label !== undefined && signs.some((x) => x.backed),
      fields: { label: { ...(label ? { value: label } : {}), ...(known?.offers ? { offers: known.offers.map((text) => ({ text })) } : {}) } },
      ...lineOf(
        s,
        id,
        a,
        b,
        sorted.map((x) => x.evidence),
      ),
      place: first.at,
    });
  });
}

/** The systems beside ours on main, by name. */
const outsideOf = (g: Ground): InterviewObject[] =>
  g.i.model.elements.filter((e) => e.kind === "softwareSystem" && e.id !== g.own.id).sort((a, b) => cmp(a.name.toLowerCase(), b.name.toLowerCase()) || cmp(a.id, b.id));

/** What the scan found of a system of main: where the packages, addresses and settings stand whose cards became it, and the routes it calls. */
interface Signs {
  uses: InterviewCard["saw"];
  routes: InterviewCard["saw"];
}

/** The signs of each system of main, by its ID. */
function signsOf(g: Ground): Map<string, Signs> {
  const { ev, i, model } = g;
  const out = new Map<string, Signs>();
  const add = (el: InterviewObject | null, saw: InterviewCard["saw"], kind: keyof Signs = "uses"): void => {
    if (el?.kind !== "softwareSystem") return;
    const there = out.get(el.id) ?? { uses: [], routes: [] };
    out.set(el.id, { ...there, [kind]: [...there[kind], ...saw] });
  };
  const facts = (list: readonly Fact[]): InterviewCard["saw"] => list.map((f) => ({ text: factText(f), path: f.path, ...(f.line === undefined ? {} : { line: f.line }) }));
  const main = (card: string) => elementFor(g, card, "softwareSystem");
  for (const [name, list] of [...ev.systems].sort((a, b) => cmp(a[0], b[0]))) add(main(cardIds.system(name)), facts(list));
  for (const [name, list] of [...ev.hosts].sort((a, b) => cmp(a[0], b[0]))) add(main(cardIds.host(name)), facts(list));
  for (const [name, list] of addressSettings(g)) add(main(cardIds.variable(name)), facts(list));
  for (const d of ev.more.unknownDependencies)
    add(main(cardIds.package(d.ecosystem, d.name)), [{ text: fill(SAW["service-dependency"], { name: d.name }), path: d.path, ...(d.line ? { line: d.line } : {}) }]);
  for (const [route, list] of [...ev.webhooks].sort((a, b) => cmp(a[0], b[0]))) {
    const id = cardIds.webhook(route);
    const a = own(i.file.answers, id);
    add(a?.choice === "system" ? callerOf(i.file, model.byId, id, textIn(a.values?.who) ?? "") : main(id), facts(list), "routes");
  }
  return out;
}

/** The ways a line between a part and an outside system can go: to it, and from it. */
type Ways = { out: boolean; back: boolean };

/**
 * `c2:touch`: a line of C1 to or from a system that nothing above goes to would be missing on the container diagram. `asked`: the
 * systems that a line above goes to, and comes from. Where only one of the two ways is left, the card asks for that one. A part is
 * ticked where dp found a sign of the system in its code, or in its settings of a compose file; for the way back alone, where we also
 * call the system, only where the system calls an address of it.
 */
function c2Touch(s: Scope, end: (ref: string) => Thing | null, places: Places, lists: SectionLists, asked: { out: ReadonlySet<string | null>; back: ReadonlySet<string | null> }): PlannedCard[] {
  const { g } = s;
  const { model } = g;
  const ours = model.byId.get(g.own.id ?? "");
  if (!ours) return [];
  const signs = signsOf(g);
  /** The first line of main between a part, or what is in it, and each system: to it, and from it. */
  const joined = { out: new Map<string, string>(), back: new Map<string, string>() };
  for (const r of g.i.model.relationships)
    for (const [here, there, way] of [
      [r.source, r.target, "out"],
      [r.target, r.source, "back"],
    ] as const)
      if (partOf(g, here) !== null && !joined[way].has(there)) joined[way].set(there, r.id);
  return outsideOf(g).flatMap((system, rank) => {
    const id = cardIds.touch(system.id);
    const [out, back] = [model.lines(ours.id, system.id), model.lines(system.id, ours.id)];
    if ((!out.length && !back.length) || !readsBack(id, "c2:touch")) return [];
    const a = s.stored(id);
    const { uses = [], routes = [] } = signs.get(system.id) ?? {};
    const labelOf = (list: readonly InterviewRel[]): string => list.map((r) => r.description).find(saysWhat) ?? "";
    const all: Ways = { out: out.length > 0, back: back.length > 0 };
    /** The card that asks for these ways, or null while a sign is in a part whose own question is open. */
    const card = (ways: Ways): PlannedCard | null => {
      const found = !ways.out && (all.out || asked.out.has(system.id)) ? routes : [...uses, ...routes];
      const at = found.flatMap((x) => (x.path === undefined ? [] : [{ path: x.path, ...(x.line === undefined ? {} : { line: x.line }) }]));
      const parts = [...new Set(at.flatMap(places.parts))].map((t) => t.ref).sort(cmp);
      if (!a && !parts.length && at.some(places.waits)) return null;
      const [label, other] = [labelOf(ways.out ? out : back), ways.out && ways.back ? labelOf(back) : null];
      // What a person ticked is done once main has every line of it.
      const picked = partsTicked(a)?.map((ref) => end(ref)?.el?.id ?? "") ?? null;
      const drawn = [ways.out, ...(other !== null && (textIn(a?.values?.back) ?? other).trim() ? [false] : [])];
      const lines =
        picked?.flatMap((part) => drawn.map((outward) => model.lines(outward ? part : system.id, outward ? system.id : part)[0]?.id)) ??
        (["out", "back"] as const).flatMap((way) => (ways[way] ? [joined[way].get(system.id)] : []));
      return make("c2", {
        id,
        ...(ways.out ? {} : { variant: "calls" }),
        words: { name: system.name },
        name: system.name,
        saw: [
          ...[...(ways.out ? out : []), ...(ways.back ? back : [])].map((r) => {
            const [from, to] = r.source === ours.id ? [ours.name, system.name] : [system.name, ours.name];
            return { text: saysWhat(r.description) ? fill(SAW.modelLine, { a: from, b: to, label: r.description.trim() }) : fill(SAW.modelLineOnly, { a: from, b: to }) };
          }),
          ...found,
        ].slice(0, 8),
        fields: {
          "parts.parts": { value: parts },
          "parts.label": label ? { value: label } : {},
          "parts.back": other === null ? null : other ? { value: other } : {},
        },
        lists,
        // The parts are picked on this card.
        proposal: { base: "", line: { from: ways.out ? `card:${id}` : `el:${system.id}`, to: ways.out ? `el:${system.id}` : `card:${id}`, technologies: [] }, now: {}, evidence: [] },
        ...(lines.length && lines.every((x) => x !== undefined) ? { onMain: { id: lines[0]! } } : {}),
        place: { rank },
      });
    };
    const ways = (is: (way: keyof Ways) => boolean): Ways | null => ((w) => (w.out || w.back ? w : null))({ out: all.out && is("out"), back: all.back && is("back") });
    /** What nothing else asks about, and what of that main has no line for yet: a line drawn by hand says nothing of the other way. */
    const here = ways((way) => !asked[way].has(system.id));
    const left = ways((way) => !asked[way].has(system.id) && !joined[way].has(system.id));
    if (!a) return (here && card(left ?? here)) ?? [];
    // What was asked when it was answered stays what is asked: another question can speak of the same system since. But a way that
    // C1 has since, or that no other question speaks of any more, is asked about with it.
    const then = [all, { out: true, back: false }, { out: false, back: true }].filter((w) => (!w.out || all.out) && (!w.back || all.back));
    const was = then.flatMap((w) => ((c) => (c && markOf(c) === a.of ? [{ w, c }] : []))(card(w)))[0];
    if (was && !(left?.out && !was.w.out) && !(left?.back && !was.w.back)) return was.c;
    return card(was ? { out: was.w.out || left!.out, back: was.w.back || left!.back } : (here ?? all)) ?? [];
  });
}

/** Those of `paths` that lie above `rel`. */
const pathsAbove = (rel: string, paths: readonly string[]): { length: number }[] =>
  paths.flatMap((p) => (p === TOP ? [{ length: 0 }] : rel === p || rel.startsWith(`${p}/`) ? [{ length: p.length }] : []));

/** What a line card writes, and whether main has the line: the way dp proposes it, or turned round when a person said so. */
function lineOf(s: Scope, id: string, a: Thing, b: Thing, evidence: ImportEvidence[]): Pick<Make, "proposal" | "onMain"> {
  const lines = s.g.model.lines;
  const there = a.el && b.el ? (lines(a.el.id, b.el.id)[0] ?? (s.stored(id)?.choice === "turn" ? lines(b.el.id, a.el.id)[0] : undefined)) : undefined;
  return { proposal: { base: "", line: { from: a.ref, to: b.ref, technologies: [] }, now: {}, evidence: evidence.slice(0, EVIDENCE_MAX) }, ...(there ? { onMain: { id: there.id } } : {}) };
}

// ---------------------------------------------------------------- C3

/** The paths of a part with those of the folders that went into it: each brings its files. */
export const withPieces = (paths: readonly string[], pieces: readonly string[]): string[] => [...paths, ...pieces.filter((f) => !pathsCover(paths, f))];
/** There is a file to pick: with one alone nobody is asked which to open first. */
export const hasSeveralFiles = (ev: Ground["ev"], paths: readonly string[]): boolean => paths.reduce((n, p) => n + ev.sources.readable(p), 0) > 1;

/** The containers of our own system that hold code, and the ones that lose all of theirs to another with the same paths. */
export function containersWithCode(g: Ground): { offered: InterviewObject[]; lost: ReadonlyMap<string, InterviewObject> } {
  const lost = new Map<string, InterviewObject>();
  const offered = g.model.containers.filter((c) => {
    if (g.own.id === null || c.parent !== g.own.id) return false;
    const here = g.inside.get(c.id);
    if (here && (here.files.length || here.folders.length)) return true;
    const path = c.codePaths.find((p) => g.ev.sources.count(p) > 0 || g.ev.sources.readable(p) > 0);
    const other = path === undefined ? null : g.model.homeOf(path);
    if (other && other.id !== c.id) lost.set(c.id, other);
    return false;
  });
  return { offered, lost };
}

function chooseSection(s: Scope): SectionBuild {
  const { offered } = containersWithCode(s.g);
  const list = offered.map((c) => ({ id: `el:${c.id}`, label: c.name, ...(c.technologies.length ? { detail: c.technologies.join(", ") } : {}) })).sort(byName);
  const lists = listsOf((source) => (source === "containers-with-code" ? list : []));
  const ticks = ticksIn(s.stored(cardIds.choose)?.values?.containers);
  const known = new Set([...(ticks?.yes ?? []), ...(ticks?.no ?? [])]);
  const cards = offered.length > 1 ? [make("c3", { id: cardIds.choose, lists, items: list.map((o) => o.id).sort(cmp), fresh: list.filter((o) => !known.has(o.id)).length })] : [];
  return { cards, lists, offers: (ref) => list.some((o) => o.id === ref), listedAs: (ref) => ref, needs: new Set(), met: new Set() };
}

/** "order_items" as "Order items". */
const titleOf = (folder: string): string => {
  const t = lastName(folder).replace(/[-_]+/g, " ").trim() || lastName(folder);
  return t.charAt(0).toUpperCase() + t.slice(1);
};

/** A folder name that says nothing of what is in it. */
const saysNothing = (folder: string): boolean => EMPTY_NAMES.has(lastName(folder).toLowerCase());

/** What dp calls the component of a folder. `base`: `CardProposal.base`. */
interface Title {
  name: string;
  base: string;
}

/**
 * The name of the component each folder would be. A name another folder or a component of main has gets its parent folder behind it,
 * or its whole path. "ui/src" is called after the folder above it, when that one is inside the container: as "Ui", or as "Ui (src)"
 * where more lies in "ui" or "Ui" is taken.
 */
function titlesOf(folders: readonly string[], container: InterviewObject, components: readonly InterviewObject[], mainOf: (folder: string) => InterviewObject | null): (folder: string) => Title {
  const count = (names: readonly string[]): Map<string, number> => {
    const out = new Map<string, number>();
    for (const n of names) out.set(nameSlug(n), (out.get(nameSlug(n)) ?? 0) + 1);
    return out;
  };
  const onMainNames = new Map<string, string[]>();
  for (const c of components) onMainNames.set(nameSlug(c.name), [...(onMainNames.get(nameSlug(c.name)) ?? []), c.id]);
  const parentOf = (f: string): string => `${titleOf(f)} (${lastName(dirOf(f)) === TOP ? f : lastName(dirOf(f))})`;
  const below = (f: string): string => {
    const above = container.codePaths.find((p) => p !== TOP && f.startsWith(`${p}/`));
    return above ? f.slice(above.length + 1) : f;
  };
  const pathOf = (f: string): string => `${titleOf(f)} (${below(f)})`;
  const free = (f: string, name: string, among: ReadonlyMap<string, number>): boolean => among.get(nameSlug(name)) === 1 && !(onMainNames.get(nameSlug(name)) ?? []).some((id) => id !== mainOf(f)?.id);

  /** The folder above that gives a folder its name, or null where it keeps its own. */
  const namedAfter = (f: string): string | null => {
    let at = f;
    while (at !== TOP && saysNothing(at)) at = dirOf(at);
    // The folder of the container itself is the container: its name says nothing of one part of it.
    return at !== f && at !== TOP && container.codePaths.some((p) => p === TOP || at.startsWith(`${cleanPath(p)}/`)) ? at : null;
  };
  const above = new Map(folders.flatMap((f) => ((d) => (d ? [[f, d] as const] : []))(namedAfter(f))));
  const rest = folders.filter((f) => !above.has(f));
  const plain = count(rest.map(titleOf));
  const parents = count(rest.map(parentOf));
  const out = new Map(rest.map((f) => [f, { name: free(f, titleOf(f), plain) ? titleOf(f) : free(f, parentOf(f), parents) ? parentOf(f) : pathOf(f), base: lastName(f) }]));

  /** How many component folders lie in a folder, or are named after it. */
  const lieIn = new Map<string, number>();
  for (const f of folders) for (const d of new Set([dirOf(f), above.get(f)])) if (d) lieIn.set(d, (lieIn.get(d) ?? 0) + 1);
  const forms = [...above].map(([f, d]) => {
    const way = f.slice(d.length + 1);
    const long = (behind: string): Title => ({ name: `${titleOf(d)} (${behind})`, base: `${lastName(d)}-${way}` });
    return [f, [...(lieIn.get(d) === 1 ? [{ name: titleOf(d), base: lastName(d) }] : []), long(way), long(below(f))]] as const;
  });
  const taken = count([...[...out.values()].map((t) => t.name), ...forms.flatMap(([, list]) => [...new Set(list.map((t) => t.name))])]);
  for (const [f, list] of forms) out.set(f, list.find((t) => free(f, t.name, taken)) ?? { name: pathOf(f), base: lastName(f) });
  return (f) => out.get(f)!;
}

/** Sibling component folders that are named after layers, by the folder they lie in (`c3:layers`). */
export function layerGroups(folders: Iterable<string>): Map<string, string[]> {
  const at = new Map<string, string[]>();
  for (const f of folders) if (LAYER_NAMES.has(lastName(f).toLowerCase())) at.set(dirOf(f), [...(at.get(dirOf(f)) ?? []), f]);
  return new Map([...at].filter(([, list]) => list.length > 1).sort((a, b) => cmp(a[0], b[0])));
}

const isAt = (a: string, b: string): boolean => a === b || a.startsWith(`${b}/`) || b.startsWith(`${a}/`);

/** The source files below each component folder that no deeper component holds, as words: a part covers them too, and its lines come from them. */
function deeperFiles(inside: Inside): (folder: string) => string {
  const isComponent = new Set(inside.folders);
  const found = new Map<string, { files: number; folders: Set<string> }>();
  for (const file of inside.files) {
    const dir = dirOf(file);
    if (isComponent.has(dir) || !isReadable(file)) continue;
    for (const at of upward(dir)) {
      if (!isComponent.has(at)) continue;
      const there = found.get(at) ?? { files: 0, folders: new Set<string>() };
      found.set(at, there);
      there.files++;
      there.folders.add(dir.slice(at.length + 1));
      break;
    }
  }
  return (folder) => {
    const there = found.get(folder);
    return there ? `, and ${there.files} more in ${there.folders.size === 1 ? "a folder" : "folders"} inside it (${listed([...there.folders].sort(cmp))})` : "";
  };
}

/**
 * Who or what on main has a line to a container that ends at none of its components yet: people, systems beside ours, and other
 * containers. Where a line of one, or of something in it, ends at a component, the diagram of the parts shows it already.
 */
function callersOf(g: Ground, containerId: string): string[] {
  const { model } = g;
  const { relationships } = g.i.model;
  const whole = (id: string): string => ((e) => (e?.kind === "component" && e.parent ? e.parent : id))(model.byId.get(id));
  const inside = new Set(relationships.flatMap((r) => (r.target !== containerId && whole(r.target) === containerId ? [whole(r.source)] : [])));
  const calls = new Set(relationships.flatMap((r) => (r.target === containerId ? [r.source] : [])));
  return [...calls].filter((id) => id !== g.own.id && !inside.has(id) && id === whole(id) && id !== containerId && model.byId.has(id));
}

function c3Section(s: Scope, containerId: string): SectionBuild {
  const { g } = s;
  const { ev, model } = g;
  const container = model.byId.get(containerId)!;
  const parent: EndRef = `el:${containerId}`;
  const inside: Inside = g.inside.get(containerId) ?? { folders: [], files: [], imports: [], fileImports: [] };
  const components = model.inside(containerId).filter((e) => e.kind === "component");
  const cards: PlannedCard[] = [];
  const things = new Map<EndRef, Thing>();
  const joined = new Map<EndRef, string>();
  const main = (card: string) => elementFor(g, card, "component");
  const folders = inside.folders.filter((f) => !isIgnored(g, cardIds.component(f)));
  const refOf = (f: string): EndRef => `card:${cardIds.component(f)}`;
  const factsOf = (list: readonly string[]): Fact[] => list.map((f) => ev.folders.get(f)!);

  // ---- folders a person said are the layers of one part
  const layers = cardIds.standing("c3", "layers", containerId);
  const ticked = new Set(s.choice(layers) === "some" ? (ticksIn(s.given(layers)?.values?.folders)?.yes ?? []) : []);
  const typed = typedStanding(s, "c3", containerId).filter((t) => familyOf(t.by!)?.parts.key !== "reads");
  /** Folders with no card of their own. `to`: what they are part of, null where more than one thing has a piece of them. */
  const covered = new Map<string, string | null>();
  for (const f of folders) if (ticked.has(refOf(f))) covered.set(f, typed.find((t) => t.by === layers)?.ref ?? null);
  /** Folders whose own card waits for the answer to a layers card. */
  const waiting = new Set<string>();
  let layersCards = 0;
  const claimed = new Map<string, EndRef>();
  /** Folders whose card an answer to a layers card opened. */
  const after = new Map<string, string>();
  for (const [dir, list] of layerGroups(folders)) {
    const id = cardIds.layers(dir);
    if (!readsBack(id, "c3:layers")) continue;
    const el = main(id);
    if (!el && !s.stored(id) && list.some((f) => main(cardIds.component(f)))) continue;
    layersCards++;
    const language = ev.sources.language(list[0]!);
    const rows = s.stored(id)?.choice === "feature" ? typedThings(id, s.stored(id)!) : [];
    const done = el ?? (rows.length > 0 && rows.every((r) => main(r.key)) ? {} : null);
    const card = make(s.section, {
      id,
      words: { list: listed(list.map(lastName)) },
      saw: sawFacts(factsOf(list)),
      proposal: { base: "", object: { type: "component", name: "", parent, technologies: language ? [language] : [], codePaths: list }, now: {}, evidence: scanEvidence(factsOf(list)) },
      ...(done ? { onMain: el ? onMain(el) : {} } : {}),
      place: { path: list[0]! },
    });
    cards.push(card);
    const choice = s.choice(id);
    const holdsNow = done !== null || s.given(id)?.of === markOf(card);
    const ref: EndRef = `card:${id}`;
    if (el) {
      claimed.set(el.id, ref);
      things.set(ref, mainThing(g, el, id, null, { place: { path: list[0]! } }));
    } else if (choice === "one" && holdsNow)
      things.set(ref, {
        ref,
        card: id,
        name: s.text(id, "name"),
        el: null,
        added: true,
        folder: null,
        paths: list,
        description: s.text(id, "description"),
        technology: language,
        place: { path: list[0]! },
      });
    if (choice === "feature" && holdsNow) typed.push(...typedIn(s, id));
    for (const f of list) {
      if (choice === "apart" || s.given(id)?.choice === DONT_KNOW) {
        if (s.used === "stored") after.set(f, id);
      } else if (things.has(ref)) covered.set(f, ref);
      else if (choice === "feature" && holdsNow) {
        const has = rows.filter((r) => r.codePaths.some((p) => isAt(p, f)));
        // A folder no row covers is asked about on its own.
        if (has.length) covered.set(f, has.length === 1 && pathsCover(has[0]!.codePaths, f) ? `card:${has[0]!.key}` : null);
        else after.set(f, id);
      } else {
        covered.set(f, null);
        waiting.add(f);
      }
    }
  }

  // ---- what each folder would be
  const mainOf = (f: string): InterviewObject | null => main(cardIds.component(f));
  const title = titlesOf(folders, container, components, mainOf);
  const shown = folders.filter((f) => !covered.has(f));
  const onMainNow = shown.flatMap((f) => {
    const e = mainOf(f);
    return e ? [{ f, e, first: claimRank(g, cardIds.component(f), lastName(f), e) }] : [];
  });
  const goesBy = otherName(s, typed, "component");
  for (const { f, e } of onMainNow.sort((a, b) => a.first - b.first || cmp(a.f, b.f))) {
    const id = cardIds.component(f);
    const first = goesBy(id, e, s.choice(id) === "part" ? s.text(id, "which") : "") ?? claimed.get(e.id);
    if (first) joined.set(refOf(f), first);
    else {
      claimed.set(e.id, refOf(f));
      things.set(refOf(f), mainThing(g, e, cardIds.component(f), f, { place: { path: f } }));
    }
  }

  // ---- what a person typed, the files they ticked, then the rest of main
  const filesCard = cardIds.standing("c3", "files", containerId);
  const readable = inside.files.filter(isReadable);
  const readableNow = new Set(readable);
  // One that is gone or closed since makes no part any more, unless main has it.
  const isThere = (f: string): boolean => readableNow.has(f) || main(fileKey(filesCard, f)) !== null;
  const tickedFiles = s.choice(filesCard) === "some" ? (ticksIn(s.given(filesCard)?.values?.files)?.yes ?? []).filter(isThere).sort(cmp) : [];
  // Where nothing is answered yet, each file may be ticked: the lines between them are one page of rows from the start, or never.
  const asParts = s.used === "widest" && !folders.length ? readable.slice(0, FILES_SHOWN) : tickedFiles;
  for (const [f, name] of fileTitles(asParts, container, components)) typed.push(typedThing(g, filesCard, fileKey(filesCard, f), { name, technology: languagesOf(f).join(", "), paths: [f], line: f }));
  const notThere = typedOnMain(s, typed, things, joined, "component");
  const taken = new Set([...things.values()].flatMap((t) => t.el?.id ?? []));
  for (const e of components) if (!taken.has(e.id)) things.set(`el:${e.id}`, mainThing(g, e, null, codeFolder(g, e)));
  for (const [f, to] of covered) {
    const e = to === null ? mainOf(f) : null;
    const target = to ?? (e ? `el:${e.id}` : null);
    if (target !== null) joined.set(refOf(f), target);
  }
  const add = (f: string, added: boolean): void => {
    const id = cardIds.component(f);
    things.set(refOf(f), {
      ref: refOf(f),
      card: id,
      name: s.choice(id) === "rename" ? s.text(id, "name", title(f).name) : title(f).name,
      el: null,
      added,
      folder: f,
      paths: [f],
      description: s.text(id, "description", offersOf(ev, f)[0]?.text),
      technology: s.text(id, "technology", ev.sources.language(f)),
      place: { path: f },
    });
  };
  const isMain = new Set(onMainNow.map(({ f }) => f));
  const part: { f: string; which: string }[] = [];
  for (const f of shown) {
    if (isMain.has(f)) continue;
    const choice = s.choice(cardIds.component(f));
    if (choice === "part") part.push({ f, which: s.text(cardIds.component(f), "which") });
    else if (choice !== "no") add(f, choice !== null);
  }
  const names = stillThere(
    g,
    containerId,
    // A folder that two parts have a piece of is neither of them, and gets no card of its own.
    [...things.keys(), ...joined.keys(), ...notThere.map((t) => t.ref), ...[...waiting].map(refOf)],
    part.map(({ f }) => refOf(f)),
  );
  for (const { f, which } of part)
    if (names(which) && !comesBack(joined, which, refOf(f))) joined.set(refOf(f), which);
    else add(f, false);
  typedBeside(notThere, things, joined);
  const end = endOf(g, things, joined);

  /** The stores and the systems a part can have a line to. `reads` adds some, and they are asked about here until main has them. */
  const around = new Map<EndRef, Thing>();
  const read = typedIn(s, cardIds.standing("c3", "reads", containerId));
  const readNow = typedOnMain(s, read, around, joined, "container", "softwareSystem");
  const readOnMain = [...around.values()];
  // A system that C1 only proposes is in no draft of this level, so a line to it could not be built.
  for (const e of g.i.model.elements)
    if (((e.kind === "container" && e.parent === g.own.id) || (e.kind === "softwareSystem" && e.id !== g.own.id)) && !readOnMain.some((t) => t.el!.id === e.id))
      around.set(`el:${e.id}`, mainThing(g, e, null, null));
  typedBeside(readNow, around, joined);
  const reach = endOf(g, new Map([...things, ...around]), joined);

  /** Folders that can still be put together: not on main, not part of another, and the ones that are ticked now. */
  const loose = folders.filter((f) => ticked.has(refOf(f)) || (things.get(refOf(f)) && !isMain.has(f)));
  const lists = listsOf((source) => {
    switch (source) {
      case "components":
        return thingOptions(things.values());
      case "open-folders":
        return loose.map((f) => ({ id: refOf(f), label: f }));
      case "files": {
        const kept = new Set(ticksIn(s.stored(cardIds.standing("c3", "files", containerId))?.values?.files)?.yes ?? []);
        return readable.filter((f, n) => n < FILES_SHOWN || kept.has(f)).map((f) => ({ id: f, label: f }));
      }
      case "callers": {
        // The one an answer names stays: once its line is on main, dp would not ask about it any more.
        const named = new Set(rowsOf(s.stored(cardIds.standing("c3", "entry", containerId))?.values).map((r) => r.from));
        const asks = new Set(callersOf(g, containerId));
        const list = g.i.model.elements.filter((e) => asks.has(e.id) || (named.has(`el:${e.id}`) && e.id !== containerId));
        // A person, a system and a container can have one name: then each says what it is.
        const whatIs = (e: InterviewObject): string =>
          e.kind === "person" ? "person" : e.kind === "softwareSystem" ? "system" : `container of ${model.byId.get(e.parent ?? "")?.name ?? "the system"}`;
        const twin = (e: InterviewObject): boolean => list.some((x) => x !== e && x.name.toLowerCase() === e.name.toLowerCase());
        return list.map((e) => ({ id: `el:${e.id}`, label: twin(e) ? `${e.name} (${whatIs(e)})` : e.name })).sort(byName);
      }
      case "stores":
      case "systems":
        return [...around.values()]
          .filter((t) => (source === "systems" ? t.system : !t.system && isStore(t)))
          .map((t) => ({ id: t.ref, label: t.name }))
          .sort(byName);
      default:
        return [];
    }
  });

  /** What a folder holds besides its own files: the source files in folders below it that are no component, as words. */
  const deeper = deeperFiles(inside);
  for (const f of shown) {
    const id = cardIds.component(f);
    const el = isMain.has(f) ? mainOf(f) : null;
    const language = ev.sources.language(f);
    const offers = offersOf(ev, f);
    const facts = factsOf([f]);
    const from = after.get(f);
    cards.push(
      make(s.section, {
        id,
        words: { name: title(f).name, container: container.name, folder: f, files: counted(ev.sources.direct(f), "source file"), more: deeper(f) },
        name: title(f).name,
        saw: sawFacts(facts),
        ...(from && !el ? { after: from } : {}),
        fields: { technology: { value: language }, description: { value: offers[0]?.text ?? "", offers } },
        lists,
        proposal: { base: title(f).base, object: { type: "component", name: title(f).name, parent, technologies: language ? [language] : [], codePaths: [f] }, now: {}, evidence: scanEvidence(facts) },
        ...(el ? { onMain: onMain(el) } : {}),
        place: { path: f },
      }),
    );
  }

  // ---- lines, as the imports show them
  const lines = new Map<string, { a: Thing; b: Thing; count: number; first: { path: string; line?: number; spec?: string; to: string } | null }>();
  const imported = (a: Thing | null, b: Thing | null, n: number, at: { path: string; line?: number; spec?: string } | undefined, to: string): void => {
    if (!a || !b || a === b) return;
    const [x, y] = [inLine(a, "c3"), inLine(b, "c3")];
    // ">" stands between the two in the ID.
    if (x.includes(">") || y.includes(">")) return;
    const id = cardIds.componentLine(x, y);
    let there = lines.get(id);
    if (!there) lines.set(id, (there = { a, b, count: 0, first: null }));
    there.count += n;
    if (at && (!there.first || cmp(at.path, there.first.path) < 0)) there.first = { ...at, to };
  };
  for (const [from, to, n] of inside.imports) imported(end(refOf(from)), end(refOf(to)), n, ev.examples.get(`${from}\u0000${to}`), to);
  // A file in no component folder is of the part with the longest path above it; where two have the same, nothing tells whose it is.
  const partsAt = pathIndex([...things.values()], (t) => t.paths);
  const isFolder = new Set(inside.folders);
  const partAt = (rel: string): Thing | null => ((all) => (isFolder.has(rel) ? end(refOf(rel)) : all.length === 1 ? all[0]! : null))(partsAt(rel));
  for (const [from, to, path, line, spec] of inside.fileImports) imported(partAt(from), partAt(to), 1, { path, line, ...(spec ? { spec } : {}) }, to);
  for (const [id, { a, b, count, first }] of lines)
    cards.push(
      make(s.section, {
        id,
        words: { a: a.name, b: b.name, imports: counted(count, "import"), file: first?.path ?? a.folder ?? a.name },
        saw: first ? [{ text: fill(count === 1 ? SAW.import : SAW.imports, { a: a.name, b: b.name, n: count }), path: first.path, ...(first.line ? { line: first.line } : {}) }] : [],
        fields: { label: { value: CALLS_LABEL } },
        ...lineOf(s, id, a, b, first ? [fileEvidence(first, first.spec ?? lastName(first.to))] : []),
        place: { rank: -count },
      }),
    );

  // ---- owners, the files to open first, descriptions, labels
  // Once main has one of these, the level above asks about it, unless it was asked here.
  for (const t of around.values()) if (t.by !== undefined && (!t.el || s.stored(cardIds.about(t.card)))) cards.push(...aboutCard(s, t));
  const described = new Set(onceEach(s, things.values(), (x) => x, cardIds.about));
  for (const t of things.values()) {
    cards.push(...ownerCard(s, t, container.shownOwner), ...(described.has(t) ? aboutCard(s, t, container.technology) : []));
    const id = cardIds.files(t.card);
    const keyCode = t.el?.keyCode ?? [];
    if (keyCode.length && !s.stored(id)) continue;
    const paths = withPieces(
      t.paths,
      part.flatMap(({ f }) => (end(refOf(f)) === t ? [f] : [])),
    );
    if (!keyCode.length && !hasSeveralFiles(ev, paths)) continue;
    cards.push(
      make(s.section, {
        id,
        words: { name: t.name },
        name: t.name,
        fields: { "set.code": { name: t.name, paths } },
        // As for a description: the card is there only while main has none.
        proposal: { base: "", on: t.ref, now: { keyCode: [] }, evidence: [] },
        ...(keyCode.length ? { onMain: { id: t.el!.id, name: t.el!.name } } : {}),
        ...(t.place ? { place: t.place } : {}),
      }),
    );
  }
  const homeOf = (a: InterviewObject, b: InterviewObject): string | null => (a.kind === "component" ? a.parent : b.parent);
  for (const r of linesAt(g, ["component"], (a, b) => homeOf(a, b) === containerId)) cards.push(...labelCard(s, r));

  // ---- for the standing questions
  const needs = new Set<Need>();
  const met = new Set<Met>();
  if (loose.length > 1) needs.add("folders");
  if (!folders.length && readable.length > 1) {
    needs.add("loose-files");
    met.add("loose-files");
  }
  if (inside.files.length > 1) needs.add("several-files");
  const count = things.size + waiting.size;
  if (count > 0) needs.add("part");
  if (count > 1) needs.add("parts");
  const onMainParts = components.map((e) => e.id);
  if (things.size > 1 && !waiting.size && !lines.size && !onMainParts.some((a) => onMainParts.some((b) => a !== b && model.lines(a, b).length))) needs.add("unlinked");
  if (lists.all("stores").length) needs.add("store");
  if (lists.all("systems").length) needs.add("outside");
  if (lists.all("callers").length) needs.add("caller");
  if (layersCards) met.add("layers-card");
  if (container.keyCode.length && inside.files.length > 1) met.add("key-code");
  if (container.linked) met.add("linked-copy");
  // What is around the container has no question of its own here, so a list of it leaves nothing out that is still to come: a system
  // that was a store when it was picked is none any more.
  const whole: ReadonlySet<string> = new Set<OptionSource>(["stores", "systems", "callers"]);
  const offers = (ref: string, list = ""): boolean => (whole.has(list) ? lists.all(list as OptionSource).some((o) => o.id === ref) : names(ref));
  const gone = part.map(({ f }) => refOf(f));
  return { cards, lists, offers, listedAs: listedIn(reach, gone), needs, met };
}

// ---------------------------------------------------------------- one section

/** One look at a section that is there: `c1`; `c2` with our system on main; `c3:<ID>` of a container on main. */
export function buildSection(section: string, g: Ground, used: AnswersUsed): SectionBuild {
  const s = scopeOf(g, section, used);
  if (section === "about") return aboutSection(s);
  if (section === "c1") return c1Section(s);
  if (section === "c2") return c2Section(s);
  return section === "c3" ? chooseSection(s) : c3Section(s, section.slice(3));
}

/** The cards of a section, in order, follow-ups right after their parent, without the standing questions. */
export function sectionCards(section: string, i: InterviewInputs, ownSystem: OwnSystem, answers: AnswersUsed): PlannedCard[] {
  return inOrder(section, buildSection(section, groundOf(i, ownSystem), answers).cards);
}

/** A repository named in step 1 is a line of free text: its question shows as much of it. */
const REPO_CHARS = 80;

/** The card of a standing question. `build`: with the stored answers. `container`: at C3. */
export function standingCard(section: string, q: StandingQuestion, build: SectionBuild, g: Ground, container: InterviewObject | null): PlannedCard {
  const level = section.slice(0, 2) as InterviewLevel;
  const id = cardIds.standing(level, q.key, container?.id);
  const name = container?.name ?? "";
  const other = q.instead && build.needs.has(q.instead.when) ? q.instead : undefined;
  const words = { container: name, repos: listed(g.i.intake.scope.otherRepos.map((r) => (r.length > REPO_CHARS ? `${r.slice(0, REPO_CHARS - 1).trimEnd()}…` : r))) };
  // What makes the parts of a container comes before the lines between them.
  const makesParts = level === "c3" && (["files", "layer"].includes(q.becomes.kind) || (q.becomes.kind === "objects" && q.becomes.type === "component"));
  return make(section, {
    id,
    ...(makesParts ? { group: "more" } : {}),
    standing: { q, question: fill(other?.question ?? q.question, words), why: fill(other?.why ?? q.why, words) },
    ...(container ? { name } : {}),
    lists: build.lists,
    fields: container ? { "some.code": { name, paths: container.codePaths } } : {},
    // Answered before it became a copy: the catalog says what it is built with now, and no draft could.
    ...(q.becomes.kind === "technology" && container?.linked ? { onMain: { id: container.id, note: fill(TEXTS.fromCatalog, { name }) } } : {}),
    proposal: q.choices.some((c) => writesDraft(id, c.key)) ? { base: "", ...(container ? { on: `el:${container.id}` as const } : {}), now: {}, evidence: [] } : null,
    place: { rank: shownAt(level, q) },
  });
}

/** Groups in their order; inside one by rank, file, line and ID, and what an answer opened right after its card. */
export function inOrder(section: string, cards: readonly PlannedCard[]): PlannedCard[] {
  const groups = new Map(groupsOf(section).map((x, n) => [x.id, n]));
  const last = "\uffff";
  const order = (a: PlannedCard, b: PlannedCard): number =>
    groups.get(a.card.group)! - groups.get(b.card.group)! ||
    (a.place?.rank ?? 0) - (b.place?.rank ?? 0) ||
    cmp(a.place?.path ?? last, b.place?.path ?? last) ||
    (a.place?.line ?? 0) - (b.place?.line ?? 0) ||
    cmp(a.card.id, b.card.id);
  const sorted = [...cards].sort(order);
  const groupOf = new Map(sorted.map((c) => [c.card.id, c.card.group]));
  const behind = new Map<string, PlannedCard[]>();
  const first: PlannedCard[] = [];
  for (const c of sorted) {
    const parent = c.card.after;
    if (parent !== undefined && groupOf.get(parent) === c.card.group) behind.set(parent, [...(behind.get(parent) ?? []), c]);
    else first.push(c);
  }
  const out: PlannedCard[] = [];
  const put = (c: PlannedCard): void => {
    out.push(c);
    behind.get(c.card.id)?.forEach(put);
  };
  first.forEach(put);
  return out;
}

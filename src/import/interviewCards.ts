/**
 * The cards of one section of the interview, from interviewFamilies.ts and interviewBank.ts (COD-17). Pure. It makes each card
 * with its fields, prefills, options and proposal, and says which are on main already; interview.ts adds the state, the pages, the
 * floor and the counts. What the scan and the model say is looked up in interviewGround.ts.
 *
 * Two rules hold for every level:
 * - **A thing has one name in every line and list**: its card (`card:c2:api`), also once it is on main, else `el:<ID>`. So an
 *   answer that names it stands when its draft is applied.
 * - **What dp itself would leave out is no end of a line yet**: a local test tool, a part that looks like the same as another, a
 *   store you may run yourself. Its lines are asked once a person said that it stays, so no question rests on an open one.
 */

import { pathsCover, slugify } from "../core/modelEdits.js";
import {
  DONT_KNOW,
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
import type { CardProposal, EndRef, InterviewInputs, InterviewObject, InterviewRel, OwnSystem } from "./interview.js";
import { rowsOf, type Met, type Need, type StandingQuestion } from "./interviewBank.js";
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
  FILES_SHOWN,
  fill,
  GROUPS,
  LAYER_NAMES,
  MANIFESTS_MAX,
  nameSlug,
  OTHER_SYSTEMS,
  OWN_ADDRESS_NAMES,
  PACKAGES_SHOWN,
  PEOPLE,
  readsBack,
  rowKey,
  SKIPPED_SHOWN,
  STORE_NAME_STARTS,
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
  fingerprint,
  groundOf,
  isInfra,
  isNamed,
  isReadable,
  lastName,
  offersOf,
  partKey,
  pathIndex,
  serviceRef,
  sharedMark,
  TOP,
  upward,
  type Ground,
  type ScannedPart,
  type SharedCode,
} from "./interviewGround.js";
import { ASIDE, SAW, SKIPPED } from "./interviewTexts.js";
import { skippedName, type Fact } from "./scan.js";

export interface PlannedCard {
  card: Omit<InterviewCard, "of" | "state" | "note" | "answer" | "modelId">;
  /** null: no answer to it writes to a draft. */
  proposal: CardProposal | null;
  /** Sorted IDs of what the card lists: what a stored decision has to cover (families compared by `items`), and the services of a `c2:shared` card. Part of `of`. */
  items?: string[];
  /** How many of `items` no stored answer decided (families compared by `items`). */
  fresh?: number;
  /** It is on main, so the card is `inModel`. Both are left out where there is only a value, or nothing dp can name. */
  onMain?: { id?: string; name?: string };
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
  /** An option that a stored answer picked is still there. */
  offers(ref: string): boolean;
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
const byName = (a: InterviewOption, b: InterviewOption): number => cmp(a.label.toLowerCase(), b.label.toLowerCase()) || cmp(a.id, b.id);
const words = (text: string): string => `-${slugify(text)}-`;
/** `needle` stands in `text` as whole words. */
const says = (text: string, needle: string): boolean => words(text).includes(words(needle));

/** "api, scheduler and worker". */
function listed(names: readonly string[]): string {
  const shown = names.length > 8 ? [...names.slice(0, 7), fill(SAW.more, { n: names.length - 7 })] : names;
  return shown.length < 2 ? (shown[0] ?? "") : `${shown.slice(0, -1).join(", ")} and ${shown[shown.length - 1]}`;
}

/** A line of the model says something: not empty and not "Uses", which `analyse` counts as a line without a label. */
export const saysWhat = (description: string): boolean => description.trim() !== "" && !/^uses?$/i.test(description.trim());

const factText = (f: Fact, name = f.name): string => fill(own(SAW, f.kind) ?? "{name}", { name });
/** What dp saw, at most 8. */
const sawFacts = (facts: readonly Fact[], rootName = ""): InterviewCard["saw"] =>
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

interface Make {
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
  standing?: { question: string; q: StandingQuestion };
}

const groupKey = (section: string): keyof typeof GROUPS => (section === "c3" ? "choose" : section.startsWith("c3:") ? "c3" : (section as "about" | "c1" | "c2"));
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

function make(section: string, m: Make): PlannedCard {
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
  const optionsIn = (o: InterviewOptions): InterviewOption[] => (Array.isArray(o) ? o : all(o.list as OptionSource).filter((x) => x.id !== o.but));
  const canBe = (f: InterviewField): boolean => !((f.kind === "pick" || f.kind === "ticks") && f.required && f.typed === undefined) || optionsIn(f.options).length > 0;
  const filled = m.words ?? {};
  const group = m.group ?? family.group;
  return {
    card: {
      id: m.id,
      step: groupsOf(section).find((g) => g.id === group)!.step,
      group,
      question: m.standing ? m.standing.question : fill(wording!.question, filled),
      why: m.standing ? m.standing.q.why : fill(wording!.why, filled),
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
function elementFor(g: Ground, card: string, ...kinds: InterviewObject["kind"][]): InterviewObject | null {
  const c = g.candidates.get(card);
  for (const id of [own(g.i.file.made, card), c?.status === "accepted" ? c.matchedBy : undefined]) {
    const e = id === undefined ? undefined : g.model.byId.get(id);
    if (e && kinds.includes(e.kind) && e.id !== g.own.id) return e;
  }
  return null;
}

const isIgnored = (g: Ground, id: string): boolean => g.candidates.get(id)?.status === "ignored" || !g.candidates.has(id);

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
}

const onMain = (e: InterviewObject): PlannedCard["onMain"] => ({ id: e.id, name: e.name });

/** A thing on main. `card`: the card it keeps. */
function mainThing(e: InterviewObject, card: string | null, folder: string | null, more: Partial<Thing> = {}): Thing {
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
    archType: e.archType,
    ...more,
  };
}

const optionOf = (t: Thing): InterviewOption => ({ id: t.ref, label: t.name, ...(t.technology ? { detail: t.technology } : {}) });

// ---------------------------------------------------------------- cards of every level

/** `X~about`: only the fields that are empty. `around`: what the thing around it is built with, to offer for one without code of its own. */
function aboutCard(s: Scope, t: Thing, around = ""): PlannedCard[] {
  if (t.el?.linked || (!t.el && !t.added)) return [];
  const id = cardIds.about(t.card);
  const noDescription = !t.description.trim();
  // A file or a folder has none.
  const noTechnology = s.section !== "c1" && t.archType !== "storage" && !t.technology.trim();
  const base = { id, words: { name: t.name }, name: t.name, ...(t.place ? { place: t.place } : {}) };
  if (!noDescription && !noTechnology) return t.el && s.stored(id) ? [make(s.section, { ...base, onMain: onMain(t.el) })] : [];
  const language = t.folder === null ? around : s.g.ev.sources.language(t.folder);
  return [
    make(s.section, {
      ...base,
      ...(noDescription ? {} : { variant: "technology" }),
      ...(t.el ? {} : { after: t.card }),
      fields: {
        description: noDescription ? { required: true, offers: offersOf(s.g.ev, t.folder) } : null,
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

/** The `archType` of what only keeps things: nobody opens a database, and it calls nobody. */
const STORES: ReadonlySet<string> = new Set(["database", "cache", "queue", "storage"]);
const isStore = (t: Pick<Thing, "archType">): boolean => STORES.has(t.archType ?? "");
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
  const made = new Map<OptionSource, { list: InterviewOption[]; ids: ReadonlySet<string> }>();
  const get = (name: OptionSource) => {
    let there = made.get(name);
    if (!there) {
      const list = source(name);
      made.set(name, (there = { list, ids: new Set(list.map((o) => o.id)) }));
    }
    return there;
  };
  return {
    all: (name) => get(name).list,
    named: (name, card) => ({ list: name, ...(get(name).ids.has(`card:${card}`) ? { but: `card:${card}` } : {}) }),
  };
}

// ---------------------------------------------------------------- step 1

/** The runtime text of the intake is one the interview wrote: which choice, and the text behind it. */
const RUNTIMES: readonly [choice: string, text: string][] = [
  ["cloud", "In a cloud"],
  ["own", "On our own servers"],
  ["laptop", "Only on a laptop or desktop"],
];

function aboutSection(s: Scope): SectionBuild {
  const { g } = s;
  const { ev, i } = g;
  const { intake } = i;
  const text = (v: string): string[] => (v.trim() ? [v.trim()] : []);
  const already = (list: readonly string[]): InterviewCard["saw"] => {
    const shown = list.length > 8 ? list.slice(0, 7) : list;
    return [...shown.map((t) => ({ text: t })), ...(shown.length < list.length ? [{ text: fill(SAW.more, { n: list.length - shown.length }) }] : [])];
  };
  const topPackage = ev.packages.get(TOP)?.find((p) => p.name)?.name;
  const owner = g.owner(TOP);
  const [how, where] = RUNTIMES.flatMap(([choice, t]) => (intake.runtime === t ? [[choice, ""]] : intake.runtime.startsWith(`${t}: `) ? [[choice, intake.runtime.slice(t.length + 2)]] : []))[0] ?? [];

  // The ones the last scan added back are no left-out folders now: without them here, saving the card again would drop them.
  const back = new Set(ev.more.inputs.addBack);
  const said = (s.stored("about:folders")?.values?.folders ?? {}) as Record<string, string>;
  for (const [folder, v] of Object.entries(said)) if (v === "back") back.add(folder);
  const skipped = new Map(ev.more.skippedComponents.map((f) => [f.path, { files: f.files, segment: f.segment }]));
  for (const folder of back) if (!skipped.has(folder) && ev.sources.direct(folder) > 0) skipped.set(folder, { files: ev.sources.direct(folder), segment: lastName(folder) });
  const folders = [...skipped]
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
    card("about:name", { fields: { name: { value: intake.system.name.trim() || topPackage || i.rootName } }, intake: text(intake.system.name) }),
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
  return { cards, lists, offers: (ref) => lists.all("own-systems").some((o) => o.id === ref), needs: new Set(), met: new Set() };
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
    el ? mainThing(el, card, null, { place }) : { ref: `card:${card}`, card, name, el: null, added: s.choice(card) !== null, folder: null, paths: [], description, technology: "", place };

  for (const [system, facts] of [...ev.systems].sort((a, b) => cmp(a[0], b[0]))) {
    const id = cardIds.system(system);
    if (isIgnored(g, id)) continue;
    const service = g.service(system);
    const known = categoryWords(service?.category ?? /^([^;]+); /.exec(facts.find((f) => f.kind === "service-dependency")?.detail ?? "")?.[1] ?? "");
    const infra = isInfra(service) || [...ev.parts.values()].some((p) => !isIgnored(g, p.id) && g.product(p)?.system === system);
    const el = main(id);
    const place = facts[0]!;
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
          object: { type: "system", name: system, external: true, ...(service?.archType ? { archType: service.archType } : {}), technologies: [], codePaths: [] },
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
    if (el || choice === "system" || choice === "team") put({ thing: thing(id, el, s.text(id, "name", name), "", at), team: choice === "team", evidence });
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
  for (const e of i.model.elements) if (e.kind === "softwareSystem" && e.id !== g.own.id && !claimed.has(e.id)) things.set(`el:${e.id}`, mainThing(e, null, null));
  const lists = listsOf((source) => (source === "systems" ? thingOptions([...things.values()].filter((t) => t.el?.kind !== "person")) : []));

  // ---- calls
  for (const [route, facts] of [...ev.webhooks].sort((a, b) => cmp(a[0], b[0]))) {
    const id = cardIds.webhook(route);
    if (isIgnored(g, id)) continue;
    // Its caller can be on main without the line, so an answer that names one waits for the line.
    const a = s.stored(id);
    const caller = a?.choice === "system" ? callerOf(g.i.file, model.byId, id, textIn(a.values?.who) ?? "") : null;
    const line = caller && g.own.id !== null ? model.lines(caller.id, g.own.id)[0] : undefined;
    const named = a?.choice !== "system" && g.candidates.get(id)?.status === "accepted";
    const el = named ? main(id) : null;
    const who = lists
      .all("systems")
      .filter((o) => slugify(o.label) !== "element" && says(route, o.label))
      .sort((a, b) => b.label.length - a.label.length || cmp(a.id, b.id))[0]?.id;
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
  const outside = [...things.values()].filter((t) => t.el?.kind !== "person");
  for (const t of [...(ours ? [mainThing(ours, null, TOP)] : []), ...onceEach(s, outside, (x) => x, cardIds.about)]) cards.push(...aboutCard(s, t));
  for (const r of linesAt(g, ["person", "softwareSystem"], (a, b) => [a, b].every((e) => e.kind === "person" || e.kind === "softwareSystem"))) cards.push(...labelCard(s, r));

  const found = categoriesFound(g);
  const needs = new Set<Need>(hasWeb(g) ? ["web"] : []);
  const met = new Set<Met>();
  if (users.includes("staff")) met.add("staff");
  if (users.includes(OTHER_SYSTEMS) || [...ev.webhooks.keys()].some((r) => !isIgnored(g, cardIds.webhook(r)))) met.add("callers");
  if (found.has("identity")) met.add("identity-found");
  if (found.has("email") || found.has("sms")) met.add("messages-found");
  return { cards, lists, offers: stillThere(g, [...things.keys()], []), needs, met };
}

// ---------------------------------------------------------------- C2

const isContainer = (e: InterviewObject): boolean => e.kind === "container";
/** `c2:api` as `api`, an element with no card as `el:<ID>`: what stands for it in the ID of a line. */
const inLine = (card: string, level: "c2" | "c3"): string => (card.startsWith(`${level}:`) ? card.slice(3) : card);
/** What a picked `el:` or `card:` is on main: the element, or what the card's answer became. */
function onMainId(g: Ground, ref: string): string | undefined {
  const id = ref.startsWith("el:") ? ref.slice(3) : own(g.i.file.made, ref.replace(/^card:/, ""));
  return id !== undefined && g.model.byId.has(id) ? id : undefined;
}

/** Whether something an answer picked is still there. `gone`: the ones answered as part of another, so that no two name each other. */
function stillThere(g: Ground, there: readonly EndRef[], gone: readonly EndRef[]): (ref: string) => boolean {
  const [yes, no] = [new Set<string>(there), new Set<string>(gone)];
  return (ref) => !no.has(ref) && (yes.has(ref) || onMainId(g, ref) !== undefined);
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

/** The other part with the same folder that a Dockerfile or a package most likely belongs to, or null. */
function twinsIn(parts: readonly ScannedPart[]): (p: ScannedPart, there: (id: string) => boolean) => ScannedPart | null {
  const at = new Map<string, ScannedPart[]>();
  for (const p of parts) if (p.folder !== null && !p.devOnly) at.set(p.folder, [...(at.get(p.folder) ?? []), p]);
  const rank = (p: ScannedPart): number => (p.weak ? (p.facts.some((f) => f.kind === "dockerfile") ? 1 : 2) : 0);
  const order = (a: ScannedPart, b: ScannedPart): number => rank(a) - rank(b) || cmp(a.id, b.id);
  for (const list of at.values()) list.sort(order);
  return (p, there) => {
    const first = p.weak && p.folder !== null ? at.get(p.folder)?.find((x) => x.id !== p.id && there(x.id)) : undefined;
    return first && order(first, p) < 0 ? first : null;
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
  const main = (card: string) => elementFor(g, card, "container");
  const parts = [...ev.parts.values()].filter((p) => !isIgnored(g, p.id));
  const nameOf = (p: ScannedPart): string => {
    const name = g.candidates.get(p.id)?.name ?? p.key;
    return name === TOP ? i.rootName : name;
  };

  // ---- parts with the same code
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
        saw: sawFacts(here.flatMap((p) => p.facts.filter((f) => f.kind === "compose-service"))),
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

  // ---- what each part would be
  const below = parts.some((p) => p.folder !== null && p.folder !== TOP);
  const pathsOf = (p: ScannedPart): string[] => {
    if (p.folder === null) return [];
    // The whole code folder only for the one that has it to itself; else the files that start it.
    if (p.folder !== TOP) return [p.folder];
    return below ? [...new Set(p.facts.filter((f) => f.kind !== "compose-service" && f.kind !== "k8s-workload").map((f) => f.path))].sort(cmp) : [TOP];
  };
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
      codePaths: pathsOf(p),
    };
  };
  const written = new Map(parts.map((p) => [p.id, writtenBy(p)]));

  /** Two candidates can be one element (a Dockerfile and a package of the same folder): the first claims it. */
  const claimed = new Map<string, string>();
  const claim = (e: InterviewObject, card: string, folder: string | null, more: Partial<Thing>): void => {
    const first = claimed.get(e.id);
    if (first !== undefined) return void joined.set(`card:${card}`, `card:${first}`);
    claimed.set(e.id, card);
    things.set(`card:${card}`, mainThing(e, card, folder, more));
  };
  const onMainNow = parts.flatMap((p) => {
    const e = main(p.id);
    return e ? [{ p, e, first: own(i.file.made, p.id) === e.id ? 0 : isNamed(e, p.key) ? 1 : 2 }] : [];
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
      ...(w.product ? { category: categoryWords(w.product.category), archType: w.product.archType } : {}),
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
  const root = cardIds.root;
  /** A person made a part of a folder already, so that question is behind them: asked now, it would take their answer away. */
  const folderAnswered = !s.stored(root) && Object.keys(i.file.answers).some((id) => familyOf(id)?.family.key === "c2:folder" && s.given(id)?.choice === "own");
  /** Every part that may stay is a compose service with a ready-made image: nothing says how the code here is run. */
  const bare = files.length > 0 && !folderAnswered && parts.every((p) => merged.has(p.id) || rejected(p) || (p.folder === null && (p.service || p.devOnly)));
  const rootMain = main(root);
  const typedRows = s.choice(root) === "several" ? rowsOf(s.given(root)?.values) : [];
  const rowMain = (r: Record<string, string>) => main(rowKey(root, r.name ?? ""));
  const rootAsked = bare && !codeOnMain && !rootMain;
  if (rootAsked || (bare && s.stored(root))) {
    const done = rootMain || codeOnMain || (typedRows.length > 0 && typedRows.every(rowMain));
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
    else if (choice === "one" || choice === "library")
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
    for (const r of typedRows) {
      const ref: EndRef = `card:${rowKey(root, r.name ?? "")}`;
      if (r.name && !rowMain(r))
        things.set(ref, { ref, card: "", name: r.name, el: null, added: true, folder: r.path ?? null, paths: r.path ? [r.path] : [], description: r.about ?? "", technology: r.technology ?? "" });
    }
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
    else if (s.choice(id) === "own")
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
    const scanned = pathIndex([...parts.map(pathsOf), [...ev.parts.values()].filter((p) => isIgnored(g, p.id)).flatMap(pathsOf), ev.more.skippedComponents.map((f) => f.path)], (l) => l);
    const loose = new Map<string, { open: string[]; onMain: number }>();
    for (const f of files) {
      if (scanned(f).length) continue;
      const slash = f.indexOf("/");
      const top = slash < 0 ? TOP : f.slice(0, slash);
      let at = loose.get(top);
      if (!at) loose.set(top, (at = { open: [], onMain: 0 }));
      if (byMain(f).length) at.onMain++;
      else at.open.push(f);
    }
    for (const [dir, at] of [...loose].sort((a, b) => cmp(a[0], b[0]))) {
      const id = cardIds.folder(dir);
      if (!readsBack(id, "c2:folder")) continue;
      // A package that containers of main have by now is asked about as such, below.
      const isPackage = dir !== TOP && ev.packages.has(dir);
      if (at.open.length || (!isPackage && (main(id) || s.stored(id)))) askFolder(dir, dir === TOP ? i.rootName : dir, at.open, at.open.length || at.onMain);
    }
  }

  // ---- a package inside another part: that part has the whole folder, so nothing above asks about it
  const ownNow = model.containers.filter((c) => c.parent === g.own.id);
  const mainAt = new Map<string, InterviewObject>();
  for (const c of [...ownNow].sort((a, b) => cmp(b.id, a.id))) for (const path of c.codePaths) mainAt.set(cleanPath(path), c);
  const partsAt = new Map<string, ScannedPart[]>();
  for (const p of [...ev.parts.values()].sort((a, b) => cmp(a.id, b.id))) if (p.folder !== null) partsAt.set(p.folder, [...(partsAt.get(p.folder) ?? []), p]);
  const rowAt = new Map(typedRows.flatMap((r) => (r.name && r.path && !rowMain(r) ? [[r.path, `card:${rowKey(root, r.name)}`] as const] : [])));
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
    const row = rowAt.get(dir);
    if (row) return { ref: row, after: root };
    const there = (partsAt.get(dir) ?? []).filter((p) => !p.devOnly);
    const live = there.filter((p) => !isIgnored(g, p.id));
    if (live.some((p) => hidden.has(p.id))) return "waits";
    const part = live.find((p) => !["no", "library"].includes(s.choice(p.id) ?? ""));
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
  const filesOf = new Map<string, string[]>(nested.map((dir) => [dir, []]));
  if (nested.length)
    for (const f of files)
      for (const dir of upward(f)) {
        filesOf.get(dir)?.push(f);
        if (partsAt.has(dir) || mainAt.has(dir)) break;
      }
  /** How many could have a name: of two packages called "ui", each is proposed under its whole path, and so is one called "app". */
  const taken = new Map<string, number>();
  for (const name of [...parts.map(nameOf), ...askedFolders, ...nested.map(lastName)]) taken.set(nameSlug(name), (taken.get(nameSlug(name)) ?? 0) + 1);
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
    const free = !saysNothing(dir) && taken.get(nameSlug(short)) === 1 && !ownNow.some((c) => c.id !== el?.id && nameSlug(c.name) === nameSlug(short));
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
  for (const c of model.containers) if (c.parent === g.own.id && !claimed.has(c.id)) things.set(`el:${c.id}`, mainThing(c, null, c.codePaths.find((p) => ev.sources.count(p) > 0) ?? null));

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
    [...things.keys(), ...parts.filter((p) => hidden.has(p.id) || merged.has(p.id) || open.includes(p)).map(serviceRef)],
    same.map(({ p }) => serviceRef(p)),
  );
  for (const { p, which } of same)
    if (names(which)) joined.set(serviceRef(p), which);
    else addPart(p, false);
  const end = endOf(g, things, joined);
  const lists = listsOf((source) => (source === "containers" ? thingOptions(things.values()) : []));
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
    const variant = p.devOnly ? "dev" : t ? "twin" : p.folder === null && p.image ? "image" : "plain";
    const shared = sharedBy.get(p.id) ?? (t && sharedBy.get(t.id));
    cards.push(
      make("c2", {
        id: p.id,
        variant,
        ...(p.devOnly ? { group: "test-tools" } : {}),
        words: { name, file: first.path, other: t ? nameOf(t) : "", image: p.image ?? "", what: p.image && slugify(p.image) !== slugify(name) ? `${name} (${p.image})` : name },
        name,
        saw: sawFacts(p.facts, i.rootName),
        // The package of the folder a part is built from is that part, and so is the Dockerfile a compose file builds from when it
        // names none. Any other Dockerfile there may well start another one.
        backed: variant !== "twin" || p.facts.every((f) => f.kind === "package-entry" || (t!.service && f.kind === "dockerfile" && lastName(f.path) === "Dockerfile")),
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

  cards.push(...c2Lines(s, things, end, [...parts.filter((p) => hidden.has(p.id) || p.devOnly || joined.has(serviceRef(p)))]));

  // ---- owners
  const ours = g.own.id === null ? undefined : model.byId.get(g.own.id);
  const shown = ours?.shownOwner ?? i.intake.ownership;
  for (const t of things.values()) if (t.card && !t.card.startsWith(`${root}#`)) cards.push(...ownerCard(s, t, shown));

  // ---- which part a person uses
  for (const p of model.people) {
    const uses = g.own.id === null ? [] : model.lines(p.id, g.own.id);
    if (!uses.length || !things.size) continue;
    const id = cardIds.uses(p.id);
    const a = s.stored(id);
    const picked = a?.choice === "parts" ? (ticksIn(a.values?.parts)?.yes ?? []) : null;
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

  // ---- descriptions and labels
  const carded = [...things.values()].filter((t) => t.card);
  for (const t of onceEach(s, carded, (x) => x, cardIds.about)) cards.push(...aboutCard(s, t));
  for (const r of linesAt(g, ["container"], (a, b) => ![a, b].some((e) => e.kind === "component") && [a, b].some(inOwn))) cards.push(...labelCard(s, r));

  const needs = new Set<Need>(hasWeb(g) ? ["web"] : []);
  if ([...things.values()].filter((t) => !isStore(t)).length + hidden.size > 1) needs.add("containers");
  const met = new Set<Met>();
  if (sharedCards) met.add("shared-card");
  if (categoriesFound(g).has("object-storage")) met.add("storage-found");
  if (parts.some((p) => p.facts.some((f) => f.kind === "k8s-workload" && /\bkind=CronJob\b/.test(f.detail ?? "")))) met.add("schedule-found");
  if (s.stored("about:repos")?.choice === "whole") met.add("whole-system");
  return { cards, lists, offers: names, needs, met };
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

/** `c2:line`: the links of the compose files, and the packages and addresses of a system in the folder of a part. `others`: parts that are no ends, whose code is still theirs. */
function c2Lines(s: Scope, things: ReadonlyMap<EndRef, Thing>, end: (ref: string) => Thing | null, others: readonly ScannedPart[]): PlannedCard[] {
  const { g } = s;
  const { ev, model } = g;
  const found = new Map<string, Found>();
  const add = (a: Thing, b: Thing, to: string, sign: Found["signs"][number], http = false): void => {
    const id = cardIds.partLine(inLine(a.card, "c2"), to);
    if (!readsBack(id, "c2:line")) return;
    let there = found.get(id);
    if (!there) found.set(id, (there = { a, b, id, signs: [], http: false }));
    there.signs.push(sign);
    there.http ||= http;
  };
  const called = (name: string): Thing | null => end(`card:c2:${partKey(name)}`);

  for (const l of ev.more.composeLinks) {
    const [a, b] = [called(l.from), called(l.to)];
    if (!a?.card || !b?.card || a === b) continue;
    const starts = l.by === "depends_on";
    const named = { a: a.name, b: b.name, file: l.path, variable: l.variable ?? "a setting" };
    add(
      a,
      b,
      inLine(b.card, "c2"),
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
    const all = [...(mine >= theirs ? here.filter((t): t is Thing => t !== null) : []), ...(theirs >= mine ? more.map((x) => x.t) : [])];
    return [...new Set(all)].filter((t) => t.card);
  };
  /** In a compose file, a setting belongs to the service it stands under, not to the folder the file is in. */
  const settingAt = new Map<string, { variable: string; service: string }>();
  for (const [variable, facts] of ev.variables)
    for (const f of facts) {
      const service = /^compose service ([^;]+)/.exec(f.detail ?? "")?.[1];
      if (service) settingAt.set(`${f.path}\u0000${f.line ?? 0}`, { variable, service: service.trim() });
    }

  /** The services that are one system on main, since a person gave them one name. */
  const oneOf = new Map<string, string[]>();
  for (const system of [...ev.systems.keys()].sort(cmp)) {
    const el = elementFor(g, cardIds.system(system), "softwareSystem");
    if (el) oneOf.set(el.id, [...(oneOf.get(el.id) ?? []), system]);
  }
  /** Their line is asked about once: on the card that has the answer already, else on the first. */
  const asksFor = (a: Thing, system: string, el: InterviewObject): string => {
    const has = (x: string): boolean => s.stored(cardIds.partLine(inLine(a.card, "c2"), `system:${x}`)) !== undefined;
    const all = oneOf.get(el.id)!;
    return `system:${has(system) ? system : (all.find(has) ?? all[0]!)}`;
  };
  for (const [system, facts] of ev.systems) {
    const el = elementFor(g, cardIds.system(system), "softwareSystem");
    if (!el) continue;
    const b = mainThing(el, null, null);
    for (const f of facts) {
      const setting = settingAt.get(`${f.path}\u0000${f.line ?? 0}`);
      const ends = setting ? [called(setting.service)].filter((t): t is Thing => t !== null && t.card !== "") : codeOf(f.path);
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
  return { cards, lists, offers: (ref) => list.some((o) => o.id === ref), needs: new Set(), met: new Set() };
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

function c3Section(s: Scope, containerId: string): SectionBuild {
  const { g } = s;
  const { ev, model } = g;
  const container = model.byId.get(containerId)!;
  const parent: EndRef = `el:${containerId}`;
  const inside = g.inside.get(containerId) ?? { folders: [], files: [], imports: [] };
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
  /** Folders with no card of their own: `to`: what they are part of, when that is known. */
  const covered = new Map<string, string | null>();
  for (const f of folders) if (ticked.has(refOf(f))) covered.set(f, null);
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
    const rows = s.stored(id)?.choice === "feature" ? rowsOf(s.stored(id)!.values) : [];
    const done = el ?? (rows.length > 0 && rows.every((r) => main(rowKey(id, r.name ?? ""))) ? {} : null);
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
      things.set(ref, mainThing(el, id, null, { place: { path: list[0]! } }));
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
    for (const f of list) {
      if (choice === "apart" || s.given(id)?.choice === DONT_KNOW) {
        if (s.used === "stored") after.set(f, id);
      } else if (things.has(ref)) covered.set(f, ref);
      else if (choice === "feature" && holdsNow) {
        const row = rows.find((r) => (r.paths ?? "").split(",").some((p) => p.trim() && isAt(p.trim(), f)));
        // A folder no row covers is asked about on its own.
        if (row) covered.set(f, null);
        else after.set(f, id);
      } else covered.set(f, null);
    }
  }

  // ---- what each folder would be
  const mainOf = (f: string): InterviewObject | null => main(cardIds.component(f));
  const title = titlesOf(folders, container, components, mainOf);
  const shown = folders.filter((f) => !covered.has(f));
  const onMainNow = shown.flatMap((f) => {
    const e = mainOf(f);
    return e ? [{ f, e, first: own(g.i.file.made, cardIds.component(f)) === e.id ? 0 : isNamed(e, lastName(f)) ? 1 : 2 }] : [];
  });
  for (const { f, e } of onMainNow.sort((a, b) => a.first - b.first || cmp(a.f, b.f))) {
    const first = claimed.get(e.id);
    if (first) joined.set(refOf(f), first);
    else {
      claimed.set(e.id, refOf(f));
      things.set(refOf(f), mainThing(e, cardIds.component(f), f, { place: { path: f } }));
    }
  }
  for (const e of components) if (!claimed.has(e.id)) things.set(`el:${e.id}`, mainThing(e, null, e.codePaths.find((p) => ev.sources.count(p) > 0) ?? null));
  for (const [f, to] of covered) {
    const e = to === null ? mainOf(f) : null;
    const target = to ?? (e ? (claimed.get(e.id) ?? `el:${e.id}`) : null);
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
    [...things.keys(), ...[...covered.keys()].map(refOf)],
    part.map(({ f }) => refOf(f)),
  );
  for (const { f, which } of part)
    if (names(which)) joined.set(refOf(f), which);
    else add(f, false);
  const end = endOf(g, things, joined);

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
        const files = inside.files.filter(isReadable);
        return files.filter((f, n) => n < FILES_SHOWN || kept.has(f)).map((f) => ({ id: f, label: f }));
      }
      case "stores":
        return model.containers
          .filter((c) => c.parent === g.own.id && STORES.has(c.archType))
          .map((c) => ({ id: `el:${c.id}`, label: c.name }))
          .sort(byName);
      // A system that C1 only proposes is in no draft of this level, so a line to it could not be built.
      case "systems":
        return g.i.model.elements
          .filter((e) => e.kind === "softwareSystem" && e.id !== g.own.id)
          .map((e) => ({ id: `el:${e.id}`, label: e.name }))
          .sort(byName);
      default:
        return [];
    }
  });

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
        words: { name: f, files: counted(ev.sources.direct(f), "source file"), title: title(f).name },
        name: f,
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
  const lines = new Map<string, { a: Thing; b: Thing; count: number; first: { path: string; line?: number; to: string } | null }>();
  for (const [from, to, n] of inside.imports) {
    const [a, b] = [end(refOf(from)), end(refOf(to))];
    if (!a || !b || a === b) continue;
    const [x, y] = [inLine(a.card, "c3"), inLine(b.card, "c3")];
    // ">" stands between the two in the ID.
    if (x.includes(">") || y.includes(">")) continue;
    const id = cardIds.componentLine(x, y);
    let there = lines.get(id);
    if (!there) lines.set(id, (there = { a, b, count: 0, first: null }));
    there.count += n;
    const at = ev.examples.get(`${from}\u0000${to}`);
    if (at && (!there.first || cmp(at.path, there.first.path) < 0)) there.first = { ...at, to };
  }
  for (const [id, { a, b, count, first }] of lines)
    cards.push(
      make(s.section, {
        id,
        words: { a: a.name, b: b.name, imports: counted(count, "import"), file: first?.path ?? a.folder ?? a.name },
        saw: first ? [{ text: fill(SAW.import, { a: a.name, b: b.name }), path: first.path, ...(first.line ? { line: first.line } : {}) }] : [],
        fields: { label: { value: CALLS_LABEL } },
        ...lineOf(s, id, a, b, first ? [fileEvidence(first, lastName(first.to))] : []),
        place: { rank: -count },
      }),
    );

  // ---- owners, the files to open first, descriptions, labels
  const described = new Set(onceEach(s, things.values(), (x) => x, cardIds.about));
  for (const t of things.values()) {
    cards.push(...ownerCard(s, t, container.shownOwner), ...(described.has(t) ? aboutCard(s, t, container.technology) : []));
    const id = cardIds.files(t.card);
    const keyCode = t.el?.keyCode ?? [];
    if (keyCode.length && !s.stored(id)) continue;
    // A folder that goes into this part brings its files.
    const paths = [...t.paths, ...part.flatMap(({ f }) => (end(refOf(f)) === t && !pathsCover(t.paths, f) ? [f] : []))];
    if (!keyCode.length && paths.reduce((n, p) => n + ev.sources.readable(p), 0) < 2) continue;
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
  const readable = inside.files.filter(isReadable).length;
  if (loose.length > 1) needs.add("folders");
  if (!folders.length && readable > 1) {
    needs.add("loose-files");
    met.add("loose-files");
  }
  if (inside.files.length > 1) needs.add("several-files");
  const count = things.size + [...covered.values()].filter((to) => to === null).length;
  if (count > 0) needs.add("part");
  if (count > 1) needs.add("parts");
  if (lists.all("stores").length) needs.add("store");
  if (lists.all("systems").length) needs.add("outside");
  if (layersCards) met.add("layers-card");
  if (container.keyCode.length && inside.files.length > 1) met.add("key-code");
  return { cards, lists, offers: names, needs, met };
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

/** The card of a standing question. `container`: at C3. */
export function standingCard(section: string, q: StandingQuestion, build: SectionBuild, rank: number, container: InterviewObject | null): PlannedCard {
  const level = section.slice(0, 2) as InterviewLevel;
  const id = cardIds.standing(level, q.key, container?.id);
  const name = container?.name ?? "";
  return make(section, {
    id,
    standing: { q, question: fill(q.question, { container: name }) },
    ...(container ? { name } : {}),
    lists: build.lists,
    fields: container ? { "some.code": { name, paths: container.codePaths } } : {},
    proposal: q.choices.some((c) => writesDraft(id, c.key)) ? { base: "", ...(container ? { on: `el:${container.id}` as const } : {}), now: {}, evidence: [] } : null,
    place: { rank },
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

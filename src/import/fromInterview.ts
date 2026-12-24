/**
 * From the answers of one section to an import file (COD-17). Pure: the same answers give the same file, byte for byte. It only
 * writes what an answered card proposes (`InterviewPlan.proposals`) or a person typed; the checks, the draft and the review are
 * the ones every import file goes through.
 *
 * Three passes over the answered cards, each in the order of the page: the objects, then the values that go on something
 * (an owner, a description, a folder), then the lines, whose ends are known by then. Three rules hold for every card and row:
 * - one name, one thing: what has the name of a thing of the same type, on main or in this file, is that thing;
 * - what a card answered for a thing on main goes in `replace`; what only came along with a name fills what is empty;
 * - an answer is written once. What it put on main (the ledger knows) and a person changed or deleted there since is not written
 *   again: the card is in `undone`, and is asked again. An answer given after the last build counts as new.
 *
 * What the importer would keep as it is must never be in the file as if it were new: its card would wait for a draft for ever. So
 * nothing here writes what a linked copy has from the shared catalog, or a value a person emptied.
 */

import { thingWords } from "../shared/interviewWords.js";
import { numberedFrom, pathsCover, splitTech, unique } from "../core/modelEdits.js";
import {
  DONT_KNOW,
  IMPORT_OBJECT_TYPES,
  KEY_CODE_MAX,
  type ImportEvidence,
  type ImportFile,
  type ImportLevel,
  type ImportObject,
  type ImportObjectType,
  type ImportRelationship,
  type InterviewAnswer,
  type InterviewCard,
  type InterviewField,
  type InterviewSection,
  type InterviewValue,
  type KeyCodeEntry,
  type KnownService,
} from "../shared/types.js";
import { CATALOG_FIELDS, isUses, KIND_OF } from "./checks.js";
import type { CardProposal, InterviewInputs, InterviewObject, InterviewPlan, InterviewRel } from "./interview.js";
import { READ_LABELS, rowsOf, STORE_LABELS, type StandingQuestion } from "./interviewBank.js";
import { cardIds, familyOf, fileKey, fill, idFrom, languagesOf, NAME_CHARS, nameSlug, rowCard, rowIn, standingOf, typedThings, writesDraft, type TypedThing } from "./interviewFamilies.js";
import { saidNo } from "./interviewBmoCards.js";
import { fileTitles } from "./interviewGround.js";
import { TEXTS } from "./interviewTexts.js";
import { archTypeOf, storeType } from "./knownServices.js";
import { emptyLedger, isEmptyValue, keyCodeField, type Ledger, type LedgerValue } from "./lastImport.js";
import { MIN_USER_NOTE, type ReviewSeed } from "./review.js";
import { IMPORT_SCHEMA_VERSION, MAX_EVIDENCE_TEXT, MAX_STRING, pointer } from "./schema.js";

export interface InterviewBuild {
  file: ImportFile;
  /** By JSON pointer into `file` (`/objects/0`). */
  seeds: ReadonlyMap<string, ReviewSeed>;
  /** By JSON pointer: the cards that have this entry of a key code, or the first that has this piece of evidence. */
  from: ReadonlyMap<string, readonly string[]>;
  /** Model ID (or relationship ID) on main to the fields a card answered: the importer may write over these. */
  replace: ReadonlyMap<string, ReadonlySet<string>>;
  /** Card ID to model ID, for interview.json. */
  made: Readonly<Record<string, string>>;
  /** Cards with something that main has already, all of it: it waits for no draft, whatever another card still writes there. */
  idle: ReadonlySet<string>;
  /** Answers that are not in the file. */
  held: { card: string; why: string }[];
  /** Card ID to why it has to be asked again: what the answer put on main is not there any more. */
  undone: ReadonlyMap<string, string>;
  /** Pairs of components (`<ID>\u0000<ID>`, both ways) whose imports a person looked at: they said what the line is, or that there is none. */
  settled: ReadonlySet<string>;
}

/** `builder`: who builds. `section`: `c1`, `c2` or `c3:<container ID>`. */
export function importFileFrom(plan: InterviewPlan, i: InterviewInputs, section: string, builder: string | null): InterviewBuild {
  const s = plan.sections.find((x) => x.id === section);
  if (!s?.level) throw new Error(`The section "${section}" makes no draft.`);
  return new Build(plan, i, s, s.level, builder).file();
}

/**
 * The cards of a section that a build still has something to do with: what they say is not all on main, or they would be held, and
 * the build says why. An answer that main has already is done, though no card can tell (rows a person typed, key code).
 */
export function cardsToBuild(plan: InterviewPlan, i: InterviewInputs, section: string): { cards: ReadonlySet<string>; undone: InterviewBuild["undone"] } {
  const b = importFileFrom(plan, i, section, null);
  const out = new Set(b.held.map((h) => h.card));
  const waits = (at: string): void => b.seeds.get(at)!.cards.forEach((c) => out.add(c));
  const same = (x: unknown, y: unknown): boolean => x === undefined || JSON.stringify(x) === JSON.stringify(y);
  const objects = new Map(i.model.elements.map((e) => [e.id, e]));
  b.file.objects.forEach((o, n) => {
    const e = objects.get(o.id!);
    const there =
      e && same(o.description, e.description) && same(o.owner, e.owner) && same(o.archType, e.archType) && LISTS.every((k) => same(o[k], k === "keyCode" ? e.keyCode.map(keyCodeEntry) : e[k]));
    if (!there) waits(pointer("/objects", n));
  });
  const lines = new Map(i.model.relationships.map((r) => [`${r.source}\u0000${r.target}\u0000${r.description.trim()}`, r]));
  b.file.relationships.forEach((l, n) => {
    const r = lines.get(`${l.source}\u0000${l.target}\u0000${l.description}`);
    if (!r || !same(l.technologies, r.technologies)) waits(pointer("/relationships", n));
  });
  return { cards: out, undone: b.undone };
}

// ---------------------------------------------------------------- small parts

/** At most this many pieces of evidence are cited for one item (the schema's limit). */
const EVIDENCE_MAX = 20;

const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const squash = (s: string): string => s.replace(/\s+/g, " ").trim();
const sameText = (a: string, b: string): boolean => squash(a).toLowerCase() === squash(b).toLowerCase();

/** Two names are one when their slugs are. */
const nameKey = (scope: string, name: string): string => `${scope}\u0000${nameSlug(name)}`;

const cell = (row: Readonly<Record<string, string>>, key: string): string => (row[key] ?? "").trim();
/** What a row says, as one statement. No colon: "Credentials: login data" reads as a secret, and the checks would refuse the file. */
function rowText(row: Readonly<Record<string, string>>): string {
  const [name, what, about] = [cell(row, "name"), cell(row, "what"), cell(row, "about")];
  return `${name}${name && what ? ", " : ""}${what}${about ? `. ${about}` : ""}`;
}

/** An owner fits on one line; a longer text about who owns what stays in the intake. */
function ownerLine(ownership: string): string {
  const t = ownership.trim();
  return t.length <= NAME_CHARS && !/[\r\n]/.test(t) ? t : "";
}

/** The fields the page showed for the answer: the card's own, and the ones of the choice. */
const fieldsOf = (c: InterviewCard): InterviewField[] => [...c.fields, ...(c.choices.find((x) => x.key === c.answer?.choice)?.fields ?? [])];

/** The value of a field as answered, or dp's prefill where the answer holds none. */
function valueOf(c: InterviewCard, key: string): InterviewValue | string[] | undefined {
  const f = fieldsOf(c).find((x) => x.key === key);
  return f && (c.answer?.values?.[key] ?? ("value" in f ? f.value : undefined));
}
function textOf(c: InterviewCard, key: string): string {
  const v = valueOf(c, key);
  return typeof v === "string" ? v.trim() : "";
}
function ticksOf(c: InterviewCard, key: string): string[] {
  const v = valueOf(c, key);
  const yes = Array.isArray(v) ? v : v && typeof v === "object" && Array.isArray(v.yes) ? v.yes : [];
  return yes.filter((x): x is string => typeof x === "string").sort(cmp);
}
/** Has the page a field for it? One that was not shown was not answered. */
const asks = (c: InterviewCard, key: string): boolean => fieldsOf(c).some((f) => f.key === key);

/** What a person typed in these fields: never a text of dp or the repository they took. */
const typedIn = (a: InterviewAnswer, ...keys: string[]): string[] =>
  keys.flatMap((k) => {
    const v = a.values?.[k];
    return typeof v === "string" && !Object.hasOwn(a.taken ?? {}, k) ? [v] : [];
  });

// ---------------------------------------------------------------- what an entry rests on

/** What one answer gives an entry of the file. */
interface Source {
  card: string;
  answer: InterviewAnswer | undefined;
  evidence?: readonly ImportEvidence[];
  typed?: readonly string[];
}

/** The code in the top folder, which has no name of its own. */
const isTop = (card: string): boolean => card === cardIds.root || familyOf(card)?.parts.folder === ".";

/** The answers behind one entry: the evidence it cites, and the seed of its review item. */
class Basis {
  readonly #cards = new Set<string>();
  readonly #by = new Set<string>();
  readonly #facts = new Map<string, ImportEvidence>();
  readonly #files = new Map<string, ImportEvidence>();
  readonly #typed = new Set<string>();
  /** The first card that cites it, by the evidence as JSON. */
  readonly #cites = new Map<string, string[]>();
  #all = false;

  add(s: Source): void {
    this.#cards.add(s.card);
    if (s.answer?.by) this.#by.add(s.answer.by);
    if (s.answer?.all) this.#all = true;
    for (const e of s.evidence ?? []) {
      if (e.kind === "user") continue;
      const key = JSON.stringify(e);
      (e.kind === "scan" ? this.#facts : this.#files).set(key, e);
      if (!this.#cites.has(key)) this.#cites.set(key, [s.card]);
    }
    // A note that repeats what dp or BMO said is no word of the person's.
    const own = s.answer?.taken?.note === undefined ? (s.answer?.note ?? "") : "";
    for (const t of [...(s.typed ?? []), own]) {
      const note = t.trim().slice(0, MAX_STRING);
      // A shorter one can verify nothing: it would only add a check that fails.
      if (squash(note).length >= MIN_USER_NOTE) this.#typed.add(note);
    }
  }

  evidence(): ImportEvidence[] {
    return [...this.#facts.values(), ...this.#files.values(), ...[...this.#typed].map((note): ImportEvidence => ({ kind: "user", note }))].slice(0, EVIDENCE_MAX);
  }

  /** The card each piece of `evidence` comes from. */
  evidenceCards(): (string[] | undefined)[] {
    return this.evidence().map((e) => this.#cites.get(JSON.stringify(e)));
  }

  seed(builder: string | null): ReviewSeed {
    return {
      cards: [...this.#cards].sort(cmp),
      by: builder,
      answeredBy: [...this.#by].filter((x) => x !== builder).sort(cmp),
      typed: [...this.#typed],
      ...(this.#all ? { all: true as const } : {}),
    };
  }
}

/** The fields of an object an answer can write. */
interface Fields {
  external?: true | undefined;
  description?: string | undefined;
  technologies?: string[] | undefined;
  archType?: string | undefined;
  owner?: string | undefined;
  codePaths?: string[] | undefined;
  keyCode?: KeyCodeEntry[] | undefined;
}
const LISTS = ["technologies", "codePaths", "keyCode"] as const;

interface Thing {
  id: string;
  type: ImportObjectType;
  name: string;
  parent: string | null;
  /** The thing on main, when it is there. */
  main: InterviewObject | null;
  fields: Fields;
  basis: Basis;
  /** The questions that have each entry of its key code: several can ask for the key code of one thing. */
  pinned: Map<string, string[]>;
}

interface Line {
  id?: string;
  source: string;
  target: string;
  description: string;
  technologies: string[];
  /** On main already: a technology it has is not touched. */
  main: InterviewRel | null;
  basis: Basis;
}

/** A line an answer asks for, before its ends are IDs. */
interface Wanted {
  card: InterviewCard;
  from: string;
  to: string;
  label: string;
  technologies?: readonly string[];
  source: Source;
}

/** An object an answer names. */
interface Named {
  /** In `made`. */
  key: string;
  type: ImportObjectType;
  name: string;
  /** dp's own name for it, "" when there is only the typed one: a renamed thing keeps the ID its scan facts are found by. */
  base?: string;
  fields: Fields;
}

const NO_PROPOSAL: CardProposal = { base: "", now: {}, evidence: [] };

/** A path that is not covered yet joins the list. */
const withPaths = (have: readonly string[], more: readonly string[]): string[] => more.reduce<string[]>((all, p) => (pathsCover(all, p) ? all : [...all, p]), [...have]);
const withTechnologies = (have: readonly string[], more: readonly string[]): string[] => more.reduce<string[]>((all, t) => (all.some((x) => sameText(x, t)) ? all : [...all, t]), [...have]);
const pinKey = (x: KeyCodeEntry): string => `${x.path}\u0000${x.name ?? ""}`;
const withKeyCode = (have: readonly KeyCodeEntry[], more: readonly KeyCodeEntry[]): KeyCodeEntry[] =>
  more.reduce<KeyCodeEntry[]>((all, x) => (all.some((y) => pinKey(y) === pinKey(x)) ? all : [...all, x]), [...have]);
/** Without what the thing has from the shared catalog, when it is a linked copy on main. */
const notCatalogs = (main: InterviewObject | null, f: Fields): Fields => (main?.linked ? (Object.fromEntries(Object.entries(f).filter(([k]) => !CATALOG_FIELDS.has(k))) as Fields) : { ...f });
/** Whether main has every one of these values. */
const saysAlready = (main: InterviewObject, f: Fields): boolean =>
  (["description", "owner"] as const).every((k) => !f[k] || f[k] === main[k]) &&
  withTechnologies(main.technologies, f.technologies ?? []).length === main.technologies.length &&
  withPaths(main.codePaths, f.codePaths ?? []).length === main.codePaths.length &&
  withKeyCode(main.keyCode, f.keyCode ?? []).length === main.keyCode.length;

// ---------------------------------------------------------------- the build

class Build {
  readonly #main: ReadonlyMap<string, InterviewObject>;
  readonly #rels: ReadonlyMap<string, InterviewRel>;
  /** Every card of every section: a line may end at something another section made. */
  readonly #cards: ReadonlyMap<string, InterviewCard>;
  /** Every ID an object must not take. */
  readonly #ids: Set<string>;
  /** `nameKey` to ID, main and this file. */
  readonly #names = new Map<string, string>();
  /** The things people typed in rows, by type and name. */
  readonly #rowNamed = new Map<string, string>();
  readonly #things = new Map<string, Thing>();
  readonly #lines: Line[] = [];
  /** Source, target and label to the line. */
  readonly #lineAt = new Map<string, Line>();
  readonly #relAt = new Map<string, InterviewRel>();
  readonly #wanted: Wanted[] = [];
  readonly #replace = new Map<string, Set<string>>();
  readonly #made = new Map<string, string>();
  readonly #held: { card: string; why: string }[] = [];
  readonly #idle = new Set<string>();
  readonly #undone = new Map<string, string>();
  readonly #ledger: Ledger;
  /** When the section's last closed draft was built: main has nothing yet of one that is still open. null: there was none. */
  readonly #builtAt: string | null;
  /** The own system's ID: on main, or made here (C1). */
  #own: string | null;

  constructor(
    private readonly plan: InterviewPlan,
    private readonly i: InterviewInputs,
    private readonly section: InterviewSection,
    private readonly level: ImportLevel,
    private readonly builder: string | null,
  ) {
    this.#main = new Map(i.model.elements.map((e) => [e.id, e]));
    this.#rels = new Map(i.model.relationships.map((r) => [r.id, r]));
    this.#cards = new Map(plan.sections.flatMap((s) => s.cards.map((c) => [c.id, c])));
    this.#ids = new Set([...this.#main.keys(), ...this.#rels.keys()]);
    for (const e of [...i.model.elements].sort((a, b) => cmp(a.id, b.id))) {
      const key = nameKey(e.parent ?? "", e.name);
      if (!this.#names.has(key)) this.#names.set(key, e.id);
    }
    for (const r of i.model.relationships) this.#relAt.set(`${r.source}\u0000${r.target}\u0000${r.description.trim()}`, r);
    this.#own = plan.own.id;
    this.#ledger = i.ledger ?? emptyLedger();
    const last = Object.hasOwn(i.file.drafts, section.id) ? i.file.drafts[section.id] : undefined;
    this.#builtAt = (Object.hasOwn(i.openDrafts, section.id) ? last?.before : last?.at) ?? null;
  }

  file(): InterviewBuild {
    if (this.level === "c1") this.#ownSystem();
    const cards = this.section.cards.filter((c) => c.state === "answered" && c.answer !== undefined && writesDraft(c.id, c.answer.choice));
    const order = new Map(this.section.cards.map((c, n) => [c.id, n]));
    const at = (card: string) => order.get(card) ?? -1;
    for (const c of cards) this.#objects(c, c.answer!);
    // Key code last: which folders a thing has is known only once every card has given it its own.
    const givesCode = (c: InterviewCard): boolean => familyOf(c.id)!.family.key === "c3:~files" || standingOf(c.id)?.becomes.kind === "key-code";
    for (const c of [...cards.filter((x) => !givesCode(x)), ...cards.filter(givesCode)]) this.#values(c, c.answer!);
    for (const c of cards) this.#linesOf(c, c.answer!);
    for (const w of [...this.#wanted].sort((a, b) => at(a.card.id) - at(b.card.id))) this.#line(w);

    const things = [...this.#things.values()].sort((a, b) => IMPORT_OBJECT_TYPES.indexOf(a.type) - IMPORT_OBJECT_TYPES.indexOf(b.type) || cmp(a.id, b.id));
    const lines = [...this.#lines].sort((a, b) => cmp(a.source, b.source) || cmp(a.target, b.target) || cmp(a.description, b.description));
    const seeds = new Map<string, ReviewSeed>();
    things.forEach((t, n) => seeds.set(pointer("/objects", n), t.basis.seed(this.builder)));
    lines.forEach((l, n) => seeds.set(pointer("/relationships", n), l.basis.seed(this.builder)));
    const from = new Map<string, string[]>();
    const cite = (at: string, key: string, cards: readonly (string[] | undefined)[]): void => cards.forEach((c, k) => c && from.set(pointer(pointer(at, key), k), c));
    things.forEach((t, n) => cite(pointer("/objects", n), "keyCode", (t.fields.keyCode ?? []).map((x) => t.pinned.get(pinKey(x))))); // prettier-ignore
    for (const [list, all] of Object.entries({ "/objects": things, "/relationships": lines })) all.forEach((x, n) => cite(pointer(list, n), "evidence", x.basis.evidenceCards()));
    return {
      file: {
        schemaVersion: IMPORT_SCHEMA_VERSION,
        level: this.level,
        source: { kind: "hand" },
        objects: things.map((t) => objectEntry(t, this.i.intake.services)),
        relationships: lines.map(lineEntry),
      },
      seeds,
      from,
      replace: this.#replace,
      made: Object.fromEntries([...this.#made].sort(([a], [b]) => cmp(a, b))),
      idle: this.#idle,
      held: this.#held.sort((a, b) => at(a.card) - at(b.card)),
      undone: this.#undone,
      settled: this.#settled(),
    };
  }

  #settled(): Set<string> {
    const ends = this.section.cards.flatMap((c) => {
      const line = c.state === "answered" && c.answer?.choice !== DONT_KNOW && familyOf(c.id)?.family.key === "c3:line" ? this.#proposal(c).line : undefined;
      const [a, b] = line ? [this.#idOf(line.from), this.#idOf(line.to)] : [null, null];
      return a !== null && b !== null ? [`${a}\u0000${b}`, `${b}\u0000${a}`] : [];
    });
    return new Set(ends);
  }

  // ---- what the other parts ask

  #hold(card: string, why: string): null {
    if (!this.#held.some((h) => h.card === card && h.why === why)) this.#held.push({ card, why });
    return null;
  }

  #proposal(c: InterviewCard): CardProposal {
    return this.plan.proposals.get(c.id) ?? NO_PROPOSAL;
  }

  #nameOf(id: string): string {
    return this.#things.get(id)?.name ?? this.#main.get(id)?.name ?? id;
  }

  #parentOf(id: string): string | null {
    return this.#things.get(id)?.parent ?? this.#main.get(id)?.parent ?? null;
  }

  /** The ID an `EndRef` or an option stands for, or null: neither approved in this file nor on main. */
  #idOf(ref: string): string | null {
    if (ref === "own") return this.#own;
    if (ref.startsWith("el:")) {
      const id = ref.slice(3);
      return this.#things.has(id) || this.#main.has(id) ? id : null;
    }
    if (!ref.startsWith("card:")) return null;
    const card = ref.slice(5);
    if (saidNo(this.i.file, card)) return null;
    const here = this.#made.get(card);
    if (here !== undefined) return here;
    const c = this.#cards.get(card);
    // A card about a line that is on main has the thing at its other end in `made` alone: the system somebody typed as a caller.
    for (const id of [c?.state === "inModel" ? c.modelId : undefined, this.i.file.made[card]]) if (id !== undefined && this.#main.has(id)) return id;
    // A thing dp found is still open, and a person typed its name in a row: the page shows the two as one, and the row makes it.
    // Not the code in the top folder: dp proposes the system's name for it, which says nothing of what it is.
    const o = c && c.state !== "answered" && !isTop(card) ? this.#proposal(c).object : undefined;
    return (o && this.#rowNamed.get(nameKey(o.type, o.name))) ?? null;
  }

  /** The words for something that is not there, to begin a sentence with. */
  #refName(ref: string): string {
    if (ref === "own") return this.plan.own.name || "The system";
    const id = ref.slice(ref.indexOf(":") + 1);
    if (!ref.startsWith("card:")) return this.#nameOf(id);
    const parts = familyOf(id)?.parts ?? {};
    const by = this.#cards.get(rowCard(id) ?? "");
    const typed = by?.answer && typedThings(by.id, by.answer).find((t) => t.key === id)?.name;
    // The name dp proposes for the code in the top folder is that of the system, and would read as the system here.
    const name = typed ?? rowIn(id) ?? this.#cards.get(id)?.name ?? (isTop(id) ? undefined : (this.plan.proposals.get(id)?.object?.name ?? parts.system ?? parts.folder ?? parts.key ?? parts.slug));
    if (name !== undefined) return name;
    const words = thingWords(id);
    return words.charAt(0).toUpperCase() + words.slice(1);
  }

  #idOrHold(ref: string, card: string): string | null {
    return this.#idOf(ref) ?? this.#hold(card, fill(TEXTS.held, { name: this.#refName(ref) || "What was picked" }));
  }

  #replaces(id: string, field: string): void {
    this.#replace.set(id, (this.#replace.get(id) ?? new Set()).add(field));
  }

  // ---- what reached main before

  /** The answer had its build: what it says and main has not is what a person changed since. */
  #built(s: Source): boolean {
    return this.#builtAt !== null && s.answer !== undefined && s.answer.at <= this.#builtAt;
  }

  #undo(card: string, note: string): null {
    if (!this.#undone.has(card)) this.#undone.set(card, note);
    return null;
  }

  /** Whether an import put this value on main, a list: each of its entries. */
  #reached(id: string, field: string, value: LedgerValue): boolean {
    const was = this.#ledger.elements[id]?.[field];
    if (was === undefined || isEmptyValue(value)) return false;
    if (!Array.isArray(value)) return was === value;
    return Array.isArray(was) && value.every((v) => (field === "codePaths" ? pathsCover(was, v) : was.some((w) => (field === "keyCode" ? w === v : sameText(w, v)))));
  }

  /** The ID an end has, or had while it was on main. */
  #onceAt(ref: string): string {
    const card = ref.startsWith("card:") ? ref.slice(5) : "";
    return this.#idOf(ref) ?? (Object.hasOwn(this.i.file.made, card) ? this.i.file.made[card]! : ref.replace(/^el:/, ""));
  }

  /** The IDs of the lines with these words that an import drew on main: the ID of a line is made of its ends. */
  #drawn(source: string, target: string, label: string): string[] {
    return Object.entries(this.#ledger.relationships).flatMap(([id, r]) => (r.description === label && numberedFrom(id, `${source}--${target}`) ? [id] : []));
  }

  // ---- things

  #typeOf(id: string): ImportObjectType {
    return this.#things.get(id)?.type ?? IMPORT_OBJECT_TYPES.find((t) => KIND_OF[t] === this.#main.get(id)!.kind)!;
  }

  /** The entry of something on main, or the one this file has of it already. */
  #entryOf(id: string): Thing {
    const there = this.#things.get(id);
    if (there) return there;
    const main = this.#main.get(id)!;
    const t: Thing = { id, type: this.#typeOf(id), name: main.name, parent: main.parent, main, fields: {}, basis: new Basis(), pinned: new Map() };
    this.#things.set(id, t);
    return t;
  }

  /** The object a card or a row names: the thing of that name where there is one, else a new one. null: held, or without a name. */
  #thing(n: Named, source: Source): string | null {
    const name = squash(n.name).slice(0, NAME_CHARS);
    if (!name) return null;
    const parent = n.type === "container" ? this.#idOrHold("own", source.card) : n.type === "component" ? this.section.container!.id : null;
    if (n.type === "container" && parent === null) return null;
    const key = nameKey(parent ?? "", name);
    const was = this.#madeBefore(n.key);
    const there = this.#madeOnMain(was, n.type) ?? this.#names.get(key);
    let t: Thing;
    let says = true;
    if (there !== undefined) {
      if (this.#typeOf(there) !== n.type) return this.#hold(source.card, fill(TEXTS.nameTaken, { name }));
      t = this.#entryOf(there);
      says = this.#fillEmpty(t, n.fields, source) || !t.main;
    } else {
      if (was !== undefined && this.#ledger.elements[was] && !this.#main.has(was) && this.#built(source)) return this.#undo(source.card, fill(TEXTS.goneThing, { name }));
      const id = was !== undefined && !this.#ids.has(was) ? was : this.#newId(n.base || name);
      this.#ids.add(id);
      this.#names.set(key, id);
      t = { id, type: n.type, name, parent, main: null, fields: { ...n.fields }, basis: new Basis(), pinned: new Map() };
      this.#things.set(id, t);
    }
    if (says) t.basis.add(source);
    else this.#idle.add(source.card);
    this.#made.set(n.key, t.id);
    return t.id;
  }

  /**
   * An ID nothing has. The slug of a name in another alphabet says nothing ("element"), so there an ID that any answer was given
   * before is passed over too: with the first thing gone from main, two answers would else be taken for one thing.
   */
  #newId(base: string): string {
    const given = idFrom(nameSlug(base)) === nameSlug(base) ? [] : Object.values(this.i.file.made);
    return unique(idFrom(base), new Set([...this.#ids, ...given]));
  }

  /** The ID an earlier build gave to a key of `made`. A package that every scan knows since a person said so was answered on its own card then. */
  #madeBefore(key: string): string | undefined {
    const { made, answers } = this.i.file;
    if (Object.hasOwn(made, key)) return made[key];
    const system = key.startsWith("c1:system:") ? key.slice("c1:system:".length) : null;
    const card = system === null ? undefined : Object.keys(answers).find((id) => id.startsWith("c1:dep:") && answers[id]!.values?.name === system && Object.hasOwn(made, id));
    return card === undefined ? undefined : made[card];
  }

  /** What an earlier build made of this answer, when it reached main: that thing, whatever it is called and wherever it stands now. */
  #madeOnMain(id: string | undefined, type: ImportObjectType): string | undefined {
    return id !== undefined && this.#main.get(id)?.kind === KIND_OF[type] ? id : undefined;
  }

  /**
   * A second card with the name of a thing: it only adds what the thing has not. On main nothing of it is in `replace`, since the
   * person did not see main's value; of a thing made here, the folders and the key code of both count. Our own system takes
   * nothing: a service that has its name says nothing about it. What an import wrote before and main has not any more, a person
   * emptied: that stays, unless they answered again. Returns whether it added something.
   */
  #fillEmpty(t: Thing, given: Fields, source: Source): boolean {
    if (t.id === this.#own) return false;
    const was = JSON.stringify(t.fields);
    const f = notCatalogs(t.main, given);
    if (t.main)
      for (const k of ["description", "owner", "archType", "technologies", "codePaths", "keyCode"] as const) {
        if (!f[k]?.length || t.main[k].length || isEmptyValue(this.#ledger.elements[t.id]?.[k])) continue;
        if (this.#built(source)) delete f[k];
        else this.#replaces(t.id, k);
      }
    const empty = (k: "description" | "owner" | "archType" | "technologies") => !t.fields[k]?.length && !t.main?.[k].length;
    if (f.description && empty("description")) t.fields.description = f.description;
    if (f.owner && empty("owner")) t.fields.owner = f.owner;
    if (f.archType && empty("archType")) t.fields.archType = f.archType;
    if (f.technologies?.length && empty("technologies")) t.fields.technologies = f.technologies;
    if (f.codePaths?.length && !t.main?.codePaths.length) t.fields.codePaths = withPaths(t.fields.codePaths ?? [], f.codePaths);
    if (f.keyCode?.length && !t.main?.keyCode.length) t.fields.keyCode = withKeyCode(t.fields.keyCode ?? [], f.keyCode);
    return JSON.stringify(t.fields) !== was;
  }

  /**
   * What a card says of a thing that is there: a text replaces, a list grows. For one on main these are the answered fields. Key
   * code that does not all fit is held whole: which of it matters most, only the person knows.
   */
  #put(ref: string, given: Fields, source: Source): void {
    // Gone with its thing, which has a card that says so. It comes back with the thing.
    if (this.#idOf(ref) === null && this.#built(source) && this.#ledger.elements[this.#onceAt(ref)]) return;
    const id = this.#idOrHold(ref, source.card);
    if (id === null) return;
    const t = this.#entryOf(id);
    const f = notCatalogs(t.main, given);
    if (t.main && saysAlready(t.main, f)) return void this.#idle.add(source.card);
    const now = <K extends (typeof LISTS)[number]>(k: K) => t.fields[k] ?? t.main?.[k] ?? [];
    const next: Fields = {
      ...(f.description ? { description: f.description } : {}),
      ...(f.owner ? { owner: f.owner } : {}),
      ...(f.technologies?.length ? { technologies: withTechnologies(now("technologies") as string[], f.technologies) } : {}),
      ...(f.codePaths?.length ? { codePaths: withPaths(now("codePaths") as string[], f.codePaths) } : {}),
      ...(f.keyCode?.length ? { keyCode: withKeyCode(now("keyCode") as KeyCodeEntry[], f.keyCode) } : {}),
    };
    // A list that gained nothing is what the thing has already.
    for (const k of LISTS) if (next[k] && next[k].length === now(k).length) delete next[k];
    if (t.main && this.#built(source))
      for (const k of ["description", "owner", ...LISTS] as const) {
        const value = k === "keyCode" ? keyCodeField(f.keyCode ?? []) : (f[k] ?? "");
        if (!next[k] || JSON.stringify(next[k]) === JSON.stringify(t.main[k]) || !this.#reached(id, k, value)) continue;
        this.#undo(source.card, fill(TEXTS.goneValue, { name: t.name }));
        delete next[k];
      }
    if (next.keyCode && next.keyCode.length > KEY_CODE_MAX) {
      const n = now("keyCode").length;
      this.#hold(source.card, fill(TEXTS.keyCodeFull, { name: t.name, max: KEY_CODE_MAX, n, more: next.keyCode.length - n }));
      return;
    }
    for (const x of f.keyCode ?? []) t.pinned.set(pinKey(x), [...(t.pinned.get(pinKey(x)) ?? []), source.card]);
    Object.assign(t.fields, next);
    if (t.main) for (const k of Object.keys(next)) this.#replaces(id, k);
    t.basis.add(source);
  }

  // ---- the own system (C1)

  #ownSystem(): void {
    const { intake, file } = this.i;
    const about = (key: string, text: string): Source => {
      const card = `about:${key}`;
      const answer = file.answers[card];
      // The name, the purpose and the owner are texts of the intake: a person typed them, unless dp or the repository offered them.
      const taken = Object.hasOwn(answer?.taken ?? {}, key) || (key === "name" && !sameText(intake.system.name, text));
      return { card, answer, ...(taken ? { evidence: this.#offered(card, key, text) } : { typed: [text] }) };
    };
    const owner = ownerLine(intake.ownership);
    const purpose = intake.system.purpose.trim();
    if (this.#own !== null) {
      const main = this.#main.get(this.#own);
      // On main it gets what it has not: a text a person took off it after it was there stays off.
      const give = (key: string, field: "description" | "owner", text: string): void => {
        const said = about(key, text);
        if (
          !main ||
          (main.linked && CATALOG_FIELDS.has(field)) ||
          main[field].trim() ||
          !text ||
          file.answers[`about:${key}`]?.choice !== "set" ||
          (this.#built(said) && this.#reached(main.id, field, text))
        )
          return;
        const t = this.#entryOf(main.id);
        t.fields[field] = text;
        if (!isEmptyValue(this.#ledger.elements[main.id]?.[field])) this.#replaces(main.id, field);
        t.basis.add(said);
      };
      give("purpose", "description", purpose);
      give("owner", "owner", owner);
      return;
    }
    const name = squash(this.plan.own.name).slice(0, NAME_CHARS);
    if (!name) return;
    const key = nameKey("", name);
    const was = file.made["about:name"];
    const there = this.#madeOnMain(was, "system");
    if (there !== undefined) {
      this.#own = there;
      return;
    }
    // Something on main with this name is not ours, or it would be the own system: an outside system, or a person.
    if (this.#names.has(key)) {
      this.#hold("about:name", fill(TEXTS.nameTaken, { name }));
      return;
    }
    const id = was !== undefined && !this.#ids.has(was) ? was : this.#newId(name);
    const t: Thing = {
      id,
      type: "system",
      name,
      parent: null,
      main: null,
      fields: { ...(purpose ? { description: purpose } : {}), ...(owner ? { owner } : {}) },
      basis: new Basis(),
      pinned: new Map(),
    };
    t.basis.add(about("name", name));
    if (purpose) t.basis.add(about("purpose", purpose));
    if (owner) t.basis.add(about("owner", owner));
    this.#ids.add(id);
    this.#names.set(key, id);
    this.#things.set(id, t);
    this.#made.set("about:name", id);
    this.#own = id;
  }

  /** The file a taken text stands in. Without lines: a paragraph can stand on several. */
  #offered(card: string, key: string, text: string): ImportEvidence[] {
    const c = this.#cards.get(card);
    const f = c && fieldsOf(c).find((x) => x.key === key);
    const offer = f?.kind === "text" ? f.offers?.find((o) => o.path !== undefined && sameText(o.text, text)) : undefined;
    if (offer) return [{ kind: "file", path: offer.path!, text: offer.text.slice(0, MAX_EVIDENCE_TEXT) }];
    return (this.plan.proposals.get(card)?.evidence ?? []).filter((e) => e.kind === "file" && e.text !== undefined && sameText(e.text, text));
  }

  // ---- pass 1: the objects

  #objects(c: InterviewCard, a: InterviewAnswer): void {
    const ref = familyOf(c.id)!;
    const p = this.#proposal(c);
    const o = p.object;
    const source = (...typed: string[]): Source => ({ card: c.id, answer: a, evidence: p.evidence, typed });
    /** What a card says of the one thing it is about. */
    const one = (type: ImportObjectType, more: Fields = {}): string | null => {
      const given = textOf(c, "name");
      const technologies = [...(asks(c, "technology") ? splitTech(textOf(c, "technology")) : (o?.technologies ?? [])), ...splitTech(textOf(c, "provider"))];
      const fields: Fields = {
        ...(o?.external ? { external: true } : {}),
        description: textOf(c, "description") || undefined,
        technologies: withTechnologies([], technologies),
        archType: o?.archType,
        codePaths: o?.codePaths,
        ...more,
      };
      // Another name for something dp has a name for says what to call it, not that it is there.
      const typed = typedIn(a, ...(o?.name ? [] : ["name"]), "description", "technology", "provider", ...(type === "person" ? ["label"] : []));
      return this.#thing({ key: c.id, type, name: given || (o?.name ?? ""), base: p.base, fields }, source(...typed));
    };

    switch (ref.family.key) {
      case "c1:system":
        one("system");
        return;
      case "c1:host":
      case "c1:var":
      case "c1:dep":
        // A service of a kind dp knows looks like the others of that kind.
        one("system", a.choice === "system" ? { external: true, archType: archTypeOf(textOf(c, "category")) } : { external: undefined });
        return;
      case "c1:webhook": {
        const who = textOf(c, "who");
        const typed = who.startsWith("new:") ? who.slice(4) : null;
        const said = source(...(typed === null ? [] : [typed]), ...typedIn(a, "label"));
        const id = typed === null ? null : this.#thing({ key: c.id, type: "system", name: typed, fields: { external: true } }, said);
        if (typed !== null && id === null) return;
        this.#wanted.push({ card: c, from: id === null ? who : `el:${id}`, to: "own", label: textOf(c, "label"), source: said });
        return;
      }
      case "c1:callers":
        for (const { t, id, source: said } of this.#typed(c, a)) this.#wanted.push({ card: c, from: `el:${id}`, to: "own", label: cell(t.row, "what"), source: said });
        return;
      case "c1:person": {
        const id = one("person");
        if (id !== null) this.#wanted.push({ card: c, from: `el:${id}`, to: "own", label: textOf(c, "label"), source: source(...typedIn(a, "label")) });
        return;
      }
      case "c2:part":
      case "c2:from":
        one("container");
        return;
      case "c2:folder":
        if (a.choice === "own") one("container");
        return;
      case "c2:root":
        if (a.choice === "several") this.#typed(c, a);
        else one("container", a.choice === "library" ? { archType: "box" } : {});
        return;
      case "c3:part":
        if (a.choice !== "part") one("component");
        return;
      case "c3:layers":
        if (a.choice === "one") one("component");
        else this.#typed(c, a);
        return;
      case "bmo:object":
        if (o) one(o.type);
        return;
      case "standing":
        this.#standingObjects(c, a, standingOf(c.id)!);
    }
  }

  /** Makes what the rows of an answer name. Left out: a row that is held. */
  #typed(c: InterviewCard, a: InterviewAnswer): { t: TypedThing; id: string; source: Source }[] {
    return typedThings(c.id, a).flatMap((t) => {
      const source: Source = { card: c.id, answer: a, evidence: this.#proposal(c).evidence, typed: [rowText(t.row)] };
      if (t.clash) {
        this.#hold(c.id, fill(TEXTS.nameTaken, { name: t.name }));
        return [];
      }
      const fields: Fields = {
        ...(t.external ? { external: true } : {}),
        description: t.description || undefined,
        technologies: t.technologies,
        archType: t.archType || undefined,
        codePaths: t.codePaths,
      };
      const id = this.#thing({ key: t.key, type: t.type, name: t.name, fields }, source);
      if (id === null) return [];
      this.#rowNamed.set(nameKey(t.type, t.name), id);
      return [{ t, id, source }];
    });
  }

  #standingObjects(c: InterviewCard, a: InterviewAnswer, q: StandingQuestion): void {
    const b = q.becomes;
    if (b.kind === "files") return this.#files(c, a);
    if (b.kind === "layer") return void this.#typed(c, a);
    if (b.kind !== "objects") return;
    for (const { t, id, source } of this.#typed(c, a)) {
      const row = (key: string): string => cell(t.row, key);
      if (!b.line) continue;
      // The own end: our system, the part picked in `by` (none: no line), or the container of the section.
      const end = this.level === "c1" ? "own" : this.level === "c2" ? row("by") : `el:${this.section.container?.id ?? ""}`;
      if (!end) continue;
      const way = b.line === "way" ? row("way") : b.line;
      // `reads`: the line always leaves the container; reading or writing is in its label.
      const label = row("what") || (b.label ?? (b.line !== "way" ? READ_LABELS[row("way")] : undefined) ?? STORE_LABELS[row("kind")] ?? "");
      if (way !== "in") this.#wanted.push({ card: c, from: end, to: `el:${id}`, label, source });
      if (way !== "out") this.#wanted.push({ card: c, from: `el:${id}`, to: end, label, source });
    }
  }

  /** A component for each ticked file. Its place in `made` is the file's, since its name depends on what else is ticked. */
  #files(c: InterviewCard, a: InterviewAnswer): void {
    const container = this.#main.get(this.section.container?.id ?? "");
    const components = this.i.model.elements.filter((e) => e.kind === "component" && e.parent === container?.id).sort((x, y) => cmp(x.id, y.id));
    for (const [f, name] of fileTitles(ticksOf(c, "files"), container, components))
      this.#thing({ key: fileKey(c.id, f), type: "component", name, fields: { codePaths: [f], technologies: languagesOf(f) } }, { card: c.id, answer: a, evidence: [{ kind: "file", path: f }] });
  }

  // ---- pass 2: values of something that is there, or made above

  #values(c: InterviewCard, a: InterviewAnswer): void {
    const { family, parts } = familyOf(c.id)!;
    const p = this.#proposal(c);
    const source = (evidence: readonly ImportEvidence[], ...typed: string[]): Source => ({ card: c.id, answer: a, evidence, typed });
    const on = parts.object === undefined ? "" : parts.object.startsWith("el:") ? parts.object : `card:${parts.object}`;
    switch (family.key) {
      case "~owner":
        // Another owner than the one CODEOWNERS names: the file says nothing for it.
        if (a.choice === "yes") this.#put(on, { owner: p.owner }, source(p.evidence));
        else this.#put(on, { owner: textOf(c, "owner") }, source([], ...typedIn(a, "owner")));
        return;
      case "~about": {
        const taken = ["description", "technology"].filter((k) => Object.hasOwn(a.taken ?? {}, k));
        const evidence = taken.flatMap((k) => this.#offered(c.id, k, textOf(c, k)));
        // It asks for what is empty. A part that got the name of one on main is that one, and what it says there was not on the page.
        const main = this.#main.get(this.#idOf(on) ?? "");
        const said = { description: main?.description.trim() ? "" : textOf(c, "description"), technologies: main?.technologies.length ? [] : splitTech(textOf(c, "technology")) };
        this.#put(on, said, source(evidence, ...typedIn(a, "description", "technology")));
        return;
      }
      case "c3:~files":
        this.#keyCode(on, c, a);
        return;
      case "c2:folder":
      case "c3:part": {
        if (a.choice !== "part") return;
        const paths = p.object?.codePaths ?? [parts.folder!];
        // A piece of the part it lies in: that one has the folder with its own, now or once it is made.
        if (p.on && this.#hasCode(p.on, paths)) return;
        this.#put(p.on ?? textOf(c, "which"), { codePaths: paths }, source(p.evidence));
        return;
      }
      case "standing": {
        const { kind } = standingOf(c.id)!.becomes;
        const container = `el:${this.section.container?.id ?? ""}`;
        if (kind === "key-code") this.#keyCode(container, c, a);
        if (kind === "technology") this.#put(container, { technologies: splitTech(textOf(c, "technology")) }, source([], ...typedIn(a, "technology")));
      }
    }
  }

  /** The key code of a thing. A folder can go to another part after the files in it were picked: then the question is asked again. */
  #keyCode(ref: string, c: InterviewCard, a: InterviewAnswer): void {
    const code = keyCodeIn(c);
    const id = this.#idOf(ref);
    const main = id === null ? undefined : this.#main.get(id);
    const has = id === null ? [] : (this.#things.get(id)?.fields.codePaths ?? main?.codePaths ?? []);
    const out = has.length ? code.find((x) => !pathsCover(has, x.path) && !main?.keyCode.some((k) => k.path === x.path && k.name === x.name)) : undefined;
    if (out) return void this.#undo(c.id, fill(TEXTS.outsideCode, { path: out.path, name: this.#nameOf(id!) }));
    this.#put(ref, { keyCode: code }, { card: c.id, answer: a, evidence: keyCodeEvidence(code) });
  }

  /** Whether a thing covers these paths, also one that is not there yet: it takes its whole folder. */
  #hasCode(ref: string, paths: readonly string[]): boolean {
    const id = this.#idOf(ref);
    if (id === null) return true;
    const has = [...(this.#things.get(id)?.fields.codePaths ?? []), ...(this.#main.get(id)?.codePaths ?? [])];
    return paths.every((x) => pathsCover(has, x));
  }

  /** What the container of the section does with the one end of a line, or that with the container, on main or in this file: its part does the same. */
  #labelOf(from: string, to: string): string | undefined {
    const container = this.section.container?.id;
    const [a, b] = [this.#idOf(from), this.#idOf(to)];
    if (!container || a === null || b === null) return undefined;
    const said = (source: string, target: string): string | undefined => {
      const says = (label: string): boolean => label.trim() !== "" && !isUses(label);
      const main = this.i.model.relationships.find((r) => r.source === source && r.target === target && says(r.description))?.description;
      return main ?? this.#wanted.find((w) => w.from === `el:${source}` && w.to === `el:${target}` && says(w.label))?.label;
    };
    return (said(container, b) ?? said(a, container))?.trim();
  }

  /**
   * The words of a row that says none. The line that main has between the two keeps its own, and so does what an earlier draft wrote
   * for the row: other words for the container's own line since are no second line to its part.
   */
  #labelOfRow(from: string, to: string, otherwise: string, source: Source): string {
    const now = this.#labelOf(from, to) || otherwise;
    const [a, b] = [this.#idOf(from), this.#idOf(to)];
    const there = this.i.model.relationships.filter((r) => r.source === a && r.target === b && r.description.trim() && !isUses(r.description)).map((r) => r.description.trim());
    if (there.length) return there.includes(now) ? now : there[0]!;
    if (!this.#built(source)) return now;
    const between = `${this.#onceAt(from)}--${this.#onceAt(to)}`;
    const given = Object.entries(this.#ledger.relationships).flatMap(([id, r]) => (typeof r.description === "string" && numberedFrom(id, between) ? [r.description] : []));
    return given.length && !given.includes(now) ? given[0]! : now;
  }

  // ---- pass 3: the lines

  #linesOf(c: InterviewCard, a: InterviewAnswer): void {
    const { family, parts } = familyOf(c.id)!;
    const p = this.#proposal(c);
    const source: Source = { card: c.id, answer: a, evidence: p.evidence, typed: typedIn(a, "label", "back", "protocol") };
    const label = textOf(c, "label");
    switch (family.key) {
      case "c1:~line": {
        const other = `card:${parts.object!}`;
        const way = textOf(c, "way");
        const technologies = [textOf(c, "protocol")].filter(Boolean);
        if (way !== "in") this.#wanted.push({ card: c, from: "own", to: other, label, technologies, source });
        if (way === "in" || way === "both") this.#wanted.push({ card: c, from: other, to: "own", label, technologies, source });
        this.#otherSide(other, textOf(c, "owner"), { card: c.id, answer: a });
        return;
      }
      case "c2:line":
      case "c3:line": {
        if (!p.line) return;
        const [from, to] = a.choice === "turn" ? [p.line.to, p.line.from] : [p.line.from, p.line.to];
        this.#wanted.push({ card: c, from, to, label, technologies: p.line.technologies, source });
        return;
      }
      case "bmo:line":
        if (p.line)
          this.#wanted.push({
            card: c,
            from: p.line.from,
            to: p.line.to,
            label,
            technologies: splitTech(textOf(c, "technology")),
            source: { ...source, typed: typedIn(a, "label", "technology") },
          });
        return;
      case "c2:uses":
        for (const part of ticksOf(c, "parts")) this.#wanted.push({ card: c, from: `el:${parts.person!}`, to: part, label, source });
        return;
      case "c2:touch": {
        const system = `el:${parts.element!}`;
        const back = textOf(c, "back");
        for (const part of ticksOf(c, "parts")) {
          const [from, to] = p.line?.from === system ? [system, part] : [part, system];
          this.#wanted.push({ card: c, from, to, label, source });
          if (back) this.#wanted.push({ card: c, from: to, to: from, label: back, source });
        }
        return;
      }
      case "~label":
        this.#relabel(parts.relationship!, label, source);
        return;
      case "standing": {
        const b = standingOf(c.id)!.becomes;
        if (b.kind !== "lines") return;
        for (const row of rowsOf(a.values)) {
          const [from, to, what] = [cell(row, "from"), cell(row, "to"), cell(row, "what")];
          const said: Source = { card: c.id, answer: a, typed: [what] };
          this.#wanted.push({ card: c, from, to, label: what || this.#labelOfRow(from, to, b.label ?? "", said), source: said });
        }
      }
    }
  }

  /** Who owns the other side of a line to outside: only of something this file makes, since on main a person set it. */
  #otherSide(ref: string, owner: string, source: Source): void {
    const id = this.#idOf(ref);
    const t = id === null || id === this.#own ? undefined : this.#things.get(id);
    if (!t || t.main || !owner) return;
    const external = owner === "vendor" ? (true as const) : undefined;
    const team = owner === "ours" ? ownerLine(this.i.intake.ownership) || t.fields.owner : t.fields.owner;
    if (t.fields.external === external && t.fields.owner === team) return;
    t.fields.external = external;
    t.fields.owner = team;
    t.basis.add({ card: source.card, answer: source.answer && { ...source.answer, note: "" } });
  }

  /** The label, or null with the reason: a line has to say something. */
  #label(label: string, card: string): string | null {
    if (!label.trim()) return this.#hold(card, TEXTS.noLabel);
    return isUses(label) ? this.#hold(card, TEXTS.notUses) : label.trim();
  }

  /** Whether the card that made the thing at an end asks about it again: that one says that the thing is gone. */
  #askedAgain(ref: string): boolean {
    const again = (card: string): boolean => this.#cards.get(card)?.state === "changed";
    return ref.startsWith("card:") ? again(ref.slice(5)) : Object.entries(this.i.file.made).some(([card, id]) => `el:${id}` === ref && again(card));
  }

  #line(w: Wanted): void {
    const gone = [w.from, w.to].filter((x) => this.#idOf(x) === null);
    // Gone with the thing it went to. A line of dp's has no card without that one; the card of a line of BMO's stays, and has to say so.
    const quiet = familyOf(w.card.id)!.family.key !== "bmo:line" || gone.every((x) => this.#askedAgain(x));
    if (quiet && gone.length && this.#built(w.source) && this.#drawn(this.#onceAt(w.from), this.#onceAt(w.to), w.label.trim()).length) return;
    const source = this.#idOrHold(w.from, w.card.id);
    const target = source === null ? null : this.#idOrHold(w.to, w.card.id);
    if (source === null || target === null) return;
    if (this.#within(source, target) || this.#within(target, source)) {
      this.#hold(w.card.id, fill(TEXTS.sameEnds, { a: this.#nameOf(source), b: this.#nameOf(target) }));
      return;
    }
    if ([source, target].every((x) => x !== this.#own && this.#typeOf(x) === "system")) {
      this.#hold(w.card.id, fill(TEXTS.bothOutside, { a: this.#nameOf(source), b: this.#nameOf(target) }));
      return;
    }
    const description = this.#label(w.label, w.card.id);
    if (description === null) return;
    const key = `${source}\u0000${target}\u0000${description}`;
    // A line of something that is made here again comes with it.
    if (!this.#relAt.has(key) && this.#main.has(source) && this.#main.has(target)) {
      const drawn = this.#drawn(source, target, description);
      const joins = (r: InterviewRel | undefined): boolean => r?.source === source && r.target === target;
      // With another label it is that line still, also when the answer was saved again since, with one row more.
      if (drawn.some((id) => joins(this.#rels.get(id)))) return;
      if (drawn.length && this.#built(w.source)) {
        if (!this.i.model.relationships.some(joins)) this.#undo(w.card.id, fill(TEXTS.goneLine, { a: this.#nameOf(source), b: this.#nameOf(target) }));
        return;
      }
    }
    let line = this.#lineAt.get(key);
    if (!line) {
      line = { source, target, description, technologies: [], main: this.#relAt.get(key) ?? null, basis: new Basis() };
      this.#lines.push(line);
      this.#lineAt.set(key, line);
    }
    const says = line.technologies.length;
    if (!says && w.technologies?.length && !line.main?.technologies.length) {
      // Main had one from an import and has none any more: a person took it off. Only an answer given since writes it again.
      const tookOff = line.main !== null && !isEmptyValue(this.#ledger.relationships[line.main.id]?.technologies);
      if (!tookOff || !this.#built(w.source)) line.technologies = [...w.technologies];
      if (tookOff && line.technologies.length) this.#replaces(line.main!.id, "technologies");
    }
    if (line.main && line.technologies.length === says) this.#idle.add(w.card.id);
    else line.basis.add(w.source);
  }

  /** `id` is `other`, or somewhere inside it. */
  #within(id: string, other: string): boolean {
    for (let x: string | null = id, n = 0; x !== null && n < 10; x = this.#parentOf(x), n++) if (x === other) return true;
    return false;
  }

  /** The label of a line on main. */
  #relabel(id: string, given: string, source: Source): void {
    const main = this.#rels.get(id);
    const description = main && this.#label(given, source.card);
    if (!main || !description) return;
    if (this.#built(source) && this.#ledger.relationships[id]?.description === description && main.description.trim() !== description) {
      this.#undo(source.card, fill(TEXTS.goneValue, { name: `${this.#nameOf(main.source)} → ${this.#nameOf(main.target)}` }));
      return;
    }
    const key = `${main.source}\u0000${main.target}\u0000${description}`;
    if ((this.#relAt.get(key) ?? main).id !== id || this.#lineAt.has(key)) return void this.#hold(source.card, TEXTS.sameLabel);
    const line: Line = { id, source: main.source, target: main.target, description, technologies: [], main, basis: new Basis() };
    line.basis.add(source);
    this.#lines.push(line);
    this.#lineAt.set(key, line);
    this.#replaces(id, "description");
  }
}

/** The entries of a card's key code field, in the key order of the model. */
function keyCodeIn(c: InterviewCard): KeyCodeEntry[] {
  const v = valueOf(c, "code");
  return Array.isArray(v) ? (v as KeyCodeEntry[]).map(keyCodeEntry) : [];
}
const keyCodeEntry = (x: KeyCodeEntry): KeyCodeEntry => ({ path: x.path, ...(x.name ? { name: x.name } : {}), ...(x.line !== undefined ? { line: x.line } : {}), ...(x.note ? { note: x.note } : {}) });
/** That the file is there, and the name in it, is all that can be checked of key code. */
const keyCodeEvidence = (list: readonly KeyCodeEntry[]): ImportEvidence[] => list.map((x) => ({ kind: "file", path: x.path, ...(x.name ? { text: x.name } : {}) }));

function objectEntry(t: Thing, services: readonly KnownService[]): ImportObject {
  const f = t.fields;
  // Nothing in the code says that a new container is a database: its technology does, wherever a person typed it.
  const archType = f.archType || (t.type === "container" && !t.main ? storeType(f.technologies ?? [], services) : undefined);
  const evidence = t.basis.evidence();
  return {
    id: t.id,
    type: t.type,
    name: t.name,
    ...(f.external && !t.main ? { external: true } : {}),
    ...(t.parent !== null ? { parent: t.parent } : {}),
    ...(f.description ? { description: f.description } : {}),
    ...(f.technologies?.length ? { technologies: f.technologies } : {}),
    ...(archType && !(t.main && archType === "box") ? { archType } : {}),
    ...(f.owner ? { owner: f.owner } : {}),
    ...(f.codePaths?.length ? { codePaths: f.codePaths } : {}),
    ...(f.keyCode?.length ? { keyCode: f.keyCode } : {}),
    ...(evidence.length ? { evidence } : {}),
  };
}

function lineEntry(l: Line): ImportRelationship {
  const evidence = l.basis.evidence();
  return {
    ...(l.id !== undefined ? { id: l.id } : {}),
    source: l.source,
    target: l.target,
    description: l.description,
    ...(l.technologies.length ? { technologies: l.technologies } : {}),
    ...(evidence.length ? { evidence } : {}),
  };
}

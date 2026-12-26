/**
 * What BMO's kept answers say to the cards of the guided import (COD-17, Wave 15b): a proposal for a field of a card dp has, or a card
 * of its own for what only BMO found. Pure: the same input gives the same output, and nothing here approves anything.
 *
 * Each thing and each line of an answer has one place, looked for in this order: the main model, a card dp asks, a row a person typed,
 * a card that waits for another answer. Only what has none of these is something BMO found and dp did not. What waits, and what a
 * person said no to, is held back without a word. What has no place is counted in a note.
 *
 * Every path goes through `openPaths` here, on every read: one that was closed after BMO answered is not shown, nor what stands only there (S8).
 */

import { cleanRel, type CodeSource } from "../core/codeFiles.js";
import { BUILT_IN_DOTS } from "../core/dotPaths.js";
import { cleanPaths, ModelError, pathsCover } from "../core/modelEdits.js";
import { lineBreaksAsSpaces } from "../core/util.js";
import type { Workspace } from "../core/workspace.js";
import { isUses, KIND_OF } from "../import/checks.js";
import { isLeft, laterCards, type BmoFound, type CardProposal, type InterviewInputs, type InterviewObject, type InterviewPlan, type InterviewRel } from "../import/interview.js";
import { rowsOf } from "../import/interviewBank.js";
import type { PlannedCard } from "../import/interviewCards.js";
import {
  bmoIds,
  cardIds,
  choiceOf,
  familyOf,
  fileKey,
  isFromBmo,
  LABEL_CHARS,
  NAME_CHARS,
  nameSlug,
  readBmoId,
  standingOf,
  TECHNOLOGY_CHARS,
  TEXT_CHARS,
  typedThings,
} from "../import/interviewFamilies.js";
import { isFactOpen, openPaths } from "../import/openOnly.js";
import type { Fact } from "../import/scan.js";
import { optionsOf } from "../shared/interviewOptions.js";
import {
  DONT_KNOW,
  type AnalysisCandidate,
  type ImportEvidence,
  type ImportFile,
  type ImportObject,
  type ImportObjectType,
  type ImportRelationship,
  type InterviewAlso,
  type InterviewBmo,
  type InterviewCard,
  type InterviewEnd,
  type InterviewField,
  type InterviewFromBmo,
  type InterviewOption,
  type InterviewSection,
  type InterviewSuggestion,
  type KeyCodeEntry,
} from "../shared/types.js";
import { LevelUnits, resolver, withoutClosedPaths, type UnitSetup } from "./importParts.js";
import type { BmoKept, BmoRunKept } from "./interviewBmo.js";
import { secretIn } from "./redact.js";

export interface SuggestInput {
  /** The plan with nothing of BMO in it. */
  base: InterviewPlan;
  inputs: InterviewInputs;
  kept: BmoKept;
  workspace: Workspace;
  /** sha1 of the bytes of evidence.json now (`BmoRunKept.scan`). */
  scan: string;
  /** The code folder: dp saves no key code whose file is not in it. Without one, or while it cannot be used, nothing is left out for that. */
  code?: Pick<CodeSource, "hasRoot" | "kind">;
}

/** What one answer of BMO's gave: for the message after it was asked. */
export interface Made {
  suggestions: number;
  extras: number;
  /** The cards with something of it. */
  cards: ReadonlySet<string>;
}

export interface Suggested {
  bmo: InterviewBmo;
  /** By section ID: what BMO found, dp did not, and nobody has answered yet (`InterviewInputs.bmo`). */
  found: Record<string, BmoFound[]>;
  /** By the key of the answer (`BmoKept.runs`). */
  made: ReadonlyMap<string, Made>;
}

/** What only BMO found: at most this many cards for a section. The others are counted. */
export const FOUND_MAX = 50;
const CITES_SUGGESTED = 3;
const CITES_FOUND = 8;
/** As many lines of a file as still point to one thing in it. */
const PLACE_LINES = 5;

const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
/** Spaces and letter case make no other text; `taken` in interviewState.ts reads a text the same way. */
const squash = (s: string): string => s.replace(/\s+/g, " ").trim().toLowerCase();
const same = (a: string, b: string): boolean => squash(a) === squash(b);
const oneLine = (s: string): string => lineBreaksAsSpaces(s).trim();
const pair = (from: string, to: string): string => `${from}\u0000${to}`;
/** The code paths of a thing as the cards name a folder: "." is the top. */
const foldersOf = (o: ImportObject): string[] =>
  (o.codePaths ?? []).flatMap((p) => {
    const rel = cleanRel(p);
    return rel === null ? [] : [rel || "."];
  });
const factsOf = (evidence: readonly ImportEvidence[] = []): string[] => evidence.flatMap((e) => (e.kind === "scan" ? [e.fact] : []));

export function suggest(i: SuggestInput): Suggested {
  const all = new Cards(i);
  // The newest answer comes first: where two speak of one field, it is the one that is shown.
  const runs = Object.entries(i.kept.runs).sort(([a, x], [b, y]) => cmp(y.at, x.at) || cmp(a, b));
  for (const [key, stored] of runs) {
    const run = { ...stored, file: all.open(stored.file) };
    if (run.scan !== i.scan) all.old(key);
    if (key === "labels") {
      all.labels(run);
      continue;
    }
    const section = i.base.sections.find((s) => s.id === key);
    if (section) new Level(all, section, run).read();
    // Nobody looks inside this container any more.
    else all.aside(key, run.file.objects.length + run.file.relationships.length);
    all.notTaken(key, run.file);
  }
  return all.result();
}

/** What the page gets when the answers are there and cannot be put on the cards: dp's own questions go on without them. */
export const notShown = ({ kept, scan }: Pick<SuggestInput, "kept" | "scan">, text: string): InterviewBmo => ({ suggestions: [], also: [], runs: runsOf(kept, scan), notes: [{ section: "", text }] });

const runsOf = ({ runs }: BmoKept, now: string): InterviewBmo["runs"] =>
  Object.fromEntries(
    Object.entries(runs)
      .sort(([a], [b]) => cmp(a, b))
      .map(([key, { at, by, model, scan }]) => [key, { at, by, model, old: scan !== now }]),
  );

// ------------------------------------------------------------------ the cards, and what is said to them

interface At {
  card: InterviewCard;
  section: InterviewSection;
  /** Its place among all cards. */
  n: number;
}

/** Who says something, and how sure. */
interface By {
  /** The key of the answer. */
  run: string;
  file: ImportFile;
  unsure: boolean;
  evidence: readonly ImportEvidence[];
}

type FieldOf<K extends InterviewField["kind"]> = Extract<InterviewField, { kind: K }>;
/** Where a field stands: on the card itself, or in a choice. */
interface Spot<K extends InterviewField["kind"]> {
  choice?: string;
  field: FieldOf<K>;
}

/** The field a value goes to: the card's own, that of the choice it is answered with, else that of the first choice that has one. */
function spotOf<K extends InterviewField["kind"]>(card: InterviewCard, key: string, kind: K, choice?: string): Spot<K> | null {
  const is = (f: InterviewField): f is FieldOf<K> => f.key === key && f.kind === kind;
  const own = card.fields.find(is);
  if (own) return { ...(choice === undefined ? {} : { choice }), field: own };
  const answered = card.choices.filter((c) => c.key === card.answer?.choice);
  for (const c of choice === undefined ? [...answered, ...card.choices] : card.choices.filter((x) => x.key === choice)) {
    const field = c.fields?.find(is);
    if (field) return { choice: c.key, field };
  }
  return null;
}

/** Whether a text looks like a secret, once for each text of an answer: the same answer is read on every look at the page. */
const secrets = new WeakMap<ImportFile, Map<string, boolean>>();
function secretsOf(file: ImportFile): Map<string, boolean> {
  let known = secrets.get(file);
  if (!known) secrets.set(file, (known = new Map()));
  return known;
}
function isSecret(file: ImportFile, text: string): boolean {
  const known = secretsOf(file);
  let is = known.get(text);
  if (is === undefined) known.set(text, (is = secretIn(text) !== null));
  return is;
}

class Cards {
  readonly base: InterviewPlan;
  readonly inputs: InterviewInputs;
  readonly workspace: Workspace;
  readonly byId: ReadonlyMap<string, InterviewObject>;
  readonly found: Record<string, BmoFound[]> = {};
  readonly #open: ReturnType<typeof openPaths>;
  /** The facts of the scan. null: the file it stands in is closed now. */
  readonly #facts: ReadonlyMap<string, Fact | null>;
  readonly #cards = new Map<string, At>();
  readonly #lines = new Map<string, InterviewRel[]>();
  readonly #relationships: ReadonlyMap<string, InterviewRel>;
  readonly #taken = new Set<string>();
  readonly #said: { at: number; field: number; option: number; s: InterviewSuggestion }[] = [];
  readonly #also = new Map<string, { at: number; also: InterviewAlso }>();
  readonly #made = new Map<string, { suggestions: number; extras: number; cards: Set<string> }>();
  readonly #aside = new Map<string, number>();
  readonly #more = new Map<string, number>();
  readonly #notes: { section: string; rank: number; text: string }[] = [];
  readonly #kept: BmoKept;
  readonly #scan: string;
  /** False when a file is known not to be in the code folder. */
  readonly #there: (rel: string) => boolean;
  #later: ReturnType<typeof laterCards> | null = null;

  constructor(i: SuggestInput) {
    this.base = i.base;
    this.inputs = i.inputs;
    this.workspace = i.workspace;
    this.#kept = i.kept;
    this.#scan = i.scan;
    const { code } = i;
    this.#there = code?.hasRoot ? (rel) => code.kind(rel) === "file" : () => true;
    this.#open = openPaths(i.inputs.intake, i.inputs.ignore);
    const { elements, relationships } = i.inputs.model;
    this.byId = new Map(elements.map((e) => [e.id, e]));
    this.#relationships = new Map(relationships.map((r) => [r.id, r]));
    for (const r of relationships) this.#lines.set(pair(r.source, r.target), [...this.between(r.source, r.target), r]);
    this.#facts = new Map<string, Fact | null>([
      ...i.inputs.evidence.facts.map((f) => [f.id, null] as const),
      ...i.inputs.open.facts.map((f) => [f.id, isFactOpen(this.#open, f) ? f : null] as const),
    ]);
    let n = 0;
    for (const section of i.base.sections) for (const card of section.cards) this.#cards.set(card.id, { card, section, n: n++ });
  }

  card(id: string): InterviewCard | undefined {
    return this.#cards.get(id)?.card;
  }

  /** The ID on main of what the lists call `ref`: also of what a person typed in a row, which goes on by its row there. */
  onMain(ref: InterviewEnd): string | null {
    if (ref.startsWith("el:")) return ref.slice(3);
    const card = ref.slice(5);
    const { made } = this.inputs.file;
    const id = this.card(card)?.modelId ?? (Object.hasOwn(made, card) ? made[card] : undefined);
    return id !== undefined && this.byId.has(id) ? id : null;
  }

  between(from: string, to: string): readonly InterviewRel[] {
    return this.#lines.get(pair(from, to)) ?? [];
  }

  /** The cards of a section that wait for another answer. Worked out only when something would else be new. */
  later(section: string): readonly PlannedCard[] {
    this.#later ??= laterCards(this.inputs);
    return this.#later.get(section) ?? [];
  }

  // ---- what may be shown

  /** A file as it may be shown now, or null. */
  file(p: string): string | null {
    const rel = cleanRel(p);
    return rel && BUILT_IN_DOTS.file(rel) && this.#open.file(rel) ? rel : null;
  }

  /** A code path as it may be shown now, or null. */
  folder(p: string): string | null {
    try {
      const [rel] = cleanPaths([p]);
      return rel !== undefined && this.#open.folder(rel) ? rel : null;
    } catch (e) {
      if (e instanceof ModelError) return null; // hidden, or outside the code folder
      throw e;
    }
  }

  /** An answer without what is closed now, and without what rests on that alone: the rule of the moment it was stored (`withoutClosedPaths`), for the paths that were closed since. */
  open(stored: ImportFile): ImportFile {
    const fact = (id: string): boolean | undefined => {
      const there = this.#facts.get(id);
      return there === undefined ? undefined : there !== null;
    };
    const { file } = withoutClosedPaths(stored, { file: (rel) => this.file(rel) !== null, folder: (rel) => this.folder(rel || ".") !== null, fact }, (id, x) =>
      "type" in x ? this.byId.get(id)?.kind === KIND_OF[x.type] : this.#relationships.has(id),
    );
    if (file !== stored) secrets.set(file, secretsOf(stored));
    return file;
  }

  /** The code of a new thing, and what BMO points to, as an answer keeps them. */
  shown(file: ImportFile, evidence: readonly ImportEvidence[] = [], codePaths: readonly string[] = []): { codePaths: string[]; cites: NonNullable<InterviewFromBmo["cites"]> } {
    const cites = evidence.flatMap((e): NonNullable<InterviewFromBmo["cites"]> => {
      if (e.kind === "scan") return this.#facts.get(e.fact) ? [e] : [];
      const path = e.kind === "file" ? this.file(e.path) : null;
      return e.kind !== "file" || path === null || (e.text && isSecret(file, e.text)) ? [] : [{ ...e, path }];
    });
    return { codePaths: [...new Set(codePaths.flatMap((p) => this.folder(p) ?? []))], cites: cites.slice(0, CITES_FOUND) };
  }

  /** Who says this. */
  by(run: string, file: ImportFile, { confidence, evidence = [] }: ImportObject | ImportRelationship): By {
    return { run, file, unsure: confidence === "low", evidence };
  }

  /** The places BMO points to that are open: in a file, or where a fact of the scan stands. A folder is no place to look at. */
  #cites(evidence: readonly ImportEvidence[]): InterviewSuggestion["cites"] {
    const out = new Map<string, { path: string; line?: number }>();
    for (const e of evidence) {
      const at = e.kind === "file" ? { path: e.path, line: e.lines?.[0] } : e.kind === "scan" ? this.#facts.get(e.fact) : null;
      const path = !at || ("kind" in at && at.kind === "component-dir") ? null : this.file(at.path);
      if (!at || path === null) continue;
      out.set(pair(path, String(at.line)), { path, ...(at.line === undefined ? {} : { line: at.line }) });
      if (out.size === CITES_SUGGESTED) break;
    }
    return [...out.values()];
  }

  // ---- what is said to a card

  /** The place of a value, for the first that wants it. One that is dropped there had the word all the same. */
  #claim(id: string, spot: { choice?: string }, field: string, option = ""): boolean {
    const key = JSON.stringify([id, spot.choice ?? "", field, option]);
    if (this.#taken.has(key)) return false;
    this.#taken.add(key);
    return true;
  }

  #say(by: By, { card, n }: At, { choice }: { choice?: string }, what: Pick<InterviewSuggestion, "field" | "value">, option = 0): void {
    const at = (fields: readonly InterviewField[] = []): number => fields.findIndex((f) => f.key === what.field) + 1;
    const nth = card.choices.findIndex((c) => c.key === choice);
    // The fields of the card, then choice by choice: the choice itself before its fields.
    const field = choice === undefined ? at(card.fields) : 100 * (nth + 1) + (at(card.choices[nth]?.fields) || at(card.fields));
    const s = { card: card.id, ...(choice === undefined ? {} : { choice }), ...what, ...(by.unsure ? { unsure: true as const } : {}), cites: this.#cites(by.evidence) };
    this.#said.push({ at: n, field, option, s });
    this.#madeBy(by.run, card.id).suggestions++;
  }

  #madeBy(run: string, card: string): { suggestions: number; extras: number } {
    let made = this.#made.get(run);
    if (!made) this.#made.set(run, (made = { suggestions: 0, extras: 0, cards: new Set() }));
    made.cards.add(card);
    return made;
  }

  /** A text for a field of a card. false: the card is not there now, or has no such field. */
  text(by: By, id: string, key: string, value: string | undefined, choice?: string): boolean {
    const at = this.#cards.get(id);
    const spot = at && spotOf(at.card, key, "text", choice);
    if (!at || !spot) return false;
    const text = oneLine(value ?? "");
    if (!text || !this.#claim(id, spot, key)) return true;
    const { card } = at;
    if (card.state === "inModel" || text.length > spot.field.max || ((key === "label" || key === "back") && isUses(text)) || isSecret(by.file, text)) return true;
    const now = [spot.field.value, ...(spot.field.offers ?? []).map((o) => o.text), card.answer?.values?.[key], key === "name" ? card.name : undefined];
    if (!now.some((x) => typeof x === "string" && same(x, text))) this.#say(by, at, spot, { field: key, value: text });
    return true;
  }

  /** An option of a pick, or of a list of ticks, by what it stands for. false: it is not offered, or the card has no such field. */
  tick(by: By, id: string, key: string, is: (option: string) => boolean): boolean {
    const at = this.#cards.get(id);
    const spot = at && (spotOf(at.card, key, "ticks") ?? spotOf(at.card, key, "pick"));
    if (!at || !spot) return false;
    const options: readonly InterviewOption[] = optionsOf(spot.field.options, at.section.lists);
    const n = options.findIndex((o) => is(o.id));
    if (n < 0) return false;
    const option = options[n]!.id;
    // A pick takes one, a list one for each option.
    if (!this.#claim(id, spot, key, spot.field.kind === "ticks" ? option : "") || at.card.state === "inModel") return true;
    const stored = at.card.answer?.values?.[key];
    const has = [spot.field.value ?? [], typeof stored === "string" ? stored : typeof stored === "object" && "yes" in stored ? (stored.yes as string[]) : []].flat();
    if (!has.includes(option)) this.#say(by, at, spot, { field: key, value: { tick: option } }, n);
    return true;
  }

  /** The choice itself. */
  choice(by: By, id: string, choice: string): void {
    const at = this.#cards.get(id);
    if (!at?.card.choices.some((c) => c.key === choice) || !this.#claim(id, { choice }, "")) return;
    if (at.card.state !== "inModel" && at.card.answer?.choice !== choice) this.#say(by, at, { choice }, {});
  }

  /** The files to open first. */
  keyCode(by: By, id: string, code: readonly KeyCodeEntry[]): void {
    const at = this.#cards.get(id);
    const spot = at && spotOf(at.card, "code", "keyCode");
    if (!at || !spot || at.card.state === "inModel") return;
    const value = code
      .flatMap((k) => {
        const path = this.file(k.path);
        return path === null || !pathsCover(spot.field.paths, path) || [k.name, k.note].some((t) => t !== undefined && isSecret(by.file, t)) || !this.#there(path) ? [] : [{ ...k, path }];
      })
      .slice(0, spot.field.max);
    if (!value.length || !this.#claim(id, spot, "code")) return;
    const stored = at.card.answer?.values?.code;
    const listed = (all: readonly KeyCodeEntry[]): string => JSON.stringify(all.map((k) => pair(k.path, k.name ?? "")).sort(cmp));
    if (!Array.isArray(stored) || listed(stored as KeyCodeEntry[]) !== listed(value)) this.#say(by, at, spot, { field: "code", value });
  }

  /** Files BMO counts to the thing of these cards, beyond the code it has (`has`). They go to the first card that is asked. */
  also(ids: readonly string[], has: readonly string[], paths: readonly string[]): void {
    const at = ids.map((id) => this.#cards.get(id)).find((x) => x && x.card.state !== "inModel");
    if (!at || this.#also.has(at.card.id)) return;
    const more = [...new Set(paths.flatMap((p) => this.folder(p) ?? []))].filter((p) => !pathsCover(has, p));
    if (more.length) this.#also.set(at.card.id, { at: at.n, also: { card: at.card.id, paths: more } });
  }

  /** Something only BMO found. false: the section is full, or has a card with this ID by now. */
  add(by: By, section: string, one: BmoFound): boolean {
    const list = this.found[section] ?? [];
    if (list.length >= FOUND_MAX || list.some((f) => f.id === one.id)) return false;
    this.found[section] = [...list, one];
    this.#madeBy(by.run, one.id).extras++;
    return true;
  }

  // ---- labels

  /** The answer about the lines of the model that have no label. */
  labels(run: BmoRunKept): void {
    for (const r of run.file.relationships) {
      const there = r.id === undefined ? undefined : this.#relationships.get(r.id);
      const lines = there ? [there] : this.between(r.source, r.target);
      if (lines.length) this.label(this.by("labels", run.file, r), lines, r.description);
      else this.aside("labels");
    }
  }

  /** A label for one of these lines of the model: the first that is asked about. */
  label(by: By, lines: readonly InterviewRel[], label: string): void {
    lines.some((r) => this.text(by, cardIds.label(r.id), "label", label));
  }

  // ---- the notes

  /** The section a note stands in: that of the answer, else none in particular. */
  #home(key: string): string {
    return this.base.sections.some((s) => s.id === key) ? key : "";
  }

  /** Counts what BMO says about things dp does not ask about now. */
  aside(key: string, n = 1): void {
    if (n) this.#aside.set(key, (this.#aside.get(key) ?? 0) + n);
  }

  /** Counts what BMO found and has no card. */
  more(key: string): void {
    this.#more.set(key, (this.#more.get(key) ?? 0) + 1);
  }

  note(key: string, text: string, rank = 0): void {
    const section = this.#home(key);
    if (!this.#notes.some((n) => n.section === section && n.text === text)) this.#notes.push({ section, rank, text });
  }

  /** An answer from before the last scan, in each part where BMO can be asked again: about the labels, where a line still waits for one. */
  old(key: string): void {
    const waits = (c: InterviewCard): boolean => isLeft(c) && familyOf(c.id)?.family.key === "~label";
    for (const s of this.base.sections)
      if (s.state === "open" && (key === "labels" ? s.cards.some(waits) : s.id === key))
        this.note(s.id, `BMO's answer${key === "labels" ? " about the labels" : ""} is older than the last scan. Ask again if the code has changed.`);
  }

  /** What an answer can hold and no card takes, and where a person gets it. What there is none of is not named. */
  notTaken(key: string, file: ImportFile): void {
    const sum = (of: (o: ImportObject) => number): number => file.objects.reduce((n, o) => n + of(o), 0);
    const all: [n: number, one: string][] = [
      [file.flows?.length ?? 0, "flow"],
      [file.decisions?.length ?? 0, "decision"],
      [sum((o) => (o.owner?.trim() ? 1 : 0)), "owner"],
      [sum((o) => Object.keys(o.tags ?? {}).length), "tag"],
    ];
    const what = all.filter(([n]) => n > 0).map(([n, one]) => `${n} ${n === 1 ? one : `${one}s`}`);
    if (!what.length) return;
    const list = [what.slice(0, -1).join(", "), what.at(-1)!].filter(Boolean).join(" and ");
    const [those, them] = all.reduce((n, [x]) => n + x, 0) === 1 ? ["it", "it"] : ["those", "them"];
    this.note(key, `BMO also proposed ${list}. There is no question here for ${those}. To get ${them}, open the Import page, then Advanced, then Bring in a level.`, 3);
  }

  result(): Suggested {
    if (this.#kept.problem) this.note("", this.#kept.problem);
    const sums = (counts: ReadonlyMap<string, number>): Map<string, number> => {
      const out = new Map<string, number>();
      for (const [key, n] of counts) out.set(this.#home(key), (out.get(this.#home(key)) ?? 0) + n);
      return out;
    };
    for (const [section, n] of sums(this.#aside)) this.note(section, `${n} of BMO's suggestions ${n === 1 ? "is about something" : "are about things"} dp does not ask about now.`, 1);
    for (const [section, n] of sums(this.#more)) this.note(section, `${n} more ${n === 1 ? "is" : "are"} not shown.`, 2);
    const order = new Map(["", ...this.base.sections.map((s) => s.id)].map((id, n) => [id, n]));
    return {
      bmo: {
        suggestions: this.#said.sort((a, b) => a.at - b.at || a.field - b.field || a.option - b.option).map((x) => x.s),
        also: [...this.#also.values()].sort((a, b) => a.at - b.at).map((x) => x.also),
        runs: runsOf(this.#kept, this.#scan),
        notes: this.#notes.sort((a, b) => order.get(a.section)! - order.get(b.section)! || a.rank - b.rank).map(({ section, text }) => ({ section, text })),
      },
      found: this.found,
      made: this.#made,
    };
  }
}

// ------------------------------------------------------------------ the answer about one level

/**
 * Why a thing of the answer can be no end of a line: it `waits` for another answer, is `gone` (a person said no), is `more` than is
 * shown, or is `lost` (dp cannot tell what it is).
 */
type Not = "waits" | "gone" | "more" | "lost";

/** What a thing of the answer is here: something a line can name (`ref`), or not. */
interface Thing {
  /** What to call it. */
  name: string;
  /** What stands for it in the ID of a line: the ID on main, `own`, else BMO's name. */
  key: string;
  /** BMO's name for it, which stands in the ID of a line until main has it. */
  said: string;
  type: ImportObjectType;
  /** The name the section's lists have for it. While its candidate has a card they use that one, on main too. */
  ref?: InterviewEnd;
  /** Its ID on main. */
  main?: string;
  not?: Not;
}

/** One line of the answer. `via` makes two. */
interface Leg {
  from: string;
  to: string;
  label: string;
  technologies: readonly string[];
  by: By;
}

/** What waits for another answer in a section, by what finds it. */
interface Waiting {
  names: ReadonlySet<string>;
  folders: ReadonlySet<string>;
  lines: ReadonlySet<string>;
}

/** The units of a level for the scan as it is open now. Finding them goes over the whole scan, and every look at the page asks. */
const units = new WeakMap<object, Map<string, LevelUnits<UnitSetup>>>();
const UNITS_KEPT = 300;

function unitsOf(setup: UnitSetup): LevelUnits<UnitSetup> {
  let known = units.get(setup.evidence);
  if (!known) units.set(setup.evidence, (known = new Map()));
  const { evidence: _evidence, ...rest } = setup;
  const key = JSON.stringify(rest);
  let level = known.get(key);
  if (!level) {
    if (known.size >= UNITS_KEPT) known.clear();
    known.set(key, (level = new LevelUnits(setup)));
  }
  return level;
}

/** The candidates of the scan, and which of them each thing of the answer is. */
interface Candidates {
  units: LevelUnits<UnitSetup>;
  of: ReadonlyMap<string, readonly string[]>;
}

class Level {
  readonly #key: string;
  readonly #level: "c1" | "c2" | "c3";
  readonly #kinds: readonly ImportObjectType[];
  readonly #things = new Map<string, Thing>();
  /** The name the section's lists have for a thing today; our own system is `own`. */
  readonly #norm: (ref: string) => InterviewEnd;
  readonly #cards: readonly InterviewCard[];
  /** dp's own cards that make a thing, by what they call it. */
  readonly #named = new Map<string, InterviewCard[]>();
  /** What a person typed in a row or ticked, by its name and by its folder. */
  readonly #rows = new Map<string, InterviewEnd>();
  readonly #rowFolders = new Map<string, InterviewEnd>();
  /** What stands on main where this section adds things, by name. */
  readonly #onMain = new Map<string, InterviewObject>();
  /** The cards that ask what a thing does and which files to open first, by the thing. They can hang on the card of its candidate, on main too. */
  readonly #asks = new Map<InterviewEnd, string[]>();
  /** The cards a thing of the answer has by now. */
  readonly #given = new Set<string>();
  /** The cards that ask about a line, by its ends, and the lines a person drew in a row. */
  readonly #lines = new Map<string, string>();
  readonly #drawn = new Set<string>();
  /** The lines only BMO found, by their ends: the card of those somebody answered, then those of this answer. An ID alone does not tell them: an end is in it by BMO's name until main has it. */
  readonly #answered = new Map<string, string>();
  readonly #shown = new Set<string>();
  /** The things only BMO found that a person approved: the card of each by its kind and the name the person gave it, and the name in that card's ID by the thing. */
  readonly #approved = new Map<string, string>();
  readonly #slugs = new Map<string, string>();
  /** C1: the card of the line between our system and a thing, and what the answer says of it. */
  readonly #sides = new Map<string, { card: string; out: Leg[]; back: Leg[] }>();
  readonly #webhooks: string[] = [];
  /** What the answer says along the lines of a card that has one label for all the parts ticked there. */
  readonly #shared = new Map<string, { card: string; field: string; legs: Leg[] }>();
  #facts: ReadonlyMap<string, string> | null = null;
  /** C2: the card that asks which parts a person or a system has to do with. `comes`: from it to the part. */
  readonly #ticks = new Map<string, { card: string; comes: boolean }>();
  #waiting: Waiting | null = null;

  constructor(
    private readonly all: Cards,
    private readonly section: InterviewSection,
    private readonly run: BmoRunKept,
  ) {
    this.#key = section.id;
    this.#level = section.level!;
    this.#kinds = this.#level === "c1" ? ["person", "system"] : this.#level === "c2" ? ["container"] : ["component"];
    const own = `el:${all.base.own.id}`;
    const listed = all.base.listedAs.get(section.id)!;
    this.#norm = (ref) => {
      const now = listed(ref);
      return (now === own ? "own" : now) as InterviewEnd;
    };
    this.#cards = section.cards.filter((c) => !isFromBmo(familyOf(c.id)?.family.key));
    for (const e of all.inputs.model.elements) if (this.#belongs(e) && !this.#onMain.has(nameSlug(e.name))) this.#onMain.set(nameSlug(e.name), e);
    for (const c of this.#cards) this.#index(c);
    for (const [id, { bmo, values }] of Object.entries(all.inputs.file.answers)) {
      const known = bmo ? readBmoId(id) : null;
      if (known?.kind === "line" && known.section === section.id && bmo?.kind === "line") this.#answered.set(pair(this.#there(bmo.from), this.#there(bmo.to)), id);
      if (known?.kind !== "object" || known.section !== section.id || bmo?.kind !== "object") continue;
      const typed = typeof values?.name === "string" ? values.name.trim() : "";
      this.#approved.set(pair(bmo.type, nameSlug(typed || bmo.name)), id);
      this.#slugs.set(this.#there(`card:${id}`), known.slug);
    }
  }

  /** One name for an end of a line, whether it is told by its card or by its ID on main. */
  #there(ref: InterviewEnd): string {
    const now = ref === "own" ? ref : this.#norm(ref);
    const main = now === "own" ? null : (this.all.onMain(now) ?? this.all.onMain(ref));
    return main === null ? now : `el:${main}`;
  }

  read(): void {
    // While a level waits, or is deeper than step 1 says, it has no cards: what BMO says waits with them.
    if (this.section.state !== "open" && this.section.state !== "final") return;
    const { objects, relationships } = this.run.file;
    this.#place(objects);
    const legs = relationships.flatMap((r): Leg[] => {
      const one = { technologies: r.technologies ?? [], by: this.#by(r) };
      if (r.via === undefined) return [{ ...one, from: r.source, to: r.target, label: r.description }];
      return [
        { ...one, from: r.source, to: r.via, label: r.description },
        { ...one, from: r.via, to: r.target, label: r.viaDescription ?? "" },
      ];
    });
    const both = new Set(legs.map((l) => pair(this.#end(l.from).ref ?? "", this.#end(l.to).ref ?? "")));
    for (const l of legs) this.#leg(l, both);
    for (const side of this.#sides.values()) this.#side(side);
    for (const { card, field, legs } of this.#shared.values()) {
      const said = legs.filter((l) => oneLine(l.label ?? ""));
      // Said of one part, it would be written on the line of every other.
      if (new Set(said.map((l) => oneLine(l.label!).toLowerCase())).size === 1) this.all.text(said[0]!.by, card, field, said[0]!.label, "parts");
    }
  }

  #by(x: ImportObject | ImportRelationship): By {
    return this.all.by(this.#key, this.run.file, x);
  }

  // ---- what the section has

  #proposal(c: InterviewCard): CardProposal | undefined {
    return this.all.base.proposals.get(c.id);
  }

  /** Whether something of main stands where this section adds things. */
  #belongs(e: InterviewObject): boolean {
    if (this.#level === "c1") return e.kind === "person" || e.kind === "softwareSystem";
    if (this.#level === "c2") return e.kind === "container" && e.parent === this.all.base.own.id;
    return e.kind === "component" && e.parent === this.section.container?.id;
  }

  #index(c: InterviewCard): void {
    const p = this.#proposal(c);
    const { family, parts = {} } = familyOf(c.id) ?? {};
    if (p?.object) {
      const typed = c.answer?.values?.name;
      const names = [p.object.name, c.name, typeof typed === "string" ? typed : "", parts.system, parts.person].flatMap((x) => (x?.trim() ? [nameSlug(x)] : []));
      for (const name of new Set(names)) this.#named.set(name, [...(this.#named.get(name) ?? []), c]);
    }
    if (p?.on !== undefined && (family?.key === "~about" || family?.key === "c3:~files")) this.#asks.set(this.#norm(p.on), [...(this.#asks.get(this.#norm(p.on)) ?? []), c.id]);
    if (c.answer) this.#rowsOf(c, c.answer);
    // What main has is no question any more, and a line the other way still is one. But who answered the card after BMO did had both
    // before them: what BMO says there stays with it, and does not come back as a question once the model has their answer.
    if (!p?.line || (c.state === "inModel" && !(c.answer && Date.parse(c.answer.at) > Date.parse(this.run.at)))) return;
    const [from, to] = [this.#norm(p.line.from), this.#norm(p.line.to)];
    if (family?.key === "c1:~line") this.#sides.set(to, { card: c.id, out: [], back: [] });
    else if (family?.key === "c1:webhook") this.#webhooks.push(c.id);
    // The parts are picked on the card, so the card is one of the ends.
    else if (family?.key === "c2:uses" || family?.key === "c2:touch") this.#ticks.set(to === `card:${c.id}` ? from : to, { card: c.id, comes: to === `card:${c.id}` });
    else this.#lines.set(pair(from, to), c.id);
  }

  /** What a person named and drew in the rows of an answer. */
  #rowsOf(c: InterviewCard, a: NonNullable<InterviewCard["answer"]>): void {
    const add = (key: string, name: string, folders: readonly string[] = []): void => {
      const ref = this.#norm(`card:${key}`);
      if (name && !this.#rows.has(nameSlug(name))) this.#rows.set(nameSlug(name), ref);
      for (const x of folders) this.#rowFolders.set(x, ref);
    };
    const draw = (from: string | undefined, to: string | undefined): void => void (from && to && this.#drawn.add(pair(this.#norm(from), this.#norm(to))));
    const things = typedThings(c.id, a);
    for (const t of things) add(t.key, t.name, t.codePaths);
    const who = c.id.startsWith("c1:webhook:") && a.choice === "system" ? a.values?.who : undefined;
    if (typeof who === "string" && who.startsWith("new:")) add(c.id, who.slice(4).trim());
    if (c.id === "c1:callers") for (const t of things) draw(`card:${t.key}`, "own");
    const b = standingOf(c.id)?.becomes;
    if (b?.kind === "files" && typeof a.values?.files === "object" && "yes" in a.values.files) for (const f of a.values.files.yes as string[]) add(fileKey(c.id, f), "", [f]);
    if (b?.kind === "lines" && choiceOf(c.id, a.choice)?.writes.includes("line")) for (const row of rowsOf(a.values)) draw(row.from, row.to);
    if (b?.kind !== "objects" || !b.line) return;
    for (const t of things) {
      // As in the build: the end here is our system, the part picked in `by`, or the container of the section.
      const end = this.#level === "c1" ? "own" : this.#level === "c2" ? t.row.by : `el:${this.section.container?.id ?? ""}`;
      const way = b.line === "way" ? t.row.way : b.line;
      if (way !== "in") draw(end, `card:${t.key}`);
      if (way !== "out") draw(`card:${t.key}`, end);
    }
  }

  // ---- the things

  #place(objects: readonly ImportObject[]): void {
    const candidates = this.#level === "c1" ? null : this.#candidates(objects);
    const left: ImportObject[] = [];
    // By ID, folder and name first. Only then can what BMO points to say what a thing is, among the cards that are left.
    for (const o of objects) {
      const t = this.#known(o, candidates);
      if (t) this.#things.set(o.id, t);
      else left.push(o);
    }
    for (const o of left) this.#things.set(o.id, this.#byEvidence(o) ?? this.#new(o));
  }

  #candidates(objects: readonly ImportObject[]): Candidates {
    const { inputs, workspace, byId } = this.all;
    const c = this.section.container && byId.get(this.section.container.id);
    const level = unitsOf({
      level: this.#level,
      evidence: inputs.open,
      intake: inputs.intake,
      ignore: [...inputs.ignore],
      // One a person rejected is a candidate here all the same: so it is known when BMO names it, and does not come back as new.
      rejected: [],
      ...(c ? { container: { id: c.id, name: c.name, codePaths: c.codePaths } } : {}),
    });
    const { sure } = resolver(level, workspace, inputs.model);
    const { sure: alone } = resolver(level, workspace, { ...inputs.model, elements: [] });
    const said = new Set(objects.map((o) => o.id));
    const of = new Map<string, string[]>();
    for (const id of level.folders.keys()) {
      const hit = sure(id, objects);
      // On main it, or one next to it, can have another name than BMO's. Unless the answer has that very thing of main too, what BMO found there is that one.
      const o = hit !== null && said.has(hit) ? hit : alone(id, objects);
      if (o !== null) of.set(o, [...(of.get(o) ?? []), id]);
    }
    return { units: level, of };
  }

  /** What the model or the page has of it. null: nothing by its ID, its folders or its name. */
  #known(o: ImportObject, candidates: Candidates | null): Thing | null {
    const main = this.all.byId.get(o.id);
    if (main?.kind === KIND_OF[o.type]) return this.#main(o, main);
    if (!this.#kinds.includes(o.type)) return this.#lost(o);
    if (this.#isOwn(o)) return this.#own(o);
    const ids = candidates?.of.get(o.id);
    if (candidates && ids) return this.#candidate(o, ids, candidates);
    const slug = nameSlug(o.name);
    const folders = foldersOf(o);
    const row = this.#rows.get(slug) ?? folders.map((p) => this.#rowFolders.get(p)).find((r) => r !== undefined);
    if (row !== undefined) return this.#row(o, row);
    const named = this.#onMain.get(slug);
    if (named) return this.#main(o, named);
    if (this.#level === "c2")
      for (const p of folders)
        for (const id of [...(p === "." ? [cardIds.root] : []), cardIds.folder(p)]) {
          const c = this.#given.has(id) ? undefined : this.all.card(id);
          // "Several programs": each has a row, and this is none of them.
          if (c && c.answer?.choice !== "several") return this.#card(o, c);
        }
    const cards = (this.#named.get(slug) ?? []).filter((c) => this.#proposal(c)?.object?.type === o.type);
    if (!cards.length) return this.#level === "c1" && this.#candidatesOfC1().some((c) => c.status === "ignored" && nameSlug(c.name) === slug) ? this.#not(o, "gone") : null;
    return cards.length > 1 || this.#apart(o, this.#proposal(cards[0]!)?.object?.codePaths) ? this.#lost(o) : this.#card(o, cards[0]!);
  }

  /** C3: whether the code of the two is in different places. Such folders often have one last name, so the name does not say they are one. */
  #apart(o: ImportObject, has: readonly string[] = []): boolean {
    const folders = foldersOf(o);
    return this.#level === "c3" && has.length > 0 && folders.length > 0 && !folders.some((p) => pathsCover(has, p)) && !has.some((p) => pathsCover(folders, p));
  }

  /** A thing with this name for it in the lists. */
  #at(o: Pick<ImportObject, "name" | "type">, ref: InterviewEnd, name = oneLine(o.name)): Thing {
    const main = ref === "own" ? this.all.base.own.id : this.all.onMain(ref);
    return { name, key: ref === "own" ? ref : (main ?? o.name), said: o.name, type: o.type, ref, ...(main === null ? {} : { main }) };
  }

  #not(o: ImportObject, not: Not): Thing {
    return { name: oneLine(o.name), key: o.name, said: o.name, type: o.type, not };
  }

  #lost(o: ImportObject): Thing {
    this.all.aside(this.#key);
    return this.#not(o, "lost");
  }

  #more(o: ImportObject): Thing {
    this.all.more(this.#key);
    return this.#not(o, "more");
  }

  /** Our own system, by its name; or, while the model has none, the only one of the answer that is not outside. */
  #isOwn(o: ImportObject): boolean {
    if (this.#level !== "c1" || o.type !== "system" || o.external) return false;
    const { own } = this.all.base;
    if (own.name.trim() && nameSlug(own.name) === nameSlug(o.name)) return true;
    return own.id === null && own.sure && this.run.file.objects.filter((x) => x.type === "system" && !x.external).length === 1;
  }

  #own(o: ImportObject): Thing {
    const by = this.#by(o);
    const { own } = this.all.base;
    const main = own.id === null ? undefined : this.all.byId.get(own.id);
    // On main it has its name, and its description is asked for only while it has none.
    if (!main) this.all.text(by, "about:name", "name", o.name);
    const said = main !== undefined && this.all.text(by, cardIds.about(cardIds.element(main.id)), "description", o.description);
    if (!said && !main?.description.trim()) this.all.text(by, "about:purpose", "purpose", o.description);
    return this.#at(o, "own", own.name || oneLine(o.name));
  }

  /** What a person named in a row or ticked as a file: its questions come after it, and it goes by the name it has there. */
  #row(o: ImportObject, ref: InterviewEnd): Thing {
    const asks = this.#asks.get(ref) ?? [];
    this.#values(o, asks, null);
    return this.#at(o, ref, asks.map((id) => this.all.card(id)?.name).find(Boolean));
  }

  #main(o: ImportObject, e: InterviewObject): Thing {
    if (e.id === this.all.base.own.id) return this.#own(o);
    const ref = this.#norm(`el:${e.id}`);
    this.#values(o, this.#asks.get(ref) ?? [], e.codePaths);
    return { ...this.#at(o, ref, e.name), key: e.id, main: e.id };
  }

  /**
   * What a candidate goes by. A Dockerfile in the folder of a compose service is a second trace of one part: while nobody says
   * otherwise dp takes the two for one, and what BMO says is about that one. So it is when a person said that they are the same.
   */
  #sameAs(id: string): InterviewEnd {
    let at: InterviewEnd = `card:${id}`;
    // Answers can follow each other; more is a circle.
    for (let n = 0; n < 10 && at.startsWith("card:"); n++) {
      const c = this.all.card(at.slice(5));
      const said = c?.answer?.choice === DONT_KNOW ? undefined : c?.answer;
      if (!c || (said?.choice ?? c.choices[0]?.key) !== "same") break;
      const which = said ? said.values?.which : spotOf(c, "which", "pick", "same")?.field.value;
      if (typeof which !== "string" || !which) break;
      at = which as InterviewEnd;
    }
    return at;
  }

  /**
   * Which one of the services that run the same code this is: the one it is called after, else the one BMO points to. `ids` can have
   * another of them for its folder, whose card is dp's guess. null: nothing tells them apart, or that one is another thing of the
   * answer. What is alone on a folder with a card of its own is that service, also when it points to its job.
   */
  #cited(o: ImportObject, ids: readonly string[], { units, of }: Candidates): string | null {
    if (this.#level !== "c2") return null;
    const cites = units.citedBy(o.evidence ?? []);
    const id = ids.find((x) => [o.id, o.name].some((name) => nameSlug(name) === familyOf(x)?.parts.key)) ?? (cites.size === 1 ? [...cites][0]! : null);
    if (id === null) return null;
    const beside = units.sameCode(id);
    if (!ids.every((x) => x === id || beside.includes(x))) return null;
    if (ids.includes(id)) return id;
    if ([...of.values()].some((its) => its.includes(id))) return null;
    const folders = foldersOf(o);
    const alone = !this.run.file.objects.some((other) => other !== o && foldersOf(other).some((p) => folders.includes(p)));
    return alone && ids.some((x) => this.#sameAs(x) === `card:${x}`) ? null : id;
  }

  /** It is what the scan has these candidates for. */
  #candidate(o: ImportObject, ids: readonly string[], candidates: Candidates): Thing {
    const { byId } = this.all;
    const live = new Set(candidates.units.units.map((u) => u.id));
    const asked = ids.filter((id) => live.has(id));
    // On the ignore list: nobody wants it.
    if (!asked.length) return this.#not(o, "gone");
    const cited = this.#cited(o, asked, candidates);
    let refs = [...new Set((cited === null ? asked : [cited]).map((id) => this.#norm(this.#sameAs(id))))];
    const nameOf = (ref: string): string => byId.get(ref.slice(3))?.name ?? this.all.card(ref.slice(5))?.name ?? familyOf(ref.slice(5))?.parts.key ?? "";
    if (refs.length > 1) refs = refs.filter((r) => nameSlug(nameOf(r)) === nameSlug(o.name));
    const [ref] = refs;
    if (ref === undefined || refs.length > 1) return this.#lost(o);
    const main = ref.startsWith("el:") ? byId.get(ref.slice(3)) : undefined;
    const c = main ? undefined : this.all.card(ref.slice(5));
    if (this.#apart(o, main?.codePaths ?? (c && this.#proposal(c)?.object?.codePaths))) return this.#lost(o);
    if (main) return this.#main(o, main);
    // The scan has it and no card asks about it yet, as the services of one build before a person says whether they are one.
    return c ? this.#card(o, c) : this.#not(o, "waits");
  }

  #card(o: ImportObject, c: InterviewCard): Thing {
    this.#given.add(c.id);
    const p = this.#proposal(c)?.object;
    const main = c.state === "inModel" && c.modelId !== undefined ? this.all.byId.get(c.modelId) : undefined;
    if (main) return this.#main(o, main);
    this.all.text(this.#by(o), c.id, "name", o.name);
    const ref = this.#norm(`card:${c.id}`);
    // Once the card is answered and a question of its own asks what it left open, that is where a person looks for it.
    const asks = this.#asks.get(ref) ?? [];
    this.#values(o, c.answer ? [...asks, c.id] : [c.id, ...asks], p?.codePaths ?? [], c.id);
    // "No", or a part of something else: then what ends at it ends there, where the lists know what that is.
    const makes = c.state !== "answered" || choiceOf(c.id, c.answer?.choice ?? "")?.writes.includes("object");
    if (!makes && ref === `card:${c.id}`) return this.#not(o, "gone");
    const typed = c.answer?.values?.name;
    return this.#at(o, ref, (typeof typed === "string" && typed.trim()) || (p?.name && c.name) || oneLine(o.name));
  }

  /** What BMO says of a thing, to the first of its cards that has the field. `has`: the code the thing has by now, null when that is a person's to say. `own`: the card that makes it, where its files are. */
  #values(o: ImportObject, cards: readonly string[], has: readonly string[] | null, own?: string): void {
    const by = this.#by(o);
    for (const [key, value] of [
      ["description", o.description],
      ["technology", o.technologies?.join(", ")],
    ] as const)
      if (value?.trim()) cards.some((card) => this.all.text(by, card, key, value));
    if (this.#level === "c1") return;
    if (o.keyCode?.length) for (const card of cards) this.all.keyCode(by, card, o.keyCode);
    if (has && o.codePaths?.length) this.all.also(own === undefined ? cards : [own, ...cards], has, o.codePaths);
  }

  /**
   * C1: the system whose facts of the scan BMO names, by their IDs or by the lines they stand in, when these are all of one: a host or
   * a setting has no name of its own, and BMO can call a service otherwise. A fact no card asks about says nothing here.
   */
  #byEvidence(o: ImportObject): Thing | null {
    if (this.#level !== "c1" || o.type !== "system") return null;
    const of = this.#factCards();
    const ids = new Set([...factsOf(o.evidence), ...this.#factsAt(o.evidence)].flatMap((f) => of.get(f) ?? []));
    const [id] = ids;
    if (id === undefined || ids.size > 1 || this.#given.has(id)) return null;
    const c = this.all.card(id);
    return c ? this.#card(o, c) : this.#not(o, this.#ignored(id) ? "gone" : "waits");
  }

  /** The facts that stand in the lines BMO points to. A few lines are one place; a long piece of a file says nothing of what in it is meant. */
  #factsAt(evidence: readonly ImportEvidence[] = []): string[] {
    const at = evidence.flatMap((e) => (e.kind === "file" && e.lines && e.lines[1] - e.lines[0] < PLACE_LINES ? [{ path: cleanRel(e.path), lines: e.lines }] : []));
    if (!at.length) return [];
    return this.all.inputs.open.facts.flatMap((f) => (f.line !== undefined && at.some((x) => x.path === f.path && x.lines[0] <= f.line! && f.line! <= x.lines[1]) ? [f.id] : []));
  }

  /** C1: the card of each fact that is about a system. */
  #factCards(): ReadonlyMap<string, string> {
    if (this.#facts) return this.#facts;
    const out = new Map<string, string>();
    for (const c of this.#candidatesOfC1()) if (/^c1:(system|host):/.test(c.id)) for (const f of c.factIds) out.set(f, c.id);
    for (const f of this.all.inputs.open.facts) {
      const id = cardIds.variable(f.name);
      if (f.kind === "env-var" && !out.has(f.id) && this.all.card(id)) out.set(f.id, id);
    }
    return (this.#facts = out);
  }

  #candidatesOfC1(): readonly AnalysisCandidate[] {
    return this.all.inputs.analysis.levels.find((l) => l.level === "c1")?.items ?? [];
  }

  /** C1: on the ignore list, so there is no card and nobody wants one. */
  #ignored(id: string): boolean {
    return this.#candidatesOfC1().some((c) => c.id === id && c.status === "ignored");
  }

  /** What waits for another answer in this section. */
  #later(): Waiting {
    if (this.#waiting) return this.#waiting;
    const [names, folders, lines] = [new Set<string>(), new Set<string>(), new Set<string>()];
    for (const { card, proposal: p } of this.all.later(this.#key)) {
      if (p?.object) {
        for (const name of [p.object.name, card.name, ...Object.values(familyOf(card.id)?.parts ?? {})]) if (name?.trim()) names.add(nameSlug(name));
        for (const x of p.object.codePaths) folders.add(x);
      }
      if (!p?.line) continue;
      const [from, to] = [this.#norm(p.line.from), this.#norm(p.line.to)];
      lines.add(pair(from, to)).add(pair(to, from));
    }
    return (this.#waiting = { names, folders, lines });
  }

  /** It waits for another answer, or only BMO found it. */
  #new(o: ImportObject): Thing {
    const { inputs, base, byId } = this.all;
    const later = this.#later();
    if (later.names.has(nameSlug(o.name)) || foldersOf(o).some((p) => later.folders.has(p))) return this.#not(o, "waits");
    const parent = o.parent === undefined ? undefined : byId.get(o.parent);
    const here = this.#level === "c1" || (this.#level === "c2" ? !parent || parent.id === base.own.id : o.parent === this.section.container?.id);
    if (this.section.state !== "open" || !here) return this.#lost(o);
    const id = bmoIds.object(this.#key, o.name);
    const name = oneLine(o.name);
    if (!readBmoId(id) || !name || name.length > NAME_CHARS || isSecret(this.run.file, name)) return this.#more(o);
    // Asked before, and answered: the answer has all it needs. BMO reads the name a person gave it, and can call it by that one now.
    const { answers } = inputs.file;
    const asked = Object.hasOwn(answers, id) ? id : this.#approved.get(pair(o.type, nameSlug(name)));
    if (asked !== undefined) {
      const { choice, bmo } = answers[asked]!;
      if (asked !== id && bmo?.kind === "object" && this.#apart(o, bmo.codePaths)) return this.#lost(o);
      if (choice === "no") return this.#not(o, "gone");
      // On main it goes by its ID and the name it has there, as in dp's own questions about it.
      const main = this.all.onMain(`card:${asked}`);
      if (main !== null) return this.#main(o, byId.get(main)!);
      // Where a person wrote something else, the card says what BMO said, as a card of dp's does. So a text they put back is known as BMO's.
      this.all.text(this.#by(o), asked, "name", o.name);
      this.#values(o, [asked], null);
      return this.#at(o, `card:${asked}`);
    }
    const shown = this.all.shown(this.run.file, o.evidence, o.codePaths);
    const by = this.#by(o);
    const bmo: InterviewFromBmo = {
      kind: "object",
      type: o.type,
      name,
      ...(o.type === "system" && o.external ? { external: true } : {}),
      ...(shown.codePaths.length ? { codePaths: shown.codePaths } : {}),
      ...(shown.cites.length ? { cites: shown.cites } : {}),
    };
    const values = { name, ...this.#text("description", o.description, TEXT_CHARS), ...this.#text("technology", o.technologies?.join(", "), TECHNOLOGY_CHARS) };
    return this.all.add(by, this.#key, { id, bmo, values, ...(by.unsure ? { unsure: true } : {}) }) ? this.#at(o, `card:${id}`) : this.#more(o);
  }

  /** A value of a new card, when it is one a person could give there. */
  #text(key: string, value: string | undefined, max: number): Record<string, string> {
    const text = oneLine(value ?? "");
    return text && text.length <= max && !(key === "label" && isUses(text)) && !isSecret(this.run.file, text) ? { [key]: text } : {};
  }

  // ---- the lines

  /** What an end of a line is: a thing of the answer, or one of main. */
  #end(id: string): Thing {
    const known = this.#things.get(id);
    if (known) return known;
    const e = this.all.byId.get(id);
    const type = (Object.keys(KIND_OF) as ImportObjectType[]).find((t) => KIND_OF[t] === e?.kind);
    if (!e || !type) return { name: id, key: id, said: id, type: "system", not: "lost" };
    return e.id === this.all.base.own.id ? this.#at({ name: e.name, type }, "own") : { name: e.name, key: id, said: id, type, ref: this.#norm(`el:${id}`), main: id };
  }

  #leg(l: Leg, both: ReadonlySet<string>): void {
    const [a, b] = [this.#end(l.from), this.#end(l.to)];
    const nots = [a.not, b.not];
    // What a person said no to, and what waits, takes its lines with it.
    if (nots.includes("gone") || nots.includes("waits")) return;
    if (nots.includes("more")) return this.all.more(this.#key);
    if (a.ref === undefined || b.ref === undefined) return this.all.aside(this.#key);
    if (a.ref === b.ref) return;
    const there = a.main !== undefined && b.main !== undefined ? this.all.between(a.main, b.main) : [];
    // The model has it, whether or not dp asks for its label.
    if (there.length) return this.all.label(l.by, there, l.label);
    if (this.#level === "c1" ? this.#aroundUs(l, a.ref, b.ref) : this.#ofParts(l, a.ref, b.ref, both)) return;
    if (this.#drawn.has(pair(a.ref, b.ref)) || this.#later().lines.has(pair(a.ref, b.ref))) return;
    if (this.section.state !== "open" || !this.#drawable(a, b)) return this.all.aside(this.#key);
    this.#newLine(l, a, b);
  }

  /** What only BMO found is in no list of dp's until the model has it. Anything else that is in none waits for an answer. */
  #isNew(ref: InterviewEnd): boolean {
    return ref.startsWith("card:bmo:");
  }

  /** C1: between our system and what is around it. false: no card asks about it. */
  #aroundUs(l: Leg, from: InterviewEnd, to: InterviewEnd): boolean {
    if (from !== "own" && to !== "own") return false;
    const other = from === "own" ? to : from;
    const person = this.#lines.get(pair(from, to));
    if (person !== undefined) return this.all.text(l.by, person, "label", l.label);
    if (to === "own" && this.#webhook(l, other, "sure")) return true;
    const side = this.#sides.get(other);
    if (!side) return to === "own" && this.#webhook(l, other, "only");
    (from === "own" ? side.out : side.back).push(l);
    return true;
  }

  /** An address of our system that something calls: that of the card that names the caller, or that has the file BMO points to; else the only one there is. */
  #webhook(l: Leg, caller: InterviewEnd, how: "sure" | "only"): boolean {
    const names = (id: string): boolean => {
      const c = this.all.card(id)!;
      const who = c.answer?.values?.who ?? spotOf(c, "who", "pick")?.field.value;
      return typeof who === "string" && this.#norm(who) === caller;
    };
    const cited = (id: string): boolean =>
      (this.all.base.proposals.get(id)?.evidence ?? []).some(
        (p) => p.kind === "file" && l.by.evidence.some((e) => e.kind === "file" && cleanRel(e.path) === p.path && (!p.lines || !e.lines || (e.lines[0] <= p.lines[0] && p.lines[0] <= e.lines[1]))),
      );
    const only = (ids: readonly string[]): string | undefined => (ids.length === 1 ? ids[0] : undefined);
    const id = how === "sure" ? (this.#webhooks.find(names) ?? only(this.#webhooks.filter(cited))) : only(this.#webhooks);
    if (id === undefined) return false;
    if (!this.all.tick(l.by, id, "who", (o) => this.#norm(o) === caller)) return !this.#isNew(caller);
    this.all.text(l.by, id, "label", l.label, "system");
    return true;
  }

  /** The line between our system and one thing has one card for both directions. */
  #side({ card, out, back }: { card: string; out: Leg[]; back: Leg[] }): void {
    const legs = [...out, ...back];
    const [first] = legs;
    if (!first) return;
    const way = !back.length ? "out" : !out.length ? "in" : "both";
    this.all.text(first.by, card, "label", first.label);
    this.all.tick(first.by, card, "way", (o) => o === way);
    this.all.text(first.by, card, "protocol", legs.find((l) => l.technologies.length)?.technologies.join(", "));
  }

  /** C2 and C3: between parts, and between a part and what is around the system. false: no card asks about it. */
  #ofParts(l: Leg, from: InterviewEnd, to: InterviewEnd, both: ReadonlySet<string>): boolean {
    const card = this.#lines.get(pair(from, to));
    // Where a person turned the line round and BMO has both, this one is the line that dp does not ask about.
    const isTurned = (id: string): boolean => this.all.card(id)?.answer?.choice === "turn";
    if (card !== undefined && !(isTurned(card) && both.has(pair(to, from)))) {
      this.all.text(l.by, card, "label", l.label);
      return true;
    }
    // A question about this very direction comes before one that would have to be turned round.
    const asked = this.#picked(l, from, to, false);
    if (asked !== null) return asked;
    const turned = this.#lines.get(pair(to, from));
    // Where BMO has both, it is the line dp asks about, and one more.
    if (turned !== undefined && (isTurned(turned) || !both.has(pair(to, from)))) {
      this.all.choice(l.by, turned, "turn");
      this.all.text(l.by, turned, "label", l.label, "turn");
      return true;
    }
    return this.#picked(l, from, to, true) ?? false;
  }

  /** On the card that asks which parts a person or a system has to do with. `back`: in its field for the other direction, where it has one. null: there is no such card. */
  #picked(l: Leg, from: InterviewEnd, to: InterviewEnd, back: boolean): boolean | null {
    for (const [who, part, comes] of [
      [from, to, true],
      [to, from, false],
    ] as const) {
      const ask = this.#ticks.get(who);
      if (!ask || (ask.comes !== comes) !== back || (back && !spotOf(this.all.card(ask.card)!, "back", "text"))) continue;
      if (!this.all.tick(l.by, ask.card, "parts", (o) => this.#norm(o) === part)) return !this.#isNew(part);
      const field = back ? "back" : "label";
      const key = pair(ask.card, field);
      const shared = this.#shared.get(key) ?? { card: ask.card, field, legs: [] };
      shared.legs.push(l);
      this.#shared.set(key, shared);
      return true;
    }
    return null;
  }

  /** Whether this level can have the line: dp draws none between two outside systems, and none between a thing and what it is in. */
  #drawable(a: Thing, b: Thing): boolean {
    const outside = (t: Thing): boolean => t.type === "system" && t.ref !== "own";
    if (outside(a) && outside(b)) return false;
    if (this.#level === "c1") return [a, b].every((t) => this.#kinds.includes(t.type));
    const holds = (t: Thing): boolean => t.ref === "own" || (t.main !== undefined && t.main === this.section.container?.id);
    return ![a, b].some(holds) && [a, b].some((t) => this.#kinds.includes(t.type));
  }

  #newLine(l: Leg, a: Thing, b: Thing): void {
    const id = bmoIds.line(this.#key, a.key, b.key);
    if (!readBmoId(id)) return this.all.more(this.#key);
    const ends = pair(this.#there(a.ref!), this.#there(b.ref!));
    const { answers } = this.all.inputs.file;
    const answered = this.#answered.get(ends);
    if (answered !== undefined) {
      this.all.text(l.by, answered, "label", l.label);
      this.all.text(l.by, answered, "technology", l.technologies.join(", "));
    }
    if (answered !== undefined || Object.hasOwn(answers, id)) return;
    // "No" and "I don't know" hold no ends, and the ID of such a card has the names of its time.
    const names = (t: Thing): string[] => [t.key, t.said, this.#slugs.get(this.#there(t.ref!)) ?? t.key];
    const before = names(a).flatMap((from) => names(b).map((to) => bmoIds.line(this.#key, from, to)));
    if (before.some((x) => Object.hasOwn(answers, x) && !answers[x]!.bmo)) return;
    if (this.#shown.has(ends)) return this.all.more(this.#key);
    const shown = this.all.shown(this.run.file, l.by.evidence);
    // The ID on main where it has one: the card of its candidate can be gone after the next scan.
    const end = ({ ref, main }: Thing): InterviewEnd => (ref === "own" || main === undefined ? ref! : `el:${main}`);
    const bmo: InterviewFromBmo = { kind: "line", from: end(a), to: end(b), ...(shown.cites.length ? { cites: shown.cites } : {}) };
    const values = { ...this.#text("label", l.label, LABEL_CHARS), ...this.#text("technology", l.technologies.join(", "), TECHNOLOGY_CHARS) };
    if (this.all.add(l.by, this.#key, { id, bmo, values, ...(l.by.unsure ? { unsure: true } : {}), ends: { from: a.name, to: b.name } })) this.#shown.add(ends);
    else this.all.more(this.#key);
  }
}

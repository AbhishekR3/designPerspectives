/**
 * The plan of the guided import interview (COD-17): the sections, the pages and the cards, from the scan, the analysis, the main
 * model, the intake and the stored answers. Pure: the same input gives the same bytes, and no code file is read. The cards are
 * made in interviewCards.ts, the stored answers are read and merged in interviewState.ts, and importStatus.ts does the disk work.
 *
 * A stored answer never leaves in silence: its card stays, is `inModel`, or says why it is `changed`; one whose candidate the
 * scan does not find any more is in `dropped`. One case has no card: "the same part" said of the second trace of a folder whose
 * first one is no part now (`settledTraces`), as that answer says no more than the one to the first.
 */

import { buildIndex, elementSummary, splitTech } from "../core/modelEdits.js";
import { isHidden, trimSlashes } from "../core/util.js";
import type { Workspace } from "../core/workspace.js";
import { listsNamed, optionsOf, picksNow, type InterviewLists } from "../shared/interviewOptions.js";
import { shownOwner } from "../shared/owner.js";
import {
  DONT_KNOW,
  REJECTED_IN_REVIEW,
  type Analysis,
  type ChecklistItem,
  type ImportEvidence,
  type ImportObjectType,
  type InterviewAnswer,
  type InterviewCard,
  type InterviewCardState,
  type InterviewCounts,
  type InterviewDropped,
  type InterviewEnd,
  type InterviewField,
  type InterviewFromBmo,
  type InterviewLevel,
  type InterviewOption,
  type InterviewOptions,
  type InterviewPage,
  type InterviewRejected,
  type InterviewResponse,
  type InterviewSection,
  type InterviewSummary,
  type InterviewValue,
  type KeyCodeEntry,
  type ScanInputs,
} from "../shared/types.js";
import { snapshotModel, type InterviewOutcome, type ModelObject, type ModelRel } from "./analysis.js";
import { DEPTHS, type Intake } from "./intake.js";
import { cardsToBuild } from "./fromInterview.js";
import { bmoCards, checkCards, fromBmo } from "./interviewBmoCards.js";
import { standingFor } from "./interviewBank.js";
import { buildSection, callerOf, containersWithCode, groupsOf, inOrder, markOf, standingCard, ticksIn, type PlannedCard, type SectionBuild } from "./interviewCards.js";
import {
  BMO_SECTION,
  cardIds,
  choiceOf,
  endsProblem,
  familyOf,
  fieldsAsked,
  fill,
  GROUP_PAGE_OVER,
  PEOPLE,
  OTHER_SYSTEMS,
  rowCard,
  rowIn,
  standingOf,
  typedThings,
  writesDraft,
  type FamilyKey,
  type OptionSource,
} from "./interviewFamilies.js";
import { cmp, dirOf, evidenceIndex, goneName, groundOf, isNamed, partKey, settledTraces, sharedMark, TOP, type EvidenceIndex, type Ground } from "./interviewGround.js";
import type { InterviewFile } from "./interviewState.js";
import type { Ledger } from "./lastImport.js";
import { SECTION_TITLES, TEXTS } from "./interviewTexts.js";
import { additionsOf, type Evidence } from "./scan.js";

// ---------------------------------------------------------------- what the plan reads

export interface InterviewObject extends ModelObject {
  technologies: string[];
  /** Its own owner, and the one shown (`shownOwner`: inherited when it has none). */
  owner: string;
  shownOwner: string;
  archType: string;
  keyCode: KeyCodeEntry[];
  /** A linked copy of a shared catalog element: its name, description and technology are the catalog's. */
  linked: boolean;
}

export interface InterviewRel extends ModelRel {
  technologies: string[];
}

/** A `ModelSnapshot` with the fields the cards ask about. */
export interface InterviewModel {
  elements: InterviewObject[];
  relationships: InterviewRel[];
}

export interface InterviewInputs {
  /** As stored. `dropped` is worked out from this one, so a closed path does not make an answer look lost. */
  evidence: Evidence;
  /** `openOnly(evidence, intake)`: everything else reads this. */
  open: Evidence;
  /** Of `open`, with `outcomesOf(file, open, model)`. */
  analysis: Analysis;
  model: InterviewModel;
  intake: Intake;
  file: InterviewFile;
  /** The final levels (levels.json) and the ignore list. */
  levels: Readonly<Record<"c1" | "c2" | "c3" | "c4", boolean>>;
  ignore: readonly string[];
  /** `scanInputs` for a scan made now. */
  inputs: ScanInputs;
  /** The scan was made by an earlier dp (`isStale`). */
  stale: boolean;
  /** The code folder's name, the last guess for the system's name. */
  rootName: string;
  /** The name a person gave the project. Left out: it has that of its folder. */
  projectName?: string;
  /** Section ID to its open draft (only drafts that exist). */
  openDrafts: Readonly<Record<string, { draftId: string; title: string }>>;
  /** What imports put on main so far (ledger.json), so that a build tells what a person deleted from what never got there. Left out: nothing is known of it. */
  ledger?: Ledger;
  /**
   * What is there of BMO (Wave 15b): by section ID, what only BMO found and nobody has answered yet, and BMO's questions and
   * assumptions on the checklist, in its order. dp's own cards, lists, groups and pages are the same with it and without it.
   */
  bmo?: { found: Readonly<Record<string, readonly BmoFound[]>>; questions: readonly ChecklistItem[] };
}

/** Something only BMO found, as `suggest` (assistant/interviewSuggest.ts) hands it over. The plan makes the card. One that is answered is made from its answer (`InterviewAnswer.bmo`) and is not in here. */
export interface BmoFound {
  /** `bmoIds.object` or `bmoIds.line`: one that `readBmoId` reads. */
  id: string;
  bmo: InterviewFromBmo;
  /** BMO's values for the fields of "yes": `name`, `description` and `technology` of an object, `label` and `technology` of a line. */
  values: Readonly<Record<string, string>>;
  unsure?: true;
  /** Of a line: what its ends are called in the question. */
  ends?: { from: string; to: string };
}

// ---------------------------------------------------------------- what a card would write

/** An end of a line, a parent, or the thing a value goes to: the own system, something on main, or what a card adds. */
export type EndRef = InterviewEnd;

/**
 * What an answer to a card would write, in dp's own terms: the build (fromInterview.ts) writes from it, and `InterviewCard.of` is
 * made of it, the prefills and `PlannedCard.items`, so an answer can never write what the person did not see. `evidence` is left
 * out of `of`: a line that moved is no change of the proposal. So everything an answer writes must stand here or in a prefill,
 * never only in the text of an evidence entry.
 */
export interface CardProposal {
  /** Base of the model ID (`idBase`): dp's own name for it, never a name a person typed. "" when only a typed name exists. */
  base: string;
  object?: { type: ImportObjectType; name: string; parent?: EndRef; external?: true; archType?: string; technologies: string[]; codePaths: string[] };
  /** Where the person picks or types an end on the card itself, that end is the card (`c1:webhook`, `c2:uses`). */
  line?: { from: EndRef; to: EndRef; technologies: string[] };
  /** `~owner`: the owner dp proposes (its first choice has no field, so it is nowhere else). */
  owner?: string;
  /** Cards that write a value of something else (`~owner`, `~about`, `~files`, `~label`); of `c2:folder`, the part a package lies in. */
  on?: EndRef | `rel:${string}`;
  /** What main has now for each field the card can write. */
  now: Readonly<Record<string, string | readonly string[]>>;
  /** Scan facts first, then files with lines. At most 15. */
  evidence: ImportEvidence[];
}

// ---------------------------------------------------------------- the plan

/** The system this code belongs to. `id` null: C1 makes it. `sure` false: `about:own-system` is asked, and C1 to C3 cannot be built. */
export interface OwnSystem {
  id: string | null;
  name: string;
  sure: boolean;
}

export interface InterviewPlan extends Pick<InterviewResponse, "rescan" | "resume" | "dropped"> {
  sections: InterviewSection[];
  own: OwnSystem;
  /** By card ID, for every card that can write to a draft. */
  proposals: ReadonlyMap<string, CardProposal>;
  /** By section ID: the name its lists have for a picked thing today (`SectionBuild.listedAs`). The cards hold their answers by it, and so does a save. */
  listedAs: ReadonlyMap<string, (ref: string) => string>;
}

const own = <T>(map: Readonly<Record<string, T>>, key: string): T | undefined => (Object.hasOwn(map, key) ? map[key] : undefined);
const isSystem = (e: ModelObject): boolean => e.kind === "softwareSystem";

export function interviewModel(ws: Workspace): InterviewModel {
  const idx = buildIndex(ws);
  const byId = new Map([...idx.elements.keys()].map((id) => [id, elementSummary(idx, id)] as const));
  const { elements, relationships } = snapshotModel(ws);
  return {
    elements: elements.map((e) => {
      const { technologies, owner, archType, keyCode, codePaths, catalogId } = byId.get(e.id)!;
      return { ...e, codePaths, technologies, owner: owner.trim(), shownOwner: shownOwner(byId, e.id).owner, archType, keyCode, linked: catalogId !== "" };
    }),
    relationships: relationships.map((r) => ({ ...r, technologies: splitTech(idx.relationships.get(r.id)?.technology) })),
  };
}

/** Which system of main is ours: what a person said, then the one with our name, then the only one there is. */
export function ownSystem(model: InterviewModel, intake: Intake, file: InterviewFile): OwnSystem {
  const ours = model.elements.filter((e) => isSystem(e) && !e.external).sort((a, b) => cmp(a.id, b.id));
  const name = intake.system.name.trim();
  const is = (e: InterviewObject): OwnSystem => ({ id: e.id, name: e.name, sure: true });
  const made = ours.find((e) => e.id === file.made["about:name"]);
  const named = made ?? (name ? ours.find((e) => isNamed(e, name)) : undefined);
  const a = own(file.answers, "about:own-system");
  const picked = a?.choice === "pick" ? ours.find((e) => a.values?.system === `el:${e.id}`) : undefined;
  if (picked) return is(picked);
  if (named) return is(named);
  // Ours was made and is gone (deleted, or rejected in the review): another system that came from an answer does not take its place.
  const others = new Set(Object.values(file.made));
  const gone = own(file.made, "about:name") !== undefined && ours.every((e) => others.has(e.id));
  if (a?.choice === "new" || !ours.length || gone) return { id: null, name, sure: true };
  return ours.length === 1 ? is(ours[0]!) : { id: null, name, sure: false };
}

/** The plan, the answers it was made with, and the ones of them to be asked again, with the reason. */
function settled(i: InterviewInputs): { plan: InterviewPlan; answers: InterviewFile["answers"]; undone: ReadonlyMap<string, string> } {
  const undone = new Map<string, string>();
  let { answers } = i.file;
  let now = planned(i);
  // An answer whose thing left the model since is read as one rejected in a review: asked again, with nothing resting on it.
  while ([...now.undone.keys()].some((id) => !undone.has(id))) {
    for (const [card, note] of now.undone) undone.set(card, note);
    answers = Object.fromEntries(Object.entries(i.file.answers).map(([id, a]) => [id, undone.has(id) ? { ...a, choice: REJECTED_IN_REVIEW } : a]));
    now = planned({ ...i, file: { ...i.file, answers } });
  }
  return { plan: now.plan, answers, undone };
}

export function planInterview(i: InterviewInputs): InterviewPlan {
  const { undone, ...now } = settled(i);
  if (!undone.size) return now.plan;
  const again = (s: InterviewSection, c: InterviewCard): InterviewCard => {
    const note = c.state === "changed" ? undone.get(c.id) : undefined;
    if (note === undefined) return c;
    // Their choice as it was. What is BMO's in it stays as the card shows it (`finished`), without what was closed since.
    const { bmo: _bmo, ...answer } = answerNow(c, i.file.answers[c.id]!, s.lists, now.plan.listedAs.get(s.id)!);
    return { ...c, note, answer: { ...answer, ...(c.answer?.bmo ? { bmo: c.answer.bmo } : {}) } };
  };
  return { ...now.plan, sections: now.plan.sections.map((s) => ({ ...s, cards: s.cards.map((c) => again(s, c)) })) };
}

/**
 * What each question that waits for an answer would open: the answer that opens the most, by family. `about:users` opens its people,
 * a question about packages those of its packages, and a part dp would leave out by itself the questions about its lines.
 */
const OPENED_BY: Partial<Record<FamilyKey, (card: InterviewCard) => Pick<InterviewAnswer, "choice" | "values">>> = {
  "about:users": () => ({ choice: "set", values: { who: { yes: [...Object.keys(PEOPLE), OTHER_SYSTEMS], no: [] } } }),
  "c1:system": () => ({ choice: "yes" }),
  "c1:host": () => ({ choice: "system" }),
  "c1:var": () => ({ choice: "system" }),
  "c1:dep": () => ({ choice: "system" }),
  "c1:deps": (card) => ({
    choice: "some",
    values: { items: { yes: card.choices.flatMap((c) => c.fields ?? []).flatMap((f) => (f.kind === "ticks" && Array.isArray(f.options) ? f.options.map((o) => o.id) : [])), no: [] } },
  }),
  "c2:shared": () => ({ choice: "each" }),
  "c2:part": () => ({ choice: "yes" }),
  "c2:root": () => ({ choice: "one" }),
  "c2:folder": () => ({ choice: "own" }),
  "c2:from": () => ({ choice: "yes" }),
  "c3:layers": () => ({ choice: "apart" }),
  "c3:part": () => ({ choice: "yes" }),
};
/** A package opens the question what it talks to, and that one the line to it. */
const ROUNDS = 3;

/**
 * The cards of a section that open only after another answer (the line of a host that is not a thing yet, the parts of an unanswered
 * `c2:shared`), with their proposals, by section ID: what BMO says about one of them waits for it and is nothing dp did not find.
 */
export function laterCards(i: InterviewInputs): ReadonlyMap<string, readonly PlannedCard[]> {
  const { bmo: _bmo, ...dps } = i;
  const { plan, answers } = settled(dps);
  const sections = plan.sections.filter((s) => s.state === "open");
  const levels = sections.filter((s) => s.level && s.id !== "c3").map((s) => s.id);
  const seen = new Set(plan.sections.flatMap((s) => s.cards.map((c) => c.id)));
  const out = new Map<string, PlannedCard[]>();
  let given = answers;
  /** Asked, and nobody has said what it is. */
  let waiting: Pick<InterviewCard, "id" | "fields" | "choices">[] = sections.flatMap((s) => s.cards.filter((c) => isLeft(c) || c.state === "unknown"));
  for (let n = 0; n < ROUNDS && waiting.length; n++) {
    const more = waiting.flatMap((c) => {
      const opened = OPENED_BY[familyOf(c.id)!.family.key]?.(c as InterviewCard);
      return opened ? [[c.id, { ...opened, by: null, at: "" }] as const] : [];
    });
    if (!more.length) break;
    given = { ...given, ...Object.fromEntries(more) };
    const g = groundOf({ ...dps, file: { ...i.file, answers: given } }, plan.own);
    waiting = [];
    for (const id of levels)
      for (const p of buildSection(id, g, "stored").cards) {
        if (seen.has(p.card.id)) continue;
        seen.add(p.card.id);
        out.set(id, [...(out.get(id) ?? []), p]);
        waiting.push(p.card);
      }
  }
  return out;
}

/** The plan, and the cards whose answer has to be given again (`InterviewBuild.undone`), as far as the answers say. */
function planned(i: InterviewInputs): { plan: InterviewPlan; undone: ReadonlyMap<string, string> } {
  const system = ownSystem(i.model, i.intake, i.file);
  const g = groundOf(i, system);
  const parts = [aboutPart(g), c1Part(g), c2Part(g), ...c3Parts(g), ...bmoPart(g)];
  const sections = parts.map((p) => p.section);
  const cards = new Set(sections.flatMap((s) => s.cards.map((c) => c.id)));
  const plan: InterviewPlan = {
    sections,
    own: system,
    proposals: new Map(parts.flatMap((p) => p.cards.flatMap((c) => (c.proposal ? [[c.card.id, c.proposal] as const] : [])))),
    listedAs: new Map(parts.map((p) => [p.section.id, p.listedAs])),
    rescan: rescanOf(i),
    // BMO's questions hold nothing up, so they are named only when dp's own are done.
    resume: resumeOf(sections.filter((s) => s.id !== BMO_SECTION)) ?? resumeOf(sections.filter((s) => s.id === BMO_SECTION)),
    dropped: droppedOf(g, cards),
  };
  const undone = new Map<string, string>();
  return { plan: { ...plan, sections: sections.map((s) => ({ ...s, ...readyOf(plan, i, s, undone) })) }, undone };
}

/** How many answers a build would still do something with. It is known only once every card has its state. `undone` gets the ones that are to be asked again. */
function readyOf(plan: InterviewPlan, i: InterviewInputs, s: InterviewSection, undone: Map<string, string>): Pick<InterviewSection, "ready" | "idle"> {
  // `c3` only asks which containers to look inside.
  if (s.state !== "open" || !s.level || s.id === "c3") return { ready: 0 };
  const { cards: todo, undone: gone } = cardsToBuild(plan, i, s.id);
  for (const [card, note] of gone) undone.set(card, note);
  const answers = s.cards.filter((c) => c.state === "answered" && c.answer && writesDraft(c.id, c.answer.choice));
  // Our own system has no card: the draft of C1 makes it from step 1, also when nothing is around it.
  const ready = answers.filter((c) => todo.has(c.id)).length + ([...todo].some((id) => id.startsWith("about:")) ? 1 : 0);
  if (ready) return { ready };
  return { ready, idle: answers.length || s.cards.some((c) => c.state === "inModel") || (s.id === "c1" && plan.own.id !== null) ? TEXTS.nothingNew : TEXTS.nothingReady };
}

// ---------------------------------------------------------------- the state of a card

const answerAt = (i: Pick<InterviewInputs, "file">, card: string): InterviewAnswer | undefined => own(i.file.answers, card);

/** An answer with the things it picked under the names the lists have for them today. */
export function answerNow(card: Pick<InterviewCard, "id" | "fields" | "choices">, a: InterviewAnswer, lists: InterviewLists, listedAs: (ref: string) => string): InterviewAnswer {
  const choice = card.choices.find((c) => c.key === a.choice);
  if (!choice || !a.values) return a;
  const values = picksNow(fieldsAsked(card, choice), a.values, lists, listedAs);
  return values === a.values ? a : { ...a, values };
}

/** What is wrong with the values of an answer today: a picked thing that is gone, or is what the card itself makes by now, or a required value that is empty. null: nothing. */
function lacks(
  card: string,
  fields: readonly InterviewField[],
  values: Readonly<Record<string, InterviewValue>>,
  lists: InterviewLists,
  { offers, listedAs }: Pick<SectionBuild, "offers" | "listedAs">,
  g: Ground,
): string | null {
  const empty = (label: string): string => fill(TEXTS.empty, { label });
  const isItself = (ref: string): boolean => ((id) => id === card || rowCard(id) === card)(listedAs(ref).replace(/^card:/, ""));
  for (const f of fields) {
    const v = own(values, f.key);
    const known = (options: InterviewOptions, typed: string | undefined) => {
      const ids = new Set(optionsOf(options, lists).map((o) => o.id));
      const list = Array.isArray(options) ? undefined : options.list;
      return (id: string): string | null =>
        ids.has(id) || (typed !== undefined && id.startsWith("new:")) || (offers(id, list) && !isItself(id)) ? null : fill(TEXTS.optionGone, { label: goneName(id, g) });
    };
    let bad: string | null | undefined = null;
    if (f.kind === "text") bad = f.required && !(typeof v === "string" ? v : (f.value ?? "")).trim() ? empty(f.label) : null;
    else if (f.kind === "pick") {
      const id = typeof v === "string" ? v : (f.value ?? "");
      // "The same as" a part that is itself the same as another says nothing, though that part is in the list again.
      if (id) bad = known(f.key === "which" ? [] : f.options, f.typed)(id);
      else if (f.required) bad = empty(f.label);
    } else if (f.kind === "ticks") {
      const yes = ticksIn(v)?.yes ?? (v === undefined ? (f.value ?? []) : []);
      const check = known(f.options, f.typed);
      if (f.required && !yes.length) bad = empty(f.label);
      else for (const id of yes) bad ??= check(id);
    } else if (f.kind === "rows") {
      const rows = Array.isArray(v) ? (v as Record<string, string>[]) : [];
      if (f.required && !rows.length) bad = empty(f.label);
      for (const c of f.columns) {
        const check = c.options && known(c.options, c.typed);
        for (const r of rows) bad ??= r[c.key] ? (check?.(r[c.key]!) ?? null) : c.required ? empty(c.label) : null;
      }
      // Two parts that became one since: no line goes from a thing to itself.
      const ends = f.columns.flatMap((c) => (c.options && (c.key === "from" || c.key === "to") ? optionsOf(c.options, lists) : []));
      for (const r of rows) bad ??= endsProblem(ends, r);
    } else if (f.kind === "keyCode") bad = f.required && !(Array.isArray(v) && v.length) ? empty(f.label) : null;
    if (bad) return bad;
  }
  return null;
}

/** "The whole system" is the one answer of step 1 that leaves its list in the intake empty. */
const LEAVES_EMPTY = "whole";

/** The state of a card, first that holds, and why it is `changed` or what it is in the model. */
function judged(p: PlannedCard, of: string, a: InterviewAnswer | undefined, lists: InterviewLists, build: SectionBuild, g: Ground): { state: InterviewCardState; note?: string } {
  const { card } = p;
  const changed = (note: string): { state: InterviewCardState; note: string } => ({ state: "changed", note });
  if (p.onMain) return { state: "inModel", note: p.onMain.note ?? (p.onMain.name ? fill(TEXTS.inModel, { name: p.onMain.name }) : TEXTS.inModelPlain) };
  // What intake.json holds is an answer too, whoever wrote it there. So is what other cards of a list decided about all of it: a new
  // part on main puts its packages on a card of their own, and nobody is asked about them a second time.
  if (!a) return { state: p.intake?.length || (familyOf(card.id)!.family.compare === "items" && !p.fresh) ? "answered" : "open" };
  if (a.choice === DONT_KNOW) return { state: "unknown" };
  if (a.choice === REJECTED_IN_REVIEW) return changed(TEXTS.rejectedInReview);
  const choice = card.choices.find((c) => c.key === a.choice);
  const writes = choiceOf(card.id, a.choice)?.writes ?? [];
  // "Part of another one" is offered only while there is another one: what they picked says more than the choice.
  const picked = a.values?.which;
  if (!choice) return changed(typeof picked === "string" && choiceOf(card.id, a.choice) ? fill(TEXTS.optionGone, { label: goneName(picked, g) }) : TEXTS.notOffered);
  const { compare } = familyOf(card.id)!.family;
  if (compare === "of" && writes.length && a.of !== of) return changed(TEXTS.proposalChanged);
  const fields = fieldsAsked(card, choice);
  if (p.intake) {
    // The values of these answers are in the intake, where a person can empty them.
    const gone = !p.intake.length && writes.includes("intake") && a.choice !== LEAVES_EMPTY;
    return gone ? changed(fill(TEXTS.empty, { label: fields[0]?.label ?? choice.label })) : { state: "answered" };
  }
  if (compare === "items") return p.fresh ? changed(fill(TEXTS.newItems, { n: p.fresh })) : { state: "answered" };
  const bad = lacks(card.id, fields, a.values ?? {}, lists, build, g);
  return bad ? changed(bad) : { state: "answered" };
}

/** The card as the page gets it. */
function finished(p: PlannedCard, g: Ground, lists: InterviewLists, build: SectionBuild): InterviewCard {
  const { id } = p.card;
  const family = familyOf(id)!.family;
  // Nothing dp proposes stands on these two: the person types it all.
  const of = family.key === "standing" || family.key === "c1:callers" ? "-" : markOf(p);
  const stored = answerAt(g.i, id);
  let a = stored && answerNow(p.card, stored, lists, build.listedAs);
  if (a?.bmo) {
    // The page gets of it what the card shows: a path that was closed since stays in the file.
    const { bmo: _bmo, ...rest } = a;
    const shown = fromBmo(id, p.proposal);
    a = { ...rest, ...(shown ? { bmo: shown } : {}) };
  }
  const { state, note } = judged(p, of, a, lists, build, g);
  const closed = state === "inModel" ? { choices: [], fields: [], backed: false } : {};
  return { ...p.card, ...closed, of, state, ...(note === undefined ? {} : { note }), ...(a ? { answer: a } : {}), ...(p.onMain?.id === undefined ? {} : { modelId: p.onMain.id }) };
}

// ---------------------------------------------------------------- pages and counts

export const isLeft = (c: Pick<InterviewCard, "state">): boolean => c.state === "open" || c.state === "changed";

const NO_COUNTS: InterviewCounts = { total: 0, answered: 0, unknown: 0, left: 0, standing: 0, cards: { total: 0, left: 0 } };

function countsOf(pages: readonly InterviewPage[], cards: ReadonlyMap<string, InterviewCard>, standing: number): InterviewCounts {
  const n = { ...NO_COUNTS, total: pages.length, standing, cards: { total: cards.size, left: [...cards.values()].filter(isLeft).length } };
  for (const p of pages) {
    const here = p.cards.map((id) => cards.get(id)!);
    if (here.some(isLeft)) n.left++;
    else if (here.some((c) => c.state === "unknown")) n.unknown++;
    else n.answered++;
  }
  return n;
}

/** One card on a page, or a whole group as rows. `rows`: the groups that are one page. */
function pagesOf(section: string, cards: readonly InterviewCard[], rows: ReadonlySet<string>): InterviewPage[] {
  return groupsOf(section).flatMap((g): InterviewPage[] => {
    const here = cards.filter((c) => c.group === g.id);
    if (rows.has(g.id)) return here.length ? [{ id: `rows:${g.id}`, title: g.page, group: g.id, rows: true, cards: here.map((c) => c.id) }] : [];
    return here.map((c) => ({ id: c.id, title: c.question, group: g.id, rows: false, cards: [c.id] }));
  });
}

// ---------------------------------------------------------------- one section

interface Part extends Pick<SectionBuild, "listedAs"> {
  section: InterviewSection;
  cards: PlannedCard[];
}

type Head = Pick<InterviewSection, "id" | "level" | "title"> & Partial<Pick<InterviewSection, "container" | "blocked">>;

/** A section with no cards: it is off, or it waits. */
const shut = (g: Ground, head: Head, state: Pick<InterviewSection, "state" | "waiting">): Part => ({
  section: { ...head, ...state, groups: [], pages: [], cards: [], lists: {}, counts: NO_COUNTS, ready: 0, ...draftOf(g, head.id) },
  cards: [],
  listedAs: (ref) => ref,
});

function draftOf(g: Ground, id: string): Pick<InterviewSection, "draft"> {
  const draft = own(g.i.openDrafts, id);
  return draft ? { draft } : {};
}

/** The keys of the standing questions of a section that have a stored answer. */
const standingAnswered = (g: Ground, level: InterviewLevel, container?: string): Set<string> =>
  new Set(
    Object.keys(g.i.file.answers).flatMap((id) => {
      const q = standingOf(id);
      return q && id === cardIds.standing(level, q.key, container) ? [q.key] : [];
    }),
  );

/** A section with cards. `final`: they can only be read. */
function asked(g: Ground, head: Head, state: Pick<InterviewSection, "state" | "waiting">): Part {
  const { id, level, container } = head;
  const build = buildSection(id, g, "stored");
  const planned = [...build.cards];
  const rows = new Set(groupsOf(id).flatMap((x) => (x.rows ? [x.id] : [])));
  let added = 0;
  // The choice of containers is no level of its own: no floor, and always the one page.
  if (level && (level !== "c3" || container)) {
    const none = buildSection(id, g, "none");
    // What an answer of this section opened does not count; a person someone ticked in step 1 does.
    const ids = new Set(none.cards.map((c) => c.card.id));
    const cards = none.cards.filter((c) => (c.card.step === 2 || c.card.step === 3) && !ids.has(c.card.after ?? "")).length;
    const standing = standingFor(level, cards, none.needs, none.met, standingAnswered(g, level, container?.id), build.needs);
    added = standing.added;
    const inside = container ? g.model.byId.get(container.id)! : null;
    for (const q of standing.questions) planned.push(standingCard(id, q, build, g, inside));
    const sizes = new Map<string, number>();
    for (const c of buildSection(id, g, "widest").cards) sizes.set(c.card.group, (sizes.get(c.card.group) ?? 0) + 1);
    for (const [group, n] of sizes) if (n > GROUP_PAGE_OVER) rows.add(group);
  }
  const lists = (of: Parameters<typeof listsNamed>[0]): Record<string, InterviewOption[]> => Object.fromEntries(listsNamed(of).map((name) => [name, build.lists.all(name as OptionSource)]));
  const all = lists(planned.map((p) => p.card));
  const cards = inOrder(id, planned).map((p) => finished(p, g, all, build));
  // Last, and after everything of dp's is worked out: nothing of it changes with what BMO found.
  const found = level && (level !== "c3" || container) ? inOrder(id, bmoCards(id, g, build, state.state === "open")) : [];
  cards.push(...found.map((p) => finished(p, g, all, build)));
  const byId = new Map(cards.map((c) => [c.id, c]));
  const pages = pagesOf(id, cards, rows);
  const used = new Set(pages.map((p) => p.group));
  return {
    section: {
      ...head,
      ...state,
      groups: groupsOf(id).flatMap((x) => (used.has(x.id) ? [{ id: x.id, step: x.step, title: x.title }] : [])),
      pages,
      cards,
      // A card that is in the model asks nothing any more, so its list need not be sent.
      lists: lists(cards),
      counts: countsOf(pages, byId, added),
      ready: 0, // `readyOf`
      ...draftOf(g, id),
    },
    cards: [...planned, ...found],
    listedAs: build.listedAs,
  };
}

/** BMO's questions, from the checklist, where their answers are too. None: no section. */
function bmoPart(g: Ground): Part[] {
  const cards = checkCards(g.i.bmo?.questions ?? []);
  if (!cards.length) return [];
  const [group] = groupsOf(BMO_SECTION);
  const pages = pagesOf(BMO_SECTION, cards, new Set([group!.id]));
  // They stand on one page, but each of them is a question somebody asked: a person counts those.
  const each = cards.map((c): InterviewPage => ({ id: c.id, title: c.question, group: group!.id, rows: false, cards: [c.id] }));
  const counts = countsOf(each, new Map(cards.map((c) => [c.id, c])), 0);
  const groups = [{ id: group!.id, step: group!.step, title: group!.title }];
  return [{ section: { id: BMO_SECTION, level: null, title: SECTION_TITLES.bmo, state: "open", groups, pages, cards, lists: {}, counts, ready: 0 }, cards: [], listedAs: (ref) => ref }];
}

const aboutPart = (g: Ground): Part => asked(g, { id: "about", level: null, title: SECTION_TITLES.about }, { state: "open" });

/** Whether a level is asked at all: not deeper than step 1 says, and not final. */
function levelState(g: Ground, level: InterviewLevel): Pick<InterviewSection, "state" | "waiting"> {
  if (DEPTHS.indexOf(g.i.intake.depth) < DEPTHS.indexOf(level)) return { state: "off", waiting: TEXTS.levelOff };
  return g.i.levels[level] ? { state: "final", waiting: fill(TEXTS.levelFinal, { level: level.toUpperCase() }) } : { state: "open" };
}

function c1Part(g: Ground): Part {
  const blocked = !g.own.sure ? TEXTS.whichSystem : g.own.id === null && !g.own.name ? TEXTS.nameFirst : undefined;
  return asked(g, { id: "c1", level: "c1", title: SECTION_TITLES.c1, ...(blocked ? { blocked } : {}) }, levelState(g, "c1"));
}

function c2Part(g: Ground): Part {
  const head: Head = { id: "c2", level: "c2", title: SECTION_TITLES.c2 };
  const state = levelState(g, "c2");
  if (state.state === "off") return shut(g, head, state);
  if (state.state === "open" && g.own.id === null)
    return shut(g, head, { state: "waiting", waiting: g.own.sure ? fill(TEXTS.waitsForSystem, { system: g.own.name || "the system" }) : TEXTS.whichSystem });
  return asked(g, head, state);
}

/** The container an answer of C3 is about: the one its ID names, else that of the folder, the file or the component in it. */
function containerAt(g: Ground, id: string): string | undefined {
  const parts = familyOf(rowCard(id) ?? id)?.parts;
  if (!parts) return undefined;
  if (parts.object !== undefined) return parts.object.startsWith("c3:") ? containerAt(g, parts.object) : undefined;
  if (parts.container !== undefined) return parts.container;
  /** An end of a line as `cardIds.componentLine` has it: a folder, a file, `el:<ID>`, or a card without its "c3:". */
  const end = (text: string): string | undefined =>
    /^(ask|layers):/.test(text) ? containerAt(g, `c3:${text}`) : text.startsWith("el:") ? (g.model.byId.get(text.slice(3))?.parent ?? undefined) : g.model.homeOf(text)?.id;
  return [parts.folder, parts.parent, parts.from, parts.to].map((x) => (x === undefined ? undefined : end(x))).find((x) => x !== undefined);
}

/** Containers with a stored answer inside: they keep their section, ticked or not. */
function startedInside(g: Ground): Set<string> {
  const out = new Set<string>();
  for (const section of g.bmoAnswered.keys()) if (section.startsWith("c3:")) out.add(section.slice(3));
  for (const id of Object.keys(g.i.file.answers)) {
    if (!id.startsWith("c3:") || id === cardIds.choose) continue;
    const home = containerAt(g, id);
    if (home !== undefined) out.add(home);
  }
  return out;
}

/** Why the section of a container cannot be built: the last scan did not look for the parts of this one, or with other folders added back. */
function scanFirst(g: Ground, c: InterviewObject): string | undefined {
  const scan = additionsOf(g.i.evidence).inputs;
  const roots = new Set(scan.roots);
  const [was, is] = [new Set(scan.addBack), new Set(g.i.inputs.addBack)];
  const other = [...was, ...is].some((f) => was.has(f) !== is.has(f) && g.model.homeOf(f)?.id === c.id);
  // A hidden folder is not walked, so no scan ever has it among its roots.
  const looked = c.codePaths.every((p) => (p === TOP ? roots.has(TOP) : !trimSlashes(p) || isHidden(trimSlashes(p)) || roots.has(trimSlashes(p))));
  return looked && !other ? undefined : fill(TEXTS.scanFirst, { container: c.name });
}

const UNPLACED_SHOWN = 50;

function c3Parts(g: Ground): Part[] {
  const head: Head = { id: "c3", level: "c3", title: SECTION_TITLES.c3 };
  const state = levelState(g, "c3");
  const { offered, lost } = containersWithCode(g);
  const loose = [...g.ev.folders.keys()].filter((f) => g.model.homeOf(f) === null).sort(cmp);
  const unplaced = loose.length ? { unplaced: loose.slice(0, UNPLACED_SHOWN) } : {};
  if (state.state === "off") return [shut(g, head, state)];
  if (!offered.length) {
    const p = shut(g, head, state.state === "final" ? state : { state: "waiting", waiting: g.own.id === null && !g.own.sure ? TEXTS.whichSystem : TEXTS.waitsForContainers });
    return [{ ...p, section: { ...p.section, ...unplaced } }];
  }

  const a = answerAt(g.i, cardIds.choose);
  const ticks = a?.choice === "set" ? ticksIn(a.values?.containers) : null;
  const [yes, no] = [new Set(ticks?.yes), new Set(ticks?.no)];
  const started = startedInside(g);
  const wanted = (c: InterviewObject): boolean => yes.has(`el:${c.id}`) || (started.has(c.id) && !no.has(`el:${c.id}`) && a?.choice !== "none");
  const only = offered.length === 1 ? offered[0]!.id : null;
  const inside = g.model.containers.flatMap((c): Part[] => {
    const name = { id: c.id, name: c.name };
    const own: Head = { id: `c3:${c.id}`, level: "c3", container: name, title: fill(SECTION_TITLES.inside, { container: c.name }) };
    const other = lost.get(c.id);
    if (other) return wanted(c) ? [shut(g, own, { state: "waiting", waiting: fill(TEXTS.sameCode, { name: other.name }) })] : [];
    if (!offered.includes(c) || !(c.id === only || wanted(c))) return [];
    const blocked = scanFirst(g, c);
    return [asked(g, { ...own, ...(blocked ? { blocked } : {}) }, state)];
  });
  const parts = [...(only === null ? [asked(g, head, state)] : []), ...inside];
  if (parts[0]) parts[0] = { ...parts[0], section: { ...parts[0].section, ...unplaced } };
  return parts;
}

// ---------------------------------------------------------------- where to go on, a new scan, answers that lost their question

function rescanOf(i: InterviewInputs): string | null {
  const { inputs } = additionsOf(i.evidence);
  if (i.stale || !inputs.base) return TEXTS.rescanStale;
  if (inputs.base !== i.inputs.base) return TEXTS.rescanInputs;
  const same = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((x, n) => x === b[n]);
  return same(inputs.roots, i.inputs.roots) && same(inputs.addBack, i.inputs.addBack) ? null : TEXTS.rescanRoots;
}

function resumeOf(sections: readonly InterviewSection[]): InterviewResponse["resume"] {
  const open = sections.filter((s) => s.state === "open");
  const left = new Set(open.flatMap((s) => s.cards.filter(isLeft).map((c) => c.id)));
  /** The ones that ask more than what to write on things of main. A level that is done does not come back for that alone while another has questions. */
  const more = new Set(open.flatMap((s) => s.cards.filter((c) => isLeft(c) && !(FILLS_IN.has(familyOf(c.id)!.family.key) && c.after === undefined)).map((c) => c.id)));
  const busy = open.filter((s) => s.cards.some((c) => more.has(c.id)));
  const isOpen =
    (s: InterviewSection) =>
    (p: InterviewPage | undefined): boolean =>
      p?.cards.some((c) => (busy.some((x) => x !== s) ? more : left).has(c)) ?? false;
  let newest: { at: string; section: InterviewSection; card: string } | null = null;
  for (const section of open) for (const c of section.cards) if (c.answer && (!newest || c.answer.at >= newest.at)) newest = { at: c.answer.at, section, card: c.id };
  if (newest) {
    const { section, card } = newest;
    const at = section.pages.findIndex((p) => p.cards.includes(card));
    // The page itself comes last: a page of rows can hold more.
    const next = section.pages.map((_, n) => section.pages[(at + 1 + n) % section.pages.length]).find(isOpen(section));
    if (next) return { section: section.id, page: next.id };
  }
  for (const s of open) {
    const page = s.pages.find(isOpen(s));
    if (page) return { section: s.id, page: page.id };
  }
  return null;
}

/** Families whose card asks for what is empty on main, when the thing is there: nothing else waits for it. */
const FILLS_IN: ReadonlySet<FamilyKey> = new Set(["~about", "~label"]);

/** Families whose card rests on something the scan found. */
const SCANNED: ReadonlySet<FamilyKey> = new Set(["c1:system", "c1:host", "c1:var", "c1:webhook", "c1:dep", "c2:part", "c2:folder", "c2:line", "c3:part", "c3:line", "c3:layers"]);

/** The answers whose question the scan has no reason for any more. `shown`: the cards of the plan. */
function droppedOf(g: Ground, shown: ReadonlySet<string>): InterviewDropped[] {
  const { i } = g;
  const gone = Object.entries(i.file.answers).filter(([id]) => !shown.has(id) && SCANNED.has(familyOf(id)?.family.key ?? "standing"));
  if (!gone.length) return [];
  // The whole scan: what the intake closes is not lost.
  const ev = i.evidence === i.open ? g.ev : evidenceIndex(i.evidence);
  const there = foundIn(ev, i);
  return gone.flatMap(([id, a]) => (there(id) ? [] : [{ id, choice: a.choice, by: a.by, at: a.at }])).sort((a, b) => cmp(a.id, b.id));
}

/** Whether the scan (or the intake, for a service a person named) still has what a card is about. */
function foundIn(ev: EvidenceIndex, i: InterviewInputs): (id: string) => boolean {
  const packages = new Set(ev.more.unknownDependencies.map((d) => `${d.ecosystem}:${d.name}`));
  for (const s of i.intake.services) for (const [ecosystem, names] of Object.entries(s.match)) for (const n of names ?? []) packages.add(`${ecosystem}:${n}`);
  const layers = new Set([...ev.folders.keys()].map(dirOf));
  let lines: ReadonlySet<string> | null = null;
  return (id) => {
    const { family, parts } = familyOf(id)!;
    switch (family.key) {
      case "c1:system":
        return ev.systems.has(parts.system!) || i.intake.services.some((s) => s.system === parts.system);
      case "c1:host":
        return ev.hosts.has(parts.host!);
      case "c1:var":
        return ev.variables.has(parts.variable!);
      case "c1:webhook":
        return ev.webhooks.has(parts.route!);
      case "c1:dep":
        return packages.has(`${parts.ecosystem}:${parts.name}`);
      case "c2:part":
        return ev.parts.has(id);
      case "c2:folder":
        // Below the top level it is the build file there that asks.
        return parts.folder === TOP ? ev.sources.direct(TOP) > 0 : ev.sources.count(parts.folder!) > 0 && (!parts.folder!.includes("/") || ev.packages.has(parts.folder!));
      case "c3:part":
        return ev.folders.has(parts.folder!);
      case "c3:layers":
        return layers.has(parts.parent!);
      default:
        // What main has or a person typed, and no scan found, is not the scan's to lose.
        return /(^|>)(el:|ask:|layers:[^>]*#)/.test(`${parts.from}>${parts.to}`) || (lines ??= linesFound(ev, i)).has(id);
    }
  };
}

/** The ID of every line the scan shows, between the parts themselves and between what a person said they are part of. */
function linesFound(ev: EvidenceIndex, i: InterviewInputs): Set<string> {
  const into = new Map<string, string>();
  for (const [id, a] of Object.entries(i.file.answers)) {
    const which = a.values?.which;
    if ((a.choice === "same" || a.choice === "part") && typeof which === "string" && which.startsWith("card:")) into.set(id, which.slice(5));
  }
  for (const s of ev.shared) {
    const a = answerAt(i, cardIds.shared(s.what));
    const keep = a?.choice === "one" && typeof a.values?.keep === "string" ? a.values.keep.replace(/^card:/, "") : null;
    if (keep !== null) for (const p of s.parts) if (p.id !== keep) into.set(p.id, keep);
  }
  const names = (id: string): string[] => {
    const out = [id];
    for (let at = into.get(id); at !== undefined && !out.includes(at); at = into.get(at)) out.push(at);
    const layers = id.startsWith("c3:") ? cardIds.layers(dirOf(id.slice(3))) : "";
    if (layers && answerAt(i, layers)?.choice === "one") out.push(layers);
    return out.map((x) => x.slice(3));
  };
  const out = new Set<string>();
  for (const l of ev.more.composeLinks) for (const a of names(cardIds.part(partKey(l.from)))) for (const b of names(cardIds.part(partKey(l.to)))) out.add(cardIds.partLine(a, b));
  for (const [from, to] of [...i.evidence.imports, ...ev.more.fileImports])
    for (const a of names(cardIds.component(from))) for (const b of names(cardIds.component(to))) out.add(cardIds.componentLine(a, b));
  // A folder a person made a part of (`c2:folder`) is an end like any part.
  const folders = Object.keys(i.file.answers).flatMap((id) => (familyOf(id)?.family.key === "c2:folder" ? [{ id, folder: familyOf(id)!.parts.folder!, facts: [] }] : []));
  for (const [system, facts] of ev.systems)
    for (const p of [...ev.parts.values(), ...folders]) {
      const { folder } = p;
      const near = facts.some((f) => p.facts.some((x) => x.path === f.path) || (folder !== null && (folder === TOP || f.path.startsWith(`${folder}/`))));
      if (near) for (const a of names(p.id)) out.add(cardIds.partLine(a, `system:${system}`));
    }
  return out;
}

// ---------------------------------------------------------------- what the answers say of the candidates

/** `card`: whose answer says so. */
interface Said {
  outcome: InterviewOutcome;
  card: string;
}

const KINDS_OF: Partial<Record<FamilyKey, readonly ModelObject["kind"][]>> = {
  "c1:system": ["softwareSystem", "person"],
  "c1:host": ["softwareSystem", "person"],
  "c2:part": ["container"],
  "c3:part": ["component"],
};

function outcomes(file: InterviewFile, open: Evidence, model: InterviewModel): Map<string, Said> {
  const out = new Map<string, Said>();
  const byId = new Map(model.elements.map((e) => [e.id, e]));
  let found: Set<string> | null = null;
  /** The candidates and folders of the scan, as card IDs. */
  const candidates = (): Set<string> => (found ??= new Set(open.facts.flatMap((f) => (f.level === "c2" ? [cardIds.part(partKey(f.name))] : f.level === "c3" ? [cardIds.component(f.path)] : []))));
  const says = (id: string) => {
    const a = own(file.answers, id);
    return a && choiceOf(id, a.choice);
  };
  /** Whether the part an answer names is still there, and no part of a third one itself. */
  const stands = (which: string): boolean => {
    if (which.startsWith("el:")) return byId.has(which.slice(3));
    const id = which.replace(/^card:/, "");
    if (says(id)?.rejects) return false;
    const by = rowCard(id);
    const typed = by === null ? undefined : own(file.answers, by);
    if (typed && (typedThings(by!, typed).some((t) => t.key === id) || ticksIn(typed.values?.files)?.yes.includes(rowIn(id)!))) return true;
    return byId.has(own(file.made, id) ?? "") || candidates().has(id) || (says(id)?.writes.includes("object") ?? false);
  };

  let index: EvidenceIndex | null = null;
  for (const [id, a] of Object.entries(file.answers)) {
    const ref = familyOf(id);
    const choice = ref && choiceOf(id, a.choice);
    if (!ref || !choice) continue;
    const text = (key: string): string => (typeof a.values?.[key] === "string" ? (a.values[key] as string) : "");
    if (ref.family.key === "c1:webhook" && choice.key === "system") {
      const caller = callerOf(file, byId, id, text("who"));
      if (caller) out.set(id, { outcome: { element: caller.id }, card: id });
    }
    if (!choice.rejects) continue;
    if (ref.family.key === "c2:shared") {
      const group = (index ??= evidenceIndex(open)).shared.find((s) => s.what === ref.parts.shared);
      const kept = group?.parts.find((p) => `card:${p.id}` === text("keep"));
      // The mark is made of the services alone: with another one in the list the answer says nothing of it.
      if (group && kept && a.of === sharedMark(group)) for (const p of group.parts) if (p !== kept) out.set(p.id, { outcome: "rejected", card: id });
    } else if (!(choice.key === "same" || choice.key === "part") || !choice.fields?.length || stands(text("which"))) out.set(id, { outcome: "rejected", card: id });
  }
  // Only an answer about a part can settle another one.
  if ([...out.keys()].some((id) => familyOf(id)?.family.key === "c2:part")) {
    const joined = new Set([...out].flatMap(([id, by]) => (familyOf(by.card)?.family.key === "c2:shared" ? [id] : [])));
    for (const [id, first] of settledTraces((index ?? evidenceIndex(open)).parts.values(), file, (x) => joined.has(x))) out.set(id, { outcome: "rejected", card: first.id });
  }
  for (const [card, element] of Object.entries(file.made)) {
    const kinds = card.includes("#") ? undefined : KINDS_OF[familyOf(card)?.family.key ?? "standing"];
    const e = byId.get(element);
    if (e && kinds?.includes(e.kind)) out.set(card, { outcome: { element }, card });
  }
  return out;
}

/**
 * What the answers say of the analysis' candidates (`AnalyseState.outcomes`), by candidate ID. It runs before the plan, so it
 * knows no fingerprint: a rejection holds until its `which` or `keep` is gone (for `c2:shared` until the list of services
 * changes: the `of` of that card is made of the list alone, so `open` is enough to tell). `model`: only elements that are there count as `{element}`. An answer of no known
 * family says nothing.
 */
export function outcomesOf(file: InterviewFile, open: Evidence, model: InterviewModel): Readonly<Record<string, InterviewOutcome>> {
  return Object.fromEntries([...outcomes(file, open, model)].map(([id, s]) => [id, s.outcome]));
}

/** The summary when there is no plan. */
export const noQuestions = (): InterviewSummary => ({ questions: 0, levels: { about: NO_COUNTS, c1: NO_COUNTS, c2: NO_COUNTS, c3: NO_COUNTS }, problem: null });

/** `ImportOverview.interview` and `rejected`. */
export function interviewSummary(plan: InterviewPlan, i: InterviewInputs, problem: string | null): { interview: InterviewSummary; rejected: InterviewRejected[] } {
  // BMO's questions are no part of step 1, though they have no level either.
  const sum = (level: InterviewLevel | null): InterviewCounts =>
    plan.sections
      .filter((s) => s.level === level && s.id !== BMO_SECTION)
      .reduce<InterviewCounts>(
        (n, { counts: c }) => ({
          total: n.total + c.total,
          answered: n.answered + c.answered,
          unknown: n.unknown + c.unknown,
          left: n.left + c.left,
          standing: n.standing + c.standing,
          cards: { total: n.cards.total + c.cards.total, left: n.cards.left + c.cards.left },
        }),
        NO_COUNTS,
      );
  const said = outcomes(i.file, i.open, i.model);
  const rejected = i.analysis.levels.flatMap((l) =>
    l.items.flatMap((c): InterviewRejected[] => {
      const card = c.status === "rejected" ? said.get(c.id)?.card : undefined;
      return card === undefined || c.level === "c4" ? [] : [{ id: c.id, level: c.level, name: c.name === TOP ? i.rootName : c.name, by: answerAt(i, card)?.by ?? null }];
    }),
  );
  return {
    interview: {
      questions: plan.sections.filter((s) => s.state === "open").reduce((n, s) => n + s.counts.left, 0),
      levels: { about: sum(null), c1: sum("c1"), c2: sum("c2"), c3: sum("c3") },
      problem,
    },
    rejected: rejected.sort((a, b) => cmp(a.id, b.id)),
  };
}

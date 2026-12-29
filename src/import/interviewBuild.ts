/**
 * Makes the draft of one section of the interview (COD-17): the plan, the import file, then the importer every import goes
 * through. The accepts are written inside `importToDraft`, so a failure at any point leaves no draft behind.
 */

import type { CodeSource } from "../core/codeFiles.js";
import type { Drafts } from "../core/drafts.js";
import { ModelError } from "../core/modelEdits.js";
import type { Project } from "../core/project.js";
import { isoDay } from "../shared/decisionAlerts.js";
import type { FieldError, ImportReport, InterviewBuildResult, InterviewSection, ReviewItem } from "../shared/types.js";
import { cardsToBuild, importFileFrom, type InterviewBuild } from "./fromInterview.js";
import { ImportRejected, importToDraft, ImportUnchanged, type ImportResult } from "./importer.js";
import { loadInterview, type LoadedInterview } from "./importStatus.js";
import type { InterviewInputs, InterviewPlan } from "./interview.js";
import { BMO_SECTION, familyOf, fill, isFromBmo } from "./interviewFamilies.js";
import { writeInterview } from "./interviewState.js";
import { TEXTS } from "./interviewTexts.js";
import { readReview } from "./review.js";
import { parseImportFile, pointer } from "./schema.js";

/** Not built: the HTTP status and what the answer holds besides `detail` (409: `draftId`, `title`; 422: `errors`, `warnings`, `held`). */
export class InterviewBuildRefused extends ModelError {
  constructor(
    message: string,
    readonly status: 409 | 422,
    readonly body: Readonly<Record<string, unknown>> = {},
  ) {
    super(message);
    this.name = "InterviewBuildRefused";
  }
}

export interface InterviewBuildOptions {
  section: string;
  /** Who builds: `by` of every accepted item (signed-in name, else the git name). */
  by: string | null;
  /** The draft's author (the signed-in name; left out: the Drafts' author). */
  author?: string | null;
  /** ISO time. */
  now: string;
}

/** Refused while the section's last draft is open; a discarded or an applied one counts as none (`InterviewFile.drafts`). */
export function buildInterviewDraft(project: Project, drafts: Drafts, code: CodeSource, o: InterviewBuildOptions): InterviewBuildResult {
  return drafts.saving(() => buildFromLoaded(drafts, code, loadInterview(project, drafts), o));
}

/** The build, from a plan that is there. */
export function buildFromLoaded(drafts: Drafts, code: CodeSource, l: LoadedInterview, o: InterviewBuildOptions): InterviewBuildResult {
  const { plan, inputs, section } = open(l, o.section);
  const b = importFileFrom(plan, inputs, section.id, o.by);
  const held = b.held.length ? { held: b.held } : {};
  if (!b.file.objects.length && !b.file.relationships.length) throw new InterviewBuildRefused(b.held.length ? TEXTS.onlyHeld : TEXTS.nothingReady, 422, held);
  const gone = withoutGone(b, plan, code);
  // The file goes through the same reader as one from outside, so no limit of the format is passed here in silence.
  const { file, errors } = parseImportFile(JSON.stringify(b.file));
  if (!file) throw refusedBy(errors, [], b);

  const root = drafts.main.root;
  const title = freeTitle(drafts, section);
  let made: ImportResult;
  try {
    made = importToDraft(drafts, file, {
      title,
      ...(o.author === undefined ? {} : { author: o.author }),
      date: isoDay(new Date(o.now)),
      code,
      evidence: inputs.evidence,
      seeds: b.seeds,
      replaceFields: b.replace,
      settled: b.settled,
      refuseUnchanged: TEXTS.nothingNew,
      finish: (draftId) => {
        const last = Object.hasOwn(l.file.drafts, section.id) ? l.file.drafts[section.id] : undefined;
        const draft = { draftId, at: o.now, ...(last ? { before: last.at } : {}) };
        writeInterview(root, { ...l.file, drafts: { ...l.file.drafts, [section.id]: draft }, made: { ...l.file.made, ...b.made } });
      },
    });
  } catch (e) {
    if (e instanceof ImportRejected) throw refusedBy(e.errors, e.warnings, b);
    if (e instanceof ImportUnchanged) {
      // What the checks left out (key code of a file that is gone) is why its answer is left.
      const left = cardsToBuild(plan, inputs, section.id).cards;
      const why = e.warnings.flatMap((w) => cardsAt(b, w.pointer, (c) => left.has(c) && !b.held.some((h) => h.card === c)).map((card) => ({ card, why: w.message })));
      // The first reason is enough: the checks can say one thing in two ways.
      const all = [...b.held, ...why.filter((x, n) => why.findIndex((y) => y.card === x.card) === n)];
      throw new InterviewBuildRefused(all.length ? TEXTS.onlyHeld : e.message, 422, all.length ? { held: all } : {});
    }
    if (e instanceof ModelError) throw new InterviewBuildRefused(e.message, 422, held);
    throw e;
  }

  const items = Object.values(readReview(drafts.main.dir, made.draftId)?.items ?? {});
  const accepted = items.filter((x) => x.decision === "accepted");
  return {
    ...made,
    warnings: [...gone, ...made.warnings].flatMap(forPerson(b)),
    section: section.id,
    title,
    accepted: accepted.length,
    pending: items.length - accepted.length,
    unchecked: accepted.filter((x) => x.level === "unverified").map(nameIn(b, inputs)),
    unchanged: unchangedCards(b, new Set(items.map((x) => x.pointer)), made.report),
    held: b.held,
  };
}

/**
 * Takes the code paths that are gone off what BMO found: only a scan can say of them that they are there, and nobody can change them
 * on the card. Without this a folder with a new name would stop the draft of the whole section. Returns what to say of each.
 */
function withoutGone(b: InterviewBuild, plan: InterviewPlan, code: CodeSource): FieldError[] {
  return b.file.objects.flatMap((o, n) => {
    const at = pointer("/objects", n);
    const found = b.seeds.get(at)!.cards.filter((c) => isFromBmo(familyOf(c)?.family.key));
    const gone = found.flatMap((c) => plan.proposals.get(c)?.object?.codePaths ?? []).filter((p, k, all) => p !== "." && all.indexOf(p) === k && o.codePaths?.includes(p) && !code.kind(p));
    if (!o.codePaths || !gone.length) return [];
    o.codePaths = o.codePaths.filter((p) => !gone.includes(p));
    if (!o.codePaths.length) delete o.codePaths;
    return gone.map((path) => ({ pointer: at, message: fill(TEXTS.pathGone, { path, name: o.name }) }));
  });
}

/** The section to build, or why it cannot be built now. */
function open(l: LoadedInterview, id: string): { plan: InterviewPlan; inputs: InterviewInputs; section: InterviewSection } {
  const { plan, inputs } = l;
  const no = (why: string): InterviewBuildRefused => new InterviewBuildRefused(why, 422);
  if (l.problem) throw no(l.problem);
  if (!plan || !inputs) throw no(TEXTS.noScan);
  if (id === "about") throw no(TEXTS.aboutHasNoDraft);
  if (id === BMO_SECTION) throw no(TEXTS.bmoHasNoDraft);
  const section = plan.sections.find((s) => s.id === id);
  // `c3` only asks which containers to look inside.
  if (!section?.level || (section.level === "c3" && !section.container)) throw no(section?.waiting ?? TEXTS.noSuchCard);
  const draft = Object.hasOwn(inputs.openDrafts, id) ? inputs.openDrafts[id] : undefined;
  if (draft) throw new InterviewBuildRefused(fill(TEXTS.draftOpen, { title: draft.title }), 409, { ...draft });
  if (section.state !== "open") throw no(section.waiting ?? TEXTS.nothingReady);
  if (section.blocked) throw no(section.blocked);
  if (!section.ready) throw no(section.idle ?? TEXTS.nothingReady);
  return { plan, inputs, section };
}

/** What to call an item of the review in a list: a line with its two ends, since many have the same label. */
function nameIn(b: InterviewBuild, i: InterviewInputs): (item: ReviewItem) => string {
  const names = new Map([...i.model.elements, ...b.file.objects].map((o) => [o.id, o.name]));
  const lines = new Map(b.file.relationships.map((l, n) => [pointer("/relationships", n), `${names.get(l.source) ?? l.source} → ${names.get(l.target) ?? l.target}: ${l.description}`]));
  return (item) => lines.get(item.pointer) ?? item.name;
}

/** The questions to send a person to for what is said at a JSON pointer: each that has this key code file or evidence, else the first behind the entry. `of`: only among these. */
function cardsAt(b: InterviewBuild, at: string, of: (card: string) => boolean = () => true): string[] {
  const to = (n: number): string => at.split("/").slice(0, n).join("/");
  return b.from.get(to(5))?.filter(of) ?? b.seeds.get(to(3))?.cards.filter(of).slice(0, 1) ?? [];
}

/** A warning for the person who answered: where it stands in a file they never see says nothing, the card it comes from does. */
const forPerson =
  (b: InterviewBuild) =>
  (w: FieldError): (FieldError & { card?: string })[] => {
    const said = { pointer: "", message: w.message };
    const cards = cardsAt(b, w.pointer);
    return cards.length ? cards.map((card) => ({ ...said, card })) : [said];
  };

/** The errors of the file, each with the card it comes from. */
function refusedBy(errors: readonly FieldError[], warnings: readonly FieldError[], b: InterviewBuild): InterviewBuildRefused {
  const withCard = (e: FieldError) => {
    const card = cardsAt(b, e.pointer)[0];
    return card === undefined ? e : { ...e, card };
  };
  return new InterviewBuildRefused(new ImportRejected([...errors]).message, 422, {
    errors: errors.map(withCard),
    warnings: warnings.flatMap(forPerson(b)),
    ...(b.held.length ? { held: b.held } : {}),
  });
}

/** "Import C1 (interview)", with a number behind it when a draft has that title already. */
function freeTitle(drafts: Drafts, section: InterviewSection): string {
  const what = section.level!.toUpperCase();
  const title = `Import ${section.container ? `${what} ${section.container.name}` : what} (interview)`;
  const taken = new Set(drafts.list().map((d) => d.title));
  let n = 1;
  while (taken.has(n === 1 ? title : `${title} (${n})`)) n++;
  return n === 1 ? title : `${title} (${n})`;
}

/** The cards that changed nothing: the model has what they say. One whose value was kept from the model is in `report.kept`, with the reason. */
function unchangedCards(b: InterviewBuild, changed: ReadonlySet<string>, report: ImportReport): string[] {
  const kept = new Set(report.kept.map((k) => k.id));
  const ids = new Map<string, string | undefined>([...b.file.objects.map((x, n) => [`/objects/${n}`, x.id] as const), ...b.file.relationships.map((x, n) => [`/relationships/${n}`, x.id] as const)]);
  const did = new Set([...b.seeds].flatMap(([at, s]) => (changed.has(at) || kept.has(ids.get(at) ?? "") ? s.cards : [])));
  return [...new Set([...b.idle, ...[...b.seeds.values()].flatMap((s) => s.cards)])].filter((c) => !did.has(c)).sort();
}

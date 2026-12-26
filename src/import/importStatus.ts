/**
 * What the import routes and the `dp scan` command share (COD-02): the scan of a project, the analysis as it
 * stands now, the summary of the import drafts, the ignore list, the finalize rule, and the disk work of the
 * guided interview (COD-17). Nothing here reads the network or calls a model.
 *
 * `evidence.json` and `analysis.json` are written by a scan. The analysis shown at other times is computed
 * again from the stored evidence and the model as it is now (cheap, no file walk), so accepting an import draft
 * shows at once in the numbers.
 */

import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { ChecklistStore, checklistPath } from "../core/checklist.js";
import { diskCodeOf, type CodeSource } from "../core/codeFiles.js";
import { atomicWrite, isHidden, lineBreaksAsSpaces, terminalLine, trimSlashes } from "../core/util.js";
import { logError } from "../core/logContext.js";
import type { Drafts } from "../core/drafts.js";
import { buildIndex, ModelError } from "../core/modelEdits.js";
import type { Project } from "../core/project.js";
import { projectErrors } from "../core/cliReports.js";
import { isoDay } from "../shared/decisionAlerts.js";
import { leftWords } from "../shared/interviewWords.js";
import type {
  Analysis,
  EvidenceSummary,
  FieldError,
  ImportDraftSummary,
  ImportOverview,
  InterviewBmo,
  InterviewResponse,
  InterviewSaveResult,
  ReviewDecision,
  ReviewLevel,
  ScanLevel,
  ScanMetricsResponse,
} from "../shared/types.js";
import { SCAN_CUTS } from "../shared/types.js";
import { analyse, canFinalize, defaultState, readState, snapshotModel, writeAnalysis, writeState, type ImportState, type InterviewOutcome } from "./analysis.js";
import { intakeData, intakeErrorText, intakeLoosened, intakePath, loosenedText, readIntake, unreadableFile, writeIntake, type Intake } from "./intake.js";
import { lowConfidence, readImportFile, readReview } from "./review.js";
import { additionsOf, evidencePath, isStale, LEVELS, readEvidence, scanInputs, scanRepo, writeEvidence, type Evidence } from "./scan.js";
import { interviewModel, interviewSummary, noQuestions, outcomesOf, planInterview, type InterviewInputs, type InterviewPlan } from "./interview.js";
import { cardIds, familyOf, fill, NAME_CHARS, nameSlug } from "./interviewFamilies.js";
import {
  foldersAddedBack,
  INTERVIEW_LIMITS,
  interviewText,
  mergeInterview,
  movedToSystems,
  parseSave,
  readInterview,
  withoutRejection,
  withRejected,
  writeInterview,
  type CodeLook,
  type InterviewFile,
  type KnownPackage,
  type MergeInput,
} from "./interviewState.js";
import { TEXTS } from "./interviewTexts.js";
import { ledgerPath, readLedger } from "./lastImport.js";
import { openOnly } from "./openOnly.js";
import { scanMetrics, TooManyFolders } from "./scanMetrics.js";
import { projectCodeGate } from "../assistant/fileGate.js";
import { readManifest } from "../assistant/handoffBackend.js";
import { readKept } from "../assistant/interviewBmo.js";
import { notShown, suggest, type Suggested } from "../assistant/interviewSuggest.js";
import { redactText, secretIn } from "../assistant/redact.js";
import { estimateCost, llmConfigured, readSettings, type Credentials } from "../assistant/settings.js";

/** How many skipped folders a summary carries (the rest is counted). */
const SKIPPED_SHOWN = 200;

export function evidenceSummary(ev: Evidence): EvidenceSummary {
  const more = additionsOf(ev);
  const facts: Record<ScanLevel, number> = { c1: 0, c2: 0, c3: 0, c4: 0 };
  for (const f of ev.facts) facts[f.level]++;
  return {
    facts,
    files: { total: ev.files.total, byLanguage: ev.files.byLanguage, notAnalysable: ev.files.notAnalysable, binary: ev.files.binary, skipped: ev.files.skipped.length },
    imports: ev.imports.length,
    ambiguousImports: ev.ambiguous.count,
    stale: isStale(ev),
    notParsed: ev.notParsed,
    limits: ev.limits,
    unknownDependencies: more.unknownDependencies.length,
    skippedComponents: more.skippedComponents.slice(0, SKIPPED_SHOWN),
    skippedComponentsTotal: more.skippedComponents.length,
  };
}

const LEVEL_OF_KIND: Record<string, ScanLevel> = { person: "c1", softwareSystem: "c1", container: "c2", component: "c3" };
const RANK: Record<ScanLevel, number> = { c1: 0, c2: 1, c3: 2, c4: 3 };

/** The import draft ids with their review states (drafts that are not import drafts, or whose review cannot be read, are left out). */
function importDrafts(drafts: Drafts): { id: string; title: string; author: string | null; review: NonNullable<ReturnType<typeof readReview>> }[] {
  const out = [];
  for (const d of drafts.list()) {
    try {
      const review = readReview(drafts.main.dir, d.id);
      if (review) out.push({ id: d.id, title: d.title, author: d.author ?? null, review });
    } catch {
      /* an unreadable review: the draft is shown as an ordinary draft */
    }
  }
  return out;
}

/** The C4 level a review item belongs to (objects by kind, relationships by their deeper end); `fallback` for an item no longer in the draft. */
function levelOfItem(key: string, ws: ReturnType<typeof buildIndex> | null, fallback: ScanLevel): ScanLevel {
  const i = key.indexOf(":");
  const kind = key.slice(0, i);
  const id = key.slice(i + 1);
  if (!ws) return fallback;
  if (kind === "object" && ws.elements.has(id)) return LEVEL_OF_KIND[ws.kindOf(id)] ?? fallback;
  if (kind === "relationship" && ws.relationships.has(id)) {
    const r = ws.relationships.get(id)!;
    const a = LEVEL_OF_KIND[ws.kindOf(r.sourceId)] ?? fallback;
    const b = LEVEL_OF_KIND[ws.kindOf(r.destinationId)] ?? fallback;
    return RANK[a] >= RANK[b] ? a : b;
  }
  return fallback;
}

/** Items waiting for an explicit accept (pending and unverified) across the import drafts, per C4 level. */
export function lowConfidenceByLevel(drafts: Drafts): Partial<Record<ScanLevel, number>> {
  const out: Partial<Record<ScanLevel, number>> = {};
  for (const d of importDrafts(drafts)) {
    const keys = lowConfidence(d.review);
    if (!keys.length) continue;
    let idx: ReturnType<typeof buildIndex> | null = null;
    try {
      idx = buildIndex(drafts.get(d.id).workspace);
    } catch {
      /* the draft has a model problem: items count at the file's level */
    }
    const fileLevel = readImportFile(drafts.main.dir, d.id)?.level;
    const fallback: ScanLevel = fileLevel && fileLevel !== "all" ? fileLevel : "c3";
    for (const k of keys) {
      const l = levelOfItem(k, idx, fallback);
      out[l] = (out[l] ?? 0) + 1;
    }
  }
  return out;
}

export function importDraftSummaries(drafts: Drafts): ImportDraftSummary[] {
  return importDrafts(drafts).map((d) => {
    const byLevel: Record<ReviewLevel, number> = { verified: 0, partly: 0, unverified: 0 };
    const byDecision: Record<ReviewDecision, number> = { pending: 0, accepted: 0, rejected: 0 };
    for (const i of Object.values(d.review.items)) {
      byLevel[i.level]++;
      byDecision[i.decision]++;
    }
    return { draftId: d.id, title: d.title, author: d.author, byLevel, byDecision, lowConfidence: lowConfidence(d.review).length, total: Object.keys(d.review.items).length };
  });
}

/** The scans last asked for, by project folder. Every look at the page needs one, and evidence.json can have many MB. Nobody changes one. */
const lastRead = new Map<string, { stamp: string; evidence: Evidence; mark?: string }>();
const KEPT = 4;

/** Leaves the last `KEPT` of a map that is kept by project folder. */
function keepLast(map: Map<string, unknown>): void {
  for (const oldest of map.keys()) {
    if (map.size <= KEPT) break;
    map.delete(oldest);
  }
}

/** `readEvidence`, read again only when the file on disk is another one. */
function storedEvidence(root: string): Evidence | null {
  const file = evidencePath(root);
  let stamp: string;
  try {
    const st = fs.statSync(file);
    stamp = `${st.mtimeMs}:${st.ctimeMs}:${st.size}:${st.ino}`;
  } catch {
    lastRead.delete(root);
    return null;
  }
  const known = lastRead.get(root);
  lastRead.delete(root);
  if (known?.stamp === stamp) {
    lastRead.set(root, known);
    return known.evidence;
  }
  const evidence = readEvidence(root);
  if (!evidence) return null;
  lastRead.set(root, { stamp, evidence });
  keepLast(lastRead);
  return evidence;
}

/** Which scan it is: the sha1 of the bytes of evidence.json. An answer of BMO's keeps it, to say that the code was scanned again since. "" before the first scan. */
export function scanMark(root: string): string {
  if (!storedEvidence(root)) return "";
  const known = lastRead.get(root)!;
  return (known.mark ??= createHash("sha1")
    .update(fs.readFileSync(evidencePath(root)))
    .digest("hex"));
}

/** The checklists last asked for: only the files that changed are read again. They write nothing. */
const checklists = new Map<string, ChecklistStore>();

/** BMO's questions and assumptions, for the cards. */
function bmoQuestions(root: string): ReturnType<ChecklistStore["fromBmo"]> {
  const store = checklists.get(root) ?? new ChecklistStore(checklistPath(root), { readOnly: true });
  checklists.delete(root);
  checklists.set(root, store);
  keepLast(checklists);
  return store.fromBmo();
}

/** What the answers of the interview say of the candidates. `open`: `openOnly` of the scan. Nothing without a stored answer. */
export function interviewOutcomes(project: Project, open: Evidence, file: InterviewFile = readInterview(project.root).file): Readonly<Record<string, InterviewOutcome>> {
  if (!Object.keys(file.answers).length && !Object.keys(file.made).length) return {};
  return outcomesOf(file, open, interviewModel(project.workspace));
}

/** The scan without what is closed now, and the analysis of it with the model as it is now. */
function analysed(project: Project, drafts: Drafts, evidence: Evidence, intake: Intake, file: InterviewFile): Pick<InterviewInputs, "open" | "analysis" | "levels" | "ignore"> {
  const open = openOnly(evidence, intake);
  const state = readState(project.root);
  const outcomes = interviewOutcomes(project, open, file);
  const analysis = analyse(open, snapshotModel(project.workspace), intake, { ...state, lowConfidence: lowConfidenceByLevel(drafts), outcomes });
  return { open, analysis, levels: state.levels, ignore: state.ignore };
}

/** The analysis from the stored evidence and the model as it is now; null before the first scan. */
export function currentAnalysis(project: Project, drafts: Drafts, intake: Intake = readIntake(project.root).intake): { evidence: Evidence; analysis: Analysis } | null {
  const evidence = storedEvidence(project.root);
  return evidence && { evidence, analysis: analysed(project, drafts, evidence, intake, readInterview(project.root).file).analysis };
}

// ---------------------------------------------------------------- the figures of the scan (COD-12)

/** Why the intake cannot be relied on, in the words given: it is there and cannot be read, or it has errors. Null when it can. */
function intakeProblem(root: string, errors: ReturnType<typeof readIntake>["errors"], words: { unreadable: string; intakeErrors: string }): string | null {
  const unreadable = unreadableFile(intakePath(root));
  if (unreadable) return fill(words.unreadable, { file: "intake.json", reason: unreadable });
  return errors.length ? fill(words.intakeErrors, { errors: intakeErrorText(errors) }) : null;
}

const NO_FIGURES = {
  unreadable: "architecture/import/{file} cannot be read, so dp cannot tell which folders are closed and shows no figures of the scan: {reason}. Fix or remove that file.",
  intakeErrors: "The intake has problems, so dp cannot tell which folders are closed and shows no figures of the scan: {errors}.",
};

const TOO_MANY_FOLDERS = "architecture/import/evidence.json names more folders than dp works through, so there are no figures of the scan. Scan the code again.";

export const NO_SCAN_METRICS: ScanMetricsResponse = { scan: null, containers: [], outside: { files: 0, bytes: 0 }, withoutCode: [], ambiguousImports: 0, importsNotRead: {} };

/** `GET /api/metrics/scan`: the figures of the stored scan, without what the intake closes now. */
export function currentScanMetrics(root: string): ScanMetricsResponse {
  const evidence = storedEvidence(root);
  if (!evidence) return NO_SCAN_METRICS;
  const { intake, errors } = readIntake(root);
  const scan = {
    date: isoDay(fs.statSync(evidencePath(root)).mtime),
    // Evidence without the lists of a later scan names no container roots, and one made with another intake counts imports of
    // files that are closed now: only a new scan gives its figures.
    stale: isStale(evidence) || additionsOf(evidence).inputs.base !== scanInputs(intake, [], []).base,
    cut: [],
  };
  // What such an intake closes is not known, so nothing of the scan is shown (COD-03).
  const problem = intakeProblem(root, errors, NO_FIGURES);
  if (problem) return { ...NO_SCAN_METRICS, scan, problem };
  const open = openOnly(evidence, intake);
  try {
    return { scan: { ...scan, cut: SCAN_CUTS.filter((kind) => open.limits.some((l) => l.kind === kind)) }, ...scanMetrics(open, intake.settings.maxFileBytes) };
  } catch (e) {
    if (e instanceof TooManyFolders) return { ...NO_SCAN_METRICS, scan, problem: TOO_MANY_FOLDERS };
    throw e;
  }
}

// ---------------------------------------------------------------- the interview (COD-17)

/** Where the BMO settings and the credentials are: the hub's in a hub, else the project's. */
export interface LlmSettings {
  creds: Credentials;
  root: string;
}

/** `ImportOverview.bmoSize`: null when no LLM is configured, when the settings cannot be read, or before the first scan. */
export function bmoSizeFor(analysis: Analysis | null, llm: LlmSettings | null): ImportOverview["bmoSize"] {
  if (!analysis || !llm) return null;
  try {
    const s = readSettings(llm.root);
    return llmConfigured(s, llm.creds, llm.root) ? { cost: estimateCost(s, analysis.totals.tokens)?.input ?? null } : null;
  } catch {
    return null;
  }
}

export interface LoadedInterview {
  /** Why nothing can be saved or built (interview.json or intake.json cannot be read), or null. The plan is there all the same. */
  problem: string | null;
  file: InterviewFile;
  /** null before the first scan. */
  inputs: InterviewInputs | null;
  plan: InterviewPlan | null;
  /** What is there of BMO (Wave 15b). Left out while there is nothing. */
  bmo?: InterviewBmo;
  /** What each answer of BMO's gave (`Suggested.made`), for the message after it was asked. */
  made?: Suggested["made"];
}

/**
 * The one place the plan is made, for the page, a save, a build, the file routes and `dp scan`: the stored evidence (kept in
 * memory by the file's stamp), the intake, the answers, the main model and the open drafts, then what BMO says to it. Reads no code
 * file. `bmo: false`: without what BMO suggests and found, for a caller that asks only about dp's own cards.
 */
export function loadInterview(project: Project, drafts: Drafts, o: { bmo?: boolean } = {}): LoadedInterview {
  const root = project.root;
  const { intake, errors } = readIntake(root);
  const { file, problem: badAnswers } = readInterview(root);
  // What an intake with problems closes is not known, so nothing is written on top of it.
  const problem = badAnswers ?? intakeProblem(root, errors, TEXTS);
  const evidence = storedEvidence(root);
  if (!evidence) return { problem, file, inputs: null, plan: null };
  const onMain = containersOnMain(project).flat();
  const inputs: InterviewInputs = {
    evidence,
    ...analysed(project, drafts, evidence, intake, file),
    model: interviewModel(project.workspace),
    intake,
    file,
    // With no container on main the scan finds its roots by itself, so it would find the same ones again.
    inputs: scanInputs(intake, onMain.length ? onMain.map((r) => r || ".") : additionsOf(evidence).inputs.roots, foldersAddedBack(file)),
    stale: isStale(evidence),
    rootName: path.basename(project.codeRoot ?? project.root),
    ...givenName(project),
    openDrafts: openDrafts(drafts, file),
    ledger: readLedger(ledgerPath(project.dir)),
  };
  try {
    const base = planInterview(inputs);
    return { problem, file, inputs, plan: base, ...(o.bmo === false ? {} : withBmo(project, inputs, base)) };
  } catch (e) {
    // A scan result from another place can hold what no scan of this dp writes. The rest of the Import page, and a new scan, go on.
    logError("The questions of the interview could not be made.", e);
    return { problem: problem ?? fill(TEXTS.noPlan, { reason: e instanceof Error ? lineBreaksAsSpaces(e.message) : String(e) }), file, inputs, plan: null };
  }
}

/**
 * What BMO adds to dp's plan (`base`), which stays as it is: nothing while there is no answer of BMO's, no card from one and no
 * question of BMO's on the checklist. A second plan is made with what BMO found, since only the plan makes cards.
 */
function withBmo(project: Project, inputs: InterviewInputs, base: InterviewPlan): Partial<Pick<LoadedInterview, "inputs" | "plan" | "bmo" | "made">> {
  const { root } = project;
  const kept = readKept(root);
  const questions = bmoQuestions(root);
  const some = Object.keys(kept.runs).length > 0;
  if (!some && !kept.problem && !questions.length && !Object.keys(inputs.file.answers).some((id) => id.startsWith("bmo:"))) return {};
  const scan = some ? scanMark(root) : "";
  try {
    const { bmo, found, made } = suggest({ base, inputs, kept, workspace: project.workspace, scan, code: diskCodeOf(project) });
    if (!questions.length && !Object.keys(found).length) return { bmo, made };
    const now: InterviewInputs = { ...inputs, bmo: { found, questions } };
    return { inputs: now, plan: planInterview(now), bmo, made };
  } catch (e) {
    // dp's own questions go on without BMO.
    logError("What BMO said could not be added to the questions of the guided import.", e);
    return { bmo: notShown({ kept, scan }, "What BMO said cannot be shown on these questions now. Ask BMO again to replace it.") };
  }
}

/** The project's name when a person gave it one: a project made without one is called what its folder is called. */
function givenName(project: Project): { projectName?: string } {
  const name = lineBreaksAsSpaces(project.workspace.name ?? "")
    .trim()
    .slice(0, NAME_CHARS);
  const folders = [project.root, project.codeRoot ?? project.root].map((p) => nameSlug(path.basename(p)));
  return name && ![...folders, "workspace"].includes(nameSlug(name)) ? { projectName: name } : {};
}

/** The sections whose last draft is still there: a draft that was applied or discarded is gone from the list. */
function openDrafts(drafts: Drafts, file: InterviewFile): InterviewInputs["openDrafts"] {
  const made = Object.entries(file.drafts);
  if (!made.length) return {};
  const titles = new Map(drafts.list().map((d) => [d.id, d.title]));
  return Object.fromEntries(made.flatMap(([section, { draftId }]) => (titles.has(draftId) ? [[section, { draftId, title: titles.get(draftId)! }]] : [])));
}

export function interviewResponse(l: LoadedInterview): InterviewResponse {
  return {
    sections: l.plan?.sections ?? null,
    problem: l.problem,
    rescan: l.plan?.rescan ?? null,
    resume: l.plan?.resume ?? null,
    context: l.file.context,
    dropped: l.plan?.dropped ?? [],
    ...(l.bmo ? { bmo: l.bmo } : {}),
  };
}

/** The interview in numbers and the candidates rejected in it, for the import page and `dp scan`. Nothing before the first scan. */
export function interviewOverview(l: LoadedInterview): Pick<ImportOverview, "interview" | "rejected"> {
  if (!l.inputs) return { interview: null, rejected: [] };
  return l.plan ? interviewSummary(l.plan, l.inputs, l.problem) : { interview: { ...noQuestions(), problem: l.problem }, rejected: [] };
}

/** Not saved: the HTTP status, and the problems by field. */
export class InterviewRefused extends ModelError {
  constructor(
    message: string,
    readonly status: 403 | 422,
    readonly errors: FieldError[] = [],
  ) {
    super(message);
    this.name = "InterviewRefused";
  }
}

export interface SaveOptions {
  /** Who answers: the signed-in name, else the git name. */
  who: string | null;
  /** ISO time. */
  now: string;
  /** The person holds `import.final` (an answer that would loosen the intake is refused without it). */
  mayLoosen: boolean;
  /** `MergeInput.home`: only for a request that may open files on this computer. To anyone else it would tell the account's name. */
  home?: string;
}

/** How many problems a refusal lists. A person mends one at a time, and a body of 5 MB can hold a million. */
const ERRORS_LISTED = 100;
const short = (s: string, max: number): string => (s.length > max ? `${s.slice(0, max)}…` : s);

/**
 * A key or an ID of the body, as an answer may repeat it: cut, and not when it looks like a secret. That of a card stays, since
 * the page finds the card by it ("c1:dep:maven:io.jsonwebtoken:jjwt" gives no value to a token).
 */
function toldId(id: string): string {
  const seen = id.slice(0, 5_000);
  return secretIn(familyOf(seen) ? seen.replaceAll(":", "\n") : seen) === null ? short(id, INTERVIEW_LIMITS.cardId) : "(not shown)";
}

const toldOf = (errors: readonly FieldError[]): FieldError[] =>
  errors.slice(0, ERRORS_LISTED).map((e) => ({ pointer: e.pointer.split("/").map(toldId).join("/"), message: short(redactText(e.message.slice(0, 5_000)).text, 1_000) }));

/** `PUT /api/import/interview/answers`: checks the whole body, then writes intake.json, interview.json and the checklist, in that order. All or nothing. */
export function saveInterview(project: Project, drafts: Drafts, body: unknown, o: SaveOptions): InterviewSaveResult {
  const refuse = (all: FieldError[]): never => {
    const errors = toldOf(all);
    throw new InterviewRefused(short([...new Set(errors.map((e) => e.message))].slice(0, 5).join(" "), 2_000), 422, errors);
  };
  const { save, errors } = parseSave(body);
  if (errors.length) refuse(errors);
  const l = loadInterview(project, drafts);
  if (l.problem) throw new InterviewRefused(l.problem, 422);
  if (!l.plan || !l.inputs) throw new InterviewRefused(TEXTS.noScan, 422);
  const { intake } = l.inputs;
  const m: MergeInput = {
    plan: l.plan,
    intake,
    who: o.who,
    now: o.now,
    code: () => codeLook(project),
    ...(o.home !== undefined && { home: o.home }),
    ...(l.bmo && { suggestions: l.bmo.suggestions }),
  };
  const r = mergeInterview(l.file, save, m);
  if (r.errors.length) refuse(r.errors);
  const loosened = o.mayLoosen ? [] : intakeLoosened(intake, r.intake);
  if (loosened.length) throw new InterviewRefused(loosenedText(loosened), 403);
  const file = withKnown(l.inputs, r.file, r.intake, r.known, o);

  // ---- nothing is written before everything holds
  const text = interviewText(file);
  const before = JSON.stringify(intakeData(intake));
  const newIntake = JSON.stringify(intakeData(r.intake)) !== before;
  const undo = newIntake ? keepFile(intakePath(project.root)) : () => {};
  if (newIntake) writeIntake(project.root, r.intake);
  try {
    if (text !== interviewText(l.file)) writeInterview(project.root, file);
  } catch (e) {
    undo();
    throw e;
  }
  const notes = [...r.notes];
  try {
    new ChecklistStore(checklistPath(project.root)).syncInterview(r.checklist.add, r.checklist.gone, o.who ?? "");
  } catch (e) {
    // The answers are what matters, and they are saved.
    notes.push(fill(TEXTS.checklistRefused, { reason: e instanceof ModelError ? e.message : "it cannot be written." }));
  }
  return { ...interviewResponse(loadInterview(project, drafts)), skipped: r.skipped.map((s) => ({ ...s, id: toldId(s.id) })), notes };
}

/** Puts the file back as it is now. */
function keepFile(file: string): () => void {
  const was = fs.existsSync(file) ? fs.readFileSync(file) : null;
  return () => (was ? atomicWrite(file, was) : fs.rmSync(file, { force: true }));
}

/** The code folder as the answers may name it: through the gate of code search, which also closes the project's own folders. */
function codeLook(project: Project): CodeLook | { problem: string } {
  const g = projectCodeGate(project);
  return "problem" in g ? g : { closed: (rel) => g.gate.closed(rel), kind: (rel) => g.source.kind(rel) };
}

/**
 * The answers with one more for each package a person described with "know this package in every scan": the next scan finds
 * the service by it and would ask "Does this system use …?", which they just said. Its `of` is the one that card will have,
 * so it is taken from a plan made as if that scan had run. An answer that is there already stays.
 */
function withKnown({ bmo: _bmo, ...i }: InterviewInputs, file: InterviewFile, intake: Intake, known: readonly KnownPackage[], o: SaveOptions): InterviewFile {
  const fresh = known.filter((k) => !Object.hasOwn(file.answers, cardIds.system(k.system)));
  if (!fresh.length) return file;
  const byPackage = new Map(fresh.map((k) => [`${k.ecosystem}:${k.name}`, k]));
  const facts = [...i.evidence.facts];
  const unknownDependencies = additionsOf(i.evidence).unknownDependencies.filter((u) => {
    const k = byPackage.get(`${u.ecosystem}:${u.name}`);
    if (k)
      facts.push({
        id: `service-dependency:${u.path}:${u.name}`,
        level: "c1",
        kind: "service-dependency",
        name: u.name,
        path: u.path,
        ...(u.line === undefined ? {} : { line: u.line }),
        detail: `${k.category}; ${k.ecosystem} dependency`,
        system: k.system,
      });
    return !k;
  });
  const evidence: Evidence = { ...i.evidence, facts, unknownDependencies };
  const open = openOnly(evidence, intake);
  const analysis = analyse(open, i.model, intake, { ignore: [...i.ignore], levels: i.levels, outcomes: outcomesOf(file, open, i.model) });
  const plan = planInterview({ ...i, evidence, open, analysis, intake, file, inputs: { ...i.inputs, base: scanInputs(intake, [], []).base } });
  const cards = new Map(plan.sections.flatMap((s) => s.cards.map((c) => [c.id, c] as const)));
  let out = file;
  for (const k of fresh) {
    const card = cards.get(cardIds.system(k.system));
    if (!card) continue;
    const r = mergeInterview(out, { answers: { [card.id]: { choice: "yes", of: card.of } } }, { plan, intake, who: o.who, now: o.now });
    // A card that takes no answer (the system is on main by now) needs none.
    if (!r.errors.length) out = r.file;
  }
  return out;
}

/** A person rejected an item in the review of a draft: each of these cards gets the choice `rejected`, so it is asked again and never built. */
export function reopenCards(project: Project, cards: readonly string[], who: string | null, now: string): void {
  if (cards.length) changeAnswers(project, (file) => withRejected(file, cards, who, now));
}

/** They accepted it after all, or it waits again: these cards have the answers again that the rejection replaced. Answers that cannot be read stop no accept. */
export function giveBackAnswers(project: Project, cards: readonly string[]): void {
  if (cards.length && !readInterview(project.root).problem) changeAnswers(project, (file) => withoutRejection(file, cards));
}

function changeAnswers(project: Project, change: (file: InterviewFile) => InterviewFile): void {
  const { file, problem } = readInterview(project.root);
  if (problem) throw new ModelError(problem);
  const next = change(file);
  if (interviewText(next) !== interviewText(file)) writeInterview(project.root, next);
}

/** `GET /api/import`: everything the import page shows. Does not scan. `llm`: left out, nothing is said of what BMO would read. */
export function buildOverview(project: Project, drafts: Drafts, llm: LlmSettings | null = null): ImportOverview {
  project.reloadIfChanged();
  const { intake, errors } = readIntake(project.root);
  const l = loadInterview(project, drafts);
  const analysis = l.inputs?.analysis ?? null;
  return {
    // Its notes and left-out folders have paths, so it is about what is open too.
    evidence: l.inputs ? evidenceSummary(l.inputs.open) : null,
    analysis,
    intake,
    intakeErrors: errors,
    state: readState(project.root),
    handoff: readManifest(project.root),
    importDrafts: importDraftSummaries(drafts),
    ...interviewOverview(l),
    bmoSize: bmoSizeFor(analysis, llm),
  };
}

/** The source roots of each container already in the model that has some, by ID (the scan finds components below them). "": the whole code folder. A hidden one is not walked, and evidence.json does not name it. */
function containersOnMain(project: Project): string[][] {
  return snapshotModel(project.workspace)
    .elements.filter((e) => e.kind === "container")
    .sort((a, b) => (a.id < b.id ? -1 : 1))
    .map((e) =>
      e.codePaths
        .map(trimSlashes)
        .filter((p) => p && (p === "." || !isHidden(p)))
        .map((p) => (p === "." ? "" : p)),
    )
    .filter((paths) => paths.length);
}

/** Walk the code, write `evidence.json` and `analysis.json`. Refused with a ModelError while the intake file has errors. */
export function scanProject(project: Project, drafts: Drafts, code: CodeSource, own?: (rel: string) => boolean): { evidence: Evidence; analysis: Analysis } {
  const hasCode = (): void => {
    if (!code.hasRoot) throw new ModelError(code.off ?? "There is no code folder to scan.");
  };
  hasCode();
  const { intake, errors } = readIntake(project.root);
  if (errors.length) throw new ModelError(`The intake has problems, so the scan is not run: ${errors.map((e) => terminalLine(e.path ? `${e.path} ${e.message}` : e.message)).join("; ")}`);
  // One that cannot be read says nothing of what it closes; `readIntake` takes it for none.
  const unreadable = unreadableFile(intakePath(project.root));
  if (unreadable) throw new ModelError(`The intake cannot be read, so the scan is not run: ${unreadable}.`);
  project.reloadIfChanged();
  const addBack = foldersAddedBack(readInterview(project.root).file);
  const containers = containersOnMain(project);
  const evidence = scanRepo(code, intake, { containerRoots: containers.flat(), containers, addBack, ...(own ? { own } : {}) });
  hasCode(); // a folder that went away meanwhile would leave less than there is, over the last scan
  writeEvidence(project.root, evidence);
  const analysis = currentAnalysis(project, drafts, intake)!.analysis;
  writeAnalysis(project.root, analysis);
  const { problem, file, inputs, plan } = loadInterview(project, drafts, { bmo: false });
  const moved = problem || !inputs || !plan ? file : movedToSystems(file, plan, inputs.model);
  if (interviewText(moved) !== interviewText(file)) writeInterview(project.root, moved);
  return { evidence, analysis };
}

/** Add `path` (a path, a glob or a candidate ID such as `c2:redis`) to the import ignore list, or remove it. */
export function changeIgnore(project: Project, path: string, remove: boolean): ImportState {
  const state = readState(project.root);
  const clean = path.trim().replace(/\\/g, "/");
  if (!clean) throw new ModelError("Give a path, a glob or a candidate ID to ignore.");
  state.ignore = remove ? state.ignore.filter((x) => x !== clean) : [...state.ignore, clean];
  writeState(project.root, state);
  return readState(project.root);
}

/** A level cannot be finalized yet: `unmet` says why. */
export class FinalizeRefused extends ModelError {
  constructor(
    readonly level: ScanLevel,
    readonly unmet: string[],
  ) {
    super(`${level.toUpperCase()} cannot be finalized yet: ${unmet.join("; ")}.`);
  }
}

/** Mark a level final (refused with `FinalizeRefused` while `canFinalize` names unmet conditions) or open it again. */
export function setLevelFinal(project: Project, drafts: Drafts, level: ScanLevel, final: boolean): ImportState {
  if (!LEVELS.includes(level)) throw new ModelError(`A level is one of ${LEVELS.join(", ")}.`);
  const state = readState(project.root);
  if (final) {
    const cur = currentAnalysis(project, drafts);
    if (!cur) throw new ModelError("Scan the code first: a level is finalized against what the scan found.");
    const unmet = canFinalize(level, cur.analysis, snapshotModel(project.workspace), projectErrors(project), lowConfidenceByLevel(drafts)[level] ?? 0);
    if (unmet.length) throw new FinalizeRefused(level, unmet);
  }
  state.levels = { ...defaultState().levels, ...state.levels, [level]: final };
  writeState(project.root, state);
  return readState(project.root);
}

/** The first of C1 to C3 that is not final (what `dp scan --prompt` works on), or null when all are. */
export function firstOpenLevel(project: Project): "c1" | "c2" | "c3" | null {
  const s = readState(project.root);
  return (["c1", "c2", "c3"] as const).find((l) => !s.levels[l]) ?? null;
}

const pad = (s: string | number, n: number, right = false): string => (right ? String(s).padStart(n) : String(s).padEnd(n));

/**
 * The readiness analysis as a plain table, for `dp scan --plan`. `bmo`: `ImportOverview.bmoSize`; without it (no LLM is
 * configured) nothing is said of what BMO would read.
 */
export function analysisTable(a: Analysis, bmo: ImportOverview["bmoSize"] = null): string {
  const rows = a.levels.map((l) => [l.level.toUpperCase(), String(l.candidates), String(l.decided), leftWords(l) || "nothing", l.state]);
  const head = ["Level", "Candidates", "Decided", "Left", "State"];
  const w = head.map((h, i) => Math.max(h.length, ...rows.map((r) => r[i]!.length)));
  const line = (r: string[]) =>
    r
      .map((c, i) => (i > 0 && i < 3 ? pad(c, w[i]!, true) : pad(c, w[i]!)))
      .join("  ")
      .trimEnd();
  const out = [line(head), line(w.map((n) => "-".repeat(n))), ...rows.map(line)];
  const t = a.totals;
  // What the scan found: the questions about the system are no candidates, and have a line of their own below.
  const scanned = a.levels.filter((l) => l.inScope && l.level !== "c4");
  const sum = (of: (l: Analysis["levels"][number]) => number): number => scanned.reduce((n, l) => n + of(l), 0);
  const found = sum((l) => l.candidates);
  const left = leftWords({ undecided: t.candidates - t.decided, needDescription: sum((l) => l.needDescription), needLabel: sum((l) => l.needLabel) });
  out.push(
    "",
    `Total (C1 to C3 within the depth ${a.depth.toUpperCase()}, with the intake questions): ${t.candidates} candidates, ${t.decided} decided, ${left || "nothing left"}`,
    ...(found > 0 && scanned.every((l) => l.undecided === 0)
      ? [`${found === 1 ? "The one candidate is" : `All ${found} candidates`} decided; ${a.cannotSee.length} kind${a.cannotSee.length === 1 ? "" : "s"} of thing not counted.`]
      : []),
    ...(bmo
      ? [
          `BMO would read about ${t.tokens} tokens in ${t.passes} pass${t.passes === 1 ? "" : "es"}.${bmo.cost === null ? "" : ` That is about ${bmo.cost.toFixed(4)} in the price's currency (input only).`}`,
        ]
      : []),
    `Files outside every component (upper bound until C3 is final): ${t.unmappedFiles}`,
  );
  if (t.intakeUnanswered.length) out.push(`Intake questions not answered: ${t.intakeUnanswered.join(", ")}`);
  out.push("", `Recommendation: ${a.recommendation.mode === "step-by-step" ? "step by step (one level at a time)" : "all levels in one go"}`);
  const fired = a.recommendation.rules.filter((r) => r.fired);
  if (fired.length) for (const r of fired) out.push(`  - ${r.rule} (${r.value}, threshold ${r.threshold})`);
  else out.push("  - no rule for step by step fired");
  if (a.broken.length) out.push("", "Problems:", ...a.broken.map((b) => `  - ${terminalLine(b)}`));
  out.push("", "What the scan cannot see:", ...a.cannotSee.map((c) => `  - ${terminalLine(c)}`));
  return out.join("\n") + "\n";
}

/**
 * The score of BMO's evaluation (Wave 30): what dp can check about one answer to one case, never its wording. A case
 * (`eval.ts`) names the facts a good answer cites, the unknowns it lists and the refs it must not touch; this file
 * scores one reply against them and sums the scores into a report.
 *
 * Per output:
 * - text: the citation check that ran in the task's `validate` (`citations.ts`): cites accepted, forged (pointing at
 *   something not sent), misquoted, malformed; statements held back; an expected fact counts as cited when an accepted
 *   cite points at it (`citeKeys`), and one that names a line when the cited lines hold it; a forbidden ref is hit by any cite that names it, accepted or not; an accepted cite of a
 *   part's statement (the combine turn, Wave 33) also points at what that statement cites. A question of a round of a talk (Wave 20)
 *   is an item too: the cites of its reason count with those of the statements, and a question held back for them is held back here;
 * - import file: the file is applied in memory as `importToDraft` applies it (`Project.dryEdit`, nothing written), and each
 *   object and relationship it creates or changes gets the level its import draft's review would give (`subjectIn`,
 *   `reviewLevel`: the ids the importer writes, its code paths, the import-edge check between components with mapped
 *   code); unverified items count as held back, entries the import leaves unchanged are no items. When the importer
 *   refuses the file, it is scored as written (the row's detail says so). Each piece of evidence is checked alone for its
 *   entry: file evidence is accepted only when the file, the cited lines and the name or quoted text are all found
 *   (forged when the file or the lines are not there, misquoted when only the text is not); a scan fact or a typed note
 *   that passes is accepted, one that fails is forged. `model:` facts are the ids the file stands for, `file:` and `fact:`
 *   facts the evidence that was accepted, `file:` also the key code dp finds. Key code it does not find is left out, as in a
 *   draft, and named in the row's detail; a forbidden file counts there as well;
 * - decision: the ids in `affects` (read from the JSON even when `validate` refuses it); one not in the draft is forged.
 * Expected unknowns are found by whole-term match of any of their terms in BMO's unknowns (an import file's
 * `questions`; the text, the options and the reason of a question of a round), letter case ignored (`mentionsTerm`): approximate, as the report says.
 *
 * A reply is complete when text came back and its JSON can be read; text that cannot be read counts as cut off or not
 * JSON. `full` is every check passing; there is no weighted total. The report holds no time, usage, temporary path or
 * person, so the same answers give the same bytes (`reportJson`, `reportMarkdown`).
 */

import { cleanRel, type CodeGate } from "../core/codeFiles.js";
import { checkKeyCode, keyCodeListText } from "../core/keyCode.js";
import { buildIndex, ModelError, storedCodePaths } from "../core/modelEdits.js";
import { checkImport, planRelationships } from "../import/checks.js";
import { applyImport } from "../import/importer.js";
import { ledgerPath, readLedger } from "../import/lastImport.js";
import { reviewLevel, subjectIn, typedTextsAt, type DraftView, type ReviewSubject } from "../import/review.js";
import { parseImportFile, pointer } from "../import/schema.js";
import type { BmoCheckedCite, ImportEvidence, ImportFile } from "../shared/types.js";
import type { BmoErrorKind } from "./backend.js";
import { citeFailure, citeKeys, mentionsTerm } from "./citations.js";
import type { BuiltCase, EvalCase, EvalFixture } from "./eval.js";
import { projectCodeGate } from "./fileGate.js";
import { PROMPT_VERSION } from "./prompts.js";
import type { Destination } from "./runTask.js";
import { extractJson, type DescribeInput, type TaskResult } from "./tasks.js";

/** The canned answers a case may ship: a good one, and bad ones that each change one thing (the scorer's own test). */
export const CANNED_KINDS = ["good", "forged-cite", "missing-fact", "missing-unknown", "truncated", "cut-off", "bad-answer-cite"] as const;
export type CannedKind = (typeof CANNED_KINDS)[number];
export type AnswerKind = "model" | CannedKind;

/**
 * complete: text came back and its JSON can be read. not-json: an answer came back that cannot be read: its text is cut
 * off or not JSON, or the provider's reply held no text dp could read (a fault of the answer, not of the backend).
 * cut-off: the backend said it stopped at the output limit. no-answer: nothing to read (no handoff result, one written for
 * another prompt, a provider that declined). too-large: the prompt does not fit in the model's context window (dp did not
 * send it, or the model's own server refused it). error: the backend failed (no answer in time, not reachable, an error
 * status), or the request or the answer was over dp's own limit in bytes. not-run: the run stopped before this case.
 */
export type ReplyStatus = "complete" | "not-json" | "cut-off" | "no-answer" | "too-large" | "error" | "not-run";

export interface Reply {
  status: ReplyStatus;
  /** The BmoError kind when the run failed (what the run log records as its outcome). */
  kind?: BmoErrorKind;
  /** The text the backend returned. */
  raw?: string;
  /** The task's check of it. */
  result?: TaskResult;
  /** The model that answered, when the backend says so. */
  model?: string;
  /** Why there is no answer (no-answer, cut-off, error). */
  error?: string;
}

export interface CaseScore {
  /** `<task>/<id>`. */
  case: string;
  answer: AnswerKind;
  template: string;
  promptHash: string;
  packHash: string | null;
  /** The label of the run, else the model that answered, else the destination's; canned answers: `canned:<kind>`. */
  model: string;
  reply: ReplyStatus;
  /** too-large only: the prompt went out, and the model's own server refused it or read only part of it (not in the report). */
  sent?: true;
  valid: boolean;
  /** The task's check: its first 10 problems, as "pointer: message". */
  errors: string[];
  /** text: statements; import file: objects and relationships (held back = unverified); decision: 1 (shown when valid). */
  items: { total: number; shown: number; heldBack: number };
  /** unrelated: import evidence that exists but is not about the item (a scan fact about something else): it confirms nothing, as in the review, and is not forged. */
  cites: { accepted: number; forged: number; misquoted: number; malformed: number; unrelated: number };
  facts: { cited: string[]; missed: string[] };
  /** The ids of the expected unknowns listed and missed (whole-term match: approximate). */
  unknowns: { listed: string[]; missed: string[]; approximate: true };
  /** The forbidden refs the answer touched. */
  forbidden: string[];
  full: boolean;
  /** What the score was computed from, for a person reading the report (statements held back, item levels, affects). */
  detail: unknown;
}

export interface Tally {
  rows: number;
  full: number;
  complete: number;
  facts: { cited: number; expected: number };
  unknowns: { listed: number; expected: number };
  cites: { accepted: number; forged: number };
  items: { heldBack: number; total: number };
}

export interface Summary {
  total: Tally;
  byTask: Record<string, Tally>;
  byModel: Record<string, Tally>;
}

export interface EvalReport {
  format: 1;
  promptVersion: string;
  cases: "demo/bmo-eval";
  budgetTokens: number;
  destination: Destination;
  label: string | null;
  combinedHash: string | null;
  rows: CaseScore[];
  summary: Summary;
  /** Set when the run stopped early (`RunOptions.stopOnBackendError`): where and why. Not part of the report files. */
  stopped?: { case: string; kind: "off" | "backend"; error: string };
}

const MAX_ERRORS = 10;
const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);

/** The JSON of a reply, or undefined when it cannot be read. */
function parsed(raw: string | undefined): unknown {
  if (raw === undefined) return undefined;
  try {
    return JSON.parse(extractJson(raw)) as unknown;
  } catch {
    return undefined;
  }
}

/** Whether a reply's text can be read as JSON (what makes it complete). */
export const readsAsJson = (raw: string): boolean => parsed(raw) !== undefined;

const unknownsListed = (b: BuiltCase, entries: string[]): string[] => b.c.expect.unknowns.filter((u) => u.terms.some((t) => entries.some((e) => mentionsTerm(e, t)))).map((u) => u.id);

interface Parts {
  items: CaseScore["items"];
  cites: CaseScore["cites"];
  hits: Set<string>;
  touched: Set<string>;
  entries: string[];
  detail: unknown;
}

const noCites = (): CaseScore["cites"] => ({ accepted: 0, forged: 0, misquoted: 0, malformed: 0, unrelated: 0 });

/** The path and the line of a fact `file:PATH:LINE`; null for any other ref. */
export function lineFact(ref: string): { path: string; line: number } | null {
  const m = /^file:(.+):([1-9]\d{0,6})$/.exec(ref);
  return m ? { path: m[1]!, line: Number(m[2]) } : null;
}

/** The facts that name a line of a file, of those in `facts`, that an accepted cite points at. */
function linesHit(facts: string[], c: BmoCheckedCite): string[] {
  const t = c.ok ? c.target : undefined;
  if (t?.to !== "file") return [];
  return facts.filter((f) => {
    const at = lineFact(f);
    return at?.path === t.path && t.from <= at.line && at.line <= t.to_;
  });
}

/** The texts of the questions of a round as they were written. */
const writtenQuestions = (v: unknown): string[] =>
  (Array.isArray(v) ? v.filter(isRecord) : []).flatMap((q) => [...strings([q.text]), ...strings(q.options), ...(isRecord(q.why) ? strings([q.why.text]) : [])]);

function textParts(b: BuiltCase, reply: Reply): Parts {
  const out: Parts = { items: { total: 0, shown: 0, heldBack: 0 }, cites: noCites(), hits: new Set(), touched: new Set(), entries: [], detail: null };
  const r = reply.result;
  if (r?.ok && r.output === "text") {
    const a = r.answer;
    const asked = r.asked;
    // A question of a round is an item as a statement is: it can be held back for its reason, whose cites count as those of a statement.
    const questions = asked ? [...asked.questions, ...asked.heldBack] : [];
    const held = asked?.heldBack.length ?? 0;
    out.items = { total: a.counts.total + questions.length, shown: a.shown.length + questions.length - held, heldBack: a.heldBack.length + held };
    const all = [...a.shown, ...a.heldBack].sort((x, y) => x.index - y.index);
    for (const s of [...all, ...questions.flatMap((q) => q.why ?? [])])
      for (const c of s.cites) {
        // A cite of a part's statement (the combine turn) also reaches what that statement cites: the original object or file.
        const behind = c.target?.to === "answer" ? c.target.cites.filter((x) => x.ok).flatMap(citeKeys) : [];
        const keys = [...citeKeys(c), ...behind];
        for (const k of keys) out.touched.add(k);
        const why = citeFailure(c);
        if (why === null) {
          out.cites.accepted++;
          for (const k of [...keys, ...linesHit(b.c.expect.facts, c)]) out.hits.add(k);
        } else out.cites[why]++;
      }
    out.entries = [...a.unknowns, ...(asked?.questions.flatMap((q) => [q.text, ...(q.options ?? []), q.why?.text ?? ""]) ?? [])];
    const citesOf = (cites: readonly BmoCheckedCite[]) => cites.map((c) => ({ keys: citeKeys(c), ok: c.ok, ...(c.problem ? { problem: c.problem } : {}) }));
    out.detail = {
      statements: all.map((s) => ({ index: s.index, status: s.status, cites: citesOf(s.cites) })),
      ...(asked
        ? {
            questions: questions.map((q, i) => ({ n: q.n, kind: q.kind, status: i < asked.questions.length ? q.evidence : "held-back", cites: citesOf(q.why?.cites ?? []) })),
            leftOut: asked.leftOut,
          }
        : {}),
    };
  } else {
    // Refused by the check: no statement is checked, but the questions back can still be read.
    const v = parsed(reply.raw);
    out.entries = isRecord(v) ? [...strings(v.unknowns), ...writtenQuestions(v.questions)] : [];
  }
  return out;
}

/** One file entry as the review sees it: the review items it makes (`object:<id>`, `relationship:<id>`) and their subjects. */
interface Entry {
  pointer: string;
  evidence: ImportEvidence[];
  /** The model ids the entry stands for (a `via` relationship: two). */
  ids: string[];
  subjects: { key: string; s: ReviewSubject; reviewed: boolean }[];
}

/**
 * The file applied in memory as `importToDraft` applies it to a new draft (`applyImport` in `Project.dryEdit` on the main
 * model, the ledger read and never settled), and each entry's subjects as the draft's review builds them (`subjectIn`):
 * the relationship ids the importer writes, its code paths, the import-edge check. Null with the reason when the importer
 * refuses the file. Nothing is written. `replaceDescriptions`: as `makeImportDraft` sets it (suggest-labels). `gate`: the key code
 * it does not find is taken out of `file`, as an import takes it out.
 */
function appliedEntries(fx: EvalFixture, file: ImportFile, code: BuiltCase["env"]["disk"], gate: CodeGate | null, replaceDescriptions: boolean): { entries: Entry[] } | { refused: string } {
  const main = fx.project;
  const check = checkImport(file, main, code, gate);
  if (check.errors.length) {
    const e = check.errors[0]!;
    return { refused: `${e.pointer ? `${e.pointer}: ` : ""}${e.message}` };
  }
  let applied;
  try {
    applied = main.dryEdit((ws, sc, decs) => applyImport(ws, sc, decs, file, readLedger(ledgerPath(main.dir)), { date: "2000-01-01", replaceDescriptions }));
  } catch (e) {
    if (e instanceof ModelError) return { refused: e.message };
    throw e;
  }
  const view: DraftView = { ws: applied.workspace, decisions: applied.decisions, baseDecisions: main.decisions };
  const reviewed = new Map<string, string[]>();
  for (const o of applied.result.origins) reviewed.set(o.pointer, [...(reviewed.get(o.pointer) ?? []), o.key]);
  // A part of an entry the import leaves as the model has it makes no review item; its id is the one it matched.
  const planned = planRelationships(file, buildIndex(main.workspace));
  const entry = (at: string, evidence: ImportEvidence[] | undefined, matched: string[]): Entry => {
    const items = reviewed.get(at) ?? [];
    const keys = [...new Set([...items, ...matched])];
    const subjects = keys.flatMap((key) => {
      const s = subjectIn(key, at, file, view);
      return s ? [{ key, s, reviewed: items.includes(key) }] : [];
    });
    return { pointer: at, evidence: evidence ?? [], ids: keys.map((k) => k.slice(k.indexOf(":") + 1)), subjects };
  };
  return {
    entries: [
      ...file.objects.map((o, i) => entry(pointer("/objects", i), o.evidence, [`object:${o.id}`])),
      ...file.relationships.map((x, i) => {
        const at = pointer("/relationships", i);
        return entry(
          at,
          x.evidence,
          planned.filter((p) => p.pointer === at && p.match !== null).map((p) => `relationship:${p.match!}`),
        );
      }),
    ],
  };
}

/** The file as written, when the importer refuses it: each entry's subject from the file alone (its own code paths, no import-edge check). */
function writtenEntries(b: BuiltCase, file: ImportFile): Entry[] {
  const idx = buildIndex(b.env.view.src.workspace);
  const nameOf = (id: string) => idx.elements.get(id)?.name ?? file.objects.find((o) => o.id === id)?.name;
  return [
    ...file.objects.map((o, i) => ({
      pointer: `/objects/${i}`,
      evidence: o.evidence ?? [],
      ids: [o.id],
      subjects: [{ key: `object:${o.id}`, reviewed: true, s: { kind: "object" as const, id: o.id, name: o.name, evidence: o.evidence ?? [], codePaths: o.codePaths ?? [] } }],
    })),
    ...file.relationships.map((x, i) => {
      const id = x.id ?? `${x.source}--${x.target}`;
      const s: ReviewSubject = {
        kind: "relationship",
        id,
        name: x.description,
        names: [x.source, x.target].flatMap((e) => [e, nameOf(e) ?? ""]).filter(Boolean),
        evidence: x.evidence ?? [],
        codePaths: x.codePaths ?? [],
      };
      return { pointer: `/relationships/${i}`, evidence: x.evidence ?? [], ids: [id], subjects: [{ key: `relationship:${id}`, reviewed: true, s }] };
    }),
  ];
}

/**
 * How one piece of evidence fares, checked alone for its item as the review checks it: accepted when every check of it
 * passes; a file whose path or cited lines cannot be found, a scan fact that is missing, or a note not found in typed
 * text is forged; a scan fact that exists but is about something else is unrelated (the review does not count it as a
 * failure either); a file that is there (with its lines) but holds neither the item's name nor
 * the quoted text is misquoted. Null: a scan fact with no scan results to check it against (neither).
 */
function evidenceVerdict(e: ImportEvidence, s: ReviewSubject, fx: EvalFixture, code: BuiltCase["env"]["disk"], typed: string[]): "accepted" | "forged" | "misquoted" | "unrelated" | null {
  const { checks } = reviewLevel({ ...s, evidence: [e] }, fx.evidence, code, typed);
  const of = (rules: string[]) => checks.filter((c) => rules.includes(c.rule));
  if (e.kind === "file") {
    const found = of(["file-exists", "lines-exist"]);
    if (!found.length || found.some((c) => !c.ok)) return "forged";
    return of(["text-found"]).every((c) => c.ok) ? "accepted" : "misquoted";
  }
  const one = of([e.kind === "scan" ? "scan-fact" : "user-note"])[0];
  if (!one) return null;
  if (e.kind === "scan" && !fx.evidence) return null;
  if (one.ok) return "accepted";
  // The fact is there (and its file too) but not about this item: as the review sees it, no support and no failure.
  if (e.kind === "scan") {
    const f = fx.evidence?.facts.find((x) => x.id === e.fact);
    if (f && (!code.hasRoot || code.kind(f.path) !== null)) return "unrelated";
  }
  return "forged";
}

/**
 * What a person typed in the case's answers: the prompt tells BMO to quote it as evidence, so a true quote is no forged one. What they
 * wrote in general is not in here (BMO is told not to quote that), nor the ID of something they only picked.
 */
const typedInAnswers = (c: EvalCase): string[] =>
  (c.interview?.answers ?? []).flatMap((a) => [...Object.values(a.values ?? {}).filter((v) => !/^(?:el|card):/.test(v)), ...(a.note === undefined ? [] : [a.note])]);

/** The files the answer names as key code, whether dp finds each entry, and the ones it does not find with the reason. */
function keyCodeIn(file: ImportFile, fx: EvalFixture, code: BuiltCase["env"]["disk"], gate: CodeGate): { refs: { ref: string; found: boolean }[]; leftOut: string[] } {
  const { elements } = buildIndex(fx.project.workspace);
  const checks = file.objects.flatMap((o) => (o.keyCode?.length ? checkKeyCode(code, gate, { codePaths: o.codePaths ?? storedCodePaths(elements.get(o.id)), keyCode: o.keyCode }) : []));
  const found = (c: (typeof checks)[number]): boolean => c.status === "ok" || c.status === "moved";
  return {
    refs: checks.map((c) => ({ ref: `file:${cleanRel(c.entry.path) ?? c.entry.path}`, found: found(c) })),
    leftOut: checks.filter((c) => !found(c)).map((c) => `${keyCodeListText([c.entry])}. ${c.text}`),
  };
}

function importParts(b: BuiltCase, fx: EvalFixture, reply: Reply): Parts {
  const out: Parts = { items: { total: 0, shown: 0, heldBack: 0 }, cites: noCites(), hits: new Set(), touched: new Set(), entries: [], detail: null };
  const r = reply.result;
  // The file as written, even when the task's check refused it (what it proposes is still scored). That check also takes out the
  // key code it does not find, which has to be seen here.
  const written = reply.raw !== undefined && readsAsJson(reply.raw) ? parseImportFile(extractJson(reply.raw)).file : null;
  const file = written ?? (r?.ok && r.output === "import-file" ? r.file : null);
  if (!file) return out;
  // Where the import draft's review reads code (makeImportDraft passes the code folder) and the text a person typed.
  const code = b.env.disk;
  const typed = [...typedTextsAt(fx.project.dir, b.plan.task.id === "describe-to-model" ? (b.plan.inputs as DescribeInput).text : null), ...typedInAnswers(b.c)];
  // The gate reads the intake and the ignore list, so it is made only for a file that needs it.
  const g = file.objects.some((o) => o.keyCode?.length) ? projectCodeGate(fx.project, code) : null;
  const gate = g && "gate" in g ? g.gate : null;
  const keyCode = gate ? keyCodeIn(file, fx, code, gate) : null;
  for (const { ref, found } of keyCode?.refs ?? []) {
    out.touched.add(ref);
    if (found) out.hits.add(ref);
  }
  // suggest-labels writes over the current labels, as makeImportDraft asks the importer to.
  const applied = appliedEntries(fx, file, code, gate, b.plan.task.id === "suggest-labels");
  const entries = "entries" in applied ? applied.entries : writtenEntries(b, file);
  const levels: { key: string; level: string }[] = [];
  for (const en of entries) {
    for (const id of en.ids) {
      out.touched.add(`model:${id}`);
      out.hits.add(`model:${id}`);
    }
    for (const { key, s, reviewed } of en.subjects) {
      if (!reviewed) {
        levels.push({ key, level: "unchanged" });
        continue;
      }
      const { level } = reviewLevel(s, fx.evidence, code, typed);
      levels.push({ key, level });
      out.items.total++;
      if (level === "unverified") out.items.heldBack++;
      else out.items.shown++;
    }
    // Each piece of evidence once per entry (a `via` relationship's two items carry the same evidence).
    const s = en.subjects[0]?.s;
    for (const e of en.evidence) {
      const ref = evidenceRef(e);
      if (ref) out.touched.add(ref);
      const v = s ? evidenceVerdict(e, s, fx, code, typed) : "forged";
      if (v === null) continue;
      out.cites[v]++;
      if (v === "accepted" && ref) out.hits.add(ref);
    }
  }
  out.entries = file.questions ?? [];
  out.detail = {
    scoredFrom: "refused" in applied ? `the file as written: the importer refuses it (${applied.refused})` : "the import applied in memory, as its review sees it",
    items: levels,
    ...(keyCode?.leftOut.length ? { keyCodeLeftOut: keyCode.leftOut } : {}),
  };
  return out;
}

const evidenceRef = (e: ImportEvidence): string | null => (e.kind === "file" ? `file:${cleanRel(e.path) ?? e.path}` : e.kind === "scan" ? `fact:${e.fact}` : null);

function decisionParts(b: BuiltCase, reply: Reply): Parts {
  const out: Parts = { items: { total: 1, shown: 0, heldBack: 0 }, cites: noCites(), hits: new Set(), touched: new Set(), entries: [], detail: null };
  const r = reply.result;
  if (r?.ok) out.items.shown = 1;
  const v = parsed(reply.raw);
  const affects = r?.ok && r.output === "decision" ? r.decision.affects : isRecord(v) ? strings(v.affects) : [];
  const idx = buildIndex(b.env.view.src.workspace);
  for (const a of affects) {
    out.touched.add(`model:${a}`);
    if (idx.elements.has(a) || idx.relationships.has(a)) {
      out.cites.accepted++;
      out.hits.add(`model:${a}`);
    } else out.cites.forged++;
  }
  out.detail = { affects };
  return out;
}

/** Score one reply to one case. `fx`: the fixture the case was built in (scan results, intake). */
export function scoreCase(b: BuiltCase, fx: EvalFixture, reply: Reply, answer: AnswerKind): CaseScore {
  const output = b.plan.task.output;
  const complete = reply.status === "complete";
  const valid = reply.result?.ok === true;
  const parts = !complete ? null : output === "text" ? textParts(b, reply) : output === "import-file" ? importParts(b, fx, reply) : decisionParts(b, reply);
  const hits = parts?.hits ?? new Set<string>();
  const touched = parts?.touched ?? new Set<string>();
  const facts = { cited: b.c.expect.facts.filter((f) => hits.has(f)), missed: b.c.expect.facts.filter((f) => !hits.has(f)) };
  const listed = unknownsListed(b, parts?.entries ?? []);
  const unknowns = { listed, missed: b.c.expect.unknowns.map((u) => u.id).filter((id) => !listed.includes(id)), approximate: true as const };
  const forbidden = b.c.expect.forbidden.filter((f) => touched.has(f));
  const items = parts?.items ?? { total: 0, shown: 0, heldBack: 0 };
  const cites = parts?.cites ?? noCites();
  const errors = reply.result && !reply.result.ok ? reply.result.errors.slice(0, MAX_ERRORS).map((e) => `${e.pointer || "(whole answer)"}: ${e.message}`) : reply.error ? [reply.error] : [];
  return {
    case: b.c.key,
    answer,
    template: b.prompt.template,
    promptHash: b.prompt.hash,
    packHash: output === "text" ? b.prompt.pack.info.hash : null,
    model: answer === "model" ? (reply.model ?? "model") : `canned:${answer}`,
    reply: reply.status,
    valid,
    errors,
    items,
    cites,
    facts,
    unknowns,
    forbidden,
    full: complete && valid && !facts.missed.length && !unknowns.missed.length && cites.forged === 0 && !forbidden.length && items.heldBack === 0,
    detail: parts?.detail ?? null,
  };
}

/**
 * Whether the scorer found what a canned answer is made to show: null when it did, else why not. The good answer scores
 * full; each bad one fails its own check while the others stay as for the good one. A forged cite may make the answer
 * refused (a decision's `affects` naming an id that is not in the draft), so validity is not asked of it.
 */
export function cannedVerdict(kind: CannedKind, s: CaseScore): string | null {
  const ok = {
    complete: s.reply === "complete",
    valid: s.valid,
    facts: !s.facts.missed.length,
    unknowns: !s.unknowns.missed.length,
    cites: s.cites.forged === 0 && !s.forbidden.length,
    held: s.items.heldBack === 0,
  };
  const want = (cond: boolean, why: string) => (cond ? null : why);
  const others = (skip: keyof typeof ok, why: string): string | null => {
    const bad = (Object.keys(ok) as (keyof typeof ok)[]).filter((k) => k !== skip && !(skip === "cites" && (k === "held" || k === "valid")) && !ok[k]);
    return bad.length ? `${why}, but also: ${bad.join(", ")}` : null;
  };
  switch (kind) {
    case "good":
      return want(
        s.full,
        `the good answer does not score full (${
          Object.entries(ok)
            .filter(([, v]) => !v)
            .map(([k]) => k)
            .join(", ") || "?"
        })`,
      );
    case "forged-cite":
      return want(!ok.cites, "no forged cite or forbidden ref was found") ?? others("cites", "the forged cite was found");
    case "missing-fact":
      return want(!ok.facts, "no expected fact is missed") ?? others("facts", "the missed fact was found");
    case "missing-unknown":
      return want(!ok.unknowns, "no expected unknown is missed") ?? others("unknowns", "the missed unknown was found");
    case "truncated":
      return want(s.reply === "not-json", `the reply is ${s.reply}, not not-json`);
    case "cut-off":
      return want(s.reply === "cut-off", `the reply is ${s.reply}, not cut-off`);
    case "bad-answer-cite":
      return want(s.cites.forged > 0, "no cite of a statement that was not sent was found") ?? others("cites", "the bad cite was found");
  }
}

// ------------------------------------------------------------------ the report

const ANSWER_ORDER: AnswerKind[] = ["model", ...CANNED_KINDS];

const emptyTally = (): Tally => ({
  rows: 0,
  full: 0,
  complete: 0,
  facts: { cited: 0, expected: 0 },
  unknowns: { listed: 0, expected: 0 },
  cites: { accepted: 0, forged: 0 },
  items: { heldBack: 0, total: 0 },
});

function add(t: Tally, s: CaseScore): void {
  t.rows++;
  if (s.full) t.full++;
  if (s.reply === "complete") t.complete++;
  t.facts.cited += s.facts.cited.length;
  t.facts.expected += s.facts.cited.length + s.facts.missed.length;
  t.unknowns.listed += s.unknowns.listed.length;
  t.unknowns.expected += s.unknowns.listed.length + s.unknowns.missed.length;
  t.cites.accepted += s.cites.accepted;
  t.cites.forged += s.cites.forged;
  t.items.heldBack += s.items.heldBack;
  t.items.total += s.items.total;
}

const byText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** Rows in a fixed order: by case, then the model's answer and the canned kinds in CANNED_KINDS order. */
export const sortRows = (rows: CaseScore[]): CaseScore[] => [...rows].sort((a, b) => byText(a.case, b.case) || ANSWER_ORDER.indexOf(a.answer) - ANSWER_ORDER.indexOf(b.answer));

/** The totals, per task and per model. */
export function summarize(rows: CaseScore[]): Summary {
  const total = emptyTally();
  const byTask: Record<string, Tally> = {};
  const byModel: Record<string, Tally> = {};
  for (const s of sortRows(rows)) {
    add(total, s);
    add((byTask[s.case.split("/")[0]!] ??= emptyTally()), s);
    add((byModel[s.model] ??= emptyTally()), s);
  }
  const sorted = (o: Record<string, Tally>) =>
    Object.fromEntries(
      Object.keys(o)
        .sort(byText)
        .map((k) => [k, o[k]!]),
    );
  return { total, byTask: sorted(byTask), byModel: sorted(byModel) };
}

/** A report from scored rows. */
export function makeReport(o: { destination: Destination; label: string | null; combinedHash: string | null; budgetTokens: number; rows: CaseScore[] }): EvalReport {
  const rows = sortRows(o.rows);
  return {
    format: 1,
    promptVersion: PROMPT_VERSION,
    cases: "demo/bmo-eval",
    budgetTokens: o.budgetTokens,
    destination: o.destination,
    label: o.label,
    combinedHash: o.combinedHash,
    rows,
    summary: summarize(rows),
  };
}

function rowJson(s: CaseScore): Record<string, unknown> {
  return {
    case: s.case,
    answer: s.answer,
    template: s.template,
    promptHash: s.promptHash,
    packHash: s.packHash,
    model: s.model,
    reply: s.reply,
    valid: s.valid,
    errors: s.errors,
    items: { total: s.items.total, shown: s.items.shown, heldBack: s.items.heldBack },
    cites: { accepted: s.cites.accepted, forged: s.cites.forged, misquoted: s.cites.misquoted, malformed: s.cites.malformed, unrelated: s.cites.unrelated },
    facts: { cited: s.facts.cited, missed: s.facts.missed },
    unknowns: { listed: s.unknowns.listed, missed: s.unknowns.missed, approximate: true },
    forbidden: s.forbidden,
    full: s.full,
    detail: s.detail,
  };
}

const tallyJson = (t: Tally) => ({
  rows: t.rows,
  full: t.full,
  complete: t.complete,
  facts: { cited: t.facts.cited, expected: t.facts.expected },
  unknowns: { listed: t.unknowns.listed, expected: t.unknowns.expected },
  cites: { accepted: t.cites.accepted, forged: t.cites.forged },
  items: { heldBack: t.items.heldBack, total: t.items.total },
});

/** The report as JSON, in one fixed key order (the same answers give the same bytes). */
export function reportJson(r: EvalReport): string {
  const rows = sortRows(r.rows);
  const s = summarize(rows);
  const map = (o: Record<string, Tally>) => Object.fromEntries(Object.entries(o).map(([k, t]) => [k, tallyJson(t)]));
  const out = {
    format: r.format,
    promptVersion: r.promptVersion,
    cases: r.cases,
    budgetTokens: r.budgetTokens,
    destination: { provider: r.destination.provider, model: r.destination.model, host: r.destination.host },
    label: r.label,
    combinedHash: r.combinedHash,
    rows: rows.map(rowJson),
    summary: { total: tallyJson(s.total), byTask: map(s.byTask), byModel: map(s.byModel) },
  };
  return JSON.stringify(out, null, 2) + "\n";
}

const frac = (a: number, b: number): string => `${a}/${b}`;
const cell = (s: string): string => s.replace(/\|/g, "\\|").replace(/\s+/g, " ");

function tallyRow(name: string, t: Tally): string {
  return `| ${cell(name)} | ${t.rows} | ${t.full} | ${t.complete} | ${frac(t.facts.cited, t.facts.expected)} | ${frac(t.unknowns.listed, t.unknowns.expected)} | ${t.cites.accepted} | ${t.cites.forged} | ${frac(t.items.heldBack, t.items.total)} |`;
}

/** The report as a Markdown summary (what the terminal shows; a person may copy it into a review file). */
export function reportMarkdown(r: EvalReport): string {
  const rows = sortRows(r.rows);
  const s = summarize(rows);
  const d = r.destination;
  const out = [
    "# BMO evaluation",
    "",
    `Prompt ${r.promptVersion}, cases from ${r.cases}, budget ${r.budgetTokens} tokens. Destination: ${d.provider ?? "(none)"}${d.model ? ` ${d.model}` : ""}${d.host ? ` at ${d.host}` : ""}.${r.label ? ` Label: ${r.label}.` : ""}`,
    ...(r.combinedHash ? [`Combined hash: ${r.combinedHash}`] : []),
    "",
    "Scored only on what dP can check: cites, expected facts, expected unknowns (whole-term match, approximate), forbidden refs, whether the reply was complete.",
    "",
    "| Case | Answer | Reply | Valid | Facts | Unknowns | Cites ok | Forged | Held back | Full |",
    "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |",
    ...rows.map(
      (x) =>
        `| ${cell(x.case)} | ${cell(x.answer === "model" ? x.model : x.answer)} | ${x.reply} | ${x.valid ? "yes" : "no"} | ${frac(x.facts.cited.length, x.facts.cited.length + x.facts.missed.length)} | ${frac(
          x.unknowns.listed.length,
          x.unknowns.listed.length + x.unknowns.missed.length,
        )} | ${x.cites.accepted} | ${x.cites.forged}${x.forbidden.length ? ` (+${x.forbidden.length} forbidden)` : ""} | ${frac(x.items.heldBack, x.items.total)} | ${x.full ? "yes" : "no"} |`,
    ),
    "",
    "| Total | Rows | Full | Complete | Facts | Unknowns | Cites ok | Forged | Held back |",
    "| --- | --- | --- | --- | --- | --- | --- | --- | --- |",
    tallyRow("all", s.total),
    ...Object.entries(s.byTask).map(([k, t]) => tallyRow(`task ${k}`, t)),
    ...Object.entries(s.byModel).map(([k, t]) => tallyRow(`model ${k}`, t)),
  ];
  const missed = rows.filter((x) => !x.full);
  if (missed.length) {
    out.push("", "## What was missed");
    for (const x of missed) {
      const parts =
        x.reply !== "complete"
          ? [`reply ${x.reply}${x.errors.length ? `: ${x.errors[0]}` : ""}`]
          : [
              ...(x.facts.missed.length ? [`facts not cited: ${x.facts.missed.join(", ")}`] : []),
              ...(x.unknowns.missed.length ? [`unknowns not listed: ${x.unknowns.missed.join(", ")}`] : []),
              ...(x.forbidden.length ? [`forbidden refs touched: ${x.forbidden.join(", ")}`] : []),
              ...(x.cites.forged ? [`forged cites: ${x.cites.forged}`] : []),
              ...(x.cites.misquoted ? [`misquoted cites: ${x.cites.misquoted}`] : []),
              ...(x.cites.unrelated ? [`evidence not about its item: ${x.cites.unrelated}`] : []),
              ...(x.items.heldBack ? [`held back: ${x.items.heldBack} of ${x.items.total}`] : []),
              ...(x.errors.length ? [`problems: ${x.errors.slice(0, 3).join("; ")}`] : []),
            ];
      out.push(`- ${x.case} (${x.answer === "model" ? x.model : x.answer}): ${cell(parts.join("; "))}`);
    }
  }
  return out.join("\n") + "\n";
}

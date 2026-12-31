/**
 * BMO's evaluation (Wave 30): a fixed set of cases per task, run on a frozen copy of the demo bank and its sample code (`BANK_DIR`), scored only on
 * what dp can check (`evalScore.ts`). `dp bmo eval` runs it: with the canned answers that ship with the cases (no
 * settings, no network: the scorer's own test), or with the configured backend after a combined preview.
 *
 * Cases ship in `demo/bmo-eval/` (never copied into a person's project):
 *   cases/<task>/<id>.json             the selectors of the run and what a good answer cites, lists and must not touch
 *   answers/<task>/<id>/<reply>.json   the fixed reply of one part, for a case that is a turn of a split question (`turn`)
 *   answers/<task>/<id>/<kind>.txt     canned answers, exactly as a backend returns them (`cut-off` has no file)
 *
 * Every run builds a fixture first: the demo model, its decisions, its sample draft and sample code in a new temporary
 * folder, scanned once (`makeFixture`). The person's own model is never read. Prompts are always the direct variant,
 * built with a fixed budget (EVAL_BUDGET_TOKENS), so canned, handoff and provider answers are scored against the same
 * prompt bytes; only the destination in the confirm hash differs. Prompts hold paths relative to the fixture only.
 * The model's context window (Wave 14a) does not change a prompt either: with a known one a case that is over it is refused
 * before anything is sent (its row says `too-large`), the reply is capped as in a run, and the confirm hash covers it.
 *
 * A case may carry `turn` (Wave 33): it is then the turn that combines the parts of a split question, or the last part of a
 * level, after the others. The other parts are fixed in the case, with their replies, so the prompt and the combined hash are
 * known before anything is sent. Each is planned and its reply checked as in a real run; a reply that no longer passes makes
 * the case unusable.
 *
 * A level's case may carry `interview` (Wave 15b): what a person wrote and answered in the guided import before they asked. The
 * answers are given to the questions dp asks in the fixture, by the rules of the page, and kept in memory: the fixture is the same
 * for every case. What the prompt says of them is made where a real prompt makes it (`interviewForPrompt`).
 *
 * A round's case (`talk`, Wave 20) may carry `talk`: how many questions it may ask and what was said before, as dp stores it when a round is
 * opened. Without it the round is a first one.
 *
 * A case may carry `files`: text laid over the sample code for that case only, never written to disk (`CaseCode`), or `filesOf`: the same
 * files as another case.
 *
 * Code is searched for a prompt as in a run (Wave 14b, `retrieval/forPrompt.ts`). A case with `"search": false` is built without it, so the
 * same question can be asked with and without the search, and an expected fact can name a line (`file:PATH:LINE`) that only one of them holds.
 *
 * A case has no digests of the code (Wave 22) unless it says `"digests": true`. Then those of the demo are built in the fixture, once, as
 * `dp digest build` does; the demo itself ships none. They count as built here, so this writes dp's key file when there is none yet.
 *
 * Nothing is sent without the combined hash: one sha1 over every case's key and confirm hash (`combinedHash`), shown
 * by the preview; a send rebuilds every prompt in a new fixture and refuses unless the hash is the same. The evaluation
 * never carries an answer out (no draft, no decision: it calls `runTask`, never `runBmo`); a direct send writes one run
 * record per case with the combined hash in `eval`, canned and handoff answers write none.
 *
 * Output, all in `<path>/.dp/bmo/eval/` (outside git): `preview/` (eval.json and one handoff folder per case, where a
 * person's agent may write `result.json`), and one report per run, `<YYYYMMDD-HHMMSS>Z.json` (UTC). The time is only in
 * the file name: the same answers give the same report bytes.
 */

import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { cleanRel, diskCodeOf, filesOf, type DiskCode, type CodeEntry, type CodeSource, type FileListOptions } from "../core/codeFiles.js";
import { CommentStore, commentsPath } from "../core/comments.js";
import { diagramOf } from "../core/diff.js";
import { Drafts } from "../core/drafts.js";
import { buildIndex, ModelError } from "../core/modelEdits.js";
import { BANK_DIR, DEMO_DIR, initProject, NotFound, Project } from "../core/project.js";
import { atomicWrite, isObj, stableJson } from "../core/util.js";
import { dumpWorkspace } from "../core/workspace.js";
import { analyse, snapshotModel } from "../import/analysis.js";
import { buildDigests, DigestsBusy, DigestsRefused } from "../import/digests.js";
import { loadInterview, scanProject } from "../import/importStatus.js";
import { outcomesOf, planInterview } from "../import/interview.js";
import { interviewForPrompt, interviewSection } from "../import/interviewPrompt.js";
import { mergeInterview } from "../import/interviewState.js";
import { readEvidence, type Evidence } from "../import/scan.js";
import { BMO_CONVERSATION_LIMITS, type ChangeSet, type InterviewSave } from "../shared/types.js";
import { BmoError, type Backend, type BmoResult } from "./backend.js";
import { citeKeys, type CombineInput } from "./citations.js";
import { CANNED_KINDS, lineFact, makeReport, readsAsJson, reportJson, scoreCase, type AnswerKind, type CannedKind, type CaseScore, type EvalReport, type Reply } from "./evalScore.js";
import { ownFolderTest } from "./fileGate.js";
import { DIGEST_REF } from "./contextPack.js";
import { loadDigests, type Digests } from "./digestPack.js";
import type { HelpSection } from "./help.js";
import { HANDOFF_FILES, MANIFEST_FILE, readManifestAt, writeHandoffAt } from "./handoffBackend.js";
import { readCase, type CallSeen } from "./observedCall.js";
import { allStickies } from "./packNotes.js";
import { cutOffError, logRun, samplingFor } from "./providerBackend.js";
import { importUnits, type EarlierPart } from "./importParts.js";
import { levelSetup } from "./importTasks.js";
import { planWithSearch } from "./retrieval/forPrompt.js";
import {
  digestLookOf,
  parseSelectors,
  parseStoredSelectors,
  planHashOf,
  planTask,
  searchRecord,
  type BmoEnv,
  type Destination,
  type PartSelector,
  type Planned,
  type PlanOptions,
  type Selectors,
  type TalkSelector,
} from "./runTask.js";
import { DEFAULT_SETTINGS, windowOptionsOf, type BmoSettings } from "./settings.js";
import { preview, runTask, sizeRefusal, TASK_IDS, type Preview, type TaskId } from "./tasks.js";

export { CANNED_KINDS, type CannedKind };

/** The format of the cases, the preview and the report; part of the combined hash. */
export const EVAL_FORMAT = 1;
/** Every eval prompt is built with this budget (the settings' default), whatever the person's settings say. */
export const EVAL_BUDGET_TOKENS = DEFAULT_SETTINGS.passBudgetTokens;
/** The shipped cases and canned answers. */
export const CASES_DIR = path.join(DEMO_DIR, "bmo-eval");
/** The frozen help corpus of the evaluation: the help task's cases are built from it, never from the live docs, so a docs edit cannot make a canned answer stale. */
export const HELP_CORPUS_FILE = "help-corpus.json";

/** The frozen corpus the help cases use (`<dir>/help-corpus.json`). Throws EvalError when it is missing or not a list of sections. */
export function loadEvalHelpCorpus(dir: string = CASES_DIR): HelpSection[] {
  const file = path.join(dir, HELP_CORPUS_FILE);
  let v: unknown;
  try {
    v = JSON.parse(fs.readFileSync(file, "utf-8"));
  } catch (e) {
    throw new EvalError(`${HELP_CORPUS_FILE}: cannot be read (${(e as Error).message}). Refresh it with: npx tsx scripts/make-help-corpus.ts`);
  }
  const ok = Array.isArray(v) && v.every((s) => isObj(s) && ["id", "file", "heading", "text"].every((k) => typeof s[k] === "string"));
  if (!ok) throw new EvalError(`${HELP_CORPUS_FILE}: must be a list of {id, file, heading, text}`);
  return v as HelpSection[];
}

/**
 * The text of the frozen corpus built from `corpus` (the live help sections): all of them, in corpus order, as stable JSON. The whole corpus is kept,
 * not a part, because the ranking depends on every section: a part would rank the cases' questions differently from the live help.
 * Refreshed on purpose (scripts/make-help-corpus.ts), never by a test.
 */
export function helpCorpusJson(corpus: HelpSection[]): string {
  return stableJson(corpus) + "\n";
}

export const evalDir = (dpDir: string): string => path.join(dpDir, "bmo", "eval");
export const previewDir = (dpDir: string): string => path.join(evalDir(dpDir), "preview");
/** The folder of one case's preview, as `prompt.md` and the messages name it (relative to the folder holding `.dp/`). */
export const previewFolderLabel = (key: string): string => `.dp/bmo/eval/preview/${key}`;

/** An unknown the pack leaves out, which a good answer lists: found when any of `terms` is in one of BMO's unknowns. */
export interface ExpectedUnknown {
  id: string;
  terms: string[];
}

/** One part of a fixed split, as the splitter would describe it; `index`, `of` and `others` come from the list. */
export interface EvalPart extends Pick<PartSelector, "by" | "ids" | "rest"> {
  /** The part's raw reply: `answers/<task>/<id>/<reply>.json`. */
  reply: string;
}

/** Which turn of a split request a case is: the one that combines the parts of a question, or the last part of a level, after the others. */
export type EvalTurn = EvalCombine | EvalAfter;
export interface EvalCombine {
  combine: EvalPart[];
}
export interface EvalAfter {
  /** The parts before it, answered. */
  after: EvalPart[];
  /** The candidates it covers itself. */
  ids: string[];
}
/** What the guided import holds when the case's question is asked. */
export interface EvalInterview {
  /** What a person wrote in general, by section ("about", "c1", "c2", "c3", "c3:<container ID>"). */
  context?: Record<string, string>;
  /** Their answers, given one after another: one can open the question of the next. */
  answers?: EvalAnswer[];
}
export interface EvalAnswer {
  card: string;
  choice: string;
  values?: Record<string, string>;
  note?: string;
}
const fixedParts = (t: EvalTurn): EvalPart[] => ("combine" in t ? t.combine : t.after);

export interface EvalCase {
  /** `<task>/<id>`. */
  key: string;
  id: string;
  task: TaskId;
  /** What the case checks, in plain words. */
  about: string;
  /** The selectors of the run (as `dp bmo run` and the routes take them), without the task. */
  selectors: Omit<Selectors, "task" | "conversation">;
  /** The demo draft the run reads (decision-from-draft, draft-summary, or a version to explain), or null: the main model. */
  draft: string | null;
  /**
   * Refs: `model:ID`, `note:ID`, `file:PATH`, `doc:SECTION` (a help section ID, the help task), `decision:NNNN`, `fact:ID`, `sticky:ID`, `comment:ID`,
   * `attachment:NAME` (an attached file by its name as the attached-files block lists it, or by its sha256), `call:request` and `call:reply` (a
   * case with a `call`). A fact of a text task can be
   * `file:PATH:LINE`: a cite of an excerpt or of lines that hold this line.
   */
  expect: { facts: string[]; unknowns: ExpectedUnknown[]; forbidden: string[] };
  canned: CannedKind[];
  /** Files laid over the fixture's sample code for this case only: path (under `sample_code/`) to text. Missing when there is none. */
  files?: Record<string, string>;
  /** The key of the case whose `files` this one takes; `loadCases` puts them into `files`. */
  filesOf?: string;
  /** False: the prompt is built without the search for code. Missing: as in a run. */
  search?: false;
  /** True: the prompt gets the digests of the demo's code (Wave 22). Missing: none, whatever the task. */
  digests?: true;
  /** Labels laid over the lines of the demo's model for this case only: relationship ID to text ("Uses"). Missing when there is none. */
  labels?: Record<string, string>;
  /** Missing when the case is one question in one turn. */
  turn?: EvalTurn;
  /** import-level only. Missing when nobody answered or wrote anything yet. */
  interview?: EvalInterview;
  /** talk only: how many questions the round may ask, and what was said in the rounds before it. Missing: a first round, as `dp bmo run talk` asks it. */
  talk?: TalkSelector;
  /** explain only, with the selector `call`: the made-up observed call it names (Wave 29). Missing: the question is about no call. */
  call?: CallSeen;
  /** The texts of the parts' replies by their names, read by `loadCases`. */
  replies?: Record<string, string>;
}

/** A case file or a filter that cannot be used; the message says which and why. */
export class EvalError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "EvalError";
  }
}

// ------------------------------------------------------------------ case files

const CASE_KEYS = ["id", "task", "about", "selectors", "draft", "expect", "canned"];
const EXPECT_KEYS = ["facts", "unknowns", "forbidden"];
/** The most files one case lays over the sample code, and the most characters of each. */
const CASE_FILES_MAX = 20;
const CASE_FILE_CHARS = 20_000;
/** The most labels one case lays over the model. */
const CASE_LABELS_MAX = 50;
/** The most answers of the guided import one case holds. */
const CASE_ANSWERS_MAX = 50;
const CASE_ID = /^[a-z0-9][a-z0-9-]{0,60}$/;
const REF = /^(model|note|file|doc|decision|fact|sticky|comment|attachment):\S.*$|^call:(request|reply)$/;

/** Parse one case file; `rel` is its path under `cases/` (`explain/payments-service.json`). Throws EvalError. */
export function parseCase(text: string, rel: string): EvalCase {
  const bad = (m: string): never => {
    throw new EvalError(`${rel}: ${m}`);
  };
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch (e) {
    return bad(`not valid JSON (${(e as Error).message})`);
  }
  if (!isObj(v)) return bad("must be one JSON object");
  const only = (o: Record<string, unknown>, keys: string[], at: string) => {
    for (const k of Object.keys(o)) if (!keys.includes(k)) bad(`unknown field "${at}${k}" (allowed: ${keys.join(", ")})`);
    for (const k of keys) if (!(k in o)) bad(`"${at}${k}" is required`);
  };
  const { files: laid, filesOf: same, search, digests, labels: old, turn: fixed, interview: told, talk: said, call: seen, ...required } = v;
  only(required, CASE_KEYS, "");
  const files = laid === undefined ? undefined : caseFiles(laid, bad);
  if (same !== undefined && (files || typeof same !== "string" || !same)) return bad('"filesOf" must be the key of another case (task/id), and stands in place of "files"');
  if (search !== undefined && search !== false) bad('"search" can only be false: without it, code is searched for as in a run');
  if (digests !== undefined && digests !== true) bad('"digests" can only be true: without it, the prompt has no digest of the code');
  // They are of the demo's own code and model, and the parts of a turn are planned without them.
  if (digests && (files || same !== undefined || fixed !== undefined)) bad('"digests" is not for a case with "files", "filesOf" or "turn"');
  const labels = old === undefined ? undefined : v.task === "suggest-labels" ? caseLabels(old, bad) : bad('"labels" is only for the task "suggest-labels"');
  const parts = rel.split("/");
  const folder = parts.length === 2 ? parts[0]! : "";
  const file = parts.at(-1)!.replace(/\.json$/, "");
  if (typeof v.id !== "string" || !CASE_ID.test(v.id)) bad('"id" must be lower-case letters, digits and dashes (at most 61)');
  if (v.id !== file) bad(`"id" is "${String(v.id)}" but the file is ${file}.json`);
  if (typeof v.task !== "string" || !(TASK_IDS as string[]).includes(v.task)) bad(`"task" must be one of ${TASK_IDS.join(", ")}`);
  if (v.task !== folder) bad(`"task" is "${String(v.task)}" but the case is in the folder ${folder || "(none)"}`);
  if (typeof v.about !== "string" || !v.about.trim()) bad('"about" must say what the case checks');
  if (!isObj(v.selectors)) return bad('"selectors" must be an object');
  for (const k of ["task", "conversation"]) if (k in v.selectors) bad(`"selectors" may not hold "${k}"`);
  let sel: Selectors;
  try {
    sel = parseSelectors({ task: v.task, ...v.selectors });
  } catch (e) {
    return bad(`"selectors": ${(e as Error).message}`);
  }
  if (v.draft !== null && (typeof v.draft !== "string" || !v.draft)) bad('"draft" must be a draft ID or null');
  if (!isObj(v.expect)) return bad('"expect" must be an object');
  only(v.expect, EXPECT_KEYS, "expect.");
  const refs = (x: unknown, at: string): string[] => {
    if (!Array.isArray(x) || x.some((r) => typeof r !== "string" || !REF.test(r)))
      bad(`"${at}" must be a list of refs (model:ID, note:ID, file:PATH, doc:SECTION, decision:NNNN, fact:ID, sticky:ID, comment:ID, attachment:NAME, call:request, call:reply)`);
    const list = x as string[];
    if (new Set(list).size !== list.length) bad(`"${at}" lists a ref twice`);
    return list;
  };
  const facts = refs(v.expect.facts, "expect.facts");
  const forbidden = refs(v.expect.forbidden, "expect.forbidden");
  if (forbidden.some(lineFact)) bad('"expect.forbidden" may not name a line of a file');
  for (const f of facts) if (forbidden.includes(f)) bad(`"${f}" is both expected and forbidden`);
  if (!Array.isArray(v.expect.unknowns)) return bad('"expect.unknowns" must be a list');
  const unknowns: ExpectedUnknown[] = v.expect.unknowns.map((u, i) => {
    const at = `expect.unknowns[${i}]`;
    if (!isObj(u)) return bad(`"${at}" must be {"id": ..., "terms": [...]}`);
    only(u, ["id", "terms"], `${at}.`);
    if (typeof u.id !== "string" || !CASE_ID.test(u.id)) bad(`"${at}.id" must be lower-case letters, digits and dashes`);
    if (!Array.isArray(u.terms) || !u.terms.length || u.terms.some((t) => typeof t !== "string" || !t.trim())) bad(`"${at}.terms" must be a list of one or more terms`);
    return { id: u.id as string, terms: u.terms as string[] };
  });
  if (new Set(unknowns.map((u) => u.id)).size !== unknowns.length) bad('"expect.unknowns" has two entries with the same id');
  if (!Array.isArray(v.canned) || v.canned.some((k) => typeof k !== "string" || !(CANNED_KINDS as readonly string[]).includes(k))) bad(`"canned" must be a list of: ${CANNED_KINDS.join(", ")}`);
  const canned = v.canned as CannedKind[];
  if (new Set(canned).size !== canned.length) bad('"canned" lists a kind twice');
  if (!canned.includes("good")) bad('"canned" must list "good"');
  const turn =
    fixed === undefined ? undefined : v.task === "ask" ? combineTurn(fixed, bad) : v.task === "import-level" ? afterTurn(fixed, bad) : bad('"turn" is only for the tasks "ask" and "import-level"');
  if (!(turn && "combine" in turn) && canned.includes("bad-answer-cite")) bad('"bad-answer-cite" is only for a case with a "turn" that combines');
  const interview = told === undefined ? undefined : v.task === "import-level" ? caseInterview(told, bad) : bad('"interview" is only for the task "import-level"');
  const talk = said === undefined ? undefined : v.task === "talk" ? caseTalk(sel, said, bad) : bad('"talk" is only for the task "talk"');
  const call = seen === undefined ? undefined : readCase(seen);
  if (typeof call === "string") return bad(`"call": ${call}`);
  if (call?.id !== sel.call) bad('"call" and the selector "call" go together: the selector is the "id" of the made-up call');
  const { task: _task, ...selectors } = sel;
  void _task;
  return {
    key: `${v.task as string}/${v.id as string}`,
    id: v.id as string,
    task: v.task as TaskId,
    about: v.about as string,
    selectors,
    draft: v.draft as string | null,
    expect: { facts, unknowns, forbidden },
    canned: CANNED_KINDS.filter((k) => canned.includes(k)),
    ...(files ? { files } : {}),
    ...(same === undefined ? {} : { filesOf: same }),
    ...(search === false ? { search } : {}),
    ...(digests === true ? { digests } : {}),
    ...(labels ? { labels } : {}),
    ...(turn ? { turn } : {}),
    ...(interview ? { interview } : {}),
    ...(talk ? { talk } : {}),
    ...(call ? { call } : {}),
  };
}

/** What a round is told, read as a stored one is. */
function caseTalk(sel: Selectors, talk: unknown, bad: (m: string) => never): TalkSelector {
  try {
    return parseStoredSelectors({ ...sel, talk }).talk!;
  } catch (e) {
    return bad(`"talk": ${(e as Error).message}`);
  }
}

const PART_KEYS = ["by", "ids", "rest", "reply"];

function combineTurn(v: unknown, bad: (m: string) => never): EvalCombine {
  if (!isObj(v) || Object.keys(v).join() !== "combine") return bad('"turn" must be {"combine": [parts]}');
  return { combine: turnParts(v.combine, "turn.combine", { by: ["refs", "children", "boxes"], rest: "children", least: 2, most: BMO_CONVERSATION_LIMITS.parts }, bad) };
}

function afterTurn(v: unknown, bad: (m: string) => never): EvalAfter {
  if (!isObj(v) || Object.keys(v).sort().join() !== "after,ids") return bad('"turn" must be {"after": [parts], "ids": [candidates]}');
  const after = turnParts(v.after, "turn.after", { by: ["candidates"], rest: "candidates", least: 1, most: BMO_CONVERSATION_LIMITS.parts - 1 }, bad);
  const { ids } = v;
  if (!Array.isArray(ids) || !ids.length || ids.some((x) => typeof x !== "string" || !x.trim())) return bad('"turn.ids" must be a list of candidate IDs');
  // The first part has what belongs to no candidate, as the splitter gives it.
  if (!after[0]!.rest) bad('"turn.after[0]" must have "rest": true');
  // Every entry was checked to be a string above.
  return { after, ids: ids as string[] };
}

function turnParts(list: unknown, name: string, o: { by: EvalPart["by"][]; rest: EvalPart["by"]; least: number; most: number }, bad: (m: string) => never): EvalPart[] {
  if (!Array.isArray(list) || list.length < o.least || list.length > o.most) return bad(`"${name}" must list ${o.least} to ${o.most} parts`);
  const parts = list.map((p: unknown, i): EvalPart => {
    const at = `${name}[${i}]`;
    if (!isObj(p)) return bad(`"${at}" must be an object`);
    for (const k of Object.keys(p)) if (!PART_KEYS.includes(k)) bad(`unknown field "${at}.${k}" (allowed: ${PART_KEYS.join(", ")})`);
    const { by, ids, rest, reply } = p;
    const kind = o.by.find((b) => b === by);
    if (!kind) return bad(`"${at}.by" must be one of ${o.by.join(", ")}`);
    if (rest !== undefined && (rest !== true || by !== o.rest)) bad(`"${at}.rest" is only for ${o.rest}, and only true`);
    if (!Array.isArray(ids) || (!ids.length && rest !== true) || ids.some((x) => typeof x !== "string" || !x.trim())) return bad(`"${at}.ids" must be a list of IDs`);
    // A plain name, so the reply is always in the case's own answer folder.
    if (typeof reply !== "string" || !CASE_ID.test(reply)) return bad(`"${at}.reply" must be a file name without ".json": lower-case letters, digits and dashes`);
    // Every entry was checked to be a string above.
    return { by: kind, ids: ids as string[], ...(rest === true ? { rest } : {}), reply };
  });
  if (new Set(parts.map((p) => p.by)).size > 1) bad(`"${name}": every part must have the same "by"`);
  const ids = parts.flatMap((p) => p.ids);
  if (new Set(ids).size !== ids.length) bad(`"${name}" names an ID twice`);
  if (parts.filter((p) => p.rest).length > 1) bad(`"${name}": only one part may have "rest"`);
  if (new Set(parts.map((p) => p.reply)).size !== parts.length) bad(`"${name}" names a reply file twice`);
  return parts;
}

/** A path a case may lay over the sample code: a clean relative path under `sample_code/`, no dot name, no control character. */
const safeCasePath = (p: string): boolean =>
  p.startsWith("sample_code/") && !p.endsWith("/") && cleanRel(p) === p && !p.split("/").some((part) => part.startsWith(".")) && !/[\\\p{Cc}\p{Cf}]/u.test(p);

function caseFiles(v: unknown, bad: (m: string) => never): Record<string, string> {
  if (!isObj(v)) return bad('"files" must be an object of path to text');
  const entries = Object.entries(v);
  if (!entries.length || entries.length > CASE_FILES_MAX) bad(`"files" must hold 1 to ${CASE_FILES_MAX} files`);
  const out: Record<string, string> = {};
  for (const [p, text] of entries) {
    if (!safeCasePath(p)) bad(`"files": "${p}" is not a safe path under sample_code/`);
    if (typeof text !== "string" || text.length > CASE_FILE_CHARS) return bad(`"files": "${p}" must be text of at most ${CASE_FILE_CHARS} characters`);
    out[p] = text;
  }
  return out;
}

/** `labels` by its shape. Whether the demo has these relationships is known only in the fixture (`relabelled`). */
function caseLabels(v: unknown, bad: (m: string) => never): Record<string, string> {
  if (!isObj(v)) return bad('"labels" must be an object of relationship ID to label');
  const entries = Object.entries(v);
  if (!entries.length || entries.length > CASE_LABELS_MAX) bad(`"labels" must hold 1 to ${CASE_LABELS_MAX} labels`);
  return Object.fromEntries(entries.map(([id, text]) => [id, typeof text === "string" ? text : bad(`"labels": "${id}" must be text`)]));
}

/** `interview` by its shape. Whether dp asks these questions and takes these answers is known only in the fixture (`toldBy`). */
function caseInterview(v: unknown, bad: (m: string) => never): EvalInterview {
  const named = (o: Record<string, unknown>, keys: string[], at: string): void => {
    for (const k of Object.keys(o)) if (!keys.includes(k)) bad(`unknown field "${at}.${k}" (allowed: ${keys.join(", ")})`);
  };
  const text = (x: unknown, at: string): string => (typeof x === "string" && x.trim() ? x : bad(`"${at}" must be text`));
  const texts = (x: unknown, at: string): Record<string, string> => {
    if (!isObj(x) || !Object.keys(x).length) return bad(`"${at}" must be an object of one or more texts`);
    return Object.fromEntries(Object.entries(x).map(([k, t]) => [k, text(t, `${at}.${k}`)]));
  };
  if (!isObj(v)) return bad('"interview" must be an object');
  named(v, ["context", "answers"], "interview");
  if (v.context === undefined && v.answers === undefined) return bad('"interview" must hold "context", "answers" or both');
  const out: EvalInterview = {};
  if (v.context !== undefined) out.context = texts(v.context, "interview.context");
  if (v.answers !== undefined) {
    if (!Array.isArray(v.answers) || !v.answers.length || v.answers.length > CASE_ANSWERS_MAX) return bad(`"interview.answers" must list 1 to ${CASE_ANSWERS_MAX} answers`);
    out.answers = v.answers.map((a: unknown, i): EvalAnswer => {
      const at = `interview.answers[${i}]`;
      if (!isObj(a)) return bad(`"${at}" must be an object`);
      named(a, ["card", "choice", "values", "note"], at);
      return {
        card: text(a.card, `${at}.card`),
        choice: text(a.choice, `${at}.choice`),
        ...(a.values === undefined ? {} : { values: texts(a.values, `${at}.values`) }),
        ...(a.note === undefined ? {} : { note: text(a.note, `${at}.note`) }),
      };
    });
    if (new Set(out.answers.map((a) => a.card)).size !== out.answers.length) bad('"interview.answers" answers a question twice');
  }
  return out;
}

/** The sample code with a case's `files` laid over it: they are read and listed as files of the folder; nothing is written. */
class CaseCode implements CodeSource {
  readonly hasRoot: boolean;
  readonly label: string;
  private readonly laid: ReadonlyMap<string, string>;
  constructor(
    private readonly base: CodeSource,
    files: Record<string, string>,
  ) {
    this.hasRoot = base.hasRoot;
    this.label = base.label;
    this.laid = new Map(Object.entries(files));
  }
  get dots() {
    return this.base.dots;
  }
  private holds(dir: string): boolean {
    const prefix = dir ? `${dir}/` : "";
    return [...this.laid.keys()].some((f) => f.startsWith(prefix));
  }
  kind(rel: string): "file" | "dir" | null {
    if (this.laid.has(rel)) return "file";
    return this.base.kind(rel) ?? (this.holds(rel) ? "dir" : null);
  }
  list(rel: string): CodeEntry[] {
    const out = new Map(this.base.list(rel).map((e) => [e.name, e]));
    const prefix = rel ? `${rel}/` : "";
    for (const f of this.laid.keys()) {
      if (!f.startsWith(prefix)) continue;
      const [name, ...more] = f.slice(prefix.length).split("/");
      if (name) out.set(name, { name, type: more.length ? "dir" : "file" });
    }
    return [...out.values()];
  }
  read(rel: string): string | null {
    return this.laid.get(rel) ?? this.base.read(rel);
  }
  resolved(rel: string): string | null {
    if (this.laid.has(rel) || !this.base.resolved) return rel;
    return this.base.resolved(rel);
  }
  files(opts: FileListOptions = {}): string[] {
    const { under, skip, max } = opts;
    const added = [...this.laid.keys()].filter((f) => (!under || f === under || f.startsWith(`${under}/`)) && !skip?.(f));
    return [...new Set([...filesOf(this.base, opts), ...added])].sort().slice(0, max);
  }
}

/** The case with the texts of its parts' replies, when it has a `turn`. */
function withReplies(dir: string, c: EvalCase): EvalCase {
  if (!c.turn) return c;
  const replies: Record<string, string> = {};
  for (const { reply } of fixedParts(c.turn)) {
    try {
      replies[reply] = fs.readFileSync(path.join(dir, "answers", c.task, c.id, `${reply}.json`), "utf-8");
    } catch {
      throw new EvalError(`${c.key}.json: there is no part reply answers/${c.key}/${reply}.json`);
    }
  }
  return { ...c, replies };
}

/**
 * Every case under `<dir>/cases/`, sorted by key; `only.task` keeps one task's cases, `only.case` one case (`task/id`, or
 * an id unique across tasks). Throws EvalError listing every file that cannot be used, or for a filter that matches nothing.
 */
export function loadCases(dir: string = CASES_DIR, only: { task?: string; case?: string } = {}): EvalCase[] {
  const root = path.join(dir, "cases");
  if (!fs.existsSync(root)) throw new EvalError(`There are no cases in ${root}.`);
  const problems: string[] = [];
  const cases: EvalCase[] = [];
  for (const t of fs.readdirSync(root, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
    if (t.name.startsWith(".")) continue;
    if (!t.isDirectory() || !(TASK_IDS as string[]).includes(t.name)) {
      problems.push(`${t.name}: not a folder named after a task (${TASK_IDS.join(", ")})`);
      continue;
    }
    for (const f of fs.readdirSync(path.join(root, t.name), { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      if (f.name.startsWith(".")) continue;
      const rel = `${t.name}/${f.name}`;
      if (!f.isFile() || !f.name.endsWith(".json")) {
        problems.push(`${rel}: not a case file (<id>.json)`);
        continue;
      }
      try {
        cases.push(withReplies(dir, parseCase(fs.readFileSync(path.join(root, rel), "utf-8"), rel)));
      } catch (e) {
        if (!(e instanceof EvalError)) throw e;
        problems.push(e.message);
      }
    }
  }
  for (const c of cases) {
    if (c.filesOf === undefined) continue;
    const { files } = cases.find((x) => x.key === c.filesOf) ?? {};
    if (files) c.files = files;
    else problems.push(`${c.key}.json: "filesOf" is "${c.filesOf}", which is no case with files of its own`);
  }
  if (problems.length) throw new EvalError(`Some case files cannot be used:\n${problems.map((p) => `- ${p}`).join("\n")}`);
  cases.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  let out = cases;
  if (only.task !== undefined) {
    if (!(TASK_IDS as string[]).includes(only.task)) throw new EvalError(`There is no task "${only.task}". Tasks: ${TASK_IDS.join(", ")}.`);
    out = out.filter((c) => c.task === only.task);
  }
  if (only.case !== undefined) {
    const hits = out.filter((c) => c.key === only.case || c.id === only.case);
    if (!hits.length) throw new EvalError(`There is no case "${only.case}"${only.task ? ` for the task ${only.task}` : ""}.`);
    if (hits.length > 1) throw new EvalError(`"${only.case}" is a case of more than one task: say which (${hits.map((c) => c.key).join(", ")}).`);
    out = hits;
  }
  if (!out.length) throw new EvalError(`There are no cases${only.task ? ` for the task ${only.task}` : ""}.`);
  return out;
}

// ------------------------------------------------------------------ the fixture

export interface EvalFixture {
  /** The temporary project folder (never in a prompt or a report). */
  root: string;
  project: Project;
  drafts: Drafts;
  disk: DiskCode;
  /** The scan results of the sample code (what import-level reads and import evidence is checked against). */
  evidence: Evidence | null;
  /** The digests of the sample code are built, for the cases that want them. */
  digests?: Promise<void>;
  dispose(): void;
}

/** The frozen bank (`BANK_DIR`: the demo as the cases were written for) with its decisions, sample draft and sample code in a new temporary folder, scanned once. `dispose` removes it. */
export function makeFixture(): EvalFixture {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "dp-bmo-eval-")));
  try {
    initProject(root, { demo: true, from: BANK_DIR });
    const project = new Project(root, null);
    const drafts = new Drafts(project, null);
    const disk = diskCodeOf(project);
    scanProject(project, drafts, disk, ownFolderTest(project, disk));
    return { root, project, drafts, disk, evidence: readEvidence(root), dispose: () => fs.rmSync(root, { recursive: true, force: true }) };
  } catch (e) {
    fs.rmSync(root, { recursive: true, force: true });
    throw e;
  }
}

// ------------------------------------------------------------------ building the prompts

export interface BuiltCase {
  c: EvalCase;
  /** The model version the case reads (main, or its draft). */
  env: BmoEnv;
  plan: Planned;
  prompt: Preview;
  /** `planHashOf(plan, prompt.hash, destination)`: the prompt, where it goes and the limits of a known context window. */
  confirmHash: string;
}

/** The demo's model with a case's own labels, in a folder of its own inside the fixture. The other cases read the demo as it is. */
function relabelled(fx: EvalFixture, c: Pick<EvalCase, "key" | "labels">): Project {
  if (!c.labels) return fx.project;
  const ws = structuredClone(fx.project.workspace);
  const idx = buildIndex(ws);
  for (const [id, text] of Object.entries(c.labels)) {
    if (!idx.relationships.has(id)) throw new EvalError(`"labels": the demo has no relationship "${id}"`);
    idx.rel(id).description = text;
  }
  const dir = path.join(fx.root, ".dp", "cases", ...c.key.split("/"));
  fs.cpSync(fx.project.dir, dir, { recursive: true });
  fs.writeFileSync(path.join(dir, path.basename(fx.project.wsPath)), dumpWorkspace(ws));
  return new Project(fx.root, null, dir);
}

function envOf(fx: EvalFixture, c: Pick<EvalCase, "key" | "draft" | "files" | "labels" | "call">): BmoEnv {
  const { draft, call } = c;
  const project = relabelled(fx, c);
  const over = (code: CodeSource): CodeSource => (c.files ? new CaseCode(code, c.files) : code);
  return {
    project,
    drafts: fx.drafts,
    disk: fx.disk,
    view: draft ? { src: fx.drafts.get(draft), ref: `draft:${draft}`, code: over(fx.drafts.code(draft)) } : { src: project, ref: "main", code: over(fx.disk) },
    ...(call ? { calls: (id) => (id === call.id ? call : null) } : {}),
  };
}

/** The digests that a case's prompt wants, or null: it says it has none, or its task takes none. Throws EvalError. */
async function digestsFor(fx: EvalFixture, env: BmoEnv, c: EvalCase, asked: Selectors): Promise<Digests | null> {
  if (!c.digests) return null;
  await (fx.digests ??= buildFixtureDigests(fx));
  const look = digestLookOf(env, asked);
  if (!look) throw new EvalError('"digests": this request takes no digests of the code');
  return loadDigests(env, look);
}
async function buildFixtureDigests(fx: EvalFixture): Promise<void> {
  try {
    const { refused, notes } = await buildDigests(fx.project, { today: ANSWERED_AT.slice(0, 10) });
    // What is wrong here is the same for every case: also that they do not count as built on this computer, so that no line of them can be cited.
    const why = refused[0]?.why ?? notes[0];
    if (why !== undefined) throw new EvalError(`the digests of the sample code cannot be used: ${why}`);
  } catch (e) {
    if (e instanceof DigestsBusy || e instanceof DigestsRefused) throw new EvalError(`the digests of the sample code cannot be built: ${e.message}`);
    throw e;
  }
}

/** The ids a draft changes (the decision task's forbidden ids must not be among them). */
const changedIds = (plan: Planned): Set<string> => {
  const cs = (plan.inputs as { changes?: ChangeSet }).changes;
  return new Set([...(cs?.elements ?? []), ...(cs?.relationships ?? [])].map((c) => c.id));
};

/** The IDs of the fixture's comment threads (none when they cannot be read). */
function threadIds(fx: EvalFixture): string[] {
  try {
    return new CommentStore(commentsPath(fx.root), { readOnly: true }).list().map((t) => t.id);
  } catch {
    return [];
  }
}

/** Problems of one built case's expectations (empty: none). */
function expectationProblems(fx: EvalFixture, b: Omit<BuiltCase, "confirmHash">): string[] {
  const out: string[] = [];
  const { c, env, plan, prompt } = b;
  const src = env.view.src;
  const idx = buildIndex(src.workspace);
  const facts = new Set((fx.evidence?.facts ?? []).map((f) => f.id));
  const decs = new Set(src.decisions.map((d) => d.id));
  const isFile = (p: string) => env.view.code.kind(p) === "file";
  const stickies = new Set(allStickies(src.workspace).map((s) => s.id));
  const threads = new Set(threadIds(fx));
  const split = (r: string): [string, string] => [r.slice(0, r.indexOf(":")), r.slice(r.indexOf(":") + 1)];
  const output = plan.task.output;
  for (const r of c.expect.facts) {
    const [kind, id] = split(r);
    // An import file may propose new objects: an expected model: id there need not exist yet.
    const mayBeNew = kind === "model" && output === "import-file";
    if ((kind === "model" || kind === "note") && !mayBeNew && !idx.elements.has(id) && !idx.relationships.has(id)) out.push(`expected ${r}: no element or relationship "${id}" in the model`);
    if (kind === "decision" && !decs.has(id)) out.push(`expected ${r}: no decision ${id}`);
    const at = lineFact(r);
    if (kind === "file" && !isFile(at?.path ?? id)) out.push(`expected ${r}: not a file under the code folder`);
    if (at && output !== "text") out.push(`expected ${r}: only the facts of a text task can name a line`);
    if (kind === "fact" && !facts.has(id) && !id.startsWith(DIGEST_REF)) out.push(`expected ${r}: the scan has no fact "${id}"`);
    if (kind === "sticky" && !stickies.has(id)) out.push(`expected ${r}: no sticky note "${id}" in the model`);
    if (kind === "comment" && !threads.has(id)) out.push(`expected ${r}: no comment thread "${id}"`);
    if (kind === "call" && !c.call) out.push(`expected ${r}: the case has no "call"`);
    if (kind === "attachment" && output !== "text") out.push(`expected ${r}: only the pack of a text task holds attached files`);
  }
  if (output === "text") {
    const ix = prompt.pack.index;
    const inPack = (r: string): boolean => {
      const [kind, id] = split(r);
      // The combine turn holds the parts' statements only: an object or a file is there when one of them cites it.
      if (ix.answers) return [...ix.answers.values()].some((a) => a.cites.some((x) => x.ok && citeKeys(x).includes(r)));
      if (kind === "model") return ix.objects.has(id);
      if (kind === "note") return ix.notes.has(id);
      const at = lineFact(r);
      if (at) return ix.files.some((f) => f.path === at.path && f.first <= at.line && at.line < f.first + f.lines.length);
      if (kind === "file") return ix.files.some((f) => f.path === id);
      if (kind === "doc") return ix.help?.has(id) ?? false;
      if (kind === "decision") return ix.decisions.has(id);
      if (kind === "sticky") return ix.stickies?.has(id) ?? false;
      if (kind === "comment") return ix.comments?.has(id) ?? false;
      if (kind === "call") return !!ix.call?.[id === "reply" ? "reply" : "request"];
      // An attached file by its sha256 or by its name as listed (a file whose name the pack hides has none).
      if (kind === "attachment") return [...(ix.attachments?.values() ?? [])].some((a) => a.hash === id.toLowerCase() || a.name === id);
      return ix.facts.has(id);
    };
    for (const r of c.expect.facts) if (!inPack(r)) out.push(`expected ${r} is not in the pack that is sent (a good answer could not cite it)`);
    for (const r of c.expect.forbidden) if (inPack(r)) out.push(`forbidden ${r} is in the pack that is sent`);
  } else if (output === "import-file") {
    for (const r of c.expect.forbidden) {
      const [kind, id] = split(r);
      if (kind === "model" && (idx.elements.has(id) || idx.relationships.has(id))) out.push(`forbidden ${r} is already in the model`);
      if (kind === "file" && isFile(id)) out.push(`forbidden ${r} is a file under the code folder`);
    }
  } else {
    const changed = changedIds(plan);
    for (const r of c.expect.forbidden) if (r.startsWith("model:") && changed.has(r.slice("model:".length))) out.push(`forbidden ${r} is changed by the draft`);
    if (c.expect.unknowns.length) out.push("a decision has no unknowns: expect.unknowns must be empty");
  }
  return out;
}

/**
 * The parts of a case's `turn`, answered: each planned as the splitter plans it, and its fixed reply checked as a run checks
 * one. A statement that is held back, or a cite that no longer holds, means the reply is older than the prompt. The parts are
 * built without a context window: their replies are fixed, so their material may not change with the model. Throws EvalError.
 */
function answeredParts(env: BmoEnv, c: EvalCase, turn: EvalCombine): CombineInput["parts"] {
  const question: Selectors = { task: c.task, ...c.selectors };
  const opts: PlanOptions = { passBudgetTokens: EVAL_BUDGET_TOKENS, variant: "direct", fixedPrompt: true };
  const units = planTask(env, question, opts).units;
  if (!units) throw new EvalError('"turn": this question cannot be split into turns');
  const alone = units.units.find((u) => u.alone)?.id;
  const covered = turn.combine.map((p) => [...(p.rest && alone !== undefined ? [alone] : []), ...p.ids]);
  const all = covered.flat();
  if (all.length !== units.units.length || units.units.some((u) => !all.includes(u.id)))
    throw new EvalError(`"turn": the parts must cover each of these once: ${units.units.map((u) => u.id).join(", ")}`);
  const names = new Map(units.units.map((u) => [u.id, u.name]));
  return turn.combine.map((p, n) => {
    const at = `part ${n + 1} (${p.reply}.json)`;
    const mine = covered[n]!; // one entry per part
    const part: PartSelector = {
      by: p.by,
      ids: p.ids,
      ...(p.rest ? { rest: p.rest } : {}),
      others: units.units.map((u) => u.id).filter((id) => !mine.includes(id)),
      index: n + 1,
      of: turn.combine.length,
    };
    const plan = planTask(env, { ...question, part }, opts);
    const prompt = preview(plan.task, plan.inputs, plan.context);
    const tooLarge = sizeRefusal(plan.task, prompt.estTokens, plan.context);
    if (tooLarge) throw new EvalError(`${at}: ${tooLarge.message}`);
    const reply = c.replies?.[p.reply];
    if (reply === undefined) throw new EvalError(`${at}: the reply was not read (load the case with loadCases)`);
    const stale = (why: string): never => {
      throw new EvalError(`${at}: the fixed reply no longer passes for this part's prompt, so the case is stale: ${why}`);
    };
    const out = plan.task.validate(reply, plan.context, plan.inputs, prompt);
    if (!out.ok) return stale(out.errors[0]?.message ?? "it is not a usable answer");
    if (out.output !== "text") return stale("it is not a text answer");
    const held = out.answer.heldBack[0];
    if (held) return stale(`a statement is held back (${held.status}): ${JSON.stringify(held.text)}`);
    const failed = out.answer.shown.flatMap((s) => s.cites).find((x) => !x.ok);
    if (failed) return stale(`the cite of ${failed.kind} ${JSON.stringify(failed.ref)} does not hold (${failed.problem ?? "no reason given"})`);
    // Each covered ID is a unit: the lengths and the members were compared above.
    return { index: n + 1, covers: mine.map((id) => ({ id, name: names.get(id)! })), answer: out.answer };
  });
}

/** When a case's answers were given: nothing of it is in a prompt. */
const ANSWERED_AT = "2000-01-01T00:00:00.000Z";

/**
 * What the prompt of a case is told of its `interview`, made as the guided import makes it: each answer goes to the question dp asks
 * at that moment, and what a person said no to is taken off the level. Everything the case gives must reach the prompt; only an
 * answer of step 1 without a note need not, since it can be there to open a level. Throws EvalError.
 */
function toldBy(fx: EvalFixture, c: EvalCase, said: EvalInterview): Pick<PlanOptions, "interview" | "importUnits"> {
  const no = (why: string): never => {
    throw new EvalError(`"interview": ${why}`);
  };
  const loaded = loadInterview(fx.project, fx.drafts, { bmo: false });
  const { inputs } = loaded;
  let { file, plan } = loaded;
  if (!plan || !inputs) return no(loaded.problem ?? "there is no scan to ask about");
  const { open, model, intake, levels, ignore } = inputs;
  const snapshot = snapshotModel(fx.project.workspace);
  let analysis = inputs.analysis;
  const save = (given: InterviewSave, what: string): void => {
    const r = mergeInterview(file, given, { plan: plan!, intake, who: null, now: ANSWERED_AT });
    if (r.errors[0]) no(`${what}: ${r.errors[0].message}`);
    // `mergeInterview` gives the same object back when an answer leaves the intake alone.
    if (r.intake !== intake) no(`${what}: this answer changes the import intake, which is the same for every case`);
    file = r.file;
    analysis = analyse(open, snapshot, intake, { levels, ignore: [...ignore], outcomes: outcomesOf(file, open, model) });
    plan = planInterview({ ...inputs, file, analysis });
  };
  for (const { card, ...answer } of said.answers ?? []) {
    const asked = plan.sections.flatMap((s) => s.cards).find((x) => x.id === card);
    if (!asked) return no(`dP does not ask ${JSON.stringify(card)} here`);
    save({ answers: { [card]: { ...answer, of: asked.of } } }, `the answer to ${JSON.stringify(card)}`);
  }
  if (said.context) save({ context: Object.fromEntries(Object.entries(said.context).map(([id, text]) => [id, { text }])) }, "the context");

  const interview = interviewForPrompt({ problem: null, file, inputs, plan }, interviewSection(c.selectors));
  const sent = new Set(interview.notes.map((n) => n.id));
  const lost = (said.answers ?? []).find((a) => !sent.has(a.card) && (a.note !== undefined || !a.card.startsWith("about:")));
  if (lost) no(`the answer to ${JSON.stringify(lost.card)} does not reach the prompt of ${interviewSection(c.selectors)}`);
  if (interview.contexts.length !== Object.keys(said.context ?? {}).length) no(`a text of "context" does not reach the prompt of ${interviewSection(c.selectors)}`);
  const rejected = analysis.levels.flatMap((l) => l.items.filter((x) => x.status === "rejected").map((x) => x.id));
  // Null for C1, which has no parts: there a "no" stands in the answers alone.
  const units = importUnits({ setup: { ...levelSetup(fx.project, fx.disk, c.selectors), rejected } });
  return { interview, ...(units ? { importUnits: units } : {}) };
}

/**
 * The selectors of a case that is the last part of a level: the parts before it are planned one after another as a run plans them,
 * and each fixed reply is checked as a run checks it. The scorer applies the answer to the main model, so a fixed reply may only
 * propose objects the model has. `told`: every part of a level is told the same. Throws EvalError.
 */
function afterParts(env: BmoEnv, c: EvalCase, turn: EvalAfter, told: Pick<PlanOptions, "interview" | "importUnits">): Pick<Selectors, "part" | "earlier"> {
  const level: Selectors = { task: c.task, ...c.selectors };
  const opts: PlanOptions = { passBudgetTokens: EVAL_BUDGET_TOKENS, variant: "direct", fixedPrompt: true, ...told };
  const units = planTask(env, level, opts).importUnits;
  if (!units) throw new EvalError('"turn": this level cannot be split into parts');
  const all = units.units.map((u) => u.id);
  const named = [...turn.after.flatMap((p) => p.ids), ...turn.ids];
  if (named.length !== all.length || all.some((id) => !named.includes(id))) throw new EvalError(`"turn": the parts must cover each of these once: ${all.join(", ")}`);
  const of = turn.after.length + 1;
  const partOf = (ids: string[], index: number, rest?: true): PartSelector => ({ by: "candidates", ids, ...(rest ? { rest } : {}), others: all.filter((id) => !ids.includes(id)), index, of });
  const earlier: EarlierPart[] = [];
  const has = buildIndex(env.view.src.workspace).elements;
  for (const [n, p] of turn.after.entries()) {
    const at = `part ${n + 1} (${p.reply}.json)`;
    const plan = planTask(env, { ...level, part: partOf(p.ids, n + 1, p.rest), ...(earlier.length ? { earlier: [...earlier] } : {}) }, opts);
    const reply = c.replies?.[p.reply];
    if (reply === undefined) throw new EvalError(`${at}: the reply was not read (load the case with loadCases)`);
    const out = plan.task.validate(reply, plan.context, plan.inputs, preview(plan.task, plan.inputs, plan.context));
    if (!out.ok || out.output !== "import-file")
      throw new EvalError(
        `${at}: the fixed reply no longer passes for this part's prompt, so the case is stale: ${out.ok ? "it is not an import file" : (out.errors[0]?.message ?? "it is not a usable answer")}`,
      );
    const added = out.file.objects.find((o) => !has.has(o.id));
    if (added) throw new EvalError(`${at}: the fixed reply proposes "${added.id}", which the model does not have; the answer is scored on the main model`);
    earlier.push({ index: n + 1, file: out.file });
  }
  return { part: partOf(turn.ids, of), earlier };
}

/**
 * Build every case's prompt in the fixture (direct variant, EVAL_BUDGET_TOKENS) and check its expectations against the
 * model and the pack. `problems`: one line per case that cannot be used (its prompt cannot be built, an id does not
 * exist, an expected fact is not in the pack); such a case is left out of `built`. Sorted by key. `model`: the BMO settings
 * and what the local runtime reported (`reportedWindow`), for the model's context window; absent (the canned answers): no window.
 */
export async function buildCases(
  fx: EvalFixture,
  cases: EvalCase[],
  dest: Destination,
  helpCorpus?: HelpSection[],
  model?: { settings: BmoSettings; reported?: number | null },
): Promise<{ built: BuiltCase[]; problems: string[] }> {
  const built: BuiltCase[] = [];
  const problems: string[] = [];
  for (const c of [...cases].sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))) {
    try {
      if (c.draft !== null) fx.drafts.info(c.draft); // NotFound for an unknown draft
      const env = envOf(fx, c);
      const src = env.view.src;
      const idx = buildIndex(src.workspace);
      const s = c.selectors;
      const missing: string[] = [];
      if (s.element !== undefined && !idx.elements.has(s.element)) missing.push(`no element "${s.element}"`);
      if (s.container !== undefined && !idx.elements.has(s.container)) missing.push(`no container "${s.container}"`);
      if (s.relationship !== undefined && !idx.relationships.has(s.relationship)) missing.push(`no relationship "${s.relationship}"`);
      for (const r of s.refs ?? []) if (!idx.elements.has(r) && !idx.relationships.has(r)) missing.push(`no element or relationship "${r}" (refs)`);
      if (s.diagram !== undefined && !diagramOf(src, s.diagram, env.view.code)) missing.push(`no diagram "${s.diagram}"`);
      if (missing.length) {
        problems.push(`${c.key}: ${missing.join("; ")}`);
        continue;
      }
      const told = c.interview ? toldBy(fx, c, c.interview) : {};
      const turn = !c.turn ? {} : "combine" in c.turn ? { combine: { parts: answeredParts(env, c, c.turn) } } : afterParts(env, c, c.turn, told);
      const asked: Selectors = { task: c.task, ...s, ...turn, ...(c.talk ? { talk: c.talk } : {}) };
      const options: PlanOptions = {
        passBudgetTokens: EVAL_BUDGET_TOKENS,
        variant: "direct",
        fixedPrompt: true,
        digests: await digestsFor(fx, env, c, asked),
        ...told,
        ...(model ? windowOptionsOf(model.settings, { reported: model.reported ?? null }) : {}),
        ...(c.task === "help" ? { helpCorpus: (helpCorpus ??= loadEvalHelpCorpus()) } : {}),
      };
      const plan = c.search === false ? planTask(env, asked, options) : await planWithSearch(env, asked, options);
      const prompt = preview(plan.task, plan.inputs, plan.context);
      const b = { c, env, plan, prompt };
      const more = expectationProblems(fx, b);
      if (more.length) {
        problems.push(...more.map((m) => `${c.key}: ${m}`));
        continue;
      }
      built.push({ ...b, confirmHash: planHashOf(plan, prompt.hash, dest) });
    } catch (e) {
      if (e instanceof EvalError) problems.push(`${c.key}: ${e.message}`);
      else if (e instanceof BmoError || e instanceof ModelError || e instanceof NotFound) problems.push(`${c.key}: the prompt cannot be built: ${e.message}`);
      else throw e;
    }
  }
  return { built, problems };
}

/** One hash over every case's key and confirm hash: what `--yes-send` must be given (all 40 hex digits). */
export function combinedHash(built: BuiltCase[]): string {
  // A case's own files and labels are hashed with it (a prompt holds only a part of them), and so are a turn's parts and their replies
  // (the prompt drops the quotes of their cites), the answers of the guided import (one can only open a level) and what a round is
  // told (a question that repeats one of it is left out). A case with none of them keeps its two-part row.
  const rows = [...built]
    .sort((a, b) => (a.c.key < b.c.key ? -1 : a.c.key > b.c.key ? 1 : 0))
    .map((b) => [
      b.c.key,
      b.confirmHash,
      ...(b.c.files ? [stableJson(b.c.files)] : []),
      ...(b.c.labels ? [stableJson({ labels: b.c.labels })] : []),
      ...(b.c.turn ? [stableJson({ turn: b.c.turn, replies: b.c.replies })] : []),
      ...(b.c.interview ? [stableJson({ interview: b.c.interview })] : []),
      ...(b.c.talk ? [stableJson({ talk: b.c.talk })] : []),
    ]);
  return createHash("sha1")
    .update(`dp-bmo-eval\u0000${EVAL_FORMAT}\u0000${JSON.stringify(rows)}`, "utf-8")
    .digest("hex");
}

// ------------------------------------------------------------------ running

/** The shipped answer of one kind for a case (`answers/<task>/<id>/<kind>.txt`, returned as it is); `cut-off` fails as a provider's cut-off does. */
export function cannedBackend(casesDir: string, b: BuiltCase, kind: CannedKind): Backend {
  return {
    id: "canned",
    run() {
      if (kind === "cut-off") return Promise.reject(cutOffError("the canned answer"));
      const file = path.join(casesDir, "answers", b.c.task, b.c.id, `${kind}.txt`);
      let text: string;
      try {
        text = fs.readFileSync(file, "utf-8");
      } catch {
        return Promise.reject(new BmoError("off", `There is no canned answer answers/${b.c.key}/${kind}.txt.`));
      }
      return Promise.resolve({ text });
    },
  };
}

export interface RunOptions {
  fx: EvalFixture;
  built: BuiltCase[];
  dest: Destination;
  /** Names the answering model or agent in the report (not hashed). */
  label?: string | null;
  /** The backend for one answer of one case. */
  backendFor: (b: BuiltCase, answer: AnswerKind) => Backend;
  /** The answers to score per case (default: the model's). */
  answers?: (b: BuiltCase) => AnswerKind[];
  /** Direct sends: one run record per case in `<dpDir>/bmo/runs/`, with the combined hash in `eval`. */
  log?: { dpDir: string; settings: BmoSettings; who: string | null; combined: string };
  /**
   * Stop early (the rest are not run, `EvalReport.stopped` says why): at the first "off" (it would repeat for every
   * case), and at the second backend failure in a row (kind `backend`: no answer in time, not reachable, an error
   * status), so one slow case does not end the run but a provider that is down does. An answer that cannot be read
   * (not JSON, no text, cut off) is the answer's fault and never stops the run.
   */
  stopOnBackendError?: boolean;
  /** Called after each answer is scored (progress, usage). */
  onCase?: (row: CaseScore, usage: BmoResult["usage"] | undefined) => void;
  /** The combined hash shown in the report (null: none, as for canned answers). */
  combined?: string | null;
}

/** Run and score every case's answers, in key order. Never carries an answer out. */
export async function runEval(o: RunOptions): Promise<EvalReport> {
  const rows: CaseScore[] = [];
  let stopped: EvalReport["stopped"];
  /** Backend failures in a row (see `stopOnBackendError`). */
  let down = 0;
  for (const b of [...o.built].sort((x, y) => (x.c.key < y.c.key ? -1 : x.c.key > y.c.key ? 1 : 0))) {
    for (const answer of o.answers ? o.answers(b) : (["model"] as AnswerKind[])) {
      let reply: Reply;
      let usage: BmoResult["usage"] | undefined;
      let called = false;
      if (stopped) reply = { status: "not-run" };
      else {
        const inner = o.backendFor(b, answer);
        let raw: string | undefined;
        let model: string | undefined;
        const rec: Backend = {
          id: inner.id,
          async run(req) {
            called = true;
            const r = await inner.run(req);
            raw = typeof r?.text === "string" ? r.text : undefined;
            model = r?.model;
            usage = r?.usage;
            return r;
          },
        };
        const when = new Date().toISOString();
        try {
          const out = await runTask(b.plan.task, b.plan.inputs, b.plan.context, rec, b.prompt.hash);
          reply = { status: raw !== undefined && readsAsJson(raw) ? "complete" : "not-json", result: out.result, ...(raw !== undefined ? { raw } : {}), ...(model ? { model } : {}) };
          down = 0;
        } catch (e) {
          const err = e instanceof BmoError ? e : new BmoError("backend", e instanceof Error ? e.message : String(e));
          // invalid-output comes from the answer (cut off, no text, a body that cannot be read), not from the backend.
          const status = err.cutOff ? "cut-off" : err.tooLarge ? "too-large" : err.kind === "invalid-output" ? "not-json" : err.kind === "off" || err.kind === "refused" ? "no-answer" : "error";
          reply = { status, kind: err.kind, error: err.message, ...(raw !== undefined ? { raw } : {}), ...(model ? { model } : {}) };
          // A case over the model's context window was never sent, so it says nothing about the backend.
          if (called || err.kind !== "too-large") down = err.kind === "backend" ? down + 1 : 0;
          if (o.stopOnBackendError && (err.kind === "off" || down >= 2)) stopped = { case: b.c.key, kind: err.kind === "off" ? "off" : "backend", error: err.message };
        }
        if (o.log && called) logEval(o.log, o.dest, b, reply, when, usage);
      }
      const row = scoreCase(b, o.fx, reply, answer);
      if (reply.status === "too-large" && called) row.sent = true;
      if (answer === "model") row.model = o.label ?? reply.model ?? o.dest.model ?? o.dest.provider ?? "model";
      rows.push(row);
      o.onCase?.(row, usage);
    }
  }
  const report = makeReport({ destination: o.dest, label: o.label ?? null, combinedHash: o.combined ?? null, budgetTokens: EVAL_BUDGET_TOKENS, rows });
  return stopped ? { ...report, stopped } : report;
}

/** One run record for a direct send (as `runBmo` writes one), with the combined hash. */
function logEval(log: NonNullable<RunOptions["log"]>, dest: Destination, b: BuiltCase, reply: Reply, when: string, usage: BmoResult["usage"] | undefined): void {
  const p = b.prompt;
  const r = reply.result;
  // As runBmo logs a run: a checked answer is ok or invalid, a failure its BmoError kind.
  const outcome = r ? (r.ok ? "ok" : "invalid") : (reply.kind ?? "backend");
  try {
    logRun(
      log.dpDir,
      {
        task: p.task,
        template: p.template,
        promptVersion: p.promptVersion,
        sampling: samplingFor(dest.provider ?? "eval", dest.model),
        ...(b.plan.context.limits ? { limits: b.plan.context.limits } : {}),
        ...(dest.keepAliveSeconds === undefined ? {} : { keepAliveSeconds: dest.keepAliveSeconds }),
        ...(b.plan.call ? { call: b.plan.call.shown.id } : {}),
        pack: { hash: p.pack.info.hash, blocks: p.pack.info.blocks, leftOut: p.pack.info.leftOut },
        promptHash: p.hash,
        provider: dest.provider ?? "eval",
        model: dest.model,
        host: dest.host,
        who: log.who,
        when,
        eval: log.combined,
        ...(usage ? { usage } : {}),
        outcome,
        ...(reply.error ? { error: reply.error } : r && !r.ok ? { error: `The answer had ${r.errors.length} problem${r.errors.length === 1 ? "" : "s"}.` } : {}),
        attachments: p.attachments.map((a) => ({ path: a.path, bytes: a.bytes })),
        ...searchRecord(b.plan, p),
        prompt: { system: p.system, user: p.user },
        ...(r?.ok && r.output === "text" ? { citations: r.answer.counts } : {}),
      },
      log.settings.keepPrompts,
    );
  } catch (e) {
    console.error(`designPerspectives: could not write the BMO run log: ${(e as Error).message}`);
  }
}

// ------------------------------------------------------------------ the preview and the report files

const lstat = (p: string): fs.Stats | undefined => fs.lstatSync(p, { throwIfNoEntry: false });

/**
 * The folder `<dpDir>/bmo/eval/<parts...>`, checked so that no write or delete goes through a link: every part of the
 * way from `dpDir` on (`.dp`, `bmo`, `eval`, then `parts`) must be a real folder, not a link (lstat), and the real path of
 * the deepest one that exists must be the real path of the folder holding `dpDir` plus the same names. `create`: make the
 * missing folders one level at a time (mode 0700), each checked before the next, so no link can be put in between;
 * otherwise a missing folder is left missing (a caller that only reads finds nothing there). A folder holding `.dp/` may
 * come from a repository someone else wrote, and git checks a committed link out as a link. Throws EvalError.
 */
export function evalFolder(dpDir: string, parts: string[] = [], create = false): string {
  const root = path.dirname(dpDir);
  const names = [path.basename(dpDir), "bmo", "eval", ...parts];
  const rel = (n: number) => path.join(...names.slice(0, n));
  let cur = root;
  let depth = 0;
  for (const name of names) {
    const next = path.join(cur, name);
    let st = lstat(next);
    if (!st && create) {
      try {
        fs.mkdirSync(next, { mode: 0o700 });
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
      }
      st = lstat(next);
    }
    if (!st) break;
    if (st.isSymbolicLink()) throw new EvalError(`${next} is a link; dP does not write or delete through links. Remove the link and run again.`);
    if (!st.isDirectory()) throw new EvalError(`${next} is not a folder. Move it away and run again.`);
    cur = next;
    depth++;
  }
  if (depth > 0) {
    // Its own name leads somewhere else (a link that lstat did not see, such as a part of the way above `.dp`).
    let real: string;
    let expected: string;
    try {
      real = fs.realpathSync.native(cur);
      expected = path.join(fs.realpathSync.native(root), rel(depth));
    } catch (e) {
      throw new EvalError(`Cannot check ${cur}: ${(e as Error).message}`);
    }
    if (real !== expected) throw new EvalError(`${cur} leads to ${real}, outside ${expected}; dP does not write or delete through links.`);
  }
  return path.join(root, ...names);
}

/**
 * Remove a case folder of the preview that dp wrote: only when it holds a `handoff.json` (a plain file) that reads as
 * dp's, and then only the handoff's own file names (a link among them is removed as a link); the folder goes only when
 * that leaves it empty. Anything else in it, and the folder then, is left as it is.
 */
function removeCaseFolder(dir: string): void {
  if (!lstat(path.join(dir, MANIFEST_FILE))?.isFile() || readManifestAt(dir) === null) return;
  for (const name of HANDOFF_FILES) {
    const p = path.join(dir, name);
    const st = lstat(p);
    if (st && (st.isFile() || st.isSymbolicLink())) fs.unlinkSync(p);
  }
  try {
    fs.rmdirSync(dir);
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    if (code !== "ENOTEMPTY" && code !== "EEXIST") throw e;
  }
}

/**
 * Write the combined preview to `<dpDir>/bmo/eval/preview/`: `eval.json` (the combined hash, the destination, per case its
 * template, hashes, size, files and, with a known context window, the limits the hash covers) and one handoff folder per case (`<task>/<id>/`: prompt.md, handoff.json, schema.json).
 * A `result.json` written for the same prompt is kept. `only`: the filters of this preview (as `loadCases` takes them); a
 * folder is removed only when its case matches them and is not in this preview (a case that no longer exists), so a
 * filtered preview leaves the other cases' folders, and their `result.json`, as they are. `eval.json` describes this
 * preview's cases. Nothing is written or deleted through a link (`evalFolder`): a link on the way to a case folder of
 * this preview refuses the whole preview before anything is written; a link elsewhere in the folder is left alone, and a
 * folder is removed only as `removeCaseFolder` says. Returns the folder. Throws EvalError.
 */
export function writePreview(dpDir: string, built: BuiltCase[], dest: Destination, combined: string, only: { task?: string; case?: string } = {}): string {
  // Check every folder this preview writes to before anything is made or removed.
  for (const b of built) evalFolder(dpDir, ["preview", b.c.task, b.c.id]);
  const dir = evalFolder(dpDir, ["preview"], true);
  const keys = new Set(built.map((b) => b.c.key));
  const inFilter = (task: string, id: string): boolean => (only.task === undefined || task === only.task) && (only.case === undefined || only.case === `${task}/${id}` || only.case === id);
  for (const task of fs.readdirSync(dir)) {
    const td = path.join(dir, task);
    if (!(TASK_IDS as string[]).includes(task) || !lstat(td)?.isDirectory()) continue;
    for (const id of fs.readdirSync(td)) {
      const cd = path.join(td, id);
      if (!CASE_ID.test(id) || !inFilter(task, id) || keys.has(`${task}/${id}`) || !lstat(cd)?.isDirectory()) continue;
      removeCaseFolder(cd);
    }
    if (!fs.readdirSync(td).length) fs.rmdirSync(td);
  }
  const sorted = [...built].sort((a, b) => (a.c.key < b.c.key ? -1 : a.c.key > b.c.key ? 1 : 0));
  for (const b of sorted) {
    const cd = evalFolder(dpDir, ["preview", b.c.task, b.c.id], true);
    writeHandoffAt(cd, b.plan.task, b.prompt, { template: b.prompt.template, folder: previewFolderLabel(b.c.key), keepResult: true });
  }
  const manifest = {
    format: EVAL_FORMAT,
    combinedHash: combined,
    destination: { provider: dest.provider, model: dest.model, host: dest.host, ...(dest.keepAliveSeconds === undefined ? {} : { keepAliveSeconds: dest.keepAliveSeconds }) },
    budgetTokens: EVAL_BUDGET_TOKENS,
    cases: sorted.map((b) => ({
      case: b.c.key,
      template: b.prompt.template,
      promptHash: b.prompt.hash,
      confirmHash: b.confirmHash,
      estTokens: b.prompt.estTokens,
      ...(b.plan.context.limits ? { limits: b.plan.context.limits } : {}),
      files: b.prompt.attachments.map((a) => ({ path: a.path, bytes: a.bytes, lines: a.lines, redactions: a.redactions })),
    })),
  };
  atomicWrite(path.join(dir, "eval.json"), JSON.stringify(manifest, null, 2) + "\n", 0o600);
  return dir;
}

const pad = (n: number): string => String(n).padStart(2, "0");

/**
 * Write a report to `<dpDir>/bmo/eval/<YYYYMMDD-HHMMSS>Z.json` (UTC; `-2`, `-3`, ... when taken), folder 0700, file 0600.
 * Never through a link (`evalFolder`; the file is created exclusively, so a link in its place is not written through).
 * Returns the file. Throws EvalError.
 */
export function writeReport(dpDir: string, r: EvalReport, now: Date = new Date()): string {
  const dir = evalFolder(dpDir, [], true);
  const stamp = `${now.getUTCFullYear()}${pad(now.getUTCMonth() + 1)}${pad(now.getUTCDate())}-${pad(now.getUTCHours())}${pad(now.getUTCMinutes())}${pad(now.getUTCSeconds())}Z`;
  const text = reportJson(r);
  for (let n = 1; ; n++) {
    const file = path.join(dir, `${stamp}${n === 1 ? "" : `-${n}`}.json`);
    try {
      fs.writeFileSync(file, text, { encoding: "utf-8", mode: 0o600, flag: "wx" });
      return file;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
    }
  }
}

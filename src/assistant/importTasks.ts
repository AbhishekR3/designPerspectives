/**
 * The import tasks as the routes and the CLI run them without a model (COD-02): build the inputs of a task
 * from the stored scan, the intake, the review feedback and the model, write the handoff folder (a person's own
 * coding agent does the work), and check the result that comes back. Direct backends (`providerBackend.ts`) use the same inputs.
 *
 * The handoff folder holds the prompt; `architecture/import/handoff-request.json` (outside it, so a coding agent
 * cannot change it) remembers what was asked (task, level, container) and the prompt's hash, which `validate`
 * needs again when the result arrives.
 */

import fs from "node:fs";
import path from "node:path";
import { answerNotes } from "../core/checklist.js";
import type { CodeSource } from "../core/codeFiles.js";
import type { Drafts } from "../core/drafts.js";
import { buildIndex, CODE_KEY, getJson, ModelError } from "../core/modelEdits.js";
import type { Project } from "../core/project.js";
import { atomicWrite, isObj, stableJson } from "../core/util.js";
import type { Workspace } from "../core/workspace.js";
import { analyse, defaultState, snapshotModel } from "../import/analysis.js";
import { interviewOutcomes, loadInterview } from "../import/importStatus.js";
import { importDir, leavesProject, readIntake, type Intake } from "../import/intake.js";
import { interviewForPrompt, interviewSection, quoted, type InterviewForPrompt } from "../import/interviewPrompt.js";
import { openOnly } from "../import/openOnly.js";
import { readReview } from "../import/review.js";
import { readEvidence, type Evidence } from "../import/scan.js";
import type { HandoffOffer, HandoffTold } from "../shared/types.js";
import { BmoError, estimateTokens } from "./backend.js";
import { buildDigest, type Digest, type DigestScope } from "./codeExcerpts.js";
import { LOCAL_FILE_KEY, type ContextPack } from "./contextPack.js";
import { limitsFor } from "./contextWindow.js";
import { fileGate, searchGate } from "./fileGate.js";
import { importHintOf, importLossOf, importUnits } from "./importParts.js";
import { handoffPrompt, openHandoffDir, readHandoffResult, readManifest, writeHandoff } from "./handoffBackend.js";
import { modelText, unlabelledRelationships } from "./modelText.js";
import { readNotSecret } from "./notSecret.js";
import { namesClosed } from "./openNow.js";
import { PICK_DIRECT_ONLY, plainText, type PickedFile } from "./packAttachments.js";
import type { PasteExpected } from "./pasteCheck.js";
import { CONTEXT_REASONS, contextFileKey, personContext } from "./personContext.js";
import { HANDOFF_FOLDER, TEMPLATES, type Variant } from "./prompts.js";
import { redactAttachmentText, RedactionScope, withRedaction, type FileSelector } from "./redact.js";
import { windowOptionsOf, type BmoSettings } from "./settings.js";
import {
  getTask,
  levelKinds,
  packBudget,
  preview,
  narrowImport,
  sizeRefusal,
  type DescribeInput,
  type FeedbackNote,
  type ImportLevelInput,
  type ImportPartText,
  type SuggestLabelsInput,
  type Task,
  type TaskContext,
  type TaskResult,
} from "./tasks.js";

/** The tasks that make an import file; the only ones the import handoff offers. */
export const HANDOFF_TASKS = ["import-level", "describe-to-model", "suggest-labels"] as const;
export type HandoffTask = (typeof HANDOFF_TASKS)[number];

/** Who writes the prompt of an import task for a person's own agent: the Import page all of them, `dp scan --prompt` a level only. */
export const importPromptBy = (task: string): string =>
  task === "import-level" ? "write its prompt with dp scan --prompt, or on the Import page of the app" : 'write its prompt on the Import page of the app, under "Use your own coding agent instead"';

export interface HandoffRequest {
  task: HandoffTask;
  level?: "c1" | "c2" | "c3";
  /** C3: the ID of the container whose components are proposed. */
  container?: string;
  /** describe-to-model: the description. */
  text?: string;
  /** The prompt is for a chat app that cannot open files (Wave 15b): it holds everything in its own text and asks for the reply in the chat. */
  chat?: true;
}

/** One line to give a coding agent. */
export const HANDOFF_INSTRUCTION = `Read ${HANDOFF_FOLDER}/prompt.md and follow it; write the result to ${HANDOFF_FOLDER}/result.json.`;

const requestPath = (root: string): string => path.join(importDir(root), "handoff-request.json");
const descriptionPath = (root: string): string => path.join(importDir(root), "handoff-description.txt");

/**
 * Refuses (a ModelError) when the handoff folder is not a plain folder of the project, or when one of the two files beside it
 * leads out of the project through a link: asked before anything is written, and before an answer is read.
 */
function checkHandoffPlaces(root: string): void {
  try {
    openHandoffDir(root, false);
  } catch (e) {
    if (e instanceof BmoError) throw new ModelError(e.message);
    throw e;
  }
  const out = [requestPath(root), descriptionPath(root)].find(leavesProject);
  if (out) throw new ModelError(`architecture/import/${path.basename(out)} leads out of the project through a link, so dp neither reads nor writes it. Remove it, then create the prompt again.`);
}

/** The description of the last describe-to-model handoff, or undefined (another task, none yet, or a link out of the project). */
export function readHandoffDescription(root: string): string | undefined {
  if (leavesProject(descriptionPath(root))) return undefined;
  try {
    return fs.readFileSync(descriptionPath(root), "utf-8");
  } catch {
    return undefined;
  }
}

/** Which part of the model a prompt or an answer is about. */
type HandoffPart = Pick<HandoffRequest, "task" | "level" | "container">;

/** `task`, `level` and `container` of a body, checked. */
function partIn(b: Record<string, unknown>): HandoffPart {
  const task = b.task;
  if (typeof task !== "string" || !(HANDOFF_TASKS as readonly string[]).includes(task)) throw new ModelError(`"task" must be one of ${HANDOFF_TASKS.join(", ")}.`);
  const part: HandoffPart = { task: task as HandoffTask };
  if (b.level !== undefined) {
    if (b.level !== "c1" && b.level !== "c2" && b.level !== "c3") throw new ModelError('"level" must be c1, c2 or c3.');
    part.level = b.level;
  }
  if (b.container !== undefined) {
    if (typeof b.container !== "string" || !b.container.trim()) throw new ModelError('"container" must be a container ID.');
    part.container = b.container.trim();
  }
  if (task === "import-level" && !part.level) throw new ModelError('The task "import-level" needs a "level" (c1, c2 or c3).');
  return part;
}

/** Check a request body ({task, level?, container?, text?, chat?}); a ModelError says what is wrong. */
export function parseHandoffRequest(b: unknown): HandoffRequest {
  if (!isObj(b)) throw new ModelError("The request body must be a JSON object.");
  const req: HandoffRequest = partIn(b);
  if (b.text !== undefined) {
    if (typeof b.text !== "string") throw new ModelError('"text" must be text.');
    req.text = b.text;
  }
  if (b.chat !== undefined) {
    if (b.chat !== true) throw new ModelError('"chat" can only be true (or left out).');
    req.chat = true;
  }
  if (b.localFile !== undefined) throw new ModelError(PICK_DIRECT_ONLY);
  if (req.task === "describe-to-model" && !req.text?.trim()) throw new ModelError('The task "describe-to-model" needs the description as "text".');
  return req;
}

/** `for` of an answer that is brought back: the part it is meant for. Strict: a ModelError says what is wrong, an unknown field too. */
export function parseAnswerFor(v: unknown): HandoffPart {
  if (!isObj(v)) throw new ModelError('"for" must be an object with "task", and "level" and "container" where the task has them.');
  const extra = Object.keys(v).find((k) => !["task", "level", "container"].includes(k));
  // Named only when it can be a field someone tried: any other text of a body is not repeated.
  if (extra !== undefined) throw new ModelError(`Unknown field ${/^\w{1,30}$/.test(extra) ? `"${extra}" ` : ""}in "for"; send only "task", "level" and "container".`);
  const part = partIn(v);
  if (part.level === "c3" && !part.container) throw new ModelError('"for" needs the "container" at C3.');
  return part;
}

/** Whether two are about the same part. A level counts for the import of one only, and a container only at C3. */
export function samePart(a: HandoffPart, b: HandoffPart): boolean {
  return a.task === b.task && (a.task !== "import-level" || interviewSection(a) === interviewSection(b));
}

/**
 * The part an answer is for when all of it is about another one: a level with only things of that level, and at C3 those of one other
 * container. null: it is for `asked`, or nobody can tell, and then the task's own checks say what is wrong with it.
 */
export function answerOfAnother(json: string, asked: HandoffPart, ws: Workspace): HandoffPart | null {
  if (asked.task !== "import-level") return null;
  let v: unknown;
  try {
    v = JSON.parse(json);
  } catch {
    return null;
  }
  if (!isObj(v) || !Array.isArray(v.objects) || !v.objects.length) return null;
  const objects = v.objects as unknown[];
  const each = (key: string, of: readonly unknown[]): boolean => objects.every((o) => isObj(o) && of.includes(o[key]));
  const level = (["c1", "c2", "c3"] as const).find((l) => l === v.level);
  if (!level || !each("type", levelKinds[level])) return null;
  if (level !== "c3") return level === asked.level ? null : { task: "import-level", level };
  const container = isObj(objects[0]) ? objects[0].parent : undefined;
  if (typeof container !== "string" || !isContainer(ws, container) || !each("parent", [container])) return null;
  const of: HandoffPart = { task: "import-level", level, container };
  return samePart(of, asked) ? null : of;
}

const isContainer = (ws: Workspace, id: string): boolean => {
  const idx = buildIndex(ws);
  return idx.elements.has(id) && idx.kindOf(id) === "container";
};

/** The part of a prompt in the words of the guided import, as they stand behind "was for". */
export function partWords({ task, level, container }: HandoffPart, ws: Workspace): string {
  if (task === "suggest-labels") return "the labels";
  if (task === "describe-to-model") return "a description of the system";
  if (level === "c1") return "people and systems";
  if (level === "c2") return "the containers";
  return container !== undefined && isContainer(ws, container) ? `inside ${buildIndex(ws).el(container).name}` : "a container that is not in the model any more";
}

/**
 * The answers on the checklist (REC-05) for the prompt of a level. One to a question of BMO's that names a path that is closed now is
 * left out and counted: the question was written before it was closed, or by an agent that opens what dp does not.
 */
const checklistNotes = (project: Project, code: CodeSource, setup: LevelSetup): ReturnType<typeof answerNotes> => answerNotes(project.root, quoted, namesClosed(code, setup));

/** Typed feedback on the import drafts' review items and drafts, then the answers on the checklist (`onList`), for the next turn. */
export function importFeedback(drafts: Drafts, onList: readonly FeedbackNote[] = answerNotes(drafts.main.root, quoted).notes): FeedbackNote[] {
  const out: FeedbackNote[] = [];
  for (const d of drafts.list()) {
    let review;
    try {
      review = readReview(drafts.main.dir, d.id);
    } catch {
      continue;
    }
    if (!review) continue;
    if (review.draftFeedback) out.push({ id: null, text: review.draftFeedback });
    for (const [key, item] of Object.entries(review.items).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
      if (!item.feedback) continue;
      const id = key.startsWith("object:") || key.startsWith("relationship:") ? key.slice(key.indexOf(":") + 1) : key;
      out.push({ id, text: item.feedback });
    }
  }
  // Kept outside any draft, so an answer outlives the draft whose file asked the question.
  out.push(...onList);
  return out;
}

function taskContext(project: Project, code: CodeSource, variant: Variant = "handoff"): TaskContext {
  // For the key code of an answer. With a problem there is none, and the answer's key code is said to be unchecked.
  const gate = searchGate({ project, view: { code } });
  return { model: { workspace: project.workspace, sidecar: project.sidecar, decisions: project.decisions }, code, gate: "problem" in gate ? null : gate, variant };
}

/** What the digest of a level is made from: the scan, the intake, what BMO may not open and, at C3, the container. */
export interface LevelSetup {
  level: "c1" | "c2" | "c3";
  /** The scan without what the intake closed since (`openOnly`). */
  evidence: Evidence;
  intake: Intake;
  ignore: string[];
  /** The candidates a person rejected in the interview, by ID: BMO is asked about none of them, as if they were on the ignore list. */
  rejected: string[];
  /** Whether a path lies in the project's own folders. */
  own: (rel: string) => boolean;
  /** The file gate, for the files people named. */
  gate: FileSelector;
  container?: { id: string; name: string; codePaths: string[] };
}

/** The setup of a level, from the project as it is now. A ModelError says what is missing (a scan, a container) or cannot be read. */
export function levelSetup(project: Project, code: CodeSource, req: Pick<HandoffRequest, "level" | "container">): LevelSetup {
  project.reloadIfChanged();
  const ws = project.workspace;
  const level = req.level!;
  const evidence = readEvidence(project.root);
  if (!evidence) throw new ModelError("Scan the code first: BMO's prompt is built from the scan.");
  const { errors } = readIntake(project.root);
  if (errors.length) throw new ModelError(`The intake has problems: ${errors.map((e) => (e.path ? `${e.path} ${e.message}` : e.message)).join("; ")}`);
  // BMO's file gate: an intake or ignore list that is there but cannot be read (no read permission, a folder by that name)
  // reads as no file to `readIntake`, whose defaults close nothing; the gate refuses then, and so does the digest.
  const files = fileGate({ project, view: { code } });
  if ("problem" in files) throw new ModelError(`BMO cannot read the code now: ${files.problem}`);
  const { intake, ignore } = files;
  let container: { id: string; name: string; codePaths: string[] } | undefined;
  if (level === "c3") {
    if (!req.container) throw new ModelError('A C3 turn is for one container: give its ID as "container".');
    const idx = buildIndex(ws);
    if (!idx.elements.has(req.container) || idx.kindOf(req.container) !== "container") {
      const ids = [...idx.elements.keys()].filter((id) => idx.kindOf(id) === "container");
      throw new ModelError(`There is no container "${req.container}" in the model.${ids.length ? ` Containers: ${ids.join(", ")}.` : " Accept the C2 containers first."}`);
    }
    container = { id: req.container, name: idx.el(req.container).name, codePaths: getJson<string>(idx.el(req.container), CODE_KEY).map(String) };
  }
  const open = openOnly(evidence, intake);
  return { level, evidence: open, intake, ignore, rejected: rejectedCandidates(project, open, intake, ignore), own: files.own, gate: files.gate, ...(container ? { container } : {}) };
}

/** The candidates a person said no to in the interview: not those on the ignore list, nor one that is in the model all the same. */
function rejectedCandidates(project: Project, open: Evidence, intake: Intake, ignore: string[]): string[] {
  const outcomes = interviewOutcomes(project, open);
  if (!Object.values(outcomes).includes("rejected")) return [];
  const { levels } = analyse(open, snapshotModel(project.workspace), intake, { ...defaultState(), ignore, outcomes });
  return levels.flatMap((l) => l.items.filter((c) => c.status === "rejected").map((c) => c.id));
}

/** What people said that goes into the prompt of a level (Wave 15b). Read once for a prompt, and once for all parts of a level. */
export interface Told {
  /** Masked. */
  interview: InterviewForPrompt;
  /** The file of a person's computer they picked for this run, as it was read. It is masked with the digest's files, under the redaction of the build. */
  picked?: { path: string; name: string; bytes: number; text: string };
}

/** What the guided import says about the level of a request, masked: the answers of the section, the general context and the files. */
export const interviewFor = (project: Project, drafts: Drafts, req: Pick<HandoffRequest, "level" | "container">): InterviewForPrompt =>
  interviewForPrompt(loadInterview(project, drafts), interviewSection(req));

/** The files a digest holds whole. dp writes a cut one with other words, and a line of a file starts with its number, so none can pass for a title. */
const wholeIn = (d: Digest): ReadonlySet<string> => new Set(d.attachments.filter((a) => [")", ";"].some((end) => d.text.includes(`\n### ${a.path} (${a.lines} lines${end}`))).map((a) => a.path));

/** The person-context block of a level. `digest`: the one it stands beside. */
function peopleBlock(told: Told, gate: FileSelector, digest?: Digest): NonNullable<ImportLevelInput["personContext"]> {
  const { interview } = told;
  let picked: (PickedFile & { text: string }) | undefined;
  if (told.picked) {
    const { text, ...file } = told.picked;
    const key = `${LOCAL_FILE_KEY}${file.name}`;
    const r = redactAttachmentText(key, plainText(text));
    picked = { ...file, redactions: r.failed ? 0 : r.count, key: r.failed ? null : key, text: r.failed ? "" : r.text };
  }
  const made = personContext({
    contexts: interview.contexts,
    files: interview.files.map((f) => f.code),
    local: interview.local,
    gate,
    inDigest: digest ? wholeIn(digest) : new Set(),
    ...(picked ? { picked } : {}),
  });
  const { text: _text, ...read } = picked ?? { text: "" };
  const block = { ...made, ...(picked ? { picked: read as PickedFile } : {}) };
  if (interview.problem === null) return block;
  return { ...block, leftOut: [{ what: "the answers of the guided import", reason: "not opened: dp could not read them", block: "feedback" }, ...block.leftOut] };
}

/**
 * The settings' budget for the digest, less what the person-context block takes (never below 0). For a prompt no context window limits:
 * nothing else would then keep the two together within the budget. The plan keeps the number too (`Planned.digestCap`), so that dp
 * offers to split a level by the room the digest really has.
 */
export function digestCapOf(o: { setup: LevelSetup; told: Told; budget?: number | undefined; variant: Variant; sizes: Pick<TaskContext, "packTokens" | "maxInputTokens"> }): number | undefined {
  const { setup, budget } = o;
  const template = TEMPLATES["import-level"];
  const room = packBudget(template.system(o.variant, setup.level), o.sizes);
  // As if the digest held none of the files: that is the most it can be.
  const all = peopleBlock(o.told, setup.gate).items.reduce((n, it) => n + estimateTokens(`${it.text}\n\n`), 0);
  const tokens = room === null ? all : Math.min(all, Math.floor(template.shares["person-context"]! * room));
  return tokens ? Math.max(0, Math.min(setup.intake.settings.passBudgetTokens, budget ?? Infinity) - tokens) : budget;
}

/** One part of a level, or of the labels (Wave 33, `importParts.ts`). */
export interface InputPart {
  /** import-level: what of the level the part reads, and the blocks dp writes about it. */
  scope?: DigestScope;
  text?: ImportPartText;
  /** suggest-labels: the relationships it asks about. */
  only?: ReadonlySet<string>;
}

/**
 * The inputs of the requested task, from the project as it is now. A ModelError says what is missing (`levelSetup`).
 * `maxDigestTokens`: the most the digest may be (a direct run's budget from the BMO settings, or what the model's context
 * window leaves for it); the digest is cut at the lower of it and the intake's budget. `setup`: the level's, when the caller
 * read it already. `told`: what people said (import-level); without it the prompt says nothing of the guided import.
 */
export function buildInputs(
  project: Project,
  drafts: Drafts,
  code: CodeSource,
  req: HandoffRequest,
  opts: { maxDigestTokens?: number; setup?: LevelSetup; part?: InputPart; told?: Told } = {},
): ImportLevelInput | DescribeInput | SuggestLabelsInput {
  const { part, told } = opts;
  const setup = req.task === "import-level" ? (opts.setup ?? levelSetup(project, code, req)) : null;
  if (!setup) project.reloadIfChanged();
  const ws = project.workspace;
  const summary = (root?: string) => modelText(ws, project.sidecar, root ? { root } : {});
  if (!setup) {
    if (req.task === "describe-to-model") return { text: req.text ?? "", modelSummary: summary() };
    const all = unlabelledRelationships(ws);
    return part?.only ? { relationships: all.filter((r) => part.only!.has(r.id)), part: true } : { relationships: all };
  }
  const { level, evidence, intake, own, container } = setup;
  const ignore = [...setup.ignore, ...setup.rejected];
  const budgetTokens = Math.min(intake.settings.passBudgetTokens, opts.maxDigestTokens ?? Infinity);
  const digest = buildDigest(evidence, code, intake, { level, budgetTokens, ignore, own, ...(container ? { container } : {}), ...(part?.scope ? { scope: part.scope } : {}) });
  // The reply to a written prompt is read with the feedback that prompt had, and the number of answers left out of it.
  const had = told?.interview.feedback;
  const onList = had ? { notes: [], leftOut: 0 } : checklistNotes(project, code, setup);
  return {
    level,
    digest,
    intake,
    feedback: had ?? importFeedback(drafts, onList.notes),
    ...(told ? { interview: { ...told.interview, more: told.interview.more + onList.leftOut }, personContext: peopleBlock(told, setup.gate, digest) } : {}),
    modelSummary: summary(container?.id),
    ignore,
    ...(container ? { container: { id: container.id, name: container.name } } : {}),
    ...(part?.text ? { part: part.text } : {}),
  };
}

/** The most times the digest of one prompt is built. */
const MAX_DIGEST_PASSES = 4;
/** Tokens the manifest may still grow by in the last pass, where it says what the digest left out: a longer count, a line for one more file that was cut. */
const MANIFEST_ROOM = 30;

/**
 * `buildInputs`, with the digest cut until the whole prompt fits in `inputTokens` (Wave 14a: what the model's context window
 * leaves; absent: the digest is not cut to fit). What the rest of the prompt takes is known only once it was built, so the
 * prompt is built and measured, and the digest is built again with what is left, up to four times in all. When it still does
 * not fit, the last one is returned and the size check refuses it (`sizeRefusal`).
 *
 * A redaction remembers what the inputs it saw masked and let through, so each pass reads the code under a new one (`fresh`),
 * and only the last pass's is returned: nothing of a digest that was thrown away reaches the preview's lists.
 */
export function fitInputs(
  project: Project,
  drafts: Drafts,
  code: CodeSource,
  req: HandoffRequest,
  o: { maxDigestTokens?: number; inputTokens?: number; setup?: LevelSetup; part?: InputPart; told?: Told; fresh: () => RedactionScope; context: (redaction: RedactionScope) => TaskContext },
): { inputs: ReturnType<typeof buildInputs>; redaction: RedactionScope } {
  const task = getTask(req.task) as Task<unknown>;
  const limit = o.inputTokens;
  let max = limit === undefined ? o.maxDigestTokens : Math.min(limit, o.maxDigestTokens ?? Infinity);
  for (let pass = 1; ; pass++) {
    const redaction = o.fresh();
    const given = { ...(o.setup ? { setup: o.setup } : {}), ...(o.part ? { part: o.part } : {}), ...(o.told ? { told: o.told } : {}), ...(max === undefined ? {} : { maxDigestTokens: max }) };
    const inputs = withRedaction(redaction, () => buildInputs(project, drafts, code, req, given));
    const digest = "digest" in inputs ? inputs.digest : undefined;
    if (limit === undefined || !digest || pass === MAX_DIGEST_PASSES || max === 0) return { inputs, redaction };
    let estTokens: number;
    try {
      ({ estTokens } = preview(task, inputs, o.context(redaction)));
    } catch {
      return { inputs, redaction }; // the prompt cannot be built: the preview says why
    }
    if (estTokens <= limit) return { inputs, redaction };
    // What is left for the digest once the rest is taken off (2: both numbers are rounded up).
    max = Math.max(0, limit - (estTokens - digest.estTokens) - 2 - (pass === MAX_DIGEST_PASSES - 1 ? MANIFEST_ROOM : 0));
  }
}

/**
 * Build the prompt for the handoff variant and write the handoff folder; returns what the page shows ("Copy prompt") and what the
 * CLI prints. `settings`: the BMO settings (`requireLlmOn` returns them). With a context window typed for the handoff the digest
 * is cut to fit it, and a prompt that is still over it is refused (a ModelError, nothing is written); without one there is no limit.
 * `split`: what the prompt loses for its size, when the parts of the level or the list would hold it (Wave 33).
 *
 * With `chat` (Wave 15b) the prompt is the one of a direct run: for an app that opens no file and writes none. Everything is in the
 * text, so the folder gets no copy of the digest, the intake or the feedback, and those of an earlier prompt are removed.
 */
export function writeImportHandoff(project: Project, drafts: Drafts, code: CodeSource, req: HandoffRequest, settings?: BmoSettings): HandoffOffer {
  checkHandoffPlaces(project.root);
  const task = getTask(req.task) as Task<unknown>;
  // The project's "not a secret" list applies here as in a BMO run (Wave 25a). "Send as it is" does not: this handoff has no
  // preview whose hash a person confirms, so everything else stays masked.
  const list = readNotSecret(project.root);
  const fresh = () => new RedactionScope({ notSecret: list.entries, notSecretProblem: list.problem });
  const w = settings ? windowOptionsOf(settings, { handoff: true }) : null;
  const limits = w?.window ? limitsFor(w.window, { task: task.maxOutputTokens, ...w.replyCaps }) : null;
  const sizes: Pick<TaskContext, "limits" | "maxInputTokens"> = limits ? { limits, maxInputTokens: limits.inputTokens } : {};
  const variant: Variant = req.chat ? "direct" : "handoff";
  const base = taskContext(project, code, variant);
  const narrow = req.task === "import-level" && req.level ? { narrow: narrowImport(req.level, !!limits) } : {};
  const context = (redaction: RedactionScope): TaskContext => ({ ...base, ...sizes, ...narrow, redaction });
  const setup = req.task === "import-level" ? levelSetup(project, code, req) : undefined;
  const told: Told | undefined = setup && { interview: interviewFor(project, drafts, req) };
  const digestCap = setup && told && !limits ? digestCapOf({ setup, told, variant, sizes }) : undefined;
  const { inputs, redaction } = fitInputs(project, drafts, code, req, {
    ...(setup ? { setup } : {}),
    ...(told ? { told } : {}),
    ...(digestCap === undefined ? {} : { maxDigestTokens: digestCap }),
    ...(limits ? { inputTokens: limits.inputTokens } : {}),
    fresh,
    context,
  });
  let built;
  try {
    built = preview(task, inputs, context(redaction));
    const tooLarge = sizeRefusal(task, built.estTokens, { ...sizes, ...narrow });
    if (tooLarge) throw tooLarge;
  } catch (e) {
    if (e instanceof BmoError) throw new ModelError(e.message);
    throw e;
  }
  const how = { template: built.template, ...(req.chat ? { chat: true as const } : {}) };
  const manifest = writeHandoff(project.root, task, built, how);
  const { text: _text, ...rest } = req;
  const units = setup ? importUnits({ setup }) : req.task === "suggest-labels" ? importUnits({ labels: (inputs as SuggestLabelsInput).relationships }) : null;
  const measured = { task, inputs, context: context(redaction), ...(units ? { importUnits: units } : {}), ...(digestCap === undefined ? {} : { digestCap }) };
  const split = importHintOf(measured, built.estTokens);
  const lost = split ? null : importLossOf(measured);
  // Kept for the reply: only what does not fit in one prompt can be asked for in parts.
  atomicWrite(requestPath(project.root), stableJson({ ...rest, ...(split ? { split: true } : {}), hash: manifest.hash }));
  // The description is what a person typed: kept by the server so the draft made from the result can check the notes against it.
  if (req.task === "describe-to-model") atomicWrite(descriptionPath(project.root), req.text ?? "");
  else fs.rmSync(descriptionPath(project.root), { force: true });
  return {
    ...manifest,
    prompt: handoffPrompt(task, built, how),
    folder: HANDOFF_FOLDER,
    instruction: HANDOFF_INSTRUCTION,
    estTokens: built.estTokens,
    ...(told ? { told: toldText(told.interview, inputs as ImportLevelInput, built.pack, { chat: !!req.chat, onList: checklistNotes(project, code, setup!).notes.length }) } : {}),
    ...(split ? { split } : {}),
    ...(lost !== null ? { lost } : {}),
  };
}

const listed = (all: readonly string[]): string => (all.length > 1 ? `${all.slice(0, -1).join(", ")} and ${all.at(-1)!}` : (all[0] ?? ""));

/** What of the guided import stands in a prompt that was built from `inputs`, in words for the person who takes it along. `onList`: how many of its feedback notes are answers on the checklist. */
function toldText(i: InterviewForPrompt, inputs: ImportLevelInput, pack: ContextPack, { chat, onList }: { chat: boolean; onList: number }): HandoffTold {
  const placed = new Set(pack.placed);
  const inDigest = wholeIn(inputs.digest);
  const files = i.files.map((f) => f.code).filter((p) => placed.has(contextFileKey(p)) || inDigest.has(p));
  // The first questions of the guided import have a block of their own: what is known there was typed too.
  const { system, audience, ownership, runtime, glossary, scope } = inputs.intake;
  const first = [system.name, system.purpose, audience, ownership, runtime].some((t) => t.trim() !== "") || glossary.length + scope.otherRepos.length > 0;
  const parts = [
    ...(first ? ["your answers about the system"] : []),
    ...(i.notes.length ? [`${i.notes.length}${first ? " more" : ""} of your answers`] : []),
    ...(onList > 0 ? ["your answers on the checklist"] : []),
    ...(inputs.feedback.length > onList ? ["your feedback on drafts"] : []),
    ...(i.contexts.some((_c, n) => placed.has(`context:${n + 1}`)) ? ["what you wrote about the project"] : []),
    ...(files.length ? [`what is in ${listed(files)}`] : []),
  ];
  const itself = chat ? "Add it to the chat yourself if BMO should read it." : "Your agent can open it itself.";
  const reasons = new Map(pack.manifest.leftOut.flatMap((l) => (l.block === "person-context" && l.key ? [[l.key, l.reason] as const] : [])));
  const why = (path: string): string => {
    const reason = reasons.get(contextFileKey(path)) ?? "";
    if (reason === CONTEXT_REASONS.gone) return "is not there any more, so it is not in the prompt.";
    if (reason === CONTEXT_REASONS.text) return "is not plain text, so it is not in the prompt.";
    if (reason.startsWith("budget")) return `is too large for the prompt. ${itself}`;
    return "is closed for BMO, so it is not in the prompt.";
  };
  return {
    text: parts.length ? `BMO is told ${listed(parts)}.` : "BMO is told nothing you typed yet.",
    notSent: [
      ...i.files
        .map((f) => f.code)
        .filter((p) => !files.includes(p))
        .map((p) => `${p} ${why(p)}`),
      ...i.local.map((f) => `${f.name} is on this computer, so it is not in the prompt. ${itself}`),
    ],
  };
}

interface StoredRequest extends Omit<HandoffRequest, "text"> {
  hash: string;
  /** It could be asked for in parts (`HandoffOffer.split`). */
  split?: true;
}

/** What the last handoff asked for, or null: none yet, not one dp wrote, or a link out of the project. */
export function readRequest(root: string): StoredRequest | null {
  if (leavesProject(requestPath(root))) return null;
  try {
    const v: unknown = JSON.parse(fs.readFileSync(requestPath(root), "utf-8"));
    if (!isObj(v) || typeof v.hash !== "string" || !(HANDOFF_TASKS as readonly string[]).includes(v.task as string)) return null;
    return {
      task: v.task as HandoffTask,
      hash: v.hash,
      ...(typeof v.level === "string" ? { level: v.level as "c1" | "c2" | "c3" } : {}),
      ...(typeof v.container === "string" ? { container: v.container } : {}),
      ...(v.chat === true ? { chat: true as const } : {}),
      ...(v.split === true ? { split: true as const } : {}),
    };
  } catch {
    return null;
  }
}

/** What a pasted reply to the last prompt should be (`checkPaste`). One that was cut off can be asked for in parts, where the prompt had more than one part. */
export function pasteExpected(req: Pick<StoredRequest, "task" | "split"> | null): PasteExpected {
  const parts = !req?.split ? null : req.task === "suggest-labels" ? "labels" : "level";
  return { output: "import-file", ...(parts ? { parts } : {}) };
}

/**
 * Check the answer of the last handoff: `text` (pasted), or `result.json` of the handoff folder. A ModelError when
 * there is no handoff or no result, or the result was written for another prompt. The checks of the task itself
 * (levels, evidence, the import checks) come back as `{ok: false, errors, pasteBack}`.
 */
export function checkHandoffResult(project: Project, drafts: Drafts, code: CodeSource, text?: string): { task: HandoffTask; request: StoredRequest; result: TaskResult } {
  checkHandoffPlaces(project.root);
  const req = readRequest(project.root);
  if (!req || !readManifest(project.root)) throw new ModelError("No handoff has been written yet: create the prompt first.");
  let raw = text;
  if (raw === undefined) {
    let r;
    try {
      r = readHandoffResult(project.root);
    } catch (e) {
      if (e instanceof BmoError) throw new ModelError(e.message);
      throw e;
    }
    if (!r) throw new ModelError(`There is no result yet. Give ${HANDOFF_FOLDER}/prompt.md to your coding agent and let it write ${HANDOFF_FOLDER}/result.json, or paste the result.`);
    if (!r.manifest || r.manifest.hash !== req.hash) throw new ModelError("result.json belongs to another prompt (the handoff was written again). Write the handoff again and run the new prompt.");
    raw = r.raw;
  }
  const task = getTask(req.task) as Task<unknown>;
  const inputs = buildInputs(project, drafts, code, { ...req, ...(req.task === "describe-to-model" ? { text: "-" } : {}) });
  let result: TaskResult;
  try {
    result = task.validate(raw, taskContext(project, code), inputs);
  } catch (e) {
    if (e instanceof BmoError) throw new ModelError(e.message);
    throw e;
  }
  return { task: req.task, request: req, result };
}

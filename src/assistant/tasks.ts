/**
 * BMO's tasks (plan section 6): what BMO can be asked, how each prompt is built and how each answer is
 * checked. A task takes plain data (workspace text, change sets, strings, a digest) so the routes can
 * assemble its inputs from any model version; tasks never reach into a Project or the drafts.
 *
 * Flow: `preview(task, inputs, ctx)` builds the exact prompt and its hash; the person sees the prompt and the
 * list of file excerpts (`attachments`); `runTask(..., confirmHash)` rebuilds it and refuses to run if the
 * hash differs (what was shown is what goes). The answer is checked by the task's `validate`:
 * - "import-file": the JSON is taken from the answer (a fenced code block or leading prose is tolerated,
 *   nothing cleverer), then `parseImportFile`, the task's own rules, and `checkImport`;
 * - "decision": a strict JSON object checked by the import schema's decision rules;
 * - "text": the citation contract (`CITED_TEXT_SCHEMA`): statements with cites, checked against the context pack
 *   that was sent (`citations.ts`). The reviews (Wave 11) have their statements under a verdict or under stars, and give rows beside
 *   the checked statements (`reviewAnswer.ts`, `reviewRows.ts`); a round of a talk (Wave 20) has questions for the person beside them
 *   (`talkAnswer.ts`). Shown; a chat turn, and a round of a person's own talk, is kept in the person's own conversation (`conversations.ts`, Wave 33).
 * Every prompt is built from a template of the registry (`prompts.ts`, `templateFor`) and a context pack
 * (`contextPack.ts`): the template gives the system text, the block order and the budget shares; the pack the blocks.
 * Problems come back as `{ok: false, errors, pasteBack}`: the text a person copies back to BMO. Nothing is
 * ever repaired. `runTask` throws only `BmoError`.
 * Size (Wave 14a): `sizeRefusal` is the one check of a prompt against its limit (the model's context window when it is
 * known, else the settings' budget plus room for the rest), for a run, a handoff written and the CLI.
 */

import type { CodeGate, CodeSource } from "../core/codeFiles.js";
import { buildIndex, elementSummary } from "../core/modelEdits.js";
import { intakeData, type Intake } from "../import/intake.js";
import { checkImport, type ModelView } from "../import/checks.js";
import { interviewData, type InterviewForPrompt } from "../import/interviewPrompt.js";
import { parseImportFile, pointer, schemaErrors, IMPORT_SCHEMA } from "../import/schema.js";
import { joinLines, stableJson } from "../core/util.js";

import type {
  AmbiguousImport,
  BmoCitedAnswer,
  BmoCiteKind,
  BmoRatings,
  BmoReview,
  BmoReviewScope,
  BmoRunLimits,
  BmoStatementStatus,
  BmoTalkAsked,
  BmoTalkKind,
  ChangeSet,
  FieldError,
  ImportChoice,
  ImportFile,
  ImportObjectType,
  KeyCodeProposal,
} from "../shared/types.js";
import { OBSERVED_CALL_LABEL } from "../shared/types.js";
import { AnswerShape, type AnswerStatement } from "./answerShape.js";
import { asBmoError, BmoError, estimateTokens, promptHash, type Backend } from "./backend.js";
import { answerLines, namesOf, squashSpace, verifyAnswer, type CombineInput, type Matchable } from "./citations.js";
import type { Digest, Sent } from "./codeExcerpts.js";
import { tooLargeText, type TooLarge } from "./contextWindow.js";
import { buildPack, callItem, modelItem, NO_HIDDEN, plainItem, type ContextPack, type LeftOut, type PackBlockInput, type PackItem, type VisibilityRule } from "./contextPack.js";
import { choicesFrom, importsBlockText } from "./importChoices.js";
import { proposalsFrom } from "./keyCodeProposals.js";
import { changesText, labelText, type LabelCandidate } from "./modelText.js";
import type { CallShown } from "./observedCall.js";
import { ATTACHED_FILES_HEAD, type PickedFile } from "./packAttachments.js";
import {
  antipatternSchema,
  BMO_HANDOFF_FOLDER,
  CITED_TEXT_SCHEMA,
  decisionsSchema,
  DECISION_FIELDS,
  DECISION_SCHEMA,
  EARLIER_ANSWERS,
  intakeText,
  jsonText,
  PROMPT_VERSION,
  REVIEW_CITE_KINDS,
  suggestLabelsSystem,
  talkSchema,
  TEMPLATES,
  templateRef,
  userText,
  withDigests,
  type BlockName,
  type Template,
  type Variant,
} from "./prompts.js";
import { buildWithRedaction, redactValue, secretIn, type RedactionScope } from "./redact.js";
import { readRatings, readReview } from "./reviewAnswer.js";
import { COUPLING_HEAD, FINDINGS_HEAD } from "./reviewBlocks.js";
import { ratingRows, ratingsMarkdown, reviewMarkdown, reviewRows, type AskedEntry } from "./reviewRows.js";
import { askedOf, readTalk, talkMarkdown } from "./talkAnswer.js";
import { EARLIER_HEAD, TOLD_HEAD, WROTE_HEAD } from "./talkBlocks.js";

export type { Sent };

export type TaskOutput = "import-file" | "text" | "decision";

export interface TaskContext {
  /** The model version an answer is checked against (IDs resolve, names unique). */
  model: ModelView;
  /** Where code paths and file evidence are checked; null: not checked (a warning says so). */
  code: CodeSource | null;
  /** The file gate over `code`, for the key code of an import file (COD-15); none: a warning says that it was not checked. */
  gate?: CodeGate | null;
  /** "direct" (default): the backend gets only this prompt. "handoff": a person's own coding agent runs it. */
  variant?: Variant;
  /** A run whose prompt is larger than this (estimated tokens) is refused as too large (`sizeRefusal`). */
  maxInputTokens?: number;
  /** What dp fills the prompt up to (estimated tokens); absent: `maxInputTokens`. The pack's budget is this minus the system text. */
  packTokens?: number;
  /**
   * The model's context window and what it leaves (Wave 14a), when it is known: `maxInputTokens` is then its `inputTokens`.
   * Put here by `planTask` only; the confirm hash, the run log and the request read it from here.
   */
  limits?: BmoRunLimits;
  /** What the task is about and the window leaves no room for ("the element's code"): the prompt is refused (`sizeRefusal`), whatever its size. */
  noRoomFor?: string;
  /** About how many tokens an observed call would add that is far too large to be put into the prompt (Wave 29): the prompt is refused, whatever its size. */
  notBuiltTokens?: number;
  /** What to make smaller when the prompt is too large, a whole sentence, where the plan knows better than the task (Wave 33). */
  narrow?: string;
  /** What the person may not see (Wave 19): the second look at a pack that is built without it. */
  hidden?: VisibilityRule;
  /**
   * The build's redaction (Wave 25a): the "send as it is" choice and the project's "not a secret" list, and what was masked.
   * Every build of these inputs runs with it (`buildWithRedaction`), each from the same state, so a rebuild sends the same text. Absent: everything is masked.
   */
  redaction?: RedactionScope;
}

export interface BuiltPrompt {
  /** The template that built it, `id@version`. */
  template: string;
  /** The context pack: the blocks, the manifest, the cite index. */
  pack: ContextPack;
  system: string;
  user: string;
  /** Exactly the file excerpts the prompt includes (after redaction and cutting). */
  attachments: Sent[];
  estTokens: number;
  /** Values hidden in the data blocks (the excerpts' own counts are in `attachments`). */
  redactions: number;
  /** Extra files the handoff writes next to the prompt (name → content), already redacted. */
  handoffFiles?: Record<string, string>;
  /** The JSON Schema of the answer and the cite kinds it takes, when the template has its own (`Template.citeKinds`, Wave 33); absent: the task's. */
  schema?: object;
  citeKinds?: readonly BmoCiteKind[];
}

export interface Preview extends BuiltPrompt {
  task: TaskId;
  promptVersion: string;
  output: TaskOutput;
  hash: string;
}

/** A decision proposed by BMO: the input of `createDecision`, status always "proposed". */
export interface DecisionProposal {
  title: string;
  status: "proposed";
  context: string;
  decision: string;
  alternatives: { name: string; whyNot?: string }[];
  affects: string[];
}

export interface TextResult {
  ok: true;
  output: "text";
  /** The shown statements as Markdown (for Copy): bullets, or grouped under the rows of a review. */
  text: string;
  /** Every statement with its citation status. */
  answer: BmoCitedAnswer;
  proposals?: KeyCodeProposal[];
  imports?: ImportChoice[];
  /** antipattern-review and check-decisions, propose-ratings (Wave 11). */
  review?: BmoReview;
  ratings?: BmoRatings;
  /** talk (Wave 20): the questions for the person. */
  asked?: BmoTalkAsked;
}

export type TaskResult =
  | { ok: true; output: "import-file"; file: ImportFile; warnings: FieldError[] }
  | { ok: true; output: "decision"; decision: DecisionProposal; warnings: FieldError[] }
  | TextResult
  | { ok: false; output: TaskOutput; errors: FieldError[]; pasteBack: string };

export interface Task<I> {
  id: TaskId;
  /** Shown to the person ("Import a level", "Explain"). */
  title: string;
  promptVersion: string;
  output: TaskOutput;
  /** A text answer that is more than statements and unknowns: the list that makes it so (Wave 11, Wave 20), and the whole object in short, as the hand-off and an error show it. */
  answers?: { list: "results" | "ratings" | "questions"; shape: string };
  maxOutputTokens: number;
  build(inputs: I, ctx: TaskContext): BuiltPrompt;
  /** The template `build` uses for these inputs. */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  templateOf(inputs: I): Template<any>;
  /**
   * Check an answer. `inputs` are the ones the prompt was built from (the level, the relationships asked about); `built`
   * is the prompt that was sent (a text answer's cites are checked against its pack; rebuilt from the inputs when not given).
   */
  validate(raw: string, ctx: TaskContext, inputs: I, built?: BuiltPrompt): TaskResult;
}

// ------------------------------------------------------------------ inputs

/** Typed guidance from the person, saved as written: about one object (`id`) or the whole draft (`id: null`). */
export interface FeedbackNote {
  id: string | null;
  text: string;
  /** An answer of the guided import (Wave 15b): `id` is the ID of the question, which holds names from the repository, and `text` is made of JSON strings (`interviewForPrompt`). */
  interview?: true;
}

export interface ImportLevelInput {
  level: "c1" | "c2" | "c3";
  /** `buildDigest` for this level (and, at C3, this container). */
  digest: Digest;
  intake: Intake;
  feedback: FeedbackNote[];
  /** The guided import's answers for this level, masked (Wave 15b): they follow the feedback. */
  interview?: InterviewForPrompt;
  /** What people wrote in general and the files they named (`personContext`), what of it is left out, and the file they picked for this run. */
  personContext?: { items: PackItem[]; leftOut: LeftOut[]; picked?: PickedFile };
  /** `modelText` of the current model, so IDs stay stable. */
  modelSummary: string;
  /** C3: the container whose components are proposed. */
  container?: { id: string; name: string };
  /** The import ignore list (shown to a handoff agent as must-not-open). */
  ignore?: string[];
  /** Wave 33: one part of the level (`import-level-part`); the digest is then the part's. */
  part?: ImportPartText;
}

/** The two blocks dp writes for one part of a level (`importParts.ts`): what the part covers, and what the other parts have. */
export interface ImportPartText {
  covers: string;
  others: string;
}

export interface DescribeInput {
  /** The person's own description of a system, at most 60 KB. */
  text: string;
  modelSummary: string;
}

/**
 * What a text task's pack holds besides its core blocks, each list in rank order (best first): items dropped for the
 * budget go from the end. `leftOut`: what the caller already left out (files not opened, sections the lens hides).
 */
export interface PackExtras {
  decisions?: PackItem[];
  /** Object notes (`packNotes.ts`), whatever the lens. */
  notes?: PackItem[];
  /** Sticky notes of the diagram, or stuck to the objects. */
  stickies?: PackItem[];
  /** Comment threads (`packComments.ts`): each its own data block, named by its label. */
  comments?: PackItem[];
  /** The attached-files block (`packAttachments.ts`): the list of the files attached to what the pack holds, then the contents of its text files. */
  attachedFiles?: PackItem[];
  /** ask: the project's roles (one item). */
  roles?: PackItem[];
  facts?: PackItem[];
  /** What dp noted of the code (Wave 22, `digestPack.ts`), and the line above it. The template is another one when there is any (`withDigests`). */
  digests?: PackItem[];
  digestsHead?: string;
  code?: PackItem[];
  docs?: PackItem[];
  leftOut?: LeftOut[];
  /** The code block's cap (tokens), besides its share. */
  codeCapTokens?: number;
  /** ask (Wave 33): the keys of the items that always go in (`PackInput.include`). */
  include?: ReadonlySet<string>;
}

export interface ExplainInput {
  /** `diagramText`, `objectText` or `relationshipText`. */
  subject: string;
  lens: { name: string; sections: readonly string[] };
  /** What the subject is (the template): default from its first line ("Object:", "Relationship:", else a diagram). */
  of?: "object" | "relationship" | "diagram";
  /** explain-relationship, explain-call: the two ends as text. */
  ends?: string[];
  /** explain-call: what of an observed call is asked about; the subject is its relationship. */
  call?: CallShown;
  /** The object IDs the subject is about (the visibility check). */
  ids?: string[];
  extras?: PackExtras;
}

/** propose-key-code (Wave 5a, COD-15): one element, the key-code block (what is pinned, dp's hints) and the pack extras (its code, the pinned and hinted files first). */
export interface ProposeKeyCodeInput {
  /** `objectText` of the element, every section. */
  subject: string;
  /** The element's ID: the visibility check, and what the proposals are checked against (its code paths, its pinned key code). */
  ids: string[];
  /** The key-code block's text: the pinned entries and dp's hints, written by dp. */
  keyCodeBlock: string;
  extras?: PackExtras;
}

/** resolve-imports (Wave 5b, COD-10): one element, the imports of its code that match several files, and the pack extras (the code of the importing and the candidate files). */
export interface ResolveImportsInput {
  /** `objectText` of the element, every section. */
  subject: string;
  /** The element's ID (the visibility check). */
  ids: string[];
  /** The listed imports: what the prompt names and what the answer is checked against. */
  imports: AmbiguousImport[];
  /** How many more imports match several files than are listed. */
  more: number;
  extras?: PackExtras;
}

/** digest-summary (Wave 22, COD-13): one part, its digest (in the extras) and its code. */
export interface DigestSummaryInput {
  /** `objectText` of the part, with the section on code. */
  subject: string;
  /** Its ID (the visibility check). */
  ids: string[];
  extras?: PackExtras;
}

export interface DraftChangesInput {
  draft: { title: string; description?: string };
  changes: ChangeSet;
  /** `diffMarkdown` of the same changes, when the route has it. */
  markdown?: string;
  /** draft-summary: decision records about the changed objects. */
  extras?: PackExtras;
}

export interface ChallengeInput {
  /** `diagramText` of the diagram to challenge. */
  subject: string;
  /** Problems dp found by rule (model errors, `dp check` warnings). */
  lints: string[];
  extras?: PackExtras;
}

export interface SuggestLabelsInput {
  /** `unlabelledRelationships(ws)`, or a part of it. */
  relationships: LabelCandidate[];
  /** Optional excerpts of the ends' code (a digest). */
  digest?: Digest;
  /** Wave 33: these are one part of the list; its handoff is BMO's own. */
  part?: true;
}

/** One earlier turn of a chat, as the person saw it (their message, or BMO's answer). Plain text typed or shown, never instructions. */
export interface AskTurn {
  role: "you" | "bmo";
  text: string;
}

export interface AskInput {
  /** The person's question. */
  question: string;
  lens: { name: string; sections: readonly string[] };
  /** One text per referenced object: the object, its parents, what it contains, its relationships. */
  objects: string[];
  /** The IDs of `objects`, in the same order (Wave 33: the splitter counts by object). */
  objectIds?: string[];
  /** When no object is referenced: the viewed diagram's text, or a short overview of the model. */
  context?: string;
  /** When objects are referenced and a diagram is being viewed: one line naming it. */
  viewing?: string;
  /** Earlier turns, oldest first (the newest are kept first when the budget is short). */
  history: AskTurn[];
  /** Decisions, facts, code excerpts and doc sections about the referenced objects. */
  extras?: PackExtras;
  /** Wave 33: this is one part of a split question (`ask-part`): which, what it covers and what the others cover. */
  part?: AskPart;
  /** Wave 33: this turn combines the parts' answers (`ask-combine`): then only the question goes with them. */
  combine?: AskCombine;
}

/** An object a part covers: `alone` when only the object's own text and code are meant, not what it contains. */
export interface Covered {
  id: string;
  name: string;
  alone?: boolean;
}

export interface AskPart {
  index: number;
  of: number;
  covers: Covered[];
  others: Covered[];
}

export interface AskCombine {
  parts: CombineInput["parts"];
  /** What the parts' statements name (`answerNames`): a combined statement that names it needs a cite. */
  names: Matchable[];
  decisions: ReadonlySet<string>;
}

/** What the three tasks of Wave 11 send besides what is asked: items of their own blocks, made once for the plan (`reviewBlocks.ts`). */
export interface ReviewMaterial {
  subject: PackItem[];
  /** Details of the boxes and lines of the subject. */
  objects: PackItem[];
  findings: PackItem[];
  coupling: PackItem[];
  extras?: PackExtras;
}

/** antipattern-review and check-decisions (Wave 11, COD-18). */
export interface ReviewInput extends ReviewMaterial {
  scope: BmoReviewScope;
  /** What is asked about, with dp's own word about it. The answer is read against these: the prompt was made of them. */
  asked: AskedEntry[];
  /** One item for each of `asked`, in the same order. */
  toCheck: PackItem[];
}

/** propose-ratings (Wave 11, MOD-14). */
export interface RatingsInput extends ReviewMaterial {
  /** The element's ID. */
  element: string;
  characteristics: PackItem;
  /** The names of the project's list. */
  names: string[];
}

/** talk (Wave 20): one part of the main model, and what was said about the system so far. */
export interface TalkInput extends ReviewMaterial {
  kind: BmoTalkKind;
  /** What people wrote in general in the guided import, and the files they named (`personContext`). */
  wrote: PackItem[];
  /** What the person said (`talkBlocks.ts`), and BMO's own earlier words. */
  told: PackItem[];
  earlier: PackItem[];
  /** dp's own block: which part, and how many questions at most. */
  round: PackItem;
  cap: number;
  /** Every question of the talk so far, word for word, also those the prompt does not show: none of them is asked again. */
  before: string[];
}

/** One help section as the help task sends it (`help.ts`). */
export interface HelpSectionInput {
  id: string;
  heading: string;
  text: string;
}

/** The help task ("Ask about dp"): the question and the best-matching sections of dp's own help, best first. */
export interface HelpInput {
  question: string;
  sections: HelpSectionInput[];
}

/** The most of one help section that is sent (a longer one is cut at a line end, and says so). */
export const MAX_HELP_SECTION_CHARS = 8000;

export interface TaskInputs {
  "import-level": ImportLevelInput;
  "describe-to-model": DescribeInput;
  explain: ExplainInput;
  "decision-from-draft": DraftChangesInput;
  "draft-summary": DraftChangesInput;
  challenge: ChallengeInput;
  "suggest-labels": SuggestLabelsInput;
  ask: AskInput;
  help: HelpInput;
  "propose-key-code": ProposeKeyCodeInput;
  "resolve-imports": ResolveImportsInput;
  "antipattern-review": ReviewInput;
  "check-decisions": ReviewInput;
  "propose-ratings": RatingsInput;
  "digest-summary": DigestSummaryInput;
  talk: TalkInput;
}
export type TaskId = keyof TaskInputs;

export const MAX_DESCRIPTION_BYTES = 60 * 1024;
/** Characters of a text answer's statements (shown and held back together) that are read, at most. */
export const MAX_TEXT_ANSWER = 100_000;
/** The file beside the written prompt of one part of a level that keeps what the prompt was told of the guided import (Wave 15b). */
export const TOLD_FILE = "answers.json";
/** Answers longer than this are not read (an import file is at most 2 MB). */
export const MAX_ANSWER_BYTES = 2 * 1024 * 1024 + 64 * 1024;

// ------------------------------------------------------------------ helpers

/** Tokens kept for the fixed lead line of the user text. */
const LEAD_TOKENS = 20;
/** The pack's budget: what dp fills up to minus the system text and the fixed lead line (null: no limit). */
export const packBudget = (system: string, ctx: Pick<TaskContext, "packTokens" | "maxInputTokens">): number | null => {
  const fill = ctx.packTokens ?? ctx.maxInputTokens;
  return fill === undefined ? null : Math.max(0, fill - estimateTokens(system) - LEAD_TOKENS);
};
/** What dp must fill up to for a pack's budget of `room` tokens (the reverse of `packBudget`). */
export const fillFor = (system: string, room: number): number => room + estimateTokens(system) + LEAD_TOKENS;

interface BuiltOptions {
  extras?: PackExtras;
  handoffFiles?: Record<string, string>;
  /** The block whose first item always goes in when the context window is known (`PackInput.keepFirst`). */
  keepFirst?: BlockName;
  /** Names a statement needs a cite for although nothing here is about them (`PackInput.names`). */
  names?: readonly Matchable[];
  namedDecisions?: ReadonlySet<string>;
  /** Items that always go in (`PackInput.must`). */
  must?: ReadonlySet<string>;
  /** The template's own schema, narrowed to what this prompt asks about. */
  schema?: object;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function built(template: Template<any>, system: string, ctx: TaskContext, blocks: PackBlockInput[], opts: BuiltOptions = {}): BuiltPrompt {
  const x = opts.extras ?? {};
  const all = [...blocks];
  const extra = (name: BlockName, items: PackItem[] | undefined, head: string, joiner: string) => {
    // A block the template does not have is not placed (draft-summary takes only decisions).
    if (items?.length && template.blocks.includes(name)) all.push({ name, items, head, joiner, ...(name === "comments" ? { separate: true } : {}) });
  };
  extra("decisions", x.decisions, "Decision records (cite one by its number):", "\n");
  extra("notes", x.notes, 'Notes on objects, written by people who edit the model (cite one with kind "note" and the object\'s ID):', "\n");
  extra("stickies", x.stickies, 'Sticky notes, written by people who edit the model (cite one with kind "sticky" and its ID):', "\n");
  extra("comments", x.comments, "", "\n");
  extra("attached-files", x.attachedFiles, ATTACHED_FILES_HEAD, "\n");
  extra("roles", x.roles, "The project's roles and permissions, as dP acts on them:", "\n");
  extra("facts", x.facts, 'Scan facts from dp scan (cite one by its ID, kind "fact"):', "\n");
  extra("digests", x.digests, x.digestsHead ?? "", "\n\n");
  extra("code", x.code, "File excerpts; values that looked secret are shown as •••", "\n\n");
  extra("docs", x.docs, "Sections of the repository's Markdown documents, numbered with the file's own line numbers:", "\n\n");
  const pack = buildPack({
    template,
    blocks: all,
    totalTokens: packBudget(system, ctx),
    codeCapTokens: x.codeCapTokens ?? null,
    // Only with a known window: without one the prompts are what they were before Wave 14a.
    ...(opts.keepFirst && ctx.limits ? { keepFirst: opts.keepFirst } : {}),
    ...(x.include ? { include: x.include } : {}),
    ...(opts.must ? { must: opts.must } : {}),
    ...(opts.names ? { names: opts.names } : {}),
    ...(opts.namedDecisions ? { namedDecisions: opts.namedDecisions } : {}),
    hidden: ctx.hidden ?? NO_HIDDEN,
    leftOut: x.leftOut ?? [],
    workspace: ctx.model.workspace,
  });
  const user = userText(pack.blocks);
  const out: BuiltPrompt = {
    template: templateRef(template),
    pack,
    system,
    user,
    attachments: pack.attachments,
    estTokens: estimateTokens(system) + estimateTokens(user),
    redactions: pack.blocks.reduce((n, b) => n + b.redactions, 0),
  };
  if (opts.handoffFiles) out.handoffFiles = opts.handoffFiles;
  if (template.citeKinds) {
    out.citeKinds = template.citeKinds;
    const schema = opts.schema ?? template.schema;
    if (schema) out.schema = schema;
  }
  return out;
}

/** One block of one item (the core blocks of most tasks). */
const one = (name: PackBlockInput["name"], item: PackItem): PackBlockInput => ({ name, items: [item] });

/** `more`: how many answers of the guided import are not in the notes. */
const feedbackText = (notes: FeedbackNote[], more = 0): string => {
  const lines = notes.map((n) => `- ${n.id ? `about ${n.interview ? jsonText(n.id) : n.id}` : "about the whole draft"}: ${n.text.replace(/\s+/g, " ").trim()}`);
  if (more) lines.push(more === 1 ? "1 more answer is not listed." : `${more} more answers are not listed.`);
  return lines.length ? lines.join("\n") + "\n" : "(no feedback yet)\n";
};

/** The text to copy back to BMO: what was wrong, by JSON pointer, and what to send again. */
export function pasteBackText(taskId: TaskId, errors: FieldError[]): string {
  const lines = errors.map((e) => `- ${e.pointer || "(whole answer)"}: ${e.message}`);
  return [`dP could not use your answer (task ${taskId}, prompt ${PROMPT_VERSION}). Fix these problems and send the whole corrected answer again, in the same format:`, ...lines].join("\n") + "\n";
}

const fail = (taskId: TaskId, output: TaskOutput, errors: FieldError[]): TaskResult & { ok: false } => ({ ok: false, output, errors, pasteBack: pasteBackText(taskId, errors) });

/**
 * The JSON text in an answer: the answer itself, the first fenced code block that holds an object, or
 * everything from the first line that starts with "{" (leading prose). Nothing cleverer.
 */
export function extractJson(raw: string): string {
  const t = raw.replace(/^\uFEFF/, "").trim();
  if (t.startsWith("{")) return t;
  for (const m of t.matchAll(/```[A-Za-z0-9_-]*[ \t]*\n([\s\S]*?)\n?```/g)) {
    if (m[1]!.trim().startsWith("{")) return m[1]!.trim();
  }
  const i = t.search(/^\{/m);
  return i >= 0 ? t.slice(i).trim() : t;
}

function tooLong(raw: string): FieldError | null {
  const bytes = Buffer.byteLength(raw, "utf-8");
  return bytes > MAX_ANSWER_BYTES ? { pointer: "", message: `The answer is ${bytes} bytes; at most ${MAX_ANSWER_BYTES} are read.` } : null;
}

/** Parse, apply the task's own rules, then the model and code checks. */
function validateImport(taskId: TaskId, raw: string, ctx: TaskContext, rules: (file: ImportFile, err: (p: string, m: string) => void, warn: (p: string, m: string) => void) => void): TaskResult {
  const big = tooLong(raw);
  if (big) return fail(taskId, "import-file", [big]);
  const { file, errors } = parseImportFile(extractJson(raw));
  if (!file) return fail(taskId, "import-file", errors);
  const errs: FieldError[] = [];
  const warnings: FieldError[] = [];
  rules(
    file,
    (p, m) => errs.push({ pointer: p, message: m }),
    (p, m) => warnings.push({ pointer: p, message: m }),
  );
  if (file.promptVersion !== undefined && file.promptVersion !== PROMPT_VERSION)
    warnings.push({ pointer: "/promptVersion", message: `Written for prompt ${file.promptVersion}; this is prompt ${PROMPT_VERSION}.` });
  const check = checkImport(file, ctx.model, ctx.code, ctx.gate ?? null);
  errs.push(...check.errors);
  warnings.push(...check.warnings);
  if (errs.length) return fail(taskId, "import-file", errs);
  return { ok: true, output: "import-file", file, warnings };
}

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/** A cited answer as CITED_TEXT_SCHEMA has it, checked by hand. `own`: the cite kinds of a template with its own (the combine turn). */
function readCited(v: unknown, own?: readonly BmoCiteKind[]): { statements: AnswerStatement[]; unknowns: string[]; errors: FieldError[] } {
  const s = new AnswerShape(own);
  if (!isRecord(v)) {
    s.error("", 'Must be one JSON object: {"statements": [...], "unknowns": [...]}.');
    return { statements: [], unknowns: [], errors: s.errors };
  }
  s.only(v, "", ["statements", "unknowns"]);
  const there = { statements: s.has(v, "", "statements"), unknowns: s.has(v, "", "unknowns") };
  const statements = there.statements ? s.statements(v.statements, "/statements", 60) : [];
  const unknowns = there.unknowns ? s.unknowns(v.unknowns) : [];
  return { statements, unknowns, errors: s.errors };
}

/** The shown statements as Markdown, one bullet each (what Copy takes). */
export const answerMarkdown = (a: BmoCitedAnswer): string => a.shown.map((s) => `- ${joinLines(s.text).trim()}`).join("\n");

/** The JSON of a text answer (a fence or leading prose is tolerated), or why there is none. `shape`: what to answer with, a whole sentence. */
function textJson(taskId: TaskId, raw: string, shape: string): { json: unknown } | { failed: TaskResult } {
  const failed = (message: string) => ({ failed: fail(taskId, "text", [{ pointer: "", message }]) });
  const big = tooLong(raw);
  if (big) return failed(big.message);
  const t = raw.replace(/^\uFEFF/, "").trim();
  if (!t) return failed("The answer is empty.");
  try {
    return { json: JSON.parse(extractJson(t)) };
  } catch (e) {
    return failed(`Not valid JSON (${(e as Error).message.slice(0, 200)}). ${shape}`);
  }
}

/** Whether an ID is one of the version the prompt was built from. */
function inVersion(ctx: TaskContext): (id: string) => boolean {
  const m = buildIndex(ctx.model.workspace);
  return (id) => m.elements.has(id) || m.relationships.has(id);
}

/** The statements of an answer whose shape is right: every cite is checked against the pack that was sent (`verifyAnswer`). `at`: where they are in the answer. */
function checkStatements(taskId: TaskId, o: { statements: AnswerStatement[]; unknowns: string[] }, at: string, ctx: TaskContext, b: BuiltPrompt): (TaskResult & { ok: false }) | TextResult {
  const chars = o.statements
    .map((s) => s.text.trim())
    .filter(Boolean)
    .join("\n").length;
  if (chars > MAX_TEXT_ANSWER) return fail(taskId, "text", [{ pointer: at, message: `The statements have ${chars} characters together; at most ${MAX_TEXT_ANSWER} are read. Answer more briefly.` }]);
  const answer = verifyAnswer({ statements: o.statements, unknowns: o.unknowns }, b.pack.index, { template: b.template, inVersion: inVersion(ctx) });
  return { ok: true, output: "text", text: answerMarkdown(answer), answer };
}

/**
 * A text answer (the citation contract), checked against CITED_TEXT_SCHEMA and then cite by cite. A plain-text answer, the old
 * {"text": ...} or a schema error is refused with the text to paste back.
 */
function validateCited(taskId: TaskId, raw: string, ctx: TaskContext, b: BuiltPrompt): TaskResult {
  const shape = 'Answer with one JSON object: {"statements": [{"text": ..., "cites": [{"kind": ..., "ref": ..., "lines": ..., "quote": ...}]}], "unknowns": [...]}.';
  const j = textJson(taskId, raw, shape);
  if ("failed" in j) return j.failed;
  if (isRecord(j.json) && "text" in j.json && !("statements" in j.json))
    return fail(taskId, "text", [{ pointer: "", message: `An answer is a list of statements with their citations now, not {"text": ...}. ${shape}` }]);
  const o = readCited(j.json, b.citeKinds);
  if (o.errors.length) return fail(taskId, "text", o.errors.slice(0, 50));
  if (!o.statements.some((s) => s.text.trim()) && !o.unknowns.some((u) => u.trim())) return fail(taskId, "text", [{ pointer: "", message: "The answer is empty." }]);
  return checkStatements(taskId, o, "/statements", ctx, b);
}

/** The validate of a text task: against the prompt that was sent, or the one these inputs build. */
function textValidate<I>(task: Task<I>): Task<I>["validate"] {
  return (raw, ctx, inputs, b) => validateCited(task.id, raw, ctx, b ?? buildWithRedaction(ctx.redaction, () => task.build(inputs, ctx)));
}

/** What an answer about a level can propose. */
export const levelKinds: Record<"c1" | "c2" | "c3", ImportObjectType[]> = { c1: ["person", "system"], c2: ["container"], c3: ["component"] };

const UNPROVEN = "has no evidence; it will be unverified and needs an explicit accept.";
/** Whether it is the warning below, which is about the review of a draft: in the guided import a person says yes to each thing. */
export const isUnproven = (w: FieldError): boolean => w.message.endsWith(UNPROVEN);

function evidenceRules(file: ImportFile, warn: (p: string, m: string) => void): void {
  file.objects.forEach((o, i) => {
    if (!o.evidence?.length) warn(pointer(pointer("/objects", i), "evidence"), `"${o.id}" ${UNPROVEN}`);
  });
  file.relationships.forEach((r, i) => {
    if (!r.evidence?.length) warn(pointer(pointer("/relationships", i), "evidence"), `"${r.source}" -> "${r.target}" ${UNPROVEN}`);
  });
}

/** The most files of a digest the preview lists one by one. */
const DIGEST_LEFT_OUT_MAX = 100;

/** What the evidence digest left out, for the manifest and the preview: a digest is one item of the pack, so the pack cannot tell. */
export function digestLeftOut(d: Digest): LeftOut[] {
  const block = "evidence-digest" as const;
  const size = "budget: did not fit in the evidence digest";
  const files = d.leftOut.slice(0, DIGEST_LEFT_OUT_MAX).map((l): LeftOut => ({ what: l.path, reason: l.bySize ? `budget: ${l.reason}` : l.reason, block, inDigest: 1 }));
  const more = d.leftOut.length - files.length;
  return [
    ...(d.facts.leftOut ? [{ what: `${d.facts.leftOut} scan fact${d.facts.leftOut === 1 ? "" : "s"}`, reason: size, block }] : []),
    ...(d.edges.leftOut ? [{ what: `${d.edges.leftOut} line${d.edges.leftOut === 1 ? "" : "s"} of imports between component folders`, reason: size, block }] : []),
    ...d.cut.map((c) => ({ what: `${c.path}, lines ${c.sent + 1}-${c.lines}`, reason: `budget: cut after line ${c.sent}`, block, cut: true })),
    ...files,
    ...(more > 0 ? [{ what: `${more} more file${more === 1 ? "" : "s"}`, reason: "budget, or not opened: not listed here", block, inDigest: more }] : []),
  ];
}

// ------------------------------------------------------------------ the tasks

const importLevel: Task<ImportLevelInput> = {
  id: "import-level",
  title: "Import a level",
  promptVersion: PROMPT_VERSION,
  output: "import-file",
  maxOutputTokens: 32_000,
  build(i, ctx) {
    if (i.level === "c3" && !i.container) throw new BmoError("refused", "A C3 turn is for one container: choose the container first.");
    if (i.digest.level !== i.level) throw new BmoError("refused", `The evidence digest is for ${i.digest.level.toUpperCase()}, not ${i.level.toUpperCase()}.`);
    const variant = ctx.variant ?? "direct";
    const mustNotOpen = [...i.intake.mustNotOpen, ...i.intake.scope.exclude, ...(i.ignore ?? []).filter((g) => !g.includes(":"))];
    const t = importLevel.templateOf(i) as (typeof TEMPLATES)["import-level"];
    const feedback = [...i.feedback, ...(i.interview?.notes ?? [])];
    const people = i.personContext;
    const blocks: PackBlockInput[] = [
      one("intake", plainItem("intake", "the intake", intakeText(i.intake))),
      ...(i.container ? [one("container", plainItem("container", "the container", `Container for this turn: ${i.container.id} ${JSON.stringify(i.container.name)}\n`))] : []),
      one("model", modelItem("model", "the model", i.modelSummary)),
      one("feedback", plainItem("feedback", "the feedback", feedbackText(feedback, i.interview?.more))),
      ...(people?.items.length ? [{ name: "person-context" as const, items: people.items, joiner: "\n\n" }] : []),
      ...(variant === "handoff"
        ? [one("must-not-open", plainItem("must-not-open", "the must-not-open list", mustNotOpen.length ? mustNotOpen.map((g) => `- ${g}`).join("\n") + "\n" : "(none beyond the fixed rules)\n"))]
        : []),
      one("evidence-digest", { ...plainItem("evidence-digest", "the evidence digest", i.digest.text), premasked: i.digest.attachments.reduce((n, a) => n + a.redactions, 0) }),
      ...(i.part ? [one("other-parts", plainItem("other-parts", "the block about the other parts", i.part.others)), one("part", plainItem("part", "the part block", i.part.covers))] : []),
    ];
    const b = built(t, t.system(variant, i.level), ctx, blocks, { extras: { leftOut: [...(people?.leftOut ?? []), ...digestLeftOut(i.digest)] } });
    // The digest is one item of the pack, so its excerpts are added here to what the preview lists.
    b.attachments = [...i.digest.attachments, ...b.attachments];
    // A part goes through BMO's own handoff, whose prompt holds everything. What it was told is kept beside it: the prompt is built
    // again when the reply is read, and by then the person may have answered more questions.
    if (variant === "handoff" && i.part) {
      if (i.interview) b.handoffFiles = { [TOLD_FILE]: stableJson(interviewData({ ...i.interview, feedback: redactValue(i.feedback) })) };
    } else if (variant === "handoff")
      b.handoffFiles = {
        "evidence-digest.md": b.pack.blocks[b.pack.blocks.length - 1]!.text.split("\n").slice(1, -1).join("\n") + "\n",
        "intake.json": stableJson(redactValue(intakeData(i.intake))),
        "feedback.json": stableJson(redactValue(feedback.map((n) => ({ id: n.id, text: n.text })))),
      };
    return b;
  },
  templateOf: (i) => TEMPLATES[i.part ? "import-level-part" : "import-level"],
  validate(raw, ctx, i) {
    return validateImport("import-level", raw, ctx, (file, err, warn) => {
      if (file.level !== i.level) err("/level", `This turn is ${i.level.toUpperCase()}: "level" must be "${i.level}".`);
      const kinds = levelKinds[i.level];
      file.objects.forEach((o, n) => {
        const at = pointer("/objects", n);
        if (!kinds.includes(o.type)) err(pointer(at, "type"), `This turn is ${i.level.toUpperCase()}: only ${kinds.join(" and ")} objects. Propose "${o.id}" in its own level's turn.`);
        else if (i.level === "c3" && i.container && o.parent !== i.container.id)
          err(pointer(at, "parent"), `This turn is for the components of "${i.container.id}": "parent" must be "${i.container.id}".`);
      });
      evidenceRules(file, warn);
    });
  },
};

const describeToModel: Task<DescribeInput> = {
  id: "describe-to-model",
  title: "Model from a description",
  promptVersion: PROMPT_VERSION,
  output: "import-file",
  maxOutputTokens: 32_000,
  build(i, ctx) {
    const bytes = Buffer.byteLength(i.text, "utf-8");
    if (bytes > MAX_DESCRIPTION_BYTES) throw new BmoError("too-large", `The description is ${bytes} bytes; at most ${MAX_DESCRIPTION_BYTES} (60 KB) can be sent. Shorten it or send it in parts.`);
    if (!i.text.trim()) throw new BmoError("refused", "The description is empty.");
    const t = TEMPLATES["describe-to-model"];
    return built(t, t.system(ctx.variant ?? "direct"), ctx, [one("model", modelItem("model", "the model", i.modelSummary)), one("description", plainItem("description", "the description", i.text))]);
  },
  templateOf: () => TEMPLATES["describe-to-model"],
  validate(raw, ctx) {
    return validateImport("describe-to-model", raw, ctx, (file, err) => {
      const onlyUser = (at: string, ev: { kind: string }[] | undefined) => {
        if (!ev?.length) return err(pointer(at, "evidence"), 'Give evidence of kind "user": the part of the description it comes from.');
        ev.forEach((e, j) => {
          if (e.kind !== "user") err(pointer(pointer(at, "evidence"), j), `Only "user" evidence here: this answer comes from a description, not from ${e.kind === "file" ? "files" : "the scan"}.`);
        });
      };
      file.objects.forEach((o, n) => onlyUser(pointer("/objects", n), o.evidence));
      file.relationships.forEach((r, n) => onlyUser(pointer("/relationships", n), r.evidence));
      (file.decisions ?? []).forEach((d, n) => d.evidence && onlyUser(pointer("/decisions", n), d.evidence));
    });
  },
};

const suggestLabels: Task<SuggestLabelsInput> = {
  id: "suggest-labels",
  title: "Suggest relationship labels",
  promptVersion: PROMPT_VERSION,
  output: "import-file",
  maxOutputTokens: 16_000,
  build(i, ctx) {
    if (!i.relationships.length) throw new BmoError("refused", 'There are no relationships with an empty or "Uses" label.');
    const list = i.relationships.map(labelText).join("\n");
    const t = TEMPLATES["suggest-labels"];
    const blocks: PackBlockInput[] = [one("relationships", modelItem("relationships", "the relationships", list + "\n"))];
    if (i.digest) blocks.push(one("evidence-digest", plainItem("evidence-digest", "the evidence digest", i.digest.text)));
    const variant = ctx.variant ?? "direct";
    const b = built(t, i.part ? suggestLabelsSystem(variant, BMO_HANDOFF_FOLDER) : t.system(variant), ctx, blocks, i.digest ? { extras: { leftOut: digestLeftOut(i.digest) } } : {});
    b.attachments = i.digest?.attachments ?? [];
    return b;
  },
  templateOf: () => TEMPLATES["suggest-labels"],
  validate(raw, ctx, i) {
    const asked = new Map(i.relationships.map((r) => [r.id, r]));
    return validateImport("suggest-labels", raw, ctx, (file, err, warn) => {
      if (file.objects.length) err("/objects", 'Only relationships in this answer: "objects" must be an empty list.');
      if (file.flows?.length) err("/flows", "No flows in this answer.");
      if (file.decisions?.length) err("/decisions", "No decisions in this answer.");
      file.relationships.forEach((r, n) => {
        const at = pointer("/relationships", n);
        const q = r.id === undefined ? undefined : asked.get(r.id);
        if (r.id === undefined) return err(pointer(at, "id"), 'Give "id": the ID of the relationship as listed.');
        if (!q) return err(pointer(at, "id"), `"${r.id}" is not one of the relationships asked about.`);
        if (r.source !== q.source.id) err(pointer(at, "source"), `"${r.id}" goes from "${q.source.id}"; "source" must be "${q.source.id}".`);
        if (r.target !== q.target.id) err(pointer(at, "target"), `"${r.id}" goes to "${q.target.id}"; "target" must be "${q.target.id}".`);
        if (r.via !== undefined) err(pointer(at, "via"), 'No "via" here: only a new label for an existing relationship.');
      });
      evidenceRules(file, warn);
    });
  },
};

const lensText = (l: { name: string; sections: readonly string[] }): string =>
  `Lens: ${l.name}\nSections this audience sees: ${l.sections.length ? l.sections.join(", ") : "(none beyond names and descriptions)"}\n`;

const explainOf = (i: ExplainInput): "object" | "relationship" | "diagram" | "call" =>
  i.call ? "call" : (i.of ?? (/^Object: /.test(i.subject) ? "object" : /^Relationship: /.test(i.subject) ? "relationship" : "diagram"));

/** The template of a prompt, or the same with the digests of the code when it holds some. */
const withOrWithout = (t: Template, x: PackExtras | undefined): Template => (x?.digests?.length ? withDigests(t) : t);

const explain: Task<ExplainInput> = {
  id: "explain",
  title: "Explain",
  promptVersion: PROMPT_VERSION,
  output: "text",
  maxOutputTokens: 3_000,
  templateOf: (i) => withOrWithout(TEMPLATES[`explain-${explainOf(i)}`], i.extras),
  build(i, ctx) {
    const t = explain.templateOf(i);
    const blocks: PackBlockInput[] = [one("lens", plainItem("lens", "the lens", lensText(i.lens))), one("subject", modelItem("subject", "the subject", i.subject, i.ids ?? []))];
    if ((t.id === "explain-relationship" || t.id === "explain-call") && i.ends?.length)
      blocks.push({ name: "ends", items: i.ends.map((e, n) => modelItem(`end:${n}`, n === 0 ? "the source end" : "the destination end", e)), joiner: "\n" });
    if (i.call) blocks.push(one(OBSERVED_CALL_LABEL, callItem(i.call)));
    return built(t, t.system(ctx.variant ?? "direct"), ctx, blocks, i.extras ? { extras: i.extras } : {});
  },
  validate: (raw, ctx, inputs, b) => textValidate(explain)(raw, ctx, inputs, b),
};

const draftBlocks = (i: DraftChangesInput): PackBlockInput[] => {
  const head = `Draft: ${i.draft.title}\n${i.draft.description ? `Description: ${i.draft.description}\n` : ""}`;
  return [one("draft", plainItem("draft", "the draft", head)), one("changes", modelItem("changes", "the changes", changesText(i.changes) + (i.markdown ? `\n${i.markdown}` : "")))];
};

const decisionFromDraft: Task<DraftChangesInput> = {
  id: "decision-from-draft",
  title: "Propose a decision",
  promptVersion: PROMPT_VERSION,
  output: "decision",
  maxOutputTokens: 4_000,
  templateOf: () => TEMPLATES["decision-from-draft"],
  build: (i, ctx) => built(TEMPLATES["decision-from-draft"], TEMPLATES["decision-from-draft"].system(ctx.variant ?? "direct"), ctx, draftBlocks(i)),
  validate(raw, ctx) {
    const id = "decision-from-draft";
    const big = tooLong(raw);
    if (big) return fail(id, "decision", [big]);
    let v: unknown;
    try {
      v = JSON.parse(extractJson(raw));
    } catch (e) {
      return fail(id, "decision", [{ pointer: "", message: `Not valid JSON: ${(e as Error).message}` }]);
    }
    if (!v || typeof v !== "object" || Array.isArray(v)) return fail(id, "decision", [{ pointer: "", message: "Must be one JSON object." }]);
    const o = v as Record<string, unknown>;
    const errs: FieldError[] = [];
    for (const k of Object.keys(o)) {
      if (k === "status") {
        if (o.status !== "proposed") errs.push({ pointer: "/status", message: 'The status is always "proposed"; leave it out.' });
      } else if (!(DECISION_FIELDS as readonly string[]).includes(k)) errs.push({ pointer: pointer("", k), message: `Unknown field "${k}". Allowed: ${DECISION_FIELDS.join(", ")}.` });
    }
    const known = Object.fromEntries(Object.entries(o).filter(([k]) => (DECISION_FIELDS as readonly string[]).includes(k)));
    const wrapped = { schemaVersion: 1, level: "all", objects: [], relationships: [], decisions: [{ ...known, status: "proposed" }] };
    for (const e of schemaErrors(wrapped)) errs.push({ pointer: e.pointer.replace(/^\/decisions\/0/, ""), message: e.message });
    for (const k of ["title", "context", "decision"] as const) if (typeof o[k] === "string" && !(o[k] as string).trim()) errs.push({ pointer: `/${k}`, message: "Must not be empty." });
    if (errs.length) return fail(id, "decision", errs);
    const d: DecisionProposal = {
      title: (o.title as string).trim(),
      status: "proposed",
      context: (o.context as string).trim(),
      decision: (o.decision as string).trim(),
      alternatives: ((o.alternatives as DecisionProposal["alternatives"] | undefined) ?? []).map((a) =>
        a.whyNot === undefined ? { name: a.name.trim() } : { name: a.name.trim(), whyNot: a.whyNot.trim() },
      ),
      affects: (o.affects as string[] | undefined) ?? [],
    };
    const names = d.alternatives.map((a) => a.name);
    names.forEach((n, k) => names.indexOf(n) !== k && errs.push({ pointer: `/alternatives/${k}/name`, message: `Two alternatives are named "${n}".` }));
    const idx = buildIndex(ctx.model.workspace);
    d.affects.forEach((a, k) => {
      if (!idx.elements.has(a) && !idx.relationships.has(a)) errs.push({ pointer: `/affects/${k}`, message: `No element or relationship "${a}" in the draft.` });
    });
    const strings: [string, string][] = [
      ["/title", d.title],
      ["/context", d.context],
      ["/decision", d.decision],
      ...d.alternatives.flatMap((a, k): [string, string][] => [[`/alternatives/${k}/name`, a.name], ...(a.whyNot ? [[`/alternatives/${k}/whyNot`, a.whyNot] as [string, string]] : [])]),
    ];
    for (const [p, s] of strings) {
      const why = secretIn(s);
      if (why) errs.push({ pointer: p, message: `This ${why}. A decision holds no secret values: remove it.` });
    }
    if (errs.length) return fail(id, "decision", errs);
    return { ok: true, output: "decision", decision: d, warnings: [] };
  },
};

const draftSummary: Task<DraftChangesInput> = {
  id: "draft-summary",
  title: "Summary for a pull request",
  promptVersion: PROMPT_VERSION,
  output: "text",
  maxOutputTokens: 3_000,
  templateOf: () => TEMPLATES["draft-summary"],
  build: (i, ctx) => built(TEMPLATES["draft-summary"], TEMPLATES["draft-summary"].system(ctx.variant ?? "direct"), ctx, draftBlocks(i), i.extras ? { extras: i.extras } : {}),
  validate: (raw, ctx, inputs, b) => textValidate(draftSummary)(raw, ctx, inputs, b),
};

const challenge: Task<ChallengeInput> = {
  id: "challenge",
  title: "Challenge",
  promptVersion: PROMPT_VERSION,
  output: "text",
  maxOutputTokens: 3_000,
  templateOf: () => TEMPLATES.challenge,
  build(i, ctx) {
    const lints = i.lints.length ? i.lints.map((l) => `- ${l.replace(/\s+/g, " ").trim()}`).join("\n") + "\n" : "(dP found no problems by rule)\n";
    return built(
      TEMPLATES.challenge,
      TEMPLATES.challenge.system(ctx.variant ?? "direct"),
      ctx,
      [one("subject", modelItem("subject", "the subject", i.subject)), one("lint", plainItem("lint", "the lint", lints))],
      i.extras ? { extras: i.extras } : {},
    );
  },
  validate: (raw, ctx, inputs, b) => textValidate(challenge)(raw, ctx, inputs, b),
};

const turnText = (t: AskTurn): string => `${t.role === "you" ? "The person wrote:" : "BMO answered:"}\n${t.text.replace(/\r\n/g, "\n").trim()}`;

const firstLine = (s: string): string => s.split("\n", 1)[0]!.slice(0, 200);

/** An object in the part block: its name and ID, one line. */
const coveredLine = (c: Covered): string => `- ${JSON.stringify(c.name.replace(/\s+/g, " ").trim().slice(0, 100))} (${c.id})${c.alone ? ", the object itself, without what it contains" : ""}`;

/** The part block names at most this many objects of other parts: the rest is counted. */
const OTHERS_NAMED = 40;

/** What the other parts cover, for the part block: a list that is no longer than it helps, as every part carries it. */
function othersLines(p: AskPart): string[] {
  if (!p.others.length) return [];
  const rule = "Answer only for what this part covers. The others are answered on their own: do not guess about them.";
  // The object's own text names what it contains.
  if (p.covers.some((c) => c.alone)) return ["The other parts cover the rest of what the object contains.", rule];
  const more = p.others.length - OTHERS_NAMED;
  return ["The other parts cover:", ...p.others.slice(0, OTHERS_NAMED).map(coveredLine), ...(more > 0 ? [`- and ${more} more`] : []), rule];
}

/** The part block (Wave 33), written by dp: which part this is, what it covers and what the others do. */
export function partText(p: AskPart): string {
  return (
    [
      // One part can hold everything where the one turn's shares did not: then there is no other part to speak of.
      p.of === 1
        ? "dP wrote this block. This is part 1 of 1: it holds the material of the whole question."
        : `dP wrote this block. The question needs more material than fits in one request, so it was split. This is part ${p.index} of ${p.of}.`,
      "This part covers:",
      ...p.covers.map(coveredLine),
      ...othersLines(p),
    ].join("\n") + "\n"
  );
}

/** The part block of the combine turn: what each part covered, and which part gave nothing to use (`usable`: the parts that did). */
function partsText(parts: AskCombine["parts"], usable: ReadonlySet<number>): string {
  const names = (c: { id: string; name: string }[]) => c.map((x) => `${JSON.stringify(x.name.replace(/\s+/g, " ").trim().slice(0, 100))} (${x.id})`).join(", ");
  return (
    [
      `dP wrote this block. The question was split into ${parts.length} parts, each answered on its own. They covered:`,
      ...parts.map((p) => `- part ${p.index}: ${names(p.covers)}${usable.has(p.index) ? "" : ". No statement of its answer could be used: say that this is missing."}`),
    ].join("\n") + "\n"
  );
}

/** How a statement's rating is written for BMO. */
const RATED: Partial<Record<BmoStatementStatus, string>> = { cited: "cited", "partly-cited": "partly cited", general: "general" };

/** The combine turn (Wave 33): the parts' shown statements as unverified data, what they left open, and the question. Nothing of the model. */
function buildCombine(question: string, c: AskCombine, ctx: TaskContext): BuiltPrompt {
  const t = TEMPLATES["ask-combine"];
  const lines = answerLines(c.parts);
  if (!lines.length)
    throw new BmoError("refused", "No part of this question has a statement that can be used, so there is nothing to put together. Look at what was held back, or ask the parts again.");
  const blocks: PackBlockInput[] = [
    {
      name: EARLIER_ANSWERS,
      head: "One statement per line: its number (part.statement), how dP rated it, then its text.",
      items: lines.map(({ key, rank, text, ...answer }) => ({
        key: `answer:${key}`,
        what: `statement ${key} (${RATED[answer.status]})`,
        text: `${key} (${RATED[answer.status]}): ${text}`,
        kind: "answer",
        rank,
        answer,
        group: { one: "statement", of: `of part ${answer.part}` },
      })),
      joiner: "\n",
    },
  ];
  const open = c.parts.flatMap((p) =>
    p.answer.unknowns
      .filter((u) => u.trim())
      .map((u, n) => ({
        ...plainItem(`open:${p.index}.${n + 1}`, `an open question of part ${p.index}`, `- part ${p.index}: ${squashSpace(u)}`),
        group: { one: "open question", of: `of part ${p.index}` },
      })),
  );
  if (open.length) blocks.push({ name: "open-questions", items: open, joiner: "\n" });
  blocks.push(
    one("part", plainItem("part", "the part block", partsText(c.parts, new Set(lines.map((l) => l.part))))),
    one("question", { ...plainItem("question", "the question", question.trim() + "\n"), typed: true }),
  );
  // An answer put together without a part would leave its objects out without a word: the best statement of each always goes in.
  const best = new Map<number, (typeof lines)[number]>();
  for (const l of lines) if (l.rank < (best.get(l.part)?.rank ?? Infinity)) best.set(l.part, l);
  const must = new Set([...best.values()].map((l) => `answer:${l.key}`));
  return built(t, t.system(ctx.variant ?? "direct"), ctx, blocks, { names: c.names, namedDecisions: c.decisions, must });
}

const ask: Task<AskInput> = {
  id: "ask",
  title: "Ask",
  promptVersion: PROMPT_VERSION,
  output: "text",
  maxOutputTokens: 4_000,
  templateOf: (i) => (i.combine ? TEMPLATES["ask-combine"] : withOrWithout(i.part ? TEMPLATES["ask-part"] : TEMPLATES.ask, i.extras)),
  build(i, ctx) {
    if (!i.question.trim()) throw new BmoError("refused", "The question is empty.");
    if (i.combine) return buildCombine(i.question, i.combine, ctx);
    const t = ask.templateOf(i);
    const blocks: PackBlockInput[] = [one("lens", plainItem("lens", "the lens", lensText(i.lens)))];
    if (i.history.length)
      blocks.push({
        name: "earlier-conversation",
        items: i.history.map((t, n) => ({ ...plainItem(`turn:${n + 1}`, `earlier turn ${n + 1}`, turnText(t)), typed: true })),
        joiner: "\n\n---\n\n",
        rankFrom: "end",
      });
    if (i.objects.length)
      blocks.push({
        name: "objects",
        items: i.objects.map((o, n) => {
          const id = i.objectIds?.[n];
          return { ...modelItem(`object:${id ?? n + 1}`, `the referenced object "${firstLine(o)}"`, o), ...(id !== undefined ? { of: [id] } : {}) };
        }),
        ...(i.viewing ? { head: i.viewing } : {}),
        joiner: "\n",
      });
    if (i.context) blocks.push(one("context", modelItem("context", "the context", i.context)));
    if (i.part) blocks.push(one("part", plainItem("part", "the part block", partText(i.part))));
    blocks.push(one("question", { ...plainItem("question", "the question", i.question.trim() + "\n"), typed: true }));
    // A question about an object is never sent without it: with a small window the first one named goes in over the block's share.
    return built(t, t.system(ctx.variant ?? "direct"), ctx, blocks, {
      ...(i.extras ? { extras: i.extras } : {}),
      keepFirst: "objects",
      // What another part covers was not sent here: a statement that names it needs a cite, and has none to give.
      ...(i.part ? { names: i.part.others.flatMap((o) => namesOf(o.id, o.name)) } : {}),
    });
  },
  validate: (raw, ctx, inputs, b) => textValidate(ask)(raw, ctx, inputs, b),
};

/** One help section as an item: its ID and heading first, so the model can cite it, then the text (cut at a line end past MAX_HELP_SECTION_CHARS). */
function helpItem(s: HelpSectionInput, n: number): PackItem {
  let body = s.text.replace(/\r\n/g, "\n").trim();
  if (body.length > MAX_HELP_SECTION_CHARS)
    body =
      body.slice(0, body.lastIndexOf("\n", MAX_HELP_SECTION_CHARS) > 0 ? body.lastIndexOf("\n", MAX_HELP_SECTION_CHARS) : MAX_HELP_SECTION_CHARS).trimEnd() +
      "\n(the rest of this section is not shown)";
  const oneLine = (x: string) => x.replace(/\s+/g, " ").trim();
  return {
    key: `help:${s.id}`,
    what: `the help section ${s.id}`,
    text: `id: ${oneLine(s.id)}\nheading: ${oneLine(s.heading)}\n\n${body}\n`,
    kind: "help",
    id: oneLine(s.id),
    heading: oneLine(s.heading),
    label: `help section ${n + 1}`,
  };
}

const help: Task<HelpInput> = {
  id: "help",
  title: "Ask about dP",
  promptVersion: PROMPT_VERSION,
  output: "text",
  maxOutputTokens: 2_000,
  templateOf: () => TEMPLATES.help,
  build(i, ctx) {
    if (!i.question.trim()) throw new BmoError("refused", "The question is empty.");
    const blocks: PackBlockInput[] = [];
    if (i.sections.length) blocks.push({ name: "help", items: i.sections.map(helpItem), joiner: "\n", separate: true });
    blocks.push(one("question", { ...plainItem("question", "the question", i.question.trim() + "\n"), typed: true }));
    return built(TEMPLATES.help, TEMPLATES.help.system(ctx.variant ?? "direct"), ctx, blocks);
  },
  validate: (raw, ctx, inputs, b) => textValidate(help)(raw, ctx, inputs, b),
};

/**
 * propose-key-code (Wave 5a, COD-15): BMO proposes the key code of one element. The answer is the usual cited text; dp also
 * turns its verified file cites into rows a person can pin one by one (`proposalsFrom`). Nothing is saved by the task.
 */
const proposeKeyCode: Task<ProposeKeyCodeInput> = {
  id: "propose-key-code",
  title: "Propose key code",
  promptVersion: PROMPT_VERSION,
  output: "text",
  maxOutputTokens: 3_000,
  templateOf: () => TEMPLATES["propose-key-code"],
  build(i, ctx) {
    const t = proposeKeyCode.templateOf(i);
    const blocks: PackBlockInput[] = [one("subject", modelItem("subject", "the subject", i.subject, i.ids)), one("key-code", plainItem("key-code", "the key code block", i.keyCodeBlock))];
    return built(t, t.system(ctx.variant ?? "direct"), ctx, blocks, i.extras ? { extras: i.extras } : {});
  },
  validate(raw, ctx, inputs, b) {
    const sent = b ?? buildWithRedaction(ctx.redaction, () => proposeKeyCode.build(inputs, ctx));
    const r = validateCited(proposeKeyCode.id, raw, ctx, sent);
    const id = inputs.ids[0];
    if (!r.ok || r.output !== "text" || id === undefined) return r;
    const idx = buildIndex(ctx.model.workspace);
    if (!idx.elements.has(id)) return r;
    const el = elementSummary(idx, id);
    return { ...r, proposals: proposalsFrom(r.answer, sent.pack.index, { codePaths: el.codePaths, keyCode: el.keyCode }) };
  },
};

/**
 * resolve-imports (Wave 5b, COD-10): BMO says which file each import with several matches means. The answer is the usual
 * cited text; dp also makes the rows (`importChoices.ts`) from the imports that were sent. Nothing is saved.
 */
const resolveImports: Task<ResolveImportsInput> = {
  id: "resolve-imports",
  title: "Ask about unclear imports",
  promptVersion: PROMPT_VERSION,
  output: "text",
  maxOutputTokens: 4_000,
  templateOf: () => TEMPLATES["resolve-imports"],
  build(i, ctx) {
    const t = resolveImports.templateOf(i);
    const blocks: PackBlockInput[] = [
      one("subject", modelItem("subject", "the subject", i.subject, i.ids)),
      one("imports", plainItem("imports", "the imports block", importsBlockText(i.imports, i.more))),
    ];
    return built(t, t.system(ctx.variant ?? "direct"), ctx, blocks, i.extras ? { extras: i.extras } : {});
  },
  validate(raw, ctx, inputs, b) {
    const r = validateCited(resolveImports.id, raw, ctx, b ?? buildWithRedaction(ctx.redaction, () => resolveImports.build(inputs, ctx)));
    return r.ok && r.output === "text" ? { ...r, imports: choicesFrom(r.answer, inputs.imports) } : r;
  },
};

// ---- the reviews (Wave 11)

/** The part of the design a review or a round of a talk is about, and what dp computed of it. */
const partBlocks = (i: ReviewMaterial): PackBlockInput[] => [
  { name: "subject", items: i.subject },
  ...(i.objects.length ? [{ name: "objects" as const, items: i.objects }] : []),
  ...(i.findings.length ? [{ name: "findings" as const, items: i.findings, head: FINDINGS_HEAD }] : []),
  ...(i.coupling.length ? [{ name: "coupling" as const, items: i.coupling, head: COUPLING_HEAD }] : []),
];
/** The blocks of a review: its part, and what is asked. */
const reviewBlocks = (i: ReviewMaterial, asked: PackBlockInput): PackBlockInput[] => [...partBlocks(i), asked];

const STATEMENTS_SHAPE = '"statements": [{"text", "cites": [{"kind", "ref", "lines", "quote"}]}]';
/** Room for reasons about BMO_REVIEW_LIMITS.asked entries. */
const REVIEW_REPLY_TOKENS = 12_000;

const answerWith = (task: { answers?: { shape: string } }): string => `Answer with one JSON object: ${task.answers?.shape ?? ""}.`;
/** The prompt that was sent, or the one these inputs build. */
const sentFor = <I>(task: Task<I>, ctx: TaskContext, i: I, b: BuiltPrompt | undefined): BuiltPrompt => b ?? buildWithRedaction(ctx.redaction, () => task.build(i, ctx));

/**
 * antipattern-review: which of the problems a person chose are in one part of the design. check-decisions: whether that part follows
 * the accepted decisions; a status it suggests for one is only shown. The answer becomes a row for each thing that was asked about.
 * Nothing is saved by either.
 */
function reviewTask(id: "antipattern-review" | "check-decisions", title: string, of: "problems" | "decisions", schemaOf: (keys: readonly string[]) => object, extra: string): Task<ReviewInput> {
  const task: Task<ReviewInput> = {
    id,
    title,
    promptVersion: PROMPT_VERSION,
    output: "text",
    answers: { list: "results", shape: `{"results": [{"entry", "verdict", ${STATEMENTS_SHAPE}, ${extra}}], "unknowns": [...]}` },
    maxOutputTokens: REVIEW_REPLY_TOKENS,
    templateOf: () => TEMPLATES[id],
    build: (i, ctx) =>
      built(TEMPLATES[id], TEMPLATES[id].system(ctx.variant ?? "direct"), ctx, reviewBlocks(i, { name: "to-check", items: i.toCheck }), {
        ...(i.extras ? { extras: i.extras } : {}),
        schema: schemaOf(i.asked.map((e) => e.key)),
      }),
    validate(raw, ctx, i, b) {
      const j = textJson(id, raw, answerWith(task));
      if ("failed" in j) return j.failed;
      const a = readReview(j.json, of, REVIEW_CITE_KINDS);
      if (a.errors.length) return fail(id, "text", a.errors.slice(0, 50));
      if (!a.results.length && !a.unknowns.some((u) => u.trim())) return fail(id, "text", [{ pointer: "", message: "The answer is empty." }]);
      const r = checkStatements(id, a, "/results", ctx, sentFor(task, ctx, i, b));
      if (!r.ok) return r;
      const review = reviewRows(a, r.answer, i.asked, i.scope);
      return { ...r, text: reviewMarkdown(review, r.answer), review };
    },
  };
  return task;
}
const antipatternReview = reviewTask("antipattern-review", "Check for problems", "problems", antipatternSchema, '"remedy": {"text", "cites"}');
const checkDecisions = reviewTask("check-decisions", "Check the decisions", "decisions", decisionsSchema, '"suggestion": {"status", "text", "cites"}');

/** propose-ratings: stars for one element. A person accepts a row with the normal edit (`edit`, or `draft.edit` in a draft). */
const proposeRatings: Task<RatingsInput> = {
  id: "propose-ratings",
  title: "Propose stars",
  promptVersion: PROMPT_VERSION,
  output: "text",
  answers: { list: "ratings", shape: `{"ratings": [{"name", "current", "needed", ${STATEMENTS_SHAPE}}], "unknowns": [...]}` },
  maxOutputTokens: 8_000,
  templateOf: () => TEMPLATES["propose-ratings"],
  build(i, ctx) {
    const t = proposeRatings.templateOf(i);
    return built(t, t.system(ctx.variant ?? "direct"), ctx, reviewBlocks(i, one("characteristics", i.characteristics)), i.extras ? { extras: i.extras } : {});
  },
  validate(raw, ctx, i, b) {
    const j = textJson("propose-ratings", raw, answerWith(proposeRatings));
    if ("failed" in j) return j.failed;
    const a = readRatings(j.json, REVIEW_CITE_KINDS);
    if (a.errors.length) return fail("propose-ratings", "text", a.errors.slice(0, 50));
    if (!a.ratings.length && !a.unknowns.some((u) => u.trim())) return fail("propose-ratings", "text", [{ pointer: "", message: "The answer is empty." }]);
    const r = checkStatements("propose-ratings", a, "/ratings", ctx, sentFor(proposeRatings, ctx, i, b));
    if (!r.ok) return r;
    const ratings = ratingRows(a, r.answer, i.element, i.names);
    return { ...r, text: ratingsMarkdown(ratings, r.answer), ratings };
  },
};

/**
 * digest-summary (Wave 22, COD-13): a few sentences about one part. The answer is the usual cited text; what can be shown of it, as one paragraph,
 * is the summary (`summaryOf`). It is kept as a proposal (`digestKeep.ts`), and a person accepts or discards that.
 */
const digestSummary: Task<DigestSummaryInput> = {
  id: "digest-summary",
  title: "Summarise a digest",
  promptVersion: PROMPT_VERSION,
  output: "text",
  maxOutputTokens: 2_000,
  templateOf: () => TEMPLATES["digest-summary"],
  build(i, ctx) {
    const t = TEMPLATES["digest-summary"];
    // The short form of the digest is what the answer cites: without it nothing of the answer could be shown.
    return built(t, t.system(ctx.variant ?? "direct"), ctx, [one("subject", modelItem("subject", "the subject", i.subject, i.ids))], {
      ...(i.extras ? { extras: i.extras } : {}),
      keepFirst: "digests",
    });
  },
  validate: (raw, ctx, i, b) => textValidate(digestSummary)(raw, ctx, i, b),
};

/**
 * talk (Wave 20, COD-13): one round of a talk about one part of the main model. BMO says what it sees, as cited statements, and asks the person
 * what the material cannot tell; `asked` holds the questions, each with its reason checked. Nothing is saved here: a round of a person's own
 * talk is kept by `conversations.ts`.
 */
const talk: Task<TalkInput> = {
  id: "talk",
  title: "Talk it through",
  promptVersion: PROMPT_VERSION,
  output: "text",
  answers: { list: "questions", shape: `{${STATEMENTS_SHAPE}, "questions": [{"text", "kind", "options", "why": {"text", "cites"}, "about"}]}` },
  maxOutputTokens: REVIEW_REPLY_TOKENS,
  templateOf: (i) => TEMPLATES[`talk-${i.kind}`],
  build(i, ctx) {
    const t = talk.templateOf(i);
    const blocks: PackBlockInput[] = [
      ...partBlocks(i),
      ...(i.wrote.length ? [{ name: "person-context" as const, items: i.wrote, head: WROTE_HEAD, joiner: "\n\n" }] : []),
      ...(i.told.length ? [{ name: "told" as const, items: i.told, head: TOLD_HEAD, rankFrom: "end" as const }] : []),
      ...(i.earlier.length ? [{ name: "bmo-earlier" as const, items: i.earlier, head: EARLIER_HEAD, rankFrom: "end" as const, joiner: "" }] : []),
      one("round", i.round),
    ];
    return built(t, t.system(ctx.variant ?? "direct"), ctx, blocks, { ...(i.extras ? { extras: i.extras } : {}), schema: talkSchema(i.cap) });
  },
  validate(raw, ctx, i, b) {
    const j = textJson("talk", raw, answerWith(talk));
    if ("failed" in j) return j.failed;
    const a = readTalk(j.json);
    if (a.errors.length) return fail("talk", "text", a.errors.slice(0, 50));
    if (!a.questions.length && !a.statements.length) return fail("talk", "text", [{ pointer: "", message: "The answer is empty." }]);
    const sent = sentFor(talk, ctx, i, b);
    const r = checkStatements("talk", { statements: a.statements, unknowns: [] }, "/statements", ctx, sent);
    if (!r.ok) return r;
    const asked = askedOf(a.questions, sent.pack.index, { cap: i.cap, before: i.before, template: sent.template, inVersion: inVersion(ctx) });
    return { ...r, text: talkMarkdown(asked, r.answer), asked };
  },
};

/** The summary in an answer: its statements that may be shown, as one paragraph; "" when none may. */
export const summaryOf = (a: Pick<BmoCitedAnswer, "shown">): string => squashSpace(a.shown.map((s) => s.text).join(" "));

/** Every task, by ID. */
export const TASKS: { [K in TaskId]: Task<TaskInputs[K]> } = {
  "import-level": importLevel,
  "describe-to-model": describeToModel,
  explain,
  "decision-from-draft": decisionFromDraft,
  "draft-summary": draftSummary,
  challenge,
  "suggest-labels": suggestLabels,
  ask,
  help,
  "propose-key-code": proposeKeyCode,
  "resolve-imports": resolveImports,
  "antipattern-review": antipatternReview,
  "check-decisions": checkDecisions,
  "propose-ratings": proposeRatings,
  "digest-summary": digestSummary,
  talk,
};
export const TASK_IDS = Object.keys(TASKS) as TaskId[];

export function getTask(id: string): Task<TaskInputs[TaskId]> {
  if (!Object.prototype.hasOwnProperty.call(TASKS, id)) throw new BmoError("refused", `BMO has no task "${id}".`);
  return TASKS[id as TaskId] as Task<TaskInputs[TaskId]>;
}

/** The JSON Schema an answer must follow (handed to backends that enforce one; the handoff writes it as schema.json), unless the built prompt has its own (`BuiltPrompt.schema`). */
export function answerSchema(output: TaskOutput): object | undefined {
  return output === "import-file" ? IMPORT_SCHEMA : output === "decision" ? DECISION_SCHEMA : CITED_TEXT_SCHEMA;
}

// ------------------------------------------------------------------ the size of a prompt

/**
 * What a person can make smaller when a prompt of the task does not fit (`TooLarge.narrow`), a whole sentence each. Only the
 * parts that are never left out count: notes, decisions, docs, code excerpts and earlier turns are cut to their share already.
 * A plan that knows what its prompt is about says it itself (`TaskContext.narrow`), so nothing is advised that cannot help.
 */
const NARROW: Record<TaskId, string> = {
  "import-level": narrowImport("c2", false),
  "describe-to-model": "Shorten the description or send it in parts; the whole model goes in with it.",
  "suggest-labels": 'Give some of the lines a label yourself first: every line with no label, or only "Uses", is listed.',
  explain: "Explain one object or a smaller diagram, or pick a lens that shows less.",
  challenge: "Challenge a smaller diagram, such as the components of one container.",
  "draft-summary": "Use a draft with fewer changes: split this one into smaller drafts.",
  "decision-from-draft": "Use a draft with fewer changes: split this one into smaller drafts.",
  ask: "Name the objects you mean in the question, so the whole diagram is not sent, or shorten the question.",
  help: "Shorten the question.",
  "propose-key-code": "Choose a smaller element, such as one component of it.",
  "resolve-imports": "Choose a smaller element, such as one component of it.",
  "antipattern-review": "Choose fewer problems, or check a smaller part, such as one container.",
  "check-decisions": "Choose fewer decisions, or check a smaller part, such as one container.",
  "propose-ratings": "Choose a smaller element, such as one container or one component of it.",
  "digest-summary": "Choose a smaller element, such as one component of it.",
  talk: "Talk about a smaller part, such as one container or one component: it can have a round of its own.",
};
/**
 * The same for a level of an import; only C3 has a container to choose. `window`: it is known, so the digest is cut to what fits
 * already (`fitInputs`) and only the rest can be made smaller.
 */
export function narrowImport(level: ImportLevelInput["level"], window: boolean): string {
  const container = level === "c3" ? ["choose a smaller container"] : [];
  if (window) return `The model as text, the intake and the feedback always go in whole: ${["shorten the intake", ...container].join(" or ")}.`;
  const digest = "lower its digest budget (settings.passBudgetTokens in architecture/import/intake.json)";
  return container.length ? `Leave more folders out in the intake, ${digest}, or ${container[0]}.` : `Leave more folders out in the intake, or ${digest}.`;
}

/**
 * The refusal of a prompt over its limit (`TaskContext.maxInputTokens`), or of one the window leaves without what the task is
 * about (`noRoomFor`); null when it fits or has no limit. Every place that shows, sends or writes a prompt asks this first:
 * the preview, `runTask`, the handoff routes, the import handoff, the CLI.
 */
export function sizeRefusal(task: { id: TaskId }, estTokens: number, ctx: Pick<TaskContext, "maxInputTokens" | "limits" | "noRoomFor" | "notBuiltTokens" | "narrow">): BmoError | null {
  const limit = ctx.maxInputTokens;
  if (ctx.notBuiltTokens !== undefined) {
    const all = estTokens + ctx.notBuiltTokens;
    const narrow = ctx.narrow ?? NARROW[task.id];
    const text = `The prompt would be about ${all.toLocaleString("en-US")} tokens, far more than dP sends about one call, at once or in pieces. ${narrow}`;
    return new BmoError("too-large", text, { tooLarge: { estTokens: all, limit: limit ?? null, limits: ctx.limits ?? null, narrow } });
  }
  const over = limit !== undefined && estTokens > limit;
  if (limit === undefined || (!over && !ctx.noRoomFor)) return null;
  const limits = ctx.limits ?? null;
  const x: TooLarge & { limit: number } = {
    estTokens,
    limit,
    limits,
    narrow: ctx.narrow ?? NARROW[task.id],
    ...(!over && ctx.noRoomFor ? { noRoomFor: ctx.noRoomFor } : {}),
  };
  return new BmoError("too-large", tooLargeText(x), { tooLarge: x });
}

// ------------------------------------------------------------------ preview and run

/** Why a run is refused when its hash is not the preview's. */
export const STALE_PREVIEW =
  "The prompt is not the one that was shown (the model, the code, the inputs or the LLM's context window changed since the preview). Look at the preview again and confirm it.";

function buildSafe<I>(task: Task<I>, inputs: I, ctx: TaskContext): BuiltPrompt {
  try {
    return buildWithRedaction(ctx.redaction, () => task.build(inputs, ctx));
  } catch (e) {
    if (e instanceof BmoError) throw e;
    throw new BmoError("refused", `The prompt could not be built: ${e instanceof Error ? e.message : String(e)}`);
  }
}

/** The exact prompt a run would send, the file excerpts in it and its hash (the run must be confirmed with that hash). */
export function preview<I>(task: Task<I>, inputs: I, ctx: TaskContext): Preview {
  const b = buildSafe(task, inputs, ctx);
  return { ...b, task: task.id, promptVersion: task.promptVersion, output: task.output, hash: promptHash(b.system, b.user) };
}

export interface RunOutcome {
  result: TaskResult;
  usage?: { inputTokens?: number; outputTokens?: number };
  /** The model that answered, when the backend says so. */
  model?: string;
  backend: string;
  hash: string;
}

/**
 * Run a task: rebuild the prompt, refuse unless it is the one the person confirmed (`confirmHash` from
 * `preview`), send it, check the answer. Throws only `BmoError`.
 */
export async function runTask<I>(task: Task<I>, inputs: I, ctx: TaskContext, backend: Backend, confirmHash: string, opts: { signal?: AbortSignal } = {}): Promise<RunOutcome> {
  const p = preview(task, inputs, ctx);
  if (!confirmHash || confirmHash !== p.hash) {
    throw new BmoError("refused", STALE_PREVIEW);
  }
  const tooLarge = sizeRefusal(task, p.estTokens, ctx);
  if (tooLarge) throw tooLarge;
  let res;
  try {
    const schema = p.schema ?? answerSchema(task.output);
    res = await backend.run({
      system: p.system,
      user: p.user,
      ...(schema ? { schema } : {}),
      maxOutputTokens: Math.min(task.maxOutputTokens, ctx.limits?.replyTokens ?? Infinity),
      ...(ctx.limits ? { limits: ctx.limits } : {}),
      ...(opts.signal ? { signal: opts.signal } : {}),
      task: task.id,
    });
  } catch (e) {
    throw asBmoError(e);
  }
  if (!res || typeof res.text !== "string") throw new BmoError("invalid-output", "The backend returned no text.");
  let result: TaskResult;
  try {
    result = task.validate(res.text, ctx, inputs, p);
  } catch (e) {
    if (e instanceof BmoError) throw e;
    throw new BmoError("invalid-output", `The answer could not be checked: ${e instanceof Error ? e.message.slice(0, 300) : String(e)}`);
  }
  const out: RunOutcome = { result, backend: backend.id, hash: p.hash };
  if (res.usage) out.usage = res.usage;
  if (res.model) out.model = res.model;
  return out;
}
